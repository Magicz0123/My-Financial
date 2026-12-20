import type { AppState, Bill, Satang } from './types';
import { bkkDate, firstMonthKey, monthKey, nextMonthKey } from './time';
import { pct } from './money';

export interface MonthStatus { month: string; started: boolean; base: Satang; savings: Satang; carryIn: Satang; billsPaid: Satang; billsUnpaidEstimate: Satang; remaining: Satang; unpaid: Bill[] }

interface MonthRow { month: string; base: Satang; savings: Satang; carryIn: Satang; billsPaid: Satang; billsUnpaidEstimate: Satang; remaining: Satang; unpaid: Bill[] }

/** บิลของเดือน: จ่ายแล้ว = tx ที่ paidTxId ชี้ยังไม่ถูกลบ (ใช้ยอดจริง) ไม่เช่นนั้นถือว่ายังไม่จ่าย (ใช้ประมาณการ) */
function billTotals(state: AppState, month: string) {
  const byId = new Map(state.txs.map((t) => [t.id, t]));
  let billsPaid = 0, billsUnpaidEstimate = 0;
  const unpaid: Bill[] = [];
  for (const b of state.bills) {
    if (b.deleted || b.month !== month) continue;
    const paid = b.paidTxId ? byId.get(b.paidTxId) : undefined;
    if (paid && !paid.deleted) billsPaid += paid.amount;
    else { billsUnpaidEstimate += b.estimate; unpaid.push(b); }
  }
  return { billsPaid, billsUnpaidEstimate, unpaid };
}

function buildRows(state: AppState, uptoMonth: string): MonthRow[] {
  const rows: MonthRow[] = [];
  let prev = 0;
  for (let m = firstMonthKey(state.settings.startDate); m <= uptoMonth; m = nextMonthKey(m)) {
    const base = state.overrides['M:' + m] ?? state.settings.expectedSalary;
    const savings = pct(base, 15);
    const carryIn = prev < 0 ? -prev : 0;
    const t = billTotals(state, m);
    const remaining = base - savings - carryIn - t.billsPaid - t.billsUnpaidEstimate;
    rows.push({ month: m, base, savings, carryIn, remaining, ...t });
    prev = remaining;
  }
  return rows;
}

export function monthRows(state: AppState, uptoMonth: string): { month: string; remaining: Satang }[] {
  return buildRows(state, uptoMonth).map((r) => ({ month: r.month, remaining: r.remaining }));
}

export function monthStatus(state: AppState, now: Date): MonthStatus {
  const month = monthKey(bkkDate(now));
  if (month < firstMonthKey(state.settings.startDate)) {
    // ก้อนเงินเดือนยังไม่เริ่ม: แสดงเฉพาะบิลที่ยังเหลือในเดือนปัจจุบัน
    const t = billTotals(state, month);
    return { month, started: false, base: 0, savings: 0, carryIn: 0, billsPaid: 0, billsUnpaidEstimate: t.billsUnpaidEstimate, remaining: 0, unpaid: t.unpaid };
  }
  const rows = buildRows(state, month);
  return { started: true, ...rows[rows.length - 1] };
}
