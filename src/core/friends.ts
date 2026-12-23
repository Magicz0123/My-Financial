import { cmpText } from './time';
import type { AppState, DateStr, Friend, Satang, Split, Tx } from './types';
import { effectOf } from './effects';

interface Item { date: DateStr; amount: Satang } // amount > 0 เสมอ; ทิศทางดูจาก sign ของคิว

/**
 * ยอดสุทธิสองทางต่อเพื่อน (+ = เขาติดเรา) แบบ FIFO:
 * การเคลื่อนไหวฝั่งตรงข้ามจะหักรายการเก่าสุดก่อน, รายการใหม่ไม่รีเซ็ตวันของรายการเก่า
 * oldestOpen = วันของรายการเก่าสุดที่ยังค้าง (เฉพาะกรณีเขาติดเรา)
 */
export function friendBalances(state: AppState): Record<string, { net: Satang; oldestOpen?: DateStr }> {
  const byId = new Map(state.txs.map((t) => [t.id, t]));
  const ordered = state.txs.filter((t) => !t.deleted)
    .sort((a, b) => cmpText(a.date, b.date) || cmpText(a.createdAt, b.createdAt) || a.id.localeCompare(b.id));
  const queues: Record<string, { sign: 1 | -1; items: Item[] }> = {};
  for (const t of ordered) {
    for (const [fid, delta] of Object.entries(effectOf(t, byId).friend)) {
      if (delta === 0) continue;
      const q = (queues[fid] ??= { sign: 1, items: [] });
      const sign = delta > 0 ? 1 : -1;
      let rest = Math.abs(delta);
      if (q.items.length > 0 && q.sign !== sign) {
        while (rest > 0 && q.items.length > 0) {
          const head = q.items[0];
          const used = Math.min(head.amount, rest);
          head.amount -= used; rest -= used;
          if (head.amount === 0) q.items.shift();
        }
      }
      if (rest > 0) { if (q.items.length === 0) q.sign = sign; q.items.push({ date: t.date, amount: rest }); }
    }
  }
  const out: Record<string, { net: Satang; oldestOpen?: DateStr }> = {};
  for (const [fid, q] of Object.entries(queues)) {
    const net = q.sign * q.items.reduce((s, i) => s + i.amount, 0);
    out[fid] = net > 0 ? { net, oldestOpen: q.items[0].date } : { net };
  }
  return out;
}

/** หารรวมตัวเรา: เพื่อนแต่ละคน floor(total/(n+1)), เศษเป็นของเรา */
export function equalSplit(total: Satang, friendIds: string[]): Split[] {
  const each = Math.floor(total / (friendIds.length + 1));
  return friendIds.map((friendId) => ({ friendId, amount: each }));
}

const splitWith = (t: Tx, fid: string) => t.kind === 'expense' && (t.splits ?? []).some((s) => s.friendId === fid);

/** ตัวเลือกเพื่อน: คนที่หารด้วยบ่อยสุดขึ้นก่อน (นับจำนวนครั้งที่เคยหาร: รายการ expense ที่มี splits ของเพื่อนคนนั้น), เท่ากันคงลำดับเดิม */
export function friendsByUsage(state: AppState): Friend[] {
  const live = state.txs.filter((t) => !t.deleted);
  const count = (f: Friend) => live.filter((t) => splitWith(t, f.id)).length;
  return state.friends.filter((f) => !f.deleted)
    .map((f, i) => ({ f, i, c: count(f) }))
    .sort((a, b) => b.c - a.c || a.i - b.i)
    .map((x) => x.f);
}
