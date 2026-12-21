import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Home } from './Home';
import * as store from '../data/store';
import { state, outboxCount, discardLocal } from '../data/store';
import type { AppState, Tx } from '../core/types';

vi.mock('../data/store', async (orig) => {
  const a: any = await orig();
  return { ...a, save: vi.fn(a.save) };
});

const NOW = new Date('2026-12-21T05:00:00Z'); // วันจันทร์ 21 ธ.ค. เวลาไทย
const mem = new Map<string, string>();

function baseState(over: Partial<AppState> = {}): AppState {
  return {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {}, wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [], ...over,
  };
}
const expense = (o: Partial<Tx> = {}): Tx => ({ id: 'e1', date: '2026-12-21', kind: 'expense', amount: 4500, walletId: 'w1', merchant: 'ข้าวมันไก่', createdAt: '2026-12-21T01:00:00Z', ...o });

beforeEach(async () => {
  await discardLocal().catch(() => {}); // เปิด DB ผ่าน store ก่อน (สร้าง schema)
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); } // ล้างคิวทุกชนิด (discardLocal ปฏิเสธคิวที่ไม่ใช่ของ Setup)
  await discardLocal();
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

  it('before a future startDate shows a calm start notice instead of budgets', () => {
    state.value = baseState({ settings: { ...baseState().settings, startDate: '2027-01-01' }, txs: [expense({ amount: 9999900 })] });
    const { getByText, queryByTestId, queryByText } = render(<Home />);
    expect(getByText('เริ่มใช้งาน 1 ม.ค. 2570')).toBeTruthy();
    expect(queryByTestId('shown')).toBeNull();
    expect(queryByText(/เงินเดือนคงเหลือ|เริ่มรอบเงินเดือน/)).toBeNull();
    expect(queryByText(/−|-฿/)).toBeNull();
    expect(getByText('ข้าวมันไก่')).toBeTruthy(); // today's list still shows
  });

  it('on the start date itself shows the budget', () => {
    vi.setSystemTime(new Date('2027-01-01T05:00:00Z'));
    state.value = baseState({ settings: { ...baseState().settings, startDate: '2027-01-01' }, txs: [] });
    const { getByTestId } = render(<Home />);
    expect(getByTestId('shown')).toBeTruthy();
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

});

describe('Setup', () => {
  const emptyPull = { ok: true, data: { wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [], settings: {}, overrides: {} } };
  let stored: Record<string, any[]> = {};
  const stubServer = (body: any = emptyPull) => { stored = {}; vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
    const b = JSON.parse(init.body);
    if (b.action === 'upsert') { stored[b.table] = [...(stored[b.table] ?? []), ...b.rows]; return new Response(JSON.stringify({ ok: true, count: b.rows.length })); }
    const kv = (t: string) => Object.fromEntries((stored[t] ?? []).map((r) => [r.key, r.value]));
    const d = body.data;
    return new Response(JSON.stringify({ ok: true, data: { ...d, ...(Object.keys(stored).length ? { wallets: stored.wallets ?? [], settings: kv('settings') } : {}) } }));
  })); };
  const fillValid = (q: ReturnType<typeof render>) => {
    fireEvent.input(q.getByLabelText('ที่อยู่ API (URL)'), { target: { value: 'https://x.test/exec' } });
    fireEvent.input(q.getByLabelText('โทเคน'), { target: { value: 'secret' } });
    fireEvent.input(q.getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)'), { target: { value: '1,412' } });
    fireEvent.input(q.getByLabelText('เงินเดือนที่คาดว่าจะได้ (บาท)'), { target: { value: '30000' } });
  };
  const submit = (q: ReturnType<typeof render>) => fireEvent.submit(q.getByRole('button', { name: 'เริ่มใช้งาน' }).closest('form')!);
  beforeEach(() => {
    localStorage.removeItem('fin.apiUrl'); localStorage.removeItem('fin.token');
    state.value = baseState(); stubServer();
  });

  it('adopts existing server data instead of overwriting it', async () => {
    stubServer({ ok: true, data: { ...emptyPull.data, settings: { startDate: '2026-01-05', weeklyCeiling: 99900, expectedSalary: 100, savingsWalletId: 'a', extraWalletId: 'b' }, wallets: [{ id: 'a', name: 'ออม', type: 'bank', role: 'savings', openingBalance: 0 }] } });
    const q = render(<Home />);
    fillValid(q); submit(q);
    await waitFor(() => expect(q.queryByLabelText('โทเคน')).toBeNull());
    expect(localStorage.getItem('fin.token')).toBe('secret');
    await waitFor(() => expect(state.value!.settings.startDate).toBe('2026-01-05'));
    expect(state.value!.settings.weeklyCeiling).toBe(99900);
    expect(state.value!.wallets.map((w) => w.id)).toEqual(['a']);
    const calls = (fetch as any).mock.calls.map((c: any) => JSON.parse(c[1].body).action);
    expect(calls).not.toContain('upsert');
  });

  it('first install over seeded wallets keeps the user setup and reuses seeded ids', async () => {
    stubServer({ ok: true, data: { ...emptyPull.data, wallets: [
      { id: 'w-savings', name: 'เงินออม', type: 'bank', role: 'savings', openingBalance: 0 },
      { id: 'w-extra', name: 'รายได้พิเศษ', type: 'bank', role: 'extra', openingBalance: 0 },
    ] } });
    const q = render(<Home />);
    fillValid(q);
    fireEvent.input(q.getAllByLabelText('ยอดตั้งต้น (บาท)')[2], { target: { value: '1000' } });
    submit(q);
    await waitFor(() => expect(q.queryByLabelText('โทเคน')).toBeNull());
    const s = state.value!;
    expect(s.settings.weeklyCeiling).toBe(141200);
    expect(s.settings.expectedSalary).toBe(3000000);
    expect(s.settings.savingsWalletId).toBe('w-savings');
    expect(s.settings.extraWalletId).toBe('w-extra');
    expect(s.wallets).toHaveLength(4);
    expect(s.wallets.filter((w) => w.role === 'savings').map((w) => w.id)).toEqual(['w-savings']);
    expect(s.wallets.filter((w) => w.role === 'extra').map((w) => w.id)).toEqual(['w-extra']);
    expect(s.wallets.find((w) => w.id === 'w-savings')!.name).toBe('บัญชีเงินออม');
    expect(s.wallets.find((w) => w.id === 'w-savings')!.openingBalance).toBe(100000);
  });

  it.each([
    ['non-https URL', (q: any) => fireEvent.input(q.getByLabelText('ที่อยู่ API (URL)'), { target: { value: 'http://x.test' } }), 'กรอกที่อยู่ API'],
    ['empty token', (q: any) => fireEvent.input(q.getByLabelText('โทเคน'), { target: { value: ' ' } }), 'กรอกโทเคน'],
    ['zero ceiling', (q: any) => fireEvent.input(q.getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)'), { target: { value: '0' } }), 'เพดานรายสัปดาห์'],
    ['invalid ceiling', (q: any) => fireEvent.input(q.getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)'), { target: { value: 'abc' } }), 'เพดานรายสัปดาห์'],
    ['invalid opening', (q: any) => fireEvent.input(q.getAllByLabelText('ยอดตั้งต้น (บาท)')[0], { target: { value: 'x1' } }), 'ยอดตั้งต้น'],
    ['missing savings wallet', (q: any) => fireEvent.click(q.getByRole('button', { name: /ลบกระเป๋า บัญชีเงินออม/ })), 'อย่างละใบพอดี'],
  ])('rejects %s', async (_n, mutate, msg) => {
    const q = render(<Home />);
    fillValid(q); mutate(q); submit(q);
    await waitFor(() => expect(q.getByRole('alert').textContent).toContain(msg));
    expect(localStorage.getItem('fin.token')).toBeNull();
    expect(state.value!.wallets).toHaveLength(0);
  });

  it('saves config, settings, both role wallet ids and wallets', async () => {
    const q = render(<Home />);
    fillValid(q);
    fireEvent.input(q.getAllByLabelText('ยอดตั้งต้น (บาท)')[0], { target: { value: '500' } });
    submit(q);
    await waitFor(() => expect(q.queryByLabelText('โทเคน')).toBeNull());
    const s = state.value!;
    expect(localStorage.getItem('fin.apiUrl')).toBe('https://x.test/exec');
    expect(s.settings.weeklyCeiling).toBe(141200);
    expect(s.settings.expectedSalary).toBe(3000000);
    expect(s.settings.startDate).toBe('2026-12-21');
    expect(s.wallets).toHaveLength(4);
    expect(s.settings.savingsWalletId).toBe(s.wallets.find((w) => w.role === 'savings')!.id);
    expect(s.settings.extraWalletId).toBe(s.wallets.find((w) => w.role === 'extra')!.id);
    expect(s.wallets.find((w) => w.role === 'normal')!.openingBalance).toBe(50000);
  });

  it('failed save leaves no config and a retry does not duplicate wallets', async () => {
    (store.save as any).mockImplementationOnce(async () => { throw new Error('idb'); });
    const q = render(<Home />);
    fillValid(q); submit(q);
    await waitFor(() => expect(q.getByRole('alert').textContent).toContain('บันทึกไม่สำเร็จ'));
    expect(localStorage.getItem('fin.apiUrl')).toBeNull();
    expect(localStorage.getItem('fin.token')).toBeNull();
    submit(q);
    await waitFor(() => expect(q.queryByLabelText('โทเคน')).toBeNull());
    expect(localStorage.getItem('fin.token')).toBe('secret');
    expect(state.value!.wallets).toHaveLength(4);
  });

  it('failed attempt then remount then retry leaves exactly the new wallets', async () => {
    let n = 0;
    const real = (store.save as any).getMockImplementation?.();
    (store.save as any).mockImplementation(async (...a: any[]) => {
      if (++n === 2) throw new Error('idb'); // กระเป๋าใบแรกถูกบันทึกแล้ว ใบที่สองล้ม
      return real ? real(...a) : (await vi.importActual<any>('../data/store')).save(...a);
    });
    const first = render(<Home />);
    fillValid(first); submit(first);
    await waitFor(() => expect(first.getByRole('alert').textContent).toContain('บันทึกไม่สำเร็จ'));
    expect(store.outboxCount.value).toBe(0);
    expect(state.value!.wallets).toEqual([]);
    const idb: any = await (await import('idb')).openDB('fin');
    expect(await idb.count('wallets')).toBe(0);
    expect(await idb.count('outbox')).toBe(0);
    idb.close();
    first.unmount();
    const q = render(<Home />); // key ใหม่ทั้งหมด
    fillValid(q); submit(q);
    await waitFor(() => expect(q.queryByLabelText('โทเคน')).toBeNull());
    const ids = state.value!.wallets.map((w) => w.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    const idb2: any = await (await import('idb')).openDB('fin');
    expect(await idb2.count('wallets')).toBe(4);
    idb2.close();
  });

  it('failed attempt then adopt path sends no upsert', async () => {
    (store.save as any).mockImplementationOnce(async () => { throw new Error('idb'); });
    const first = render(<Home />);
    fillValid(first); submit(first);
    await waitFor(() => expect(first.getByRole('alert').textContent).toContain('บันทึกไม่สำเร็จ'));
    first.unmount();
    stubServer({ ok: true, data: { ...emptyPull.data, settings: { startDate: '2026-01-05', weeklyCeiling: 99900 } } });
    const q = render(<Home />);
    fillValid(q); submit(q);
    await waitFor(() => expect(q.queryByLabelText('โทเคน')).toBeNull());
    await waitFor(() => expect(state.value!.settings.startDate).toBe('2026-01-05'));
    expect(state.value!.wallets).toHaveLength(0);
    expect((fetch as any).mock.calls.map((c: any) => JSON.parse(c[1].body).action)).not.toContain('upsert');
  });

  it('adopt path keeps config even if sync throws', async () => {
    stubServer({ ok: true, data: { ...emptyPull.data, settings: { startDate: '2026-01-05', weeklyCeiling: 99900 } } });
    const spy = vi.spyOn(store, 'sync').mockImplementation(async () => { throw new Error('boom'); });
    const q = render(<Home />);
    fillValid(q); submit(q);
    await waitFor(() => expect(q.queryByLabelText('โทเคน')).toBeNull());
    expect(q.queryByRole('alert')).toBeNull();
    expect(localStorage.getItem('fin.apiUrl')).toBe('https://x.test/exec');
    expect(localStorage.getItem('fin.token')).toBe('secret');
    spy.mockRestore();
  });

  it('unreachable server blocks setup without saving config', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network'); }));
    const q = render(<Home />);
    fillValid(q); submit(q);
    await waitFor(() => expect(q.getByRole('alert').textContent).toContain('เชื่อมต่อไม่สำเร็จ'));
    expect(localStorage.getItem('fin.token')).toBeNull();
  });
});
