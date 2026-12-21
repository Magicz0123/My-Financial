import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Home } from './Home';
import { state, outboxCount } from '../data/store';
import type { AppState, Tx } from '../core/types';

const NOW = new Date('2026-12-21T05:00:00Z'); // วันจันทร์ 21 ธ.ค. เวลาไทย
const mem = new Map<string, string>();

function baseState(over: Partial<AppState> = {}): AppState {
  return {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {}, wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [], ...over,
  };
}
const expense = (o: Partial<Tx> = {}): Tx => ({ id: 'e1', date: '2026-12-21', kind: 'expense', amount: 4500, walletId: 'w1', merchant: 'ข้าวมันไก่', createdAt: '2026-12-21T01:00:00Z', ...o });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  mem.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network'); }));
  localStorage.setItem('fin.apiUrl', 'https://example.test/exec');
  localStorage.setItem('fin.token', 't');
  outboxCount.value = 0;
  state.value = baseState({ txs: [expense()] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Home', () => {
  it('shows remaining today in big number', () => {
    const { getByTestId, getByText } = render(<Home />);
    expect(getByTestId('shown').textContent).toBe('฿155');
    expect(getByText(/งบวันนี้ ฿200/)).toBeTruthy();
    expect(getByText(/อีก 6 วัน/)).toBeTruthy();
  });

  it('shows salary card placeholder before the salary pool starts and still lists unpaid bills', () => {
    state.value = baseState({
      settings: { ...baseState().settings, startDate: '2026-12-14' },
      bills: [{ id: 'b1', month: '2026-12', name: 'ค่าเน็ต', estimate: 59900, dueDay: 23 }],
    });
    const { getByText } = render(<Home />);
    expect(getByText('เริ่มรอบเงินเดือน 1 ม.ค.')).toBeTruthy();
    expect(getByText(/ค่าเน็ต/)).toBeTruthy();
    expect(getByText(/ตัดอีก 2 วัน/)).toBeTruthy();
  });

  it('shows the salary remaining once started', () => {
    const { getByText } = render(<Home />);
    expect(getByText(/เงินเดือนคงเหลือ/)).toBeTruthy();
  });

  it('shows pending transfer count', () => {
    const p = (id: string, status: 'pending' | 'done') => ({ id, key: id, reason: 'savings15' as const, toWalletId: 'w-s', amount: 100, status, createdAt: '2026-12-21T00:00:00Z' });
    state.value = baseState({ pending: [p('p1', 'pending'), p('p2', 'pending'), p('p3', 'done')] });
    const { getByText } = render(<Home />);
    expect(getByText('รอโอน 2 รายการ')).toBeTruthy();
  });

  it('shows friend balances and today list', () => {
    state.value = baseState({
      friends: [{ id: 'f1', name: 'มิ้น', remindAfterDays: 7, remindEveryDays: 3 }],
      txs: [expense({ splits: [{ friendId: 'f1', amount: 1000 }] })],
    });
    const { getByText } = render(<Home />);
    expect(getByText(/เพื่อนติดเรา ฿10/)).toBeTruthy();
    expect(getByText('ข้าวมันไก่')).toBeTruthy();
  });

  it('shows calm over-budget line', () => {
    state.value = baseState({ txs: [expense({ amount: 30000 })] });
    const { getByTestId, getByText } = render(<Home />);
    expect(getByTestId('shown').textContent).toBe('-฿100');
    expect(getByText(/เกินมา ฿100/)).toBeTruthy();
  });

  it('shows sync status from the outbox', () => {
    outboxCount.value = 3;
    const { getByText } = render(<Home />);
    expect(getByText(/รอซิงก์ 3 รายการ/)).toBeTruthy();
  });

  it('shows setup when not configured', () => {
    localStorage.removeItem('fin.apiUrl');
    const { getByLabelText } = render(<Home />);
    expect(getByLabelText('ที่อยู่ API (URL)')).toBeTruthy();
    expect(getByLabelText('โทเคน')).toBeTruthy();
  });

  it('setup saves config, settings and wallets', async () => {
    localStorage.removeItem('fin.apiUrl');
    localStorage.removeItem('fin.token');
    state.value = baseState();
    const { getByLabelText, getByRole, getAllByLabelText } = render(<Home />);
    fireEvent.input(getByLabelText('ที่อยู่ API (URL)'), { target: { value: 'https://x.test/exec' } });
    fireEvent.input(getByLabelText('โทเคน'), { target: { value: 'secret' } });
    fireEvent.input(getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)'), { target: { value: '1,412' } });
    fireEvent.input(getByLabelText('เงินเดือนที่คาดว่าจะได้ (บาท)'), { target: { value: '30000' } });
    fireEvent.input(getAllByLabelText('ยอดตั้งต้น (บาท)')[0], { target: { value: '500' } });
    fireEvent.submit(getByRole('button', { name: 'เริ่มใช้งาน' }).closest('form')!);
    await waitFor(() => expect(localStorage.getItem('fin.token')).toBe('secret'));
    await waitFor(() => expect(state.value!.wallets).toHaveLength(4));
    expect(state.value!.settings.weeklyCeiling).toBe(141200);
    const s = state.value!;
    expect(localStorage.getItem('fin.apiUrl')).toBe('https://x.test/exec');
    expect(s.settings.expectedSalary).toBe(3000000);
    expect(s.settings.startDate).toBe('2026-12-21');
    const sav = s.wallets.find((w) => w.role === 'savings')!;
    const ext = s.wallets.find((w) => w.role === 'extra')!;
    expect(s.settings.savingsWalletId).toBe(sav.id);
    expect(s.settings.extraWalletId).toBe(ext.id);
    expect(s.wallets.find((w) => w.role === 'normal')!.openingBalance).toBe(50000);
  });
});
