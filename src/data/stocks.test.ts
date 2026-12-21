import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import type { Wallet } from '../core/types';
import type { InboxItem, StockEvent } from '../stocks/types';

type Store = typeof import('./store');
type Stocks = typeof import('./stocks');
let S: Store;
let K: Stocks;
let mem: Map<string, string>;
let calls: any[];
/** handler for non-sync actions; return the JSON body */
let handler: (b: any) => any;

function installFetch() {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
    const b = JSON.parse(init.body);
    calls.push(b);
    if (b.action === 'upsert') return new Response(JSON.stringify({ ok: true, count: b.rows.length }));
    return new Response(JSON.stringify(handler(b)));
  }));
}

async function boot(seed?: () => Promise<void>) {
  (globalThis as any).indexedDB = new IDBFactory();
  if (seed) await seed();
  vi.resetModules();
  S = await import('./store');
  K = await import('./stocks');
  await S.loadLocal();
}

beforeEach(async () => {
  mem = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(),
  });
  localStorage.setItem('fin.apiUrl', 'https://example.test/exec');
  localStorage.setItem('fin.token', 't');
  calls = [];
  handler = () => ({ ok: false, error: 'bad_request' });
  installFetch();
  await boot();
});

const wallet = (id: string, role: Wallet['role'], o: Partial<Wallet> = {}): Wallet => ({ id, name: id, type: 'bank', role, openingBalance: 0, ...o });
const ev = (o: Partial<StockEvent> = {}): StockEvent => ({ id: 'x', date: '2026-12-20', kind: 'buy', createdAt: '2026-12-20T00:00:00Z', ...o });
const inbox = (id: string, draft: Partial<StockEvent> = {}): InboxItem => ({ id, createdAt: '2026-12-20T00:00:00Z', status: 'review', draft, warnings: [], imageHash: 'h-' + id });

async function withWallets() {
  await S.save('wallets', wallet('w-bank', 'normal'));
  await S.save('wallets', wallet('w-dime', 'investment'));
}

describe('stocks data layer', () => {
  it('confirm twice creates one event', async () => {
    const item = inbox('i1');
    await S.save('stock_inbox', item);
    const edited = ev({ kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '0.0153334', amount: '2.86' });
    await K.confirmInbox(item, edited);
    await K.confirmInbox(item, edited);
    const evs = S.stockEvents.value.filter((e) => !e.deleted);
    expect(evs).toHaveLength(1);
    expect(evs[0].id).toBe('se-i1');
    expect(evs[0].shares).toBe('0.0153334');
    expect(S.stockInbox.value.find((x) => x.id === 'i1')!.status).toBe('confirmed');
    expect(S.state.value!.txs).toHaveLength(0);
  });

  it('deposit confirm creates a transfer, not an expense', async () => {
    await withWallets();
    const item = inbox('i2');
    await K.confirmInbox(item, ev({ kind: 'deposit', thb: '1000.505', walletId: 'w-bank' }));
    await K.confirmInbox(item, ev({ kind: 'deposit', thb: '1000.505', walletId: 'w-bank' }));
    const txs = S.state.value!.txs;
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ id: 'st-se-i2', kind: 'transfer', amount: 100051, walletId: 'w-bank', toWalletId: 'w-dime' });
    expect(S.state.value!.pending).toHaveLength(0);

    await K.confirmInbox(inbox('i3'), ev({ kind: 'withdraw', thb: '50', walletId: 'w-bank' }));
    const w = S.state.value!.txs.find((t) => t.id === 'st-se-i3')!;
    expect(w).toMatchObject({ kind: 'transfer', amount: 5000, walletId: 'w-dime', toWalletId: 'w-bank' });
  });

  it('deposit confirm without an investment wallet is blocked with a Thai message and saves nothing', async () => {
    await S.save('wallets', wallet('w-bank', 'normal'));
    await expect(K.confirmInbox(inbox('i4'), ev({ kind: 'deposit', thb: '10', walletId: 'w-bank' }))).rejects.toThrow(/ลงทุน/);
    expect(S.stockEvents.value).toHaveLength(0);
    expect(S.state.value!.txs).toHaveLength(0);
  });

  it('dividend does not create savings15 pending', async () => {
    await withWallets();
    await K.confirmInbox(inbox('i5'), ev({ kind: 'dividend', market: 'US', symbol: 'NASDAQ:AAPL', net: '0.85', walletId: 'w-bank' }));
    expect(S.state.value!.txs).toHaveLength(0);
    expect(S.state.value!.pending).toHaveLength(0);
    expect(S.stockEvents.value).toHaveLength(1);
  });

  it('duplicate orderRef is detected', async () => {
    await K.saveStockEvent(ev({ id: 'e1', orderRef: 'ORD-1', symbol: 'PTT', shares: '100', amount: '3400' }));
    expect(K.isDuplicate({ orderRef: 'ORD-1', kind: 'buy', date: '2026-12-01' })?.id).toBe('e1');
    expect(K.isDuplicate({ orderRef: 'ORD-2', kind: 'buy', symbol: 'PTT', shares: '100', amount: '3400', date: '2026-12-20' })).toBeNull();
    // fallback hash when there is no orderRef (decimals compared exactly, trailing zeros ignored)
    await K.saveStockEvent(ev({ id: 'e2', symbol: 'SCB', shares: '10', amount: '1000', date: '2026-12-19' }));
    expect(K.isDuplicate({ kind: 'buy', symbol: 'SCB', shares: '10.0', amount: '1000.00', date: '2026-12-19' })?.id).toBe('e2');
    expect(K.isDuplicate({ kind: 'buy', symbol: 'SCB', shares: '11', amount: '1000', date: '2026-12-19' })).toBeNull();
    // deleted events and the event itself never count
    await K.saveStockEvent(ev({ id: 'e1', orderRef: 'ORD-1', deleted: true }));
    expect(K.isDuplicate({ orderRef: 'ORD-1', kind: 'buy', date: '2026-12-01' })).toBeNull();
    expect(K.isDuplicate({ id: 'e2', kind: 'buy', symbol: 'SCB', shares: '10', amount: '1000', date: '2026-12-19' })).toBeNull();
  });

  it('old IDB version upgrades without losing phase-1 data', async () => {
    await boot(async () => {
      const old = await openDB('fin', 1, {
        upgrade(d) {
          for (const t of ['wallets', 'categories', 'txs', 'friends', 'bills', 'pending']) d.createObjectStore(t, { keyPath: 'id' });
          for (const t of ['settings', 'overrides']) d.createObjectStore(t, { keyPath: 'key' });
          d.createObjectStore('outbox', { keyPath: 'k' });
        },
      });
      await old.put('wallets', wallet('w1', 'normal', { openingBalance: 1234 }));
      await old.put('txs', { id: 't1', date: '2026-12-01', kind: 'expense', amount: 500, walletId: 'w1', createdAt: 'x' });
      await old.put('friends', { id: 'f1', name: 'f', remindAfterDays: 7, remindEveryDays: 3 });
      await old.put('settings', { key: 'weeklyCeiling', value: 70000 });
      await old.put('overrides', { key: 'W:2026-12-27', value: 500 });
      await old.put('outbox', { k: 'txs:t1', table: 'txs', row: { id: 't1' }, seq: 1 });
      old.close();
    });
    const s = S.state.value!;
    expect(s.wallets.map((w) => w.openingBalance)).toEqual([1234]);
    expect(s.txs.map((t) => t.id)).toEqual(['t1']);
    expect(s.friends).toHaveLength(1);
    expect(s.settings.weeklyCeiling).toBe(70000);
    expect(s.overrides['W:2026-12-27']).toBe(500);
    expect(S.outboxCount.value).toBe(1);
    // new stores exist and work
    await K.saveStockEvent(ev({ id: 'e9' }));
    await S.loadLocal();
    expect(S.stockEvents.value.map((e) => e.id)).toEqual(['e9']);
    expect(S.state.value!.txs).toHaveLength(1);
  });

  it('stock rows sync like phase-1 tables and survive a pull', async () => {
    await K.saveStockEvent(ev({ id: 'e1' }));
    handler = (b) => b.action === 'pull'
      ? { ok: true, data: { wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [], settings: {}, overrides: {},
          stock_events: [ev({ id: 'e1' }), ev({ id: 'e2' })], stock_inbox: [inbox('i1')] } }
      : { ok: false, error: 'bad_request' };
    await S.sync();
    expect(calls.some((c) => c.action === 'upsert' && c.table === 'stock_events' && c.rows[0].id === 'e1')).toBe(true);
    expect(S.outboxCount.value).toBe(0);
    expect(S.stockEvents.value.map((e) => e.id).sort()).toEqual(['e1', 'e2']);
    expect(S.stockInbox.value.map((e) => e.id)).toEqual(['i1']);
  });

  it('investment wallet is excluded from spendable total', async () => {
    const { spendableTotal } = await import('../core/wallets');
    await S.save('wallets', wallet('w-bank', 'normal', { openingBalance: 1000 }));
    await S.save('wallets', wallet('w-dime', 'investment', { openingBalance: 99999 }));
    expect(spendableTotal(S.state.value!)).toBe(1000);
  });

  it('discardLocal refuses when unsynced stock rows are queued', async () => {
    await S.save('wallets', wallet('w1', 'normal'));
    await K.saveStockEvent(ev({ id: 'e1' }));
    await expect(S.discardLocal()).rejects.toThrow('unsynced data present');
    expect(S.stockEvents.value).toHaveLength(1);
    await S.save('stock_inbox', inbox('i1'));
    await expect(S.discardLocal()).rejects.toThrow('unsynced data present');
  });

  it('uploads in batches of at most 4 and retries busy and partial responses', async () => {
    const resize = vi.fn(async (f: File) => ({ mime: 'image/jpeg', base64: 'b64-' + f.name }));
    const sleep = vi.fn(async () => undefined);
    const files = Array.from({ length: 9 }, (_, i) => new File(['x'], `f${i}.png`, { type: 'image/png' }));
    let n = 0;
    handler = (b) => {
      if (b.action !== 'readSlips') return { ok: false, error: 'bad_request' };
      n++;
      if (n === 1) return { ok: false, error: 'busy' };
      const items = b.images.map((im: any) => inbox('id-' + im.base64));
      if (n === 2) return { ok: true, items: items.slice(0, 1), partial: true };
      return { ok: true, items };
    };
    const out = await K.uploadSlips(files, { resize, sleep });
    const reads = calls.filter((c) => c.action === 'readSlips');
    expect(reads.every((c) => c.images.length <= 4)).toBe(true);
    expect(reads.map((c) => c.images.length)).toEqual([4, 4, 3, 4, 1]);
    expect(out.map((x) => x.id)).toEqual(files.map((f) => 'id-b64-' + f.name));
    expect(sleep).toHaveBeenCalled();
    expect(S.stockInbox.value).toHaveLength(9);
    expect(S.outboxCount.value).toBe(0); // server-written rows are not queued again
  });

  it('upload gives up after 3 busy attempts and surfaces ai_not_configured in Thai', async () => {
    const resize = async (f: File) => ({ mime: 'image/jpeg', base64: f.name });
    const sleep = async () => undefined;
    handler = () => ({ ok: false, error: 'busy' });
    await expect(K.uploadSlips([new File(['x'], 'a.jpg')], { resize, sleep })).rejects.toThrow(/[ก-๙]/);
    expect(calls.filter((c) => c.action === 'readSlips')).toHaveLength(3);
    handler = () => ({ ok: false, error: 'ai_not_configured' });
    await expect(K.uploadSlips([new File(['x'], 'a.jpg')], { resize, sleep })).rejects.toThrow(/Gemini/);
  });

  it('refreshPrices keeps the last good price when the new value is null, and persists across reload', async () => {
    await K.saveStockEvent(ev({ id: 'f1', kind: 'fx_buy', usd: '100', thb: '3500', rate: '35' }));
    await K.saveStockEvent(ev({ id: 'b1', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', amount: '50', date: '2026-12-18' }));
    await K.saveStockEvent(ev({ id: 'b2', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', amount: '3400', date: '2026-12-19' }));
    let price: string | null = '190.5';
    handler = (b) => ({
      ok: true,
      prices: Object.fromEntries(b.symbols.map((s: string) => [s, { price: s === 'NASDAQ:AAPL' ? price : '34', at: '2026-12-21T03:00:00Z' }])),
      usdThb: { now: price ? '33.1' : null, at: '2026-12-21T03:00:00Z' },
      daily: Object.fromEntries(b.dates.map((d: string) => [d, '33.0'])),
    });
    await K.refreshPrices();
    const req = calls.find((c) => c.action === 'prices');
    expect(req.symbols.sort()).toEqual(['NASDAQ:AAPL', 'PTT:BKK']);
    expect(req.dates).toContain('2026-12-18');
    expect(req.dates).not.toContain('2026-12-20'); // fx_buy has a slip rate
    expect(K.prices.value['NASDAQ:AAPL']).toEqual({ price: '190.5', at: '2026-12-21T03:00:00Z' });
    expect(K.prices.value['PTT']?.price).toBe('34');
    expect(K.dailyRate('2026-12-18')).toBe('33.0');

    price = null;
    await K.refreshPrices();
    expect(K.prices.value['NASDAQ:AAPL']).toEqual({ price: '190.5', at: '2026-12-21T03:00:00Z' });
    expect(K.usdThb.value?.now).toBe('33.1');

    await boot(); // same localStorage, fresh modules
    expect(K.prices.value['NASDAQ:AAPL']?.price).toBe('190.5');
    expect(K.dailyRate('2026-12-18')).toBe('33.0');
  });

  it('ledger and portfolio are computed from events and stored rates', async () => {
    await K.saveStockEvent(ev({ id: 'b2', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', amount: '3400' }));
    expect(K.ledger.value.holdings.map((h) => h.symbol)).toEqual(['PTT']);
    expect(K.portfolio.value.rows).toHaveLength(1);
  });
});
