import { useRef, useState } from 'preact/hooks';
import { formatBaht, parseBaht } from '../core/money';
import { bkkDate } from '../core/time';
import type { AppState, Tx } from '../core/types';
import { newId, saveTx, state } from '../data/store';
import { EDITABLE_KINDS } from './QuickAdd';
import { navigate } from './router';
import { strings, t } from './strings';

const bahtText = (v: number) => String(v / 100).replace(/\.(\d)$/, '.$10');
const IN_KINDS: Tx['kind'][] = ['income', 'refund', 'settle_in', 'topup'];

const title = (x: Tx, s: AppState) => x.merchant || s.categories.find((c) => c.id === x.categoryId)?.name || strings.txKind[x.kind] || x.kind;
function dayLabel(d: string): string {
  const [y, m, day] = d.split('-').map(Number);
  return t('txDay', day, strings.monthShort[m - 1], y + 543);
}
/** เครื่องหมายเป็นข้อความเสมอ (ไม่พึ่งสีอย่างเดียว) */
function signed(x: Tx): string {
  if (x.kind === 'transfer') return formatBaht(x.amount);
  if (x.kind === 'adjust') return (x.amount >= 0 ? '+' : '−') + formatBaht(Math.abs(x.amount));
  return (IN_KINDS.includes(x.kind) ? '+' : '−') + formatBaht(x.amount);
}

type Panel = { id: string; kind: 'actions' | 'refund' | 'delete' } | null;

export function Transactions() {
  const s = state.value;
  const busyRef = useRef(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [text, setText] = useState('');
  const [walletId, setWalletId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  const live = s.txs.filter((x) => !x.deleted).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const days: { date: string; items: Tx[] }[] = [];
  for (const x of live) {
    const last = days[days.length - 1];
    if (last && last.date === x.date) last.items.push(x); else days.push({ date: x.date, items: [x] });
  }
  const wallets = s.wallets.filter((w) => !w.archived);
  const refundedOf = (id: string) => live.filter((x) => x.kind === 'refund' && x.refundOf === id).reduce((a, x) => a + x.amount, 0);

  const open = (x: Tx) => { setPanel(panel?.id === x.id ? null : { id: x.id, kind: 'actions' }); setMsg(''); setError(''); };
  const openRefund = (x: Tx) => {
    setPanel({ id: x.id, kind: 'refund' }); setMsg(''); setError('');
    setText(bahtText(Math.max(x.amount - refundedOf(x.id), 0)));
    setWalletId(x.walletId && wallets.some((w) => w.id === x.walletId) ? x.walletId : (wallets.find((w) => w.role === 'normal') ?? wallets[0])?.id ?? '');
  };

  async function run(fn: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try { await fn(); } catch { setError(t('txErr')); } finally { busyRef.current = false; setBusy(false); }
  }

  const refund = (x: Tx) => {
    const amount = parseBaht(text);
    const left = x.amount - refundedOf(x.id);
    if (amount === null) { setMsg(t('txBadAmount')); return; }
    if (amount > left) { setMsg(t('txRefundTooMuch', formatBaht(Math.max(left, 0)))); return; }
    if (!walletId || !wallets.some((w) => w.id === walletId)) { setMsg(t('txNoWallet')); return; }
    setMsg('');
    return run(async () => {
      await saveTx({
        id: newId(), createdAt: new Date().toISOString(), date: bkkDate(new Date()), kind: 'refund', amount, walletId,
        refundOf: x.id, categoryId: x.categoryId, ...(x.merchant ? { merchant: x.merchant } : {}),
      });
      setPanel(null);
    });
  };

  const remove = (x: Tx) => run(async () => {
    await saveTx({ ...x, deleted: true }); // ลบแบบ soft-delete ตามแบบของ store
    setPanel(null);
  });

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('txTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('txClose')}>✕</a>
      </div>
      {days.length === 0 && <p class="muted">{t('txEmpty')}</p>}
      {days.map((d) => (
        <section key={d.date}>
          <h2 class="section-title">{dayLabel(d.date)}</h2>
          <div class="rows">
            {d.items.map((x) => {
              const p = panel?.id === x.id ? panel : null;
              const orig = x.refundOf ? s.txs.find((o) => o.id === x.refundOf) : undefined;
              return (
                <div key={x.id} class="pending-row">
                  <button type="button" class="row row-btn" data-testid="tx-row" aria-expanded={!!p} onClick={() => open(x)}>
                    <span>
                      <strong>{title(x, s)}</strong>
                      {orig && <span class="muted small"> · {t('txRefundOf', title(orig, s))}</span>}
                    </span>
                    <span class="num">{signed(x)}</span>
                  </button>
                  {p?.kind === 'actions' && (
                    <div class="qa-chips">
                      {EDITABLE_KINDS.includes(x.kind) && <button type="button" class="btn-quiet" onClick={() => navigate(`#/add?edit=${x.id}`)}>{t('txEdit')}</button>}
                      {x.kind === 'expense' && <button type="button" class="btn-quiet" onClick={() => openRefund(x)}>{t('txRefund')}</button>}
                      <button type="button" class="btn-quiet" onClick={() => setPanel({ id: x.id, kind: 'delete' })}>{t('txDelete')}</button>
                    </div>
                  )}
                  {p?.kind === 'refund' && (
                    <section class="qa-panel">
                      <label class="field">{t('txRefundAmount')}
                        <input type="text" inputMode="decimal" autoComplete="off" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
                      </label>
                      <label class="field">{t('txRefundWallet')}
                        <select value={walletId} onChange={(e) => setWalletId((e.currentTarget as HTMLSelectElement).value)}>
                          {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                        </select>
                      </label>
                      {msg && <p class="muted small" role="status">{msg}</p>}
                      {error && <p class="error" role="alert">{error}</p>}
                      <button type="button" class="btn" disabled={busy} onClick={() => refund(x)}>{t('txConfirmRefund')}</button>
                      <button type="button" class="btn-quiet" disabled={busy} onClick={() => setPanel(null)}>{t('txClose')}</button>
                    </section>
                  )}
                  {p?.kind === 'delete' && (
                    <section class="qa-panel">
                      {error && <p class="error" role="alert">{error}</p>}
                      <button type="button" class="btn" disabled={busy} onClick={() => remove(x)}>{t('txConfirmDelete')}</button>
                      <button type="button" class="btn-quiet" disabled={busy} onClick={() => setPanel(null)}>{t('txClose')}</button>
                    </section>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <p><a class="btn-quiet" href="#/">{t('backHome')}</a></p>
    </main>
  );
}
