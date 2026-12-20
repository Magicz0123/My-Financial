import { describe, it, expect } from 'vitest';
import { friendBalances, equalSplit, friendsByUsage } from './friends';
import type { AppState, Friend, Tx } from './types';

let n = 0;
const tx = (p: Partial<Tx> & Pick<Tx, 'kind' | 'amount'>): Tx => ({
  id: 't' + ++n, date: '2026-12-01', createdAt: '2026-12-01T00:00:00Z', ...p,
});
const fr = (id: string): Friend => ({ id, name: id, remindAfterDays: 3, remindEveryDays: 3 });
const st = (txs: Tx[], friends: Friend[] = [fr('a'), fr('b')]): AppState => ({
  settings: { startDate: '2026-12-01', weeklyCeiling: 0, expectedSalary: 0, savingsWalletId: 's', extraWalletId: 'x' },
  overrides: {}, wallets: [], categories: [], txs, friends, bills: [], pending: [],
});

describe('friendBalances', () => {
  it('net balance is two-way', () => {
    const b = friendBalances(st([
      tx({ kind: 'expense', amount: 20000, walletId: 'k', splits: [{ friendId: 'a', amount: 20000 }] }),
      tx({ kind: 'friend_paid', amount: 10000, friendId: 'a', date: '2026-12-02' }),
    ]));
    expect(b.a.net).toBe(10000);
  });
  it('partial repayment clears oldest first and keeps clock on next item', () => {
    const b = friendBalances(st([
      tx({ kind: 'expense', amount: 20000, walletId: 'k', date: '2026-12-01', splits: [{ friendId: 'a', amount: 20000 }] }),
      tx({ kind: 'expense', amount: 10000, walletId: 'k', date: '2026-12-05', splits: [{ friendId: 'a', amount: 10000 }] }),
      tx({ kind: 'settle_in', amount: 20000, walletId: 'k', friendId: 'a', date: '2026-12-06' }),
    ]));
    expect(b.a).toEqual({ net: 10000, oldestOpen: '2026-12-05' });
  });
  it('partial repayment of the oldest item keeps its date', () => {
    const b = friendBalances(st([
      tx({ kind: 'expense', amount: 20000, walletId: 'k', date: '2026-12-01', splits: [{ friendId: 'a', amount: 20000 }] }),
      tx({ kind: 'settle_in', amount: 5000, walletId: 'k', friendId: 'a', date: '2026-12-02' }),
    ]));
    expect(b.a).toEqual({ net: 15000, oldestOpen: '2026-12-01' });
  });
  it('new charge does not reset oldestOpen', () => {
    const b = friendBalances(st([
      tx({ kind: 'expense', amount: 20000, walletId: 'k', date: '2026-12-01', splits: [{ friendId: 'a', amount: 20000 }] }),
      tx({ kind: 'expense', amount: 9000, walletId: 'k', date: '2026-12-10', splits: [{ friendId: 'a', amount: 9000 }] }),
    ]));
    expect(b.a).toEqual({ net: 29000, oldestOpen: '2026-12-01' });
  });
  it('fully settled friend has no oldestOpen; overpayment flips sign', () => {
    const base = tx({ kind: 'expense', amount: 10000, walletId: 'k', splits: [{ friendId: 'a', amount: 10000 }] });
    const settled = friendBalances(st([base, tx({ kind: 'settle_in', amount: 10000, walletId: 'k', friendId: 'a', date: '2026-12-02' })]));
    expect(settled.a).toEqual({ net: 0 });
    const over = friendBalances(st([base, tx({ kind: 'settle_in', amount: 15000, walletId: 'k', friendId: 'a', date: '2026-12-02' })]));
    expect(over.a).toEqual({ net: -5000 });
  });
  it('ignores deleted txs and orders by date regardless of array order', () => {
    const b = friendBalances(st([
      tx({ kind: 'settle_in', amount: 10000, walletId: 'k', friendId: 'a', date: '2026-12-03' }),
      tx({ kind: 'expense', amount: 10000, walletId: 'k', date: '2026-12-01', splits: [{ friendId: 'a', amount: 10000 }] }),
      tx({ kind: 'expense', amount: 7000, walletId: 'k', date: '2026-12-02', deleted: true, splits: [{ friendId: 'a', amount: 7000 }] }),
    ]));
    expect(b.a.net).toBe(0);
  });
});

describe('equalSplit', () => {
  it('600 baht among 2 friends + me', () => {
    expect(equalSplit(60000, ['a', 'b'])).toEqual([{ friendId: 'a', amount: 20000 }, { friendId: 'b', amount: 20000 }]);
  });
  it('remainder stays with me', () => {
    expect(equalSplit(100, ['a', 'b']).map((s) => s.amount)).toEqual([33, 33]);
  });
  it('no friends gives no splits', () => { expect(equalSplit(100, [])).toEqual([]); });
});

describe('friendsByUsage', () => {
  it('sorts by how often the user splits with each friend, most first', () => {
    const s = st([
      tx({ kind: 'expense', amount: 100, walletId: 'k', splits: [{ friendId: 'b', amount: 50 }] }),
      tx({ kind: 'expense', amount: 100, walletId: 'k', splits: [{ friendId: 'b', amount: 50 }, { friendId: 'a', amount: 50 }] }),
      tx({ kind: 'expense', amount: 100, walletId: 'k', deleted: true, splits: [{ friendId: 'a', amount: 50 }] }),
    ], [fr('a'), fr('b'), fr('c')]);
    expect(friendsByUsage(s).map((f) => f.id)).toEqual(['b', 'a', 'c']);
  });
  it('settle and friend_paid txs do not affect the order', () => {
    const s = st([
      tx({ kind: 'expense', amount: 100, walletId: 'k', splits: [{ friendId: 'a', amount: 50 }] }),
      tx({ kind: 'friend_paid', amount: 100, friendId: 'b' }), tx({ kind: 'friend_paid', amount: 100, friendId: 'b' }),
      tx({ kind: 'settle_in', amount: 100, walletId: 'k', friendId: 'b' }), tx({ kind: 'settle_out', amount: 100, walletId: 'k', friendId: 'b' }),
    ], [fr('b'), fr('a')]);
    expect(friendsByUsage(s).map((f) => f.id)).toEqual(['a', 'b']);
  });
  it('ties keep original order and deleted friends are hidden', () => {
    const s = st([], [fr('x'), { ...fr('y'), deleted: true }, fr('z')]);
    expect(friendsByUsage(s).map((f) => f.id)).toEqual(['x', 'z']);
  });
});
