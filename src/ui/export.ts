import type { Satang } from '../core/types';
import { fmtQ, qToDecExact } from '../stocks/num';
import type { Q } from '../stocks/types';
import type { TaxYear } from '../stocks/tax';
import { strings, t } from './strings';

export type Cell = string | number | null | undefined;

/** RFC 4180: ใส่เครื่องหมายคำพูดเมื่อมี , " หรือขึ้นบรรทัด; " → ""; จบบรรทัดด้วย CRLF */
export function toCsv(rows: Cell[][]): string {
  const cell = (c: Cell) => {
    const s = c === null || c === undefined ? '' : String(c);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** ไฟล์ CSV พร้อม BOM UTF-8 ให้ Excel อ่านภาษาไทยได้ */
export const csvBlob = (csv: string): Blob => new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' });

export function csvFilename(year: number, month?: number): string {
  return `tax-${year}${month ? '-' + String(month).padStart(2, '0') : ''}.csv`;
}

/** ดาวน์โหลดผ่านลิงก์ชั่วคราว (ไม่ส่งข้อมูลออกนอกเครื่อง) */
export const downloadCsv = (filename: string, csv: string): void => downloadBlob(filename, csvBlob(csv));
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
  } finally { URL.revokeObjectURL(url); }
}

/** ค่าเต็มสำหรับไฟล์: ทศนิยมจบ = ครบทุกหลัก; ไม่จบ = 10 ตำแหน่ง (ไม่ใช่ค่าที่ปัดตามหน้าจอ) */
export const exactCell = (a: Q | null): string => (a === null ? '' : qToDecExact(a) ?? fmtQ(a, 10));
export const satangCell = (s: Satang): string => `${s < 0 ? '-' : ''}${Math.floor(Math.abs(s) / 100)}.${String(Math.abs(s) % 100).padStart(2, '0')}`;

type Ded = { type: string; total: Satang; cap?: Satang };

/** แถวสำหรับ CSV ของหน้าภาษี (หัวตารางภาษาไทย) */
export function taxCsvRows(ty: TaxYear, deds: Ded[], dateOf: (eventId: string) => string): Cell[][] {
  const rows: Cell[][] = [[t('tx2CsvNote')], [...strings.tx2CsvHead]];
  const inc = (b: boolean) => (b ? t('tx2Incomplete') : '');
  const total = (sec: string, v: Q | null, incomplete: boolean) => rows.push([sec, t('tx2CsvTotal'), '', '', exactCell(v), inc(incomplete)]);
  const div = (sec: string, b: TaxYear['dividendsUS']) => {
    for (const r of b.rows) rows.push([sec, r.symbol, r.date, `${t('tx2Gross')} ${exactCell(r.grossThb)} / ${t('tx2Wht')} ${exactCell(r.whtThb)}`, exactCell(r.netThb), inc(r.netThb === null)]);
    total(sec, b.netThb, b.incomplete);
  };
  div(t('tx2DivUS'), ty.dividendsUS);
  div(t('tx2DivTH'), ty.dividendsTH);
  const real = (sec: string, b: TaxYear['realizedUS'], note?: string) => {
    for (const r of b.rows) rows.push([sec, r.symbol, r.date, note ?? '', exactCell(r.gainThb), inc(r.gainThb === null)]);
    rows.push([sec, t('tx2CsvTotal'), '', note ?? '', exactCell(b.gainThb), inc(b.incomplete)]);
  };
  const method = t(ty.method === 'fifo' ? 'pfMethodNoteFifo' : 'pfMethodNoteAvg');
  real(t('tx2RealUS'), ty.realizedUS, method);
  real(t('tx2RealTH'), ty.realizedTH, `${method} · ${t('tx2ThExempt')}`);
  total(t('tx2Free'), ty.freeSharesThb.total, ty.freeSharesThb.incomplete);
  total(t('tx2Fx'), ty.fxGainThb.total, ty.fxGainThb.incomplete);
  total(t('tx2Fees'), ty.feesThb.total, ty.feesThb.incomplete);
  const src = (s: string) => (s === 'dividend' ? t('tx2SrcDividend') : s === 'sale' ? t('tx2SrcSale') : t('tx2SrcUnused'));
  for (const r of ty.remittances) {
    rows.push([t('tx2RemitTitle'), '', r.date, '', exactCell(r.thb), inc(r.incomplete)]);
    for (const p of r.parts) {
      rows.push([t('tx2RemitTitle'), src(p.source), r.date,
        `${t('tx2Principal')} ${exactCell(p.principalThb)} / ${t('tx2Gain')} ${exactCell(p.gainThb)} / ${t('tx2From', p.from.map(dateOf).join(' '))}`,
        exactCell(p.gainThb), inc(p.incomplete)]);
    }
  }
  for (const w of ty.withdrawals) rows.push([t('tx2WdTitle'), '', w.date, '', exactCell(w.thb), inc(w.incomplete)]);
  for (const d of deds) {
    rows.push([t('tx2DedTitle'), strings.tx2Types[d.type] ?? d.type, '', d.cap === undefined ? t('tx2DedNoCap') : t('tx2CsvCap', satangCell(d.cap)), satangCell(d.total), '']);
  }
  if (ty.month !== undefined) rows.push([t('tx2DedCapYear')]);
  return rows;
}
