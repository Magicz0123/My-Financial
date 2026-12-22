import type { Wallet } from '../core/types';
import { fetchDailyRate, fetchDailyRates, type DayRate } from '../data/stocks';
import { parseDec, q } from '../stocks/num';
import { tradeView } from '../stocks/tradeView';
import type { Q, StockEvent, StockEventKind } from '../stocks/types';
import { num } from './stockFmt';
import { strings, t } from './strings';

/** ส่วนฟอร์มรายการหุ้นที่ใช้ร่วมกัน: หน้ารอตรวจสลิป (StockInbox) และหน้าเพิ่ม/แก้เอง (StockEventForm) */
export type Form = Record<string, string>;
/*
 * ช่องภายในของฟอร์ม (ขึ้นต้นด้วย _ ไม่บันทึก):
 * _rateDaily = เรทของวันนั้นจากชีตที่เติมให้ (ผู้ใช้ไม่แก้ → rateSource 'daily' + estimated),
 * _rateHint = เรทของวันที่ยังไม่ปิด (แสดงดูอย่างเดียว ไม่บันทึก: ช่องเรทว่างไว้ให้ refreshPrices ดึงเรทจริงภายหลัง),
 * _rateStatus = '' | 'loading' | 'ok' | 'unsettled' | 'fail'
 */

export const KINDS: StockEventKind[] = ['buy', 'sell', 'dividend', 'fx_buy', 'fx_sell', 'deposit', 'withdraw', 'split', 'free_share'];
export const FEES = ['commission', 'vat', 'otherFee'];
/** ช่องตัวเลขของแต่ละชนิด (ตามลำดับที่แสดง) */
export const NUM: Record<StockEventKind, string[]> = {
  buy: ['shares', 'price', 'amount', 'rate', ...FEES],
  sell: ['shares', 'price', 'amount', 'rate', ...FEES],
  dividend: ['gross', 'whtRate', 'wht', 'net', 'rate', 'companyTaxRate'],
  fx_buy: ['thb', 'usd', 'rate'],
  fx_sell: ['thb', 'usd', 'rate'],
  deposit: ['thb'],
  withdraw: ['thb'],
  split: ['ratioFrom', 'ratioTo'],
  free_share: ['shares', 'price', 'rate'],
};
/** ชนิดที่มีช่องเรทเฉพาะหุ้น US: มีเรท → rateSource 'slip', ไม่มีเรท → ไม่มี rateSource (ใช้เรทรายวัน) */
export const US_RATE_KINDS: StockEventKind[] = ['buy', 'sell', 'dividend', 'free_share'];
/** ช่องตัวเลขที่ใช้จริงตามตลาด: เรทเฉพาะ US, ภาษีที่บริษัทจ่ายเฉพาะ TH */
export function numsFor(kind: StockEventKind, market: string): string[] {
  return NUM[kind].filter((k) => (k !== 'companyTaxRate' || market === 'TH') && (k !== 'rate' || !US_RATE_KINDS.includes(kind) || market === 'US'));
}
export const HAS_SYMBOL: StockEventKind[] = ['buy', 'sell', 'dividend', 'split', 'free_share'];
export const ALL_NUM = [...new Set(Object.values(NUM).flat())];
export const REQUIRED: Record<StockEventKind, string[]> = {
  buy: ['shares', 'price'], sell: ['shares', 'price'], dividend: [], fx_buy: ['thb', 'usd'], fx_sell: ['thb', 'usd'],
  deposit: ['thb'], withdraw: ['thb'], split: ['ratioFrom', 'ratioTo'], free_share: ['shares'],
};
export const SYMBOL_RE = /^[A-Za-z0-9:._-]{1,32}$/;
export const label = (k: string) => strings.siLabels[k] ?? k;
export const isKind = (k: string): k is StockEventKind => (KINDS as string[]).includes(k);

export function realDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export interface Core {
  kind: StockEventKind | null;
  /** ตัวเลขที่ผ่าน parseDec และเป็นของชนิดนี้ */
  out: Record<string, unknown>;
  /** ทุกช่องที่ parse ได้ (ใช้ตรวจซ้ำแม้ฟอร์มยังไม่ครบ) */
  loose: Record<string, unknown>;
  errors: Record<string, string>;
  missing: string[];
}

/** ตรวจฟอร์ม: ตัวเลขผ่าน parseDec เก็บทุกหลักตามที่พิมพ์; ไม่ผ่าน → errors, ขาดช่องจำเป็น → missing */
export function checkForm(f: Form, opts: { requireFees?: boolean; wallets: Wallet[] }): Core {
  const errors: Record<string, string> = {};
  const missing: string[] = [];
  const loose: Record<string, unknown> = { kind: f.kind || undefined, symbol: f.symbol.trim().toUpperCase() || undefined, date: f.date || undefined, orderRef: f.orderRef.trim() || undefined };
  const kind = isKind(f.kind) ? f.kind : null;
  const nums = kind ? numsFor(kind, f.market) : [];
  const out: Record<string, unknown> = {};
  for (const k of ALL_NUM) {
    const raw = f[k].trim();
    if (raw === '') continue;
    const v = parseDec(raw);
    if (v === null) { if (nums.includes(k)) errors[k] = t('siBadNumber'); continue; }
    loose[k] = v;
    if (nums.includes(k)) out[k] = v;
  }
  if (!kind) { missing.push(label('kind')); return { kind, out, loose, errors, missing }; }
  if (!f.date) missing.push(label('date')); else if (!realDate(f.date)) errors.date = t('siBadDate');
  const sym = f.symbol.trim().toUpperCase();
  if (HAS_SYMBOL.includes(kind)) {
    if (!sym) missing.push(label('symbol')); else if (!SYMBOL_RE.test(sym)) errors.symbol = t('siBadSymbolIn');
    if (f.market !== 'US' && f.market !== 'TH') missing.push(label('market'));
  }
  for (const k of REQUIRED[kind]) if (out[k] === undefined && !errors[k]) missing.push(label(k));
  if (kind === 'dividend' && out.gross === undefined && out.net === undefined && !errors.gross && !errors.net) missing.push(`${label('gross')} / ${label('net')}`);
  if (opts.requireFees && (kind === 'buy' || kind === 'sell')) {
    for (const k of FEES) if (out[k] === undefined && !errors[k]) missing.push(label(k));
  }
  if (kind === 'deposit' || kind === 'withdraw') {
    const ok = opts.wallets.some((w) => w.id === f.walletId && w.role === 'normal' && !w.archived);
    if (!ok) missing.push(label('walletId'));
  }
  return { kind, out, loose, errors, missing };
}

/** event พื้นฐานจากฟอร์มที่ตรวจแล้ว (ยังไม่ใส่ข้อมูลเสริมของสลิป เช่น promoFree/rate จากร่าง AI) */
export function baseEvent(core: Core, f: Form, id: string, createdAt: string): Record<string, unknown> {
  const kind = core.kind as StockEventKind;
  const sym = f.symbol.trim().toUpperCase();
  const event: Record<string, unknown> = { id, kind, date: f.date, createdAt, ...core.out };
  if (HAS_SYMBOL.includes(kind) && sym) event.symbol = sym;
  if (f.orderRef.trim()) event.orderRef = f.orderRef.trim();
  if ((f.note ?? '').trim()) event.note = f.note.trim();
  if (HAS_SYMBOL.includes(kind) && (f.market === 'US' || f.market === 'TH')) event.market = f.market;
  if (event.market !== 'TH') delete event.companyTaxRate;
  if (US_RATE_KINDS.includes(kind)) {
    if (event.market !== 'US') delete event.rate;
    if (event.rate !== undefined) {
      const daily = !!f._rateDaily && f.rate.trim() === f._rateDaily;
      event.rateSource = daily ? 'daily' : 'slip';
      if (daily) event.estimated = true;
    }
  }
  if (kind === 'dividend') {
    if (dividendEstimated(event)) event.estimated = true; else delete event.estimated;
  }
  if ((kind === 'buy' || kind === 'sell') && (f.feeCurrency === 'USD' || f.feeCurrency === 'THB')) event.feeCurrency = f.feeCurrency;
  if (kind === 'deposit' || kind === 'withdraw') event.walletId = f.walletId;
  return event;
}

/**
 * ปันผลเป็น "ประมาณ" ด้วยเหตุผล 2 อย่างเท่านั้น: ยอดก่อนหักคิดย้อนจากยอดสุทธิ (มี net แต่ไม่มี gross และ wht — เหมือน ledger)
 * หรือใช้เรทรายวัน. เรทที่พิมพ์จากสลิป + gross อยู่บนสลิป → ไม่ประมาณ
 */
export function dividendEstimated(e: Record<string, unknown>): boolean {
  const backComputed = e.gross === undefined && e.net !== undefined && e.wht === undefined;
  return backComputed || e.rateSource === 'daily';
}

const RATE_TRIGGERS = ['date', 'kind', 'market'];
/** ควรเติมเรทของวันนั้นไหม: หุ้น US ชนิดที่มีช่องเรท มีวันที่จริง และช่องเรทยังว่าง */
export function wantsDailyRate(f: Form): boolean {
  return isKind(f.kind) && US_RATE_KINDS.includes(f.kind) && f.market === 'US' && realDate(f.date) && (f.rate ?? '').trim() === '';
}

/** ใส่ผลเรทของวันนั้นลงฟอร์ม: เติมเฉพาะเมื่อวันที่ยังเป็นวันเดิมและช่องเรทยังว่าง; เรทที่ยังไม่ปิด → แสดงเป็นคำใบ้ ไม่ใส่ในช่อง */
function applyDayRate(cur: Form, date: string, r: DayRate | null): Form {
  if (cur.date !== date) return cur; // เปลี่ยนวันแล้ว: รอบใหม่จัดการเอง
  if ((cur.rate ?? '').trim() !== '') return { ...cur, _rateStatus: '' };
  if (!r) return { ...cur, _rateStatus: 'fail' };
  return r.settled ? { ...cur, rate: r.rate, _rateDaily: r.rate, _rateStatus: 'ok' } : { ...cur, _rateHint: r.rate, _rateStatus: 'unsettled' };
}

/**
 * หลังผู้ใช้แก้ช่อง k (ฟอร์มใหม่ = next): ถ้าควรเติมเรท ดึงเรทของวันนั้นแล้วเติมผ่าน apply
 * เติมเฉพาะเมื่อวันที่ยังเป็นวันเดิมและช่องเรทยังว่าง (ไม่ทับเรทที่ผู้ใช้พิมพ์)
 */
export function prefillDailyRate(k: string, next: Form, apply: (fn: (cur: Form) => Form) => void): void {
  if (!RATE_TRIGGERS.includes(k) || !wantsDailyRate(next)) return;
  const date = next.date;
  apply((cur) => ({ ...cur, _rateStatus: 'loading' }));
  void fetchDailyRate(date).then((r) => apply((cur) => applyDayRate(cur, date, r)), () => apply((cur) => applyDayRate(cur, date, null)));
}

/** เติมเรทให้หลายฟอร์มพร้อมกัน (การ์ดรอตรวจที่เพิ่งเปิด): ถามวันที่ที่ต้องใช้ทั้งหมดในการเรียกครั้งเดียว แล้วแจกผลให้แต่ละใบ */
export function prefillDailyRates(targets: { form: Form; apply: (fn: (cur: Form) => Form) => void }[]): void {
  const want = targets.filter((x) => wantsDailyRate(x.form));
  if (want.length === 0) return;
  for (const x of want) x.apply((cur) => ({ ...cur, _rateStatus: 'loading' }));
  const done = (res: Record<string, DayRate | null>) => {
    for (const x of want) { const date = x.form.date; x.apply((cur) => applyDayRate(cur, date, res[date] ?? null)); }
  };
  void fetchDailyRates(want.map((x) => x.form.date)).then(done, () => done({}));
}

const posQ = (v: string | undefined): Q | null => {
  try { const x = q((v ?? '').trim()); return x.n > 0n ? x : null; } catch { return null; }
};

/** บรรทัด "รวมที่จ่ายจริง ≈ …" / "รับจริง ≈ …" จากฟอร์ม (แสดงผลเท่านั้น) */
function liveTotal(f: Form): string | null {
  const kind = f.kind;
  if (kind !== 'buy' && kind !== 'sell') return null;
  const e: Partial<StockEvent> = {
    kind, symbol: f.symbol, market: f.market === 'US' || f.market === 'TH' ? f.market : undefined,
    shares: f.shares, price: f.price, amount: f.amount, commission: f.commission, vat: f.vat, otherFee: f.otherFee,
    feeCurrency: f.feeCurrency === 'USD' || f.feeCurrency === 'THB' ? f.feeCurrency : undefined,
  };
  const v = tradeView(e, posQ(f.rate));
  if (!v?.total) return null;
  const s = `${num(v.total)} ${strings.curName[v.cur]}`;
  return kind === 'buy' ? t('skTotalPaid', s) : t('skNetReceived', s);
}

interface FieldsProps {
  /** คำนำหน้า id ของข้อความผิดพลาด (ไม่ซ้ำกันในหน้า) */
  prefix: string;
  f: Form;
  errors: Record<string, string>;
  setField: (k: string, v: string) => void;
  wallets: Wallet[];
}

/** ช่องกรอกตามชนิดรายการ: ชนิด → วันที่ → (ตลาด+ชื่อหุ้น) → ตัวเลข → สกุลค่าธรรมเนียม/บัญชี → เลขอ้างอิง */
export function StockFields({ prefix, f, errors, setField, wallets }: FieldsProps) {
  const kind = isKind(f.kind) ? f.kind : null;
  const nums = kind ? numsFor(kind, f.market) : [];
  const errId = (k: string) => `${prefix}-${k}-err`;
  const renderNum = (k: string) => (
    <div class="fieldwrap" key={k}>
      <label class="field">{label(k)}
        <input type="text" inputMode="decimal" autoComplete="off" value={f[k]} aria-invalid={errors[k] ? 'true' : undefined}
          aria-describedby={errors[k] ? errId(k) : undefined}
          onInput={(e) => setField(k, (e.currentTarget as HTMLInputElement).value)} />
      </label>
      {errors[k] && <span id={errId(k)} class="error small" role="alert">{errors[k]}</span>}
      {k === 'rate' && f._rateStatus === 'loading' && f.rate.trim() === '' && <span class="muted small" role="status">{t('skRateLoading')}</span>}
      {k === 'rate' && !!f._rateDaily && f.rate.trim() === f._rateDaily && <span class="muted small" role="status">{t('skRateDaily')}</span>}
      {k === 'rate' && f._rateStatus === 'unsettled' && !!f._rateHint && f.rate.trim() === '' && <span class="muted small" role="status">{t('skRateUnsettled', f._rateHint)}</span>}
      {k === 'rate' && f._rateStatus === 'fail' && f.rate.trim() === '' && <span class="muted small" role="status">{t('skRateFail')}</span>}
    </div>
  );
  const total = liveTotal(f);
  return (
    <>
      <label class="field">{label('kind')}
        <select value={f.kind} onChange={(e) => setField('kind', (e.currentTarget as HTMLSelectElement).value)}>
          <option value="">{t('siPickKind')}</option>
          {KINDS.map((k) => <option key={k} value={k}>{strings.siKinds[k]}</option>)}
        </select>
      </label>

      {kind && (
        <>
          <div class="fieldwrap">
            <label class="field">{label('date')}
              <input type="date" value={f.date} aria-invalid={errors.date ? 'true' : undefined} aria-describedby={errors.date ? errId('date') : undefined}
                onChange={(e) => setField('date', (e.currentTarget as HTMLInputElement).value)} />
            </label>
            {errors.date && <span id={errId('date')} class="error small" role="alert">{errors.date}</span>}
          </div>
          {HAS_SYMBOL.includes(kind) && (
            <>
              <label class="field">{label('market')}
                <select value={f.market} onChange={(e) => setField('market', (e.currentTarget as HTMLSelectElement).value)}>
                  <option value="">{t('siPickMarket')}</option>
                  <option value="US">US</option>
                  <option value="TH">TH</option>
                </select>
              </label>
              <div class="fieldwrap">
                <label class="field">{label('symbol')}
                  <input type="text" autoComplete="off" autoCapitalize="characters" value={f.symbol} aria-invalid={errors.symbol ? 'true' : undefined}
                    aria-describedby={errors.symbol ? errId('symbol') : undefined}
                    onInput={(e) => setField('symbol', (e.currentTarget as HTMLInputElement).value.toUpperCase())} />
                </label>
                {errors.symbol && <span id={errId('symbol')} class="error small" role="alert">{errors.symbol}</span>}
              </div>
            </>
          )}
          {nums.map(renderNum)}
          {total && <p class="muted small" role="status">{total}</p>}
          {(kind === 'buy' || kind === 'sell') && (
            <label class="field">{label('feeCurrency')}
              <select value={f.feeCurrency} onChange={(e) => setField('feeCurrency', (e.currentTarget as HTMLSelectElement).value)}>
                <option value="">—</option>
                <option value="USD">USD</option>
                <option value="THB">THB</option>
              </select>
            </label>
          )}
          {(kind === 'deposit' || kind === 'withdraw') && (
            <label class="field">{label('walletId')}
              <select value={f.walletId} onChange={(e) => setField('walletId', (e.currentTarget as HTMLSelectElement).value)}>
                <option value="">{t('siPickWallet')}</option>
                {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
          )}
          {(kind === 'deposit' || kind === 'withdraw') && <p class="muted small">{t('siWalletHint')}</p>}
          <label class="field">{label('orderRef')}
            <input type="text" autoComplete="off" value={f.orderRef} onInput={(e) => setField('orderRef', (e.currentTarget as HTMLInputElement).value)} />
          </label>
          <label class="field">{t('ntLabel')}
            <input type="text" maxLength={200} autoComplete="off" value={f.note ?? ''} onInput={(e) => setField('note', (e.currentTarget as HTMLInputElement).value)} />
          </label>
        </>
      )}
    </>
  );
}
