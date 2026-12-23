import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Portfolio } from './Portfolio';
import * as stocks from '../data/stocks';
import { stockEvents } from '../data/store';
import { navigate } from './router';
import { applyTheme } from './theme';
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

/** เปิดหน้าย่อยของพอร์ต */
const at = (path: string) => { navigate(path); return render(<Portfolio />); };
const AAPL = '#/stocks/hold/US/AAPL', PTT = '#/stocks/hold/TH/PTT';

beforeEach(() => {
  navigate('#/stocks');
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
    act(() => navigate('#/stocks/gain'));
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
    getByText('ดึงราคาล่าสุดไม่สำเร็จ แสดงราคาล่าสุดที่เคยได้');
    act(() => navigate(AAPL));
    expect(container.textContent).toContain('ราคา ณ 10:05');
    expect(container.textContent).toContain('60.00');
  });

  it('the refresh button asks for prices again and says when it finished', async () => {
    const { getByLabelText, findByText } = render(<Portfolio />);
    refreshPrices.mockClear();
    fireEvent.click(getByLabelText('ดึงราคาใหม่'));
    expect(refreshPrices).toHaveBeenCalledTimes(1);
    expect(await findByText(/^เช็กราคาแล้ว เวลา \d\d:\d\d/)).toBeTruthy();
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

  it('lists one short line per holding that opens its own page with the details', () => {
    stockEvents.value = usEvents();
    setPrices();
    const { getByTestId, queryByTestId } = render(<Portfolio />);
    const row = getByTestId('pf-row-AAPL');
    expect(row.getAttribute('href')).toBe(AAPL);
    expect(row.textContent).toContain('AAPL');
    expect(row.textContent).toContain('1.0000 หุ้น');
    expect(row.textContent).toContain('฿2,160.00');
    expect(row.textContent).toContain('+฿410.00');
    expect(row.textContent).toContain('+23.43%');
    expect(row.textContent).not.toContain('ต้นทุนเฉลี่ย');
    act(() => navigate(AAPL));
    const page = getByTestId('pf-hold-AAPL').textContent!;
    expect(page).toContain('1.0000 หุ้น');
    expect(getByTestId('pf-dime-AAPL').textContent).toContain('50.00 USD/หุ้น');
    expect(page).toContain('ราคา ณ 10:05');
    expect(page).toContain('+฿410.00');
    expect(page).toContain('ส่วนจากราคาหุ้น+฿360.00');
    expect(page).toContain('ส่วนจากค่าเงิน+฿50.00');
    expect(queryByTestId('pf-value')).toBeNull();
  });

  it('dollar cash has its own line on the first page', () => {
    stockEvents.value = usEvents();
    setPrices();
    const row = render(<Portfolio />).getByTestId('pf-row-usd');
    expect(row.textContent).toContain('50.00');
    expect(row.textContent).toContain('฿1,800.00');
    expect(row.textContent).toContain('+฿50.00');
  });

  it('has icon buttons to the other pages; the original themes also get the tax page', () => {
    const { container } = render(<Portfolio />);
    const links = [...container.querySelectorAll('.tiles a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#/stocks/gain', '#/stocks/history', '#/stocks/inbox', '#/stocks/new', '#/stocks/tax']);
    for (const a of links) expect(a.textContent).not.toBe('');
    act(() => applyTheme('animals'));
    expect([...container.querySelectorAll('.tiles a')].map((a) => a.getAttribute('href'))).not.toContain('#/stocks/tax'); // อยู่ในเมนูล่างแล้ว
    act(() => applyTheme('wheat'));
  });

  it.each(['#/stocks/gain', '#/stocks/history', '#/stocks/hold/US/AAPL'])('%s has a back link to the first page', (path) => {
    stockEvents.value = usEvents();
    setPrices();
    const { getByRole } = at(path);
    expect(getByRole('link', { name: 'กลับพอร์ตหุ้น' }).getAttribute('href')).toBe('#/stocks');
  });

  it.each(['#/stocks/hold/US/GONE', '#/stocks/hold/US/%E0%A4%A', '#/stocks/hold/US'])('%s says it is not held instead of breaking', (path) => {
    const { getByText, getByRole } = at(path);
    getByText('ไม่ได้ถือหุ้นตัวนี้แล้ว');
    getByRole('link', { name: 'กลับพอร์ตหุ้น' });
  });

  it('opening a sub page does not restart the price timer or fetch again', () => {
    render(<Portfolio />);
    act(() => navigate('#/stocks/gain'));
    act(() => navigate('#/stocks'));
    expect(refreshPrices).toHaveBeenCalledTimes(1);
  });

  it('the profit page adds up: held + sold + dividends + realized fx = true profit', () => {
    stockEvents.value = usEvents();
    setPrices();
    const { getByTestId } = at('#/stocks/gain');
    expect(getByTestId('pf-unrealized').textContent).toContain('+฿460.00');
    expect(getByTestId('pf-realized').textContent).toContain('฿0.00');
    expect(getByTestId('pf-sum').textContent).toContain('+฿460.00');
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
    const hint = getByTestId('pf-stale-hint');
    expect(hint.textContent).toBe('PTT ใช้ราคาเก่า แตะเพื่อกรอกราคาใหม่');
    expect(hint.getAttribute('href')).toBe(PTT);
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
    act(() => navigate('#/stocks/gain'));
    const usd = getByText('เงินดอลลาร์').closest('li')!;
    expect(usd.textContent).toContain('฿1,700.00'); // 50 USD × 34
    expect(usd.textContent).toContain('ไม่ครบ');
  });

  it('offers manual price when missing or older than 1 business day, and stores it as manual', () => {
    stockEvents.value = [ev({ id: 'b', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '34', amount: '3400' })];
    const { getByText, getByLabelText, getByTestId, queryByText } = at(PTT);
    getByText('หุ้นไทยต้องกรอกราคาเอง (ระบบดึงราคาหุ้นไทยอัตโนมัติไม่ได้)');
    expect(queryByText('กรอกราคาเอง')).toBeNull(); // ช่องกรอกขึ้นเลย ไม่ต้องกดปุ่ม
    fireEvent.input(getByLabelText('ราคาของ PTT'), { target: { value: 'abc' } });
    fireEvent.click(getByText('บันทึกราคา'));
    getByText('ราคาไม่ถูกต้อง (ต้องมากกว่า 0)');
    fireEvent.input(getByLabelText('ราคาของ PTT'), { target: { value: '35.5' } });
    fireEvent.click(getByText('บันทึกราคา'));
    expect(stocks.prices.value.PTT).toMatchObject({ price: '35.5', source: 'manual' });
    expect(JSON.parse(mem.get('fin.stockPrices')!).prices.PTT.source).toBe('manual');
    const row = getByTestId('pf-hold-PTT');
    expect(row.textContent).toContain('(กรอกเอง)');
    expect(row.textContent).toContain('ราคา ณ 12:00');
    expect(queryByText('ราคาเก่ากว่า 1 วันทำการ')).toBeNull();
    expect(queryByText('หุ้นไทยต้องกรอกราคาเอง (ระบบดึงราคาหุ้นไทยอัตโนมัติไม่ได้)')).toBeNull();
    expect(queryByText('บันทึกราคา')).toBeNull();
    fireEvent.click(getByText('กรอกราคาเอง')); // พิมพ์ผิดแก้ได้ทันที ไม่ต้องรอราคาเก่า
    fireEvent.input(getByLabelText('ราคาของ PTT'), { target: { value: '36' } });
    fireEvent.click(getByText('บันทึกราคา'));
    expect(stocks.prices.value.PTT).toMatchObject({ price: '36', source: 'manual' });
  });

  it('US holding without a price still needs the button first (no inline input, no Thai note)', () => {
    stockEvents.value = [ev({ id: 'u', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', price: '100', amount: '100', rate: '35' })];
    const { getByText, queryByLabelText, queryByText } = at(AAPL);
    expect(queryByLabelText('ราคาของ AAPL')).toBeNull();
    expect(queryByText('หุ้นไทยต้องกรอกราคาเอง (ระบบดึงราคาหุ้นไทยอัตโนมัติไม่ได้)')).toBeNull();
    fireEvent.click(getByText('กรอกราคาเอง'));
    expect(queryByLabelText('ราคาของ AAPL')).not.toBeNull();
  });

  it('weekend gap is not stale (Fri → Mon) but Thu → Mon is', () => {
    stockEvents.value = [ev({ id: 'b', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '1', price: '34', amount: '34' })];
    stocks.prices.value = { PTT: { price: '34', at: '2026-12-18T09:00:00Z' } }; // ศุกร์
    const a = at(PTT);
    expect(a.queryByLabelText('ราคาของ PTT')).toBeNull();
    a.unmount();
    stocks.prices.value = { PTT: { price: '34', at: '2026-12-17T09:00:00Z' } }; // พฤหัส
    const b = at(PTT);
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
    const { getAllByTestId } = at('#/stocks/history');
    const rows = getAllByTestId('pf-hist');
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute('href')).toBe('#/stocks/edit/new');
    expect(rows[1].getAttribute('href')).toBe('#/stocks/edit/old');
  });

  it('history row for a buy shows shares x price per share, value, fees, total paid and THB', () => {
    stockEvents.value = [
      ev({ id: 'b', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '2', price: '200', commission: '1', vat: '0.07', rate: '35', date: '2026-12-20' }),
    ];
    const { getByText, getByTestId } = at('#/stocks/history');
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
    const { getByTestId } = at('#/stocks/history');
    const txt = getByTestId('pf-hist-trade').textContent!;
    expect(txt).toContain('10.0000 หุ้น × 35.00 บาท ต่อหุ้น');
    expect(txt).toContain('รับจริง 345.00 บาท');
  });
});

describe('Portfolio cost method (FIFO lots / Dime average)', () => {
  /** 1000 USD @35; AAPL 1@50, 1@60, 1@70; ขาย 1.5 @80 เรท 36 → FIFO ตัด lot 01 หมด + 02 ครึ่งหนึ่ง */
  const lotEvents = (): StockEvent[] => [
    ev({ id: 'f1', kind: 'fx_buy', thb: '35000', usd: '1000', rate: '35', date: '2026-01-10', createdAt: '2026-01-10T01:00:00Z' }),
    ev({ id: 'b1', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', price: '50', date: '2026-01-11', createdAt: '2026-01-11T01:00:00Z' }),
    ev({ id: 'b2', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', price: '60', date: '2026-02-01', createdAt: '2026-02-01T01:00:00Z' }),
    ev({ id: 'b3', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', price: '70', date: '2026-03-01', createdAt: '2026-03-01T01:00:00Z' }),
    ev({ id: 's1', kind: 'sell', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1.5', price: '80', rate: '36', rateSource: 'slip', date: '2026-06-01', createdAt: '2026-06-01T01:00:00Z' }),
  ];
  afterEach(() => { stocks.costMethod.value = 'fifo'; });

  it('defaults to FIFO; switching to Dime is remembered on this device and keeps the total', () => {
    stockEvents.value = lotEvents();
    setPrices();
    const { getByRole, getByTestId, container } = at('#/stocks/gain');
    const fifoBtn = getByRole('button', { name: 'FIFO (lot)' });
    const avgBtn = getByRole('button', { name: 'แบบ Dime (เฉลี่ย)' });
    expect(fifoBtn.getAttribute('aria-pressed')).toBe('true');
    expect(getByTestId('pf-realized').textContent).toContain('+฿1,520.00');
    expect(container.textContent).toContain('คิดแบบ FIFO');
    const gain = getByTestId('pf-sum').textContent;
    fireEvent.click(avgBtn);
    expect(avgBtn.getAttribute('aria-pressed')).toBe('true');
    expect(mem.get('fin.stockCostMethod')).toBe('avg');
    expect(getByTestId('pf-realized').textContent).toContain('+฿1,170.00');
    expect(container.textContent).toContain('คิดแบบต้นทุนเฉลี่ย');
    expect(getByTestId('pf-sum').textContent).toBe(gain);
    expect(getByTestId('pf-unrealized')).toBeTruthy();
  });

  it('shows the Dime check line (shares left, average cost per share) in both views', () => {
    stockEvents.value = lotEvents();
    setPrices();
    const { getByTestId } = at(AAPL);
    const line = () => getByTestId('pf-dime-AAPL').textContent!;
    expect(line()).toContain('ตรวจกับ Dime:');
    expect(line()).toContain('หุ้นคงเหลือ1.5000 หุ้น');
    expect(line()).toContain('ต้นทุนเฉลี่ย60.00 USD/หุ้น');
    act(() => stocks.setCostMethod('avg'));
    expect(line()).toContain('ต้นทุนเฉลี่ย60.00 USD/หุ้น');
  });

  it('FIFO: shows remaining lots, sold-out lots collapsed, lot tap splits price/FX; Dime view has no lots', () => {
    stockEvents.value = lotEvents();
    setPrices();
    const { getByRole, getByTestId, queryByTestId } = at(AAPL);
    const lots = getByTestId('pf-lots-AAPL');
    expect(lots.textContent).toContain('AAPL 02');
    expect(lots.textContent).toContain('เหลือ 0.5000 จาก 1.0000 หุ้น');
    expect(lots.textContent).toContain('1 ก.พ. 2569');
    expect(lots.textContent).toContain('AAPL 03');
    expect(lots.textContent).toContain('เรท 35.00');
    const sold = lots.querySelector('details')!;
    expect(sold.querySelector('summary')!.textContent).toBe('lot ที่ขายหมดแล้ว (1)');
    expect(sold.textContent).toContain('AAPL 01');
    // AAPL 03: 1 × 60 × 36 = 2160 − 2450 = −290; fx = 70×36 − 2450 = +70 → price −360
    const l3 = getByRole('button', { name: 'แยกกำไร AAPL 03 เป็นจากราคาหุ้น/ค่าเงิน' });
    fireEvent.click(l3);
    const split = getByTestId('pf-lot-split-b3').textContent!;
    expect(split).toContain('จากราคาหุ้น −฿360.00');
    expect(split).toContain('จากค่าเงิน +฿70.00');
    act(() => stocks.setCostMethod('avg'));
    expect(queryByTestId('pf-lots-AAPL')).toBeNull();
  });

  it('history: FIFO sell rows list the lots used and the gain split; Dime rows do not list lots', () => {
    stockEvents.value = lotEvents();
    setPrices();
    const { getByRole, getAllByTestId } = at('#/stocks/history');
    const sellBox = () => getAllByTestId('pf-hist-trade')[0].parentElement!.textContent!;
    expect(sellBox()).toContain('ตัดจาก (เก่าสุดก่อน): AAPL 01 หมด · 02 บางส่วน 0.5000');
    expect(sellBox()).toContain('กำไร +฿1,520.00');
    expect(sellBox()).toContain('ราคาหุ้น');
    fireEvent.click(getByRole('button', { name: 'แบบ Dime (เฉลี่ย)' }));
    expect(sellBox()).not.toContain('ตัดจาก');
    expect(sellBox()).toContain('กำไร +฿1,170.00');
  });

  it('XIRR: an unpriced holding counts at cost, marked ประมาณ with a note; explains how the total is made', () => {
    stockEvents.value = [
      ev({ id: 'f1', kind: 'fx_buy', thb: '35000', usd: '1000', rate: '35', date: '2026-01-10', createdAt: '2026-01-10T01:00:00Z' }),
      ev({ id: 'p1', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '30', date: '2026-01-10', createdAt: '2026-01-10T02:00:00Z' }),
    ];
    stocks.usdThb.value = { now: '36', at: '2026-12-21T03:05:00Z' };
    const { getByTestId } = at('#/stocks/gain');
    const x = getByTestId('pf-xirr').textContent!;
    expect(x).toMatch(/[+−]\d+\.\d\d%/);
    expect(x).toContain('ประมาณ');
    expect(x).toContain('หุ้นที่ยังไม่มีราคาคิดที่ราคาทุน');
    expect(getByTestId('pf-sources').textContent).toContain('ปันผล');
  });

  it('XIRR: a rate after 30 days of history, a dash before', () => {
    stockEvents.value = lotEvents();
    setPrices();
    const { getByTestId, unmount } = at('#/stocks/gain');
    expect(getByTestId('pf-xirr').textContent).toMatch(/[+−]\d+\.\d\d%/);
    unmount();
    stockEvents.value = usEvents(); // เริ่ม 10 ธ.ค. — ยังไม่ถึง 30 วัน
    const r2 = at('#/stocks/gain');
    expect(r2.getByTestId('pf-xirr').textContent).toContain('—');
  });
});
