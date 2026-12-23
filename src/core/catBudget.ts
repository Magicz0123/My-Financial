import { effectOf } from './effects';
import { pct } from './money';
import { spendKeyOf, type SpendRow } from './spend';
import { addDays, bkkDate, weekStartOf } from './time';
import type { AppState, Category, Satang } from './types';

/** ในเครื่องเป็น object ส่วนที่ซิงก์กลับจากชีตเป็นข้อความ JSON; ค่าที่ใช้ไม่ได้ถูกข้าม */
export function budgetsOf(v: unknown): Record<string, Satang> {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { return {}; } }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
  return Object.fromEntries(Object.entries(o).filter(([, x]) => typeof x === 'number' && Number.isSafeInteger(x) && x > 0));
}

/** หมวดที่ตั้งงบได้: หมวดหลักของรายจ่ายที่ยังไม่เก็บ */
export const budgetCats = (s: AppState): Category[] => s.categories.filter((c) => !c.archived && !c.parentId && c.kind === 'expense');

/** ยอดที่แบ่งให้หมวดได้ต่อสัปดาห์: เพดานรายสัปดาห์หักเงินออม 15% (กติกาเดียวกับ weekRows) */
export const toSplit = (s: AppState): Satang => s.settings.weeklyCeiling - pct(s.settings.weeklyCeiling, 15);

export interface BudgetRow { id: string; cap: Satang; used: Satang; last: Satang }
export interface BudgetWeek { weekStart: string; rows: BudgetRow[]; others: SpendRow[]; last: Map<string, Satang> }

/** งบกับยอดใช้ต่อหมวดของสัปดาห์นี้ นับเฉพาะรายการที่กินงบรายสัปดาห์; without = ไม่นับรายการที่กำลังแก้ */
export function budgetWeek(s: AppState, now: Date, without?: string): BudgetWeek {
  const { startDate } = s.settings;
  const today = [bkkDate(now), startDate].sort()[1];
  const weekStart = weekStartOf(today), lastStart = addDays(weekStart, -7);
  const byId = new Map(s.txs.map((x) => [x.id, x]));
  const keyOf = spendKeyOf(s);
  const cur = new Map<string, Satang>(), last = new Map<string, Satang>();
  for (const x of s.txs) {
    if (x.id === without || !x.date || x.date < startDate || x.date < lastStart || x.date > today) continue;
    const v = effectOf(x, byId, startDate).variable;
    if (v === 0) continue;
    const into = x.date >= weekStart ? cur : last, k = keyOf(x);
    into.set(k, (into.get(k) ?? 0) + v);
  }
  const caps = budgetsOf(s.settings.categoryBudgets);
  const rows = budgetCats(s).filter((c) => caps[c.id]).map((c) => ({ id: c.id, cap: caps[c.id], used: cur.get(c.id) ?? 0, last: last.get(c.id) ?? 0 }));
  const own = new Set(rows.map((r) => r.id));
  const others = [...cur].filter(([k, v]) => !own.has(k) && v !== 0).map(([key, amount]) => ({ key, amount })).sort((a, b) => b.amount - a.amount);
  return { weekStart, rows, others, last };
}

const NEAR = 0.85;
export type BudgetTone = '' | 'near' | 'over';
export const budgetTone = (used: Satang, cap: Satang): BudgetTone => (used > cap ? 'over' : used >= cap * NEAR ? 'near' : '');
