import { payeeKey, samePayee } from '../core/slip';

/** ผู้รับในสลิป → หมวดที่เคยเลือก เก็บในเครื่องนี้เท่านั้น (ไม่ซิงก์) ใช้เดาหมวดครั้งถัดไป */
const KEY = 'fin.payees';
const KEEP = 200;

function load(): [string, string][] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string') : []; } catch { return []; }
}
export function categoryOfPayee(name: string | null): string | null {
  if (!name) return null;
  const key = payeeKey(name);
  return load().find(([k]) => samePayee(k, key))?.[1] ?? null;
}
export function rememberPayee(name: string | null, categoryId: string): void {
  if (!name) return;
  const key = payeeKey(name);
  if (key.length < 4) return;
  try { localStorage.setItem(KEY, JSON.stringify([[key, categoryId], ...load().filter(([k]) => !samePayee(k, key))].slice(0, KEEP))); } catch { /* เต็มหรือปิดไว้: แค่ไม่เดาให้ */ }
}
