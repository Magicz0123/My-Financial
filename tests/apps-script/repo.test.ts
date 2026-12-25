// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const FILES = ['Repo.js', 'Code.js', 'Setup.js'];
const FAKE_TOKEN = 'test-token-not-real';

type Grid = unknown[][];

function makeSheet(name: string, initialRows = 1000) {
  const grid: Grid = [];
  const dims = { maxRows: initialRows };
  const sheet = {
    name,
    grid,
    getName: () => name,
    dims,
    getMaxRows: () => dims.maxRows,
    insertRowsAfter(_after: number, n: number) {
      dims.maxRows += n;
    },
    getDataRange() {
      return {
        getValues: () => (grid.length ? grid.map((r) => r.slice()) : [['']]),
      };
    },
    getRange(r: number, c: number, nr: number, nc: number) {
      return {
        getValues: () =>
          Array.from({ length: nr }, (_, i) =>
            Array.from({ length: nc }, (_, j) => (grid[r - 1 + i] ?? [])[c - 1 + j] ?? ''),
          ),
        setValues(vals: unknown[][]) {
          if (r - 1 + vals.length > dims.maxRows) throw new Error('Range exceeds grid limits');
          if (vals.length !== nr || vals.some((row) => row.length !== nc)) throw new Error('The number of columns in the data does not match the range');
          vals.forEach((row, i) => {
            const target = (grid[r - 1 + i] = grid[r - 1 + i] ?? []);
            row.forEach((v, j) => (target[c - 1 + j] = v));
          });
        },
        setNumberFormat() {},
        setFontColors() {},
      };
    },
  };
  return sheet;
}

function loadBackend(opts: { token?: string | null; lockOk?: boolean; rows?: number } = {}) {
  const events: string[] = [];
  const sheets: Record<string, ReturnType<typeof makeSheet>> = {};
  const props: Record<string, string> = {};
  if (opts.token !== null) props.TOKEN = opts.token ?? FAKE_TOKEN;
  const logs: string[] = [];
  let lockReleased = 0;
  const state = { lockOk: opts.lockOk !== false };
  let uuid = 0;
  const ss = {
    getSheetByName: (n: string) => sheets[n] ?? null,
    insertSheet: (n: string) => (sheets[n] = makeSheet(n, opts.rows)),
  };
  const sandbox: Record<string, unknown> = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush: () => void events.push('flush') },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => props[k] ?? null,
        setProperty: (k: string, v: string) => void (props[k] = v),
      }),
    },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput: (s: string) => ({
        setMimeType() {
          return this;
        },
        getContent: () => s,
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => state.lockOk,
        releaseLock: () => void (lockReleased++, events.push('release')),
      }),
    },
    Utilities: {
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`,
      formatDate: (d: Date, _tz: string, fmt: string) => {
        const t = new Date(d.getTime() + 7 * 3600 * 1000).toISOString();
        return fmt === 'yyyy-MM' ? t.slice(0, 7) : t.slice(0, 10);
      },
    },
    Logger: { log: (m: string) => void logs.push(String(m)) },
  };
  const ctx = vm.createContext(sandbox);
  for (const f of FILES) {
    vm.runInContext(readFileSync(resolve(process.cwd(), 'apps-script', f), 'utf8'), ctx, { filename: f });
  }
  const run = (code: string) => vm.runInContext(code, ctx);
  const call = (body: unknown, raw?: string) => {
    const out = (ctx as any).doPost({ postData: { contents: raw ?? JSON.stringify(body) } });
    return JSON.parse(out.getContent());
  };
  const snapshot = () => JSON.stringify(Object.values(sheets).map((s) => [s.name, s.grid]));
  return { events, state, sheets, props, logs, run, call, snapshot, getReleased: () => lockReleased };
}

const tx = (id: string, extra: Record<string, unknown> = {}) => ({
  id, date: '2026-12-21', kind: 'expense', amount: 5000, walletId: 'w1', createdAt: '2026-12-21T10:00:00.000Z', ...extra,
});

describe('apps script backend', () => {
  it('rejects wrong token and touches nothing', () => {
    const b = loadBackend();
    b.run('setup()');
    const before = b.snapshot();
    expect(b.call({ token: 'nope', action: 'pull' })).toEqual({ ok: false, error: 'unauthorized' });
    expect(b.call({ token: 'nope', action: 'upsert', table: 'txs', rows: [tx('t1')] })).toEqual({ ok: false, error: 'unauthorized' });
    expect(b.call({ action: 'pull' })).toEqual({ ok: false, error: 'unauthorized' });
    expect(b.snapshot()).toBe(before);
  });

  it('rejects everything when no token is configured', () => {
    const b = loadBackend({ token: null });
    expect(b.call({ token: '', action: 'pull' })).toEqual({ ok: false, error: 'unauthorized' });
    expect(b.call({ action: 'pull' })).toEqual({ ok: false, error: 'unauthorized' });
  });

  it('answers bad requests without throwing', () => {
    const b = loadBackend();
    b.run('setup()');
    expect(b.call(null, 'not json')).toEqual({ ok: false, error: 'bad_request' });
    expect(b.call({ token: FAKE_TOKEN, action: 'drop' })).toEqual({ ok: false, error: 'bad_request' });
    expect(b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'nope', rows: [] })).toEqual({ ok: false, error: 'bad_request' });
    expect(b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'txs', rows: [{ amount: 1 }] })).toEqual({ ok: false, error: 'bad_request' });
  });

  it('upsert same id twice keeps one row with latest values', () => {
    const b = loadBackend();
    b.run('setup()');
    expect(b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'txs', rows: [tx('t1', { amount: 100, note: 'old' })] })).toEqual({ ok: true, count: 1 });
    expect(b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'txs', rows: [tx('t1', { amount: 250 }), tx('t2')] })).toEqual({ ok: true, count: 2 });
    const txs = b.call({ token: FAKE_TOKEN, action: 'pull' }).data.txs;
    expect(txs).toHaveLength(2);
    const t1 = txs.find((t: any) => t.id === 't1');
    expect(t1.amount).toBe(250);
    expect(t1.note).toBeUndefined();
    expect(b.getReleased()).toBe(3); // setup + 2 upserts: lock always released
  });

  it('flushes writes before releasing the lock', () => {
    const b = loadBackend();
    b.run('setup()');
    b.events.length = 0;
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'txs', rows: [tx('t1')] });
    expect(b.events).toEqual(['flush', 'release']);
  });

  it('grows the sheet when upserting more rows than the grid holds', () => {
    const b = loadBackend({ rows: 5 });
    b.run('setup()');
    const rows = Array.from({ length: 12 }, (_, i) => tx(`t${i}`));
    expect(b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'txs', rows })).toEqual({ ok: true, count: 12 });
    expect(b.sheets.txs.dims.maxRows).toBeGreaterThanOrEqual(13);
    expect(b.call({ token: FAKE_TOKEN, action: 'pull' }).data.txs).toHaveLength(12);
  });

  it('dedupes the same id repeated inside one batch (last wins)', () => {
    const b = loadBackend();
    b.run('setup()');
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'txs', rows: [tx('t1', { amount: 1 }), tx('t1', { amount: 2 })] });
    const txs = b.call({ token: FAKE_TOKEN, action: 'pull' }).data.txs;
    expect(txs).toHaveLength(1);
    expect(txs[0].amount).toBe(2);
  });

  it('pull round-trips splits as arrays and typed fields', () => {
    const b = loadBackend();
    b.run('setup()');
    const splits = [{ friendId: 'f1', amount: 3000 }, { friendId: 'f2', amount: 2000 }];
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'txs', rows: [tx('t1', { kind: 'friend_paid', splits, deleted: false })] });
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'friends', rows: [{ id: 'f1', name: 'แอม', remindAfterDays: 7, remindEveryDays: 3, deleted: true }] });
    const data = b.call({ token: FAKE_TOKEN, action: 'pull' }).data;
    expect(data.txs[0].splits).toEqual(splits);
    expect(Array.isArray(data.txs[0].splits)).toBe(true);
    expect(data.txs[0].deleted).toBe(false);
    expect(data.friends[0]).toEqual({ id: 'f1', name: 'แอม', remindAfterDays: 7, remindEveryDays: 3, deleted: true });
    // the splits cell is a JSON string in the sheet
    const header = b.sheets.txs.grid[0];
    expect(typeof b.sheets.txs.grid[1][header.indexOf('splits')]).toBe('string');
  });

  it('stores settings and overrides by key', () => {
    const b = loadBackend();
    b.run('setup()');
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'settings', rows: [
      { key: 'startDate', value: '2026-12-01' }, { key: 'weeklyCeiling', value: 150000 }] });
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'settings', rows: [{ key: 'weeklyCeiling', value: 200000 }] });
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'overrides', rows: [{ key: 'W:2026-12-27', value: 120000 }] });
    const data = b.call({ token: FAKE_TOKEN, action: 'pull' }).data;
    expect(data.settings).toEqual({ startDate: '2026-12-01', weeklyCeiling: 200000 });
    expect(data.overrides).toEqual({ 'W:2026-12-27': 120000 });
  });

  it('a cleared override (null value) is omitted from pull, not read as 0', () => {
    const b = loadBackend();
    b.run('setup()');
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'overrides', rows: [{ key: 'W:2026-12-27', value: 120000 }, { key: 'M:2027-01', value: 5 }] });
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'overrides', rows: [{ key: 'W:2026-12-27', value: null }] });
    expect(b.call({ token: FAKE_TOKEN, action: 'pull' }).data.overrides).toEqual({ 'M:2027-01': 5 });
  });

  it('reads sheet-converted dates and text numbers back to app shapes', () => {
    const b = loadBackend();
    b.run('setup()');
    const h = b.sheets.txs.grid[0];
    const row: unknown[] = h.map(() => '');
    row[h.indexOf('id')] = 't9';
    row[h.indexOf('date')] = new Date(Date.UTC(2026, 11, 20, 17, 0, 0)); // 2026-12-21 in Bangkok
    row[h.indexOf('kind')] = 'Expense';
    row[h.indexOf('amount')] = '1,123.45';
    b.sheets.txs.grid.push(row);
    const t = b.call({ token: FAKE_TOKEN, action: 'pull' }).data.txs[0];
    expect(t).toEqual({ id: 't9', date: '2026-12-21', kind: 'expense', amount: 112345 });
  });

  it('setup is idempotent', () => {
    const b = loadBackend({ token: null });
    b.run('setup()');
    const token = b.props.TOKEN;
    expect(token).toMatch(/^[0-9a-f]{32,}$/);
    const first = b.call({ token, action: 'pull' }).data;
    b.run('setup()');
    expect(b.props.TOKEN).toBe(token);
    const second = b.call({ token, action: 'pull' }).data;
    expect(second.categories).toHaveLength(first.categories.length);
    expect(second.wallets).toEqual(first.wallets);
    expect(second.wallets).toHaveLength(2);
    expect(second.wallets.map((w: any) => `${w.name}:${w.role}`)).toEqual(expect.arrayContaining(['เงินออม:savings', 'รายได้พิเศษ:extra']));
    const ids = second.categories.map((c: any) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const names = second.categories.map((c: any) => c.name);
    for (const n of ['อาหาร', 'ข้าว', 'เครื่องดื่ม', 'ขนม', 'เดินทาง', 'ช้อปปิ้ง', 'บ้าน/บิล', 'สุขภาพ', 'บันเทิง', 'ค่าธรรมเนียม', 'ปรับปรุงยอด', 'อื่นๆ', 'เงินเดือน', 'รายอาทิตย์', 'รายได้พิเศษ', 'ร้านคืนเงิน']) {
      expect(names).toContain(n);
    }
    const food = second.categories.find((c: any) => c.name === 'อาหาร');
    expect(second.categories.find((c: any) => c.name === 'ข้าว').parentId).toBe(food.id);
    expect(second.categories.filter((c: any) => c.kind === 'income')).toHaveLength(4);
    expect(b.logs.some((l) => l.includes(token))).toBe(true);
  });

  it('setup does not clobber existing user data', () => {
    const b = loadBackend();
    b.run('setup()');
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'wallets', rows: [{ id: 'w-savings', name: 'ออมของฉัน', type: 'bank', role: 'savings', openingBalance: 5 }] });
    b.run('setup()');
    const w = b.call({ token: FAKE_TOKEN, action: 'pull' }).data.wallets.find((x: any) => x.id === 'w-savings');
    expect(w.name).toBe('ออมของฉัน');
  });

  it('upsert returns busy when the lock is not acquired', () => {
    const b = loadBackend();
    b.run('setup()');
    b.state.lockOk = false;
    const before = b.snapshot();
    const released = b.getReleased();
    expect(b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'txs', rows: [tx('t1')] })).toEqual({ ok: false, error: 'busy' });
    expect(b.snapshot()).toBe(before);
    expect(b.getReleased()).toBe(released);
  });
});

describe('final review fixes (backend)', () => {
  const OLD_CAT_HEADER = ['id', 'name', 'parentId', 'emoji', 'color', 'kind', 'archived'];

  it('C1: an object setting (deductionCaps) round-trips through pull as an object', () => {
    const b = loadBackend();
    b.run('setup()');
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'settings', rows: [{ key: 'deductionCaps', value: { rmf: 1000000, ssf: 0 } }] });
    const data = b.call({ token: FAKE_TOKEN, action: 'pull' }).data;
    expect(data.settings.deductionCaps).toEqual({ rmf: 1000000, ssf: 0 });
  });

  it('C1: a broken or non-object deductionCaps cell is omitted, not returned as text', () => {
    for (const bad of ['{not json', '[1,2]', '"x"', '5', 'null']) {
      const b = loadBackend();
      b.run('setup()');
      b.sheets.settings.grid.push(['deductionCaps', bad]);
      const data = b.call({ token: FAKE_TOKEN, action: 'pull' }).data;
      expect(data.settings.deductionCaps).toBeUndefined();
    }
  });

  it('I1: categories keep deductionType through upsert and pull', () => {
    const b = loadBackend();
    b.run('setup()');
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'categories', rows: [{ id: 'c-ins', name: 'ประกัน', kind: 'expense', deductionType: 'lifeIns' }] });
    const c = b.call({ token: FAKE_TOKEN, action: 'pull' }).data.categories.find((x: any) => x.id === 'c-ins');
    expect(c.deductionType).toBe('lifeIns');
  });

  it('I1: a live categories tab with the old 7-column header gets the new column without touching existing cells', () => {
    const b = loadBackend();
    b.run('setup()');
    const g = b.sheets.categories.grid;
    g.length = 0;
    const old1 = ['cat-food', 'อาหาร', '', '🍜', '#f97316', 'expense', ''];
    const old2 = ['cat-x', 'ของเก่า', 'cat-food', '📦', '#64748b', 'expense', 'true'];
    g.push(OLD_CAT_HEADER.slice(), old1.slice(), old2.slice());
    // a pull on the old sheet still works (positional reads)
    const before = b.call({ token: FAKE_TOKEN, action: 'pull' }).data.categories;
    expect(before.map((c: any) => c.id)).toEqual(['cat-food', 'cat-x']);
    // the app saves one category with a deduction type (setup NOT re-run)
    const r = b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'categories', rows: [{ id: 'cat-x', name: 'ของเก่า', parentId: 'cat-food', emoji: '📦', color: '#64748b', kind: 'expense', archived: true, deductionType: 'rmf' }] });
    expect(r).toEqual({ ok: true, count: 1 });
    expect(g[0].slice(0, 8)).toEqual([...OLD_CAT_HEADER, 'deductionType']);
    expect(g[1].slice(0, 7)).toEqual(old1);
    expect(g[1][7] ?? '').toBe('');
    const after = b.call({ token: FAKE_TOKEN, action: 'pull' }).data.categories;
    expect(after.find((c: any) => c.id === 'cat-food')).toEqual({ id: 'cat-food', name: 'อาหาร', emoji: '●', color: '#f97316', kind: 'expense' });
    expect(after.find((c: any) => c.id === 'cat-x').deductionType).toBe('rmf');
  });

  it('I1: setup re-run on the old header only extends the header row', () => {
    const b = loadBackend();
    b.run('setup()');
    const g = b.sheets.categories.grid;
    const rowsBefore = JSON.stringify(g.slice(1));
    g[0] = OLD_CAT_HEADER.slice();
    b.run('setup()');
    expect(g[0]).toEqual([...OLD_CAT_HEADER, 'deductionType']);
    expect(JSON.stringify(g.slice(1))).toBe(rowsBefore);
  });

  it('I1: a header cell already holding something else is never overwritten', () => {
    const b = loadBackend();
    b.run('setup()');
    const g = b.sheets.categories.grid;
    g.length = 0;
    g.push([...OLD_CAT_HEADER, 'my notes'], ['cat-food', 'อาหาร', '', '🍜', '#f97316', 'expense', '', 'keep me']);
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'wallets', rows: [{ id: 'w9', name: 'x', type: 'cash', role: 'normal', openingBalance: 0 }] });
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'categories', rows: [{ id: 'cat-new', name: 'ใหม่', kind: 'expense' }] });
    expect(g[0][7]).toBe('my notes');
  });
});

describe('blank rows in a data tab', () => {
  const H = ['id', 'name', 'type', 'role', 'bank', 'accountHints', 'openingBalance', 'archived'];
  const W = (id: string, name: string) => [id, name, 'cash', 'normal', '', '', 0, ''];
  const N = (id: string, name: string) => [id, name, 'Cash', 'Normal', 'None', '', '0', '']; // เขียนโดยแอพ
  const BLANK = () => H.map(() => '');
  const wallet = (id: string, name: string) => ({ id, name, type: 'cash', role: 'normal', openingBalance: 0 });
  const seed = (b: ReturnType<typeof loadBackend>, rows: unknown[][]) => {
    const g = b.sheets.wallets.grid;
    g.length = 0;
    g.push(H.slice(), ...rows.map((r) => r.slice()));
    return g;
  };
  const trimmed = (g: unknown[][]) => {
    const out = g.map((r) => H.map((_, j) => (r ?? [])[j] ?? ''));
    while (out.length && out[out.length - 1].every((v) => v === '')) out.pop();
    return out;
  };

  it('a blank row in the middle + upsert existing id + new id: no duplicate, no lost row', () => {
    const b = loadBackend();
    b.run('setup()');
    const g = seed(b, [W('a', 'A'), BLANK(), W('b', 'B'), W('c', 'C')]);
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'wallets', rows: [wallet('b', 'B2'), wallet('d', 'D')] });
    expect(trimmed(g)).toEqual([H, W('a', 'A'), BLANK(), N('b', 'B2'), W('c', 'C'), N('d', 'D')]);
    const ids = b.call({ token: FAKE_TOKEN, action: 'pull' }).data.wallets.map((w: any) => w.id);
    expect(ids).toEqual(['a', 'b', 'c', 'd']);
  });

  it('multiple blank rows (middle and end) stay harmless across repeated upserts', () => {
    const b = loadBackend();
    b.run('setup()');
    const g = seed(b, [BLANK(), W('a', 'A'), BLANK(), BLANK(), W('b', 'B'), BLANK(), BLANK()]);
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'wallets', rows: [wallet('a', 'A2')] });
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'wallets', rows: [wallet('c', 'C'), wallet('b', 'B2')] });
    expect(trimmed(g)).toEqual([H, BLANK(), N('a', 'A2'), BLANK(), BLANK(), N('b', 'B2'), N('c', 'C')]);
    expect(b.call({ token: FAKE_TOKEN, action: 'pull' }).data.wallets.map((w: any) => `${w.id}:${w.name}`)).toEqual(['a:A2', 'b:B2', 'c:C']);
  });

  it('a row with no id but other content is kept where it is', () => {
    const b = loadBackend();
    b.run('setup()');
    const note = ['', 'โน้ตของฉัน', '', '', '', '', '', ''];
    const g = seed(b, [W('a', 'A'), note, W('b', 'B')]);
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'wallets', rows: [wallet('a', 'A2'), wallet('c', 'C')] });
    expect(trimmed(g)).toEqual([H, N('a', 'A2'), note, W('b', 'B'), N('c', 'C')]);
  });

  it('pull skips blank rows', () => {
    const b = loadBackend();
    b.run('setup()');
    seed(b, [BLANK(), W('a', 'A'), BLANK(), [], W('b', 'B'), BLANK()]);
    expect(b.call({ token: FAKE_TOKEN, action: 'pull' }).data.wallets.map((w: any) => w.id)).toEqual(['a', 'b']);
  });

  it('an id already duplicated in the sheet: upsert updates the LAST occurrence, earlier rows untouched', () => {
    const b = loadBackend();
    b.run('setup()');
    const g = seed(b, [W('a', 'A-old'), W('b', 'B'), W('a', 'A-last')]);
    // pull returns both rows in sheet order; the app stores them by id, so the last one wins
    expect(b.call({ token: FAKE_TOKEN, action: 'pull' }).data.wallets.map((w: any) => w.name)).toEqual(['A-old', 'B', 'A-last']);
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'wallets', rows: [wallet('a', 'A-new')] });
    expect(trimmed(g)).toEqual([H, W('a', 'A-old'), W('b', 'B'), N('a', 'A-new')]);
  });

  it('stock tab with a blank row keeps text numbers as text and does not duplicate', () => {
    const b = loadBackend();
    b.run('setup()');
    const g = b.sheets.stock_events.grid;
    const hdr = g[0] as string[];
    const row = (id: string, price: string) => hdr.map((f) => (f === 'id' ? id : f === 'price' ? price : ''));
    g.push(row('e1', '10.10'), hdr.map(() => ''), row('e2', '20.20'));
    b.call({ token: FAKE_TOKEN, action: 'upsert', table: 'stock_events', rows: [{ id: 'e1', price: '10.50' }, { id: 'e3', price: 3.3 }] });
    const ids = g.slice(1).map((r) => r[0]);
    expect(ids).toEqual(['e1', '', 'e2', 'e3']);
    expect(g[1][hdr.indexOf('price')]).toBe('10.50');
    expect(g[4][hdr.indexOf('price')]).toBe('3.3');
  });
});
