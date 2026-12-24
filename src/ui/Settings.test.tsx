import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Settings } from './Settings';
import * as store from '../data/store';
import { state, syncError, discardLocal } from '../data/store';
import { weekRows } from '../core/week';
import { monthRows } from '../core/month';
import type { AppState } from '../core/types';
import { navigate, route } from './router';
import { applyTheme } from './theme';

vi.mock('../data/store', async (orig) => {
  const a: any = await orig();
  return { ...a, sync: vi.fn(async () => {}) };
});

const NOW = new Date('2026-12-21T05:00:00Z'); // สัปดาห์เริ่ม 2026-12-20
function baseState(): AppState {
  return {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {}, wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [],
  };
}
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
const sync = store.sync as unknown as ReturnType<typeof vi.fn>;
const idle = (c: { getAllByRole: (r: string) => HTMLElement[] }) => waitFor(() => expect(c.getAllByRole('button').every((b) => !(b as HTMLButtonElement).disabled)).toBe(true));
const lastBase = (s: AppState, d: string) => { const r = weekRows(s, d); return r[r.length - 1].base; };

/** เปิดหน้าย่อยของตั้งค่า */
const at = (sub: string) => { navigate('#/settings/' + sub); return render(<Settings />); };

beforeEach(async () => {
  navigate('#/settings');
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  state.value = baseState();
  syncError.value = null;
  sync.mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Settings', () => {
  const menu = (c: Element) => Object.fromEntries([...c.querySelectorAll('.list a')].map((a) => [a.getAttribute('href')!.replace('#/settings/', ''), a.textContent!]));

  it('first page: six rows, each with its current value, and no input to scroll past', () => {
    state.value = { ...baseState(), settings: { ...baseState().settings, deductionCaps: { rmf: 100, ssf: 200 } } };
    const { container, getByTestId } = render(<Settings />);
    const m = menu(container);
    expect(Object.keys(m)).toEqual(['theme', 'budget', 'round', 'caps', 'start', 'connect']);
    expect(m.theme).toContain('ป่าและทุ่งข้าวสาลี');
    expect(m.budget).toContain('฿30,000');
    expect(m.round).toContain('ใช้ค่าตั้งตามปกติ');
    expect(m.caps).toContain('ตั้งไว้ 2 ประเภท');
    expect(m.start).toContain('1 ธ.ค. 2569');
    expect(m.connect).toContain('ซิงก์แล้ว');
    expect(getByTestId('st-week').textContent).toBe('฿1,412');
    expect(container.querySelectorAll('input')).toHaveLength(0);
  });

  it('first page tells when this round is overridden, no cap is set, or sync has not finished', () => {
    state.value = { ...baseState(), overrides: { 'W:2026-12-20': 200000, 'M:2026-12': 2500000 } };
    syncError.value = 'network'; store.outboxCount.value = 2;
    const { container } = render(<Settings />);
    const m = menu(container);
    expect(m.round).toContain('สัปดาห์นี้ ฿2,000');
    expect(m.round).toContain('เดือนนี้ ฿25,000');
    expect(m.caps).toContain('ยังไม่ได้ตั้ง');
    expect(m.connect).toContain('ซิงก์ยังไม่สำเร็จ');
    store.outboxCount.value = 0;
  });

  it('an override left from an older round is not shown as current', () => {
    state.value = { ...baseState(), overrides: { 'W:2026-12-13': 200000 } };
    expect(menu(render(<Settings />).container).round).toContain('ใช้ค่าตั้งตามปกติ');
  });

  it.each(['theme', 'budget', 'round', 'caps', 'start', 'connect'])('%s page has a back link', (sub) => {
    const { getByRole } = at(sub);
    expect(getByRole('link', { name: 'กลับหน้าตั้งค่า' }).getAttribute('href')).toBe('#/settings');
  });

  it('an unknown sub page shows the first page', () => {
    expect(Object.keys(menu(at('nope').container))).toHaveLength(6);
  });

  it('leaving without saving throws the draft away', () => {
    const { getByLabelText } = at('budget');
    type(getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)'), '9999');
    act(() => navigate('#/settings'));
    act(() => navigate('#/settings/budget'));
    expect((getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)') as HTMLInputElement).value).toBe('1412');
  });

  it('opened before the data is loaded, the form still fills in', () => {
    const loaded = state.value;
    state.value = null;
    const { getByLabelText } = at('budget');
    act(() => { state.value = loaded; });
    expect((getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)') as HTMLInputElement).value).toBe('1412');
  });

  it('saving does not pull the user back if they already went elsewhere', async () => {
    const { getByText } = at('budget');
    fireEvent.click(getByText('บันทึกงบ'));
    act(() => navigate('#/tx'));
    await waitFor(() => expect(store.outboxCount.value).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(route.value).toBe('#/tx');
  });

  it('shares the look of the home page: otter in the animal theme, field strip in the others', () => {
    applyTheme('animals');
    const { container } = render(<Settings />);
    expect(container.querySelector('.scene[data-animal-scene="otter"]')).toBeTruthy();
    expect(container.querySelector('.field-strip')).toBeNull();
    act(() => applyTheme('mist'));
    expect(container.querySelector('.scene')).toBeNull();
    expect(container.querySelector('.field-strip')).toBeTruthy();
    applyTheme('wheat');
  });

  it('saves weekly ceiling and expected salary in satang', async () => {
    const view = at('budget');
    const { getByLabelText, getByText } = view;
    expect((getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)') as HTMLInputElement).value).toBe('1412');
    type(getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)'), '1,500.50');
    type(getByLabelText('เงินเดือนที่คาดว่าจะได้ (บาท)'), '31000');
    fireEvent.click(getByText('บันทึกงบ'));
    await waitFor(() => expect(state.value!.settings.weeklyCeiling).toBe(150050));
    await waitFor(() => expect(state.value!.settings.expectedSalary).toBe(3100000));
    // กลับมาหน้าหลัก เห็นค่าใหม่และข้อความว่าบันทึกแล้ว
    await view.findByText('บันทึกแล้ว');
    expect(route.value).toBe('#/settings');
    expect(view.getByTestId('st-week').textContent).toBe('฿1,500.50');
    expect(view.container.querySelector('a[href="#/settings/budget"]')!.textContent).toContain('฿31,000');
  });

  it('changes startDate (future allowed) and warns that earlier entries stop counting', async () => {
    const view = at('start');
    const { getByLabelText, getByText } = view;
    const start = getByLabelText('วันเริ่มนับงบ') as HTMLInputElement;
    expect(start.value).toBe('2026-12-01');
    expect(getByText(/รายการที่จดไว้ก่อนวันใหม่จะไม่นับในงบ/)).toBeTruthy();
    type(start, '2027-01-01');
    fireEvent.click(getByText('บันทึกวันเริ่ม'));
    await waitFor(() => expect(state.value!.settings.startDate).toBe('2027-01-01'));
  });

  it('rejects an invalid startDate', async () => {
    const { getByLabelText, getByText, findByText } = at('start');
    type(getByLabelText('วันเริ่มนับงบ'), '');
    fireEvent.click(getByText('บันทึกวันเริ่ม'));
    await findByText('เลือกวันเริ่มนับงบให้ถูกต้อง');
    expect(state.value!.settings.startDate).toBe('2026-12-01');
  });

  it('round override changes only current week', async () => {
    const view = at('round');
    const { getByLabelText, getByText, findByText } = view;
    expect(getByText('ฐานสัปดาห์นี้ตอนนี้ ฿1,412')).toBeTruthy();
    type(getByLabelText('ฐานสัปดาห์นี้ (บาท)'), '2000');
    fireEvent.click(getByText('ใช้เฉพาะรอบนี้', { selector: '[data-testid="apply-week"]' }));
    await waitFor(() => expect(state.value!.overrides['W:2026-12-20']).toBe(200000));
    const s = state.value!;
    expect(lastBase(s, '2026-12-21')).toBe(200000);
    expect(lastBase(s, '2026-12-28')).toBe(141200); // สัปดาห์ถัดไปกลับใช้ค่าตั้ง
    expect(s.settings.weeklyCeiling).toBe(141200);
    expect(s.overrides['M:2026-12']).toBeUndefined();
    await findByText('กำลังใช้ยอดที่แก้เฉพาะรอบ ฿2,000', { exact: false });
    await idle(view);

    fireEvent.click(getByText('กลับไปใช้ค่าตั้ง', { selector: '[data-testid="clear-week"]' }));
    await waitFor(() => expect(state.value!.overrides['W:2026-12-20']).toBeUndefined());
    expect(lastBase(state.value!, '2026-12-21')).toBe(141200);
  });

  it('month override affects only that month', async () => {
    const { getByLabelText, getByText } = at('round');
    type(getByLabelText('ฐานเดือนนี้ (บาท)'), '25000');
    fireEvent.click(getByText('ใช้เฉพาะรอบนี้', { selector: '[data-testid="apply-month"]' }));
    await waitFor(() => expect(state.value!.overrides['M:2026-12']).toBe(2500000));
    expect(state.value!.settings.expectedSalary).toBe(3000000);
    const rows = monthRows(state.value!, '2027-01');
    expect(rows[0].remaining).toBe(2500000 - 375000);
    expect(rows[1].remaining).toBe(3000000 - 450000);
  });

  it('rejects a non-numeric override', async () => {
    const { getByLabelText, getByText, findByText } = at('round');
    type(getByLabelText('ฐานสัปดาห์นี้ (บาท)'), 'abc');
    fireEvent.click(getByText('ใช้เฉพาะรอบนี้', { selector: '[data-testid="apply-week"]' }));
    await findByText('ยอดต้องเป็นตัวเลข (ใส่ 0 ได้)');
    expect(state.value!.overrides).toEqual({});
  });

  it('writes URL and token to the keys getConfig reads, without discarding data', async () => {
    state.value = { ...baseState(), friends: [{ id: 'f1', name: 'น้ำ', remindAfterDays: 3, remindEveryDays: 3 }] };
    const { getByLabelText, getByText } = at('connect');
    type(getByLabelText('ที่อยู่ API (URL)'), ' https://example.test/exec ');
    type(getByLabelText('โทเคน'), ' tok-123 ');
    fireEvent.click(getByText('บันทึกการเชื่อมต่อ'));
    await waitFor(() => expect(localStorage.getItem('fin.apiUrl')).toBe('https://example.test/exec'));
    expect(localStorage.getItem('fin.token')).toBe('tok-123');
    expect(state.value!.friends).toHaveLength(1);
  });

  it('rejects a non-https URL and empty token', async () => {
    const { getByLabelText, getByText, findByText } = at('connect');
    type(getByLabelText('ที่อยู่ API (URL)'), 'http://x');
    type(getByLabelText('โทเคน'), 'a');
    fireEvent.click(getByText('บันทึกการเชื่อมต่อ'));
    await findByText('กรอกที่อยู่ API ที่ขึ้นต้นด้วย https://');
    expect(localStorage.getItem('fin.apiUrl')).toBeNull();
  });

  it('sync now calls sync() and reports success', async () => {
    const { getByText, findByText } = at('connect');
    fireEvent.click(getByText('ซิงก์ตอนนี้'));
    await findByText('ซิงก์เรียบร้อย');
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('sync now shows the sync error', async () => {
    sync.mockImplementationOnce(async () => { syncError.value = 'unauthorized'; });
    const { getByText, findByText } = at('connect');
    fireEvent.click(getByText('ซิงก์ตอนนี้'));
    await findByText(/ซิงก์ไม่สำเร็จ \(unauthorized\)/);
  });

  it('theme picker: radios, selecting applies dataset + storage + theme-color', () => {
    document.head.innerHTML = '<meta name="theme-color" content="#F5EEDF">';
    delete document.documentElement.dataset.theme;
    const { getByRole, getByLabelText } = at('theme');
    const group = getByRole('radiogroup', { name: 'ธีม' });
    expect(group.querySelectorAll('input[type="radio"]')).toHaveLength(6);
    expect((getByLabelText('ป่าและทุ่งข้าวสาลี') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(getByLabelText('กลางคืน'));
    expect(document.documentElement.dataset.theme).toBe('night');
    expect(localStorage.getItem('fin.theme')).toBe('night');
    expect((document.querySelector('meta[name="theme-color"]') as HTMLMetaElement).content).toBe('#1F2326');
    expect((getByLabelText('กลางคืน') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(getByLabelText('สีตามสัตว์ (เปลี่ยนตามหน้า)'));
    expect(document.documentElement.dataset.theme).toBe('animals');
    expect(localStorage.getItem('fin.theme')).toBe('animals');
  });

  it('saves deduction caps in satang; empty removes the cap', async () => {
    const c = at('caps');
    type(c.getByLabelText('เพดานRMF (บาท)'), '100,000');
    type(c.getByLabelText('เพดานประกันชีวิต (บาท)'), '100000.50');
    fireEvent.click(c.getByText('บันทึกเพดานลดหย่อน'));
    await waitFor(() => expect(state.value!.settings.deductionCaps).toEqual({ rmf: 10000000, life_insurance: 10000050 }));
    await c.findByText('บันทึกแล้ว');
    act(() => navigate('#/settings/caps'));
    expect((c.getByLabelText('เพดานRMF (บาท)') as HTMLInputElement).value).toBe('100000');
    type(c.getByLabelText('เพดานRMF (บาท)'), '');
    fireEvent.click(c.getByText('บันทึกเพดานลดหย่อน'));
    await waitFor(() => expect(state.value!.settings.deductionCaps).toEqual({ life_insurance: 10000050 }));
  });

  it('rejects a bad cap without saving', async () => {
    const c = at('caps');
    type(c.getByLabelText('เพดานRMF (บาท)'), 'abc');
    fireEvent.click(c.getByText('บันทึกเพดานลดหย่อน'));
    expect(c.getByText('เพดานต้องเป็นตัวเลขบาท เช่น 100000 หรือเว้นว่าง')).toBeTruthy();
    expect(state.value!.settings.deductionCaps).toBeUndefined();
  });

  it('C1: deductionCaps arriving as JSON text renders empty cap fields without crashing', () => {
    state.value = { ...baseState(), settings: { ...baseState().settings, deductionCaps: '{"rmf":1000000}' as any } };
    const c = at('caps');
    expect((c.getByLabelText('เพดานRMF (บาท)') as HTMLInputElement).value).toBe('');
  });
});
