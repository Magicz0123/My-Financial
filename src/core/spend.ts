import { effectOf } from './effects';
import type { AppState, Category, Satang, Tx } from './types';

/** key = id หมวดหลัก หรือ 'none' (ไม่มีหมวด) | 'fee' (ค่าธรรมเนียมโอน) | 'adjust' (ปรับยอดให้ตรงจริง) */
export interface SpendRow { key: string; amount: Satang }

/** รายการนี้นับเข้าหมวดหลักไหน (หรือ none / fee / adjust) */
export function spendKeyOf(s: AppState): (x: Tx) => string {
  const txById = new Map(s.txs.map((x) => [x.id, x]));
  const cats = new Map(s.categories.map((c) => [c.id, c]));
  const bills = new Map(s.bills.map((b) => [b.id, b]));
  const mainOf = (id: string | undefined): string => {
    let c: Category | undefined = id ? cats.get(id) : undefined;
    if (!c) return 'none';
    const seen = new Set([c.id]);
    while (c.parentId) {
      const p = cats.get(c.parentId);
      if (!p || seen.has(p.id)) break;
      seen.add(p.id); c = p;
    }
    return c.id;
  };
  return (x) => {
    if (x.kind === 'transfer' || x.kind === 'topup') return 'fee';
    if (x.kind === 'adjust') return 'adjust';
    return mainOf(x.categoryId ?? (x.billId ? bills.get(x.billId)?.categoryId : undefined) ?? (x.refundOf ? txById.get(x.refundOf)?.categoryId : undefined));
  };
}

/** รายจ่ายจริงของเดือน (ส่วนของเราเท่านั้น หักเงินคืนแล้ว) รวมหมวดย่อยเข้าหมวดหลัก เรียงมากไปน้อย */
export function spendByCategory(s: AppState, month: string): { total: Satang; rows: SpendRow[] } {
  const txById = new Map(s.txs.map((x) => [x.id, x]));
  const keyOf = spendKeyOf(s);
  const sums = new Map<string, Satang>();
  let total = 0;
  for (const x of s.txs) {
    if (!String(x.date ?? '').startsWith(month)) continue;
    const v = effectOf(x, txById).dashExpense;
    if (v === 0) continue;
    total += v;
    const k = keyOf(x);
    sums.set(k, (sums.get(k) ?? 0) + v);
  }
  const rows = [...sums].map(([key, amount]) => ({ key, amount })).filter((r) => r.amount !== 0).sort((a, b) => b.amount - a.amount || (a.key < b.key ? -1 : 1));
  return { total, rows };
}
