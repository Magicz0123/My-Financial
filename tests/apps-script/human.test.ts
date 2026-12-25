// @vitest-environment node
// ชีตที่คนอ่าน (บาท, Bank, Food/Meals) <-> รูปแบบของแอพ (สตางค์, bank, หมวดหลัก/ย่อย)
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

function backend(data: Record<string, unknown[][]> = {}) {
  const colors: Record<string, string> = {};
  const make = (name: string, grid: unknown[][]) => ({
    grid, getName: () => name, getMaxRows: () => 3000,
    getDataRange: () => { const w = Math.max(1, ...grid.map((r) => r.length)); return { getValues: () => (grid.length ? grid.map((r) => Array.from({ length: w }, (_, j) => r[j] ?? '')) : [['']]) }; },
    getRange: (r: number, c: number, nr: number, nc: number) => ({
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => grid[r - 1 + i]?.[c - 1 + j] ?? '')),
      setValues: (v: unknown[][]) => v.forEach((row, i) => { const t = (grid[r - 1 + i] ??= []); row.forEach((x, j) => (t[c - 1 + j] = x)); }),
      setNumberFormat() {}, setFontColors: (v: string[][]) => v.forEach((row, i) => (colors[`${name}!${r + i}`] = row[0])),
    }),
  });
  const sheets: Record<string, ReturnType<typeof make>> = {};
  let uuid = 0;
  const ctx = vm.createContext({
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) }, SpreadsheetApp: { flush() {} },
    Utilities: { getUuid: () => `${String(++uuid).padStart(8, '0')}-0000-4000-8000-000000000000`, formatDate: (d: Date) => d.toISOString().slice(0, 10) },
  });
  vm.runInContext(readFileSync(resolve(process.cwd(), 'apps-script/Repo.js'), 'utf8') + '\nvar LOCK_WAIT_MS = 1;', ctx);
  const fields = vm.runInContext('FIELDS', ctx) as Record<string, string[]>;
  for (const t of Object.keys(fields)) sheets[t] = make(t, [[...fields[t]], ...(data[t] ?? []).map((r) => [...r])]);
  const ss = { getSheetByName: (n: string) => sheets[n] ?? null };
  const g = ctx as any;
  return {
    sheets, colors, pull: () => JSON.parse(JSON.stringify(g.pullAll(ss))),
    upsert: (t: string, rows: unknown[]) => g.upsertRows(ss, t, rows),
    edit: (t: string, row: number, col: number, n = 1) => g.onEdit({ range: { getSheet: () => sheets[t], getRow: () => row, getColumn: () => col, getNumRows: () => n } }),
  };
}

const CATS = [
  ['c1', 'Food', 'Meals', '●', '#D4A373', 'expense', 'false'], ['c2', 'Food', 'Drinks & Coffee', '●', '#D4A373', 'expense'],
  ['c3', 'Other', '', '●', '#A3A3A4', 'expense'], ['c4', 'Income', 'Salary', '●', '#7F9C96', 'Income'],
];

describe('ชีตเป็นบาท แอพเป็นสตางค์', () => {
  it('อ่าน: ทุกช่องเงินคูณ 100 พอดี รับลูกน้ำได้', () => {
    const d = backend({
      wallets: [['w1', 'ออม', 'Bank', 'Savings', 'BANK_A', '', '12345.67'], ['w2', 'เสริม', 'Bank', 'Extra_Income', 'BANK_B', '', '1,000'], ['w3', 'CASH', 'Cash', 'Normal', 'None', '', '800'], ['w4', 'TM', 'E-Wallet', 'Normal', 'X', '', '0.29']],
      txs: [['t1', '2026-12-25', 'expense', '88', 'w3', '', '1.15', 'c1', '', '', '', '', '[{"friendId":"f","amount":20.5}]']],
      bills: [['b1', '2027-01', 'เน็ต', '599', '5']], settings: [['weeklyCeiling', '3100'], ['expectedSalary', '18000'], ['startDate', '2026-12-01']], overrides: [['W:2026-12-20', '1400'], ['M:2027-01', '0']],
      pending: [['p1', 'k', 'savings15', 'w1', '', '15.5', 'pending']],
    }).pull();
    expect(d.wallets.map((w: any) => [w.type, w.role, w.bank, w.openingBalance])).toEqual([['bank', 'savings', 'BANK_A', 1234567], ['bank', 'extra', 'BANK_B', 100000], ['cash', 'normal', undefined, 80000], ['ewallet', 'normal', 'X', 29]]);
    expect(d.txs[0]).toMatchObject({ amount: 8800, fee: 115, splits: [{ friendId: 'f', amount: 2050 }] });
    expect(d.bills[0]).toMatchObject({ estimate: 59900, dueDay: 5 });
    expect(d.settings).toEqual({ weeklyCeiling: 310000, expectedSalary: 1800000, startDate: '2026-12-01' });
    expect(d.overrides).toEqual({ 'W:2026-12-20': 140000, 'M:2027-01': 0 });
    expect(d.pending[0].amount).toBe(1550);
  });

  it('เขียน: ชีตเห็นเป็นบาทและคำแบบของผู้ใช้ อ่านกลับได้เท่าเดิม', () => {
    const b = backend();
    const w = { id: 'w', name: 'X', type: 'ewallet', role: 'extra', openingBalance: 1234567 };
    b.upsert('wallets', [w]);
    b.upsert('txs', [{ id: 't', date: '2026-12-25', kind: 'adjust', amount: -1005, splits: [{ friendId: 'f', amount: 333 }] }]);
    b.upsert('settings', [{ key: 'weeklyCeiling', value: 260050 }]);
    b.upsert('overrides', [{ key: 'M:2027-01', value: 130000 }, { key: 'M:2027-02', value: null }]);
    expect(b.sheets.wallets.grid[1]).toEqual(['w', 'X', 'E-Wallet', 'Extra_Income', 'None', '', '12345.67', '']);
    expect(b.sheets.txs.grid[1][3]).toBe('-10.05');
    expect(b.sheets.settings.grid[1]).toEqual(['weeklyCeiling', '2600.5']);
    expect(b.sheets.overrides.grid.slice(1)).toEqual([['M:2027-01', '1300'], ['M:2027-02', '']]);
    const d = b.pull();
    expect(d.wallets[0]).toEqual(w);
    expect(d.txs[0]).toMatchObject({ amount: -1005, splits: [{ friendId: 'f', amount: 333 }] });
    expect(d.overrides).toEqual({ 'M:2027-01': 130000 });
  });

  it('ทุกสตางค์ 0–2000.00 บาท ไปกลับไม่เพี้ยน', () => {
    const b = backend(), rows = Array.from({ length: 2001 }, (_, i) => ({ id: `t${i}`, date: '2026-12-25', kind: 'expense', amount: i * 97 }));
    b.upsert('txs', rows);
    expect(b.pull().txs.map((x: any) => x.amount)).toEqual(rows.map((r) => r.amount));
  });
});

describe('หมวดแบบ หมวดหลัก | หมวดย่อย', () => {
  it('อ่านเป็นหมวดหลักหนึ่งแถวต่อกลุ่ม แล้วหมวดย่อยชี้ไปหา', () => {
    const c = backend({ categories: CATS }).pull().categories;
    expect(c.map((x: any) => [x.id, x.name, x.parentId, x.kind])).toEqual([
      ['main:c1', 'Food', undefined, 'expense'], ['c1', 'Meals', 'main:c1', 'expense'], ['c2', 'Drinks & Coffee', 'main:c1', 'expense'],
      ['c3', 'Other', undefined, 'expense'], ['main:c4', 'Income', undefined, 'income'], ['c4', 'Salary', 'main:c4', 'income'],
    ]);
  });
  it('แก้จากแอพแล้วรูปแบบในชีตคงเดิม ไม่มีแถวเกิน', () => {
    const b = backend({ categories: CATS }), pulled = b.pull().categories;
    b.upsert('categories', pulled.filter((x: any) => x.parentId || x.id === 'c3'));
    expect(b.sheets.categories.grid.slice(1).map((r) => r.slice(0, 6))).toEqual(CATS.map((r) => r.slice(0, 6)));
    expect(b.pull().categories).toEqual(pulled);
  });
  it('แก้ชื่อหมวดหลัก เก็บ และนำกลับ มีผลทั้งกลุ่ม; เพิ่มหมวดย่อยใหม่เข้ากลุ่มถูก', () => {
    const b = backend({ categories: CATS }), main = b.pull().categories[0];
    b.upsert('categories', [{ ...main, name: 'กิน', color: '#111111' }]);
    b.upsert('categories', [{ id: 'n1', name: 'ผลไม้', parentId: 'main:c1', emoji: '●', color: '#111111', kind: 'expense' }]);
    expect(b.sheets.categories.grid.slice(1).map((r) => r.slice(0, 3))).toEqual([['c1', 'กิน', 'Meals'], ['c2', 'กิน', 'Drinks & Coffee'], ['c3', 'Other', ''], ['c4', 'Income', 'Salary'], ['n1', 'กิน', 'ผลไม้']]);
    expect(b.colors['categories!2']).toBe('#111111');
    b.upsert('categories', [{ ...main, name: 'กิน', archived: true }]);
    expect(b.pull().categories.filter((x: any) => x.name === 'กิน' || x.parentId === 'main:c1').every((x: any) => x.archived)).toBe(true);
    b.upsert('categories', [{ ...main, name: 'กิน', archived: false }]);
    expect(b.pull().categories.some((x: any) => x.archived)).toBe(false);
  });
  it('แก้ชื่อหมวดหลักไม่ล้างชนิดลดหย่อนของหมวดย่อย', () => {
    const b = backend({ categories: [[...CATS[0], 'rmf'], CATS[1]] }), main = b.pull().categories[0];
    expect(main.deductionType).toBeUndefined();
    b.upsert('categories', [{ ...main, name: 'กิน' }]);
    expect(b.pull().categories.map((x: any) => x.deductionType)).toEqual([undefined, 'rmf', undefined]);
  });
});

describe('id ขึ้นเอง', () => {
  it('พิมพ์แถวใหม่: ได้ id เฉพาะช่องว่าง ไม่แตะแถวที่มีแล้ว แถวว่าง หัวตาราง และคู่มือด้านข้าง', () => {
    const b = backend({ bills: [['b1', '2027-01', 'ค่าไฟ', '900', '5'], ['', '2027-01', 'เน็ต'], []] });
    b.sheets.bills.grid[3][10] = 'คู่มือ';
    b.edit('bills', 1, 2, 4); b.edit('bills', 4, 11);
    const id = b.sheets.bills.grid[2][0];
    expect(b.sheets.bills.grid.map((r) => r[0] ?? '')).toEqual(['id', 'b1', id, '']);
    expect(id).toMatch(/^b-[0-9a-f]{12}$/);
    b.edit('bills', 3, 4);
    expect(b.sheets.bills.grid[2][0]).toBe(id);
  });
  it('txs ได้ createdAt ด้วย, categories ได้วงกลมสี, แถวที่กรอกไม่ครบยังไม่เข้าแอพ', () => {
    const b = backend({ txs: [['', '2026-12-26']], categories: [['', 'Pets', '', '', '#112233']] });
    b.edit('txs', 2, 2); b.edit('categories', 2, 5);
    expect(b.sheets.txs.grid[1][15]).toMatch(/^\d{4}-.*Z$/);
    expect(b.sheets.categories.grid[1][3]).toBe('●');
    expect(b.colors['categories!2']).toBe('#112233');
    expect(b.pull().txs).toEqual([]);
  });
  it('แถวที่วางมาทั้งก้อนได้ id ตอนแอพซิงก์ และ id ไม่เปลี่ยนในรอบถัดไป', () => {
    const b = backend({ wallets: [['', 'บัญชี B', 'Bank', 'Normal', 'BANK_C', '', '70']] }), id = b.pull().wallets[0].id;
    expect(id).toMatch(/^w-/);
    expect(b.pull().wallets[0].id).toBe(id);
  });
  it('bills ใส่ชื่อกระเป๋าและชื่อหมวดได้ และบิลจากแอพลงแถวว่างถัดไปแม้มีคู่มืออยู่ด้านข้าง', () => {
    const b = backend({ categories: CATS, wallets: [['w3', 'เงินสด A', 'Cash', 'Normal', 'None', '', '800']], bills: [['b1', '2027-01', 'กาแฟ', '900', '5', 'drinks & coffee', 'เงินสด a'], [], [], []] });
    b.sheets.bills.grid[4][10] = 'คู่มือ';
    expect(b.pull().bills[0]).toMatchObject({ categoryId: 'c2', walletId: 'w3' });
    b.upsert('bills', [{ id: 'b2', month: '2027-01', name: 'เน็ต', estimate: 59900, dueDay: 1 }]);
    expect(b.sheets.bills.grid[2].slice(0, 4)).toEqual(['b2', '2027-01', 'เน็ต', '599']);
    expect(b.sheets.bills.grid[4][10]).toBe('คู่มือ');
  });
});
