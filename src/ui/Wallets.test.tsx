import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Wallets } from './Wallets';
import * as store from '../data/store';
import { state, discardLocal } from '../data/store';
import { walletBalance } from '../core/wallets';
import { weekStatus } from '../core/week';
import type { AppState } from '../core/types';

vi.mock('../data/store', async (orig) => {
  const a: any = await orig();
  return { ...a, saveTx: vi.fn(a.saveTx), save: vi.fn(a.save) };
});

const NOW = new Date('2026-12-21T05:00:00Z');
function baseState(over: Partial<AppState> = {}): AppState {
  return {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {},
    wallets: [
      { id: 'w1', name: 'เงินสด', type: 'cash', role: 'normal', openingBalance: 50000 },
      { id: 'w2', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 100000 },
      { id: 'w-s', name: 'ออม', type: 'bank', role: 'savings', openingBalance: 0 },
      { id: 'w-e', name: 'พิเศษ', type: 'bank', role: 'extra', openingBalance: 300000 },
      { id: 'w-old', name: 'เก่า', type: 'bank', role: 'normal', openingBalance: 999, archived: true },
    ],
    categories: [], txs: [], friends: [], bills: [], pending: [], ...over,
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
  saveTx.mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Wallets', () => {
  it('lists non-archived wallets with balances', () => {
    const { getByText, queryByText } = render(<Wallets />);
    expect(getByText('เงินสด')).toBeTruthy();
    expect(getByText('฿500')).toBeTruthy();
    expect(queryByText('เก่า')).toBeNull();
  });

  it('reconcile creates adjust for the difference', async () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), '420');
    fireEvent.click(getByText('บันทึกยอดจริง'));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    expect(lastTx()).toMatchObject({ kind: 'adjust', amount: -8000, walletId: 'w1', date: '2026-12-21' });
    await waitFor(() => expect(walletBalance(state.value!, 'w1')).toBe(42000));
  });

  it('reconcile with a higher actual balance creates a positive adjust', async () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), '620.50');
    fireEvent.click(getByText('บันทึกยอดจริง'));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    expect(lastTx()).toMatchObject({ kind: 'adjust', amount: 12050, walletId: 'w1' });
    await waitFor(() => expect(walletBalance(state.value!, 'w1')).toBe(62050));
  });

  it('reconcile accepts actual balance 0', async () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), '0');
    fireEvent.click(getByText('บันทึกยอดจริง'));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    expect(lastTx().amount).toBe(-50000);
    await waitFor(() => expect(walletBalance(state.value!, 'w1')).toBe(0));
  });

  it('reconcile with no difference creates nothing', async () => {
    const { getAllByText, getByLabelText, getByText, findByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), '500');
    fireEvent.click(getByText('บันทึกยอดจริง'));
    await findByText('ยอดตรงอยู่แล้ว ไม่ต้องปรับ');
    expect(saveTx).not.toHaveBeenCalled();
  });

  it('rejects an invalid actual balance', () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), 'abc');
    fireEvent.click(getByText('บันทึกยอดจริง'));
    expect(getByText('ยอดจริงต้องเป็นตัวเลข (0 ได้)')).toBeTruthy();
    expect(saveTx).not.toHaveBeenCalled();
  });

  it('double tap on reconcile saves once', async () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), '100');
    const b = getByText('บันทึกยอดจริง');
    fireEvent.click(b); fireEvent.click(b);
    await waitFor(() => expect(saveTx).toHaveBeenCalled());
    expect(saveTx).toHaveBeenCalledTimes(1);
  });

  it('topup from extra wallet raises this week budget', async () => {
    const { getByText, getByLabelText } = render(<Wallets />);
    const before = weekStatus(state.value!, NOW).budget;
    fireEvent.click(getByText('โอนเข้างบสัปดาห์นี้'));
    type(getByLabelText('ยอดที่โอน (บาท)'), '1,000');
    fireEvent.change(getByLabelText('เข้ากระเป๋า'), { target: { value: 'w2' } });
    fireEvent.click(getByText('โอนเข้างบ'));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    expect(lastTx()).toMatchObject({ kind: 'topup', amount: 100000, walletId: 'w-e', toWalletId: 'w2' });
    await waitFor(() => expect(walletBalance(state.value!, 'w-e')).toBe(200000));
    expect(weekStatus(state.value!, NOW).budget - before).toBe(100000);
    expect(walletBalance(state.value!, 'w2')).toBe(200000);
  });

  it('only the extra wallet offers the topup button', () => {
    const { getAllByText } = render(<Wallets />);
    expect(getAllByText('โอนเข้างบสัปดาห์นี้')).toHaveLength(1);
  });

  it('adds a wallet with opening balance 0', async () => {
    const save = store.save as unknown as ReturnType<typeof vi.fn>;
    const { getByText, getByLabelText } = render(<Wallets />);
    fireEvent.click(getByText('เพิ่มกระเป๋า'));
    type(getByLabelText('ชื่อกระเป๋า'), 'ทรูมันนี่');
    type(getByLabelText('ยอดตั้งต้น (บาท)'), '0');
    fireEvent.click(getByText('บันทึกกระเป๋า'));
    await waitFor(() => expect(state.value!.wallets.some((w) => w.name === 'ทรูมันนี่')).toBe(true));
    const w = state.value!.wallets.find((x) => x.name === 'ทรูมันนี่')!;
    expect(w).toMatchObject({ openingBalance: 0, role: 'normal', type: 'bank' });
    expect(save).toHaveBeenCalled();
  });

  it('edits a wallet name and opening balance', async () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('แก้ไข')[0]);
    type(getByLabelText('ชื่อกระเป๋า'), 'เงินสดใหม่');
    type(getByLabelText('ยอดตั้งต้น (บาท)'), '700');
    fireEvent.click(getByText('บันทึกกระเป๋า'));
    await waitFor(() => expect(state.value!.wallets.find((w) => w.id === 'w1')!.name).toBe('เงินสดใหม่'));
    expect(state.value!.wallets.find((w) => w.id === 'w1')!.openingBalance).toBe(70000);
  });

  it('shows spendable total excluding savings and extra', () => {
    const { getByText } = render(<Wallets />);
    // เงินสด 500 + กสิกร 1000; กระเป๋า archived (9.99) ไม่นับ
    expect(getByText(/ใช้ได้รวม/).textContent).toContain('฿1,500');
  });
});
