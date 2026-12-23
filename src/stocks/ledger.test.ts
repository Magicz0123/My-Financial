import { describe, it, expect } from 'vitest';
import { computeLedger } from './ledger';
import type { StockEvent } from './types';
import { q, add, sub, mul, qToDecExact } from './num';
import type { Q } from './types';

let seq = 0;
const ev = (p: Partial<StockEvent> & Pick<StockEvent, 'kind'>): StockEvent => {
  seq++;
  return { id: p.id ?? 'e' + String(seq).padStart(3, '0'), date: '2026-12-01', createdAt: '2026-12-01T00:00:' + String(seq).padStart(2, '0'), ...p };
};
const noRate = () => null;
const AAPL = { market: 'US' as const, symbol: 'NASDAQ:AAPL' };
const fxBuy = (usd: string, thb: string, rate: string, extra: Partial<StockEvent> = {}) =>
  ev({ kind: 'fx_buy', usd, thb, rate, rateSource: 'slip', ...extra });
const codes = (l: ReturnType<typeof computeLedger>) => l.warnings.map(w => w.code).sort();
const sum = (xs: Q[]) => xs.reduce(add, q(0));

describe('computeLedger', () => {
  it('buy uses the oldest USD lot first', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32', { id: 'L1', date: '2026-12-01' }),
      fxBuy('100', '3500', '35', { id: 'L2', date: '2026-12-02' }),
      ev({ kind: 'buy', ...AAPL, date: '2026-12-03', shares: '1.5', price: '100' }),
    ], noRate);
    expect(l.holdings).toHaveLength(1);
    expect(l.holdings[0].shares).toEqual(q('1.5'));
    expect(l.holdings[0].costNative).toEqual(q('150'));
    expect(l.holdings[0].costThb).toEqual(q('4950'));
    expect(l.usdLots).toHaveLength(1);
    expect(l.usdLots[0]).toMatchObject({ sourceId: 'L2', usdLeft: q('50'), thbCostLeft: q('1750') });
    expect(l.warnings).toEqual([]);
  });

  it('average cost and realized gain', () => {
    const l = computeLedger([
      fxBuy('1000', '32000', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '10', price: '10' }),
      ev({ kind: 'buy', ...AAPL, shares: '10', price: '20' }),
      ev({ kind: 'sell', ...AAPL, shares: '10', price: '30', commission: '1', feeCurrency: 'USD', rate: '32', rateSource: 'slip' }),
    ], noRate);
    expect(l.realized).toHaveLength(1);
    const r = l.realized[0];
    expect(r.proceedsNative).toEqual(q('299'));
    expect(r.costNative).toEqual(q('150'));
    expect(r.gainNative).toEqual(q('149'));
    expect(r.costThb).toEqual(q('4800'));
    expect(r.proceedsThb).toEqual(q('9568'));
    expect(r.gainThb).toEqual(q('4768'));
    expect(l.holdings[0]).toMatchObject({ shares: q('10'), costNative: q('150'), costThb: q('4800') });
    expect(l.feesThb).toEqual([{ date: '2026-12-01', thb: q('32') }]);
  });

  it('sale proceeds become a new lot at that day rate', () => {
    const base = [
      fxBuy('100', '3200', '32', { id: 'L1' }),
      ev({ kind: 'buy', ...AAPL, shares: '1', price: '100' }),
    ];
    const slip = computeLedger([...base, ev({ id: 'S', kind: 'sell', ...AAPL, shares: '1', price: '120', rate: '35', rateSource: 'slip' })], noRate);
    expect(slip.usdLots).toEqual([{ sourceId: 'S', date: '2026-12-01', usdLeft: q('120'), thbCostLeft: q('4200'), estimated: false }]);
    expect(slip.realized[0].gainThb).toEqual(q('1000'));
    expect(slip.warnings).toEqual([]);

    const daily = computeLedger([...base, ev({ id: 'S', kind: 'sell', ...AAPL, shares: '1', price: '120' })], () => '36');
    expect(daily.usdLots).toEqual([{ sourceId: 'S', date: '2026-12-01', usdLeft: q('120'), thbCostLeft: q('4320'), estimated: true }]);
    expect(daily.warnings).toEqual([{ eventId: 'S', code: 'rate_estimated' }]);
  });

  it('fx_sell splits cost and fx gain FIFO', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32', { id: 'L1' }),
      ev({ id: 'X', kind: 'fx_sell', usd: '100', thb: '3400', rate: '34', rateSource: 'slip' }),
    ], noRate);
    expect(l.fx).toEqual([{ eventId: 'X', date: '2026-12-01', usd: q('100'), thbCost: q('3200'), thbReceived: q('3400'), gainThb: q('200'),
      lots: [{ sourceId: 'L1', usd: q('100'), thbCost: q('3200') }] }]);
    expect(l.usdLots).toEqual([]);
  });

  it('split keeps total cost', () => {
    const l = computeLedger([
      fxBuy('1000', '32000', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '2', price: '50' }),
      ev({ kind: 'split', ...AAPL, date: '2026-12-02', ratioFrom: '1', ratioTo: '10' }), // a split on the buy day would run before the buy
      ev({ kind: 'sell', ...AAPL, date: '2026-12-02', shares: '10', price: '6', rate: '32', rateSource: 'slip' }),
    ], noRate);
    expect(l.realized[0].costNative).toEqual(q('50'));
    expect(l.holdings[0]).toMatchObject({ shares: q('10'), costNative: q('50'), costThb: q('1600') });
  });

  it('free share has zero cost', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '1', price: '100' }),
      ev({ kind: 'free_share', ...AAPL, shares: '0.5' }),
    ], noRate);
    expect(l.holdings[0]).toMatchObject({ shares: q('1.5'), costNative: q('100'), costThb: q('3200'), freeShares: q('0.5') });
    const only = computeLedger([ev({ kind: 'free_share', ...AAPL, shares: '0.5' })], noRate);
    expect(only.holdings[0]).toMatchObject({ shares: q('0.5'), costNative: q(0), costThb: q(0), freeShares: q('0.5') });
    expect(only.warnings).toEqual([]);
  });

  it('missing fx lot warns and uses daily rate', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ id: 'B', kind: 'buy', ...AAPL, shares: '1.5', price: '100' }),
    ], () => '35');
    expect(l.holdings[0].costThb).toEqual(q('4950'));
    expect(l.warnings).toEqual([{ eventId: 'B', code: 'missing_fx' }]);
    expect(l.usdLots).toEqual([]);
  });

  it('missing fx lot uses the slip rate before the daily rate (deterministic)', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ id: 'B', kind: 'buy', ...AAPL, shares: '1.5', price: '100', rate: '34' }),
    ], () => '35');
    // 100 USD from the lot at 32 = 3200, the 50 USD shortfall at the slip rate 34 = 1700
    expect(l.holdings[0].costThb).toEqual(q('4900'));
    expect(computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ id: 'B', kind: 'buy', ...AAPL, shares: '1.5', price: '100', rate: '34' }),
    ], noRate).holdings[0].costThb).toEqual(q('4900'));
  });

  it('oversell warns and never goes negative', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '1', price: '100' }),
      ev({ id: 'S', kind: 'sell', ...AAPL, shares: '2', price: '120', rate: '32', rateSource: 'slip' }),
    ], noRate);
    expect(l.warnings).toEqual([{ eventId: 'S', code: 'oversell' }]);
    expect(l.holdings).toEqual([]);
    expect(l.realized[0]).toMatchObject({ proceedsNative: q('240'), costNative: q('100'), costThb: q('3200'), gainNative: null, proceedsThb: q('7680'), gainThb: null });
    expect(l.usdLots).toEqual([{ sourceId: 'S', date: '2026-12-01', usdLeft: q('240'), thbCostLeft: q('7680'), estimated: false }]);
  });

  it('selling up to 0.000001 share more than held (broker rounding) sells all: normal gain, no oversell', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '0.0049978', price: '100' }),
      ev({ kind: 'buy', ...AAPL, shares: '0.0050307', price: '100' }),
      ev({ id: 'S', kind: 'sell', ...AAPL, shares: '0.0100286', price: '120', rate: '32', rateSource: 'slip' }),
    ], noRate);
    expect(l.warnings).toEqual([]);
    expect(l.holdings).toEqual([]);
    const r = l.realized[0];
    expect(r.costNative).toEqual(q('1.00285'));
    expect(r.gainNative).not.toBeNull();
    expect(r.gainThb).not.toBeNull();
    expect(r.fifo.gainThb).not.toBeNull();
    expect(r.fifo.lots.map(u => u.all)).toEqual([true, true]);
  });

  it('selling more than 0.000001 share over the holding is still an oversell', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '0.01', price: '100' }),
      ev({ id: 'S', kind: 'sell', ...AAPL, shares: '0.0100011', price: '120', rate: '32', rateSource: 'slip' }),
    ], noRate);
    expect(l.warnings).toEqual([{ eventId: 'S', code: 'oversell' }]);
    expect(l.realized[0].gainThb).toBeNull();
  });

  it('dust tolerance never applies when nothing is held', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ id: 'S', kind: 'sell', ...AAPL, shares: '0.0000005', price: '120', rate: '32', rateSource: 'slip' }),
    ], noRate);
    expect(l.warnings).toEqual([{ eventId: 'S', code: 'oversell' }]);
  });

  it('order-independent', () => {
    const evs = [
      fxBuy('100', '3200', '32', { date: '2026-12-01' }),
      fxBuy('200', '7000', '35', { date: '2026-12-02' }),
      ev({ kind: 'buy', ...AAPL, date: '2026-12-03', shares: '1.2', price: '150' }),
      ev({ kind: 'sell', ...AAPL, date: '2026-12-05', shares: '0.4', price: '160', commission: '0.5', feeCurrency: 'USD', rate: '34', rateSource: 'slip' }),
      ev({ kind: 'dividend', ...AAPL, date: '2026-12-04', gross: '1', whtRate: '0.15', rate: '33', rateSource: 'slip' }),
      ev({ kind: 'fx_sell', date: '2026-12-06', usd: '50', thb: '1700', rate: '34', rateSource: 'slip' }),
      ev({ kind: 'buy', market: 'TH', symbol: 'PTT', date: '2026-12-02', shares: '100', price: '33.50' }),
    ];
    const a = computeLedger(evs, () => '33');
    const b = computeLedger([...evs].reverse(), () => '33');
    const c = computeLedger([evs[3], evs[0], evs[6], evs[2], evs[5], evs[1], evs[4]], () => '33');
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });

  it('selling all shares in 3 parts removes exactly the total cost', () => {
    const l = computeLedger([
      fxBuy('100', '3250', '32.5'),
      ev({ kind: 'buy', ...AAPL, shares: '0.0153334', price: '186.52' }),
      ev({ kind: 'sell', ...AAPL, shares: '0.005', price: '190', rate: '33', rateSource: 'slip' }),
      ev({ kind: 'sell', ...AAPL, shares: '0.005', price: '191', rate: '33', rateSource: 'slip' }),
      ev({ kind: 'sell', ...AAPL, shares: '0.0053334', price: '192', rate: '33', rateSource: 'slip' }),
    ], noRate);
    expect(l.realized).toHaveLength(3);
    expect(sum(l.realized.map(r => r.costNative))).toEqual(q('2.859985768'));
    expect(sum(l.realized.map(r => r.costThb))).toEqual(q('92.94953746'));
    expect(l.holdings).toEqual([]);
  });

  it('slip amount wins over price x shares and warns on mismatch', () => {
    const close = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '0.0153334', price: '186.52', amount: '2.86' }),
    ], noRate);
    expect(close.holdings[0].costNative).toEqual(q('2.86'));
    expect(close.warnings).toEqual([]);
    const far = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ id: 'B', kind: 'buy', ...AAPL, shares: '0.0153334', price: '186.52', amount: '2.90' }),
    ], noRate);
    expect(far.holdings[0].costNative).toEqual(q('2.90'));
    expect(far.holdings[0].costThb).toEqual(q('92.8'));
    expect(far.warnings).toEqual([{ eventId: 'B', code: 'amount_mismatch' }]);
  });

  it('TH trades need no fx', () => {
    const l = computeLedger([
      ev({ kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '33.50', commission: '5.36', vat: '0.38', feeCurrency: 'THB' }),
    ], noRate);
    expect(l.holdings[0]).toMatchObject({ market: 'TH', symbol: 'PTT', shares: q('100'), costNative: q('3355.74'), costThb: q('3355.74') });
    expect(l.usdLots).toEqual([]);
    expect(l.warnings).toEqual([]);
    expect(l.feesThb).toEqual([{ date: '2026-12-01', thb: q('5.74') }]);
  });

  it('same-day order: fx_buy before buy even when the buy was confirmed first', () => {
    // same-day fx_buy entered after the buy still funds it (without the rank the shortfall would be priced at daily 35 = ฿3,500)
    const only = computeLedger([
      ev({ kind: 'buy', ...AAPL, date: '2026-12-01', shares: '1', price: '100', createdAt: '2026-12-01T08:00:00' }),
      fxBuy('100', '3200', '32', { date: '2026-12-01', createdAt: '2026-12-01T09:00:00' }),
    ], () => '35');
    expect(only.holdings[0].costThb).toEqual(q('3200'));
    expect(only.warnings).toEqual([]);
  });

  it('same-day buy then sell keeps entry order: normal gain, no oversell', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32', { createdAt: '2026-12-01T07:00:00' }),
      ev({ kind: 'sell', ...AAPL, shares: '1', price: '110', rate: '32', rateSource: 'slip', createdAt: '2026-12-01T10:00:00' }),
      ev({ kind: 'buy', ...AAPL, shares: '1', price: '100', createdAt: '2026-12-01T09:00:00' }),
    ], noRate);
    expect(l.warnings).toEqual([]);
    expect(l.realized[0]).toMatchObject({ proceedsNative: q('110'), costNative: q('100'), gainNative: q('10'), costThb: q('3200'), gainThb: q('320') });
    expect(l.holdings).toEqual([]);
  });

  it('2,000-event DCA history is fast and selling everything removes exactly the total cost', () => {
    const evs: StockEvent[] = [];
    let held = q(0), bought = q(0);
    for (let i = 0; i < 2000; i++) {
      const createdAt = 'T' + String(i).padStart(6, '0');
      const day = '2020-01-01';
      if (i % 10 === 0) {
        evs.push({ id: 'f' + i, kind: 'fx_buy', date: day, createdAt, usd: '7', thb: (7 * 33 + (i % 97) / 100).toFixed(2) });
      } else if (i % 20 === 5) {
        const s = '0.0071';
        if (held.n * 10000n > 71n * held.d) {
          evs.push({ id: 's' + i, kind: 'sell', market: 'US', symbol: 'NASDAQ:AAPL', date: day, createdAt, shares: s, price: (180 + (i % 13) * 0.37).toFixed(2), rate: '33.' + String(1000 + (i % 777)), commission: '0.03', feeCurrency: 'USD' });
          held = sub(held, q(s));
        }
      } else {
        const shares = '0.0' + String(1000000 + ((i * 7919) % 899999)).slice(1);
        const price = (150 + (i % 41) * 0.73).toFixed(2);
        evs.push({ id: 'b' + i, kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', date: day, createdAt, shares, price, commission: '0.01', feeCurrency: 'USD' });
        held = add(held, q(shares));
        bought = add(bought, add(mul(q(shares), q(price)), q('0.01')));
      }
    }
    evs.push({ id: 'zlast', kind: 'sell', market: 'US', symbol: 'NASDAQ:AAPL', date: '2020-01-02', createdAt: 'Z', shares: qToDecExact(held)!, price: '200', rate: '33' });
    const t0 = performance.now();
    const l = computeLedger(evs, () => '33');
    const ms = performance.now() - t0;
    console.log('DCA 2000 events: ' + ms.toFixed(0) + ' ms');
    expect(ms).toBeLessThan(500);
    expect(l.holdings).toEqual([]);
    expect(sum(l.realized.map(r => r.costNative))).toEqual(bought);
  });

  it('fx events derive usd from thb / rate, or warn missing_amount', () => {
    const l = computeLedger([
      ev({ id: 'A', kind: 'fx_buy', thb: '3300', rate: '33' }),
      ev({ id: 'N', kind: 'fx_buy', thb: '3300' }),
    ], () => '33');
    expect(l.usdLots).toEqual([{ sourceId: 'A', date: '2026-12-01', usdLeft: q('100'), thbCostLeft: q('3300'), estimated: false }]);
    expect(l.warnings).toEqual([{ eventId: 'N', code: 'missing_amount' }]);
  });

  it('amount_mismatch only when price is present', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '0.5', amount: '50' }),
    ], noRate);
    expect(l.holdings[0].costNative).toEqual(q('50'));
    expect(l.warnings).toEqual([]);
  });

  it('bad split is ignored with a warning', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '1', price: '100' }),
      ev({ id: 'X', kind: 'split', ...AAPL, ratioFrom: '0', ratioTo: '10' }),
      ev({ id: 'Y', kind: 'split', ...AAPL, ratioTo: '10' }),
    ], noRate);
    expect(l.holdings[0].shares).toEqual(q('1'));
    expect(l.warnings).toEqual([{ eventId: 'X', code: 'bad_split' }, { eventId: 'Y', code: 'bad_split' }]);
  });

  it('zero or unparsable rates and decimals never throw', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '1', price: '100' }),
      ev({ id: 'S', kind: 'sell', ...AAPL, shares: '0.5', price: '120', rate: '0' }),
      ev({ id: 'D', kind: 'dividend', ...AAPL, gross: '1', whtRate: '0.15', rate: 'abc' }),
      ev({ id: 'B', kind: 'buy', ...AAPL, shares: 'x1', price: '100' }),
    ], () => '0');
    expect(l.realized[0].proceedsThb).toBeNull();
    expect(l.warnings).toEqual(expect.arrayContaining([
      { eventId: 'S', code: 'missing_rate' }, { eventId: 'D', code: 'missing_rate' },
      { eventId: 'D', code: 'bad_value' }, { eventId: 'B', code: 'bad_value' },
    ]));
    expect(l.holdings[0].shares).toEqual(q('0.5'));
  });

  it('negative values are rejected as bad_value and the event skipped', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ id: 'N1', kind: 'buy', ...AAPL, shares: '1', price: '-1', commission: '1' }),
      ev({ id: 'N2', kind: 'buy', ...AAPL, shares: '1', amount: '-2', vat: '2' }),
    ], noRate);
    expect(l.warnings).toEqual([{ eventId: 'N1', code: 'bad_value' }, { eventId: 'N2', code: 'bad_value' }]);
    expect(l.holdings).toEqual([]);
    expect(l.usdLots).toHaveLength(1);
    expect(l.usdLots[0]).toMatchObject({ usdLeft: q('100'), thbCostLeft: q('3200') });
  });

  it('never throws on random garbage (2,000 events)', () => {
    let seed = 12345;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
    const vals = ['0', 'abc', '', '-1', '-0.5', '1', '2.5', '0.0000001', '100', '-100', undefined, '1e3', '.', '33'];
    const kinds: StockEvent['kind'][] = ['fx_buy', 'fx_sell', 'deposit', 'withdraw', 'buy', 'sell', 'dividend', 'split', 'free_share'];
    const fields = ['shares', 'price', 'amount', 'thb', 'usd', 'rate', 'commission', 'vat', 'otherFee', 'gross', 'whtRate', 'wht', 'net', 'ratioFrom', 'ratioTo'] as const;
    const evs: StockEvent[] = [];
    for (let i = 0; i < 2000; i++) {
      const e: StockEvent = { id: 'r' + i, date: '2026-12-' + String(1 + Math.floor(rnd() * 28)).padStart(2, '0'), createdAt: String(i), kind: pick(kinds),
        market: pick(['US', 'TH', undefined] as const), symbol: pick(['NASDAQ:AAPL', 'PTT', undefined]),
        feeCurrency: pick(['USD', 'THB', undefined] as const), rateSource: pick(['slip', 'daily', undefined] as const) };
      for (const f of fields) { const v = pick(vals); if (v !== undefined) (e as unknown as Record<string, string>)[f] = v; }
      evs.push(e);
    }
    expect(() => computeLedger(evs, () => pick(['0', 'abc', '33', null, '-1']))).not.toThrow();
  });

  it('net-only dividend without whtRate uses the default rate and is estimated', () => {
    const l = computeLedger([
      ev({ kind: 'dividend', ...AAPL, net: '8.5', rate: '34', rateSource: 'slip' }),
      ev({ kind: 'dividend', market: 'TH', symbol: 'PTT', net: '90' }),
    ], noRate);
    expect(l.dividends[0]).toMatchObject({ gross: q('10'), wht: q('1.5'), estimated: true });
    expect(l.dividends[1]).toMatchObject({ gross: q('100'), wht: q('10'), estimated: true });
  });

  it('dividend net-only slip is marked estimated', () => {
    const l = computeLedger([
      ev({ id: 'D', kind: 'dividend', ...AAPL, net: '8.5', whtRate: '0.15' }),
    ], () => '34');
    expect(l.dividends).toEqual([{ eventId: 'D', date: '2026-12-01', market: 'US', symbol: 'NASDAQ:AAPL',
      gross: q('10'), wht: q('1.5'), net: q('8.5'), grossThb: q('340'), whtThb: q('51'), netThb: q('289'), estimated: true }]);
    expect(l.usdLots).toEqual([{ sourceId: 'D', date: '2026-12-01', usdLeft: q('8.5'), thbCostLeft: q('289'), estimated: true }]);
    expect(l.warnings).toEqual([{ eventId: 'D', code: 'rate_estimated' }]);
  });

  it('fees in a different currency are converted with the event rate', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '1', price: '100', commission: '32', feeCurrency: 'THB', rate: '32', rateSource: 'slip' }),
    ], noRate);
    expect(l.holdings[0]).toMatchObject({ costNative: q('101'), costThb: q('3232') });
    expect(l.feesThb).toEqual([{ date: '2026-12-01', thb: q('32') }]);
    expect(l.warnings).toEqual([]);
  });

  it('missing rate leaves THB out and warns, never guesses', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32'),
      ev({ kind: 'buy', ...AAPL, shares: '1', price: '100' }),
      ev({ id: 'S', kind: 'sell', ...AAPL, shares: '1', price: '120' }),
      ev({ id: 'B2', kind: 'buy', ...AAPL, shares: '1', price: '60' }),
    ], noRate);
    expect(l.realized[0]).toMatchObject({ proceedsNative: q('120'), gainNative: q('20'), costThb: q('3200'), proceedsThb: null, gainThb: null });
    expect(l.usdLots).toEqual([{ sourceId: 'S', date: '2026-12-01', usdLeft: q('60'), thbCostLeft: null, estimated: true }]);
    expect(l.holdings[0]).toMatchObject({ costNative: q('60'), costThb: q(0), costThbIncomplete: true });
    expect(l.warnings).toEqual([{ eventId: 'S', code: 'missing_rate' }, { eventId: 'B2', code: 'missing_rate' }]);
  });

  it('TH dividend with WHT 10%', () => {
    const l = computeLedger([
      ev({ id: 'D', kind: 'dividend', market: 'TH', symbol: 'PTT', gross: '100', whtRate: '0.10' }),
    ], noRate);
    expect(l.dividends).toEqual([{ eventId: 'D', date: '2026-12-01', market: 'TH', symbol: 'PTT',
      gross: q('100'), wht: q('10'), net: q('90'), grossThb: q('100'), whtThb: q('10'), netThb: q('90'), estimated: false }]);
    expect(l.usdLots).toEqual([]);
    expect(l.warnings).toEqual([]);
  });

  it('determinism with equal dates and createdAt (ties broken by id)', () => {
    const t = '2026-12-01T00:00:00';
    const evs = [
      ev({ id: 'a', kind: 'fx_buy', usd: '100', thb: '3200', rate: '32', createdAt: t }),
      ev({ id: 'b', kind: 'fx_buy', usd: '100', thb: '3500', rate: '35', createdAt: t }),
      ev({ id: 'c', kind: 'buy', ...AAPL, shares: '1.5', price: '100', createdAt: t }),
    ];
    const x = computeLedger(evs, noRate);
    const y = computeLedger([evs[2], evs[1], evs[0]], noRate);
    expect(x.holdings[0].costThb).toEqual(q('4950'));
    expect(y).toEqual(x);
  });

  it('skips deleted events; deposit/withdraw change nothing', () => {
    const l = computeLedger([
      fxBuy('100', '3200', '32', { deleted: true }),
      ev({ kind: 'deposit', thb: '5000', walletId: 'w1' }),
      ev({ kind: 'withdraw', thb: '1000', walletId: 'w1' }),
    ], noRate);
    expect(l.usdLots).toEqual([]);
    expect(l.holdings).toEqual([]);
    expect(l.warnings).toEqual([]);
  });

  it('I6: NASDAQ:AAPL, AAPL and aapl are one US holding; no oversell; query symbol keeps the exchange', () => {
    const l = computeLedger([
      ev({ kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', date: '2026-12-01', shares: '2', price: '100', rate: '35' }),
      ev({ kind: 'buy', market: 'US', symbol: ' aapl ', date: '2026-12-02', shares: '1', price: '100', rate: '35' }),
      ev({ kind: 'sell', market: 'US', symbol: 'AAPL', date: '2026-12-03', shares: '2.5', price: '110', rate: '35' }),
    ], noRate);
    expect(l.holdings).toHaveLength(1);
    expect(l.holdings[0]).toMatchObject({ market: 'US', symbol: 'AAPL', querySymbol: 'NASDAQ:AAPL' });
    expect(l.holdings[0].shares).toEqual(q('0.5'));
    expect(codes(l)).not.toContain('oversell');
    expect(l.realized[0].gainNative).not.toBeNull();
    expect(l.realized[0].symbol).toBe('AAPL');
  });

  it('I6: query symbol is the most recent exchange-qualified spelling (NYSE:V stays NYSE:V); TH keeps its own', () => {
    const l = computeLedger([
      ev({ kind: 'buy', market: 'US', symbol: 'NYSE:V', date: '2026-12-01', shares: '1', price: '1', rate: '35' }),
      ev({ kind: 'buy', market: 'US', symbol: 'v', date: '2026-12-02', shares: '1', price: '1', rate: '35' }),
      ev({ kind: 'buy', market: 'TH', symbol: 'ptt', date: '2026-12-02', shares: '1', price: '1' }),
      ev({ kind: 'buy', market: 'US', symbol: 'MSFT', date: '2026-12-02', shares: '1', price: '1', rate: '35' }),
    ], noRate);
    const by = Object.fromEntries(l.holdings.map(h => [h.market + '|' + h.symbol, h.querySymbol]));
    expect(by).toEqual({ 'US|V': 'NYSE:V', 'TH|PTT': 'PTT', 'US|MSFT': 'MSFT' });
  });
});
