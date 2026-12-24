import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { categoryOfItem, forgetItem, rememberedItems, rememberItems } from './itemCats';

beforeEach(() => { const mem = new Map<string, string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }); });
afterEach(() => vi.unstubAllGlobals());

describe('categories of items', () => {
  it('remembers, replaces with the latest choice and counts what is new', () => {
    expect(rememberItems([['ไข่ไก่', 'food'], ['สบู่ก้อน', 'use']])).toBe(2);
    expect(rememberItems([['ไข่ไก่', 'food'], ['สบู่ก้อน', 'home']])).toBe(1);
    expect(categoryOfItem('สบู่ก้อน')).toBe('home');
    expect(rememberedItems()).toHaveLength(2);
  });
  it('does not guess for a short look-alike or another size', () => {
    rememberItems([['น้ำแดง', 'drink'], ['น้ำดื่ม 600 มล.', 'drink']]);
    expect(categoryOfItem('น้ำแข็ง')).toBeNull();
    expect(categoryOfItem('น้ำดื่ม 1500 มล.')).toBeNull();
  });
  it('a long name with one wrong letter is the same item, and is kept once', () => {
    rememberItems([['น้ำยาปรับผ้านุ่มกลิ่นดอกไม้', 'use']]);
    expect(categoryOfItem('น้ำยาปรับผ้านุ่มกลิ่นดอกไม')).toBe('use');
    rememberItems([['น้ำยาปรับผ้านุ่มกลิ่นดอกไม', 'home']]);
    expect(rememberedItems()).toHaveLength(1);
  });
  it('forgets one item and ignores an empty name', () => {
    rememberItems([['ไข่ไก่', 'food'], ['', 'food'], ['นม', 'drink']]);
    forgetItem('ไข่ไก่');
    expect(rememberedItems()).toEqual([['นม', 'drink']]);
  });
  it('broken or refused storage only means nothing is remembered', () => {
    vi.stubGlobal('localStorage', { getItem: () => '{bad', setItem: () => { throw new Error('full'); } });
    expect(rememberItems([['นม', 'drink']])).toBe(0);
    expect(categoryOfItem('นม')).toBeNull();
  });
});
