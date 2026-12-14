import crypto from 'node:crypto';
import { maskClientIp } from './authSecurityLayer.ts';

/**
 * Server Layer 4E — Automatic Error Collection & Redaction Sink.
 * Bounded in-memory ring buffer that accepts strictly validated, secret-redacted
 * client runtime error reports with per-IP rate limiting, deduplication, and 24h TTL.
 * Reading or clearing collected reports requires authenticated operator access.
 */

export type CollectedServerErrorSource =
  | 'react-boundary'
  | 'window-error'
  | 'promise-rejection'
  | 'storage'
  | 'market-engine'
  | 'chart'
  | 'chunk-load'
  | 'action'
  | 'console-error'
  | 'firebase'
  | 'api'
  | 'server';

export interface ServerErrorReport {
  id: string;
  firstSeenAt: number;
  lastSeenAt: number;
  source: CollectedServerErrorSource;
  severity: 'error' | 'warning';
  status: 'open' | 'recovered';
  module?: string;
  message: string;
  recoveryAction?: string;
  count: number;
  clientIpMasked: string;
}

const ALLOWED_SOURCES = new Set<CollectedServerErrorSource>([
  'react-boundary',
  'window-error',
  'promise-rejection',
  'storage',
  'market-engine',
  'chart',
  'chunk-load',
  'action',
  'console-error',
  'firebase',
  'api',
  'server',
]);

const MAX_REPORTS = 100;
const TTL_MS = 24 * 60 * 60_000;
const DEDUPE_WINDOW_MS = 10 * 60_000;
const REPORT_RATE_LIMIT_MAX = 20;
const REPORT_RATE_WINDOW_MS = 60_000;

let reports: ServerErrorReport[] = [];
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function redactServerErrorText(input: string, maxLen: number): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED_JWT]')
    .replace(/-----BEGIN\s+[A-Z0-9 ]*KEY-----[\s\S]*?-----END\s+[A-Z0-9 ]*KEY-----/gi, '[REDACTED_PEM_KEY]')
    .replace(
      /\b(api[_-]?key|api[_-]?secret|secret|signature|passcode|password|binance[_-]?pass(?:word)?|exchange[_-]?pass(?:word)?|account[_-]?pass(?:word)?|m[_-]?pesa[_-]?pin|safaricom[_-]?pin|sim[_-]?pin|atm[_-]?pin|card[_-]?pin|wallet[_-]?pin|user[_-]?pin|pin[_-]?code|seed[_-]?phrase|recovery[_-]?phrase|mnemonic|private[_-]?key|cvv|cvc|token|authorization)\s*[:=]\s*(['"]?)[^\s&'",;}{]+\2/gi,
      '$1=[REDACTED]'
    )
    .replace(/\b(m[_-]?pesa\s+pin|pin)\s*[:=]?\s*\d{4,8}\b/gi, '$1=[REDACTED]')
    .replace(/\b[A-Fa-f0-9]{40,}\b/g, '[REDACTED_HEX]')
    .replace(/\b[A-Za-z0-9+/]{48,}={0,2}\b/g, '[REDACTED_TOKEN]')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function pruneExpired(now: number): void {
  const cutoff = now - TTL_MS;
  if (reports.some((r) => r.lastSeenAt < cutoff)) {
    reports = reports.filter((r) => r.lastSeenAt >= cutoff);
  }
  if (rateBuckets.size > 500) {
    for (const [key, bucket] of rateBuckets.entries()) {
      if (now >= bucket.resetAt) rateBuckets.delete(key);
    }
  }
}

export function checkErrorReportRateLimit(ip: string): boolean {
  const now = Date.now();
  const key = ip || 'unknown';
  const bucket = rateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + REPORT_RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= REPORT_RATE_LIMIT_MAX) {
    return false;
  }
  bucket.count += 1;
  return true;
}

export function ingestClientErrorReport(
  body: unknown,
  rawIp: string
): { ok: true; report: ServerErrorReport; deduplicated: boolean } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid error report payload.' };
  }

  const obj = body as Record<string, unknown>;
  const rawSource = typeof obj.source === 'string' ? obj.source.trim() : '';
  if (!ALLOWED_SOURCES.has(rawSource as CollectedServerErrorSource)) {
    return { ok: false, error: 'Unsupported error source.' };
  }
  const source = rawSource as CollectedServerErrorSource;

  const rawMessage = typeof obj.message === 'string' ? obj.message : '';
  if (!rawMessage.trim() || rawMessage.length > 1000) {
    return { ok: false, error: 'Error message must be a non-empty string under 1000 characters.' };
  }

  const severity: 'error' | 'warning' = obj.severity === 'warning' ? 'warning' : 'error';
  const status: 'open' | 'recovered' = obj.status === 'recovered' ? 'recovered' : 'open';

  const moduleName =
    typeof obj.module === 'string' && obj.module.trim().length > 0
      ? redactServerErrorText(obj.module, 80)
      : undefined;

  const recoveryAction =
    typeof obj.recoveryAction === 'string' && obj.recoveryAction.trim().length > 0
      ? redactServerErrorText(obj.recoveryAction, 160)
      : undefined;

  const message = redactServerErrorText(rawMessage, 400);
  if (!message) {
    return { ok: false, error: 'Error message cannot be empty.' };
  }

  const now = Date.now();
  pruneExpired(now);

  const clientIpMasked = maskClientIp(rawIp);
  const existingIdx = reports.findIndex(
    (r) =>
      r.source === source &&
      r.message === message &&
      r.module === moduleName &&
      now - r.lastSeenAt <= DEDUPE_WINDOW_MS
  );

  if (existingIdx !== -1) {
    const prev = reports[existingIdx];
    const updated: ServerErrorReport = {
      ...prev,
      lastSeenAt: now,
      count: Math.min(prev.count + 1, 9999),
      status: status === 'recovered' ? 'recovered' : prev.status,
      recoveryAction: recoveryAction ?? prev.recoveryAction,
    };
    reports = [updated, ...reports.slice(0, existingIdx), ...reports.slice(existingIdx + 1)];
    return { ok: true, report: updated, deduplicated: true };
  }

  const created: ServerErrorReport = {
    id: `SRV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    firstSeenAt: now,
    lastSeenAt: now,
    source,
    severity,
    status,
    module: moduleName,
    message,
    recoveryAction,
    count: 1,
    clientIpMasked,
  };

  reports = [created, ...reports].slice(0, MAX_REPORTS);
  return { ok: true, report: created, deduplicated: false };
}

export function getServerErrorReports(): {
  reports: ServerErrorReport[];
  totalEvents: number;
  maxEntries: number;
  ttlHours: number;
} {
  pruneExpired(Date.now());
  return {
    reports: [...reports],
    totalEvents: reports.reduce((sum, r) => sum + r.count, 0),
    maxEntries: MAX_REPORTS,
    ttlHours: Math.round(TTL_MS / 3_600_000),
  };
}

export function recordServerInternalError(params: {
  source?: CollectedServerErrorSource;
  severity?: 'error' | 'warning';
  module?: string;
  message: string;
  recoveryAction?: string;
}): void {
  try {
    const safeMsg = redactServerErrorText(params.message || 'Server error', 400);
    if (!safeMsg) return;
    const source: CollectedServerErrorSource = params.source ?? 'server';
    const severity: 'error' | 'warning' = params.severity ?? 'error';
    const moduleName = params.module ? redactServerErrorText(params.module, 80) : 'express';
    const recoveryAction = params.recoveryAction
      ? redactServerErrorText(params.recoveryAction, 160)
      : undefined;
    const now = Date.now();
    pruneExpired(now);

    const existingIdx = reports.findIndex(
      (r) =>
        r.source === source &&
        r.message === safeMsg &&
        r.module === moduleName &&
        now - r.lastSeenAt <= DEDUPE_WINDOW_MS
    );

    if (existingIdx !== -1) {
      const prev = reports[existingIdx];
      const updated: ServerErrorReport = {
        ...prev,
        lastSeenAt: now,
        count: Math.min(prev.count + 1, 9999),
        recoveryAction: recoveryAction ?? prev.recoveryAction,
      };
      reports = [updated, ...reports.slice(0, existingIdx), ...reports.slice(existingIdx + 1)];
      return;
    }

    const created: ServerErrorReport = {
      id: `SRV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      firstSeenAt: now,
      lastSeenAt: now,
      source,
      severity,
      status: 'open',
      module: moduleName,
      message: safeMsg,
      recoveryAction,
      count: 1,
      clientIpMasked: 'server',
    };
    reports = [created, ...reports].slice(0, MAX_REPORTS);
  } catch {
    // Never throw from the server error collector
  }
}

export function getServerErrorSummary(): {
  uniqueReports: number;
  openErrors: number;
  totalEvents: number;
  ttlHours: number;
} {
  pruneExpired(Date.now());
  return {
    uniqueReports: reports.length,
    openErrors: reports.filter((r) => r.severity === 'error' && r.status === 'open').length,
    totalEvents: reports.reduce((sum, r) => sum + r.count, 0),
    ttlHours: Math.round(TTL_MS / 3_600_000),
  };
}

export function clearServerErrorReports(): number {
  const count = reports.length;
  reports = [];
  return count;
}
