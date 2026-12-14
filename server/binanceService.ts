import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  hmacSignBinancePayload,
  inspectBinanceSecretFormat,
  isBinanceSecretConfigured,
} from './layers/secretVaultLayer.ts';

export type BinanceEnv = 'demo' | 'testnet' | 'mainnet';
export type BinanceMarket = 'SPOT' | 'FUTURES';
export type OrderSide = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'LIMIT';
export type MarginMode = 'ISOLATED' | 'CROSS';
export type OrderExecutionMode = 'TEST_ENDPOINT' | 'LIVE';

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
  positionSide?: string;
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
  binanceServerTime: number;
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
  spotTotalUsdtValue: number;
  futuresWalletUsdt: number;
  futuresAvailableUsdt: number;
  futuresUnrealizedPnlUsdt: number;
  totalAccountEquityUsdt: number;
  futuresPositions: BinanceFuturesPositionItem[];
  openOrders: BinanceOpenOrderItem[];
}

export interface LiveMarketTicker {
  symbol: string;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  priceChangePct: number;
  markPrice?: number;
  fundingRate?: number;
  nextFundingTime?: number;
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

// Strictly hardcoded allowlist of official Binance HTTPS hosts (prevents SSRF).
const BINANCE_HOSTS = {
  spot: {
    demo: 'https://demo-api.binance.com',
    testnet: 'https://testnet.binance.vision',
    mainnet: 'https://api.binance.com',
  },
  futures: {
    demo: 'https://demo-fapi.binance.com',
    testnet: 'https://testnet.binancefuture.com',
    mainnet: 'https://fapi.binance.com',
  },
} as const;

const EGRESS_IP_URL = 'https://api.ipify.org?format=json';
const SYMBOL_REGEX = /^[A-Z0-9]{4,16}$/;
const VALID_KLINE_INTERVALS = new Set(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d']);
const VALID_DEPTH_LIMITS = new Set([5, 10, 20]);
const APPROVAL_TTL_MS = 120_000;
const SESSION_TTL_MS = 8 * 60 * 60_000;
const FILTER_CACHE_TTL_MS = 5 * 60_000;
const TIME_SYNC_TTL_MS = 5 * 60_000;
const MARKETS_CACHE_TTL_MS = 350;
const DEPTH_CACHE_TTL_MS = 300;
const TRADES_CACHE_TTL_MS = 300;
const TERMINAL_CACHE_TTL_MS = 300;
const SPOT_PRICE_MAP_TTL_MS = 1_500;
const EGRESS_IP_CACHE_TTL_MS = 5 * 60_000;
const MAX_AUDIT_ENTRIES = 250;
const REQUEST_TIMEOUT_MS = 9_000;

function getKlineCacheTtlMs(interval: string): number {
  if (interval === '1m' || interval === '3m') return 400;
  if (interval === '5m' || interval === '15m') return 600;
  if (interval === '30m' || interval === '1h') return 900;
  return 4_000;
}

export const DEFAULT_ALLOWED_SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'ADAUSDT',
  'DOGEUSDT',
  'SUIUSDT',
  'NEARUSDT',
  'DOTUSDT',
  'ARBUSDT',
  'ATOMUSDT',
  'OPUSDT',
  'POLUSDT',
];

const EXCLUDED_UNIVERSE_SYMBOLS = new Set([
  'USDCUSDT',
  'FDUSDUSDT',
  'TUSDUSDT',
  'USDPUSDT',
  'BUSDUSDT',
  'USDDUSDT',
  'EURUSDT',
  'AEURUSDT',
  'DAIUSDT',
  'EURIUSDT',
  'USD1USDT',
  'BFUSDUSDT',
]);

const LEVERAGED_TOKEN_RE = /(UP|DOWN|BULL|BEAR)USDT$/;

export function isValidTradeableUsdtSymbol(sym: string): boolean {
  if (!SYMBOL_REGEX.test(sym) || !sym.endsWith('USDT')) return false;
  if (EXCLUDED_UNIVERSE_SYMBOLS.has(sym)) return false;
  if (LEVERAGED_TOKEN_RE.test(sym)) return false;
  return true;
}

const dynamicUniverseWhitelist = new Set<string>();

export function approveUniverseScannedSymbols(symbols: string[]): void {
  for (const raw of symbols) {
    const sym = String(raw || '').trim().toUpperCase();
    if (!isValidTradeableUsdtSymbol(sym)) continue;
    dynamicUniverseWhitelist.add(sym);
  }
  if (dynamicUniverseWhitelist.size > 200) {
    const recent = Array.from(dynamicUniverseWhitelist).slice(-150);
    dynamicUniverseWhitelist.clear();
    for (const s of recent) dynamicUniverseWhitelist.add(s);
  }
}

interface SymbolFilters {
  symbol: string;
  status: string;
  stepSize: string;
  minQty: number;
  tickSize: string;
  minNotional: number;
  fetchedAt: number;
}

interface StoredApproval {
  id: string;
  payloadHash: string;
  order: ExecutionOrderRequest;
  computedQty: string;
  livePrice: number;
  stepSize: string;
  minNotional: number;
  tickSize: string;
  exchangeChecks: GateCheckItem[];
  riskChecks: GateCheckItem[];
  createdAt: number;
  expiresAt: number;
  used: boolean;
}

interface OperatorSession {
  hashHex: string;
  createdAt: number;
  expiresAt: number;
}

interface LoginAttemptBucket {
  count: number;
  resetAt: number;
}

const RUNTIME_STATE_DIR = path.resolve(process.cwd(), 'data');
const RUNTIME_STATE_FILE = path.join(RUNTIME_STATE_DIR, 'binance-runtime-state.json');
const MAX_STORED_SESSIONS = 16;

// Runtime server state (hydrated from durable disk store)
let claimedPasscodeHash: { salt: string; hashHex: string } | null = null;
const activeSessions = new Map<string, OperatorSession>();
const loginBuckets = new Map<string, LoginAttemptBucket>();
const pendingApprovals = new Map<string, StoredApproval>();
const filterCache = new Map<string, SymbolFilters>();
const auditLog: AuditLogEntry[] = [];
const executionTimestamps: number[] = [];
const dailyNotionalByDay = new Map<string, number>();
let lastExecutionAt = 0;

// Runtime Binance environment selection — defaults safely to non-live Demo mode
// so demo/testnet API keys never hit real-money Mainnet by accident.
let runtimeEnvOverride: BinanceEnv | null = 'demo';
let runtimeEnvSource: 'default-demo' | 'auto-demo' | 'auto-testnet' | 'operator' = 'default-demo';
let lastAutoDetect: {
  matched: boolean;
  spotOk: boolean;
  futuresOk: boolean;
  checkedAt: number | null;
} = {
  matched: false,
  spotOk: false,
  futuresOk: false,
  checkedAt: null,
};

export function getAutoDetectSummary() {
  return { ...lastAutoDetect };
}

// Calibrated Binance server-time offsets (binanceServerTime - localNowMs)
const timeSyncState: Record<BinanceMarket, { offsetMs: number; driftAbsMs: number | null; syncedAt: number; env: BinanceEnv }> = {
  SPOT: { offsetMs: 0, driftAbsMs: null, syncedAt: 0, env: 'demo' },
  FUTURES: { offsetMs: 0, driftAbsMs: null, syncedAt: 0, env: 'demo' },
};

// Lightweight fast caches for live public market endpoints
const marketsCache = new Map<string, { tickers: LiveMarketTicker[]; fetchedAt: number; env: BinanceEnv }>();
const klinesCache = new Map<string, { klines: LiveKlineItem[]; fetchedAt: number; env: BinanceEnv }>();
const depthCache = new Map<string, LiveOrderBookSnapshot>();
const recentTradesCache = new Map<string, { trades: LiveRecentTrade[]; fetchedAt: number; env: BinanceEnv }>();
const terminalFeedCache = new Map<string, LiveTerminalSnapshot>();
let spotPriceMapCache: { prices: Map<string, number>; fetchedAt: number; env: BinanceEnv } | null = null;
let egressIpCache: { ip: string; fetchedAt: number } | null = null;

// Safe virtual Demo testing defaults (strict production limits are enforced automatically if switched to Mainnet)
const riskPolicy: ServerRiskPolicy = {
  killSwitchActive: false,
  autoExecEnabled: false,
  orderExecutionMode: 'LIVE',
  allowSpot: true,
  allowFutures: true,
  maxOrderNotionalUsdt: 2500,
  maxDailyNotionalUsdt: 25000,
  maxLeverage: 20,
  dailyLossLimitUsdt: 1500,
  maxOrdersPerHour: 60,
  cooldownSeconds: 3,
  minConfidencePct: 50,
  minRiskReward: 1.1,
  requireStopLoss: true,
  requireDualGateApproval: true,
  allowedSymbols: [...DEFAULT_ALLOWED_SYMBOLS],
  updatedAt: Date.now(),
};

export interface PendingLimitProtectionRecord {
  key: string;
  market: BinanceMarket;
  symbol: string;
  orderId?: string;
  side: OrderSide;
  stopLoss: number;
  takeProfit: number;
  tickSize: string;
  stepSize: string;
  hedgeModeUsed: boolean;
  hedgePositionSide: 'LONG' | 'SHORT';
  createdAt: number;
  attempts: number;
}

export interface SpotTrackedProtection {
  symbol: string;
  baseAsset: string;
  entryPrice: number;
  qty: number;
  stopLoss: number;
  takeProfit: number;
  tickSize: string;
  stepSize: string;
  openedAt: number;
  lastHealAt: number;
}

const pendingLimitProtections = new Map<string, PendingLimitProtectionRecord>();
const spotTrackedProtections = new Map<string, SpotTrackedProtection>();

function stripEnvValue(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function getLocalDayKey(ts = Date.now()): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getDailyNotionalUsed(ts = Date.now()): number {
  return dailyNotionalByDay.get(getLocalDayKey(ts)) ?? 0;
}

function addDailyNotional(amount: number, ts = Date.now()): void {
  const key = getLocalDayKey(ts);
  dailyNotionalByDay.set(key, (dailyNotionalByDay.get(key) ?? 0) + amount);
  if (dailyNotionalByDay.size > 7) {
    const oldest = Array.from(dailyNotionalByDay.keys()).sort()[0];
    if (oldest) dailyNotionalByDay.delete(oldest);
  }
}

function getOrdersLastHour(now = Date.now()): number {
  const cutoff = now - 3600_000;
  while (executionTimestamps.length > 0 && executionTimestamps[0] < cutoff) {
    executionTimestamps.shift();
  }
  return executionTimestamps.length;
}

export function pushAudit(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
  const full: AuditLogEntry = {
    ...entry,
    id: `AUD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    timestamp: Date.now(),
  };
  auditLog.unshift(full);
  if (auditLog.length > MAX_AUDIT_ENTRIES) {
    auditLog.length = MAX_AUDIT_ENTRIES;
  }
  return full;
}

export function getAuditLog(): AuditLogEntry[] {
  return auditLog.slice();
}

// Hard endpoint deny-list: this platform MUST NEVER invoke withdrawal, transfer,
// pay, or legacy /wapi/ endpoints even if a connected API key has extra scopes.
const BLOCKED_WITHDRAWAL_PATH_PATTERNS: ReadonlyArray<RegExp> = [
  /withdraw/i,
  /^\/sapi\/v\d+\/capital\/withdraw/i,
  /^\/sapi\/v\d+\/asset\/transfer/i,
  /^\/sapi\/v\d+\/sub-account\/.*transfer/i,
  /^\/sapi\/v\d+\/pay\//i,
  /^\/sapi\/v\d+\/fiat\/withdraw/i,
  /^\/wapi\//i,
];

let blockedWithdrawalPathAttempts = 0;

export interface WithdrawalGuardStatus {
  endpointDenyListCount: number;
  blockedPathAttempts: number;
  lastCheckedAt: number | null;
  checkedEnv: BinanceEnv | null;
  enableWithdrawals: boolean | null;
  source: string | null;
  policy: 'NO_WITHDRAWALS_ENFORCED';
}

const withdrawalPermissionState: {
  lastCheckedAt: number | null;
  checkedEnv: BinanceEnv | null;
  enableWithdrawals: boolean | null;
  source: string | null;
} = {
  lastCheckedAt: null,
  checkedEnv: null,
  enableWithdrawals: null,
  source: null,
};

function isBlockedWithdrawalPath(rawPath: string): boolean {
  const normalized = rawPath.split('?')[0]?.trim() || '';
  return BLOCKED_WITHDRAWAL_PATH_PATTERNS.some((re) => re.test(normalized));
}

function recordWithdrawalPermissionObservation(
  env: BinanceEnv,
  enableWithdrawals: boolean,
  source: string
): void {
  const previouslyFlagged =
    withdrawalPermissionState.enableWithdrawals === true &&
    withdrawalPermissionState.checkedEnv === env;
  withdrawalPermissionState.lastCheckedAt = Date.now();
  withdrawalPermissionState.checkedEnv = env;
  withdrawalPermissionState.enableWithdrawals = enableWithdrawals;
  withdrawalPermissionState.source = source;
  if (enableWithdrawals && !previouslyFlagged) {
    pushAudit({
      action: 'SECURITY_EVENT',
      status: 'BLOCKED',
      env,
      automated: true,
      summary: `Withdrawal permission detected on connected Binance API key (${source}). Execution blocked until withdrawals are disabled in Binance API Management.`,
    });
  }
}

export function getWithdrawalGuardStatus(): WithdrawalGuardStatus {
  return {
    endpointDenyListCount: BLOCKED_WITHDRAWAL_PATH_PATTERNS.length,
    blockedPathAttempts: blockedWithdrawalPathAttempts,
    lastCheckedAt: withdrawalPermissionState.lastCheckedAt,
    checkedEnv: withdrawalPermissionState.checkedEnv,
    enableWithdrawals: withdrawalPermissionState.enableWithdrawals,
    source: withdrawalPermissionState.source,
    policy: 'NO_WITHDRAWALS_ENFORCED',
  };
}

export function getEnvConfig(): {
  apiKey: string;
  keysConfigured: boolean;
  keyMask: string | null;
  env: BinanceEnv;
  envSource: 'default-demo' | 'auto-demo' | 'auto-testnet' | 'operator';
  mainnetRequested: boolean;
  mainnetAllowed: boolean;
  effectiveSpotHost: string;
  effectiveFuturesHost: string;
  envPasscodeConfigured: boolean;
} {
  const apiKey = stripEnvValue(process.env.BINANCE_API_KEY);
  const secretSealed = isBinanceSecretConfigured();
  const keysConfigured = apiKey.length >= 16 && secretSealed;
  const keyMask = keysConfigured ? `••••${apiKey.slice(-4)}` : null;

  const rawEnv = stripEnvValue(process.env.BINANCE_ENV || 'demo').toLowerCase();
  const mainnetRequested = rawEnv === 'mainnet';
  const liveReleased = stripEnvValue(process.env.BINANCE_LIVE_RELEASED || 'false').toLowerCase() === 'true';
  const mainnetAllowed =
    liveReleased &&
    stripEnvValue(process.env.BINANCE_ALLOW_MAINNET || 'false').toLowerCase() === 'true';

  let env: BinanceEnv;
  if (runtimeEnvOverride === 'mainnet') {
    env = mainnetAllowed ? 'mainnet' : 'demo';
  } else if (runtimeEnvOverride === 'demo' || runtimeEnvOverride === 'testnet') {
    env = runtimeEnvOverride;
  } else if (rawEnv === 'testnet') {
    env = 'testnet';
  } else {
    env = 'demo';
  }

  const envPasscodeConfigured = stripEnvValue(process.env.OPERATOR_PASSCODE).length > 0;

  return {
    apiKey,
    keysConfigured,
    keyMask,
    env,
    envSource: runtimeEnvSource,
    mainnetRequested,
    mainnetAllowed,
    effectiveSpotHost: BINANCE_HOSTS.spot[env],
    effectiveFuturesHost: BINANCE_HOSTS.futures[env],
    envPasscodeConfigured,
  };
}

function clearEnvironmentCaches(): void {
  pendingApprovals.clear();
  filterCache.clear();
  marketsCache.clear();
  klinesCache.clear();
  depthCache.clear();
  recentTradesCache.clear();
  terminalFeedCache.clear();
  spotPriceMapCache = null;
  timeSyncState.SPOT = { offsetMs: 0, driftAbsMs: null, syncedAt: 0, env: getEnvConfig().env };
  timeSyncState.FUTURES = { offsetMs: 0, driftAbsMs: null, syncedAt: 0, env: getEnvConfig().env };
}

export async function setRuntimeBinanceEnv(
  target: BinanceEnv
): Promise<{ ok: true; env: BinanceEnv; effectiveSpotHost: string; effectiveFuturesHost: string; policy: ServerRiskPolicy } | { ok: false; status: number; error: string }> {
  if (target !== 'demo' && target !== 'testnet' && target !== 'mainnet') {
    return { ok: false, status: 400, error: 'Invalid environment. Choose demo, testnet, or mainnet.' };
  }
  const current = getEnvConfig();
  if (target === 'mainnet' && !current.mainnetAllowed) {
    return {
      ok: false,
      status: 403,
      error: 'Live real-money trading is coming soon — the system is currently running in Binance Demo mode.',
    };
  }

  const prevEnv = current.env;
  runtimeEnvOverride = target;
  runtimeEnvSource = 'operator';

  // Safety latch: switching onto real-money Mainnet ALWAYS reverts to strict production limits,
  // disarms auto-execution, enables mandatory Stop-Loss, and resets to /order/test dry-run.
  if (target === 'mainnet' && prevEnv !== 'mainnet') {
    riskPolicy.autoExecEnabled = false;
    riskPolicy.orderExecutionMode = 'TEST_ENDPOINT';
    riskPolicy.requireStopLoss = true;
    riskPolicy.maxOrderNotionalUsdt = Math.min(riskPolicy.maxOrderNotionalUsdt, 500);
    riskPolicy.maxDailyNotionalUsdt = Math.min(riskPolicy.maxDailyNotionalUsdt, 2500);
    riskPolicy.maxLeverage = Math.min(riskPolicy.maxLeverage, 10);
    riskPolicy.maxOrdersPerHour = Math.min(riskPolicy.maxOrdersPerHour, 12);
    riskPolicy.cooldownSeconds = Math.max(riskPolicy.cooldownSeconds, 20);
    riskPolicy.updatedAt = Date.now();
  }

  clearEnvironmentCaches();
  const updated = getEnvConfig();
  saveBinanceRuntimeState();

  pushAudit({
    action: 'MODE_CHANGE',
    status: 'OK',
    env: updated.env,
    automated: false,
    summary: `Switched Binance environment from ${prevEnv.toUpperCase()} to ${updated.env.toUpperCase()} (${updated.effectiveSpotHost.replace('https://', '')}).`,
  });

  await Promise.all([syncBinanceClock('SPOT', true), syncBinanceClock('FUTURES', true)]);

  return {
    ok: true,
    env: updated.env,
    effectiveSpotHost: updated.effectiveSpotHost,
    effectiveFuturesHost: updated.effectiveFuturesHost,
    policy: getRiskPolicy(),
  };
}

/**
 * Safely probes official non-live Binance Demo (demo-api / demo-fapi) and Testnet
 * (testnet.binance.vision / testnet.binancefuture.com) hosts once at startup so
 * demo API keys automatically bind to the exact sandbox where they were issued.
 * Never logs or exposes API key/secret values and never auto-routes onto Mainnet.
 */
export async function autoDetectDemoBinanceEnv(): Promise<{
  env: BinanceEnv;
  matched: boolean;
  spotDemoOk: boolean;
  futuresDemoOk: boolean;
  spotTestnetOk: boolean;
  futuresTestnetOk: boolean;
}> {
  const rawEnv = stripEnvValue(process.env.BINANCE_ENV || 'demo').toLowerCase();
  const fallbackEnv: BinanceEnv = rawEnv === 'testnet' ? 'testnet' : 'demo';
  const cfg = getEnvConfig();

  if (!cfg.keysConfigured) {
    runtimeEnvOverride = fallbackEnv;
    runtimeEnvSource = 'default-demo';
    return {
      env: fallbackEnv,
      matched: false,
      spotDemoOk: false,
      futuresDemoOk: false,
      spotTestnetOk: false,
      futuresTestnetOk: false,
    };
  }

  const [spotDemo, futDemo, spotTest, futTest] = await Promise.all([
    runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.spot.demo,
      path: '/api/v3/account',
      apiKey: cfg.apiKey,
    }),
    runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.futures.demo,
      path: '/fapi/v2/account',
      apiKey: cfg.apiKey,
    }),
    runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.spot.testnet,
      path: '/api/v3/account',
      apiKey: cfg.apiKey,
    }),
    runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.futures.testnet,
      path: '/fapi/v2/account',
      apiKey: cfg.apiKey,
    }),
  ]);

  const demoHits = (spotDemo.ok ? 1 : 0) + (futDemo.ok ? 1 : 0);
  const testHits = (spotTest.ok ? 1 : 0) + (futTest.ok ? 1 : 0);

  let chosen: BinanceEnv = fallbackEnv;
  let matched = false;
  if (demoHits > 0 && demoHits >= testHits) {
    chosen = 'demo';
    runtimeEnvSource = 'auto-demo';
    matched = true;
  } else if (testHits > 0) {
    chosen = 'testnet';
    runtimeEnvSource = 'auto-testnet';
    matched = true;
  } else {
    chosen = fallbackEnv;
    runtimeEnvSource = 'default-demo';
  }

  runtimeEnvOverride = chosen;
  lastAutoDetect = {
    matched,
    spotOk: chosen === 'demo' ? spotDemo.ok : spotTest.ok,
    futuresOk: chosen === 'demo' ? futDemo.ok : futTest.ok,
    checkedAt: Date.now(),
  };
  if (matched) {
    recordWithdrawalPermissionObservation(chosen, false, 'sandboxNoWithdrawals');
  }
  clearEnvironmentCaches();

  return {
    env: chosen,
    matched,
    spotDemoOk: spotDemo.ok,
    futuresDemoOk: futDemo.ok,
    spotTestnetOk: spotTest.ok,
    futuresTestnetOk: futTest.ok,
  };
}

export function getTimeOffsetInfo() {
  return {
    spotOffsetMs: timeSyncState.SPOT.offsetMs,
    futuresOffsetMs: timeSyncState.FUTURES.offsetMs,
    spotDriftMs: timeSyncState.SPOT.driftAbsMs,
    syncedAt: Math.max(timeSyncState.SPOT.syncedAt, timeSyncState.FUTURES.syncedAt) || null,
  };
}

// ============================================================
// Operator Passcode Auth (scrypt + constant-time + Bearer token)
// ============================================================

function hashPasscode(passcode: string, saltHex?: string): { salt: string; hashHex: string } {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64);
  return { salt, hashHex: derived.toString('hex') };
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function parseCookieHeader(cookieHeader: string | undefined, cookieName: string): string | null {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== cookieName) continue;
    try {
      return decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      return part.slice(idx + 1).trim();
    }
  }
  return null;
}

function extractPresentedToken(authHeader?: string, cookieHeader?: string): string | null {
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length >= 24 && bearer.length <= 160) return bearer;
  }
  const cookieToken = parseCookieHeader(cookieHeader, 'tup_op_session');
  if (cookieToken && cookieToken.length >= 24 && cookieToken.length <= 160) {
    return cookieToken;
  }
  return null;
}

function pruneExpiredSessions(now = Date.now()): void {
  for (const [k, s] of activeSessions.entries()) {
    if (s.expiresAt <= now) activeSessions.delete(k);
  }
  if (activeSessions.size > MAX_STORED_SESSIONS) {
    const sorted = Array.from(activeSessions.values()).sort((a, b) => a.expiresAt - b.expiresAt);
    const excess = activeSessions.size - MAX_STORED_SESSIONS;
    for (let i = 0; i < excess; i++) {
      activeSessions.delete(sorted[i].hashHex);
    }
  }
}

let lastRuntimeSaveAt = 0;
function saveBinanceRuntimeState(force = true): void {
  const now = Date.now();
  if (!force && now - lastRuntimeSaveAt < 15_000) return;
  lastRuntimeSaveAt = now;
  try {
    fs.mkdirSync(RUNTIME_STATE_DIR, { recursive: true });
    pruneExpiredSessions(now);
    const payload = {
      version: 1,
      updatedAt: now,
      claimedPasscodeHash,
      runtimeEnvOverride,
      runtimeEnvSource,
      riskPolicy,
      sessions: Array.from(activeSessions.values()),
    };
    fs.writeFileSync(RUNTIME_STATE_FILE, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Non-fatal if filesystem is read-only
  }
}

function loadBinanceRuntimeState(): void {
  try {
    if (!fs.existsSync(RUNTIME_STATE_FILE)) return;
    const raw = fs.readFileSync(RUNTIME_STATE_FILE, 'utf8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return;

    const pch = parsed.claimedPasscodeHash as { salt?: unknown; hashHex?: unknown } | null | undefined;
    if (pch && typeof pch.salt === 'string' && typeof pch.hashHex === 'string' && pch.salt.length >= 16 && pch.hashHex.length >= 64) {
      claimedPasscodeHash = { salt: pch.salt, hashHex: pch.hashHex };
    }

    if (parsed.runtimeEnvOverride === 'demo' || parsed.runtimeEnvOverride === 'testnet') {
      runtimeEnvOverride = parsed.runtimeEnvOverride;
    }
    if (
      parsed.runtimeEnvSource === 'default-demo' ||
      parsed.runtimeEnvSource === 'auto-demo' ||
      parsed.runtimeEnvSource === 'auto-testnet' ||
      parsed.runtimeEnvSource === 'operator'
    ) {
      runtimeEnvSource = parsed.runtimeEnvSource;
    }

    const rp = parsed.riskPolicy as Partial<ServerRiskPolicy> | undefined;
    if (rp && typeof rp === 'object') {
      if (typeof rp.killSwitchActive === 'boolean') riskPolicy.killSwitchActive = rp.killSwitchActive;
      if (typeof rp.autoExecEnabled === 'boolean') {
        riskPolicy.autoExecEnabled = riskPolicy.killSwitchActive ? false : rp.autoExecEnabled;
      }
      if (rp.orderExecutionMode === 'TEST_ENDPOINT' || rp.orderExecutionMode === 'LIVE') {
        riskPolicy.orderExecutionMode = rp.orderExecutionMode;
      }
      if (typeof rp.allowSpot === 'boolean') riskPolicy.allowSpot = rp.allowSpot;
      if (typeof rp.allowFutures === 'boolean') riskPolicy.allowFutures = rp.allowFutures;
      if (typeof rp.maxOrderNotionalUsdt === 'number' && Number.isFinite(rp.maxOrderNotionalUsdt)) {
        riskPolicy.maxOrderNotionalUsdt = Math.min(250_000, Math.max(10, rp.maxOrderNotionalUsdt));
      }
      if (typeof rp.maxDailyNotionalUsdt === 'number' && Number.isFinite(rp.maxDailyNotionalUsdt)) {
        riskPolicy.maxDailyNotionalUsdt = Math.max(riskPolicy.maxOrderNotionalUsdt, Math.min(2_000_000, rp.maxDailyNotionalUsdt));
      }
      if (typeof rp.maxLeverage === 'number' && Number.isFinite(rp.maxLeverage)) {
        riskPolicy.maxLeverage = Math.round(Math.min(125, Math.max(1, rp.maxLeverage)));
      }
      if (typeof rp.dailyLossLimitUsdt === 'number' && Number.isFinite(rp.dailyLossLimitUsdt)) {
        riskPolicy.dailyLossLimitUsdt = Math.min(500_000, Math.max(10, rp.dailyLossLimitUsdt));
      }
      if (typeof rp.maxOrdersPerHour === 'number' && Number.isFinite(rp.maxOrdersPerHour)) {
        riskPolicy.maxOrdersPerHour = Math.round(Math.min(120, Math.max(1, rp.maxOrdersPerHour)));
      }
      if (typeof rp.cooldownSeconds === 'number' && Number.isFinite(rp.cooldownSeconds)) {
        riskPolicy.cooldownSeconds = Math.round(Math.min(3600, Math.max(0, rp.cooldownSeconds)));
      }
      if (typeof rp.minConfidencePct === 'number' && Number.isFinite(rp.minConfidencePct)) {
        riskPolicy.minConfidencePct = Math.round(Math.min(99, Math.max(0, rp.minConfidencePct)));
      }
      if (typeof rp.minRiskReward === 'number' && Number.isFinite(rp.minRiskReward)) {
        riskPolicy.minRiskReward = Math.round(Math.min(20, Math.max(0.5, rp.minRiskReward)) * 10) / 10;
      }
      if (typeof rp.requireStopLoss === 'boolean') riskPolicy.requireStopLoss = rp.requireStopLoss;
      if (typeof rp.requireDualGateApproval === 'boolean') {
        riskPolicy.requireDualGateApproval = rp.requireDualGateApproval;
      }
      if (Array.isArray(rp.allowedSymbols) && rp.allowedSymbols.length > 0) {
        const clean = Array.from(
          new Set(
            rp.allowedSymbols
              .filter((x): x is string => typeof x === 'string')
              .map((s) => s.trim().toUpperCase())
              .filter((s) => SYMBOL_REGEX.test(s))
          )
        ).slice(0, 40);
        if (clean.length > 0) riskPolicy.allowedSymbols = clean;
      }
      if (typeof rp.updatedAt === 'number' && Number.isFinite(rp.updatedAt)) {
        riskPolicy.updatedAt = rp.updatedAt;
      }
    }

    const now = Date.now();
    if (Array.isArray(parsed.sessions)) {
      for (const item of parsed.sessions) {
        if (!item || typeof item !== 'object') continue;
        const s = item as { hashHex?: unknown; createdAt?: unknown; expiresAt?: unknown };
        if (
          typeof s.hashHex === 'string' &&
          s.hashHex.length === 64 &&
          typeof s.expiresAt === 'number' &&
          s.expiresAt > now
        ) {
          activeSessions.set(s.hashHex, {
            hashHex: s.hashHex,
            createdAt: typeof s.createdAt === 'number' ? s.createdAt : now,
            expiresAt: s.expiresAt,
          });
        }
      }
    }
  } catch {
    // Ignore malformed file on boot and start clean
  }
}

loadBinanceRuntimeState();

export function getAuthMode(): 'env' | 'claimed' | 'unclaimed' {
  if (stripEnvValue(process.env.OPERATOR_PASSCODE).length > 0) return 'env';
  if (claimedPasscodeHash) return 'claimed';
  return 'unclaimed';
}

export function checkLoginRateLimit(clientKey: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const bucket = loginBuckets.get(clientKey);
  if (!bucket || now >= bucket.resetAt) {
    loginBuckets.set(clientKey, { count: 1, resetAt: now + 10 * 60_000 });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (bucket.count >= 12) {
    return { allowed: false, retryAfterSec: Math.ceil((bucket.resetAt - now) / 1000) };
  }
  bucket.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function clearLoginRateLimit(clientKey: string): void {
  loginBuckets.delete(clientKey);
}

function issueSession(): { token: string; expiresAt: number } {
  const now = Date.now();
  pruneExpiredSessions(now);
  const token = crypto.randomBytes(32).toString('base64url');
  const hashHex = hashSessionToken(token);
  const expiresAt = now + SESSION_TTL_MS;
  activeSessions.set(hashHex, { hashHex, createdAt: now, expiresAt });
  saveBinanceRuntimeState(true);
  return { token, expiresAt };
}

export function claimFirstRunPasscode(passcode: string): { ok: true; token: string; expiresAt: number } | { ok: false; error: string } {
  const mode = getAuthMode();
  if (mode === 'env') {
    return { ok: false, error: 'Operator passcode is already managed via server environment secrets.' };
  }
  if (mode === 'claimed') {
    return { ok: false, error: 'Operator passcode has already been claimed. Please sign in.' };
  }
  const trimmed = passcode.trim();
  if (trimmed.length < 8 || trimmed.length > 128) {
    return { ok: false, error: 'Passcode must be between 8 and 128 characters.' };
  }
  claimedPasscodeHash = hashPasscode(trimmed);
  const session = issueSession();
  saveBinanceRuntimeState(true);
  return { ok: true, token: session.token, expiresAt: session.expiresAt };
}

export function verifyOperatorPasscode(passcode: string): { ok: true; token: string; expiresAt: number } | { ok: false; error: string } {
  const trimmed = passcode.trim();
  if (!trimmed || trimmed.length > 128) {
    return { ok: false, error: 'Invalid passcode.' };
  }
  const envPass = stripEnvValue(process.env.OPERATOR_PASSCODE);
  if (envPass.length > 0) {
    const expectedHash = crypto.createHash('sha256').update(envPass, 'utf8').digest('hex');
    const actualHash = crypto.createHash('sha256').update(trimmed, 'utf8').digest('hex');
    if (!safeEqualStrings(expectedHash, actualHash)) {
      return { ok: false, error: 'Incorrect operator passcode.' };
    }
    const session = issueSession();
    return { ok: true, token: session.token, expiresAt: session.expiresAt };
  }
  if (!claimedPasscodeHash) {
    return { ok: false, error: 'No operator passcode configured yet. Create one first.' };
  }
  const candidate = hashPasscode(trimmed, claimedPasscodeHash.salt);
  if (!safeEqualStrings(candidate.hashHex, claimedPasscodeHash.hashHex)) {
    return { ok: false, error: 'Incorrect operator passcode.' };
  }
  const session = issueSession();
  return { ok: true, token: session.token, expiresAt: session.expiresAt };
}

export function verifyBearerToken(authHeader: string | undefined, cookieHeader?: string): boolean {
  const presented = extractPresentedToken(authHeader, cookieHeader);
  if (!presented) return false;
  const candidateHash = hashSessionToken(presented);
  const now = Date.now();
  for (const session of activeSessions.values()) {
    if (session.expiresAt > now && safeEqualStrings(session.hashHex, candidateHash)) {
      session.expiresAt = now + SESSION_TTL_MS;
      saveBinanceRuntimeState(false);
      return true;
    }
  }
  return false;
}

export function restoreOperatorCookieSession(
  authHeader: string | undefined,
  cookieHeader?: string
): { authenticated: true; token: string; expiresAt: number; authMode: 'env' | 'claimed' | 'unclaimed' } | { authenticated: false; authMode: 'env' | 'claimed' | 'unclaimed' } {
  const authMode = getAuthMode();
  const presented = extractPresentedToken(authHeader, cookieHeader);
  if (!presented) {
    return { authenticated: false, authMode };
  }
  const candidateHash = hashSessionToken(presented);
  const now = Date.now();
  for (const session of activeSessions.values()) {
    if (session.expiresAt > now && safeEqualStrings(session.hashHex, candidateHash)) {
      session.expiresAt = now + SESSION_TTL_MS;
      saveBinanceRuntimeState(false);
      return {
        authenticated: true,
        token: presented,
        expiresAt: session.expiresAt,
        authMode,
      };
    }
  }
  return { authenticated: false, authMode };
}

export function revokeBearerToken(authHeader: string | undefined, cookieHeader?: string): void {
  const tokens: string[] = [];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    tokens.push(authHeader.slice(7).trim());
  }
  const cookieToken = parseCookieHeader(cookieHeader, 'tup_op_session');
  if (cookieToken) tokens.push(cookieToken);
  if (tokens.length === 0) return;

  let removed = false;
  for (const t of tokens) {
    if (!t) continue;
    const h = hashSessionToken(t);
    for (const [k, session] of activeSessions.entries()) {
      if (safeEqualStrings(session.hashHex, h)) {
        activeSessions.delete(k);
        removed = true;
      }
    }
  }
  if (removed) saveBinanceRuntimeState(true);
}

// ============================================================
// Risk Policy Management
// ============================================================

export function getRiskPolicy(): ServerRiskPolicy {
  return {
    ...riskPolicy,
    allowedSymbols: [...riskPolicy.allowedSymbols],
  };
}

export function updateRiskPolicy(patch: unknown): { ok: true; policy: ServerRiskPolicy } | { ok: false; error: string } {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, error: 'Invalid policy payload.' };
  }
  const p = patch as Record<string, unknown>;

  const clampNum = (val: unknown, min: number, max: number, fallback: number): number => {
    if (val === undefined) return fallback;
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };

  if (typeof p.killSwitchActive === 'boolean') {
    riskPolicy.killSwitchActive = p.killSwitchActive;
    if (p.killSwitchActive) {
      riskPolicy.autoExecEnabled = false;
    }
  }
  if (typeof p.autoExecEnabled === 'boolean') {
    riskPolicy.autoExecEnabled = riskPolicy.killSwitchActive ? false : p.autoExecEnabled;
  }
  if (p.orderExecutionMode === 'TEST_ENDPOINT' || p.orderExecutionMode === 'LIVE') {
    riskPolicy.orderExecutionMode = p.orderExecutionMode;
  }
  if (typeof p.allowSpot === 'boolean') riskPolicy.allowSpot = p.allowSpot;
  if (typeof p.allowFutures === 'boolean') riskPolicy.allowFutures = p.allowFutures;

  riskPolicy.maxOrderNotionalUsdt = clampNum(p.maxOrderNotionalUsdt, 10, 250_000, riskPolicy.maxOrderNotionalUsdt);
  riskPolicy.maxDailyNotionalUsdt = Math.max(
    riskPolicy.maxOrderNotionalUsdt,
    clampNum(p.maxDailyNotionalUsdt, 10, 2_000_000, riskPolicy.maxDailyNotionalUsdt)
  );
  riskPolicy.maxLeverage = Math.round(clampNum(p.maxLeverage, 1, 125, riskPolicy.maxLeverage));
  riskPolicy.dailyLossLimitUsdt = clampNum(p.dailyLossLimitUsdt, 10, 500_000, riskPolicy.dailyLossLimitUsdt);
  riskPolicy.maxOrdersPerHour = Math.round(clampNum(p.maxOrdersPerHour, 1, 120, riskPolicy.maxOrdersPerHour));
  riskPolicy.cooldownSeconds = Math.round(clampNum(p.cooldownSeconds, 0, 3600, riskPolicy.cooldownSeconds));
  riskPolicy.minConfidencePct = Math.round(clampNum(p.minConfidencePct, 0, 99, riskPolicy.minConfidencePct));
  riskPolicy.minRiskReward = Math.round(clampNum(p.minRiskReward, 0.5, 20, riskPolicy.minRiskReward) * 10) / 10;

  if (typeof p.requireStopLoss === 'boolean') riskPolicy.requireStopLoss = p.requireStopLoss;
  if (typeof p.requireDualGateApproval === 'boolean') {
    riskPolicy.requireDualGateApproval = p.requireDualGateApproval;
  }

  if (Array.isArray(p.allowedSymbols)) {
    const clean = Array.from(
      new Set(
        p.allowedSymbols
          .filter((x): x is string => typeof x === 'string')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => SYMBOL_REGEX.test(s))
      )
    ).slice(0, 40);
    if (clean.length > 0) {
      riskPolicy.allowedSymbols = clean;
    }
  }

  riskPolicy.updatedAt = Date.now();
  saveBinanceRuntimeState(true);
  const cfg = getEnvConfig();
  pushAudit({
    action: 'POLICY_UPDATE',
    status: 'OK',
    env: cfg.env,
    automated: false,
    summary: `Updated policy · Mode=${riskPolicy.orderExecutionMode} · MaxOrd=$${riskPolicy.maxOrderNotionalUsdt} · MaxLev=${riskPolicy.maxLeverage}x · Auto=${riskPolicy.autoExecEnabled ? 'ON' : 'OFF'} · Kill=${riskPolicy.killSwitchActive ? 'HALTED' : 'ARMED'}`,
  });

  return { ok: true, policy: getRiskPolicy() };
}

export function getRuntimeQuotaStats() {
  const now = Date.now();
  const cooldownRemainingSec =
    lastExecutionAt > 0
      ? Math.max(0, Math.ceil((lastExecutionAt + riskPolicy.cooldownSeconds * 1000 - now) / 1000))
      : 0;
  return {
    dailyNotionalUsedUsdt: getDailyNotionalUsed(now),
    ordersLastHour: getOrdersLastHour(now),
    cooldownRemainingSec,
    lastExecutionAt: lastExecutionAt || null,
  };
}

// ============================================================
// Signed Binance REST Client with Automatic Time Calibration
// ============================================================

function formatStepValue(value: number, stepStr: string): string {
  const step = Number(stepStr);
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (!Number.isFinite(step) || step <= 0) return value.toFixed(6).replace(/\.?0+$/, '');
  const decimals = stepStr.includes('.') ? stepStr.replace(/0+$/, '').split('.')[1]?.length ?? 0 : 0;
  const rounded = Math.floor(value / step + 1e-12) * step;
  return rounded.toFixed(decimals);
}

function buildBinanceErrorMessage(status: number, body: unknown): { message: string; code?: number } {
  if (status === 451) {
    return {
      code: 451,
      message:
        'HTTP 451: Binance blocks requests from this server region. Switch BINANCE_ENV=testnet or deploy in an eligible region.',
    };
  }
  if (body && typeof body === 'object') {
    const obj = body as { code?: number; msg?: string };
    if (obj.msg) {
      return { code: obj.code, message: `Binance ${obj.code ?? status}: ${obj.msg}` };
    }
  }
  return { message: `Binance HTTP ${status}` };
}

async function rawBinanceFetch<T>(opts: {
  market: BinanceMarket;
  path: string;
  method?: 'GET' | 'POST' | 'DELETE';
  params?: Record<string, string | number | boolean | undefined>;
  signed?: boolean;
}): Promise<
  | { ok: true; data: T; latencyMs: number }
  | { ok: false; status: number; code?: number; error: string; latencyMs: number }
> {
  const cfg = getEnvConfig();
  const baseUrl = opts.market === 'SPOT' ? cfg.effectiveSpotHost : cfg.effectiveFuturesHost;
  const method = opts.method ?? 'GET';

  if (!opts.path.startsWith('/')) {
    return { ok: false, status: 400, error: 'Invalid Binance endpoint path.', latencyMs: 0 };
  }

  if (isBlockedWithdrawalPath(opts.path)) {
    blockedWithdrawalPathAttempts += 1;
    pushAudit({
      action: 'SECURITY_EVENT',
      status: 'BLOCKED',
      env: cfg.env,
      automated: true,
      summary: `Blocked prohibited withdrawal/transfer API path: ${opts.path.split('?')[0]}`,
    });
    return {
      ok: false,
      status: 403,
      error: 'Withdrawal and asset-transfer endpoints are permanently blocked by platform security policy.',
      latencyMs: 0,
    };
  }

  const search = new URLSearchParams();
  if (opts.params) {
    for (const [k, v] of Object.entries(opts.params)) {
      if (v !== undefined && v !== null && v !== '') {
        search.set(k, String(v));
      }
    }
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (opts.signed) {
    if (!cfg.keysConfigured) {
      return {
        ok: false,
        status: 503,
        error: 'BINANCE_API_KEY and BINANCE_API_SECRET are not configured in server secrets.',
        latencyMs: 0,
      };
    }
    const sync = timeSyncState[opts.market];
    const calibratedTimestamp = Math.round(Date.now() + (sync.env === cfg.env ? sync.offsetMs : 0));
    search.set('recvWindow', '10000');
    search.set('timestamp', String(calibratedTimestamp));
    const signature = hmacSignBinancePayload(search.toString());
    search.set('signature', signature);
    headers['X-MBX-APIKEY'] = cfg.apiKey;
  }

  const qs = search.toString();
  const url = `${baseUrl}${opts.path}${qs ? `?${qs}` : ''}`;

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method,
      headers,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - started;
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { msg: text.slice(0, 200) };
    }
    if (!response.ok) {
      const built = buildBinanceErrorMessage(response.status, parsed);
      return {
        ok: false,
        status: response.status,
        code: built.code,
        error: built.message,
        latencyMs,
      };
    }
    return { ok: true, data: parsed as T, latencyMs };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? `Request timed out after ${REQUEST_TIMEOUT_MS}ms.`
        : err instanceof Error
          ? err.message
          : 'Network error reaching Binance.';
    return { ok: false, status: 502, error: msg, latencyMs };
  } finally {
    clearTimeout(timer);
  }
}

export async function syncBinanceClock(
  market: BinanceMarket,
  force = false
): Promise<{ driftMs: number | null; offsetMs: number; latencyMs: number | null; error?: string }> {
  const cfg = getEnvConfig();
  const current = timeSyncState[market];
  if (!force && current.syncedAt > 0 && current.env === cfg.env && Date.now() - current.syncedAt < TIME_SYNC_TTL_MS) {
    return { driftMs: current.driftAbsMs, offsetMs: current.offsetMs, latencyMs: 0 };
  }

  const path = market === 'SPOT' ? '/api/v3/time' : '/fapi/v1/time';
  const before = Date.now();
  const res = await rawBinanceFetch<{ serverTime?: number }>({ market, path, signed: false });
  if (!res.ok) {
    return { driftMs: null, offsetMs: current.offsetMs, latencyMs: res.latencyMs, error: res.error };
  }
  const serverTime = Number(res.data.serverTime);
  if (!Number.isFinite(serverTime)) {
    return { driftMs: null, offsetMs: current.offsetMs, latencyMs: res.latencyMs };
  }
  const midpoint = before + Math.round(res.latencyMs / 2);
  const offsetMs = serverTime - midpoint;
  const driftAbsMs = Math.abs(offsetMs);
  timeSyncState[market] = { offsetMs, driftAbsMs, syncedAt: Date.now(), env: cfg.env };
  return { driftMs: driftAbsMs, offsetMs, latencyMs: res.latencyMs };
}

async function binanceFetch<T>(opts: {
  market: BinanceMarket;
  path: string;
  method?: 'GET' | 'POST' | 'DELETE';
  params?: Record<string, string | number | boolean | undefined>;
  signed?: boolean;
}): Promise<{ ok: true; data: T; latencyMs: number } | { ok: false; status: number; code?: number; error: string; latencyMs: number }> {
  if (opts.signed) {
    await syncBinanceClock(opts.market, false);
  }
  const first = await rawBinanceFetch<T>(opts);
  // Automatic retry on Binance -1021 clock drift error after immediate recalibration
  if (!first.ok && opts.signed && first.code === -1021) {
    await syncBinanceClock(opts.market, true);
    return rawBinanceFetch<T>(opts);
  }
  return first;
}

// ============================================================
// Public Live Binance Market Feeds (Cached, Allowlisted)
// ============================================================

export async function fetchLiveMarkets(
  requestedSymbols?: string[]
): Promise<{ ok: true; tickers: LiveMarketTicker[]; env: BinanceEnv; fetchedAt: number } | { ok: false; status: number; error: string }> {
  const cfg = getEnvConfig();
  const symbols = (requestedSymbols && requestedSymbols.length > 0 ? requestedSymbols : DEFAULT_ALLOWED_SYMBOLS)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => SYMBOL_REGEX.test(s))
    .slice(0, 40);

  if (symbols.length === 0) {
    return { ok: false, status: 400, error: 'No valid symbols requested.' };
  }

  const cacheKey = `${cfg.env}:${symbols.join(',')}`;
  const cached = marketsCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < MARKETS_CACHE_TTL_MS) {
    return { ok: true, tickers: cached.tickers, env: cached.env, fetchedAt: cached.fetchedAt };
  }

  const symSet = new Set(symbols);

  // Batch fetch Spot 24h stats + USDT-M Futures funding/mark in parallel
  const [spotRes, futRes] = await Promise.all([
    rawBinanceFetch<
      Array<{
        symbol: string;
        lastPrice: string;
        openPrice: string;
        highPrice: string;
        lowPrice: string;
        quoteVolume: string;
        priceChangePercent: string;
      }>
    >({
      market: 'SPOT',
      path: '/api/v3/ticker/24hr',
      params: { symbols: JSON.stringify(symbols) },
      signed: false,
    }),
    rawBinanceFetch<
      Array<{
        symbol: string;
        markPrice: string;
        lastFundingRate: string;
        nextFundingTime: number;
      }>
    >({
      market: 'FUTURES',
      path: '/fapi/v1/premiumIndex',
      signed: false,
    }),
  ]);

  let spotRows = spotRes.ok && Array.isArray(spotRes.data) ? spotRes.data : [];

  // If a single symbol isn't listed on Testnet/Mainnet, Binance rejects the batch `symbols` query with -1121; fall back to full list filtered locally.
  if (!spotRes.ok) {
    const fallback = await rawBinanceFetch<
      Array<{
        symbol: string;
        lastPrice: string;
        openPrice: string;
        highPrice: string;
        lowPrice: string;
        quoteVolume: string;
        priceChangePercent: string;
      }>
    >({
      market: 'SPOT',
      path: '/api/v3/ticker/24hr',
      signed: false,
    });
    if (!fallback.ok) {
      return { ok: false, status: fallback.status, error: fallback.error };
    }
    spotRows = (Array.isArray(fallback.data) ? fallback.data : []).filter((r) => symSet.has(r.symbol));
  }

  const futMap = new Map<string, { markPrice: number; fundingRate: number; nextFundingTime: number }>();
  if (futRes.ok && Array.isArray(futRes.data)) {
    for (const row of futRes.data) {
      if (!symSet.has(row.symbol)) continue;
      futMap.set(row.symbol, {
        markPrice: Number(row.markPrice) || 0,
        fundingRate: Number(row.lastFundingRate) || 0,
        nextFundingTime: Number(row.nextFundingTime) || 0,
      });
    }
  }

  const tickers: LiveMarketTicker[] = [];
  const seenSymbols = new Set<string>();
  for (const row of spotRows) {
    const price = Number(row.lastPrice);
    if (!Number.isFinite(price) || price <= 0) continue;
    const fut = futMap.get(row.symbol);
    seenSymbols.add(row.symbol);
    tickers.push({
      symbol: row.symbol,
      price,
      open24h: Number(row.openPrice) || price,
      high24h: Number(row.highPrice) || price,
      low24h: Number(row.lowPrice) || price,
      volume24h: Number(row.quoteVolume) || 0,
      priceChangePct: Number(row.priceChangePercent) || 0,
      markPrice: fut?.markPrice && fut.markPrice > 0 ? fut.markPrice : undefined,
      fundingRate: fut ? fut.fundingRate : undefined,
      nextFundingTime: fut?.nextFundingTime || undefined,
    });
  }

  // Include Futures-only contracts (e.g., MUSDT, SOXLUSDT, 1000PEPEUSDT) via Futures 24h/premiumIndex
  const missingFutSymbols = symbols.filter((s) => !seenSymbols.has(s) && futMap.has(s));
  if (missingFutSymbols.length > 0) {
    const fut24hRes = await rawBinanceFetch<
      Array<{
        symbol: string;
        lastPrice: string;
        openPrice: string;
        highPrice: string;
        lowPrice: string;
        quoteVolume: string;
        priceChangePercent: string;
      }>
    >({
      market: 'FUTURES',
      path: '/fapi/v1/ticker/24hr',
      signed: false,
    });
    const fut24hMap = new Map(
      (fut24hRes.ok && Array.isArray(fut24hRes.data) ? fut24hRes.data : []).map((r) => [r.symbol, r])
    );
    for (const sym of missingFutSymbols) {
      const fut = futMap.get(sym);
      const row = fut24hMap.get(sym);
      const price = Number(row?.lastPrice) || fut?.markPrice || 0;
      if (!Number.isFinite(price) || price <= 0) continue;
      tickers.push({
        symbol: sym,
        price,
        open24h: Number(row?.openPrice) || price,
        high24h: Number(row?.highPrice) || price,
        low24h: Number(row?.lowPrice) || price,
        volume24h: Number(row?.quoteVolume) || 0,
        priceChangePct: Number(row?.priceChangePercent) || 0,
        markPrice: fut?.markPrice && fut.markPrice > 0 ? fut.markPrice : price,
        fundingRate: fut?.fundingRate,
        nextFundingTime: fut?.nextFundingTime || undefined,
      });
    }
  }

  const fetchedAt = Date.now();
  marketsCache.set(cacheKey, { tickers, fetchedAt, env: cfg.env });
  return { ok: true, tickers, env: cfg.env, fetchedAt };
}

export async function fetchLiveKlines(
  market: BinanceMarket,
  symbol: string,
  intervalRaw: string,
  limitRaw: number
): Promise<{ ok: true; klines: LiveKlineItem[]; env: BinanceEnv; fetchedAt: number } | { ok: false; status: number; error: string }> {
  const cleanSym = symbol.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(cleanSym)) {
    return { ok: false, status: 400, error: 'Invalid symbol format.' };
  }
  const interval = intervalRaw.trim().toLowerCase();
  if (!VALID_KLINE_INTERVALS.has(interval)) {
    return { ok: false, status: 400, error: 'Invalid kline interval.' };
  }
  const limit = Math.max(10, Math.min(1000, Math.round(Number.isFinite(limitRaw) ? limitRaw : 64)));
  const cfg = getEnvConfig();
  const cacheKey = `${cfg.env}:${market}:${cleanSym}:${interval}:${limit}`;
  const klineTtl = getKlineCacheTtlMs(interval);
  const cached = klinesCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < klineTtl) {
    return { ok: true, klines: cached.klines, env: cached.env, fetchedAt: cached.fetchedAt };
  }

  const path = market === 'SPOT' ? '/api/v3/klines' : '/fapi/v1/klines';
  const res = await rawBinanceFetch<Array<Array<string | number>>>({
    market,
    path,
    params: { symbol: cleanSym, interval, limit },
    signed: false,
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }

  const klines: LiveKlineItem[] = (Array.isArray(res.data) ? res.data : [])
    .map((row) => ({
      time: Number(row[0]),
      closeTime: Number(row[6]) || undefined,
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
      quoteVolume: Number(row[7]) || 0,
      tradesCount: Number(row[8]) || 0,
      takerBuyVolume: Number(row[9]) || 0,
    }))
    .filter(
      (k) =>
        Number.isFinite(k.time) &&
        Number.isFinite(k.open) &&
        Number.isFinite(k.high) &&
        Number.isFinite(k.low) &&
        Number.isFinite(k.close) &&
        k.close > 0
    );

  const fetchedAt = Date.now();
  klinesCache.set(cacheKey, { klines, fetchedAt, env: cfg.env });
  return { ok: true, klines, env: cfg.env, fetchedAt };
}

export async function fetchLiveOrderBook(
  market: BinanceMarket,
  symbol: string,
  limitRaw: number
): Promise<{ ok: true; book: LiveOrderBookSnapshot } | { ok: false; status: number; error: string }> {
  const cleanSym = symbol.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(cleanSym)) {
    return { ok: false, status: 400, error: 'Invalid symbol format.' };
  }
  const limit = VALID_DEPTH_LIMITS.has(limitRaw) ? limitRaw : limitRaw <= 5 ? 5 : limitRaw <= 10 ? 10 : 20;
  const cfg = getEnvConfig();
  const cacheKey = `${cfg.env}:${market}:${cleanSym}:${limit}`;
  const cached = depthCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < DEPTH_CACHE_TTL_MS) {
    return { ok: true, book: cached };
  }

  const path = market === 'SPOT' ? '/api/v3/depth' : '/fapi/v1/depth';
  const res = await rawBinanceFetch<{ bids?: Array<[string, string]>; asks?: Array<[string, string]> }>({
    market,
    path,
    params: { symbol: cleanSym, limit },
    signed: false,
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }

  const book: LiveOrderBookSnapshot = {
    symbol: cleanSym,
    market,
    env: cfg.env,
    fetchedAt: Date.now(),
    bids: (res.data.bids ?? [])
      .map(([p, q]) => ({ price: Number(p), qty: Number(q) }))
      .filter((x) => Number.isFinite(x.price) && Number.isFinite(x.qty) && x.price > 0),
    asks: (res.data.asks ?? [])
      .map(([p, q]) => ({ price: Number(p), qty: Number(q) }))
      .filter((x) => Number.isFinite(x.price) && Number.isFinite(x.qty) && x.price > 0),
  };

  depthCache.set(cacheKey, book);
  return { ok: true, book };
}

async function getSpotPriceLookup(): Promise<Map<string, number>> {
  const cfg = getEnvConfig();
  if (
    spotPriceMapCache &&
    spotPriceMapCache.env === cfg.env &&
    Date.now() - spotPriceMapCache.fetchedAt < SPOT_PRICE_MAP_TTL_MS
  ) {
    return spotPriceMapCache.prices;
  }
  const res = await rawBinanceFetch<Array<{ symbol: string; price: string }>>({
    market: 'SPOT',
    path: '/api/v3/ticker/price',
    signed: false,
  });
  const map = new Map<string, number>();
  if (res.ok && Array.isArray(res.data)) {
    for (const row of res.data) {
      const p = Number(row.price);
      if (row.symbol && Number.isFinite(p) && p > 0) {
        map.set(row.symbol, p);
      }
    }
    spotPriceMapCache = { prices: map, fetchedAt: Date.now(), env: cfg.env };
  } else if (spotPriceMapCache && spotPriceMapCache.env === cfg.env) {
    return spotPriceMapCache.prices;
  }
  return map;
}

export async function fetchLiveRecentTrades(
  market: BinanceMarket,
  symbol: string,
  limitRaw = 24
): Promise<{ ok: true; trades: LiveRecentTrade[]; env: BinanceEnv; fetchedAt: number } | { ok: false; status: number; error: string }> {
  const cleanSym = symbol.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(cleanSym)) {
    return { ok: false, status: 400, error: 'Invalid symbol format.' };
  }
  const limit = Math.max(5, Math.min(50, Math.round(Number.isFinite(limitRaw) ? limitRaw : 24)));
  const cfg = getEnvConfig();
  const cacheKey = `${cfg.env}:${market}:${cleanSym}:${limit}`;
  const cached = recentTradesCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < TRADES_CACHE_TTL_MS) {
    return { ok: true, trades: cached.trades, env: cached.env, fetchedAt: cached.fetchedAt };
  }

  const path = market === 'SPOT' ? '/api/v3/trades' : '/fapi/v1/trades';
  const res = await rawBinanceFetch<
    Array<{ id: number; price: string; qty: string; quoteQty?: string; time: number; isBuyerMaker: boolean }>
  >({
    market,
    path,
    params: { symbol: cleanSym, limit },
    signed: false,
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }

  const trades: LiveRecentTrade[] = (Array.isArray(res.data) ? res.data : [])
    .map((t) => {
      const price = Number(t.price) || 0;
      const qty = Number(t.qty) || 0;
      const isBuyerMaker = Boolean(t.isBuyerMaker);
      return {
        id: String(t.id),
        price,
        qty,
        quoteQty: Number(t.quoteQty) || price * qty,
        time: Number(t.time) || Date.now(),
        isBuyerMaker,
        side: (isBuyerMaker ? 'SELL' : 'BUY') as 'BUY' | 'SELL',
      };
    })
    .filter((t) => Number.isFinite(t.price) && t.price > 0)
    .reverse();

  const fetchedAt = Date.now();
  recentTradesCache.set(cacheKey, { trades, fetchedAt, env: cfg.env });
  return { ok: true, trades, env: cfg.env, fetchedAt };
}

export async function fetchLiveTerminalSnapshot(
  market: BinanceMarket,
  symbolRaw: string,
  intervalRaw: string,
  limitRaw = 60
): Promise<LiveTerminalSnapshot | { ok: false; status: number; error: string }> {
  const cleanSym = symbolRaw.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(cleanSym)) {
    return { ok: false, status: 400, error: 'Invalid symbol format.' };
  }
  const interval = intervalRaw.trim().toLowerCase();
  if (!VALID_KLINE_INTERVALS.has(interval)) {
    return { ok: false, status: 400, error: 'Invalid kline interval.' };
  }
  const limit = Math.max(20, Math.min(180, Math.round(Number.isFinite(limitRaw) ? limitRaw : 60)));
  const cfg = getEnvConfig();
  const cacheKey = `${cfg.env}:${market}:${cleanSym}:${interval}:${limit}`;
  const cached = terminalFeedCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < TERMINAL_CACHE_TTL_MS) {
    return cached;
  }

  const startedAt = Date.now();
  // Ensure clock offset is warm without blocking fast polls
  void syncBinanceClock(market, false);

  const tickerPath = market === 'SPOT' ? '/api/v3/ticker/24hr' : '/fapi/v1/ticker/24hr';
  const [tickerRes, klineRes, depthRes, tradesRes, premRes] = await Promise.all([
    rawBinanceFetch<{
      symbol: string;
      lastPrice: string;
      bidPrice?: string;
      askPrice?: string;
      openPrice: string;
      highPrice: string;
      lowPrice: string;
      volume: string;
      quoteVolume: string;
      priceChangePercent: string;
      weightedAvgPrice?: string;
      count?: number;
    }>({
      market,
      path: tickerPath,
      params: { symbol: cleanSym },
      signed: false,
    }),
    fetchLiveKlines(market, cleanSym, interval, limit),
    fetchLiveOrderBook(market, cleanSym, 10),
    fetchLiveRecentTrades(market, cleanSym, 24),
    market === 'FUTURES'
      ? rawBinanceFetch<{
          markPrice: string;
          indexPrice?: string;
          lastFundingRate: string;
          nextFundingTime: number;
        }>({
          market: 'FUTURES',
          path: '/fapi/v1/premiumIndex',
          params: { symbol: cleanSym },
          signed: false,
        })
      : Promise.resolve(null),
  ]);

  if (!tickerRes.ok) {
    return { ok: false, status: tickerRes.status, error: tickerRes.error };
  }
  if (!klineRes.ok) {
    return { ok: false, status: klineRes.status, error: klineRes.error };
  }

  const lastPrice = Number(tickerRes.data.lastPrice) || 0;
  const bids = depthRes.ok ? depthRes.book.bids : [];
  const asks = depthRes.ok ? depthRes.book.asks : [];
  const bestBid = bids[0]?.price ?? (Number(tickerRes.data.bidPrice) || lastPrice);
  const bestAsk = asks[0]?.price ?? (Number(tickerRes.data.askPrice) || lastPrice);
  const spread = Math.max(0, bestAsk - bestBid);
  const mid = (bestAsk + bestBid) / 2 || lastPrice || 1;
  const bidVolume = bids.reduce((s, b) => s + b.qty, 0);
  const askVolume = asks.reduce((s, a) => s + a.qty, 0);
  const totalBookVol = bidVolume + askVolume;
  const imbalancePct = totalBookVol > 0 ? ((bidVolume - askVolume) / totalBookVol) * 100 : 0;

  const fetchedAt = Date.now();
  const latencyMs = Math.max(1, fetchedAt - startedAt);
  const clockOffsetMs = timeSyncState[market].offsetMs;

  // Keep final open candle close synced to exact Binance lastPrice
  const klines = klineRes.klines.map((k, idx) =>
    idx === klineRes.klines.length - 1 && lastPrice > 0
      ? {
          ...k,
          close: lastPrice,
          high: Math.max(k.high, lastPrice),
          low: Math.min(k.low, lastPrice),
        }
      : k
  );

  const snapshot: LiveTerminalSnapshot = {
    ok: true,
    env: cfg.env,
    market,
    symbol: cleanSym,
    interval,
    fetchedAt,
    binanceServerTime: fetchedAt + clockOffsetMs,
    clockOffsetMs,
    latencyMs,
    ticker: {
      symbol: cleanSym,
      price: lastPrice,
      bidPrice: bestBid,
      askPrice: bestAsk,
      open24h: Number(tickerRes.data.openPrice) || lastPrice,
      high24h: Number(tickerRes.data.highPrice) || lastPrice,
      low24h: Number(tickerRes.data.lowPrice) || lastPrice,
      volume24h: Number(tickerRes.data.quoteVolume) || 0,
      baseVolume24h: Number(tickerRes.data.volume) || 0,
      priceChangePct: Number(tickerRes.data.priceChangePercent) || 0,
      weightedAvgPrice: Number(tickerRes.data.weightedAvgPrice) || lastPrice,
      trades24h: Number(tickerRes.data.count) || 0,
      markPrice: premRes && premRes.ok ? Number(premRes.data.markPrice) || undefined : undefined,
      indexPrice: premRes && premRes.ok ? Number(premRes.data.indexPrice) || undefined : undefined,
      fundingRate: premRes && premRes.ok ? Number(premRes.data.lastFundingRate) : undefined,
      nextFundingTime: premRes && premRes.ok ? Number(premRes.data.nextFundingTime) || undefined : undefined,
    },
    klines,
    book: {
      bids,
      asks,
      bestBid,
      bestAsk,
      spread,
      spreadPct: (spread / mid) * 100,
      bidVolume,
      askVolume,
      imbalancePct,
    },
    recentTrades: tradesRes.ok ? tradesRes.trades : [],
  };

  terminalFeedCache.set(cacheKey, snapshot);
  return snapshot;
}

export async function fetchServerEgressIp(): Promise<{ ok: true; ip: string; cached: boolean } | { ok: false; error: string }> {
  if (egressIpCache && Date.now() - egressIpCache.fetchedAt < EGRESS_IP_CACHE_TTL_MS) {
    return { ok: true, ip: egressIpCache.ip, cached: true };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(EGRESS_IP_URL, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return { ok: false, error: `IP lookup returned HTTP ${res.status}` };
    const data = (await res.json()) as { ip?: string };
    const ip = typeof data.ip === 'string' ? data.ip.trim() : '';
    if (!/^[0-9a-fA-F.:]{3,45}$/.test(ip)) {
      return { ok: false, error: 'Invalid IP format received.' };
    }
    egressIpCache = { ip, fetchedAt: Date.now() };
    return { ok: true, ip, cached: false };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to determine server IP.' };
  } finally {
    clearTimeout(timer);
  }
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

async function runSignedBinanceProbe(opts: {
  baseUrl: string;
  path: string;
  apiKey: string;
  offsetMs?: number;
}): Promise<BinanceProbeResult & { body?: unknown }> {
  if (isBlockedWithdrawalPath(opts.path)) {
    blockedWithdrawalPathAttempts += 1;
    pushAudit({
      action: 'SECURITY_EVENT',
      status: 'BLOCKED',
      env: getEnvConfig().env,
      automated: true,
      summary: `Blocked prohibited withdrawal/transfer probe path: ${opts.path.split('?')[0]}`,
    });
    return {
      ok: false,
      status: 403,
      message: 'Withdrawal and transfer endpoints are permanently blocked.',
      latencyMs: 0,
    };
  }
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const search = new URLSearchParams();
    search.set('recvWindow', '10000');
    search.set('timestamp', String(Math.round(Date.now() + (opts.offsetMs ?? 0))));
    const queryStr = search.toString();
    const signature = hmacSignBinancePayload(queryStr);
    const url = `${opts.baseUrl}${opts.path}?${queryStr}&signature=${signature}`;
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'X-MBX-APIKEY': opts.apiKey,
      },
    });
    const latencyMs = Date.now() - started;
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok) {
      const built = buildBinanceErrorMessage(res.status, body);
      return {
        ok: false,
        status: res.status,
        code: built.code,
        message: built.message,
        latencyMs,
      };
    }
    return {
      ok: true,
      status: res.status,
      message: 'Connected',
      latencyMs,
      body,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      message: isAbort ? 'Request timed out (5s)' : err instanceof Error ? err.message : 'Network error',
      latencyMs,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function diagnoseBinanceConnection(): Promise<BinanceDiagnosticResponse> {
  const cfg = getEnvConfig();
  const checkedAt = Date.now();
  const ipRes = await fetchServerEgressIp();
  const egressIp = ipRes.ok ? ipRes.ip : null;

  const secretFmt = inspectBinanceSecretFormat(cfg.apiKey);
  const keyFormat = {
    keyLen: cfg.apiKey.length,
    secretLen: secretFmt.secretLen,
    keyIsAlnum: cfg.apiKey.length > 0 && /^[A-Za-z0-9]+$/.test(cfg.apiKey),
    secretIsAlnum: secretFmt.secretIsAlnum,
    keyHasWhitespace: /\s/.test(cfg.apiKey),
    secretHasWhitespace: secretFmt.secretHasWhitespace,
    secretLooksPem: secretFmt.secretLooksPem,
    keyEqualsSecret: secretFmt.keyEqualsSecret,
    expectedHmacLen: 64,
  };

  const skippedProbe = (msg: string): BinanceProbeResult => ({
    ok: false,
    status: 0,
    message: msg,
    latencyMs: 0,
  });

  if (!cfg.keysConfigured) {
    return {
      ok: true,
      checkedAt,
      env: cfg.env,
      mainnetRequested: cfg.mainnetRequested,
      mainnetAllowed: cfg.mainnetAllowed,
      keysConfigured: false,
      keyMask: null,
      egressIp,
      egressIpError: ipRes.ok ? undefined : ipRes.error,
      keyFormat,
      probes: {
        spotDemo: skippedProbe('Skipped — API keys not set'),
        futuresDemo: skippedProbe('Skipped — API keys not set'),
        spotTestnet: skippedProbe('Skipped — API keys not set'),
        futuresTestnet: skippedProbe('Skipped — API keys not set'),
        spotMainnet: skippedProbe('Skipped — API keys not set'),
        futuresMainnet: skippedProbe('Skipped — API keys not set'),
        apiRestrictions: skippedProbe('Skipped — API keys not set'),
      },
      verdict: {
        code: 'MISSING_KEYS',
        title: 'Binance API keys are not configured',
        detail: 'Add BINANCE_API_KEY and BINANCE_API_SECRET as HMAC-SHA256 System-generated keys in project secrets.',
        steps: [
          'Create an HMAC-SHA256 key on Binance Demo (demo.binance.com) or Binance Testnet.',
          'Add both BINANCE_API_KEY and BINANCE_API_SECRET in your app secrets and restart the server.',
        ],
      },
    };
  }

  const spotDemoOffset = timeSyncState.SPOT.env === 'demo' ? timeSyncState.SPOT.offsetMs : 0;
  const futDemoOffset = timeSyncState.FUTURES.env === 'demo' ? timeSyncState.FUTURES.offsetMs : 0;
  const spotTestOffset = timeSyncState.SPOT.env === 'testnet' ? timeSyncState.SPOT.offsetMs : 0;
  const futTestOffset = timeSyncState.FUTURES.env === 'testnet' ? timeSyncState.FUTURES.offsetMs : 0;
  const spotMainOffset = timeSyncState.SPOT.env === 'mainnet' ? timeSyncState.SPOT.offsetMs : 0;
  const futMainOffset = timeSyncState.FUTURES.env === 'mainnet' ? timeSyncState.FUTURES.offsetMs : 0;

  // Probe strictly against hardcoded official Binance HTTPS hosts only
  const [spotDemoRaw, futDemoRaw, spotTestRaw, futTestRaw, spotMainRaw, futMainRaw, restrictRaw] = await Promise.all([
    runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.spot.demo,
      path: '/api/v3/account',
      apiKey: cfg.apiKey,
      offsetMs: spotDemoOffset,
    }),
    runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.futures.demo,
      path: '/fapi/v2/account',
      apiKey: cfg.apiKey,
      offsetMs: futDemoOffset,
    }),
    runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.spot.testnet,
      path: '/api/v3/account',
      apiKey: cfg.apiKey,
      offsetMs: spotTestOffset,
    }),
    runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.futures.testnet,
      path: '/fapi/v2/account',
      apiKey: cfg.apiKey,
      offsetMs: futTestOffset,
    }),
    runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.spot.mainnet,
      path: '/api/v3/account',
      apiKey: cfg.apiKey,
      offsetMs: spotMainOffset,
    }),
    runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.futures.mainnet,
      path: '/fapi/v2/account',
      apiKey: cfg.apiKey,
      offsetMs: futMainOffset,
    }),
    runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.spot.mainnet,
      path: '/sapi/v1/account/apiRestrictions',
      apiKey: cfg.apiKey,
      offsetMs: spotMainOffset,
    }),
  ]);

  let flags: BinanceApiRestrictionFlags | undefined;
  if (restrictRaw.ok && restrictRaw.body && typeof restrictRaw.body === 'object') {
    const obj = restrictRaw.body as Record<string, unknown>;
    flags = {
      ipRestrict: Boolean(obj.ipRestrict),
      enableReading: Boolean(obj.enableReading),
      enableSpotAndMarginTrading: Boolean(obj.enableSpotAndMarginTrading),
      enableFutures: Boolean(obj.enableFutures),
      enableWithdrawals: Boolean(obj.enableWithdrawals),
    };
    recordWithdrawalPermissionObservation('mainnet', flags.enableWithdrawals, 'apiRestrictions');
  } else if (cfg.env !== 'mainnet' && ((cfg.env === 'demo' && spotDemoRaw.ok) || (cfg.env === 'testnet' && spotTestRaw.ok))) {
    // Binance Demo / Testnet sandboxes hold virtual-only funds and have no withdrawal API endpoints.
    recordWithdrawalPermissionObservation(cfg.env, false, 'sandboxNoWithdrawals');
  }

  const stripBody = (r: BinanceProbeResult & { body?: unknown }): BinanceProbeResult => ({
    ok: r.ok,
    status: r.status,
    code: r.code,
    message: r.message,
    latencyMs: r.latencyMs,
  });

  const probes = {
    spotDemo: stripBody(spotDemoRaw),
    futuresDemo: stripBody(futDemoRaw),
    spotTestnet: stripBody(spotTestRaw),
    futuresTestnet: stripBody(futTestRaw),
    spotMainnet: stripBody(spotMainRaw),
    futuresMainnet: stripBody(futMainRaw),
    apiRestrictions: { ...stripBody(restrictRaw), flags },
  };

  const activeSpot =
    cfg.env === 'demo' ? probes.spotDemo : cfg.env === 'testnet' ? probes.spotTestnet : probes.spotMainnet;
  const activeFut =
    cfg.env === 'demo' ? probes.futuresDemo : cfg.env === 'testnet' ? probes.futuresTestnet : probes.futuresMainnet;
  const ipLabel = egressIp ?? 'the current server IP';

  let verdict: BinanceDiagnosticResponse['verdict'];

  if (keyFormat.secretLooksPem) {
    verdict = {
      code: 'PEM_KEY',
      title: 'Asymmetric (RSA / Ed25519) secret detected',
      detail: 'Your secret contains a PEM header. This server signs orders using HMAC-SHA256.',
      steps: [
        'In Binance Demo / Testnet API Management, create an HMAC-SHA256 (System-generated) API key pair.',
        'Replace BINANCE_API_KEY and BINANCE_API_SECRET with the 64-character HMAC pair.',
      ],
    };
  } else if (
    keyFormat.keyEqualsSecret ||
    keyFormat.keyHasWhitespace ||
    keyFormat.secretHasWhitespace ||
    !keyFormat.keyIsAlnum ||
    !keyFormat.secretIsAlnum ||
    keyFormat.keyLen !== 64 ||
    keyFormat.secretLen !== 64
  ) {
    const issues: string[] = [];
    if (keyFormat.keyEqualsSecret) issues.push('API key and secret are identical');
    if (keyFormat.keyHasWhitespace || keyFormat.secretHasWhitespace) issues.push('contains spaces or line breaks');
    if (!keyFormat.keyIsAlnum || !keyFormat.secretIsAlnum) issues.push('contains unexpected symbols');
    if (keyFormat.keyLen !== 64) issues.push(`key is ${keyFormat.keyLen} chars (expected 64)`);
    if (keyFormat.secretLen !== 64) issues.push(`secret is ${keyFormat.secretLen} chars (expected 64)`);
    verdict = {
      code: 'FORMAT_ERROR',
      title: 'API key or secret format looks invalid',
      detail: `Standard Binance HMAC keys are 64 alphanumeric characters each. Detected: ${issues.join('; ')}.`,
      steps: [
        'Verify you pasted the exact 64-char API Key into BINANCE_API_KEY and the 64-char Secret into BINANCE_API_SECRET (with no quotes, labels, or line breaks).',
        'If your secret was hidden after creation, create a new HMAC-SHA256 key on Binance Demo or Testnet.',
      ],
    };
  } else if (activeSpot.ok && activeFut.ok) {
    verdict = {
      code: 'OK',
      title: `Connected cleanly to Binance ${cfg.env.toUpperCase()}`,
      detail:
        cfg.env === 'demo'
          ? 'Both Spot Demo (demo-api.binance.com) and USDⓈ-M Futures Demo (demo-fapi.binance.com) authenticated cleanly.'
          : cfg.env === 'testnet'
            ? 'Both Spot Testnet (testnet.binance.vision) and Futures Testnet (testnet.binancefuture.com) authenticated cleanly.'
            : 'Both Spot and USDⓈ-M Futures Mainnet signed requests succeeded.',
      steps: ['Click Sync Binance to refresh your balances, positions, and fills.'],
    };
  } else if (cfg.env !== 'demo' && (probes.spotDemo.ok || probes.futuresDemo.ok)) {
    verdict = {
      code: 'ENV_MISMATCH_DEMO',
      title: `Binance Demo key detected (currently on ${cfg.env.toUpperCase()})`,
      detail: `Your key authenticated on Binance Demo Trading (${probes.spotDemo.ok ? 'Spot Demo' : ''}${probes.spotDemo.ok && probes.futuresDemo.ok ? ' + ' : ''}${probes.futuresDemo.ok ? 'Futures Demo' : ''}).`,
      suggestedEnv: 'demo',
      steps: [
        'Click "Switch to DEMO" below to route immediately to demo-api.binance.com / demo-fapi.binance.com.',
        'Optional: set BINANCE_ENV=demo in project secrets so restarts start on Demo immediately.',
      ],
    };
  } else if (cfg.env !== 'testnet' && (probes.spotTestnet.ok || probes.futuresTestnet.ok)) {
    verdict = {
      code: 'ENV_MISMATCH_TESTNET',
      title: `Binance Testnet key detected (currently on ${cfg.env.toUpperCase()})`,
      detail: `Your key authenticated on classic Binance Testnet (${probes.spotTestnet.ok ? 'Spot Testnet' : ''}${probes.spotTestnet.ok && probes.futuresTestnet.ok ? ' + ' : ''}${probes.futuresTestnet.ok ? 'Futures Testnet' : ''}).`,
      suggestedEnv: 'testnet',
      steps: [
        'Click "Switch to TESTNET" below to route immediately to testnet.binance.vision / testnet.binancefuture.com.',
        'Optional: set BINANCE_ENV=testnet in project secrets.',
      ],
    };
  } else if (cfg.env !== 'mainnet' && (probes.spotMainnet.ok || probes.futuresMainnet.ok)) {
    verdict = {
      code: 'ENV_MISMATCH_MAINNET',
      title: `Mainnet key detected (currently on ${cfg.env.toUpperCase()})`,
      detail: 'Your key authenticated on live Binance MAINNET.',
      suggestedEnv: cfg.mainnetAllowed ? 'mainnet' : undefined,
      steps: cfg.mainnetAllowed
        ? ['Click "Switch to MAINNET" below only if you intend to use real-money Mainnet (orders remain in /order/test dry-run until armed).']
        : ['Set BINANCE_ALLOW_MAINNET=true if you intend to use real-money Mainnet, or replace the secrets with Binance Demo keys.'],
    };
  } else if (activeSpot.status === 451 || activeFut.status === 451) {
    verdict = {
      code: 'GEO_BLOCKED_451',
      title: 'Binance region restriction (HTTP 451)',
      detail: 'Binance blocks signed API traffic from this server region.',
      steps: ['Switch to DEMO or TESTNET mode above, or deploy in a Binance-supported region.'],
    };
  } else if (activeSpot.code === -1022 || activeFut.code === -1022) {
    verdict = {
      code: 'BAD_SIGNATURE_1022',
      title: 'Signature mismatch (-1022) — wrong API Secret',
      detail: 'Binance recognized the API key, but the HMAC signature did not match BINANCE_API_SECRET.',
      steps: [
        'Re-copy BINANCE_API_SECRET from your Binance Demo / Testnet API key panel.',
        'Ensure the key and secret were not swapped when pasted into secrets.',
      ],
    };
  } else if (activeSpot.ok && !activeFut.ok) {
    verdict = {
      code: 'PARTIAL_FUTURES',
      title: `${cfg.env.toUpperCase()} Spot connected — Futures returned an error`,
      detail: `Spot signed calls work cleanly, while Futures returned: ${activeFut.message}. (Classic Spot Testnet and Futures Testnet use separate API keys; Demo keys need Futures enabled.)`,
      steps:
        cfg.env === 'demo'
          ? [
              'Open demo.binance.com → Futures once to activate your Demo Futures wallet.',
              'In Demo API Management → Edit restrictions, enable "Enable Futures" and Save.',
            ]
          : [
              'Spot Testnet (testnet.binance.vision) is working and ready for virtual Spot trades.',
              'If you want unified Spot + Futures under one key, generate a Demo key on demo.binance.com and switch to DEMO.',
            ],
    };
  } else if (!activeSpot.ok && activeFut.ok) {
    verdict = {
      code: 'PARTIAL_SPOT',
      title: `${cfg.env.toUpperCase()} Futures connected — Spot returned an error`,
      detail: `Futures signed calls work cleanly, while Spot returned: ${activeSpot.message}.`,
      steps:
        cfg.env === 'demo'
          ? ['In demo.binance.com API Management, enable Reading and Spot & Margin Trading, then Save.']
          : ['Futures Testnet (testnet.binancefuture.com) is working for virtual USDⓈ-M Futures orders; classic Spot Testnet uses a separate key.'],
    };
  } else if (activeSpot.code === -2015 || activeFut.code === -2015) {
    verdict = {
      code: 'IP_OR_PERMISSIONS_2015',
      title: `Binance -2015 on ${cfg.env.toUpperCase()} — IP allowlist, permissions, or expired demo key`,
      detail: `Key format is valid (64/64 HMAC), and Demo, Testnet, and Mainnet all rejected signed access. On Binance Demo (${cfg.env.toUpperCase()}), add IP ${ipLabel} if IP restriction is on, verify trading permissions are saved, or confirm the key was not regenerated/expired.`,
      steps: [
        `Open ${cfg.env === 'demo' ? 'demo.binance.com' : cfg.env === 'testnet' ? 'testnet.binance.vision / testnet.binancefuture.com' : 'binance.com'} → API Management → Edit restrictions on key ${cfg.keyMask ?? ''}.`,
        `If IP restrictions are enabled, add server IP ${ipLabel} (or temporarily select Unrestricted on Demo if allowed).`,
        'Ensure Reading, Spot & Margin Trading, and Futures permissions are checked and saved.',
        'If your Demo key was created over 30–90 days ago or regenerated, create a fresh HMAC-SHA256 Demo key and update BINANCE_API_KEY / BINANCE_API_SECRET.',
      ],
    };
  } else {
    verdict = {
      code: 'UNKNOWN',
      title: 'Unable to verify Binance signed access',
      detail: `Spot: ${activeSpot.message} · Futures: ${activeFut.message}`,
      steps: [
        `Confirm ${ipLabel} is allowed (if IP restriction is on) and check which sandbox issued key ${cfg.keyMask ?? ''}.`,
        'Wait a few seconds and re-run this diagnostic.',
      ],
    };
  }

  return {
    ok: true,
    checkedAt,
    env: cfg.env,
    mainnetRequested: cfg.mainnetRequested,
    mainnetAllowed: cfg.mainnetAllowed,
    keysConfigured: true,
    keyMask: cfg.keyMask,
    egressIp,
    egressIpError: ipRes.ok ? undefined : ipRes.error,
    keyFormat,
    probes,
    verdict,
  };
}

export async function fetchSymbolFilters(
  market: BinanceMarket,
  symbol: string
): Promise<{ ok: true; filters: SymbolFilters; latencyMs: number } | { ok: false; error: string; status: number }> {
  const clean = symbol.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(clean)) {
    return { ok: false, status: 400, error: 'Invalid symbol format.' };
  }
  const cfg = getEnvConfig();
  const cacheKey = `${cfg.env}:${market}:${clean}`;
  const cached = filterCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < FILTER_CACHE_TTL_MS) {
    return { ok: true, filters: cached, latencyMs: 0 };
  }

  const path = market === 'SPOT' ? '/api/v3/exchangeInfo' : '/fapi/v1/exchangeInfo';
  const params = market === 'SPOT' ? { symbol: clean } : undefined;
  const res = await binanceFetch<{
    symbols?: Array<{
      symbol: string;
      status: string;
      filters: Array<Record<string, string>>;
    }>;
  }>({ market, path, params, signed: false });

  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }

  const found = res.data.symbols?.find((s) => s.symbol === clean);
  if (!found) {
    return { ok: false, status: 404, error: `${clean} was not found on Binance ${market} (${cfg.env}).` };
  }

  const lotFilter = found.filters.find((f) => f.filterType === 'LOT_SIZE');
  const priceFilter = found.filters.find((f) => f.filterType === 'PRICE_FILTER');
  const notionalFilter = found.filters.find(
    (f) => f.filterType === 'NOTIONAL' || f.filterType === 'MIN_NOTIONAL'
  );

  const parsed: SymbolFilters = {
    symbol: clean,
    status: found.status,
    stepSize: lotFilter?.stepSize ?? '0.0001',
    minQty: Number(lotFilter?.minQty ?? 0.0001),
    tickSize: priceFilter?.tickSize ?? '0.01',
    minNotional: Number(notionalFilter?.minNotional ?? notionalFilter?.notional ?? 5),
    fetchedAt: Date.now(),
  };

  filterCache.set(cacheKey, parsed);
  return { ok: true, filters: parsed, latencyMs: res.latencyMs };
}

async function fetchLivePrice(
  market: BinanceMarket,
  symbol: string
): Promise<{ ok: true; price: number; latencyMs: number } | { ok: false; error: string }> {
  const path = market === 'SPOT' ? '/api/v3/ticker/price' : '/fapi/v1/ticker/price';
  const res = await binanceFetch<{ price?: string }>({
    market,
    path,
    params: { symbol },
    signed: false,
  });
  if (!res.ok) return { ok: false, error: res.error };
  const p = Number(res.data.price);
  if (!Number.isFinite(p) || p <= 0) {
    return { ok: false, error: `Invalid ticker price returned for ${symbol}.` };
  }
  return { ok: true, price: p, latencyMs: res.latencyMs };
}

// ============================================================
// Authenticated Live Binance Account & Trade History Sync
// ============================================================

export async function fetchBinanceAccountSnapshot(): Promise<BinanceAccountSnapshot> {
  const cfg = getEnvConfig();
  const nowMs = Date.now();
  const snapshot: BinanceAccountSnapshot = {
    env: cfg.env,
    fetchedAt: nowMs,
    binanceServerTime: nowMs + timeSyncState.SPOT.offsetMs,
    spotReachable: false,
    futuresReachable: false,
    canTradeSpot: false,
    canWithdrawSpot: false,
    canTradeFutures: false,
    clockDriftMs: timeSyncState.SPOT.driftAbsMs,
    timeOffsetMs: timeSyncState.SPOT.offsetMs,
    latencyMs: null,
    spotBalances: [],
    spotUsdtFree: 0,
    spotUsdtLocked: 0,
    spotTotalUsdtValue: 0,
    futuresWalletUsdt: 0,
    futuresAvailableUsdt: 0,
    futuresUnrealizedPnlUsdt: 0,
    totalAccountEquityUsdt: 0,
    futuresPositions: [],
    openOrders: [],
  };

  if (!cfg.keysConfigured) {
    snapshot.spotError = 'Configure BINANCE_API_KEY and BINANCE_API_SECRET in Settings → Secrets.';
    snapshot.futuresError = snapshot.spotError;
    return snapshot;
  }

  const startedAt = Date.now();
  // Use cached clock offsets when fresh (refreshed every 5m or automatically on -1021) for fast live balance polling
  const [spotClock] = await Promise.all([syncBinanceClock('SPOT', false), syncBinanceClock('FUTURES', false)]);
  snapshot.clockDriftMs = spotClock.driftMs;
  snapshot.timeOffsetMs = spotClock.offsetMs;

  const [spotAcct, spotOrders, futAcct, futRisk, futOrders, priceLookup] = await Promise.all([
    binanceFetch<{
      canTrade?: boolean;
      canWithdraw?: boolean;
      balances?: Array<{ asset: string; free: string; locked: string }>;
    }>({ market: 'SPOT', path: '/api/v3/account', signed: true }),
    binanceFetch<
      Array<{
        orderId: number;
        clientOrderId: string;
        symbol: string;
        side: string;
        type: string;
        price: string;
        stopPrice?: string;
        origQty: string;
        executedQty: string;
        status: string;
        time: number;
      }>
    >({ market: 'SPOT', path: '/api/v3/openOrders', signed: true }),
    binanceFetch<{
      canTrade?: boolean;
      totalWalletBalance?: string;
      availableBalance?: string;
      totalUnrealizedProfit?: string;
    }>({ market: 'FUTURES', path: '/fapi/v2/account', signed: true }),
    binanceFetch<
      Array<{
        symbol: string;
        positionAmt: string;
        entryPrice: string;
        markPrice: string;
        unRealizedProfit: string;
        liquidationPrice: string;
        leverage: string;
        marginType: string;
        isolatedMargin: string;
        notional: string;
      }>
    >({ market: 'FUTURES', path: '/fapi/v2/positionRisk', signed: true }),
    binanceFetch<
      Array<{
        orderId: number;
        clientOrderId: string;
        symbol: string;
        side: string;
        type: string;
        price: string;
        stopPrice?: string;
        origQty: string;
        executedQty: string;
        status: string;
        time: number;
        reduceOnly?: boolean;
        closePosition?: boolean;
        positionSide?: string;
      }>
    >({ market: 'FUTURES', path: '/fapi/v1/openOrders', signed: true }),
    getSpotPriceLookup(),
  ]);

  // Also check Binance Futures Algo conditional orders (TP/SL on upgraded demo-fapi/fapi)
  const futAlgoOrders = await binanceFetch<
    | Array<{
        algoId?: number;
        clientAlgoId?: string;
        symbol?: string;
        side?: string;
        orderType?: string;
        type?: string;
        price?: string;
        triggerPrice?: string;
        quantity?: string;
        algoStatus?: string;
        createTime?: number;
        reduceOnly?: boolean;
        closePosition?: boolean;
        positionSide?: string;
      }>
    | {
        orders?: Array<{
          algoId?: number;
          clientAlgoId?: string;
          symbol?: string;
          side?: string;
          orderType?: string;
          type?: string;
          price?: string;
          triggerPrice?: string;
          quantity?: string;
          algoStatus?: string;
          createTime?: number;
          reduceOnly?: boolean;
          closePosition?: boolean;
          positionSide?: string;
        }>;
      }
  >({ market: 'FUTURES', path: '/fapi/v1/openAlgoOrders', signed: true }).catch(() => ({
    ok: false as const,
    status: 0,
    error: 'openAlgoOrders unavailable',
    latencyMs: 0,
  }));

  const STABLE_PARITY = new Set(['USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'USDP']);
  const btcUsdt = priceLookup.get('BTCUSDT') ?? 0;

  if (spotAcct.ok) {
    snapshot.spotReachable = true;
    snapshot.canTradeSpot = Boolean(spotAcct.data.canTrade);
    // Note: /api/v3/account `canWithdraw` is an account-level flag (always true on Demo/Testnet
    // virtual accounts and on non-frozen Mainnet accounts), NOT the API key's withdrawal scope.
    // On Mainnet, only /sapi/v1/account/apiRestrictions `enableWithdrawals` is authoritative.
    if (cfg.env !== 'mainnet') {
      snapshot.canWithdrawSpot = false;
      recordWithdrawalPermissionObservation(cfg.env, false, 'sandboxNoWithdrawals');
    } else {
      snapshot.canWithdrawSpot =
        withdrawalPermissionState.checkedEnv === 'mainnet' &&
        withdrawalPermissionState.enableWithdrawals === true;
    }
    const nonZero: BinanceBalanceItem[] = (spotAcct.data.balances ?? [])
      .map((b): BinanceBalanceItem | null => {
        const free = Number(b.free) || 0;
        const locked = Number(b.locked) || 0;
        const total = free + locked;
        if (total <= 0.00000001) return null;
        let usdtPrice = 0;
        if (STABLE_PARITY.has(b.asset)) {
          usdtPrice = 1;
        } else {
          const direct =
            priceLookup.get(`${b.asset}USDT`) ??
            priceLookup.get(`${b.asset}FDUSD`) ??
            priceLookup.get(`${b.asset}USDC`);
          if (direct && direct > 0) {
            usdtPrice = direct;
          } else {
            const viaBtc = priceLookup.get(`${b.asset}BTC`);
            if (viaBtc && btcUsdt > 0) usdtPrice = viaBtc * btcUsdt;
          }
        }
        const usdtValue = usdtPrice > 0 ? total * usdtPrice : 0;
        return { asset: b.asset, free, locked, total, usdtPrice, usdtValue };
      })
      .filter((b): b is BinanceBalanceItem => b !== null && b.total > 0.0000001)
      .sort((a, b) =>
        a.asset === 'USDT'
          ? -1
          : b.asset === 'USDT'
            ? 1
            : (b.usdtValue ?? 0) - (a.usdtValue ?? 0) || b.total - a.total
      );
    snapshot.spotTotalUsdtValue = nonZero.reduce((sum, b) => sum + (b.usdtValue ?? 0), 0);
    snapshot.spotBalances = nonZero.slice(0, 40);
    const usdt = nonZero.find((b) => b.asset === 'USDT');
    snapshot.spotUsdtFree = usdt?.free ?? 0;
    snapshot.spotUsdtLocked = usdt?.locked ?? 0;
  } else {
    snapshot.spotError = spotAcct.error;
  }

  if (spotOrders.ok && Array.isArray(spotOrders.data)) {
    for (const o of spotOrders.data.slice(0, 60)) {
      const stopP = Number(o.stopPrice) || 0;
      const limP = Number(o.price) || 0;
      snapshot.openOrders.push({
        market: 'SPOT',
        orderId: String(o.orderId),
        clientOrderId: o.clientOrderId,
        symbol: o.symbol,
        side: o.side,
        type: o.type,
        price: limP > 0 ? limP : stopP,
        stopPrice: stopP > 0 ? stopP : undefined,
        origQty: Number(o.origQty) || 0,
        executedQty: Number(o.executedQty) || 0,
        status: o.status,
        time: o.time,
      });
    }
  }

  if (futAcct.ok) {
    snapshot.futuresReachable = true;
    snapshot.canTradeFutures = Boolean(futAcct.data.canTrade);
    snapshot.futuresWalletUsdt = Number(futAcct.data.totalWalletBalance) || 0;
    snapshot.futuresAvailableUsdt = Number(futAcct.data.availableBalance) || 0;
    snapshot.futuresUnrealizedPnlUsdt = Number(futAcct.data.totalUnrealizedProfit) || 0;
  } else {
    snapshot.futuresError = futAcct.error;
  }

  if (futRisk.ok && Array.isArray(futRisk.data)) {
    snapshot.futuresPositions = futRisk.data
      .map((p) => {
        const amt = Number(p.positionAmt) || 0;
        const entry = Number(p.entryPrice) || 0;
        const mark = Number(p.markPrice) || entry;
        const lev = Math.max(1, Number(p.leverage) || 1);
        const notional = Math.abs(Number(p.notional) || amt * mark);
        return {
          symbol: p.symbol,
          side: (amt >= 0 ? 'LONG' : 'SHORT') as 'LONG' | 'SHORT',
          positionAmt: Math.abs(amt),
          entryPrice: entry,
          markPrice: mark,
          unrealizedProfit: Number(p.unRealizedProfit) || 0,
          leverage: lev,
          marginType: p.marginType?.toUpperCase() === 'ISOLATED' ? 'ISOLATED' : 'CROSS',
          isolatedMargin: Number(p.isolatedMargin) || notional / lev,
          notional,
          liquidationPrice: Number(p.liquidationPrice) || 0,
        };
      })
      .filter((p) => p.positionAmt > 0);
  }

  if (futOrders.ok && Array.isArray(futOrders.data)) {
    for (const o of futOrders.data.slice(0, 60)) {
      const stopP = Number(o.stopPrice) || 0;
      const limP = Number(o.price) || 0;
      snapshot.openOrders.push({
        market: 'FUTURES',
        orderId: String(o.orderId),
        clientOrderId: o.clientOrderId,
        symbol: o.symbol,
        side: o.side,
        type: o.type,
        price: limP > 0 ? limP : stopP,
        stopPrice: stopP > 0 ? stopP : undefined,
        origQty: Number(o.origQty) || 0,
        executedQty: Number(o.executedQty) || 0,
        status: o.status,
        time: o.time,
        reduceOnly: Boolean(o.reduceOnly),
        closePosition: Boolean(o.closePosition),
        positionSide: o.positionSide,
      });
    }
  }

  const rawAlgoList = futAlgoOrders.ok
    ? Array.isArray(futAlgoOrders.data)
      ? futAlgoOrders.data
      : Array.isArray(futAlgoOrders.data?.orders)
        ? futAlgoOrders.data.orders
        : []
    : [];
  if (rawAlgoList.length > 0) {
    const existingIds = new Set(snapshot.openOrders.filter((x) => x.market === 'FUTURES').map((x) => x.orderId));
    for (const ao of rawAlgoList.slice(0, 80)) {
      const id = ao.algoId ? String(ao.algoId) : '';
      if (!id || existingIds.has(id) || !ao.symbol) continue;
      const trigP = Number(ao.triggerPrice) || 0;
      const limP = Number(ao.price) || 0;
      snapshot.openOrders.push({
        market: 'FUTURES',
        orderId: id,
        clientOrderId: ao.clientAlgoId ?? `ALGO_${id}`,
        symbol: ao.symbol,
        side: ao.side ?? '',
        type: (ao.orderType ?? ao.type ?? 'STOP_MARKET').toUpperCase(),
        price: limP > 0 ? limP : trigP,
        stopPrice: trigP > 0 ? trigP : undefined,
        origQty: Number(ao.quantity) || 0,
        executedQty: 0,
        status: ao.algoStatus ?? 'NEW',
        time: ao.createTime ?? Date.now(),
        isAlgo: true,
        reduceOnly: Boolean(ao.reduceOnly),
        closePosition: Boolean(ao.closePosition),
        positionSide: ao.positionSide,
      });
    }
  }

  // Link real Binance SL & TP protective trigger orders directly onto each open Futures position
  for (const pos of snapshot.futuresPositions) {
    const expectedCloseSide = pos.side === 'LONG' ? 'SELL' : 'BUY';
    const matching = snapshot.openOrders.filter(
      (o) =>
        o.market === 'FUTURES' &&
        o.symbol === pos.symbol &&
        o.side.toUpperCase() === expectedCloseSide &&
        (!o.positionSide || o.positionSide === 'BOTH' || o.positionSide.toUpperCase() === pos.side)
    );
    for (const ord of matching) {
      const t = ord.type.toUpperCase();
      const triggerVal = ord.stopPrice && ord.stopPrice > 0 ? ord.stopPrice : ord.price;
      if (!triggerVal || triggerVal <= 0) continue;
      const isProfitSide =
        pos.side === 'LONG' ? triggerVal > pos.entryPrice * 0.998 : triggerVal < pos.entryPrice * 1.002;
      if (
        t.includes('TAKE_PROFIT') ||
        (t === 'LIMIT' && (ord.reduceOnly || ord.closePosition) && isProfitSide)
      ) {
        if (!pos.takeProfit) {
          pos.takeProfit = triggerVal;
          pos.tpOrderId = ord.orderId;
        }
      } else if (t.includes('STOP')) {
        if (!pos.stopLoss) {
          pos.stopLoss = triggerVal;
          pos.slOrderId = ord.orderId;
        }
      }
    }
  }

  snapshot.totalAccountEquityUsdt =
    snapshot.spotTotalUsdtValue + snapshot.futuresWalletUsdt + snapshot.futuresUnrealizedPnlUsdt;
  snapshot.fetchedAt = Date.now();
  snapshot.binanceServerTime = snapshot.fetchedAt + timeSyncState.SPOT.offsetMs;
  snapshot.latencyMs = Math.max(1, snapshot.fetchedAt - startedAt);
  return snapshot;
}

export async function fetchRecentBinanceTrades(
  symbolsHint?: string[]
): Promise<{ trades: BinanceAccountTradeItem[]; env: BinanceEnv; fetchedAt: number }> {
  const cfg = getEnvConfig();
  if (!cfg.keysConfigured) {
    return { trades: [], env: cfg.env, fetchedAt: Date.now() };
  }

  const querySyms = Array.from(
    new Set(
      (symbolsHint && symbolsHint.length > 0 ? symbolsHint : ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'])
        .map((s) => s.trim().toUpperCase())
        .filter((s) => SYMBOL_REGEX.test(s))
    )
  ).slice(0, 8);

  const collected: BinanceAccountTradeItem[] = [];

  const [spotLists, futRes] = await Promise.all([
    Promise.all(
      querySyms.map((symbol) =>
        binanceFetch<
          Array<{
            id: number;
            orderId: number;
            symbol: string;
            price: string;
            qty: string;
            quoteQty: string;
            commission: string;
            commissionAsset: string;
            time: number;
            isBuyer: boolean;
          }>
        >({
          market: 'SPOT',
          path: '/api/v3/myTrades',
          params: { symbol, limit: 10 },
          signed: true,
        })
      )
    ),
    binanceFetch<
      Array<{
        id: number;
        orderId: number;
        symbol: string;
        side: 'BUY' | 'SELL';
        price: string;
        qty: string;
        quoteQty: string;
        commission: string;
        commissionAsset: string;
        realizedPnl: string;
        time: number;
      }>
    >({
      market: 'FUTURES',
      path: '/fapi/v1/userTrades',
      params: { limit: 25 },
      signed: true,
    }),
  ]);

  for (const res of spotLists) {
    if (!res.ok || !Array.isArray(res.data)) continue;
    for (const t of res.data) {
      collected.push({
        id: `BN-S-${t.id}`,
        orderId: String(t.orderId),
        market: 'SPOT',
        symbol: t.symbol,
        side: t.isBuyer ? 'BUY' : 'SELL',
        price: Number(t.price) || 0,
        qty: Number(t.qty) || 0,
        quoteQty: Number(t.quoteQty) || 0,
        commission: Number(t.commission) || 0,
        commissionAsset: t.commissionAsset || 'USDT',
        realizedPnl: 0,
        time: Number(t.time) || Date.now(),
      });
    }
  }

  if (futRes.ok && Array.isArray(futRes.data)) {
    for (const t of futRes.data) {
      collected.push({
        id: `BN-F-${t.id}`,
        orderId: String(t.orderId),
        market: 'FUTURES',
        symbol: t.symbol,
        side: t.side === 'SELL' ? 'SELL' : 'BUY',
        price: Number(t.price) || 0,
        qty: Number(t.qty) || 0,
        quoteQty: Number(t.quoteQty) || 0,
        commission: Number(t.commission) || 0,
        commissionAsset: t.commissionAsset || 'USDT',
        realizedPnl: Number(t.realizedPnl) || 0,
        time: Number(t.time) || Date.now(),
      });
    }
  }

  collected.sort((a, b) => b.time - a.time);
  return { trades: collected.slice(0, 60), env: cfg.env, fetchedAt: Date.now() };
}

export async function closeLiveFuturesPosition(
  symbol: string
): Promise<{ ok: true; entry: AuditLogEntry; testOnly: boolean } | { ok: false; error: string }> {
  const cleanSym = symbol.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(cleanSym)) {
    return { ok: false, error: 'Invalid symbol format.' };
  }
  const cfg = getEnvConfig();
  if (!cfg.keysConfigured) {
    return { ok: false, error: 'Binance API keys are not configured.' };
  }

  const riskRes = await binanceFetch<
    Array<{ symbol: string; positionAmt: string; markPrice: string; leverage: string }>
  >({
    market: 'FUTURES',
    path: '/fapi/v2/positionRisk',
    params: { symbol: cleanSym },
    signed: true,
  });

  if (!riskRes.ok) {
    return { ok: false, error: riskRes.error };
  }
  const open = (Array.isArray(riskRes.data) ? riskRes.data : []).find(
    (p) => p.symbol === cleanSym && Math.abs(Number(p.positionAmt)) > 0
  );
  if (!open) {
    return { ok: false, error: `No open Binance Futures position found on ${cleanSym}.` };
  }

  const rawAmt = Number(open.positionAmt);
  const absAmt = Math.abs(rawAmt);
  const closeSide: OrderSide = rawAmt > 0 ? 'SELL' : 'BUY';
  const markPrice = Number(open.markPrice) || 0;
  const isTestMode = riskPolicy.orderExecutionMode === 'TEST_ENDPOINT';

  if (isTestMode) {
    const entry = pushAudit({
      action: 'CLOSE_POSITION',
      status: 'TEST_OK',
      env: cfg.env,
      automated: false,
      market: 'FUTURES',
      symbol: cleanSym,
      side: closeSide,
      orderType: 'MARKET',
      quantity: String(absAmt),
      avgPrice: markPrice,
      summary: `DRY-RUN verified reduceOnly close: ${closeSide} ${absAmt} ${cleanSym} (~$${(absAmt * markPrice).toFixed(2)})`,
    });
    return { ok: true, entry, testOnly: true };
  }

  const filters = await fetchSymbolFilters('FUTURES', cleanSym);
  const qtyStr = filters.ok ? formatStepValue(absAmt, filters.filters.stepSize) : String(absAmt);
  const clientOrderId = `TUP3_CLS_${Date.now().toString(36).toUpperCase()}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  let res = await binanceFetch<{ orderId?: number; avgPrice?: string; executedQty?: string; status?: string }>({
    market: 'FUTURES',
    path: '/fapi/v1/order',
    method: 'POST',
    params: {
      symbol: cleanSym,
      side: closeSide,
      type: 'MARKET',
      quantity: qtyStr,
      reduceOnly: 'true',
      newClientOrderId: clientOrderId,
    },
    signed: true,
  });

  // Seamless Hedge Mode retry when Binance returns -4061 ("position side does not match user's setting")
  if (!res.ok && res.code === -4061) {
    res = await binanceFetch<{ orderId?: number; avgPrice?: string; executedQty?: string; status?: string }>({
      market: 'FUTURES',
      path: '/fapi/v1/order',
      method: 'POST',
      params: {
        symbol: cleanSym,
        side: closeSide,
        positionSide: rawAmt > 0 ? 'LONG' : 'SHORT',
        type: 'MARKET',
        quantity: qtyStr,
        newClientOrderId: `${clientOrderId}_H`,
      },
      signed: true,
    });
  }

  if (!res.ok) {
    pushAudit({
      action: 'EXECUTE_ERROR',
      status: 'ERROR',
      env: cfg.env,
      automated: false,
      market: 'FUTURES',
      symbol: cleanSym,
      side: closeSide,
      summary: `Close position failed for ${cleanSym}: ${res.error}`,
    });
    return { ok: false, error: res.error };
  }

  const entry = pushAudit({
    action: 'CLOSE_POSITION',
    status: 'OK',
    env: cfg.env,
    automated: false,
    market: 'FUTURES',
    symbol: cleanSym,
    side: closeSide,
    orderType: 'MARKET',
    quantity: res.data.executedQty || qtyStr,
    avgPrice: Number(res.data.avgPrice) || markPrice,
    binanceOrderId: res.data.orderId ? String(res.data.orderId) : undefined,
    clientOrderId,
    summary: `Closed live ${cleanSym} position via reduceOnly ${closeSide} ${res.data.executedQty || qtyStr} (${res.data.status ?? 'SUBMITTED'})`,
  });
  return { ok: true, entry, testOnly: false };
}

// ============================================================
// Payload Normalization & Dual-Gate Approval Engine
// ============================================================

export function normalizeOrderPayload(raw: unknown): { ok: true; order: ExecutionOrderRequest } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Order payload must be a JSON object.' };
  }
  const r = raw as Record<string, unknown>;
  const symbol = typeof r.symbol === 'string' ? r.symbol.trim().toUpperCase() : '';
  if (!SYMBOL_REGEX.test(symbol)) {
    return { ok: false, error: 'Symbol must be 4–16 uppercase alphanumeric characters (e.g. BTCUSDT).' };
  }
  const market = r.market === 'FUTURES' ? 'FUTURES' : r.market === 'SPOT' ? 'SPOT' : null;
  if (!market) return { ok: false, error: 'Market must be SPOT or FUTURES.' };

  const side = r.side === 'BUY' ? 'BUY' : r.side === 'SELL' ? 'SELL' : null;
  if (!side) return { ok: false, error: 'Side must be BUY or SELL.' };

  const orderType = r.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET';
  const notionalUsdt = Number(r.notionalUsdt);
  if (!Number.isFinite(notionalUsdt) || notionalUsdt <= 0 || notionalUsdt > 10_000_000) {
    return { ok: false, error: 'notionalUsdt must be a positive finite number.' };
  }

  const optPos = (v: unknown): number | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  const limitPrice = optPos(r.limitPrice);
  if (orderType === 'LIMIT' && !limitPrice) {
    return { ok: false, error: 'Limit orders require a positive limitPrice.' };
  }

  const leverageRaw = optPos(r.leverage);
  const leverage = market === 'FUTURES' ? Math.round(leverageRaw ?? 5) : 1;
  if (leverage < 1 || leverage > 125) {
    return { ok: false, error: 'Leverage must be between 1 and 125.' };
  }

  const marginMode: MarginMode = r.marginMode === 'CROSS' ? 'CROSS' : 'ISOLATED';
  const stopLoss = optPos(r.stopLoss);
  const takeProfit = optPos(r.takeProfit);
  const confidence = r.confidence !== undefined && Number.isFinite(Number(r.confidence))
    ? Math.min(100, Math.max(0, Number(r.confidence)))
    : undefined;
  const riskReward = r.riskReward !== undefined && Number.isFinite(Number(r.riskReward))
    ? Math.min(100, Math.max(0, Number(r.riskReward)))
    : undefined;
  const clientDailyRealizedPnlUsdt =
    r.clientDailyRealizedPnlUsdt !== undefined && Number.isFinite(Number(r.clientDailyRealizedPnlUsdt))
      ? Number(r.clientDailyRealizedPnlUsdt)
      : undefined;

  const sourceSignalId =
    typeof r.sourceSignalId === 'string' ? r.sourceSignalId.trim().slice(0, 80) : undefined;
  const sourceLabel =
    typeof r.sourceLabel === 'string' ? r.sourceLabel.trim().slice(0, 120) : undefined;

  return {
    ok: true,
    order: {
      symbol,
      market,
      side,
      orderType,
      notionalUsdt: Math.round(notionalUsdt * 100) / 100,
      limitPrice,
      leverage,
      marginMode,
      stopLoss,
      takeProfit,
      confidence,
      riskReward,
      sourceSignalId,
      sourceLabel,
      clientDailyRealizedPnlUsdt,
    },
  };
}

function hashOrder(order: ExecutionOrderRequest): string {
  const canonical = JSON.stringify({
    symbol: order.symbol,
    market: order.market,
    side: order.side,
    orderType: order.orderType,
    notionalUsdt: order.notionalUsdt,
    limitPrice: order.limitPrice ?? null,
    leverage: order.leverage ?? 1,
    marginMode: order.marginMode ?? 'ISOLATED',
    stopLoss: order.stopLoss ?? null,
    takeProfit: order.takeProfit ?? null,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export async function runDualGateValidation(
  order: ExecutionOrderRequest,
  opts?: { recordAudit?: boolean; automated?: boolean }
): Promise<DualGateValidationResult> {
  const now = Date.now();
  const cfg = getEnvConfig();
  const exchangeChecks: GateCheckItem[] = [];
  const riskChecks: GateCheckItem[] = [];

  for (const [k, a] of pendingApprovals.entries()) {
    if (a.expiresAt <= now || a.used) pendingApprovals.delete(k);
  }

  // ---------------- GATE 1: EXCHANGE INTEGRATION ----------------
  exchangeChecks.push({
    id: 'ex_keys',
    label: 'Server API Credentials',
    passed: cfg.keysConfigured,
    detail: cfg.keysConfigured
      ? `AES-256-GCM sealed key (${cfg.keyMask}) · ${cfg.env.toUpperCase()}`
      : 'Add BINANCE_API_KEY and BINANCE_API_SECRET in Settings → Secrets',
    severity: cfg.keysConfigured ? 'ok' : 'block',
  });

  // Pillar 1: No withdrawal permissions on exchange API key
  if (
    cfg.env === 'mainnet' &&
    withdrawalPermissionState.enableWithdrawals === true &&
    withdrawalPermissionState.checkedEnv === 'mainnet'
  ) {
    exchangeChecks.push({
      id: 'ex_no_withdraw',
      label: 'API Key Withdrawal Lock',
      passed: false,
      detail: 'Blocked: Connected Mainnet Binance API key has withdrawal permissions enabled. Disable withdrawals in Binance API Management.',
      severity: 'block',
    });
  } else if (
    cfg.env === 'mainnet' &&
    cfg.keysConfigured &&
    (withdrawalPermissionState.enableWithdrawals === null || withdrawalPermissionState.checkedEnv !== 'mainnet')
  ) {
    exchangeChecks.push({
      id: 'ex_no_withdraw',
      label: 'API Key Withdrawal Lock',
      passed: false,
      detail: 'Run API permission audit in Security Centre to verify withdrawals are disabled before routing Mainnet orders.',
      severity: 'block',
    });
  } else if (cfg.env === 'mainnet' && withdrawalPermissionState.enableWithdrawals === false) {
    exchangeChecks.push({
      id: 'ex_no_withdraw',
      label: 'API Key Withdrawal Lock',
      passed: true,
      detail: `Verified disabled via Binance apiRestrictions · ${BLOCKED_WITHDRAWAL_PATH_PATTERNS.length} transfer paths blocked`,
      severity: 'ok',
    });
  } else {
    exchangeChecks.push({
      id: 'ex_no_withdraw',
      label: 'API Key Withdrawal Lock',
      passed: true,
      detail: `Sandbox virtual funds only · ${BLOCKED_WITHDRAWAL_PATH_PATTERNS.length} withdrawal/transfer paths blocked`,
      severity: 'ok',
    });
  }

  const [clock, filtersRes, priceRes] = await Promise.all([
    syncBinanceClock(order.market, true),
    fetchSymbolFilters(order.market, order.symbol),
    fetchLivePrice(order.market, order.symbol),
  ]);

  // With automatic offset calibration, connectivity succeeds as long as serverTime is reachable
  const clockOk = clock.driftMs !== null;
  exchangeChecks.push({
    id: 'ex_clock',
    label: 'Exchange Time Sync',
    passed: clockOk,
    detail:
      clock.driftMs !== null
        ? `Calibrated offset ${clock.offsetMs >= 0 ? '+' : ''}${clock.offsetMs}ms · RTT ${clock.latencyMs ?? 0}ms`
        : clock.error ?? 'Unable to reach Binance time endpoint',
    severity: clockOk ? 'ok' : 'block',
  });

  let stepSize: string | null = null;
  let tickSize = '0.01';
  let minNotional: number | null = null;
  const livePrice: number | null = priceRes.ok ? priceRes.price : null;
  let computedQty: string | null = null;

  if (filtersRes.ok) {
    stepSize = filtersRes.filters.stepSize;
    tickSize = filtersRes.filters.tickSize;
    minNotional = filtersRes.filters.minNotional;
    const active = filtersRes.filters.status === 'TRADING';
    exchangeChecks.push({
      id: 'ex_symbol',
      label: 'Symbol Exchange Status',
      passed: active,
      detail: `${order.symbol} status ${filtersRes.filters.status} (step ${stepSize})`,
      severity: active ? 'ok' : 'block',
    });
  } else {
    exchangeChecks.push({
      id: 'ex_symbol',
      label: 'Symbol Exchange Status',
      passed: false,
      detail: filtersRes.error,
      severity: 'block',
    });
  }

  if (priceRes.ok && livePrice !== null) {
    exchangeChecks.push({
      id: 'ex_price',
      label: 'Live Binance Ticker',
      passed: true,
      detail: `${order.symbol} @ $${livePrice} (${priceRes.latencyMs}ms)`,
      severity: 'ok',
    });
  } else {
    exchangeChecks.push({
      id: 'ex_price',
      label: 'Live Binance Ticker',
      passed: false,
      detail: priceRes.ok ? 'No ticker' : priceRes.error,
      severity: 'block',
    });
  }

  if (filtersRes.ok && livePrice !== null && stepSize !== null && minNotional !== null) {
    const refPrice = order.orderType === 'LIMIT' && order.limitPrice ? order.limitPrice : livePrice;
    const rawQty = order.notionalUsdt / refPrice;
    computedQty = formatStepValue(rawQty, stepSize);
    const qtyNum = Number(computedQty);
    const effectiveNotional = qtyNum * refPrice;
    const meetsQty = qtyNum >= filtersRes.filters.minQty && effectiveNotional >= minNotional;
    exchangeChecks.push({
      id: 'ex_lot',
      label: 'Lot Size & Min Notional',
      passed: meetsQty,
      detail: meetsQty
        ? `Qty ${computedQty} (~$${effectiveNotional.toFixed(2)} ≥ $${minNotional} min)`
        : `Qty ${computedQty} ($${effectiveNotional.toFixed(2)}) below Binance min $${minNotional} / ${filtersRes.filters.minQty}`,
      severity: meetsQty ? 'ok' : 'block',
    });
  } else {
    exchangeChecks.push({
      id: 'ex_lot',
      label: 'Lot Size & Min Notional',
      passed: false,
      detail: 'Awaiting live exchange filters & price',
      severity: 'block',
    });
  }

  if (cfg.keysConfigured && order.market === 'SPOT' && computedQty && Number(computedQty) > 0 && filtersRes.ok) {
    const testParams: Record<string, string | number | undefined> = {
      symbol: order.symbol,
      side: order.side,
      type: order.orderType,
      quantity: computedQty,
    };
    if (order.orderType === 'LIMIT' && order.limitPrice) {
      testParams.timeInForce = 'GTC';
      testParams.price = formatStepValue(order.limitPrice, tickSize);
    }
    const testRes = await binanceFetch<Record<string, unknown>>({
      market: 'SPOT',
      path: '/api/v3/order/test',
      method: 'POST',
      params: testParams,
      signed: true,
    });
    exchangeChecks.push({
      id: 'ex_spot_test',
      label: 'Binance Signed /order/test',
      passed: testRes.ok,
      detail: testRes.ok ? `Accepted by Binance engine (${testRes.latencyMs}ms)` : testRes.error,
      severity: testRes.ok ? 'ok' : 'block',
    });
  }

  if (cfg.keysConfigured && order.market === 'FUTURES' && computedQty && Number(computedQty) > 0 && filtersRes.ok) {
    const futAuthRes = await binanceFetch<Array<Record<string, unknown>>>({
      market: 'FUTURES',
      path: '/fapi/v2/balance',
      method: 'GET',
      signed: true,
    });
    exchangeChecks.push({
      id: 'ex_fut_auth',
      label: 'Binance Futures Signed Auth',
      passed: futAuthRes.ok,
      detail: futAuthRes.ok
        ? `Futures ${cfg.env.toUpperCase()} wallet verified (${futAuthRes.latencyMs}ms)`
        : futAuthRes.error,
      severity: futAuthRes.ok ? 'ok' : 'block',
    });
  }

  // ---------------- GATE 2: RISK CONTROL ----------------
  const dailyNotionalUsed = getDailyNotionalUsed(now);
  const ordersLastHour = getOrdersLastHour(now);

  riskChecks.push({
    id: 'rk_kill',
    label: 'Emergency Kill Switch',
    passed: !riskPolicy.killSwitchActive,
    detail: riskPolicy.killSwitchActive ? 'HALTED — all live & automated orders blocked' : 'Armed · Ready',
    severity: riskPolicy.killSwitchActive ? 'block' : 'ok',
  });

  const marketAllowed = order.market === 'SPOT' ? riskPolicy.allowSpot : riskPolicy.allowFutures;
  riskChecks.push({
    id: 'rk_market',
    label: 'Market Permission',
    passed: marketAllowed,
    detail: marketAllowed ? `${order.market} desk enabled` : `${order.market} disabled in Risk Policy`,
    severity: marketAllowed ? 'ok' : 'block',
  });

  const symAllowed =
    riskPolicy.allowedSymbols.includes(order.symbol) ||
    (dynamicUniverseWhitelist.has(order.symbol) && isValidTradeableUsdtSymbol(order.symbol));
  riskChecks.push({
    id: 'rk_whitelist',
    label: 'Symbol Whitelist',
    passed: symAllowed,
    detail: symAllowed
      ? riskPolicy.allowedSymbols.includes(order.symbol)
        ? `${order.symbol} approved`
        : `${order.symbol} verified via wide-net liquidity scanner`
      : `${order.symbol} is not in allowed whitelist`,
    severity: symAllowed ? 'ok' : 'block',
  });

  const sizeOk = order.notionalUsdt <= riskPolicy.maxOrderNotionalUsdt;
  riskChecks.push({
    id: 'rk_size',
    label: 'Max Order Notional',
    passed: sizeOk,
    detail: `$${order.notionalUsdt.toFixed(2)} / $${riskPolicy.maxOrderNotionalUsdt.toFixed(0)} max`,
    severity: sizeOk ? 'ok' : 'block',
  });

  const dailyOk = dailyNotionalUsed + order.notionalUsdt <= riskPolicy.maxDailyNotionalUsdt;
  riskChecks.push({
    id: 'rk_daily',
    label: 'Daily Notional Quota',
    passed: dailyOk,
    detail: `$${(dailyNotionalUsed + order.notionalUsdt).toFixed(0)} / $${riskPolicy.maxDailyNotionalUsdt.toFixed(0)} daily cap`,
    severity: dailyOk ? 'ok' : 'block',
  });

  const lev = order.leverage ?? 1;
  const levOk = order.market === 'SPOT' || lev <= riskPolicy.maxLeverage;
  riskChecks.push({
    id: 'rk_lev',
    label: 'Leverage Cap',
    passed: levOk,
    detail: order.market === 'SPOT' ? '1x Spot (unleveraged)' : `${lev}x / ${riskPolicy.maxLeverage}x max`,
    severity: levOk ? 'ok' : 'block',
  });

  const rateOk = ordersLastHour < riskPolicy.maxOrdersPerHour;
  riskChecks.push({
    id: 'rk_hourly',
    label: 'Hourly Order Cap',
    passed: rateOk,
    detail: `${ordersLastHour} / ${riskPolicy.maxOrdersPerHour} orders in past 60m`,
    severity: rateOk ? 'ok' : 'block',
  });

  const elapsedSec = lastExecutionAt > 0 ? Math.floor((now - lastExecutionAt) / 1000) : riskPolicy.cooldownSeconds + 1;
  const cooldownOk = elapsedSec >= riskPolicy.cooldownSeconds;
  riskChecks.push({
    id: 'rk_cooldown',
    label: 'Execution Cooldown',
    passed: cooldownOk,
    detail: cooldownOk
      ? `${riskPolicy.cooldownSeconds}s spacing clear`
      : `Wait ${riskPolicy.cooldownSeconds - elapsedSec}s before next order`,
    severity: cooldownOk ? 'ok' : 'block',
  });

  if (riskPolicy.requireStopLoss) {
    const isSpotSellExit = order.market === 'SPOT' && order.side === 'SELL';
    const hasSl = typeof order.stopLoss === 'number' && order.stopLoss > 0;
    let slDirectionOk = true;
    const refP = order.limitPrice ?? livePrice;
    if (hasSl && refP && order.stopLoss) {
      slDirectionOk = order.side === 'BUY' ? order.stopLoss < refP : order.stopLoss > refP;
    }
    const passedSl = isSpotSellExit || !hasSl || slDirectionOk;
    riskChecks.push({
      id: 'rk_sl',
      label: 'Protective Stop-Loss',
      passed: passedSl,
      detail: isSpotSellExit
        ? 'Spot SELL exit (no entry SL needed)'
        : !hasSl
          ? 'Auto-enforced 2.0% SL & 4.0% TP bracket on Binance dispatch'
          : slDirectionOk
            ? `SL @ $${order.stopLoss}${order.takeProfit ? ` · TP @ $${order.takeProfit}` : ' · Auto TP'}`
            : `SL $${order.stopLoss} is on wrong side of ${order.side} ref $${refP}`,
      severity: passedSl ? 'ok' : 'block',
    });
  }

  if (order.confidence !== undefined) {
    const confOk = order.confidence >= riskPolicy.minConfidencePct;
    riskChecks.push({
      id: 'rk_conf',
      label: 'Signal Confidence Floor',
      passed: confOk,
      detail: `${order.confidence.toFixed(0)}% / ${riskPolicy.minConfidencePct}% min`,
      severity: confOk ? 'ok' : 'block',
    });
  }

  if (order.riskReward !== undefined) {
    const rrOk = order.riskReward >= riskPolicy.minRiskReward;
    riskChecks.push({
      id: 'rk_rr',
      label: 'Risk : Reward Ratio',
      passed: rrOk,
      detail: `${order.riskReward.toFixed(2)}R / ${riskPolicy.minRiskReward.toFixed(1)}R min`,
      severity: rrOk ? 'ok' : 'block',
    });
  }

  if (order.clientDailyRealizedPnlUsdt !== undefined) {
    const drawdownExceeded = order.clientDailyRealizedPnlUsdt <= -riskPolicy.dailyLossLimitUsdt;
    riskChecks.push({
      id: 'rk_loss',
      label: 'Daily Loss Limit',
      passed: !drawdownExceeded,
      detail: drawdownExceeded
        ? `Realized $${order.clientDailyRealizedPnlUsdt.toFixed(2)} breached -$${riskPolicy.dailyLossLimitUsdt} limit`
        : `Within -$${riskPolicy.dailyLossLimitUsdt} daily limit`,
      severity: drawdownExceeded ? 'block' : 'ok',
    });
  }

  const exchangePassed = exchangeChecks.every((c) => c.passed);
  const riskPassed = riskChecks.every((c) => c.passed);
  const approved = exchangePassed && riskPassed && computedQty !== null && livePrice !== null;

  let approvalId: string | null = null;
  let expiresAt: number | null = null;

  if (approved && computedQty !== null && livePrice !== null && stepSize !== null && minNotional !== null) {
    approvalId = `APR-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    expiresAt = now + APPROVAL_TTL_MS;
    pendingApprovals.set(approvalId, {
      id: approvalId,
      payloadHash: hashOrder(order),
      order,
      computedQty,
      livePrice,
      stepSize,
      minNotional,
      tickSize,
      exchangeChecks,
      riskChecks,
      createdAt: now,
      expiresAt,
      used: false,
    });
  }

  if (opts?.recordAudit !== false) {
    pushAudit({
      action: approved ? 'VALIDATE_PASS' : 'VALIDATE_BLOCK',
      status: approved ? 'OK' : 'BLOCKED',
      env: cfg.env,
      automated: Boolean(opts?.automated),
      market: order.market,
      symbol: order.symbol,
      side: order.side,
      orderType: order.orderType,
      notionalUsdt: order.notionalUsdt,
      quantity: computedQty ?? undefined,
      leverage: order.leverage,
      sourceLabel: order.sourceLabel,
      summary: approved
        ? `Dual-gate APPROVED (${approvalId}) · ${order.market} ${order.side} ${computedQty} ${order.symbol}`
        : `Blocked: ${[...exchangeChecks, ...riskChecks]
            .filter((c) => !c.passed)
            .map((c) => c.label)
            .join(', ')}`,
      exchangeChecks,
      riskChecks,
    });
  }

  return {
    approved,
    approvalId,
    expiresAt,
    checkedAt: now,
    env: cfg.env,
    mainnetAllowed: cfg.mainnetAllowed,
    orderExecutionMode: riskPolicy.orderExecutionMode,
    exchangeGate: {
      passed: exchangePassed,
      summary: exchangePassed
        ? `Passed (${exchangeChecks.length}/${exchangeChecks.length})`
        : `${exchangeChecks.filter((c) => !c.passed).length} exchange check(s) failed`,
      checks: exchangeChecks,
      livePrice,
      computedQty,
      stepSize,
      minNotional,
      latencyMs: clock.latencyMs,
      clockDriftMs: clock.driftMs,
    },
    riskGate: {
      passed: riskPassed,
      summary: riskPassed
        ? `Passed (${riskChecks.length}/${riskChecks.length})`
        : `${riskChecks.filter((c) => !c.passed).length} risk rule(s) failed`,
      checks: riskChecks,
      dailyNotionalUsedUsdt: dailyNotionalUsed,
      ordersLastHour,
    },
    normalizedOrder: order,
  };
}

// ============================================================
// Direct Automated Binance Order Dispatch
// ============================================================

export async function executeApprovedBinanceOrder(input: {
  approvalId?: string;
  order: ExecutionOrderRequest;
  automated?: boolean;
}): Promise<
  | { ok: true; entry: AuditLogEntry; rawOrderId?: string; executedQty: string; avgPrice: number; testOnly: boolean }
  | { ok: false; error: string; validation?: DualGateValidationResult; entry?: AuditLogEntry }
> {
  const cfg = getEnvConfig();
  const isAutomated = Boolean(input.automated);

  if (riskPolicy.killSwitchActive) {
    return { ok: false, error: 'Emergency Kill Switch is active. Disarm it before dispatching orders.' };
  }

  if (isAutomated && !riskPolicy.autoExecEnabled) {
    return { ok: false, error: 'Automated execution is currently paused on the server.' };
  }

  let approval: StoredApproval | undefined;

  if (input.approvalId && !isAutomated) {
    const found = pendingApprovals.get(input.approvalId);
    if (!found) {
      return { ok: false, error: 'Approval token not found or expired. Re-run dual-gate validation.' };
    }
    if (found.used) {
      return { ok: false, error: 'Approval token was already used. Re-validate before sending another order.' };
    }
    if (found.expiresAt <= Date.now()) {
      pendingApprovals.delete(found.id);
      return { ok: false, error: 'Approval token expired (>120s). Re-validate for fresh price & risk check.' };
    }
    if (found.payloadHash !== hashOrder(input.order)) {
      return { ok: false, error: 'Order parameters changed after approval. Re-validate before executing.' };
    }
    const now = Date.now();
    if (getOrdersLastHour(now) >= riskPolicy.maxOrdersPerHour) {
      return { ok: false, error: 'Hourly order limit reached.' };
    }
    if (getDailyNotionalUsed(now) + found.order.notionalUsdt > riskPolicy.maxDailyNotionalUsdt) {
      return { ok: false, error: 'Daily notional quota exceeded.' };
    }
    if (lastExecutionAt > 0 && now - lastExecutionAt < riskPolicy.cooldownSeconds * 1000) {
      return { ok: false, error: 'Execution cooldown still active.' };
    }
    approval = found;
    approval.used = true;
    pendingApprovals.delete(found.id);
  } else {
    const val = await runDualGateValidation(input.order, { recordAudit: false, automated: isAutomated });
    if (!val.approved || !val.approvalId) {
      const entry = pushAudit({
        action: 'VALIDATE_BLOCK',
        status: 'BLOCKED',
        env: cfg.env,
        automated: isAutomated,
        market: input.order.market,
        symbol: input.order.symbol,
        side: input.order.side,
        orderType: input.order.orderType,
        notionalUsdt: input.order.notionalUsdt,
        leverage: input.order.leverage,
        sourceLabel: input.order.sourceLabel,
        summary: `Execution blocked by gate: ${[...val.exchangeGate.checks, ...val.riskGate.checks]
          .filter((c) => !c.passed)
          .map((c) => c.label)
          .join(', ')}`,
        exchangeChecks: val.exchangeGate.checks,
        riskChecks: val.riskGate.checks,
      });
      return {
        ok: false,
        error: 'Order did not pass both Exchange Integration and Risk Control gates.',
        validation: val,
        entry,
      };
    }
    approval = pendingApprovals.get(val.approvalId);
    if (approval) {
      approval.used = true;
      pendingApprovals.delete(val.approvalId);
    }
  }

  if (!approval) {
    return { ok: false, error: 'Internal approval lock missing. Please retry.' };
  }

  const order = approval.order;
  const qty = approval.computedQty;
  const clientOrderId = `TUP3_${Date.now().toString(36).toUpperCase()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const isTestMode = riskPolicy.orderExecutionMode === 'TEST_ENDPOINT';

  // ---------------- SPOT DISPATCH ----------------
  if (order.market === 'SPOT') {
    const params: Record<string, string | number | undefined> = {
      symbol: order.symbol,
      side: order.side,
      type: order.orderType,
      quantity: qty,
      newClientOrderId: clientOrderId,
      newOrderRespType: 'RESULT',
    };
    if (order.orderType === 'LIMIT' && order.limitPrice) {
      params.timeInForce = 'GTC';
      params.price = formatStepValue(order.limitPrice, approval.tickSize);
    }

    const endpoint = isTestMode ? '/api/v3/order/test' : '/api/v3/order';
    const res = await binanceFetch<{
      orderId?: number;
      clientOrderId?: string;
      executedQty?: string;
      cummulativeQuoteQty?: string;
      status?: string;
    }>({
      market: 'SPOT',
      path: endpoint,
      method: 'POST',
      params,
      signed: true,
    });

    if (!res.ok) {
      const entry = pushAudit({
        action: 'EXECUTE_ERROR',
        status: 'ERROR',
        env: cfg.env,
        automated: isAutomated,
        market: 'SPOT',
        symbol: order.symbol,
        side: order.side,
        orderType: order.orderType,
        notionalUsdt: order.notionalUsdt,
        quantity: qty,
        clientOrderId,
        sourceLabel: order.sourceLabel,
        summary: `Spot dispatch failed: ${res.error}`,
        exchangeChecks: approval.exchangeChecks,
        riskChecks: approval.riskChecks,
      });
      return { ok: false, error: res.error, entry };
    }

    const now = Date.now();
    lastExecutionAt = now;
    executionTimestamps.push(now);
    if (!isTestMode) {
      addDailyNotional(order.notionalUsdt, now);
    }

    const rawExecutedQty = Number(res.data.executedQty ?? 0);
    const execQty = rawExecutedQty > 0 ? String(res.data.executedQty) : qty;
    const cumQuote = Number(res.data.cummulativeQuoteQty ?? 0);
    const avgPrice =
      cumQuote > 0 && rawExecutedQty > 0 ? cumQuote / rawExecutedQty : order.limitPrice ?? approval.livePrice;

    // Attach real Binance Spot protective TP & SL (OCO) on BUY orders so TP/SL ALWAYS appear in Binance
    const spotProtectiveOrders: NonNullable<AuditLogEntry['protectiveOrders']> = [];
    if (!isTestMode && order.side === 'BUY' && avgPrice > 0 && res.data.status !== 'CANCELED' && res.data.status !== 'REJECTED') {
      const resolvedTp =
        order.takeProfit && Number.isFinite(order.takeProfit) && order.takeProfit > avgPrice * 1.001
          ? order.takeProfit
          : avgPrice * 1.04;
      const resolvedSl =
        order.stopLoss && Number.isFinite(order.stopLoss) && order.stopLoss > 0 && order.stopLoss < avgPrice * 0.999
          ? order.stopLoss
          : avgPrice * 0.98;

      if (rawExecutedQty > 0) {
        const spotResult = await placeSpotProtectiveOco({
          symbol: order.symbol,
          qtyNum: rawExecutedQty,
          avgPrice,
          stopLoss: resolvedSl,
          takeProfit: resolvedTp,
          tickSize: approval.tickSize,
          stepSize: approval.stepSize,
        });
        spotProtectiveOrders.push(...spotResult.protectiveOrders);
      } else if (order.orderType === 'LIMIT') {
        const limitKey = `SPOT:${order.symbol}:${res.data.orderId ?? clientOrderId}`;
        pendingLimitProtections.set(limitKey, {
          key: limitKey,
          market: 'SPOT',
          symbol: order.symbol,
          orderId: res.data.orderId ? String(res.data.orderId) : undefined,
          side: 'BUY',
          stopLoss: resolvedSl,
          takeProfit: resolvedTp,
          tickSize: approval.tickSize,
          stepSize: approval.stepSize,
          hedgeModeUsed: false,
          hedgePositionSide: 'LONG',
          createdAt: now,
          attempts: 0,
        });
        spotProtectiveOrders.push(
          { type: 'TP', price: Number(formatStepValue(resolvedTp, approval.tickSize)), status: 'ARMED_ON_FILL' },
          { type: 'SL', price: Number(formatStepValue(resolvedSl, approval.tickSize)), status: 'ARMED_ON_FILL' }
        );
      }
    }

    const spotBracketSummary =
      spotProtectiveOrders.length > 0
        ? ` · ${spotProtectiveOrders.map((p) => `${p.type} $${p.price} [${p.status}]`).join(' · ')}`
        : '';

    const entry = pushAudit({
      action: isTestMode ? 'EXECUTE_TEST' : isAutomated ? 'EXECUTE_AUTO' : 'EXECUTE_LIVE',
      status: isTestMode ? 'TEST_OK' : 'OK',
      env: cfg.env,
      automated: isAutomated,
      market: 'SPOT',
      symbol: order.symbol,
      side: order.side,
      orderType: order.orderType,
      notionalUsdt: order.notionalUsdt,
      quantity: execQty,
      avgPrice,
      binanceOrderId: res.data.orderId ? String(res.data.orderId) : undefined,
      clientOrderId,
      protectiveOrders: spotProtectiveOrders.length > 0 ? spotProtectiveOrders : undefined,
      sourceLabel: order.sourceLabel,
      summary: isTestMode
        ? `Binance /api/v3/order/test PASSED · SPOT ${order.side} ${qty} ${order.symbol} (~$${order.notionalUsdt.toFixed(2)})`
        : `${isAutomated ? 'AUTO ' : ''}SPOT ${order.side} ${execQty} ${order.symbol} @ $${avgPrice.toFixed(4)} (${res.data.status ?? 'SUBMITTED'})${spotBracketSummary}`,
      exchangeChecks: approval.exchangeChecks,
      riskChecks: approval.riskChecks,
    });

    return {
      ok: true,
      entry,
      rawOrderId: res.data.orderId ? String(res.data.orderId) : undefined,
      executedQty: execQty,
      avgPrice,
      testOnly: isTestMode,
    };
  }

  // ---------------- FUTURES (USDT-M) DISPATCH ----------------
  if (isTestMode) {
    const acctCheck = await binanceFetch<Array<Record<string, unknown>>>({
      market: 'FUTURES',
      path: '/fapi/v2/balance',
      method: 'GET',
      signed: true,
    });
    if (!acctCheck.ok) {
      const entry = pushAudit({
        action: 'EXECUTE_ERROR',
        status: 'ERROR',
        env: cfg.env,
        automated: isAutomated,
        market: 'FUTURES',
        symbol: order.symbol,
        side: order.side,
        orderType: order.orderType,
        notionalUsdt: order.notionalUsdt,
        quantity: qty,
        leverage: order.leverage,
        clientOrderId,
        sourceLabel: order.sourceLabel,
        summary: `Futures dry-run auth check failed: ${acctCheck.error}`,
        exchangeChecks: approval.exchangeChecks,
        riskChecks: approval.riskChecks,
      });
      return { ok: false, error: acctCheck.error, entry };
    }
    const now = Date.now();
    lastExecutionAt = now;
    executionTimestamps.push(now);
    const refP = order.limitPrice ?? approval.livePrice;
    const entry = pushAudit({
      action: 'EXECUTE_TEST',
      status: 'TEST_OK',
      env: cfg.env,
      automated: isAutomated,
      market: 'FUTURES',
      symbol: order.symbol,
      side: order.side,
      orderType: order.orderType,
      notionalUsdt: order.notionalUsdt,
      quantity: qty,
      avgPrice: refP,
      leverage: order.leverage,
      clientOrderId,
      sourceLabel: order.sourceLabel,
      summary: `Futures DRY-RUN verified (signed auth + filters + risk) · ${order.side} ${qty} ${order.symbol} ${order.leverage}x`,
      exchangeChecks: approval.exchangeChecks,
      riskChecks: approval.riskChecks,
    });
    return { ok: true, entry, executedQty: qty, avgPrice: refP, testOnly: true };
  }

  await binanceFetch({
    market: 'FUTURES',
    path: '/fapi/v1/marginType',
    method: 'POST',
    params: {
      symbol: order.symbol,
      marginType: order.marginMode === 'CROSS' ? 'CROSSED' : 'ISOLATED',
    },
    signed: true,
  });

  const levRes = await binanceFetch({
    market: 'FUTURES',
    path: '/fapi/v1/leverage',
    method: 'POST',
    params: {
      symbol: order.symbol,
      leverage: Math.min(riskPolicy.maxLeverage, order.leverage ?? 1),
    },
    signed: true,
  });
  if (!levRes.ok) {
    const entry = pushAudit({
      action: 'EXECUTE_ERROR',
      status: 'ERROR',
      env: cfg.env,
      automated: isAutomated,
      market: 'FUTURES',
      symbol: order.symbol,
      side: order.side,
      orderType: order.orderType,
      notionalUsdt: order.notionalUsdt,
      quantity: qty,
      leverage: order.leverage,
      clientOrderId,
      sourceLabel: order.sourceLabel,
      summary: `Failed setting Futures leverage ${order.leverage}x: ${levRes.error}`,
    });
    return { ok: false, error: levRes.error, entry };
  }

  const futParams: Record<string, string | number | undefined> = {
    symbol: order.symbol,
    side: order.side,
    type: order.orderType,
    quantity: qty,
    newClientOrderId: clientOrderId,
    newOrderRespType: 'RESULT',
  };
  if (order.orderType === 'LIMIT' && order.limitPrice) {
    futParams.timeInForce = 'GTC';
    futParams.price = formatStepValue(order.limitPrice, approval.tickSize);
  }

  let hedgeModeUsed = false;
  const hedgePositionSide = order.side === 'BUY' ? 'LONG' : 'SHORT';

  let orderRes = await binanceFetch<{
    orderId?: number;
    status?: string;
    avgPrice?: string;
    executedQty?: string;
  }>({
    market: 'FUTURES',
    path: '/fapi/v1/order',
    method: 'POST',
    params: futParams,
    signed: true,
  });

  // Seamless Hedge Mode retry when Binance Futures returns -4061
  if (!orderRes.ok && orderRes.code === -4061) {
    hedgeModeUsed = true;
    orderRes = await binanceFetch<{
      orderId?: number;
      status?: string;
      avgPrice?: string;
      executedQty?: string;
    }>({
      market: 'FUTURES',
      path: '/fapi/v1/order',
      method: 'POST',
      params: {
        ...futParams,
        positionSide: hedgePositionSide,
        newClientOrderId: `${clientOrderId}_H`,
      },
      signed: true,
    });
  }

  if (!orderRes.ok) {
    const entry = pushAudit({
      action: 'EXECUTE_ERROR',
      status: 'ERROR',
      env: cfg.env,
      automated: isAutomated,
      market: 'FUTURES',
      symbol: order.symbol,
      side: order.side,
      orderType: order.orderType,
      notionalUsdt: order.notionalUsdt,
      quantity: qty,
      leverage: order.leverage,
      clientOrderId,
      sourceLabel: order.sourceLabel,
      summary: `Futures order rejected: ${orderRes.error}`,
      exchangeChecks: approval.exchangeChecks,
      riskChecks: approval.riskChecks,
    });
    return { ok: false, error: orderRes.error, entry };
  }

  const protectiveOrders: NonNullable<AuditLogEntry['protectiveOrders']> = [];
  const closeSide: OrderSide = order.side === 'BUY' ? 'SELL' : 'BUY';
  const rawExecQty = Number(orderRes.data.executedQty ?? 0);
  const execQty = rawExecQty > 0 ? String(orderRes.data.executedQty) : qty;
  const avgPrice = Number(orderRes.data.avgPrice) > 0 ? Number(orderRes.data.avgPrice) : order.limitPrice ?? approval.livePrice;

  // Always guarantee valid SL and TP on every Futures entry (Auto, Approved, or Manual)
  const isLongEntry = order.side === 'BUY';
  const resolvedSl =
    order.stopLoss &&
    Number.isFinite(order.stopLoss) &&
    order.stopLoss > 0 &&
    (isLongEntry ? order.stopLoss < avgPrice * 0.9985 : order.stopLoss > avgPrice * 1.0015)
      ? order.stopLoss
      : isLongEntry
        ? avgPrice * 0.98
        : avgPrice * 1.02;

  const resolvedTp =
    order.takeProfit &&
    Number.isFinite(order.takeProfit) &&
    order.takeProfit > 0 &&
    (isLongEntry ? order.takeProfit > avgPrice * 1.0015 : order.takeProfit < avgPrice * 0.9985)
      ? order.takeProfit
      : isLongEntry
        ? avgPrice * 1.04
        : avgPrice * 0.96;

  // If unfilled LIMIT entry order, attempt brackets if possible or register pending protection so Auto-Heal attaches immediately on fill
  const isUnfilledLimit = order.orderType === 'LIMIT' && rawExecQty <= 0 && orderRes.data.status !== 'FILLED';

  const slBracket = await placeFuturesConditionalBracket({
    symbol: order.symbol,
    closeSide,
    kind: 'SL',
    triggerPrice: resolvedSl,
    tickSize: approval.tickSize,
    quantityStr: execQty,
    hedgeModeUsed,
    hedgePositionSide,
    markPriceHint: avgPrice,
  });

  const tpBracket = await placeFuturesConditionalBracket({
    symbol: order.symbol,
    closeSide,
    kind: 'TP',
    triggerPrice: resolvedTp,
    tickSize: approval.tickSize,
    quantityStr: execQty,
    hedgeModeUsed,
    hedgePositionSide,
    markPriceHint: avgPrice,
  });

  if (isUnfilledLimit && (slBracket.status.startsWith('ERR:') || tpBracket.status.startsWith('ERR:'))) {
    const limitKey = `FUTURES:${order.symbol}:${orderRes.data.orderId ?? clientOrderId}`;
    pendingLimitProtections.set(limitKey, {
      key: limitKey,
      market: 'FUTURES',
      symbol: order.symbol,
      orderId: orderRes.data.orderId ? String(orderRes.data.orderId) : undefined,
      side: order.side,
      stopLoss: resolvedSl,
      takeProfit: resolvedTp,
      tickSize: approval.tickSize,
      stepSize: approval.stepSize,
      hedgeModeUsed,
      hedgePositionSide,
      createdAt: Date.now(),
      attempts: 0,
    });
    protectiveOrders.push(
      slBracket.status.startsWith('ERR:')
        ? { type: 'SL', price: Number(formatStepValue(resolvedSl, approval.tickSize)), status: 'ARMED_ON_FILL' }
        : slBracket,
      tpBracket.status.startsWith('ERR:')
        ? { type: 'TP', price: Number(formatStepValue(resolvedTp, approval.tickSize)), status: 'ARMED_ON_FILL' }
        : tpBracket
    );
  } else {
    protectiveOrders.push(slBracket, tpBracket);
  }

  const now = Date.now();
  lastExecutionAt = now;
  executionTimestamps.push(now);
  addDailyNotional(order.notionalUsdt, now);

  const futBracketSummary = protectiveOrders.map((p) => `${p.type} $${p.price} [${p.status}]`).join(' · ');

  const entry = pushAudit({
    action: isAutomated ? 'EXECUTE_AUTO' : 'EXECUTE_LIVE',
    status: 'OK',
    env: cfg.env,
    automated: isAutomated,
    market: 'FUTURES',
    symbol: order.symbol,
    side: order.side,
    orderType: order.orderType,
    notionalUsdt: order.notionalUsdt,
    quantity: execQty,
    avgPrice,
    leverage: order.leverage,
    binanceOrderId: orderRes.data.orderId ? String(orderRes.data.orderId) : undefined,
    clientOrderId,
    protectiveOrders: protectiveOrders.length > 0 ? protectiveOrders : undefined,
    sourceLabel: order.sourceLabel,
    summary: `${isAutomated ? 'AUTO ' : ''}FUTURES ${order.side} ${execQty} ${order.symbol} ${order.leverage}x @ $${avgPrice.toFixed(4)} (${orderRes.data.status ?? 'NEW'}) · ${futBracketSummary}`,
    exchangeChecks: approval.exchangeChecks,
    riskChecks: approval.riskChecks,
  });

  return {
    ok: true,
    entry,
    rawOrderId: orderRes.data.orderId ? String(orderRes.data.orderId) : undefined,
    executedQty: execQty,
    avgPrice,
    testOnly: false,
  };
}

/**
 * Places real Binance Spot OCO (TP + SL) with live free-balance fallback and
 * standalone STOP_LOSS_LIMIT fallback so Spot purchases never remain naked.
 */
async function placeSpotProtectiveOco(input: {
  symbol: string;
  qtyNum: number;
  avgPrice: number;
  stopLoss: number;
  takeProfit: number;
  tickSize: string;
  stepSize: string;
}): Promise<{
  ok: boolean;
  protectiveOrders: Array<{ type: 'SL' | 'TP'; orderId?: string; price: number; status: string }>;
}> {
  const protectiveOrders: Array<{ type: 'SL' | 'TP'; orderId?: string; price: number; status: string }> = [];
  const tpPriceStr = formatStepValue(input.takeProfit, input.tickSize);
  const slStopStr = formatStepValue(input.stopLoss, input.tickSize);
  const slLimitStr = formatStepValue(input.stopLoss * 0.995, input.tickSize);
  const baseAsset = input.symbol.replace(/(USDT|FDUSD|USDC|BUSD|TUSD)$/i, '');

  let sellQtyNum = input.qtyNum > 0 ? input.qtyNum * 0.9988 : 0;
  let ocoQtyStr = sellQtyNum > 0 ? formatStepValue(sellQtyNum, input.stepSize) : '0';

  if (Number(ocoQtyStr) <= 0) {
    const acct = await binanceFetch<{ balances?: Array<{ asset: string; free: string }> }>({
      market: 'SPOT',
      path: '/api/v3/account',
      signed: true,
    });
    if (acct.ok) {
      const bal = acct.data.balances?.find((b) => b.asset.toUpperCase() === baseAsset.toUpperCase());
      const freeAmt = Number(bal?.free ?? 0);
      if (freeAmt > 0) {
        sellQtyNum = freeAmt * 0.999;
        ocoQtyStr = formatStepValue(sellQtyNum, input.stepSize);
      }
    }
  }

  if (!(Number(ocoQtyStr) > 0) || !(Number(tpPriceStr) > input.avgPrice * 0.999) || !(Number(slStopStr) > 0)) {
    return {
      ok: false,
      protectiveOrders: [
        { type: 'TP', price: Number(tpPriceStr) || input.takeProfit, status: 'ERR: INSUFFICIENT_QTY' },
        { type: 'SL', price: Number(slStopStr) || input.stopLoss, status: 'ERR: INSUFFICIENT_QTY' },
      ],
    };
  }

  const tryOco = async (qtyArg: string) =>
    binanceFetch<{
      orderListId?: number;
      orderReports?: Array<{ orderId?: number; type?: string; status?: string }>;
    }>({
      market: 'SPOT',
      path: '/api/v3/orderList/oco',
      method: 'POST',
      params: {
        symbol: input.symbol,
        side: 'SELL',
        quantity: qtyArg,
        aboveType: 'LIMIT_MAKER',
        abovePrice: tpPriceStr,
        belowType: 'STOP_LOSS_LIMIT',
        belowStopPrice: slStopStr,
        belowPrice: slLimitStr,
        belowTimeInForce: 'GTC',
      },
      signed: true,
    });

  let ocoRes = await tryOco(ocoQtyStr);
  // If balance was slightly lower due to Spot fees in base currency (-2010), sync free wallet balance and retry once
  if (!ocoRes.ok && (ocoRes.code === -2010 || /insufficient balance/i.test(ocoRes.error))) {
    const acct = await binanceFetch<{ balances?: Array<{ asset: string; free: string }> }>({
      market: 'SPOT',
      path: '/api/v3/account',
      signed: true,
    });
    if (acct.ok) {
      const bal = acct.data.balances?.find((b) => b.asset.toUpperCase() === baseAsset.toUpperCase());
      const freeAmt = Number(bal?.free ?? 0);
      const retryQtyStr = freeAmt > 0 ? formatStepValue(freeAmt * 0.9985, input.stepSize) : '0';
      if (Number(retryQtyStr) > 0 && retryQtyStr !== ocoQtyStr) {
        ocoQtyStr = retryQtyStr;
        ocoRes = await tryOco(ocoQtyStr);
      }
    }
  }

  if (ocoRes.ok) {
    const tpRep = ocoRes.data.orderReports?.find((r) => r.type === 'LIMIT_MAKER');
    const slRep = ocoRes.data.orderReports?.find((r) => r.type?.includes('STOP'));
    protectiveOrders.push(
      {
        type: 'TP',
        orderId: tpRep?.orderId ? String(tpRep.orderId) : ocoRes.data.orderListId ? `OCO-${ocoRes.data.orderListId}` : undefined,
        price: Number(tpPriceStr),
        status: tpRep?.status ?? 'NEW (OCO)',
      },
      {
        type: 'SL',
        orderId: slRep?.orderId ? String(slRep.orderId) : ocoRes.data.orderListId ? `OCO-${ocoRes.data.orderListId}` : undefined,
        price: Number(slStopStr),
        status: slRep?.status ?? 'NEW (OCO)',
      }
    );
    spotTrackedProtections.set(input.symbol, {
      symbol: input.symbol,
      baseAsset,
      entryPrice: input.avgPrice,
      qty: Number(ocoQtyStr),
      stopLoss: Number(slStopStr),
      takeProfit: Number(tpPriceStr),
      tickSize: input.tickSize,
      stepSize: input.stepSize,
      openedAt: Date.now(),
      lastHealAt: Date.now(),
    });
    return { ok: true, protectiveOrders };
  }

  // Fallback 2: legacy /api/v3/order/oco
  const legacyOco = await binanceFetch<{
    orderListId?: number;
    orderReports?: Array<{ orderId?: number; type?: string; status?: string }>;
  }>({
    market: 'SPOT',
    path: '/api/v3/order/oco',
    method: 'POST',
    params: {
      symbol: input.symbol,
      side: 'SELL',
      quantity: ocoQtyStr,
      price: tpPriceStr,
      stopPrice: slStopStr,
      stopLimitPrice: slLimitStr,
      stopLimitTimeInForce: 'GTC',
    },
    signed: true,
  });
  if (legacyOco.ok) {
    protectiveOrders.push(
      { type: 'TP', orderId: legacyOco.data.orderListId ? `OCO-${legacyOco.data.orderListId}` : undefined, price: Number(tpPriceStr), status: 'NEW (OCO)' },
      { type: 'SL', orderId: legacyOco.data.orderListId ? `OCO-${legacyOco.data.orderListId}` : undefined, price: Number(slStopStr), status: 'NEW (OCO)' }
    );
    spotTrackedProtections.set(input.symbol, {
      symbol: input.symbol,
      baseAsset,
      entryPrice: input.avgPrice,
      qty: Number(ocoQtyStr),
      stopLoss: Number(slStopStr),
      takeProfit: Number(tpPriceStr),
      tickSize: input.tickSize,
      stepSize: input.stepSize,
      openedAt: Date.now(),
      lastHealAt: Date.now(),
    });
    return { ok: true, protectiveOrders };
  }

  // Fallback 3: standalone STOP_LOSS_LIMIT so Spot asset is NEVER left without a Stop-Loss
  const standaloneSl = await binanceFetch<{ orderId?: number; status?: string }>({
    market: 'SPOT',
    path: '/api/v3/order',
    method: 'POST',
    params: {
      symbol: input.symbol,
      side: 'SELL',
      type: 'STOP_LOSS_LIMIT',
      quantity: ocoQtyStr,
      stopPrice: slStopStr,
      price: slLimitStr,
      timeInForce: 'GTC',
    },
    signed: true,
  });

  if (standaloneSl.ok) {
    protectiveOrders.push(
      { type: 'SL', orderId: standaloneSl.data.orderId ? String(standaloneSl.data.orderId) : undefined, price: Number(slStopStr), status: standaloneSl.data.status ?? 'NEW (SL_ONLY)' },
      { type: 'TP', price: Number(tpPriceStr), status: `OCO_WARN: ${ocoRes.error.slice(0, 50)}` }
    );
    spotTrackedProtections.set(input.symbol, {
      symbol: input.symbol,
      baseAsset,
      entryPrice: input.avgPrice,
      qty: Number(ocoQtyStr),
      stopLoss: Number(slStopStr),
      takeProfit: Number(tpPriceStr),
      tickSize: input.tickSize,
      stepSize: input.stepSize,
      openedAt: Date.now(),
      lastHealAt: Date.now(),
    });
    return { ok: true, protectiveOrders };
  }

  protectiveOrders.push(
    { type: 'TP', price: Number(tpPriceStr), status: `OCO_ERR: ${ocoRes.error.slice(0, 65)}` },
    { type: 'SL', price: Number(slStopStr), status: `SL_ERR: ${standaloneSl.error.slice(0, 65)}` }
  );
  spotTrackedProtections.set(input.symbol, {
    symbol: input.symbol,
    baseAsset,
    entryPrice: input.avgPrice,
    qty: Number(ocoQtyStr),
    stopLoss: Number(slStopStr),
    takeProfit: Number(tpPriceStr),
    tickSize: input.tickSize,
    stepSize: input.stepSize,
    openedAt: Date.now(),
    lastHealAt: 0,
  });
  return { ok: false, protectiveOrders };
}

/**
 * Reconciles pending LIMIT entry fills (Spot & Futures) so SL/TP brackets attach automatically
 * the moment an entry LIMIT fills, and returns tracked Spot protections for health sweeps.
 */
export async function reconcilePendingLimitProtections(snap: BinanceAccountSnapshot): Promise<{
  attachedCount: number;
  spotTrackedSymbols: SpotTrackedProtection[];
  events: Array<{ symbol: string; market: BinanceMarket; detail: string }>;
}> {
  const events: Array<{ symbol: string; market: BinanceMarket; detail: string }> = [];
  let attachedCount = 0;
  const now = Date.now();

  for (const [key, rec] of pendingLimitProtections.entries()) {
    // Prune stale pending records older than 24h
    if (now - rec.createdAt > 24 * 60 * 60_000) {
      pendingLimitProtections.delete(key);
      continue;
    }

    const stillOpen = snap.openOrders.some(
      (o) =>
        o.market === rec.market &&
        o.symbol === rec.symbol &&
        (!rec.orderId || o.orderId === rec.orderId)
    );
    if (stillOpen) continue;

    if (rec.market === 'SPOT') {
      const baseAsset = rec.symbol.replace(/(USDT|FDUSD|USDC|BUSD|TUSD)$/i, '');
      const bal = snap.spotBalances.find((b) => b.asset.toUpperCase() === baseAsset.toUpperCase());
      const freeAmt = bal?.free ?? 0;
      const liveP = bal?.usdtPrice && bal.usdtPrice > 0 ? bal.usdtPrice : (rec.stopLoss + rec.takeProfit) / 2;
      if (freeAmt * liveP >= 5.5) {
        const spotRes = await placeSpotProtectiveOco({
          symbol: rec.symbol,
          qtyNum: freeAmt,
          avgPrice: liveP,
          stopLoss: rec.stopLoss,
          takeProfit: rec.takeProfit,
          tickSize: rec.tickSize,
          stepSize: rec.stepSize,
        });
        pendingLimitProtections.delete(key);
        if (spotRes.ok) {
          attachedCount += 1;
          events.push({
            symbol: rec.symbol,
            market: 'SPOT',
            detail: spotRes.protectiveOrders.map((p) => `${p.type} $${p.price} [${p.status}]`).join(' · '),
          });
        }
      } else {
        // Order was likely cancelled rather than filled
        pendingLimitProtections.delete(key);
      }
    } else {
      const pos = snap.futuresPositions.find((p) => p.symbol === rec.symbol && p.side === rec.hedgePositionSide);
      if (!pos) {
        // Cancelled before fill
        pendingLimitProtections.delete(key);
        continue;
      }
      if (!pos.stopLoss || !pos.takeProfit) {
        const heal = await updateFuturesPositionTpSl({
          symbol: pos.symbol,
          stopLoss: !pos.stopLoss ? rec.stopLoss : undefined,
          takeProfit: !pos.takeProfit ? rec.takeProfit : undefined,
          automated: true,
        });
        pendingLimitProtections.delete(key);
        if (heal.ok) {
          attachedCount += 1;
          events.push({
            symbol: pos.symbol,
            market: 'FUTURES',
            detail: heal.protectiveOrders.map((p) => `${p.type} $${p.price} [${p.status}]`).join(' · '),
          });
        }
      } else {
        pendingLimitProtections.delete(key);
      }
    }
  }

  // Also ensure tracked Spot holdings still have active SELL protective order on Binance
  for (const [sym, tracked] of spotTrackedProtections.entries()) {
    const bal = snap.spotBalances.find((b) => b.asset.toUpperCase() === tracked.baseAsset.toUpperCase());
    const totalAmt = bal?.total ?? 0;
    const price = bal?.usdtPrice ?? tracked.entryPrice;
    if (totalAmt * price < 4.5) {
      spotTrackedProtections.delete(sym);
      continue;
    }
    const hasOpenSell = snap.openOrders.some(
      (o) => o.market === 'SPOT' && o.symbol === sym && o.side.toUpperCase() === 'SELL'
    );
    if (!hasOpenSell && bal && bal.free * price >= 5.5 && now - tracked.lastHealAt > 60_000) {
      tracked.lastHealAt = now;
      const healRes = await placeSpotProtectiveOco({
        symbol: sym,
        qtyNum: bal.free,
        avgPrice: price,
        stopLoss: Math.min(tracked.stopLoss, price * 0.995),
        takeProfit: Math.max(tracked.takeProfit, price * 1.005),
        tickSize: tracked.tickSize,
        stepSize: tracked.stepSize,
      });
      if (healRes.ok) {
        attachedCount += 1;
        events.push({
          symbol: sym,
          market: 'SPOT',
          detail: `Re-attached Spot OCO: ${healRes.protectiveOrders.map((p) => `${p.type} $${p.price} [${p.status}]`).join(' · ')}`,
        });
      }
    }
  }

  return {
    attachedCount,
    spotTrackedSymbols: Array.from(spotTrackedProtections.values()),
    events,
  };
}

/**
 * Places a real conditional Stop-Loss or Take-Profit order on Binance Futures.
 * Exhaustive multi-layer fallback chain:
 *  1) Classic `/fapi/v1/order` (`STOP_MARKET` / `TAKE_PROFIT_MARKET` + `closePosition: true`)
 *  2) Upgraded `/fapi/v1/algoOrder` (`algoType=CONDITIONAL` + `closePosition: true`, auto-handling `-4061` Hedge Mode)
 *  3) `/fapi/v1/algoOrder` with explicit `quantity` + `reduceOnly`
 *  4) Classic `/fapi/v1/order` with explicit `quantity` + `reduceOnly`
 *  5) `-2021` immediate-trigger recovery (`CONTRACT_PRICE` + 0.35% safe nudge past live price)
 *  6) Universal `LIMIT reduceOnly` fallback for TP and `STOP` stop-limit fallback for SL.
 */
async function placeFuturesConditionalBracket(input: {
  symbol: string;
  closeSide: OrderSide;
  kind: 'SL' | 'TP';
  triggerPrice: number;
  tickSize: string;
  quantityStr?: string;
  hedgeModeUsed: boolean;
  hedgePositionSide: 'LONG' | 'SHORT';
  markPriceHint?: number;
}): Promise<{ type: 'SL' | 'TP'; orderId?: string; price: number; status: string }> {
  const orderType = input.kind === 'SL' ? 'STOP_MARKET' : 'TAKE_PROFIT_MARKET';
  let activePrice = input.triggerPrice;
  let triggerPriceStr = formatStepValue(activePrice, input.tickSize);
  let useHedge = input.hedgeModeUsed;

  const tryClassicClosePos = async (trigStr: string, hedge: boolean, workingType: 'MARK_PRICE' | 'CONTRACT_PRICE') =>
    binanceFetch<{ orderId?: number; status?: string }>({
      market: 'FUTURES',
      path: '/fapi/v1/order',
      method: 'POST',
      params: {
        symbol: input.symbol,
        side: input.closeSide,
        type: orderType,
        stopPrice: trigStr,
        closePosition: 'true',
        workingType,
        ...(hedge ? { positionSide: input.hedgePositionSide } : {}),
      },
      signed: true,
    });

  const tryAlgoClosePos = async (trigStr: string, hedge: boolean, workingType: 'MARK_PRICE' | 'CONTRACT_PRICE') =>
    binanceFetch<{ algoId?: number; algoStatus?: string }>({
      market: 'FUTURES',
      path: '/fapi/v1/algoOrder',
      method: 'POST',
      params: {
        algoType: 'CONDITIONAL',
        symbol: input.symbol,
        side: input.closeSide,
        type: orderType,
        triggerPrice: trigStr,
        closePosition: 'true',
        workingType,
        ...(hedge ? { positionSide: input.hedgePositionSide } : {}),
      },
      signed: true,
    });

  const tryAlgoQty = async (trigStr: string, hedge: boolean, workingType: 'MARK_PRICE' | 'CONTRACT_PRICE') =>
    binanceFetch<{ algoId?: number; algoStatus?: string }>({
      market: 'FUTURES',
      path: '/fapi/v1/algoOrder',
      method: 'POST',
      params: {
        algoType: 'CONDITIONAL',
        symbol: input.symbol,
        side: input.closeSide,
        type: orderType,
        triggerPrice: trigStr,
        quantity: input.quantityStr,
        workingType,
        ...(hedge ? { positionSide: input.hedgePositionSide } : { reduceOnly: 'true' }),
      },
      signed: true,
    });

  // 1. Classic /fapi/v1/order
  let lastError = 'Unknown error';
  const classicRes = await tryClassicClosePos(triggerPriceStr, useHedge, 'MARK_PRICE');
  if (classicRes.ok) {
    return {
      type: input.kind,
      orderId: classicRes.data.orderId ? String(classicRes.data.orderId) : undefined,
      price: Number(triggerPriceStr),
      status: classicRes.data.status ?? 'PLACED',
    };
  }
  lastError = classicRes.error;
  if (classicRes.code === -4061) {
    useHedge = !useHedge;
  }

  // 2. Upgraded /fapi/v1/algoOrder (closePosition)
  let algoRes = await tryAlgoClosePos(triggerPriceStr, useHedge, 'MARK_PRICE');
  if (!algoRes.ok && algoRes.code === -4061) {
    useHedge = !useHedge;
    algoRes = await tryAlgoClosePos(triggerPriceStr, useHedge, 'MARK_PRICE');
  }
  if (algoRes.ok) {
    return {
      type: input.kind,
      orderId: algoRes.data.algoId ? String(algoRes.data.algoId) : undefined,
      price: Number(triggerPriceStr),
      status: algoRes.data.algoStatus ?? 'PLACED (ALGO)',
    };
  }
  lastError = algoRes.error;

  // 3. Algo Order with explicit quantity + reduceOnly (or positionSide)
  if (input.quantityStr && Number(input.quantityStr) > 0) {
    const algoQtyRes = await tryAlgoQty(triggerPriceStr, useHedge, 'MARK_PRICE');
    if (algoQtyRes.ok) {
      return {
        type: input.kind,
        orderId: algoQtyRes.data.algoId ? String(algoQtyRes.data.algoId) : undefined,
        price: Number(triggerPriceStr),
        status: algoQtyRes.data.algoStatus ?? 'PLACED (ALGO_QTY)',
      };
    }
    lastError = algoQtyRes.error;

    // 4. Classic with explicit quantity + reduceOnly
    if (classicRes.code !== -4120 && !/algo order|not supported for this endpoint/i.test(classicRes.error)) {
      const roRes = await binanceFetch<{ orderId?: number; status?: string }>({
        market: 'FUTURES',
        path: '/fapi/v1/order',
        method: 'POST',
        params: {
          symbol: input.symbol,
          side: input.closeSide,
          type: orderType,
          stopPrice: triggerPriceStr,
          quantity: input.quantityStr,
          workingType: 'MARK_PRICE',
          ...(useHedge ? { positionSide: input.hedgePositionSide } : { reduceOnly: 'true' }),
        },
        signed: true,
      });
      if (roRes.ok) {
        return {
          type: input.kind,
          orderId: roRes.data.orderId ? String(roRes.data.orderId) : undefined,
          price: Number(triggerPriceStr),
          status: roRes.data.status ?? 'PLACED',
        };
      }
    }
  }

  // 5. Recover from -2021 ("Order would immediately trigger") using CONTRACT_PRICE & safe live price offset
  if (algoRes.code === -2021 || classicRes.code === -2021 || /immediately trigger/i.test(lastError)) {
    const contractTry = await tryAlgoClosePos(triggerPriceStr, useHedge, 'CONTRACT_PRICE');
    if (contractTry.ok) {
      return {
        type: input.kind,
        orderId: contractTry.data.algoId ? String(contractTry.data.algoId) : undefined,
        price: Number(triggerPriceStr),
        status: contractTry.data.algoStatus ?? 'PLACED (CONTRACT)',
      };
    }
    const liveRes = await fetchLivePrice('FUTURES', input.symbol);
    const refLive = liveRes.ok ? liveRes.price : input.markPriceHint ?? activePrice;
    const isLongPos = input.hedgePositionSide === 'LONG';
    if (input.kind === 'SL') {
      activePrice = isLongPos ? Math.min(activePrice, refLive * 0.995) : Math.max(activePrice, refLive * 1.005);
    } else {
      activePrice = isLongPos ? Math.max(activePrice, refLive * 1.005) : Math.min(activePrice, refLive * 0.995);
    }
    triggerPriceStr = formatStepValue(activePrice, input.tickSize);
    const nudgedAlgo = await tryAlgoClosePos(triggerPriceStr, useHedge, 'CONTRACT_PRICE');
    if (nudgedAlgo.ok) {
      return {
        type: input.kind,
        orderId: nudgedAlgo.data.algoId ? String(nudgedAlgo.data.algoId) : undefined,
        price: Number(triggerPriceStr),
        status: nudgedAlgo.data.algoStatus ?? 'PLACED (SAFE)',
      };
    }
    lastError = nudgedAlgo.error;
  }

  // 6. Universal fallback: standard reduceOnly LIMIT order for TP, or STOP stop-limit on algoOrder for SL
  if (input.quantityStr && Number(input.quantityStr) > 0) {
    if (input.kind === 'TP') {
      const limitTpRes = await binanceFetch<{ orderId?: number; status?: string }>({
        market: 'FUTURES',
        path: '/fapi/v1/order',
        method: 'POST',
        params: {
          symbol: input.symbol,
          side: input.closeSide,
          type: 'LIMIT',
          price: triggerPriceStr,
          quantity: input.quantityStr,
          timeInForce: 'GTC',
          ...(useHedge ? { positionSide: input.hedgePositionSide } : { reduceOnly: 'true' }),
        },
        signed: true,
      });
      if (limitTpRes.ok) {
        return {
          type: 'TP',
          orderId: limitTpRes.data.orderId ? String(limitTpRes.data.orderId) : undefined,
          price: Number(triggerPriceStr),
          status: limitTpRes.data.status ?? 'PLACED (LIMIT_TP)',
        };
      }
    } else {
      const slipMult = input.closeSide === 'SELL' ? 0.996 : 1.004;
      const slLimitStr = formatStepValue(Number(triggerPriceStr) * slipMult, input.tickSize);
      const stopLimitAlgo = await binanceFetch<{ algoId?: number; algoStatus?: string }>({
        market: 'FUTURES',
        path: '/fapi/v1/algoOrder',
        method: 'POST',
        params: {
          algoType: 'CONDITIONAL',
          symbol: input.symbol,
          side: input.closeSide,
          type: 'STOP',
          triggerPrice: triggerPriceStr,
          price: slLimitStr,
          quantity: input.quantityStr,
          timeInForce: 'GTC',
          workingType: 'MARK_PRICE',
          ...(useHedge ? { positionSide: input.hedgePositionSide } : { reduceOnly: 'true' }),
        },
        signed: true,
      });
      if (stopLimitAlgo.ok) {
        return {
          type: 'SL',
          orderId: stopLimitAlgo.data.algoId ? String(stopLimitAlgo.data.algoId) : undefined,
          price: Number(triggerPriceStr),
          status: stopLimitAlgo.data.algoStatus ?? 'PLACED (STOP_LIMIT)',
        };
      }
    }
  }

  return {
    type: input.kind,
    price: Number(triggerPriceStr),
    status: `ERR: ${lastError}`,
  };
}

/**
 * Replaces or attaches live Take-Profit & Stop-Loss conditional orders on an open Binance Futures position.
 */
export async function updateFuturesPositionTpSl(input: {
  symbol: string;
  takeProfit?: number;
  stopLoss?: number;
  automated?: boolean;
}): Promise<
  | {
      ok: true;
      protectiveOrders: Array<{ type: 'SL' | 'TP'; orderId?: string; price: number; status: string }>;
      entry: AuditLogEntry;
    }
  | { ok: false; error: string }
> {
  const cleanSym = input.symbol.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(cleanSym)) {
    return { ok: false, error: 'Invalid Futures symbol.' };
  }
  const tp = typeof input.takeProfit === 'number' && Number.isFinite(input.takeProfit) && input.takeProfit > 0 ? input.takeProfit : undefined;
  const sl = typeof input.stopLoss === 'number' && Number.isFinite(input.stopLoss) && input.stopLoss > 0 ? input.stopLoss : undefined;
  if (!tp && !sl) {
    return { ok: false, error: 'Provide at least a valid Take-Profit or Stop-Loss price.' };
  }

  const [snap, filterRes] = await Promise.all([
    fetchBinanceAccountSnapshot(),
    fetchSymbolFilters('FUTURES', cleanSym),
  ]);

  const pos = snap.futuresPositions.find((p) => p.symbol === cleanSym);
  if (!pos) {
    return { ok: false, error: `No open Binance Futures position found for ${cleanSym}.` };
  }
  const refPrice = pos.markPrice > 0 ? pos.markPrice : pos.entryPrice;
  if (pos.side === 'LONG') {
    if (sl && sl >= refPrice) return { ok: false, error: `LONG Stop-Loss (${sl}) must be below mark price (${refPrice}).` };
    if (tp && tp <= refPrice) return { ok: false, error: `LONG Take-Profit (${tp}) must be above mark price (${refPrice}).` };
  } else {
    if (sl && sl <= refPrice) return { ok: false, error: `SHORT Stop-Loss (${sl}) must be above mark price (${refPrice}).` };
    if (tp && tp >= refPrice) return { ok: false, error: `SHORT Take-Profit (${tp}) must be below mark price (${refPrice}).` };
  }

  const tickSize = filterRes.ok ? filterRes.filters.tickSize : '0.01';
  const stepSize = filterRes.ok ? filterRes.filters.stepSize : '0.001';
  const closeSide: OrderSide = pos.side === 'LONG' ? 'SELL' : 'BUY';

  // Cancel superseded protective triggers for this symbol before placing replacements
  const oldTriggers = snap.openOrders.filter((o) => {
    if (o.market !== 'FUTURES' || o.symbol !== cleanSym || o.side.toUpperCase() !== closeSide) return false;
    const t = o.type.toUpperCase();
    const isSlOrd = t.includes('STOP') && !t.includes('TAKE_PROFIT');
    const isTpOrd = t.includes('TAKE_PROFIT') || (t === 'LIMIT' && (o.reduceOnly || o.closePosition));
    return Boolean((sl && isSlOrd) || (tp && isTpOrd));
  });
  for (const old of oldTriggers) {
    await cancelBinanceOrder('FUTURES', cleanSym, old.orderId);
  }

  const results: Array<{ type: 'SL' | 'TP'; orderId?: string; price: number; status: string }> = [];
  const qtyStr = formatStepValue(pos.positionAmt, stepSize);
  const hedgeHint = snap.openOrders.some(
    (o) => o.market === 'FUTURES' && o.symbol === cleanSym && (o.positionSide === 'LONG' || o.positionSide === 'SHORT')
  );

  if (sl) {
    const r = await placeFuturesConditionalBracket({
      symbol: cleanSym,
      closeSide,
      kind: 'SL',
      triggerPrice: sl,
      tickSize,
      quantityStr: qtyStr,
      hedgeModeUsed: hedgeHint,
      hedgePositionSide: pos.side,
      markPriceHint: refPrice,
    });
    results.push(r);
  }

  if (tp) {
    const r = await placeFuturesConditionalBracket({
      symbol: cleanSym,
      closeSide,
      kind: 'TP',
      triggerPrice: tp,
      tickSize,
      quantityStr: qtyStr,
      hedgeModeUsed: hedgeHint,
      hedgePositionSide: pos.side,
      markPriceHint: refPrice,
    });
    results.push(r);
  }

  // A successful POST response only means Binance accepted the request.
  // Re-read the account and require the protection to be visible on the open
  // position before reporting it as protected. This prevents false-positive
  // Telegram/UI messages when an algo order is rejected, orphaned, or absent.
  if (results.some((r) => !r.status.startsWith('ERR:'))) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const verifySnap = await fetchBinanceAccountSnapshot();
    const verifyPos = verifySnap.futuresPositions.find((p) => p.symbol === cleanSym && p.side === pos.side);
    const verifyOrders = verifySnap.openOrders.filter(
      (o) =>
        o.market === 'FUTURES' &&
        o.symbol === cleanSym &&
        o.side.toUpperCase() === closeSide &&
        (!o.positionSide || o.positionSide === 'BOTH' || o.positionSide.toUpperCase() === pos.side) &&
        ['NEW', 'ACCEPTED', 'PENDING_NEW', 'PARTIALLY_FILLED'].includes(String(o.status).toUpperCase())
    );

    for (const result of results) {
      if (result.status.startsWith('ERR:')) continue;
      const isSl = result.type === 'SL';
      const positionPrice = isSl ? verifyPos?.stopLoss : verifyPos?.takeProfit;
      const matchingOrder = verifyOrders.find((o) => {
        if (result.orderId && o.orderId === result.orderId) return true;
        const orderType = String(o.type).toUpperCase();
        const correctKind = isSl
          ? orderType.includes('STOP') && !orderType.includes('TAKE_PROFIT')
          : orderType.includes('TAKE_PROFIT') || orderType === 'LIMIT';
        const observedPrice = Number(o.stopPrice || o.price || 0);
        const tolerance = Math.max(Number(tickSize) || 0.01, result.price * 0.000001);
        return correctKind && observedPrice > 0 && Math.abs(observedPrice - result.price) <= tolerance;
      });
      const tolerance = Math.max(Number(tickSize) || 0.01, result.price * 0.000001);
      // A linked position field is useful only when it matches the requested
      // trigger price. A stale, older SL/TP must not verify a newly requested leg.
      const positionShowsProtection =
        typeof positionPrice === 'number' &&
        positionPrice > 0 &&
        Math.abs(positionPrice - result.price) <= tolerance;
      if (!verifyPos || (!matchingOrder && !positionShowsProtection)) {
        result.status = `ERR:UNVERIFIED - Binance did not confirm active ${result.type} protection`;
      } else {
        result.status = `VERIFIED - ${matchingOrder?.status ?? 'linked to open position'}`;
        if (!result.orderId && matchingOrder?.orderId) result.orderId = matchingOrder.orderId;
      }
    }
  }

  const allErr = results.every((r) => r.status.startsWith('ERR:'));
  const anyUnverified = results.some((r) => r.status.startsWith('ERR:UNVERIFIED'));
  const cfg = getEnvConfig();
  const entry = pushAudit({
    action: 'POLICY_UPDATE',
    status: allErr || anyUnverified ? 'ERROR' : 'OK',
    env: cfg.env,
    automated: Boolean(input.automated),
    market: 'FUTURES',
    symbol: cleanSym,
    protectiveOrders: results,
    summary: `${input.automated ? 'Auto-attached' : 'Updated'} Binance TP/SL on ${cleanSym} ${pos.side}: ${results.map((r) => `${r.type} $${r.price} [${r.status}]`).join(' · ')}`,
  });

  if (allErr || anyUnverified) {
    return { ok: false, error: results.map((r) => `${r.type}: ${r.status}`).join(' | ') };
  }
  return { ok: true, protectiveOrders: results, entry };
}

export async function cancelBinanceOrder(
  market: BinanceMarket,
  symbol: string,
  orderId: string
): Promise<{ ok: true; entry: AuditLogEntry } | { ok: false; error: string }> {
  const cleanSym = symbol.trim().toUpperCase();
  const cleanId = orderId.trim();
  if (!SYMBOL_REGEX.test(cleanSym) || !/^\d{1,24}$/.test(cleanId)) {
    return { ok: false, error: 'Invalid symbol or numeric orderId.' };
  }
  const orderPath = market === 'SPOT' ? '/api/v3/order' : '/fapi/v1/order';
  let res = await binanceFetch({
    market,
    path: orderPath,
    method: 'DELETE',
    params: { symbol: cleanSym, orderId: cleanId },
    signed: true,
  });
  // If Futures classic order cancel says unknown order, try Binance Futures Algo Order cancel
  if (!res.ok && market === 'FUTURES') {
    const algoCancel = await binanceFetch({
      market: 'FUTURES',
      path: '/fapi/v1/algoOrder',
      method: 'DELETE',
      params: { symbol: cleanSym, algoId: cleanId },
      signed: true,
    });
    if (algoCancel.ok) {
      res = algoCancel;
    }
  }
  const cfg = getEnvConfig();
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  const entry = pushAudit({
    action: 'CANCEL_ORDER',
    status: 'OK',
    env: cfg.env,
    automated: false,
    market,
    symbol: cleanSym,
    binanceOrderId: cleanId,
    summary: `Cancelled ${market} order #${cleanId} on ${cleanSym}`,
  });
  return { ok: true, entry };
}

export async function triggerKillSwitch(
  active: boolean,
  cancelAllOpen: boolean
): Promise<{ policy: ServerRiskPolicy; cancelledCount: number; errors: string[] }> {
  riskPolicy.killSwitchActive = active;
  if (active) {
    riskPolicy.autoExecEnabled = false;
    pendingApprovals.clear();
  }
  riskPolicy.updatedAt = Date.now();

  let cancelledCount = 0;
  const errors: string[] = [];
  const cfg = getEnvConfig();

  if (active && cancelAllOpen && cfg.keysConfigured) {
    const snap = await fetchBinanceAccountSnapshot();
    for (const ord of snap.openOrders) {
      const r = await cancelBinanceOrder(ord.market, ord.symbol, ord.orderId);
      if (r.ok) cancelledCount += 1;
      else errors.push(`${ord.symbol} #${ord.orderId}: ${r.error}`);
    }
  }

  pushAudit({
    action: 'KILL_SWITCH',
    status: errors.length > 0 ? 'ERROR' : 'OK',
    env: cfg.env,
    automated: false,
    summary: active
      ? `EMERGENCY KILL SWITCH ENGAGED · Auto-exec halted · Approvals purged${cancelAllOpen ? ` · Cancelled ${cancelledCount} open order(s)` : ''}`
      : 'Kill switch disarmed · Manual/gated approvals enabled (auto-exec stays OFF until re-armed)',
  });

  return { policy: getRiskPolicy(), cancelledCount, errors };
}

export type SecurityEventType =
  | 'MODE_SWITCH_DEMO'
  | 'MODE_SWITCH_LIVE'
  | 'JOURNAL_EXPORT'
  | 'MANUAL_LOCK';

const VALID_SECURITY_EVENTS = new Set<SecurityEventType>([
  'MODE_SWITCH_DEMO',
  'MODE_SWITCH_LIVE',
  'JOURNAL_EXPORT',
  'MANUAL_LOCK',
]);

export function maskClientIp(rawIp: string): string {
  const cleaned = rawIp.replace(/^::ffff:/, '').trim();
  if (!cleaned || cleaned === '127.0.0.1' || cleaned === '::1') return 'localhost';
  if (cleaned.includes('.')) {
    const parts = cleaned.split('.');
    return parts.length === 4 ? `•••.•••.${parts[2]}.${parts[3]}` : '•••';
  }
  if (cleaned.includes(':')) {
    const parts = cleaned.split(':').filter(Boolean);
    return parts.length > 0 ? `•••:${parts[parts.length - 1]}` : '•••';
  }
  return 'client';
}

export function recordAuthAudit(
  action: 'AUTH_SETUP' | 'AUTH_LOGIN_OK' | 'AUTH_LOGIN_FAIL' | 'AUTH_LOGOUT',
  status: 'OK' | 'BLOCKED',
  clientIp: string,
  detail: string
): AuditLogEntry {
  const cfg = getEnvConfig();
  return pushAudit({
    action,
    status,
    env: cfg.env,
    automated: false,
    summary: `${detail} (${maskClientIp(clientIp)})`,
  });
}

export function recordSecurityEvent(
  eventType: unknown,
  clientIp: string
): { ok: true; entry: AuditLogEntry } | { ok: false; error: string } {
  if (typeof eventType !== 'string' || !VALID_SECURITY_EVENTS.has(eventType as SecurityEventType)) {
    return { ok: false, error: 'Unsupported security event type.' };
  }
  const type = eventType as SecurityEventType;
  const cfg = getEnvConfig();
  const masked = maskClientIp(clientIp);

  if (type === 'MODE_SWITCH_DEMO') {
    return {
      ok: true,
      entry: pushAudit({
        action: 'MODE_CHANGE',
        status: 'OK',
        env: cfg.env,
        automated: false,
        summary: `Workspace switched to DEMO simulation mode (${masked})`,
      }),
    };
  }
  if (type === 'MODE_SWITCH_LIVE') {
    return {
      ok: true,
      entry: pushAudit({
        action: 'MODE_CHANGE',
        status: 'OK',
        env: cfg.env,
        automated: false,
        summary: `Workspace armed in LIVE trading mode · target=${cfg.env.toUpperCase()} (${masked})`,
      }),
    };
  }
  if (type === 'JOURNAL_EXPORT') {
    return {
      ok: true,
      entry: pushAudit({
        action: 'SECURITY_EVENT',
        status: 'OK',
        env: cfg.env,
        automated: false,
        summary: `Operator exported trading journal / activity CSV (${masked})`,
      }),
    };
  }
  return {
    ok: true,
    entry: pushAudit({
      action: 'AUTH_LOGOUT',
      status: 'OK',
      env: cfg.env,
      automated: false,
      summary: `Operator manually locked workspace session (${masked})`,
    }),
  };
}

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
  timeSync: ReturnType<typeof getTimeOffsetInfo>;
  quotas: ReturnType<typeof getRuntimeQuotaStats>;
  recentEntries: AuditLogEntry[];
  serverTime: number;
}

export function getSecuritySummary(): SecuritySummaryResponse {
  const now = Date.now();
  for (const [k, s] of activeSessions.entries()) {
    if (s.expiresAt <= now) activeSessions.delete(k);
  }
  let activeRateBucketsCount = 0;
  for (const [k, b] of loginBuckets.entries()) {
    if (b.resetAt <= now) {
      loginBuckets.delete(k);
    } else if (b.count > 0) {
      activeRateBucketsCount += 1;
    }
  }
  const cfg = getEnvConfig();
  return {
    keysConfigured: cfg.keysConfigured,
    keyMask: cfg.keyMask,
    env: cfg.env,
    mainnetRequested: cfg.mainnetRequested,
    mainnetAllowed: cfg.mainnetAllowed,
    authMode: getAuthMode(),
    activeSessionsCount: activeSessions.size,
    activeRateBucketsCount,
    killSwitchActive: riskPolicy.killSwitchActive,
    autoExecEnabled: riskPolicy.autoExecEnabled,
    orderExecutionMode: riskPolicy.orderExecutionMode,
    requireStopLoss: riskPolicy.requireStopLoss,
    requireDualGateApproval: riskPolicy.requireDualGateApproval,
    maxOrderNotionalUsdt: riskPolicy.maxOrderNotionalUsdt,
    maxDailyNotionalUsdt: riskPolicy.maxDailyNotionalUsdt,
    maxLeverage: riskPolicy.maxLeverage,
    allowedSymbolsCount: riskPolicy.allowedSymbols.length,
    timeSync: getTimeOffsetInfo(),
    quotas: getRuntimeQuotaStats(),
    recentEntries: getAuditLog(),
    serverTime: now,
  };
}

// ============================================================
// Phase 2 — Live Futures Telemetry, Funding History & Read-Only Balance Monitor
// ============================================================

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

const FUTURES_METRICS_CACHE_TTL_MS = 12_000;
const FUNDING_HISTORY_CACHE_TTL_MS = 60_000;

const futuresMetricsCache = new Map<
  string,
  { items: LiveFuturesMetricItem[]; env: BinanceEnv; fetchedAt: number }
>();
const fundingHistoryCache = new Map<
  string,
  { entries: LiveFundingHistoryItem[]; env: BinanceEnv; fetchedAt: number }
>();

export async function fetchLiveFuturesMetrics(
  requestedSymbols?: string[]
): Promise<
  | { ok: true; items: LiveFuturesMetricItem[]; env: BinanceEnv; fetchedAt: number; host: string }
  | { ok: false; status: number; error: string }
> {
  const cfg = getEnvConfig();
  const symbols = (
    requestedSymbols && requestedSymbols.length > 0 ? requestedSymbols : DEFAULT_ALLOWED_SYMBOLS
  )
    .map((s) => s.trim().toUpperCase())
    .filter((s) => SYMBOL_REGEX.test(s))
    .slice(0, 32);

  if (symbols.length === 0) {
    return { ok: false, status: 400, error: 'No valid Futures symbols requested.' };
  }

  const cacheKey = `${cfg.env}:${symbols.join(',')}`;
  const cached = futuresMetricsCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < FUTURES_METRICS_CACHE_TTL_MS) {
    return {
      ok: true,
      items: cached.items,
      env: cached.env,
      fetchedAt: cached.fetchedAt,
      host: cfg.effectiveFuturesHost.replace('https://', ''),
    };
  }

  const symSet = new Set(symbols);

  // Batch fetch 24h futures tickers + premiumIndex (mark, index, funding)
  const [tickerRes, premRes] = await Promise.all([
    rawBinanceFetch<
      Array<{
        symbol: string;
        lastPrice: string;
        openPrice: string;
        highPrice: string;
        lowPrice: string;
        priceChangePercent: string;
        volume: string;
        quoteVolume: string;
        weightedAvgPrice: string;
        count: number;
      }>
    >({
      market: 'FUTURES',
      path: '/fapi/v1/ticker/24hr',
      signed: false,
    }),
    rawBinanceFetch<
      Array<{
        symbol: string;
        markPrice: string;
        indexPrice: string;
        estimatedSettlePrice: string;
        lastFundingRate: string;
        interestRate: string;
        nextFundingTime: number;
      }>
    >({
      market: 'FUTURES',
      path: '/fapi/v1/premiumIndex',
      signed: false,
    }),
  ]);

  if (!tickerRes.ok && !premRes.ok) {
    return {
      ok: false,
      status: tickerRes.status || 502,
      error: tickerRes.error || 'Unable to reach Binance Futures market data.',
    };
  }

  const tickerMap = new Map<
    string,
    {
      lastPrice: number;
      open24h: number;
      high24h: number;
      low24h: number;
      priceChangePct: number;
      baseVolume24h: number;
      quoteVolume24h: number;
      weightedAvgPrice: number;
      trades24h: number;
    }
  >();
  if (tickerRes.ok && Array.isArray(tickerRes.data)) {
    for (const r of tickerRes.data) {
      if (!symSet.has(r.symbol)) continue;
      tickerMap.set(r.symbol, {
        lastPrice: Number(r.lastPrice) || 0,
        open24h: Number(r.openPrice) || 0,
        high24h: Number(r.highPrice) || 0,
        low24h: Number(r.lowPrice) || 0,
        priceChangePct: Number(r.priceChangePercent) || 0,
        baseVolume24h: Number(r.volume) || 0,
        quoteVolume24h: Number(r.quoteVolume) || 0,
        weightedAvgPrice: Number(r.weightedAvgPrice) || 0,
        trades24h: Number(r.count) || 0,
      });
    }
  }

  const premMap = new Map<
    string,
    {
      markPrice: number;
      indexPrice: number;
      estimatedSettlePrice: number;
      lastFundingRate: number;
      interestRate: number;
      nextFundingTime: number;
    }
  >();
  if (premRes.ok && Array.isArray(premRes.data)) {
    for (const r of premRes.data) {
      if (!symSet.has(r.symbol)) continue;
      premMap.set(r.symbol, {
        markPrice: Number(r.markPrice) || 0,
        indexPrice: Number(r.indexPrice) || 0,
        estimatedSettlePrice: Number(r.estimatedSettlePrice) || 0,
        lastFundingRate: Number(r.lastFundingRate) || 0,
        interestRate: Number(r.interestRate) || 0,
        nextFundingTime: Number(r.nextFundingTime) || 0,
      });
    }
  }

  const listedSymbols = symbols.filter((s) => tickerMap.has(s) || premMap.has(s));

  // Fetch live Open Interest per listed contract in parallel (bounded to <=16 contracts)
  const oiResults = await Promise.all(
    listedSymbols.slice(0, 16).map(async (symbol) => {
      const res = await rawBinanceFetch<{
        symbol: string;
        openInterest: string;
        time: number;
      }>({
        market: 'FUTURES',
        path: '/fapi/v1/openInterest',
        params: { symbol },
        signed: false,
      });
      if (!res.ok || !res.data) return { symbol, oi: null as number | null, time: null as number | null };
      const parsed = Number(res.data.openInterest);
      return {
        symbol,
        oi: Number.isFinite(parsed) && parsed >= 0 ? parsed : null,
        time: Number.isFinite(Number(res.data.time)) ? Number(res.data.time) : null,
      };
    })
  );
  const oiMap = new Map(oiResults.map((x) => [x.symbol, x]));

  const items: LiveFuturesMetricItem[] = [];
  for (const symbol of listedSymbols) {
    const tk = tickerMap.get(symbol);
    const pm = premMap.get(symbol);
    const lastPrice = tk?.lastPrice || pm?.markPrice || 0;
    if (lastPrice <= 0) continue;
    const markPrice = pm?.markPrice && pm.markPrice > 0 ? pm.markPrice : lastPrice;
    const indexPrice = pm?.indexPrice && pm.indexPrice > 0 ? pm.indexPrice : markPrice;
    const basisUsdt = markPrice - indexPrice;
    const basisPct = indexPrice > 0 ? (basisUsdt / indexPrice) * 100 : 0;
    const lastFundingRate = pm?.lastFundingRate ?? 0;
    const annualizedFundingPct = lastFundingRate * 3 * 365 * 100;
    const oiEntry = oiMap.get(symbol);
    const openInterest = oiEntry?.oi ?? null;
    const openInterestUsdt = openInterest !== null ? openInterest * markPrice : null;

    items.push({
      symbol,
      lastPrice,
      open24h: tk?.open24h || lastPrice,
      high24h: tk?.high24h || lastPrice,
      low24h: tk?.low24h || lastPrice,
      priceChangePct: tk?.priceChangePct ?? 0,
      baseVolume24h: tk?.baseVolume24h ?? 0,
      quoteVolume24h: tk?.quoteVolume24h ?? 0,
      weightedAvgPrice: tk?.weightedAvgPrice || lastPrice,
      trades24h: tk?.trades24h ?? 0,
      markPrice,
      indexPrice,
      estimatedSettlePrice: pm?.estimatedSettlePrice || markPrice,
      basisUsdt,
      basisPct,
      lastFundingRate,
      interestRate: pm?.interestRate ?? 0,
      annualizedFundingPct,
      nextFundingTime: pm?.nextFundingTime ?? 0,
      openInterest,
      openInterestUsdt,
      openInterestTime: oiEntry?.time ?? null,
    });
  }

  const fetchedAt = Date.now();
  if (futuresMetricsCache.size > 20) futuresMetricsCache.clear();
  futuresMetricsCache.set(cacheKey, { items, env: cfg.env, fetchedAt });

  return {
    ok: true,
    items,
    env: cfg.env,
    fetchedAt,
    host: cfg.effectiveFuturesHost.replace('https://', ''),
  };
}

export async function fetchLiveFundingHistory(
  symbolRaw: string,
  limitRaw = 24
): Promise<
  | { ok: true; symbol: string; env: BinanceEnv; fetchedAt: number; entries: LiveFundingHistoryItem[] }
  | { ok: false; status: number; error: string }
> {
  const symbol = String(symbolRaw || 'BTCUSDT').trim().toUpperCase();
  if (!SYMBOL_REGEX.test(symbol)) {
    return { ok: false, status: 400, error: 'Invalid Futures contract symbol.' };
  }
  const lim = Math.max(4, Math.min(48, Math.trunc(Number(limitRaw) || 24)));
  const cfg = getEnvConfig();
  const cacheKey = `${cfg.env}:${symbol}:${lim}`;
  const cached = fundingHistoryCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < FUNDING_HISTORY_CACHE_TTL_MS) {
    return { ok: true, symbol, env: cached.env, fetchedAt: cached.fetchedAt, entries: cached.entries };
  }

  const res = await rawBinanceFetch<
    Array<{
      symbol: string;
      fundingTime: number;
      fundingRate: string;
      markPrice?: string;
    }>
  >({
    market: 'FUTURES',
    path: '/fapi/v1/fundingRate',
    params: { symbol, limit: lim },
    signed: false,
  });

  if (!res.ok) {
    return {
      ok: false,
      status: res.status || 502,
      error: res.error || `Unable to load funding rate history for ${symbol}.`,
    };
  }
  if (!Array.isArray(res.data)) {
    return {
      ok: false,
      status: 502,
      error: `Invalid funding rate history payload for ${symbol}.`,
    };
  }

  const entries: LiveFundingHistoryItem[] = res.data
    .map((row) => {
      const rate = Number(row.fundingRate) || 0;
      return {
        symbol: row.symbol || symbol,
        fundingTime: Number(row.fundingTime) || 0,
        fundingRate: rate,
        annualizedPct: rate * 3 * 365 * 100,
        markPrice: Number(row.markPrice) || 0,
      };
    })
    .filter((e) => e.fundingTime > 0)
    .sort((a, b) => a.fundingTime - b.fundingTime);

  const fetchedAt = Date.now();
  if (fundingHistoryCache.size > 40) fundingHistoryCache.clear();
  fundingHistoryCache.set(cacheKey, { entries, env: cfg.env, fetchedAt });

  return { ok: true, symbol, env: cfg.env, fetchedAt, entries };
}

/**
 * Strictly read-only account balance monitoring.
 * Uses signed GET endpoints only (never submits orders, cancels, or transfers)
 * and audits key permissions against read-only best practices.
 */
export async function fetchReadOnlyBalanceMonitor(): Promise<BinanceReadOnlyBalanceResponse> {
  const cfg = getEnvConfig();
  const snapshot = await fetchBinanceAccountSnapshot();

  let apiRestrictionsChecked = false;
  let restrictFlags: BinanceApiRestrictionFlags | null = null;

  // Mainnet exposes /sapi/v1/account/apiRestrictions to cryptographically verify read-only scopes.
  // Demo / Testnet sandbox keys do not expose SAPI restriction endpoints.
  if (cfg.keysConfigured && cfg.env === 'mainnet') {
    const r = await runSignedBinanceProbe({
      baseUrl: BINANCE_HOSTS.spot.mainnet,
      path: '/sapi/v1/account/apiRestrictions',
      apiKey: cfg.apiKey,
      offsetMs: timeSyncState.SPOT.offsetMs,
    });
    if (r.ok && r.body && typeof r.body === 'object') {
      apiRestrictionsChecked = true;
      const obj = r.body as Record<string, unknown>;
      restrictFlags = {
        ipRestrict: Boolean(obj.ipRestrict),
        enableReading: Boolean(obj.enableReading),
        enableSpotAndMarginTrading: Boolean(obj.enableSpotAndMarginTrading),
        enableFutures: Boolean(obj.enableFutures),
        enableWithdrawals: Boolean(obj.enableWithdrawals),
      };
      recordWithdrawalPermissionObservation('mainnet', restrictFlags.enableWithdrawals, 'readOnlyMonitorApiRestrictions');
    }
  }

  const enableReading = restrictFlags
    ? restrictFlags.enableReading
    : snapshot.spotReachable || snapshot.futuresReachable;
  const enableSpotTrading = restrictFlags
    ? restrictFlags.enableSpotAndMarginTrading
    : snapshot.canTradeSpot;
  const enableFuturesTrading = restrictFlags
    ? restrictFlags.enableFutures
    : snapshot.canTradeFutures;
  const enableWithdrawals =
    cfg.env !== 'mainnet'
      ? false
      : restrictFlags
        ? restrictFlags.enableWithdrawals
        : false;
  const ipRestrict = restrictFlags ? restrictFlags.ipRestrict : null;

  let assessment: ReadOnlyPermissionAssessment = 'UNVERIFIED';
  let keyReadOnlyVerified = false;
  let note = 'Configure server-side read-only Binance API credentials in project Secrets to monitor balances.';

  if (cfg.keysConfigured) {
    if (cfg.env !== 'mainnet') {
      assessment = 'DEMO_SANDBOX';
      keyReadOnlyVerified = true;
      note = `Connected to Binance ${cfg.env.toUpperCase()} sandbox in strict read-only monitor mode. Virtual funds only — withdrawals and transfers are blocked.`;
    } else if (apiRestrictionsChecked && restrictFlags) {
      if (restrictFlags.enableWithdrawals) {
        assessment = 'WITHDRAW_RISK';
        note = 'WARNING: API key has withdrawals enabled. Replace with a strict Read-Only key inside Binance API Management.';
      } else if (restrictFlags.enableSpotAndMarginTrading || restrictFlags.enableFutures) {
        assessment = 'TRADE_ENABLED_WARNING';
        note = 'This monitor endpoint is strictly read-only, but the underlying API key also has trading scope enabled. Consider restricting to Read-Only for balance monitoring.';
      } else if (restrictFlags.enableReading) {
        assessment = 'STRICT_READ_ONLY';
        keyReadOnlyVerified = true;
        note = 'Verified strict Read-Only API key (reading enabled; trading and withdrawals disabled).';
      }
    } else if (snapshot.spotReachable || snapshot.futuresReachable) {
      assessment =
        enableSpotTrading || enableFuturesTrading
          ? 'TRADE_ENABLED_WARNING'
          : 'UNVERIFIED';
      keyReadOnlyVerified = false;
      note =
        'Monitor endpoint enforces read-only GET queries only. Run Diagnostics to confirm Mainnet apiRestrictions scope.';
    } else {
      note = snapshot.spotError || snapshot.futuresError || 'Unable to verify balance permissions.';
    }
  }

  return {
    ok: true,
    readOnlyMode: true,
    env: snapshot.env,
    keyMask: cfg.keysConfigured ? cfg.keyMask : null,
    keysConfigured: cfg.keysConfigured,
    fetchedAt: snapshot.fetchedAt,
    latencyMs: snapshot.latencyMs,
    clockDriftMs: snapshot.clockDriftMs,
    spotReachable: snapshot.spotReachable,
    futuresReachable: snapshot.futuresReachable,
    spotError: snapshot.spotError,
    futuresError: snapshot.futuresError,
    permissionAudit: {
      readOnlyEndpointEnforced: true,
      apiRestrictionsChecked,
      keyReadOnlyVerified,
      enableReading,
      enableSpotTrading,
      enableFuturesTrading,
      enableWithdrawals,
      ipRestrict,
      assessment,
      note,
    },
    totals: {
      totalAccountEquityUsdt: snapshot.totalAccountEquityUsdt,
      spotTotalUsdtValue: snapshot.spotTotalUsdtValue,
      spotUsdtFree: snapshot.spotUsdtFree,
      spotUsdtLocked: snapshot.spotUsdtLocked,
      futuresWalletUsdt: snapshot.futuresWalletUsdt,
      futuresAvailableUsdt: snapshot.futuresAvailableUsdt,
      futuresUnrealizedPnlUsdt: snapshot.futuresUnrealizedPnlUsdt,
      nonZeroSpotAssets: snapshot.spotBalances.length,
      openPositionsCount: snapshot.futuresPositions.length,
      openOrdersCount: snapshot.openOrders.length,
    },
    spotBalances: snapshot.spotBalances,
    futuresPositions: snapshot.futuresPositions,
    snapshot,
  };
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

export interface BinanceMonitorProbeResult {
  ok: true;
  env: BinanceEnv;
  checkedAt: number;
  keysConfigured: boolean;
  liveComingSoon: boolean;
  spot: BinanceEndpointProbe;
  futures: BinanceEndpointProbe;
  overallHealthy: boolean;
}

let lastMonitorProbeCache: { result: BinanceMonitorProbeResult; at: number } | null = null;
const MONITOR_PROBE_CACHE_MS = 2_000;

async function probeSingleBinanceTimeEndpoint(
  baseUrl: string,
  path: string,
  weightLimit1m: number
): Promise<BinanceEndpointProbe> {
  const cleanBase = baseUrl.startsWith('https://') ? baseUrl : `https://${baseUrl}`;
  const host = cleanBase.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const startedAt = Date.now();
  try {
    const res = await fetch(`${cleanBase.replace(/\/+$/, '')}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(5_000),
    });
    const endedAt = Date.now();
    const latencyMs = Math.max(1, endedAt - startedAt);
    const rawWeight =
      res.headers.get('x-mbx-used-weight-1m') ?? res.headers.get('x-mbx-used-weight');
    const parsedWeight = rawWeight !== null ? Number(rawWeight) : NaN;
    const usedWeight1m = Number.isFinite(parsedWeight) ? parsedWeight : null;

    if (!res.ok) {
      return {
        ok: false,
        host,
        latencyMs,
        serverTime: null,
        clockDriftMs: null,
        usedWeight1m,
        weightLimit1m,
        httpStatus: res.status,
        error: `HTTP ${res.status}`,
      };
    }

    const body = (await res.json()) as { serverTime?: number };
    const serverTime =
      typeof body?.serverTime === 'number' && Number.isFinite(body.serverTime)
        ? body.serverTime
        : null;
    const midpoint = startedAt + Math.round(latencyMs / 2);
    const clockDriftMs = serverTime !== null ? serverTime - midpoint : null;

    return {
      ok: true,
      host,
      latencyMs,
      serverTime,
      clockDriftMs,
      usedWeight1m,
      weightLimit1m,
      httpStatus: res.status,
    };
  } catch (err) {
    return {
      ok: false,
      host,
      latencyMs: null,
      serverTime: null,
      clockDriftMs: null,
      usedWeight1m: null,
      weightLimit1m,
      httpStatus: null,
      error: err instanceof Error ? err.message.slice(0, 120) : 'Probe failed',
    };
  }
}

/**
 * Live unsigned GET probe measuring exact Binance Spot & Futures RTT latency,
 * server clock drift, and 1-minute API weight header utilization.
 */
export async function fetchBinanceMonitorProbe(forceFresh = false): Promise<BinanceMonitorProbeResult> {
  const cfg = getEnvConfig();
  const now = Date.now();
  if (
    !forceFresh &&
    lastMonitorProbeCache &&
    lastMonitorProbeCache.result.env === cfg.env &&
    now - lastMonitorProbeCache.at < MONITOR_PROBE_CACHE_MS
  ) {
    return lastMonitorProbeCache.result;
  }

  const [spot, futures] = await Promise.all([
    probeSingleBinanceTimeEndpoint(cfg.effectiveSpotHost, '/api/v3/time', 6_000),
    probeSingleBinanceTimeEndpoint(cfg.effectiveFuturesHost, '/fapi/v1/time', 2_400),
  ]);

  const result: BinanceMonitorProbeResult = {
    ok: true,
    env: cfg.env,
    checkedAt: Date.now(),
    keysConfigured: cfg.keysConfigured,
    liveComingSoon: !cfg.mainnetAllowed,
    spot,
    futures,
    overallHealthy: spot.ok && futures.ok,
  };
  lastMonitorProbeCache = { result, at: result.checkedAt };
  return result;
}

// ============================================================================
// Stage-1 Wide-Net Universe Scanner (Scans 100s of Live Spot & Futures Pairs)
// ============================================================================

export interface UniverseScanCandidate {
  symbol: string;
  markets: BinanceMarket[];
  universeScore: number;
  lastPrice: number;
  quoteVolume24h: number;
  priceChangePct: number;
  fundingRate: number | null;
  spreadBpsProxy: number | null;
  inWatchlist: boolean;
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

const UNIVERSE_CACHE_TTL_MS = 30_000;
const universeScanCache = new Map<
  string,
  { stats: UniverseScanStats; candidates: UniverseScanCandidate[]; fetchedAt: number }
>();

export async function fetchUniverseScanCandidates(opts: {
  scope: 'SPOT' | 'FUTURES' | 'BOTH';
  watchlist?: string[];
  maxShortlist?: number;
  minQuoteVolumeUsdt?: number;
}): Promise<
  | { ok: true; stats: UniverseScanStats; candidates: UniverseScanCandidate[] }
  | { ok: false; error: string }
> {
  const cfg = getEnvConfig();
  const scope = opts.scope;
  const watchlist = (opts.watchlist ?? DEFAULT_ALLOWED_SYMBOLS)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => SYMBOL_REGEX.test(s));
  const watchlistSet = new Set(watchlist);
  const maxShortlist = Math.max(8, Math.min(28, Math.trunc(opts.maxShortlist ?? 18)));
  const minQuoteVol = Math.max(500_000, opts.minQuoteVolumeUsdt ?? 4_000_000);

  const cacheKey = `${cfg.env}:${scope}:${maxShortlist}:${watchlist.join(',')}`;
  const cached = universeScanCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < UNIVERSE_CACHE_TTL_MS) {
    return { ok: true, stats: cached.stats, candidates: cached.candidates };
  }

  type Raw24hTicker = {
    symbol: string;
    lastPrice: string;
    bidPrice?: string;
    askPrice?: string;
    highPrice: string;
    lowPrice: string;
    priceChangePercent: string;
    quoteVolume: string;
    count?: number;
  };
  type RawPremiumItem = {
    symbol: string;
    lastFundingRate: string;
  };

  const needSpot = scope === 'SPOT' || scope === 'BOTH';
  const needFutures = scope === 'FUTURES' || scope === 'BOTH';

  const [spotRes, futRes, premRes] = await Promise.all([
    needSpot
      ? rawBinanceFetch<Raw24hTicker[]>({
          market: 'SPOT',
          path: '/api/v3/ticker/24hr',
          signed: false,
        })
      : Promise.resolve(null),
    needFutures
      ? rawBinanceFetch<Raw24hTicker[]>({
          market: 'FUTURES',
          path: '/fapi/v1/ticker/24hr',
          signed: false,
        })
      : Promise.resolve(null),
    needFutures
      ? rawBinanceFetch<RawPremiumItem[]>({
          market: 'FUTURES',
          path: '/fapi/v1/premiumIndex',
          signed: false,
        })
      : Promise.resolve(null),
  ]);

  const spotRows = spotRes && spotRes.ok && Array.isArray(spotRes.data) ? spotRes.data : [];
  const futRows = futRes && futRes.ok && Array.isArray(futRes.data) ? futRes.data : [];
  const premRows = premRes && premRes.ok && Array.isArray(premRes.data) ? premRes.data : [];

  if (spotRows.length === 0 && futRows.length === 0) {
    return {
      ok: false,
      error:
        (spotRes && !spotRes.ok ? spotRes.error : '') ||
        (futRes && !futRes.ok ? futRes.error : '') ||
        'Unable to fetch Binance 24hr universe tickers.',
    };
  }

  const fundingLookup = new Map<string, number>();
  for (const p of premRows) {
    const r = Number(p.lastFundingRate);
    if (p.symbol && Number.isFinite(r)) fundingLookup.set(p.symbol, r);
  }

  const spotUsdtTotal = spotRows.filter((r) => isValidTradeableUsdtSymbol(r.symbol)).length;
  const futUsdtTotal = futRows.filter((r) => isValidTradeableUsdtSymbol(r.symbol)).length;

  interface ScoredEntry {
    symbol: string;
    markets: Set<BinanceMarket>;
    lastPrice: number;
    quoteVolume24h: number;
    priceChangePct: number;
    rangePos: number;
    fundingRate: number | null;
    spreadBpsProxy: number | null;
    universeScore: number;
    inWatchlist: boolean;
  }

  const map = new Map<string, ScoredEntry>();
  let spotQualifiedCount = 0;
  let futuresQualifiedCount = 0;
  let filteredIlliquidCount = 0;
  let advancers = 0;
  let decliners = 0;
  let changeSum = 0;
  let changeCount = 0;

  const ingestRows = (rows: Raw24hTicker[], market: BinanceMarket) => {
    for (const r of rows) {
      const sym = String(r.symbol || '').trim().toUpperCase();
      if (!isValidTradeableUsdtSymbol(sym)) continue;

      const lastPrice = Number(r.lastPrice) || 0;
      const high24 = Number(r.highPrice) || 0;
      const low24 = Number(r.lowPrice) || 0;
      const qVol = Number(r.quoteVolume) || 0;
      const chg = Number(r.priceChangePercent) || 0;
      const trades = Number(r.count) || 0;
      const inWatch = watchlistSet.has(sym);

      if (lastPrice <= 0) continue;

      changeSum += chg;
      changeCount += 1;
      if (chg > 0.15) advancers += 1;
      else if (chg < -0.15) decliners += 1;

      const bid = Number(r.bidPrice) || 0;
      const ask = Number(r.askPrice) || 0;
      const spreadBpsProxy =
        bid > 0 && ask >= bid ? ((ask - bid) / ((ask + bid) / 2)) * 10_000 : null;

      // Loss-minimization liquidity & spread screening (relaxed only slightly for operator watchlist)
      const volOk = inWatch ? qVol >= 500_000 : qVol >= minQuoteVol;
      const tradesOk = inWatch ? trades >= 100 || qVol >= 500_000 : trades >= 350;
      const spreadOk = spreadBpsProxy === null || spreadBpsProxy <= (inWatch ? 28 : 16);

      if (!volOk || !tradesOk || !spreadOk) {
        filteredIlliquidCount += 1;
        continue;
      }

      if (market === 'SPOT') spotQualifiedCount += 1;
      else futuresQualifiedCount += 1;

      const absChg = Math.abs(chg);
      const span = high24 > low24 ? high24 - low24 : 0;
      const rangePos = span > 0 ? Math.max(0, Math.min(1, (lastPrice - low24) / span)) : 0.5;
      const fRate = market === 'FUTURES' ? (fundingLookup.get(sym) ?? null) : null;

      // Liquidity (0-45) + Controlled Momentum (0-35) + Non-Exhausted Position (0-20)
      const liqScore = Math.min(45, Math.max(0, (Math.log10(Math.max(1, qVol)) - 6) * 14));
      // Sweet spot 1.2%..12% intraday trend; penalize dead flat (<0.4%) or parabolic blow-off (>22%)
      const momScore =
        absChg < 0.4
          ? 6
          : absChg <= 12
            ? Math.min(35, 10 + absChg * 2.2)
            : Math.max(8, 35 - (absChg - 12) * 1.4);
      // Penalize extreme upper/lower 5% blow-off exhaustion slightly
      const healthScore =
        absChg > 15 && (rangePos > 0.94 || rangePos < 0.06) ? 6 : 18;
      const fundingPenalty =
        fRate !== null && Math.abs(fRate) > 0.0008 ? 8 : 0;
      const watchlistBonus = inWatch ? 10 : 0;

      const uScore = Math.round(
        Math.max(0, Math.min(100, liqScore + momScore + healthScore + watchlistBonus - fundingPenalty))
      );

      const existing = map.get(sym);
      if (existing) {
        existing.markets.add(market);
        existing.quoteVolume24h = Math.max(existing.quoteVolume24h, qVol);
        existing.universeScore = Math.max(existing.universeScore, uScore);
        if (fRate !== null) existing.fundingRate = fRate;
        if (spreadBpsProxy !== null) existing.spreadBpsProxy = spreadBpsProxy;
      } else {
        map.set(sym, {
          symbol: sym,
          markets: new Set([market]),
          lastPrice,
          quoteVolume24h: qVol,
          priceChangePct: chg,
          rangePos,
          fundingRate: fRate,
          spreadBpsProxy,
          universeScore: uScore,
          inWatchlist: inWatch,
        });
      }
    }
  };

  if (needFutures) ingestRows(futRows, 'FUTURES');
  if (needSpot) ingestRows(spotRows, 'SPOT');

  const allQualified = Array.from(map.values());
  const byVol = [...allQualified].sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
  const byMover = [...allQualified].sort(
    (a, b) => Math.abs(b.priceChangePct) - Math.abs(a.priceChangePct)
  );

  // Pick shortlist: guaranteed active watchlist + top universe opportunities sorted by universeScore
  const ranked = [...allQualified].sort((a, b) => {
    if (a.inWatchlist !== b.inWatchlist) return a.inWatchlist ? -1 : 1;
    return b.universeScore - a.universeScore;
  });

  // Always allow watchlist up to 8 + rest filled purely by top ranked market-wide movers/liquidity
  const watchPicked = ranked.filter((x) => x.inWatchlist).slice(0, 8);
  const watchPickedSet = new Set(watchPicked.map((x) => x.symbol));
  const extraNeeded = Math.max(4, maxShortlist - watchPicked.length);
  const marketDiscoveries = allQualified
    .filter((x) => !watchPickedSet.has(x.symbol))
    .sort((a, b) => b.universeScore - a.universeScore)
    .slice(0, extraNeeded);

  const combined = [...watchPicked, ...marketDiscoveries].slice(0, maxShortlist);
  const candidates: UniverseScanCandidate[] = combined.map((c) => ({
    symbol: c.symbol,
    markets: Array.from(c.markets),
    universeScore: c.universeScore,
    lastPrice: c.lastPrice,
    quoteVolume24h: c.quoteVolume24h,
    priceChangePct: Math.round(c.priceChangePct * 100) / 100,
    fundingRate: c.fundingRate,
    spreadBpsProxy: c.spreadBpsProxy !== null ? Math.round(c.spreadBpsProxy * 10) / 10 : null,
    inWatchlist: c.inWatchlist,
  }));

  approveUniverseScannedSymbols(candidates.map((c) => c.symbol));

  const stats: UniverseScanStats = {
    scannedAt: Date.now(),
    env: cfg.env,
    totalRawPairs: spotUsdtTotal + futUsdtTotal,
    spotTotalPairs: spotUsdtTotal,
    futuresTotalPairs: futUsdtTotal,
    spotQualifiedCount,
    futuresQualifiedCount,
    filteredIlliquidCount,
    shortlistedCount: candidates.length,
    advancers,
    decliners,
    avgChangePct: changeCount > 0 ? Math.round((changeSum / changeCount) * 100) / 100 : 0,
    topVolumeSymbols: byVol.slice(0, 5).map((x) => x.symbol),
    topMoverSymbols: byMover.slice(0, 5).map((x) => `${x.symbol}(${x.priceChangePct >= 0 ? '+' : ''}${x.priceChangePct.toFixed(1)}%)`),
  };

  if (universeScanCache.size > 12) universeScanCache.clear();
  universeScanCache.set(cacheKey, { stats, candidates, fetchedAt: stats.scannedAt });

  return { ok: true, stats, candidates };
}

