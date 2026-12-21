import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Setup } from './Setup';
import * as store from '../data/store';
import { discardLocal, state } from '../data/store';

vi.mock('../data/store', async (orig) => {
  const a: any = await orig();
  return { ...a, sync: vi.fn(async () => {}) };
});

const NOW = new Date('2026-12-21T05:00:00Z'); // 21 ธ.ค. 2569 เวลาไทย
const sync = store.sync as unknown as ReturnType<typeof vi.fn>;
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
let serverSettings: Record<string, unknown>;

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  serverSettings = {};
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    ok: true, data: { wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [], settings: serverSettings, overrides: {} },
  }))));
  sync.mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function fillConnection(c: ReturnType<typeof render>) {
  type(c.getByLabelText('ที่อยู่ API (URL)'), 'https://example.test/exec');
  type(c.getByLabelText('โทเคน'), 'tok');
}

describe('Setup', () => {
  it('a second device adopts the server data with the budget fields left empty', async () => {
    serverSettings = { startDate: '2027-01-01', weeklyCeiling: 210000 };
    const c = render(<Setup />);
    fillConnection(c);
    fireEvent.click(c.getByText('เริ่มใช้งาน'));
    await waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
    expect(c.queryByRole('alert')).toBeNull();
    expect(localStorage.getItem('fin.apiUrl')).toBe('https://example.test/exec');
    expect(localStorage.getItem('fin.token')).toBe('tok');
    expect(state.value!.wallets).toEqual([]); // nothing written over the server
  });

  it('a new server still requires the weekly ceiling (checked after the pull) and keeps no config', async () => {
    const c = render(<Setup />);
    fillConnection(c);
    fireEvent.click(c.getByText('เริ่มใช้งาน'));
    await c.findByText('กรอกเพดานรายสัปดาห์เป็นตัวเลขมากกว่า 0');
    expect(localStorage.getItem('fin.apiUrl')).toBeNull();
    expect(sync).not.toHaveBeenCalled();
  });

  it('start date defaults to today (Bangkok) and accepts a future date', async () => {
    const c = render(<Setup />);
    const start = c.getByLabelText('วันเริ่มนับงบ') as HTMLInputElement;
    expect(start.value).toBe('2026-12-21');
    fillConnection(c);
    type(c.getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)'), '1500');
    type(c.getByLabelText('เงินเดือนที่คาดว่าจะได้ (บาท)'), '30000');
    type(start, '2027-01-01');
    fireEvent.click(c.getByText('เริ่มใช้งาน'));
    await waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
    expect(state.value!.settings.startDate).toBe('2027-01-01');
    expect(state.value!.settings.weeklyCeiling).toBe(150000);
    expect(localStorage.getItem('fin.token')).toBe('tok');
  });

  it('rejects an invalid start date on a new server', async () => {
    const c = render(<Setup />);
    fillConnection(c);
    type(c.getByLabelText('เพดานใช้จ่ายรายสัปดาห์ (บาท)'), '1500');
    type(c.getByLabelText('เงินเดือนที่คาดว่าจะได้ (บาท)'), '0');
    type(c.getByLabelText('วันเริ่มนับงบ'), '');
    fireEvent.click(c.getByText('เริ่มใช้งาน'));
    await c.findByText('เลือกวันเริ่มนับงบให้ถูกต้อง');
    expect(localStorage.getItem('fin.apiUrl')).toBeNull();
  });

  it('checks URL and token before contacting the server', async () => {
    const c = render(<Setup />);
    type(c.getByLabelText('ที่อยู่ API (URL)'), 'http://x');
    fireEvent.click(c.getByText('เริ่มใช้งาน'));
    await c.findByText('กรอกที่อยู่ API ที่ขึ้นต้นด้วย https://');
    expect(fetch).not.toHaveBeenCalled();
  });
});
