/**
 * Server Layer 4B — Exchange Integration & Signed Execution Boundary.
 * Wraps authenticated HMAC-SHA256 Binance account sync, trade history,
 * order execution, reduce-only close, order cancellation, kill switch,
 * and server outbound IP checks.
 */
export {
  autoDetectDemoBinanceEnv,
  cancelBinanceOrder,
  closeLiveFuturesPosition,
  diagnoseBinanceConnection,
  executeApprovedBinanceOrder,
  fetchBinanceAccountSnapshot,
  fetchReadOnlyBalanceMonitor,
  fetchRecentBinanceTrades,
  fetchServerEgressIp,
  getAutoDetectSummary,
  getEnvConfig,
  reconcilePendingLimitProtections,
  setRuntimeBinanceEnv,
  triggerKillSwitch,
  updateFuturesPositionTpSl,
} from '../binanceService.ts';

export type {
  BinanceAccountSnapshot,
  BinanceAccountTradeItem,
  BinanceApiRestrictionFlags,
  BinanceBalanceItem,
  BinanceDiagnosticCode,
  BinanceDiagnosticResponse,
  BinanceEnv,
  BinanceFuturesPositionItem,
  BinanceMarket,
  BinanceOpenOrderItem,
  BinanceProbeResult,
  BinanceReadOnlyBalanceResponse,
  OrderExecutionMode,
  OrderSide,
  OrderType,
  ReadOnlyPermissionAssessment,
  ReadOnlyPermissionAudit,
  SpotTrackedProtection,
} from '../binanceService.ts';
