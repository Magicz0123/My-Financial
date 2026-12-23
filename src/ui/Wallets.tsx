import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { formatBaht, parseBaht } from '../core/money';
import { bkkDate } from '../core/time';
import type { AppState, Wallet, WalletRole, WalletType } from '../core/types';
import { makeAdjustment, removalBlock, spendableTotal, walletBalance, walletInUse } from '../core/wallets';
import { newId, save, saveSetting, saveTx, state } from '../data/store';
import { Icon, type IconName } from './Icon';
import { navigate, route } from './router';
import { strings, t } from './strings';
import { SubHead, useSubPageScroll } from './SubPage';
import { portfolio, refreshPrices, stockEvents } from '../data/stocks';
import { baht } from './stockFmt';

type Panel = 'reconcile' | 'topup' | 'edit' | 'remove' | null;
const HOME = '#/wallets';
const TYPE_ICON = { cash: 'cash', bank: 'bank', ewallet: 'phone' } as const;
const bahtText = (s: number) => String(s / 100).replace(/\.(\d)$/, '.$10');

/** #/wallets = รายการสั้น แถวละใบ; #/wallets/<id> = ทุกอย่างของใบนั้น; #/wallets/new = เพิ่มใบใหม่ */
export function Wallets() {
  const s = state.value;
  const path = route.value;
  useSubPageScroll(path, HOME);
  const hasStocks = stockEvents.value.some((e) => !e.deleted);
  useEffect(() => { if (hasStocks) void refreshPrices(); }, [hasStocks]);

  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  const id = path.startsWith(HOME + '/') ? decodeURIComponent(path.slice(HOME.length + 1)) : '';
  if (!id) return <List s={s} hasStocks={hasStocks} />;
  const w = id === 'new' ? undefined : s.wallets.find((x) => x.id === id);
  const missing = id !== 'new' && (!w || (w.archived && !walletInUse(s, w.id)));
  return (
    <main class="page">
      <SubHead title={id === 'new' ? t('wlAdd') : w && !missing ? w.name : t('walletsTitle')} back={HOME} backLabel={t('wlBack')} />
      {missing ? <p class="muted">{t('wlNotFound')}</p> : <Detail key={id} s={s} w={w} hasStocks={hasStocks} />}
    </main>
  );
}

/** กระเป๋าลงทุนใบเดียวกับที่ฝาก/ถอนหุ้นใช้ (ใบแรกที่ยังไม่เก็บ): แสดงมูลค่าพอร์ตหุ้นแทนยอดโอน */
const investmentId = (s: AppState) => (s.wallets.find((w) => w.role === 'investment' && !w.archived) ?? s.wallets.find((w) => w.role === 'investment'))?.id;
const isMain = (s: AppState, w: Wallet) => (w.role === 'savings' && s.settings.savingsWalletId === w.id) || (w.role === 'extra' && s.settings.extraWalletId === w.id);

function Balance({ s, w, hasStocks }: { s: AppState; w: Wallet; hasStocks: boolean }) {
  if (hasStocks && w.id === investmentId(s)) {
    const pf = portfolio.value.total;
    return <span>{baht(pf.valueThb)}{pf.incomplete && <> <span class="badge badge-warn">{t('pfIncomplete')}</span></>}</span>;
  }
  const bal = walletBalance(s, w.id);
  return <span class={bal < 0 ? 'amt-over' : ''}>{bal < 0 ? t('walletNegative', formatBaht(bal)) : formatBaht(bal)}</span>;
}

function List({ s, hasStocks }: { s: AppState; hasStocks: boolean }) {
  const wallets = s.wallets.filter((w) => !w.archived);
  // เก็บไว้ที่มีประวัติเท่านั้น; กระเป๋าที่ "ลบ" (เก็บ + ไม่มีอะไรอ้างถึง) ไม่แสดง
  const archived = s.wallets.filter((w) => w.archived && walletInUse(s, w.id));
  const row = (w: Wallet) => (
    <li key={w.id}>
      <a href={`${HOME}/${encodeURIComponent(w.id)}`}>
        <span class="dot" aria-hidden="true"><Icon name={w.role === 'investment' ? 'chart' : TYPE_ICON[w.type] ?? 'wallet'} /></span>
        <span class="list-main"><span>{w.name}</span><small>{strings.wlRoles[w.role]}{isMain(s, w) && ` · ${t('wlMain')}`}</small></span>
        <span class="list-amt"><Balance s={s} w={w} hasStocks={hasStocks} /></span>
        <Icon name="right" />
      </a>
    </li>
  );
  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('walletsTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      <section class="sum" aria-labelledby="wl-sum">
        <p id="wl-sum" class="muted">{t('wlSpendable')}</p>
        <p class="sum-num">{formatBaht(spendableTotal(s))}</p>
      </section>
      {wallets.length === 0 && <p class="muted">{t('walletNoWallets')}</p>}
      <ul class="list">
        {wallets.map(row)}
        <li><a href={`${HOME}/new`}><span class="dot" aria-hidden="true"><Icon name="plus" /></span><span class="list-main">{t('wlAdd')}</span><Icon name="right" /></a></li>
      </ul>
      {archived.length > 0 && (
        <details class="folded">
          <summary>{t('wlArchivedTitle')}</summary>
          <ul class="list">{archived.map(row)}</ul>
        </details>
      )}
    </main>
  );
}

function Detail({ s, w, hasStocks }: { s: AppState; w?: Wallet; hasStocks: boolean }) {
  const busyRef = useRef(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [text, setText] = useState('');
  const [toId, setToId] = useState('');
  const [name, setName] = useState('');
  const [wtype, setWtype] = useState<WalletType>('bank');
  const [role, setRole] = useState<WalletRole>('normal');
  const [bank, setBank] = useState('');
  const [hints, setHints] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const normals = s.wallets.filter((x) => !x.archived && x.role === 'normal');
  const here = route.peek();
  const leave = () => { if (route.peek() === here) navigate(HOME); }; // ผู้ใช้ไปหน้าอื่นแล้ว ไม่ดึงกลับ

  const open = (p: Panel) => {
    setPanel(p); setAck(false); setMsg(''); setError(''); setText(p === 'edit' && w ? bahtText(w.openingBalance) : '');
    setName(w?.name ?? ''); setWtype(w?.type ?? 'bank'); setRole(w?.role ?? 'normal'); setBank(w?.bank ?? ''); setHints(w?.accountHints ?? '');
    setToId(normals[0]?.id ?? '');
  };

  // กันกดซ้ำก่อน await ทุกครั้ง
  async function run(fn: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try { await fn(); } catch { setError(t('walletErr')); } finally { busyRef.current = false; setBusy(false); }
  }

  const reconcile = (w: Wallet) => {
    const actual = parseBaht(text, { allowZero: true });
    if (actual === null) { setMsg(t('walletReconcileBad')); return; }
    setMsg('');
    return run(async () => {
      const tx = makeAdjustment(state.value!, w.id, actual, new Date(), newId);
      if (!tx) { setMsg(t('walletReconcileSame')); return; }
      await saveTx(tx);
      setPanel(null);
    });
  };

  const topup = (w: Wallet) => {
    const amount = parseBaht(text);
    const dest = normals.some((x) => x.id === toId) ? toId : normals[0]?.id;
    if (amount === null || !dest) { setMsg(t('walletBadAmount')); return; }
    setMsg('');
    return run(async () => {
      await saveTx({ id: newId(), createdAt: new Date().toISOString(), date: bkkDate(new Date()), kind: 'topup', amount, walletId: w.id, toWalletId: dest });
      setPanel(null);
    });
  };

  const removeWallet = (w: Wallet) => run(async () => {
    await save('wallets', { ...w, archived: true });
    leave();
  });
  const restoreWallet = (w: Wallet) => run(async () => { await save('wallets', { ...w, archived: false }); });
  // แตะยืนยันครั้งแรกเมื่อยังมีเงินในกระเป๋า → เตือนแล้วต้องแตะซ้ำ
  const confirmRemove = (w: Wallet, bal: number) => {
    if (bal !== 0 && !ack) { setAck(true); return; }
    return removeWallet(w);
  };

  const makeMain = (w: Wallet) => run(async () => {
    await saveSetting(w.role === 'savings' ? 'savingsWalletId' : 'extraWalletId', w.id);
  });

  const saveWallet = (existing?: Wallet) => {
    const n = name.trim();
    const opening = parseBaht(text, { allowZero: true });
    if (!n) { setMsg(t('walletBadName')); return; }
    if (opening === null) { setMsg(t('walletBadOpening')); return; }
    if (existing && isMain(s, existing) && role !== existing.role) { setMsg(t('wlMainLock')); return; }
    setMsg('');
    return run(async () => {
      const row: Wallet = {
        ...(existing ?? { id: newId() }),
        role, name: n, type: wtype, openingBalance: opening,
        bank: bank.trim() || undefined, accountHints: hints.trim() || undefined,
      };
      if (!row.bank) delete row.bank;
      if (!row.accountHints) delete row.accountHints;
      await save('wallets', row);
      if (existing) setPanel(null); else leave();
    });
  };

  const field = (label: string, value: string, onInput: (v: string) => void, numeric = false) => (
    <label class="field">{label}
      <input type="text" inputMode={numeric ? 'decimal' : undefined} autoComplete="off" value={value} onInput={(e) => onInput((e.currentTarget as HTMLInputElement).value)} />
    </label>
  );
  const status = (<>
    {msg && <p class="muted small" role="status">{msg}</p>}
    {error && <p class="error" role="alert">{error}</p>}
  </>);
  const walletForm = (existing?: Wallet) => (
    <section class="panel">
      {field(t('wlName'), name, setName)}
      <label class="field">{t('wlType')}
        <select value={wtype} onChange={(e) => setWtype((e.currentTarget as HTMLSelectElement).value as WalletType)}>
          {(['cash', 'bank', 'ewallet'] as WalletType[]).map((k) => <option key={k} value={k}>{strings.wlTypes[k]}</option>)}
        </select>
      </label>
      <label class="field">{t('walletRole')}
        <select value={role} onChange={(e) => setRole((e.currentTarget as HTMLSelectElement).value as WalletRole)}>
          {(['normal', 'savings', 'extra', 'investment'] as WalletRole[]).map((k) => <option key={k} value={k}>{strings.wlRoles[k]}</option>)}
        </select>
      </label>
      {field(t('walletBank'), bank, setBank)}
      {field(t('walletHints'), hints, setHints)}
      {field(t('wlOpening'), text, setText, true)}
      {status}
      <button type="button" class="btn" disabled={busy} onClick={() => saveWallet(existing)}>{t('walletSave')}</button>
      {existing && <button type="button" class="btn-quiet" onClick={() => setPanel(null)}>{t('walletCancel')}</button>}
    </section>
  );

  if (!w) return walletForm();

  const bal = walletBalance(s, w.id);
  const pf = hasStocks && w.id === investmentId(s);
  const used = walletInUse(s, w.id);
  const block = removalBlock(s, w.id);
  const action = (icon: IconName, label: string, onClick: () => void) => (
    <li><button type="button" disabled={busy} onClick={onClick}><span class="dot" aria-hidden="true"><Icon name={icon} /></span><span class="list-main">{label}</span><Icon name="right" /></button></li>
  );
  const cancel = <button type="button" class="btn-quiet" onClick={() => setPanel(null)}>{t('walletCancel')}</button>;
  const panels: Record<Exclude<Panel, null>, () => ComponentChildren> = {
    reconcile: () => (
      <section class="panel">
        {field(t('walletReconcileActual'), text, setText, true)}
        {status}
        <button type="button" class="btn" disabled={busy} onClick={() => reconcile(w)}>{t('walletReconcileSave')}</button>
        {cancel}
      </section>
    ),
    topup: () => (
      <section class="panel">
        {field(t('walletTopupAmount'), text, setText, true)}
        <label class="field">{t('walletTopupTo')}
          <select value={toId} onChange={(e) => setToId((e.currentTarget as HTMLSelectElement).value)}>
            {normals.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        {status}
        <button type="button" class="btn" disabled={busy} onClick={() => topup(w)}>{t('walletTopupGo')}</button>
        {cancel}
      </section>
    ),
    edit: () => walletForm(w),
    remove: () => block ? (
      <section class="panel">
        <p class="muted small" role="status">{block === 'main' ? t('wlMainLock') : t('wlLastNormal')}</p>
        {cancel}
      </section>
    ) : (
      <section class="panel">
        <p class="small">{used ? t('wlArchiveAsk', w.name) : t('wlDeleteAsk', w.name)}</p>
        {bal !== 0 && <p class="error small" role="status">{t('wlBalanceWarn', formatBaht(bal))}</p>}
        {error && <p class="error" role="alert">{error}</p>}
        <button type="button" class="btn" disabled={busy} onClick={() => confirmRemove(w, bal)}>
          {ack ? t('wlTapAgain') : used ? t('wlConfirmArchive') : t('wlConfirmDelete')}
        </button>
        {cancel}
      </section>
    ),
  };

  return (
    <>
      <section class="panel">
        <div class="sum">
          <p class="muted">{strings.wlRoles[w.role]}{w.bank ? ` · ${w.bank}` : ''}{w.accountHints ? ` ${w.accountHints}` : ''}</p>
          <p class="sum-num"><Balance s={s} w={w} hasStocks={hasStocks} /></p>
          {isMain(s, w) && <p><span class="badge">{t('wlMain')}</span></p>}
        </div>
        {pf && <a class="muted small" href="#/stocks">{t('wlPortfolioValue')}</a>}
        {pf && bal !== 0 && <p class="muted small">{t('wlPortfolioTransfers', formatBaht(bal))}</p>}
      </section>
      {w.archived ? <button type="button" class="btn" disabled={busy} onClick={() => restoreWallet(w)}>{t('wlRestore')}</button>
        : panel ? panels[panel]() : (
          <ul class="list">
            {!pf && action('refresh', t('walletReconcile'), () => open('reconcile'))}
            {w.role === 'extra' && action('up', t('walletTopup'), () => open('topup'))}
            {(w.role === 'savings' || w.role === 'extra') && !isMain(s, w) && action('flag', t('wlMakeMain'), () => void makeMain(w))}
            {action('gear', t('walletEdit'), () => open('edit'))}
            {action('inbox', used ? t('wlArchive') : t('wlDelete'), () => open('remove'))}
          </ul>
        )}
      {!panel && status}
    </>
  );
}
