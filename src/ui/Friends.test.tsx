import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Friends } from './Friends';
import { state, discardLocal } from '../data/store';
import { friendBalances } from '../core/friends';
import { walletBalance } from '../core/wallets';
import type { AppState } from '../core/types';

const NOW = new Date('2026-12-21T05:00:00Z');
function baseState(): AppState {
  return {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {},
    wallets: [
      { id: 'w1', name: 'เงินสด', type: 'cash', role: 'normal', openingBalance: 500000 },
      { id: 'w2', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 100000 },
    ],
    categories: [],
    friends: [
      { id: 'f1', name: 'น้ำ', remindAfterDays: 3, remindEveryDays: 3 },
      { id: 'f2', name: 'บอส', remindAfterDays: 3, remindEveryDays: 3 },
    ],
    txs: [
      { id: 'e1', createdAt: '2026-12-10T01:00:00Z', date: '2026-12-10', kind: 'expense', amount: 30000, walletId: 'w1', splits: [{ friendId: 'f1', amount: 10000 }] },
      { id: 'p1', createdAt: '2026-12-11T01:00:00Z', date: '2026-12-11', kind: 'friend_paid', amount: 5000, friendId: 'f2' },
    ],
    bills: [], pending: [],
  };
}
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  state.value = baseState();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Friends', () => {
  it('shows net with direction in words', () => {
    const { getByText } = render(<Friends />);
    expect(getByText(/ติดเรา ฿100/)).toBeTruthy();
    expect(getByText(/เราติด ฿50/)).toBeTruthy();
  });

  it('partial settle reduces net', async () => {
    const { getAllByText, getByText, getByLabelText } = render(<Friends />);
    fireEvent.click(getAllByText('รับคืน')[0]);
    type(getByLabelText('ยอด (บาท)'), '40');
    fireEvent.change(getByLabelText('กระเป๋า'), { target: { value: 'w2' } });
    fireEvent.click(getByText('บันทึกรับคืน'));
    await waitFor(() => expect(state.value!.txs.some((x) => x.kind === 'settle_in')).toBe(true));
    const tx = state.value!.txs.find((x) => x.kind === 'settle_in')!;
    expect(tx).toMatchObject({ amount: 4000, friendId: 'f1', walletId: 'w2', date: '2026-12-21' });
    expect(friendBalances(state.value!).f1.net).toBe(6000);
    expect(walletBalance(state.value!, 'w2')).toBe(104000);
  });

  it('settle_out reduces what we owe', async () => {
    const { getAllByText, getByText, getByLabelText } = render(<Friends />);
    fireEvent.click(getAllByText('จ่ายคืน')[0]);
    type(getByLabelText('ยอด (บาท)'), '20');
    fireEvent.click(getByText('บันทึกจ่ายคืน'));
    await waitFor(() => expect(state.value!.txs.some((x) => x.kind === 'settle_out')).toBe(true));
    expect(friendBalances(state.value!).f2.net).toBe(-3000);
  });

  it('rejects bad amount without writing', () => {
    const { getAllByText, getByText, getByLabelText } = render(<Friends />);
    fireEvent.click(getAllByText('รับคืน')[0]);
    type(getByLabelText('ยอด (บาท)'), 'abc');
    fireEvent.click(getByText('บันทึกรับคืน'));
    expect(getByText('ยอดต้องเป็นตัวเลขมากกว่า 0')).toBeTruthy();
    expect(state.value!.txs).toHaveLength(2);
  });

  it('adds a friend with default reminder days', async () => {
    const { getByText, getByLabelText } = render(<Friends />);
    fireEvent.click(getByText('เพิ่มเพื่อน'));
    type(getByLabelText('ชื่อเพื่อน'), 'ฟ้า');
    expect((getByLabelText('เตือนทวงเมื่อค้างครบ (วัน)') as HTMLInputElement).value).toBe('3');
    fireEvent.click(getByText('บันทึกเพื่อน'));
    await waitFor(() => expect(state.value!.friends).toHaveLength(3));
    expect(state.value!.friends[2]).toMatchObject({ name: 'ฟ้า', remindAfterDays: 3, remindEveryDays: 3 });
  });

  it('shows history for a friend', () => {
    const { getAllByText, getByText } = render(<Friends />);
    fireEvent.click(getAllByText('ประวัติ')[0]);
    expect(getByText(/หารค่าใช้จ่าย/)).toBeTruthy();
  });

  it('offers only the owed direction', () => {
    state.value = { ...baseState(), friends: [...baseState().friends, { id: 'f3', name: 'ฟ้า', remindAfterDays: 3, remindEveryDays: 3 }] };
    const { getAllByText, getByText } = render(<Friends />);
    expect(getAllByText('รับคืน')).toHaveLength(1);
    expect(getAllByText('จ่ายคืน')).toHaveLength(1);
    expect(getByText('ไม่ค้างกัน')).toBeTruthy();
  });

  it('over-settle warns and needs a second confirm', async () => {
    const { getAllByText, getByText, getByLabelText } = render(<Friends />);
    fireEvent.click(getAllByText('รับคืน')[0]);
    type(getByLabelText('ยอด (บาท)'), '150');
    fireEvent.click(getByText('บันทึกรับคืน'));
    expect(getByText(/เกินที่ค้างอยู่/)).toBeTruthy();
    expect(state.value!.txs).toHaveLength(2);
    fireEvent.click(getByText('ยืนยัน บันทึกเกินยอดค้าง'));
    await waitFor(() => expect(state.value!.txs).toHaveLength(3));
    expect(friendBalances(state.value!).f1.net).toBe(-5000);
  });

  it('exact full settle saves directly', async () => {
    const { getAllByText, getByText } = render(<Friends />);
    fireEvent.click(getAllByText('รับคืน')[0]);
    fireEvent.click(getByText('บันทึกรับคืน'));
    await waitFor(() => expect(state.value!.txs).toHaveLength(3));
    expect(friendBalances(state.value!).f1.net).toBe(0);
  });
});
