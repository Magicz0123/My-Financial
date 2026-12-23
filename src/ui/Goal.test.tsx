import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Goal } from './Goal';
import * as store from '../data/store';
import { state, discardLocal } from '../data/store';
import type { AppState } from '../core/types';
import { navigate, route } from './router';
import { applyTheme } from './theme';

vi.mock('../data/store', async (orig) => {
  const a: any = await orig();
  return { ...a, saveSetting: vi.fn(a.saveSetting) };
});
const saveSetting = store.saveSetting as unknown as ReturnType<typeof vi.fn>;
const G = { name: 'เที่ยวญี่ปุ่น', target: 5000000, monthly: 350000 };
const st = (goal?: unknown, opening = 2250000, over: Partial<AppState> = {}): AppState => ({
  settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e', savingsGoal: goal as never },
  overrides: {}, categories: [], txs: [], friends: [], bills: [], pending: [],
  wallets: [{ id: 'w-s', name: 'ออมทรัพย์', type: 'bank', role: 'savings', openingBalance: opening }], ...over,
});
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });

beforeEach(async () => {
  navigate('#/goal');
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T05:00:00Z'));
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  state.value = st(G);
  saveSetting.mockClear();
});
afterEach(() => { cleanup(); applyTheme('wheat'); navigate('#/'); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Goal page', () => {
  it('shows the savings, how far along it is, what is left and when it should be reached', () => {
    const { container, getByTestId } = render(<Goal />);
    expect(container.querySelector('h1')!.textContent).toBe('เที่ยวญี่ปุ่น');
    expect(getByTestId('gl-saved').textContent).toBe('฿22,500');
    expect(container.querySelector('.sum-note')!.textContent).toBe('45% คาดว่าจะถึง ส.ค. 2570');
    const plan = getByTestId('gl-plan').textContent!;
    for (const x of ['฿50,000', '฿27,500', '฿3,500', '8 เดือน']) expect(plan).toContain(x);
    expect(container.textContent).toContain('ออมทรัพย์');
  });
  it('tops up through the normal transfer form, straight into the savings wallet', () => {
    const { container } = render(<Goal />);
    expect(container.querySelector('a[href="#/add?to=w-s"]')).toBeTruthy();
  });
  it('links to transfers that are waiting to go into savings, only when there are some', () => {
    const { container } = render(<Goal />);
    expect(container.querySelector('a[href="#/pending"]')).toBeNull();
    cleanup();
    state.value = st(G, 0, { pending: [{ id: 'p', key: 'p', reason: 'leftover_week', toWalletId: 'w-s', amount: 120000, status: 'pending', createdAt: '' }] });
    expect(render(<Goal />).container.querySelector('a[href="#/pending"]')!.textContent).toContain('฿1,200');
  });
  it('says so when the goal is reached', () => {
    state.value = st(G, 5000000);
    const { container } = render(<Goal />);
    expect(container.querySelector('.sum-note')!.textContent).toBe('ถึงเป้าหมายแล้ว');
  });
  it('without a goal: shows the savings and one button to set a goal', () => {
    state.value = st(undefined);
    const { container, getByTestId } = render(<Goal />);
    expect(getByTestId('gl-saved').textContent).toBe('฿22,500');
    expect(container.querySelector('a.btn')!.getAttribute('href')).toBe('#/goal/edit');
    expect(container.querySelector('[data-testid="gl-plan"]')).toBeNull();
  });
  it('original themes show a progress bar, the animals theme shows the tortoise', async () => {
    const { container } = render(<Goal />);
    expect(container.querySelector('.goal-bar')!.getAttribute('style')).toContain('--p: 0.45');
    expect(container.querySelector('.scene')).toBeNull();
    cleanup();
    applyTheme('animals');
    const a = render(<Goal />).container;
    expect(a.querySelector('.goal-bar')).toBeNull();
    await waitFor(() => expect(a.querySelector('.scene[data-animal-scene="tortoise"] .walker')).toBeTruthy());
    const lit = [...a.querySelectorAll('.pin')].filter((p) => p.classList.contains('on')).map((p) => p.getAttribute('data-pct'));
    expect(lit).toEqual(['25']);
    expect(a.querySelector<HTMLElement>('.pc')!.style.display).toBe('none'); // ไม่ใช่เป้าซื้อคอม ไม่วาดคอม
  });
  it('draws the computer when the goal is a computer', async () => {
    applyTheme('animals');
    state.value = st({ ...G, name: 'เก็บเงินซื้อคอม' });
    const { container } = render(<Goal />);
    await waitFor(() => expect(container.querySelector('.pc')).toBeTruthy());
    expect(container.querySelector<HTMLElement>('.pc')!.style.display).toBe('');
  });
});

describe('Goal edit page', () => {
  const open = () => { navigate('#/goal/edit'); return render(<Goal />); };
  it('saves the goal and goes back to the goal page', async () => {
    state.value = st(undefined);
    const { getByLabelText, getByText } = open();
    expect((getByLabelText('เก็บเดือนละ (บาท)') as HTMLInputElement).value).toBe('4500'); // 15% ของเงินเดือนที่คาดไว้
    type(getByLabelText('ชื่อเป้าหมาย'), '  ซื้อคอม ');
    type(getByLabelText('จำนวนเงินที่ต้องการ (บาท)'), '50,000');
    type(getByLabelText('เก็บเดือนละ (บาท)'), '3500');
    fireEvent.click(getByText('บันทึกเป้าหมาย'));
    await waitFor(() => expect(route.value).toBe('#/goal'));
    expect(saveSetting).toHaveBeenCalledWith('savingsGoal', { name: 'ซื้อคอม', target: 5000000, monthly: 350000 });
  });
  it.each([['', '50000', '0', 'ตั้งชื่อเป้าหมายก่อน'], ['ก', '0', '0', 'กรอกจำนวนเงินที่ต้องการเป็นตัวเลขมากกว่า 0'], ['ก', '5', 'x', 'กรอกยอดเก็บต่อเดือนเป็นตัวเลข ใส่ 0 ได้']])('refuses name=%j target=%j monthly=%j', async (n, tg, m, message) => {
    const { getByLabelText, getByText, findByText } = open();
    type(getByLabelText('ชื่อเป้าหมาย'), n);
    type(getByLabelText('จำนวนเงินที่ต้องการ (บาท)'), tg);
    type(getByLabelText('เก็บเดือนละ (บาท)'), m);
    fireEvent.click(getByText('บันทึกเป้าหมาย'));
    expect(await findByText(message)).toBeTruthy();
    expect(saveSetting).not.toHaveBeenCalled();
  });
  it('keeps what was typed and says so when saving fails', async () => {
    saveSetting.mockRejectedValueOnce(new Error('x'));
    const { getByLabelText, getByText, findByText } = open();
    type(getByLabelText('ชื่อเป้าหมาย'), 'ใหม่');
    fireEvent.click(getByText('บันทึกเป้าหมาย'));
    expect(await findByText('บันทึกไม่สำเร็จ ลองอีกครั้งได้เลย')).toBeTruthy();
    expect((getByLabelText('ชื่อเป้าหมาย') as HTMLInputElement).value).toBe('ใหม่');
    expect(route.value).toBe('#/goal/edit');
  });
  it('removing the goal needs a second tap, and does not touch any money', async () => {
    const { getByText } = open();
    fireEvent.click(getByText('เลิกเป้าหมายนี้'));
    expect(saveSetting).not.toHaveBeenCalled();
    fireEvent.click(getByText('แตะอีกครั้งเพื่อเลิก (เงินเก็บไม่หาย)'));
    await waitFor(() => expect(route.value).toBe('#/goal'));
    expect(saveSetting).toHaveBeenCalledWith('savingsGoal', null);
    expect(state.value!.wallets).toHaveLength(1);
  });
});
