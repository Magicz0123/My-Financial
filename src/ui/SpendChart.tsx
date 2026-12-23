import { useState } from 'preact/hooks';
import { formatBaht } from '../core/money';
import { spendByCategory } from '../core/spend';
import { addDays, bkkDate, monthKey, monthStart, nextMonthKey } from '../core/time';
import type { AppState, Category } from '../core/types';
import { Icon } from './Icon';
import { strings, t } from './strings';

/* สีสำรองเมื่อหมวดหลักหลายหมวดตั้งสีซ้ำกัน (ชุดที่แยกออกจากกันได้แม้ตาบอดสี) */
const SPARE = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const REST = 'var(--cat-other)';
const MAX_SLICES = 7; // เกินนี้รวมก้อนเล็กเป็น "อื่นๆ"
const GAP = 0.8; // ช่องว่างระหว่างก้อน (หน่วย: ร้อยละของวง)

/** สีผูกกับหมวด ไม่ผูกกับอันดับ: เปลี่ยนเดือนแล้วหมวดเดิมยังสีเดิม */
function colorsOf(categories: Category[]): Map<string, string> {
  const out = new Map<string, string>(), used = new Set<string>();
  const clash: string[] = [];
  for (const c of categories) {
    if (c.parentId || c.kind !== 'expense') continue;
    const own = c.color?.toLowerCase();
    if (own && !used.has(own)) { used.add(own); out.set(c.id, own); } else clash.push(c.id);
  }
  for (const id of clash) { const free = SPARE.find((x) => !used.has(x)); if (free) used.add(free); out.set(id, free ?? REST); }
  return out;
}

const monthText = (key: string) => { const [y, m] = key.split('-').map(Number); return `${strings.monthShort[m - 1]} ${y + 543}`; };
const pctText = (p: number) => (p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`);

/** กราฟวงกลมรายจ่ายตามหมวดหลัก + รายการตัวเลขชุดเดียวกัน แตะก้อนหรือแถวเพื่อดูยอดกลางวง */
export function SpendChart({ s }: { s: AppState }) {
  const thisMonth = monthKey(bkkDate(new Date()));
  const [month, setMonth] = useState(thisMonth);
  const [picked, setPicked] = useState<string | null>(null);
  const go = (m: string) => { setMonth(m); setPicked(null); };

  const { total, rows } = spendByCategory(s, month);
  const colors = colorsOf(s.categories);
  const special: Record<string, string> = { none: t('smNoCat'), fee: t('smFee'), adjust: t('smAdjust') };
  const nameOf = (k: string) => special[k] ?? s.categories.find((c) => c.id === k)?.name ?? t('smNoCat');
  const emojiOf = (k: string) => s.categories.find((c) => c.id === k)?.emoji ?? '';

  const plus = rows.filter((r) => r.amount > 0); // คืนเงินมากกว่าใช้: ไม่มีก้อนในวง แต่ยังอยู่ในรายการ
  const sum = plus.reduce((a, r) => a + r.amount, 0);
  const share = (v: number) => (v / sum) * 100;
  const big = plus.length > MAX_SLICES ? plus.slice(0, MAX_SLICES - 1) : plus;
  const rest = plus.slice(big.length);
  const inRest = new Set(rest.map((r) => r.key));
  const colorOf = (k: string) => (inRest.has(k) ? REST : colors.get(k) ?? REST);
  const slices = [...big.map((r) => ({ key: r.key, p: share(r.amount) })), ...(rest.length ? [{ key: '', p: share(rest.reduce((a, r) => a + r.amount, 0)) }] : [])];

  const sel = rows.find((r) => r.key === picked);
  const pick = (k: string) => setPicked((c) => (c === k ? null : k));
  const isOn = (k: string) => !sel || (k === '' ? inRest.has(sel.key) : k === sel.key);
  let from = 0;

  return (
    <section class="panel spend" aria-labelledby="sm-h">
      <h2 id="sm-h" class="section-title">{t('smTitle')}</h2>
      <div class="month-nav">
        <button type="button" class="icon-btn" aria-label={t('smPrev')} onClick={() => go(monthKey(addDays(monthStart(month), -1)))}><Icon name="left" /></button>
        <strong aria-live="polite">{monthText(month)}</strong>
        <button type="button" class="icon-btn" aria-label={t('smNext')} disabled={month >= thisMonth} onClick={() => go(nextMonthKey(month))}><Icon name="right" /></button>
      </div>
      {rows.length === 0 ? <p class="muted spend-empty">{t(month === thisMonth ? 'smEmptyNow' : 'smEmpty')}</p> : (
        <>
          <div class="donut">
            <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
              <circle cx="60" cy="60" r="48" fill="none" stroke="var(--track)" stroke-width="16" />
              {slices.map((x) => {
                const start = from; from += x.p;
                const gap = slices.length > 1 ? Math.min(GAP, x.p / 2) : 0;
                return (
                  <circle key={x.key || 'rest'} class={`slice ${isOn(x.key) ? '' : 'dim'}`} cx="60" cy="60" r="48" fill="none" pathLength={100}
                    stroke={x.key ? colorOf(x.key) : REST} stroke-width="16" stroke-dasharray={`${x.p - gap} ${100 - x.p + gap}`} stroke-dashoffset={-(start + gap / 2)}
                    transform="rotate(-90 60 60)" onClick={() => { if (x.key) pick(x.key); }} />
                );
              })}
            </svg>
            <p class="donut-mid" data-testid="spend-center" role="status">
              <span class="muted small">{sel ? nameOf(sel.key) : t('smTotal')}</span>
              <strong>{formatBaht(sel ? sel.amount : total)}</strong>
            </p>
          </div>
          <ul class="spend-list">
            {rows.map((r) => (
              <li key={r.key}>
                <button type="button" data-testid="spend-row" aria-pressed={sel?.key === r.key} onClick={() => pick(r.key)}>
                  <i style={{ background: r.amount > 0 ? colorOf(r.key) : 'transparent' }} aria-hidden="true" />
                  <span class="list-main">{emojiOf(r.key) && `${emojiOf(r.key)} `}{nameOf(r.key)}</span>
                  <span class="muted small">{r.amount > 0 ? pctText(share(r.amount)) : '–'}</span>
                  <span class="num">{formatBaht(r.amount)}</span>
                </button>
              </li>
            ))}
          </ul>
          <p class="muted small">{t('smNote')}</p>
        </>
      )}
    </section>
  );
}
