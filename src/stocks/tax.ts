import type { DateStr } from '../core/types';
import type { Dec, Q, StockEvent } from './types';
import { realizedAs, type CostMethod, type DividendRow, type Ledger, type RealizedView } from './ledger';
import { q, add, sub, mul, div, isZero } from './num';

/** Display-only tax facts for one calendar year (Asia/Bangkok dates). Never computes tax owed. Exact fractions, no rounding. */
export interface Line { total: Q; incomplete: boolean }
export interface DividendBlock { grossThb: Q; whtThb: Q; netThb: Q; incomplete: boolean; rows: (DividendRow & { companyTaxRate?: Dec })[] }
export interface RealizedBlock { gainThb: Q; incomplete: boolean; rows: RealizedView[]; note?: 'generally_exempt' }
export interface RemittancePart { source: 'dividend' | 'sale' | 'unused_usd'; principalThb: Q | null; gainThb: Q | null; from: string[]; incomplete: boolean }
export interface Remittance { eventId: string; date: DateStr; thb: Q | null; parts: RemittancePart[]; incomplete: boolean }
export interface TaxYear {
  year: number; month?: number;
  /** Cost method used for realized stock gains (and the sale principal of remittances). */
  method: CostMethod;
  dividendsUS: DividendBlock; dividendsTH: DividendBlock;
  realizedUS: RealizedBlock; realizedTH: RealizedBlock & { note: 'generally_exempt' };
  fxGainThb: Line; freeSharesThb: Line; feesThb: Line;
  remittances: Remittance[];
  /** THB moved to a Thai bank (withdraw events) in the year, shown beside the fx_sell based remittances. */
  withdrawals: { eventId: string; date: DateStr; thb: Q | null; incomplete: boolean }[];
}

const ZERO = q(0);
/** month 1-12 limits to that month of the year; undefined = whole year */
const inPeriod = (d: DateStr, year: number, month?: number) => d.slice(0, 4) === String(year) && (month === undefined || d.slice(5, 7) === String(month).padStart(2, '0'));
const tryQ = (d: Dec | undefined): Q | null => { if (d === undefined || d === '') return null; try { return q(d); } catch { return null; } };

function sumKnown(xs: (Q | null)[]): Line {
  let total = ZERO, incomplete = false;
  for (const x of xs) { if (x === null) incomplete = true; else total = add(total, x); }
  return { total, incomplete };
}

export function taxYear(ledger: Ledger, events: StockEvent[], year: number, month?: number, method: CostMethod = 'avg'): TaxYear {
  const realizedRows = ledger.realized.map(r => realizedAs(r, method));
  const inYear = (d: DateStr, y: number) => inPeriod(d, y, month);
  const evById = new Map(events.filter(e => !e.deleted).map(e => [e.id, e]));
  const warned = (id: string, code: string) => ledger.warnings.some(w => w.eventId === id && w.code === code);

  const dividendBlock = (market: 'US' | 'TH'): DividendBlock => {
    const rows = ledger.dividends.filter(r => r.market === market && inYear(r.date, year))
      .map(r => ({ ...r, companyTaxRate: evById.get(r.eventId)?.companyTaxRate }));
    const g = sumKnown(rows.map(r => r.grossThb)), w = sumKnown(rows.map(r => r.whtThb)), n = sumKnown(rows.map(r => r.netThb));
    return { grossThb: g.total, whtThb: w.total, netThb: n.total, incomplete: g.incomplete || w.incomplete || n.incomplete, rows };
  };
  const realizedBlock = (market: 'US' | 'TH'): RealizedBlock => {
    const rows = realizedRows.filter(r => r.market === market && inYear(r.date, year));
    const s = sumKnown(rows.map(r => r.gainThb));
    return { gainThb: s.total, incomplete: s.incomplete, rows };
  };

  const fxRows = ledger.fx.filter(f => inYear(f.date, year));
  const fxGain = sumKnown(fxRows.map(f => f.gainThb));

  const fees = ledger.feesThb.filter(f => inYear(f.date, year)).reduce((a, f) => add(a, f.thb), ZERO);
  const feesIncomplete = ledger.warnings.some(w => w.code === 'missing_rate' && inYear(evById.get(w.eventId)?.date ?? '', year)
    && (evById.get(w.eventId)?.kind === 'buy' || evById.get(w.eventId)?.kind === 'sell'));

  const freeSharesThb = sumKnown(events.filter(e => !e.deleted && e.kind === 'free_share' && inYear(e.date, year)).map(e => {
    const shares = tryQ(e.shares);
    const value = tryQ(e.amount) ?? (shares && tryQ(e.price) ? mul(shares, tryQ(e.price)!) : null);
    if (!value) return null;
    const isUS = (e.market ?? (e.symbol?.includes(':') ? 'US' : 'TH')) === 'US';
    if (!isUS) return value;
    const rate = tryQ(e.rate);
    return rate && rate.n > 0n ? mul(value, rate) : null;
  }));

  const remittances: Remittance[] = fxRows.map(f => {
    const groups = new Map<RemittancePart['source'], RemittancePart & { principalThb: Q; gainThb: Q }>();
    let covered = ZERO;
    for (const lot of f.lots) {
      covered = add(covered, lot.usd);
      const src = evById.get(lot.sourceId);
      const source: RemittancePart['source'] = src?.kind === 'dividend' ? 'dividend' : src?.kind === 'sell' ? 'sale' : 'unused_usd';
      let g = groups.get(source);
      if (!g) { g = { source, principalThb: ZERO, gainThb: ZERO, from: [], incomplete: src === undefined }; groups.set(source, g); }
      if (!g.from.includes(lot.sourceId)) g.from.push(lot.sourceId);
      const cost = lot.thbCost;
      const share = f.thbReceived ? div(mul(f.thbReceived, lot.usd), f.usd) : null; // this lot's share of the THB received
      if (!share) { g.incomplete = true; continue; }
      if (source === 'dividend') {
        g.gainThb = add(g.gainThb, share);
      } else if (source === 'sale') {
        const r = realizedRows.find(x => x.eventId === lot.sourceId);
        if (!cost || !r || isZero(r.proceedsNative) || !r.gainNative) { g.incomplete = true; continue; }
        const principal = div(mul(cost, r.costNative), r.proceedsNative);
        g.principalThb = add(g.principalThb, principal);
        g.gainThb = add(g.gainThb, sub(share, principal));
      } else {
        if (!cost) { g.incomplete = true; continue; }
        g.principalThb = add(g.principalThb, cost);
        g.gainThb = add(g.gainThb, sub(share, cost));
      }
    }
    const parts = [...groups.values()].map(p => (f.thbReceived ? p : { ...p, principalThb: null, gainThb: null, incomplete: true }));
    const uncovered = div(sub(f.usd, covered), f.usd).n !== 0n; // USD not backed by any lot (missing_fx)
    return { eventId: f.eventId, date: f.date, thb: f.thbReceived, parts, incomplete: uncovered || f.thbReceived === null || parts.some(p => p.incomplete) };
  });

  const withdrawals = events.filter(e => !e.deleted && e.kind === 'withdraw' && inYear(e.date, year))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1))
    .map(e => { const thb = tryQ(e.thb); return { eventId: e.id, date: e.date, thb, incomplete: thb === null }; });

  return {
    year, ...(month !== undefined ? { month } : {}), method,
    dividendsUS: dividendBlock('US'), dividendsTH: dividendBlock('TH'),
    realizedUS: realizedBlock('US'), realizedTH: { ...realizedBlock('TH'), note: 'generally_exempt' },
    fxGainThb: fxGain, freeSharesThb, feesThb: { total: fees, incomplete: feesIncomplete },
    remittances, withdrawals,
  };
}
