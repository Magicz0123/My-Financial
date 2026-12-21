import type { Category, Satang, Tx } from './types';

/** Yearly (calendar, Bangkok date) sum of expense txs whose category or an ancestor carries a deductionType. Display only. */
export function deductionsYear(txs: Tx[], categories: Category[], caps: Record<string, Satang>, year: number): { type: string; total: Satang; cap?: Satang }[] {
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
  const totals = new Map<string, Satang>();
  for (const t of txs) {
    if (t.deleted || t.kind !== 'expense' || t.date.slice(0, 4) !== String(year)) continue;
    const type = typeOf(t.categoryId);
    if (type) totals.set(type, (totals.get(type) ?? 0) + t.amount);
  }
  for (const type of Object.keys(caps)) if (!totals.has(type)) totals.set(type, 0);
  return [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([type, total]) => (type in caps ? { type, total, cap: caps[type] } : { type, total }));
}
