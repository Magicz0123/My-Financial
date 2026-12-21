import { describe, it, expect } from 'vitest';
import { walletBalance, spendableTotal, makeAdjustment, walletInUse, removalBlock } from './wallets';
import type { AppState, Tx, Wallet } from './types';

let n = 0;
const tx = (p: Partial<Tx> & Pick<Tx, 'kind' | 'amount'>): Tx => ({
  id: 't' + ++n, date: '2026-12-22', createdAt: '2026-12-22T00:00:00Z', ...p,
});
const w = (id: string, role: Wallet['role'], openingBalance: number): Wallet => ({ id, name: id, type: 'bank', role, openingBalance });
const st = (txs: Tx[], extra: Partial<AppState> = {}): AppState => ({
  settings: { startDate: '2026-12-01', weeklyCeiling: 0, expectedSalary: 0, savingsWalletId: 's', extraWalletId: 'x' },
  overrides: {}, wallets: [w('k', 'normal', 100000), w('s', 'savings', 50000), w('x', 'extra', 20000)],
  categories: [], txs, friends: [], bills: [], pending: [], ...extra,
});

describe('walletBalance', () => {
  it('opening plus effects', () => {
    const s = st([tx({ kind: 'expense', amount: 5000, walletId: 'k' }), tx({ kind: 'income', amount: 30000, walletId: 'k' }),
      tx({ kind: 'transfer', amount: 10000, fee: 100, walletId: 'k', toWalletId: 's' }), tx({ kind: 'expense', amount: 999, walletId: 'k', deleted: true })]);
    expect(walletBalance(s, 'k')).toBe(100000 - 5000 + 30000 - 10100);
    expect(walletBalance(s, 's')).toBe(60000);
  });
  it('pending transfer does not change balance', () => {
    const s = st([], { pending: [{ id: 'p', key: 'savings15:t1', reason: 'savings15', toWalletId: 's', fromWalletId: 'k', amount: 15000, status: 'pending', createdAt: '2026-12-22T00:00:00Z' }] });
    expect(walletBalance(s, 'k')).toBe(100000); expect(walletBalance(s, 's')).toBe(50000);
  });
  it('unknown wallet is 0', () => { expect(walletBalance(st([]), 'zzz')).toBe(0); });
});

describe('spendableTotal', () => {
  it('excludes savings and extra wallets', () => {
    expect(spendableTotal(st([tx({ kind: 'expense', amount: 5000, walletId: 'k' })]))).toBe(95000);
  });
});

describe('spendableTotal with archived wallets', () => {
  it('excludes archived normal wallets but keeps their balance computable', () => {
    const s = st([], { wallets: [w('k', 'normal', 100000), { ...w('o', 'normal', 7000), archived: true }, w('s', 'savings', 50000), w('x', 'extra', 20000)] });
    expect(spendableTotal(s)).toBe(100000);
    expect(walletBalance(s, 'o')).toBe(7000);
  });
});

describe('walletInUse', () => {
  const base = () => st([]);
  it('false when nothing references it', () => { expect(walletInUse(base(), 'k')).toBe(false); });
  it('true for tx walletId / toWalletId, ignoring deleted txs', () => {
    expect(walletInUse(st([tx({ kind: 'expense', amount: 1, walletId: 'k' })]), 'k')).toBe(true);
    expect(walletInUse(st([tx({ kind: 'transfer', amount: 1, walletId: 'k', toWalletId: 's' })]), 's')).toBe(true);
    expect(walletInUse(st([tx({ kind: 'expense', amount: 1, walletId: 'k', deleted: true })]), 'k')).toBe(false);
  });
  it('true for open pending transfer but not done/cancelled', () => {
    const p = (status: 'pending' | 'done' | 'cancelled') => ({ id: 'p' + status, key: 'k' + status, reason: 'savings15' as const, toWalletId: 's', fromWalletId: 'k', amount: 1, status, createdAt: 'x' });
    expect(walletInUse(st([], { pending: [p('pending')] }), 'k')).toBe(true);
    expect(walletInUse(st([], { pending: [p('pending')] }), 's')).toBe(true);
    expect(walletInUse(st([], { pending: [p('done'), p('cancelled')] }), 'k')).toBe(false);
  });
  it('true for a live bill using it', () => {
    const b = (deleted?: boolean) => ({ id: 'b', month: '2026-12', name: 'n', estimate: 1, dueDay: 1, walletId: 'k', deleted });
    expect(walletInUse(st([], { bills: [b()] }), 'k')).toBe(true);
    expect(walletInUse(st([], { bills: [b(true)] }), 'k')).toBe(false);
  });
});

describe('removalBlock', () => {
  it('blocks main savings / extra destination', () => {
    expect(removalBlock(st([]), 's')).toBe('main');
    expect(removalBlock(st([]), 'x')).toBe('main');
  });
  it('blocks the last normal wallet only', () => {
    expect(removalBlock(st([]), 'k')).toBe('last');
    const two = st([], { wallets: [w('k', 'normal', 0), w('k2', 'normal', 0), w('s', 'savings', 0), w('x', 'extra', 0)] });
    expect(removalBlock(two, 'k')).toBeNull();
    const oneArchived = st([], { wallets: [w('k', 'normal', 0), { ...w('k2', 'normal', 0), archived: true }, w('s', 'savings', 0), w('x', 'extra', 0)] });
    expect(removalBlock(oneArchived, 'k')).toBe('last');
  });
  it('allows a non-main savings wallet', () => {
    const s = st([], { wallets: [w('k', 'normal', 0), w('s', 'savings', 0), w('s2', 'savings', 0), w('x', 'extra', 0)] });
    expect(removalBlock(s, 's2')).toBeNull();
  });
});

describe('makeAdjustment', () => {
  const now = new Date('2026-12-22T10:00:00Z');
  it('creates signed adjust tx', () => {
    const s = st([], { wallets: [w('k', 'normal', 50000)] });
    const t = makeAdjustment(s, 'k', 48000, now, () => 'adj1');
    expect(t).toMatchObject({ id: 'adj1', kind: 'adjust', amount: -2000, walletId: 'k', date: '2026-12-22', createdAt: now.toISOString() });
  });
  it('positive difference', () => {
    const s = st([], { wallets: [w('k', 'normal', 50000)] });
    expect(makeAdjustment(s, 'k', 51000, now, () => 'a')?.amount).toBe(1000);
  });
  it('equal gives null', () => {
    const s = st([], { wallets: [w('k', 'normal', 50000)] });
    expect(makeAdjustment(s, 'k', 50000, now, () => 'a')).toBeNull();
  });
});
