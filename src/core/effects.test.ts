import { describe, it, expect } from 'vitest';
import { effectOf } from './effects';
import type { Tx } from './types';

let n = 0;
const tx = (p: Partial<Tx> & Pick<Tx, 'kind' | 'amount'>): Tx => ({
  id: 't' + ++n, date: '2026-12-22', createdAt: '2026-12-22T00:00:00Z', ...p,
});
const m = new Map<string, Tx>();

describe('effectOf', () => {
  it('plain expense', () => {
    const e = effectOf(tx({ kind: 'expense', amount: 5000, walletId: 'k' }), m);
    expect(e.wallet).toEqual({ k: -5000 }); expect(e.variable).toBe(5000); expect(e.dashExpense).toBe(5000);
    expect(e.friend).toEqual({}); expect(e.dashIncome).toBe(0);
  });
  it('split expense counts only my share', () => {
    const e = effectOf(tx({ kind: 'expense', amount: 60000, walletId: 'k', splits: [{ friendId: 'a', amount: 20000 }, { friendId: 'b', amount: 20000 }] }), m);
    expect(e.wallet).toEqual({ k: -60000 }); expect(e.variable).toBe(20000); expect(e.dashExpense).toBe(20000); expect(e.friend).toEqual({ a: 20000, b: 20000 });
  });
  it('friend_paid does not touch wallets', () => {
    const e = effectOf(tx({ kind: 'friend_paid', amount: 8000, friendId: 'a' }), m);
    expect(e.wallet).toEqual({}); expect(e.variable).toBe(8000); expect(e.dashExpense).toBe(8000); expect(e.friend).toEqual({ a: -8000 });
  });
  it('bill', () => {
    const e = effectOf(tx({ kind: 'bill', amount: 90000, walletId: 'k' }), m);
    expect(e.wallet).toEqual({ k: -90000 }); expect(e.billPaid).toBe(90000); expect(e.dashExpense).toBe(90000); expect(e.variable).toBe(0);
  });
  it('income', () => {
    const e = effectOf(tx({ kind: 'income', amount: 100000, walletId: 'k' }), m);
    expect(e.wallet).toEqual({ k: 100000 }); expect(e.dashIncome).toBe(100000); expect(e.dashExpense).toBe(0);
  });
  it('transfer is not income/expense; fee is variable', () => {
    const e = effectOf(tx({ kind: 'transfer', amount: 10000, fee: 100, walletId: 'f', toWalletId: 't' }), m);
    expect(e.wallet).toEqual({ f: -10100, t: 10000 }); expect(e.variable).toBe(100); expect(e.dashExpense).toBe(100); expect(e.dashIncome).toBe(0);
  });
  it('transfer without fee', () => {
    const e = effectOf(tx({ kind: 'transfer', amount: 10000, walletId: 'f', toWalletId: 't' }), m);
    expect(e.wallet).toEqual({ f: -10000, t: 10000 }); expect(e.variable).toBe(0); expect(e.dashExpense).toBe(0);
  });
  it('settle_in / settle_out', () => {
    const i = effectOf(tx({ kind: 'settle_in', amount: 3000, walletId: 'k', friendId: 'a' }), m);
    expect(i.wallet).toEqual({ k: 3000 }); expect(i.friend).toEqual({ a: -3000 }); expect(i.dashIncome).toBe(0);
    const o = effectOf(tx({ kind: 'settle_out', amount: 3000, walletId: 'k', friendId: 'a' }), m);
    expect(o.wallet).toEqual({ k: -3000 }); expect(o.friend).toEqual({ a: 3000 }); expect(o.dashExpense).toBe(0);
  });
  it('savings_spend / extra_spend hit dashExpense only', () => {
    for (const kind of ['savings_spend', 'extra_spend'] as const) {
      const e = effectOf(tx({ kind, amount: 7000, walletId: 's' }), m);
      expect(e.wallet).toEqual({ s: -7000 }); expect(e.dashExpense).toBe(7000); expect(e.variable).toBe(0);
    }
  });
  it('topup behaves like transfer plus topup', () => {
    const e = effectOf(tx({ kind: 'topup', amount: 20000, fee: 50, walletId: 'x', toWalletId: 'k' }), m);
    expect(e.wallet).toEqual({ x: -20050, k: 20000 }); expect(e.topup).toBe(20000); expect(e.variable).toBe(50); expect(e.dashIncome).toBe(0);
  });
  it('refund in the same week returns weekly budget', () => {
    const orig = tx({ kind: 'expense', amount: 50000, walletId: 'k', date: '2026-12-22' });
    const e = effectOf(tx({ kind: 'refund', amount: 50000, walletId: 'k', refundOf: orig.id, date: '2026-12-23' }), new Map([[orig.id, orig]]));
    expect(e.wallet).toEqual({ k: 50000 }); expect(e.variable).toBe(-50000); expect(e.dashExpense).toBe(-50000);
  });
  it('refund in a later week returns no weekly budget', () => {
    const orig = tx({ kind: 'expense', amount: 50000, walletId: 'k', date: '2026-12-22' });
    const e = effectOf(tx({ kind: 'refund', amount: 50000, walletId: 'k', refundOf: orig.id, date: '2027-01-05' }), new Map([[orig.id, orig]]));
    expect(e.variable).toBe(0); expect(e.dashExpense).toBe(-50000); expect(e.wallet).toEqual({ k: 50000 });
  });
  it('refund of a deleted original returns no weekly budget', () => {
    const orig = tx({ kind: 'expense', amount: 50000, walletId: 'k', date: '2026-12-22', deleted: true });
    const e = effectOf(tx({ kind: 'refund', amount: 50000, walletId: 'k', refundOf: orig.id, date: '2026-12-23' }), new Map([[orig.id, orig]]));
    expect(e.variable).toBe(0); expect(e.wallet).toEqual({ k: 50000 }); expect(e.dashExpense).toBe(-50000);
  });
  it('refund of an original dated before startDate returns no weekly budget', () => {
    const orig = tx({ kind: 'expense', amount: 50000, walletId: 'k', date: '2026-12-20' });
    const e = effectOf(tx({ kind: 'refund', amount: 50000, walletId: 'k', refundOf: orig.id, date: '2026-12-23' }), new Map([[orig.id, orig]]), '2026-12-21');
    expect(e.variable).toBe(0); expect(e.wallet).toEqual({ k: 50000 });
  });
  it('refund of an original on startDate still returns weekly budget', () => {
    const orig = tx({ kind: 'expense', amount: 50000, walletId: 'k', date: '2026-12-21' });
    const e = effectOf(tx({ kind: 'refund', amount: 50000, walletId: 'k', refundOf: orig.id, date: '2026-12-23' }), new Map([[orig.id, orig]]), '2026-12-21');
    expect(e.variable).toBe(-50000);
  });
  it('positive adjust counts nowhere but the wallet', () => {
    const e = effectOf(tx({ kind: 'adjust', amount: 2000, walletId: 'k' }), m);
    expect(e.wallet).toEqual({ k: 2000 }); expect(e.variable).toBe(0); expect(e.dashIncome).toBe(0); expect(e.dashExpense).toBe(0);
  });
  it('negative adjust is variable expense', () => {
    const e = effectOf(tx({ kind: 'adjust', amount: -2000, walletId: 'k' }), m);
    expect(e.wallet).toEqual({ k: -2000 }); expect(e.variable).toBe(2000); expect(e.dashExpense).toBe(2000);
  });
  it('deleted tx has no effect', () => {
    const e = effectOf(tx({ kind: 'expense', amount: 5000, walletId: 'k', deleted: true }), m);
    expect(e).toEqual({ wallet: {}, variable: 0, billPaid: 0, dashIncome: 0, dashExpense: 0, friend: {}, topup: 0 });
  });
});
