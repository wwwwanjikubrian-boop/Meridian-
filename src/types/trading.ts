export type ModuleId =
  | 'overview'
  | 'terminal'
  | 'operations'
  | 'autopilot'
  | 'suite'
  | 'futures'
  | 'spot'
  | 'stocks'
  | 'p2p'
  | 'ai'
  | 'calendar'
  | 'journal'
  | 'finance'
  | 'security'
  | 'architecture'
  | 'roadmap'
  | 'binance'
  | 'launch'
  | 'comms';

export type TradingMode = 'DEMO' | 'LIVE';

export type DisplayCurrency = 'USDT' | 'USD' | 'KES';

export type Timeframe = '1m' | '3m' | '5m' | '15m' | '30m' | '1H' | '4H' | '1D';

export interface Candle {
  time: number;
  closeTime?: number;
  label: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume?: number;
  tradesCount?: number;
  takerBuyVolume?: number;
}

export interface CryptoPair {
  symbol: string; // e.g., BTCUSDT
  base: string; // BTC
  quote: string; // USDT
  name: string;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  volume24h: number; // in quote USDT
  fundingRate: number; // e.g., 0.00012 (0.012%)
  openInterest: number; // in USDT
  decimals: number;
  volatility: number;
  candles: Candle[];
  binanceSymbol: string;
}

export type StockSector =
  | 'Technology'
  | 'Semiconductors'
  | 'Consumer'
  | 'ETF'
  | 'Fintech'
  | 'Healthcare'
  | 'Banking'
  | 'Telecom'
  | 'Energy'
  | 'Industrials';

export type EquityMarket = 'US' | 'NSE';
export type EquityCurrency = 'USD' | 'KES';

export interface StockAsset {
  symbol: string;
  name: string;
  assetType: 'STOCK' | 'ETF';
  market?: EquityMarket; // defaults to 'US'
  currency?: EquityCurrency; // defaults to 'USD'
  exchange: 'NASDAQ' | 'NYSE' | 'NYSE Arca' | 'NSE';
  sector: StockSector;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  marketCap: string;
  peRatio: string;
  dividendYield: number; // annual % e.g. 1.22
  beta: number;
  expenseRatio?: string; // ETFs only
  analystRating: 'Strong Buy' | 'Buy' | 'Hold' | 'Sell';
  analystTarget: number;
  high52w: number;
  low52w: number;
  volatility: number;
  candles: Candle[];
}

export type FuturesContractType = 'USDS_M' | 'COIN_M';

export interface FuturesPosition {
  id: string;
  symbol: string;
  contractType?: FuturesContractType; // defaults to 'USDS_M'
  contractLabel?: string; // e.g., 'BTCUSDT PERP' or 'BTCUSD_PERP'
  contractSizeUsd?: number; // COIN-M multiplier: $100 BTC, $10 alts
  contracts?: number; // COIN-M contract count
  collateralAsset?: string; // 'USDT' for USDS-M, base coin for COIN-M
  side: 'LONG' | 'SHORT';
  marginMode: 'ISOLATED' | 'CROSS';
  leverage: number;
  entryPrice: number;
  margin: number; // USDT collateral value (USD equiv for COIN-M)
  quantity: number; // base asset qty
  notional: number; // margin * leverage (USD)
  liquidationPrice: number;
  takeProfit?: number;
  stopLoss?: number;
  openedAt: number;
  feePaid: number;
}

export interface SpotHolding {
  base: string;
  symbol: string;
  name: string;
  quantity: number;
  avgEntry: number;
}

export interface StockHolding {
  symbol: string;
  name: string;
  quantity: number;
  avgEntry: number;
}

export type FiatCurrency = 'KES' | 'USD' | 'NGN' | 'EUR' | 'UGX';

export interface P2PAd {
  id: string;
  merchant: string;
  verified: boolean;
  tradesCount: number;
  completionRate: number;
  avgReleaseMin: number;
  side: 'BUY' | 'SELL'; // From user's perspective: BUY means user buys crypto from merchant
  asset: 'USDT' | 'BTC' | 'ETH' | 'BNB';
  fiat: FiatCurrency;
  price: number;
  available: number;
  minLimit: number; // in fiat
  maxLimit: number; // in fiat
  paymentMethods: string[];
  isMine?: boolean;
  active?: boolean;
  marginPct?: number;
  pricingType?: 'FIXED' | 'FLOATING';
  paymentWindowMin?: number;
  terms?: string;
}

export interface P2POrder {
  id: string;
  adId: string;
  merchant: string;
  side: 'BUY' | 'SELL';
  asset: 'USDT' | 'BTC' | 'ETH' | 'BNB';
  fiat: FiatCurrency;
  price: number;
  fiatAmount: number;
  cryptoAmount: number;
  paymentMethod: string;
  status: 'PENDING_PAYMENT' | 'ESCROW_RELEASE' | 'COMPLETED' | 'CANCELLED' | 'DISPUTED';
  createdAt: number;
  spreadProfitUsdt: number;
  paymentRef?: string;
  expiresAt?: number;
  buyerPaidAt?: number;
  settledAt?: number;
  counterpartyNote?: string;
  disputeReason?: string;
}

export type TradeCategory = 'FUTURES' | 'SPOT' | 'STOCKS' | 'P2P' | 'TRANSFER';

export interface TradeRecord {
  id: string;
  timestamp: number;
  category: TradeCategory;
  symbol: string;
  side: 'LONG' | 'SHORT' | 'BUY' | 'SELL' | 'DEPOSIT' | 'WITHDRAW';
  quantity: number;
  entryPrice: number;
  exitPrice?: number;
  leverage?: number;
  notional: number;
  fee: number;
  realizedPnl: number; // 0 for opening or transfer
  outcome: 'WIN' | 'LOSS' | 'NEUTRAL';
  note?: string;
  isToday: boolean;
  env?: 'demo' | 'testnet' | 'mainnet';
  source?: 'BINANCE' | 'LOCAL';
  orderId?: string;
}

export interface PerfPoint {
  time: number;
  label: string;
  equity: number;
  realizedCum: number;
  unrealized: number;
  netPnl: number;
  hourlyPnl: number;
  trades: number;
}

export interface AISignal {
  id: string;
  symbol: string;
  name: string;
  market: 'FUTURES' | 'SPOT' | 'STOCKS' | 'P2P';
  direction: 'LONG' | 'SHORT' | 'BUY' | 'ARBITRAGE';
  pattern: string;
  confidence: number; // 0-100 computed deterministically from indicator confluence
  currentPrice: number;
  entryPrice: number;
  targetPrice: number;
  stopLoss: number;
  riskReward: number;
  rsi: number;
  macdHist: number;
  emaTrend: 'Bullish' | 'Bearish' | 'Neutral';
  atrPct: number;
  timeframe: string;
  rationale: string[];
  detectedAt: number;
  suggestedLeverage?: number;
  decimals: number;
}

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  tone: 'success' | 'error' | 'info';
}

export interface FuturesRiskSettings {
  maxLeverage: number;
  maxRiskPerTradePct: number;
  dailyLossLimitUsdt: number;
  maxOpenPositions: number;
  enforceGuardrails: boolean;
  lockOnDailyLimit: boolean;
}

export type CryptoCategory = 'Layer 1' | 'Layer 2' | 'DeFi' | 'Payments' | 'Meme';

export interface SpotPriceAlert {
  id: string;
  symbol: string;
  condition: 'ABOVE' | 'BELOW';
  targetPrice: number;
  note?: string;
  status: 'ACTIVE' | 'TRIGGERED';
  createdAt: number;
  triggeredAt?: number;
}

export interface TrackedSpotSignal {
  id: string;
  symbol: string;
  pattern: string;
  verdict: 'Strong Buy' | 'Buy' | 'Sell' | 'Strong Sell';
  timeframe: string;
  entryPrice: number;
  targetPrice: number;
  stopLoss: number;
  capturedAt: number;
  status: 'ACTIVE' | 'TARGET_HIT' | 'STOPPED';
}

export interface StockPriceAlert {
  id: string;
  symbol: string;
  condition: 'ABOVE' | 'BELOW';
  targetPrice: number;
  note?: string;
  status: 'ACTIVE' | 'TRIGGERED';
  createdAt: number;
  triggeredAt?: number;
}

export type JournalOutcome = 'WIN' | 'LOSS' | 'BREAKEVEN' | 'OPEN';
export type JournalEmotion = 'Calm' | 'Confident' | 'Disciplined' | 'FOMO' | 'Anxious' | 'Revenge';
export type JournalStrategy =
  | 'Breakout'
  | 'Trend Pullback'
  | 'Liquidity Sweep'
  | 'Mean Reversion'
  | 'Pattern Setup'
  | 'P2P Arbitrage'
  | 'Macro / News';

export type JournalExitTrigger =
  | 'Take-Profit Hit'
  | 'Stop-Loss Hit'
  | 'Trailing Stop'
  | 'Manual Early Exit'
  | 'Thesis Invalidated'
  | 'News Risk Trim'
  | 'Time Stop'
  | 'Still Open';

export type JournalSessionTag =
  | 'Asian'
  | 'London'
  | 'NSE Nairobi'
  | 'New York'
  | 'London/NY Overlap'
  | 'Weekend';

export interface JournalEntry {
  id: string;
  createdAt: number;
  updatedAt: number;
  linkedTradeId?: string;
  symbol: string;
  market: 'FUTURES' | 'SPOT' | 'STOCKS' | 'P2P';
  side: 'LONG' | 'SHORT' | 'BUY' | 'SELL';
  timeframe: string;
  strategy: JournalStrategy;
  emotion: JournalEmotion;
  rating: 1 | 2 | 3 | 4 | 5;
  entryPrice: number;
  exitPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  quantity?: number;
  leverage?: number;
  riskAmountUsdt?: number;
  accountEquityAtEntry?: number;
  feeUsdt?: number;
  pnlUsdt: number;
  outcome: JournalOutcome;
  followedPlan: boolean;
  mistakes: string[];
  setupTags?: string[];
  sessionTag?: JournalSessionTag;
  exitTrigger?: JournalExitTrigger;
  entryReason?: string;
  exitReason?: string;
  checklistPassed?: {
    stopLossDefined: boolean;
    riskWithinLimit: boolean;
    trendAligned: boolean;
    calendarChecked: boolean;
    clearInvalidation: boolean;
  };
  needsReview?: boolean;
  thesis: string;
  executionNotes: string;
  lesson: string;
  mode: TradingMode;
}

export interface LocalSecurityEvent {
  id: string;
  timestamp: number;
  category: 'MODE' | 'AUTH' | 'EXPORT' | 'SYSTEM';
  severity: 'ok' | 'warn' | 'error';
  action: string;
  summary: string;
}



