import { deductionsYear } from '../core/deductions';
import { taxInputsOf, type Allowances, type IncomeKey, type MoneyKey, type TaxInput } from '../core/incomeTax';
import type { AppState, Satang } from '../core/types';
import { toSatangForBudget } from '../stocks/num';
import { ledger } from './stocks';

const DEDUCTION: Record<string, MoneyKey> = { life_insurance: 'life', health_insurance: 'health', donation: 'don1', thai_esg: 'esg', rmf: 'rmf' };

/** ยอดตั้งต้นจากที่จดไว้ในแอพ: เงินเดือน ปันผลหุ้นไทย และรายจ่ายในหมวดที่ตั้งเป็นลดหย่อน (ปันผลต่างประเทศมีกติกาเฉพาะ จึงไม่เติมให้) */
export function autoTax(s: AppState, year: number): Pick<TaxInput, 'inc' | 'd'> {
  const inYear = (d: string | undefined) => String(d ?? '').startsWith(`${year}-`);
  const inc: TaxInput['inc'] = {}, d: Allowances = {};
  const salary = s.txs.filter((x) => !x.deleted && x.kind === 'income' && x.incomeKind === 'salary' && inYear(x.date)).reduce((a, x) => a + x.amount, 0);
  if (salary > 0) inc.k1 = { amt: salary };
  const divs = ledger.value.dividends.filter((x) => x.market === 'TH' && inYear(x.date) && x.grossThb);
  const gross = divs.reduce((a, x) => a + toSatangForBudget(x.grossThb!), 0), wht = divs.reduce((a, x) => a + (x.whtThb ? toSatangForBudget(x.whtThb) : 0), 0);
  if (gross > 0) inc.k4 = { amt: gross, ...(wht > 0 ? { wht } : {}) };
  for (const x of deductionsYear(s.txs, s.categories, {}, year)) { const k = DEDUCTION[x.type]; if (k && x.total > 0) d[k] = (d[k] ?? 0) + x.total; }
  return { inc, d };
}

export interface TaxData { saved: TaxInput; auto: Pick<TaxInput, 'inc' | 'd'>; now: TaxInput; isAuto: (k: IncomeKey) => boolean }
/** ค่าที่ผู้ใช้กรอกชนะยอดที่จดไว้เสมอ ช่องที่ยังไม่กรอกใช้ยอดที่จดไว้ */
export function taxData(s: AppState, year: number): TaxData {
  const saved = taxInputsOf(s.settings.taxInputs)[year] ?? { inc: {}, d: {} }, auto = autoTax(s, year);
  return { saved, auto, now: { ...saved, inc: { ...auto.inc, ...saved.inc }, d: { ...auto.d, ...saved.d } }, isAuto: (k) => !saved.inc[k] && !!auto.inc[k] };
}
export const sameAmount = (a: Satang | undefined, b: Satang | undefined) => (a ?? 0) === (b ?? 0);
