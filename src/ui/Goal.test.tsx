import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import * as store from '../data/store';
import { state, stockEvents, discardLocal } from '../data/store';
import { goalsOf } from '../core/goal';
import type { AppState } from '../core/types';
import { navigate, route } from './router';
import { applyTheme } from './theme';

vi.mock('../data/store', async (orig) => { const a: any = await orig(); return { ...a, saveSetting: vi.fn(a.saveSetting), saveTx: vi.fn(a.saveTx), loadLocal: vi.fn(async () => {}), sync: vi.fn(async () => {}), startAutoSync: vi.fn(() => () => {}) }; });
vi.mock('../data/stocks', async (o) => ({ ...(await o() as object), refreshPrices: vi.fn(async () => {}) }));
const saveSetting = store.saveSetting as unknown as ReturnType<typeof vi.fn>;
const saveTx = store.saveTx as unknown as ReturnType<typeof vi.fn>;
const A = { id: 'a', name: 'เที่ยวญี่ปุ่น', target: 2000000, monthly: 200000 };
const B = { id: 'b', name: 'ซื้อคอม', target: 5000000, monthly: 150000 };
const st = (goals: unknown, opening = 2250000, over: Partial<AppState> = {}): AppState => ({
  settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e', savingsGoals: goals as never },
  overrides: {}, categories: [], txs: [], friends: [], bills: [], pending: [],
  wallets: [{ id: 'w-s', name: 'ออมทรัพย์', type: 'bank', role: 'savings', openingBalance: opening }, { id: 'w1', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 0 }], ...over,
});
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
const at = (p: string) => { navigate(p); return render(<App />); };
const saved = () => goalsOf(state.value!.settings);

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T05:00:00Z'));
  const mem = new Map([['fin.apiUrl', 'https://example.test/exec'], ['fin.token', 't']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  stockEvents.value = [];
  saveSetting.mockClear(); saveTx.mockClear();
});
afterEach(() => { cleanup(); applyTheme('wheat'); navigate('#/'); stockEvents.value = []; vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Goals page', () => {
  it('lists every goal with its own progress, and the current one on top', () => {
    state.value = st([A, B]);
    const { container, getByTestId } = at('#/goal');
    expect(getByTestId('gl-saved').textContent).toBe('฿22,500');
    expect(container.querySelector('.sum-note')!.textContent).toBe('กำลังเก็บ: ซื้อคอม 5%');
    const rows = [...container.querySelectorAll('.goal-row')].map((r) => [r.getAttribute('href'), r.querySelector('b')!.textContent, r.querySelector('small')!.textContent]);
    expect(rows).toEqual([['#/goal/a', 'ถึงแล้ว', '฿20,000 จาก ฿20,000'], ['#/goal/b', '5%', '฿2,500 จาก ฿50,000 · ก.พ. 2571']]);
    expect(container.querySelector('a[href="#/goal/new"]')).toBeTruthy();
  });
  it('without a goal: the savings and one button to start', () => {
    state.value = st(undefined);
    const { container, getByTestId } = at('#/goal');
    expect(getByTestId('gl-saved').textContent).toBe('฿22,500');
    expect(container.querySelector('a.btn')!.getAttribute('href')).toBe('#/goal/new');
    expect(container.querySelectorAll('.goal-row')).toHaveLength(0);
  });
  it('links to transfers waiting to go into savings, only when there are some', () => {
    state.value = st([A], 0);
    expect(at('#/goal').container.querySelector('a[href="#/pending"]')).toBeNull();
    cleanup();
    state.value = st([A], 0, { pending: [{ id: 'p', key: 'p', reason: 'leftover_week', toWalletId: 'w-s', amount: 120000, status: 'pending', createdAt: '' }] });
    expect(at('#/goal').container.querySelector('a[href="#/pending"]')!.textContent).toContain('฿1,200');
  });
  it('original themes show a bar, the animals theme the tortoise of the current goal', async () => {
    state.value = st([A, { ...B, target: 1000000 }], 2400000);
    expect(at('#/goal').container.querySelector('.goal-bar')!.getAttribute('style')).toContain('--p: 0.4');
    cleanup();
    applyTheme('animals');
    const a = at('#/goal').container;
    await waitFor(() => expect(a.querySelector('.scene[data-animal-scene="tortoise"] .walker')).toBeTruthy());
    expect([...a.querySelectorAll('.pin.on')].map((p) => p.getAttribute('data-pct'))).toEqual(['25']);
    expect(a.querySelector<HTMLElement>('.pc')!.style.display).toBe('');
    act(() => navigate('#/goal/a'));
    await waitFor(() => expect(a.querySelector<HTMLElement>('.pc')!.style.display).toBe('none'));
    expect(a.querySelector('.tabs [aria-current]')!.getAttribute('href')).toBe('#/goal');
  });
});

describe('One goal', () => {
  it('shows the plan, tops up its own wallet, and can go first', async () => {
    state.value = st([A, B]);
    const { container, getByText, getByTestId } = at('#/goal/b');
    const plan = getByTestId('gl-plan').textContent!;
    for (const x of ['฿50,000', '฿47,500', '฿1,500']) expect(plan).toContain(x);
    expect(container.querySelector('a[href="#/add?to=w-s"]')).toBeTruthy();
    fireEvent.click(getByText('ทำเป็นเป้าแรก'));
    await waitFor(() => expect(saved().map((g) => g.id)).toEqual(['b', 'a']));
    expect(getByTestId('gl-saved').textContent).toBe('฿22,500');
  });
  it('growth mode says it is not guaranteed, and mentions risk when the goal is under two years away', () => {
    state.value = st([{ ...B, rate: 6, monthly: 400000 }]);
    const near = at('#/goal/b').container.textContent!;
    expect(near).toContain('สมมติผลตอบแทน 6% ต่อปี ไม่รับประกัน');
    expect(near).toContain('ไม่ถึง 2 ปี');
    cleanup();
    state.value = st([{ ...B, rate: 6, monthly: 50000 }]);
    expect(at('#/goal/b').container.textContent).not.toContain('ไม่ถึง 2 ปี');
  });
  it('an unknown goal says so', () => {
    state.value = st([A]);
    expect(at('#/goal/zzz').getByText('ไม่พบเป้าหมายนี้')).toBeTruthy();
  });
});

describe('Adding and editing', () => {
  const fill = (c: ReturnType<typeof at>, n: string, tg: string, m: string) => {
    type(c.getByLabelText('ชื่อเป้าหมาย'), n); type(c.getByLabelText('จำนวนเงินที่ต้องการ (บาท)'), tg); type(c.getByLabelText('เก็บเดือนละ (บาท)'), m);
  };
  it('a new goal goes last and keeps the others', async () => {
    state.value = st([A]);
    const c = at('#/goal/new');
    fill(c, '  ดาวน์รถ ', '100,000', '2000');
    fireEvent.click(c.getByText('เร่งโต (ลงทุน)'));
    fireEvent.click(c.getByText('7%'));
    fireEvent.click(c.getByText('บันทึกเป้าหมาย'));
    await waitFor(() => expect(route.value).toBe('#/goal'));
    expect(saved()[0]).toEqual(A);
    expect(saved()[1]).toMatchObject({ name: 'ดาวน์รถ', target: 10000000, monthly: 200000, rate: 7 });
  });
  it('the goal set before there could be many is kept when a second is added', async () => {
    const s = st(undefined);
    state.value = { ...s, settings: { ...s.settings, savingsGoal: { name: 'เดิม', target: 500000, monthly: 0 } } };
    const c = at('#/goal/new');
    fill(c, 'ใหม่', '1', '0');
    fireEvent.click(c.getByText('บันทึกเป้าหมาย'));
    await waitFor(() => expect(saved().map((g) => g.name)).toEqual(['เดิม', 'ใหม่']));
  });
  it('editing changes only that goal', async () => {
    state.value = st([A, { ...B, rate: 5 }]);
    const c = at('#/goal/b/edit');
    expect((c.getByLabelText('ชื่อเป้าหมาย') as HTMLInputElement).value).toBe('ซื้อคอม');
    type(c.getByLabelText('จำนวนเงินที่ต้องการ (บาท)'), '60000');
    fireEvent.click(c.getByText('ปลอดภัย (เงินฝาก)'));
    fireEvent.click(c.getByText('บันทึกเป้าหมาย'));
    await waitFor(() => expect(route.value).toBe('#/goal/b'));
    expect(saved()).toEqual([A, { ...B, target: 6000000 }]);
  });
  it.each([['', '50000', '0', 'ตั้งชื่อเป้าหมายก่อน'], ['ก', '0', '0', 'กรอกจำนวนเงินที่ต้องการเป็นตัวเลขมากกว่า 0'], ['ก', '5', 'x', 'กรอกยอดเก็บต่อเดือนเป็นตัวเลข ใส่ 0 ได้']])('refuses name=%j target=%j monthly=%j', async (n, tg, m, message) => {
    state.value = st([]);
    const c = at('#/goal/new');
    fill(c, n, tg, m);
    fireEvent.click(c.getByText('บันทึกเป้าหมาย'));
    expect(await c.findByText(message)).toBeTruthy();
    expect(saveSetting).not.toHaveBeenCalled();
  });
  it('asks which wallet only when there are several savings wallets', async () => {
    state.value = st([]);
    expect(at('#/goal/new').queryByLabelText('นับจากกระเป๋า')).toBeNull();
    cleanup();
    const s = st([]);
    state.value = { ...s, wallets: [...s.wallets, { id: 'w-s2', name: 'ออม2', type: 'bank', role: 'savings', openingBalance: 0 }] };
    const c = at('#/goal/new');
    fill(c, 'ก', '5', '0');
    fireEvent.change(c.getByLabelText('นับจากกระเป๋า'), { target: { value: 'w-s2' } });
    fireEvent.click(c.getByText('บันทึกเป้าหมาย'));
    await waitFor(() => expect(saved()[0]?.walletId).toBe('w-s2'));
  });
  it('removing needs a second tap, touches no money and keeps the other goals', async () => {
    state.value = st([A, B]);
    const c = at('#/goal/a/edit');
    fireEvent.click(c.getByText('เลิกเป้าหมายนี้'));
    expect(saveSetting).not.toHaveBeenCalled();
    fireEvent.click(c.getByText('แตะอีกครั้งเพื่อเลิก (เงินเก็บไม่หาย)'));
    await waitFor(() => expect(route.value).toBe('#/goal'));
    expect(saved().map((g) => g.id)).toEqual(['b']);
  });
  it('keeps what was typed when saving fails', async () => {
    state.value = st([]);
    saveSetting.mockRejectedValueOnce(new Error('x'));
    const c = at('#/goal/new');
    fill(c, 'ใหม่', '5', '0');
    fireEvent.click(c.getByText('บันทึกเป้าหมาย'));
    expect(await c.findByText('บันทึกไม่สำเร็จ ลองอีกครั้งได้เลย')).toBeTruthy();
    expect((c.getByLabelText('ชื่อเป้าหมาย') as HTMLInputElement).value).toBe('ใหม่');
  });
});

describe('Dividends into a goal', () => {
  const div = (id: string, net: string) => ({ id, kind: 'dividend' as const, date: '2026-12-10', market: 'TH' as const, symbol: 'PTT', gross: net, net, createdAt: '' });
  it('offers what has not been moved yet, through the normal transfer form, once', async () => {
    state.value = st([B], 0);
    stockEvents.value = [div('d1', '100'), div('d2', '20.5')];
    const c = at('#/goal');
    const link = c.container.querySelector<HTMLAnchorElement>('a[href^="#/add?to=w-s&amount="]')!;
    expect(link.textContent).toContain('฿120.50');
    act(() => navigate(link.getAttribute('href')!));
    expect((c.getByLabelText('ยอดเงิน (บาท)') as HTMLInputElement).value).toBe('120.50');
    type(c.getByLabelText('ยอดเงิน (บาท)'), '100');
    fireEvent.click(c.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(route.value).toBe('#/goal'));
    expect(saveTx.mock.calls[0][0]).toMatchObject({ kind: 'transfer', amount: 10000, toWalletId: 'w-s' });
    expect(c.container.querySelector('a[href^="#/add?to=w-s&amount="]')!.textContent).toContain('฿20.50');
  });
  it('is not shown without dividends or without a goal', () => {
    state.value = st([B], 0);
    expect(at('#/goal').container.textContent).not.toContain('ปันผล');
    cleanup();
    state.value = st([], 0);
    stockEvents.value = [div('d1', '100')];
    expect(at('#/goal').container.textContent).not.toContain('ปันผล');
  });
});
