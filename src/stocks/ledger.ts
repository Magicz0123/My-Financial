import type { DateStr } from '../core/types';
import type { Dec, Market, Q, StockEvent } from './types';
import { q, add, sub, mul, div, cmp, isZero } from './num';

/** A USD lot. thbCostLeft null = THB cost unknown (no slip rate and no daily rate). */
export interface UsdLot { sourceId: string; date: DateStr; usdLeft: Q; thbCostLeft: Q | null; estimated: boolean }
/** Average cost = cost ÷ shares (display only). costThbIncomplete: some THB cost could not be priced (missing_rate). */
export interface Holding { market: Market; symbol: string; shares: Q; costNative: Q; costThb: Q; freeShares: Q; costThbIncomplete: boolean }
/** THB fields are null when no rate was available for that event (never guessed). */
export interface Realized {
  eventId: string; date: DateStr; market: Market; symbol: string;
  proceedsNative: Q; costNative: Q; gainNative: Q;
  proceedsThb: Q | null; costThb: Q; gainThb: Q | null;
}
export interface FxRealized { eventId: string; date: DateStr; usd: Q; thbCost: Q | null; thbReceived: Q | null; gainThb: Q | null; lots: { sourceId: string; usd: Q; thbCost: Q | null }[] }
export interface DividendRow {
  eventId: string; date: DateStr; market: Market; symbol: string;
  gross: Q; wht: Q; net: Q; grossThb: Q | null; whtThb: Q | null; netThb: Q | null; estimated: boolean;
}
export type LedgerWarning = 'missing_fx' | 'oversell' | 'rate_estimated' | 'amount_mismatch' | 'missing_rate';
export interface Ledger {
  holdings: Holding[]; usdLots: UsdLot[]; realized: Realized[]; fx: FxRealized[]; dividends: DividendRow[];
  feesThb: { date: DateStr; thb: Q }[];
  warnings: { eventId: string; code: LedgerWarning }[];
}

const ZERO = q(0);
const CENT = q('0.01');
const opt = (d?: Dec): Q | null => (d === undefined || d === '' ? null : q(d));
const nz = (d?: Dec): Q => opt(d) ?? ZERO;
const minQ = (a: Q, b: Q) => (cmp(a, b) <= 0 ? a : b);
const absQ = (a: Q): Q => (a.n < 0n ? { n: -a.n, d: a.d } : a);
const marketOf = (e: StockEvent): Market => e.market ?? (e.symbol?.includes(':') ? 'US' : 'TH');

function byOrder(a: StockEvent, b: StockEvent): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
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

  const warn = (eventId: string, code: LedgerWarning) => {
    if (!warnings.some(w => w.eventId === eventId && w.code === code)) warnings.push({ eventId, code });
  };
  /** Slip rate first, else daily rate. daily = estimated. */
  const rateOf = (e: StockEvent): { r: Q; daily: boolean } | null => {
    if (opt(e.rate)) return { r: q(e.rate!), daily: e.rateSource === 'daily' };
    const d = dailyRate(e.date);
    return d ? { r: q(d), daily: true } : null;
  };
  /** For USD not covered by lots: daily rate first (missing_fx rule), else the slip rate. */
  const shortfallRate = (e: StockEvent): Q | null => {
    const d = dailyRate(e.date);
    return d ? q(d) : opt(e.rate);
  };
  const holdingOf = (e: StockEvent): Holding => {
    const market = marketOf(e), symbol = e.symbol ?? '';
    const key = market + '|' + symbol;
    let h = holdings.get(key);
    if (!h) { h = { market, symbol, shares: ZERO, costNative: ZERO, costThb: ZERO, freeShares: ZERO, costThbIncomplete: false }; holdings.set(key, h); }
    return h;
  };

  /** Draw USD from lots FIFO. thb = THB cost of known parts; unknown = some part could not be priced. */
  const draw = (e: StockEvent, usd: Q) => {
    let need = usd, thb = ZERO, unknown = false;
    const parts: { sourceId: string; usd: Q; thbCost: Q | null }[] = [];
    while (cmp(need, ZERO) > 0 && lots.length > 0) {
      const lot = lots[0];
      const take = minQ(need, lot.usdLeft);
      let part: Q | null = null;
      if (lot.thbCostLeft) {
        part = cmp(take, lot.usdLeft) === 0 ? lot.thbCostLeft : div(mul(lot.thbCostLeft, take), lot.usdLeft);
        thb = add(thb, part);
        lot.thbCostLeft = sub(lot.thbCostLeft, part);
      } else unknown = true;
      lot.usdLeft = sub(lot.usdLeft, take);
      parts.push({ sourceId: lot.sourceId, usd: take, thbCost: part });
      need = sub(need, take);
      if (isZero(lot.usdLeft)) lots.shift();
    }
    if (cmp(need, ZERO) > 0) {
      warn(e.id, 'missing_fx');
      const r = shortfallRate(e);
      if (r) thb = add(thb, mul(need, r)); else unknown = true;
    }
    if (unknown) warn(e.id, 'missing_rate');
    return { thb, unknown, parts };
  };

  /** Fees of a trade: total in fee currency, split by whether it is the trade currency. */
  const feesOf = (e: StockEvent, tradeCur: 'USD' | 'THB') => {
    const total = add(add(nz(e.commission), nz(e.vat)), nz(e.otherFee));
    const cur = e.feeCurrency ?? tradeCur;
    return { total, same: cur === tradeCur };
  };

  for (const e of evs) {
    switch (e.kind) {
      case 'deposit': case 'withdraw': break;

      case 'fx_buy': {
        const usd = nz(e.usd);
        let thb = opt(e.thb);
        if (!thb && opt(e.rate)) thb = mul(usd, q(e.rate!));
        if (!thb) warn(e.id, 'missing_rate');
        if (!isZero(usd)) lots.push({ sourceId: e.id, date: e.date, usdLeft: usd, thbCostLeft: thb, estimated: e.rateSource === 'daily' || !!e.estimated });
        break;
      }

      case 'fx_sell': {
        const usd = nz(e.usd);
        let thbReceived = opt(e.thb);
        if (!thbReceived && opt(e.rate)) thbReceived = mul(usd, q(e.rate!));
        const d = draw(e, usd);
        const received = thbReceived;
        if (!received) warn(e.id, 'missing_rate');
        const thbCost = d.unknown ? null : d.thb;
        fx.push({ eventId: e.id, date: e.date, usd, thbCost, thbReceived: received,
          gainThb: thbCost && received ? sub(received, thbCost) : null, lots: d.parts });
        break;
      }

      case 'buy': {
        const market = marketOf(e);
        const tradeCur = market === 'US' ? 'USD' : 'THB';
        const shares = nz(e.shares);
        const pxs = mul(nz(e.price), shares);
        const amount = opt(e.amount);
        if (amount && cmp(absQ(sub(pxs, amount)), CENT) > 0) warn(e.id, 'amount_mismatch');
        const base = amount ?? pxs;
        const fee = feesOf(e, tradeCur);
        const rate = rateOf(e);
        const h = holdingOf(e);
        let feeNative = ZERO;
        if (fee.same) feeNative = fee.total;
        else if (!isZero(fee.total)) {
          if (rate) feeNative = tradeCur === 'USD' ? div(fee.total, rate.r) : mul(fee.total, rate.r);
          else warn(e.id, 'missing_rate');
        }
        const costNative = add(base, feeNative);
        let costThb: Q;
        let incomplete = false;
        let feeThb: Q | null = null;
        if (market === 'US') {
          const usdDrawn = fee.same ? costNative : base;
          const d = draw(e, usdDrawn);
          costThb = d.thb; incomplete = d.unknown;
          if (fee.same) {
            if (!isZero(fee.total) && !d.unknown) feeThb = div(mul(d.thb, fee.total), usdDrawn);
          } else if (!isZero(fee.total)) { costThb = add(costThb, fee.total); feeThb = fee.total; }
        } else {
          if (fee.same) { costThb = costNative; feeThb = fee.total; }
          else if (rate || isZero(fee.total)) { costThb = add(base, mul(fee.total, rate ? rate.r : ZERO)); feeThb = rate ? mul(fee.total, rate.r) : null; }
          else { costThb = base; incomplete = true; }
        }
        h.shares = add(h.shares, shares);
        h.costNative = add(h.costNative, costNative);
        h.costThb = add(h.costThb, costThb);
        if (incomplete) h.costThbIncomplete = true;
        if (feeThb && !isZero(feeThb)) feesThb.push({ date: e.date, thb: feeThb });
        break;
      }

      case 'sell': {
        const market = marketOf(e);
        const tradeCur = market === 'US' ? 'USD' : 'THB';
        const shares = nz(e.shares);
        const gross = opt(e.amount) ?? mul(nz(e.price), shares);
        if (opt(e.amount) && cmp(absQ(sub(mul(nz(e.price), shares), q(e.amount!))), CENT) > 0) warn(e.id, 'amount_mismatch');
        const fee = feesOf(e, tradeCur);
        const rate = market === 'US' || !fee.same ? rateOf(e) : null;
        const h = holdingOf(e);

        // proceeds in trade currency and in THB
        let proceedsNative = gross;
        let proceedsThb: Q | null;
        let feeThb: Q | null = null;
        if (market === 'US') {
          const usdIn = fee.same ? sub(gross, fee.total) : gross;
          if (fee.same) proceedsNative = usdIn;
          else if (!isZero(fee.total) && rate) proceedsNative = sub(gross, div(fee.total, rate.r));
          proceedsThb = rate ? mul(usdIn, rate.r) : null;
          if (proceedsThb && !fee.same) proceedsThb = sub(proceedsThb, fee.total);
          feeThb = fee.same ? (rate ? mul(fee.total, rate.r) : null) : fee.total;
          if (!isZero(usdIn)) lots.push({ sourceId: e.id, date: e.date, usdLeft: usdIn, thbCostLeft: rate ? mul(usdIn, rate.r) : null, estimated: !rate || rate.daily || !!e.estimated });
          if (!rate) warn(e.id, 'missing_rate');
          else if (rate.daily) warn(e.id, 'rate_estimated');
        } else {
          const feeNative = fee.same ? fee.total : rate ? mul(fee.total, rate.r) : null;
          if (feeNative === null) { warn(e.id, 'missing_rate'); proceedsThb = null; }
          else { proceedsNative = sub(gross, feeNative); proceedsThb = proceedsNative; feeThb = feeNative; }
        }
        if (feeThb && !isZero(feeThb)) feesThb.push({ date: e.date, thb: feeThb });

        // cost removed, average cost
        if (cmp(shares, h.shares) > 0) warn(e.id, 'oversell');
        const sold = minQ(shares, h.shares);
        let costNative = ZERO, costThb = ZERO;
        if (cmp(sold, ZERO) > 0) {
          const all = cmp(sold, h.shares) === 0;
          costNative = all ? h.costNative : div(mul(h.costNative, sold), h.shares);
          costThb = all ? h.costThb : div(mul(h.costThb, sold), h.shares);
          const left = sub(h.shares, sold);
          h.freeShares = all ? ZERO : div(mul(h.freeShares, left), h.shares);
          h.shares = left;
          h.costNative = sub(h.costNative, costNative);
          h.costThb = sub(h.costThb, costThb);
        }
        realized.push({
          eventId: e.id, date: e.date, market, symbol: h.symbol,
          proceedsNative, costNative, gainNative: sub(proceedsNative, costNative),
          proceedsThb, costThb, gainThb: proceedsThb && !h.costThbIncomplete ? sub(proceedsThb, costThb) : null,
        });
        if (isZero(h.shares)) h.costThbIncomplete = false;
        break;
      }

      case 'dividend': {
        const market = marketOf(e);
        const whtRate = opt(e.whtRate);
        let gross = opt(e.gross), wht = opt(e.wht), net = opt(e.net);
        let estimated = !!e.estimated;
        if (gross) {
          if (!wht) wht = net ? sub(gross, net) : whtRate ? mul(gross, whtRate) : ZERO;
          if (!net) net = sub(gross, wht);
        } else if (net) {
          if (wht) gross = add(net, wht);
          else if (whtRate) { gross = div(net, sub(q(1), whtRate)); wht = sub(gross, net); estimated = true; }
          else { gross = net; wht = ZERO; }
        } else { gross = ZERO; wht = ZERO; net = ZERO; }
        const g = gross!, w = wht!, n = net!;
        let grossThb: Q | null = g, whtThb: Q | null = w, netThb: Q | null = n;
        if (market === 'US') {
          const rate = rateOf(e);
          if (rate) {
            grossThb = mul(g, rate.r); whtThb = mul(w, rate.r); netThb = mul(n, rate.r);
            if (rate.daily) { estimated = true; warn(e.id, 'rate_estimated'); }
          } else { grossThb = whtThb = netThb = null; warn(e.id, 'missing_rate'); }
          if (!isZero(n)) lots.push({ sourceId: e.id, date: e.date, usdLeft: n, thbCostLeft: netThb, estimated: !rate || rate.daily || !!e.estimated });
        }
        dividends.push({ eventId: e.id, date: e.date, market, symbol: e.symbol ?? '', gross: g, wht: w, net: n, grossThb, whtThb, netThb, estimated });
        break;
      }

      case 'split': {
        const from = opt(e.ratioFrom), to = opt(e.ratioTo);
        if (!from || !to || isZero(from)) break;
        const h = holdingOf(e);
        const k = div(to, from);
        h.shares = mul(h.shares, k);
        h.freeShares = mul(h.freeShares, k);
        break;
      }

      case 'free_share': {
        const h = holdingOf(e);
        const s = nz(e.shares);
        h.shares = add(h.shares, s);
        h.freeShares = add(h.freeShares, s);
        break;
      }
    }
  }

  const out = [...holdings.entries()]
    .filter(([, h]) => !isZero(h.shares))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, h]) => h);
  return { holdings: out, usdLots: lots, realized, fx, dividends, feesThb, warnings };
}
