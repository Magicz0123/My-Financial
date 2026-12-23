import { describe, expect, it } from 'vitest';
import { goalOf, goalStatus } from './goal';
import type { AppState } from './types';

const NOW = new Date('2026-12-21T05:00:00Z');
const base = (goal: unknown, opening = 0, over: Partial<AppState> = {}): AppState => ({
  settings: { startDate: '2026-12-01', weeklyCeiling: 0, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e', savingsGoal: goal as never },
  overrides: {}, categories: [], txs: [], friends: [], bills: [], pending: [],
  wallets: [{ id: 'w-s', name: 'ออม', type: 'bank', role: 'savings', openingBalance: opening }, { id: 'w1', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 0 }], ...over,
});
const G = { name: 'ซื้อคอม', target: 5000000, monthly: 350000 };

describe('goalOf', () => {
  it('reads the object saved on this phone and the JSON text the sheet sends back', () => {
    expect(goalOf(G)).toEqual(G);
    expect(goalOf(JSON.stringify(G))).toEqual(G);
  });
  it.each([undefined, null, '', 'abc', '[]', 5, {}, { ...G, name: '' }, { ...G, target: 0 }, { ...G, target: 1.5 }, { ...G, target: '5' }, { ...G, monthly: -1 }])('no goal for %j', (v) => {
    expect(goalOf(v)).toBeNull();
  });
});

describe('goalStatus', () => {
  it('counts the real balance of the main savings wallet', () => {
    const s = base(G, 2000000, { txs: [
      { id: 'a', date: '2026-12-20', kind: 'transfer', amount: 250000, walletId: 'w1', toWalletId: 'w-s', createdAt: '2026-12-20T00:00:00Z' },
      { id: 'b', date: '2026-12-20', kind: 'transfer', amount: 999900, walletId: 'w1', toWalletId: 'w-s', createdAt: '2026-12-20T00:00:00Z', deleted: true },
    ] });
    expect(goalStatus(s, NOW)).toMatchObject({ saved: 2250000, left: 2750000, percent: 45, reached: false, months: 8, eta: '2027-08' });
  });
  it('rounds the percent down and the months up', () => {
    expect(goalStatus(base(G, 4999999), NOW)).toMatchObject({ percent: 99, reached: false, left: 1, months: 1, eta: '2027-01' });
  });
  it('is reached at exactly the target, and never passes 100%', () => {
    for (const v of [5000000, 9000000]) expect(goalStatus(base(G, v), NOW)).toMatchObject({ percent: 100, reached: true, left: 0, months: 0, eta: null });
  });
  it('a negative balance is 0% and the whole gap is still left', () => {
    expect(goalStatus(base(G, -100000), NOW)).toMatchObject({ saved: -100000, percent: 0, left: 5100000 });
  });
  it('gives no date without a monthly amount, or when it is more than 50 years away', () => {
    expect(goalStatus(base({ ...G, monthly: 0 }), NOW)).toMatchObject({ months: null, eta: null });
    expect(goalStatus(base({ ...G, monthly: 100 }), NOW)).toMatchObject({ months: null, eta: null });
  });
  it('sums only the open transfers waiting to go into savings', () => {
    const p = (id: string, toWalletId: string, status: 'pending' | 'done', amount: number) => ({ id, key: id, reason: 'leftover_week' as const, toWalletId, amount, status, createdAt: '' });
    const s = base(G, 0, { pending: [p('1', 'w-s', 'pending', 100), p('2', 'w-s', 'pending', 50), p('3', 'w-e', 'pending', 7), p('4', 'w-s', 'done', 9)] });
    expect(goalStatus(s, NOW).waiting).toBe(150);
  });
  it('still knows the savings when no goal is set', () => {
    expect(goalStatus(base(undefined, 12300), NOW)).toMatchObject({ goal: null, saved: 12300, percent: 0, reached: false, months: null, eta: null });
  });
});
