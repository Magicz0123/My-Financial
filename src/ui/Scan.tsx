import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { budgetWeek } from '../core/catBudget';
import { formatBaht, parseBaht } from '../core/money';
import { duplicateOf, guessWallet, sameAmountCategory, SLIP_TX } from '../core/slip';
import { bkkDate } from '../core/time';
import type { AppState, Category, Tx } from '../core/types';
import { usualWalletId } from '../core/wallets';
import type { Reader, SlipRead } from '../data/ocr';
import { categoryOfPayee, rememberPayee } from '../data/payees';
import { newId, saveTx, state } from '../data/store';
import { AnimalScene } from './AnimalScene';
import { BudgetHint } from './Budget';
import { flash } from './flash';
import { txTitle } from './Home';
import { Icon } from './Icon';
import { categoryLabel, expenseCatsByUse } from './QuickAdd';
import { navigate } from './router';
import { thaiShort } from './stockFmt';
import { t } from './strings';
import { SubHead } from './SubPage';

/** รูปที่เพิ่งเลือก รอให้หน้านี้อ่าน */
const waiting = signal<File[]>([]);
const TOP = 8;
const bahtText = (v: number) => String(v / 100).replace(/\.(\d)$/, '.$10');

/** ปุ่มเลือกรูป (คลังรูปหรือกล้องของเครื่อง) เลือกแล้วไปหน้าอ่านทันที */
export function ScanButton() {
  const pick = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement, files = Array.from(input.files ?? []);
    if (files.length === 0) return;
    waiting.value = files;
    navigate('#/scan');
    try { input.value = ''; } catch { /* เลือกชุดเดิมซ้ำไม่ได้เท่านั้น */ }
  };
  return (
    <label class="scan-btn">
      <span class="dot" aria-hidden="true"><Icon name="cam" /></span>
      <span>{t('snButton')}<small>{t('snButtonHint')}</small></span>
      <Icon name="right" />
      <input type="file" class="sr-only" accept="image/*" multiple onChange={pick} />
    </label>
  );
}

interface Shot { url: string; read: SlipRead | null; skipped?: boolean; saved?: { txId: string; name: string; amount: number; date: string; note: string; spent: boolean } }
type Phase = 'pick' | 'reading' | 'error' | 'check' | 'done';

export function Scan() {
  const s = state.value;
  const [phase, setPhase] = useState<Phase>('pick');
  const [shots, setShots] = useState<Shot[]>([]);
  const [at, setAt] = useState(0);
  const [walletPick, setWalletPick] = useState<string | null>(null);
  const files = useRef<File[]>([]), urls = useRef<string[]>([]), run = useRef(0), stop = useRef<() => void>(() => {});

  const letGo = () => { run.current++; stop.current(); stop.current = () => {}; urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; };
  useEffect(() => () => { letGo(); waiting.value = []; }, []);
  const queued = waiting.value;
  useEffect(() => { if (queued.length) { waiting.value = []; files.current = queued; void readAll(); } }, [queued]);

  async function readAll() {
    letGo();
    const me = run.current, gone = () => me !== run.current;
    urls.current = files.current.map((f) => URL.createObjectURL(f));
    const list: Shot[] = urls.current.map((url) => ({ url, read: null }));
    setShots(list); setAt(0); setPhase('reading');
    let reader: Reader;
    try { reader = await (await import('../data/ocr')).openReader(); } catch { if (!gone()) setPhase('error'); return; }
    let open = true;
    const close = () => { if (open) { open = false; void reader.close().catch(() => {}); } };
    if (gone()) { close(); return; }
    stop.current = close;
    for (let i = 0; i < list.length; i++) {
      setAt(i);
      // รูปที่อ่านไม่ได้ไม่ทำให้รูปอื่นล้ม: เปิดให้กรอกเอง
      const read = await reader.read(files.current[i], bkkDate(new Date())).catch(() => null);
      if (gone()) return;
      list[i] = { ...list[i], read };
    }
    close();
    setShots([...list]); setAt(0); setPhase('check');
    document.documentElement.scrollTop = 0;
  }

  const settle = (i: number, change: Partial<Shot>) => {
    const next = shots.map((x, k) => (k === i ? { ...x, ...change } : x)), left = next.findIndex((x) => !x.saved && !x.skipped);
    setShots(next);
    if (left < 0) setPhase('done'); else setAt(left);
    document.documentElement.scrollTop = 0;
  };

  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  if (phase === 'check') return <Check key={`${shots[at].url}${at}`} s={s} shots={shots} at={at} walletPick={walletPick} onWallet={setWalletPick} onSettle={(x) => settle(at, x)} />;
  if (phase === 'done') return <Done shots={shots} onBack={(i) => { setShots(shots.map((x, k) => (k === i ? { ...x, skipped: false } : x))); setAt(i); setPhase('check'); }} />;
  return (
    <main class="page">
      <SubHead title={t(phase === 'reading' ? 'snReading' : 'snButton')} back="#/add" backLabel={t('snBack')} />
      {phase === 'reading' && (
        <section class="panel reading">
          <img class="shot" src={shots[at].url} alt="" />
          <p role="status"><strong>{t('snReadingAt', at + 1, shots.length)}</strong></p>
          <span class="bar" aria-hidden="true"><i style={{ width: `${((at + 1) / shots.length) * 100}%` }} /></span>
          <p class="muted small">{t('snFirstTime')}</p>
        </section>
      )}
      {phase === 'error' && (
        <section class="panel">
          <p class="error" role="alert">{t('snError')}</p>
          <button type="button" class="btn" onClick={() => void readAll()}>{t('snRetry')}</button>
          <a class="btn-quiet" href="#/add">{t('snByHand')}</a>
        </section>
      )}
      {phase === 'pick' && <><ScanButton /><p class="muted small">{t('snPrivate')}</p></>}
    </main>
  );
}

/** สลิปโอนเงินไม่ได้จ่ายด้วยเงินสด: ถ้ากระเป๋าที่ใช้ล่าสุดเป็นเงินสด ใช้บัญชีแรกแทน */
function startWallet(s: AppState, electronic: boolean): string | undefined {
  const usual = usualWalletId(s);
  if (!electronic || s.wallets.find((w) => w.id === usual)?.type !== 'cash') return usual;
  return s.wallets.find((w) => !w.archived && w.role === 'normal' && w.type !== 'cash')?.id ?? usual;
}

function Check({ s, shots, at, walletPick, onWallet, onSettle }: { s: AppState; shots: Shot[]; at: number; walletPick: string | null; onWallet: (id: string) => void; onSettle: (x: Partial<Shot>) => void }) {
  const { url, read } = shots[at];
  const today = bkkDate(new Date());
  const [amountText, setAmountText] = useState(read?.amount ? bahtText(read.amount.value) : '');
  const [date, setDate] = useState(read?.date?.date ?? '');
  const [sureAmount, setSureAmount] = useState(!!read?.amount?.sure);
  const [sureDate, setSureDate] = useState(!!read?.date?.sure);
  const [note, setNote] = useState('');
  const [move, setMove] = useState(false);
  const [notSame, setNotSame] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [all, setAll] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const wallets = s.wallets.filter((w) => !w.archived), normals = wallets.filter((w) => w.role === 'normal');
  const [walletId, setWalletId] = useState(() => (read && guessWallet(s, read.lines)) || (walletPick && normals.some((w) => w.id === walletPick) ? walletPick : startWallet(s, !!read?.ref)));
  const amount = parseBaht(amountText), okDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today, ready = amount !== null && okDate && !!walletId;
  const dup = notSame ? null : duplicateOf(s, { amount, date: okDate ? date : null, ref: read?.ref ?? null });

  const cats = expenseCatsByUse(s), known = (id: string | null) => (id && cats.some((c) => c.id === id) ? id : null);
  const byPayee = known(categoryOfPayee(read?.payee ?? null)), guess = byPayee ?? (amount === null ? null : known(sameAmountCategory(s, amount, today)));
  const order = guess ? [cats.find((c) => c.id === guess)!, ...cats.filter((c) => c.id !== guess)] : cats;
  const week = budgetWeek(s, new Date()), inWeek = okDate && date >= week.weekStart;

  async function commit(tx: Pick<Tx, 'kind' | 'categoryId' | 'toWalletId'>, name: string) {
    if (busyRef.current || !ready) return;
    busyRef.current = true; setBusy(true); setError('');
    const id = `${read?.ref ? `${SLIP_TX}${read.ref}-` : ''}${newId()}`, memo = note.trim();
    try {
      await saveTx({ ...tx, id, createdAt: new Date().toISOString(), date, amount: amount!, walletId, ...(memo ? { note: memo } : {}) });
    } catch { setError(t('qaErrSave')); setBusy(false); busyRef.current = false; return; }
    if (tx.categoryId) rememberPayee(read?.payee ?? null, tx.categoryId);
    flash(t('snSaved', name, formatBaht(amount!)));
    onSettle({ saved: { txId: id, name, amount: amount!, date, note: memo, spent: tx.kind === 'expense' } });
  }
  const tapCategory = (c: Category) => commit({ kind: 'expense', categoryId: c.id }, c.name);

  return (
    <main class="page">
      <SubHead title={t('snAt', at + 1, shots.length)} back="#/add" backLabel={t('snBack')} />
      <div class="shot-dots" aria-hidden="true">{shots.map((x, i) => <i key={i} class={`${x.saved ? 'ok' : x.skipped ? 'skip' : ''} ${i === at ? 'now' : ''}`} />)}</div>
      {dup && (
        <section class="si-note" role="status">
          <strong>{t(dup.byRef ? 'snDup' : 'snMaybe')}</strong>
          <p class="small">{t(dup.byRef ? 'snDupWhy' : 'snMaybeWhy', txTitle(dup.tx, s), formatBaht(dup.tx.amount), thaiShort(dup.tx.date))}</p>
        </section>
      )}
      <section class={`panel shot-card ${zoom ? 'zoom' : ''}`}>
        <button type="button" class="shot-zoom" aria-expanded={zoom} onClick={() => setZoom((v) => !v)}><img class="shot" src={url} alt={t('snPicture', at + 1)} /><small>{t(zoom ? 'snSmaller' : 'snBigger')}</small></button>
        <div class="shot-form">
          {!read?.amount && !read?.date && <p class="small t-near">{t('snCannot')}</p>}
          <label class={`field ${amount === null || !sureAmount ? 'need' : ''}`}>{t('qaAmount')}
            <input class="shot-amt" type="text" inputMode="decimal" autoComplete="off" value={amountText} onInput={(e) => { setAmountText((e.currentTarget as HTMLInputElement).value); setSureAmount(true); }} />
          </label>
          {read?.amount && !sureAmount && <p class="small t-near">{t('snUnsureAmount')}</p>}
          <label class={`field ${!okDate || !sureDate ? 'need' : ''}`}>{t('qaDate')}
            <input type="date" max={today} value={date} onInput={(e) => { setDate((e.currentTarget as HTMLInputElement).value); setSureDate(true); }} />
          </label>
          {!okDate ? <p class="small t-near">{t(date ? 'snFuture' : 'snNoDate')}</p>
            : <p class={`small ${sureDate ? 'muted' : 't-near'}`}>{date === read?.date?.date && read.time ? t('snWhen', thaiShort(date), read.time) : thaiShort(date)}{!sureDate && ` ${t('snUnsureDate')}`}</p>}
        </div>
      </section>
      {okDate && date < s.settings.startDate && <p class="si-note small">{t('snOld', thaiShort(s.settings.startDate))}</p>}
      {error && <p class="error" role="alert">{error}</p>}
      {dup ? (
        <div class="bg-presets">
          <button type="button" class="btn" onClick={() => onSettle({ skipped: true })}>{t('snSkip')}</button>
          <button type="button" class="btn-quiet" onClick={() => setNotSame(true)}>{t('snNotSame')}</button>
        </div>
      ) : (
        <>
          <div class="pf-tabs" role="group" aria-label={t('qaTabsLabel')}>
            <button type="button" class="qa-tab" aria-pressed={!move} onClick={() => setMove(false)}>{t('snSpend')}</button>
            <button type="button" class="qa-tab" aria-pressed={move} onClick={() => setMove(true)}>{t('snMove')}</button>
          </div>
          {normals.length > 1 && (
            <label class="field">{t('snFrom')}
              <select value={walletId} onChange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; setWalletId(v); onWallet(v); }}>
                {normals.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
          )}
          <label class="field qa-note">{t('ntLabel')}
            <input type="text" maxLength={200} autoComplete="off" placeholder={t('ntEg')} value={note} onInput={(e) => setNote((e.currentTarget as HTMLInputElement).value)} />
          </label>
          {!walletId && <p class="muted small">{t('qaNoWallet')}</p>}
          {move ? (
            <section class="panel">
              <p>{t('snMoveTo')}</p>
              <div class="qa-cats">{wallets.filter((w) => w.id !== walletId).map((w) => <button key={w.id} type="button" class="btn-quiet" disabled={!ready || busy} onClick={() => commit({ kind: 'transfer', toWalletId: w.id }, t('snMovedTo', w.name))}>{w.name}</button>)}</div>
              <p class="muted small">{t('snMoveNote')}</p>
            </section>
          ) : (
            <section aria-labelledby="sn-cats">
              <h2 id="sn-cats" class="section-title">{t('snTapCat')}</h2>
              {guess && <p class="muted small">{t(byPayee ? 'snWhyPayee' : 'snWhyAmount')}</p>}
              {cats.length === 0 && <p class="muted">{t('qaNoCats')}</p>}
              <div class="qa-cats">
                {(all ? order : order.slice(0, TOP)).map((c) => (
                  <button key={c.id} type="button" class={`qa-cat ${c.id === guess ? 'likely' : ''}`} data-testid="cat" disabled={!ready || busy} onClick={() => tapCategory(c)}>
                    <span class="qa-cat-emoji" aria-hidden="true">{c.emoji}</span><span>{categoryLabel(s, c)}{inWeek && <BudgetHint r={week.rows.find((r) => r.id === (c.parentId ?? c.id))} more={amount ?? 0} />}</span>
                  </button>
                ))}
              </div>
              {cats.length > TOP && <button type="button" class="btn-quiet" onClick={() => setAll((v) => !v)}>{t(all ? 'qaLessCats' : 'qaMoreCats')}</button>}
            </section>
          )}
          <p><button type="button" class="btn-quiet wide" disabled={busy} onClick={() => onSettle({ skipped: true })}>{t('snSkip')}</button></p>
        </>
      )}
    </main>
  );
}

function Done({ shots, onBack }: { shots: Shot[]; onBack: (i: number) => void }) {
  const saved = shots.flatMap((x) => (x.saved ? [x.saved] : []));
  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('snDone')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      {saved.length > 0 && <AnimalScene short animal="beaver" mood={{ cls: 'smile', text: t('snSay', saved.length), water: 0.6 }} />}
      <section class="panel">
        <p class="kv"><strong>{t('snCount', saved.length, shots.length)}</strong><strong>{t('snTotal', formatBaht(saved.reduce((a, x) => a + (x.spent ? x.amount : 0), 0)))}</strong></p>
        <ul class="day-rows">
          {shots.map((x, i) => (
            <li key={i}>
              {x.saved ? <><span>{x.saved.name}<small>{thaiShort(x.saved.date)}{x.saved.note && ` · ${x.saved.note}`}</small></span><span class="num">{formatBaht(x.saved.amount)}</span></>
                : <><span>{t('snSkipped')}<small>{t('snPicture', i + 1)}</small></span><button type="button" class="btn-quiet" onClick={() => onBack(i)}>{t('snGoBack')}</button></>}
            </li>
          ))}
        </ul>
        <a class="small cd-full" href="#/tx">{t('snFix')}</a>
      </section>
      <ScanButton />
      <a class="btn-quiet wide" href="#/">{t('backHome')}</a>
    </main>
  );
}
