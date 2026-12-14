/**
 * Server Layer 4A — Authentication, Permissions & Security Audit Boundary.
 * Isolates operator passcode verification, session tokens, IP masking,
 * login rate limiting, and audit trails from market data and order routing.
 */
export {
  checkLoginRateLimit,
  claimFirstRunPasscode,
  clearLoginRateLimit,
  getAuditLog,
  getAuthMode,
  getSecuritySummary,
  getWithdrawalGuardStatus,
  maskClientIp,
  pushAudit,
  recordAuthAudit,
  recordSecurityEvent,
  restoreOperatorCookieSession,
  revokeBearerToken,
  verifyBearerToken,
  verifyOperatorPasscode,
} from '../binanceService.ts';

export {
  findForbiddenCredentialKeys,
  getSecretVaultStatus,
} from './secretVaultLayer.ts';

export type {
  AuditLogEntry,
  SecurityEventType,
  SecuritySummaryResponse,
  WithdrawalGuardStatus,
} from '../binanceService.ts';

export type { SecretVaultStatus } from './secretVaultLayer.ts';
