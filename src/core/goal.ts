import { bkkDate, monthKey } from './time';
import type { AppState, SavingsGoal, Satang } from './types';
import { walletBalance } from './wallets';

const MAX_MONTHS = 600;
const isSatang = (v: unknown): v is Satang => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** ในเครื่องเป็น object ส่วนที่ซิงก์กลับจากชีตเป็นข้อความ JSON; อ่านไม่ได้หรือค่าไม่ครบ → ถือว่ายังไม่ตั้งเป้า */
export function goalOf(v: unknown): SavingsGoal | null {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { return null; } }
  if (!o || typeof o !== 'object') return null;
  const { name, target, monthly } = o as Partial<SavingsGoal>;
  if (typeof name !== 'string' || !name || !isSatang(target) || target === 0 || !isSatang(monthly)) return null;
  return { name, target, monthly };
}

export interface GoalStatus {
  goal: SavingsGoal | null;
  /** ยอดจริงของกระเป๋าเงินเก็บหลัก */
  saved: Satang;
  left: Satang;
  /** 0–100 ปัดลง: ยังไม่ถึงต้องไม่ขึ้น 100 */
  percent: number;
  reached: boolean;
  /** null = บอกเวลาไม่ได้ */
  months: number | null;
  eta: string | null;
  /** รอโอนเข้ากระเป๋าเงินเก็บ (ยังไม่นับใน saved) */
  waiting: Satang;
}

function addMonths(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number);
  const i = y * 12 + m - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

export function goalStatus(s: AppState, now: Date): GoalStatus {
  const id = s.settings.savingsWalletId;
  const goal = goalOf(s.settings.savingsGoal);
  const saved = walletBalance(s, id);
  const waiting = s.pending.filter((p) => p.status === 'pending' && p.toWalletId === id).reduce((a, p) => a + p.amount, 0);
  if (!goal) return { goal, saved, left: 0, percent: 0, reached: false, months: null, eta: null, waiting };
  const left = Math.max(0, goal.target - saved);
  const reached = left === 0;
  const percent = reached ? 100 : Math.max(0, Math.min(99, Math.floor((saved / goal.target) * 100)));
  const n = reached ? 0 : goal.monthly > 0 ? Math.ceil(left / goal.monthly) : Infinity;
  const months = n <= MAX_MONTHS ? n : null;
  return { goal, saved, left, percent, reached, months, eta: months ? addMonths(monthKey(bkkDate(now)), months) : null, waiting };
}
