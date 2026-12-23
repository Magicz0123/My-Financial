import { useRef, useState } from 'preact/hooks';
import { formatBaht, parseBaht } from '../core/money';
import { capsOf } from '../core/deductions';
import { bkkDate, firstMonthKey, isDateStr, monthKey, weekStartOf } from '../core/time';
import { weekRows } from '../core/week';
import { getConfig } from '../data/api';
import { saveOverride, saveSetting, state, sync, syncError } from '../data/store';
import { strings, t } from './strings';
import { THEMES, applyTheme, loadTheme, type ThemeId } from './theme';

const THEME_LABEL = { wheat: 'themeWheat', mist: 'themeMist', night: 'themeNight', lavender: 'themeLavender', green: 'themeGreen', animals: 'themeAnimals' } as const;

const bahtText = (v: number) => String(v / 100).replace(/\.(\d)$/, '.$10');

export function Settings() {
  const s = state.value;
  const busyRef = useRef(false);
  const cfg = getConfig();
  const [ceiling, setCeiling] = useState(() => (s ? bahtText(s.settings.weeklyCeiling) : ''));
  const [salary, setSalary] = useState(() => (s ? bahtText(s.settings.expectedSalary) : ''));
  const [start, setStart] = useState(() => s?.settings.startDate ?? '');
  const [weekText, setWeekText] = useState('');
  const [monthText, setMonthText] = useState('');
  const [url, setUrl] = useState(cfg?.apiUrl ?? '');
  const [token, setToken] = useState(cfg?.token ?? '');
  const [caps, setCaps] = useState<Record<string, string>>(() => { const saved = capsOf(s?.settings.deductionCaps); return Object.fromEntries(Object.keys(strings.tx2Types).map((k) => [k, saved[k] !== undefined ? bahtText(saved[k]) : ''])); });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [syncMsg, setSyncMsg] = useState('');
  const [theme, setTheme] = useState<ThemeId>(loadTheme);

  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;

  // รอบปัจจุบัน: สัปดาห์ที่มีวันนี้ (ก่อนวันเริ่มใช้ถือเป็นสัปดาห์แรก), เดือนที่ก้อนเงินเดือนเริ่มนับแล้ว
  const today = [bkkDate(new Date()), s.settings.startDate].sort()[1];
  const wKey = 'W:' + weekStartOf(today);
  const mKeyMonth = [monthKey(today), firstMonthKey(s.settings.startDate)].sort()[1];
  const mKey = 'M:' + mKeyMonth;
  const rows = weekRows(s, today);
  const weekBase = rows[rows.length - 1].base;
  const monthBase = s.overrides[mKey] ?? s.settings.expectedSalary;
  const wOver = s.overrides[wKey];
  const mOver = s.overrides[mKey];

  const note = (k: string, v: string) => setMsg((m) => ({ ...m, [k]: v }));
  async function run(k: string, fn: () => Promise<void>, ok = '') {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); note(k, '');
    try { await fn(); note(k, ok); } catch { note(k, t('stErr')); } finally { busyRef.current = false; setBusy(false); }
  }

  const saveBudget = () => {
    const c = parseBaht(ceiling);
    const sal = parseBaht(salary, { allowZero: true });
    if (c === null) { note('budget', t('errCeiling')); return; }
    if (sal === null) { note('budget', t('errSalary')); return; }
    return run('budget', async () => {
      await saveSetting('weeklyCeiling', c);
      await saveSetting('expectedSalary', sal);
    }, t('stSaved'));
  };

  const saveCaps = () => {
    const out: Record<string, number> = {};
    for (const [k, text] of Object.entries(caps)) {
      if (text.trim() === '') continue; // ว่าง = ไม่ตั้งเพดาน
      const v = parseBaht(text, { allowZero: true });
      if (v === null) { note('caps', t('tx2CapsBad')); return; }
      out[k] = v;
    }
    return run('caps', () => saveSetting('deductionCaps', out), t('stSaved'));
  };

  const saveStart = () => {
    const v = start.trim();
    if (!isDateStr(v)) { note('start', t('errStartDate')); return; }
    return run('start', () => saveSetting('startDate', v), t('stSaved'));
  };

  const applyOverride = (k: string, key: string, text: string, clear: () => void) => {
    const v = parseBaht(text, { allowZero: true });
    if (v === null) { note(k, t('stBadAmount')); return; }
    return run(k, async () => { await saveOverride(key, v); clear(); }, t('stSaved'));
  };
  const clearOverride = (k: string, key: string) => run(k, () => saveOverride(key, null), t('stSaved'));

  const saveConn = () => {
    const u = url.trim(), tk = token.trim();
    if (!/^https:\/\/\S+$/.test(u)) { note('conn', t('errUrl')); return; }
    if (!tk) { note('conn', t('errToken')); return; }
    // เขียนคีย์เดียวกับที่ getConfig อ่าน; ไม่ล้างข้อมูลในเครื่อง
    try {
      localStorage.setItem('fin.apiUrl', u);
      localStorage.setItem('fin.token', tk);
      note('conn', t('stSaved'));
    } catch { note('conn', t('stErr')); }
  };

  const syncNow = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setSyncMsg(t('stSyncing'));
    try {
      await sync();
      setSyncMsg(syncError.value ? t('stSyncFail', syncError.value) : t('stSyncOk'));
    } catch (e) {
      setSyncMsg(t('stSyncFail', e instanceof Error ? e.message : 'network'));
    } finally { busyRef.current = false; setBusy(false); }
  };

  const status = (k: string) => (msg[k] ? <p class="muted small" role="status">{msg[k]}</p> : null);

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('stTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('stClose')}>✕</a>
      </div>

      <section class="qa-panel" aria-labelledby="st-theme">
        <h2 id="st-theme" class="section-title">{t('stTheme')}</h2>
        <p class="muted small">{t('stThemeHint')}</p>
        <div class="theme-opts" role="radiogroup" aria-labelledby="st-theme">
          {THEMES.map((th) => (
            <label class="theme-opt" key={th.id}>
              <input type="radio" name="theme" value={th.id} checked={theme === th.id} onChange={() => { setTheme(th.id); applyTheme(th.id); }} />
              <span class="theme-sw" aria-hidden="true">{(th.swatch ?? [th.bg, th.surface, th.accent]).map((c) => <i key={c} style={{ background: c }} />)}</span>
              <span>{t(THEME_LABEL[th.id])}</span>
            </label>
          ))}
        </div>
      </section>

      <section class="qa-panel" aria-labelledby="st-budget">
        <h2 id="st-budget" class="section-title">{t('stBudget')}</h2>
        <label class="field">{t('weeklyCeiling')}
          <input type="text" inputMode="decimal" autoComplete="off" value={ceiling} onInput={(e) => setCeiling((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="field">{t('expectedSalary')}
          <input type="text" inputMode="decimal" autoComplete="off" value={salary} onInput={(e) => setSalary((e.currentTarget as HTMLInputElement).value)} />
        </label>
        {status('budget')}
        <button type="button" class="btn" disabled={busy} onClick={saveBudget}>{t('stSaveBudget')}</button>
      </section>

      <section class="qa-panel" aria-labelledby="st-caps">
        <h2 id="st-caps" class="section-title">{t('tx2CapsTitle')}</h2>
        <p class="muted small">{t('tx2CapsHint')}</p>
        {Object.entries(strings.tx2Types).map(([k, label]) => (
          <label class="field" key={k}>{label}
            <input type="text" inputMode="decimal" autoComplete="off" aria-label={t('tx2CapAria', label)} value={caps[k] ?? ''} onInput={(e) => { const v = (e.currentTarget as HTMLInputElement).value; setCaps((c) => ({ ...c, [k]: v })); }} />
          </label>
        ))}
        {status('caps')}
        <button type="button" class="btn" disabled={busy} onClick={saveCaps}>{t('tx2CapsSave')}</button>
      </section>

      <section class="qa-panel" aria-labelledby="st-start">
        <h2 id="st-start" class="section-title">{t('stStart')}</h2>
        <label class="field">{t('startDateLabel')}
          <input type="date" value={start} onInput={(e) => setStart((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <p class="muted small">{t('stStartWarn')}</p>
        {status('start')}
        <button type="button" class="btn" disabled={busy} onClick={saveStart}>{t('stSaveStart')}</button>
      </section>

      <section class="qa-panel" aria-labelledby="st-round">
        <h2 id="st-round" class="section-title">{t('stRound')}</h2>
        <p class="muted small">{t('stRoundHint')}</p>

        <p>{t('stWeekBase', formatBaht(weekBase))}</p>
        <p class={wOver !== undefined ? 'amt-over' : 'muted'}>{wOver !== undefined ? `${t('stOverrideOn')} ${formatBaht(wOver)}` : t('stOverrideOff')}</p>
        <label class="field">{t('stWeekOverride')}
          <input type="text" inputMode="decimal" autoComplete="off" value={weekText} onInput={(e) => setWeekText((e.currentTarget as HTMLInputElement).value)} />
        </label>
        {status('week')}
        <button type="button" class="btn" data-testid="apply-week" disabled={busy} onClick={() => applyOverride('week', wKey, weekText, () => setWeekText(''))}>{t('stApply')}</button>
        {wOver !== undefined && <button type="button" class="btn-quiet" data-testid="clear-week" disabled={busy} onClick={() => clearOverride('week', wKey)}>{t('stClear')}</button>}

        <p>{t('stMonthBase', formatBaht(monthBase))} <span class="muted small">({mKeyMonth})</span></p>
        <p class={mOver !== undefined ? 'amt-over' : 'muted'}>{mOver !== undefined ? `${t('stOverrideOn')} ${formatBaht(mOver)}` : t('stOverrideOff')}</p>
        <label class="field">{t('stMonthOverride')}
          <input type="text" inputMode="decimal" autoComplete="off" value={monthText} onInput={(e) => setMonthText((e.currentTarget as HTMLInputElement).value)} />
        </label>
        {status('month')}
        <button type="button" class="btn" data-testid="apply-month" disabled={busy} onClick={() => applyOverride('month', mKey, monthText, () => setMonthText(''))}>{t('stApply')}</button>
        {mOver !== undefined && <button type="button" class="btn-quiet" data-testid="clear-month" disabled={busy} onClick={() => clearOverride('month', mKey)}>{t('stClear')}</button>}
      </section>

      <section class="qa-panel" aria-labelledby="st-conn">
        <h2 id="st-conn" class="section-title">{t('stConnect')}</h2>
        <label class="field">{t('apiUrl')}
          <input type="url" autoComplete="off" value={url} onInput={(e) => setUrl((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="field">{t('token')}
          <input type="password" autoComplete="off" value={token} onInput={(e) => setToken((e.currentTarget as HTMLInputElement).value)} />
        </label>
        {status('conn')}
        <button type="button" class="btn" disabled={busy} onClick={saveConn}>{t('stSaveConn')}</button>
        <button type="button" class="btn-quiet" disabled={busy} onClick={() => void syncNow()}>{t('stSync')}</button>
        {syncMsg && <p class={syncMsg === t('stSyncOk') || syncMsg === t('stSyncing') ? 'muted small' : 'error'} role="status">{syncMsg}</p>}
      </section>

      <p><a class="btn-quiet" href="#/">{t('backHome')}</a></p>
    </main>
  );
}
