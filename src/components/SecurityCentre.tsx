import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Database,
  Download,
  FileJson,
  Fingerprint,
  Globe,
  KeyRound,
  Lock,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Unlock,
  Users,
  XCircle,
} from 'lucide-react';
import { ModuleId } from '../types/trading';
import { TradingStore } from '../store/useTradingStore';
import { useAuth } from '../contexts/AuthContext';
import {
  AuditLogEntry,
  BinanceAccountSnapshot,
  BinanceStatusResponse,
  SecurityComplianceResponse,
  SecuritySummaryResponse,
  binanceApi,
  getOperatorToken,
  setOperatorToken,
} from '../services/binanceClient';
import { CollectedError, getCollectedErrors, subscribeCollectedErrors } from '../utils/errorCollector';
import {
  downloadCsv,
  formatDateTime,
  formatLocalDateKey,
  getLocalTimeZoneInfo,
  safeIsoDate,
} from '../utils/format';

interface Props {
  store: TradingStore;
  onJumpToModule: (mod: ModuleId) => void;
  onOpenErrorLog?: () => void;
}

type LogFilter = 'ALL' | 'CLOUD' | 'AUTH' | 'EXECUTION' | 'RISK' | 'MODE' | 'LOCAL';

interface UnifiedActivityRow {
  id: string;
  timestamp: number;
  source: 'SERVER' | 'CLOUD' | 'LOCAL';
  category: Exclude<LogFilter, 'ALL'>;
  action: string;
  status: 'OK' | 'WARN' | 'BLOCKED' | 'ERROR';
  summary: string;
  detail?: string;
}

function classifyServerAction(action: AuditLogEntry['action']): Exclude<LogFilter, 'ALL'> {
  if (
    action === 'AUTH_SETUP' ||
    action === 'AUTH_LOGIN_OK' ||
    action === 'AUTH_LOGIN_FAIL' ||
    action === 'AUTH_LOGOUT'
  ) {
    return 'AUTH';
  }
  if (action === 'MODE_CHANGE' || action === 'SECURITY_EVENT') return 'MODE';
  if (action === 'POLICY_UPDATE' || action === 'KILL_SWITCH' || action === 'VALIDATE_BLOCK') return 'RISK';
  return 'EXECUTION';
}

export const SecurityCentre: React.FC<Props> = ({ store, onJumpToModule, onOpenErrorLog }) => {
  const { user, profile, auditLogs: cloudAuditLogs } = useAuth();
  const [status, setStatus] = useState<BinanceStatusResponse | null>(null);
  const [summary, setSummary] = useState<SecuritySummaryResponse | null>(null);
  const [compliance, setCompliance] = useState<SecurityComplianceResponse | null>(null);
  const [account, setAccount] = useState<BinanceAccountSnapshot | null>(null);
  const [egressIp, setEgressIp] = useState<string | null>(null);
  const [copiedIp, setCopiedIp] = useState(false);

  const [passcode, setPasscode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [zipNotice, setZipNotice] = useState<string | null>(null);

  const [confirmKill, setConfirmKill] = useState(false);
  const [cancelOpenWithKill, setCancelOpenWithKill] = useState(true);
  const [killBusy, setKillBusy] = useState(false);

  const [logFilter, setLogFilter] = useState<LogFilter>('ALL');
  const [logQuery, setLogQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const tz = useMemo(() => getLocalTimeZoneInfo(), []);
  const [runtimeErrors, setRuntimeErrors] = useState<CollectedError[]>(() => getCollectedErrors());
  useEffect(() => subscribeCollectedErrors(setRuntimeErrors), []);
  const activeRuntimeErrors = useMemo(
    () => runtimeErrors.filter((e) => e.severity === 'error' && e.status === 'open').length,
    [runtimeErrors]
  );

  const loadAll = useCallback(async (fetchAccountPerms = false) => {
    setRefreshing(true);
    const [st, compRes] = await Promise.all([
      binanceApi.getStatus(),
      binanceApi.getSecurityCompliance(),
    ]);
    if (compRes.ok) {
      setCompliance(compRes.data);
    }
    if (st.ok) {
      setStatus(st.data);
      if (st.data.authenticated && getOperatorToken()) {
        const [secRes, acctRes] = await Promise.all([
          binanceApi.getSecuritySummary(),
          fetchAccountPerms ? binanceApi.getAccount() : Promise.resolve(null),
        ]);
        if (secRes.ok) setSummary(secRes.data);
        if (acctRes && acctRes.ok) {
          setAccount(acctRes.data);
          // Re-fetch compliance so fresh withdrawal-permission audit state reflects immediately
          const refreshedComp = await binanceApi.getSecurityCompliance();
          if (refreshedComp.ok) setCompliance(refreshedComp.data);
        }
      } else {
        setSummary(null);
        setAccount(null);
      }
    }
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void loadAll(Boolean(getOperatorToken()));
  }, [loadAll]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim()) return;
    setAuthBusy(true);
    setAuthError(null);
    const isSetup = status?.authMode === 'unclaimed';
    const res = isSetup
      ? await binanceApi.setupPasscode(passcode.trim())
      : await binanceApi.login(passcode.trim());
    setAuthBusy(false);
    if (!res.ok) {
      setAuthError(res.error);
      store.recordLocalSecurityEvent({
        category: 'AUTH',
        severity: 'error',
        action: 'UNLOCK_REJECTED',
        summary: 'Failed operator passcode verification attempt in Security Centre',
      });
      return;
    }
    setOperatorToken(res.data.token);
    setPasscode('');
    store.recordLocalSecurityEvent({
      category: 'AUTH',
      severity: 'ok',
      action: isSetup ? 'PASSCODE_CLAIMED' : 'SESSION_UNLOCKED',
      summary: 'Operator session unlocked (in-memory Bearer token issued)',
    });
    await loadAll(true);
  };

  const handleLock = async () => {
    await binanceApi.logout();
    setSummary(null);
    setAccount(null);
    setEgressIp(null);
    store.recordLocalSecurityEvent({
      category: 'AUTH',
      severity: 'ok',
      action: 'SESSION_LOCKED',
      summary: 'Operator manually locked session and revoked server Bearer token',
    });
    await loadAll(false);
  };

  const handleFetchIp = async () => {
    const res = await binanceApi.getEgressIp();
    if (res.ok) {
      setEgressIp(res.data.ip);
    }
  };

  const handleCopyIp = async () => {
    if (!egressIp) return;
    try {
      await navigator.clipboard.writeText(egressIp);
      setCopiedIp(true);
      window.setTimeout(() => setCopiedIp(false), 1800);
    } catch {
      // Clipboard blocked in some iframe contexts
    }
  };

  const handleToggleKillSwitch = async (nextActive: boolean) => {
    setKillBusy(true);
    const res = await binanceApi.setKillSwitch(nextActive, nextActive && cancelOpenWithKill);
    setKillBusy(false);
    setConfirmKill(false);
    if (res.ok) {
      store.recordLocalSecurityEvent({
        category: 'SYSTEM',
        severity: nextActive ? 'error' : 'ok',
        action: nextActive ? 'KILL_SWITCH_ENGAGED' : 'KILL_SWITCH_DISARMED',
        summary: nextActive
          ? `Emergency Kill Switch activated${res.data.cancelledCount > 0 ? ` · Cancelled ${res.data.cancelledCount} open order(s)` : ''}`
          : 'Emergency Kill Switch disarmed · Manual/gated approvals restored',
      });
      await loadAll(true);
    }
  };

  const isUnlocked = Boolean(status?.authenticated && summary);

  // Posture Checks & Score (0–100)
  const checks = useMemo(() => {
    const spotDrift = status?.timeSync?.spotDriftMs;
    const isMainnet = (compliance?.binanceEnv ?? status?.env ?? 'demo') === 'mainnet';
    const withdrawBlocked = isMainnet && (compliance?.noWithdrawals.status === 'block' || Boolean(account?.canWithdrawSpot));
    const withdrawVerifiedOff =
      !isMainnet ||
      (compliance?.noWithdrawals.lastKeyAudit.env === 'mainnet' &&
        compliance?.noWithdrawals.lastKeyAudit.enableWithdrawals === false);
    const withdrawSafe: boolean | null = withdrawBlocked ? false : withdrawVerifiedOff ? true : null;
    return [
      {
        id: 'keys-server',
        label: 'API secret encrypted & isolated server-side',
        passed: Boolean(status?.keysConfigured),
        weight: 20,
        detail: status?.keysConfigured
          ? `Sealed via ${compliance?.encryptedSecret.algorithm ?? 'AES-256-GCM'} (${summary?.keyMask ?? compliance?.keyMask ?? 'masked'}) · zero-filled after signing`
          : 'Not yet configured in server environment secrets',
      },
      {
        id: 'withdraw-off',
        label: 'Withdrawals disabled on exchange API key',
        passed: withdrawSafe === true,
        warn: withdrawSafe === null,
        weight: 25,
        detail: !isMainnet
          ? `${(status?.env ?? 'demo').toUpperCase()} sandbox (virtual funds only) · ${compliance?.noWithdrawals.endpointDenyListCount ?? 7} withdrawal/transfer API paths blocked`
          : withdrawSafe === true
            ? 'Verified: Binance apiRestrictions returned enableWithdrawals = false · withdrawal paths blocked'
            : withdrawSafe === false
              ? 'CRITICAL: Mainnet API key has withdrawal permission enabled! Disable it immediately in Binance API Management.'
              : `Endpoint deny-list active (${compliance?.noWithdrawals.endpointDenyListCount ?? 7} rules) · run key audit to verify Mainnet scope`,
      },
      {
        id: 'passcode',
        label: 'Operator passcode protection',
        passed: status?.authMode === 'env' || status?.authMode === 'claimed',
        weight: 15,
        detail:
          status?.authMode === 'env'
            ? 'Managed via server environment secret (OPERATOR_PASSCODE)'
            : status?.authMode === 'claimed'
              ? 'Claimed for current server runtime (scrypt hashed)'
              : 'Unclaimed — claim an operator passcode below',
      },
      {
        id: 'clock-sync',
        label: 'Binance server clock calibrated',
        passed: spotDrift !== null && spotDrift !== undefined && spotDrift < 1000,
        weight: 10,
        detail:
          spotDrift !== null && spotDrift !== undefined
            ? `Spot offset ${status?.timeSync?.spotOffsetMs ?? 0}ms (drift ${spotDrift}ms)`
            : 'Pending initial clock calibration',
      },
      {
        id: 'dual-gate',
        label: 'Dual-gate risk & stop-loss guardrails',
        passed: summary ? summary.requireDualGateApproval && summary.requireStopLoss : true,
        weight: 15,
        detail: summary
          ? `Dual-gate=${summary.requireDualGateApproval ? 'ON' : 'OFF'} · Stop-loss=${summary.requireStopLoss ? 'REQUIRED' : 'OPTIONAL'} · MaxLev=${summary.maxLeverage}x`
          : 'Default risk gates enforced on server before any order',
      },
      {
        id: 'exec-safety',
        label: 'Safe execution staging / kill switch',
        passed:
          status?.orderExecutionMode === 'TEST_ENDPOINT' ||
          store.tradingMode === 'DEMO' ||
          Boolean(status?.killSwitchActive),
        warn: status?.orderExecutionMode === 'LIVE' && store.tradingMode === 'LIVE',
        weight: 15,
        detail:
          status?.killSwitchActive
            ? 'Kill switch HALTED — all executions blocked'
            : status?.orderExecutionMode === 'TEST_ENDPOINT'
              ? 'Dry-run TEST endpoint active (signed orders validated without fills)'
              : status?.env === 'mainnet'
                ? 'LIVE order routing active on Binance MAINNET'
                : `Demo virtual order routing active on Binance ${(status?.env ?? 'demo').toUpperCase()} (Live real-money coming soon)`,
      },
    ];
  }, [status, summary, compliance, account, store.tradingMode]);

  const postureScore = useMemo(() => {
    return checks.reduce((s, c) => s + (c.passed ? c.weight : c.warn ? Math.round(c.weight * 0.5) : 0), 0);
  }, [checks]);

  // Unified activity timeline
  const unifiedLogs: UnifiedActivityRow[] = useMemo(() => {
    const rows: UnifiedActivityRow[] = [];

    if (summary?.recentEntries) {
      for (const e of summary.recentEntries) {
        rows.push({
          id: e.id,
          timestamp: e.timestamp,
          source: 'SERVER',
          category: classifyServerAction(e.action),
          action: e.action,
          status:
            e.status === 'OK' || e.status === 'TEST_OK'
              ? 'OK'
              : e.status === 'BLOCKED'
                ? 'BLOCKED'
                : 'ERROR',
          summary: e.summary,
          detail: [
            e.market && `Market: ${e.market}`,
            e.symbol && `Symbol: ${e.symbol}`,
            e.side && `Side: ${e.side}`,
            e.notionalUsdt && `Notional: $${e.notionalUsdt.toFixed(2)}`,
            e.binanceOrderId && `Binance Order #${e.binanceOrderId}`,
            `Env: ${e.env.toUpperCase()}`,
          ]
            .filter(Boolean)
            .join(' · '),
        });
      }
    }

    for (const ce of cloudAuditLogs) {
      const mappedCategory: Exclude<LogFilter, 'ALL'> =
        ce.category === 'AUTH'
          ? 'AUTH'
          : ce.category === 'MODE'
            ? 'MODE'
            : ce.category === 'PERMISSION'
              ? 'RISK'
              : 'CLOUD';
      rows.push({
        id: `cloud-${ce.id}`,
        timestamp: ce.createdAtMs,
        source: 'CLOUD',
        category: mappedCategory,
        action: ce.action,
        status: ce.severity === 'ok' ? 'OK' : ce.severity === 'warn' ? 'WARN' : 'ERROR',
        summary: ce.summary,
        detail: `Cloud category: ${ce.category} · Immutable Firestore record`,
      });
    }

    for (const le of store.securityEvents) {
      rows.push({
        id: le.id,
        timestamp: le.timestamp,
        source: 'LOCAL',
        category: le.category === 'MODE' ? 'MODE' : le.category === 'AUTH' ? 'AUTH' : 'LOCAL',
        action: le.action,
        status: le.severity === 'ok' ? 'OK' : le.severity === 'warn' ? 'WARN' : 'ERROR',
        summary: le.summary,
      });
    }

    return rows.sort((a, b) => b.timestamp - a.timestamp);
  }, [summary, cloudAuditLogs, store.securityEvents]);

  const filteredLogs = useMemo(() => {
    const q = logQuery.trim().toUpperCase();
    return unifiedLogs.filter((r) => {
      if (logFilter === 'CLOUD') {
        if (r.source !== 'CLOUD') return false;
      } else if (logFilter !== 'ALL' && r.category !== logFilter) {
        return false;
      }
      if (q && !r.action.toUpperCase().includes(q) && !r.summary.toUpperCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [unifiedLogs, logFilter, logQuery]);

  const exportLogsCsv = () => {
    downloadCsv(
      `security-activity-log-${formatLocalDateKey()}.csv`,
      ['ID', 'Local Timestamp', 'Timezone', 'Source', 'Category', 'Action', 'Status', 'Summary', 'Details'],
      filteredLogs.map((r) => [
        r.id,
        safeIsoDate(r.timestamp),
        `${tz.iana} (${tz.offsetLabel})`,
        r.source,
        r.category,
        r.action,
        r.status,
        r.summary,
        r.detail ?? '',
      ])
    );
  };

  const exportComplianceJson = () => {
    const payload = {
      exportedAt: safeIsoDate(Date.now()),
      timezone: `${tz.iana} (${tz.offsetLabel})`,
      postureScore,
      binanceEnv: compliance?.binanceEnv ?? status?.env ?? 'demo',
      accountSignedIn: Boolean(user),
      accountRole: profile?.role ?? null,
      cloudAuditLogCount: cloudAuditLogs.length,
      localAuditLogCount: store.securityEvents.length,
      compliance: compliance ?? null,
      note: 'Sanitized compliance snapshot. Contains zero API secrets, PINs, passwords, or private emails.',
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `security-compliance-snapshot-${formatLocalDateKey()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const scoreColor =
    postureScore >= 85 ? 'text-[#0ECB81]' : postureScore >= 60 ? 'text-[#F0B90B]' : 'text-[#F6465D]';

  const handleDownloadSourceZip = async () => {
    if (!isUnlocked) {
      setZipNotice('Unlock your operator session below to download the full source ZIP.');
      return;
    }
    setZipBusy(true);
    setZipNotice(null);
    const res = await binanceApi.downloadSourceZip();
    setZipBusy(false);
    if (!res.ok) {
      setZipNotice(res.error);
      return;
    }
    setZipNotice(`Exported ${res.filename} (${res.fileCount} files · ${Math.round(res.sizeBytes / 1024)} KB · secrets excluded).`);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F8FAFC]">
            Security Centre
          </h1>
          <p className="text-xs text-[#848E9C] mt-1">
            Inspect live Binance API key permissions, manage operator access, whitelist server IP, engage the emergency kill switch, and audit activity logs in local time.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={zipBusy}
            onClick={() => void handleDownloadSourceZip()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/10 hover:bg-[#38BDF8]/20 text-xs font-medium text-[#BAE6FD] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            {zipBusy ? 'Packing ZIP...' : 'Download Source ZIP'}
          </button>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadAll(isUnlocked)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.09] text-xs text-[#EAECEF] hover:border-white/[0.2] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {isUnlocked && (
            <button
              type="button"
              onClick={() => void handleLock()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-[#F8FAFC] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Lock className="w-3.5 h-3.5 text-[#F0B90B]" />
              Lock Session
            </button>
          )}
        </div>
      </div>

      {zipNotice && (
        <div className="rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-4 py-2.5 text-xs text-[#E0F2FE]">
          {zipNotice}
        </div>
      )}

      {/* Critical Warning Banner if Mainnet API key has withdrawals enabled */}
      {compliance?.noWithdrawals.status === 'block' && (
        <div className="rounded-xl border border-[#F6465D]/60 bg-[#F6465D]/12 px-4 py-3 flex items-start gap-3 text-xs text-[#FECACA]">
          <ShieldAlert className="w-5 h-5 text-[#F6465D] shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-[#F8FAFC]">
              Critical API Permission Warning: Withdrawals Enabled
            </div>
            <p className="mt-0.5">
              Your connected Mainnet Binance API key currently reports <span className="font-mono">enableWithdrawals = true</span>. Open Binance API Management and disable withdrawal permissions immediately—Trading Ultimate Pro only requires Spot/Futures reading and trading.
            </p>
          </div>
        </div>
      )}

      {/* Security & Regulations — 5-Point Compliance Matrix */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.07] bg-[#080A0F] flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#0ECB81]" />
              <h2 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
                Security & Regulations Compliance (5 Safeguards)
              </h2>
            </div>
            <p className="text-[11px] text-[#848E9C] mt-0.5">
              Live backend encryption, withdrawal lockdown, per-user isolation, immutable auditing, and zero-PIN/password enforcement.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isUnlocked && (
              <button
                type="button"
                onClick={() => void loadAll(true)}
                className="px-2.5 py-1.5 rounded border border-white/[0.09] text-[11px] text-[#38BDF8] hover:border-[#38BDF8]/50 cursor-pointer"
              >
                Verify Key Scope
              </button>
            )}
            <button
              type="button"
              onClick={exportComplianceJson}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-white/[0.09] text-[11px] text-[#EAECEF] hover:border-white/[0.22] cursor-pointer"
            >
              <FileJson className="w-3.5 h-3.5 text-[#F0B90B]" />
              Export Snapshot
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-white/[0.06] text-xs">
          {/* Pillar 1: No Withdrawals */}
          {(() => {
            const activeEnv = compliance?.binanceEnv ?? status?.env ?? 'demo';
            const wStatus =
              activeEnv === 'mainnet' && account?.canWithdrawSpot
                ? 'block'
                : compliance?.noWithdrawals.status ?? 'pass';
            const badge =
              wStatus === 'block'
                ? 'border-[#F6465D]/50 bg-[#F6465D]/12 text-[#FCA5A5]'
                : wStatus === 'warn'
                  ? 'border-[#F0B90B]/50 bg-[#F0B90B]/12 text-[#FCD34D]'
                  : 'border-[#0ECB81]/45 bg-[#0ECB81]/10 text-[#0ECB81]';
            const label =
              wStatus === 'block' ? 'BLOCKED' : wStatus === 'warn' ? 'VERIFY KEY' : 'ENFORCED';
            const lastAudit = compliance?.noWithdrawals.lastKeyAudit;
            return (
              <div className="p-4 flex flex-col justify-between gap-2.5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#848E9C]">
                      <ShieldOff className="w-3.5 h-3.5 text-[#0ECB81]" />
                      01 · API KEY
                    </span>
                    <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-semibold ${badge}`}>
                      {label}
                    </span>
                  </div>
                  <div className="font-semibold text-[#F8FAFC]">No Withdrawal Permissions</div>
                  <p className="text-[11px] text-[#848E9C] leading-relaxed">
                    Hard deny-list blocks all withdrawal, transfer, pay &amp; fiat-out endpoints; Gate 1 rejects keys with withdrawals enabled.
                  </p>
                </div>
                <div className="pt-2 border-t border-white/[0.05] font-mono tabular-nums text-[10px] text-[#9DA7B5] space-y-0.5">
                  <div>
                    Deny rules: <span className="text-[#F8FAFC]">{compliance?.noWithdrawals.endpointDenyListCount ?? 7}</span> · Blocked:{' '}
                    <span className="text-[#F8FAFC]">{compliance?.noWithdrawals.blockedPathAttempts ?? 0}</span>
                  </div>
                  <div>
                    Key check:{' '}
                    <span className={wStatus === 'block' ? 'text-[#F6465D]' : wStatus === 'warn' ? 'text-[#F0B90B]' : 'text-[#0ECB81]'}>
                      {activeEnv !== 'mainnet'
                        ? `${activeEnv.toUpperCase()} sandbox · OFF`
                        : lastAudit?.enableWithdrawals === false
                          ? 'Verified OFF'
                          : lastAudit?.enableWithdrawals === true
                            ? 'Withdraw ON (Blocked)'
                            : 'Audit required'}
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Pillar 2: Encrypted Backend API Secret */}
          {(() => {
            const v = compliance?.encryptedSecret;
            const hasDecryptErr = Boolean(v?.decryptError);
            const badge = hasDecryptErr
              ? 'border-[#F6465D]/50 bg-[#F6465D]/12 text-[#FCA5A5]'
              : v?.sealed
                ? 'border-[#0ECB81]/45 bg-[#0ECB81]/10 text-[#0ECB81]'
                : 'border-[#38BDF8]/45 bg-[#38BDF8]/10 text-[#7DD3FC]';
            const label = hasDecryptErr ? 'KEY ERROR' : v?.sealed ? 'SEALED' : 'READY';
            return (
              <div className="p-4 flex flex-col justify-between gap-2.5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#848E9C]">
                      <Fingerprint className="w-3.5 h-3.5 text-[#F0B90B]" />
                      02 · VAULT
                    </span>
                    <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-semibold ${badge}`}>
                      {label}
                    </span>
                  </div>
                  <div className="font-semibold text-[#F8FAFC]">Encrypted Backend Secret</div>
                  <p className="text-[11px] text-[#848E9C] leading-relaxed">
                    API secret stays server-side, sealed with AES-256-GCM. Transient signing buffers are zero-filled immediately after HMAC-SHA256.
                  </p>
                </div>
                <div className="pt-2 border-t border-white/[0.05] font-mono tabular-nums text-[10px] text-[#9DA7B5] space-y-0.5">
                  <div>
                    Cipher: <span className="text-[#F8FAFC]">{v?.algorithm ?? 'AES-256-GCM'}</span> ({v?.authTagBits ?? 128}b tag)
                  </div>
                  <div>
                    Wrap:{' '}
                    <span className="text-[#F8FAFC]">
                      {v?.keySource === 'env-master-key' ? 'Env Master Key' : 'Ephemeral Runtime'}
                    </span>
                    {v?.secretFingerprint ? ` · #${v.secretFingerprint}` : ''}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Pillar 3: Per-User Data Isolation */}
          <div className="p-4 flex flex-col justify-between gap-2.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#848E9C]">
                  <Users className="w-3.5 h-3.5 text-[#38BDF8]" />
                  03 · ISOLATION
                </span>
                <span className="px-1.5 py-0.5 rounded border border-[#0ECB81]/45 bg-[#0ECB81]/10 text-[#0ECB81] font-mono text-[10px] font-semibold">
                  ENFORCED
                </span>
              </div>
              <div className="font-semibold text-[#F8FAFC]">Per-User Data Separation</div>
              <p className="text-[11px] text-[#848E9C] leading-relaxed">
                Default-deny database rules isolate trades, journal, portfolios, and split private contact info under each user&apos;s own UID path.
              </p>
            </div>
            <div className="pt-2 border-t border-white/[0.05] font-mono text-[10px] text-[#9DA7B5] space-y-0.5">
              <div className="truncate">
                Scope:{' '}
                <span className="text-[#F8FAFC]">
                  {user ? `/users/${user.uid.slice(0, 8)}…/*` : '/users/{uid}/*'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <span>PII: /private/info</span>
                <button
                  type="button"
                  onClick={() => onJumpToModule('launch')}
                  className="text-[#38BDF8] hover:underline cursor-pointer"
                >
                  Manage →
                </button>
              </div>
            </div>
          </div>

          {/* Pillar 4: Immutable Audit Log */}
          <div className="p-4 flex flex-col justify-between gap-2.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#848E9C]">
                  <Database className="w-3.5 h-3.5 text-[#A78BFA]" />
                  04 · AUDIT
                </span>
                <span className="px-1.5 py-0.5 rounded border border-[#0ECB81]/45 bg-[#0ECB81]/10 text-[#0ECB81] font-mono text-[10px] font-semibold">
                  IMMUTABLE
                </span>
              </div>
              <div className="font-semibold text-[#F8FAFC]">Sensitive Activity Audit Log</div>
              <p className="text-[11px] text-[#848E9C] leading-relaxed">
                Auth, role changes, orders, kill-switch halts, and blocked requests are recorded in append-only logs with automatic secret redaction.
              </p>
            </div>
            <div className="pt-2 border-t border-white/[0.05] font-mono tabular-nums text-[10px] text-[#9DA7B5] space-y-0.5">
              <div>
                Server: <span className="text-[#F8FAFC]">{compliance?.auditLogging.serverEntriesCount ?? 0}</span> · Cloud:{' '}
                <span className="text-[#F8FAFC]">{cloudAuditLogs.length}</span>
              </div>
              <div>
                Blocked events:{' '}
                <span className="text-[#F8FAFC]">{compliance?.auditLogging.blockedSecurityEventsCount ?? 0}</span> · Update/Del: OFF
              </div>
            </div>
          </div>

          {/* Pillar 5: Zero PIN / Password Storage */}
          <div className="p-4 flex flex-col justify-between gap-2.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#848E9C]">
                  <Lock className="w-3.5 h-3.5 text-[#0ECB81]" />
                  05 · ZERO-PIN
                </span>
                <span className="px-1.5 py-0.5 rounded border border-[#0ECB81]/45 bg-[#0ECB81]/10 text-[#0ECB81] font-mono text-[10px] font-semibold">
                  ENFORCED
                </span>
              </div>
              <div className="font-semibold text-[#F8FAFC]">No M-Pesa PIN / Password</div>
              <p className="text-[11px] text-[#848E9C] leading-relaxed">
                Never collects or stores M-Pesa PINs, Binance passwords, seed phrases, or CVVs. Server middleware rejects prohibited fields with HTTP 400.
              </p>
            </div>
            <div className="pt-2 border-t border-white/[0.05] font-mono tabular-nums text-[10px] text-[#9DA7B5] space-y-0.5">
              <div>
                PIN forms: <span className="text-[#0ECB81]">{compliance?.zeroPinPassword.formCollectionCount ?? 0}</span> · Guard:{' '}
                <span className="text-[#0ECB81]">ACTIVE</span>
              </div>
              <div>
                Rejected payloads:{' '}
                <span className="text-[#F8FAFC]">{compliance?.zeroPinPassword.blockedPayloadCount ?? 0}</span> · Strict schema
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Top Row: Posture Score + Operator Auth / Kill Switch */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Posture Score & Checklist */}
        <div className="lg:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-[11px] font-mono uppercase tracking-wider text-[#848E9C]">
                Security Posture Score
              </div>
              <div className={`font-mono tabular-nums text-4xl font-bold mt-1 ${scoreColor}`}>
                {postureScore}
                <span className="text-base text-[#6E7785] font-normal"> / 100</span>
              </div>
            </div>
            <div className="text-right text-xs font-mono text-[#848E9C] space-y-1">
              <div>
                Binance Env:{' '}
                <span className="text-[#F8FAFC] font-semibold">
                  {(status?.env ?? 'demo').toUpperCase()}
                </span>
              </div>
              <div>
                Workspace:{' '}
                <span className={store.tradingMode === 'LIVE' ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}>
                  {store.tradingMode}
                </span>
              </div>
              <div>
                Runtime Errors:{' '}
                <button
                  type="button"
                  onClick={() => onOpenErrorLog?.()}
                  className="text-[#38BDF8] hover:underline cursor-pointer"
                >
                  {activeRuntimeErrors > 0
                    ? `${activeRuntimeErrors} active`
                    : runtimeErrors.length > 0
                      ? `0 active (${runtimeErrors.length} resolved)`
                      : '0 active'}
                </button>
              </div>
            </div>
          </div>

          <div className="divide-y divide-white/[0.05] border-t border-white/[0.06]">
            {checks.map((c) => (
              <div key={c.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                <div className="flex items-start gap-2.5 min-w-0">
                  {c.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-[#0ECB81] shrink-0 mt-0.5" />
                  ) : c.warn ? (
                    <AlertTriangle className="w-4 h-4 text-[#F0B90B] shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-[#F6465D] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium text-[#F8FAFC]">{c.label}</div>
                    <div className="text-[11px] text-[#848E9C] mt-0.5">{c.detail}</div>
                  </div>
                </div>
                <span className="font-mono text-[11px] text-[#6E7785] shrink-0">+{c.weight}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Right Column: Operator Unlock + Emergency Kill Switch */}
        <div className="lg:col-span-5 space-y-4">
          {!isUnlocked || !summary ? (
            <form
              onSubmit={(e) => void handleUnlock(e)}
              className="rounded-xl border border-white/[0.08] bg-[#0B0E13] p-5 space-y-3"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
                <KeyRound className="w-4 h-4 text-[#F0B90B]" />
                {status?.authMode === 'unclaimed'
                  ? 'Set Operator Passcode'
                  : 'Unlock Live API Permissions'}
              </div>
              <p className="text-[11px] text-[#848E9C] leading-relaxed">
                Enter your server operator passcode to inspect real Binance API key flags, outbound IP address, active sessions, and server-side audit history. Session tokens remain strictly in browser memory.
              </p>
              <input
                type="password"
                autoComplete="current-password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder={
                  status?.authMode === 'unclaimed'
                    ? 'Create passcode (min 8 chars)'
                    : 'Enter operator passcode'
                }
                className="w-full bg-[#06070A] border border-white/[0.1] rounded-lg px-3 py-2 text-xs font-mono text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
              />
              {authError && <div className="text-[11px] text-[#F6465D]">{authError}</div>}
              <button
                type="submit"
                disabled={authBusy || passcode.trim().length === 0}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <Unlock className="w-3.5 h-3.5" />
                {authBusy ? 'Verifying…' : status?.authMode === 'unclaimed' ? 'Claim & Unlock' : 'Unlock Security View'}
              </button>
              <p className="text-[10px] text-[#6E7785]">
                Binance API keys are never entered in the browser—manage them exclusively in server Settings → Secrets.
              </p>
            </form>
          ) : (
            <div className="rounded-xl border border-[#0ECB81]/30 bg-[#0B0E13] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#0ECB81] uppercase tracking-wider">
                  <ShieldCheck className="w-4 h-4" />
                  Operator Session Active
                </div>
                <span className="text-[11px] font-mono text-[#848E9C]">
                  {summary.activeSessionsCount} active session{summary.activeSessionsCount === 1 ? '' : 's'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs font-mono pt-1">
                <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
                  <div className="text-[10px] text-[#6E7785] font-sans">Key Fingerprint</div>
                  <div className="text-[#F8FAFC] mt-0.5">{summary.keyMask ?? 'Unconfigured'}</div>
                </div>
                <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
                  <div className="text-[10px] text-[#6E7785] font-sans">Rate-Limit Buckets</div>
                  <div className="text-[#F8FAFC] mt-0.5">{summary.activeRateBucketsCount} tracked</div>
                </div>
                <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
                  <div className="text-[10px] text-[#6E7785] font-sans">Whitelist Symbols</div>
                  <div className="text-[#F8FAFC] mt-0.5">{summary.allowedSymbolsCount} pairs</div>
                </div>
                <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
                  <div className="text-[10px] text-[#6E7785] font-sans">Order Routing</div>
                  <div className={summary.orderExecutionMode === 'LIVE' ? 'text-[#0ECB81] mt-0.5' : 'text-[#F0B90B] mt-0.5'}>
                    {summary.orderExecutionMode === 'LIVE' ? 'LIVE' : 'DRY-RUN TEST'}
                  </div>
                </div>
              </div>

              {/* Outbound IP lookup for Binance API whitelist */}
              <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="text-[11px] text-[#848E9C] flex items-center gap-1">
                    <Globe className="w-3.5 h-3.5 text-[#38BDF8]" />
                    Server Outbound IP (Whitelist)
                  </div>
                  <div className="font-mono text-[#F8FAFC] mt-0.5">
                    {egressIp ?? 'Click Check IP to query'}
                  </div>
                </div>
                {egressIp ? (
                  <button
                    type="button"
                    onClick={() => void handleCopyIp()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-white/[0.1] text-[11px] text-[#EAECEF] cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    {copiedIp ? 'Copied' : 'Copy'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleFetchIp()}
                    className="px-2.5 py-1.5 rounded border border-white/[0.1] text-[11px] text-[#38BDF8] hover:border-[#38BDF8]/50 cursor-pointer"
                  >
                    Check IP
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Emergency Kill Switch Card */}
          <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
                <Power className={`w-4 h-4 ${status?.killSwitchActive ? 'text-[#F6465D]' : 'text-[#0ECB81]'}`} />
                Emergency Kill Switch
              </div>
              <span
                className={`text-[11px] font-mono font-semibold ${
                  status?.killSwitchActive ? 'text-[#F6465D]' : 'text-[#0ECB81]'
                }`}
              >
                {status?.killSwitchActive ? 'HALTED' : 'ARMED'}
              </span>
            </div>
            <p className="text-[11px] text-[#848E9C]">
              Immediately disables automated Level 3 execution, purges pending approvals, and optionally cancels all open Binance Spot & Futures orders.
            </p>
            {isUnlocked ? (
              status?.killSwitchActive ? (
                <button
                  type="button"
                  disabled={killBusy}
                  onClick={() => void handleToggleKillSwitch(false)}
                  className="w-full py-2 rounded-lg border border-[#0ECB81]/50 bg-[#0ECB81]/10 hover:bg-[#0ECB81]/20 text-[#0ECB81] text-xs font-semibold cursor-pointer"
                >
                  {killBusy ? 'Updating…' : 'Disarm Kill Switch (Auto-Exec Stays OFF)'}
                </button>
              ) : (
                <div className="space-y-2.5">
                  <label className="inline-flex items-center gap-2 text-[11px] text-[#9DA7B5] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cancelOpenWithKill}
                      onChange={(e) => setCancelOpenWithKill(e.target.checked)}
                      className="accent-[#F6465D]"
                    />
                    Also cancel all open Spot & Futures orders
                  </label>
                  {confirmKill ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={killBusy}
                        onClick={() => void handleToggleKillSwitch(true)}
                        className="flex-1 py-2 rounded-lg bg-[#F6465D] hover:bg-[#FF5A70] text-white text-xs font-semibold cursor-pointer"
                      >
                        {killBusy ? 'Halting…' : 'Confirm Emergency Halt'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmKill(false)}
                        className="px-3 py-2 rounded-lg border border-white/[0.1] text-xs text-[#9DA7B5] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmKill(true)}
                      className="w-full py-2 rounded-lg border border-[#F6465D]/50 bg-[#F6465D]/12 hover:bg-[#F6465D]/22 text-[#FCA5A5] text-xs font-semibold cursor-pointer"
                    >
                      Engage Emergency Kill Switch
                    </button>
                  )}
                </div>
              )
            ) : (
              <div className="text-[11px] font-mono text-[#6E7785]">
                Unlock operator session above to toggle the kill switch.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Live Binance API Permission Matrix */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Binance API Permission Matrix
            </h3>
            <p className="text-[11px] text-[#6E7785]">
              {account
                ? `Last probed ${formatDateTime(account.fetchedAt)} · latency ${account.latencyMs ?? 0}ms`
                : 'Live flags queried directly via signed /api/v3/account & /fapi/v2/account'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isUnlocked && (
              <button
                type="button"
                onClick={() => void loadAll(true)}
                className="text-xs text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
              >
                Re-probe Binance Keys
              </button>
            )}
            <button
              type="button"
              onClick={() => onJumpToModule('operations')}
              className="text-xs text-[#F0B90B] hover:text-[#F8D12F] cursor-pointer"
            >
              Configure Risk Caps (Ops L3) →
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06] text-xs">
          <div className="p-4">
            <div className="text-[11px] text-[#848E9C]">Spot Reading & Trading</div>
            <div
              className={`mt-1.5 font-mono font-semibold ${
                !account
                  ? 'text-[#6E7785]'
                  : account.canTradeSpot
                    ? 'text-[#0ECB81]'
                    : 'text-[#F0B90B]'
              }`}
            >
              {!account
                ? 'LOCKED'
                : account.spotReachable
                  ? account.canTradeSpot
                    ? 'ENABLED'
                    : 'READ-ONLY'
                  : 'UNREACHABLE'}
            </div>
            <div className="text-[11px] text-[#6E7785] mt-1">
              {account?.spotError ? account.spotError : 'Required for Spot Level 3 execution'}
            </div>
          </div>

          <div className="p-4">
            <div className="text-[11px] text-[#848E9C]">USDT-M Futures Trading</div>
            <div
              className={`mt-1.5 font-mono font-semibold ${
                !account
                  ? 'text-[#6E7785]'
                  : account.canTradeFutures
                    ? 'text-[#0ECB81]'
                    : 'text-[#F0B90B]'
              }`}
            >
              {!account
                ? 'LOCKED'
                : account.futuresReachable
                  ? account.canTradeFutures
                    ? 'ENABLED'
                    : 'DISABLED'
                  : 'UNREACHABLE'}
            </div>
            <div className="text-[11px] text-[#6E7785] mt-1">
              {account?.futuresError ? account.futuresError : 'Required for perpetual swap execution'}
            </div>
          </div>

          <div className="p-4">
            <div className="text-[11px] text-[#848E9C]">Withdrawals (Must be OFF)</div>
            <div
              className={`mt-1.5 font-mono font-semibold ${
                !account
                  ? 'text-[#6E7785]'
                  : account.env === 'mainnet' && account.canWithdrawSpot
                    ? 'text-[#F6465D]'
                    : 'text-[#0ECB81]'
              }`}
            >
              {!account
                ? 'LOCKED'
                : account.env !== 'mainnet'
                  ? 'DISABLED (SANDBOX)'
                  : account.canWithdrawSpot
                    ? 'ENABLED (RISK)'
                    : 'DISABLED (SAFE)'}
            </div>
            <div className="text-[11px] text-[#6E7785] mt-1">
              {account && account.env !== 'mainnet'
                ? 'Virtual sandbox account · all transfer paths blocked'
                : 'Keep disabled to prevent unauthorized transfers'}
            </div>
          </div>

          <div className="p-4">
            <div className="text-[11px] text-[#848E9C]">Mainnet Safety Latch</div>
            <div
              className={`mt-1.5 font-mono font-semibold ${
                status?.mainnetAllowed ? 'text-[#F0B90B]' : 'text-[#38BDF8]'
              }`}
            >
              {status?.mainnetAllowed ? 'MAINNET ALLOWED' : 'TESTNET LOCKED'}
            </div>
            <div className="text-[11px] text-[#6E7785] mt-1">
              Controlled by BINANCE_ALLOW_MAINNET secret
            </div>
          </div>
        </div>
      </div>

      {/* Unified Activity & Audit Logs */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
        <div className="p-4 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Activity & Audit Log ({tz.shortName}, {tz.offsetLabel})
            </h3>
            <p className="text-[11px] text-[#6E7785]">
              {isUnlocked
                ? `Showing ${filteredLogs.length} merged server + cloud + browser activity records`
                : `Showing ${filteredLogs.length} cloud + browser events — unlock session to include server Binance & auth logs`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logQuery}
                onChange={(e) => setLogQuery(e.target.value)}
                placeholder="Filter activity…"
                className="pl-8 pr-3 py-1.5 w-40 bg-[#06070A] border border-white/[0.08] rounded-md text-xs text-[#EAECEF]"
              />
            </div>
            {(['ALL', 'CLOUD', 'AUTH', 'EXECUTION', 'RISK', 'MODE', 'LOCAL'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setLogFilter(f)}
                className={`px-2 py-1.5 rounded text-[11px] font-mono cursor-pointer ${
                  logFilter === f
                    ? 'bg-[#F0B90B] text-[#06070A] font-semibold'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {f}
              </button>
            ))}
            <button
              type="button"
              onClick={exportLogsCsv}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-white/[0.09] text-xs text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          {filteredLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#6E7785]">
              No activity entries match your filter.
            </div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[700px]">
              <thead className="sticky top-0 bg-[#080B10]">
                <tr className="border-b border-white/[0.06] text-[11px] font-mono text-[#6E7785]">
                  <th className="py-2.5 px-4 font-medium w-40">Local Time</th>
                  <th className="py-2.5 px-3 font-medium w-20">Source</th>
                  <th className="py-2.5 px-3 font-medium w-36">Action</th>
                  <th className="py-2.5 px-3 font-medium w-20">Status</th>
                  <th className="py-2.5 px-4 font-medium">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs">
                {filteredLogs.map((row) => {
                  const statusColor =
                    row.status === 'OK'
                      ? 'text-[#0ECB81]'
                      : row.status === 'WARN'
                        ? 'text-[#F0B90B]'
                        : 'text-[#F6465D]';
                  const isOpen = expandedId === row.id;
                  return (
                    <tr
                      key={row.id}
                      onClick={() => row.detail && setExpandedId(isOpen ? null : row.id)}
                      className={`hover:bg-white/[0.025] ${row.detail ? 'cursor-pointer' : ''}`}
                    >
                      <td className="py-2.5 px-4 font-mono tabular-nums text-[11px] text-[#9DA7B5] align-top">
                        {formatDateTime(row.timestamp)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[10px] align-top">
                        <span
                          className={
                            row.source === 'CLOUD'
                              ? 'text-[#A78BFA]'
                              : row.source === 'SERVER'
                                ? 'text-[#38BDF8]'
                                : 'text-[#6E7785]'
                          }
                        >
                          {row.source}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#EAECEF] align-top">
                        {row.action}
                      </td>
                      <td className={`py-2.5 px-3 font-mono text-[11px] font-semibold align-top ${statusColor}`}>
                        {row.status}
                      </td>
                      <td className="py-2.5 px-4 text-[#EAECEF] align-top">
                        <div>{row.summary}</div>
                        {isOpen && row.detail && (
                          <div className="text-[11px] font-mono text-[#848E9C] mt-1">{row.detail}</div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
