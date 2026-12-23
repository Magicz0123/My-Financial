import { useRef, useState } from 'preact/hooks';
import { GROW_RATES, goalPlans, goalsOf, type GoalPlan } from '../core/goal';
import { formatBaht, parseBaht, pct } from '../core/money';
import type { AppState, SavingsGoal } from '../core/types';
import { walletBalance } from '../core/wallets';
import { dividendsToMove } from '../data/dividends';
import { newId, saveSetting, state } from '../data/store';
import { AnimalScene } from './AnimalScene';
import { Icon } from './Icon';
import { navigate, route } from './router';
import { tortoiseMood } from './sceneMood';
import { strings, t } from './strings';
import { Kv, MenuRow, SubHead, useSubPageScroll } from './SubPage';
import { theme } from './theme';

const HOME = '#/goal';
const NAME_MAX = 40;
const NEAR_MONTHS = 24;
const bahtText = (v: number) => String(v / 100).replace(/\.(\d)$/, '.$10');
const monthText = (key: string) => { const [y, m] = key.split('-').map(Number); return `${strings.monthShort[m - 1]} ${y + 543}`; };
const hrefOf = (id: string) => `${HOME}/${encodeURIComponent(id)}`;

/** #/goal = ทุกเป้าหมาย; #/goal/<id> = เป้าเดียว; #/goal/<id>/edit และ #/goal/new = แก้/เพิ่ม
 *  นับจากยอดจริงของกระเป๋าเงินเก็บเสมอ ไม่มียอดแยกของตัวเอง */
export function Goal() {
  const s = state.value;
  const path = route.value;
  useSubPageScroll(path, HOME);
  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  const [raw, sub] = path.slice(HOME.length + 1).split('/');
  if (!raw) return <List s={s} />;
  if (raw === 'new') return <main class="page"><SubHead title={t('glSet')} back={HOME} backLabel={t('glBack')} /><Editor key="new" s={s} back={HOME} /></main>;
  const id = decodeURIComponent(raw);
  const p = goalPlans(s, new Date()).plans.find((x) => x.goal.id === id);
  if (!p) return <main class="page"><SubHead title={t('glTitle')} back={HOME} backLabel={t('glBack')} /><p class="muted">{t('glNotFound')}</p></main>;
  if (sub === 'edit') return <main class="page"><SubHead title={t('glEditTitle')} back={hrefOf(id)} backLabel={t('glBackOne')} /><Editor key={id} s={s} old={p.goal} back={hrefOf(id)} /></main>;
  return <One key={id} s={s} p={p} />;
}

function Progress({ p }: { p: GoalPlan | null }) {
  if (theme.value === 'animals') return <AnimalScene animal="tortoise" mood={tortoiseMood({ goal: p?.goal ?? null, percent: p?.percent ?? 0, reached: p?.reached ?? false })} />;
  return p && <div class="goal-bar" aria-hidden="true" style={{ '--p': String(p.percent / 100) }}><i /></div>;
}

function List({ s }: { s: AppState }) {
  const { plans, waiting } = goalPlans(s, new Date());
  const current = plans.find((p) => !p.reached) ?? null;
  const total = plans.length ? plans.reduce((a, p) => a + p.saved, 0) : walletBalance(s, s.settings.savingsWalletId);
  const dividends = current ? dividendsToMove(s) : 0;
  const shared = new Set(plans.map((p) => p.walletId)).size < plans.length;
  const wallets = [...new Set(plans.map((p) => p.walletId))].map((id) => s.wallets.find((w) => w.id === id)?.name).filter(Boolean).join(', ');
  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('glTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      <section class="sum" aria-labelledby="gl-saved-l">
        <p id="gl-saved-l" class="muted">{t('glSaved')}</p>
        <p class="sum-num" data-testid="gl-saved">{formatBaht(total)}</p>
        <p class="sum-note">{plans.length === 0 ? t('glNone') : current ? t('glNow', current.goal.name, current.percent) : t('glAllReached')}</p>
      </section>
      <Progress p={current ?? plans[plans.length - 1] ?? null} />
      {plans.length === 0 ? (
        <section class="panel">
          <p>{t('glIntro')}</p>
          <a class="btn" href={`${HOME}/new`}>{t('glSet')}</a>
        </section>
      ) : (
        <ul class="list">
          {plans.map((p) => (
            <li key={p.goal.id}>
              <a class="cat-row goal-row" href={hrefOf(p.goal.id)}>
                <span class="dot" aria-hidden="true"><Icon name={p.reached ? 'check' : 'flag'} /></span>
                <span class="list-main">
                  <span class="top"><span>{p.goal.name}</span><b>{p.reached ? t('glDone') : `${p.percent}%`}</b></span>
                  <span class="bar" aria-hidden="true"><i style={{ width: `${p.percent}%` }} /></span>
                  <small>{t('glOf', formatBaht(p.saved), formatBaht(p.goal.target))}{p.eta && ` · ${monthText(p.eta)}`}</small>
                </span>
                <Icon name="right" />
              </a>
            </li>
          ))}
          <li><a href={`${HOME}/new`}><span class="dot" aria-hidden="true"><Icon name="plus" /></span><span class="list-main">{t('glAdd')}</span><Icon name="right" /></a></li>
        </ul>
      )}
      {(waiting > 0 || dividends > 0) && (
        <ul class="list goal-more">
          {waiting > 0 && <MenuRow href="#/pending" icon="inbox" title={t('glWaiting')} value={formatBaht(waiting)} />}
          {dividends > 0 && <MenuRow href={`#/add?to=${encodeURIComponent(current!.walletId)}&amount=${dividends}&div=1`} icon="chart" title={t('glDividend')} value={t('glDividendHint', formatBaht(dividends))} />}
        </ul>
      )}
      {wallets && <p class="muted small goal-more">{t('glSource', wallets)}{shared && ` ${t('glOrder')}`}</p>}
    </main>
  );
}

function One({ s, p }: { s: AppState; p: GoalPlan }) {
  const { goal } = p;
  const goals = goalsOf(s.settings);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const first = async () => {
    setBusy(true); setMsg('');
    try { const now = goalsOf(state.value!.settings); await saveSetting('savingsGoals', [...now.filter((g) => g.id === goal.id), ...now.filter((g) => g.id !== goal.id)]); } catch { setMsg(t('stErr')); } finally { setBusy(false); }
  };
  return (
    <main class="page">
      <SubHead title={goal.name} back={HOME} backLabel={t('glBack')} />
      <section class="sum" aria-labelledby="gl-saved-l">
        <p id="gl-saved-l" class="muted">{t('glSaved')}</p>
        <p class="sum-num" data-testid="gl-saved">{formatBaht(p.saved)}</p>
        <p class="sum-note">{p.reached ? t('glReached') : p.eta ? t('glEta', p.percent, monthText(p.eta)) : t('glPercent', p.percent)}</p>
      </section>
      <Progress p={p} />
      <section class="panel" data-testid="gl-plan">
        <Kv k={t('glTarget')}>{formatBaht(goal.target)}</Kv>
        {!p.reached && <Kv k={t('glLeft')}>{formatBaht(p.left)}</Kv>}
        {!p.reached && goal.monthly > 0 && <Kv k={t('glMonthly')}>{formatBaht(goal.monthly)}</Kv>}
        {!p.reached && <Kv k={t('glTime')}>{p.months !== null ? t('glMonths', p.months) : goal.monthly > 0 ? t('glTooFar') : t('glNoMonthly')}</Kv>}
        {!p.reached && goal.rate && <p class="muted small">{t('glRateNote', goal.rate)}</p>}
        {!p.reached && goal.rate && p.months !== null && p.months < NEAR_MONTHS && <p class="small">{t('glRisk')}</p>}
        {!p.reached && <a class="btn" href={`#/add?to=${encodeURIComponent(p.walletId)}`}>{t('glTopup')}</a>}
      </section>
      <ul class="list">
        <MenuRow href={`${hrefOf(goal.id)}/edit`} icon="gear" title={t('glEditTitle')} value={t('glEditHint')} />
        {goals[0]?.id !== goal.id && <li><button type="button" disabled={busy} onClick={first}><span class="dot" aria-hidden="true"><Icon name="up" /></span><span class="list-main"><span>{t('glFirst')}</span><small>{t('glFirstHint')}</small></span><Icon name="right" /></button></li>}
      </ul>
      {msg && <p class="error" role="alert">{msg}</p>}
    </main>
  );
}

function Editor({ s, old, back }: { s: AppState; old?: SavingsGoal; back: string }) {
  const [name, setName] = useState(old?.name ?? '');
  const [target, setTarget] = useState(old ? bahtText(old.target) : '');
  // เป้าแรก: เสนอ 15% ของเงินเดือน เท่ากับที่แอพกันไว้เป็นเงินเก็บอยู่แล้ว
  const [monthly, setMonthly] = useState(() => (old ? bahtText(old.monthly) : goalsOf(s.settings).length ? '' : bahtText(pct(s.settings.expectedSalary, 15))));
  const [walletId, setWalletId] = useState(old?.walletId ?? s.settings.savingsWalletId);
  const [rate, setRate] = useState(old?.rate ?? 0);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const busyRef = useRef(false);
  const here = route.peek();
  const wallets = s.wallets.filter((w) => w.role === 'savings' && !w.archived);

  async function store(change: (list: SavingsGoal[]) => SavingsGoal[], to: string) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setMsg('');
    try {
      await saveSetting('savingsGoals', change(goalsOf(state.value!.settings)));
      if (route.peek() === here) navigate(to); // ผู้ใช้ไปหน้าอื่นแล้ว ไม่ดึงกลับ
    } catch { setMsg(t('stErr')); } finally { busyRef.current = false; setBusy(false); }
  }
  const submit = () => {
    const n = name.trim(), tg = parseBaht(target), m = monthly.trim() === '' ? 0 : parseBaht(monthly, { allowZero: true });
    if (!n) { setMsg(t('glBadName')); return; }
    if (tg === null) { setMsg(t('glBadTarget')); return; }
    if (m === null) { setMsg(t('glBadMonthly')); return; }
    const g: SavingsGoal = { id: old?.id ?? newId(), name: n, target: tg, monthly: m, ...(walletId !== s.settings.savingsWalletId ? { walletId } : {}), ...(rate ? { rate } : {}) };
    return store((list) => (old ? list.map((x) => (x.id === old.id ? g : x)) : [...list, g]), back);
  };
  const val = (e: Event) => (e.currentTarget as HTMLInputElement).value;

  return (
    <section class="panel">
      <label class="field">{t('glName')}
        <input type="text" autoComplete="off" maxLength={NAME_MAX} placeholder={t('glNameEg')} value={name} onInput={(e) => setName(val(e))} />
      </label>
      <label class="field">{t('glTargetField')}
        <input type="text" inputMode="decimal" autoComplete="off" value={target} onInput={(e) => setTarget(val(e))} />
      </label>
      <label class="field">{t('glMonthlyField')}
        <input type="text" inputMode="decimal" autoComplete="off" value={monthly} onInput={(e) => setMonthly(val(e))} />
      </label>
      <p class="muted small">{t('glMonthlyHint')}</p>
      {wallets.length > 1 && (
        <label class="field">{t('glWallet')}
          <select value={walletId} onChange={(e) => setWalletId((e.currentTarget as HTMLSelectElement).value)}>
            {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
      )}
      <div class="pf-tabs" role="group" aria-label={t('glMode')}>
        <button type="button" class="qa-tab" aria-pressed={!rate} onClick={() => setRate(0)}>{t('glSafe')}</button>
        <button type="button" class="qa-tab" aria-pressed={!!rate} onClick={() => setRate((r) => r || GROW_RATES[1])}>{t('glGrow')}</button>
      </div>
      {!!rate && (
        <>
          <p class="muted small">{t('glRatePick')}</p>
          <div class="qa-tabs" role="group" aria-label={t('glRatePick')}>
            {GROW_RATES.map((r) => <button key={r} type="button" class="qa-tab" aria-pressed={rate === r} onClick={() => setRate(r)}>{r}%</button>)}
          </div>
        </>
      )}
      {msg && <p class="error" role="alert">{msg}</p>}
      <button type="button" class="btn" disabled={busy} onClick={submit}>{t('glSave')}</button>
      {old && <button type="button" class="btn-quiet" disabled={busy} onClick={() => (sure ? store((list) => list.filter((x) => x.id !== old.id), HOME) : setSure(true))}>{sure ? t('glStopSure') : t('glStop')}</button>}
    </section>
  );
}
