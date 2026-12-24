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
  bill: ['20/12/69', 'รวม 187.00', 'ยอดชำระ 180.00'],
  none: ['...'],
  off: ['20/12/69 12:40', 'น้ำดื่ม 12.00', 'สบู่ 45.00', 'ยอดรวม 57.00', 'ส่วนลด 7.00', 'ยอดสุทธิ 50.00'],
  pay: ['20 ธ.ค. 2569 - 12:41', 'รหัสอ้างอิง: 202612201Abcde2fG3HiJkLmN', 'จำนวนเงิน 100.00'],
  odd: ['20/12/69 12:40', 'กขคงจฉ 45.00', 'สบู่ 20.00', 'ยอดรวม 65.00'],
  shop: ['20/12/69 12:40', 'น้ำดื่ม 14.00', 'ข้าวกล่อง 45.00', 'สบู่ก้อน 41.00', 'รวม 100.00', 'เงินสด 100.00'],
};
const file = (n: string) => new File(['x'], `${n}.jpg`, { type: 'image/jpeg' });
const st = (txs: Tx[] = [], budgets?: Record<string, number>): AppState => ({
  settings: { startDate: '2026-12-01', weeklyCeiling: 400000, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e', categoryBudgets: budgets },
  overrides: {}, txs, friends: [{ id: 'f1', name: 'แนน', remindAfterDays: 3, remindEveryDays: 3 }], bills: [], pending: [],
  wallets: [{ id: 'w1', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 0 }, { id: 'w2', name: 'เงินสด', type: 'cash', role: 'normal', openingBalance: 0 }, { id: 'w-s', name: 'ออม', type: 'bank', role: 'savings', openingBalance: 0 }],
  categories: [{ id: 'food', name: 'อาหาร', emoji: '🍜', color: '#000', kind: 'expense' }, { id: 'ride', name: 'เดินทาง', emoji: '🚌', color: '#000', kind: 'expense' }],
});
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
type View = ReturnType<typeof render>;
const title = (c: View) => c.container.querySelector('h1')!.textContent;
const text = (c: View) => c.container.querySelector('main')!.textContent!;
const cats = (c: View) => c.queryAllByTestId('cat') as HTMLButtonElement[];
const save = (c: View) => c.getByTestId('parts-save') as HTMLButtonElement;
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

describe('One receipt, several categories', () => {
  it('tick the lines that belong together, tap a category, and the rest goes to the next one', async () => {
    const c = await scan('shop');
    fireEvent.click(c.getByText('แยกหมวด'));
    expect(save(c).disabled).toBe(true);
    fireEvent.click(c.getByLabelText(/^น้ำดื่ม/)); fireEvent.click(c.getByLabelText(/^ข้าวกล่อง/));
    expect((c.getByLabelText('ยอดของส่วนนี้ (บาท)') as HTMLInputElement).value).toBe('59');
    tapCat(c, 'อาหาร');
    expect(saveTx).not.toHaveBeenCalled();
    expect(text(c)).toContain('เหลืออีก ฿41');
    expect(c.queryByLabelText(/ข้าวกล่อง/)).toBeNull();
    tapCat(c, 'เดินทาง'); // ไม่ได้ติ๊กอะไร = ส่วนที่เหลือทั้งหมด
    expect(save(c).textContent).toBe('บันทึก 2 หมวด');
    fireEvent.click(save(c));
    await waitFor(() => expect(title(c)).toBe('จดเสร็จแล้ว'));
    expect(saveTx.mock.calls.map(([x]) => [x.kind, x.categoryId, x.amount, x.date, x.walletId])).toEqual([['expense', 'food', 5900, '2026-12-20', 'w1'], ['expense', 'ride', 4100, '2026-12-20', 'w1']]);
    expect(new Set(saveTx.mock.calls.map(([x]) => x.id)).size).toBe(2);
    expect(text(c)).toContain('อาหาร, เดินทาง');
    expect(text(c)).toContain('รายจ่าย ฿100');
  });
  it('ticking everything that is left takes the rest of the total, so a discount needs no sums', async () => {
    const c = await scan('off');
    fireEvent.click(c.getByText('แยกหมวด'));
    fireEvent.click(c.getByLabelText(/^น้ำดื่ม/)); tapCat(c, 'อาหาร');
    fireEvent.click(c.getByLabelText(/^สบู่/)); tapCat(c, 'เดินทาง');
    fireEvent.click(save(c));
    await waitFor(() => expect(saveTx.mock.calls.map(([x]) => x.amount)).toEqual([1200, 3800]));
  });
  it('a typed part, the same category twice, and taking a part out again', async () => {
    const c = await scan('shop');
    fireEvent.click(c.getByText('แยกหมวด'));
    const part = () => c.getByLabelText('ยอดของส่วนนี้ (บาท)');
    type(part(), '120');
    expect(cats(c).every((b) => b.disabled)).toBe(true); // เกินยอดรวม
    type(part(), '10'); tapCat(c, 'อาหาร');
    type(part(), '20'); tapCat(c, 'อาหาร');
    expect(text(c)).toContain('เหลืออีก ฿70');
    fireEvent.click(c.getByLabelText('เอา อาหาร ออก'));
    expect(text(c)).toContain('เหลืออีก ฿100');
  });
  it('the same receipt again is recognised although no part has its total', async () => {
    const c = await scan('shop', 'shop');
    fireEvent.click(c.getByText('แยกหมวด'));
    type(c.getByLabelText('ยอดของส่วนนี้ (บาท)'), '10'); tapCat(c, 'อาหาร'); tapCat(c, 'เดินทาง');
    fireEvent.click(save(c));
    await waitFor(() => expect(title(c)).toBe('ใบที่ 2 จาก 2'));
    expect(text(c)).toContain('ใบนี้เคยจดแล้ว');
  });
  it('the bank slip of a receipt that was split names the total of the receipt', async () => {
    const c = await scan('shop', 'pay');
    fireEvent.click(c.getByText('แยกหมวด'));
    type(c.getByLabelText('ยอดของส่วนนี้ (บาท)'), '10'); tapCat(c, 'อาหาร'); tapCat(c, 'เดินทาง');
    fireEvent.click(save(c));
    await waitFor(() => expect(title(c)).toBe('ใบที่ 2 จาก 2'));
    expect(text(c)).toContain('มีใบเสร็จยอดรวม ฿100 วันที่ 20 ธ.ค. 2569 ที่แยกหมวดไว้แล้ว');
  });
  it('when the second part fails nothing stays behind, and trying again does not double it', async () => {
    const c = await scan('shop');
    fireEvent.click(c.getByText('แยกหมวด'));
    type(c.getByLabelText('ยอดของส่วนนี้ (บาท)'), '10'); tapCat(c, 'อาหาร'); tapCat(c, 'เดินทาง');
    const real = saveTx.getMockImplementation()!;
    saveTx.mockImplementationOnce(real).mockRejectedValueOnce(new Error('x'));
    fireEvent.click(save(c));
    expect(await c.findByText('บันทึกไม่สำเร็จ ลองอีกครั้งได้เลย')).toBeTruthy();
    expect(state.value!.txs.filter((x) => !x.deleted)).toHaveLength(0);
    fireEvent.click(save(c));
    await waitFor(() => expect(title(c)).toBe('จดเสร็จแล้ว'));
    expect(state.value!.txs.filter((x) => !x.deleted).map((x) => x.amount).sort()).toEqual([1000, 9000]);
  });
});

describe('Names of the things bought', () => {
  it('a corrected name is remembered for the next receipt', async () => {
    const c = await scan('odd');
    fireEvent.click(c.getByText('แยกหมวด'));
    fireEvent.click(c.getByLabelText('แก้ชื่อ กขคงจฉ'));
    const box = c.getByLabelText('ชื่อรายการ');
    type(box, 'ปลั๊กพ่วง'); fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(c.getByLabelText(/ปลั๊กพ่วง ฿/)).toBeTruthy());
    cleanup();
    const d = await scan('odd');
    fireEvent.click(d.getByText('แยกหมวด'));
    expect(text(d)).toContain('ปลั๊กพ่วง');
    expect(text(d)).not.toContain('กขคงจฉ');
  });
});

describe('Categories of items are remembered', () => {
  const know = (...pairs: [string, string][]) => localStorage.setItem('fin.itemCats', JSON.stringify(pairs));
  const item = (c: View, name: string) => c.getByRole('button', { name: new RegExp(`^${name}`) });
  const choose = (c: View, name: string) => fireEvent.click(Array.from<HTMLElement>(c.getByRole('dialog').querySelectorAll('button')).find((b) => b.textContent!.includes(name))!);
  it('splitting by hand once teaches it; the next receipt is grouped and saved with one tap', async () => {
    const c = await scan('shop');
    fireEvent.click(c.getByText('แยกหมวด'));
    fireEvent.click(c.getByLabelText(/^น้ำดื่ม/)); fireEvent.click(c.getByLabelText(/^ข้าวกล่อง/)); tapCat(c, 'อาหาร');
    fireEvent.click(c.getByLabelText(/^สบู่ก้อน/)); tapCat(c, 'เดินทาง');
    fireEvent.click(save(c));
    await waitFor(() => expect(text(c)).toContain('จำหมวดเพิ่มแล้ว 3 อย่าง'));
    cleanup(); saveTx.mockClear(); state.value = st();
    const d = await scan('shop');
    expect(save(d).textContent).toBe('บันทึก 2 หมวด');
    expect(saveTx).not.toHaveBeenCalled();
    fireEvent.click(save(d));
    await waitFor(() => expect(saveTx.mock.calls.map(([x]) => [x.categoryId, x.amount])).toEqual([['food', 5900], ['ride', 4100]]));
    await waitFor(() => expect(title(d)).toBe('จดเสร็จแล้ว'));
    expect(text(d)).not.toContain('จำหมวดเพิ่มแล้ว');
  });
  it('an unknown item has to be placed first and is remembered after saving, not before', async () => {
    know(['น้ำดื่ม', 'food'], ['ข้าวกล่อง', 'food']);
    const c = await scan('shop');
    expect(text(c)).toContain('ยังไม่รู้หมวด');
    expect(save(c).disabled).toBe(true);
    fireEvent.click(item(c, 'สบู่ก้อน')); choose(c, 'เดินทาง');
    expect(c.queryByRole('dialog')).toBeNull();
    expect(localStorage.getItem('fin.itemCats')).not.toContain('สบู่ก้อน');
    fireEvent.click(save(c));
    await waitFor(() => expect(localStorage.getItem('fin.itemCats')).toContain('สบู่ก้อน'));
  });
  it('a known item can be moved, and the latest choice is remembered', async () => {
    know(['น้ำดื่ม', 'food'], ['ข้าวกล่อง', 'food'], ['สบู่ก้อน', 'food']);
    const c = await scan('shop');
    fireEvent.click(item(c, 'น้ำดื่ม')); choose(c, 'เดินทาง');
    expect(text(c)).toContain('จะจำไว้สำหรับครั้งหน้า');
    fireEvent.click(save(c));
    await waitFor(() => expect(saveTx.mock.calls.map(([x]) => [x.categoryId, x.amount])).toEqual([['ride', 1400], ['food', 8600]]));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('fin.itemCats')!)).toContainEqual(['น้ำดื่ม', 'ride']));
  });
  it('a discount is shared, and said so', async () => {
    know(['น้ำดื่ม', 'food'], ['สบู่', 'ride']);
    const c = await scan('off');
    expect(text(c)).toContain('ส่วนลด ฿7');
    fireEvent.click(save(c));
    await waitFor(() => expect(saveTx.mock.calls.reduce((a, [x]) => a + x.amount, 0)).toBe(5000));
  });
  it('a total larger than the items asks where the rest goes, and does not remember that', async () => {
    know(['น้ำดื่ม', 'food'], ['ข้าวกล่อง', 'food'], ['สบู่ก้อน', 'food']);
    const c = await scan('shop');
    type(c.getByLabelText('ยอดเงิน (บาท)'), '110');
    fireEvent.click(item(c, 'ส่วนที่อ่านไม่ออก')); choose(c, 'เดินทาง');
    fireEvent.click(save(c));
    await waitFor(() => expect(saveTx.mock.calls.map(([x]) => [x.categoryId, x.amount])).toEqual([['food', 10000], ['ride', 1000]]));
    expect(JSON.parse(localStorage.getItem('fin.itemCats')!)).toHaveLength(3);
  });
  it('a category that is gone is not used', async () => {
    know(['น้ำดื่ม', 'gone']);
    const c = await scan('shop');
    expect(c.getByText('รายจ่าย').getAttribute('aria-pressed')).toBe('true');
  });
  it('friends share every group; grouping by hand is still there', async () => {
    know(['น้ำดื่ม', 'food'], ['ข้าวกล่อง', 'food'], ['สบู่ก้อน', 'ride']);
    const c = await scan('shop');
    fireEvent.click(c.getByText('หารกับเพื่อน'));
    fireEvent.click(c.getByRole('checkbox', { name: 'แนน' }));
    expect(text(c)).toContain('หารทุกหมวดในใบนี้');
    fireEvent.click(c.getByText('จัดกลุ่มเอง'));
    expect(c.getByLabelText('ยอดของส่วนนี้ (บาท)')).toBeTruthy();
    fireEvent.click(c.getByText('ให้แอพจัดให้'));
    fireEvent.click(save(c));
    await waitFor(() => expect(saveTx.mock.calls.map(([x]) => x.splits)).toEqual([[{ friendId: 'f1', amount: 2950 }], [{ friendId: 'f1', amount: 2050 }]]));
  });
  it('a name can be corrected while placing it, and a remembered item can be forgotten', async () => {
    know(['สบู่', 'food'], ['ปลั๊กพ่วง', 'ride']);
    const c = await scan('odd');
    fireEvent.click(item(c, 'กขคงจฉ'));
    const box = c.getByLabelText('ชื่อรายการ');
    type(box, 'ปลั๊กพ่วง'); fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(save(c).textContent).toBe('บันทึก 2 หมวด')); // ชื่อที่แก้แล้วเคยจำไว้
    fireEvent.click(c.getByText('ดูสิ่งที่จำไว้'));
    fireEvent.click(c.getByLabelText('ลืม สบู่'));
    fireEvent.click(c.getByLabelText('กลับ'));
    expect(text(c)).toContain('ยังไม่รู้หมวด');
    expect((c.getByLabelText('ยอดเงิน (บาท)') as HTMLInputElement).value).toBe('65');
  });
});

describe('Friends and savings', () => {
  it('shares only the parts chosen while a friend is ticked', async () => {
    const c = await scan('shop');
    fireEvent.click(c.getByText('แยกหมวด'));
    fireEvent.click(c.getByText('หารกับเพื่อน'));
    fireEvent.click(c.getByRole('checkbox', { name: 'แนน' }));
    type(c.getByLabelText('ยอดของส่วนนี้ (บาท)'), '40'); tapCat(c, 'อาหาร');
    expect(text(c)).toContain('หารกับ แนน');
    fireEvent.click(c.getByRole('checkbox', { name: 'แนน' }));
    tapCat(c, 'เดินทาง');
    fireEvent.click(save(c));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(2));
    const [a, b] = saveTx.mock.calls.map(([x]) => x);
    expect(a).toMatchObject({ amount: 4000, splits: [{ friendId: 'f1', amount: 2000 }] });
    expect(b.splits).toBeUndefined();
    await waitFor(() => expect(text(c)).toContain(`รายจ่าย ฿${(b.amount + 2000) / 100}`));
  });
  it('splits the slip equally with friends', async () => {
    const c = await scan('c');
    fireEvent.click(c.getByText('หารกับเพื่อน'));
    fireEvent.click(c.getByRole('checkbox', { name: 'แนน' }));
    expect(text(c)).toContain('เราจ่ายเอง฿40');
    tapCat(c, 'อาหาร');
    await waitFor(() => expect(saveTx.mock.calls[0]?.[0]).toMatchObject({ kind: 'expense', amount: 8000, splits: [{ friendId: 'f1', amount: 4000 }] }));
    await waitFor(() => expect(text(c)).toContain('รายจ่าย ฿40'));
  });
  it('paying from a savings wallet is recorded as such, outside the weekly budget', async () => {
    state.value = st([], { food: 5000 });
    const c = await scan('a');
    fireEvent.change(c.getByLabelText('จ่ายจากกระเป๋า'), { target: { value: 'w-s' } });
    expect(c.queryByText('หารกับเพื่อน')).toBeNull();
    expect(text(c)).not.toContain('จะเกิน');
    tapCat(c, 'อาหาร');
    await waitFor(() => expect(saveTx.mock.calls[0]?.[0]).toMatchObject({ kind: 'savings_spend', walletId: 'w-s', amount: 5900 }));
  });
});

describe('Around it', () => {
  it('shows how much of the reader has arrived', async () => {
    let tell!: (n: number) => void, ready!: () => void;
    openReader.mockImplementationOnce((o: any) => new Promise((ok) => { tell = (n) => o.onProgress(n, 8e6); ready = () => ok({ close, read: async () => ({ ...parseSlip([], '2026-12-24'), lines: [] }) }); }));
    navigate('#/add');
    const c = render(<App />);
    fireEvent.change(c.getByLabelText(/อ่านจากรูป/), { target: { files: [file('a')] } });
    await waitFor(() => expect(openReader).toHaveBeenCalled());
    act(() => tell(3.2e6));
    expect(text(c)).toContain('โหลดตัวอ่าน 3.2 จาก 8.0 MB');
    await act(async () => { ready(); });
    await waitFor(() => expect(title(c)).toBe('ใบที่ 1 จาก 1'));
  });
  it('leaving while the reader downloads stops the download', async () => {
    let signal!: AbortSignal;
    openReader.mockImplementationOnce((o: any) => { signal = o.signal; return new Promise(() => {}); });
    navigate('#/add');
    const c = render(<App />);
    fireEvent.change(c.getByLabelText(/อ่านจากรูป/), { target: { files: [file('a')] } });
    await waitFor(() => expect(signal).toBeTruthy());
    act(() => navigate('#/'));
    expect(signal.aborted).toBe(true);
  });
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
