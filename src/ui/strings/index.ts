import { th } from './th';

/** เปลี่ยนภาษาในอนาคตได้ที่เดียว: สลับ object นี้ */
export const strings = th;
type Strings = typeof strings;
type Args<K extends keyof Strings> = Strings[K] extends (...a: infer A) => string ? A : [];

/** t('key') สำหรับข้อความล้วน, t('key', a, b) สำหรับข้อความที่มีค่า */
export function t<K extends keyof Strings>(key: K, ...args: Args<K>): string {
  const v = strings[key] as unknown;
  return typeof v === 'function' ? (v as (...a: unknown[]) => string)(...args) : String(v);
}
