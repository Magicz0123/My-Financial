import { cmpText } from '../core/time';
import { useEffect, useRef, useState } from 'preact/hooks';
import { confirmInbox, discardInbox, isDuplicate, slipUploadInfo, SlipUploadError, uploadSlips } from '../data/stocks';
import type { Wallet } from '../core/types';
import { getSlipPreview, state, stockInbox } from '../data/store';
import type { InboxItem, StockEvent } from '../stocks/types';
import { strings, t } from './strings';
import { ALL_NUM, baseEvent, checkForm, FEES, label, prefillDailyRate, prefillDailyRates, StockFields, US_RATE_KINDS, type Form } from './stockForm';

/** ค่าตั้งต้นของฟอร์มจากร่างของ AI (ช่องที่ AI อ่านไม่ได้ = ว่าง) */
function initialForm(it: InboxItem): Form {
  const d = it.draft as Record<string, unknown>;
  const f: Form = {};
  for (const k of ['kind', 'market', 'symbol', 'date', 'orderRef', 'note', 'feeCurrency', 'walletId', ...ALL_NUM]) {
    const v = d[k];
    f[k] = v === undefined || v === null ? '' : String(v);
  }
  if (f.market !== 'US' && f.market !== 'TH') f.market = f.symbol.includes(':') ? 'US' : '';
  return f;
}

interface Built { event: StockEvent | null; errors: Record<string, string>; missing: string[]; loose: Partial<StockEvent> }

/** แปลงฟอร์ม → event (ตรวจร่วมกับหน้าเพิ่มเอง) + ข้อมูลเสริมจากร่างของ AI */
function build(it: InboxItem, f: Form, wallets: Wallet[]): Built {
  const id = `se-${it.id}`;
  const core = checkForm(f, { requireFees: it.warnings.includes('fee_unread'), wallets });
  const loose = { id, ...core.loose } as Partial<StockEvent>;
  const { kind, out, errors, missing } = core;
  if (!kind) return { event: null, errors, missing, loose };
  const draft = it.draft;
  const event = baseEvent(core, f, id, draft.createdAt ?? it.createdAt);
  if (kind === 'buy' || kind === 'sell') {
    // โปรไม่มีค่าธรรมเนียมใช้ได้เมื่อทุกช่องยังเป็นศูนย์/ว่าง
    const anyFee = FEES.some((k) => typeof out[k] === 'string' && !/^-?0+(\.0*)?$/.test(out[k] as string));
    if (draft.promoFree !== undefined && !anyFee) event.promoFree = draft.promoFree;
  }
  // เรทของหุ้น US มาจากช่องเรทในฟอร์มเท่านั้น (เติมจากร่าง AI ให้เห็นและแก้ได้): ไม่คัดลอกเรทที่ผู้ใช้ไม่เห็น
  if (draft.kind === kind) {
    // ปันผล: baseEvent ตัดสิน "ประมาณ" จากเหตุผลจริงแล้ว (คิดย้อนจากยอดสุทธิ / เรทรายวัน) ไม่ใช้ค่าจากร่าง
    if (kind !== 'dividend' && draft.estimated !== undefined && event.estimated === undefined) event.estimated = draft.estimated;
    if (draft.rateSource !== undefined && !US_RATE_KINDS.includes(kind)) event.rateSource = draft.rateSource;
  }
  const bad = Object.keys(errors).length > 0 || missing.length > 0;
  return { event: bad ? null : (event as unknown as StockEvent), errors, missing, loose };
}

function warningText(code: string): string {
  if (code === 'kind_unread') return t('siWarnKind');
  if (code === 'bad_date') return t('siWarnDate');
  if (code === 'bad_symbol') return t('siWarnSymbol');
  if (code === 'bad_ref') return t('siWarnRef');
  if (code.startsWith('bad_number:')) return t('siWarnNumber', label(code.slice(11)));
  return t('siWarnOther', code);
}

const AI_REASON = 'ai_reason:';

/** รูปสลิปของรายการนี้ (เก็บในเครื่องตอนอัปโหลด คีย์ = imageHash) + ชื่อไฟล์/ลำดับถ้าอัปโหลดรอบนี้; แตะเพื่อดูใหญ่ */
function SlipPicture({ hash }: { hash: string }) {
  const [src, setSrc] = useState<string | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const thumbRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let live = true;
    setSrc(undefined);
    getSlipPreview(hash).then((p) => { if (live) setSrc(p?.dataUrl ?? null); }, () => { if (live) setSrc(null); });
    return () => { live = false; };
  }, [hash]);
  useEffect(() => { if (open) closeRef.current?.focus(); }, [open]);
  const close = () => { setOpen(false); thumbRef.current?.focus(); };
  const info = slipUploadInfo.value[hash];
  return (
    <div class="si-slip">
      {src && (
        <button ref={thumbRef} type="button" class="si-slip-thumb" aria-label={t('siSlipOpen')} onClick={() => setOpen(true)}>
          <img src={src} alt={t('siSlipAlt')} />
        </button>
      )}
      {src === null && <p class="muted small">{t('siSlipNoPreview')}</p>}
      {info && <p class="muted small"><span>{t('siSlipOrder', info.index, info.total)}</span> · <span>{info.name}</span></p>}
      {open && src && (
        <div class="si-slip-overlay" role="dialog" aria-modal="true" aria-label={t('siSlipDialog')}
          onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
          <img src={src} alt={t('siSlipAlt')} />
          <button ref={closeRef} type="button" class="btn" onClick={close}>{t('siSlipClose')}</button>
        </div>
      )}
    </div>
  );
}

export function StockInbox() {
  const items = stockInbox.value.filter((x) => x.status === 'review').sort((a, b) => cmpText(a.createdAt, b.createdAt));
  const [forms, setForms] = useState<Record<string, Form>>({});
  const [notDup, setNotDup] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [failedFiles, setFailedFiles] = useState<string[]>([]);
  const busyRef = useRef(false);

  const formOf = (it: InboxItem): Form => forms[it.id] ?? initialForm(it);
  const apply = (it: InboxItem) => (fn: (cur: Form) => Form) => setForms((p) => ({ ...p, [it.id]: fn(p[it.id] ?? initialForm(it)) }));
  const setField = (it: InboxItem, k: string, v: string) => {
    apply(it)((cur) => ({ ...cur, [k]: v }));
    prefillDailyRate(k, { ...formOf(it), [k]: v }, apply(it));
  };
  const wallets = (state.value?.wallets ?? []).filter((w) => w.role === 'normal' && !w.archived);

  const analyze = (it: InboxItem) => {
    const f = formOf(it);
    const b = build(it, f, wallets);
    const dup = isDuplicate(b.loose, `se-${it.id}`);
    const dupAcked = !!dup && notDup[it.id] === dup.id;
    return { f, b, dup, dupAcked, canConfirm: b.event !== null && (!dup || dupAcked) };
  };

  const analyses = items.map(analyze);

  // การ์ดที่เปิดมาพร้อมชนิด US + วันที่ + เรทว่าง → เติมเรทของวันนั้นเลย (ครั้งเดียวต่อใบ; หลังจากนั้นเติมตามที่ผู้ใช้แก้ช่อง)
  // ทุกใบที่เพิ่งเปิดถามเรทรวมกันในการเรียกครั้งเดียว
  const opened = useRef(new Set<string>());
  useEffect(() => {
    const fresh = items.filter((it) => !opened.current.has(it.id));
    if (fresh.length === 0) return;
    for (const it of fresh) opened.current.add(it.id);
    prefillDailyRates(fresh.map((it) => ({ form: formOf(it), apply: apply(it) })));
  });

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
          const draft = it.draft;
          const feeUnread = it.warnings.includes('fee_unread');
          const aiFailed = it.warnings.includes('ai_failed');
          const aiReason = it.warnings.find((w) => w.startsWith(AI_REASON))?.slice(AI_REASON.length);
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
              {aiFailed && aiReason && <p class="muted small si-reason">{t('siAiReason', aiReason)}</p>}
              <SlipPicture hash={it.imageHash} />
              {it.warnings.filter((w) => w !== 'fee_unread' && w !== 'ai_failed' && !w.startsWith(AI_REASON)).map((w) => <p key={w} class="muted small">{warningText(w)}</p>)}
              {aiFailed && <p class="muted small">{t('siHintAi')}</p>}
              {feeUnread && <p class="muted small">{t('siHintFee')}</p>}

              <StockFields prefix={`si-${it.id}`} f={f} errors={b.errors} setField={(k, v) => setField(it, k, v)} wallets={wallets} />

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
