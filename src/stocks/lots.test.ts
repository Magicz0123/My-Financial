import { describe, it, expect } from 'vitest';
import { computeLedger, realizedAs } from './ledger';
import type { StockEvent, Q } from './types';
import { q, add, sub, mul, div } from './num';

let seq = 0;
const ev = (p: Partial<StockEvent> & Pick<StockEvent, 'kind'>): StockEvent => {
  seq++;
  return { id: p.id ?? 'l' + String(seq).padStart(4, '0'), date: '2026-12-01', createdAt: '2026-12-01T00:00:' + String(seq).padStart(4, '0'), ...p };
};
const noRate = () => null;
const AAPL = { market: 'US' as const, symbol: 'NASDAQ:AAPL' };
const PTT = { market: 'TH' as const, symbol: 'PTT' };
const fxBuy = (usd: string, thb: string, rate: string, extra: Partial<StockEvent> = {}) =>
  ev({ kind: 'fx_buy', usd, thb, rate, rateSource: 'slip', ...extra });
const sum = (xs: Q[]) => xs.reduce(add, q(0));
const SCALE = q(10n ** 18n);
const quant = (a: Q): Q => { // same rule as the ledger: 18 dp half-up away from zero
  const neg = a.n < 0n, abs = neg ? -a.n : a.n;
  const r = (abs * 10n ** 18n * 2n + a.d) / (2n * a.d);
  return div(q(neg ? -r : r), SCALE);
};

describe('FIFO lots', () => {
  it('one lot per buy, labelled SYM NN in order; free shares are cost-0 lots', () => {
    const l = computeLedger([
      fxBuy('1000', '32000', '32', { date: '2026-12-01' }),
      ev({ id: 'B2', kind: 'buy', ...AAPL, date: '2026-12-03', shares: '1', price: '200' }),
      ev({ id: 'B1', kind: 'buy', ...AAPL, date: '2026-12-02', shares: '2', price: '100', commission: '1', feeCurrency: 'USD' }),
      ev({ id: 'F', kind: 'free_share', ...AAPL, date: '2026-12-04', shares: '0.5' }),
    ], noRate);
    const h = l.holdings[0];
    expect(h.lots.map(x => [x.lotId, x.label, x.free])).toEqual([['B1', 'AAPL 01', false], ['B2', 'AAPL 02', false], ['F', 'AAPL 03', true]]);
    expect(h.lots[0]).toMatchObject({ date: '2026-12-02', sharesInitial: q(2), sharesLeft: q(2), costNative: q(201), costThb: q(6432), costNativeInitial: q(201), costThbInitial: q(6432), estimated: false });
    expect(h.lots[2]).toMatchObject({ sharesLeft: q('0.5'), costNative: q(0), costThb: q(0) });
    expect(h.fifoCostNative).toEqual(h.costNative);
    expect(h.fifoCostThb).toEqual(h.costThb);
  });

  it('sell consumes the oldest lot first; partial cut is quantized; average path unchanged', () => {
    const l = computeLedger([
      fxBuy('1000', '32000', '32'),
      ev({ id: 'B1', kind: 'buy', ...AAPL, shares: '10', price: '10' }),
      ev({ id: 'B2', kind: 'buy', ...AAPL, shares: '3', amount: '10' }),
      ev({ id: 'B3', kind: 'buy', ...AAPL, shares: '10', price: '20' }),
      ev({ id: 'S', kind: 'sell', ...AAPL, shares: '11', price: '30', rate: '33', rateSource: 'slip' }),
    ], noRate);
    const r = l.realized[0];
    // average: 23 shares cost 310 → 11/23 of it
    expect(r.costNative).toEqual(quant(div(mul(q(310), q(11)), q(23))));
    // FIFO: all of B1 (100) + 1/3 of B2 (10 → quant(10/3))
    const cut = quant(div(q(10), q(3)));
    expect(r.fifo.costNative).toEqual(add(q(100), cut));
    expect(r.fifo.costThb).toEqual(add(q(3200), quant(div(q(320), q(3)))));
    expect(r.fifo.gainNative).toEqual(sub(q(330), add(q(100), cut)));
    expect(r.fifo.gainThb).toEqual(sub(q(10890), r.fifo.costThb!));
    expect(r.fifo.lots).toEqual([
      { lotId: 'B1', label: 'AAPL 01', shares: q(10), costNative: q(100), costThb: q(3200), all: true },
      { lotId: 'B2', label: 'AAPL 02', shares: q(1), costNative: cut, costThb: quant(div(q(320), q(3))), all: false },
    ]);
    const h = l.holdings[0];
    expect(h.lots.map(x => x.sharesLeft)).toEqual([q(0), q(2), q(10)]);
    expect(h.lots[1].costNative).toEqual(sub(q(10), cut));
    expect(h.fifoCostNative).toEqual(add(sub(q(10), cut), q(200)));
    expect(h.shares).toEqual(q(12));
  });

  it('selling the last share of a lot removes its whole remaining cost', () => {
    const l = computeLedger([
      ev({ id: 'B', kind: 'buy', ...PTT, shares: '3', price: '10' }),
      ev({ kind: 'sell', ...PTT, shares: '1', price: '11' }),
      ev({ kind: 'sell', ...PTT, shares: '1', price: '11' }),
      ev({ kind: 'sell', ...PTT, shares: '1', price: '11' }),
    ], noRate);
    expect(sum(l.realized.map(r => r.fifo.costNative))).toEqual(q(30));
    expect(l.realized[2].fifo.lots[0].all).toBe(true);
    expect(l.holdings).toEqual([]);
  });

  it('split scales the shares of held lots; cost unchanged', () => {
    const l = computeLedger([
      ev({ id: 'B1', kind: 'buy', ...PTT, date: '2026-12-01', shares: '10', price: '10' }),
      ev({ id: 'B2', kind: 'buy', ...PTT, date: '2026-12-02', shares: '10', price: '20' }),
      ev({ kind: 'sell', ...PTT, date: '2026-12-03', shares: '5', price: '30' }),
      ev({ kind: 'split', ...PTT, date: '2026-12-04', ratioFrom: '1', ratioTo: '2' }),
    ], noRate);
    const h = l.holdings[0];
    expect(h.lots.map(x => [x.sharesInitial, x.sharesLeft])).toEqual([[q(20), q(10)], [q(20), q(20)]]);
    expect(h.lots.map(x => x.costNative)).toEqual([q(50), q(200)]);
    expect(h.shares).toEqual(q(30));
  });

  it('oversell: FIFO gain is null and every lot is consumed', () => {
    const l = computeLedger([
      ev({ id: 'B', kind: 'buy', ...PTT, shares: '1', price: '10' }),
      ev({ kind: 'sell', ...PTT, shares: '2', price: '11' }),
    ], noRate);
    const r = l.realized[0];
    expect(r.fifo.gainNative).toBeNull();
    expect(r.fifo.gainThb).toBeNull();
    expect(r.fifo.lots).toEqual([{ lotId: 'B', label: 'PTT 01', shares: q(1), costNative: q(10), costThb: q(10), all: true }]);
  });

  it('a lot with unknown THB cost makes only the sales that use it unknown', () => {
    const l = computeLedger([
      ev({ id: 'B1', kind: 'buy', ...AAPL, date: '2026-12-01', shares: '1', price: '100' }), // no USD lot, no rate → THB unknown
      fxBuy('100', '3300', '33', { date: '2026-12-02' }),
      ev({ id: 'B2', kind: 'buy', ...AAPL, date: '2026-12-03', shares: '1', price: '100' }),
      ev({ kind: 'sell', ...AAPL, date: '2026-12-04', shares: '1', price: '120', rate: '34', rateSource: 'slip' }),
    ], noRate);
    const h = l.holdings[0];
    expect(h.lots[0].costThb).toBeNull();
    expect(l.realized[0].fifo.costThb).toBeNull();
    expect(l.realized[0].fifo.gainThb).toBeNull();
    expect(realizedAs(l.realized[0], 'fifo').costThb).toBeNull(); // unknown stays unknown, never 0
    expect(h.fifoCostThbIncomplete).toBe(false); // the unknown lot is gone
    expect(h.fifoCostThb).toEqual(q(3300));
    expect(h.costThbIncomplete).toBe(true); // average still mixes it in
  });

  it('realized US gain splits into stock part and FX part (both methods)', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32', { date: '2026-12-01' }),
      fxBuy('100', '3400', '34', { date: '2026-12-01' }),
      ev({ id: 'B1', kind: 'buy', ...AAPL, date: '2026-12-02', shares: '1', price: '100' }), // THB 3200
      ev({ id: 'B2', kind: 'buy', ...AAPL, date: '2026-12-02', shares: '1', price: '100' }), // THB 3400
      ev({ kind: 'sell', ...AAPL, date: '2026-12-03', shares: '1', price: '110', rate: '35', rateSource: 'slip' }),
    ], noRate);
    const r = l.realized[0];
    // FIFO: cost 100 USD / ฿3200; fx = 100×35 − 3200 = 300; gain = 3850 − 3200 = 650 → stock 350
    expect(r.fifo.fromFxThb).toEqual(q(300));
    expect(r.fifo.fromPriceThb).toEqual(q(350));
    // average: cost 100 USD / ฿3300; fx = 3500 − 3300 = 200; gain 550 → stock 350
    expect(r.fromFxThb).toEqual(q(200));
    expect(r.fromPriceThb).toEqual(q(350));
    expect(realizedAs(r, 'fifo')).toMatchObject({ costThb: q(3200), gainThb: q(650), fromFxThb: q(300), lots: r.fifo.lots });
    expect(realizedAs(r, 'avg')).toBe(r);
  });

  it('TH realized gain is all stock part', () => {
    const l = computeLedger([
      ev({ kind: 'buy', ...PTT, shares: '1', price: '10' }),
      ev({ kind: 'sell', ...PTT, shares: '1', price: '12' }),
    ], noRate);
    expect(l.realized[0].fifo).toMatchObject({ fromFxThb: q(0), fromPriceThb: q(2) });
    expect(l.realized[0]).toMatchObject({ fromFxThb: q(0), fromPriceThb: q(2) });
  });
});

/* ---------- property: FIFO and average give the same total ---------- */

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
const pick = <T,>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)];
const dec = (r: () => number, max: number, dp: number) => (Math.floor(r() * max * 10 ** dp) / 10 ** dp + 10 ** -dp).toFixed(dp);

const PX: Record<string, Q> = { AAPL: q('187.25'), PTT: q('33.75'), KO: q('61.5') };
const NOW_RATE = q('34.125');
/** FIFO and average: realized + unrealized (native and THB) equal per holding; remaining shares equal; every gain known. */
function expectSameTotals(l: ReturnType<typeof computeLedger>) {
  for (const h of l.holdings) {
    const shFifo = h.lots.reduce((a, x) => add(a, x.sharesLeft), q(0));
    expect(shFifo).toEqual(h.shares);
    const value = mul(h.shares, PX[h.symbol]);
    const valueThb = h.market === 'US' ? mul(value, NOW_RATE) : value;
    const rs = l.realized.filter(x => x.symbol === h.symbol && x.market === h.market);
    const avgN = add(sum(rs.map(x => x.gainNative!)), sub(value, h.costNative));
    const fifoN = add(sum(rs.map(x => x.fifo.gainNative!)), sub(value, h.fifoCostNative));
    expect(fifoN).toEqual(avgN);
    const avgT = add(sum(rs.map(x => x.gainThb!)), sub(valueThb, h.costThb));
    const fifoT = add(sum(rs.map(x => x.fifo.gainThb!)), sub(valueThb, h.fifoCostThb));
    expect(fifoT).toEqual(avgT);
  }
  // fully sold holdings: realized totals match too
  const gone = l.realized.filter(x => !l.holdings.some(h => h.symbol === x.symbol && h.market === x.market));
  expect(sum(gone.map(x => x.fifo.gainThb!))).toEqual(sum(gone.map(x => x.gainThb!)));
  expect(l.realized.every(x => x.gainThb !== null && x.fifo.gainThb !== null)).toBe(true);
}

describe('FIFO vs average (property)', () => {
  it('3:2 split between partial sells keeps the totals equal', () => {
    const l = computeLedger([
      fxBuy('10000', '330000', '33', { date: '2026-01-01' }),
      ev({ kind: 'buy', ...AAPL, date: '2026-01-02', shares: '0.0153334', price: '186.52', commission: '0.1', feeCurrency: 'USD' }),
      ev({ kind: 'buy', ...AAPL, date: '2026-01-03', shares: '1.3', price: '170', commission: '3', feeCurrency: 'THB', rate: '33.5', rateSource: 'slip' }),
      ev({ kind: 'sell', ...AAPL, date: '2026-01-04', shares: '0.5', price: '190', rate: '34', rateSource: 'slip' }),
      ev({ kind: 'split', ...AAPL, date: '2026-01-05', ratioFrom: '2', ratioTo: '3' }),
      ev({ kind: 'buy', ...AAPL, date: '2026-01-06', shares: '0.7', price: '120', rate: '34', rateSource: 'slip' }),
      ev({ kind: 'sell', ...AAPL, date: '2026-01-07', shares: '1.1', price: '130', commission: '0.5', feeCurrency: 'USD', rate: '35', rateSource: 'slip' }),
      ev({ kind: 'buy', ...PTT, date: '2026-01-02', shares: '7', price: '33.25' }),
      ev({ kind: 'split', ...PTT, date: '2026-01-03', ratioFrom: '2', ratioTo: '3' }),
      ev({ kind: 'sell', ...PTT, date: '2026-01-04', shares: '4', price: '35' }),
    ], noRate);
    const lots = l.holdings.find(h => h.symbol === 'AAPL')!.lots;
    expect(lots[0].sharesInitial).toEqual(q('0.0153334')); // sold out before the split: historical count kept
    expect(lots[1].sharesInitial).toEqual(q('1.95')); // held: 1.3 × 3/2
    expect(l.realized[l.realized.length - 1].fifo.lots.some(u => !u.all)).toBe(true);
    expectSameTotals(l);
  });

  it('same-day buy and sell (entry order) keeps the totals equal', () => {
    const l = computeLedger([
      fxBuy('1000', '33000', '33', { date: '2026-01-01' }),
      ev({ kind: 'buy', ...AAPL, date: '2026-01-02', shares: '1', price: '100', createdAt: '2026-01-02T01:00:00Z' }),
      ev({ kind: 'buy', ...AAPL, date: '2026-01-05', shares: '2', price: '110', createdAt: '2026-01-05T01:00:00Z' }),
      ev({ kind: 'sell', ...AAPL, date: '2026-01-05', shares: '2.5', price: '115', rate: '34', rateSource: 'slip', createdAt: '2026-01-05T02:00:00Z' }),
      ev({ kind: 'buy', ...AAPL, date: '2026-01-05', shares: '0.25', price: '116', createdAt: '2026-01-05T03:00:00Z' }),
      ev({ kind: 'buy', ...PTT, date: '2026-01-05', shares: '100', price: '30', createdAt: '2026-01-05T01:00:00Z' }),
      ev({ kind: 'sell', ...PTT, date: '2026-01-05', shares: '60', price: '31', createdAt: '2026-01-05T02:00:00Z' }),
    ], noRate);
    expect(l.warnings.filter(w => w.code === 'oversell')).toEqual([]);
    expect(l.realized[0].fifo.lots.map(u => [u.label, u.all])).toEqual([['AAPL 01', true], ['AAPL 02', false]]);
    expectSameTotals(l);
  });

  it('with every price and rate known, realized + unrealized (THB and native) and shares match exactly', () => {
    let sells = 0, partial = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed);
      const evs: StockEvent[] = [];
      let day = 1;
      const d = () => `2026-${String(1 + Math.floor(day / 28)).padStart(2, '0')}-${String(1 + (day % 28)).padStart(2, '0')}`;
      evs.push(fxBuy('100000', '3200000', '32', { date: d() }));
      const syms = [AAPL, PTT, { market: 'US' as const, symbol: 'NYSE:KO' }];
      const held = new Map<string, number>();
      for (let i = 0; i < 25; i++) {
        if (r() < 0.3) day++;
        const s = pick(r, syms);
        const k = r();
        const rate = dec(r, 5, 4).replace(/^/, '3'); // 30.xxxx – 35.xxxx
        if (k < 0.12) evs.push(fxBuy(dec(r, 500, 2), dec(r, 17000, 2), rate, { date: d() }));
        else if (k < 0.55) {
          const sh = dec(r, 5, 4);
          held.set(s.symbol, (held.get(s.symbol) ?? 0) + Number(sh));
          evs.push(ev({ kind: 'buy', ...s, date: d(), shares: sh, price: dec(r, 300, 2), commission: dec(r, 2, 2), feeCurrency: pick(r, ['USD', 'THB'] as const), rate, rateSource: 'slip' }));
        } else if (k < 0.85) {
          const have = held.get(s.symbol) ?? 0;
          if (have <= 0.0002) continue;
          const sh = Math.max(0.0001, Math.floor(have * r() * 10000) / 10000).toFixed(4);
          held.set(s.symbol, have - Number(sh));
          evs.push(ev({ kind: 'sell', ...s, date: d(), shares: sh, price: dec(r, 300, 2), commission: dec(r, 2, 2), feeCurrency: 'USD', rate, rateSource: 'slip' }));
        } else if (k < 0.92) {
          evs.push(ev({ kind: 'free_share', ...s, date: d(), shares: dec(r, 1, 4) }));
        } else evs.push(ev({ kind: 'split', ...s, date: d(), ...pick(r, [{ ratioFrom: '1', ratioTo: '2' }, { ratioFrom: '1', ratioTo: '3' }, { ratioFrom: '2', ratioTo: '3' }]) }));
      }
      const l = computeLedger(evs, () => '33');
      sells += l.realized.length;
      partial += l.realized.filter(x => x.fifo.lots.some(u => !u.all)).length;
      expectSameTotals(l);
    }
    expect(sells).toBeGreaterThan(100);
    expect(partial).toBeGreaterThan(50);
  });
});
