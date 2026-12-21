import type { AppState, DateStr, Satang, Tx } from './types';
import { effectOf } from './effects';
import { addDays, bkkDate, daysLeftInWeek, weekStartOf } from './time';
import { floorBaht, pct } from './money';

export interface WeekRow { weekStart: DateStr; base: Satang; savings: Satang; carryIn: Satang; topup: Satang; budget: Satang; spent: Satang; leftover: Satang }
export interface WeekStatus { weekStart: DateStr; budget: Satang; todayBudget: Satang; spentToday: Satang; shown: Satang; weekRemaining: Satang; daysLeft: number; color: 'green' | 'orange' | 'red' }

/** รายการที่นับกับก้อนรายอาทิตย์: ไม่ถูกลบ และไม่ก่อน startDate */
function countedTxs(state: AppState): { tx: Tx; variable: Satang; topup: Satang }[] {
  const byId = new Map(state.txs.map((t) => [t.id, t]));
  return state.txs
    .filter((t) => t.date >= state.settings.startDate)
    .map((tx) => {
      const e = effectOf(tx, byId, state.settings.startDate);
      return { tx, variable: e.variable, topup: e.topup };
    });
}

export function weekRows(state: AppState, uptoDate: DateStr): WeekRow[] {
  const { startDate, weeklyCeiling } = state.settings;
  const firstWeek = weekStartOf(startDate);
  const lastWeek = weekStartOf(uptoDate);
  const items = countedTxs(state).filter((i) => i.tx.date <= uptoDate);
  const rows: WeekRow[] = [];
  let prevLeftover = 0;
  for (let ws = firstWeek; ws <= lastWeek; ws = addDays(ws, 7)) {
    let base = state.overrides['W:' + ws] ?? weeklyCeiling;
    if (ws === firstWeek) base = Math.floor((base * daysLeftInWeek(startDate)) / 7);
    const savings = pct(base, 15);
    const carryIn = prevLeftover < 0 ? -prevLeftover : 0;
    const we = addDays(ws, 6);
    let spent = 0, topup = 0;
    for (const i of items) if (i.tx.date >= ws && i.tx.date <= we) { spent += i.variable; topup += i.topup; }
    const budget = base - savings - carryIn + topup;
    const leftover = budget - spent;
    rows.push({ weekStart: ws, base, savings, carryIn, topup, budget, spent, leftover });
    prevLeftover = leftover;
  }
  return rows;
}

export function weekStatus(state: AppState, now: Date): WeekStatus {
  // ก่อน startDate: ถือว่าเป็นวันเริ่มต้น (ยังไม่มีรายการนับ)
  const today = [bkkDate(now), state.settings.startDate].sort()[1];
  const rows = weekRows(state, today);
  const row = rows[rows.length - 1];
  const daysLeft = daysLeftInWeek(today);
  const inWeek = countedTxs(state).filter((i) => i.tx.date >= row.weekStart && i.tx.date <= today);
  const spentToday = inWeek.filter((i) => i.tx.date === today).reduce((s, i) => s + i.variable, 0);
  const spentBefore = inWeek.filter((i) => i.tx.date < today).reduce((s, i) => s + i.variable, 0);
  const todayBudget = floorBaht((row.budget - spentBefore) / daysLeft);
  const shown = todayBudget - spentToday;
  const color: WeekStatus['color'] =
    shown < 0 || todayBudget <= 0 ? 'red' : shown < todayBudget * 0.2 ? 'orange' : 'green';
  return {
    weekStart: row.weekStart, budget: row.budget, todayBudget, spentToday, shown,
    weekRemaining: row.budget - spentBefore - spentToday, daysLeft, color,
  };
}
