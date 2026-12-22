import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Portfolio } from './Portfolio';
import * as stocks from '../data/stocks';
import { stockEvents } from '../data/store';
import type { StockEvent } from '../stocks/types';

vi.mock('../data/stocks', async (orig) => {
  const a: any = await orig();
  return { ...a, refreshPrices: vi.fn(async () => {}) };
});
const refreshPrices = stocks.refreshPrices as unknown as ReturnType<typeof vi.fn>;

const NOW = new Date('2026-12-21T05:00:00Z'); // จันทร์ 21 ธ.ค. 12:00 เวลาไทย
const mem = new Map<string, string>();
const ev = (o: Partial<StockEvent>): StockEvent => ({ id: 'e', date: '2026-12-10', kind: 'buy', createdAt: '2026-12-10T01:00:00Z', ...o });

/** 100 USD แลกที่ 35 (3,500 บาท) แล้วซื้อ AAPL 1 หุ้น 50 USD */
const usEvents = (): StockEvent[] => [
  ev({ id: 'f1', kind: 'fx_buy', thb: '3500', usd: '100', rate: '35' }),
  ev({ id: 'b1', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', price: '50', amount: '50', date: '2026-12-11', createdAt: '2026-12-11T01:00:00Z' }),
];
const setPrices = (at = '2026-12-21T03:05:00Z') => {
  stocks.prices.value = { AAPL: { price: '60', at } };
  stocks.usdThb.value = { now: '36', at };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(NOW);
  mem.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  refreshPrices.mockClear();
  stocks.pricesError.value = null;
  stocks.prices.value = {};
  stocks.usdThb.value = null;
  stocks.dailyRates.value = {};
  stockEvents.value = [];
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Portfolio', () => {
  it('shows true profit with sign and percent', () => {
    stockEvents.value = usEvents();
    setPrices();
    const { getByTestId, getByText } = render(<Portfolio />);
    expect(getByTestId('pf-value').textContent).toContain('฿3,960.00');
    expect(getByTestId('pf-gain').textContent).toContain('+฿460.00');
    expect(getByTestId('pf-pct').textContent).toBe('+13.14%');
    // แยกส่วนราคา / ค่าเงิน
    expect(getByTestId('pf-fromPrice').textContent).toContain('+฿360.00');
    expect(getByTestId('pf-fromFx').textContent).toContain('+฿100.00');
    getByText('หุ้นอเมริกา'); getByText('หุ้นไทย'); getByText('เงินดอลลาร์');
  });

  it('uses a minus sign as text for a loss', () => {
    stockEvents.value = usEvents();
    stocks.prices.value = { AAPL: { price: '40', at: '2026-12-21T03:05:00Z' } };
    stocks.usdThb.value = { now: '34', at: '2026-12-21T03:05:00Z' };
    const { getByTestId } = render(<Portfolio />);
    expect(getByTestId('pf-gain').textContent).toContain('−฿');
    expect(getByTestId('pf-pct').textContent).toMatch(/^−\d/);
  });

  it('shows a dash instead of a percent when cost is zero', () => {
    stockEvents.value = [ev({ id: 'g', kind: 'free_share', market: 'TH', symbol: 'PTT', shares: '10' })];
    stocks.prices.value = { PTT: { price: '30', at: '2026-12-21T03:05:00Z' } };
    const { getByTestId } = render(<Portfolio />);
    expect(getByTestId('pf-pct').textContent).toBe('—');
    expect(getByTestId('pf-gain').textContent).toContain('+฿300.00');
  });

  it('price failure keeps last price with its time', () => {
    stockEvents.value = usEvents();
    setPrices();
    stocks.pricesError.value = 'network';
    const { getByText, container } = render(<Portfolio />);
    getByText('ราคา ณ 10:05');
    expect(container.textContent).toContain('60.00');
    getByText('ดึงราคาล่าสุดไม่สำเร็จ แสดงราคาล่าสุดที่เคยได้');
  });

  it('refreshes on open and every 15 minutes; the timer stops after leaving the page', () => {
    const { unmount } = render(<Portfolio />);
    expect(refreshPrices).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(15 * 60 * 1000); });
    expect(refreshPrices).toHaveBeenCalledTimes(2);
    unmount();
    act(() => { vi.advanceTimersByTime(60 * 60 * 1000); });
    expect(refreshPrices).toHaveBeenCalledTimes(2);
  });

  it('lists holdings with shares to 4 dp, average cost and price time', () => {
    stockEvents.value = usEvents();
    setPrices();
    const { getByTestId } = render(<Portfolio />);
    const row = getByTestId('pf-row-AAPL');
    expect(row.querySelector('strong')!.textContent).toBe('AAPL');
    expect(row.textContent).toContain('US');
    expect(row.textContent).toContain('1.0000 หุ้น');
    expect(row.textContent).toContain('ต้นทุนเฉลี่ย 50.00');
    expect(row.textContent).toContain('ราคา ณ 10:05');
    expect(row.textContent).toContain('+฿410.00');
  });

  it('tapping a figure reveals its exact value, accessibly', () => {
    stockEvents.value = [
      ev({ id: 'b', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '3', price: '33.333', amount: '99.999' }),
    ];
    stocks.prices.value = { PTT: { price: '34.1234', at: '2026-12-21T03:05:00Z' } };
    const { getByTestId, queryByText } = render(<Portfolio />);
    const fig = getByTestId('pf-value').querySelector('button') as HTMLButtonElement;
    expect(fig.textContent).toBe('฿102.37');
    expect(fig.getAttribute('aria-label')).toBe('ดูค่าเต็ม: ฿102.37');
    expect(fig.getAttribute('aria-expanded')).toBe('false');
    expect(fig.hasAttribute('title')).toBe(false);
    expect(queryByText('ค่าเต็ม 102.3702')).toBeNull();
    fireEvent.click(fig);
    expect(fig.getAttribute('aria-expanded')).toBe('true');
    const shown = document.getElementById(fig.getAttribute('aria-controls')!)!;
    expect(shown.textContent).toBe('ค่าเต็ม 102.3702');
    expect(shown.getAttribute('role')).toBe('status');
  });

  it('non-terminating exact values are rounded to 10 dp with a note, never a raw fraction', () => {
    // 1 ÷ 3 pct-like: 3 shares bought for 1 baht, priced at 1 → cost 1, value 3 → pct 2; use value 1/3
    stockEvents.value = [ev({ id: 'b', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '1', price: '1', amount: '1' }), ev({ id: 's', kind: 'split', market: 'TH', symbol: 'PTT', ratioFrom: '3', ratioTo: '1', date: '2026-12-11' })];
    stocks.prices.value = { PTT: { price: '1', at: '2026-12-21T03:05:00Z' } };
    const { getByTestId } = render(<Portfolio />);
    const box = getByTestId('pf-value');
    fireEvent.click(box.querySelector('button')!);
    expect(box.textContent).toContain('ค่าเต็ม ≈ 0.3333333333 (ปัดที่ 10 ตำแหน่ง)');
    expect(box.textContent).not.toMatch(/\d+\/\d+/);
    expect(box.querySelector('button')!.getAttribute('title')).toBeNull();
  });

  it('hints next to the total when a held price is older than 1 business day', () => {
    stockEvents.value = [ev({ id: 'b', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '1', price: '34', amount: '34' })];
    stocks.prices.value = { PTT: { price: '34', at: '2026-12-17T09:00:00Z' } };
    const { getByTestId } = render(<Portfolio />);
    expect(getByTestId('pf-stale-hint').textContent).toBe('บางตัวใช้ราคาเก่า');
    cleanup();
    stocks.prices.value = { PTT: { price: '34', at: '2026-12-21T03:00:00Z' } };
    expect(render(<Portfolio />).queryByTestId('pf-stale-hint')).toBeNull();
  });

  it('shows a clear "ไม่ครบ" notice listing unpriced symbols and the excluded cost', () => {
    stockEvents.value = [ev({ id: 'b', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '34', amount: '3400' })];
    const { getByTestId } = render(<Portfolio />);
    const n = getByTestId('pf-incomplete');
    expect(n.textContent).toContain('ไม่ครบ');
    expect(n.textContent).toContain('PTT');
    expect(n.textContent).toContain('฿3,400.00');
  });

  it('no current USD/THB: USD figures use the latest daily close, marked ประมาณ, never ฿0', () => {
    stockEvents.value = usEvents();
    stocks.prices.value = { AAPL: { price: '60', at: '2026-12-21T03:05:00Z' } };
    stocks.dailyRates.value = { '2026-12-19': '34' };
    const { getByTestId, getByText } = render(<Portfolio />);
    const n = getByTestId('pf-incomplete');
    expect(n.textContent).toContain('ประมาณ');
    expect(n.textContent).toContain('2026-12-19');
    expect(n.textContent).not.toContain('ยังไม่มีราคา/เรท');
    const usd = getByText('เงินดอลลาร์').closest('li')!;
    expect(usd.textContent).toContain('฿1,700.00'); // 50 USD × 34
    expect(usd.textContent).toContain('ไม่ครบ');
  });

  it('offers manual price when missing or older than 1 business day, and stores it as manual', () => {
    stockEvents.value = [ev({ id: 'b', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '34', amount: '3400' })];
    const { getByText, getByLabelText, getByTestId, queryByText } = render(<Portfolio />);
    getByText('หุ้นไทยต้องกรอกราคาเอง (ระบบดึงราคาหุ้นไทยอัตโนมัติไม่ได้)');
    expect(queryByText('กรอกราคาเอง')).toBeNull(); // ช่องกรอกขึ้นเลย ไม่ต้องกดปุ่ม
    fireEvent.input(getByLabelText('ราคาของ PTT'), { target: { value: 'abc' } });
    fireEvent.click(getByText('บันทึกราคา'));
    getByText('ราคาไม่ถูกต้อง (ต้องมากกว่า 0)');
    fireEvent.input(getByLabelText('ราคาของ PTT'), { target: { value: '35.5' } });
    fireEvent.click(getByText('บันทึกราคา'));
    expect(stocks.prices.value.PTT).toMatchObject({ price: '35.5', source: 'manual' });
    expect(JSON.parse(mem.get('fin.stockPrices')!).prices.PTT.source).toBe('manual');
    const row = getByTestId('pf-row-PTT');
    expect(row.textContent).toContain('(กรอกเอง)');
    expect(row.textContent).toContain('ราคา ณ 12:00');
    expect(queryByText('ราคาเก่ากว่า 1 วันทำการ')).toBeNull();
    expect(queryByText('หุ้นไทยต้องกรอกราคาเอง (ระบบดึงราคาหุ้นไทยอัตโนมัติไม่ได้)')).toBeNull();
    expect(queryByText('บันทึกราคา')).toBeNull();
  });

  it('US holding without a price still needs the button first (no inline input, no Thai note)', () => {
    stockEvents.value = [ev({ id: 'u', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', price: '100', amount: '100', rate: '35' })];
    const { getByText, queryByLabelText, queryByText } = render(<Portfolio />);
    expect(queryByLabelText('ราคาของ AAPL')).toBeNull();
    expect(queryByText('หุ้นไทยต้องกรอกราคาเอง (ระบบดึงราคาหุ้นไทยอัตโนมัติไม่ได้)')).toBeNull();
    fireEvent.click(getByText('กรอกราคาเอง'));
    expect(queryByLabelText('ราคาของ AAPL')).not.toBeNull();
  });

  it('weekend gap is not stale (Fri → Mon) but Thu → Mon is', () => {
    stockEvents.value = [ev({ id: 'b', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '1', price: '34', amount: '34' })];
    stocks.prices.value = { PTT: { price: '34', at: '2026-12-18T09:00:00Z' } }; // ศุกร์
    const a = render(<Portfolio />);
    expect(a.queryByLabelText('ราคาของ PTT')).toBeNull();
    a.unmount();
    stocks.prices.value = { PTT: { price: '34', at: '2026-12-17T09:00:00Z' } }; // พฤหัส
    const b = render(<Portfolio />);
    b.getByText('ราคาเก่ากว่า 1 วันทำการ');
    b.getByLabelText('ราคาของ PTT'); // TH เก่า → ช่องกรอกขึ้นเลย
    b.getByText('หุ้นไทยต้องกรอกราคาเอง (ระบบดึงราคาหุ้นไทยอัตโนมัติไม่ได้)');
  });

  it('shows ledger warnings in Thai with the event date', () => {
    stockEvents.value = [
      ev({ id: 'b', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '10', price: '30', amount: '300' }),
      ev({ id: 's', kind: 'sell', market: 'TH', symbol: 'PTT', shares: '15', price: '31', amount: '465', date: '2026-12-15' }),
    ];
    const { getByTestId } = render(<Portfolio />);
    const w = getByTestId('pf-warnings').textContent!;
    expect(w).toContain('ขายมากกว่าจำนวนที่ถืออยู่');
    expect(w).toContain('15 ธ.ค. 2569');
  });

  it('history tab lists events newest first, each editable', () => {
    stockEvents.value = [
      ev({ id: 'old', kind: 'deposit', thb: '1000', date: '2026-12-01' }),
      ev({ id: 'new', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '1', price: '34', amount: '34', date: '2026-12-20' }),
      ev({ id: 'gone', kind: 'deposit', thb: '5', date: '2026-12-19', deleted: true }),
    ];
    const { getByText, getAllByTestId } = render(<Portfolio />);
    fireEvent.click(getByText('ประวัติ'));
    const rows = getAllByTestId('pf-hist');
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute('href')).toBe('#/stocks/edit/new');
    expect(rows[1].getAttribute('href')).toBe('#/stocks/edit/old');
  });

  it('links to slip upload and manual add', () => {
    const { getByText } = render(<Portfolio />);
    expect(getByText('อัปโหลดสลิป').getAttribute('href')).toBe('#/stocks/inbox');
    expect(getByText('เพิ่มรายการเอง').getAttribute('href')).toBe('#/stocks/new');
  });

  it('history row for a buy shows shares x price per share, value, fees, total paid and THB', () => {
    stockEvents.value = [
      ev({ id: 'b', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '2', price: '200', commission: '1', vat: '0.07', rate: '35', date: '2026-12-20' }),
    ];
    const { getByText, getByTestId } = render(<Portfolio />);
    fireEvent.click(getByText('ประวัติ'));
    const box = getByTestId('pf-hist-trade');
    const txt = box.textContent!;
    expect(txt).toContain('2.0000 หุ้น × 200.00 USD ต่อหุ้น');
    expect(txt).toContain('มูลค่าซื้อขาย (ก่อนค่าธรรมเนียม) 400.00 USD');
    expect(txt).toContain('ค่าธรรมเนียม 1.07 USD');
    expect(txt).toContain('รวมที่จ่ายจริง 401.07 USD');
    expect(txt).toContain('≈ ฿14,037.45');
    fireEvent.click(getByText('401.07 USD'));
    expect(txt.length).toBeGreaterThan(0);
    expect(box.textContent).toContain('ค่าเต็ม');
  });

  it('history row for a sell shows net received = value - fees', () => {
    stockEvents.value = [ev({ id: 's', kind: 'sell', market: 'TH', symbol: 'PTT', shares: '10', price: '35', commission: '5', date: '2026-12-20' })];
    const { getByText, getByTestId } = render(<Portfolio />);
    fireEvent.click(getByText('ประวัติ'));
    const txt = getByTestId('pf-hist-trade').textContent!;
    expect(txt).toContain('10.0000 หุ้น × 35.00 บาท ต่อหุ้น');
    expect(txt).toContain('รับจริง 345.00 บาท');
  });
});
