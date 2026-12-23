import { describe, expect, it } from 'vitest';
import { duplicateOf, guessWallet, itemsOf, parseSlip, receiptKey, payeeKey, sameAmountCategory, samePayee, SLIP_TX, type SlipLine } from './slip';
import type { AppState, Tx } from './types';

const TODAY = '2026-12-24';
/** ข้อความ หรือ [ข้อความ, ความสูงตัวอักษร]; ทุกเลขในไฟล์นี้สมมติขึ้น */
const L = (...a: (string | [string, number])[]): SlipLine[] => a.map((x) => (Array.isArray(x) ? { text: x[0], h: x[1] } : { text: x, h: 20 }));
const read = (...a: Parameters<typeof L>) => parseSlip(L(...a), TODAY);
const short = (...a: Parameters<typeof L>) => { const r = read(...a); return [r.amount?.value ?? null, r.date?.date ?? null, r.time]; };

describe('parseSlip: amount and date', () => {
  it.each([
    ['SCB', L('จ่ายบิลสำเร็จ', '19 ธ.ค. 2569 - 08:15', 'รหัสอ้างอิง: 202612191Abcde2fG3HiJkLmN', 'Biller ID : 010000000000000', 'จำนวนเงิน 126.00'), [12600, '2026-12-19', '08:15']],
    ['two-digit year, label on the line above', L('24 ธ.ค. 69 14:05 น.', 'จำนวน:', '1,250.50 บาท', 'ค่าธรรมเนียม:', '0.00 บาท'), [125050, '2026-12-24', '14:05']],
    ['English', L('05 Dec 2026, 09:07', 'Amount 99.00 THB', 'Fee 10.00 THB'), [9900, '2026-12-05', '09:07']],
    ['numbers only', L('05/12/2569 09:07', 'รวมทั้งสิ้น 75.00'), [7500, '2026-12-05', '09:07']],
    ['no label: the biggest letters win', L(['12.00', 18], ['350.00', 60], ['24 ธ.ค. 69', 18]), [35000, '2026-12-24', null]],
    ['Thai digits', L('๒๒ ธ.ค. ๒๕๖๙', 'จำนวนเงิน ๑๒๖.๐๐'), [12600, '2026-12-22', null]],
    ['receipt: total, not cash or change', L('รวม 87.00', 'เงินสด 100.00', 'เงินทอน 13.00', '20/12/69'), [8700, '2026-12-20', null]],
  ] as [string, SlipLine[], unknown[]][])('%s', (_n, lines, want) => {
    const r = parseSlip(lines, TODAY);
    expect([r.amount?.value ?? null, r.date?.date ?? null, r.time]).toEqual(want);
  });
  it('a fee alone is not the amount, and reference numbers are not amounts', () => {
    expect(short('ค่าธรรมเนียม 25.00')).toEqual([null, null, null]);
    expect(short('ref 20261222000000000000', 'ABCDEF0123456789')).toEqual([null, null, null]);
  });
  it('never takes a date in the future or one that does not exist', () => {
    expect(read('25 ธ.ค. 2569', 'ยอด 1.00').date).toBeNull();
    expect(read('31 ก.พ. 2569').date).toBeNull();
  });
  it('a month with one wrong letter is used but marked unsure; short scraps are not guessed', () => {
    expect(read('22 ธ.ด. 2569').date).toEqual({ date: '2026-12-22', sure: false });
    expect(read('09 a.n. 2569 21:33:10').date).toBeNull();
  });
  it('a single amount without a label is sure; several are not', () => {
    expect(read('25.00', 'ค่าธรรมเนียม 5.00').amount).toEqual({ value: 2500, sure: true });
    expect(read('25.00', '40.00').amount!.sure).toBe(false);
  });
  it('several totals that differ: the amount is unsure', () => {
    expect(read('รวม 87.00', 'ยอดชำระ 80.00').amount!.sure).toBe(false);
    expect(read('ยอดรวม 87.00', 'ส่วนลด 7.00', 'ยอดสุทธิ 80.00').amount).toEqual({ value: 8000, sure: true }); // สุทธิชนะเสมอ
    expect(read('รวม 87.00', 'อาหาร 40.00').amount).toEqual({ value: 8700, sure: true });
  });
});

describe('parseSlip: the date hidden in the reference number', () => {
  it.each([
    ['ttb', L('140.A.69 09:41 U', ['45.00', 74], 'SHad: 261014094100000001 BIA'), [4500, '2026-10-14', '09:41']],
    ['Bangkok Bank', L('2110.n.69,13:27', ['62.00 +8', 61], '20260321132700000000000AB'), [6200, '2026-03-21', '13:27']],
    ['KBank: day of the year', L('15 4.m. 69 07:36 u.', 'x: 016105073600ABC01234', '52.00 um'), [5200, '2026-04-15', '07:36']],
    ['SCB', L('19 5.. 2569 - 08:15', 'S: 202612191Abcde2fG3HiJkLmN', '126.00'), [12600, '2026-12-19', '08:15']],
  ] as [string, SlipLine[], unknown[]][])('%s', (_n, lines, want) => {
    const r = parseSlip(lines, TODAY);
    expect([r.amount?.value ?? null, r.date?.date ?? null, r.time]).toEqual(want);
  });
  it('is not believed when it does not agree with the printed day or time', () => {
    expect(short('05 x.x. 2569 10:00', '261014094100000001', '9.00')).toEqual([900, null, '10:00']);
    expect(short('Biller ID 010000000000000', '50000000000000', '9.00')).toEqual([900, null, null]);
  });
});

describe('parseSlip: reference and payee', () => {
  it('finds the reference of each provider and ignores letters that OCR mixes up', () => {
    expect(read('รหัสอ้างอิง: 202612221Abcde2fG3HiJkLmN', 'ซีพี : 20261222000000000000').ref).toBe('20261222' + '1abcde2fg3h1jk1mn');
    expect(read('เลขที่รายการ: 016105073600ABC O1234').ref).toBe(read('016105073600ABC01234').ref);
    expect(read('รหัสอ้างอิง: 261014094100000001 [=]').ref).toBe('261014094100000001');
    expect(read('หมายเลขการทำรายการ 50012345678901').ref).toBe('50012345678901');
    expect(read('รวม 87.00').ref).toBeNull();
  });
  it('finds who was paid, on the same line as the label or the next one', () => {
    expect(read('จาก น.ส. ตัวอย่าง', 'ไปยัง ® Corner Shop', 'Biller ID : 1').payee).toBe('Corner Shop');
    expect(read('ไปที่', 'ร้านข้าวแกง สมมติ').payee).toBe('ร้านข้าวแกง สมมติ');
    expect(read('รวม 87.00').payee).toBeNull();
  });
  it('the same payee read slightly differently is still the same', () => {
    expect(samePayee(payeeKey('Corner Shop'), payeeKey('Corner  Sh0p'))).toBe(true);
    expect(samePayee(payeeKey('Corner Shop'), payeeKey('Coffee Bar'))).toBe(false);
  });
});

describe('receipt items', () => {
  it('lists the priced lines above the total, without totals, payments or lines that have no name', () => {
    expect(itemsOf(L('ร้านสมมติ', '2 น้ำดื่ม 14.00', 'สบู่ก้อน 45.50 บาท', '12.00', 'รวม 59.50', 'เงินสด 100.00', 'เงินทอน 40.50', 'แต้ม 10.00'), 5950))
      .toEqual([{ name: '2 น้ำดื่ม', amount: 1400 }, { name: 'สบู่ก้อน', amount: 4550 }]);
  });
  it('stops at the subtotal: what follows is a discount, not something bought', () => {
    expect(itemsOf(L('1 สบู่ 45.00N', '2 บะหมี่ @6.00 12.00', '1 สิทธิ์พิเศษ 0.00N', 'ยอดรวม 57.00', '1 ฟรีสบู่ 7.00', 'ยอดสุทธิ 50.00'), 5000)).toEqual([{ name: '1 สบู่', amount: 4500 }, { name: '2 บะหมี่', amount: 1200 }]);
  });
  it('a free gift misread as 09.00 is not something bought, and a misspelt สุทธิ still wins', () => {
    const lines = L('1 สบู่ 45.00', '1 ของแถม 09.00ม', 'ยอดรวม 54.00', 'ยอดสูทธิ์ 45.00');
    expect(itemsOf(lines, 4500)).toEqual([{ name: '1 สบู่', amount: 4500 }]);
    expect(parseSlip(lines, TODAY).amount).toEqual({ value: 4500, sure: true });
  });
  it('is not fooled by names that contain words like fee, cash or รวม', () => {
    expect(itemsOf(L('Iced Coffee 45.00', 'Cashew 20.00', '1 ผลไม้รวม 35.00', 'รวม 100.00'), 10000).map((x) => x.amount)).toEqual([4500, 2000, 3500]);
  });
  it('takes the time printed beside the date, not the clock of the phone', () => {
    expect(read('03:33', '20/12/69 | 12:40', 'ยอดสุทธิ 62.00').time).toBe('12:40');
  });
  it('drops prices above the total, and works when the total is not known', () => {
    expect(itemsOf(L('สบู่ 45.00', 'ข้าว 900.00', 'รวม 45.00'), 4500)).toEqual([{ name: 'สบู่', amount: 4500 }]);
    expect(itemsOf(L('สบู่ 45.00'), null)).toHaveLength(1);
  });
  it('a paper receipt gets its own key from date, time and total, only when all were read', () => {
    expect(receiptKey(read('20/12/69 12:40', 'รวม 87.00'))).toBe('bill202612201240x8700');
    expect(receiptKey(read('20/12/69', 'รวม 87.00'))).toBeNull();
  });
});

describe('against what is already recorded', () => {
  const tx = (o: Partial<Tx>): Tx => ({ id: 'x', date: '2026-12-22', kind: 'expense', amount: 3500, categoryId: 'food', createdAt: '', ...o });
  const st = (txs: Tx[]): AppState => ({
    settings: { startDate: '2026-12-01', weeklyCeiling: 0, expectedSalary: 0, savingsWalletId: 's', extraWalletId: 'e' }, overrides: {}, txs, friends: [], bills: [], pending: [], categories: [],
    wallets: [{ id: 'cash', name: 'เงินสด', type: 'cash', role: 'normal', openingBalance: 0 }, { id: 'k', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 0 }, { id: 'scb', name: 'ใช้จ่าย', type: 'bank', role: 'normal', bank: 'SCB', accountHints: 'xxx-111-4', openingBalance: 0 }, { id: 'scb2', name: 'SCB ร้าน', type: 'bank', role: 'normal', accountHints: '222-9', openingBalance: 0 }],
  });
  it('the same reference is a duplicate; a deleted record is not', () => {
    const a = tx({ id: `${SLIP_TX}ref1-aa` });
    expect(duplicateOf(st([a]), { amount: 1, date: null, ref: 'ref1' })).toEqual({ tx: a, byRef: true });
    expect(duplicateOf(st([{ ...a, deleted: true }]), { amount: 3500, date: '2026-12-22', ref: 'ref1' })).toBeNull();
  });
  it('same amount and day is only a maybe, and two slips with their own references are not', () => {
    const typed = tx({});
    expect(duplicateOf(st([typed]), { amount: 3500, date: '2026-12-22', ref: 'ref1' })).toEqual({ tx: typed, byRef: false });
    expect(duplicateOf(st([tx({ id: `${SLIP_TX}ref2-aa` })]), { amount: 3500, date: '2026-12-22', ref: 'ref1' })).toBeNull();
    expect(duplicateOf(st([tx({ kind: 'income' })]), { amount: 3500, date: '2026-12-22', ref: null })).toBeNull();
  });
  it('a slip and the shop receipt of the same purchase are a maybe, also when the receipt was split', () => {
    const slip = tx({ id: `${SLIP_TX}ref1-aa` }), receipt = 'bill202612221240x3500';
    expect(duplicateOf(st([slip]), { amount: 3500, date: '2026-12-22', ref: receipt })).toEqual({ tx: slip, byRef: false });
    const part = tx({ id: `${SLIP_TX}${receipt}-bb`, amount: 1000 });
    expect(duplicateOf(st([part]), { amount: 3500, date: '2026-12-22', ref: 'ref1' })).toEqual({ tx: part, byRef: false });
    expect(duplicateOf(st([part]), { amount: 3500, date: '2026-12-22', ref: 'bill202612221555x3500' })).toBeNull();
  });
  it('does not mistake the record being saved right now for a duplicate', () => {
    const a = tx({ id: `${SLIP_TX}ref1-aa` });
    expect(duplicateOf(st([a]), { amount: 3500, date: '2026-12-22', ref: 'ref1' }, [a.id])).toBeNull();
  });
  it('guesses the category of the same amount in the last two months, only when it was always the same', () => {
    expect(sameAmountCategory(st([tx({ date: '2026-11-20' })]), 3500, TODAY)).toBe('food');
    expect(sameAmountCategory(st([tx({}), tx({ id: 'y', categoryId: 'home' })]), 3500, TODAY)).toBeNull();
    expect(sameAmountCategory(st([tx({ date: '2026-09-01' })]), 3500, TODAY)).toBeNull();
  });
  it('guesses the wallet from the account number, then from the bank named first', () => {
    const s = st([]);
    expect(guessWallet(s, L('SCB', 'น.ส. ก', 'xxx-xxx222-9'))).toBe('scb2');
    expect(guessWallet(s, L('SCB', 'xxx-xxx111-4'))).toBe('scb');
    expect(guessWallet(s, L('ธ.กสิกรไทย', 'SCB SHOP'))).toBe('k');
    expect(guessWallet(s, L('ร้านข้าว', 'รวม 87.00'))).toBeNull();
  });
});
