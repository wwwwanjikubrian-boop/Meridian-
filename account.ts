import { DisplayCurrency, TradingMode } from './trading';

export type UserRole = 'viewer' | 'trader' | 'manager' | 'admin';
export type AccountStatus = 'active' | 'restricted' | 'suspended';
export type ExperienceLevel = 'beginner' | 'intermediate' | 'advanced' | 'institutional';

export interface UserProfilePublic {
  uid: string;
  displayName: string;
  photoUrl?: string;
  role: UserRole;
  accountStatus: AccountStatus;
  preferredCurrency: DisplayCurrency;
  timezone: string;
  experienceLevel: ExperienceLevel;
  tradingMode: TradingMode;
  onboardingCompleted: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  phone?: string;
  mpesaAlias?: string;
  country: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AccountPermissions {
  uid: string;
  role: UserRole;
  canTradeSpot: boolean;
  canTradeFutures: boolean;
  canTradeStocks: boolean;
  canTradeP2p: boolean;
  canUseAiSignals: boolean;
  canExportReports: boolean;
  canModifyRiskLimits: boolean;
  canSwitchLiveMode: boolean;
  maxLeverageAllowed: number;
  maxDailyLossUsdt: number;
  updatedBy: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CloudSecurityAuditLog {
  id: string;
  uid: string;
  actorUid: string;
  category:
    | 'AUTH'
    | 'PERMISSION'
    | 'SUBSCRIPTION'
    | 'USAGE'
    | 'PORTFOLIO'
    | 'SYNC'
    | 'MODE'
    | 'EXPORT'
    | 'SYSTEM'
    | 'COMMS';
  severity: 'ok' | 'warn' | 'error';
  action: string;
  summary: string;
  createdAtMs: number;
}

export interface CloudSyncCounts {
  trades: number;
  journal: number;
  watchlists: number;
  roadmap: number;
  auditLogs: number;
  lastSyncedAt: number | null;
}

export type RolePermissionPreset = Omit<
  AccountPermissions,
  'uid' | 'updatedBy' | 'createdAtMs' | 'updatedAtMs'
>;

export const ROLE_LABELS: Record<UserRole, { label: string; badgeClass: string; desc: string }> = {
  viewer: {
    label: 'Viewer (Read-Only)',
    badgeClass: 'border-white/[0.15] bg-white/[0.06] text-[#CBD5E1]',
    desc: 'Monitor charts, watchlists, calendar, and reports without order execution.',
  },
  trader: {
    label: 'Standard Trader',
    badgeClass: 'border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#7DD3FC]',
    desc: 'Execute Spot, Futures (≤10×), Stocks/NSE, and P2P in Demo mode with AI tools.',
  },
  manager: {
    label: 'Desk Manager',
    badgeClass: 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#FCD34D]',
    desc: 'Elevated leverage ceiling (≤25×), full exports, and risk-guardrail oversight.',
  },
  admin: {
    label: 'Workspace Admin',
    badgeClass: 'border-[#A78BFA]/45 bg-[#A78BFA]/15 text-[#DDD6FE]',
    desc: 'Full RBAC user & permission management, live-mode control, and audit review.',
  },
};

export const ROLE_PERMISSION_PRESETS: Record<UserRole, RolePermissionPreset> = {
  viewer: {
    role: 'viewer',
    canTradeSpot: false,
    canTradeFutures: false,
    canTradeStocks: false,
    canTradeP2p: false,
    canUseAiSignals: true,
    canExportReports: false,
    canModifyRiskLimits: false,
    canSwitchLiveMode: false,
    maxLeverageAllowed: 1,
    maxDailyLossUsdt: 0,
  },
  trader: {
    role: 'trader',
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
  },
  manager: {
    role: 'manager',
    canTradeSpot: true,
    canTradeFutures: true,
    canTradeStocks: true,
    canTradeP2p: true,
    canUseAiSignals: true,
    canExportReports: true,
    canModifyRiskLimits: true,
    canSwitchLiveMode: false,
    maxLeverageAllowed: 25,
    maxDailyLossUsdt: 10000,
  },
  admin: {
    role: 'admin',
    canTradeSpot: true,
    canTradeFutures: true,
    canTradeStocks: true,
    canTradeP2p: true,
    canUseAiSignals: true,
    canExportReports: true,
    canModifyRiskLimits: true,
    canSwitchLiveMode: true,
    maxLeverageAllowed: 50,
    maxDailyLossUsdt: 50000,
  },
};

export const BOOTSTRAP_ADMIN_EMAIL = 'macfyrem28@gmail.com';

// ============================================================================
// Phase 6: Public Launch — Portfolios, Subscriptions, Usage Quotas & Config
// ============================================================================

export type SubscriptionTier = 'free' | 'pro' | 'institutional';
export type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'canceled';
export type BillingCycle = 'monthly' | 'annual';
export type BillingRequestStatus = 'none' | 'pending_review' | 'approved' | 'rejected';
export type BillingPaymentMethod = 'NONE' | 'MPESA' | 'USDT' | 'INVOICE';
export type UsageMetricKey =
  | 'aiCalls'
  | 'p2pScans'
  | 'ordersPlaced'
  | 'reportExports'
  | 'cloudSyncs';

export interface CloudPortfolioSnapshot {
  uid: string;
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
  snapshotVersion: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface UserSubscription {
  uid: string;
  tier: SubscriptionTier;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  autoRenew: boolean;
  billingStatus: BillingRequestStatus;
  requestedTier: 'none' | 'pro' | 'institutional';
  paymentMethod: BillingPaymentMethod;
  paymentRef: string;
  adminNote: string;
  priceUsdMonthly: number;
  expiresAtMs: number;
  updatedBy: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface DailyUsageQuota {
  uid: string;
  dayKey: string; // YYYY-MM-DD in Africa/Nairobi (EAT)
  aiCalls: number;
  p2pScans: number;
  ordersPlaced: number;
  reportExports: number;
  cloudSyncs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PlatformLaunchConfig {
  registrationOpen: boolean;
  maintenanceMode: boolean;
  requireVerifiedEmail: boolean;
  defaultTier: 'free' | 'pro';
  announcementBanner: string;
  freeAiDaily: number;
  freeP2pDaily: number;
  freeOrdersDaily: number;
  proAiDaily: number;
  proP2pDaily: number;
  proOrdersDaily: number;
  instAiDaily: number;
  instP2pDaily: number;
  instOrdersDaily: number;
  updatedBy: string;
  updatedAtMs: number;
}

export interface SubscriptionPlanSpec {
  id: SubscriptionTier;
  name: string;
  tagline: string;
  priceUsdMonthly: number;
  priceUsdAnnualMonthly: number;
  priceKesMonthly: number;
  accentHex: string;
  badgeClass: string;
  maxLeverage: number;
  maxWatchlist: number;
  exportsDaily: number;
  cloudSyncsDaily: number;
  features: string[];
}

export const SUBSCRIPTION_PLANS: Record<SubscriptionTier, SubscriptionPlanSpec> = {
  free: {
    id: 'free',
    name: 'Starter',
    tagline: 'Individual trader sandbox & live market monitoring',
    priceUsdMonthly: 0,
    priceUsdAnnualMonthly: 0,
    priceKesMonthly: 0,
    accentHex: '#94A3B8',
    badgeClass: 'border-white/[0.14] bg-white/[0.06] text-[#CBD5E1]',
    maxLeverage: 5,
    maxWatchlist: 15,
    exportsDaily: 5,
    cloudSyncsDaily: 10,
    features: [
      'Binance Demo monitoring & live Spot/Futures feeds',
      'User-isolated cloud portfolio snapshot & journal',
      'Up to 10 AI chart/performance analyses per day',
      'Up to 15 live KES/USDT P2P scans per day',
      'Economic Calendar auto-synced to E.A.T (UTC+3)',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro Trader',
    tagline: 'Active multi-market & P2P intelligence operators',
    priceUsdMonthly: 29,
    priceUsdAnnualMonthly: 23,
    priceKesMonthly: 3750,
    accentHex: '#F0B90B',
    badgeClass: 'border-[#F0B90B]/45 bg-[#F0B90B]/15 text-[#FCD34D]',
    maxLeverage: 20,
    maxWatchlist: 100,
    exportsDaily: 50,
    cloudSyncsDaily: 80,
    features: [
      '100 AI chart, pattern & audit analyses per day',
      '150 live Binance P2P KES/USDT scans per day',
      'Full US Stocks, ETFs (bStocks) & NSE Kenya charts',
      'CSV & Markdown research memo and tax-ready exports',
      'Elevated risk guardrails & max 20× Futures cap',
    ],
  },
  institutional: {
    id: 'institutional',
    name: 'Institutional Desk',
    tagline: 'Multi-seat trading desks & high-frequency research',
    priceUsdMonthly: 99,
    priceUsdAnnualMonthly: 79,
    priceKesMonthly: 12800,
    accentHex: '#38BDF8',
    badgeClass: 'border-[#38BDF8]/45 bg-[#38BDF8]/15 text-[#7DD3FC]',
    maxLeverage: 50,
    maxWatchlist: 500,
    exportsDaily: 500,
    cloudSyncsDaily: 500,
    features: [
      '500 AI analyses & 1,000 P2P scans per day',
      '2,000 order validations/day & max 50× leverage cap',
      'Priority multi-user RBAC & Desk Manager seat controls',
      'Immutable security audit log retention & CSV dumps',
      'Dedicated invoice, M-Pesa Till, or USDT settlement',
    ],
  },
};

export const DEFAULT_PLATFORM_LAUNCH_CONFIG: PlatformLaunchConfig = {
  registrationOpen: true,
  maintenanceMode: false,
  requireVerifiedEmail: true,
  defaultTier: 'free',
  announcementBanner: '',
  freeAiDaily: 10,
  freeP2pDaily: 15,
  freeOrdersDaily: 25,
  proAiDaily: 100,
  proP2pDaily: 150,
  proOrdersDaily: 250,
  instAiDaily: 500,
  instP2pDaily: 1000,
  instOrdersDaily: 2000,
  updatedBy: 'system',
  updatedAtMs: Date.now(),
};

export function getEatDayKey(ts = Date.now()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Nairobi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(ts));
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

export function getTierDailyLimits(
  tier: SubscriptionTier,
  cfg: PlatformLaunchConfig
): Record<UsageMetricKey, number> {
  const plan = SUBSCRIPTION_PLANS[tier] ?? SUBSCRIPTION_PLANS.free;
  if (tier === 'institutional') {
    return {
      aiCalls: cfg.instAiDaily,
      p2pScans: cfg.instP2pDaily,
      ordersPlaced: cfg.instOrdersDaily,
      reportExports: plan.exportsDaily,
      cloudSyncs: plan.cloudSyncsDaily,
    };
  }
  if (tier === 'pro') {
    return {
      aiCalls: cfg.proAiDaily,
      p2pScans: cfg.proP2pDaily,
      ordersPlaced: cfg.proOrdersDaily,
      reportExports: plan.exportsDaily,
      cloudSyncs: plan.cloudSyncsDaily,
    };
  }
  return {
    aiCalls: cfg.freeAiDaily,
    p2pScans: cfg.freeP2pDaily,
    ordersPlaced: cfg.freeOrdersDaily,
    reportExports: plan.exportsDaily,
    cloudSyncs: plan.cloudSyncsDaily,
  };
}

// ============================================================================
// Live Communication Channels (Client <-> Admin AI Support & Notifications)
// ============================================================================

export type SupportCategory =
  | 'GENERAL'
  | 'BINANCE_SYNC'
  | 'AUTOPILOT'
  | 'P2P_MPESA'
  | 'BILLING'
  | 'SECURITY';

export type SupportStatus = 'AI_ACTIVE' | 'ESCALATED_ADMIN' | 'RESOLVED';
export type SupportSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type SupportSenderRole = 'CLIENT' | 'AI' | 'ADMIN';

export interface SupportThread {
  threadId: string;
  uid: string;
  userDisplayName: string;
  category: SupportCategory;
  status: SupportStatus;
  severity: SupportSeverity;
  escalationReason: string;
  lastMessagePreview: string;
  escalatedAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SupportMessage {
  id: string;
  threadId: string;
  ownerUid: string;
  senderUid: string;
  senderRole: SupportSenderRole;
  senderName: string;
  body: string;
  createdAtMs: number;
}

export type AdminNotificationSeverity = 'info' | 'warning' | 'critical' | 'success';

export interface AdminNotification {
  id: string;
  title: string;
  body: string;
  severity: AdminNotificationSeverity;
  targetUid: string; // 'ALL' or specific user UID
  actionModule: string;
  createdByUid: string;
  createdByName: string;
  createdAtMs: number;
}

export type GroupVisibility = 'PUBLIC' | 'INVITE';

export interface CommGroup {
  groupId: string;
  name: string;
  description: string;
  visibility: GroupVisibility;
  aiEnabled: boolean;
  createdByUid: string;
  createdByName: string;
  lastMessagePreview: string;
  memberCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CommGroupMember {
  groupId: string;
  uid: string;
  displayName: string;
  role: 'MEMBER' | 'ADMIN';
  joinedAtMs: number;
}

export interface CommGroupMessage {
  id: string;
  groupId: string;
  senderUid: string;
  senderRole: SupportSenderRole;
  senderName: string;
  body: string;
  createdAtMs: number;
}
