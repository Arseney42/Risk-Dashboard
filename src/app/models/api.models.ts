export interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; }

export interface NewsEvent {
  type: number | string;
  securityId: string;
  isin?: string;
  message?: string;
  quantity?: number;
  dateTime: string;
  aiSentiment?: number;
}

export interface SecurityInfo {
  securityId: string;
  shortName: string;
  decimals: number;
  priceStep: number;
  board: number;
  fullName?: string;
  lot?: number;
}

export interface FinRezRecord {
  br: number; ta: string; dn: string;
  rz: number; cm: number; mr: number; mru: number;
  dd: number; tf: number; af: number;
}

export interface NewsEvent {
  type: number | string;
  securityId: string;
  isin?: string;
  message?: string;
  description?: string;
  quantity?: number;
  dateTime: string;
  url?: string;
  aiSentiment?: number;
  category?: 'exchange' | 'issuer' | 'market' | 'other';
}