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

  it('manual deposit via saveStockEvent writes a transfer; soft delete removes it; no wallet saves the event only', async () => {
    await withWallets();
    await K.saveStockEvent(ev({ id: 'm1', kind: 'deposit', thb: '250', walletId: 'w-bank' }));
    expect(S.state.value!.txs.find((x) => x.id === 'st-m1')).toMatchObject({ kind: 'transfer', amount: 25000, walletId: 'w-bank', toWalletId: 'w-dime' });
    await K.saveStockEvent(ev({ id: 'm1', kind: 'deposit', thb: '250', walletId: 'w-bank', deleted: true }));
    expect(S.state.value!.txs.find((x) => x.id === 'st-m1')!.deleted).toBe(true);
    await K.saveStockEvent(ev({ id: 'm2', kind: 'deposit', thb: '10' }));
    expect(S.state.value!.txs.find((x) => x.id === 'st-m2')).toBeUndefined();
  });

  it('manual price: older fetched price keeps it; newer fetched price replaces it and drops source', async () => {
    await K.saveStockEvent(ev({ id: 'b2', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', amount: '150', rate: '35', date: '2026-12-19' }));
    expect(K.setManualPrice('AAPL', '200', new Date('2026-12-21T05:00:00Z'))).toBe(true);
    expect(K.prices.value.AAPL).toEqual({ price: '200', at: '2026-12-21T05:00:00.000Z', source: 'manual' });
    handler = () => ({ ok: true, prices: { 'NASDAQ:AAPL': { price: '190', at: '2026-12-18T09:00:00Z' } }, usdThb: null, daily: {} });
    await K.refreshPrices(new Date('2026-12-21T05:00:00Z'));
    expect(K.prices.value.AAPL).toMatchObject({ price: '200', source: 'manual' });
    handler = () => ({ ok: true, prices: { 'NASDAQ:AAPL': { price: '201', at: '2026-12-21T06:00:00Z' } }, usdThb: null, daily: {} });
    await K.refreshPrices(new Date('2026-12-21T06:30:00Z'));
    expect(K.prices.value.AAPL).toEqual({ price: '201', at: '2026-12-21T06:00:00Z' });
  });

  it('Thai holdings are never requested from the backend and a stray TH price is ignored', async () => {
    await K.saveStockEvent(ev({ id: 'b2', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', amount: '3400', date: '2026-12-19' }));
    handler = () => ({ ok: true, prices: { 'PTT:BKK': { price: '34', at: '2026-12-21T03:00:00Z' }, PTT: { price: '35', at: '2026-12-21T03:00:00Z' } }, usdThb: null, daily: {} });
    await K.refreshPrices(new Date('2026-12-21T05:00:00Z'));
    expect(calls.find((c) => c.action === 'prices').symbols).toEqual([]);
    expect(K.prices.value.PTT).toBeUndefined();
  });

  it('setManualPrice rejects 0, negative and garbage and leaves prices untouched', () => {
    for (const bad of ['0', '0.00', '-5', 'abc', '', '1e3']) expect(K.setManualPrice('PTT', bad)).toBe(false);
    expect(K.prices.value.PTT).toBeUndefined();
  });

  it('saveStockEvent: deposit changed to buy soft-deletes its transfer; changing the bank keeps one tx with same createdAt', async () => {
    await withWallets();
    await S.save('wallets', wallet('w-bank2', 'normal'));
    await K.saveStockEvent(ev({ id: 'm3', kind: 'deposit', thb: '100', walletId: 'w-bank' }));
    const first = S.state.value!.txs.find((x) => x.id === 'st-m3')!;
    await K.saveStockEvent(ev({ id: 'm3', kind: 'deposit', thb: '100', walletId: 'w-bank2' }));
    const txs = S.state.value!.txs.filter((x) => x.id === 'st-m3');
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ walletId: 'w-bank2', toWalletId: 'w-dime', createdAt: first.createdAt });
    await K.saveStockEvent(ev({ id: 'm3', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '1', amount: '10' }));
    expect(S.state.value!.txs.find((x) => x.id === 'st-m3')!.deleted).toBe(true);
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
    expect(req.symbols).toEqual(['NASDAQ:AAPL']); // หุ้นไทยไม่ขอจาก backend
    expect(req.dates).toContain('2026-12-18');
    expect(req.dates).not.toContain('2026-12-20'); // fx_buy has a slip rate
    expect(K.prices.value['AAPL']).toEqual({ price: '190.5', at: '2026-12-21T03:00:00Z' });
    expect(K.prices.value['PTT']).toBeUndefined();
    expect(K.dailyRate('2026-12-18')).toBe('33.0');

    price = null;
    await K.refreshPrices();
    expect(K.prices.value['AAPL']).toEqual({ price: '190.5', at: '2026-12-21T03:00:00Z' });
    expect(K.usdThb.value?.now).toBe('33.1');

    await boot(); // same localStorage, fresh modules
    expect(K.prices.value['AAPL']?.price).toBe('190.5');
    expect(K.dailyRate('2026-12-18')).toBe('33.0');
  });

  it('ledger and portfolio are computed from events and stored rates', async () => {
    await K.saveStockEvent(ev({ id: 'b2', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', amount: '3400' }));
    expect(K.ledger.value.holdings.map((h) => h.symbol)).toEqual(['PTT']);
    expect(K.portfolio.value.rows).toHaveLength(1);
  });

  it('refreshPrices asks daily dates only for events that need USD/THB and lack a slip rate', async () => {
    await K.saveStockEvent(ev({ id: 't1', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '1', amount: '34', date: '2026-11-01' }));
    await K.saveStockEvent(ev({ id: 'd1', kind: 'deposit', thb: '1000', date: '2026-11-02' }));
    await K.saveStockEvent(ev({ id: 'u1', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', amount: '50', rate: '34', date: '2026-11-03' }));
    await K.saveStockEvent(ev({ id: 'u2', kind: 'dividend', market: 'US', symbol: 'NASDAQ:AAPL', net: '1', date: '2026-11-04' }));
    await K.saveStockEvent(ev({ id: 'x1', kind: 'fx_sell', usd: '1', thb: '34', date: '2026-11-05' }));
    handler = (b) => ({ ok: true, prices: {}, usdThb: { now: '33', at: 'a' }, daily: {} });
    await K.refreshPrices(new Date('2026-12-21T05:00:00Z'));
    // + today in Bangkok: no current rate is known yet, so ask for a recent close as a fallback
    expect(calls.find((c) => c.action === 'prices').dates).toEqual(['2026-11-04', '2026-11-05', '2026-12-21']);
    // US buy with slip rate and no fx lot: ledger cost uses the slip rate without a daily date
    expect(K.ledger.value.holdings.find((h) => h.symbol === 'AAPL')!.costThb).toEqual({ n: 1700n, d: 1n });
  });

  it('daily rates are cached only for dates 3+ days old; newer price `at` is never replaced by an older one', async () => {
    await K.saveStockEvent(ev({ id: 'a', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', amount: '50', date: '2026-12-18' }));
    await K.saveStockEvent(ev({ id: 'b', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', amount: '50', date: '2026-12-20' }));
    let at = '2026-12-21T05:00:00Z';
    handler = (b) => ({ ok: true, prices: Object.fromEntries(b.symbols.map((s: string) => [s, { price: at === 'old' ? '1' : '200', at: at === 'old' ? '2026-12-21T04:00:00Z' : at }])),
      usdThb: { now: '33', at: at === 'old' ? '2026-12-21T04:00:00Z' : at }, daily: Object.fromEntries(b.dates.map((d: string) => [d, '33'])) });
    const now = new Date('2026-12-21T05:00:00Z');
    await K.refreshPrices(now);
    at = 'old';
    await K.refreshPrices(now);
    const second = calls.filter((c) => c.action === 'prices')[1];
    expect(second.dates).toEqual(['2026-12-20']); // 12-18 is 3 days old → cached; 12-20 re-fetched
    expect(K.prices.value['AAPL']).toEqual({ price: '200', at: '2026-12-21T05:00:00Z' });
    expect(K.usdThb.value?.at).toBe('2026-12-21T05:00:00Z');
  });

  it('I6: three spellings are one holding; the price query uses NASDAQ:AAPL and maps back to the holding', async () => {
    await K.saveStockEvent(ev({ id: 'a1', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', amount: '50', rate: '35', date: '2026-12-10' }));
    await K.saveStockEvent(ev({ id: 'a2', kind: 'buy', market: 'US', symbol: 'aapl', shares: '1', amount: '50', rate: '35', date: '2026-12-11' }));
    await K.saveStockEvent(ev({ id: 'a3', kind: 'sell', market: 'US', symbol: 'AAPL', shares: '1', amount: '60', rate: '35', date: '2026-12-12' }));
    handler = (b) => ({ ok: true, prices: Object.fromEntries(b.symbols.map((s: string) => [s, { price: '70', at: '2026-12-21T03:00:00Z' }])),
      usdThb: { now: '35', at: '2026-12-21T03:00:00Z' }, daily: {} });
    await K.refreshPrices(new Date('2026-12-21T05:00:00Z'));
    expect(calls.find((c) => c.action === 'prices').symbols).toEqual(['NASDAQ:AAPL']);
    expect(K.prices.value['AAPL']).toEqual({ price: '70', at: '2026-12-21T03:00:00Z' });
    const rows = K.portfolio.value.rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ symbol: 'AAPL', lastPrice: '70' });
    expect(rows[0].valueThb).toEqual({ n: 2450n, d: 1n });
    expect(K.ledger.value.warnings.map((w) => w.code)).not.toContain('oversell');
  });

  it('no current USD/THB: portfolio falls back to the latest daily close (estimated), not ฿0', async () => {
    await K.saveStockEvent(ev({ id: 'f1', kind: 'fx_buy', usd: '100', thb: '3500', rate: '35', date: '2026-12-10' }));
    await K.saveStockEvent(ev({ id: 'b1', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', amount: '50', rate: '35', date: '2026-12-11' }));
    K.prices.value = { AAPL: { price: '60', at: '2026-12-21T03:00:00Z' } };
    K.dailyRates.value = { '2026-12-20': '34', '2026-12-18': '33' };
    expect(K.usdThb.value).toBeNull();
    expect(K.usdThbEffective.value).toEqual({ now: '34', estimated: true, date: '2026-12-20' });
    const p = K.portfolio.value;
    expect(p.usdCash.valueThb).toEqual({ n: 1700n, d: 1n }); // 50 USD × 34
    expect(p.usdCash.incomplete).toBe(true);
    expect(p.rows[0].valueThb).toEqual({ n: 2040n, d: 1n }); // 60 × 34
    K.usdThb.value = { now: '35', at: '2026-12-21T03:00:00Z' };
    expect(K.usdThbEffective.value).toEqual({ now: '35', estimated: false });
    expect(K.portfolio.value.usdCash.incomplete).toBe(false);
  });

  it('refreshPrices asks today (Bangkok) when USD is held but no current rate is known, and not once it is', async () => {
    await K.saveStockEvent(ev({ id: 'f1', kind: 'fx_buy', usd: '100', thb: '3500', rate: '35', date: '2026-12-10' }));
    handler = (b) => ({ ok: true, prices: {}, usdThb: { now: null, at: '2026-12-21T17:30:00Z' }, daily: Object.fromEntries(b.dates.map((d: string) => [d, '34.2'])) });
    await K.refreshPrices(new Date('2026-12-21T17:30:00Z')); // 00:30 on 12-22 in Bangkok
    expect(calls.filter((c) => c.action === 'prices')[0].dates).toEqual(['2026-12-22']);
    expect(K.usdThbEffective.value).toEqual({ now: '34.2', estimated: true, date: '2026-12-22' });
    handler = () => ({ ok: true, prices: {}, usdThb: { now: '34.5', at: '2026-12-21T18:00:00Z' }, daily: {} });
    await K.refreshPrices(new Date('2026-12-21T18:00:00Z'));
    await K.refreshPrices(new Date('2026-12-21T18:05:00Z'));
    expect(calls.filter((c) => c.action === 'prices')[2].dates).toEqual([]);
  });

  it('refreshPrices is single-flight', async () => {
    handler = () => ({ ok: true, prices: {}, usdThb: null, daily: {} });
    await Promise.all([K.refreshPrices(), K.refreshPrices()]);
    expect(calls.filter((c) => c.action === 'prices')).toHaveLength(1);
  });

  it('confirmInbox: withdraw direction, kind change soft-deletes the transfer, investment wallet cannot be the bank side', async () => {
    await withWallets();
    const item = inbox('k1');
    await K.confirmInbox(item, ev({ kind: 'withdraw', thb: '20', walletId: 'w-bank' }));
    expect(S.state.value!.txs.find((x) => x.id === 'st-se-k1')).toMatchObject({ walletId: 'w-dime', toWalletId: 'w-bank', amount: 2000 });
    await K.confirmInbox(item, ev({ kind: 'buy', market: 'TH', symbol: 'PTT', shares: '1', amount: '34', walletId: 'w-bank' }));
    expect(S.state.value!.txs.find((x) => x.id === 'st-se-k1')!.deleted).toBe(true);
    await expect(K.confirmInbox(inbox('k2'), ev({ kind: 'deposit', thb: '20', walletId: 'w-dime' }))).rejects.toThrow(/[ก-๙]/);
    expect(S.stockEvents.value.some((e) => e.id === 'se-k2')).toBe(false);
  });

  it("confirmInbox treats '' as missing and refuses a discarded item", async () => {
    await withWallets();
    await K.confirmInbox(inbox('k3'), ev({ kind: 'deposit', thb: '', amount: '15', walletId: 'w-bank', orderRef: '', note: '' }));
    const e = S.stockEvents.value.find((x) => x.id === 'se-k3')!;
    expect('thb' in e || 'orderRef' in e || 'note' in e).toBe(false);
    expect(S.state.value!.txs.find((x) => x.id === 'st-se-k3')!.amount).toBe(1500);
    await expect(K.confirmInbox({ ...inbox('k4'), status: 'discarded' }, ev({ kind: 'buy' }))).rejects.toThrow(/[ก-๙]/);
    expect(S.stockEvents.value.some((x) => x.id === 'se-k4')).toBe(false);
  });

  it('uploadSlips: too-big files fail with a Thai message and the error reports which files succeeded', async () => {
    const big = 'x'.repeat(6 * 1024 * 1024 + 1);
    const resize = async (f: File) => ({ mime: 'image/jpeg', base64: f.name === 'big.jpg' ? big : f.name });
    handler = (b) => ({ ok: true, items: b.images.map((im: any) => inbox('id-' + im.base64)) });
    const files = [new File(['x'], 'a.jpg'), new File(['x'], 'big.jpg'), new File(['x'], 'c.jpg')];
    const err: any = await K.uploadSlips(files, { resize, sleep: async () => undefined }).catch((e) => e);
    expect(err).toBeInstanceOf(K.SlipUploadError);
    expect(err.message).toMatch(/ไฟล์ใหญ่เกินไป/);
    expect(err.failed).toEqual(['big.jpg']);
    expect(err.succeeded).toEqual(['a.jpg', 'c.jpg']);
    expect(err.items.map((x: InboxItem) => x.id)).toEqual(['id-a.jpg', 'id-c.jpg']);
    // server bad_request for a batch is reported the same way
    handler = () => ({ ok: false, error: 'bad_request' });
    const err2: any = await K.uploadSlips([new File(['x'], 'd.jpg')], { resize, sleep: async () => undefined }).catch((e) => e);
    expect(err2.message).toMatch(/ไฟล์ใหญ่เกินไป/);
    expect(err2.failed).toEqual(['d.jpg']);
  });
});

describe('IndexedDB upgrade blocking', () => {
  const v1 = () => openDB('fin', 1, {
    upgrade(d) {
      for (const t of ['wallets', 'categories', 'txs', 'friends', 'bills', 'pending']) d.createObjectStore(t, { keyPath: 'id' });
      for (const t of ['settings', 'overrides']) d.createObjectStore(t, { keyPath: 'key' });
      d.createObjectStore('outbox', { keyPath: 'k' });
    },
  });

  async function fresh() {
    (globalThis as any).indexedDB = new IDBFactory();
    vi.resetModules();
    S = await import('./store');
  }

  it('a populated v2 database upgrades to v3 with every row intact', async () => {
    const w = wallet('w-bank', 'normal');
    const tx = { id: 't1', date: '2026-12-01', kind: 'expense', amount: 1250, walletId: 'w-bank', createdAt: '2026-12-01T00:00:00Z' };
    const se = ev({ id: 'se-1', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '0.12345678', price: '199.99', rate: '34.123456' });
    const ib = inbox('ib-1', { kind: 'dividend', net: '0.85' });
    const queued = { k: 'stock_events:se-1', table: 'stock_events', row: se, seq: 1 };
    const queuedTx = { k: 'txs:t1', table: 'txs', row: tx, seq: 2 };
    await boot(async () => {
      const v2 = await openDB('fin', 2, {
        upgrade(d) {
          for (const t of ['wallets', 'categories', 'txs', 'friends', 'bills', 'pending', 'stock_events', 'stock_inbox']) d.createObjectStore(t, { keyPath: 'id' });
          for (const t of ['settings', 'overrides']) d.createObjectStore(t, { keyPath: 'key' });
          d.createObjectStore('outbox', { keyPath: 'k' });
        },
      });
      await v2.put('wallets', w);
      await v2.put('txs', tx);
      await v2.put('settings', { key: 'startDate', value: '2026-11-01' });
      await v2.put('overrides', { key: 'week:2026-12-01', value: 5000 });
      await v2.put('stock_events', se);
      await v2.put('stock_inbox', ib);
      await v2.put('outbox', queued);
      await v2.put('outbox', queuedTx);
      v2.close();
    });
    expect(S.state.value!.wallets).toEqual([w]);
    expect(S.state.value!.txs).toEqual([tx]);
    expect(S.state.value!.settings.startDate).toBe('2026-11-01');
    expect(S.state.value!.overrides).toEqual({ 'week:2026-12-01': 5000 });
    expect(S.stockEvents.value).toEqual([se]);
    expect(S.stockInbox.value).toEqual([ib]);
    expect(S.outboxCount.value).toBe(2);
    const raw = await openDB('fin');
    expect(raw.version).toBe(3);
    expect(raw.objectStoreNames.contains('slip_previews')).toBe(true);
    expect(await raw.getAll('outbox')).toEqual([queued, queuedTx]);
    expect(await raw.getAll('stock_events')).toEqual([se]);
    raw.close();
  });

  it('an old open connection sets dbBlocked; once it closes the open resolves', async () => {
    await fresh();
    const old = await v1();
    const loading = S.loadLocal();
    await vi.waitFor(() => expect(S.dbBlocked.value).toBe(true));
    old.close();
    await loading;
    expect(S.dbBlocked.value).toBe(false);
    expect(S.state.value).not.toBeNull();
  });

  it('a newer tab asking to upgrade makes this connection close and reload', async () => {
    await fresh();
    const reload = vi.fn();
    S.setReloadForTest(reload);
    await S.loadLocal();
    const newer = await openDB('fin', 99); // resolves only if our connection closed itself
    expect(reload).toHaveBeenCalledTimes(1);
    newer.close();
  });

  it('a rejected open can be retried', async () => {
    await fresh();
    (await openDB('fin', 5)).close(); // higher version on disk → our v2 open fails (VersionError)
    await expect(S.loadLocal()).rejects.toThrow();
    await new Promise<void>((res, rej) => { const r = indexedDB.deleteDatabase('fin'); r.onsuccess = () => res(); r.onerror = () => rej(r.error); });
    await S.loadLocal();
    expect(S.state.value).not.toBeNull();
  });
});

describe('live fix: slip previews', () => {
  const b64 = (s: string) => btoa(s);
  /** อิสระจากโค้ดแอพ: SHA-256 ของข้อความ ASCII เดิม (= ไบต์ที่ backend ถอดจาก base64) */
  const hex = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, '0')).join('');

  it('saves a local-only preview keyed by the SHA-256 of the exact bytes sent (= backend imageHash)', async () => {
    const resize = async (f: File) => ({ mime: 'image/jpeg', base64: b64('bytes-' + f.name) });
    const preview = vi.fn(async (f: File) => 'data:image/jpeg;base64,' + b64('small-' + f.name));
    handler = (b) => ({ ok: true, items: b.images.map((im: any, i: number) => inbox('p' + i + im.base64)) });
    const files = [new File(['x'], 'one.jpg'), new File(['y'], 'two.jpg')];
    await K.uploadSlips(files, { resize, preview, sleep: async () => undefined });
    const h1 = await hex('bytes-one.jpg'), h2 = await hex('bytes-two.jpg');
    expect((await S.getSlipPreview(h1))?.dataUrl).toBe('data:image/jpeg;base64,' + b64('small-one.jpg'));
    expect((await S.getSlipPreview(h2))?.dataUrl).toBe('data:image/jpeg;base64,' + b64('small-two.jpg'));
    expect(K.slipUploadInfo.value[h2]).toEqual({ name: 'two.jpg', index: 2, total: 2 });
    expect(S.outboxCount.value).toBe(0); // previews are never queued for sync
    const raw = await openDB('fin');
    expect(raw.version).toBe(3);
    expect(raw.objectStoreNames.contains('slip_previews')).toBe(true);
    raw.close();
  });

  it('slipHash matches the backend hexSha256_ of the decoded bytes (sha256 of "a")', async () => {
    expect(await K.slipHash(btoa('a'))).toBe('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
    const bin = String.fromCharCode(0, 255, 128, 10);
    expect(await K.slipHash(btoa(bin))).toBe(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([0, 255, 128, 10]))), (b) => b.toString(16).padStart(2, '0')).join(''));
  });

  it('a failing preview generator does not break the upload', async () => {
    const resize = async (f: File) => ({ mime: 'image/jpeg', base64: b64(f.name) });
    handler = (b) => ({ ok: true, items: b.images.map((im: any) => inbox('q' + im.base64)) });
    const out = await K.uploadSlips([new File(['x'], 'a.jpg')], { resize, preview: async () => { throw new Error('nope'); }, sleep: async () => undefined });
    expect(out).toHaveLength(1);
    expect(await S.getSlipPreview(await hex('a.jpg'))).toBeUndefined();
  });

  it('makePreview never stores the original-file fallback when it is over 1.5 MB', async () => {
    // jsdom ถอดรูปไม่ได้ (ไม่มี createImageBitmap) → ใช้รูปที่ส่งไปเป็นรูปย่อ เฉพาะเมื่อไม่ใหญ่เกิน
    const f = new File(['x'], 'a.heic', { type: 'image/heic' });
    const small = 'A'.repeat(1.5 * 1024 * 1024);
    expect(await K.makePreview(f, { mime: 'image/heic', base64: small })).toBe('data:image/heic;base64,' + small);
    expect(await K.makePreview(f, { mime: 'image/heic', base64: small + 'AAAA' })).toBeNull();
  });

  it('confirming or discarding an inbox item deletes its preview (not one still shared with another review row)', async () => {
    await withWallets();
    const a = inbox('pa'), b = inbox('pb'), c = { ...inbox('pc'), imageHash: 'h-shared' }, d = { ...inbox('pd'), imageHash: 'h-shared' };
    for (const it of [a, b, c, d]) await S.save('stock_inbox', it);
    for (const h of ['h-pa', 'h-pb', 'h-shared']) await S.saveSlipPreview({ hash: h, dataUrl: 'data:,' + h, createdAt: 'now' });
    await K.confirmInbox(a, ev({ kind: 'buy', market: 'TH', symbol: 'PTT', shares: '1', price: '34' }));
    await K.discardInbox('pb');
    await K.discardInbox('pc');
    expect(await S.getSlipPreview('h-pa')).toBeUndefined();
    expect(await S.getSlipPreview('h-pb')).toBeUndefined();
    expect(await S.getSlipPreview('h-shared')).toBeDefined(); // pd ยังรอตรวจอยู่
    await K.discardInbox('pd');
    expect(await S.getSlipPreview('h-shared')).toBeUndefined();
  });

  it('startup prunes previews whose hash is not on any review inbox row', async () => {
    await S.save('stock_inbox', inbox('r1'));
    await S.save('stock_inbox', { ...inbox('r2'), status: 'confirmed' as const });
    await S.save('stock_inbox', { ...inbox('r3'), status: 'discarded' as const });
    for (const h of ['h-r1', 'h-r2', 'h-r3', 'h-orphan']) await S.saveSlipPreview({ hash: h, dataUrl: 'data:,' + h, createdAt: 'now' });
    await S.loadLocal();
    expect(await S.getSlipPreview('h-r1')).toBeDefined();
    for (const h of ['h-r2', 'h-r3', 'h-orphan']) expect(await S.getSlipPreview(h)).toBeUndefined();
  });

  it('discardLocal clears previews', async () => {
    await S.saveSlipPreview({ hash: 'h1', dataUrl: 'data:,x', createdAt: 'now' });
    await S.discardLocal();
    expect(await S.getSlipPreview('h1')).toBeUndefined();
  });
});

describe('live fix: daily rate for a date', () => {
  const NOW = new Date('2026-12-20T05:00:00Z'); // BKK 2026-12-20 → settled cutoff 2026-12-17
  const ok = (daily: Record<string, unknown>) => ({ ok: true, prices: {}, usdThb: null, daily });

  it('uses a settled cached dailyRate without calling the API', async () => {
    K.dailyRates.value = { '2026-12-01': '33.1' };
    expect(await K.fetchDailyRate('2026-12-01', NOW)).toEqual({ rate: '33.1', settled: true });
    expect(calls.filter((c) => c.action === 'prices')).toHaveLength(0);
  });

  it('otherwise asks the backend prices action for that one date and caches it', async () => {
    handler = (b) => (b.action === 'prices' ? ok({ [b.dates[0]]: '34.567' }) : { ok: false });
    expect(await K.fetchDailyRate('2026-11-05', NOW)).toEqual({ rate: '34.567', settled: true });
    const c = calls.filter((x) => x.action === 'prices');
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ symbols: [], dates: ['2026-11-05'] });
    expect(K.dailyRates.value['2026-11-05']).toBe('34.567');
  });

  it('a date newer than the settled cutoff (same cutoff as refreshPrices) is settled:false', async () => {
    handler = (b) => ok(Object.fromEntries(b.dates.map((d: string) => [d, '35.5'])));
    expect(await K.fetchDailyRate('2026-12-17', NOW)).toEqual({ rate: '35.5', settled: true });
    expect(await K.fetchDailyRate('2026-12-18', NOW)).toEqual({ rate: '35.5', settled: false });
  });

  it('a cached unsettled rate is refetched, not trusted', async () => {
    K.dailyRates.value = { '2026-12-19': '30' };
    handler = (b) => ok({ [b.dates[0]]: '35.25' });
    expect(await K.fetchDailyRate('2026-12-19', NOW)).toEqual({ rate: '35.25', settled: false });
    expect(calls.filter((c) => c.action === 'prices')).toHaveLength(1);
  });

  it('null / failure / bad date -> null', async () => {
    handler = () => ok({ '2026-11-06': null });
    expect(await K.fetchDailyRate('2026-11-06', NOW)).toBeNull();
    handler = () => ({ ok: false, error: 'busy' });
    expect(await K.fetchDailyRate('2026-11-07', NOW)).toBeNull();
    const n = calls.length;
    expect(await K.fetchDailyRate('2026-13-40', NOW)).toBeNull();
    expect(calls.length).toBe(n);
  });

  it('fetchDailyRates asks for all needed dates in ONE deduped call and maps each date', async () => {
    K.dailyRates.value = { '2026-11-01': '33' };
    handler = (b) => ok({ '2026-11-02': '34', '2026-12-19': '35' });
    const r = await K.fetchDailyRates(['2026-11-02', '2026-11-01', '2026-11-02', '2026-12-19', '2026-11-03', 'bad'], NOW);
    const c = calls.filter((x) => x.action === 'prices');
    expect(c).toHaveLength(1);
    expect([...c[0].dates].sort()).toEqual(['2026-11-02', '2026-11-03', '2026-12-19']);
    expect(r).toEqual({
      '2026-11-01': { rate: '33', settled: true }, '2026-11-02': { rate: '34', settled: true },
      '2026-12-19': { rate: '35', settled: false }, '2026-11-03': null, bad: null,
    });
  });
});
