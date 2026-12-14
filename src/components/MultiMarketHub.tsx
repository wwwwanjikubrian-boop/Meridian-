import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  Globe2,
  Landmark,
  Layers,
  Link2,
  Lock,
  PauseCircle,
  PieChart as PieChartIcon,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  TrendingUp,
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
import {
  BrokerConnectionItem,
  BrokersStatusResponse,
  LiveEquitiesQuotesResponse,
  binanceApi,
} from '../services/binanceClient';
import { EconomicCalendarController } from '../hooks/useEconomicCalendar';
import { TradingStore } from '../store/useTradingStore';
import { DisplayCurrency, ModuleId } from '../types/trading';
import { KES_PER_USDT, formatMoney, formatPct, formatPrice } from '../utils/format';
import { equityFxToUsd, formatEquityPrice, isNseAsset } from '../utils/equityFundamentals';
import { StockTrading } from './StockTrading';
import { EconomicCalendar } from './EconomicCalendar';

export type MultiMarketTab = 'overview' | 'us_stocks' | 'etfs' | 'nse' | 'brokers' | 'calendar';

const BINANCE_EQUITY_ROUTE_LABEL = 'Binance Stock Trading (bStocks)';
const LEGACY_ROUTING_STORAGE_KEY = 'tup_phase4_broker_routing_v1';

function formatEatClock(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Nairobi',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(11, 16);
  }
}

function getStockChangePct(s: { price: number; open24h: number }): number {
  return s.open24h > 0 ? ((s.price - s.open24h) / s.open24h) * 100 : 0;
}

interface MultiMarketHubProps {
  store: TradingStore;
  calendar: EconomicCalendarController;
  initialSymbol?: string;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

export const MultiMarketHub: React.FC<MultiMarketHubProps> = ({
  store,
  calendar,
  initialSymbol,
  onJumpToModule,
}) => {
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Determine smart initial tab if jumped to with a specific ticker symbol
  const [activeTab, setActiveTab] = useState<MultiMarketTab>(() => {
    if (initialSymbol) {
      const found = store.stockMap.get(initialSymbol);
      if (found) {
        if (isNseAsset(found)) return 'nse';
        if (found.assetType === 'ETF') return 'etfs';
        return 'us_stocks';
      }
    }
    return 'overview';
  });
  const [focusedEquitySymbol, setFocusedEquitySymbol] = useState<string | undefined>(initialSymbol);

  // Clear any legacy third-party broker routing choice so Binance stays sole active broker
  useEffect(() => {
    try {
      window.localStorage.removeItem(LEGACY_ROUTING_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Live US Stock & ETF quotes (Yahoo Finance server proxy)
  const [quotesMeta, setQuotesMeta] = useState<LiveEquitiesQuotesResponse | null>(null);
  const [quotesLoading, setQuotesLoading] = useState(false);
  const [quotesError, setQuotesError] = useState<string | null>(null);

  // Server-side broker connection status & reachability probes
  const [brokerStatus, setBrokerStatus] = useState<BrokersStatusResponse | null>(null);
  const [brokerLoading, setBrokerLoading] = useState(false);

  const { applyLiveEquityQuotes } = store;

  const loadLiveEquityQuotes = useCallback(
    async (fresh = false) => {
      setQuotesLoading(true);
      const res = await binanceApi.getEquityQuotes(undefined, fresh);
      if (!isMountedRef.current) return;
      setQuotesLoading(false);
      if (!res.ok) {
        setQuotesError(res.error);
        return;
      }
      setQuotesError(null);
      setQuotesMeta(res.data);
      if (res.data.quotes.length > 0) {
        applyLiveEquityQuotes(res.data.quotes);
      }
    },
    [applyLiveEquityQuotes]
  );

  const loadBrokerStatus = useCallback(async (probe = false) => {
    setBrokerLoading(true);
    const res = await binanceApi.getBrokersStatus(probe);
    if (!isMountedRef.current) return;
    setBrokerLoading(false);
    if (res.ok) {
      setBrokerStatus(res.data);
    }
  }, []);

  useEffect(() => {
    void loadLiveEquityQuotes(false);
    void loadBrokerStatus(false);
  }, [loadLiveEquityQuotes, loadBrokerStatus]);

  // Refresh live equity quotes every 2 minutes while active
  useEffect(() => {
    const id = window.setInterval(() => {
      void loadLiveEquityQuotes(true);
    }, 120_000);
    return () => window.clearInterval(id);
  }, [loadLiveEquityQuotes]);

  const liveQuoteSymbols = useMemo(
    () => new Set((quotesMeta?.quotes ?? []).map((q) => q.symbol)),
    [quotesMeta]
  );

  const bStocksEligibleSet = useMemo(
    () =>
      new Set(
        (quotesMeta?.quotes ?? [])
          .filter((q) => q.bStocksEligible)
          .map((q) => q.symbol)
      ),
    [quotesMeta]
  );

  const usStocks = useMemo(
    () => store.stocks.filter((s) => !isNseAsset(s) && s.assetType === 'STOCK'),
    [store.stocks]
  );
  const etfs = useMemo(
    () => store.stocks.filter((s) => s.assetType === 'ETF'),
    [store.stocks]
  );
  const nseShares = useMemo(
    () => store.stocks.filter((s) => isNseAsset(s)),
    [store.stocks]
  );

  const usdKesRate = quotesMeta?.usdKesRate ?? KES_PER_USDT;

  // Cross-class holdings allocation in USD
  const allocationData = useMemo(() => {
    let usVal = 0;
    let etfVal = 0;
    let nseVal = 0;
    for (const h of store.stockHoldings) {
      const stk = store.stockMap.get(h.symbol);
      if (!stk) continue;
      const usd = h.quantity * stk.price * equityFxToUsd(stk);
      if (isNseAsset(stk)) nseVal += usd;
      else if (stk.assetType === 'ETF') etfVal += usd;
      else usVal += usd;
    }
    const cryptoSpotVal = store.spotHoldings.reduce((sum, h) => {
      const p = store.cryptoMap.get(h.symbol)?.price ?? h.avgEntry;
      return sum + h.quantity * p;
    }, 0);
    const futuresMarginVal = store.futuresPositions.reduce((sum, p) => {
      const mark = store.cryptoMap.get(p.symbol)?.price ?? p.entryPrice;
      const uPnl = (p.side === 'LONG' ? mark - p.entryPrice : p.entryPrice - mark) * p.quantity;
      return sum + p.margin + uPnl;
    }, 0);
    const total = Math.max(1, store.cashUsdt + cryptoSpotVal + futuresMarginVal + usVal + etfVal + nseVal);
    return [
      { label: 'USDT Cash', value: Math.round(store.cashUsdt), pct: (store.cashUsdt / total) * 100, color: '#94A3B8' },
      { label: 'Crypto Spot', value: Math.round(cryptoSpotVal), pct: (cryptoSpotVal / total) * 100, color: '#F0B90B' },
      { label: 'Futures Margin', value: Math.round(Math.max(0, futuresMarginVal)), pct: (Math.max(0, futuresMarginVal) / total) * 100, color: '#38BDF8' },
      { label: 'US Stocks', value: Math.round(usVal), pct: (usVal / total) * 100, color: '#A78BFA' },
      { label: 'ETFs', value: Math.round(etfVal), pct: (etfVal / total) * 100, color: '#0ECB81' },
      { label: 'NSE Kenya', value: Math.round(nseVal), pct: (nseVal / total) * 100, color: '#F97316' },
    ];
  }, [store.stockHoldings, store.stockMap, store.spotHoldings, store.cryptoMap, store.futuresPositions, store.cashUsdt]);

  const upcomingEventsPreview = useMemo(() => {
    const now = Date.now();
    return calendar.allEvents
      .filter((e) => e.timestamp >= now - 30 * 60_000)
      .slice(0, 4);
  }, [calendar.allEvents]);

  const openEquityInTab = (symbol: string) => {
    const found = store.stockMap.get(symbol);
    setFocusedEquitySymbol(symbol);
    if (found) {
      if (isNseAsset(found)) setActiveTab('nse');
      else if (found.assetType === 'ETF') setActiveTab('etfs');
      else setActiveTab('us_stocks');
    } else {
      setActiveTab('us_stocks');
    }
  };

  const TABS: Array<{ id: MultiMarketTab; label: string; short: string; icon: React.ReactNode; count?: string }> = [
    { id: 'overview', label: 'All Classes', short: 'All', icon: <Layers className="w-3.5 h-3.5" /> },
    { id: 'us_stocks', label: '1. US Stocks', short: 'Stocks', icon: <TrendingUp className="w-3.5 h-3.5" />, count: String(usStocks.length) },
    { id: 'etfs', label: '2. ETFs', short: 'ETFs', icon: <PieChartIcon className="w-3.5 h-3.5" />, count: String(etfs.length) },
    { id: 'nse', label: '3. NSE Shares', short: 'NSE', icon: <Landmark className="w-3.5 h-3.5" />, count: String(nseShares.length) },
    {
      id: 'brokers',
      label: '4. Binance Connection',
      short: 'Broker',
      icon: <Link2 className="w-3.5 h-3.5" />,
      count: 'Binance Only',
    },
    {
      id: 'calendar',
      label: '5. Economic Calendar',
      short: 'Calendar',
      icon: <CalendarClock className="w-3.5 h-3.5" />,
      count: calendar.followedUpcomingCount > 0 ? String(calendar.followedUpcomingCount) : undefined,
    },
  ];

  const sessions = quotesMeta?.sessions ?? brokerStatus?.sessions ?? [];
  const activeConnections = useMemo(
    () => (brokerStatus?.brokers ?? []).filter((b) => !b.suspended && b.mode !== 'SUSPENDED'),
    [brokerStatus]
  );
  const suspendedConnections = useMemo(
    () => (brokerStatus?.brokers ?? []).filter((b) => b.suspended || b.mode === 'SUSPENDED'),
    [brokerStatus]
  );
  const { displayCurrency, setDisplayCurrency, hideBalances } = store;

  const renderBrokerModeBadge = (b: BrokerConnectionItem) => {
    if (b.mode === 'SUSPENDED' || b.suspended) {
      return (
        <span className="px-2 py-0.5 rounded-sm border border-white/[0.1] bg-white/[0.04] font-mono text-[10px] font-semibold text-[#848E9C] uppercase">
          Suspended
        </span>
      );
    }
    if (b.mode === 'DEMO_CONNECTED') {
      return (
        <span className="px-2 py-0.5 rounded-sm border border-[#0ECB81]/35 bg-[#0ECB81]/12 font-mono text-[10px] font-semibold text-[#0ECB81] uppercase">
          Connected (Demo)
        </span>
      );
    }
    if (b.mode === 'LIVE_CONFIGURED' || b.mode === 'LIVE_FEED') {
      return (
        <span className="px-2 py-0.5 rounded-sm border border-[#0ECB81]/35 bg-[#0ECB81]/12 font-mono text-[10px] font-semibold text-[#0ECB81] uppercase">
          {b.mode === 'LIVE_FEED' ? 'Live Feed Active' : 'Configured'}
        </span>
      );
    }
    if (b.mode === 'PAPER_SIM') {
      return (
        <span className="px-2 py-0.5 rounded-sm border border-[#F0B90B]/35 bg-[#F0B90B]/12 font-mono text-[10px] font-semibold text-[#F0B90B] uppercase">
          Paper Simulator
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-sm border border-white/[0.12] bg-white/[0.04] font-mono text-[10px] text-[#848E9C] uppercase">
        Not Configured
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Phase 4 Multi-Market Header Shell */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
              <span className="px-2 py-0.5 rounded-sm border border-[#A78BFA]/40 bg-[#A78BFA]/12 text-[#C4B5FD] font-semibold uppercase tracking-wider">
                Phase 04 · Multi-Market Expansion
              </span>
              <span className="px-2 py-0.5 rounded-sm border border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B] font-semibold uppercase inline-flex items-center gap-1">
                <Star className="w-2.5 h-2.5 fill-[#F0B90B]" />
                Binance-Only Mode · bStocks
              </span>
              {quotesMeta && (
                <span
                  className={`px-2 py-0.5 rounded-sm border uppercase ${
                    quotesMeta.liveCount > 0
                      ? 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#0ECB81]'
                      : 'border-white/[0.12] bg-white/[0.04] text-[#9DA7B5]'
                  }`}
                >
                  {quotesMeta.liveCount}/{quotesMeta.requestedCount} Live Quotes · {formatEatClock(quotesMeta.fetchedAt)} EAT
                </span>
              )}
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#F8FAFC]">
              One Platform · All Asset Classes
            </h1>
            <p className="text-xs sm:text-sm text-[#848E9C] max-w-3xl">
              Trade and monitor Crypto, US Stocks, ETFs, and Nairobi Securities Exchange (NSE) shares exclusively through Binance (<strong className="text-[#EAECEF]">other third-party brokers suspended</strong>), paired with an automatic E.A.T economic calendar.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg border border-white/[0.09] bg-[#080A0F] p-0.5 font-mono text-[11px]">
              {(['USDT', 'KES', 'USD'] as DisplayCurrency[]).map((cur) => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => setDisplayCurrency(cur)}
                  className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                    displayCurrency === cur
                      ? 'bg-white/[0.12] text-[#F0B90B] font-semibold'
                      : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {cur === 'KES' ? 'KSh' : cur}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                void loadLiveEquityQuotes(true);
                void loadBrokerStatus(activeTab === 'brokers');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.05] text-xs font-medium text-[#EAECEF] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${quotesLoading || brokerLoading ? 'animate-spin' : ''}`} />
              <span>Sync Live Quotes</span>
            </button>
          </div>
        </div>

        {/* 4-KPI Cross-Class Summary */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono tabular-nums">
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">Total Unified Coverage</div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-base font-bold text-[#F8FAFC]">
                {store.cryptos.length + store.stocks.length} Instruments
              </span>
              <span className="text-[10px] text-[#A78BFA]">4 Classes</span>
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">Equities Portfolio Value</div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-base font-bold text-[#0ECB81]">
                {hideBalances ? '••••••' : formatMoney(store.metrics.stockValue, displayCurrency)}
              </span>
              <span className="text-[10px] text-[#848E9C]">{store.stockHoldings.length} positions</span>
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">Active Execution Broker</div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-xs sm:text-sm font-bold text-[#F0B90B] truncate">
                Binance bStocks
              </span>
              <span className="text-[10px] text-[#0ECB81] shrink-0">
                Sole · 24/7
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">Live USD / KSh Rate</div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-base font-bold text-[#38BDF8]">
                {usdKesRate.toFixed(2)} KSh
              </span>
              <span className="text-[10px] text-[#848E9C]">
                {quotesMeta?.fxSource === 'open-er-api' ? 'Interbank' : 'Ref'}
              </span>
            </div>
          </div>
        </div>

        {/* 6-Tab Navigation */}
        <div
          role="tablist"
          aria-label="Multi-Market Expansion sections"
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
                    ? 'bg-[#A78BFA]/18 text-[#F8FAFC] border border-[#A78BFA]/45'
                    : 'text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <span className={active ? 'text-[#C4B5FD]' : ''}>{t.icon}</span>
                <span className="hidden sm:inline">{t.label}</span>
                <span className="sm:hidden">{t.short}</span>
                {t.count && (
                  <span className="px-1.5 py-0.5 rounded-sm bg-white/[0.07] font-mono text-[9px] text-[#EAECEF] tabular-nums">
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {quotesError && (
        <div className="rounded-lg border border-[#F0B90B]/35 bg-[#F0B90B]/10 px-4 py-2 text-xs text-[#F0B90B]">
          Live equity quotes notice: {quotesError}. Showing cached reference quotes.
        </div>
      )}

      {/* ================= TAB 0: UNIFIED ALL-CLASSES OVERVIEW ================= */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          {/* Recommended Primary Venue Callout: Binance Stock Trading (bStocks) */}
          <div className="rounded-xl border border-[#F0B90B]/35 bg-[#120F07] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-[#F0B90B] text-[#06070A] font-bold uppercase">
                  <Sparkles className="w-3 h-3" />
                  Exclusive Execution Venue
                </span>
                <span className="text-[#FDE68A]">1:1 Custodian-Backed · Other Brokers Suspended</span>
              </div>
              <h2 className="font-display text-base sm:text-lg font-bold text-[#F8FAFC]">
                Binance Stock Trading (bStocks &amp; TradFi Equities)
              </h2>
              <p className="text-xs text-[#CBD5E1] leading-relaxed">
                Everything runs inside your single Binance wallet — Crypto Spot, Futures, P2P KSh, US Stocks, and ETFs. Trade 1:1 backed fractional equities (starting at <strong className="text-[#F0B90B]">$5</strong>) 24/7 including weekends with automated stablecoin dividends. External third-party brokers (Alpaca, IBKR, NSE CMA Bridge, Finnhub) are suspended.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('us_stocks')}
                className="px-3.5 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F0B90B]/90 text-[#06070A] text-xs font-semibold cursor-pointer"
              >
                Trade US Stocks (bStocks)
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('brokers')}
                className="px-3.5 py-2 rounded-lg border border-white/[0.15] bg-[#0B0E13] hover:bg-white/[0.06] text-xs font-medium text-[#EAECEF] cursor-pointer"
              >
                Connection Status
              </button>
            </div>
          </div>

          {/* Market Sessions in E.A.T */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#848E9C]" />
                    {s.name}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded-sm border font-mono text-[9px] font-semibold uppercase ${
                      s.status === 'OPEN'
                        ? 'border-[#0ECB81]/35 bg-[#0ECB81]/12 text-[#0ECB81]'
                        : s.status === 'CLOSED'
                          ? 'border-white/[0.1] bg-white/[0.04] text-[#848E9C]'
                          : 'border-[#F0B90B]/35 bg-[#F0B90B]/12 text-[#F0B90B]'
                    }`}
                  >
                    {s.status.replace('_', ' ')}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-[#38BDF8]">{s.hoursEat}</div>
                <p className="text-[11px] text-[#6E7785] leading-snug">{s.note}</p>
              </div>
            ))}
          </div>

          {/* 4-Class Side-by-Side Live Boards */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {/* 1. US Stocks */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-[#A78BFA]" />
                  US Stocks ({usStocks.length})
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('us_stocks')}
                  className="text-[10px] font-mono text-[#C4B5FD] hover:underline cursor-pointer"
                >
                  Open →
                </button>
              </div>
              <div className="divide-y divide-white/[0.04] font-mono text-[11px] tabular-nums">
                {usStocks.slice(0, 6).map((s) => {
                  const pct = getStockChangePct(s);
                  return (
                    <button
                      key={s.symbol}
                      type="button"
                      onClick={() => openEquityInTab(s.symbol)}
                      className="w-full py-1.5 flex items-center justify-between hover:bg-white/[0.03] px-1 rounded-sm cursor-pointer text-left"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-[#F8FAFC]">{s.symbol}</span>
                        {bStocksEligibleSet.has(s.symbol) && (
                          <span className="text-[9px] text-[#F0B90B]">b</span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className="text-[#EAECEF] mr-2">${s.price.toFixed(2)}</span>
                        <span className={pct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                          {formatPct(pct)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. ETFs */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                  <PieChartIcon className="w-3.5 h-3.5 text-[#0ECB81]" />
                  Global ETFs ({etfs.length})
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('etfs')}
                  className="text-[10px] font-mono text-[#0ECB81] hover:underline cursor-pointer"
                >
                  Open →
                </button>
              </div>
              <div className="divide-y divide-white/[0.04] font-mono text-[11px] tabular-nums">
                {etfs.slice(0, 6).map((s) => {
                  const pct = getStockChangePct(s);
                  return (
                    <button
                      key={s.symbol}
                      type="button"
                      onClick={() => openEquityInTab(s.symbol)}
                      className="w-full py-1.5 flex items-center justify-between hover:bg-white/[0.03] px-1 rounded-sm cursor-pointer text-left"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-[#F8FAFC]">{s.symbol}</span>
                        {bStocksEligibleSet.has(s.symbol) && (
                          <span className="text-[9px] text-[#F0B90B]">b</span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className="text-[#EAECEF] mr-2">${s.price.toFixed(2)}</span>
                        <span className={pct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                          {formatPct(pct)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. NSE Kenya Shares */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                  <Landmark className="w-3.5 h-3.5 text-[#F97316]" />
                  NSE Kenya ({nseShares.length})
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('nse')}
                  className="text-[10px] font-mono text-[#F97316] hover:underline cursor-pointer"
                >
                  Open →
                </button>
              </div>
              <div className="divide-y divide-white/[0.04] font-mono text-[11px] tabular-nums">
                {nseShares.slice(0, 6).map((s) => {
                  const pct = getStockChangePct(s);
                  return (
                    <button
                      key={s.symbol}
                      type="button"
                      onClick={() => openEquityInTab(s.symbol)}
                      className="w-full py-1.5 flex items-center justify-between hover:bg-white/[0.03] px-1 rounded-sm cursor-pointer text-left"
                    >
                      <span className="font-bold text-[#F8FAFC]">{s.symbol}</span>
                      <div className="text-right">
                        <span className="text-[#EAECEF] mr-2">{formatEquityPrice(s.price, s)}</span>
                        <span className={pct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                          {formatPct(pct)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4. Crypto (Binance Live) */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                  <Globe2 className="w-3.5 h-3.5 text-[#F0B90B]" />
                  Crypto Live ({store.cryptos.length})
                </span>
                <button
                  type="button"
                  onClick={() => onJumpToModule('binance')}
                  className="text-[10px] font-mono text-[#F0B90B] hover:underline cursor-pointer"
                >
                  Monitor →
                </button>
              </div>
              <div className="divide-y divide-white/[0.04] font-mono text-[11px] tabular-nums">
                {store.cryptos.slice(0, 6).map((c) => {
                  const pct = c.open24h > 0 ? ((c.price - c.open24h) / c.open24h) * 100 : 0;
                  return (
                    <button
                      key={c.symbol}
                      type="button"
                      onClick={() => onJumpToModule('terminal', c.symbol)}
                      className="w-full py-1.5 flex items-center justify-between hover:bg-white/[0.03] px-1 rounded-sm cursor-pointer text-left"
                    >
                      <span className="font-bold text-[#F8FAFC]">{c.base}</span>
                      <div className="text-right">
                        <span className="text-[#EAECEF] mr-2">${formatPrice(c.price)}</span>
                        <span className={`inline-flex items-center ${pct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                          {pct >= 0 ? <ArrowUpRight className="w-2.5 h-2.5" /> : <ArrowDownRight className="w-2.5 h-2.5" />}
                          {formatPct(pct)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Allocation Chart + Upcoming Economic Calendar Preview */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#F8FAFC]">
                  Cross-Class Portfolio Exposure (USD Equivalent)
                </h3>
                <button
                  type="button"
                  onClick={() => onJumpToModule('finance')}
                  className="text-[11px] font-mono text-[#38BDF8] hover:underline cursor-pointer"
                >
                  Open Finance Manager →
                </button>
              </div>
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={allocationData} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: '#6E7785', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(val: unknown) =>
                        hideBalances ? '••••' : `$${Number(val ?? 0).toLocaleString()}`
                      }
                      contentStyle={{
                        backgroundColor: '#0B0E13',
                        border: '1px solid rgba(255,255,255,0.12)',
                        borderRadius: '6px',
                        fontSize: '11px',
                      }}
                    />
                    <Bar dataKey="value" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                      {allocationData.map((entry) => (
                        <Cell key={entry.label} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-[#F0B90B]" />
                  Upcoming Macro &amp; Earnings (E.A.T)
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('calendar')}
                  className="text-[11px] font-mono text-[#F0B90B] hover:underline cursor-pointer"
                >
                  Full Calendar →
                </button>
              </div>
              <div className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06] bg-[#080A0F]">
                {upcomingEventsPreview.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-[#6E7785]">
                    {calendar.isLoading ? 'Syncing economic calendar…' : 'No upcoming macro or earnings events in window.'}
                  </div>
                ) : (
                  upcomingEventsPreview.map((ev) => (
                    <div key={ev.id} className="px-3 py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-mono text-[10px]">
                          <span
                            className={`px-1 py-0.5 rounded-sm font-semibold uppercase ${
                              ev.impact === 'HIGH'
                                ? 'bg-[#F6465D]/15 text-[#F6465D]'
                                : ev.impact === 'MEDIUM'
                                  ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                                  : 'bg-white/[0.06] text-[#9DA7B5]'
                            }`}
                          >
                            {ev.impact}
                          </span>
                          <span className="text-[#848E9C]">{ev.country}</span>
                          <span className="text-[#6E7785]">{formatEatClock(ev.timestamp)} EAT</span>
                        </div>
                        <div className="text-xs text-[#EAECEF] truncate mt-0.5">{ev.title}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('calendar')}
                        className="px-2 py-1 rounded-sm border border-white/[0.08] text-[10px] font-mono text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer shrink-0"
                      >
                        View
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= TABS 1, 2, 3: US STOCKS / ETFS / NSE SHARES ================= */}
      {(activeTab === 'us_stocks' || activeTab === 'etfs' || activeTab === 'nse') && (
        <StockTrading
          store={store}
          initialSymbol={focusedEquitySymbol}
          initialFilter={
            activeTab === 'us_stocks' ? 'STOCK' : activeTab === 'etfs' ? 'ETF' : 'NSE'
          }
          activeBrokerLabel={BINANCE_EQUITY_ROUTE_LABEL}
          isBinanceBStocks={true}
          liveQuoteSymbols={liveQuoteSymbols}
          onOpenBrokerConnections={() => setActiveTab('brokers')}
        />
      )}

      {/* ================= TAB 4: BINANCE-ONLY BROKER CONNECTION ================= */}
      {activeTab === 'brokers' && (
        <div className="space-y-4">
          {/* Locked Binance-Only Routing Panel */}
          <div className="rounded-xl border border-[#F0B90B]/30 bg-[#0B0E13] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm sm:text-base font-semibold text-[#F8FAFC] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0ECB81]" />
                  Binance-Only Execution Policy
                </h2>
                <p className="text-xs text-[#848E9C] mt-0.5">
                  All external third-party brokers are suspended. Credentials remain strictly in server-side secrets, and{' '}
                  <strong className="text-[#F0B90B]">Binance</strong> is locked as your sole execution broker.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadBrokerStatus(true)}
                disabled={brokerLoading}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#0ECB81]/40 bg-[#0ECB81]/12 hover:bg-[#0ECB81]/20 text-xs font-semibold text-[#0ECB81] cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${brokerLoading ? 'animate-spin' : ''}`} />
                <span>Probe Binance &amp; Feed</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-lg border border-[#F0B90B]/30 bg-[#120F07] p-3 space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[#848E9C]">
                  <span>US Stocks Route</span>
                  <Lock className="w-3 h-3 text-[#F0B90B]" />
                </div>
                <div className="text-xs font-semibold text-[#F0B90B]">
                  Binance bStocks (24/7)
                </div>
                <div className="font-mono text-[10px] text-[#9DA7B5]">
                  $5 min · USDT/USDC settled
                </div>
              </div>

              <div className="rounded-lg border border-[#F0B90B]/30 bg-[#120F07] p-3 space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[#848E9C]">
                  <span>Global ETFs Route</span>
                  <Lock className="w-3 h-3 text-[#F0B90B]" />
                </div>
                <div className="text-xs font-semibold text-[#F0B90B]">
                  Binance bStocks (24/7)
                </div>
                <div className="font-mono text-[10px] text-[#9DA7B5]">
                  Automated stablecoin dividends
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#080A0F] p-3 space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[#848E9C]">
                  <span>NSE Kenya Shares (KSh)</span>
                  <PauseCircle className="w-3 h-3 text-[#848E9C]" />
                </div>
                <div className="text-xs font-semibold text-[#EAECEF]">
                  Local KSh Paper Desk
                </div>
                <div className="font-mono text-[10px] text-[#6E7785]">
                  External CMA bridge suspended
                </div>
              </div>
            </div>
          </div>

          {/* Active Connections (Binance + Read-Only Price Feed) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {activeConnections.map((b) => (
              <div
                key={b.id}
                className={`rounded-xl border p-4 space-y-3 ${
                  b.recommended
                    ? 'border-[#F0B90B]/45 bg-[#120F07]'
                    : 'border-white/[0.07] bg-[#0B0E13]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[9px]">
                      <span
                        className={`px-1.5 py-0.5 rounded-sm font-bold uppercase ${
                          b.recommended
                            ? 'bg-[#F0B90B] text-[#06070A]'
                            : 'bg-white/[0.08] text-[#CBD5E1]'
                        }`}
                      >
                        {b.badge}
                      </span>
                      <span className="text-[#6E7785]">{b.category.replace('_', ' ')}</span>
                      {b.keyMask && <span className="text-[#0ECB81]">Key {b.keyMask}</span>}
                    </div>
                    <h3 className="text-sm font-bold text-[#F8FAFC]">{b.name}</h3>
                  </div>
                  {renderBrokerModeBadge(b)}
                </div>

                <p className="text-xs text-[#9DA7B5] leading-relaxed">{b.tagline}</p>

                <div className="grid grid-cols-2 gap-2 text-[11px] rounded-lg border border-white/[0.06] bg-[#080A0F] p-2.5">
                  <div>
                    <div className="text-[10px] text-[#6E7785]">Hours</div>
                    <div className="text-[#EAECEF]">{b.tradingHours}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#6E7785]">Settlement</div>
                    <div className="text-[#EAECEF]">{b.settlement}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#6E7785]">Minimum / Coverage</div>
                    <div className="text-[#EAECEF]">{b.minOrderNote}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#6E7785]">Endpoint Host</div>
                    <div className="font-mono text-[10px] text-[#38BDF8] truncate">{b.endpointHost}</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {b.assetClasses.map((ac) => (
                    <span
                      key={ac}
                      className="px-2 py-0.5 rounded-sm border border-white/[0.08] bg-white/[0.03] font-mono text-[10px] text-[#CBD5E1]"
                    >
                      {ac}
                    </span>
                  ))}
                </div>

                {b.probe && (
                  <div
                    className={`px-2.5 py-1.5 rounded-md border font-mono text-[10px] flex items-center justify-between gap-2 ${
                      b.probe.ok
                        ? 'border-[#0ECB81]/30 bg-[#0ECB81]/10 text-[#0ECB81]'
                        : 'border-white/[0.08] bg-[#080A0F] text-[#9DA7B5]'
                    }`}
                  >
                    <span className="truncate">{b.probe.detail}</span>
                    {b.probe.latencyMs !== null && (
                      <span className="shrink-0 font-bold">{b.probe.latencyMs}ms</span>
                    )}
                  </div>
                )}

                <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-[10px] text-[#6E7785] truncate">
                    {b.envVars.length > 0 ? `Secrets: ${b.envVars.join(', ')}` : 'No API key required (read-only)'}
                  </div>
                  {b.id === 'binance_bstocks' && (
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#0ECB81]/15 border border-[#0ECB81]/40 text-[#0ECB81]">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Sole Active Route</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onJumpToModule('binance')}
                        className="px-2.5 py-1 rounded-md border border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B] text-[11px] font-medium cursor-pointer"
                      >
                        Binance Monitor →
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Suspended Third-Party Integrations */}
          {suspendedConnections.length > 0 && (
            <div className="rounded-xl border border-white/[0.07] bg-[#080A0F] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <PauseCircle className="w-4 h-4 text-[#848E9C]" />
                  <h3 className="text-xs font-semibold text-[#CBD5E1] uppercase tracking-wider font-mono">
                    Suspended Third-Party Connections ({suspendedConnections.length})
                  </h3>
                </div>
                <span className="font-mono text-[10px] text-[#6E7785]">
                  No outbound calls or keys loaded · Binance-only policy
                </span>
              </div>
              <div className="divide-y divide-white/[0.05]">
                {suspendedConnections.map((b) => (
                  <div
                    key={b.id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 opacity-70"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-[#CBD5E1] line-through decoration-white/30">
                          {b.name}
                        </span>
                        <span className="font-mono text-[9px] text-[#6E7785] uppercase">
                          {b.category.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#6E7785]">
                        {b.suspendedReason || b.tagline}
                      </div>
                    </div>
                    {renderBrokerModeBadge(b)}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 5: INTEGRATED ECONOMIC CALENDAR ================= */}
      {activeTab === 'calendar' && (
        <EconomicCalendar
          store={store}
          calendar={calendar}
          onJumpToModule={onJumpToModule}
        />
      )}
    </div>
  );
};
