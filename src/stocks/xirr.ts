import type { DateStr } from '../core/types';
import type { Dec, Q, StockEvent } from './types';
import type { Ledger } from './ledger';
import { marketOf } from './ledger';
import type { PortfolioRow } from './portfolio';
import { add, cmp, fmtQ, isZero, mul, q } from './num';
import { tradeView } from './tradeView';

/**
 * Money-weighted annual return (XIRR) of the whole portfolio in baht.
 * Cash flows stay exact (Q); only the rate search uses float, and the rate is for display only.
 */

/** + = money back to the investor, − = money put in. */
export interface Flow { date: DateStr; amount: Q }
export interface XirrResult {
  /** Annual rate (0.1 = 10%); null = show "—". */
  rate: number | null;
  /** Some input was a stand-in or unknown (end value estimated or a flow without a THB amount): label the rate "ประมาณ". */
  estimated: boolean;
  /** Some unpriced holding was counted at its THB cost (0% assumed). */
  atCost: boolean;
  reason?: 'short' | 'no_flows' | 'no_solution' | EndValue['reason'];
}
/**
 * End value for XIRR, independent of cost status and cost method.
 * valueThb null = cannot be valued ("—"): USD held with no rate at all, or stand-ins over half of the value.
 */
export interface EndValue { valueThb: Q | null; estimated: boolean; atCost: boolean; reason?: 'no_rate' | 'too_much_estimated' }

/**
 * Every priced holding at its value (whatever its cost status), USD cash at the current (or fallback) rate whatever its
 * THB cost, each unpriced holding at its known average THB cost (0% assumed; unknown cost → skipped).
 * rows = portfolioSummary rows valued with the same usdThbNow (row values do not depend on the method).
 */
export function xirrEndValue(ledger: Ledger, rows: PortfolioRow[], usdThbNow: Q | null, rateEstimated: boolean): EndValue {
  const usdHeld = ledger.holdings.some(h => h.market === 'US') || ledger.usdLots.some(l => !isZero(l.usdLeft));
  if (usdHeld && usdThbNow === null) return { valueThb: null, estimated: true, atCost: false, reason: 'no_rate' };
  let value = q(0), standIn = q(0), atCost = false, skipped = false;
  for (const h of ledger.holdings) {
    const row = rows.find(r => r.market === h.market && r.symbol === h.symbol);
    if (row?.valueThb !== undefined) { value = add(value, row.valueThb); continue; }
    if (h.costThbIncomplete) { skipped = true; continue; }
    value = add(value, h.costThb); standIn = add(standIn, h.costThb); atCost = true;
  }
  if (usdThbNow) for (const l of ledger.usdLots) value = add(value, mul(l.usdLeft, usdThbNow));
  const estimated = atCost || skipped || (usdHeld && rateEstimated);
  if (cmp(mul(standIn, q(2)), value) > 0) return { valueThb: null, estimated, atCost, reason: 'too_much_estimated' };
  return { valueThb: value, estimated, atCost };
}

const MIN_DAYS = 30;
const LO = -0.99, HI = 10;
const dayNo = (d: DateStr): number => {
  const [y, m, dd] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, dd) / 86400000;
};

/** Bisection on NPV(r) = Σ a·(1+r)^(−days/365) over −99% … +1000%. No sign change → null. */
export function xirr(flows: { date: DateStr; amount: number }[]): number | null {
  if (flows.length < 2) return null;
  const t0 = Math.min(...flows.map(f => dayNo(f.date)));
  const xs = flows.map(f => ({ y: (dayNo(f.date) - t0) / 365, a: f.amount }));
  const npv = (r: number) => xs.reduce((s, x) => s + x.a / Math.pow(1 + r, x.y), 0);
  let lo = LO, hi = HI, flo = npv(lo), fhi = npv(hi);
  if (!Number.isFinite(flo) || !Number.isFinite(fhi)) return null;
  if (flo === 0) return lo;
  if (fhi === 0) return hi;
  if (Math.sign(flo) === Math.sign(fhi)) return null;
  for (let i = 0; i < 200 && hi - lo > 1e-12; i++) {
    const mid = (lo + hi) / 2, fm = npv(mid);
    if (fm === 0) return mid;
    if (Math.sign(fm) === Math.sign(flo)) { lo = mid; flo = fm; } else hi = mid;
  }
  return (lo + hi) / 2;
}

const posQ = (d: Dec | null | undefined): Q | null => {
  if (d === undefined || d === null || d === '') return null;
  try { const x = q(d); return x.n > 0n ? x : null; } catch { return null; }
};
const neg = (a: Q): Q => ({ n: -a.n, d: a.d });

/**
 * Investor-side THB flows (spec 2026-12-22 §6): fx_buy −thb, fx_sell +thb; TH buy −(value + fees), TH sell +(value − fees),
 * TH dividend +net. US trades, US dividends, deposit and withdraw are not flows (they stay inside the portfolio value).
 * A flow whose THB amount cannot be known is skipped and reported as unknown.
 */
export function portfolioFlows(events: StockEvent[], ledger: Ledger, dailyRate: (date: DateStr) => Dec | null): { flows: Flow[]; unknown: boolean } {
  const bad = new Set(ledger.warnings.filter(w => w.code === 'bad_value').map(w => w.eventId));
  const flows: (Flow & { k: string })[] = [];
  let unknown = false;
  const push = (e: StockEvent, a: Q | null, sign: 1 | -1) => {
    if (a === null) { unknown = true; return; }
    flows.push({ date: e.date, amount: sign < 0 ? neg(a) : a, k: e.date + '\u0000' + e.createdAt + '\u0000' + e.id });
  };
  for (const e of events) {
    if (e.deleted) continue;
    const isFlow = e.kind === 'fx_buy' || e.kind === 'fx_sell' || (marketOf(e) === 'TH' && (e.kind === 'buy' || e.kind === 'sell'));
    if (!isFlow) continue;
    if (bad.has(e.id)) { unknown = true; continue; }
    if (e.kind === 'fx_buy' || e.kind === 'fx_sell') {
      const usd = posQ(e.usd), rate = posQ(e.rate);
      const thb = posQ(e.thb) ?? (usd && rate ? mul(usd, rate) : null);
      push(e, thb, e.kind === 'fx_buy' ? -1 : 1);
    } else {
      const rate = posQ(e.rate) ?? posQ(dailyRate(e.date)); // only used when a TH fee is in USD
      push(e, tradeView(e, rate)?.thb ?? null, e.kind === 'buy' ? -1 : 1);
    }
  }
  for (const d of ledger.dividends) {
    if (d.market !== 'TH') continue;
    const ev = events.find(e => e.id === d.eventId);
    if (d.netThb === null) { unknown = true; continue; }
    flows.push({ date: d.date, amount: d.netThb, k: d.date + '\u0000' + (ev?.createdAt ?? '') + '\u0000' + d.eventId });
  }
  flows.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  return { flows: flows.map(({ date, amount }) => ({ date, amount })), unknown };
}

/** XIRR with the end value (xirrEndValue) today as the final inflow. "—" when under 30 days of history, no flows, no end value, or no solution. */
export function portfolioXirr(
  events: StockEvent[], ledger: Ledger, dailyRate: (date: DateStr) => Dec | null,
  end: EndValue, today: DateStr,
): XirrResult {
  const { flows, unknown } = portfolioFlows(events, ledger, dailyRate);
  const estimated = unknown || end.estimated;
  const atCost = end.atCost;
  if (flows.length === 0) return { rate: null, estimated, atCost, reason: 'no_flows' };
  if (dayNo(today) - dayNo(flows[0].date) < MIN_DAYS) return { rate: null, estimated, atCost, reason: 'short' };
  if (end.valueThb === null) return { rate: null, estimated, atCost, reason: end.reason };
  const num = (a: Q) => Number(fmtQ(a, 6));
  const rate = xirr([...flows.map(f => ({ date: f.date, amount: num(f.amount) })), { date: today, amount: num(end.valueThb) }]);
  return rate === null ? { rate: null, estimated, atCost, reason: 'no_solution' } : { rate, estimated, atCost };
}
