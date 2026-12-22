import { describe, it, expect } from 'vitest';
import { computeLedger } from './ledger';
import { portfolioFlows, portfolioXirr, xirr, xirrEndValue } from './xirr';
import { portfolioSummary } from './portfolio';
import type { StockEvent } from './types';
import { q } from './num';

let seq = 0;
const ev = (p: Partial<StockEvent> & Pick<StockEvent, 'kind'>): StockEvent => {
  seq++;
  return { id: p.id ?? 'r' + String(seq).padStart(3, '0'), date: '2026-01-01', createdAt: '2026-01-01T00:00:' + String(seq).padStart(2, '0'), ...p };
};
const noRate = () => null;
const AAPL = { market: 'US' as const, symbol: 'NASDAQ:AAPL' };

describe('xirr', () => {
  it('−1000 then +1100 a year later is 10%', () => {
    expect(xirr([{ date: '2025-01-01', amount: -1000 }, { date: '2026-01-01', amount: 1100 }])).toBeCloseTo(0.1, 8);
  });
  it('matches the classic spreadsheet example (37.34%)', () => {
    const r = xirr([
      { date: '2008-01-01', amount: -10000 }, { date: '2008-03-01', amount: 2750 }, { date: '2008-10-30', amount: 4250 },
      { date: '2009-02-15', amount: 3250 }, { date: '2009-04-01', amount: 2750 },
    ]);
    expect(r).toBeCloseTo(0.373362535, 6);
  });
  it('a loss gives a negative rate', () => {
    expect(xirr([{ date: '2025-01-01', amount: -1000 }, { date: '2026-01-01', amount: 500 }])).toBeCloseTo(-0.5, 8);
  });
  it('no sign change or out of range → null', () => {
    expect(xirr([{ date: '2025-01-01', amount: 1000 }, { date: '2026-01-01', amount: 1100 }])).toBeNull();
    expect(xirr([{ date: '2025-01-01', amount: -1000 }, { date: '2025-01-02', amount: 1e12 }])).toBeNull(); // > +1000%
    expect(xirr([])).toBeNull();
  });
});

describe('portfolioFlows', () => {
  it('US: fx_buy −thb, fx_sell +thb; TH: buy −(value+fees), sell +(value−fees), dividend +net; US dividends and deposits ignored', () => {
    const events = [
      ev({ kind: 'deposit', thb: '50000' }),
      ev({ kind: 'fx_buy', date: '2026-01-02', usd: '100', thb: '3300', rate: '33', rateSource: 'slip' }),
      ev({ kind: 'fx_buy', date: '2026-01-02', usd: '100', rate: '34', rateSource: 'slip' }), // thb = usd × rate
      ev({ kind: 'buy', ...AAPL, date: '2026-01-03', shares: '1', price: '100' }),
      ev({ kind: 'dividend', ...AAPL, date: '2026-01-04', gross: '1', wht: '0.15', net: '0.85', rate: '34', rateSource: 'slip' }),
      ev({ kind: 'fx_sell', date: '2026-01-05', usd: '50', thb: '1750', rate: '35', rateSource: 'slip' }),
      ev({ kind: 'buy', market: 'TH', symbol: 'PTT', date: '2026-01-06', shares: '100', price: '30', commission: '5', vat: '0.35' }),
      ev({ kind: 'sell', market: 'TH', symbol: 'PTT', date: '2026-01-07', shares: '50', price: '32', commission: '2' }),
      ev({ kind: 'dividend', market: 'TH', symbol: 'PTT', date: '2026-01-08', gross: '100', wht: '10', net: '90' }),
      ev({ kind: 'withdraw', date: '2026-01-09', thb: '100' }),
      ev({ kind: 'fx_buy', date: '2026-01-10', usd: '10', thb: '330', rate: '33', deleted: true }),
    ];
    const f = portfolioFlows(events, computeLedger(events, noRate), noRate);
    expect(f.flows.map(x => [x.date, x.amount])).toEqual([
      ['2026-01-02', q(-3300)], ['2026-01-02', q(-3400)], ['2026-01-05', q(1750)],
      ['2026-01-06', q('-3005.35')], ['2026-01-07', q(1598)], ['2026-01-08', q(90)],
    ]);
    expect(f.unknown).toBe(false);
  });
  it('a flow with no THB amount is skipped and marked unknown', () => {
    const events = [ev({ kind: 'fx_buy', usd: '100' })];
    const f = portfolioFlows(events, computeLedger(events, noRate), noRate);
    expect(f.flows).toEqual([]);
    expect(f.unknown).toBe(true);
  });
});

describe('portfolioXirr', () => {
  const events = [ev({ kind: 'fx_buy', date: '2025-01-01', usd: '100', thb: '1000', rate: '10', rateSource: 'slip' })];
  const l = computeLedger(events, noRate);
  it('terminal value = portfolio value today', () => {
    const r = portfolioXirr(events, l, noRate, { valueThb: q(1100), estimated: false, atCost: false }, '2026-01-01');
    expect(r.rate).toBeCloseTo(0.1, 8);
    expect(r.estimated).toBe(false);
  });
  it('an estimated end value → estimated', () => {
    expect(portfolioXirr(events, l, noRate, { valueThb: q(1100), estimated: true, atCost: false }, '2026-01-01').estimated).toBe(true);
  });
  it('"—" cases: under 30 days of history, no flows, no solution', () => {
    expect(portfolioXirr(events, l, noRate, { valueThb: q(1100), estimated: false, atCost: false }, '2025-01-30')).toMatchObject({ rate: null, reason: 'short' });
    expect(portfolioXirr(events, l, noRate, { valueThb: q(1100), estimated: false, atCost: false }, '2025-01-31').rate).not.toBeNull();
    expect(portfolioXirr([], computeLedger([], noRate), noRate, { valueThb: q(0), estimated: false, atCost: false }, '2026-01-01')).toMatchObject({ rate: null, reason: 'no_flows' });
    expect(portfolioXirr(events, l, noRate, { valueThb: q(0), estimated: false, atCost: false }, '2026-01-01')).toMatchObject({ rate: null, reason: 'no_solution' });
  });
});

describe('xirrEndValue', () => {
  const TH = { market: 'TH' as const, symbol: 'XYZ' };
  const at = '2026-01-01T03:00:00Z';
  it('reviewer example: ฿100k unpriced TH stock + ฿100k into USD now ฿110k, a year ago → ≈ +5% in both views', () => {
    const events = [
      ev({ kind: 'buy', ...TH, date: '2025-01-01', shares: '1000', price: '100' }),
      ev({ kind: 'fx_buy', date: '2025-01-01', usd: '1000', thb: '100000', rate: '100', rateSource: 'slip' }),
    ];
    const l = computeLedger(events, noRate);
    for (const method of ['fifo', 'avg'] as const) {
      const p = portfolioSummary(l, {}, '110', { method });
      const end = xirrEndValue(l, p.rows, q(110), false);
      expect(end).toMatchObject({ valueThb: q(210000), estimated: true, atCost: true });
      const r = portfolioXirr(events, l, noRate, end, '2026-01-01');
      expect(r.rate).toBeCloseTo(0.05, 6);
      expect(r).toMatchObject({ estimated: true, atCost: true });
    }
  });
  it('a priced holding counts at full value even when its THB cost is incomplete; same XIRR under fifo and avg', () => {
    const events = [
      ev({ kind: 'buy', ...AAPL, date: '2025-01-01', shares: '1', price: '100' }), // no USD lot, no rate → cost incomplete
      ev({ kind: 'fx_buy', date: '2025-01-02', usd: '200', thb: '6600', rate: '33', rateSource: 'slip' }),
      ev({ kind: 'buy', ...AAPL, date: '2025-02-01', shares: '1', price: '100' }),
      ev({ kind: 'sell', ...AAPL, date: '2025-06-01', shares: '1', price: '120', rate: '34', rateSource: 'slip' }),
    ];
    const l = computeLedger(events, noRate);
    const px = { AAPL: { price: '150', at } };
    const ends = (['fifo', 'avg'] as const).map(m => xirrEndValue(l, portfolioSummary(l, px, '35', { method: m }).rows, q(35), false));
    // AAPL 1 × 150 × 35 = 5250; USD left 100 + 120 = 220 × 35 = 7700
    expect(ends[0].valueThb).toEqual(q(12950));
    expect(ends[1]).toEqual(ends[0]);
    const rs = ends.map(e => portfolioXirr(events, l, noRate, e, '2026-01-01').rate);
    expect(rs[0]).toBe(rs[1]);
  });
  it('USD held with no rate at all → "—"; a fallback rate → estimated', () => {
    const events = [ev({ kind: 'fx_buy', date: '2025-01-01', usd: '100', thb: '3300', rate: '33', rateSource: 'slip' })];
    const l = computeLedger(events, noRate);
    const none = xirrEndValue(l, portfolioSummary(l, {}, null).rows, null, false);
    expect(none).toMatchObject({ valueThb: null, reason: 'no_rate' });
    expect(portfolioXirr(events, l, noRate, none, '2026-01-01')).toMatchObject({ rate: null, reason: 'no_rate' });
    expect(xirrEndValue(l, portfolioSummary(l, {}, '34', { rateEstimated: true }).rows, q(34), true)).toMatchObject({ valueThb: q(3400), estimated: true, atCost: false });
  });
  it('stand-ins over half of the end value → "—"; unpriced holding with unknown cost is skipped (estimated)', () => {
    const events = [
      ev({ kind: 'buy', ...TH, date: '2025-01-01', shares: '1000', price: '100' }),
      ev({ kind: 'fx_buy', date: '2025-01-01', usd: '100', thb: '3300', rate: '33', rateSource: 'slip' }),
    ];
    const l = computeLedger(events, noRate);
    const end = xirrEndValue(l, portfolioSummary(l, {}, '34').rows, q(34), false);
    expect(end).toMatchObject({ valueThb: null, reason: 'too_much_estimated' });
    const u = [ev({ kind: 'buy', ...AAPL, date: '2025-01-01', shares: '1', price: '100' }), ev({ kind: 'fx_buy', date: '2025-01-02', usd: '50', thb: '1700', rate: '34', rateSource: 'slip' })];
    const lu = computeLedger(u, noRate);
    expect(xirrEndValue(lu, portfolioSummary(lu, {}, '34').rows, q(34), false)).toMatchObject({ valueThb: q(1700), estimated: true, atCost: false });
  });
});
