import { describe, expect, it } from 'vitest';
import { businessDaysSince, isPriceStale } from './staleness';

const at = (d: string) => `${d}T09:00:00Z`; // 16:00 เวลาไทย วันเดียวกัน
const now = (d: string) => new Date(`${d}T05:00:00Z`);

describe('price staleness (business days, Bangkok)', () => {
  it('Fri → Mon is fresh', () => { expect(isPriceStale(at('2026-12-18'), now('2026-12-21'))).toBe(false); });
  it('Thu → Mon is stale', () => { expect(isPriceStale(at('2026-12-17'), now('2026-12-21'))).toBe(true); });
  it('Fri → Tue is stale', () => { expect(isPriceStale(at('2026-12-18'), now('2026-12-22'))).toBe(true); });
  it('Sat and Sun prices count from Friday close', () => {
    expect(isPriceStale(at('2026-12-19'), now('2026-12-21'))).toBe(false); // Sat → Mon
    expect(isPriceStale(at('2026-12-20'), now('2026-12-21'))).toBe(false); // Sun → Mon
    expect(isPriceStale(at('2026-12-20'), now('2026-12-22'))).toBe(true); // Sun → Tue
  });
  it('same day is zero', () => { expect(businessDaysSince(at('2026-12-21'), now('2026-12-21'))).toBe(0); });
  it('uses the Bangkok day: Fri 20:00Z is Sat 03:00 Bangkok, so only Monday counts', () => {
    expect(businessDaysSince('2026-12-18T20:00:00Z', now('2026-12-21'))).toBe(1);
  });
  it('invalid at is stale', () => { expect(isPriceStale('garbage', now('2026-12-21'))).toBe(true); });
});
