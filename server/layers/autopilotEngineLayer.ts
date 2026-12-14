// ============================================================================
// SERVER LAYER — 24/7 Automated Trading Machine, Upgraded Multi-Timeframe
// Strong Signal Analyzer, Capital Protection Order/Position Sweeper &
// Automated Daily Execution Notes (EAT / Africa/Nairobi UTC+3).
//
// Security & Risk Guarantees:
// - Runs strictly server-side using the AES-256-GCM sealed Binance vault.
// - Inherits hard withdrawal endpoint deny-list & Gate 1 ex_no_withdraw lock.
// - Always yields immediately to riskPolicy.killSwitchActive.
// - Never bypasses Mainnet release locks or dual-gate validation.
// - Persists ONLY non-secret preferences & sanitized daily note logs.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cancelBinanceOrder,
  closeLiveFuturesPosition,
  fetchBinanceAccountSnapshot,
  getEnvConfig,
  reconcilePendingLimitProtections,
  updateFuturesPositionTpSl,
  type BinanceAccountSnapshot,
  type BinanceEnv,
  type BinanceFuturesPositionItem,
  type BinanceMarket,
  type BinanceOpenOrderItem,
} from './exchangeExecutionLayer.ts';
import {
  DEFAULT_ALLOWED_SYMBOLS,
  approveUniverseScannedSymbols,
  fetchLiveFuturesMetrics,
  fetchLiveKlines,
  fetchLiveMarkets,
  fetchLiveOrderBook,
  isValidTradeableUsdtSymbol,
  type LiveFuturesMetricItem,
  type LiveKlineItem,
  type UniverseScanCandidate,
  type UniverseScanStats,
} from './marketDataLayer.ts';
import {
  getRiskPolicy,
  getRuntimeQuotaStats,
  updateRiskPolicy,
} from './riskEngineLayer.ts';
import { pushAudit } from './authSecurityLayer.ts';
import {
  analyzeSinglePairSignal,
  classifyAiError,
  isAiAnalystConfigured,
  type SinglePairAnalysisInput,
  type SinglePairAnalysisResult,
} from './aiAnalystLayer.ts';
import { emitTradeTelegramEvent } from './communicationLayer.ts';
import { getEconomicCalendarFeed } from './economicCalendarLayer.ts';
import {
  ALLOWED_ETF_SYMBOLS,
  ALLOWED_US_STOCK_SYMBOLS,
  BINANCE_BSTOCKS_ELIGIBLE,
  computeMarketSessions,
  fetchLiveEquitiesQuotes,
  fetchLiveEquityChart,
  type LiveEquityQuoteItem,
} from './multiMarketLayer.ts';
import { collectSubSecondTicker } from './highSpeedCollectorLayer.ts';
import {
  scanFuturesUniverseStage1,
  recordFuturesStage2Summary,
} from './futuresEngineLayer.ts';
import {
  scanStockUniverseStage1,
  recordStockStage2Summary,
} from './stockEngineLayer.ts';
import { confirmTradeCandidate } from './confirmationEngineLayer.ts';
import {
  dispatchConfirmedFuturesTicket,
  dispatchConfirmedStockTicket,
} from './automationExecutorLayer.ts';
import {
  configurePostTradeShieldCallbacks,
  recordProtectionSweepTelemetry,
  shutdownPostTradeShield,
  updateWatchedPositionsForSubSecondShield,
} from './postTradeShieldLayer.ts';
import {
  getLatestSpotEngineSignals,
  runSpotEngineScan,
} from './spotEngineLayer.ts';
import { registerReporterDataProvider } from './reporterEngineLayer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STATE_DIR = path.resolve(__dirname, '../../data');
const STATE_FILE = path.resolve(STATE_DIR, 'autopilot-state.json');

const SYMBOL_RE = /^[A-Z0-9]{4,18}$/;
const MAX_DAILY_NOTES = 14;
const MAX_EVENTS_PER_DAY = 160;
const MAX_CONSECUTIVE_ERRORS = 5;
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000; // Africa/Nairobi UTC+3 (no DST)

export type AutopilotMarketScope = 'FUTURES' | 'STOCKS' | 'BOTH';
export type AutopilotSignalMarket = 'FUTURES' | 'STOCKS';
export type ExecutionControlMode = 'AUTO' | 'APPROVED' | 'MANUAL';
export type SignalDirection = 'LONG' | 'SHORT' | 'NEUTRAL';
export type SignalGrade = 'A+ STRONG' | 'A HIGH' | 'B MODERATE' | 'C WEAK' | 'NO_TRADE';
export type MarketRegime = 'STRONG_TREND' | 'TRENDING' | 'RANGING' | 'VOLATILE_CHOP';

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
  grade: SignalGrade;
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

export type OrderProtectionVerdict =
  | 'KEEP'
  | 'CANCEL_NO_HOPE'
  | 'CANCEL_REVERSED'
  | 'CANCEL_STALE'
  | 'CANCEL_DIVERSE';

export type PositionProtectionVerdict =
  | 'HOLD'
  | 'WATCH'
  | 'CLOSE_REVERSED'
  | 'CLOSE_TP_REVERSAL'
  | 'CLOSE_NO_HOPE'
  | 'CLOSE_HARD_LOSS'
  | 'CLOSE_LIQ_RISK'
  | 'CLOSE_DRAWDOWN_BREACH';

export interface AutopilotConfig {
  enabled: boolean;
  executionMode: ExecutionControlMode; // ONLY execution has these 3 options; everything else is automatic
  intervalSec: number;
  marketScope: AutopilotMarketScope;
  symbols: string[];
  stockSymbols: string[];
  // Stage-1 wide-net scanning & Loss-Minimization controls
  scanFullMarketUniverse: boolean; // scan 100s of Binance Futures pairs + live US Stocks/ETFs & shortlist strongest setups
  lossMinimizationEnabled: boolean; // enforce liquidity, anti-chasing & S/R headroom shield
  maxSpreadBps: number; // default 12 bps
  blockOverextendedEntries: boolean; // block stretched VWAP z-score / StochRSI extremes
  scaleSizeByAnalysis: boolean; // scale notional down (0.5x-0.65x) on CAUTION / soft shield warnings
  // Upgraded strong-signal entry rules
  autoExecuteEntries: boolean;
  minSignalScore: number; // 50–96 (default 62)
  requireFullMtfAlignment: boolean; // require 3/3 (15m + 1h + 4h) agreement
  minRiskReward: number; // default 1.5
  minAdx: number; // default 13 (blocks ranging chop)
  notionalUsdt: number; // fixed size per automated order
  leverage: number; // Futures leverage (clamped by riskPolicy.maxLeverage)
  maxDailyTrades: number;
  maxConcurrentPositions: number;
  maxSameDirectionPositions: number;
  // Capital & account protection rules
  protectCapitalEnabled: boolean;
  dryRunProtectionOnly: boolean; // if true, evaluates & logs protection actions without cancelling/closing
  autoCancelHopelessOrders: boolean;
  autoCancelReversedOrders: boolean;
  autoCancelDiverseOrders: boolean;
  cancelUnlistedSymbols: boolean;
  maxOpenOrders: number;
  maxOrderAgeMinutes: number;
  maxOrderDriftPct: number;
  extremeDriftPct: number;
  autoCloseHopelessPositions: boolean;
  minRecoveryProbabilityPct: number; // below this + in loss => close (default 34%)
  maxPositionLossPct: number; // hard adverse price move % (default 3.5%)
  maxPositionLossUsdt: number; // hard unrealized loss $ per position (default $35)
  minLossToTriggerUsdt: number; // don't panic-close tiny dust losses (default $1.5)
  minLiquidationBufferPct: number; // emergency close if distance to liq < % (default 14%)
  dailyLossStopUsdt: number; // stop new entries & trim losers if daily unrealized loss exceeds this
  updatedAt: number;
}

export interface SignalGateResult {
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
  riskScore: number; // 0 (safest) to 100 (highest risk)
  positionScaleFactor: number; // 0.0 to 1.0
  blockedReason: string | null;
  checks: LossMinShieldCheck[];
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
  peakFavorablePct?: number;
  peakPnlUsdt: number;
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
  verdict?: PositionProtectionVerdict;
  protectionReason?: string;
  score: number;
  mtfLabel: string;
  openedAt: number;
  sourceLabel: string;
  status: 'OPEN';
}

export interface UpgradedStrongSignal {
  id: string;
  symbol: string;
  market: AutopilotSignalMarket;
  evaluatedAt: number;
  inWatchlist?: boolean;
  universeScore?: number;
  quoteVolume24h?: number;
  direction: SignalDirection;
  score: number; // 0–100
  grade: SignalGrade;
  regime: MarketRegime;
  stabilizationProbabilityPct: number; // 0–100
  mtfBias: {
    tf15m: SignalDirection;
    tf1h: SignalDirection;
    tf4h: SignalDirection;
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
  gates: SignalGateResult[];
  lossMinShield: LossMinShieldResult;
  recommendedNotionalUsdt: number;
  technicalDiagnosis: SignalTechnicalDiagnosis;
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
  signalDirection: SignalDirection;
  signalScore: number;
  verdict: OrderProtectionVerdict;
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
  signalDirection: SignalDirection;
  signalScore: number;
  mtfLabel: string;
  stopLoss?: number;
  takeProfit?: number;
  peakPnlUsdt?: number;
  peakFavorablePct?: number;
  tpSlHealed?: boolean;
  verdict: PositionProtectionVerdict;
  reason: string;
  actionTaken: 'NONE' | 'CLOSED' | 'DRY_RUN_FLAGGED' | 'CLOSE_FAILED';
  actionError?: string;
}

export type DailyNoteEventKind =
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

export interface DailyNoteEvent {
  id: string;
  timestamp: number;
  timeEat: string;
  kind: DailyNoteEventKind;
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
  dayKey: string; // YYYY-MM-DD in EAT (UTC+3)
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
  spotAutomationSuspended: boolean;
  spotSuspensionNote: string;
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
    stockPositionsTotal: number;
    stockUnrealizedPnlUsdt: number;
    stockRealizedPnlUsdt: number;
    dailyLossStopBreached: boolean;
    evaluatedOrders: EvaluatedOpenOrder[];
    evaluatedPositions: EvaluatedPosition[];
    stockPositions: StockAutomatedPosition[];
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

// ----------------------------------------------------------------------------
// Time & Numeric Helpers
// ----------------------------------------------------------------------------

function getEatDayKey(ts = Date.now()): string {
  const shifted = new Date(ts + EAT_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatEatTime(ts = Date.now()): string {
  const shifted = new Date(ts + EAT_OFFSET_MS);
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function roundTo(val: number, digits = 4): number {
  if (!Number.isFinite(val)) return 0;
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function formatPriceSmart(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  if (price >= 1000) return roundTo(price, 2);
  if (price >= 10) return roundTo(price, 3);
  if (price >= 1) return roundTo(price, 4);
  return roundTo(price, 5);
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

// ----------------------------------------------------------------------------
// Quantitative Technical Indicators (Pure Deterministic Math on Live Klines)
// ----------------------------------------------------------------------------

function computeEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i += 1) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function computeSma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const slice = values.slice(-Math.min(period, values.length));
  return slice.reduce((acc, v) => acc + v, 0) / slice.length;
}

function computeRsi(closes: number[], period = 14): number {
  if (closes.length < period + 2) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
  }
  if (avgLoss <= 1e-12) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function computeMacd(closes: number[]): {
  macd: number;
  signal: number;
  hist: number;
  prevHist: number;
} {
  if (closes.length < 30) return { macd: 0, signal: 0, hist: 0, prevHist: 0 };
  const ema12 = computeEmaSeries(closes, 12);
  const ema26 = computeEmaSeries(closes, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]);
  const signalLine = computeEmaSeries(macdLine, 9);
  const last = macdLine.length - 1;
  const prev = Math.max(0, last - 1);
  return {
    macd: macdLine[last],
    signal: signalLine[last],
    hist: macdLine[last] - signalLine[last],
    prevHist: macdLine[prev] - signalLine[prev],
  };
}

function computeAtr(klines: LiveKlineItem[], period = 14): number {
  if (klines.length < 3) return 0;
  const trs: number[] = [];
  for (let i = 1; i < klines.length; i += 1) {
    const cur = klines[i];
    const prevClose = klines[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
    trs.push(tr);
  }
  if (trs.length < period) return computeSma(trs, trs.length);
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i += 1) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

function computeAdx(klines: LiveKlineItem[], period = 14): { adx: number; plusDi: number; minusDi: number } {
  if (klines.length < period * 2 + 2) return { adx: 18, plusDi: 20, minusDi: 20 };
  const trs: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];
  for (let i = 1; i < klines.length; i += 1) {
    const h = klines[i].high;
    const l = klines[i].low;
    const ph = klines[i - 1].high;
    const pl = klines[i - 1].low;
    const pc = klines[i - 1].close;
    const up = h - ph;
    const dn = pl - l;
    plusDm.push(up > dn && up > 0 ? up : 0);
    minusDm.push(dn > up && dn > 0 ? dn : 0);
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }

  let sTr = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let sPlus = plusDm.slice(0, period).reduce((a, b) => a + b, 0);
  let sMinus = minusDm.slice(0, period).reduce((a, b) => a + b, 0);
  const dxArr: number[] = [];

  for (let i = period; i < trs.length; i += 1) {
    sTr = sTr - sTr / period + trs[i];
    sPlus = sPlus - sPlus / period + plusDm[i];
    sMinus = sMinus - sMinus / period + minusDm[i];
    const pdi = sTr > 0 ? (100 * sPlus) / sTr : 0;
    const mdi = sTr > 0 ? (100 * sMinus) / sTr : 0;
    const denom = pdi + mdi;
    dxArr.push(denom > 0 ? (100 * Math.abs(pdi - mdi)) / denom : 0);
  }

  if (dxArr.length === 0) return { adx: 18, plusDi: 20, minusDi: 20 };
  let adx = dxArr.slice(0, Math.min(period, dxArr.length)).reduce((a, b) => a + b, 0) / Math.min(period, dxArr.length);
  for (let i = period; i < dxArr.length; i += 1) {
    adx = (adx * (period - 1) + dxArr[i]) / period;
  }
  const plusDi = sTr > 0 ? (100 * sPlus) / sTr : 0;
  const minusDi = sTr > 0 ? (100 * sMinus) / sTr : 0;
  return { adx, plusDi, minusDi };
}

function computeVwapWithZ(klines: LiveKlineItem[], lookback = 24): { vwap: number; zScore: number } {
  const slice = klines.slice(-Math.min(lookback, klines.length));
  if (slice.length === 0) return { vwap: 0, zScore: 0 };
  let pv = 0;
  let v = 0;
  const typicals: number[] = [];
  for (const k of slice) {
    const typical = (k.high + k.low + k.close) / 3;
    typicals.push(typical);
    const vol = Math.max(0, k.volume);
    pv += typical * vol;
    v += vol;
  }
  const vwap = v > 0 ? pv / v : slice[slice.length - 1].close;
  const variance =
    typicals.reduce((acc, t) => acc + (t - vwap) ** 2, 0) / Math.max(1, typicals.length);
  const stdDev = Math.sqrt(variance);
  const lastPrice = slice[slice.length - 1].close;
  const zScore = stdDev > 1e-12 ? (lastPrice - vwap) / stdDev : 0;
  return { vwap, zScore };
}

function computeStochRsi(closes: number[], rsiPeriod = 14, stochPeriod = 14): { k: number; d: number } {
  if (closes.length < rsiPeriod + stochPeriod + 6) return { k: 50, d: 50 };
  const rsiSeries: number[] = [];
  for (let end = rsiPeriod + 2; end <= closes.length; end += 1) {
    rsiSeries.push(computeRsi(closes.slice(0, end), rsiPeriod));
  }
  if (rsiSeries.length < stochPeriod) return { k: 50, d: 50 };
  const rawK: number[] = [];
  for (let i = stochPeriod - 1; i < rsiSeries.length; i += 1) {
    const win = rsiSeries.slice(i - stochPeriod + 1, i + 1);
    const lo = Math.min(...win);
    const hi = Math.max(...win);
    const k = hi - lo > 1e-9 ? ((rsiSeries[i] - lo) / (hi - lo)) * 100 : 50;
    rawK.push(k);
  }
  const kSmooth: number[] = [];
  for (let i = 0; i < rawK.length; i += 1) {
    const sl = rawK.slice(Math.max(0, i - 2), i + 1);
    kSmooth.push(sl.reduce((a, b) => a + b, 0) / sl.length);
  }
  const dSlice = kSmooth.slice(-3);
  const kVal = kSmooth[kSmooth.length - 1] ?? 50;
  const dVal = dSlice.length > 0 ? dSlice.reduce((a, b) => a + b, 0) / dSlice.length : kVal;
  return { k: kVal, d: dVal };
}

function computeBollingerBands(closes: number[], period = 20, mult = 2): {
  upper: number;
  mid: number;
  lower: number;
  widthPct: number;
  positionPct: number;
  squeeze: boolean;
} {
  if (closes.length < period) {
    const p = closes[closes.length - 1] ?? 0;
    return { upper: p, mid: p, lower: p, widthPct: 1, positionPct: 50, squeeze: false };
  }
  const widths: number[] = [];
  const startIdx = Math.max(period, closes.length - 18);
  for (let end = startIdx; end <= closes.length; end += 1) {
    const win = closes.slice(end - period, end);
    const mean = win.reduce((a, b) => a + b, 0) / period;
    const std = Math.sqrt(win.reduce((a, b) => a + (b - mean) ** 2, 0) / period);
    widths.push(mean > 0 ? ((std * mult * 2) / mean) * 100 : 0);
  }
  const win = closes.slice(-period);
  const mid = win.reduce((a, b) => a + b, 0) / period;
  const std = Math.sqrt(win.reduce((a, b) => a + (b - mid) ** 2, 0) / period);
  const upper = mid + std * mult;
  const lower = mid - std * mult;
  const last = closes[closes.length - 1];
  const widthPct = mid > 0 ? ((upper - lower) / mid) * 100 : 0;
  const positionPct = upper > lower ? clampNum(((last - lower) / (upper - lower)) * 100, 0, 100, 50) : 50;
  const avgWidth = widths.length > 0 ? widths.reduce((a, b) => a + b, 0) / widths.length : widthPct;
  const squeeze = widthPct > 0 && widthPct <= Math.min(2.2, avgWidth * 0.78);
  return { upper, mid, lower, widthPct, positionPct, squeeze };
}

function computeObvSlopePct(klines: LiveKlineItem[], lookback = 16): number {
  if (klines.length < lookback + 2) return 0;
  const slice = klines.slice(-lookback - 1);
  let obv = 0;
  const obvSeries: number[] = [0];
  let volSum = 0;
  for (let i = 1; i < slice.length; i += 1) {
    const cur = slice[i];
    const prev = slice[i - 1];
    volSum += Math.max(0, cur.volume);
    if (cur.close > prev.close) obv += cur.volume;
    else if (cur.close < prev.close) obv -= cur.volume;
    obvSeries.push(obv);
  }
  const avgVol = volSum / Math.max(1, slice.length - 1);
  if (avgVol <= 1e-12) return 0;
  const firstHalf = obvSeries.slice(0, Math.floor(obvSeries.length / 2));
  const secondHalf = obvSeries.slice(Math.floor(obvSeries.length / 2));
  const avg1 = firstHalf.reduce((a, b) => a + b, 0) / Math.max(1, firstHalf.length);
  const avg2 = secondHalf.reduce((a, b) => a + b, 0) / Math.max(1, secondHalf.length);
  return clampNum(((avg2 - avg1) / (avgVol * Math.max(1, firstHalf.length))) * 100, -100, 100, 0);
}

function computeSupportResistance(
  k1h: LiveKlineItem[],
  k4h: LiveKlineItem[],
  price: number,
  direction: SignalDirection,
  slDist: number
): {
  nearestSupport: number;
  nearestResistance: number;
  distToSupportPct: number;
  distToResistancePct: number;
  srHeadroomRatio: number;
} {
  const levels: number[] = [];
  const collectSwings = (bars: LiveKlineItem[]) => {
    const recent = bars.slice(-48);
    for (let i = 2; i < recent.length - 2; i += 1) {
      const b = recent[i];
      if (
        b.high >= recent[i - 1].high &&
        b.high >= recent[i - 2].high &&
        b.high >= recent[i + 1].high &&
        b.high >= recent[i + 2].high
      ) {
        levels.push(b.high);
      }
      if (
        b.low <= recent[i - 1].low &&
        b.low <= recent[i - 2].low &&
        b.low <= recent[i + 1].low &&
        b.low <= recent[i + 2].low
      ) {
        levels.push(b.low);
      }
    }
  };
  collectSwings(k1h);
  collectSwings(k4h);

  const supportsBelow = levels.filter((l) => l < price * 0.9985).sort((a, b) => b - a);
  const resistsAbove = levels.filter((l) => l > price * 1.0015).sort((a, b) => a - b);

  const fallbackSup = Math.min(...k1h.slice(-24).map((k) => k.low), price * 0.985);
  const fallbackRes = Math.max(...k1h.slice(-24).map((k) => k.high), price * 1.015);

  const nearestSupport = formatPriceSmart(supportsBelow[0] ?? fallbackSup);
  const nearestResistance = formatPriceSmart(resistsAbove[0] ?? fallbackRes);
  const distToSupportPct = price > 0 ? Math.max(0.1, ((price - nearestSupport) / price) * 100) : 1.5;
  const distToResistancePct = price > 0 ? Math.max(0.1, ((nearestResistance - price) / price) * 100) : 1.5;

  const slPct = price > 0 ? Math.max(0.2, (slDist / price) * 100) : 1.0;
  const headroomPct =
    direction === 'LONG'
      ? distToResistancePct
      : direction === 'SHORT'
        ? distToSupportPct
        : Math.min(distToResistancePct, distToSupportPct);
  const srHeadroomRatio = roundTo(headroomPct / slPct, 2);

  return {
    nearestSupport,
    nearestResistance,
    distToSupportPct: roundTo(distToSupportPct, 2),
    distToResistancePct: roundTo(distToResistancePct, 2),
    srHeadroomRatio,
  };
}

function evaluateLossMinShield(params: {
  direction: SignalDirection;
  regime: MarketRegime;
  spreadBps: number;
  vwapZScore: number;
  stochRsiK: number;
  bbPositionPct: number;
  obvSlopePct: number;
  srHeadroomRatio: number;
  atrPct15m: number;
  cfg: AutopilotConfig;
}): LossMinShieldResult {
  const {
    direction,
    regime,
    spreadBps,
    vwapZScore,
    stochRsiK,
    bbPositionPct,
    obvSlopePct,
    srHeadroomRatio,
    atrPct15m,
    cfg,
  } = params;

  const liquidityOk = spreadBps <= cfg.maxSpreadBps;
  const overExtendedLong =
    direction === 'LONG' &&
    (vwapZScore > 2.2 || (stochRsiK > 92 && bbPositionPct > 94));
  const overExtendedShort =
    direction === 'SHORT' &&
    (vwapZScore < -2.2 || (stochRsiK < 8 && bbPositionPct < 6));
  const antiChaseOk = !(overExtendedLong || overExtendedShort);
  const softStretched =
    (direction === 'LONG' && vwapZScore > 1.55) ||
    (direction === 'SHORT' && vwapZScore < -1.55);

  const headroomOk = direction === 'NEUTRAL' || srHeadroomRatio >= 1.1;
  const headroomSoft = direction !== 'NEUTRAL' && srHeadroomRatio >= 1.1 && srHeadroomRatio < 1.55;

  const obvOpposes =
    (direction === 'LONG' && obvSlopePct < -18) ||
    (direction === 'SHORT' && obvSlopePct > 18);
  const volSafe = atrPct15m <= 3.6 && regime !== 'VOLATILE_CHOP';

  const checks: LossMinShieldCheck[] = [
    {
      id: 'lm_spread',
      label: 'Tight Execution Spread',
      passed: liquidityOk,
      detail: `${roundTo(spreadBps, 1)} bps (cap ${cfg.maxSpreadBps} bps)`,
    },
    {
      id: 'lm_chase',
      label: 'Anti-Chasing Mean-Reversion Guard',
      passed: antiChaseOk,
      detail: antiChaseOk
        ? `VWAP z=${roundTo(vwapZScore, 2)} · StochRSI ${roundTo(stochRsiK, 0)}%`
        : `Exhausted chase risk (VWAP z=${roundTo(vwapZScore, 2)}, StochRSI ${roundTo(stochRsiK, 0)}%)`,
    },
    {
      id: 'lm_headroom',
      label: 'Structural S/R Headroom',
      passed: headroomOk,
      detail: `${srHeadroomRatio.toFixed(2)}x stop distance before next key S/R`,
    },
    {
      id: 'lm_obv',
      label: 'OBV Volume Accumulation Flow',
      passed: !obvOpposes,
      detail: `OBV slope ${obvSlopePct >= 0 ? '+' : ''}${roundTo(obvSlopePct, 1)}%`,
    },
    {
      id: 'lm_vol',
      label: 'Volatility & Chop Shield',
      passed: volSafe,
      detail: `ATR ${roundTo(atrPct15m, 2)}% · Regime ${regime.replace('_', ' ')}`,
    },
  ];

  let riskScore = 18;
  if (!liquidityOk) riskScore += 32;
  if (!antiChaseOk) riskScore += 30;
  else if (softStretched) riskScore += 14;
  if (!headroomOk) riskScore += 28;
  else if (headroomSoft) riskScore += 10;
  if (obvOpposes) riskScore += 14;
  if (!volSafe) riskScore += 22;
  riskScore = Math.round(clampNum(riskScore, 5, 98, 25));

  let blockedReason: string | null = null;
  if (cfg.lossMinimizationEnabled) {
    if (!liquidityOk) {
      blockedReason = `Loss-Min Shield: Spread ${roundTo(spreadBps, 1)}bps exceeds ${cfg.maxSpreadBps}bps cap.`;
    } else if (cfg.blockOverextendedEntries && !antiChaseOk) {
      blockedReason = `Loss-Min Shield: Over-extended chase risk (VWAP z=${roundTo(vwapZScore, 2)}, StochRSI ${roundTo(stochRsiK, 0)}%).`;
    } else if (!headroomOk) {
      blockedReason = `Loss-Min Shield: Only ${srHeadroomRatio.toFixed(2)}x room before opposing support/resistance.`;
    }
  }

  let positionScaleFactor = 1.0;
  if (blockedReason) {
    positionScaleFactor = 0;
  } else if (cfg.scaleSizeByAnalysis && (softStretched || headroomSoft || obvOpposes)) {
    positionScaleFactor = 0.65;
  }

  return {
    passed: blockedReason === null,
    riskScore,
    positionScaleFactor,
    blockedReason,
    checks,
  };
}

function classifyTfTrend(klines: LiveKlineItem[]): {
  direction: SignalDirection;
  emaFast: number;
  emaMid: number;
  emaSlow: number;
  slopePct: number;
  rsi: number;
} {
  const closes = klines.map((k) => k.close);
  if (closes.length < 25) {
    const p = closes[closes.length - 1] ?? 0;
    return { direction: 'NEUTRAL', emaFast: p, emaMid: p, emaSlow: p, slopePct: 0, rsi: 50 };
  }
  const e9 = computeEmaSeries(closes, 9);
  const e21 = computeEmaSeries(closes, 21);
  const e55 = computeEmaSeries(closes, Math.min(55, closes.length - 1));
  const last = closes.length - 1;
  const prev3 = Math.max(0, last - 3);
  const emaFast = e9[last];
  const emaMid = e21[last];
  const emaSlow = e55[last];
  const price = closes[last];
  const slopePct = e21[prev3] > 0 ? ((emaMid - e21[prev3]) / e21[prev3]) * 100 : 0;
  const rsi = computeRsi(closes, 14);

  if (price > emaFast && emaFast > emaMid && emaMid >= emaSlow * 0.999 && slopePct > -0.02) {
    return { direction: 'LONG', emaFast, emaMid, emaSlow, slopePct, rsi };
  }
  if (price < emaFast && emaFast < emaMid && emaMid <= emaSlow * 1.001 && slopePct < 0.02) {
    return { direction: 'SHORT', emaFast, emaMid, emaSlow, slopePct, rsi };
  }
  if (price > emaMid && emaMid > emaSlow && rsi >= 52) {
    return { direction: 'LONG', emaFast, emaMid, emaSlow, slopePct, rsi };
  }
  if (price < emaMid && emaMid < emaSlow && rsi <= 48) {
    return { direction: 'SHORT', emaFast, emaMid, emaSlow, slopePct, rsi };
  }
  return { direction: 'NEUTRAL', emaFast, emaMid, emaSlow, slopePct, rsi };
}

// ----------------------------------------------------------------------------
// Persistent Non-Secret State Store
// ----------------------------------------------------------------------------

const DEFAULT_WATCHLIST = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'DOGEUSDT',
];

const DEFAULT_STOCK_WATCHLIST = [
  'NVDA',
  'AAPL',
  'MSFT',
  'GOOGL',
  'AMZN',
  'META',
  'TSLA',
  'AMD',
  'SPY',
  'QQQ',
  'SMH',
  'IBIT',
];

const ALLOWED_STOCK_SET = new Set<string>([
  ...ALLOWED_US_STOCK_SYMBOLS,
  ...ALLOWED_ETF_SYMBOLS,
]);

function createDefaultConfig(): AutopilotConfig {
  return {
    enabled: false,
    executionMode: 'AUTO',
    intervalSec: 180, // 3-minute 24/7 loop (polite on Binance & Yahoo weights)
    marketScope: 'BOTH', // Futures + US Stocks / ETFs (Spot automation suspended)
    symbols: [...DEFAULT_WATCHLIST],
    stockSymbols: [...DEFAULT_STOCK_WATCHLIST],
    scanFullMarketUniverse: true, // Stage-1 scans Binance Futures + US Stocks/ETFs automatically
    lossMinimizationEnabled: true,
    maxSpreadBps: 12,
    blockOverextendedEntries: true,
    scaleSizeByAnalysis: true,
    autoExecuteEntries: true,
    minSignalScore: 62,
    requireFullMtfAlignment: false, // 2/3+ MTF directional consensus qualifies (3/3 gets priority bonus)
    minRiskReward: 1.5,
    minAdx: 13,
    notionalUsdt: 40,
    leverage: 3,
    maxDailyTrades: 16,
    maxConcurrentPositions: 8,
    maxSameDirectionPositions: 4,
    protectCapitalEnabled: true,
    dryRunProtectionOnly: false,
    autoCancelHopelessOrders: true,
    autoCancelReversedOrders: true,
    autoCancelDiverseOrders: true,
    cancelUnlistedSymbols: false, // Allow wide-net scanned pairs while capping maxOpenOrders & duplicates
    maxOpenOrders: 4,
    maxOrderAgeMinutes: 90,
    maxOrderDriftPct: 2.5,
    extremeDriftPct: 4.0,
    autoCloseHopelessPositions: true,
    minRecoveryProbabilityPct: 34,
    maxPositionLossPct: 3.5,
    maxPositionLossUsdt: 35,
    minLossToTriggerUsdt: 1.5,
    minLiquidationBufferPct: 14,
    dailyLossStopUsdt: 120,
    updatedAt: Date.now(),
  };
}

function createEmptyDailyNote(dayKey: string, env: BinanceEnv): DailyExecutionNote {
  const now = Date.now();
  return {
    dayKey,
    timezone: 'Africa/Nairobi (UTC+3)',
    createdAt: now,
    updatedAt: now,
    env,
    metrics: {
      cyclesRun: 0,
      signalsScanned: 0,
      strongSignalsFound: 0,
      ordersExecuted: 0,
      ordersDryRun: 0,
      ordersSkipped: 0,
      ordersCancelledHopeless: 0,
      ordersCancelledReversed: 0,
      ordersCancelledStale: 0,
      ordersCancelledDiverse: 0,
      positionsClosedProtection: 0,
      protectionDryRunFlags: 0,
      notionalDeployedUsdt: 0,
      estimatedRiskProtectedUsdt: 0,
      realizedCutLossUsdt: 0,
      drawdownHaltTriggered: false,
    },
    headline: 'Awaiting first automated scan cycle for today.',
    events: [],
  };
}

interface PersistedState {
  version: 1;
  config: AutopilotConfig;
  dailyNotes: Record<string, DailyExecutionNote>;
  pendingApprovals?: PendingApprovalOrder[];
  stockPositions?: StockAutomatedPosition[];
  stockRealizedPnlUsdt?: number;
}

let config: AutopilotConfig = createDefaultConfig();
let dailyNotes: Record<string, DailyExecutionNote> = {};
let approvalQueue: PendingApprovalOrder[] = [];
let stockPositions: StockAutomatedPosition[] = [];
let stockRealizedPnlUsdt = 0;
let latestSignals: UpgradedStrongSignal[] = [];
let latestScanAnalysis: ScanAnalysisSummary | null = null;
const singlePairAiCache = new Map<string, { analyzedAt: number; result: SinglePairAnalysisResult }>();
let evaluatedOrders: EvaluatedOpenOrder[] = [];
let evaluatedPositions: EvaluatedPosition[] = [];
let lastSweepAt: number | null = null;
let lastAccountSynced = false;
let lastAccountUnrealizedPnlUsdt: number | null = null;
let dailyLossStopBreached = false;

let timerHandle: NodeJS.Timeout | null = null;
let protectionTimerHandle: NodeJS.Timeout | null = null;
let protectionSweepInFlight = false;
let cycleInFlight = false;
let lastCycleAt: number | null = null;
let lastCycleDurationMs: number | null = null;
let nextCycleAt: number | null = null;
let totalCyclesSinceBoot = 0;
let consecutiveErrors = 0;
let lastError: string | null = null;
let degradedPaused = false;
let degradedRetryAt: number | null = null;
let lastSymbolExecutionAt = new Map<string, number>();

const PROTECTION_SWEEP_INTERVAL_MS = 10_000; // 10s dedicated Post-Trade Protection Shield sweeps (+ sub-second WS tick hook)

interface PositionWatermark {
  key: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  peakPrice: number;
  peakPnlUsdt: number;
  peakFavorablePct: number;
  targetTp?: number;
  targetSl?: number;
  openedAt: number;
  lastAutoHealAt: number;
}
const positionWatermarks = new Map<string, PositionWatermark>();

function sanitizeSymbols(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback;
  const allowSet = new Set(DEFAULT_ALLOWED_SYMBOLS.map((s) => s.toUpperCase()));
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const sym = item.trim().toUpperCase();
    if (!SYMBOL_RE.test(sym)) continue;
    if (!allowSet.has(sym)) continue;
    if (!cleaned.includes(sym)) cleaned.push(sym);
    if (cleaned.length >= 12) break;
  }
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeStockSymbols(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback;
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const sym = item.trim().toUpperCase();
    if (!ALLOWED_STOCK_SET.has(sym)) continue;
    if (!cleaned.includes(sym)) cleaned.push(sym);
    if (cleaned.length >= 20) break;
  }
  return cleaned.length > 0 ? cleaned : fallback;
}

function normalizeConfigPatch(base: AutopilotConfig, patch: Partial<AutopilotConfig> & { marketScope?: string }): AutopilotConfig {
  // Automated Spot trading is suspended; migrate any persisted 'SPOT' scope to 'STOCKS'
  const rawScope = String(patch.marketScope ?? '').toUpperCase();
  const scope: AutopilotMarketScope =
    rawScope === 'SPOT'
      ? 'STOCKS'
      : rawScope === 'FUTURES' || rawScope === 'STOCKS' || rawScope === 'BOTH'
        ? (rawScope as AutopilotMarketScope)
        : base.marketScope;
  const policy = getRiskPolicy();
  const maxNotional = Math.max(10, Math.min(1000, policy.maxOrderNotionalUsdt || 500));
  const maxLev = Math.max(1, Math.min(10, policy.maxLeverage || 5));
  const drift = roundTo(clampNum(patch.maxOrderDriftPct, 0.5, 15, base.maxOrderDriftPct), 2);
  const extremeDrift = roundTo(
    clampNum(patch.extremeDriftPct, Math.max(drift + 0.5, 1.5), 25, Math.max(base.extremeDriftPct, drift + 1)),
    2
  );

  const executionMode: ExecutionControlMode =
    patch.executionMode === 'AUTO' ||
    patch.executionMode === 'APPROVED' ||
    patch.executionMode === 'MANUAL'
      ? patch.executionMode
      : typeof patch.autoExecuteEntries === 'boolean' && patch.autoExecuteEntries !== base.autoExecuteEntries
        ? patch.autoExecuteEntries
          ? 'AUTO'
          : base.executionMode === 'AUTO'
            ? 'APPROVED'
            : base.executionMode
        : base.executionMode ?? 'AUTO';

  return {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : base.enabled,
    executionMode,
    intervalSec: Math.round(clampNum(patch.intervalSec, 60, 3600, base.intervalSec)),
    marketScope: scope,
    symbols: patch.symbols !== undefined ? sanitizeSymbols(patch.symbols, base.symbols) : base.symbols,
    stockSymbols:
      patch.stockSymbols !== undefined
        ? sanitizeStockSymbols(patch.stockSymbols, base.stockSymbols)
        : base.stockSymbols,
    scanFullMarketUniverse:
      typeof patch.scanFullMarketUniverse === 'boolean'
        ? patch.scanFullMarketUniverse
        : base.scanFullMarketUniverse,
    lossMinimizationEnabled:
      typeof patch.lossMinimizationEnabled === 'boolean'
        ? patch.lossMinimizationEnabled
        : base.lossMinimizationEnabled,
    maxSpreadBps: Math.round(clampNum(patch.maxSpreadBps, 4, 40, base.maxSpreadBps)),
    blockOverextendedEntries:
      typeof patch.blockOverextendedEntries === 'boolean'
        ? patch.blockOverextendedEntries
        : base.blockOverextendedEntries,
    scaleSizeByAnalysis:
      typeof patch.scaleSizeByAnalysis === 'boolean'
        ? patch.scaleSizeByAnalysis
        : base.scaleSizeByAnalysis,
    autoExecuteEntries: executionMode === 'AUTO',
    minSignalScore: Math.round(clampNum(patch.minSignalScore, 50, 96, base.minSignalScore)),
    requireFullMtfAlignment:
      typeof patch.requireFullMtfAlignment === 'boolean'
        ? patch.requireFullMtfAlignment
        : base.requireFullMtfAlignment,
    minRiskReward: roundTo(clampNum(patch.minRiskReward, 1.1, 5.0, base.minRiskReward), 2),
    minAdx: Math.round(clampNum(patch.minAdx, 8, 45, base.minAdx)),
    notionalUsdt: roundTo(clampNum(patch.notionalUsdt, 10, maxNotional, Math.min(base.notionalUsdt, maxNotional)), 2),
    leverage: Math.round(clampNum(patch.leverage, 1, maxLev, Math.min(base.leverage, maxLev))),
    maxDailyTrades: Math.round(clampNum(patch.maxDailyTrades, 1, 30, base.maxDailyTrades)),
    maxConcurrentPositions: Math.round(
      clampNum(patch.maxConcurrentPositions, 1, 16, base.maxConcurrentPositions)
    ),
    maxSameDirectionPositions: Math.round(
      clampNum(patch.maxSameDirectionPositions, 1, 10, base.maxSameDirectionPositions)
    ),
    protectCapitalEnabled:
      typeof patch.protectCapitalEnabled === 'boolean'
        ? patch.protectCapitalEnabled
        : base.protectCapitalEnabled,
    dryRunProtectionOnly:
      typeof patch.dryRunProtectionOnly === 'boolean'
        ? patch.dryRunProtectionOnly
        : base.dryRunProtectionOnly,
    autoCancelHopelessOrders:
      typeof patch.autoCancelHopelessOrders === 'boolean'
        ? patch.autoCancelHopelessOrders
        : base.autoCancelHopelessOrders,
    autoCancelReversedOrders:
      typeof patch.autoCancelReversedOrders === 'boolean'
        ? patch.autoCancelReversedOrders
        : base.autoCancelReversedOrders,
    autoCancelDiverseOrders:
      typeof patch.autoCancelDiverseOrders === 'boolean'
        ? patch.autoCancelDiverseOrders
        : base.autoCancelDiverseOrders,
    cancelUnlistedSymbols:
      typeof patch.cancelUnlistedSymbols === 'boolean'
        ? patch.cancelUnlistedSymbols
        : base.cancelUnlistedSymbols,
    maxOpenOrders: Math.round(clampNum(patch.maxOpenOrders, 1, 12, base.maxOpenOrders)),
    maxOrderAgeMinutes: Math.round(clampNum(patch.maxOrderAgeMinutes, 10, 1440, base.maxOrderAgeMinutes)),
    maxOrderDriftPct: drift,
    extremeDriftPct: extremeDrift,
    autoCloseHopelessPositions:
      typeof patch.autoCloseHopelessPositions === 'boolean'
        ? patch.autoCloseHopelessPositions
        : base.autoCloseHopelessPositions,
    minRecoveryProbabilityPct: Math.round(
      clampNum(patch.minRecoveryProbabilityPct, 15, 70, base.minRecoveryProbabilityPct)
    ),
    maxPositionLossPct: roundTo(clampNum(patch.maxPositionLossPct, 1.0, 20, base.maxPositionLossPct), 2),
    maxPositionLossUsdt: roundTo(
      clampNum(patch.maxPositionLossUsdt, 5, 1000, base.maxPositionLossUsdt),
      2
    ),
    minLossToTriggerUsdt: roundTo(
      clampNum(patch.minLossToTriggerUsdt, 0.25, 100, base.minLossToTriggerUsdt),
      2
    ),
    minLiquidationBufferPct: roundTo(
      clampNum(patch.minLiquidationBufferPct, 5, 50, base.minLiquidationBufferPct),
      1
    ),
    dailyLossStopUsdt: roundTo(clampNum(patch.dailyLossStopUsdt, 10, 2500, base.dailyLossStopUsdt), 2),
    updatedAt: Date.now(),
  };
}

function pruneOldNotes(): void {
  const keys = Object.keys(dailyNotes).sort().reverse();
  if (keys.length <= MAX_DAILY_NOTES) return;
  for (const oldKey of keys.slice(MAX_DAILY_NOTES)) {
    delete dailyNotes[oldKey];
  }
}

function saveStateToDisk(): void {
  try {
    // Hardened path check (no user-controlled segments)
    if (!STATE_FILE.startsWith(STATE_DIR + path.sep)) return;
    fs.mkdirSync(STATE_DIR, { recursive: true });
    pruneOldNotes();
    const payload: PersistedState = {
      version: 1,
      config,
      dailyNotes,
      pendingApprovals: approvalQueue.slice(0, 40),
      stockPositions: stockPositions.slice(0, 20),
      stockRealizedPnlUsdt: roundTo(stockRealizedPnlUsdt, 2),
    };
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, STATE_FILE);
  } catch {
    // Non-fatal: continue smoothly in memory if filesystem is read-only
  }
}

function loadStateFromDisk(): void {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    if (parsed && parsed.version === 1) {
      if (parsed.config && typeof parsed.config === 'object') {
        config = normalizeConfigPatch(createDefaultConfig(), parsed.config);
        // Smooth one-time upgrade for legacy tight defaults (4/2 -> 8/4) so Stocks & Futures have room to breathe
        const rawCfg = parsed.config as Partial<AutopilotConfig>;
        if (rawCfg.maxConcurrentPositions === 4 && rawCfg.maxSameDirectionPositions === 2) {
          config.maxConcurrentPositions = 8;
          config.maxSameDirectionPositions = 4;
          if (config.maxDailyTrades === 12) config.maxDailyTrades = 16;
        }
      }
      if (parsed.dailyNotes && typeof parsed.dailyNotes === 'object') {
        dailyNotes = {};
        for (const [k, v] of Object.entries(parsed.dailyNotes)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v && typeof v === 'object') {
            dailyNotes[k] = v as DailyExecutionNote;
          }
        }
        pruneOldNotes();
      }
      if (Array.isArray(parsed.pendingApprovals)) {
        approvalQueue = parsed.pendingApprovals
          .filter((a): a is PendingApprovalOrder =>
            Boolean(
              a &&
                typeof a.id === 'string' &&
                typeof a.symbol === 'string' &&
                (a.market === 'FUTURES' || a.market === 'STOCKS')
            )
          )
          .slice(0, 40);
      }
      if (Array.isArray(parsed.stockPositions)) {
        stockPositions = parsed.stockPositions
          .filter((p): p is StockAutomatedPosition =>
            Boolean(p && typeof p.id === 'string' && typeof p.symbol === 'string' && ALLOWED_STOCK_SET.has(p.symbol))
          )
          .map((p) => {
            const lev = typeof p.leverage === 'number' && p.leverage >= 1 ? p.leverage : 1;
            const margin =
              typeof p.marginUsdt === 'number' && p.marginUsdt > 0
                ? p.marginUsdt
                : roundTo(p.notionalUsdt / lev, 2);
            const posSide: 'LONG' | 'SHORT' = p.side === 'SHORT' ? 'SHORT' : 'LONG';
            return {
              ...p,
              side: posSide,
              leverage: lev,
              marginUsdt: margin,
            };
          })
          .slice(0, 20);
      }
      if (typeof parsed.stockRealizedPnlUsdt === 'number' && Number.isFinite(parsed.stockRealizedPnlUsdt)) {
        stockRealizedPnlUsdt = roundTo(parsed.stockRealizedPnlUsdt, 2);
      }
    }
  } catch {
    config = createDefaultConfig();
    dailyNotes = {};
    approvalQueue = [];
    stockPositions = [];
    stockRealizedPnlUsdt = 0;
  }
}

function pruneExpiredApprovals(): void {
  const now = Date.now();
  for (const item of approvalQueue) {
    if (item.status === 'PENDING' && item.expiresAt <= now) {
      item.status = 'EXPIRED';
      item.resolvedAt = now;
      item.resolutionNote = 'Expired after 2h without operator approval.';
    }
  }
  if (approvalQueue.length > 40) {
    approvalQueue = approvalQueue.slice(0, 40);
  }
}

function getOrCreateTodayNote(): DailyExecutionNote {
  const dayKey = getEatDayKey();
  const env = getEnvConfig().env;
  if (!dailyNotes[dayKey]) {
    dailyNotes[dayKey] = createEmptyDailyNote(dayKey, env);
    pruneOldNotes();
  }
  dailyNotes[dayKey].env = env;
  return dailyNotes[dayKey];
}

function updateNoteHeadline(note: DailyExecutionNote): void {
  const m = note.metrics;
  const cancelledTotal =
    m.ordersCancelledHopeless +
    m.ordersCancelledReversed +
    m.ordersCancelledStale +
    m.ordersCancelledDiverse;
  const parts: string[] = [
    `${m.cyclesRun} cycle${m.cyclesRun === 1 ? '' : 's'}`,
    `${m.strongSignalsFound} strong signal${m.strongSignalsFound === 1 ? '' : 's'}`,
    `${m.ordersExecuted} auto-executed`,
  ];
  if (cancelledTotal > 0) {
    parts.push(`${cancelledTotal} weak/diverse order${cancelledTotal === 1 ? '' : 's'} cancelled`);
  }
  if (m.positionsClosedProtection > 0) {
    parts.push(`${m.positionsClosedProtection} unstable position${m.positionsClosedProtection === 1 ? '' : 's'} protected`);
  }
  if (m.drawdownHaltTriggered) {
    parts.push('DAILY DRAWDOWN GUARD ACTIVE');
  }
  note.headline = parts.join(' · ');
  note.updatedAt = Date.now();
}

function appendDailyEvent(
  event: Omit<DailyNoteEvent, 'id' | 'timestamp' | 'timeEat'>
): DailyNoteEvent {
  const note = getOrCreateTodayNote();
  const ts = Date.now();
  const full: DailyNoteEvent = {
    id: uid('ev'),
    timestamp: ts,
    timeEat: formatEatTime(ts),
    ...event,
  };
  note.events.unshift(full);
  if (note.events.length > MAX_EVENTS_PER_DAY) {
    note.events.length = MAX_EVENTS_PER_DAY;
  }
  updateNoteHeadline(note);
  return full;
}

// ----------------------------------------------------------------------------
// Upgraded Multi-Timeframe Strong Signal Analyzer
// ----------------------------------------------------------------------------

function equityCandlesToKlines(candles: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }>): LiveKlineItem[] {
  return candles.map((c) => ({
    time: c.time,
    closeTime: c.time + 15 * 60_000 - 1,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    quoteVolume: c.close * c.volume,
    tradesCount: 0,
  }));
}

function buildStockBuySellGuide(params: {
  symbol: string;
  assetClass: 'STOCK' | 'ETF';
  price: number;
  swingAtr: number;
  ema21Mid: number;
  vwap: number;
  vwapZScore: number;
  rsi15: number;
  rsi1h: number;
  nearestSupport: number;
  nearestResistance: number;
  direction: SignalDirection;
  alignedCount: number;
}): StockBuySellGuide {
  const {
    symbol,
    assetClass,
    price,
    swingAtr,
    ema21Mid,
    vwap,
    vwapZScore,
    rsi15,
    rsi1h,
    nearestSupport,
    nearestResistance,
    direction,
    alignedCount,
  } = params;

  const valueAnchor = Math.min(
    price,
    Math.max(nearestSupport * 1.002, ((ema21Mid > 0 ? ema21Mid : price) + (vwap > 0 ? vwap : price)) / 2)
  );
  const rawLow = Math.min(nearestSupport, valueAnchor - 0.55 * swingAtr);
  const buyZoneLow = roundTo(Math.max(price * 0.85, rawLow), 2);
  const rawHigh = Math.max(buyZoneLow * 1.004, Math.min(price * 1.004, valueAnchor + 0.35 * swingAtr));
  const buyZoneHigh = roundTo(rawHigh, 2);
  const idealBuyPrice = roundTo((buyZoneLow + buyZoneHigh) / 2, 2);

  const rawStop = Math.min(buyZoneLow - 0.9 * swingAtr, nearestSupport - 0.5 * swingAtr);
  const stopLoss = roundTo(Math.max(price * 0.8, Math.min(buyZoneLow * 0.992, rawStop)), 2);

  const riskDist = Math.max(price * 0.008, idealBuyPrice - stopLoss);
  const sellTarget1 = roundTo(
    Math.max(price * 1.01, nearestResistance * 0.996, idealBuyPrice + 1.55 * riskDist),
    2
  );
  const sellTarget2 = roundTo(
    Math.max(sellTarget1 * 1.008, idealBuyPrice + 2.55 * riskDist),
    2
  );

  let actionNow: StockBuySellGuide['actionNow'] = 'WAIT_PULLBACK';
  let actionLabel = `WAIT PULLBACK TO $${buyZoneLow.toFixed(2)}–$${buyZoneHigh.toFixed(2)}`;

  if (price >= sellTarget2 * 0.994 || (rsi15 >= 75 && vwapZScore >= 2.0)) {
    actionNow = 'TAKE_PROFIT';
    actionLabel = `TAKE PROFIT / SELL NEAR $${sellTarget2.toFixed(2)}`;
  } else if (price >= sellTarget1 * 0.994 || (rsi15 >= 69 && vwapZScore >= 1.55)) {
    actionNow = 'SELL_ZONE';
    actionLabel = `SELL / TRIM INTO RESISTANCE ($${sellTarget1.toFixed(2)}–$${sellTarget2.toFixed(2)})`;
  } else if (direction === 'SHORT' && alignedCount >= 2 && rsi1h < 44) {
    actionNow = 'AVOID';
    actionLabel = `BEARISH TREND — WAIT SUPPORT $${buyZoneLow.toFixed(2)} OR SELL RALLIES`;
  } else if (price <= buyZoneHigh * 1.006 && price >= stopLoss * 1.004) {
    actionNow = 'BUY_ZONE';
    actionLabel = `BUY ZONE ACTIVE ($${buyZoneLow.toFixed(2)}–$${buyZoneHigh.toFixed(2)})`;
  }

  const upsideToSell1Pct = price > 0 ? roundTo(((sellTarget1 - price) / price) * 100, 2) : 0;
  const upsideToSell2Pct = price > 0 ? roundTo(((sellTarget2 - price) / price) * 100, 2) : 0;
  const downsideToStopPct = price > 0 ? roundTo(Math.max(0.2, ((price - stopLoss) / price) * 100), 2) : 0;
  const pullbackPctFromNow =
    price > buyZoneHigh && price > 0 ? roundTo(((price - idealBuyPrice) / price) * 100, 2) : 0;
  const bStocksTicker = BINANCE_BSTOCKS_ELIGIBLE.has(symbol) ? `b${symbol}` : null;

  const summary = `Buy $${buyZoneLow.toFixed(2)}–$${buyZoneHigh.toFixed(2)} (ideal $${idealBuyPrice.toFixed(2)}) · Sell T1 $${sellTarget1.toFixed(2)} (+${upsideToSell1Pct}%) / T2 $${sellTarget2.toFixed(2)} (+${upsideToSell2Pct}%) · Stop $${stopLoss.toFixed(2)}`;

  return {
    assetClass,
    actionNow,
    actionLabel,
    buyZoneLow,
    buyZoneHigh,
    idealBuyPrice,
    sellTarget1,
    sellTarget2,
    stopLoss,
    upsideToSell1Pct,
    upsideToSell2Pct,
    downsideToStopPct,
    pullbackPctFromNow,
    bStocksTicker,
    summary,
  };
}

async function analyzeStockStrongSignal(
  symbol: string,
  quote: LiveEquityQuoteItem | undefined,
  cfg: AutopilotConfig
): Promise<UpgradedStrongSignal | null> {
  const [c15Res, c1hRes, c1dRes] = await Promise.all([
    fetchLiveEquityChart(symbol, '15m'),
    fetchLiveEquityChart(symbol, '1h'),
    fetchLiveEquityChart(symbol, '1d'),
  ]);
  if (!c15Res.ok || !c1hRes.ok || !c1dRes.ok) return null;

  const k15 = equityCandlesToKlines(c15Res.candles);
  const k1h = equityCandlesToKlines(c1hRes.candles);
  const k1d = equityCandlesToKlines(c1dRes.candles);
  if (k15.length < 24 || k1h.length < 24 || k1d.length < 20) return null;

  const price =
    quote && Number.isFinite(quote.price) && quote.price > 0
      ? quote.price
      : k15[k15.length - 1].close;
  if (!Number.isFinite(price) || price <= 0) return null;

  const t15 = classifyTfTrend(k15);
  const t1h = classifyTfTrend(k1h);
  const t1d = classifyTfTrend(k1d);

  const bullCount =
    (t15.direction === 'LONG' ? 1 : 0) +
    (t1h.direction === 'LONG' ? 1 : 0) +
    (t1d.direction === 'LONG' ? 1 : 0);
  const bearCount =
    (t15.direction === 'SHORT' ? 1 : 0) +
    (t1h.direction === 'SHORT' ? 1 : 0) +
    (t1d.direction === 'SHORT' ? 1 : 0);

  let direction: SignalDirection = 'NEUTRAL';
  let alignedCount = 0;
  if (bullCount >= 2 && bullCount > bearCount) {
    direction = 'LONG';
    alignedCount = bullCount;
  } else if (bearCount >= 2 && bearCount > bullCount) {
    direction = 'SHORT';
    alignedCount = bearCount;
  } else if (t1d.direction !== 'NEUTRAL') {
    direction = t1d.direction;
    alignedCount = 1;
  } else if (t1h.direction !== 'NEUTRAL') {
    direction = t1h.direction;
    alignedCount = 1;
  }

  const closes15 = k15.map((k) => k.close);
  const closes1h = k1h.map((k) => k.close);
  const vols15 = k15.map((k) => k.volume);

  const ema200Series = computeEmaSeries(closes1h, Math.min(200, closes1h.length));
  const ema200Val = ema200Series[ema200Series.length - 1] ?? price;
  const ema200DistPct = ema200Val > 0 ? ((price - ema200Val) / ema200Val) * 100 : 0;

  const macd15 = computeMacd(closes15);
  const stochRsi = computeStochRsi(closes15, 14, 14);
  const bb = computeBollingerBands(closes15, 20, 2);
  const obvSlopePct = computeObvSlopePct(k15, 16);

  const atr15 = Math.max(computeAtr(k15, 14), price * 0.0018);
  const atr1h = Math.max(computeAtr(k1h, 14), price * 0.0035);
  const atrPct15 = price > 0 ? (atr15 / price) * 100 : 0;
  const { adx: adx1h, plusDi, minusDi } = computeAdx(k1h, 14);
  const avgVol20 = computeSma(vols15.slice(0, -1), 20);
  const curVol = vols15[vols15.length - 1] ?? 0;
  const prevVol = vols15[vols15.length - 2] ?? curVol;
  const effectiveVol = Math.max(curVol, prevVol);
  const volumeRatio15m = avgVol20 > 0 ? effectiveVol / avgVol20 : 1;
  const { vwap, zScore: vwapZScore } = computeVwapWithZ(k15, 24);
  const vwapDistancePct = vwap > 0 ? ((price - vwap) / vwap) * 100 : 0;

  // Live US Equities top-of-book spread proxy + candle pressure imbalance
  const usSess = computeMarketSessions().find((s) => s.id === 'us');
  const spreadBps = usSess?.status === 'OPEN' ? 2.5 : 4.8;
  const pressureBars = k15.slice(-8);
  let buyPressure = 0;
  let totalRange = 0;
  for (const bar of pressureBars) {
    const rng = Math.max(bar.high - bar.low, 1e-6);
    totalRange += rng;
    buyPressure += bar.close - bar.open;
  }
  const bookImbalancePct = totalRange > 0 ? clampNum((buyPressure / totalRange) * 45, -40, 40, 0) : 0;

  let regime: MarketRegime = 'RANGING';
  if (atrPct15 > 2.4 && adx1h < 20) regime = 'VOLATILE_CHOP';
  else if (adx1h >= 25 && alignedCount === 3) regime = 'STRONG_TREND';
  else if (adx1h >= 18) regime = 'TRENDING';

  const swingAtr = Math.max(atr15 * 1.4, atr1h * 0.75, price * 0.0055);
  const srLevels = computeSupportResistance(k1h, k1d, price, direction, swingAtr);
  const assetClass: 'STOCK' | 'ETF' =
    quote?.assetClass ?? ((ALLOWED_ETF_SYMBOLS as readonly string[]).includes(symbol) ? 'ETF' : 'STOCK');

  const buySellGuide = buildStockBuySellGuide({
    symbol,
    assetClass,
    price,
    swingAtr,
    ema21Mid: t1h.emaMid,
    vwap,
    vwapZScore,
    rsi15: t15.rsi,
    rsi1h: t1h.rsi,
    nearestSupport: srLevels.nearestSupport,
    nearestResistance: srLevels.nearestResistance,
    direction,
    alignedCount,
  });

  // Full bidirectional Futures-grade SL / TP1 / TP2 levels
  const isShort = direction === 'SHORT';
  const stopLoss = isShort
    ? formatPriceSmart(Math.max(srLevels.nearestResistance * 1.003, price + swingAtr * 1.45))
    : formatPriceSmart(Math.min(srLevels.nearestSupport * 0.997, buySellGuide.stopLoss, price - swingAtr * 1.45));
  const riskDist = Math.max(price * 0.004, Math.abs(price - stopLoss));
  const takeProfit1 = isShort
    ? formatPriceSmart(Math.min(srLevels.nearestSupport * 1.003, price - 1.55 * riskDist))
    : formatPriceSmart(Math.max(buySellGuide.sellTarget1, price + 1.55 * riskDist));
  const takeProfit2 = isShort
    ? formatPriceSmart(Math.min(takeProfit1 * 0.994, price - 2.55 * riskDist))
    : formatPriceSmart(Math.max(buySellGuide.sellTarget2, takeProfit1 * 1.006, price + 2.55 * riskDist));
  const rewardDist = Math.abs(takeProfit2 - price);
  const riskReward = riskDist > 0 ? roundTo(rewardDist / riskDist, 2) : 0;

  const lossMinShield = evaluateLossMinShield({
    direction,
    regime,
    spreadBps,
    vwapZScore,
    stochRsiK: stochRsi.k,
    bbPositionPct: bb.positionPct,
    obvSlopePct,
    srHeadroomRatio: Math.max(srLevels.srHeadroomRatio, riskReward),
    atrPct15m: atrPct15,
    cfg,
  });

  const macdSlopeUp = macd15.hist > macd15.prevHist;
  const macdAligned =
    direction === 'LONG'
      ? macd15.hist > 0 && macdSlopeUp
      : direction === 'SHORT'
        ? macd15.hist < 0 && !macdSlopeUp
        : false;
  const macdPartial =
    direction === 'LONG'
      ? macd15.hist > 0 || macdSlopeUp
      : direction === 'SHORT'
        ? macd15.hist < 0 || !macdSlopeUp
        : false;

  const rsiHealthy =
    direction === 'LONG'
      ? t15.rsi >= 36 && t15.rsi <= 72 && t1h.rsi <= 72 && stochRsi.k <= 90
      : direction === 'SHORT'
        ? t15.rsi >= 28 && t15.rsi <= 64 && t1h.rsi >= 28 && stochRsi.k >= 10
        : false;
  const rsiPartial = t15.rsi >= 28 && t15.rsi <= 74 && t1h.rsi >= 30 && t1h.rsi <= 74;

  const adxPassed =
    adx1h >= cfg.minAdx &&
    (direction === 'LONG' ? plusDi >= minusDi * 0.92 : direction === 'SHORT' ? minusDi >= plusDi * 0.92 : false);
  const volPassed =
    volumeRatio15m >= 0.95 &&
    (direction === 'LONG' ? obvSlopePct >= -8 : direction === 'SHORT' ? obvSlopePct <= 8 : false);
  const vwapPassed =
    direction === 'LONG'
      ? vwapDistancePct >= -1.2 && vwapDistancePct <= 1.8 && vwapZScore <= 2.1
      : direction === 'SHORT'
        ? vwapDistancePct <= 1.2 && vwapDistancePct >= -1.8 && vwapZScore >= -2.1
        : false;
  const structurePassed = srLevels.srHeadroomRatio >= 1.15;
  const bookPassed =
    spreadBps <= cfg.maxSpreadBps &&
    (direction === 'LONG' ? bookImbalancePct >= -15 : direction === 'SHORT' ? bookImbalancePct <= 15 : false);

  const gates: SignalGateResult[] = [
    {
      id: 'mtf_ribbon',
      label: '3-Timeframe EMA Ribbon (15m / 1h / 1d)',
      passed: alignedCount === 3 && direction !== 'NEUTRAL',
      weight: 26,
      detail: `15m ${t15.direction} · 1h ${t1h.direction} · 1d ${t1d.direction} (${alignedCount}/3) · EMA200 ${ema200DistPct >= 0 ? '+' : ''}${roundTo(ema200DistPct, 2)}%`,
    },
    {
      id: 'adx_trend',
      label: 'ADX Trend Strength & DI Bias',
      passed: adxPassed,
      weight: 16,
      detail: `ADX(14) ${roundTo(adx1h, 1)} (min ${cfg.minAdx}) · +DI ${roundTo(plusDi, 1)} / -DI ${roundTo(minusDi, 1)}`,
    },
    {
      id: 'macd_momentum',
      label: 'MACD Momentum Acceleration',
      passed: macdAligned,
      weight: 13,
      detail: `Hist ${roundTo(macd15.hist, 4)} · slope ${macdSlopeUp ? 'rising' : 'falling'} · BB Pos ${roundTo(bb.positionPct, 0)}%`,
    },
    {
      id: 'rsi_zone',
      label: 'RSI + StochRSI Exhaustion Zone',
      passed: rsiHealthy,
      weight: 12,
      detail: `15m/1h RSI ${roundTo(t15.rsi, 1)}/${roundTo(t1h.rsi, 1)} · StochRSI ${roundTo(stochRsi.k, 0)}`,
    },
    {
      id: 'volume_confirm',
      label: 'Equity Volume & OBV Flow Confirmation',
      passed: volPassed,
      weight: 10,
      detail: `${roundTo(volumeRatio15m, 2)}x vol · OBV slope ${obvSlopePct >= 0 ? '+' : ''}${roundTo(obvSlopePct, 1)}%`,
    },
    {
      id: 'vwap_location',
      label: 'VWAP Entry Location (Z-Score)',
      passed: vwapPassed,
      weight: 9,
      detail: `${vwapDistancePct >= 0 ? '+' : ''}${roundTo(vwapDistancePct, 2)}% VWAP (z=${roundTo(vwapZScore, 2)})`,
    },
    {
      id: 'structure_candle',
      label: 'Price Structure & S/R Headroom',
      passed: structurePassed,
      weight: 7,
      detail: `Headroom ${srLevels.srHeadroomRatio.toFixed(2)}x SL · T1 $${takeProfit1} / T2 $${takeProfit2}`,
    },
    {
      id: 'liquidity_funding',
      label: 'Equity Liquidity & Cash Spread',
      passed: bookPassed,
      weight: 7,
      detail: `Est spread ${roundTo(spreadBps, 1)} bps · ${assetClass} (${usSess?.status ?? 'LIVE'})`,
    },
  ];

  let score = 0;
  for (const g of gates) {
    if (g.passed) score += g.weight;
    else if (g.id === 'mtf_ribbon' && alignedCount === 2 && direction !== 'NEUTRAL') score += 20;
    else if (g.id === 'macd_momentum' && macdPartial) score += 7;
    else if (g.id === 'adx_trend' && adx1h >= cfg.minAdx * 0.85) score += 9;
    else if (g.id === 'rsi_zone' && rsiPartial) score += 6;
    else if (g.id === 'volume_confirm' && volumeRatio15m >= 0.75) score += 6;
  }
  if (regime === 'VOLATILE_CHOP') score = Math.max(0, score - 14);
  if (!lossMinShield.passed) score = Math.max(0, score - 12);
  if (direction === 'NEUTRAL') score = Math.min(score, 42);
  score = Math.round(clampNum(score, 0, 100, 0));

  const grade: SignalGrade =
    direction === 'NEUTRAL'
      ? 'NO_TRADE'
      : score >= 80 && alignedCount >= 2 && lossMinShield.passed
        ? 'A+ STRONG'
        : score >= 66
          ? 'A HIGH'
          : score >= 54
            ? 'B MODERATE'
            : score >= 42
              ? 'C WEAK'
              : 'NO_TRADE';

  let stab = 50;
  if (alignedCount === 3) stab += 18;
  else if (alignedCount === 2) stab += 8;
  else stab -= 12;
  if (adxPassed) stab += 10;
  if (rsiHealthy) stab += 8;
  if (macdAligned) stab += 7;
  if (srLevels.srHeadroomRatio >= 1.5) stab += 6;
  else if (srLevels.srHeadroomRatio < 1.1) stab -= 12;
  if (regime === 'VOLATILE_CHOP') stab -= 18;
  if (atrPct15 > 1.8) stab -= 8;
  const stabilizationProbabilityPct = Math.round(clampNum(stab, 8, 95, 50));

  let skipReason: string | null = null;
  if (direction === 'NEUTRAL') {
    skipReason = 'No clear directional bias across 15m/1h/1d timeframes.';
  } else if (regime === 'VOLATILE_CHOP') {
    skipReason = 'Blocked by regime filter (volatile chop).';
  } else if (cfg.lossMinimizationEnabled && lossMinShield.blockedReason) {
    skipReason = lossMinShield.blockedReason;
  } else if (cfg.requireFullMtfAlignment && alignedCount < 3) {
    skipReason = `Requires 3/3 MTF alignment (currently ${alignedCount}/3).`;
  } else if (score < cfg.minSignalScore) {
    skipReason = `Score ${score}/100 below strong-signal threshold (${cfg.minSignalScore}).`;
  } else if (riskReward < cfg.minRiskReward) {
    skipReason = `R:R ${riskReward}:1 below minimum ${cfg.minRiskReward}:1.`;
  }

  const mtfLabel =
    direction === 'NEUTRAL'
      ? 'MIXED'
      : `${alignedCount}/3 ${direction === 'LONG' ? 'BULL' : 'BEAR'}`;

  const qualifiedForAutoExec = skipReason === null && direction !== 'NEUTRAL';
  const recommendedNotionalUsdt = qualifiedForAutoExec
    ? Math.max(10, roundTo(cfg.notionalUsdt * lossMinShield.positionScaleFactor, 2))
    : 0;

  const summary = qualifiedForAutoExec
    ? `${grade} ${direction} · Entry $${formatPriceSmart(price)} · SL $${stopLoss} · TP1 $${takeProfit1} / TP2 $${takeProfit2} · R:R ${riskReward}:1`
    : `${direction} ${score}/100 · ${skipReason ?? buySellGuide.actionLabel}`;

  const technicalDiagnosis: SignalTechnicalDiagnosis = {
    trendNote: `15m ${t15.direction} / 1h ${t1h.direction} / 1d ${t1d.direction} (${alignedCount}/3) · EMA200 ${ema200DistPct >= 0 ? '+' : ''}${roundTo(ema200DistPct, 2)}% · ADX ${roundTo(adx1h, 1)}.`,
    momentumNote: `RSI ${roundTo(t15.rsi, 1)}/${roundTo(t1h.rsi, 1)} · StochRSI ${roundTo(stochRsi.k, 0)} · MACD ${macdSlopeUp ? 'rising' : 'falling'} · BB ${roundTo(bb.widthPct, 2)}%.`,
    liquidityNote: `VWAP ${vwapDistancePct >= 0 ? '+' : ''}${roundTo(vwapDistancePct, 2)}% (z=${roundTo(vwapZScore, 2)}) · Sup $${srLevels.nearestSupport} / Res $${srLevels.nearestResistance} · Spread ${roundTo(spreadBps, 1)} bps.`,
    invalidationNote: `Stop $${stopLoss} · TP1 $${takeProfit1} (BE trail) · TP2 $${takeProfit2} · R:R ${riskReward}:1.`,
    edgeVerdict: qualifiedForAutoExec
      ? `${direction} AUTOMATION READY (${grade}) · Stab ${stabilizationProbabilityPct}% · R:R ${riskReward}:1`
      : `Standby: ${skipReason ?? 'Filtering'}`,
  };

  return {
    id: `sig-STOCKS-${symbol}-${Date.now().toString(36)}`,
    symbol,
    market: 'STOCKS',
    evaluatedAt: Date.now(),
    inWatchlist: cfg.stockSymbols.includes(symbol),
    quoteVolume24h: quote?.volume24h ? quote.volume24h * price : undefined,
    direction,
    score,
    grade,
    regime,
    stabilizationProbabilityPct,
    mtfBias: {
      tf15m: t15.direction,
      tf1h: t1h.direction,
      tf4h: t1d.direction,
      tfLabels: ['15m', '1h', '1d'],
      alignedCount,
      label: mtfLabel,
    },
    metrics: {
      price: formatPriceSmart(price),
      ema9_15m: formatPriceSmart(t15.emaFast),
      ema21_15m: formatPriceSmart(t15.emaMid),
      ema55_15m: formatPriceSmart(t15.emaSlow),
      ema200DistPct: roundTo(ema200DistPct, 2),
      rsi15m: roundTo(t15.rsi, 1),
      rsi1h: roundTo(t1h.rsi, 1),
      stochRsiK: roundTo(stochRsi.k, 1),
      stochRsiD: roundTo(stochRsi.d, 1),
      adx1h: roundTo(adx1h, 1),
      plusDi1h: roundTo(plusDi, 1),
      minusDi1h: roundTo(minusDi, 1),
      atr15m: formatPriceSmart(atr15),
      atrPct15m: roundTo(atrPct15, 2),
      macdHist15m: roundTo(macd15.hist, 5),
      macdSlopeUp,
      bbWidthPct: roundTo(bb.widthPct, 2),
      bbPositionPct: roundTo(bb.positionPct, 1),
      bbSqueeze: bb.squeeze,
      volumeRatio15m: roundTo(volumeRatio15m, 2),
      obvSlopePct: roundTo(obvSlopePct, 1),
      vwapDistancePct: roundTo(vwapDistancePct, 2),
      vwapZScore: roundTo(vwapZScore, 2),
      nearestSupport: srLevels.nearestSupport,
      nearestResistance: srLevels.nearestResistance,
      distToSupportPct: srLevels.distToSupportPct,
      distToResistancePct: srLevels.distToResistancePct,
      srHeadroomRatio: srLevels.srHeadroomRatio,
      spreadBps: roundTo(spreadBps, 1),
      bookImbalancePct: roundTo(bookImbalancePct, 1),
      fundingRatePct: null,
    },
    levels: {
      entry: formatPriceSmart(price),
      stopLoss,
      takeProfit1,
      takeProfit2,
      riskReward,
    },
    buySellGuide,
    gates,
    lossMinShield,
    recommendedNotionalUsdt,
    technicalDiagnosis,
    summary,
    qualifiedForAutoExec,
    skipReason,
  };
}

async function analyzeSymbolStrongSignal(
  symbol: string,
  market: 'FUTURES',
  fundingMap: Map<string, LiveFuturesMetricItem>,
  cfg: AutopilotConfig,
  universeMeta?: UniverseScanCandidate
): Promise<UpgradedStrongSignal | null> {
  const [k15Res, k1hRes, k4hRes, bookRes] = await Promise.all([
    fetchLiveKlines(market, symbol, '15m', 80),
    fetchLiveKlines(market, symbol, '1h', 200),
    fetchLiveKlines(market, symbol, '4h', 70),
    fetchLiveOrderBook(market, symbol, 10),
  ]);

  if (!k15Res.ok || !k1hRes.ok || !k4hRes.ok) return null;
  const k15 = k15Res.klines;
  const k1h = k1hRes.klines;
  const k4h = k4hRes.klines;
  if (k15.length < 30 || k1h.length < 30 || k4h.length < 20) return null;

  const subTick = collectSubSecondTicker(symbol);
  const price =
    subTick && subTick.freshAgeMs <= 2_500 && subTick.price > 0
      ? subTick.price
      : k15[k15.length - 1].close;
  if (!Number.isFinite(price) || price <= 0) return null;

  const t15 = classifyTfTrend(k15);
  const t1h = classifyTfTrend(k1h);
  const t4h = classifyTfTrend(k4h);

  const bullCount =
    (t15.direction === 'LONG' ? 1 : 0) +
    (t1h.direction === 'LONG' ? 1 : 0) +
    (t4h.direction === 'LONG' ? 1 : 0);
  const bearCount =
    (t15.direction === 'SHORT' ? 1 : 0) +
    (t1h.direction === 'SHORT' ? 1 : 0) +
    (t4h.direction === 'SHORT' ? 1 : 0);

  let direction: SignalDirection = 'NEUTRAL';
  let alignedCount = 0;
  if (bullCount >= 2 && bullCount > bearCount) {
    direction = 'LONG';
    alignedCount = bullCount;
  } else if (bearCount >= 2 && bearCount > bullCount) {
    direction = 'SHORT';
    alignedCount = bearCount;
  } else if (t1h.direction !== 'NEUTRAL') {
    direction = t1h.direction;
    alignedCount = 1;
  }

  const spotShortBlocked = false;

  const closes15 = k15.map((k) => k.close);
  const closes1h = k1h.map((k) => k.close);
  const vols15 = k15.map((k) => k.volume);

  const ema200Series = computeEmaSeries(closes1h, Math.min(200, closes1h.length));
  const ema200Val = ema200Series[ema200Series.length - 1] ?? price;
  const ema200DistPct = ema200Val > 0 ? ((price - ema200Val) / ema200Val) * 100 : 0;

  const macd15 = computeMacd(closes15);
  const stochRsi = computeStochRsi(closes15, 14, 14);
  const bb = computeBollingerBands(closes15, 20, 2);
  const obvSlopePct = computeObvSlopePct(k15, 16);

  const atr15 = computeAtr(k15, 14);
  const atrPct15 = price > 0 ? (atr15 / price) * 100 : 0;
  const { adx: adx1h, plusDi, minusDi } = computeAdx(k1h, 14);
  const avgVol20 = computeSma(vols15.slice(0, -1), 20);
  const curVol = vols15[vols15.length - 1] ?? 0;
  const prevVol = vols15[vols15.length - 2] ?? curVol;
  const effectiveVol = Math.max(curVol, prevVol);
  const volumeRatio15m = avgVol20 > 0 ? effectiveVol / avgVol20 : 1;
  const { vwap, zScore: vwapZScore } = computeVwapWithZ(k15, 24);
  const vwapDistancePct = vwap > 0 ? ((price - vwap) / vwap) * 100 : 0;

  // Orderbook depth imbalance & spread (fuses sub-second bookTicker spread when fresher)
  let spreadBps = subTick?.spreadBps ?? 2;
  let bookImbalancePct = 0;
  if (bookRes.ok && bookRes.book.bids.length > 0 && bookRes.book.asks.length > 0) {
    const bestBid = bookRes.book.bids[0].price;
    const bestAsk = bookRes.book.asks[0].price;
    if (bestBid > 0 && bestAsk >= bestBid) {
      const restSpreadBps = ((bestAsk - bestBid) / ((bestAsk + bestBid) / 2)) * 10_000;
      spreadBps = subTick?.spreadBps !== null && subTick?.spreadBps !== undefined && subTick.freshAgeMs <= 2_500
        ? Math.min(restSpreadBps, subTick.spreadBps)
        : restSpreadBps;
    }
    const bidNotional = bookRes.book.bids.reduce((s, b) => s + b.price * b.qty, 0);
    const askNotional = bookRes.book.asks.reduce((s, a) => s + a.price * a.qty, 0);
    const tot = bidNotional + askNotional;
    if (tot > 0) {
      bookImbalancePct = ((bidNotional - askNotional) / tot) * 100;
    }
  }

  // Funding rate context (Futures only)
  const fItem = fundingMap.get(symbol);
  const fundingRatePct =
    market === 'FUTURES' && fItem && typeof fItem.lastFundingRate === 'number'
      ? fItem.lastFundingRate * 100
      : market === 'FUTURES' && subTick?.fundingRate !== null && subTick?.fundingRate !== undefined
        ? subTick.fundingRate * 100
        : market === 'FUTURES' && universeMeta?.fundingRate !== null && universeMeta?.fundingRate !== undefined
          ? universeMeta.fundingRate * 100
          : null;

  // Market regime classification
  let regime: MarketRegime = 'RANGING';
  if (atrPct15 > 2.4 && adx1h < 22) regime = 'VOLATILE_CHOP';
  else if (adx1h >= 28 && alignedCount === 3) regime = 'STRONG_TREND';
  else if (adx1h >= 20) regime = 'TRENDING';

  // Dynamic ATR-based Stop-Loss & Take-Profit targets anchored cleanly with S/R headroom
  const safeAtr = Math.max(atr15, price * 0.0025);
  const slDist = safeAtr * 1.65;
  const tp1Dist = safeAtr * 2.55;
  const tp2Dist = safeAtr * 3.85;
  const isLong = direction !== 'SHORT';
  const stopLoss = formatPriceSmart(isLong ? Math.max(price * 0.5, price - slDist) : price + slDist);
  const takeProfit1 = formatPriceSmart(isLong ? price + tp1Dist : Math.max(price * 0.1, price - tp1Dist));
  const takeProfit2 = formatPriceSmart(isLong ? price + tp2Dist : Math.max(price * 0.05, price - tp2Dist));
  const riskDist = Math.abs(price - stopLoss);
  const rewardDist = Math.abs(takeProfit2 - price);
  const riskReward = riskDist > 0 ? roundTo(rewardDist / riskDist, 2) : 0;

  const sr = computeSupportResistance(k1h, k4h, price, direction, slDist);

  // Evaluate Loss-Minimization Shield automatically
  const lossMinShield = evaluateLossMinShield({
    direction,
    regime,
    spreadBps,
    vwapZScore,
    stochRsiK: stochRsi.k,
    bbPositionPct: bb.positionPct,
    obvSlopePct,
    srHeadroomRatio: sr.srHeadroomRatio,
    atrPct15m: atrPct15,
    cfg,
  });

  // 8 Institutional Confluence Gates (total weight = 100)
  const macdSlopeUp = macd15.hist > macd15.prevHist;
  const macdAligned =
    direction === 'LONG'
      ? macd15.hist > 0 && macdSlopeUp
      : direction === 'SHORT'
        ? macd15.hist < 0 && !macdSlopeUp
        : false;
  const macdPartial =
    direction === 'LONG'
      ? macd15.hist > 0 || macdSlopeUp
      : direction === 'SHORT'
        ? macd15.hist < 0 || !macdSlopeUp
        : false;

  const rsiHealthy =
    direction === 'LONG'
      ? t15.rsi >= 38 && t15.rsi <= 72 && t1h.rsi >= 40 && t1h.rsi <= 72 && stochRsi.k <= 90
      : direction === 'SHORT'
        ? t15.rsi >= 28 && t15.rsi <= 62 && t1h.rsi >= 28 && t1h.rsi <= 60 && stochRsi.k >= 10
        : false;
  const rsiPartial =
    direction === 'LONG'
      ? t15.rsi >= 32 && t15.rsi <= 76 && t1h.rsi >= 35 && t1h.rsi <= 76
      : direction === 'SHORT'
        ? t15.rsi >= 24 && t15.rsi <= 68 && t1h.rsi >= 24 && t1h.rsi <= 65
        : false;

  const adxPassed =
    adx1h >= cfg.minAdx &&
    (direction === 'LONG' ? plusDi >= minusDi * 0.92 : direction === 'SHORT' ? minusDi >= plusDi * 0.92 : false);

  const volPassed =
    volumeRatio15m >= 1.0 &&
    (direction === 'LONG' ? obvSlopePct >= -8 : direction === 'SHORT' ? obvSlopePct <= 8 : true);

  const vwapPassed =
    direction === 'LONG'
      ? vwapDistancePct >= -0.65 && vwapDistancePct <= 1.65 && vwapZScore <= 2.0
      : direction === 'SHORT'
        ? vwapDistancePct <= 0.65 && vwapDistancePct >= -1.65 && vwapZScore >= -2.0
        : false;

  const structurePassed = (() => {
    const recent = k15.slice(-21, -1);
    if (recent.length < 10) return false;
    const avgClose = recent.reduce((s, k) => s + k.close, 0) / recent.length;
    const lastBar = k15[k15.length - 1];
    return direction === 'LONG'
      ? lastBar.close > avgClose && lastBar.close >= lastBar.open * 0.999 && sr.srHeadroomRatio >= 1.15
      : direction === 'SHORT'
        ? lastBar.close < avgClose && lastBar.close <= lastBar.open * 1.001 && sr.srHeadroomRatio >= 1.15
        : false;
  })();

  const bookPassed =
    spreadBps <= cfg.maxSpreadBps &&
    (direction === 'LONG'
      ? bookImbalancePct >= -12
      : direction === 'SHORT'
        ? bookImbalancePct <= 12
        : false);

  const fundingHealthy =
    fundingRatePct === null ||
    (direction === 'LONG' ? fundingRatePct <= 0.045 : direction === 'SHORT' ? fundingRatePct >= -0.045 : true);

  const gates: SignalGateResult[] = [
    {
      id: 'mtf_ribbon',
      label: '3-Timeframe EMA Ribbon + EMA200',
      passed: alignedCount === 3 && direction !== 'NEUTRAL',
      weight: 26,
      detail: `15m ${t15.direction} · 1h ${t1h.direction} · 4h ${t4h.direction} (${alignedCount}/3) · EMA200 ${ema200DistPct >= 0 ? '+' : ''}${roundTo(ema200DistPct, 2)}%`,
    },
    {
      id: 'adx_trend',
      label: 'ADX Trend Strength & DI Bias',
      passed: adxPassed,
      weight: 16,
      detail: `ADX(14) ${roundTo(adx1h, 1)} (min ${cfg.minAdx}) · +DI ${roundTo(plusDi, 1)} / -DI ${roundTo(minusDi, 1)}`,
    },
    {
      id: 'macd_momentum',
      label: 'MACD Momentum Acceleration',
      passed: macdAligned,
      weight: 13,
      detail: `Hist ${roundTo(macd15.hist, 5)} · slope ${macdSlopeUp ? 'rising' : 'falling'} · BB Pos ${roundTo(bb.positionPct, 0)}%${bb.squeeze ? ' (Squeeze)' : ''}`,
    },
    {
      id: 'rsi_zone',
      label: 'RSI + StochRSI Exhaustion Zone',
      passed: rsiHealthy,
      weight: 12,
      detail: `15m/1h RSI ${roundTo(t15.rsi, 1)}/${roundTo(t1h.rsi, 1)} · StochRSI K/D ${roundTo(stochRsi.k, 0)}/${roundTo(stochRsi.d, 0)}`,
    },
    {
      id: 'volume_confirm',
      label: 'Volume & OBV Flow Confirmation',
      passed: volPassed,
      weight: 10,
      detail: `${roundTo(volumeRatio15m, 2)}x vol · OBV slope ${obvSlopePct >= 0 ? '+' : ''}${roundTo(obvSlopePct, 1)}%`,
    },
    {
      id: 'vwap_location',
      label: 'VWAP Entry Location (Z-Score)',
      passed: vwapPassed,
      weight: 9,
      detail: `${vwapDistancePct >= 0 ? '+' : ''}${roundTo(vwapDistancePct, 2)}% VWAP (z=${roundTo(vwapZScore, 2)})`,
    },
    {
      id: 'structure_candle',
      label: 'Price Structure & S/R Headroom',
      passed: structurePassed,
      weight: 7,
      detail: `Headroom ${sr.srHeadroomRatio.toFixed(2)}x SL (Sup ${sr.nearestSupport} · Res ${sr.nearestResistance})`,
    },
    {
      id: 'liquidity_funding',
      label: 'Orderbook Liquidity & Funding Check',
      passed: bookPassed && fundingHealthy,
      weight: 7,
      detail: `Spread ${roundTo(spreadBps, 1)} bps · Book ${bookImbalancePct >= 0 ? '+' : ''}${roundTo(bookImbalancePct, 1)}%${fundingRatePct !== null ? ` · Fund ${roundTo(fundingRatePct, 4)}%` : ''}`,
    },
  ];

  // Smooth partial credit for 2/3 MTF and partial momentum so daily actionable setups surface cleanly
  let score = 0;
  for (const g of gates) {
    if (g.passed) {
      score += g.weight;
    } else if (g.id === 'mtf_ribbon' && alignedCount === 2 && direction !== 'NEUTRAL') {
      score += 20;
    } else if (g.id === 'macd_momentum' && macdPartial) {
      score += 7;
    } else if (g.id === 'adx_trend' && adx1h >= cfg.minAdx * 0.85) {
      score += 9;
    } else if (g.id === 'rsi_zone' && rsiPartial) {
      score += 6;
    } else if (g.id === 'volume_confirm' && volumeRatio15m >= 0.75) {
      score += 6;
    }
  }
  if (regime === 'VOLATILE_CHOP') score = Math.max(0, score - 14);
  if (!lossMinShield.passed) score = Math.max(0, score - 12);
  if (direction === 'NEUTRAL') score = Math.min(score, 42);
  score = Math.round(clampNum(score, 0, 100, 0));

  const grade: SignalGrade =
    direction === 'NEUTRAL'
      ? 'NO_TRADE'
      : score >= 80 && alignedCount >= 2 && lossMinShield.passed
        ? 'A+ STRONG'
        : score >= 66
          ? 'A HIGH'
          : score >= 54
            ? 'B MODERATE'
            : score >= 42
              ? 'C WEAK'
              : 'NO_TRADE';

  // Stabilization probability estimates likelihood price holds trend structure without breaking SL
  let stab = 50;
  if (alignedCount === 3) stab += 18;
  else if (alignedCount === 2) stab += 8;
  else stab -= 12;
  if (adxPassed) stab += 10;
  if (rsiHealthy) stab += 8;
  if (macdAligned) stab += 7;
  if (sr.srHeadroomRatio >= 1.5) stab += 6;
  else if (sr.srHeadroomRatio < 1.1) stab -= 12;
  if (regime === 'VOLATILE_CHOP') stab -= 18;
  if (atrPct15 > 1.8) stab -= 8;
  const stabilizationProbabilityPct = Math.round(clampNum(stab, 8, 95, 50));

  let skipReason: string | null = null;
  if (direction === 'NEUTRAL') skipReason = 'No clear directional bias across timeframes.';
  else if (spotShortBlocked) skipReason = 'Bearish signal skipped on SPOT (SHORTs route on FUTURES only).';
  else if (regime === 'VOLATILE_CHOP') skipReason = 'Blocked by regime filter (volatile chop).';
  else if (cfg.lossMinimizationEnabled && lossMinShield.blockedReason)
    skipReason = lossMinShield.blockedReason;
  else if (cfg.requireFullMtfAlignment && alignedCount < 3)
    skipReason = `Requires 3/3 MTF alignment (currently ${alignedCount}/3).`;
  else if (adx1h < cfg.minAdx) skipReason = `ADX ${roundTo(adx1h, 1)} below minimum ${cfg.minAdx} (ranging).`;
  else if (score < cfg.minSignalScore)
    skipReason = `Score ${score}/100 below strong-signal threshold (${cfg.minSignalScore}).`;
  else if (riskReward < cfg.minRiskReward)
    skipReason = `R:R ${riskReward}:1 below minimum ${cfg.minRiskReward}:1.`;

  const mtfLabel =
    direction === 'NEUTRAL'
      ? 'MIXED'
      : `${alignedCount}/3 ${direction === 'LONG' ? 'BULL' : 'BEAR'}`;

  const qualifiedForAutoExec = skipReason === null;
  const recommendedNotionalUsdt = qualifiedForAutoExec
    ? Math.max(10, roundTo(cfg.notionalUsdt * lossMinShield.positionScaleFactor, 2))
    : 0;

  const summary = qualifiedForAutoExec
    ? `${grade} ${direction} · ${mtfLabel} · ADX ${roundTo(adx1h, 1)} · Stoch ${roundTo(stochRsi.k, 0)} · R:R ${riskReward}:1 (SL ${stopLoss}, TP ${takeProfit2})`
    : `${direction === 'NEUTRAL' ? 'Neutral' : direction} (${score}/100) · ${skipReason}`;

  const technicalDiagnosis: SignalTechnicalDiagnosis = {
    trendNote: `15m ${t15.direction} / 1h ${t1h.direction} / 4h ${t4h.direction} (${alignedCount}/3) · EMA200 ${ema200DistPct >= 0 ? '+' : ''}${roundTo(ema200DistPct, 2)}% · ADX ${roundTo(adx1h, 1)} (+DI ${roundTo(plusDi, 1)} / -DI ${roundTo(minusDi, 1)}).`,
    momentumNote: `RSI ${roundTo(t15.rsi, 1)}/${roundTo(t1h.rsi, 1)} · StochRSI ${roundTo(stochRsi.k, 0)}/${roundTo(stochRsi.d, 0)} · MACD ${macdSlopeUp ? 'rising' : 'falling'} · BB ${roundTo(bb.widthPct, 2)}% (pos ${roundTo(bb.positionPct, 0)}%${bb.squeeze ? ', SQUEEZE' : ''}).`,
    liquidityNote: `VWAP ${vwapDistancePct >= 0 ? '+' : ''}${roundTo(vwapDistancePct, 2)}% (z=${roundTo(vwapZScore, 2)}) · Vol ${roundTo(volumeRatio15m, 2)}x · OBV ${obvSlopePct >= 0 ? '+' : ''}${roundTo(obvSlopePct, 1)}% · Spread ${roundTo(spreadBps, 1)}bps.`,
    invalidationNote: `SL ${stopLoss} (${roundTo(atrPct15 * 1.65, 2)}% ATR) vs TP1 ${takeProfit1} / TP2 ${takeProfit2} (${riskReward}:1 R:R) · S/R Headroom ${sr.srHeadroomRatio.toFixed(2)}x (Sup ${sr.nearestSupport}, Res ${sr.nearestResistance}).`,
    edgeVerdict: qualifiedForAutoExec
      ? `${grade} ${direction} (${score}/100) clears ${gates.filter((g) => g.passed).length}/8 gates · Loss-Min Risk ${lossMinShield.riskScore}/100 (${Math.round(lossMinShield.positionScaleFactor * 100)}% size).`
      : `${direction} (${score}/100) held back: ${skipReason ?? 'Await stronger confluence.'}`,
  };

  return {
    id: `sig-${market}-${symbol}-${Date.now().toString(36)}`,
    symbol,
    market,
    evaluatedAt: Date.now(),
    inWatchlist: universeMeta?.inWatchlist ?? cfg.symbols.includes(symbol),
    universeScore: universeMeta?.universeScore,
    quoteVolume24h: universeMeta?.quoteVolume24h,
    direction,
    score,
    grade,
    regime,
    stabilizationProbabilityPct,
    mtfBias: {
      tf15m: t15.direction,
      tf1h: t1h.direction,
      tf4h: t4h.direction,
      alignedCount,
      label: mtfLabel,
    },
    metrics: {
      price: formatPriceSmart(price),
      ema9_15m: formatPriceSmart(t15.emaFast),
      ema21_15m: formatPriceSmart(t15.emaMid),
      ema55_15m: formatPriceSmart(t15.emaSlow),
      ema200DistPct: roundTo(ema200DistPct, 2),
      rsi15m: roundTo(t15.rsi, 1),
      rsi1h: roundTo(t1h.rsi, 1),
      stochRsiK: roundTo(stochRsi.k, 1),
      stochRsiD: roundTo(stochRsi.d, 1),
      adx1h: roundTo(adx1h, 1),
      plusDi1h: roundTo(plusDi, 1),
      minusDi1h: roundTo(minusDi, 1),
      atr15m: formatPriceSmart(atr15),
      atrPct15m: roundTo(atrPct15, 2),
      macdHist15m: roundTo(macd15.hist, 5),
      macdSlopeUp,
      bbWidthPct: roundTo(bb.widthPct, 2),
      bbPositionPct: roundTo(bb.positionPct, 1),
      bbSqueeze: bb.squeeze,
      volumeRatio15m: roundTo(volumeRatio15m, 2),
      obvSlopePct: roundTo(obvSlopePct, 1),
      vwapDistancePct: roundTo(vwapDistancePct, 2),
      vwapZScore: roundTo(vwapZScore, 2),
      nearestSupport: sr.nearestSupport,
      nearestResistance: sr.nearestResistance,
      distToSupportPct: sr.distToSupportPct,
      distToResistancePct: sr.distToResistancePct,
      srHeadroomRatio: sr.srHeadroomRatio,
      spreadBps: roundTo(spreadBps, 1),
      bookImbalancePct: roundTo(bookImbalancePct, 1),
      fundingRatePct: fundingRatePct !== null ? roundTo(fundingRatePct, 4) : null,
    },
    levels: {
      entry: formatPriceSmart(price),
      stopLoss,
      takeProfit1,
      takeProfit2,
      riskReward,
    },
    gates,
    lossMinShield,
    recommendedNotionalUsdt,
    technicalDiagnosis,
    summary,
    qualifiedForAutoExec,
    skipReason,
  };
}

// ----------------------------------------------------------------------------
// Capital & Account Protection Evaluator (Orders + Futures Positions)
// ----------------------------------------------------------------------------

function isProtectiveOrderType(orderType: string): boolean {
  const t = orderType.toUpperCase();
  return (
    t.includes('STOP') ||
    t.includes('TAKE_PROFIT') ||
    t.includes('TRAILING')
  );
}

function evaluateOpenOrders(
  openOrders: BinanceOpenOrderItem[],
  signalMap: Map<string, UpgradedStrongSignal>,
  priceFallbackMap: Map<string, number>,
  activeFuturesSymbols: Set<string>,
  spotProtectedSymbols: Set<string>,
  cfg: AutopilotConfig
): EvaluatedOpenOrder[] {
  const now = Date.now();
  const approvedSet = new Set(cfg.symbols.map((s) => s.toUpperCase()));
  const symbolCounts = new Map<string, number>();

  // Identify symbols that have an active Spot STOP_LOSS* OCO/SL order so partner LIMIT_MAKER TP leg is never canceled as a duplicate
  const spotSymbolsWithStopOrder = new Set<string>(spotProtectedSymbols);
  for (const o of openOrders) {
    if (o.market === 'SPOT' && o.side.toUpperCase() === 'SELL' && isProtectiveOrderType(o.type)) {
      spotSymbolsWithStopOrder.add(o.symbol.toUpperCase());
    }
  }

  const rows: EvaluatedOpenOrder[] = openOrders.map((o) => {
    const sig = signalMap.get(`${o.market}:${o.symbol}`) ?? signalMap.get(`FUTURES:${o.symbol}`) ?? signalMap.get(`SPOT:${o.symbol}`);
    const livePrice = sig?.metrics.price ?? priceFallbackMap.get(o.symbol) ?? o.price;
    const atr = sig?.metrics.atr15m ?? livePrice * 0.008;
    const driftPct =
      livePrice > 0 && o.price > 0 ? Math.abs(livePrice - o.price) / livePrice * 100 : 0;
    const driftAtrMultiple = atr > 0 && o.price > 0 ? Math.abs(livePrice - o.price) / atr : 0;
    const ageMinutes = o.time > 0 ? Math.max(0, (now - o.time) / 60_000) : 0;
    const notionalUsdt = roundTo(Math.max(0, (o.price || livePrice) * o.origQty), 2);
    const sigDir: SignalDirection = sig?.direction ?? 'NEUTRAL';
    const sigScore = sig?.score ?? 50;

    // Never auto-cancel active SL/TP protective bracket orders (including reduceOnly LIMIT TP fallbacks & Spot OCO legs)!
    const orderTypeUpper = o.type.toUpperCase();
    const isReduceCloseTp =
      o.market === 'FUTURES' &&
      orderTypeUpper === 'LIMIT' &&
      Boolean(o.reduceOnly || o.closePosition);
    const protectsOpenPos =
      o.market === 'FUTURES' &&
      (isProtectiveOrderType(o.type) || isReduceCloseTp) &&
      activeFuturesSymbols.has(o.symbol.toUpperCase());

    const protectsSpotBracket =
      o.market === 'SPOT' &&
      o.side.toUpperCase() === 'SELL' &&
      (isProtectiveOrderType(o.type) ||
        (orderTypeUpper === 'LIMIT_MAKER' && spotSymbolsWithStopOrder.has(o.symbol.toUpperCase())));

    const isBuy = o.side.toUpperCase() === 'BUY';
    const opposedBias =
      (isBuy && sigDir === 'SHORT') || (!isBuy && sigDir === 'LONG');
    const mtfAligned = sig?.mtfBias.alignedCount ?? 0;
    const momentumReversed =
      Boolean(
        sig &&
          ((isBuy && sig.metrics.ema9_15m < sig.metrics.ema21_15m && !sig.metrics.macdSlopeUp) ||
            (!isBuy && sig.metrics.ema9_15m > sig.metrics.ema21_15m && sig.metrics.macdSlopeUp))
      );
    const reversedStrong =
      opposedBias &&
      (sigScore >= 58 || mtfAligned >= 2 || momentumReversed);
    const preFillInvalidated =
      Boolean(
        o.price > 0 &&
          livePrice > 0 &&
          opposedBias &&
          ((isBuy && livePrice <= o.price * 0.985) || (!isBuy && livePrice >= o.price * 1.015))
      );

    // Estimate stabilization / realistic fill-into-profit probability (0–100%)
    let stab = 68;
    stab -= Math.min(36, driftPct * 7);
    stab -= Math.min(20, (ageMinutes / Math.max(30, cfg.maxOrderAgeMinutes)) * 18);
    if (reversedStrong) stab -= 34;
    else if (opposedBias) stab -= 18;
    else if ((isBuy && sigDir === 'LONG') || (!isBuy && sigDir === 'SHORT')) stab += 12;
    if (sig?.regime === 'VOLATILE_CHOP') stab -= 12;
    const stabilizationPct = Math.round(clampNum(stab, 3, 96, 50));

    const prevCount =
      protectsOpenPos || protectsSpotBracket ? 0 : (symbolCounts.get(`${o.market}:${o.symbol}`) ?? 0);
    if (!protectsOpenPos && !protectsSpotBracket) {
      symbolCounts.set(`${o.market}:${o.symbol}`, prevCount + 1);
    }

    let verdict: OrderProtectionVerdict = 'KEEP';
    let reason = 'Healthy active order aligned with current range & risk limits.';

    if (protectsOpenPos) {
      verdict = 'KEEP';
      reason = 'Protective Stop-Loss / Take-Profit bracket guarding an open position.';
    } else if (protectsSpotBracket) {
      verdict = 'KEEP';
      reason = 'Protective Spot OCO Take-Profit / Stop-Loss exit order.';
    } else if (o.market === 'FUTURES' && (isProtectiveOrderType(o.type) || isReduceCloseTp) && !activeFuturesSymbols.has(o.symbol.toUpperCase())) {
      verdict = cfg.autoCancelDiverseOrders ? 'CANCEL_DIVERSE' : 'KEEP';
      reason = 'Orphaned protective trigger order with no matching open position.';
    } else if (cfg.autoCancelHopelessOrders && driftPct >= cfg.extremeDriftPct) {
      verdict = 'CANCEL_NO_HOPE';
      reason = `Price drifted ${roundTo(driftPct, 2)}% away (${roundTo(driftAtrMultiple, 1)}x ATR ≥ ${cfg.extremeDriftPct}% limit) — negligible hope of healthy fill.`;
    } else if (cfg.autoCancelReversedOrders && (reversedStrong || preFillInvalidated)) {
      verdict = 'CANCEL_REVERSED';
      reason = preFillInvalidated
        ? `Setup invalidated prior to fill (live $${livePrice} broke past ${o.side} order $${o.price} with ${sigDir} bias) — cancelled to protect margin.`
        : `MTF signal reversed to ${sigDir} (${sig?.mtfBias.label ?? 'BEAR'}, ${sigScore}/100) against this ${o.side} order — cancelled to prevent catching an opposite move.`;
    } else if (cfg.autoCancelHopelessOrders && opposedBias && stabilizationPct < 38 && ageMinutes >= 5) {
      verdict = 'CANCEL_REVERSED';
      reason = `Low recovery/fill probability (${stabilizationPct}%) under opposing ${sigDir} bias — cancelled to preserve capital.`;
    } else if (
      cfg.autoCancelHopelessOrders &&
      ageMinutes >= cfg.maxOrderAgeMinutes &&
      driftPct >= cfg.maxOrderDriftPct
    ) {
      verdict = 'CANCEL_STALE';
      reason = `Stale ${Math.round(ageMinutes)}m order drifted ${roundTo(driftPct, 2)}% away (stab ${stabilizationPct}%) — capital freed.`;
    } else if (cfg.autoCancelHopelessOrders && stabilizationPct < 28 && ageMinutes >= 15) {
      verdict = 'CANCEL_NO_HOPE';
      reason = `Low stabilization probability (${stabilizationPct}%) across drift, age & trend regime.`;
    } else if (
      cfg.autoCancelDiverseOrders &&
      cfg.cancelUnlistedSymbols &&
      !approvedSet.has(o.symbol.toUpperCase()) &&
      !(cfg.scanFullMarketUniverse && sig)
    ) {
      verdict = 'CANCEL_DIVERSE';
      reason = `Unlisted diverse symbol (${o.symbol}) outside approved focused watchlist — cancelled to protect account margin.`;
    } else if (cfg.autoCancelDiverseOrders && prevCount >= 1) {
      verdict = 'CANCEL_DIVERSE';
      reason = `Duplicate stacked ${o.market} order on ${o.symbol} — pruned to prevent fragmented risk.`;
    }

    return {
      orderId: o.orderId,
      market: o.market,
      symbol: o.symbol,
      side: o.side,
      type: o.type,
      limitPrice: formatPriceSmart(o.price),
      livePrice: formatPriceSmart(livePrice),
      origQty: o.origQty,
      notionalUsdt,
      ageMinutes: roundTo(ageMinutes, 1),
      driftPct: roundTo(driftPct, 2),
      driftAtrMultiple: roundTo(driftAtrMultiple, 2),
      stabilizationPct,
      signalDirection: sigDir,
      signalScore: sigScore,
      verdict,
      reason,
      actionTaken: 'NONE',
    };
  });

  // Enforce global maxOpenOrders cap by pruning the lowest-stabilization non-protective entries first
  if (cfg.autoCancelDiverseOrders) {
    const keptNonProtective = rows
      .filter((r) => {
        if (r.verdict !== 'KEEP') return false;
        const t = r.type.toUpperCase();
        if (r.market === 'FUTURES' && (isProtectiveOrderType(t) || t === 'LIMIT') && activeFuturesSymbols.has(r.symbol.toUpperCase())) {
          return false;
        }
        if (r.market === 'SPOT' && r.side.toUpperCase() === 'SELL' && (isProtectiveOrderType(t) || (t === 'LIMIT_MAKER' && spotSymbolsWithStopOrder.has(r.symbol.toUpperCase())))) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.stabilizationPct - b.stabilizationPct);
    const excess = keptNonProtective.length - cfg.maxOpenOrders;
    if (excess > 0) {
      for (let i = 0; i < excess; i += 1) {
        const target = keptNonProtective[i];
        target.verdict = 'CANCEL_DIVERSE';
        target.reason = `Over-diversified (${keptNonProtective.length} open entry orders > ${cfg.maxOpenOrders} max) — lowest stabilization (${target.stabilizationPct}%) pruned.`;
      }
    }
  }

  return rows;
}

function updatePositionWatermark(
  pos: BinanceFuturesPositionItem,
  sig?: UpgradedStrongSignal
): PositionWatermark {
  const key = `FUTURES:${pos.symbol.toUpperCase()}:${pos.side}`;
  const entry = pos.entryPrice > 0 ? pos.entryPrice : pos.markPrice;
  const mark = pos.markPrice > 0 ? pos.markPrice : entry;
  const isLong = pos.side === 'LONG';
  const favorablePct = entry > 0 ? Math.max(0, isLong ? ((mark - entry) / entry) * 100 : ((entry - mark) / entry) * 100) : 0;
  const existing = positionWatermarks.get(key);
  const now = Date.now();

  if (!existing || Math.abs(existing.entryPrice - entry) / Math.max(1e-9, entry) > 0.015) {
    const created: PositionWatermark = {
      key,
      symbol: pos.symbol.toUpperCase(),
      side: pos.side,
      entryPrice: entry,
      peakPrice: mark,
      peakPnlUsdt: Math.max(0, pos.unrealizedProfit),
      peakFavorablePct: favorablePct,
      targetTp: pos.takeProfit ?? sig?.levels.takeProfit2,
      targetSl: pos.stopLoss ?? sig?.levels.stopLoss,
      openedAt: now,
      lastAutoHealAt: 0,
    };
    positionWatermarks.set(key, created);
    return created;
  }

  existing.peakPrice = isLong ? Math.max(existing.peakPrice, mark) : Math.min(existing.peakPrice, mark);
  existing.peakPnlUsdt = Math.max(existing.peakPnlUsdt, pos.unrealizedProfit);
  existing.peakFavorablePct = Math.max(existing.peakFavorablePct, favorablePct);
  if (pos.takeProfit) existing.targetTp = pos.takeProfit;
  else if (!existing.targetTp && sig?.levels.takeProfit2) existing.targetTp = sig.levels.takeProfit2;
  if (pos.stopLoss) existing.targetSl = pos.stopLoss;
  else if (!existing.targetSl && sig?.levels.stopLoss) existing.targetSl = sig.levels.stopLoss;
  return existing;
}

function evaluateFuturesPositions(
  positions: BinanceFuturesPositionItem[],
  signalMap: Map<string, UpgradedStrongSignal>,
  cfg: AutopilotConfig,
  drawdownBreached: boolean,
  healedSymbols: Set<string>
): EvaluatedPosition[] {
  return positions.map((pos) => {
    const sig = signalMap.get(`FUTURES:${pos.symbol}`) ?? signalMap.get(`SPOT:${pos.symbol}`);
    const wm = updatePositionWatermark(pos, sig);
    const entry = pos.entryPrice || pos.markPrice;
    const mark = pos.markPrice || pos.entryPrice;
    const isLong = pos.side === 'LONG';
    const rawMovePct = entry > 0 ? ((mark - entry) / entry) * 100 : 0;
    const priceMoveAgainstPct = roundTo(Math.max(0, isLong ? -rawMovePct : rawMovePct), 2);
    const lev = Math.max(1, pos.leverage || 1);
    const notional = Math.abs(pos.notional || mark * Math.abs(pos.positionAmt));
    const marginBase = notional / lev;
    const roePct = marginBase > 0 ? roundTo((pos.unrealizedProfit / marginBase) * 100, 2) : 0;
    const liquidationBufferPct =
      pos.liquidationPrice > 0 && mark > 0
        ? roundTo((Math.abs(mark - pos.liquidationPrice) / mark) * 100, 2)
        : 100;

    const sigDir: SignalDirection = sig?.direction ?? 'NEUTRAL';
    const sigScore = sig?.score ?? 50;
    const mtfLabel = sig?.mtfBias.label ?? 'UNSCANNED';

    const targetTp = pos.takeProfit ?? wm.targetTp;
    const tpDistance = targetTp && entry > 0 ? Math.abs(targetTp - entry) : 0;
    const peakExcursionFromEntry = entry > 0 ? Math.abs(wm.peakPrice - entry) : 0;
    const peakTpProgressPct =
      tpDistance > 0 && peakExcursionFromEntry > 0
        ? roundTo(Math.min(100, (peakExcursionFromEntry / tpDistance) * 100), 1)
        : 0;
    const profitGivebackRatio =
      wm.peakPnlUsdt > 0.2 ? (wm.peakPnlUsdt - pos.unrealizedProfit) / wm.peakPnlUsdt : 0;

    // Quantitative Recovery / Probability of Returning to TP (0–100%)
    let rec = 60;
    const alignedWithPos =
      (isLong && sigDir === 'LONG') || (!isLong && sigDir === 'SHORT');
    const opposedToPos =
      (isLong && sigDir === 'SHORT') || (!isLong && sigDir === 'LONG');
    const momentumAgainst =
      Boolean(
        sig &&
          ((isLong && sig.metrics.ema9_15m < sig.metrics.ema21_15m && !sig.metrics.macdSlopeUp) ||
            (!isLong && sig.metrics.ema9_15m > sig.metrics.ema21_15m && sig.metrics.macdSlopeUp))
      );
    const obvAgainst =
      Boolean(sig && ((isLong && sig.metrics.obvSlopePct < -12) || (!isLong && sig.metrics.obvSlopePct > 12)));

    if (alignedWithPos) {
      rec += sig?.mtfBias.alignedCount === 3 ? 20 : 11;
    } else if (opposedToPos) {
      rec -= sig?.mtfBias.alignedCount === 3 ? 34 : 24;
      if (sig && sig.metrics.adx1h >= 28) rec -= 15;
      else if (sig && sig.metrics.adx1h >= 21) rec -= 10;
      if (momentumAgainst) rec -= 8;
      if (obvAgainst) rec -= 6;
    } else if (momentumAgainst) {
      rec -= 12;
    }
    if (sig?.regime === 'VOLATILE_CHOP') rec -= 8;
    // Penalize adverse movement & post-TP-miss reversal
    rec -= Math.min(30, priceMoveAgainstPct * 7.5);
    if (wm.peakPnlUsdt >= 1.25 && profitGivebackRatio >= 0.45 && (opposedToPos || momentumAgainst)) {
      rec -= 16;
    }
    if (liquidationBufferPct < 25) rec -= (25 - liquidationBufferPct) * 1.1;
    // Slight mean-reversion credit only when ADX is weak & trend hasn't reversed 3/3
    if (sig && !opposedToPos && isLong && sig.metrics.rsi15m < 26 && sig.metrics.adx1h < 22) rec += 7;
    if (sig && !opposedToPos && !isLong && sig.metrics.rsi15m > 74 && sig.metrics.adx1h < 22) rec += 7;

    const recoveryProbabilityPct = Math.round(clampNum(rec, 2, 98, 50));
    const lossUsdt = pos.unrealizedProfit < 0 ? Math.abs(pos.unrealizedProfit) : 0;

    // Reversed & failed to hit TP conditions (tightened for faster profit lock & reversal cut)
    const reachedMeaningfulProgress =
      wm.peakPnlUsdt >= 0.9 || wm.peakFavorablePct >= 0.45 || peakTpProgressPct >= 20;
    const missedTpAndReversed =
      cfg.autoCloseHopelessPositions &&
      reachedMeaningfulProgress &&
      profitGivebackRatio >= 0.4 &&
      (opposedToPos || momentumAgainst) &&
      recoveryProbabilityPct < Math.max(54, cfg.minRecoveryProbabilityPct + 18);

    const reversedOppositeNoReturn =
      cfg.autoCloseHopelessPositions &&
      opposedToPos &&
      ((sig?.mtfBias.alignedCount ?? 0) >= 2 || momentumAgainst) &&
      (sigScore >= 54 || (sig?.metrics.adx1h ?? 0) >= 18) &&
      (priceMoveAgainstPct >= 0.3 || lossUsdt >= 0.3 || pos.unrealizedProfit <= 0.15) &&
      recoveryProbabilityPct < Math.max(46, cfg.minRecoveryProbabilityPct + 10);

    let verdict: PositionProtectionVerdict = 'HOLD';
    let reason =
      pos.unrealizedProfit >= 0
        ? `In profit (+$${roundTo(pos.unrealizedProfit, 2)}${wm.peakPnlUsdt > 0.25 ? ` / peak +$${roundTo(wm.peakPnlUsdt, 2)}` : ''}) · TP continuation prob ${recoveryProbabilityPct}%${pos.stopLoss && pos.takeProfit ? ' · SL/TP armed' : ''}.`
        : `Normal drawdown (-$${roundTo(lossUsdt, 2)}) · recovery probability ${recoveryProbabilityPct}%${pos.stopLoss && pos.takeProfit ? ' · SL/TP armed' : ''}.`;

    if (cfg.autoCloseHopelessPositions && liquidationBufferPct < cfg.minLiquidationBufferPct && pos.liquidationPrice > 0) {
      verdict = 'CLOSE_LIQ_RISK';
      reason = `Emergency protection: liquidation buffer only ${liquidationBufferPct}% (< ${cfg.minLiquidationBufferPct}% floor).`;
    } else if (
      cfg.autoCloseHopelessPositions &&
      drawdownBreached &&
      lossUsdt >= cfg.minLossToTriggerUsdt &&
      recoveryProbabilityPct < 58
    ) {
      verdict = 'CLOSE_DRAWDOWN_BREACH';
      reason = `Account daily loss stop ($${cfg.dailyLossStopUsdt}) breached — trimming losing position (-$${roundTo(lossUsdt, 2)}, recovery ${recoveryProbabilityPct}%).`;
    } else if (
      cfg.autoCloseHopelessPositions &&
      (lossUsdt >= cfg.maxPositionLossUsdt || priceMoveAgainstPct >= cfg.maxPositionLossPct) &&
      lossUsdt >= cfg.minLossToTriggerUsdt
    ) {
      verdict = 'CLOSE_HARD_LOSS';
      reason = `Hard loss cap reached (-$${roundTo(lossUsdt, 2)} / -${priceMoveAgainstPct}% adverse vs ${cfg.maxPositionLossPct}% / $${cfg.maxPositionLossUsdt} max).`;
    } else if (missedTpAndReversed) {
      verdict = 'CLOSE_TP_REVERSAL';
      reason = `Missed TP & reversed: peaked at +$${roundTo(wm.peakPnlUsdt, 2)} (${roundTo(wm.peakFavorablePct, 2)}% fav${peakTpProgressPct > 0 ? `, ${peakTpProgressPct}% to TP` : ''}), gave back ${Math.round(profitGivebackRatio * 100)}% under ${mtfLabel} reversal (${recoveryProbabilityPct}% prob of returning to TP) — closing immediately to protect account.`;
    } else if (reversedOppositeNoReturn) {
      verdict = 'CLOSE_REVERSED';
      reason = `Opposite trend reversal (${mtfLabel}, ${sigScore}/100): only ${recoveryProbabilityPct}% probability of returning against ${pos.side} — closed at ${pos.unrealizedProfit >= 0 ? `+$${roundTo(pos.unrealizedProfit, 2)}` : `-$${roundTo(lossUsdt, 2)}`} before hitting full loss.`;
    } else if (
      cfg.autoCloseHopelessPositions &&
      lossUsdt >= cfg.minLossToTriggerUsdt &&
      recoveryProbabilityPct < cfg.minRecoveryProbabilityPct
    ) {
      verdict = 'CLOSE_NO_HOPE';
      reason = `No realistic recovery probability (${recoveryProbabilityPct}% < ${cfg.minRecoveryProbabilityPct}% min) · ${mtfLabel} opposing trend · cut at -$${roundTo(lossUsdt, 2)} to protect equity.`;
    } else if (
      (lossUsdt >= 0.4 && recoveryProbabilityPct < cfg.minRecoveryProbabilityPct + 14) ||
      (opposedToPos && priceMoveAgainstPct >= 0.25)
    ) {
      verdict = 'WATCH';
      reason = `Watching reversal risk: ${mtfLabel} (${recoveryProbabilityPct}% return probability)${wm.peakPnlUsdt > 0.5 ? ` · peak +$${roundTo(wm.peakPnlUsdt, 2)}` : ''}.`;
    }

    return {
      symbol: pos.symbol,
      side: pos.side,
      entryPrice: formatPriceSmart(entry),
      markPrice: formatPriceSmart(mark),
      notionalUsdt: roundTo(notional, 2),
      leverage: lev,
      unrealizedPnlUsdt: roundTo(pos.unrealizedProfit, 2),
      roePct,
      priceMoveAgainstPct,
      liquidationPrice: formatPriceSmart(pos.liquidationPrice),
      liquidationBufferPct,
      recoveryProbabilityPct,
      signalDirection: sigDir,
      signalScore: sigScore,
      mtfLabel,
      stopLoss: pos.stopLoss ? formatPriceSmart(pos.stopLoss) : undefined,
      takeProfit: pos.takeProfit ? formatPriceSmart(pos.takeProfit) : undefined,
      peakPnlUsdt: roundTo(wm.peakPnlUsdt, 2),
      peakFavorablePct: roundTo(wm.peakFavorablePct, 2),
      tpSlHealed: healedSymbols.has(pos.symbol.toUpperCase()),
      verdict,
      reason,
      actionTaken: 'NONE',
    };
  });
}

// ----------------------------------------------------------------------------
// Core Cycle Runner (Protect FIRST -> Scan -> Analyze -> Execute -> Record)
// ----------------------------------------------------------------------------

async function scanAllSignals(
  symbolsOrTargets:
    | string[]
    | Array<{ symbol: string; market: AutopilotSignalMarket; meta?: UniverseScanCandidate }>,
  scope: AutopilotMarketScope,
  cfg: AutopilotConfig
): Promise<{ signals: UpgradedStrongSignal[]; signalMap: Map<string, UpgradedStrongSignal> }> {
  const includeFutures = scope === 'FUTURES' || scope === 'BOTH';
  const includeStocks = scope === 'STOCKS' || scope === 'BOTH';

  const futTasks: Array<{ symbol: string; market: 'FUTURES'; meta?: UniverseScanCandidate }> = [];
  const stockTasks: Array<{ symbol: string }> = [];

  if (symbolsOrTargets.length > 0 && typeof symbolsOrTargets[0] === 'string') {
    const syms = symbolsOrTargets as string[];
    if (includeFutures) {
      for (const s of syms) {
        if (s.endsWith('USDT')) futTasks.push({ symbol: s, market: 'FUTURES' });
      }
    }
    if (includeStocks) {
      const explicitStocks = syms.filter((s) => ALLOWED_STOCK_SET.has(s));
      const targetStocks = explicitStocks.length > 0 ? explicitStocks : cfg.stockSymbols.slice(0, 10);
      for (const s of targetStocks) stockTasks.push({ symbol: s });
    }
  } else {
    for (const t of symbolsOrTargets as Array<{ symbol: string; market: AutopilotSignalMarket; meta?: UniverseScanCandidate }>) {
      if (t.market === 'FUTURES' && includeFutures) {
        futTasks.push({ symbol: t.symbol, market: 'FUTURES', meta: t.meta });
      } else if (t.market === 'STOCKS' && includeStocks && ALLOWED_STOCK_SET.has(t.symbol)) {
        stockTasks.push({ symbol: t.symbol });
      }
    }
  }

  const futSymbols = Array.from(new Set(futTasks.map((t) => t.symbol)));
  const fundingMap = new Map<string, LiveFuturesMetricItem>();
  if (futSymbols.length > 0) {
    const fRes = await fetchLiveFuturesMetrics(futSymbols);
    if (fRes.ok) {
      for (const item of fRes.items) {
        fundingMap.set(item.symbol.toUpperCase(), item);
      }
    }
  }

  const stockQuoteMap = new Map<string, LiveEquityQuoteItem>();
  if (stockTasks.length > 0) {
    const qRes = await fetchLiveEquitiesQuotes(stockTasks.map((s) => s.symbol)).catch(() => null);
    if (qRes?.ok) {
      for (const q of qRes.quotes) stockQuoteMap.set(q.symbol.toUpperCase(), q);
    }
  }

  const signals: UpgradedStrongSignal[] = [];
  const signalMap = new Map<string, UpgradedStrongSignal>();

  // Process Futures in polite batches of 4
  for (let i = 0; i < futTasks.length; i += 4) {
    const chunk = futTasks.slice(i, i + 4);
    const results = await Promise.all(
      chunk.map((t) =>
        analyzeSymbolStrongSignal(t.symbol, 'FUTURES', fundingMap, cfg, t.meta).catch(() => null)
      )
    );
    for (const sig of results) {
      if (sig) {
        signals.push(sig);
        signalMap.set(`${sig.market}:${sig.symbol}`, sig);
      }
    }
  }

  // Process Stocks in polite batches of 4
  for (let i = 0; i < stockTasks.length; i += 4) {
    const chunk = stockTasks.slice(i, i + 4);
    const results = await Promise.all(
      chunk.map((t) =>
        analyzeStockStrongSignal(t.symbol, stockQuoteMap.get(t.symbol.toUpperCase()), cfg).catch(() => null)
      )
    );
    for (const sig of results) {
      if (sig) {
        signals.push(sig);
        signalMap.set(`${sig.market}:${sig.symbol}`, sig);
      }
    }
  }

  signals.sort((a, b) => {
    if (a.qualifiedForAutoExec !== b.qualifiedForAutoExec) {
      return a.qualifiedForAutoExec ? -1 : 1;
    }
    if (a.lossMinShield.passed !== b.lossMinShield.passed) {
      return a.lossMinShield.passed ? -1 : 1;
    }
    return b.score - a.score;
  });

  return { signals, signalMap };
}

export async function runProtectionSweep(opts?: {
  trigger?: 'auto' | 'manual';
  preloadedAccount?: BinanceAccountSnapshot;
  preloadedSignalMap?: Map<string, UpgradedStrongSignal>;
}): Promise<{
  ok: true;
  evaluatedOrders: EvaluatedOpenOrder[];
  evaluatedPositions: EvaluatedPosition[];
  cancelledCount: number;
  closedCount: number;
  dryRunFlags: number;
  dailyLossStopBreached: boolean;
}> {
  if (protectionSweepInFlight) {
    return {
      ok: true,
      evaluatedOrders,
      evaluatedPositions,
      cancelledCount: 0,
      closedCount: 0,
      dryRunFlags: 0,
      dailyLossStopBreached,
    };
  }
  protectionSweepInFlight = true;
  const sweepStartedMs = performance.now();
  try {
  const trigger = opts?.trigger ?? 'manual';
  const envCfg = getEnvConfig();
  const policy = getRiskPolicy();
  const note = getOrCreateTodayNote();

  if (!envCfg.keysConfigured) {
    lastAccountSynced = false;
    lastSweepAt = Date.now();
    return {
      ok: true,
      evaluatedOrders: [],
      evaluatedPositions: [],
      cancelledCount: 0,
      closedCount: 0,
      dryRunFlags: 0,
      dailyLossStopBreached: false,
    };
  }

  let account = opts?.preloadedAccount ?? (await fetchBinanceAccountSnapshot());
  lastAccountSynced = account.spotReachable || account.futuresReachable;

  // Step 0A: Reconcile filled pending LIMIT orders & tracked Spot OCO protection
  let spotProtectedSymbols = new Set<string>();
  const healedSymbols = new Set<string>();
  if (config.protectCapitalEnabled && !policy.killSwitchActive && !config.dryRunProtectionOnly) {
    const recRes = await reconcilePendingLimitProtections(account).catch(() => ({
      attachedCount: 0,
      spotTrackedSymbols: [],
      events: [] as Array<{ symbol: string; market: BinanceMarket; detail: string }>,
    }));
    spotProtectedSymbols = new Set(recRes.spotTrackedSymbols.map((s) => s.symbol.toUpperCase()));
    if (recRes.events.length > 0) {
      for (const ev of recRes.events) {
        healedSymbols.add(ev.symbol.toUpperCase());
        appendDailyEvent({
          kind: 'RISK_GUARD',
          severity: 'action',
          symbol: ev.symbol,
          market: ev.market,
          title: `Auto-Protected ${ev.market} ${ev.symbol} on Fill/Verify`,
          detail: ev.detail,
        });
        void emitTradeTelegramEvent({
          type: 'PROTECTION_ACTION',
          symbol: ev.symbol,
          market: ev.market,
          action: 'AUTO-ATTACHED SL/TP BRACKET',
          reason: ev.detail,
        }).catch(() => {});
      }
      account = await fetchBinanceAccountSnapshot();
    }
  }

  // Prune closed position watermarks cleanly
  const activePosKeys = new Set(account.futuresPositions.map((p) => `FUTURES:${p.symbol.toUpperCase()}:${p.side}`));
  for (const key of positionWatermarks.keys()) {
    if (!activePosKeys.has(key)) positionWatermarks.delete(key);
  }

  // Build fresh signal map covering ALL open positions and open orders (refresh if missing or >20s stale)
  const signalMap = new Map<string, UpgradedStrongSignal>(opts?.preloadedSignalMap ?? []);
  const nowSigMs = Date.now();
  for (const s of latestSignals) {
    if (!signalMap.has(`${s.market}:${s.symbol}`)) {
      signalMap.set(`${s.market}:${s.symbol}`, s);
    }
  }

  const targetSymbols = new Set<string>();
  for (const p of account.futuresPositions) {
    const existing = signalMap.get(`FUTURES:${p.symbol}`);
    if ((!existing || nowSigMs - existing.evaluatedAt > 20_000) && SYMBOL_RE.test(p.symbol)) {
      targetSymbols.add(p.symbol);
    }
  }
  for (const o of account.openOrders) {
    if (o.market !== 'FUTURES') continue;
    const existing = signalMap.get(`${o.market}:${o.symbol}`);
    if ((!existing || nowSigMs - existing.evaluatedAt > 20_000) && SYMBOL_RE.test(o.symbol)) {
      targetSymbols.add(o.symbol);
    }
  }
  if (targetSymbols.size > 0) {
    const extras = Array.from(targetSymbols).slice(0, 8);
    const extraScan = await scanAllSignals(extras, 'FUTURES', config);
    for (const [k, v] of extraScan.signalMap.entries()) {
      signalMap.set(k, v);
    }
  }

  // Step 0B: Auto-Heal any open Binance Futures position missing real SL or TP!
  if (config.protectCapitalEnabled && !policy.killSwitchActive && !config.dryRunProtectionOnly) {
    for (const pos of account.futuresPositions) {
      const sig = signalMap.get(`FUTURES:${pos.symbol}`) ?? signalMap.get(`SPOT:${pos.symbol}`);
      const wm = updatePositionWatermark(pos, sig);
      const needSl = !pos.stopLoss || pos.stopLoss <= 0;
      const needTp = !pos.takeProfit || pos.takeProfit <= 0;
      if ((needSl || needTp) && Date.now() - wm.lastAutoHealAt > 45_000) {
        wm.lastAutoHealAt = Date.now();
        const ref = pos.markPrice > 0 ? pos.markPrice : pos.entryPrice;
        const isLong = pos.side === 'LONG';
        let safeSl: number | undefined;
        let safeTp: number | undefined;

        if (needSl && ref > 0) {
          const atrSl = sig?.levels.stopLoss;
          const validAtrSl =
            atrSl && (isLong ? atrSl < ref * 0.996 : atrSl > ref * 1.004);
          let candidateSl = validAtrSl ? (atrSl as number) : isLong ? ref * 0.98 : ref * 1.02;
          if (pos.liquidationPrice > 0) {
            if (isLong && candidateSl <= pos.liquidationPrice * 1.01) {
              candidateSl = Math.min(ref * 0.994, pos.liquidationPrice * 1.015);
            } else if (!isLong && candidateSl >= pos.liquidationPrice * 0.99) {
              candidateSl = Math.max(ref * 1.006, pos.liquidationPrice * 0.985);
            }
          }
          if (isLong ? candidateSl < ref * 0.997 : candidateSl > ref * 1.003) {
            safeSl = formatPriceSmart(candidateSl);
          }
        }

        if (needTp && ref > 0) {
          const atrTp = sig?.levels.takeProfit2;
          const validAtrTp =
            atrTp && (isLong ? atrTp > ref * 1.004 : atrTp < ref * 0.996);
          const candidateTp = validAtrTp
            ? (atrTp as number)
            : isLong
              ? Math.max(ref * 1.035, pos.entryPrice * 1.025)
              : Math.min(ref * 0.965, pos.entryPrice * 0.975);
          safeTp = formatPriceSmart(candidateTp);
        }

        if (safeSl || safeTp) {
          const healRes = await updateFuturesPositionTpSl({
            symbol: pos.symbol,
            stopLoss: safeSl,
            takeProfit: safeTp,
            automated: true,
          });
          if (healRes.ok) {
            healedSymbols.add(pos.symbol.toUpperCase());
            const placedSl = healRes.protectiveOrders.find((p) => p.type === 'SL' && !p.status.startsWith('ERR:'));
            const placedTp = healRes.protectiveOrders.find((p) => p.type === 'TP' && !p.status.startsWith('ERR:'));
            if (placedSl) {
              pos.stopLoss = placedSl.price;
              wm.targetSl = placedSl.price;
            }
            if (placedTp) {
              pos.takeProfit = placedTp.price;
              wm.targetTp = placedTp.price;
            }
            const bracketDetail = healRes.protectiveOrders.map((b) => `${b.type} $${b.price} [${b.status}]`).join(' · ');
            appendDailyEvent({
              kind: 'RISK_GUARD',
              severity: 'action',
              symbol: pos.symbol,
              market: 'FUTURES',
              title: `Auto-Attached Missing SL/TP on ${pos.side} ${pos.symbol}`,
              detail: bracketDetail,
            });
            void emitTradeTelegramEvent({
              type: 'PROTECTION_ACTION',
              symbol: pos.symbol,
              market: 'FUTURES',
              action: `AUTO-ATTACHED ${pos.side} SL/TP`,
              reason: bracketDetail,
            }).catch(() => {});
          }
        }
      }
    }
  }

  const futuresUnrealized = account.futuresPositions.reduce(
    (sum, p) => sum + (Number.isFinite(p.unrealizedProfit) ? p.unrealizedProfit : 0),
    0
  );
  const stockUnrealizedNow = stockPositions.reduce(
    (sum, p) => sum + (Number.isFinite(p.unrealizedPnlUsdt) ? p.unrealizedPnlUsdt : 0),
    0
  );
  const totalUnrealized = futuresUnrealized + stockUnrealizedNow;
  lastAccountUnrealizedPnlUsdt = roundTo(futuresUnrealized, 2);

  const priceFallback = new Map<string, number>();
  for (const p of account.futuresPositions) {
    if (p.markPrice > 0) priceFallback.set(p.symbol, p.markPrice);
  }
  const activeFutSyms = new Set(account.futuresPositions.map((p) => p.symbol.toUpperCase()));

  const drawdownNow =
    totalUnrealized < 0 && Math.abs(totalUnrealized) >= config.dailyLossStopUsdt;
  if (drawdownNow && !dailyLossStopBreached) {
    note.metrics.drawdownHaltTriggered = true;
    appendDailyEvent({
      kind: 'RISK_GUARD',
      severity: 'warn',
      title: `Daily Loss Stop Triggered (-$${roundTo(Math.abs(totalUnrealized), 2)})`,
      detail: `Open unrealized loss exceeded $${config.dailyLossStopUsdt} daily protection floor. New entries paused & weak losing positions queued for trimming.`,
      amountUsdt: roundTo(totalUnrealized, 2),
    });
    pushAudit({
      action: 'SECURITY_EVENT',
      status: 'BLOCKED',
      env: envCfg.env,
      automated: trigger === 'auto',
      summary: `24/7 Autopilot daily loss stop triggered at -$${roundTo(Math.abs(totalUnrealized), 2)} (limit $${config.dailyLossStopUsdt}).`,
    });
  }
  dailyLossStopBreached = drawdownNow;

  const ordersEval = evaluateOpenOrders(
    account.openOrders,
    signalMap,
    priceFallback,
    activeFutSyms,
    spotProtectedSymbols,
    config
  );
  const posEval = evaluateFuturesPositions(
    account.futuresPositions,
    signalMap,
    config,
    drawdownNow,
    healedSymbols
  );

  let cancelledCount = 0;
  let closedCount = 0;
  let dryRunFlags = 0;

  if (config.protectCapitalEnabled) {
    // 1. Cancel hopeless / reversed / stale / over-diversified open orders
    for (const ord of ordersEval) {
      if (ord.verdict === 'KEEP') continue;
      if (config.dryRunProtectionOnly) {
        ord.actionTaken = 'DRY_RUN_FLAGGED';
        dryRunFlags += 1;
        note.metrics.protectionDryRunFlags += 1;
        appendDailyEvent({
          kind: 'PROTECTION_DRY_RUN',
          severity: 'info',
          symbol: ord.symbol,
          market: ord.market,
          title: `[Dry-Run] Would cancel ${ord.side} ${ord.symbol} (${ord.verdict.replace('CANCEL_', '')})`,
          detail: ord.reason,
          recoveryPct: ord.stabilizationPct,
          amountUsdt: ord.notionalUsdt,
        });
        continue;
      }

      const res = await cancelBinanceOrder(ord.market, ord.symbol, ord.orderId);
      if (res.ok) {
        ord.actionTaken = 'CANCELLED';
        cancelledCount += 1;
        note.metrics.estimatedRiskProtectedUsdt = roundTo(
          note.metrics.estimatedRiskProtectedUsdt + ord.notionalUsdt * 0.03,
          2
        );
        if (ord.verdict === 'CANCEL_DIVERSE') note.metrics.ordersCancelledDiverse += 1;
        else if (ord.verdict === 'CANCEL_REVERSED') note.metrics.ordersCancelledReversed += 1;
        else if (ord.verdict === 'CANCEL_STALE') note.metrics.ordersCancelledStale += 1;
        else note.metrics.ordersCancelledHopeless += 1;

        appendDailyEvent({
          kind:
            ord.verdict === 'CANCEL_DIVERSE'
              ? 'ORDER_CANCELLED_DIVERSE'
              : 'ORDER_CANCELLED_HOPELESS',
          severity: 'action',
          symbol: ord.symbol,
          market: ord.market,
          title: `Cancelled ${ord.market} ${ord.side} ${ord.symbol} #${ord.orderId.slice(-6)}`,
          detail: ord.reason,
          recoveryPct: ord.stabilizationPct,
          amountUsdt: ord.notionalUsdt,
        });
        void emitTradeTelegramEvent({
          type: 'PROTECTION_ACTION',
          symbol: ord.symbol,
          market: ord.market,
          action: `CANCELLED ${ord.verdict.replace('CANCEL_', '')} ORDER`,
          reason: ord.reason,
          amountUsdt: ord.notionalUsdt,
        }).catch(() => {});
      } else {
        ord.actionTaken = 'CANCEL_FAILED';
        ord.actionError = res.error;
      }
    }

    // 2. Close unrecoverable / unstabilizing Futures positions
    for (const pos of posEval) {
      if (pos.verdict === 'HOLD' || pos.verdict === 'WATCH') continue;
      if (config.dryRunProtectionOnly) {
        pos.actionTaken = 'DRY_RUN_FLAGGED';
        dryRunFlags += 1;
        note.metrics.protectionDryRunFlags += 1;
        appendDailyEvent({
          kind: 'PROTECTION_DRY_RUN',
          severity: 'warn',
          symbol: pos.symbol,
          market: 'FUTURES',
          title: `[Dry-Run] Would close ${pos.side} ${pos.symbol} (${pos.verdict.replace('CLOSE_', '')})`,
          detail: pos.reason,
          recoveryPct: pos.recoveryProbabilityPct,
          amountUsdt: pos.unrealizedPnlUsdt,
        });
        continue;
      }

      const closeRes = await closeLiveFuturesPosition(pos.symbol);
      if (closeRes.ok) {
        pos.actionTaken = 'CLOSED';
        closedCount += 1;
        note.metrics.positionsClosedProtection += 1;
        const cutLoss = pos.unrealizedPnlUsdt < 0 ? Math.abs(pos.unrealizedPnlUsdt) : 0;
        note.metrics.realizedCutLossUsdt = roundTo(note.metrics.realizedCutLossUsdt + cutLoss, 2);
        // Conservative estimate of further liquidation/adverse move avoided
        note.metrics.estimatedRiskProtectedUsdt = roundTo(
          note.metrics.estimatedRiskProtectedUsdt + Math.max(pos.notionalUsdt * 0.04, cutLoss * 1.5),
          2
        );
        appendDailyEvent({
          kind: 'POSITION_CLOSED_PROTECTION',
          severity: 'action',
          symbol: pos.symbol,
          market: 'FUTURES',
          title: `Protected Account: Closed ${pos.side} ${pos.symbol}${closeRes.testOnly ? ' (TEST)' : ''}`,
          detail: pos.reason,
          recoveryPct: pos.recoveryProbabilityPct,
          amountUsdt: pos.unrealizedPnlUsdt,
        });
        if (pos.unrealizedPnlUsdt > 0) {
          void emitTradeTelegramEvent({
            type: 'WIN_PROFIT',
            symbol: pos.symbol,
            market: 'FUTURES',
            side: pos.side,
            pnlUsdt: pos.unrealizedPnlUsdt,
            roePct: pos.roePct,
            exitPrice: pos.markPrice,
            note: `Protection exit: ${pos.reason}`,
          }).catch(() => {});
        } else {
          void emitTradeTelegramEvent({
            type: 'LOSS_REALIZED',
            symbol: pos.symbol,
            market: 'FUTURES',
            side: pos.side,
            pnlUsdt: pos.unrealizedPnlUsdt,
            roePct: pos.roePct,
            exitPrice: pos.markPrice,
            note: pos.reason,
          }).catch(() => {});
        }
      } else {
        pos.actionTaken = 'CLOSE_FAILED';
        pos.actionError = closeRes.error;
      }
    }
  }

  // 3. Evaluate & Protect Open Automated Stock Positions with Full Futures-Grade Protection (LONG & SHORT)
  if (stockPositions.length > 0) {
    const stockSyms = stockPositions.map((p) => p.symbol);
    const qRes = await fetchLiveEquitiesQuotes(stockSyms).catch(() => null);
    const qMap = new Map<string, LiveEquityQuoteItem>();
    if (qRes?.ok) {
      for (const q of qRes.quotes) qMap.set(q.symbol.toUpperCase(), q);
    }
    const remaining: StockAutomatedPosition[] = [];
    for (const sp of stockPositions) {
      const liveQ = qMap.get(sp.symbol.toUpperCase());
      const sig = signalMap.get(`STOCKS:${sp.symbol.toUpperCase()}`);
      const isLong = sp.side !== 'SHORT';
      const dirSign = isLong ? 1 : -1;
      const lev = Math.max(1, sp.leverage || 1);
      const marginBase = sp.marginUsdt > 0 ? sp.marginUsdt : sp.notionalUsdt / lev;
      const mark = liveQ?.price && liveQ.price > 0 ? liveQ.price : sig?.metrics.price ?? sp.markPrice;
      sp.markPrice = formatPriceSmart(mark);
      sp.peakPrice = isLong
        ? Math.max(sp.peakPrice || sp.markPrice, sp.markPrice)
        : Math.min(sp.peakPrice || sp.markPrice, sp.markPrice);

      const pnl = roundTo((sp.markPrice - sp.entryPrice) * sp.shares * dirSign, 2);
      sp.unrealizedPnlUsdt = pnl;
      sp.peakPnlUsdt = Math.max(sp.peakPnlUsdt, pnl);
      sp.roePct = marginBase > 0 ? roundTo((pnl / marginBase) * 100, 2) : 0;
      const favPct =
        sp.entryPrice > 0
          ? Math.max(0, ((sp.peakPrice - sp.entryPrice) / sp.entryPrice) * 100 * dirSign)
          : 0;
      sp.peakFavorablePct = roundTo(Math.max(sp.peakFavorablePct ?? 0, favPct), 2);
      const priceMoveAgainstPct =
        sp.entryPrice > 0
          ? roundTo(Math.max(0, -((sp.markPrice - sp.entryPrice) / sp.entryPrice) * 100 * dirSign), 2)
          : 0;

      // Trail Stop-Loss to breakeven once TP1 is reached (symmetrical LONG / SHORT)
      const hitTp1 = isLong ? sp.markPrice >= sp.sellTarget1 : sp.markPrice <= sp.sellTarget1;
      if (hitTp1 && !sp.tp1Trimmed) {
        sp.tp1Trimmed = true;
        sp.stopLoss = isLong
          ? Math.max(sp.stopLoss, roundTo(sp.entryPrice * 1.001, 2))
          : Math.min(sp.stopLoss, roundTo(sp.entryPrice * 0.999, 2));
        appendDailyEvent({
          kind: 'RISK_GUARD',
          severity: 'ok',
          symbol: sp.symbol,
          market: 'STOCKS',
          title: `Stock TP1 Hit (${sp.side} ${sp.symbol}) — Stop Trailed to Breakeven $${sp.stopLoss}`,
          detail: `Live $${sp.markPrice} reached TP1 $${sp.sellTarget1}. Trailing runner toward TP2 $${sp.sellTarget2}.`,
          amountUsdt: pnl,
        });
      }

      // Evaluate Recovery Probability & Futures-grade exit conditions
      const sigDir: SignalDirection = sig?.direction ?? 'NEUTRAL';
      const sigScore = sig?.score ?? 50;
      const alignedWithPos = (isLong && sigDir === 'LONG') || (!isLong && sigDir === 'SHORT');
      const opposedToPos = (isLong && sigDir === 'SHORT') || (!isLong && sigDir === 'LONG');
      const momentumAgainst = Boolean(
        sig &&
          ((isLong && sig.metrics.ema9_15m < sig.metrics.ema21_15m && !sig.metrics.macdSlopeUp) ||
            (!isLong && sig.metrics.ema9_15m > sig.metrics.ema21_15m && sig.metrics.macdSlopeUp))
      );
      const obvAgainst = Boolean(
        sig && ((isLong && sig.metrics.obvSlopePct < -12) || (!isLong && sig.metrics.obvSlopePct > 12))
      );

      let rec = 60;
      if (alignedWithPos) rec += sig?.mtfBias.alignedCount === 3 ? 20 : 11;
      else if (opposedToPos) {
        rec -= sig?.mtfBias.alignedCount === 3 ? 34 : 24;
        if (sig && sig.metrics.adx1h >= 28) rec -= 15;
        else if (sig && sig.metrics.adx1h >= 21) rec -= 10;
        if (momentumAgainst) rec -= 8;
        if (obvAgainst) rec -= 6;
      } else if (momentumAgainst) {
        rec -= 12;
      }
      if (sig?.regime === 'VOLATILE_CHOP') rec -= 8;
      rec -= Math.min(30, priceMoveAgainstPct * 7.5);
      const profitGivebackRatio = sp.peakPnlUsdt > 0.2 ? (sp.peakPnlUsdt - pnl) / sp.peakPnlUsdt : 0;
      if (sp.peakPnlUsdt >= 1.25 && profitGivebackRatio >= 0.45 && (opposedToPos || momentumAgainst)) {
        rec -= 16;
      }
      const recoveryProb = Math.round(clampNum(rec, 2, 98, 50));
      sp.recoveryProbabilityPct = recoveryProb;

      const lossUsdt = pnl < 0 ? Math.abs(pnl) : 0;
      const reachedProgress = sp.peakPnlUsdt >= 0.9 || (sp.peakFavorablePct ?? 0) >= 0.45;
      const hitTp2 = isLong ? sp.markPrice >= sp.sellTarget2 : sp.markPrice <= sp.sellTarget2;
      const hitStop = isLong ? sp.markPrice <= sp.stopLoss : sp.markPrice >= sp.stopLoss;
      const closeHardLoss =
        config.autoCloseHopelessPositions &&
        (lossUsdt >= config.maxPositionLossUsdt || priceMoveAgainstPct >= config.maxPositionLossPct) &&
        lossUsdt >= config.minLossToTriggerUsdt;
      const missedTpAndReversed =
        config.autoCloseHopelessPositions &&
        reachedProgress &&
        profitGivebackRatio >= 0.4 &&
        (opposedToPos || momentumAgainst) &&
        recoveryProb < Math.max(54, config.minRecoveryProbabilityPct + 18);
      const reversedOppositeNoReturn =
        config.autoCloseHopelessPositions &&
        opposedToPos &&
        ((sig?.mtfBias.alignedCount ?? 0) >= 2 || momentumAgainst) &&
        (sigScore >= 54 || (sig?.metrics.adx1h ?? 0) >= 18) &&
        (priceMoveAgainstPct >= 0.3 || lossUsdt >= 0.3 || pnl <= 0.15) &&
        recoveryProb < Math.max(46, config.minRecoveryProbabilityPct + 10);
      const closeNoHope =
        config.autoCloseHopelessPositions &&
        lossUsdt >= config.minLossToTriggerUsdt &&
        recoveryProb < config.minRecoveryProbabilityPct;

      let verdict: PositionProtectionVerdict = 'HOLD';
      let reason =
        pnl >= 0
          ? `In profit (+$${pnl}${sp.peakPnlUsdt > 0.25 ? ` / peak +$${roundTo(sp.peakPnlUsdt, 2)}` : ''}) · continuation ${recoveryProb}%`
          : `Drawdown (-$${roundTo(lossUsdt, 2)}) · recovery probability ${recoveryProb}%`;

      if (closeHardLoss) {
        verdict = 'CLOSE_HARD_LOSS';
        reason = `Hard loss cap reached (-$${roundTo(lossUsdt, 2)} / -${priceMoveAgainstPct}% adverse).`;
      } else if (missedTpAndReversed) {
        verdict = 'CLOSE_TP_REVERSAL';
        reason = `Missed TP2 & reversed: peaked +$${roundTo(sp.peakPnlUsdt, 2)}, gave back ${Math.round(profitGivebackRatio * 100)}% (${recoveryProb}% prob) — closed to lock/protect capital.`;
      } else if (reversedOppositeNoReturn) {
        verdict = 'CLOSE_REVERSED';
        reason = `Opposite MTF trend reversal (${sig?.mtfBias.label ?? 'REV'}, ${recoveryProb}% prob) — exited ${sp.side} early.`;
      } else if (closeNoHope) {
        verdict = 'CLOSE_NO_HOPE';
        reason = `Low recovery probability (${recoveryProb}% < ${config.minRecoveryProbabilityPct}%) — cut at -$${roundTo(lossUsdt, 2)}.`;
      } else if (
        (lossUsdt >= 0.4 && recoveryProb < config.minRecoveryProbabilityPct + 14) ||
        (opposedToPos && priceMoveAgainstPct >= 0.25)
      ) {
        verdict = 'WATCH';
        reason = `Watching reversal risk (${sig?.mtfBias.label ?? 'NEUTRAL'}, ${recoveryProb}% return prob).`;
      }
      sp.verdict = verdict;
      sp.protectionReason = reason;

      const shouldAutoClose =
        config.protectCapitalEnabled &&
        !config.dryRunProtectionOnly &&
        (hitTp2 || hitStop || verdict !== 'HOLD' && verdict !== 'WATCH');

      if (shouldAutoClose) {
        closedCount += 1;
        stockRealizedPnlUsdt = roundTo(stockRealizedPnlUsdt + pnl, 2);
        const closeReason = hitTp2
          ? `Reached TP2 ($${sp.sellTarget2}) — took automated profit`
          : hitStop
            ? `Hit Stop-Loss ($${sp.stopLoss})`
            : reason;
        if (pnl < 0) {
          note.metrics.positionsClosedProtection += 1;
          note.metrics.realizedCutLossUsdt = roundTo(note.metrics.realizedCutLossUsdt + Math.abs(pnl), 2);
        }
        appendDailyEvent({
          kind: pnl >= 0 ? 'ORDER_EXECUTED' : 'POSITION_CLOSED_PROTECTION',
          severity: pnl >= 0 ? 'ok' : 'action',
          symbol: sp.symbol,
          market: 'STOCKS',
          title: `${pnl >= 0 ? 'Stock Profit Taken' : 'Stock Protected Close'}: ${sp.side} ${sp.symbol} ($${pnl >= 0 ? '+' : ''}${pnl})`,
          detail: `${closeReason} @ $${sp.markPrice} (Entry $${sp.entryPrice}, ROE ${sp.roePct >= 0 ? '+' : ''}${sp.roePct}%).`,
          recoveryPct: recoveryProb,
          amountUsdt: pnl,
        });
        void emitTradeTelegramEvent({
          type: pnl >= 0 ? 'WIN_PROFIT' : 'LOSS_REALIZED',
          symbol: sp.symbol,
          market: 'STOCKS',
          side: sp.side,
          pnlUsdt: pnl,
          roePct: sp.roePct,
          exitPrice: sp.markPrice,
          note: closeReason,
        }).catch(() => {});
        continue;
      }
      remaining.push(sp);
    }
    stockPositions = remaining;
  }

  evaluatedOrders = ordersEval;
  evaluatedPositions = posEval;
  lastSweepAt = Date.now();
  updateNoteHeadline(note);
  saveStateToDisk();

  updateWatchedPositionsForSubSecondShield(
    account.futuresPositions.map((p) => {
      const wm = positionWatermarks.get(`FUTURES:${p.symbol.toUpperCase()}:${p.side}`);
      return {
        symbol: p.symbol,
        side: p.side,
        entryPrice: p.entryPrice > 0 ? p.entryPrice : p.markPrice,
        stopLoss: p.stopLoss,
        takeProfit: p.takeProfit,
        peakPrice: wm?.peakPrice ?? (p.markPrice > 0 ? p.markPrice : p.entryPrice),
      };
    })
  );
  recordProtectionSweepTelemetry({
    enabled: config.protectCapitalEnabled && !policy.killSwitchActive,
    dryRun: config.dryRunProtectionOnly,
    latencyMs: performance.now() - sweepStartedMs,
    futuresPositionsCount: posEval.length,
    stockPositionsCount: stockPositions.length,
    openOrdersCount: ordersEval.length,
    cancelledCount,
    closedCount,
    healedCount: healedSymbols.size,
    actionSummary:
      cancelledCount > 0 || closedCount > 0 || healedSymbols.size > 0
        ? `Cancelled ${cancelledCount} · Closed ${closedCount} · Healed ${healedSymbols.size}`
        : null,
  });

  return {
    ok: true,
    evaluatedOrders: ordersEval,
    evaluatedPositions: posEval,
    cancelledCount,
    closedCount,
    dryRunFlags,
    dailyLossStopBreached: drawdownNow,
  };
  } finally {
    protectionSweepInFlight = false;
  }
}

function buildSinglePairAiPayload(s: UpgradedStrongSignal): SinglePairAnalysisInput {
  return {
    id: s.id,
    symbol: s.symbol,
    market: s.market,
    direction: s.direction === 'SHORT' ? 'SHORT' : 'LONG',
    score: s.score,
    grade: s.grade,
    regime: s.regime,
    mtfLabel: s.mtfBias.label,
    price: s.metrics.price,
    stopLoss: s.levels.stopLoss,
    takeProfit1: s.levels.takeProfit1,
    takeProfit2: s.levels.takeProfit2,
    riskReward: s.levels.riskReward,
    stabilizationPct: s.stabilizationProbabilityPct,
    ema200DistPct: s.metrics.ema200DistPct,
    adx1h: s.metrics.adx1h,
    plusDi: s.metrics.plusDi1h,
    minusDi: s.metrics.minusDi1h,
    rsi15m: s.metrics.rsi15m,
    rsi1h: s.metrics.rsi1h,
    stochRsiK: s.metrics.stochRsiK,
    stochRsiD: s.metrics.stochRsiD,
    macdHist: s.metrics.macdHist15m,
    macdSlopeUp: s.metrics.macdSlopeUp,
    bbWidthPct: s.metrics.bbWidthPct,
    bbPositionPct: s.metrics.bbPositionPct,
    bbSqueeze: s.metrics.bbSqueeze,
    volumeRatio15m: s.metrics.volumeRatio15m,
    obvSlopePct: s.metrics.obvSlopePct,
    vwapDistancePct: s.metrics.vwapDistancePct,
    vwapZScore: s.metrics.vwapZScore,
    atrPct15m: s.metrics.atrPct15m,
    distToSupportPct: s.metrics.distToSupportPct,
    distToResistancePct: s.metrics.distToResistancePct,
    srHeadroomRatio: s.metrics.srHeadroomRatio,
    spreadBps: s.metrics.spreadBps,
    bookImbalancePct: s.metrics.bookImbalancePct,
    fundingRatePct: s.metrics.fundingRatePct,
    passedGates: s.gates.filter((g) => g.passed).map((g) => g.label),
    failedGates: s.gates.filter((g) => !g.passed).map((g) => g.label),
    lossMinPassed: s.lossMinShield.passed,
    lossMinRiskScore: s.lossMinShield.riskScore,
    lossMinScaleFactor: s.lossMinShield.positionScaleFactor,
    lossMinWarnings: s.lossMinShield.checks.filter((c) => !c.passed).map((c) => `${c.label}: ${c.detail}`),
  };
}

function applySinglePairAiResult(
  sig: UpgradedStrongSignal,
  res: SinglePairAnalysisResult,
  cfg: AutopilotConfig
): void {
  sig.aiAnalysis = {
    verdict: res.verdict,
    thesis: res.thesis,
    indicatorConfluence: res.indicatorConfluence,
    lossPreventionNote: res.lossPreventionNote,
    riskWarning: res.riskWarning,
    executionEdge: res.executionEdge,
    recommendedSizePct: res.recommendedSizePct,
    model: res.model,
    analyzedAt: res.generatedAt,
  };

  if (res.verdict === 'CONFLICT') {
    if (sig.qualifiedForAutoExec) {
      sig.qualifiedForAutoExec = false;
      sig.skipReason = `Blocked CONFLICT by Single-Pair AI Analyst: ${res.riskWarning}`;
      sig.summary = `${sig.direction} (${sig.score}/100) · ${sig.skipReason}`;
    }
    sig.recommendedNotionalUsdt = 0;
  } else if (sig.qualifiedForAutoExec && cfg.scaleSizeByAnalysis) {
    const aiFraction = Math.max(0.4, Math.min(1, res.recommendedSizePct / 100));
    const combinedScale = Math.min(sig.lossMinShield.positionScaleFactor, aiFraction);
    sig.recommendedNotionalUsdt = Math.max(10, roundTo(cfg.notionalUsdt * combinedScale, 2));
  }
}

async function enrichSignalsWithIntegratedAnalysis(
  signals: UpgradedStrongSignal[],
  opts: {
    forceAnalysis?: boolean;
    trigger: 'auto' | 'manual' | 'boot-preview';
    universeStats: UniverseScanStats | null;
  }
): Promise<{ signals: UpgradedStrongSignal[]; summary: ScanAnalysisSummary }> {
  const bullCount = signals.filter((s) => s.direction === 'LONG').length;
  const bearCount = signals.filter((s) => s.direction === 'SHORT').length;
  const neutralCount = signals.filter((s) => s.direction === 'NEUTRAL').length;
  const avgAdx =
    signals.length > 0
      ? roundTo(signals.reduce((acc, s) => acc + s.metrics.adx1h, 0) / signals.length, 1)
      : 0;
  const avgScore =
    signals.length > 0
      ? Math.round(signals.reduce((acc, s) => acc + s.score, 0) / signals.length)
      : 0;
  const shieldBlockedCount = signals.filter((s) => !s.lossMinShield.passed && s.direction !== 'NEUTRAL').length;
  const shieldScaledCount = signals.filter(
    (s) => s.lossMinShield.passed && s.lossMinShield.positionScaleFactor < 0.99 && s.direction !== 'NEUTRAL'
  ).length;

  // Analyze top 4 directional candidates SEQUENTIALLY — ONE PAIR AT A TIME — for deep indicator inspection
  const singlePairQueue = signals
    .filter((s) => s.direction !== 'NEUTRAL' && !(s.market === 'STOCKS' && s.direction === 'SHORT'))
    .sort((a, b) => {
      if (a.lossMinShield.passed !== b.lossMinShield.passed) return a.lossMinShield.passed ? -1 : 1;
      return b.score - a.score;
    })
    .slice(0, 4);

  const stockCount = signals.filter((s) => s.market === 'STOCKS').length;
  const universePrefix = opts.universeStats
    ? `Scanned ${opts.universeStats.totalRawPairs} live Futures pairs${stockCount > 0 ? ` + ${stockCount} US Stocks/ETFs` : ''} -> shortlisted ${opts.universeStats.shortlistedCount} liquid pairs. `
    : `Scanned ${signals.length} Futures & Stock setups. `;

  const fallbackBrief = `${universePrefix}${bullCount} LONG / ${bearCount} SHORT / ${neutralCount} NEUTRAL · avg ADX ${avgAdx} · Loss-Min Shield blocked ${shieldBlockedCount} extended/thin setup(s).`;

  if (!isAiAnalystConfigured()) {
    return {
      signals,
      summary: {
        analyzedAt: Date.now(),
        status: 'AI_UNAVAILABLE',
        marketBrief: `${fallbackBrief} Quantitative multi-indicator diagnostics active; attach GEMINI_API_KEY on server for sequential single-pair AI validation.`,
        confirmedCount: 0,
        cautionCount: 0,
        conflictCount: 0,
        bullCount,
        bearCount,
        neutralCount,
        avgAdx,
        avgScore,
        shieldBlockedCount,
        shieldScaledCount,
        universeStats: opts.universeStats,
        error: 'Gemini AI key is not configured on this server; quantitative multi-indicator analysis remains active.',
      },
    };
  }

  if (singlePairQueue.length === 0) {
    return {
      signals,
      summary: {
        analyzedAt: Date.now(),
        status: 'QUANT_ONLY',
        marketBrief: `${fallbackBrief} Market lacks clear directional bias for single-pair AI validation.`,
        confirmedCount: 0,
        cautionCount: 0,
        conflictCount: 0,
        bullCount,
        bearCount,
        neutralCount,
        avgAdx,
        avgScore,
        shieldBlockedCount,
        shieldScaledCount,
        universeStats: opts.universeStats,
      },
    };
  }

  const barBucket = Math.floor(Date.now() / (15 * 60_000));
  const envCfg = getEnvConfig();
  let modelUsed = '';
  let latestAnalyzedAt = 0;
  let lastAiErr: string | undefined;

  // Prune old cache entries gently
  if (singlePairAiCache.size > 48) {
    const nowMs = Date.now();
    for (const [k, v] of singlePairAiCache.entries()) {
      if (nowMs - v.analyzedAt > 30 * 60_000) singlePairAiCache.delete(k);
    }
  }

  // Sequential single-pair loop: inspect ONE pair deeply at a time with full indicator dossier
  let liveCallsMade = 0;
  for (const sig of singlePairQueue) {
    const cacheKey = `${envCfg.env}:${sig.market}:${sig.symbol}:${sig.direction}:${barBucket}`;
    const cached = singlePairAiCache.get(cacheKey);
    if (!opts.forceAnalysis && cached && Date.now() - cached.analyzedAt < 12 * 60_000) {
      applySinglePairAiResult(sig, cached.result, config);
      modelUsed = modelUsed || cached.result.model;
      latestAnalyzedAt = Math.max(latestAnalyzedAt, cached.analyzedAt);
      continue;
    }

    if (liveCallsMade > 0) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    try {
      const payload = buildSinglePairAiPayload(sig);
      const res = await analyzeSinglePairSignal(payload, envCfg.env);
      liveCallsMade += 1;
      singlePairAiCache.set(cacheKey, { analyzedAt: res.generatedAt, result: res });
      applySinglePairAiResult(sig, res, config);
      modelUsed = modelUsed || res.model;
      latestAnalyzedAt = Math.max(latestAnalyzedAt, res.generatedAt);
    } catch (err) {
      lastAiErr = classifyAiError(err).message;
      // Stop loop immediately on hard quota/auth failures rather than hammering upstream
      const lower = lastAiErr.toLowerCase();
      if (lower.includes('quota') || lower.includes('credentials')) break;
    }
  }

  let confirmedCount = 0;
  let cautionCount = 0;
  let conflictCount = 0;
  for (const s of signals) {
    if (!s.aiAnalysis) continue;
    if (s.aiAnalysis.verdict === 'CONFIRMED') confirmedCount += 1;
    else if (s.aiAnalysis.verdict === 'CAUTION') cautionCount += 1;
    else if (s.aiAnalysis.verdict === 'CONFLICT') conflictCount += 1;
  }

  // Sort qualified CONFIRMED setups to top, then CAUTION, then score
  const rankVerdict = (s: UpgradedStrongSignal): number => {
    if (!s.aiAnalysis) return 1;
    if (s.aiAnalysis.verdict === 'CONFIRMED') return 0;
    if (s.aiAnalysis.verdict === 'CAUTION') return 2;
    return 3;
  };
  signals.sort((a, b) => {
    if (a.qualifiedForAutoExec !== b.qualifiedForAutoExec) {
      return a.qualifiedForAutoExec ? -1 : 1;
    }
    const va = rankVerdict(a);
    const vb = rankVerdict(b);
    if (va !== vb) return va - vb;
    return b.score - a.score;
  });

  const evaluatedCount = confirmedCount + cautionCount + conflictCount;
  const status: ScanAnalysisSummary['status'] =
    evaluatedCount > 0 ? 'AI_SYNTHESIZED' : lastAiErr ? 'AI_ERROR' : 'QUANT_ONLY';

  const topWinner = signals.find((s) => s.aiAnalysis?.verdict === 'CONFIRMED') ?? signals[0];
  const briefSummary =
    evaluatedCount > 0 && topWinner
      ? `${universePrefix}Evaluated top ${evaluatedCount} setups one pair at a time -> ${confirmedCount} CONFIRMED, ${cautionCount} CAUTION, ${conflictCount} CONFLICT (${shieldBlockedCount} Shield-blocked). Lead setup: ${topWinner.symbol} (${topWinner.market} ${topWinner.direction} ${topWinner.score}/100, R:R ${topWinner.levels.riskReward}:1).`
      : fallbackBrief;

  return {
    signals,
    summary: {
      analyzedAt: latestAnalyzedAt || Date.now(),
      status,
      model: modelUsed || undefined,
      marketBrief: briefSummary,
      confirmedCount,
      cautionCount,
      conflictCount,
      bullCount,
      bearCount,
      neutralCount,
      avgAdx,
      avgScore,
      shieldBlockedCount,
      shieldScaledCount,
      universeStats: opts.universeStats,
      error: evaluatedCount === 0 ? lastAiErr : undefined,
    },
  };
}

/**
 * On-demand single-pair deep indicator + Gemini AI inspection for Futures pairs or US Stocks/ETFs.
 * Automated Spot trading is suspended and returns 400.
 */
export async function analyzeSingleAutopilotPair(
  symbolRaw: string,
  marketRaw: BinanceMarket | 'STOCKS'
): Promise<
  | { ok: true; signal: UpgradedStrongSignal }
  | { ok: false; statusCode: number; error: string }
> {
  if (marketRaw === 'SPOT') {
    return {
      ok: false,
      statusCode: 400,
      error: 'Automated Spot trading is suspended. Analyze Futures pairs or US Stocks/ETFs instead.',
    };
  }

  const symbol = String(symbolRaw || '').trim().toUpperCase();
  const isStock = marketRaw === 'STOCKS';

  if (isStock) {
    if (!ALLOWED_STOCK_SET.has(symbol)) {
      return {
        ok: false,
        statusCode: 400,
        error: `Unsupported Stock/ETF ticker "${symbol}". Choose a supported US Stock or ETF (e.g. NVDA, AAPL, SPY).`,
      };
    }
  } else {
    if (!SYMBOL_RE.test(symbol)) {
      return { ok: false, statusCode: 400, error: 'Invalid Binance Futures trading symbol.' };
    }
    approveUniverseScannedSymbols([symbol]);
  }

  let sig: UpgradedStrongSignal | null = null;
  if (isStock) {
    const qRes = await fetchLiveEquitiesQuotes([symbol]).catch(() => null);
    const liveQuote = qRes?.ok ? qRes.quotes.find((q) => q.symbol.toUpperCase() === symbol) : undefined;
    sig = await analyzeStockStrongSignal(symbol, liveQuote, config);
    if (!sig) {
      return {
        ok: false,
        statusCode: 502,
        error: `Unable to load live US Stock/ETF chart data for ${symbol}.`,
      };
    }
  } else {
    const fundingMap = new Map<string, LiveFuturesMetricItem>();
    const fRes = await fetchLiveFuturesMetrics([symbol]);
    if (fRes.ok) {
      for (const item of fRes.items) fundingMap.set(item.symbol.toUpperCase(), item);
    }
    sig = await analyzeSymbolStrongSignal(symbol, 'FUTURES', fundingMap, config);
    if (!sig) {
      return {
        ok: false,
        statusCode: 502,
        error: `Unable to load live multi-timeframe Binance Futures candles for ${symbol}.`,
      };
    }
  }

  if (isAiAnalystConfigured() && sig.direction !== 'NEUTRAL' && !(sig.market === 'STOCKS' && sig.direction === 'SHORT')) {
    try {
      const envCfg = getEnvConfig();
      const res = await analyzeSinglePairSignal(buildSinglePairAiPayload(sig), envCfg.env);
      const barBucket = Math.floor(Date.now() / (15 * 60_000));
      const cacheKey = `${envCfg.env}:${sig.market}:${sig.symbol}:${sig.direction}:${barBucket}`;
      singlePairAiCache.set(cacheKey, { analyzedAt: res.generatedAt, result: res });
      applySinglePairAiResult(sig, res, config);
    } catch (err) {
      const classified = classifyAiError(err);
      return {
        ok: false,
        statusCode: classified.status,
        error: classified.message,
      };
    }
  }

  // Splice updated single-pair dossier into latestSignals so dashboard reflects immediately
  const idx = latestSignals.findIndex((x) => x.symbol === sig!.symbol && x.market === sig!.market);
  if (idx >= 0) latestSignals[idx] = sig;
  else latestSignals.unshift(sig);

  if (latestScanAnalysis) {
    latestScanAnalysis.confirmedCount = latestSignals.filter((x) => x.aiAnalysis?.verdict === 'CONFIRMED').length;
    latestScanAnalysis.cautionCount = latestSignals.filter((x) => x.aiAnalysis?.verdict === 'CAUTION').length;
    latestScanAnalysis.conflictCount = latestSignals.filter((x) => x.aiAnalysis?.verdict === 'CONFLICT').length;
    latestScanAnalysis.analyzedAt = Date.now();
  }

  return { ok: true, signal: sig };
}

export async function runAutopilotCycle(opts?: {
  trigger?: 'auto' | 'manual' | 'boot-preview';
  allowExecution?: boolean;
  forceAnalysis?: boolean;
}): Promise<{
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  signalsCount: number;
  strongCount: number;
  executedCount: number;
  cancelledCount: number;
  closedCount: number;
  durationMs: number;
}> {
  if (cycleInFlight) {
    return {
      ok: true,
      skipped: true,
      reason: 'Cycle already in progress.',
      signalsCount: latestSignals.length,
      strongCount: latestSignals.filter((s) => s.qualifiedForAutoExec).length,
      executedCount: 0,
      cancelledCount: 0,
      closedCount: 0,
      durationMs: 0,
    };
  }

  cycleInFlight = true;
  const started = Date.now();
  const trigger = opts?.trigger ?? 'manual';
  const allowExecution = opts?.allowExecution ?? (trigger !== 'boot-preview');
  const note = getOrCreateTodayNote();
  const envCfg = getEnvConfig();
  const policy = getRiskPolicy();

  let executedCount = 0;
  let cancelledCount = 0;
  let closedCount = 0;

  try {
    // Stage 0 (PRIORITY #1): Protect account capital & attach any missing SL/TP brackets FIRST
    let account: BinanceAccountSnapshot | null = null;
    if (trigger !== 'boot-preview' && (envCfg.keysConfigured || stockPositions.length > 0)) {
      const earlySweep = await runProtectionSweep({
        trigger: trigger === 'auto' ? 'auto' : 'manual',
      });
      cancelledCount = earlySweep.cancelledCount;
      closedCount = earlySweep.closedCount;
    }

    // Stage 1: Specialized Market Engines (Scanning First -> Sub-Second Collector)
    let universeStats: UniverseScanStats | null = null;
    const includeFutures = config.marketScope === 'FUTURES' || config.marketScope === 'BOTH';
    const includeStocks = config.marketScope === 'STOCKS' || config.marketScope === 'BOTH';

    const futStage1 = includeFutures
      ? await scanFuturesUniverseStage1({
          watchlist: config.symbols,
          scanFullMarketUniverse: config.scanFullMarketUniverse,
          maxShortlist: 14,
        })
      : null;
    const stockStage1 = includeStocks
      ? await scanStockUniverseStage1(config.stockSymbols.slice(0, 10))
      : null;

    if (futStage1?.universeStats) {
      universeStats = futStage1.universeStats;
    }

    const targets: Array<{ symbol: string; market: AutopilotSignalMarket; meta?: UniverseScanCandidate }> = [];
    if (futStage1) targets.push(...futStage1.candidates);
    if (stockStage1) {
      for (const s of stockStage1.symbols) {
        targets.push({ symbol: s, market: 'STOCKS' });
      }
    }

    // Stage 2: Pro Multi-Indicator Analysis Engine
    const stage2Started = performance.now();
    const scanResult = await scanAllSignals(
      targets.length > 0 ? targets : [...config.symbols, ...config.stockSymbols.slice(0, 10)],
      config.marketScope,
      config
    );
    const { signals, signalMap } = scanResult;

    // Stage 3: Sequential Single-Pair Deep Indicator & AI Analysis
    const integrated = await enrichSignalsWithIntegratedAnalysis(signals, {
      forceAnalysis: Boolean(opts?.forceAnalysis),
      trigger,
      universeStats,
    });
    latestSignals = integrated.signals;
    latestScanAnalysis = integrated.summary;
    const strongSignals = latestSignals.filter((s) => s.qualifiedForAutoExec);

    const futAnalyzed = latestSignals.filter((s) => s.market === 'FUTURES');
    if (includeFutures) {
      const topFut = futAnalyzed.find((s) => s.qualifiedForAutoExec) ?? futAnalyzed[0] ?? null;
      recordFuturesStage2Summary({
        analyzedCount: futAnalyzed.length,
        qualified: futAnalyzed.filter((s) => s.qualifiedForAutoExec).length,
        scores: futAnalyzed.map((s) => s.score),
        topSignal: topFut
          ? { symbol: topFut.symbol, direction: topFut.direction, score: topFut.score, grade: topFut.grade }
          : null,
        totalLatencyMs: (futStage1?.stage1LatencyMs ?? 0) + (performance.now() - stage2Started),
      });
    }

    const stkAnalyzed = latestSignals.filter((s) => s.market === 'STOCKS');
    if (includeStocks) {
      const topStk = stkAnalyzed.find((s) => s.qualifiedForAutoExec) ?? stkAnalyzed[0] ?? null;
      recordStockStage2Summary({
        analyzedCount: stkAnalyzed.length,
        qualified: stkAnalyzed.filter((s) => s.qualifiedForAutoExec).length,
        longs: stkAnalyzed.filter((s) => s.direction === 'LONG').length,
        shorts: stkAnalyzed.filter((s) => s.direction === 'SHORT').length,
        scores: stkAnalyzed.map((s) => s.score),
        topSignal: topStk
          ? { symbol: topStk.symbol, direction: topStk.direction, score: topStk.score, grade: topStk.grade }
          : null,
        totalLatencyMs: (stockStage1?.stage1LatencyMs ?? 0) + (performance.now() - stage2Started),
      });
    }

    if (trigger !== 'boot-preview') {
      note.metrics.cyclesRun += 1;
      note.metrics.signalsScanned +=
        (universeStats ? universeStats.totalRawPairs : includeFutures ? config.symbols.length : 0) +
        (stockStage1 ? stockStage1.symbols.length : 0);
      note.metrics.strongSignalsFound += strongSignals.length;
    }

    // Refresh account & re-verify protection with fresh full-universe signals right before opening new trades
    if (trigger !== 'boot-preview' && (envCfg.keysConfigured || stockPositions.length > 0)) {
      account = envCfg.keysConfigured ? await fetchBinanceAccountSnapshot() : null;
      const postScanSweep = await runProtectionSweep({
        trigger: trigger === 'auto' ? 'auto' : 'manual',
        preloadedAccount: account ?? undefined,
        preloadedSignalMap: signalMap,
      });
      cancelledCount += postScanSweep.cancelledCount;
      closedCount += postScanSweep.closedCount;
      if (envCfg.keysConfigured && (postScanSweep.cancelledCount > 0 || postScanSweep.closedCount > 0)) {
        account = await fetchBinanceAccountSnapshot();
      }
    }

    // 3. Execution Routing (ONLY execution has the 3 options: AUTO | APPROVED | MANUAL)
    pruneExpiredApprovals();
    const canBaseAuto =
      allowExecution &&
      config.executionMode === 'AUTO' &&
      config.autoExecuteEntries &&
      !policy.killSwitchActive &&
      !dailyLossStopBreached &&
      (trigger === 'manual' || config.enabled);
    const canExecuteFuturesAuto = canBaseAuto && envCfg.keysConfigured && policy.autoExecEnabled;
    const canExecuteStockAuto = canBaseAuto;
    const canExecuteAnyAuto = canExecuteFuturesAuto || canExecuteStockAuto;

    const shouldQueueForApproval =
      config.executionMode === 'APPROVED' &&
      !policy.killSwitchActive &&
      !dailyLossStopBreached &&
      trigger !== 'boot-preview';

    if (strongSignals.length > 0 && trigger !== 'boot-preview') {
      const top = strongSignals[0];
      const analysisNote = top.aiAnalysis
        ? ` · AI ${top.aiAnalysis.verdict} (${top.aiAnalysis.recommendedSizePct ?? 100}% size): ${top.aiAnalysis.thesis}`
        : ` · ${top.technicalDiagnosis.edgeVerdict}`;
      const buySellSuffix = top.buySellGuide
        ? ` · Buy $${top.buySellGuide.buyZoneLow}–$${top.buySellGuide.buyZoneHigh} · Sell $${top.buySellGuide.sellTarget1}/$${top.buySellGuide.sellTarget2}`
        : '';
      appendDailyEvent({
        kind: 'SIGNAL_STRONG',
        severity: 'ok',
        symbol: top.symbol,
        market: top.market,
        title: `Strong Signal: ${top.grade} ${top.direction} ${top.symbol} (${top.score}/100)`,
        detail: `${top.summary}${buySellSuffix}${analysisNote}`,
        score: top.score,
        recoveryPct: top.stabilizationProbabilityPct,
      });
    }

    // In APPROVED mode, automatically queue top qualified strong signals with pre-calculated TP, SL & Stock Buy/Sell Guide
    if (shouldQueueForApproval && strongSignals.length > 0) {
      const nowTs = Date.now();
      for (const sig of strongSignals.slice(0, 3)) {
        const dir: 'LONG' | 'SHORT' = sig.direction === 'SHORT' ? 'SHORT' : 'LONG';
        const alreadyPending = approvalQueue.some(
          (q) => q.status === 'PENDING' && q.symbol === sig.symbol && q.market === sig.market && q.direction === dir
        );
        if (alreadyPending) continue;
        const scaledNotional = sig.recommendedNotionalUsdt > 0 ? sig.recommendedNotionalUsdt : config.notionalUsdt;
        const cautiousMode = sig.lossMinShield.positionScaleFactor < 0.85 || sig.aiAnalysis?.verdict === 'CAUTION';
        const effectiveLeverage =
          sig.market === 'FUTURES' || sig.market === 'STOCKS'
            ? Math.min(policy.maxLeverage, cautiousMode ? Math.min(config.leverage, 2) : config.leverage)
            : undefined;
        const item: PendingApprovalOrder = {
          id: uid('apr'),
          createdAt: nowTs,
          expiresAt: nowTs + 2 * 60 * 60_000,
          signalId: sig.id,
          symbol: sig.symbol,
          market: sig.market,
          direction: dir,
          side: dir === 'SHORT' ? 'SELL' : 'BUY',
          orderType: 'MARKET',
          score: sig.score,
          grade: sig.grade,
          mtfLabel: sig.mtfBias.label,
          summary: sig.summary,
          entryPrice: sig.levels.entry,
          stopLoss: sig.levels.stopLoss,
          takeProfit: sig.levels.takeProfit2,
          takeProfit1: sig.levels.takeProfit1,
          buyZoneLow: sig.buySellGuide?.buyZoneLow,
          buyZoneHigh: sig.buySellGuide?.buyZoneHigh,
          idealBuyPrice: sig.buySellGuide?.idealBuyPrice,
          riskReward: sig.levels.riskReward,
          notionalUsdt: Math.min(scaledNotional, policy.maxOrderNotionalUsdt),
          leverage: effectiveLeverage,
          marginMode: sig.market === 'FUTURES' ? 'ISOLATED' : undefined,
          sourceLabel:
            sig.market === 'STOCKS'
              ? `Stock Signal Queue (${sig.grade})`
              : `Strong Signal Queue (${sig.grade})`,
          status: 'PENDING',
        };
        approvalQueue.unshift(item);
        appendDailyEvent({
          kind: 'SIGNAL_STRONG',
          severity: 'info',
          symbol: sig.symbol,
          market: sig.market,
          title: `Queued for Approval: ${sig.market} ${dir} ${sig.symbol} ($${item.notionalUsdt})`,
          detail: sig.buySellGuide
            ? `Buy Zone $${sig.buySellGuide.buyZoneLow}–$${sig.buySellGuide.buyZoneHigh} · Sell T1 $${sig.levels.takeProfit1} / T2 $${item.takeProfit} · SL $${item.stopLoss} · R:R ${item.riskReward}:1`
            : `Awaiting approval · Entry ~${item.entryPrice} · SL ${item.stopLoss} · TP ${item.takeProfit} · R:R ${item.riskReward}:1`,
          score: sig.score,
          amountUsdt: item.notionalUsdt,
        });
      }
      if (approvalQueue.length > 40) approvalQueue = approvalQueue.slice(0, 40);
    }

    if (canExecuteAnyAuto && strongSignals.length > 0) {
      const currentPositions = account?.futuresPositions ?? [];
      const currentOpenOrders = account?.openOrders ?? [];
      const activeFuturesSymbols = new Set<string>([
        ...currentPositions.map((p) => p.symbol.toUpperCase()),
        ...currentOpenOrders.map((o) => o.symbol.toUpperCase()),
      ]);
      const activeStockSymbols = new Set<string>(stockPositions.map((p) => p.symbol.toUpperCase()));
      const longPosCount = currentPositions.filter((p) => p.side === 'LONG').length;
      const shortPosCount = currentPositions.filter((p) => p.side === 'SHORT').length;

      // Execute up to 2 highest-conviction strong signals per cycle on distinct symbols
      const executedKeysThisCycle = new Set<string>();
      for (const sig of strongSignals) {
        if (executedCount >= 2) break;
        const symUpper = sig.symbol.toUpperCase();
        const cycleKey = `${sig.market}:${symUpper}`;
        if (executedKeysThisCycle.has(cycleKey)) continue;

        if (note.metrics.ordersExecuted >= config.maxDailyTrades) {
          note.metrics.ordersSkipped += 1;
          appendDailyEvent({
            kind: 'ORDER_SKIPPED',
            severity: 'info',
            symbol: sig.symbol,
            market: sig.market,
            title: `Skipped ${sig.symbol} — daily auto-trade cap reached (${config.maxDailyTrades})`,
            detail: 'Protecting account from over-trading until next EAT trading day.',
            score: sig.score,
          });
          if (sig.score >= 72) {
            void emitTradeTelegramEvent({
              type: 'OPPORTUNITY_MISSED',
              symbol: sig.symbol,
              market: sig.market,
              direction: sig.direction,
              score: sig.score,
              price: sig.levels.entry,
              stopLoss: sig.levels.stopLoss,
              takeProfit: sig.levels.takeProfit2,
              reason: `Daily auto-trade cap reached (${config.maxDailyTrades})`,
            }).catch(() => {});
          }
          break;
        }

        const lastSymExec = lastSymbolExecutionAt.get(cycleKey) ?? 0;
        if (Date.now() - lastSymExec < 8 * 60_000) {
          note.metrics.ordersSkipped += 1;
          continue;
        }

        // Branch A: Full Futures-Grade Automated US Stock / ETF Entry (LONG & SHORT)
        if (sig.market === 'STOCKS') {
          if (!canExecuteStockAuto || sig.direction === 'NEUTRAL') continue;
          if (activeStockSymbols.has(symUpper)) {
            note.metrics.ordersSkipped += 1;
            continue;
          }
          if (stockPositions.length >= config.maxConcurrentPositions) {
            note.metrics.ordersSkipped += 1;
            const clearReason = `All ${config.maxConcurrentPositions} open Stock position slots are currently filled (${stockPositions.length}/${config.maxConcurrentPositions}). Raise Max Concurrent Pos. in Autopilot -> Settings or close an existing trade to free a slot.`;
            if (sig.score >= 76) {
              appendDailyEvent({
                kind: 'ORDER_SKIPPED',
                severity: 'info',
                symbol: sig.symbol,
                market: 'STOCKS',
                title: `Paused ${sig.symbol} Stock entry (${stockPositions.length}/${config.maxConcurrentPositions} slots full)`,
                detail: clearReason,
                score: sig.score,
              });
              void emitTradeTelegramEvent({
                type: 'OPPORTUNITY_MISSED',
                symbol: sig.symbol,
                market: 'STOCKS',
                direction: sig.direction,
                score: sig.score,
                price: sig.levels.entry,
                stopLoss: sig.levels.stopLoss,
                takeProfit: sig.levels.takeProfit2,
                reason: clearReason,
              }).catch(() => {});
            }
            continue;
          }
          const stockSameDirCount = stockPositions.filter((p) => p.side === sig.direction).length;
          const allowStockHighConvictionSlot = sig.score >= 82 ? 1 : 0;
          const effectiveStockSameDirCap = config.maxSameDirectionPositions + allowStockHighConvictionSlot;
          if (stockSameDirCount >= effectiveStockSameDirCap) {
            note.metrics.ordersSkipped += 1;
            const clearReason = `${sig.direction} Stock direction limit reached (${stockSameDirCount} open ${sig.direction} Stock trades; cap is ${config.maxSameDirectionPositions}${allowStockHighConvictionSlot ? ' +1 A+' : ''}). Paused to avoid stacking all bets on one market move — raise Max Same Direction in Autopilot -> Settings to allow more.`;
            if (sig.score >= 76) {
              appendDailyEvent({
                kind: 'ORDER_SKIPPED',
                severity: 'info',
                symbol: sig.symbol,
                market: 'STOCKS',
                title: `Paused ${sig.direction} ${sig.symbol} (${stockSameDirCount} ${sig.direction} Stock trades already open)`,
                detail: clearReason,
                score: sig.score,
              });
              void emitTradeTelegramEvent({
                type: 'OPPORTUNITY_MISSED',
                symbol: sig.symbol,
                market: 'STOCKS',
                direction: sig.direction,
                score: sig.score,
                price: sig.levels.entry,
                stopLoss: sig.levels.stopLoss,
                takeProfit: sig.levels.takeProfit2,
                reason: clearReason,
              }).catch(() => {});
            }
            continue;
          }

          const scaledNotional = sig.recommendedNotionalUsdt > 0 ? sig.recommendedNotionalUsdt : config.notionalUsdt;
          const sideDir: 'LONG' | 'SHORT' = sig.direction === 'SHORT' ? 'SHORT' : 'LONG';
          const tradeSide: 'BUY' | 'SELL' = sideDir === 'SHORT' ? 'SELL' : 'BUY';

          // Mandatory Gate: Confirmation Engine before Automated Execution Engine
          const stockConfirm = confirmTradeCandidate({
            symbol: symUpper,
            market: 'STOCKS',
            direction: sideDir,
            side: tradeSide,
            orderType: 'MARKET',
            entryPrice: sig.metrics.price,
            stopLoss: sig.levels.stopLoss,
            takeProfit: sig.levels.takeProfit2,
            takeProfit1: sig.levels.takeProfit1,
            score: sig.score,
            grade: sig.grade,
            mtfAlignedCount: sig.mtfBias.alignedCount,
            requireFullMtfAlignment: config.requireFullMtfAlignment,
            minSignalScore: config.minSignalScore,
            minRiskReward: config.minRiskReward,
            riskReward: sig.levels.riskReward,
            spreadBps: sig.metrics.spreadBps,
            maxSpreadBps: config.maxSpreadBps,
            lossMinPassed: sig.lossMinShield.passed,
            lossMinScaleFactor: sig.lossMinShield.positionScaleFactor,
            lossMinBlockedReason: sig.lossMinShield.blockedReason,
            aiVerdict: sig.aiAnalysis?.verdict,
            requestedNotionalUsdt: scaledNotional,
            maxOrderNotionalUsdt: policy.maxOrderNotionalUsdt,
            requestedLeverage: config.leverage,
            maxPolicyLeverage: policy.maxLeverage,
            triggerSource: 'AUTO',
            signalId: sig.id,
          });
          if (!stockConfirm.approved) {
            note.metrics.ordersSkipped += 1;
            appendDailyEvent({
              kind: 'ORDER_SKIPPED',
              severity: 'info',
              symbol: symUpper,
              market: 'STOCKS',
              title: `Confirmation Gate held ${sideDir} ${symUpper}`,
              detail: stockConfirm.reason,
              score: sig.score,
            });
            continue;
          }

          const stockDispatch = dispatchConfirmedStockTicket(stockConfirm.ticket.id, sig.metrics.price);
          if (!stockDispatch.ok) {
            note.metrics.ordersSkipped += 1;
            continue;
          }
          const notionalUsd = stockConfirm.ticket.calibratedNotionalUsdt;
          const effectiveLeverage = stockConfirm.ticket.calibratedLeverage;
          const marginUsd = stockDispatch.marginUsdt;
          const entryPx = stockDispatch.entryPrice;
          const shares = stockDispatch.shares;
          const assetClass =
            sig.buySellGuide?.assetClass ??
            ((ALLOWED_ETF_SYMBOLS as readonly string[]).includes(symUpper) ? 'ETF' : 'STOCK');

          const newStockPos: StockAutomatedPosition = {
            id: uid('stk'),
            symbol: symUpper,
            assetClass,
            side: sideDir,
            leverage: effectiveLeverage,
            marginUsdt: marginUsd,
            shares,
            notionalUsdt: notionalUsd,
            entryPrice: entryPx,
            markPrice: entryPx,
            peakPrice: entryPx,
            peakFavorablePct: 0,
            peakPnlUsdt: 0,
            unrealizedPnlUsdt: 0,
            roePct: 0,
            buyZoneLow: sig.buySellGuide?.buyZoneLow ?? formatPriceSmart(entryPx * 0.985),
            buyZoneHigh: sig.buySellGuide?.buyZoneHigh ?? formatPriceSmart(entryPx * 1.005),
            idealBuyPrice: sig.buySellGuide?.idealBuyPrice ?? entryPx,
            sellTarget1: sig.levels.takeProfit1,
            sellTarget2: sig.levels.takeProfit2,
            stopLoss: sig.levels.stopLoss,
            recoveryProbabilityPct: sig.stabilizationProbabilityPct,
            verdict: 'HOLD',
            protectionReason: `Confirmed (#${stockConfirm.ticket.hash.slice(0, 6)}) & protected with SL/TP1/TP2.`,
            score: sig.score,
            mtfLabel: sig.mtfBias.label,
            openedAt: Date.now(),
            sourceLabel: `24/7 Stock Autopilot (${sig.grade})`,
            status: 'OPEN',
          };

          stockPositions.unshift(newStockPos);
          if (stockPositions.length > 20) stockPositions = stockPositions.slice(0, 20);
          executedCount += 1;
          executedKeysThisCycle.add(cycleKey);
          activeStockSymbols.add(symUpper);
          lastSymbolExecutionAt.set(cycleKey, Date.now());
          note.metrics.ordersExecuted += 1;
          note.metrics.notionalDeployedUsdt = roundTo(note.metrics.notionalDeployedUsdt + notionalUsd, 2);

          appendDailyEvent({
            kind: 'ORDER_EXECUTED',
            severity: 'ok',
            symbol: symUpper,
            market: 'STOCKS',
            title: `Executed ${tradeSide} ${symUpper} (${sideDir} · ${effectiveLeverage}x · $${notionalUsd})`,
            detail: `${sig.grade} (${sig.score}/100) · ${sig.mtfBias.label} · ${shares} sh @ $${entryPx} · SL $${sig.levels.stopLoss} · TP1 $${sig.levels.takeProfit1} / TP2 $${sig.levels.takeProfit2} · R:R ${sig.levels.riskReward}:1`,
            score: sig.score,
            recoveryPct: sig.stabilizationProbabilityPct,
            amountUsdt: notionalUsd,
          });
          void emitTradeTelegramEvent({
            type: 'ENTRY',
            symbol: symUpper,
            market: 'STOCKS',
            side: tradeSide,
            notionalUsdt: notionalUsd,
            price: entryPx,
            stopLoss: sig.levels.stopLoss,
            takeProfit: sig.levels.takeProfit2,
            leverage: effectiveLeverage,
            orderId: newStockPos.id,
            score: sig.score,
            source: `24/7 Stock Autopilot (${sig.grade})`,
          }).catch(() => {});
          continue;
        }

        // Branch B: Automated Binance Futures Execution
        if (!canExecuteFuturesAuto) continue;
        if (activeFuturesSymbols.has(symUpper)) {
          note.metrics.ordersSkipped += 1;
          continue;
        }
        if (currentPositions.length + executedCount >= config.maxConcurrentPositions) {
          note.metrics.ordersSkipped += 1;
          const clearReason = `All ${config.maxConcurrentPositions} open Futures position slots are full (${currentPositions.length}/${config.maxConcurrentPositions}). Close an existing trade or raise Max Concurrent Pos. in Autopilot -> Settings.`;
          appendDailyEvent({
            kind: 'ORDER_SKIPPED',
            severity: 'info',
            symbol: sig.symbol,
            market: sig.market,
            title: `Paused ${sig.symbol} Futures (${currentPositions.length}/${config.maxConcurrentPositions} slots full)`,
            detail: clearReason,
            score: sig.score,
          });
          if (sig.score >= 76) {
            void emitTradeTelegramEvent({
              type: 'OPPORTUNITY_MISSED',
              symbol: sig.symbol,
              market: sig.market,
              direction: sig.direction,
              score: sig.score,
              price: sig.levels.entry,
              stopLoss: sig.levels.stopLoss,
              takeProfit: sig.levels.takeProfit2,
              reason: clearReason,
            }).catch(() => {});
          }
          break;
        }
        const allowFuturesHighConvictionSlot = sig.score >= 82 ? 1 : 0;
        const effectiveFuturesSameDirCap = config.maxSameDirectionPositions + allowFuturesHighConvictionSlot;
        const currentFuturesSameDirCount = sig.direction === 'LONG' ? longPosCount : shortPosCount;
        if (
          (sig.direction === 'LONG' && longPosCount >= effectiveFuturesSameDirCap) ||
          (sig.direction === 'SHORT' && shortPosCount >= effectiveFuturesSameDirCap)
        ) {
          note.metrics.ordersSkipped += 1;
          const clearReason = `${sig.direction} Futures direction limit reached (${currentFuturesSameDirCount} open ${sig.direction}s; cap is ${config.maxSameDirectionPositions}${allowFuturesHighConvictionSlot ? ' +1 A+' : ''}). Paused to avoid concentrated one-way drawdowns.`;
          if (sig.score >= 76) {
            void emitTradeTelegramEvent({
              type: 'OPPORTUNITY_MISSED',
              symbol: sig.symbol,
              market: sig.market,
              direction: sig.direction,
              score: sig.score,
              price: sig.levels.entry,
              stopLoss: sig.levels.stopLoss,
              takeProfit: sig.levels.takeProfit2,
              reason: clearReason,
            }).catch(() => {});
          }
          continue;
        }

        // Respect Gate 2 minimum execution cooldown spacing when executing a second order in the same cycle
        if (executedCount > 0) {
          await new Promise((resolve) => setTimeout(resolve, 3200));
        }

        const scaledNotional = sig.recommendedNotionalUsdt > 0 ? sig.recommendedNotionalUsdt : config.notionalUsdt;
        const futDir: 'LONG' | 'SHORT' = sig.direction === 'SHORT' ? 'SHORT' : 'LONG';
        const futSide: 'BUY' | 'SELL' = futDir === 'SHORT' ? 'SELL' : 'BUY';

        // Mandatory Gate: Confirmation Engine -> Automated Execution Engine
        const futConfirm = confirmTradeCandidate({
          symbol: sig.symbol,
          market: 'FUTURES',
          direction: futDir,
          side: futSide,
          orderType: 'MARKET',
          entryPrice: sig.metrics.price,
          stopLoss: sig.levels.stopLoss,
          takeProfit: sig.levels.takeProfit2,
          takeProfit1: sig.levels.takeProfit1,
          score: sig.score,
          grade: sig.grade,
          mtfAlignedCount: sig.mtfBias.alignedCount,
          requireFullMtfAlignment: config.requireFullMtfAlignment,
          minSignalScore: config.minSignalScore,
          minRiskReward: config.minRiskReward,
          riskReward: sig.levels.riskReward,
          spreadBps: sig.metrics.spreadBps,
          maxSpreadBps: config.maxSpreadBps,
          lossMinPassed: sig.lossMinShield.passed,
          lossMinScaleFactor: sig.lossMinShield.positionScaleFactor,
          lossMinBlockedReason: sig.lossMinShield.blockedReason,
          aiVerdict: sig.aiAnalysis?.verdict,
          requestedNotionalUsdt: scaledNotional,
          maxOrderNotionalUsdt: policy.maxOrderNotionalUsdt,
          requestedLeverage: config.leverage,
          maxPolicyLeverage: policy.maxLeverage,
          triggerSource: 'AUTO',
          signalId: sig.id,
        });
        if (!futConfirm.approved) {
          note.metrics.ordersSkipped += 1;
          appendDailyEvent({
            kind: 'ORDER_SKIPPED',
            severity: 'info',
            symbol: sig.symbol,
            market: sig.market,
            title: `Confirmation Gate held ${sig.direction} ${sig.symbol}`,
            detail: futConfirm.reason,
            score: sig.score,
          });
          continue;
        }

        const confirmedOrderNotional = futConfirm.ticket.calibratedNotionalUsdt;
        const confirmedOrderLeverage = futConfirm.ticket.calibratedLeverage;
        const execRes = await dispatchConfirmedFuturesTicket({
          ticketId: futConfirm.ticket.id,
          sourceLabel: `24/7 Autopilot (${sig.grade})`,
        });
        if (execRes.ok) {
          executedCount += 1;
          executedKeysThisCycle.add(cycleKey);
          activeFuturesSymbols.add(symUpper);
          lastSymbolExecutionAt.set(cycleKey, Date.now());
          if (execRes.testOnly) {
            note.metrics.ordersDryRun += 1;
          } else {
            note.metrics.ordersExecuted += 1;
            note.metrics.notionalDeployedUsdt = roundTo(
              note.metrics.notionalDeployedUsdt + confirmedOrderNotional,
              2
            );
          }
          const protText =
            execRes.protectiveOrders && execRes.protectiveOrders.length > 0
              ? ` · Brackets: ${execRes.protectiveOrders.map((p) => `${p.type} ${p.price} [${p.status}]`).join(', ')}`
              : ` · SL ${sig.levels.stopLoss} · TP ${sig.levels.takeProfit2}`;
          const thesisSuffix = sig.aiAnalysis
            ? ` · AI ${sig.aiAnalysis.verdict}: ${sig.aiAnalysis.thesis}`
            : ` · ${sig.technicalDiagnosis.edgeVerdict}`;
          appendDailyEvent({
            kind: 'ORDER_EXECUTED',
            severity: 'ok',
            symbol: sig.symbol,
            market: sig.market,
            title: `${execRes.testOnly ? '[TEST] ' : ''}Executed ${futSide} ${sig.symbol} ($${confirmedOrderNotional})${execRes.rawOrderId ? ` #${execRes.rawOrderId}` : ''}`,
            detail: `${sig.grade} (${sig.score}/100) · ${sig.mtfBias.label} · Fill ~${execRes.avgPrice}${protText} · R:R ${sig.levels.riskReward}:1${thesisSuffix}`,
            score: sig.score,
            recoveryPct: sig.stabilizationProbabilityPct,
            amountUsdt: confirmedOrderNotional,
          });
          void emitTradeTelegramEvent({
            type: 'ENTRY',
            symbol: sig.symbol,
            market: sig.market,
            side: futSide,
            notionalUsdt: confirmedOrderNotional,
            price: execRes.avgPrice || sig.levels.entry,
            stopLoss: sig.levels.stopLoss,
            takeProfit: sig.levels.takeProfit2,
            leverage: confirmedOrderLeverage,
            orderId: execRes.rawOrderId,
            score: sig.score,
            source: `24/7 Autopilot (${sig.grade})`,
          }).catch(() => {});
        } else {
          note.metrics.ordersSkipped += 1;
          appendDailyEvent({
            kind: 'ORDER_SKIPPED',
            severity: 'warn',
            symbol: sig.symbol,
            market: sig.market,
            title: `Gate blocked ${sig.direction} ${sig.symbol}`,
            detail: execRes.error,
            score: sig.score,
          });
          if (sig.score >= 70) {
            void emitTradeTelegramEvent({
              type: 'OPPORTUNITY_MISSED',
              symbol: sig.symbol,
              market: sig.market,
              direction: sig.direction,
              score: sig.score,
              price: sig.levels.entry,
              stopLoss: sig.levels.stopLoss,
              takeProfit: sig.levels.takeProfit2,
              reason: `Risk gate blocked: ${execRes.error.slice(0, 120)}`,
            }).catch(() => {});
          }
        }
      }
    }

    if (trigger !== 'boot-preview' && executedCount === 0 && cancelledCount === 0 && closedCount === 0) {
      const topSig = latestSignals[0];
      const marketSummary = latestScanAnalysis?.marketBrief ? ` Analysis: ${latestScanAnalysis.marketBrief}` : '';
      appendDailyEvent({
        kind: 'CYCLE',
        severity: 'info',
        title: `24/7 Cycle #${note.metrics.cyclesRun} · ${strongSignals.length} strong / ${latestSignals.length} scanned`,
        detail: topSig
          ? `Top watch: ${topSig.symbol} (${topSig.market}) ${topSig.direction} ${topSig.score}/100 · ${topSig.mtfBias.label}.${marketSummary}`
          : `No qualifying setups this cycle; capital preserved in cash.${marketSummary}`,
        score: topSig?.score,
      });
    }

    consecutiveErrors = 0;
    lastError = null;
    degradedPaused = false;
    degradedRetryAt = null;
    lastCycleAt = Date.now();
    lastCycleDurationMs = lastCycleAt - started;
    totalCyclesSinceBoot += 1;
    if (config.enabled) {
      nextCycleAt = lastCycleAt + Math.max(60_000, config.intervalSec * 1000);
    }
    updateNoteHeadline(note);
    if (trigger !== 'boot-preview') {
      saveStateToDisk();
    }

    return {
      ok: true,
      signalsCount: signals.length,
      strongCount: strongSignals.length,
      executedCount,
      cancelledCount,
      closedCount,
      durationMs: lastCycleDurationMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected autopilot cycle error.';
    consecutiveErrors += 1;
    lastError = msg.slice(0, 220);
    lastCycleAt = Date.now();
    lastCycleDurationMs = lastCycleAt - started;
    if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS && config.enabled) {
      degradedPaused = true;
      // 24/7 self-healing backoff instead of shutting off permanently: wait 2-5 mins then auto-probe again
      const backoffMs = Math.min(300_000, Math.max(120_000, consecutiveErrors * 45_000));
      degradedRetryAt = Date.now() + backoffMs;
      nextCycleAt = degradedRetryAt;
      if (consecutiveErrors === MAX_CONSECUTIVE_ERRORS) {
        appendDailyEvent({
          kind: 'RISK_GUARD',
          severity: 'warn',
          title: `24/7 Backoff recovery active after ${consecutiveErrors} exchange errors`,
          detail: `${lastError} — Auto-retrying in ${Math.round(backoffMs / 1000)}s.`,
        });
        saveStateToDisk();
      }
    }
    return {
      ok: false,
      reason: lastError,
      signalsCount: latestSignals.length,
      strongCount: 0,
      executedCount,
      cancelledCount,
      closedCount,
      durationMs: lastCycleDurationMs,
    };
  } finally {
    cycleInFlight = false;
  }
}

// ----------------------------------------------------------------------------
// 24/7 Background Scheduler Controls
// ----------------------------------------------------------------------------

function clearSchedulerTimer(): void {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
  nextCycleAt = null;
}

function clearProtectionGuardTimer(): void {
  if (protectionTimerHandle) {
    clearInterval(protectionTimerHandle);
    protectionTimerHandle = null;
  }
}

function ensureProtectionGuardLoop(): void {
  if (protectionTimerHandle) return;
  protectionTimerHandle = setInterval(() => {
    const policy = getRiskPolicy();
    const envCfg = getEnvConfig();
    if ((!envCfg.keysConfigured && stockPositions.length === 0) || !config.protectCapitalEnabled || policy.killSwitchActive) {
      return;
    }
    if (cycleInFlight || protectionSweepInFlight) {
      return;
    }
    void runProtectionSweep({ trigger: 'auto' });
  }, PROTECTION_SWEEP_INTERVAL_MS);
}

function scheduleLoop(): void {
  clearSchedulerTimer();
  ensureProtectionGuardLoop();
  if (!config.enabled) return;
  const intervalMs = Math.max(60_000, config.intervalSec * 1000);
  nextCycleAt = Date.now() + intervalMs;
  timerHandle = setInterval(() => {
    const policy = getRiskPolicy();
    if (!config.enabled) {
      clearSchedulerTimer();
      return;
    }
    if (policy.killSwitchActive) {
      nextCycleAt = Date.now() + intervalMs;
      return;
    }
    if (degradedRetryAt !== null && Date.now() < degradedRetryAt) {
      nextCycleAt = degradedRetryAt;
      return;
    }
    degradedRetryAt = null;
    void runAutopilotCycle({ trigger: 'auto', allowExecution: true });
  }, intervalMs);
}

export function ensureAutopilotWatchdog(): boolean {
  const policy = getRiskPolicy();
  const envCfg = getEnvConfig();
  let recovered = false;
  if ((envCfg.keysConfigured || stockPositions.length > 0) && config.protectCapitalEnabled && !policy.killSwitchActive && !protectionTimerHandle) {
    ensureProtectionGuardLoop();
    recovered = true;
  }
  if (!config.enabled || policy.killSwitchActive || (!envCfg.keysConfigured && config.marketScope !== 'STOCKS')) {
    return recovered;
  }
  if (!timerHandle) {
    scheduleLoop();
    recovered = true;
  }
  const intervalMs = Math.max(60_000, config.intervalSec * 1000);
  const overdueMs = nextCycleAt !== null ? Date.now() - nextCycleAt : 0;
  if (!cycleInFlight && overdueMs > Math.max(90_000, intervalMs * 2)) {
    degradedRetryAt = null;
    void runAutopilotCycle({ trigger: 'auto', allowExecution: true });
    recovered = true;
  }
  return recovered;
}

export function startAutopilotEngine():
  | { ok: true; status: AutopilotStatusSnapshot }
  | { ok: false; statusCode: number; error: string } {
  const policy = getRiskPolicy();
  const envCfg = getEnvConfig();
  if (policy.killSwitchActive) {
    return {
      ok: false,
      statusCode: 409,
      error: 'Emergency Kill Switch is active. Disarm it before starting the 24/7 Autopilot.',
    };
  }
  if (!envCfg.keysConfigured && config.marketScope !== 'STOCKS') {
    return {
      ok: false,
      statusCode: 503,
      error: 'Configure BINANCE_API_KEY and BINANCE_API_SECRET in server Secrets for Futures automation (or switch scope to STOCKS ONLY).',
    };
  }

  config.enabled = true;
  config.updatedAt = Date.now();
  degradedPaused = false;
  degradedRetryAt = null;
  consecutiveErrors = 0;
  lastError = null;
  dailyLossStopBreached = false;

  if (config.autoExecuteEntries && !policy.autoExecEnabled) {
    updateRiskPolicy({ autoExecEnabled: true });
  }

  scheduleLoop();
  appendDailyEvent({
    kind: 'ENGINE_STATE',
    severity: 'ok',
    title: '24/7 Autopilot STARTED',
    detail: `Scanning ${config.symbols.length} Futures + ${config.stockSymbols.length} Stocks every ${config.intervalSec}s (${config.marketScope}) · Min score ${config.minSignalScore}/100 · Capital protection ${config.protectCapitalEnabled ? (config.dryRunProtectionOnly ? 'DRY-RUN' : 'ACTIVE') : 'OFF'}.`,
  });
  pushAudit({
    action: 'POLICY_UPDATE',
    status: 'OK',
    env: envCfg.env,
    automated: false,
    summary: `Started 24/7 Autopilot engine (${config.marketScope}, every ${config.intervalSec}s, min score ${config.minSignalScore}, protection ${config.protectCapitalEnabled ? 'ON' : 'OFF'}).`,
  });
  saveStateToDisk();

  // Trigger an immediate fresh cycle asynchronously
  void runAutopilotCycle({ trigger: 'auto', allowExecution: true });

  return { ok: true, status: getAutopilotStatus({ authenticated: true }) };
}

export function stopAutopilotEngine(reason = 'Stopped by operator'): AutopilotStatusSnapshot {
  config.enabled = false;
  config.updatedAt = Date.now();
  clearSchedulerTimer();
  const policy = getRiskPolicy();
  if (policy.autoExecEnabled) {
    updateRiskPolicy({ autoExecEnabled: false });
  }
  appendDailyEvent({
    kind: 'ENGINE_STATE',
    severity: 'info',
    title: '24/7 Autopilot PAUSED',
    detail: reason,
  });
  pushAudit({
    action: 'POLICY_UPDATE',
    status: 'OK',
    env: getEnvConfig().env,
    automated: false,
    summary: `Paused 24/7 Autopilot engine: ${reason}`,
  });
  saveStateToDisk();
  return getAutopilotStatus({ authenticated: true });
}

export function updateAutopilotConfig(
  patch: Partial<AutopilotConfig>
): AutopilotConfig {
  const prevInterval = config.intervalSec;
  const prevEnabled = config.enabled;
  // Require explicit start/stop endpoints to arm execution
  const safePatch = { ...patch };
  delete safePatch.enabled;
  config = normalizeConfigPatch(config, safePatch);
  config.enabled = prevEnabled;

  if (config.enabled && config.intervalSec !== prevInterval) {
    scheduleLoop();
  }
  if (config.enabled && config.autoExecuteEntries && !getRiskPolicy().autoExecEnabled && !getRiskPolicy().killSwitchActive) {
    updateRiskPolicy({ autoExecEnabled: true });
  }
  if (config.enabled && !config.autoExecuteEntries && getRiskPolicy().autoExecEnabled) {
    updateRiskPolicy({ autoExecEnabled: false });
  }

  appendDailyEvent({
    kind: 'ENGINE_STATE',
    severity: 'info',
    title: `Execution mode: ${config.executionMode} · Rules updated`,
    detail: `Scope ${config.marketScope} · Mode ${config.executionMode} · Interval ${config.intervalSec}s · Min score ${config.minSignalScore} · Size $${config.notionalUsdt} · Recovery cut <${config.minRecoveryProbabilityPct}%`,
  });
  saveStateToDisk();
  return { ...config, symbols: [...config.symbols], stockSymbols: [...config.stockSymbols] };
}

/**
 * Manually close or realize an automated Stock position at live market quote.
 */
export async function closeAutomatedStockPosition(
  id: string
): Promise<
  | { ok: true; closed: StockAutomatedPosition; pnlUsdt: number }
  | { ok: false; statusCode: number; error: string }
> {
  if (!/^[a-z0-9-]{4,48}$/i.test(id)) {
    return { ok: false, statusCode: 400, error: 'Invalid automated stock position ID.' };
  }
  const idx = stockPositions.findIndex((p) => p.id === id);
  if (idx < 0) {
    return { ok: false, statusCode: 404, error: 'Automated stock position not found.' };
  }
  const sp = stockPositions[idx];
  const qRes = await fetchLiveEquitiesQuotes([sp.symbol]).catch(() => null);
  const liveQ = qRes?.ok ? qRes.quotes.find((q) => q.symbol.toUpperCase() === sp.symbol.toUpperCase()) : undefined;
  const exitPrice = formatPriceSmart(liveQ?.price && liveQ.price > 0 ? liveQ.price : sp.markPrice);
  const dirSign = sp.side === 'SHORT' ? -1 : 1;
  const lev = Math.max(1, sp.leverage || 1);
  const marginBase = sp.marginUsdt > 0 ? sp.marginUsdt : sp.notionalUsdt / lev;
  const pnl = roundTo((exitPrice - sp.entryPrice) * sp.shares * dirSign, 2);
  const roePct = marginBase > 0 ? roundTo((pnl / marginBase) * 100, 2) : 0;

  sp.markPrice = exitPrice;
  sp.unrealizedPnlUsdt = pnl;
  sp.roePct = roePct;
  stockPositions.splice(idx, 1);
  stockRealizedPnlUsdt = roundTo(stockRealizedPnlUsdt + pnl, 2);

  const note = getOrCreateTodayNote();
  if (pnl < 0) {
    note.metrics.positionsClosedProtection += 1;
    note.metrics.realizedCutLossUsdt = roundTo(note.metrics.realizedCutLossUsdt + Math.abs(pnl), 2);
  }
  appendDailyEvent({
    kind: pnl >= 0 ? 'ORDER_EXECUTED' : 'POSITION_CLOSED_PROTECTION',
    severity: pnl >= 0 ? 'ok' : 'action',
    symbol: sp.symbol,
    market: 'STOCKS',
    title: `Closed Automated Stock ${sp.side} ${sp.symbol} ($${pnl >= 0 ? '+' : ''}${pnl})`,
    detail: `Operator closed ${sp.shares} sh (${lev}x) @ $${exitPrice} (Entry $${sp.entryPrice}, ROE ${roePct >= 0 ? '+' : ''}${roePct}%).`,
    amountUsdt: pnl,
  });
  void emitTradeTelegramEvent({
    type: pnl >= 0 ? 'WIN_PROFIT' : 'LOSS_REALIZED',
    symbol: sp.symbol,
    market: 'STOCKS',
    side: sp.side,
    pnlUsdt: pnl,
    roePct,
    exitPrice,
    note: 'Closed from Autopilot operator desk',
  }).catch(() => {});
  updateNoteHeadline(note);
  saveStateToDisk();

  return { ok: true, closed: sp, pnlUsdt: pnl };
}

/**
 * Queues a manual or signal-derived order (with mandatory SL & TP) into the
 * server-side Approved Execution Queue so the operator can review and dispatch it.
 * Automated Spot trading is suspended and returns an error.
 */
export function queueOrderForApproval(input: {
  symbol: string;
  market: BinanceMarket | 'STOCKS';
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
  grade?: SignalGrade;
  mtfLabel?: string;
  summary?: string;
  sourceLabel?: string;
}): { ok: true; item: PendingApprovalOrder } | { ok: false; error: string } {
  if (input.market === 'SPOT') {
    return {
      ok: false,
      error: 'Automated Spot trading is suspended. Queue Futures orders or US Stock/ETF orders instead.',
    };
  }
  const sym = String(input.symbol ?? '').trim().toUpperCase();
  const isStock = input.market === 'STOCKS';
  const market: AutopilotSignalMarket = isStock ? 'STOCKS' : 'FUTURES';
  const policy = getRiskPolicy();

  if (isStock) {
    if (!ALLOWED_STOCK_SET.has(sym)) {
      return { ok: false, error: `${sym} is not in supported US Stocks/ETFs list.` };
    }
  } else {
    if (!SYMBOL_RE.test(sym)) return { ok: false, error: 'Invalid Binance Futures symbol.' };
    if (!policy.allowedSymbols.includes(sym) && !isValidTradeableUsdtSymbol(sym)) {
      return { ok: false, error: `${sym} is not in allowed symbol whitelist.` };
    }
    approveUniverseScannedSymbols([sym]);
  }

  const side: 'BUY' | 'SELL' = input.side === 'SELL' ? 'SELL' : 'BUY';
  const direction: 'LONG' | 'SHORT' = side === 'SELL' ? 'SHORT' : 'LONG';
  const entry = Number(input.limitPrice && input.limitPrice > 0 ? input.limitPrice : input.entryPrice);
  if (!Number.isFinite(entry) || entry <= 0) {
    return { ok: false, error: 'Live reference price unavailable. Retry once prices hydrate.' };
  }
  const notionalUsdt = roundTo(clampNum(input.notionalUsdt, 5, policy.maxOrderNotionalUsdt || 2500, 25), 2);
  const leverage = Math.round(clampNum(input.leverage, 1, policy.maxLeverage || 20, config.leverage));

  const isLong = side === 'BUY';
  const stopLoss =
    input.stopLoss && Number.isFinite(input.stopLoss) && input.stopLoss > 0 && (isLong ? input.stopLoss < entry : input.stopLoss > entry)
      ? formatPriceSmart(input.stopLoss)
      : formatPriceSmart(isLong ? entry * (isStock ? 0.96 : 0.98) : entry * 1.02);
  const takeProfit =
    input.takeProfit && Number.isFinite(input.takeProfit) && input.takeProfit > 0 && (isLong ? input.takeProfit > entry : input.takeProfit < entry)
      ? formatPriceSmart(input.takeProfit)
      : formatPriceSmart(isLong ? entry * (isStock ? 1.08 : 1.04) : entry * 0.96);

  const risk = Math.abs(entry - stopLoss);
  const reward = Math.abs(takeProfit - entry);
  const riskReward = risk > 0 ? roundTo(reward / risk, 2) : 2.0;

  const nowTs = Date.now();
  const item: PendingApprovalOrder = {
    id: uid('apr'),
    createdAt: nowTs,
    expiresAt: nowTs + 2 * 60 * 60_000,
    symbol: sym,
    market,
    direction,
    side,
    orderType: input.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET',
    limitPrice: input.orderType === 'LIMIT' && input.limitPrice ? formatPriceSmart(input.limitPrice) : undefined,
    score: Math.round(clampNum(input.score, 0, 100, 75)),
    grade: input.grade ?? 'A HIGH',
    mtfLabel: input.mtfLabel ?? 'MANUAL',
    summary: (input.summary ?? `${market} ${side} ${sym} · SL ${stopLoss} · TP ${takeProfit}`).slice(0, 240),
    entryPrice: formatPriceSmart(entry),
    stopLoss,
    takeProfit,
    takeProfit1: input.takeProfit1 && input.takeProfit1 > 0 ? formatPriceSmart(input.takeProfit1) : undefined,
    buyZoneLow: input.buyZoneLow && input.buyZoneLow > 0 ? formatPriceSmart(input.buyZoneLow) : undefined,
    buyZoneHigh: input.buyZoneHigh && input.buyZoneHigh > 0 ? formatPriceSmart(input.buyZoneHigh) : undefined,
    idealBuyPrice: input.idealBuyPrice && input.idealBuyPrice > 0 ? formatPriceSmart(input.idealBuyPrice) : undefined,
    riskReward,
    notionalUsdt,
    leverage,
    marginMode: market === 'FUTURES' ? (input.marginMode === 'CROSS' ? 'CROSS' : 'ISOLATED') : undefined,
    sourceLabel: (input.sourceLabel ?? (isStock ? 'Stock Buy/Sell Desk' : 'Operator Approval Queue')).slice(0, 80),
    status: 'PENDING',
  };

  pruneExpiredApprovals();
  approvalQueue.unshift(item);
  if (approvalQueue.length > 40) approvalQueue = approvalQueue.slice(0, 40);
  appendDailyEvent({
    kind: 'SIGNAL_STRONG',
    severity: 'info',
    symbol: sym,
    market,
    title: `Pending Approval: ${market} ${side} ${sym} ($${notionalUsdt})`,
    detail: item.buyZoneLow
      ? `Buy Zone $${item.buyZoneLow}–$${item.buyZoneHigh} · Sell Target $${takeProfit} · SL $${stopLoss} · R:R ${riskReward}:1`
      : `Queued via ${item.sourceLabel} · Entry ~${item.entryPrice} · SL ${stopLoss} · TP ${takeProfit} · R:R ${riskReward}:1`,
    amountUsdt: notionalUsdt,
  });
  saveStateToDisk();
  return { ok: true, item };
}

/**
 * Operator approves a queued order — executes Futures on Binance or opens a tracked Stock Buy/Sell position.
 */
export async function approvePendingExecution(
  id: string,
  overrides?: { notionalUsdt?: number; stopLoss?: number; takeProfit?: number; leverage?: number }
): Promise<
  | { ok: true; item: PendingApprovalOrder; orderId?: string; avgPrice: number; testOnly: boolean }
  | { ok: false; statusCode: number; error: string }
> {
  if (!/^[a-z0-9-]{4,48}$/i.test(id)) {
    return { ok: false, statusCode: 400, error: 'Invalid approval item ID.' };
  }
  pruneExpiredApprovals();
  const item = approvalQueue.find((q) => q.id === id);
  if (!item) {
    return { ok: false, statusCode: 404, error: 'Pending approval item not found.' };
  }
  if (item.status !== 'PENDING') {
    return { ok: false, statusCode: 409, error: `Order was already marked ${item.status}.` };
  }

  const policy = getRiskPolicy();
  const notionalUsdt = overrides?.notionalUsdt
    ? roundTo(clampNum(overrides.notionalUsdt, 5, policy.maxOrderNotionalUsdt || 2500, item.notionalUsdt), 2)
    : item.notionalUsdt;
  const leverage = Math.round(clampNum(overrides?.leverage ?? item.leverage, 1, policy.maxLeverage || 20, config.leverage));
  const stopLoss =
    overrides?.stopLoss && Number.isFinite(overrides.stopLoss) && overrides.stopLoss > 0
      ? formatPriceSmart(overrides.stopLoss)
      : item.stopLoss;
  const takeProfit =
    overrides?.takeProfit && Number.isFinite(overrides.takeProfit) && overrides.takeProfit > 0
      ? formatPriceSmart(overrides.takeProfit)
      : item.takeProfit;

  if (item.market === 'STOCKS') {
    const qRes = await fetchLiveEquitiesQuotes([item.symbol]).catch(() => null);
    const liveQ = qRes?.ok ? qRes.quotes.find((q) => q.symbol.toUpperCase() === item.symbol.toUpperCase()) : undefined;
    const fillPrice = formatPriceSmart(
      liveQ?.price && liveQ.price > 0 ? liveQ.price : item.limitPrice ?? item.entryPrice
    );
    if (!Number.isFinite(fillPrice) || fillPrice <= 0) {
      return { ok: false, statusCode: 422, error: 'Live stock reference price unavailable for execution.' };
    }
    const sideDir: 'LONG' | 'SHORT' = item.direction === 'SHORT' || item.side === 'SELL' ? 'SHORT' : 'LONG';
    const tradeSide: 'BUY' | 'SELL' = sideDir === 'SHORT' ? 'SELL' : 'BUY';
    const slDist = Math.abs(fillPrice - stopLoss);
    const tpDist = Math.abs(takeProfit - fillPrice);
    const calcRr = slDist > 0 ? roundTo(tpDist / slDist, 2) : 1.5;

    const stkConfirm = confirmTradeCandidate({
      symbol: item.symbol,
      market: 'STOCKS',
      direction: sideDir,
      side: tradeSide,
      orderType: item.orderType,
      entryPrice: fillPrice,
      stopLoss,
      takeProfit,
      takeProfit1: item.takeProfit1,
      score: Math.max(55, item.score || 70),
      grade: item.grade || 'MANUAL',
      mtfAlignedCount: 2,
      requireFullMtfAlignment: false,
      minSignalScore: 40,
      minRiskReward: 0.8,
      riskReward: calcRr,
      spreadBps: 5,
      maxSpreadBps: Math.max(config.maxSpreadBps, 60),
      lossMinPassed: true,
      lossMinScaleFactor: 1,
      requestedNotionalUsdt: notionalUsdt,
      maxOrderNotionalUsdt: policy.maxOrderNotionalUsdt || 2500,
      requestedLeverage: leverage,
      maxPolicyLeverage: policy.maxLeverage || 20,
      triggerSource: 'APPROVED',
      signalId: item.signalId,
    });
    if (!stkConfirm.approved) {
      return { ok: false, statusCode: 422, error: stkConfirm.reason };
    }

    const stkPlacement = dispatchConfirmedStockTicket(stkConfirm.ticket.id, fillPrice);
    if (!stkPlacement.ok) {
      return { ok: false, statusCode: 422, error: stkPlacement.error };
    }

    const existingIdx = stockPositions.findIndex((p) => p.symbol.toUpperCase() === item.symbol.toUpperCase());
    const posId = uid('stk');
    const newPos: StockAutomatedPosition = {
      id: posId,
      symbol: item.symbol.toUpperCase(),
      assetClass: (ALLOWED_ETF_SYMBOLS as readonly string[]).includes(item.symbol.toUpperCase()) ? 'ETF' : 'STOCK',
      side: sideDir,
      leverage: stkConfirm.ticket.calibratedLeverage,
      marginUsdt: stkPlacement.marginUsdt,
      shares: stkPlacement.shares,
      notionalUsdt: stkConfirm.ticket.calibratedNotionalUsdt,
      entryPrice: stkPlacement.entryPrice,
      markPrice: stkPlacement.entryPrice,
      peakPrice: stkPlacement.entryPrice,
      peakFavorablePct: 0,
      peakPnlUsdt: 0,
      unrealizedPnlUsdt: 0,
      roePct: 0,
      buyZoneLow: item.buyZoneLow ?? formatPriceSmart(stkPlacement.entryPrice * 0.985),
      buyZoneHigh: item.buyZoneHigh ?? formatPriceSmart(stkPlacement.entryPrice * 1.005),
      idealBuyPrice: item.idealBuyPrice ?? stkPlacement.entryPrice,
      sellTarget1: item.takeProfit1 ?? formatPriceSmart((stkPlacement.entryPrice + takeProfit) / 2),
      sellTarget2: stkConfirm.ticket.takeProfit,
      stopLoss: stkConfirm.ticket.stopLoss,
      recoveryProbabilityPct: item.score,
      verdict: 'HOLD',
      protectionReason: `Confirmed #${stkConfirm.ticket.hash.slice(0, 8)} with mandatory SL/TP brackets.`,
      score: item.score,
      mtfLabel: item.mtfLabel,
      openedAt: Date.now(),
      sourceLabel: `Approved Stock (${item.grade})`,
      status: 'OPEN',
    };
    if (existingIdx >= 0) stockPositions[existingIdx] = newPos;
    else stockPositions.unshift(newPos);

    item.notionalUsdt = stkConfirm.ticket.calibratedNotionalUsdt;
    item.leverage = stkConfirm.ticket.calibratedLeverage;
    item.stopLoss = stkConfirm.ticket.stopLoss;
    item.takeProfit = stkConfirm.ticket.takeProfit;
    item.status = 'APPROVED';
    item.resolvedAt = Date.now();
    item.binanceOrderId = posId;
    item.resolutionNote = `Confirmed #${stkConfirm.ticket.hash.slice(0, 8)} -> Stock ${sideDir} (${stkPlacement.shares} sh · ${newPos.leverage}x @ $${stkPlacement.entryPrice} · SL $${newPos.stopLoss} · TP $${newPos.sellTarget2})`;

    const note = getOrCreateTodayNote();
    note.metrics.ordersExecuted += 1;
    note.metrics.notionalDeployedUsdt = roundTo(note.metrics.notionalDeployedUsdt + newPos.notionalUsdt, 2);
    appendDailyEvent({
      kind: 'ORDER_EXECUTED',
      severity: 'ok',
      symbol: item.symbol,
      market: 'STOCKS',
      title: `APPROVED Stock ${tradeSide} ${item.symbol} (${sideDir} · ${newPos.leverage}x · $${newPos.notionalUsdt})`,
      detail: `${stkPlacement.shares} sh @ $${stkPlacement.entryPrice} · SL $${newPos.stopLoss} · TP1 $${newPos.sellTarget1} / TP2 $${newPos.sellTarget2}`,
      score: item.score,
      amountUsdt: newPos.notionalUsdt,
    });
    void emitTradeTelegramEvent({
      type: 'ENTRY',
      symbol: item.symbol,
      market: 'STOCKS',
      side: tradeSide,
      notionalUsdt: newPos.notionalUsdt,
      price: stkPlacement.entryPrice,
      stopLoss: newPos.stopLoss,
      takeProfit: newPos.sellTarget2,
      leverage: newPos.leverage,
      orderId: posId,
      score: item.score,
      source: `Approved Stock (${item.grade})`,
    }).catch(() => {});
    updateNoteHeadline(note);
    saveStateToDisk();

    return {
      ok: true,
      item,
      orderId: posId,
      avgPrice: stkPlacement.entryPrice,
      testOnly: false,
    };
  }

  const subTick = collectSubSecondTicker(item.symbol);
  const futEntryRef = formatPriceSmart(
    subTick?.price && subTick.price > 0 ? subTick.price : item.limitPrice ?? item.entryPrice
  );
  const futSideDir: 'LONG' | 'SHORT' = item.direction === 'SHORT' || item.side === 'SELL' ? 'SHORT' : 'LONG';
  const futSlDist = Math.abs(futEntryRef - stopLoss);
  const futTpDist = Math.abs(takeProfit - futEntryRef);
  const futCalcRr = futSlDist > 0 ? roundTo(futTpDist / futSlDist, 2) : 1.5;

  const futConfirm = confirmTradeCandidate({
    symbol: item.symbol,
    market: 'FUTURES',
    direction: futSideDir,
    side: item.side,
    orderType: item.orderType,
    entryPrice: futEntryRef,
    stopLoss,
    takeProfit,
    takeProfit1: item.takeProfit1,
    score: Math.max(55, item.score || 70),
    grade: item.grade || 'MANUAL',
    mtfAlignedCount: 2,
    requireFullMtfAlignment: false,
    minSignalScore: 40,
    minRiskReward: 0.8,
    riskReward: futCalcRr,
    spreadBps: subTick?.spreadBps ?? 5,
    maxSpreadBps: Math.max(config.maxSpreadBps, 60),
    lossMinPassed: true,
    lossMinScaleFactor: 1,
    requestedNotionalUsdt: notionalUsdt,
    maxOrderNotionalUsdt: policy.maxOrderNotionalUsdt || 2500,
    requestedLeverage: leverage,
    maxPolicyLeverage: policy.maxLeverage || 20,
    triggerSource: 'APPROVED',
    signalId: item.signalId,
  });
  if (!futConfirm.approved) {
    return { ok: false, statusCode: 422, error: futConfirm.reason };
  }

  if (policy.allowedSymbols.includes(item.symbol) || isValidTradeableUsdtSymbol(item.symbol)) {
    approveUniverseScannedSymbols([item.symbol]);
  }
  const execRes = await dispatchConfirmedFuturesTicket({
    ticketId: futConfirm.ticket.id,
    sourceLabel: `Approved Execution (${item.grade})`,
  });
  if (!execRes.ok) {
    return { ok: false, statusCode: 422, error: execRes.error };
  }

  item.notionalUsdt = futConfirm.ticket.calibratedNotionalUsdt;
  item.leverage = futConfirm.ticket.calibratedLeverage;
  item.stopLoss = futConfirm.ticket.stopLoss;
  item.takeProfit = futConfirm.ticket.takeProfit;
  item.status = 'APPROVED';
  item.resolvedAt = Date.now();
  item.binanceOrderId = execRes.rawOrderId;
  item.protectiveOrders = execRes.protectiveOrders;
  item.resolutionNote = execRes.summary;

  const note = getOrCreateTodayNote();
  if (execRes.testOnly) {
    note.metrics.ordersDryRun += 1;
  } else {
    note.metrics.ordersExecuted += 1;
    note.metrics.notionalDeployedUsdt = roundTo(
      note.metrics.notionalDeployedUsdt + futConfirm.ticket.calibratedNotionalUsdt,
      2
    );
  }
  const protText =
    execRes.protectiveOrders && execRes.protectiveOrders.length > 0
      ? ` · ${execRes.protectiveOrders.map((p) => `${p.type} ${p.price} [${p.status}]`).join(' · ')}`
      : ` · SL ${futConfirm.ticket.stopLoss} · TP ${futConfirm.ticket.takeProfit}`;
  appendDailyEvent({
    kind: 'ORDER_EXECUTED',
    severity: 'ok',
    symbol: item.symbol,
    market: item.market,
    title: `APPROVED & Executed ${item.side} ${item.symbol} ($${futConfirm.ticket.calibratedNotionalUsdt})${execRes.rawOrderId ? ` #${execRes.rawOrderId}` : ''}`,
    detail: `Fill ~${execRes.avgPrice}${protText}`,
    score: item.score,
    amountUsdt: futConfirm.ticket.calibratedNotionalUsdt,
  });
  void emitTradeTelegramEvent({
    type: 'ENTRY',
    symbol: item.symbol,
    market: item.market,
    side: item.side,
    notionalUsdt: futConfirm.ticket.calibratedNotionalUsdt,
    price: execRes.avgPrice || item.entryPrice,
    stopLoss: futConfirm.ticket.stopLoss,
    takeProfit: futConfirm.ticket.takeProfit,
    leverage: futConfirm.ticket.calibratedLeverage,
    orderId: execRes.rawOrderId,
    score: item.score,
    source: `Approved Execution (${item.grade})`,
  }).catch(() => {});
  updateNoteHeadline(note);
  saveStateToDisk();

  return {
    ok: true,
    item,
    orderId: execRes.rawOrderId,
    avgPrice: execRes.avgPrice,
    testOnly: execRes.testOnly,
  };
}

export function rejectPendingExecution(
  id: string,
  reason?: string
): { ok: true; item: PendingApprovalOrder } | { ok: false; statusCode: number; error: string } {
  if (!/^[a-z0-9-]{4,48}$/i.test(id)) {
    return { ok: false, statusCode: 400, error: 'Invalid approval item ID.' };
  }
  const item = approvalQueue.find((q) => q.id === id);
  if (!item) {
    return { ok: false, statusCode: 404, error: 'Pending approval item not found.' };
  }
  if (item.status !== 'PENDING') {
    return { ok: false, statusCode: 409, error: `Order was already marked ${item.status}.` };
  }
  item.status = 'REJECTED';
  item.resolvedAt = Date.now();
  item.resolutionNote = (reason ?? 'Rejected by operator').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 140);
  appendDailyEvent({
    kind: 'ORDER_SKIPPED',
    severity: 'info',
    symbol: item.symbol,
    market: item.market,
    title: `Rejected queued ${item.side} ${item.symbol}`,
    detail: item.resolutionNote,
    score: item.score,
  });
  saveStateToDisk();
  return { ok: true, item };
}

export function addOperatorDailyNote(text: string): { ok: true; event: DailyNoteEvent } | { ok: false; error: string } {
  const clean = text.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 420);
  if (!clean) {
    return { ok: false, error: 'Note text cannot be empty.' };
  }
  const ev = appendDailyEvent({
    kind: 'OPERATOR_NOTE',
    severity: 'info',
    title: 'Operator Journal Note',
    detail: clean,
  });
  saveStateToDisk();
  return { ok: true, event: ev };
}

export function getDailyNoteByDay(dayKey?: string): DailyExecutionNote {
  if (dayKey && /^\d{4}-\d{2}-\d{2}$/.test(dayKey) && dailyNotes[dayKey]) {
    return dailyNotes[dayKey];
  }
  return getOrCreateTodayNote();
}

export function listDailyNotes(): DailyExecutionNote[] {
  getOrCreateTodayNote();
  return Object.values(dailyNotes).sort((a, b) => b.dayKey.localeCompare(a.dayKey));
}

export function formatDailyNoteMarkdown(note: DailyExecutionNote): string {
  const m = note.metrics;
  const cancelledTotal =
    m.ordersCancelledHopeless +
    m.ordersCancelledReversed +
    m.ordersCancelledStale +
    m.ordersCancelledDiverse;
  const lines: string[] = [
    `# Daily Automated Execution Note — ${note.dayKey}`,
    `- **Platform:** Trading Ultimate Pro (24/7 Autopilot)`,
    `- **Environment:** ${note.env.toUpperCase()}`,
    `- **Timezone:** ${note.timezone}`,
    `- **Summary:** ${note.headline}`,
    '',
    '## Performance & Protection Ledger',
    `| Metric | Value |`,
    `| --- | ---: |`,
    `| 24/7 Cycles Run | ${m.cyclesRun} |`,
    `| Signals Scanned | ${m.signalsScanned} |`,
    `| Strong Signals Found | ${m.strongSignalsFound} |`,
    `| Orders Auto-Executed | ${m.ordersExecuted} |`,
    `| Test / Dry-Run Orders | ${m.ordersDryRun} |`,
    `| Setups Skipped by Guards | ${m.ordersSkipped} |`,
    `| Notional Deployed (USDT) | $${m.notionalDeployedUsdt.toFixed(2)} |`,
    `| Orders Cancelled (Total) | ${cancelledTotal} |`,
    `| — Hopeless / Extreme Drift | ${m.ordersCancelledHopeless} |`,
    `| — Trend Reversed | ${m.ordersCancelledReversed} |`,
    `| — Stale Unfilled | ${m.ordersCancelledStale} |`,
    `| — Diverse / Duplicate / Unlisted | ${m.ordersCancelledDiverse} |`,
    `| Positions Closed by Protection | ${m.positionsClosedProtection} |`,
    `| Est. Risk Protected (USDT) | $${m.estimatedRiskProtectedUsdt.toFixed(2)} |`,
    `| Daily Drawdown Guard Triggered | ${m.drawdownHaltTriggered ? 'YES' : 'NO'} |`,
    '',
    '## Chronological Execution Timeline (EAT)',
  ];
  if (note.events.length === 0) {
    lines.push('_No recorded events for this date._');
  } else {
    for (const ev of note.events) {
      lines.push(`- **${ev.timeEat}** [${ev.kind}] ${ev.title} — ${ev.detail}`);
    }
  }
  return lines.join('\n');
}

export function getAutopilotStatus(opts?: { authenticated?: boolean }): AutopilotStatusSnapshot {
  const authenticated = Boolean(opts?.authenticated);
  const envCfg = getEnvConfig();
  const policy = getRiskPolicy();
  const quotas = getRuntimeQuotaStats();
  const today = getOrCreateTodayNote();

  let engineState: AutopilotStatusSnapshot['engineState'] = 'STANDBY';
  if (policy.killSwitchActive) engineState = 'HALTED_KILL_SWITCH';
  else if (degradedPaused) engineState = 'DEGRADED_PAUSED';
  else if (config.enabled && dailyLossStopBreached) engineState = 'DRAWDOWN_PAUSED';
  else if (config.enabled) engineState = 'RUNNING_24_7';

  const availableDays = Object.values(dailyNotes)
    .sort((a, b) => b.dayKey.localeCompare(a.dayKey))
    .map((n) => ({
      dayKey: n.dayKey,
      ordersExecuted: n.metrics.ordersExecuted,
      strongSignalsFound: n.metrics.strongSignalsFound,
      cancelledTotal:
        n.metrics.ordersCancelledHopeless +
        n.metrics.ordersCancelledReversed +
        n.metrics.ordersCancelledStale +
        n.metrics.ordersCancelledDiverse,
      positionsClosedProtection: n.metrics.positionsClosedProtection,
      cyclesRun: n.metrics.cyclesRun,
    }));

  const flaggedOrdersCount = evaluatedOrders.filter((o) => o.verdict !== 'KEEP').length;
  const flaggedPositionsCount = evaluatedPositions.filter(
    (p) => p.verdict !== 'HOLD' && p.verdict !== 'WATCH'
  ).length;

  pruneExpiredApprovals();
  const pendingCount = approvalQueue.filter((q) => q.status === 'PENDING').length;

  const stockUnrealized = roundTo(
    stockPositions.reduce((acc, p) => acc + (p.unrealizedPnlUsdt ?? 0), 0),
    2
  );

  return {
    ok: true,
    checkedAt: Date.now(),
    env: envCfg.env,
    keysConfigured: envCfg.keysConfigured,
    killSwitchActive: policy.killSwitchActive,
    orderExecutionMode: policy.orderExecutionMode,
    autoExecRiskPolicyEnabled: policy.autoExecEnabled,
    engineState,
    cycleInFlight,
    lastCycleAt,
    lastCycleDurationMs,
    nextCycleAt,
    totalCyclesSinceBoot,
    consecutiveErrors,
    lastError,
    config: { ...config, symbols: [...config.symbols], stockSymbols: [...config.stockSymbols] },
    spotAutomationSuspended: true,
    spotSuspensionNote:
      'Automated Spot trading is suspended — visit the Spot Terminal for live Where-to-Buy & Where-to-Sell indicators and manual OCO orders. 24/7 Autopilot runs full bidirectional automation (LONG & SHORT + SL/TP + capital protection) on Binance Futures and US Stocks & ETFs.',
    latestSignals,
    latestScanAnalysis,
    strongSignalsCount: latestSignals.filter((s) => s.qualifiedForAutoExec).length,
    pendingApprovalsCount: pendingCount,
    pendingApprovals: authenticated ? approvalQueue.slice(0, 25) : [],
    protection: {
      lastSweepAt,
      accountSynced: lastAccountSynced,
      accountUnrealizedPnlUsdt: authenticated ? lastAccountUnrealizedPnlUsdt : null,
      openOrdersTotal: authenticated ? evaluatedOrders.length : 0,
      flaggedOrdersCount: authenticated ? flaggedOrdersCount : 0,
      openPositionsTotal: authenticated ? evaluatedPositions.length : 0,
      flaggedPositionsCount: authenticated ? flaggedPositionsCount : 0,
      stockPositionsTotal: authenticated ? stockPositions.length : 0,
      stockUnrealizedPnlUsdt: authenticated ? stockUnrealized : 0,
      stockRealizedPnlUsdt: authenticated ? roundTo(stockRealizedPnlUsdt, 2) : 0,
      dailyLossStopBreached,
      evaluatedOrders: authenticated ? evaluatedOrders : [],
      evaluatedPositions: authenticated ? evaluatedPositions : [],
      stockPositions: authenticated ? stockPositions : [],
    },
    todayNote: authenticated
      ? today
      : {
          ...today,
          events: today.events.slice(0, 12).map((e) => ({
            ...e,
            title: e.title.replace(/#[A-Za-z0-9]+/g, '#••••'),
          })),
        },
    availableDays,
    quotas: {
      dailyNotionalUsedUsdt: authenticated ? quotas.dailyNotionalUsedUsdt : 0,
      maxDailyNotionalUsdt: policy.maxDailyNotionalUsdt,
      ordersLastHour: authenticated ? quotas.ordersLastHour : 0,
      maxOrdersPerHour: policy.maxOrdersPerHour,
      cooldownRemainingSec: authenticated ? quotas.cooldownRemainingSec : 0,
    },
  };
}

/**
 * Cached live account & Spot market context helpers for Bot 2 (Telegram AI Assistant).
 */
let bot2AccountCache: { at: number; snapshot: BinanceAccountSnapshot } | null = null;

async function getCachedAccountForAssistant(): Promise<BinanceAccountSnapshot | null> {
  const envCfg = getEnvConfig();
  if (!envCfg.keysConfigured) return null;
  if (bot2AccountCache && Date.now() - bot2AccountCache.at < 8_000) {
    return bot2AccountCache.snapshot;
  }
  try {
    const snap = await Promise.race([
      fetchBinanceAccountSnapshot(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
    ]);
    if (snap) {
      bot2AccountCache = { at: Date.now(), snapshot: snap };
      return snap;
    }
  } catch {
    // ignore transient binance timeout
  }
  return bot2AccountCache?.snapshot ?? null;
}

function escapeTgHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatEatDateTime(ms = Date.now()): string {
  const d = new Date(ms + EAT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} EAT`;
}

function normalizeSpotSymbolArg(raw?: string): string {
  if (!raw) return 'BTCUSDT';
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) return 'BTCUSDT';
  if (clean.endsWith('USDT')) return clean;
  return `${clean}USDT`;
}

interface SpotGuideSnapshot {
  symbol: string;
  price: number;
  change24hPct: number;
  buyLow: number;
  buyHigh: number;
  idealBuy: number;
  sellTarget1: number;
  sellTarget2: number;
  stopLoss: number;
  rsi14: number;
  bias: string;
}

async function computeLiveSpotGuide(spotSymbolRaw?: string): Promise<SpotGuideSnapshot | null> {
  const symbol = normalizeSpotSymbolArg(spotSymbolRaw);
  try {
    const [mkts, klinesRes] = await Promise.all([
      fetchLiveMarkets([symbol]),
      fetchLiveKlines('SPOT', symbol, '15m', 40),
    ]);
    const ticker = mkts.ok ? mkts.tickers.find((t) => t.symbol === symbol) : undefined;
    const candles = klinesRes.ok ? klinesRes.klines : [];
    const price = ticker?.price ?? candles[candles.length - 1]?.close ?? 0;
    if (!price || price <= 0) return null;

    let sumGain = 0;
    let sumLoss = 0;
    for (let i = Math.max(1, candles.length - 14); i < candles.length; i++) {
      const diff = candles[i].close - candles[i - 1].close;
      if (diff > 0) sumGain += diff;
      else sumLoss += Math.abs(diff);
    }
    const rs = sumLoss > 0 ? sumGain / sumLoss : 2;
    const rsi14 = roundTo(100 - 100 / (1 + rs), 1);

    const lows = candles.slice(-24).map((c) => c.low);
    const highs = candles.slice(-24).map((c) => c.high);
    const support24 = lows.length > 0 ? Math.min(...lows) : price * 0.98;
    const resistance24 = highs.length > 0 ? Math.max(...highs) : price * 1.025;

    const ema20 =
      candles.length >= 20
        ? candles.slice(-20).reduce((acc, c) => acc + c.close, 0) / 20
        : price;

    const buyHigh = formatPriceSmart(Math.min(price * 0.996, (ema20 + price) / 2));
    const buyLow = formatPriceSmart(Math.max(support24 * 1.001, buyHigh * 0.985));
    const idealBuy = formatPriceSmart((buyLow + buyHigh) / 2);
    const sellTarget1 = formatPriceSmart(Math.max(price * 1.014, resistance24 * 0.996));
    const sellTarget2 = formatPriceSmart(Math.max(sellTarget1 * 1.015, resistance24 * 1.018));
    const stopLoss = formatPriceSmart(buyLow * 0.984);

    const bias =
      rsi14 < 38
        ? 'Oversold — Approaching Buy Zone'
        : rsi14 > 66
          ? 'Overextended — Near Profit/Sell Zone'
          : price >= ema20
            ? 'Bullish Trend — Buy Pullbacks'
            : 'Range Consolidation — Wait Support';

    return {
      symbol,
      price: formatPriceSmart(price),
      change24hPct: roundTo(ticker?.priceChangePct ?? 0, 2),
      buyLow,
      buyHigh,
      idealBuy,
      sellTarget1,
      sellTarget2,
      stopLoss,
      rsi14,
      bias,
    };
  } catch {
    return null;
  }
}

export async function getBot2LiveSnapshotText(symbolQuery?: string): Promise<string> {
  const envCfg = getEnvConfig();
  const policy = getRiskPolicy();
  const today = getOrCreateTodayNote();
  const account = await getCachedAccountForAssistant();
  const macroFeed = await Promise.race([
    getEconomicCalendarFeed(false),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
  ]);

  const lines: string[] = [];
  lines.push(
    `ENGINE: ${config.enabled ? 'RUNNING 24/7' : 'STANDBY'} | Mode=${config.executionMode} | Scope=${config.marketScope} (Spot auto suspended -> manual Buy/Sell guides; Futures & US Stocks fully automated) | Env=${envCfg.env.toUpperCase()} | Keys=${envCfg.keysConfigured ? 'READY' : 'UNSET'} | KillSwitch=${policy.killSwitchActive ? 'ON' : 'OFF'}`
  );
  lines.push(
    `CAPS & SIZING: Notional=$${config.notionalUsdt} | Leverage=${config.leverage}x | MaxConcurrent=${config.maxConcurrentPositions} | MaxSameDirection=${config.maxSameDirectionPositions} (+1 A+ >=82 score overflow) | MaxDailyTrades=${config.maxDailyTrades}`
  );

  if (account) {
    lines.push(
      `BINANCE ACCOUNT: TotalEquity=$${roundTo(account.totalAccountEquityUsdt, 2)} | SpotTotal=$${roundTo(account.spotTotalUsdtValue, 2)} (USDT Free $${roundTo(account.spotUsdtFree, 2)}) | FuturesWallet=$${roundTo(account.futuresWalletUsdt, 2)} | FuturesAvail=$${roundTo(account.futuresAvailableUsdt, 2)} | FuturesUnrealizedPnL=${account.futuresUnrealizedPnlUsdt >= 0 ? '+' : ''}$${roundTo(account.futuresUnrealizedPnlUsdt, 2)}`
    );
    if (account.futuresPositions.length > 0) {
      lines.push(
        `OPEN FUTURES POSITIONS (${account.futuresPositions.length}): ` +
          account.futuresPositions
            .slice(0, 8)
            .map(
              (p) =>
                `${p.side} ${p.symbol} ${p.leverage}x entry=${p.entryPrice} mark=${p.markPrice} uPnL=${p.unrealizedProfit >= 0 ? '+' : ''}$${roundTo(p.unrealizedProfit, 2)} SL=${p.stopLoss ?? 'NONE'} TP=${p.takeProfit ?? 'NONE'}`
            )
            .join(' | ')
      );
    } else {
      lines.push('OPEN FUTURES POSITIONS (0): None currently open on Binance Futures.');
    }
    if (account.openOrders.length > 0) {
      lines.push(
        `OPEN BINANCE ORDERS (${account.openOrders.length}): ` +
          account.openOrders
            .slice(0, 6)
            .map((o) => `${o.market} ${o.side} ${o.symbol} ${o.type} @ ${o.stopPrice || o.price}`)
            .join(' | ')
      );
    }
  } else {
    lines.push('BINANCE ACCOUNT: Exchange account snapshot unavailable or keys unset.');
  }

  if (stockPositions.length > 0) {
    const stockUpnl = roundTo(
      stockPositions.reduce((s, p) => s + (p.unrealizedPnlUsdt ?? 0), 0),
      2
    );
    lines.push(
      `OPEN AUTOMATED STOCK POSITIONS (${stockPositions.length}/${config.maxConcurrentPositions}, uPnL=${stockUpnl >= 0 ? '+' : ''}$${stockUpnl}, Realized=$${roundTo(stockRealizedPnlUsdt, 2)}): ` +
        stockPositions
          .slice(0, 10)
          .map(
            (p) =>
              `${p.side} ${p.symbol} ${p.leverage}x $${p.notionalUsdt} entry=$${p.entryPrice} mark=$${p.markPrice} uPnL=${p.unrealizedPnlUsdt >= 0 ? '+' : ''}$${roundTo(p.unrealizedPnlUsdt, 2)} SL=$${p.stopLoss} TP1=$${p.sellTarget1}/TP2=$${p.sellTarget2}`
          )
          .join(' | ')
    );
  } else {
    lines.push(`OPEN AUTOMATED STOCK POSITIONS (0/${config.maxConcurrentPositions}): None open (Realized=$${roundTo(stockRealizedPnlUsdt, 2)}).`);
  }

  const pendingApprovals = approvalQueue.filter((q) => q.status === 'PENDING');
  if (pendingApprovals.length > 0) {
    lines.push(
      `PENDING APPROVALS (${pendingApprovals.length}): ` +
        pendingApprovals
          .slice(0, 4)
          .map((q) => `${q.market} ${q.direction} ${q.symbol} $${q.notionalUsdt} score=${q.score} SL=${q.stopLoss} TP=${q.takeProfit}`)
          .join(' | ')
    );
  }

  if (latestSignals.length > 0) {
    lines.push(
      `TOP SIGNALS: ` +
        latestSignals
          .slice(0, 6)
          .map((s) => {
            const guide = s.buySellGuide
              ? ` BuyZone=$${s.buySellGuide.buyZoneLow}-$${s.buySellGuide.buyZoneHigh}`
              : '';
            return `${s.market} ${s.symbol} ${s.direction} ${s.score}/100 (${s.grade}) entry=${s.levels.entry} SL=${s.levels.stopLoss} TP=${s.levels.takeProfit2} RR=${s.levels.riskReward}:1${guide}`;
          })
          .join(' | ')
    );
  }

  // Include live Spot Buy/Sell zone from the dedicated Spot Trading Engine
  const spotTarget = symbolQuery && !ALLOWED_STOCK_SET.has(symbolQuery) ? symbolQuery : 'BTCUSDT';
  const cachedSpot = getLatestSpotEngineSignals().plans.find((p) => p.symbol === spotTarget);
  if (cachedSpot) {
    lines.push(
      `SPOT ENGINE BUY/SELL GUIDE (${cachedSpot.symbol} · ${cachedSpot.grade} ${cachedSpot.score}/100): Price=$${cachedSpot.price} (${cachedSpot.change24hPct >= 0 ? '+' : ''}${cachedSpot.change24hPct}% 24h, RSI15m=${cachedSpot.rsi15m}, ADX1h=${cachedSpot.adx1h}) | BuyZone=$${cachedSpot.buyZoneLow}-$${cachedSpot.buyZoneHigh} (Ideal $${cachedSpot.idealBuyPrice}) | SellTargets=$${cachedSpot.sellTarget1} / $${cachedSpot.sellTarget2} | ProtectiveStop=$${cachedSpot.stopLoss} | Action=${cachedSpot.actionLabel} [Spot Auto Suspended]`
    );
  } else {
    const spotGuide = await computeLiveSpotGuide(spotTarget);
    if (spotGuide) {
      lines.push(
        `SPOT BUY/SELL GUIDE (${spotGuide.symbol}): Price=$${spotGuide.price} (${spotGuide.change24hPct >= 0 ? '+' : ''}${spotGuide.change24hPct}% 24h, RSI14=${spotGuide.rsi14}) | BuyZone=$${spotGuide.buyLow}-$${spotGuide.buyHigh} (Ideal $${spotGuide.idealBuy}) | SellTargets=$${spotGuide.sellTarget1} / $${spotGuide.sellTarget2} | ProtectiveStop=$${spotGuide.stopLoss} | Bias=${spotGuide.bias}`
      );
    }
  }

  const m = today.metrics;
  lines.push(
    `TODAY EAT (${today.dayKey}): cycles=${m.cyclesRun}, strongSignals=${m.strongSignalsFound}, executed=${m.ordersExecuted}, skipped=${m.ordersSkipped}, cancelled=${m.ordersCancelledHopeless + m.ordersCancelledReversed + m.ordersCancelledStale + m.ordersCancelledDiverse}, positionsClosedProtection=${m.positionsClosedProtection}`
  );
  if (today.events.length > 0) {
    lines.push(
      `RECENT EVENTS: ` +
        today.events
          .slice(0, 6)
          .map((e) => `[${e.timeEat}] ${e.title}${e.detail ? ` (${e.detail.slice(0, 100)})` : ''}`)
          .join(' | ')
    );
  }

  if (macroFeed) {
    const nowMs = Date.now();
    const upcomingMacro = macroFeed.macroEvents
      .filter((e) => e.impact === 'HIGH' && e.timestamp >= nowMs - 2 * 3600_000)
      .slice(0, 3);
    if (upcomingMacro.length > 0) {
      lines.push(
        `HIGH-IMPACT MACRO: ` +
          upcomingMacro
            .map((e) => `${e.country} ${e.title} (${formatEatDateTime(e.timestamp)}) Fcst=${e.forecast} Prev=${e.previous}`)
            .join(' | ')
      );
    }
  }

  return lines.join('\n');
}

export async function formatBot2CommandHtml(command: string, arg?: string): Promise<string | null> {
  const cmd = command.toLowerCase();
  const envCfg = getEnvConfig();
  const policy = getRiskPolicy();
  const today = getOrCreateTodayNote();

  if (cmd === '/status') {
    const account = await getCachedAccountForAssistant();
    const futPos = account?.futuresPositions ?? [];
    const futUpnl = roundTo(account?.futuresUnrealizedPnlUsdt ?? 0, 2);
    const stkUpnl = roundTo(stockPositions.reduce((s, p) => s + (p.unrealizedPnlUsdt ?? 0), 0), 2);
    const topSig = latestSignals[0];
    return [
      '<b>Live Portfolio &amp; Autopilot Status</b>',
      `<code>${escapeTgHtml(formatEatDateTime())}</code>`,
      `• Engine: <b>${config.enabled ? 'RUNNING 24/7' : 'STANDBY'}</b> (${escapeTgHtml(config.executionMode)} · Scope: ${escapeTgHtml(config.marketScope)})`,
      `• Exchange: <b>Binance ${escapeTgHtml(envCfg.env.toUpperCase())}</b>${account ? ` · Total Equity <b>$${roundTo(account.totalAccountEquityUsdt, 2)}</b>` : ''}`,
      account
        ? `• Wallets: Futures <b>$${roundTo(account.futuresWalletUsdt, 2)}</b> (Avail $${roundTo(account.futuresAvailableUsdt, 2)}) | Spot $${roundTo(account.spotTotalUsdtValue, 2)}`
        : '• Wallets: Connect or verify Binance API keys to display live wallet totals.',
      `• Open Futures: <b>${futPos.length}/${config.maxConcurrentPositions}</b> (uPnL <b>${futUpnl >= 0 ? '+' : ''}$${futUpnl}</b>)`,
      `• Open Automated Stocks: <b>${stockPositions.length}/${config.maxConcurrentPositions}</b> (uPnL <b>${stkUpnl >= 0 ? '+' : ''}$${stkUpnl}</b> · Realized $${roundTo(stockRealizedPnlUsdt, 2)})`,
      `• Caps: Same-Direction <b>${config.maxSameDirectionPositions}</b> (+1 A+ slot) · Daily Trades ${today.metrics.ordersExecuted}/${config.maxDailyTrades}`,
      topSig
        ? `• Top Signal: <b>${escapeTgHtml(topSig.symbol)}</b> (${escapeTgHtml(topSig.market)} ${escapeTgHtml(topSig.direction)} ${topSig.score}/100)`
        : '• Top Signal: Scanner warming up',
    ].join('\n');
  }

  if (cmd === '/positions') {
    const account = await getCachedAccountForAssistant();
    const futPos = account?.futuresPositions ?? [];
    const lines = ['<b>Live Open Positions (Futures &amp; Automated Stocks)</b>', `<code>${escapeTgHtml(formatEatDateTime())}</code>`];

    if (futPos.length === 0 && stockPositions.length === 0) {
      lines.push('No open Futures or automated Stock positions right now.');
      return lines.join('\n');
    }

    if (futPos.length > 0) {
      lines.push('', `<b>Binance Futures (${futPos.length}):</b>`);
      for (const p of futPos.slice(0, 10)) {
        const upnl = roundTo(p.unrealizedProfit, 2);
        lines.push(
          `• <b>${escapeTgHtml(p.side)} ${escapeTgHtml(p.symbol)}</b> (${p.leverage}x) | Entry <code>${p.entryPrice}</code> · Mark <code>${p.markPrice}</code> | PnL <b>${upnl >= 0 ? '+' : ''}$${upnl}</b> | SL <code>${p.stopLoss ?? 'Auto-Attach'}</code> · TP <code>${p.takeProfit ?? 'Auto-Attach'}</code>`
        );
      }
    }

    if (stockPositions.length > 0) {
      lines.push('', `<b>Automated US Stocks &amp; ETFs (${stockPositions.length}):</b>`);
      for (const p of stockPositions.slice(0, 12)) {
        const upnl = roundTo(p.unrealizedPnlUsdt, 2);
        lines.push(
          `• <b>${escapeTgHtml(p.side)} ${escapeTgHtml(p.symbol)}</b> (${p.leverage}x · $${p.notionalUsdt}) | Entry <code>$${p.entryPrice}</code> · Mark <code>$${p.markPrice}</code> | PnL <b>${upnl >= 0 ? '+' : ''}$${upnl}</b> (${p.roePct >= 0 ? '+' : ''}${p.roePct}%) | SL <code>$${p.stopLoss}</code> · TP1 <code>$${p.sellTarget1}</code> / TP2 <code>$${p.sellTarget2}</code>`
        );
      }
    }
    return lines.join('\n');
  }

  if (cmd === '/trades') {
    const events = today.events.filter((e) => e.kind !== 'CYCLE').slice(0, 10);
    const lines = [
      `<b>Today’s Trading Timeline (${escapeTgHtml(today.dayKey)} · EAT)</b>`,
      `Executed: <b>${today.metrics.ordersExecuted}</b> | Strong Signals: <b>${today.metrics.strongSignalsFound}</b> | Protection Actions: <b>${today.metrics.positionsClosedProtection + today.metrics.ordersCancelledHopeless + today.metrics.ordersCancelledReversed}</b>`,
      '',
    ];
    if (events.length === 0) {
      lines.push('No trades or protection events logged yet today.');
    } else {
      for (const ev of events) {
        lines.push(`• <b>${escapeTgHtml(ev.timeEat)}</b> — ${escapeTgHtml(ev.title)}`);
      }
    }
    return lines.join('\n');
  }

  if (cmd === '/stocks') {
    const stockSignals = latestSignals.filter((s) => s.market === 'STOCKS').slice(0, 6);
    const stkUpnl = roundTo(stockPositions.reduce((s, p) => s + (p.unrealizedPnlUsdt ?? 0), 0), 2);
    const lines = [
      '<b>Automated US Stocks &amp; ETFs Desk</b>',
      `• Status: <b>${config.enabled && (config.marketScope === 'STOCKS' || config.marketScope === 'BOTH') ? '24/7 FULL AUTOMATION ACTIVE' : 'MONITORING'}</b> (LONG &amp; SHORT + SL/TP1/TP2 + Protection)`,
      `• Open Positions: <b>${stockPositions.length}/${config.maxConcurrentPositions}</b> (Same-Dir Cap: ${config.maxSameDirectionPositions}) · uPnL <b>${stkUpnl >= 0 ? '+' : ''}$${stkUpnl}</b> · Realized $${roundTo(stockRealizedPnlUsdt, 2)}`,
    ];
    if (stockPositions.length > 0) {
      lines.push('', '<b>Active Stock Trades:</b>');
      for (const p of stockPositions.slice(0, 6)) {
        lines.push(
          `• <b>${escapeTgHtml(p.side)} ${escapeTgHtml(p.symbol)}</b> @ <code>$${p.entryPrice}</code> -> <code>$${p.markPrice}</code> (${p.unrealizedPnlUsdt >= 0 ? '+' : ''}$${roundTo(p.unrealizedPnlUsdt, 2)}) · Buy Zone $${p.buyZoneLow}-$${p.buyZoneHigh} · Sell $${p.sellTarget1}/$${p.sellTarget2}`
        );
      }
    }
    if (stockSignals.length > 0) {
      lines.push('', '<b>Top Stock Signals &amp; Buy/Sell Zones:</b>');
      for (const s of stockSignals) {
        const z = s.buySellGuide
          ? `Buy <code>$${s.buySellGuide.buyZoneLow}-$${s.buySellGuide.buyZoneHigh}</code> · Sell <code>$${s.buySellGuide.sellTarget1}/$${s.buySellGuide.sellTarget2}</code>`
          : `SL <code>$${s.levels.stopLoss}</code> · TP <code>$${s.levels.takeProfit2}</code>`;
        lines.push(`• <b>${escapeTgHtml(s.direction)} ${escapeTgHtml(s.symbol)}</b> (${s.score}/100 · ${escapeTgHtml(s.grade)}) — ${z}`);
      }
    }
    return lines.join('\n');
  }

  if (cmd === '/signals') {
    const top = latestSignals.slice(0, 8);
    const lines = ['<b>Top Live Autopilot Signals (Futures &amp; Stocks)</b>', `<code>${escapeTgHtml(formatEatDateTime())}</code>`, ''];
    if (top.length === 0) {
      lines.push('Scanner has not completed a full cycle yet. Check back in 30 seconds.');
    } else {
      for (const s of top) {
        lines.push(
          `• <b>${escapeTgHtml(s.market)} · ${escapeTgHtml(s.direction)} ${escapeTgHtml(s.symbol)}</b> — Score <b>${s.score}/100</b> (${escapeTgHtml(s.grade)}) | Entry <code>${s.levels.entry}</code> · SL <code>${s.levels.stopLoss}</code> · TP <code>${s.levels.takeProfit2}</code> (R:R ${s.levels.riskReward}:1)`
        );
      }
    }
    return lines.join('\n');
  }

  if (cmd === '/spot') {
    const targets = arg
      ? [arg.toUpperCase().endsWith('USDT') ? arg.toUpperCase() : `${arg.toUpperCase()}USDT`]
      : ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];
    let spotSnap = getLatestSpotEngineSignals();
    const matchedPlans = targets
      .map((t) => spotSnap.plans.find((p) => p.symbol === t))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    if (matchedPlans.length === 0) {
      spotSnap = await runSpotEngineScan(targets);
    }
    const proPlans = targets
      .map((t) => spotSnap.plans.find((p) => p.symbol === t))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    const lines = [
      '<b>Spot Trading Engine — Pro Where to Buy &amp; Where to Sell</b>',
      '<i>Spot auto-execution stays SUSPENDED; Stage 1 Scan + Stage 2 Pro Indicators for manual Limit/OCO entries:</i>',
      '',
    ];
    if (proPlans.length > 0) {
      for (const p of proPlans) {
        lines.push(
          `• <b>${escapeTgHtml(p.symbol)}</b> @ <code>$${p.price}</code> (${p.change24hPct >= 0 ? '+' : ''}${p.change24hPct}% · ${escapeTgHtml(p.grade)} ${p.score}/100 · R:R ${p.riskReward}:1)`,
          `  🟢 <b>Where to Buy:</b> <code>$${p.buyZoneLow} – $${p.buyZoneHigh}</code> (Ideal $${p.idealBuyPrice})`,
          `  🔴 <b>Where to Sell:</b> TP1 <code>$${p.sellTarget1}</code> · TP2 <code>$${p.sellTarget2}</code> · Protective Stop <code>$${p.stopLoss}</code>`,
          `  <i>${escapeTgHtml(p.actionLabel)} · ${escapeTgHtml(p.indicatorsSummary)}</i>`
        );
      }
      return lines.join('\n');
    }

    const guides = (await Promise.all(targets.map((t) => computeLiveSpotGuide(t)))).filter(
      (g): g is SpotGuideSnapshot => Boolean(g)
    );
    if (guides.length === 0) {
      lines.push('Unable to fetch live Spot candles for that pair right now. Try <code>/spot BTC</code> or <code>/spot ETH</code>.');
    } else {
      for (const g of guides) {
        lines.push(
          `• <b>${escapeTgHtml(g.symbol)}</b> @ <code>$${g.price}</code> (${g.change24hPct >= 0 ? '+' : ''}${g.change24hPct}% · RSI ${g.rsi14})`,
          `  🟢 <b>Where to Buy:</b> <code>$${g.buyLow} – $${g.buyHigh}</code> (Ideal $${g.idealBuy})`,
          `  🔴 <b>Where to Sell:</b> TP1 <code>$${g.sellTarget1}</code> · TP2 <code>$${g.sellTarget2}</code> · Protective Stop <code>$${g.stopLoss}</code>`,
          `  <i>${escapeTgHtml(g.bias)}</i>`
        );
      }
    }
    return lines.join('\n');
  }

  if (cmd === '/approvals') {
    pruneExpiredApprovals();
    const pending = approvalQueue.filter((q) => q.status === 'PENDING');
    if (pending.length === 0) {
      return '<b>Pending Approvals</b>\nNo orders are waiting for manual operator approval right now.';
    }
    const lines = [`<b>Pending Operator Approvals (${pending.length})</b>`, ''];
    for (const q of pending.slice(0, 8)) {
      lines.push(
        `• <b>${escapeTgHtml(q.market)} ${escapeTgHtml(q.direction)} ${escapeTgHtml(q.symbol)}</b> ($${q.notionalUsdt} · ${q.score}/100) | SL <code>${q.stopLoss}</code> · TP <code>${q.takeProfit}</code>`
      );
    }
    lines.push('', '<i>Approve or reject inside the 24/7 Autopilot -> Approval Queue panel.</i>');
    return lines.join('\n');
  }

  if (cmd === '/missed') {
    const skipped = today.events.filter((e) => e.kind === 'ORDER_SKIPPED').slice(0, 8);
    const lines = [
      '<b>Recent Paused / Missed Opportunities</b>',
      `Current Safety Caps: Max Concurrent <b>${config.maxConcurrentPositions}</b> · Max Same Direction <b>${config.maxSameDirectionPositions}</b> (+1 A+ >=82 score overflow) · Daily Cap <b>${config.maxDailyTrades}</b>`,
      '',
    ];
    if (skipped.length === 0) {
      lines.push('No strong opportunities were skipped by risk caps today.');
    } else {
      for (const ev of skipped) {
        lines.push(`• <b>${escapeTgHtml(ev.timeEat)}</b> ${escapeTgHtml(ev.title)}\n  <i>${escapeTgHtml(ev.detail)}</i>`);
      }
    }
    return lines.join('\n');
  }

  if (cmd === '/macro') {
    const sessions = computeMarketSessions();
    const feed = await getEconomicCalendarFeed(false).catch(() => null);
    const lines = ['<b>Market Sessions &amp; Macro Calendar (EAT)</b>', ''];
    for (const s of sessions) {
      lines.push(`• <b>${escapeTgHtml(s.name)}</b>: ${escapeTgHtml(s.status)} (${escapeTgHtml(s.hoursEat)})`);
    }
    const highEvents = (feed?.macroEvents ?? [])
      .filter((e) => e.impact === 'HIGH' && e.timestamp >= Date.now() - 2 * 3600_000)
      .slice(0, 5);
    if (highEvents.length > 0) {
      lines.push('', '<b>Upcoming High-Impact Macro Catalysts:</b>');
      for (const e of highEvents) {
        lines.push(
          `• <b>${escapeTgHtml(e.country)} · ${escapeTgHtml(e.title)}</b> — <code>${escapeTgHtml(formatEatDateTime(e.timestamp))}</code> (Fcst ${escapeTgHtml(e.forecast)} | Prev ${escapeTgHtml(e.previous)})`
        );
      }
    }
    return lines.join('\n');
  }

  if (cmd === '/health') {
    return [
      '<b>24/7 System Health</b>',
      `• Autopilot State: <b>${config.enabled ? 'RUNNING 24/7' : 'STANDBY'}</b> (Cycles: ${totalCyclesSinceBoot}, Consecutive Errors: ${consecutiveErrors})`,
      `• Last Cycle: ${lastCycleAt ? escapeTgHtml(formatEatDateTime(lastCycleAt)) : 'Pending'} (${lastCycleDurationMs ?? '—'}ms)`,
      `• Protection Guard: ${lastSweepAt ? escapeTgHtml(formatEatDateTime(lastSweepAt)) : 'Pending'} (KillSwitch: ${policy.killSwitchActive ? 'ACTIVE' : 'OFF'}, DailyLossStop: ${dailyLossStopBreached ? 'TRIGGERED' : 'OK'})`,
      `• Binance Env: <b>${escapeTgHtml(envCfg.env.toUpperCase())}</b> (${envCfg.keysConfigured ? 'Keys Configured' : 'Keys Unset'})`,
    ].join('\n');
  }

  return null;
}

/**
 * Boots persisted state, auto-arms the 24/7 loop on fresh Demo sandbox when keys are
 * present (unless explicitly paused on disk or kill-switch locked), and runs the initial scan.
 */
export function bootAutopilotEngine(): void {
  const hadSavedState = fs.existsSync(STATE_FILE);
  loadStateFromDisk();
  const policy = getRiskPolicy();
  const envCfg = getEnvConfig();

  if (!hadSavedState && envCfg.env === 'demo' && envCfg.keysConfigured && !policy.killSwitchActive && config.executionMode === 'AUTO') {
    config.enabled = true;
    config.autoExecuteEntries = true;
  }

  // Reset any stale armed state if kill switch is active or keys aren't set (unless STOCKS only)
  if (config.enabled && (policy.killSwitchActive || (!envCfg.keysConfigured && config.marketScope !== 'STOCKS'))) {
    config.enabled = false;
  }
  if (config.enabled) {
    degradedPaused = false;
    degradedRetryAt = null;
    if (config.autoExecuteEntries && !policy.autoExecEnabled) {
      updateRiskPolicy({ autoExecEnabled: true });
    }
    scheduleLoop();
  }
  // Always run the 10s Account Protection & SL/TP Auto-Heal Guard whenever keys or stock positions exist
  configurePostTradeShieldCallbacks({
    onUrgentSweep: () => runProtectionSweep({ trigger: 'auto' }),
    intervalMs: PROTECTION_SWEEP_INTERVAL_MS,
  });
  registerReporterDataProvider({
    getAutopilotSnapshot: () => ({
      accountUnrealizedPnlUsdt: lastAccountUnrealizedPnlUsdt,
      accountSynced: lastAccountSynced,
      evaluatedPositions,
      stockPositions,
      stockUnrealizedPnlUsdt: roundTo(
        stockPositions.reduce((acc, p) => acc + (p.unrealizedPnlUsdt ?? 0), 0),
        2
      ),
      stockRealizedPnlUsdt: roundTo(stockRealizedPnlUsdt, 2),
      todayNote: getOrCreateTodayNote(),
    }),
  });
  ensureProtectionGuardLoop();

  // Delayed startup: run protection sweep FIRST (after env auto-detect), then initial cycle
  setTimeout(() => {
    if ((envCfg.keysConfigured || stockPositions.length > 0) && config.protectCapitalEnabled && !policy.killSwitchActive) {
      void runProtectionSweep({ trigger: 'auto' });
    }
    void runAutopilotCycle({
      trigger: config.enabled ? 'auto' : 'boot-preview',
      allowExecution: config.enabled,
    });
  }, 5500);
}

export function shutdownAutopilotEngine(): void {
  clearSchedulerTimer();
  clearProtectionGuardTimer();
  shutdownPostTradeShield();
  saveStateToDisk();
}
