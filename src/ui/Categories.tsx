import { useRef, useState } from 'preact/hooks';
import type { Category } from '../core/types';
import { newId, save, state } from '../data/store';
import { t, strings } from './strings';

const DEFAULT_COLOR = '#21754c';
const DEFAULT_EMOJI = '🏷️';
type Editing = { id: string | null } | null;

export function Categories() {
  const s = state.value;
  const busyRef = useRef(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('');
  const [color, setColor] = useState(DEFAULT_COLOR);
  const [parentId, setParentId] = useState('');
  const [kind, setKind] = useState<Category['kind']>('expense');
  const [dedType, setDedType] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  const cats = s.categories;
  const live = cats.filter((c) => !c.archived);
  const mains = live.filter((c) => !c.parentId);
  const subsOf = (id: string) => live.filter((c) => c.parentId === id);
  const archived = cats.filter((c) => c.archived);
  const parentOf = (c: Category) => (c.parentId ? cats.find((p) => p.id === c.parentId) : undefined);
  // สีที่แสดง: หมวดย่อยใช้สีของหมวดหลักเสมอ
  const colorOf = (c: Category) => parentOf(c)?.color ?? c.color;

  const openForm = (c?: Category) => {
    setEditing({ id: c?.id ?? null }); setMsg(''); setError('');
    setName(c?.name ?? ''); setEmoji(c?.emoji ?? ''); setColor(c?.color ?? DEFAULT_COLOR);
    setParentId(c?.parentId ?? ''); setKind(c?.kind ?? 'expense'); setDedType(c?.deductionType ?? '');
  };

  async function run(fn: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try { await fn(); } catch { setError(t('ctErr')); } finally { busyRef.current = false; setBusy(false); }
  }

  const submit = () => {
    const n = name.trim();
    if (!n) { setMsg(t('ctBadName')); return; }
    if (!editing) return;
    setMsg('');
    const existing = editing.id ? cats.find((c) => c.id === editing.id) : undefined;
    const parent = parentId ? cats.find((c) => c.id === parentId) : undefined;
    return run(async () => {
      const row: Category = {
        ...(existing ?? { id: newId() }),
        name: n, emoji: emoji.trim() || DEFAULT_EMOJI,
        kind: parent?.kind ?? kind,
        color: parent ? parent.color : color,
        ...(parent ? { parentId: parent.id } : {}),
      } as Category;
      if (!parent) delete row.parentId;
      if (dedType) row.deductionType = dedType; else delete row.deductionType;
      await save('categories', row);
      // เปลี่ยนสีหมวดหลัก → หมวดย่อยตามสีนั้น
      if (existing && !parent && existing.color !== row.color) {
        for (const c of cats.filter((x) => x.parentId === existing.id && x.color !== row.color)) await save('categories', { ...c, color: row.color });
      }
      setEditing(null);
    });
  };

  const setArchived = (c: Category, value: boolean) => run(async () => {
    await save('categories', { ...c, archived: value });
    if (value && !c.parentId) for (const sub of cats.filter((x) => x.parentId === c.id && !x.archived)) await save('categories', { ...sub, archived: true });
  });

  const editingExisting = editing?.id ? cats.find((c) => c.id === editing.id) : undefined;
  const isSub = !!parentId;
  const row = (c: Category, sub: boolean) => (
    <div key={c.id} class={`row${sub ? ' cat-sub' : ''}`}>
      <span><span class="swatch" style={{ background: colorOf(c) }} aria-hidden="true" /> <span aria-hidden="true">{c.emoji}</span> <strong>{c.name}</strong>
        <span class="muted small"> · {strings.ctKinds[c.kind]}</span></span>
      <span class="qa-chips">
        {c.archived
          ? <button type="button" class="btn-quiet" disabled={busy} onClick={() => setArchived(c, false)}>{t('ctRestore')}</button>
          : <>
            <button type="button" class="btn-quiet" disabled={busy} onClick={() => openForm(c)}>{t('ctEdit')}</button>
            <button type="button" class="btn-quiet" disabled={busy} onClick={() => setArchived(c, true)}>{t('ctArchive')}</button>
          </>}
      </span>
    </div>
  );

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('ctTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('ctClose')}>✕</a>
      </div>
      {live.length === 0 && <p class="muted">{t('ctEmpty')}</p>}
      <div class="rows">
        {mains.map((m) => [row(m, false), ...subsOf(m.id).map((c) => row(c, true))])}
        {live.filter((c) => c.parentId && !mains.some((m) => m.id === c.parentId)).map((c) => row(c, true))}
      </div>

      {editing ? (
        <section class="qa-panel" aria-label={editing.id ? t('ctEditing') : t('ctAdd')}>
          <label class="field">{t('ctName')}
            <input type="text" autoComplete="off" value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          </label>
          <label class="field">{t('ctEmoji')}
            <input type="text" autoComplete="off" value={emoji} onInput={(e) => setEmoji((e.currentTarget as HTMLInputElement).value)} />
          </label>
          {!editing.id && (
            <label class="field">{t('ctParent')}
              <select value={parentId} onChange={(e) => setParentId((e.currentTarget as HTMLSelectElement).value)}>
                <option value="">{t('ctNoParent')}</option>
                {mains.map((m) => <option key={m.id} value={m.id}>{m.emoji} {m.name}</option>)}
              </select>
            </label>
          )}
          {!isSub && !editingExisting && (
            <label class="field">{t('ctKind')}
              <select value={kind} onChange={(e) => setKind((e.currentTarget as HTMLSelectElement).value as Category['kind'])}>
                <option value="expense">{strings.ctKinds.expense}</option>
                <option value="income">{strings.ctKinds.income}</option>
              </select>
            </label>
          )}
          {isSub
            ? <p class="muted small">{t('ctInherit')}</p>
            : (
              <label class="field">{t('ctColor')}
                <input type="color" value={color} onInput={(e) => setColor((e.currentTarget as HTMLInputElement).value)} />
              </label>
            )}
          <label class="field">{t('tx2CatLabel')}
            <select value={dedType} onChange={(e) => setDedType((e.currentTarget as HTMLSelectElement).value)}>
              <option value="">{t('tx2CatNone')}</option>
              {Object.entries(strings.tx2Types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {msg && <p class="muted small" role="status">{msg}</p>}
          {error && <p class="error" role="alert">{error}</p>}
          <button type="button" class="btn" disabled={busy} onClick={submit}>{t('ctSave')}</button>
          <button type="button" class="btn-quiet" disabled={busy} onClick={() => setEditing(null)}>{t('ctClose')}</button>
        </section>
      ) : (
        <p><button type="button" class="btn" disabled={busy} onClick={() => openForm()}>{t('ctAdd')}</button></p>
      )}
      {error && !editing && <p class="error" role="alert">{error}</p>}

      {archived.length > 0 && (
        <section>
          <h2 class="section-title">{t('ctArchived')}</h2>
          <div class="rows">{archived.map((c) => row(c, !!c.parentId))}</div>
        </section>
      )}
      <p><a class="btn-quiet" href="#/">{t('backHome')}</a></p>
    </main>
  );
}
