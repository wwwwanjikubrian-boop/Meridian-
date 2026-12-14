import {
  type AuditLogEntry,
  type BinanceAccountSnapshot,
  type BinanceAccountTradeItem,
  type BinanceMarket,
  type BinanceStatusResponse,
  type DualGateValidationResult,
  type ExecuteOrderResponse,
  type ExecutionOrderRequest,
  type QuotaStats,
  type SecurityEventType,
  type SecuritySummaryResponse,
  type ServerRiskPolicy,
  binanceApi,
  getOperatorToken,
  setOperatorToken,
} from '../services/binanceClient';

/**
 * Exchange & Security Integration Layer.
 * Defines the ExecutionGateway contract isolating server-side signed exchange
 * calls from UI components and calculation engines.
 */

export interface ExchangeExecutionGateway {
  readonly id: string;
  readonly providerName: string;
  getToken: () => string | null;
  setToken: (token: string | null) => void;
  getStatus: () => ReturnType<typeof binanceApi.getStatus>;
  getAccount: () => ReturnType<typeof binanceApi.getAccount>;
  getTrades: (symbols?: string[]) => ReturnType<typeof binanceApi.getTrades>;
  getEgressIp: () => ReturnType<typeof binanceApi.getEgressIp>;
  getRiskPolicy: () => ReturnType<typeof binanceApi.getRiskPolicy>;
  updateRiskPolicy: (patch: Partial<ServerRiskPolicy>) => ReturnType<typeof binanceApi.updateRiskPolicy>;
  validateOrder: (order: ExecutionOrderRequest, automated?: boolean) => ReturnType<typeof binanceApi.validateOrder>;
  executeOrder: (params: {
    order: ExecutionOrderRequest;
    approvalId?: string;
    automated?: boolean;
  }) => ReturnType<typeof binanceApi.executeOrder>;
  closePosition: (symbol: string) => ReturnType<typeof binanceApi.closePosition>;
  cancelOrder: (market: BinanceMarket, symbol: string, orderId: string) => ReturnType<typeof binanceApi.cancelOrder>;
  setKillSwitch: (active: boolean, cancelAllOpen?: boolean) => ReturnType<typeof binanceApi.setKillSwitch>;
  getAudit: () => ReturnType<typeof binanceApi.getAudit>;
  getSecuritySummary: () => ReturnType<typeof binanceApi.getSecuritySummary>;
  logSecurityEvent: (type: SecurityEventType) => ReturnType<typeof binanceApi.logSecurityEvent>;
}

export const binanceExchangeGateway: ExchangeExecutionGateway = {
  id: 'binance-hmac-v1',
  providerName: 'Binance Spot & USDT-M Futures (Server HMAC-SHA256)',
  getToken: getOperatorToken,
  setToken: setOperatorToken,
  getStatus: binanceApi.getStatus,
  getAccount: binanceApi.getAccount,
  getTrades: binanceApi.getTrades,
  getEgressIp: binanceApi.getEgressIp,
  getRiskPolicy: binanceApi.getRiskPolicy,
  updateRiskPolicy: binanceApi.updateRiskPolicy,
  validateOrder: binanceApi.validateOrder,
  executeOrder: binanceApi.executeOrder,
  closePosition: binanceApi.closePosition,
  cancelOrder: binanceApi.cancelOrder,
  setKillSwitch: binanceApi.setKillSwitch,
  getAudit: binanceApi.getAudit,
  getSecuritySummary: binanceApi.getSecuritySummary,
  logSecurityEvent: binanceApi.logSecurityEvent,
};

export type {
  AuditLogEntry,
  BinanceAccountSnapshot,
  BinanceAccountTradeItem,
  BinanceStatusResponse,
  DualGateValidationResult,
  ExecuteOrderResponse,
  ExecutionOrderRequest,
  QuotaStats,
  SecuritySummaryResponse,
  ServerRiskPolicy,
};
