import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Categories } from './Categories';
import { state, discardLocal } from '../data/store';
import { navigate, route } from './router';
import type { AppState } from '../core/types';

function baseState(): AppState {
  return {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {}, wallets: [],
    categories: [
      { id: 'c1', name: 'อาหาร', emoji: '🍜', color: '#21754c', kind: 'expense' },
      { id: 'c1a', name: 'กาแฟ', emoji: '☕', color: '#21754c', kind: 'expense', parentId: 'c1' },
    ],
    txs: [], friends: [], bills: [], pending: [],
  };
}
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
const idle = (c: { getAllByRole: (r: string) => HTMLElement[] }) => waitFor(() => expect(c.getAllByRole('button').every((b) => !(b as HTMLButtonElement).disabled)).toBe(true));
const cat = (id: string) => state.value!.categories.find((c) => c.id === id)!;

const at = (sub: string) => { navigate('#/categories/' + sub); return render(<Categories />); };

beforeEach(async () => {
  navigate('#/categories');
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  state.value = baseState();
});
afterEach(() => cleanup());

describe('Categories', () => {
  it('first page: one tile per main category with its number of sub-categories; expense and income apart', () => {
    state.value = { ...baseState(), categories: [...baseState().categories, { id: 'i1', name: 'โบนัส', emoji: '💵', color: '#000000', kind: 'income' }, { id: 'lost', name: 'กำพร้า', emoji: '❓', color: '#000000', kind: 'expense', parentId: 'gone' }] };
    const { container } = render(<Categories />);
    const tiles = [...container.querySelectorAll('.cat-tile')].map((a) => [a.getAttribute('href'), a.textContent]);
    expect(tiles).toEqual([['#/categories/c1', '🍜อาหาร1 หมวดย่อย'], ['#/categories/lost', '❓กำพร้า'], ['#/categories/i1', '💵โบนัส']]);
    expect(container.querySelectorAll('input')).toHaveLength(0);
  });
  it('a main category page lists its sub-categories and can add one', () => {
    const { container } = at('c1');
    expect([...container.querySelectorAll('.cat-tile')].map((a) => a.getAttribute('href'))).toEqual(['#/categories/c1a', '#/categories/new?parent=c1']);
  });
  it('a category that does not exist says so', () => {
    expect(at('nope').getByText('ไม่พบหมวดนี้')).toBeTruthy();
  });

  it('adds a main category with name, emoji and colour', async () => {
    const { getByText, getByLabelText } = at('new');
    type(getByLabelText('ชื่อหมวด'), 'เดินทาง');
    type(getByLabelText('อีโมจิ'), '🚌');
    fireEvent.input(getByLabelText('สี'), { target: { value: '#c07c2a' } });
    fireEvent.click(getByText('บันทึกหมวด'));
    await waitFor(() => expect(state.value!.categories).toHaveLength(3));
    expect(state.value!.categories[2]).toMatchObject({ name: 'เดินทาง', emoji: '🚌', color: '#c07c2a', kind: 'expense' });
    expect(state.value!.categories[2].parentId).toBeUndefined();
  });

  it('subcategory inherits parent color (no picker; follows parent edits)', async () => {
    const view = at('new?parent=c1');
    const { getByText, getByLabelText, queryByLabelText } = view;
    expect((getByLabelText('อยู่ใต้หมวดหลัก') as HTMLSelectElement).value).toBe('c1');
    expect(queryByLabelText('สี')).toBeNull();
    type(getByLabelText('ชื่อหมวด'), 'ข้าว');
    type(getByLabelText('อีโมจิ'), '🍚');
    fireEvent.click(getByText('บันทึกหมวด'));
    await waitFor(() => expect(state.value!.categories).toHaveLength(3));
    expect(state.value!.categories[2]).toMatchObject({ name: 'ข้าว', parentId: 'c1', color: '#21754c', kind: 'expense' });
    await waitFor(() => expect(route.value).toBe('#/categories/c1'));
    await idle(view);

    // เปลี่ยนสีหมวดหลัก → หมวดย่อยตามทั้งหมด
    fireEvent.input(getByLabelText('สี'), { target: { value: '#7a6aae' } });
    fireEvent.click(getByText('บันทึกหมวด'));
    await waitFor(() => expect(cat('c1').color).toBe('#7a6aae'));
    await waitFor(() => expect(cat('c1a').color).toBe('#7a6aae'));
    await waitFor(() => expect(state.value!.categories.filter((c) => c.parentId === 'c1').every((c) => c.color === '#7a6aae')).toBe(true));
  });

  it('edits name and emoji of a subcategory without touching its colour', async () => {
    const { getByText, getByLabelText } = at('c1a');
    type(getByLabelText('ชื่อหมวด'), 'ลาเต้');
    fireEvent.click(getByText('บันทึกหมวด'));
    await waitFor(() => expect(cat('c1a').name).toBe('ลาเต้'));
    expect(cat('c1a').color).toBe('#21754c');
  });

  it('archives and restores; archiving a main archives its subs', async () => {
    const view = at('c1');
    const { getByText } = view;
    fireEvent.click(getByText('เก็บหมวดนี้'));
    await waitFor(() => expect(cat('c1').archived).toBe(true));
    await waitFor(() => expect(cat('c1a').archived).toBe(true));
    await waitFor(() => expect(route.value).toBe('#/categories'));
    expect(getByText('หมวดที่เก็บไว้')).toBeTruthy();
    view.unmount();
    fireEvent.click(at('c1').getByText('นำกลับ'));
    await waitFor(() => expect(cat('c1').archived).toBe(false));
  });

  it('rejects an empty name', async () => {
    const { getByText, findByText } = at('new');
    fireEvent.click(getByText('บันทึกหมวด'));
    await findByText('ใส่ชื่อหมวดก่อนนะ');
    expect(state.value!.categories).toHaveLength(2);
  });

  it('saves the tax-deduction type on a category, and clears it', async () => {
    const { getByText, getByLabelText, unmount } = at('c1');
    fireEvent.change(getByLabelText('ใช้ลดหย่อนภาษี'), { target: { value: 'rmf' } });
    fireEvent.click(getByText('บันทึกหมวด'));
    await waitFor(() => expect(cat('c1').deductionType).toBe('rmf'));
    unmount();
    const b = at('c1');
    expect((b.getByLabelText('ใช้ลดหย่อนภาษี') as HTMLSelectElement).value).toBe('rmf');
    fireEvent.change(b.getByLabelText('ใช้ลดหย่อนภาษี'), { target: { value: '' } });
    fireEvent.click(b.getByText('บันทึกหมวด'));
    await waitFor(() => expect(cat('c1').deductionType).toBeUndefined());
  });
});
