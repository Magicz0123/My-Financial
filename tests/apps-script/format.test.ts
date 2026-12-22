// @vitest-environment node
// formatSheets() / onOpen menu: formatting only. Uses a fake SpreadsheetApp that records every formatting call
// so we can prove data cells, header values and number formats are never touched, and that re-running is a no-op.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const FILES = ['Repo.js', 'Code.js', 'Setup.js', 'Prices.js'];
const T = 'test-token-not-real';
const GUIDE = '📖 คู่มือ';

type Grid = unknown[][];
type Protection = { desc: string; warning: boolean; range: string | null };
type Rule = { formula: string; ranges: string[]; font?: string; strike?: boolean };

function makeSheet(name: string, counters: { numberFormat: number; setValues: Record<string, number> }) {
  const grid: Grid = [];
  const formulas: Record<string, string> = {};
  const dims = { maxRows: 1000, maxCols: 40 };
  const fmt: Record<string, string> = {};
  const widths: Record<number, number> = {};
  const bandings: { range: string; colors: Record<string, string> }[] = [];
  const protections: { type: string; p: Protection }[] = [];
  const depth: Record<number, number> = {};
  const collapsed: number[] = [];
  const state = { frozen: 0, tab: '', gridlinesHidden: false, rules: [] as Rule[] };
  const sheet: any = {
    name, grid, formulas, dims, fmt, widths, bandings, protections, depth, collapsed, state,
    getName: () => name,
    getMaxRows: () => dims.maxRows,
    getMaxColumns: () => dims.maxCols,
    insertRowsAfter(_a: number, n: number) { dims.maxRows += n; },
    getLastRow: () => grid.length,
    getDataRange: () => ({ getValues: () => (grid.length ? grid.map((r) => r.slice()) : [['']]) }),
    setFrozenRows: (n: number) => void (state.frozen = n),
    setColumnWidth: (c: number, w: number) => void (widths[c] = w),
    setTabColor: (c: string) => void (state.tab = c),
    setHiddenGridlines: (b: boolean) => void (state.gridlinesHidden = b),
    getBandings: () => bandings,
    getProtections: (type: string) =>
      protections.filter((x) => x.type === type).map((x) => ({
        getDescription: () => x.p.desc,
        setRange: (r: any) => void (x.p.range = r.key),
        setWarningOnly: (b: boolean) => void (x.p.warning = b),
      })),
    protect() {
      const p: Protection = { desc: '', warning: false, range: null };
      protections.push({ type: 'SHEET', p });
      return protectionApi(p);
    },
    getColumnGroupDepth: (c: number) => depth[c] ?? 0,
    getColumnGroup: (c: number, _d: number) => ({ collapse: () => void collapsed.push(c) }),
    getConditionalFormatRules: () => state.rules.map(ruleApi),
    setConditionalFormatRules: (rules: any[]) => void (state.rules = rules.map((r) => r.__rule ?? r)),
    clear() {
      grid.length = 0;
      for (const k of Object.keys(fmt)) delete fmt[k];
    },
    getRange(r: number, c: number, nr: number, nc: number) {
      if (nr === undefined || nc === undefined) throw new Error('use 4-arg getRange');
      const key = `${r},${c},${nr},${nc}`;
      const range: any = {
        key,
        getValues: () =>
          Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (grid[r - 1 + i] ?? [])[c - 1 + j] ?? '')),
        setValues(vals: unknown[][]) {
          counters.setValues[name] = (counters.setValues[name] ?? 0) + 1;
          if (r - 1 + vals.length > dims.maxRows) throw new Error('Range exceeds grid limits');
          if (vals.length !== nr || vals.some((row) => row.length !== nc)) throw new Error('size mismatch');
          vals.forEach((row, i) => {
            const target = (grid[r - 1 + i] = grid[r - 1 + i] ?? []);
            row.forEach((v, j) => (target[c - 1 + j] = v));
          });
        },
        setNumberFormat() { counters.numberFormat++; return range; },
        applyRowBanding(_theme: string, header: boolean, footer: boolean) {
          if (!header || footer) throw new Error('unexpected banding args');
          const b = { range: key, colors: {} as Record<string, string> };
          bandings.push(b);
          const api: any = {
            setHeaderRowColor: (x: string) => ((b.colors.header = x), api),
            setFirstRowColor: (x: string) => ((b.colors.first = x), api),
            setSecondRowColor: (x: string) => ((b.colors.second = x), api),
          };
          return api;
        },
        protect() {
          const p: Protection = { desc: '', warning: false, range: key };
          protections.push({ type: 'RANGE', p });
          return protectionApi(p);
        },
        shiftColumnGroupDepth(d: number) {
          for (let k = c; k < c + nc; k++) depth[k] = (depth[k] ?? 0) + d;
          return range;
        },
      };
      // every other set*(...) is a pure formatting call: record its arguments by range
      return new Proxy(range, {
        get(target, prop: string) {
          if (prop in target) return target[prop];
          if (typeof prop === 'string' && prop.startsWith('set')) {
            return (...args: unknown[]) => { fmt[`${prop}@${key}`] = JSON.stringify(args); return target.__proxy; };
          }
          return undefined;
        },
      });
    },
  };
  const orig = sheet.getRange;
  sheet.getRange = (...a: [number, number, number, number]) => {
    const p = orig(...a);
    p.__proxy = p;
    return p;
  };
  function protectionApi(p: Protection) {
    const api: any = {
      setDescription: (d: string) => ((p.desc = d), api),
      setWarningOnly: (b: boolean) => ((p.warning = b), api),
    };
    return api;
  }
  function ruleApi(rule: Rule) {
    return { __rule: rule, getBooleanCondition: () => ({ getCriteriaValues: () => [rule.formula] }) };
  }
  return sheet;
}

function loadBackend() {
  const counters = { numberFormat: 0, setValues: {} as Record<string, number> };
  const order: any[] = [];
  const toasts: string[] = [];
  const menus: { title: string; items: [string, string][] }[] = [];
  let active: any = null;
  const ss = {
    getSheetByName: (n: string) => order.find((s) => s.name === n) ?? null,
    insertSheet: (n: string) => {
      const s = makeSheet(n, counters);
      order.push(s);
      return s;
    },
    getSheets: () => order.slice(),
    setActiveSheet: (s: any) => ((active = s), s),
    moveActiveSheet: (pos: number) => {
      order.splice(order.indexOf(active), 1);
      order.splice(pos - 1, 0, active);
    },
    toast: (m: string) => void toasts.push(m),
  };
  const props: Record<string, string> = { TOKEN: T };
  const sandbox: Record<string, unknown> = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      flush: () => {},
      BandingTheme: { LIGHT_GREY: 'LIGHT_GREY' },
      ProtectionType: { RANGE: 'RANGE', SHEET: 'SHEET' },
      newConditionalFormatRule: () => {
        const rule: Rule = { formula: '', ranges: [] };
        const b: any = {
          whenFormulaSatisfied: (f: string) => ((rule.formula = f), b),
          setFontColor: (c: string) => ((rule.font = c), b),
          setStrikethrough: (s: boolean) => ((rule.strike = s), b),
          setRanges: (rs: any[]) => ((rule.ranges = rs.map((r) => r.key)), b),
          build: () => ({ __rule: rule }),
        };
        return b;
      },
      getUi: () => ({
        createMenu: (title: string) => {
          const m = { title, items: [] as [string, string][] };
          const api: any = {
            addItem: (label: string, fn: string) => (m.items.push([label, fn]), api),
            addToUi: () => void menus.push(m),
          };
          return api;
        },
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: (k: string) => props[k] ?? null, setProperty: (k: string, v: string) => void (props[k] = v) }),
    },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput: (s: string) => ({ setMimeType() { return this; }, getContent: () => s }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    Utilities: {
      getUuid: () => '00000000-0000-4000-8000-000000000001',
      formatDate: (d: Date) => new Date(d.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10),
      sleep: () => {},
    },
    Logger: { log: () => {} },
  };
  const ctx = vm.createContext(sandbox);
  for (const f of FILES) vm.runInContext(readFileSync(resolve(process.cwd(), 'apps-script', f), 'utf8'), ctx, { filename: f });
  const run = (code: string) => vm.runInContext(code, ctx);
  const call = (body: unknown) => JSON.parse((ctx as any).doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  const data = () =>
    JSON.stringify(order.map((s) => [s.name, s.grid, s.formulas]).filter(([n]) => n !== GUIDE).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  const looks = () =>
    JSON.stringify(order.map((s) => ({
      name: s.name, fmt: s.fmt, widths: s.widths, bandings: s.bandings, protections: s.protections, depth: s.depth,
      collapsed: s.collapsed, state: s.state, guide: s.name === GUIDE ? s.grid : undefined,
    })));
  return { ss, order, counters, toasts, menus, run, call, data, looks, names: () => order.map((s) => s.name) };
}

function seeded() {
  const b = loadBackend();
  b.run('setup()');
  const tx = { id: 't1', date: '2026-12-21', kind: 'expense', amount: 4500, walletId: 'w-savings', categoryId: 'cat-food',
    splits: [{ friendId: 'f1', amount: 1000 }], createdAt: '2026-12-21T10:00:00.000Z' };
  expect(b.call({ token: T, action: 'upsert', table: 'txs', rows: [tx, { ...tx, id: 't2', deleted: true }] }).ok).toBe(true);
  expect(b.call({ token: T, action: 'upsert', table: 'stock_events', rows: [{
    id: 's1', date: '2026-12-01', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '0.0153334', price: '195.10',
    createdAt: '2026-12-01T00:00:00.000Z',
  }] }).ok).toBe(true);
  expect(b.call({ token: T, action: 'upsert', table: 'settings', rows: [{ key: 'weeklyCeiling', value: 150000 }] }).ok).toBe(true);
  // a prices tab with formulas only, plus a tab the user made themselves
  const prices = b.ss.insertSheet('prices');
  prices.formulas['1,1'] = '=GOOGLEFINANCE("CURRENCY:USDTHB","price")';
  const mine = b.ss.insertSheet('my notes');
  mine.grid.push(['hello']);
  return b;
}

describe('formatSheets', () => {
  it('changes no data cell, header value, formula or number format', () => {
    const b = seeded();
    const before = b.data();
    const pullBefore = b.call({ token: T, action: 'pull' });
    b.counters.numberFormat = 0;
    b.counters.setValues = {};
    b.run('formatSheets()');
    expect(b.data()).toBe(before);
    expect(b.counters.numberFormat).toBe(0);
    expect(Object.keys(b.counters.setValues)).toEqual([GUIDE]); // only the guide tab is written
    expect(b.call({ token: T, action: 'pull' })).toEqual(pullBefore);
    const sev = b.call({ token: T, action: 'pull' }).data.stock_events[0];
    expect(sev.shares).toBe('0.0153334');
  });

  it('is idempotent: a second run leaves everything exactly as the first', () => {
    const b = seeded();
    b.run('formatSheets()');
    const once = b.looks();
    const data = b.data();
    b.run('formatSheets()');
    expect(b.looks()).toBe(once);
    expect(b.data()).toBe(data);
    const txs = b.ss.getSheetByName('txs');
    expect(txs.bandings).toHaveLength(1);
    expect(txs.protections.map((p: any) => p.p.desc).sort()).toEqual(['finance-pwa:header', 'finance-pwa:id']);
    expect(txs.protections.every((p: any) => p.p.warning)).toBe(true);
    expect(Math.max(...Object.values(txs.depth as Record<number, number>))).toBe(1); // groups never deepen
    expect(txs.state.rules).toHaveLength(1);
  });

  it('styles headers, adds Thai notes, freezes, folds technical columns and orders tabs', () => {
    const b = seeded();
    b.run('formatSheets()');
    const txs = b.ss.getSheetByName('txs');
    expect(txs.state.frozen).toBe(1);
    const notes = JSON.parse(txs.fmt['setNotes@1,1,1,17'])[0][0] as string[];
    expect(notes[0]).toContain('แท็บนี้: รายการรับ-จ่ายทั้งหมด');
    expect(notes[3]).toContain('12345 = 123.45 บาท'); // amount
    const sNotes = JSON.parse(b.ss.getSheetByName('stock_events').fmt['setNotes@1,1,1,30'])[0][0] as string[];
    expect(sNotes[5]).toContain('ห้ามแปลงเป็นตัวเลข'); // shares
    // billId(9), refundOf(11), splits(13), createdAt(16) folded as four separate groups, collapsed once
    expect(txs.depth).toEqual({ 9: 1, 11: 1, 13: 1, 16: 1 });
    expect(txs.collapsed).toEqual([9, 11, 13, 16]);
    expect(txs.state.rules[0].formula).toBe('=LOWER($Q2&"")="true"');
    expect(b.names()[0]).toBe(GUIDE);
    expect(b.names().slice(1, 7)).toEqual(['txs', 'wallets', 'categories', 'bills', 'friends', 'stock_events']);
    expect(b.names().slice(-5)).toEqual(['settings', 'overrides', 'pending', 'stock_inbox', 'prices']);
    expect(b.names()).toContain('my notes');
    const prices = b.ss.getSheetByName('prices');
    expect(prices.protections.map((p: any) => [p.type, p.p.desc, p.p.warning])).toEqual([['SHEET', 'finance-pwa:system', true]]);
    expect(Object.keys(prices.fmt)).toEqual([]); // formula tab: no cell formatting at all
    expect(b.toasts).toHaveLength(1);
  });

  it('keeps the user\'s own banding and conditional formats', () => {
    const b = seeded();
    const txs = b.ss.getSheetByName('txs');
    txs.bandings.push({ range: 'user', colors: {} });
    txs.state.rules.push({ formula: '=$D2>100000', ranges: ['user'] });
    b.run('formatSheets()');
    b.run('formatSheets()');
    expect(txs.bandings).toEqual([{ range: 'user', colors: {} }]);
    expect(txs.state.rules.map((r: Rule) => r.formula)).toEqual(['=$D2>100000', '=LOWER($Q2&"")="true"']);
  });

  it('the guide tab is never read or written by the app', () => {
    const b = seeded();
    b.run('formatSheets()');
    const guide = b.ss.getSheetByName(GUIDE);
    expect(guide.grid.length).toBeGreaterThan(10);
    const res = b.call({ token: T, action: 'pull' });
    expect(Object.keys(res.data).sort()).toEqual(
      ['bills', 'categories', 'friends', 'overrides', 'pending', 'settings', 'stock_events', 'stock_inbox', 'txs', 'wallets'],
    );
    expect(b.call({ token: T, action: 'upsert', table: GUIDE, rows: [{ id: 'x' }] })).toEqual({ ok: false, error: 'bad_request' });
    const guideBefore = JSON.stringify(guide.grid);
    expect(b.call({ token: T, action: 'upsert', table: 'txs', rows: [{ id: 't3', date: '2026-12-22', kind: 'income', amount: 1 }] }).ok).toBe(true);
    expect(JSON.stringify(guide.grid)).toBe(guideBefore);
    // a row typed by hand into the guide (or any unknown tab) never shows up in pull
    guide.grid.push(['t-guide', '2026-12-22', 'expense', 1]);
    expect(b.call({ token: T, action: 'pull' }).data.txs.map((t: any) => t.id)).toEqual(['t1', 't2', 't3']);
  });

  it('openGuide creates the guide if missing; onOpen adds the menu', () => {
    const b = loadBackend();
    b.run('openGuide()');
    expect(b.names()).toEqual([GUIDE]);
    b.run('onOpen()');
    expect(b.menus).toEqual([{ title: '💰 การเงิน', items: [['จัดรูปแบบชีตให้อ่านง่าย', 'formatSheets'], ['เปิดคู่มือ', 'openGuide']] }]);
  });
});
