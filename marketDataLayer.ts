/**
 * Server Layer 3 — Market-Data Collection Boundary.
 * Handles allowlisted public ticker polling, Futures funding rates, OHLCV klines,
 * L2 order book depth, symbol exchangeInfo filters, and clock offset calibration.
 */
export {
  DEFAULT_ALLOWED_SYMBOLS,
  approveUniverseScannedSymbols,
  fetchBinanceMonitorProbe,
  fetchLiveFundingHistory,
  fetchLiveFuturesMetrics,
  fetchLiveKlines,
  fetchLiveMarkets,
  fetchLiveOrderBook,
  fetchLiveRecentTrades,
  fetchLiveTerminalSnapshot,
  fetchSymbolFilters,
  fetchUniverseScanCandidates,
  getTimeOffsetInfo,
  isValidTradeableUsdtSymbol,
  syncBinanceClock,
} from '../binanceService.ts';

export type {
  BinanceEndpointProbe,
  BinanceMonitorProbeResult,
  LiveFundingHistoryItem,
  LiveFuturesMetricItem,
  LiveKlineItem,
  LiveMarketTicker,
  LiveOrderBookSnapshot,
  LiveRecentTrade,
  LiveTerminalSnapshot,
  UniverseScanCandidate,
  UniverseScanStats,
} from '../binanceService.ts';

