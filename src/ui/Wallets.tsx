import { useEffect, useRef, useState } from 'preact/hooks';
import { formatBaht, parseBaht } from '../core/money';
import { bkkDate } from '../core/time';
import type { Wallet, WalletRole, WalletType } from '../core/types';
import { makeAdjustment, removalBlock, spendableTotal, walletBalance, walletInUse } from '../core/wallets';
import { newId, save, saveSetting, saveTx, state } from '../data/store';
import { strings, t } from './strings';
import { portfolio, refreshPrices, stockEvents } from '../data/stocks';
import { baht } from './stockFmt';

type Panel = { kind: 'reconcile' | 'topup' | 'edit' | 'remove'; id: string } | { kind: 'add' } | null;
const bahtText = (s: number) => String(s / 100).replace(/\.(\d)$/, '.$10');

export function Wallets() {
  const s = state.value;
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
  const hasStocks = stockEvents.value.some((e) => !e.deleted);
  useEffect(() => { if (hasStocks) void refreshPrices(); }, [hasStocks]);

  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  const wallets = s.wallets.filter((w) => !w.archived);
  const normals = wallets.filter((w) => w.role === 'normal');
  const spendable = spendableTotal(s);
  // กระเป๋าลงทุนใบเดียวกับที่ฝาก/ถอนหุ้นใช้ (ใบแรกที่ยังไม่เก็บ): แสดงมูลค่าพอร์ตหุ้นแทนยอดโอน
  const invId = (s.wallets.find((w) => w.role === 'investment' && !w.archived) ?? s.wallets.find((w) => w.role === 'investment'))?.id;
  // เก็บไว้ที่มีประวัติเท่านั้น; กระเป๋าที่ "ลบ" (เก็บ + ไม่มีอะไรอ้างถึง) ไม่แสดง
  const archivedList = s.wallets.filter((w) => w.archived && walletInUse(s, w.id));

  const open = (p: Panel, init: { text?: string; w?: Wallet } = {}) => {
    setPanel(p); setAck(false); setMsg(''); setError(''); setText(init.text ?? '');
    setName(init.w?.name ?? ''); setWtype(init.w?.type ?? 'bank'); setRole(init.w?.role ?? 'normal'); setBank(init.w?.bank ?? ''); setHints(init.w?.accountHints ?? '');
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
    setPanel(null);
  });
  const restoreWallet = (w: Wallet) => run(async () => { await save('wallets', { ...w, archived: false }); });
  // แตะยืนยันครั้งแรกเมื่อยังมีเงินในกระเป๋า → เตือนแล้วต้องแตะซ้ำ
  const confirmRemove = (w: Wallet, bal: number) => {
    if (bal !== 0 && !ack) { setAck(true); return; }
    return removeWallet(w);
  };

  const isMain = (w: Wallet) => (w.role === 'savings' && s.settings.savingsWalletId === w.id) || (w.role === 'extra' && s.settings.extraWalletId === w.id);
  const makeMain = (w: Wallet) => run(async () => {
    await saveSetting(w.role === 'savings' ? 'savingsWalletId' : 'extraWalletId', w.id);
  });

  const saveWallet = (existing?: Wallet) => {
    const n = name.trim();
    const opening = parseBaht(text, { allowZero: true });
    if (!n) { setMsg(t('walletBadName')); return; }
    if (opening === null) { setMsg(t('walletBadOpening')); return; }
    if (existing && isMain(existing) && role !== existing.role) { setMsg(t('wlMainLock')); return; }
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
      setPanel(null);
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
    <section class="qa-panel">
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
      <button type="button" class="btn-quiet" onClick={() => setPanel(null)}>{t('walletCancel')}</button>
    </section>
  );

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('walletsTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      <p class="hero-line">{t('walletSpendable', formatBaht(spendable))}</p>

      {wallets.length === 0 && <p class="muted">{t('walletNoWallets')}</p>}
      <div class="rows">
        {wallets.map((w) => {
          const bal = walletBalance(s, w.id);
          const here = panel && 'id' in panel && panel.id === w.id ? panel.kind : null;
          const pf = hasStocks && w.id === invId ? portfolio.value.total : null;
          return (
            <div key={w.id} class="wallet-row">
              <div class="row">
                <span>
                  <strong>{w.name}</strong>
                  <span class="muted small"> · {strings.wlRoles[w.role]}{w.bank ? ` · ${w.bank}` : ''}{w.accountHints ? ` ${w.accountHints}` : ''}</span>
                  {isMain(w) && <> <span class="chip">{t('wlMain')}</span></>}
                </span>
                {pf
                  ? <span>{baht(pf.valueThb)}{pf.incomplete && <> <span class="badge badge-warn">{t('pfIncomplete')}</span></>}</span>
                  : <span class={bal < 0 ? 'amt-over' : ''}>{bal < 0 ? t('walletNegative', formatBaht(bal)) : formatBaht(bal)}</span>}
              </div>
              {pf && <a class="muted small" href="#/stocks">📈 {t('wlPortfolioValue')}</a>}
              {pf && bal !== 0 && <p class="muted small">{t('wlPortfolioTransfers', formatBaht(bal))}</p>}
              {here === null && (
                <div class="qa-chips">
                  {!pf && <button type="button" class="btn-quiet" onClick={() => open({ kind: 'reconcile', id: w.id })}>{t('walletReconcile')}</button>}
                  {w.role === 'extra' && <button type="button" class="btn-quiet" onClick={() => open({ kind: 'topup', id: w.id })}>{t('walletTopup')}</button>}
                  {(w.role === 'savings' || w.role === 'extra') && !isMain(w) && <button type="button" class="btn-quiet" disabled={busy} onClick={() => makeMain(w)}>{t('wlMakeMain')}</button>}
                  <button type="button" class="btn-quiet" onClick={() => open({ kind: 'edit', id: w.id }, { w, text: bahtText(w.openingBalance) })}>{t('walletEdit')}</button>
                  <button type="button" class="btn-quiet" onClick={() => open({ kind: 'remove', id: w.id })}>{walletInUse(s, w.id) ? t('wlArchive') : t('wlDelete')}</button>
                </div>
              )}
              {here === 'reconcile' && (
                <section class="qa-panel">
                  {field(t('walletReconcileActual'), text, setText, true)}
                  {status}
                  <button type="button" class="btn" disabled={busy} onClick={() => reconcile(w)}>{t('walletReconcileSave')}</button>
                  <button type="button" class="btn-quiet" onClick={() => setPanel(null)}>{t('walletCancel')}</button>
                </section>
              )}
              {here === 'topup' && (
                <section class="qa-panel">
                  {field(t('walletTopupAmount'), text, setText, true)}
                  <label class="field">{t('walletTopupTo')}
                    <select value={toId} onChange={(e) => setToId((e.currentTarget as HTMLSelectElement).value)}>
                      {normals.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </label>
                  {status}
                  <button type="button" class="btn" disabled={busy} onClick={() => topup(w)}>{t('walletTopupGo')}</button>
                  <button type="button" class="btn-quiet" onClick={() => setPanel(null)}>{t('walletCancel')}</button>
                </section>
              )}
              {here === 'edit' && walletForm(w)}
              {here === 'remove' && (() => {
                const block = removalBlock(s, w.id);
                const used = walletInUse(s, w.id);
                if (block) return (
                  <section class="qa-panel">
                    <p class="muted small" role="status">{block === 'main' ? t('wlMainLock') : t('wlLastNormal')}</p>
                    <button type="button" class="btn-quiet" onClick={() => setPanel(null)}>{t('walletCancel')}</button>
                  </section>
                );
                return (
                  <section class="qa-panel">
                    <p class="small">{used ? t('wlArchiveAsk', w.name) : t('wlDeleteAsk', w.name)}</p>
                    {bal !== 0 && <p class="error small" role="status">{t('wlBalanceWarn', formatBaht(bal))}</p>}
                    {error && <p class="error" role="alert">{error}</p>}
                    <button type="button" class="btn" disabled={busy} onClick={() => confirmRemove(w, bal)}>
                      {ack ? t('wlTapAgain') : used ? t('wlConfirmArchive') : t('wlConfirmDelete')}
                    </button>
                    <button type="button" class="btn-quiet" onClick={() => setPanel(null)}>{t('walletCancel')}</button>
                  </section>
                );
              })()}
            </div>
          );
        })}
      </div>

      {panel?.kind === 'add' ? walletForm() : (
        <button type="button" class="btn-quiet" onClick={() => open({ kind: 'add' }, { text: '' })}>{t('wlAdd')}</button>
      )}
      {archivedList.length > 0 && (
        <details class="archived-wallets">
          <summary>{t('wlArchivedTitle')}</summary>
          <div class="rows">
            {archivedList.map((w) => (
              <div key={w.id} class="wallet-row">
                <div class="row">
                  <span><strong>{w.name}</strong><span class="muted small"> · {strings.wlRoles[w.role]}</span></span>
                  <span>{formatBaht(walletBalance(s, w.id))}</span>
                </div>
                <div class="qa-chips">
                  <button type="button" class="btn-quiet" disabled={busy} onClick={() => restoreWallet(w)}>{t('wlRestore')}</button>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
      <p><a class="btn-quiet" href="#/">{t('backHome')}</a></p>
    </main>
  );
}
