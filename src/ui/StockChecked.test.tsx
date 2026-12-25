// คำเตือนในหน้าพอร์ต: กดบันทึกแล้วต้องหาย จำข้ามการซิงก์ และกลับมาเมื่อข้อมูลเปลี่ยน
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Portfolio } from './Portfolio';
import { StockEventForm } from './StockEventForm';
import * as stocks from '../data/stocks';
import { state, stockEvents } from '../data/store';
import { navigate } from './router';
import type { StockEvent } from '../stocks/types';

vi.mock('../data/stocks', async (orig) => ({ ...(await orig() as any), refreshPrices: vi.fn(async () => {}) }));
const ev = (o: Partial<StockEvent>): StockEvent => ({ id: 'e', date: '2026-12-10', kind: 'buy', createdAt: '2026-12-10T01:00:00Z', ...o });
const US = { market: 'US' as const, symbol: 'AAPL' };

beforeEach(() => {
  navigate('#/stocks');
  state.value = {
    settings: { startDate: '2026-12-01', weeklyCeiling: 100000, expectedSalary: 0, savingsWalletId: 's', extraWalletId: 'x' },
    overrides: {}, wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [],
  };
  stocks.dailyRates.value = { '2026-12-11': '33', '2026-12-12': '33' };
  stockEvents.value = [
    ev({ id: 'f', kind: 'fx_buy', market: 'USD' as never, thb: '3500', usd: '100', rate: '35' }),
    ev({ id: 'b', ...US, shares: '3', price: '10', amount: '30', rate: '35' }),
    ev({ id: 's1', kind: 'sell', ...US, shares: '1', price: '12', amount: '12', date: '2026-12-11' }), // ไม่มีเรท
    ev({ id: 's2', kind: 'sell', ...US, shares: '1', price: '12', amount: '12.5', date: '2026-12-12' }), // ไม่มีเรท + ยอดไม่ตรง
  ];
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const openIds = () => stocks.openWarnings.value.map((w) => `${w.eventId}:${w.code}`);
const saveForm = async (id: string, edit?: (r: ReturnType<typeof render>) => void) => {
  navigate(`#/stocks/edit/${id}`);
  const r = render(<StockEventForm id={id} />);
  edit?.(r);
  fireEvent.click(r.getByText('บันทึก'));
  await waitFor(() => expect(location.hash).toBe('#/stocks'));
  cleanup();
};

it('กดบันทึกรายการที่ถูกเตือน: คำเตือนของรายการนั้นหาย รายการอื่นยังอยู่', async () => {
  expect(openIds()).toEqual(['s1:rate_estimated', 's2:amount_mismatch', 's2:rate_estimated']);
  await saveForm('s1');
  expect(openIds()).toEqual(['s2:amount_mismatch', 's2:rate_estimated']);
});

it('บันทึกทั้งหมด: หายทุกรายการ ตัวเลขพอร์ตไม่เปลี่ยน และเอากลับมาตรวจใหม่ได้', async () => {
  const events = stockEvents.value, realized = JSON.stringify(stocks.ledger.value.realized, (_, v) => (typeof v === 'bigint' ? String(v) : v));
  const { getByText, getByTestId, queryByTestId } = render(<Portfolio />);
  fireEvent.click(getByText('บันทึกทั้งหมด (3)'));
  await waitFor(() => expect(queryByTestId('pf-warnings')).toBeNull());
  expect(stockEvents.value).toBe(events);
  expect(JSON.stringify(stocks.ledger.value.realized, (_, v) => (typeof v === 'bigint' ? String(v) : v))).toBe(realized);
  expect(getByTestId('pf-checked-list').textContent).toContain('ตรวจแล้ว 3 รายการ');
  fireEvent.click(getByText('เอากลับมาตรวจใหม่'));
  await waitFor(() => expect(getByTestId('pf-warnings').textContent).toContain('ต้องตรวจสอบ 3 รายการ'));
});

it('จำได้เมื่อชีตส่งค่ากลับมาเป็นข้อความ และตัวเลขแบบมีลูกน้ำถือว่าเท่าเดิม', async () => {
  stockEvents.value = stockEvents.value.map((e) => (e.id === 's1' ? { ...e, price: '1,200', amount: '1,200' } : e));
  await stocks.markChecked(stocks.openWarnings.value);
  state.value = { ...state.value!, settings: { ...state.value!.settings, stockChecked: JSON.stringify(state.value!.settings.stockChecked) } };
  stockEvents.value = stockEvents.value.map((e) => (e.id === 's1' ? { ...e, price: '1200', amount: '1200' } : e));
  expect(openIds()).toEqual([]);
});

it('ข้อมูลของรายการเปลี่ยนภายหลัง: เตือนใหม่', async () => {
  await stocks.markChecked(stocks.openWarnings.value);
  stockEvents.value = stockEvents.value.map((e) => (e.id === 's1' ? { ...e, shares: '2', amount: '24' } : e));
  expect(openIds()).toEqual(['s1:rate_estimated']);
});

it('แก้แล้วเกิดปัญหาใหม่: ปัญหาใหม่ยังเตือน', async () => {
  await saveForm('s1', (r) => fireEvent.input(r.getByLabelText('มูลค่าซื้อขาย', { exact: false }), { target: { value: '99' } }));
  expect(openIds()).toContain('s1:amount_mismatch');
  expect(openIds()).not.toContain('s1:rate_estimated');
});

it('รายการที่ยังไม่ถูกนับในพอร์ต ปิดคำเตือนไม่ได้', async () => {
  stockEvents.value = [...stockEvents.value, ev({ id: 'x', ...US, date: '2026-12-13' })];
  const { getByText } = render(<Portfolio />);
  fireEvent.click(getByText('บันทึกทั้งหมด (3)'));
  await waitFor(() => expect(openIds()).toEqual(['x:missing_amount']));
});

it('ค่าในชีตเสีย: ไม่ล่ม แค่เตือนตามเดิม', () => {
  for (const v of ['x', '[]', '5', null, 7]) {
    state.value = { ...state.value!, settings: { ...state.value!.settings, stockChecked: v as never } };
    expect(openIds()).toHaveLength(3);
  }
});

it('แก้รายการแลกเงิน: ช่อง market ที่จดไว้ในชีตไม่หาย', async () => {
  await saveForm('f');
  expect(stockEvents.value.find((e) => e.id === 'f')!.market).toBe('USD');
});
