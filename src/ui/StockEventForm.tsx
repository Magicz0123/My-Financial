import { useEffect, useRef, useState } from 'preact/hooks';
import { isDuplicate, markChecked, openWarnings, saveStockEvent } from '../data/stocks';
import { canCheck } from '../stocks/checked';
import { state, stockEvents } from '../data/store';
import type { StockEvent } from '../stocks/types';
import { navigate } from './router';
import { strings, t } from './strings';
import { ALL_NUM, baseEvent, checkForm, dividendEstimated, HAS_SYMBOL, prefillDailyRate, StockFields, US_RATE_KINDS, type Form } from './stockForm';

const nowIso = () => new Date().toISOString();
const newId = () => `se-m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function initialForm(e: StockEvent | undefined): Form {
  const r = (e ?? {}) as unknown as Record<string, unknown>;
  const f: Form = {};
  for (const k of ['kind', 'market', 'symbol', 'date', 'orderRef', 'note', 'feeCurrency', 'walletId', ...ALL_NUM]) {
    const v = r[k];
    f[k] = v === undefined || v === null ? '' : String(v);
  }
  // เรทที่เคยเติมจากชีต: ยังไม่แก้ → คงเป็นเรทรายวัน (ประมาณ)
  if (e?.rateSource === 'daily' && e.rate) { f._rateDaily = e.rate; f._rateStatus = 'ok'; }
  return f;
}

/** ฟิลด์ที่ฟอร์มนี้เป็นเจ้าของ: ตอนแก้จะลบแล้วใส่ตามฟอร์ม (ช่องที่ล้างจึงหายไป รวมเรท) ส่วนที่เหลือ (estimated…) คงไว้ */
const OWNED = [...ALL_NUM, 'market', 'symbol', 'orderRef', 'note', 'feeCurrency', 'walletId'];
/** ข้อมูลที่ผูกกับชนิดเดิม: เปลี่ยนชนิดแล้วไม่ควรติดไป */
const KIND_BOUND = ['rate', 'rateSource', 'estimated', 'promoFree'];

/** หน้าเพิ่ม (#/stocks/new) และแก้ (#/stocks/edit/:id) รายการหุ้นเอง ใช้ช่องกรอกและกติกาเดียวกับหน้ารอตรวจสลิป */
export function StockEventForm({ id }: { id?: string }) {
  const orig = id ? stockEvents.value.find((e) => e.id === id && !e.deleted) : undefined;
  const [f, setF] = useState<Form>(() => initialForm(orig));
  const [newEventId] = useState(newId);
  const [notDup, setNotDup] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const wallets = (state.value?.wallets ?? []).filter((w) => w.role === 'normal' && !w.archived);
  // ฟอร์มใหม่ที่เปิดมาพร้อมชนิด US + วันที่ + เรทว่าง → เติมเรทของวันนั้นเลย
  // แก้รายการเดิม: ไม่เติมตอนเปิด (เรทว่างอาจตั้งใจให้ใช้เรทรายวันที่ refreshPrices ดึงเอง) — เติมเมื่อผู้ใช้แก้ช่องเท่านั้น
  useEffect(() => { if (!orig) prefillDailyRate('date', f, setF); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (id && !orig) {
    return (
      <main class="page">
        <p class="muted">{t('pfFormNotFound')}</p>
        <a class="btn" href="#/stocks">{t('pfFormBack')}</a>
      </main>
    );
  }

  const eventId = orig?.id ?? newEventId;
  const core = checkForm(f, { wallets });
  const dup = isDuplicate({ id: eventId, ...core.loose } as Partial<StockEvent>, eventId);
  const dupAcked = !!dup && notDup === dup.id;
  // คำเตือนที่ผู้ใช้เห็นก่อนกดบันทึก: บันทึกแล้วถือว่าตรวจแล้ว (ปัญหาที่เพิ่งเกิดจากการแก้ยังเตือนต่อ)
  const seen = orig ? openWarnings.value.filter((w) => w.eventId === orig.id && canCheck(w)) : [];
  const bad = Object.keys(core.errors).length > 0 || core.missing.length > 0;

  const build = (): StockEvent | null => {
    if (bad || !core.kind) return null;
    const created = orig?.createdAt ?? nowIso();
    const base: Record<string, unknown> = { ...(orig ?? {}) };
    for (const k of OWNED) delete base[k];
    if (orig && orig.kind !== core.kind) for (const k of KIND_BOUND) delete base[k];
    // แถวแลกเงิน/ฝากถอนไม่มีช่องตลาดในฟอร์ม: คงค่าที่จดไว้ในชีต
    if (orig?.market && orig.kind === core.kind && !HAS_SYMBOL.includes(core.kind)) base.market = orig.market;
    const next: Record<string, unknown> = { ...base, ...baseEvent(core, f, eventId, created), createdAt: created };
    // หุ้น US: rateSource 'slip' เฉพาะเมื่อมีเรท; ล้างเรทแล้ว → ไม่มี rateSource (ใช้เรทรายวัน)
    if (US_RATE_KINDS.includes(core.kind) && next.rate === undefined) delete next.rateSource;
    // "ประมาณ": ซื้อ/ขาย/หุ้นฟรี มาจากเรทรายวันเท่านั้น; ปันผล = คิดย้อนจากยอดสุทธิ หรือเรทรายวัน (ไม่คงค่าเดิมไว้เฉย ๆ)
    if (core.kind === 'dividend') { if (dividendEstimated(next)) next.estimated = true; else delete next.estimated; }
    else if (US_RATE_KINDS.includes(core.kind) && next.rateSource !== 'daily') delete next.estimated;
    return next as unknown as StockEvent;
  };

  async function run(ev: StockEvent) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      const mark = ev.deleted ? [] : seen;
      await saveStockEvent(ev);
      if (mark.length) await markChecked(mark);
      navigate('#/stocks');
    } catch (e) {
      setError(e instanceof Error && /[ก-๙]/.test(e.message) ? e.message : t('pfFormSaveFailed'));
    } finally { busyRef.current = false; setBusy(false); }
  }

  const submit = (e: Event) => {
    e.preventDefault();
    const ev = build();
    if (!ev || (dup && !dupAcked)) return;
    void run(ev);
  };
  const remove = () => {
    if (!orig || busyRef.current) return;
    if (!confirm(t('pfFormDeleteConfirm'))) return;
    void run({ ...orig, deleted: true });
  };

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t(orig ? 'pfFormEdit' : 'pfFormNew')}</h1>
        <a class="btn-quiet" href="#/stocks" aria-label={t('qaClose')}>✕</a>
      </div>
      <form class="si-item" onSubmit={submit} noValidate>
        <StockFields prefix="sf" f={f} errors={core.errors} setField={(k, v) => { setF((p) => ({ ...p, [k]: v })); prefillDailyRate(k, { ...f, [k]: v }, setF); }} wallets={wallets} />
        {core.missing.length > 0 && <p id="sf-missing" class="muted small" role="status">{t('siHintMissing', core.missing.join(', '))}</p>}
        {dup && !dupAcked && (
          <>
            <p class="muted small" role="status">{t('pfFormDup', dup.date)}</p>
            <button type="button" class="btn-quiet" disabled={busy} onClick={() => setNotDup(dup.id)}>{t('pfFormNotDup')}</button>
          </>
        )}
        {dup && dupAcked && <p class="muted small">{t('siNotDupDone')}</p>}
        {error && <p class="error" role="alert">{error}</p>}
        {seen.length > 0 && <p class="muted small">{seen.map((w) => strings.pfWarn[w.code]).join(' · ')}<br />{t('pfFormWarnHint')}</p>}
        <button type="submit" class="btn" disabled={busy} aria-describedby={core.missing.length > 0 ? 'sf-missing' : undefined}>{t('pfFormSave')}</button>
        {orig && <button type="button" class="btn-quiet" disabled={busy} onClick={remove}>{t('pfFormDelete')}</button>}
      </form>
      <p><a class="btn-quiet" href="#/stocks">{t('pfFormBack')}</a></p>
    </main>
  );
}
