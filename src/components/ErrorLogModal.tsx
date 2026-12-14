import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Lock,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  CollectedError,
  ErrorCollectorPrefs,
  buildErrorReportJson,
  clearCollectedErrors,
  clearRecoveredErrors,
  downloadErrorReport,
  getErrorCollectorPrefs,
  getErrorCollectorStats,
  markErrorRecovered,
  setErrorCollectorPrefs,
  subscribeErrorCollectorPrefs,
} from '../utils/errorCollector';
import { binanceApi, getOperatorToken } from '../services/binanceClient';
import { downloadCsv, formatDateTime, formatLocalDateKey, safeIsoDate } from '../utils/format';

interface ErrorLogModalProps {
  errors: CollectedError[];
  onClose: () => void;
  onResetDemoAccount: () => void;
}

type ViewScope = 'local' | 'server';
type FilterMode = 'ALL' | 'active' | 'recovered' | 'warning';

interface ServerReportRow {
  id: string;
  firstSeenAt: number;
  lastSeenAt: number;
  source: string;
  severity: 'error' | 'warning';
  status: 'open' | 'recovered';
  module?: string;
  message: string;
  recoveryAction?: string;
  count: number;
  clientIpMasked: string;
}

const SOURCE_LABELS: Record<string, string> = {
  'react-boundary': 'UI Boundary',
  'window-error': 'Runtime',
  'promise-rejection': 'Async Task',
  storage: 'Storage Repair',
  'market-engine': 'Price Feed',
  chart: 'Chart',
  'chunk-load': 'Module Load',
  action: 'Order Action',
  'console-error': 'Console',
  firebase: 'Firebase / DB',
  api: 'Backend API',
  server: 'Server Runtime',
};

export const ErrorLogModal: React.FC<ErrorLogModalProps> = ({ errors, onClose, onResetDemoAccount }) => {
  const [scope, setScope] = useState<ViewScope>('local');
  const [filter, setFilter] = useState<FilterMode>('ALL');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [prefs, setPrefs] = useState<ErrorCollectorPrefs>(() => getErrorCollectorPrefs());

  const [serverReports, setServerReports] = useState<ServerReportRow[]>([]);
  const [serverLoading, setServerLoading] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverTotalEvents, setServerTotalEvents] = useState(0);

  const isAuthenticated = Boolean(getOperatorToken());

  useEffect(() => {
    return subscribeErrorCollectorPrefs(setPrefs);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const loadServerReports = useCallback(async () => {
    if (!getOperatorToken()) {
      setServerReports([]);
      setServerError(null);
      return;
    }
    setServerLoading(true);
    setServerError(null);
    const res = await binanceApi.getServerErrors();
    setServerLoading(false);
    if (!res.ok) {
      setServerError(res.error);
      return;
    }
    setServerReports(Array.isArray(res.data.reports) ? res.data.reports : []);
    setServerTotalEvents(res.data.totalEvents ?? 0);
  }, []);

  useEffect(() => {
    if (scope === 'server' && isAuthenticated) {
      void loadServerReports();
    }
  }, [scope, isAuthenticated, loadServerReports]);

  const stats = useMemo(() => getErrorCollectorStats(errors), [errors]);

  const filtered = useMemo(() => {
    if (filter === 'ALL') return errors;
    if (filter === 'active') return errors.filter((e) => e.severity === 'error' && e.status === 'open');
    if (filter === 'recovered') return errors.filter((e) => e.status === 'recovered');
    return errors.filter((e) => e.severity === 'warning' && e.status === 'open');
  }, [errors, filter]);

  const handleCopy = async () => {
    try {
      const text = buildErrorReportJson();
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.className = 'fixed opacity-0 pointer-events-none';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      `trading-ultimate-pro-errors-${formatLocalDateKey()}.csv`,
      ['ID', 'First Seen', 'Last Seen', 'Status', 'Severity', 'Source', 'Module', 'Count', 'Recovery Action', 'Message'],
      filtered.map((e) => [
        e.id,
        safeIsoDate(e.timestamp),
        safeIsoDate(e.lastSeenAt),
        e.status,
        e.severity,
        SOURCE_LABELS[e.source] ?? e.source,
        e.module ?? '',
        e.count,
        e.recoveryAction ?? '',
        e.message,
      ])
    );
  };

  const handleClearServer = async () => {
    setServerLoading(true);
    const res = await binanceApi.clearServerErrors();
    setServerLoading(false);
    if (res.ok) {
      setServerReports([]);
      setServerTotalEvents(0);
    } else {
      setServerError(res.error);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-xs">
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="error-log-title"
        className="relative z-10 w-full max-w-3xl max-h-[88vh] rounded-xl border border-white/[0.12] bg-[#0B0E13] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 id="error-log-title" className="font-display text-base font-bold text-[#F8FAFC]">
              Automatic Error Collection &amp; Recovery
            </h2>
            <p className="mt-0.5 text-xs font-mono tabular-nums text-[#848E9C]">
              {prefs.autoCollect ? 'Collector active' : 'Collector paused'} · 10m deduplication · {stats.ttlHours}h auto-prune · secrets redacted
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close error log"
            className="p-1.5 rounded-md text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-white/[0.06] bg-[#080A0F] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06]">
          <div className="px-4 py-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#6E7785] font-medium">Active Errors</div>
            <div
              className={`mt-0.5 text-sm font-mono font-semibold tabular-nums ${
                stats.activeErrors > 0 ? 'text-[#F6465D]' : 'text-[#0ECB81]'
              }`}
            >
              {stats.activeErrors}
            </div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#6E7785] font-medium">Auto-Recovered</div>
            <div className="mt-0.5 text-sm font-mono font-semibold tabular-nums text-[#38BDF8]">
              {stats.recoveredCount}
            </div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#6E7785] font-medium">Warnings</div>
            <div
              className={`mt-0.5 text-sm font-mono font-semibold tabular-nums ${
                stats.warningCount > 0 ? 'text-[#F0B90B]' : 'text-[#9DA7B5]'
              }`}
            >
              {stats.warningCount}
            </div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#6E7785] font-medium">Noise Filtered</div>
            <div className="mt-0.5 text-sm font-mono font-semibold tabular-nums text-[#9DA7B5]">
              {stats.suppressedNoiseCount}
            </div>
          </div>
        </div>

        {/* Collector Settings & Scope Bar */}
        <div className="px-5 py-2.5 border-b border-white/[0.06] bg-[#090C11] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-1 border border-white/[0.08] rounded-md p-0.5 bg-[#06070A]">
            <button
              type="button"
              onClick={() => setScope('local')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                scope === 'local' ? 'bg-white/[0.11] text-[#F8FAFC]' : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              Browser Log ({errors.length})
            </button>
            <button
              type="button"
              onClick={() => setScope('server')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                scope === 'server' ? 'bg-white/[0.11] text-[#F8FAFC]' : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              <Server className="w-3 h-3" />
              Server Sink
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
            <button
              type="button"
              onClick={() => setErrorCollectorPrefs({ autoCollect: !prefs.autoCollect })}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border transition-colors cursor-pointer ${
                prefs.autoCollect
                  ? 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#0ECB81]'
                  : 'border-white/[0.1] bg-transparent text-[#848E9C]'
              }`}
            >
              Auto-Collect: {prefs.autoCollect ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() => setErrorCollectorPrefs({ serverSync: !prefs.serverSync })}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border transition-colors cursor-pointer ${
                prefs.serverSync
                  ? 'border-[#38BDF8]/35 bg-[#38BDF8]/10 text-[#38BDF8]'
                  : 'border-white/[0.1] bg-transparent text-[#848E9C]'
              }`}
            >
              Server Sync: {prefs.serverSync ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        {/* Local Toolbar */}
        {scope === 'local' ? (
          <div className="px-5 py-3 border-b border-white/[0.06] bg-[#080A0F] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ['ALL', `All (${errors.length})`],
                  ['active', `Active (${stats.activeErrors})`],
                  ['recovered', `Recovered (${stats.recoveredCount})`],
                  ['warning', `Warnings (${stats.warningCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    filter === key
                      ? 'bg-white/[0.11] text-[#F8FAFC]'
                      : 'text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.04]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                disabled={errors.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.09] hover:bg-white/[0.05] disabled:opacity-40 text-xs text-[#CBD5E1] cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#0ECB81]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy JSON'}
              </button>
              <button
                type="button"
                onClick={() => downloadErrorReport()}
                disabled={errors.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.09] hover:bg-white/[0.05] disabled:opacity-40 text-xs text-[#CBD5E1] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                JSON
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={filtered.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.09] hover:bg-white/[0.05] disabled:opacity-40 text-xs text-[#CBD5E1] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </button>
              {stats.recoveredCount > 0 && (
                <button
                  type="button"
                  onClick={() => clearRecoveredErrors()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.08] hover:border-[#38BDF8]/40 text-xs text-[#848E9C] hover:text-[#38BDF8] cursor-pointer"
                >
                  Clear Resolved
                </button>
              )}
              {errors.length > 0 && (
                <button
                  type="button"
                  onClick={() => clearCollectedErrors()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.08] hover:border-[#F6465D]/40 text-xs text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear All
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="px-5 py-3 border-b border-white/[0.06] bg-[#080A0F] flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-mono tabular-nums text-[#848E9C]">
              {isAuthenticated
                ? `${serverReports.length} unique · ${serverTotalEvents} total events · bounded ring buffer (max 100)`
                : 'Operator sign-in required to view server-collected reports'}
            </span>
            {isAuthenticated && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadServerReports()}
                  disabled={serverLoading}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.09] hover:bg-white/[0.05] disabled:opacity-40 text-xs text-[#CBD5E1] cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${serverLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
                {serverReports.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleClearServer()}
                    disabled={serverLoading}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.08] hover:border-[#F6465D]/40 text-xs text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear Server
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Entries list */}
        <div className="flex-1 overflow-y-auto px-5 py-3">
          {scope === 'local' ? (
            filtered.length === 0 ? (
              <div className="py-14 text-center space-y-2">
                <ShieldCheck className="w-7 h-7 text-[#0ECB81] mx-auto" strokeWidth={1.7} />
                <div className="text-sm font-medium text-[#F8FAFC]">
                  {errors.length === 0 ? 'All systems clean — no active errors' : 'No entries match this filter'}
                </div>
                <p className="text-xs text-[#848E9C] max-w-md mx-auto leading-relaxed">
                  Automatic collection is watching runtime scripts, async tasks, module chunks, and storage repairs. Preview WebSocket disconnects and stale legacy logs are filtered automatically.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {filtered.map((item) => {
                  const isOpen = expandedId === item.id;
                  const hasTrace = Boolean(item.stack || item.componentStack);
                  const isRecovered = item.status === 'recovered';
                  return (
                    <div key={item.id} className="py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
                            {isRecovered ? (
                              <span className="text-[#0ECB81] font-semibold">RECOVERED</span>
                            ) : (
                              <span
                                className={
                                  item.severity === 'error'
                                    ? 'text-[#F6465D] font-semibold'
                                    : 'text-[#F0B90B] font-semibold'
                                }
                              >
                                {item.severity.toUpperCase()}
                              </span>
                            )}
                            <span className="text-white/20" aria-hidden="true">·</span>
                            <span className="text-[#9DA7B5]">{SOURCE_LABELS[item.source] ?? item.source}</span>
                            {item.module && (
                              <>
                                <span className="text-white/20" aria-hidden="true">·</span>
                                <span className="text-[#7DD3FC]">{item.module}</span>
                              </>
                            )}
                            <span className="text-white/20" aria-hidden="true">·</span>
                            <span className="text-[#6E7785]">{formatDateTime(item.lastSeenAt)}</span>
                            {item.count > 1 && (
                              <>
                                <span className="text-white/20" aria-hidden="true">·</span>
                                <span className="text-[#F0B90B]">×{item.count}</span>
                              </>
                            )}
                            {item.syncedToServer && (
                              <>
                                <span className="text-white/20" aria-hidden="true">·</span>
                                <span className="text-[#6E7785]">synced</span>
                              </>
                            )}
                          </div>
                          <div className="mt-1 text-xs text-[#EAECEF] font-mono break-words">{item.message}</div>
                          {item.recoveryAction && (
                            <div className="mt-1 text-[11px] text-[#0ECB81]/90 font-mono">
                              Recovery: {item.recoveryAction}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {!isRecovered && (
                            <button
                              type="button"
                              onClick={() => markErrorRecovered(item.id, 'Marked resolved by operator')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-[#848E9C] hover:text-[#0ECB81] hover:bg-white/[0.05] cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Resolve
                            </button>
                          )}
                          {hasTrace && (
                            <button
                              type="button"
                              onClick={() => setExpandedId(isOpen ? null : item.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.05] cursor-pointer"
                            >
                              {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                              Trace
                            </button>
                          )}
                        </div>
                      </div>

                      {isOpen && hasTrace && (
                        <pre className="mt-2.5 p-3 rounded-lg border border-white/[0.06] bg-[#06070A] text-[10px] leading-relaxed font-mono text-[#94A3B8] overflow-x-auto max-h-48 whitespace-pre-wrap break-all">
                          {item.stack || ''}
                          {item.componentStack ? `\n--- Component Stack ---${item.componentStack}` : ''}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : !isAuthenticated ? (
            <div className="py-14 text-center space-y-2">
              <Lock className="w-6 h-6 text-[#848E9C] mx-auto" strokeWidth={1.7} />
              <div className="text-sm font-medium text-[#F8FAFC]">Server Error Sink Locked</div>
              <p className="text-xs text-[#848E9C] max-w-sm mx-auto leading-relaxed">
                Unlock your operator session inside Security Centre or Operations Level 3 to inspect redacted error reports collected by the server.
              </p>
            </div>
          ) : serverError ? (
            <div className="py-12 text-center text-xs font-mono text-[#F6465D]">{serverError}</div>
          ) : serverReports.length === 0 ? (
            <div className="py-14 text-center space-y-2">
              <ShieldCheck className="w-7 h-7 text-[#0ECB81] mx-auto" strokeWidth={1.7} />
              <div className="text-sm font-medium text-[#F8FAFC]">No server-collected errors</div>
              <p className="text-xs text-[#848E9C] max-w-sm mx-auto">
                The rate-limited server sink is active and ready. New client runtime errors are automatically redacted and deduplicated here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {serverReports.map((item) => (
                <div key={item.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
                    <span
                      className={
                        item.status === 'recovered'
                          ? 'text-[#0ECB81] font-semibold'
                          : item.severity === 'error'
                            ? 'text-[#F6465D] font-semibold'
                            : 'text-[#F0B90B] font-semibold'
                      }
                    >
                      {item.status === 'recovered' ? 'RECOVERED' : item.severity.toUpperCase()}
                    </span>
                    <span className="text-white/20" aria-hidden="true">·</span>
                    <span className="text-[#9DA7B5]">{SOURCE_LABELS[item.source] ?? item.source}</span>
                    {item.module && (
                      <>
                        <span className="text-white/20" aria-hidden="true">·</span>
                        <span className="text-[#7DD3FC]">{item.module}</span>
                      </>
                    )}
                    <span className="text-white/20" aria-hidden="true">·</span>
                    <span className="text-[#6E7785]">{formatDateTime(item.lastSeenAt)}</span>
                    <span className="text-white/20" aria-hidden="true">·</span>
                    <span className="text-[#6E7785]">{item.clientIpMasked}</span>
                    {item.count > 1 && (
                      <>
                        <span className="text-white/20" aria-hidden="true">·</span>
                        <span className="text-[#F0B90B]">×{item.count}</span>
                      </>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-[#EAECEF] font-mono break-words">{item.message}</div>
                  {item.recoveryAction && (
                    <div className="mt-1 text-[11px] text-[#0ECB81]/90 font-mono">
                      Recovery: {item.recoveryAction}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer recovery bar */}
        <div className="px-5 py-3 border-t border-white/[0.07] bg-[#080A0F] flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-[#6E7785]">
            {stats.totalEvents} total event{stats.totalEvents === 1 ? '' : 's'} · auto-pruned after {stats.ttlHours}h
          </span>
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 text-[#9DA7B5] hover:text-[#F6465D] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restore Clean Demo State
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-[#F0B90B]">Reset saved state?</span>
              <button
                type="button"
                onClick={() => {
                  onResetDemoAccount();
                  setConfirmReset(false);
                  onClose();
                }}
                className="px-2.5 py-1 rounded bg-[#F6465D] text-[#06070A] font-semibold cursor-pointer"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="px-2 py-1 rounded border border-white/[0.1] text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
