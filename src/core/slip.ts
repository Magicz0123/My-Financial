import { tidyItemName } from './itemName';
import { addDays } from './time';
import type { AppState, DateStr, Satang, Tx } from './types';

/* อ่านยอดเงิน วันที่ เลขอ้างอิง และผู้รับ จากข้อความที่ OCR อ่านได้จากสลิปหรือใบเสร็จ
 * ทุกค่าเป็นข้อเสนอให้ผู้ใช้ตรวจ: ไม่แน่ใจ = sure false, อ่านไม่ออก = null (ไม่เดา) */

/** h = ความสูงตัวอักษร (พิกเซล) */
export interface SlipLine { text: string; h: number }
export interface SlipFacts {
  amount: { value: Satang; sure: boolean } | null;
  date: { date: DateStr; sure: boolean } | null;
  time: string | null;
  /** เลขอ้างอิงที่ปรับตัวอักษรที่ OCR สับสนให้เหมือนกันแล้ว ใช้เทียบใบซ้ำ */
  ref: string | null;
  payee: string | null;
}

const MONTHS = [['มค', 'มกราคม', 'jan', 'january'], ['กพ', 'กุมภาพันธ์', 'feb', 'february'], ['มีค', 'มีนาคม', 'mar', 'march'], ['เมย', 'เมษายน', 'apr', 'april'], ['พค', 'พฤษภาคม', 'may'], ['มิย', 'มิถุนายน', 'jun', 'june'],
  ['กค', 'กรกฎาคม', 'jul', 'july'], ['สค', 'สิงหาคม', 'aug', 'august'], ['กย', 'กันยายน', 'sep', 'september', 'sept'], ['ตค', 'ตุลาคม', 'oct', 'october'], ['พย', 'พฤศจิกายน', 'nov', 'november'], ['ธค', 'ธันวาคม', 'dec', 'december']];
const digits = (s: string) => s.replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 0x0e50));

/** จำนวนตัวอักษรที่ต่างกัน (Levenshtein) */
function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) { const keep = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = keep; }
  }
  return d[b.length];
}

/** ตรงตัวก่อน แล้วยอมให้เพี้ยนหนึ่งตัว; ใกล้หลายเดือนเท่ากัน = ไม่รู้ */
function monthOf(raw: string): { m: number; sure: boolean } | null {
  const w = raw.toLowerCase().replace(/[^a-zก-๙]/g, '');
  if (!w) return null;
  const exact = MONTHS.findIndex((m) => m.includes(w));
  if (exact >= 0) return { m: exact + 1, sure: true };
  if (/[a-z]/.test(w) && w.length < 3) return null; // เศษตัวอังกฤษสั้นๆ จากการอ่านไทยพลาด
  const near = MONTHS.map((m, i) => ({ m: i + 1, d: Math.min(...m.map((x) => distance(w, x))) })).sort((a, b) => a.d - b.d);
  return near[0].d <= 1 && near[1].d > near[0].d ? { m: near[0].m, sure: false } : null;
}
const iso = (y: number, m: number, d: number): DateStr => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
function usable(y: number, m: number, d: number, today: DateStr): boolean {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 2015 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d && iso(y, m, d) <= today;
}
/** 2569 → 2026, 69 → 2026, 26 → 2026 */
const yearOf = (n: number) => (n >= 2400 ? n - 543 : n >= 1900 ? n : n >= 60 ? n + 1957 : n + 2000);

function printedDate(text: string, today: DateStr): { date: DateStr; sure: boolean } | null {
  const out: { date: DateStr; sure: boolean }[] = [];
  for (const x of text.matchAll(/(?<!\d)(\d{1,2})\s*([A-Za-zก-๙][A-Za-zก-๙.\s]{0,12}?)\s*[,.]?\s*(\d{4}|\d{2})(?!\d)/g)) {
    const m = monthOf(x[2]), y = yearOf(+x[3]);
    if (m && usable(y, m.m, +x[1], today)) out.push({ date: iso(y, m.m, +x[1]), sure: m.sure });
  }
  for (const x of text.matchAll(/(?<!\d)(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4}|\d{2})(?!\d)/g)) {
    const y = yearOf(+x[3]);
    if (usable(y, +x[2], +x[1], today)) out.push({ date: iso(y, +x[2], +x[1]), sure: true });
  }
  return out.find((o) => o.sure) ?? out[0] ?? null;
}

/** วันที่ที่ซ่อนในเลขอ้างอิง เชื่อเมื่อเวลาในเลขตรงกับเวลาที่พิมพ์ หรือวันกับปีที่พิมพ์ตรงกัน
 *  yyyymmdd[hhmm] = SCB, กรุงเทพ · yymmddhhmm = ttb, ทรูมันนี่ · 016 + วันที่เท่าไรของปี + hhmmss = กสิกร (ปีจากที่พิมพ์) */
function refDate(text: string, times: string[], today: DateStr): DateStr | null {
  const flat = text.replace(/ /g, ''), clocks = new Set(times.map((x) => x.replace(':', '')));
  const printed = [...text.matchAll(/(?<!\d)([0-3]?\d)[^\n]{1,14}?(25[67]\d|20[23]\d|[67]\d|2\d)(?!\d)/g)].map((x) => ({ d: +x[1], y: yearOf(+x[2]) }));
  const out: { date: DateStr; n: number }[] = [];
  const add = (y: number, m: number, d: number, clock?: string) => {
    if (!usable(y, m, d, today)) return;
    const n = (clock && clocks.has(clock) ? 2 : 0) + (printed.some((p) => p.d === d && p.y === y) ? 1 : 0);
    if (n) out.push({ date: iso(y, m, d), n });
  };
  for (const x of flat.matchAll(/(20[23]\d)([01]\d)([0-3]\d)(\d{4})?/g)) add(+x[1], +x[2], +x[3], x[4]);
  for (const x of flat.matchAll(/(?<!\d)(2\d)([01]\d)([0-3]\d)([0-2]\d[0-5]\d)\d{4,}/g)) add(2000 + +x[1], +x[2], +x[3], x[4]);
  for (const x of flat.matchAll(/01[56](\d{3})([0-2]\d[0-5]\d)[0-5]\d(?=\D)/g)) {
    for (const y of new Set(printed.map((p) => p.y))) {
      const t = new Date(Date.UTC(y, 0, +x[1]));
      if (+x[1] >= 1 && t.getUTCFullYear() === y && clocks.has(x[2])) add(y, t.getUTCMonth() + 1, t.getUTCDate(), x[2]);
    }
  }
  out.sort((a, b) => b.n - a.n);
  return out.length && !out.some((o) => o.n === out[0].n && o.date !== out[0].date) ? out[0].date : null;
}

/** ไม่รับเลขที่ขึ้นต้นด้วย 0 ตามด้วยเลขอื่น: "0.00N" มักถูกอ่านเป็น "09.00" */
const AMOUNT = /(?<![\d.,])(0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,6})\.(\d{2})(?!\d)/g;
const TOTAL = /จ[ำํา]*น[วา]*น|ยอด|รวม|ส[ุู]ทธิ|amount|total|บาท|baht|thb|฿/i;
const FINAL = /ส[ุู]ทธิ|ทั้งสิ้น|grand/i;
const NOT_TOTAL = /ธรรมเนียม|\bfee\b|ภาษี|\bvat\b|ทอน|\bchange\b|ส่วนลด|\bdiscount\b|รับเงิน|เงินสด|\bcash\b/i;
/** ยอดที่มีคำกำกับชนะ แล้วจึงดูตัวใหญ่สุด; มีหลายยอดที่น่าเชื่อเท่ากัน = ไม่แน่ใจ */
function amountOf(lines: SlipLine[]): SlipFacts['amount'] {
  const found: { value: Satang; h: number; score: number; final: boolean }[] = [];
  lines.forEach(({ text, h }, i) => {
    const prev = lines[i - 1]?.text ?? '';
    for (const x of text.matchAll(AMOUNT)) {
      const value = Number(x[1].replace(/,/g, '')) * 100 + Number(x[2]);
      if (value) found.push({ value, h, final: FINAL.test(text), score: (TOTAL.test(text) ? 2 : TOTAL.test(prev) && !/\d\.\d{2}/.test(prev) ? 1 : 0) - (NOT_TOTAL.test(text) ? 4 : 0) });
    }
  });
  found.sort((a, b) => b.score - a.score || Number(b.final) - Number(a.final) || b.h - a.h);
  const best = found[0];
  if (!best || best.score < 0) return null;
  return { value: best.value, sure: !found.some((x) => x.score === best.score && x.final === best.final && x.value !== best.value) };
}

export interface ReceiptItem { name: string; amount: Satang }
/** บรรทัดยอดขึ้นต้นด้วยคำเหล่านี้ (รายการสินค้าขึ้นต้นด้วยจำนวนหรือชื่อ จึงไม่สับสนกับ "ผลไม้รวม") */
const TOTAL_LINE = /^[^A-Za-zก-๙0-9]*(จ[ำํา]*น[วา]*นเงิน|ยอด|รวม|ส[ุู]ทธิ|ทั้งสิ้น|total|sub\s?total|grand|net|amount)/i;
/** รายการสินค้าในใบเสร็จ: บรรทัดที่มีชื่อและราคา อยู่ก่อนบรรทัดยอดรวมบรรทัดแรก (หลังจากนั้นเป็นส่วนลดกับการจ่ายเงิน) */
export function itemsOf(raw: SlipLine[], total: Satang | null): ReceiptItem[] {
  const out: ReceiptItem[] = [];
  for (const line of raw) {
    const text = digits(line.text).trim(), prices = [...text.matchAll(AMOUNT)], last = prices[prices.length - 1];
    if (!last) continue;
    const amount = Number(last[1].replace(/,/g, '')) * 100 + Number(last[2]);
    if (TOTAL_LINE.test(text)) { if (out.length) break; continue; }
    const name = tidyItemName(text.slice(0, prices[0].index).replace(/[^A-Za-zก-๙0-9)%]+$/, '').trim().slice(0, 40));
    if (NOT_TOTAL.test(text) || !amount || (total !== null && amount > total) || (name.match(/[A-Za-zก-๙]/g) ?? []).length < 2) continue;
    out.push({ name, amount });
  }
  return out;
}

const sameLetters = (s: string) => s.toLowerCase().replace(/o/g, '0').replace(/[il]/g, '1');
/* SCB/กรุงเทพ 25 ตัว · กสิกร · ttb/ทรูมันนี่ 18 หลัก · ทรูมันนี่โอน 14 หลัก */
const REFS = [/20[23]\d[01]\d[0-3]\d[A-Za-z0-9]{17}/, /01[56]\d{9}[A-Za-z0-9]{3}[\dOo]{5}/, /(?<!\d)2\d[01]\d[0-3]\d\d{12}(?!\d)/, /(?<!\d)5\d{13}(?!\d)/];
const REF_LABEL = /อ้างอิง|เลขที่|หมายเลขการทำ|\bref|transaction/i;
function refOf(lines: SlipLine[]): string | null {
  const flat = lines.map((l) => l.text.replace(/ /g, ''));
  for (const re of REFS) for (const l of flat) { const m = re.exec(l); if (m) return sameLetters(m[0]); }
  for (let i = 0; i < flat.length; i++) {
    if (!REF_LABEL.test(lines[i].text) && !REF_LABEL.test(lines[i - 1]?.text ?? '')) continue;
    const m = (flat[i].match(/[A-Za-z0-9]{10,}/g) ?? []).find((x) => (x.match(/\d/g) ?? []).length >= 6);
    if (m) return sameLetters(m);
  }
  return null;
}

const PAYEE_LABEL = /ไปยัง|ไปที่|^to\s/i;
function payeeOf(lines: SlipLine[]): string | null {
  const i = lines.findIndex((l) => PAYEE_LABEL.test(l.text));
  if (i < 0) return null;
  const clean = (s: string) => s.replace(/^[^A-Za-zก-๙]+/, '').replace(/[^A-Za-zก-๙0-9)]+$/, '').replace(/\s+/g, ' ');
  for (const s of [lines[i].text.replace(new RegExp(`^.*?(?:${PAYEE_LABEL.source})`, 'i'), ''), lines[i + 1]?.text ?? '']) if (clean(s).length >= 4) return clean(s);
  return null;
}

const TIME = /(?<!\d)([01]\d|2[0-3]|\d):([0-5]\d)(?::[0-5]\d)?(?!\d)/;
const clock = (x: RegExpExecArray | RegExpMatchArray): string => `${x[1].padStart(2, '0')}:${x[2]}`;

export function parseSlip(raw: SlipLine[], today: DateStr): SlipFacts {
  const lines = raw.map((l) => ({ ...l, text: digits(l.text).trim() })).filter((l) => l.text), all = lines.map((l) => l.text).join('\n');
  const times = [...all.matchAll(new RegExp(TIME.source, 'g'))].map(clock);
  const byRef = refDate(all, times, today), read = printedDate(all, today);
  // เวลาที่อยู่บรรทัดเดียวกับวันที่ก่อน: ภาพหน้าจอมีนาฬิกาของเครื่องอยู่บนสุด
  const beside = lines.filter((l) => printedDate(l.text, today) || /\d{1,2}\D{1,14}(25[67]\d|20[23]\d|[67]\d)(?!\d)/.test(l.text)).map((l) => TIME.exec(l.text)).find(Boolean);
  return {
    amount: amountOf(lines), time: beside ? clock(beside) : times[0] ?? null, ref: refOf(lines), payee: payeeOf(lines),
    date: byRef ? { date: byRef, sure: !read || read.date === byRef || !read.sure } : read,
  };
}

/* ---------- เทียบกับที่จดไว้แล้ว ---------- */

/** รายการที่มาจากรูปมี id = sl-<เลขอ้างอิง>-<สุ่ม>: ใช้กันใบซ้ำได้โดยไม่ต้องเพิ่มช่องในชีต */
export const SLIP_TX = 'sl-';
const OUT_KINDS: Tx['kind'][] = ['expense', 'friend_paid', 'savings_spend', 'extra_spend', 'bill', 'transfer'];

/** own = รายการที่กำลังบันทึกจากใบนี้เอง; byRef = เลขอ้างอิงตรงกัน (ซ้ำแน่), ไม่ใช่ = ยอดกับวันตรงกัน (อาจซ้ำ) */
export function duplicateOf(s: AppState, x: { amount: Satang | null; date: DateStr | null; ref: string | null }, own: string[] = []): { tx: Tx; byRef: boolean } | null {
  const live = s.txs.filter((tx) => !tx.deleted && !own.includes(tx.id));
  const same = x.ref ? live.find((tx) => tx.id.startsWith(`${SLIP_TX}${x.ref}-`)) : undefined;
  if (same) return { tx: same, byRef: true };
  // สองใบชนิดเดียวกันที่มีเลขของตัวเองคนละเลขไม่ใช่ใบซ้ำ แต่สลิปกับใบเสร็จของการซื้อครั้งเดียวกันมีเลขคนละแบบ
  const sort = (ref: string) => (ref.startsWith('bill') ? 'bill' : 'slip'), mine = x.ref && sort(x.ref);
  const maybe = live.find((tx) => {
    if (!OUT_KINDS.includes(tx.kind) || tx.date !== x.date) return false;
    if (mine && tx.id.startsWith(SLIP_TX) && sort(tx.id.slice(SLIP_TX.length)) === mine) return false;
    const whole = /^sl-bill\d+x(\d+)-/.exec(tx.id); // ใบเสร็จที่แยกหมวด: เทียบยอดทั้งใบ
    return x.amount !== null && (tx.amount === x.amount || (!!whole && Number(whole[1]) === x.amount));
  });
  return maybe ? { tx: maybe, byRef: false } : null;
}

/** หมวดของรายจ่ายยอดเดียวกันใน 62 วันก่อน ถ้าเป็นหมวดเดียวกันทุกครั้ง */
export function sameAmountCategory(s: AppState, amount: Satang, today: DateStr): string | null {
  const from = addDays(today, -62);
  const ids = new Set(s.txs.filter((x) => !x.deleted && x.kind === 'expense' && x.categoryId && x.amount === amount && x.date >= from).map((x) => x.categoryId!));
  return ids.size === 1 ? [...ids][0] : null;
}

/** ใบเสร็จไม่มีเลขอ้างอิง: ใช้วัน เวลา และยอดที่อ่านได้แทน (ครบทั้งสามเท่านั้น) */
export const receiptKey = (x: Pick<SlipFacts, 'amount' | 'date' | 'time'>): string | null =>
  (x.amount && x.date && x.time ? `bill${x.date.date.replace(/-/g, '')}${x.time.replace(':', '')}x${x.amount.value}` : null);

export const payeeKey = (name: string): string => sameLetters(name).replace(/[^a-z0-9ก-๙]/g, '');
export const samePayee = (a: string, b: string): boolean => Math.min(a.length, b.length) >= 4 && distance(a, b) <= Math.floor(Math.max(a.length, b.length) / 5);

const BANKS = [/scb|ไทยพาณิชย์/i, /kbank|k\s?plus|k\+|กสิกร/i, /bangkok bank|\bbbl\b|กรุงเทพ/i, /true\s?money|ทรูมันนี่|ทรูวอ/i, /\bttb\b|ทีทีบี|ทหารไทย/i, /krungthai|\bktb\b|กรุงไทย/i, /krungsri|กรุงศรี/i, /\bgsb\b|ออมสิน/i];
/** กระเป๋าที่จ่าย: เลขท้ายบัญชีที่ตั้งไว้ในกระเป๋าก่อน แล้วจึงธนาคารที่ปรากฏก่อนในสลิป (ผู้โอนอยู่ก่อนผู้รับ) */
export function guessWallet(s: AppState, lines: SlipLine[]): string | null {
  const wallets = s.wallets.filter((w) => !w.archived && w.role === 'normal'), flat = (x: string) => x.replace(/[^A-Za-z0-9*]/g, '');
  const tails = wallets.flatMap((w) => (w.accountHints ?? '').split(/[\s,;/]+/).map((x) => flat(x).replace(/^[x*]+|[x*]+$/gi, '')).filter((x) => /^\d{3,}$/.test(x)).map((tail) => ({ id: w.id, tail })));
  for (const l of lines) if (/[x*]{2,}/i.test(l.text)) { const hit = tails.find((x) => flat(l.text).includes(x.tail)); if (hit) return hit.id; }
  for (const l of lines) for (const bank of BANKS) if (bank.test(l.text)) { const w = wallets.find((x) => bank.test(`${x.name} ${x.bank ?? ''}`)); if (w) return w.id; }
  return null;
}
