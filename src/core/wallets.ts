import type { AppState, Satang, Tx } from './types';
import { effectOf } from './effects';
import { bkkDate, cmpText } from './time';

/** openingBalance + Σ effect.wallet — "รอโอน" ไม่ใช่ tx จึงไม่นับ */
export function walletBalance(state: AppState, walletId: string): Satang {
  const byId = new Map(state.txs.map((t) => [t.id, t]));
  let bal = state.wallets.find((w) => w.id === walletId)?.openingBalance ?? 0;
  for (const t of state.txs) bal += effectOf(t, byId).wallet[walletId] ?? 0;
  return bal;
}

/** ยอดใช้ได้จริง: ไม่รวมกระเป๋า savings/extra */
export function spendableTotal(state: AppState): Satang {
  return state.wallets.filter((w) => w.role === 'normal' && !w.archived).reduce((s, w) => s + walletBalance(state, w.id), 0);
}

/** กระเป๋าตั้งต้นของรายการใหม่: ใบใช้จ่ายที่ใช้ล่าสุด */
export function usualWalletId(state: AppState): string | undefined {
  const wallets = state.wallets.filter((w) => !w.archived);
  const usable = (id?: string) => wallets.some((w) => w.id === id && w.role === 'normal');
  const live = state.txs.filter((x) => !x.deleted && usable(x.walletId)).sort((a, b) => cmpText(b.createdAt, a.createdAt));
  return live[0]?.walletId ?? wallets.find((w) => w.role === 'normal')?.id ?? wallets[0]?.id;
}

/** ปรับยอดให้ตรงของจริง: amount = ยอดจริง − ยอดในแอพ; เท่ากัน → null */
export function makeAdjustment(state: AppState, walletId: string, actual: Satang, now: Date, newId: () => string): Tx | null {
  const diff = actual - walletBalance(state, walletId);
  if (diff === 0) return null;
  return { id: newId(), date: bkkDate(now), kind: 'adjust', amount: diff, walletId, createdAt: now.toISOString() };
}

/** มีอะไรอ้างถึงกระเป๋านี้อยู่ไหม: tx ที่ยังไม่ลบ, รอโอนที่ยังเปิด, บิลที่ยังไม่ลบ */
export function walletInUse(state: AppState, id: string): boolean {
  return state.txs.some((t) => !t.deleted && (t.walletId === id || t.toWalletId === id))
    || state.pending.some((p) => p.status === 'pending' && (p.toWalletId === id || p.fromWalletId === id))
    || state.bills.some((b) => !b.deleted && b.walletId === id);
}

/** เก็บ/ลบกระเป๋านี้ไม่ได้เพราะอะไร: ปลายทางหลัก หรือเป็นกระเป๋าใช้จ่ายใบสุดท้าย */
export function removalBlock(state: AppState, id: string): 'main' | 'last' | null {
  const w = state.wallets.find((x) => x.id === id);
  if (!w) return null;
  if ((w.role === 'savings' && state.settings.savingsWalletId === id) || (w.role === 'extra' && state.settings.extraWalletId === id)) return 'main';
  if (w.role === 'normal' && !state.wallets.some((x) => x.role === 'normal' && !x.archived && x.id !== id)) return 'last';
  return null;
}
