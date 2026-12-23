import { describe, expect, it } from 'vitest';
import { closedOf, closeStreak, lastDays, missedYesterday, tomorrowBudget, withDay } from './closeDay';
import type { AppState, Tx } from './types';

const THU = new Date('2026-12-24T05:00:00Z');
const st = (over: Partial<AppState['settings']> = {}, txs: Tx[] = []): AppState => ({
  settings: { startDate: '2026-12-06', weeklyCeiling: 400000, expectedSalary: 0, savingsWalletId: 's', extraWalletId: 'e', ...over },
  overrides: {}, wallets: [], categories: [], friends: [], pending: [], bills: [], txs,
});
const tx = (date: string, amount: number): Tx => ({ id: date + amount, date, kind: 'expense', amount, createdAt: '' });

describe('closed days', () => {
  it('reads the list on this phone and the JSON text from the sheet: sorted, once each, real dates only', () => {
    const v = ['2026-12-24', '2026-12-22', '2026-12-24', '2026-02-31', 5, null];
    expect(closedOf(v)).toEqual(['2026-12-22', '2026-12-24']);
    expect(closedOf(JSON.stringify(v))).toEqual(['2026-12-22', '2026-12-24']);
    for (const bad of [undefined, null, '', 'x', '{}', 7]) expect(closedOf(bad)).toEqual([]);
  });
  it('adds and removes a day, and keeps only the newest 60', () => {
    expect(withDay(['2026-12-22'], '2026-12-24', true)).toEqual(['2026-12-22', '2026-12-24']);
    expect(withDay(['2026-12-22', '2026-12-24'], '2026-12-24', false)).toEqual(['2026-12-22']);
    let l: string[] = [];
    for (let i = 0; i < 70; i++) l = withDay(l, new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10), true);
    expect(l).toHaveLength(60);
    expect(l[59]).toBe('2026-12-09');
  });
  it('counts days in a row up to today, or up to yesterday while today is still open', () => {
    expect(closeStreak(['2026-12-20', '2026-12-22', '2026-12-23'], '2026-12-24')).toBe(2);
    expect(closeStreak(['2026-12-22', '2026-12-23', '2026-12-24'], '2026-12-24')).toBe(3);
    expect(closeStreak(['2026-12-22'], '2026-12-24')).toBe(0);
  });
  it('lists the last seven days, oldest first', () => {
    const d = lastDays(['2026-12-23'], '2026-12-24');
    expect(d.map((x) => x.date)).toEqual(['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
    expect(d.filter((x) => x.closed).map((x) => x.date)).toEqual(['2026-12-23']);
  });
  it('offers yesterday only to someone who has closed a day before, and only from the start date', () => {
    expect(missedYesterday(st({ closedDays: ['2026-12-22'] }), THU)).toBe('2026-12-23');
    expect(missedYesterday(st({ closedDays: ['2026-12-23'] }), THU)).toBeNull();
    expect(missedYesterday(st(), THU)).toBeNull();
    expect(missedYesterday(st({ startDate: '2026-12-24', closedDays: ['2026-12-20'] }), THU)).toBeNull();
  });
});

describe('tomorrowBudget', () => {
  it('spreads what is left over the remaining days', () => {
    expect(tomorrowBudget(st({}, [tx('2026-12-21', 184000), tx('2026-12-24', 17200)]), THU)).toBe(69400);
  });
  it('on Saturday it is the first day of the new week', () => {
    expect(tomorrowBudget(st({}, [tx('2026-12-21', 100000)]), new Date('2026-12-26T05:00:00Z'))).toBe(48500);
  });
});
