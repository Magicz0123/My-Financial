import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import * as store from '../data/store';
import { state, discardLocal } from '../data/store';
import { walletBalance } from '../core/wallets';
import type { AppState, Tx } from '../core/types';
import { navigate, route } from './router';
import { applyTheme } from './theme';

vi.mock('../data/store', async (orig) => { const a: any = await orig(); return { ...a, saveSetting: vi.fn(a.saveSetting), saveTx: vi.fn(a.saveTx), loadLocal: vi.fn(async () => {}), sync: vi.fn(async () => {}), startAutoSync: vi.fn(() => () => {}) }; });
const saveSetting = store.saveSetting as unknown as ReturnType<typeof vi.fn>;
const saveTx = store.saveTx as unknown as ReturnType<typeof vi.fn>;
const tx = (id: string, amount: number, over: Partial<Tx> = {}): Tx => ({ id, amount, date: '2026-12-24', kind: 'expense', walletId: 'w1', categoryId: 'food', createdAt: '2026-12-24T01:00:00Z', ...over });
const st = (closedDays: unknown, txs: Tx[] = [tx('old', 184000, { date: '2026-12-21' }), tx('a', 17200)], over: Partial<AppState> = {}): AppState => ({
  settings: { startDate: '2026-12-06', weeklyCeiling: 400000, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e', closedDays: closedDays as never },
  overrides: {}, txs, friends: [], bills: [], pending: [],
  wallets: [{ id: 'w1', name: 'เงินสด', type: 'cash', role: 'normal', openingBalance: 325200 }, { id: 'w2', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 0 }],
  categories: [{ id: 'food', name: 'อาหาร', emoji: '🍜', color: '#21754c', kind: 'expense' }], ...over,
});
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
const at = (p: string) => { navigate(p); return render(<App />); };
const closed = () => state.value!.settings.closedDays;
const SIX = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'];

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-24T05:00:00Z'));
  const mem = new Map([['fin.apiUrl', 'https://example.test/exec'], ['fin.token', 't']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  saveSetting.mockClear(); saveTx.mockClear();
});
afterEach(() => { cleanup(); applyTheme('wheat'); navigate('#/'); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Closing the day', () => {
  it('home → review → closed, with today, tomorrow and the days in a row', async () => {
    state.value = st(['2026-12-22', '2026-12-23']);
    const { container, getByText, getByTestId } = at('#/');
    const card = container.querySelector<HTMLAnchorElement>('a.close-card')!;
    expect(card.getAttribute('href')).toBe('#/close');
    expect(card.textContent).toContain('ทวน 1 รายการ');
    act(() => navigate('#/close'));
    expect(getByTestId('cd-today').textContent).toBe('วันนี้เหลือ฿348');
    expect(getByTestId('cd-tomorrow').textContent).toBe('พรุ่งนี้ใช้ได้฿694');
    fireEvent.click(getByText('ปิดวันนี้', { selector: 'button' }));
    await waitFor(() => expect(route.value).toBe('#/close/done'));
    expect(closed()).toEqual(['2026-12-22', '2026-12-23', '2026-12-24']);
    expect(container.textContent).toContain('ติดกัน 3 วัน');
    expect(container.querySelectorAll('.week7 .on')).toHaveLength(3);
    expect(saveTx).not.toHaveBeenCalled();
    act(() => navigate('#/'));
    expect(container.querySelector('a.close-card')!.textContent).toContain('ปิดวันแล้ว');
    expect(container.querySelector('a.close-card')!.getAttribute('href')).toBe('#/close/done');
  });
  it('a day without spending can be closed and still counts', async () => {
    state.value = st(['2026-12-23'], []);
    const { container, getByText } = at('#/close');
    fireEvent.click(getByText('วันนี้ไม่ได้ใช้เงิน ปิดวันเลย'));
    await waitFor(() => expect(container.textContent).toContain('ติดกัน 2 วัน'));
  });
  it('undo opens the day again and keeps the records', async () => {
    state.value = st(['2026-12-23', '2026-12-24']);
    const { getByText } = at('#/close/done');
    fireEvent.click(getByText('ยังไม่ปิด กลับไปแก้'));
    await waitFor(() => expect(route.value).toBe('#/close'));
    expect(closed()).toEqual(['2026-12-23']);
    expect(state.value!.txs).toHaveLength(2);
  });
  it('the closed page of a day that is not closed shows the review instead', () => {
    state.value = st([]);
    expect(at('#/close/done').getByText('ปิดวันนี้', { selector: 'button' })).toBeTruthy();
  });
  it('seven days in a row: the beaver raises the flag', async () => {
    state.value = st(SIX);
    navigate('#/close'); applyTheme('animals');
    const { container, getByText } = render(<App />);
    fireEvent.click(getByText('ปิดวันนี้', { selector: 'button' }));
    await waitFor(() => expect(container.querySelector('.scene.streak[data-animal-scene="beaver"]')).toBeTruthy());
    expect(container.querySelector('.scene-say')!.textContent).toContain('7 วันติด');
  });
  it('says so and stays open when saving fails', async () => {
    state.value = st([]);
    saveSetting.mockRejectedValueOnce(new Error('x'));
    const { getByText, findByText } = at('#/close');
    fireEvent.click(getByText('ปิดวันนี้', { selector: 'button' }));
    expect(await findByText('บันทึกไม่สำเร็จ ลองอีกครั้งได้เลย')).toBeTruthy();
    expect(route.value).toBe('#/close');
  });
});

describe('Reviewing the day', () => {
  it('a forgotten expense is saved with one category tap, from the usual wallet', async () => {
    state.value = st([]);
    const { getByLabelText, getByRole, getByTestId, queryByRole } = at('#/close');
    expect(queryByRole('button', { name: /อาหาร/ })).toBeNull();
    type(getByLabelText('ลืมจดอะไรไหม (บาท)'), '100');
    fireEvent.click(getByRole('button', { name: /อาหาร/ }));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    expect(saveTx.mock.calls[0][0]).toMatchObject({ kind: 'expense', amount: 10000, categoryId: 'food', walletId: 'w1', date: '2026-12-24' });
    await waitFor(() => expect(getByTestId('cd-today').textContent).toBe('วันนี้เหลือ฿248'));
    await waitFor(() => expect((getByLabelText('ลืมจดอะไรไหม (บาท)') as HTMLInputElement).value).toBe(''));
  });
  it('the full form comes back to the review', () => {
    state.value = st([]);
    const { container } = at('#/close');
    expect(container.querySelector('a[href="#/add?from=close"]')).toBeTruthy();
    act(() => navigate('#/add?from=close'));
    expect(container.querySelector('.qa-head a')!.getAttribute('href')).toBe('#/close');
  });
  it('cash that does not match is corrected on closing, and tomorrow already allows for it', async () => {
    state.value = st([]); // เงินสดในแอพ 3252 − 1840 − 172 = 1240
    const { container, getByText, getByLabelText, getByTestId } = at('#/close');
    expect(container.textContent).toContain('฿1,240');
    fireEvent.click(getByText('ไม่ตรง'));
    type(getByLabelText('นับได้จริง (บาท)'), '1200');
    expect(container.textContent).toContain('ขาดไป ฿40');
    expect(getByTestId('cd-tomorrow').textContent).toBe('พรุ่งนี้ใช้ได้฿674');
    expect(saveTx).not.toHaveBeenCalled();
    fireEvent.click(getByText('ปิดวันนี้', { selector: 'button' }));
    await waitFor(() => expect(route.value).toBe('#/close/done'));
    expect(saveTx).toHaveBeenCalledTimes(1);
    expect(saveTx.mock.calls[0][0]).toMatchObject({ kind: 'adjust', amount: -4000, walletId: 'w1' });
    expect(walletBalance(state.value!, 'w1')).toBe(120000);
  });
  it('a wrong cash number blocks closing; matching or skipped cash changes nothing', async () => {
    state.value = st([]);
    const { getByText, getByLabelText, findByText } = at('#/close');
    fireEvent.click(getByText('ไม่ตรง'));
    type(getByLabelText('นับได้จริง (บาท)'), 'abc');
    fireEvent.click(getByText('ปิดวันนี้', { selector: 'button' }));
    expect(await findByText('ยอดจริงต้องเป็นตัวเลข (0 ได้)')).toBeTruthy();
    expect(saveSetting).not.toHaveBeenCalled();
    fireEvent.click(getByText('ตรง'));
    fireEvent.click(getByText('ปิดวันนี้', { selector: 'button' }));
    await waitFor(() => expect(route.value).toBe('#/close/done'));
    expect(saveTx).not.toHaveBeenCalled();
  });
  it('no cash wallet: no cash question', () => {
    state.value = st([], undefined, { wallets: [{ id: 'w2', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 0 }] });
    expect(at('#/close').container.textContent).not.toContain('เงินสดตรงไหม');
  });
});

describe('Home', () => {
  it('yesterday can be closed late with one tap', async () => {
    state.value = st(['2026-12-22'], [tx('y', 42000, { date: '2026-12-23' })]);
    const { container, getByText } = at('#/');
    expect(container.textContent).toContain('จดไว้ 1 รายการ ฿420');
    fireEvent.click(getByText('เมื่อวานยังไม่ได้ปิด'));
    await waitFor(() => expect(closed()).toEqual(['2026-12-22', '2026-12-23']));
    expect(container.textContent).not.toContain('เมื่อวานยังไม่ได้ปิด');
  });
  it('nothing about closing before the start date', () => {
    state.value = st([]);
    state.value = { ...state.value, settings: { ...state.value.settings, startDate: '2027-01-01' } };
    expect(at('#/').container.querySelector('.close-card')).toBeNull();
  });
  it('the close pages keep the home tab marked, and the flag page is beaver-coloured', () => {
    state.value = st([...SIX, '2026-12-24']);
    navigate('#/close/flag'); applyTheme('animals');
    const { container } = render(<App />);
    expect(container.querySelector('.tabs [aria-current]')!.getAttribute('href')).toBe('#/');
    expect(document.documentElement.dataset.animal).toBe('beaver');
  });
});
