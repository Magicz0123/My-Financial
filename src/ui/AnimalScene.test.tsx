import 'fake-indexeddb/auto';
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnimalScene } from './AnimalScene';
import { Goal } from './Goal';
import { Home } from './Home';
import { Portfolio } from './Portfolio';
import { TaxYear } from './TaxYear';
import { Transactions } from './Transactions';
import { applyTheme, THEMES } from './theme';
import { state, stockEvents } from '../data/store';
// @ts-ignore
const { readFileSync } = (await import('node:fs')) as { readFileSync: (p: string, e: string) => string };

const files = import.meta.glob<string>('./scenes/*.svg', { query: '?raw', import: 'default', eager: true });

vi.mock('../data/stocks', async (orig) => ({ ...(await orig() as object), refreshPrices: vi.fn(async () => {}) }));

const mem = new Map<string, string>();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T05:00:00Z'));
  mem.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  localStorage.setItem('fin.apiUrl', 'https://example.test/exec');
  localStorage.setItem('fin.token', 't');
  stockEvents.value = [];
  state.value = {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e', deductionCaps: { rmf: 1000000 } },
    overrides: {}, wallets: [], friends: [], bills: [], pending: [],
    categories: [{ id: 'c1', name: 'กองทุน', emoji: '💰', color: '#000', kind: 'expense', deductionType: 'rmf' }],
    txs: [{ id: 't1', date: '2026-12-05', kind: 'expense', amount: 500000, categoryId: 'c1', createdAt: '2026-12-05T01:00:00Z' }],
  };
});
afterEach(() => { cleanup(); applyTheme('wheat'); vi.useRealTimers(); vi.unstubAllGlobals(); });

const pages = [['otter', Home], ['beaver', Transactions], ['owl', Portfolio], ['squirrel', TaxYear], ['tortoise', Goal]] as const;

describe('AnimalScene on pages', () => {
  it.each(pages)('%s shows on its page in the animal theme', async (animal, Page) => {
    applyTheme('animals');
    const { container } = render(<Page />);
    const el = container.querySelector(`.scene[data-animal-scene="${animal}"]`)!;
    expect(el).toBeTruthy();
    await waitFor(() => expect(el.querySelector(`svg .${animal === 'tortoise' ? 'tort' : animal}`)).toBeTruthy());
    expect(el.querySelectorAll('svg:not([aria-hidden="true"])').length).toBe(0); // ภาพตกแต่ง
    expect(el.querySelector('.scene-say')!.textContent).not.toBe('');
    expect(el.classList.contains('no-print')).toBe(true);
  });
  it.each(THEMES.filter((x) => x.id !== 'animals').map((x) => x.id))('no animal in the %s theme', (id) => {
    applyTheme(id);
    for (const [, Page] of pages) {
      const { container } = render(<Page />);
      expect(container.querySelector('.scene')).toBeNull();
      if (Page === Home) expect(container.querySelector('.field-strip')).toBeTruthy();
      cleanup();
    }
  });
  it('appears and disappears when the theme changes while the page is open', () => {
    applyTheme('wheat');
    const { container } = render(<Home />);
    act(() => applyTheme('animals'));
    expect(container.querySelector('.scene')).toBeTruthy();
    expect(container.querySelector('.field-strip')).toBeNull();
    act(() => applyTheme('night'));
    expect(container.querySelector('.scene')).toBeNull();
  });
});

describe('AnimalScene drawing', () => {
  it('shows exactly the acorns collected, and updates them', async () => {
    applyTheme('animals');
    const shown = (c: Element) => [...c.querySelectorAll<SVGElement>('.pile > g')].filter((g) => g.style.display !== 'none').length;
    const { container, rerender } = render(<AnimalScene animal="squirrel" mood={{ cls: '', text: 'ก', acorns: 6 }} />);
    await waitFor(() => expect(container.querySelectorAll('.pile > g').length).toBe(12));
    expect(shown(container)).toBe(6);
    rerender(<AnimalScene animal="squirrel" mood={{ cls: 'goldon', text: 'ข', acorns: 12 }} />);
    expect(shown(container)).toBe(12);
  });
  it('sets the water level', () => {
    applyTheme('animals');
    const { container } = render(<AnimalScene animal="beaver" mood={{ cls: 'warn', text: 'ก', water: 0.25 }} />);
    const el = container.querySelector<HTMLElement>('.scene')!;
    expect(el.style.getPropertyValue('--drop')).toBe('0.75');
    expect(el.classList.contains('warn')).toBe(true);
  });
});

describe('scene files', () => {
  it.each(pages.map((p) => p[0]))('%s.svg is self-contained and has no script', (name) => {
    const svg = files[`./scenes/${name}.svg`];
    expect(svg).not.toMatch(/<script|\son\w+=|https?:\/\/(?!www\.w3\.org)|<foreignObject|<image/i);
    const ids = new Set([...svg.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const m of svg.matchAll(/url\((?:&quot;|["'])?#([\w-]+)/g)) expect(ids.has(m[1])).toBe(true);
  });
  it('stops all motion when the phone asks for less motion', () => {
    expect(readFileSync('src/ui/scene.css', 'utf8')).toMatch(/prefers-reduced-motion: reduce\)\s*\{[^}]*\.scene \*[^}]*animation: none !important/);
  });
});
