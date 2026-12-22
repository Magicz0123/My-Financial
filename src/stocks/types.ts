import type { DateStr } from '../core/types';

/** Decimal string exactly as on the slip, e.g. '0.0153334'. Validate with parseDec. */
export type Dec = string;
export type Market = 'US' | 'TH';
/** Exact fraction: d > 0, always reduced. */
export interface Q { n: bigint; d: bigint }

export type StockEventKind = 'fx_buy' | 'fx_sell' | 'deposit' | 'withdraw' | 'buy' | 'sell' | 'dividend' | 'split' | 'free_share';

export interface StockEvent {
  id: string; date: DateStr; kind: StockEventKind;
  market?: Market;
  symbol?: string; // 'NASDAQ:AAPL' | 'PTT'
  shares?: Dec; price?: Dec;
  amount?: Dec; // buy/sell: trade value BEFORE fees (shares × price as charged) in the trade currency, if the slip shows it; fees are separate
  thb?: Dec; usd?: Dec;
  rate?: Dec; // THB per 1 USD
  rateSource?: 'slip' | 'daily';
  commission?: Dec; vat?: Dec; otherFee?: Dec; feeCurrency?: 'USD' | 'THB'; promoFree?: boolean;
  gross?: Dec; whtRate?: Dec /* '0.15' */; wht?: Dec; net?: Dec; companyTaxRate?: Dec;
  ratioFrom?: Dec; ratioTo?: Dec;
  walletId?: string; orderRef?: string; estimated?: boolean; note?: string;
  createdAt: string; deleted?: boolean;
}

export interface InboxItem {
  id: string; createdAt: string;
  status: 'review' | 'confirmed' | 'discarded';
  draft: Partial<StockEvent>;
  warnings: string[];
  imageHash: string;
}
