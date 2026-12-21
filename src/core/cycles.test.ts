import { describe, it, expect } from 'vitest';
import type { AppState, Bill, PendingTransfer, Tx } from './types';
import { monthStatus, monthRows } from './month';
import { dueLeftoverTransfers } from './cycles';
import { pendingForIncome } from './savings';

const at = (d: string) => new Date(`${d}T12:00:00+07:00`);
let n = 0;
const tx = (date: string, amount: number, extra: Partial<Tx> = {}): Tx =>
  ({ id: `t${++n}`, date, kind: 'expense', amount, walletId: 'w1', createdAt: '', ...extra });
const bill = (month: string, name: string, estimate: number, extra: Partial<Bill> = {}): Bill =>
  ({ id: `b${++n}`, month, name, estimate, dueDay: 5, ...extra });
const mk = (o: Partial<AppState> = {}, overrides: Record<string, number> = {}): AppState => ({
  settings: { startDate: '2026-12-21', weeklyCeiling: 210000, expectedSalary: 3000000, savingsWalletId: 'sv', extraWalletId: 'ex' },
  overrides, wallets: [], categories: [], txs: [], friends: [], bills: [], pending: [], ...o,
});
let k = 0;
const newId = () => `p${++k}`; // pendingForIncome

describe('monthStatus / monthRows', () => {
  it('before first month only shows unpaid bills of current month', () => {
    const b = [bill('2026-12', 'ค่าเน็ต', 59900), bill('2027-01', 'อื่น', 100)];
    const s = monthStatus(mk({ bills: b }), at('2026-12-28'));
    expect(s.started).toBe(false);
    expect(s.month).toBe('2026-12');
    expect(s.unpaid.map((x) => x.name)).toEqual(['ค่าเน็ต']);
    expect(s.base).toBe(0);
  });
  it('paid bill uses actual, unpaid uses estimate', () => {
    const paid = tx('2027-01-05', 120000, { kind: 'bill' });
    const bills = [bill('2027-01', 'ค่าไฟ', 100000, { paidTxId: paid.id }), bill('2027-01', 'ค่าเน็ต', 59900)];
    const s = monthStatus(mk({ bills, txs: [paid] }), at('2027-01-10'));
    expect(s).toMatchObject({ started: true, base: 3000000, savings: 450000, carryIn: 0, billsPaid: 120000, billsUnpaidEstimate: 59900 });
    expect(s.unpaid).toHaveLength(1);
  });
  it('a paid bill is not subtracted twice', () => {
    const paid = tx('2027-01-05', 120000, { kind: 'bill' });
    const bills = [bill('2027-01', 'ค่าไฟ', 100000, { paidTxId: paid.id }), bill('2027-01', 'ค่าเน็ต', 59900)];
    const s = monthStatus(mk({ bills, txs: [paid] }), at('2027-01-10'));
    expect(s.remaining).toBe(3000000 - 450000 - (120000 + 59900));
  });
  it('a bill whose paid tx was deleted counts as unpaid (estimate)', () => {
    const paid = tx('2027-01-05', 120000, { kind: 'bill', deleted: true });
    const s = monthStatus(mk({ bills: [bill('2027-01', 'ค่าไฟ', 100000, { paidTxId: paid.id })], txs: [paid] }), at('2027-01-10'));
    expect(s.billsPaid).toBe(0);
    expect(s.billsUnpaidEstimate).toBe(100000);
  });
  it('month overspend carries to next month, repeatedly', () => {
    const bills = [bill('2027-01', 'ใหญ่', 4000000)];
    const rows = monthRows(mk({ bills }), '2027-03');
    expect(rows.map((r) => r.month)).toEqual(['2027-01', '2027-02', '2027-03']);
    expect(rows[0].remaining).toBe(3000000 - 450000 - 4000000); // -1450000
    expect(rows[1].remaining).toBe(3000000 - 450000 - 1450000); // 1100000
    expect(rows[2].remaining).toBe(2550000 - 0);
    const s = monthStatus(mk({ bills }), at('2027-02-10'));
    expect(s.carryIn).toBe(1450000);
  });
  it('override for a cycle replaces expected salary', () => {
    const s = monthStatus(mk({}, { 'M:2027-01': 2000000 }), at('2027-01-10'));
    expect(s.base).toBe(2000000);
    expect(s.savings).toBe(300000);
  });
});

describe('dueLeftoverTransfers', () => {
  it('ended week with leftover yields one pending transfer, idempotent', () => {
    const s = mk();
    const out = dueLeftoverTransfers(s, at('2026-12-28'));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: 'leftover_week:2026-12-20', reason: 'leftover_week', toWalletId: 'sv', amount: 153000, status: 'pending' });
    expect(dueLeftoverTransfers({ ...s, pending: out }, at('2026-12-28'))).toEqual([]);
  });
  it('two devices computing the same leftover produce the same row id', () => {
    const a = dueLeftoverTransfers(mk(), at('2026-12-28'));
    const b = dueLeftoverTransfers(mk(), at('2026-12-29'));
    expect(a[0].id).toBe('lo-leftover_week:2026-12-20');
    expect(b.map((p) => p.id)).toEqual(a.map((p) => p.id));
  });
  it('a future startDate creates no leftovers before it starts', () => {
    const s = mk({ settings: { ...mk().settings, startDate: '2027-01-01' } });
    expect(dueLeftoverTransfers(s, at('2026-12-28'))).toEqual([]);
    expect(dueLeftoverTransfers(s, at('2026-12-31'))).toEqual([]);
    // first week (27 Dec–2 Jan) is prorated from 1 Jan: 2/7 of the ceiling
    const out = dueLeftoverTransfers(s, at('2027-01-03'));
    expect(out.map((p) => [p.key, p.amount])).toEqual([['leftover_week:2026-12-27', 60000 - 9000]]);
  });
  it('a cancelled leftover pending is not recreated', () => {
    const cancelled: PendingTransfer = { id: 'x', key: 'leftover_week:2026-12-20', reason: 'leftover_week', toWalletId: 'sv', amount: 1, status: 'cancelled', createdAt: '' };
    expect(dueLeftoverTransfers(mk({ pending: [cancelled] }), at('2026-12-28'))).toEqual([]);
  });
  it('no pending for the current unfinished week', () => {
    expect(dueLeftoverTransfers(mk(), at('2026-12-26'))).toEqual([]);
  });
  it('ended month with leftover yields leftover_month pending', () => {
    const out = dueLeftoverTransfers(mk(), at('2027-02-01')).filter((p) => p.reason === 'leftover_month');
    expect(out.map((p) => [p.key, p.amount])).toEqual([['leftover_month:2027-01', 2550000]]);
  });
  it('overspent week yields nothing and carries', () => {
    const s = mk({ txs: [tx('2026-12-22', 200000)] });
    expect(dueLeftoverTransfers(s, at('2026-12-28'))).toEqual([]);
  });
});

describe('pendingForIncome', () => {
  const settings = mk().settings;
  it('income creates savings15; extra income also creates extra_rest', () => {
    const t = tx('2027-01-01', 100000, { kind: 'income', incomeKind: 'extra' });
    const out = pendingForIncome(t, settings, newId);
    expect(out.map((p) => [p.key, p.reason, p.toWalletId, p.amount, p.fromWalletId])).toEqual([
      [`savings15:${t.id}`, 'savings15', 'sv', 15000, 'w1'],
      [`extra_rest:${t.id}`, 'extra_rest', 'ex', 85000, 'w1'],
    ]);
  });
  it('salary income only creates savings15', () => {
    const t = tx('2027-01-01', 3000000, { kind: 'income', incomeKind: 'salary' });
    expect(pendingForIncome(t, settings, newId).map((p) => p.reason)).toEqual(['savings15']);
  });
});
