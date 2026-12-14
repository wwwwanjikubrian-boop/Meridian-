import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Bell,
  BellRing,
  BookOpen,
  Bot,
  Building2,
  CalendarClock,
  CandlestickChart,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  LayoutGrid,
  Lock,
  LogIn,
  Menu,
  MessageSquare,
  Milestone,
  Network,
  Plus,
  RefreshCw,
  Rocket,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  Unlock,
  Wallet,
  X,
} from 'lucide-react';
import { ModuleId } from './types/trading';
import { useTradingStore } from './store/useTradingStore';
import { useAuth } from './contexts/AuthContext';
import type { RoadmapTabId } from './components/DevelopmentRoadmap';
import type { CommsTabId } from './components/CommunicationsHub';
import { AiHelpWidget } from './components/comm/AiHelpWidget';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ErrorLogModal } from './components/ErrorLogModal';
import {
  CollectedError,
  attemptOneTimeChunkReload,
  captureError,
  getCollectedErrors,
  subscribeCollectedErrors,
} from './utils/errorCollector';
import { formatMoney, getLocalTimeZoneInfo } from './utils/format';
import { useEconomicCalendar } from './hooks/useEconomicCalendar';
import {
  CalendarDisplayTz,
  UnifiedCalendarEvent,
  formatPreciseCountdown,
  formatTimeInTz,
  getTzShort,
} from './utils/economicCalendar';

function lazyWithRetry<T extends React.ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
  moduleName: string
) {
  return lazy(async () => {
    try {
      return await loader();
    } catch (firstErr) {
      await new Promise((r) => window.setTimeout(r, 350));
      try {
        const recovered = await loader();
        captureError({
          error: firstErr,
          source: 'chunk-load',
          severity: 'warning',
          status: 'recovered',
          recoveryAction: `Auto-recovered ${moduleName} module on retry`,
          module: moduleName,
          message: `Transient chunk delay loading ${moduleName}.`,
          skipServerSync: true,
        });
        return recovered;
      } catch (retryErr) {
        const reloaded = attemptOneTimeChunkReload(`Refreshing app to load updated ${moduleName} module.`);
        if (!reloaded) {
          captureError({
            error: retryErr ?? firstErr,
            source: 'chunk-load',
            severity: 'error',
            module: moduleName,
            message: `Failed to load ${moduleName} module chunk.`,
          });
        }
        throw retryErr;
      }
    }
  });
}

const OverviewDashboard = lazyWithRetry(
  () => import('./components/OverviewDashboard').then((m) => ({ default: m.OverviewDashboard })),
  'Command Centre'
);
const OperationsCenter = lazyWithRetry(
  () => import('./components/OperationsCenter').then((m) => ({ default: m.OperationsCenter })),
  'Operations'
);
const AutopilotMachine = lazyWithRetry(
  () => import('./components/AutopilotMachine').then((m) => ({ default: m.AutopilotMachine })),
  '24/7 Autopilot'
);
const FuturesTrading = lazyWithRetry(
  () => import('./components/FuturesTrading').then((m) => ({ default: m.FuturesTrading })),
  'Futures Trading'
);
const SpotTrading = lazyWithRetry(
  () => import('./components/SpotTrading').then((m) => ({ default: m.SpotTrading })),
  'Spot Trading'
);
const MultiMarketHub = lazyWithRetry(
  () => import('./components/MultiMarketHub').then((m) => ({ default: m.MultiMarketHub })),
  'Multi-Market Hub'
);
const P2PTrading = lazyWithRetry(
  () => import('./components/P2PTrading').then((m) => ({ default: m.P2PTrading })),
  'P2P Intelligence'
);
const AIIntelligence = lazyWithRetry(
  () => import('./components/AIIntelligence').then((m) => ({ default: m.AIIntelligence })),
  'AI Intelligence'
);
const EconomicCalendar = lazyWithRetry(
  () => import('./components/EconomicCalendar').then((m) => ({ default: m.EconomicCalendar })),
  'Economic Calendar'
);
const TradingJournal = lazyWithRetry(
  () => import('./components/TradingJournal').then((m) => ({ default: m.TradingJournal })),
  'Journal & Education'
);
const FinanceManager = lazyWithRetry(
  () => import('./components/FinanceManager').then((m) => ({ default: m.FinanceManager })),
  'Finance Manager'
);
const ProSuite = lazyWithRetry(
  () => import('./components/ProSuite').then((m) => ({ default: m.ProSuite })),
  'Pro Tools'
);
const SecurityCentre = lazyWithRetry(
  () => import('./components/SecurityCentre').then((m) => ({ default: m.SecurityCentre })),
  'Security Centre'
);
const ArchitectureBlueprint = lazyWithRetry(
  () => import('./components/ArchitectureBlueprint').then((m) => ({ default: m.ArchitectureBlueprint })),
  'Architecture Blueprint'
);
const DevelopmentRoadmap = lazyWithRetry(
  () => import('./components/DevelopmentRoadmap').then((m) => ({ default: m.DevelopmentRoadmap })),
  'Development Roadmap'
);
const BinanceIntegrationHub = lazyWithRetry(
  () => import('./components/BinanceIntegrationHub').then((m) => ({ default: m.BinanceIntegrationHub })),
  'Binance Monitoring Centre'
);
const PublicLaunchHub = lazyWithRetry(
  () => import('./components/PublicLaunchHub').then((m) => ({ default: m.PublicLaunchHub })),
  'Launch & Admin Console'
);
const AccountAuthModal = lazyWithRetry(
  () => import('./components/AccountAuthModal').then((m) => ({ default: m.AccountAuthModal })),
  'Account Authentication'
);
const QuickTradeModal = lazyWithRetry(
  () => import('./components/QuickTradeModal').then((m) => ({ default: m.QuickTradeModal })),
  'Quick Trade'
);
const CommunicationsHub = lazyWithRetry(
  () => import('./components/CommunicationsHub').then((m) => ({ default: m.CommunicationsHub })),
  'Support & Telegram'
);

interface NavItem {
  id: ModuleId;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
  activeBg: string;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'overview',
    label: 'Command Centre',
    shortLabel: 'Overview',
    icon: <LayoutGrid className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-white/[0.09] text-[#F8FAFC]',
  },
  {
    id: 'binance',
    label: 'Binance Monitor',
    shortLabel: 'Monitor',
    icon: <Activity className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#403310]/85 text-[#FEF3C7]',
  },
  {
    id: 'operations',
    label: 'Operations',
    shortLabel: 'Ops',
    icon: <Layers className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#123B4D]/85 text-[#E0F2FE]',
  },
  {
    id: 'autopilot',
    label: '24/7 Autopilot',
    shortLabel: 'Autopilot',
    icon: <Cpu className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#0C3527]/85 text-[#D1FAE5]',
  },
  {
    id: 'suite',
    label: 'Pro Tools',
    shortLabel: 'Pro Suite',
    icon: <SlidersHorizontal className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#403310]/85 text-[#FEF3C7]',
  },
  {
    id: 'futures',
    label: 'Futures Trading',
    shortLabel: 'Futures',
    icon: <TrendingUp className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#34194D]/75 text-[#F3E8FF]',
  },
  {
    id: 'spot',
    label: 'Spot Trading',
    shortLabel: 'Spot',
    icon: <CandlestickChart className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#162B4D]/80 text-[#DBEAFE]',
  },
  {
    id: 'stocks',
    label: 'Multi-Market',
    shortLabel: 'Markets',
    icon: <Building2 className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#2E1065]/80 text-[#EDE9FE]',
  },
  {
    id: 'p2p',
    label: 'P2P Intelligence',
    shortLabel: 'P2P',
    icon: <ArrowLeftRight className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#143D2B]/85 text-[#D1FAE5]',
  },
  {
    id: 'ai',
    label: 'Intelligence Hub',
    shortLabel: 'Research',
    icon: <Bot className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#123B4D]/85 text-[#E0F2FE]',
  },
  {
    id: 'calendar',
    label: 'Economic Calendar',
    shortLabel: 'Calendar',
    icon: <CalendarClock className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#143D2B]/85 text-[#D1FAE5]',
  },
  {
    id: 'journal',
    label: 'Journal & Learn',
    shortLabel: 'Journal',
    icon: <BookOpen className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#34194D]/75 text-[#F3E8FF]',
  },
  {
    id: 'finance',
    label: 'Portfolio & Finance',
    shortLabel: 'Portfolio',
    icon: <Wallet className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#42260E]/85 text-[#FFEDD5]',
  },
  {
    id: 'security',
    label: 'Security Centre',
    shortLabel: 'Security',
    icon: <ShieldCheck className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#143D2B]/85 text-[#D1FAE5]',
  },
  {
    id: 'comms',
    label: 'Support & Telegram',
    shortLabel: 'Comms',
    icon: <MessageSquare className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#123B4D]/85 text-[#E0F2FE]',
  },
  {
    id: 'architecture',
    label: 'Architecture',
    shortLabel: 'Blueprint',
    icon: <Network className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#123B4D]/85 text-[#E0F2FE]',
  },
  {
    id: 'launch',
    label: 'Launch & Admin',
    shortLabel: 'Launch',
    icon: <Rocket className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#403310]/85 text-[#FEF3C7]',
  },
  {
    id: 'roadmap',
    label: 'Dev Roadmap',
    shortLabel: 'Roadmap',
    icon: <Milestone className="w-4 h-4" strokeWidth={1.8} />,
    activeBg: 'bg-[#143D2B]/85 text-[#D1FAE5]',
  },
];

const BinanceDiamondMark: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
    <path d="M16 3L21.5 8.5L16 14L10.5 8.5L16 3Z" fill="#F0B90B" />
    <path d="M23.5 10.5L29 16L23.5 21.5L18 16L23.5 10.5Z" fill="#F0B90B" />
    <path d="M8.5 10.5L14 16L8.5 21.5L3 16L8.5 10.5Z" fill="#F0B90B" />
    <path d="M16 18L21.5 23.5L16 29L10.5 23.5L16 18Z" fill="#F0B90B" />
    <rect x="13.5" y="13.5" width="5" height="5" transform="rotate(45 16 16)" fill="#F8D12F" />
  </svg>
);

const ModuleLoadingFallback: React.FC<{ label: string }> = ({ label }) => (
  <div className="space-y-4 py-2" aria-busy="true" aria-label={`Loading ${label}`}>
    <div className="h-24 rounded-xl border border-white/[0.07] bg-[#0B0E13]" />
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
      <div className="h-28 rounded-xl border border-white/[0.07] bg-[#0B0E13]" />
      <div className="h-28 rounded-xl border border-white/[0.07] bg-[#0B0E13]" />
      <div className="h-28 rounded-xl border border-white/[0.07] bg-[#0B0E13]" />
    </div>
    <div className="h-72 rounded-xl border border-white/[0.07] bg-[#0B0E13] flex items-center justify-center text-xs font-mono text-[#6E7785]">
      Loading {label}…
    </div>
  </div>
);

const ImminentEventBanner: React.FC<{
  event: UnifiedCalendarEvent;
  displayTz: CalendarDisplayTz;
  onOpenCalendar: () => void;
  onDismiss: (id: string) => void;
}> = React.memo(({ event, displayTz, onOpenCalendar, onDismiss }) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);

  const diffMs = event.timestamp - nowMs;
  const isHigh = event.impact === 'HIGH';
  const timeLabel = formatTimeInTz(event.timestamp, displayTz);
  const tzShort = getTzShort(displayTz);
  const countdown = formatPreciseCountdown(diffMs);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`px-4 sm:px-6 lg:px-8 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs ${
        isHigh
          ? 'border-[#F6465D]/30 bg-[#1A0B0F] text-[#FECDD3]'
          : 'border-[#F0B90B]/30 bg-[#181308] text-[#FEF3C7]'
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
        <BellRing
          className={`w-3.5 h-3.5 shrink-0 ${isHigh ? 'text-[#F6465D]' : 'text-[#F0B90B]'}`}
          strokeWidth={2}
        />
        <span
          className={`px-1.5 py-0.5 rounded-sm font-mono text-[10px] font-semibold tracking-wide uppercase ${
            isHigh
              ? 'bg-[#F6465D]/15 text-[#F6465D] border border-[#F6465D]/30'
              : 'bg-[#F0B90B]/15 text-[#F0B90B] border border-[#F0B90B]/30'
          }`}
        >
          {event.impact} · {event.country}
        </span>
        <span className="font-medium text-[#F8FAFC] truncate max-w-[55vw] sm:max-w-md">
          {event.title}
        </span>
        <span className="font-mono tabular-nums text-[11px] text-[#EAECEF]">
          {timeLabel} {tzShort}
        </span>
        <span
          className={`font-mono tabular-nums text-[11px] font-semibold ${
            isHigh ? 'text-[#F6465D]' : 'text-[#F0B90B]'
          }`}
        >
          ({countdown})
        </span>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={onOpenCalendar}
          className={`font-mono text-[11px] font-medium hover:underline cursor-pointer ${
            isHigh ? 'text-[#FDA4AF]' : 'text-[#FCD34D]'
          }`}
        >
          Open Calendar →
        </button>
        <button
          type="button"
          onClick={() => onDismiss(event.id)}
          aria-label="Dismiss upcoming event alert"
          className="text-[#848E9C] hover:text-[#F8FAFC] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
});
ImminentEventBanner.displayName = 'ImminentEventBanner';

export function App() {
  const store = useTradingStore();
  const auth = useAuth();
  const economicCalendar = useEconomicCalendar(store);
  const [activeModule, setActiveModule] = useState<ModuleId>('overview');
  const [roadmapTab, setRoadmapTab] = useState<RoadmapTabId>('cell');
  const [commsTab, setCommsTab] = useState<CommsTabId>('support');
  const [focusSymbol, setFocusSymbol] = useState<string | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [quickTradeOpen, setQuickTradeOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [operatorPasscode, setOperatorPasscode] = useState('');
  const [showOperatorPasscode, setShowOperatorPasscode] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [confirmLiveSwitch, setConfirmLiveSwitch] = useState(false);
  const [demoOnlyHint, setDemoOnlyHint] = useState(false);
  const [liveRbacHint, setLiveRbacHint] = useState(false);
  const [errorLogOpen, setErrorLogOpen] = useState(false);
  const [collectedErrors, setCollectedErrors] = useState<CollectedError[]>(() => getCollectedErrors());

  const handleGlobalUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockBusy(true);
    setUnlockError(null);
    const res = await store.unlockOperatorSession(operatorPasscode);
    setUnlockBusy(false);
    if (!res.ok) {
      setUnlockError(res.error || 'Invalid operator passcode.');
      return;
    }
    setOperatorPasscode('');
    setShowOperatorPasscode(false);
    setUnlockModalOpen(false);
  };

  useEffect(() => {
    return subscribeCollectedErrors(setCollectedErrors);
  }, []);

  // Automatically hydrate workspace from Cloud Firestore once per signed-in user session
  const cloudHydratedUidRef = useRef<string | null>(null);
  useEffect(() => {
    const uid = auth.user?.uid;
    if (!uid) {
      cloudHydratedUidRef.current = null;
      return;
    }
    if (cloudHydratedUidRef.current === uid) return;
    cloudHydratedUidRef.current = uid;
    let cancelled = false;
    void (async () => {
      const cloud = await auth.loadWorkspaceFromCloud();
      if (cancelled || !cloud) return;
      const backup = cloud.snapshotBackup as Record<string, unknown> | null;
      store.hydrateFromCloudWorkspace({
        trades: cloud.trades,
        journalEntries: cloud.journalEntries,
        favorites: [
          ...cloud.watchlistSymbols,
          ...(Array.isArray(backup?.favorites)
            ? backup.favorites.filter((x): x is string => typeof x === 'string')
            : []),
        ],
        spotAlerts: Array.isArray(backup?.spotAlerts)
          ? (backup.spotAlerts as typeof store.spotAlerts)
          : undefined,
        stockAlerts: Array.isArray(backup?.stockAlerts)
          ? (backup.stockAlerts as typeof store.stockAlerts)
          : undefined,
        trackedSignals: Array.isArray(backup?.trackedSignals)
          ? (backup.trackedSignals as typeof store.trackedSignals)
          : undefined,
        p2pOrders: Array.isArray(backup?.p2pOrders)
          ? (backup.p2pOrders as typeof store.p2pOrders)
          : undefined,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [auth.user?.uid, auth.loadWorkspaceFromCloud, store.hydrateFromCloudWorkspace]);

  // Silently auto-sync new trades, journal entries, and favorites to Cloud Firestore (debounced 20s)
  const autoCloudSyncSigRef = useRef<string>('');
  useEffect(() => {
    const uid = auth.user?.uid;
    if (!uid || cloudHydratedUidRef.current !== uid) return;
    const sig = `${uid}:${store.tradeHistory.length}:${store.tradeHistory[0]?.id ?? ''}:${store.journalEntries.length}:${store.journalEntries[0]?.id ?? ''}:${store.favorites.join(',')}`;
    if (sig === autoCloudSyncSigRef.current) return;
    const timer = window.setTimeout(() => {
      autoCloudSyncSigRef.current = sig;
      const watchlistSymbols = store.favorites.slice(0, 60).map((sym) => ({
        symbol: sym,
        market: sym.endsWith('USDT')
          ? ('CRYPTO' as const)
          : sym.includes('.NR')
            ? ('NSE' as const)
            : ('US_STOCK' as const),
      }));
      void auth.syncWorkspaceToCloud({
        trades: store.tradeHistory.slice(0, 120),
        journalEntries: store.journalEntries.slice(0, 120),
        watchlistSymbols,
        silent: true,
      });
    }, 20_000);
    return () => window.clearTimeout(timer);
  }, [auth.user?.uid, auth.syncWorkspaceToCloud, store.tradeHistory, store.journalEntries, store.favorites]);

  const navigateTo = (mod: ModuleId, symbol?: string) => {
    setFocusSymbol(symbol);
    setActiveModule(mod === 'terminal' ? 'overview' : mod);
    setMobileMenuOpen(false);
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === activeModule) ?? NAV_ITEMS[0];
  const { metrics, displayCurrency, hideBalances, toasts, dismissToast } = store;
  const openP2pCount = store.p2pOrders.filter(
    (o) => o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_RELEASE' || o.status === 'DISPUTED'
  ).length;
  const fatalErrorCount = collectedErrors.filter((e) => e.severity === 'error' && e.status === 'open').length;
  const openWarningCount = collectedErrors.filter((e) => e.severity === 'warning' && e.status === 'open').length;
  const commsBadgeCount = auth.unreadNotificationsCount + (auth.isAdmin ? auth.escalatedSupportCount : 0);

  return (
    <div className="min-h-screen bg-[#06070A] text-[#EAECEF] flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[244px] lg:fixed lg:inset-y-0 border-r border-white/[0.07] bg-[#080A0F]">
        {/* Brand lockup — single clean element */}
        <button
          type="button"
          onClick={() => navigateTo('overview')}
          className="h-15 px-5 flex items-center gap-2.5 border-b border-white/[0.07] text-left cursor-pointer shrink-0"
        >
          <BinanceDiamondMark className="w-6 h-6 shrink-0" />
          <span className="font-display text-[15px] font-bold tracking-tight text-[#F8FAFC] whitespace-nowrap">
            Trading Ultimate Pro
          </span>
        </button>

        {/* Module Navigation */}
        <nav aria-label="Primary navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const active = activeModule === item.id;
            const badgeText =
              item.id === 'operations'
                ? '3L'
                : item.id === 'suite'
                  ? '6'
                  : item.id === 'binance'
                    ? 'P2'
                    : item.id === 'stocks'
                      ? 'P4'
                    : item.id === 'architecture'
                      ? '5T'
                      : item.id === 'launch'
                        ? 'P6'
                        : item.id === 'roadmap'
                          ? '6P'
                      : item.id === 'futures' && store.futuresPositions.length > 0
                    ? String(store.futuresPositions.length)
                    : item.id === 'p2p'
                      ? openP2pCount > 0
                        ? String(openP2pCount)
                        : 'P3'
                      : item.id === 'ai'
                        ? 'P5'
                        : item.id === 'calendar' && economicCalendar.followedUpcomingCount > 0
                          ? String(economicCalendar.followedUpcomingCount)
                          : item.id === 'journal' && store.journalEntries.length > 0
                            ? String(store.journalEntries.length)
                            : item.id === 'comms' && commsBadgeCount > 0
                              ? String(commsBadgeCount)
                              : undefined;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active ? item.activeBg : 'text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.04]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                {badgeText && (
                  <span className="text-[11px] font-mono tabular-nums text-[#848E9C]">
                    {badgeText}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Equity Summary */}
        <div className="p-4 border-t border-white/[0.07] space-y-1.5 font-mono tabular-nums">
          <div className="font-sans text-[11px] text-[#6E7785]">Total Account Equity</div>
          <div className="text-sm font-semibold text-[#F8FAFC]">
            {formatMoney(metrics.totalEquity, displayCurrency, { hide: hideBalances })}
          </div>
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-sans text-[#848E9C]">24h Net PnL</span>
            <span className={metrics.netPnlToday >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
              {formatMoney(metrics.netPnlToday, displayCurrency, { signed: true, hide: hideBalances, compact: true })}
            </span>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[82vw] bg-[#080A0F] border-r border-white/[0.08] flex flex-col h-full z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-white/[0.07]">
              <div className="flex items-center gap-2">
                <BinanceDiamondMark className="w-5 h-5" />
                <span className="font-display text-sm font-bold text-[#F8FAFC] whitespace-nowrap">
                  Trading Ultimate Pro
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const active = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                      active ? item.activeBg : 'text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.04]'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-white/[0.07]">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setAuthModalOpen(true);
                }}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-white/[0.09] bg-[#0B0E13] text-xs font-medium text-[#EAECEF] cursor-pointer"
              >
                <span className="truncate">
                  {auth.user ? auth.profile?.displayName || auth.user.email : 'Sign In / Register'}
                </span>
                <span className="font-mono text-[10px] uppercase text-[#0ECB81] shrink-0">
                  {auth.user ? auth.profile?.role ?? 'trader' : 'Google'}
                </span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-[244px] min-w-0 flex flex-col">
        {/* Clean Single-Row Top Bar */}
        <header className="sticky top-0 z-30 h-15 px-3 sm:px-6 lg:px-8 border-b border-white/[0.07] bg-[#06070A]/90 backdrop-blur-md flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 -ml-1.5 text-[#848E9C] hover:text-[#EAECEF] shrink-0 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <button
                type="button"
                onClick={() => navigateTo('overview')}
                className="hidden sm:inline text-[#848E9C] hover:text-[#EAECEF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Trade Ecosystem
              </button>
              <span className="hidden sm:inline text-[#4B5563]" aria-hidden="true">/</span>
              <span className="font-medium text-[#F8FAFC] truncate">
                <span className="sm:hidden">{currentNav.shortLabel}</span>
                <span className="hidden sm:inline">{currentNav.label}</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Global DEMO / LIVE Trading Mode Switcher */}
            <div
              role="group"
              aria-label="Trading mode"
              className="inline-flex items-center rounded-lg border border-white/[0.09] bg-[#0B0E13] p-0.5 text-[11px] font-mono"
            >
              <button
                type="button"
                onClick={() => {
                  setConfirmLiveSwitch(false);
                  if (store.tradingMode !== 'DEMO') store.setTradingMode('DEMO');
                }}
                className={`px-2 sm:px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                  store.binanceEnv !== 'mainnet' || store.tradingMode === 'DEMO'
                    ? 'bg-white/[0.12] text-[#F0B90B] font-semibold'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                DEMO
              </button>
              {confirmLiveSwitch && store.tradingMode === 'DEMO' && store.binanceEnv === 'mainnet' ? (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmLiveSwitch(false);
                    store.setTradingMode('LIVE');
                  }}
                  className="px-2 sm:px-2.5 py-1 rounded-md bg-[#0ECB81] text-[#06070A] font-semibold cursor-pointer whitespace-nowrap"
                >
                  Confirm LIVE
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (store.binanceEnv !== 'mainnet') {
                      if (store.tradingMode !== 'DEMO') store.setTradingMode('DEMO');
                      setDemoOnlyHint(true);
                      window.setTimeout(() => setDemoOnlyHint(false), 4000);
                      return;
                    }
                    if (store.tradingMode === 'LIVE') return;
                    if (auth.user && auth.permissions && !auth.permissions.canSwitchLiveMode) {
                      setLiveRbacHint(true);
                      window.setTimeout(() => setLiveRbacHint(false), 4500);
                      return;
                    }
                    setConfirmLiveSwitch(true);
                    window.setTimeout(() => setConfirmLiveSwitch(false), 3500);
                  }}
                  title={
                    store.binanceEnv !== 'mainnet'
                      ? 'Live real-money trading is coming soon — streaming live on Binance Demo'
                      : 'Switch to live trading mode'
                  }
                  className={`px-2 sm:px-2.5 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                    store.binanceEnv !== 'mainnet'
                      ? 'text-[#6E7785] hover:text-[#9DA7B5]'
                      : store.tradingMode === 'LIVE'
                        ? 'bg-[#0ECB81]/20 text-[#0ECB81] font-semibold'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  LIVE
                  {store.binanceEnv !== 'mainnet' && (
                    <span className="hidden sm:inline ml-1 text-[9px] text-[#6E7785]">SOON</span>
                  )}
                </button>
              )}
            </div>

            {/* Active Execution Mode Badge (AUTO | APPROVED | MANUAL) */}
            <button
              type="button"
              onClick={() => navigateTo('autopilot')}
              title="Only Execution uses Auto / Approved / Manual options. All scanning, Binance syncing, and TP/SL tracking run automatically."
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                store.executionMode === 'AUTO'
                  ? 'border-[#0ECB81]/35 bg-[#071B14] text-[#6EE7B7] hover:bg-[#0B281E]'
                  : store.executionMode === 'APPROVED'
                    ? 'border-[#38BDF8]/40 bg-[#081A24] text-[#BAE6FD] hover:bg-[#0D2736]'
                    : 'border-[#F0B90B]/35 bg-[#191407] text-[#FDE68A] hover:bg-[#241C0A]'
              }`}
            >
              <span>EXEC: {store.executionMode}</span>
              {store.pendingApprovalsCount > 0 && (
                <span className="px-1 py-0.2 rounded-sm bg-[#38BDF8]/25 text-[#E0F2FE] text-[10px] tabular-nums">
                  {store.pendingApprovalsCount}
                </span>
              )}
            </button>

            {/* Global Binance Operator Unlock / Synced Button */}
            <button
              type="button"
              onClick={() => {
                setUnlockError(null);
                setUnlockModalOpen(true);
              }}
              title={
                store.isOperatorUnlocked
                  ? 'Binance account synced automatically every 2s — click to sync or lock session'
                  : 'Unlock your Binance account session (strictly in memory) to read real balances, positions, TP/SL orders & execute trades'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                store.isOperatorUnlocked
                  ? 'border-[#0ECB81]/40 bg-[#071D15] text-[#6EE7B7] hover:bg-[#0B2A1F]'
                  : 'border-[#F0B90B]/45 bg-[#1B1506] text-[#FDE68A] hover:bg-[#261E09]'
              }`}
            >
              {store.isOperatorUnlocked ? (
                <>
                  <Unlock className="w-3.5 h-3.5 text-[#0ECB81]" strokeWidth={2} />
                  <span className="hidden sm:inline">Binance Synced</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5 text-[#F0B90B]" strokeWidth={2} />
                  <span className="hidden sm:inline">Unlock Binance</span>
                </>
              )}
            </button>

            {/* Unread Notifications / Escalated Support Quick Trigger */}
            {commsBadgeCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setCommsTab(auth.unreadNotificationsCount > 0 ? 'notifications' : 'support');
                  navigateTo('comms');
                }}
                title={`${auth.unreadNotificationsCount} unread notification(s)${
                  auth.isAdmin && auth.escalatedSupportCount > 0
                    ? ` · ${auth.escalatedSupportCount} escalated support ticket(s)`
                    : ''
                }`}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[#F0B90B]/40 bg-[#181308] text-[#FCD34D] hover:bg-[#261E09] text-[11px] font-mono font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" strokeWidth={2} />
                <span className="tabular-nums">{commsBadgeCount}</span>
              </button>
            )}

            {/* Compact Account / Sign-In Trigger */}
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg border border-white/[0.09] bg-[#0B0E13] hover:bg-white/[0.06] text-xs text-[#EAECEF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title={auth.user ? 'Manage account, profile & permissions' : 'Sign in or register with Google'}
            >
              {auth.user ? (
                <>
                  {auth.profile?.photoUrl && auth.profile.photoUrl.startsWith('https://') ? (
                    <img
                      src={auth.profile.photoUrl}
                      alt={auth.profile.displayName}
                      referrerPolicy="no-referrer"
                      className="w-5 h-5 rounded-sm object-cover shrink-0"
                    />
                  ) : (
                    <span className="w-5 h-5 rounded-sm bg-[#0ECB81]/15 border border-[#0ECB81]/40 text-[#0ECB81] font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
                      {(auth.profile?.displayName || auth.user.email || 'TR').slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <span className="hidden md:inline max-w-[100px] truncate text-[12px] font-medium">
                    {auth.profile?.displayName || 'Account'}
                  </span>
                  <span className="hidden sm:inline px-1 py-0.5 rounded-sm bg-white/[0.06] font-mono text-[9px] uppercase text-[#A78BFA]">
                    {auth.profile?.role ?? 'trader'}
                  </span>
                </>
              ) : (
                <>
                  <LogIn className="w-3.5 h-3.5 text-[#0ECB81]" strokeWidth={2} />
                  <span className="hidden sm:inline text-[12px] font-medium">Sign In</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setQuickTradeOpen(true)}
              className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-4 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
              <span className="sm:hidden">Trade</span>
              <span className="hidden sm:inline">New Trade</span>
            </button>
          </div>
        </header>

        {auth.launchConfig.maintenanceMode && (
          <div className="px-4 sm:px-6 lg:px-8 py-2 border-b border-[#F6465D]/35 bg-[#1A0B0F] flex flex-wrap items-center justify-between gap-2 text-xs text-[#FECDD3]">
            <span>
              <strong className="text-[#F6465D]">MAINTENANCE NOTICE</strong> · Workspace maintenance window is active.
              {auth.isAdmin ? ' Admin controls remain accessible.' : ' Some operations may be temporarily limited.'}
            </span>
            {auth.isAdmin && (
              <button
                type="button"
                onClick={() => navigateTo('launch')}
                className="font-mono text-[11px] text-[#FDA4AF] hover:underline cursor-pointer"
              >
                Manage in Launch Console →
              </button>
            )}
          </div>
        )}

        {auth.launchConfig.announcementBanner.trim().length > 0 && (
          <div className="px-4 sm:px-6 lg:px-8 py-2 border-b border-[#F0B90B]/30 bg-[#181308] flex flex-wrap items-center justify-between gap-2 text-xs text-[#FEF3C7]">
            <span>
              <strong className="text-[#F0B90B]">ANNOUNCEMENT</strong> · {auth.launchConfig.announcementBanner}
            </span>
          </div>
        )}

        {auth.user && auth.isNewRegistration && (
          <div className="px-4 sm:px-6 lg:px-8 py-2 border-b border-[#0ECB81]/30 bg-[#0A1D15] flex flex-wrap items-center justify-between gap-2 text-xs text-[#D1FAE5]">
            <span>
              <strong className="text-[#0ECB81]">Account created</strong> · Finish your trader registration (display currency, E.A.T timezone & optional private M-Pesa alias).
            </span>
            <div className="flex items-center gap-3 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="text-[#0ECB81] font-semibold hover:underline cursor-pointer"
              >
                Complete Profile →
              </button>
              <button
                type="button"
                onClick={auth.dismissOnboarding}
                className="text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
              >
                Later
              </button>
            </div>
          </div>
        )}

        {liveRbacHint && (
          <div className="px-4 sm:px-6 lg:px-8 py-2 border-b border-[#A78BFA]/35 bg-[#150F21] flex flex-wrap items-center justify-between gap-2 text-xs text-[#E9D5FF]">
            <span>
              <strong className="text-[#A78BFA]">RBAC RESTRICTION</strong> · Your current role ({auth.profile?.role?.toUpperCase()}) does not have live mainnet switching enabled.
            </span>
            <div className="flex items-center gap-3 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setLiveRbacHint(false);
                  setRoadmapTab('permissions');
                  navigateTo('roadmap');
                }}
                className="text-[#C4B5FD] hover:underline cursor-pointer"
              >
                View Permissions →
              </button>
              <button
                type="button"
                onClick={() => setLiveRbacHint(false)}
                className="text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {demoOnlyHint && store.binanceEnv !== 'mainnet' && (
          <div className="px-4 sm:px-6 lg:px-8 py-2 border-b border-[#38BDF8]/30 bg-[#38BDF8]/[0.07] flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#BAE6FD]">
            <span>
              <strong className="text-[#38BDF8]">LIVE IN DEMO</strong> · Real-money Live trading is coming soon. All markets, charts, and orders are active on Binance {store.binanceEnv === 'demo' ? 'Demo' : 'Testnet'} with sub-second data updates.
            </span>
            <button
              type="button"
              onClick={() => setDemoOnlyHint(false)}
              className="text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Subtle hairline bar only when real Mainnet LIVE trading mode is armed */}
        {store.tradingMode === 'LIVE' && store.binanceEnv === 'mainnet' && (
          <div className="px-4 sm:px-6 lg:px-8 py-2 border-b border-[#0ECB81]/30 bg-[#0ECB81]/[0.07] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono text-[#D1FAE5]">
              <strong className="text-[#0ECB81]">LIVE TRADING ARMED</strong> · Binance{' '}
              {store.binanceEnv.toUpperCase()} · Real automated execution runs through Operations Level 3 risk gates.
            </span>
            <div className="flex items-center gap-3 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => navigateTo('operations')}
                className="text-[#0ECB81] hover:underline cursor-pointer"
              >
                Open Level 3 →
              </button>
              <button
                type="button"
                onClick={() => store.setTradingMode('DEMO')}
                className="text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
              >
                Switch to Demo
              </button>
            </div>
          </div>
        )}

        {/* Compact persistent Financial Management summary line when inside dedicated sub-modules */}
        {activeModule !== 'overview' && (
          <div className="px-4 sm:px-6 lg:px-8 py-2.5 border-b border-white/[0.06] bg-[#0B0E13]/80 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono tabular-nums">
            <span className={store.binanceEnv === 'mainnet' ? 'text-[#0ECB81] font-semibold' : 'text-[#38BDF8] font-semibold'}>
              {store.binanceEnv === 'mainnet' ? 'LIVE' : store.binanceEnv.toUpperCase()}
              {store.isAccountSyncedToBinance ? ' · Synced' : ''}
            </span>
            <span className="text-[#374151]" aria-hidden="true">·</span>
            <span className="text-[#848E9C]">
              Balance{' '}
              <span className="text-[#F8FAFC] font-medium">
                {formatMoney(metrics.totalEquity, displayCurrency, { hide: hideBalances })}
              </span>
            </span>
            <span className="text-[#374151]" aria-hidden="true">·</span>
            <span className="text-[#848E9C]">
              Trades Today <span className="text-[#EAECEF] font-medium">{metrics.totalTradesToday}</span>
            </span>
            <span className="text-[#374151]" aria-hidden="true">·</span>
            <span className="text-[#848E9C]">
              Realized{' '}
              <span className={metrics.realizedPnlToday >= 0 ? 'text-[#0ECB81] font-medium' : 'text-[#F6465D] font-medium'}>
                {formatMoney(metrics.realizedPnlToday, displayCurrency, { signed: true, hide: hideBalances })}
              </span>
            </span>
            <span className="text-[#374151]" aria-hidden="true">·</span>
            <span className="text-[#848E9C]">
              Unrealized{' '}
              <span className={metrics.unrealizedPnl >= 0 ? 'text-[#0ECB81] font-medium' : 'text-[#F6465D] font-medium'}>
                {formatMoney(metrics.unrealizedPnl, displayCurrency, { signed: true, hide: hideBalances })}
              </span>
            </span>
            <span className="text-[#374151]" aria-hidden="true">·</span>
            <span className="text-[#848E9C]">
              W/L{' '}
              <span className="text-[#0ECB81] font-medium">{metrics.winsToday}W</span>
              {' / '}
              <span className="text-[#F6465D] font-medium">{metrics.lossesToday}L</span>
              {' '}({metrics.winRate.toFixed(0)}%)
            </span>
          </div>
        )}

        {/* Imminent Major Economic Event Countdown Strip (isolated 1s clock) */}
        {economicCalendar.imminentEvent && (
          <ImminentEventBanner
            event={economicCalendar.imminentEvent}
            displayTz={economicCalendar.settings.displayTz}
            onOpenCalendar={() => navigateTo('calendar')}
            onDismiss={economicCalendar.dismissImminentBanner}
          />
        )}

        {/* Active Module Viewport — Isolated by ErrorBoundary + Lazy Code-Splitting */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <ErrorBoundary
            scope="module"
            moduleName={currentNav.label}
            resetKey={`${activeModule}:${focusSymbol ?? ''}`}
            onReturnHome={() => navigateTo('overview')}
            onOpenErrorLog={() => setErrorLogOpen(true)}
            onResetStorage={store.resetDemoAccount}
          >
            <Suspense fallback={<ModuleLoadingFallback label={currentNav.label} />}>
              {(activeModule === 'overview' || activeModule === 'terminal') && (
                <OverviewDashboard
                  store={store}
                  initialSymbol={focusSymbol}
                  onNavigate={(m, sym) => navigateTo(m, sym)}
                />
              )}
              {activeModule === 'operations' && (
                <OperationsCenter store={store} onJumpToModule={(m, sym) => navigateTo(m, sym)} />
              )}
              {activeModule === 'autopilot' && (
                <AutopilotMachine store={store} onJumpToModule={(m, sym) => navigateTo(m, sym)} />
              )}
              {activeModule === 'suite' && (
                <ProSuite
                  store={store}
                  calendar={economicCalendar}
                  onJumpToModule={(m, sym) => navigateTo(m, sym)}
                />
              )}
              {activeModule === 'futures' && (
                <FuturesTrading key={focusSymbol || 'futures'} store={store} initialSymbol={focusSymbol} />
              )}
              {activeModule === 'spot' && (
                <SpotTrading key={focusSymbol || 'spot'} store={store} initialSymbol={focusSymbol} />
              )}
              {activeModule === 'stocks' && (
                <MultiMarketHub
                  key={focusSymbol || 'stocks'}
                  store={store}
                  calendar={economicCalendar}
                  initialSymbol={focusSymbol}
                  onJumpToModule={(m, sym) => navigateTo(m, sym)}
                />
              )}
              {activeModule === 'p2p' && <P2PTrading store={store} />}
              {activeModule === 'ai' && (
                <AIIntelligence
                  store={store}
                  initialSymbol={focusSymbol}
                  onJumpToModule={(m, sym) => navigateTo(m, sym)}
                />
              )}
              {activeModule === 'calendar' && (
                <EconomicCalendar
                  store={store}
                  calendar={economicCalendar}
                  onJumpToModule={(m, sym) => navigateTo(m, sym)}
                />
              )}
              {activeModule === 'journal' && (
                <TradingJournal
                  store={store}
                  onJumpToModule={(m, sym) => navigateTo(m, sym)}
                />
              )}
              {activeModule === 'finance' && (
                <FinanceManager store={store} onJumpToModule={(m, sym) => navigateTo(m, sym)} />
              )}
              {activeModule === 'security' && (
                <SecurityCentre
                  store={store}
                  onJumpToModule={(m) => navigateTo(m)}
                  onOpenErrorLog={() => setErrorLogOpen(true)}
                />
              )}
              {activeModule === 'architecture' && (
                <ArchitectureBlueprint store={store} onJumpToModule={(m) => navigateTo(m)} />
              )}
              {activeModule === 'roadmap' && (
                <DevelopmentRoadmap
                  store={store}
                  initialTab={roadmapTab}
                  onJumpToModule={(m, sym) => navigateTo(m, sym)}
                  onOpenAuthModal={() => setAuthModalOpen(true)}
                />
              )}
              {activeModule === 'binance' && (
                <BinanceIntegrationHub
                  store={store}
                  initialSymbol={focusSymbol}
                  onJumpToModule={(m, sym) => navigateTo(m, sym)}
                />
              )}
              {activeModule === 'launch' && (
                <PublicLaunchHub
                  store={store}
                  onJumpToModule={(m, sym) => navigateTo(m, sym)}
                />
              )}
              {activeModule === 'comms' && (
                <CommunicationsHub
                  store={store}
                  initialTab={commsTab}
                  onJumpToModule={(m, sym) => navigateTo(m, sym)}
                  onOpenAuthModal={() => setAuthModalOpen(true)}
                  onOpenUnlockModal={() => {
                    setUnlockError(null);
                    setUnlockModalOpen(true);
                  }}
                />
              )}
            </Suspense>
          </ErrorBoundary>
        </main>

        {/* Quiet Footer with discreet Error Log inspector link */}
        <footer className="px-4 sm:px-6 lg:px-8 py-4 border-t border-white/[0.06] text-xs text-[#6E7785] flex flex-wrap items-center justify-between gap-2">
          <span>
            Trading Ultimate Pro ·{' '}
            {store.binanceFeedStatus === 'live'
              ? `Binance ${store.binanceEnv.toUpperCase()} live market stream`
              : 'Binance ecosystem workspace'}{' '}
            · Local time ({getLocalTimeZoneInfo().shortName}, {getLocalTimeZoneInfo().offsetLabel})
          </span>
          <div className="flex items-center gap-3">
            <span>
              {store.isAccountSyncedToBinance ? 'Live Binance wallet synced' : 'Local time active'}
            </span>
            <span className="text-white/15" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setErrorLogOpen(true)}
              className={`font-mono tabular-nums transition-colors cursor-pointer ${
                fatalErrorCount > 0
                  ? 'text-[#F6465D] hover:text-[#FF7A8C]'
                  : openWarningCount > 0
                    ? 'text-[#F0B90B] hover:text-[#FCD34D]'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              {fatalErrorCount > 0
                ? `Error log (${fatalErrorCount})`
                : openWarningCount > 0
                  ? `Error log (${openWarningCount} warn)`
                  : collectedErrors.length > 0
                    ? `Error log (${collectedErrors.length} resolved)`
                    : 'Error log'}
            </button>
          </div>
        </footer>
      </div>

      {/* Quick Trade Modal — isolated so modal failures never crash main view */}
      {quickTradeOpen && (
        <ErrorBoundary scope="inline" moduleName="Quick Trade Modal" onReturnHome={() => setQuickTradeOpen(false)}>
          <Suspense fallback={null}>
            <QuickTradeModal store={store} onClose={() => setQuickTradeOpen(false)} />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Firebase Account & Registration Modal */}
      {authModalOpen && (
        <ErrorBoundary scope="inline" moduleName="Account Authentication" onReturnHome={() => setAuthModalOpen(false)}>
          <Suspense fallback={null}>
            <AccountAuthModal
              currentCurrency={store.displayCurrency}
              onApplyCurrency={store.setDisplayCurrency}
              onClose={() => setAuthModalOpen(false)}
              onOpenHub={(tab) => {
                setRoadmapTab(tab);
                navigateTo('roadmap');
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Collected Error & Recovery Inspector */}
      {errorLogOpen && (
        <ErrorLogModal
          errors={collectedErrors}
          onClose={() => setErrorLogOpen(false)}
          onResetDemoAccount={store.resetDemoAccount}
        />
      )}

      {unlockModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-white/[0.12] bg-[#0B0E13] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.07] bg-[#080A0F]">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#F0B90B]" />
                <h3 className="font-display text-sm font-semibold text-[#F8FAFC]">
                  {store.isOperatorUnlocked ? 'Binance Live Sync Active' : 'Unlock Binance Account Session'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setUnlockModalOpen(false)}
                aria-label="Close Binance session dialog"
                className="p-1 text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {store.isOperatorUnlocked ? (
              <div className="p-5 space-y-4 text-xs">
                <div className="rounded-lg border border-[#0ECB81]/30 bg-[#071A13] p-3.5 space-y-1.5">
                  <div className="font-mono text-[11px] font-semibold text-[#6EE7B7]">
                    CONNECTED · BINANCE {store.binanceEnv.toUpperCase()}
                  </div>
                  <p className="text-[#CBD5E1] leading-relaxed">
                    Reading real Spot balances, Futures positions, TP/SL conditional orders, and fills automatically every 2 seconds. Zero fake local balances or simulated trades are used.
                  </p>
                  <div className="pt-1 flex flex-wrap items-center gap-3 font-mono tabular-nums text-[11px] text-[#94A3B8]">
                    <span>Free USDT: <strong className="text-[#F8FAFC]">${store.cashUsdt.toFixed(2)}</strong></span>
                    <span>Futures: <strong className="text-[#F8FAFC]">{store.futuresPositions.length}</strong></span>
                    <span>Open Orders: <strong className="text-[#F8FAFC]">{store.openBinanceOrders.length}</strong></span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-[#848E9C]">
                    Execution Control Mode (Only execution has options)
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['AUTO', 'APPROVED', 'MANUAL'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => void store.setExecutionMode(m)}
                        className={`py-2 rounded-lg border text-[11px] font-mono font-semibold cursor-pointer transition-colors ${
                          store.executionMode === m
                            ? m === 'AUTO'
                              ? 'border-[#0ECB81]/60 bg-[#0ECB81]/15 text-[#6EE7B7]'
                              : m === 'APPROVED'
                                ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#BAE6FD]'
                                : 'border-[#F0B90B]/60 bg-[#F0B90B]/15 text-[#FDE68A]'
                            : 'border-white/[0.09] bg-[#080A0F] text-[#848E9C] hover:text-[#EAECEF]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.07]">
                  <button
                    type="button"
                    onClick={() => {
                      void store.syncBinanceAccount(false, true);
                      void store.refreshExecutionMeta();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.12] bg-[#080A0F] hover:bg-white/[0.06] text-xs font-medium text-[#EAECEF] cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[#38BDF8]" />
                    Sync Now
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void store.lockOperatorSession();
                      setUnlockModalOpen(false);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/12 hover:bg-[#F6465D]/20 text-xs font-semibold text-[#FDA4AF] cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    Lock Session
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleGlobalUnlockSubmit(e)} className="p-5 space-y-4 text-xs">
                <p className="text-[#CBD5E1] leading-relaxed">
                  Enter your server operator passcode to automatically sync your real <strong className="text-[#F8FAFC]">Binance {store.binanceEnv.toUpperCase()}</strong> balances, open positions, TP/SL brackets, and trade fills across the entire platform. Fake local execution is disabled.
                </p>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-mono uppercase tracking-wider text-[#848E9C]">
                    {store.operatorAuthMode === 'unclaimed' ? 'Create Operator Passcode (min 4)' : 'Operator Passcode'}
                  </label>
                  <div className="relative">
                    <input
                      type={showOperatorPasscode ? 'text' : 'password'}
                      value={operatorPasscode}
                      onChange={(e) => {
                        setOperatorPasscode(e.target.value);
                        if (unlockError) setUnlockError(null);
                      }}
                      autoFocus
                      autoComplete="off"
                      placeholder="Enter server operator passcode…"
                      className="w-full rounded-lg border border-white/[0.14] bg-[#06070A] pl-3 pr-9 py-2.5 text-xs text-[#F8FAFC] placeholder-[#6E7785] focus:border-[#F0B90B] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowOperatorPasscode((v) => !v)}
                      aria-label={showOperatorPasscode ? 'Hide passcode' : 'Show passcode'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6E7785] hover:text-[#CBD5E1] cursor-pointer"
                    >
                      {showOperatorPasscode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  {unlockError && (
                    <div className="text-[11px] font-mono text-[#F6465D]">{unlockError}</div>
                  )}
                </div>
                <p className="text-[10.5px] text-[#848E9C]">
                  Session stays protected in memory + HttpOnly server cookie across reloads (never written to localStorage). We never collect your Binance password or M-Pesa PIN.
                </p>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setUnlockModalOpen(false)}
                    className="px-3 py-2 rounded-lg border border-white/[0.1] text-[#94A3B8] hover:text-[#EAECEF] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={unlockBusy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] disabled:opacity-60 text-[#06070A] font-semibold cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    {unlockBusy ? 'Unlocking…' : store.operatorAuthMode === 'unclaimed' ? 'Set & Unlock' : 'Unlock & Sync'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Toast Notifications & Global Economic Calendar Alerts */}
      {(toasts.length > 0 || economicCalendar.activePopups.length > 0) && (
        <div
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 w-84 max-w-[calc(100vw-2.5rem)]"
        >
          {economicCalendar.activePopups.map((popup) => {
            const isHigh = popup.impact === 'HIGH';
            return (
              <div
                key={popup.id}
                className={`rounded-xl border px-4 py-3 shadow-2xl flex items-start justify-between gap-3 ${
                  isHigh
                    ? 'border-[#F6465D]/45 bg-[#160B0F]'
                    : 'border-[#F0B90B]/40 bg-[#15120A]'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <BellRing
                      className={`w-3.5 h-3.5 shrink-0 ${isHigh ? 'text-[#F6465D]' : 'text-[#F0B90B]'}`}
                      strokeWidth={2}
                    />
                    <span
                      className={`text-[10px] font-mono font-semibold uppercase tracking-wide ${
                        isHigh ? 'text-[#F6465D]' : 'text-[#F0B90B]'
                      }`}
                    >
                      {popup.isTest ? 'Test Alert · ' : ''}Macro Event Alert
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-[#F8FAFC] leading-snug">
                    {popup.title}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#CBD5E1]">
                    {popup.message}
                  </div>
                  {popup.affectedAssets.length > 0 && (
                    <div className="text-[10px] font-mono text-[#848E9C] truncate">
                      Watch: {popup.affectedAssets.slice(0, 4).join(', ')}
                    </div>
                  )}
                  <div className="pt-1 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        economicCalendar.dismissPopup(popup.id);
                        navigateTo('calendar');
                      }}
                      className="text-[11px] font-mono font-medium text-[#0ECB81] hover:underline cursor-pointer"
                    >
                      Open Calendar →
                    </button>
                    {popup.jumpModule && popup.jumpModule !== 'calendar' && (
                      <button
                        type="button"
                        onClick={() => {
                          economicCalendar.dismissPopup(popup.id);
                          navigateTo(popup.jumpModule, popup.jumpSymbol);
                        }}
                        className="text-[11px] font-mono text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
                      >
                        {popup.jumpSymbol ? `Chart ${popup.jumpSymbol}` : 'Trade'}
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => economicCalendar.dismissPopup(popup.id)}
                  aria-label="Dismiss calendar alert"
                  className="text-[#6E7785] hover:text-[#EAECEF] cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="rounded-xl border border-white/[0.12] bg-[#0F131B] px-4 py-3 shadow-2xl flex items-start justify-between gap-3"
            >
              <div className="min-w-0">
                <div
                  className={`text-xs font-semibold ${
                    toast.tone === 'success'
                      ? 'text-[#0ECB81]'
                      : toast.tone === 'error'
                        ? 'text-[#F6465D]'
                        : 'text-[#F0B90B]'
                  }`}
                >
                  {toast.title}
                </div>
                {toast.description && (
                  <div className="text-[11px] text-[#9DA7B5] mt-0.5">{toast.description}</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="text-[#6E7785] hover:text-[#EAECEF] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Persistent Floating AI-Only Help Assistant */}
      <AiHelpWidget
        activeModule={activeModule}
        tradingMode={store.tradingMode}
        binanceEnv={store.binanceEnv}
      />
    </div>
  );
}

export default App;
