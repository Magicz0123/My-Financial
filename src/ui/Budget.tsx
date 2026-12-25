import { CatDot } from './CatDot';
import { useRef, useState } from 'preact/hooks';
import { budgetCats, budgetsOf, budgetTone, budgetWeek, toSplit, type BudgetRow } from '../core/catBudget';
import { effectOf } from '../core/effects';
import { floorBaht, formatBaht, parseBaht } from '../core/money';
import { spendKeyOf } from '../core/spend';
import { bkkDate, cmpText } from '../core/time';
import type { AppState, Category, Satang } from '../core/types';
import { weekStatus } from '../core/week';
import { saveSetting, state } from '../data/store';
import { AnimalScene } from './AnimalScene';
import { Icon } from './Icon';
import { navigate, route } from './router';
import { budgetMood } from './sceneMood';
import { thaiShort } from './stockFmt';
import { strings, t } from './strings';
import { Kv, SubHead, useSubPageScroll } from './SubPage';
import { theme } from './theme';

const HOME = '#/budget';
const SPLIT = '#/budget/split';
const CAT = '#/budget/cat/';
const STEP = 5000; // ครั้งละ ฿50
const bahtText = (v: number) => String(v / 100).replace(/\.(\d)$/, '.$10');

/** ข้อความงบที่เหลือ บอกเป็นคำเสมอ ไม่พึ่งสีอย่างเดียว */
export const leftText = (used: Satang, cap: Satang) => (used > cap ? t('bgOver', formatBaht(used - cap)) : used === cap ? t('bgExact') : t('bgLeft', formatBaht(cap - used)));

/** ใต้ชื่อหมวดก่อนแตะบันทึก: เหลือ หรือจะเกินเท่าไร ถ้าจดเพิ่มอีก more */
export function BudgetHint({ r, more }: { r: BudgetRow | undefined; more: Satang }) {
  if (!r) return null;
  const over = r.used + more - r.cap;
  return over > 0 ? <small class="t-over">{t('bgWillOver', formatBaht(over))}</small> : <small class="muted">{t('bgLeft', formatBaht(Math.max(0, r.cap - r.used)))}</small>;
}

function Bar({ used, cap }: { used: Satang; cap: Satang }) {
  return <span class={`bar ${budgetTone(used, cap)}`} aria-hidden="true"><i style={{ width: `${cap > 0 ? Math.max(0, Math.min(100, (used / cap) * 100)) : 0}%` }} /></span>;
}
const Emoji = ({ c }: { c: Category }) => <span class="cat-emoji" style={{ borderColor: c.color }} aria-hidden="true"><CatDot color={c.color} /></span>;

/** #/budget = งบสัปดาห์นี้; #/budget/cat/<id> = หมวดเดียว; #/budget/split = แบ่งงบ */
export function Budget() {
  const s = state.value;
  const path = route.value;
  useSubPageScroll(path, HOME);
  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  if (path === SPLIT) return <main class="page"><SubHead title={t('bgSplit')} back={HOME} backLabel={t('bgBack')} /><Split s={s} /></main>;
  if (path.startsWith(CAT)) {
    const c = budgetCats(s).find((x) => x.id === decodeURIComponent(path.slice(CAT.length)));
    return (
      <main class="page">
        <SubHead title={c?.name ?? t('bgTitle')} back={HOME} backLabel={t('bgBack')} />
        {c ? <One s={s} c={c} /> : <p class="muted">{t('ctNotFound')}</p>}
      </main>
    );
  }
  return <Overview s={s} />;
}

function Overview({ s }: { s: AppState }) {
  const now = new Date();
  const w = weekStatus(s, now), b = budgetWeek(s, now);
  const catOf = (id: string) => s.categories.find((c) => c.id === id);
  const special: Record<string, string> = { none: t('smNoCat'), fee: t('smFee'), adjust: t('smAdjust') };
  const names = (tone: string) => b.rows.filter((r) => budgetTone(r.used, r.cap) === tone).map((r) => catOf(r.id)!.name);
  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('bgTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      <section class="sum" aria-labelledby="bg-left-l">
        <p id="bg-left-l" class="muted">{t('bgWeekLeft')}</p>
        <p class={`sum-num ${w.weekRemaining < 0 ? 't-over' : ''}`} data-testid="bg-left">{formatBaht(w.weekRemaining)}</p>
        <p class="sum-note">{t('bgOf', formatBaht(w.budget), w.daysLeft)}</p>
      </section>
      {theme.value === 'animals' ? <AnimalScene short animal="beaver" mood={budgetMood(w, names('over'), names('near'))} />
        : <div class="week-bar"><Bar used={w.budget - w.weekRemaining} cap={w.budget} /></div>}
      {b.rows.length > 0 ? (
        <ul class="list">
          {b.rows.map((r) => {
            const c = catOf(r.id)!, tone = budgetTone(r.used, r.cap);
            return (
              <li key={r.id}>
                <a class="cat-row" href={CAT + encodeURIComponent(r.id)}>
                  <Emoji c={c} />
                  <span class="list-main">
                    <span class="top"><span>{c.name}</span><b class={tone && `t-${tone}`}>{leftText(r.used, r.cap)}</b></span>
                    <Bar used={r.used} cap={r.cap} />
                    <small>{t('bgUsedOf', formatBaht(r.used), formatBaht(r.cap))}</small>
                  </span>
                  <Icon name="right" />
                </a>
              </li>
            );
          })}
        </ul>
      ) : <section class="panel"><p>{t('bgIntro')}</p></section>}
      {b.others.length > 0 && <p class="muted small bg-others">{t('bgOthers', b.others.map((r) => `${special[r.key] ?? catOf(r.key)?.name ?? t('smNoCat')} ${formatBaht(r.amount)}`).join(' · '))}</p>}
      <p><a class="btn" href={SPLIT}>{t(b.rows.length ? 'bgSplitAgain' : 'bgSplitStart')}</a></p>
    </main>
  );
}

function One({ s, c }: { s: AppState; c: Category }) {
  const now = new Date();
  const b = budgetWeek(s, now), { daysLeft } = weekStatus(s, now);
  const r = b.rows.find((x) => x.id === c.id);
  const byId = new Map(s.txs.map((x) => [x.id, x]));
  const keyOf = spendKeyOf(s), today = bkkDate(now), start = s.settings.startDate;
  const list = s.txs.filter((x) => x.date >= b.weekStart && x.date >= start && x.date <= today && keyOf(x) === c.id)
    .map((x) => ({ x, v: effectOf(x, byId, start).variable })).filter((y) => y.v !== 0)
    .sort((p, q) => cmpText(q.x.date, p.x.date) || cmpText(q.x.createdAt, p.x.createdAt));
  const tone = r ? budgetTone(r.used, r.cap) : '';
  return (
    <>
      <section class="panel">
        {r ? (
          <>
            <div class="sum">
              <p class="muted">{t(r.used > r.cap ? 'bgOverLabel' : 'bgWeekLeft')}</p>
              <p class={`sum-num ${tone && `t-${tone}`}`}>{formatBaht(Math.abs(r.cap - r.used))}</p>
              <p class="muted">{r.used < r.cap ? t('bgPerDay', formatBaht(floorBaht((r.cap - r.used) / daysLeft)), daysLeft) : t('bgStillOk')}</p>
            </div>
            <Bar used={r.used} cap={r.cap} />
            <Kv k={t('bgUsed')}>{formatBaht(r.used)}</Kv>
            <Kv k={t('bgCap')}>{formatBaht(r.cap)}</Kv>
          </>
        ) : <p class="muted">{t('bgNoCap')}</p>}
        <Kv k={t('bgLast')}>{formatBaht(b.last.get(c.id) ?? 0)}</Kv>
      </section>
      <h2 class="section-title">{t('bgList')}</h2>
      {list.length === 0 ? <p class="muted">{t('bgListEmpty')}</p> : (
        <ul class="rows">
          {list.map(({ x, v }) => (
            <li class="row" key={x.id}>
              <span>{x.merchant || s.categories.find((k) => k.id === x.categoryId)?.name || strings.txKind[x.kind]}<br />
                <small class="muted">{thaiShort(x.date)}{x.note && ` · ${x.note}`}</small></span>
              <span class="num">{formatBaht(v)}</span>
            </li>
          ))}
        </ul>
      )}
      <p><a class="btn-quiet wide" href={SPLIT}>{t('bgAdjust')}</a></p>
    </>
  );
}

function Split({ s }: { s: AppState }) {
  const cats = budgetCats(s);
  const total = toSplit(s);
  const { last } = budgetWeek(s, new Date());
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(budgetsOf(s.settings.categoryBudgets)).map(([k, v]) => [k, bahtText(v)])));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const busyRef = useRef(false);
  const amountOf = (id: string) => parseBaht(text[id] ?? '', { allowZero: true }); // ว่างหรือไม่ใช่ตัวเลข → null
  const free = total - cats.reduce((a, c) => a + (amountOf(c.id) ?? 0), 0);
  const set = (id: string, v: string) => { setMsg(''); setText((o) => ({ ...o, [id]: v })); };
  const step = (id: string, by: number) => { const v = Math.max(0, (amountOf(id) ?? 0) + by); set(id, v ? bahtText(v) : ''); };
  const copyLast = () => { setMsg(''); setText(Object.fromEntries(cats.filter((c) => (last.get(c.id) ?? 0) > 0).map((c) => [c.id, String(Math.ceil(last.get(c.id)! / 100))]))); };

  async function submit() {
    if (busyRef.current || free < 0) return;
    const out: Record<string, Satang> = {};
    for (const c of cats) {
      if (!(text[c.id] ?? '').trim()) continue;
      const v = amountOf(c.id);
      if (v === null) { setMsg(t('bgBad', c.name)); return; }
      if (v > 0) out[c.id] = v;
    }
    busyRef.current = true; setBusy(true); setMsg('');
    try {
      await saveSetting('categoryBudgets', out);
      if (route.peek() === SPLIT) navigate(HOME); // ผู้ใช้ไปหน้าอื่นแล้ว ไม่ดึงกลับ
    } catch { setMsg(t('stErr')); } finally { busyRef.current = false; setBusy(false); }
  }

  if (cats.length === 0) return <p class="muted">{t('qaNoCats')}</p>;
  return (
    <>
      <section class="panel bg-stick">
        <p class="kv" data-testid="bg-free"><strong>{t(free < 0 ? 'bgTooMuch' : 'bgFree')}</strong><strong class={free < 0 ? 't-over' : ''}>{formatBaht(Math.abs(free))}</strong></p>
        <span class={`bar ${free < 0 ? 'over' : ''}`} aria-hidden="true"><i style={{ width: `${total > 0 ? Math.min(100, ((total - free) / total) * 100) : 0}%` }} /></span>
        <p class="muted small">{t('bgSplitFrom', formatBaht(total), formatBaht(s.settings.weeklyCeiling))}</p>
      </section>
      <div class="bg-presets">
        <button type="button" class="btn-quiet" onClick={copyLast}>{t('bgSameAsLast')}</button>
        <button type="button" class="btn-quiet" onClick={() => { setMsg(''); setText({}); }}>{t('bgClear')}</button>
      </div>
      <section class="panel bg-shares">
        {cats.map((c) => (
          <div class="share" key={c.id}>
            <Emoji c={c} />
            <span>{c.name}<small>{t('bgLastShort', formatBaht(last.get(c.id) ?? 0))}</small></span>
            <span class="step">
              <button type="button" aria-label={t('bgLess', c.name)} onClick={() => step(c.id, -STEP)}>−</button>
              <input type="text" inputMode="decimal" autoComplete="off" aria-label={t('bgAmount', c.name)} placeholder={t('bgUnset')} value={text[c.id] ?? ''} onInput={(e) => set(c.id, (e.currentTarget as HTMLInputElement).value)} />
              <button type="button" aria-label={t('bgMore', c.name)} onClick={() => step(c.id, STEP)}>+</button>
            </span>
          </div>
        ))}
      </section>
      {msg && <p class="error" role="alert">{msg}</p>}
      <button type="button" class="btn" disabled={busy || free < 0} onClick={submit}>{t(free < 0 ? 'bgCannotSave' : 'bgSave')}</button>
    </>
  );
}
