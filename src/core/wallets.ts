import type { AppState, Satang, Tx } from './types';
import { effectOf } from './effects';
import { bkkDate } from './time';

/** openingBalance + Σ effect.wallet — "รอโอน" ไม่ใช่ tx จึงไม่นับ */
export function walletBalance(state: AppState, walletId: string): Satang {
  const byId = new Map(state.txs.map((t) => [t.id, t]));
  let bal = state.wallets.find((w) => w.id === walletId)?.openingBalance ?? 0;
  for (const t of state.txs) bal += effectOf(t, byId).wallet[walletId] ?? 0;
  return bal;
}

/** ยอดใช้ได้จริง: ไม่รวมกระเป๋า savings/extra */
export function spendableTotal(state: AppState): Satang {
  return state.wallets.filter((w) => w.role === 'normal').reduce((s, w) => s + walletBalance(state, w.id), 0);
}

/** ปรับยอดให้ตรงของจริง: amount = ยอดจริง − ยอดในแอพ; เท่ากัน → null */
export function makeAdjustment(state: AppState, walletId: string, actual: Satang, now: Date, newId: () => string): Tx | null {
  const diff = actual - walletBalance(state, walletId);
  if (diff === 0) return null;
  return { id: newId(), date: bkkDate(now), kind: 'adjust', amount: diff, walletId, createdAt: now.toISOString() };
}
