import { describe, expect, it } from 'vitest';
import { exactCell, toCsv } from './export';
import { q } from '../stocks/num';

describe('toCsv', () => {
  it('quotes a Thai note containing a comma, quote or newline (RFC 4180)', () => {
    const csv = toCsv([['a', 'ปันผล, หุ้นไทย', 'พูดว่า "ดี"', 'บรรทัด1\nบรรทัด2']]);
    expect(csv).toBe('a,"ปันผล, หุ้นไทย","พูดว่า ""ดี""","บรรทัด1\nบรรทัด2"\r\n');
  });
  it('non-terminating decimals export 10 places, terminating ones stay exact', () => {
    expect(exactCell(q('1').n === 1n ? { n: 1n, d: 3n } : q(0))).toBe('0.3333333333');
    expect(exactCell(q('100.005'))).toBe('100.005');
    expect(exactCell(null)).toBe('');
  });
});
