export type BinanceEnv = 'demo' | 'testnet' | 'mainnet';
export type BinanceMarket = 'SPOT' | 'FUTURES';
export type OrderSide = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'LIMIT';
export type MarginMode = 'ISOLATED' | 'CROSS';
export type OrderExecutionMode = 'TEST_ENDPOINT' | 'LIVE';

export interface QuotaStats {
  dailyNotionalUsedUsdt: number;
  ordersLastHour: number;
  cooldownRemainingSec: number;
  lastExecutionAt: number | null;
}

export interface TimeSyncInfo {
  spotOffsetMs: number;
  futuresOffsetMs: number;
  spotDriftMs: number | null;
  syncedAt: number | null;
}

export interface RealtimeStreamStats {
  env: BinanceEnv;
  flushIntervalMs: number;
  spotWsConnected: boolean;
  futuresWsConnected: boolean;
  trackedSymbols: number;
  marketClients: number;
  symbolChannels: number;
  symbolClients: number;
  upstreamMessagesPerSec: number;
  lastTickAt: number | null;
}

export interface BinanceStatusResponse {
  keysConfigured: boolean;
  keyMask: string | null;
  env: BinanceEnv;
  envSource?: 'default-demo' | 'auto-demo' | 'auto-testnet' | 'operator';
  effectiveSpotHost?: string;
  effectiveFuturesHost?: string;
  demoConnection?: {
    matched: boolean;
    spotOk: boolean;
    futuresOk: boolean;
    checkedAt: number | null;
  };
  mainnetRequested: boolean;
  mainnetAllowed: boolean;
  liveComingSoon?: boolean;
  realtimeStream?: RealtimeStreamStats;
  authMode: 'env' | 'claimed' | 'unclaimed';
  authenticated: boolean;
  killSwitchActive: boolean;
  autoExecEnabled: boolean;
  orderExecutionMode: OrderExecutionMode;
  timeSync?: TimeSyncInfo;
  quotas: QuotaStats;
  serverTime: number;
}

export interface LiveMarketTicker {
  symbol: string;
  price: number;
  bidPrice?: number;
  askPrice?: number;
  open24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  priceChangePct: number;
  markPrice?: number;
  indexPrice?: number;
  fundingRate?: number;
  nextFundingTime?: number;
}

export interface LiveFuturesMetricItem {
  symbol: string;
  lastPrice: number;
  open24h: number;
  high24h: number;
  low24h: number;
  priceChangePct: number;
  baseVolume24h: number;
  quoteVolume24h: number;
  weightedAvgPrice: number;
  trades24h: number;
  markPrice: number;
  indexPrice: number;
  estimatedSettlePrice: number;
  basisUsdt: number;
  basisPct: number;
  lastFundingRate: number;
  interestRate: number;
  annualizedFundingPct: number;
  nextFundingTime: number;
  openInterest: number | null;
  openInterestUsdt: number | null;
  openInterestTime: number | null;
}

export interface LiveFundingHistoryItem {
  symbol: string;
  fundingTime: number;
  fundingRate: number;
  annualizedPct: number;
  markPrice: number;
}

export interface BinanceEndpointProbe {
  ok: boolean;
  host: string;
  latencyMs: number | null;
  serverTime: number | null;
  clockDriftMs: number | null;
  usedWeight1m: number | null;
  weightLimit1m: number;
  httpStatus: number | null;
  error?: string;
}

export interface BinanceMonitorProbeResponse {
  ok: true;
  env: BinanceEnv;
  checkedAt: number;
  keysConfigured: boolean;
  liveComingSoon: boolean;
  spot: BinanceEndpointProbe;
  futures: BinanceEndpointProbe;
  overallHealthy: boolean;
  killSwitchActive: boolean;
  realtimeStream: RealtimeStreamStats;
}

export interface LiveP2PAdItem {
  id: string;
  advNo: string;
  merchant: string;
  merchantId: string;
  verified: boolean;
  proMerchant: boolean;
  isOnline: boolean;
  tradesCount: number;
  completionRate: number;
  positiveRate: number;
  avgReleaseMin: number;
  side: 'BUY' | 'SELL';
  asset: 'USDT' | 'BTC' | 'ETH' | 'BNB';
  fiat: 'KES' | 'USD' | 'NGN' | 'EUR' | 'UGX';
  price: number;
  available: number;
  minLimit: number;
  maxLimit: number;
  paymentMethods: string[];
  paymentIdentifiers: string[];
  paymentWindowMin: number;
  pricingType: 'FIXED' | 'FLOATING';
  remarks?: string;
}

export interface P2PRailComparisonItem {
  rail: string;
  buyAdCount: number;
  sellAdCount: number;
  bestBuy: number | null;
  bestSell: number | null;
  avgTop3Buy: number | null;
  avgTop3Sell: number | null;
  buyLiquidityUsdt: number;
  sellLiquidityUsdt: number;
  grossSpreadFiat: number | null;
  grossSpreadPct: number | null;
  bestBuyVsFxPct: number | null;
  bestSellVsFxPct: number | null;
  estFeeFiatForSample: number;
  estNetProfitFiatForSample: number | null;
  estNetProfitUsdtForSample: number | null;
}

export interface P2PArbitrageOpportunity {
  id: string;
  buyAdId: string;
  sellAdId: string;
  buyMerchant: string;
  sellMerchant: string;
  buyVerified: boolean;
  sellVerified: boolean;
  buyCompletionRate: number;
  sellCompletionRate: number;
  buyRail: string;
  sellRail: string;
  buyPrice: number;
  sellPrice: number;
  grossSpreadFiat: number;
  grossSpreadPct: number;
  maxUsableUsdt: number;
  sampleFiatCapital: number;
  sampleUsdt: number;
  estRailFeeFiat: number;
  estGrossProfitFiat: number;
  estNetProfitFiat: number;
  estNetProfitUsdt: number;
  estNetRoiPct: number;
}

export interface LiveP2PScanResponse {
  ok: true;
  source: 'binance-p2p-live' | 'fallback';
  sourceNote?: string;
  asset: 'USDT' | 'BTC' | 'ETH' | 'BNB';
  fiat: 'KES' | 'USD' | 'NGN' | 'EUR' | 'UGX';
  fetchedAt: number;
  latencyMs: number;
  fxRate: number;
  fxSource: 'open-er-api' | 'fallback';
  fxUpdatedAt: string | null;
  sampleCapitalFiat: number;
  summary: {
    buyCount: number;
    sellCount: number;
    bestBuy: number | null;
    bestSell: number | null;
    midRate: number | null;
    avgTop5Buy: number | null;
    avgTop5Sell: number | null;
    grossSpreadFiat: number | null;
    grossSpreadPct: number | null;
    totalBuyLiquidityUsdt: number;
    totalSellLiquidityUsdt: number;
    verifiedMerchantCount: number;
  };
  buyAds: LiveP2PAdItem[];
  sellAds: LiveP2PAdItem[];
  railComparison: P2PRailComparisonItem[];
  topOpportunities: P2PArbitrageOpportunity[];
}

export interface LiveEquityQuoteItem {
  symbol: string;
  assetClass: 'STOCK' | 'ETF';
  price: number;
  open24h: number;
  previousClose: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  changePct: number;
  high52w: number | null;
  low52w: number | null;
  currency: string;
  exchange: string;
  marketState: string;
  bStocksEligible: boolean;
  bStocksTicker: string | null;
  updatedAt: number;
}

export interface MarketSessionInfo {
  id: 'binance' | 'us' | 'nse';
  name: string;
  status: 'OPEN' | 'PRE_MARKET' | 'AFTER_HOURS' | 'CLOSED';
  hoursEat: string;
  note: string;
}

export interface LiveEquitiesQuotesResponse {
  ok: true;
  source: 'yahoo-finance-live' | 'partial' | 'fallback';
  fetchedAt: number;
  latencyMs: number;
  usdKesRate: number;
  fxSource: 'open-er-api' | 'fallback';
  liveCount: number;
  requestedCount: number;
  quotes: LiveEquityQuoteItem[];
  sessions: MarketSessionInfo[];
}

export interface LiveEquityCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BrokerConnectionItem {
  id: 'binance_bstocks' | 'alpaca' | 'ibkr' | 'nse_bridge' | 'yahoo_feed' | 'finnhub';
  name: string;
  shortName: string;
  category: 'EXECUTION_BROKER' | 'MARKET_DATA';
  recommended: boolean;
  suspended?: boolean;
  suspendedReason?: string;
  badge: string;
  tagline: string;
  assetClasses: string[];
  settlement: string;
  tradingHours: string;
  minOrderNote: string;
  regionNote: string;
  configured: boolean;
  mode: 'LIVE_FEED' | 'DEMO_CONNECTED' | 'LIVE_CONFIGURED' | 'PAPER_SIM' | 'NOT_CONFIGURED' | 'SUSPENDED';
  keyMask: string | null;
  endpointHost: string;
  envVars: string[];
  probe?: {
    checked: boolean;
    ok: boolean;
    latencyMs: number | null;
    httpStatus: number | null;
    detail: string;
  };
}

export interface BrokersStatusResponse {
  ok: true;
  checkedAt: number;
  binanceOnlyMode?: boolean;
  recommendedBrokerId: 'binance_bstocks';
  recommendedNote: string;
  configuredExecutionCount: number;
  totalExecutionBrokers: number;
  suspendedCount?: number;
  brokers: BrokerConnectionItem[];
  sessions: MarketSessionInfo[];
}

export interface AiChartAnalysisPayload {
  symbol: string;
  name: string;
  market: string;
  currency: 'USD' | 'KES';
  timeframe: string;
  price: number;
  change24hPct: number;
  high24h: number;
  low24h: number;
  rsi: number;
  ema9: number;
  ema21: number;
  ema50: number;
  macdHist: number;
  atrPct: number;
  bbRegime: string;
  bbWidthPct: number;
  trendDirection: string;
  trendStructure: string;
  trendStrength: number;
  supports: number[];
  resistances: number[];
  patterns: string[];
  recentCandles: Array<{ o: number; h: number; l: number; c: number; v: number }>;
  focusNote?: string;
}

export interface AiChartAnalysisResult {
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  conviction: number;
  regimeLabel: string;
  headline: string;
  structureSummary: string;
  momentumRead: string;
  keyLevels: {
    entryLow: number;
    entryHigh: number;
    stopLoss: number;
    tp1: number;
    tp2: number;
    invalidationNote: string;
  };
  bullScenario: string;
  bearScenario: string;
  actionChecklist: string[];
  riskNotes: string[];
  generatedAt: number;
}

export interface AiPerformanceReviewPayload {
  periodLabel: string;
  totalEquityUsdt: number;
  closedTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsdt: number;
  totalFeesUsdt: number;
  profitFactor: number;
  expectancyUsdt: number;
  avgWinUsdt: number;
  avgLossUsdt: number;
  maxDrawdownPct: number;
  sharpeEstimate: number;
  categoryBreakdown: Array<{ category: string; trades: number; netPnl: number; winRate: number }>;
  topMistakes: Array<{ tag: string; count: number; totalPnl: number }>;
  topStrategies: Array<{ name: string; count: number; winRate: number; netPnl: number }>;
}

export interface AiPerformanceReviewResult {
  grade: 'A' | 'B+' | 'B' | 'C+' | 'C' | 'D';
  headline: string;
  executiveSummary: string;
  strengths: string[];
  biggestLeaks: string[];
  actionPlan: string[];
  riskDirective: string;
  generatedAt: number;
}

export interface PlatformMonitoringSnapshot {
  ok: true;
  checkedAt: number;
  runtime: {
    uptimeSec: number;
    nodeVersion: string;
    mode: string;
    heapUsedMb: number;
    heapTotalMb: number;
    rssMb: number;
    endpointCount: number;
  };
  streams: {
    spotWsConnected: boolean;
    futuresWsConnected: boolean;
    trackedSymbols: number;
    marketClients: number;
    symbolChannels: number;
    flushIntervalMs: number;
  };
  exchange: {
    binanceEnv: BinanceEnv;
    mainnetAllowed: boolean;
    credentialsConfigured: boolean;
    binanceOnlyMode: boolean;
    clockOffsetMs: number;
  };
  security: {
    authMode: string;
    rateLimitingEnabled: boolean;
    errorScrubbingEnabled: boolean;
    firestoreRulesHardened: boolean;
    splitPiiStorage: boolean;
    activeSessions: number;
    blockedAttempts: number;
  };
  quota: {
    ordersToday: number;
    notionalTodayUsd: number;
  };
  errors: {
    uniqueReports: number;
    openErrors: number;
    totalEvents: number;
    ttlHours: number;
  };
  aiConfigured: boolean;
  checks: Array<{
    id: string;
    label: string;
    status: 'pass' | 'warn';
    detail: string;
  }>;
}

export type ReadOnlyPermissionAssessment =
  | 'STRICT_READ_ONLY'
  | 'DEMO_SANDBOX'
  | 'TRADE_ENABLED_WARNING'
  | 'WITHDRAW_RISK'
  | 'UNVERIFIED';

export interface ReadOnlyPermissionAudit {
  readOnlyEndpointEnforced: true;
  apiRestrictionsChecked: boolean;
  keyReadOnlyVerified: boolean;
  enableReading: boolean;
  enableSpotTrading: boolean;
  enableFuturesTrading: boolean;
  enableWithdrawals: boolean;
  ipRestrict: boolean | null;
  assessment: ReadOnlyPermissionAssessment;
  note: string;
}

export interface BinanceReadOnlyBalanceResponse {
  ok: true;
  readOnlyMode: true;
  env: BinanceEnv;
  keyMask: string | null;
  keysConfigured: boolean;
  fetchedAt: number;
  latencyMs: number | null;
  clockDriftMs: number | null;
  spotReachable: boolean;
  futuresReachable: boolean;
  spotError?: string;
  futuresError?: string;
  permissionAudit: ReadOnlyPermissionAudit;
  totals: {
    totalAccountEquityUsdt: number;
    spotTotalUsdtValue: number;
    spotUsdtFree: number;
    spotUsdtLocked: number;
    futuresWalletUsdt: number;
    futuresAvailableUsdt: number;
    futuresUnrealizedPnlUsdt: number;
    nonZeroSpotAssets: number;
    openPositionsCount: number;
    openOrdersCount: number;
  };
  spotBalances: BinanceBalanceItem[];
  futuresPositions: BinanceFuturesPositionItem[];
  snapshot: BinanceAccountSnapshot;
}

export interface SseStreamMarketTicker {
  symbol: string;
  price: number;
  bidPrice?: number;
  askPrice?: number;
  open24h?: number;
  high24h?: number;
  low24h?: number;
  volume24h?: number;
  priceChangePct?: number;
  markPrice?: number;
  indexPrice?: number;
  fundingRate?: number;
  nextFundingTime?: number;
  updatedAt: number;
}

export interface SseMarketTickPayload {
  env: BinanceEnv;
  fetchedAt: number;
  flushIntervalMs: number;
  spotWsConnected: boolean;
  futuresWsConnected: boolean;
  tickers: SseStreamMarketTicker[];
}

export interface SseSymbolTickPayload {
  env: BinanceEnv;
  market: BinanceMarket;
  symbol: string;
  interval: string;
  fetchedAt: number;
  flushIntervalMs: number;
  wsConnected: boolean;
  price: number | null;
  bidPrice: number | null;
  askPrice: number | null;
  markPrice: number | null;
  indexPrice: number | null;
  fundingRate: number | null;
  nextFundingTime: number | null;
  kline: (LiveKlineItem & { isClosed: boolean }) | null;
  book: LiveTerminalSnapshot['book'] | null;
  recentTrades: LiveRecentTrade[];
}

export interface LiveKlineItem {
  time: number;
  closeTime?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume?: number;
  tradesCount?: number;
  takerBuyVolume?: number;
}

export interface LiveOrderBookSnapshot {
  symbol: string;
  market: BinanceMarket;
  env: BinanceEnv;
  fetchedAt: number;
  bids: Array<{ price: number; qty: number }>;
  asks: Array<{ price: number; qty: number }>;
}

export interface LiveRecentTrade {
  id: string;
  price: number;
  qty: number;
  quoteQty: number;
  time: number;
  isBuyerMaker: boolean;
  side: 'BUY' | 'SELL';
}

export interface LiveTerminalSnapshot {
  ok: true;
  env: BinanceEnv;
  market: BinanceMarket;
  symbol: string;
  interval: string;
  fetchedAt: number;
  binanceServerTime: number;
  clockOffsetMs: number;
  latencyMs: number;
  ticker: {
    symbol: string;
    price: number;
    bidPrice: number;
    askPrice: number;
    open24h: number;
    high24h: number;
    low24h: number;
    volume24h: number;
    baseVolume24h: number;
    priceChangePct: number;
    weightedAvgPrice: number;
    trades24h: number;
    markPrice?: number;
    indexPrice?: number;
    fundingRate?: number;
    nextFundingTime?: number;
  };
  klines: LiveKlineItem[];
  book: {
    bids: Array<{ price: number; qty: number }>;
    asks: Array<{ price: number; qty: number }>;
    bestBid: number;
    bestAsk: number;
    spread: number;
    spreadPct: number;
    bidVolume: number;
    askVolume: number;
    imbalancePct: number;
  };
  recentTrades: LiveRecentTrade[];
}

export interface ServerRiskPolicy {
  killSwitchActive: boolean;
  autoExecEnabled: boolean;
  orderExecutionMode: OrderExecutionMode;
  allowSpot: boolean;
  allowFutures: boolean;
  maxOrderNotionalUsdt: number;
  maxDailyNotionalUsdt: number;
  maxLeverage: number;
  dailyLossLimitUsdt: number;
  maxOrdersPerHour: number;
  cooldownSeconds: number;
  minConfidencePct: number;
  minRiskReward: number;
  requireStopLoss: boolean;
  requireDualGateApproval: boolean;
  allowedSymbols: string[];
  updatedAt: number;
}

export interface GateCheckItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
  severity: 'ok' | 'warn' | 'block';
}

export interface ExecutionOrderRequest {
  symbol: string;
  market: BinanceMarket;
  side: OrderSide;
  orderType: OrderType;
  notionalUsdt: number;
  limitPrice?: number;
  leverage?: number;
  marginMode?: MarginMode;
  stopLoss?: number;
  takeProfit?: number;
  confidence?: number;
  riskReward?: number;
  sourceSignalId?: string;
  sourceLabel?: string;
  clientDailyRealizedPnlUsdt?: number;
}

export interface DualGateValidationResult {
  approved: boolean;
  approvalId: string | null;
  expiresAt: number | null;
  checkedAt: number;
  env: BinanceEnv;
  mainnetAllowed: boolean;
  orderExecutionMode: OrderExecutionMode;
  exchangeGate: {
    passed: boolean;
    summary: string;
    checks: GateCheckItem[];
    livePrice: number | null;
    computedQty: string | null;
    stepSize: string | null;
    minNotional: number | null;
    latencyMs: number | null;
    clockDriftMs: number | null;
  };
  riskGate: {
    passed: boolean;
    summary: string;
    checks: GateCheckItem[];
    dailyNotionalUsedUsdt: number;
    ordersLastHour: number;
  };
  normalizedOrder: ExecutionOrderRequest;
}

export interface AuditLogEntry {
  id: string;
  timestamp: number;
  action:
    | 'VALIDATE_PASS'
    | 'VALIDATE_BLOCK'
    | 'EXECUTE_LIVE'
    | 'EXECUTE_TEST'
    | 'EXECUTE_AUTO'
    | 'EXECUTE_ERROR'
    | 'CLOSE_POSITION'
    | 'CANCEL_ORDER'
    | 'KILL_SWITCH'
    | 'POLICY_UPDATE'
    | 'AUTH_SETUP'
    | 'AUTH_LOGIN_OK'
    | 'AUTH_LOGIN_FAIL'
    | 'AUTH_LOGOUT'
    | 'MODE_CHANGE'
    | 'SECURITY_EVENT';
  status: 'OK' | 'TEST_OK' | 'BLOCKED' | 'ERROR';
  env: BinanceEnv;
  automated: boolean;
  market?: BinanceMarket;
  symbol?: string;
  side?: OrderSide;
  orderType?: OrderType;
  notionalUsdt?: number;
  quantity?: string;
  avgPrice?: number;
  leverage?: number;
  binanceOrderId?: string;
  clientOrderId?: string;
  protectiveOrders?: Array<{ type: 'SL' | 'TP'; orderId?: string; price: number; status: string }>;
  summary: string;
  sourceLabel?: string;
  exchangeChecks?: GateCheckItem[];
  riskChecks?: GateCheckItem[];
}

export interface BinanceBalanceItem {
  asset: string;
  free: number;
  locked: number;
  total: number;
  usdtPrice?: number;
  usdtValue?: number;
}

export interface BinanceFuturesPositionItem {
  symbol: string;
  side: 'LONG' | 'SHORT';
  positionAmt: number;
  entryPrice: number;
  markPrice: number;
  unrealizedProfit: number;
  leverage: number;
  marginType: string;
  isolatedMargin: number;
  notional: number;
  liquidationPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  slOrderId?: string;
  tpOrderId?: string;
}

export interface BinanceOpenOrderItem {
  market: BinanceMarket;
  orderId: string;
  clientOrderId: string;
  symbol: string;
  side: string;
  type: string;
  price: number;
  stopPrice?: number;
  origQty: number;
  executedQty: number;
  status: string;
  time: number;
  isAlgo?: boolean;
  reduceOnly?: boolean;
  closePosition?: boolean;
}

export interface BinanceAccountTradeItem {
  id: string;
  orderId: string;
  market: BinanceMarket;
  symbol: string;
  side: OrderSide;
  price: number;
  qty: number;
  quoteQty: number;
  commission: number;
  commissionAsset: string;
  realizedPnl: number;
  time: number;
}

export interface BinanceAccountSnapshot {
  env: BinanceEnv;
  fetchedAt: number;
  binanceServerTime?: number;
  spotReachable: boolean;
  futuresReachable: boolean;
  spotError?: string;
  futuresError?: string;
  canTradeSpot: boolean;
  canWithdrawSpot: boolean;
  canTradeFutures: boolean;
  clockDriftMs: number | null;
  timeOffsetMs: number;
  latencyMs: number | null;
  spotBalances: BinanceBalanceItem[];
  spotUsdtFree: number;
  spotUsdtLocked: number;
  spotTotalUsdtValue?: number;
  futuresWalletUsdt: number;
  futuresAvailableUsdt: number;
  futuresUnrealizedPnlUsdt: number;
  totalAccountEquityUsdt?: number;
  futuresPositions: BinanceFuturesPositionItem[];
  openOrders: BinanceOpenOrderItem[];
}

export interface ExecuteOrderResponse {
  ok: true;
  entry: AuditLogEntry;
  orderId?: string;
  executedQty: string;
  avgPrice: number;
  testOnly: boolean;
  quotas: QuotaStats;
}

export type SecurityEventType =
  | 'MODE_SWITCH_DEMO'
  | 'MODE_SWITCH_LIVE'
  | 'JOURNAL_EXPORT'
  | 'MANUAL_LOCK';

export interface SecuritySummaryResponse {
  keysConfigured: boolean;
  keyMask: string | null;
  env: BinanceEnv;
  mainnetRequested: boolean;
  mainnetAllowed: boolean;
  authMode: 'env' | 'claimed' | 'unclaimed';
  activeSessionsCount: number;
  activeRateBucketsCount: number;
  killSwitchActive: boolean;
  autoExecEnabled: boolean;
  orderExecutionMode: OrderExecutionMode;
  requireStopLoss: boolean;
  requireDualGateApproval: boolean;
  maxOrderNotionalUsdt: number;
  maxDailyNotionalUsdt: number;
  maxLeverage: number;
  allowedSymbolsCount: number;
  timeSync: TimeSyncInfo;
  quotas: QuotaStats;
  recentEntries: AuditLogEntry[];
  serverTime: number;
}

export interface BinanceProbeResult {
  ok: boolean;
  status: number;
  code?: number;
  message: string;
  latencyMs: number;
}

export interface BinanceApiRestrictionFlags {
  ipRestrict: boolean;
  enableReading: boolean;
  enableSpotAndMarginTrading: boolean;
  enableFutures: boolean;
  enableWithdrawals: boolean;
}

export type BinanceDiagnosticCode =
  | 'OK'
  | 'MISSING_KEYS'
  | 'PEM_KEY'
  | 'FORMAT_ERROR'
  | 'ENV_MISMATCH_DEMO'
  | 'ENV_MISMATCH_TESTNET'
  | 'ENV_MISMATCH_MAINNET'
  | 'BAD_SIGNATURE_1022'
  | 'GEO_BLOCKED_451'
  | 'IP_OR_PERMISSIONS_2015'
  | 'PARTIAL_FUTURES'
  | 'PARTIAL_SPOT'
  | 'UNKNOWN';

export interface BinanceDiagnosticResponse {
  ok: true;
  checkedAt: number;
  env: BinanceEnv;
  mainnetRequested: boolean;
  mainnetAllowed: boolean;
  keysConfigured: boolean;
  keyMask: string | null;
  egressIp: string | null;
  egressIpError?: string;
  keyFormat: {
    keyLen: number;
    secretLen: number;
    keyIsAlnum: boolean;
    secretIsAlnum: boolean;
    keyHasWhitespace: boolean;
    secretHasWhitespace: boolean;
    secretLooksPem: boolean;
    keyEqualsSecret: boolean;
    expectedHmacLen: number;
  };
  probes: {
    spotDemo: BinanceProbeResult;
    futuresDemo: BinanceProbeResult;
    spotTestnet: BinanceProbeResult;
    futuresTestnet: BinanceProbeResult;
    spotMainnet: BinanceProbeResult;
    futuresMainnet: BinanceProbeResult;
    apiRestrictions: BinanceProbeResult & { flags?: BinanceApiRestrictionFlags };
  };
  verdict: {
    code: BinanceDiagnosticCode;
    title: string;
    detail: string;
    suggestedEnv?: BinanceEnv;
    steps: string[];
  };
}

export interface SecurityComplianceResponse {
  ok: true;
  checkedAt: number;
  binanceEnv: BinanceEnv;
  keysConfigured: boolean;
  keyMask: string | null;
  noWithdrawals: {
    status: 'pass' | 'warn' | 'block';
    policy: 'NO_WITHDRAWALS_ENFORCED';
    endpointDenyListCount: number;
    blockedPathAttempts: number;
    lastKeyAudit: {
      checkedAt: number | null;
      env: BinanceEnv | null;
      enableWithdrawals: boolean | null;
      source: string | null;
    };
  };
  encryptedSecret: {
    algorithm: 'AES-256-GCM';
    ivBits: 96;
    authTagBits: 128;
    keySource: 'env-master-key' | 'ephemeral-runtime-key';
    inputMode: 'unconfigured' | 'pre-encrypted-env' | 'runtime-sealed-env';
    sealed: boolean;
    zeroFillOnSign: true;
    secretFingerprint: string | null;
    sealedAt: number | null;
    masterKeyConfigured: boolean;
    decryptError: string | null;
  };
  userIsolation: {
    status: 'pass';
    firestoreDefaultDeny: boolean;
    namespacePattern: string;
    splitPiiPath: string;
    adminListOnly: boolean;
    serverSecretsIsolated: boolean;
  };
  auditLogging: {
    status: 'pass';
    serverEntriesCount: number;
    cloudImmutable: boolean;
    appendOnlyRule: boolean;
    errorScrubbingEnabled: boolean;
    blockedSecurityEventsCount: number;
  };
  zeroPinPassword: {
    status: 'pass';
    requestGuardActive: boolean;
    blockedPayloadCount: number;
    forbiddenKeyCategories: string[];
    formCollectionCount: number;
    firestoreSchemaAllowlists: boolean;
  };
}

export type AutopilotMarketScope = 'FUTURES' | 'STOCKS' | 'BOTH';
export type AutopilotSignalMarket = 'FUTURES' | 'STOCKS';
export type ExecutionControlMode = 'AUTO' | 'APPROVED' | 'MANUAL';
export type AutopilotSignalDirection = 'LONG' | 'SHORT' | 'NEUTRAL';
export type AutopilotSignalGrade = 'A+ STRONG' | 'A HIGH' | 'B MODERATE' | 'C WEAK' | 'NO_TRADE';
export type AutopilotMarketRegime = 'STRONG_TREND' | 'TRENDING' | 'RANGING' | 'VOLATILE_CHOP';

export interface StockBuySellGuide {
  assetClass: 'STOCK' | 'ETF';
  actionNow: 'BUY_ZONE' | 'WAIT_PULLBACK' | 'SELL_ZONE' | 'TAKE_PROFIT' | 'AVOID';
  actionLabel: string;
  buyZoneLow: number;
  buyZoneHigh: number;
  idealBuyPrice: number;
  sellTarget1: number;
  sellTarget2: number;
  stopLoss: number;
  upsideToSell1Pct: number;
  upsideToSell2Pct: number;
  downsideToStopPct: number;
  pullbackPctFromNow: number;
  bStocksTicker: string | null;
  summary: string;
}

export interface StockAutomatedPosition {
  id: string;
  symbol: string;
  assetClass: 'STOCK' | 'ETF';
  side: 'LONG' | 'SHORT';
  leverage: number;
  marginUsdt: number;
  shares: number;
  notionalUsdt: number;
  entryPrice: number;
  markPrice: number;
  peakPrice: number;
  peakPnlUsdt: number;
  peakFavorablePct?: number;
  unrealizedPnlUsdt: number;
  roePct: number;
  buyZoneLow: number;
  buyZoneHigh: number;
  idealBuyPrice: number;
  sellTarget1: number;
  sellTarget2: number;
  stopLoss: number;
  tp1Trimmed?: boolean;
  recoveryProbabilityPct?: number;
  verdict?: EvaluatedPosition['verdict'];
  protectionReason?: string;
  score: number;
  mtfLabel: string;
  openedAt: number;
  sourceLabel: string;
  status: 'OPEN';
}

export interface PendingApprovalOrder {
  id: string;
  createdAt: number;
  expiresAt: number;
  signalId?: string;
  symbol: string;
  market: AutopilotSignalMarket;
  direction: 'LONG' | 'SHORT';
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT';
  limitPrice?: number;
  score: number;
  grade: AutopilotSignalGrade;
  mtfLabel: string;
  summary: string;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  takeProfit1?: number;
  buyZoneLow?: number;
  buyZoneHigh?: number;
  idealBuyPrice?: number;
  riskReward: number;
  notionalUsdt: number;
  leverage?: number;
  marginMode?: 'ISOLATED' | 'CROSS';
  sourceLabel: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  binanceOrderId?: string;
  protectiveOrders?: Array<{ type: 'SL' | 'TP'; orderId?: string; price: number; status: string }>;
  resolutionNote?: string;
  resolvedAt?: number;
}

export interface AutopilotConfig {
  enabled: boolean;
  executionMode: ExecutionControlMode;
  intervalSec: number;
  marketScope: AutopilotMarketScope;
  symbols: string[];
  stockSymbols: string[];
  scanFullMarketUniverse: boolean;
  lossMinimizationEnabled: boolean;
  maxSpreadBps: number;
  blockOverextendedEntries: boolean;
  scaleSizeByAnalysis: boolean;
  autoExecuteEntries: boolean;
  minSignalScore: number;
  requireFullMtfAlignment: boolean;
  minRiskReward: number;
  minAdx: number;
  notionalUsdt: number;
  leverage: number;
  maxDailyTrades: number;
  maxConcurrentPositions: number;
  maxSameDirectionPositions: number;
  protectCapitalEnabled: boolean;
  dryRunProtectionOnly: boolean;
  autoCancelHopelessOrders: boolean;
  autoCancelReversedOrders: boolean;
  autoCancelDiverseOrders: boolean;
  cancelUnlistedSymbols: boolean;
  maxOpenOrders: number;
  maxOrderAgeMinutes: number;
  maxOrderDriftPct: number;
  extremeDriftPct: number;
  autoCloseHopelessPositions: boolean;
  minRecoveryProbabilityPct: number;
  maxPositionLossPct: number;
  maxPositionLossUsdt: number;
  minLossToTriggerUsdt: number;
  minLiquidationBufferPct: number;
  dailyLossStopUsdt: number;
  updatedAt: number;
}

export interface AutopilotSignalGate {
  id: string;
  label: string;
  passed: boolean;
  weight: number;
  detail: string;
}

export interface LossMinShieldCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface LossMinShieldResult {
  passed: boolean;
  riskScore: number;
  positionScaleFactor: number;
  blockedReason: string | null;
  checks: LossMinShieldCheck[];
}

export interface UniverseScanStats {
  scannedAt: number;
  env: BinanceEnv;
  totalRawPairs: number;
  spotTotalPairs: number;
  futuresTotalPairs: number;
  spotQualifiedCount: number;
  futuresQualifiedCount: number;
  filteredIlliquidCount: number;
  shortlistedCount: number;
  advancers: number;
  decliners: number;
  avgChangePct: number;
  topVolumeSymbols: string[];
  topMoverSymbols: string[];
}

export interface SignalTechnicalDiagnosis {
  trendNote: string;
  momentumNote: string;
  liquidityNote: string;
  invalidationNote: string;
  edgeVerdict: string;
}

export interface SignalAiAnalysis {
  verdict: 'CONFIRMED' | 'CAUTION' | 'CONFLICT';
  thesis: string;
  indicatorConfluence?: string;
  lossPreventionNote?: string;
  riskWarning: string;
  executionEdge: string;
  recommendedSizePct?: number;
  model: string;
  analyzedAt: number;
}

export interface ScanAnalysisSummary {
  analyzedAt: number;
  status: 'AI_SYNTHESIZED' | 'QUANT_ONLY' | 'AI_UNAVAILABLE' | 'AI_ERROR';
  model?: string;
  marketBrief: string;
  confirmedCount: number;
  cautionCount: number;
  conflictCount: number;
  bullCount: number;
  bearCount: number;
  neutralCount: number;
  avgAdx: number;
  avgScore: number;
  shieldBlockedCount: number;
  shieldScaledCount: number;
  universeStats: UniverseScanStats | null;
  error?: string;
}

export interface UpgradedStrongSignal {
  id: string;
  symbol: string;
  market: AutopilotSignalMarket;
  evaluatedAt: number;
  inWatchlist?: boolean;
  universeScore?: number;
  quoteVolume24h?: number;
  direction: AutopilotSignalDirection;
  score: number;
  grade: AutopilotSignalGrade;
  regime: AutopilotMarketRegime;
  stabilizationProbabilityPct: number;
  mtfBias: {
    tf15m: AutopilotSignalDirection;
    tf1h: AutopilotSignalDirection;
    tf4h: AutopilotSignalDirection;
    tfLabels?: [string, string, string];
    alignedCount: number;
    label: string;
  };
  metrics: {
    price: number;
    ema9_15m: number;
    ema21_15m: number;
    ema55_15m: number;
    ema200DistPct: number;
    rsi15m: number;
    rsi1h: number;
    stochRsiK: number;
    stochRsiD: number;
    adx1h: number;
    plusDi1h: number;
    minusDi1h: number;
    atr15m: number;
    atrPct15m: number;
    macdHist15m: number;
    macdSlopeUp: boolean;
    bbWidthPct: number;
    bbPositionPct: number;
    bbSqueeze: boolean;
    volumeRatio15m: number;
    obvSlopePct: number;
    vwapDistancePct: number;
    vwapZScore: number;
    nearestSupport: number;
    nearestResistance: number;
    distToSupportPct: number;
    distToResistancePct: number;
    srHeadroomRatio: number;
    spreadBps: number;
    bookImbalancePct: number;
    fundingRatePct: number | null;
  };
  levels: {
    entry: number;
    stopLoss: number;
    takeProfit1: number;
    takeProfit2: number;
    riskReward: number;
  };
  buySellGuide?: StockBuySellGuide;
  gates: AutopilotSignalGate[];
  lossMinShield: LossMinShieldResult;
  recommendedNotionalUsdt: number;
  technicalDiagnosis?: SignalTechnicalDiagnosis;
  aiAnalysis?: SignalAiAnalysis;
  summary: string;
  qualifiedForAutoExec: boolean;
  skipReason: string | null;
}

export interface EvaluatedOpenOrder {
  orderId: string;
  market: BinanceMarket;
  symbol: string;
  side: string;
  type: string;
  limitPrice: number;
  livePrice: number;
  origQty: number;
  notionalUsdt: number;
  ageMinutes: number;
  driftPct: number;
  driftAtrMultiple: number;
  stabilizationPct: number;
  signalDirection: AutopilotSignalDirection;
  signalScore: number;
  verdict: 'KEEP' | 'CANCEL_NO_HOPE' | 'CANCEL_REVERSED' | 'CANCEL_STALE' | 'CANCEL_DIVERSE';
  reason: string;
  actionTaken: 'NONE' | 'CANCELLED' | 'DRY_RUN_FLAGGED' | 'CANCEL_FAILED';
  actionError?: string;
}

export interface EvaluatedPosition {
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  markPrice: number;
  notionalUsdt: number;
  leverage: number;
  unrealizedPnlUsdt: number;
  roePct: number;
  priceMoveAgainstPct: number;
  liquidationPrice: number;
  liquidationBufferPct: number;
  recoveryProbabilityPct: number;
  signalDirection: AutopilotSignalDirection;
  signalScore: number;
  mtfLabel: string;
  stopLoss?: number;
  takeProfit?: number;
  peakPnlUsdt?: number;
  peakFavorablePct?: number;
  tpSlHealed?: boolean;
  verdict:
    | 'HOLD'
    | 'WATCH'
    | 'CLOSE_REVERSED'
    | 'CLOSE_TP_REVERSAL'
    | 'CLOSE_NO_HOPE'
    | 'CLOSE_HARD_LOSS'
    | 'CLOSE_LIQ_RISK'
    | 'CLOSE_DRAWDOWN_BREACH';
  reason: string;
  actionTaken: 'NONE' | 'CLOSED' | 'DRY_RUN_FLAGGED' | 'CLOSE_FAILED';
  actionError?: string;
}

export interface DailyNoteEvent {
  id: string;
  timestamp: number;
  timeEat: string;
  kind:
    | 'CYCLE'
    | 'SIGNAL_STRONG'
    | 'ORDER_EXECUTED'
    | 'ORDER_SKIPPED'
    | 'ORDER_CANCELLED_HOPELESS'
    | 'ORDER_CANCELLED_DIVERSE'
    | 'POSITION_CLOSED_PROTECTION'
    | 'PROTECTION_DRY_RUN'
    | 'RISK_GUARD'
    | 'ENGINE_STATE'
    | 'OPERATOR_NOTE';
  severity: 'ok' | 'info' | 'warn' | 'action';
  symbol?: string;
  market?: BinanceMarket | 'STOCKS';
  title: string;
  detail: string;
  score?: number;
  recoveryPct?: number;
  amountUsdt?: number;
}

export interface DailyExecutionNote {
  dayKey: string;
  timezone: 'Africa/Nairobi (UTC+3)';
  createdAt: number;
  updatedAt: number;
  env: BinanceEnv;
  metrics: {
    cyclesRun: number;
    signalsScanned: number;
    strongSignalsFound: number;
    ordersExecuted: number;
    ordersDryRun: number;
    ordersSkipped: number;
    ordersCancelledHopeless: number;
    ordersCancelledReversed: number;
    ordersCancelledStale: number;
    ordersCancelledDiverse: number;
    positionsClosedProtection: number;
    protectionDryRunFlags: number;
    notionalDeployedUsdt: number;
    estimatedRiskProtectedUsdt: number;
    realizedCutLossUsdt: number;
    drawdownHaltTriggered: boolean;
  };
  headline: string;
  events: DailyNoteEvent[];
}

export interface AutopilotStatusSnapshot {
  ok: true;
  checkedAt: number;
  env: BinanceEnv;
  keysConfigured: boolean;
  killSwitchActive: boolean;
  orderExecutionMode: 'TEST_ENDPOINT' | 'LIVE';
  autoExecRiskPolicyEnabled: boolean;
  engineState: 'RUNNING_24_7' | 'STANDBY' | 'HALTED_KILL_SWITCH' | 'DEGRADED_PAUSED' | 'DRAWDOWN_PAUSED';
  cycleInFlight: boolean;
  lastCycleAt: number | null;
  lastCycleDurationMs: number | null;
  nextCycleAt: number | null;
  totalCyclesSinceBoot: number;
  consecutiveErrors: number;
  lastError: string | null;
  config: AutopilotConfig;
  spotAutomationSuspended?: boolean;
  spotSuspensionNote?: string;
  latestSignals: UpgradedStrongSignal[];
  latestScanAnalysis: ScanAnalysisSummary | null;
  strongSignalsCount: number;
  pendingApprovalsCount: number;
  pendingApprovals: PendingApprovalOrder[];
  protection: {
    lastSweepAt: number | null;
    accountSynced: boolean;
    accountUnrealizedPnlUsdt: number | null;
    openOrdersTotal: number;
    flaggedOrdersCount: number;
    openPositionsTotal: number;
    flaggedPositionsCount: number;
    stockPositionsTotal?: number;
    stockUnrealizedPnlUsdt?: number;
    stockRealizedPnlUsdt?: number;
    dailyLossStopBreached: boolean;
    evaluatedOrders: EvaluatedOpenOrder[];
    evaluatedPositions: EvaluatedPosition[];
    stockPositions?: StockAutomatedPosition[];
  };
  todayNote: DailyExecutionNote;
  availableDays: Array<{
    dayKey: string;
    ordersExecuted: number;
    strongSignalsFound: number;
    cancelledTotal: number;
    positionsClosedProtection: number;
    cyclesRun: number;
  }>;
  quotas: {
    dailyNotionalUsedUsdt: number;
    maxDailyNotionalUsdt: number;
    ordersLastHour: number;
    maxOrdersPerHour: number;
    cooldownRemainingSec: number;
  };
}

// Held strictly in JS memory (never written to localStorage or sessionStorage)
let inMemoryToken: string | null = null;

export function getOperatorToken(): string | null {
  return inMemoryToken;
}

export function setOperatorToken(token: string | null): void {
  inMemoryToken = token;
}

async function apiJson<T>(
  url: string,
  options?: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown; timeoutMs?: number }
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string; raw?: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryToken) {
    headers['Authorization'] = `Bearer ${inMemoryToken}`;
  }

  const controller = options?.timeoutMs ? new AbortController() : null;
  const timeoutHandle =
    controller && options?.timeoutMs
      ? setTimeout(() => controller.abort(), options.timeoutMs)
      : null;

  try {
    const res = await fetch(url, {
      method: options?.method ?? 'GET',
      credentials: 'same-origin',
      headers,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller?.signal,
    });
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    const text = await res.text();
    const trimmed = text.trim();

    let parsed: Record<string, unknown> | null = null;
    let parseFailed = false;
    if (contentType.includes('text/html') || trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
      parseFailed = true;
    } else if (trimmed.length > 0) {
      try {
        const value: unknown = JSON.parse(trimmed);
        if (value && typeof value === 'object') {
          parsed = value as Record<string, unknown>;
        } else {
          parseFailed = true;
        }
      } catch {
        parseFailed = true;
      }
    } else {
      parseFailed = true;
    }

    if (!res.ok) {
      if (res.status === 401 && url !== '/api/auth/login') {
        inMemoryToken = null;
      }
      return {
        ok: false,
        status: res.status,
        error:
          parsed && typeof parsed.error === 'string'
            ? parsed.error
            : `Request failed (${res.status})`,
        raw: parsed ?? undefined,
      };
    }

    if (parseFailed || !parsed) {
      return {
        ok: false,
        status: 502,
        error: `Unexpected non-JSON server response (${res.status}).`,
      };
    }

    return { ok: true, data: parsed as unknown as T };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 0,
      error: isAbort
        ? 'Request timed out waiting for the analysis server. Please retry.'
        : err instanceof Error
          ? err.message
          : 'Unable to reach local execution server.',
    };
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

export const binanceApi = {
  getStatus: () => apiJson<BinanceStatusResponse>('/api/binance/status'),
  getMarkets: (symbols?: string[]) => {
    const qs = symbols && symbols.length > 0 ? `?symbols=${encodeURIComponent(symbols.join(','))}` : '';
    return apiJson<{ ok: true; tickers: LiveMarketTicker[]; env: BinanceEnv; fetchedAt: number }>(
      `/api/binance/markets${qs}`
    );
  },
  getKlines: (symbol: string, interval = '15m', limit = 64, market: BinanceMarket = 'SPOT') =>
    apiJson<{ ok: true; klines: LiveKlineItem[]; env: BinanceEnv; fetchedAt: number }>(
      `/api/binance/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval.toLowerCase())}&limit=${limit}&market=${market}`
    ),
  getDepth: (symbol: string, limit = 10, market: BinanceMarket = 'SPOT') =>
    apiJson<LiveOrderBookSnapshot>(
      `/api/binance/depth?symbol=${encodeURIComponent(symbol)}&limit=${limit}&market=${market}`
    ),
  getRecentTrades: (symbol: string, limit = 24, market: BinanceMarket = 'SPOT') =>
    apiJson<{ ok: true; trades: LiveRecentTrade[]; env: BinanceEnv; fetchedAt: number }>(
      `/api/binance/recent-trades?symbol=${encodeURIComponent(symbol)}&limit=${limit}&market=${market}`
    ),
  getLiveFeed: (symbol: string, interval = '1m', limit = 60, market: BinanceMarket = 'SPOT') =>
    apiJson<LiveTerminalSnapshot>(
      `/api/binance/live-feed?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval.toLowerCase())}&limit=${limit}&market=${market}`
    ),
  setupPasscode: (passcode: string) =>
    apiJson<{ token: string; expiresAt: number; authMode: 'env' | 'claimed' | 'unclaimed' }>('/api/auth/setup', {
      method: 'POST',
      body: { passcode },
    }),
  login: (passcode: string) =>
    apiJson<{ token: string; expiresAt: number; authMode: 'env' | 'claimed' | 'unclaimed' }>('/api/auth/login', {
      method: 'POST',
      body: { passcode },
    }),
  restoreSession: () =>
    apiJson<{ ok: true; authenticated: boolean; token?: string; expiresAt?: number; authMode: 'env' | 'claimed' | 'unclaimed' }>(
      '/api/auth/session'
    ),
  logout: async () => {
    const res = await apiJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    inMemoryToken = null;
    return res;
  },
  getAccount: () => apiJson<BinanceAccountSnapshot>('/api/binance/account'),
  getReadOnlyBalances: () => apiJson<BinanceReadOnlyBalanceResponse>('/api/binance/readonly-balances'),
  getFuturesMetrics: (symbols?: string[]) => {
    const qs = symbols && symbols.length > 0 ? `?symbols=${encodeURIComponent(symbols.join(','))}` : '';
    return apiJson<{
      ok: true;
      items: LiveFuturesMetricItem[];
      env: BinanceEnv;
      fetchedAt: number;
      host: string;
    }>(`/api/binance/futures-metrics${qs}`);
  },
  getFundingHistory: (symbol: string, limit = 24) =>
    apiJson<{
      ok: true;
      symbol: string;
      env: BinanceEnv;
      fetchedAt: number;
      entries: LiveFundingHistoryItem[];
    }>(`/api/binance/funding-history?symbol=${encodeURIComponent(symbol)}&limit=${limit}`),
  getMonitorProbe: (fresh = false) =>
    apiJson<BinanceMonitorProbeResponse>(`/api/binance/monitor-probe${fresh ? '?fresh=1' : ''}`),
  scanP2P: (params: {
    fiat?: string;
    asset?: string;
    rows?: number;
    merchantOnly?: boolean;
    amount?: number;
    capital?: number;
    fresh?: boolean;
  } = {}) => {
    const qs = new URLSearchParams();
    if (params.fiat) qs.set('fiat', params.fiat);
    if (params.asset) qs.set('asset', params.asset);
    if (params.rows) qs.set('rows', String(params.rows));
    if (params.merchantOnly) qs.set('merchantOnly', '1');
    if (params.amount && params.amount > 0) qs.set('amount', String(Math.round(params.amount)));
    if (params.capital && params.capital > 0) qs.set('capital', String(Math.round(params.capital)));
    if (params.fresh) qs.set('fresh', '1');
    const q = qs.toString();
    return apiJson<LiveP2PScanResponse>(`/api/p2p/scan${q ? `?${q}` : ''}`);
  },
  getEquityQuotes: (symbols?: string[], fresh = false) => {
    const qs = new URLSearchParams();
    if (symbols && symbols.length > 0) qs.set('symbols', symbols.join(','));
    if (fresh) qs.set('fresh', '1');
    const q = qs.toString();
    return apiJson<LiveEquitiesQuotesResponse>(`/api/markets/equities/quotes${q ? `?${q}` : ''}`);
  },
  getEquityChart: (symbol: string, interval = '1h') =>
    apiJson<{
      ok: true;
      symbol: string;
      interval: string;
      fetchedAt: number;
      candles: LiveEquityCandle[];
    }>(
      `/api/markets/equities/chart?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval.toLowerCase())}`
    ),
  getBrokersStatus: (probe = false) =>
    apiJson<BrokersStatusResponse>(`/api/brokers/status${probe ? '?probe=1' : ''}`),
  analyzeChartWithAi: (payload: AiChartAnalysisPayload) =>
    apiJson<{ ok: true; analysis: AiChartAnalysisResult }>('/api/ai/chart-analysis', {
      method: 'POST',
      body: payload,
      timeoutMs: 50_000,
    }),
  reviewPerformanceWithAi: (payload: AiPerformanceReviewPayload) =>
    apiJson<{ ok: true; review: AiPerformanceReviewResult }>('/api/ai/performance-review', {
      method: 'POST',
      body: payload,
      timeoutMs: 50_000,
    }),
  getPlatformMonitoring: () =>
    apiJson<PlatformMonitoringSnapshot>('/api/platform/monitoring'),
  getTrades: (symbols?: string[]) => {
    const qs = symbols && symbols.length > 0 ? `?symbols=${encodeURIComponent(symbols.join(','))}` : '';
    return apiJson<{ trades: BinanceAccountTradeItem[]; env: BinanceEnv; fetchedAt: number }>(
      `/api/binance/trades${qs}`
    );
  },
  getEgressIp: () => apiJson<{ ok: true; ip: string; cached: boolean }>('/api/binance/egress-ip'),
  diagnoseConnection: () => apiJson<BinanceDiagnosticResponse>('/api/binance/diagnose'),
  setEnvironment: (env: BinanceEnv) =>
    apiJson<{
      ok: true;
      env: BinanceEnv;
      effectiveSpotHost: string;
      effectiveFuturesHost: string;
      policy: ServerRiskPolicy;
      quotas: QuotaStats;
    }>('/api/binance/environment', {
      method: 'PUT',
      body: { env },
    }),
  getRiskPolicy: () => apiJson<{ policy: ServerRiskPolicy; quotas: QuotaStats }>('/api/binance/risk-policy'),
  updateRiskPolicy: (patch: Partial<ServerRiskPolicy>) =>
    apiJson<{ policy: ServerRiskPolicy; quotas: QuotaStats }>('/api/binance/risk-policy', {
      method: 'PUT',
      body: patch,
    }),
  validateOrder: (order: ExecutionOrderRequest, automated = false) =>
    apiJson<DualGateValidationResult>('/api/binance/validate', {
      method: 'POST',
      body: { order, automated },
    }),
  executeOrder: (params: { order: ExecutionOrderRequest; approvalId?: string; automated?: boolean }) =>
    apiJson<ExecuteOrderResponse>('/api/binance/execute', {
      method: 'POST',
      body: params,
    }),
  closePosition: (symbol: string) =>
    apiJson<{ ok: true; entry: AuditLogEntry; testOnly: boolean }>('/api/binance/close-position', {
      method: 'POST',
      body: { symbol },
    }),
  cancelOrder: (market: BinanceMarket, symbol: string, orderId: string) =>
    apiJson<{ ok: true; entry: AuditLogEntry }>('/api/binance/cancel', {
      method: 'POST',
      body: { market, symbol, orderId },
    }),
  updatePositionTpSl: (symbol: string, takeProfit?: number, stopLoss?: number) =>
    apiJson<{
      ok: true;
      protectiveOrders: Array<{ type: 'SL' | 'TP'; orderId?: string; price: number; status: string }>;
      entry: AuditLogEntry;
    }>('/api/binance/position-tpsl', {
      method: 'POST',
      body: { symbol, takeProfit, stopLoss },
    }),
  setKillSwitch: (active: boolean, cancelAllOpen = false) =>
    apiJson<{ policy: ServerRiskPolicy; cancelledCount: number; errors: string[]; quotas: QuotaStats }>(
      '/api/binance/kill-switch',
      {
        method: 'POST',
        body: { active, cancelAllOpen },
      }
    ),
  getAudit: () => apiJson<{ entries: AuditLogEntry[]; quotas: QuotaStats }>('/api/binance/audit'),
  getSecuritySummary: () => apiJson<SecuritySummaryResponse>('/api/binance/security'),
  getSecurityCompliance: () => apiJson<SecurityComplianceResponse>('/api/security/compliance'),
  logSecurityEvent: (type: SecurityEventType) =>
    apiJson<{ ok: true; entry: AuditLogEntry }>('/api/security/event', {
      method: 'POST',
      body: { type },
    }),
  getServerErrors: () =>
    apiJson<{
      ok: true;
      reports: Array<{
        id: string;
        firstSeenAt: number;
        lastSeenAt: number;
        source: string;
        severity: 'error' | 'warning';
        status: 'open' | 'recovered';
        module?: string;
        message: string;
        recoveryAction?: string;
        count: number;
        clientIpMasked: string;
      }>;
      totalEvents: number;
      maxEntries: number;
      ttlHours: number;
    }>('/api/errors/reports'),
  clearServerErrors: () =>
    apiJson<{ ok: true; cleared: number }>('/api/errors/reports', {
      method: 'DELETE',
    }),
  getAutopilotStatus: () => apiJson<AutopilotStatusSnapshot>('/api/autopilot/status'),
  updateAutopilotConfig: (patch: Partial<AutopilotConfig>) =>
    apiJson<{ ok: true; config: AutopilotConfig; status: AutopilotStatusSnapshot }>(
      '/api/autopilot/config',
      { method: 'PUT', body: patch }
    ),
  startAutopilot: () =>
    apiJson<{ ok: true; status: AutopilotStatusSnapshot }>('/api/autopilot/start', {
      method: 'POST',
    }),
  stopAutopilot: () =>
    apiJson<{ ok: true; status: AutopilotStatusSnapshot }>('/api/autopilot/stop', {
      method: 'POST',
    }),
  runAutopilotCycle: (allowExecution = true, forceAnalysis = false) =>
    apiJson<{
      ok: boolean;
      skipped?: boolean;
      reason?: string;
      signalsCount: number;
      strongCount: number;
      executedCount: number;
      cancelledCount: number;
      closedCount: number;
      durationMs: number;
      status: AutopilotStatusSnapshot;
    }>('/api/autopilot/run-cycle', {
      method: 'POST',
      body: { allowExecution, forceAnalysis },
      timeoutMs: 45_000,
    }),
  analyzeSingleAutopilotPair: (symbol: string, market: AutopilotSignalMarket) =>
    apiJson<{
      ok: true;
      signal: UpgradedStrongSignal;
      status: AutopilotStatusSnapshot;
    }>('/api/autopilot/analyze-pair', {
      method: 'POST',
      body: { symbol, market },
      timeoutMs: 45_000,
    }),
  runAutopilotSweep: () =>
    apiJson<{
      ok: true;
      cancelledCount: number;
      closedCount: number;
      dryRunFlags: number;
      dailyLossStopBreached: boolean;
      status: AutopilotStatusSnapshot;
    }>('/api/autopilot/sweep-orders', {
      method: 'POST',
      timeoutMs: 30_000,
    }),
  closeAutomatedStockPosition: (id: string) =>
    apiJson<{
      ok: true;
      closed: StockAutomatedPosition;
      pnlUsdt: number;
      status: AutopilotStatusSnapshot;
    }>(`/api/autopilot/stocks/${encodeURIComponent(id)}/close`, {
      method: 'POST',
      timeoutMs: 20_000,
    }),
  getAutopilotNotes: (day?: string) => {
    const qs = day ? `?day=${encodeURIComponent(day)}` : '';
    return apiJson<{
      ok: true;
      note: DailyExecutionNote;
      markdown: string;
      days: string[];
    }>(`/api/autopilot/notes${qs}`);
  },
  addAutopilotOperatorNote: (text: string) =>
    apiJson<{ ok: true; event: DailyNoteEvent; note: DailyExecutionNote }>(
      '/api/autopilot/notes',
      { method: 'POST', body: { text } }
    ),
  queueApprovalOrder: (payload: {
    symbol: string;
    market: AutopilotSignalMarket;
    side: 'BUY' | 'SELL';
    orderType?: 'MARKET' | 'LIMIT';
    limitPrice?: number;
    notionalUsdt: number;
    leverage?: number;
    marginMode?: 'ISOLATED' | 'CROSS';
    entryPrice: number;
    stopLoss?: number;
    takeProfit?: number;
    takeProfit1?: number;
    buyZoneLow?: number;
    buyZoneHigh?: number;
    idealBuyPrice?: number;
    score?: number;
    mtfLabel?: string;
    summary?: string;
    sourceLabel?: string;
  }) =>
    apiJson<{ ok: true; item: PendingApprovalOrder; status: AutopilotStatusSnapshot }>(
      '/api/autopilot/approvals/queue',
      { method: 'POST', body: payload }
    ),
  approvePendingOrder: (
    id: string,
    overrides?: { notionalUsdt?: number; stopLoss?: number; takeProfit?: number; leverage?: number }
  ) =>
    apiJson<{
      ok: true;
      item: PendingApprovalOrder;
      orderId?: string;
      avgPrice: number;
      testOnly: boolean;
      status: AutopilotStatusSnapshot;
    }>(`/api/autopilot/approvals/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: overrides ?? {},
      timeoutMs: 25_000,
    }),
  rejectPendingOrder: (id: string, reason?: string) =>
    apiJson<{ ok: true; item: PendingApprovalOrder; status: AutopilotStatusSnapshot }>(
      `/api/autopilot/approvals/${encodeURIComponent(id)}/reject`,
      { method: 'POST', body: { reason } }
    ),

  // Live Communication AI & Dual Telegram Bots
  helpChat: (payload: {
    question: string;
    history?: Array<{ role: string; text: string }>;
    context?: { module?: string; tradingMode?: string; binanceEnv?: string };
  }) =>
    apiJson<{ ok: true; reply: string; model: string; aiPowered: boolean }>('/api/comm/help-chat', {
      method: 'POST',
      body: payload,
      timeoutMs: 25_000,
    }),

  supportTriage: (payload: {
    message: string;
    category?: string;
    history?: Array<{ role: string; text: string }>;
    userDisplayName?: string;
    context?: { module?: string; tradingMode?: string; binanceEnv?: string };
  }) =>
    apiJson<{
      ok: true;
      reply: string;
      category: 'GENERAL' | 'BINANCE_SYNC' | 'AUTOPILOT' | 'P2P_MPESA' | 'BILLING' | 'SECURITY';
      severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
      shouldEscalateToHuman: boolean;
      escalationReason: string;
      model: string;
      aiPowered: boolean;
    }>('/api/comm/support-triage', {
      method: 'POST',
      body: payload,
      timeoutMs: 25_000,
    }),

  groupAiReply: (payload: {
    groupName: string;
    groupDescription?: string;
    message: string;
    senderName?: string;
    senderRole?: 'CLIENT' | 'ADMIN';
    history?: Array<{ senderName: string; senderRole: string; text: string }>;
    context?: { module?: string; tradingMode?: string; binanceEnv?: string };
  }) =>
    apiJson<{
      ok: true;
      reply: string;
      model: string;
      aiPowered: boolean;
    }>('/api/comm/group-ai-reply', {
      method: 'POST',
      body: payload,
      timeoutMs: 25_000,
    }),

  getTelegramStatus: () => apiJson<TelegramPublicStatus>('/api/telegram/status'),

  saveTelegramConfig: (payload: {
    bot1Token?: string;
    bot2Token?: string;
    clearBot1Token?: boolean;
    clearBot2Token?: boolean;
    bot1Enabled?: boolean;
    bot2Enabled?: boolean;
    bot2PollingEnabled?: boolean;
    respondToAllChannelPosts?: boolean;
    respondToAllGroupMessages?: boolean;
    targets?: TelegramTargetConfig[];
  }) =>
    apiJson<TelegramPublicStatus>('/api/telegram/config', {
      method: 'PUT',
      body: payload,
    }),

  testTelegramBot: (bot: 'bot1' | 'bot2', sendSampleMessage = false) =>
    apiJson<{
      ok: boolean;
      username?: string;
      firstName?: string;
      delivered?: number;
      attempted?: number;
      error?: string;
      status: TelegramPublicStatus;
    }>('/api/telegram/test', {
      method: 'POST',
      body: { bot, sendSampleMessage },
      timeoutMs: 20_000,
    }),

  dispatchTelegramAlert: (payload: {
    type: 'ENTRY' | 'OPPORTUNITY_MISSED' | 'WIN_PROFIT';
    symbol: string;
    market: 'SPOT' | 'FUTURES' | 'STOCKS';
    side?: string;
    direction?: string;
    notionalUsdt?: number;
    price?: number;
    score?: number;
    pnlUsdt?: number;
    reason?: string;
    note?: string;
  }) =>
    apiJson<{
      ok: true;
      sentCount: number;
      attemptedCount: number;
      skippedReason?: string;
      status: TelegramPublicStatus;
    }>('/api/telegram/dispatch', {
      method: 'POST',
      body: payload,
      timeoutMs: 20_000,
    }),

  pollTelegramAssistant: () =>
    apiJson<{
      ok: boolean;
      updatesProcessed: number;
      repliesSent: number;
      error?: string;
      status: TelegramPublicStatus;
    }>('/api/telegram/assistant/poll', {
      method: 'POST',
      timeoutMs: 25_000,
    }),

  getHealthStatus: () => apiJson<ServerHealthSnapshot>('/api/health'),

  getEngineArchitecture: () => apiJson<CoreEngineArchitectureSnapshot>('/api/engines/architecture'),

  getSpotEngineSignals: () => apiJson<SpotEngineScanResponse>('/api/engines/spot-signals'),

  scanSpotEngineSignals: (symbols?: string[]) =>
    apiJson<SpotEngineScanResponse>('/api/engines/spot-signals/scan', {
      method: 'POST',
      body: symbols && symbols.length > 0 ? { symbols } : {},
      timeoutMs: 35_000,
    }),

  downloadSourceZip: async (): Promise<
    | { ok: true; filename: string; fileCount: number; sizeBytes: number }
    | { ok: false; status: number; error: string }
  > => {
    const headers: Record<string, string> = {};
    if (inMemoryToken) {
      headers['Authorization'] = `Bearer ${inMemoryToken}`;
    }
    try {
      const res = await fetch('/api/export/source-zip', {
        method: 'GET',
        credentials: 'same-origin',
        headers,
      });
      if (!res.ok) {
        if (res.status === 401) {
          inMemoryToken = null;
        }
        let msg = `Download failed (HTTP ${res.status})`;
        try {
          const data = (await res.json()) as { error?: string };
          if (data?.error) msg = data.error;
        } catch {
          // ignore non-JSON body
        }
        return { ok: false, status: res.status, error: msg };
      }
      const blob = await res.blob();
      const filename =
        res.headers.get('X-Export-Filename') ||
        `trading-ultimate-pro-source-${new Date().toISOString().slice(0, 10)}.zip`;
      const fileCount = Number(res.headers.get('X-Export-File-Count') || '0') || 0;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 2500);
      return { ok: true, filename, fileCount, sizeBytes: blob.size };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: err instanceof Error ? err.message : 'Network error downloading source ZIP.',
      };
    }
  },

  discoverTelegramChats: () =>
    apiJson<{
      ok: boolean;
      bot1Username: string | null;
      bot2Username: string | null;
      discoveredChats: TelegramDiscoveredChat[];
      targetDiagnostics: TelegramTargetDiagnostic[];
      status: TelegramPublicStatus;
    }>('/api/telegram/discover', {
      method: 'GET',
      timeoutMs: 25_000,
    }),
};

export interface ServerHealthSnapshot {
  ok: boolean;
  status: string;
  startedAt: number;
  uptimeSec: number;
  mode: string;
  binanceEnv: string;
  keysConfigured: boolean;
  realtimeWs: {
    spotWsConnected: boolean;
    futuresWsConnected: boolean;
    trackedSymbols: number;
    lastTickAt: number | null;
  };
  autopilot: {
    engineState: string;
    enabled: boolean;
    totalCyclesSinceBoot: number;
    lastCycleAt: number | null;
    nextCycleAt: number | null;
  };
  telegram: {
    bot1Configured: boolean;
    bot1Enabled: boolean;
    bot2Configured: boolean;
    bot2Enabled: boolean;
    bot2PollingActive: boolean;
    lastBot2PollAt: number | null;
    lastBot2PollOk: boolean;
    targetsCount: number;
  };
  watchdog: {
    active: boolean;
    intervalSec: number;
    lastRunAt: number | null;
    recoveriesSinceBoot: number;
  };
  timestamp: number;
}

export interface TelegramDiscoveredChat {
  chatId: string;
  title: string;
  type: 'CHANNEL' | 'GROUP' | 'PRIVATE';
  username?: string;
  seenByBot1: boolean;
  seenByBot2: boolean;
  migratedFrom?: string;
  lastSeenAt: number;
}

export interface TelegramTargetDiagnostic {
  id: string;
  chatId: string;
  label: string;
  type: 'CHANNEL' | 'GROUP';
  bot1Reachable: boolean;
  bot1Error?: string;
  bot2Reachable: boolean;
  bot2Error?: string;
  resolvedTitle?: string;
  resolvedType?: string;
  hint?: string;
}

export interface TelegramTargetConfig {
  id: string;
  chatId: string;
  label: string;
  type: 'CHANNEL' | 'GROUP';
  bot1Enabled: boolean;
  bot2Enabled: boolean;
  notifyEntries: boolean;
  notifyMissedOpportunities: boolean;
  notifyWinsProfits: boolean;
  notifyLossesProtections: boolean;
  addedAt: number;
}

export interface TelegramDeliveryLogItem {
  id: string;
  timestamp: number;
  bot: 'BOT1_TRADE' | 'BOT2_ASSISTANT';
  eventType:
    | 'ENTRY'
    | 'OPPORTUNITY_MISSED'
    | 'WIN_PROFIT'
    | 'LOSS_REALIZED'
    | 'PROTECTION_ACTION'
    | 'ASSISTANT_REPLY'
    | 'TEST_BROADCAST';
  title: string;
  summary: string;
  targetsAttempted: number;
  targetsDelivered: number;
  errors: string[];
}

export interface TelegramPublicStatus {
  ok: boolean;
  bot1: {
    configured: boolean;
    source: 'env' | 'runtime-sealed' | 'unset';
    mask: string | null;
    enabled: boolean;
    username: string | null;
    role: string;
  };
  bot2: {
    configured: boolean;
    source: 'env' | 'runtime-sealed' | 'unset';
    mask: string | null;
    enabled: boolean;
    pollingEnabled: boolean;
    respondToAllChannelPosts: boolean;
    respondToAllGroupMessages: boolean;
    username: string | null;
    role: string;
  };
  channelsCount: number;
  groupsCount: number;
  targets: TelegramTargetConfig[];
  logs: TelegramDeliveryLogItem[];
}

export interface SpotSignalPlan {
  symbol: string;
  baseAsset: string;
  price: number;
  change24hPct: number;
  spreadBps: number;
  bookImbalancePct: number;
  actionNow: 'BUY_ZONE' | 'WAIT_PULLBACK' | 'SELL_ZONE' | 'TAKE_PROFIT' | 'HOLD_OFF';
  actionLabel: string;
  score: number;
  grade: 'A+ STRONG' | 'A HIGH' | 'B MODERATE' | 'C WEAK' | 'NO_TRADE';
  mtfLabel: string;
  alignedCount: number;
  adx1h: number;
  rsi15m: number;
  rsi1h: number;
  stochRsiK: number;
  vwapZScore: number;
  bbPositionPct: number;
  obvSlopePct: number;
  buyZoneLow: number;
  buyZoneHigh: number;
  idealBuyPrice: number;
  sellTarget1: number;
  sellTarget2: number;
  stopLoss: number;
  riskReward: number;
  upsideToT1Pct: number;
  upsideToT2Pct: number;
  downsideToStopPct: number;
  indicatorsSummary: string;
  automationSuspended: true;
  executionNote: string;
  evaluatedAt: number;
}

export interface SpotEngineScanResponse {
  ok: true;
  engineId: 'spot_engine';
  automationSuspended: true;
  suspensionNote: string;
  scannedAt: number;
  scanLatencyMs: number;
  stage1UniverseCount: number;
  stage2AnalyzedCount: number;
  buyZoneReadyCount: number;
  sellZoneReadyCount: number;
  plans: SpotSignalPlan[];
}

export interface ConfirmationLogItem {
  id: string;
  timestamp: number;
  symbol: string;
  market: string;
  direction: string;
  score: number;
  approved: boolean;
  code: string;
  reason: string;
  spreadBps: number | null;
  driftPct: number | null;
}

export interface ActiveTradeMovementItem {
  symbol: string;
  market: 'FUTURES' | 'STOCKS';
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  livePrice: number;
  priceChangeFromEntryPct: number;
  unrealizedPnlUsdt: number;
  roePct: number;
  stopLoss: number | null;
  takeProfit: number | null;
  recoveryProbabilityPct: number | null;
  statusNote: string;
}

export interface CoreEngineArchitectureSnapshot {
  ok: true;
  orchestratorState: 'ONLINE_SUBSECOND';
  spotAutomationSuspended: true;
  architectureLatencyMs: number;
  updatedAt: number;
  collector: {
    engineId: 'high_speed_collector';
    name: string;
    status: 'SUB_SECOND_LIVE' | 'WARMING_UP' | 'DEGRADED';
    lastTickAt: number | null;
    freshTickAgeMs: number | null;
    avgReadLatencyMs: number;
    lastCollectionLatencyMs: number;
    wsFlushIntervalMs: number;
    spotWsConnected: boolean;
    futuresWsConnected: boolean;
    upstreamMessagesPerSec: number;
    trackedCryptoSymbols: number;
    cachedEquitiesCount: number;
    cachedFuturesMetricsCount: number;
    subSecondHealthy: boolean;
    ticksProcessedSinceBoot: number;
  };
  engines: {
    futures: {
      engineId: 'futures_engine';
      name: string;
      status: 'PIPELINE_LIVE' | 'STANDBY';
      pipelineFlow: 'SCAN_FIRST_THEN_PRO_ANALYSIS';
      lastScanAt: number | null;
      lastScanLatencyMs: number | null;
      stage1RawPairsCount: number;
      stage1ShortlistedCount: number;
      stage2AnalyzedCount: number;
      qualifiedCount: number;
      avgScore: number;
      topSignalSummary: string | null;
    };
    stocks: {
      engineId: 'stock_engine';
      name: string;
      status: 'PIPELINE_LIVE' | 'STANDBY';
      pipelineFlow: 'SCAN_FIRST_THEN_PRO_ANALYSIS';
      usSessionStatus: 'OPEN' | 'PRE_MARKET' | 'AFTER_HOURS' | 'CLOSED';
      lastScanAt: number | null;
      lastScanLatencyMs: number | null;
      stage1ScannedCount: number;
      stage2AnalyzedCount: number;
      qualifiedCount: number;
      longSignalsCount: number;
      shortSignalsCount: number;
      avgScore: number;
      topSignalSummary: string | null;
    };
    spot: {
      engineId: 'spot_engine';
      name: string;
      status: 'ZONE_SCANNER_LIVE' | 'WARMING_UP';
      automationSuspended: true;
      lastScanAt: number | null;
      lastScanLatencyMs: number | null;
      analyzedPairsCount: number;
      buyZoneCount: number;
      sellZoneCount: number;
      topBuyPair: string | null;
    };
    p2p: {
      engineId: 'p2p_engine';
      name: string;
      status: 'FORMAT_LOCKED_LIVE' | 'STANDBY';
      formatsPreserved: true;
      lastScanAt: number | null;
      bestSpreadPct: number | null;
      verifiedMerchantCount: number;
      usdKesReference: number | null;
    };
    confirmation: {
      engineId: 'confirmation_engine';
      name: string;
      status: 'ACTIVE_GATEKEEPER';
      spotExecutionBlocked: true;
      totalEvaluated: number;
      totalConfirmed: number;
      totalRejected: number;
      activeTicketsCount: number;
      recentLogs: ConfirmationLogItem[];
    };
    executor: {
      engineId: 'automation_executor';
      name: string;
      status: 'READY_DISPATCH';
      futuresDispatchedCount: number;
      stocksDispatchedCount: number;
      rejectedUnconfirmedCount: number;
      lastExecutionAt: number | null;
      lastExecutionTarget: string | null;
    };
    shield: {
      engineId: 'post_trade_shield';
      name: string;
      status: 'GUARDING_24_7' | 'DRY_RUN' | 'STANDBY';
      sweepIntervalMs: number;
      lastSweepAt: number | null;
      lastSweepLatencyMs: number | null;
      sweepsRunSinceBoot: number;
      wsFastTriggersCount: number;
      monitoredFuturesPositions: number;
      monitoredStockPositions: number;
      monitoredOpenOrders: number;
      totalOrdersCancelled: number;
      totalPositionsClosed: number;
      totalBracketsHealed: number;
      lastActionSummary: string | null;
    };
    reporter: {
      engineId: 'reporter_engine';
      name: string;
      status: 'REPORTING_LIVE';
      lastReportAt: number | null;
      lastReportLatencyMs: number | null;
      reportsGeneratedCount: number;
    };
  };
  report: {
    engineId: 'reporter_engine';
    generatedAt: number;
    generationLatencyMs: number;
    balances: {
      accountSynced: boolean;
      totalEquityUsdt: number | null;
      spotTotalUsdt: number | null;
      spotUsdtFree: number | null;
      futuresWalletUsdt: number | null;
      futuresAvailableUsdt: number | null;
      futuresUnrealizedPnlUsdt: number | null;
      stockUnrealizedPnlUsdt: number;
      stockRealizedPnlUsdt: number;
    };
    activeMovements: ActiveTradeMovementItem[];
    todayLedger: {
      dayKey: string;
      cyclesRun: number;
      strongSignalsFound: number;
      ordersExecuted: number;
      ordersCancelledProtection: number;
      positionsClosedProtection: number;
      estimatedRiskProtectedUsdt: number;
      headline: string;
    };
    spotSummary: {
      automationSuspended: true;
      analyzedCount: number;
      buyZoneCount: number;
      sellZoneCount: number;
    };
    p2pSummary: {
      formatsPreserved: true;
      bestSpreadPct: number | null;
      verifiedMerchants: number;
    };
  };
}



