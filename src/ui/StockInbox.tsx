import { useRef, useState } from 'preact/hooks';
import { confirmInbox, discardInbox, isDuplicate, SlipUploadError, uploadSlips } from '../data/stocks';
import { state, stockInbox } from '../data/store';
import { parseDec } from '../stocks/num';
import type { InboxItem, StockEvent, StockEventKind } from '../stocks/types';
import { strings, t } from './strings';

type Form = Record<string, string>;

const KINDS: StockEventKind[] = ['buy', 'sell', 'dividend', 'fx_buy', 'fx_sell', 'deposit', 'withdraw', 'split', 'free_share'];
const FEES = ['commission', 'vat', 'otherFee'];
/** ช่องตัวเลขของแต่ละชนิด (ตามลำดับที่แสดง) */
const NUM: Record<StockEventKind, string[]> = {
  buy: ['shares', 'price', 'amount', ...FEES],
  sell: ['shares', 'price', 'amount', ...FEES],
  dividend: ['gross', 'whtRate', 'wht', 'net', 'companyTaxRate'],
  fx_buy: ['thb', 'usd', 'rate'],
  fx_sell: ['thb', 'usd', 'rate'],
  deposit: ['thb'],
  withdraw: ['thb'],
  split: ['ratioFrom', 'ratioTo'],
  free_share: ['shares', 'price'],
};
const HAS_SYMBOL: StockEventKind[] = ['buy', 'sell', 'dividend', 'split', 'free_share'];
const ALL_NUM = [...new Set(Object.values(NUM).flat())];
const REQUIRED: Record<StockEventKind, string[]> = {
  buy: ['shares', 'price'], sell: ['shares', 'price'], dividend: [], fx_buy: ['thb', 'usd'], fx_sell: ['thb', 'usd'],
  deposit: ['thb'], withdraw: ['thb'], split: ['ratioFrom', 'ratioTo'], free_share: ['shares'],
};
const SYMBOL_RE = /^[A-Za-z0-9:._-]{1,32}$/;
const label = (k: string) => strings.siLabels[k] ?? k;

function realDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** ค่าตั้งต้นของฟอร์มจากร่างของ AI (ช่องที่ AI อ่านไม่ได้ = ว่าง) */
function initialForm(it: InboxItem): Form {
  const d = it.draft as Record<string, unknown>;
  const f: Form = {};
  for (const k of ['kind', 'market', 'symbol', 'date', 'orderRef', 'feeCurrency', 'walletId', ...ALL_NUM]) {
    const v = d[k];
    f[k] = v === undefined || v === null ? '' : String(v);
  }
  if (f.market !== 'US' && f.market !== 'TH') f.market = f.symbol.includes(':') ? 'US' : '';
  return f;
}

interface Built { event: StockEvent | null; errors: Record<string, string>; missing: string[]; loose: Partial<StockEvent> }

/** แปลงฟอร์ม → event. ตัวเลขผ่าน parseDec เก็บทุกหลักตามที่พิมพ์; ไม่ผ่าน → errors, ขาดช่องจำเป็น → missing */
function build(it: InboxItem, f: Form): Built {
  const errors: Record<string, string> = {};
  const missing: string[] = [];
  const loose: Record<string, unknown> = { id: `se-${it.id}`, kind: f.kind || undefined, symbol: f.symbol.trim() || undefined, date: f.date || undefined, orderRef: f.orderRef.trim() || undefined };
  const kind = (KINDS as string[]).includes(f.kind) ? (f.kind as StockEventKind) : null;
  const nums = kind ? NUM[kind] : [];
  const out: Record<string, unknown> = {};
  for (const k of ALL_NUM) {
    const raw = f[k].trim();
    if (raw === '') continue;
    const v = parseDec(raw);
    if (v === null) { if (nums.includes(k)) errors[k] = t('siBadNumber'); continue; }
    loose[k] = v;
    if (nums.includes(k)) out[k] = v;
  }
  if (!kind) { missing.push(label('kind')); return { event: null, errors, missing, loose: loose as Partial<StockEvent> }; }
  if (!f.date) missing.push(label('date')); else if (!realDate(f.date)) errors.date = t('siBadDate');
  const sym = f.symbol.trim();
  if (HAS_SYMBOL.includes(kind)) {
    if (!sym) missing.push(label('symbol')); else if (!SYMBOL_RE.test(sym)) errors.symbol = t('siBadSymbolIn');
    if (f.market !== 'US' && f.market !== 'TH') missing.push(label('market'));
  }
  for (const k of REQUIRED[kind]) if (out[k] === undefined && !errors[k]) missing.push(label(k));
  if (kind === 'dividend' && out.gross === undefined && out.net === undefined && !errors.gross && !errors.net) missing.push(`${label('gross')} / ${label('net')}`);
  if ((kind === 'buy' || kind === 'sell') && it.warnings.includes('fee_unread')) {
    for (const k of FEES) if (out[k] === undefined && !errors[k]) missing.push(label(k));
  }
  if (kind === 'deposit' || kind === 'withdraw') {
    const ok = (state.value?.wallets ?? []).some((w) => w.id === f.walletId && w.role === 'normal' && !w.archived);
    if (!ok) missing.push(label('walletId'));
  }
  const draft = it.draft;
  const event: Record<string, unknown> = { id: `se-${it.id}`, kind, date: f.date, createdAt: draft.createdAt ?? it.createdAt, ...out };
  if (HAS_SYMBOL.includes(kind) && sym) event.symbol = sym;
  if (f.orderRef.trim()) event.orderRef = f.orderRef.trim();
  if (HAS_SYMBOL.includes(kind) && (f.market === 'US' || f.market === 'TH')) event.market = f.market;
  if (event.market !== 'TH') delete event.companyTaxRate;
  if (kind === 'buy' || kind === 'sell') {
    if (f.feeCurrency === 'USD' || f.feeCurrency === 'THB') event.feeCurrency = f.feeCurrency;
    // โปรไม่มีค่าธรรมเนียมใช้ได้เมื่อทุกช่องยังเป็นศูนย์/ว่าง
    const anyFee = FEES.some((k) => typeof out[k] === 'string' && !/^-?0+(\.0*)?$/.test(out[k] as string));
    if (draft.promoFree !== undefined && !anyFee) event.promoFree = draft.promoFree;
    if (out.rate === undefined && draft.rate && draft.kind === kind) event.rate = draft.rate;
  }
  if ((kind === 'dividend' || kind === 'free_share') && draft.rate && draft.kind === kind) event.rate = draft.rate;
  if (draft.kind === kind) {
    if (draft.estimated !== undefined) event.estimated = draft.estimated;
    if (draft.rateSource !== undefined) event.rateSource = draft.rateSource;
    if (draft.note) event.note = draft.note;
  }
  if (kind === 'deposit' || kind === 'withdraw') event.walletId = f.walletId;
  const bad = Object.keys(errors).length > 0 || missing.length > 0;
  return { event: bad ? null : (event as unknown as StockEvent), errors, missing, loose: loose as Partial<StockEvent> };
}

function warningText(code: string): string {
  if (code === 'kind_unread') return t('siWarnKind');
  if (code === 'bad_date') return t('siWarnDate');
  if (code === 'bad_symbol') return t('siWarnSymbol');
  if (code === 'bad_ref') return t('siWarnRef');
  if (code.startsWith('bad_number:')) return t('siWarnNumber', label(code.slice(11)));
  return t('siWarnOther', code);
}

export function StockInbox() {
  const items = stockInbox.value.filter((x) => x.status === 'review').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const [forms, setForms] = useState<Record<string, Form>>({});
  const [notDup, setNotDup] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [failedFiles, setFailedFiles] = useState<string[]>([]);
  const busyRef = useRef(false);

  const formOf = (it: InboxItem): Form => forms[it.id] ?? initialForm(it);
  const setField = (it: InboxItem, k: string, v: string) => setForms((p) => ({ ...p, [it.id]: { ...(p[it.id] ?? initialForm(it)), [k]: v } }));
  const wallets = (state.value?.wallets ?? []).filter((w) => w.role === 'normal' && !w.archived);

  const analyze = (it: InboxItem) => {
    const f = formOf(it);
    const b = build(it, f);
    const dup = isDuplicate(b.loose, `se-${it.id}`);
    const dupAcked = !!dup && notDup[it.id] === dup.id;
    return { f, b, dup, dupAcked, canConfirm: b.event !== null && (!dup || dupAcked) };
  };

  const analyses = items.map(analyze);

  async function guarded(fn: () => Promise<void>, errText: string) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(''); setInfo('');
    try { await fn(); } catch (e) { setError(e instanceof Error && /[ก-๙]/.test(e.message) ? e.message : errText); } finally { busyRef.current = false; setBusy(false); }
  }

  const confirmOne = (it: InboxItem) => {
    const a = analyze(it);
    if (!a.canConfirm || !a.b.event) return;
    return guarded(async () => { await confirmInbox(it, a.b.event as StockEvent); }, t('siErrConfirm'));
  };
  const discard = (it: InboxItem) => guarded(async () => { await discardInbox(it.id); }, t('siErrDiscard'));

  const confirmAll = () => guarded(async () => {
    const eligible = items.filter((it) => it.warnings.length === 0 && analyze(it).canConfirm && !analyze(it).dup);
    if (eligible.length === 0) { setInfo(t('siConfirmAllNone')); return; }
    let done = 0, failed = 0, skipped = items.length - eligible.length;
    for (const it of eligible) {
      // ตรวจซ้ำทุกใบ: ใบก่อนหน้าในชุดเดียวกันอาจเพิ่งบันทึกรายการที่เหมือนกัน
      const a = analyze(it);
      if (!a.b.event || isDuplicate(a.b.loose, `se-${it.id}`)) { skipped++; continue; }
      try { await confirmInbox(it, a.b.event); done++; } catch { failed++; }
    }
    setInfo(t('siConfirmAllDone', done, skipped, failed));
  }, t('siErrConfirm'));

  async function onFiles(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length === 0 || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(''); setInfo(''); setFailedFiles([]);
    setProgress(t('siReading', files.length));
    try {
      const got = await uploadSlips(files);
      setInfo(t('siUploaded', got.length));
    } catch (err) {
      if (err instanceof SlipUploadError) {
        setError(err.message);
        setFailedFiles(err.failed);
      } else {
        setError(err instanceof Error && /[ก-๙]/.test(err.message) ? err.message : t('skSlipsFailed'));
      }
    } finally { busyRef.current = false; setBusy(false); setProgress(''); }
  }

  const errId = (it: InboxItem, k: string) => `si-${it.id}-${k}-err`;
  const renderNum = (it: InboxItem, f: Form, b: Built, k: string) => (
    <div class="fieldwrap" key={k}>
      <label class="field">{label(k)}
        <input type="text" inputMode="decimal" autoComplete="off" value={f[k]} aria-invalid={b.errors[k] ? 'true' : undefined}
          aria-describedby={b.errors[k] ? errId(it, k) : undefined}
          onInput={(e) => setField(it, k, (e.currentTarget as HTMLInputElement).value)} />
      </label>
      {b.errors[k] && <span id={errId(it, k)} class="error small" role="alert">{b.errors[k]}</span>}
    </div>
  );

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('siTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      <p class="si-note">{t('siNote')}</p>

      <label class="field si-upload">{t('siPick')}
        <input type="file" multiple accept="image/*" disabled={busy} onChange={onFiles} />
      </label>
      {progress && <p class="muted" role="status">{progress}</p>}
      {info && <p class="muted" role="status">{info}</p>}
      {error && <p class="error" role="alert">{error}</p>}
      {failedFiles.length > 0 && <p class="muted small">{t('siFailedFiles', failedFiles.join(', '))}</p>}

      {items.length === 0 && <p class="muted">{t('siEmpty')}</p>}
      {items.length > 0 && (
        <button type="button" class="btn" disabled={busy} onClick={confirmAll}>{t('siConfirmAll')}</button>
      )}

      <div class="rows">
        {items.map((it, i) => {
          const { f, b, dup, dupAcked, canConfirm } = analyses[i];
          const kind = (KINDS as string[]).includes(f.kind) ? (f.kind as StockEventKind) : null;
          const draft = it.draft;
                    const nums = kind ? NUM[kind].filter((k) => k !== 'companyTaxRate' || f.market === 'TH') : [];
          const feeUnread = it.warnings.includes('fee_unread');
          const aiFailed = it.warnings.includes('ai_failed');
          return (
            <section key={it.id} class="si-item" aria-label={t('siItem', i + 1)}>
              <h2 class="section-title">{t('siItem', i + 1)}</h2>
              <div class="si-badges">
                {(draft.estimated || draft.rateSource === 'daily') && <span class="badge">{t('siBadgeEstimated')}</span>}
                {draft.promoFree && <span class="badge">{t('siBadgePromo')}</span>}
                {feeUnread && <span class="badge badge-warn">{t('siBadgeFeeUnread')}</span>}
                {aiFailed && <span class="badge badge-warn">{t('siBadgeAiFailed')}</span>}
                {dup && <span class="badge badge-warn">{t('siBadgeDup', dup.date)}</span>}
              </div>
              {it.warnings.filter((w) => w !== 'fee_unread' && w !== 'ai_failed').map((w) => <p key={w} class="muted small">{warningText(w)}</p>)}
              {aiFailed && <p class="muted small">{t('siHintAi')}</p>}
              {feeUnread && <p class="muted small">{t('siHintFee')}</p>}

              <label class="field">{label('kind')}
                <select value={f.kind} onChange={(e) => setField(it, 'kind', (e.currentTarget as HTMLSelectElement).value)}>
                  <option value="">{t('siPickKind')}</option>
                  {KINDS.map((k) => <option key={k} value={k}>{strings.siKinds[k]}</option>)}
                </select>
              </label>

              {kind && (
                <>
                  <div class="fieldwrap">
                    <label class="field">{label('date')}
                      <input type="date" value={f.date} aria-invalid={b.errors.date ? 'true' : undefined} aria-describedby={b.errors.date ? errId(it, 'date') : undefined}
                        onChange={(e) => setField(it, 'date', (e.currentTarget as HTMLInputElement).value)} />
                    </label>
                    {b.errors.date && <span id={errId(it, 'date')} class="error small" role="alert">{b.errors.date}</span>}
                  </div>
                  {HAS_SYMBOL.includes(kind) && (
                    <>
                      <label class="field">{label('market')}
                        <select value={f.market} onChange={(e) => setField(it, 'market', (e.currentTarget as HTMLSelectElement).value)}>
                          <option value="">{t('siPickMarket')}</option>
                          <option value="US">US</option>
                          <option value="TH">TH</option>
                        </select>
                      </label>
                      <div class="fieldwrap">
                        <label class="field">{label('symbol')}
                          <input type="text" autoComplete="off" autoCapitalize="characters" value={f.symbol} aria-invalid={b.errors.symbol ? 'true' : undefined}
                            aria-describedby={b.errors.symbol ? errId(it, 'symbol') : undefined}
                            onInput={(e) => setField(it, 'symbol', (e.currentTarget as HTMLInputElement).value)} />
                        </label>
                        {b.errors.symbol && <span id={errId(it, 'symbol')} class="error small" role="alert">{b.errors.symbol}</span>}
                      </div>
                    </>
                  )}
                  {nums.map((k) => renderNum(it, f, b, k))}
                  {(kind === 'buy' || kind === 'sell') && (
                    <label class="field">{label('feeCurrency')}
                      <select value={f.feeCurrency} onChange={(e) => setField(it, 'feeCurrency', (e.currentTarget as HTMLSelectElement).value)}>
                        <option value="">—</option>
                        <option value="USD">USD</option>
                        <option value="THB">THB</option>
                      </select>
                    </label>
                  )}
                  {(kind === 'deposit' || kind === 'withdraw') && (
                    <label class="field">{label('walletId')}
                      <select value={f.walletId} onChange={(e) => setField(it, 'walletId', (e.currentTarget as HTMLSelectElement).value)}>
                        <option value="">{t('siPickWallet')}</option>
                        {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                      </select>
                    </label>
                  )}
                  {(kind === 'deposit' || kind === 'withdraw') && <p class="muted small">{t('siWalletHint')}</p>}
                  <label class="field">{label('orderRef')}
                    <input type="text" autoComplete="off" value={f.orderRef} onInput={(e) => setField(it, 'orderRef', (e.currentTarget as HTMLInputElement).value)} />
                  </label>
                </>
              )}

              {b.missing.length > 0 && <p id={`si-${it.id}-missing`} class="muted small" role="status">{t('siHintMissing', b.missing.join(', '))}</p>}
              {dup && !dupAcked && (
                <button type="button" class="btn-quiet" disabled={busy} onClick={() => setNotDup((p) => ({ ...p, [it.id]: dup.id }))}>{t('siNotDup')}</button>
              )}
              {dup && dupAcked && <p class="muted small">{t('siNotDupDone')}</p>}
              <div class="qa-chips">
                <button type="button" class="btn" disabled={busy || !canConfirm} aria-describedby={b.missing.length > 0 ? `si-${it.id}-missing` : undefined} onClick={() => confirmOne(it)}>{t('siConfirm')}</button>
                <button type="button" class="btn-quiet" disabled={busy} onClick={() => discard(it)}>{t('siDiscard')}</button>
              </div>
            </section>
          );
        })}
      </div>
      <p><a class="btn-quiet" href="#/">{t('backHome')}</a></p>
    </main>
  );
}
