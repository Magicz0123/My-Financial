import { describe, it, expect } from 'vitest';
import { computeLedger } from './ledger';
import { portfolioSummary } from './portfolio';
import type { StockEvent } from './types';
import { q, add } from './num';

let seq = 0;
const ev = (p: Partial<StockEvent> & Pick<StockEvent, 'kind'>): StockEvent => {
  seq++;
  return { id: p.id ?? 'p' + String(seq).padStart(3, '0'), date: '2026-12-01', createdAt: '2026-12-01T00:00:' + String(seq).padStart(2, '0'), ...p };
};
const noRate = () => null;
const AAPL = { market: 'US' as const, symbol: 'NASDAQ:AAPL' };
const fxBuy = (usd: string, thb: string, rate: string, extra: Partial<StockEvent> = {}) =>
  ev({ kind: 'fx_buy', usd, thb, rate, rateSource: 'slip', ...extra });
const at = '2026-12-21T10:00';

describe('portfolioSummary', () => {
  it('true profit includes realized, dividends and fx', () => {
    const l = computeLedger([
      fxBuy('1000', '32000', '32', { date: '2026-12-01' }),
      ev({ kind: 'buy', ...AAPL, date: '2026-12-02', shares: '10', price: '100' }), // 1000 USD, cost 32000
      ev({ kind: 'buy', market: 'TH', symbol: 'PTT', date: '2026-12-02', shares: '100', price: '30' }), // cost 3000
      ev({ kind: 'sell', market: 'TH', symbol: 'PTT', date: '2026-12-03', shares: '50', price: '34' }), // realized 200
      ev({ kind: 'dividend', ...AAPL, date: '2026-12-04', gross: '10', wht: '1.5', net: '8.5', rate: '33', rateSource: 'slip' }), // net 280.5 THB, +8.5 USD lot cost 280.5
    ], noRate);
    const p = portfolioSummary(l, { AAPL: { price: '110', at }, PTT: { price: '40', at } }, '35');
    expect(p.total.realizedThb).toEqual(q(200));
    expect(p.total.dividendsNetThb).toEqual(q('280.5'));
    expect(p.th.valueThb).toEqual(q(2000)); expect(p.th.costThb).toEqual(q(1500)); expect(p.th.gainThb).toEqual(q(500));
    expect(p.us.valueThb).toEqual(q(38500)); expect(p.us.costThb).toEqual(q(32000)); expect(p.us.gainThb).toEqual(q(6500));
    expect(p.usdCash.valueThb).toEqual(q('297.5')); expect(p.usdCash.costThb).toEqual(q('280.5')); expect(p.usdCash.gainThb).toEqual(q(17));
    // unrealized 500+6500+17 = 7017; + realized 200 + dividends 280.5
    expect(p.total.gainThb).toEqual(q('7497.5'));
    expect(p.total.incomplete).toBe(false);
    expect(p.stale).toEqual([]);
  });

  it('splits gain into price part and fx part', () => {
    const l = computeLedger([
      fxBuy('1000', '32000', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '10', price: '100' }),
    ], noRate);
    const same = portfolioSummary(l, { AAPL: { price: '100', at } }, '35');
    expect(same.total.fromPriceThb).toEqual(q(0));
    expect(same.total.fromFxThb).toEqual(q(3000));
    expect(same.total.gainThb).toEqual(q(3000));
    expect(same.total.pct).toEqual(q('0.09375'));
    const up = portfolioSummary(l, { AAPL: { price: '110', at } }, '35');
    expect(up.total.fromPriceThb).toEqual(q(3500)); // (1100-1000) × 35
    expect(up.total.fromFxThb).toEqual(q(3000));
    expect(add(up.total.fromPriceThb, up.total.fromFxThb)).toEqual(up.us.gainThb);
  });

  it('usd cash is its own part valued at the current rate', () => {
    const l = computeLedger([fxBuy('200', '6400', '32')], noRate);
    const p = portfolioSummary(l, {}, '35');
    expect(p.usdCash.valueThb).toEqual(q(7000));
    expect(p.usdCash.costThb).toEqual(q(6400));
    expect(p.usdCash.gainThb).toEqual(q(600));
    expect(p.total.fromFxThb).toEqual(q(600));
    expect(p.total.fromPriceThb).toEqual(q(0));
    expect(p.th.valueThb).toEqual(q(0));
  });

  it('missing price lists the symbol as stale', () => {
    const l = computeLedger([
      ev({ kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '30' }),
      ev({ kind: 'buy', market: 'TH', symbol: 'AOT', shares: '10', price: '60' }),
    ], noRate);
    const p = portfolioSummary(l, { AOT: { price: '70', at } }, null);
    expect(p.stale).toEqual(['PTT']);
    const ptt = p.rows.find(r => r.symbol === 'PTT')!;
    expect(ptt.valueThb).toBeUndefined();
    expect(p.th.valueThb).toEqual(q(700)); expect(p.th.costThb).toEqual(q(600)); expect(p.th.incomplete).toBe(true);
    expect(p.total.incomplete).toBe(true);
  });

  it('usdThbNow null makes US and cash unknown but TH unaffected', () => {
    const l = computeLedger([
      fxBuy('1000', '32000', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '5', price: '100' }),
      ev({ kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '30' }),
    ], noRate);
    const p = portfolioSummary(l, { AAPL: { price: '110', at }, PTT: { price: '33', at } }, null);
    expect(p.th.gainThb).toEqual(q(300)); expect(p.th.incomplete).toBe(false);
    expect(p.us.valueThb).toEqual(q(0)); expect(p.us.incomplete).toBe(true);
    expect(p.usdCash.incomplete).toBe(true);
    expect(p.total.incomplete).toBe(true);
    expect(p.stale).toEqual([]);
    expect(p.rows.find(r => r.symbol === 'AAPL')!.valueThb).toBeUndefined();
  });

  it('a holding with incomplete THB cost is flagged and has no row gain', () => {
    const l = computeLedger([ev({ kind: 'buy', ...AAPL, shares: '1', price: '100' })], noRate); // no lots, no rate
    expect(l.holdings[0].costThbIncomplete).toBe(true);
    const p = portfolioSummary(l, { AAPL: { price: '100', at } }, '35');
    expect(p.us.incomplete).toBe(true);
    expect(p.rows[0].gainThb).toBeUndefined();
    expect(p.rows[0].incomplete).toBe(true);
    expect(p.incompleteCost).toEqual(['AAPL']);
    expect(p.us.valueThb).toEqual(q(0)); expect(p.us.costThb).toEqual(q(0)); expect(p.us.gainThb).toEqual(q(0));
    expect(p.total.gainThb).toEqual(q(0)); expect(p.total.fromFxThb).toEqual(q(0)); expect(p.total.fromPriceThb).toEqual(q(0));
    expect(p.total.pct).toBeUndefined();
    expect(p.total.incomplete).toBe(true);
  });

  it('all-free shares: pct undefined, no division by zero', () => {
    const l = computeLedger([ev({ kind: 'free_share', market: 'TH', symbol: 'PTT', shares: '10' })], noRate);
    const p = portfolioSummary(l, { PTT: { price: '30', at } }, null);
    expect(p.th.valueThb).toEqual(q(300)); expect(p.th.costThb).toEqual(q(0)); expect(p.th.gainThb).toEqual(q(300));
    expect(p.th.pct).toBeUndefined();
    expect(p.total.pct).toBeUndefined();
    expect(p.rows[0].pct).toBeUndefined();
  });

  it('null realized/dividend THB marks total incomplete', () => {
    const l = computeLedger([
      ev({ kind: 'dividend', ...AAPL, gross: '10', wht: '1.5', net: '8.5' }), // no rate
    ], noRate);
    expect(l.dividends[0].netThb).toBeNull();
    const p = portfolioSummary(l, {}, '35');
    expect(p.total.incomplete).toBe(true);
    expect(p.total.dividendsNetThb).toEqual(q(0));
  });

  it('excludedCostThb sums known cost of stale and incomplete-cost holdings', () => {
    const l = computeLedger([
      ev({ kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '30' }),
      ev({ kind: 'buy', market: 'TH', symbol: 'AOT', shares: '10', price: '60' }),
      ev({ kind: 'buy', ...AAPL, shares: '1', price: '100' }),
    ], noRate);
    const p = portfolioSummary(l, { AOT: { price: '70', at }, AAPL: { price: '100', at } }, '35');
    expect(p.stale).toEqual(['PTT']);
    expect(p.incompleteCost).toEqual(['AAPL']);
    expect(p.total.excludedCostThb).toEqual(q(3000)); // PTT 3000 + AAPL known cost 0
    expect(p.total.valueThb).toEqual(q(700));
    expect(p.total.gainThb).toEqual(q(100));
  });

  it('unparsable price or rate counts as missing and never throws', () => {
    const l = computeLedger([
      fxBuy('1000', '32000', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '5', price: '100' }),
      ev({ kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '30' }),
    ], noRate);
    let p!: ReturnType<typeof portfolioSummary>;
    expect(() => { p = portfolioSummary(l, { PTT: { price: '#N/A', at }, AAPL: { price: '', at } }, 'abc'); }).not.toThrow();
    expect(p.stale.sort()).toEqual(['AAPL', 'PTT']);
    expect(p.usdCash.incomplete).toBe(true);
    expect(p.total.incomplete).toBe(true);
    expect(() => portfolioSummary(l, {}, '')).not.toThrow();
  });

  it('an estimated rate (fallback daily close) still values US and USD cash, but marks them incomplete', () => {
    const l = computeLedger([
      fxBuy('1000', '32000', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '5', price: '100' }), // 500 USD left as cash
    ], noRate);
    const p = portfolioSummary(l, { AAPL: { price: '110', at } }, '34', { rateEstimated: true });
    expect(p.us.valueThb).toEqual(q(18700)); // 550 × 34
    expect(p.usdCash.valueThb).toEqual(q(17000)); // 500 × 34, not ฿0
    expect(p.us.incomplete).toBe(true);
    expect(p.usdCash.incomplete).toBe(true);
    expect(p.total.incomplete).toBe(true);
    expect(p.total.excludedCostThb).toEqual(q(0));
    const exact = portfolioSummary(l, { AAPL: { price: '110', at } }, '34');
    expect(exact.usdCash.incomplete).toBe(false);
    expect(exact.total.incomplete).toBe(false);
  });
});
