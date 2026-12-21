import { describe, it, expect } from 'vitest';
import { computeLedger } from './ledger';
import { taxYear } from './tax';
import type { StockEvent } from './types';
import { q, div } from './num';

let seq = 0;
const ev = (p: Partial<StockEvent> & Pick<StockEvent, 'kind'>): StockEvent => {
  seq++;
  return { id: p.id ?? 'x' + String(seq).padStart(3, '0'), date: '2026-01-02', createdAt: '2026-01-02T00:00:' + String(seq).padStart(2, '0'), ...p };
};
const noRate = () => null;
const AAPL = { market: 'US' as const, symbol: 'NASDAQ:AAPL' };
const run = (events: StockEvent[], year = 2026) => taxYear(computeLedger(events, noRate), events, year);

describe('taxYear', () => {
  it('year totals split US and TH dividends with WHT', () => {
    const t = run([
      ev({ kind: 'dividend', ...AAPL, gross: '100', wht: '15', net: '85', rate: '33', rateSource: 'slip' }),
      ev({ kind: 'dividend', market: 'TH', symbol: 'PTT', gross: '100', wht: '10', net: '90', companyTaxRate: '0.2' }),
    ]);
    expect(t.dividendsUS.grossThb).toEqual(q(3300));
    expect(t.dividendsUS.whtThb).toEqual(q(495));
    expect(t.dividendsUS.netThb).toEqual(q(2805));
    expect(t.dividendsUS.incomplete).toBe(false);
    expect(t.dividendsTH.grossThb).toEqual(q(100));
    expect(t.dividendsTH.whtThb).toEqual(q(10));
    expect(t.dividendsTH.netThb).toEqual(q(90));
    expect(t.dividendsTH.rows[0].companyTaxRate).toBe('0.2');
  });

  it('only the chosen tax year is counted (Dec 31 vs Jan 1)', () => {
    const events = [
      ev({ kind: 'dividend', ...AAPL, date: '2025-12-31', gross: '10', wht: '0', net: '10', rate: '30', rateSource: 'slip' }),
      ev({ kind: 'dividend', ...AAPL, date: '2026-01-01', gross: '20', wht: '0', net: '20', rate: '30', rateSource: 'slip' }),
      ev({ kind: 'dividend', ...AAPL, date: '2026-12-31', gross: '40', wht: '0', net: '40', rate: '30', rateSource: 'slip' }),
      ev({ kind: 'dividend', ...AAPL, date: '2027-01-01', gross: '80', wht: '0', net: '80', rate: '30', rateSource: 'slip' }),
    ];
    expect(run(events, 2026).dividendsUS.grossThb).toEqual(q(1800));
    expect(run(events, 2025).dividendsUS.grossThb).toEqual(q(300));
    expect(run(events, 2027).dividendsUS.grossThb).toEqual(q(2400));
  });

  it('realized gains split US/TH, TH is generally exempt, fees and free shares counted', () => {
    const t = run([
      ev({ kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '30' }),
      ev({ kind: 'sell', market: 'TH', symbol: 'PTT', date: '2026-02-01', shares: '100', price: '34', commission: '10' }),
      ev({ kind: 'free_share', market: 'TH', symbol: 'ADVANC', shares: '5', price: '200' }),
    ]);
    // buy fee 0; sell: proceeds 3400-10, cost 3000 -> 390
    expect(t.realizedTH.gainThb).toEqual(q(390));
    expect(t.realizedTH.note).toBe('generally_exempt');
    expect(t.realizedUS.gainThb).toEqual(q(0));
    expect(t.feesThb.total).toEqual(q(10));
    expect(t.freeSharesThb.total).toEqual(q(1000));
    expect(t.freeSharesThb.incomplete).toBe(false);
  });

  it('free shares without a value are incomplete, not zero-valued', () => {
    const t = run([ev({ kind: 'free_share', market: 'TH', symbol: 'ADVANC', shares: '5' })]);
    expect(t.freeSharesThb.total).toEqual(q(0));
    expect(t.freeSharesThb.incomplete).toBe(true);
  });

  it('null rate makes a line incomplete and sums only the known parts', () => {
    const t = run([
      ev({ kind: 'dividend', ...AAPL, gross: '100', wht: '15', net: '85', rate: '33', rateSource: 'slip' }),
      ev({ kind: 'dividend', ...AAPL, date: '2026-03-01', gross: '50', wht: '0', net: '50' }), // no rate
    ]);
    expect(t.dividendsUS.grossThb).toEqual(q(3300));
    expect(t.dividendsUS.incomplete).toBe(true);
    expect(t.dividendsUS.rows).toHaveLength(2);
  });

  it('remittance of unused usd is principal plus fx gain', () => {
    const t = run([
      ev({ kind: 'fx_buy', id: 'B', usd: '500', thb: '16000', rate: '32', rateSource: 'slip' }),
      ev({ kind: 'fx_sell', id: 'R', date: '2026-02-01', usd: '500', thb: '17250', rate: '34.5', rateSource: 'slip' }),
      ev({ kind: 'withdraw', id: 'W', date: '2026-02-02', thb: '17250' }),
    ]);
    expect(t.remittances).toHaveLength(1);
    const r = t.remittances[0];
    expect(r.thb).toEqual(q(17250));
    expect(r.incomplete).toBe(false);
    expect(r.parts).toEqual([{ source: 'unused_usd', principalThb: q(16000), gainThb: q(1250), from: ['B'], incomplete: false }]);
    expect(t.fxGainThb.total).toEqual(q(1250));
    expect(t.withdrawals).toEqual([{ eventId: 'W', date: '2026-02-02', thb: q(17250) }]);
  });

  it('remittance of sale money splits principal and gain; mixed dividend, sale and unused lots', () => {
    const t = run([
      ev({ kind: 'fx_buy', id: 'A', date: '2026-01-02', usd: '1000', thb: '32000', rate: '32', rateSource: 'slip' }),
      ev({ kind: 'buy', ...AAPL, id: 'BUY', date: '2026-01-02', shares: '10', price: '100' }), // consumes lot A: cost 32000
      ev({ kind: 'fx_buy', id: 'B', date: '2026-01-03', usd: '500', thb: '16000', rate: '32', rateSource: 'slip' }),
      ev({ kind: 'dividend', ...AAPL, id: 'D', date: '2026-01-04', gross: '100', wht: '15', net: '85', rate: '33', rateSource: 'slip' }), // lot 85 USD, 2805
      ev({ kind: 'sell', ...AAPL, id: 'S', date: '2026-01-05', shares: '5', price: '120', rate: '34', rateSource: 'slip' }), // 600 USD, cost 500, gain 100, lot 20400
      ev({ kind: 'fx_sell', id: 'R', date: '2026-01-10', usd: '1000', thb: '34500', rate: '34.5', rateSource: 'slip' }),
    ]);
    // FIFO draw: B 500 (16000), D 85 (2805), S 415 of 600 (20400*415/600 = 14110)
    const r = t.remittances[0];
    expect(r.thb).toEqual(q(34500));
    expect(r.incomplete).toBe(false);
    const by = Object.fromEntries(r.parts.map(p => [p.source, p]));
    expect(r.parts).toHaveLength(3);
    // received share: B 17250, D 2932.5, S 14317.5
    expect(by.unused_usd).toMatchObject({ principalThb: q(16000), gainThb: q(1250), from: ['B'] });
    expect(by.dividend).toMatchObject({ principalThb: q(0), gainThb: q(2805), from: ['D'] });
    expect(by.sale.principalThb).toEqual(div(q(35275), q(3))); // 14110 * 500/600
    expect(by.sale.gainThb).toEqual(div(q(7055), q(3))); // 14110 * 100/600
    expect(by.sale.from).toEqual(['S']);
    // total FX gain of the sell: 34500 - (16000+2805+14110)
    expect(t.fxGainThb.total).toEqual(q(1585));
  });

  it('a remittance with an unpriced sale lot is incomplete', () => {
    const t = run([
      ev({ kind: 'fx_buy', id: 'A', usd: '1000', thb: '32000', rate: '32', rateSource: 'slip' }),
      ev({ kind: 'buy', ...AAPL, id: 'BUY', shares: '10', price: '100' }),
      ev({ kind: 'sell', ...AAPL, id: 'S', date: '2026-01-05', shares: '10', price: '110' }), // no rate: lot thb unknown
      ev({ kind: 'fx_sell', id: 'R', date: '2026-01-10', usd: '1100', thb: '37400', rate: '34', rateSource: 'slip' }),
    ]);
    const r = t.remittances[0];
    expect(r.incomplete).toBe(true);
    expect(r.parts[0].source).toBe('sale');
    expect(r.parts[0].incomplete).toBe(true);
    expect(t.fxGainThb.incomplete).toBe(true);
  });
});
