import { describe, expect, it } from 'vitest';
import type { AppState, Tx } from '../core/types';
import { beaverMood, otterMood, owlMood, squirrelMood, streakDays } from './sceneMood';

const NOW = new Date('2026-12-21T05:00:00Z'); // จันทร์ 21 ธ.ค. เวลาไทย
const tx = (date: string, o: Partial<Tx> = {}): Tx => ({ id: 'x' + date + (o.id ?? ''), date, kind: 'expense', amount: 100, walletId: 'w1', createdAt: date + 'T03:00:00Z', ...o });
const base = (txs: Tx[] = []): AppState => ({
  settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 's', extraWalletId: 'e' },
  overrides: {}, wallets: [], categories: [], txs, friends: [], bills: [], pending: [],
});

describe('otterMood', () => {
  it('follows the budget colour shown on the home page', () => {
    expect(otterMood('green').cls).toBe('m-green');
    expect(otterMood('orange').cls).toBe('m-amber');
    expect(otterMood('red').cls).toBe('m-over');
  });
  it('says something different for each colour', () => {
    expect(new Set((['green', 'orange', 'red'] as const).map((c) => otterMood(c).text)).size).toBe(3);
  });
});

describe('streakDays', () => {
  it('counts consecutive days back from today, ignoring deleted ones', () => {
    expect(streakDays([tx('2026-12-21'), tx('2026-12-20'), tx('2026-12-19'), tx('2026-12-17')], '2026-12-21')).toBe(3);
    expect(streakDays([tx('2026-12-21'), tx('2026-12-20', { deleted: true })], '2026-12-21')).toBe(1);
  });
  it('a closed day without spending keeps the row of days going', () => {
    expect(streakDays([tx('2026-12-21'), tx('2026-12-19')], '2026-12-21', ['2026-12-20'])).toBe(3);
  });
  it('keeps yesterday’s streak while today has nothing yet', () => {
    expect(streakDays([tx('2026-12-20'), tx('2026-12-19')], '2026-12-21')).toBe(2);
    expect(streakDays([tx('2026-12-19')], '2026-12-21')).toBe(0);
  });
});

describe('beaverMood', () => {
  it('water is the share of the week budget that is left', () => {
    expect(beaverMood(base(), NOW).water).toBe(1);
    const half = beaverMood(base([tx('2026-12-21', { amount: 60010 })]), NOW); // งบอาทิตย์ 1,200.20
    expect(half.water).toBeCloseTo(0.5, 2);
    expect(half.cls).toBe('');
  });
  it('warns when little is left and never goes below an empty dam', () => {
    expect(beaverMood(base([tx('2026-12-21', { amount: 110000 })]), NOW).cls).toBe('warn');
    const over = beaverMood(base([tx('2026-12-21', { amount: 999900 })]), NOW);
    expect(over.water).toBe(0);
    expect(over.cls).toBe('warn');
    expect(over.text).not.toBe(beaverMood(base([tx('2026-12-21', { amount: 110000 })]), NOW).text);
  });
  it('raises the flag after 7 days in a row, but a low budget comes first', () => {
    const week = Array.from({ length: 7 }, (_, i) => tx(`2026-12-${15 + i}`));
    expect(beaverMood(base(week), NOW)).toMatchObject({ cls: 'streak smile' });
    expect(beaverMood(base(week), NOW).text).toContain('7');
    expect(beaverMood(base([...week, tx('2026-12-21', { id: 'big', amount: 115000 })]), NOW).cls).toBe('warn');
  });
});

describe('owlMood', () => {
  it('spreads its wings only for a known loss', () => {
    expect(owlMood({ empty: false, incomplete: false, gain: -1 }).cls).toBe('calm');
    expect(owlMood({ empty: false, incomplete: false, gain: 1 }).cls).toBe('');
    expect(owlMood({ empty: false, incomplete: true, gain: -1 }).cls).toBe('');
    expect(owlMood({ empty: true, incomplete: false, gain: 0 }).cls).toBe('');
  });
});

describe('squirrelMood', () => {
  it('collects acorns in proportion to the caps the user set', () => {
    expect(squirrelMood([{ total: 5000, cap: 10000 }, { total: 9999 }])).toMatchObject({ acorns: 6, cls: '' });
  });
  it('one type over its cap does not cover for another', () => {
    expect(squirrelMood([{ total: 50000, cap: 10000 }, { total: 0, cap: 10000 }]).acorns).toBe(6);
  });
  it('turns gold only when every cap is full', () => {
    expect(squirrelMood([{ total: 10000, cap: 10000 }])).toMatchObject({ acorns: 12, cls: 'goldon smile' });
    const near = squirrelMood([{ total: 9999, cap: 10000 }]);
    expect(near).toMatchObject({ acorns: 11, cls: '' });
    expect(near.text).toContain('99%');
  });
  it('has no acorns without a cap, and refunds never make it negative', () => {
    expect(squirrelMood([{ total: 5000 }]).acorns).toBe(0);
    expect(squirrelMood([]).acorns).toBe(0);
    expect(squirrelMood([{ total: -500, cap: 10000 }]).acorns).toBe(0);
  });
});
