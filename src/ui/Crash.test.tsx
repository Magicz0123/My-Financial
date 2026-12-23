import 'fake-indexeddb/auto';
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { navigate } from './router';
import { applyTheme } from './theme';
import { state, stockEvents } from '../data/store';
import * as home from '../core/week';

vi.mock('../data/store', async (o) => ({ ...(await o() as object), loadLocal: vi.fn(async () => {}), sync: vi.fn(async () => {}), startAutoSync: vi.fn(() => () => {}) }));
vi.mock('../data/stocks', async (o) => ({ ...(await o() as object), refreshPrices: vi.fn(async () => {}) }));
vi.mock('../core/week', async (o) => { const a: any = await o(); return { ...a, weekStatus: vi.fn(a.weekStatus) }; });

const C = '2026-12-10T01:00:00Z';
const good: any[] = [
  { id: 'f', kind: 'fx_buy', date: '2026-12-01', thb: '35000', usd: '1000', rate: '35', createdAt: C },
  { id: 'b', kind: 'buy', date: '2026-12-02', market: 'US', symbol: 'NASDAQ:AAPL', shares: '2', price: '100', amount: '200', createdAt: C },
  { id: 's', kind: 'sell', date: '2026-12-03', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', price: '110', amount: '110', createdAt: C },
  { id: 'd', kind: 'dividend', date: '2026-12-03', market: 'US', symbol: 'NASDAQ:AAPL', gross: '3', wht: '0.45', net: '2.55', createdAt: C },
];
beforeEach(() => {
  const mem = new Map([['fin.apiUrl', 'https://example.test/exec'], ['fin.token', 't']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  navigate('#/'); applyTheme('animals');
  stockEvents.value = good;
  state.value = { settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' }, overrides: {}, wallets: [], friends: [], bills: [], pending: [], categories: [], txs: [] };
});
afterEach(() => { cleanup(); applyTheme('wheat'); navigate('#/'); stockEvents.value = []; vi.unstubAllGlobals(); });

const go = async (p: string) => { await act(async () => { navigate(p); }); };
const screen = (c: Element) => [[...c.querySelectorAll('main')].length, c.querySelector('.tabs [aria-current]')?.getAttribute('href')];

describe('a stock record with a missing field', () => {
  it.each([['createdAt'], ['date'], ['kind']])('no %s: history still lists every record, and other pages open normally', async (field) => {
    for (let i = 0; i < good.length; i++) {
      stockEvents.value = good.map((e, j) => { const c = { ...e }; if (i === j) delete c[field]; return c; });
      navigate('#/');
      const { container } = render(<App />);
      await go('#/stocks'); await go('#/stocks/history');
      expect(container.querySelectorAll('.pf-hist-item')).toHaveLength(4);
      await go('#/');
      expect(screen(container)).toEqual([1, '#/']);
      cleanup();
    }
  });
});

describe('a page that fails to draw', () => {
  it('shows a message with the reason instead of freezing, and every other page still opens', async () => {
    const week = home.weekStatus as unknown as ReturnType<typeof vi.fn>;
    const { container } = render(<App />);
    await go('#/stocks');
    week.mockImplementation(() => { throw new Error('boom-7'); });
    await go('#/');
    await waitFor(() => expect(container.querySelector('[role="alert"]')).toBeTruthy());
    expect(container.querySelector('main')!.textContent).toContain('boom-7');
    expect(screen(container)).toEqual([1, '#/']);
    week.mockReset(); week.mockImplementation((await vi.importActual<typeof home>('../core/week')).weekStatus);
    await go('#/stocks');
    expect(screen(container)).toEqual([1, '#/stocks']);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await go('#/');
    expect(container.querySelector('main.home')).toBeTruthy();
  });
  it('a crash in a sub-page does not follow to its main page', async () => {
    const { container } = render(<App />);
    await go('#/stocks');
    stockEvents.value = good;
    const spy = vi.spyOn(String.prototype, 'localeCompare').mockImplementation(() => { throw new Error('sub-boom'); });
    await go('#/stocks/history');
    spy.mockRestore();
    expect(container.querySelector('main')!.textContent).toContain('sub-boom');
    await go('#/stocks');
    expect(screen(container)).toEqual([1, '#/stocks']);
    expect(container.querySelector('[data-testid="pf-value"]')).toBeTruthy();
  });
});
