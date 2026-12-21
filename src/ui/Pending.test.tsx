import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pending } from './Pending';
import * as store from '../data/store';
import { state, discardLocal } from '../data/store';
import { walletBalance } from '../core/wallets';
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
      { id: 'w1', name: 'เงินสด', type: 'cash', role: 'normal', openingBalance: 500000 },
      { id: 'w2', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 100000 },
      { id: 'w-s', name: 'ออม', type: 'bank', role: 'savings', openingBalance: 0 },
      { id: 'w-e', name: 'พิเศษ', type: 'bank', role: 'extra', openingBalance: 0 },
    ],
    categories: [], txs: [], friends: [], bills: [],
    pending: [
      { id: 'p1', key: 'savings15:x', reason: 'savings15', toWalletId: 'w-s', fromWalletId: 'w2', amount: 45000, status: 'pending', createdAt: '2026-12-20T01:00:00Z' },
      { id: 'p2', key: 'extra_rest:x', reason: 'extra_rest', toWalletId: 'w-e', amount: 20000, status: 'pending', createdAt: '2026-12-20T01:00:00Z' },
      { id: 'p3', key: 'savings15:y', reason: 'savings15', toWalletId: 'w-s', amount: 1, status: 'done', createdAt: '2026-12-10T01:00:00Z' },
    ],
    ...over,
  };
}
const saveTx = store.saveTx as unknown as ReturnType<typeof vi.fn>;
const save = store.save as unknown as ReturnType<typeof vi.fn>;
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
const pend = (id: string) => state.value!.pending.find((p) => p.id === id)!;

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  state.value = baseState();
  saveTx.mockClear(); save.mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Pending', () => {
  it('lists only open pending items', () => {
    const { getAllByText } = render(<Pending />);
    expect(getAllByText('โอนแล้ว')).toHaveLength(2);
  });

  it('marking pending done creates a transfer and changes balances', async () => {
    const { getAllByText, getByText, getByLabelText } = render(<Pending />);
    fireEvent.click(getAllByText('โอนแล้ว')[0]);
    expect((getByLabelText('โอนจากกระเป๋า') as HTMLSelectElement).value).toBe('w2');
    expect((getByLabelText('ยอดที่โอน (บาท)') as HTMLInputElement).value).toBe('450');
    fireEvent.click(getByText('ยืนยันโอนแล้ว'));
    await waitFor(() => expect(pend('p1').status).toBe('done'));
    const tx = state.value!.txs[0];
    expect(tx).toMatchObject({ kind: 'transfer', amount: 45000, walletId: 'w2', toWalletId: 'w-s', date: '2026-12-21' });
    expect(pend('p1').txId).toBe(tx.id);
    expect(walletBalance(state.value!, 'w2')).toBe(55000);
    expect(walletBalance(state.value!, 'w-s')).toBe(45000);
  });

  it('lets the user edit the amount and source', async () => {
    const { getAllByText, getByText, getByLabelText } = render(<Pending />);
    fireEvent.click(getAllByText('โอนแล้ว')[1]);
    fireEvent.change(getByLabelText('โอนจากกระเป๋า'), { target: { value: 'w1' } });
    type(getByLabelText('ยอดที่โอน (บาท)'), '150');
    fireEvent.click(getByText('ยืนยันโอนแล้ว'));
    await waitFor(() => expect(pend('p2').status).toBe('done'));
    expect(state.value!.txs[0]).toMatchObject({ amount: 15000, walletId: 'w1', toWalletId: 'w-e' });
  });

  it('cancelled pending creates nothing', async () => {
    const { getAllByText } = render(<Pending />);
    fireEvent.click(getAllByText('ยกเลิก')[0]);
    await waitFor(() => expect(pend('p1').status).toBe('cancelled'));
    expect(saveTx).not.toHaveBeenCalled();
    expect(state.value!.txs).toHaveLength(0);
    expect(walletBalance(state.value!, 'w-s')).toBe(0);
  });

  it('a pending never changes balances before it is done', () => {
    render(<Pending />);
    expect(walletBalance(state.value!, 'w-s')).toBe(0);
    expect(walletBalance(state.value!, 'w2')).toBe(100000);
  });

  it('double tap on confirm creates one transfer', async () => {
    const { getAllByText, getByText } = render(<Pending />);
    fireEvent.click(getAllByText('โอนแล้ว')[0]);
    const b = getByText('ยืนยันโอนแล้ว');
    fireEvent.click(b); fireEvent.click(b);
    await waitFor(() => expect(pend('p1').status).toBe('done'));
    expect(state.value!.txs).toHaveLength(1);
  });

  it('rejects zero or invalid amount', () => {
    const { getAllByText, getByText, getByLabelText } = render(<Pending />);
    fireEvent.click(getAllByText('โอนแล้ว')[0]);
    type(getByLabelText('ยอดที่โอน (บาท)'), '0');
    fireEvent.click(getByText('ยืนยันโอนแล้ว'));
    expect(getByText('ยอดต้องเป็นตัวเลขมากกว่า 0')).toBeTruthy();
    expect(saveTx).not.toHaveBeenCalled();
  });

  it('if closing the pending fails, tells the user; remount + tap again keeps exactly one transfer', async () => {
    const orig = save.getMockImplementation()!;
    save.mockImplementationOnce(async () => { throw new Error('idb'); });
    const first = render(<Pending />);
    fireEvent.click(first.getAllByText('โอนแล้ว')[0]);
    fireEvent.click(first.getByText('ยืนยันโอนแล้ว'));
    await first.findByText(/บันทึกการโอนแล้ว แต่ปิดรายการรอโอนไม่สำเร็จ/);
    expect(state.value!.txs).toHaveLength(1);
    expect(pend('p1').status).toBe('pending');
    first.unmount();
    save.mockImplementation(orig);
    const second = render(<Pending />);
    fireEvent.click(second.getAllByText('โอนแล้ว')[0]);
    fireEvent.click(second.getByText('ยืนยันโอนแล้ว'));
    await waitFor(() => expect(pend('p1').status).toBe('done'));
    expect(state.value!.txs).toHaveLength(1);
    expect(pend('p1').txId).toBe(state.value!.txs[0].id);
    expect(walletBalance(state.value!, 'w2')).toBe(55000);
  });

  it('retry after partial failure uses the edited amount (one transfer, overwritten)', async () => {
    const orig = save.getMockImplementation()!;
    save.mockImplementationOnce(async () => { throw new Error('idb'); });
    const first = render(<Pending />);
    fireEvent.click(first.getAllByText('โอนแล้ว')[0]);
    fireEvent.click(first.getByText('ยืนยันโอนแล้ว'));
    await first.findByText(/บันทึกการโอนแล้ว แต่ปิดรายการรอโอนไม่สำเร็จ/);
    first.unmount();
    save.mockImplementation(orig);
    const second = render(<Pending />);
    fireEvent.click(second.getAllByText('โอนแล้ว')[0]);
    fireEvent.input(second.getByLabelText('ยอดที่โอน (บาท)'), { target: { value: '150' } });
    fireEvent.click(second.getByText('ยืนยันโอนแล้ว'));
    await waitFor(() => expect(pend('p1').status).toBe('done'));
    expect(state.value!.txs).toHaveLength(1);
    expect(state.value!.txs[0].amount).toBe(15000);
    expect(walletBalance(state.value!, 'w2')).toBe(85000);
    expect(walletBalance(state.value!, 'w-s')).toBe(15000);
  });

  it('cancel is blocked when the transfer already exists (no orphan transfer)', async () => {
    const orig = save.getMockImplementation()!;
    save.mockImplementationOnce(async () => { throw new Error('idb'); });
    const first = render(<Pending />);
    fireEvent.click(first.getAllByText('โอนแล้ว')[0]);
    fireEvent.click(first.getByText('ยืนยันโอนแล้ว'));
    await first.findByText(/บันทึกการโอนแล้ว แต่ปิดรายการรอโอนไม่สำเร็จ/);
    first.unmount();
    save.mockImplementation(orig);
    const second = render(<Pending />);
    fireEvent.click(second.getAllByText('ยกเลิก')[0]);
    await second.findByText(/บันทึกการโอนไปแล้ว ยกเลิกไม่ได้/);
    expect(pend('p1').status).toBe('pending');
    expect(state.value!.txs).toHaveLength(1);
  });

  it('shows empty state', () => {
    state.value = baseState({ pending: [] });
    const { getByText } = render(<Pending />);
    expect(getByText('ไม่มีรายการรอโอน')).toBeTruthy();
  });
});
