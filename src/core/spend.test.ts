import { describe, expect, it } from 'vitest';
import { spendByCategory } from './spend';
import type { AppState, Tx } from './types';

let n = 0;
const tx = (o: Partial<Tx>): Tx => ({ id: 't' + ++n, date: '2026-12-10', kind: 'expense', amount: 100, createdAt: '', ...o });
const st = (txs: Tx[], over: Partial<AppState> = {}): AppState => ({
  settings: { startDate: '2026-12-01', weeklyCeiling: 0, expectedSalary: 0, savingsWalletId: 's', extraWalletId: 'e' },
  overrides: {}, wallets: [], friends: [], pending: [], bills: [], txs,
  categories: [{ id: 'food', name: 'อาหาร', emoji: '', color: '', kind: 'expense' }, { id: 'tea', name: 'ชา', parentId: 'food', emoji: '', color: '', kind: 'expense' }, { id: 'home', name: 'บ้าน', emoji: '', color: '', kind: 'expense' }], ...over,
});
const rows = (s: AppState) => Object.fromEntries(spendByCategory(s, '2026-12').rows.map((r) => [r.key, r.amount]));

describe('spendByCategory', () => {
  it('adds sub-categories to their main category, biggest first, only for that month', () => {
    const s = st([tx({ categoryId: 'food', amount: 300 }), tx({ categoryId: 'tea', amount: 50 }), tx({ categoryId: 'home', amount: 900 }), tx({ categoryId: 'home', amount: 7, date: '2026-11-30' }), tx({ categoryId: 'home', amount: 7, deleted: true })]);
    expect(spendByCategory(s, '2026-12')).toEqual({ total: 1250, rows: [{ key: 'home', amount: 900 }, { key: 'food', amount: 350 }] });
  });
  it('counts only my own share of a split, and what a friend paid for me', () => {
    expect(rows(st([tx({ categoryId: 'food', amount: 600, splits: [{ friendId: 'a', amount: 400 }] }), tx({ kind: 'friend_paid', friendId: 'a', categoryId: 'food', amount: 50 })]))).toEqual({ food: 250 });
  });
  it('counts bills (category from the bill), savings and extra spending', () => {
    const s = st([tx({ kind: 'bill', billId: 'b', amount: 500 }), tx({ kind: 'savings_spend', categoryId: 'home', amount: 10 }), tx({ kind: 'extra_spend', categoryId: 'food', amount: 20 })], { bills: [{ id: 'b', month: '2026-12', name: 'ไฟ', estimate: 1, dueDay: 1, categoryId: 'home' }] });
    expect(rows(s)).toEqual({ home: 510, food: 20 });
  });
  it('takes a refund off the category that was paid from', () => {
    const paid = tx({ categoryId: 'tea', amount: 300 });
    expect(rows(st([paid, tx({ kind: 'refund', refundOf: paid.id, amount: 100 })]))).toEqual({ food: 200 });
  });
  it('keeps fees, balance corrections and uncategorised spending apart; income and transfers are not spending', () => {
    const s = st([tx({ kind: 'transfer', amount: 9000, fee: 15 }), tx({ kind: 'transfer', amount: 9000 }), tx({ kind: 'adjust', amount: -40 }), tx({ kind: 'adjust', amount: 99 }), tx({ amount: 5 }), tx({ amount: 6, categoryId: 'gone' }), tx({ kind: 'income', amount: 1 })]);
    expect(rows(s)).toEqual({ fee: 15, adjust: 40, none: 11 });
    expect(spendByCategory(s, '2026-12').total).toBe(66);
  });
  it('survives categories that point at each other', () => {
    const c = (id: string, parentId: string) => ({ id, parentId, name: id, emoji: '', color: '', kind: 'expense' as const });
    expect(spendByCategory(st([tx({ categoryId: 'a' })], { categories: [c('a', 'b'), c('b', 'a')] }), '2026-12').total).toBe(100);
  });
});
