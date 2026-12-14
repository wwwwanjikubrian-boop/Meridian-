import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  CloudUpload,
  CreditCard,
  Crown,
  Database,
  Download,
  Gauge,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  Rocket,
  Search,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TradingStore } from '../store/useTradingStore';
import { DisplayCurrency, ModuleId } from '../types/trading';
import { AdminUserSummary, useAuth } from '../contexts/AuthContext';
import {
  AccountPermissions,
  AccountStatus,
  BillingCycle,
  BillingPaymentMethod,
  CloudSecurityAuditLog,
  ExperienceLevel,
  PlatformLaunchConfig,
  ROLE_LABELS,
  ROLE_PERMISSION_PRESETS,
  SUBSCRIPTION_PLANS,
  SubscriptionStatus,
  SubscriptionTier,
  UsageMetricKey,
  UserRole,
  getEatDayKey,
} from '../types/account';
import { PlatformMonitoringSnapshot, binanceApi } from '../services/binanceClient';
import { KES_PER_USDT, downloadCsv, formatMoney } from '../utils/format';

type LaunchTab =
  | 'accounts'
  | 'portfolio'
  | 'subscriptions'
  | 'admin'
  | 'usage'
  | 'monitoring';

interface PublicLaunchHubProps {
  store: TradingStore;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

const TABS: Array<{ id: LaunchTab; num: string; label: string; icon: React.ReactNode }> = [
  { id: 'accounts', num: '01', label: 'Registration & Accounts', icon: <UserPlus className="w-3.5 h-3.5" /> },
  { id: 'portfolio', num: '02', label: 'User Portfolio', icon: <Wallet className="w-3.5 h-3.5" /> },
  { id: 'subscriptions', num: '03', label: 'Subscriptions', icon: <CreditCard className="w-3.5 h-3.5" /> },
  { id: 'admin', num: '04', label: 'Admin Dashboard', icon: <Users className="w-3.5 h-3.5" /> },
  { id: 'usage', num: '05', label: 'Usage Limits', icon: <Gauge className="w-3.5 h-3.5" /> },
  { id: 'monitoring', num: '06', label: 'Monitoring & Security', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
];

const AUDIT_CATEGORIES: Array<'ALL' | CloudSecurityAuditLog['category']> = [
  'ALL',
  'AUTH',
  'PERMISSION',
  'SUBSCRIPTION',
  'USAGE',
  'PORTFOLIO',
  'SYNC',
  'EXPORT',
  'SYSTEM',
];

const USAGE_METRIC_META: Array<{
  key: UsageMetricKey;
  label: string;
  shortLabel: string;
  desc: string;
  accent: string;
}> = [
  {
    key: 'aiCalls',
    label: 'AI Research Calls',
    shortLabel: 'AI Calls',
    desc: 'Server-side chart thesis & portfolio performance audits',
    accent: '#38BDF8',
  },
  {
    key: 'p2pScans',
    label: 'P2P Live Scans',
    shortLabel: 'P2P Scans',
    desc: 'Manual live Binance P2P order-book & M-Pesa spread refreshes',
    accent: '#0ECB81',
  },
  {
    key: 'ordersPlaced',
    label: 'Orders Placed',
    shortLabel: 'Orders',
    desc: 'Validated Spot, Futures & bStocks execution requests',
    accent: '#F0B90B',
  },
  {
    key: 'reportExports',
    label: 'Report Exports',
    shortLabel: 'Exports',
    desc: 'CSV ledgers, audit logs & Markdown research memo downloads',
    accent: '#A78BFA',
  },
  {
    key: 'cloudSyncs',
    label: 'Cloud Syncs',
    shortLabel: 'Syncs',
    desc: 'Isolated Firestore portfolio snapshot & workspace sync runs',
    accent: '#60A5FA',
  },
];

function formatEatDateTime(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Nairobi',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
  }
}

function formatUptime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0m';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function computeCountdownToEatMidnight(nowMs: number): string {
  // Africa/Nairobi is constant UTC+3 (no DST)
  const eatOffsetMs = 3 * 3600 * 1000;
  const eatNow = nowMs + eatOffsetMs;
  const msIntoDay = ((eatNow % 86_400_000) + 86_400_000) % 86_400_000;
  const rem = Math.max(0, 86_400_000 - msIntoDay);
  const hh = Math.floor(rem / 3_600_000);
  const mm = Math.floor((rem % 3_600_000) / 60_000);
  const ss = Math.floor((rem % 60_000) / 1000);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export const PublicLaunchHub: React.FC<PublicLaunchHubProps> = ({ store, onJumpToModule }) => {
  const auth = useAuth();
  const [activeTab, setActiveTab] = useState<LaunchTab>('accounts');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const showNotice = useCallback((tone: 'ok' | 'warn' | 'err', text: string) => {
    setNotice({ tone, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  }, []);

  // Tab 1: Profile & split-PII form state
  const [displayName, setDisplayName] = useState('');
  const [country, setCountry] = useState('Kenya');
  const [timezone, setTimezone] = useState('Africa/Nairobi');
  const [preferredCurrency, setPreferredCurrency] = useState<DisplayCurrency>('KES');
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>('intermediate');
  const [phone, setPhone] = useState('');
  const [mpesaAlias, setMpesaAlias] = useState('');

  useEffect(() => {
    if (auth.profile) {
      setDisplayName(auth.profile.displayName);
      setTimezone(auth.profile.timezone || 'Africa/Nairobi');
      setPreferredCurrency(auth.profile.preferredCurrency || 'KES');
      setExperienceLevel(auth.profile.experienceLevel || 'intermediate');
    }
    if (auth.privateInfo) {
      setCountry(auth.privateInfo.country || 'Kenya');
      setPhone(auth.privateInfo.phone || '');
      setMpesaAlias(auth.privateInfo.mpesaAlias || '');
    }
  }, [auth.profile, auth.privateInfo]);

  // Tab 2: Portfolio Snapshot state
  const [snapshotLabel, setSnapshotLabel] = useState('Primary Desk Snapshot');
  const [showRawJson, setShowRawJson] = useState(false);

  // Tab 3: Subscription state
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [reqTier, setReqTier] = useState<'pro' | 'institutional'>('pro');
  const [payMethod, setPayMethod] = useState<BillingPaymentMethod>('MPESA');
  const [payRef, setPayRef] = useState('');
  const [confirmDowngrade, setConfirmDowngrade] = useState(false);

  // Tab 4: Admin state
  const [adminUsers, setAdminUsers] = useState<AdminUserSummary[]>([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminLoadedOnce, setAdminLoadedOnce] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | UserRole>('ALL');
  const [selectedUid, setSelectedUid] = useState<string | null>(null);

  // Selected user editor drafts
  const [editRole, setEditRole] = useState<UserRole>('trader');
  const [editStatus, setEditStatus] = useState<AccountStatus>('active');
  const [editPerms, setEditPerms] = useState<
    Omit<AccountPermissions, 'uid' | 'role' | 'updatedBy' | 'createdAtMs' | 'updatedAtMs'>
  >({
    canTradeSpot: true,
    canTradeFutures: true,
    canTradeStocks: true,
    canTradeP2p: true,
    canUseAiSignals: true,
    canExportReports: true,
    canModifyRiskLimits: true,
    canSwitchLiveMode: false,
    maxLeverageAllowed: 10,
    maxDailyLossUsdt: 2500,
  });
  const [editSubTier, setEditSubTier] = useState<SubscriptionTier>('free');
  const [editSubStatus, setEditSubStatus] = useState<SubscriptionStatus>('active');
  const [editSubCycle, setEditSubCycle] = useState<BillingCycle>('monthly');
  const [editSubDays, setEditSubDays] = useState<number>(30);
  const [editSubNote, setEditSubNote] = useState('');

  // Global launch config draft
  const [cfgDraft, setCfgDraft] = useState<Omit<PlatformLaunchConfig, 'updatedBy' | 'updatedAtMs'>>({
    registrationOpen: auth.launchConfig.registrationOpen,
    maintenanceMode: auth.launchConfig.maintenanceMode,
    requireVerifiedEmail: auth.launchConfig.requireVerifiedEmail,
    defaultTier: auth.launchConfig.defaultTier,
    announcementBanner: auth.launchConfig.announcementBanner,
    freeAiDaily: auth.launchConfig.freeAiDaily,
    freeP2pDaily: auth.launchConfig.freeP2pDaily,
    freeOrdersDaily: auth.launchConfig.freeOrdersDaily,
    proAiDaily: auth.launchConfig.proAiDaily,
    proP2pDaily: auth.launchConfig.proP2pDaily,
    proOrdersDaily: auth.launchConfig.proOrdersDaily,
    instAiDaily: auth.launchConfig.instAiDaily,
    instP2pDaily: auth.launchConfig.instP2pDaily,
    instOrdersDaily: auth.launchConfig.instOrdersDaily,
  });

  useEffect(() => {
    setCfgDraft({
      registrationOpen: auth.launchConfig.registrationOpen,
      maintenanceMode: auth.launchConfig.maintenanceMode,
      requireVerifiedEmail: auth.launchConfig.requireVerifiedEmail,
      defaultTier: auth.launchConfig.defaultTier,
      announcementBanner: auth.launchConfig.announcementBanner,
      freeAiDaily: auth.launchConfig.freeAiDaily,
      freeP2pDaily: auth.launchConfig.freeP2pDaily,
      freeOrdersDaily: auth.launchConfig.freeOrdersDaily,
      proAiDaily: auth.launchConfig.proAiDaily,
      proP2pDaily: auth.launchConfig.proP2pDaily,
      proOrdersDaily: auth.launchConfig.proOrdersDaily,
      instAiDaily: auth.launchConfig.instAiDaily,
      instP2pDaily: auth.launchConfig.instP2pDaily,
      instOrdersDaily: auth.launchConfig.instOrdersDaily,
    });
  }, [auth.launchConfig]);

  // Tab 5: Live EAT countdown clock (only runs while viewing Usage tab)
  const [eatCountdown, setEatCountdown] = useState(() => computeCountdownToEatMidnight(Date.now()));
  useEffect(() => {
    if (activeTab !== 'usage') return;
    setEatCountdown(computeCountdownToEatMidnight(Date.now()));
    const id = window.setInterval(() => {
      setEatCountdown(computeCountdownToEatMidnight(Date.now()));
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeTab]);

  // Tab 6: Monitoring & Audit Log state
  const [monitoring, setMonitoring] = useState<PlatformMonitoringSnapshot | null>(null);
  const [monLoading, setMonLoading] = useState(false);
  const [monError, setMonError] = useState<string | null>(null);
  const [auditCat, setAuditCat] = useState<'ALL' | CloudSecurityAuditLog['category']>('ALL');
  const [auditSev, setAuditSev] = useState<'ALL' | 'ok' | 'warn' | 'error'>('ALL');

  const loadAdminDirectory = useCallback(async () => {
    if (!auth.isAdmin) return;
    setAdminLoading(true);
    const rows = await auth.adminLoadUsers();
    setAdminUsers(rows);
    setAdminLoadedOnce(true);
    setAdminLoading(false);
    if (rows.length > 0 && !selectedUid) {
      const first = rows[0];
      setSelectedUid(first.profile.uid);
    }
  }, [auth, selectedUid]);

  useEffect(() => {
    if (activeTab === 'admin' && auth.isAdmin && !adminLoadedOnce && !adminLoading) {
      void loadAdminDirectory();
    }
  }, [activeTab, auth.isAdmin, adminLoadedOnce, adminLoading, loadAdminDirectory]);

  const selectedAdminUser = useMemo(
    () => adminUsers.find((u) => u.profile.uid === selectedUid) ?? null,
    [adminUsers, selectedUid]
  );

  useEffect(() => {
    if (!selectedAdminUser) return;
    const role = selectedAdminUser.profile.role;
    const preset = ROLE_PERMISSION_PRESETS[role] ?? ROLE_PERMISSION_PRESETS.trader;
    const p = selectedAdminUser.permissions;
    setEditRole(role);
    setEditStatus(selectedAdminUser.profile.accountStatus);
    setEditPerms({
      canTradeSpot: p?.canTradeSpot ?? preset.canTradeSpot,
      canTradeFutures: p?.canTradeFutures ?? preset.canTradeFutures,
      canTradeStocks: p?.canTradeStocks ?? preset.canTradeStocks,
      canTradeP2p: p?.canTradeP2p ?? preset.canTradeP2p,
      canUseAiSignals: p?.canUseAiSignals ?? preset.canUseAiSignals,
      canExportReports: p?.canExportReports ?? preset.canExportReports,
      canModifyRiskLimits: p?.canModifyRiskLimits ?? preset.canModifyRiskLimits,
      canSwitchLiveMode: p?.canSwitchLiveMode ?? preset.canSwitchLiveMode,
      maxLeverageAllowed: p?.maxLeverageAllowed ?? preset.maxLeverageAllowed,
      maxDailyLossUsdt: p?.maxDailyLossUsdt ?? preset.maxDailyLossUsdt,
    });
    const s = selectedAdminUser.subscription;
    setEditSubTier(s?.tier ?? 'free');
    setEditSubStatus(s?.status ?? 'active');
    setEditSubCycle(s?.billingCycle ?? 'monthly');
    setEditSubDays(s?.billingCycle === 'annual' ? 365 : 30);
    setEditSubNote(s?.adminNote ?? '');
  }, [selectedAdminUser]);

  const refreshMonitoring = useCallback(async () => {
    setMonLoading(true);
    setMonError(null);
    const res = await binanceApi.getPlatformMonitoring();
    setMonLoading(false);
    if (!res.ok) {
      setMonError(res.error);
      return;
    }
    setMonitoring(res.data);
  }, []);

  useEffect(() => {
    if (activeTab === 'monitoring' && !monitoring && !monLoading) {
      void refreshMonitoring();
    }
  }, [activeTab, monitoring, monLoading, refreshMonitoring]);

  // Live portfolio payload builder
  const livePortfolioStats = useMemo(() => {
    const realizedTotal = store.tradeHistory
      .filter((t) => t.category !== 'TRANSFER')
      .reduce((acc, t) => acc + t.realizedPnl, 0);
    const kesEquiv = Math.max(0, store.cashUsdt * KES_PER_USDT);
    const summaryObj = {
      capturedAt: new Date().toISOString(),
      mode: store.tradingMode,
      binanceEnv: store.binanceEnv,
      syncedToBinance: store.isAccountSyncedToBinance,
      spot: store.spotHoldings.slice(0, 30).map((h) => ({
        symbol: h.symbol,
        qty: Number(h.quantity.toFixed(6)),
        avgEntry: Number(h.avgEntry.toFixed(4)),
      })),
      futures: store.futuresPositions.slice(0, 25).map((f) => ({
        symbol: f.symbol,
        side: f.side,
        lev: f.leverage,
        margin: Number(f.margin.toFixed(2)),
        entry: Number(f.entryPrice.toFixed(4)),
      })),
      equities: store.stockHoldings.slice(0, 30).map((s) => ({
        symbol: s.symbol,
        qty: Number(s.quantity.toFixed(4)),
        avgEntry: Number(s.avgEntry.toFixed(2)),
      })),
      activeP2pOrders: store.p2pOrders.filter(
        (o) => o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_RELEASE'
      ).length,
    };
    const json = JSON.stringify(summaryObj, null, 2).slice(0, 23_800);
    return {
      totalEquity: Math.max(0, store.metrics.totalEquity),
      availableUsdt: Math.max(0, store.cashUsdt),
      kesWalletBalance: Number(kesEquiv.toFixed(2)),
      unrealizedPnl: store.metrics.unrealizedPnl,
      realizedTotal,
      openFuturesCount: store.futuresPositions.length,
      spotHoldingsCount: store.spotHoldings.length,
      stockHoldingsCount: store.stockHoldings.length,
      p2pOrdersCount: store.p2pOrders.length,
      holdingsSummaryJson: json,
    };
  }, [store]);

  const activeTier: SubscriptionTier = auth.subscription?.tier ?? 'free';
  const activePlan = SUBSCRIPTION_PLANS[activeTier];
  const dayKey = getEatDayKey();

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await auth.saveAccountSettings({
      displayName,
      preferredCurrency,
      timezone,
      experienceLevel,
      country,
      phone,
      mpesaAlias,
      markOnboardingComplete: true,
    });
    if (ok) {
      store.setDisplayCurrency(preferredCurrency);
      showNotice('ok', 'Account profile and isolated private contact details saved to Cloud Firestore.');
    }
  };

  const handleSavePortfolioSnapshot = async () => {
    const ok = await auth.savePortfolioSnapshot({
      label: snapshotLabel,
      tradingMode: store.tradingMode,
      displayCurrency: store.displayCurrency,
      totalEquityUsdt: livePortfolioStats.totalEquity,
      availableUsdt: livePortfolioStats.availableUsdt,
      kesWalletBalance: livePortfolioStats.kesWalletBalance,
      unrealizedPnlUsdt: livePortfolioStats.unrealizedPnl,
      realizedPnlTotalUsdt: livePortfolioStats.realizedTotal,
      openFuturesCount: livePortfolioStats.openFuturesCount,
      spotHoldingsCount: livePortfolioStats.spotHoldingsCount,
      stockHoldingsCount: livePortfolioStats.stockHoldingsCount,
      p2pOrdersCount: livePortfolioStats.p2pOrdersCount,
      holdingsSummaryJson: livePortfolioStats.holdingsSummaryJson,
    });
    if (ok) {
      showNotice('ok', `Cloud portfolio snapshot "${snapshotLabel}" synced to your private UID vault.`);
    }
  };

  const handleSyncWorkspaceRecords = async () => {
    const qRes = await auth.consumeUsageQuota('cloudSyncs');
    if (!qRes.allowed) {
      showNotice('warn', qRes.reason ?? 'Daily cloud sync quota reached.');
      return;
    }
    const wl = store.favorites.slice(0, 15).map((sym) => ({
      symbol: sym,
      market: (store.stockMap.has(sym)
        ? store.stockMap.get(sym)?.market === 'NSE'
          ? 'NSE'
          : store.stockMap.get(sym)?.assetType === 'ETF'
            ? 'ETF'
            : 'US_STOCK'
        : 'CRYPTO') as 'CRYPTO' | 'US_STOCK' | 'ETF' | 'NSE' | 'FUTURES',
      note: 'Synced from Launch Console',
    }));
    const res = await auth.syncWorkspaceToCloud({
      trades: store.tradeHistory,
      journalEntries: store.journalEntries,
      watchlistSymbols: wl,
    });
    if (res) {
      const total = res.tradesAdded + res.journalAdded + res.watchlistAdded;
      showNotice(
        'ok',
        total > 0
          ? `Synced ${res.tradesAdded} trade(s), ${res.journalAdded} journal entry(ies), and ${res.watchlistAdded} watchlist item(s).`
          : 'All recent trades, journal entries, and watchlist items are already up to date in the cloud.'
      );
    }
  };

  const handleExportPortfolioBackup = async () => {
    const qRes = await auth.consumeUsageQuota('reportExports');
    if (!qRes.allowed) {
      showNotice('warn', qRes.reason ?? 'Daily report export quota reached.');
      return;
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      accountUid: auth.user?.uid ?? 'guest-local',
      displayName: auth.profile?.displayName ?? 'Local Guest',
      tier: activeTier,
      liveWorkspace: {
        ...livePortfolioStats,
        holdingsSummary: JSON.parse(livePortfolioStats.holdingsSummaryJson || '{}'),
      },
      lastCloudSnapshot: auth.portfolioSnapshot ?? null,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `portfolio-backup-${dayKey}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (auth.user) {
      void auth.appendAuditLog('EXPORT', 'ok', 'PORTFOLIO_BACKUP_EXPORTED', `Exported JSON portfolio backup (${dayKey}).`);
    }
    showNotice('ok', `Downloaded portfolio-backup-${dayKey}.json.`);
  };

  const handleRequestUpgrade = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await auth.requestSubscriptionUpgrade({
      requestedTier: reqTier,
      billingCycle,
      paymentMethod: payMethod,
      paymentRef: payRef,
    });
    if (ok) {
      setPayRef('');
      showNotice(
        'ok',
        `Upgrade request for ${SUBSCRIPTION_PLANS[reqTier].name} submitted for admin verification.`
      );
    }
  };

  const handleExportAuditCsv = async () => {
    const qRes = await auth.consumeUsageQuota('reportExports');
    if (!qRes.allowed) {
      showNotice('warn', qRes.reason ?? 'Daily report export quota reached.');
      return;
    }
    downloadCsv(
      `security-audit-log-${dayKey}.csv`,
      ['Timestamp (EAT)', 'Category', 'Severity', 'Action', 'Summary', 'Actor UID'],
      filteredAuditLogs.map((l) => [
        formatEatDateTime(l.createdAtMs),
        l.category,
        l.severity.toUpperCase(),
        l.action,
        l.summary,
        l.actorUid,
      ])
    );
    if (auth.user) {
      void auth.appendAuditLog('EXPORT', 'ok', 'AUDIT_LOG_CSV_EXPORTED', `Exported ${filteredAuditLogs.length} security audit record(s).`);
    }
    showNotice('ok', `Exported ${filteredAuditLogs.length} audit log record(s) to CSV.`);
  };

  const filteredAuditLogs = useMemo(() => {
    return auth.auditLogs.filter((l) => {
      if (auditCat !== 'ALL' && l.category !== auditCat) return false;
      if (auditSev !== 'ALL' && l.severity !== auditSev) return false;
      return true;
    });
  }, [auth.auditLogs, auditCat, auditSev]);

  const filteredAdminUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return adminUsers.filter((u) => {
      if (roleFilter !== 'ALL' && u.profile.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.profile.displayName.toLowerCase().includes(q) ||
        u.profile.uid.toLowerCase().includes(q) ||
        (u.subscription?.tier ?? 'free').includes(q)
      );
    });
  }, [adminUsers, userSearch, roleFilter]);

  const pendingUpgradeUsers = useMemo(
    () =>
      adminUsers.filter(
        (u) =>
          u.subscription?.billingStatus === 'pending_review' &&
          (u.subscription.requestedTier === 'pro' || u.subscription.requestedTier === 'institutional')
      ),
    [adminUsers]
  );

  const usageChartData = useMemo(
    () =>
      USAGE_METRIC_META.map((m) => {
        const used = auth.todayUsage[m.key] ?? 0;
        const limit = Math.max(1, auth.dailyLimits[m.key] ?? 1);
        const pct = Math.min(100, Math.round((used / limit) * 100));
        return {
          name: m.shortLabel,
          pct,
          used,
          limit: auth.dailyLimits[m.key] ?? 0,
          color: pct >= 100 ? '#F6465D' : pct >= 80 ? '#F0B90B' : m.accent,
        };
      }),
    [auth.todayUsage, auth.dailyLimits]
  );

  const snapshotEquityDelta = auth.portfolioSnapshot
    ? livePortfolioStats.totalEquity - auth.portfolioSnapshot.totalEquityUsdt
    : null;

  return (
    <div className="space-y-5">
      {/* Header Strip */}
      <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span className="px-2 py-0.5 rounded-sm border border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B] font-semibold uppercase tracking-wide">
                PHASE 06 · PUBLIC LAUNCH
              </span>
              <span className={`px-2 py-0.5 rounded-sm border font-semibold uppercase ${activePlan.badgeClass}`}>
                {activePlan.name} Plan
              </span>
              {auth.isAdmin && (
                <span className="px-2 py-0.5 rounded-sm border border-[#A78BFA]/45 bg-[#A78BFA]/15 text-[#DDD6FE] font-semibold uppercase">
                  Verified Admin
                </span>
              )}
              <span className="text-[#848E9C] tabular-nums">EAT Day: {dayKey}</span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#F8FAFC] flex items-center gap-2.5">
              <Rocket className="w-5 h-5 text-[#F0B90B] shrink-0" />
              <span>Public Launch &amp; Admin Console</span>
            </h1>
            <p className="text-xs sm:text-[13px] text-[#848E9C] max-w-3xl">
              Multi-user registration, isolated cloud portfolios, non-escalatable subscription management,
              RBAC admin governance, monotonic daily usage limits, and live security monitoring.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {auth.user ? (
              <>
                <button
                  type="button"
                  onClick={() => void auth.signInWithGoogle()}
                  disabled={auth.isSigningIn}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.05] text-xs font-medium text-[#EAECEF] cursor-pointer disabled:opacity-60"
                >
                  <UserPlus className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span>Switch Account</span>
                </button>
                <button
                  type="button"
                  onClick={() => void auth.signOutUser()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-[#F6465D]/10 hover:border-[#F6465D]/40 text-xs font-medium text-[#CBD5E1] hover:text-[#FDA4AF] cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void auth.signInWithGoogle()}
                disabled={auth.isSigningIn}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#10B981] text-[#06070A] text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{auth.isSigningIn ? 'Signing in…' : 'Sign In / Register with Google'}</span>
              </button>
            )}
          </div>
        </div>

        {/* 6 Deliverable Tabs */}
        <div className="mt-5 pt-4 border-t border-white/[0.06] flex flex-wrap gap-1.5">
          {TABS.map((t) => {
            const active = activeTab === t.id;
            const showPending = t.id === 'admin' && pendingUpgradeUsers.length > 0;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-[#F0B90B]/50 bg-[#F0B90B]/12 text-[#FEF3C7]'
                    : 'border-white/[0.07] bg-[#080A0F] text-[#848E9C] hover:text-[#EAECEF] hover:border-white/[0.14]'
                }`}
              >
                <span className="font-mono text-[10px] text-[#6E7785]">{t.num}</span>
                {t.icon}
                <span>{t.label}</span>
                {showPending && (
                  <span className="px-1.5 py-0.2 rounded-sm bg-[#F0B90B] text-[#06070A] font-mono text-[10px] font-bold tabular-nums">
                    {pendingUpgradeUsers.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Inline Feedback / Auth Errors */}
      {(notice || auth.authError) && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${
            auth.authError || notice?.tone === 'err'
              ? 'border-[#F6465D]/40 bg-[#1A0B0F] text-[#FECDD3]'
              : notice?.tone === 'warn'
                ? 'border-[#F0B90B]/40 bg-[#181308] text-[#FEF3C7]'
                : 'border-[#0ECB81]/40 bg-[#0A1D15] text-[#D1FAE5]'
          }`}
        >
          <span>{auth.authError ?? notice?.text}</span>
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              auth.clearAuthError();
            }}
            aria-label="Dismiss notification"
            className="text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: MULTI-USER REGISTRATION & ACCOUNTS                             */}
      {/* ===================================================================== */}
      {activeTab === 'accounts' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-7 space-y-4">
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.06]">
                <div>
                  <h2 className="text-sm font-semibold text-[#F8FAFC]">
                    Multi-User Registration &amp; Account Profile
                  </h2>
                  <p className="text-xs text-[#848E9C] mt-0.5">
                    Verified Google authentication with automatic per-user onboarding and split PII storage.
                  </p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-sm border font-mono text-[10px] uppercase ${
                    auth.launchConfig.registrationOpen
                      ? 'border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#0ECB81]'
                      : 'border-[#F6465D]/40 bg-[#F6465D]/12 text-[#F6465D]'
                  }`}
                >
                  Registration: {auth.launchConfig.registrationOpen ? 'Open' : 'Paused'}
                </span>
              </div>

              {!auth.user ? (
                <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-6 space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="p-2.5 rounded-lg border border-[#0ECB81]/30 bg-[#0ECB81]/10 text-[#0ECB81] shrink-0">
                      <UserPlus className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-[#F8FAFC]">
                        Create or access your isolated trading account
                      </div>
                      <p className="text-xs text-[#848E9C] leading-relaxed">
                        First-time Google sign-in atomically provisions your public preferences
                        (<code className="font-mono text-[#CBD5E1]">/users/&#123;uid&#125;</code>), private contact vault
                        (<code className="font-mono text-[#CBD5E1]">/private/info</code>), RBAC permission record,
                        Starter subscription tier, and immutable registration audit event.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                    <div className="p-3 rounded-lg border border-white/[0.06] bg-[#0B0E13]">
                      <div className="font-mono text-[#0ECB81] font-semibold">STEP 01</div>
                      <div className="text-[#EAECEF] font-medium mt-0.5">Verified Google Sign-In</div>
                      <div className="text-[#6E7785] mt-0.5">Zero passwords stored on disk</div>
                    </div>
                    <div className="p-3 rounded-lg border border-white/[0.06] bg-[#0B0E13]">
                      <div className="font-mono text-[#38BDF8] font-semibold">STEP 02</div>
                      <div className="text-[#EAECEF] font-medium mt-0.5">Atomic UID Isolation</div>
                      <div className="text-[#6E7785] mt-0.5">Dedicated portfolio, journal &amp; quotas</div>
                    </div>
                    <div className="p-3 rounded-lg border border-white/[0.06] bg-[#0B0E13]">
                      <div className="font-mono text-[#F0B90B] font-semibold">STEP 03</div>
                      <div className="text-[#EAECEF] font-medium mt-0.5">Configure Currency &amp; EAT</div>
                      <div className="text-[#6E7785] mt-0.5">Optional private M-Pesa alias</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void auth.signInWithGoogle()}
                    disabled={auth.isSigningIn}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>{auth.isSigningIn ? 'Opening Google Sign-In…' : 'Continue with Google'}</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSaveProfile} className="space-y-4">
                  {/* Account Identity Summary */}
                  <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {auth.profile?.photoUrl && auth.profile.photoUrl.startsWith('https://') ? (
                        <img
                          src={auth.profile.photoUrl}
                          alt={auth.profile.displayName}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded-md object-cover border border-white/[0.1] shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-md border border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#0ECB81] font-mono text-sm font-bold flex items-center justify-center shrink-0">
                          {(auth.profile?.displayName || 'TR').slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#F8FAFC] truncate">
                          {auth.profile?.displayName}
                        </div>
                        <div className="text-[11px] font-mono text-[#848E9C] truncate">
                          {auth.privateInfo?.email || auth.user.email} · UID {auth.user.uid.slice(0, 12)}…
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-[10px] font-mono uppercase">
                      <span
                        className={`px-2 py-0.5 rounded-sm border ${
                          ROLE_LABELS[auth.profile?.role ?? 'trader'].badgeClass
                        }`}
                      >
                        {auth.profile?.role ?? 'trader'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-sm border ${
                          auth.profile?.accountStatus === 'active'
                            ? 'border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#0ECB81]'
                            : auth.profile?.accountStatus === 'restricted'
                              ? 'border-[#F0B90B]/40 bg-[#F0B90B]/10 text-[#F0B90B]'
                              : 'border-[#F6465D]/40 bg-[#F6465D]/10 text-[#F6465D]'
                        }`}
                      >
                        {auth.profile?.accountStatus ?? 'active'}
                      </span>
                    </div>
                  </div>

                  {/* Operational Profile Fields (Non-PII) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="space-y-1 text-xs">
                      <span className="text-[#9DA7B5]">Display Name</span>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        maxLength={80}
                        required
                        className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC] text-xs focus:outline-none focus:border-[#F0B90B]/60"
                      />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-[#9DA7B5]">Preferred Display Currency</span>
                      <select
                        value={preferredCurrency}
                        onChange={(e) => setPreferredCurrency(e.target.value as DisplayCurrency)}
                        className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC] text-xs focus:outline-none focus:border-[#F0B90B]/60"
                      >
                        <option value="KES">KES — Kenyan Shilling (KSh)</option>
                        <option value="USDT">USDT — Tether</option>
                        <option value="USD">USD — US Dollar ($)</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-[#9DA7B5]">Timezone</span>
                      <select
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC] text-xs focus:outline-none focus:border-[#F0B90B]/60"
                      >
                        <option value="Africa/Nairobi">Africa/Nairobi (EAT, UTC+3)</option>
                        <option value="UTC">UTC (Universal Coordinated)</option>
                        <option value="Europe/London">Europe/London (GMT/BST)</option>
                        <option value="America/New_York">America/New_York (EST/EDT)</option>
                        <option value="Africa/Lagos">Africa/Lagos (WAT, UTC+1)</option>
                        <option value="Africa/Johannesburg">Africa/Johannesburg (SAST, UTC+2)</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-[#9DA7B5]">Experience Level</span>
                      <select
                        value={experienceLevel}
                        onChange={(e) => setExperienceLevel(e.target.value as ExperienceLevel)}
                        className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC] text-xs focus:outline-none focus:border-[#F0B90B]/60"
                      >
                        <option value="beginner">Beginner</option>
                        <option value="intermediate">Intermediate</option>
                        <option value="advanced">Advanced</option>
                        <option value="institutional">Institutional</option>
                      </select>
                    </label>
                  </div>

                  {/* Isolated Private PII Vault */}
                  <div className="pt-3 border-t border-white/[0.06] space-y-3">
                    <div className="flex items-center gap-2 text-xs text-[#CBD5E1]">
                      <Lock className="w-3.5 h-3.5 text-[#0ECB81]" />
                      <span className="font-medium">Isolated Private Contact Vault</span>
                      <span className="text-[10px] font-mono text-[#6E7785]">
                        /users/&#123;uid&#125;/private/info · Owner &amp; Admin get-only
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="space-y-1 text-xs">
                        <span className="text-[#9DA7B5]">Country</span>
                        <input
                          type="text"
                          value={country}
                          onChange={(e) => setCountry(e.target.value)}
                          maxLength={64}
                          className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC] text-xs focus:outline-none focus:border-[#0ECB81]/60"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-[#9DA7B5]">Phone (Optional)</span>
                        <input
                          type="text"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+254 7XX XXX XXX"
                          maxLength={32}
                          className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC] text-xs focus:outline-none focus:border-[#0ECB81]/60"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-[#9DA7B5]">M-Pesa Alias (Optional)</span>
                        <input
                          type="text"
                          value={mpesaAlias}
                          onChange={(e) => setMpesaAlias(e.target.value)}
                          placeholder="Desk Till / Name"
                          maxLength={64}
                          className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC] text-xs focus:outline-none focus:border-[#0ECB81]/60"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <span className="text-[11px] font-mono text-[#6E7785]">
                      Registered: {formatEatDateTime(auth.profile?.createdAtMs ?? 0)} EAT
                    </span>
                    <button
                      type="submit"
                      disabled={auth.isSyncing}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>{auth.isSyncing ? 'Saving…' : 'Save Registration Profile'}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>

          {/* Right Column: RBAC Capability Matrix + Isolation Architecture */}
          <div className="xl:col-span-5 space-y-4">
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#F8FAFC]">Active RBAC Permissions</h3>
                <span className="text-[10px] font-mono uppercase text-[#A78BFA]">
                  {auth.profile ? ROLE_LABELS[auth.profile.role].label : 'Guest Sandbox'}
                </span>
              </div>
              <p className="text-xs text-[#848E9C]">
                {auth.profile
                  ? ROLE_LABELS[auth.profile.role].desc
                  : 'Sign in with Google to activate cloud RBAC enforcement and saved settings.'}
              </p>
              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                {[
                  { label: 'Spot Trading', ok: auth.permissions?.canTradeSpot ?? true },
                  { label: 'Futures Trading', ok: auth.permissions?.canTradeFutures ?? true },
                  { label: 'bStocks & NSE', ok: auth.permissions?.canTradeStocks ?? true },
                  { label: 'P2P Intelligence', ok: auth.permissions?.canTradeP2p ?? true },
                  { label: 'AI Research Lab', ok: auth.permissions?.canUseAiSignals ?? true },
                  { label: 'CSV / Memo Exports', ok: auth.permissions?.canExportReports ?? true },
                  { label: 'Edit Risk Limits', ok: auth.permissions?.canModifyRiskLimits ?? false },
                  { label: 'Live Mainnet Switch', ok: auth.permissions?.canSwitchLiveMode ?? false },
                ].map((cap) => (
                  <div
                    key={cap.label}
                    className="flex items-center justify-between px-2.5 py-2 rounded-md border border-white/[0.06] bg-[#080A0F]"
                  >
                    <span className="text-[#CBD5E1] text-[11px]">{cap.label}</span>
                    {cap.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#0ECB81] shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-[#6E7785] shrink-0" />
                    )}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.06] font-mono tabular-nums text-xs">
                <div className="p-2.5 rounded-md border border-white/[0.06] bg-[#080A0F]">
                  <div className="text-[10px] text-[#6E7785] uppercase">Max Leverage Cap</div>
                  <div className="text-sm font-semibold text-[#F8FAFC] mt-0.5">
                    {auth.permissions?.maxLeverageAllowed ?? 10}×
                  </div>
                </div>
                <div className="p-2.5 rounded-md border border-white/[0.06] bg-[#080A0F]">
                  <div className="text-[10px] text-[#6E7785] uppercase">Daily Loss Limit</div>
                  <div className="text-sm font-semibold text-[#F8FAFC] mt-0.5">
                    ${(auth.permissions?.maxDailyLossUsdt ?? 2500).toLocaleString()}
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
                <KeyRound className="w-4 h-4 text-[#38BDF8]" />
                <span>Multi-Tenant Data Isolation</span>
              </div>
              <ul className="space-y-1.5 text-[11px] text-[#848E9C] leading-relaxed">
                <li>• Every user receives a private namespace under <code className="font-mono text-[#CBD5E1]">/users/&#123;uid&#125;/*</code>.</li>
                <li>• Cross-user reads &amp; writes are rejected by Firestore rules by default.</li>
                <li>• Standard accounts cannot self-assign admin roles, lift leverage ceilings, or bypass suspended status.</li>
                <li>• Use <strong className="text-[#EAECEF]">Switch Account</strong> above to test onboarding with another Google account.</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: USER-SPECIFIC CLOUD PORTFOLIO                                  */}
      {/* ===================================================================== */}
      {activeTab === 'portfolio' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 font-mono tabular-nums">
              <div className="font-sans text-[11px] text-[#848E9C]">Live Workspace Equity</div>
              <div className="text-lg font-bold text-[#F8FAFC] mt-1">
                {formatMoney(livePortfolioStats.totalEquity, store.displayCurrency, {
                  hide: store.hideBalances,
                })}
              </div>
              <div className="text-[11px] text-[#6E7785] mt-1">
                Available: {formatMoney(livePortfolioStats.availableUsdt, store.displayCurrency, { hide: store.hideBalances })}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 font-mono tabular-nums">
              <div className="font-sans text-[11px] text-[#848E9C]">Last Cloud Snapshot</div>
              <div className="text-lg font-bold text-[#38BDF8] mt-1">
                {auth.portfolioSnapshot
                  ? formatMoney(auth.portfolioSnapshot.totalEquityUsdt, store.displayCurrency, {
                      hide: store.hideBalances,
                    })
                  : 'Not Saved'}
              </div>
              <div className="text-[11px] text-[#6E7785] mt-1">
                {auth.portfolioSnapshot
                  ? `v${auth.portfolioSnapshot.snapshotVersion} · ${formatEatDateTime(auth.portfolioSnapshot.updatedAtMs)}`
                  : 'Save below to initialize vault'}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 font-mono tabular-nums">
              <div className="font-sans text-[11px] text-[#848E9C]">Delta vs Cloud Snapshot</div>
              <div
                className={`text-lg font-bold mt-1 ${
                  snapshotEquityDelta === null
                    ? 'text-[#6E7785]'
                    : snapshotEquityDelta >= 0
                      ? 'text-[#0ECB81]'
                      : 'text-[#F6465D]'
                }`}
              >
                {snapshotEquityDelta === null
                  ? '—'
                  : formatMoney(snapshotEquityDelta, store.displayCurrency, {
                      signed: true,
                      hide: store.hideBalances,
                    })}
              </div>
              <div className="text-[11px] text-[#6E7785] mt-1">
                Unrealized: {formatMoney(livePortfolioStats.unrealizedPnl, store.displayCurrency, { signed: true, hide: store.hideBalances })}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 font-mono tabular-nums">
              <div className="font-sans text-[11px] text-[#848E9C]">Synced Cloud Records</div>
              <div className="text-lg font-bold text-[#0ECB81] mt-1">
                {auth.syncCounts.trades + auth.syncCounts.journal + auth.syncCounts.watchlists}
              </div>
              <div className="text-[11px] text-[#6E7785] mt-1">
                {auth.syncCounts.trades}T · {auth.syncCounts.journal}J · {auth.syncCounts.watchlists}W
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
                <div>
                  <h2 className="text-sm font-semibold text-[#F8FAFC]">
                    Per-User Cloud Portfolio Vault
                  </h2>
                  <p className="text-xs text-[#848E9C] mt-0.5">
                    Path: <code className="font-mono text-[#CBD5E1]">/users/{auth.user ? auth.user.uid.slice(0, 10) + '…' : '{uid}'}/portfolio/snapshot</code> (24 KB schema cap)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onJumpToModule('finance')}
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-[#F0B90B] hover:underline cursor-pointer"
                >
                  <span>Open Finance Manager</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={snapshotLabel}
                  onChange={(e) => setSnapshotLabel(e.target.value)}
                  maxLength={80}
                  placeholder="Snapshot label (e.g. End of Week Desk Backup)"
                  className="flex-1 px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
                />
                <button
                  type="button"
                  onClick={() => void handleSavePortfolioSnapshot()}
                  disabled={!auth.user || auth.isSyncing}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#10B981] text-[#06070A] text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  <span>{auth.isSyncing ? 'Syncing…' : 'Save Portfolio Snapshot'}</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleSyncWorkspaceRecords()}
                  disabled={!auth.user || auth.isSyncing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.05] text-xs text-[#EAECEF] cursor-pointer disabled:opacity-50"
                >
                  <Cloud className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span>Sync Trades, Journal &amp; Watchlist</span>
                </button>
                <button
                  type="button"
                  onClick={() => void auth.loadPortfolioSnapshot()}
                  disabled={!auth.user || auth.isSyncing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.05] text-xs text-[#EAECEF] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#848E9C]" />
                  <span>Reload From Cloud</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportPortfolioBackup()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.05] text-xs text-[#EAECEF] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#F0B90B]" />
                  <span>Export Backup (.json)</span>
                </button>
              </div>

              {!auth.user && (
                <div className="rounded-lg border border-[#F0B90B]/30 bg-[#181308] px-3.5 py-2.5 text-xs text-[#FEF3C7]">
                  Sign in with Google to save your isolated portfolio snapshot to Firestore. Local JSON export works anytime.
                </div>
              )}

              {/* Live vs Saved Position Counts Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono tabular-nums">
                  <thead>
                    <tr className="border-b border-white/[0.07] text-[10px] text-[#6E7785] uppercase">
                      <th className="py-2 text-left font-sans">Portfolio Slice</th>
                      <th className="py-2 text-right">Live Local</th>
                      <th className="py-2 text-right">Cloud Snapshot</th>
                      <th className="py-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {[
                      {
                        label: 'Open Futures Positions',
                        live: livePortfolioStats.openFuturesCount,
                        cloud: auth.portfolioSnapshot?.openFuturesCount ?? null,
                      },
                      {
                        label: 'Spot Crypto Holdings',
                        live: livePortfolioStats.spotHoldingsCount,
                        cloud: auth.portfolioSnapshot?.spotHoldingsCount ?? null,
                      },
                      {
                        label: 'Equities / bStocks / NSE',
                        live: livePortfolioStats.stockHoldingsCount,
                        cloud: auth.portfolioSnapshot?.stockHoldingsCount ?? null,
                      },
                      {
                        label: 'P2P Orders Recorded',
                        live: livePortfolioStats.p2pOrdersCount,
                        cloud: auth.portfolioSnapshot?.p2pOrdersCount ?? null,
                      },
                    ].map((row) => {
                      const synced = row.cloud !== null && row.cloud === row.live;
                      return (
                        <tr key={row.label}>
                          <td className="py-2 font-sans text-[#CBD5E1]">{row.label}</td>
                          <td className="py-2 text-right text-[#F8FAFC]">{row.live}</td>
                          <td className="py-2 text-right text-[#9DA7B5]">
                            {row.cloud === null ? '—' : row.cloud}
                          </td>
                          <td className="py-2 text-right">
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded-sm border ${
                                row.cloud === null
                                  ? 'border-white/[0.08] text-[#6E7785]'
                                  : synced
                                    ? 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#0ECB81]'
                                    : 'border-[#F0B90B]/35 bg-[#F0B90B]/10 text-[#F0B90B]'
                              }`}
                            >
                              {row.cloud === null ? 'UNSAVED' : synced ? 'IN SYNC' : 'PENDING'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Right: Holdings JSON Preview */}
            <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#F8FAFC]">Holdings Payload Inspector</h3>
                <button
                  type="button"
                  onClick={() => setShowRawJson((v) => !v)}
                  className="text-[11px] font-mono text-[#38BDF8] hover:underline cursor-pointer"
                >
                  {showRawJson ? 'Show Saved Cloud' : 'Show Live Draft'}
                </button>
              </div>
              <div className="text-[11px] font-mono text-[#6E7785] flex items-center justify-between">
                <span>{showRawJson ? 'Live workspace payload' : 'Saved Firestore snapshot'}</span>
                <span className="tabular-nums">
                  {(showRawJson
                    ? livePortfolioStats.holdingsSummaryJson.length
                    : (auth.portfolioSnapshot?.holdingsSummaryJson.length ?? 0)
                  ).toLocaleString()}{' '}
                  / 24,000 chars
                </span>
              </div>
              <pre className="p-3 rounded-lg border border-white/[0.07] bg-[#06070A] text-[11px] font-mono text-[#CBD5E1] overflow-auto max-h-72 leading-relaxed">
                {showRawJson
                  ? livePortfolioStats.holdingsSummaryJson
                  : auth.portfolioSnapshot?.holdingsSummaryJson || '// No cloud portfolio snapshot saved yet.'}
              </pre>
              <div className="text-[11px] text-[#848E9C] leading-relaxed">
                Binance-only execution policy active: live synced balances reflect Binance{' '}
                <strong className="text-[#EAECEF]">{store.binanceEnv.toUpperCase()}</strong> plus your
                personal Demo equities &amp; P2P ledger.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: SUBSCRIPTION MANAGEMENT                                        */}
      {/* ===================================================================== */}
      {activeTab === 'subscriptions' && (
        <div className="space-y-4">
          {/* Active Subscription Status Banner */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Crown className="w-4 h-4 text-[#F0B90B]" />
                <span className="font-semibold text-[#F8FAFC]">Current Plan: {activePlan.name}</span>
                <span className="px-1.5 py-0.5 rounded-sm border border-[#0ECB81]/35 bg-[#0ECB81]/10 font-mono text-[10px] uppercase text-[#0ECB81]">
                  {auth.subscription?.status ?? 'active'}
                </span>
                {auth.subscription?.billingStatus === 'pending_review' && (
                  <span className="px-1.5 py-0.5 rounded-sm border border-[#F0B90B]/40 bg-[#F0B90B]/12 font-mono text-[10px] uppercase text-[#FCD34D]">
                    Upgrade Pending: {auth.subscription.requestedTier} ({auth.subscription.paymentMethod} · {auth.subscription.paymentRef})
                  </span>
                )}
                {auth.subscription?.billingStatus === 'rejected' && (
                  <span className="px-1.5 py-0.5 rounded-sm border border-[#F6465D]/40 bg-[#F6465D]/12 font-mono text-[10px] uppercase text-[#FDA4AF]">
                    Last Request Rejected
                  </span>
                )}
              </div>
              <div className="text-[11px] font-mono text-[#848E9C] tabular-nums">
                {auth.subscription?.expiresAtMs && auth.subscription.expiresAtMs > 0
                  ? `Valid until ${formatEatDateTime(auth.subscription.expiresAtMs)} EAT · Cycle: ${auth.subscription.billingCycle}`
                  : 'No expiration · Upgrade requests are verified and activated by workspace admins.'}
              </div>
              {auth.subscription?.adminNote && (
                <div className="text-[11px] text-[#CBD5E1]">
                  Admin note: <span className="text-[#FCD34D]">{auth.subscription.adminNote}</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Billing Cycle Toggle */}
              <div className="inline-flex rounded-lg border border-white/[0.09] bg-[#080A0F] p-0.5 text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => setBillingCycle('monthly')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    billingCycle === 'monthly'
                      ? 'bg-white/[0.12] text-[#F8FAFC] font-semibold'
                      : 'text-[#848E9C]'
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle('annual')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    billingCycle === 'annual'
                      ? 'bg-[#0ECB81]/20 text-[#0ECB81] font-semibold'
                      : 'text-[#848E9C]'
                  }`}
                >
                  Annual (-20%)
                </button>
              </div>

              {auth.user && auth.subscription?.billingStatus === 'pending_review' && (
                <button
                  type="button"
                  onClick={() => void auth.cancelOrDowngradeSubscription('cancel_request')}
                  disabled={auth.isSyncing}
                  className="px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#080A0F] hover:bg-white/[0.05] text-xs text-[#CBD5E1] cursor-pointer"
                >
                  Cancel Request
                </button>
              )}

              {auth.user && activeTier !== 'free' && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void auth.cancelOrDowngradeSubscription(
                        'toggle_renew',
                        !auth.subscription?.autoRenew
                      )
                    }
                    disabled={auth.isSyncing}
                    className="px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#080A0F] text-xs text-[#CBD5E1] cursor-pointer"
                  >
                    Auto-Renew: {auth.subscription?.autoRenew ? 'ON' : 'OFF'}
                  </button>
                  {confirmDowngrade ? (
                    <button
                      type="button"
                      onClick={async () => {
                        setConfirmDowngrade(false);
                        const ok = await auth.cancelOrDowngradeSubscription('downgrade_free');
                        if (ok) showNotice('warn', 'Downgraded to Starter (Free) tier.');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#F6465D] text-[#06070A] text-xs font-semibold cursor-pointer"
                    >
                      Confirm Downgrade
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDowngrade(true);
                        window.setTimeout(() => setConfirmDowngrade(false), 4000);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#F6465D]/35 text-[#FDA4AF] text-xs cursor-pointer"
                    >
                      Downgrade to Starter
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* 3 Plan Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {(['free', 'pro', 'institutional'] as SubscriptionTier[]).map((tierId) => {
              const plan = SUBSCRIPTION_PLANS[tierId];
              const isCurrent = activeTier === tierId;
              const priceUsd =
                billingCycle === 'annual' ? plan.priceUsdAnnualMonthly : plan.priceUsdMonthly;
              const priceKes = Math.round(priceUsd * KES_PER_USDT);
              const aiDaily =
                tierId === 'institutional'
                  ? auth.launchConfig.instAiDaily
                  : tierId === 'pro'
                    ? auth.launchConfig.proAiDaily
                    : auth.launchConfig.freeAiDaily;
              const p2pDaily =
                tierId === 'institutional'
                  ? auth.launchConfig.instP2pDaily
                  : tierId === 'pro'
                    ? auth.launchConfig.proP2pDaily
                    : auth.launchConfig.freeP2pDaily;
              const ordDaily =
                tierId === 'institutional'
                  ? auth.launchConfig.instOrdersDaily
                  : tierId === 'pro'
                    ? auth.launchConfig.proOrdersDaily
                    : auth.launchConfig.freeOrdersDaily;

              return (
                <div
                  key={tierId}
                  className={`rounded-xl border p-5 flex flex-col justify-between gap-4 ${
                    isCurrent
                      ? 'border-[#F0B90B]/55 bg-[#0E1117]'
                      : 'border-white/[0.07] bg-[#0B0E13]'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded-sm border font-mono text-[10px] uppercase font-semibold ${plan.badgeClass}`}
                        >
                          {tierId}
                        </span>
                        <h3 className="text-base font-bold text-[#F8FAFC] mt-2">{plan.name}</h3>
                        <p className="text-xs text-[#848E9C] mt-0.5">{plan.tagline}</p>
                      </div>
                      {isCurrent && (
                        <span className="px-2 py-0.5 rounded-sm bg-[#0ECB81]/15 border border-[#0ECB81]/40 font-mono text-[10px] text-[#0ECB81] uppercase">
                          Active
                        </span>
                      )}
                    </div>

                    <div className="font-mono tabular-nums pt-2 border-t border-white/[0.06]">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-2xl font-bold text-[#F8FAFC]">${priceUsd}</span>
                        <span className="text-xs text-[#6E7785]">/ month</span>
                      </div>
                      <div className="text-[11px] text-[#848E9C] mt-0.5">
                        {priceUsd === 0
                          ? 'Free forever · Demo sandbox'
                          : `≈ KSh ${priceKes.toLocaleString()} / mo${billingCycle === 'annual' ? ' (billed annually)' : ''}`}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 font-mono tabular-nums text-[11px]">
                      <div className="p-2 rounded-md border border-white/[0.06] bg-[#080A0F] text-center">
                        <div className="text-[#38BDF8] font-semibold">{aiDaily}</div>
                        <div className="text-[9px] text-[#6E7785]">AI / day</div>
                      </div>
                      <div className="p-2 rounded-md border border-white/[0.06] bg-[#080A0F] text-center">
                        <div className="text-[#0ECB81] font-semibold">{p2pDaily}</div>
                        <div className="text-[9px] text-[#6E7785]">P2P / day</div>
                      </div>
                      <div className="p-2 rounded-md border border-white/[0.06] bg-[#080A0F] text-center">
                        <div className="text-[#F0B90B] font-semibold">{ordDaily}</div>
                        <div className="text-[9px] text-[#6E7785]">Orders/d</div>
                      </div>
                    </div>

                    <ul className="space-y-1.5 text-xs text-[#CBD5E1]">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#0ECB81] shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    {tierId === 'free' ? (
                      <div className="w-full py-2 text-center rounded-lg border border-white/[0.08] bg-[#080A0F] text-xs font-mono text-[#848E9C]">
                        {isCurrent ? 'Current Baseline Plan' : 'Included Baseline'}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setReqTier(tierId)}
                        className={`w-full py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                          reqTier === tierId
                            ? 'bg-[#F0B90B] text-[#06070A]'
                            : 'border border-white/[0.12] bg-[#080A0F] text-[#EAECEF] hover:border-[#F0B90B]/50'
                        }`}
                      >
                        {isCurrent
                          ? `Selected (${plan.name})`
                          : `Select ${plan.name} for Upgrade`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Honest Settlement-Reference Upgrade Request Form */}
          <form
            onSubmit={handleRequestUpgrade}
            className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
              <div>
                <h3 className="text-sm font-semibold text-[#F8FAFC]">
                  Submit Verified Plan Upgrade Request
                </h3>
                <p className="text-xs text-[#848E9C] mt-0.5">
                  No card charges occur in-browser. Submit your M-Pesa, USDT TXID, or Invoice reference;
                  a verified Admin approves activation inside the Admin Dashboard (enforced by Firestore rules).
                </p>
              </div>
              <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-sm border border-[#38BDF8]/35 bg-[#38BDF8]/10 text-[#7DD3FC]">
                Non-Escalatable Rules
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-[#9DA7B5]">Requested Tier</span>
                <select
                  value={reqTier}
                  onChange={(e) => setReqTier(e.target.value as 'pro' | 'institutional')}
                  className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC]"
                >
                  <option value="pro">Pro Trader (${billingCycle === 'annual' ? 23 : 29}/mo)</option>
                  <option value="institutional">Institutional Desk (${billingCycle === 'annual' ? 79 : 99}/mo)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[#9DA7B5]">Billing Cycle</span>
                <select
                  value={billingCycle}
                  onChange={(e) => setBillingCycle(e.target.value as BillingCycle)}
                  className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC]"
                >
                  <option value="monthly">Monthly (30 days)</option>
                  <option value="annual">Annual (365 days · -20%)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[#9DA7B5]">Payment Rail</span>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as BillingPaymentMethod)}
                  className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC]"
                >
                  <option value="MPESA">M-Pesa Paybill / Till (KSh)</option>
                  <option value="USDT">USDT Transfer (TRC20 / BEP20)</option>
                  <option value="INVOICE">Corporate Desk Invoice</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[#9DA7B5]">Payment / Invoice Reference</span>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  maxLength={96}
                  required
                  placeholder={
                    payMethod === 'MPESA'
                      ? 'e.g. SLK89X2M1P'
                      : payMethod === 'USDT'
                        ? 'TXID hash prefix'
                        : 'INV-2026-0042'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC] font-mono focus:outline-none focus:border-[#F0B90B]/60"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px] font-mono text-[#6E7785] tabular-nums">
                Estimated total:{' '}
                <strong className="text-[#F8FAFC]">
                  $
                  {billingCycle === 'annual'
                    ? SUBSCRIPTION_PLANS[reqTier].priceUsdAnnualMonthly * 12
                    : SUBSCRIPTION_PLANS[reqTier].priceUsdMonthly}
                </strong>{' '}
                (≈ KSh{' '}
                {Math.round(
                  (billingCycle === 'annual'
                    ? SUBSCRIPTION_PLANS[reqTier].priceUsdAnnualMonthly * 12
                    : SUBSCRIPTION_PLANS[reqTier].priceUsdMonthly) * KES_PER_USDT
                ).toLocaleString()}
                )
              </span>
              <button
                type="submit"
                disabled={!auth.user || auth.isSyncing}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>
                  {!auth.user
                    ? 'Sign In to Request Upgrade'
                    : auth.isSyncing
                      ? 'Submitting…'
                      : 'Submit Upgrade Request'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: ADMIN DASHBOARD                                                */}
      {/* ===================================================================== */}
      {activeTab === 'admin' && (
        <div className="space-y-4">
          {!auth.isAdmin ? (
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-8 text-center space-y-3">
              <div className="w-11 h-11 mx-auto rounded-lg border border-[#A78BFA]/35 bg-[#A78BFA]/10 text-[#A78BFA] flex items-center justify-center">
                <Lock className="w-5 h-5" />
              </div>
              <h2 className="text-base font-semibold text-[#F8FAFC]">Administrator Access Required</h2>
              <p className="text-xs text-[#848E9C] max-w-md mx-auto leading-relaxed">
                Your current session is{' '}
                <strong className="text-[#EAECEF]">
                  {auth.user ? `${auth.profile?.role?.toUpperCase() ?? 'TRADER'} (${auth.user.email})` : 'SIGNED OUT'}
                </strong>
                . Global user listings, subscription approvals, quota resets, and launch settings are strictly
                enforced by Cloud Firestore security rules for verified Admins only.
              </p>
              {!auth.user && (
                <button
                  type="button"
                  onClick={() => void auth.signInWithGoogle()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F0B90B] text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign In with Admin Google Account</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Admin KPI Row */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono tabular-nums">
                <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
                  <div className="font-sans text-[11px] text-[#848E9C]">Registered Users</div>
                  <div className="text-xl font-bold text-[#F8FAFC] mt-1">{adminUsers.length}</div>
                  <div className="text-[10px] text-[#6E7785] mt-0.5">Bounded query (max 50)</div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
                  <div className="font-sans text-[11px] text-[#848E9C]">Active / Suspended</div>
                  <div className="text-xl font-bold text-[#0ECB81] mt-1">
                    {adminUsers.filter((u) => u.profile.accountStatus === 'active').length}
                    <span className="text-[#6E7785] mx-1">/</span>
                    <span className="text-[#F6465D]">
                      {adminUsers.filter((u) => u.profile.accountStatus === 'suspended').length}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#6E7785] mt-0.5">
                    {adminUsers.filter((u) => u.profile.accountStatus === 'restricted').length} restricted
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
                  <div className="font-sans text-[11px] text-[#848E9C]">Paid Tiers Active</div>
                  <div className="text-xl font-bold text-[#38BDF8] mt-1">
                    {
                      adminUsers.filter(
                        (u) =>
                          u.subscription?.tier === 'pro' ||
                          u.subscription?.tier === 'institutional'
                      ).length
                    }
                  </div>
                  <div className="text-[10px] text-[#6E7785] mt-0.5">Pro &amp; Institutional</div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
                  <div className="font-sans text-[11px] text-[#848E9C]">Pending Upgrades</div>
                  <div className="text-xl font-bold text-[#F0B90B] mt-1">
                    {pendingUpgradeUsers.length}
                  </div>
                  <div className="text-[10px] text-[#6E7785] mt-0.5">Awaiting verification</div>
                </div>
              </div>

              {/* Pending Upgrade Approval Queue */}
              {pendingUpgradeUsers.length > 0 && (
                <div className="rounded-xl border border-[#F0B90B]/35 bg-[#141108] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-[#FEF3C7] flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-[#F0B90B]" />
                      <span>Pending Subscription Upgrade Queue ({pendingUpgradeUsers.length})</span>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {pendingUpgradeUsers.map((u) => {
                      const targetTier =
                        u.subscription?.requestedTier === 'institutional' ? 'institutional' : 'pro';
                      const cycle = u.subscription?.billingCycle ?? 'monthly';
                      return (
                        <div
                          key={u.profile.uid}
                          className="rounded-lg border border-white/[0.08] bg-[#0B0E13] p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="font-semibold text-[#F8FAFC]">
                              {u.profile.displayName}{' '}
                              <span className="font-mono text-[10px] text-[#F0B90B] uppercase">
                                → {targetTier} ({cycle})
                              </span>
                            </div>
                            <div className="font-mono text-[11px] text-[#848E9C]">
                              {u.subscription?.paymentMethod} · Ref: {u.subscription?.paymentRef} · UID {u.profile.uid.slice(0, 10)}…
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                const ok = await auth.adminUpdateSubscription({
                                  targetUid: u.profile.uid,
                                  tier: targetTier,
                                  status: 'active',
                                  billingStatus: 'approved',
                                  billingCycle: cycle,
                                  autoRenew: true,
                                  adminNote: `Approved ${u.subscription?.paymentMethod} ref ${u.subscription?.paymentRef}`,
                                  durationDays: cycle === 'annual' ? 365 : 30,
                                });
                                if (ok) {
                                  showNotice('ok', `Approved ${u.profile.displayName} for ${targetTier.toUpperCase()}.`);
                                  void loadAdminDirectory();
                                }
                              }}
                              disabled={auth.isSyncing}
                              className="px-3 py-1.5 rounded-md bg-[#0ECB81] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                            >
                              Approve ({cycle === 'annual' ? '365d' : '30d'})
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const ok = await auth.adminUpdateSubscription({
                                  targetUid: u.profile.uid,
                                  tier: u.subscription?.tier ?? 'free',
                                  status: u.subscription?.status ?? 'active',
                                  billingStatus: 'rejected',
                                  billingCycle: cycle,
                                  autoRenew: false,
                                  adminNote: 'Settlement reference could not be verified.',
                                });
                                if (ok) {
                                  showNotice('warn', `Rejected upgrade request for ${u.profile.displayName}.`);
                                  void loadAdminDirectory();
                                }
                              }}
                              disabled={auth.isSyncing}
                              className="px-3 py-1.5 rounded-md border border-[#F6465D]/40 text-[#FDA4AF] text-[11px] cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Directory + Selected User Inspector */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#F8FAFC]">User Directory</h3>
                    <button
                      type="button"
                      onClick={() => void loadAdminDirectory()}
                      disabled={adminLoading}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#080A0F] text-[11px] font-mono text-[#CBD5E1] cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${adminLoading ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder="Search by name, UID, or tier…"
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#080A0F] text-xs text-[#F8FAFC]"
                      />
                    </div>
                    <select
                      value={roleFilter}
                      onChange={(e) => setRoleFilter(e.target.value as 'ALL' | UserRole)}
                      className="px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#080A0F] text-xs text-[#F8FAFC]"
                    >
                      <option value="ALL">All Roles</option>
                      <option value="admin">Admin</option>
                      <option value="manager">Manager</option>
                      <option value="trader">Trader</option>
                      <option value="viewer">Viewer</option>
                    </select>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-white/[0.07] text-[10px] font-mono uppercase text-[#6E7785]">
                          <th className="py-2 text-left">User</th>
                          <th className="py-2 text-left">Role</th>
                          <th className="py-2 text-left">Tier</th>
                          <th className="py-2 text-right">Today AI/P2P</th>
                          <th className="py-2 text-right">Snapshot</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {filteredAdminUsers.map((u) => {
                          const isSel = u.profile.uid === selectedUid;
                          const tier = u.subscription?.tier ?? 'free';
                          return (
                            <tr
                              key={u.profile.uid}
                              onClick={() => setSelectedUid(u.profile.uid)}
                              className={`cursor-pointer transition-colors ${
                                isSel ? 'bg-[#F0B90B]/[0.09]' : 'hover:bg-white/[0.03]'
                              }`}
                            >
                              <td className="py-2.5 pr-2">
                                <div className="font-medium text-[#F8FAFC] truncate max-w-[160px]">
                                  {u.profile.displayName}
                                </div>
                                <div className="font-mono text-[10px] text-[#6E7785]">
                                  {u.profile.uid.slice(0, 10)}… · {u.profile.accountStatus}
                                </div>
                              </td>
                              <td className="py-2.5 pr-2">
                                <span
                                  className={`px-1.5 py-0.5 rounded-sm border font-mono text-[10px] uppercase ${
                                    ROLE_LABELS[u.profile.role].badgeClass
                                  }`}
                                >
                                  {u.profile.role}
                                </span>
                              </td>
                              <td className="py-2.5 pr-2">
                                <span
                                  className={`px-1.5 py-0.5 rounded-sm border font-mono text-[10px] uppercase ${
                                    SUBSCRIPTION_PLANS[tier].badgeClass
                                  }`}
                                >
                                  {tier}
                                </span>
                              </td>
                              <td className="py-2.5 text-right font-mono tabular-nums text-[#CBD5E1]">
                                {u.todayUsage?.aiCalls ?? 0} / {u.todayUsage?.p2pScans ?? 0}
                              </td>
                              <td className="py-2.5 text-right font-mono tabular-nums text-[#9DA7B5]">
                                {u.portfolio
                                  ? `$${u.portfolio.totalEquityUsdt.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
                                  : '—'}
                              </td>
                            </tr>
                          );
                        })}
                        {filteredAdminUsers.length === 0 && (
                          <tr>
                            <td colSpan={5} className="py-6 text-center text-xs text-[#6E7785]">
                              {adminLoading ? 'Loading registered accounts…' : 'No accounts match your filter.'}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Selected User Editor */}
                <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-4">
                  {!selectedAdminUser ? (
                    <div className="py-10 text-center text-xs text-[#6E7785]">
                      Select an account from the directory to manage RBAC, subscription, or daily quotas.
                    </div>
                  ) : (
                    <>
                      <div className="pb-2.5 border-b border-white/[0.06]">
                        <div className="text-sm font-semibold text-[#F8FAFC]">
                          {selectedAdminUser.profile.displayName}
                        </div>
                        <div className="text-[10px] font-mono text-[#6E7785]">
                          UID: {selectedAdminUser.profile.uid}
                        </div>
                      </div>

                      {/* RBAC Section */}
                      <div className="space-y-2.5 text-xs">
                        <div className="font-mono text-[10px] uppercase text-[#A78BFA]">
                          1. Role &amp; Account Status
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={editRole}
                            onChange={(e) => {
                              const nextRole = e.target.value as UserRole;
                              setEditRole(nextRole);
                              const preset = ROLE_PERMISSION_PRESETS[nextRole];
                              setEditPerms({
                                canTradeSpot: preset.canTradeSpot,
                                canTradeFutures: preset.canTradeFutures,
                                canTradeStocks: preset.canTradeStocks,
                                canTradeP2p: preset.canTradeP2p,
                                canUseAiSignals: preset.canUseAiSignals,
                                canExportReports: preset.canExportReports,
                                canModifyRiskLimits: preset.canModifyRiskLimits,
                                canSwitchLiveMode: preset.canSwitchLiveMode,
                                maxLeverageAllowed: preset.maxLeverageAllowed,
                                maxDailyLossUsdt: preset.maxDailyLossUsdt,
                              });
                            }}
                            className="px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC]"
                          >
                            <option value="viewer">Viewer</option>
                            <option value="trader">Trader</option>
                            <option value="manager">Manager</option>
                            <option value="admin">Admin</option>
                          </select>
                          <select
                            value={editStatus}
                            onChange={(e) => setEditStatus(e.target.value as AccountStatus)}
                            className="px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC]"
                          >
                            <option value="active">Active</option>
                            <option value="restricted">Restricted</option>
                            <option value="suspended">Suspended</option>
                          </select>
                        </div>

                        <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
                          <label className="space-y-0.5">
                            <span className="text-[10px] text-[#6E7785]">Max Leverage (×)</span>
                            <input
                              type="number"
                              min={1}
                              max={125}
                              value={editPerms.maxLeverageAllowed}
                              onChange={(e) =>
                                setEditPerms((p) => ({
                                  ...p,
                                  maxLeverageAllowed: Number(e.target.value) || 1,
                                }))
                              }
                              className="w-full px-2.5 py-1 rounded-md border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC]"
                            />
                          </label>
                          <label className="space-y-0.5">
                            <span className="text-[10px] text-[#6E7785]">Max Daily Loss ($)</span>
                            <input
                              type="number"
                              min={0}
                              max={10000000}
                              value={editPerms.maxDailyLossUsdt}
                              onChange={(e) =>
                                setEditPerms((p) => ({
                                  ...p,
                                  maxDailyLossUsdt: Number(e.target.value) || 0,
                                }))
                              }
                              className="w-full px-2.5 py-1 rounded-md border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC]"
                            />
                          </label>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                          {(
                            [
                              ['canTradeSpot', 'Spot'],
                              ['canTradeFutures', 'Futures'],
                              ['canTradeStocks', 'Equities'],
                              ['canTradeP2p', 'P2P'],
                              ['canUseAiSignals', 'AI Lab'],
                              ['canExportReports', 'Exports'],
                              ['canModifyRiskLimits', 'Risk Caps'],
                              ['canSwitchLiveMode', 'Live Mode'],
                            ] as const
                          ).map(([key, label]) => (
                            <label
                              key={key}
                              className="flex items-center gap-1.5 px-2 py-1 rounded-sm border border-white/[0.06] bg-[#080A0F] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={Boolean(editPerms[key])}
                                onChange={(e) =>
                                  setEditPerms((p) => ({ ...p, [key]: e.target.checked }))
                                }
                              />
                              <span className="text-[#CBD5E1]">{label}</span>
                            </label>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await auth.adminUpdateUserAccess({
                              targetUid: selectedAdminUser.profile.uid,
                              role: editRole,
                              accountStatus: editStatus,
                              perms: editPerms,
                            });
                            if (ok) {
                              showNotice('ok', `Updated RBAC access for ${selectedAdminUser.profile.displayName}.`);
                              void loadAdminDirectory();
                            }
                          }}
                          disabled={auth.isSyncing}
                          className="w-full py-1.5 rounded-md bg-[#A78BFA]/20 border border-[#A78BFA]/45 text-[#EDE9FE] font-semibold cursor-pointer hover:bg-[#A78BFA]/30"
                        >
                          Save RBAC Permissions
                        </button>
                      </div>

                      {/* Subscription Override Section */}
                      <div className="pt-3 border-t border-white/[0.06] space-y-2 text-xs">
                        <div className="font-mono text-[10px] uppercase text-[#F0B90B]">
                          2. Subscription Override
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <select
                            value={editSubTier}
                            onChange={(e) => setEditSubTier(e.target.value as SubscriptionTier)}
                            className="px-2 py-1.5 rounded-md border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC]"
                          >
                            <option value="free">Starter</option>
                            <option value="pro">Pro</option>
                            <option value="institutional">Institutional</option>
                          </select>
                          <select
                            value={editSubStatus}
                            onChange={(e) => setEditSubStatus(e.target.value as SubscriptionStatus)}
                            className="px-2 py-1.5 rounded-md border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC]"
                          >
                            <option value="active">Active</option>
                            <option value="trialing">Trialing</option>
                            <option value="past_due">Past Due</option>
                            <option value="canceled">Canceled</option>
                          </select>
                          <input
                            type="number"
                            min={1}
                            max={3650}
                            value={editSubDays}
                            onChange={(e) => setEditSubDays(Number(e.target.value) || 30)}
                            title="Duration in days"
                            className="px-2 py-1.5 rounded-md border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC] font-mono tabular-nums"
                          />
                        </div>
                        <input
                          type="text"
                          value={editSubNote}
                          onChange={(e) => setEditSubNote(e.target.value)}
                          maxLength={240}
                          placeholder="Optional admin settlement note"
                          className="w-full px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC]"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await auth.adminUpdateSubscription({
                              targetUid: selectedAdminUser.profile.uid,
                              tier: editSubTier,
                              status: editSubStatus,
                              billingStatus: editSubTier === 'free' ? 'none' : 'approved',
                              billingCycle: editSubCycle,
                              autoRenew: editSubTier !== 'free',
                              adminNote: editSubNote,
                              durationDays: editSubDays,
                            });
                            if (ok) {
                              showNotice('ok', `Subscription updated to ${editSubTier.toUpperCase()}.`);
                              void loadAdminDirectory();
                            }
                          }}
                          disabled={auth.isSyncing}
                          className="w-full py-1.5 rounded-md bg-[#F0B90B] text-[#06070A] font-semibold cursor-pointer"
                        >
                          Apply Subscription Tier
                        </button>
                      </div>

                      {/* Quick Admin Utilities */}
                      <div className="pt-3 border-t border-white/[0.06] flex flex-wrap gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await auth.adminResetUserUsage(selectedAdminUser.profile.uid);
                            if (ok) {
                              showNotice('ok', `Reset today's usage quotas for ${selectedAdminUser.profile.displayName}.`);
                              void loadAdminDirectory();
                            }
                          }}
                          disabled={auth.isSyncing}
                          className="flex-1 py-1.5 px-2.5 rounded-md border border-white/[0.12] bg-[#080A0F] text-[#CBD5E1] hover:bg-white/[0.05] cursor-pointer"
                        >
                          Reset Today&apos;s Quota
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const grant = !selectedAdminUser.isAdminRegistry;
                            const ok = await auth.adminSetAdminRegistry(
                              selectedAdminUser.profile.uid,
                              grant
                            );
                            if (ok) {
                              showNotice(
                                grant ? 'warn' : 'ok',
                                grant ? 'Granted /admins registry access.' : 'Revoked /admins registry access.'
                              );
                              void loadAdminDirectory();
                            }
                          }}
                          disabled={
                            auth.isSyncing ||
                            (selectedAdminUser.isAdminRegistry &&
                              selectedAdminUser.profile.uid === auth.user?.uid)
                          }
                          className="flex-1 py-1.5 px-2.5 rounded-md border border-[#38BDF8]/35 bg-[#38BDF8]/10 text-[#BAE6FD] cursor-pointer disabled:opacity-45"
                        >
                          {selectedAdminUser.isAdminRegistry ? 'Revoke Admin Key' : 'Grant Admin Key'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Global Launch Config Editor */}
              <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
                  <div className="flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-[#0ECB81]" />
                    <h3 className="text-sm font-semibold text-[#F8FAFC]">
                      Global Launch Configuration (<code className="font-mono text-xs text-[#848E9C]">/platformConfig/launch</code>)
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await auth.adminSaveLaunchConfig(cfgDraft);
                      if (ok) showNotice('ok', 'Global launch configuration saved to Cloud Firestore.');
                    }}
                    disabled={auth.isSyncing}
                    className="px-3.5 py-1.5 rounded-lg bg-[#0ECB81] text-[#06070A] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Save Launch Config
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <label className="flex items-center justify-between p-3 rounded-lg border border-white/[0.07] bg-[#080A0F] cursor-pointer">
                    <span className="text-[#EAECEF]">Public Registration Open</span>
                    <input
                      type="checkbox"
                      checked={cfgDraft.registrationOpen}
                      onChange={(e) =>
                        setCfgDraft((c) => ({ ...c, registrationOpen: e.target.checked }))
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between p-3 rounded-lg border border-white/[0.07] bg-[#080A0F] cursor-pointer">
                    <span className="text-[#EAECEF]">Maintenance Banner Mode</span>
                    <input
                      type="checkbox"
                      checked={cfgDraft.maintenanceMode}
                      onChange={(e) =>
                        setCfgDraft((c) => ({ ...c, maintenanceMode: e.target.checked }))
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between p-3 rounded-lg border border-white/[0.07] bg-[#080A0F] cursor-pointer">
                    <span className="text-[#EAECEF]">Require Verified Email</span>
                    <input
                      type="checkbox"
                      checked={cfgDraft.requireVerifiedEmail}
                      onChange={(e) =>
                        setCfgDraft((c) => ({ ...c, requireVerifiedEmail: e.target.checked }))
                      }
                    />
                  </label>
                </div>

                <label className="block space-y-1 text-xs">
                  <span className="text-[#9DA7B5]">Global Announcement Banner (leave empty to hide)</span>
                  <input
                    type="text"
                    value={cfgDraft.announcementBanner}
                    onChange={(e) =>
                      setCfgDraft((c) => ({ ...c, announcementBanner: e.target.value }))
                    }
                    maxLength={240}
                    placeholder="e.g. Scheduled Binance Demo maintenance Sunday 02:00 EAT."
                    className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] text-[#F8FAFC]"
                  />
                </label>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono tabular-nums">
                  {[
                    {
                      tier: 'Starter (Free)',
                      ai: 'freeAiDaily' as const,
                      p2p: 'freeP2pDaily' as const,
                      ord: 'freeOrdersDaily' as const,
                    },
                    {
                      tier: 'Pro Trader',
                      ai: 'proAiDaily' as const,
                      p2p: 'proP2pDaily' as const,
                      ord: 'proOrdersDaily' as const,
                    },
                    {
                      tier: 'Institutional Desk',
                      ai: 'instAiDaily' as const,
                      p2p: 'instP2pDaily' as const,
                      ord: 'instOrdersDaily' as const,
                    },
                  ].map((g) => (
                    <div
                      key={g.tier}
                      className="p-3 rounded-lg border border-white/[0.07] bg-[#080A0F] space-y-2"
                    >
                      <div className="font-sans font-semibold text-[#F8FAFC]">{g.tier}</div>
                      <div className="grid grid-cols-3 gap-2 text-[10px]">
                        <label className="space-y-0.5">
                          <span className="text-[#6E7785]">AI / d</span>
                          <input
                            type="number"
                            min={0}
                            value={cfgDraft[g.ai]}
                            onChange={(e) =>
                              setCfgDraft((c) => ({ ...c, [g.ai]: Number(e.target.value) || 0 }))
                            }
                            className="w-full px-2 py-1 rounded-sm border border-white/[0.1] bg-[#0B0E13] text-[#F8FAFC]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[#6E7785]">P2P / d</span>
                          <input
                            type="number"
                            min={0}
                            value={cfgDraft[g.p2p]}
                            onChange={(e) =>
                              setCfgDraft((c) => ({ ...c, [g.p2p]: Number(e.target.value) || 0 }))
                            }
                            className="w-full px-2 py-1 rounded-sm border border-white/[0.1] bg-[#0B0E13] text-[#F8FAFC]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[#6E7785]">Orders</span>
                          <input
                            type="number"
                            min={0}
                            value={cfgDraft[g.ord]}
                            onChange={(e) =>
                              setCfgDraft((c) => ({ ...c, [g.ord]: Number(e.target.value) || 0 }))
                            }
                            className="w-full px-2 py-1 rounded-sm border border-white/[0.1] bg-[#0B0E13] text-[#F8FAFC]"
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: USAGE LIMITS & QUOTA METERS                                    */}
      {/* ===================================================================== */}
      {activeTab === 'usage' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-[#F8FAFC]">
                Daily Usage Quotas — {dayKey} (East Africa Time)
              </div>
              <p className="text-xs text-[#848E9C]">
                {auth.user
                  ? 'Monotonic counters persisted in Cloud Firestore — users can increment (+1) only; resets cannot be forged.'
                  : 'Tracking local guest session quotas. Sign in with Google for cloud-persisted limits.'}
              </p>
            </div>
            <div className="flex items-center gap-2 font-mono tabular-nums text-xs px-3 py-2 rounded-lg border border-white/[0.08] bg-[#080A0F]">
              <Clock className="w-3.5 h-3.5 text-[#F0B90B]" />
              <span className="text-[#848E9C]">Resets in</span>
              <span className="font-bold text-[#F8FAFC]">{eatCountdown}</span>
              <span className="text-[10px] text-[#6E7785]">EAT</span>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
              {USAGE_METRIC_META.map((m) => {
                const used = auth.todayUsage[m.key] ?? 0;
                const limit = auth.dailyLimits[m.key] ?? 0;
                const rem = Math.max(0, limit - used);
                const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 100;
                const isCapped = !auth.isAdmin && limit > 0 && used >= limit;
                const isWarn = !isCapped && pct >= 80;
                const barColor = isCapped ? '#F6465D' : isWarn ? '#F0B90B' : m.accent;

                return (
                  <div key={m.key} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-medium text-[#F8FAFC]">{m.label}</span>
                        <span className="hidden sm:inline text-[11px] text-[#6E7785] ml-2">
                          {m.desc}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                        <span className="text-[#F8FAFC] font-semibold">
                          {used} / {limit}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-sm border uppercase ${
                            isCapped
                              ? 'border-[#F6465D]/40 bg-[#F6465D]/15 text-[#F6465D]'
                              : isWarn
                                ? 'border-[#F0B90B]/40 bg-[#F0B90B]/15 text-[#F0B90B]'
                                : 'border-white/[0.08] text-[#848E9C]'
                          }`}
                        >
                          {auth.isAdmin ? 'Admin' : isCapped ? 'Capped' : `${rem} left`}
                        </span>
                      </div>
                    </div>
                    <div className="h-2 rounded-sm bg-[#080A0F] border border-white/[0.06] overflow-hidden">
                      <div
                        className="h-full transition-all duration-300"
                        style={{ width: `${pct}%`, backgroundColor: barColor }}
                      />
                    </div>
                  </div>
                );
              })}

              {activeTier !== 'institutional' && (
                <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#848E9C]">
                    Need higher daily ceilings for AI research or P2P scans?
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('subscriptions')}
                    className="font-mono text-[11px] text-[#F0B90B] hover:underline cursor-pointer"
                  >
                    Compare Plans →
                  </button>
                </div>
              )}
            </div>

            <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
              <div className="text-sm font-semibold text-[#F8FAFC]">Utilization (% of Daily Cap)</div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={usageChartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: '#848E9C', fontSize: 11 }}
                      axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tick={{ fill: '#848E9C', fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      unit="%"
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#080A0F',
                        borderColor: 'rgba(255,255,255,0.12)',
                        borderRadius: 8,
                        fontSize: 11,
                      }}
                      formatter={(val: unknown, _name: unknown, props: { payload?: { used: number; limit: number } }) => [
                        `${Number(val ?? 0)}% (${props?.payload?.used ?? 0}/${props?.payload?.limit ?? 0})`,
                        'Utilization',
                      ]}
                    />
                    <Bar dataKey="pct" radius={[3, 3, 0, 0]}>
                      {usageChartData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="text-[11px] text-[#6E7785] leading-relaxed">
                Meters warn in amber at <strong className="text-[#F0B90B]">80%</strong> and enforce
                hard stops at <strong className="text-[#F6465D]">100%</strong> across AI Chart Lab,
                Performance Reports, P2P manual scans, exports, and cloud syncs.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 6: MONITORING & SECURITY                                          */}
      {/* ===================================================================== */}
      {activeTab === 'monitoring' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-[#848E9C] font-mono">
              Live server telemetry &amp; Firestore security posture
              {monitoring ? ` · Updated ${formatEatDateTime(monitoring.checkedAt)} EAT` : ''}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void auth.pingDatabase()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#0B0E13] hover:bg-white/[0.05] text-xs text-[#EAECEF] cursor-pointer"
              >
                <Database className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>Ping Firestore</span>
              </button>
              <button
                type="button"
                onClick={() => void refreshMonitoring()}
                disabled={monLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0ECB81]/40 bg-[#0ECB81]/12 text-xs font-semibold text-[#0ECB81] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${monLoading ? 'animate-spin' : ''}`} />
                <span>Refresh Telemetry</span>
              </button>
              <button
                type="button"
                onClick={() => onJumpToModule('security')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#0B0E13] text-xs text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
              >
                <span>Security Centre</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {monError && (
            <div className="rounded-lg border border-[#F6465D]/40 bg-[#1A0B0F] px-4 py-2.5 text-xs text-[#FECDD3]">
              Monitoring endpoint error: {monError}
            </div>
          )}

          {/* 4 Live Runtime KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 font-mono tabular-nums">
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
              <div className="font-sans text-[11px] text-[#848E9C] flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-[#0ECB81]" /> Server Uptime &amp; Mode
              </div>
              <div className="text-lg font-bold text-[#F8FAFC] mt-1">
                {monitoring ? formatUptime(monitoring.runtime.uptimeSec) : '—'}
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                {monitoring
                  ? `${monitoring.runtime.nodeVersion} · ${monitoring.runtime.endpointCount} API routes`
                  : 'Loading…'}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
              <div className="font-sans text-[11px] text-[#848E9C] flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[#38BDF8]" /> Memory Heap / RSS
              </div>
              <div className="text-lg font-bold text-[#F8FAFC] mt-1">
                {monitoring
                  ? `${monitoring.runtime.heapUsedMb} / ${monitoring.runtime.rssMb} MB`
                  : '—'}
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                {monitoring ? `Heap total: ${monitoring.runtime.heapTotalMb} MB` : 'Loading…'}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
              <div className="font-sans text-[11px] text-[#848E9C] flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[#F0B90B]" /> Live Streams &amp; Clients
              </div>
              <div className="text-lg font-bold text-[#F8FAFC] mt-1">
                {monitoring
                  ? `${monitoring.streams.trackedSymbols} syms · ${monitoring.streams.marketClients} SSE`
                  : '—'}
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                {monitoring
                  ? `Spot WS ${monitoring.streams.spotWsConnected ? 'UP' : 'DOWN'} · Fut WS ${monitoring.streams.futuresWsConnected ? 'UP' : 'DOWN'}`
                  : 'Loading…'}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
              <div className="font-sans text-[11px] text-[#848E9C] flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-[#A78BFA]" /> Errors &amp; Firestore Ping
              </div>
              <div className="text-lg font-bold text-[#F8FAFC] mt-1">
                <span
                  className={
                    (monitoring?.errors.openErrors ?? 0) === 0 ? 'text-[#0ECB81]' : 'text-[#F0B90B]'
                  }
                >
                  {monitoring ? `${monitoring.errors.openErrors} open` : '—'}
                </span>
                <span className="text-[#6E7785] mx-1.5">·</span>
                <span className="text-[#38BDF8]">
                  {auth.connectivity?.latencyMs !== undefined
                    ? `${auth.connectivity.latencyMs}ms`
                    : '—'}
                </span>
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                {auth.connectivity?.reachable ? 'Firestore reachable' : 'Click Ping Firestore'}
              </div>
            </div>
          </div>

          {/* Pre-Launch Checks & Firestore Rule Matrix */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#F8FAFC]">Pre-Launch Readiness Checks</h3>
              <div className="space-y-2">
                {(monitoring?.checks ?? []).map((chk) => (
                  <div
                    key={chk.id}
                    className="p-3 rounded-lg border border-white/[0.06] bg-[#080A0F] flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="font-medium text-[#F8FAFC]">{chk.label}</div>
                      <div className="text-[11px] text-[#848E9C]">{chk.detail}</div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-sm border font-mono text-[10px] uppercase shrink-0 ${
                        chk.status === 'pass'
                          ? 'border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#0ECB81]'
                          : 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B]'
                      }`}
                    >
                      {chk.status}
                    </span>
                  </div>
                ))}
                <div className="p-3 rounded-lg border border-white/[0.06] bg-[#080A0F] flex items-start justify-between gap-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-medium text-[#F8FAFC]">Cloud Firestore Connectivity</div>
                    <div className="text-[11px] text-[#848E9C]">
                      {auth.connectivity
                        ? `${auth.connectivity.detail} (${auth.connectivity.latencyMs}ms)`
                        : 'Testing named database connectivity…'}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-sm border font-mono text-[10px] uppercase shrink-0 ${
                      auth.connectivity?.reachable
                        ? 'border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#0ECB81]'
                        : 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B]'
                    }`}
                  >
                    {auth.connectivity?.reachable ? 'pass' : 'warn'}
                  </span>
                </div>
              </div>
            </div>

            <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#0ECB81]" />
                <h3 className="text-sm font-semibold text-[#F8FAFC]">Firestore Rule Guard Matrix</h3>
              </div>
              <div className="space-y-2 text-[11px]">
                {[
                  { title: 'Default-Deny Catch-All', desc: 'All unlisted collection paths reject reads and writes.' },
                  { title: 'Split PII Isolation', desc: 'Email, phone & M-Pesa alias stay inside /private/info (get-only).' },
                  { title: 'Non-Escalatable Subscriptions', desc: 'Users may request upgrades or downgrade to free; only verified admins grant paid tiers.' },
                  { title: 'Monotonic Daily Quotas', desc: 'Usage counters only allow +1 increments by owners; admins alone can reset.' },
                  { title: 'Per-User Portfolio Lock', desc: 'Snapshots enforce 24 KB max payload, UID ownership & active account status.' },
                  { title: 'Immutable Audit Trail', desc: 'Security audit logs are append-only; updates and deletes are blocked.' },
                ].map((g) => (
                  <div
                    key={g.title}
                    className="p-2.5 rounded-md border border-white/[0.06] bg-[#080A0F] flex items-start gap-2"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#0ECB81] shrink-0 mt-0.5" />
                    <div>
                      <div className="text-[#EAECEF] font-medium">{g.title}</div>
                      <div className="text-[#6E7785]">{g.desc}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Immutable Audit Log Viewer */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#F8FAFC]">
                  Immutable Cloud Audit Log ({filteredAuditLogs.length})
                </h3>
                <p className="text-xs text-[#848E9C]">
                  Append-only security record for authentication, RBAC, subscriptions, usage &amp; portfolio events.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={auditCat}
                  onChange={(e) =>
                    setAuditCat(e.target.value as 'ALL' | CloudSecurityAuditLog['category'])
                  }
                  className="px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#080A0F] text-xs text-[#F8FAFC]"
                >
                  {AUDIT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c === 'ALL' ? 'All Categories' : c}
                    </option>
                  ))}
                </select>
                <select
                  value={auditSev}
                  onChange={(e) => setAuditSev(e.target.value as 'ALL' | 'ok' | 'warn' | 'error')}
                  className="px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#080A0F] text-xs text-[#F8FAFC]"
                >
                  <option value="ALL">All Severities</option>
                  <option value="ok">OK</option>
                  <option value="warn">WARN</option>
                  <option value="error">ERROR</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleExportAuditCsv()}
                  disabled={filteredAuditLogs.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.05] text-xs text-[#EAECEF] cursor-pointer disabled:opacity-45"
                >
                  <Download className="w-3.5 h-3.5 text-[#F0B90B]" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-white/[0.07] text-[10px] font-mono uppercase text-[#6E7785]">
                    <th className="py-2 text-left">Time (EAT)</th>
                    <th className="py-2 text-left">Category</th>
                    <th className="py-2 text-left">Action</th>
                    <th className="py-2 text-left">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filteredAuditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 pr-3 font-mono tabular-nums text-[11px] text-[#848E9C] whitespace-nowrap">
                        {formatEatDateTime(log.createdAtMs)}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <span
                          className={`px-1.5 py-0.5 rounded-sm border font-mono text-[10px] uppercase ${
                            log.severity === 'error'
                              ? 'border-[#F6465D]/40 bg-[#F6465D]/12 text-[#F6465D]'
                              : log.severity === 'warn'
                                ? 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B]'
                                : 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#0ECB81]'
                          }`}
                        >
                          {log.category}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[#EAECEF] whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="py-2 text-[#CBD5E1]">{log.summary}</td>
                    </tr>
                  ))}
                  {filteredAuditLogs.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-xs text-[#6E7785]">
                        {auth.user
                          ? 'No cloud audit events match the selected filter.'
                          : 'Sign in with Google to view your immutable Cloud Firestore audit trail.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
