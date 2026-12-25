import { CatDot } from './CatDot';
import { useRef, useState } from 'preact/hooks';
import { closedOf, closeStreak, lastDays, tomorrowBudget, withDay } from '../core/closeDay';
import { formatBaht, parseBaht } from '../core/money';
import { bkkDate, dayOfWeek } from '../core/time';
import type { AppState, Category, Satang, Tx, Wallet } from '../core/types';
import { makeAdjustment, usualWalletId, walletBalance } from '../core/wallets';
import { weekStatus } from '../core/week';
import { newId, saveSetting, saveTx, state } from '../data/store';
import { AnimalScene } from './AnimalScene';
import { txTitle } from './Home';
import { Icon } from './Icon';
import { expenseCatsByUse } from './QuickAdd';
import { navigate, route } from './router';
import { strings, t } from './strings';
import { SubHead, useSubPageScroll } from './SubPage';

const REVIEW = '#/close';
const FLAG_AT = 7;
const TOP = 8;
/** ครบ 7 วันใช้หน้าของบีเวอร์ (สีของหน้าตามสัตว์มาจากที่อยู่ของหน้า) */
export const closedHref = (streak: number) => (streak >= FLAG_AT ? '#/close/flag' : '#/close/done');

/** #/close = ทวนแล้วปิดวัน; #/close/done และ #/close/flag = ปิดแล้ว */
export function CloseDay() {
  const s = state.value;
  const path = route.value;
  useSubPageScroll(path, '');
  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  const today = bkkDate(new Date());
  if (path !== REVIEW && closedOf(s.settings.closedDays).includes(today)) return <Closed s={s} today={today} />;
  return (
    <main class="page">
      <SubHead title={t('cdTitle')} back="#/" backLabel={t('backHome')} />
      {today < s.settings.startDate ? <p class="muted">{t('homeStartsLine')}</p> : <Review s={s} today={today} />}
    </main>
  );
}

function Pair({ a, b }: { a: [string, Satang, boolean?]; b: [string, Satang] }) {
  return (
    <div class="fig2">
      <p data-testid="cd-today"><span>{a[0]}</span><b class={a[2] ? 't-over' : ''}>{formatBaht(a[1])}</b></p>
      <p data-testid="cd-tomorrow"><span>{b[0]}</span><b class={b[1] < 0 ? 't-over' : ''}>{formatBaht(b[1])}</b></p>
    </div>
  );
}

function Review({ s, today }: { s: AppState; today: string }) {
  const now = new Date();
  const [amountText, setAmountText] = useState('');
  const [more, setMore] = useState(false);
  const [match, setMatch] = useState<Record<string, 'ok' | 'no' | undefined>>({});
  const [real, setReal] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const busyRef = useRef(false);

  const txs = s.txs.filter((x) => x.date === today && !x.deleted);
  const cash = s.wallets.filter((w) => w.type === 'cash' && w.role === 'normal' && !w.archived);
  const amount = parseBaht(amountText);
  const cats = expenseCatsByUse(s), walletId = usualWalletId(s);
  const asked = (w: Wallet) => match[w.id] === 'no' && (real[w.id] ?? '').trim() !== '';
  const countedOf = (w: Wallet) => parseBaht(real[w.id] ?? '', { allowZero: true });
  // ยอดที่จะปรับตอนปิดวัน ใส่ในตัวอย่างงบพรุ่งนี้ด้วย เพื่อให้ตรงกับที่จะเห็นจริง
  const fixes = (at: AppState, id: () => string): Tx[] => cash.filter(asked).flatMap((w) => { const v = countedOf(w); const x = v === null ? null : makeAdjustment(at, w.id, v, now, id); return x ? [x] : []; });
  let n = 0;
  const after = { ...s, txs: [...s.txs, ...fixes(s, () => `preview-${n++}`)] };
  const w = weekStatus(after, now);
  let step = 0;

  async function run(fn: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setMsg('');
    try { await fn(); } catch { setMsg(t('stErr')); } finally { busyRef.current = false; setBusy(false); }
  }
  const addForgotten = (c: Category) => {
    if (amount === null || !walletId) return;
    return run(async () => {
      await saveTx({ id: newId(), createdAt: new Date().toISOString(), date: today, kind: 'expense', amount, categoryId: c.id, walletId });
      setAmountText(''); setMore(false);
    });
  };
  const close = () => {
    if (cash.some((x) => asked(x) && countedOf(x) === null)) { setMsg(t('walletReconcileBad')); return; }
    return run(async () => {
      // ปรับยอดก่อน แล้วค่อยปิดวัน: ถ้าพลาดกลางทาง กดใหม่ได้ ยอดที่ตรงแล้วไม่ถูกปรับซ้ำ
      for (const x of fixes(state.value!, newId)) await saveTx(x);
      const list = withDay(closedOf(state.value!.settings.closedDays), today, true);
      await saveSetting('closedDays', list);
      if (route.peek().startsWith(REVIEW)) navigate(closedHref(closeStreak(list, today))); // ผู้ใช้ไปหน้าอื่นแล้ว ไม่ดึงกลับ
    });
  };
  const diffLine = (x: Wallet) => {
    const v = countedOf(x);
    if (v === null) return t('cdCashHint');
    const d = v - walletBalance(s, x.id);
    return d === 0 ? t('cdCashSame') : t(d < 0 ? 'cdCashShort' : 'cdCashExtra', formatBaht(Math.abs(d)));
  };

  return (
    <>
      <section class="panel">
        <h2 class="section-title">{++step}. {t('cdStepTx')}</h2>
        {txs.length === 0 ? <p class="muted">{t('cdNoTx')}</p> : (
          <ul class="day-rows">
            {txs.map((x) => (
              <li key={x.id}><span>{txTitle(x, s)}{x.note && <small>{x.note}</small>}</span><span class={`num ${x.kind === 'income' ? 'good' : ''}`}>{(x.kind === 'income' ? '+' : '') + formatBaht(x.amount)}</span></li>
            ))}
          </ul>
        )}
        <label class="field">{t('cdForgot')}
          <input type="text" inputMode="decimal" autoComplete="off" placeholder="0" value={amountText} onInput={(e) => setAmountText((e.currentTarget as HTMLInputElement).value)} />
        </label>
        {amount !== null && walletId && cats.length > 0 && (
          <>
            <p class="muted small">{t('cdTapCat', s.wallets.find((x) => x.id === walletId)?.name ?? '')}</p>
            <div class="qa-cats">
              {(more ? cats : cats.slice(0, TOP)).map((c) => <button key={c.id} type="button" class="qa-cat" disabled={busy} onClick={() => addForgotten(c)}><span class="qa-cat-emoji" aria-hidden="true"><CatDot color={c.color} /></span><span>{c.name}</span></button>)}
            </div>
            {cats.length > TOP && !more && <button type="button" class="btn-quiet" onClick={() => setMore(true)}>{t('qaMoreCats')}</button>}
          </>
        )}
        <a class="small cd-full" href="#/add?from=close">{t('cdFullForm')}</a>
      </section>

      {cash.length > 0 && (
        <section class="panel">
          <h2 class="section-title">{++step}. {t('cdStepCash')} <span class="muted small">{t('cdSkip')}</span></h2>
          {cash.map((x) => (
            <div class="cash" key={x.id}>
              <p>{t('cdCashIs', x.name)} <strong>{formatBaht(walletBalance(s, x.id))}</strong></p>
              <div class="bg-presets" role="group" aria-label={t('cdCashAria', x.name)}>
                {(['ok', 'no'] as const).map((k) => <button key={k} type="button" class="btn-quiet" aria-pressed={match[x.id] === k} onClick={() => { setMsg(''); setMatch((m) => ({ ...m, [x.id]: m[x.id] === k ? undefined : k })); }}>{t(k === 'ok' ? 'cdCashOk' : 'cdCashNo')}</button>)}
              </div>
              {match[x.id] === 'no' && (
                <>
                  <label class="field">{t('cdCashReal')}
                    <input type="text" inputMode="decimal" autoComplete="off" value={real[x.id] ?? ''} onInput={(e) => { const v = (e.currentTarget as HTMLInputElement).value; setMsg(''); setReal((o) => ({ ...o, [x.id]: v })); }} />
                  </label>
                  <p class="muted small">{diffLine(x)}</p>
                </>
              )}
            </div>
          ))}
        </section>
      )}

      <section class="panel">
        <h2 class="section-title">{++step}. {t('cdStepNext')}</h2>
        <Pair a={[t(w.shown < 0 ? 'cdTodayOver' : 'cdTodayLeft'), Math.abs(w.shown), w.shown < 0]} b={[t('cdTomorrow'), tomorrowBudget(after, now)]} />
        <p class="muted small">{t(w.daysLeft === 1 ? 'cdNewWeek' : w.shown < 0 ? 'cdSpreadOver' : 'cdSpread')}</p>
      </section>
      {msg && <p class="error" role="alert">{msg}</p>}
      <button type="button" class="btn" disabled={busy} onClick={close}>{t(txs.length ? 'cdClose' : 'cdCloseZero')}</button>
    </>
  );
}

function Closed({ s, today }: { s: AppState; today: string }) {
  const now = new Date();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const list = closedOf(s.settings.closedDays), n = closeStreak(list, today), flag = n >= FLAG_AT;
  const w = weekStatus(s, now);
  async function undo() {
    setBusy(true); setMsg('');
    try {
      await saveSetting('closedDays', withDay(closedOf(state.value!.settings.closedDays), today, false));
      if (route.peek().startsWith(REVIEW)) navigate(REVIEW);
    } catch { setMsg(t('stErr')); setBusy(false); }
  }
  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('cdDone')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      {flag ? <AnimalScene animal="beaver" mood={{ cls: 'streak smile', text: t('cdSayFlag', n), water: 0.6 }} />
        : <AnimalScene animal="otter" mood={{ cls: 'm-green smile goldon', text: t(w.shown < 0 ? 'cdSayOver' : 'cdSayOk') }} />}
      <section class="panel">
        <h2 class="section-title cd-mid">{t('cdStreak', n)}</h2>
        <div class="week7" aria-hidden="true">
          {lastDays(list, today).map((d) => (
            <span key={d.date} class={`${d.closed ? 'on' : ''} ${d.date === today ? 'now' : ''}`}><i>{d.closed && <Icon name="check" />}</i>{d.date === today ? t('cdTodayShort') : strings.dayShort[dayOfWeek(d.date)]}</span>
          ))}
        </div>
      </section>
      <section class="panel"><Pair a={[t('cdSpent'), w.spentToday]} b={[t('cdTomorrow'), tomorrowBudget(s, now)]} /></section>
      <a class="btn" href="#/">{t('backHome')}</a>
      {msg && <p class="error" role="alert">{msg}</p>}
      <p><button type="button" class="btn-quiet wide" disabled={busy} onClick={undo}>{t('cdUndo')}</button></p>
    </main>
  );
}
