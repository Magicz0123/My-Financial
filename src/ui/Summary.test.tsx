import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Summary } from './Summary';
import { Home } from './Home';
import * as stocks from '../data/stocks';
import { state, stockEvents } from '../data/store';
import type { StockEvent } from '../stocks/types';

vi.mock('../data/stocks', async (orig) => {
  const a: any = await orig();
  return { ...a, refreshPrices: vi.fn(async () => {}) };
});
vi.mock('../data/api', async (orig) => {
  const a: any = await orig();
  return { ...a, getConfig: () => ({ url: 'https://example.test/exec', token: 't' }) };
});

const ev = (o: Partial<StockEvent>): StockEvent => ({ id: 'e', date: '2026-12-10', kind: 'buy', createdAt: '2026-12-10T01:00:00Z', ...o });
const AT = '2026-12-21T03:05:00Z';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T05:00:00Z'));
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} });
  state.value = {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {}, wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [],
  };
  stockEvents.value = [
    ev({ id: 'f1', kind: 'fx_buy', thb: '3500', usd: '100', rate: '35' }),
    ev({ id: 'b1', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', price: '50', amount: '50', date: '2026-12-11' }),
  ];
  stocks.prices.value = { AAPL: { price: '60', at: AT } };
  stocks.usdThb.value = { now: '36', at: AT };
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Summary', () => {
  it('holds the stock card with value, signed profit and percent, linking to the portfolio', () => {
    const { getByTestId } = render(<Summary />);
    const card = getByTestId('stock-card');
    expect(card.getAttribute('href')).toBe('#/stocks');
    expect(card.textContent).toContain('฿3,960.00');
    expect(card.textContent).toContain('+฿460.00');
    expect(card.textContent).toContain('+13.14%');
    expect(card.textContent).not.toContain('ไม่ครบ');
  });

  it('marks the card "ไม่ครบ" when a price is missing', () => {
    stocks.prices.value = {};
    const { getByTestId } = render(<Summary />);
    expect(getByTestId('stock-card').textContent).toContain('ไม่ครบ');
  });
});

describe('Summary spending chart', () => {
  const cat = (id: string, name: string, color: string) => ({ id, name, emoji: '🍜', color, kind: 'expense' as const });
  const tx = (id: string, categoryId: string, amount: number, date = '2026-12-10') => ({ id, categoryId, amount, date, kind: 'expense' as const, createdAt: '' });
  const legend = (c: Element) => [...c.querySelectorAll('[data-testid="spend-row"]')].map((r) => r.textContent);
  it('shows the month total, one slice per main category and the same numbers as a list', () => {
    state.value = { ...state.value!, categories: [cat('a', 'อาหาร', '#4a7c59'), cat('b', 'บ้าน', '#c98a2e')], txs: [tx('1', 'a', 75000), tx('2', 'b', 25000)] };
    const { container, getByTestId } = render(<Summary />);
    expect(getByTestId('spend-center').textContent).toContain('฿1,000');
    expect(container.querySelectorAll('.donut circle.slice')).toHaveLength(2);
    expect(legend(container)).toEqual(['🍜 อาหาร75%฿750', '🍜 บ้าน25%฿250']);
  });
  it('tapping a category shows it in the middle, tapping again goes back to the total', () => {
    state.value = { ...state.value!, categories: [cat('a', 'อาหาร', '#4a7c59'), cat('b', 'บ้าน', '#c98a2e')], txs: [tx('1', 'a', 75000), tx('2', 'b', 25000)] };
    const { container, getByTestId } = render(<Summary />);
    const b = container.querySelectorAll<HTMLElement>('[data-testid="spend-row"]')[1];
    fireEvent.click(b);
    expect(b.getAttribute('aria-pressed')).toBe('true');
    expect(getByTestId('spend-center').textContent).toContain('บ้าน');
    expect(getByTestId('spend-center').textContent).toContain('฿250');
    fireEvent.click(b);
    expect(getByTestId('spend-center').textContent).toContain('฿1,000');
  });
  it('categories that share one colour still get different slice colours', () => {
    state.value = { ...state.value!, categories: ['a', 'b', 'c'].map((x) => cat(x, x, '#21754c')), txs: ['a', 'b', 'c'].map((x) => tx(x, x, 100)) };
    const { container } = render(<Summary />);
    expect(new Set([...container.querySelectorAll('.slice')].map((e) => e.getAttribute('stroke'))).size).toBe(3);
  });
  it('folds the smallest ones into one slice when there are many, and still lists each', () => {
    const ids = 'abcdefghij'.split('');
    state.value = { ...state.value!, categories: ids.map((x, i) => cat(x, x, '#0000' + (10 + i))), txs: ids.map((x, i) => tx(x, x, 1000 - i * 50)) };
    const { container } = render(<Summary />);
    expect(container.querySelectorAll('.slice')).toHaveLength(7);
    expect(legend(container)).toHaveLength(10);
  });
  it('goes back a month, and never past this month', () => {
    state.value = { ...state.value!, categories: [cat('a', 'อาหาร', '#4a7c59')], txs: [tx('1', 'a', 5000, '2026-11-30')] };
    const { container, getByLabelText, getByText } = render(<Summary />);
    expect(getByText('ธ.ค. 2569')).toBeTruthy();
    expect(getByText('เดือนนี้ยังไม่มีรายจ่าย')).toBeTruthy();
    expect((getByLabelText('เดือนถัดไป') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(getByLabelText('เดือนก่อน'));
    expect(getByText('พ.ย. 2569')).toBeTruthy();
    expect(legend(container)).toEqual(['🍜 อาหาร100%฿50']);
  });
  it('a category with more refunds than spending has no slice but stays in the list', () => {
    state.value = { ...state.value!, categories: [cat('a', 'อาหาร', '#4a7c59'), cat('b', 'บ้าน', '#c98a2e')], txs: [tx('1', 'a', 5000), { ...tx('2', 'b', 1000), kind: 'refund' as const }] };
    const { container, getByTestId } = render(<Summary />);
    expect(container.querySelectorAll('.slice')).toHaveLength(1);
    expect(legend(container)).toEqual(['🍜 อาหาร100%฿50', '🍜 บ้าน–-฿10']);
    expect(getByTestId('spend-center').textContent).toContain('฿40');
  });
});

describe('Home', () => {
  it('home screen has no stock card but links to stocks and summary', () => {
    const { queryByTestId, queryByText, container } = render(<Home />);
    expect(queryByTestId('stock-card')).toBeNull();
    expect(queryByText(/กำไรที่แท้จริง/)).toBeNull();
    expect(container.textContent).not.toContain('฿3,960.00');
    expect(container.querySelector('nav a[href="#/stocks"]')?.textContent).toContain('หุ้น');
    expect(container.querySelector('nav a[href="#/summary"]')?.textContent).toContain('สรุป');
  });
});
