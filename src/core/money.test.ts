import { describe, it, expect } from 'vitest';
import { parseBaht, formatBaht, floorBaht, pct } from './money';

describe('parseBaht', () => {
  it('parses valid amounts', () => {
    expect(parseBaht('45')).toBe(4500);
    expect(parseBaht('1,234.50')).toBe(123450);
    expect(parseBaht('45.')).toBe(4500);
    expect(parseBaht('0.5')).toBe(50);
  });
  it('rejects invalid input and zero by default', () => {
    for (const bad of ['', 'abc', '-5', '1.234', '0']) expect(parseBaht(bad)).toBeNull();
  });
  it('allowZero', () => {
    expect(parseBaht('0', { allowZero: true })).toBe(0);
    expect(parseBaht('', { allowZero: true })).toBeNull();
  });
});

describe('formatBaht / floorBaht / pct', () => {
  it('formats', () => {
    expect(formatBaht(123400)).toBe('฿1,234');
    expect(formatBaht(123450)).toBe('฿1,234.50');
    expect(formatBaht(-8700)).toBe('-฿87');
  });
  it('floors to whole baht', () => {
    expect(floorBaht(21399)).toBe(21300);
    expect(floorBaht(-50)).toBe(-100);
  });
  it('pct', () => {
    expect(pct(200000, 15)).toBe(30000);
  });
});
