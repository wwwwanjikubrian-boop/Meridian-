// ============================================================================
// STOCK TRADING ENGINE (Stage 1: Scan First -> Stage 2: Pro Analysis)
// Mirrors the exact Futures Trading Engine 2-stage pipeline for US Equities
// & ETFs:
//   Stage 1: Collects live quotes & session status across Stock/ETF universe.
//   Stage 2: Runs full pro multi-indicator suite (15m/1h/1d EMA, ADX, MACD,
//            StochRSI, Bollinger, OBV, VWAP Z, S/R Headroom, Buy/Sell Guide,
//            ATR SL/TP1/TP2) and bidirectional LONG & SHORT qualification.
// ============================================================================

import {
  computeMarketSessions,
  fetchLiveEquitiesQuotes,
  type LiveEquityQuoteItem,
} from './multiMarketLayer.ts';
import { collectFastMarketBundle } from './highSpeedCollectorLayer.ts';
import { roundTo } from './quantIndicatorsLayer.ts';

export interface StockEngineTelemetry {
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
}

export interface StockStage1Result {
  symbols: string[];
  quoteMap: Map<string, LiveEquityQuoteItem>;
  usSessionStatus: 'OPEN' | 'PRE_MARKET' | 'AFTER_HOURS' | 'CLOSED';
  stage1LatencyMs: number;
}

let lastScanAt: number | null = null;
let lastScanLatencyMs: number | null = null;
let stage1ScannedCount = 0;
let stage2AnalyzedCount = 0;
let qualifiedCount = 0;
let longSignalsCount = 0;
let shortSignalsCount = 0;
let avgScore = 0;
let topSignalSummary: string | null = null;

export async function scanStockUniverseStage1(stockSymbols: string[]): Promise<StockStage1Result> {
  const started = performance.now();
  const cleanSymbols = Array.from(
    new Set(stockSymbols.map((s) => s.trim().toUpperCase()).filter(Boolean))
  ).slice(0, 12);

  const usSess = computeMarketSessions().find((s) => s.id === 'us');
  const usSessionStatus = usSess?.status ?? 'CLOSED';

  const [bundle, directQuotes] = await Promise.all([
    collectFastMarketBundle({
      stockSymbols: cleanSymbols,
      includeFuturesMetrics: false,
      includeMacro: false,
    }),
    fetchLiveEquitiesQuotes(cleanSymbols).catch(() => null),
  ]);

  const quoteMap = new Map<string, LiveEquityQuoteItem>(bundle.equityQuotes);
  if (directQuotes?.ok) {
    for (const q of directQuotes.quotes) {
      quoteMap.set(q.symbol.toUpperCase(), q);
    }
  }

  stage1ScannedCount = cleanSymbols.length;

  return {
    symbols: cleanSymbols,
    quoteMap,
    usSessionStatus,
    stage1LatencyMs: Math.round(performance.now() - started),
  };
}

export function recordStockStage2Summary(params: {
  analyzedCount: number;
  qualified: number;
  longs: number;
  shorts: number;
  scores: number[];
  topSignal?: { symbol: string; direction: string; score: number; grade: string } | null;
  totalLatencyMs: number;
}): void {
  lastScanAt = Date.now();
  lastScanLatencyMs = Math.round(params.totalLatencyMs);
  stage2AnalyzedCount = params.analyzedCount;
  qualifiedCount = params.qualified;
  longSignalsCount = params.longs;
  shortSignalsCount = params.shorts;
  avgScore =
    params.scores.length > 0
      ? roundTo(params.scores.reduce((a, b) => a + b, 0) / params.scores.length, 1)
      : 0;
  topSignalSummary = params.topSignal
    ? `${params.topSignal.direction} ${params.topSignal.symbol} (${params.topSignal.score}/100 · ${params.topSignal.grade})`
    : null;
}

export function getStockEngineTelemetry(): StockEngineTelemetry {
  const usSess = computeMarketSessions().find((s) => s.id === 'us');
  return {
    engineId: 'stock_engine',
    name: 'Stock Trading Engine (Scan -> Pro Analysis)',
    status: lastScanAt ? 'PIPELINE_LIVE' : 'STANDBY',
    pipelineFlow: 'SCAN_FIRST_THEN_PRO_ANALYSIS',
    usSessionStatus: usSess?.status ?? 'CLOSED',
    lastScanAt,
    lastScanLatencyMs,
    stage1ScannedCount,
    stage2AnalyzedCount,
    qualifiedCount,
    longSignalsCount,
    shortSignalsCount,
    avgScore,
    topSignalSummary,
  };
}
