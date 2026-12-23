import { beforeEach, describe, expect, it, vi } from 'vitest';
import { route } from './router';
import { ANIMALS, SKIES, THEMES, animalFor, applyTheme, initTheme, loadTheme } from './theme';

function stubStorage(init: Record<string, string> = {}) {
  const mem = new Map<string, string>(Object.entries(init));
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() });
  return mem;
}
const meta = () => document.querySelector('meta[name="theme-color"]') as HTMLMetaElement;

beforeEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.animal;
  route.value = '#/';
  document.head.innerHTML = '<meta name="theme-color" content="#F5EEDF">';
});

describe('theme startup', () => {
  it('applies the stored theme before render and updates theme-color to its --bg', () => {
    stubStorage({ 'fin.theme': 'night' });
    initTheme();
    expect(document.documentElement.dataset.theme).toBe('night');
    expect(meta().content).toBe('#1F2326');
  });
  it('falls back to wheat for an invalid stored value', () => {
    stubStorage({ 'fin.theme': 'neon' });
    initTheme();
    expect(document.documentElement.dataset.theme).toBe('wheat');
    expect(meta().content).toBe('#F5EEDF');
  });
  it('falls back to wheat when storage is empty or throws', () => {
    stubStorage();
    expect(loadTheme()).toBe('wheat');
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); } });
    expect(loadTheme()).toBe('wheat');
    expect(() => initTheme()).not.toThrow();
  });
  it('applyTheme persists, and survives storage write failure', () => {
    const mem = stubStorage();
    applyTheme('lavender');
    expect(mem.get('fin.theme')).toBe('lavender');
    expect(document.documentElement.dataset.theme).toBe('lavender');
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('full'); } });
    expect(() => applyTheme('green')).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe('green');
  });
});

describe('animals theme', () => {
  const root = document.documentElement;
  it.each([
    ['#/', 'otter'], ['', 'otter'], ['#/wallets', 'otter'], ['#/settings', 'otter'], ['#/settings/budget', 'otter'], ['#/bills', 'otter'],
    ['#/tx', 'beaver'], ['#/budget', 'beaver'], ['#/budget/cat/x', 'beaver'], ['#/add', 'beaver'], ['#/scan', 'beaver'], ['#/add?edit=1', 'beaver'], ['#/categories', 'beaver'], ['#/categories/c1', 'beaver'],
    ['#/stocks', 'owl'], ['#/stocks/hold/US/AAPL', 'owl'], ['#/stocks/new', 'owl'], ['#/stocks/edit/a', 'owl'], ['#/stocks/inbox', 'owl'], ['#/summary', 'otter'],
    ['#/stocks/tax', 'squirrel'], ['#/tax', 'squirrel'], ['#/tax/income/k5', 'squirrel'], ['#/goal', 'tortoise'], ['#/goal/new', 'tortoise'], ['#/goal/a/edit', 'tortoise'],
  ])('%s → %s', (path, animal) => expect(animalFor(path)).toBe(animal));

  it('follows the route while the animals theme is on, theme-color included', () => {
    stubStorage({ 'fin.theme': 'animals' });
    initTheme();
    expect([root.dataset.theme, root.dataset.animal, meta().content]).toEqual(['animals', 'otter', SKIES.otter]);
    route.value = '#/stocks';
    expect([root.dataset.animal, meta().content]).toEqual(['owl', SKIES.owl]);
  });
  it('leaves the original themes alone when the route changes', () => {
    stubStorage({ 'fin.theme': 'night' });
    initTheme();
    route.value = '#/stocks';
    expect(root.dataset.animal).toBeUndefined();
    expect(meta().content).toBe('#1F2326');
  });
  it('switching back to an original theme removes the animal', () => {
    stubStorage({ 'fin.theme': 'animals' });
    initTheme();
    applyTheme('mist');
    route.value = '#/tx';
    expect([root.dataset.theme, root.dataset.animal, meta().content]).toEqual(['mist', undefined, '#EEF1F4']);
  });
});

// ---- contrast: อ่านโทเคนจาก styles.css ตรง ๆ ----
// vitest ทำ CSS เป็นค่าว่าง (?raw ก็เช่นกัน) และโปรเจกต์ไม่มี @types/node จึงโหลด fs แบบไม่ตรวจชนิด
// @ts-ignore
const { readFileSync } = (await import('node:fs')) as { readFileSync: (p: string, e: string) => string };
const css = readFileSync('src/ui/styles.css', 'utf8');
function tokens(id: string, animal?: string): Record<string, string> {
  const re = animal ? new RegExp(`:root\\[data-theme="${id}"\\]\\[data-animal="${animal}"\\]\\s*\\{([^}]*)\\}`) : id === 'wheat' ? /:root\s*\{([^}]*)\}/ : new RegExp(`:root\\[data-theme="${id}"\\]\\s*\\{([^}]*)\\}`);
  const m = css.match(re);
  if (!m) throw new Error('no block for ' + id);
  const out: Record<string, string> = {};
  for (const [, k, v] of m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[k] = v.trim();
  return out;
}
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('theme tokens', () => {
  it('keeps the five original themes and adds animals last', () => {
    expect(THEMES.map((x) => x.id)).toEqual(['wheat', 'mist', 'night', 'lavender', 'green', 'animals']);
  });
  it('print colours outrank the per-animal colours', () => {
    expect(css.slice(css.indexOf('@media print'))).toMatch(/:root\[data-theme\]\[data-animal\]\s*\{[^}]*--bg: #fff/);
  });
  for (const th of THEMES) {
    describe(th.id, () => {
      const tk = tokens(th.id);
      it('theme-color matches --bg', () => expect(th.bg.toLowerCase()).toBe(tk['--bg'].toLowerCase()));
      it('defines strip + on-accent + fonts', () => {
        for (const k of ['--on-accent', '--strip-1', '--strip-2', '--strip-3', '--font-body', '--font-num']) expect(tk[k], k).toBeTruthy();
      });
      for (const [fg, bg] of [['--ink', '--bg'], ['--ink', '--surface'], ['--muted', '--bg'], ['--muted', '--surface'], ['--muted', '--track'], ['--on-accent', '--accent'], ['--accent', '--bg'], ['--accent', '--surface']] as const) {
        it(`${fg} on ${bg} ≥ 4.5`, () => expect(ratio(tk[fg], tk[bg])).toBeGreaterThanOrEqual(4.5));
      }
    });
  }
  for (const [animal, bg] of Object.entries(ANIMALS)) {
    describe(`animals/${animal}`, () => {
      const tk = { ...tokens('animals'), ...(animal === 'otter' ? {} : tokens('animals', animal)) };
      it('theme-color matches --bg', () => expect(bg.toLowerCase()).toBe(tk['--bg'].toLowerCase()));
      for (const fg of ['--ink', '--muted', '--accent', '--good', '--warn', '--over']) for (const on of ['--bg', '--surface']) {
        it(`${fg} on ${on} ≥ 4.5`, () => expect(ratio(tk[fg], tk[on])).toBeGreaterThanOrEqual(4.5));
      }
      it('phone status bar colour matches --sky', () => expect(SKIES[animal as keyof typeof SKIES].toLowerCase()).toBe(tk['--sky'].toLowerCase()));
      for (const fg of ['--ink', '--muted', '--accent', '--warn', '--over']) it(`${fg} on --sky ≥ 4.5`, () => expect(ratio(tk[fg], tk['--sky'])).toBeGreaterThanOrEqual(4.5));
      it('--muted on --track ≥ 4.5', () => expect(ratio(tk['--muted'], tk['--track'])).toBeGreaterThanOrEqual(4.5));
      it('--on-accent on --accent ≥ 4.5', () => expect(ratio(tk['--on-accent'], tk['--accent'])).toBeGreaterThanOrEqual(4.5));
    });
  }
  it('wheat strip stays visually unchanged', () => {
    const w = tokens('wheat');
    expect([w['--strip-1'], w['--strip-2'], w['--strip-3']]).toEqual(['#EADBB8', '#D8C08A', '#2F5E43']);
  });
});
