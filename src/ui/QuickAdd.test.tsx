import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickAdd } from './QuickAdd';
import * as store from '../data/store';
import { state, discardLocal } from '../data/store';
import { route } from './router';
import type { AppState } from '../core/types';

vi.mock('../data/store', async (orig) => {
  const a: any = await orig();
  return { ...a, saveTx: vi.fn(a.saveTx) };
});

const NOW = new Date('2026-12-21T05:00:00Z');

function baseState(over: Partial<AppState> = {}): AppState {
  return {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {},
    wallets: [
      { id: 'w1', name: 'เงินสด', type: 'cash', role: 'normal', openingBalance: 0 },
      { id: 'w2', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 0 },
      { id: 'w-s', name: 'ออม', type: 'bank', role: 'savings', openingBalance: 0 },
      { id: 'w-e', name: 'พิเศษ', type: 'bank', role: 'extra', openingBalance: 0 },
    ],
    categories: [
      { id: 'c-food', name: 'อาหาร', emoji: '🍜', color: '#000', kind: 'expense' },
      { id: 'c-drink', name: 'เครื่องดื่ม', parentId: 'c-food', emoji: '🧋', color: '#000', kind: 'expense' },
      { id: 'c-meal', name: 'มื้อหลัก', parentId: 'c-food', emoji: '🍚', color: '#000', kind: 'expense' },
    ],
    txs: [{ id: 'old', date: '2026-12-20', kind: 'expense', amount: 1000, walletId: 'w2', categoryId: 'c-meal', createdAt: '2026-12-20T01:00:00Z' }],
    friends: [{ id: 'f1', name: 'แนน', remindAfterDays: 3, remindEveryDays: 3 }, { id: 'f2', name: 'บอย', remindAfterDays: 3, remindEveryDays: 3 }],
    bills: [], pending: [], ...over,
  };
}
const saveTx = store.saveTx as unknown as ReturnType<typeof vi.fn>;
const lastTx = () => saveTx.mock.calls[saveTx.mock.calls.length - 1][0];
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  state.value = baseState();
  route.value = '#/add';
  saveTx.mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('QuickAdd', () => {
  it('focuses the amount input with decimal keypad', () => {
    const { getByLabelText } = render(<QuickAdd />);
    const a = getByLabelText('ยอดเงิน (บาท)') as HTMLInputElement;
    expect(a.getAttribute('inputmode')).toBe('decimal');
    expect(document.activeElement).toBe(a);
  });

  it('saves an expense with amount + one category tap', async () => {
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    type(getByLabelText('ยอดเงิน (บาท)'), '45');
    fireEvent.click(getByRole('button', { name: /เครื่องดื่ม/ }));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    expect(lastTx()).toMatchObject({ kind: 'expense', amount: 4500, date: '2026-12-21', walletId: 'w2', categoryId: 'c-drink' });
    await waitFor(() => expect(route.value).toBe('#/'));
  });

  it('orders categories by usage', () => {
    const { getAllByTestId } = render(<QuickAdd />);
    expect(getAllByTestId('cat')[0].textContent).toMatch(/มื้อหลัก/);
  });

  it('invalid amount disables categories', () => {
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    type(getByLabelText('ยอดเงิน (บาท)'), 'abc');
    const b = getByRole('button', { name: /เครื่องดื่ม/ }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    fireEvent.click(b);
    expect(saveTx).not.toHaveBeenCalled();
  });

  it('split with 2 friends saves splits', async () => {
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    type(getByLabelText('ยอดเงิน (บาท)'), '600');
    fireEvent.click(getByRole('button', { name: 'หาร' }));
    fireEvent.click(getByRole('checkbox', { name: 'แนน' }));
    fireEvent.click(getByRole('checkbox', { name: 'บอย' }));
    fireEvent.click(getByRole('button', { name: /เครื่องดื่ม/ }));
    await waitFor(() => expect(saveTx).toHaveBeenCalled());
    expect(lastTx()).toMatchObject({ kind: 'expense', amount: 60000, splits: [{ friendId: 'f1', amount: 20000 }, { friendId: 'f2', amount: 20000 }] });
  });

  it('split shows what each person pays before saving', () => {
    const { getByLabelText, getByRole, getByTestId, queryByTestId } = render(<QuickAdd />);
    type(getByLabelText('ยอดเงิน (บาท)'), '600');
    fireEvent.click(getByRole('button', { name: 'หาร' }));
    expect(queryByTestId('qa-share')).toBeNull();
    fireEvent.click(getByRole('checkbox', { name: 'แนน' }));
    expect(getByTestId('qa-share').textContent).toBe('เราจ่ายเอง฿300แนน฿300');
    fireEvent.click(getByRole('button', { name: 'กำหนดเอง' }));
    type(getByLabelText('ยอดของ แนน (บาท)'), '150');
    expect(getByTestId('qa-share').textContent).toBe('เราจ่ายเอง฿450แนน฿150');
  });
  it('the new-friend box stays closed until asked for, and picks the friend that was added', async () => {
    const { getByLabelText, getByRole, queryByLabelText } = render(<QuickAdd />);
    fireEvent.click(getByRole('button', { name: 'หาร' }));
    expect(queryByLabelText('ชื่อเพื่อนใหม่')).toBeNull();
    fireEvent.click(getByRole('button', { name: 'เพื่อนใหม่' }));
    type(getByLabelText('ชื่อเพื่อนใหม่'), 'ฟ้า');
    fireEvent.click(getByRole('button', { name: 'เพิ่มเพื่อน' }));
    await waitFor(() => expect((getByRole('checkbox', { name: 'ฟ้า' }) as HTMLInputElement).checked).toBe(true));
    expect(queryByLabelText('ชื่อเพื่อนใหม่')).toBeNull();
  });
  it('friend paid tells who we owe', () => {
    const { getByLabelText, getByRole, getByTestId } = render(<QuickAdd />);
    type(getByLabelText('ยอดเงิน (บาท)'), '120');
    fireEvent.click(getByRole('button', { name: 'เพื่อนจ่ายแทน' }));
    fireEvent.click(getByRole('radio', { name: 'บอย' }));
    expect(getByTestId('qa-share').textContent).toBe('เราติดเงิน บอย฿120');
  });

  it('friend paid saves friend_paid without wallet', async () => {
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    type(getByLabelText('ยอดเงิน (บาท)'), '120');
    fireEvent.click(getByRole('button', { name: /เพื่อนจ่ายแทน/ }));
    expect((getByRole('button', { name: /เครื่องดื่ม/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(getByRole('radio', { name: 'บอย' }));
    fireEvent.click(getByRole('button', { name: /เครื่องดื่ม/ }));
    await waitFor(() => expect(saveTx).toHaveBeenCalled());
    const tx = lastTx();
    expect(tx).toMatchObject({ kind: 'friend_paid', amount: 12000, friendId: 'f2', categoryId: 'c-drink' });
    expect(tx.walletId).toBeUndefined();
  });

  it('uses savings wallet when spending savings', async () => {
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    type(getByLabelText('ยอดเงิน (บาท)'), '50');
    fireEvent.click(getByRole('button', { name: /ใช้เงินออม/ }));
    fireEvent.click(getByRole('button', { name: /เครื่องดื่ม/ }));
    await waitFor(() => expect(saveTx).toHaveBeenCalled());
    expect(lastTx()).toMatchObject({ kind: 'savings_spend', walletId: 'w-s' });
  });

  it('uses extra wallet when spending extra income', async () => {
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    type(getByLabelText('ยอดเงิน (บาท)'), '80');
    fireEvent.click(getByRole('button', { name: /ใช้รายได้พิเศษ/ }));
    fireEvent.click(getByRole('button', { name: /เครื่องดื่ม/ }));
    await waitFor(() => expect(saveTx).toHaveBeenCalled());
    expect(lastTx()).toMatchObject({ kind: 'extra_spend', walletId: 'w-e' });
  });

  it('lets the user pick which savings wallet when several exist', async () => {
    state.value = baseState({ wallets: [...baseState().wallets, { id: 'w-s2', name: 'ออม2', type: 'bank', role: 'savings', openingBalance: 0 }] });
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    type(getByLabelText('ยอดเงิน (บาท)'), '50');
    fireEvent.click(getByRole('button', { name: /ใช้เงินออม/ }));
    const sel = getByLabelText('ใช้จากกระเป๋า') as HTMLSelectElement;
    expect(sel.value).toBe('w-s');
    fireEvent.change(sel, { target: { value: 'w-s2' } });
    fireEvent.click(getByRole('button', { name: /เครื่องดื่ม/ }));
    await waitFor(() => expect(saveTx).toHaveBeenCalled());
    expect(lastTx()).toMatchObject({ kind: 'savings_spend', walletId: 'w-s2' });
  });

  it('defaults to the main extra wallet and lists only extra wallets', async () => {
    state.value = baseState({ wallets: [...baseState().wallets, { id: 'w-e2', name: 'พิเศษ2', type: 'bank', role: 'extra', openingBalance: 0 }] });
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    type(getByLabelText('ยอดเงิน (บาท)'), '80');
    fireEvent.click(getByRole('button', { name: /ใช้รายได้พิเศษ/ }));
    const sel = getByLabelText('ใช้จากกระเป๋า') as HTMLSelectElement;
    expect(Array.from(sel.options).map((o) => o.value)).toEqual(['w-e', 'w-e2']);
    fireEvent.click(getByRole('button', { name: /เครื่องดื่ม/ }));
    await waitFor(() => expect(saveTx).toHaveBeenCalled());
    expect(lastTx()).toMatchObject({ kind: 'extra_spend', walletId: 'w-e' });
  });

  it('shows no wallet picker with a single savings wallet', () => {
    const { getByRole, queryByLabelText } = render(<QuickAdd />);
    fireEvent.click(getByRole('button', { name: /ใช้เงินออม/ }));
    expect(queryByLabelText('ใช้จากกระเป๋า')).toBeNull();
  });

  it('resets expense mode when switching to income', async () => {
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    fireEvent.click(getByRole('button', { name: /เพื่อนจ่ายแทน/ }));
    fireEvent.click(getByRole('button', { name: 'รายรับ' }));
    type(getByLabelText('ยอดเงิน (บาท)'), '500');
    fireEvent.click(getByRole('button', { name: /เงินเดือน/ }));
    await waitFor(() => expect(saveTx).toHaveBeenCalled());
    expect(lastTx()).toMatchObject({ kind: 'income', walletId: 'w2' });
  });

  it('double tap saves only once', async () => {
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    type(getByLabelText('ยอดเงิน (บาท)'), '45');
    const b = getByRole('button', { name: /เครื่องดื่ม/ });
    fireEvent.click(b); fireEvent.click(b);
    await waitFor(() => expect(route.value).toBe('#/'));
    expect(saveTx).toHaveBeenCalledTimes(1);
  });

  it('default wallet follows the most recently created tx', () => {
    state.value = baseState({ txs: [
      { id: 'a', date: '2026-12-20', kind: 'expense', amount: 1, walletId: 'w1', createdAt: '2026-12-20T02:00:00Z' },
      { id: 'b', date: '2026-12-21', kind: 'expense', amount: 1, walletId: 'w2', createdAt: '2026-12-20T01:00:00Z' },
    ] });
    const { container } = render(<QuickAdd />);
    expect((container.querySelector('#qa-wallet') as HTMLSelectElement).value).toBe('w1');
  });

  it('saves income with incomeKind', async () => {
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    fireEvent.click(getByRole('button', { name: 'รายรับ' }));
    type(getByLabelText('ยอดเงิน (บาท)'), '15000');
    fireEvent.click(getByRole('button', { name: /เงินเดือน/ }));
    await waitFor(() => expect(saveTx).toHaveBeenCalled());
    expect(lastTx()).toMatchObject({ kind: 'income', amount: 1500000, incomeKind: 'salary', walletId: 'w2' });
  });

  it('opened from the goal page: transfer into that wallet, then back to the goal page', async () => {
    route.value = '#/add?to=w-s';
    const { container, getByText } = render(<QuickAdd />);
    expect(container.querySelector<HTMLSelectElement>('#qa-to')!.value).toBe('w-s');
    expect(container.querySelector('.qa-head a')!.getAttribute('href')).toBe('#/goal');
    type(container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!, '500');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(route.value).toBe('#/goal'));
    expect(lastTx()).toMatchObject({ kind: 'transfer', amount: 50000, toWalletId: 'w-s' });
  });
  it('transfer with fee saves one transfer tx', async () => {
    const { getByLabelText, getByRole } = render(<QuickAdd />);
    fireEvent.click(getByRole('button', { name: 'โอนย้าย' }));
    type(getByLabelText('ยอดเงิน (บาท)'), '1000');
    fireEvent.change(getByLabelText('โอนไปที่'), { target: { value: 'w-s' } });
    type(getByLabelText('ค่าธรรมเนียม (บาท ถ้ามี)'), '10');
    fireEvent.click(getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    expect(lastTx()).toMatchObject({ kind: 'transfer', amount: 100000, fee: 1000, walletId: 'w2', toWalletId: 'w-s' });
  });

  describe('category budgets', () => {
    const withCaps = (caps: unknown) => { const b = baseState(); state.value = { ...b, settings: { ...b.settings, categoryBudgets: caps as never }, txs: [{ ...b.txs[0], amount: 10000 }] }; };
    const hint = (c: { getAllByTestId: (x: string) => HTMLElement[] }) => c.getAllByTestId('cat').find((x) => x.textContent!.includes('มื้อหลัก'))!.querySelector('small')?.textContent;
    it('tells what is left, and by how much this amount would go over', () => {
      withCaps({ 'c-food': 30000 });
      const c = render(<QuickAdd />);
      expect(hint(c)).toBe('เหลือ ฿200');
      type(c.getByLabelText('ยอดเงิน (บาท)'), '250');
      expect(hint(c)).toBe('จะเกิน ฿50');
      fireEvent.click(c.getByRole('button', { name: 'หาร' }));
      fireEvent.click(c.getByRole('checkbox', { name: 'แนน' }));
      expect(hint(c)).toBe('เหลือ ฿200'); // ส่วนของเรา 125
    });
    it('says nothing without budgets, for another week, or when spending savings', () => {
      withCaps(undefined);
      const a = render(<QuickAdd />);
      expect(hint(a)).toBeUndefined();
      a.unmount();
      withCaps({ 'c-food': 30000 });
      const b = render(<QuickAdd />);
      type(b.getByLabelText('วันที่'), '2026-12-10');
      expect(hint(b)).toBeUndefined();
      type(b.getByLabelText('วันที่'), '2026-12-21');
      fireEvent.click(b.getByRole('button', { name: /ใช้เงินออม/ }));
      expect(hint(b)).toBeUndefined();
    });
    it('does not count the old amount of the record being edited', () => {
      withCaps({ 'c-food': 30000 });
      route.value = '#/add?edit=old';
      expect(hint(render(<QuickAdd />))).toBe('เหลือ ฿300');
    });
    it('still saves when over the budget', async () => {
      withCaps({ 'c-food': 100 });
      const { getByLabelText, getByText } = render(<QuickAdd />);
      type(getByLabelText('ยอดเงิน (บาท)'), '250');
      fireEvent.click(getByText('อาหาร›มื้อหลัก'));
      await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    });
  });

  describe('note', () => {
    it('is always there and optional, on every kind of record', () => {
      const { getByText, getByLabelText } = render(<QuickAdd />);
      for (const tab of ['รายจ่าย', 'รายรับ', 'โอนย้าย']) {
        fireEvent.click(getByText(tab));
        expect((getByLabelText('โน้ต (ไม่บังคับ)') as HTMLInputElement).getAttribute('maxlength')).toBe('200');
      }
    });
    it('saves a trimmed note on an expense category tap', async () => {
      const { getByText, getByLabelText } = render(<QuickAdd />);
      type(getByLabelText('ยอดเงิน (บาท)'), '50');
      type(getByLabelText('โน้ต (ไม่บังคับ)'), '  กาแฟกับพี่  ');
      fireEvent.click(getByText('อาหาร›มื้อหลัก'));
      await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
      expect(lastTx().note).toBe('กาแฟกับพี่');
    });
    it('does not save a note field when empty or blank', async () => {
      const { getByText, getByLabelText } = render(<QuickAdd />);
      type(getByLabelText('ยอดเงิน (บาท)'), '50');
      type(getByLabelText('โน้ต (ไม่บังคับ)'), '   ');
      fireEvent.click(getByText('อาหาร›มื้อหลัก'));
      await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
      expect('note' in lastTx()).toBe(false);
    });
    it('saves a note on income and transfer', async () => {
      const a = render(<QuickAdd />);
      fireEvent.click(a.getByText('รายรับ'));
      type(a.getByLabelText('ยอดเงิน (บาท)'), '900');
      type(a.getByLabelText('โน้ต (ไม่บังคับ)'), 'โบนัส');
      fireEvent.click(a.getAllByTestId('cat')[0]);
      await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
      expect(lastTx()).toMatchObject({ kind: 'income', note: 'โบนัส' });
      a.unmount();
      route.value = '#/add';
      const b = render(<QuickAdd />);
      fireEvent.click(b.getByText('โอนย้าย'));
      type(b.getByLabelText('ยอดเงิน (บาท)'), '1000');
      type(b.getByLabelText('โน้ต (ไม่บังคับ)'), 'ย้ายเงินออม');
      fireEvent.click(b.getByRole('button', { name: 'บันทึก' }));
      await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(2));
      expect(lastTx()).toMatchObject({ kind: 'transfer', note: 'ย้ายเงินออม' });
    });
    it('edit prefills the note and clearing it removes it', async () => {
      state.value = baseState({ txs: [{ id: 'n1', date: '2026-12-20', kind: 'expense', amount: 1000, walletId: 'w2', categoryId: 'c-meal', note: 'เดิม', createdAt: '2026-12-20T01:00:00Z' }] });
      route.value = '#/add?edit=n1';
      const { getByLabelText, getByText } = render(<QuickAdd />);
      const n = getByLabelText('โน้ต (ไม่บังคับ)') as HTMLInputElement;
      expect(n.value).toBe('เดิม');
      type(n, '');
      fireEvent.click(getByText('บันทึก (คงหมวดเดิม)'));
      await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
      expect('note' in lastTx()).toBe(false);
    });
  });

});
