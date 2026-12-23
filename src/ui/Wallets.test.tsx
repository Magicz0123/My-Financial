import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Wallets } from './Wallets';
import * as store from '../data/store';
import { state, discardLocal } from '../data/store';
import { walletBalance } from '../core/wallets';
import { weekStatus } from '../core/week';
import type { AppState } from '../core/types';
import * as stocks from '../data/stocks';
import { stockEvents } from '../data/store';
import type { StockEvent } from '../stocks/types';

vi.mock('../data/stocks', async (orig) => {
  const a: any = await orig();
  return { ...a, refreshPrices: vi.fn(async () => {}) };
});

vi.mock('../data/store', async (orig) => {
  const a: any = await orig();
  return { ...a, saveTx: vi.fn(a.saveTx), save: vi.fn(a.save) };
});

const NOW = new Date('2026-12-21T05:00:00Z');
function baseState(over: Partial<AppState> = {}): AppState {
  return {
    settings: { startDate: '2026-12-01', weeklyCeiling: 141200, expectedSalary: 3000000, savingsWalletId: 'w-s', extraWalletId: 'w-e' },
    overrides: {},
    wallets: [
      { id: 'w1', name: 'เงินสด', type: 'cash', role: 'normal', openingBalance: 50000 },
      { id: 'w2', name: 'กสิกร', type: 'bank', role: 'normal', openingBalance: 100000 },
      { id: 'w-s', name: 'ออม', type: 'bank', role: 'savings', openingBalance: 0 },
      { id: 'w-e', name: 'พิเศษ', type: 'bank', role: 'extra', openingBalance: 300000 },
      { id: 'w-old', name: 'เก่า', type: 'bank', role: 'normal', openingBalance: 999, archived: true },
    ],
    categories: [], txs: [], friends: [], bills: [], pending: [], ...over,
  };
}
const saveTx = store.saveTx as unknown as ReturnType<typeof vi.fn>;
const lastTx = () => saveTx.mock.calls[saveTx.mock.calls.length - 1][0];
const type = (el: HTMLElement, v: string) => fireEvent.input(el, { target: { value: v } });

beforeEach(async () => {
  await discardLocal().catch(() => {});
  { const raw: any = await (await import('idb')).openDB('fin'); await raw.clear('outbox'); raw.close(); }
  await discardLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  state.value = baseState();
  stockEvents.value = [];
  saveTx.mockClear(); (store.save as unknown as ReturnType<typeof vi.fn>).mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Wallets', () => {
  it('lists non-archived wallets with balances', () => {
    const { getByText, queryByText } = render(<Wallets />);
    expect(getByText('เงินสด')).toBeTruthy();
    expect(getByText('฿500')).toBeTruthy();
    expect(queryByText('เก่า')).toBeNull();
  });

  it('reconcile creates adjust for the difference', async () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), '420');
    fireEvent.click(getByText('บันทึกยอดจริง'));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    expect(lastTx()).toMatchObject({ kind: 'adjust', amount: -8000, walletId: 'w1', date: '2026-12-21' });
    await waitFor(() => expect(walletBalance(state.value!, 'w1')).toBe(42000));
  });

  it('reconcile with a higher actual balance creates a positive adjust', async () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), '620.50');
    fireEvent.click(getByText('บันทึกยอดจริง'));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    expect(lastTx()).toMatchObject({ kind: 'adjust', amount: 12050, walletId: 'w1' });
    await waitFor(() => expect(walletBalance(state.value!, 'w1')).toBe(62050));
  });

  it('reconcile accepts actual balance 0', async () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), '0');
    fireEvent.click(getByText('บันทึกยอดจริง'));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    expect(lastTx().amount).toBe(-50000);
    await waitFor(() => expect(walletBalance(state.value!, 'w1')).toBe(0));
  });

  it('reconcile with no difference creates nothing', async () => {
    const { getAllByText, getByLabelText, getByText, findByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), '500');
    fireEvent.click(getByText('บันทึกยอดจริง'));
    await findByText('ยอดตรงอยู่แล้ว ไม่ต้องปรับ');
    expect(saveTx).not.toHaveBeenCalled();
  });

  it('rejects an invalid actual balance', () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), 'abc');
    fireEvent.click(getByText('บันทึกยอดจริง'));
    expect(getByText('ยอดจริงต้องเป็นตัวเลข (0 ได้)')).toBeTruthy();
    expect(saveTx).not.toHaveBeenCalled();
  });

  it('double tap on reconcile saves once', async () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('ปรับยอดให้ตรงจริง')[0]);
    type(getByLabelText('ยอดจริง (บาท)'), '100');
    const b = getByText('บันทึกยอดจริง');
    fireEvent.click(b); fireEvent.click(b);
    await waitFor(() => expect(saveTx).toHaveBeenCalled());
    expect(saveTx).toHaveBeenCalledTimes(1);
  });

  it('topup from extra wallet raises this week budget', async () => {
    const { getByText, getByLabelText } = render(<Wallets />);
    const before = weekStatus(state.value!, NOW).budget;
    fireEvent.click(getByText('โอนเข้างบสัปดาห์นี้'));
    type(getByLabelText('ยอดที่โอน (บาท)'), '1,000');
    fireEvent.change(getByLabelText('เข้ากระเป๋า'), { target: { value: 'w2' } });
    fireEvent.click(getByText('โอนเข้างบ'));
    await waitFor(() => expect(saveTx).toHaveBeenCalledTimes(1));
    expect(lastTx()).toMatchObject({ kind: 'topup', amount: 100000, walletId: 'w-e', toWalletId: 'w2' });
    await waitFor(() => expect(walletBalance(state.value!, 'w-e')).toBe(200000));
    expect(weekStatus(state.value!, NOW).budget - before).toBe(100000);
    expect(walletBalance(state.value!, 'w2')).toBe(200000);
  });

  it('only the extra wallet offers the topup button', () => {
    const { getAllByText } = render(<Wallets />);
    expect(getAllByText('โอนเข้างบสัปดาห์นี้')).toHaveLength(1);
  });

  it('adds a wallet with opening balance 0', async () => {
    const save = store.save as unknown as ReturnType<typeof vi.fn>;
    const { getByText, getByLabelText } = render(<Wallets />);
    fireEvent.click(getByText('เพิ่มกระเป๋า'));
    type(getByLabelText('ชื่อกระเป๋า'), 'ทรูมันนี่');
    type(getByLabelText('ยอดตั้งต้น (บาท)'), '0');
    fireEvent.click(getByText('บันทึกกระเป๋า'));
    await waitFor(() => expect(state.value!.wallets.some((w) => w.name === 'ทรูมันนี่')).toBe(true));
    const w = state.value!.wallets.find((x) => x.name === 'ทรูมันนี่')!;
    expect(w).toMatchObject({ openingBalance: 0, role: 'normal', type: 'bank' });
    expect(save).toHaveBeenCalled();
  });

  it('edits a wallet name and opening balance', async () => {
    const { getAllByText, getByLabelText, getByText } = render(<Wallets />);
    fireEvent.click(getAllByText('แก้ไข')[0]);
    type(getByLabelText('ชื่อกระเป๋า'), 'เงินสดใหม่');
    type(getByLabelText('ยอดตั้งต้น (บาท)'), '700');
    fireEvent.click(getByText('บันทึกกระเป๋า'));
    await waitFor(() => expect(state.value!.wallets.find((w) => w.id === 'w1')!.name).toBe('เงินสดใหม่'));
    expect(state.value!.wallets.find((w) => w.id === 'w1')!.openingBalance).toBe(70000);
  });

  it('shows spendable total excluding savings and extra', () => {
    const { getByText } = render(<Wallets />);
    // เงินสด 500 + กสิกร 1000; กระเป๋า archived (9.99) ไม่นับ
    expect(getByText(/ใช้ได้รวม/).textContent).toContain('฿1,500');
  });

  describe('multiple savings / extra wallets', () => {
    const multi = () => baseState({ wallets: [
      ...baseState().wallets,
      { id: 'w-s2', name: 'ออม2', type: 'bank', role: 'savings', openingBalance: 0 },
      { id: 'w-e2', name: 'พิเศษ2', type: 'bank', role: 'extra', openingBalance: 0 },
    ] });

    it('adds a wallet with a chosen role', async () => {
      const { getByText, getByLabelText } = render(<Wallets />);
      fireEvent.click(getByText('เพิ่มกระเป๋า'));
      type(getByLabelText('ชื่อกระเป๋า'), 'ออมใหม่');
      type(getByLabelText('ยอดตั้งต้น (บาท)'), '0');
      fireEvent.change(getByLabelText('หน้าที่'), { target: { value: 'savings' } });
      fireEvent.click(getByText('บันทึกกระเป๋า'));
      await waitFor(() => expect(state.value!.wallets.some((w) => w.name === 'ออมใหม่')).toBe(true));
      expect(state.value!.wallets.find((w) => w.name === 'ออมใหม่')!.role).toBe('savings');
      expect(state.value!.settings.savingsWalletId).toBe('w-s');
    });

    it('labels the main wallet and offers make-main on the others', async () => {
      state.value = multi();
      const { getAllByText, getByText } = render(<Wallets />);
      expect(getAllByText('ปลายทางหลัก')).toHaveLength(2);
      const btns = getAllByText('ตั้งเป็นปลายทางหลัก');
      expect(btns).toHaveLength(2);
      fireEvent.click(btns[0]);
      await waitFor(() => expect(state.value!.settings.savingsWalletId).toBe('w-s2'));
      expect(state.value!.settings.extraWalletId).toBe('w-e');
      expect(getByText('พิเศษ2')).toBeTruthy();
    });

    it('does not offer make-main for normal wallets', () => {
      const { queryAllByText } = render(<Wallets />);
      expect(queryAllByText('ตั้งเป็นปลายทางหลัก')).toHaveLength(0);
    });

    it('blocks changing the role of the main savings wallet', async () => {
      state.value = multi();
      const { getAllByText, getByLabelText, getByText, findByText } = render(<Wallets />);
      const row = getByText('ออม').closest('.wallet-row') as HTMLElement;
      fireEvent.click(Array.from(row.querySelectorAll('button')).find((b) => b.textContent === 'แก้ไข')! as HTMLElement);
      fireEvent.change(getByLabelText('หน้าที่'), { target: { value: 'normal' } });
      fireEvent.click(getByText('บันทึกกระเป๋า'));
      await findByText('เลือกปลายทางหลักอันอื่นก่อนนะ');
      expect(state.value!.wallets.find((w) => w.id === 'w-s')!.role).toBe('savings');
      void getAllByText;
    });

    it('allows changing the role of a non-main savings wallet', async () => {
      state.value = multi();
      const { getByLabelText, getByText } = render(<Wallets />);
      const row = getByText('ออม2').closest('.wallet-row') as HTMLElement;
      fireEvent.click(Array.from(row.querySelectorAll('button')).find((b) => b.textContent === 'แก้ไข')! as HTMLElement);
      fireEvent.change(getByLabelText('หน้าที่'), { target: { value: 'normal' } });
      fireEvent.click(getByText('บันทึกกระเป๋า'));
      await waitFor(() => expect(state.value!.wallets.find((w) => w.id === 'w-s2')!.role).toBe('normal'));
    });

    it('topup is available on a non-main extra wallet', () => {
      state.value = multi();
      const { getByText } = render(<Wallets />);
      const row = getByText('พิเศษ2').closest('.wallet-row') as HTMLElement;
      expect(Array.from(row.querySelectorAll('button')).some((b) => b.textContent === 'โอนเข้างบสัปดาห์นี้')).toBe(true);
    });

    it('spendable total ignores all savings/extra wallets', () => {
      state.value = multi();
      const { getByText } = render(<Wallets />);
      expect(getByText(/ใช้ได้รวม/).textContent).toContain('฿1,500');
    });
  });

  describe('archive / restore / delete', () => {
    const saved = () => (store.save as unknown as ReturnType<typeof vi.fn>);
    const lastSaved = () => saved().mock.calls[saved().mock.calls.length - 1];
    const row = (container: Element, name: string) => Array.from(container.querySelectorAll('.wallet-row')).find((r) => r.textContent?.includes(name)) as HTMLElement;
    const withTx = () => baseState({ txs: [{ id: 't1', date: '2026-12-10', kind: 'expense', amount: 10000, walletId: 'w2', createdAt: '2026-12-10T00:00:00Z' }] });

    it('referenced wallet offers archive (not delete); archived leaves list but history/balance stay', async () => {
      state.value = withTx();
      const { container, getByText, queryByText } = render(<Wallets />);
      const r = row(container, 'กสิกร');
      expect(r.textContent).not.toContain('ลบกระเป๋า');
      fireEvent.click(Array.from(r.querySelectorAll('button')).find((b) => b.textContent === 'เก็บกระเป๋า')! as HTMLElement);
      expect(getByText('กระเป๋านี้ยังมีเงิน ฿900 ควรย้ายเงินไปกระเป๋าอื่นก่อนนะ')).toBeTruthy();
      fireEvent.click(getByText('ยืนยันเก็บกระเป๋า'));
      expect(saved()).not.toHaveBeenCalled(); // ต้องแตะซ้ำ
      fireEvent.click(getByText('แตะอีกครั้งเพื่อยืนยัน'));
      await waitFor(() => expect(saved()).toHaveBeenCalledTimes(1));
      expect(lastSaved()[0]).toBe('wallets');
      expect(lastSaved()[1]).toMatchObject({ id: 'w2', archived: true });
      await waitFor(() => expect(state.value!.wallets.find((w) => w.id === 'w2')!.archived).toBe(true));
      expect(state.value!.txs).toHaveLength(1);
      expect(walletBalance(state.value!, 'w2')).toBe(90000);
      expect(queryByText('ใช้ได้รวม ฿500')).toBeTruthy(); // เหลือ w1 อย่างเดียว
      expect(getByText('กระเป๋าที่เก็บไว้')).toBeTruthy();
    });

    it('zero-balance archive needs just one confirm', async () => {
      state.value = baseState({ wallets: baseState().wallets.map((w) => (w.id === 'w2' ? { ...w, openingBalance: 0 } : w)), txs: [{ id: 't1', date: '2026-12-10', kind: 'expense', amount: 0, walletId: 'w2', createdAt: 'x' }] });
      const { container, getByText } = render(<Wallets />);
      fireEvent.click(Array.from(row(container, 'กสิกร').querySelectorAll('button')).find((b) => b.textContent === 'เก็บกระเป๋า')! as HTMLElement);
      fireEvent.click(getByText('ยืนยันเก็บกระเป๋า'));
      await waitFor(() => expect(saved()).toHaveBeenCalledTimes(1));
      expect(lastSaved()[1]).toMatchObject({ id: 'w2', archived: true });
    });

    it('archived wallets are listed with restore, which brings them back', async () => {
      state.value = baseState({ txs: [{ id: 't1', date: '2026-12-10', kind: 'expense', amount: 1, walletId: 'w-old', createdAt: 'x' }] });
      const { getByText, container } = render(<Wallets />);
      expect(getByText('กระเป๋าที่เก็บไว้')).toBeTruthy();
      fireEvent.click(getByText('นำกลับมาใช้'));
      await waitFor(() => expect(saved()).toHaveBeenCalledTimes(1));
      expect(lastSaved()[1]).toMatchObject({ id: 'w-old', archived: false });
      await waitFor(() => expect(container.querySelectorAll('.wallet-row').length).toBe(5));
    });

    it('unreferenced wallet offers delete with a confirm step, hidden everywhere afterwards', async () => {
      state.value = baseState({ wallets: baseState().wallets.map((w) => (w.id === 'w2' ? { ...w, openingBalance: 0 } : w)) });
      const { container, getByText, queryByText } = render(<Wallets />);
      const r = row(container, 'กสิกร');
      expect(r.textContent).not.toContain('เก็บกระเป๋า');
      fireEvent.click(Array.from(r.querySelectorAll('button')).find((b) => b.textContent === 'ลบกระเป๋า')! as HTMLElement);
      expect(saved()).not.toHaveBeenCalled();
      fireEvent.click(getByText('ยืนยันลบกระเป๋า'));
      await waitFor(() => expect(saved()).toHaveBeenCalledTimes(1));
      expect(lastSaved()[1]).toMatchObject({ id: 'w2', archived: true });
      await waitFor(() => expect(queryByText('กสิกร')).toBeNull());
      expect(queryByText('กระเป๋าที่เก็บไว้')).toBeNull(); // ลบแล้วไม่โผล่ในที่เก็บไว้
    });

    it('main savings/extra wallet cannot be archived or deleted', () => {
      const { container, getByText } = render(<Wallets />);
      fireEvent.click(Array.from(row(container, 'ออม').querySelectorAll('button')).find((b) => b.textContent === 'ลบกระเป๋า')! as HTMLElement);
      expect(getByText('เลือกปลายทางหลักอันอื่นก่อนนะ')).toBeTruthy();
      expect(container.textContent).not.toContain('ยืนยันลบกระเป๋า');
      expect(saved()).not.toHaveBeenCalled();
    });

    it('the last normal wallet cannot be removed', () => {
      state.value = baseState({ wallets: baseState().wallets.filter((w) => w.id !== 'w2') });
      const { container, getByText } = render(<Wallets />);
      fireEvent.click(Array.from(row(container, 'เงินสด').querySelectorAll('button')).find((b) => b.textContent === 'ลบกระเป๋า')! as HTMLElement);
      expect(getByText('ต้องเหลือกระเป๋าใช้จ่ายทั่วไปอย่างน้อย 1 ใบนะ')).toBeTruthy();
      expect(container.textContent).not.toContain('ยืนยันลบกระเป๋า');
    });

    it('wallet used by an open pending transfer or bill is archive-only', () => {
      state.value = baseState({ bills: [{ id: 'b', month: '2026-12', name: 'ไฟ', estimate: 1, dueDay: 1, walletId: 'w2' }] });
      const { container } = render(<Wallets />);
      const r = row(container, 'กสิกร');
      expect(r.textContent).toContain('เก็บกระเป๋า');
      expect(r.textContent).not.toContain('ลบกระเป๋า');
    });
  });

  describe('investment wallet shows the stock portfolio', () => {
    const ev = (o: Partial<StockEvent>): StockEvent => ({ id: 'e', date: '2026-12-10', kind: 'buy', createdAt: '2026-12-10T01:00:00Z', ...o });
    const AT = '2026-12-21T03:05:00Z';
    beforeEach(() => {
      vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} });
      state.value = baseState({ wallets: [...baseState().wallets, { id: 'w-inv', name: 'Dime', type: 'bank', role: 'investment', openingBalance: 0 }] });
      stockEvents.value = [
        ev({ id: 'f1', kind: 'fx_buy', thb: '3500', usd: '100', rate: '35' }),
        ev({ id: 'b1', kind: 'buy', market: 'US', symbol: 'NASDAQ:AAPL', shares: '1', price: '50', amount: '50', date: '2026-12-11' }),
      ];
      stocks.prices.value = { AAPL: { price: '60', at: AT } };
      stocks.usdThb.value = { now: '36', at: AT };
    });
    afterEach(() => { vi.unstubAllGlobals(); });

    const row = (c: Element) => [...c.querySelectorAll('.wallet-row')].find((r) => r.textContent!.includes('Dime')) as HTMLElement;

    it('Dime row shows the portfolio market value (holdings + USD cash), linking to the portfolio', () => {
      const { container } = render(<Wallets />);
      const r = row(container);
      expect(r.textContent).toContain('฿3,960.00');
      expect(r.textContent).toContain('มูลค่าพอร์ตหุ้น');
      expect(r.querySelector('a[href="#/stocks"]')).toBeTruthy();
      expect(r.textContent).not.toContain('ไม่ครบ');
      expect(r.textContent).not.toContain('ปรับยอดให้ตรงจริง');
    });

    it('marks "ไม่ครบ" when a price is missing', () => {
      stocks.prices.value = {};
      const { container } = render(<Wallets />);
      expect(row(container).textContent).toContain('ไม่ครบ');
    });

    it('shows in-app transfers separately, not added to the portfolio value', () => {
      state.value = { ...state.value!, txs: [{ id: 't1', date: '2026-12-12', kind: 'transfer', amount: 100000, walletId: 'w2', toWalletId: 'w-inv', createdAt: '2026-12-12T01:00:00Z' }] };
      const { container } = render(<Wallets />);
      const r = row(container);
      expect(r.textContent).toContain('฿3,960.00');
      expect(r.textContent).toContain('฿1,000');
      expect(r.textContent).toContain('ไม่รวมในยอดนี้');
    });

    it('spendable total is unchanged by the portfolio', () => {
      const { getByText } = render(<Wallets />);
      expect(getByText('ใช้ได้รวม ฿1,500')).toBeTruthy();
    });

    it('without stock events the investment wallet shows its plain balance', () => {
      stockEvents.value = [];
      const { container } = render(<Wallets />);
      const r = row(container);
      expect(r.textContent).toContain('฿0');
      expect(r.textContent).not.toContain('มูลค่าพอร์ตหุ้น');
    });
  });
});
