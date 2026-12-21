import { describe, it, expect } from 'vitest';
import { q, add, sub, mul, div, cmp, isZero, fmtQ, qToDecExact, parseDec, toSatangForBudget } from './num';

describe('exact decimal math', () => {
  it('multiplies exactly', () => {
    expect(fmtQ(mul(q('0.0153334'), q('186.52')), 9)).toBe('2.859985768');
    expect(qToDecExact(mul(q('0.0153334'), q('186.52')))).toBe('2.859985768');
    expect(qToDecExact(mul(q('2.859985768'), q('34.88')))).toBe('99.75630358784');
  });
  it('rounds only for display, half-up away from zero', () => {
    expect(fmtQ(q('99.75630358784'), 2)).toBe('99.76');
    expect(fmtQ(q('0.125'), 2)).toBe('0.13');
    expect(fmtQ(q('-0.125'), 2)).toBe('-0.13');
    expect(fmtQ(q('-0.001'), 2)).toBe('0.00');
    expect(fmtQ(q('5'), 0)).toBe('5');
    expect(fmtQ(q('2'), 4)).toBe('2.0000');
  });
  it('parseDec', () => {
    expect(parseDec('1,234.5')).toBe('1234.5');
    expect(parseDec(' 1 234.50 ')).toBe('1234.50');
    expect(parseDec('-0.0153334')).toBe('-0.0153334');
    expect(parseDec('abc')).toBeNull();
    expect(parseDec('')).toBeNull();
    expect(parseDec('.')).toBeNull();
    expect(parseDec('1e5')).toBeNull();
    expect(parseDec('+5')).toBeNull();
    expect(parseDec('1,234.5000')).toBe('1234.5000');
    expect(parseDec('12,345')).toBe('12345');
    expect(parseDec(' 0.0153334 ')).toBe('0.0153334');
    expect(parseDec('1,5')).toBeNull();
    expect(parseDec('1,23')).toBeNull();
    expect(parseDec('1,2345')).toBeNull();
    expect(parseDec('1234,567')).toBeNull();
    expect(parseDec('1,234.5,6')).toBeNull();
    expect(parseDec('1.234,5')).toBeNull();
    expect(parseDec('1,234,567.89')).toBe('1234567.89');
    expect(parseDec('1\u00A0234.50')).toBe('1234.50');
    expect(parseDec('- 5')).toBeNull();
    expect(parseDec('1 2')).toBeNull();
    expect(parseDec('1.2 3')).toBeNull();
    expect(parseDec('\u22125')).toBe('-5');
    expect(parseDec('1\u200B234.5\uFEFF')).toBe('1234.5');
    expect(parseDec('.5')).toBe('0.5');
    expect(parseDec('-.5')).toBe('-0.5');
    expect(parseDec('1.')).toBe('1');
    expect(parseDec('-')).toBeNull();
  });
  it('q accepts only safe integers for numbers', () => {
    expect(fmtQ(q(5), 0)).toBe('5');
    expect(fmtQ(q(5n), 0)).toBe('5');
    expect(() => q(0.1)).toThrow();
    expect(() => q(Number.MAX_SAFE_INTEGER + 1)).toThrow();
    expect(() => q('x')).toThrow();
  });
  it('splitting into thirds sums back exactly', () => {
    const c = q('10'); const third = div(c, q(3));
    expect(cmp(add(add(third, third), third), c)).toBe(0);
    expect(qToDecExact(third)).toBeNull();
  });
  it('1,000,000 additions of 0.0000001 = 0.1', () => {
    let s = q(0); const x = q('0.0000001');
    for (let i = 0; i < 1_000_000; i++) s = add(s, x);
    expect(qToDecExact(s)).toBe('0.1');
  }, 20000);
  it('misc', () => {
    expect(isZero(sub(q('1.5'), q('1.5')))).toBe(true);
    expect(cmp(q('0.1'), q('0.2'))).toBe(-1);
    expect(cmp(q('-1'), q('-2'))).toBe(1);
    expect(() => div(q(1), q(0))).toThrow();
    expect(qToDecExact(q(0))).toBe('0');
    expect(qToDecExact(q('-1.50'))).toBe('-1.5');
    expect(qToDecExact(div(q(1), q(8)))).toBe('0.125');
  });
  it('toSatangForBudget half-up', () => {
    expect(toSatangForBudget(q('99.755'))).toBe(9976);
    expect(toSatangForBudget(q('99.7549'))).toBe(9975);
    expect(toSatangForBudget(q('-0.005'))).toBe(-1);
    expect(toSatangForBudget(q('12'))).toBe(1200);
  });
});
