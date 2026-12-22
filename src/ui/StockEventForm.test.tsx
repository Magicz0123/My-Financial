import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StockEventForm } from './StockEventForm';
import * as stocks from '../data/stocks';
import { state, stockEvents } from '../data/store';
import type { StockEvent } from '../stocks/types';

vi.mock('../data/stocks', async (orig) => {
  const a: any = await orig();
  const store: any = await import('../data/store');
  return {
    ...a,
    saveStockEvent: vi.fn(async (e: StockEvent) => {
      const rest = store.stockEvents.value.filter((x: StockEvent) => x.id !== e.id);
      store.stockEvents.value = [...rest, e];
    }),
  };
});
const saveStockEvent = stocks.saveStockEvent as unknown as ReturnType<typeof vi.fn>;
const ev = (o: Partial<StockEvent>): StockEvent => ({ id: 'e', date: '2026-12-10', kind: 'buy', createdAt: '2026-12-10T01:00:00Z', ...o });

beforeEach(() => {
  saveStockEvent.mockClear();
  location.hash = '#/stocks/new';
  state.value = {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {},
    wallets: [{ id: 'w2', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 100000 }],
    categories: [], txs: [], friends: [], bills: [], pending: [],
  };
  stockEvents.value = [ev({ id: 'b1', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '34', amount: '3400' })];
});
afterEach(() => cleanup());

const set = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });
const pick = (el: HTMLElement, v: string) => fireEvent.change(el, { target: { value: v } });

describe('StockEventForm', () => {
  it('split form updates shares and keeps cost', async () => {
    const { getByLabelText, getByText } = render(<StockEventForm />);
    pick(getByLabelText('ชนิด'), 'split');
    pick(getByLabelText('วันที่'), '2026-12-15');
    pick(getByLabelText('ตลาด'), 'TH');
    set(getByLabelText('ชื่อหุ้น'), 'PTT');
    set(getByLabelText('อัตราส่วน จาก'), '1');
    set(getByLabelText('อัตราส่วน เป็น'), '2');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    const saved = saveStockEvent.mock.calls[0][0] as StockEvent;
    expect(saved).toMatchObject({ kind: 'split', symbol: 'PTT', market: 'TH', ratioFrom: '1', ratioTo: '2', date: '2026-12-15' });
    expect(saved.id).toBeTruthy();
    const h = stocks.ledger.value.holdings.find((x) => x.symbol === 'PTT')!;
    expect(h.shares).toEqual({ n: 200n, d: 1n });
    expect(h.costThb).toEqual({ n: 3400n, d: 1n });
    expect(location.hash).toBe('#/stocks');
  });

  it('requires market for symbol kinds and keeps numbers exact', async () => {
    const { getByLabelText, getByText } = render(<StockEventForm />);
    pick(getByLabelText('ชนิด'), 'buy');
    pick(getByLabelText('วันที่'), '2026-12-15');
    set(getByLabelText('ชื่อหุ้น'), 'SCB');
    set(getByLabelText('จำนวนหุ้น'), '0.00012345');
    set(getByLabelText('ราคา'), '1,234.5');
    const save = getByText('บันทึก');
    fireEvent.click(save);
    expect(saveStockEvent).not.toHaveBeenCalled();
    getByText(/ยังต้องกรอก: ตลาด/);
    pick(getByLabelText('ตลาด'), 'TH');
    fireEvent.click(save);
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    expect(saveStockEvent.mock.calls[0][0]).toMatchObject({ shares: '0.00012345', price: '1234.5', market: 'TH' });
  });

  it('edit keeps id and createdAt and the fields it does not show', async () => {
    stockEvents.value = [ev({ id: 'keep', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '34', amount: '3400', note: 'n', createdAt: '2026-12-09T00:00:00Z' })];
    const { getByLabelText, getByText } = render(<StockEventForm id="keep" />);
    expect((getByLabelText('จำนวนหุ้น') as HTMLInputElement).value).toBe('100');
    set(getByLabelText('จำนวนหุ้น'), '120');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    expect(saveStockEvent.mock.calls[0][0]).toMatchObject({ id: 'keep', createdAt: '2026-12-09T00:00:00Z', shares: '120', note: 'n', symbol: 'PTT' });
    expect(stockEvents.value.filter((e) => e.id === 'keep')).toHaveLength(1);
  });

  it('delete is a soft delete after confirm', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    const { getByText } = render(<StockEventForm id="b1" />);
    fireEvent.click(getByText('ลบรายการนี้'));
    expect(confirm).toHaveBeenCalled();
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    expect(saveStockEvent.mock.calls[0][0]).toMatchObject({ id: 'b1', deleted: true, shares: '100' });
    vi.unstubAllGlobals();
  });

  it('delete does nothing when not confirmed', () => {
    vi.stubGlobal('confirm', vi.fn(() => false));
    const { getByText } = render(<StockEventForm id="b1" />);
    fireEvent.click(getByText('ลบรายการนี้'));
    expect(saveStockEvent).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('shows not found for an unknown id', () => {
    const { getByText } = render(<StockEventForm id="nope" />);
    getByText('ไม่พบรายการนี้');
  });

  it('I3: buy/sell amount is labelled as the trade value before fees', () => {
    const { getByLabelText } = render(<StockEventForm />);
    pick(getByLabelText('ชนิด'), 'sell');
    expect(getByLabelText('มูลค่าซื้อขาย (ก่อนค่าธรรมเนียม)')).toBeTruthy();
  });
});
