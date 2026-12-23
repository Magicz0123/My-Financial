import { useRef, useState } from 'preact/hooks';
import { goalOf, goalStatus } from '../core/goal';
import { formatBaht, parseBaht, pct } from '../core/money';
import type { AppState } from '../core/types';
import { saveSetting, state } from '../data/store';
import { AnimalScene } from './AnimalScene';
import { navigate, route } from './router';
import { tortoiseMood } from './sceneMood';
import { strings, t } from './strings';
import { Kv, MenuRow, SubHead, useSubPageScroll } from './SubPage';
import { theme } from './theme';

const HOME = '#/goal';
const EDIT = '#/goal/edit';
const NAME_MAX = 40;
const bahtText = (v: number) => String(v / 100).replace(/\.(\d)$/, '.$10');
const monthText = (key: string) => { const [y, m] = key.split('-').map(Number); return `${strings.monthShort[m - 1]} ${y + 543}`; };

/** เป้าหมายเงินเก็บ: นับจากยอดจริงของกระเป๋าเงินเก็บหลัก ไม่มียอดแยกของตัวเอง */
export function Goal() {
  const s = state.value;
  const path = route.value;
  useSubPageScroll(path, HOME);
  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  if (path === EDIT) {
    return (
      <main class="page">
        <SubHead title={t(goalOf(s.settings.savingsGoal) ? 'glEditTitle' : 'glSet')} back={HOME} backLabel={t('glBack')} />
        <Editor s={s} />
      </main>
    );
  }
  return <Overview s={s} />;
}

function Overview({ s }: { s: AppState }) {
  const g = goalStatus(s, new Date());
  const { goal } = g;
  const wallet = s.wallets.find((w) => w.id === s.settings.savingsWalletId);
  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{goal ? goal.name : t('glTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      <section class="sum" aria-labelledby="gl-saved-l">
        <p id="gl-saved-l" class="muted">{t('glSaved')}</p>
        <p class="sum-num" data-testid="gl-saved">{formatBaht(g.saved)}</p>
        <p class="sum-note">{!goal ? t('glNone') : g.reached ? t('glReached') : g.eta ? t('glEta', g.percent, monthText(g.eta)) : t('glPercent', g.percent)}</p>
      </section>
      {theme.value === 'animals' ? <AnimalScene animal="tortoise" mood={tortoiseMood(g)} />
        : goal && <div class="goal-bar" aria-hidden="true" style={{ '--p': String(g.percent / 100) }}><i /></div>}

      {goal ? (
        <section class="panel" data-testid="gl-plan">
          <Kv k={t('glTarget')}>{formatBaht(goal.target)}</Kv>
          {!g.reached && <Kv k={t('glLeft')}>{formatBaht(g.left)}</Kv>}
          {!g.reached && goal.monthly > 0 && <Kv k={t('glMonthly')}>{formatBaht(goal.monthly)}</Kv>}
          {!g.reached && <Kv k={t('glTime')}>{g.months !== null ? t('glMonths', g.months) : goal.monthly > 0 ? t('glTooFar') : t('glNoMonthly')}</Kv>}
          {!g.reached && wallet && <a class="btn" href={`#/add?to=${encodeURIComponent(wallet.id)}`}>{t('glTopup')}</a>}
        </section>
      ) : (
        <section class="panel">
          <p>{t('glIntro')}</p>
          <a class="btn" href={EDIT}>{t('glSet')}</a>
        </section>
      )}
      {(goal || g.waiting > 0) && (
        <ul class="list">
          {g.waiting > 0 && <MenuRow href="#/pending" icon="inbox" title={t('glWaiting')} value={formatBaht(g.waiting)} />}
          {goal && <MenuRow href={EDIT} icon="gear" title={t('glEditTitle')} value={t('glEditHint')} />}
        </ul>
      )}
      {wallet && <p class="muted small">{t('glSource', wallet.name)}</p>}
    </main>
  );
}

function Editor({ s }: { s: AppState }) {
  const [old] = useState(() => goalOf(s.settings.savingsGoal));
  const [name, setName] = useState(old?.name ?? '');
  const [target, setTarget] = useState(old ? bahtText(old.target) : '');
  // ยังไม่เคยตั้ง: เสนอ 15% ของเงินเดือน เท่ากับที่แอพกันไว้เป็นเงินเก็บอยู่แล้ว
  const [monthly, setMonthly] = useState(() => bahtText(old ? old.monthly : pct(s.settings.expectedSalary, 15)));
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const busyRef = useRef(false);

  async function store(value: unknown) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setMsg('');
    try {
      await saveSetting('savingsGoal', value);
      if (route.peek() === EDIT) navigate(HOME); // ผู้ใช้ไปหน้าอื่นแล้ว ไม่ดึงกลับ
    } catch { setMsg(t('stErr')); } finally { busyRef.current = false; setBusy(false); }
  }
  const submit = () => {
    const n = name.trim(), tg = parseBaht(target), m = parseBaht(monthly, { allowZero: true });
    if (!n) { setMsg(t('glBadName')); return; }
    if (tg === null) { setMsg(t('glBadTarget')); return; }
    if (m === null) { setMsg(t('glBadMonthly')); return; }
    return store({ name: n, target: tg, monthly: m });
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
      {msg && <p class="error" role="alert">{msg}</p>}
      <button type="button" class="btn" disabled={busy} onClick={submit}>{t('glSave')}</button>
      {old && <button type="button" class="btn-quiet" disabled={busy} onClick={() => (sure ? store(null) : setSure(true))}>{sure ? t('glStopSure') : t('glStop')}</button>}
    </section>
  );
}
