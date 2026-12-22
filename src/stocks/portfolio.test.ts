import { describe, it, expect } from 'vitest';
import { computeLedger } from './ledger';
import { portfolioSummary } from './portfolio';
import type { StockEvent } from './types';
import { q, add, sub } from './num';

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

describe('portfolioSummary cost method', () => {
  const evs = () => [
    fxBuy('1000', '32000', '32', { date: '2026-12-01' }),
    fxBuy('1000', '34000', '34', { date: '2026-12-01' }),
    ev({ id: 'B1', kind: 'buy', ...AAPL, date: '2026-12-02', shares: '10', price: '100' }), // $1000 / ฿32000
    ev({ id: 'B2', kind: 'buy', ...AAPL, date: '2026-12-03', shares: '10', price: '100' }), // $1000 / ฿34000
    ev({ id: 'S', kind: 'sell', ...AAPL, date: '2026-12-04', shares: '5', price: '120', rate: '35', rateSource: 'slip' }), // ฿21000
    ev({ id: 'P1', kind: 'buy', market: 'TH', symbol: 'PTT', date: '2026-12-02', shares: '100', price: '30' }),
    ev({ id: 'P2', kind: 'buy', market: 'TH', symbol: 'PTT', date: '2026-12-03', shares: '100', price: '40' }),
    ev({ id: 'PS', kind: 'sell', market: 'TH', symbol: 'PTT', date: '2026-12-04', shares: '100', price: '50' }),
  ];
  const px = { AAPL: { price: '130', at }, PTT: { price: '45', at } };

  it('defaults to average; fifo moves gain between realized and unrealized but the total is identical', () => {
    const l = computeLedger(evs(), noRate);
    const avg = portfolioSummary(l, px, '36');
    const avg2 = portfolioSummary(l, px, '36', { method: 'avg' });
    const fifo = portfolioSummary(l, px, '36', { method: 'fifo' });
    expect(avg2.total).toEqual(avg.total);
    // avg: AAPL sold cost ฿16500 → realized 4500; PTT sold cost 3500 → 1500
    expect(avg.total.realizedThb).toEqual(q(6000));
    // fifo: AAPL sold B1 half ฿16000 → 5000; PTT sold P1 3000 → 2000
    expect(fifo.total.realizedThb).toEqual(q(7000));
    expect(fifo.total.gainThb).toEqual(avg.total.gainThb);
    expect(add(fifo.total.realizedThb, fifo.total.unrealizedThb)).toEqual(add(avg.total.realizedThb, avg.total.unrealizedThb));
    // realized split, fifo: AAPL fx = 500×35 − 16000 = 1500, price 3500; PTT price 2000
    expect(fifo.total.realizedFromFxThb).toEqual(q(1500));
    expect(fifo.total.realizedFromPriceThb).toEqual(q(5500));
    // avg: AAPL fx = 500×35 − 16500 = 1000
    expect(avg.total.realizedFromFxThb).toEqual(q(1000));
    expect(fifo.total.method).toBe('fifo');
  });

  it('rows keep the average cost per share (Dime check) in both views; fifo rows list lots', () => {
    const l = computeLedger(evs(), noRate);
    const fifo = portfolioSummary(l, px, '36', { method: 'fifo' });
    const avg = portfolioSummary(l, px, '36', { method: 'avg' });
    const fr = fifo.rows.find(r => r.symbol === 'AAPL')!;
    const ar = avg.rows.find(r => r.symbol === 'AAPL')!;
    expect(fr.avgCostNative).toEqual(q(100));
    expect(ar.avgCostNative).toEqual(q(100));
    expect(ar.lots).toBeUndefined();
    expect(fr.lots!.map(x => [x.label, x.sharesLeft, x.sharesInitial])).toEqual([['AAPL 01', q(5), q(10)], ['AAPL 02', q(10), q(10)]]);
    const l1 = fr.lots![0];
    expect(l1).toMatchObject({ costPerShareNative: q(100), rate: q(32), costThb: q(16000), valueThb: q(23400), gainThb: q(7400) });
    expect(l1.fromFxThb).toEqual(q(2000)); // 500×36 − 16000
    expect(l1.fromPriceThb).toEqual(q(5400));
    expect(fr.gainThb).toEqual(sub(q(70200), q(50000)));
    expect(ar.gainThb).toEqual(sub(q(70200), q(49500)));
    const pr = fifo.rows.find(r => r.symbol === 'PTT')!;
    expect(pr.lots!.map(x => x.label)).toEqual(['PTT 02']);
    expect(pr.soldLots!.map(x => x.label)).toEqual(['PTT 01']);
    expect(pr.soldLots![0]).toMatchObject({ sharesLeft: q(0), sharesInitial: q(100), costPerShareNative: q(30) });
  });

  it('fifo excludes only holdings whose remaining lots have unknown THB cost', () => {
    const l = computeLedger([
      ev({ kind: 'buy', ...AAPL, date: '2026-12-01', shares: '1', price: '100' }),
      fxBuy('100', '3300', '33', { date: '2026-12-02' }),
      ev({ kind: 'buy', ...AAPL, date: '2026-12-03', shares: '1', price: '100' }),
      ev({ kind: 'sell', ...AAPL, date: '2026-12-04', shares: '1', price: '120', rate: '34', rateSource: 'slip' }),
    ], noRate);
    const fifo = portfolioSummary(l, { AAPL: { price: '130', at } }, '35', { method: 'fifo' });
    const avg = portfolioSummary(l, { AAPL: { price: '130', at } }, '35', { method: 'avg' });
    expect(avg.incompleteCost).toEqual(['AAPL']);
    expect(fifo.incompleteCost).toEqual([]);
    expect(fifo.us.costThb).toEqual(q(3300));
  });
});
