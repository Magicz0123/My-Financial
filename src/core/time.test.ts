import { describe, it, expect } from 'vitest';
import { bkkDate, addDays, dayOfWeek, weekStartOf, daysLeftInWeek, monthKey, monthStart, nextMonthKey, firstMonthKey, isDateStr } from './time';

describe('time (Asia/Bangkok, machine-TZ independent)', () => {
  it('bkkDate', () => {
    expect(bkkDate(new Date('2026-12-20T17:30:00Z'))).toBe('2026-12-21');
    expect(bkkDate(new Date('2026-12-21T16:59:59Z'))).toBe('2026-12-21');
    expect(bkkDate(new Date('2026-12-21T17:00:00Z'))).toBe('2026-12-22');
  });
  it('week helpers', () => {
    expect(dayOfWeek('2026-12-20')).toBe(0);
    expect(weekStartOf('2026-12-26')).toBe('2026-12-20');
    expect(weekStartOf('2026-12-20')).toBe('2026-12-20');
    expect(daysLeftInWeek('2026-12-21')).toBe(6);
    expect(daysLeftInWeek('2026-12-26')).toBe(1);
    expect(daysLeftInWeek('2026-12-27')).toBe(7);
  });
  it('addDays', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });
  it('month helpers', () => {
    expect(monthKey('2026-12-21')).toBe('2026-12');
    expect(monthStart('2026-12')).toBe('2026-12-01');
    expect(nextMonthKey('2026-12')).toBe('2027-01');
    expect(nextMonthKey('2027-01')).toBe('2027-02');
    expect(firstMonthKey('2026-12-21')).toBe('2027-01');
    expect(firstMonthKey('2027-02-01')).toBe('2027-02');
  });
  it('isDateStr', () => {
    expect(isDateStr('2027-01-01')).toBe(true);
    expect(isDateStr('2027-02-30')).toBe(false);
    expect(isDateStr('')).toBe(false);
    expect(isDateStr('2027-1-1')).toBe(false);
  });
});
