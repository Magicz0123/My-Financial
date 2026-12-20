import type { PendingTransfer, Settings, Tx } from './types';
import { pct } from './money';

/** รายรับ → "รอโอน" 15% เข้าเงินออม (รายได้พิเศษ: ส่วนที่เหลือเข้ากระเป๋ารายได้พิเศษ) */
export function pendingForIncome(tx: Tx, s: Settings, newId: () => string): PendingTransfer[] {
  const savings = pct(tx.amount, 15);
  const mk = (reason: 'savings15' | 'extra_rest', toWalletId: string, amount: number): PendingTransfer =>
    ({ id: newId(), key: `${reason}:${tx.id}`, reason, toWalletId, fromWalletId: tx.walletId, amount, status: 'pending', createdAt: tx.createdAt });
  const out = [mk('savings15', s.savingsWalletId, savings)];
  if (tx.incomeKind === 'extra') out.push(mk('extra_rest', s.extraWalletId, tx.amount - savings));
  return out;
}
