import 'fake-indexeddb/auto';
import { cleanup, render } from '@testing-library/preact';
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
  stocks.prices.value = { 'NASDAQ:AAPL': { price: '60', at: AT } };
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
