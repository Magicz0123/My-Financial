import type { DateStr } from '../core/types';
import type { Dec, Market, Q, StockEvent, StockEventKind } from './types';
import { q, add, sub, mul, div, cmp, isZero } from './num';

/** A USD lot. thbCostLeft null = THB cost unknown (no slip rate and no daily rate). */
export interface UsdLot { sourceId: string; date: DateStr; usdLeft: Q; thbCostLeft: Q | null; estimated: boolean }
/** Average cost = cost ÷ shares (display only). costThbIncomplete: some THB cost could not be priced (missing_rate). */
/**
 * symbol = holding key part: the ticker, trimmed, uppercased, exchange prefix removed ('NASDAQ:AAPL' / 'aapl' → 'AAPL').
 * querySymbol = spelling to send to GOOGLEFINANCE: the most recent exchange-qualified spelling stored for this holding,
 * else the most recent spelling (trimmed + uppercased).
 */
export interface Holding {
  market: Market; symbol: string; querySymbol: string; shares: Q; costNative: Q; costThb: Q; freeShares: Q; costThbIncomplete: boolean;
  /** Every lot of this holding in entry order, fully sold ones included (sharesLeft 0). */
  lots: StockLot[];
  /** FIFO remaining cost = sum of the lots' remaining cost (THB: known parts only). */
  fifoCostNative: Q; fifoCostThb: Q;
  /** Some lot still held has an unknown THB cost. */
  fifoCostThbIncomplete: boolean;
}
export type CostMethod = 'fifo' | 'avg';
/**
 * One buy (or free_share) = one lot, label '<SYMBOL> NN' numbered in entry order per holding.
 * costNative/costThb = remaining cost (fees included as in the average path); costThb null = THB cost unknown.
 */
export interface StockLot {
  lotId: string; label: string; date: DateStr; free: boolean; estimated: boolean;
  sharesInitial: Q; sharesLeft: Q;
  costNativeInitial: Q; costThbInitial: Q | null;
  costNative: Q; costThb: Q | null;
}
/** Part of a lot used by a FIFO sell. all = the sell took the lot's last share. */
export interface LotUse { lotId: string; label: string; shares: Q; costNative: Q; costThb: Q | null; all: boolean }
/** Gain split: fromFxThb = cost sold (native) × rate at sale − THB cost sold; fromPriceThb = gainThb − fromFxThb. TH: all price. */
export interface GainSplit { fromPriceThb: Q | null; fromFxThb: Q | null }
export interface RealizedFifo extends GainSplit { costNative: Q; costThb: Q | null; gainNative: Q | null; gainThb: Q | null; lots: LotUse[] }
/** THB fields are null when no rate was available (never guessed); gains are null on an oversell (history incomplete). */
export interface Realized {
  eventId: string; date: DateStr; market: Market; symbol: string;
  proceedsNative: Q; costNative: Q; gainNative: Q | null;
  proceedsThb: Q | null; costThb: Q; gainThb: Q | null;
  /** Average-cost split of gainThb. */
  fromPriceThb: Q | null; fromFxThb: Q | null;
  /** The same sale costed FIFO (oldest lot first). */
  fifo: RealizedFifo;
}
/** A realized row as seen by one cost method. costThb null = THB cost unknown (FIFO lot without a rate); never 0. */
export type RealizedView = Omit<Realized, 'costThb'> & { costThb: Q | null; lots?: LotUse[] };
/** avg = the row itself; fifo = the FIFO cost/gain/split swapped in (plus lots). */
export function realizedAs(r: Realized, method: CostMethod): RealizedView {
  if (method === 'avg') return r;
  const f = r.fifo;
  return { ...r, costNative: f.costNative, costThb: f.costThb, gainNative: f.gainNative, gainThb: f.gainThb,
    fromPriceThb: f.fromPriceThb, fromFxThb: f.fromFxThb, lots: f.lots };
}
export interface FxRealized { eventId: string; date: DateStr; usd: Q; thbCost: Q | null; thbReceived: Q | null; gainThb: Q | null; lots: { sourceId: string; usd: Q; thbCost: Q | null }[] }
export interface DividendRow {
  eventId: string; date: DateStr; market: Market; symbol: string;
  gross: Q; wht: Q; net: Q; grossThb: Q | null; whtThb: Q | null; netThb: Q | null; estimated: boolean;
}
export type LedgerWarning =
  | 'missing_fx' | 'oversell' | 'rate_estimated' | 'amount_mismatch' | 'missing_rate'
  | 'missing_amount' | 'bad_split' | 'bad_value';
export interface Ledger {
  holdings: Holding[]; usdLots: UsdLot[]; realized: Realized[]; fx: FxRealized[]; dividends: DividendRow[];
  feesThb: { date: DateStr; thb: Q }[];
  warnings: { eventId: string; code: LedgerWarning }[];
}

const ZERO = q(0);
const CENT = q('0.01');
/** Brokers print each fill's shares to 7 dp, so closing a position can sell a hair more than the slips add up to. Up to this much over a non-zero holding counts as selling all of it. */
const SHARE_DUST = q('0.000001');
const SCALE = 10n ** 18n;
const SCALE_Q = q(SCALE);
const DEFAULT_WHT: Record<Market, Q> = { US: q('0.15'), TH: q('0.10') };
/**
 * Same-day order: money in, dividends, corporate actions, then buys AND sells in entry order
 * (one shared rank, so a same-day round trip never oversells), then money out.
 */
const KIND_RANK: Record<StockEventKind, number> = {
  fx_buy: 0, deposit: 1, dividend: 2, split: 3, free_share: 4, buy: 5, sell: 5, fx_sell: 6, withdraw: 7,
};

/**
 * Quantize to 18 decimal places, half-up away from zero. Used only for the cost REMOVED by a
 * partial sell / partial lot use and for converted fees, so fractions stay bounded; the remainder
 * is always total − removed, and a full sell/lot use removes the remainder exactly.
 */
function quant(a: Q): Q {
  const neg = a.n < 0n;
  const abs = neg ? -a.n : a.n;
  const r = (abs * SCALE * 2n + a.d) / (2n * a.d);
  return div(q(neg ? -r : r), SCALE_Q);
}
const NUM_FIELDS = ['shares', 'price', 'amount', 'thb', 'usd', 'rate', 'commission', 'vat', 'otherFee',
  'gross', 'whtRate', 'wht', 'net', 'companyTaxRate', 'ratioFrom', 'ratioTo'] as const satisfies readonly (keyof StockEvent)[];
const minQ = (a: Q, b: Q) => (cmp(a, b) <= 0 ? a : b);
const absQ = (a: Q): Q => (a.n < 0n ? { n: -a.n, d: a.d } : a);
const pos = (a: Q | null): Q | null => (a && a.n > 0n ? a : null);
/** Ticker of a stored symbol: trim + uppercase, a Thai ':BKK' suffix and any 'EXCHANGE:' prefix removed. */
export const tickerOf = (symbol?: string): string => {
  const s = (symbol ?? '').trim().toUpperCase().replace(/:BKK$/, '');
  return s.slice(s.lastIndexOf(':') + 1);
};
export const marketOf = (e: Pick<StockEvent, 'market' | 'symbol'>): Market => e.market ?? (e.symbol?.includes(':') ? 'US' : 'TH');
const tryQ = (d: Dec | null | undefined): Q | null | 'bad' => {
  if (d === undefined || d === null || d === '') return null;
  try { return q(d); } catch { return 'bad'; }
};

function byOrder(a: StockEvent, b: StockEvent): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const k = (KIND_RANK[a.kind] ?? 99) - (KIND_RANK[b.kind] ?? 99);
  if (k !== 0) return k;
  const ca = a.createdAt ?? '', cb = b.createdAt ?? ''; // แถวเก่าอาจไม่มีเวลาบันทึก
  if (ca !== cb) return ca < cb ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function computeLedger(events: StockEvent[], dailyRate: (date: DateStr) => Dec | null): Ledger {
  const evs = events.filter(e => !e.deleted).sort(byOrder);
  const lots: UsdLot[] = [];
  const holdings = new Map<string, Holding>();
  const realized: Realized[] = [];
  const fx: FxRealized[] = [];
  const dividends: DividendRow[] = [];
  const feesThb: { date: DateStr; thb: Q }[] = [];
  const warnings: Ledger['warnings'] = [];
  const seen = new Set<string>();

  const warn = (eventId: string, code: LedgerWarning) => {
    const key = eventId + '\u0000' + code;
    if (!seen.has(key)) { seen.add(key); warnings.push({ eventId, code }); }
  };
  /** Parse a field of e; unparsable → warning bad_value and treated as missing. Never throws. */
  const val = (e: StockEvent, d?: Dec): Q | null => {
    const r = tryQ(d);
    if (r === 'bad') { warn(e.id, 'bad_value'); return null; }
    return r;
  };
  const nz = (e: StockEvent, d?: Dec): Q => val(e, d) ?? ZERO;
  const daily = (date: DateStr): Q | null => { const r = tryQ(dailyRate(date)); return r === 'bad' ? null : pos(r); };
  /** Slip rate first, else daily rate. A '0' rate counts as missing. */
  const rateOf = (e: StockEvent): { r: Q; daily: boolean } | null => {
    const slip = pos(val(e, e.rate));
    if (slip) return { r: slip, daily: e.rateSource === 'daily' };
    const d = daily(e.date);
    return d ? { r: d, daily: true } : null;
  };
  /** For USD not covered by lots: the event's slip rate first, else the daily rate (deterministic: no daily fetch needed when the slip has a rate). */
  const shortfallRate = (e: StockEvent): Q | null => pos(val(e, e.rate)) ?? daily(e.date);
  const holdingOf = (e: StockEvent): Holding => {
    const market = marketOf(e), symbol = tickerOf(e.symbol), full = (e.symbol ?? '').trim().toUpperCase();
    const key = market + '|' + symbol;
    let h = holdings.get(key);
    if (!h) {
      h = { market, symbol, querySymbol: full, shares: ZERO, costNative: ZERO, costThb: ZERO, freeShares: ZERO, costThbIncomplete: false,
        lots: [], fifoCostNative: ZERO, fifoCostThb: ZERO, fifoCostThbIncomplete: false };
      holdings.set(key, h);
    }
    else if (full.includes(':') || !h.querySymbol.includes(':')) h.querySymbol = full;
    return h;
  };
  const addLot = (h: Holding, e: StockEvent, shares: Q, costNative: Q, costThb: Q | null, free: boolean, estimated: boolean) => {
    h.lots.push({ lotId: e.id, label: `${h.symbol} ${String(h.lots.length + 1).padStart(2, '0')}`, date: e.date, free, estimated,
      sharesInitial: shares, sharesLeft: shares, costNativeInitial: costNative, costThbInitial: costThb, costNative, costThb });
  };
  /** Take `shares` from the oldest lots still held (FIFO). Partial cut = lot cost × taken ÷ lot shares left, quantized. */
  const takeFifo = (h: Holding, shares: Q) => {
    let need = shares, costNative = ZERO, costThb: Q | null = ZERO;
    const uses: LotUse[] = [];
    for (const lot of h.lots) {
      if (cmp(need, ZERO) <= 0) break;
      if (isZero(lot.sharesLeft)) continue;
      const all = cmp(need, lot.sharesLeft) >= 0;
      const take = all ? lot.sharesLeft : need;
      const cN = all ? lot.costNative : quant(div(mul(lot.costNative, take), lot.sharesLeft));
      const cT = lot.costThb === null ? null : all ? lot.costThb : quant(div(mul(lot.costThb, take), lot.sharesLeft));
      lot.costNative = sub(lot.costNative, cN);
      if (lot.costThb !== null && cT !== null) lot.costThb = sub(lot.costThb, cT);
      lot.sharesLeft = sub(lot.sharesLeft, take);
      costNative = add(costNative, cN);
      costThb = costThb !== null && cT !== null ? add(costThb, cT) : null;
      uses.push({ lotId: lot.lotId, label: lot.label, shares: take, costNative: cN, costThb: cT, all });
      need = sub(need, take);
    }
    return { costNative, costThb, uses };
  };
  const splitGain = (market: Market, costNative: Q, costThb: Q | null, gainThb: Q | null, rate: Q | null): GainSplit => {
    if (gainThb === null) return { fromPriceThb: null, fromFxThb: null };
    if (market === 'TH') return { fromPriceThb: gainThb, fromFxThb: ZERO };
    if (!rate || costThb === null) return { fromPriceThb: null, fromFxThb: null };
    const fx = sub(mul(costNative, rate), costThb);
    return { fromPriceThb: sub(gainThb, fx), fromFxThb: fx };
  };
  /** shares field for trades: missing → missing_amount, bad → bad_value; either way the event is skipped. */
  const sharesOf = (e: StockEvent): Q | null => {
    const s = val(e, e.shares);
    if (!s) { if (tryQ(e.shares) === null) warn(e.id, 'missing_amount'); return null; }
    if (s.n <= 0n) { warn(e.id, 'bad_value'); return null; }
    return s;
  };

  /** Draw USD from lots FIFO. thb = THB cost of known parts; unknown = some part could not be priced. */
  const draw = (e: StockEvent, usd: Q) => {
    let need = usd, thb = ZERO, unknown = false, est = false;
    const parts: { sourceId: string; usd: Q; thbCost: Q | null }[] = [];
    while (cmp(need, ZERO) > 0 && lots.length > 0) {
      const lot = lots[0];
      const all = cmp(need, lot.usdLeft) >= 0;
      const take = all ? lot.usdLeft : need;
      let part: Q | null = null;
      if (lot.estimated) est = true;
      if (lot.thbCostLeft) {
        part = all ? lot.thbCostLeft : quant(div(mul(lot.thbCostLeft, take), lot.usdLeft));
        thb = add(thb, part);
        lot.thbCostLeft = sub(lot.thbCostLeft, part);
      } else unknown = true;
      lot.usdLeft = sub(lot.usdLeft, take);
      parts.push({ sourceId: lot.sourceId, usd: take, thbCost: part });
      need = sub(need, take);
      if (all) lots.shift();
    }
    if (cmp(need, ZERO) > 0) {
      warn(e.id, 'missing_fx');
      est = true;
      const r = shortfallRate(e);
      if (r) thb = add(thb, mul(need, r)); else unknown = true;
    }
    if (unknown) warn(e.id, 'missing_rate');
    return { thb, unknown, parts, est };
  };

  /** Fees of a trade: total in fee currency, and whether that is the trade currency. */
  const feesOf = (e: StockEvent, tradeCur: 'USD' | 'THB') => {
    const total = add(add(nz(e, e.commission), nz(e, e.vat)), nz(e, e.otherFee));
    const cur = e.feeCurrency ?? tradeCur;
    return { total, same: cur === tradeCur };
  };
  /** Trade value before fees: slip amount wins; mismatch with price × shares warned only when price is given. */
  const tradeValue = (e: StockEvent, shares: Q): Q | null => {
    const price = val(e, e.price);
    const amount = val(e, e.amount);
    const pxs = price ? mul(price, shares) : null;
    if (amount && pxs && cmp(absQ(sub(pxs, amount)), CENT) > 0) warn(e.id, 'amount_mismatch');
    const v = amount ?? pxs;
    if (!v) warn(e.id, 'missing_amount');
    return v;
  };
  /** USD amount of an fx event: usd field, else thb ÷ rate; null → missing_amount. */
  const fxUsd = (e: StockEvent, thb: Q | null, rate: Q | null): Q | null => {
    const usd = pos(val(e, e.usd)) ?? (thb && rate ? div(thb, rate) : null);
    if (!usd) warn(e.id, 'missing_amount');
    return usd;
  };

  for (const e of evs) {
    // No field of a stock event can be negative: reject the whole event.
    if (NUM_FIELDS.some(f => { const r = tryQ(e[f]); return r !== null && r !== 'bad' && r.n < 0n; })) { warn(e.id, 'bad_value'); continue; }
    switch (e.kind) {
      case 'deposit': case 'withdraw': break;

      case 'fx_buy': {
        const rate = pos(val(e, e.rate));
        let thb = val(e, e.thb);
        const usd = fxUsd(e, thb, rate);
        if (!usd) break;
        if (!thb && rate) thb = mul(usd, rate);
        if (!thb) warn(e.id, 'missing_rate');
        lots.push({ sourceId: e.id, date: e.date, usdLeft: usd, thbCostLeft: thb, estimated: e.rateSource === 'daily' || !!e.estimated });
        break;
      }

      case 'fx_sell': {
        const rate = pos(val(e, e.rate));
        const thb = val(e, e.thb);
        const usd = fxUsd(e, thb, rate);
        if (!usd) break;
        const received = thb ?? (rate ? mul(usd, rate) : null);
        const d = draw(e, usd);
        if (!received) warn(e.id, 'missing_rate');
        const thbCost = d.unknown ? null : d.thb;
        fx.push({ eventId: e.id, date: e.date, usd, thbCost, thbReceived: received,
          gainThb: thbCost && received ? sub(received, thbCost) : null, lots: d.parts });
        break;
      }

      case 'buy': {
        const market = marketOf(e);
        const tradeCur = market === 'US' ? 'USD' : 'THB';
        const shares = sharesOf(e);
        if (!shares) break;
        const base = tradeValue(e, shares);
        if (!base) break;
        const fee = feesOf(e, tradeCur);
        const rate = fee.same ? null : rateOf(e);
        const h = holdingOf(e);
        let feeNative = ZERO;
        if (fee.same) feeNative = fee.total;
        else if (!isZero(fee.total)) {
          if (rate) feeNative = tradeCur === 'USD' ? quant(div(fee.total, rate.r)) : mul(fee.total, rate.r);
          else warn(e.id, 'missing_rate');
        }
        const costNative = add(base, feeNative);
        let costThb: Q;
        let incomplete = false;
        let feeThb: Q | null = null;
        let lotEst = !!e.estimated || !!rate?.daily;
        if (market === 'US') {
          const usdDrawn = fee.same ? costNative : base;
          const d = draw(e, usdDrawn);
          costThb = d.thb; incomplete = d.unknown;
          if (d.est) lotEst = true;
          if (fee.same) {
            if (!isZero(fee.total) && !d.unknown && !isZero(usdDrawn)) feeThb = quant(div(mul(d.thb, fee.total), usdDrawn));
          } else if (!isZero(fee.total)) { costThb = add(costThb, fee.total); feeThb = fee.total; }
        } else if (fee.same) { costThb = costNative; feeThb = fee.total; }
        else if (isZero(fee.total)) costThb = base;
        else if (rate) { feeThb = mul(fee.total, rate.r); costThb = add(base, feeThb); }
        else { costThb = base; incomplete = true; }
        h.shares = add(h.shares, shares);
        h.costNative = add(h.costNative, costNative);
        h.costThb = add(h.costThb, costThb);
        if (incomplete) h.costThbIncomplete = true;
        addLot(h, e, shares, costNative, incomplete ? null : costThb, false, lotEst);
        if (feeThb && !isZero(feeThb)) feesThb.push({ date: e.date, thb: feeThb });
        break;
      }

      case 'sell': {
        const market = marketOf(e);
        const tradeCur = market === 'US' ? 'USD' : 'THB';
        const shares = sharesOf(e);
        if (!shares) break;
        const gross = tradeValue(e, shares);
        if (!gross) break;
        const fee = feesOf(e, tradeCur);
        const rate = market === 'US' || !fee.same ? rateOf(e) : null;
        const h = holdingOf(e);

        let proceedsNative = gross;
        let proceedsThb: Q | null;
        let feeThb: Q | null = null;
        if (market === 'US') {
          const usdIn = fee.same ? sub(gross, fee.total) : gross;
          if (fee.same) proceedsNative = usdIn;
          else if (!isZero(fee.total) && rate) proceedsNative = sub(gross, quant(div(fee.total, rate.r)));
          proceedsThb = rate ? mul(usdIn, rate.r) : null;
          if (proceedsThb && !fee.same) proceedsThb = sub(proceedsThb, fee.total);
          feeThb = fee.same ? (rate ? mul(fee.total, rate.r) : null) : fee.total;
          if (cmp(usdIn, ZERO) > 0) lots.push({ sourceId: e.id, date: e.date, usdLeft: usdIn, thbCostLeft: rate ? mul(usdIn, rate.r) : null, estimated: !rate || rate.daily || !!e.estimated });
          if (!rate) warn(e.id, 'missing_rate');
          else if (rate.daily) warn(e.id, 'rate_estimated');
        } else {
          const feeNative = fee.same ? fee.total : rate ? mul(fee.total, rate.r) : null;
          if (feeNative === null) { warn(e.id, 'missing_rate'); proceedsThb = null; }
          else { proceedsNative = sub(gross, feeNative); proceedsThb = proceedsNative; feeThb = feeNative; }
        }
        if (feeThb && !isZero(feeThb)) feesThb.push({ date: e.date, thb: feeThb });

        const excess = sub(shares, h.shares);
        const over = cmp(excess, ZERO) > 0 && (isZero(h.shares) || cmp(excess, SHARE_DUST) > 0);
        if (over) warn(e.id, 'oversell');
        const sold = minQ(shares, h.shares);
        const fifo = takeFifo(h, sold);
        let costNative = ZERO, costThb = ZERO;
        if (cmp(sold, ZERO) > 0) {
          const all = cmp(sold, h.shares) === 0;
          costNative = all ? h.costNative : quant(div(mul(h.costNative, sold), h.shares));
          costThb = all ? h.costThb : quant(div(mul(h.costThb, sold), h.shares));
          const left = sub(h.shares, sold);
          h.freeShares = all ? ZERO : minQ(left, quant(div(mul(h.freeShares, left), h.shares)));
          h.shares = left;
          h.costNative = sub(h.costNative, costNative);
          h.costThb = sub(h.costThb, costThb);
        }
        const gainThb = !over && proceedsThb && !h.costThbIncomplete ? sub(proceedsThb, costThb) : null;
        const fifoGainThb = !over && proceedsThb && fifo.costThb !== null ? sub(proceedsThb, fifo.costThb) : null;
        const saleRate = market === 'US' ? rate?.r ?? null : null;
        realized.push({
          eventId: e.id, date: e.date, market, symbol: h.symbol,
          proceedsNative, costNative, gainNative: over ? null : sub(proceedsNative, costNative),
          proceedsThb, costThb, gainThb,
          ...splitGain(market, costNative, costThb, gainThb, saleRate),
          fifo: {
            costNative: fifo.costNative, costThb: fifo.costThb,
            gainNative: over ? null : sub(proceedsNative, fifo.costNative), gainThb: fifoGainThb,
            ...splitGain(market, fifo.costNative, fifo.costThb, fifoGainThb, saleRate),
            lots: fifo.uses,
          },
        });
        if (isZero(h.shares)) h.costThbIncomplete = false;
        break;
      }

      case 'dividend': {
        const market = marketOf(e);
        const whtRate = val(e, e.whtRate);
        let gross = val(e, e.gross), wht = val(e, e.wht), net = val(e, e.net);
        let estimated = !!e.estimated;
        if (gross) {
          if (!wht) wht = net ? sub(gross, net) : whtRate ? mul(gross, whtRate) : ZERO;
          if (!net) net = sub(gross, wht);
        } else if (net) {
          if (wht) gross = add(net, wht);
          else {
            const r = whtRate ?? DEFAULT_WHT[market];
            if (cmp(r, q(1)) >= 0) { warn(e.id, 'bad_value'); break; }
            gross = div(net, sub(q(1), r)); wht = sub(gross, net); estimated = true;
          }
        } else { warn(e.id, 'missing_amount'); break; }
        const g = gross!, w = wht!, n = net!;
        let grossThb: Q | null = g, whtThb: Q | null = w, netThb: Q | null = n;
        if (market === 'US') {
          const rate = rateOf(e);
          if (rate) {
            grossThb = mul(g, rate.r); whtThb = mul(w, rate.r); netThb = mul(n, rate.r);
            if (rate.daily) { estimated = true; warn(e.id, 'rate_estimated'); }
          } else { grossThb = whtThb = netThb = null; warn(e.id, 'missing_rate'); }
          if (cmp(n, ZERO) > 0) lots.push({ sourceId: e.id, date: e.date, usdLeft: n, thbCostLeft: netThb, estimated: !rate || rate.daily || !!e.estimated });
        }
        dividends.push({ eventId: e.id, date: e.date, market, symbol: e.symbol ?? '', gross: g, wht: w, net: n, grossThb, whtThb, netThb, estimated });
        break;
      }

      case 'split': {
        const from = pos(val(e, e.ratioFrom)), to = pos(val(e, e.ratioTo));
        if (!from || !to) { warn(e.id, 'bad_split'); break; }
        const h = holdingOf(e);
        const k = div(to, from);
        h.shares = mul(h.shares, k);
        h.freeShares = mul(h.freeShares, k);
        // Lots still held are rescaled; fully sold lots keep their historical share counts.
        for (const lot of h.lots) {
          if (isZero(lot.sharesLeft)) continue;
          lot.sharesInitial = mul(lot.sharesInitial, k);
          lot.sharesLeft = mul(lot.sharesLeft, k);
        }
        break;
      }

      case 'free_share': {
        const s = sharesOf(e);
        if (!s) break;
        const h = holdingOf(e);
        h.shares = add(h.shares, s);
        h.freeShares = add(h.freeShares, s);
        addLot(h, e, s, ZERO, ZERO, true, false);
        break;
      }
    }
  }

  const out = [...holdings.entries()]
    .filter(([, h]) => !isZero(h.shares))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, h]) => {
      let n = ZERO, t = ZERO, inc = false;
      for (const lot of h.lots) {
        n = add(n, lot.costNative);
        if (lot.costThb === null) { if (!isZero(lot.sharesLeft)) inc = true; } else t = add(t, lot.costThb);
      }
      h.fifoCostNative = n; h.fifoCostThb = t; h.fifoCostThbIncomplete = inc;
      return h;
    });
  return { holdings: out, usdLots: lots, realized, fx, dividends, feesThb, warnings };
}
