// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const FILES = ['Repo.js', 'Code.js', 'Setup.js', 'Prices.js', 'Gemini.js'];
const T = 'test-token-not-real';

type Grid = unknown[][];
type Resolver = (formula: string) => string | string[][];

function makeSheet(name: string, resolver: () => Resolver, initialRows = 1000) {
  const grid: Grid = [];
  const formulas: Record<string, string> = {};
  const dims = { maxRows: initialRows };
  const counters = { setFormulas: 0 };
  const display = () => {
    const out: Record<string, string> = {};
    for (const [k, f] of Object.entries(formulas)) {
      const [r, c] = k.split(',').map(Number);
      const res = resolver()(f);
      if (typeof res === 'string') out[k] = res;
      else res.forEach((row, i) => row.forEach((v, j) => (out[`${r + i},${c + j}`] = v)));
    }
    return out;
  };
  const sheet = {
    name, grid, formulas, dims, counters,
    getMaxRows: () => dims.maxRows,
    insertRowsAfter(_a: number, n: number) { dims.maxRows += n; },
    getLastRow: () => Math.max(grid.length, ...Object.keys(formulas).map((k) => Number(k.split(',')[0])), 0),
    getDataRange: () => ({ getValues: () => (grid.length ? grid.map((r) => r.slice()) : [['']]) }),
    getRange(r: number, c: number, nr: number, nc: number) {
      const cells = <V,>(f: (rr: number, cc: number) => V): V[][] =>
        Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => f(r + i, c + j)));
      return {
        getValues: () => cells((rr, cc) => (grid[rr - 1] ?? [])[cc - 1] ?? ''),
        getFormulas: () => cells((rr, cc) => formulas[`${rr},${cc}`] ?? ''),
        getDisplayValues: () => { const d = display(); return cells((rr, cc) => d[`${rr},${cc}`] ?? ''); },
        setFormulas(vals: string[][]) {
          counters.setFormulas++;
          if (r - 1 + vals.length > dims.maxRows) throw new Error('Range exceeds grid limits');
          vals.forEach((row, i) => row.forEach((v, j) => { formulas[`${r + i},${c + j}`] = v; }));
        },
        setValues(vals: unknown[][]) {
          if (r - 1 + vals.length > dims.maxRows) throw new Error('Range exceeds grid limits');
          vals.forEach((row, i) => {
            const target = (grid[r - 1 + i] = grid[r - 1 + i] ?? []);
            row.forEach((v, j) => (target[c - 1 + j] = v));
          });
        },
        setFontColors() {},
        setNumberFormat() {},
      };
    },
  };
  return sheet;
}

type Fetch = (url: string, opts: any) => { code: number; body: string } | Error;

function load(opts: { props?: Record<string, string>; resolver?: Resolver; fetch?: Fetch; noStockTabs?: boolean } = {}) {
  const sheets: Record<string, ReturnType<typeof makeSheet>> = {};
  const props: Record<string, string> = { TOKEN: T, ...(opts.props ?? {}) };
  const state = { resolver: opts.resolver ?? (() => ''), fetch: opts.fetch ?? (() => ({ code: 500, body: '' })), lockOk: true, race: false, insertFails: false };
  const sleeps: number[] = [];
  const order: string[] = [];
  const fetchCalls: { url: string; opts: any }[] = [];
  const logs: string[] = [];
  const ss = {
    getSheetByName: (n: string) => sheets[n] ?? null,
    insertSheet: (n: string) => {
      if (state.race) { sheets[n] = makeSheet(n, () => state.resolver); throw new Error('already exists'); }
      if (state.insertFails) throw new Error('boom');
      return (sheets[n] = makeSheet(n, () => state.resolver));
    },
  };
  let uuid = 0;
  const sandbox: Record<string, unknown> = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush: () => void order.push('flush') },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props[k] ?? null, setProperty: (k: string, v: string) => void (props[k] = v) }) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (s: string) => ({ setMimeType() { return this; }, getContent: () => s }) },
    LockService: { getScriptLock: () => ({ tryLock: () => state.lockOk, releaseLock: () => void order.push('release') }) },
    UrlFetchApp: {
      fetch(url: string, o: any) {
        fetchCalls.push({ url, opts: o });
        const r = state.fetch(url, o);
        if (r instanceof Error) throw r;
        return { getResponseCode: () => r.code, getContentText: () => r.body };
      },
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`,
      formatDate: (d: Date, _tz: string, fmt: string) => {
        const t = new Date(d.getTime() + 7 * 3600 * 1000).toISOString();
        return fmt === 'yyyy-MM' ? t.slice(0, 7) : t.slice(0, 10);
      },
      sleep: (ms: number) => void sleeps.push(ms),
      base64Decode: (s: string) => {
        if (!/^[A-Za-z0-9+/=\s]*$/.test(s)) throw new Error('bad base64');
        return base64Decode(s);
      },
      base64Decode0: (s: string) => Array.from(Buffer.from(s, 'base64')).map((b) => (b > 127 ? b - 256 : b)),
      computeDigest: (_a: string, bytes: number[]) =>
        Array.from(createHash('sha256').update(Buffer.from(bytes.map((b) => b & 255))).digest()).map((b) => (b > 127 ? b - 256 : b)),
    },
    Logger: { log: (m: unknown) => void logs.push(String(m)) },
  };
  const ctx = vm.createContext(sandbox);
  for (const f of FILES) vm.runInContext(readFileSync(resolve(process.cwd(), 'apps-script', f), 'utf8'), ctx, { filename: f });
  const run = (code: string) => vm.runInContext(code, ctx);
  const call = (body: unknown) => JSON.parse((ctx as any).doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  return { sheets, props, state, fetchCalls, sleeps, order, logs, run, call };
}

const base64Decode = (s: string) => Array.from(Buffer.from(s, 'base64')).map((b) => (b > 127 ? b - 256 : b));
const b64 = (s: string) => Buffer.from(s).toString('base64');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const img = (s: string) => ({ name: `${s}.jpg`, mime: 'image/jpeg', base64: b64(s) });
const geminiOk = (draft: Record<string, unknown>) => ({
  code: 200,
  body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(draft) }] } }] }),
});
const BUY = { kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', date: '2026-12-19', shares: '0.0153334', price: '186.52',
  commission: '0.01', vat: '0', otherFee: '0', orderRef: 'ORD1' };
const withAi = (extra: Record<string, unknown> = {}) => load({ props: { GEMINI_API_KEY: 'fake-key', ...extra }, fetch: () => geminiOk(BUY) });
const events = (b: ReturnType<typeof load>) => b.sheets.stock_events.grid.slice(1).filter((r) => r && r.some((v) => v !== ''));

describe('prices action', () => {
  const resolver: Resolver = (f) => {
    // Real Google: the "price" attribute is invalid for CURRENCY: pairs (#N/A); the bare form gives the rate.
    if (f === '=GOOGLEFINANCE("CURRENCY:USDTHB")') return '34.5123';
    if (f === '=GOOGLEFINANCE("CURRENCY:USDTHB","price")') return '#N/A';
    if (f.includes('NASDAQ:AAPL')) return '189.5';
    if (f.includes('NASDAQ:BAD')) return '#N/A';
    if (f.includes('CURRENCY:USDTHB') && f.includes('DATE(2026,12,21)')) return [['Date', 'Close'], ['12/17/2026', '34.40'], ['12/18/2026', '34.4567']];
    if (f.includes('CURRENCY:USDTHB') && f.includes('DATE(2026,12,20)')) return '#N/A';
    return '';
  };

  it('returns null for #N/A instead of failing, strings for good values', () => {
    const b = load({ resolver });
    const r = b.call({ token: T, action: 'prices', symbols: ['NASDAQ:AAPL', 'NASDAQ:BAD'], dates: ['2026-12-21', '2026-12-20'] });
    expect(r.ok).toBe(true);
    expect(r.prices['NASDAQ:AAPL'].price).toBe('189.5');
    expect(typeof r.prices['NASDAQ:AAPL'].at).toBe('string');
    expect(r.prices['NASDAQ:BAD'].price).toBeNull();
    expect(r.usdThb.now).toBe('34.5123');
    expect(r.daily['2026-12-21']).toBe('34.4567'); // last row of the window
    expect(r.daily['2026-12-20']).toBeNull();
  });

  it('only formulas live in the prices tab', () => {
    const b = load({ resolver });
    b.call({ token: T, action: 'prices', symbols: ['NASDAQ:AAPL'], dates: ['2026-12-21'] });
    expect(b.sheets.prices.grid.flat().filter((v) => v !== '' && v !== undefined)).toEqual([]);
    expect(Object.values(b.sheets.prices.formulas).every((f) => f.startsWith('=GOOGLEFINANCE('))).toBe(true);
  });

  it('cache: does not rewrite formulas already present', () => {
    const b = load({ resolver });
    const req = { token: T, action: 'prices', symbols: ['NASDAQ:AAPL'], dates: ['2026-12-21'] };
    b.call(req);
    const n = b.sheets.prices.counters.setFormulas;
    const snap = JSON.stringify(b.sheets.prices.formulas);
    expect(b.call(req).prices['NASDAQ:AAPL'].price).toBe('189.5');
    expect(b.sheets.prices.counters.setFormulas).toBe(n);
    b.call({ ...req, symbols: ['NASDAQ:AAPL', 'NASDAQ:BAD'] });
    const f = b.sheets.prices.formulas;
    expect(JSON.stringify(f)).not.toBe(snap);
    for (const [k, v] of Object.entries(JSON.parse(snap))) expect(f[k]).toBe(v);
  });

  it('caps and validates input', () => {
    const b = load({ resolver });
    const syms = Array.from({ length: 51 }, (_, i) => `S${i}`);
    const dates = Array.from({ length: 201 }, (_, i) => `2026-01-${String((i % 28) + 1).padStart(2, '0')}`);
    expect(b.call({ token: T, action: 'prices', symbols: syms, dates: [] })).toEqual({ ok: false, error: 'bad_request' });
    expect(b.call({ token: T, action: 'prices', symbols: [], dates })).toEqual({ ok: false, error: 'bad_request' });
    expect(b.call({ token: T, action: 'prices', symbols: ['A")+X("'], dates: [] })).toEqual({ ok: false, error: 'bad_request' });
    expect(b.call({ token: T, action: 'prices', symbols: [], dates: ['not-a-date'] })).toEqual({ ok: false, error: 'bad_request' });
  });
});

describe('USDTHB current-rate formula (live fix)', () => {
  const OLD = '=GOOGLEFINANCE("CURRENCY:USDTHB","price")';
  const NEW = '=GOOGLEFINANCE("CURRENCY:USDTHB")';
  const resolver: Resolver = (f) => (f === NEW ? '34.1' : f === OLD ? '#N/A' : f.includes('AAPL') ? '189.5' : '');

  it('writes the current rate without the "price" attribute; stocks keep "price"', () => {
    const b = load({ resolver });
    b.call({ token: T, action: 'prices', symbols: ['NASDAQ:AAPL'], dates: [] });
    expect(b.sheets.prices.formulas['1,1']).toBe(NEW);
    expect(b.sheets.prices.formulas['2,1']).toBe('=GOOGLEFINANCE("NASDAQ:AAPL","price")');
  });

  it('readPrices_ returns usdThb.now from the new cell', () => {
    const b = load({ resolver });
    const r = b.call({ token: T, action: 'prices', symbols: [], dates: [] });
    expect(r.usdThb.now).toBe('34.1');
  });

  it('heals the old A1 form in place on an existing sheet (no duplicate row), then never rewrites again', () => {
    const b = load({ resolver });
    b.call({ token: T, action: 'prices', symbols: ['NASDAQ:AAPL'], dates: [] });
    b.sheets.prices.formulas['1,1'] = OLD; // what a sheet made by the previous version holds
    const r = b.call({ token: T, action: 'prices', symbols: ['NASDAQ:AAPL'], dates: [] });
    expect(b.sheets.prices.formulas['1,1']).toBe(NEW);
    expect(Object.values(b.sheets.prices.formulas).filter((f) => f.includes('CURRENCY:USDTHB'))).toEqual([NEW]);
    expect(b.sheets.prices.formulas['2,1']).toBe('=GOOGLEFINANCE("NASDAQ:AAPL","price")');
    expect(r.usdThb.now).toBe('34.1');
    const n = b.sheets.prices.counters.setFormulas;
    b.call({ token: T, action: 'prices', symbols: ['NASDAQ:AAPL'], dates: [] });
    expect(b.sheets.prices.counters.setFormulas).toBe(n);
  });

  it('healing needs the lock: busy when the lock is held', () => {
    const b = load({ resolver });
    b.call({ token: T, action: 'prices', symbols: [], dates: [] });
    b.sheets.prices.formulas['1,1'] = OLD;
    b.state.lockOk = false;
    expect(b.call({ token: T, action: 'prices', symbols: [], dates: [] })).toEqual({ ok: false, error: 'busy' });
    expect(b.sheets.prices.formulas['1,1']).toBe(OLD);
  });
});

describe('readSlips action', () => {
  it('stores AI output only in stock_inbox, never in stock_events', () => {
    const b = withAi();
    b.run('setup()');
    const r = b.call({ token: T, action: 'readSlips', images: [img('a')] });
    expect(r.ok).toBe(true);
    expect(r.items).toHaveLength(1);
    expect(r.items[0].status).toBe('review');
    expect(r.items[0].imageHash).toBe(sha('a'));
    expect(r.items[0].draft).toMatchObject({ kind: 'buy', shares: '0.0153334', price: '186.52', symbol: 'NASDAQ:AAPL', orderRef: 'ORD1' });
    expect(events(b)).toEqual([]);
    const pulled = b.call({ token: T, action: 'pull' }).data;
    expect(pulled.stock_events).toEqual([]);
    expect(pulled.stock_inbox).toHaveLength(1);
    expect(pulled.stock_inbox[0].draft.shares).toBe('0.0153334');
    expect(pulled.stock_inbox[0].warnings).toEqual([]);
  });

  it('same image twice returns the existing inbox item without a new row or Gemini call', () => {
    const b = withAi();
    b.run('setup()');
    const first = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    const second = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    expect(second.id).toBe(first.id);
    expect(b.fetchCalls).toHaveLength(1);
    expect(b.call({ token: T, action: 'pull' }).data.stock_inbox).toHaveLength(1);
    const both = b.call({ token: T, action: 'readSlips', images: [img('b'), img('b')] });
    expect(both.items[0].id).toBe(both.items[1].id);
    expect(b.fetchCalls).toHaveLength(2);
  });

  it('a discarded item does not block re-reading the same image', () => {
    const b = withAi();
    b.run('setup()');
    const first = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    b.call({ token: T, action: 'upsert', table: 'stock_inbox', rows: [{ ...first, status: 'discarded' }] });
    const again = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    expect(again.id).not.toBe(first.id);
  });

  it('gemini errors yield a review item with ai_failed and an empty draft', () => {
    for (const f of [() => ({ code: 500, body: 'boom' }), () => new Error('network'), () => ({ code: 200, body: 'not json' }), () => geminiOk('x' as any)]) {
      const b = load({ props: { GEMINI_API_KEY: 'fake-key' }, fetch: f as Fetch });
      b.run('setup()');
      const r = b.call({ token: T, action: 'readSlips', images: [img('a')] });
      expect(r.ok).toBe(true);
      expect(r.items[0]).toMatchObject({ status: 'review', draft: {}, imageHash: sha('a') });
      expect(r.items[0].warnings[0]).toBe('ai_failed');
      expect(r.items[0].warnings[1]).toMatch(/^ai_reason:/);
    }
  });

  it('unreadable fee stays null (absent) with fee_unread; promo zeros give no warning', () => {
    const b = load({ props: { GEMINI_API_KEY: 'k' }, fetch: () => geminiOk({ ...BUY, commission: null }) });
    b.run('setup()');
    const it1 = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    expect(it1.warnings).toContain('fee_unread');
    expect(it1.draft.commission).toBeUndefined();
    const p = load({ props: { GEMINI_API_KEY: 'k' }, fetch: () => geminiOk({ ...BUY, commission: '0', vat: '0', otherFee: '0' }) });
    p.run('setup()');
    const it2 = p.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    expect(it2.warnings).toEqual([]);
    expect(it2.draft.commission).toBe('0');
    expect(it2.draft.promoFree).toBe(true);
  });

  it('missing key -> ai_not_configured and no rows', () => {
    const b = load();
    b.run('setup()');
    expect(b.call({ token: T, action: 'readSlips', images: [img('a')] })).toEqual({ ok: false, error: 'ai_not_configured' });
    expect(b.call({ token: T, action: 'pull' }).data.stock_inbox).toEqual([]);
    expect(b.fetchCalls).toHaveLength(0);
  });

  it('validates image count and mime', () => {
    const b = withAi();
    b.run('setup()');
    const eleven = Array.from({ length: 5 }, (_, i) => img(`i${i}`));
    expect(b.call({ token: T, action: 'readSlips', images: eleven })).toEqual({ ok: false, error: 'bad_request' });
    expect(b.call({ token: T, action: 'readSlips', images: [] })).toEqual({ ok: false, error: 'bad_request' });
    expect(b.call({ token: T, action: 'readSlips', images: [{ name: 'x', mime: 'text/html', base64: b64('x') }] })).toEqual({ ok: false, error: 'bad_request' });
    expect(b.call({ token: T, action: 'readSlips', images: [{ name: 'x', mime: 'image/svg+xml', base64: b64('x') }] })).toEqual({ ok: false, error: 'bad_request' });
    expect(b.call({ token: T, action: 'readSlips', images: [{ name: 'x', mime: 'image/png', base64: '***not base64***' }] })).toEqual({ ok: false, error: 'bad_request' });
    expect(b.call({ token: T, action: 'readSlips', images: [{ name: 'x', mime: 'image/png', base64: 'A'.repeat(6 * 1024 * 1024 + 4) }] })).toEqual({ ok: false, error: 'bad_request' });
    expect(b.fetchCalls).toHaveLength(0);
    expect(b.call({ token: T, action: 'readSlips', images: Array.from({ length: 4 }, (_, i) => img(`j${i}`)) }).items).toHaveLength(4);
  });

  it('calls Gemini with default and overridden model, key in header, JSON schema output', () => {
    const b = withAi();
    b.run('setup()');
    b.call({ token: T, action: 'readSlips', images: [img('a')] });
    const c = b.fetchCalls[0];
    expect(c.url).toContain('/models/gemini-3.5-flash-lite:generateContent');
    expect(c.url).not.toContain('fake-key');
    expect(c.opts.headers['x-goog-api-key']).toBe('fake-key');
    expect(c.opts.muteHttpExceptions).toBe(true);
    const body = JSON.parse(c.opts.payload);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema).toBeTruthy();
    expect(JSON.stringify(body)).toContain('never 0');
    const m = withAi({ GEMINI_MODEL: 'gemini-x' });
    m.run('setup()');
    m.call({ token: T, action: 'readSlips', images: [img('a')] });
    expect(m.fetchCalls[0].url).toContain('/models/gemini-x:');
  });
});

describe('stock tables', () => {
  it('setup creates the tabs and is idempotent on a sheet with existing data', () => {
    const b = load();
    b.run('setup()');
    const row = { id: 'e1', date: '2026-12-19', kind: 'buy', shares: '0.0153334', price: '186.50', createdAt: '2026-12-21T00:00:00Z' };
    expect(b.call({ token: T, action: 'upsert', table: 'stock_events', rows: [row] })).toEqual({ ok: true, count: 1 });
    b.run('setup()');
    const ev = b.call({ token: T, action: 'pull' }).data.stock_events;
    expect(ev).toEqual([row]); // text kept exactly, trailing zero included
    expect(typeof b.sheets.stock_events.grid[1][b.sheets.stock_events.grid[0].indexOf('price')]).toBe('string');
  });

  it('pull and upsert create a missing stock tab on a phase-1 sheet', () => {
    const b = load();
    b.run('setup()');
    delete b.sheets.stock_events;
    delete b.sheets.stock_inbox;
    const data = b.call({ token: T, action: 'pull' }).data;
    expect(data.stock_events).toEqual([]);
    expect(data.stock_inbox).toEqual([]);
    expect(data.txs).toEqual([]);
    delete b.sheets.stock_events;
    expect(b.call({ token: T, action: 'upsert', table: 'stock_events', rows: [{ id: 'e1', amount: '12.30' }] })).toEqual({ ok: true, count: 1 });
    expect(b.call({ token: T, action: 'pull' }).data.stock_events[0].amount).toBe('12.30');
  });
});

describe('fix round 1', () => {
  it('writes each inbox row right after its own Gemini call (a later failure keeps finished slips)', () => {
    let n = 0;
    let b: ReturnType<typeof load>;
    const seen: number[] = [];
    b = load({
      props: { GEMINI_API_KEY: 'k' },
      fetch: () => {
        seen.push(b.sheets.stock_inbox.grid.slice(1).filter((r) => r && r[0]).length);
        if (++n === 2) return new Error('timeout');
        return geminiOk(BUY);
      },
    });
    b.run('setup()');
    const r = b.call({ token: T, action: 'readSlips', images: [img('a'), img('b')] });
    expect(seen).toEqual([0, 1]); // first row already stored when the second call starts
    expect(r.items.map((i: any) => i.warnings)).toEqual([[], ['ai_failed', 'ai_reason:exception: timeout']]);
    expect(b.call({ token: T, action: 'pull' }).data.stock_inbox).toHaveLength(2);
  });

  it('sticky ai_failed: re-upload re-runs Gemini and updates the same row; good items never re-run', () => {
    let ok = false;
    const b = load({ props: { GEMINI_API_KEY: 'k' }, fetch: () => (ok ? geminiOk(BUY) : { code: 500, body: '' }) });
    b.run('setup()');
    const first = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    expect(first.warnings).toEqual(['ai_failed', 'ai_reason:http_500']);
    ok = true;
    const second = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    expect(second.id).toBe(first.id);
    expect(second.draft.kind).toBe('buy');
    expect(second.warnings).toEqual([]);
    expect(b.call({ token: T, action: 'pull' }).data.stock_inbox).toHaveLength(1);
    const calls = b.fetchCalls.length;
    b.call({ token: T, action: 'readSlips', images: [img('a')] });
    expect(b.fetchCalls.length).toBe(calls);
  });

  it('retries once on 429/5xx and logs only the code', () => {
    let n = 0;
    const b = load({ props: { GEMINI_API_KEY: 'secret-key' }, fetch: () => (++n === 1 ? { code: 429, body: 'x' } : geminiOk(BUY)) });
    b.run('setup()');
    const it1 = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    expect(it1.warnings).toEqual([]);
    expect(b.fetchCalls).toHaveLength(2);
    const c = load({ props: { GEMINI_API_KEY: 'k' }, fetch: () => ({ code: 400, body: 'x' }) });
    c.run('setup()');
    c.call({ token: T, action: 'readSlips', images: [img('a')] });
    expect(c.fetchCalls).toHaveLength(1); // 400 is not retried
  });

  it('prices polls while cells show Loading', () => {
    let polls = 0;
    const resolver: Resolver = (f) => {
      if (f.includes('NASDAQ:AAPL')) return ++polls <= 2 ? 'Loading...' : '189.5';
      return '34.5';
    };
    const b = load({ resolver });
    const r = b.call({ token: T, action: 'prices', symbols: ['NASDAQ:AAPL'], dates: [] });
    expect(r.prices['NASDAQ:AAPL'].price).toBe('189.5');
    expect(b.sleeps.length).toBeGreaterThanOrEqual(1);
    expect(b.sleeps.every((ms) => ms === 1500)).toBe(true);
    const never = load({ resolver: () => 'Loading...' });
    const r2 = never.call({ token: T, action: 'prices', symbols: ['X'], dates: [] });
    expect(r2.prices.X.price).toBeNull();
    expect(never.sleeps).toHaveLength(5);
  });

  it('prices: a held lock does not block reading cached prices, but blocks writing new ones', () => {
    const b = load({ resolver: () => '10.5' });
    const req = { token: T, action: 'prices', symbols: ['X'], dates: [] };
    b.call(req);
    b.state.lockOk = false;
    expect(b.call(req).prices.X.price).toBe('10.5');
    expect(b.call({ ...req, symbols: ['X', 'Y'] })).toEqual({ ok: false, error: 'busy' });
  });

  it('insertSheet race: uses the tab that now exists, else rethrows', () => {
    const b = load();
    b.run('setup()');
    delete b.sheets.stock_events;
    b.state.race = true;
    expect(b.call({ token: T, action: 'pull' }).data.stock_events).toEqual([]);
    const c = load();
    c.run('setup()');
    delete c.sheets.stock_events;
    c.state.insertFails = true;
    expect(c.call({ token: T, action: 'pull' })).toEqual({ ok: false, error: 'server_error' });
  });

  it('drops bad symbol/orderRef/date strings with warnings', () => {
    const long = 'A'.repeat(33);
    const b = load({ props: { GEMINI_API_KEY: 'k' }, fetch: () => geminiOk({ ...BUY, symbol: 'AAPL; DROP', orderRef: 'x'.repeat(65), date: '2026-02-30' }) });
    b.run('setup()');
    const i1 = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    expect(i1.draft.symbol).toBeUndefined();
    expect(i1.draft.orderRef).toBeUndefined();
    expect(i1.draft.date).toBeUndefined();
    expect(i1.warnings).toEqual(expect.arrayContaining(['bad_symbol', 'bad_ref', 'bad_date']));
    const c = load({ props: { GEMINI_API_KEY: 'k' }, fetch: () => geminiOk({ ...BUY, symbol: long, orderRef: 'a\nb' }) });
    c.run('setup()');
    const i2 = c.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    expect(i2.warnings).toEqual(expect.arrayContaining(['bad_symbol', 'bad_ref']));
  });

  it('comma-decimal display text becomes null', () => {
    const b = load({ resolver: (f) => (f.includes('AAPL') ? '189,5' : '1,234.5') });
    const r = b.call({ token: T, action: 'prices', symbols: ['NASDAQ:AAPL'], dates: [] });
    expect(r.prices['NASDAQ:AAPL'].price).toBeNull();
    expect(r.usdThb.now).toBe('1234.5');
  });

  it('prices flushes inside the lock, before release', () => {
    const b = load({ resolver: () => '1.5' });
    b.call({ token: T, action: 'prices', symbols: ['X'], dates: [] });
    expect(b.order.slice(0, 2)).toEqual(['flush', 'release']);
  });

  it('prices dedupes symbols and dates before writing', () => {
    const b = load({ resolver: () => '1.5' });
    const r = b.call({ token: T, action: 'prices', symbols: ['X', 'X', 'Y'], dates: ['2026-12-21', '2026-12-21'] });
    expect(r.ok).toBe(true);
    const f = Object.values(b.sheets.prices.formulas);
    expect(f).toHaveLength(4); // USDTHB, X, Y, one date block
    expect(new Set(f).size).toBe(4);
  });

  it('readSlips stops at the time budget and returns partial', () => {
    const b = withAi();
    b.run('setup()');
    let t = 0;
    b.run('nowMs_ = function () { return globalThis.__t; }; globalThis.__t = 0;');
    b.fetchCalls.length = 0;
    const origFetch = b.state.fetch;
    b.state.fetch = (u, o) => { b.run('globalThis.__t += 200000'); return origFetch(u, o); };
    void t;
    const r = b.call({ token: T, action: 'readSlips', images: [img('a'), img('b'), img('c')] });
    expect(r.ok).toBe(true);
    expect(r.partial).toBe(true);
    expect(r.items).toHaveLength(2); // 200s ok, 400s > 300s stop before the third
    expect(b.call({ token: T, action: 'pull' }).data.stock_inbox).toHaveLength(2);
  });
});

describe('final review fixes (Gemini)', () => {
  const read = (draft: Record<string, unknown>) => {
    const b = load({ props: { GEMINI_API_KEY: 'k' }, fetch: () => geminiOk(draft) });
    b.run('setup()');
    return b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
  };

  it('I3: the prompt defines amount as the trade value BEFORE fees, null when only a fee-inclusive total is shown', () => {
    const b = withAi();
    b.run('setup()');
    b.call({ token: T, action: 'readSlips', images: [img('a')] });
    const text = JSON.parse(b.fetchCalls[0].opts.payload).contents[0].parts[0].text as string;
    expect(text).toMatch(/amount is the trade value BEFORE fees/);
    expect(text).toMatch(/only a total that already includes fees.*amount null/);
  });

  it('I5: thousands separators follow the client parseDec rule', () => {
    const it1 = read({ ...BUY, price: '1,500.00', amount: '12,345,678.5', commission: '1 234.5', vat: '-1,000' });
    expect(it1.draft).toMatchObject({ price: '1500.00', amount: '12345678.5', commission: '1234.5', vat: '-1000' });
    expect(it1.warnings.filter((w: string) => w.startsWith('bad_number'))).toEqual([]);
    for (const bad of ['1,5', '1,50.0', '12,34', '1.500,00', ',500', '1,,500']) {
      const it2 = read({ ...BUY, price: bad });
      expect(it2.draft.price).toBeUndefined();
      expect(it2.warnings).toContain('bad_number:price');
    }
  });

  it('I6: symbols are trimmed and uppercased', () => {
    expect(read({ ...BUY, symbol: ' nasdaq:aapl ' }).draft.symbol).toBe('NASDAQ:AAPL');
    expect(read({ ...BUY, symbol: 'ptt' }).draft.symbol).toBe('PTT');
  });
});

describe('live fix: observable Gemini failures', () => {
  const KEY = 'secret-key-123';
  const readOne = (fetch: Fetch) => {
    const b = load({ props: { GEMINI_API_KEY: KEY }, fetch });
    b.run('setup()');
    const it1 = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    return { b, it1, reason: (it1.warnings as string[]).find((w) => w.startsWith('ai_reason:'))?.slice(10) };
  };
  const ok200 = (body: unknown) => () => ({ code: 200, body: JSON.stringify(body) });

  it('http error: reason = http_<code>: <message from the JSON body>, key stripped, logged the same', () => {
    const msg = `API key not valid. Please pass a valid API key. url?key=${KEY}&alt=json ${KEY}`;
    const { b, it1, reason } = readOne(() => ({ code: 400, body: JSON.stringify({ error: { code: 400, message: msg, status: 'INVALID_ARGUMENT' } }) }));
    expect(it1.warnings[0]).toBe('ai_failed');
    expect(reason).toMatch(/^http_400: API key not valid\./);
    expect(JSON.stringify(it1)).not.toContain(KEY);
    expect(b.logs.join('\n')).toContain(reason);
    expect(b.logs.join('\n')).not.toContain(KEY);
  });

  it('http error message is cut to 160 chars; non-JSON body uses the raw text', () => {
    const { reason } = readOne(() => ({ code: 403, body: JSON.stringify({ error: { message: 'x'.repeat(300) } }) }));
    expect(reason).toBe('http_403: ' + 'x'.repeat(160));
    expect(readOne(() => ({ code: 404, body: 'Not Found' })).reason).toBe('http_404: Not Found');
  });

  it('exception: reason = exception: <message>, key stripped', () => {
    const { it1, reason } = readOne(() => new Error(`Address unavailable: https://x/y?key=${KEY}`));
    expect(reason).toMatch(/^exception: Address unavailable/);
    expect(JSON.stringify(it1)).not.toContain(KEY);
  });

  it('200: skips thought parts and strips ``` fences', () => {
    const { it1 } = readOne(ok200({ candidates: [{ finishReason: 'STOP', content: { parts: [
      { text: 'thinking about it', thought: true },
      { text: '```json\n' + JSON.stringify(BUY) + '\n```' },
    ] } }] }));
    expect(it1.warnings).toEqual([]);
    expect(it1.draft).toMatchObject({ kind: 'buy', shares: '0.0153334' });
    const { it1: it2 } = readOne(ok200({ candidates: [{ content: { parts: [{ text: '```\n' + JSON.stringify(BUY) + '```' }] } }] }));
    expect(it2.draft.kind).toBe('buy');
  });

  it('200: SAFETY / RECITATION / OTHER -> blocked:<finishReason>', () => {
    for (const fr of ['SAFETY', 'RECITATION', 'OTHER']) {
      expect(readOne(ok200({ candidates: [{ finishReason: fr, content: { parts: [{ text: '{}' }] } }] })).reason).toBe('blocked:' + fr);
    }
  });

  it('200: no usable text -> no_text; unparsable text -> bad_json: <first 80 chars>', () => {
    expect(readOne(ok200({ candidates: [{ content: { parts: [{ text: 'hmm', thought: true }] } }] })).reason).toBe('no_text');
    expect(readOne(ok200({ candidates: [] })).reason).toBe('no_text');
    expect(readOne(ok200({ candidates: [{ content: { parts: [{ text: 'y'.repeat(200) }] } }] })).reason).toBe('bad_json: ' + 'y'.repeat(80));
    expect(readOne(() => ({ code: 200, body: 'not json' })).reason).toBe('bad_json: not json');
  });

  it('a retry that fails again refreshes the reason on the same row', () => {
    let code = 500;
    const b = load({ props: { GEMINI_API_KEY: 'k' }, fetch: () => ({ code, body: JSON.stringify({ error: { message: 'm' + code } }) }) });
    b.run('setup()');
    const first = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    expect(first.warnings).toEqual(['ai_failed', 'ai_reason:http_500: m500']);
    code = 403;
    const second = b.call({ token: T, action: 'readSlips', images: [img('a')] }).items[0];
    expect(second.id).toBe(first.id);
    expect(second.warnings).toEqual(['ai_failed', 'ai_reason:http_403: m403']);
    expect(b.call({ token: T, action: 'pull' }).data.stock_inbox).toHaveLength(1);
  });
});
