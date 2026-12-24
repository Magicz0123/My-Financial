import { sameItem } from '../core/itemName';

/** ชื่อสินค้า → หมวดที่เลือกล่าสุด เก็บในเครื่องนี้เท่านั้น (ไม่ซิงก์) ใหม่สุดอยู่บน */
const KEY = 'fin.itemCats';
const KEEP = 500;
type Pair = [name: string, categoryId: string];

export function rememberedItems(): Pair[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string') : []; } catch { return []; }
}
const find = (all: Pair[], name: string) => all.find(([k]) => k === name) ?? all.find(([k]) => sameItem(k, name));
const write = (all: Pair[]): boolean => { try { localStorage.setItem(KEY, JSON.stringify(all.slice(0, KEEP))); return true; } catch { return false; /* เต็มหรือปิดไว้: แค่ไม่จำ */ } };

export const categoryOfItem = (name: string): string | null => (name ? find(rememberedItems(), name)?.[1] ?? null : null);
/** คืนจำนวนที่จำใหม่หรือเปลี่ยนหมวด */
export function rememberItems(pairs: Pair[]): number {
  let all = rememberedItems(), changed = 0;
  for (const [name, categoryId] of pairs) {
    if (!name) continue;
    const old = find(all, name);
    if (old?.[1] === categoryId) continue;
    all = [[name, categoryId], ...all.filter((x) => x !== old)];
    changed++;
  }
  return changed && write(all) ? changed : 0;
}
export function forgetItem(name: string): void { write(rememberedItems().filter(([k]) => k !== name)); }
