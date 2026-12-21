import type { Satang, Tx } from './types';
import { weekStartOf } from './time';

export interface Effect {
  wallet: Record<string, Satang>; variable: Satang; billPaid: Satang;
  dashIncome: Satang; dashExpense: Satang;
  friend: Record<string, Satang> /* + = เพื่อนติดเรา */; topup: Satang;
}

const empty = (): Effect => ({ wallet: {}, variable: 0, billPaid: 0, dashIncome: 0, dashExpense: 0, friend: {}, topup: 0 });

function addTo(rec: Record<string, Satang>, key: string | undefined, v: Satang) {
  if (key === undefined) return;
  rec[key] = (rec[key] ?? 0) + v;
}

/** startDate: รายการต้นฉบับก่อนวันเริ่มใช้ไม่คืนงบรายอาทิตย์ให้คืนเงิน (ค่าว่าง = ไม่จำกัด) */
export function effectOf(tx: Tx, txById: Map<string, Tx>, startDate = ''): Effect {
  const e = empty();
  if (tx.deleted) return e;
  const a = tx.amount;
  switch (tx.kind) {
    case 'expense': {
      const split = (tx.splits ?? []).reduce((s, x) => s + x.amount, 0);
      addTo(e.wallet, tx.walletId, -a);
      e.variable = a - split; e.dashExpense = a - split;
      for (const s of tx.splits ?? []) addTo(e.friend, s.friendId, s.amount);
      break;
    }
    case 'friend_paid':
      e.variable = a; e.dashExpense = a; addTo(e.friend, tx.friendId, -a);
      break;
    case 'bill':
      addTo(e.wallet, tx.walletId, -a); e.billPaid = a; e.dashExpense = a;
      break;
    case 'income':
      addTo(e.wallet, tx.walletId, a); e.dashIncome = a;
      break;
    case 'transfer':
    case 'topup': {
      const fee = tx.fee ?? 0;
      addTo(e.wallet, tx.walletId, -(a + fee));
      addTo(e.wallet, tx.toWalletId, a);
      e.variable = fee; e.dashExpense = fee;
      if (tx.kind === 'topup') e.topup = a;
      break;
    }
    case 'settle_in':
      addTo(e.wallet, tx.walletId, a); addTo(e.friend, tx.friendId, -a);
      break;
    case 'settle_out':
      addTo(e.wallet, tx.walletId, -a); addTo(e.friend, tx.friendId, a);
      break;
    case 'savings_spend':
    case 'extra_spend':
      addTo(e.wallet, tx.walletId, -a); e.dashExpense = a;
      break;
    case 'refund': {
      addTo(e.wallet, tx.walletId, a); e.dashExpense = -a;
      const orig = tx.refundOf ? txById.get(tx.refundOf) : undefined;
      // คืนงบรายอาทิตย์เฉพาะเมื่อต้นฉบับยังอยู่ ไม่ก่อนวันเริ่มใช้ และอยู่สัปดาห์เดียวกัน
      if (orig && !orig.deleted && orig.date >= startDate && weekStartOf(tx.date) === weekStartOf(orig.date)) e.variable = -a;
      break;
    }
    case 'adjust':
      addTo(e.wallet, tx.walletId, a);
      if (a < 0) { e.variable = -a; e.dashExpense = -a; }
      break;
  }
  return e;
}
