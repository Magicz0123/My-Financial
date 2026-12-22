import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { equalSplit, friendsByUsage } from '../core/friends';
import { parseBaht } from '../core/money';
import { bkkDate } from '../core/time';
import type { Category, Satang, Split, Tx } from '../core/types';
import { newId, save, saveTx, state } from '../data/store';
import { navigate, route } from './router';
import { strings, t } from './strings';

type Tab = 'expense' | 'income' | 'transfer';
type Mode = 'normal' | 'split' | 'friend_paid' | 'savings' | 'extra';
const bahtText = (v: number) => String(v / 100).replace(/\.(\d)$/, '.$10');
const tabOf = (tx?: Tx): Tab => (!tx ? 'expense' : tx.kind === 'income' ? 'income' : tx.kind === 'transfer' ? 'transfer' : 'expense');
const modeOf = (tx?: Tx): Mode =>
  !tx ? 'normal' : tx.kind === 'friend_paid' ? 'friend_paid' : tx.kind === 'savings_spend' ? 'savings' : tx.kind === 'extra_spend' ? 'extra'
    : tx.kind === 'expense' && tx.splits?.length ? 'split' : 'normal';
/** ชนิดที่หน้านี้แก้ไขได้ (ชนิดอื่นลบได้อย่างเดียวจากหน้ารายการ) */
export const EDITABLE_KINDS: Tx['kind'][] = ['expense', 'friend_paid', 'savings_spend', 'extra_spend', 'income', 'transfer'];
const INCOME_KINDS = ['salary', 'weekly', 'extra'] as const;
const TOP = 8;

export function QuickAdd() {
  const s = state.value;
  const editId = new URLSearchParams(route.value.split('?')[1] ?? '').get('edit');
  const orig = editId ? s?.txs.find((x) => x.id === editId && !x.deleted && EDITABLE_KINDS.includes(x.kind)) : undefined;
  const amountRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<Tab>(() => tabOf(orig));
  const [modeState, setMode] = useState<Mode>(() => modeOf(orig));
  const busyRef = useRef(false);
  const [amountText, setAmountText] = useState(() => (orig ? bahtText(orig.amount) : ''));
  const [date, setDate] = useState(() => orig?.date ?? bkkDate(new Date()));
  const [walletPick, setWalletPick] = useState<string | null>(orig?.walletId ?? null);
  const [toWallet, setToWallet] = useState<string | null>(orig?.toWalletId ?? null);
  const [feeText, setFeeText] = useState(() => (orig?.fee ? bahtText(orig.fee) : ''));
  const [picked, setPicked] = useState<string[]>(() => orig?.splits?.map((x) => x.friendId) ?? []);
  const [custom, setCustom] = useState(() => !!orig?.splits?.length);
  const [customText, setCustomText] = useState<Record<string, string>>(() => Object.fromEntries((orig?.splits ?? []).map((x) => [x.friendId, bahtText(x.amount)])));
  const [fundPick, setFundPick] = useState<string | null>(orig?.kind === 'savings_spend' || orig?.kind === 'extra_spend' ? orig.walletId ?? null : null);
  const [paidBy, setPaidBy] = useState<string | null>(orig?.friendId ?? null);
  const [noteText, setNoteText] = useState(() => orig?.note ?? '');
  const [noteOpen, setNoteOpen] = useState(() => !!orig?.note);
  const [newName, setNewName] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const mode: Mode = tab === 'expense' ? modeState : 'normal';
  const changeTab = (k: Tab) => { setTab(k); setMode('normal'); setPicked([]); setCustom(false); setCustomText({}); setPaidBy(null); setFundPick(null); setError(''); };

  useEffect(() => { amountRef.current?.focus(); }, []);

  const wallets = useMemo(() => (s?.wallets ?? []).filter((w) => !w.archived), [s]);
  const friends = useMemo(() => (s ? friendsByUsage(s) : []), [s]);

  const lastWallet = useMemo(() => {
    const usable = (id?: string) => wallets.some((w) => w.id === id && w.role === 'normal');
    const live = (s?.txs ?? []).filter((x) => !x.deleted && usable(x.walletId));
    live.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return live[0]?.walletId ?? wallets.find((w) => w.role === 'normal')?.id ?? wallets[0]?.id;
  }, [s, wallets]);

  const cats = useMemo(() => {
    const live = (s?.categories ?? []).filter((c) => !c.archived && c.kind === 'expense');
    const parents = new Set(live.map((c) => c.parentId).filter(Boolean));
    const uses = new Map<string, number>();
    for (const x of s?.txs ?? []) if (!x.deleted && x.categoryId) uses.set(x.categoryId, (uses.get(x.categoryId) ?? 0) + 1);
    return live.filter((c) => !parents.has(c.id))
      .map((c, i) => ({ c, i, n: uses.get(c.id) ?? 0 }))
      .sort((a, b) => b.n - a.n || a.i - b.i)
      .map((x) => x.c);
  }, [s]);

  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  if (editId && !orig) return <main class="page"><p class="muted">{t('qaNotFound')}</p><a class="btn" href="#/tx">{t('txTitle')}</a></main>;

  const amount = parseBaht(amountText);
  const walletId = walletPick && wallets.some((w) => w.id === walletPick) ? walletPick : lastWallet;
  const label = (c: Category) => {
    const p = c.parentId ? s.categories.find((x) => x.id === c.parentId) : undefined;
    return p ? `${p.name}›${c.name}` : c.name;
  };

  // ยอดหาร: เท่ากันรวมตัวเรา หรือกำหนดเองรายคน
  let splits: Split[] | null = null;
  if (mode === 'split' && amount !== null && picked.length > 0) {
    if (custom) {
      const parsed = picked.map((id) => ({ friendId: id, amount: parseBaht(customText[id] ?? '') }));
      const ok = parsed.every((x) => x.amount !== null) && parsed.reduce((a, x) => a + (x.amount ?? 0), 0) <= amount;
      splits = ok ? (parsed as Split[]) : null;
    } else splits = equalSplit(amount, picked);
  }

  // เงินออม/รายได้พิเศษ: เลือกได้เมื่อมีหลายกระเป๋า ค่าเริ่มต้นคืออันหลัก
  const fundRole = mode === 'savings' ? 'savings' : mode === 'extra' ? 'extra' : null;
  const funds = fundRole ? wallets.filter((w) => w.role === fundRole) : [];
  const mainFund = mode === 'savings' ? s.settings.savingsWalletId : s.settings.extraWalletId;
  const fundId = fundPick && funds.some((w) => w.id === fundPick) ? fundPick : mainFund;
  const walletOf = (): string | undefined =>
    mode === 'friend_paid' ? undefined : fundRole ? fundId : walletId;

  let blocker = '';
  if (tab !== 'transfer' && amount === null) blocker = t('qaBadAmount');
  else if (tab === 'expense' && mode === 'friend_paid' && !paidBy) blocker = t('qaPickFriend');
  else if (tab === 'expense' && mode === 'split' && !splits) blocker = picked.length ? t('qaBadSplit') : t('qaPickFriendsSplit');
  else if (tab !== 'transfer' && mode !== 'friend_paid' && !walletOf()) blocker = t('qaNoWallet');

  async function commit(tx: Omit<Tx, 'id' | 'createdAt'>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError('');
    try {
      // แก้ไข: เขียนทับแถวเดิมด้วย id เดิม (ไม่สร้างรายการที่สอง) และคงชื่อร้านเดิม (โน้ตตามช่องโน้ต)
      await saveTx({
        ...tx, id: orig?.id ?? newId(), createdAt: orig?.createdAt ?? new Date().toISOString(),
        ...(orig?.merchant ? { merchant: orig.merchant } : {}), ...(noteText.trim() ? { note: noteText.trim() } : {}),
      });
      navigate(orig ? '#/tx' : '#/');
    } catch {
      setError(t('qaErrSave')); setBusy(false);
    } finally {
      busyRef.current = false;
    }
  }

  const tapCategory = (categoryId: string) => {
    if (blocker || amount === null) return;
    const base = { date, amount, categoryId };
    if (mode === 'friend_paid') return commit({ ...base, kind: 'friend_paid', friendId: paidBy! });
    if (mode === 'savings') return commit({ ...base, kind: 'savings_spend', walletId: walletOf() });
    if (mode === 'extra') return commit({ ...base, kind: 'extra_spend', walletId: walletOf() });
    return commit({ ...base, kind: 'expense', walletId: walletOf(), ...(mode === 'split' && splits ? { splits } : {}) });
  };
  const keepCategory = () => orig?.categoryId ? tapCategory(orig.categoryId) : undefined;
  const tapIncome = (incomeKind: (typeof INCOME_KINDS)[number]) => {
    if (blocker || amount === null) return;
    return commit({ date, amount, kind: 'income', incomeKind, walletId: walletOf() });
  };

  // โอนย้าย
  const toId = toWallet && toWallet !== walletId && wallets.some((w) => w.id === toWallet) ? toWallet : wallets.find((w) => w.id !== walletId)?.id;
  const fee: Satang | null = feeText.trim() === '' ? 0 : parseBaht(feeText);
  let transferBlock = '';
  if (amount === null) transferBlock = t('qaBadAmount');
  else if (fee === null) transferBlock = t('qaBadFee');
  else if (!walletId || !toId || walletId === toId) transferBlock = t('qaSameWallet');
  const saveTransfer = () => {
    if (transferBlock || amount === null || fee === null) return;
    return commit({ date, amount, kind: 'transfer', walletId, toWalletId: toId, ...(fee > 0 ? { fee } : {}) });
  };

  const chooseMode = (m: Mode) => setMode((cur) => (cur === m ? 'normal' : m));
  const toggleFriend = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const addFriend = async () => {
    const name = newName.trim();
    if (!name) return;
    const id = newId();
    try {
      await save('friends', { id, name, remindAfterDays: 3, remindEveryDays: 3 });
    } catch {
      setError(t('qaErrAddFriend')); return;
    }
    setError(''); setNewName('');
    if (mode === 'friend_paid') setPaidBy(id); else setPicked((p) => [...p, id]);
  };

  const shown = showAll ? cats : cats.slice(0, TOP);
  const walletSelect = (id: string, value: string | undefined, onChange: (v: string) => void, text: string, list = wallets) => (
    <label class="field">{text}
      <select id={id} value={value} onChange={(e) => onChange((e.currentTarget as HTMLSelectElement).value)}>
        {list.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    </label>
  );

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{orig ? t('qaEditTitle') : t('qaTitle')}</h1>
        <a class="btn-quiet" href={orig ? '#/tx' : '#/'} aria-label={t('qaClose')}>✕</a>
      </div>

      <div class="qa-tabs" role="group" aria-label={t('qaTabsLabel')}>
        {(['expense', 'income', 'transfer'] as Tab[]).map((k) => (
          <button key={k} type="button" class="qa-tab" aria-pressed={tab === k} onClick={() => changeTab(k)}>{strings.qaTabs[k]}</button>
        ))}
      </div>

      <label class="field">{t('qaAmount')}
        <input ref={amountRef} class="qa-amount" type="text" inputMode="decimal" autoComplete="off" value={amountText}
          onInput={(e) => setAmountText((e.currentTarget as HTMLInputElement).value)} />
      </label>

      <div class="qa-chips">
        {tab !== 'transfer' && mode !== 'friend_paid' && mode !== 'savings' && mode !== 'extra' && wallets.length > 0 &&
          walletSelect('qa-wallet', walletId, setWalletPick, t('qaWallet'))}
        <label class="field">{t('qaDate')}
          <input type="date" value={date} onInput={(e) => setDate((e.currentTarget as HTMLInputElement).value || date)} />
        </label>
      </div>

      {tab === 'expense' && (
        <div class="qa-chips">
          <button type="button" class="chip" aria-pressed={mode === 'split'} onClick={() => chooseMode('split')}><span aria-hidden="true">👥 </span>{t('qaSplit')}</button>
          <button type="button" class="chip" aria-pressed={mode === 'friend_paid'} onClick={() => chooseMode('friend_paid')}>{t('qaFriendPaid')}</button>
          <button type="button" class="chip" aria-pressed={mode === 'savings'} onClick={() => chooseMode('savings')}>{t('qaSavingsSpend')}</button>
          <button type="button" class="chip" aria-pressed={mode === 'extra'} onClick={() => chooseMode('extra')}>{t('qaExtraSpend')}</button>
        </div>
      )}

      {tab === 'expense' && funds.length > 1 && walletSelect('qa-fund', fundId, setFundPick, t('qaFromWallet'), funds)}

      {tab === 'expense' && (mode === 'split' || mode === 'friend_paid') && (
        <fieldset class="qa-panel">
          <legend>{t('qaFriends')}</legend>
          {friends.map((f) => mode === 'split' ? (
            <div key={f.id}>
              <label><input type="checkbox" checked={picked.includes(f.id)} onChange={() => toggleFriend(f.id)} /> {f.name}</label>
              {custom && picked.includes(f.id) && (
                <label class="field">{t('qaFriendAmount', f.name)}
                  <input type="text" inputMode="decimal" value={customText[f.id] ?? ''}
                    onInput={(e) => { const v = (e.currentTarget as HTMLInputElement).value; setCustomText((c) => ({ ...c, [f.id]: v })); }} />
                </label>
              )}
            </div>
          ) : (
            <label key={f.id}><input type="radio" name="qa-paidby" checked={paidBy === f.id} onChange={() => setPaidBy(f.id)} /> {f.name}</label>
          ))}
          {mode === 'split' && <button type="button" class="chip" aria-pressed={custom} onClick={() => setCustom((c) => !c)}>{t('qaCustom')}</button>}
          <label class="field">{t('qaNewFriend')}
            <input type="text" value={newName} onInput={(e) => setNewName((e.currentTarget as HTMLInputElement).value)} />
          </label>
          <button type="button" class="btn-quiet" onClick={() => void addFriend()}>{t('qaAddFriend')}</button>
        </fieldset>
      )}

      {noteOpen ? (
        <label class="field">{t('ntLabel')}
          <input type="text" maxLength={200} autoComplete="off" value={noteText} onInput={(e) => setNoteText((e.currentTarget as HTMLInputElement).value)} />
        </label>
      ) : (
        <button type="button" class="btn-quiet" onClick={() => setNoteOpen(true)}>{t('ntAdd')}</button>
      )}

      {tab === 'transfer' ? (
        <section class="qa-panel">
          {walletSelect('qa-from', walletId, setWalletPick, t('qaWallet'))}
          {walletSelect('qa-to', toId, setToWallet, t('qaToWallet'), wallets.filter((w) => w.id !== walletId))}
          <label class="field">{t('qaFee')}
            <input type="text" inputMode="decimal" value={feeText} onInput={(e) => setFeeText((e.currentTarget as HTMLInputElement).value)} />
          </label>
          {transferBlock && amountText !== '' && <p class="muted small">{transferBlock}</p>}
          <button type="button" class="btn" disabled={!!transferBlock || busy} onClick={saveTransfer}>{busy ? t('qaSaving') : t('qaSave')}</button>
        </section>
      ) : (
        <section aria-labelledby="qa-cats-h">
          <h2 id="qa-cats-h" class="section-title">{t('qaCategories')}</h2>
          {blocker && amountText !== '' && <p class="muted small" role="status">{blocker}</p>}
          {tab === 'income' ? (
            <div class="qa-cats">
              {INCOME_KINDS.map((k) => (
                <button key={k} type="button" class="qa-cat" data-testid="cat" disabled={!!blocker || busy} onClick={() => tapIncome(k)}>{strings.qaIncomeKinds[k]}</button>
              ))}
            </div>
          ) : cats.length === 0 && !orig?.categoryId ? <p class="muted">{t('qaNoCats')}</p> : (
            <>
              {orig?.categoryId && (
                <button type="button" class="btn" disabled={!!blocker || busy} onClick={keepCategory}>{t('qaKeepCat')}</button>
              )}
              <div class="qa-cats">
                {shown.map((c) => (
                  <button key={c.id} type="button" class="qa-cat" data-testid="cat" disabled={!!blocker || busy} onClick={() => tapCategory(c.id)}>
                    <span class="qa-cat-emoji" aria-hidden="true">{c.emoji}</span><span>{label(c)}</span>
                  </button>
                ))}
              </div>
              {cats.length > TOP && <button type="button" class="btn-quiet" onClick={() => setShowAll((v) => !v)}>{showAll ? t('qaLessCats') : t('qaMoreCats')}</button>}
            </>
          )}
        </section>
      )}
      {error && <p class="error" role="alert">{error}</p>}
    </main>
  );
}
