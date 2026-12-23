import { useState } from 'preact/hooks';
import { closedOf, closeStreak, missedYesterday, tomorrowBudget, withDay } from '../core/closeDay';
import { effectOf } from '../core/effects';
import { friendBalances } from '../core/friends';
import { taxReminder } from '../core/incomeTax';
import { formatBaht } from '../core/money';
import { monthStatus } from '../core/month';
import { bkkDate, firstMonthKey } from '../core/time';
import type { AppState, Tx } from '../core/types';
import { weekStatus } from '../core/week';
import { getConfig } from '../data/api';
import { online, outboxCount, saveSetting, state, stockInbox, syncError } from '../data/store';
import { AnimalScene } from './AnimalScene';
import { closedHref } from './CloseDay';
import { flash } from './flash';
import { CardIcon, Icon } from './Icon';
import { navigate } from './router';
import { otterMood, weekShare } from './sceneMood';
import { configVersion, Setup } from './Setup';
import { thaiShort } from './stockFmt';
import { strings, t } from './strings';
import { theme } from './theme';

export function FieldStrip() {
  return (
    <svg class="field-strip" viewBox="0 0 320 48" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path d="M0 14 C40 4 80 24 120 14 S200 4 240 14 S300 22 320 12 V48 H0Z" style={{ fill: 'var(--strip-1)' }} />
      <path d="M0 24 C40 14 80 34 120 24 S200 14 240 24 S300 32 320 22 V48 H0Z" style={{ fill: 'var(--strip-2)' }} />
      <path d="M0 34 C40 24 80 44 120 34 S200 24 240 34 S300 42 320 32 V48 H0Z" style={{ fill: 'var(--strip-3)' }} fill-opacity="0.85" />
    </svg>
  );
}

function dueText(dueDay: number, today: string): string {
  const diff = dueDay - Number(today.slice(8, 10));
  return diff > 0 ? t('dueIn', diff) : diff === 0 ? t('dueToday') : t('duePassed');
}

export function txTitle(tx: Tx, s: AppState): string {
  return tx.merchant || s.categories.find((c) => c.id === tx.categoryId)?.name || strings.txKind[tx.kind] || tx.kind;
}

function thaiDate(d: string): string {
  const [y, m, day] = d.split('-').map(Number);
  return t('dateTh', day, strings.monthShort[m - 1], y + 543);
}

export function syncText(): string {
  const n = outboxCount.value;
  return syncError.value && n > 0 ? t('syncError') : !online.value ? t('syncOffline') : n > 0 ? t('syncPending', n) : t('syncDone');
}

function SyncStatus() {
  return <p class="sync" role="status">{syncText()}</p>;
}

/** ลืมปิดเมื่อวาน: แตะครั้งเดียวปิดย้อนหลัง */
function MissedDay({ s, day, today }: { s: AppState; day: string; today: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = s.txs.filter((x) => x.date === day && !x.deleted);
  const byId = new Map(s.txs.map((x) => [x.id, x]));
  const spent = list.reduce((a, x) => a + effectOf(x, byId).dashExpense, 0);
  const close = async () => {
    setBusy(true); setError('');
    try {
      const next = withDay(closedOf(state.value!.settings.closedDays), day, true);
      await saveSetting('closedDays', next);
      flash(t('cdMissedDone', closeStreak(next, today)));
    } catch { setError(t('stErr')); setBusy(false); }
  };
  return (
    <>
      <button type="button" class="close-card" disabled={busy} onClick={close}>
        <span class="dot" aria-hidden="true"><Icon name="moon" /></span>
        <span><span>{t('cdMissed')}</span><small>{t('cdMissedHint', list.length, formatBaht(spent))}</small></span>
        <Icon name="right" />
      </button>
      {error && <p class="error" role="alert">{error}</p>}
    </>
  );
}

export function Home() {
  void configVersion.value; // ให้วาดใหม่หลัง Setup เสร็จ
  if (!getConfig()) return <Setup />;
  const s = state.value;
  if (!s) return <main class="page"><p class="muted">{t('loading')}</p></main>;

  const now = new Date();
  const today = bkkDate(now);
  // ก่อนวันเริ่มนับงบ: แสดงสถานะสงบ ไม่แสดงตัวเลขงบ
  const notStarted = today < s.settings.startDate;
  const w = weekStatus(s, now);
  const m = monthStatus(s, now);
  const bal = Object.values(friendBalances(s));
  const owedToMe = bal.reduce((a, b) => a + Math.max(b.net, 0), 0);
  const iOwe = bal.reduce((a, b) => a + Math.max(-b.net, 0), 0);
  const pending = s.pending.filter((p) => p.status === 'pending').length;
  const stockReview = stockInbox.value.filter((x) => x.status === 'review').length;
  const todays = s.txs.filter((x) => x.date === today && !x.deleted);
  const over = w.shown < 0;
  const closedDays = closedOf(s.settings.closedDays), closed = closedDays.includes(today), streak = closeStreak(closedDays, today);
  const missed = notStarted ? null : missedYesterday(s, now);
  const taxDue = taxReminder(s, today);
  const animals = theme.value === 'animals';
  const firstMonth = Number(firstMonthKey(s.settings.startDate).slice(5, 7));

  return (
    <main class="page home">
      {animals ? (
        <div class="home-bar">
          <span>{thaiDate(today)}</span>
          <SyncStatus />
          <a class="ib" href="#/settings" aria-label={t('menuSettings')}><Icon name="gear" /></a>
        </div>
      ) : <SyncStatus />}

      {notStarted ? (
        <section class="hero" aria-labelledby="hero-label">
          <p id="hero-label" class="hero-label">{t('homeStarts', thaiDate(s.settings.startDate))}</p>
          {animals ? <AnimalScene animal="otter" mood={{ cls: 'm-green', text: t('homeStartsLine') }} /> : <FieldStrip />}
          <p class="hero-week">{t('homeStartsLine')}</p>
        </section>
      ) : (
      <section class="hero" aria-labelledby="hero-label">
        <p id="hero-label" class="hero-label">{t('todayLeft')}</p>
        <p class={`hero-num ${over ? 'is-over' : w.color === 'orange' ? 'is-warn' : ''}`} data-testid="shown">{formatBaht(w.shown)}</p>
        <p class="hero-line">{over ? t('overLine', formatBaht(-w.shown)) : t('todayLine', formatBaht(w.spentToday), formatBaht(w.todayBudget))}</p>
        {animals && <p class={`pill pill-${w.color}`}>{t(w.color === 'red' ? 'pillOver' : w.color === 'orange' ? 'pillLow' : 'pillOk')}</p>}
        {animals ? <AnimalScene animal="otter" mood={closed ? { cls: 'm-green smile goldon', text: t('cdSayHome') } : otterMood(w.color)} /> : <FieldStrip />}
        {animals ? (
          <a class="week-card" href="#/budget">
            <p><span>{t('weekLeft', formatBaht(w.weekRemaining), w.daysLeft)}</span><Icon name="right" /></p>
            <div class={`meter meter-${w.color}`} aria-hidden="true" style={{ '--left': String(weekShare(w)) }}><i /></div>
          </a>
        ) : <a class="hero-week" href="#/budget">{t('weekLeft', formatBaht(w.weekRemaining), w.daysLeft)}<Icon name="right" /></a>}
      </section>
      )}

      {!notStarted && (
        <a class={`close-card ${closed ? '' : 'go'}`} href={closed ? closedHref(streak) : '#/close'}>
          <span class="dot" aria-hidden="true"><Icon name={closed ? 'check' : 'moon'} /></span>
          <span>{t(closed ? 'cdDone' : 'cdTitle')}<small>{closed ? t('cdCardDone', streak, formatBaht(tomorrowBudget(s, now))) : t('cdCard', todays.length)}</small></span>
          <Icon name="right" />
        </a>
      )}
      {missed && <MissedDay key={missed} s={s} day={missed} today={today} />}

      <section class="cards">
        {taxDue && <a class="card" href="#/tax"><CardIcon emoji="🌰" name="acorn" /><span>{t(taxDue.kind === 'year' ? 'txgRemindYear' : 'txgRemindHalf', taxDue.year + 543, thaiShort(taxDue.date), taxDue.days)}</span></a>}
        {(owedToMe > 0 || iOwe > 0) && (
          <a class="card" href="#/friends"><CardIcon emoji="👥" name="users" /><span>{t('friendsCard', formatBaht(owedToMe), formatBaht(iOwe))}</span></a>
        )}
        {m.unpaid.length > 0 && (
          <a class="card card-col" href="#/bills">
            <span class="card-head">{animals ? <CardIcon emoji="📅" name="cal" /> : <span aria-hidden="true">📅 </span>}{t('billsCard', m.unpaid.length, formatBaht(m.billsUnpaidEstimate))}</span>
            {m.unpaid.slice(0, 3).map((b) => (
              <span class="muted small" key={b.id}>{t('billRow', b.name, formatBaht(b.estimate), dueText(b.dueDay, today))}</span>
            ))}
          </a>
        )}
        {!notStarted && (
          <div class="card">
            <CardIcon emoji="💼" name="case" />
            <span>{m.started ? t('salaryLeft', formatBaht(m.remaining)) : t('salaryNotStarted', `1 ${strings.monthShort[firstMonth - 1]}`)}</span>
          </div>
        )}
        {pending > 0 && (
          <a class="card" href="#/pending"><CardIcon emoji="📥" name="inbox" /><span>{t('pendingCard', pending)}</span></a>
        )}
        {stockReview > 0 && (
          <a class="card" href="#/stocks/inbox"><CardIcon emoji="📈" name="chart" /><span>{t('siCard', stockReview)}</span></a>
        )}
      </section>

      <section aria-labelledby="today-h">
        <h2 id="today-h" class="section-title">{t('todayTxs')}</h2>
        {todays.length === 0 ? (
          <p class="muted">{t('noTxToday')}</p>
        ) : (
          <ul class="rows">
            {todays.map((x) => (
              <li class="row" key={x.id}>
                <span>{txTitle(x, s)}</span>
                <span class={x.kind === 'income' ? 'good' : ''}>{(x.kind === 'income' ? '+' : '') + formatBaht(x.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <nav class="cards" aria-label={t('menuTitle')}>
        {/* ธีมสีตามสัตว์: รายการ หุ้น เป้าหมาย อยู่ในแถบเมนูล่าง ตั้งค่าอยู่มุมบน */}
        {!animals && <a class="card" href="#/tx"><CardIcon emoji="🧾" name="list" /><span>{t('menuTx')}</span></a>}
        <a class="card" href="#/wallets"><CardIcon emoji="👛" name="wallet" /><span>{t('menuWallets')}</span></a>
        <a class="card" href="#/categories"><CardIcon emoji="🏷️" name="tag" /><span>{t('menuCategories')}</span></a>
        {!animals && <a class="card" href="#/stocks"><CardIcon emoji="📈" name="chart" /><span>{t('menuStocks')}</span></a>}
        {!animals && <a class="card" href="#/goal"><CardIcon emoji="🎯" name="flag" /><span>{t('tabGoal')}</span></a>}
        <a class="card" href="#/summary"><CardIcon emoji="📊" name="bars" /><span>{t('menuSummary')}</span></a>
        {!animals && <a class="card" href="#/settings"><CardIcon emoji="⚙️" name="gear" /><span>{t('menuSettings')}</span></a>}
      </nav>

      <button type="button" class="fab" aria-label={t('addTx')} onClick={() => navigate('#/add')}>{animals ? <Icon name="plus" /> : '+'}</button>
    </main>
  );
}
