import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { Friend, Tx } from '../core/types';

type Store = typeof import('./store');
let S: Store;
let server: Record<string, any[]>;
let calls: { action: string; table?: string; rows?: any[] }[];
let failWhen: (c: { action: string; table?: string }) => boolean;

function installFetch() {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
    expect(init.headers['Content-Type']).toBe('text/plain');
    const b = JSON.parse(init.body);
    calls.push({ action: b.action, table: b.table, rows: b.rows });
    if (failWhen(b)) throw new TypeError('network');
    if (b.action === 'upsert') {
      server[b.table] = [...(server[b.table] ?? []).filter((r) => !b.rows.some((n: any) => n.id === r.id)), ...b.rows];
      return new Response(JSON.stringify({ ok: true, count: b.rows.length }));
    }
    return new Response(JSON.stringify({ ok: true, data: { settings: {}, overrides: {}, wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [], ...server } }));
  }));
}

beforeEach(async () => {
  (globalThis as any).indexedDB = new IDBFactory();
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), clear: () => mem.clear() });
  localStorage.setItem('fin.apiUrl', 'https://example.test/exec');
  localStorage.setItem('fin.token', 't');
  server = {}; calls = []; failWhen = () => false;
  installFetch();
  vi.resetModules();
  S = await import('./store');
  await S.loadLocal();
});

const income = (o: Partial<Tx> = {}): Tx => ({ id: 'tx1', date: '2026-12-21', kind: 'income', amount: 100000, walletId: 'w1', incomeKind: 'salary', createdAt: '2026-12-21T00:00:00Z', ...o });
const friend = (id: string): Friend => ({ id, name: id, remindAfterDays: 7, remindEveryDays: 3 });

describe('store', () => {
  it('save offline queues and updates state immediately', async () => {
    await S.save('friends', friend('f1'));
    expect(S.state.value!.friends.map((f) => f.id)).toEqual(['f1']);
    expect(S.outboxCount.value).toBe(1);
    expect(calls).toHaveLength(0);
    await S.loadLocal(); // survives reload
    expect(S.state.value!.friends).toHaveLength(1);
  });

  it('sync failure keeps outbox; retry sends same ids', async () => {
    await S.save('friends', friend('f1'));
    failWhen = () => true;
    await S.sync();
    expect(S.outboxCount.value).toBe(1);
    expect(S.state.value!.friends).toHaveLength(1);
    failWhen = () => false;
    await S.sync();
    const ups = calls.filter((c) => c.action === 'upsert');
    expect(ups.map((c) => c.rows![0].id)).toEqual(['f1', 'f1']);
    expect(S.outboxCount.value).toBe(0);
  });

  it('saving income adds savings15 pending', async () => {
    await S.saveTx(income());
    const p = S.state.value!.pending.filter((x) => x.key === 'savings15:tx1');
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ amount: 15000, status: 'pending', toWalletId: 'w-savings' });
  });

  it('editing income amount updates its still-pending savings15; deleting income cancels it', async () => {
    await S.saveTx(income());
    await S.saveTx(income({ amount: 200000 }));
    let p = S.state.value!.pending.filter((x) => x.key === 'savings15:tx1');
    expect(p).toHaveLength(1);
    expect(p[0].amount).toBe(30000);
    await S.saveTx(income({ amount: 200000, deleted: true }));
    p = S.state.value!.pending.filter((x) => x.key === 'savings15:tx1');
    expect(p[0].status).toBe('cancelled');
  });

  it('done pendings are untouched when income is edited or deleted', async () => {
    await S.saveTx(income());
    const p = S.state.value!.pending.find((x) => x.key === 'savings15:tx1')!;
    await S.save('pending', { ...p, status: 'done' as const });
    await S.saveTx(income({ amount: 500000 }));
    await S.saveTx(income({ amount: 500000, deleted: true }));
    const q = S.state.value!.pending.find((x) => x.key === 'savings15:tx1')!;
    expect(q).toMatchObject({ status: 'done', amount: 15000 });
  });

  it('rows still in outbox survive a pull', async () => {
    await S.saveTx(income());
    await S.save('friends', friend('f-new'));
    failWhen = (c) => c.action === 'upsert' && c.table === 'friends';
    await S.sync();
    expect(S.outboxCount.value).toBe(1);
    expect(S.state.value!.friends.map((f) => f.id)).toContain('f-new');
    expect(S.state.value!.txs.map((t) => t.id)).toContain('tx1');
  });

  it('concurrent sync calls run once', async () => {
    await S.save('friends', friend('f1'));
    await Promise.all([S.sync(), S.sync(), S.sync()]);
    expect(calls.filter((c) => c.action === 'pull')).toHaveLength(1);
    expect(calls.filter((c) => c.action === 'upsert')).toHaveLength(1);
  });

  it('settings and overrides are saved and queued', async () => {
    await S.saveSetting('weeklyCeiling', 70000);
    await S.saveOverride('W:2026-12-27', 5000);
    expect(S.state.value!.settings.weeklyCeiling).toBe(70000);
    expect(S.state.value!.overrides['W:2026-12-27']).toBe(5000);
    await S.saveOverride('W:2026-12-27', null);
    expect(S.state.value!.overrides['W:2026-12-27']).toBeUndefined();
    expect(S.outboxCount.value).toBe(2);
  });

  it('callApi without config throws and sends no request', async () => {
    localStorage.clear();
    await expect(S.sync()).resolves.toBeUndefined();
    expect(calls).toHaveLength(0);
  });
});
