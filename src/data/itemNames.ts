import { sameItem } from '../core/itemName';

/** ชื่อที่อ่านได้ → ชื่อที่ผู้ใช้แก้ เก็บในเครื่องนี้เท่านั้น (ไม่ซิงก์) */
const KEY = 'fin.itemNames';
const KEEP = 300;
const load = (): [string, string][] => {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string') : []; } catch { return []; }
};
export const correctedName = (read: string): string => { const all = load(); return (all.find(([k]) => k === read) ?? all.find(([k]) => sameItem(k, read)))?.[1] ?? read; };
export function rememberName(read: string, fixed: string): void {
  try { localStorage.setItem(KEY, JSON.stringify([[read, fixed], ...load().filter(([k]) => k !== read)].slice(0, KEEP))); } catch { /* เต็มหรือปิดไว้: แค่ไม่จำ */ }
}
