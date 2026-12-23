import coreUrl from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import simdCoreUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import workerUrl from 'tesseract.js/dist/worker.min.js?url';
import engUrl from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';
import thaUrl from '@tesseract.js-data/tha/4.0.0_best_int/tha.traineddata.gz?url';
import type { PSM, Worker } from 'tesseract.js';
import { parseSlip, type SlipFacts, type SlipLine } from '../core/slip';
import type { DateStr } from '../core/types';
import { downloadAll } from './download';

/* อ่านรูปในเครื่องนี้เท่านั้น: ตัวอ่านและชุดภาษามาจากเว็บของแอพเอง รูปไม่ถูกส่งออกไปไหน */

export type SlipRead = SlipFacts & { lines: SlipLine[] };
export interface Reader { read(file: File, today: DateStr): Promise<SlipRead>; close(): Promise<void> }

const WIDTH = 1300;
const START_LIMIT = 120e3;
/** ขนาดรวมโดยประมาณของตัวอ่าน (ไบต์) ใช้บอกความคืบหน้าเท่านั้น */
const READER_BYTES = 7.86e6;
const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
const absolute = (url: string) => new URL(url, document.baseURI).href;
/** ไฟล์ชุดภาษาต้องอยู่โฟลเดอร์เดียวกันและชื่อ <ภาษา>.traineddata.gz (vite.config.ts จัดให้ตอน build) */
function folderOf(...urls: string[]): string {
  const folders = new Set(urls.map((u) => absolute(u).replace(/\/[^/]*$/, '')));
  if (folders.size > 1) throw new Error('slip reader needs the built app');
  return [...folders][0];
}

export interface OpenOptions { onProgress?: (bytes: number, total: number) => void; signal?: AbortSignal }

/** เปิดตัวอ่าน (ครั้งแรกโหลดราว 8 MB) ใช้เสร็จต้อง close เพื่อคืนหน่วยความจำ */
export async function openReader({ onProgress, signal }: OpenOptions = {}): Promise<Reader> {
  const workerPath = absolute(workerUrl), corePath = absolute(WebAssembly.validate(SIMD) ? simdCoreUrl : coreUrl);
  // ตัวเลขเวลาจำกัดข้างล่างนับเฉพาะการเปิดใช้ ไม่นับเวลาโหลด: เน็ตช้าต้องไม่ทำให้ล้มทั้งที่ยังโหลดอยู่
  const [{ default: Tesseract }] = await Promise.all([import('tesseract.js'),
    downloadAll([workerPath, corePath, absolute(thaUrl), absolute(engUrl)], { signal, onBytes: (n) => onProgress?.(Math.min(n, READER_BYTES), READER_BYTES) })]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // ส่งชุดภาษาเป็นชื่อเท่านั้น: tesseract.js 7.0.0 รับแบบ { code, data } แล้วเอา data ไปใช้เป็นชื่อภาษา ทำให้ค้าง
  const starting = Tesseract.createWorker(['tha', 'eng'], 1, {
    langPath: folderOf(thaUrl, engUrl), workerPath, corePath, workerBlobURL: false, cacheMethod: 'none', errorHandler: () => {},
  });
  const worker = await Promise.race([starting, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), START_LIMIT); })])
    .catch((e) => { void starting.then((w) => w.terminate(), () => {}); throw e; }).finally(() => clearTimeout(timer));
  return {
    close: async () => { await worker.terminate(); },
    async read(file, today) {
      const canvas = await prepare(file);
      const first = await pass(worker, canvas, '6', today);
      if (first.amount && first.date) return first;
      // ไม่เจอยอดหรือวันที่: อ่านซ้ำแบบหาข้อความที่กระจัดกระจาย แล้วเติมเฉพาะช่องที่ขาด
      const more = await pass(worker, canvas, '11', today);
      return { amount: first.amount ?? more.amount, date: first.date ?? more.date, time: first.time ?? more.time, ref: first.ref ?? more.ref, payee: first.payee ?? more.payee, lines: [...first.lines, ...more.lines] };
    },
  };
}

/** ขนาดที่ OCR อ่านดี ขาวดำ และดันลายน้ำจางๆ ให้เป็นขาว */
async function prepare(file: File): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(2, WIDTH / bmp.width), canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * k)); canvas.height = Math.max(1, Math.round(bmp.height * k));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no_canvas');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height), d = image.data;
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2] - 40) * 1.35;
  ctx.putImageData(image, 0, 0);
  return canvas;
}

async function pass(worker: Worker, canvas: HTMLCanvasElement, mode: '6' | '11', today: DateStr): Promise<SlipRead> {
  await worker.setParameters({ tessedit_pageseg_mode: mode as PSM });
  const { data } = await worker.recognize(canvas, {}, { text: false, blocks: true });
  const parts = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.map((l) => ({ text: l.text.trim(), x: l.bbox.x0, y: l.bbox.y0, h: Math.max(0, ...l.words.map((w) => w.bbox.y1 - w.bbox.y0)) }))));
  // ป้ายซ้ายกับยอดขวาที่แยกคนละก้อนแต่อยู่ระดับเดียวกัน รวมเป็นบรรทัดเดียว
  const rows: { y: number; h: number; parts: typeof parts }[] = [];
  for (const p of parts.sort((a, b) => a.y - b.y)) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.y - p.y) < Math.max(last.h, p.h) * 0.6) { last.parts.push(p); last.h = Math.max(last.h, p.h); } else rows.push({ y: p.y, h: p.h, parts: [p] });
  }
  const lines = rows.map((r) => ({ h: r.h, text: r.parts.sort((a, b) => a.x - b.x).map((p) => p.text).join(' ') }));
  return { ...parseSlip(lines, today), lines };
}
