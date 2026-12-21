import { useRef, useState } from 'preact/hooks';
import { formatBaht, parseBaht } from '../core/money';
import { bkkDate } from '../core/time';
import type { PendingTransfer } from '../core/types';
import { save, saveTx, state } from '../data/store';
import { strings, t } from './strings';

const bahtText = (s: number) => String(s / 100).replace(/\.(\d)$/, '.$10');

export function Pending() {
  const s = state.value;
  const busyRef = useRef(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [fromId, setFromId] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  const wallets = s.wallets.filter((w) => !w.archived);
  const nameOf = (id: string) => s.wallets.find((w) => w.id === id)?.name ?? id;
  const items = s.pending.filter((p) => p.status === 'pending');

  const sources = (p: PendingTransfer) => wallets.filter((w) => w.id !== p.toWalletId);
  const begin = (p: PendingTransfer) => {
    const src = sources(p);
    const prev = existingTransfer(p);
    const pref = src.find((w) => w.id === (prev?.walletId ?? p.fromWalletId)) ?? src.find((w) => w.role === 'normal') ?? src[0];
    setOpenId(p.id); setFromId(pref?.id ?? ''); setText(bahtText(prev?.amount ?? p.amount)); setMsg(''); setError('');
  };

  async function run(fn: () => Promise<void>, errKey: 'pendingErrTx' | 'pendingErrCancel') {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try { await fn(); } catch { setError(t(errKey)); } finally { busyRef.current = false; setBusy(false); }
  }

  // id ของการโอนผูกกับรายการรอโอน: กดซ้ำ/ออกแล้วกลับมากด จะเขียนทับแถวเดิม ไม่เกิดการโอนซ้ำ
  const transferId = (p: PendingTransfer) => `pt-${p.id}`;
  const existingTransfer = (p: PendingTransfer) => s.txs.find((x) => x.id === transferId(p) && !x.deleted);

  const confirm = (p: PendingTransfer) => {
    const amount = parseBaht(text);
    if (amount === null) { setMsg(t('pendingBadAmount')); return; }
    if (!fromId || fromId === p.toWalletId || !wallets.some((w) => w.id === fromId)) { setMsg(t('pendingNoSource')); return; }
    setMsg('');
    return run(async () => {
      const txId = transferId(p);
      // upsert ด้วย id เดิม: ค่าที่แก้ล่าสุดทับของเดิมเสมอ ไม่เกิดการโอนซ้ำ
      const prev = existingTransfer(p);
      await saveTx({ ...prev, id: txId, createdAt: prev?.createdAt ?? new Date().toISOString(), date: prev?.date ?? bkkDate(new Date()), kind: 'transfer', amount, walletId: fromId, toWalletId: p.toWalletId });
      try {
        const cur = state.value?.pending.find((x) => x.id === p.id) ?? p;
        await save('pending', { ...cur, status: 'done' as const, txId });
      } catch {
        setError(t('pendingErrClose'));
        return;
      }
      setOpenId(null);
    }, 'pendingErrTx');
  };

  const cancel = (p: PendingTransfer) => {
    // มีการโอนที่บันทึกแล้ว: ห้ามยกเลิก ไม่งั้นจะเหลือการโอนลอย ให้ยืนยันเพื่อปิดรายการแทน
    if (existingTransfer(p)) { setOpenId(null); setError(t('pendingCancelBlocked')); return; }
    return doCancel(p);
  };
  const doCancel = (p: PendingTransfer) => run(async () => {
    await save('pending', { ...p, status: 'cancelled' as const });
    if (openId === p.id) setOpenId(null);
  }, 'pendingErrCancel');

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('pendingTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      {items.length === 0 && <p class="muted">{t('pendingEmpty')}</p>}
      <div class="rows">
        {items.map((p) => (
          <div key={p.id} class="pending-row">
            <div class="row">
              <span>
                <strong>{strings.pendingReasons[p.reason]}</strong>
                <span class="muted small"> · {t('pendingTo', nameOf(p.toWalletId))}</span>
              </span>
              <span>{formatBaht(p.amount)}</span>
            </div>
            {openId === p.id ? (
              <section class="qa-panel">
                <label class="field">{t('pendingFrom')}
                  <select value={fromId} onChange={(e) => setFromId((e.currentTarget as HTMLSelectElement).value)}>
                    {sources(p).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </label>
                <label class="field">{t('pendingAmount')}
                  <input type="text" inputMode="decimal" autoComplete="off" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
                </label>
                {msg && <p class="muted small" role="status">{msg}</p>}
                {error && <p class="error" role="alert">{error}</p>}
                <button type="button" class="btn" disabled={busy} onClick={() => confirm(p)}>{t('pendingConfirm')}</button>
                <button type="button" class="btn-quiet" disabled={busy} onClick={() => setOpenId(null)}>{t('walletCancel')}</button>
              </section>
            ) : (
              <div class="qa-chips">
                <button type="button" class="btn-quiet" disabled={busy} onClick={() => begin(p)}>{t('pendingDone')}</button>
                <button type="button" class="btn-quiet" disabled={busy} onClick={() => cancel(p)}>{t('pendingCancel')}</button>
              </div>
            )}
          </div>
        ))}
      </div>
      {error && openId === null && <p class="error" role="alert">{error}</p>}
      <p><a class="btn-quiet" href="#/">{t('backHome')}</a></p>
    </main>
  );
}
