import { describe, expect, it } from 'vitest';
import { budgetsOf, budgetWeek, toSplit } from './catBudget';
import type { AppState, Tx } from './types';

const NOW = new Date('2026-12-24T05:00:00Z'); // พฤหัส; สัปดาห์เริ่มอาทิตย์ 20
let n = 0;
const tx = (o: Partial<Tx>): Tx => ({ id: 't' + ++n, date: '2026-12-21', kind: 'expense', amount: 100, categoryId: 'food', createdAt: '', ...o });
const st = (txs: Tx[], budgets: unknown = { food: 50000 }): AppState => ({
  settings: { startDate: '2026-12-06', weeklyCeiling: 400000, expectedSalary: 0, savingsWalletId: 's', extraWalletId: 'e', categoryBudgets: budgets as never },
  overrides: {}, wallets: [], friends: [], pending: [], bills: [], txs,
  categories: [{ id: 'food', name: 'อาหาร', emoji: '', color: '', kind: 'expense' }, { id: 'tea', name: 'ชา', parentId: 'food', emoji: '', color: '', kind: 'expense' }, { id: 'home', name: 'บ้าน', emoji: '', color: '', kind: 'expense' }, { id: 'old', name: 'เก่า', emoji: '', color: '', kind: 'expense', archived: true }],
});

describe('budgetsOf', () => {
  it('reads the object on this phone and the JSON text from the sheet, dropping bad or empty amounts', () => {
    const v = { food: 50000, a: 0, b: -1, c: 1.5, d: '5' };
    expect(budgetsOf(v)).toEqual({ food: 50000 });
    expect(budgetsOf(JSON.stringify(v))).toEqual({ food: 50000 });
  });
  it.each([undefined, null, '', 'x', '[]', 5])('no budgets for %j', (v) => expect(budgetsOf(v)).toEqual({}));
});

describe('budgetWeek', () => {
  it('counts this week only, sub-categories with their main one, and remembers last week', () => {
    const b = budgetWeek(st([tx({ amount: 1000 }), tx({ amount: 500, categoryId: 'tea' }), tx({ amount: 7000, date: '2026-12-19' }), tx({ amount: 9, date: '2026-12-12' }), tx({ amount: 9, date: '2026-12-25' })]), NOW);
    expect(b.rows).toEqual([{ id: 'food', cap: 50000, used: 1500, last: 7000 }]);
  });
  it('lists spending in categories without a budget separately, biggest first', () => {
    const b = budgetWeek(st([tx({ amount: 5, categoryId: undefined }), tx({ amount: 900, categoryId: 'home' })]), NOW);
    expect(b.others).toEqual([{ key: 'home', amount: 900 }, { key: 'none', amount: 5 }]);
  });
  it('counts what the weekly budget counts: my share, friend-paid, refunds; not bills or savings spending', () => {
    const paid = tx({ amount: 1000 });
    const b = budgetWeek(st([paid, tx({ kind: 'refund', refundOf: paid.id, categoryId: undefined, amount: 400 }), tx({ amount: 600, splits: [{ friendId: 'a', amount: 500 }] }), tx({ kind: 'friend_paid', amount: 30 }), tx({ kind: 'savings_spend', amount: 5000 }), tx({ kind: 'bill', amount: 5000 })]), NOW);
    expect(b.rows[0].used).toBe(730);
  });
  it('can leave out the record that is being edited', () => {
    const a = tx({ amount: 1000 });
    expect(budgetWeek(st([a, tx({ amount: 1 })]), NOW, a.id).rows[0].used).toBe(1);
  });
  it('ignores budgets of archived, deleted or sub-categories', () => {
    expect(budgetWeek(st([], { old: 5, gone: 5, tea: 5, home: 5 }), NOW).rows.map((r) => r.id)).toEqual(['home']);
  });
  it('the amount to split is the weekly ceiling after 15% savings', () => expect(toSplit(st([]))).toBe(340000));
});
