import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Categories } from './Categories';
import { state, discardLocal } from '../data/store';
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

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  state.value = baseState();
});
afterEach(() => cleanup());

describe('Categories', () => {
  it('adds a main category with name, emoji and colour', async () => {
    const { getByText, getByLabelText } = render(<Categories />);
    fireEvent.click(getByText('เพิ่มหมวด'));
    type(getByLabelText('ชื่อหมวด'), 'เดินทาง');
    type(getByLabelText('อีโมจิ'), '🚌');
    fireEvent.input(getByLabelText('สี'), { target: { value: '#c07c2a' } });
    fireEvent.click(getByText('บันทึกหมวด'));
    await waitFor(() => expect(state.value!.categories).toHaveLength(3));
    expect(state.value!.categories[2]).toMatchObject({ name: 'เดินทาง', emoji: '🚌', color: '#c07c2a', kind: 'expense' });
    expect(state.value!.categories[2].parentId).toBeUndefined();
  });

  it('subcategory inherits parent color (no picker; follows parent edits)', async () => {
    const view = render(<Categories />);
    const { getByText, getByLabelText, queryByLabelText, getAllByText } = view;
    fireEvent.click(getByText('เพิ่มหมวด'));
    fireEvent.change(getByLabelText('อยู่ใต้หมวดหลัก'), { target: { value: 'c1' } });
    expect(queryByLabelText('สี')).toBeNull();
    type(getByLabelText('ชื่อหมวด'), 'ข้าว');
    type(getByLabelText('อีโมจิ'), '🍚');
    fireEvent.click(getByText('บันทึกหมวด'));
    await waitFor(() => expect(state.value!.categories).toHaveLength(3));
    expect(state.value!.categories[2]).toMatchObject({ name: 'ข้าว', parentId: 'c1', color: '#21754c', kind: 'expense' });
    await idle(view); // รอให้บันทึกเสร็จจริง ไม่งั้นการกดถัดไปถูกกันซ้ำ

    // เปลี่ยนสีหมวดหลัก → หมวดย่อยตามทั้งหมด
    fireEvent.click(getAllByText('แก้ไข')[0]);
    fireEvent.input(getByLabelText('สี'), { target: { value: '#7a6aae' } });
    fireEvent.click(getByText('บันทึกหมวด'));
    await waitFor(() => expect(cat('c1').color).toBe('#7a6aae'));
    await waitFor(() => expect(cat('c1a').color).toBe('#7a6aae'));
    await idle(view);
    expect(state.value!.categories.filter((c) => c.parentId === 'c1').every((c) => c.color === '#7a6aae')).toBe(true);
  });

  it('edits name and emoji of a subcategory without touching its colour', async () => {
    const { getByText, getByLabelText, getAllByText } = render(<Categories />);
    fireEvent.click(getAllByText('แก้ไข')[1]);
    type(getByLabelText('ชื่อหมวด'), 'ลาเต้');
    fireEvent.click(getByText('บันทึกหมวด'));
    await waitFor(() => expect(cat('c1a').name).toBe('ลาเต้'));
    expect(cat('c1a').color).toBe('#21754c');
  });

  it('archives and restores; archiving a main archives its subs', async () => {
    const view = render(<Categories />);
    const { getAllByText, getByText } = view;
    fireEvent.click(getAllByText('เก็บ')[0]);
    await waitFor(() => expect(cat('c1').archived).toBe(true));
    await waitFor(() => expect(cat('c1a').archived).toBe(true));
    expect(getByText('หมวดที่เก็บไว้')).toBeTruthy();
    await idle(view);
    fireEvent.click(getAllByText('นำกลับ')[0]);
    await waitFor(() => expect(cat('c1').archived).toBe(false));
  });

  it('rejects an empty name', async () => {
    const { getByText, findByText } = render(<Categories />);
    fireEvent.click(getByText('เพิ่มหมวด'));
    fireEvent.click(getByText('บันทึกหมวด'));
    await findByText('ใส่ชื่อหมวดก่อนนะ');
    expect(state.value!.categories).toHaveLength(2);
  });

  it('saves the tax-deduction type on a category, and clears it', async () => {
    const c = render(<Categories />);
    const { getAllByText, getByText, getByLabelText } = c;
    fireEvent.click(getAllByText('แก้ไข')[0]);
    fireEvent.change(getByLabelText('ใช้ลดหย่อนภาษี'), { target: { value: 'rmf' } });
    fireEvent.click(getByText('บันทึกหมวด'));
    await waitFor(() => expect(cat('c1').deductionType).toBe('rmf'));
    await idle(c);
    fireEvent.click(getAllByText('แก้ไข')[0]);
    expect((getByLabelText('ใช้ลดหย่อนภาษี') as HTMLSelectElement).value).toBe('rmf');
    fireEvent.change(getByLabelText('ใช้ลดหย่อนภาษี'), { target: { value: '' } });
    fireEvent.click(getByText('บันทึกหมวด'));
    await waitFor(() => expect(cat('c1').deductionType).toBeUndefined());
  });
});
