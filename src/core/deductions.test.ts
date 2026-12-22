import { describe, it, expect } from 'vitest';
import { capsOf, deductionsYear } from './deductions';
import type { Category, Tx } from './types';

const cat = (id: string, p: Partial<Category> = {}): Category => ({ id, name: id, emoji: 'x', color: '#000', kind: 'expense', ...p });
let n = 0;
const tx = (p: Partial<Tx>): Tx => ({ id: 't' + ++n, date: '2026-06-01', kind: 'expense', amount: 100, createdAt: '2026-06-01T00:00', ...p });

describe('deductionsYear', () => {
  const cats = [
    cat('ins', { deductionType: 'life_insurance' }),
    cat('don', { deductionType: 'donation' }),
    cat('health', { deductionType: 'health_insurance' }),
    cat('health-sub', { parentId: 'health' }),
    cat('food'),
  ];

  it('sums tagged expense categories and shows caps', () => {
    const r = deductionsYear([
      tx({ categoryId: 'ins', amount: 500000 }), tx({ categoryId: 'ins', amount: 250000 }),
      tx({ categoryId: 'don', amount: 100000 }), tx({ categoryId: 'food', amount: 99999 }),
    ], cats, { life_insurance: 10000000, rmf: 50000000 }, 2026);
    expect(r).toEqual([
      { type: 'donation', total: 100000 },
      { type: 'life_insurance', total: 750000, cap: 10000000 },
      { type: 'rmf', total: 0, cap: 50000000 },
    ]);
  });

  it('counts a subcategory through its parent', () => {
    const r = deductionsYear([tx({ categoryId: 'health-sub', amount: 4200 })], cats, {}, 2026);
    expect(r).toEqual([{ type: 'health_insurance', total: 4200 }]);
  });

  it('ignores deleted, non-expense and other-year txs; Dec 31 vs Jan 1', () => {
    const r = deductionsYear([
      tx({ categoryId: 'ins', amount: 1, date: '2026-12-31' }),
      tx({ categoryId: 'ins', amount: 10, date: '2027-01-01' }),
      tx({ categoryId: 'ins', amount: 100, date: '2025-12-31' }),
      tx({ categoryId: 'ins', amount: 1000, deleted: true }),
      tx({ categoryId: 'ins', amount: 10000, kind: 'income' }),
      tx({ amount: 100000 }),
    ], cats, {}, 2026);
    expect(r).toEqual([{ type: 'life_insurance', total: 1 }]);
  });

  it('counts bills, savings_spend and extra_spend; own share of split expenses; ignores other kinds', () => {
    const r = deductionsYear([
      tx({ categoryId: 'ins', kind: 'bill', amount: 1000 }),
      tx({ categoryId: 'ins', kind: 'savings_spend', amount: 200 }),
      tx({ categoryId: 'ins', kind: 'extra_spend', amount: 30 }),
      tx({ categoryId: 'ins', kind: 'expense', amount: 1000, splits: [{ friendId: 'f', amount: 400 }] }), // own 600
      tx({ categoryId: 'ins', kind: 'friend_paid', amount: 5000 }),
      tx({ categoryId: 'ins', kind: 'transfer', amount: 5000 }),
      tx({ categoryId: 'ins', kind: 'topup', amount: 5000 }),
      tx({ categoryId: 'ins', kind: 'adjust', amount: 5000 }),
      tx({ categoryId: 'ins', kind: 'settle_in', amount: 5000 }),
      tx({ categoryId: 'ins', kind: 'settle_out', amount: 5000 }),
    ], cats, {}, 2026);
    expect(r).toEqual([{ type: 'life_insurance', total: 1830 }]);
  });

  it('subtracts refunds, using the original category when the refund has none; totals are signed', () => {
    const r = deductionsYear([
      tx({ id: 'o', categoryId: 'ins', amount: 1000 }),
      tx({ kind: 'refund', categoryId: 'ins', amount: 100 }),
      tx({ kind: 'refund', refundOf: 'o', amount: 50 }),
    ], cats, {}, 2026);
    expect(r).toEqual([{ type: 'life_insurance', total: 850 }]);
    const neg = deductionsYear([tx({ kind: 'refund', categoryId: 'don', amount: 70 })], cats, {}, 2026);
    expect(neg).toEqual([{ type: 'donation', total: -70 }]);
  });

  it('month filter counts only that month', () => {
    const txs = [tx({ categoryId: 'ins', amount: 300, date: '2026-11-30' }), tx({ categoryId: 'ins', amount: 500, date: '2026-12-01' })];
    expect(deductionsYear(txs, cats, {}, 2026, 12)).toEqual([{ type: 'life_insurance', total: 500 }]);
    expect(deductionsYear(txs, cats, {}, 2026)).toEqual([{ type: 'life_insurance', total: 800 }]);
  });

  it('C1: caps that are not a plain object (e.g. JSON text from an old pull) count as no caps, never throw', () => {
    for (const bad of ['{"rmf":1000000}', '{}', null, undefined, 5, ['x'], true] as unknown[]) {
      const r = deductionsYear([tx({ categoryId: 'ins', amount: 500 })], cats, bad as any, 2026);
      expect(r).toEqual([{ type: 'life_insurance', total: 500 }]);
    }
    expect(capsOf({ rmf: 1000000, bad: '5', frac: 1.5, inf: Infinity })).toEqual({ rmf: 1000000 });
    expect(capsOf('{"rmf":1}')).toEqual({});
  });
});
