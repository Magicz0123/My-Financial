import { describe, it, expect } from 'vitest';
import type { AppState, Tx, TxKind } from './types';
import { weekRows, weekStatus } from './week';

const at = (d: string) => new Date(`${d}T12:00:00+07:00`);
let n = 0;
const tx = (date: string, kind: TxKind, amount: number, extra: Partial<Tx> = {}): Tx =>
  ({ id: `t${++n}`, date, kind, amount, walletId: 'w1', createdAt: '', ...extra });
const mk = (txs: Tx[] = [], overrides: Record<string, number> = {}): AppState => ({
  settings: { startDate: '2026-12-21', weeklyCeiling: 210000, expectedSalary: 0, savingsWalletId: 'sv', extraWalletId: 'ex' },
  overrides, wallets: [], categories: [], txs, friends: [], bills: [], pending: [],
});

describe('weekRows / weekStatus', () => {
  it('first week is prorated 6/7', () => {
    const [r] = weekRows(mk(), '2026-12-21');
    expect(r).toMatchObject({ weekStart: '2026-12-20', base: 180000, savings: 27000, carryIn: 0, topup: 0, budget: 153000, spent: 0, leftover: 153000 });
  });
  it('spending today is not averaged', () => {
    const s = weekStatus(mk([tx('2026-12-21', 'expense', 10000)]), at('2026-12-21'));
    expect(s).toMatchObject({ todayBudget: 25500, spentToday: 10000, shown: 15500, daysLeft: 6 });
  });
  it('backdated spend changes today immediately', () => {
    const now = at('2026-12-23');
    const before = weekStatus(mk(), now).todayBudget;
    const after = weekStatus(mk([tx('2026-12-22', 'expense', 30000)]), now).todayBudget;
    expect(before).toBe(38200); // floorBaht(153000/4=38250)
    expect(after).toBeLessThan(before);
  });
  it('saturday divides by 1', () => {
    const s = weekStatus(mk([tx('2026-12-22', 'expense', 12345)]), at('2026-12-26'));
    expect(s.daysLeft).toBe(1);
    expect(s.todayBudget).toBe(140600); // floorBaht(153000-12345=140655)
    expect(s.weekRemaining).toBe(140655);
  });
  it('overspend carries into next week', () => {
    const rows = weekRows(mk([tx('2026-12-22', 'expense', 173000)]), '2026-12-28');
    expect(rows[0].leftover).toBe(-20000);
    expect(rows[1]).toMatchObject({ weekStart: '2026-12-27', carryIn: 20000, budget: 210000 - 31500 - 20000 });
  });
  it('overspend larger than a whole week chains', () => {
    const rows = weekRows(mk([tx('2026-12-22', 'expense', 653000)]), '2027-01-11');
    expect(rows[0].leftover).toBe(-500000);
    expect(rows[1]).toMatchObject({ carryIn: 500000, budget: -321500, leftover: -321500 });
    expect(rows[2]).toMatchObject({ carryIn: 321500, budget: -143000 });
    expect(rows[3]).toMatchObject({ carryIn: 143000, budget: 35500 });
  });
  it('override applies only to its week', () => {
    const rows = weekRows(mk([], { 'W:2027-01-03': 100000 }), '2027-01-10');
    expect(rows.map((r) => r.base)).toEqual([180000, 210000, 100000, 210000]);
    expect(rows[2].savings).toBe(15000);
  });
  it('topup raises this week budget', () => {
    const s = weekStatus(mk([tx('2026-12-22', 'topup', 50000, { toWalletId: 'w2' })]), at('2026-12-22'));
    expect(s.budget).toBe(203000);
  });
  it('bills and transfers do not touch the week', () => {
    const s = weekStatus(mk([
      tx('2026-12-22', 'bill', 90000), tx('2026-12-22', 'transfer', 40000, { toWalletId: 'w2' }),
    ]), at('2026-12-22'));
    expect(s.budget).toBe(153000);
    expect(s.weekRemaining).toBe(153000);
  });
  it('ignores transactions before startDate', () => {
    const s = weekStatus(mk([tx('2026-12-20', 'expense', 99999)]), at('2026-12-21'));
    expect(s.weekRemaining).toBe(153000);
  });
  it('colors: green / orange under 20% / red when negative', () => {
    expect(weekStatus(mk([tx('2026-12-21', 'expense', 10000)]), at('2026-12-21')).color).toBe('green');
    expect(weekStatus(mk([tx('2026-12-21', 'expense', 21000)]), at('2026-12-21')).color).toBe('orange'); // shown 4500 < 5100
    expect(weekStatus(mk([tx('2026-12-21', 'expense', 26000)]), at('2026-12-21')).color).toBe('red');
    expect(weekStatus(mk([tx('2026-12-21', 'expense', 173000)]), at('2026-12-26')).color).toBe('red'); // todayBudget<=0
  });
  it('a refund of a pre-start expense in the first week does not inflate the budget', () => {
    const orig = tx('2026-12-20', 'expense', 50000);
    const [r] = weekRows(mk([orig, tx('2026-12-22', 'refund', 50000, { refundOf: orig.id })]), '2026-12-22');
    expect(r.spent).toBe(0);
    expect(r.budget).toBe(153000);
  });
  it('a future startDate (Fri 1 Jan) prorates its first week to 2/7 and ignores earlier entries', () => {
    const s = { ...mk([tx('2026-12-21', 'expense', 500000)]), settings: { ...mk().settings, startDate: '2027-01-01' } };
    expect(weekRows(s, '2027-01-02')).toEqual([
      { weekStart: '2026-12-27', base: 60000, savings: 9000, carryIn: 0, topup: 0, budget: 51000, spent: 0, leftover: 51000 },
    ]);
    const st = weekStatus(s, at('2026-12-21')); // before start: treated as the start day
    expect(st).toMatchObject({ weekStart: '2026-12-27', budget: 51000, spentToday: 0, daysLeft: 2, todayBudget: 25500 });
  });
});
