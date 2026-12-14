import { P2POrder } from '../types/trading';

export type MpesaChannel =
  | 'Send Money'
  | 'Paybill'
  | 'Buy Goods Till'
  | 'Bank to M-Pesa'
  | 'Pochi La Biashara'
  | 'Agent';

export type MpesaDirection = 'INFLOW' | 'OUTFLOW';
export type MpesaStatus = 'VERIFIED' | 'PENDING' | 'FLAGGED';

export interface MpesaTransactionRecord {
  id: string;
  receiptCode: string;
  timestamp: number;
  direction: MpesaDirection;
  channel: MpesaChannel;
  amountKes: number;
  feeKes: number;
  counterpartyName: string;
  counterpartyPhone?: string;
  linkedOrderId?: string;
  status: MpesaStatus;
  balanceAfterKes?: number;
  rawSms?: string;
  note?: string;
}

export interface TrackedAdvertiser {
  merchant: string;
  trackedAt: number;
  baselineBuy: number | null;
  baselineSell: number | null;
  fiat: string;
  tag?: string;
  note?: string;
}

export const MPESA_CHANNELS: MpesaChannel[] = [
  'Send Money',
  'Paybill',
  'Buy Goods Till',
  'Bank to M-Pesa',
  'Pochi La Biashara',
  'Agent',
];

const MPESA_STORAGE_KEY = 'tup_p2p_mpesa_records_v1';
const TRACKED_ADV_STORAGE_KEY = 'tup_p2p_tracked_advertisers_v1';
const MAX_MPESA_RECORDS = 500;
const MAX_TRACKED_ADVERTISERS = 60;

const VALID_CHANNELS = new Set<MpesaChannel>(MPESA_CHANNELS);
const VALID_DIRECTIONS = new Set<MpesaDirection>(['INFLOW', 'OUTFLOW']);
const VALID_STATUSES = new Set<MpesaStatus>(['VERIFIED', 'PENDING', 'FLAGGED']);

/**
 * Safaricom Kenya M-Pesa transaction tariff estimator (KSh).
 * Incoming funds (INFLOW) incur KSh 0 fee on recipient.
 */
export function estimateMpesaFeeKes(
  amountKes: number,
  channel: MpesaChannel = 'Send Money',
  direction: MpesaDirection = 'OUTFLOW'
): number {
  if (!Number.isFinite(amountKes) || amountKes <= 0) return 0;
  if (direction === 'INFLOW') return 0;
  if (channel === 'Buy Goods Till') return 0; // Free for Lipa na M-Pesa Till customer payments

  const amt = Math.round(amountKes);

  if (channel === 'Bank to M-Pesa') {
    if (amt <= 1_000) return 0;
    if (amt <= 10_000) return 28;
    if (amt <= 50_000) return 55;
    if (amt <= 150_000) return 80;
    return 105;
  }

  // Standard Safaricom Send Money / Pochi / Paybill consumer bracket schedule (KSh)
  if (amt <= 100) return 0;
  if (amt <= 500) return 7;
  if (amt <= 1_000) return 13;
  if (amt <= 1_500) return 23;
  if (amt <= 2_500) return 33;
  if (amt <= 3_500) return 53;
  if (amt <= 5_000) return 57;
  if (amt <= 7_500) return 78;
  if (amt <= 10_000) return 90;
  if (amt <= 15_000) return 100;
  if (amt <= 20_000) return 105;
  if (amt <= 250_000) return 108;
  // Multi-tranche transfers above KSh 250,000 M-Pesa single-tx ceiling
  const tranches = Math.ceil(amt / 250_000);
  return tranches * 108;
}

export interface ParsedMpesaSms {
  receiptCode: string;
  direction: MpesaDirection;
  channel: MpesaChannel;
  amountKes: number | null;
  feeKes: number | null;
  balanceAfterKes: number | null;
  counterpartyName: string;
  counterpartyPhone: string;
  parsedFields: number;
}

function parseKesNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, '').trim();
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Deterministic Safaricom M-Pesa confirmation SMS parser.
 * Handles Send Money, Received, Paybill, Buy Goods Till, Pochi, and Bank-to-M-Pesa formats.
 */
export function parseMpesaSms(rawSms: string): ParsedMpesaSms {
  const text = rawSms.replace(/\s+/g, ' ').trim();
  let parsedFields = 0;

  // 1. Receipt Code (e.g., SLK48X92MP Confirmed.)
  const codeMatch =
    text.match(/\b([A-Z0-9]{8,12})\s+Confirmed\b/i) ??
    text.match(/^([A-Z][A-Z0-9]{7,11})\b/i);
  const receiptCode = codeMatch ? codeMatch[1].toUpperCase() : '';
  if (receiptCode) parsedFields++;

  // 2. Direction
  const isReceived = /\b(you have received|received\s+ksh|credited|deposited)\b/i.test(text);
  const direction: MpesaDirection = isReceived ? 'INFLOW' : 'OUTFLOW';

  // 3. Channel detection
  let channel: MpesaChannel = 'Send Money';
  if (/\bfor account\b|\bpaybill\b|\bbusiness number\b/i.test(text)) {
    channel = 'Paybill';
  } else if (/\btill\b|\bpaid to\b/i.test(text) && !/\bfor account\b/i.test(text)) {
    channel = 'Buy Goods Till';
  } else if (/\bpochi\b/i.test(text)) {
    channel = 'Pochi La Biashara';
  } else if (/\b(equity|kcb|ncba|coop|co-operative|absa|stanbic|pesalink|bank)\b/i.test(text)) {
    channel = 'Bank to M-Pesa';
  } else if (/\bagent\b|\bwithdraw\b/i.test(text)) {
    channel = 'Agent';
  }

  // 4. Primary transaction amount (Ksh65,000.00 / KES 65,000)
  const amtMatch =
    text.match(/(?:received|confirmed\.?)\s*(?:ksh|kes)\.?\s*([\d,]+(?:\.\d{1,2})?)/i) ??
    text.match(/\b(?:ksh|kes)\.?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:sent|paid|transferred|received|withdrawn)/i) ??
    text.match(/\b(?:ksh|kes)\.?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const amountKes = parseKesNumber(amtMatch?.[1]);
  if (amountKes !== null && amountKes > 0) parsedFields++;

  // 5. Transaction cost / fee
  const feeMatch = text.match(/transaction\s+cost,?\s*(?:ksh|kes)\.?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const feeKes =
    feeMatch !== null
      ? parseKesNumber(feeMatch[1])
      : amountKes !== null
        ? estimateMpesaFeeKes(amountKes, channel, direction)
        : null;
  if (feeMatch) parsedFields++;

  // 6. New M-Pesa balance
  const balMatch = text.match(/(?:new\s+m-?pesa\s+balance\s+is|balance\s+is)\s*(?:ksh|kes)\.?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const balanceAfterKes = parseKesNumber(balMatch?.[1]);
  if (balanceAfterKes !== null) parsedFields++;

  // 7. Phone number (Kenyan 07xx / 01xx / 2547xx / +2547xx)
  const phoneMatch = text.match(/\b((?:\+?254|0)[17]\d{8})\b/);
  const counterpartyPhone = phoneMatch ? phoneMatch[1] : '';
  if (counterpartyPhone) parsedFields++;

  // 8. Counterparty name
  let counterpartyName = '';
  const nameMatch = isReceived
    ? text.match(/\bfrom\s+([A-Za-z][A-Za-z0-9 &.'-]{1,42}?)(?:\s+(?:\+?254|0)[17]\d{8}|\s+on\s+\d|\.|,|$)/i)
    : text.match(/\b(?:sent to|paid to|transferred to)\s+([A-Za-z][A-Za-z0-9 &.'-]{1,42}?)(?:\s+(?:for account|(?:\+?254|0)[17]\d{8}|on\s+\d)|\.|,|$)/i);
  if (nameMatch?.[1]) {
    counterpartyName = nameMatch[1].trim();
    parsedFields++;
  }

  return {
    receiptCode,
    direction,
    channel,
    amountKes,
    feeKes,
    balanceAfterKes,
    counterpartyName,
    counterpartyPhone,
    parsedFields,
  };
}

export function createSeedMpesaRecords(orders: P2POrder[]): MpesaTransactionRecord[] {
  const now = Date.now();
  const records: MpesaTransactionRecord[] = [
    {
      id: 'MP-901',
      receiptCode: 'SLK48X92MP',
      timestamp: now - 6 * 60_000,
      direction: 'INFLOW',
      channel: 'Send Money',
      amountKes: 194_880,
      feeKes: 0,
      counterpartyName: 'WestlandsPrime',
      counterpartyPhone: '0722481920',
      linkedOrderId: orders.some((o) => o.id === 'P2P-88441') ? 'P2P-88441' : undefined,
      status: 'PENDING',
      balanceAfterKes: 1_842_310,
      note: 'KYC sender verified — awaiting escrow release on P2P-88441.',
    },
    {
      id: 'MP-902',
      receiptCode: 'SLK21P77QW',
      timestamp: now - 4.15 * 3600_000,
      direction: 'INFLOW',
      channel: 'Send Money',
      amountKes: 325_200,
      feeKes: 0,
      counterpartyName: 'EastAfricaCapital',
      counterpartyPhone: '0711904412',
      linkedOrderId: orders.some((o) => o.id === 'P2P-88412') ? 'P2P-88412' : undefined,
      status: 'VERIFIED',
      balanceAfterKes: 1_647_430,
      note: 'Settled 2,500 USDT sale @ KSh 130.08.',
    },
    {
      id: 'MP-903',
      receiptCode: 'SLJ94B18NR',
      timestamp: now - 6.8 * 3600_000,
      direction: 'OUTFLOW',
      channel: 'Send Money',
      amountKes: 155_040,
      feeKes: 108,
      counterpartyName: 'NairobiLiquidity',
      counterpartyPhone: '0708332910',
      status: 'VERIFIED',
      balanceAfterKes: 1_322_230,
      note: 'Earlier 1,200 USDT desk buy rotation @ KSh 129.20.',
    },
    {
      id: 'MP-904',
      receiptCode: 'SLJ72K50EQ',
      timestamp: now - 9.4 * 3600_000,
      direction: 'OUTFLOW',
      channel: 'Bank to M-Pesa',
      amountKes: 250_000,
      feeKes: 105,
      counterpartyName: 'Equity Float Sweep',
      counterpartyPhone: 'Paybill 247247',
      status: 'VERIFIED',
      balanceAfterKes: 1_477_378,
      note: 'Intraday float rebalance from M-Pesa to Equity EazzyBiz.',
    },
  ];
  return records;
}

export function loadMpesaRecords(orders: P2POrder[]): MpesaTransactionRecord[] {
  if (typeof window === 'undefined') return createSeedMpesaRecords(orders);
  try {
    const raw = window.localStorage.getItem(MPESA_STORAGE_KEY);
    if (!raw) return createSeedMpesaRecords(orders);
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return createSeedMpesaRecords(orders);
    const valid = parsed.filter(
      (r): r is MpesaTransactionRecord =>
        Boolean(r) &&
        typeof r === 'object' &&
        typeof r.id === 'string' &&
        typeof r.receiptCode === 'string' &&
        r.receiptCode.trim().length > 0 &&
        Number.isFinite(r.timestamp) &&
        VALID_DIRECTIONS.has(r.direction) &&
        VALID_CHANNELS.has(r.channel) &&
        Number.isFinite(r.amountKes) &&
        r.amountKes >= 0 &&
        Number.isFinite(r.feeKes) &&
        r.feeKes >= 0 &&
        typeof r.counterpartyName === 'string' &&
        VALID_STATUSES.has(r.status)
    );
    return valid.slice(0, MAX_MPESA_RECORDS);
  } catch {
    return createSeedMpesaRecords(orders);
  }
}

export function saveMpesaRecords(records: MpesaTransactionRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MPESA_STORAGE_KEY, JSON.stringify(records.slice(0, MAX_MPESA_RECORDS)));
  } catch {
    // ignore storage quota errors
  }
}

export function createSeedTrackedAdvertisers(): TrackedAdvertiser[] {
  const now = Date.now();
  return [
    {
      merchant: 'SavannahFX_Desk',
      trackedAt: now - 3 * 3600_000,
      baselineBuy: 129.15,
      baselineSell: 130.05,
      fiat: 'KES',
      tag: 'Tier 1 Fast',
      note: 'Consistent tight KSh quotes on M-Pesa & Equity.',
    },
    {
      merchant: 'EastAfricaCapital',
      trackedAt: now - 5 * 3600_000,
      baselineBuy: 129.22,
      baselineSell: 130.08,
      fiat: 'KES',
      tag: 'Deep Float',
      note: 'High max limits suitable for 2K+ USDT cycles.',
    },
  ];
}

export function loadTrackedAdvertisers(): TrackedAdvertiser[] {
  if (typeof window === 'undefined') return createSeedTrackedAdvertisers();
  try {
    const raw = window.localStorage.getItem(TRACKED_ADV_STORAGE_KEY);
    if (!raw) return createSeedTrackedAdvertisers();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return createSeedTrackedAdvertisers();
    return parsed
      .filter(
        (t): t is TrackedAdvertiser =>
          Boolean(t) &&
          typeof t === 'object' &&
          typeof t.merchant === 'string' &&
          t.merchant.trim().length > 0 &&
          Number.isFinite(t.trackedAt)
      )
      .slice(0, MAX_TRACKED_ADVERTISERS);
  } catch {
    return createSeedTrackedAdvertisers();
  }
}

export function saveTrackedAdvertisers(items: TrackedAdvertiser[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      TRACKED_ADV_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_TRACKED_ADVERTISERS))
    );
  } catch {
    // ignore storage quota errors
  }
}
