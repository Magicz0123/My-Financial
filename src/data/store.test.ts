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
      const kf = b.table === 'settings' || b.table === 'overrides' ? 'key' : 'id';
      server[b.table] = [...(server[b.table] ?? []).filter((r) => !b.rows.some((n: any) => n[kf] === r[kf])), ...b.rows];
      return new Response(JSON.stringify({ ok: true, count: b.rows.length }));
    }
    // like the real backend: keyed tables become objects; empty override values are omitted
    const obj = (t: string, keep = (_v: any) => true) => Object.fromEntries((server[t] ?? []).filter((r) => keep(r.value)).map((r) => [r.key, r.value]));
    return new Response(JSON.stringify({ ok: true, data: { wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [], ...server, settings: obj('settings'), overrides: obj('overrides', (v) => v != null && v !== '') } }));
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
  it('discardLocal clears setup rows, settings, overrides and the outbox', async () => {
    await S.save('wallets', { id: 'w1', name: 'a', type: 'cash', role: 'normal', openingBalance: 0 });
    await S.saveSetting('weeklyCeiling', 100);
    await S.saveOverride('W:2026-12-27', 500);
    await S.discardLocal();
    expect(S.state.value!.wallets).toEqual([]);
    expect(S.state.value!.settings.weeklyCeiling).toBe(0);
    expect(S.state.value!.overrides).toEqual({});
    expect(S.outboxCount.value).toBe(0);
  });

  it('discardLocal refuses when unsynced non-setup data is queued', async () => {
    await S.save('wallets', { id: 'w1', name: 'a', type: 'cash', role: 'normal', openingBalance: 0 });
    await S.saveTx(income());
    await expect(S.discardLocal()).rejects.toThrow('unsynced data present');
    expect(S.outboxCount.value).toBeGreaterThan(1);
    expect(S.state.value!.txs).toHaveLength(1);
    expect(S.state.value!.wallets).toHaveLength(1);
  });

  it('discardLocal clears queued leftover transfers (regenerated deterministically)', async () => {
    await S.save('pending', { id: 'p1', key: 'leftover_week:2026-12-14', reason: 'leftover_week', toWalletId: 'w-s', amount: 500, status: 'pending', createdAt: '2026-12-21T00:00:00Z' });
    await S.discardLocal();
    expect(S.state.value!.pending).toEqual([]);
    expect(S.outboxCount.value).toBe(0);
  });

  it('discardLocal still refuses a queued savings15 transfer', async () => {
    await S.save('pending', { id: 'p2', key: 'savings15:tx1', reason: 'savings15', toWalletId: 'w-s', amount: 500, status: 'pending', createdAt: '2026-12-21T00:00:00Z' });
    await expect(S.discardLocal()).rejects.toThrow('unsynced data present');
    expect(S.state.value!.pending).toHaveLength(1);
    expect(S.outboxCount.value).toBe(1);
  });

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
    const ups = calls.filter((c) => c.action === 'upsert' && c.table === 'friends');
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

  describe('incomes written straight to the sheet by the iPhone widget (id wg-…)', () => {
    const settings = () => [{ key: 'savingsWalletId', value: 'w-savings' }, { key: 'extraWalletId', value: 'w-extra' }, { key: 'startDate', value: bkkToday() }, { key: 'weeklyCeiling', value: 100000 }];
    const bkkToday = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const wg = (o: Partial<Tx> = {}) => income({ id: 'wg-1', date: bkkToday(), ...o });
    const mine = () => S.state.value!.pending.filter((p) => p.key.endsWith(':wg-1')).sort((a, b) => a.key.localeCompare(b.key));

    it('get their waiting transfers after a pull, once, and the rows reach the server', async () => {
      server.settings = settings();
      server.txs = [wg({ incomeKind: 'extra' })];
      await S.sync();
      expect(mine()).toMatchObject([
        { id: 'wg-extra_rest:wg-1', amount: 85000, toWalletId: 'w-extra', fromWalletId: 'w1', status: 'pending' },
        { id: 'wg-savings15:wg-1', amount: 15000, toWalletId: 'w-savings', fromWalletId: 'w1', status: 'pending' },
      ]);
      await S.sync();
      expect(server.pending.filter((p) => p.key.endsWith(':wg-1'))).toHaveLength(2);
    });

    it('a transfer already made or refused is not created again', async () => {
      server.settings = settings();
      server.txs = [wg()];
      await S.sync();
      server.pending = server.pending.map((p) => ({ ...p, status: 'done' }));
      await S.sync();
      expect(mine()).toMatchObject([{ key: 'savings15:wg-1', status: 'done' }]);
    });

    it('undo in the widget cancels what still waits; nothing is made for a row undone before the first pull', async () => {
      server.settings = settings();
      server.txs = [wg()];
      await S.sync();
      server.txs = [wg({ deleted: true })];
      await S.sync();
      expect(mine()).toMatchObject([{ status: 'cancelled' }]);
      expect(server.pending.find((p) => p.key === 'savings15:wg-1').status).toBe('cancelled');
      server.txs = [wg({ id: 'wg-2', deleted: true })];
      await S.sync();
      expect(S.state.value!.pending.some((p) => p.key.endsWith(':wg-2'))).toBe(false);
    });

    it('other rows from the sheet are left alone', async () => {
      server.settings = settings();
      server.txs = [income({ date: bkkToday() }), wg({ kind: 'expense', incomeKind: undefined })];
      await S.sync();
      expect(S.state.value!.pending.filter((p) => p.reason === 'savings15')).toEqual([]);
    });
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

  it('editing an income into another kind cancels its open pendings; done ones stay', async () => {
    await S.saveTx(income({ incomeKind: 'extra' }));
    const extra = S.state.value!.pending.find((x) => x.key === 'extra_rest:tx1')!;
    await S.save('pending', { ...extra, status: 'done' as const });
    await S.saveTx(income({ kind: 'expense', incomeKind: undefined }));
    const byKey = (k: string) => S.state.value!.pending.find((x) => x.key === k)!;
    expect(byKey('savings15:tx1').status).toBe('cancelled');
    expect(byKey('extra_rest:tx1').status).toBe('done');
    await S.saveTx(income({ kind: 'transfer', incomeKind: undefined, toWalletId: 'w2' }));
    expect(byKey('savings15:tx1').status).toBe('cancelled');
  });

  it('rows still in outbox survive a pull', async () => {
    await S.saveTx(income());
    await S.save('friends', friend('f-new'));
    failWhen = (c) => c.action === 'upsert' && c.table === 'friends';
    await S.sync();
    expect(S.outboxCount.value).toBe(1); // friends only: startDate was sent after the pull
    expect(S.state.value!.friends.map((f) => f.id)).toContain('f-new');
    expect(S.state.value!.txs.map((t) => t.id)).toContain('tx1');
  });

  it('concurrent sync calls run once', async () => {
    await S.save('friends', friend('f1'));
    await Promise.all([S.sync(), S.sync(), S.sync()]);
    expect(calls.filter((c) => c.action === 'pull')).toHaveLength(1);
    expect(calls.filter((c) => c.action === 'upsert' && c.table === 'friends')).toHaveLength(1);
  });

  it('settings and overrides are saved and queued', async () => {
    await S.saveSetting('weeklyCeiling', 70000);
    await S.saveOverride('W:2026-12-27', 5000);
    expect(S.state.value!.settings.weeklyCeiling).toBe(70000);
    expect(S.state.value!.overrides['W:2026-12-27']).toBe(5000);
    await S.saveOverride('W:2026-12-27', null);
    expect(S.state.value!.overrides['W:2026-12-27']).toBeUndefined();
    expect(S.outboxCount.value).toBeGreaterThan(1);
  });

  it('a cleared override stays cleared across sync and pull', async () => {
    await S.saveOverride('W:2026-12-27', 5000);
    await S.sync();
    expect(S.state.value!.overrides['W:2026-12-27']).toBe(5000);
    await S.saveOverride('W:2026-12-27', null);
    await S.sync();
    expect('W:2026-12-27' in S.state.value!.overrides).toBe(false);
    await S.loadLocal();
    expect('W:2026-12-27' in S.state.value!.overrides).toBe(false);
  });

  it('startDate is persisted once and kept on later days', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-21T05:00:00Z'));
      vi.resetModules(); (globalThis as any).indexedDB = new IDBFactory();
      let T = await import('./store'); await T.loadLocal();
      expect(T.state.value!.settings.startDate).toBe('2026-12-21');
      vi.setSystemTime(new Date('2026-12-22T05:00:00Z'));
      vi.resetModules();
      T = await import('./store'); await T.loadLocal();
      expect(T.state.value!.settings.startDate).toBe('2026-12-21');
      await T.sync(); // server has none: local value is kept and sent
      expect(T.state.value!.settings.startDate).toBe('2026-12-21');
      expect(server.settings.find((r) => r.key === 'startDate').value).toBe('2026-12-21');
    } finally { vi.useRealTimers(); }
  });

  describe('leftover transfers', () => {
    const serverSettings = () => [
      { key: 'startDate', value: '2026-12-21' }, { key: 'weeklyCeiling', value: 210000 },
      { key: 'expectedSalary', value: 0 }, { key: 'savingsWalletId', value: 'w-savings' }, { key: 'extraWalletId', value: 'w-extra' },
    ];
    const leftovers = (rows: any[] | undefined) => (rows ?? []).filter((r) => r.key === 'leftover_week:2026-12-20');
    async function device(): Promise<Store> {
      (globalThis as any).indexedDB = new IDBFactory();
      vi.resetModules();
      const T: Store = await import('./store');
      await T.loadLocal();
      return T;
    }

    it('are not created on load or after a failed pull, only after a successful pull', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-12-28T05:00:00Z')); // Monday after the first week ended
        server.settings = serverSettings();
        const T = await device();
        await T.sync(); // learns settings from the server
        server.pending = []; // pretend nothing was created yet on the server side
        const raw: any = await (await import('idb')).openDB('fin');
        await raw.clear('pending'); await raw.clear('outbox'); raw.close();
        vi.resetModules();
        const U: Store = await import('./store');
        await U.loadLocal(); // stale local data, before any pull
        expect(U.state.value!.pending).toEqual([]);
        failWhen = (c) => c.action === 'pull';
        await U.sync();
        expect(U.state.value!.pending).toEqual([]);
        failWhen = () => false;
        await U.sync();
        expect(leftovers(U.state.value!.pending).map((p) => p.id)).toEqual(['lo-leftover_week:2026-12-20']);
      } finally { vi.useRealTimers(); }
    });

    it('two devices computing the same leftover end with one row on the server', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-12-28T05:00:00Z'));
        server.settings = serverSettings();
        const A = await device();
        const B = await device();
        await A.sync(); // A creates its leftover (not yet visible to B)
        await B.sync(); // B pulled before A's row arrived: computes the same leftover
        await A.sync(); await B.sync();
        expect(leftovers(server.pending)).toHaveLength(1);
        expect(leftovers(server.pending)[0]).toMatchObject({ id: 'lo-leftover_week:2026-12-20', amount: 153000, status: 'pending' });
      } finally { vi.useRealTimers(); }
    });
  });

  it('callApi without config throws and sends no request', async () => {
    localStorage.clear();
    await expect(S.sync()).resolves.toBeUndefined();
    expect(calls).toHaveLength(0);
  });
});
