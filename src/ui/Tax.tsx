import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  calcTax, COUNT_KEYS, daysUntil, defaultTaxYear, EXPENSE_RATES, filingDeadline, INCOME_KEYS, RETIREMENT_CAP, RULE_YEAR, taxInputsOf,
  type Allowances, type CountKey, type IncomeEntry, type IncomeKey, type MoneyKey, type TaxInput, type TaxResult,
} from '../core/incomeTax';
import { formatBaht, parseBaht } from '../core/money';
import { bkkDate } from '../core/time';
import type { AppState, Satang } from '../core/types';
import { sameAmount, taxData } from '../data/taxAuto';
import { saveSetting, state } from '../data/store';
import { AnimalScene } from './AnimalScene';
import { downloadBlob } from './export';
import { flash } from './flash';
import { Icon, type IconName } from './Icon';
import { navigate, route } from './router';
import { taxMood } from './sceneMood';
import { thaiShort } from './stockFmt';
import { strings, t } from './strings';
import { Kv, MenuRow, SubHead, useSubPageScroll } from './SubPage';

const HOME = '#/tax', INCOME = '#/tax/income', ALLOW = '#/tax/allow';
const FREE = 150000 * 100;
const SIMS = ['esg', 'rmf', 'pension', 'life'] as const;
const SIM_STEP = 1000 * 100;
const GROUPS = {
  family: { icon: 'users', counts: ['spouse', 'kids', 'kids2', 'parents', 'disabled'], money: ['birth'] },
  insure: { icon: 'shield', counts: [], money: ['social', 'life', 'health', 'phealth', 'pension'] },
  fund: { icon: 'chart', counts: [], money: ['esg', 'rmf', 'pvd', 'nsf'] },
  give: { icon: 'heart', counts: [], money: ['home', 'don2', 'don1'] },
} as const satisfies Record<string, { icon: IconName; counts: readonly CountKey[]; money: readonly MoneyKey[] }>;
type Group = keyof typeof GROUPS;

/** ปีที่เปิดดู: null = ตามช่วงเวลา (ม.ค.–มี.ค. เปิดปีก่อน) */
const picked = signal<number | null>(null);
const be = (year: number) => year + 543;
const bahtText = (v: number) => String(v / 100).replace(/\.(\d)$/, '.$10');
const textOf = (v: Satang | undefined) => (v ? bahtText(v) : '');
/** สองตำแหน่งเสมอ: ภาษีต้องเห็นถึงสตางค์ */
const full = (v: Satang) => { const a = formatBaht(Math.floor(Math.abs(v) / 100) * 100); return `${v < 0 ? '−' : ''}${a}.${String(Math.abs(v) % 100).padStart(2, '0')}`; };
const minus = (v: Satang) => `−${full(v)}`;
const val = (e: Event) => (e.currentTarget as HTMLInputElement).value;
/** ว่าง = ไม่มี, ไม่ใช่ตัวเลข = null */
const amountOf = (s: string): Satang | null => (s.trim() === '' ? 0 : parseBaht(s, { allowZero: true }));

/** #/tax และหน้าย่อย: income[/k1–k8|half], allow[/กลุ่ม], sim, how */
export function Tax() {
  const s = state.value;
  const path = route.value;
  useSubPageScroll(path, HOME);
  useEffect(() => () => { picked.value = null; }, []); // ออกจากหน้าภาษีแล้วกลับไปปีตามช่วงเวลา
  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  const today = bkkDate(new Date());
  const year = picked.value ?? defaultTaxYear(today);
  const [page, arg] = path.slice(HOME.length + 1).split('/');
  const sub = (title: string, back: string, body: ComponentChildren) => <main class="page"><SubHead title={title} back={back} backLabel={t('txgBack')} />{body}</main>;
  if (page === 'income' && arg === 'half') return sub(t('txgHalf'), INCOME, <Half key={year} s={s} year={year} />);
  if (page === 'income' && INCOME_KEYS.includes(arg as IncomeKey)) return sub(strings.txgInc[arg as IncomeKey][1], INCOME, <OneIncome key={`${year}${arg}`} s={s} year={year} k={arg as IncomeKey} />);
  if (page === 'income') return sub(t('txgIncome'), HOME, <IncomeList s={s} year={year} />);
  if (page === 'allow' && arg && arg in GROUPS) return sub(strings.txgGroups[arg as Group], ALLOW, <AllowGroup key={`${year}${arg}`} s={s} year={year} g={arg as Group} />);
  if (page === 'allow') return sub(t('txgAllow'), HOME, <AllowList s={s} year={year} />);
  if (page === 'sim') return sub(t('txgSim'), HOME, <Simulate key={year} s={s} year={year} />);
  if (page === 'how') return sub(t('txgHow'), HOME, <How r={calcTax(taxData(s, year).now, year)} />);
  return <Overview s={s} year={year} today={today} />;
}

/** บันทึกคำตอบของปีหนึ่ง โดยคงปีอื่นและช่องอื่นไว้ */
function useSave(year: number) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const busyRef = useRef(false);
  const here = route.peek();
  const save = async (change: (x: TaxInput) => TaxInput, to?: string) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setMsg('');
    try {
      const all = taxInputsOf(state.value!.settings.taxInputs);
      await saveSetting('taxInputs', { ...all, [year]: change(all[year] ?? { inc: {}, d: {} }) });
      if (to && route.peek() === here) navigate(to); // ผู้ใช้ไปหน้าอื่นแล้ว ไม่ดึงกลับ
    } catch { setMsg(t('stErr')); } finally { busyRef.current = false; setBusy(false); }
  };
  return { busy, msg, setMsg, save };
}
const ErrorLine = ({ msg }: { msg: string }) => (msg ? <p class="error" role="alert">{msg}</p> : null);
const dueText = (r: TaxResult) => t(r.due < 0 ? 'txgRefund' : r.due > 0 ? 'txgOwe' : 'txgEven');

function Overview({ s, year, today }: { s: AppState; year: number; today: string }) {
  const { now, saved } = taxData(s, year);
  const r = calcTax(now, year), { busy, msg, save } = useSave(year);
  const thisYear = Number(today.slice(0, 4)), other = year === thisYear ? thisYear - 1 : thisYear;
  const kinds = INCOME_KEYS.filter((k) => now.inc[k]?.amt).length;
  const buyBy = `${year}-12-31`, fileBy = filingDeadline(year), season = daysUntil(`${year + 1}-01-01`, today) >= 0 && today <= fileBy;
  const card = (date: string, text: string) => { const n = daysUntil(today, date); return <div class={n >= 0 && n <= 30 ? 'soon' : ''}><b>{n < 0 ? t('txgPassed') : n === 0 ? t('txgToday') : t('txgDays', n)}</b>{text}</div>; };
  const calendar = () => { try { downloadBlob(`tax-${year}.ics`, new Blob([taxIcs(year)], { type: 'text/calendar;charset=utf-8' })); } catch { flash(t('txgCalErr')); } };
  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('txgTitle', be(year))}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      <section class="sum" aria-labelledby="tx-due-l">
        <p id="tx-due-l" class="muted">{kinds ? dueText(r) : t('txgStart')}</p>
        <p class={`sum-num ${r.due > 0 ? 't-over' : r.due < 0 ? 'good' : ''}`} data-testid="tx-due">{full(Math.abs(r.due))}</p>
        <p class="sum-note">{t('txgSum', full(r.tax), full(r.wht))}</p>
      </section>
      <AnimalScene short animal="squirrel" mood={taxMood(r, kinds > 0)} />
      <div class="due-card">{card(buyBy, t('txgBuyBy', thaiShort(buyBy)))}{card(fileBy, t('txgFileBy', thaiShort(fileBy)))}</div>
      {season && !saved.filed && kinds > 0 && <button type="button" class="btn tax-filed" disabled={busy} onClick={() => save((x) => ({ ...x, filed: true }))}>{t('txgFiled', be(year))}</button>}
      {saved.filed && <p class="good small st-saved" role="status">{t('txgFiledDone')}</p>}
      <ErrorLine msg={msg} />
      <ul class="list">
        <MenuRow href={INCOME} icon="wallet" title={t('txgIncome')} value={kinds ? t('txgIncomeSum', kinds, formatBaht(r.gross)) : t('txgNone')} />
        <MenuRow href={ALLOW} icon="acorn" title={t('txgAllow')} value={t('txgAllowSum', formatBaht(r.allow + r.donations))} />
        <MenuRow href="#/tax/sim" icon="gear" title={t('txgSim')} value={t('txgSimHint')} />
        <MenuRow href="#/tax/how" icon="bars" title={t('txgHow')} value={t('txgHowHint', [...r.steps].reverse().find((x) => x.part > 0)?.rate ?? 0)} />
        <MenuRow href="#/stocks/tax" icon="chart" title={t('txgStocks')} value={t('txgStocksHint')} />
        <li><button type="button" onClick={calendar}><span class="dot" aria-hidden="true"><Icon name="cal" /></span><span class="list-main"><span>{t('txgCal')}</span><small>{t('txgCalHint')}</small></span><Icon name="right" /></button></li>
      </ul>
      <p class="tax-years"><button type="button" class="btn-quiet" onClick={() => { picked.value = other; }}>{t('txgYear', be(other))}</button></p>
      {year !== RULE_YEAR && <p class="muted small">{t('txgOtherYear', be(RULE_YEAR))}</p>}
      <p class="muted small">{t('txgDisclaimer')}</p>
    </main>
  );
}

function IncomeList({ s, year }: { s: AppState; year: number }) {
  const { now, isAuto } = taxData(s, year), r = calcTax(now, year);
  const line = (k: IncomeKey) => {
    const e = now.inc[k], no = strings.txgInc[k][0];
    if (!e?.amt) return `${no} · ${t('txgNone')}`;
    return [no, `${formatBaht(e.amt)}${e.wht ? ` ${t('txgHeld', formatBaht(e.wht))}` : ''}`, k === 'k4' && !e.include ? t('txgNotIncluded') : '', isAuto(k) ? t('txgFromRecords') : ''].filter(Boolean).join(' · ');
  };
  return (
    <>
      <section class="panel"><div class="sum"><p class="muted">{t('txgGross')}</p><p class="sum-num">{formatBaht(r.gross)}</p></div></section>
      <ul class="list plain">
        {INCOME_KEYS.map((k) => <li key={k}><a href={`${INCOME}/${k}`}><span class="list-main"><span>{strings.txgInc[k][1]}</span><small>{line(k)}</small></span><Icon name="right" /></a></li>)}
        <li><a href={`${INCOME}/half`}><span class="list-main"><span>{t('txgHalf')}</span><small>{now.d.half ? formatBaht(now.d.half) : t('txgHalfHint')}</small></span><Icon name="right" /></a></li>
      </ul>
    </>
  );
}

function Field({ label, value, onInput }: { label: string; value: string; onInput: (v: string) => void }) {
  return <label class="field">{label}<input type="text" inputMode="decimal" autoComplete="off" placeholder="0" value={value} onInput={(e) => onInput(val(e))} /></label>;
}

function OneIncome({ s, year, k }: { s: AppState; year: number; k: IncomeKey }) {
  const { now, auto } = taxData(s, year), e = now.inc[k] ?? {}, rec = auto.inc[k], rates = EXPENSE_RATES[k];
  const [amt, setAmt] = useState(textOf(e.amt));
  const [wht, setWht] = useState(textOf(e.wht));
  const [sub, setSub] = useState(e.sub);
  const [own, setOwn] = useState(e.actual !== undefined);
  const [actual, setActual] = useState(textOf(e.actual));
  const [include, setInclude] = useState(!!e.include);
  const { busy, msg, setMsg, save } = useSave(year);
  const edit = (set: (v: string) => void) => (v: string) => { setMsg(''); set(v); };
  const entry = (): IncomeEntry => ({
    amt: amountOf(amt) ?? 0, ...(amountOf(wht) ? { wht: amountOf(wht)! } : {}), ...(k === 'k4' && include ? { include: true } : {}),
    ...(rates && own ? { actual: amountOf(actual) ?? 0 } : rates && sub ? { sub } : {}),
  });
  const r = calcTax({ ...now, inc: { ...now.inc, [k]: entry() } }, year), joint = k === 'k1' || k === 'k2';
  const submit = () => {
    if ([amt, wht, ...(own ? [actual] : [])].some((x) => amountOf(x) === null)) { setMsg(t('txgBad')); return; }
    return save((x) => ({ ...x, inc: { ...x.inc, [k]: entry() } }), INCOME);
  };
  const pick = (on: boolean, label: string, note: string, onClick: () => void) => <button key={label} type="button" aria-pressed={on} onClick={onClick}><span>{label}</span>{note && <span>{note}</span>}</button>;
  return (
    <>
      <section class="panel">
        <p class="muted">{t('txgSection', strings.txgInc[k][0])}</p>
        <Field label={t('txgAmt')} value={amt} onInput={edit(setAmt)} />
        {k === 'k1' && <p class="muted small">{t('txgGrossHint')}</p>}
        {rec?.amt && !sameAmount(rec.amt, amountOf(amt) ?? undefined) && <button type="button" class="btn-quiet" onClick={() => { setMsg(''); setAmt(textOf(rec.amt)); if (rec.wht) setWht(textOf(rec.wht)); }}>{t('txgUseRecords', formatBaht(rec.amt))}</button>}
        <Field label={t('txgWht')} value={wht} onInput={edit(setWht)} />
        <p class="muted small">{t('txgWhtHint')}</p>
      </section>
      {k === 'k4' && (
        <section class="panel">
          <p>{t('txgK4')}</p>
          <div class="pick">{pick(!include, t('txgK4Out'), '', () => setInclude(false))}{pick(include, t('txgK4In'), '', () => setInclude(true))}</div>
          <p class="muted small">{t('txgK4Note')}</p>
        </section>
      )}
      {rates && (
        <section class="panel">
          <p>{t('txgExpHow')}</p>
          <div class="pick">
            {Object.entries(rates).map(([id, rate], i) => pick(!own && (sub ? sub === id : i === 0), strings.txgSubs[k as 'k5'][id as 'house'], `${rate}%`, () => { setOwn(false); setSub(id); }))}
            {pick(own, t('txgActual'), '', () => setOwn(true))}
          </div>
          {own && <Field label={t('txgActualAmt')} value={actual} onInput={edit(setActual)} />}
        </section>
      )}
      <section class="panel">
        {k !== 'k4' && <div data-testid="tx-exp"><Kv k={t(joint ? 'txgExpJoint' : 'txgExp')}>{formatBaht(r.exp[joint ? 'k12' : k] ?? 0)}</Kv></div>}
        <Kv k={dueText(r)} total>{full(Math.abs(r.due))}</Kv>
      </section>
      <ErrorLine msg={msg} />
      <button type="button" class="btn" disabled={busy} onClick={submit}>{t('qaSave')}</button>
    </>
  );
}

function Half({ s, year }: { s: AppState; year: number }) {
  const [text, setText] = useState(textOf(taxData(s, year).now.d.half));
  const { busy, msg, setMsg, save } = useSave(year);
  const submit = () => {
    const v = amountOf(text);
    if (v === null) { setMsg(t('txgBad')); return; }
    return save((x) => ({ ...x, d: { ...x.d, half: v } }), INCOME);
  };
  return (
    <section class="panel">
      <Field label={t('txgHalfField')} value={text} onInput={(v) => { setMsg(''); setText(v); }} />
      <p class="muted small">{t('txgHalfNote')}</p>
      <ErrorLine msg={msg} />
      <button type="button" class="btn" disabled={busy} onClick={submit}>{t('qaSave')}</button>
    </section>
  );
}

function AllowList({ s, year }: { s: AppState; year: number }) {
  const r = calcTax(taxData(s, year).now, year), spent = RETIREMENT_CAP - r.room;
  const sum = (g: Group) => [...GROUPS[g].counts, ...GROUPS[g].money].reduce((a, k) => a + (r.used[k] ?? 0), 0);
  return (
    <>
      <section class="panel"><div class="sum"><p class="muted">{t('txgCanUse')}</p><p class="sum-num">{formatBaht(r.allow + r.donations)}</p><p class="muted small">{t('txgSelf')}</p></div></section>
      <ul class="list">{(Object.keys(GROUPS) as Group[]).map((g) => <MenuRow key={g} href={`${ALLOW}/${g}`} icon={GROUPS[g].icon} title={strings.txgGroups[g]} value={sum(g) ? formatBaht(sum(g)) : t('txgEmpty')} />)}</ul>
      <section class="panel tax-retire">
        <Kv k={t('txgRetire')}>{t('glOf', formatBaht(spent), formatBaht(RETIREMENT_CAP))}</Kv>
        <span class="bar" aria-hidden="true"><i style={{ width: `${(spent / RETIREMENT_CAP) * 100}%` }} /></span>
        <p class="muted small">{t('txgRetireNote')}</p>
      </section>
    </>
  );
}

function AllowGroup({ s, year, g }: { s: AppState; year: number; g: Group }) {
  const { now, auto } = taxData(s, year), { counts, money } = GROUPS[g] as { counts: readonly CountKey[]; money: readonly MoneyKey[] };
  const [num, setNum] = useState<Partial<Record<CountKey, number>>>(() => Object.fromEntries(counts.map((k) => [k, now.d[k] ?? 0])));
  const [text, setText] = useState<Partial<Record<MoneyKey, string>>>(() => Object.fromEntries(money.map((k) => [k, textOf(now.d[k])])));
  const { busy, msg, setMsg, save } = useSave(year);
  const draft: Allowances = { ...now.d, ...num, ...Object.fromEntries(money.map((k) => [k, amountOf(text[k] ?? '') ?? 0])) };
  const r = calcTax({ ...now, d: draft }, year);
  const note = (k: MoneyKey) => {
    const want = (draft[k] ?? 0) * (k === 'don2' ? 2 : 1), used = r.used[k] ?? 0, rule = strings.txgRule[k];
    if (!want) return <p class="muted small">{rule}</p>;
    return used < want ? <p class="small t-near">{t('txgCut', formatBaht(used), formatBaht(want - used), rule)}</p> : <p class="muted small">{t('txgFull', formatBaht(used), rule)}{auto.d[k] && sameAmount(auto.d[k], draft[k]) ? ` · ${t('txgFromRecords')}` : ''}</p>;
  };
  const submit = () => {
    if (money.some((k) => amountOf(text[k] ?? '') === null)) { setMsg(t('txgBad')); return; }
    return save((x) => {
      const d = { ...x.d };
      for (const k of counts) if (num[k]) d[k] = num[k]; else delete d[k];
      // ช่องที่ยังเท่ากับยอดที่จดไว้ไม่ต้องเก็บ: ให้ตามรายการที่จดเพิ่มต่อไป
      for (const k of money) if (sameAmount(draft[k], auto.d[k])) delete d[k]; else d[k] = draft[k];
      return { ...x, d };
    }, ALLOW);
  };
  const bump = (k: CountKey, by: number) => setNum((o) => ({ ...o, [k]: Math.max(0, Math.min(COUNT_KEYS[k], (o[k] ?? 0) + by)) }));
  return (
    <>
      {counts.length > 0 && (
        <section class="panel bg-shares">
          {counts.map((k) => (
            <div class="count" key={k}>
              <span>{strings.txgCount[k][0]}<small>{strings.txgCount[k][1]}</small></span>
              <span class="step"><button type="button" aria-label={t('txgLess', strings.txgCount[k][0])} onClick={() => bump(k, -1)}>−</button><b>{num[k] ?? 0}</b><button type="button" aria-label={t('txgMore', strings.txgCount[k][0])} onClick={() => bump(k, 1)}>+</button></span>
            </div>
          ))}
        </section>
      )}
      <section class="panel">
        {money.map((k) => <div key={k}><Field label={t('txgBahtOf', strings.txgMoney[k])} value={text[k] ?? ''} onInput={(v) => { setMsg(''); setText((o) => ({ ...o, [k]: v })); }} />{note(k)}</div>)}
      </section>
      <ErrorLine msg={msg} />
      <button type="button" class="btn" disabled={busy} onClick={submit}>{t('qaSave')}</button>
    </>
  );
}

function Simulate({ s, year }: { s: AppState; year: number }) {
  const { now } = taxData(s, year), base = calcTax(now, year);
  const [add, setAdd] = useState<Partial<Record<MoneyKey, Satang>>>({});
  const { busy, msg, save } = useSave(year);
  if (!base.gross) return <section class="panel"><p>{t('txgSimEmpty')}</p><a class="btn" href={INCOME}>{t('txgIncome')}</a></section>;
  const having = (k: MoneyKey) => now.d[k] ?? 0;
  const withAdd = (x: typeof add): Allowances => ({ ...now.d, ...Object.fromEntries(SIMS.map((k) => [k, having(k) + (x[k] ?? 0)])) });
  /** ซื้อเพิ่มได้อีกเท่าไรก่อนชนเพดาน เมื่อดูร่วมกับตัวเลื่อนอื่น */
  const roomOf = (k: MoneyKey, x: typeof add) => Math.max(0, calcTax({ ...now, d: { ...withAdd(x), [k]: 1e13 } }, year).used[k] - having(k));
  const r = calcTax({ ...now, d: withAdd(add) }, year), pay = SIMS.reduce((a, k) => a + (add[k] ?? 0), 0), less = base.tax - r.tax;
  const spare = r.m2 ? 0 : Math.min(pay, FREE - r.net);
  return (
    <>
      <section class="panel">
        <div class="sum"><p class="muted">{t('txgSaved')}</p><p class="sum-num good" data-testid="tx-saved">{full(less)}</p><p class="muted small">{pay ? t('txgSavedFrom', formatBaht(pay), ((less / pay) * 100).toFixed(1)) : t('txgSlide')}</p></div>
        <Kv k={t('txgBefore', dueText(base))}>{full(Math.abs(base.due))}</Kv>
        <Kv k={t('txgAfter', dueText(r))} total>{full(Math.abs(r.due))}</Kv>
        {spare > 0 && <p class="small t-near">{t('txgSpare', formatBaht(spare))}</p>}
      </section>
      <section class="panel">
        {SIMS.map((k) => {
          const room = roomOf(k, add), max = Math.floor(room / SIM_STEP) * 1000;
          return (
            <div class="slide" key={k}>
              <label><span>{strings.txgMoney[k]}</span><input type="range" min="0" max={max} step="1000" value={(add[k] ?? 0) / 100} disabled={max === 0} aria-label={strings.txgMoney[k]} aria-valuetext={formatBaht(add[k] ?? 0)} onInput={(e) => { const v = Number(val(e)) * 100; setAdd((o) => ({ ...o, [k]: Math.min(v, roomOf(k, o)) })); }} /></label>
              <b aria-hidden="true">{formatBaht(add[k] ?? 0)}</b>
              <p class="muted small">{t('txgRoom', formatBaht(room))}</p>
            </div>
          );
        })}
      </section>
      <ErrorLine msg={msg} />
      <button type="button" class="btn" disabled={busy || pay === 0} onClick={() => save((x) => ({ ...x, d: { ...x.d, ...Object.fromEntries(SIMS.filter((k) => add[k]).map((k) => [k, having(k) + add[k]!])) } }), ALLOW)}>{t('txgApply')}</button>
      <p class="muted small">{t('txgSimNote')}</p>
    </>
  );
}

function How({ r }: { r: TaxResult }) {
  const max = Math.max(1, ...r.steps.map((x) => x.part)), n = (v: number) => v.toLocaleString('en-US');
  return (
    <>
      <section class="panel">
        <Kv k={t('txgGross')}>{full(r.gross)}</Kv>
        <Kv k={t('txgLessExp')}>{minus(r.expense)}</Kv>
        <Kv k={t('txgLessAllow')}>{minus(r.allow)}</Kv>
        {r.donations > 0 && <Kv k={t('txgLessDon')}>{minus(r.donations)}</Kv>}
        <Kv k={t('txgNet')} total>{full(r.net)}</Kv>
      </section>
      <section class="panel">
        <h2 class="section-title">{t('txgSteps')}</h2>
        {r.steps.filter((x) => x.part > 0 || x.to <= 1000000).map((x) => (
          <div class={`tax-step ${x.part ? '' : 'off'}`} key={x.rate}>
            <b>{x.rate}%</b><span class="bar" aria-hidden="true"><i style={{ width: `${(x.part / max) * 100}%` }} /></span><span class="num">{full(x.tax)}</span>
            <small>{x.part ? t('txgStepIn', formatBaht(x.part), n(x.from), x.to === Infinity ? '' : n(x.to)) : t('txgStepOut', n(x.from), n(x.to))}</small>
          </div>
        ))}
        <Kv k={t('txgM1')} total>{full(r.m1)}</Kv>
      </section>
      <section class="panel">
        <h2 class="section-title">{t('txgM2')}</h2>
        <p class="muted small">{r.raw2 === 0 ? t('txgM2None') : r.m2 === 0 ? t('txgM2Small', full(r.raw2)) : t('txgM2Used', full(r.m2))}</p>
        <Kv k={t('txgTax')} total>{full(r.tax)}</Kv>
        <Kv k={t('txgPaid')}>{minus(r.wht)}</Kv>
        <Kv k={dueText(r)} total>{full(Math.abs(r.due))}</Kv>
        {r.due >= 3000 * 100 && <p class="muted small">{t('txgInstal')}</p>}
      </section>
    </>
  );
}

/** นัดในปฏิทิน: วันสุดท้ายของการยื่นแบบ เตือนล่วงหน้า 14 และ 3 วัน */
export function taxIcs(year: number): string {
  const end = year + 1, bytes = (x: string) => new TextEncoder().encode(x).length;
  // บรรทัดในไฟล์ปฏิทินยาวได้ไม่เกิน 75 ไบต์ ที่เกินต้องพับแล้วขึ้นต้นด้วยช่องว่าง
  const fold = (line: string) => { const out = ['']; for (const ch of line) { const i = out.length - 1; if (bytes(out[i] + ch) > 74) out.push(' ' + ch); else out[i] += ch; } return out; };
  const alarm = (days: number) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${t('txgIcs', be(year))}`, `TRIGGER:-P${days}D`, 'END:VALARM'];
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//My Financial//TH', 'BEGIN:VEVENT', `UID:tax-${year}@my-financial`, `DTSTAMP:${year}0101T000000Z`,
    `DTSTART;VALUE=DATE:${end}0331`, `DTEND;VALUE=DATE:${end}0401`, `SUMMARY:${t('txgIcs', be(year))}`, ...alarm(14), ...alarm(3), 'END:VEVENT', 'END:VCALENDAR', ''].flatMap(fold).join('\r\n');
}
