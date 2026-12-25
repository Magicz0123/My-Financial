import { CatDot } from './CatDot';
import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { budgetWeek } from '../core/catBudget';
import { formatBaht, parseBaht } from '../core/money';
import { equalSplit, friendsByUsage } from '../core/friends';
import { groupItems, type Grouped } from '../core/itemGroups';
import { duplicateOf, guessWallet, itemsOf, receiptKey, sameAmountCategory, SLIP_TX } from '../core/slip';
import { bkkDate } from '../core/time';
import type { AppState, Category, Satang, Tx, WalletRole } from '../core/types';
import { usualWalletId } from '../core/wallets';
import type { Reader, SlipRead } from '../data/ocr';
import { correctedName, rememberName } from '../data/itemNames';
import { categoryOfItem, forgetItem, rememberedItems, rememberItems } from '../data/itemCats';
import { categoryOfPayee, rememberPayee } from '../data/payees';
import { newId, saveTx, state } from '../data/store';
import { AnimalScene } from './AnimalScene';
import { BudgetHint } from './Budget';
import { flash } from './flash';
import { txTitle } from './Home';
import { Icon } from './Icon';
import { CatName, expenseCatsByUse, initialOf } from './QuickAdd';
import { navigate } from './router';
import { thaiShort } from './stockFmt';
import { t } from './strings';
import { Kv, SubHead } from './SubPage';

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

const MB = (n: number) => (n / 1e6).toFixed(1);
/** ใช้เงินออม/รายได้พิเศษเป็นคนละชนิดกับรายจ่ายปกติ (ไม่กินงบรายสัปดาห์) */
const SPEND_KIND: Partial<Record<WalletRole, Tx['kind']>> = { normal: 'expense', savings: 'savings_spend', extra: 'extra_spend' };

interface Shot { url: string; read: SlipRead | null; skipped?: boolean; saved?: { txId: string; name: string; amount: Satang; date: string; note: string; spent: Satang; /** จำหมวดสินค้าเพิ่มกี่อย่าง */ learned: number } }
type Phase = 'pick' | 'reading' | 'error' | 'check' | 'done';

export function Scan() {
  const s = state.value;
  const [phase, setPhase] = useState<Phase>('pick');
  const [shots, setShots] = useState<Shot[]>([]);
  const [at, setAt] = useState(0);
  const [walletPick, setWalletPick] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<[number, number] | null>(null);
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
    setShots(list); setAt(0); setLoaded(null); setPhase('reading');
    const cancel = new AbortController();
    stop.current = () => cancel.abort();
    let reader: Reader;
    try { reader = await (await import('../data/ocr')).openReader({ signal: cancel.signal, onProgress: (n, total) => { if (!gone()) setLoaded([n, total]); } }); } catch { if (!gone()) setPhase('error'); return; }
    let open = true;
    const close = () => { if (open) { open = false; void reader.close().catch(() => {}); } };
    if (gone()) { close(); return; }
    setLoaded(null);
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
  if (phase === 'done') return <Done s={s} shots={shots} onBack={(i) => { setShots(shots.map((x, k) => (k === i ? { ...x, skipped: false } : x))); setAt(i); setPhase('check'); }} />;
  return (
    <main class="page">
      <SubHead title={t(phase === 'reading' ? 'snReading' : 'snButton')} back="#/add" backLabel={t('snBack')} />
      {phase === 'reading' && (
        <section class="panel reading">
          <img class="shot" src={shots[at].url} alt="" />
          <p role="status"><strong>{loaded ? t('snLoading', MB(loaded[0]), MB(loaded[1])) : t('snReadingAt', at + 1, shots.length)}</strong></p>
          <span class="bar" aria-hidden="true"><i style={{ width: `${loaded ? (loaded[0] / loaded[1]) * 100 : ((at + 1) / shots.length) * 100}%` }} /></span>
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
  const [parts, setParts] = useState<Part[]>([]);
  const [withFriends, setWithFriends] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [notSame, setNotSame] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [all, setAll] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false), ids = useRef<string[]>([]);

  const wallets = s.wallets.filter((w) => !w.archived), payers = wallets.filter((w) => SPEND_KIND[w.role]);
  const [walletId, setWalletId] = useState(() => (read && guessWallet(s, read.lines)) || (walletPick && payers.some((w) => w.id === walletPick) ? walletPick : startWallet(s, !!read?.ref)));
  const amount = parseBaht(amountText), okDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today, ready = amount !== null && okDate && !!walletId;
  const kind = SPEND_KIND[wallets.find((w) => w.id === walletId)?.role ?? 'normal'] ?? 'expense', key = read && (read.ref ?? receiptKey(read));
  const dup = notSame ? null : duplicateOf(s, { amount, date: okDate ? date : null, ref: key }, ids.current);

  const cats = expenseCatsByUse(s), known = (id: string | null) => (id && cats.some((c) => c.id === id) ? id : null);
  const items = read ? itemsOf(read.lines, amount) : [];
  /** หมวดที่เลือกในใบนี้ (ชื่อที่อ่านได้ → หมวด) มาก่อนที่จำไว้ จะจำก็ต่อเมื่อบันทึกแล้ว */
  const [moved, setMoved] = useState<Record<string, string>>({});
  const remembered = (name: string) => (name ? known(categoryOfItem(correctedName(name))) : null);
  const canGroup = items.some((x) => remembered(x.name));
  const [auto, setAuto] = useState(canGroup);
  const [mode, setMode] = useState<'one' | 'parts' | 'move'>(canGroup ? 'parts' : 'one');
  const [memory, setMemory] = useState(false);
  const [, renamed] = useState(0); // ชื่อใหม่อาจเป็นของที่จำหมวดไว้แล้ว: จัดกลุ่มใหม่
  const grouped = auto && amount ? groupItems(items, amount, (n) => known(moved[n] ?? null) ?? remembered(n)) : null;
  const byPayee = known(categoryOfPayee(read?.payee ?? null)), guess = byPayee ?? (amount === null ? null : known(sameAmountCategory(s, amount, today)));
  const order = guess ? [cats.find((c) => c.id === guess)!, ...cats.filter((c) => c.id !== guess)] : cats;
  const week = budgetWeek(s, new Date()), inWeek = okDate && date >= week.weekStart && kind === 'expense';
  const friends = friendsByUsage(s), splits = kind === 'expense' && withFriends && picked.length && amount !== null ? equalSplit(amount, picked) : null;
  const mine = (amount ?? 0) - (splits ?? []).reduce((a, x) => a + x.amount, 0);
  /** ส่วนของใบเสร็จที่หารกับเพื่อน (จ่ายจากเงินออม/รายได้พิเศษหารไม่ได้) */
  const sharesOf = (p: Pick<Part, 'amount' | 'friends'>) => (kind === 'expense' && p.friends.length ? equalSplit(p.amount, p.friends) : []);
  const ownOf = (p: Pick<Part, 'amount' | 'friends'>) => p.amount - sharesOf(p).reduce((a, x) => a + x.amount, 0);

  type Entry = Pick<Tx, 'kind' | 'amount' | 'categoryId' | 'toWalletId' | 'splits'>;
  async function commit(entries: Entry[], name: string, spent: Satang, learn: [string, string][] = []) {
    if (busyRef.current || !ready) return;
    busyRef.current = true; setBusy(true); setError('');
    const memo = note.trim(), createdAt = new Date().toISOString();
    // ลองใหม่ใช้ id ชุดเดิม: รายการที่เขียนไปแล้วถูกเขียนทับ ไม่เพิ่มเป็นสองเท่า
    while (ids.current.length < entries.length) ids.current.push(`${key ? `${SLIP_TX}${key}-` : ''}${newId()}`);
    const txs: Tx[] = entries.map((e, i) => ({ ...e, id: ids.current[i], createdAt, date, walletId, ...(memo ? { note: memo } : {}) }));
    let done = 0;
    try {
      for (const tx of txs) { await saveTx(tx); done++; }
    } catch {
      // ใบเดียวกันต้องได้ครบหรือไม่ได้เลย
      for (const tx of txs.slice(0, done)) await saveTx({ ...tx, deleted: true }).catch(() => {});
      setError(t('qaErrSave')); setBusy(false); busyRef.current = false; return;
    }
    if (entries.length === 1 && entries[0].categoryId) rememberPayee(read?.payee ?? null, entries[0].categoryId);
    const learned = rememberItems(learn.map(([n, id]) => [n && correctedName(n), id]));
    flash(t('snSaved', name, formatBaht(amount!)));
    onSettle({ saved: { txId: ids.current[0], name, amount: amount!, date, note: memo, spent, learned } });
  }
  const nameOf = (id: string) => s.categories.find((c) => c.id === id)?.name ?? '';
  const tapCategory = (c: Category) => commit([{ kind, amount: amount!, categoryId: c.id, ...(splits ? { splits } : {}) }], c.name, mine);
  const saveParts = (list: Pick<Part, 'categoryId' | 'amount' | 'friends'>[], learn: [string, string][]) =>
    commit(list.map((p) => { const shares = sharesOf(p); return { kind, amount: p.amount, categoryId: p.categoryId, ...(shares.length ? { splits: shares } : {}) }; }), [...new Set(list.map((p) => nameOf(p.categoryId)))].join(', '), list.reduce((a, p) => a + ownOf(p), 0), learn);
  const sharing = kind === 'expense' && withFriends ? picked : [];
  const hint = (c: Category, more: Satang) => inWeek && <BudgetHint r={week.rows.find((r) => r.id === (c.parentId ?? c.id))} more={more} />;

  if (memory) return <Memory s={s} onBack={() => setMemory(false)} />;
  return (
    <main class="page">
      <SubHead title={t('snAt', at + 1, shots.length)} back="#/add" backLabel={t('snBack')} />
      <div class="shot-dots" aria-hidden="true">{shots.map((x, i) => <i key={i} class={`${x.saved ? 'ok' : x.skipped ? 'skip' : ''} ${i === at ? 'now' : ''}`} />)}</div>
      {dup && (
        <section class="si-note" role="status">
          <strong>{t(dup.byRef ? 'snDup' : 'snMaybe')}</strong>
          <p class="small">{!dup.byRef && dup.tx.amount !== amount ? t('snMaybeSplit', formatBaht(amount ?? 0), thaiShort(dup.tx.date)) : t(dup.byRef ? 'snDupWhy' : 'snMaybeWhy', txTitle(dup.tx, s), formatBaht(dup.tx.amount), thaiShort(dup.tx.date))}</p>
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
          <div class="qa-tabs" role="group" aria-label={t('qaTabsLabel')}>
            {([['one', 'snSpend'], ['parts', 'snParts'], ['move', 'snMove']] as const).map(([m, label]) => <button key={m} type="button" class="qa-tab" aria-pressed={mode === m} onClick={() => setMode(m)}>{t(label)}</button>)}
          </div>
          {payers.length > 1 && (
            <label class="field">{t('snFrom')}
              <select value={walletId} onChange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; setWalletId(v); onWallet(v); }}>
                {payers.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
          )}
          <label class="field qa-note">{t('ntLabel')}
            <input type="text" maxLength={200} autoComplete="off" placeholder={t('ntEg')} value={note} onInput={(e) => setNote((e.currentTarget as HTMLInputElement).value)} />
          </label>
          {!walletId && <p class="muted small">{t('qaNoWallet')}</p>}
          {mode !== 'move' && kind === 'expense' && (
            <section class="panel qa-friends">
              <button type="button" class="btn-quiet" aria-expanded={withFriends} onClick={() => setWithFriends((v) => !v)}>{t(withFriends ? 'snNoFriends' : 'snFriends')}</button>
              {withFriends && friends.length === 0 && <p class="muted small">{t('snAddFriends')}</p>}
              {withFriends && (
                <div class="people">
                  {friends.map((f) => (
                    <label key={f.id} class="person">
                      <input type="checkbox" checked={picked.includes(f.id)} onChange={() => setPicked((p) => (p.includes(f.id) ? p.filter((x) => x !== f.id) : [...p, f.id]))} />
                      <i aria-hidden="true">{initialOf(f.name)}</i><span>{f.name}</span>
                    </label>
                  ))}
                </div>
              )}
              {mode === 'parts' && picked.length > 0 && withFriends && <p class="muted small">{t(grouped ? 'snAllFriends' : 'snPartFriends')}</p>}
              {mode === 'one' && splits && <div class="qa-share"><Kv k={t('qaMyShare')}><strong>{formatBaht(mine)}</strong></Kv><p class="muted small">{t('snFriendsPay', picked.length)}</p></div>}
            </section>
          )}
          {mode === 'parts' && grouped && <Groups s={s} cats={cats} g={grouped} willLearn={(n) => !!moved[n] && !!n && moved[n] !== remembered(n)} ready={ready && !busy} hint={(c, more) => hint(c, ownOf({ amount: more, friends: sharing }))}
            onMove={(n, id) => setMoved((m) => ({ ...m, [n]: id }))} onRenamed={() => renamed((n) => n + 1)} onMemory={() => setMemory(true)}
            onSave={() => saveParts(grouped.groups.map((x) => ({ ...x, friends: sharing })), grouped.groups.flatMap((x) => x.items.map((y): [string, string] => [y.name, x.categoryId])))} />}
          {mode === 'parts' && !grouped && <Parts s={s} cats={cats} total={amount} items={items} parts={parts} onParts={setParts} ready={ready && !busy} friends={sharing} sharing={kind === 'expense'} ownOf={ownOf} hint={hint}
            onSave={() => saveParts(parts, parts.flatMap((p) => p.items.flatMap((k): [string, string][] => (items[k] ? [[items[k].name, p.categoryId]] : []))))} />}
          {mode === 'parts' && canGroup && amount !== null && <button type="button" class="btn-quiet wide" onClick={() => setAuto((v) => !v)}>{t(auto ? 'snByMyself' : 'snAuto')}</button>}
          {mode === 'move' && (
            <section class="panel">
              <p>{t('snMoveTo')}</p>
              <div class="qa-cats">{wallets.filter((w) => w.id !== walletId).map((w) => <button key={w.id} type="button" class="btn-quiet" disabled={!ready || busy} onClick={() => commit([{ kind: 'transfer', amount: amount!, toWalletId: w.id }], t('snMovedTo', w.name), 0)}>{w.name}</button>)}</div>
              <p class="muted small">{t('snMoveNote')}</p>
            </section>
          )}
          {mode === 'one' && (
            <section aria-labelledby="sn-cats">
              <h2 id="sn-cats" class="section-title">{t('snTapCat')}</h2>
              {guess && <p class="muted small">{t(byPayee ? 'snWhyPayee' : 'snWhyAmount')}</p>}
              {cats.length === 0 && <p class="muted">{t('qaNoCats')}</p>}
              <div class="qa-cats">
                {(all ? order : order.slice(0, TOP)).map((c) => (
                  <button key={c.id} type="button" class={`qa-cat ${c.id === guess ? 'likely' : ''}`} data-testid="cat" disabled={!ready || busy} onClick={() => tapCategory(c)}>
                    <span class="qa-cat-emoji" aria-hidden="true"><CatDot color={c.color} /></span><span><CatName s={s} c={c} />{inWeek && <BudgetHint r={week.rows.find((r) => r.id === (c.parentId ?? c.id))} more={mine} />}</span>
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

/** รายการที่จัดกลุ่มให้แล้วจากหมวดที่เคยเลือก แตะรายการเพื่อย้ายหมวด กดบันทึกครั้งเดียว */
function Groups({ s, cats, g, willLearn, ready, hint, onMove, onRenamed, onMemory, onSave }: {
  s: AppState; cats: Category[]; g: Grouped; willLearn: (name: string) => boolean; ready: boolean; hint: (c: Category, more: Satang) => ComponentChildren;
  onMove: (name: string, categoryId: string) => void; onRenamed: () => void; onMemory: () => void; onSave: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const label = (n: string) => (n ? correctedName(n) : t('snRest'));
  const row = (x: { name: string; amount: Satang }, i: number) => (
    <li key={i}><button type="button" class="item-row" onClick={() => setOpen(x.name)}>
      <span>{label(x.name)}{willLearn(x.name) && <small>{t('snWillLearn')}</small>}</span><span class="num">{formatBaht(x.amount)}</span><Icon name="right" />
    </button></li>
  );
  const whole = ready && g.unknown.length === 0 && g.groups.every((x) => x.amount > 0);
  return (
    <>
      {g.unknown.length > 0 && <section class="panel ask"><h2 class="section-title">{t('snUnknown')}</h2><ul class="item-rows">{g.unknown.map(row)}</ul></section>}
      {g.groups.map((x) => {
        const c = cats.find((k) => k.id === x.categoryId)!;
        return <section key={c.id} class="panel"><p class="kv"><strong><CatDot color={c.color} /> <CatName s={s} c={c} /></strong><strong class="num">{formatBaht(x.amount)}</strong></p>{hint(c, x.amount)}<ul class="item-rows">{x.items.map(row)}</ul></section>;
      })}
      {g.off > 0 && <p class="muted small">{t('snOff', formatBaht(g.off))}</p>}
      <button type="button" class="btn parts-save" data-testid="parts-save" disabled={!whole} onClick={onSave}>{g.unknown.length ? t('snPlaceFirst') : t('snPartsSave', g.groups.length)}</button>
      <button type="button" class="btn-quiet wide" onClick={onMemory}>{t('snMemoryOpen')}</button>
      {open !== null && <ItemSheet s={s} cats={cats} name={open} label={label(open)} now={g.groups.find((x) => x.items.some((y) => y.name === open))?.categoryId} onPick={(id) => { onMove(open, id); setOpen(null); }} onRenamed={onRenamed} onClose={() => setOpen(null)} />}
    </>
  );
}

function ItemSheet({ s, cats, name, label, now, onPick, onRenamed, onClose }: { s: AppState; cats: Category[]; name: string; label: string; now?: string; onPick: (id: string) => void; onRenamed: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const from = document.activeElement as HTMLElement | null; box.current?.focus(); return () => from?.focus?.(); }, []);
  const rename = (value: string) => { const v = value.trim(); if (v && v !== correctedName(name)) { rememberName(name, v); onRenamed(); } };
  return (
    <div class="sheet-back" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={t('snWhichCat', label)} tabIndex={-1} ref={box} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <div class="kv"><strong>{t('snWhichCat', label)}</strong><button type="button" class="icon-btn" aria-label={t('qaClose')} onClick={onClose}>✕</button></div>
        {name && <label class="field">{t('snItemName')}<input type="text" maxLength={60} autoComplete="off" defaultValue={label} onBlur={(e) => rename(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') { rename(e.currentTarget.value); onClose(); } }} /></label>}
        <div class="qa-cats">
          {cats.map((c) => <button key={c.id} type="button" class={`qa-cat ${c.id === now ? 'likely' : ''}`} aria-pressed={c.id === now} onClick={() => onPick(c.id)}><span class="qa-cat-emoji" aria-hidden="true"><CatDot color={c.color} /></span><span><CatName s={s} c={c} /></span></button>)}
        </div>
      </div>
    </div>
  );
}

/** หมวดของสินค้าที่จำไว้ในเครื่องนี้ ลืมได้ทีละอย่าง */
function Memory({ s, onBack }: { s: AppState; onBack: () => void }) {
  const [all, setAll] = useState(rememberedItems);
  useEffect(() => { document.documentElement.scrollTop = 0; }, []);
  return (
    <main class="page">
      <div class="qa-head sub-head"><button type="button" class="back icon-btn" aria-label={t('snMemoryBack')} onClick={onBack}><Icon name="left" /></button><h1 class="title">{t('snMemory')}</h1></div>
      <section class="panel">
        {all.length === 0 && <p>{t('snMemoryNone')}</p>}
        <ul class="day-rows">
          {all.map(([n, id]) => { const c = s.categories.find((x) => x.id === id); return <li key={n}><span>{n}<small>{c ? <><CatDot color={c.color} /> <CatName s={s} c={c} /></> : t('snMemoryGone')}</small></span><button type="button" class="icon-btn" aria-label={t('snForget', n)} onClick={() => { forgetItem(n); setAll(rememberedItems()); }}>✕</button></li>; })}
        </ul>
        <p class="muted small">{t('snMemoryWhere')}</p>
      </section>
    </main>
  );
}

interface Part { categoryId: string; amount: Satang; /** ลำดับรายการในใบเสร็จที่รวมไว้ในส่วนนี้ */ items: number[]; /** เพื่อนที่หารส่วนนี้ */ friends: string[] }

/** ใบเดียวหลายหมวด: ติ๊กรายการหรือใส่ยอด แล้วแตะหมวด ทำซ้ำจนยอดหมด จึงบันทึกพร้อมกัน */
function Parts({ s, cats, total, items, parts, onParts, ready, friends, sharing, ownOf, hint, onSave }: {
  s: AppState; cats: Category[]; total: Satang | null; items: { name: string; amount: Satang }[]; parts: Part[]; onParts: (p: Part[]) => void; ready: boolean; friends: string[]; sharing: boolean; ownOf: (p: Pick<Part, 'amount' | 'friends'>) => Satang;
  hint: (c: Category, more: Satang) => ComponentChildren; onSave: () => void;
}) {
  const [text, setText] = useState('');
  const [ticked, setTicked] = useState<number[]>([]);
  const left = (total ?? 0) - parts.reduce((a, p) => a + p.amount, 0), used = new Set(parts.flatMap((p) => p.items));
  const part = text.trim() === '' ? left : parseBaht(text), fits = part !== null && part > 0 && part <= left;
  const tick = (i: number) => {
    const next = ticked.includes(i) ? ticked.filter((x) => x !== i) : [...ticked, i];
    setTicked(next);
    // ติ๊กครบทุกรายการที่เหลือ = เอายอดที่เหลือทั้งหมด (ส่วนลดท้ายใบเสร็จหักให้เอง)
    setText(next.length && next.length < items.length - used.size ? bahtText(next.reduce((a, x) => a + items[x].amount, 0)) : '');
  };
  const add = (c: Category) => {
    if (!fits) return;
    const same = parts.find((p) => p.categoryId === c.id && [...p.friends].sort().join() === [...friends].sort().join());
    onParts(same ? parts.map((p) => (p === same ? { ...p, amount: p.amount + part!, items: [...p.items, ...ticked] } : p)) : [...parts, { categoryId: c.id, amount: part!, items: ticked, friends }]);
    setText(''); setTicked([]);
  };
  const nameOf = (id: string) => s.categories.find((c) => c.id === id)?.name ?? '';
  const friendNames = (p: Part) => (sharing && p.friends.length ? t('snPartWith', p.friends.map((id) => s.friends.find((f) => f.id === id)?.name ?? '').join(', ')) : '');
  const [editing, setEditing] = useState<number | null>(null);
  const rename = (i: number, value: string) => { const v = value.trim(); if (v && v !== correctedName(items[i].name)) rememberName(items[i].name, v); setEditing(null); };
  if (total === null) return <p class="muted small">{t('snPartsNeedTotal')}</p>;
  return (
    <>
      <section class="panel">
        <p class={`kv ${left < 0 ? 't-over' : ''}`}><strong>{left < 0 ? t('snPartsOver', formatBaht(-left)) : left === 0 ? t('snPartsFull') : t('snPartsLeft', formatBaht(left))}</strong><span class="muted small">{t('snPartsOf', formatBaht(total))}</span></p>
        {parts.length > 0 && (
          <ul class="day-rows">
            {parts.map((p) => <li key={`${p.categoryId} ${p.friends.join()}`}><span>{nameOf(p.categoryId)}{friendNames(p) && <small class="muted"> {friendNames(p)}</small>}</span><span class="part-end"><span class="num">{formatBaht(p.amount)}</span><button type="button" class="icon-btn" aria-label={t('snPartsRemove', nameOf(p.categoryId))} onClick={() => onParts(parts.filter((x) => x !== p))}>✕</button></span></li>)}
          </ul>
        )}
        {left > 0 && (
          <>
            {items.length > used.size && <p class="muted small">{t('snPartsTick')}</p>}
            <div class="ticks">
              {items.map((x, i) => !used.has(i) && (editing === i
                ? <div key={i} class="tick-row"><input class="tick-name" type="text" maxLength={60} autoComplete="off" aria-label={t('snItemName')} ref={(el) => { if (el && document.activeElement !== el) el.focus(); }} defaultValue={correctedName(x.name)}
                    onKeyDown={(e) => { if (e.key === 'Enter') rename(i, e.currentTarget.value); if (e.key === 'Escape') setEditing(null); }} onBlur={(e) => rename(i, e.currentTarget.value)} /></div>
                : <div key={i} class="tick-row"><label><input type="checkbox" checked={ticked.includes(i)} onChange={() => tick(i)} /><span>{correctedName(x.name)}</span> <span class="num">{formatBaht(x.amount)}</span></label>
                    <button type="button" class="icon-btn" aria-label={t('snItemFix', correctedName(x.name))} onClick={() => setEditing(i)}>✎</button></div>))}
            </div>
            <label class="field">{t('snPartAmount')}
              <input type="text" inputMode="decimal" autoComplete="off" placeholder={bahtText(left)} value={text} onInput={(e) => { setText((e.currentTarget as HTMLInputElement).value); setTicked([]); }} />
            </label>
            <p class={`small ${fits ? 'muted' : 't-near'}`}>{fits ? t('snPartsHow') : t('snPartsBad', formatBaht(left))}</p>
          </>
        )}
      </section>
      {left > 0 && (
        <div class="qa-cats">
          {cats.map((c) => <button key={c.id} type="button" class="qa-cat" data-testid="cat" disabled={!ready || !fits} onClick={() => add(c)}><span class="qa-cat-emoji" aria-hidden="true"><CatDot color={c.color} /></span><span><CatName s={s} c={c} />{hint(c, fits ? ownOf({ amount: part!, friends }) : 0)}</span></button>)}
        </div>
      )}
      <button type="button" class="btn parts-save" data-testid="parts-save" disabled={!ready || left !== 0 || parts.length === 0} onClick={onSave}>{left === 0 ? t('snPartsSave', parts.length) : t('snPartsNotYet')}</button>
    </>
  );
}

function Done({ s, shots, onBack }: { s: AppState; shots: Shot[]; onBack: (i: number) => void }) {
  const saved = shots.flatMap((x) => (x.saved ? [x.saved] : [])), learned = saved.reduce((a, x) => a + x.learned, 0);
  const [memory, setMemory] = useState(false);
  if (memory) return <Memory s={s} onBack={() => setMemory(false)} />;
  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('snDone')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      {saved.length > 0 && <AnimalScene short animal="beaver" mood={{ cls: 'smile', text: t('snSay', saved.length), water: 0.6 }} />}
      <section class="panel">
        <p class="kv"><strong>{t('snCount', saved.length, shots.length)}</strong><strong>{t('snTotal', formatBaht(saved.reduce((a, x) => a + x.spent, 0)))}</strong></p>
        <ul class="day-rows">
          {shots.map((x, i) => (
            <li key={i}>
              {x.saved ? <><span>{x.saved.name}<small>{thaiShort(x.saved.date)}{x.saved.note && ` · ${x.saved.note}`}</small></span><span class="num">{formatBaht(x.saved.amount)}</span></>
                : <><span>{t('snSkipped')}<small>{t('snPicture', i + 1)}</small></span><button type="button" class="btn-quiet" onClick={() => onBack(i)}>{t('snGoBack')}</button></>}
            </li>
          ))}
        </ul>
        {learned > 0 && <p class="kv"><span class="small">{t('snLearned', learned)}</span><button type="button" class="btn-quiet" onClick={() => setMemory(true)}>{t('snMemoryOpen')}</button></p>}
        <a class="small cd-full" href="#/tx">{t('snFix')}</a>
      </section>
      <ScanButton />
      <a class="btn-quiet wide" href="#/">{t('backHome')}</a>
    </main>
  );
}
