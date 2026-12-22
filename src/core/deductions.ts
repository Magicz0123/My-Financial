import type { Category, Satang, Tx } from './types';

/** Deduction caps as stored in settings: accept only a plain object of integer satang; anything else (e.g. JSON text
 * from an old backend pull) counts as no caps. Never throws. */
export function capsOf(v: unknown): Record<string, Satang> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, Satang> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x === 'number' && Number.isSafeInteger(x)) out[k] = x;
  return out;
}

/**
 * Counted: expense (own share = amount - splits), bill, savings_spend, extra_spend. Refunds are SUBTRACTED (refund's category,
 * else the original's via refundOf), so totals are signed and can go negative. All other kinds are ignored.
 * Yearly (calendar, Bangkok date) sum of expense txs whose category or an ancestor carries a deductionType. Display only. */
export function deductionsYear(txs: Tx[], categories: Category[], capsIn: unknown, year: number, month?: number): { type: string; total: Satang; cap?: Satang }[] {
  const caps = capsOf(capsIn);
  const byId = new Map(categories.map(c => [c.id, c]));
  const typeOf = (id?: string): string | undefined => {
    const seen = new Set<string>();
    let c = id ? byId.get(id) : undefined;
    while (c && !seen.has(c.id)) {
      if (c.deductionType) return c.deductionType;
      seen.add(c.id);
      c = c.parentId ? byId.get(c.parentId) : undefined;
    }
    return undefined;
  };
  const txById = new Map(txs.map(t => [t.id, t]));
  const totals = new Map<string, Satang>();
  for (const t of txs) {
    if (t.deleted || t.date.slice(0, 4) !== String(year)) continue;
    if (month !== undefined && t.date.slice(5, 7) !== String(month).padStart(2, '0')) continue;
    let amount: number;
    if (t.kind === 'expense') amount = t.amount - (t.splits ?? []).reduce((s, x) => s + x.amount, 0);
    else if (t.kind === 'bill' || t.kind === 'savings_spend' || t.kind === 'extra_spend') amount = t.amount;
    else if (t.kind === 'refund') amount = -t.amount;
    else continue;
    const catId = t.categoryId ?? (t.kind === 'refund' && t.refundOf ? txById.get(t.refundOf)?.categoryId : undefined);
    const type = typeOf(catId);
    if (type) totals.set(type, (totals.get(type) ?? 0) + amount);
  }
  for (const type of Object.keys(caps)) if (!totals.has(type)) totals.set(type, 0);
  return [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([type, total]) => (Object.prototype.hasOwnProperty.call(caps, type) ? { type, total, cap: caps[type] } : { type, total }));
}
