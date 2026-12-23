import 'fake-indexeddb/auto';
import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { navigate, route } from './router';
import { applyTheme, THEMES } from './theme';
import { state } from '../data/store';

vi.mock('../data/store', async (orig) => ({ ...(await orig() as object), loadLocal: vi.fn(async () => {}), sync: vi.fn(async () => {}), startAutoSync: vi.fn(() => () => {}) }));
vi.mock('../data/stocks', async (orig) => ({ ...(await orig() as object), refreshPrices: vi.fn(async () => {}) }));

const mem = new Map<string, string>();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T05:00:00Z'));
  mem.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  mem.set('fin.apiUrl', 'https://example.test/exec');
  mem.set('fin.token', 't');
  navigate('#/');
  state.value = {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {}, wallets: [], friends: [], bills: [], pending: [], categories: [],
    txs: [{ id: 't1', date: '2026-12-21', kind: 'expense', amount: 60010, createdAt: '2026-12-21T01:00:00Z' }],
  };
});
afterEach(() => { cleanup(); applyTheme('wheat'); navigate('#/'); vi.useRealTimers(); vi.unstubAllGlobals(); });

const bar = (c: Element) => c.querySelector('nav.tabs');
const hrefs = (el: Element | null) => [...(el?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'));

describe('bottom tab bar (animals theme)', () => {
  it('has the five main pages and marks the open one', () => {
    applyTheme('animals');
    const { container } = render(<App />);
    expect(hrefs(bar(container))).toEqual(['#/', '#/tx', '#/stocks', '#/goal', '#/stocks/tax']);
    for (const href of hrefs(bar(container))) {
      act(() => navigate(href!));
      const on = [...bar(container)!.querySelectorAll('[aria-current="page"]')];
      expect(on.map((a) => a.getAttribute('href'))).toEqual([href]);
    }
    expect(bar(container)!.classList.contains('no-print')).toBe(true);
  });
  it.each(['#/add', '#/add?edit=t1', '#/stocks/new', '#/stocks/edit/x'])('stays out of the way of the form %s', (path) => {
    applyTheme('animals');
    navigate(path);
    expect(bar(render(<App />).container)).toBeNull();
  });
  it.each([['#/stocks/gain', '#/stocks'], ['#/stocks/history', '#/stocks'], ['#/stocks/hold/US/AAPL', '#/stocks'], ['#/goal/edit', '#/goal'], ['#/settings/budget', undefined]])('%s keeps %s marked', (path, tab) => {
    applyTheme('animals');
    navigate(path);
    const { container } = render(<App />);
    expect(container.querySelector('h1')).toBeTruthy();
    expect(bar(container)!.querySelector('[aria-current="page"]')?.getAttribute('href')).toBe(tab);
  });
  it('is not shown before the app is set up', () => {
    applyTheme('animals');
    mem.delete('fin.token');
    expect(bar(render(<App />).container)).toBeNull();
  });
  it.each(THEMES.filter((x) => x.id !== 'animals').map((x) => x.id))('%s keeps its original menu', (id) => {
    applyTheme(id);
    const { container } = render(<App />);
    expect(bar(container)).toBeNull();
    expect(hrefs(container.querySelector('.home nav.cards'))).toEqual(['#/tx', '#/wallets', '#/categories', '#/stocks', '#/goal', '#/summary', '#/settings']);
    expect(container.querySelector('.home-bar')).toBeNull();
    expect(container.querySelector('.meter')).toBeNull();
    act(() => navigate('#/tx'));
    expect(container.querySelector('.fab')).toBeNull();
  });
});

describe('home in the animals theme', () => {
  it('still reaches every page the original menu reached', () => {
    applyTheme('animals');
    const { container } = render(<App />);
    const all = hrefs(container);
    for (const h of ['#/tx', '#/wallets', '#/categories', '#/stocks', '#/goal', '#/summary', '#/settings']) expect(all).toContain(h);
  });
  it('shows the same numbers, plus how much of the week is left', () => {
    const text = (id: 'wheat' | 'animals', sel: string) => { applyTheme(id); const r = render(<App />).container.querySelector(sel)!.textContent; cleanup(); return r; };
    for (const sel of ['[data-testid="shown"]', '.hero-line', '.rows']) expect(text('animals', sel)).toBe(text('wheat', sel));
    applyTheme('animals');
    const { container } = render(<App />);
    expect(container.querySelector('.meter')!.getAttribute('style')).toContain('--left: 0.5');
  });
  it('the add button on the transactions page opens the same form', () => {
    applyTheme('animals');
    navigate('#/tx');
    const { container } = render(<App />);
    act(() => container.querySelector<HTMLButtonElement>('.fab')!.click());
    expect(route.value).toBe('#/add');
  });
});
