import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  FirestoreConnectivityResult,
  OperationType,
  auth,
  db,
  getLastFirestoreConnectivity,
  googleProvider,
  handleFirestoreError,
  isQuotaExceededError,
  testConnection,
} from '../firebase';
import { detectAccidentalSensitiveInput } from '../utils/credentialGuard';
import {
  AccountPermissions,
  AccountStatus,
  AdminNotification,
  AdminNotificationSeverity,
  BOOTSTRAP_ADMIN_EMAIL,
  BillingCycle,
  BillingPaymentMethod,
  BillingRequestStatus,
  CloudPortfolioSnapshot,
  CloudSecurityAuditLog,
  CloudSyncCounts,
  CommGroup,
  CommGroupMember,
  CommGroupMessage,
  DEFAULT_PLATFORM_LAUNCH_CONFIG,
  DailyUsageQuota,
  ExperienceLevel,
  GroupVisibility,
  PlatformLaunchConfig,
  ROLE_PERMISSION_PRESETS,
  SUBSCRIPTION_PLANS,
  SubscriptionStatus,
  SubscriptionTier,
  SupportCategory,
  SupportMessage,
  SupportSeverity,
  SupportStatus,
  SupportThread,
  UsageMetricKey,
  UserPrivateInfo,
  UserProfilePublic,
  UserRole,
  UserSubscription,
  getEatDayKey,
  getTierDailyLimits,
} from '../types/account';
import { DisplayCurrency, JournalEntry, TradeRecord, TradingMode } from '../types/trading';
import { RoadmapTaskStatus } from '../data/roadmapData';
import { captureError } from '../utils/errorCollector';
import { binanceApi } from '../services/binanceClient';

const SAFE_ID_RE = /[^a-zA-Z0-9_\-]/g;

function sanitizeDocId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = String(raw || '')
    .replace(SAFE_ID_RE, '_')
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}_${Date.now()}`;
}

function clampStr(v: unknown, maxLen: number): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function clampNum(v: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function tsToMs(v: unknown): number {
  if (v instanceof Timestamp) return v.toMillis();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v && typeof v === 'object' && 'toMillis' in v && typeof (v as { toMillis: () => number }).toMillis === 'function') {
    return (v as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export interface AdminUserSummary {
  profile: UserProfilePublic;
  permissions: AccountPermissions | null;
  subscription: UserSubscription | null;
  todayUsage: DailyUsageQuota | null;
  portfolio: CloudPortfolioSnapshot | null;
  isAdminRegistry: boolean;
}

export interface UsageConsumeResult {
  allowed: boolean;
  used: number;
  limit: number;
  remaining: number;
  reason?: string;
}

interface AuthContextValue {
  authReady: boolean;
  user: User | null;
  profile: UserProfilePublic | null;
  privateInfo: UserPrivateInfo | null;
  permissions: AccountPermissions | null;
  portfolioSnapshot: CloudPortfolioSnapshot | null;
  subscription: UserSubscription | null;
  todayUsage: DailyUsageQuota;
  dailyLimits: Record<UsageMetricKey, number>;
  launchConfig: PlatformLaunchConfig;
  auditLogs: CloudSecurityAuditLog[];
  syncCounts: CloudSyncCounts;
  isAdmin: boolean;
  isSigningIn: boolean;
  isSyncing: boolean;
  isNewRegistration: boolean;
  dismissOnboarding: () => void;
  authError: string | null;
  quotaExceeded: boolean;
  clearAuthError: () => void;
  connectivity: FirestoreConnectivityResult | null;
  pingDatabase: () => Promise<FirestoreConnectivityResult>;
  signInWithGoogle: () => Promise<boolean>;
  signOutUser: () => Promise<void>;
  saveAccountSettings: (params: {
    displayName: string;
    preferredCurrency: DisplayCurrency;
    timezone: string;
    experienceLevel: ExperienceLevel;
    country: string;
    phone?: string;
    mpesaAlias?: string;
    markOnboardingComplete?: boolean;
  }) => Promise<boolean>;
  updatePersonalRiskLimits: (maxLeverageAllowed: number, maxDailyLossUsdt: number) => Promise<boolean>;
  savePortfolioSnapshot: (params: {
    label: string;
    tradingMode: TradingMode;
    displayCurrency: DisplayCurrency;
    totalEquityUsdt: number;
    availableUsdt: number;
    kesWalletBalance: number;
    unrealizedPnlUsdt: number;
    realizedPnlTotalUsdt: number;
    openFuturesCount: number;
    spotHoldingsCount: number;
    stockHoldingsCount: number;
    p2pOrdersCount: number;
    holdingsSummaryJson: string;
  }) => Promise<boolean>;
  loadPortfolioSnapshot: () => Promise<CloudPortfolioSnapshot | null>;
  requestSubscriptionUpgrade: (params: {
    requestedTier: 'pro' | 'institutional';
    billingCycle: BillingCycle;
    paymentMethod: BillingPaymentMethod;
    paymentRef: string;
  }) => Promise<boolean>;
  cancelOrDowngradeSubscription: (
    mode: 'cancel_request' | 'toggle_renew' | 'downgrade_free',
    autoRenewVal?: boolean
  ) => Promise<boolean>;
  consumeUsageQuota: (metric: UsageMetricKey) => Promise<UsageConsumeResult>;
  syncWorkspaceToCloud: (params: {
    trades: TradeRecord[];
    journalEntries: JournalEntry[];
    watchlistSymbols: Array<{ symbol: string; market: 'CRYPTO' | 'US_STOCK' | 'ETF' | 'NSE' | 'FUTURES'; note?: string }>;
    silent?: boolean;
  }) => Promise<{ tradesAdded: number; journalAdded: number; watchlistAdded: number } | null>;
  loadWorkspaceFromCloud: () => Promise<{
    trades: TradeRecord[];
    journalEntries: JournalEntry[];
    watchlistSymbols: string[];
    snapshotBackup: Record<string, unknown> | null;
  } | null>;
  saveRoadmapTaskCloud: (params: {
    phase: number;
    taskKey: string;
    status: RoadmapTaskStatus;
    ownerNote: string;
  }) => Promise<boolean>;
  loadRoadmapTasksCloud: () => Promise<Record<string, { status: RoadmapTaskStatus; ownerNote: string; updatedAt: number }>>;
  appendAuditLog: (
    category: CloudSecurityAuditLog['category'],
    severity: CloudSecurityAuditLog['severity'],
    action: string,
    summary: string
  ) => Promise<void>;
  refreshCloudSummary: () => Promise<void>;
  adminLoadUsers: () => Promise<AdminUserSummary[]>;
  adminUpdateUserAccess: (params: {
    targetUid: string;
    role: UserRole;
    accountStatus: AccountStatus;
    perms: Omit<AccountPermissions, 'uid' | 'role' | 'updatedBy' | 'createdAtMs' | 'updatedAtMs'>;
  }) => Promise<boolean>;
  adminUpdateSubscription: (params: {
    targetUid: string;
    tier: SubscriptionTier;
    status: SubscriptionStatus;
    billingStatus: BillingRequestStatus;
    billingCycle: BillingCycle;
    autoRenew: boolean;
    adminNote: string;
    durationDays?: number;
  }) => Promise<boolean>;
  adminResetUserUsage: (targetUid: string) => Promise<boolean>;
  adminSetAdminRegistry: (targetUid: string, grant: boolean) => Promise<boolean>;
  adminSaveLaunchConfig: (
    cfg: Omit<PlatformLaunchConfig, 'updatedBy' | 'updatedAtMs'>
  ) => Promise<boolean>;
  supportThreads: SupportThread[];
  notifications: AdminNotification[];
  readNotificationIds: string[];
  unreadNotificationsCount: number;
  escalatedSupportCount: number;
  refreshCommunicationData: () => Promise<void>;
  loadThreadMessages: (threadId: string, ownerUid: string) => Promise<SupportMessage[]>;
  sendSupportMessage: (params: {
    threadId?: string;
    message: string;
    category?: SupportCategory;
    context?: { module?: string; tradingMode?: string; binanceEnv?: string };
  }) => Promise<{ threadId: string; escalated: boolean; messages: SupportMessage[] } | null>;
  escalateSupportThread: (threadId: string, reason?: string) => Promise<boolean>;
  resolveSupportThread: (threadId: string) => Promise<boolean>;
  sendAdminSupportReply: (
    threadId: string,
    ownerUid: string,
    body: string,
    resolveAfter?: boolean
  ) => Promise<boolean>;
  createAdminNotification: (params: {
    title: string;
    body: string;
    severity: AdminNotificationSeverity;
    targetUid: string;
    actionModule?: string;
  }) => Promise<boolean>;
  markNotificationRead: (notificationId: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  commGroups: CommGroup[];
  myGroupIds: string[];
  loadGroupMembers: (groupId: string) => Promise<CommGroupMember[]>;
  loadGroupMessages: (groupId: string) => Promise<CommGroupMessage[]>;
  createCommGroup: (params: {
    name: string;
    description: string;
    visibility: GroupVisibility;
    aiEnabled: boolean;
  }) => Promise<CommGroup | null>;
  joinPublicCommGroup: (groupId: string) => Promise<boolean>;
  leaveCommGroup: (groupId: string) => Promise<boolean>;
  addMemberToCommGroup: (
    groupId: string,
    targetUid: string,
    displayName: string
  ) => Promise<boolean>;
  removeMemberFromCommGroup: (groupId: string, targetUid: string) => Promise<boolean>;
  sendCommGroupMessage: (params: {
    groupId: string;
    message: string;
    askAi?: boolean;
    context?: { module?: string; tradingMode?: string; binanceEnv?: string };
  }) => Promise<CommGroupMessage[] | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const EMPTY_COUNTS: CloudSyncCounts = {
  trades: 0,
  journal: 0,
  watchlists: 0,
  roadmap: 0,
  auditLogs: 0,
  lastSyncedAt: null,
};

function mapProfileDoc(data: Record<string, unknown>, uid: string): UserProfilePublic {
  return {
    uid,
    displayName: String(data.displayName ?? 'Trader'),
    photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : undefined,
    role: (data.role as UserRole) ?? 'trader',
    accountStatus: (data.accountStatus as AccountStatus) ?? 'active',
    preferredCurrency: (data.preferredCurrency as DisplayCurrency) ?? 'USDT',
    timezone: String(data.timezone ?? 'Africa/Nairobi'),
    experienceLevel: (data.experienceLevel as ExperienceLevel) ?? 'intermediate',
    tradingMode: data.tradingMode === 'LIVE' ? 'LIVE' : 'DEMO',
    onboardingCompleted: Boolean(data.onboardingCompleted),
    createdAtMs: tsToMs(data.createdAt),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

function mapPermissionsDoc(data: Record<string, unknown>, uid: string): AccountPermissions {
  const role = (data.role as UserRole) ?? 'trader';
  const preset = ROLE_PERMISSION_PRESETS[role] ?? ROLE_PERMISSION_PRESETS.trader;
  return {
    uid,
    role,
    canTradeSpot: typeof data.canTradeSpot === 'boolean' ? data.canTradeSpot : preset.canTradeSpot,
    canTradeFutures: typeof data.canTradeFutures === 'boolean' ? data.canTradeFutures : preset.canTradeFutures,
    canTradeStocks: typeof data.canTradeStocks === 'boolean' ? data.canTradeStocks : preset.canTradeStocks,
    canTradeP2p: typeof data.canTradeP2p === 'boolean' ? data.canTradeP2p : preset.canTradeP2p,
    canUseAiSignals: typeof data.canUseAiSignals === 'boolean' ? data.canUseAiSignals : preset.canUseAiSignals,
    canExportReports: typeof data.canExportReports === 'boolean' ? data.canExportReports : preset.canExportReports,
    canModifyRiskLimits:
      typeof data.canModifyRiskLimits === 'boolean'
        ? data.canModifyRiskLimits
        : preset.canModifyRiskLimits,
    canSwitchLiveMode:
      typeof data.canSwitchLiveMode === 'boolean' ? data.canSwitchLiveMode : preset.canSwitchLiveMode,
    maxLeverageAllowed: clampNum(data.maxLeverageAllowed, 1, 125, preset.maxLeverageAllowed),
    maxDailyLossUsdt: clampNum(data.maxDailyLossUsdt, 0, 10_000_000, preset.maxDailyLossUsdt),
    updatedBy: String(data.updatedBy ?? uid),
    createdAtMs: tsToMs(data.createdAt),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

function mapPortfolioDoc(data: Record<string, unknown>, uid: string): CloudPortfolioSnapshot {
  return {
    uid,
    label: String(data.label ?? 'Primary Workspace Snapshot'),
    tradingMode: data.tradingMode === 'LIVE' ? 'LIVE' : 'DEMO',
    displayCurrency: (data.displayCurrency as DisplayCurrency) ?? 'USDT',
    totalEquityUsdt: clampNum(data.totalEquityUsdt, 0, 1_000_000_000),
    availableUsdt: clampNum(data.availableUsdt, 0, 1_000_000_000),
    kesWalletBalance: clampNum(data.kesWalletBalance, 0, 100_000_000_000),
    unrealizedPnlUsdt: clampNum(data.unrealizedPnlUsdt, -1_000_000_000, 1_000_000_000),
    realizedPnlTotalUsdt: clampNum(data.realizedPnlTotalUsdt, -1_000_000_000, 1_000_000_000),
    openFuturesCount: clampNum(data.openFuturesCount, 0, 500),
    spotHoldingsCount: clampNum(data.spotHoldingsCount, 0, 500),
    stockHoldingsCount: clampNum(data.stockHoldingsCount, 0, 500),
    p2pOrdersCount: clampNum(data.p2pOrdersCount, 0, 2000),
    holdingsSummaryJson: String(data.holdingsSummaryJson ?? '{}').slice(0, 24_000),
    snapshotVersion: clampNum(data.snapshotVersion, 1, 1_000_000, 1),
    createdAtMs: tsToMs(data.createdAt),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

function mapSubscriptionDoc(data: Record<string, unknown>, uid: string): UserSubscription {
  const tierRaw = data.tier;
  const tier: SubscriptionTier =
    tierRaw === 'pro' || tierRaw === 'institutional' ? tierRaw : 'free';
  const statusRaw = data.status;
  const status: SubscriptionStatus =
    statusRaw === 'trialing' || statusRaw === 'past_due' || statusRaw === 'canceled'
      ? statusRaw
      : 'active';
  const cycleRaw = data.billingCycle;
  const billingCycle: BillingCycle = cycleRaw === 'annual' ? 'annual' : 'monthly';
  const bStatRaw = data.billingStatus;
  const billingStatus: BillingRequestStatus =
    bStatRaw === 'pending_review' || bStatRaw === 'approved' || bStatRaw === 'rejected'
      ? bStatRaw
      : 'none';
  const reqTierRaw = data.requestedTier;
  const requestedTier: 'none' | 'pro' | 'institutional' =
    reqTierRaw === 'pro' || reqTierRaw === 'institutional' ? reqTierRaw : 'none';
  const pmRaw = data.paymentMethod;
  const paymentMethod: BillingPaymentMethod =
    pmRaw === 'MPESA' || pmRaw === 'USDT' || pmRaw === 'INVOICE' ? pmRaw : 'NONE';
  return {
    uid,
    tier,
    status,
    billingCycle,
    autoRenew: Boolean(data.autoRenew),
    billingStatus,
    requestedTier,
    paymentMethod,
    paymentRef: String(data.paymentRef ?? '').slice(0, 96),
    adminNote: String(data.adminNote ?? '').slice(0, 240),
    priceUsdMonthly: clampNum(data.priceUsdMonthly, 0, 100_000),
    expiresAtMs: clampNum(data.expiresAtMs, 0, 9_999_999_999_999),
    updatedBy: String(data.updatedBy ?? uid),
    createdAtMs: tsToMs(data.createdAt),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

function mapUsageDoc(data: Record<string, unknown>, uid: string, dayKey: string): DailyUsageQuota {
  return {
    uid,
    dayKey: String(data.dayKey ?? dayKey),
    aiCalls: clampNum(data.aiCalls, 0, 100_000),
    p2pScans: clampNum(data.p2pScans, 0, 100_000),
    ordersPlaced: clampNum(data.ordersPlaced, 0, 100_000),
    reportExports: clampNum(data.reportExports, 0, 100_000),
    cloudSyncs: clampNum(data.cloudSyncs, 0, 100_000),
    createdAtMs: tsToMs(data.createdAt),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

function mapLaunchConfigDoc(data: Record<string, unknown>): PlatformLaunchConfig {
  return {
    registrationOpen:
      typeof data.registrationOpen === 'boolean'
        ? data.registrationOpen
        : DEFAULT_PLATFORM_LAUNCH_CONFIG.registrationOpen,
    maintenanceMode:
      typeof data.maintenanceMode === 'boolean'
        ? data.maintenanceMode
        : DEFAULT_PLATFORM_LAUNCH_CONFIG.maintenanceMode,
    requireVerifiedEmail:
      typeof data.requireVerifiedEmail === 'boolean'
        ? data.requireVerifiedEmail
        : DEFAULT_PLATFORM_LAUNCH_CONFIG.requireVerifiedEmail,
    defaultTier: data.defaultTier === 'pro' ? 'pro' : 'free',
    announcementBanner: String(data.announcementBanner ?? '').slice(0, 240),
    freeAiDaily: clampNum(data.freeAiDaily, 0, 10_000, DEFAULT_PLATFORM_LAUNCH_CONFIG.freeAiDaily),
    freeP2pDaily: clampNum(data.freeP2pDaily, 0, 10_000, DEFAULT_PLATFORM_LAUNCH_CONFIG.freeP2pDaily),
    freeOrdersDaily: clampNum(data.freeOrdersDaily, 0, 10_000, DEFAULT_PLATFORM_LAUNCH_CONFIG.freeOrdersDaily),
    proAiDaily: clampNum(data.proAiDaily, 0, 50_000, DEFAULT_PLATFORM_LAUNCH_CONFIG.proAiDaily),
    proP2pDaily: clampNum(data.proP2pDaily, 0, 50_000, DEFAULT_PLATFORM_LAUNCH_CONFIG.proP2pDaily),
    proOrdersDaily: clampNum(data.proOrdersDaily, 0, 50_000, DEFAULT_PLATFORM_LAUNCH_CONFIG.proOrdersDaily),
    instAiDaily: clampNum(data.instAiDaily, 0, 100_000, DEFAULT_PLATFORM_LAUNCH_CONFIG.instAiDaily),
    instP2pDaily: clampNum(data.instP2pDaily, 0, 100_000, DEFAULT_PLATFORM_LAUNCH_CONFIG.instP2pDaily),
    instOrdersDaily: clampNum(data.instOrdersDaily, 0, 100_000, DEFAULT_PLATFORM_LAUNCH_CONFIG.instOrdersDaily),
    updatedBy: String(data.updatedBy ?? 'system'),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

function createEmptyUsage(uid: string, dayKey = getEatDayKey()): DailyUsageQuota {
  const now = Date.now();
  return {
    uid,
    dayKey,
    aiCalls: 0,
    p2pScans: 0,
    ordersPlaced: 0,
    reportExports: 0,
    cloudSyncs: 0,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

function loadGuestUsage(dayKey = getEatDayKey()): DailyUsageQuota {
  try {
    if (typeof window === 'undefined') return createEmptyUsage('guest', dayKey);
    const raw = window.localStorage.getItem(`tup_guest_usage_${dayKey}`);
    if (!raw) return createEmptyUsage('guest', dayKey);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return mapUsageDoc(parsed, 'guest', dayKey);
  } catch {
    return createEmptyUsage('guest', dayKey);
  }
}

function saveGuestUsage(u: DailyUsageQuota): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(`tup_guest_usage_${u.dayKey}`, JSON.stringify(u));
  } catch {
    // Ignore storage quota errors
  }
}

const METRIC_LABELS: Record<UsageMetricKey, string> = {
  aiCalls: 'AI research calls',
  p2pScans: 'P2P live scans',
  ordersPlaced: 'orders placed',
  reportExports: 'report exports',
  cloudSyncs: 'cloud syncs',
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfilePublic | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [permissions, setPermissions] = useState<AccountPermissions | null>(null);
  const [portfolioSnapshot, setPortfolioSnapshot] = useState<CloudPortfolioSnapshot | null>(null);
  const [subscription, setSubscription] = useState<UserSubscription | null>(null);
  const [todayUsage, setTodayUsage] = useState<DailyUsageQuota>(() => loadGuestUsage());
  const [launchConfig, setLaunchConfig] = useState<PlatformLaunchConfig>(
    DEFAULT_PLATFORM_LAUNCH_CONFIG
  );
  const [auditLogs, setAuditLogs] = useState<CloudSecurityAuditLog[]>([]);
  const [syncCounts, setSyncCounts] = useState<CloudSyncCounts>(EMPTY_COUNTS);
  const [isAdminDoc, setIsAdminDoc] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isNewRegistration, setIsNewRegistration] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [connectivity, setConnectivity] = useState<FirestoreConnectivityResult | null>(() =>
    getLastFirestoreConnectivity()
  );
  const [supportThreads, setSupportThreads] = useState<SupportThread[]>([]);
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>([]);
  const [commGroups, setCommGroups] = useState<CommGroup[]>([]);
  const [myGroupIds, setMyGroupIds] = useState<string[]>([]);

  const isBootstrapAdmin = Boolean(
    user?.emailVerified && user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
  );
  const isAdmin = isBootstrapAdmin || isAdminDoc || profile?.role === 'admin';
  const activeTier: SubscriptionTier = subscription?.tier ?? 'free';
  const dailyLimits = useMemo(
    () => getTierDailyLimits(activeTier, launchConfig),
    [activeTier, launchConfig]
  );

  const captureFriendlyError = useCallback((err: unknown, fallback: string) => {
    if (isQuotaExceededError(err)) {
      setQuotaExceeded(true);
      const msg = 'Cloud Firestore daily free-tier quota exceeded. Quota resets at midnight Pacific.';
      setAuthError(msg);
      captureError({
        source: 'firebase',
        severity: 'warning',
        module: 'Cloud Firestore',
        message: msg,
      });
      return;
    }
    const raw = err instanceof Error ? err.message : String(err ?? '');
    if (raw.includes('auth/popup-closed-by-user') || raw.includes('auth/cancelled-popup-request')) {
      setAuthError('Sign-in popup was closed before completing login.');
      return;
    }
    if (raw.includes('auth/popup-blocked')) {
      const msg = 'Popup was blocked by the browser. Please allow popups for this preview and retry.';
      setAuthError(msg);
      captureError({ source: 'firebase', severity: 'warning', module: 'Firebase Auth', message: msg });
      return;
    }
    if (raw.includes('auth/unauthorized-domain')) {
      const msg = 'This domain is not yet authorized in Firebase Auth settings.';
      setAuthError(msg);
      captureError({ source: 'firebase', severity: 'error', module: 'Firebase Auth', message: msg });
      return;
    }
    if (raw.includes('Missing or insufficient permissions')) {
      const msg = 'Permission denied by Firestore security rules for this action.';
      setAuthError(msg);
      captureError({
        error: err,
        source: 'firebase',
        severity: 'error',
        module: 'Firestore Rules',
        message: msg,
      });
      return;
    }
    const friendly = raw.length > 0 && raw.length < 180 ? raw : fallback;
    setAuthError(friendly);
    captureError({
      error: err,
      source: 'firebase',
      severity: 'error',
      module: 'Firebase Auth / Firestore',
      message: friendly,
    });
  }, []);

  const pingDatabase = useCallback(async () => {
    const res = await testConnection();
    setConnectivity(res);
    return res;
  }, []);

  const loadCloudCountsForUid = useCallback(async (uid: string) => {
    const [tradesSnap, jrnSnap, wlSnap, rmSnap, logsSnap] = await Promise.all([
      getDocs(query(collection(db, 'users', uid, 'trades'), where('uid', '==', uid), limit(50))).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/trades`)
      ),
      getDocs(query(collection(db, 'users', uid, 'journal'), where('uid', '==', uid), limit(50))).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/journal`)
      ),
      getDocs(query(collection(db, 'users', uid, 'watchlists'), where('uid', '==', uid), limit(50))).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/watchlists`)
      ),
      getDocs(query(collection(db, 'users', uid, 'roadmap'), where('uid', '==', uid), limit(50))).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/roadmap`)
      ),
      getDocs(
        query(
          collection(db, 'users', uid, 'auditLogs'),
          where('uid', '==', uid),
          orderBy('createdAt', 'desc'),
          limit(25)
        )
      ).catch(async () => {
        // Fallback without composite index if still building on first boot
        return getDocs(
          query(collection(db, 'users', uid, 'auditLogs'), where('uid', '==', uid), limit(25))
        ).catch((err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/auditLogs`));
      }),
    ]);

    const parsedLogs: CloudSecurityAuditLog[] = logsSnap.docs
      .map((d) => {
        const x = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          uid: String(x.uid ?? uid),
          actorUid: String(x.actorUid ?? uid),
          category: (x.category as CloudSecurityAuditLog['category']) ?? 'SYSTEM',
          severity: (x.severity as CloudSecurityAuditLog['severity']) ?? 'ok',
          action: String(x.action ?? 'EVENT'),
          summary: String(x.summary ?? ''),
          createdAtMs: tsToMs(x.createdAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    setAuditLogs(parsedLogs);
    setSyncCounts({
      trades: tradesSnap.size,
      journal: jrnSnap.size,
      watchlists: wlSnap.size,
      roadmap: rmSnap.size,
      auditLogs: logsSnap.size,
      lastSyncedAt: Date.now(),
    });
  }, []);

  const hydrateOrRegisterUser = useCallback(
    async (fbUser: User) => {
      const uid = fbUser.uid;
      const dayKey = getEatDayKey();
      const profileRef = doc(db, 'users', uid);
      const privRef = doc(db, 'users', uid, 'private', 'info');
      const permRef = doc(db, 'users', uid, 'permissions', 'current');
      const adminRef = doc(db, 'admins', uid);
      const portRef = doc(db, 'users', uid, 'portfolio', 'snapshot');
      const subRef = doc(db, 'users', uid, 'subscription', 'current');
      const usageRef = doc(db, 'users', uid, 'usage', dayKey);
      const cfgRef = doc(db, 'platformConfig', 'launch');

      try {
        const [profSnap, privSnap, permSnap, adminSnap, portSnap, subSnap, usageSnap, cfgSnap] =
          await Promise.all([
            getDoc(profileRef).catch((err) =>
              handleFirestoreError(err, OperationType.GET, `users/${uid}`)
            ),
            getDoc(privRef).catch((err) =>
              handleFirestoreError(err, OperationType.GET, `users/${uid}/private/info`)
            ),
            getDoc(permRef).catch((err) =>
              handleFirestoreError(err, OperationType.GET, `users/${uid}/permissions/current`)
            ),
            getDoc(adminRef).catch(() => null),
            getDoc(portRef).catch(() => null),
            getDoc(subRef).catch(() => null),
            getDoc(usageRef).catch(() => null),
            getDoc(cfgRef).catch(() => null),
          ]);

        if (auth.currentUser?.uid !== uid) return;
        setIsAdminDoc(Boolean(adminSnap?.exists()));
        const loadedCfg = cfgSnap?.exists()
          ? mapLaunchConfigDoc(cfgSnap.data() as Record<string, unknown>)
          : DEFAULT_PLATFORM_LAUNCH_CONFIG;
        setLaunchConfig(loadedCfg);

        const isBootAdmin = Boolean(
          fbUser.emailVerified &&
            fbUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
        );

        if (!profSnap.exists()) {
          // Enforce global registration toggle for new non-admin users
          if (!loadedCfg.registrationOpen && !isBootAdmin && !adminSnap?.exists()) {
            setAuthError(
              'New public registrations are currently paused by the workspace administrator.'
            );
            return;
          }
          // Atomic first-time account registration across split PII, RBAC & baseline subscription
          if (!fbUser.emailVerified) {
            setAuthError('Your Google account email must be verified to register a workspace profile.');
            return;
          }
          const initialRole: UserRole = isBootAdmin ? 'admin' : 'trader';
          const preset = ROLE_PERMISSION_PRESETS[initialRole];
          const safeName = clampStr(
            fbUser.displayName || fbUser.email?.split('@')[0] || 'Trader',
            80
          );
          const safePhoto =
            fbUser.photoURL && fbUser.photoURL.startsWith('https://')
              ? clampStr(fbUser.photoURL, 512)
              : undefined;
          const nowServer = serverTimestamp();

          const batch = writeBatch(db);
          const profilePayload: Record<string, unknown> = {
            uid,
            displayName: safeName,
            role: initialRole,
            accountStatus: 'active',
            preferredCurrency: 'KES',
            timezone: 'Africa/Nairobi',
            experienceLevel: 'intermediate',
            tradingMode: 'DEMO',
            onboardingCompleted: false,
            createdAt: nowServer,
            updatedAt: nowServer,
          };
          if (safePhoto) profilePayload.photoUrl = safePhoto;

          batch.set(profileRef, profilePayload);

          batch.set(privRef, {
            uid,
            email: clampStr(fbUser.email || '', 160),
            country: 'Kenya',
            createdAt: nowServer,
            updatedAt: nowServer,
          });

          batch.set(permRef, {
            uid,
            ...preset,
            updatedBy: uid,
            createdAt: nowServer,
            updatedAt: nowServer,
          });

          batch.set(subRef, {
            uid,
            tier: 'free',
            status: 'active',
            billingCycle: 'monthly',
            autoRenew: false,
            billingStatus: 'none',
            requestedTier: 'none',
            paymentMethod: 'NONE',
            paymentRef: '',
            adminNote: '',
            priceUsdMonthly: 0,
            expiresAtMs: 0,
            updatedBy: uid,
            createdAt: nowServer,
            updatedAt: nowServer,
          });

          const regLogId = sanitizeDocId(`reg_${Date.now()}`);
          batch.set(doc(db, 'users', uid, 'auditLogs', regLogId), {
            uid,
            actorUid: uid,
            category: 'AUTH',
            severity: 'ok',
            action: 'ACCOUNT_REGISTERED',
            summary: clampStr(
              `Registered new ${initialRole.toUpperCase()} account with split PII, RBAC & Starter tier.`,
              320
            ),
            createdAt: nowServer,
          });

          await batch
            .commit()
            .catch((err) => handleFirestoreError(err, OperationType.CREATE, `users/${uid}`));

          const nowMs = Date.now();
          setProfile({
            uid,
            displayName: safeName,
            photoUrl: safePhoto,
            role: initialRole,
            accountStatus: 'active',
            preferredCurrency: 'KES',
            timezone: 'Africa/Nairobi',
            experienceLevel: 'intermediate',
            tradingMode: 'DEMO',
            onboardingCompleted: false,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
          });
          setPrivateInfo({
            uid,
            email: clampStr(fbUser.email || '', 160),
            country: 'Kenya',
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
          });
          setPermissions({
            uid,
            ...preset,
            updatedBy: uid,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
          });
          setSubscription({
            uid,
            tier: 'free',
            status: 'active',
            billingCycle: 'monthly',
            autoRenew: false,
            billingStatus: 'none',
            requestedTier: 'none',
            paymentMethod: 'NONE',
            paymentRef: '',
            adminNote: '',
            priceUsdMonthly: 0,
            expiresAtMs: 0,
            updatedBy: uid,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
          });
          setPortfolioSnapshot(null);
          setTodayUsage(createEmptyUsage(uid, dayKey));
          setIsNewRegistration(true);
        } else {
          setProfile(mapProfileDoc(profSnap.data() as Record<string, unknown>, uid));
          if (privSnap.exists()) {
            const p = privSnap.data() as Record<string, unknown>;
            setPrivateInfo({
              uid,
              email: String(p.email ?? fbUser.email ?? ''),
              phone: typeof p.phone === 'string' ? p.phone : undefined,
              mpesaAlias: typeof p.mpesaAlias === 'string' ? p.mpesaAlias : undefined,
              country: String(p.country ?? 'Kenya'),
              createdAtMs: tsToMs(p.createdAt),
              updatedAtMs: tsToMs(p.updatedAt),
            });
          }
          if (permSnap.exists()) {
            setPermissions(mapPermissionsDoc(permSnap.data() as Record<string, unknown>, uid));
          } else {
            const role = (profSnap.data().role as UserRole) ?? (isBootAdmin ? 'admin' : 'trader');
            const preset = ROLE_PERMISSION_PRESETS[role] ?? ROLE_PERMISSION_PRESETS.trader;
            setPermissions({
              uid,
              ...preset,
              updatedBy: uid,
              createdAtMs: Date.now(),
              updatedAtMs: Date.now(),
            });
          }
          setPortfolioSnapshot(
            portSnap?.exists()
              ? mapPortfolioDoc(portSnap.data() as Record<string, unknown>, uid)
              : null
          );
          if (subSnap?.exists()) {
            setSubscription(mapSubscriptionDoc(subSnap.data() as Record<string, unknown>, uid));
          } else {
            const nowMs = Date.now();
            setSubscription({
              uid,
              tier: 'free',
              status: 'active',
              billingCycle: 'monthly',
              autoRenew: false,
              billingStatus: 'none',
              requestedTier: 'none',
              paymentMethod: 'NONE',
              paymentRef: '',
              adminNote: '',
              priceUsdMonthly: 0,
              expiresAtMs: 0,
              updatedBy: uid,
              createdAtMs: nowMs,
              updatedAtMs: nowMs,
            });
          }
          setTodayUsage(
            usageSnap?.exists()
              ? mapUsageDoc(usageSnap.data() as Record<string, unknown>, uid, dayKey)
              : createEmptyUsage(uid, dayKey)
          );
          setIsNewRegistration(!profSnap.data().onboardingCompleted);
        }

        if (auth.currentUser?.uid !== uid) return;
        await loadCloudCountsForUid(uid);
        if (auth.currentUser?.uid !== uid) return;
        setAuthError(null);
      } catch (err) {
        if (auth.currentUser?.uid !== uid) return;
        captureFriendlyError(err, 'Unable to load account profile from Cloud Firestore.');
      }
    },
    [captureFriendlyError, loadCloudCountsForUid]
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
      if (fbUser) {
        void hydrateOrRegisterUser(fbUser);
      } else {
        setProfile(null);
        setPrivateInfo(null);
        setPermissions(null);
        setPortfolioSnapshot(null);
        setSubscription(null);
        setTodayUsage(loadGuestUsage());
        setLaunchConfig(DEFAULT_PLATFORM_LAUNCH_CONFIG);
        setAuditLogs([]);
        setSyncCounts(EMPTY_COUNTS);
        setIsAdminDoc(false);
        setIsNewRegistration(false);
        setSupportThreads([]);
        setNotifications([]);
        setReadNotificationIds([]);
        setCommGroups([]);
        setMyGroupIds([]);
      }
    });
    return unsub;
  }, [hydrateOrRegisterUser]);

  // Refresh connectivity indicator once boot test finishes
  useEffect(() => {
    const existing = getLastFirestoreConnectivity();
    if (existing) {
      setConnectivity(existing);
    } else {
      void pingDatabase();
    }
  }, [pingDatabase]);

  const appendAuditLog = useCallback(
    async (
      category: CloudSecurityAuditLog['category'],
      severity: CloudSecurityAuditLog['severity'],
      action: string,
      summary: string
    ) => {
      if (!auth.currentUser) return;
      const uid = auth.currentUser.uid;
      const logId = sanitizeDocId(`log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const path = `users/${uid}/auditLogs/${logId}`;
      try {
        await setDoc(doc(db, 'users', uid, 'auditLogs', logId), {
          uid,
          actorUid: uid,
          category,
          severity,
          action: clampStr(action, 64),
          summary: clampStr(summary, 320),
          createdAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, path));

        const localEntry: CloudSecurityAuditLog = {
          id: logId,
          uid,
          actorUid: uid,
          category,
          severity,
          action: clampStr(action, 64),
          summary: clampStr(summary, 320),
          createdAtMs: Date.now(),
        };
        setAuditLogs((prev) => [localEntry, ...prev].slice(0, 30));
        setSyncCounts((prev) => ({ ...prev, auditLogs: prev.auditLogs + 1 }));
      } catch (err) {
        captureFriendlyError(err, 'Failed to write audit log.');
      }
    },
    [captureFriendlyError]
  );

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      return true;
    } catch (err) {
      captureFriendlyError(err, 'Google sign-in failed. Please try again.');
      return false;
    } finally {
      setIsSigningIn(false);
    }
  }, [captureFriendlyError]);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    try {
      await signOut(auth);
    } catch (err) {
      captureFriendlyError(err, 'Failed to sign out.');
    }
  }, [captureFriendlyError]);

  const saveAccountSettings = useCallback(
    async (params: {
      displayName: string;
      preferredCurrency: DisplayCurrency;
      timezone: string;
      experienceLevel: ExperienceLevel;
      country: string;
      phone?: string;
      mpesaAlias?: string;
      markOnboardingComplete?: boolean;
    }): Promise<boolean> => {
      if (!auth.currentUser || !profile) return false;
      const uid = auth.currentUser.uid;
      const safeName = clampStr(params.displayName, 80);
      if (!safeName) {
        setAuthError('Display name is required.');
        return false;
      }
      const nameGuard = detectAccidentalSensitiveInput(safeName, { fieldKind: 'displayName' });
      if (nameGuard) {
        setAuthError(nameGuard);
        return false;
      }
      const rawAlias = clampStr(params.mpesaAlias ?? '', 64);
      const aliasGuard = detectAccidentalSensitiveInput(rawAlias, { fieldKind: 'mpesaAlias' });
      if (aliasGuard) {
        setAuthError(aliasGuard);
        return false;
      }
      const rawPhone = clampStr(params.phone ?? '', 32);
      const phoneGuard = detectAccidentalSensitiveInput(rawPhone, { fieldKind: 'generic' });
      if (phoneGuard) {
        setAuthError(phoneGuard);
        return false;
      }
      setIsSyncing(true);
      setAuthError(null);
      try {
        const safeTz = clampStr(params.timezone || 'Africa/Nairobi', 64);
        const safeCountry = clampStr(params.country || 'Kenya', 64);
        const safePhone = rawPhone;
        const safeAlias = rawAlias;
        const nextOnboarding =
          params.markOnboardingComplete !== undefined
            ? params.markOnboardingComplete
            : profile.onboardingCompleted;

        const batch = writeBatch(db);
        batch.update(doc(db, 'users', uid), {
          displayName: safeName,
          preferredCurrency: params.preferredCurrency,
          timezone: safeTz,
          experienceLevel: params.experienceLevel,
          onboardingCompleted: nextOnboarding,
          updatedAt: serverTimestamp(),
        });

        const privRef = doc(db, 'users', uid, 'private', 'info');
        if (privateInfo) {
          batch.update(privRef, {
            country: safeCountry,
            phone: safePhone,
            mpesaAlias: safeAlias,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(privRef, {
            uid,
            email: clampStr(auth.currentUser.email || '', 160),
            country: safeCountry,
            phone: safePhone,
            mpesaAlias: safeAlias,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        await batch
          .commit()
          .catch((err) => handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`));

        const nowMs = Date.now();
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                displayName: safeName,
                preferredCurrency: params.preferredCurrency,
                timezone: safeTz,
                experienceLevel: params.experienceLevel,
                onboardingCompleted: nextOnboarding,
                updatedAtMs: nowMs,
              }
            : prev
        );
        setPrivateInfo((prev) => ({
          uid,
          email: prev?.email || clampStr(auth.currentUser?.email || '', 160),
          country: safeCountry,
          phone: safePhone || undefined,
          mpesaAlias: safeAlias || undefined,
          createdAtMs: prev?.createdAtMs ?? nowMs,
          updatedAtMs: nowMs,
        }));
        if (nextOnboarding) setIsNewRegistration(false);
        await appendAuditLog(
          'AUTH',
          'ok',
          params.markOnboardingComplete ? 'REGISTRATION_COMPLETED' : 'PROFILE_UPDATED',
          `Updated profile (${params.preferredCurrency}, ${safeTz}) and private contact settings.`
        );
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Unable to save account settings.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [profile, privateInfo, appendAuditLog, captureFriendlyError]
  );

  const updatePersonalRiskLimits = useCallback(
    async (maxLeverageAllowed: number, maxDailyLossUsdt: number): Promise<boolean> => {
      if (!auth.currentUser || !permissions) return false;
      const uid = auth.currentUser.uid;
      const maxLevCap = isAdmin ? 125 : 10;
      const maxLossCap = isAdmin ? 10_000_000 : 5000;
      const safeLev = clampNum(maxLeverageAllowed, 1, maxLevCap, permissions.maxLeverageAllowed);
      const safeLoss = clampNum(maxDailyLossUsdt, 0, maxLossCap, permissions.maxDailyLossUsdt);
      setIsSyncing(true);
      setAuthError(null);
      try {
        await updateDoc(doc(db, 'users', uid, 'permissions', 'current'), {
          maxLeverageAllowed: safeLev,
          maxDailyLossUsdt: safeLoss,
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/permissions/current`)
        );
        setPermissions((prev) =>
          prev
            ? {
                ...prev,
                maxLeverageAllowed: safeLev,
                maxDailyLossUsdt: safeLoss,
                updatedBy: uid,
                updatedAtMs: Date.now(),
              }
            : prev
        );
        await appendAuditLog(
          'PERMISSION',
          'ok',
          'RISK_LIMITS_UPDATED',
          `Updated personal caps: max leverage ${safeLev}×, daily loss limit $${safeLoss}.`
        );
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Unable to update risk limits.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [permissions, isAdmin, appendAuditLog, captureFriendlyError]
  );

  const consumeUsageQuota = useCallback(
    async (metric: UsageMetricKey): Promise<UsageConsumeResult> => {
      const dayKey = getEatDayKey();
      const cap = dailyLimits[metric] ?? 0;

      // Signed-out guest fallback (persisted per EAT day in localStorage)
      if (!auth.currentUser) {
        const current = loadGuestUsage(dayKey);
        const used = current[metric] ?? 0;
        if (used >= cap) {
          return {
            allowed: false,
            used,
            limit: cap,
            remaining: 0,
            reason: `Daily guest limit reached for ${METRIC_LABELS[metric]} (${used}/${cap}). Sign in with Google or upgrade plan for higher limits.`,
          };
        }
        const next: DailyUsageQuota = {
          ...current,
          [metric]: used + 1,
          updatedAtMs: Date.now(),
        };
        saveGuestUsage(next);
        setTodayUsage(next);
        return {
          allowed: true,
          used: used + 1,
          limit: cap,
          remaining: Math.max(0, cap - (used + 1)),
        };
      }

      const uid = auth.currentUser.uid;
      const ref = doc(db, 'users', uid, 'usage', dayKey);
      try {
        const snap = await getDoc(ref).catch(() => null);
        const existing = snap?.exists()
          ? mapUsageDoc(snap.data() as Record<string, unknown>, uid, dayKey)
          : createEmptyUsage(uid, dayKey);
        const used = existing[metric] ?? 0;

        if (!isAdmin && used >= cap) {
          setTodayUsage(existing);
          return {
            allowed: false,
            used,
            limit: cap,
            remaining: 0,
            reason: `Daily ${SUBSCRIPTION_PLANS[activeTier].name} limit reached for ${METRIC_LABELS[metric]} (${used}/${cap}). Resets 00:00 EAT.`,
          };
        }

        const nextVal = Math.min(100_000, used + 1);
        const nowServer = serverTimestamp();
        if (snap?.exists()) {
          await updateDoc(ref, {
            [metric]: nextVal,
            updatedAt: nowServer,
          }).catch((err) =>
            handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/usage/${dayKey}`)
          );
        } else {
          await setDoc(ref, {
            uid,
            dayKey,
            aiCalls: metric === 'aiCalls' ? 1 : 0,
            p2pScans: metric === 'p2pScans' ? 1 : 0,
            ordersPlaced: metric === 'ordersPlaced' ? 1 : 0,
            reportExports: metric === 'reportExports' ? 1 : 0,
            cloudSyncs: metric === 'cloudSyncs' ? 1 : 0,
            createdAt: nowServer,
            updatedAt: nowServer,
          }).catch((err) =>
            handleFirestoreError(err, OperationType.CREATE, `users/${uid}/usage/${dayKey}`)
          );
        }

        const updated: DailyUsageQuota = {
          ...existing,
          [metric]: nextVal,
          updatedAtMs: Date.now(),
        };
        setTodayUsage(updated);
        return {
          allowed: true,
          used: nextVal,
          limit: cap,
          remaining: Math.max(0, cap - nextVal),
        };
      } catch {
        // Non-blocking fallback so transient Firestore errors don't freeze local tools
        const used = todayUsage.dayKey === dayKey ? todayUsage[metric] : 0;
        return {
          allowed: isAdmin || used < cap,
          used,
          limit: cap,
          remaining: Math.max(0, cap - used),
        };
      }
    },
    [dailyLimits, isAdmin, activeTier, todayUsage]
  );

  const loadPortfolioSnapshot = useCallback(async (): Promise<CloudPortfolioSnapshot | null> => {
    if (!auth.currentUser) return null;
    const uid = auth.currentUser.uid;
    try {
      const snap = await getDoc(doc(db, 'users', uid, 'portfolio', 'snapshot')).catch((err) =>
        handleFirestoreError(err, OperationType.GET, `users/${uid}/portfolio/snapshot`)
      );
      const mapped = snap.exists()
        ? mapPortfolioDoc(snap.data() as Record<string, unknown>, uid)
        : null;
      setPortfolioSnapshot(mapped);
      return mapped;
    } catch (err) {
      captureFriendlyError(err, 'Unable to load cloud portfolio snapshot.');
      return null;
    }
  }, [captureFriendlyError]);

  const savePortfolioSnapshot = useCallback(
    async (params: {
      label: string;
      tradingMode: TradingMode;
      displayCurrency: DisplayCurrency;
      totalEquityUsdt: number;
      availableUsdt: number;
      kesWalletBalance: number;
      unrealizedPnlUsdt: number;
      realizedPnlTotalUsdt: number;
      openFuturesCount: number;
      spotHoldingsCount: number;
      stockHoldingsCount: number;
      p2pOrdersCount: number;
      holdingsSummaryJson: string;
    }): Promise<boolean> => {
      if (!auth.currentUser) {
        setAuthError('Sign in with Google to save your isolated cloud portfolio snapshot.');
        return false;
      }
      const quotaRes = await consumeUsageQuota('cloudSyncs');
      if (!quotaRes.allowed) {
        setAuthError(quotaRes.reason ?? 'Daily cloud sync quota reached.');
        return false;
      }
      const uid = auth.currentUser.uid;
      const ref = doc(db, 'users', uid, 'portfolio', 'snapshot');
      setIsSyncing(true);
      setAuthError(null);
      try {
        const existingSnap = await getDoc(ref).catch(() => null);
        const nextVersion = existingSnap?.exists()
          ? clampNum(Number(existingSnap.data().snapshotVersion ?? 0) + 1, 1, 1_000_000, 1)
          : 1;
        const safeLabel = clampStr(params.label || 'Primary Portfolio Snapshot', 80) || 'Snapshot';
        const safeJson = String(params.holdingsSummaryJson || '{}').slice(0, 24_000);
        const nowServer = serverTimestamp();

        const fields = {
          label: safeLabel,
          tradingMode: params.tradingMode === 'LIVE' ? 'LIVE' : ('DEMO' as TradingMode),
          displayCurrency: params.displayCurrency,
          totalEquityUsdt: clampNum(params.totalEquityUsdt, 0, 1_000_000_000),
          availableUsdt: clampNum(params.availableUsdt, 0, 1_000_000_000),
          kesWalletBalance: clampNum(params.kesWalletBalance, 0, 100_000_000_000),
          unrealizedPnlUsdt: clampNum(params.unrealizedPnlUsdt, -1_000_000_000, 1_000_000_000),
          realizedPnlTotalUsdt: clampNum(params.realizedPnlTotalUsdt, -1_000_000_000, 1_000_000_000),
          openFuturesCount: Math.trunc(clampNum(params.openFuturesCount, 0, 500)),
          spotHoldingsCount: Math.trunc(clampNum(params.spotHoldingsCount, 0, 500)),
          stockHoldingsCount: Math.trunc(clampNum(params.stockHoldingsCount, 0, 500)),
          p2pOrdersCount: Math.trunc(clampNum(params.p2pOrdersCount, 0, 2000)),
          holdingsSummaryJson: safeJson,
          snapshotVersion: nextVersion,
          updatedAt: nowServer,
        };

        if (existingSnap?.exists()) {
          await updateDoc(ref, fields).catch((err) =>
            handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/portfolio/snapshot`)
          );
        } else {
          await setDoc(ref, {
            uid,
            ...fields,
            createdAt: nowServer,
          }).catch((err) =>
            handleFirestoreError(err, OperationType.CREATE, `users/${uid}/portfolio/snapshot`)
          );
        }

        const nowMs = Date.now();
        setPortfolioSnapshot({
          uid,
          label: fields.label,
          tradingMode: fields.tradingMode,
          displayCurrency: fields.displayCurrency,
          totalEquityUsdt: fields.totalEquityUsdt,
          availableUsdt: fields.availableUsdt,
          kesWalletBalance: fields.kesWalletBalance,
          unrealizedPnlUsdt: fields.unrealizedPnlUsdt,
          realizedPnlTotalUsdt: fields.realizedPnlTotalUsdt,
          openFuturesCount: fields.openFuturesCount,
          spotHoldingsCount: fields.spotHoldingsCount,
          stockHoldingsCount: fields.stockHoldingsCount,
          p2pOrdersCount: fields.p2pOrdersCount,
          holdingsSummaryJson: fields.holdingsSummaryJson,
          snapshotVersion: nextVersion,
          createdAtMs: existingSnap?.exists() ? tsToMs(existingSnap.data().createdAt) : nowMs,
          updatedAtMs: nowMs,
        });
        await appendAuditLog(
          'PORTFOLIO',
          'ok',
          'PORTFOLIO_SNAPSHOT_SAVED',
          `Saved snapshot v${nextVersion} ("${safeLabel}") · Equity $${fields.totalEquityUsdt.toFixed(2)}.`
        );
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Unable to save cloud portfolio snapshot.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [consumeUsageQuota, appendAuditLog, captureFriendlyError]
  );

  const requestSubscriptionUpgrade = useCallback(
    async (params: {
      requestedTier: 'pro' | 'institutional';
      billingCycle: BillingCycle;
      paymentMethod: BillingPaymentMethod;
      paymentRef: string;
    }): Promise<boolean> => {
      if (!auth.currentUser) {
        setAuthError('Sign in with Google to manage your subscription plan.');
        return false;
      }
      const uid = auth.currentUser.uid;
      const safeRef = clampStr(params.paymentRef, 96);
      if (params.paymentMethod === 'NONE' || !safeRef) {
        setAuthError('Please select a payment rail and enter your settlement/invoice reference.');
        return false;
      }
      const subRef = doc(db, 'users', uid, 'subscription', 'current');
      setIsSyncing(true);
      setAuthError(null);
      try {
        const snap = await getDoc(subRef).catch(() => null);
        // Ensure baseline free document exists for legacy accounts before Tier 2 update
        if (!snap?.exists()) {
          const initServer = serverTimestamp();
          await setDoc(subRef, {
            uid,
            tier: 'free',
            status: 'active',
            billingCycle: 'monthly',
            autoRenew: false,
            billingStatus: 'none',
            requestedTier: 'none',
            paymentMethod: 'NONE',
            paymentRef: '',
            adminNote: '',
            priceUsdMonthly: 0,
            expiresAtMs: 0,
            updatedBy: uid,
            createdAt: initServer,
            updatedAt: initServer,
          }).catch((err) =>
            handleFirestoreError(err, OperationType.CREATE, `users/${uid}/subscription/current`)
          );
        }

        await updateDoc(subRef, {
          billingCycle: params.billingCycle,
          autoRenew: subscription?.autoRenew ?? false,
          billingStatus: 'pending_review',
          requestedTier: params.requestedTier,
          paymentMethod: params.paymentMethod,
          paymentRef: safeRef,
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/subscription/current`)
        );

        const nowMs = Date.now();
        setSubscription((prev) => ({
          uid,
          tier: prev?.tier ?? 'free',
          status: prev?.status ?? 'active',
          billingCycle: params.billingCycle,
          autoRenew: prev?.autoRenew ?? false,
          billingStatus: 'pending_review',
          requestedTier: params.requestedTier,
          paymentMethod: params.paymentMethod,
          paymentRef: safeRef,
          adminNote: prev?.adminNote ?? '',
          priceUsdMonthly: prev?.priceUsdMonthly ?? 0,
          expiresAtMs: prev?.expiresAtMs ?? 0,
          updatedBy: uid,
          createdAtMs: prev?.createdAtMs ?? nowMs,
          updatedAtMs: nowMs,
        }));

        await appendAuditLog(
          'SUBSCRIPTION',
          'ok',
          'UPGRADE_REQUESTED',
          `Requested ${params.requestedTier.toUpperCase()} (${params.billingCycle}) via ${params.paymentMethod} ref ${safeRef}.`
        );
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Unable to submit subscription upgrade request.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [subscription, appendAuditLog, captureFriendlyError]
  );

  const cancelOrDowngradeSubscription = useCallback(
    async (
      mode: 'cancel_request' | 'toggle_renew' | 'downgrade_free',
      autoRenewVal?: boolean
    ): Promise<boolean> => {
      if (!auth.currentUser) return false;
      const uid = auth.currentUser.uid;
      const subRef = doc(db, 'users', uid, 'subscription', 'current');
      setIsSyncing(true);
      setAuthError(null);
      try {
        const snap = await getDoc(subRef).catch(() => null);
        if (!snap?.exists()) {
          setIsSyncing(false);
          return false;
        }
        const nowServer = serverTimestamp();
        if (mode === 'cancel_request') {
          await updateDoc(subRef, {
            billingStatus: 'none',
            requestedTier: 'none',
            paymentMethod: 'NONE',
            paymentRef: '',
            updatedBy: uid,
            updatedAt: nowServer,
          }).catch((err) =>
            handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/subscription/current`)
          );
          setSubscription((prev) =>
            prev
              ? {
                  ...prev,
                  billingStatus: 'none',
                  requestedTier: 'none',
                  paymentMethod: 'NONE',
                  paymentRef: '',
                  updatedBy: uid,
                  updatedAtMs: Date.now(),
                }
              : prev
          );
          await appendAuditLog(
            'SUBSCRIPTION',
            'ok',
            'UPGRADE_REQUEST_CANCELED',
            'Canceled pending subscription upgrade request.'
          );
        } else if (mode === 'toggle_renew') {
          const nextRenew = Boolean(autoRenewVal);
          await updateDoc(subRef, {
            autoRenew: nextRenew,
            updatedBy: uid,
            updatedAt: nowServer,
          }).catch((err) =>
            handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/subscription/current`)
          );
          setSubscription((prev) =>
            prev ? { ...prev, autoRenew: nextRenew, updatedBy: uid, updatedAtMs: Date.now() } : prev
          );
        } else {
          // Tier 3 rule: owner voluntarily self-downgrades to free tier
          await updateDoc(subRef, {
            tier: 'free',
            status: 'active',
            autoRenew: false,
            billingStatus: 'none',
            requestedTier: 'none',
            priceUsdMonthly: 0,
            expiresAtMs: 0,
            updatedBy: uid,
            updatedAt: nowServer,
          }).catch((err) =>
            handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/subscription/current`)
          );
          setSubscription((prev) =>
            prev
              ? {
                  ...prev,
                  tier: 'free',
                  status: 'active',
                  autoRenew: false,
                  billingStatus: 'none',
                  requestedTier: 'none',
                  priceUsdMonthly: 0,
                  expiresAtMs: 0,
                  updatedBy: uid,
                  updatedAtMs: Date.now(),
                }
              : prev
          );
          await appendAuditLog(
            'SUBSCRIPTION',
            'warn',
            'SELF_DOWNGRADE_FREE',
            'Account voluntarily downgraded to Starter (free) plan.'
          );
        }
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Unable to update subscription settings.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [appendAuditLog, captureFriendlyError]
  );

  const syncWorkspaceToCloud = useCallback(
    async (params: {
      trades: TradeRecord[];
      journalEntries: JournalEntry[];
      watchlistSymbols: Array<{
        symbol: string;
        market: 'CRYPTO' | 'US_STOCK' | 'ETF' | 'NSE' | 'FUTURES';
        note?: string;
      }>;
      silent?: boolean;
    }) => {
      if (!auth.currentUser) return null;
      const uid = auth.currentUser.uid;
      if (!params.silent) {
        setIsSyncing(true);
        setAuthError(null);
      }
      try {
        // Bounded reads to skip already-synced docs (quota efficient)
        const [existingTradesSnap, existingJrnSnap, existingWlSnap] = await Promise.all([
          getDocs(query(collection(db, 'users', uid, 'trades'), where('uid', '==', uid), limit(250))).catch((err) =>
            handleFirestoreError(err, OperationType.LIST, `users/${uid}/trades`)
          ),
          getDocs(query(collection(db, 'users', uid, 'journal'), where('uid', '==', uid), limit(250))).catch((err) =>
            handleFirestoreError(err, OperationType.LIST, `users/${uid}/journal`)
          ),
          getDocs(query(collection(db, 'users', uid, 'watchlists'), where('uid', '==', uid), limit(120))).catch((err) =>
            handleFirestoreError(err, OperationType.LIST, `users/${uid}/watchlists`)
          ),
        ]);

        const tradeIds = new Set(existingTradesSnap.docs.map((d) => d.id));
        const jrnIds = new Set(existingJrnSnap.docs.map((d) => d.id));
        const wlIds = new Set(existingWlSnap.docs.map((d) => d.id));

        const batch = writeBatch(db);
        const nowServer = serverTimestamp();
        let tradesAdded = 0;
        let journalAdded = 0;
        let watchlistAdded = 0;

        for (const t of params.trades.slice(0, 120)) {
          const docId = sanitizeDocId(t.id, 'trd');
          if (tradeIds.has(docId)) continue;
          const payload: Record<string, unknown> = {
            uid,
            clientTradeId: docId,
            category: t.category,
            symbol: clampStr(t.symbol, 32),
            side: t.side,
            quantity: clampNum(t.quantity, 0, 1_000_000_000),
            entryPrice: clampNum(t.entryPrice, 0, 100_000_000),
            notional: clampNum(t.notional, 0, 1_000_000_000),
            fee: clampNum(t.fee, 0, 10_000_000),
            realizedPnl: clampNum(t.realizedPnl, -100_000_000, 100_000_000),
            outcome: t.outcome,
            env: t.env ?? 'demo',
            executedAt: clampNum(t.timestamp, 0, Date.now() + 86_400_000, Date.now()),
            createdAt: nowServer,
            updatedAt: nowServer,
          };
          if (typeof t.exitPrice === 'number' && Number.isFinite(t.exitPrice) && t.exitPrice >= 0) {
            payload.exitPrice = clampNum(t.exitPrice, 0, 100_000_000);
          }
          if (typeof t.leverage === 'number' && Number.isFinite(t.leverage) && t.leverage >= 1) {
            payload.leverage = clampNum(t.leverage, 1, 125);
          }
          if (t.note) payload.note = clampStr(t.note, 400);
          batch.set(doc(db, 'users', uid, 'trades', docId), payload);
          tradesAdded++;
        }

        for (const j of params.journalEntries.slice(0, 120)) {
          const docId = sanitizeDocId(j.id, 'jrn');
          if (jrnIds.has(docId)) continue;
          const mistakes = (Array.isArray(j.mistakes) ? j.mistakes : [])
            .map((m) => clampStr(m, 48))
            .filter(Boolean)
            .slice(0, 12);
          const payload: Record<string, unknown> = {
            uid,
            clientEntryId: docId,
            symbol: clampStr(j.symbol, 32),
            market: j.market,
            side: j.side,
            timeframe: clampStr(j.timeframe || '15m', 12),
            strategy: clampStr(j.strategy || 'Breakout', 40),
            emotion: j.emotion,
            rating: clampNum(j.rating, 1, 5, 3),
            entryPrice: clampNum(j.entryPrice, 0, 100_000_000),
            pnlUsdt: clampNum(j.pnlUsdt, -100_000_000, 100_000_000),
            outcome: j.outcome,
            followedPlan: Boolean(j.followedPlan),
            mistakes,
            entryReason: clampStr(j.entryReason || j.thesis || '', 1000),
            exitReason: clampStr(j.exitReason || j.executionNotes || '', 1000),
            lesson: clampStr(j.lesson || '', 1000),
            mode: j.mode,
            loggedAt: clampNum(j.createdAt, 0, Date.now() + 86_400_000, Date.now()),
            createdAt: nowServer,
            updatedAt: nowServer,
          };
          if (typeof j.exitPrice === 'number' && Number.isFinite(j.exitPrice) && j.exitPrice >= 0) {
            payload.exitPrice = clampNum(j.exitPrice, 0, 100_000_000);
          }
          if (typeof j.stopLoss === 'number' && Number.isFinite(j.stopLoss) && j.stopLoss >= 0) {
            payload.stopLoss = clampNum(j.stopLoss, 0, 100_000_000);
          }
          if (typeof j.takeProfit === 'number' && Number.isFinite(j.takeProfit) && j.takeProfit >= 0) {
            payload.takeProfit = clampNum(j.takeProfit, 0, 100_000_000);
          }
          if (typeof j.riskAmountUsdt === 'number' && Number.isFinite(j.riskAmountUsdt) && j.riskAmountUsdt >= 0) {
            payload.riskAmountUsdt = clampNum(j.riskAmountUsdt, 0, 100_000_000);
          }
          batch.set(doc(db, 'users', uid, 'journal', docId), payload);
          journalAdded++;
        }

        for (const w of params.watchlistSymbols.slice(0, 60)) {
          const docId = sanitizeDocId(`${w.market}_${w.symbol}`, 'wl');
          if (wlIds.has(docId)) continue;
          batch.set(doc(db, 'users', uid, 'watchlists', docId), {
            uid,
            symbol: clampStr(w.symbol, 32),
            market: w.market,
            note: clampStr(w.note ?? '', 300),
            createdAt: nowServer,
            updatedAt: nowServer,
          });
          watchlistAdded++;
        }

        const totalNew = tradesAdded + journalAdded + watchlistAdded;
        if (totalNew > 0) {
          await batch
            .commit()
            .catch((err) => handleFirestoreError(err, OperationType.WRITE, `users/${uid}`));
          if (!params.silent) {
            await appendAuditLog(
              'SYNC',
              'ok',
              'WORKSPACE_CLOUD_SYNC',
              `Synced ${tradesAdded} trade(s), ${journalAdded} journal review(s), and ${watchlistAdded} watchlist item(s).`
            );
          }
        }

        await loadCloudCountsForUid(uid);
        return { tradesAdded, journalAdded, watchlistAdded };
      } catch (err) {
        if (!params.silent) {
          captureFriendlyError(err, 'Cloud workspace sync failed.');
        }
        return null;
      } finally {
        if (!params.silent) {
          setIsSyncing(false);
        }
      }
    },
    [appendAuditLog, captureFriendlyError, loadCloudCountsForUid]
  );

  const loadWorkspaceFromCloud = useCallback(async () => {
    if (!auth.currentUser) return null;
    const uid = auth.currentUser.uid;
    try {
      const [tradesSnap, jrnSnap, wlSnap, portSnap] = await Promise.all([
        getDocs(query(collection(db, 'users', uid, 'trades'), where('uid', '==', uid), limit(250))).catch(() => null),
        getDocs(query(collection(db, 'users', uid, 'journal'), where('uid', '==', uid), limit(250))).catch(() => null),
        getDocs(query(collection(db, 'users', uid, 'watchlists'), where('uid', '==', uid), limit(120))).catch(() => null),
        getDoc(doc(db, 'users', uid, 'portfolio', 'snapshot')).catch(() => null),
      ]);

      const trades: TradeRecord[] = [];
      if (tradesSnap) {
        for (const d of tradesSnap.docs) {
          const x = d.data() as Record<string, unknown>;
          const executedAt = Number(x.executedAt ?? tsToMs(x.createdAt));
          trades.push({
            id: String(x.clientTradeId ?? d.id),
            timestamp: Number.isFinite(executedAt) ? executedAt : Date.now(),
            category: (x.category as TradeRecord['category']) ?? 'FUTURES',
            symbol: String(x.symbol ?? ''),
            side: (x.side as TradeRecord['side']) ?? 'BUY',
            quantity: Number(x.quantity ?? 0),
            entryPrice: Number(x.entryPrice ?? 0),
            exitPrice: typeof x.exitPrice === 'number' ? x.exitPrice : undefined,
            leverage: typeof x.leverage === 'number' ? x.leverage : undefined,
            notional: Number(x.notional ?? 0),
            fee: Number(x.fee ?? 0),
            realizedPnl: Number(x.realizedPnl ?? 0),
            outcome: (x.outcome as TradeRecord['outcome']) ?? 'NEUTRAL',
            note: typeof x.note === 'string' ? x.note : '',
            isToday: false,
            env: (x.env as TradeRecord['env']) ?? 'demo',
            source: 'BINANCE',
          });
        }
      }

      const journalEntries: JournalEntry[] = [];
      if (jrnSnap) {
        for (const d of jrnSnap.docs) {
          const x = d.data() as Record<string, unknown>;
          const loggedAt = Number(x.loggedAt ?? tsToMs(x.createdAt));
          const rawRating = Number(x.rating ?? 3);
          const safeRating = (rawRating >= 1 && rawRating <= 5 ? Math.round(rawRating) : 3) as 1 | 2 | 3 | 4 | 5;
          journalEntries.push({
            id: String(x.clientEntryId ?? d.id),
            createdAt: Number.isFinite(loggedAt) ? loggedAt : Date.now(),
            updatedAt: tsToMs(x.updatedAt),
            symbol: String(x.symbol ?? 'BTCUSDT'),
            market: (x.market as JournalEntry['market']) ?? 'FUTURES',
            side: (x.side as JournalEntry['side']) ?? 'BUY',
            timeframe: String(x.timeframe ?? '15m'),
            strategy: (x.strategy as JournalEntry['strategy']) ?? 'Breakout',
            emotion: (x.emotion as JournalEntry['emotion']) ?? 'Calm',
            rating: safeRating,
            entryPrice: Number(x.entryPrice ?? 0),
            exitPrice: typeof x.exitPrice === 'number' ? x.exitPrice : undefined,
            stopLoss: typeof x.stopLoss === 'number' ? x.stopLoss : undefined,
            takeProfit: typeof x.takeProfit === 'number' ? x.takeProfit : undefined,
            riskAmountUsdt: typeof x.riskAmountUsdt === 'number' ? x.riskAmountUsdt : undefined,
            pnlUsdt: Number(x.pnlUsdt ?? 0),
            outcome: (x.outcome as JournalEntry['outcome']) ?? 'BREAKEVEN',
            followedPlan: Boolean(x.followedPlan),
            mistakes: Array.isArray(x.mistakes) ? x.mistakes.filter((m): m is string => typeof m === 'string') : [],
            entryReason: typeof x.entryReason === 'string' ? x.entryReason : '',
            exitReason: typeof x.exitReason === 'string' ? x.exitReason : '',
            thesis: typeof x.entryReason === 'string' ? x.entryReason : '',
            executionNotes: typeof x.exitReason === 'string' ? x.exitReason : '',
            lesson: typeof x.lesson === 'string' ? x.lesson : '',
            mode: (x.mode as JournalEntry['mode']) ?? 'DEMO',
          });
        }
      }

      const watchlistSymbols: string[] = [];
      if (wlSnap) {
        for (const d of wlSnap.docs) {
          const x = d.data() as Record<string, unknown>;
          if (typeof x.symbol === 'string' && x.symbol.trim()) {
            watchlistSymbols.push(x.symbol.trim());
          }
        }
      }

      let snapshotBackup: Record<string, unknown> | null = null;
      if (portSnap?.exists()) {
        const mapped = mapPortfolioDoc(portSnap.data() as Record<string, unknown>, uid);
        setPortfolioSnapshot(mapped);
        try {
          const parsed = JSON.parse(mapped.holdingsSummaryJson || '{}') as Record<string, unknown>;
          if (parsed && typeof parsed === 'object') snapshotBackup = parsed;
        } catch {
          // ignore unparseable summary
        }
      }

      return { trades, journalEntries, watchlistSymbols, snapshotBackup };
    } catch {
      return null;
    }
  }, []);

  const saveRoadmapTaskCloud = useCallback(
    async (params: {
      phase: number;
      taskKey: string;
      status: RoadmapTaskStatus;
      ownerNote: string;
    }): Promise<boolean> => {
      if (!auth.currentUser) return false;
      const uid = auth.currentUser.uid;
      const docId = sanitizeDocId(params.taskKey, 'task');
      const ref = doc(db, 'users', uid, 'roadmap', docId);
      try {
        const snap = await getDoc(ref).catch((err) =>
          handleFirestoreError(err, OperationType.GET, `users/${uid}/roadmap/${docId}`)
        );
        if (snap.exists()) {
          await updateDoc(ref, {
            status: params.status,
            ownerNote: clampStr(params.ownerNote, 500),
            updatedAt: serverTimestamp(),
          }).catch((err) =>
            handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/roadmap/${docId}`)
          );
        } else {
          await setDoc(ref, {
            uid,
            phase: clampNum(params.phase, 1, 6, 1),
            taskKey: docId,
            status: params.status,
            ownerNote: clampStr(params.ownerNote, 500),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch((err) =>
            handleFirestoreError(err, OperationType.CREATE, `users/${uid}/roadmap/${docId}`)
          );
          setSyncCounts((prev) => ({ ...prev, roadmap: prev.roadmap + 1 }));
        }
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Unable to save roadmap status to Firestore.');
        return false;
      }
    },
    [captureFriendlyError]
  );

  const loadRoadmapTasksCloud = useCallback(async () => {
    if (!auth.currentUser) return {};
    const uid = auth.currentUser.uid;
    try {
      const snap = await getDocs(
        query(collection(db, 'users', uid, 'roadmap'), where('uid', '==', uid), limit(50))
      ).catch((err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/roadmap`));
      const out: Record<string, { status: RoadmapTaskStatus; ownerNote: string; updatedAt: number }> = {};
      for (const d of snap.docs) {
        const x = d.data() as Record<string, unknown>;
        const st = x.status;
        if (st === 'completed' || st === 'in_progress' || st === 'planned') {
          out[String(x.taskKey ?? d.id)] = {
            status: st,
            ownerNote: String(x.ownerNote ?? ''),
            updatedAt: tsToMs(x.updatedAt),
          };
        }
      }
      return out;
    } catch {
      return {};
    }
  }, []);

  const refreshCloudSummary = useCallback(async () => {
    if (!auth.currentUser) return;
    setIsSyncing(true);
    try {
      await loadCloudCountsForUid(auth.currentUser.uid);
    } catch (err) {
      captureFriendlyError(err, 'Failed to refresh cloud database counts.');
    } finally {
      setIsSyncing(false);
    }
  }, [captureFriendlyError, loadCloudCountsForUid]);

  const adminLoadUsers = useCallback(async (): Promise<AdminUserSummary[]> => {
    if (!auth.currentUser || !isAdmin) return [];
    const dayKey = getEatDayKey();
    try {
      const usersSnap = await getDocs(query(collection(db, 'users'), limit(50))).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, 'users')
      );
      const results = await Promise.all(
        usersSnap.docs.map(async (uDoc) => {
          const prof = mapProfileDoc(uDoc.data() as Record<string, unknown>, uDoc.id);
          const [pSnap, sSnap, uSnap, portSnap, admSnap] = await Promise.all([
            getDoc(doc(db, 'users', uDoc.id, 'permissions', 'current')).catch(() => null),
            getDoc(doc(db, 'users', uDoc.id, 'subscription', 'current')).catch(() => null),
            getDoc(doc(db, 'users', uDoc.id, 'usage', dayKey)).catch(() => null),
            getDoc(doc(db, 'users', uDoc.id, 'portfolio', 'snapshot')).catch(() => null),
            getDoc(doc(db, 'admins', uDoc.id)).catch(() => null),
          ]);
          return {
            profile: prof,
            permissions: pSnap?.exists()
              ? mapPermissionsDoc(pSnap.data() as Record<string, unknown>, uDoc.id)
              : null,
            subscription: sSnap?.exists()
              ? mapSubscriptionDoc(sSnap.data() as Record<string, unknown>, uDoc.id)
              : null,
            todayUsage: uSnap?.exists()
              ? mapUsageDoc(uSnap.data() as Record<string, unknown>, uDoc.id, dayKey)
              : null,
            portfolio: portSnap?.exists()
              ? mapPortfolioDoc(portSnap.data() as Record<string, unknown>, uDoc.id)
              : null,
            isAdminRegistry: Boolean(admSnap?.exists()),
          };
        })
      );
      return results.sort((a, b) => b.profile.updatedAtMs - a.profile.updatedAtMs);
    } catch (err) {
      captureFriendlyError(err, 'Unable to load registered accounts.');
      return [];
    }
  }, [isAdmin, captureFriendlyError]);

  const adminUpdateUserAccess = useCallback(
    async (params: {
      targetUid: string;
      role: UserRole;
      accountStatus: AccountStatus;
      perms: Omit<AccountPermissions, 'uid' | 'role' | 'updatedBy' | 'createdAtMs' | 'updatedAtMs'>;
    }): Promise<boolean> => {
      if (!auth.currentUser || !isAdmin) return false;
      const actorUid = auth.currentUser.uid;
      const tUid = sanitizeDocId(params.targetUid);
      setIsSyncing(true);
      setAuthError(null);
      try {
        const nowServer = serverTimestamp();
        const batch = writeBatch(db);
        batch.update(doc(db, 'users', tUid), {
          role: params.role,
          accountStatus: params.accountStatus,
          updatedAt: nowServer,
        });
        batch.update(doc(db, 'users', tUid, 'permissions', 'current'), {
          role: params.role,
          canTradeSpot: Boolean(params.perms.canTradeSpot),
          canTradeFutures: Boolean(params.perms.canTradeFutures),
          canTradeStocks: Boolean(params.perms.canTradeStocks),
          canTradeP2p: Boolean(params.perms.canTradeP2p),
          canUseAiSignals: Boolean(params.perms.canUseAiSignals),
          canExportReports: Boolean(params.perms.canExportReports),
          canModifyRiskLimits: Boolean(params.perms.canModifyRiskLimits),
          canSwitchLiveMode: Boolean(params.perms.canSwitchLiveMode),
          maxLeverageAllowed: clampNum(params.perms.maxLeverageAllowed, 1, 125, 10),
          maxDailyLossUsdt: clampNum(params.perms.maxDailyLossUsdt, 0, 10_000_000, 2500),
          updatedBy: actorUid,
          updatedAt: nowServer,
        });
        const logId = sanitizeDocId(`rbac_${Date.now()}`);
        batch.set(doc(db, 'users', tUid, 'auditLogs', logId), {
          uid: tUid,
          actorUid,
          category: 'PERMISSION',
          severity: params.accountStatus === 'suspended' ? 'warn' : 'ok',
          action: 'ADMIN_RBAC_UPDATE',
          summary: clampStr(
            `Role set to ${params.role.toUpperCase()} · status ${params.accountStatus} · max ${params.perms.maxLeverageAllowed}×.`,
            320
          ),
          createdAt: nowServer,
        });
        await batch
          .commit()
          .catch((err) => handleFirestoreError(err, OperationType.UPDATE, `users/${tUid}`));

        if (tUid === actorUid) {
          setProfile((prev) =>
            prev ? { ...prev, role: params.role, accountStatus: params.accountStatus } : prev
          );
          setPermissions((prev) =>
            prev
              ? {
                  ...prev,
                  role: params.role,
                  ...params.perms,
                  updatedBy: actorUid,
                  updatedAtMs: Date.now(),
                }
              : prev
          );
        }
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to update user RBAC permissions.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [isAdmin, captureFriendlyError]
  );

  const adminUpdateSubscription = useCallback(
    async (params: {
      targetUid: string;
      tier: SubscriptionTier;
      status: SubscriptionStatus;
      billingStatus: BillingRequestStatus;
      billingCycle: BillingCycle;
      autoRenew: boolean;
      adminNote: string;
      durationDays?: number;
    }): Promise<boolean> => {
      if (!auth.currentUser || !isAdmin) return false;
      const actorUid = auth.currentUser.uid;
      const tUid = sanitizeDocId(params.targetUid);
      const subRef = doc(db, 'users', tUid, 'subscription', 'current');
      setIsSyncing(true);
      setAuthError(null);
      try {
        const snap = await getDoc(subRef).catch(() => null);
        const planSpec = SUBSCRIPTION_PLANS[params.tier] ?? SUBSCRIPTION_PLANS.free;
        const priceUsdMonthly =
          params.tier === 'free'
            ? 0
            : params.billingCycle === 'annual'
              ? planSpec.priceUsdAnnualMonthly
              : planSpec.priceUsdMonthly;
        const durationDays =
          params.tier === 'free'
            ? 0
            : clampNum(
                params.durationDays ?? (params.billingCycle === 'annual' ? 365 : 30),
                1,
                3650,
                30
              );
        const expiresAtMs =
          params.tier === 'free' ? 0 : Date.now() + durationDays * 86_400_000;
        const safeNote = clampStr(params.adminNote, 240);
        const clearedRequested: 'none' | 'pro' | 'institutional' =
          params.billingStatus === 'approved' || params.billingStatus === 'rejected'
            ? 'none'
            : snap?.exists() &&
                (snap.data().requestedTier === 'pro' || snap.data().requestedTier === 'institutional')
              ? (snap.data().requestedTier as 'pro' | 'institutional')
              : 'none';
        const nowServer = serverTimestamp();

        const batch = writeBatch(db);
        if (snap?.exists()) {
          batch.update(subRef, {
            tier: params.tier,
            status: params.status,
            billingCycle: params.billingCycle,
            autoRenew: Boolean(params.autoRenew),
            billingStatus: params.billingStatus,
            requestedTier: clearedRequested,
            adminNote: safeNote,
            priceUsdMonthly,
            expiresAtMs,
            updatedBy: actorUid,
            updatedAt: nowServer,
          });
        } else {
          batch.set(subRef, {
            uid: tUid,
            tier: params.tier,
            status: params.status,
            billingCycle: params.billingCycle,
            autoRenew: Boolean(params.autoRenew),
            billingStatus: params.billingStatus,
            requestedTier: clearedRequested,
            paymentMethod: 'NONE',
            paymentRef: '',
            adminNote: safeNote,
            priceUsdMonthly,
            expiresAtMs,
            updatedBy: actorUid,
            createdAt: nowServer,
            updatedAt: nowServer,
          });
        }

        const logId = sanitizeDocId(`sub_${Date.now()}`);
        batch.set(doc(db, 'users', tUid, 'auditLogs', logId), {
          uid: tUid,
          actorUid,
          category: 'SUBSCRIPTION',
          severity: params.billingStatus === 'rejected' ? 'warn' : 'ok',
          action: 'ADMIN_SUBSCRIPTION_UPDATE',
          summary: clampStr(
            `Plan set to ${params.tier.toUpperCase()} (${params.status} / ${params.billingStatus}) · $${priceUsdMonthly}/mo${safeNote ? ` · ${safeNote}` : ''}.`,
            320
          ),
          createdAt: nowServer,
        });

        await batch
          .commit()
          .catch((err) =>
            handleFirestoreError(err, OperationType.UPDATE, `users/${tUid}/subscription/current`)
          );

        if (tUid === actorUid) {
          const nowMs = Date.now();
          setSubscription((prev) => ({
            uid: tUid,
            tier: params.tier,
            status: params.status,
            billingCycle: params.billingCycle,
            autoRenew: Boolean(params.autoRenew),
            billingStatus: params.billingStatus,
            requestedTier: clearedRequested,
            paymentMethod: prev?.paymentMethod ?? 'NONE',
            paymentRef: prev?.paymentRef ?? '',
            adminNote: safeNote,
            priceUsdMonthly,
            expiresAtMs,
            updatedBy: actorUid,
            createdAtMs: prev?.createdAtMs ?? nowMs,
            updatedAtMs: nowMs,
          }));
        }
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to update user subscription tier.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [isAdmin, captureFriendlyError]
  );

  const adminResetUserUsage = useCallback(
    async (targetUid: string): Promise<boolean> => {
      if (!auth.currentUser || !isAdmin) return false;
      const actorUid = auth.currentUser.uid;
      const tUid = sanitizeDocId(targetUid);
      const dayKey = getEatDayKey();
      const ref = doc(db, 'users', tUid, 'usage', dayKey);
      setIsSyncing(true);
      setAuthError(null);
      try {
        const snap = await getDoc(ref).catch(() => null);
        const nowServer = serverTimestamp();
        const batch = writeBatch(db);
        if (snap?.exists()) {
          batch.update(ref, {
            aiCalls: 0,
            p2pScans: 0,
            ordersPlaced: 0,
            reportExports: 0,
            cloudSyncs: 0,
            updatedAt: nowServer,
          });
        } else {
          batch.set(ref, {
            uid: tUid,
            dayKey,
            aiCalls: 0,
            p2pScans: 0,
            ordersPlaced: 0,
            reportExports: 0,
            cloudSyncs: 0,
            createdAt: nowServer,
            updatedAt: nowServer,
          });
        }
        const logId = sanitizeDocId(`usage_${Date.now()}`);
        batch.set(doc(db, 'users', tUid, 'auditLogs', logId), {
          uid: tUid,
          actorUid,
          category: 'USAGE',
          severity: 'ok',
          action: 'ADMIN_USAGE_RESET',
          summary: `Reset daily usage quotas for ${dayKey} (EAT) to 0.`,
          createdAt: nowServer,
        });
        await batch
          .commit()
          .catch((err) =>
            handleFirestoreError(err, OperationType.UPDATE, `users/${tUid}/usage/${dayKey}`)
          );
        if (tUid === actorUid) {
          setTodayUsage(createEmptyUsage(tUid, dayKey));
        }
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to reset user usage quota.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [isAdmin, captureFriendlyError]
  );

  const adminSetAdminRegistry = useCallback(
    async (targetUid: string, grant: boolean): Promise<boolean> => {
      if (!auth.currentUser || !isAdmin) return false;
      const actorUid = auth.currentUser.uid;
      const tUid = sanitizeDocId(targetUid);
      if (!grant && tUid === actorUid) {
        setAuthError('You cannot revoke your own admin registry entry.');
        return false;
      }
      setIsSyncing(true);
      setAuthError(null);
      try {
        const admRef = doc(db, 'admins', tUid);
        if (grant) {
          await setDoc(admRef, {
            uid: tUid,
            grantedBy: actorUid,
            createdAt: serverTimestamp(),
          }).catch((err) => handleFirestoreError(err, OperationType.CREATE, `admins/${tUid}`));
        } else {
          await deleteDoc(admRef).catch((err) =>
            handleFirestoreError(err, OperationType.DELETE, `admins/${tUid}`)
          );
        }
        const logId = sanitizeDocId(`adm_${Date.now()}`);
        await setDoc(doc(db, 'users', tUid, 'auditLogs', logId), {
          uid: tUid,
          actorUid,
          category: 'PERMISSION',
          severity: grant ? 'warn' : 'ok',
          action: grant ? 'ADMIN_REGISTRY_GRANTED' : 'ADMIN_REGISTRY_REVOKED',
          summary: grant
            ? 'Granted trusted admin registry access (/admins).'
            : 'Revoked trusted admin registry access (/admins).',
          createdAt: serverTimestamp(),
        }).catch(() => undefined);
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to update admin registry.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [isAdmin, captureFriendlyError]
  );

  const adminSaveLaunchConfig = useCallback(
    async (cfg: Omit<PlatformLaunchConfig, 'updatedBy' | 'updatedAtMs'>): Promise<boolean> => {
      if (!auth.currentUser || !isAdmin) return false;
      const actorUid = auth.currentUser.uid;
      setIsSyncing(true);
      setAuthError(null);
      try {
        const payload = {
          registrationOpen: Boolean(cfg.registrationOpen),
          maintenanceMode: Boolean(cfg.maintenanceMode),
          requireVerifiedEmail: Boolean(cfg.requireVerifiedEmail),
          defaultTier: cfg.defaultTier === 'pro' ? ('pro' as const) : ('free' as const),
          announcementBanner: clampStr(cfg.announcementBanner, 240),
          freeAiDaily: Math.trunc(clampNum(cfg.freeAiDaily, 0, 10_000, 10)),
          freeP2pDaily: Math.trunc(clampNum(cfg.freeP2pDaily, 0, 10_000, 15)),
          freeOrdersDaily: Math.trunc(clampNum(cfg.freeOrdersDaily, 0, 10_000, 25)),
          proAiDaily: Math.trunc(clampNum(cfg.proAiDaily, 0, 50_000, 100)),
          proP2pDaily: Math.trunc(clampNum(cfg.proP2pDaily, 0, 50_000, 150)),
          proOrdersDaily: Math.trunc(clampNum(cfg.proOrdersDaily, 0, 50_000, 250)),
          instAiDaily: Math.trunc(clampNum(cfg.instAiDaily, 0, 100_000, 500)),
          instP2pDaily: Math.trunc(clampNum(cfg.instP2pDaily, 0, 100_000, 1000)),
          instOrdersDaily: Math.trunc(clampNum(cfg.instOrdersDaily, 0, 100_000, 2000)),
          updatedBy: actorUid,
          updatedAt: serverTimestamp(),
        };
        await setDoc(doc(db, 'platformConfig', 'launch'), payload).catch((err) =>
          handleFirestoreError(err, OperationType.WRITE, 'platformConfig/launch')
        );
        setLaunchConfig({
          ...payload,
          updatedAtMs: Date.now(),
        });
        await appendAuditLog(
          'SYSTEM',
          payload.maintenanceMode ? 'warn' : 'ok',
          'LAUNCH_CONFIG_UPDATED',
          `Registration ${payload.registrationOpen ? 'OPEN' : 'PAUSED'} · Maintenance ${payload.maintenanceMode ? 'ON' : 'OFF'} · Free AI ${payload.freeAiDaily}/d.`
        );
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to save global launch configuration.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [isAdmin, appendAuditLog, captureFriendlyError]
  );

  // =========================================================================
  // Live Client <-> Admin Support Threads & Admin Notification Channels
  // =========================================================================

  const refreshCommunicationData = useCallback(async () => {
    const fbUser = auth.currentUser;
    if (!fbUser) return;
    const uid = fbUser.uid;
    try {
      const threadsPromise = isAdmin
        ? getDocs(query(collection(db, 'supportThreads'), limit(50))).catch((err) =>
            handleFirestoreError(err, OperationType.LIST, 'supportThreads')
          )
        : getDocs(query(collection(db, 'supportThreads'), where('uid', '==', uid), limit(25))).catch(
            (err) => handleFirestoreError(err, OperationType.LIST, 'supportThreads')
          );

      const notifAllPromise = isAdmin
        ? getDocs(query(collection(db, 'notifications'), limit(60))).catch((err) =>
            handleFirestoreError(err, OperationType.LIST, 'notifications')
          )
        : Promise.all([
            getDocs(
              query(collection(db, 'notifications'), where('targetUid', '==', 'ALL'), limit(35))
            ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'notifications')),
            getDocs(
              query(collection(db, 'notifications'), where('targetUid', '==', uid), limit(25))
            ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'notifications')),
          ]);

      const readsPromise = getDocs(
        query(collection(db, 'users', uid, 'notificationReads'), where('uid', '==', uid), limit(100))
      ).catch((err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/notificationReads`));

      const groupsPromise = isAdmin
        ? getDocs(query(collection(db, 'commGroups'), limit(50))).catch((err) =>
            handleFirestoreError(err, OperationType.LIST, 'commGroups')
          )
        : getDocs(
            query(collection(db, 'commGroups'), where('visibility', '==', 'PUBLIC'), limit(40))
          ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'commGroups'));

      const membershipsPromise = getDocs(
        query(collectionGroup(db, 'members'), where('uid', '==', uid), limit(40))
      ).catch(() => null);

      const [threadsSnap, notifResult, readsSnap, groupsSnap, membershipsSnap] = await Promise.all([
        threadsPromise,
        notifAllPromise,
        readsPromise,
        groupsPromise,
        membershipsPromise,
      ]);

      const parsedThreads: SupportThread[] = threadsSnap.docs
        .map((d) => {
          const x = d.data() as Record<string, unknown>;
          return {
            threadId: String(x.threadId ?? d.id),
            uid: String(x.uid ?? ''),
            userDisplayName: String(x.userDisplayName ?? 'Trader'),
            category: (x.category as SupportCategory) ?? 'GENERAL',
            status: (x.status as SupportStatus) ?? 'AI_ACTIVE',
            severity: (x.severity as SupportSeverity) ?? 'LOW',
            escalationReason: String(x.escalationReason ?? ''),
            lastMessagePreview: String(x.lastMessagePreview ?? ''),
            escalatedAtMs: Number(x.escalatedAtMs ?? 0),
            createdAtMs: tsToMs(x.createdAt),
            updatedAtMs: tsToMs(x.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      setSupportThreads(parsedThreads);

      const notifDocs = Array.isArray(notifResult)
        ? [...notifResult[0].docs, ...notifResult[1].docs]
        : notifResult.docs;
      const notifMap = new Map<string, AdminNotification>();
      for (const d of notifDocs) {
        const x = d.data() as Record<string, unknown>;
        notifMap.set(d.id, {
          id: d.id,
          title: String(x.title ?? ''),
          body: String(x.body ?? ''),
          severity: (x.severity as AdminNotificationSeverity) ?? 'info',
          targetUid: String(x.targetUid ?? 'ALL'),
          actionModule: String(x.actionModule ?? ''),
          createdByUid: String(x.createdByUid ?? ''),
          createdByName: String(x.createdByName ?? 'Admin'),
          createdAtMs: tsToMs(x.createdAt),
        });
      }
      setNotifications(Array.from(notifMap.values()).sort((a, b) => b.createdAtMs - a.createdAtMs));

      const readIds = readsSnap.docs.map((d) => String((d.data() as Record<string, unknown>).notificationId ?? d.id));
      setReadNotificationIds(readIds);

      const joinedIds = membershipsSnap
        ? membershipsSnap.docs
            .map((d) => String((d.data() as Record<string, unknown>).groupId ?? ''))
            .filter(Boolean)
        : [];
      setMyGroupIds(Array.from(new Set(joinedIds)));

      const groupMap = new Map<string, CommGroup>();
      const parseGroupDoc = (id: string, x: Record<string, unknown>): CommGroup => ({
        groupId: String(x.groupId ?? id),
        name: String(x.name ?? 'Trading Group'),
        description: String(x.description ?? ''),
        visibility: x.visibility === 'INVITE' ? 'INVITE' : 'PUBLIC',
        aiEnabled: Boolean(x.aiEnabled),
        createdByUid: String(x.createdByUid ?? ''),
        createdByName: String(x.createdByName ?? 'Admin'),
        lastMessagePreview: String(x.lastMessagePreview ?? ''),
        memberCount: Number(x.memberCount ?? 0),
        createdAtMs: tsToMs(x.createdAt),
        updatedAtMs: tsToMs(x.updatedAt),
      });

      for (const d of groupsSnap.docs) {
        groupMap.set(d.id, parseGroupDoc(d.id, d.data() as Record<string, unknown>));
      }

      // Fetch any INVITE groups the client belongs to that aren't in the PUBLIC list
      const missingInviteIds = joinedIds.filter((gid) => !groupMap.has(gid)).slice(0, 20);
      if (missingInviteIds.length > 0) {
        const extraSnaps = await Promise.all(
          missingInviteIds.map((gid) =>
            getDoc(doc(db, 'commGroups', sanitizeDocId(gid, 'grp'))).catch(() => null)
          )
        );
        for (const s of extraSnaps) {
          if (s?.exists()) {
            groupMap.set(s.id, parseGroupDoc(s.id, s.data() as Record<string, unknown>));
          }
        }
      }
      setCommGroups(Array.from(groupMap.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs));
    } catch {
      // handled gracefully via error collector
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!authReady || !user) return;
    void refreshCommunicationData();
  }, [authReady, user, isAdmin, refreshCommunicationData]);

  const loadThreadMessages = useCallback(
    async (threadId: string, ownerUid: string): Promise<SupportMessage[]> => {
      if (!auth.currentUser) return [];
      const cleanThread = sanitizeDocId(threadId, 'thr');
      const cleanOwner = sanitizeDocId(ownerUid, auth.currentUser.uid);
      try {
        const snap = await getDocs(
          query(
            collection(db, 'supportThreads', cleanThread, 'messages'),
            where('ownerUid', '==', cleanOwner),
            limit(80)
          )
        ).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, `supportThreads/${cleanThread}/messages`)
        );
        return snap.docs
          .map((d) => {
            const x = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              threadId: String(x.threadId ?? cleanThread),
              ownerUid: String(x.ownerUid ?? cleanOwner),
              senderUid: String(x.senderUid ?? ''),
              senderRole: (x.senderRole as SupportMessage['senderRole']) ?? 'CLIENT',
              senderName: String(x.senderName ?? 'User'),
              body: String(x.body ?? ''),
              createdAtMs: tsToMs(x.createdAt),
            };
          })
          .sort((a, b) => a.createdAtMs - b.createdAtMs);
      } catch {
        return [];
      }
    },
    []
  );

  const sendSupportMessage = useCallback(
    async (params: {
      threadId?: string;
      message: string;
      category?: SupportCategory;
      context?: { module?: string; tradingMode?: string; binanceEnv?: string };
    }): Promise<{ threadId: string; escalated: boolean; messages: SupportMessage[] } | null> => {
      const fbUser = auth.currentUser;
      if (!fbUser || !profile) {
        setAuthError('Sign in with your verified Google account to open a live support channel.');
        return null;
      }
      const cleanBody = clampStr(params.message, 1800);
      if (!cleanBody) return null;
      const sensitive = detectAccidentalSensitiveInput(cleanBody, { fieldKind: 'generic' });
      if (sensitive) {
        setAuthError(sensitive);
        return null;
      }

      setIsSyncing(true);
      try {
        const isExisting = Boolean(params.threadId);
        const threadId = params.threadId
          ? sanitizeDocId(params.threadId, 'thr')
          : sanitizeDocId(`thr_${fbUser.uid.slice(0, 8)}_${Date.now().toString(36)}`, 'thr');

        const existingThread = supportThreads.find((t) => t.threadId === threadId);
        const priorMsgs = isExisting ? await loadThreadMessages(threadId, fbUser.uid) : [];

        // Run server-side AI triage first
        const triageRes = await binanceApi.supportTriage({
          message: cleanBody,
          category: params.category || existingThread?.category,
          history: priorMsgs.slice(-8).map((m) => ({ role: m.senderRole, text: m.body })),
          userDisplayName: profile.displayName,
          context: params.context,
        });
        if (!triageRes.ok) {
          throw new Error(triageRes.error || 'Support AI triage failed.');
        }
        const triage = triageRes.data;

        const nextStatus: SupportStatus =
          existingThread?.status === 'ESCALATED_ADMIN' || triage.shouldEscalateToHuman
            ? 'ESCALATED_ADMIN'
            : 'AI_ACTIVE';

        const nowMs = Date.now();
        const clientMsgId = sanitizeDocId(`msg_${nowMs.toString(36)}_c`, 'msg');
        const aiMsgId = sanitizeDocId(`msg_${(nowMs + 1).toString(36)}_a`, 'msg');

        const batch = writeBatch(db);
        const threadRef = doc(db, 'supportThreads', threadId);
        const escalationReason =
          triage.escalationReason || existingThread?.escalationReason || '';

        if (!existingThread) {
          batch.set(threadRef, {
            threadId,
            uid: fbUser.uid,
            userDisplayName: clampStr(profile.displayName || 'Trader', 80),
            category: triage.category,
            status: nextStatus,
            severity: triage.severity,
            escalationReason: clampStr(escalationReason, 300),
            lastMessagePreview: clampStr(triage.reply, 220),
            escalatedAtMs: nextStatus === 'ESCALATED_ADMIN' ? nowMs : 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(threadRef, {
            category: triage.category,
            status: nextStatus,
            severity: triage.severity,
            escalationReason: clampStr(escalationReason, 300),
            lastMessagePreview: clampStr(triage.reply, 220),
            escalatedAtMs:
              nextStatus === 'ESCALATED_ADMIN'
                ? existingThread.escalatedAtMs || nowMs
                : existingThread.escalatedAtMs || 0,
            updatedAt: serverTimestamp(),
          });
        }

        const clientMsgRef = doc(db, 'supportThreads', threadId, 'messages', clientMsgId);
        batch.set(clientMsgRef, {
          threadId,
          ownerUid: fbUser.uid,
          senderUid: fbUser.uid,
          senderRole: 'CLIENT',
          senderName: clampStr(profile.displayName || 'Client', 80),
          body: cleanBody,
          createdAt: serverTimestamp(),
        });

        // AI responds whenever thread isn't already taken over silently or on initial escalation
        const aiBody = clampStr(triage.reply, 1800);
        const aiMsgRef = doc(db, 'supportThreads', threadId, 'messages', aiMsgId);
        batch.set(aiMsgRef, {
          threadId,
          ownerUid: fbUser.uid,
          senderUid: fbUser.uid,
          senderRole: 'AI',
          senderName: triage.shouldEscalateToHuman
            ? 'AI Support Specialist (Escalated to Admin)'
            : 'AI Support Specialist',
          body: aiBody,
          createdAt: serverTimestamp(),
        });

        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.WRITE, `supportThreads/${threadId}`)
        );

        await refreshCommunicationData();
        const updatedMsgs = await loadThreadMessages(threadId, fbUser.uid);
        return {
          threadId,
          escalated: nextStatus === 'ESCALATED_ADMIN',
          messages: updatedMsgs,
        };
      } catch (err) {
        captureFriendlyError(err, 'Failed to send support message.');
        return null;
      } finally {
        setIsSyncing(false);
      }
    },
    [profile, supportThreads, loadThreadMessages, refreshCommunicationData, captureFriendlyError]
  );

  const escalateSupportThread = useCallback(
    async (threadId: string, reason = 'Client requested direct human Admin support'): Promise<boolean> => {
      if (!auth.currentUser) return false;
      const cleanId = sanitizeDocId(threadId, 'thr');
      setIsSyncing(true);
      try {
        await updateDoc(doc(db, 'supportThreads', cleanId), {
          status: 'ESCALATED_ADMIN',
          severity: 'HIGH',
          escalationReason: clampStr(reason, 300),
          escalatedAtMs: Date.now(),
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, `supportThreads/${cleanId}`));
        await refreshCommunicationData();
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to escalate thread.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [refreshCommunicationData, captureFriendlyError]
  );

  const resolveSupportThread = useCallback(
    async (threadId: string): Promise<boolean> => {
      if (!auth.currentUser) return false;
      const cleanId = sanitizeDocId(threadId, 'thr');
      setIsSyncing(true);
      try {
        await updateDoc(doc(db, 'supportThreads', cleanId), {
          status: 'RESOLVED',
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, `supportThreads/${cleanId}`));
        await refreshCommunicationData();
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to resolve thread.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [refreshCommunicationData, captureFriendlyError]
  );

  const sendAdminSupportReply = useCallback(
    async (
      threadId: string,
      ownerUid: string,
      body: string,
      resolveAfter = false
    ): Promise<boolean> => {
      if (!auth.currentUser || !isAdmin || !profile) return false;
      const cleanId = sanitizeDocId(threadId, 'thr');
      const cleanOwner = sanitizeDocId(ownerUid, 'usr');
      const cleanBody = clampStr(body, 1800);
      if (!cleanBody) return false;
      setIsSyncing(true);
      try {
        const batch = writeBatch(db);
        const msgId = sanitizeDocId(`msg_${Date.now().toString(36)}_adm`, 'msg');
        batch.set(doc(db, 'supportThreads', cleanId, 'messages', msgId), {
          threadId: cleanId,
          ownerUid: cleanOwner,
          senderUid: auth.currentUser.uid,
          senderRole: 'ADMIN',
          senderName: clampStr(profile.displayName || 'Human Admin', 80),
          body: cleanBody,
          createdAt: serverTimestamp(),
        });
        batch.update(doc(db, 'supportThreads', cleanId), {
          status: resolveAfter ? 'RESOLVED' : 'ESCALATED_ADMIN',
          lastMessagePreview: clampStr(`[Admin] ${cleanBody}`, 220),
          updatedAt: serverTimestamp(),
        });
        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.WRITE, `supportThreads/${cleanId}`)
        );
        await refreshCommunicationData();
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to send Admin reply.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [isAdmin, profile, refreshCommunicationData, captureFriendlyError]
  );

  const createAdminNotification = useCallback(
    async (params: {
      title: string;
      body: string;
      severity: AdminNotificationSeverity;
      targetUid: string;
      actionModule?: string;
    }): Promise<boolean> => {
      if (!auth.currentUser || !isAdmin || !profile) return false;
      const cleanTitle = clampStr(params.title, 120);
      const cleanBody = clampStr(params.body, 1200);
      const targetUid = params.targetUid.trim() === 'ALL' ? 'ALL' : sanitizeDocId(params.targetUid, 'ALL');
      if (!cleanTitle || !cleanBody) {
        setAuthError('Notification title and body are required.');
        return false;
      }
      setIsSyncing(true);
      try {
        const notifId = sanitizeDocId(`ntf_${Date.now().toString(36)}`, 'ntf');
        await setDoc(doc(db, 'notifications', notifId), {
          title: cleanTitle,
          body: cleanBody,
          severity: params.severity,
          targetUid,
          actionModule: clampStr(params.actionModule ?? '', 32),
          createdByUid: auth.currentUser.uid,
          createdByName: clampStr(profile.displayName || 'Admin', 80),
          createdAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, `notifications/${notifId}`));

        await appendAuditLog(
          'COMMS',
          params.severity === 'critical' ? 'warn' : 'ok',
          'ADMIN_NOTIFICATION_SENT',
          `Broadcast "${cleanTitle}" to ${targetUid}`
        );
        await refreshCommunicationData();
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to publish notification.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [isAdmin, profile, appendAuditLog, refreshCommunicationData, captureFriendlyError]
  );

  const markNotificationRead = useCallback(async (notificationId: string) => {
    const fbUser = auth.currentUser;
    if (!fbUser) return;
    const cleanId = sanitizeDocId(notificationId, 'ntf');
    setReadNotificationIds((prev) => (prev.includes(cleanId) ? prev : [...prev, cleanId]));
    try {
      await setDoc(doc(db, 'users', fbUser.uid, 'notificationReads', cleanId), {
        uid: fbUser.uid,
        notificationId: cleanId,
        readAt: serverTimestamp(),
      }).catch((err) =>
        handleFirestoreError(err, OperationType.CREATE, `users/${fbUser.uid}/notificationReads/${cleanId}`)
      );
    } catch {
      // non-fatal optimistic read receipt
    }
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    const fbUser = auth.currentUser;
    if (!fbUser) return;
    const unread = notifications.filter((n) => !readNotificationIds.includes(n.id));
    if (unread.length === 0) return;
    setReadNotificationIds((prev) => Array.from(new Set([...prev, ...unread.map((u) => u.id)])));
    try {
      const batch = writeBatch(db);
      for (const n of unread.slice(0, 40)) {
        const cleanId = sanitizeDocId(n.id, 'ntf');
        batch.set(doc(db, 'users', fbUser.uid, 'notificationReads', cleanId), {
          uid: fbUser.uid,
          notificationId: cleanId,
          readAt: serverTimestamp(),
        });
      }
      await batch.commit().catch((err) =>
        handleFirestoreError(err, OperationType.WRITE, `users/${fbUser.uid}/notificationReads`)
      );
    } catch {
      // non-fatal
    }
  }, [notifications, readNotificationIds]);

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !readNotificationIds.includes(n.id)).length,
    [notifications, readNotificationIds]
  );

  const escalatedSupportCount = useMemo(
    () => supportThreads.filter((t) => t.status === 'ESCALATED_ADMIN').length,
    [supportThreads]
  );

  // =========================================================================
  // Live Multi-User Communication Groups (/commGroups/{groupId})
  // =========================================================================

  const loadGroupMembers = useCallback(async (groupId: string): Promise<CommGroupMember[]> => {
    if (!auth.currentUser) return [];
    const cleanId = sanitizeDocId(groupId, 'grp');
    try {
      const snap = await getDocs(
        query(collection(db, 'commGroups', cleanId, 'members'), limit(100))
      ).catch((err) => handleFirestoreError(err, OperationType.LIST, `commGroups/${cleanId}/members`));
      return snap.docs
        .map((d) => {
          const x = d.data() as Record<string, unknown>;
          return {
            groupId: String(x.groupId ?? cleanId),
            uid: String(x.uid ?? d.id),
            displayName: String(x.displayName ?? 'Member'),
            role: x.role === 'ADMIN' ? ('ADMIN' as const) : ('MEMBER' as const),
            joinedAtMs: tsToMs(x.joinedAt),
          };
        })
        .sort((a, b) => a.joinedAtMs - b.joinedAtMs);
    } catch {
      return [];
    }
  }, []);

  const loadGroupMessages = useCallback(async (groupId: string): Promise<CommGroupMessage[]> => {
    if (!auth.currentUser) return [];
    const cleanId = sanitizeDocId(groupId, 'grp');
    try {
      const snap = await getDocs(
        query(collection(db, 'commGroups', cleanId, 'messages'), limit(120))
      ).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, `commGroups/${cleanId}/messages`)
      );
      return snap.docs
        .map((d) => {
          const x = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            groupId: String(x.groupId ?? cleanId),
            senderUid: String(x.senderUid ?? ''),
            senderRole: (x.senderRole as CommGroupMessage['senderRole']) ?? 'CLIENT',
            senderName: String(x.senderName ?? 'Member'),
            body: String(x.body ?? ''),
            createdAtMs: tsToMs(x.createdAt),
          };
        })
        .sort((a, b) => a.createdAtMs - b.createdAtMs);
    } catch {
      return [];
    }
  }, []);

  const createCommGroup = useCallback(
    async (params: {
      name: string;
      description: string;
      visibility: GroupVisibility;
      aiEnabled: boolean;
    }): Promise<CommGroup | null> => {
      const fbUser = auth.currentUser;
      if (!fbUser || !isAdmin || !profile) {
        setAuthError('Admin privileges are required to create a communication group.');
        return null;
      }
      const cleanName = clampStr(params.name, 80);
      if (cleanName.length < 2) {
        setAuthError('Group name must be at least 2 characters.');
        return null;
      }
      const cleanDesc = clampStr(params.description, 300);
      const groupId = sanitizeDocId(`grp_${Date.now().toString(36)}`, 'grp');
      setIsSyncing(true);
      try {
        const preview = clampStr(`Room opened by ${profile.displayName || 'Admin'}`, 240);
        // Sequential writes so groupParentExists(groupId) evaluates true when adding creator member doc
        await setDoc(doc(db, 'commGroups', groupId), {
          groupId,
          name: cleanName,
          description: cleanDesc,
          visibility: params.visibility,
          aiEnabled: Boolean(params.aiEnabled),
          createdByUid: fbUser.uid,
          createdByName: clampStr(profile.displayName || 'Admin', 80),
          lastMessagePreview: preview,
          memberCount: 1,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, `commGroups/${groupId}`));

        await setDoc(doc(db, 'commGroups', groupId, 'members', fbUser.uid), {
          groupId,
          uid: fbUser.uid,
          displayName: clampStr(profile.displayName || 'Admin', 80),
          role: 'ADMIN',
          joinedAt: serverTimestamp(),
        }).catch((err) =>
          handleFirestoreError(err, OperationType.CREATE, `commGroups/${groupId}/members/${fbUser.uid}`)
        );

        await appendAuditLog(
          'COMMS',
          'ok',
          'GROUP_CREATED',
          `Created ${params.visibility} group "${cleanName}"`
        );
        await refreshCommunicationData();
        const nowMs = Date.now();
        return {
          groupId,
          name: cleanName,
          description: cleanDesc,
          visibility: params.visibility,
          aiEnabled: Boolean(params.aiEnabled),
          createdByUid: fbUser.uid,
          createdByName: profile.displayName || 'Admin',
          lastMessagePreview: preview,
          memberCount: 1,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };
      } catch (err) {
        captureFriendlyError(err, 'Failed to create group.');
        return null;
      } finally {
        setIsSyncing(false);
      }
    },
    [isAdmin, profile, appendAuditLog, refreshCommunicationData, captureFriendlyError]
  );

  const joinPublicCommGroup = useCallback(
    async (groupId: string): Promise<boolean> => {
      const fbUser = auth.currentUser;
      if (!fbUser || !profile) return false;
      const cleanId = sanitizeDocId(groupId, 'grp');
      const targetGroup = commGroups.find((g) => g.groupId === cleanId);
      if (!targetGroup || targetGroup.visibility !== 'PUBLIC') return false;
      if (myGroupIds.includes(cleanId)) return true;

      setIsSyncing(true);
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'commGroups', cleanId, 'members', fbUser.uid), {
          groupId: cleanId,
          uid: fbUser.uid,
          displayName: clampStr(profile.displayName || 'Trader', 80),
          role: isAdmin ? 'ADMIN' : 'MEMBER',
          joinedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'commGroups', cleanId), {
          memberCount: Math.max(0, targetGroup.memberCount) + 1,
          updatedAt: serverTimestamp(),
        });
        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.WRITE, `commGroups/${cleanId}`)
        );
        await refreshCommunicationData();
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to join public group.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [profile, commGroups, myGroupIds, isAdmin, refreshCommunicationData, captureFriendlyError]
  );

  const leaveCommGroup = useCallback(
    async (groupId: string): Promise<boolean> => {
      const fbUser = auth.currentUser;
      if (!fbUser) return false;
      const cleanId = sanitizeDocId(groupId, 'grp');
      const targetGroup = commGroups.find((g) => g.groupId === cleanId);
      if (!targetGroup) return false;
      setIsSyncing(true);
      try {
        if (targetGroup.visibility === 'PUBLIC' || isAdmin) {
          const batch = writeBatch(db);
          batch.delete(doc(db, 'commGroups', cleanId, 'members', fbUser.uid));
          batch.update(doc(db, 'commGroups', cleanId), {
            memberCount: Math.max(0, targetGroup.memberCount - 1),
            updatedAt: serverTimestamp(),
          });
          await batch.commit().catch((err) =>
            handleFirestoreError(err, OperationType.WRITE, `commGroups/${cleanId}`)
          );
        } else {
          await deleteDoc(doc(db, 'commGroups', cleanId, 'members', fbUser.uid)).catch((err) =>
            handleFirestoreError(err, OperationType.DELETE, `commGroups/${cleanId}/members/${fbUser.uid}`)
          );
        }
        await refreshCommunicationData();
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to leave group.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [commGroups, isAdmin, refreshCommunicationData, captureFriendlyError]
  );

  const addMemberToCommGroup = useCallback(
    async (groupId: string, targetUid: string, displayName: string): Promise<boolean> => {
      if (!auth.currentUser || !isAdmin) return false;
      const cleanId = sanitizeDocId(groupId, 'grp');
      const cleanTarget = sanitizeDocId(targetUid, 'usr');
      const targetGroup = commGroups.find((g) => g.groupId === cleanId);
      if (!targetGroup) return false;
      setIsSyncing(true);
      try {
        const existingSnap = await getDoc(doc(db, 'commGroups', cleanId, 'members', cleanTarget)).catch(
          () => null
        );
        if (existingSnap?.exists()) return true;
        const batch = writeBatch(db);
        batch.set(doc(db, 'commGroups', cleanId, 'members', cleanTarget), {
          groupId: cleanId,
          uid: cleanTarget,
          displayName: clampStr(displayName || 'Trader', 80),
          role: 'MEMBER',
          joinedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'commGroups', cleanId), {
          memberCount: Math.max(0, targetGroup.memberCount) + 1,
          updatedAt: serverTimestamp(),
        });
        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.WRITE, `commGroups/${cleanId}`)
        );
        await refreshCommunicationData();
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to add member to group.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [isAdmin, commGroups, refreshCommunicationData, captureFriendlyError]
  );

  const removeMemberFromCommGroup = useCallback(
    async (groupId: string, targetUid: string): Promise<boolean> => {
      if (!auth.currentUser || !isAdmin) return false;
      const cleanId = sanitizeDocId(groupId, 'grp');
      const cleanTarget = sanitizeDocId(targetUid, 'usr');
      const targetGroup = commGroups.find((g) => g.groupId === cleanId);
      if (!targetGroup) return false;
      setIsSyncing(true);
      try {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'commGroups', cleanId, 'members', cleanTarget));
        batch.update(doc(db, 'commGroups', cleanId), {
          memberCount: Math.max(0, targetGroup.memberCount - 1),
          updatedAt: serverTimestamp(),
        });
        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.WRITE, `commGroups/${cleanId}`)
        );
        await refreshCommunicationData();
        return true;
      } catch (err) {
        captureFriendlyError(err, 'Failed to remove member.');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [isAdmin, commGroups, refreshCommunicationData, captureFriendlyError]
  );

  const sendCommGroupMessage = useCallback(
    async (params: {
      groupId: string;
      message: string;
      askAi?: boolean;
      context?: { module?: string; tradingMode?: string; binanceEnv?: string };
    }): Promise<CommGroupMessage[] | null> => {
      const fbUser = auth.currentUser;
      if (!fbUser || !profile) {
        setAuthError('Sign in with Google to participate in live trading groups.');
        return null;
      }
      const cleanId = sanitizeDocId(params.groupId, 'grp');
      const group = commGroups.find((g) => g.groupId === cleanId);
      if (!group) return null;

      const cleanBody = clampStr(params.message, 1900);
      if (!cleanBody) return null;
      const sensitive = detectAccidentalSensitiveInput(cleanBody, { fieldKind: 'generic' });
      if (sensitive) {
        setAuthError(sensitive);
        return null;
      }

      setIsSyncing(true);
      try {
        // Auto-join PUBLIC groups if caller isn't already listed as a member
        if (!isAdmin && !myGroupIds.includes(cleanId)) {
          if (group.visibility === 'PUBLIC') {
            const joined = await joinPublicCommGroup(cleanId);
            if (!joined) return null;
          } else {
            setAuthError('You must be invited to this private group to post messages.');
            return null;
          }
        }

        const shouldAskAi =
          group.aiEnabled &&
          (Boolean(params.askAi) ||
            /@ai\b|\/ai\b/i.test(cleanBody) ||
            cleanBody.trim().endsWith('?'));

        let aiReplyText = '';
        if (shouldAskAi) {
          const prior = await loadGroupMessages(cleanId);
          const aiRes = await binanceApi.groupAiReply({
            groupName: group.name,
            groupDescription: group.description,
            message: cleanBody,
            senderName: profile.displayName || 'Member',
            senderRole: isAdmin ? 'ADMIN' : 'CLIENT',
            history: prior.slice(-8).map((m) => ({
              senderName: m.senderName,
              senderRole: m.senderRole,
              text: m.body,
            })),
            context: params.context,
          });
          if (aiRes.ok && aiRes.data.reply) {
            aiReplyText = clampStr(aiRes.data.reply, 1900);
          }
        }

        const nowMs = Date.now();
        const userMsgId = sanitizeDocId(`gm_${nowMs.toString(36)}_u`, 'gm');
        const senderRole: CommGroupMessage['senderRole'] = isAdmin ? 'ADMIN' : 'CLIENT';
        const senderName = clampStr(profile.displayName || (isAdmin ? 'Admin' : 'Trader'), 80);

        const batch = writeBatch(db);
        batch.set(doc(db, 'commGroups', cleanId, 'messages', userMsgId), {
          groupId: cleanId,
          senderUid: fbUser.uid,
          senderRole,
          senderName,
          body: cleanBody,
          createdAt: serverTimestamp(),
        });

        let previewText = `${senderName}: ${cleanBody}`;
        if (aiReplyText) {
          const aiMsgId = sanitizeDocId(`gm_${(nowMs + 1).toString(36)}_ai`, 'gm');
          batch.set(doc(db, 'commGroups', cleanId, 'messages', aiMsgId), {
            groupId: cleanId,
            senderUid: fbUser.uid,
            senderRole: 'AI',
            senderName: 'Group AI Moderator',
            body: aiReplyText,
            createdAt: serverTimestamp(),
          });
          previewText = `AI: ${aiReplyText}`;
        }

        batch.update(doc(db, 'commGroups', cleanId), {
          lastMessagePreview: clampStr(previewText, 240),
          updatedAt: serverTimestamp(),
        });

        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.WRITE, `commGroups/${cleanId}/messages`)
        );
        await refreshCommunicationData();
        return await loadGroupMessages(cleanId);
      } catch (err) {
        captureFriendlyError(err, 'Failed to post group message.');
        return null;
      } finally {
        setIsSyncing(false);
      }
    },
    [
      profile,
      commGroups,
      isAdmin,
      myGroupIds,
      joinPublicCommGroup,
      loadGroupMessages,
      refreshCommunicationData,
      captureFriendlyError,
    ]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      authReady,
      user,
      profile,
      privateInfo,
      permissions,
      portfolioSnapshot,
      subscription,
      todayUsage,
      dailyLimits,
      launchConfig,
      auditLogs,
      syncCounts,
      isAdmin,
      isSigningIn,
      isSyncing,
      isNewRegistration,
      dismissOnboarding: () => setIsNewRegistration(false),
      authError,
      quotaExceeded,
      clearAuthError: () => setAuthError(null),
      connectivity,
      pingDatabase,
      signInWithGoogle,
      signOutUser,
      saveAccountSettings,
      updatePersonalRiskLimits,
      savePortfolioSnapshot,
      loadPortfolioSnapshot,
      requestSubscriptionUpgrade,
      cancelOrDowngradeSubscription,
      consumeUsageQuota,
      syncWorkspaceToCloud,
      loadWorkspaceFromCloud,
      saveRoadmapTaskCloud,
      loadRoadmapTasksCloud,
      appendAuditLog,
      refreshCloudSummary,
      adminLoadUsers,
      adminUpdateUserAccess,
      adminUpdateSubscription,
      adminResetUserUsage,
      adminSetAdminRegistry,
      adminSaveLaunchConfig,
      supportThreads,
      notifications,
      readNotificationIds,
      unreadNotificationsCount,
      escalatedSupportCount,
      refreshCommunicationData,
      loadThreadMessages,
      sendSupportMessage,
      escalateSupportThread,
      resolveSupportThread,
      sendAdminSupportReply,
      createAdminNotification,
      markNotificationRead,
      markAllNotificationsRead,
      commGroups,
      myGroupIds,
      loadGroupMembers,
      loadGroupMessages,
      createCommGroup,
      joinPublicCommGroup,
      leaveCommGroup,
      addMemberToCommGroup,
      removeMemberFromCommGroup,
      sendCommGroupMessage,
    }),
    [
      authReady,
      user,
      profile,
      privateInfo,
      permissions,
      portfolioSnapshot,
      subscription,
      todayUsage,
      dailyLimits,
      launchConfig,
      auditLogs,
      syncCounts,
      isAdmin,
      isSigningIn,
      isSyncing,
      isNewRegistration,
      authError,
      quotaExceeded,
      connectivity,
      pingDatabase,
      signInWithGoogle,
      signOutUser,
      saveAccountSettings,
      updatePersonalRiskLimits,
      savePortfolioSnapshot,
      loadPortfolioSnapshot,
      requestSubscriptionUpgrade,
      cancelOrDowngradeSubscription,
      consumeUsageQuota,
      syncWorkspaceToCloud,
      loadWorkspaceFromCloud,
      saveRoadmapTaskCloud,
      loadRoadmapTasksCloud,
      appendAuditLog,
      refreshCloudSummary,
      adminLoadUsers,
      adminUpdateUserAccess,
      adminUpdateSubscription,
      adminResetUserUsage,
      adminSetAdminRegistry,
      adminSaveLaunchConfig,
      supportThreads,
      notifications,
      readNotificationIds,
      unreadNotificationsCount,
      escalatedSupportCount,
      refreshCommunicationData,
      loadThreadMessages,
      sendSupportMessage,
      escalateSupportThread,
      resolveSupportThread,
      sendAdminSupportReply,
      createAdminNotification,
      markNotificationRead,
      markAllNotificationsRead,
      commGroups,
      myGroupIds,
      loadGroupMembers,
      loadGroupMessages,
      createCommGroup,
      joinPublicCommGroup,
      leaveCommGroup,
      addMemberToCommGroup,
      removeMemberFromCommGroup,
      sendCommGroupMessage,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
