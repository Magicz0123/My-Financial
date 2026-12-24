import type { AppState, DateStr, Satang } from './types';

/* ภาษีเงินได้บุคคลธรรมดา — ใช้วางแผนเท่านั้น ทุกจำนวนเป็นสตางค์
 * อัตราภาษี: rd.go.th/59670 · หักค่าใช้จ่าย: rd.go.th/556, 2375 · วิธี 0.5%: rd.go.th/555 · กำหนดยื่น: rd.go.th/558
 * ลดหย่อน: rd.go.th tax_deductions_update280168.pdf (ปีภาษี 2567); ประกันสังคมปี 2569 = 5% ของ 17,500 x 12
 * ตาม "กฎกระทรวง กำหนดค่าจ้างขั้นต่ำและขั้นสูง...มาตรา 33 พ.ศ. 2568" (ใช้ 1 ม.ค. 2569) อ้างจากข่าว ยังไม่ได้เปิดฉบับราชกิจจานุเบกษา; rd.go.th/60061 (ปี 2564) ยังเขียน 9,000 */
const BAHT = 100;
export const RULE_YEAR = 2026;
const BRACKETS: [number, number][] = [[150000, 0], [300000, 5], [500000, 10], [750000, 15], [1000000, 20], [2000000, 25], [5000000, 30], [Infinity, 35]];
const SOCIAL: Record<number, number> = { 2024: 9000, 2025: 9000, 2026: 10500 };

export type IncomeKey = 'k1' | 'k2' | 'k3' | 'k4' | 'k5' | 'k6' | 'k7' | 'k8';
export const INCOME_KEYS: IncomeKey[] = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8'];
/** อัตราเหมา (%) ของประเภทที่เลือกหักตามจริงได้ ตัวแรกคือค่าเริ่มต้น */
export const EXPENSE_RATES: Partial<Record<IncomeKey, Record<string, number>>> = {
  k5: { house: 30, farm: 20, land: 15, car: 30, etc: 10 }, k6: { med: 60, pro: 30 }, k7: { std: 60 }, k8: { std: 60 },
};
export const COUNT_KEYS = { spouse: 1, kids: 10, kids2: 10, parents: 4, disabled: 10 } as const;
export type CountKey = keyof typeof COUNT_KEYS;
export const MONEY_KEYS = ['birth', 'social', 'life', 'health', 'phealth', 'pension', 'esg', 'rmf', 'pvd', 'nsf', 'home', 'don2', 'don1'] as const;
export type MoneyKey = (typeof MONEY_KEYS)[number];

/** sub = แบบเหมาที่เลือก, actual = ค่าใช้จ่ายจริง (มีค่า = ใช้ตามจริง), include = นำ 40(4) มารวมคำนวณ */
export interface IncomeEntry { amt?: Satang; wht?: Satang; sub?: string; actual?: Satang; include?: boolean }
/** half = ภาษีครึ่งปีที่จ่ายแล้ว (ภ.ง.ด.94) */
export type Allowances = Partial<Record<CountKey, number> & Record<MoneyKey | 'half', Satang>>;
export interface TaxInput { inc: Partial<Record<IncomeKey, IncomeEntry>>; d: Allowances; filed?: boolean }

const isAmount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** คำตอบที่บันทึกไว้แยกตามปี: ในเครื่องเป็น object จากชีตเป็นข้อความ JSON; ค่าที่ใช้ไม่ได้ถูกข้าม */
export function taxInputsOf(v: unknown): Record<number, TaxInput> {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { return {}; } }
  const out: Record<number, TaxInput> = {};
  if (!isObj(o)) return out;
  for (const [year, x] of Object.entries(o)) {
    if (!/^\d{4}$/.test(year) || !isObj(x)) continue;
    const inc: TaxInput['inc'] = {}, d: Allowances = {};
    for (const k of INCOME_KEYS) {
      const e = isObj(x.inc) ? x.inc[k] : undefined;
      if (!isObj(e)) continue;
      const r: IncomeEntry = {};
      for (const f of ['amt', 'wht', 'actual'] as const) if (isAmount(e[f])) r[f] = e[f] as number;
      if (typeof e.sub === 'string' && EXPENSE_RATES[k]?.[e.sub] !== undefined) r.sub = e.sub;
      if (e.include === true) r.include = true;
      inc[k] = r;
    }
    if (isObj(x.d)) for (const k of [...Object.keys(COUNT_KEYS), ...MONEY_KEYS, 'half'] as (keyof Allowances)[]) if (isAmount(x.d[k])) d[k] = x.d[k] as number;
    out[Number(year)] = { inc, d, ...(x.filed === true ? { filed: true } : {}) };
  }
  return out;
}

export interface TaxStep { from: number; to: number; rate: number; part: Satang; tax: Satang }
export interface TaxResult {
  gross: Satang; expense: Satang; exp: Record<string, Satang>;
  /** ลดหย่อนที่ใช้ได้จริงหลังตรวจเพดาน (รวม don1/don2) */
  used: Record<string, Satang>;
  allow: Satang; donations: Satang;
  /** ที่ว่างของกลุ่มเกษียณ 500,000 */
  room: Satang;
  net: Satang; steps: TaxStep[];
  m1: Satang; raw2: Satang; m2: Satang;
  tax: Satang; wht: Satang;
  /** บวก = ต้องจ่ายเพิ่ม, ลบ = ได้คืน */
  due: Satang;
}
export const RETIREMENT_CAP = 500000 * BAHT;
const part = (v: Satang, percent: number) => Math.floor((v * percent) / 100);

export function calcTax({ inc, d }: Pick<TaxInput, 'inc' | 'd'>, year: number): TaxResult {
  const counted = (k: IncomeKey) => k !== 'k4' || !!inc.k4?.include;
  const amt = (k: IncomeKey) => (counted(k) ? inc[k]?.amt ?? 0 : 0);
  const gross = INCOME_KEYS.reduce((a, k) => a + amt(k), 0);

  const exp: Record<string, Satang> = { k12: Math.min(part(amt('k1') + amt('k2'), 50), 100000 * BAHT), k3: Math.min(part(amt('k3'), 50), 100000 * BAHT) };
  for (const k of ['k5', 'k6', 'k7', 'k8'] as const) {
    const rates = EXPENSE_RATES[k]!, e = inc[k];
    exp[k] = e?.actual !== undefined ? Math.min(e.actual, amt(k)) : part(amt(k), rates[e?.sub ?? ''] ?? Object.values(rates)[0]);
  }
  const expense = Object.values(exp).reduce((a, x) => a + x, 0);

  const put = (k: keyof Allowances) => d[k] ?? 0, used: Record<string, Satang> = {};
  const use = (k: MoneyKey, cap: Satang) => (used[k] = Math.min(put(k), Math.max(0, cap)));
  used.self = 60000 * BAHT;
  used.spouse = put('spouse') ? 60000 * BAHT : 0; used.kids = put('kids') * 30000 * BAHT; used.kids2 = put('kids2') * 60000 * BAHT;
  used.parents = put('parents') * 30000 * BAHT; used.disabled = put('disabled') * 60000 * BAHT;
  use('birth', 60000 * BAHT); use('social', (SOCIAL[year] ?? SOCIAL[RULE_YEAR]) * BAHT);
  use('life', 100000 * BAHT - use('health', 25000 * BAHT)); use('phealth', 15000 * BAHT);
  let room = RETIREMENT_CAP;
  room -= use('pvd', Math.min(part(amt('k1'), 15), room));
  room -= use('nsf', Math.min(30000 * BAHT, room));
  room -= use('pension', Math.min(part(gross, 15), 200000 * BAHT, room));
  room -= use('rmf', Math.min(part(gross, 30), room));
  use('esg', Math.min(part(gross, 30), 300000 * BAHT)); use('home', 100000 * BAHT);
  const allow = Object.values(used).reduce((a, x) => a + x, 0);

  const before = Math.max(0, gross - expense - allow);
  used.don2 = Math.min(put('don2') * 2, part(before, 10));
  used.don1 = Math.min(put('don1'), part(before - used.don2, 10));
  const donations = used.don2 + used.don1, net = before - donations;

  let from = 0;
  const steps = BRACKETS.map(([to, rate]) => {
    const p = Math.max(0, Math.min(net, to * BAHT) - from * BAHT), s = { from, to, rate, part: p, tax: Math.round((p * rate) / 100) };
    from = to;
    return s;
  });
  const m1 = steps.reduce((a, x) => a + x.tax, 0);
  const other = gross - amt('k1');
  const raw2 = other >= 120000 * BAHT ? Math.round((other * 5) / 1000) : 0;
  const m2 = raw2 > 5000 * BAHT ? raw2 : 0; // ไม่เกิน 5,000 บาท ยกเว้นวิธีนี้
  const tax = Math.max(m1, m2);
  const wht = INCOME_KEYS.reduce((a, k) => a + (counted(k) ? inc[k]?.wht ?? 0 : 0), 0) + put('half');
  return { gross, expense, exp, used, allow, donations, room, net, steps, m1, raw2, m2, tax, wht, due: tax - wht };
}

const utc = (d: DateStr) => { const [y, m, day] = d.split('-').map(Number); return Date.UTC(y, m - 1, day); };
export const daysUntil = (from: DateStr, to: DateStr): number => Math.round((utc(to) - utc(from)) / 86400e3);
/** วันสุดท้ายของการยื่นแบบสิ้นปี (แบบกระดาษ; ยื่นออนไลน์มักขยายให้ แต่ต้องรอประกาศแต่ละปี) */
export const filingDeadline = (year: number): DateStr => `${year + 1}-03-31`;
/** มกราคม–มีนาคม เปิดของปีก่อน เพราะเป็นช่วงยื่น */
export const defaultTaxYear = (today: DateStr): number => Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) <= 3 ? 1 : 0);

export interface TaxReminder { kind: 'year' | 'half'; year: number; date: DateStr; days: number }
/** เตือนเฉพาะคนที่กรอกข้อมูลภาษีไว้ */
export function taxReminder(s: AppState, today: DateStr): TaxReminder | null {
  const all = taxInputsOf(s.settings.taxInputs), y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  if (m <= 3) {
    const t = all[y - 1], date = filingDeadline(y - 1);
    return t && !t.filed ? { kind: 'year', year: y - 1, date, days: daysUntil(today, date) } : null;
  }
  if (m >= 7 && m <= 9) {
    const t = all[y], date = `${y}-09-30`;
    return t && !t.d.half && (['k5', 'k6', 'k7', 'k8'] as const).some((k) => t.inc[k]?.amt) ? { kind: 'half', year: y, date, days: daysUntil(today, date) } : null;
  }
  return null;
}
