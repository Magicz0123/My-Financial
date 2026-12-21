import type { Satang } from '../core/types';
import type { Dec, Q } from './types';

const gcd = (a: bigint, b: bigint): bigint => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) { [a, b] = [b, a % b]; } return a; };
const make = (n: bigint, d: bigint): Q => {
  if (d === 0n) throw new Error('division by zero');
  if (d < 0n) { n = -n; d = -d; }
  if (n === 0n) return { n: 0n, d: 1n };
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
};

export function parseDec(text: string): Dec | null {
  const t = text.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\u2212/g, '-').trim();
  const m = /^(-?)(\d+|\d{1,3}(?:[,\s\u00A0]\d{3})+)?(?:\.(\d*))?$/.exec(t);
  if (!m) return null;
  const [, sign, intRaw, frac] = m;
  if (intRaw === undefined && !frac) return null; // '', '-', '.'
  const int = (intRaw ?? '0').replace(/[,\s\u00A0]/g, '');
  return sign + int + (frac ? '.' + frac : '');
}

export function q(x: Dec | number | bigint): Q {
  if (typeof x === 'bigint') return make(x, 1n);
  if (typeof x === 'number') {
    if (!Number.isSafeInteger(x)) throw new Error('q(number) accepts safe integers only');
    return make(BigInt(x), 1n);
  }
  const s = parseDec(x);
  if (s === null) throw new Error('invalid decimal: ' + x);
  const neg = s[0] === '-';
  const [i, f = ''] = (neg ? s.slice(1) : s).split('.');
  const n = BigInt(i + f);
  return make(neg ? -n : n, 10n ** BigInt(f.length));
}

export const add = (a: Q, b: Q): Q => make(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Q, b: Q): Q => make(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Q, b: Q): Q => make(a.n * b.n, a.d * b.d);
export const div = (a: Q, b: Q): Q => make(a.n * b.d, a.d * b.n);
export const cmp = (a: Q, b: Q): -1 | 0 | 1 => { const l = a.n * b.d, r = b.n * a.d; return l < r ? -1 : l > r ? 1 : 0; };
export const isZero = (a: Q): boolean => a.n === 0n;

/** round(a * 10^places) half-up away from zero, as bigint */
function scaledRound(a: Q, places: number): bigint {
  const neg = a.n < 0n;
  const abs = neg ? -a.n : a.n;
  const r = (abs * 10n ** BigInt(places) * 2n + a.d) / (2n * a.d);
  return neg ? -r : r;
}

/** Display only: half-up away from zero. */
export function fmtQ(a: Q, places: number): string {
  const r = scaledRound(a, places);
  const neg = r < 0n;
  const s = (neg ? -r : r).toString().padStart(places + 1, '0');
  const body = places > 0 ? s.slice(0, -places) + '.' + s.slice(-places) : s;
  return (neg ? '-' : '') + body;
}

/** Exact decimal string, or null if the denominator has prime factors other than 2 and 5. */
export function qToDecExact(a: Q): Dec | null {
  let d = a.d, e2 = 0, e5 = 0;
  while (d % 2n === 0n) { d /= 2n; e2++; }
  while (d % 5n === 0n) { d /= 5n; e5++; }
  if (d !== 1n) return null;
  const k = Math.max(e2, e5);
  const neg = a.n < 0n;
  const abs = neg ? -a.n : a.n;
  const scaled = abs * 10n ** BigInt(k) / a.d;
  const s = scaled.toString().padStart(k + 1, '0');
  let out = k > 0 ? s.slice(0, -k) + '.' + s.slice(-k) : s;
  if (k > 0) out = out.replace(/0+$/, '').replace(/\.$/, '');
  return (neg && scaled !== 0n ? '-' : '') + out;
}

/** a is in baht; returns integer satang, half-up away from zero. Only for handing amounts to the main budget app. */
export function toSatangForBudget(a: Q): Satang {
  return Number(scaledRound(a, 2));
}
