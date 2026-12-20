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
          vals.forEach((row, i) => {
            const target = (grid[r - 1 + i] = grid[r - 1 + i] ?? []);
            row.forEach((v, j) => (target[c - 1 + j] = v));
          });
        },
        setNumberFormat() {},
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
    row[h.indexOf('amount')] = '12345';
    b.sheets.txs.grid.push(row);
    const t = b.call({ token: FAKE_TOKEN, action: 'pull' }).data.txs[0];
    expect(t).toEqual({ id: 't9', date: '2026-12-21', amount: 12345 });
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
