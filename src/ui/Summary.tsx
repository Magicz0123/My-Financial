import { useEffect } from 'preact/hooks';
import { state } from '../data/store';
import { portfolio, refreshPrices, stockEvents } from '../data/stocks';
import { SpendChart } from './SpendChart';
import { t } from './strings';
import { baht, signedBaht, signedPct } from './stockFmt';

/** หน้าสรุป: รายจ่ายตามหมวดของเดือน + การ์ดหุ้น */
export function Summary() {
  useEffect(() => { void refreshPrices(); }, []);
  const tot = portfolio.value.total;
  const has = stockEvents.value.some((e) => !e.deleted);
  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('pfSummaryTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>
      {state.value && <SpendChart s={state.value} />}
      {has ? (
        <a class="card card-col" href="#/stocks" data-testid="stock-card">
          <span class="muted small"><span aria-hidden="true">📈 </span>{t('pfTitle')}{tot.incomplete && <span class="badge badge-warn">{t('pfIncomplete')}</span>}</span>
          <span class="pf-big">{baht(tot.valueThb)}</span>
          <span>{t('pfTrueProfit')} <strong>{signedBaht(tot.gainThb)}</strong> <span>{signedPct(tot.pct)}</span></span>
          <span class="muted small">{t('pfSummaryHint')}</span>
        </a>
      ) : <p class="muted">{t('pfSummaryEmpty')}</p>}
      {has && <p><a class="btn-quiet" href="#/stocks/tax">{t('tx2Link')}</a></p>}
      <p><a class="btn-quiet" href="#/">{t('backHome')}</a></p>
    </main>
  );
}
