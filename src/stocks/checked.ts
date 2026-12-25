import type { Ledger, LedgerWarning } from './ledger';
import { parseDec } from './num';
import type { StockEvent } from './types';

/**
 * คำเตือนที่ผู้ใช้ตรวจแล้ว (settings.stockChecked): id รายการ → ['ชนิดคำเตือน', …, 'ลายเซ็นของข้อมูล']
 * ลายเซ็นเปลี่ยนเมื่อตัวเลข/วันที่ของรายการเปลี่ยน คำเตือนจึงกลับมาเอง
 */
export type Checked = Record<string, string[]>;
type Warning = Ledger['warnings'][number];

/** ปิดได้เฉพาะคำเตือนที่รายการยังถูกนับครบ; ที่เหลือ (ขาดยอด ตัวเลขผิด ฯลฯ) ต้องแก้ข้อมูลจริง */
const CHECKABLE: LedgerWarning[] = ['rate_estimated', 'amount_mismatch', 'missing_fx'];
export const canCheck = (w: Warning) => CHECKABLE.includes(w.code);

const SIGNED = ['date', 'kind', 'symbol', 'shares', 'price', 'amount', 'thb', 'usd', 'rate', 'commission', 'vat', 'otherFee', 'gross', 'whtRate', 'wht', 'net'] as const;
export function signOf(e: StockEvent): string {
  let h = 0x811c9dc5;
  for (const c of SIGNED.map((k) => { const v = String(e[k] ?? ''); return v && (parseDec(v) ?? v); }).join('|')) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(36);
}

/** ค่าจากชีตเป็นข้อความ JSON; เสีย/ผิดรูป → ถือว่ายังไม่เคยตรวจ */
export function checkedOf(v: unknown): Checked {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { return {}; } }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
  return Object.fromEntries(Object.entries(o).filter((x): x is [string, string[]] => Array.isArray(x[1]) && x[1].every((s) => typeof s === 'string')));
}

export function isChecked(c: Checked, w: Warning, e: StockEvent | undefined): boolean {
  const saved = c[w.eventId];
  return !!e && !!saved && canCheck(w) && saved[saved.length - 1] === signOf(e) && saved.slice(0, -1).includes(w.code);
}

/** เพิ่มคำเตือนที่ตรวจแล้ว และทิ้งของรายการที่ไม่มีแล้ว */
export function addChecked(c: Checked, warnings: Warning[], events: StockEvent[]): Checked {
  const live = new Map(events.filter((e) => !e.deleted).map((e) => [e.id, e]));
  const out: Checked = Object.fromEntries(Object.entries(c).filter(([id]) => live.has(id)));
  for (const w of warnings) {
    const e = live.get(w.eventId);
    if (!e || !canCheck(w)) continue;
    const sign = signOf(e), old = out[e.id];
    const codes = old && old[old.length - 1] === sign ? old.slice(0, -1) : [];
    out[e.id] = [...new Set([...codes, w.code]), sign];
  }
  return out;
}
