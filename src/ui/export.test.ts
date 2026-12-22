import { describe, expect, it } from 'vitest';
import { exactCell, taxCsvRows, toCsv } from './export';
import { computeLedger } from '../stocks/ledger';
import { taxYear } from '../stocks/tax';
import type { StockEvent } from '../stocks/types';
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

describe('taxCsvRows', () => {
  const ev = (o: Partial<StockEvent>): StockEvent => ({ id: 'e', date: '2026-12-10', kind: 'buy', createdAt: '2026-12-10T01:00:00Z', ...o });
  const events = [
    ev({ id: 'b', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '10', price: '30' }),
    ev({ id: 's', kind: 'sell', market: 'TH', symbol: 'PTT', shares: '5', price: '35', createdAt: '2026-12-10T02:00:00Z' }),
  ];
  it('realized sections carry the cost method label', () => {
    const l = computeLedger(events, () => null);
    for (const [m, label] of [['fifo', 'คิดแบบ FIFO'], ['avg', 'คิดแบบต้นทุนเฉลี่ย']] as const) {
      const rows = taxCsvRows(taxYear(l, events, 2026, undefined, m), [], (id) => id);
      const real = rows.filter((r) => r[0] === 'กำไร/ขาดทุนจากการขายหุ้นต่างประเทศ' || r[0] === 'กำไร/ขาดทุนจากการขายหุ้นไทย');
      expect(real.length).toBeGreaterThan(0);
      for (const r of real) expect(String(r[3])).toContain(label);
    }
  });
});
