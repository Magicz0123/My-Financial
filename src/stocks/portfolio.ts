import type { Dec, Market, Q } from './types';
import { realizedAs, type CostMethod, type Ledger, type StockLot } from './ledger';
import { q, add, sub, mul, div, isZero } from './num';

const ZERO = q(0);

/** A slice of the portfolio. incomplete = some input was unknown, so sums cover only the known parts (UI shows "ไม่ครบ"). */
export interface Part { valueThb: Q; costThb: Q; gainThb: Q; pct?: Q; incomplete: boolean }
export interface Total extends Part {
  /** Unrealized price part (US: (shares × price − costNative) × usdThbNow; TH: whole unrealized gain). */
  fromPriceThb: Q;
  /** Unrealized FX part (US: costNative × usdThbNow − costThb; USD cash: value − lot THB cost). */
  fromFxThb: Q;
  /** Realized stock gains (non-null ones), by the chosen cost method. */
  realizedThb: Q;
  /** realizedThb split into price part and FX part (known rows only). */
  realizedFromPriceThb: Q; realizedFromFxThb: Q;
  /** Unrealized gain of what is held (value − cost of the included parts), by the chosen cost method. */
  unrealizedThb: Q;
  method: CostMethod;
  /** Realized FX gains (non-null ones). */
  fxRealizedThb: Q;
  dividendsNetThb: Q;
  /** Sum of the known THB cost of holdings excluded from value/cost/gain (unpriced, no US rate, or incomplete cost). */
  excludedCostThb: Q;
}
/**
 * One FIFO lot for display. costPerShareNative = initial cost ÷ initial shares (undefined for free shares);
 * rate (US) = initial THB cost ÷ initial native cost (fees included); value/gain only when priced and the THB cost is known.
 */
export interface LotRow {
  lotId: string; label: string; date: string; free: boolean; estimated: boolean;
  sharesInitial: Q; sharesLeft: Q; costPerShareNative?: Q; rate: Q | null;
  costNative: Q; costThb: Q | null;
  valueThb?: Q; gainThb?: Q; pct?: Q; fromPriceThb?: Q; fromFxThb?: Q;
}
export interface PortfolioRow {
  symbol: string; market: Market; shares: Q;
  /** Average cost per share (as Dime shows it), in both views. */
  avgCostNative: Q;
  lastPrice?: Dec; priceAt?: string; valueThb?: Q; gainThb?: Q; pct?: Q; incomplete?: boolean;
  /** gainThb split: price part and FX part (TH: all price). */
  fromPriceThb?: Q; fromFxThb?: Q;
  /** FIFO view only: lots still held, and lots fully sold. */
  lots?: LotRow[]; soldLots?: LotRow[];
}
export interface Portfolio { total: Total; th: Part; us: Part; usdCash: Part; rows: PortfolioRow[]; stale: string[]; incompleteCost: string[] }

/** pct = gain ÷ remaining THB cost (cost of what is still held, not of sold shares);  undefined when cost is zero (e.g. only free shares). */
const pctOf = (gain: Q, cost: Q): Q | undefined => (isZero(cost) ? undefined : div(gain, cost));
const mkPart = (value: Q, cost: Q, incomplete: boolean): Part => {
  const gainThb = sub(value, cost);
  return { valueThb: value, costThb: cost, gainThb, pct: pctOf(gainThb, cost), incomplete };
};

/**
 * True profit (spec 5.3). All exact rationals, no rounding.
 * Rows with no price (or US rows with no usdThbNow) contribute neither value nor cost and mark their part incomplete.
 * opts.rateEstimated: usdThbNow is a stand-in (latest daily close, not the current rate). US rows and USD cash are
 * still valued with it (so they are not ฿0), but every part that used it is marked incomplete.
 * total.gainThb = unrealized (TH + US + USD cash) + realized + dividends net + realized FX.
 */
export function portfolioSummary(
  ledger: Ledger,
  prices: Record<string, { price: Dec; at: string } | undefined>,
  usdThbNow: Dec | null,
  opts: { rateEstimated?: boolean; method?: CostMethod } = {},
): Portfolio {
  const method: CostMethod = opts.method ?? 'avg';
  const tryQ = (d: Dec | null | undefined): Q | null => { if (d === null || d === undefined) return null; try { return q(d); } catch { return null; } };
  const rate = tryQ(usdThbNow);
  const est = !!opts.rateEstimated && rate !== null;
  const th = { v: ZERO, c: ZERO, inc: false };
  const us = { v: ZERO, c: ZERO, inc: false };
  let fromPrice = ZERO, fromFx = ZERO;
  const rows: PortfolioRow[] = [];
  const stale: string[] = [];
  const incompleteCost: string[] = [];
  let excluded = ZERO;

  for (const h of ledger.holdings) {
    const row: PortfolioRow = { symbol: h.symbol, market: h.market, shares: h.shares, avgCostNative: div(h.costNative, h.shares) };
    rows.push(row);
    const fifo = method === 'fifo';
    const hCostThb = fifo ? h.fifoCostThb : h.costThb;
    const hCostNative = fifo ? h.fifoCostNative : h.costNative;
    const hIncomplete = fifo ? h.fifoCostThbIncomplete : h.costThbIncomplete;
    const acc = h.market === 'US' ? us : th;
    const p = prices[h.symbol];
    const price = p ? tryQ(p.price) : null;
    if (fifo) {
      const lotRow = (x: StockLot): LotRow => {
        const r: LotRow = { lotId: x.lotId, label: x.label, date: x.date, free: x.free, estimated: x.estimated,
          sharesInitial: x.sharesInitial, sharesLeft: x.sharesLeft,
          costPerShareNative: x.free || isZero(x.sharesInitial) ? undefined : div(x.costNativeInitial, x.sharesInitial),
          rate: h.market === 'US' && x.costThbInitial !== null && !isZero(x.costNativeInitial) ? div(x.costThbInitial, x.costNativeInitial) : null,
          costNative: x.costNative, costThb: x.costThb };
        if (isZero(x.sharesLeft) || price === null || (h.market === 'US' && rate === null)) return r;
        const native = mul(x.sharesLeft, price);
        r.valueThb = h.market === 'US' ? mul(native, rate!) : native;
        if (x.costThb === null) return r;
        r.gainThb = sub(r.valueThb, x.costThb); r.pct = pctOf(r.gainThb, x.costThb);
        r.fromFxThb = h.market === 'US' ? sub(mul(x.costNative, rate!), x.costThb) : ZERO;
        r.fromPriceThb = sub(r.gainThb, r.fromFxThb);
        return r;
      };
      row.lots = h.lots.filter(x => !isZero(x.sharesLeft)).map(lotRow);
      row.soldLots = h.lots.filter(x => isZero(x.sharesLeft)).map(lotRow);
    }
    if (!p || price === null) { stale.push(h.symbol); acc.inc = true; excluded = add(excluded, hCostThb); continue; }
    row.lastPrice = p.price; row.priceAt = p.at;
    if (h.market === 'US' && rate === null) { acc.inc = true; excluded = add(excluded, hCostThb); continue; }
    const native = mul(h.shares, price);
    const valueThb = h.market === 'US' ? mul(native, rate!) : native;
    row.valueThb = valueThb;
    if (h.market === 'US' && est) { acc.inc = true; row.incomplete = true; }
    if (hIncomplete) {
      // Partial cost against full value would fake a gain: exclude like an unpriced row.
      acc.inc = true; row.incomplete = true; incompleteCost.push(h.symbol); excluded = add(excluded, hCostThb); continue;
    }
    const gain = sub(valueThb, hCostThb);
    row.gainThb = gain; row.pct = pctOf(gain, hCostThb);
    acc.v = add(acc.v, valueThb); acc.c = add(acc.c, hCostThb);
    if (h.market === 'US') {
      const fx = sub(mul(hCostNative, rate!), hCostThb); // same USD cost, now vs in baht at cost
      row.fromFxThb = fx;
    } else row.fromFxThb = ZERO;
    row.fromPriceThb = sub(gain, row.fromFxThb);
    fromFx = add(fromFx, row.fromFxThb); fromPrice = add(fromPrice, row.fromPriceThb);
  }

  // USD cash: lots valued at the current rate against their FIFO THB cost.
  const cash = { v: ZERO, c: ZERO, inc: false };
  for (const lot of ledger.usdLots) {
    if (isZero(lot.usdLeft)) continue;
    if (rate === null || lot.thbCostLeft === null) { cash.inc = true; continue; }
    if (est) cash.inc = true;
    cash.v = add(cash.v, mul(lot.usdLeft, rate)); cash.c = add(cash.c, lot.thbCostLeft);
  }
  fromFx = add(fromFx, sub(cash.v, cash.c));

  let realized = ZERO, fxRealized = ZERO, divs = ZERO, realizedInc = false;
  let realizedPrice = ZERO, realizedFx = ZERO;
  for (const raw of ledger.realized) {
    const r = realizedAs(raw, method);
    if (r.gainThb === null) { realizedInc = true; continue; }
    realized = add(realized, r.gainThb);
    if (r.fromPriceThb !== null && r.fromFxThb !== null) { realizedPrice = add(realizedPrice, r.fromPriceThb); realizedFx = add(realizedFx, r.fromFxThb); }
  }
  for (const f of ledger.fx) { if (f.gainThb === null) realizedInc = true; else fxRealized = add(fxRealized, f.gainThb); }
  for (const d of ledger.dividends) { if (d.netThb === null) realizedInc = true; else divs = add(divs, d.netThb); }

  const value = add(add(th.v, us.v), cash.v);
  const cost = add(add(th.c, us.c), cash.c);
  const incomplete = th.inc || us.inc || cash.inc || realizedInc;
  const gainThb = add(add(add(sub(value, cost), realized), divs), fxRealized);
  const total: Total = {
    valueThb: value, costThb: cost, gainThb, pct: pctOf(gainThb, cost), incomplete,
    fromPriceThb: fromPrice, fromFxThb: fromFx, realizedThb: realized,
    realizedFromPriceThb: realizedPrice, realizedFromFxThb: realizedFx, unrealizedThb: sub(value, cost), method, fxRealizedThb: fxRealized, dividendsNetThb: divs, excludedCostThb: excluded,
  };
  return { total, th: mkPart(th.v, th.c, th.inc), us: mkPart(us.v, us.c, us.inc), usdCash: mkPart(cash.v, cash.c, cash.inc), rows, stale, incompleteCost };
}
