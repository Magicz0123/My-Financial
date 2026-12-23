import { describe, expect, it } from 'vitest';
import { calcTax, daysUntil, taxInputsOf, taxReminder, type TaxInput } from './incomeTax';
import type { AppState } from './types';

const b = (x: number) => Math.round(x * 100);
const calc = (inc: TaxInput['inc'], d: TaxInput['d'] = {}, year = 2026) => calcTax({ inc, d }, year);

describe('calcTax: brackets (rd.go.th/59670)', () => {
  it.each([[150000, 0], [300000, 7500], [500000, 27500], [750000, 65000], [1000000, 115000], [2000000, 365000], [5000000, 1265000], [6000000, 1615000]])('net %i → tax %i', (net, tax) => {
    expect(calc({ k1: { amt: b(net + 160000) } }).m1).toBe(b(tax));
  });
  it('a salary with social security, and the refund', () => {
    expect(calc({ k1: { amt: b(480000), wht: b(9000) } }, { social: b(10500) })).toMatchObject({ net: b(309500), tax: b(8450), due: -b(550) });
  });
  it('is right to the satang', () => expect(calc({ k1: { amt: b(480000.55) } }).tax).toBe(b(9500.06)));
  it('nothing filled in: no tax, no negative numbers', () => expect(calc({})).toMatchObject({ gross: 0, net: 0, tax: 0, due: 0 }));
});

describe('calcTax: expenses (rd.go.th/556)', () => {
  it('40(1) and 40(2) share one 100,000 limit; 40(3) has its own', () => {
    expect(calc({ k1: { amt: b(100000) }, k2: { amt: b(300000) } }).expense).toBe(b(100000));
    expect(calc({ k1: { amt: b(400000) }, k3: { amt: b(400000) } }).expense).toBe(b(200000));
  });
  it.each([['k5', 'house', 30], ['k5', 'farm', 20], ['k5', 'land', 15], ['k5', 'car', 30], ['k5', 'etc', 10], ['k6', 'med', 60], ['k6', 'pro', 30], ['k7', 'std', 60], ['k8', 'std', 60]] as const)('%s %s %i%%', (k, sub, rate) => {
    expect(calc({ [k]: { amt: b(100000), sub } }).expense).toBe(b(1000 * rate));
  });
  it('actual expenses replace the standard rate and never exceed the income', () => {
    expect(calc({ k8: { amt: b(100000), actual: b(90000) } }).expense).toBe(b(90000));
    expect(calc({ k8: { amt: b(100000), actual: b(900000) } }).expense).toBe(b(100000));
  });
});

describe('calcTax: the 0.5% method (rd.go.th/555)', () => {
  it('starts at 120,000 of income other than 40(1), and is waived up to 5,000 of tax', () => {
    expect(calc({ k1: { amt: b(900000) }, k2: { amt: b(119999) } }).raw2).toBe(0);
    expect(calc({ k2: { amt: b(1000000) } })).toMatchObject({ raw2: b(5000), m2: 0 });
  });
  it('is used only when it gives more', () => {
    expect(calc({ k8: { amt: b(2000000) } })).toMatchObject({ m1: b(63500), m2: b(10000), tax: b(63500) });
    expect(calc({ k8: { amt: b(2000000), actual: b(1900000) } }).tax).toBe(b(10000));
  });
});

describe('calcTax: allowances', () => {
  it('family', () => {
    expect(calc({ k1: { amt: b(2000000) } }, { spouse: 1, kids: 1, kids2: 2, parents: 2, disabled: 1 }).allow).toBe(b(60000 + 60000 + 30000 + 120000 + 60000 + 60000));
  });
  it('health up to 25,000 and together with life up to 100,000', () => {
    expect(calc({ k1: { amt: b(1000000) } }, { life: b(90000), health: b(30000) }).used).toMatchObject({ health: b(25000), life: b(75000) });
  });
  it('the retirement group shares 500,000 and Thai ESG is apart', () => {
    expect(calc({ k1: { amt: b(3000000) } }, { rmf: b(600000), pvd: b(450000), pension: b(300000), esg: b(400000) }))
      .toMatchObject({ used: { pvd: b(450000), pension: b(50000), rmf: 0, esg: b(300000) }, room: 0 });
  });
  it('donations: double ones first, both within 10%', () => {
    expect(calc({ k1: { amt: b(560000) } }, { don2: b(30000), don1: b(50000) }).used).toMatchObject({ don2: b(40000), don1: b(36000) });
  });
  it('social security follows the year', () => {
    expect(calc({ k1: { amt: b(900000) } }, { social: b(20000) }, 2025).used.social).toBe(b(9000));
    expect(calc({ k1: { amt: b(900000) } }, { social: b(20000) }, 2026).used.social).toBe(b(10500));
  });
  it('interest and dividends stay out, with their withheld tax, unless chosen', () => {
    expect(calc({ k1: { amt: b(480000) }, k4: { amt: b(10000), wht: b(1000) } })).toMatchObject({ gross: b(480000), wht: 0 });
    expect(calc({ k1: { amt: b(480000) }, k4: { amt: b(10000), wht: b(1000), include: true } })).toMatchObject({ gross: b(490000), wht: b(1000) });
  });
  it('tax already paid at mid-year counts as paid', () => expect(calc({ k8: { amt: b(2000000) } }, { half: b(10000) }).due).toBe(b(53500)));
});

describe('stored answers', () => {
  const good = { 2026: { inc: { k1: { amt: 100, wht: 5 }, k5: { amt: 7, sub: 'farm', actual: 3 } }, d: { kids: 2, rmf: 9 }, filed: true } };
  it('reads the object and the JSON text from the sheet', () => {
    expect(taxInputsOf(good)).toEqual(good);
    expect(taxInputsOf(JSON.stringify(good))).toEqual(good);
  });
  it('drops what it cannot use, and never throws', () => {
    for (const v of [undefined, null, '', 'x', '[]', 5]) expect(taxInputsOf(v)).toEqual({});
    expect(taxInputsOf({ 2026: { inc: { k1: { amt: -5, wht: 'a' }, zz: { amt: 1 }, k5: { amt: 1, sub: 'nope' } }, d: { kids: 1.5, hack: 3 } }, abc: {} })).toEqual({ 2026: { inc: { k1: {}, k5: { amt: 1 } }, d: {} } });
  });
});

describe('reminders', () => {
  const st = (taxInputs: unknown): AppState => ({ settings: { startDate: '2026-01-01', weeklyCeiling: 0, expectedSalary: 0, savingsWalletId: '', extraWalletId: '', taxInputs: taxInputs as never }, overrides: {}, wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [] });
  const used = { 2026: { inc: { k1: { amt: 100 } }, d: {} } };
  it('January to March: the yearly form of last year, until it is marked as filed', () => {
    expect(taxReminder(st(used), '2027-01-01')).toEqual({ kind: 'year', year: 2026, date: '2027-03-31', days: 89 });
    expect(taxReminder(st(used), '2027-03-31')).toMatchObject({ days: 0 });
    expect(taxReminder(st(used), '2027-04-01')).toBeNull();
    expect(taxReminder(st({ 2026: { ...used[2026], filed: true } }), '2027-02-01')).toBeNull();
    expect(taxReminder(st(undefined), '2027-02-01')).toBeNull();
  });
  it('July to September: the half-year form, only with 40(5)–(8) income and nothing paid yet', () => {
    const shop = { 2026: { inc: { k8: { amt: 100 } }, d: {} } };
    expect(taxReminder(st(shop), '2026-07-01')).toEqual({ kind: 'half', year: 2026, date: '2026-09-30', days: 91 });
    expect(taxReminder(st(used), '2026-07-01')).toBeNull();
    expect(taxReminder(st({ 2026: { inc: shop[2026].inc, d: { half: 5 } } }), '2026-07-01')).toBeNull();
  });
  it('counts days', () => expect(daysUntil('2026-12-24', '2027-03-31')).toBe(97));
});
