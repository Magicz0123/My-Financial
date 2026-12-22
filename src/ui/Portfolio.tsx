import { useEffect, useRef, useState } from 'preact/hooks';
import { dailyRate, ledger, portfolio, prices, pricesError, refreshPrices, setManualPrice, stockEvents, usdThbEffective } from '../data/stocks';
import { isPriceStale } from '../stocks/staleness';
import { add, isZero, mul, q } from '../stocks/num';
import type { Part, PortfolioRow } from '../stocks/portfolio';
import { tradeView } from '../stocks/tradeView';
import type { Q, StockEvent } from '../stocks/types';
import { strings, t } from './strings';
import { label, NUM } from './stockForm';
import { baht, exact, num, priceAtLabel, signedBaht, signedPct, thaiShort } from './stockFmt';

export const REFRESH_MS = 15 * 60 * 1000;

let figSeq = 0;
/** ตัวเลขที่แตะแล้วเห็นค่าเต็ม: ปุ่ม aria-expanded/aria-controls ชี้ไปที่ข้อความค่าเต็ม (role=status) */
export function Fig({ a, text, class: cls }: { a: Q; text: string; class?: string }) {
  const [open, setOpen] = useState(false);
  const [id] = useState(() => `fig-${++figSeq}`);
  return (
    <>
      <button type="button" class={`fig ${cls ?? ''}`} aria-label={t('pfExactAria', text)} aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>{text}</button>
      <span id={id} role="status" class="fig-exact small muted">{open ? t('pfExact', exact(a)) : ''}</span>
    </>
  );
}

function PartCard({ name, p, extra }: { name: string; p: Part; extra?: string }) {
  return (
    <li class="pf-part">
      <span class="pf-part-name">{name}{p.incomplete && <span class="badge badge-warn">{t('pfIncomplete')}</span>}</span>
      <Fig a={p.valueThb} text={baht(p.valueThb)} />
      <span class="small">
        <Fig a={p.gainThb} text={signedBaht(p.gainThb)} /> <span>{signedPct(p.pct)}</span>
      </span>
      {extra && <span class="small muted">{extra}</span>}
    </li>
  );
}

function Holding({ row, now }: { row: PortfolioRow; now: Date }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const p = prices.value[row.symbol];
  const needsManual = !p || isPriceStale(p.at, now);
  const us = row.market === 'US';
  const thManual = row.market === 'TH' && needsManual; // หุ้นไทยดึงราคาเองไม่ได้: ช่องกรอกขึ้นเลย
  const cur = us ? 'USD' : 'บาท';
  const save = () => {
    if (!setManualPrice(row.symbol, text)) { setErr(t('pfManualBad')); return; }
    setErr(''); setEditing(false); setText('');
  };
  const usd = us && p ? (() => { try { return mul(row.shares, q(p.price)); } catch { return null; } })() : null;
  return (
    <li class="pf-row" data-testid={`pf-row-${row.symbol}`}>
      <div class="pf-row-head">
        <strong>{row.symbol}</strong> <span class="badge">{row.market}</span>
        {(row.incomplete || row.valueThb === undefined) && <span class="badge badge-warn">{t('pfIncomplete')}</span>}
      </div>
      <p class="small muted pf-line">
        <span>{t('pfShares', num(row.shares, 4))}</span>
        <span>{t('pfAvgCost', `${num(row.avgCostNative)} ${cur}`)}</span>
      </p>
      {p ? (
        <p class="small muted pf-line">
          <span title={p.price}>{t('pfLastPrice', `${num(q(p.price))} ${cur}`)}</span>
          <span>{priceAtLabel(p.at, now)}{p.source === 'manual' && ` ${t('pfManualTag')}`}</span>
        </p>
      ) : <p class="small muted">{t('pfNoPrice')}</p>}
      {row.valueThb !== undefined && (
        <p class="pf-line">
          <span>{t('pfValue', '')}<Fig a={row.valueThb} text={baht(row.valueThb)} />{usd && <span class="small muted"> ≈ ${num(usd)}</span>}</span>
          {row.gainThb !== undefined && <span><Fig a={row.gainThb} text={signedBaht(row.gainThb)} /> <span>{signedPct(row.pct)}</span></span>}
        </p>
      )}
      {p && needsManual && <p class="small" style={{ color: 'var(--warn)' }}>{t('pfPriceStale')}</p>}
      {thManual && <p class="small muted">{t('pfThManualNote')}</p>}
      {needsManual && !thManual && !editing && <button type="button" class="btn-quiet" onClick={() => setEditing(true)}>{t('pfManualPrice')}</button>}
      {(editing || thManual) && (
        <div class="fieldwrap">
          <label class="field">{t('pfManualLabel', row.symbol)}
            <input type="text" inputMode="decimal" autoComplete="off" value={text} aria-invalid={err ? 'true' : undefined}
              onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
          </label>
          {err && <span class="error small" role="alert">{err}</span>}
          <div class="qa-chips">
            <button type="button" class="btn" onClick={save}>{t('pfManualSave')}</button>
            {!thManual && <button type="button" class="btn-quiet" onClick={() => { setEditing(false); setErr(''); }}>{t('pfManualCancel')}</button>}
          </div>
        </div>
      )}
    </li>
  );
}

function detailOf(e: StockEvent): string {
  const r = e as unknown as Record<string, string | undefined>;
  return NUM[e.kind].filter((k) => r[k] !== undefined && r[k] !== '').map((k) => `${label(k)} ${r[k]}`).join(' · ');
}

const posRate = (v: string | null | undefined): Q | null => {
  if (!v) return null;
  try { const x = q(v); return x.n > 0n ? x : null; } catch { return null; }
};

/** ซื้อ/ขาย: จำนวนหุ้น × ราคาต่อหุ้น, มูลค่าก่อนค่าธรรมเนียม, ค่าธรรมเนียม, จ่ายจริง/รับจริง และเป็นบาท (แสดงผลเท่านั้น แตะดูค่าเต็ม) */
function TradeLines({ e }: { e: StockEvent }) {
  const rate = e.market === 'TH' ? null : posRate(e.rate) ?? posRate(dailyRate(e.date));
  const v = tradeView(e, rate);
  if (!v) return null;
  const c = strings.curName[v.cur];
  const fc = strings.curName[v.feeCur];
  return (
    <div class="small muted pf-hist-trade" data-testid="pf-hist-trade">
      <p>
        {t('pfHistShares', num(v.shares, 4))}
        {v.perShare ? <Fig a={v.perShare} text={`${num(v.perShare)} ${c}`} /> : '—'} {t('pfHistPerShare')}
      </p>
      {v.value && <p>{t('pfHistValue')} <Fig a={v.value} text={`${num(v.value)} ${c}`} /></p>}
      <p>{t('pfHistFees')} <Fig a={v.fees} text={`${num(v.fees)} ${fc}`} /></p>
      {v.total && (
        <p>
          {t(e.kind === 'buy' ? 'pfHistPaid' : 'pfHistReceived')} <Fig a={v.total} text={`${num(v.total)} ${c}`} />
          {v.cur === 'USD' && v.thb && <> {t('pfHistThb')}<Fig a={v.thb} text={baht(v.thb)} /></>}
        </p>
      )}
    </div>
  );
}

function History() {
  const list = stockEvents.value.filter((e) => !e.deleted)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  if (list.length === 0) return <p class="muted">{t('pfHistoryEmpty')}</p>;
  return (
    <ul class="rows">
      {list.map((e) => {
        const trade = tradeView(e, null) !== null; // ซื้อ/ขายที่มีจำนวนหุ้น: แสดงแบบต่อหุ้น + ยอดรวม
        return (
          <li key={e.id} class="pf-hist-item">
            <a class="row pf-hist" data-testid="pf-hist" href={`#/stocks/edit/${e.id}`} aria-label={`${t('pfHistoryEdit')} ${thaiShort(e.date)} ${strings.siKinds[e.kind]}`}>
              <span>
                <strong>{strings.siKinds[e.kind] ?? e.kind}</strong>{e.symbol ? ` ${e.symbol}` : ''}<br />
                <span class="small muted">{thaiShort(e.date)}{!trade && detailOf(e) && ` · ${detailOf(e)}`}</span>
              </span>
              <span aria-hidden="true">✎</span>
            </a>
            {trade && <TradeLines e={e} />}
          </li>
        );
      })}
    </ul>
  );
}

export function Portfolio() {
  const [tab, setTab] = useState<'pf' | 'hist'>('pf');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // ดึงราคาตอนเปิด และทุก 15 นาทีระหว่างหน้านี้เปิดอยู่ (เลิกจับเวลาเมื่อออกจากหน้า)
  useEffect(() => {
    void refreshPrices();
    const id = setInterval(() => { void refreshPrices(); }, REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  const manualRefresh = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await refreshPrices(); } finally { busyRef.current = false; setBusy(false); }
  };

  const now = new Date();
  const p = portfolio.value;
  const tot = p.total;
  const events = stockEvents.value;
  const usdLeft = ledger.value.usdLots.reduce((a, l) => add(a, l.usdLeft), q(0));
  const fx = usdThbEffective.value;
  const holdsUsd = p.rows.some((r) => r.market === 'US') || !isZero(usdLeft);
  const noRate = fx === null && holdsUsd;
  const rateEst = fx?.estimated && holdsUsd ? fx.date : null; // ใช้เรทปิดรายวันล่าสุดแทนเรทปัจจุบัน
  const missingPrice = [...p.stale, ...(noRate ? ['USD/THB'] : [])];
  const incomplete = tot.incomplete || missingPrice.length > 0 || p.incompleteCost.length > 0;
  const warns = ledger.value.warnings;
  const staleHeld = p.rows.some((r) => { const pp = prices.value[r.symbol]; return !!pp && isPriceStale(pp.at, now); });

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('pfTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>

      <div class="qa-chips">
        <a class="btn-quiet" href="#/stocks/inbox">{t('pfUpload')}</a>
        <a class="btn-quiet" href="#/stocks/new">{t('pfAdd')}</a>
        <a class="btn-quiet" href="#/stocks/tax">{t('tx2Link')}</a>
      </div>

      <div class="pf-tabs" role="group">
        <button type="button" class="qa-tab" aria-pressed={tab === 'pf'} onClick={() => setTab('pf')}>{t('pfTabPortfolio')}</button>
        <button type="button" class="qa-tab" aria-pressed={tab === 'hist'} onClick={() => setTab('hist')}>{t('pfTabHistory')}</button>
      </div>

      {tab === 'hist' ? <History /> : (
        <>
          {pricesError.value && <p class="muted small" role="status">{t('pfPricesError')}</p>}

          <section class="hero pf-hero" aria-labelledby="pf-value-l">
            <p id="pf-value-l" class="hero-label">{t('pfTotalValue')}{tot.incomplete && <span class="badge badge-warn">{t('pfIncomplete')}</span>}</p>
            <p class="pf-big" data-testid="pf-value"><Fig a={tot.valueThb} text={baht(tot.valueThb)} /></p>
            {staleHeld && <p class="small" data-testid="pf-stale-hint" style={{ color: 'var(--warn)' }}>{t('pfStaleHint')}</p>}
            <p class="hero-label">{t('pfTrueProfit')}</p>
            <p class="pf-gain">
              <span data-testid="pf-gain"><Fig a={tot.gainThb} text={signedBaht(tot.gainThb)} /></span>{' '}
              <span data-testid="pf-pct">{tot.pct ? <Fig a={mul(tot.pct, q(100))} text={signedPct(tot.pct)} /> : '—'}</span>
            </p>
            <p class="small muted">{t('pfExactHint')}</p>
          </section>

          {incomplete && (
            <section class="si-note" data-testid="pf-incomplete" role="status">
              <strong>{t('pfIncompleteTitle')}</strong>
              {missingPrice.length > 0 && <p class="small">{t('pfIncompleteNoPrice', missingPrice.join(', '))}</p>}
              {rateEst && <p class="small" data-testid="pf-rate-est">{t('pfRateEstimated', rateEst)}</p>}
              {p.incompleteCost.length > 0 && <p class="small">{t('pfIncompleteCost', p.incompleteCost.join(', '))}</p>}
              {!isZero(tot.excludedCostThb) && <p class="small">{t('pfIncompleteExcluded', baht(tot.excludedCostThb))}</p>}
              {missingPrice.length === 0 && p.incompleteCost.length === 0 && !rateEst && <p class="small">{t('pfIncompleteOther')}</p>}
            </section>
          )}

          <ul class="rows pf-split">
            <li class="row"><span>{t('pfFromPrice')}</span><span data-testid="pf-fromPrice"><Fig a={tot.fromPriceThb} text={signedBaht(tot.fromPriceThb)} /></span></li>
            <li class="row"><span>{t('pfFromFx')}</span><span data-testid="pf-fromFx"><Fig a={tot.fromFxThb} text={signedBaht(tot.fromFxThb)} /></span></li>
            <li class="row"><span>{t('pfRealized')}</span><span><Fig a={tot.realizedThb} text={signedBaht(tot.realizedThb)} /></span></li>
            <li class="row"><span>{t('pfDividends')}</span><span><Fig a={tot.dividendsNetThb} text={signedBaht(tot.dividendsNetThb)} /></span></li>
            <li class="row"><span>{t('pfFxRealized')}</span><span><Fig a={tot.fxRealizedThb} text={signedBaht(tot.fxRealizedThb)} /></span></li>
          </ul>

          <h2 class="section-title">{t('pfPartsTitle')}</h2>
          <ul class="rows">
            <PartCard name={t('pfPartTh')} p={p.th} />
            <PartCard name={t('pfPartUs')} p={p.us} />
            <PartCard name={t('pfPartUsd')} p={p.usdCash} extra={t('pfUsdBalance', num(usdLeft))} />
          </ul>

          <h2 class="section-title">{t('pfHoldings')}</h2>
          {p.rows.length === 0 ? <p class="muted">{t('pfNoHoldings')}</p> : (
            <ul class="rows">{p.rows.map((r) => <Holding key={r.market + r.symbol} row={r} now={now} />)}</ul>
          )}
          <button type="button" class="btn-quiet" disabled={busy} onClick={manualRefresh}>{t('pfRefresh')}</button>

          {warns.length > 0 && (
            <section data-testid="pf-warnings" aria-labelledby="pf-warn-h">
              <h2 id="pf-warn-h" class="section-title">{t('pfWarningsTitle')}</h2>
              <ul class="rows">
                {warns.map((w) => {
                  const e = events.find((x) => x.id === w.eventId);
                  return (
                    <li class="row pf-warn" key={w.eventId + w.code}>
                      <span class="small">
                        {e && <strong>{thaiShort(e.date)}{e.symbol ? ` ${e.symbol}` : ` ${strings.siKinds[e.kind] ?? ''}`}</strong>}<br />
                        {strings.pfWarn[w.code] ?? t('pfWarnOther', w.code)}
                      </span>
                      {e && <a class="btn-quiet" href={`#/stocks/edit/${e.id}`}>{t('pfWarnEdit')}</a>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
      <p><a class="btn-quiet" href="#/">{t('backHome')}</a></p>
    </main>
  );
}
