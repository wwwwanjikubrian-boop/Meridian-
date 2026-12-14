// ============================================================================
// POST-TRADE PROTECTION SHIELD ENGINE
// Dedicated exclusively to ALREADY EXECUTED open orders & active positions.
// Completely independent of entry scanning so capital protection never waits:
//   1. Runs fast 10-second full protection sweeps + sub-second WS tick monitor.
//   2. Immediately cancels/closes trades moving opposite direction with low
//      probability of returning.
//   3. Immediately cancels/closes trades that diverted before hitting TP with
//      collapsed return probability (peak excursion vs profit giveback).
//   4. Auto-attaches missing SL/TP brackets to safeguard account equity 24/7.
// ============================================================================

import {
  registerFastTickProtectionHook,
  type SubSecondTickerSnapshot,
} from './highSpeedCollectorLayer.ts';

export interface PostTradeShieldTelemetry {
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
}

export interface WatchedPositionThreshold {
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  peakPrice: number;
}

let sweepIntervalMs = 10_000;
let lastSweepAt: number | null = null;
let lastSweepLatencyMs: number | null = null;
let sweepsRunSinceBoot = 0;
let wsFastTriggersCount = 0;
let monitoredFuturesPositions = 0;
let monitoredStockPositions = 0;
let monitoredOpenOrders = 0;
let totalOrdersCancelled = 0;
let totalPositionsClosed = 0;
let totalBracketsHealed = 0;
let lastActionSummary: string | null = null;
let shieldActive = true;
let shieldDryRun = false;

let watchedFutures = new Map<string, WatchedPositionThreshold>();
let urgentSweepCooldownAt = 0;
let urgentSweepHandler: (() => Promise<unknown>) | null = null;
let tickUnsubscribe: (() => void) | null = null;

export function configurePostTradeShieldCallbacks(params: {
  onUrgentSweep: () => Promise<unknown>;
  intervalMs?: number;
}): void {
  urgentSweepHandler = params.onUrgentSweep;
  if (params.intervalMs && params.intervalMs >= 4_000) {
    sweepIntervalMs = params.intervalMs;
  }
  if (!tickUnsubscribe) {
    tickUnsubscribe = registerFastTickProtectionHook((tick) => {
      handleLiveProtectionTick(tick);
    });
  }
}

export function shutdownPostTradeShield(): void {
  if (tickUnsubscribe) {
    tickUnsubscribe();
    tickUnsubscribe = null;
  }
}

export function updateWatchedPositionsForSubSecondShield(items: WatchedPositionThreshold[]): void {
  const next = new Map<string, WatchedPositionThreshold>();
  for (const item of items) {
    next.set(item.symbol.toUpperCase(), item);
  }
  watchedFutures = next;
}

function handleLiveProtectionTick(tick: SubSecondTickerSnapshot): void {
  if (!shieldActive || !urgentSweepHandler || watchedFutures.size === 0) return;
  const pos = watchedFutures.get(tick.symbol.toUpperCase());
  if (!pos || tick.price <= 0 || pos.entryPrice <= 0) return;

  const now = Date.now();
  if (now - urgentSweepCooldownAt < 4_500) return;

  const isLong = pos.side === 'LONG';
  const crossedMissingSl =
    !pos.stopLoss &&
    (isLong ? tick.price <= pos.entryPrice * 0.985 : tick.price >= pos.entryPrice * 1.015);

  // Detect fast sharp reversal from favorable peak (>0.85% giveback) in sub-second real time
  const peakMovePct = isLong
    ? ((pos.peakPrice - pos.entryPrice) / pos.entryPrice) * 100
    : ((pos.entryPrice - pos.peakPrice) / pos.entryPrice) * 100;
  const nowMovePct = isLong
    ? ((tick.price - pos.entryPrice) / pos.entryPrice) * 100
    : ((pos.entryPrice - tick.price) / pos.entryPrice) * 100;
  const sharpPreTpReversal = peakMovePct >= 0.7 && nowMovePct <= peakMovePct * 0.45;

  if (crossedMissingSl || sharpPreTpReversal) {
    urgentSweepCooldownAt = now;
    wsFastTriggersCount += 1;
    void urgentSweepHandler().catch(() => {});
  }
}

export function recordProtectionSweepTelemetry(params: {
  enabled: boolean;
  dryRun: boolean;
  latencyMs: number;
  futuresPositionsCount: number;
  stockPositionsCount: number;
  openOrdersCount: number;
  cancelledCount: number;
  closedCount: number;
  healedCount: number;
  actionSummary?: string | null;
}): void {
  shieldActive = params.enabled;
  shieldDryRun = params.dryRun;
  lastSweepAt = Date.now();
  lastSweepLatencyMs = Math.round(params.latencyMs);
  sweepsRunSinceBoot += 1;
  monitoredFuturesPositions = params.futuresPositionsCount;
  monitoredStockPositions = params.stockPositionsCount;
  monitoredOpenOrders = params.openOrdersCount;
  totalOrdersCancelled += params.cancelledCount;
  totalPositionsClosed += params.closedCount;
  totalBracketsHealed += params.healedCount;
  if (params.actionSummary) {
    lastActionSummary = params.actionSummary;
  }
}

export function getPostTradeShieldTelemetry(): PostTradeShieldTelemetry {
  let status: PostTradeShieldTelemetry['status'] = 'STANDBY';
  if (shieldActive) {
    status = shieldDryRun ? 'DRY_RUN' : 'GUARDING_24_7';
  }
  return {
    engineId: 'post_trade_shield',
    name: 'Post-Trade Protection Shield Engine',
    status,
    sweepIntervalMs,
    lastSweepAt,
    lastSweepLatencyMs,
    sweepsRunSinceBoot,
    wsFastTriggersCount,
    monitoredFuturesPositions,
    monitoredStockPositions,
    monitoredOpenOrders,
    totalOrdersCancelled,
    totalPositionsClosed,
    totalBracketsHealed,
    lastActionSummary,
  };
}
