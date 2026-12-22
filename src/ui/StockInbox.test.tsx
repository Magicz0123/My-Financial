import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StockInbox } from './StockInbox';
import * as stocks from '../data/stocks';
import { saveSlipPreview, state, stockEvents, stockInbox } from '../data/store';
import type { InboxItem, StockEvent } from '../stocks/types';

vi.mock('../data/stocks', async (orig) => {
  const a: any = await orig();
  const store: any = await import('../data/store');
  return {
    ...a,
    confirmInbox: vi.fn(async (item: InboxItem, ev: StockEvent) => {
      store.stockInbox.value = store.stockInbox.value.map((x: InboxItem) => (x.id === item.id ? { ...x, status: 'confirmed' } : x));
      store.stockEvents.value = [...store.stockEvents.value, ev];
      return ev;
    }),
    discardInbox: vi.fn(async (id: string) => {
      store.stockInbox.value = store.stockInbox.value.map((x: InboxItem) => (x.id === id ? { ...x, status: 'discarded' } : x));
    }),
    uploadSlips: vi.fn(),
    fetchDailyRate: vi.fn(async () => null),
    fetchDailyRates: vi.fn(async () => ({})),
  };
});

const confirmInbox = stocks.confirmInbox as unknown as ReturnType<typeof vi.fn>;
const uploadSlips = stocks.uploadSlips as unknown as ReturnType<typeof vi.fn>;
const fetchDailyRate = stocks.fetchDailyRate as unknown as ReturnType<typeof vi.fn>;
const fetchDailyRates = stocks.fetchDailyRates as unknown as ReturnType<typeof vi.fn>;

const buy = (over: Partial<StockEvent> = {}): Partial<StockEvent> => ({
  kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', date: '2026-12-18', shares: '2', price: '200', amount: '400',
  commission: '0', vat: '0', otherFee: '0', feeCurrency: 'USD', orderRef: 'R1', ...over,
});
const item = (id: string, draft: Partial<StockEvent>, warnings: string[] = []): InboxItem => ({
  id, createdAt: '2026-12-20T01:00:00Z', status: 'review', draft, warnings, imageHash: 'h' + id,
});
const section = (n: number) => document.querySelectorAll('section[aria-label^="สลิปที่"]')[n - 1] as HTMLElement;
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });

beforeEach(() => {
  confirmInbox.mockClear(); uploadSlips.mockReset();
  fetchDailyRate.mockReset(); fetchDailyRate.mockImplementation(async () => null);
  fetchDailyRates.mockReset(); fetchDailyRates.mockImplementation(async () => ({}));
  stocks.slipUploadInfo.value = {};
  (stocks.discardInbox as any).mockClear();
  stockEvents.value = [];
  stockInbox.value = [];
  state.value = {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {},
    wallets: [
      { id: 'w2', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 100000 },
      { id: 'w-i', name: 'พอร์ตหุ้น', type: 'bank', role: 'investment', openingBalance: 0 },
    ],
    categories: [], txs: [], friends: [], bills: [], pending: [],
  };
});
afterEach(() => cleanup());

describe('StockInbox', () => {
  it('shows the untrusted-AI note', () => {
    stockInbox.value = [item('a', buy())];
    const { getByText } = render(<StockInbox />);
    getByText('ตรวจทุกช่องก่อนยืนยัน — AI อาจอ่านผิดได้');
  });

  it('confirm all skips items with warnings', async () => {
    stockInbox.value = [item('a', buy()), item('b', buy({ orderRef: 'R2', symbol: 'NASDAQ:MSFT' }), ['bad_ref'])];
    const { getByText } = render(<StockInbox />);
    fireEvent.click(getByText('ยืนยันทั้งหมดที่ไม่มีเตือน'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(1));
    expect(confirmInbox.mock.calls[0][0].id).toBe('a');
  });

  it('editing a field before confirm saves the edited value, kept exactly as typed', async () => {
    stockInbox.value = [item('a', buy())];
    render(<StockInbox />);
    const s = within(section(1));
    const shares = s.getByLabelText('จำนวนหุ้น') as HTMLInputElement;
    expect(shares.getAttribute('inputmode')).toBe('decimal');
    type(shares, '0.0153334');
    expect(shares.value).toBe('0.0153334');
    fireEvent.click(s.getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalled());
    expect(confirmInbox.mock.calls[0][1].shares).toBe('0.0153334');
    expect(confirmInbox.mock.calls[0][1].symbol).toBe('NASDAQ:AAPL');
  });

  it('invalid number shows an inline error and disables confirm', () => {
    stockInbox.value = [item('a', buy())];
    render(<StockInbox />);
    const s = within(section(1));
    type(s.getByLabelText('ราคาต่อหุ้น'), '12x');
    s.getByText('ตัวเลขไม่ถูกต้อง');
    expect((s.getByText('ยืนยันรายการนี้') as HTMLButtonElement).disabled).toBe(true);
  });

  it('duplicate is shown and not confirmed by confirm all; one-by-one needs an explicit tap', async () => {
    stockEvents.value = [{ id: 'se-old', kind: 'buy', date: '2026-12-10', symbol: 'NASDAQ:AAPL', orderRef: 'R1', shares: '2', amount: '400', createdAt: 'x' }];
    stockInbox.value = [item('a', buy())];
    const { getByText } = render(<StockInbox />);
    getByText('ซ้ำกับรายการวันที่ 2026-12-10');
    fireEvent.click(getByText('ยืนยันทั้งหมดที่ไม่มีเตือน'));
    await Promise.resolve();
    expect(confirmInbox).not.toHaveBeenCalled();
    const s = within(section(1));
    expect((s.getByText('ยืนยันรายการนี้') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(s.getByText('ยืนยันว่าไม่ซ้ำ'));
    expect((s.getByText('ยืนยันรายการนี้') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(s.getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(1));
  });

  it('unreadable fee blocks confirm until filled (0 allowed when typed)', async () => {
    const d = buy(); delete d.commission; delete d.vat; delete d.otherFee;
    stockInbox.value = [item('a', d, ['fee_unread'])];
    render(<StockInbox />);
    const s = within(section(1));
    s.getByText('อ่านค่าธรรมเนียมไม่ออก');
    const btn = () => s.getByText('ยืนยันรายการนี้') as HTMLButtonElement;
    expect(btn().disabled).toBe(true);
    type(s.getByLabelText('ค่าคอมมิชชัน'), '0');
    type(s.getByLabelText('VAT'), '0');
    expect(btn().disabled).toBe(true);
    type(s.getByLabelText('ค่าธรรมเนียมอื่น'), '0');
    expect(btn().disabled).toBe(false);
    fireEvent.click(btn());
    await waitFor(() => expect(confirmInbox).toHaveBeenCalled());
    expect(confirmInbox.mock.calls[0][1].commission).toBe('0');
  });

  it('ai_failed item is editable and confirmable after filling', async () => {
    stockInbox.value = [item('a', {}, ['ai_failed'])];
    render(<StockInbox />);
    const s = within(section(1));
    s.getByText('AI อ่านไม่สำเร็จ');
    const btn = () => s.getByText('ยืนยันรายการนี้') as HTMLButtonElement;
    expect(btn().disabled).toBe(true);
    fireEvent.change(s.getByLabelText('ชนิด'), { target: { value: 'free_share' } });
    fireEvent.change(s.getByLabelText('ตลาด'), { target: { value: 'TH' } });
    type(s.getByLabelText('ชื่อหุ้น'), 'PTT');
    fireEvent.change(s.getByLabelText('วันที่'), { target: { value: '2026-12-19' } });
    type(s.getByLabelText('จำนวนหุ้น'), '10');
    expect(btn().disabled).toBe(false);
    fireEvent.click(btn());
    await waitFor(() => expect(confirmInbox).toHaveBeenCalled());
    const ev = confirmInbox.mock.calls[0][1];
    expect(ev).toMatchObject({ kind: 'free_share', market: 'TH', symbol: 'PTT', date: '2026-12-19', shares: '10' });
  });

  it('deposit requires a bank wallet', async () => {
    stockInbox.value = [item('a', { kind: 'deposit', date: '2026-12-19', thb: '1000' })];
    render(<StockInbox />);
    const s = within(section(1));
    const btn = () => s.getByText('ยืนยันรายการนี้') as HTMLButtonElement;
    expect(btn().disabled).toBe(true);
    const sel = s.getByLabelText('บัญชีธนาคาร') as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).toEqual(['', 'w2']); // ไม่มีกระเป๋าลงทุน
    fireEvent.change(sel, { target: { value: 'w2' } });
    expect(btn().disabled).toBe(false);
    fireEvent.click(btn());
    await waitFor(() => expect(confirmInbox).toHaveBeenCalled());
    expect(confirmInbox.mock.calls[0][1]).toMatchObject({ kind: 'deposit', walletId: 'w2', thb: '1000' });
  });

  it('shows estimated and promo badges', () => {
    stockInbox.value = [item('a', buy({ estimated: true, promoFree: true }))];
    const { getByText } = render(<StockInbox />);
    getByText('ประมาณ'); getByText('ไม่มีค่าธรรมเนียม');
  });

  it('upload error shows the Thai message and failed file names; received items still appear', async () => {
    uploadSlips.mockImplementation(async () => {
      stockInbox.value = [item('n1', buy({ orderRef: 'N1' }))];
      throw new stocks.SlipUploadError('ระบบไม่ว่าง', [], ['a.jpg'], ['b.jpg', 'c.jpg']);
    });
    const { getByLabelText, findByText, getByText } = render(<StockInbox />);
    const input = getByLabelText('เลือกรูปสลิป (เลือกได้หลายรูป)') as HTMLInputElement;
    expect(input.multiple).toBe(true);
    expect(input.accept).toBe('image/*');
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.jpg'), new File(['x'], 'b.jpg'), new File(['x'], 'c.jpg')] } });
    await findByText('ระบบไม่ว่าง');
    getByText('ไฟล์ที่ยังไม่สำเร็จ: b.jpg, c.jpg');
    expect(document.querySelectorAll('section[aria-label^="สลิปที่"]').length).toBe(1);
  });

  it('discard removes the item', async () => {
    stockInbox.value = [item('a', buy())];
    render(<StockInbox />);
    fireEvent.click(within(section(1)).getByText('ทิ้งรายการนี้'));
    await waitFor(() => expect((stocks.discardInbox as any)).toHaveBeenCalledWith('a'));
    await waitFor(() => expect(document.querySelectorAll('section[aria-label^="สลิปที่"]').length).toBe(0));
  });

  it('bare symbol without market: confirm disabled until a market is chosen, then booked as US', async () => {
    stockInbox.value = [item('a', buy({ market: undefined, symbol: 'AAPL', rate: undefined }))];
    render(<StockInbox />);
    const s = within(section(1));
    const btn = () => s.getByText('ยืนยันรายการนี้') as HTMLButtonElement;
    expect((s.getByLabelText('ตลาด') as HTMLSelectElement).value).toBe('');
    expect([...(s.getByLabelText('ตลาด') as HTMLSelectElement).options].map((o) => o.textContent)).toContain('เลือกตลาด');
    expect(btn().disabled).toBe(true);
    fireEvent.change(s.getByLabelText('ตลาด'), { target: { value: 'US' } });
    expect(btn().disabled).toBe(false);
    fireEvent.click(btn());
    await waitFor(() => expect(confirmInbox).toHaveBeenCalled());
    const ev = confirmInbox.mock.calls[0][1];
    expect(ev).toMatchObject({ market: 'US', symbol: 'AAPL' });
    expect(stocks.needsDaily(ev)).toBe(true);
  });

  it('draft market US with bare symbol is prefilled; ticker with colon defaults to US; TH PTT unchanged', async () => {
    stockInbox.value = [
      item('a', buy({ market: 'US', symbol: 'AAPL' })),
      item('b', buy({ market: undefined, symbol: 'NASDAQ:MSFT', orderRef: 'R2' })),
      item('c', buy({ market: 'TH', symbol: 'PTT', orderRef: 'R3' })),
    ];
    render(<StockInbox />);
    expect((within(section(1)).getByLabelText('ตลาด') as HTMLSelectElement).value).toBe('US');
    expect((within(section(2)).getByLabelText('ตลาด') as HTMLSelectElement).value).toBe('US');
    fireEvent.click(within(section(3)).getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalled());
    expect(confirmInbox.mock.calls[0][1]).toMatchObject({ market: 'TH', symbol: 'PTT' });
  });

  it('confirm all re-checks duplicates within the batch and reports counts', async () => {
    stockInbox.value = [item('a', buy()), item('b', buy()), item('c', buy({ orderRef: 'R9', symbol: 'NASDAQ:MSFT' }), ['bad_ref'])];
    const { getByText } = render(<StockInbox />);
    fireEvent.click(getByText('ยืนยันทั้งหมดที่ไม่มีเตือน'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(1));
    expect(confirmInbox.mock.calls[0][0].id).toBe('a');
    await waitFor(() => getByText('ยืนยันแล้ว 1 รายการ · ข้าม 2 รายการ (มีเตือนหรือซ้ำ ต้องตรวจเอง) · ไม่สำเร็จ 0 รายการ'));
    getByText(/ซ้ำกับรายการวันที่/);
  });

  it('confirm all counts a failed item separately and continues', async () => {
    confirmInbox.mockImplementationOnce(async () => { throw new Error('x'); });
    stockInbox.value = [item('a', buy()), item('b', buy({ orderRef: 'R2', symbol: 'NASDAQ:MSFT' }))];
    const { getByText } = render(<StockInbox />);
    fireEvent.click(getByText('ยืนยันทั้งหมดที่ไม่มีเตือน'));
    await waitFor(() => getByText('ยืนยันแล้ว 1 รายการ · ข้าม 0 รายการ (มีเตือนหรือซ้ำ ต้องตรวจเอง) · ไม่สำเร็จ 1 รายการ'));
  });

  it('errors are linked by aria-describedby and not part of the label', () => {
    stockInbox.value = [item('a', buy())];
    render(<StockInbox />);
    const s = within(section(1));
    const price = s.getByLabelText('ราคาต่อหุ้น');
    type(price, '12x');
    expect(price.getAttribute('aria-invalid')).toBe('true');
    const err = document.getElementById(price.getAttribute('aria-describedby')!)!;
    expect(err.textContent).toBe('ตัวเลขไม่ถูกต้อง');
    expect(err.closest('label')).toBeNull();
    type(s.getByLabelText('ชื่อหุ้น'), 'a b');
    expect(s.getByLabelText('ชื่อหุ้น').getAttribute('aria-invalid')).toBe('true');
    type(price, '');
    expect(s.getByText('ยืนยันรายการนี้').getAttribute('aria-describedby')).toMatch(/missing$/);
  });

  it('I2: the AI-read rate of a US buy is shown in the rate field, editable, and confirmed with rateSource slip', async () => {
    stockInbox.value = [item('a', buy({ rate: '34.5' })), item('b', buy({ orderRef: 'R2', symbol: 'NASDAQ:MSFT' }))];
    render(<StockInbox />);
    const s1 = within(section(1));
    const rate = s1.getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement;
    expect(rate.value).toBe('34.5');
    type(rate, '34.25');
    fireEvent.click(s1.getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(1));
    expect(confirmInbox.mock.calls[0][1]).toMatchObject({ rate: '34.25', rateSource: 'slip' });
    const s2 = within(section(1)); // item b is now first
    expect((s2.getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('');
    fireEvent.click(s2.getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(2));
    const ev = confirmInbox.mock.calls[1][1];
    expect(ev.rate).toBeUndefined();
    expect('rateSource' in ev).toBe(false);
  });

  it('I2: clearing the AI rate before confirm drops it (never saved unseen)', async () => {
    stockInbox.value = [item('a', { kind: 'dividend', market: 'US', symbol: 'AAPL', date: '2026-12-18', gross: '1', rate: '3.45' })];
    render(<StockInbox />);
    const s = within(section(1));
    type(s.getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)'), '');
    fireEvent.click(s.getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalled());
    expect(confirmInbox.mock.calls[0][1].rate).toBeUndefined();
  });

  it('lets the user add a note in review and saves it on confirm', async () => {
    stockInbox.value = [item('a', buy())];
    render(<StockInbox />);
    const s = within(section(1));
    type(s.getByLabelText('โน้ต (ไม่บังคับ)'), 'DCA เดือนนี้');
    fireEvent.click(s.getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(1));
    expect(confirmInbox.mock.calls[0][1]).toMatchObject({ note: 'DCA เดือนนี้' });
  });


  it('ai_failed shows the stored reason verbatim under the badge', () => {
    stockInbox.value = [item('a', {}, ['ai_failed', 'ai_reason:http_403: Method doesn\'t allow unregistered callers'])];
    const { getByText, queryByText } = render(<StockInbox />);
    getByText('AI อ่านไม่สำเร็จ');
    getByText("สาเหตุ: http_403: Method doesn't allow unregistered callers");
    expect(queryByText(/ต้องตรวจเพิ่ม/)).toBeNull();
  });

  it('shows the slip picture for the matching imageHash, larger on tap, with file name and order', async () => {
    await saveSlipPreview({ hash: 'hpic', dataUrl: 'data:image/jpeg;base64,AAAA', createdAt: 'now' });
    stocks.slipUploadInfo.value = { hpic: { name: 'IMG_0003.PNG', index: 3, total: 12 } };
    stockInbox.value = [{ ...item('pic', buy()), imageHash: 'hpic' }];
    render(<StockInbox />);
    const s = within(section(1));
    const img = (await s.findByAltText('สลิป')) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
    s.getByText('สลิปที่ 3 จาก 12');
    s.getByText('IMG_0003.PNG');
    fireEvent.click(img);
    const dlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(within(dlg).getByAltText('สลิป').getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
    fireEvent.click(within(dlg).getByText('ปิด'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('says there is no picture on this device when no preview exists', async () => {
    stockInbox.value = [{ ...item('nopic', buy()), imageHash: 'h-unknown' }];
    render(<StockInbox />);
    await within(section(1)).findByText('ไม่มีรูปในเครื่องนี้');
  });

  it('reference number is optional: label says so and a buy without it confirms', async () => {
    stockInbox.value = [item('a', buy({ orderRef: undefined }))];
    render(<StockInbox />);
    const s = within(section(1));
    expect((s.getByLabelText('เลขอ้างอิง (ถ้ามี)') as HTMLInputElement).value).toBe('');
    fireEvent.click(s.getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(1));
    expect(confirmInbox.mock.calls[0][1].orderRef).toBeUndefined();
  });

  it('entering a date on a US buy with an empty rate prefills that day\'s rate (daily + estimated when kept)', async () => {
    fetchDailyRate.mockImplementation(async () => ({ rate: '34.567', settled: true }));
    stockInbox.value = [item('a', buy({ date: undefined, orderRef: undefined }))];
    render(<StockInbox />);
    const s = within(section(1));
    fireEvent.change(s.getByLabelText('วันที่'), { target: { value: '2026-11-05' } });
    await waitFor(() => expect((s.getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('34.567'));
    expect(fetchDailyRate).toHaveBeenCalledWith('2026-11-05');
    s.getByText('เรทของวันนั้นจากชีต (ประมาณ — แก้ได้)');
    fireEvent.click(s.getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(1));
    expect(confirmInbox.mock.calls[0][1]).toMatchObject({ rate: '34.567', rateSource: 'daily', estimated: true });
  });

  it('review cards that open with US kind, date and empty rate are prefilled from ONE batched prices call', async () => {
    fetchDailyRates.mockImplementation(async (dates: string[]) => Object.fromEntries(dates.map((d) => [d, d === '2026-12-18' ? { rate: '34.567', settled: true } : { rate: '35.1', settled: true }])));
    stockInbox.value = [
      item('a', buy({ rate: undefined })), item('b', buy({ orderRef: 'R2', rate: '33' })),
      item('c', buy({ orderRef: 'R3', market: 'TH', symbol: 'PTT', rate: undefined })),
      item('d', buy({ orderRef: 'R4', date: '2026-12-10' })), item('e', buy({ orderRef: 'R5', shares: '3' })),
    ];
    render(<StockInbox />);
    const s = within(section(1));
    await waitFor(() => expect((s.getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('34.567'));
    await waitFor(() => expect((within(section(4)).getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('35.1'));
    expect((within(section(5)).getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('34.567');
    expect(fetchDailyRates).toHaveBeenCalledTimes(1); // ทุกใบในครั้งเดียว: b มีเรทแล้ว, c เป็นหุ้นไทย
    expect(fetchDailyRate).not.toHaveBeenCalled();
    expect([...new Set(fetchDailyRates.mock.calls[0][0] as string[])].sort()).toEqual(['2026-12-10', '2026-12-18']);
    s.getByText('เรทของวันนั้นจากชีต (ประมาณ — แก้ได้)');
    fireEvent.click(s.getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(1));
    expect(confirmInbox.mock.calls[0][1]).toMatchObject({ rate: '34.567', rateSource: 'daily', estimated: true });
  });

  it('an unsettled rate on a card is a hint only: confirm saves no rate', async () => {
    fetchDailyRates.mockImplementation(async () => ({ '2026-12-18': { rate: '35.5', settled: false } }));
    stockInbox.value = [item('a', buy({ rate: undefined }))];
    render(<StockInbox />);
    const s = within(section(1));
    await s.findByText('≈ 35.5 · เรทของวันนั้นยังไม่ปิด — แสดงไว้ดูเฉย ๆ ระบบจะใช้เรทจริงเมื่อมี');
    expect((s.getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('');
    fireEvent.click(s.getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(1));
    const saved = confirmInbox.mock.calls[0][1];
    expect(saved.rate).toBeUndefined();
    expect(saved.rateSource).toBeUndefined();
    expect(saved.estimated).toBeUndefined();
  });

  it('dividend card: a typed slip rate with gross on the slip is not estimated, even if the draft said so', async () => {
    stockInbox.value = [item('a', { kind: 'dividend', market: 'US', symbol: 'AAPL', date: '2026-12-01', gross: '10', net: '8.5', rate: '34.2', estimated: true })];
    render(<StockInbox />);
    fireEvent.click(within(section(1)).getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(1));
    expect(confirmInbox.mock.calls[0][1]).toMatchObject({ rate: '34.2', rateSource: 'slip' });
    expect(confirmInbox.mock.calls[0][1].estimated).toBeUndefined();
  });

  it('typing an own rate over the prefilled one saves rateSource slip', async () => {
    fetchDailyRate.mockImplementation(async () => ({ rate: '34.567', settled: true }));
    stockInbox.value = [item('a', buy({ date: undefined }))];
    render(<StockInbox />);
    const s = within(section(1));
    fireEvent.change(s.getByLabelText('วันที่'), { target: { value: '2026-11-05' } });
    const rate = s.getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement;
    await waitFor(() => expect(rate.value).toBe('34.567'));
    type(rate, '34.60');
    expect(s.queryByText('เรทของวันนั้นจากชีต (ประมาณ — แก้ได้)')).toBeNull();
    fireEvent.click(s.getByText('ยืนยันรายการนี้'));
    await waitFor(() => expect(confirmInbox).toHaveBeenCalledTimes(1));
    expect(confirmInbox.mock.calls[0][1]).toMatchObject({ rate: '34.60', rateSource: 'slip' });
    expect(confirmInbox.mock.calls[0][1].estimated).toBeUndefined();
  });

  it('a failed rate fetch says so and leaves the field empty; a filled rate is never replaced', async () => {
    stockInbox.value = [item('a', buy({ date: undefined })), item('b', buy({ date: undefined, rate: '33', orderRef: 'R9' }))];
    render(<StockInbox />);
    const s = within(section(1));
    fireEvent.change(s.getByLabelText('วันที่'), { target: { value: '2026-11-05' } });
    await s.findByText('ดึงเรทของวันนั้นไม่ได้ — กรอกเองได้');
    expect((s.getByLabelText('เรท (บาทต่อ 1 ดอลลาร์)') as HTMLInputElement).value).toBe('');
    fetchDailyRate.mockClear();
    fireEvent.change(within(section(2)).getByLabelText('วันที่'), { target: { value: '2026-11-05' } });
    expect(fetchDailyRate).not.toHaveBeenCalled();
  });

  it('shows a live total paid line for a buy', () => {
    stockInbox.value = [item('a', buy({ commission: '1', vat: '0.07' }))];
    render(<StockInbox />);
    within(section(1)).getByText('รวมที่จ่ายจริง ≈ 401.07 USD');
  });
});
