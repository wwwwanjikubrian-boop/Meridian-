import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  CloudUpload,
  Database,
  FileText,
  KeyRound,
  LayoutGrid,
  Lock,
  LogOut,
  Milestone,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { AdminUserSummary, useAuth } from '../contexts/AuthContext';
import {
  DEVELOPMENT_ROADMAP,
  LocalRoadmapOverride,
  RoadmapTaskStatus,
  loadLocalRoadmapOverrides,
  saveLocalRoadmapOverrides,
} from '../data/roadmapData';
import {
  FIREBASE_DATABASE_ID,
  FIREBASE_PROJECT_ID,
  FIREBASE_QUOTA_UPGRADE_URL,
} from '../firebase';
import { TradingStore } from '../store/useTradingStore';
import {
  AccountPermissions,
  AccountStatus,
  ExperienceLevel,
  ROLE_LABELS,
  ROLE_PERMISSION_PRESETS,
  UserRole,
} from '../types/account';
import { DisplayCurrency, ModuleId } from '../types/trading';
import { captureError } from '../utils/errorCollector';

export type RoadmapTabId = 'cell' | 'roadmap' | 'account' | 'permissions';

interface DevelopmentRoadmapProps {
  store: TradingStore;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
  onOpenAuthModal: () => void;
  initialTab?: RoadmapTabId;
}

interface PlatformStatusPayload {
  ok: boolean;
  service: string;
  checkedAt: number;
  uptimeSec: number;
  nodeVersion: string;
  backend: {
    framework: string;
    port: number;
    rateLimiting: boolean;
    securityHeaders: boolean;
    errorScrubbing: boolean;
    endpoints: string[];
  };
  marketData: {
    binanceEnv: string;
    liveComingSoon: boolean;
    feeds: string[];
  };
  aiEngineConfigured: boolean;
}

interface LiveProbeState {
  running: boolean;
  lastCheckedAt: number | null;
  backendOk: boolean | null;
  backendLatencyMs: number | null;
  backendData: PlatformStatusPayload | null;
  calendarOk: boolean | null;
  calendarLatencyMs: number | null;
  calendarEventCount: number | null;
}

const SCHEMA_COLLECTIONS: Array<{
  path: string;
  tier: string;
  isolation: string;
  purpose: string;
}> = [
  {
    path: '/users/{uid}',
    tier: 'Tier 1 / 2',
    isolation: 'Non-PII Profile',
    purpose: 'Display name, role, account status, currency, E.A.T timezone & onboarding state.',
  },
  {
    path: '/users/{uid}/private/info',
    tier: 'Restricted PII',
    isolation: 'Owner-Only + Verified Email',
    purpose: 'Isolated email, country, phone & optional M-Pesa alias.',
  },
  {
    path: '/users/{uid}/permissions/current',
    tier: 'RBAC Guardrails',
    isolation: 'Owner Read · Admin Full Write',
    purpose: '8 module capability flags, max leverage cap & daily loss ceiling.',
  },
  {
    path: '/users/{uid}/trades/{tradeId}',
    tier: 'Terminal Locked',
    isolation: 'Owner-Scoped',
    purpose: 'Synced trade history; outcome locks once settled (WIN/LOSS).',
  },
  {
    path: '/users/{uid}/journal/{entryId}',
    tier: 'Bounded Text',
    isolation: 'Owner-Scoped',
    purpose: 'Trade reviews, entry/exit reasons, lessons & up to 12 mistake tags.',
  },
  {
    path: '/users/{uid}/watchlists/{itemId}',
    tier: 'Standard',
    isolation: 'Owner-Scoped',
    purpose: 'Cross-device crypto, US stocks, ETFs, NSE & futures watchlists.',
  },
  {
    path: '/users/{uid}/roadmap/{taskId}',
    tier: 'Standard',
    isolation: 'Owner-Scoped',
    purpose: '6-phase roadmap task status overrides and implementation notes.',
  },
  {
    path: '/users/{uid}/auditLogs/{logId}',
    tier: 'Immutable',
    isolation: 'Append-Only (No Edit/Delete)',
    purpose: 'Auth, RBAC, sync & mode change security events.',
  },
  {
    path: '/admins/{adminUid}',
    tier: 'Registry',
    isolation: 'Admin-Only',
    purpose: 'Database-backed admin role registry.',
  },
];

const CAPABILITY_ROWS: Array<{
  key: keyof Pick<
    AccountPermissions,
    | 'canTradeSpot'
    | 'canTradeFutures'
    | 'canTradeStocks'
    | 'canTradeP2p'
    | 'canUseAiSignals'
    | 'canExportReports'
    | 'canModifyRiskLimits'
    | 'canSwitchLiveMode'
  >;
  label: string;
  desc: string;
}> = [
  { key: 'canTradeSpot', label: 'Spot Crypto Orders', desc: 'Execute Spot buy/sell orders' },
  { key: 'canTradeFutures', label: 'Futures Contracts', desc: 'Open/close USDⓈ-M & COIN-M positions' },
  { key: 'canTradeStocks', label: 'Stocks, ETFs & NSE', desc: 'Trade US equities, ETFs & NSE shares' },
  { key: 'canTradeP2p', label: 'P2P KSh / USDT Desk', desc: 'Create orders, ads & M-Pesa records' },
  { key: 'canUseAiSignals', label: 'AI Market Scanner', desc: 'Access pattern & opportunity analysis' },
  { key: 'canExportReports', label: 'Export Reports', desc: 'Export trade & P2P performance CSVs' },
  { key: 'canModifyRiskLimits', label: 'Adjust Risk Caps', desc: 'Edit personal leverage & loss guardrails' },
  { key: 'canSwitchLiveMode', label: 'Live Mainnet Switch', desc: 'Arm real-money execution when enabled' },
];

const NEXT_STATUS: Record<RoadmapTaskStatus, RoadmapTaskStatus> = {
  completed: 'in_progress',
  in_progress: 'planned',
  planned: 'completed',
};

const STATUS_STYLE: Record<
  RoadmapTaskStatus,
  { label: string; cls: string }
> = {
  completed: {
    label: 'DONE',
    cls: 'border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#0ECB81]',
  },
  in_progress: {
    label: 'ACTIVE',
    cls: 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B]',
  },
  planned: {
    label: 'PLANNED',
    cls: 'border-white/[0.14] bg-white/[0.04] text-[#9DA7B5]',
  },
};

function formatRelativeTime(ms: number | null): string {
  if (!ms) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatUptime(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ${sec % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export const DevelopmentRoadmap: React.FC<DevelopmentRoadmapProps> = ({
  store,
  onJumpToModule,
  onOpenAuthModal,
  initialTab = 'cell',
}) => {
  const auth = useAuth();
  const { pingDatabase } = auth;
  const isMountedRef = useRef(true);
  const [activeTab, setActiveTab] = useState<RoadmapTabId>(initialTab);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Sync tab when parent requests jump to a specific sub-tab
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Live backend + calendar + database probe state
  const [probe, setProbe] = useState<LiveProbeState>({
    running: false,
    lastCheckedAt: null,
    backendOk: null,
    backendLatencyMs: null,
    backendData: null,
    calendarOk: null,
    calendarLatencyMs: null,
    calendarEventCount: null,
  });

  const [syncResultBanner, setSyncResultBanner] = useState<string | null>(null);

  // Roadmap overrides (local + Firestore synced)
  const [overrides, setOverrides] = useState<Record<string, LocalRoadmapOverride>>(() =>
    loadLocalRoadmapOverrides()
  );
  const [phaseFilter, setPhaseFilter] = useState<number | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<RoadmapTaskStatus | 'all'>('all');
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingTaskKey, setSavingTaskKey] = useState<string | null>(null);

  // Account tab form state
  const [displayName, setDisplayName] = useState('');
  const [preferredCurrency, setPreferredCurrency] = useState<DisplayCurrency>(store.displayCurrency);
  const [timezone, setTimezone] = useState('Africa/Nairobi');
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>('intermediate');
  const [country, setCountry] = useState('Kenya');
  const [phone, setPhone] = useState('');
  const [mpesaAlias, setMpesaAlias] = useState('');
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  // Personal risk limit form state
  const [maxLevInput, setMaxLevInput] = useState<number>(10);
  const [maxLossInput, setMaxLossInput] = useState<number>(2500);
  const [riskNotice, setRiskNotice] = useState<string | null>(null);

  // Admin RBAC Console state
  const [adminUsers, setAdminUsers] = useState<AdminUserSummary[]>([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminLoadedOnce, setAdminLoadedOnce] = useState(false);
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [adminDraftRole, setAdminDraftRole] = useState<UserRole>('trader');
  const [adminDraftStatus, setAdminDraftStatus] = useState<AccountStatus>('active');
  const [adminDraftPerms, setAdminDraftPerms] = useState<
    Omit<AccountPermissions, 'uid' | 'role' | 'updatedBy' | 'createdAtMs' | 'updatedAtMs'>
  >(() => {
    const p = ROLE_PERMISSION_PRESETS.trader;
    return {
      canTradeSpot: p.canTradeSpot,
      canTradeFutures: p.canTradeFutures,
      canTradeStocks: p.canTradeStocks,
      canTradeP2p: p.canTradeP2p,
      canUseAiSignals: p.canUseAiSignals,
      canExportReports: p.canExportReports,
      canModifyRiskLimits: p.canModifyRiskLimits,
      canSwitchLiveMode: p.canSwitchLiveMode,
      maxLeverageAllowed: p.maxLeverageAllowed,
      maxDailyLossUsdt: p.maxDailyLossUsdt,
    };
  });
  const [adminNotice, setAdminNotice] = useState<string | null>(null);

  useEffect(() => {
    if (auth.profile) {
      setDisplayName(auth.profile.displayName);
      setPreferredCurrency(auth.profile.preferredCurrency);
      setTimezone(auth.profile.timezone || 'Africa/Nairobi');
      setExperienceLevel(auth.profile.experienceLevel);
    }
    if (auth.privateInfo) {
      setCountry(auth.privateInfo.country || 'Kenya');
      setPhone(auth.privateInfo.phone ?? '');
      setMpesaAlias(auth.privateInfo.mpesaAlias ?? '');
    }
    if (auth.permissions) {
      setMaxLevInput(auth.permissions.maxLeverageAllowed);
      setMaxLossInput(auth.permissions.maxDailyLossUsdt);
    }
  }, [auth.profile, auth.privateInfo, auth.permissions]);

  // Load cloud roadmap overrides once signed in
  useEffect(() => {
    if (!auth.user) return;
    let active = true;
    void auth.loadRoadmapTasksCloud().then((cloudMap) => {
      if (!active || Object.keys(cloudMap).length === 0) return;
      setOverrides((prev) => {
        const merged = { ...prev };
        for (const [key, val] of Object.entries(cloudMap)) {
          if (!merged[key] || val.updatedAt >= merged[key].updatedAt) {
            merged[key] = val;
          }
        }
        saveLocalRoadmapOverrides(merged);
        return merged;
      });
    });
    return () => {
      active = false;
    };
  }, [auth.user, auth.loadRoadmapTasksCloud]);

  const runConnectivityCheck = useCallback(async () => {
    setProbe((p) => ({ ...p, running: true }));
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 10_000);

    const tBackend = Date.now();
    const backendPromise = fetch('/api/platform/status', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        const latency = Date.now() - tBackend;
        if (!res.ok) {
          captureError({
            source: 'api',
            severity: 'warning',
            module: 'Phase 1 Cell',
            message: `/api/platform/status returned HTTP ${res.status}`,
          });
          return { ok: false, latency, data: null as PlatformStatusPayload | null };
        }
        const data = (await res.json()) as PlatformStatusPayload;
        return { ok: Boolean(data?.ok), latency, data };
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          captureError({
            error: err,
            source: 'api',
            severity: 'warning',
            module: 'Phase 1 Cell',
            message: 'Backend health probe /api/platform/status failed.',
          });
        }
        return { ok: false, latency: Date.now() - tBackend, data: null as PlatformStatusPayload | null };
      });

    const tCal = Date.now();
    const calPromise = fetch('/api/calendar/feed', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        const latency = Date.now() - tCal;
        if (!res.ok) {
          captureError({
            source: 'api',
            severity: 'warning',
            module: 'Phase 1 Cell',
            message: `/api/calendar/feed returned HTTP ${res.status}`,
          });
          return { ok: false, latency, count: null as number | null };
        }
        const json = (await res.json()) as {
          ok?: boolean;
          events?: unknown[];
          macroEvents?: unknown[];
          earnings?: unknown[];
          news?: unknown[];
        };
        const count = Array.isArray(json.events)
          ? json.events.length
          : (json.macroEvents?.length ?? 0) +
            (json.earnings?.length ?? 0) +
            (json.news?.length ?? 0);
        return { ok: Boolean(json?.ok ?? true), latency, count };
      })
      .catch(() => ({ ok: false, latency: Date.now() - tCal, count: null as number | null }));

    try {
      const [bRes, cRes] = await Promise.all([backendPromise, calPromise, pingDatabase()]);
      if (!isMountedRef.current) return;
      setProbe({
        running: false,
        lastCheckedAt: Date.now(),
        backendOk: bRes.ok,
        backendLatencyMs: bRes.latency,
        backendData: bRes.data,
        calendarOk: cRes.ok,
        calendarLatencyMs: cRes.latency,
        calendarEventCount: cRes.count,
      });
    } finally {
      window.clearTimeout(timeoutId);
    }
  }, [pingDatabase]);

  // Run one lightweight probe when visiting Phase 1 Cell
  useEffect(() => {
    if (probe.lastCheckedAt === null && !probe.running) {
      void runConnectivityCheck();
    }
  }, [probe.lastCheckedAt, probe.running, runConnectivityCheck]);

  // Roadmap computed metrics
  const allTasks = useMemo(
    () =>
      DEVELOPMENT_ROADMAP.flatMap((phase) =>
        phase.tasks.map((t) => ({
          ...t,
          status: overrides[t.key]?.status ?? t.defaultStatus,
          ownerNote: overrides[t.key]?.ownerNote ?? '',
        }))
      ),
    [overrides]
  );

  const totalTasks = allTasks.length;
  const completedTasks = allTasks.filter((t) => t.status === 'completed').length;
  const inProgressTasks = allTasks.filter((t) => t.status === 'in_progress').length;
  const overallPct = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const phase1Checks = useMemo(() => {
    const dbReachable = Boolean(auth.connectivity?.reachable);
    const backendLive = probe.backendOk === true;
    const marketLive = store.binanceFeedStatus === 'live' || probe.calendarOk === true;
    const authSignedIn = Boolean(auth.user);
    return [
      {
        num: '01',
        title: 'Design Dashboard',
        ready: true,
        statusLabel: 'LIVE',
        statusTone: 'emerald' as const,
        summary: '14 modular workspaces, responsive mobile drawer, dark institutional theme & E.A.T clock.',
        metric: '14 Modules',
        actionLabel: 'Open Dashboard',
        onAction: () => onJumpToModule('overview'),
      },
      {
        num: '02',
        title: 'User Registration & Login',
        ready: auth.authReady,
        statusLabel: authSignedIn ? 'SIGNED IN' : 'READY',
        statusTone: authSignedIn ? ('emerald' as const) : ('amber' as const),
        summary: authSignedIn
          ? `Authenticated as ${auth.profile?.displayName || auth.user?.email} (${auth.user?.emailVerified ? 'verified email' : 'unverified'}).`
          : 'Firebase Google Sign-In & first-time profile onboarding ready. Guest demo browsing active.',
        metric: authSignedIn ? (auth.profile?.role?.toUpperCase() ?? 'TRADER') : 'Guest Demo',
        actionLabel: authSignedIn ? 'Manage Profile' : 'Sign In / Register',
        onAction: () => (authSignedIn ? setActiveTab('account') : onOpenAuthModal()),
      },
      {
        num: '03',
        title: 'Build the Database',
        ready: dbReachable,
        statusLabel: auth.connectivity ? (dbReachable ? 'CONNECTED' : 'OFFLINE') : 'CHECKING',
        statusTone: dbReachable ? ('emerald' as const) : ('red' as const),
        summary: auth.connectivity?.detail || 'Connecting to Cloud Firestore Enterprise named database…',
        metric: auth.connectivity ? `${auth.connectivity.latencyMs} ms · 9 Cols` : '9 Cols',
        actionLabel: 'Schema Below',
        onAction: () => {
          const el = document.getElementById('firestore-schema-table');
          el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        },
      },
      {
        num: '04',
        title: 'Establish the Backend',
        ready: backendLive,
        statusLabel: probe.backendOk === null ? 'CHECKING' : backendLive ? 'HEALTHY' : 'UNREACHABLE',
        statusTone: backendLive ? ('emerald' as const) : probe.backendOk === null ? ('amber' as const) : ('red' as const),
        summary: probe.backendData
          ? `${probe.backendData.backend.framework} · ${probe.backendData.backend.endpoints.length} API routes · rate limit, security headers & error scrubbing.`
          : 'Checking Express backend health at /api/platform/status…',
        metric:
          probe.backendLatencyMs !== null
            ? `${probe.backendLatencyMs} ms${probe.backendData ? ` · up ${formatUptime(probe.backendData.uptimeSec)}` : ''}`
            : 'Port 3000',
        actionLabel: 'Architecture',
        onAction: () => onJumpToModule('architecture'),
      },
      {
        num: '05',
        title: 'Market Data Connection',
        ready: marketLive,
        statusLabel: store.binanceFeedStatus === 'live' ? 'STREAMING' : 'FALLBACK',
        statusTone: store.binanceFeedStatus === 'live' ? ('emerald' as const) : ('amber' as const),
        summary: `Binance ${store.binanceEnv.toUpperCase()} (${store.cryptos.length} crypto, ${store.stocks.length} stocks/NSE)${probe.calendarEventCount !== null ? ` · ${probe.calendarEventCount} live calendar/news items` : ''}.`,
        metric: `${store.streamTransport.toUpperCase()} · ${store.binanceFeedStatus}`,
        actionLabel: 'Inspect Stream',
        onAction: () => onJumpToModule('operations'),
      },
      {
        num: '06',
        title: 'Security & Account Permissions',
        ready: dbReachable,
        statusLabel: 'ENFORCED',
        statusTone: 'emerald' as const,
        summary: 'Default-deny Firestore rules deployed live, split PII subcollection, 4-tier RBAC & append-only audit logs.',
        metric: auth.permissions ? `Max ${auth.permissions.maxLeverageAllowed}×` : '4 RBAC Roles',
        actionLabel: 'Open RBAC',
        onAction: () => setActiveTab('permissions'),
      },
    ];
  }, [auth, probe, store, onJumpToModule, onOpenAuthModal]);

  const phase1ReadyCount = phase1Checks.filter((c) => c.ready).length;

  const handleSyncWorkspace = async () => {
    setSyncResultBanner(null);
    const favSymbols = Array.isArray(store.favorites) ? store.favorites : [];
    const watchlistSymbols = favSymbols.map((sym) => {
      const st = store.stockMap.get(sym);
      if (st) {
        const market: 'US_STOCK' | 'ETF' | 'NSE' =
          st.market === 'NSE' ? 'NSE' : st.assetType === 'ETF' ? 'ETF' : 'US_STOCK';
        return { symbol: sym, market, note: st.name };
      }
      return { symbol: sym, market: 'CRYPTO' as const, note: store.cryptoMap.get(sym)?.name };
    });

    const res = await auth.syncWorkspaceToCloud({
      trades: store.tradeHistory,
      journalEntries: store.journalEntries,
      watchlistSymbols,
    });
    if (res) {
      const total = res.tradesAdded + res.journalAdded + res.watchlistAdded;
      setSyncResultBanner(
        total === 0
          ? 'Workspace is already up to date in Cloud Firestore.'
          : `Synced ${res.tradesAdded} new trade(s), ${res.journalAdded} journal review(s), and ${res.watchlistAdded} watchlist item(s).`
      );
    }
  };

  const handleCycleTaskStatus = async (phase: number, taskKey: string, current: RoadmapTaskStatus) => {
    const next = NEXT_STATUS[current];
    const ownerNote = overrides[taskKey]?.ownerNote ?? '';
    const updated: Record<string, LocalRoadmapOverride> = {
      ...overrides,
      [taskKey]: { status: next, ownerNote, updatedAt: Date.now() },
    };
    setOverrides(updated);
    saveLocalRoadmapOverrides(updated);
    if (auth.user) {
      setSavingTaskKey(taskKey);
      await auth.saveRoadmapTaskCloud({ phase, taskKey, status: next, ownerNote });
      setSavingTaskKey(null);
    }
  };

  const handleSaveTaskNote = async (phase: number, taskKey: string, status: RoadmapTaskStatus) => {
    const trimmed = noteDraft.trim().slice(0, 500);
    const updated: Record<string, LocalRoadmapOverride> = {
      ...overrides,
      [taskKey]: { status, ownerNote: trimmed, updatedAt: Date.now() },
    };
    setOverrides(updated);
    saveLocalRoadmapOverrides(updated);
    setEditingNoteKey(null);
    if (auth.user) {
      setSavingTaskKey(taskKey);
      await auth.saveRoadmapTaskCloud({ phase, taskKey, status, ownerNote: trimmed });
      setSavingTaskKey(null);
    }
  };

  const handleResetRoadmapOverrides = () => {
    setOverrides({});
    saveLocalRoadmapOverrides({});
    setEditingNoteKey(null);
  };

  const handleSaveProfileTab = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice(null);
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
      setProfileNotice('Saved public profile and isolated private info to Cloud Firestore.');
    }
  };

  const handleSaveRiskLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    setRiskNotice(null);
    const ok = await auth.updatePersonalRiskLimits(maxLevInput, maxLossInput);
    if (ok) {
      store.updateRiskSettings({
        maxLeverage: Math.max(1, Math.min(auth.isAdmin ? 125 : 10, maxLevInput)),
        dailyLossLimitUsdt: Math.max(0, Math.min(auth.isAdmin ? 10_000_000 : 5000, maxLossInput)),
      });
      setRiskNotice('Updated personal Firestore risk limits and synced demo guardrail settings.');
    }
  };

  const handleLoadAdminUsers = async () => {
    setAdminLoading(true);
    setAdminNotice(null);
    const list = await auth.adminLoadUsers();
    setAdminUsers(list);
    setAdminLoadedOnce(true);
    setAdminLoading(false);
  };

  const beginEditUser = (u: AdminUserSummary) => {
    setEditingUid(u.profile.uid);
    setAdminDraftRole(u.profile.role);
    setAdminDraftStatus(u.profile.accountStatus);
    const base = u.permissions ?? {
      ...ROLE_PERMISSION_PRESETS[u.profile.role],
      uid: u.profile.uid,
      updatedBy: u.profile.uid,
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    };
    setAdminDraftPerms({
      canTradeSpot: base.canTradeSpot,
      canTradeFutures: base.canTradeFutures,
      canTradeStocks: base.canTradeStocks,
      canTradeP2p: base.canTradeP2p,
      canUseAiSignals: base.canUseAiSignals,
      canExportReports: base.canExportReports,
      canModifyRiskLimits: base.canModifyRiskLimits,
      canSwitchLiveMode: base.canSwitchLiveMode,
      maxLeverageAllowed: base.maxLeverageAllowed,
      maxDailyLossUsdt: base.maxDailyLossUsdt,
    });
  };

  const applyRolePresetToDraft = (role: UserRole) => {
    setAdminDraftRole(role);
    const p = ROLE_PERMISSION_PRESETS[role];
    setAdminDraftPerms({
      canTradeSpot: p.canTradeSpot,
      canTradeFutures: p.canTradeFutures,
      canTradeStocks: p.canTradeStocks,
      canTradeP2p: p.canTradeP2p,
      canUseAiSignals: p.canUseAiSignals,
      canExportReports: p.canExportReports,
      canModifyRiskLimits: p.canModifyRiskLimits,
      canSwitchLiveMode: p.canSwitchLiveMode,
      maxLeverageAllowed: p.maxLeverageAllowed,
      maxDailyLossUsdt: p.maxDailyLossUsdt,
    });
  };

  const handleAdminSaveUser = async (targetUid: string) => {
    setAdminNotice(null);
    const ok = await auth.adminUpdateUserAccess({
      targetUid,
      role: adminDraftRole,
      accountStatus: adminDraftStatus,
      perms: adminDraftPerms,
    });
    if (ok) {
      setAdminNotice(`Updated RBAC role & permissions for ${targetUid.slice(0, 10)}…`);
      setEditingUid(null);
      await handleLoadAdminUsers();
    }
  };

  const TABS: Array<{ id: RoadmapTabId; label: string; icon: React.ReactNode }> = [
    { id: 'cell', label: 'Phase 1 Cell', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'roadmap', label: '6-Phase Roadmap', icon: <Milestone className="w-3.5 h-3.5" /> },
    { id: 'account', label: 'Account & Auth', icon: <UserCheck className="w-3.5 h-3.5" /> },
    { id: 'permissions', label: 'Permissions & RBAC', icon: <KeyRound className="w-3.5 h-3.5" /> },
  ];

  const safePhoto =
    auth.profile?.photoUrl && auth.profile.photoUrl.startsWith('https://')
      ? auth.profile.photoUrl
      : undefined;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-sm border border-[#0ECB81]/35 bg-[#0ECB81]/12 text-[#0ECB81] font-mono text-[10px] font-semibold uppercase tracking-wider">
                Deliverable · Working Application Cell
              </span>
              <span className="font-mono text-[11px] text-[#6E7785]">
                6-Phase Development Roadmap
              </span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#F8FAFC]">
              Development Roadmap & Account Cell
            </h1>
            <p className="text-xs sm:text-sm text-[#848E9C] max-w-2xl">
              Live Phase 1 foundation verification (dashboard shell, Google authentication, Cloud Firestore database, Express backend, market data feeds, and RBAC permissions) paired with the interactive 6-phase tracker.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={probe.running}
              onClick={() => void runConnectivityCheck()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.05] disabled:opacity-60 text-xs font-medium text-[#EAECEF] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${probe.running ? 'animate-spin' : ''}`} />
              <span>{probe.running ? 'Checking…' : 'Run Live Check'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#14E090] text-[#06070A] text-xs font-semibold cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>{auth.user ? auth.profile?.displayName || 'Account' : 'Sign In / Register'}</span>
            </button>
          </div>
        </div>

        {/* 4-KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1 font-mono tabular-nums">
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">Phase 1 Core Cell</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-base font-bold text-[#0ECB81]">{phase1ReadyCount} / 6</span>
              <span className="text-[10px] text-[#848E9C]">OPERATIONAL</span>
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">6-Phase Progress</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-base font-bold text-[#F8FAFC]">{overallPct}%</span>
              <span className="text-[10px] text-[#848E9C]">
                {completedTasks}/{totalTasks} done
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">Cloud Firestore</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span
                className={`text-base font-bold ${
                  auth.connectivity?.reachable
                    ? 'text-[#0ECB81]'
                    : auth.connectivity?.offline
                      ? 'text-[#F6465D]'
                      : 'text-[#F0B90B]'
                }`}
              >
                {auth.connectivity?.reachable
                  ? 'LIVE'
                  : auth.connectivity?.offline
                    ? 'OFFLINE'
                    : 'WAIT'}
              </span>
              <span className="text-[10px] text-[#848E9C]">
                {auth.connectivity ? `${auth.connectivity.latencyMs} ms` : '9 cols'}
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">Active Role</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-base font-bold text-[#A78BFA] uppercase">
                {auth.profile?.role ?? 'GUEST'}
              </span>
              <span className="text-[10px] text-[#848E9C]">
                {auth.permissions ? `≤${auth.permissions.maxLeverageAllowed}×` : 'Demo'}
              </span>
            </div>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div
          role="tablist"
          aria-label="Development roadmap sections"
          className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/[0.06]"
        >
          {TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={active}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-white/[0.1] text-[#F8FAFC] border border-white/[0.12]'
                    : 'text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Global Auth / Quota Alert Strip */}
      {auth.authError && (
        <div className="rounded-xl border border-[#F6465D]/40 bg-[#1B0B10] px-4 py-3 text-xs text-[#FECDD3] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-[#F6465D] shrink-0 mt-0.5" />
            <div>
              <span>{auth.authError}</span>
              {auth.quotaExceeded && (
                <span className="ml-2 text-[#FDA4AF]">
                  (Resets midnight Pacific ·{' '}
                  <a
                    href={FIREBASE_QUOTA_UPGRADE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline font-semibold text-white"
                  >
                    Upgrade plan →
                  </a>
                  )
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={auth.clearAuthError}
            className="text-[#FDA4AF] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ==================== TAB 1: PHASE 1 CELL ==================== */}
      {activeTab === 'cell' && (
        <div className="space-y-6">
          {/* 6 Phase 1 Deliverable Cards */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold uppercase tracking-wider text-[#CBD5E1]">
                Phase 1 Working Application Cell (6 Deliverables)
              </h2>
              <span className="font-mono text-[11px] text-[#6E7785] tabular-nums">
                Last probe: {formatRelativeTime(probe.lastCheckedAt)}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {phase1Checks.map((item) => (
                <div
                  key={item.num}
                  className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-[#6E7785]">STEP {item.num}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-sm border font-mono text-[10px] font-semibold tracking-wide ${
                          item.statusTone === 'emerald'
                            ? 'border-[#0ECB81]/35 bg-[#0ECB81]/12 text-[#0ECB81]'
                            : item.statusTone === 'amber'
                              ? 'border-[#F0B90B]/35 bg-[#F0B90B]/12 text-[#F0B90B]'
                              : 'border-[#F6465D]/35 bg-[#F6465D]/12 text-[#F6465D]'
                        }`}
                      >
                        {item.statusLabel}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-[#F8FAFC]">{item.title}</h3>
                    <p className="text-xs text-[#848E9C] leading-relaxed">{item.summary}</p>
                  </div>

                  <div className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-[#CBD5E1] tabular-nums">
                      {item.metric}
                    </span>
                    <button
                      type="button"
                      onClick={item.onAction}
                      className="inline-flex items-center gap-1 text-[11px] font-mono text-[#0ECB81] hover:underline cursor-pointer"
                    >
                      <span>{item.actionLabel}</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Cloud Workspace Sync + Backend Endpoints */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Cloud Sync Panel */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                    <CloudUpload className="w-4 h-4 text-[#0ECB81]" />
                    <span>Cloud Workspace Sync</span>
                  </h3>
                  <p className="text-xs text-[#848E9C] mt-0.5">
                    Quota-safe explicit sync for trades, journal reviews, and watchlists.
                  </p>
                </div>
                {auth.user && (
                  <button
                    type="button"
                    disabled={auth.isSyncing}
                    onClick={() => void auth.refreshCloudSummary()}
                    aria-label="Refresh cloud counts"
                    className="p-1.5 rounded-md border border-white/[0.08] text-[#848E9C] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${auth.isSyncing ? 'animate-spin' : ''}`} />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-5 gap-2 font-mono tabular-nums text-center">
                {[
                  { label: 'Trades', val: auth.syncCounts.trades },
                  { label: 'Journal', val: auth.syncCounts.journal },
                  { label: 'Watchlist', val: auth.syncCounts.watchlists },
                  { label: 'Roadmap', val: auth.syncCounts.roadmap },
                  { label: 'Audit', val: auth.syncCounts.auditLogs },
                ].map((c) => (
                  <div
                    key={c.label}
                    className="rounded-lg border border-white/[0.06] bg-[#080A0F] py-2 px-1"
                  >
                    <div className="text-sm font-bold text-[#F8FAFC]">{c.val}</div>
                    <div className="font-sans text-[10px] text-[#6E7785] truncate">{c.label}</div>
                  </div>
                ))}
              </div>

              {syncResultBanner && (
                <div className="rounded-lg border border-[#0ECB81]/35 bg-[#0A1D15] px-3 py-2 text-xs text-[#D1FAE5] flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#0ECB81] shrink-0" />
                  <span>{syncResultBanner}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="font-mono text-[11px] text-[#6E7785]">
                  Last sync: {formatRelativeTime(auth.syncCounts.lastSyncedAt)}
                </span>
                {auth.user ? (
                  <button
                    type="button"
                    disabled={auth.isSyncing}
                    onClick={() => void handleSyncWorkspace()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] disabled:opacity-60 text-[#06070A] text-xs font-semibold cursor-pointer"
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    <span>{auth.isSyncing ? 'Syncing…' : 'Sync Workspace to Cloud'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenAuthModal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#14E090] text-[#06070A] text-xs font-semibold cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Sign In to Sync</span>
                  </button>
                )}
              </div>
            </div>

            {/* Express Backend & Feeds Card */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                    <Server className="w-4 h-4 text-[#38BDF8]" />
                    <span>Backend & Live Data Connections</span>
                  </h3>
                  <p className="text-xs text-[#848E9C] mt-0.5">
                    Express server-side proxy routes & external market feeds.
                  </p>
                </div>
                {probe.backendData && (
                  <span className="font-mono text-[10px] text-[#6E7785]">
                    {probe.backendData.nodeVersion}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3 space-y-1.5">
                  <div className="font-mono uppercase text-[10px] text-[#6E7785]">
                    API Endpoints ({probe.backendData?.backend.endpoints.length ?? 10})
                  </div>
                  <div className="space-y-1 font-mono text-[#CBD5E1]">
                    {(
                      probe.backendData?.backend.endpoints ?? [
                        '/api/platform/status',
                        '/api/binance/status',
                        '/api/binance/markets',
                        '/api/binance/klines',
                        '/api/binance/account',
                        '/api/binance/execute',
                        '/api/ai/status',
                        '/api/ai/explain-setup',
                        '/api/calendar/feed',
                        '/api/errors/report',
                      ]
                    ).map((ep) => (
                      <div key={ep} className="truncate flex items-center gap-1.5">
                        <Check className="w-3 h-3 text-[#0ECB81] shrink-0" />
                        <span className="truncate">{ep}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3 space-y-1.5">
                  <div className="font-mono uppercase text-[10px] text-[#6E7785]">
                    Market Data Feeds ({probe.backendData?.marketData.feeds.length ?? 5})
                  </div>
                  <div className="space-y-1 text-[#CBD5E1]">
                    {(
                      probe.backendData?.marketData.feeds ?? [
                        'Binance Spot & Futures Ticker Stream',
                        'Binance OHLCV Candlestick History',
                        'FairEconomy Weekly Macro Calendar',
                        'Nasdaq 5-Day Earnings Calendar',
                        'Multi-Source Market News RSS (5 feeds)',
                      ]
                    ).map((fd) => (
                      <div key={fd} className="flex items-start gap-1.5">
                        <Check className="w-3 h-3 text-[#38BDF8] shrink-0 mt-0.5" />
                        <span className="leading-snug">{fd}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 9-Collection Firestore Blueprint Table */}
          <section
            id="firestore-schema-table"
            className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-[#0ECB81]" />
                <h3 className="text-sm font-semibold text-[#F8FAFC]">
                  Cloud Firestore Schema (9 Hardened Collections)
                </h3>
              </div>
              <span className="font-mono text-[11px] text-[#6E7785] truncate max-w-full">
                {FIREBASE_PROJECT_ID}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] bg-[#080A0F] text-[10px] font-mono uppercase tracking-wider text-[#6E7785]">
                    <th className="px-4 py-2.5">Collection Path</th>
                    <th className="px-4 py-2.5">Rule Tier</th>
                    <th className="px-4 py-2.5">Isolation</th>
                    <th className="px-4 py-2.5">Purpose</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {SCHEMA_COLLECTIONS.map((col) => (
                    <tr key={col.path} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#EAECEF] whitespace-nowrap">
                        {col.path}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[10px] text-[#38BDF8] whitespace-nowrap">
                        {col.tier}
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-[#CBD5E1] whitespace-nowrap">
                        {col.isolation}
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-[#848E9C] min-w-[240px]">
                        {col.purpose}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 2: 6-PHASE ROADMAP ==================== */}
      {activeTab === 'roadmap' && (
        <div className="space-y-5">
          {/* Overall progress bar + filters */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                <span className="text-[#EAECEF] font-semibold">
                  Overall Ecosystem Progress · {overallPct}%
                </span>
                <span className="text-[#848E9C]">
                  <span className="text-[#0ECB81]">{completedTasks} done</span> ·{' '}
                  <span className="text-[#F0B90B]">{inProgressTasks} active</span> ·{' '}
                  <span>{totalTasks - completedTasks - inProgressTasks} planned</span>
                </span>
              </div>
              <div className="h-2 w-full rounded-sm bg-white/[0.06] overflow-hidden">
                <div
                  className="h-full bg-[#0ECB81] transition-all"
                  style={{ width: `${overallPct}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPhaseFilter('all')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono cursor-pointer border ${
                    phaseFilter === 'all'
                      ? 'border-white/[0.2] bg-white/[0.1] text-[#F8FAFC]'
                      : 'border-white/[0.06] text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  All 6 Phases
                </button>
                {DEVELOPMENT_ROADMAP.map((p) => (
                  <button
                    key={p.phase}
                    type="button"
                    onClick={() => setPhaseFilter(p.phase)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono cursor-pointer border ${
                      phaseFilter === p.phase
                        ? 'border-white/[0.2] bg-white/[0.1] text-[#F8FAFC]'
                        : 'border-white/[0.06] text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    P{p.phase}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter tasks by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as RoadmapTaskStatus | 'all')}
                  className="px-2.5 py-1 rounded-md border border-white/[0.1] bg-[#06070A] text-[11px] font-mono text-[#CBD5E1]"
                >
                  <option value="all">All Statuses</option>
                  <option value="completed">Completed</option>
                  <option value="in_progress">In Progress</option>
                  <option value="planned">Planned</option>
                </select>
                {Object.keys(overrides).length > 0 && (
                  <button
                    type="button"
                    onClick={handleResetRoadmapOverrides}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-white/[0.09] text-[11px] font-mono text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </div>

            <div className="text-[11px] text-[#6E7785]">
              Click any status tag (<span className="font-mono text-[#9DA7B5]">DONE / ACTIVE / PLANNED</span>) to cycle progress.{' '}
              {auth.user
                ? 'Changes auto-sync to your Cloud Firestore workspace.'
                : 'Saved locally — sign in to sync changes across devices.'}
            </div>
          </div>

          {/* Phase Cards */}
          <div className="space-y-4">
            {DEVELOPMENT_ROADMAP.filter(
              (p) => phaseFilter === 'all' || p.phase === phaseFilter
            ).map((phase) => {
              const phaseTasks = phase.tasks.map((t) => ({
                ...t,
                status: overrides[t.key]?.status ?? t.defaultStatus,
                ownerNote: overrides[t.key]?.ownerNote ?? '',
              }));
              const doneCount = phaseTasks.filter((t) => t.status === 'completed').length;
              const pct = Math.round((doneCount / phaseTasks.length) * 100);
              const visibleTasks = phaseTasks.filter(
                (t) => statusFilter === 'all' || t.status === statusFilter
              );
              if (visibleTasks.length === 0) return null;

              return (
                <section
                  key={phase.phase}
                  className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden"
                >
                  <div className="px-5 py-4 border-b border-white/[0.07] bg-[#080A0F] flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="font-mono text-[10px] font-bold tracking-wider uppercase px-1.5 py-0.5 rounded-sm border border-white/[0.12] bg-white/[0.05]"
                          style={{ color: phase.accentHex }}
                        >
                          {phase.code}
                        </span>
                        <span className="text-[11px] font-mono text-[#848E9C]">
                          Deliverable: <strong className="text-[#EAECEF]">{phase.deliverable}</strong>
                        </span>
                      </div>
                      <h3 className="font-display text-base font-bold text-[#F8FAFC]">
                        {phase.title}
                      </h3>
                      <p className="text-xs text-[#848E9C]">{phase.subtitle}</p>
                    </div>

                    <div className="w-36 shrink-0 space-y-1 font-mono tabular-nums text-right">
                      <div className="text-xs font-semibold text-[#F8FAFC]">
                        {doneCount}/{phaseTasks.length} · {pct}%
                      </div>
                      <div className="h-1.5 w-full rounded-sm bg-white/[0.07] overflow-hidden">
                        <div
                          className="h-full transition-all"
                          style={{ width: `${pct}%`, backgroundColor: phase.accentHex }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="divide-y divide-white/[0.05]">
                    {visibleTasks.map((task) => {
                      const st = STATUS_STYLE[task.status];
                      const isEditing = editingNoteKey === task.key;
                      const isSaving = savingTaskKey === task.key;

                      return (
                        <div key={task.key} className="px-5 py-3.5 space-y-2">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              <span className="font-mono text-[11px] text-[#6E7785] pt-0.5 shrink-0 tabular-nums">
                                {phase.phase}.{task.order}
                              </span>
                              <div className="min-w-0 space-y-0.5">
                                <div className="text-sm font-medium text-[#F8FAFC]">
                                  {task.title}
                                </div>
                                <div className="text-xs text-[#848E9C] leading-relaxed">
                                  {task.detail}
                                </div>
                                {task.ownerNote && !isEditing && (
                                  <div className="mt-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.06] bg-[#080A0F] text-[11px] text-[#CBD5E1]">
                                    <span className="font-mono text-[10px] text-[#F0B90B] mr-1.5">
                                      NOTE:
                                    </span>
                                    {task.ownerNote}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() =>
                                  void handleCycleTaskStatus(phase.phase, task.key, task.status)
                                }
                                title="Click to cycle status"
                                className={`px-2 py-1 rounded-sm border font-mono text-[10px] font-semibold tracking-wide cursor-pointer ${st.cls}`}
                              >
                                {isSaving ? 'SAVING…' : st.label}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditing) {
                                    setEditingNoteKey(null);
                                  } else {
                                    setEditingNoteKey(task.key);
                                    setNoteDraft(task.ownerNote);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/[0.08] text-[11px] text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
                              >
                                <FileText className="w-3 h-3" />
                                <span>{task.ownerNote ? 'Edit note' : 'Note'}</span>
                              </button>
                              {task.jumpModule && (
                                <button
                                  type="button"
                                  onClick={() => onJumpToModule(task.jumpModule!)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-white/[0.09] bg-white/[0.03] hover:bg-white/[0.07] text-[11px] font-mono text-[#EAECEF] cursor-pointer"
                                >
                                  <span>{task.jumpLabel ?? 'Open'}</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>

                          {isEditing && (
                            <div className="pl-7 pt-1 flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                maxLength={500}
                                value={noteDraft}
                                onChange={(e) => setNoteDraft(e.target.value)}
                                placeholder="Add milestone decision, blocker, or verification note…"
                                className="flex-1 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#06070A] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
                              />
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleSaveTaskNote(phase.phase, task.key, task.status)
                                  }
                                  className="px-3 py-1.5 rounded-lg bg-[#0ECB81] text-[#06070A] text-xs font-semibold cursor-pointer"
                                >
                                  Save Note
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingNoteKey(null)}
                                  className="px-2.5 py-1.5 rounded-lg border border-white/[0.09] text-xs text-[#848E9C] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: ACCOUNT & AUTH ==================== */}
      {activeTab === 'account' && (
        <div className="space-y-4">
          {!auth.user ? (
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-6 max-w-2xl space-y-4">
              <div className="space-y-1">
                <h2 className="font-display text-lg font-bold text-[#F8FAFC]">
                  Register or Sign In with Google
                </h2>
                <p className="text-xs text-[#848E9C] leading-relaxed">
                  First-time Google sign-in atomically creates your public workspace profile, isolated owner-only private PII document, default RBAC permissions, and initial security audit log entry inside Cloud Firestore.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={auth.isSigningIn}
                  onClick={() => void auth.signInWithGoogle()}
                  className="px-4 py-2.5 rounded-lg bg-[#F8FAFC] hover:bg-[#E2E8F0] disabled:opacity-60 text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  {auth.isSigningIn ? 'Opening Google Sign-In…' : 'Continue with Google'}
                </button>
                <span className="text-[11px] font-mono text-[#6E7785]">
                  Project: {FIREBASE_PROJECT_ID}
                </span>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <form
                onSubmit={(e) => void handleSaveProfileTab(e)}
                className="lg:col-span-2 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.07]">
                  <div className="flex items-center gap-3 min-w-0">
                    {safePhoto ? (
                      <img
                        src={safePhoto}
                        alt={auth.profile?.displayName || 'Trader avatar'}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-md object-cover border border-white/[0.12] shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-md border border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B] font-mono text-sm font-bold flex items-center justify-center shrink-0">
                        {(auth.profile?.displayName || 'TR').slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#F8FAFC] truncate">
                        {auth.profile?.displayName}
                      </div>
                      <div className="text-xs font-mono text-[#848E9C] truncate">
                        {auth.privateInfo?.email || auth.user.email}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {auth.profile && (
                      <span
                        className={`px-2 py-0.5 rounded-sm border font-mono text-[10px] font-semibold uppercase ${
                          ROLE_LABELS[auth.profile.role].badgeClass
                        }`}
                      >
                        {ROLE_LABELS[auth.profile.role].label}
                      </span>
                    )}
                  </div>
                </div>

                {profileNotice && (
                  <div className="rounded-lg border border-[#0ECB81]/35 bg-[#0A1D15] px-3.5 py-2.5 text-xs text-[#D1FAE5] flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#0ECB81] shrink-0" />
                    <span>{profileNotice}</span>
                  </div>
                )}

                {/* Non-PII Profile */}
                <div className="space-y-3">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-[#6E7785] flex items-center gap-1.5">
                    <LayoutGrid className="w-3.5 h-3.5 text-[#0ECB81]" />
                    <span>Public Workspace Profile (/users/&#123;uid&#125;)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs text-[#9DA7B5]">Display Name</span>
                      <input
                        type="text"
                        required
                        maxLength={80}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-[#9DA7B5]">Display Currency</span>
                      <select
                        value={preferredCurrency}
                        onChange={(e) => setPreferredCurrency(e.target.value as DisplayCurrency)}
                        className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                      >
                        <option value="KES">KSh (KES)</option>
                        <option value="USDT">USDT</option>
                        <option value="USD">USD ($)</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-[#9DA7B5]">Timezone</span>
                      <select
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                      >
                        <option value="Africa/Nairobi">Africa/Nairobi (E.A.T, UTC+3)</option>
                        <option value="UTC">UTC (UTC+0)</option>
                        <option value="Europe/London">Europe/London</option>
                        <option value="America/New_York">America/New_York</option>
                        <option value="Asia/Dubai">Asia/Dubai (UTC+4)</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-[#9DA7B5]">Experience Level</span>
                      <select
                        value={experienceLevel}
                        onChange={(e) => setExperienceLevel(e.target.value as ExperienceLevel)}
                        className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                      >
                        <option value="beginner">Beginner</option>
                        <option value="intermediate">Intermediate</option>
                        <option value="advanced">Advanced</option>
                        <option value="institutional">Institutional / Desk</option>
                      </select>
                    </label>
                  </div>
                </div>

                {/* Isolated PII */}
                <div className="space-y-3 pt-3 border-t border-white/[0.07]">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-[#6E7785] flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>Isolated Private PII (/users/&#123;uid&#125;/private/info)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs text-[#9DA7B5]">Country</span>
                      <input
                        type="text"
                        maxLength={64}
                        value={country}
                        onChange={(e) => setCountry(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-[#9DA7B5]">Phone (Optional)</span>
                      <input
                        type="tel"
                        maxLength={32}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+254 7XX XXX"
                        className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-[#9DA7B5]">M-Pesa Alias</span>
                      <input
                        type="text"
                        maxLength={64}
                        value={mpesaAlias}
                        onChange={(e) => setMpesaAlias(e.target.value)}
                        placeholder="Optional handle"
                        className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                      />
                    </label>
                  </div>
                </div>

                <div className="pt-3 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void auth.signOutUser()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.09] text-xs text-[#F6465D] hover:bg-[#F6465D]/10 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                  <button
                    type="submit"
                    disabled={auth.isSyncing}
                    className="px-4 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#14E090] disabled:opacity-60 text-[#06070A] text-xs font-semibold cursor-pointer"
                  >
                    {auth.isSyncing ? 'Saving…' : 'Save Account Settings'}
                  </button>
                </div>
              </form>

              {/* Right Column: Session & Cloud Info */}
              <div className="space-y-4">
                <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3 text-xs">
                  <div className="font-semibold text-[#F8FAFC]">Cloud Database Connection</div>
                  <div className="space-y-2 font-mono text-[11px]">
                    <div className="flex justify-between gap-2">
                      <span className="text-[#6E7785]">Project</span>
                      <span className="text-[#EAECEF] truncate">{FIREBASE_PROJECT_ID}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#6E7785]">Database</span>
                      <span className="text-[#EAECEF] truncate" title={FIREBASE_DATABASE_ID}>
                        {FIREBASE_DATABASE_ID.slice(0, 18)}…
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#6E7785]">Status</span>
                      <span className="text-[#0ECB81]">
                        {auth.profile?.accountStatus.toUpperCase() ?? 'ACTIVE'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#6E7785]">Email Verified</span>
                      <span className="text-[#0ECB81]">
                        {auth.user.emailVerified ? 'YES' : 'NO'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
                  <div className="text-xs font-semibold text-[#F8FAFC]">On-Demand Backup</div>
                  <p className="text-[11px] text-[#848E9C]">
                    Back up new local trades ({store.tradeHistory.length}), journal entries ({store.journalEntries.length}), and watchlist items ({store.favorites.length}) to Firestore.
                  </p>
                  <button
                    type="button"
                    disabled={auth.isSyncing}
                    onClick={() => void handleSyncWorkspace()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] disabled:opacity-60 text-[#06070A] text-xs font-semibold cursor-pointer"
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    <span>{auth.isSyncing ? 'Syncing…' : 'Sync Workspace Now'}</span>
                  </button>
                  {syncResultBanner && (
                    <div className="text-[11px] text-[#0ECB81]">{syncResultBanner}</div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 4: PERMISSIONS & RBAC ==================== */}
      {activeTab === 'permissions' && (
        <div className="space-y-6">
          {/* Active Capabilities + Personal Risk Limits */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#A78BFA]" />
                    <span>Your Active Permissions</span>
                  </h2>
                  <p className="text-xs text-[#848E9C] mt-0.5">
                    {auth.profile
                      ? ROLE_LABELS[auth.profile.role].desc
                      : 'Sign in with Google to activate Firestore-enforced role permissions.'}
                  </p>
                </div>
                {auth.profile && (
                  <span
                    className={`px-2 py-0.5 rounded-sm border font-mono text-[10px] font-semibold uppercase ${
                      ROLE_LABELS[auth.profile.role].badgeClass
                    }`}
                  >
                    {auth.profile.role}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                {CAPABILITY_ROWS.map((cap) => {
                  const enabled = auth.permissions
                    ? auth.permissions[cap.key]
                    : ROLE_PERMISSION_PRESETS.trader[cap.key];
                  return (
                    <div
                      key={cap.key}
                      className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#EAECEF] truncate">
                          {cap.label}
                        </div>
                        <div className="text-[11px] text-[#6E7785] truncate">{cap.desc}</div>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded-sm border font-mono text-[10px] font-semibold shrink-0 ${
                          enabled
                            ? 'border-[#0ECB81]/35 bg-[#0ECB81]/12 text-[#0ECB81]'
                            : 'border-white/[0.1] bg-white/[0.03] text-[#6E7785]'
                        }`}
                      >
                        {enabled ? 'ALLOW' : 'DENY'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Personal Risk Limit Form */}
            <form
              onSubmit={(e) => void handleSaveRiskLimits(e)}
              className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[#F8FAFC]">Personal Risk Guardrails</h3>
                <p className="text-xs text-[#848E9C]">
                  Stored in your Firestore permissions document. Standard accounts are server-capped at 10× leverage and $5,000 daily loss.
                </p>

                <label className="block space-y-1">
                  <span className="text-xs text-[#9DA7B5]">
                    Max Leverage Allowed (1–{auth.isAdmin ? 125 : 10}×)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={auth.isAdmin ? 125 : 10}
                    value={maxLevInput}
                    disabled={!auth.user || !auth.permissions?.canModifyRiskLimits}
                    onChange={(e) => setMaxLevInput(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] font-mono text-xs text-[#F8FAFC] tabular-nums disabled:opacity-50"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs text-[#9DA7B5]">
                    Daily Loss Cap (USDT · max {auth.isAdmin ? '10M' : '5,000'})
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={auth.isAdmin ? 10_000_000 : 5000}
                    step={50}
                    value={maxLossInput}
                    disabled={!auth.user || !auth.permissions?.canModifyRiskLimits}
                    onChange={(e) => setMaxLossInput(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] font-mono text-xs text-[#F8FAFC] tabular-nums disabled:opacity-50"
                  />
                </label>

                {riskNotice && (
                  <div className="text-[11px] text-[#0ECB81]">{riskNotice}</div>
                )}
              </div>

              {auth.user ? (
                <button
                  type="submit"
                  disabled={auth.isSyncing || !auth.permissions?.canModifyRiskLimits}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#14E090] disabled:opacity-50 text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  {auth.isSyncing ? 'Updating…' : 'Save Risk Caps'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenAuthModal}
                  className="w-full px-3.5 py-2 rounded-lg border border-white/[0.1] text-xs text-[#EAECEF] hover:bg-white/[0.05] cursor-pointer"
                >
                  Sign In to Customize
                </button>
              )}
            </form>
          </div>

          {/* 4-Role Comparison Matrix */}
          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/[0.07]">
              <h3 className="text-sm font-semibold text-[#F8FAFC]">4-Tier RBAC Role Matrix</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] bg-[#080A0F] font-mono text-[10px] uppercase tracking-wider text-[#6E7785]">
                    <th className="px-4 py-2.5">Capability</th>
                    {(['viewer', 'trader', 'manager', 'admin'] as UserRole[]).map((r) => (
                      <th key={r} className="px-4 py-2.5 text-center">
                        {r}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                  {CAPABILITY_ROWS.map((cap) => (
                    <tr key={cap.key} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-2 font-sans text-[#EAECEF]">{cap.label}</td>
                      {(['viewer', 'trader', 'manager', 'admin'] as UserRole[]).map((r) => {
                        const allowed = ROLE_PERMISSION_PRESETS[r][cap.key];
                        return (
                          <td key={r} className="px-4 py-2 text-center">
                            {allowed ? (
                              <span className="text-[#0ECB81]">YES</span>
                            ) : (
                              <span className="text-[#4B5563]">—</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  <tr className="bg-[#080A0F]/60">
                    <td className="px-4 py-2 font-sans text-[#CBD5E1]">Default Max Leverage</td>
                    {(['viewer', 'trader', 'manager', 'admin'] as UserRole[]).map((r) => (
                      <td key={r} className="px-4 py-2 text-center text-[#F0B90B]">
                        {ROLE_PERMISSION_PRESETS[r].maxLeverageAllowed}×
                      </td>
                    ))}
                  </tr>
                  <tr className="bg-[#080A0F]/60">
                    <td className="px-4 py-2 font-sans text-[#CBD5E1]">Default Daily Loss Cap</td>
                    {(['viewer', 'trader', 'manager', 'admin'] as UserRole[]).map((r) => (
                      <td key={r} className="px-4 py-2 text-center text-[#CBD5E1]">
                        ${ROLE_PERMISSION_PRESETS[r].maxDailyLossUsdt.toLocaleString()}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Admin Access Console (verified admin only) */}
          {auth.isAdmin && (
            <section className="rounded-xl border border-[#A78BFA]/30 bg-[#0B0E13] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-white/[0.07] bg-[#130E1D] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#A78BFA]" />
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">
                    Admin RBAC Access Console
                  </h3>
                  <span className="px-1.5 py-0.5 rounded-sm border border-[#A78BFA]/40 bg-[#A78BFA]/15 font-mono text-[10px] text-[#DDD6FE]">
                    ADMIN
                  </span>
                </div>
                <button
                  type="button"
                  disabled={adminLoading}
                  onClick={() => void handleLoadAdminUsers()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#A78BFA] hover:bg-[#C4B5FD] disabled:opacity-60 text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${adminLoading ? 'animate-spin' : ''}`} />
                  <span>{adminLoadedOnce ? 'Refresh Users' : 'Load Registered Users'}</span>
                </button>
              </div>

              <div className="p-4 space-y-3">
                {adminNotice && (
                  <div className="rounded-lg border border-[#0ECB81]/35 bg-[#0A1D15] px-3 py-2 text-xs text-[#D1FAE5]">
                    {adminNotice}
                  </div>
                )}

                {!adminLoadedOnce ? (
                  <p className="text-xs text-[#848E9C]">
                    Click <strong>Load Registered Users</strong> to query up to 50 accounts and manage roles, account status, leverage caps, and capability flags. Every update logs an immutable audit event.
                  </p>
                ) : adminUsers.length === 0 ? (
                  <p className="text-xs text-[#848E9C]">No registered user documents found yet.</p>
                ) : (
                  <div className="space-y-2.5">
                    {adminUsers.map((u) => {
                      const isEd = editingUid === u.profile.uid;
                      return (
                        <div
                          key={u.profile.uid}
                          className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-3.5 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-2">
                                <span>{u.profile.displayName}</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded-sm border font-mono text-[10px] uppercase ${
                                    ROLE_LABELS[u.profile.role].badgeClass
                                  }`}
                                >
                                  {u.profile.role}
                                </span>
                                <span
                                  className={`font-mono text-[10px] uppercase ${
                                    u.profile.accountStatus === 'active'
                                      ? 'text-[#0ECB81]'
                                      : u.profile.accountStatus === 'restricted'
                                        ? 'text-[#F0B90B]'
                                        : 'text-[#F6465D]'
                                  }`}
                                >
                                  {u.profile.accountStatus}
                                </span>
                              </div>
                              <div className="font-mono text-[10px] text-[#6E7785] mt-0.5">
                                UID: {u.profile.uid} · Max {u.permissions?.maxLeverageAllowed ?? 10}× · {u.profile.preferredCurrency}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => (isEd ? setEditingUid(null) : beginEditUser(u))}
                              className="px-2.5 py-1 rounded-md border border-white/[0.1] text-[11px] font-mono text-[#EAECEF] hover:bg-white/[0.06] cursor-pointer"
                            >
                              {isEd ? 'Close' : 'Edit Access'}
                            </button>
                          </div>

                          {isEd && (
                            <div className="pt-3 border-t border-white/[0.07] space-y-3">
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                                <label className="space-y-1">
                                  <span className="text-[11px] text-[#848E9C]">Role (applies preset)</span>
                                  <select
                                    value={adminDraftRole}
                                    onChange={(e) => applyRolePresetToDraft(e.target.value as UserRole)}
                                    className="w-full px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                                  >
                                    <option value="viewer">Viewer</option>
                                    <option value="trader">Trader</option>
                                    <option value="manager">Manager</option>
                                    <option value="admin">Admin</option>
                                  </select>
                                </label>
                                <label className="space-y-1">
                                  <span className="text-[11px] text-[#848E9C]">Account Status</span>
                                  <select
                                    value={adminDraftStatus}
                                    onChange={(e) =>
                                      setAdminDraftStatus(e.target.value as AccountStatus)
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC]"
                                  >
                                    <option value="active">Active</option>
                                    <option value="restricted">Restricted</option>
                                    <option value="suspended">Suspended</option>
                                  </select>
                                </label>
                                <label className="space-y-1">
                                  <span className="text-[11px] text-[#848E9C]">Max Leverage</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={125}
                                    value={adminDraftPerms.maxLeverageAllowed}
                                    onChange={(e) =>
                                      setAdminDraftPerms((p) => ({
                                        ...p,
                                        maxLeverageAllowed: Number(e.target.value),
                                      }))
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] font-mono text-xs text-[#F8FAFC]"
                                  />
                                </label>
                                <label className="space-y-1">
                                  <span className="text-[11px] text-[#848E9C]">Daily Loss Cap ($)</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={10_000_000}
                                    value={adminDraftPerms.maxDailyLossUsdt}
                                    onChange={(e) =>
                                      setAdminDraftPerms((p) => ({
                                        ...p,
                                        maxDailyLossUsdt: Number(e.target.value),
                                      }))
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] font-mono text-xs text-[#F8FAFC]"
                                  />
                                </label>
                              </div>

                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                {CAPABILITY_ROWS.map((cap) => (
                                  <label
                                    key={cap.key}
                                    className="flex items-center gap-1.5 text-[11px] text-[#CBD5E1] cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={adminDraftPerms[cap.key]}
                                      onChange={(e) =>
                                        setAdminDraftPerms((p) => ({
                                          ...p,
                                          [cap.key]: e.target.checked,
                                        }))
                                      }
                                      className="accent-[#A78BFA]"
                                    />
                                    <span className="truncate">{cap.label}</span>
                                  </label>
                                ))}
                              </div>

                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingUid(null)}
                                  className="px-3 py-1.5 rounded-md border border-white/[0.09] text-xs text-[#848E9C] cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={auth.isSyncing}
                                  onClick={() => void handleAdminSaveUser(u.profile.uid)}
                                  className="px-3.5 py-1.5 rounded-md bg-[#0ECB81] text-[#06070A] text-xs font-semibold cursor-pointer"
                                >
                                  {auth.isSyncing ? 'Saving…' : 'Save Access Rules'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Append-only Cloud Security Audit Log */}
          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#38BDF8]" />
                <h3 className="text-sm font-semibold text-[#F8FAFC]">
                  Cloud Security Audit Log (Append-Only)
                </h3>
              </div>
              {auth.user && (
                <button
                  type="button"
                  disabled={auth.isSyncing}
                  onClick={() => void auth.refreshCloudSummary()}
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${auth.isSyncing ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              )}
            </div>
            {!auth.user ? (
              <div className="p-5 text-xs text-[#848E9C]">
                Sign in with Google to view your immutable Firestore security events.
              </div>
            ) : auth.auditLogs.length === 0 ? (
              <div className="p-5 text-xs text-[#848E9C]">
                No audit events recorded yet. Profile updates, syncs, and RBAC changes appear here.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.05]">
                {auth.auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="px-5 py-3 flex flex-wrap items-start justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                        <span className="px-1.5 py-0.5 rounded-sm border border-white/[0.1] bg-white/[0.04] text-[#CBD5E1]">
                          {log.category}
                        </span>
                        <span
                          className={
                            log.severity === 'ok'
                              ? 'text-[#0ECB81]'
                              : log.severity === 'warn'
                                ? 'text-[#F0B90B]'
                                : 'text-[#F6465D]'
                          }
                        >
                          {log.action}
                        </span>
                      </div>
                      <div className="text-[#CBD5E1]">{log.summary}</div>
                    </div>
                    <span className="font-mono text-[10px] text-[#6E7785] tabular-nums shrink-0">
                      {new Date(log.createdAtMs).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Humble security rules review reminder */}
          <div className="rounded-xl border border-white/[0.07] bg-[#080A0F] px-4 py-3 flex items-start gap-2.5 text-xs text-[#848E9C]">
            <ShieldAlert className="w-4 h-4 text-[#F0B90B] shrink-0 mt-0.5" />
            <span>
              Security rules are automatically generated as a baseline starting point and cannot guarantee against all edge cases. We recommend reviewing and testing your deployed Firestore rules carefully before sharing the workspace broadly or enabling live trading.
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
