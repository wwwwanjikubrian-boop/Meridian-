// ============================================================================
// REPORTER ENGINE
// Aggregates live account balances, wallet availability, active trades & live
// price/PnL movements, today's execution & protection metrics, Spot Buy/Sell
// levels, and P2P desk telemetry into one executive snapshot.
// ============================================================================

import { fetchBinanceAccountSnapshot, type BinanceAccountSnapshot } from './exchangeExecutionLayer.ts';
import { collectSubSecondTicker } from './highSpeedCollectorLayer.ts';
import { getLatestSpotEngineSignals } from './spotEngineLayer.ts';
import { getP2PEngineTelemetry } from './p2pEngineLayer.ts';
import { roundTo } from './quantIndicatorsLayer.ts';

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

export interface ExecutiveSystemReport {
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
}

export interface ReporterEngineTelemetry {
  engineId: 'reporter_engine';
  name: string;
  status: 'REPORTING_LIVE';
  lastReportAt: number | null;
  lastReportLatencyMs: number | null;
  reportsGeneratedCount: number;
}

export interface ReporterDataProvider {
  getAutopilotSnapshot: () => {
    accountUnrealizedPnlUsdt: number | null;
    accountSynced: boolean;
    evaluatedPositions: Array<{
      symbol: string;
      side: 'LONG' | 'SHORT';
      entryPrice: number;
      markPrice: number;
      unrealizedPnlUsdt: number;
      roePct: number;
      stopLoss?: number;
      takeProfit?: number;
      recoveryProbabilityPct: number;
      reason: string;
    }>;
    stockPositions: Array<{
      symbol: string;
      side: 'LONG' | 'SHORT';
      entryPrice: number;
      markPrice: number;
      unrealizedPnlUsdt: number;
      roePct: number;
      stopLoss: number;
      sellTarget2: number;
      recoveryProbabilityPct?: number;
      protectionReason?: string;
    }>;
    stockUnrealizedPnlUsdt: number;
    stockRealizedPnlUsdt: number;
    todayNote: {
      dayKey: string;
      headline: string;
      metrics: {
        cyclesRun: number;
        strongSignalsFound: number;
        ordersExecuted: number;
        ordersCancelledHopeless: number;
        ordersCancelledReversed: number;
        ordersCancelledStale: number;
        ordersCancelledDiverse: number;
        positionsClosedProtection: number;
        estimatedRiskProtectedUsdt: number;
      };
    };
  };
}

let provider: ReporterDataProvider | null = null;
let cachedAccount: { at: number; data: BinanceAccountSnapshot | null } = { at: 0, data: null };
let lastReportAt: number | null = null;
let lastReportLatencyMs: number | null = null;
let reportsGeneratedCount = 0;

export function registerReporterDataProvider(p: ReporterDataProvider): void {
  provider = p;
}

async function getFastAccountSnapshot(forceRefresh = false): Promise<BinanceAccountSnapshot | null> {
  if (!forceRefresh && cachedAccount.data && Date.now() - cachedAccount.at < 8_000) {
    return cachedAccount.data;
  }
  try {
    const snap = await Promise.race([
      fetchBinanceAccountSnapshot(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
    ]);
    if (snap) {
      cachedAccount = { at: Date.now(), data: snap };
      return snap;
    }
  } catch {
    // ignore transient error
  }
  return cachedAccount.data;
}

export async function generateExecutiveReport(opts?: {
  authenticated?: boolean;
  includeAccountRefresh?: boolean;
}): Promise<ExecutiveSystemReport> {
  const started = performance.now();
  const authenticated = Boolean(opts?.authenticated);
  const ap = provider?.getAutopilotSnapshot();
  const account = authenticated ? await getFastAccountSnapshot(Boolean(opts?.includeAccountRefresh)) : null;

  const activeMovements: ActiveTradeMovementItem[] = [];
  if (authenticated && ap) {
    for (const fp of ap.evaluatedPositions) {
      const subTick = collectSubSecondTicker(fp.symbol);
      const livePx = subTick?.price && subTick.price > 0 ? subTick.price : fp.markPrice;
      const dirSign = fp.side === 'SHORT' ? -1 : 1;
      const movePct =
        fp.entryPrice > 0 ? roundTo(((livePx - fp.entryPrice) / fp.entryPrice) * 100 * dirSign, 2) : 0;
      activeMovements.push({
        symbol: fp.symbol,
        market: 'FUTURES',
        side: fp.side,
        entryPrice: fp.entryPrice,
        livePrice: livePx,
        priceChangeFromEntryPct: movePct,
        unrealizedPnlUsdt: fp.unrealizedPnlUsdt,
        roePct: fp.roePct,
        stopLoss: fp.stopLoss ?? null,
        takeProfit: fp.takeProfit ?? null,
        recoveryProbabilityPct: fp.recoveryProbabilityPct,
        statusNote: fp.reason,
      });
    }

    for (const sp of ap.stockPositions) {
      const dirSign = sp.side === 'SHORT' ? -1 : 1;
      const movePct =
        sp.entryPrice > 0 ? roundTo(((sp.markPrice - sp.entryPrice) / sp.entryPrice) * 100 * dirSign, 2) : 0;
      activeMovements.push({
        symbol: sp.symbol,
        market: 'STOCKS',
        side: sp.side,
        entryPrice: sp.entryPrice,
        livePrice: sp.markPrice,
        priceChangeFromEntryPct: movePct,
        unrealizedPnlUsdt: sp.unrealizedPnlUsdt,
        roePct: sp.roePct,
        stopLoss: sp.stopLoss,
        takeProfit: sp.sellTarget2,
        recoveryProbabilityPct: sp.recoveryProbabilityPct ?? null,
        statusNote: sp.protectionReason ?? 'Monitored by Post-Trade Shield.',
      });
    }
  }

  const spotSignals = getLatestSpotEngineSignals();
  const p2pTelemetry = getP2PEngineTelemetry();
  const noteMetrics = ap?.todayNote.metrics;
  const elapsedMs = Math.round((performance.now() - started) * 100) / 100;

  lastReportAt = Date.now();
  lastReportLatencyMs = elapsedMs;
  reportsGeneratedCount += 1;

  return {
    engineId: 'reporter_engine',
    generatedAt: lastReportAt,
    generationLatencyMs: elapsedMs,
    balances: {
      accountSynced: Boolean(account ? account.futuresReachable || account.spotReachable : ap?.accountSynced),
      totalEquityUsdt: account ? roundTo(account.totalAccountEquityUsdt, 2) : null,
      spotTotalUsdt: account ? roundTo(account.spotTotalUsdtValue, 2) : null,
      spotUsdtFree: account ? roundTo(account.spotUsdtFree, 2) : null,
      futuresWalletUsdt: account ? roundTo(account.futuresWalletUsdt, 2) : null,
      futuresAvailableUsdt: account ? roundTo(account.futuresAvailableUsdt, 2) : null,
      futuresUnrealizedPnlUsdt: account
        ? roundTo(account.futuresUnrealizedPnlUsdt, 2)
        : ap?.accountUnrealizedPnlUsdt ?? null,
      stockUnrealizedPnlUsdt: authenticated && ap ? roundTo(ap.stockUnrealizedPnlUsdt, 2) : 0,
      stockRealizedPnlUsdt: authenticated && ap ? roundTo(ap.stockRealizedPnlUsdt, 2) : 0,
    },
    activeMovements,
    todayLedger: {
      dayKey: ap?.todayNote.dayKey ?? '',
      cyclesRun: noteMetrics?.cyclesRun ?? 0,
      strongSignalsFound: noteMetrics?.strongSignalsFound ?? 0,
      ordersExecuted: noteMetrics?.ordersExecuted ?? 0,
      ordersCancelledProtection:
        (noteMetrics?.ordersCancelledHopeless ?? 0) +
        (noteMetrics?.ordersCancelledReversed ?? 0) +
        (noteMetrics?.ordersCancelledStale ?? 0) +
        (noteMetrics?.ordersCancelledDiverse ?? 0),
      positionsClosedProtection: noteMetrics?.positionsClosedProtection ?? 0,
      estimatedRiskProtectedUsdt: roundTo(noteMetrics?.estimatedRiskProtectedUsdt ?? 0, 2),
      headline: ap?.todayNote.headline ?? 'Engine initializing.',
    },
    spotSummary: {
      automationSuspended: true,
      analyzedCount: spotSignals.plans.length,
      buyZoneCount: spotSignals.buyZoneReadyCount,
      sellZoneCount: spotSignals.sellZoneReadyCount,
    },
    p2pSummary: {
      formatsPreserved: true,
      bestSpreadPct: p2pTelemetry.bestSpreadPct,
      verifiedMerchants: p2pTelemetry.verifiedMerchantCount,
    },
  };
}

export function getReporterEngineTelemetry(): ReporterEngineTelemetry {
  return {
    engineId: 'reporter_engine',
    name: 'Reporter Engine (Balances & Movements)',
    status: 'REPORTING_LIVE',
    lastReportAt,
    lastReportLatencyMs,
    reportsGeneratedCount,
  };
}
