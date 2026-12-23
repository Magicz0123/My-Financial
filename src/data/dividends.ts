import { toSatangForBudget } from '../stocks/num';
import { ledger } from './stocks';
import type { AppState, Satang } from '../core/types';

/** รายการโอนที่มาจากปุ่มโยกปันผลมี id ขึ้นต้นแบบนี้: ลบรายการแล้วยอดกลับมาให้โยกใหม่เอง */
export const DIVIDEND_TX = 'dv-';

/** ปันผลสุทธิ (บาท) ที่ได้รับแล้วแต่ยังไม่ได้โยกเข้าเป้าหมาย; ตัวที่ยังไม่รู้เรทไม่นับ */
export function dividendsToMove(s: AppState): Satang {
  const got = ledger.value.dividends.reduce((a, d) => a + (d.netThb ? toSatangForBudget(d.netThb) : 0), 0);
  const moved = s.txs.filter((x) => !x.deleted && x.id.startsWith(DIVIDEND_TX)).reduce((a, x) => a + x.amount, 0);
  return Math.max(0, got - moved);
}
