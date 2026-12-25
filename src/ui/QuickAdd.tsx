import { CatDot } from './CatDot';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { equalSplit, friendsByUsage } from '../core/friends';
import { formatBaht, parseBaht } from '../core/money';
import { bkkDate } from '../core/time';
import { usualWalletId } from '../core/wallets';
import { budgetWeek } from '../core/catBudget';
import type { AppState, Category, Satang, Split, Tx } from '../core/types';
import { DIVIDEND_TX } from '../data/dividends';
import { newId, save, saveTx, state } from '../data/store';
import { flash } from './flash';
import { BudgetHint, leftText } from './Budget';
import { Icon, type IconName } from './Icon';
import { navigate, route } from './router';
import { ScanButton } from './Scan';
import { strings, t } from './strings';
import { Kv } from './SubPage';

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
const MODES: [Mode, IconName, 'qaSplit' | 'qaFriendPaid' | 'qaSavingsSpend' | 'qaExtraSpend'][] = [
  ['split', 'users', 'qaSplit'], ['friend_paid', 'card', 'qaFriendPaid'], ['savings', 'wallet', 'qaSavingsSpend'], ['extra', 'star', 'qaExtraSpend'],
];
/** ตัวอักษรในวงกลม: พยัญชนะตัวแรก ข้ามสระหน้า (เ แ โ ใ ไ) */
export const initialOf = (name: string) => [...name.replace(/^[เแโใไ]+/, '')][0] ?? '?';

/** หมวดที่แตะได้ตอนจดรายจ่าย (หมวดที่มีหมวดย่อยให้เลือกที่หมวดย่อย) ใช้บ่อยขึ้นก่อน */
export function expenseCatsByUse(s: AppState): Category[] {
  const live = s.categories.filter((c) => !c.archived && c.kind === 'expense');
  const parents = new Set(live.map((c) => c.parentId).filter(Boolean));
  const uses = new Map<string, number>();
  for (const x of s.txs) if (!x.deleted && x.categoryId) uses.set(x.categoryId, (uses.get(x.categoryId) ?? 0) + 1);
  return live.filter((c) => !parents.has(c.id))
    .map((c, i) => ({ c, i, n: uses.get(c.id) ?? 0 }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map((x) => x.c);
}

/** หมวดย่อยแสดงชื่อหมวดหลักนำหน้า: ขึ้นบรรทัดใหม่หลัง › ได้ ชื่อยาวจึงไม่ดันปุ่มล้นจอ */
export function CatName({ s, c }: { s: AppState; c: Category }) {
  const p = c.parentId ? s.categories.find((x) => x.id === c.parentId) : undefined;
  return p ? <>{p.name}›<wbr />{c.name}</> : <>{c.name}</>;
}

export function QuickAdd() {
  const s = state.value;
  const query = new URLSearchParams(route.value.split('?')[1] ?? '');
  const editId = query.get('edit');
  const topupTo = editId ? null : query.get('to'); // มาจากหน้าเป้าหมาย: โอนเข้ากระเป๋านี้ เสร็จแล้วกลับไปหน้านั้น
  const orig = editId ? s?.txs.find((x) => x.id === editId && !x.deleted && EDITABLE_KINDS.includes(x.kind)) : undefined;
  const amountRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<Tab>(() => (topupTo ? 'transfer' : tabOf(orig)));
  const [modeState, setMode] = useState<Mode>(() => modeOf(orig));
  const busyRef = useRef(false);
  const [amountText, setAmountText] = useState(() => (orig ? bahtText(orig.amount) : /^[1-9]\d{0,12}$/.test(query.get('amount') ?? '') ? bahtText(Number(query.get('amount'))) : ''));
  const [date, setDate] = useState(() => orig?.date ?? bkkDate(new Date()));
  const [walletPick, setWalletPick] = useState<string | null>(orig?.walletId ?? null);
  const [toWallet, setToWallet] = useState<string | null>(orig?.toWalletId ?? topupTo);
  const [feeText, setFeeText] = useState(() => (orig?.fee ? bahtText(orig.fee) : ''));
  const [picked, setPicked] = useState<string[]>(() => orig?.splits?.map((x) => x.friendId) ?? []);
  const [custom, setCustom] = useState(() => !!orig?.splits?.length);
  const [customText, setCustomText] = useState<Record<string, string>>(() => Object.fromEntries((orig?.splits ?? []).map((x) => [x.friendId, bahtText(x.amount)])));
  const [fundPick, setFundPick] = useState<string | null>(orig?.kind === 'savings_spend' || orig?.kind === 'extra_spend' ? orig.walletId ?? null : null);
  const [paidBy, setPaidBy] = useState<string | null>(orig?.friendId ?? null);
  const [noteText, setNoteText] = useState(() => orig?.note ?? '');
  const [newName, setNewName] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const mode: Mode = tab === 'expense' ? modeState : 'normal';
  const changeTab = (k: Tab) => { setTab(k); setMode('normal'); setPicked([]); setCustom(false); setCustomText({}); setPaidBy(null); setFundPick(null); setError(''); };

  useEffect(() => { amountRef.current?.focus(); }, []);

  const wallets = useMemo(() => (s?.wallets ?? []).filter((w) => !w.archived), [s]);
  const friends = useMemo(() => (s ? friendsByUsage(s) : []), [s]);

  const lastWallet = useMemo(() => (s ? usualWalletId(s) : undefined), [s]);
  const cats = useMemo(() => (s ? expenseCatsByUse(s) : []), [s]);

  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  if (editId && !orig) return <main class="page"><p class="muted">{t('qaNotFound')}</p><a class="btn" href="#/tx">{t('txTitle')}</a></main>;

  const back = orig ? '#/tx' : topupTo ? '#/goal' : query.get('from') === 'close' ? '#/close' : '#/';
  const amount = parseBaht(amountText);
  const walletId = walletPick && wallets.some((w) => w.id === walletPick) ? walletPick : lastWallet;
  const nameOf = (id: string) => s.friends.find((f) => f.id === id)?.name ?? '';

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

  // งบแยกหมวด: บอกก่อนแตะว่าเหลือหรือจะเกินเท่าไร เฉพาะรายการที่กินงบของสัปดาห์นี้
  const today = bkkDate(new Date());
  const week = budgetWeek(s, new Date(), orig?.id);
  const counts = tab === 'expense' && mode !== 'savings' && mode !== 'extra' && date >= week.weekStart && date <= today;
  const mine = amount === null ? 0 : mode === 'split' ? amount - (splits ?? []).reduce((a, x) => a + x.amount, 0) : amount;
  const budgetFor = (c: Category) => (counts ? week.rows.find((r) => r.id === (c.parentId ?? c.id)) : undefined);
  async function commit(tx: Omit<Tx, 'id' | 'createdAt'>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError('');
    try {
      // แก้ไข: เขียนทับแถวเดิมด้วย id เดิม (ไม่สร้างรายการที่สอง) และคงชื่อร้านเดิม (โน้ตตามช่องโน้ต)
      await saveTx({
        ...tx, id: orig?.id ?? (tx.kind === 'transfer' && topupTo && query.get('div') ? DIVIDEND_TX : '') + newId(), createdAt: orig?.createdAt ?? new Date().toISOString(),
        ...(orig?.merchant ? { merchant: orig.merchant } : {}), ...(noteText.trim() ? { note: noteText.trim() } : {}),
      });
      const c = s!.categories.find((x) => x.id === tx.categoryId), r = c && budgetFor(c);
      if (c && r) flash(t('bgSaved', s!.categories.find((x) => x.id === r.id)?.name ?? c.name, leftText(r.used + mine, r.cap)));
      navigate(back);
      if (!orig) document.documentElement.scrollTop = 0; // หน้าแรก/เป้าหมายเริ่มจากบนสุด ไม่ค้างตำแหน่งของฟอร์ม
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
    setError(''); setNewName(''); setAddOpen(false);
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
        <a class="btn-quiet" href={back} aria-label={t('qaClose')}>✕</a>
      </div>

      {!orig && !topupTo && <ScanButton />}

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
        <div class="qa-modes" role="group" aria-label={t('qaHow')}>
          {MODES.map(([m, icon, key]) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => chooseMode(m)}>
              <span class="dot" aria-hidden="true"><Icon name={icon} /></span>{t(key)}
            </button>
          ))}
        </div>
      )}

      {tab === 'expense' && funds.length > 1 && walletSelect('qa-fund', fundId, setFundPick, t('qaFromWallet'), funds)}

      {tab === 'expense' && (mode === 'split' || mode === 'friend_paid') && (
        <fieldset class="panel qa-friends">
          <legend class="sr-only">{t('qaFriends')}</legend>
          <p class="section-title" aria-hidden="true">{t(mode === 'split' ? 'qaSplitWith' : 'qaPaidBy')}</p>
          <div class="people">
            {friends.map((f) => (
              <label key={f.id} class="person">
                {mode === 'split'
                  ? <input type="checkbox" checked={picked.includes(f.id)} onChange={() => toggleFriend(f.id)} />
                  : <input type="radio" name="qa-paidby" checked={paidBy === f.id} onChange={() => setPaidBy(f.id)} />}
                <i aria-hidden="true">{initialOf(f.name)}</i><span>{f.name}</span>
              </label>
            ))}
            {!addOpen && <button type="button" class="person" onClick={() => setAddOpen(true)}><i aria-hidden="true">+</i><span>{t('qaNewFriendOpen')}</span></button>}
          </div>
          {addOpen && (
            <div class="add-friend">
              <label class="field">{t('qaNewFriend')}
                <input type="text" autoComplete="off" value={newName} onInput={(e) => setNewName((e.currentTarget as HTMLInputElement).value)} />
              </label>
              <button type="button" class="btn-quiet" onClick={() => void addFriend()}>{t('qaAddFriend')}</button>
            </div>
          )}
          {mode === 'split' && picked.length > 0 && (
            <div class="pf-tabs" role="group" aria-label={t('qaSplit')}>
              <button type="button" class="qa-tab" aria-pressed={!custom} onClick={() => setCustom(false)}>{t('qaEqual')}</button>
              <button type="button" class="qa-tab" aria-pressed={custom} onClick={() => setCustom(true)}>{t('qaCustom')}</button>
            </div>
          )}
          {mode === 'split' && custom && friends.filter((f) => picked.includes(f.id)).map((f) => (
            <label key={f.id} class="field">{t('qaFriendAmount', f.name)}
              <input type="text" inputMode="decimal" autoComplete="off" value={customText[f.id] ?? ''}
                onInput={(e) => { const v = (e.currentTarget as HTMLInputElement).value; setCustomText((c) => ({ ...c, [f.id]: v })); }} />
            </label>
          ))}
          {amount !== null && mode === 'split' && splits && (
            <div class="qa-share" data-testid="qa-share">
              <Kv k={t('qaMyShare')}><strong>{formatBaht(amount - splits.reduce((a, x) => a + x.amount, 0))}</strong></Kv>
              {splits.map((x) => <Kv key={x.friendId} k={nameOf(x.friendId)}>{formatBaht(x.amount)}</Kv>)}
            </div>
          )}
          {amount !== null && mode === 'friend_paid' && paidBy && (
            <div class="qa-share" data-testid="qa-share"><Kv k={t('qaOwe', nameOf(paidBy))}><strong>{formatBaht(amount)}</strong></Kv></div>
          )}
        </fieldset>
      )}

      <label class="field qa-note">{t('ntLabel')}
        <input type="text" maxLength={200} autoComplete="off" placeholder={t('ntEg')} value={noteText} onInput={(e) => setNoteText((e.currentTarget as HTMLInputElement).value)} />
      </label>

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
                    <span class="qa-cat-emoji" aria-hidden="true"><CatDot color={c.color} /></span><span><CatName s={s} c={c} /><BudgetHint r={budgetFor(c)} more={mine} /></span>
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
