import { computed, signal } from '@preact/signals';
import type { DateStr, Tx } from '../core/types';
import type { Dec, InboxItem, StockEvent } from '../stocks/types';
import { computeLedger } from '../stocks/ledger';
import { portfolioSummary } from '../stocks/portfolio';
import { q, qToDecExact, toSatangForBudget } from '../stocks/num';
import { t } from '../ui/strings';
import { callApi } from './api';
import { putFromServer, save, saveTx, state, stockEvents, stockInbox } from './store';

export { stockEvents, stockInbox };

/* ---------- ราคา (เก็บราคาดีล่าสุดไว้ใน localStorage ให้รอดการรีโหลด) ---------- */

export interface PricePoint { price: Dec; at: string }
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

/** ราคาล่าสุดที่ได้ต่อสัญลักษณ์ (คีย์ = symbol ตามที่เก็บใน event) */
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

export const dailyRate = (date: DateStr): Dec | null => dailyRates.value[date] ?? null;

export const ledger = computed(() => computeLedger(stockEvents.value, dailyRate));
export const portfolio = computed(() => portfolioSummary(ledger.value, prices.value, usdThb.value?.now ?? null));

const SYMBOL_RE = /^[A-Za-z0-9:._-]{1,32}$/;
const MAX_SYMBOLS = 50;
const MAX_DATES = 200;
const isDec = (v: unknown): v is Dec => typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v);
/** สัญลักษณ์ที่ส่งให้ GOOGLEFINANCE: หุ้นไทย (ไม่มีตลาดนำหน้า) → 'SYMBOL:BKK' (สเปก 6) */
const querySymbol = (market: string, symbol: string) => (market === 'TH' && !symbol.includes(':') ? `${symbol}:BKK` : symbol);
const hasSlipRate = (e: StockEvent) => { try { return !!e.rate && q(e.rate).n > 0n; } catch { return false; } };

/**
 * ดึงราคาหุ้นที่ถืออยู่ + USDTHB ปัจจุบัน + เรทรายวันของทุกวันที่มีรายการที่ไม่มีเรทบนสลิป (ที่ยังไม่มีในเครื่อง)
 * ค่าที่ได้เป็น null (#N/A ฯลฯ) → คงราคาดีล่าสุดไว้. ไม่ throw: ข้อผิดพลาดไปที่ pricesError
 */
export async function refreshPrices(): Promise<void> {
  const bySym = new Map<string, string>(); // query → key ที่เก็บ
  for (const h of ledger.value.holdings) {
    const qs = querySymbol(h.market, h.symbol);
    if (SYMBOL_RE.test(qs)) bySym.set(qs, h.symbol);
  }
  const have = dailyRates.value;
  const dates = [...new Set(stockEvents.value.filter((e) => !e.deleted && !hasSlipRate(e) && /^\d{4}-\d{2}-\d{2}$/.test(e.date)).map((e) => e.date))]
    .filter((d) => have[d] === undefined).sort();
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
        if (key && p && isDec(p.price) && typeof p.at === 'string') nextP[key] = { price: p.price, at: p.at };
      }
      prices.value = nextP;
      const u = res.usdThb;
      if (u && isDec(u.now) && typeof u.at === 'string') usdThb.value = { now: u.now, at: u.at };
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

/* ---------- รายการหุ้น / รอตรวจ ---------- */

export async function saveStockEvent(e: StockEvent): Promise<void> {
  await save('stock_events', e);
}

const nowIso = () => new Date().toISOString();

/**
 * ยืนยันรายการรอตรวจ: event id = se-<inboxId> (ยืนยันซ้ำ = เขียนทับ ไม่ซ้ำ) แล้ว inbox → confirmed
 * deposit/withdraw → tx โอนย้ายเฟส 1 id st-<eventId> ระหว่างบัญชีธนาคาร (edited.walletId) กับกระเป๋าลงทุน
 * ปันผลไม่แตะ tx เฟส 1. ตรวจทุกอย่างก่อนเขียน: ถ้าไม่ผ่านจะไม่บันทึกอะไรเลย
 */
export async function confirmInbox(item: InboxItem, edited: StockEvent): Promise<StockEvent> {
  const id = `se-${item.id}`;
  const prev = stockEvents.value.find((e) => e.id === id);
  const event: StockEvent = { ...edited, id, createdAt: prev?.createdAt ?? (edited.createdAt || nowIso()) };
  const s = state.value;
  const txId = `st-${id}`;
  const prevTx = s?.txs.find((x) => x.id === txId);

  let tx: Tx | null = null;
  if (event.kind === 'deposit' || event.kind === 'withdraw') {
    const wallets = s?.wallets ?? [];
    const inv = wallets.find((w) => w.role === 'investment' && !w.archived) ?? wallets.find((w) => w.role === 'investment');
    if (!inv) throw new Error(t('skNoInvestmentWallet'));
    const bank = wallets.find((w) => w.id === event.walletId);
    if (!bank || bank.id === inv.id) throw new Error(t('skNoBankWallet'));
    let amount = 0;
    try { amount = toSatangForBudget(q(event.thb ?? event.amount ?? '')); } catch { amount = 0; }
    if (!(amount > 0)) throw new Error(t('skBadAmount'));
    const dep = event.kind === 'deposit';
    tx = {
      id: txId, date: event.date, kind: 'transfer', amount,
      walletId: dep ? bank.id : inv.id, toWalletId: dep ? inv.id : bank.id,
      note: event.note, createdAt: prevTx?.createdAt ?? nowIso(),
    };
  }

  await save('stock_events', event);
  if (tx) await saveTx(tx);
  else if (prevTx && !prevTx.deleted) await saveTx({ ...prevTx, deleted: true }); // เคยเป็นฝาก/ถอน แล้วแก้เป็นชนิดอื่น
  await save('stock_inbox', { ...item, status: 'confirmed' as const });
  return event;
}

export async function discardInbox(id: string): Promise<void> {
  const it = stockInbox.value.find((x) => x.id === id);
  if (it) await save('stock_inbox', { ...it, status: 'discarded' as const });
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

/* ---------- อัปโหลดสลิป ---------- */

export interface SlipImage { mime: string; base64: string }
export interface UploadDeps { resize?: (f: File) => Promise<SlipImage>; sleep?: (ms: number) => Promise<void> }

const BATCH = 4; // = SLIP_MAX_IMAGES ของ backend
const ATTEMPTS = 3;
const MAX_SIDE = 1600;
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

function blobToBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => { const s = String(r.result); resolve(s.slice(s.indexOf(',') + 1)); };
    r.onerror = () => reject(r.error ?? new Error('read_failed'));
    r.readAsDataURL(b);
  });
}

/** ย่อรูปฝั่งเครื่อง: ด้านยาวสุด ≤ 1600 px, JPEG คุณภาพ 0.8. ถอดรูปไม่ได้ (เช่น HEIC บางเบราว์เซอร์) → ส่งไฟล์เดิม */
export async function resizeImage(f: File): Promise<SlipImage> {
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no_canvas');
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.8));
    if (!blob) throw new Error('encode_failed');
    return { mime: 'image/jpeg', base64: await blobToBase64(blob) };
  } catch {
    const mime = ALLOWED.includes(f.type) ? f.type : 'image/jpeg';
    return { mime, base64: await blobToBase64(f) };
  }
}

const apiError = (e: unknown) => (e instanceof Error ? e.message : 'network');

/**
 * อัปโหลดหลายรูป: ชุดละ ≤ 4 ต่อ readSlips. 'busy' หรือ partial:true → ส่งรูปที่เหลือซ้ำ (สูงสุด 3 ครั้งต่อชุด, หน่วงเพิ่มขึ้น)
 * backend กันซ้ำด้วย hash ของรูปจึงส่งซ้ำได้ปลอดภัย. รายการที่ได้เก็บลงเครื่องทันที (ไม่เข้าคิวส่ง เพราะเซิร์ฟเวอร์เขียนแล้ว)
 */
export async function uploadSlips(files: File[], deps: UploadDeps = {}): Promise<InboxItem[]> {
  const resize = deps.resize ?? resizeImage;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const out: InboxItem[] = [];
  for (let b = 0; b < files.length; b += BATCH) {
    let remaining = await Promise.all(files.slice(b, b + BATCH).map((f) => resize(f)));
    for (let attempt = 1; remaining.length > 0; attempt++) {
      if (attempt > ATTEMPTS) throw new Error(t('skSlipsBusy'));
      if (attempt > 1) await sleep(1000 * 2 ** (attempt - 2));
      let res: any;
      try {
        res = await callApi('readSlips', { images: remaining });
      } catch (e) {
        const code = apiError(e);
        if (code === 'busy') continue;
        if (code === 'ai_not_configured') throw new Error(t('skAiNotConfigured'));
        throw new Error(`${t('skSlipsFailed')} (${code})`);
      }
      const items: InboxItem[] = Array.isArray(res.items) ? res.items : [];
      if (items.length) await putFromServer('stock_inbox', items);
      out.push(...items);
      remaining = res.partial ? remaining.slice(items.length) : [];
    }
  }
  return out;
}
