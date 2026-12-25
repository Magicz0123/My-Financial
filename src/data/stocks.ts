import { computed, signal } from '@preact/signals';
import type { DateStr, Tx } from '../core/types';
import type { Dec, InboxItem, StockEvent } from '../stocks/types';
import { addChecked, checkedOf, isChecked } from '../stocks/checked';
import { computeLedger, marketOf, type CostMethod, type Ledger } from '../stocks/ledger';
import { bkkDate } from '../core/time';
import { portfolioSummary } from '../stocks/portfolio';
import { parseDec, q, qToDecExact, toSatangForBudget } from '../stocks/num';
import { t } from '../ui/strings';
import { callApi } from './api';
import { deleteSlipPreview, save, saveSetting, saveTx, state, stockEvents, stockInbox } from './store';

export { stockEvents, stockInbox };

/* ---------- ราคา (เก็บราคาดีล่าสุดไว้ใน localStorage ให้รอดการรีโหลด) ---------- */

export interface PricePoint { price: Dec; at: string; /** 'manual' = ผู้ใช้กรอกเอง (ไม่ใช่ราคาตลาดที่ดึงมา) */ source?: 'manual' }
interface PriceCache { prices: Record<string, PricePoint>; usdThb: PricePoint | null; daily: Record<DateStr, Dec> }
const PRICE_KEY = 'fin.stockPrices';

function loadPriceCache(): PriceCache {
  try {
    const raw = localStorage.getItem(PRICE_KEY);
    const c = raw ? JSON.parse(raw) : null;
    if (c && typeof c === 'object') {
      return {
        prices: c.prices && typeof c.prices === 'object' ? c.prices : {},
        usdThb: c.usdThb && typeof c.usdThb.price === 'string' ? c.usdThb : null,
        daily: c.daily && typeof c.daily === 'object' ? c.daily : {},
      };
    }
  } catch { /* เสีย/อ่านไม่ได้: เริ่มว่าง */ }
  return { prices: {}, usdThb: null, daily: {} };
}
const cache0 = loadPriceCache();

/** ราคาล่าสุดที่ได้ต่อหุ้นที่ถือ (คีย์ = Holding.symbol: ชื่อหุ้นตัวใหญ่ ไม่มีตลาดนำหน้า เช่น 'AAPL') */
export const prices = signal<Record<string, PricePoint>>(cache0.prices);
/** USDTHB ปัจจุบันล่าสุดที่ได้ ({ now, at }) */
export const usdThb = signal<{ now: Dec; at: string } | null>(cache0.usdThb ? { now: cache0.usdThb.price, at: cache0.usdThb.at } : null);
/** เรทรายวัน (ปิดล่าสุดในช่วงก่อนวันนั้น) ตามวันที่ */
export const dailyRates = signal<Record<DateStr, Dec>>(cache0.daily);
/** ข้อผิดพลาดการดึงราคาครั้งล่าสุด (null = ปกติ) */
export const pricesError = signal<string | null>(null);

function persistPrices() {
  try {
    const u = usdThb.value;
    const c: PriceCache = { prices: prices.value, usdThb: u ? { price: u.now, at: u.at } : null, daily: dailyRates.value };
    localStorage.setItem(PRICE_KEY, JSON.stringify(c));
  } catch { /* เต็ม/ปิดไว้: ใช้ในหน่วยความจำต่อ */ }
}

/** ผู้ใช้กรอกราคาเอง (ใช้เมื่อราคาเก่ากว่า 1 วันทำการหรือไม่มี). ราคานี้ถูกแทนด้วยราคาที่ดึงมาเมื่อมีเวลาใหม่กว่า. ไม่ผ่าน parse → false */
export function setManualPrice(symbol: string, text: string, now: Date = new Date()): boolean {
  const p = parseDec(text);
  if (p === null || q(p).n <= 0n) return false;
  prices.value = { ...prices.value, [symbol]: { price: p, at: now.toISOString(), source: 'manual' } };
  persistPrices();
  return true;
}

export const dailyRate = (date: DateStr): Dec | null => dailyRates.value[date] ?? null;

export const ledger = computed(() => computeLedger(stockEvents.value, dailyRate));

/* ---------- คำเตือน: ที่ต้องตรวจ / ที่ตรวจแล้ว (ไม่เปลี่ยนตัวเลขใด ๆ) ---------- */
const splitWarnings = computed(() => {
  const c = checkedOf(state.value?.settings.stockChecked);
  const byId = new Map(stockEvents.value.map((e) => [e.id, e]));
  const open: Ledger['warnings'] = [], done: Ledger['warnings'] = [];
  for (const w of ledger.value.warnings) (isChecked(c, w, byId.get(w.eventId)) ? done : open).push(w);
  return { open, done };
});
export const openWarnings = computed(() => splitWarnings.value.open);
export const checkedWarnings = computed(() => splitWarnings.value.done);
export const markChecked = (ws: Ledger['warnings']): Promise<void> =>
  saveSetting('stockChecked', addChecked(checkedOf(state.value?.settings.stockChecked), ws, stockEvents.value));
export const uncheckAll = (): Promise<void> => saveSetting('stockChecked', {});
/**
 * เรทที่ใช้คิดมูลค่าดอลลาร์: USDTHB ปัจจุบัน ถ้าไม่มี (ชีตให้ #N/A) ใช้เรทปิดรายวันล่าสุดที่รู้แทน (estimated = ประมาณ)
 * ไม่มีทั้งคู่ → null
 */
export const usdThbEffective = computed<{ now: Dec; estimated: false } | { now: Dec; estimated: true; date: DateStr } | null>(() => {
  const u = usdThb.value;
  if (u) return { now: u.now, estimated: false };
  const d = dailyRates.value;
  const last = Object.keys(d).filter((k) => isDec(d[k])).sort().pop();
  return last ? { now: d[last], estimated: true, date: last } : null;
});
/* ---------- วิธีคิดต้นทุน (จำไว้ในเครื่องนี้เท่านั้น ไม่ซิงก์) ---------- */
const METHOD_KEY = 'fin.stockCostMethod';
function loadMethod(): CostMethod {
  try { return localStorage.getItem(METHOD_KEY) === 'avg' ? 'avg' : 'fifo'; } catch { return 'fifo'; }
}
/** 'fifo' = แยก lot ขาย lot เก่าสุดก่อน (ค่าเริ่มต้น), 'avg' = ต้นทุนเฉลี่ยแบบ Dime */
export const costMethod = signal<CostMethod>(loadMethod());
export function setCostMethod(m: CostMethod) {
  costMethod.value = m;
  try { localStorage.setItem(METHOD_KEY, m); } catch { /* ใช้ในหน่วยความจำต่อ */ }
}

export const portfolio = computed(() => {
  const r = usdThbEffective.value;
  return portfolioSummary(ledger.value, prices.value, r?.now ?? null, { rateEstimated: !!r?.estimated, method: costMethod.value });
});

const SYMBOL_RE = /^[A-Za-z0-9:._-]{1,32}$/;
const MAX_SYMBOLS = 50;
const MAX_DATES = 200;
const isDec = (v: unknown): v is Dec => typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v);
const hasSlipRate = (e: StockEvent) => { try { return !!e.rate && q(e.rate).n > 0n; } catch { return false; } };
const USD_KINDS: StockEvent['kind'][] = ['buy', 'sell', 'dividend', 'free_share'];
/** event นี้ต้องใช้เรทรายวันไหม: เกี่ยวกับดอลลาร์ (หุ้น US หรือแลกเงิน) และไม่มีเรทบนสลิป */
export const needsDaily = (e: StockEvent): boolean => !e.deleted && !hasSlipRate(e) && /^\d{4}-\d{2}-\d{2}$/.test(e.date)
  && (e.kind === 'fx_buy' || e.kind === 'fx_sell' || (USD_KINDS.includes(e.kind) && marketOf(e) === 'US'));
/** เรทรายวันของวันที่เก่ากว่านี้ (≥ 3 วันก่อนวันนี้) ถือว่านิ่งแล้ว เก็บถาวร; วันที่ใหม่กว่าดึงใหม่ทุกครั้ง */
const settledBefore = (now: Date): DateStr => {
  const d = new Date(bkkDate(now) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 3);
  return d.toISOString().slice(0, 10);
};
/** รับค่าใหม่เมื่อไม่มีค่าเดิม หรือเวลาของค่าใหม่ไม่เก่ากว่าค่าเดิม */
const newer = (prev: { at: string } | null | undefined, at: string) => !prev || at >= prev.at;

/**
 * ดึงราคาหุ้น US ที่ถืออยู่ (หุ้นไทยกรอกราคาเอง) + USDTHB ปัจจุบัน + เรทรายวันของทุกวันที่มีรายการที่ไม่มีเรทบนสลิป (ที่ยังไม่มีในเครื่อง)
 * ค่าที่ได้เป็น null (#N/A ฯลฯ) → คงราคาดีล่าสุดไว้. ไม่ throw: ข้อผิดพลาดไปที่ pricesError
 */
let pricing: Promise<void> | null = null;
export function refreshPrices(now: Date = new Date()): Promise<void> {
  return (pricing ??= doRefreshPrices(now).finally(() => { pricing = null; }));
}

async function doRefreshPrices(now: Date): Promise<void> {
  const bySym = new Map<string, string>(); // query → key ที่เก็บ (= h.symbol ชื่อหุ้นไม่มีตลาดนำหน้า)
  for (const h of ledger.value.holdings) {
    if (h.market === 'TH') continue; // GOOGLEFINANCE ไม่มีราคาหุ้นไทย (#N/A เสมอ): ไม่ขอ, ใช้ราคาที่กรอกเองเท่านั้น
    const qs = h.querySymbol || h.symbol;
    if (SYMBOL_RE.test(qs)) bySym.set(qs, h.symbol);
  }
  const have = dailyRates.value;
  const cutoff = settledBefore(now);
  const want = stockEvents.value.filter(needsDaily).map((e) => e.date);
  // ถือดอลลาร์อยู่ (หุ้น US หรือเงินสด USD) แต่ยังไม่มีเรทปัจจุบัน → ขอเรทปิดของวันนี้ (เวลาไทย) ไว้เป็นเรทสำรอง
  const holdsUsd = ledger.value.holdings.some((h) => h.market === 'US') || ledger.value.usdLots.some((l) => l.usdLeft.n > 0n);
  if (holdsUsd && !usdThb.value) want.push(bkkDate(now));
  const dates = [...new Set(want)].filter((d) => have[d] === undefined || d > cutoff).sort();
  const symbols = [...bySym.keys()];
  const rounds = Math.max(1, Math.ceil(symbols.length / MAX_SYMBOLS), Math.ceil(dates.length / MAX_DATES));
  try {
    for (let i = 0; i < rounds; i++) {
      const res = await callApi('prices', {
        symbols: symbols.slice(i * MAX_SYMBOLS, (i + 1) * MAX_SYMBOLS),
        dates: dates.slice(i * MAX_DATES, (i + 1) * MAX_DATES),
      });
      const nextP = { ...prices.value };
      for (const [qs, p] of Object.entries((res.prices ?? {}) as Record<string, { price: unknown; at: unknown }>)) {
        const key = bySym.get(qs);
        if (key && p && isDec(p.price) && typeof p.at === 'string' && newer(nextP[key], p.at)) nextP[key] = { price: p.price, at: p.at };
      }
      prices.value = nextP;
      const u = res.usdThb;
      if (u && isDec(u.now) && typeof u.at === 'string' && newer(usdThb.value, u.at)) usdThb.value = { now: u.now, at: u.at };
      const nextD = { ...dailyRates.value };
      for (const [d, v] of Object.entries((res.daily ?? {}) as Record<string, unknown>)) if (isDec(v)) nextD[d] = v;
      dailyRates.value = nextD;
      persistPrices();
    }
    pricesError.value = null;
  } catch (e) {
    pricesError.value = e instanceof Error ? e.message : 'network';
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (v: string) => {
  if (!DATE_RE.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

/** เรทของวันหนึ่ง: settled = วันนั้นเก่ากว่าเส้นตัด (≤ settledBefore) ค่านิ่งแล้ว ใช้บันทึกได้; false = ยังไม่ปิด แสดงดูได้อย่างเดียว */
export interface DayRate { rate: Dec; settled: boolean }

/**
 * เรท USD/THB ของหลายวันจากชีต (ใช้เติมช่องเรทในฟอร์ม) ในการเรียก 'prices' ครั้งเดียว (วันที่ไม่ซ้ำ):
 * วันที่นิ่งแล้วและมีในเครื่อง → ใช้เลย; วันที่ใหม่กว่าเส้นตัด (เส้นเดียวกับ refreshPrices) → ถามใหม่เสมอ
 * ได้ค่าแล้วเก็บลง dailyRates. ไม่ได้ (null/#N/A/เน็ตหลุด/วันที่ผิด) → null ไม่ throw
 */
export async function fetchDailyRates(dates: DateStr[], now: Date = new Date()): Promise<Record<DateStr, DayRate | null>> {
  const cutoff = settledBefore(now);
  const out: Record<DateStr, DayRate | null> = {};
  const ask: DateStr[] = [];
  for (const d of new Set(dates)) {
    out[d] = null;
    if (!realDay(d)) continue;
    const have = dailyRates.value[d];
    if (isDec(have) && d <= cutoff) out[d] = { rate: have, settled: true };
    else ask.push(d);
  }
  for (let i = 0; i < ask.length; i += MAX_DATES) {
    const chunk = ask.slice(i, i + MAX_DATES);
    try {
      const res = await callApi('prices', { symbols: [], dates: chunk });
      const got = (res.daily ?? {}) as Record<string, unknown>;
      const next = { ...dailyRates.value };
      for (const d of chunk) {
        const v = got[d];
        if (isDec(v)) { next[d] = v; out[d] = { rate: v, settled: d <= cutoff }; }
      }
      dailyRates.value = next;
      persistPrices();
    } catch { /* เน็ตหลุด: วันที่ในชุดนี้ได้ null (หรือค่าเดิมที่ยังไม่ปิดด้านล่าง) */ }
    for (const d of chunk) {
      const have = dailyRates.value[d];
      if (!out[d] && isDec(have)) out[d] = { rate: have, settled: false }; // ค่าเก่าที่ยังไม่ปิด: ให้ดูได้เท่านั้น
    }
  }
  return out;
}

/** เรทของวันเดียว (ดู fetchDailyRates) */
export async function fetchDailyRate(date: DateStr, now: Date = new Date()): Promise<DayRate | null> {
  return (await fetchDailyRates([date], now))[date] ?? null;
}

/* ---------- รายการหุ้น / รอตรวจ ---------- */

/**
 * บันทึก/แก้/ลบ (soft) รายการเอง. ฝาก/ถอนที่ระบุ walletId จะเขียน tx โอนย้ายเฟส 1 (st-<id>) ตามด้วย; ลบหรือเปลี่ยนชนิด → tx นั้นถูกลบตาม
 * ตรวจก่อนเขียน: ถ้าไม่ผ่านจะไม่บันทึกอะไรเลย
 */
export async function saveStockEvent(e: StockEvent): Promise<void> {
  const prevTx = state.value?.txs.find((x) => x.id === `st-${e.id}`);
  const tx = e.deleted || !e.walletId ? null : transferTx(e, prevTx); // ไม่มี walletId = ไม่มีบัญชีให้โอน (เก็บแค่รายการ)
  await save('stock_events', e);
  if (tx) await saveTx(tx);
  else if (prevTx && !prevTx.deleted) await saveTx({ ...prevTx, deleted: true });
}

const nowIso = () => new Date().toISOString();

/**
 * deposit/withdraw → tx โอนย้ายเฟส 1 id st-<eventId> ระหว่างบัญชีธนาคาร (event.walletId) กับกระเป๋าลงทุน; ชนิดอื่น → null
 * ไม่ผ่าน (ไม่มีกระเป๋าลงทุน/ธนาคาร/ยอดไม่ถูก) → throw ก่อนเขียนอะไร
 */
function transferTx(event: StockEvent, prevTx: Tx | undefined): Tx | null {
  if (event.kind !== 'deposit' && event.kind !== 'withdraw') return null;
  const wallets = state.value?.wallets ?? [];
  const inv = wallets.find((w) => w.role === 'investment' && !w.archived) ?? wallets.find((w) => w.role === 'investment');
  if (!inv) throw new Error(t('skNoInvestmentWallet'));
  const bank = wallets.find((w) => w.id === event.walletId);
  if (!bank || bank.id === inv.id) throw new Error(t('skNoBankWallet'));
  let amount = 0;
  try { amount = toSatangForBudget(q(event.thb ?? event.amount ?? '')); } catch { amount = 0; }
  if (!(amount > 0)) throw new Error(t('skBadAmount'));
  const dep = event.kind === 'deposit';
  return {
    id: `st-${event.id}`, date: event.date, kind: 'transfer', amount,
    walletId: dep ? bank.id : inv.id, toWalletId: dep ? inv.id : bank.id,
    note: event.note, createdAt: prevTx?.createdAt ?? nowIso(),
  };
}

/**
 * ยืนยันรายการรอตรวจ: event id = se-<inboxId> (ยืนยันซ้ำ = เขียนทับ ไม่ซ้ำ) แล้ว inbox → confirmed
 * deposit/withdraw → tx โอนย้ายเฟส 1 id st-<eventId> ระหว่างบัญชีธนาคาร (edited.walletId) กับกระเป๋าลงทุน
 * ปันผลไม่แตะ tx เฟส 1. ตรวจทุกอย่างก่อนเขียน: ถ้าไม่ผ่านจะไม่บันทึกอะไรเลย
 */
export async function confirmInbox(item: InboxItem, edited: StockEvent): Promise<StockEvent> {
  if (item.status === 'discarded') throw new Error(t('skInboxDiscarded'));
  const id = `se-${item.id}`;
  const prev = stockEvents.value.find((e) => e.id === id);
  // ช่องว่าง '' = ไม่มีค่า (ไม่เก็บลงชีต และไม่ใช้คำนวณ)
  const cleaned = Object.fromEntries(Object.entries(edited).filter(([, v]) => v !== '' && v !== undefined)) as StockEvent;
  const event: StockEvent = { ...cleaned, id, createdAt: prev?.createdAt ?? (edited.createdAt || nowIso()) };
  const prevTx = state.value?.txs.find((x) => x.id === `st-${id}`);

  const tx = transferTx(event, prevTx);

  await save('stock_events', event);
  if (tx) await saveTx(tx);
  else if (prevTx && !prevTx.deleted) await saveTx({ ...prevTx, deleted: true }); // เคยเป็นฝาก/ถอน แล้วแก้เป็นชนิดอื่น
  await save('stock_inbox', { ...item, status: 'confirmed' as const });
  await dropPreview(item);
  return event;
}

export async function discardInbox(id: string): Promise<void> {
  const it = stockInbox.value.find((x) => x.id === id);
  if (!it) return;
  await save('stock_inbox', { ...it, status: 'discarded' as const });
  await dropPreview(it);
}

/** รายการนี้ตรวจเสร็จแล้ว: ลบรูปย่อของมัน เว้นแต่ยังมีใบรอตรวจอื่นใช้รูปเดียวกัน. ลบไม่ได้ก็ข้าม (เก็บกวาดตอนเปิดแอพ) */
async function dropPreview(item: InboxItem): Promise<void> {
  if (!item.imageHash) return;
  if (stockInbox.value.some((x) => x.id !== item.id && x.status === 'review' && x.imageHash === item.imageHash)) return;
  try { await deleteSlipPreview(item.imageHash); } catch { /* ไม่เป็นไร */ }
}

const normDec = (v: Dec | undefined): string => {
  if (v === undefined || v === null || v === '') return '';
  try { return qToDecExact(q(v)) ?? String(v); } catch { return String(v).trim(); }
};
/** hash สำรอง: ชนิด+สัญลักษณ์+จำนวน+วันที่+ยอด (ยอด = amount ถ้าไม่มีใช้ thb/usd/net/gross) */
const fallbackKey = (e: Partial<StockEvent>) => [
  e.kind ?? '', (e.symbol ?? '').trim().toUpperCase(), normDec(e.shares), e.date ?? '',
  normDec(e.amount ?? e.thb ?? e.usd ?? e.net ?? e.gross),
].join('|');

/**
 * รายการนี้ซ้ำกับที่บันทึกแล้วไหม (ไม่นับที่ลบแล้ว และไม่นับตัวเอง = selfId/draft.id)
 * มี orderRef → ซ้ำเมื่อ orderRef ตรงกัน หรือ hash สำรองตรงกับรายการที่ไม่มี orderRef
 * ไม่มี orderRef → ใช้ hash สำรองกับทุกรายการ
 */
export function isDuplicate(draft: Partial<StockEvent>, selfId: string | undefined = draft.id): StockEvent | null {
  const ref = draft.orderRef?.trim();
  const live = stockEvents.value.filter((e) => !e.deleted && e.id !== selfId);
  if (ref) {
    const byRef = live.find((e) => e.orderRef?.trim() === ref);
    if (byRef) return byRef;
  }
  const key = fallbackKey(draft);
  return live.find((e) => (!ref || !e.orderRef?.trim()) && fallbackKey(e) === key) ?? null;
}
