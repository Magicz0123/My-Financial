import { describe, expect, it } from 'vitest';
import { goalPlans, goalsOf } from './goal';
import type { AppState, Settings } from './types';

const NOW = new Date('2026-12-21T05:00:00Z');
const G = { id: 'a', name: 'ซื้อคอม', target: 5000000, monthly: 350000 };
const st = (goals: unknown, opening = 0, over: Partial<AppState> = {}, set: Partial<Settings> = {}): AppState => ({
  settings: { startDate: '2026-12-01', weeklyCeiling: 0, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e', savingsGoals: goals as never, ...set },
  overrides: {}, categories: [], txs: [], friends: [], bills: [], pending: [],
  wallets: [{ id: 'w-s', name: 'ออม', type: 'bank', role: 'savings', openingBalance: opening }, { id: 'w-s2', name: 'ออม2', type: 'bank', role: 'savings', openingBalance: 700000 }, { id: 'w1', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 0 }], ...over,
});
const plans = (s: AppState) => goalPlans(s, NOW).plans;

describe('goalsOf', () => {
  it('reads the list on this phone and the JSON text from the sheet, skipping broken entries', () => {
    const list = [G, { ...G, id: 'b', name: '' }, null, { ...G, id: 'c', target: 0 }, { ...G, id: 'd', rate: 6, walletId: 'w-s2' }];
    for (const v of [list, JSON.stringify(list)]) expect(goalsOf(st(v).settings).map((g) => g.id)).toEqual(['a', 'd']);
  });
  it('keeps the single goal set before there could be many, until the list is saved', () => {
    const old = { name: 'เดิม', target: 100, monthly: 0 };
    expect(goalsOf(st(undefined, 0, {}, { savingsGoal: old }).settings)).toEqual([{ ...old, id: 'g1' }]);
    expect(goalsOf(st(undefined, 0, {}, { savingsGoal: JSON.stringify(old) }).settings)).toHaveLength(1);
    expect(goalsOf(st([], 0, {}, { savingsGoal: old }).settings)).toEqual([]);
  });
  it.each([undefined, null, '', 'abc', 5, {}])('no goals for %j', (v) => expect(goalsOf(st(v).settings)).toEqual([]));
  it('gives every goal its own id and ignores an unknown growth rate', () => {
    const g = goalsOf(st([{ ...G }, { ...G, rate: 99 }]).settings);
    expect(new Set(g.map((x) => x.id)).size).toBe(2);
    expect(g[1].rate).toBeUndefined();
  });
});

describe('goalPlans', () => {
  it('counts the real balance of the savings wallet', () => {
    const s = st([G], 2000000, { txs: [
      { id: 'a', date: '2026-12-20', kind: 'transfer', amount: 250000, walletId: 'w1', toWalletId: 'w-s', createdAt: '' },
      { id: 'b', date: '2026-12-20', kind: 'transfer', amount: 999900, walletId: 'w1', toWalletId: 'w-s', createdAt: '', deleted: true },
    ] });
    expect(plans(s)[0]).toMatchObject({ saved: 2250000, left: 2750000, percent: 45, reached: false, months: 8, eta: '2027-08' });
  });
  it('rounds the percent down; reached at exactly the target; a negative balance is 0%', () => {
    expect(plans(st([G], 4999999))[0]).toMatchObject({ percent: 99, reached: false, months: 1 });
    expect(plans(st([G], 5000000))[0]).toMatchObject({ percent: 100, reached: true, left: 0, months: 0, eta: null });
    expect(plans(st([G], -100))[0]).toMatchObject({ saved: 0, percent: 0, left: 5000000 });
  });
  it('never counts the same money twice: the first goal fills up, the rest flows to the next', () => {
    const p = plans(st([{ ...G, target: 1000000, monthly: 100000 }, { ...G, id: 'b', target: 2000000, monthly: 100000 }, { ...G, id: 'c' }], 1500000));
    expect(p.map((x) => x.saved)).toEqual([1000000, 500000, 0]);
  });
  it('dates follow the same order, with everything saved each month going to the first unfinished goal', () => {
    const p = plans(st([{ ...G, target: 1000000, monthly: 100000 }, { ...G, id: 'b', target: 1000000, monthly: 100000 }]));
    expect(p.map((x) => x.months)).toEqual([5, 10]);
  });
  it('a goal can count another savings wallet, and then they do not share', () => {
    const p = plans(st([G, { ...G, id: 'b', walletId: 'w-s2' }, { ...G, id: 'c', walletId: 'gone' }], 100));
    expect(p.map((x) => [x.walletId, x.saved])).toEqual([['w-s', 100], ['w-s2', 700000], ['w-s', 0]]);
  });
  it('growth only brings the date closer, it never adds to what is saved', () => {
    const [safe] = plans(st([{ ...G, target: 100000000 }], 5000000)), [grow] = plans(st([{ ...G, target: 100000000, rate: 7 }], 5000000));
    expect(grow.saved).toBe(safe.saved);
    expect(grow.months!).toBeLessThan(safe.months!);
  });
  it('gives no date without a monthly amount, or beyond 50 years', () => {
    for (const monthly of [0, 100]) expect(plans(st([{ ...G, monthly }]))[0]).toMatchObject({ months: null, eta: null });
  });
  it('sums the open transfers waiting to go into any goal wallet', () => {
    const p = (id: string, toWalletId: string, status: 'pending' | 'done', amount: number) => ({ id, key: id, reason: 'leftover_week' as const, toWalletId, amount, status, createdAt: '' });
    const pending = [p('1', 'w-s', 'pending', 100), p('2', 'w-s2', 'pending', 50), p('3', 'w-e', 'pending', 7), p('4', 'w-s', 'done', 9)];
    expect(goalPlans(st([G], 0, { pending }), NOW).waiting).toBe(100);
    expect(goalPlans(st([G, { ...G, id: 'b', walletId: 'w-s2' }], 0, { pending }), NOW).waiting).toBe(150);
  });
});
