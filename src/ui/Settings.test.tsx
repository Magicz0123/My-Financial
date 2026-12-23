import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Settings } from './Settings';
import * as store from '../data/store';
import { state, syncError, discardLocal } from '../data/store';
import { weekRows } from '../core/week';
import { monthRows } from '../core/month';
import type { AppState } from '../core/types';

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

beforeEach(async () => {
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
  it('saves weekly ceiling and expected salary in satang', async () => {
    const view = render(<Settings />);
    const { getByLabelText, getByText } = view;
    expect((getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)') as HTMLInputElement).value).toBe('1412');
    type(getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)'), '1,500.50');
    type(getByLabelText('เงินเดือนที่คาดว่าจะได้ (บาท)'), '31000');
    fireEvent.click(getByText('บันทึกงบ'));
    await idle(view);
    await waitFor(() => expect(state.value!.settings.weeklyCeiling).toBe(150050));
    expect(state.value!.settings.expectedSalary).toBe(3100000);
  });

  it('changes startDate (future allowed) and warns that earlier entries stop counting', async () => {
    const view = render(<Settings />);
    const { getByLabelText, getByText } = view;
    const start = getByLabelText('วันเริ่มนับงบ') as HTMLInputElement;
    expect(start.value).toBe('2026-12-01');
    expect(getByText(/รายการที่จดไว้ก่อนวันใหม่จะไม่นับในงบ/)).toBeTruthy();
    type(start, '2027-01-01');
    fireEvent.click(getByText('บันทึกวันเริ่ม'));
    await idle(view);
    await waitFor(() => expect(state.value!.settings.startDate).toBe('2027-01-01'));
  });

  it('rejects an invalid startDate', async () => {
    const { getByLabelText, getByText, findByText } = render(<Settings />);
    type(getByLabelText('วันเริ่มนับงบ'), '');
    fireEvent.click(getByText('บันทึกวันเริ่ม'));
    await findByText('เลือกวันเริ่มนับงบให้ถูกต้อง');
    expect(state.value!.settings.startDate).toBe('2026-12-01');
  });

  it('round override changes only current week', async () => {
    const view = render(<Settings />);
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
    const { getByLabelText, getByText } = render(<Settings />);
    type(getByLabelText('ฐานเดือนนี้ (บาท)'), '25000');
    fireEvent.click(getByText('ใช้เฉพาะรอบนี้', { selector: '[data-testid="apply-month"]' }));
    await waitFor(() => expect(state.value!.overrides['M:2026-12']).toBe(2500000));
    expect(state.value!.settings.expectedSalary).toBe(3000000);
    const rows = monthRows(state.value!, '2027-01');
    expect(rows[0].remaining).toBe(2500000 - 375000);
    expect(rows[1].remaining).toBe(3000000 - 450000);
  });

  it('rejects a non-numeric override', async () => {
    const { getByLabelText, getByText, findByText } = render(<Settings />);
    type(getByLabelText('ฐานสัปดาห์นี้ (บาท)'), 'abc');
    fireEvent.click(getByText('ใช้เฉพาะรอบนี้', { selector: '[data-testid="apply-week"]' }));
    await findByText('ยอดต้องเป็นตัวเลข (ใส่ 0 ได้)');
    expect(state.value!.overrides).toEqual({});
  });

  it('writes URL and token to the keys getConfig reads, without discarding data', async () => {
    state.value = { ...baseState(), friends: [{ id: 'f1', name: 'น้ำ', remindAfterDays: 3, remindEveryDays: 3 }] };
    const { getByLabelText, getByText } = render(<Settings />);
    type(getByLabelText('ที่อยู่ API (URL)'), ' https://example.test/exec ');
    type(getByLabelText('โทเคน'), ' tok-123 ');
    fireEvent.click(getByText('บันทึกการเชื่อมต่อ'));
    await waitFor(() => expect(localStorage.getItem('fin.apiUrl')).toBe('https://example.test/exec'));
    expect(localStorage.getItem('fin.token')).toBe('tok-123');
    expect(state.value!.friends).toHaveLength(1);
  });

  it('rejects a non-https URL and empty token', async () => {
    const { getByLabelText, getByText, findByText } = render(<Settings />);
    type(getByLabelText('ที่อยู่ API (URL)'), 'http://x');
    type(getByLabelText('โทเคน'), 'a');
    fireEvent.click(getByText('บันทึกการเชื่อมต่อ'));
    await findByText('กรอกที่อยู่ API ที่ขึ้นต้นด้วย https://');
    expect(localStorage.getItem('fin.apiUrl')).toBeNull();
  });

  it('sync now calls sync() and reports success', async () => {
    const { getByText, findByText } = render(<Settings />);
    fireEvent.click(getByText('ซิงก์ตอนนี้'));
    await findByText('ซิงก์เรียบร้อย');
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('sync now shows the sync error', async () => {
    sync.mockImplementationOnce(async () => { syncError.value = 'unauthorized'; });
    const { getByText, findByText } = render(<Settings />);
    fireEvent.click(getByText('ซิงก์ตอนนี้'));
    await findByText(/ซิงก์ไม่สำเร็จ \(unauthorized\)/);
  });

  it('theme picker: radios, selecting applies dataset + storage + theme-color', () => {
    document.head.innerHTML = '<meta name="theme-color" content="#F5EEDF">';
    delete document.documentElement.dataset.theme;
    const { getByRole, getByLabelText } = render(<Settings />);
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
    const c = render(<Settings />);
    type(c.getByLabelText('เพดานRMF (บาท)'), '100,000');
    type(c.getByLabelText('เพดานประกันชีวิต (บาท)'), '100000.50');
    fireEvent.click(c.getByText('บันทึกเพดานลดหย่อน'));
    await waitFor(() => expect(state.value!.settings.deductionCaps).toEqual({ rmf: 10000000, life_insurance: 10000050 }));
    await idle(c);
    type(c.getByLabelText('เพดานRMF (บาท)'), '');
    fireEvent.click(c.getByText('บันทึกเพดานลดหย่อน'));
    await waitFor(() => expect(state.value!.settings.deductionCaps).toEqual({ life_insurance: 10000050 }));
  });

  it('rejects a bad cap without saving', async () => {
    const c = render(<Settings />);
    type(c.getByLabelText('เพดานRMF (บาท)'), 'abc');
    fireEvent.click(c.getByText('บันทึกเพดานลดหย่อน'));
    expect(c.getByText('เพดานต้องเป็นตัวเลขบาท เช่น 100000 หรือเว้นว่าง')).toBeTruthy();
    expect(state.value!.settings.deductionCaps).toBeUndefined();
  });

  it('C1: deductionCaps arriving as JSON text renders empty cap fields without crashing', () => {
    state.value = { ...baseState(), settings: { ...baseState().settings, deductionCaps: '{"rmf":1000000}' as any } };
    const c = render(<Settings />);
    expect((c.getByLabelText('เพดานRMF (บาท)') as HTMLInputElement).value).toBe('');
  });
});
