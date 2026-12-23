export interface DownloadOptions {
  /** ไบต์ที่ได้แล้วรวมทุกไฟล์ */
  onBytes?: (bytes: number) => void;
  signal?: AbortSignal;
  /** เลิกเมื่อไม่มีข้อมูลเข้ามาเลยนานเท่านี้ (ช้าแต่ยังมาอยู่ = รอต่อ) */
  stallMs?: number;
}

/** โหลดไฟล์ให้ไปอยู่ในแคชของเบราว์เซอร์ก่อนใช้จริง เพื่อบอกความคืบหน้าและรองรับเน็ตช้า */
export async function downloadAll(urls: string[], { onBytes, signal, stallMs = 45e3 }: DownloadOptions): Promise<void> {
  const stop = new AbortController();
  let bytes = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), stallMs); };
  const cancel = () => stop.abort();
  signal?.addEventListener('abort', cancel);
  if (signal?.aborted) cancel();
  alive();
  try {
    await Promise.all(urls.map(async (url) => {
      const res = await fetch(url, { signal: stop.signal });
      if (!res.ok) throw new Error(`http_${res.status}`);
      const reader = res.body?.getReader();
      if (!reader) { await res.arrayBuffer(); return; }
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        bytes += value.byteLength;
        alive();
        onBytes?.(bytes);
      }
    }));
  } catch (e) {
    stop.abort(); // ไฟล์หนึ่งไม่ได้ ไฟล์อื่นก็ไม่ต้องโหลดต่อ
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
