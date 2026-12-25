import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { bkkDate, cmpText } from '../core/time';
import { checkedWarnings, costMethod, dailyRate, ledger, markChecked, openWarnings, portfolio, prices, pricesError, refreshPrices, setCostMethod, setManualPrice, stockEvents, uncheckAll, usdThbEffective } from '../data/stocks';
import { canCheck } from '../stocks/checked';
import { realizedAs, type CostMethod, type Ledger } from '../stocks/ledger';
import { isPriceStale } from '../stocks/staleness';
import { add, isZero, mul, q } from '../stocks/num';
import type { LotRow, Part, PortfolioRow } from '../stocks/portfolio';
import { tradeView } from '../stocks/tradeView';
import { portfolioXirr, xirrEndValue, type XirrResult } from '../stocks/xirr';
import type { Q, StockEvent } from '../stocks/types';
import { AnimalScene } from './AnimalScene';
import { Icon, type IconName } from './Icon';
import { route } from './router';
import { owlMood } from './sceneMood';
import { Kv, SubHead, useSubPageScroll } from './SubPage';
import { strings, t } from './strings';
import { label, NUM } from './stockForm';
import { baht, bkkTime, exact, num, priceAtLabel, signedBaht, signedPct, thaiShort } from './stockFmt';
import { theme } from './theme';

export const REFRESH_MS = 15 * 60 * 1000;

const HOME = '#/stocks';
const HOLD = '#/stocks/hold/';
const holdHref = (r: PortfolioRow) => `${HOLD}${r.market}/${encodeURIComponent(r.symbol)}`;
/** สีช่วยอ่านเท่านั้น เครื่องหมาย +/− อยู่ในข้อความเสมอ */
const tone = (a: Q | undefined) => (!a || isZero(a) ? '' : a.n < 0n ? 'is-down' : 'is-up');

function WarnRows({ list }: { list: Ledger['warnings'] }) {
  return (
    <ul class="rows">
      {list.map((w) => {
        const e = stockEvents.value.find((x) => x.id === w.eventId);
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
  );
}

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

/** สวิตช์วิธีคิดต้นทุน: FIFO (lot) | แบบ Dime (เฉลี่ย) — จำไว้ในเครื่องนี้ */
function MethodSwitch() {
  const m = costMethod.value;
  return (
    <div class="pf-tabs" role="group" aria-label={t('pfMethodLabel')} data-testid="pf-method">
      <button type="button" class="qa-tab" aria-pressed={m === 'fifo'} onClick={() => setCostMethod('fifo')}>{t('pfMethodFifo')}</button>
      <button type="button" class="qa-tab" aria-pressed={m === 'avg'} onClick={() => setCostMethod('avg')}>{t('pfMethodAvg')}</button>
    </div>
  );
}
const methodNote = (m: CostMethod) => t(m === 'fifo' ? 'pfMethodNoteFifo' : 'pfMethodNoteAvg');

const XIRR_WHY = { short: 'pfXirrShort', no_flows: 'pfXirrNone', no_solution: 'pfXirrNone', no_rate: 'pfXirrNoRate', too_much_estimated: 'pfXirrTooEstimated' } as const;
/** ร้อยละต่อปีของ XIRR (อัตรา float สำหรับแสดงเท่านั้น) ผ่าน signedPct เหมือนตัวเลขอื่น */
function XirrLine({ x }: { x: XirrResult }) {
  return (
    <p class="small" data-testid="pf-xirr">
      {t('pfXirr')}{' '}
      {x.rate === null
        ? <span>— <span class="muted">{t(XIRR_WHY[x.reason ?? 'no_solution'])}</span></span>
        : <strong>{signedPct(q(x.rate.toFixed(10)))}</strong>}
      {x.rate !== null && x.estimated && <span class="badge badge-warn">{t('pfXirrEstimated')}</span>}
      {x.rate !== null && x.atCost && <span class="muted"> {t('pfXirrAtCost')}</span>}
    </p>
  );
}

/** หนึ่ง lot: ชื่อ (แตะเพื่อแยกกำไรเป็นจากราคาหุ้น/ค่าเงิน), วันที่, เหลือ x จาก y, ต้นทุนต่อหุ้น, เรท (US), กำไร */
function LotItem({ lot, us, cur, sold }: { lot: LotRow; us: boolean; cur: string; sold?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = `pf-lot-split-${lot.lotId}`;
  return (
    <li class="pf-lot" data-testid={`pf-lot-${lot.lotId}`}>
      <div class="pf-row-head">
        {sold ? <strong>{lot.label}</strong> : (
          <button type="button" class="btn-quiet pf-lot-name" aria-expanded={open} aria-controls={id}
            aria-label={t('pfLotSplitAria', lot.label)} onClick={() => setOpen((v) => !v)}>{lot.label}</button>
        )}
        <span class="small muted">{thaiShort(lot.date)}</span>
        {lot.free && <span class="badge">{t('pfLotFree')}</span>}
        {lot.estimated && <span class="badge badge-warn">{t('pfLotEstimated')}</span>}
      </div>
      <p class="small muted pf-line">
        <span>{sold ? t('pfLotShares', num(lot.sharesInitial, 4)) : t('pfLotLeft', num(lot.sharesLeft, 4), num(lot.sharesInitial, 4))}</span>
        {lot.costPerShareNative && <span>{t('pfLotCost')} <Fig a={lot.costPerShareNative} text={`${num(lot.costPerShareNative)} ${cur}`} />{t('pfPerShare')}</span>}
        {us && lot.rate && <span>{t('pfLotRate')} <Fig a={lot.rate} text={num(lot.rate)} /></span>}
      </p>
      {!sold && (lot.gainThb !== undefined
        ? <p class="pf-line"><span><Fig a={lot.gainThb} text={signedBaht(lot.gainThb)} /> <span>{signedPct(lot.pct)}</span></span></p>
        : <p class="small muted">{t('pfLotNoGain')}</p>)}
      {!sold && (
        <div id={id} data-testid={id} class="small">
          {open && (lot.fromPriceThb !== undefined && lot.fromFxThb !== undefined ? (
            <>
              <p class="pf-line"><span>{t('pfFromPrice')} <Fig a={lot.fromPriceThb} text={signedBaht(lot.fromPriceThb)} /></span></p>
              <p class="pf-line"><span>{t('pfFromFx')} <Fig a={lot.fromFxThb} text={signedBaht(lot.fromFxThb)} /></span></p>
            </>
          ) : <p class="muted">{t('pfLotNoGain')}</p>)}
        </div>
      )}
    </li>
  );
}

/** มุม FIFO: lot ที่เหลือ + หัวข้อพับ "lot ที่ขายหมดแล้ว (n)" */
function Lots({ row, cur }: { row: PortfolioRow; cur: string }) {
  const lots = row.lots ?? [], sold = row.soldLots ?? [];
  const us = row.market === 'US';
  return (
    <section class="panel" data-testid={`pf-lots-${row.symbol}`}>
      <h2 class="section-title">{t('pfLotsTitle')}</h2>
      <ul class="rows">{lots.map((l) => <LotItem key={l.lotId} lot={l} us={us} cur={cur} />)}</ul>
      {sold.length > 0 && (
        <details class="pf-lots-sold">
          <summary>{t('pfLotsSold', sold.length)}</summary>
          <ul class="rows">{sold.map((l) => <LotItem key={l.lotId} lot={l} us={us} cur={cur} sold />)}</ul>
        </details>
      )}
    </section>
  );
}

const curOf = (r: PortfolioRow) => (r.market === 'US' ? 'USD' : 'บาท');

/** หน้าหุ้นหนึ่งตัว: มูลค่า ตัวเลขไว้เทียบกับ Dime ราคา กรอกราคาเอง และ lot */
function Holding({ row, now }: { row: PortfolioRow; now: Date }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const p = prices.value[row.symbol];
  const needsManual = !p || isPriceStale(p.at, now);
  const us = row.market === 'US';
  const thManual = !us && needsManual; // หุ้นไทยดึงราคาเองไม่ได้: ช่องกรอกขึ้นเลย
  const cur = curOf(row);
  const save = () => {
    if (!setManualPrice(row.symbol, text)) { setErr(t('pfManualBad')); return; }
    setErr(''); setEditing(false); setText('');
  };
  const usd = us && p ? (() => { try { return mul(row.shares, q(p.price)); } catch { return null; } })() : null;
  return (
    <div data-testid={`pf-hold-${row.symbol}`}>
      <section class="panel">
        <div class="sum">
          <p class="muted">{t('pfValueLabel')} <span class="badge">{row.market}</span>{(row.incomplete || row.valueThb === undefined) && <> <span class="badge badge-warn">{t('pfIncomplete')}</span></>}</p>
          <p class="sum-num">{row.valueThb ? <Fig a={row.valueThb} text={baht(row.valueThb)} /> : '—'}</p>
          {row.gainThb !== undefined && <p class={`sum-gain ${tone(row.gainThb)}`}><Fig a={row.gainThb} text={signedBaht(row.gainThb)} /> <span>{signedPct(row.pct)}</span></p>}
          {row.valueThb && usd && <p class="small muted">≈ ${num(usd)}</p>}
        </div>
        {p ? <Kv k={t('pfLastPriceLabel')}>{num(q(p.price))} {cur}<br /><span class="small muted">{priceAtLabel(p.at, now)}{p.source === 'manual' && ` ${t('pfManualTag')}`}</span></Kv> : <p class="muted">{t('pfNoPrice')}</p>}
        {p && needsManual && <p class="small" style={{ color: 'var(--warn)' }}>{t('pfPriceStale')}</p>}
        {us && row.fromPriceThb && row.fromFxThb && (
          <>
            <Kv k={t('pfFromPrice')}><Fig a={row.fromPriceThb} text={signedBaht(row.fromPriceThb)} class={tone(row.fromPriceThb)} /></Kv>
            <Kv k={t('pfFromFx')}><Fig a={row.fromFxThb} text={signedBaht(row.fromFxThb)} class={tone(row.fromFxThb)} /></Kv>
          </>
        )}
      </section>

      {(needsManual || !us) && (
        <section class="panel">
          {thManual && <p class="small muted">{t('pfThManualNote')}</p>}
          {!thManual && !editing ? <button type="button" class="btn-quiet" onClick={() => setEditing(true)}>{t('pfManualPrice')}</button> : (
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
        </section>
      )}

      <section class="panel" data-testid={`pf-dime-${row.symbol}`}>
        <h2 class="section-title">{t('pfDimeCheckLead')}</h2>
        <Kv k={t('pfDimeShares')}><Fig a={row.shares} text={num(row.shares, 4)} /> {t('pfSharesUnit')}</Kv>
        <Kv k={t('pfDimeAvg')}><Fig a={row.avgCostNative} text={`${num(row.avgCostNative)} ${cur}`} />{t('pfPerShare')}</Kv>
      </section>

      {row.lots && <Lots row={row} cur={cur} />}
    </div>
  );
}

/** หน้าแรก: หุ้นหนึ่งตัวต่อหนึ่งแถว แตะเพื่อดูรายละเอียด */
function HoldingRow({ row, now }: { row: PortfolioRow; now: Date }) {
  const p = prices.value[row.symbol];
  return (
    <li>
      <a href={holdHref(row)} data-testid={`pf-row-${row.symbol}`}>
        <span class="list-main">{row.symbol}
          <small>{t('pfSharesCount', num(row.shares, 4))}{p && isPriceStale(p.at, now) && ` · ${t('pfPriceOld')}`}</small>
          {(row.incomplete || row.valueThb === undefined) && <span class="badge badge-warn">{t('pfIncomplete')}</span>}
        </span>
        <span class="list-amt">{row.valueThb ? baht(row.valueThb) : p ? '—' : t('pfNoPrice')}
          {row.gainThb && <small class={tone(row.gainThb)}>{signedBaht(row.gainThb)} ({signedPct(row.pct)})</small>}
        </span>
        <Icon name="right" />
      </a>
    </li>
  );
}

function Tile({ href, icon, text }: { href: string; icon: IconName; text: string }) {
  return <a href={href}><span class="dot" aria-hidden="true"><Icon name={icon} /></span>{text}</a>;
}

function detailOf(e: StockEvent): string {
  const r = e as unknown as Record<string, string | undefined>;
  return (NUM[e.kind] ?? []).filter((k) => r[k] !== undefined && r[k] !== '').map((k) => `${label(k)} ${r[k]}`).join(' · ');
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

/** ขาย: กำไรตามมุมที่เลือก (แยกราคาหุ้น/ค่าเงินสำหรับหุ้น US) และในมุม FIFO บอก lot ที่ถูกตัด */
function SaleLines({ e, method }: { e: StockEvent; method: CostMethod }) {
  const raw = ledger.value.realized.find((x) => x.eventId === e.id);
  if (!raw) return null;
  const r = realizedAs(raw, method);
  const prefix = r.symbol + ' ';
  return (
    <div class="small muted pf-hist-trade" data-testid="pf-hist-sale">
      {method === 'fifo' && r.lots && r.lots.length > 0 && (
        <p>
          {t('pfHistLots')}{' '}
          {r.lots.map((u, i) => (
            <span key={u.lotId}>
              {i > 0 && ' · '}{i > 0 && u.label.startsWith(prefix) ? u.label.slice(prefix.length) : u.label}{' '}
              {u.all ? t('pfHistLotAll') : <>{t('pfHistLotPart')} <Fig a={u.shares} text={num(u.shares, 4)} /></>}
            </span>
          ))}
        </p>
      )}
      <p>
        {t('pfHistGain')} {r.gainThb ? <Fig a={r.gainThb} text={signedBaht(r.gainThb)} /> : <span class="badge badge-warn">{t('pfIncomplete')}</span>}
        {r.market === 'US' && r.fromPriceThb && r.fromFxThb && <> {t('pfHistGainSplit', signedBaht(r.fromPriceThb), signedBaht(r.fromFxThb))}</>}
      </p>
    </div>
  );
}

function History() {
  const method = costMethod.value;
  const list = stockEvents.value.filter((e) => !e.deleted)
    .sort((a, b) => cmpText(b.date, a.date) || cmpText(b.createdAt, a.createdAt));
  if (list.length === 0) return <p class="muted">{t('pfHistoryEmpty')}</p>;
  return (
    <ul class="rows">
      {list.map((e) => {
        const trade = tradeView(e, null) !== null; // ซื้อ/ขายที่มีจำนวนหุ้น: แสดงแบบต่อหุ้น + ยอดรวม
        return (
          <li key={e.id} class="pf-hist-item">
            <a class="row pf-hist" data-testid="pf-hist" href={`#/stocks/edit/${e.id}`} aria-label={`${t('pfHistoryEdit')} ${thaiShort(e.date)} ${strings.siKinds[e.kind] ?? t('pfKindUnknown')}`}>
              <span>
                <strong>{strings.siKinds[e.kind] ?? t('pfKindUnknown')}</strong>{e.symbol ? ` ${e.symbol}` : ''}<br />
                <span class="small muted">{thaiShort(e.date)}{!trade && detailOf(e) && ` · ${detailOf(e)}`}</span>
              </span>
              <span aria-hidden="true">✎</span>
            </a>
            {trade && <TradeLines e={e} />}
            {e.kind === 'sell' && <SaleLines e={e} method={method} />}
          </li>
        );
      })}
    </ul>
  );
}

/** ที่มากำไร: ทุกบรรทัดบวกกันได้เท่ากับกำไรที่แท้จริง */
function Gains({ now }: { now: Date }) {
  const p = portfolio.value;
  const tot = p.total;
  const fx = usdThbEffective.value;
  const nowRate = fx ? posRate(fx.now) : null; // เรทปัจจุบัน หรือเรทปิดล่าสุดแทน
  const xirr = portfolioXirr(stockEvents.value, ledger.value, dailyRate, xirrEndValue(ledger.value, p.rows, nowRate, !!fx?.estimated), bkkDate(now));
  const line = (a: Q) => <Fig a={a} text={signedBaht(a)} class={tone(a)} />;
  return (
    <>
      <section class="panel" data-testid="pf-sources">
        <p class="kv" data-testid="pf-unrealized"><span>{t('pfUnrealized')}</span><span>{line(tot.unrealizedThb)}</span></p>
        <p class="kv kv-sub" data-testid="pf-fromPrice"><span>{t('pfFromPrice')}</span><span>{line(tot.fromPriceThb)}</span></p>
        <p class="kv kv-sub" data-testid="pf-fromFx"><span>{t('pfFromFx')}</span><span>{line(tot.fromFxThb)}</span></p>
        <p class="kv" data-testid="pf-realized"><span>{t('pfRealized')}</span><span>{line(tot.realizedThb)}</span></p>
        {!isZero(tot.realizedFromFxThb) && <p class="small muted kv-sub">{t('pfRealizedSplit', signedBaht(tot.realizedFromPriceThb), signedBaht(tot.realizedFromFxThb))}</p>}
        <Kv k={t('pfDividends')}>{line(tot.dividendsNetThb)}</Kv>
        <Kv k={t('pfFxRealized')}>{line(tot.fxRealizedThb)}</Kv>
        <p class="kv kv-total" data-testid="pf-sum"><span>{t('pfTrueProfit')}{tot.incomplete && <> <span class="badge badge-warn">{t('pfIncomplete')}</span></>}</span><span>{line(tot.gainThb)}</span></p>
        <p class="small muted">{t('pfExactHint')}</p>
      </section>
      <section class="panel">
        <h2 class="section-title">{t('pfMethodLabel')}</h2>
        <MethodSwitch />
        <p class="small muted">{methodNote(tot.method)}</p>
      </section>
      <section class="panel"><XirrLine x={xirr} /></section>
      <section class="panel">
        <h2 class="section-title">{t('pfPartsTitle')}</h2>
        <ul class="rows">
          <PartCard name={t('pfPartTh')} p={p.th} />
          <PartCard name={t('pfPartUs')} p={p.us} />
          <PartCard name={t('pfPartUsd')} p={p.usdCash} extra={t('pfUsdBalance', num(usdLeftNow()))} />
        </ul>
      </section>
    </>
  );
}

const usdLeftNow = (): Q => ledger.value.usdLots.reduce((a, l) => add(a, l.usdLeft), q(0));

/** #/stocks = หน้าแรกแบบสั้น; #/stocks/gain, #/stocks/history, #/stocks/hold/:ตลาด/:ชื่อหุ้น = หน้าย่อย */
export function Portfolio() {
  const path = route.value;
  const [busy, setBusy] = useState(false);
  const [marking, setMarking] = useState(false);
  const [markError, setMarkError] = useState(false);
  const busyRef = useRef(false);
  const [checked, setChecked] = useState('');
  useSubPageScroll(path, HOME);

  // ดึงราคาตอนเปิด และทุก 15 นาทีระหว่างหน้านี้ (รวมหน้าย่อย) เปิดอยู่ เลิกจับเวลาเมื่อออกจากหน้า
  useEffect(() => {
    void refreshPrices();
    const id = setInterval(() => { void refreshPrices(); }, REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  const manualRefresh = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    setChecked('');
    try { await refreshPrices(); setChecked(bkkTime(new Date().toISOString())); } finally { busyRef.current = false; setBusy(false); }
  };

  const now = new Date();
  const p = portfolio.value;
  const sub = (title: string, body: ComponentChildren) => (
    <main class="page">
      <SubHead title={title} back={HOME} backLabel={t('pfFormBack')} />
      {body}
    </main>
  );
  if (path === '#/stocks/gain') return sub(t('pfGainTitle'), <Gains now={now} />);
  if (path === '#/stocks/history') return sub(t('pfTabHistory'), <><MethodSwitch /><History /></>);
  if (path.startsWith(HOLD)) {
    const row = p.rows.find((r) => holdHref(r) === path);
    return sub(row?.symbol ?? t('pfTitle'), row ? <Holding key={path} row={row} now={now} /> : <p class="muted">{t('pfNotHeld')}</p>);
  }

  const tot = p.total;
  const events = stockEvents.value;
  const usdLeft = usdLeftNow();
  const fx = usdThbEffective.value;
  const holdsUsd = p.rows.some((r) => r.market === 'US') || !isZero(usdLeft);
  const noRate = fx === null && holdsUsd;
  const rateEst = fx?.estimated && holdsUsd ? fx.date : null; // ใช้เรทปิดรายวันล่าสุดแทนเรทปัจจุบัน
  const missingPrice = [...p.stale, ...(noRate ? ['USD/THB'] : [])];
  const incomplete = tot.incomplete || missingPrice.length > 0 || p.incompleteCost.length > 0;
  const warns = openWarnings.value, done = checkedWarnings.value;
  const savable = warns.filter(canCheck);
  const mark = async (fn: () => Promise<void>) => {
    setMarking(true); setMarkError(false);
    try { await fn(); } catch { setMarkError(true); } finally { setMarking(false); }
  };
  const staleHeld = p.rows.filter((r) => { const pp = prices.value[r.symbol]; return !!pp && isPriceStale(pp.at, now); });

  return (
    <main class="page">
      <div class="qa-head">
        <h1 class="title">{t('pfTitle')}</h1>
        <a class="btn-quiet" href="#/" aria-label={t('qaClose')}>✕</a>
      </div>

      <section class="sum" aria-labelledby="pf-value-l">
        <p id="pf-value-l" class="muted">{t('pfTotalValue')}{tot.incomplete && <> <span class="badge badge-warn">{t('pfIncomplete')}</span></>}</p>
        <p class="sum-num" data-testid="pf-value"><Fig a={tot.valueThb} text={baht(tot.valueThb)} /></p>
        <p class={`sum-gain ${tone(tot.gainThb)}`}>
          {t('pfTrueProfit')} <span data-testid="pf-gain"><Fig a={tot.gainThb} text={signedBaht(tot.gainThb)} /></span>{' '}
          <span data-testid="pf-pct">{tot.pct ? <Fig a={mul(tot.pct, q(100))} text={signedPct(tot.pct)} /> : '—'}</span>
        </p>
      </section>
      <AnimalScene short animal="owl" mood={owlMood({ empty: events.every((e) => e.deleted), incomplete, gain: Number(tot.gainThb.n) })} />

      {pricesError.value && <p class="muted small" role="status">{t('pfPricesError')}</p>}
      {staleHeld.length > 0 && (
        <a class="alert" data-testid="pf-stale-hint" href={holdHref(staleHeld[0])}>
          <Icon name="warn" /><span>{t('pfStaleRow', staleHeld.map((r) => r.symbol))}</span><Icon name="right" />
        </a>
      )}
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
      {warns.length > 0 && (
        <details data-testid="pf-warnings">
          <summary class="alert"><Icon name="warn" /><span>{t('pfWarnCount', warns.length)}</span><Icon name="right" /></summary>
          {savable.length > 0 && (
            <>
              <button type="button" class="btn" disabled={marking} onClick={() => mark(() => markChecked(savable))}>{t('pfWarnSaveAll', savable.length)}</button>
              <p class="muted small">{t('pfWarnSaveAllHint')}</p>
            </>
          )}
          <WarnRows list={warns} />
        </details>
      )}
      {done.length > 0 && (
        <details data-testid="pf-checked-list">
          <summary class="muted small pf-done">{t('pfWarnDone', done.length)}</summary>
          <button type="button" class="btn-quiet" disabled={marking} onClick={() => mark(uncheckAll)}>{t('pfWarnRedo')}</button>
          <WarnRows list={done} />
        </details>
      )}
      {markError && <p class="error" role="alert">{t('stErr')}</p>}

      <nav class="tiles" aria-label={t('pfTitle')}>
        <Tile href="#/stocks/gain" icon="pie" text={t('pfGainTitle')} />
        <Tile href="#/stocks/history" icon="clock" text={t('pfTabHistory')} />
        <Tile href="#/stocks/new" icon="plus" text={t('pfAdd')} />
        {theme.value !== 'animals' && <Tile href="#/tax" icon="acorn" text={t('tabTax')} />}
      </nav>

      <div class="list-head">
        <h2 class="section-title">{t('pfHoldings')}</h2>
        <button type="button" class="icon-btn" aria-label={t('pfRefresh')} disabled={busy} onClick={manualRefresh}><span class={busy ? 'spin' : ''}><Icon name="refresh" /></span></button>
      </div>
      <p class="muted small pf-checked" role="status">{busy ? t('pfRefreshing') : checked && !pricesError.value ? t('pfRefreshed', checked, p.rows.some((r) => r.market === 'TH')) : ''}</p>
      {p.rows.length === 0 && <p class="muted">{t('pfNoHoldings')}</p>}
      {(p.rows.length > 0 || !isZero(usdLeft)) && (
        <ul class="list">
          {p.rows.map((r) => <HoldingRow key={r.market + r.symbol} row={r} now={now} />)}
          {!isZero(usdLeft) && (
            <li>
              <a href="#/stocks/gain" data-testid="pf-row-usd">
                <span class="list-main">{t('pfPartUsd')}<small>{t('pfUsdBalance', num(usdLeft))}</small>
                  {p.usdCash.incomplete && <span class="badge badge-warn">{t('pfIncomplete')}</span>}</span>
                <span class="list-amt">{noRate ? '—' : baht(p.usdCash.valueThb)}
                  {!noRate && <small class={tone(p.usdCash.gainThb)}>{signedBaht(p.usdCash.gainThb)} ({signedPct(p.usdCash.pct)})</small>}
                </span>
                <Icon name="right" />
              </a>
            </li>
          )}
        </ul>
      )}
    </main>
  );
}
