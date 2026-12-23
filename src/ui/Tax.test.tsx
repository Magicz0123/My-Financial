import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import * as store from '../data/store';
import { state, stockEvents, discardLocal } from '../data/store';
import { taxInputsOf } from '../core/incomeTax';
import type { AppState } from '../core/types';
import { navigate, route } from './router';
import { applyTheme } from './theme';
import { taxIcs } from './Tax';

vi.mock('../data/store', async (orig) => { const a: any = await orig(); return { ...a, saveSetting: vi.fn(a.saveSetting), loadLocal: vi.fn(async () => {}), sync: vi.fn(async () => {}), startAutoSync: vi.fn(() => () => {}) }; });
vi.mock('../data/stocks', async (o) => ({ ...(await o() as object), refreshPrices: vi.fn(async () => {}) }));
const saveSetting = store.saveSetting as unknown as ReturnType<typeof vi.fn>;
const b = (x: number) => Math.round(x * 100);
const st = (taxInputs?: unknown, over: Partial<AppState> = {}): AppState => ({
  settings: { startDate: '2026-01-01', weeklyCeiling: 100000, expectedSalary: 0, savingsWalletId: 'w-s', extraWalletId: 'w-e', taxInputs: taxInputs as never },
  overrides: {}, wallets: [], txs: [], friends: [], bills: [], pending: [],
  categories: [{ id: 'c-life', name: 'ประกัน', emoji: '', color: '#000', kind: 'expense', deductionType: 'life_insurance' }], ...over,
});
const STAFF = { 2026: { inc: { k1: { amt: b(480000), wht: b(12000) } }, d: { social: b(10500), life: b(24000), parents: 1 } } };
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
const at = (p: string) => { navigate(p); return render(<App />); };
const saved = (y = 2026) => taxInputsOf(state.value!.settings.taxInputs)[y];
const text = (c: ReturnType<typeof at>) => c.container.querySelector('main')!.textContent!;

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-24T05:00:00Z'));
  const mem = new Map([['fin.apiUrl', 'https://example.test/exec'], ['fin.token', 't']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  stockEvents.value = []; saveSetting.mockClear();
});
afterEach(() => { cleanup(); applyTheme('wheat'); navigate('#/'); stockEvents.value = []; vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Tax page', () => {
  it('shows the refund to the satang, the days left and every section', () => {
    state.value = st(STAFF);
    const c = at('#/tax');
    expect(c.getByTestId('tx-due').textContent).toBe('฿6,725.00');
    for (const x of ['คาดว่าได้คืนภาษี', 'อีก 7 วัน', 'อีก 97 วัน', '31 มี.ค. 2570']) expect(text(c)).toContain(x);
    expect([...c.container.querySelectorAll('.list a')].map((a) => a.getAttribute('href'))).toEqual(['#/tax/income', '#/tax/allow', '#/tax/sim', '#/tax/how', '#/stocks/tax']);
  });
  it('starts from what is already recorded: salary, Thai dividends and deductible categories', () => {
    state.value = st(undefined, { txs: [
      { id: 's', date: '2026-05-01', kind: 'income', incomeKind: 'salary', amount: b(500000), createdAt: '' }, { id: 'o', date: '2025-05-01', kind: 'income', incomeKind: 'salary', amount: b(9), createdAt: '' },
      { id: 'l', date: '2026-05-02', kind: 'expense', amount: b(20000), categoryId: 'c-life', createdAt: '' }] });
    stockEvents.value = [{ id: 'd', kind: 'dividend', date: '2026-06-01', market: 'TH', symbol: 'PTT', gross: '1000', wht: '100', net: '900', createdAt: '' }];
    const c = at('#/tax/income');
    expect(text(c)).toContain('40(1) · ฿500,000 · จากที่จดไว้');
    expect(text(c)).toContain('฿1,000 หักไว้ ฿100');
    act(() => navigate('#/tax/allow'));
    expect(text(c)).toContain('฿80,000');
  });
  it('explains each step on the working page', () => {
    state.value = st(STAFF);
    const t0 = text(at('#/tax/how'));
    for (const x of ['฿480,000.00', '−฿100,000.00', '−฿124,500.00', '฿255,500.00', '฿5,275.00', 'ไม่ถึง 120,000']) expect(t0).toContain(x);
  });
  it('in the filing season it opens last year, which can be marked as filed', async () => {
    vi.setSystemTime(new Date('2027-02-01T05:00:00Z'));
    state.value = st(STAFF);
    const c = at('#/tax');
    expect(text(c)).toContain('ภาษีปี 2569');
    expect(c.getByTestId('tx-due').textContent).toBe('฿6,725.00');
    fireEvent.click(c.getByText('ยื่นภาษีปี 2569 แล้ว'));
    await waitFor(() => expect(saved().filed).toBe(true));
    fireEvent.click(c.getByText('ปี 2570'));
    expect(text(c)).toContain('ภาษีปี 2570');
    expect(text(c)).toContain('กติกาของปี 2569');
  });
  it('the squirrel tab stays marked, also on the stock tax page', () => {
    state.value = st(STAFF);
    for (const p of ['#/tax', '#/tax/sim', '#/stocks/tax']) {
      navigate(p); applyTheme('animals');
      const { container } = render(<App />);
      expect(container.querySelector('.tabs [aria-current]')!.getAttribute('href')).toBe('#/tax');
      expect(document.documentElement.dataset.animal).toBe('squirrel');
      cleanup();
    }
  });
});

describe('Income', () => {
  it('saves one kind of income with its withheld tax and expense method', async () => {
    state.value = st(STAFF);
    const c = at('#/tax/income/k5');
    type(c.getByLabelText('รายได้ทั้งปี (บาท)'), '120,000');
    type(c.getByLabelText('ภาษีที่ถูกหักไว้ทั้งปี (บาท)'), '6000');
    fireEvent.click(c.getByText('ที่ดินเกษตร'));
    expect(c.getByTestId('tx-exp').textContent).toContain('฿24,000');
    fireEvent.click(c.getByText('บันทึก'));
    await waitFor(() => expect(route.value).toBe('#/tax/income'));
    expect(saved()).toEqual({ inc: { ...STAFF[2026].inc, k5: { amt: b(120000), wht: b(6000), sub: 'farm' } }, d: STAFF[2026].d });
  });
  it('actual expenses need a number', async () => {
    state.value = st();
    const c = at('#/tax/income/k8');
    type(c.getByLabelText('รายได้ทั้งปี (บาท)'), '100000');
    fireEvent.click(c.getByText('ตามจริง (ต้องมีหลักฐาน)'));
    type(c.getByLabelText('ค่าใช้จ่ายจริง (บาท)'), 'abc');
    fireEvent.click(c.getByText('บันทึก'));
    expect(await c.findByText('กรอกเป็นตัวเลข หรือเว้นว่างถ้าไม่มี')).toBeTruthy();
    expect(saveSetting).not.toHaveBeenCalled();
    type(c.getByLabelText('ค่าใช้จ่ายจริง (บาท)'), '70000');
    fireEvent.click(c.getByText('บันทึก'));
    await waitFor(() => expect(saved().inc.k8).toEqual({ amt: b(100000), actual: b(70000) }));
  });
  it('dividends: chooses whether to include them', async () => {
    state.value = st(STAFF);
    const c = at('#/tax/income/k4');
    type(c.getByLabelText('รายได้ทั้งปี (บาท)'), '10000');
    fireEvent.click(c.getByText('นำมารวมคำนวณ'));
    fireEvent.click(c.getByText('บันทึก'));
    await waitFor(() => expect(saved().inc.k4).toEqual({ amt: b(10000), include: true }));
  });
  it('a value the user typed wins over the recorded one, which can be taken back', async () => {
    state.value = st(STAFF, { txs: [{ id: 's', date: '2026-05-01', kind: 'income', incomeKind: 'salary', amount: b(400000), createdAt: '' }] });
    const c = at('#/tax/income/k1');
    expect((c.getByLabelText('รายได้ทั้งปี (บาท)') as HTMLInputElement).value).toBe('480000');
    expect(text(c)).toContain('ยอดก่อนหัก');
    fireEvent.click(c.getByText('ใช้ยอดที่จดไว้ ฿400,000'));
    expect((c.getByLabelText('รายได้ทั้งปี (บาท)') as HTMLInputElement).value).toBe('400000');
  });
  it('half-year tax already paid', async () => {
    state.value = st(STAFF);
    const c = at('#/tax/income/half');
    type(c.getByLabelText('จ่ายภาษีครึ่งปีไปแล้ว (บาท)'), '4000');
    fireEvent.click(c.getByText('บันทึก'));
    await waitFor(() => expect(saved().d.half).toBe(b(4000)));
  });
});

describe('Allowances', () => {
  it('counts people and tells how much really counts when over a limit', async () => {
    state.value = st(STAFF);
    const f = at('#/tax/allow/family');
    fireEvent.click(f.getByLabelText('เพิ่ม บุตร'));
    fireEvent.click(f.getByText('บันทึก'));
    await waitFor(() => expect(saved().d).toMatchObject({ kids: 1, parents: 1 }));
    cleanup();
    const c = at('#/tax/allow/insure');
    type(c.getByLabelText('ประกันสุขภาพตัวเอง (บาท)'), '40000');
    expect(text(c)).toContain('ใช้ได้ ฿25,000 · เกินเพดาน ฿15,000');
    fireEvent.click(c.getByText('บันทึก'));
    await waitFor(() => expect(saved().d.health).toBe(b(40000)));
  });
  it('a recorded amount keeps following the records unless it is changed', async () => {
    state.value = st(STAFF[2026] && { 2026: { inc: STAFF[2026].inc, d: {} } }, { txs: [{ id: 'l', date: '2026-05-02', kind: 'expense', amount: b(20000), categoryId: 'c-life', createdAt: '' }] });
    const c = at('#/tax/allow/insure');
    expect((c.getByLabelText('ประกันชีวิต (บาท)') as HTMLInputElement).value).toBe('20000');
    type(c.getByLabelText('ประกันสังคม (บาท)'), '10500');
    fireEvent.click(c.getByText('บันทึก'));
    await waitFor(() => expect(saved().d).toEqual({ social: b(10500) }));
  });
  it('keeps what was typed when saving fails', async () => {
    state.value = st(STAFF);
    saveSetting.mockRejectedValueOnce(new Error('x'));
    const c = at('#/tax/allow/fund');
    type(c.getByLabelText('RMF (บาท)'), '5000');
    fireEvent.click(c.getByText('บันทึก'));
    expect(await c.findByText('บันทึกไม่สำเร็จ ลองอีกครั้งได้เลย')).toBeTruthy();
    expect((c.getByLabelText('RMF (บาท)') as HTMLInputElement).value).toBe('5000');
  });
});

describe('Simulation', () => {
  it('shows the tax saved, warns when more does not help, and can be put into the allowances', async () => {
    state.value = st(STAFF);
    const c = at('#/tax/sim');
    const esg = c.getByLabelText('Thai ESG') as HTMLInputElement;
    expect(esg.max).toBe('144000');
    type(esg, '100000');
    expect(c.getByTestId('tx-saved').textContent).toBe('฿5,000.00');
    expect(text(c)).not.toContain('ใส่น้อยลงได้');
    type(esg, '144000');
    expect(c.getByTestId('tx-saved').textContent).toBe('฿5,275.00');
    expect(text(c)).toContain('ใส่น้อยลงได้ ฿38,500');
    fireEvent.click(c.getByText('ใส่ยอดนี้ในลดหย่อน'));
    await waitFor(() => expect(route.value).toBe('#/tax/allow'));
    expect(saved().d).toEqual({ ...STAFF[2026].d, esg: b(144000) });
  });
  it('without tax there is nothing to simulate', () => {
    state.value = st();
    expect(text(at('#/tax/sim'))).toContain('กรอกรายได้ก่อน');
  });
});

describe('Reminders', () => {
  it('home shows the filing deadline in season and links to the tax page', () => {
    vi.setSystemTime(new Date('2027-02-01T05:00:00Z'));
    state.value = st(STAFF);
    const card = at('#/').container.querySelector('a.card[href="#/tax"]')!;
    expect(card.textContent).toContain('ยื่นภาษีปี 2569 ภายใน 31 มี.ค. 2570 อีก 58 วัน');
  });
  it('the calendar file is an all-day event with two alarms', () => {
    const ics = taxIcs(2026);
    for (const x of ['BEGIN:VCALENDAR', 'DTSTART;VALUE=DATE:20270331', 'DTEND;VALUE=DATE:20270401', 'SUMMARY:ยื่นภาษีปี 2569 วันสุดท้าย', 'END:VCALENDAR']) expect(ics).toContain(x);
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(2);
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });
});
