import type { ReceiptItem } from './slip';
import type { Satang } from './types';

export interface ItemGroup { categoryId: string; amount: Satang; items: ReceiptItem[] }
/** ชื่อว่าง = ส่วนของยอดรวมที่อ่านรายการไม่ออก */
export interface Grouped { groups: ItemGroup[]; unknown: ReceiptItem[]; rest: Satang; /** ส่วนลด */ off: Satang }

const sum = (xs: ReceiptItem[]) => xs.reduce((a, x) => a + x.amount, 0);

/** จัดรายการในใบเสร็จตามหมวดที่รู้ ยอดทุกกลุ่มรวมกันเท่ายอดที่จ่ายจริงเสมอเมื่อรู้หมวดครบ */
export function groupItems(items: ReceiptItem[], total: Satang, categoryOf: (name: string) => string | null): Grouped {
  const listed = sum(items), rest = Math.max(0, total - listed), off = Math.max(0, listed - total);
  const all = rest ? [...items, { name: '', amount: rest }] : items;
  const byCat = new Map<string, ReceiptItem[]>(), unknown: ReceiptItem[] = [];
  for (const x of all) {
    const id = categoryOf(x.name);
    if (!id) unknown.push(x); else byCat.set(id, [...(byCat.get(id) ?? []), x]);
  }
  // ปัดจากยอดสะสม: เศษสตางค์ไม่หายและไม่เกิน
  const whole = listed + rest;
  let seen = 0, given = 0;
  const groups = [...byCat].map(([categoryId, xs]) => {
    seen += sum(xs);
    const upTo = Math.round((total * seen) / whole), amount = upTo - given;
    given = upTo;
    return { categoryId, amount, items: xs };
  });
  return { groups, unknown, rest, off };
}
