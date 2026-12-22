import { marketOf } from './ledger';
import { add, div, isZero, mul, q, sub } from './num';
import type { Q, StockEvent } from './types';

/** ซื้อ/ขายหนึ่งรายการในมุมมองที่อ่านง่าย (ใช้แสดงผลเท่านั้น ไม่ใช่ต้นทุนจริงของพอร์ต ซึ่งคิดจากล็อตดอลลาร์ใน ledger) */
export interface TradeView {
  /** สกุลของการซื้อขาย (US = USD, TH = THB) */
  cur: 'USD' | 'THB';
  shares: Q;
  /** ราคาต่อหุ้น: ราคาบนสลิป ไม่มี → มูลค่า ÷ จำนวนหุ้น */
  perShare: Q | null;
  /** มูลค่าซื้อขายก่อนค่าธรรมเนียม: ยอดบนสลิป ไม่มี → ราคา × จำนวนหุ้น */
  value: Q | null;
  /** ค่าธรรมเนียมรวม (สกุล feeCur) */
  fees: Q;
  feeCur: 'USD' | 'THB';
  /** ซื้อ = จ่ายจริง (มูลค่า + ค่าธรรมเนียม), ขาย = รับจริง (มูลค่า − ค่าธรรมเนียม) ในสกุล cur; ไม่รู้ → null */
  total: Q | null;
  /** total เป็นบาท (US ใช้ rate); ไม่รู้ → null */
  thb: Q | null;
}

const pos = (v: unknown): Q | null => {
  if (typeof v !== 'string' || v.trim() === '') return null;
  try { const x = q(v); return x.n > 0n ? x : null; } catch { return null; }
};
const nz = (v: unknown): Q => {
  if (typeof v !== 'string' || v.trim() === '') return q(0);
  try { return q(v); } catch { return q(0); }
};

/** rate = บาทต่อ 1 ดอลลาร์ (เรทบนสลิป หรือเรทรายวัน) ใช้แปลงค่าธรรมเนียมต่างสกุล และหาค่าเป็นบาท */
export function tradeView(e: Partial<StockEvent>, rate: Q | null): TradeView | null {
  if (e.kind !== 'buy' && e.kind !== 'sell') return null;
  const shares = pos(e.shares);
  if (!shares) return null;
  const cur = marketOf(e) === 'US' ? 'USD' : 'THB';
  const price = pos(e.price);
  const amount = pos(e.amount);
  const value = amount ?? (price ? mul(price, shares) : null);
  const perShare = price ?? (value ? div(value, shares) : null);
  const fees = add(add(nz(e.commission), nz(e.vat)), nz(e.otherFee));
  const feeCur = e.feeCurrency ?? cur;
  let feesInCur: Q | null = fees;
  if (feeCur !== cur && !isZero(fees)) feesInCur = rate ? (cur === 'USD' ? div(fees, rate) : mul(fees, rate)) : null;
  const total = value && feesInCur ? (e.kind === 'buy' ? add(value, feesInCur) : sub(value, feesInCur)) : null;
  const thb = total ? (cur === 'THB' ? total : rate ? mul(total, rate) : null) : null;
  return { cur, shares, perShare, value, fees, feeCur, total, thb };
}
