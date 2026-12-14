// ============================================================================
// CORE ENGINE ORCHESTRATOR
// Coordinates all 9 specialized sub-second engines into one unified trading OS:
//   1. High-Speed Data Collection Engine (<1s WS + cached Equities/Macro)
//   2. Futures Trading Engine (Scan First -> Pro Analysis)
//   3. Stock Trading Engine (Scan First -> Pro Analysis -> LONG/SHORT)
//   4. Spot Trading Engine (Scan First -> Pro Analysis -> Buy/Sell Zones · Auto Suspended)
//   5. P2P Engine (KES/M-Pesa format-preserved liquidity desk)
//   6. Confirmation Engine (Mandatory pre-execution gate + ticket minting)
//   7. Automated Execution Engine (Dispatches confirmed Futures & Stocks)
//   8. Post-Trade Protection Shield Engine (10s sweep + <1s WS reversal cut)
//   9. Reporter Engine (Live balances, movements & executive telemetry)
// ============================================================================

import {
  getCollectorTelemetry,
  startHighSpeedCollector,
  stopHighSpeedCollector,
  type CollectorTelemetry,
} from './highSpeedCollectorLayer.ts';
import {
  getFuturesEngineTelemetry,
  type FuturesEngineTelemetry,
} from './futuresEngineLayer.ts';
import {
  getStockEngineTelemetry,
  type StockEngineTelemetry,
} from './stockEngineLayer.ts';
import {
  getSpotEngineTelemetry,
  runSpotEngineScan,
  type SpotEngineTelemetry,
} from './spotEngineLayer.ts';
import {
  getP2PEngineTelemetry,
  type P2PEngineTelemetry,
} from './p2pEngineLayer.ts';
import {
  getConfirmationEngineTelemetry,
  type ConfirmationEngineTelemetry,
} from './confirmationEngineLayer.ts';
import {
  getAutomatedExecutionTelemetry,
  type AutomatedExecutionTelemetry,
} from './automationExecutorLayer.ts';
import {
  getPostTradeShieldTelemetry,
  type PostTradeShieldTelemetry,
} from './postTradeShieldLayer.ts';
import {
  recordMonitoringObservation,
  getContinuousMonitoringSnapshot,
} from './continuousMonitoringLayer.ts';
import { getRealtimeStreamStats } from './realtimeStreamLayer.ts';
import { getFuturesProtectionHalt } from './automationExecutorLayer.ts';
import { getRiskPolicy } from '../binanceService.ts';
import {
  generateExecutiveReport,
  getReporterEngineTelemetry,
  type ExecutiveSystemReport,
  type ReporterEngineTelemetry,
} from './reporterEngineLayer.ts';

export interface CoreEngineArchitectureSnapshot {
  ok: true;
  orchestratorState: 'ONLINE_SUBSECOND';
  spotAutomationSuspended: true;
  architectureLatencyMs: number;
  updatedAt: number;
  collector: CollectorTelemetry;
  engines: {
    futures: FuturesEngineTelemetry;
    stocks: StockEngineTelemetry;
    spot: SpotEngineTelemetry;
    p2p: P2PEngineTelemetry;
    confirmation: ConfirmationEngineTelemetry;
    executor: AutomatedExecutionTelemetry;
    shield: PostTradeShieldTelemetry;
    reporter: ReporterEngineTelemetry;
  };
  report: ExecutiveSystemReport;
  monitoring: ReturnType<typeof getContinuousMonitoringSnapshot>;
}

let spotWarmTimer: NodeJS.Timeout | null = null;
let spotScanInProgress = false;
let monitoringTimer: NodeJS.Timeout | null = null;

export function bootCoreEngineOrchestrator(): void {
  startHighSpeedCollector();
  runMonitoringHeartbeat();
  if (!monitoringTimer) monitoringTimer = setInterval(runMonitoringHeartbeat, 15_000);
  // Non-blocking background Spot Engine Buy/Sell Zone refresh every 90s
  setTimeout(() => {
    void triggerSpotEngineBackgroundRefresh();
  }, 3_500);
  if (!spotWarmTimer) {
    spotWarmTimer = setInterval(() => {
      void triggerSpotEngineBackgroundRefresh();
    }, 90_000);
  }
}

export function shutdownCoreEngineOrchestrator(): void {
  if (monitoringTimer) { clearInterval(monitoringTimer); monitoringTimer = null; }
  if (spotWarmTimer) {
    clearInterval(spotWarmTimer);
    spotWarmTimer = null;
  }
  stopHighSpeedCollector();
}

async function triggerSpotEngineBackgroundRefresh(): Promise<void> {
  if (spotScanInProgress) return;
  spotScanInProgress = true;
  try {
    await runSpotEngineScan();
  } catch {
    // non-fatal background refresh
  } finally {
    spotScanInProgress = false;
  }
}

function runMonitoringHeartbeat(): void {
  const now = Date.now();
  const streams = getRealtimeStreamStats();
  const protectionHalt = getFuturesProtectionHalt();
  const policy = getRiskPolicy();
  recordMonitoringObservation({
    component: 'BINANCE_CONNECTION', timestamp: now,
    connected: streams.futuresWsConnected,
    details: `env=${streams.env}; futuresWs=${streams.futuresWsConnected}; spotWs=${streams.spotWsConnected}`,
  });
  recordMonitoringObservation({
    component: 'MARKET_DATA', timestamp: now,
    dataAgeMs: streams.lastTickAt ? Math.max(0, now - streams.lastTickAt) : Number.MAX_SAFE_INTEGER,
    details: `trackedSymbols=${streams.trackedSymbols}; messagesPerSec=${streams.upstreamMessagesPerSec}`,
  });
  recordMonitoringObservation({
    component: 'RISK_ENGINE', timestamp: now,
    riskEngineEnabled: Boolean(policy),
    details: protectionHalt.active ? `Futures protection halt active: ${protectionHalt.reason ?? 'manual review required'}` : 'Risk policy loaded; per-position protection verification remains separately required.',
  });
}

export function ensureCoreOrchestratorWatchdog(): boolean {
  let recovered = false;
  startHighSpeedCollector();
  if (!spotWarmTimer) {
    spotWarmTimer = setInterval(() => {
      void triggerSpotEngineBackgroundRefresh();
    }, 90_000);
    recovered = true;
  }
  return recovered;
}

export async function getUnifiedArchitectureSnapshot(opts?: {
  authenticated?: boolean;
}): Promise<CoreEngineArchitectureSnapshot> {
  const t0 = performance.now();
  const report = await generateExecutiveReport({
    authenticated: Boolean(opts?.authenticated),
    includeAccountRefresh: false,
  });
  const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;

  return {
    ok: true,
    orchestratorState: 'ONLINE_SUBSECOND',
    spotAutomationSuspended: true,
    architectureLatencyMs: elapsedMs,
    updatedAt: Date.now(),
    collector: getCollectorTelemetry(),
    engines: {
      futures: getFuturesEngineTelemetry(),
      stocks: getStockEngineTelemetry(),
      spot: getSpotEngineTelemetry(),
      p2p: getP2PEngineTelemetry(),
      confirmation: getConfirmationEngineTelemetry(),
      executor: getAutomatedExecutionTelemetry(),
      shield: getPostTradeShieldTelemetry(),
      reporter: getReporterEngineTelemetry(),
    },
    report,
    monitoring: getContinuousMonitoringSnapshot(),
  };
}
