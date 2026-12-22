import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Transactions } from './Transactions';
import { QuickAdd } from './QuickAdd';
import { route } from './router';
import { state, discardLocal } from '../data/store';
import { weekStatus } from '../core/week';
import { walletBalance } from '../core/wallets';
import type { AppState } from '../core/types';

const NOW = new Date('2026-12-21T05:00:00Z'); // จันทร์ 21 ธ.ค. 2026 (เวลาไทย)
function baseState(): AppState {
  return {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {},
    wallets: [
      { id: 'w1', name: 'เงินสด', type: 'cash', role: 'normal', openingBalance: 500000 },
      { id: 'w-s', name: 'ออม', type: 'bank', role: 'savings', openingBalance: 0 },
      { id: 'w-e', name: 'พิเศษ', type: 'bank', role: 'extra', openingBalance: 0 },
    ],
    categories: [{ id: 'c1', name: 'อาหาร', emoji: '🍜', color: '#21754C', kind: 'expense' }],
    friends: [],
    txs: [
      { id: 'e1', createdAt: '2026-12-20T03:00:00Z', date: '2026-12-20', kind: 'expense', amount: 30000, walletId: 'w1', categoryId: 'c1', merchant: 'ร้านกาแฟ' },
      { id: 'e2', createdAt: '2026-12-21T03:00:00Z', date: '2026-12-21', kind: 'expense', amount: 5000, walletId: 'w1', categoryId: 'c1', merchant: 'ข้าวมันไก่' },
      { id: 'old', createdAt: '2026-12-02T03:00:00Z', date: '2026-12-02', kind: 'expense', amount: 1000, walletId: 'w1', categoryId: 'c1', merchant: 'น้ำเปล่า' },
      { id: 'gone', createdAt: '2026-12-03T03:00:00Z', date: '2026-12-03', kind: 'expense', amount: 9900, walletId: 'w1', merchant: 'ถูกลบแล้ว', deleted: true },
    ],
    bills: [], pending: [],
  };
}
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
const tx = (id: string) => state.value!.txs.find((x) => x.id === id)!;

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  state.value = baseState();
  route.value = '#/tx';
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Transactions', () => {
  it('lists live txs newest first, grouped by day, hiding deleted', () => {
    const { getAllByRole, queryByText, getAllByTestId } = render(<Transactions />);
    expect(queryByText('ถูกลบแล้ว')).toBeNull();
    const rows = getAllByTestId('tx-row').map((r) => r.textContent ?? '');
    expect(rows[0]).toContain('ข้าวมันไก่');
    expect(rows[1]).toContain('ร้านกาแฟ');
    expect(rows[2]).toContain('น้ำเปล่า');
    expect(getAllByRole('heading', { level: 2 })).toHaveLength(3);
  });

  it('editing a past tx updates today budget (same id, no second tx)', async () => {
    const before = weekStatus(state.value!, NOW).todayBudget;
    const { getByText, unmount } = render(<Transactions />);
    fireEvent.click(getByText('ร้านกาแฟ'));
    fireEvent.click(getByText('แก้ไข'));
    expect(route.value).toBe('#/add?edit=e1');
    unmount();

    const q = render(<QuickAdd />);
    expect((q.getByLabelText('ยอดเงิน (บาท)') as HTMLInputElement).value).toBe('300');
    type(q.getByLabelText('ยอดเงิน (บาท)'), '100');
    fireEvent.click(q.getByText('อาหาร'));
    await waitFor(() => expect(tx('e1').amount).toBe(10000));
    expect(state.value!.txs).toHaveLength(4);
    expect(tx('e1')).toMatchObject({ id: 'e1', createdAt: '2026-12-20T03:00:00Z', merchant: 'ร้านกาแฟ', date: '2026-12-20', walletId: 'w1' });
    expect(weekStatus(state.value!, NOW).todayBudget).toBeGreaterThan(before);
  });

  it('edit can keep the original category', async () => {
    route.value = '#/add?edit=e1';
    const q = render(<QuickAdd />);
    type(q.getByLabelText('ยอดเงิน (บาท)'), '120.50');
    fireEvent.click(q.getByText('บันทึก (คงหมวดเดิม)'));
    await waitFor(() => expect(tx('e1').amount).toBe(12050));
    expect(tx('e1').categoryId).toBe('c1');
    expect(state.value!.txs).toHaveLength(4);
  });

  it('refund links to original', async () => {
    const { getByText, getByLabelText } = render(<Transactions />);
    fireEvent.click(getByText('ร้านกาแฟ'));
    fireEvent.click(getByText('ร้านคืนเงิน'));
    expect((getByLabelText('ยอดที่ร้านคืน (บาท)') as HTMLInputElement).value).toBe('300');
    type(getByLabelText('ยอดที่ร้านคืน (บาท)'), '120');
    fireEvent.click(getByText('บันทึกเงินคืน'));
    await waitFor(() => expect(state.value!.txs.some((x) => x.kind === 'refund')).toBe(true));
    const r = state.value!.txs.find((x) => x.kind === 'refund')!;
    expect(r).toMatchObject({ refundOf: 'e1', amount: 12000, walletId: 'w1', categoryId: 'c1' });
    expect(walletBalance(state.value!, 'w1')).toBe(500000 - 30000 - 5000 - 1000 + 12000);
    expect(state.value!.txs).toHaveLength(5);
  });

  it('refuses a refund larger than what is left of the original', async () => {
    const { getByText, getByLabelText, findByText } = render(<Transactions />);
    fireEvent.click(getByText('ร้านกาแฟ'));
    fireEvent.click(getByText('ร้านคืนเงิน'));
    type(getByLabelText('ยอดที่ร้านคืน (บาท)'), '400');
    fireEvent.click(getByText('บันทึกเงินคืน'));
    await findByText(/คืนได้ไม่เกิน/);
    expect(state.value!.txs.some((x) => x.kind === 'refund')).toBe(false);
  });

  it('no refund action on non-expense rows', () => {
    state.value = { ...baseState(), txs: [{ id: 'i1', createdAt: '2026-12-21T01:00:00Z', date: '2026-12-21', kind: 'income', amount: 100000, walletId: 'w1', incomeKind: 'weekly' }] };
    const { getByText, queryByText } = render(<Transactions />);
    fireEvent.click(getByText('รายรับ'));
    expect(queryByText('ร้านคืนเงิน')).toBeNull();
    expect(queryByText('แก้ไข')).toBeTruthy();
  });

  it('delete is a confirmed soft-delete', async () => {
    const { getByText, queryByText } = render(<Transactions />);
    fireEvent.click(getByText('ร้านกาแฟ'));
    fireEvent.click(getByText('ลบ'));
    expect(tx('e1').deleted).toBeFalsy();
    fireEvent.click(getByText('ยืนยันลบรายการนี้'));
    await waitFor(() => expect(tx('e1').deleted).toBe(true));
    expect(queryByText('ร้านกาแฟ')).toBeNull();
    expect(state.value!.txs).toHaveLength(4);
  });

  it('deleting the transfer behind a done pending reopens that pending and reverts balances', async () => {
    state.value = {
      ...baseState(),
      txs: [{ id: 'pt-p1', createdAt: '2026-12-21T01:00:00Z', date: '2026-12-21', kind: 'transfer', amount: 45000, walletId: 'w1', toWalletId: 'w-s', merchant: 'โอนออม' }],
      pending: [{ id: 'p1', key: 'savings15:x', reason: 'savings15', toWalletId: 'w-s', fromWalletId: 'w1', amount: 45000, status: 'done', txId: 'pt-p1', createdAt: '2026-12-20T01:00:00Z' }],
    };
    expect(walletBalance(state.value!, 'w-s')).toBe(45000);
    const { getByText } = render(<Transactions />);
    fireEvent.click(getByText('โอนออม'));
    fireEvent.click(getByText('ลบ'));
    fireEvent.click(getByText('ยืนยันลบรายการนี้'));
    await waitFor(() => expect(state.value!.pending[0].status).toBe('pending'));
    expect(state.value!.pending[0].txId).toBeUndefined();
    expect(state.value!.txs[0].deleted).toBe(true);
    expect(walletBalance(state.value!, 'w-s')).toBe(0);
    expect(walletBalance(state.value!, 'w1')).toBe(500000);
  });

  it('refund of a split expense defaults to and is capped at own share', async () => {
    state.value = {
      ...baseState(),
      friends: [{ id: 'f1', name: 'น้ำ', remindAfterDays: 3, remindEveryDays: 3 }, { id: 'f2', name: 'บอส', remindAfterDays: 3, remindEveryDays: 3 }],
      txs: [{ id: 's1', createdAt: '2026-12-21T01:00:00Z', date: '2026-12-21', kind: 'expense', amount: 60000, walletId: 'w1', merchant: 'หมูกระทะ', splits: [{ friendId: 'f1', amount: 20000 }, { friendId: 'f2', amount: 20000 }] }],
    };
    const { getByText, getByLabelText, findByText } = render(<Transactions />);
    fireEvent.click(getByText('หมูกระทะ'));
    fireEvent.click(getByText('ร้านคืนเงิน'));
    expect((getByLabelText('ยอดที่ร้านคืน (บาท)') as HTMLInputElement).value).toBe('200');
    expect(getByText(/เฉพาะส่วนของเรา/)).toBeTruthy();
    type(getByLabelText('ยอดที่ร้านคืน (บาท)'), '300');
    fireEvent.click(getByText('บันทึกเงินคืน'));
    await findByText(/คืนได้ไม่เกิน/);
    expect(state.value!.txs.some((x) => x.kind === 'refund')).toBe(false);
  });

  it('shows the note as a muted line when present, escaped as text', () => {
    state.value = { ...baseState(), txs: [{ id: 'n', createdAt: '2026-12-21T03:00:00Z', date: '2026-12-21', kind: 'expense', amount: 5000, walletId: 'w1', categoryId: 'c1', note: '<b>ฝากซื้อ</b>' }] };
    const { container, getByText } = render(<Transactions />);
    getByText('<b>ฝากซื้อ</b>');
    expect(container.querySelector('b')).toBeNull();
  });
  it('shows no note line when there is none', () => {
    const { container } = render(<Transactions />);
    expect(container.querySelector('.tx-note')).toBeNull();
  });

});
