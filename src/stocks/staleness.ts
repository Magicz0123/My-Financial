import { addDays, bkkDate, dayOfWeek } from '../core/time';

/** จำนวนวันทำการ (จ.–ศ. เวลาไทย) ที่ผ่านไปนับจากวันของ `at` ถึงวันของ `now`: วันที่ `at` ไม่นับ วันที่ `now` นับ */
export function businessDaysSince(at: string, now: Date): number {
  const t = new Date(at);
  if (Number.isNaN(t.getTime())) return Infinity;
  let d = bkkDate(t);
  const end = bkkDate(now);
  let n = 0;
  while (d < end) {
    d = addDays(d, 1);
    const w = dayOfWeek(d);
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}

/** ราคาเก่ากว่า 1 วันทำการ (สเปก 6) */
export const isPriceStale = (at: string, now: Date): boolean => businessDaysSince(at, now) > 1;
