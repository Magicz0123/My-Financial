import type { Wallet } from '../core/types';
import { parseDec } from '../stocks/num';
import type { StockEvent, StockEventKind } from '../stocks/types';
import { strings, t } from './strings';

/** ส่วนฟอร์มรายการหุ้นที่ใช้ร่วมกัน: หน้ารอตรวจสลิป (StockInbox) และหน้าเพิ่ม/แก้เอง (StockEventForm) */
export type Form = Record<string, string>;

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
    if (event.rate !== undefined) event.rateSource = 'slip';
  }
  if ((kind === 'buy' || kind === 'sell') && (f.feeCurrency === 'USD' || f.feeCurrency === 'THB')) event.feeCurrency = f.feeCurrency;
  if (kind === 'deposit' || kind === 'withdraw') event.walletId = f.walletId;
  return event;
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
    </div>
  );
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
