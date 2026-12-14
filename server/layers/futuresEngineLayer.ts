// ============================================================================
// FUTURES TRADING ENGINE (Stage 1: Sub-Second Scan -> Stage 2: Pro Analysis)
// Dedicated to Binance USDT-M Perpetual Futures:
//   Stage 1: Screens entire Binance Futures universe via High-Speed Collector
//            + liquidity/volume ranker to shortlist top active pairs.
//   Stage 2: Runs full pro multi-indicator suite (15m/1h/4h EMA, ADX, MACD,
//            StochRSI, Bollinger, OBV, VWAP Z, L2 Order Book, S/R Headroom,
//            ATR/Liquidation brackets & Loss-Minimization Shield).
// ============================================================================

import {
  fetchLiveFuturesMetrics,
  fetchUniverseScanCandidates,
  type LiveFuturesMetricItem,
  type UniverseScanCandidate,
  type UniverseScanStats,
} from './marketDataLayer.ts';
import { collectFastMarketBundle } from './highSpeedCollectorLayer.ts';
import { roundTo } from './quantIndicatorsLayer.ts';

export interface FuturesEngineTelemetry {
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
}

export interface FuturesStage1Result {
  candidates: Array<{ symbol: string; market: 'FUTURES'; meta?: UniverseScanCandidate }>;
  universeStats: UniverseScanStats | null;
  fundingMap: Map<string, LiveFuturesMetricItem>;
  stage1LatencyMs: number;
}

let lastScanAt: number | null = null;
let lastScanLatencyMs: number | null = null;
let stage1RawPairsCount = 0;
let stage1ShortlistedCount = 0;
let stage2AnalyzedCount = 0;
let qualifiedCount = 0;
let avgScore = 0;
let topSignalSummary: string | null = null;

/**
 * Stage 1: Sub-second High-Speed Collector snapshot + Binance Futures universe screening.
 */
export async function scanFuturesUniverseStage1(opts: {
  watchlist: string[];
  scanFullMarketUniverse: boolean;
  maxShortlist?: number;
}): Promise<FuturesStage1Result> {
  const started = performance.now();
  const shortlistLimit = opts.maxShortlist ?? 14;
  let universeStats: UniverseScanStats | null = null;
  const candidates: Array<{ symbol: string; market: 'FUTURES'; meta?: UniverseScanCandidate }> = [];

  if (opts.scanFullMarketUniverse) {
    const uni = await fetchUniverseScanCandidates({
      scope: 'FUTURES',
      watchlist: opts.watchlist,
      maxShortlist: shortlistLimit,
    });
    if (uni.ok && uni.candidates.length > 0) {
      universeStats = uni.stats;
      for (const cand of uni.candidates) {
        if (cand.markets.includes('FUTURES')) {
          candidates.push({ symbol: cand.symbol, market: 'FUTURES', meta: cand });
        }
      }
    }
  }

  if (candidates.length === 0) {
    for (const sym of opts.watchlist) {
      candidates.push({ symbol: sym.trim().toUpperCase(), market: 'FUTURES' });
    }
  }

  const syms = Array.from(new Set(candidates.map((c) => c.symbol)));
  const [bundle, fRes] = await Promise.all([
    collectFastMarketBundle({
      cryptoSymbols: syms,
      includeFuturesMetrics: true,
      includeMacro: false,
    }),
    fetchLiveFuturesMetrics(syms).catch(() => null),
  ]);

  const fundingMap = new Map<string, LiveFuturesMetricItem>(bundle.futuresMetrics);
  if (fRes?.ok) {
    for (const item of fRes.items) {
      fundingMap.set(item.symbol.toUpperCase(), item);
    }
  }

  stage1RawPairsCount = universeStats ? universeStats.futuresTotalPairs : syms.length;
  stage1ShortlistedCount = candidates.length;

  return {
    candidates,
    universeStats,
    fundingMap,
    stage1LatencyMs: Math.round(performance.now() - started),
  };
}

export function recordFuturesStage2Summary(params: {
  analyzedCount: number;
  qualified: number;
  scores: number[];
  topSignal?: { symbol: string; direction: string; score: number; grade: string } | null;
  totalLatencyMs: number;
}): void {
  lastScanAt = Date.now();
  lastScanLatencyMs = Math.round(params.totalLatencyMs);
  stage2AnalyzedCount = params.analyzedCount;
  qualifiedCount = params.qualified;
  avgScore =
    params.scores.length > 0
      ? roundTo(params.scores.reduce((a, b) => a + b, 0) / params.scores.length, 1)
      : 0;
  topSignalSummary = params.topSignal
    ? `${params.topSignal.direction} ${params.topSignal.symbol} (${params.topSignal.score}/100 · ${params.topSignal.grade})`
    : null;
}

export function getFuturesEngineTelemetry(): FuturesEngineTelemetry {
  return {
    engineId: 'futures_engine',
    name: 'Futures Trading Engine (Scan -> Pro Analysis)',
    status: lastScanAt ? 'PIPELINE_LIVE' : 'STANDBY',
    pipelineFlow: 'SCAN_FIRST_THEN_PRO_ANALYSIS',
    lastScanAt,
    lastScanLatencyMs,
    stage1RawPairsCount,
    stage1ShortlistedCount,
    stage2AnalyzedCount,
    qualifiedCount,
    avgScore,
    topSignalSummary,
  };
}
