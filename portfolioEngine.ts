import {
  CryptoPair,
  DisplayCurrency,
  FuturesContractType,
  FuturesPosition,
  ModuleId,
  P2PAd,
  P2POrder,
  SpotHolding,
  StockAsset,
  StockHolding,
  TradeRecord,
} from '../types/trading';
import { calcFuturesPnl } from '../store/useTradingStore';
import { equityFxToUsd, isNseAsset } from './equityFundamentals';
import { KES_PER_USDT, formatPrice, isSameLocalDay } from './format';
import { MpesaTransactionRecord } from './mpesa';

export type FxRateMode = 'reference' | 'p2p_mid' | 'p2p_buy' | 'p2p_sell' | 'custom';

export interface LiveKesRates {
  reference: number;
  p2pBuy: number; // Best price merchant sells USDT to user (user buys USDT)
  p2pSell: number; // Best price merchant buys USDT from user (user sells USDT / cashes out KSh)
  p2pMid: number;
  p2pSpreadKes: number;
  p2pSpreadPct: number;
  custom: number;
}

export type HoldingMarketKind =
  | 'CASH'
  | 'SPOT'
  | 'FUTURES'
  | 'US_STOCK'
  | 'ETF'
  | 'NSE'
  | 'P2P_ESCROW';

export interface UnifiedHoldingRow {
  id: string;
  symbol: string;
  name: string;
  market: HoldingMarketKind;
  marketLabel: string;
  subtitle: string;
  quantity: number;
  qtyUnit: string;
  nativeCurrency: 'USD' | 'KES';
  nativeEntry: number;
  nativeMark: number;
  decimals: number;
  costBasisUsdt: number;
  marketValueUsdt: number; // Equity value contributed to portfolio
  notionalUsdt: number; // Total exposure (leveraged for futures)
  unrealizedPnlUsdt: number;
  unrealizedPct: number;
  dayChangePct: number;
  weightPct: number;
  feesPaidUsdt: number;
  jumpModule: ModuleId;
  // Futures extras
  positionId?: string;
  side?: 'LONG' | 'SHORT';
  leverage?: number;
  contractType?: FuturesContractType;
  liquidationPrice?: number;
  fundingRate8hPct?: number;
}

export interface AllocationSlice {
  key: HoldingMarketKind;
  name: string;
  valueUsdt: number;
  pct: number;
  color: string;
  count: number;
}

export type PnlMarketBucket = 'FUTURES' | 'SPOT' | 'US_STOCK' | 'ETF' | 'NSE' | 'P2P';

export interface MarketPnlRow {
  key: PnlMarketBucket;
  label: string;
  tradeCount: number;
  wins: number;
  losses: number;
  winRate: number;
  grossRealizedUsdt: number;
  feesUsdt: number;
  netRealizedUsdt: number;
  unrealizedUsdt: number;
  totalNetPnlUsdt: number;
  volumeUsdt: number;
}

export interface AssetPnlRow {
  symbol: string;
  market: PnlMarketBucket;
  tradeCount: number;
  wins: number;
  losses: number;
  grossRealizedUsdt: number;
  feesUsdt: number;
  netRealizedUsdt: number;
  unrealizedUsdt: number;
  totalPnlUsdt: number;
  volumeUsdt: number;
  isOpen: boolean;
  jumpModule: ModuleId;
}

export interface PnlCurvePoint {
  index: number;
  label: string;
  timestamp: number;
  grossCum: number;
  netCum: number;
  feeCum: number;
  tradePnl: number;
  symbol: string;
}

export interface PnlAnalyticsSummary {
  scope: 'today' | 'all';
  grossProfitUsdt: number;
  grossLossUsdt: number;
  grossRealizedUsdt: number;
  realizedFeesUsdt: number;
  netRealizedUsdt: number;
  unrealizedUsdt: number;
  combinedNetPnlUsdt: number;
  totalVolumeUsdt: number;
  closedTrades: number;
  totalExecutions: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number;
  avgWinUsdt: number;
  avgLossUsdt: number;
  expectancyUsdt: number;
  bestTradeUsdt: number;
  worstTradeUsdt: number;
  maxDrawdownUsdt: number;
  maxDrawdownPct: number;
  byMarket: MarketPnlRow[];
  byAsset: AssetPnlRow[];
  curve: PnlCurvePoint[];
}

export type FeeCategoryKind =
  | 'COMMISSION'
  | 'FUNDING'
  | 'MPESA'
  | 'WITHDRAWAL'
  | 'STATUTORY'
  | 'PLATFORM'
  | 'OTHER';

export interface CustomFeeEntry {
  id: string;
  timestamp: number;
  category: FeeCategoryKind;
  market: 'FUTURES' | 'SPOT' | 'STOCKS' | 'NSE' | 'P2P' | 'GENERAL';
  symbol: string;
  inputCurrency: 'USDT' | 'KES';
  inputAmount: number;
  note: string;
}

export interface UnifiedFeeRow {
  id: string;
  timestamp: number;
  source: 'TRADE' | 'MPESA' | 'POSITION' | 'CUSTOM';
  category: FeeCategoryKind;
  categoryLabel: string;
  market: string;
  symbol: string;
  amountUsdt: number;
  amountKes: number;
  nativeLabel: string;
  notionalUsdt?: number;
  rateBps?: number;
  note: string;
  customId?: string;
}

export interface FeeBreakdownSlice {
  category: FeeCategoryKind;
  label: string;
  amountUsdt: number;
  pct: number;
  count: number;
  color: string;
}

export interface FeeAnalyticsSummary {
  totalAllInUsdt: number;
  commissionsUsdt: number;
  openPositionFeesUsdt: number;
  estFunding8hUsdt: number;
  estFundingDailyUsdt: number;
  mpesaFeesKes: number;
  mpesaFeesUsdt: number;
  customOtherFeesUsdt: number;
  todayFeesUsdt: number;
  totalNotionalVolumeUsdt: number;
  effectiveCommissionBps: number;
  feeDragPctOfGrossProfit: number;
  breakdown: FeeBreakdownSlice[];
  rows: UnifiedFeeRow[];
}

export const CUSTOM_FEES_STORAGE_KEY = 'tup_custom_fees_v1';
export const FX_RATE_PREF_STORAGE_KEY = 'tup_portfolio_fx_pref_v1';

export const ALLOCATION_COLORS: Record<HoldingMarketKind, string> = {
  CASH: '#F0B90B',
  SPOT: '#38BDF8',
  FUTURES: '#A78BFA',
  US_STOCK: '#60A5FA',
  ETF: '#FBBF24',
  NSE: '#0ECB81',
  P2P_ESCROW: '#FB923C',
};

export const FEE_CATEGORY_META: Record<FeeCategoryKind, { label: string; color: string }> = {
  COMMISSION: { label: 'Trading Commission', color: '#F0B90B' },
  FUNDING: { label: 'Futures Funding', color: '#A78BFA' },
  MPESA: { label: 'M-Pesa Tariff', color: '#0ECB81' },
  WITHDRAWAL: { label: 'Network / Withdrawal', color: '#38BDF8' },
  STATUTORY: { label: 'NSE / Statutory / Tax', color: '#FB923C' },
  PLATFORM: { label: 'Data / Subscription', color: '#60A5FA' },
  OTHER: { label: 'Other Expense', color: '#94A3B8' },
};

function safeNum(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

export function loadCustomFees(): CustomFeeEntry[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(CUSTOM_FEES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is CustomFeeEntry =>
          item &&
          typeof item.id === 'string' &&
          typeof item.inputAmount === 'number' &&
          Number.isFinite(item.inputAmount) &&
          item.inputAmount > 0 &&
          (item.inputCurrency === 'USDT' || item.inputCurrency === 'KES')
      )
      .slice(0, 300);
  } catch {
    return [];
  }
}

export function saveCustomFees(items: CustomFeeEntry[]): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(CUSTOM_FEES_STORAGE_KEY, JSON.stringify(items.slice(0, 300)));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadFxPref(): { mode: FxRateMode; customRate: number } {
  try {
    if (typeof window === 'undefined') return { mode: 'reference', customRate: KES_PER_USDT };
    const raw = window.localStorage.getItem(FX_RATE_PREF_STORAGE_KEY);
    if (!raw) return { mode: 'reference', customRate: KES_PER_USDT };
    const parsed = JSON.parse(raw) as { mode?: FxRateMode; customRate?: number };
    const validModes: FxRateMode[] = ['reference', 'p2p_mid', 'p2p_buy', 'p2p_sell', 'custom'];
    const mode = parsed.mode && validModes.includes(parsed.mode) ? parsed.mode : 'reference';
    const customRate =
      typeof parsed.customRate === 'number' && Number.isFinite(parsed.customRate) && parsed.customRate >= 10 && parsed.customRate <= 500
        ? parsed.customRate
        : KES_PER_USDT;
    return { mode, customRate };
  } catch {
    return { mode: 'reference', customRate: KES_PER_USDT };
  }
}

export function saveFxPref(mode: FxRateMode, customRate: number): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(FX_RATE_PREF_STORAGE_KEY, JSON.stringify({ mode, customRate }));
  } catch {
    // Ignore storage errors
  }
}

export function computeLiveKesRates(p2pAds: P2PAd[], customRate = KES_PER_USDT): LiveKesRates {
  const activeKesUsdt = p2pAds.filter(
    (ad) => ad.asset === 'USDT' && ad.fiat === 'KES' && ad.active !== false && ad.available > 0 && ad.price > 0
  );
  // BUY side = user buys USDT from merchant (lowest price is best)
  const buyPrices = activeKesUsdt.filter((a) => a.side === 'BUY').map((a) => a.price);
  // SELL side = user sells USDT to merchant for KSh (highest price is best)
  const sellPrices = activeKesUsdt.filter((a) => a.side === 'SELL').map((a) => a.price);

  const p2pBuy = buyPrices.length > 0 ? Math.min(...buyPrices) : KES_PER_USDT + 0.85;
  const p2pSell = sellPrices.length > 0 ? Math.max(...sellPrices) : KES_PER_USDT - 0.65;
  const p2pMid = (p2pBuy + p2pSell) / 2;
  const p2pSpreadKes = p2pBuy - p2pSell;
  const p2pSpreadPct = p2pMid > 0 ? (p2pSpreadKes / p2pMid) * 100 : 0;
  const safeCustom = Number.isFinite(customRate) && customRate > 0 ? customRate : KES_PER_USDT;

  return {
    reference: KES_PER_USDT,
    p2pBuy,
    p2pSell,
    p2pMid,
    p2pSpreadKes,
    p2pSpreadPct,
    custom: safeCustom,
  };
}

export function pickActiveKesRate(rates: LiveKesRates, mode: FxRateMode): number {
  switch (mode) {
    case 'p2p_mid':
      return rates.p2pMid;
    case 'p2p_buy':
      return rates.p2pBuy;
    case 'p2p_sell':
      return rates.p2pSell;
    case 'custom':
      return rates.custom;
    case 'reference':
    default:
      return rates.reference;
  }
}

export function formatUsdtVal(
  valUsdt: number,
  opts?: { signed?: boolean; decimals?: number; hide?: boolean; suffix?: boolean; compact?: boolean }
): string {
  if (opts?.hide) return '••••••';
  const v = safeNum(valUsdt);
  const abs = Math.abs(v);
  const dec = opts?.decimals ?? 2;
  const sign = opts?.signed ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : '';
  let body: string;
  if (opts?.compact) {
    if (abs >= 1_000_000) body = `${(abs / 1_000_000).toFixed(2)}M`;
    else if (abs >= 1_000) body = `${(abs / 1_000).toFixed(1)}K`;
    else body = abs.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  } else {
    body = abs.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }
  return opts?.suffix ? `${sign}${body} USDT` : `${sign}$${body}`;
}

export function formatKesVal(
  valUsdt: number,
  kesRate: number,
  opts?: { signed?: boolean; decimals?: number; hide?: boolean; compact?: boolean }
): string {
  if (opts?.hide) return '••••••';
  const converted = safeNum(valUsdt) * safeNum(kesRate, KES_PER_USDT);
  const abs = Math.abs(converted);
  const dec = opts?.decimals ?? 0;
  const sign = opts?.signed
    ? converted > 0
      ? '+'
      : converted < 0
        ? '-'
        : ''
    : converted < 0
      ? '-'
      : '';
  let body: string;
  if (opts?.compact) {
    if (abs >= 1_000_000_000) body = `${(abs / 1_000_000_000).toFixed(2)}B`;
    else if (abs >= 1_000_000) body = `${(abs / 1_000_000).toFixed(2)}M`;
    else if (abs >= 1_000) body = `${(abs / 1_000).toFixed(1)}K`;
    else body = abs.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  } else {
    body = abs.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }
  return `${sign}KSh ${body}`;
}

export function formatDualMoney(
  valUsdt: number,
  kesRate: number,
  primaryCurrency: DisplayCurrency,
  opts?: { signed?: boolean; hide?: boolean; compact?: boolean; usdtDecimals?: number; kesDecimals?: number }
): { primary: string; secondary: string } {
  const usdt = formatUsdtVal(valUsdt, {
    signed: opts?.signed,
    hide: opts?.hide,
    compact: opts?.compact,
    decimals: opts?.usdtDecimals ?? 2,
    suffix: primaryCurrency === 'USDT',
  });
  const kes = formatKesVal(valUsdt, kesRate, {
    signed: opts?.signed,
    hide: opts?.hide,
    compact: opts?.compact,
    decimals: opts?.kesDecimals ?? 0,
  });
  if (primaryCurrency === 'KES') {
    return { primary: kes, secondary: usdt };
  }
  return { primary: usdt, secondary: kes };
}

export function formatNativeQuote(price: number, currency: 'USD' | 'KES', decimals = 2): string {
  if (currency === 'KES') {
    return `KSh ${formatPrice(safeNum(price), decimals)}`;
  }
  return `$${formatPrice(safeNum(price), decimals)}`;
}

// ============================================================================
// 1. UNIFIED CROSS-MARKET HOLDINGS BUILDER
// ============================================================================
export function buildUnifiedHoldings(params: {
  cashUsdt: number;
  useBinanceEquity: boolean;
  spotUsdtTotal: number;
  futuresWalletUsdt: number;
  spotHoldings: SpotHolding[];
  stockHoldings: StockHolding[];
  futuresPositions: FuturesPosition[];
  p2pOrders: P2POrder[];
  cryptoMap: Map<string, CryptoPair>;
  stockMap: Map<string, StockAsset>;
  tradeHistory: TradeRecord[];
}): {
  rows: UnifiedHoldingRow[];
  allocations: AllocationSlice[];
  totalEquityUsdt: number;
  totalNotionalExposureUsdt: number;
  totalCostBasisUsdt: number;
  totalUnrealizedUsdt: number;
  usdExposedUsdt: number;
  kesNativeUsdt: number;
} {
  const {
    cashUsdt,
    useBinanceEquity,
    spotUsdtTotal,
    futuresWalletUsdt,
    spotHoldings,
    stockHoldings,
    futuresPositions,
    p2pOrders,
    cryptoMap,
    stockMap,
    tradeHistory,
  } = params;

  // Map historical fees by symbol so each holding reflects cumulative entry/trade fee spend
  const feeBySymbol = new Map<string, number>();
  for (const t of tradeHistory) {
    if (t.category === 'TRANSFER') continue;
    feeBySymbol.set(t.symbol, (feeBySymbol.get(t.symbol) ?? 0) + safeNum(t.fee));
  }

  const rows: UnifiedHoldingRow[] = [];

  // 1. Cash USDT
  const freeCash = useBinanceEquity ? spotUsdtTotal : cashUsdt;
  if (freeCash > 0.01) {
    rows.push({
      id: 'cash-usdt',
      symbol: 'USDT',
      name: useBinanceEquity ? 'Binance Spot USDT Wallet' : 'Available USDT Cash',
      market: 'CASH',
      marketLabel: 'Cash',
      subtitle: useBinanceEquity ? 'Free + locked spot stablecoin' : 'Liquid margin & buying power',
      quantity: freeCash,
      qtyUnit: 'USDT',
      nativeCurrency: 'USD',
      nativeEntry: 1,
      nativeMark: 1,
      decimals: 2,
      costBasisUsdt: freeCash,
      marketValueUsdt: freeCash,
      notionalUsdt: freeCash,
      unrealizedPnlUsdt: 0,
      unrealizedPct: 0,
      dayChangePct: 0,
      weightPct: 0,
      feesPaidUsdt: 0,
      jumpModule: 'spot',
    });
  }

  // If synced to Binance, also account for unallocated Futures wallet USDT
  if (useBinanceEquity) {
    const lockedMargin = futuresPositions.reduce((s, p) => s + safeNum(p.margin), 0);
    const freeFuturesCash = Math.max(0, futuresWalletUsdt - lockedMargin);
    if (freeFuturesCash > 0.01) {
      rows.push({
        id: 'cash-futures-usdt',
        symbol: 'USDT-M',
        name: 'Binance Futures Free Wallet',
        market: 'CASH',
        marketLabel: 'Cash',
        subtitle: 'Available futures collateral',
        quantity: freeFuturesCash,
        qtyUnit: 'USDT',
        nativeCurrency: 'USD',
        nativeEntry: 1,
        nativeMark: 1,
        decimals: 2,
        costBasisUsdt: freeFuturesCash,
        marketValueUsdt: freeFuturesCash,
        notionalUsdt: freeFuturesCash,
        unrealizedPnlUsdt: 0,
        unrealizedPct: 0,
        dayChangePct: 0,
        weightPct: 0,
        feesPaidUsdt: 0,
        jumpModule: 'futures',
      });
    }
  }

  // 2. Spot Crypto Holdings
  for (const h of spotHoldings) {
    if (h.quantity <= 0) continue;
    const pair = cryptoMap.get(h.symbol);
    const mark = pair?.price ?? h.avgEntry;
    const open24h = pair?.open24h ?? mark;
    const cost = h.quantity * h.avgEntry;
    const val = h.quantity * mark;
    const upl = val - cost;
    const uplPct = cost > 0 ? (upl / cost) * 100 : 0;
    const chg24 = open24h > 0 ? ((mark - open24h) / open24h) * 100 : 0;
    rows.push({
      id: `spot-${h.symbol}`,
      symbol: h.symbol,
      name: h.name,
      market: 'SPOT',
      marketLabel: 'Spot Crypto',
      subtitle: `${h.base} spot wallet`,
      quantity: h.quantity,
      qtyUnit: h.base,
      nativeCurrency: 'USD',
      nativeEntry: h.avgEntry,
      nativeMark: mark,
      decimals: pair?.decimals ?? 2,
      costBasisUsdt: cost,
      marketValueUsdt: val,
      notionalUsdt: val,
      unrealizedPnlUsdt: upl,
      unrealizedPct: uplPct,
      dayChangePct: chg24,
      weightPct: 0,
      feesPaidUsdt: feeBySymbol.get(h.symbol) ?? 0,
      jumpModule: 'spot',
    });
  }

  // 3. Open Futures Positions (USDⓈ-M & COIN-M)
  for (const pos of futuresPositions) {
    const pair = cryptoMap.get(pos.symbol);
    const mark = pair?.price ?? pos.entryPrice;
    const open24h = pair?.open24h ?? mark;
    const { pnl, roePct } = calcFuturesPnl(pos, mark);
    const eqVal = Math.max(0, pos.margin + pnl);
    const chg24 = open24h > 0 ? ((mark - open24h) / open24h) * 100 : 0;
    const cType: FuturesContractType = pos.contractType ?? 'USDS_M';
    const label = pos.contractLabel ?? `${pos.symbol} PERP`;
    rows.push({
      id: `fut-${pos.id}`,
      symbol: pos.symbol,
      name: label,
      market: 'FUTURES',
      marketLabel: cType === 'COIN_M' ? 'COIN-M' : 'USDⓈ-M',
      subtitle: `${pos.side} ${pos.leverage}x · ${pos.marginMode} · Margin $${pos.margin.toFixed(0)}`,
      quantity: pos.quantity,
      qtyUnit: pair?.base ?? pos.symbol.replace('USDT', ''),
      nativeCurrency: 'USD',
      nativeEntry: pos.entryPrice,
      nativeMark: mark,
      decimals: pair?.decimals ?? 2,
      costBasisUsdt: pos.margin,
      marketValueUsdt: eqVal,
      notionalUsdt: pos.notional,
      unrealizedPnlUsdt: pnl,
      unrealizedPct: roePct,
      dayChangePct: chg24,
      weightPct: 0,
      feesPaidUsdt: safeNum(pos.feePaid),
      jumpModule: 'futures',
      positionId: pos.id,
      side: pos.side,
      leverage: pos.leverage,
      contractType: cType,
      liquidationPrice: pos.liquidationPrice,
      fundingRate8hPct: pair ? pair.fundingRate * 100 : 0.01,
    });
  }

  // 4. Stock, ETF & NSE Kenya Holdings (included in demo mode; also shown if user holds any)
  if (!useBinanceEquity) {
    for (const h of stockHoldings) {
      if (h.quantity <= 0) continue;
      const stk = stockMap.get(h.symbol);
      const isNse = isNseAsset(stk);
      const isEtf = !isNse && stk?.assetType === 'ETF';
      const kind: HoldingMarketKind = isNse ? 'NSE' : isEtf ? 'ETF' : 'US_STOCK';
      const fx = equityFxToUsd(stk);
      const markNative = stk?.price ?? h.avgEntry;
      const open24h = stk?.open24h ?? markNative;
      const costUsdt = h.quantity * h.avgEntry * fx;
      const valUsdt = h.quantity * markNative * fx;
      const uplUsdt = valUsdt - costUsdt;
      const uplPct = costUsdt > 0 ? (uplUsdt / costUsdt) * 100 : 0;
      const chg24 = open24h > 0 ? ((markNative - open24h) / open24h) * 100 : 0;
      rows.push({
        id: `stk-${h.symbol}`,
        symbol: h.symbol,
        name: h.name,
        market: kind,
        marketLabel: isNse ? 'NSE Kenya' : isEtf ? 'US ETF' : 'US Stock',
        subtitle: `${stk?.exchange ?? (isNse ? 'NSE' : 'NASDAQ')} · ${stk?.sector ?? 'Equity'}`,
        quantity: h.quantity,
        qtyUnit: 'sh',
        nativeCurrency: isNse ? 'KES' : 'USD',
        nativeEntry: h.avgEntry,
        nativeMark: markNative,
        decimals: 2,
        costBasisUsdt: costUsdt,
        marketValueUsdt: valUsdt,
        notionalUsdt: valUsdt,
        unrealizedPnlUsdt: uplUsdt,
        unrealizedPct: uplPct,
        dayChangePct: chg24,
        weightPct: 0,
        feesPaidUsdt: feeBySymbol.get(h.symbol) ?? 0,
        jumpModule: 'stocks',
      });
    }
  }

  // 5. Active P2P Orders in Escrow (tracked separately so traders never lose sight of locked float)
  const activeP2p = p2pOrders.filter(
    (o) => o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_RELEASE' || o.status === 'DISPUTED'
  );
  for (const o of activeP2p) {
    const assetUsdtPrice =
      o.asset === 'USDT' ? 1 : cryptoMap.get(`${o.asset}USDT`)?.price ?? 1;
    const valUsdt = o.cryptoAmount * assetUsdtPrice;
    rows.push({
      id: `p2p-${o.id}`,
      symbol: `${o.asset}/${o.fiat}`,
      name: `P2P Escrow · ${o.merchant}`,
      market: 'P2P_ESCROW',
      marketLabel: 'P2P Escrow',
      subtitle: `${o.side} · ${o.paymentMethod} · ${o.status.replace('_', ' ')}`,
      quantity: o.cryptoAmount,
      qtyUnit: o.asset,
      nativeCurrency: o.fiat === 'KES' ? 'KES' : 'USD',
      nativeEntry: o.price,
      nativeMark: o.price,
      decimals: 2,
      costBasisUsdt: valUsdt,
      marketValueUsdt: valUsdt,
      notionalUsdt: valUsdt,
      unrealizedPnlUsdt: safeNum(o.spreadProfitUsdt),
      unrealizedPct: valUsdt > 0 ? (safeNum(o.spreadProfitUsdt) / valUsdt) * 100 : 0,
      dayChangePct: 0,
      weightPct: 0,
      feesPaidUsdt: 0,
      jumpModule: 'p2p',
    });
  }

  const totalEquityUsdt = rows
    .filter((r) => r.market !== 'P2P_ESCROW')
    .reduce((s, r) => s + r.marketValueUsdt, 0);
  const weightDenom = Math.max(
    1,
    rows.reduce((s, r) => s + r.marketValueUsdt, 0)
  );

  for (const r of rows) {
    r.weightPct = (r.marketValueUsdt / weightDenom) * 100;
  }

  // Allocation breakdown slices
  const bucketDefs: Array<{ key: HoldingMarketKind; name: string }> = [
    { key: 'CASH', name: 'Cash USDT' },
    { key: 'SPOT', name: 'Spot Crypto' },
    { key: 'FUTURES', name: 'Futures Equity' },
    { key: 'US_STOCK', name: 'US Stocks' },
    { key: 'ETF', name: 'US ETFs' },
    { key: 'NSE', name: 'NSE Kenya (KSh)' },
    { key: 'P2P_ESCROW', name: 'P2P Escrow' },
  ];

  const allocations: AllocationSlice[] = bucketDefs
    .map((b) => {
      const subset = rows.filter((r) => r.market === b.key);
      const val = subset.reduce((s, r) => s + r.marketValueUsdt, 0);
      return {
        key: b.key,
        name: b.name,
        valueUsdt: val,
        pct: (val / weightDenom) * 100,
        color: ALLOCATION_COLORS[b.key],
        count: subset.length,
      };
    })
    .filter((a) => a.valueUsdt > 0.01);

  const totalNotionalExposureUsdt = rows.reduce((s, r) => s + r.notionalUsdt, 0);
  const totalCostBasisUsdt = rows
    .filter((r) => r.market !== 'P2P_ESCROW')
    .reduce((s, r) => s + r.costBasisUsdt, 0);
  const totalUnrealizedUsdt = rows
    .filter((r) => r.market !== 'P2P_ESCROW')
    .reduce((s, r) => s + r.unrealizedPnlUsdt, 0);

  const kesNativeUsdt = rows
    .filter((r) => r.market === 'NSE')
    .reduce((s, r) => s + r.marketValueUsdt, 0);
  const usdExposedUsdt = Math.max(0, totalEquityUsdt - kesNativeUsdt);

  return {
    rows,
    allocations,
    totalEquityUsdt,
    totalNotionalExposureUsdt,
    totalCostBasisUsdt,
    totalUnrealizedUsdt,
    usdExposedUsdt,
    kesNativeUsdt,
  };
}

// ============================================================================
// 2. REALIZED & UNREALIZED P/L ANALYTICS ENGINE
// ============================================================================
function resolveTradeBucket(t: TradeRecord, stockMap: Map<string, StockAsset>): PnlMarketBucket {
  if (t.category === 'FUTURES') return 'FUTURES';
  if (t.category === 'SPOT') return 'SPOT';
  if (t.category === 'P2P') return 'P2P';
  if (t.category === 'STOCKS') {
    const stk = stockMap.get(t.symbol);
    if (isNseAsset(stk)) return 'NSE';
    if (stk?.assetType === 'ETF') return 'ETF';
    return 'US_STOCK';
  }
  return 'SPOT';
}

function bucketToJumpModule(b: PnlMarketBucket): ModuleId {
  if (b === 'FUTURES') return 'futures';
  if (b === 'SPOT') return 'spot';
  if (b === 'P2P') return 'p2p';
  return 'stocks';
}

export function buildPnlAnalytics(params: {
  scope: 'today' | 'all';
  tradeHistory: TradeRecord[];
  holdings: UnifiedHoldingRow[];
  stockMap: Map<string, StockAsset>;
  isAccountSyncedToBinance: boolean;
  totalEquityUsdt: number;
}): PnlAnalyticsSummary {
  const { scope, tradeHistory, holdings, stockMap, isAccountSyncedToBinance, totalEquityUsdt } =
    params;

  const nowRef = Date.now();
  const scopedTrades = tradeHistory.filter((t) => {
    if (t.category === 'TRANSFER') return false;
    if (scope === 'all') return true;
    return (
      isSameLocalDay(t.timestamp, nowRef) ||
      (t.isToday && nowRef - t.timestamp < 24 * 3600_000 && !isAccountSyncedToBinance)
    );
  });

  // Note: In tradeHistory, realizedPnl is settled trade PnL and fee is tracked separately per fill.
  // Gross profit/loss reflects settled wins/losses before fee drag so the bridge is crystal clear.
  const grossProfitUsdt = scopedTrades
    .filter((t) => t.realizedPnl > 0)
    .reduce((s, t) => s + safeNum(t.realizedPnl), 0);
  const grossLossUsdt = Math.abs(
    scopedTrades
      .filter((t) => t.realizedPnl < 0)
      .reduce((s, t) => s + safeNum(t.realizedPnl), 0)
  );
  const grossRealizedUsdt = grossProfitUsdt - grossLossUsdt;
  const realizedFeesUsdt = scopedTrades.reduce((s, t) => s + safeNum(t.fee), 0);
  const netRealizedUsdt = grossRealizedUsdt - realizedFeesUsdt;
  const totalVolumeUsdt = scopedTrades.reduce((s, t) => s + safeNum(t.notional), 0);

  const openHoldings = holdings.filter((h) => h.market !== 'CASH' && h.market !== 'P2P_ESCROW');
  const unrealizedUsdt = openHoldings.reduce((s, h) => s + safeNum(h.unrealizedPnlUsdt), 0);
  const combinedNetPnlUsdt = netRealizedUsdt + unrealizedUsdt;

  const winsList = scopedTrades.filter((t) => t.outcome === 'WIN');
  const lossesList = scopedTrades.filter((t) => t.outcome === 'LOSS');
  const wins = winsList.length;
  const losses = lossesList.length;
  const closedTrades = wins + losses;
  const winRate = closedTrades > 0 ? (wins / closedTrades) * 100 : 0;
  const profitFactor =
    grossLossUsdt > 0 ? grossProfitUsdt / grossLossUsdt : grossProfitUsdt > 0 ? 9.99 : 0;
  const avgWinUsdt = wins > 0 ? grossProfitUsdt / wins : 0;
  const avgLossUsdt = losses > 0 ? grossLossUsdt / losses : 0;
  const expectancyUsdt = closedTrades > 0 ? netRealizedUsdt / closedTrades : 0;

  const closedAll = scopedTrades.filter((t) => t.outcome === 'WIN' || t.outcome === 'LOSS');
  const bestTradeUsdt = closedAll.reduce((m, t) => Math.max(m, safeNum(t.realizedPnl)), 0);
  const worstTradeUsdt = closedAll.reduce((m, t) => Math.min(m, safeNum(t.realizedPnl)), 0);

  // Cumulative P/L & Fee curve + Max Drawdown
  const chronological = [...scopedTrades].sort((a, b) => a.timestamp - b.timestamp);
  let grossCum = 0;
  let feeCum = 0;
  let peakNet = 0;
  let maxDd = 0;

  const curve: PnlCurvePoint[] = chronological.map((t, i) => {
    grossCum += safeNum(t.realizedPnl);
    feeCum += safeNum(t.fee);
    const netCum = grossCum - feeCum;
    if (netCum > peakNet) peakNet = netCum;
    const dd = peakNet - netCum;
    if (dd > maxDd) maxDd = dd;
    const d = new Date(t.timestamp);
    const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return {
      index: i + 1,
      label,
      timestamp: t.timestamp,
      grossCum: Number(grossCum.toFixed(2)),
      netCum: Number(netCum.toFixed(2)),
      feeCum: Number(feeCum.toFixed(2)),
      tradePnl: Number(safeNum(t.realizedPnl).toFixed(2)),
      symbol: t.symbol,
    };
  });

  const maxDrawdownPct =
    totalEquityUsdt > 0 ? (maxDd / Math.max(1, totalEquityUsdt)) * 100 : 0;

  // By-Market Breakdown
  const buckets: Array<{ key: PnlMarketBucket; label: string }> = [
    { key: 'FUTURES', label: 'Futures' },
    { key: 'SPOT', label: 'Spot Crypto' },
    { key: 'US_STOCK', label: 'US Stocks' },
    { key: 'ETF', label: 'US ETFs' },
    { key: 'NSE', label: 'NSE Kenya' },
    { key: 'P2P', label: 'P2P Desk' },
  ];

  const byMarket: MarketPnlRow[] = buckets.map(({ key, label }) => {
    const tList = scopedTrades.filter((t) => resolveTradeBucket(t, stockMap) === key);
    const w = tList.filter((t) => t.outcome === 'WIN').length;
    const l = tList.filter((t) => t.outcome === 'LOSS').length;
    const gr = tList.reduce((s, t) => s + safeNum(t.realizedPnl), 0);
    const fe = tList.reduce((s, t) => s + safeNum(t.fee), 0);
    const nr = gr - fe;
    const vol = tList.reduce((s, t) => s + safeNum(t.notional), 0);
    const unr =
      key === 'P2P'
        ? holdings
            .filter((h) => h.market === 'P2P_ESCROW')
            .reduce((s, h) => s + safeNum(h.unrealizedPnlUsdt), 0)
        : openHoldings
            .filter((h) => h.market === key)
            .reduce((s, h) => s + safeNum(h.unrealizedPnlUsdt), 0);
    return {
      key,
      label,
      tradeCount: tList.length,
      wins: w,
      losses: l,
      winRate: w + l > 0 ? (w / (w + l)) * 100 : 0,
      grossRealizedUsdt: gr,
      feesUsdt: fe,
      netRealizedUsdt: nr,
      unrealizedUsdt: unr,
      totalNetPnlUsdt: nr + unr,
      volumeUsdt: vol,
    };
  });

  // Per-Asset Attribution (combines realized trades + open holdings)
  const assetMap = new Map<string, AssetPnlRow>();
  for (const t of scopedTrades) {
    const bucket = resolveTradeBucket(t, stockMap);
    const key = `${t.symbol}__${bucket}`;
    const existing = assetMap.get(key) ?? {
      symbol: t.symbol,
      market: bucket,
      tradeCount: 0,
      wins: 0,
      losses: 0,
      grossRealizedUsdt: 0,
      feesUsdt: 0,
      netRealizedUsdt: 0,
      unrealizedUsdt: 0,
      totalPnlUsdt: 0,
      volumeUsdt: 0,
      isOpen: false,
      jumpModule: bucketToJumpModule(bucket),
    };
    existing.tradeCount += 1;
    if (t.outcome === 'WIN') existing.wins += 1;
    if (t.outcome === 'LOSS') existing.losses += 1;
    existing.grossRealizedUsdt += safeNum(t.realizedPnl);
    existing.feesUsdt += safeNum(t.fee);
    existing.netRealizedUsdt = existing.grossRealizedUsdt - existing.feesUsdt;
    existing.volumeUsdt += safeNum(t.notional);
    existing.totalPnlUsdt = existing.netRealizedUsdt + existing.unrealizedUsdt;
    assetMap.set(key, existing);
  }

  for (const h of openHoldings) {
    const bucket = h.market as PnlMarketBucket;
    const key = `${h.symbol}__${bucket}`;
    const existing = assetMap.get(key) ?? {
      symbol: h.symbol,
      market: bucket,
      tradeCount: 0,
      wins: 0,
      losses: 0,
      grossRealizedUsdt: 0,
      feesUsdt: 0,
      netRealizedUsdt: 0,
      unrealizedUsdt: 0,
      totalPnlUsdt: 0,
      volumeUsdt: 0,
      isOpen: true,
      jumpModule: h.jumpModule,
    };
    existing.isOpen = true;
    existing.unrealizedUsdt += safeNum(h.unrealizedPnlUsdt);
    existing.totalPnlUsdt = existing.netRealizedUsdt + existing.unrealizedUsdt;
    assetMap.set(key, existing);
  }

  const byAsset = Array.from(assetMap.values()).sort(
    (a, b) => Math.abs(b.totalPnlUsdt) - Math.abs(a.totalPnlUsdt)
  );

  return {
    scope,
    grossProfitUsdt,
    grossLossUsdt,
    grossRealizedUsdt,
    realizedFeesUsdt,
    netRealizedUsdt,
    unrealizedUsdt,
    combinedNetPnlUsdt,
    totalVolumeUsdt,
    closedTrades,
    totalExecutions: scopedTrades.length,
    wins,
    losses,
    winRate,
    profitFactor,
    avgWinUsdt,
    avgLossUsdt,
    expectancyUsdt,
    bestTradeUsdt,
    worstTradeUsdt,
    maxDrawdownUsdt: maxDd,
    maxDrawdownPct,
    byMarket,
    byAsset,
    curve,
  };
}

// ============================================================================
// 3. COMMISSION, M-PESA & OTHER FEES ENGINE
// ============================================================================
export function buildFeeAnalytics(params: {
  tradeHistory: TradeRecord[];
  futuresPositions: FuturesPosition[];
  cryptoMap: Map<string, CryptoPair>;
  stockMap: Map<string, StockAsset>;
  mpesaRecords: MpesaTransactionRecord[];
  customFees: CustomFeeEntry[];
  kesRate: number;
}): FeeAnalyticsSummary {
  const {
    tradeHistory,
    futuresPositions,
    cryptoMap,
    stockMap,
    mpesaRecords,
    customFees,
    kesRate,
  } = params;

  const rate = safeNum(kesRate, KES_PER_USDT);
  const rows: UnifiedFeeRow[] = [];
  const nowRef = Date.now();

  let commissionsUsdt = 0;
  let totalNotionalVolumeUsdt = 0;
  let grossProfitAll = 0;
  let todayFeesUsdt = 0;

  // 1. Trading Commissions from trade ledger
  for (const t of tradeHistory) {
    if (t.realizedPnl > 0 && t.category !== 'TRANSFER') {
      grossProfitAll += safeNum(t.realizedPnl);
    }
    if (t.category !== 'TRANSFER') {
      totalNotionalVolumeUsdt += safeNum(t.notional);
    }
    const fee = safeNum(t.fee);
    if (fee <= 0) continue;

    const stk = t.category === 'STOCKS' ? stockMap.get(t.symbol) : undefined;
    const isNse = Boolean(stk && isNseAsset(stk));
    const cat: FeeCategoryKind =
      t.category === 'TRANSFER'
        ? 'WITHDRAWAL'
        : isNse
          ? 'STATUTORY'
          : 'COMMISSION';

    commissionsUsdt += fee;
    if (isSameLocalDay(t.timestamp, nowRef)) todayFeesUsdt += fee;

    const bps = t.notional > 0 ? (fee / t.notional) * 10_000 : undefined;
    rows.push({
      id: `tfee-${t.id}`,
      timestamp: t.timestamp,
      source: 'TRADE',
      category: cat,
      categoryLabel: FEE_CATEGORY_META[cat].label,
      market: isNse ? 'NSE' : t.category,
      symbol: t.symbol,
      amountUsdt: fee,
      amountKes: fee * rate,
      nativeLabel: `$${fee.toFixed(2)}`,
      notionalUsdt: t.notional,
      rateBps: bps,
      note: t.note ?? `${t.side} execution commission`,
    });
  }

  // 2. Open Futures Positions — Entry fee tracking & live 8h / Daily Funding Rate estimate
  let openPositionFeesUsdt = 0;
  let estFunding8hUsdt = 0;
  for (const pos of futuresPositions) {
    openPositionFeesUsdt += safeNum(pos.feePaid);
    const pair = cryptoMap.get(pos.symbol);
    const fRate = pair?.fundingRate ?? 0.0001;
    // Positive funding: LONG pays SHORT. Negative funding: SHORT pays LONG.
    const signedCost = pos.side === 'LONG' ? pos.notional * fRate : -pos.notional * fRate;
    estFunding8hUsdt += signedCost;
  }
  const estFundingDailyUsdt = estFunding8hUsdt * 3;

  // 3. M-Pesa Transaction Tariffs from P2P M-Pesa Ledger
  let mpesaFeesKes = 0;
  for (const rec of mpesaRecords) {
    const feeKes = safeNum(rec.feeKes);
    if (feeKes <= 0) continue;
    mpesaFeesKes += feeKes;
    const feeUsdt = feeKes / rate;
    if (isSameLocalDay(rec.timestamp, nowRef)) todayFeesUsdt += feeUsdt;
    rows.push({
      id: `mfee-${rec.id}`,
      timestamp: rec.timestamp,
      source: 'MPESA',
      category: 'MPESA',
      categoryLabel: FEE_CATEGORY_META.MPESA.label,
      market: 'P2P',
      symbol: 'USDT/KES',
      amountUsdt: feeUsdt,
      amountKes: feeKes,
      nativeLabel: `KSh ${feeKes.toFixed(0)}`,
      notionalUsdt: safeNum(rec.amountKes) / rate,
      rateBps: rec.amountKes > 0 ? (feeKes / rec.amountKes) * 10_000 : undefined,
      note: `${rec.channel} · Ref ${rec.receiptCode} (${rec.counterpartyName})`,
    });
  }
  const mpesaFeesUsdt = mpesaFeesKes / rate;

  // 4. User-Logged Custom / Other Fees
  let customOtherFeesUsdt = 0;
  for (const c of customFees) {
    const amtUsdt = c.inputCurrency === 'KES' ? c.inputAmount / rate : c.inputAmount;
    const amtKes = c.inputCurrency === 'KES' ? c.inputAmount : c.inputAmount * rate;
    customOtherFeesUsdt += amtUsdt;
    if (isSameLocalDay(c.timestamp, nowRef)) todayFeesUsdt += amtUsdt;
    rows.push({
      id: `cfee-${c.id}`,
      timestamp: c.timestamp,
      source: 'CUSTOM',
      category: c.category,
      categoryLabel: FEE_CATEGORY_META[c.category].label,
      market: c.market,
      symbol: c.symbol || 'ACCT',
      amountUsdt: amtUsdt,
      amountKes: amtKes,
      nativeLabel:
        c.inputCurrency === 'KES'
          ? `KSh ${c.inputAmount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
          : `$${c.inputAmount.toFixed(2)}`,
      note: c.note || 'Logged fee / expense',
      customId: c.id,
    });
  }

  rows.sort((a, b) => b.timestamp - a.timestamp);

  const totalAllInUsdt = commissionsUsdt + mpesaFeesUsdt + customOtherFeesUsdt;
  const effectiveCommissionBps =
    totalNotionalVolumeUsdt > 0 ? (commissionsUsdt / totalNotionalVolumeUsdt) * 10_000 : 0;
  const feeDragPctOfGrossProfit =
    grossProfitAll > 0 ? (totalAllInUsdt / grossProfitAll) * 100 : 0;

  // Category aggregation for charts
  const catOrder: FeeCategoryKind[] = [
    'COMMISSION',
    'MPESA',
    'FUNDING',
    'WITHDRAWAL',
    'STATUTORY',
    'PLATFORM',
    'OTHER',
  ];
  const denom = Math.max(0.0001, totalAllInUsdt);
  const breakdown: FeeBreakdownSlice[] = catOrder
    .map((cat) => {
      const subset = rows.filter((r) => r.category === cat);
      const sum = subset.reduce((s, r) => s + r.amountUsdt, 0);
      return {
        category: cat,
        label: FEE_CATEGORY_META[cat].label,
        amountUsdt: sum,
        pct: totalAllInUsdt > 0 ? (sum / denom) * 100 : 0,
        count: subset.length,
        color: FEE_CATEGORY_META[cat].color,
      };
    })
    .filter((s) => s.amountUsdt > 0);

  return {
    totalAllInUsdt,
    commissionsUsdt,
    openPositionFeesUsdt,
    estFunding8hUsdt,
    estFundingDailyUsdt,
    mpesaFeesKes,
    mpesaFeesUsdt,
    customOtherFeesUsdt,
    todayFeesUsdt,
    totalNotionalVolumeUsdt,
    effectiveCommissionBps,
    feeDragPctOfGrossProfit,
    breakdown,
    rows,
  };
}
