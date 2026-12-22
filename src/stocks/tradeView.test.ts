import { describe, expect, it } from 'vitest';
import { tradeView } from './tradeView';
import { q, qToDecExact } from './num';
import type { Q } from './types';

const d = (a: Q | null | undefined) => (a ? qToDecExact(a) : a);

describe('tradeView (display only)', () => {
  it('buy: per share, value before fees, fees, total paid = value + fees, THB via rate', () => {
    const v = tradeView({ kind: 'buy', market: 'US', shares: '0.0153334', price: '186.52', commission: '0.01', vat: '0.0007', otherFee: '0' }, q('35.5'))!;
    expect(v.cur).toBe('USD');
    expect(d(v.perShare)).toBe('186.52');
    expect(d(v.value)).toBe('2.859985768');
    expect(d(v.fees)).toBe('0.0107');
    expect(d(v.total)).toBe('2.870685768');
    expect(d(v.thb)).toBe('101.909344764');
  });

  it('sell: net received = value - fees; slip amount wins over shares x price; per share from price', () => {
    const v = tradeView({ kind: 'sell', market: 'US', shares: '2', price: '100', amount: '199.99', commission: '1' }, null)!;
    expect(d(v.value)).toBe('199.99');
    expect(d(v.total)).toBe('198.99');
    expect(v.thb).toBeNull();
  });

  it('no price: per share = value / shares; TH trade THB equals total', () => {
    const v = tradeView({ kind: 'buy', market: 'TH', symbol: 'PTT', shares: '3', amount: '100', commission: '0.5' }, null)!;
    expect(v.cur).toBe('THB');
    expect(v.perShare).toEqual({ n: 100n, d: 3n });
    expect(d(v.total)).toBe('100.5');
    expect(d(v.thb)).toBe('100.5');
  });

  it('THB fees on a US trade convert with the rate, else total unknown', () => {
    const v = tradeView({ kind: 'buy', market: 'US', shares: '1', price: '10', commission: '35', feeCurrency: 'THB' }, q('35'))!;
    expect(d(v.total)).toBe('11');
    expect(d(v.thb)).toBe('385');
    const w = tradeView({ kind: 'buy', market: 'US', shares: '1', price: '10', commission: '35', feeCurrency: 'THB' }, null)!;
    expect(w.total).toBeNull();
    expect(w.feeCur).toBe('THB');
  });

  it('null for other kinds or missing shares; value null without price and amount', () => {
    expect(tradeView({ kind: 'dividend', gross: '1' }, null)).toBeNull();
    expect(tradeView({ kind: 'buy', price: '1' }, null)).toBeNull();
    expect(tradeView({ kind: 'buy', shares: 'x' }, null)).toBeNull();
    const v = tradeView({ kind: 'buy', market: 'US', shares: '1' }, null)!;
    expect(v.value).toBeNull();
    expect(v.total).toBeNull();
  });
});
