import { addDays, bkkDate, isDateStr } from './time';
import type { AppState, DateStr, Satang } from './types';
import { weekStatus } from './week';

const KEEP = 60; // เก็บเฉพาะวันล่าสุด พอสำหรับนับวันติดกัน ไม่ให้แถวในชีตยาวขึ้นเรื่อยๆ
const DAY_MS = 86400e3;

/** ในเครื่องเป็น array ส่วนที่ซิงก์กลับจากชีตเป็นข้อความ JSON; ค่าที่ไม่ใช่วันจริงถูกข้าม */
export function closedOf(v: unknown): DateStr[] {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { return []; } }
  if (!Array.isArray(o)) return [];
  return [...new Set(o.filter((x): x is DateStr => typeof x === 'string' && isDateStr(x)))].sort();
}
export const withDay = (list: DateStr[], day: DateStr, on: boolean): DateStr[] =>
  [...new Set([...list.filter((d) => d !== day), ...(on ? [day] : [])])].sort().slice(-KEEP);

/** ปิดวันติดกันกี่วัน นับถอยจากวันนี้ (วันนี้ยังไม่ปิดก็ยังไม่ถือว่าขาด) */
export function closeStreak(list: DateStr[], today: DateStr): number {
  const days = new Set(list);
  let d = days.has(today) ? today : addDays(today, -1), n = 0;
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}
export const lastDays = (list: DateStr[], today: DateStr): { date: DateStr; closed: boolean }[] =>
  Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map((date) => ({ date, closed: list.includes(date) }));

/** เมื่อวานที่ลืมปิด; คนที่ยังไม่เคยปิดวันเลยไม่ต้องทวง */
export function missedYesterday(s: AppState, now: Date): DateStr | null {
  const list = closedOf(s.settings.closedDays), y = addDays(bkkDate(now), -1);
  return list.length > 0 && y >= s.settings.startDate && !list.includes(y) ? y : null;
}

/** งบต่อวันของพรุ่งนี้ ถ้าวันนี้ไม่ใช้เพิ่มแล้ว: สูตรเดียวกับที่หน้าแรกจะแสดงพรุ่งนี้ */
export const tomorrowBudget = (s: AppState, now: Date): Satang => weekStatus(s, new Date(now.getTime() + DAY_MS)).todayBudget;
