/**
 * Server Layer 2 — Core Engine Risk Policy & Dual-Gate Validation Boundary.
 * Enforces payload normalization, notional/leverage caps, hourly quotas,
 * cooldowns, and single-use payload-hashed approval tickets.
 */
export {
  getRiskPolicy,
  getRuntimeQuotaStats,
  normalizeOrderPayload,
  runDualGateValidation,
  updateRiskPolicy,
} from '../binanceService.ts';

export type {
  DualGateValidationResult,
  ExecutionOrderRequest,
  GateCheckItem,
  ServerRiskPolicy,
} from '../binanceService.ts';
