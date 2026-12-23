import type { DateStr } from './types';

const DAY_MS = 86400e3;

function toUtcMs(d: DateStr): number {
  const [y, m, day] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, day);
}
function fromUtcMs(ms: number): DateStr {
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD' ที่เป็นวันจริงในปฏิทิน */
export function isDateStr(d: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && fromUtcMs(toUtcMs(d)) === d;
}
/** เรียงข้อความวันที่/เวลา แถวเก่าในชีตอาจไม่มีค่าในช่องนี้: นับเป็นค่าว่าง ไม่ทำให้หน้าพัง */
export const cmpText = (a: unknown, b: unknown): number => String(a ?? '').localeCompare(String(b ?? ''));
/** วันที่ตามเวลาไทย (UTC+7) ไม่พึ่ง timezone ของเครื่อง */
export function bkkDate(now: Date): DateStr {
  return fromUtcMs(now.getTime() + 7 * 3600e3);
}
export function addDays(d: DateStr, n: number): DateStr {
  return fromUtcMs(toUtcMs(d) + n * DAY_MS);
}
/** 0 = อาทิตย์ */
export function dayOfWeek(d: DateStr): number {
  return new Date(toUtcMs(d)).getUTCDay();
}
export function weekStartOf(d: DateStr): DateStr {
  return addDays(d, -dayOfWeek(d));
}
/** จำนวนวันที่เหลือในสัปดาห์ รวมวันนี้ (1–7) */
export function daysLeftInWeek(d: DateStr): number {
  return 7 - dayOfWeek(d);
}
export function monthKey(d: DateStr): string {
  return d.slice(0, 7);
}
export function monthStart(key: string): DateStr {
  return `${key}-01`;
}
export function nextMonthKey(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}
/** เดือนแรกที่นับงบรายเดือน: เริ่มวันที่ 1 → เดือนนั้น, ไม่เช่นนั้นเดือนถัดไป */
export function firstMonthKey(startDate: DateStr): string {
  return startDate.endsWith('-01') ? monthKey(startDate) : nextMonthKey(monthKey(startDate));
}
