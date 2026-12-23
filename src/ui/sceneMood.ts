import { closedOf } from '../core/closeDay';
import type { TaxResult } from '../core/incomeTax';
import type { SavingsGoal } from '../core/types';
import { addDays, bkkDate } from '../core/time';
import type { AppState, DateStr, Satang, Tx } from '../core/types';
import { weekStatus, type WeekStatus } from '../core/week';
import { t } from './strings';

/** ท่าทางของสัตว์ในฉาก: cls = คลาสท่าทางใน scene.css, water = ระดับน้ำในเขื่อน 0–1, acorns = ลูกโอ๊กในโพรง 0–12, walk = เต่าเดินมาแล้วกี่ % , computer = วาดคอมที่เส้นชัย */
export interface Mood { cls: string; text: string; water?: number; acorns?: number; walk?: number; computer?: boolean }

export const ACORNS = 12;
const LOW_WATER = 0.15;
const STREAK_GOAL = 7;

export function otterMood(color: WeekStatus['color']): Mood {
  if (color === 'red') return { cls: 'm-over', text: t('scOtterOver') };
  if (color === 'orange') return { cls: 'm-amber', text: t('scOtterLow') };
  return { cls: 'm-green', text: t('scOtterOk') };
}

/** จำนวนวันติดกันที่มีรายการหรือปิดวันแล้ว (วันที่ไม่ได้ใช้เงินแต่กดปิดวันก็นับ) นับถอยจากวันนี้ (วันนี้ยังไม่จดก็ยังไม่ถือว่าขาด) */
export function streakDays(txs: Tx[], today: DateStr, closed: DateStr[] = []): number {
  const days = new Set([...closed, ...txs.filter((x) => !x.deleted).map((x) => x.date)]);
  let d = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

/** สัดส่วนงบอาทิตย์ที่เหลือ 0–1 */
export function weekShare(w: Pick<WeekStatus, 'budget' | 'weekRemaining'>): number {
  return w.budget > 0 ? Math.max(0, Math.min(1, w.weekRemaining / w.budget)) : 0;
}

export function beaverMood(s: AppState, now: Date): Mood {
  const w = weekStatus(s, now);
  const water = weekShare(w);
  if (w.weekRemaining <= 0) return { cls: 'warn', text: t('scBeaverEmpty'), water };
  if (water < LOW_WATER) return { cls: 'warn', text: t('scBeaverLow'), water };
  const streak = streakDays(s.txs, bkkDate(now), closedOf(s.settings.closedDays));
  if (streak >= STREAK_GOAL) return { cls: 'streak smile', text: t('scBeaverStreak', streak), water };
  return { cls: '', text: t('scBeaverOk', Math.round(water * 100)), water };
}

/** gain = เครื่องหมายของกำไรรวม; ข้อมูลไม่ครบจะไม่สรุปว่ากำไรหรือขาดทุน */
export function owlMood({ empty, incomplete, gain }: { empty: boolean; incomplete: boolean; gain: number }): Mood {
  if (empty) return { cls: '', text: t('scOwlEmpty') };
  if (incomplete) return { cls: '', text: t('scOwlIncomplete') };
  return gain < 0 ? { cls: 'calm', text: t('scOwlDown') } : { cls: '', text: t('scOwlOk') };
}

/** งบแยกหมวด: เตือนเรื่องที่หนักที่สุดเรื่องเดียว */
export function budgetMood(w: Pick<WeekStatus, 'budget' | 'weekRemaining'>, over: string[], near: string[]): Mood {
  const water = weekShare(w);
  if (w.weekRemaining <= 0) return { cls: 'warn', text: t('scBeaverEmpty'), water };
  if (over.length) return { cls: 'warn', text: t('scBudgetOver', over[0]), water };
  return { cls: '', text: near.length ? t('scBudgetNear', near[0]) : t('scBudgetOk'), water };
}

export const PINS = [25, 50, 75];

export function tortoiseMood({ goal, percent, reached }: { goal: Pick<SavingsGoal, 'name'> | null; percent: number; reached: boolean }): Mood {
  if (!goal) return { cls: '', text: t('scTortoiseNone'), walk: 0, computer: false };
  const pin = PINS.filter((p) => percent >= p).pop();
  return {
    cls: reached ? 'up smile' : '', walk: percent,
    text: reached ? t('scTortoiseDone') : pin ? t('scTortoisePin', pin) : t('scTortoiseWalk'),
    computer: /คอม|โน้?ต ?บุ๊?ค|โน้?ต ?บุ๊?ก|computer|laptop|notebook|macbook|\bpc\b/i.test(goal.name),
  };
}

/** ลูกโอ๊กในโพรง = ลดหย่อนที่ใช้เทียบกับรายได้ (นอกจากส่วนตัว 60,000) เต็มโพรงที่ 30% */
export function taxMood(r: Pick<TaxResult, 'due' | 'tax' | 'gross' | 'allow' | 'donations'>, filled: boolean): Mood {
  if (!filled) return { cls: '', text: t('scTaxStart'), acorns: 0 };
  const share = (r.allow + r.donations - 60000 * 100) / Math.max(1, r.gross);
  return {
    cls: r.due < 0 ? 'goldon smile' : '', acorns: Math.max(0, Math.min(ACORNS, Math.round((share / 0.3) * ACORNS))),
    text: t(r.due < 0 ? 'scTaxRefund' : r.due > 0 ? 'scTaxOwe' : 'scTaxEven'),
  };
}

/** นับเฉพาะประเภทที่ตั้งเพดานไว้ ส่วนที่เกินเพดานไม่ไปชดเชยประเภทอื่น */
export function squirrelMood(deds: { total: Satang; cap?: Satang }[]): Mood {
  let used = 0, cap = 0;
  for (const d of deds) if (d.cap !== undefined && d.cap > 0) { cap += d.cap; used += Math.max(0, Math.min(d.total, d.cap)); }
  if (cap === 0) return { cls: '', text: t('scSquirrelNoCap'), acorns: 0 };
  if (used >= cap) return { cls: 'goldon smile', text: t('scSquirrelFull'), acorns: ACORNS };
  const r = used / cap; // ปัดลงเสมอ: ยังไม่เต็มต้องไม่ดูเหมือนเต็ม
  return { cls: '', text: t('scSquirrelPart', Math.floor(r * 100)), acorns: Math.floor(r * ACORNS) };
}
