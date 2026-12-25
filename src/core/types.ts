export type Satang = number; export type DateStr = string; // 'YYYY-MM-DD' เวลาไทย
export type WalletType = 'cash'|'bank'|'ewallet'; export type WalletRole = 'normal'|'savings'|'extra'|'investment';
export interface Wallet { id: string; name: string; type: WalletType; role: WalletRole; bank?: string; accountHints?: string; openingBalance: Satang; archived?: boolean }
export interface Category { id: string; name: string; parentId?: string; emoji: string; color: string; kind: 'expense'|'income'; archived?: boolean; deductionType?: string }
export type TxKind = 'expense'|'friend_paid'|'bill'|'income'|'transfer'|'settle_in'|'settle_out'|'savings_spend'|'extra_spend'|'topup'|'refund'|'adjust';
export interface Split { friendId: string; amount: Satang }
export interface Tx { id: string; date: DateStr; kind: TxKind; amount: Satang; // บวกเสมอ ยกเว้น adjust (= ยอดจริง − ยอดในแอพ)
  walletId?: string; toWalletId?: string; fee?: Satang; categoryId?: string; billId?: string;
  incomeKind?: 'salary'|'weekly'|'extra'; refundOf?: string; friendId?: string; splits?: Split[];
  merchant?: string; note?: string; createdAt: string; deleted?: boolean }
export interface Friend { id: string; name: string; accountHints?: string; remindAfterDays: number; remindEveryDays: number; deleted?: boolean }
export interface Bill { id: string; month: string /*YYYY-MM*/; name: string; estimate: Satang; dueDay: number; categoryId?: string; walletId?: string; paidTxId?: string; deleted?: boolean }
export type PendingReason = 'savings15'|'extra_rest'|'leftover_week'|'leftover_month';
export interface PendingTransfer { id: string; key: string; reason: PendingReason; toWalletId: string; fromWalletId?: string; amount: Satang; status: 'pending'|'done'|'cancelled'; txId?: string; createdAt: string }
/** เป้าหมายเงินเก็บ: monthly = ตั้งใจเก็บเดือนละ (0 = ยังไม่กำหนด), walletId = นับจากกระเป๋าไหน (ว่าง = เงินเก็บหลัก), rate = สมมติผลตอบแทน % ต่อปี (ว่าง = เงินฝาก) */
export interface SavingsGoal { id: string; walletId?: string; rate?: number; name: string; target: Satang; monthly: Satang }
export interface Settings { startDate: DateStr; weeklyCeiling: Satang; expectedSalary: Satang; savingsWalletId: string; extraWalletId: string; deductionCaps?: Record<string, Satang>; stockChecked?: Record<string, string[]> | string | null /* คำเตือนหุ้นที่ตรวจแล้ว: อ่านผ่าน checkedOf */; taxInputs?: Record<string, unknown> | string | null /* คำตอบภาษีแยกตามปี: อ่านผ่าน taxInputsOf */; closedDays?: DateStr[] | string | null /* วันที่กดปิดวันแล้ว: อ่านผ่าน closedOf */; categoryBudgets?: Record<string, Satang> | string | null /* งบรายสัปดาห์ต่อหมวดหลัก: อ่านผ่าน budgetsOf */; savingsGoals?: SavingsGoal[] | string | null; savingsGoal?: Omit<SavingsGoal, 'id'> | string | null /* เป้าเดียวของรุ่นก่อน; ทั้งสองอ่านผ่าน goalsOf เท่านั้น */ }
export interface AppState { settings: Settings; overrides: Record<string, Satang> /* 'W:2026-12-27' | 'M:2027-01' */;
  wallets: Wallet[]; categories: Category[]; txs: Tx[]; friends: Friend[]; bills: Bill[]; pending: PendingTransfer[] }
