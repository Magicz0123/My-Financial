import type { Satang } from './types';

/** แปลงข้อความบาท (เช่น "1,234.50") เป็นสตางค์ด้วยเลขจำนวนเต็มล้วน; ไม่ถูกต้อง → null */
export function parseBaht(input: string, opts?: { allowZero?: boolean }): Satang | null {
  const s = input.trim().replace(/,/g, '');
  const m = /^(\d+)(?:\.(\d{0,2}))?$/.exec(s);
  if (!m) return null;
  const satang = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(satang)) return null;
  if (satang === 0 && !opts?.allowZero) return null;
  return satang;
}

export function formatBaht(s: Satang): string {
  const abs = Math.abs(s);
  const baht = Math.floor(abs / 100);
  const frac = abs % 100;
  const int = String(baht).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fracStr = frac === 0 ? '' : '.' + String(frac).padStart(2, '0');
  return `${s < 0 ? '-' : ''}฿${int}${fracStr}`;
}

/** ปัดลงเป็นบาทเต็ม (ปัดไปทางลบสำหรับค่าติดลบ) */
export function floorBaht(s: Satang): Satang {
  return Math.floor(s / 100) * 100;
}

export function pct(s: Satang, p: number): Satang {
  return Math.floor((s * p) / 100);
}
