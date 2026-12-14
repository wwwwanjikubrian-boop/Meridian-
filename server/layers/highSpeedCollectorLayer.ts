// ============================================================================
// HIGH-SPEED DATA COLLECTION ENGINE
// Sub-second (<1s) market data ingest & distribution layer across:
//   1. Binance Spot & Futures WebSockets (250ms flush hub + live bookTicker)
//   2. Futures Funding & Open Interest metrics
//   3. Trusted US Stocks & ETFs quotes (multiMarketLayer with 429 guard)
//   4. Macro Economic Calendar & P2P KES/M-Pesa feeds
// ============================================================================

import {
  getRealtimeStreamStats,
  getRealtimeTickerSnapshot,
  registerRealtimeTickHook,
  type StreamMarketTicker,
} from './realtimeStreamLayer.ts';
import {
  fetchLiveFuturesMetrics,
  fetchLiveMarkets,
  type LiveFuturesMetricItem,
} from './marketDataLayer.ts';
import {
  fetchLiveEquitiesQuotes,
  type LiveEquityQuoteItem,
} from './multiMarketLayer.ts';
import { getEconomicCalendarFeed } from './economicCalendarLayer.ts';

export interface SubSecondTickerSnapshot {
  symbol: string;
  price: number;
  bidPrice: number | null;
  askPrice: number | null;
  spreadBps: number | null;
  markPrice: number | null;
  fundingRate: number | null;
  priceChangePct: number | null;
  volume24h: number | null;
  freshAgeMs: number;
  readLatencyMs: number;
  source: 'BINANCE_WS_SUBSECOND' | 'REST_FALLBACK';
}

export interface CollectorTelemetry {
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
}

export interface FastMarketBundle {
  collectedAt: number;
  collectionLatencyMs: number;
  cryptoTickers: Map<string, SubSecondTickerSnapshot>;
  futuresMetrics: Map<string, LiveFuturesMetricItem>;
  equityQuotes: Map<string, LiveEquityQuoteItem>;
  macroHighImpactCount: number;
}

export type FastTickProtectionHook = (ticker: SubSecondTickerSnapshot) => void;

const equityCache = new Map<string, LiveEquityQuoteItem>();
const futuresMetricsCache = new Map<string, LiveFuturesMetricItem>();
let lastEquitiesFetchAt = 0;
let lastFuturesMetricsFetchAt = 0;
let lastMacroFetchAt = 0;
let cachedMacroHighImpactCount = 0;

let ticksProcessedSinceBoot = 0;
let totalReadSamples = 0;
let cumulativeReadMs = 0;
let lastCollectionLatencyMs = 0;
let wsHookUnregister: (() => void) | null = null;
const protectionHooks = new Set<FastTickProtectionHook>();

function computeSpreadBps(bid?: number, ask?: number): number | null {
  if (!bid || !ask || bid <= 0 || ask < bid) return null;
  const mid = (bid + ask) / 2;
  if (mid <= 0) return null;
  return Math.round(((ask - bid) / mid) * 10_000 * 10) / 10;
}

function toSubSecondSnapshot(t: StreamMarketTicker, readLatencyMs: number): SubSecondTickerSnapshot {
  const now = Date.now();
  return {
    symbol: t.symbol,
    price: t.price,
    bidPrice: t.bidPrice ?? null,
    askPrice: t.askPrice ?? null,
    spreadBps: computeSpreadBps(t.bidPrice, t.askPrice),
    markPrice: t.markPrice ?? null,
    fundingRate: t.fundingRate ?? null,
    priceChangePct: t.priceChangePct ?? null,
    volume24h: t.volume24h ?? null,
    freshAgeMs: Math.max(0, now - t.updatedAt),
    readLatencyMs: Math.round(readLatencyMs * 100) / 100,
    source: 'BINANCE_WS_SUBSECOND',
  };
}

export function startHighSpeedCollector(): void {
  if (wsHookUnregister) return;
  wsHookUnregister = registerRealtimeTickHook((ticker) => {
    ticksProcessedSinceBoot += 1;
    if (protectionHooks.size > 0) {
      const snap = toSubSecondSnapshot(ticker, 0.05);
      for (const hook of protectionHooks) {
        try {
          hook(snap);
        } catch {
          // isolate protection listener errors
        }
      }
    }
  });
}

export function stopHighSpeedCollector(): void {
  if (wsHookUnregister) {
    wsHookUnregister();
    wsHookUnregister = null;
  }
}

export function registerFastTickProtectionHook(hook: FastTickProtectionHook): () => void {
  startHighSpeedCollector();
  protectionHooks.add(hook);
  return () => {
    protectionHooks.delete(hook);
  };
}

/**
 * Zero-network sub-second (<1ms) ticker read directly from live Binance WS memory buffer.
 */
export function collectSubSecondTicker(symbolRaw: string): SubSecondTickerSnapshot | null {
  const t0 = performance.now();
  const sym = symbolRaw.trim().toUpperCase();
  const hits = getRealtimeTickerSnapshot([sym]);
  const elapsed = Math.max(0.01, performance.now() - t0);
  totalReadSamples += 1;
  cumulativeReadMs += elapsed;
  if (hits.length === 0) return null;
  return toSubSecondSnapshot(hits[0], elapsed);
}

/**
 * Collects fresh crypto WS snapshot + missing REST tickers + cached Equities/Funding/Macro
 * within sub-second budget wherever WebSocket streams are active.
 */
export async function collectFastMarketBundle(opts: {
  cryptoSymbols?: string[];
  stockSymbols?: string[];
  includeFuturesMetrics?: boolean;
  includeMacro?: boolean;
}): Promise<FastMarketBundle> {
  startHighSpeedCollector();
  const t0 = performance.now();
  const cryptoTickers = new Map<string, SubSecondTickerSnapshot>();
  const targetCrypto = (opts.cryptoSymbols ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean);

  // 1. Sub-second read from live Binance WebSocket ring
  const wsHits = getRealtimeTickerSnapshot(targetCrypto.length > 0 ? targetCrypto : undefined);
  const wsReadMs = Math.max(0.02, performance.now() - t0);
  totalReadSamples += 1;
  cumulativeReadMs += wsReadMs;

  for (const item of wsHits) {
    cryptoTickers.set(item.symbol, toSubSecondSnapshot(item, wsReadMs));
  }

  // Fill any un-streamed universe pairs quickly via REST snapshot
  const missingCrypto = targetCrypto.filter((s) => !cryptoTickers.has(s));
  const asyncTasks: Array<Promise<void>> = [];

  if (missingCrypto.length > 0) {
    asyncTasks.push(
      fetchLiveMarkets(missingCrypto.slice(0, 30))
        .then((res) => {
          if (!res.ok) return;
          for (const tk of res.tickers) {
            if (!cryptoTickers.has(tk.symbol)) {
              cryptoTickers.set(tk.symbol, {
                symbol: tk.symbol,
                price: tk.price,
                bidPrice: null,
                askPrice: null,
                spreadBps: null,
                markPrice: tk.markPrice ?? null,
                fundingRate: tk.fundingRate ?? null,
                priceChangePct: tk.priceChangePct ?? null,
                volume24h: tk.volume24h ?? null,
                freshAgeMs: Math.max(0, Math.round(performance.now() - t0)),
                readLatencyMs: Math.round((performance.now() - t0) * 10) / 10,
                source: 'REST_FALLBACK',
              });
            }
          }
        })
        .catch(() => {})
    );
  }

  if (opts.includeFuturesMetrics !== false && targetCrypto.length > 0 && Date.now() - lastFuturesMetricsFetchAt > 12_000) {
    asyncTasks.push(
      fetchLiveFuturesMetrics(targetCrypto.slice(0, 24))
        .then((res) => {
          if (!res.ok) return;
          lastFuturesMetricsFetchAt = Date.now();
          for (const item of res.items) {
            futuresMetricsCache.set(item.symbol.toUpperCase(), item);
          }
        })
        .catch(() => {})
    );
  }

  const targetStocks = (opts.stockSymbols ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (targetStocks.length > 0 && Date.now() - lastEquitiesFetchAt > 12_000) {
    asyncTasks.push(
      fetchLiveEquitiesQuotes(targetStocks.slice(0, 20))
        .then((res) => {
          if (!res.ok) return;
          lastEquitiesFetchAt = Date.now();
          for (const q of res.quotes) {
            equityCache.set(q.symbol.toUpperCase(), q);
          }
        })
        .catch(() => {})
    );
  }

  if (opts.includeMacro && Date.now() - lastMacroFetchAt > 60_000) {
    asyncTasks.push(
      getEconomicCalendarFeed(false)
        .then((feed) => {
          lastMacroFetchAt = Date.now();
          const nowMs = Date.now();
          cachedMacroHighImpactCount = feed.macroEvents.filter(
            (e) => e.impact === 'HIGH' && e.timestamp >= nowMs - 3600_000 && e.timestamp <= nowMs + 12 * 3600_000
          ).length;
        })
        .catch(() => {})
    );
  }

  if (asyncTasks.length > 0) {
    await Promise.race([
      Promise.allSettled(asyncTasks),
      new Promise<void>((resolve) => setTimeout(resolve, 950)),
    ]);
  }

  lastCollectionLatencyMs = Math.round((performance.now() - t0) * 100) / 100;

  return {
    collectedAt: Date.now(),
    collectionLatencyMs: lastCollectionLatencyMs,
    cryptoTickers,
    futuresMetrics: new Map(futuresMetricsCache),
    equityQuotes: new Map(equityCache),
    macroHighImpactCount: cachedMacroHighImpactCount,
  };
}

export function getCachedEquityQuote(symbol: string): LiveEquityQuoteItem | undefined {
  return equityCache.get(symbol.trim().toUpperCase());
}

export function getCollectorTelemetry(): CollectorTelemetry {
  const ws = getRealtimeStreamStats();
  const now = Date.now();
  const freshTickAgeMs = ws.lastTickAt !== null ? Math.max(0, now - ws.lastTickAt) : null;
  const avgReadLatencyMs =
    totalReadSamples > 0 ? Math.round((cumulativeReadMs / totalReadSamples) * 100) / 100 : 0.05;
  const subSecondHealthy =
    (ws.spotWsConnected || ws.futuresWsConnected) &&
    ws.flushIntervalMs < 1000 &&
    (freshTickAgeMs === null || freshTickAgeMs < 15_000);

  let status: CollectorTelemetry['status'] = 'WARMING_UP';
  if (subSecondHealthy && ws.trackedSymbols > 0) {
    status = 'SUB_SECOND_LIVE';
  } else if (!ws.spotWsConnected && !ws.futuresWsConnected && ws.trackedSymbols === 0) {
    status = 'DEGRADED';
  }

  return {
    engineId: 'high_speed_collector',
    name: 'High-Speed Data Collection Engine (<1s)',
    status,
    lastTickAt: ws.lastTickAt,
    freshTickAgeMs,
    avgReadLatencyMs,
    lastCollectionLatencyMs,
    wsFlushIntervalMs: ws.flushIntervalMs,
    spotWsConnected: ws.spotWsConnected,
    futuresWsConnected: ws.futuresWsConnected,
    upstreamMessagesPerSec: ws.upstreamMessagesPerSec,
    trackedCryptoSymbols: ws.trackedSymbols,
    cachedEquitiesCount: equityCache.size,
    cachedFuturesMetricsCount: futuresMetricsCache.size,
    subSecondHealthy,
    ticksProcessedSinceBoot,
  };
}
