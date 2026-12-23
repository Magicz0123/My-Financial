import { useRef, useState } from 'preact/hooks';
import type { AppState, Category } from '../core/types';
import { newId, save, state } from '../data/store';
import { Icon } from './Icon';
import { navigate, route } from './router';
import { SubHead, useSubPageScroll } from './SubPage';
import { t, strings } from './strings';

const DEFAULT_COLOR = '#21754c';
const DEFAULT_EMOJI = '🏷️';
const HOME = '#/categories';
const hrefOf = (id: string) => `${HOME}/${encodeURIComponent(id)}`;

/** #/categories = ตารางไอคอน; #/categories/<id> = หมวดนั้นและหมวดย่อย; #/categories/new?parent=<id> = เพิ่มหมวด */
export function Categories() {
  const s = state.value;
  const path = route.value;
  useSubPageScroll(path, HOME);
  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;
  if (!path.startsWith(HOME + '/')) return <Grid s={s} />;

  const [raw, query] = path.slice(HOME.length + 1).split('?');
  const id = decodeURIComponent(raw);
  const c = s.categories.find((x) => x.id === id);
  const parentId = c ? c.parentId : new URLSearchParams(query ?? '').get('parent') ?? undefined;
  const parent = s.categories.find((x) => x.id === parentId);
  const back = parent ? hrefOf(parent.id) : HOME;
  return (
    <main class="page">
      <SubHead title={c ? c.name : id === 'new' ? t('ctAdd') : t('ctTitle')} back={back} backLabel={t('ctBack')} />
      {c || id === 'new' ? <Editor key={path} s={s} c={c} parentId={parent?.id ?? ''} /> : <p class="muted">{t('ctNotFound')}</p>}
    </main>
  );
}

function Tile({ c, color, note }: { c: Category; color: string; note?: string }) {
  return (
    <a class="cat-tile" href={hrefOf(c.id)}>
      <span class="cat-emoji" style={{ borderColor: color }} aria-hidden="true">{c.emoji}</span>
      <span>{c.name}</span>
      {note && <small>{note}</small>}
    </a>
  );
}

function Grid({ s }: { s: AppState }) {
  const cats = s.categories;
  const live = cats.filter((c) => !c.archived);
  // หมวดย่อยที่หมวดหลักหายหรือถูกเก็บไปแล้ว แสดงเป็นไอคอนของตัวเอง ไม่ให้หาไม่เจอ
  const tops = live.filter((c) => !c.parentId || !live.some((m) => m.id === c.parentId));
  const archived = cats.filter((c) => c.archived);
  const colorOf = (c: Category) => cats.find((p) => p.id === c.parentId)?.color ?? c.color;
  const tile = (c: Category) => {
    const n = live.filter((x) => x.parentId === c.id).length;
    return <Tile key={c.id} c={c} color={colorOf(c)} note={n ? t('ctSubCount', n) : undefined} />;
  };
  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('ctTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('ctClose')}>✕</a>
      </div>
      {live.length === 0 && <p class="muted">{t('ctEmpty')}</p>}
      {(['expense', 'income'] as const).map((k) => {
        const list = tops.filter((c) => c.kind === k);
        return list.length > 0 && (
          <section key={k}>
            <h2 class="section-title">{strings.ctKinds[k]}</h2>
            <div class="cat-grid">{list.map(tile)}</div>
          </section>
        );
      })}
      <p><a class="btn" href={`${HOME}/new`}>{t('ctAdd')}</a></p>
      {archived.length > 0 && (
        <details class="folded">
          <summary>{t('ctArchived')}</summary>
          <div class="cat-grid">{archived.map(tile)}</div>
        </details>
      )}
    </main>
  );
}

function Editor({ s, c, parentId: parent0 }: { s: AppState; c?: Category; parentId: string }) {
  const cats = s.categories;
  const live = cats.filter((x) => !x.archived);
  const mains = live.filter((x) => !x.parentId);
  const subs = c ? live.filter((x) => x.parentId === c.id) : [];
  const busyRef = useRef(false);
  const [name, setName] = useState(c?.name ?? '');
  const [emoji, setEmoji] = useState(c?.emoji ?? '');
  const [color, setColor] = useState(c?.color ?? DEFAULT_COLOR);
  const [parentId, setParentId] = useState(parent0);
  const [kind, setKind] = useState<Category['kind']>(c?.kind ?? 'expense');
  const [dedType, setDedType] = useState(c?.deductionType ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const here = route.peek();

  async function run(fn: () => Promise<void>, to?: string) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      await fn();
      if (to && route.peek() === here) navigate(to); // ผู้ใช้ไปหน้าอื่นแล้ว ไม่ดึงกลับ
    } catch { setError(t('ctErr')); } finally { busyRef.current = false; setBusy(false); }
  }

  const submit = () => {
    const n = name.trim();
    if (!n) { setMsg(t('ctBadName')); return; }
    setMsg('');
    const parent = parentId ? cats.find((x) => x.id === parentId) : undefined;
    return run(async () => {
      const row: Category = {
        ...(c ?? { id: newId() }),
        name: n, emoji: emoji.trim() || DEFAULT_EMOJI,
        kind: parent?.kind ?? kind,
        color: parent ? parent.color : color,
        ...(parent ? { parentId: parent.id } : {}),
      } as Category;
      if (!parent) delete row.parentId;
      if (dedType) row.deductionType = dedType; else delete row.deductionType;
      await save('categories', row);
      // เปลี่ยนสีหมวดหลัก → หมวดย่อยตามสีนั้น
      if (c && !parent && c.color !== row.color) {
        for (const x of cats.filter((y) => y.parentId === c.id && y.color !== row.color)) await save('categories', { ...x, color: row.color });
      }
    }, parent ? hrefOf(parent.id) : HOME);
  };

  const setArchived = (x: Category, value: boolean) => run(async () => {
    await save('categories', { ...x, archived: value });
    if (value && !x.parentId) for (const sub of cats.filter((y) => y.parentId === x.id && !y.archived)) await save('categories', { ...sub, archived: true });
  }, value ? (parent0 ? hrefOf(parent0) : HOME) : undefined);

  if (c?.archived) {
    return (
      <section class="panel">
        <p class="muted">{t('ctIsArchived')}</p>
        {error && <p class="error" role="alert">{error}</p>}
        <button type="button" class="btn" disabled={busy} onClick={() => setArchived(c, false)}>{t('ctRestore')}</button>
      </section>
    );
  }
  return (
    <>
      {c && !c.parentId && (
        <section>
          <h2 class="section-title">{t('ctSubs')}</h2>
          <div class="cat-grid">
            {subs.map((x) => <Tile key={x.id} c={x} color={c.color} />)}
            <a class="cat-tile" href={`${HOME}/new?parent=${encodeURIComponent(c.id)}`}>
              <span class="cat-emoji" aria-hidden="true"><Icon name="plus" /></span><span>{t('ctAddSub')}</span>
            </a>
          </div>
        </section>
      )}
      <section class="panel" aria-label={c ? t('ctEditing') : t('ctAdd')}>
        <label class="field">{t('ctName')}
          <input type="text" autoComplete="off" value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="field">{t('ctEmoji')}
          <input type="text" autoComplete="off" value={emoji} onInput={(e) => setEmoji((e.currentTarget as HTMLInputElement).value)} />
        </label>
        {!c && (
          <label class="field">{t('ctParent')}
            <select value={parentId} onChange={(e) => setParentId((e.currentTarget as HTMLSelectElement).value)}>
              <option value="">{t('ctNoParent')}</option>
              {mains.map((m) => <option key={m.id} value={m.id}>{m.emoji} {m.name}</option>)}
            </select>
          </label>
        )}
        {!c && !parentId && (
          <label class="field">{t('ctKind')}
            <select value={kind} onChange={(e) => setKind((e.currentTarget as HTMLSelectElement).value as Category['kind'])}>
              <option value="expense">{strings.ctKinds.expense}</option>
              <option value="income">{strings.ctKinds.income}</option>
            </select>
          </label>
        )}
        {parentId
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
        {c && <button type="button" class="btn-quiet" disabled={busy} onClick={() => setArchived(c, true)}>{t('ctArchive')}</button>}
      </section>
    </>
  );
}
