import { describe, expect, it } from 'vitest';
import { groupItems } from './itemGroups';

const items = [{ name: 'ไข่ไก่', amount: 6000 }, { name: 'บะหมี่', amount: 1000 }, { name: 'สบู่ก้อน', amount: 4000 }];
const cat = (m: Record<string, string>) => (n: string) => m[n] ?? null;
const all = cat({ ไข่ไก่: 'food', บะหมี่: 'food', สบู่ก้อน: 'use' });

describe('groupItems', () => {
  it('puts items of one category together, in the order they appear', () => {
    const g = groupItems(items, 11000, all);
    expect(g.groups.map((x) => [x.categoryId, x.amount, x.items.map((i) => i.name)])).toEqual([['food', 7000, ['ไข่ไก่', 'บะหมี่']], ['use', 4000, ['สบู่ก้อน']]]);
    expect([g.unknown, g.rest, g.off]).toEqual([[], 0, 0]);
  });
  it('leaves an item without a category in unknown', () => {
    const g = groupItems(items, 11000, cat({ ไข่ไก่: 'food' }));
    expect(g.unknown.map((x) => x.name)).toEqual(['บะหมี่', 'สบู่ก้อน']);
  });
  it('shares a discount by size and always adds up to the total', () => {
    const g = groupItems(items, 10000, all);
    expect(g.off).toBe(1000);
    expect(g.groups.map((x) => x.amount)).toEqual([6364, 3636]);
    for (const total of [1, 3, 777, 9999, 10999]) expect(groupItems(items, total, all).groups.reduce((a, x) => a + x.amount, 0)).toBe(total);
  });
  it('what was not read has to be placed too, under the empty name', () => {
    const g = groupItems(items, 12500, all);
    expect(g.rest).toBe(1500);
    expect(g.unknown).toEqual([{ name: '', amount: 1500 }]);
    const h = groupItems(items, 12500, (n) => (n === '' ? 'use' : all(n)));
    expect(h.groups.map((x) => x.amount)).toEqual([7000, 5500]);
    expect(h.unknown).toEqual([]);
  });
});
