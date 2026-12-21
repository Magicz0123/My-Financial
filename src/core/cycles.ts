import type { AppState, DateStr, PendingTransfer } from './types';
import { addDays, bkkDate, monthKey, monthStart, weekStartOf } from './time';
import { weekRows } from './week';
import { monthRows } from './month';

/** id คงที่จาก key: สองเครื่องที่คำนวณยอดเหลือรอบเดียวกันจะ upsert แถวเดียวกัน ไม่เกิดรายการซ้ำ */
export const leftoverId = (key: string): string => `lo-${key}`;

/** รอบที่จบแล้วและมียอดเหลือ → "รอโอน" เข้าเงินออม; ไม่สร้างซ้ำถ้ามี pending key เดียวกันแล้ว (ไม่ว่าสถานะใด) */
export function dueLeftoverTransfers(state: AppState, now: Date): PendingTransfer[] {
  const today: DateStr = bkkDate(now);
  const existing = new Set(state.pending.map((p) => p.key));
  const out: PendingTransfer[] = [];
  const add = (key: string, reason: 'leftover_week' | 'leftover_month', amount: number) => {
    if (amount <= 0 || existing.has(key)) return;
    existing.add(key);
    out.push({ id: leftoverId(key), key, reason, toWalletId: state.settings.savingsWalletId, amount, status: 'pending', createdAt: now.toISOString() });
  };
  for (const r of weekRows(state, addDays(weekStartOf(today), -1))) add(`leftover_week:${r.weekStart}`, 'leftover_week', r.leftover);
  const prevMonth = monthKey(addDays(monthStart(monthKey(today)), -1));
  for (const r of monthRows(state, prevMonth)) add(`leftover_month:${r.month}`, 'leftover_month', r.remaining);
  return out;
}
