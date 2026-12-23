import { bkkDate } from '../core/time';
import { fmtQ, mul, q, qToDecExact } from '../stocks/num';
import type { Q } from '../stocks/types';
import { strings, t } from './strings';

/** ตัวเลขสำหรับ "แสดง" เท่านั้น (ปัดครึ่งขึ้นผ่าน fmtQ) ไม่ใช้คำนวณต่อ */
const group = (s: string): string => {
  const [i, f] = s.split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f !== undefined ? '.' + f : '');
};
const isZeroText = (s: string) => /^-?0(\.0+)?$/.test(s);

/** 1,234.50 (ไม่มีเครื่องหมายหน้าถ้าเป็นบวก; ลบ = '-') */
export const num = (a: Q, places = 2): string => {
  const s = fmtQ(a, places);
  return s.startsWith('-') ? '-' + group(s.slice(1)) : group(s);
};
export const baht = (a: Q): string => (num(a).startsWith('-') ? '-฿' + num(a).slice(1) : '฿' + num(a));
/** +฿1,234.50 / −฿10.00 / ฿0.00 (เครื่องหมายเป็นตัวอักษรเสมอ ไม่พึ่งสี) */
export const signedBaht = (a: Q): string => {
  const s = fmtQ(a, 2);
  if (isZeroText(s)) return '฿0.00';
  return (s.startsWith('-') ? '−' : '+') + '฿' + group(s.replace('-', ''));
};
/** +13.14% / −2.00%; undefined (ต้นทุนเป็นศูนย์) → '—' */
export const signedPct = (a: Q | undefined): string => {
  if (!a) return '—';
  const s = fmtQ(mul(a, q(100)), 2);
  if (isZeroText(s)) return '0.00%';
  return (s.startsWith('-') ? '−' : '+') + group(s.replace('-', '')) + '%';
};
/** ค่าเต็มทุกหลัก (ทศนิยมจบ); ถ้าไม่จบ → ปัด 10 ตำแหน่งพร้อมข้อความบอก (ไม่แสดงเศษส่วนดิบ) */
export const exact = (a: Q): string => qToDecExact(a) ?? t('pfExactApprox', fmtQ(a, 10));

/** เวลาไทย HH:MM ของเวลา ISO; อ่านไม่ได้ → '—' */
export function bkkTime(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '—';
  return new Date(d.getTime() + 7 * 3600e3).toISOString().slice(11, 16);
}
export function thaiShort(date: string | undefined): string {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(date)) return '—';
  const [y, m, d] = date.split('-').map(Number);
  return t('dateTh', d, strings.monthShort[m - 1], y + 543);
}
/** "ราคา ณ HH:MM" (ถ้าไม่ใช่วันนี้ใส่วันที่นำหน้า) */
export function priceAtLabel(at: string, now: Date): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return t('pfPriceAt', '—');
  const day = bkkDate(d);
  return day === bkkDate(now) ? t('pfPriceAt', bkkTime(at)) : t('pfPriceAtDate', thaiShort(day), bkkTime(at));
}
