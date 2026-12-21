import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bills } from './Bills';
import { state, discardLocal } from '../data/store';
import { monthStatus } from '../core/month';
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
    categories: [{ id: 'c1', name: 'ค่าเช่า', emoji: '🏠', color: '#888', kind: 'expense' }],
    friends: [], txs: [], pending: [],
    bills: [{ id: 'b1', month: '2026-12', name: 'ค่าไฟ', estimate: 100000, dueDay: 25 }],
  };
}
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
const remaining = () => monthStatus(state.value!, NOW).remaining;

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  state.value = baseState();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function pay(r: ReturnType<typeof render>, actual: string) {
  fireEvent.click(r.getByText('จ่ายแล้ว', { selector: 'button' }));
  type(r.getByLabelText('ยอดที่จ่ายจริง (บาท)'), actual);
  fireEvent.click(r.getByText('บันทึกจ่ายแล้ว'));
  await waitFor(() => expect((r.getByText('ยกเลิกการจ่าย') as HTMLButtonElement).disabled).toBe(false));
}

describe('Bills', () => {
  it('adds a manual bill for the shown month', async () => {
    const r = render(<Bills />);
    fireEvent.click(r.getByText('เพิ่มบิล'));
    type(r.getByLabelText('ชื่อบิล'), 'เน็ต');
    type(r.getByLabelText('ยอดประมาณการ (บาท)'), '599');
    type(r.getByLabelText('วันตัดเงิน (1-31)'), '5');
    fireEvent.change(r.getByLabelText('หมวด'), { target: { value: 'c1' } });
    fireEvent.click(r.getByText('บันทึกบิล'));
    await waitFor(() => expect(state.value!.bills).toHaveLength(2));
    expect(state.value!.bills[1]).toMatchObject({ month: '2026-12', name: 'เน็ต', estimate: 59900, dueDay: 5, categoryId: 'c1' });
  });

  it('paying a bill with a different actual updates salary remaining by actual', async () => {
    const before = remaining();
    const r = render(<Bills />);
    await pay(r, '850');
    const b = state.value!.bills[0];
    const tx = state.value!.txs.find((x) => x.id === b.paidTxId)!;
    expect(tx).toMatchObject({ kind: 'bill', billId: 'b1', amount: 85000, walletId: 'w1', date: '2026-12-21' });
    expect(remaining()).toBe(before + 100000 - 85000);
  });

  it('unpaying a bill (delete its tx) returns it to estimate', async () => {
    const before = remaining();
    const r = render(<Bills />);
    await pay(r, '850');
    fireEvent.click(r.getByText('ยกเลิกการจ่าย'));
    await waitFor(() => expect((r.getByText('จ่ายแล้ว', { selector: 'button' }) as HTMLButtonElement).disabled).toBe(false));
    expect(state.value!.bills[0].paidTxId).toBeUndefined();
    expect(state.value!.txs[0].deleted).toBe(true);
    expect(remaining()).toBe(before);
  });

  it('re-paying after unpay reuses the same tx id (no duplicate money)', async () => {
    const r = render(<Bills />);
    await pay(r, '850');
    fireEvent.click(r.getByText('ยกเลิกการจ่าย'));
    await waitFor(() => expect((r.getByText('จ่ายแล้ว', { selector: 'button' }) as HTMLButtonElement).disabled).toBe(false));
    await pay(r, '900');
    expect(state.value!.txs).toHaveLength(1);
    expect(state.value!.txs[0]).toMatchObject({ amount: 90000 });
    expect(state.value!.txs[0].deleted).toBeFalsy();
  });

  it('switches month and shows that month only', () => {
    const r = render(<Bills />);
    fireEvent.click(r.getByText('เดือนถัดไป'));
    expect(r.queryByText('ค่าไฟ')).toBeNull();
    fireEvent.click(r.getByText('เดือนก่อน'));
    expect(r.getByText('ค่าไฟ')).toBeTruthy();
  });

  it('rejects bad actual without writing', () => {
    const r = render(<Bills />);
    fireEvent.click(r.getByText('จ่ายแล้ว', { selector: 'button' }));
    type(r.getByLabelText('ยอดที่จ่ายจริง (บาท)'), '');
    fireEvent.click(r.getByText('บันทึกจ่ายแล้ว'));
    expect(r.getByText('ยอดต้องเป็นตัวเลขมากกว่า 0')).toBeTruthy();
    expect(state.value!.txs).toHaveLength(0);
  });
});
