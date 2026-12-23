import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { Budget } from './Budget';
import * as store from '../data/store';
import { state, discardLocal } from '../data/store';
import type { AppState, Tx } from '../core/types';
import { navigate, route } from './router';
import { applyTheme } from './theme';

vi.mock('../data/store', async (orig) => { const a: any = await orig(); return { ...a, saveSetting: vi.fn(a.saveSetting), loadLocal: vi.fn(async () => {}), sync: vi.fn(async () => {}), startAutoSync: vi.fn(() => () => {}) }; });
const saveSetting = store.saveSetting as unknown as ReturnType<typeof vi.fn>;
const tx = (id: string, categoryId: string, amount: number, over: Partial<Tx> = {}): Tx => ({ id, categoryId, amount, date: '2026-12-21', kind: 'expense', createdAt: '', ...over });
const cat = (id: string, name: string) => ({ id, name, emoji: '🍜', color: '#21754c', kind: 'expense' as const });
const st = (budgets: unknown, txs: Tx[] = []): AppState => ({
  settings: { startDate: '2026-12-06', weeklyCeiling: 400000, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e', categoryBudgets: budgets as never },
  overrides: {}, txs, friends: [], bills: [], pending: [], wallets: [{ id: 'w1', name: 'เงินสด', type: 'cash', role: 'normal', openingBalance: 0 }],
  categories: [cat('food', 'อาหาร'), cat('ride', 'เดินทาง'), cat('fun', 'บันเทิง')],
});
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
const at = (p: string) => { navigate(p); return render(<Budget />); };

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-24T05:00:00Z'));
  const mem = new Map([['fin.apiUrl', 'https://example.test/exec'], ['fin.token', 't']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  saveSetting.mockClear();
});
afterEach(() => { cleanup(); applyTheme('wheat'); navigate('#/'); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Budget page', () => {
  it('shows what is left of the week and of each category, with near and over limits in words', () => {
    state.value = st({ food: 100000, ride: 50000, fun: 20000 }, [tx('a', 'food', 30000), tx('b', 'ride', 45000), tx('c', 'fun', 26000)]);
    const { container, getByTestId } = at('#/budget');
    expect(getByTestId('bg-left').textContent).toBe('฿2,390');
    const rows = [...container.querySelectorAll('.cat-row')].map((r) => [r.getAttribute('href'), r.querySelector('b')!.textContent, r.querySelector('.bar')!.className]);
    expect(rows).toEqual([['#/budget/cat/food', 'เหลือ ฿700', 'bar '], ['#/budget/cat/ride', 'เหลือ ฿50', 'bar near'], ['#/budget/cat/fun', 'เกินไป ฿60', 'bar over']]);
  });
  it('without budgets: explains and offers to start', () => {
    state.value = st(undefined, [tx('a', 'food', 30000)]);
    const { container } = at('#/budget');
    expect(container.querySelectorAll('.cat-row')).toHaveLength(0);
    expect(container.querySelector('a.btn')!.getAttribute('href')).toBe('#/budget/split');
    expect(container.textContent).toContain('ไม่ได้ตั้งงบ: อาหาร ฿300');
  });
  it('category page: left, a day, last week, and this week records with their notes', () => {
    state.value = st({ food: 100000 }, [tx('a', 'food', 40000, { note: 'กับพี่แนน' }), tx('z', 'food', 12300, { date: '2026-12-15' })]);
    const { container } = at('#/budget/cat/food');
    const text = container.textContent!;
    for (const x of ['฿600', 'เฉลี่ยวันละ ฿200', '฿123', 'กับพี่แนน']) expect(text).toContain(x);
    expect(container.querySelectorAll('.rows .row')).toHaveLength(1);
  });
  it('an unknown category says so', () => {
    state.value = st({});
    expect(at('#/budget/cat/nope').getByText('ไม่พบหมวดนี้')).toBeTruthy();
  });
});

describe('Splitting the budget', () => {
  it('buttons and typing change what is left to split, and saving keeps only real amounts', async () => {
    state.value = st({ food: 100000 });
    const { getByLabelText, getByTestId, getByText } = at('#/budget/split');
    expect(getByTestId('bg-free').textContent).toBe('ยังไม่ได้แบ่ง฿2,400');
    fireEvent.click(getByLabelText('เพิ่มงบอาหาร'));
    expect((getByLabelText('งบอาหาร (บาท)') as HTMLInputElement).value).toBe('1050');
    type(getByLabelText('งบเดินทาง (บาท)'), '500');
    expect(getByTestId('bg-free').textContent).toBe('ยังไม่ได้แบ่ง฿1,850');
    fireEvent.click(getByLabelText('ลดงบบันเทิง'));
    fireEvent.click(getByText('บันทึก ใช้ทุกสัปดาห์'));
    await waitFor(() => expect(route.value).toBe('#/budget'));
    expect(saveSetting).toHaveBeenCalledWith('categoryBudgets', { food: 105000, ride: 50000 });
  });
  it('cannot save more than the week has, or something that is not a number', () => {
    state.value = st({});
    const { getByLabelText, getByRole, getByTestId } = at('#/budget/split');
    type(getByLabelText('งบอาหาร (บาท)'), '3401');
    expect(getByTestId('bg-free').textContent).toBe('แบ่งเกินไป฿1');
    expect((getByRole('button', { name: 'แบ่งเกินงบ ลดลงก่อน' }) as HTMLButtonElement).disabled).toBe(true);
    type(getByLabelText('งบอาหาร (บาท)'), 'abc');
    fireEvent.click(getByRole('button', { name: 'บันทึก ใช้ทุกสัปดาห์' }));
    expect(getByRole('alert').textContent).toBe('กรอกงบของ อาหาร เป็นตัวเลข หรือเว้นว่างถ้าไม่ตั้ง');
    expect(saveSetting).not.toHaveBeenCalled();
  });
  it('can copy last week or clear everything', () => {
    state.value = st({ fun: 5000 }, [tx('z', 'food', 12345, { date: '2026-12-15' })]);
    const { getByLabelText, getByText } = at('#/budget/split');
    const val = (n: string) => (getByLabelText(`งบ${n} (บาท)`) as HTMLInputElement).value;
    fireEvent.click(getByText('เท่าสัปดาห์ก่อน'));
    expect([val('อาหาร'), val('บันเทิง')]).toEqual(['124', '']); // ปัดขึ้นเป็นบาทเต็ม
    fireEvent.click(getByText('ล้างทั้งหมด'));
    expect(val('อาหาร')).toBe('');
  });
  it('keeps what was typed when saving fails', async () => {
    state.value = st({});
    saveSetting.mockRejectedValueOnce(new Error('x'));
    const { getByLabelText, getByText, findByText } = at('#/budget/split');
    type(getByLabelText('งบอาหาร (บาท)'), '10');
    fireEvent.click(getByText('บันทึก ใช้ทุกสัปดาห์'));
    expect(await findByText('บันทึกไม่สำเร็จ ลองอีกครั้งได้เลย')).toBeTruthy();
    expect((getByLabelText('งบอาหาร (บาท)') as HTMLInputElement).value).toBe('10');
  });
});

describe('Where the budget page opens from', () => {
  it.each(['animals', 'wheat'] as const)('%s: from the week line on the home page and from the transactions page', (th) => {
    state.value = st({ food: 100000 });
    applyTheme(th);
    for (const p of ['#/', '#/tx']) {
      navigate(p);
      expect(render(<App />).container.querySelector('a[href="#/budget"]'), p).toBeTruthy();
      cleanup();
    }
  });
  it('is beaver-coloured and keeps the transactions tab marked', () => {
    state.value = st({ food: 100000 });
    navigate('#/budget/split');
    applyTheme('animals');
    const { container } = render(<App />);
    expect(document.documentElement.dataset.animal).toBe('beaver');
    expect(container.querySelector('.tabs [aria-current]')!.getAttribute('href')).toBe('#/tx');
  });
  it('after recording, a short message tells what is left in that category', async () => {
    state.value = st({ food: 100000 });
    navigate('#/add');
    const { getByLabelText, getByText, findByText } = render(<App />);
    type(getByLabelText('ยอดเงิน (บาท)'), '300');
    fireEvent.click(getByText('อาหาร'));
    expect(await findByText('จดแล้ว อาหาร เหลือ ฿700')).toBeTruthy();
    expect(route.value).toBe('#/');
  });
});
