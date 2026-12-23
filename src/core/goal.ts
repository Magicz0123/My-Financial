import { bkkDate, monthKey } from './time';
import type { AppState, SavingsGoal, Satang, Settings } from './types';
import { walletBalance } from './wallets';

const MAX_MONTHS = 600;
export const GROW_RATES = [5, 6, 7];
const isSatang = (v: unknown): v is Satang => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
/** ในเครื่องเป็น object ส่วนที่ซิงก์กลับจากชีตเป็นข้อความ JSON */
const parse = (v: unknown): unknown => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };

function readGoal(o: unknown, id: string): SavingsGoal | null {
  if (!o || typeof o !== 'object') return null;
  const g = o as Record<string, unknown>;
  const name = text(g.name), walletId = text(g.walletId);
  if (!name || !isSatang(g.target) || g.target === 0 || !isSatang(g.monthly)) return null;
  return { id, name, target: g.target, monthly: g.monthly, ...(walletId ? { walletId } : {}), ...(GROW_RATES.includes(g.rate as number) ? { rate: g.rate as number } : {}) };
}

/** เป้าหมายตามลำดับที่เงินไหลเข้า; ยังไม่เคยบันทึกแบบหลายเป้า → ใช้เป้าเดียวของรุ่นก่อน */
export function goalsOf(settings: Settings): SavingsGoal[] {
  if (settings.savingsGoals === undefined) { const g = readGoal(parse(settings.savingsGoal), 'g1'); return g ? [g] : []; }
  const list = parse(settings.savingsGoals);
  if (!Array.isArray(list)) return [];
  const used = new Set<string>(), out: SavingsGoal[] = [];
  list.forEach((o, i) => {
    let id = text((o as { id?: unknown } | null)?.id) ?? `g${i + 1}`;
    while (used.has(id)) id += '-2';
    const g = readGoal(o, id);
    if (g) { used.add(id); out.push(g); }
  });
  return out;
}

export interface GoalPlan {
  goal: SavingsGoal;
  /** กระเป๋าที่นับจริง (กระเป๋าที่เลือกหายหรือเก็บไปแล้ว → กระเป๋าเงินเก็บหลัก) */
  walletId: string;
  /** ส่วนของเงินในกระเป๋าที่เป็นของเป้านี้ */
  saved: Satang; left: Satang;
  /** 0–100 ปัดลง: ยังไม่ถึงต้องไม่ขึ้น 100 */
  percent: number; reached: boolean;
  /** null = บอกเวลาไม่ได้ */
  months: number | null; eta: string | null;
}

function addMonths(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number);
  const i = y * 12 + m - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

/** จำลองทีละเดือน: ผลตอบแทนของแต่ละเป้า แล้วเงินเก็บของเดือนไหลเข้าเป้าแรกที่ยังไม่เต็ม */
function monthsToReach(goals: SavingsGoal[], saved: Satang[]): (number | null)[] {
  const monthly = goals.reduce((a, g) => a + g.monthly, 0);
  const have = [...saved], out: (number | null)[] = goals.map((g, i) => (saved[i] >= g.target ? 0 : null));
  if (monthly === 0) return out;
  for (let m = 1; m <= MAX_MONTHS && out.includes(null); m++) {
    let pool = monthly;
    goals.forEach((g, i) => {
      if (out[i] !== null) return;
      have[i] *= 1 + (g.rate ?? 0) / 1200;
      const add = Math.min(pool, Math.max(0, g.target - have[i]));
      have[i] += add; pool -= add;
      if (have[i] >= g.target - 0.5) out[i] = m;
    });
  }
  return out;
}

/** เป้าที่ใช้กระเป๋าเดียวกันไม่นับเงินก้อนเดียวกันซ้ำ: เป้าแรกเต็มก่อน ที่เหลือไหลไปเป้าถัดไป */
export function goalPlans(s: AppState, now: Date): { plans: GoalPlan[]; waiting: Satang } {
  const goals = goalsOf(s.settings), main = s.settings.savingsWalletId, month = monthKey(bkkDate(now));
  const walletOf = (g: SavingsGoal) => (g.walletId && s.wallets.some((w) => w.id === g.walletId && !w.archived) ? g.walletId : main);
  const byWallet = new Map<string, SavingsGoal[]>();
  for (const g of goals) byWallet.set(walletOf(g), [...(byWallet.get(walletOf(g)) ?? []), g]);
  const done = new Map<string, GoalPlan>();
  for (const [walletId, list] of byWallet) {
    let pool = Math.max(0, walletBalance(s, walletId));
    const saved = list.map((g) => { const v = Math.min(pool, g.target); pool -= v; return v; });
    const months = monthsToReach(list, saved);
    list.forEach((goal, i) => {
      const left = goal.target - saved[i], reached = left === 0;
      done.set(goal.id, {
        goal, walletId, saved: saved[i], left, reached, months: months[i], eta: months[i] ? addMonths(month, months[i]!) : null,
        percent: reached ? 100 : Math.min(99, Math.floor((saved[i] / goal.target) * 100)),
      });
    });
  }
  const wallets = new Set(byWallet.size ? byWallet.keys() : [main]);
  const waiting = s.pending.filter((p) => p.status === 'pending' && wallets.has(p.toWalletId)).reduce((a, p) => a + p.amount, 0);
  return { plans: goals.map((g) => done.get(g.id)!), waiting };
}
