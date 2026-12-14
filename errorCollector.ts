export type ErrorSource =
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

export type ErrorSeverity = 'error' | 'warning';
export type ErrorStatus = 'open' | 'recovered';

export interface CollectedError {
  id: string;
  timestamp: number;
  lastSeenAt: number;
  source: ErrorSource;
  severity: ErrorSeverity;
  status: ErrorStatus;
  recoveryAction?: string;
  module?: string;
  message: string;
  stack?: string;
  componentStack?: string;
  count: number;
  syncedToServer?: boolean;
}

export interface ErrorCollectorPrefs {
  autoCollect: boolean;
  serverSync: boolean;
  autoReloadChunk: boolean;
}

export interface ErrorCollectorStats {
  activeErrors: number;
  recoveredCount: number;
  warningCount: number;
  totalEvents: number;
  suppressedNoiseCount: number;
  syncedCount: number;
  ttlHours: number;
}

// Bumping schema key to v3 clears stale pre-stabilization errors (e.g. legacy chunk/HMR/duplicate-React records)
const LEGACY_ERROR_LOG_KEYS = ['trading_ultimate_pro_error_log_v1', 'trading_ultimate_pro_error_log_v2'];
const ERROR_LOG_KEY = 'trading_ultimate_pro_error_log_v3';
const ERROR_PREFS_KEY = 'trading_ultimate_pro_error_prefs_v1';
const CHUNK_RELOAD_GUARD_KEY = 'trading_ultimate_pro_chunk_reload_v1';

const MAX_ERRORS = 100;
const DEDUPE_WINDOW_MS = 10 * 60_000; // 10 minutes deduplication window
const ENTRY_TTL_MS = 24 * 60 * 60_000; // Auto-prune entries older than 24h
const SERVER_SYNC_MIN_GAP_MS = 1500;

type Listener = (errors: CollectedError[]) => void;
type PrefsListener = (prefs: ErrorCollectorPrefs) => void;

const DEFAULT_PREFS: ErrorCollectorPrefs = {
  autoCollect: true,
  serverSync: true,
  autoReloadChunk: true,
};

let entries: CollectedError[] = [];
let prefs: ErrorCollectorPrefs = { ...DEFAULT_PREFS };
let suppressedNoiseCount = 0;
let initialized = false;
let handlersInstalled = false;
let lastServerSyncAt = 0;
const listeners = new Set<Listener>();
const prefsListeners = new Set<PrefsListener>();

function localDateStamp(ts = Date.now()): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return 'unknown-date';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function localTimestampLabel(ts = Date.now()): string {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return String(ts);
  }
}

export function redactSensitiveText(input: string): string {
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
    .replace(/\b[A-Za-z0-9+/]{48,}={0,2}\b/g, '[REDACTED_TOKEN]');
}

function isIgnoredEnvironmentNoise(message: string, stack?: string): boolean {
  const lower = message.toLowerCase();
  const stackLower = (stack ?? '').toLowerCase();

  // Preview runtime disables HMR; suppress expected WebSocket close/disconnect noise
  if (
    lower.includes('websocket closed without opened') ||
    lower.includes('websocket is closed before the connection') ||
    lower.includes('websocket connection closed') ||
    lower.includes('failed to construct \'websocket\'') ||
    (lower.includes('websocket') &&
      (lower.includes('vite') ||
        lower.includes('hmr') ||
        lower.includes('failed to connect') ||
        lower.includes('closed') ||
        lower.includes('disconnect') ||
        stackLower.includes('@vite/client') ||
        stackLower.includes('vite/dist/client')))
  ) {
    return true;
  }

  if (stackLower.includes('@vite/client') && (lower.includes('socket') || lower.includes('hmr') || lower.includes('ping'))) {
    return true;
  }

  // Benign browser ResizeObserver loop notification
  if (
    lower.includes('resizeobserver loop completed with undelivered notifications') ||
    lower.includes('resizeobserver loop limit exceeded')
  ) {
    return true;
  }

  // Aborted in-flight fetches / SSE disconnects during unmount, tab switch, or server restart
  if (
    lower === 'aborterror' ||
    lower.includes('the user aborted a request') ||
    lower.includes('signal is aborted without reason') ||
    lower.includes('fetch is aborted') ||
    lower.includes('eventsource') ||
    lower.includes('err_incomplete_chunked_encoding')
  ) {
    return true;
  }

  // Benign Recharts initial responsive measurement / React 19 deprecation warnings
  if (
    (lower.includes('width(-1)') && lower.includes('height(-1)')) ||
    lower.includes('should be greater than 0, please check the style of container') ||
    lower.includes('support for defaultprops will be removed from function components')
  ) {
    return true;
  }

  // User-initiated Firebase sign-in popup cancel (not an application bug)
  if (
    lower.includes('auth/popup-closed-by-user') ||
    lower.includes('auth/cancelled-popup-request')
  ) {
    return true;
  }

  return false;
}

function purgeLegacyKeys(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    for (const key of LEGACY_ERROR_LOG_KEYS) {
      if (window.localStorage.getItem(key) !== null) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage access errors
  }
}

function loadPrefs(): ErrorCollectorPrefs {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return { ...DEFAULT_PREFS };
    const raw = window.localStorage.getItem(ERROR_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<ErrorCollectorPrefs>;
    return {
      autoCollect: typeof parsed.autoCollect === 'boolean' ? parsed.autoCollect : DEFAULT_PREFS.autoCollect,
      serverSync: typeof parsed.serverSync === 'boolean' ? parsed.serverSync : DEFAULT_PREFS.serverSync,
      autoReloadChunk:
        typeof parsed.autoReloadChunk === 'boolean' ? parsed.autoReloadChunk : DEFAULT_PREFS.autoReloadChunk,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(next: ErrorCollectorPrefs): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(ERROR_PREFS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

function loadStoredErrors(): CollectedError[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(ERROR_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - ENTRY_TTL_MS;
    return parsed
      .filter(
        (item): item is CollectedError =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          typeof item.message === 'string' &&
          typeof item.timestamp === 'number' &&
          Number.isFinite(item.timestamp) &&
          (typeof item.lastSeenAt === 'number' ? item.lastSeenAt : item.timestamp) >= cutoff &&
          !isIgnoredEnvironmentNoise(item.message, typeof item.stack === 'string' ? item.stack : undefined)
      )
      .map((item): CollectedError => ({
        ...item,
        lastSeenAt: typeof item.lastSeenAt === 'number' ? item.lastSeenAt : item.timestamp,
        status: item.status === 'recovered' ? 'recovered' : 'open',
        severity: item.severity === 'warning' ? 'warning' : 'error',
        count: typeof item.count === 'number' && item.count >= 1 ? Math.trunc(item.count) : 1,
      }))
      .slice(0, MAX_ERRORS);
  } catch {
    return [];
  }
}

function persistErrors(list: CollectedError[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(ERROR_LOG_KEY, JSON.stringify(list.slice(0, MAX_ERRORS)));
  } catch {
    try {
      window.localStorage.setItem(ERROR_LOG_KEY, JSON.stringify(list.slice(0, 20)));
    } catch {
      // Never throw from the error collector
    }
  }
}

function pruneExpiredEntries(): boolean {
  const cutoff = Date.now() - ENTRY_TTL_MS;
  const before = entries.length;
  if (before === 0) return false;
  entries = entries.filter((e) => e.lastSeenAt >= cutoff);
  if (entries.length !== before) {
    persistErrors(entries);
    return true;
  }
  return false;
}

function ensureLoaded(): void {
  if (initialized) return;
  initialized = true;
  purgeLegacyKeys();
  prefs = loadPrefs();
  entries = loadStoredErrors();
  persistErrors(entries);
}

function notify(): void {
  const snapshot = [...entries];
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch {
      // Never let a listener failure crash error reporting
    }
  });
}

function notifyPrefs(): void {
  const snapshot = { ...prefs };
  prefsListeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch {
      // Ignore
    }
  });
}

function shipReportToServer(record: CollectedError): void {
  if (!prefs.serverSync || typeof window === 'undefined' || typeof fetch !== 'function') return;
  const now = Date.now();
  if (now - lastServerSyncAt < SERVER_SYNC_MIN_GAP_MS) return;
  lastServerSyncAt = now;

  const payload = {
    source: record.source,
    severity: record.severity,
    status: record.status,
    module: record.module ? record.module.slice(0, 80) : undefined,
    message: redactSensitiveText(record.message).slice(0, 400),
    recoveryAction: record.recoveryAction ? redactSensitiveText(record.recoveryAction).slice(0, 160) : undefined,
  };

  try {
    void fetch('/api/errors/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    })
      .then((res) => {
        if (!res.ok) return;
        const idx = entries.findIndex((e) => e.id === record.id);
        if (idx !== -1 && !entries[idx].syncedToServer) {
          entries = entries.map((e) => (e.id === record.id ? { ...e, syncedToServer: true } : e));
          persistErrors(entries);
          notify();
        }
      })
      .catch(() => {
        // Fail silently — error collector must never emit secondary errors
      });
  } catch {
    // Ignore sync errors
  }
}

function normalizeError(err: unknown): { message: string; stack?: string } {
  if (err instanceof Error) {
    return {
      message: redactSensitiveText(err.message || err.name || 'Unexpected error').slice(0, 500),
      stack: err.stack ? redactSensitiveText(err.stack).slice(0, 2500) : undefined,
    };
  }
  if (typeof err === 'string') {
    return { message: redactSensitiveText(err).slice(0, 500) };
  }
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
    const rawStack = 'stack' in err && typeof (err as { stack: unknown }).stack === 'string'
      ? redactSensitiveText((err as { stack: string }).stack).slice(0, 2500)
      : undefined;
    return { message: redactSensitiveText((err as { message: string }).message).slice(0, 500), stack: rawStack };
  }
  try {
    return { message: redactSensitiveText(JSON.stringify(err)).slice(0, 500) };
  } catch {
    return { message: 'Unknown non-serializable error' };
  }
}

export function attemptOneTimeChunkReload(reason: string): boolean {
  try {
    ensureLoaded();
    if (!prefs.autoReloadChunk || typeof window === 'undefined' || !window.sessionStorage) return false;
    const prev = Number(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || '0');
    const now = Date.now();
    // Allow at most 1 automatic hard reload per 5 minutes to prevent reload loops
    if (Number.isFinite(prev) && now - prev < 5 * 60_000) return false;
    window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(now));
    captureError({
      source: 'chunk-load',
      severity: 'warning',
      status: 'recovered',
      recoveryAction: 'Triggered one-time module refresh after deployment update',
      message: reason,
    });
    window.setTimeout(() => window.location.reload(), 120);
    return true;
  } catch {
    return false;
  }
}

export function captureError(params: {
  error?: unknown;
  message?: string;
  source: ErrorSource;
  severity?: ErrorSeverity;
  status?: ErrorStatus;
  recoveryAction?: string;
  module?: string;
  componentStack?: string;
  skipServerSync?: boolean;
}): CollectedError | null {
  try {
    ensureLoaded();
    if (!prefs.autoCollect) return null;

    const norm =
      params.error !== undefined
        ? normalizeError(params.error)
        : { message: redactSensitiveText(params.message || 'Unknown error') };
    const message = redactSensitiveText((params.message || norm.message || 'Unknown error').trim()).slice(0, 500);

    if (!message) return null;
    if (isIgnoredEnvironmentNoise(message, norm.stack)) {
      suppressedNoiseCount += 1;
      return null;
    }

    const now = Date.now();
    pruneExpiredEntries();

    const severity: ErrorSeverity = params.severity ?? 'error';
    const isAutoRepairedStorage = params.source === 'storage' && severity === 'warning';
    const status: ErrorStatus = params.status ?? (isAutoRepairedStorage ? 'recovered' : 'open');
    const recoveryAction =
      params.recoveryAction ??
      (isAutoRepairedStorage ? 'Auto-repaired invalid saved record' : undefined);

    // Deduplicate identical errors occurring inside the 10-minute merge window
    const existingIdx = entries.findIndex(
      (e) =>
        e.source === params.source &&
        e.message === message &&
        e.module === params.module &&
        now - e.lastSeenAt <= DEDUPE_WINDOW_MS
    );

    if (existingIdx !== -1) {
      const prev = entries[existingIdx];
      const updated: CollectedError = {
        ...prev,
        count: Math.min(prev.count + 1, 9999),
        lastSeenAt: now,
        severity: prev.severity === 'error' || severity === 'error' ? 'error' : 'warning',
        status: status === 'recovered' && prev.status === 'recovered' ? 'recovered' : status,
        recoveryAction: recoveryAction ?? prev.recoveryAction,
      };
      entries = [updated, ...entries.slice(0, existingIdx), ...entries.slice(existingIdx + 1)];
      persistErrors(entries);
      notify();
      return updated;
    }

    const record: CollectedError = {
      id: `ERR-${now.toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
      timestamp: now,
      lastSeenAt: now,
      source: params.source,
      severity,
      status,
      recoveryAction: recoveryAction ? redactSensitiveText(recoveryAction).slice(0, 160) : undefined,
      module: params.module ? redactSensitiveText(params.module).slice(0, 80) : undefined,
      message,
      stack: norm.stack,
      componentStack: params.componentStack ? redactSensitiveText(params.componentStack).slice(0, 2000) : undefined,
      count: 1,
      syncedToServer: false,
    };

    entries = [record, ...entries].slice(0, MAX_ERRORS);
    persistErrors(entries);
    notify();

    if (!params.skipServerSync) {
      shipReportToServer(record);
    }

    return record;
  } catch {
    return null;
  }
}

export function markErrorRecovered(id: string, recoveryAction = 'Marked resolved'): void {
  ensureLoaded();
  let changed = false;
  entries = entries.map((item) => {
    if (item.id !== id) return item;
    if (item.status === 'recovered' && item.recoveryAction === recoveryAction) return item;
    changed = true;
    return {
      ...item,
      status: 'recovered',
      recoveryAction: redactSensitiveText(recoveryAction).slice(0, 160),
    };
  });
  if (changed) {
    persistErrors(entries);
    notify();
  }
}

export function clearRecoveredErrors(): void {
  ensureLoaded();
  const next = entries.filter((e) => e.status !== 'recovered');
  if (next.length === entries.length) return;
  entries = next;
  persistErrors(entries);
  notify();
}

export function getCollectedErrors(): CollectedError[] {
  ensureLoaded();
  pruneExpiredEntries();
  return [...entries];
}

export function getErrorCollectorPrefs(): ErrorCollectorPrefs {
  ensureLoaded();
  return { ...prefs };
}

export function setErrorCollectorPrefs(patch: Partial<ErrorCollectorPrefs>): ErrorCollectorPrefs {
  ensureLoaded();
  prefs = {
    autoCollect: typeof patch.autoCollect === 'boolean' ? patch.autoCollect : prefs.autoCollect,
    serverSync: typeof patch.serverSync === 'boolean' ? patch.serverSync : prefs.serverSync,
    autoReloadChunk:
      typeof patch.autoReloadChunk === 'boolean' ? patch.autoReloadChunk : prefs.autoReloadChunk,
  };
  savePrefs(prefs);
  notifyPrefs();
  return { ...prefs };
}

export function getErrorCollectorStats(list?: CollectedError[]): ErrorCollectorStats {
  ensureLoaded();
  const target = list ?? entries;
  return {
    activeErrors: target.filter((e) => e.severity === 'error' && e.status === 'open').length,
    recoveredCount: target.filter((e) => e.status === 'recovered').length,
    warningCount: target.filter((e) => e.severity === 'warning' && e.status === 'open').length,
    totalEvents: target.reduce((s, e) => s + e.count, 0),
    suppressedNoiseCount,
    syncedCount: target.filter((e) => e.syncedToServer).length,
    ttlHours: Math.round(ENTRY_TTL_MS / 3_600_000),
  };
}

export function clearCollectedErrors(): void {
  ensureLoaded();
  entries = [];
  try {
    window.localStorage.removeItem(ERROR_LOG_KEY);
  } catch {
    // Ignore storage error
  }
  notify();
}

export function subscribeCollectedErrors(listener: Listener): () => void {
  ensureLoaded();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function subscribeErrorCollectorPrefs(listener: PrefsListener): () => void {
  ensureLoaded();
  prefsListeners.add(listener);
  return () => {
    prefsListeners.delete(listener);
  };
}

export function buildErrorReportJson(): string {
  ensureLoaded();
  const now = Date.now();
  const stats = getErrorCollectorStats();
  const payload = {
    app: 'Trading Ultimate Pro',
    schemaVersion: 2,
    exportedAtLocal: localTimestampLabel(now),
    exportedAtUtc: new Date(now).toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
    url: typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '',
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    stats,
    entries,
  };
  return JSON.stringify(payload, null, 2);
}

export function downloadErrorReport(): boolean {
  try {
    const content = buildErrorReportJson();
    const blob = new Blob([content], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `trading-ultimate-pro-errors-${localDateStamp()}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

export function installGlobalErrorHandlers(): void {
  if (handlersInstalled || typeof window === 'undefined') return;
  handlersInstalled = true;
  ensureLoaded();

  window.addEventListener('error', (event: ErrorEvent) => {
    const msg = event.message || event.error?.message || '';
    if (!msg) return;
    const isChunk =
      msg.toLowerCase().includes('dynamically imported module') ||
      msg.toLowerCase().includes('loading chunk');
    captureError({
      error: event.error ?? msg,
      message: msg,
      source: isChunk ? 'chunk-load' : 'window-error',
      severity: 'error',
      module: event.filename ? event.filename.split('/').pop()?.split('?')[0] : undefined,
    });
  });

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    const norm = normalizeError(reason);
    if (isIgnoredEnvironmentNoise(norm.message, norm.stack)) {
      suppressedNoiseCount += 1;
      event.preventDefault();
      return;
    }
    const isChunk =
      norm.message.toLowerCase().includes('dynamically imported module') ||
      norm.message.toLowerCase().includes('loading chunk') ||
      norm.message.toLowerCase().includes('failed to fetch dynamically imported');
    captureError({
      error: reason,
      source: isChunk ? 'chunk-load' : 'promise-rejection',
      severity: 'error',
    });
    event.preventDefault();
  });

  // Periodically prune expired entries older than 24h while tab stays open
  window.setInterval(() => {
    if (pruneExpiredEntries()) {
      notify();
    }
  }, 30 * 60_000);
}
