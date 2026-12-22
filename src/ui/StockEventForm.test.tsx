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
    fetchDailyRate: vi.fn(async () => null),
  };
});
const saveStockEvent = stocks.saveStockEvent as unknown as ReturnType<typeof vi.fn>;
const fetchDailyRate = stocks.fetchDailyRate as unknown as ReturnType<typeof vi.fn>;
const ev = (o: Partial<StockEvent>): StockEvent => ({ id: 'e', date: '2026-12-10', kind: 'buy', createdAt: '2026-12-10T01:00:00Z', ...o });

beforeEach(() => {
  saveStockEvent.mockClear();
  fetchDailyRate.mockReset(); fetchDailyRate.mockImplementation(async () => null);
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
    set(getByLabelText('ราคาต่อหุ้น'), '1,234.5');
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

  describe('C2/I2: US rate field', () => {
    const usBuy = () => ev({ id: 'u1', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '2', price: '100', amount: '200',
      commission: '1', vat: '0', otherFee: '0', feeCurrency: 'USD', rate: '35.1234', rateSource: 'slip', orderRef: 'R1' });

    it('editing a US buy keeps its slip rate and the THB cost does not change', async () => {
      stockEvents.value = [usBuy()];
      const before = stocks.ledger.value.holdings[0].costThb;
      const { getByLabelText, getByText } = render(<StockEventForm id="u1" />);
      expect((getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('35.1234');
      set(getByLabelText('เลขอ้างอิง (ถ้ามี)'), 'R1-fixed');
      fireEvent.click(getByText('บันทึก'));
      await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
      const saved = saveStockEvent.mock.calls[0][0] as StockEvent;
      expect(saved).toMatchObject({ rate: '35.1234', rateSource: 'slip', orderRef: 'R1-fixed' });
      expect(stocks.ledger.value.holdings[0].costThb).toEqual(before);
    });

    it('clearing the rate falls back to the daily rate and removes rateSource', async () => {
      stockEvents.value = [usBuy()];
      const { getByLabelText, getByText } = render(<StockEventForm id="u1" />);
      set(getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)'), '');
      fireEvent.click(getByText('บันทึก'));
      await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
      const saved = saveStockEvent.mock.calls[0][0] as StockEvent;
      expect(saved.rate).toBeUndefined();
      expect('rateSource' in saved).toBe(false);
      expect(stocks.needsDaily(saved)).toBe(true);
    });

    it('typing a rate on a new US dividend / free share stores it exactly with rateSource slip', async () => {
      for (const kind of ['dividend', 'free_share', 'sell'] as const) {
        saveStockEvent.mockClear();
        cleanup();
        const { getByLabelText, getByText } = render(<StockEventForm />);
        pick(getByLabelText('ชนิด'), kind);
        pick(getByLabelText('วันที่'), '2026-12-15');
        pick(getByLabelText('ตลาด'), 'US');
        set(getByLabelText('ชื่อหุ้น'), 'AAPL');
        if (kind === 'dividend') set(getByLabelText('ปันผลก่อนหักภาษี'), '1.5');
        else { set(getByLabelText('จำนวนหุ้น'), '1'); set(getByLabelText('ราคาต่อหุ้น'), '100'); }
        set(getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)'), '34.567891');
        fireEvent.click(getByText('บันทึก'));
        await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
        expect(saveStockEvent.mock.calls[0][0]).toMatchObject({ kind, rate: '34.567891', rateSource: 'slip' });
      }
    });

    it('TH trades have no rate field', () => {
      const { getByLabelText, queryByLabelText } = render(<StockEventForm />);
      pick(getByLabelText('ชนิด'), 'buy');
      pick(getByLabelText('ตลาด'), 'TH');
      expect(queryByLabelText('เรท (บาทต่อ 1 ดอลลาร์)')).toBeNull();
      pick(getByLabelText('ตลาด'), 'US');
      expect(queryByLabelText('เรท (บาทต่อ 1 ดอลลาร์)')).not.toBeNull();
    });
  });

  it('I6: the symbol is uppercased as typed and saved trimmed', async () => {
    const { getByLabelText, getByText } = render(<StockEventForm />);
    pick(getByLabelText('ชนิด'), 'buy');
    pick(getByLabelText('วันที่'), '2026-12-15');
    pick(getByLabelText('ตลาด'), 'US');
    set(getByLabelText('ชื่อหุ้น'), ' nasdaq:aapl ');
    expect((getByLabelText('ชื่อหุ้น') as HTMLInputElement).value).toBe(' NASDAQ:AAPL ');
    set(getByLabelText('จำนวนหุ้น'), '1');
    set(getByLabelText('ราคาต่อหุ้น'), '100');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    expect(saveStockEvent.mock.calls[0][0].symbol).toBe('NASDAQ:AAPL');
  });

  it('saves an optional note on the event, and clearing it removes it', async () => {
    const { getByLabelText, getByText } = render(<StockEventForm />);
    pick(getByLabelText('ชนิด'), 'deposit');
    pick(getByLabelText('วันที่'), '2026-12-15');
    set(getByLabelText('จำนวนเงินบาท'), '1000');
    pick(getByLabelText('บัญชีธนาคาร'), 'w2');
    set(getByLabelText('โน้ต (ไม่บังคับ)'), '  เติมพอร์ต ');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    expect(saveStockEvent.mock.calls[0][0]).toMatchObject({ note: 'เติมพอร์ต' });
  });
  it('editing prefills the note; clearing drops it', async () => {
    stockEvents.value = [ev({ id: 'k', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '1', price: '34', amount: '34', note: 'เก่า' })];
    const { getByLabelText, getByText } = render(<StockEventForm id="k" />);
    expect((getByLabelText('โน้ต (ไม่บังคับ)') as HTMLInputElement).value).toBe('เก่า');
    set(getByLabelText('โน้ต (ไม่บังคับ)'), '');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    expect('note' in saveStockEvent.mock.calls[0][0]).toBe(false);
  });


  it('US dividend: entering the date prefills that day\'s rate; kept -> daily + estimated', async () => {
    fetchDailyRate.mockImplementation(async () => ({ rate: '35.01', settled: true }));
    const { getByLabelText, getByText } = render(<StockEventForm />);
    pick(getByLabelText('ชนิด'), 'dividend');
    pick(getByLabelText('ตลาด'), 'US');
    set(getByLabelText('ชื่อหุ้น'), 'AAPL');
    set(getByLabelText('ปันผลก่อนหักภาษี'), '1.5');
    pick(getByLabelText('วันที่'), '2026-12-15');
    await waitFor(() => expect((getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('35.01'));
    getByText('เรทของวันนั้นจากชีต (ประมาณ — แก้ได้)');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    expect(saveStockEvent.mock.calls[0][0]).toMatchObject({ kind: 'dividend', rate: '35.01', rateSource: 'daily', estimated: true });
  });

  it('opening the edit form of an existing event never prefills; changing the date does', async () => {
    fetchDailyRate.mockImplementation(async () => ({ rate: '34.9', settled: true }));
    stockEvents.value = [...stockEvents.value, ev({ id: 'u0', kind: 'buy', market: 'US', symbol: 'AAPL', shares: '1', price: '100', date: '2026-12-15' })];
    const { getByLabelText, getByText } = render(<StockEventForm id="u0" />);
    await Promise.resolve(); await Promise.resolve();
    expect(fetchDailyRate).not.toHaveBeenCalled();
    expect((getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('');
    pick(getByLabelText('วันที่'), '2026-12-16');
    await waitFor(() => expect((getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('34.9'));
    expect(fetchDailyRate).toHaveBeenCalledWith('2026-12-16');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    expect(saveStockEvent.mock.calls[0][0]).toMatchObject({ rate: '34.9', rateSource: 'daily', estimated: true, date: '2026-12-16' });
  });

  it('a rate for a date that is not settled yet is only a hint: the field stays empty and no rate is saved', async () => {
    fetchDailyRate.mockImplementation(async () => ({ rate: '35.5', settled: false }));
    const { getByLabelText, getByText, findByText } = render(<StockEventForm />);
    pick(getByLabelText('ชนิด'), 'buy');
    pick(getByLabelText('ตลาด'), 'US');
    set(getByLabelText('ชื่อหุ้น'), 'AAPL');
    set(getByLabelText('จำนวนหุ้น'), '1');
    set(getByLabelText('ราคาต่อหุ้น'), '100');
    pick(getByLabelText('วันที่'), '2026-12-20');
    await findByText('≈ 35.5 · เรทของวันนั้นยังไม่ปิด — แสดงไว้ดูเฉย ๆ ระบบจะใช้เรทจริงเมื่อมี');
    expect((getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    const saved = saveStockEvent.mock.calls[0][0] as StockEvent;
    expect(saved.rate).toBeUndefined();
    expect(saved.rateSource).toBeUndefined();
    expect(saved.estimated).toBeUndefined();
  });

  it('dividend edit: replacing a daily rate with a typed slip rate drops estimated when gross is on the slip', async () => {
    stockEvents.value = [ev({ id: 'd1', kind: 'dividend', market: 'US', symbol: 'AAPL', gross: '10', net: '8.5', rate: '35', rateSource: 'daily', estimated: true })];
    const { getByLabelText, getByText } = render(<StockEventForm id="d1" />);
    set(getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)'), '34.2');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    const saved = saveStockEvent.mock.calls[0][0] as StockEvent;
    expect(saved).toMatchObject({ rate: '34.2', rateSource: 'slip' });
    expect(saved.estimated).toBeUndefined();
    expect(stocks.ledger.value.dividends[0].estimated).toBe(false);
  });

  it('dividend edit: a slip rate keeps estimated when gross is back-computed from net', async () => {
    stockEvents.value = [ev({ id: 'd2', kind: 'dividend', market: 'US', symbol: 'AAPL', net: '8.5', rate: '35', rateSource: 'daily', estimated: true })];
    const { getByLabelText, getByText } = render(<StockEventForm id="d2" />);
    set(getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)'), '34.2');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    expect(saveStockEvent.mock.calls[0][0]).toMatchObject({ rate: '34.2', rateSource: 'slip', estimated: true });
  });

  it('dividend edit: keeping the daily rate keeps estimated', async () => {
    stockEvents.value = [ev({ id: 'd3', kind: 'dividend', market: 'US', symbol: 'AAPL', gross: '10', rate: '35', rateSource: 'daily', estimated: true })];
    const { getByText } = render(<StockEventForm id="d3" />);
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    expect(saveStockEvent.mock.calls[0][0]).toMatchObject({ rate: '35', rateSource: 'daily', estimated: true });
  });

  it('opening the edit form with a slip rate, or a TH buy, does not fetch a rate', async () => {
    stockEvents.value = [...stockEvents.value, ev({ id: 'u1', kind: 'buy', market: 'US', symbol: 'AAPL', shares: '1', price: '100', rate: '35', rateSource: 'slip' })];
    render(<StockEventForm id="u1" />);
    cleanup();
    render(<StockEventForm id="b1" />);
    await Promise.resolve();
    expect(fetchDailyRate).not.toHaveBeenCalled();
  });

  it('rate fetch failure shows a message; a buy without a reference number saves', async () => {
    const { getByLabelText, getByText, findByText } = render(<StockEventForm />);
    pick(getByLabelText('ชนิด'), 'buy');
    pick(getByLabelText('ตลาด'), 'US');
    set(getByLabelText('ชื่อหุ้น'), 'AAPL');
    pick(getByLabelText('วันที่'), '2026-12-15');
    await findByText('ดึงเรทของวันนั้นไม่ได้ — กรอกเองได้');
    set(getByLabelText('จำนวนหุ้น'), '2');
    set(getByLabelText('ราคาต่อหุ้น'), '100');
    set(getByLabelText('ค่าคอมมิชชัน'), '0.5');
    getByText('รวมที่จ่ายจริง ≈ 200.50 USD');
    fireEvent.click(getByText('บันทึก'));
    await waitFor(() => expect(saveStockEvent).toHaveBeenCalledTimes(1));
    const saved = saveStockEvent.mock.calls[0][0] as StockEvent;
    expect(saved.orderRef).toBeUndefined();
    expect(saved.rate).toBeUndefined();
    expect(saved.rateSource).toBeUndefined();
  });

  it('sell shows the live net received line', () => {
    const { getByLabelText, getByText } = render(<StockEventForm />);
    pick(getByLabelText('ชนิด'), 'sell');
    pick(getByLabelText('ตลาด'), 'TH');
    set(getByLabelText('จำนวนหุ้น'), '10');
    set(getByLabelText('ราคาต่อหุ้น'), '35');
    set(getByLabelText('ค่าคอมมิชชัน'), '5');
    getByText('รับจริง ≈ 345.00 บาท');
  });
});
