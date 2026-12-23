import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadAll } from './download';

/** ตอบเป็นชิ้นตามที่สั่ง: push = ส่งไบต์, end = จบ */
function server() {
  const parts: Record<string, ReadableStreamDefaultController<Uint8Array>> = {};
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({ start(c) { parts[url] = c; init?.signal?.addEventListener('abort', () => c.error(new Error('aborted'))); } });
    return { ok: url !== 'missing', status: 404, body } as unknown as Response;
  }));
  return { push: (u: string, n: number) => parts[u].enqueue(new Uint8Array(n)), end: (u: string) => parts[u].close() };
}
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('downloadAll', () => {
  it('adds up the bytes of every file', async () => {
    const s = server(), seen: number[] = [];
    const done = downloadAll(['a', 'b'], { onBytes: (n) => seen.push(n) });
    await settle();
    s.push('a', 10); await settle(); s.push('b', 5); await settle(); s.end('a'); s.end('b');
    await done;
    expect(seen).toEqual([10, 15]);
  });
  it('waits as long as bytes keep coming, however slowly, and gives up when they stop', async () => {
    vi.useFakeTimers();
    const s = server();
    let state = 'waiting';
    void downloadAll(['a'], { stallMs: 1000 }).then(() => { state = 'done'; }, () => { state = 'failed'; });
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 10; i++) { await vi.advanceTimersByTimeAsync(900); s.push('a', 1); }
    await vi.advanceTimersByTimeAsync(900);
    expect(state).toBe('waiting');
    await vi.advanceTimersByTimeAsync(200);
    expect(state).toBe('failed');
  });
  it('fails at once for a missing file, and when told to stop', async () => {
    server();
    await expect(downloadAll(['missing'], {})).rejects.toThrow('http_404');
    const stop = new AbortController(), p = downloadAll(['a'], { signal: stop.signal });
    await settle(); stop.abort();
    await expect(p).rejects.toThrow();
  });
});
