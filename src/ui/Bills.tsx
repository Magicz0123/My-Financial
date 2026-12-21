import { useRef, useState } from 'preact/hooks';
import { formatBaht, parseBaht } from '../core/money';
import { monthRows } from '../core/month';
import { bkkDate, firstMonthKey, monthKey, nextMonthKey } from '../core/time';
import type { Bill, Tx } from '../core/types';
import { newId, save, saveTx, state } from '../data/store';
import { t } from './strings';

type Panel = { kind: 'pay'; id: string } | { kind: 'add' } | null;

const bahtText = (s: number) => String(s / 100).replace(/\.(\d)$/, '.$10');
const prevMonthKey = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};
/** id ของรายการจ่ายบิลผูกกับบิล: กดซ้ำ/ลองใหม่หลังล้มเหลวจะเขียนทับแถวเดิม ไม่เกิดรายการซ้ำ */
const payTxId = (b: Bill) => `bill-${b.id}`;

export function Bills() {
  const s = state.value;
  const busyRef = useRef(false);
  const [month, setMonth] = useState(() => monthKey(bkkDate(new Date())));
  const [panel, setPanel] = useState<Panel>(null);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [day, setDay] = useState('');
  const [catId, setCatId] = useState('');
  const [walletId, setWalletId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  const wallets = s.wallets.filter((w) => !w.archived);
  const cats = s.categories.filter((c) => c.kind === 'expense' && !c.archived);
  const bills = s.bills.filter((b) => !b.deleted && b.month === month).sort((a, b) => a.dueDay - b.dueDay);
  const txById = new Map(s.txs.map((x) => [x.id, x]));
  const paidTx = (b: Bill): Tx | undefined => { const x = b.paidTxId ? txById.get(b.paidTxId) : undefined; return x && !x.deleted ? x : undefined; };
  const rows = month >= firstMonthKey(s.settings.startDate) ? monthRows(s, month) : [];
  const salaryLeft = rows.length ? rows[rows.length - 1].remaining : null;

  const reset = (p: Panel) => { setPanel(p); setMsg(''); setError(''); };
  const openPay = (b: Bill) => {
    reset({ kind: 'pay', id: b.id });
    setText(bahtText(b.estimate));
    setWalletId(b.walletId && wallets.some((w) => w.id === b.walletId) ? b.walletId : (wallets.find((w) => w.role === 'normal') ?? wallets[0])?.id ?? '');
  };
  const openAdd = () => { reset({ kind: 'add' }); setName(''); setText(''); setDay(''); setCatId(''); };

  async function run(fn: () => Promise<void>, errKey: 'blErr' = 'blErr') {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try { await fn(); } catch { setError(t(errKey)); } finally { busyRef.current = false; setBusy(false); }
  }

  const addBill = () => {
    const n = name.trim();
    const est = parseBaht(text);
    const d = /^\d+$/.test(day.trim()) ? Number(day) : NaN;
    if (!n) { setMsg(t('blBadName')); return; }
    if (est === null) { setMsg(t('blBadAmount')); return; }
    if (!(d >= 1 && d <= 31)) { setMsg(t('blBadDay')); return; }
    setMsg('');
    return run(async () => {
      await save('bills', { id: newId(), month, name: n, estimate: est, dueDay: d, categoryId: catId || undefined } satisfies Bill);
      setPanel(null);
    });
  };

  const pay = (b: Bill) => {
    const amount = parseBaht(text);
    if (amount === null) { setMsg(t('blBadAmount')); return; }
    if (!walletId || !wallets.some((w) => w.id === walletId)) { setMsg(t('blNoWallet')); return; }
    setMsg('');
    return run(async () => {
      const id = payTxId(b);
      const prev = txById.get(id);
      // upsert ด้วย id เดิม (ฟื้นรายการที่เคยยกเลิกด้วย): ลองซ้ำไม่ทำให้เงินซ้ำ
      await saveTx({ id, createdAt: prev?.createdAt ?? new Date().toISOString(), date: bkkDate(new Date()), kind: 'bill', amount, walletId, billId: b.id, categoryId: b.categoryId, merchant: b.name });
      try {
        const cur = state.value?.bills.find((x) => x.id === b.id) ?? b;
        await save('bills', { ...cur, paidTxId: id, walletId });
      } catch {
        setError(t('blErrPaid'));
        return;
      }
      setPanel(null);
    });
  };

  const unpay = (b: Bill) => run(async () => {
    const tx = paidTx(b);
    if (tx) await saveTx({ ...tx, deleted: true }); // ลบแบบ soft-delete ตามแบบของ store
    const cur = state.value?.bills.find((x) => x.id === b.id) ?? b;
    const { paidTxId: _drop, ...rest } = cur;
    await save('bills', rest as Bill);
  });

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('blTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('blClose')}>✕</a>
      </div>
      <div class="qa-head">
        <button type="button" class="btn-quiet" onClick={() => setMonth(prevMonthKey(month))}>{t('blPrev')}</button>
        <strong>{month}</strong>
        <button type="button" class="btn-quiet" onClick={() => setMonth(nextMonthKey(month))}>{t('blNext')}</button>
      </div>
      {salaryLeft !== null && <p class={salaryLeft < 0 ? 'amt-over' : 'muted'}>{t('blSalaryLeft', formatBaht(salaryLeft))}</p>}
      {bills.length === 0 && <p class="muted">{t('blEmpty')}</p>}
      <div class="rows">
        {bills.map((b) => {
          const tx = paidTx(b);
          const paying = panel?.kind === 'pay' && panel.id === b.id;
          return (
            <div key={b.id} class="pending-row">
              <div class="row">
                <span>
                  <strong>{b.name}</strong>
                  <span class="muted small"> · {t('blDue', b.dueDay)}</span>
                </span>
                <span>{tx ? t('blPaidAs', formatBaht(tx.amount)) : t('blEstimate', formatBaht(b.estimate))}</span>
              </div>
              <p class="muted small">{tx ? `✓ ${t('blPaidTag')}` : t('blUnpaidTag')}</p>
              {paying ? (
                <section class="qa-panel">
                  <label class="field">{t('blActual')}
                    <input type="text" inputMode="decimal" autoComplete="off" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
                  </label>
                  <label class="field">{t('blWallet')}
                    <select value={walletId} onChange={(e) => setWalletId((e.currentTarget as HTMLSelectElement).value)}>
                      {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  </label>
                  {msg && <p class="muted small" role="status">{msg}</p>}
                  {error && <p class="error" role="alert">{error}</p>}
                  <button type="button" class="btn" disabled={busy} onClick={() => pay(b)}>{t('blConfirmPaid')}</button>
                  <button type="button" class="btn-quiet" disabled={busy} onClick={() => setPanel(null)}>{t('blClose')}</button>
                </section>
              ) : (
                <div class="qa-chips">
                  {tx
                    ? <button type="button" class="btn-quiet" disabled={busy} onClick={() => unpay(b)}>{t('blUnpay')}</button>
                    : <button type="button" class="btn-quiet" disabled={busy} onClick={() => openPay(b)}>{t('blMarkPaid')}</button>}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {error && !panel && <p class="error" role="alert">{error}</p>}
      {panel?.kind === 'add' ? (
        <section class="qa-panel">
          <label class="field">{t('blName')}
            <input type="text" autoComplete="off" value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          </label>
          <label class="field">{t('blEst')}
            <input type="text" inputMode="decimal" autoComplete="off" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
          </label>
          <label class="field">{t('blDueDay')}
            <input type="text" inputMode="numeric" autoComplete="off" value={day} onInput={(e) => setDay((e.currentTarget as HTMLInputElement).value)} />
          </label>
          <label class="field">{t('blCategory')}
            <select value={catId} onChange={(e) => setCatId((e.currentTarget as HTMLSelectElement).value)}>
              <option value="">{t('blNoCategory')}</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}
            </select>
          </label>
          {msg && <p class="muted small" role="status">{msg}</p>}
          {error && <p class="error" role="alert">{error}</p>}
          <button type="button" class="btn" disabled={busy} onClick={addBill}>{t('blSave')}</button>
          <button type="button" class="btn-quiet" disabled={busy} onClick={() => setPanel(null)}>{t('blClose')}</button>
        </section>
      ) : (
        <p><button type="button" class="btn" disabled={busy} onClick={openAdd}>{t('blAdd')}</button></p>
      )}
      <p><a class="btn-quiet" href="#/">{t('backHome')}</a></p>
    </main>
  );
}
