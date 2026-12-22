import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaxYear } from './TaxYear';
import { state, stockEvents } from '../data/store';
import { costMethod } from '../data/stocks';
import type { AppState } from '../core/types';
import type { StockEvent } from '../stocks/types';

const NOW = new Date('2026-12-21T05:00:00Z');
const ev = (o: Partial<StockEvent>): StockEvent => ({ id: 'e', date: '2026-12-10', kind: 'buy', createdAt: '2026-12-10T01:00:00Z', ...o });
const base = (): AppState => ({
  settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e', deductionCaps: { rmf: 1000000 } },
  overrides: {}, wallets: [],
  categories: [{ id: 'c1', name: 'กองทุน', emoji: '💰', color: '#000', kind: 'expense', deductionType: 'rmf' }],
  txs: [{ id: 't1', date: '2026-12-05', kind: 'expense', amount: 500000, categoryId: 'c1', createdAt: '2026-12-05T01:00:00Z' }],
  friends: [], bills: [], pending: [],
});
const thDiv = (id: string, date: string, symbol: string, gross: string) => ev({ id, kind: 'dividend', market: 'TH', symbol, gross, wht: '0', date, createdAt: date + 'T01:00:00Z' });

let blobs: Blob[] = [];
let clicked: string[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  state.value = base();
  stockEvents.value = [];
  blobs = []; clicked = [];
  (URL as any).createObjectURL = (b: Blob) => { blobs.push(b); return 'blob:x'; };
  (URL as any).revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download); });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const readBytes = (b: Blob) => new Promise<Uint8Array>((res) => { const r = new FileReader(); r.onload = () => res(new Uint8Array(r.result as ArrayBuffer)); r.readAsArrayBuffer(b); });

describe('TaxYear', () => {
  it('always shows the disclaimer', () => {
    const { getByText } = render(<TaxYear />);
    expect(getByText('ใช้ประกอบการยื่นภาษี ไม่ได้คำนวณภาษีที่ต้องจ่าย ควรตรวจกับสรรพากรหรือนักบัญชี')).toBeTruthy();
  });

  it('csv has BOM, header row and Thai text', async () => {
    stockEvents.value = [thDiv('d1', '2026-12-10', 'PTT', '100')];
    const { getByText } = render(<TaxYear />);
    fireEvent.click(getByText('ส่งออก CSV'));
    expect(clicked).toEqual(['tax-2026.csv']);
    const bytes = await readBytes(blobs[0]);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes.slice(3));
    expect(text.split('\r\n')[1] === ('หัวข้อ,รายการ,วันที่,รายละเอียด,จำนวน (บาท),สถานะ')).toBe(true);
    expect(text).toContain('ปันผลหุ้นไทย');
  });

  it('month filter limits rows to that month', () => {
    stockEvents.value = [thDiv('d1', '2026-11-10', 'NOVCO', '100'), thDiv('d2', '2026-12-10', 'DECCO', '200')];
    const { getByLabelText, queryByText, getByText, getByTestId } = render(<TaxYear />);
    expect(queryByText(/NOVCO/)).toBeTruthy();
    fireEvent.change(getByLabelText('เดือน'), { target: { value: '12' } });
    expect(queryByText(/NOVCO/)).toBeNull();
    expect(queryByText(/DECCO/)).toBeTruthy();
    expect(getByTestId('tax-heading').textContent).toBe('สรุปเดือน ธ.ค. 2026');
    fireEvent.click(getByText('ส่งออก CSV'));
    expect(clicked).toEqual(['tax-2026-12.csv']);
  });

  it('remittance row expands to its sources', () => {
    stockEvents.value = [
      ev({ id: 'f1', kind: 'fx_buy', thb: '3500', usd: '100', rate: '35', date: '2026-12-01', createdAt: '2026-12-01T01:00:00Z' }),
      ev({ id: 'f2', kind: 'fx_sell', thb: '3600', usd: '100', rate: '36', date: '2026-12-15', createdAt: '2026-12-15T01:00:00Z' }),
    ];
    const { getByTestId, getByText, queryAllByTestId } = render(<TaxYear />);
    expect(queryAllByTestId('tax-part')).toHaveLength(0);
    const btn = getByText('ดูที่มา');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    const part = getByTestId('tax-part');
    expect(part.textContent).toContain('ดอลลาร์ที่ยังไม่ลงทุน');
    expect(part.textContent).toContain('฿3,500.00');
    expect(part.textContent).toContain('+฿100.00');
    expect(part.textContent).toContain('1 ธ.ค.');
  });

  it('deduction shows used of cap', () => {
    const { getByTestId } = render(<TaxYear />);
    const row = getByTestId('tax-ded-rmf');
    expect(row.textContent).toContain('RMF');
    expect(row.textContent).toContain('ใช้ไป ฿5,000 จากเพดาน ฿10,000');
  });

  it('deduction without cap says not set', () => {
    state.value = { ...base(), settings: { ...base().settings, deductionCaps: undefined } };
    const { getByTestId } = render(<TaxYear />);
    expect(getByTestId('tax-ded-rmf').textContent).toContain('ยังไม่ได้ตั้งเพดาน');
  });

  it('incomplete line is labelled ไม่ครบ and TH realized carries the exemption note', () => {
    // ปันผล US ไม่มีเรทแลกเปลี่ยน → คิดเป็นบาทไม่ได้
    stockEvents.value = [ev({ id: 'd1', kind: 'dividend', market: 'US', symbol: 'NASDAQ:AAPL', gross: '10', wht: '1.5' })];
    const { getByTestId } = render(<TaxYear />);
    expect(getByTestId('tax-div-us').textContent).toContain('ไม่ครบ');
    expect(getByTestId('tax-real-th').textContent).toContain('โดยทั่วไปได้รับยกเว้นสำหรับบุคคลธรรมดา');
  });

  it('csv exports full-precision values, screen shows rounded', async () => {
    stockEvents.value = [thDiv('d1', '2026-12-10', 'PTT', '100.005')];
    const { getByText, getByTestId } = render(<TaxYear />);
    expect(getByTestId('tax-div-th').textContent).toContain('฿100.01');
    expect(getByTestId('tax-div-th').textContent).not.toContain('100.005');
    fireEvent.click(getByText('ส่งออก CSV'));
    const text = new TextDecoder().decode((await readBytes(blobs[0])).slice(3));
    expect(text).toContain(',100.005,');
  });

describe('TaxYear csv incomplete', () => {
  it('unknown THB amount is an empty cell flagged ไม่ครบ, with the exclusion note', async () => {
    stockEvents.value = [ev({ id: 'd1', kind: 'dividend', market: 'US', symbol: 'NASDAQ:AAPL', gross: '10', wht: '1.5' })];
    const { getByText } = render(<TaxYear />);
    fireEvent.click(getByText('ส่งออก CSV'));
    const lines = new TextDecoder().decode((await readBytes(blobs[0])).slice(3)).split('\r\n');
    expect(lines[0]).toContain('ยอดรวมที่ไม่ครบไม่รวมรายการที่ไม่ทราบค่า');
    expect(lines).toContain('ปันผลหุ้นต่างประเทศ (รวม),NASDAQ:AAPL,2026-12-10,ก่อนหัก  / ภาษีหัก ณ ที่จ่าย ,,ไม่ครบ');
  });
  it('month mode notes that caps are yearly', async () => {
    const { getByText, getByLabelText } = render(<TaxYear />);
    fireEvent.change(getByLabelText('เดือน'), { target: { value: '12' } });
    fireEvent.click(getByText('ส่งออก CSV'));
    expect(new TextDecoder().decode((await readBytes(blobs[0])).slice(3))).toContain('เพดานเป็นของทั้งปี');
  });
});

  it('C1: deductionCaps arriving as JSON text does not crash the page; treated as no caps', () => {
    state.value = { ...base(), settings: { ...base().settings, deductionCaps: '{"rmf":1000000}' as any } };
    const { getByTestId } = render(<TaxYear />);
    expect(getByTestId('tax-ded-rmf').textContent).toContain('ยังไม่ได้ตั้งเพดาน');
  });
});

describe('TaxYear cost method', () => {
  afterEach(() => { costMethod.value = 'fifo'; });
  const trades = () => [
    ev({ id: 'b1', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '30', date: '2026-12-01', createdAt: '2026-12-01T01:00:00Z' }),
    ev({ id: 'b2', kind: 'buy', market: 'TH', symbol: 'PTT', shares: '100', price: '40', date: '2026-12-02', createdAt: '2026-12-02T01:00:00Z' }),
    ev({ id: 's1', kind: 'sell', market: 'TH', symbol: 'PTT', shares: '100', price: '50', date: '2026-12-03', createdAt: '2026-12-03T01:00:00Z' }),
  ];
  it('realized gains use the method chosen on the portfolio page, with a label', () => {
    stockEvents.value = trades();
    costMethod.value = 'fifo';
    const a = render(<TaxYear />);
    expect(a.getByTestId('tax-real-th').textContent).toContain('+฿2,000.00');
    expect(a.getByTestId('tax-real-th').textContent).toContain('คิดแบบ FIFO');
    a.unmount();
    costMethod.value = 'avg';
    const b = render(<TaxYear />);
    expect(b.getByTestId('tax-real-th').textContent).toContain('+฿1,500.00');
    expect(b.getByTestId('tax-real-th').textContent).toContain('คิดแบบต้นทุนเฉลี่ย');
    expect(b.getByTestId('tax-real-us').textContent).toContain('คิดแบบต้นทุนเฉลี่ย');
    expect(b.getByTestId('tax-real-us').textContent).toContain('เปลี่ยนวิธีได้ที่หน้าพอร์ต');
  });
});
