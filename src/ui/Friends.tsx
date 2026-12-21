import { useRef, useState } from 'preact/hooks';
import { friendBalances } from '../core/friends';
import { formatBaht, parseBaht } from '../core/money';
import { bkkDate } from '../core/time';
import type { Friend, Tx } from '../core/types';
import { newId, save, saveTx, state } from '../data/store';
import { strings, t } from './strings';

const kinds = strings.frKinds;

type Panel = { kind: 'settle_in' | 'settle_out' | 'history' | 'edit'; id: string } | { kind: 'add' } | null;

const bahtText = (s: number) => String(s / 100).replace(/\.(\d)$/, '.$10');
const wholeDays = (v: string) => (/^\d+$/.test(v.trim()) && Number(v) >= 1 ? Number(v) : null);

/** ส่วนที่เพื่อนคนนี้เกี่ยวข้องในรายการ (ไว้แสดงประวัติ) */
function friendAmount(tx: Tx, fid: string): number {
  if (tx.kind === 'expense') return (tx.splits ?? []).filter((s) => s.friendId === fid).reduce((a, s) => a + s.amount, 0);
  return tx.friendId === fid && (tx.kind === 'friend_paid' || tx.kind === 'settle_in' || tx.kind === 'settle_out') ? tx.amount : 0;
}

export function Friends() {
  const s = state.value;
  const busyRef = useRef(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [name, setName] = useState('');
  const [hints, setHints] = useState('');
  const [after, setAfter] = useState('3');
  const [every, setEvery] = useState('3');
  const [text, setText] = useState('');
  const [walletId, setWalletId] = useState('');
  const [busy, setBusy] = useState(false);
  const [overOk, setOverOk] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  const friends = s.friends.filter((f) => !f.deleted);
  const wallets = s.wallets.filter((w) => !w.archived);
  const balances = friendBalances(s);

  const open = (p: Panel, init: Partial<{ name: string; hints: string; after: string; every: string; text: string }> = {}) => {
    setPanel(p); setMsg(''); setError(''); setOverOk(false);
    setName(init.name ?? ''); setHints(init.hints ?? ''); setAfter(init.after ?? '3'); setEvery(init.every ?? '3'); setText(init.text ?? '');
    setWalletId((wallets.find((w) => w.role === 'normal') ?? wallets[0])?.id ?? '');
  };

  async function run(fn: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try { await fn(); } catch { setError(t('frErr')); } finally { busyRef.current = false; setBusy(false); }
  }

  const saveFriend = (existing?: Friend) => {
    const n = name.trim();
    if (!n) { setMsg(t('frBadName')); return; }
    const a = wholeDays(after), e = wholeDays(every);
    if (a === null || e === null) { setMsg(t('frBadDays')); return; }
    setMsg('');
    return run(async () => {
      const row: Friend = { ...existing, id: existing?.id ?? newId(), name: n, accountHints: hints.trim() || undefined, remindAfterDays: a, remindEveryDays: e };
      await save('friends', row);
      setPanel(null);
    });
  };

  const settle = (f: Friend, kind: 'settle_in' | 'settle_out') => {
    const amount = parseBaht(text);
    if (amount === null) { setMsg(t('frBadAmount')); return; }
    if (!walletId || !wallets.some((w) => w.id === walletId)) { setMsg(t('frNoWallet')); return; }
    const net = Math.abs(balances[f.id]?.net ?? 0);
    if (amount > net && !overOk) { setMsg(t('frOver', f.name, formatBaht(net), formatBaht(amount - net))); setOverOk(true); return; }
    setMsg('');
    return run(async () => {
      await saveTx({ id: newId(), createdAt: new Date().toISOString(), date: bkkDate(new Date()), kind, amount, walletId, friendId: f.id });
      setPanel(null);
    });
  };

  const fields = (existing?: Friend) => (
    <section class="qa-panel">
      <label class="field">{t('frName')}
        <input type="text" autoComplete="off" value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
      </label>
      <label class="field">{t('frHints')}
        <input type="text" autoComplete="off" value={hints} onInput={(e) => setHints((e.currentTarget as HTMLInputElement).value)} />
      </label>
      <label class="field">{t('frRemindAfter')}
        <input type="text" inputMode="numeric" autoComplete="off" value={after} onInput={(e) => setAfter((e.currentTarget as HTMLInputElement).value)} />
      </label>
      <label class="field">{t('frRemindEvery')}
        <input type="text" inputMode="numeric" autoComplete="off" value={every} onInput={(e) => setEvery((e.currentTarget as HTMLInputElement).value)} />
      </label>
      {msg && <p class="muted small" role="status">{msg}</p>}
      {error && <p class="error" role="alert">{error}</p>}
      <button type="button" class="btn" disabled={busy} onClick={() => saveFriend(existing)}>{t('frSave')}</button>
      <button type="button" class="btn-quiet" disabled={busy} onClick={() => setPanel(null)}>{t('frClose')}</button>
    </section>
  );

  const netLine = (id: string) => {
    const b = balances[id];
    if (!b || b.net === 0) return t('frEven');
    return b.net > 0 ? t('frOwesMe', formatBaht(b.net)) : t('frIOwe', formatBaht(-b.net));
  };

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('frTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('frClose')}>✕</a>
      </div>
      {friends.length === 0 && <p class="muted">{t('frEmpty')}</p>}
      <div class="rows">
        {friends.map((f) => {
          const b = balances[f.id];
          const here = panel && 'id' in panel && panel.id === f.id ? panel : null;
          const history = here?.kind === 'history'
            ? s.txs.filter((x) => !x.deleted && friendAmount(x, f.id) > 0)
              .sort((a, c) => c.date.localeCompare(a.date) || c.createdAt.localeCompare(a.createdAt)) : [];
          return (
            <div key={f.id} class="pending-row">
              <div class="row">
                <strong>{f.name}</strong>
                <span>{netLine(f.id)}</span>
              </div>
              {b?.oldestOpen && <p class="muted small">{t('frOldest', b.oldestOpen)}</p>}
              {here?.kind === 'edit' ? fields(f) : here?.kind === 'settle_in' || here?.kind === 'settle_out' ? (
                <section class="qa-panel">
                  <label class="field">{t('frAmount')}
                    <input type="text" inputMode="decimal" autoComplete="off" value={text} onInput={(e) => { setText((e.currentTarget as HTMLInputElement).value); setOverOk(false); setMsg(''); }} />
                  </label>
                  <label class="field">{t('frWallet')}
                    <select value={walletId} onChange={(e) => setWalletId((e.currentTarget as HTMLSelectElement).value)}>
                      {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  </label>
                  {msg && <p class="muted small" role="status">{msg}</p>}
                  {error && <p class="error" role="alert">{error}</p>}
                  <button type="button" class="btn" disabled={busy} onClick={() => settle(f, here.kind as 'settle_in' | 'settle_out')}>
                    {overOk ? t('frConfirmOver') : t(here.kind === 'settle_in' ? 'frConfirmIn' : 'frConfirmOut')}
                  </button>
                  <button type="button" class="btn-quiet" disabled={busy} onClick={() => setPanel(null)}>{t('frClose')}</button>
                </section>
              ) : (
                <div class="qa-chips">
                  {b && b.net > 0 && <button type="button" class="btn-quiet" disabled={busy} onClick={() => open({ kind: 'settle_in', id: f.id }, { text: bahtText(b.net) })}>{t('frSettleIn')}</button>}
                  {b && b.net < 0 && <button type="button" class="btn-quiet" disabled={busy} onClick={() => open({ kind: 'settle_out', id: f.id }, { text: bahtText(-b.net) })}>{t('frSettleOut')}</button>}
                  <button type="button" class="btn-quiet" disabled={busy} onClick={() => (here?.kind === 'history' ? setPanel(null) : open({ kind: 'history', id: f.id }))}>{t('frHistory')}</button>
                  <button type="button" class="btn-quiet" disabled={busy} onClick={() => open({ kind: 'edit', id: f.id }, { name: f.name, hints: f.accountHints ?? '', after: String(f.remindAfterDays), every: String(f.remindEveryDays) })}>{t('frEdit')}</button>
                </div>
              )}
              {here?.kind === 'history' && (
                history.length === 0 ? <p class="muted small">{t('frNoHistory')}</p> : (
                  <ul class="rows">
                    {history.map((x) => (
                      <li key={x.id} class="row">
                        <span class="muted small">{x.date}</span>
                        <span>{t('frHistoryRow', x.kind in kinds ? kinds[x.kind as keyof typeof kinds] : x.kind, formatBaht(friendAmount(x, f.id)))}</span>
                      </li>
                    ))}
                  </ul>
                )
              )}
            </div>
          );
        })}
      </div>
      {panel?.kind === 'add' ? fields() : (
        <p><button type="button" class="btn" disabled={busy} onClick={() => open({ kind: 'add' })}>{t('frAdd')}</button></p>
      )}
      <p><a class="btn-quiet" href="#/">{t('backHome')}</a></p>
    </main>
  );
}
