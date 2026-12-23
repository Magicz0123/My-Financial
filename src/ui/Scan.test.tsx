import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import * as ocr from '../data/ocr';
import * as store from '../data/store';
import { state, discardLocal } from '../data/store';
import { parseSlip } from '../core/slip';
import type { AppState, Tx } from '../core/types';
import { navigate, route } from './router';
import { applyTheme } from './theme';

vi.mock('../data/store', async (orig) => { const a: any = await orig(); return { ...a, saveTx: vi.fn(a.saveTx), loadLocal: vi.fn(async () => {}), sync: vi.fn(async () => {}), startAutoSync: vi.fn(() => () => {}) }; });
vi.mock('../data/ocr', () => ({ openReader: vi.fn() }));
const openReader = ocr.openReader as unknown as ReturnType<typeof vi.fn>;
const saveTx = store.saveTx as unknown as ReturnType<typeof vi.fn>;
const close = vi.fn(async () => {});
/** ชื่อไฟล์ → ข้อความที่ OCR อ่านได้ */
const TEXT: Record<string, string[]> = {
  a: ['22 ธ.ค. 2569 - 08:15', 'รหัสอ้างอิง: 202612221Abcde2fG3HiJkLmN', 'ไปยัง Corner Shop', 'จำนวนเงิน 59.00'],
  b: ['หมายเลขการทำรายการ 50012345678901', '฿ 640.00'],
  c: ['23 ธ.ค. 2569 - 10:00', 'รหัสอ้างอิง: 202612239Abcde2fG3HiJkLmN', 'ไปยัง Corner Shop', 'จำนวนเงิน 80.00'],
  bill: ['20/12/69', 'รวม 187.00', 'ยอดสุทธิ 180.00'],
  none: ['...'],
};
const file = (n: string) => new File(['x'], `${n}.jpg`, { type: 'image/jpeg' });
const st = (txs: Tx[] = [], budgets?: Record<string, number>): AppState => ({
  settings: { startDate: '2026-12-01', weeklyCeiling: 400000, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e', categoryBudgets: budgets },
  overrides: {}, txs, friends: [], bills: [], pending: [],
  wallets: [{ id: 'w1', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 0 }, { id: 'w2', name: 'เงินสด', type: 'cash', role: 'normal', openingBalance: 0 }, { id: 'w-s', name: 'ออม', type: 'bank', role: 'savings', openingBalance: 0 }],
  categories: [{ id: 'food', name: 'อาหาร', emoji: '🍜', color: '#000', kind: 'expense' }, { id: 'ride', name: 'เดินทาง', emoji: '🚌', color: '#000', kind: 'expense' }],
});
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
type View = ReturnType<typeof render>;
const title = (c: View) => c.container.querySelector('h1')!.textContent;
const text = (c: View) => c.container.querySelector('main')!.textContent!;
const cats = (c: View) => c.queryAllByTestId('cat') as HTMLButtonElement[];
const tapCat = (c: View, name: string) => fireEvent.click(cats(c).find((b) => b.textContent!.includes(name))!);
/** เลือกรูปจากหน้าจดรายการ แล้วรอจนอ่านครบ */
async function scan(...names: string[]): Promise<View> {
  navigate('#/add');
  const c = render(<App />);
  fireEvent.change(c.getByLabelText(/อ่านจากรูป/), { target: { files: names.map(file) } });
  await waitFor(() => expect(route.value).toBe('#/scan'));
  await waitFor(() => expect(title(c)).toBe(`ใบที่ 1 จาก ${names.length}`));
  return c;
}

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-24T05:00:00Z'));
  const mem = new Map([['fin.apiUrl', 'https://example.test/exec'], ['fin.token', 't']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
  saveTx.mockClear(); close.mockClear(); openReader.mockReset();
  openReader.mockImplementation(async () => ({ close, read: async (f: File, today: string) => {
    if (f.name === 'broken.jpg') throw new Error('bad picture');
    const lines = TEXT[f.name.split('.')[0]].map((x) => ({ text: x, h: 20 }));
    return { ...parseSlip(lines, today), lines };
  } }));
  state.value = st();
});
afterEach(() => { cleanup(); applyTheme('wheat'); navigate('#/'); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Reading from pictures', () => {
  it('nothing is saved until a category is tapped; one tap saves and goes to the next picture', async () => {
    const c = await scan('a', 'c');
    expect(saveTx).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
    expect((c.getByLabelText('ยอดเงิน (บาท)') as HTMLInputElement).value).toBe('59');
    expect((c.getByLabelText('วันที่') as HTMLInputElement).value).toBe('2026-12-22');
    expect(text(c)).toContain('22 ธ.ค. 2569 เวลา 08:15 น.');
    type(c.getByLabelText('โน้ต (ไม่บังคับ)'), ' ขนม ');
    tapCat(c, 'อาหาร');
    await waitFor(() => expect(title(c)).toBe('ใบที่ 2 จาก 2'));
    expect(saveTx).toHaveBeenCalledTimes(1);
    const tx = saveTx.mock.calls[0][0];
    expect(tx).toMatchObject({ kind: 'expense', amount: 5900, date: '2026-12-22', categoryId: 'food', walletId: 'w1', note: 'ขนม' });
    expect(tx.id).toMatch(/^sl-202612221abcde2fg3h1jk1mn-/);
    expect((c.getByLabelText('โน้ต (ไม่บังคับ)') as HTMLInputElement).value).toBe('');
    expect(cats(c)[0].textContent).toContain('อาหาร'); // ร้านเดิม
    expect(text(c)).toContain('เคยจดร้านนี้เป็นหมวดนี้');
    tapCat(c, 'เดินทาง');
    await waitFor(() => expect(title(c)).toBe('จดเสร็จแล้ว'));
    expect(text(c)).toContain('บันทึก 2 จาก 2 ใบ');
    expect(text(c)).toContain('รายจ่าย ฿139');
  });
  it('a double tap saves once', async () => {
    const c = await scan('a');
    const b = cats(c)[0];
    fireEvent.click(b); fireEvent.click(b);
    await waitFor(() => expect(title(c)).toBe('จดเสร็จแล้ว'));
    expect(saveTx).toHaveBeenCalledTimes(1);
  });
  it('without a date the categories stay closed until one is chosen; a future date is refused', async () => {
    const c = await scan('b');
    expect(cats(c).every((b) => b.disabled)).toBe(true);
    expect(text(c)).toContain('อ่านวันที่ไม่ออก');
    type(c.getByLabelText('วันที่'), '2026-12-25');
    expect(cats(c).every((b) => b.disabled)).toBe(true);
    type(c.getByLabelText('วันที่'), '2026-12-20');
    expect(cats(c).some((b) => b.disabled)).toBe(false);
  });
  it('an unsure amount asks to be checked, and a corrected one is saved', async () => {
    const c = await scan('bill');
    expect(text(c)).toContain('ดูให้แน่ใจว่าเป็นยอดรวม');
    type(c.getByLabelText('ยอดเงิน (บาท)'), '180');
    expect(text(c)).not.toContain('ดูให้แน่ใจว่าเป็นยอดรวม');
    tapCat(c, 'อาหาร');
    await waitFor(() => expect(saveTx.mock.calls[0]?.[0]).toMatchObject({ amount: 18000, date: '2026-12-20' }));
  });
  it('a picture that cannot be read can still be typed in', async () => {
    const c = await scan('broken', 'none');
    expect(text(c)).toContain('อ่านรูปนี้ไม่ออก');
    type(c.getByLabelText('ยอดเงิน (บาท)'), '10');
    type(c.getByLabelText('วันที่'), '2026-12-24');
    tapCat(c, 'อาหาร');
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
  });
  it('warns about a slip that was recorded before, also within the same batch', async () => {
    const c = await scan('a', 'a');
    tapCat(c, 'อาหาร');
    await waitFor(() => expect(title(c)).toBe('ใบที่ 2 จาก 2'));
    expect(text(c)).toContain('ใบนี้เคยจดแล้ว');
    expect(cats(c)).toHaveLength(0);
    fireEvent.click(c.getByText('ข้ามใบนี้'));
    await waitFor(() => expect(text(c)).toContain('บันทึก 1 จาก 2 ใบ'));
    fireEvent.click(c.getByText('กลับไปจด'));
    fireEvent.click(c.getByText('ไม่ซ้ำ จดเลย'));
    tapCat(c, 'อาหาร');
    await waitFor(() => expect(text(c)).toContain('บันทึก 2 จาก 2 ใบ'));
    expect(saveTx.mock.calls[0][0].id).not.toBe(saveTx.mock.calls[1][0].id);
  });
  it('a record typed by hand with the same amount and day is only a maybe', async () => {
    state.value = st([{ id: 't', date: '2026-12-22', kind: 'expense', amount: 5900, categoryId: 'food', walletId: 'w1', createdAt: '' }]);
    expect(text(await scan('a'))).toContain('อาจจดไว้แล้ว');
  });
  it('moving money to an own wallet is a transfer, not spending', async () => {
    const c = await scan('a');
    fireEvent.click(c.getByText('ย้ายเงินตัวเอง'));
    fireEvent.click(c.getByRole('button', { name: 'ออม' }));
    await waitFor(() => expect(title(c)).toBe('จดเสร็จแล้ว'));
    expect(saveTx.mock.calls[0][0]).toMatchObject({ kind: 'transfer', walletId: 'w1', toWalletId: 'w-s', amount: 5900 });
    expect(saveTx.mock.calls[0][0].categoryId).toBeUndefined();
    expect(text(c)).toContain('รายจ่าย ฿0');
  });
  it('the wallet can be changed and stays for the next picture', async () => {
    const c = await scan('a', 'c');
    fireEvent.change(c.getByLabelText('จ่ายจากกระเป๋า'), { target: { value: 'w2' } });
    tapCat(c, 'อาหาร');
    await waitFor(() => expect(title(c)).toBe('ใบที่ 2 จาก 2'));
    expect((c.getByLabelText('จ่ายจากกระเป๋า') as HTMLSelectElement).value).toBe('w2');
    expect(saveTx.mock.calls[0][0].walletId).toBe('w2');
  });
  it('a bank slip does not start from the cash wallet, a paper receipt may', async () => {
    const cash = [{ id: 'old', date: '2026-12-20', kind: 'expense' as const, amount: 1, categoryId: 'food', walletId: 'w2', createdAt: '2026-12-20T01:00:00Z' }];
    state.value = st(cash);
    const c = await scan('a');
    expect((c.getByLabelText('จ่ายจากกระเป๋า') as HTMLSelectElement).value).toBe('w1');
    cleanup();
    state.value = st(cash);
    expect(((await scan('bill')).getByLabelText('จ่ายจากกระเป๋า') as HTMLSelectElement).value).toBe('w2');
  });
  it('a slip from before the start date says what it changes', async () => {
    const c = await scan('a');
    expect(text(c)).not.toContain('ก่อนวันเริ่มใช้');
    type(c.getByLabelText('วันที่'), '2026-11-30');
    expect(text(c)).toContain('ก่อนวันเริ่มใช้');
  });
  it('shows the category budget of this week', async () => {
    state.value = st([], { food: 5000 });
    expect(cats(await scan('a')).find((b) => b.textContent!.includes('อาหาร'))!.textContent).toContain('จะเกิน ฿9');
  });
  it('stays on the picture and keeps the answers when saving fails', async () => {
    const c = await scan('a');
    saveTx.mockRejectedValueOnce(new Error('x'));
    type(c.getByLabelText('ยอดเงิน (บาท)'), '61');
    tapCat(c, 'อาหาร');
    expect(await c.findByText('บันทึกไม่สำเร็จ ลองอีกครั้งได้เลย')).toBeTruthy();
    expect((c.getByLabelText('ยอดเงิน (บาท)') as HTMLInputElement).value).toBe('61');
  });
});

describe('Around it', () => {
  it('says so when the reader cannot start, and can try again', async () => {
    openReader.mockRejectedValueOnce(new Error('offline'));
    navigate('#/add');
    const c = render(<App />);
    fireEvent.change(c.getByLabelText(/อ่านจากรูป/), { target: { files: [file('a')] } });
    fireEvent.click(await c.findByText('ลองอีกครั้ง'));
    await waitFor(() => expect(title(c)).toBe('ใบที่ 1 จาก 1'));
  });
  it('leaving while it reads stops the work and lets the pictures go', async () => {
    let go: (() => void) | undefined;
    openReader.mockImplementationOnce(async () => ({ close, read: () => new Promise((_r, no) => { go = () => no(new Error('late')); }) }));
    navigate('#/add');
    const c = render(<App />);
    fireEvent.change(c.getByLabelText(/อ่านจากรูป/), { target: { files: [file('a'), file('c')] } });
    await waitFor(() => expect(text(c)).toContain('รูปที่ 1 จาก 2'));
    await waitFor(() => expect(go).toBeTruthy());
    act(() => navigate('#/'));
    await act(async () => { go!(); });
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(saveTx).not.toHaveBeenCalled();
  });
  it('opened directly, the page offers to pick pictures', () => {
    navigate('#/scan');
    expect(render(<App />).getByLabelText(/อ่านจากรูป/)).toBeTruthy();
  });
  it('is not offered while editing a record', () => {
    state.value = st([{ id: 't', date: '2026-12-22', kind: 'expense', amount: 5900, categoryId: 'food', walletId: 'w1', createdAt: '' }]);
    navigate('#/add?edit=t');
    expect(render(<App />).queryByLabelText(/อ่านจากรูป/)).toBeNull();
  });
  it('is beaver-coloured with no bottom bar while checking', async () => {
    navigate('#/scan'); applyTheme('animals');
    const { container } = render(<App />);
    expect(document.documentElement.dataset.animal).toBe('beaver');
    expect(container.querySelector('.tabs')).toBeNull();
  });
});
