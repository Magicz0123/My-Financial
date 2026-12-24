import { signal } from '@preact/signals';
import { openDB, type IDBPDatabase } from 'idb';
import type { AppState, Satang, Settings, Tx } from '../core/types';
import type { InboxItem, StockEvent } from '../stocks/types';
import { dueLeftoverTransfers } from '../core/cycles';
import { pendingForIncome } from '../core/savings';
import { bkkDate } from '../core/time';
import { callApi } from './api';

type CoreTable = keyof Omit<AppState, 'settings' | 'overrides'>;
const CORE_TABLES: CoreTable[] = ['wallets', 'categories', 'txs', 'friends', 'bills', 'pending'];
/** ตารางหุ้น (เฟส 2): sync แบบเดียวกับตารางเฟส 1 แต่เก็บใน signal แยก ไม่อยู่ใน AppState */
const STOCK_TABLES = ['stock_events', 'stock_inbox'] as const;
type StockTable = (typeof STOCK_TABLES)[number];
export type Table = CoreTable | StockTable;
const TABLES: Table[] = [...CORE_TABLES, ...STOCK_TABLES];
const isStock = (t: string): t is StockTable => (STOCK_TABLES as readonly string[]).includes(t);
const KV = ['settings', 'overrides'] as const;
type OutTable = Table | (typeof KV)[number];
interface OutboxEntry { k: string; table: OutTable; row: any; seq: number }

export const state = signal<AppState | null>(null);
export const stockEvents = signal<StockEvent[]>([]);
export const stockInbox = signal<InboxItem[]>([]);
export const outboxCount = signal(0);
export const online = signal(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
/** ข้อผิดพลาดของการ sync ครั้งล่าสุด (null = ปกติ) เช่น 'unauthorized' | 'busy' | 'network' */
export const syncError = signal<string | null>(null);

export const newId = (): string => crypto.randomUUID();

const DEFAULT_SETTINGS: Settings = {
  startDate: '', weeklyCeiling: 0, expectedSalary: 0, savingsWalletId: 'w-savings', extraWalletId: 'w-extra',
};

/** v1 = เฟส 1, v2 = เพิ่ม stock_events/stock_inbox, v3 = เพิ่ม slip_previews. upgrade สร้างเฉพาะ store ที่ยังไม่มี — ไม่ลบ/ล้าง store เดิมเด็ดขาด */
const DB_VERSION = 3;
/** รูปย่อของสลิปที่อัปโหลดจากเครื่องนี้ (คีย์ = imageHash): เก็บในเครื่องอย่างเดียว ไม่ sync ไม่เข้าคิวส่ง */
const PREVIEWS = 'slip_previews';
export interface SlipPreview { hash: string; dataUrl: string; createdAt: string }
let dbp: Promise<IDBPDatabase> | null = null;
/** true = อัปเกรดฐานข้อมูลค้างเพราะแอพยังเปิดอยู่ในแท็บ/หน้าต่างอื่น (UI แสดงข้อความ dbBlocked) */
export const dbBlocked = signal(false);
let reloadPage: () => void = () => { try { location.reload(); } catch { /* ไม่มี location */ } };
/** เฉพาะเทสต์: แทนการรีโหลดหน้า */
export function setReloadForTest(fn: () => void): void { reloadPage = fn; }
function db(): Promise<IDBPDatabase> {
  if (dbp) return dbp;
  const p: Promise<IDBPDatabase> = openDB('fin', DB_VERSION, {
    upgrade(d) {
      const ensure = (name: string, keyPath: string) => { if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath }); };
      for (const t of TABLES) ensure(t, 'id');
      for (const t of KV) ensure(t, 'key');
      ensure('outbox', 'k');
      ensure(PREVIEWS, 'hash');
    },
    // แท็บเก่ายังเปิดฐานเวอร์ชันเดิมไว้: รอจนกว่าจะปิด
    blocked() { dbBlocked.value = true; },
    // แท็บใหม่ต้องการอัปเกรด: ปล่อยการเชื่อมต่อนี้แล้วโหลดหน้าใหม่ (ได้โค้ดใหม่ด้วย)
    blocking() {
      if (dbp === p) dbp = null;
      void p.then((d) => d.close());
      reloadPage();
    },
  }).then(
    (d) => { dbBlocked.value = false; return d; },
    (e) => { if (dbp === p) dbp = null; throw e; }, // เปิดไม่สำเร็จ: ให้ลองใหม่ได้
  );
  dbp = p;
  return p;
}

let seq = 0;
const nextSeq = () => (seq = Math.max(seq + 1, Date.now()));

function emptyState(): AppState {
  return { settings: { ...DEFAULT_SETTINGS, startDate: bkkDate(new Date()) }, overrides: {}, wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [] };
}

async function refreshOutboxCount() {
  outboxCount.value = await (await db()).count('outbox');
}

export async function loadLocal(): Promise<void> {
  await loadStateOnly();
  const d = await db();
  // เก็บครั้งเดียว ไม่ให้เปลี่ยนทุกวัน; เขียนลง IDB อย่างเดียว (ไม่เข้า outbox) เพื่อไม่ทับค่าบนเซิร์ฟเวอร์ก่อน pull ครั้งแรก
  if (!(await d.get('settings', 'startDate'))) {
    await d.put('settings', { key: 'startDate', value: bkkDate(new Date()) });
    await loadStateOnly();
  }
  await refreshOutboxCount();
  try { await pruneSlipPreviews(); } catch { /* เก็บกวาดไม่ได้ก็ไม่เป็นไร */ }
  // ไม่สร้าง "รอโอน" ยอดเหลือตอนโหลด: ข้อมูลในเครื่องอาจเก่า (อีกเครื่องอาจสร้าง/โอนไปแล้ว) — ทำหลัง pull สำเร็จเท่านั้น
}

function upsertById<T extends { id: string }>(list: T[], row: T): T[] {
  const i = list.findIndex((x) => x.id === row.id);
  return i >= 0 ? list.map((x, j) => (j === i ? row : x)) : [...list, row];
}

function applyToState(table: OutTable, row: any) {
  if (table === 'stock_events') { stockEvents.value = upsertById(stockEvents.value, row); return; }
  if (table === 'stock_inbox') { stockInbox.value = upsertById(stockInbox.value, row); return; }
  const s = state.value ?? emptyState();
  if (table === 'settings') state.value = { ...s, settings: { ...s.settings, [row.key]: row.value } };
  else if (table === 'overrides') {
    const o = { ...s.overrides };
    if (row.value == null) delete o[row.key]; else o[row.key] = row.value;
    state.value = { ...s, overrides: o };
  } else {
    state.value = { ...s, [table]: upsertById(s[table] as { id: string }[], row) };
  }
}

/**
 * แถวที่เซิร์ฟเวอร์เขียนเองแล้ว (เช่น stock_inbox จาก readSlips): เก็บลงเครื่องโดยไม่เข้าคิวส่ง
 * ถ้าแถวนั้นมีการแก้ในเครื่องที่ยังไม่ส่ง ให้คงของในเครื่องไว้
 */
export async function putFromServer(table: StockTable, rows: { id: string }[]): Promise<void> {
  const d = await db();
  const tx = d.transaction([table, 'outbox'], 'readwrite');
  const kept: { id: string }[] = [];
  for (const r of rows) {
    if (await tx.objectStore('outbox').get(`${table}:${r.id}`)) continue;
    await tx.objectStore(table).put(r);
    kept.push(r);
  }
  await tx.done;
  for (const r of kept) applyToState(table, r);
}

async function enqueue(table: OutTable, row: any, key: string) {
  const d = await db();
  const tx = d.transaction([table, 'outbox'], 'readwrite');
  if (table === 'overrides' && row.value == null) tx.objectStore(table).delete(row.key);
  else tx.objectStore(table).put(row);
  tx.objectStore('outbox').put({ k: `${table}:${key}`, table, row, seq: nextSeq() } satisfies OutboxEntry);
  await tx.done;
  applyToState(table, row);
  await refreshOutboxCount();
}

export async function save<T extends { id: string }>(table: Table, row: T): Promise<void> {
  await enqueue(table, row, row.id);
}
export async function saveSetting(key: string, value: unknown): Promise<void> {
  await enqueue('settings', { key, value }, key);
}
export async function saveOverride(key: string, value: Satang | null): Promise<void> {
  await enqueue('overrides', { key, value }, key);
}

export async function saveTx(tx: Tx): Promise<void> {
  const s = state.value ?? emptyState();
  const prev = s.txs.find((t) => t.id === tx.id);
  await save('txs', tx);
  const mine = s.pending.filter((p) => p.key.endsWith(`:${tx.id}`) && (p.reason === 'savings15' || p.reason === 'extra_rest'));
  // ลบ หรือแก้จากรายรับเป็นประเภทอื่น: ยกเลิกที่ยังรอโอน (ที่โอนแล้วคงไว้)
  if (tx.deleted || tx.kind !== 'income') {
    for (const p of mine) if (p.status === 'pending') await save('pending', { ...p, status: 'cancelled' as const });
    return;
  }
  if (prev && !prev.deleted && prev.amount === tx.amount && prev.incomeKind === tx.incomeKind && mine.length) return;
  const wanted = pendingForIncome(tx, s.settings, newId);
  for (const w of wanted) {
    const cur = mine.find((p) => p.key === w.key);
    if (!cur) await save('pending', w);
    else if (cur.status === 'pending' && (cur.amount !== w.amount || cur.toWalletId !== w.toWalletId))
      await save('pending', { ...cur, amount: w.amount, toWalletId: w.toWalletId });
  }
  for (const p of mine) if (p.status === 'pending' && !wanted.some((w) => w.key === p.key)) await save('pending', { ...p, status: 'cancelled' as const });
}

/** สร้าง "รอโอน" ยอดเหลือของรอบที่จบแล้ว; เรียกหลัง pull สำเร็จเท่านั้น คืนจำนวนแถวที่สร้าง */
async function runDueTransfers(): Promise<number> {
  if (!state.value) return 0;
  const due = dueLeftoverTransfers(state.value, new Date());
  for (const p of due) await save('pending', p);
  return due.length;
}

/**
 * รายรับที่ widget บน iPhone เขียนลงชีตเอง (id ขึ้นต้น wg-) ไม่ผ่าน saveTx จึงยังไม่มี "รอโอน": เติมให้หลัง pull
 * id คงที่ต่อรายการ จึงไม่ซ้ำแม้สองเครื่องสร้างพร้อมกัน; ถ้ากดเลิกทำใน widget ให้ยกเลิกอันที่ยังรอ คืนจำนวนแถวที่เขียน
 */
async function settleWidgetIncomes(): Promise<number> {
  const s = state.value;
  if (!s) return 0;
  let n = 0;
  for (const tx of s.txs) {
    if (!tx.id.startsWith('wg-') || tx.kind !== 'income') continue;
    const mine = s.pending.filter((p) => p.key === `savings15:${tx.id}` || p.key === `extra_rest:${tx.id}`);
    if (tx.deleted) {
      for (const p of mine) if (p.status === 'pending') { await save('pending', { ...p, status: 'cancelled' as const }); n++; }
      continue;
    }
    if (mine.length || !(tx.amount > 0)) continue;
    for (const p of pendingForIncome(tx, s.settings, newId)) { await save('pending', { ...p, id: `wg-${p.key}` }); n++; }
  }
  return n;
}

let running: Promise<void> | null = null;
export function sync(): Promise<void> {
  return (running ??= doSync().finally(() => { running = null; }));
}

async function doSync() {
  let failure: string | null = null;
  const fail = (e: unknown) => { failure ??= e instanceof Error ? e.message : 'network'; };
  const d = await db();
  const sendOutbox = async () => {
    const entries: OutboxEntry[] = await d.getAll('outbox');
    const byTable = new Map<OutTable, OutboxEntry[]>();
    for (const e of entries) byTable.set(e.table, [...(byTable.get(e.table) ?? []), e]);
    for (const [table, list] of byTable) {
      try {
        await callApi('upsert', { table, rows: list.map((e) => e.row) });
        const tx = d.transaction('outbox', 'readwrite');
        for (const e of list) {
          const cur: OutboxEntry | undefined = await tx.store.get(e.k);
          if (cur && cur.seq === e.seq) await tx.store.delete(e.k); // แถวที่ถูกแก้ระหว่างส่งยังคงค้าง
        }
        await tx.done;
      } catch (e) { fail(e); }
    }
  };
  await sendOutbox();
  try {
    const { data } = await callApi('pull');
    const queuedStart = await applyPull(data);
    // ยอดเหลือคำนวณจากข้อมูลล่าสุดของเซิร์ฟเวอร์; id คงที่ (lo-<key>) จึงไม่ซ้ำแม้สองเครื่องสร้างพร้อมกัน
    const created = await settleWidgetIncomes() + await runDueTransfers();
    if (queuedStart || created > 0) await sendOutbox(); // startDate ที่เพิ่งเข้าคิว / ยอดเหลือที่เพิ่งสร้าง
  } catch (e) { fail(e); }
  await refreshOutboxCount();
  syncError.value = failure;
}

async function applyPull(data: any): Promise<boolean> {
  let queuedStart = false;
  const d = await db();
  const tx = d.transaction([...TABLES, ...KV, 'outbox'], 'readwrite');
  for (const t of TABLES) {
    // backend เก่าที่ยังไม่ส่งตารางหุ้นมา: คงข้อมูลหุ้นในเครื่องไว้ ไม่ล้าง
    if (isStock(t) && !Array.isArray(data[t])) continue;
    await tx.objectStore(t).clear();
    for (const r of data[t] ?? []) await tx.objectStore(t).put(r);
  }
  const localStart = await tx.objectStore('settings').get('startDate');
  await tx.objectStore('settings').clear();
  if (localStart && data.settings?.startDate === undefined) {
    // เซิร์ฟเวอร์ยังไม่มี startDate: คงค่าในเครื่องไว้และส่งขึ้นไปในรอบถัดไป
    await tx.objectStore('settings').put(localStart);
    queuedStart = true;
    await tx.objectStore('outbox').put({ k: 'settings:startDate', table: 'settings', row: localStart, seq: nextSeq() } satisfies OutboxEntry);
  }
  for (const [key, value] of Object.entries(data.settings ?? {})) await tx.objectStore('settings').put({ key, value });
  await tx.objectStore('overrides').clear();
  for (const [key, value] of Object.entries(data.overrides ?? {})) if (typeof value === 'number' && Number.isFinite(value)) await tx.objectStore('overrides').put({ key, value });
  // ทับด้วยแถวที่ยังไม่ได้ส่ง เพื่อไม่ให้การแก้ไขในเครื่องหายไป
  const pendingRows: OutboxEntry[] = await tx.objectStore('outbox').getAll();
  for (const e of pendingRows) {
    if (e.table === 'overrides' && e.row.value == null) await tx.objectStore('overrides').delete(e.row.key);
    else await tx.objectStore(e.table).put(e.row);
  }
  await tx.done;
  await loadStateOnly();
  return queuedStart;
}

async function loadStateOnly() {
  const d = await db();
  const s = emptyState();
  for (const t of CORE_TABLES) (s as any)[t] = await d.getAll(t);
  for (const r of await d.getAll('settings')) (s.settings as any)[r.key] = r.value;
  for (const r of await d.getAll('overrides')) s.overrides[r.key] = r.value;
  state.value = s;
  stockEvents.value = await d.getAll('stock_events');
  stockInbox.value = await d.getAll('stock_inbox');
}

/** ล้างข้อมูลในเครื่องทั้งหมดรวมคิวส่ง — ใช้เฉพาะหน้าตั้งค่าครั้งแรก (ยังไม่มี config จึงไม่มีข้อมูลจริงให้เสีย) เพื่อทิ้งเศษจากความพยายามที่ล้มเหลว */
export async function discardLocal(): Promise<void> {
  const d = await db();
  const queued: OutboxEntry[] = await d.getAll('outbox');
  // leftover_* ถูกสร้างซ้ำได้แน่นอนโดย runDueTransfers จึงทิ้งได้; savings15/extra_rest สร้างตอนบันทึกรายรับเท่านั้น ห้ามทิ้ง
  // แถวหุ้น (stock_events/stock_inbox) เป็นข้อมูลจริงของผู้ใช้เสมอ: ไม่อยู่ในรายการทิ้งได้ จึงปฏิเสธ
  const discardable = (e: OutboxEntry) => e.table === 'wallets' || e.table === 'settings' || e.table === 'overrides'
    || (e.table === 'pending' && typeof e.row?.key === 'string' && e.row.key.startsWith('leftover_'));
  if (!queued.every(discardable)) throw new Error('unsynced data present');
  const tx = d.transaction([...TABLES, ...KV, 'outbox', PREVIEWS], 'readwrite');
  for (const n of [...TABLES, ...KV, 'outbox', PREVIEWS]) await tx.objectStore(n).clear();
  await tx.done;
  await loadStateOnly();
  await refreshOutboxCount();
}

export async function saveSlipPreview(p: SlipPreview): Promise<void> {
  await (await db()).put(PREVIEWS, p);
}
export async function deleteSlipPreview(hash: string): Promise<void> {
  await (await db()).delete(PREVIEWS, hash);
}
/** ลบรูปย่อที่ไม่มีใบรอตรวจ (status 'review') ใช้แล้ว; คืนจำนวนที่ลบ */
export async function pruneSlipPreviews(): Promise<number> {
  const d = await db();
  const tx = d.transaction(['stock_inbox', PREVIEWS], 'readwrite');
  const keep = new Set<string>();
  for (const it of (await tx.objectStore('stock_inbox').getAll()) as InboxItem[]) if (it.status === 'review' && it.imageHash) keep.add(it.imageHash);
  let n = 0;
  for (const h of (await tx.objectStore(PREVIEWS).getAllKeys()) as string[]) {
    if (!keep.has(h)) { await tx.objectStore(PREVIEWS).delete(h); n++; }
  }
  await tx.done;
  return n;
}
export async function getSlipPreview(hash: string): Promise<SlipPreview | undefined> {
  return (await db()).get(PREVIEWS, hash);
}

/** sync อัตโนมัติ: เมื่อกลับมาออนไลน์ และทุก 60 วินาที; คืนฟังก์ชันหยุด */
export function startAutoSync(): () => void {
  const setOn = () => { online.value = true; void sync(); };
  const setOff = () => { online.value = false; };
  window.addEventListener('online', setOn);
  window.addEventListener('offline', setOff);
  const timer = setInterval(() => { if (online.value) void sync(); }, 60_000);
  return () => { window.removeEventListener('online', setOn); window.removeEventListener('offline', setOff); clearInterval(timer); };
}
