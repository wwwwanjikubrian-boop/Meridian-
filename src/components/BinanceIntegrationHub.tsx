import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownUp,
  ArrowUpRight,
  BarChart3,
  CandlestickChart,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  Flame,
  Lock,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  TrendingUp,
  Unlock,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BinanceReadOnlyBalanceResponse,
  BinanceStatusResponse,
  LiveFundingHistoryItem,
  LiveFuturesMetricItem,
  binanceApi,
  getOperatorToken,
  setOperatorToken,
} from '../services/binanceClient';
import { TradingStore } from '../store/useTradingStore';
import { Candle, DisplayCurrency, ModuleId, Timeframe } from '../types/trading';
import {
  KES_PER_USDT,
  downloadCsv,
  formatCandleLabel,
  formatCompactNumber,
  formatDateTime,
  formatLocalDateKey,
  formatMoney,
  formatPct,
  formatPrice,
} from '../utils/format';
import {
  analyzeCandles,
  computeATR,
  computeBollinger,
  computeEMA,
  computeMACDSeries,
  computeSMA,
} from '../utils/indicators';
import { captureError } from '../utils/errorCollector';
import { CandlestickChart as OhlcChart } from './CandlestickChart';
import { BinanceMonitoringCentre } from './BinanceMonitoringCentre';

export type BinanceHubTab = 'monitor' | 'spot' | 'chart' | 'futures' | 'funding' | 'balances';

interface BinanceIntegrationHubProps {
  store: TradingStore;
  initialSymbol?: string;
  initialTab?: BinanceHubTab;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

type SpotSortKey = 'volume24h' | 'price' | 'changePct' | 'symbol';
type FuturesSortKey = 'quoteVolume24h' | 'lastPrice' | 'priceChangePct' | 'basisPct' | 'openInterestUsdt' | 'lastFundingRate';

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1H', '4H', '1D'];

const KLINE_INTERVAL_MAP: Record<Timeframe, string> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1H': '1h',
  '4H': '4h',
  '1D': '1d',
};

function formatFundingRatePct(rate: number): string {
  const pct = rate * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(4)}%`;
}

function formatEatTime(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Nairobi',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return formatDateTime(ts);
  }
}

function formatCountdownHms(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Isolated 1-second timer so countdown ticks never re-render tables or charts */
const FundingCountdownChip: React.FC<{ nextFundingTime: number }> = React.memo(({ nextFundingTime }) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);

  if (!nextFundingTime || nextFundingTime <= 0) {
    return <span className="font-mono text-xs text-[#6E7785]">—</span>;
  }

  return (
    <span className="font-mono text-xs font-semibold tabular-nums text-[#F0B90B]">
      {formatCountdownHms(nextFundingTime - nowMs)}
      <span className="ml-1.5 font-normal text-[10px] text-[#848E9C]">
        ({formatEatTime(nextFundingTime)} EAT)
      </span>
    </span>
  );
});
FundingCountdownChip.displayName = 'FundingCountdownChip';

export const BinanceIntegrationHub: React.FC<BinanceIntegrationHubProps> = ({
  store,
  initialSymbol,
  initialTab = 'monitor',
  onJumpToModule,
}) => {
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [activeTab, setActiveTab] = useState<BinanceHubTab>(initialTab);
  const [unreadMonitorAlerts, setUnreadMonitorAlerts] = useState<number>(0);
  const [selectedSymbol, setSelectedSymbol] = useState<string>(() => {
    if (initialSymbol && store.cryptoMap.has(initialSymbol)) return initialSymbol;
    return store.cryptos[0]?.symbol ?? 'BTCUSDT';
  });

  useEffect(() => {
    if (initialSymbol && store.cryptoMap.has(initialSymbol)) {
      setSelectedSymbol(initialSymbol);
    }
  }, [initialSymbol, store.cryptoMap]);

  // Binance backend connection status
  const [serverStatus, setServerStatus] = useState<BinanceStatusResponse | null>(null);

  // Spot table filters
  const [spotSearch, setSpotSearch] = useState('');
  const [spotOnlyFavs, setSpotOnlyFavs] = useState(false);
  const [spotSortKey, setSpotSortKey] = useState<SpotSortKey>('volume24h');
  const [spotSortDesc, setSpotSortDesc] = useState(true);

  // Live Spot chart & klines state
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [liveCandles, setLiveCandles] = useState<Candle[] | null>(null);
  const [candlesLoading, setCandlesLoading] = useState(false);
  const [candlesFetchedAt, setCandlesFetchedAt] = useState<number | null>(null);
  const [candlesError, setCandlesError] = useState<string | null>(null);

  // Live Futures metrics state (GET /api/binance/futures-metrics)
  const [futuresMetrics, setFuturesMetrics] = useState<LiveFuturesMetricItem[]>([]);
  const [futuresHost, setFuturesHost] = useState<string>('');
  const [futuresLoading, setFuturesLoading] = useState(false);
  const [futuresFetchedAt, setFuturesFetchedAt] = useState<number | null>(null);
  const [futuresError, setFuturesError] = useState<string | null>(null);
  const [futuresSearch, setFuturesSearch] = useState('');
  const [futuresSortKey, setFuturesSortKey] = useState<FuturesSortKey>('quoteVolume24h');
  const [futuresSortDesc, setFuturesSortDesc] = useState(true);

  // Live Funding rate history state (GET /api/binance/funding-history)
  const [fundingSymbol, setFundingSymbol] = useState<string>('BTCUSDT');
  const [fundingHistory, setFundingHistory] = useState<LiveFundingHistoryItem[]>([]);
  const [fundingLoading, setFundingLoading] = useState(false);
  const [fundingError, setFundingError] = useState<string | null>(null);

  // Read-only account balance monitoring state (GET /api/binance/readonly-balances)
  const [isUnlocked, setIsUnlocked] = useState<boolean>(() => Boolean(getOperatorToken()));
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [roBalances, setRoBalances] = useState<BinanceReadOnlyBalanceResponse | null>(null);
  const [roLoading, setRoLoading] = useState(false);
  const [roError, setRoError] = useState<string | null>(null);
  const [roAutoSec, setRoAutoSec] = useState<0 | 15 | 30 | 60>(30);
  const [roSyncNotice, setRoSyncNotice] = useState<string | null>(null);

  const loadServerStatus = useCallback(async () => {
    const res = await binanceApi.getStatus();
    if (!isMountedRef.current) return;
    if (res.ok) {
      setServerStatus(res.data);
      if (res.data.authenticated) setIsUnlocked(true);
    }
  }, []);

  const loadFuturesMetrics = useCallback(async (silent = false) => {
    if (!silent) setFuturesLoading(true);
    setFuturesError(null);
    const syms = store.cryptos.map((c) => c.binanceSymbol || c.symbol).slice(0, 16);
    const res = await binanceApi.getFuturesMetrics(syms);
    if (!isMountedRef.current) return;
    setFuturesLoading(false);
    if (!res.ok) {
      setFuturesError(res.error);
      captureError({
        source: 'api',
        severity: 'warning',
        module: 'Binance Futures',
        message: `Futures metrics fetch failed: ${res.error}`,
      });
      return;
    }
    setFuturesMetrics(res.data.items);
    setFuturesHost(res.data.host);
    setFuturesFetchedAt(res.data.fetchedAt);
  }, [store.cryptos]);

  const loadFundingHistory = useCallback(async (sym: string) => {
    setFundingLoading(true);
    setFundingError(null);
    const res = await binanceApi.getFundingHistory(sym, 24);
    if (!isMountedRef.current) return;
    setFundingLoading(false);
    if (!res.ok) {
      setFundingError(res.error);
      return;
    }
    setFundingHistory(res.data.entries);
  }, []);

  const loadSpotKlines = useCallback(async (sym: string, tf: Timeframe) => {
    setCandlesLoading(true);
    setCandlesError(null);
    const interval = KLINE_INTERVAL_MAP[tf];
    const res = await binanceApi.getKlines(sym, interval, 90, 'SPOT');
    if (!isMountedRef.current) return;
    setCandlesLoading(false);
    if (!res.ok) {
      setCandlesError(res.error);
      return;
    }
    const mapped: Candle[] = res.data.klines.map((k) => ({
      time: k.time,
      closeTime: k.closeTime,
      label: formatCandleLabel(k.time, tf),
      open: k.open,
      high: k.high,
      low: k.low,
      close: k.close,
      volume: k.volume,
      quoteVolume: k.quoteVolume,
      tradesCount: k.tradesCount,
      takerBuyVolume: k.takerBuyVolume,
    }));
    setLiveCandles(mapped);
    setCandlesFetchedAt(res.data.fetchedAt);
  }, []);

  const loadReadOnlyBalances = useCallback(async (silent = false) => {
    if (!getOperatorToken()) {
      setIsUnlocked(false);
      return;
    }
    if (!silent) setRoLoading(true);
    setRoError(null);
    const res = await binanceApi.getReadOnlyBalances();
    if (!isMountedRef.current) return;
    setRoLoading(false);
    if (!res.ok) {
      if (res.status === 401) {
        setOperatorToken(null);
        setIsUnlocked(false);
        setRoBalances(null);
        setAuthErr('Session expired. Unlock with your operator passcode to continue read-only monitoring.');
        return;
      }
      setRoError(res.error);
      captureError({
        source: 'api',
        severity: 'warning',
        module: 'Read-Only Balance Monitor',
        message: res.error,
      });
      return;
    }
    setRoBalances(res.data);
  }, []);

  // Boot status + initial futures telemetry
  useEffect(() => {
    void loadServerStatus();
    void loadFuturesMetrics(false);
  }, [loadServerStatus, loadFuturesMetrics]);

  // Auto-refresh Futures metrics every 15s while on Futures or Funding tabs
  useEffect(() => {
    if (activeTab !== 'futures' && activeTab !== 'funding') return;
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadFuturesMetrics(true);
    }, 15_000);
    return () => window.clearInterval(id);
  }, [activeTab, loadFuturesMetrics]);

  // Fetch Spot klines when symbol or timeframe changes on Chart tab
  useEffect(() => {
    if (activeTab !== 'chart') return;
    void loadSpotKlines(selectedSymbol, timeframe);
  }, [activeTab, selectedSymbol, timeframe, loadSpotKlines]);

  // Fetch funding history when symbol changes on Funding tab
  useEffect(() => {
    if (activeTab !== 'funding') return;
    void loadFundingHistory(fundingSymbol);
  }, [activeTab, fundingSymbol, loadFundingHistory]);

  // Fetch + auto-poll read-only balances when unlocked on Balances tab
  useEffect(() => {
    if (activeTab !== 'balances' || !isUnlocked) return;
    void loadReadOnlyBalances(false);
    if (roAutoSec === 0) return;
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadReadOnlyBalances(true);
    }, roAutoSec * 1_000);
    return () => window.clearInterval(id);
  }, [activeTab, isUnlocked, roAutoSec, loadReadOnlyBalances]);

  const handleUnlockReadOnly = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = passcodeInput.trim();
    if (!trimmed) return;
    setAuthBusy(true);
    setAuthErr(null);
    const isUnclaimed = serverStatus?.authMode === 'unclaimed';
    const res = isUnclaimed
      ? await binanceApi.setupPasscode(trimmed)
      : await binanceApi.login(trimmed);
    if (!isMountedRef.current) return;
    setAuthBusy(false);
    if (!res.ok) {
      setAuthErr(res.error);
      return;
    }
    setOperatorToken(res.data.token);
    setPasscodeInput('');
    setIsUnlocked(true);
    void loadServerStatus();
    void loadReadOnlyBalances(false);
  };

  const handleLockReadOnly = async () => {
    await binanceApi.logout();
    if (!isMountedRef.current) return;
    setIsUnlocked(false);
    setRoBalances(null);
    setRoSyncNotice(null);
  };

  // Filtered & sorted live Spot tickers
  const favSet = useMemo(() => new Set(store.favorites), [store.favorites]);

  const filteredSpot = useMemo(() => {
    const q = spotSearch.trim().toLowerCase();
    const list = store.cryptos
      .map((c) => ({
        ...c,
        changePct: c.open24h > 0 ? ((c.price - c.open24h) / c.open24h) * 100 : 0,
      }))
      .filter((c) => {
        if (spotOnlyFavs && !favSet.has(c.symbol)) return false;
        if (!q) return true;
        return (
          c.symbol.toLowerCase().includes(q) ||
          c.base.toLowerCase().includes(q) ||
          c.name.toLowerCase().includes(q)
        );
      });
    const dir = spotSortDesc ? -1 : 1;
    return list.sort((a, b) => {
      if (spotSortKey === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
      return ((a[spotSortKey] ?? 0) - (b[spotSortKey] ?? 0)) * dir;
    });
  }, [store.cryptos, spotSearch, spotOnlyFavs, favSet, spotSortKey, spotSortDesc]);

  // Selected pair + active chart candles + technical indicators
  const selectedPair = store.cryptoMap.get(selectedSymbol) ?? store.cryptos[0];
  const activeChartCandles = useMemo(() => {
    const base = liveCandles && liveCandles.length > 0 ? liveCandles : selectedPair?.candles ?? [];
    if (!selectedPair || base.length === 0) return base;
    // Patch the latest candle close seamlessly with the sub-second SSE live price
    const copy = [...base];
    const last = copy[copy.length - 1];
    if (last && Number.isFinite(selectedPair.price) && selectedPair.price > 0) {
      copy[copy.length - 1] = {
        ...last,
        close: selectedPair.price,
        high: Math.max(last.high, selectedPair.price),
        low: Math.min(last.low, selectedPair.price),
      };
    }
    return copy;
  }, [liveCandles, selectedPair]);

  const indicatorBundle = useMemo(() => {
    const closes = activeChartCandles.map((c) => c.close);
    const summary = analyzeCandles(activeChartCandles);
    const sma20 = computeSMA(closes, 20);
    const sma50 = computeSMA(closes, 50);
    const ema50 = computeEMA(closes, 50);
    const bb = computeBollinger(closes, 20, 2);
    const atr = computeATR(activeChartCandles, 14);
    const macd = computeMACDSeries(closes);
    const lastIdx = Math.max(0, closes.length - 1);
    const bbUpper = bb.upper[lastIdx] ?? 0;
    const bbMid = bb.middle[lastIdx] ?? 0;
    const bbLower = bb.lower[lastIdx] ?? 0;
    const bbWidthPct = bbMid > 0 ? ((bbUpper - bbLower) / bbMid) * 100 : 0;

    const macdChartData = activeChartCandles.slice(-36).map((c, i) => {
      const idx = Math.max(0, activeChartCandles.length - 36 + i);
      return {
        label: c.label,
        macd: Number((macd.macdLine[idx] ?? 0).toFixed(4)),
        signal: Number((macd.signalLine[idx] ?? 0).toFixed(4)),
        hist: Number((macd.histogram[idx] ?? 0).toFixed(4)),
      };
    });

    return {
      summary,
      sma20: sma20[lastIdx] ?? 0,
      sma50: sma50[lastIdx] ?? 0,
      ema50: ema50[lastIdx] ?? 0,
      bbUpper,
      bbMid,
      bbLower,
      bbWidthPct,
      atr,
      macdLine: macd.macdLine[lastIdx] ?? 0,
      macdSignal: macd.signalLine[lastIdx] ?? 0,
      macdChartData,
    };
  }, [activeChartCandles]);

  // Filtered & sorted live Futures metrics
  const filteredFutures = useMemo(() => {
    const q = futuresSearch.trim().toLowerCase();
    const list = futuresMetrics.filter((m) => !q || m.symbol.toLowerCase().includes(q));
    const dir = futuresSortDesc ? -1 : 1;
    return list.sort((a, b) => {
      const av = a[futuresSortKey] ?? 0;
      const bv = b[futuresSortKey] ?? 0;
      return (av - bv) * dir;
    });
  }, [futuresMetrics, futuresSearch, futuresSortKey, futuresSortDesc]);

  // Aggregate Futures KPIs
  const futuresSummary = useMemo(() => {
    if (futuresMetrics.length === 0) {
      return {
        totalOiUsdt: 0,
        totalVolUsdt: 0,
        avgFunding: 0,
        nextFundingTime: store.nextFundingTimeMs ?? 0,
        topPremium: null as LiveFuturesMetricItem | null,
        topDiscount: null as LiveFuturesMetricItem | null,
        topVol: null as LiveFuturesMetricItem | null,
      };
    }
    const totalOiUsdt = futuresMetrics.reduce((s, m) => s + (m.openInterestUsdt ?? 0), 0);
    const totalVolUsdt = futuresMetrics.reduce((s, m) => s + m.quoteVolume24h, 0);
    const avgFunding =
      futuresMetrics.reduce((s, m) => s + m.lastFundingRate, 0) / futuresMetrics.length;
    const nextFundingTime =
      futuresMetrics.find((m) => m.nextFundingTime > 0)?.nextFundingTime ??
      store.nextFundingTimeMs ??
      0;
    const byBasis = [...futuresMetrics].sort((a, b) => b.basisPct - a.basisPct);
    const byVol = [...futuresMetrics].sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
    return {
      totalOiUsdt,
      totalVolUsdt,
      avgFunding,
      nextFundingTime,
      topPremium: byBasis[0] ?? null,
      topDiscount: byBasis[byBasis.length - 1] ?? null,
      topVol: byVol[0] ?? null,
    };
  }, [futuresMetrics, store.nextFundingTimeMs]);

  // Top 10 Open Interest chart series
  const oiChartData = useMemo(() => {
    return [...futuresMetrics]
      .filter((m) => (m.openInterestUsdt ?? 0) > 0)
      .sort((a, b) => (b.openInterestUsdt ?? 0) - (a.openInterestUsdt ?? 0))
      .slice(0, 10)
      .map((m) => ({
        symbol: m.symbol.replace('USDT', ''),
        oiMillions: Number(((m.openInterestUsdt ?? 0) / 1_000_000).toFixed(2)),
        fundingPct: Number((m.lastFundingRate * 100).toFixed(4)),
      }));
  }, [futuresMetrics]);

  // Funding rate history chart series
  const fundingChartData = useMemo(() => {
    return fundingHistory.map((h) => ({
      time: formatEatTime(h.fundingTime),
      ratePct: Number((h.fundingRate * 100).toFixed(4)),
      aprPct: Number(h.annualizedPct.toFixed(2)),
      markPrice: h.markPrice,
    }));
  }, [fundingHistory]);

  const cumulativeFundingPct = useMemo(
    () => fundingHistory.reduce((s, h) => s + h.fundingRate * 100, 0),
    [fundingHistory]
  );

  const toggleSpotSort = (key: SpotSortKey) => {
    if (spotSortKey === key) setSpotSortDesc((d) => !d);
    else {
      setSpotSortKey(key);
      setSpotSortDesc(key !== 'symbol');
    }
  };

  const toggleFuturesSort = (key: FuturesSortKey) => {
    if (futuresSortKey === key) setFuturesSortDesc((d) => !d);
    else {
      setFuturesSortKey(key);
      setFuturesSortDesc(true);
    }
  };

  const handleExportSpotBalancesCsv = () => {
    if (!roBalances) return;
    downloadCsv(
      `binance-readonly-balances-${formatLocalDateKey()}.csv`,
      ['Asset', 'Free', 'Locked', 'Total', 'USDT Price', 'USDT Value', 'KSh Value'],
      roBalances.spotBalances.map((b) => [
        b.asset,
        b.free,
        b.locked,
        b.total,
        b.usdtPrice ?? '',
        b.usdtValue ?? '',
        b.usdtValue !== undefined ? Number((b.usdtValue * KES_PER_USDT).toFixed(2)) : '',
      ])
    );
  };

  const TABS: Array<{ id: BinanceHubTab; label: string; short: string; icon: React.ReactNode; badge?: number }> = [
    {
      id: 'monitor',
      label: 'Monitoring Centre',
      short: 'Monitor',
      icon: <Radio className="w-3.5 h-3.5" />,
      badge: unreadMonitorAlerts > 0 ? unreadMonitorAlerts : undefined,
    },
    { id: 'spot', label: '1. Spot Prices', short: 'Spot', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'chart', label: '2. Chart & Indicators', short: 'Chart', icon: <CandlestickChart className="w-3.5 h-3.5" /> },
    { id: 'futures', label: '3. Futures Data', short: 'Futures', icon: <TrendingUp className="w-3.5 h-3.5" /> },
    { id: 'funding', label: '4. Funding & OI', short: 'Funding / OI', icon: <Flame className="w-3.5 h-3.5" /> },
    { id: 'balances', label: '5. Read-Only Balances', short: 'Balances', icon: <Wallet className="w-3.5 h-3.5" /> },
  ];

  const { displayCurrency, setDisplayCurrency, hideBalances, setHideBalances } = store;

  return (
    <div className="space-y-5">
      {/* Header Shell */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
              <span className="px-2 py-0.5 rounded-sm border border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B] font-semibold uppercase tracking-wider">
                Phase 02 · Binance Integration
              </span>
              <span
                className={`px-2 py-0.5 rounded-sm border font-semibold uppercase ${
                  store.binanceFeedStatus === 'live'
                    ? 'border-[#0ECB81]/35 bg-[#0ECB81]/12 text-[#0ECB81]'
                    : 'border-white/[0.12] bg-white/[0.05] text-[#9DA7B5]'
                }`}
              >
                {store.binanceEnv.toUpperCase()} · {store.streamTransport.toUpperCase()} · {store.binanceFeedStatus}
              </span>
              {serverStatus?.effectiveSpotHost && (
                <span className="text-[#6E7785] hidden sm:inline">
                  {serverStatus.effectiveSpotHost}
                </span>
              )}
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#F8FAFC]">
              Binance Monitoring Centre
            </h1>
            <p className="text-xs sm:text-sm text-[#848E9C] max-w-2xl">
              Live Binance Spot &amp; USDⓈ-M Futures monitoring centre featuring real-time order book liquidity, whale trade tape, automated alert rules, RTT latency &amp; stream probes, technical indicator charts, funding/OI history, and read-only account balance surveillance.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Quick currency selector */}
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
                void loadServerStatus();
                void loadFuturesMetrics(false);
                if (activeTab === 'chart') void loadSpotKlines(selectedSymbol, timeframe);
                if (activeTab === 'funding') void loadFundingHistory(fundingSymbol);
                if (activeTab === 'balances' && isUnlocked) void loadReadOnlyBalances(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.05] text-xs font-medium text-[#EAECEF] cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  futuresLoading || candlesLoading || fundingLoading || roLoading ? 'animate-spin' : ''
                }`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* 4-KPI Telemetry Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono tabular-nums">
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">Tracked Spot Pairs</div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-base font-bold text-[#F8FAFC]">{store.cryptos.length}</span>
              <span className="text-[10px] text-[#0ECB81]">
                {serverStatus?.realtimeStream?.spotWsConnected ? 'WS STREAM' : 'LIVE REST'}
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">Futures Contracts (24h Vol)</div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-base font-bold text-[#38BDF8]">
                {futuresSummary.totalVolUsdt > 0
                  ? `$${formatCompactNumber(futuresSummary.totalVolUsdt)}`
                  : '—'}
              </span>
              <span className="text-[10px] text-[#848E9C]">{futuresMetrics.length} PERPs</span>
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">Avg 8h Funding Rate</div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span
                className={`text-base font-bold ${
                  futuresSummary.avgFunding >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {futuresMetrics.length > 0 ? formatFundingRatePct(futuresSummary.avgFunding) : '—'}
              </span>
              <span className="text-[10px] text-[#848E9C]">
                {futuresMetrics.length > 0
                  ? `${(futuresSummary.avgFunding * 3 * 365 * 100).toFixed(1)}% APR`
                  : '—'}
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3.5 py-2.5">
            <div className="font-sans text-[11px] text-[#6E7785]">Live Total Open Interest</div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-base font-bold text-[#F0B90B]">
                {futuresSummary.totalOiUsdt > 0
                  ? `$${formatCompactNumber(futuresSummary.totalOiUsdt)}`
                  : '—'}
              </span>
              <span className="text-[10px] text-[#848E9C]">
                {serverStatus?.timeSync?.spotDriftMs !== null &&
                serverStatus?.timeSync?.spotDriftMs !== undefined
                  ? `Δ${serverStatus.timeSync.spotDriftMs}ms`
                  : 'Synced'}
              </span>
            </div>
          </div>
        </div>

        {/* Tab Navigation */}
        <div
          role="tablist"
          aria-label="Binance Monitoring Centre sections"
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
                    ? 'bg-[#F0B90B]/15 text-[#F8FAFC] border border-[#F0B90B]/40'
                    : 'text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <span className={active ? 'text-[#F0B90B]' : ''}>{t.icon}</span>
                <span className="hidden sm:inline">{t.label}</span>
                <span className="sm:hidden">{t.short}</span>
                {t.badge !== undefined && t.badge > 0 && (
                  <span className="px-1.5 py-0.5 rounded-sm bg-[#F6465D]/20 border border-[#F6465D]/40 font-mono text-[9px] font-bold text-[#F6465D] tabular-nums">
                    {t.badge > 99 ? '99+' : t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* ==================== TAB 0: MONITORING CENTRE ==================== */}
      {activeTab === 'monitor' && (
        <BinanceMonitoringCentre
          store={store}
          futuresMetrics={futuresMetrics}
          selectedSymbol={selectedSymbol}
          onSelectSymbol={setSelectedSymbol}
          onOpenTab={(tab, sym) => {
            if (sym) {
              setSelectedSymbol(sym);
              if (tab === 'funding') setFundingSymbol(sym);
            }
            setActiveTab(tab);
          }}
          onJumpToModule={onJumpToModule}
          roBalance={roBalances}
          isUnlocked={isUnlocked}
          onUnreadAlertsChange={setUnreadMonitorAlerts}
        />
      )}

      {/* ==================== TAB 1: LIVE SPOT PRICES ==================== */}
      {activeTab === 'spot' && (
        <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-sm font-semibold text-[#F8FAFC]">Live Binance Spot Ticker Feed</h2>
              <span className="font-mono text-[10px] text-[#6E7785] tabular-nums">
                {store.lastBinanceTickAt
                  ? `Updated ${new Date(store.lastBinanceTickAt).toLocaleTimeString()}`
                  : 'Streaming'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={spotSearch}
                  onChange={(e) => setSpotSearch(e.target.value)}
                  placeholder="Search pair (BTC, ETH)…"
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] w-44 sm:w-52 focus:outline-none focus:border-[#F0B90B]/50"
                />
              </div>
              <button
                type="button"
                onClick={() => setSpotOnlyFavs((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                  spotOnlyFavs
                    ? 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B]'
                    : 'border-white/[0.09] text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                <Star className="w-3.5 h-3.5" fill={spotOnlyFavs ? '#F0B90B' : 'none'} />
                <span>Watchlist</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
              <thead>
                <tr className="border-b border-white/[0.06] bg-[#080A0F] text-[10px] uppercase tracking-wider text-[#6E7785]">
                  <th className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => toggleSpotSort('symbol')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      Pair <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSpotSort('price')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      Last Price (USDT) <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right hidden md:table-cell">Price (KSh)</th>
                  <th className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSpotSort('changePct')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      24h Change <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 hidden lg:table-cell w-40">24h Low / High Range</th>
                  <th className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSpotSort('volume24h')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      24h Quote Vol <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredSpot.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center font-sans text-[#848E9C]">
                      No Spot pairs match your filter.
                    </td>
                  </tr>
                ) : (
                  filteredSpot.map((pair) => {
                    const isUp = pair.changePct >= 0;
                    const span = Math.max(1e-9, pair.high24h - pair.low24h);
                    const rangePct = Math.max(0, Math.min(100, ((pair.price - pair.low24h) / span) * 100));
                    const isFav = favSet.has(pair.symbol);

                    return (
                      <tr key={pair.symbol} className="hover:bg-white/[0.025] transition-colors">
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => store.toggleFavorite(pair.symbol)}
                              aria-label={`Toggle ${pair.symbol} favorite`}
                              className="text-[#6E7785] hover:text-[#F0B90B] cursor-pointer"
                            >
                              <Star
                                className="w-3.5 h-3.5"
                                fill={isFav ? '#F0B90B' : 'none'}
                                stroke={isFav ? '#F0B90B' : 'currentColor'}
                              />
                            </button>
                            <div>
                              <div className="font-semibold text-[#F8FAFC]">
                                {pair.base}
                                <span className="text-[#6E7785] font-normal">/{pair.quote}</span>
                              </div>
                              <div className="font-sans text-[10px] text-[#6E7785]">{pair.name}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#F8FAFC] font-semibold">
                          ${formatPrice(pair.price, pair.decimals)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#CBD5E1] hidden md:table-cell">
                          KSh {formatPrice(pair.price * KES_PER_USDT, pair.decimals > 2 ? 2 : 0)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded-sm text-[11px] font-semibold ${
                              isUp
                                ? 'bg-[#0ECB81]/12 text-[#0ECB81]'
                                : 'bg-[#F6465D]/12 text-[#F6465D]'
                            }`}
                          >
                            {formatPct(pair.changePct)}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 hidden lg:table-cell">
                          <div className="h-1.5 rounded-sm bg-white/[0.07] overflow-hidden">
                            <div
                              className={`h-full ${isUp ? 'bg-[#0ECB81]' : 'bg-[#F6465D]'}`}
                              style={{ width: `${rangePct}%` }}
                            />
                          </div>
                          <div className="flex justify-between text-[9px] text-[#6E7785] mt-0.5">
                            <span>{formatPrice(pair.low24h, pair.decimals)}</span>
                            <span>{formatPrice(pair.high24h, pair.decimals)}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#CBD5E1]">
                          ${formatCompactNumber(pair.volume24h)}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSymbol(pair.symbol);
                                setActiveTab('chart');
                              }}
                              className="px-2 py-1 rounded-md border border-white/[0.09] hover:border-[#38BDF8]/50 text-[11px] text-[#7DD3FC] cursor-pointer"
                            >
                              Chart
                            </button>
                            <button
                              type="button"
                              onClick={() => onJumpToModule('spot', pair.symbol)}
                              className="inline-flex items-center gap-0.5 px-2 py-1 rounded-md border border-[#F0B90B]/35 bg-[#F0B90B]/10 hover:bg-[#F0B90B]/20 text-[11px] text-[#F0B90B] cursor-pointer"
                            >
                              <span>Trade</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ==================== TAB 2: SPOT CHART & INDICATORS ==================== */}
      {activeTab === 'chart' && selectedPair && (
        <div className="space-y-4">
          {/* Symbol Selector Strip */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  aria-label="Select Spot symbol"
                  value={selectedSymbol}
                  onChange={(e) => setSelectedSymbol(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-white/[0.12] bg-[#06070A] font-mono text-sm font-semibold text-[#F8FAFC]"
                >
                  {store.cryptos.map((c) => (
                    <option key={c.symbol} value={c.symbol}>
                      {c.base}/{c.quote} — {c.name}
                    </option>
                  ))}
                </select>

                <div className="font-mono tabular-nums">
                  <div className="text-lg font-bold text-[#F8FAFC]">
                    ${formatPrice(selectedPair.price, selectedPair.decimals)}
                    <span className="ml-2 text-xs font-normal text-[#848E9C]">
                      KSh {formatPrice(selectedPair.price * KES_PER_USDT, 0)}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#848E9C] flex flex-wrap items-center gap-2">
                    <span
                      className={
                        selectedPair.price >= selectedPair.open24h
                          ? 'text-[#0ECB81]'
                          : 'text-[#F6465D]'
                      }
                    >
                      {formatPct(
                        selectedPair.open24h > 0
                          ? ((selectedPair.price - selectedPair.open24h) / selectedPair.open24h) * 100
                          : 0
                      )}
                    </span>
                    <span>·</span>
                    <span>H: {formatPrice(selectedPair.high24h, selectedPair.decimals)}</span>
                    <span>L: {formatPrice(selectedPair.low24h, selectedPair.decimals)}</span>
                    <span>·</span>
                    <span>Vol: ${formatCompactNumber(selectedPair.volume24h)}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-2.5 py-1 rounded-sm border font-mono text-[11px] font-semibold uppercase ${
                    indicatorBundle.summary.verdict.includes('Buy')
                      ? 'border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#0ECB81]'
                      : indicatorBundle.summary.verdict.includes('Sell')
                        ? 'border-[#F6465D]/40 bg-[#F6465D]/12 text-[#F6465D]'
                        : 'border-white/[0.14] bg-white/[0.05] text-[#CBD5E1]'
                  }`}
                >
                  Signal: {indicatorBundle.summary.verdict}
                </span>
                <button
                  type="button"
                  onClick={() => onJumpToModule('spot', selectedPair.symbol)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  <span>Trade {selectedPair.base}</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {candlesError && (
              <div className="rounded-lg border border-[#F0B90B]/35 bg-[#181308] px-3 py-2 text-xs text-[#FEF3C7]">
                Showing live local candles ({candlesError}).
              </div>
            )}

            {/* Main Live Candlestick Chart with EMA/SMA/BB/VWAP toggles */}
            <OhlcChart
              candles={activeChartCandles}
              decimals={selectedPair.decimals}
              height={360}
              timeframe={timeframe}
              timeframes={TIMEFRAMES}
              onTimeframeChange={(tf) => setTimeframe(tf)}
              defaultShowEMA
              defaultShowBB
              defaultShowSMA={false}
              defaultShowVwap={false}
              clockOffsetMs={serverStatus?.timeSync?.spotOffsetMs ?? 0}
              liveCountdown
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#6E7785]">
              <span>
                Source: Binance Spot OHLCV ({activeChartCandles.length} candles · {timeframe})
              </span>
              <span>
                {candlesLoading
                  ? 'Fetching live klines…'
                  : candlesFetchedAt
                    ? `Klines synced ${new Date(candlesFetchedAt).toLocaleTimeString()}`
                    : 'Live buffer'}
              </span>
            </div>
          </div>

          {/* MACD Sub-Chart + Quantitative Indicator Matrix */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* MACD Chart */}
            <div className="lg:col-span-2 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#CBD5E1] flex items-center gap-1.5">
                  <BarChart3 className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span>MACD (12, 26, 9) Momentum Oscillator</span>
                </h3>
                <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                  <span className="text-[#38BDF8]">
                    MACD {indicatorBundle.macdLine.toFixed(2)}
                  </span>
                  <span className="text-[#F0B90B]">
                    SIG {indicatorBundle.macdSignal.toFixed(2)}
                  </span>
                  <span
                    className={
                      indicatorBundle.summary.macdHist >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                    }
                  >
                    HIST {indicatorBundle.summary.macdHist >= 0 ? '+' : ''}
                    {indicatorBundle.summary.macdHist.toFixed(2)}
                  </span>
                </div>
              </div>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={indicatorBundle.macdChartData}
                    margin={{ top: 6, right: 10, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: '#6E7785', fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={26}
                    />
                    <YAxis
                      tick={{ fill: '#6E7785', fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <ReferenceLine y={0} stroke="rgba(255,255,255,0.16)" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0B0E13',
                        borderColor: 'rgba(255,255,255,0.12)',
                        fontSize: '11px',
                        borderRadius: '6px',
                      }}
                    />
                    <Bar dataKey="hist" name="Histogram" isAnimationActive={false}>
                      {indicatorBundle.macdChartData.map((entry, idx) => (
                        <Cell
                          key={idx}
                          fill={entry.hist >= 0 ? '#0ECB81' : '#F6465D'}
                          fillOpacity={0.7}
                        />
                      ))}
                    </Bar>
                    <Line
                      type="monotone"
                      dataKey="macd"
                      name="MACD"
                      stroke="#38BDF8"
                      dot={false}
                      strokeWidth={1.6}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="signal"
                      name="Signal"
                      stroke="#F0B90B"
                      dot={false}
                      strokeWidth={1.4}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* RSI + Indicator Readout Panel */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#CBD5E1]">RSI (14)</span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      indicatorBundle.summary.rsi >= 70
                        ? 'text-[#F6465D]'
                        : indicatorBundle.summary.rsi <= 30
                          ? 'text-[#0ECB81]'
                          : 'text-[#F8FAFC]'
                    }`}
                  >
                    {indicatorBundle.summary.rsi.toFixed(1)}{' '}
                    <span className="text-[10px] font-normal text-[#848E9C]">
                      {indicatorBundle.summary.rsi >= 70
                        ? 'Overbought'
                        : indicatorBundle.summary.rsi <= 30
                          ? 'Oversold'
                          : 'Neutral'}
                    </span>
                  </span>
                </div>
                <div className="h-2 rounded-sm bg-white/[0.07] overflow-hidden relative">
                  <div
                    className={`h-full ${
                      indicatorBundle.summary.rsi >= 70
                        ? 'bg-[#F6465D]'
                        : indicatorBundle.summary.rsi <= 30
                          ? 'bg-[#0ECB81]'
                          : 'bg-[#38BDF8]'
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, indicatorBundle.summary.rsi))}%` }}
                  />
                </div>
                <div className="flex justify-between font-mono text-[9px] text-[#6E7785]">
                  <span>0</span>
                  <span>30 OS</span>
                  <span>50</span>
                  <span>70 OB</span>
                  <span>100</span>
                </div>
              </div>

              <div className="divide-y divide-white/[0.06] font-mono text-[11px] tabular-nums">
                {[
                  {
                    label: 'EMA (9 / 21)',
                    val: `${formatPrice(indicatorBundle.summary.ema9, selectedPair.decimals)} / ${formatPrice(indicatorBundle.summary.ema21, selectedPair.decimals)}`,
                    tone:
                      indicatorBundle.summary.emaTrend === 'Bullish'
                        ? 'text-[#0ECB81]'
                        : indicatorBundle.summary.emaTrend === 'Bearish'
                          ? 'text-[#F6465D]'
                          : 'text-[#CBD5E1]',
                  },
                  {
                    label: 'SMA (20 / 50)',
                    val: `${formatPrice(indicatorBundle.sma20, selectedPair.decimals)} / ${formatPrice(indicatorBundle.sma50, selectedPair.decimals)}`,
                    tone: 'text-[#EAECEF]',
                  },
                  {
                    label: 'EMA (50)',
                    val: formatPrice(indicatorBundle.ema50, selectedPair.decimals),
                    tone: 'text-[#EAECEF]',
                  },
                  {
                    label: 'Bollinger Upper',
                    val: formatPrice(indicatorBundle.bbUpper, selectedPair.decimals),
                    tone: 'text-[#A78BFA]',
                  },
                  {
                    label: 'Bollinger Lower',
                    val: formatPrice(indicatorBundle.bbLower, selectedPair.decimals),
                    tone: 'text-[#A78BFA]',
                  },
                  {
                    label: 'BB Width / Pos',
                    val: `${indicatorBundle.bbWidthPct.toFixed(2)}% · ${indicatorBundle.summary.bbPosition}`,
                    tone: 'text-[#CBD5E1]',
                  },
                  {
                    label: 'ATR (14)',
                    val: `${formatPrice(indicatorBundle.atr, selectedPair.decimals)} (${indicatorBundle.summary.atrPct.toFixed(2)}%)`,
                    tone: 'text-[#F0B90B]',
                  },
                ].map((row) => (
                  <div key={row.label} className="py-2 flex items-center justify-between gap-2">
                    <span className="font-sans text-[#848E9C]">{row.label}</span>
                    <span className={`truncate ${row.tone}`}>{row.val}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: FUTURES MARKET DATA ==================== */}
      {activeTab === 'futures' && (
        <div className="space-y-4">
          {/* Highlights Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 font-mono tabular-nums">
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
              <div className="font-sans text-[11px] text-[#6E7785]">Widest Contango (Premium)</div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-sm font-bold text-[#F8FAFC]">
                  {futuresSummary.topPremium?.symbol ?? '—'}
                </span>
                <span className="text-sm font-bold text-[#0ECB81]">
                  {futuresSummary.topPremium
                    ? `${futuresSummary.topPremium.basisPct >= 0 ? '+' : ''}${futuresSummary.topPremium.basisPct.toFixed(4)}%`
                    : '—'}
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
              <div className="font-sans text-[11px] text-[#6E7785]">Deepest Discount (Backwardation)</div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-sm font-bold text-[#F8FAFC]">
                  {futuresSummary.topDiscount?.symbol ?? '—'}
                </span>
                <span className="text-sm font-bold text-[#F6465D]">
                  {futuresSummary.topDiscount
                    ? `${futuresSummary.topDiscount.basisPct >= 0 ? '+' : ''}${futuresSummary.topDiscount.basisPct.toFixed(4)}%`
                    : '—'}
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
              <div className="font-sans text-[11px] text-[#6E7785]">Most Active 24h Volume</div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-sm font-bold text-[#F8FAFC]">
                  {futuresSummary.topVol?.symbol ?? '—'}
                </span>
                <span className="text-sm font-bold text-[#38BDF8]">
                  {futuresSummary.topVol
                    ? `$${formatCompactNumber(futuresSummary.topVol.quoteVolume24h)}`
                    : '—'}
                </span>
              </div>
            </div>
          </div>

          {futuresError && (
            <div className="rounded-xl border border-[#F6465D]/40 bg-[#1B0B10] px-4 py-3 text-xs text-[#FECDD3] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#F6465D] shrink-0" />
              <span>{futuresError}</span>
            </div>
          )}

          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#F8FAFC]">
                  USDⓈ-M Perpetual Futures Telemetry
                </h2>
                <p className="text-[11px] font-mono text-[#6E7785]">
                  {futuresHost || 'Binance Futures API'} ·{' '}
                  {futuresFetchedAt
                    ? `Synced ${new Date(futuresFetchedAt).toLocaleTimeString()} (auto 15s)`
                    : 'Loading…'}
                </p>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={futuresSearch}
                  onChange={(e) => setFuturesSearch(e.target.value)}
                  placeholder="Filter contract…"
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] w-44"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-white/[0.06] bg-[#080A0F] text-[10px] uppercase tracking-wider text-[#6E7785]">
                    <th className="px-4 py-2.5">Contract</th>
                    <th className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => toggleFuturesSort('lastPrice')}
                        className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                      >
                        Last <ArrowDownUp className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="px-3 py-2.5 text-right">Mark Price</th>
                    <th className="px-3 py-2.5 text-right hidden md:table-cell">Index Price</th>
                    <th className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => toggleFuturesSort('basisPct')}
                        className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                      >
                        Basis % <ArrowDownUp className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => toggleFuturesSort('priceChangePct')}
                        className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                      >
                        24h % <ArrowDownUp className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => toggleFuturesSort('quoteVolume24h')}
                        className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                      >
                        24h Vol <ArrowDownUp className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="px-3 py-2.5 text-right hidden lg:table-cell">24h Trades</th>
                    <th className="px-4 py-2.5 text-right">Desk</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filteredFutures.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center font-sans text-[#848E9C]">
                        {futuresLoading
                          ? 'Loading live Binance Futures contracts…'
                          : 'No Futures contracts match your filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredFutures.map((m) => {
                      const dec = store.cryptoMap.get(m.symbol)?.decimals ?? (m.lastPrice < 1 ? 4 : 2);
                      const isUp = m.priceChangePct >= 0;
                      return (
                        <tr key={m.symbol} className="hover:bg-white/[0.025]">
                          <td className="px-4 py-2.5 font-semibold text-[#F8FAFC] whitespace-nowrap">
                            {m.symbol}
                            <span className="ml-1.5 text-[9px] text-[#A78BFA] font-normal">
                              PERP
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#F8FAFC]">
                            ${formatPrice(m.lastPrice, dec)}
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#F0B90B]">
                            ${formatPrice(m.markPrice, dec)}
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#9DA7B5] hidden md:table-cell">
                            ${formatPrice(m.indexPrice, dec)}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right ${
                              m.basisPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                            }`}
                          >
                            {m.basisPct >= 0 ? '+' : ''}
                            {m.basisPct.toFixed(4)}%
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <span
                              className={`px-1.5 py-0.5 rounded-sm text-[11px] font-semibold ${
                                isUp
                                  ? 'bg-[#0ECB81]/12 text-[#0ECB81]'
                                  : 'bg-[#F6465D]/12 text-[#F6465D]'
                              }`}
                            >
                              {formatPct(m.priceChangePct)}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#CBD5E1]">
                            ${formatCompactNumber(m.quoteVolume24h)}
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#848E9C] hidden lg:table-cell">
                            {formatCompactNumber(m.trades24h)}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onJumpToModule('futures', m.symbol)}
                              className="inline-flex items-center gap-0.5 px-2 py-1 rounded-md border border-[#A78BFA]/35 bg-[#A78BFA]/10 text-[11px] text-[#DDD6FE] hover:bg-[#A78BFA]/20 cursor-pointer"
                            >
                              <span>Trade</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 4: FUNDING RATE & OPEN INTEREST ==================== */}
      {activeTab === 'funding' && (
        <div className="space-y-4">
          {/* Next Funding Settlement Countdown Bar */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[#CBD5E1]">
              <Clock className="w-4 h-4 text-[#F0B90B]" />
              <span>Next 8-Hour Funding Settlement:</span>
              <FundingCountdownChip nextFundingTime={futuresSummary.nextFundingTime} />
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-[#848E9C]">
              <span className="text-[#0ECB81]">Positive = Longs pay Shorts</span>
              <span>·</span>
              <span className="text-[#F6465D]">Negative = Shorts pay Longs</span>
            </div>
          </div>

          {/* Charts Grid: Historical Funding + Open Interest Ranking */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Historical Funding Rate BarChart */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">
                    Historical Funding Rate (Last 24 × 8h)
                  </h3>
                  <p className="text-[11px] font-mono text-[#848E9C] tabular-nums">
                    Cumulative 8-day:{' '}
                    <span
                      className={
                        cumulativeFundingPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }
                    >
                      {cumulativeFundingPct >= 0 ? '+' : ''}
                      {cumulativeFundingPct.toFixed(4)}%
                    </span>
                  </p>
                </div>
                <select
                  aria-label="Select contract for funding history"
                  value={fundingSymbol}
                  onChange={(e) => setFundingSymbol(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-white/[0.12] bg-[#06070A] font-mono text-xs text-[#F8FAFC]"
                >
                  {(futuresMetrics.length > 0
                    ? futuresMetrics.map((m) => m.symbol)
                    : store.cryptos.map((c) => c.symbol)
                  ).map((sym) => (
                    <option key={sym} value={sym}>
                      {sym}
                    </option>
                  ))}
                </select>
              </div>

              {fundingError ? (
                <div className="h-56 flex items-center justify-center text-xs text-[#F6465D]">
                  {fundingError}
                </div>
              ) : fundingLoading && fundingChartData.length === 0 ? (
                <div className="h-56 flex items-center justify-center font-mono text-xs text-[#6E7785]">
                  Loading live Binance funding settlements…
                </div>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={fundingChartData}
                      margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                    >
                      <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                      <XAxis
                        dataKey="time"
                        tick={{ fill: '#6E7785', fontSize: 9 }}
                        tickLine={false}
                        axisLine={false}
                        minTickGap={28}
                      />
                      <YAxis
                        tick={{ fill: '#6E7785', fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => `${v}%`}
                      />
                      <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0B0E13',
                          borderColor: 'rgba(255,255,255,0.12)',
                          fontSize: '11px',
                          borderRadius: '6px',
                        }}
                        formatter={(val: unknown) => [`${Number(val).toFixed(4)}%`, 'Funding Rate']}
                      />
                      <Bar dataKey="ratePct" name="8h Funding %" isAnimationActive={false}>
                        {fundingChartData.map((row, i) => (
                          <Cell
                            key={i}
                            fill={row.ratePct >= 0 ? '#0ECB81' : '#F6465D'}
                            fillOpacity={0.85}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Live Open Interest Ranking Chart */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">
                    Top Contracts by Live Open Interest ($M)
                  </h3>
                  <p className="text-[11px] font-mono text-[#848E9C] tabular-nums">
                    Direct /fapi/v1/openInterest notional valuation
                  </p>
                </div>
              </div>
              <div className="h-56 w-full">
                {oiChartData.length === 0 ? (
                  <div className="h-full flex items-center justify-center font-mono text-xs text-[#6E7785]">
                    {futuresLoading ? 'Fetching live Open Interest…' : 'No Open Interest data available.'}
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={oiChartData}
                      margin={{ top: 8, right: 8, left: -8, bottom: 0 }}
                    >
                      <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                      <XAxis
                        dataKey="symbol"
                        tick={{ fill: '#9DA7B5', fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        tick={{ fill: '#6E7785', fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => `$${formatCompactNumber(Number(v))}M`}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0B0E13',
                          borderColor: 'rgba(255,255,255,0.12)',
                          fontSize: '11px',
                          borderRadius: '6px',
                        }}
                        formatter={(val: unknown) => [`$${Number(val).toLocaleString()}M`, 'Open Interest']}
                      />
                      <Bar dataKey="oiMillions" fill="#F0B90B" fillOpacity={0.85} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          </div>

          {/* Full Funding & OI Table */}
          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#F8FAFC]">
                All Tracked Perpetuals — Funding &amp; Open Interest Matrix
              </h3>
              <span className="font-mono text-[11px] text-[#6E7785]">
                Click any row to plot funding history
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-white/[0.06] bg-[#080A0F] text-[10px] uppercase tracking-wider text-[#6E7785]">
                    <th className="px-4 py-2.5">Contract</th>
                    <th className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => toggleFuturesSort('lastFundingRate')}
                        className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                      >
                        8h Funding <ArrowDownUp className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="px-3 py-2.5 text-right">Annualized APR</th>
                    <th className="px-3 py-2.5 text-right hidden sm:table-cell">OI (Base Qty)</th>
                    <th className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => toggleFuturesSort('openInterestUsdt')}
                        className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                      >
                        OI Notional (USDT) <ArrowDownUp className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="px-3 py-2.5 text-right hidden md:table-cell">OI (KSh)</th>
                    <th className="px-4 py-2.5 text-right">Funding Bias</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filteredFutures.map((m) => {
                    const isSelected = m.symbol === fundingSymbol;
                    const pos = m.lastFundingRate > 0.00001;
                    const neg = m.lastFundingRate < -0.00001;
                    return (
                      <tr
                        key={m.symbol}
                        onClick={() => setFundingSymbol(m.symbol)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#F0B90B]/[0.08]' : 'hover:bg-white/[0.025]'
                        }`}
                      >
                        <td className="px-4 py-2.5 font-semibold text-[#F8FAFC] whitespace-nowrap">
                          {m.symbol}
                          {isSelected && (
                            <span className="ml-1.5 text-[9px] text-[#F0B90B]">PLOTTED</span>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-semibold ${
                            pos ? 'text-[#0ECB81]' : neg ? 'text-[#F6465D]' : 'text-[#CBD5E1]'
                          }`}
                        >
                          {formatFundingRatePct(m.lastFundingRate)}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right ${
                            m.annualizedFundingPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                          }`}
                        >
                          {m.annualizedFundingPct >= 0 ? '+' : ''}
                          {m.annualizedFundingPct.toFixed(2)}%
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#9DA7B5] hidden sm:table-cell">
                          {m.openInterest !== null ? formatCompactNumber(m.openInterest) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#F8FAFC] font-semibold">
                          {m.openInterestUsdt !== null
                            ? `$${formatCompactNumber(m.openInterestUsdt)}`
                            : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#CBD5E1] hidden md:table-cell">
                          {m.openInterestUsdt !== null
                            ? `KSh ${formatCompactNumber(m.openInterestUsdt * KES_PER_USDT)}`
                            : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <span
                            className={`px-1.5 py-0.5 rounded-sm border text-[10px] font-semibold ${
                              pos
                                ? 'border-[#0ECB81]/35 bg-[#0ECB81]/12 text-[#0ECB81]'
                                : neg
                                  ? 'border-[#F6465D]/35 bg-[#F6465D]/12 text-[#F6465D]'
                                  : 'border-white/[0.12] bg-white/[0.04] text-[#9DA7B5]'
                            }`}
                          >
                            {pos ? 'LONGS PAY' : neg ? 'SHORTS PAY' : 'BALANCED'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 5: READ-ONLY ACCOUNT BALANCE MONITOR ==================== */}
      {activeTab === 'balances' && (
        <div className="space-y-4">
          {/* Strict Read-Only Guarantee Banner */}
          <div className="rounded-xl border border-[#0ECB81]/30 bg-[#0A1D15] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#D1FAE5]">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#0ECB81] shrink-0 mt-0.5" />
              <div>
                <strong className="text-[#0ECB81]">Strict Read-Only Monitoring</strong> · This view executes signed <span className="font-mono">GET</span> balance &amp; permission checks only. Zero order placement, zero transfers, and zero withdrawals. API keys remain isolated on the server.
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-sm border border-[#0ECB81]/40 bg-[#0ECB81]/15 font-mono text-[10px] font-semibold text-[#0ECB81] shrink-0">
              READ-ONLY SCOPE
            </span>
          </div>

          {!isUnlocked ? (
            /* Operator Passcode Unlock Card */
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-6 max-w-lg space-y-4">
              <div className="flex items-center gap-2.5">
                <Lock className="w-5 h-5 text-[#F0B90B]" />
                <div>
                  <h2 className="font-display text-base font-bold text-[#F8FAFC]">
                    {serverStatus?.authMode === 'unclaimed'
                      ? 'Set Operator Passcode to Monitor Balances'
                      : 'Unlock Read-Only Balance Monitor'}
                  </h2>
                  <p className="text-xs text-[#848E9C] mt-0.5">
                    Account balance queries require an authenticated operator session.
                  </p>
                </div>
              </div>

              {authErr && (
                <div className="rounded-lg border border-[#F6465D]/40 bg-[#1B0B10] px-3 py-2 text-xs text-[#FECDD3]">
                  {authErr}
                </div>
              )}

              <form onSubmit={(e) => void handleUnlockReadOnly(e)} className="space-y-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[#9DA7B5]">Operator Passcode</span>
                  <input
                    type="password"
                    required
                    minLength={serverStatus?.authMode === 'unclaimed' ? 8 : 1}
                    value={passcodeInput}
                    onChange={(e) => setPasscodeInput(e.target.value)}
                    placeholder={
                      serverStatus?.authMode === 'unclaimed'
                        ? 'Choose passcode (min 8 characters)'
                        : 'Enter operator passcode'
                    }
                    className="w-full px-3 py-2 rounded-lg border border-white/[0.12] bg-[#06070A] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
                  />
                </label>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-[#6E7785]">
                    Server keys: {serverStatus?.keysConfigured ? 'Configured (server-side)' : 'Not configured'}
                  </span>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#14E090] disabled:opacity-60 text-[#06070A] text-xs font-semibold cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>{authBusy ? 'Verifying…' : 'Unlock Read-Only View'}</span>
                  </button>
                </div>
              </form>
            </div>
          ) : (
            /* Unlocked Live Read-Only Monitor */
            <div className="space-y-4">
              {/* Control Bar */}
              <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#848E9C]">
                  <span className="text-[#EAECEF] font-semibold">
                    Key: {roBalances?.keyMask ?? '••••'}
                  </span>
                  <span>·</span>
                  <span>Env: {(roBalances?.env ?? store.binanceEnv).toUpperCase()}</span>
                  {roBalances?.latencyMs !== null && roBalances?.latencyMs !== undefined && (
                    <>
                      <span>·</span>
                      <span>{roBalances.latencyMs} ms</span>
                    </>
                  )}
                  {roBalances?.fetchedAt && (
                    <>
                      <span>·</span>
                      <span>Synced {new Date(roBalances.fetchedAt).toLocaleTimeString()}</span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Auto-refresh interval"
                    value={roAutoSec}
                    onChange={(e) => setRoAutoSec(Number(e.target.value) as 0 | 15 | 30 | 60)}
                    className="px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#06070A] font-mono text-[11px] text-[#CBD5E1]"
                  >
                    <option value={0}>Auto: Manual</option>
                    <option value={15}>Auto: 15s</option>
                    <option value={30}>Auto: 30s</option>
                    <option value={60}>Auto: 60s</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => setHideBalances(!hideBalances)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/[0.09] text-xs text-[#CBD5E1] hover:bg-white/[0.05] cursor-pointer"
                  >
                    {hideBalances ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span className="hidden sm:inline">{hideBalances ? 'Show' : 'Hide'}</span>
                  </button>

                  {roBalances && roBalances.spotBalances.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportSpotBalancesCsv}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/[0.09] text-xs text-[#CBD5E1] hover:bg-white/[0.05] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV</span>
                    </button>
                  )}

                  {roBalances && (roBalances.spotReachable || roBalances.futuresReachable) && (
                    <button
                      type="button"
                      onClick={() => {
                        store.applyBinanceAccountSync(roBalances.snapshot);
                        setRoSyncNotice('Mirrored read-only snapshot into dashboard summary bar.');
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-[#38BDF8]/35 bg-[#38BDF8]/10 text-xs text-[#7DD3FC] hover:bg-[#38BDF8]/20 cursor-pointer"
                    >
                      Mirror to Header
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={roLoading}
                    onClick={() => void loadReadOnlyBalances(false)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] disabled:opacity-60 text-[#06070A] text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${roLoading ? 'animate-spin' : ''}`} />
                    <span>Poll Now</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleLockReadOnly()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/[0.09] text-xs text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Lock</span>
                  </button>
                </div>
              </div>

              {roSyncNotice && (
                <div className="rounded-lg border border-[#0ECB81]/35 bg-[#0A1D15] px-3.5 py-2 text-xs text-[#D1FAE5] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#0ECB81] shrink-0" />
                  <span>{roSyncNotice}</span>
                </div>
              )}

              {roError && (
                <div className="rounded-lg border border-[#F6465D]/40 bg-[#1B0B10] px-4 py-3 text-xs text-[#FECDD3] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#F6465D] shrink-0" />
                  <span>{roError}</span>
                </div>
              )}

              {roBalances && (
                <>
                  {/* API Key Permission Audit Card */}
                  <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {roBalances.permissionAudit.assessment === 'WITHDRAW_RISK' ||
                        roBalances.permissionAudit.assessment === 'TRADE_ENABLED_WARNING' ? (
                          <ShieldAlert className="w-4 h-4 text-[#F0B90B]" />
                        ) : (
                          <ShieldCheck className="w-4 h-4 text-[#0ECB81]" />
                        )}
                        <h3 className="text-sm font-semibold text-[#F8FAFC]">
                          API Permission Audit
                        </h3>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-sm border font-mono text-[10px] font-semibold uppercase ${
                          roBalances.permissionAudit.assessment === 'STRICT_READ_ONLY'
                            ? 'border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#0ECB81]'
                            : roBalances.permissionAudit.assessment === 'DEMO_SANDBOX'
                              ? 'border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#7DD3FC]'
                              : roBalances.permissionAudit.assessment === 'WITHDRAW_RISK'
                                ? 'border-[#F6465D]/45 bg-[#F6465D]/15 text-[#F6465D]'
                                : 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B]'
                        }`}
                      >
                        {roBalances.permissionAudit.assessment.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <p className="text-xs text-[#9DA7B5]">{roBalances.permissionAudit.note}</p>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono text-[11px]">
                      {[
                        {
                          label: 'Endpoint GET Only',
                          val: 'LOCKED',
                          ok: true,
                        },
                        {
                          label: 'Reading Scope',
                          val: roBalances.permissionAudit.enableReading ? 'ENABLED' : 'OFF',
                          ok: roBalances.permissionAudit.enableReading,
                        },
                        {
                          label: 'Spot Trade Scope',
                          val: roBalances.permissionAudit.enableSpotTrading ? 'ON (UNUSED)' : 'DISABLED',
                          ok: !roBalances.permissionAudit.enableSpotTrading,
                        },
                        {
                          label: 'Futures Scope',
                          val: roBalances.permissionAudit.enableFuturesTrading ? 'ON (UNUSED)' : 'DISABLED',
                          ok: !roBalances.permissionAudit.enableFuturesTrading,
                        },
                        {
                          label: 'Withdrawals',
                          val: roBalances.permissionAudit.enableWithdrawals ? 'ENABLED!' : 'DISABLED',
                          ok: !roBalances.permissionAudit.enableWithdrawals,
                        },
                      ].map((flag) => (
                        <div
                          key={flag.label}
                          className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3 py-2"
                        >
                          <div className="font-sans text-[10px] text-[#6E7785]">{flag.label}</div>
                          <div
                            className={`mt-0.5 font-semibold ${
                              flag.ok ? 'text-[#0ECB81]' : 'text-[#F0B90B]'
                            }`}
                          >
                            {flag.val}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Portfolio Totals Strip */}
                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 font-mono tabular-nums">
                    <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
                      <div className="font-sans text-[11px] text-[#6E7785]">Total Equity</div>
                      <div className="mt-1 text-base font-bold text-[#F8FAFC]">
                        {formatMoney(roBalances.totals.totalAccountEquityUsdt, displayCurrency, {
                          hide: hideBalances,
                        })}
                      </div>
                      <div className="text-[10px] text-[#6E7785] mt-0.5">
                        {hideBalances
                          ? '••••'
                          : `KSh ${(roBalances.totals.totalAccountEquityUsdt * KES_PER_USDT).toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
                      <div className="font-sans text-[11px] text-[#6E7785]">Spot Total Value</div>
                      <div className="mt-1 text-base font-bold text-[#38BDF8]">
                        {formatMoney(roBalances.totals.spotTotalUsdtValue, displayCurrency, {
                          hide: hideBalances,
                        })}
                      </div>
                      <div className="text-[10px] text-[#6E7785] mt-0.5">
                        {roBalances.totals.nonZeroSpotAssets} asset(s)
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
                      <div className="font-sans text-[11px] text-[#6E7785]">Futures Wallet</div>
                      <div className="mt-1 text-base font-bold text-[#A78BFA]">
                        {formatMoney(roBalances.totals.futuresWalletUsdt, displayCurrency, {
                          hide: hideBalances,
                        })}
                      </div>
                      <div className="text-[10px] text-[#6E7785] mt-0.5">
                        {roBalances.totals.openPositionsCount} open pos
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
                      <div className="font-sans text-[11px] text-[#6E7785]">Futures Available</div>
                      <div className="mt-1 text-base font-bold text-[#EAECEF]">
                        {formatMoney(roBalances.totals.futuresAvailableUsdt, displayCurrency, {
                          hide: hideBalances,
                        })}
                      </div>
                      <div className="text-[10px] text-[#6E7785] mt-0.5">
                        {roBalances.totals.openOrdersCount} open orders
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
                      <div className="font-sans text-[11px] text-[#6E7785]">Unrealized PnL</div>
                      <div
                        className={`mt-1 text-base font-bold ${
                          roBalances.totals.futuresUnrealizedPnlUsdt >= 0
                            ? 'text-[#0ECB81]'
                            : 'text-[#F6465D]'
                        }`}
                      >
                        {formatMoney(roBalances.totals.futuresUnrealizedPnlUsdt, displayCurrency, {
                          signed: true,
                          hide: hideBalances,
                        })}
                      </div>
                      <div className="text-[10px] text-[#6E7785] mt-0.5">
                        {roBalances.spotReachable ? 'Spot OK' : 'Spot err'} ·{' '}
                        {roBalances.futuresReachable ? 'Fut OK' : 'Fut err'}
                      </div>
                    </div>
                  </div>

                  {/* Partial Errors if Spot or Futures unreachable */}
                  {(roBalances.spotError || roBalances.futuresError) && (
                    <div className="rounded-xl border border-[#F0B90B]/35 bg-[#181308] px-4 py-3 text-xs text-[#FEF3C7] space-y-1">
                      {roBalances.spotError && <div>Spot: {roBalances.spotError}</div>}
                      {roBalances.futuresError && <div>Futures: {roBalances.futuresError}</div>}
                    </div>
                  )}

                  {/* Spot Balances Table */}
                  <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-[#F8FAFC]">
                        Spot Wallet Balances (Read-Only)
                      </h3>
                      <span className="font-mono text-[11px] text-[#6E7785]">
                        {roBalances.spotBalances.length} non-zero asset(s)
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                        <thead>
                          <tr className="border-b border-white/[0.06] bg-[#080A0F] text-[10px] uppercase tracking-wider text-[#6E7785]">
                            <th className="px-4 py-2.5">Asset</th>
                            <th className="px-3 py-2.5 text-right">Free</th>
                            <th className="px-3 py-2.5 text-right">Locked</th>
                            <th className="px-3 py-2.5 text-right">Total</th>
                            <th className="px-3 py-2.5 text-right">Est. Value</th>
                            <th className="px-4 py-2.5 w-36">Allocation</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05]">
                          {roBalances.spotBalances.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-4 py-8 text-center font-sans text-[#848E9C]">
                                No non-zero Spot balances returned by Binance.
                              </td>
                            </tr>
                          ) : (
                            roBalances.spotBalances.map((b) => {
                              const valUsdt = b.usdtValue ?? 0;
                              const allocPct =
                                roBalances.totals.spotTotalUsdtValue > 0
                                  ? Math.min(100, (valUsdt / roBalances.totals.spotTotalUsdtValue) * 100)
                                  : 0;
                              return (
                                <tr key={b.asset} className="hover:bg-white/[0.02]">
                                  <td className="px-4 py-2.5 font-semibold text-[#F8FAFC]">
                                    {b.asset}
                                  </td>
                                  <td className="px-3 py-2.5 text-right text-[#EAECEF]">
                                    {hideBalances ? '••••' : b.free.toLocaleString(undefined, { maximumFractionDigits: 6 })}
                                  </td>
                                  <td className="px-3 py-2.5 text-right text-[#848E9C]">
                                    {hideBalances ? '••••' : b.locked.toLocaleString(undefined, { maximumFractionDigits: 6 })}
                                  </td>
                                  <td className="px-3 py-2.5 text-right text-[#F8FAFC] font-semibold">
                                    {hideBalances ? '••••' : b.total.toLocaleString(undefined, { maximumFractionDigits: 6 })}
                                  </td>
                                  <td className="px-3 py-2.5 text-right text-[#0ECB81]">
                                    {formatMoney(valUsdt, displayCurrency, { hide: hideBalances })}
                                  </td>
                                  <td className="px-4 py-2.5">
                                    <div className="flex items-center gap-2">
                                      <div className="flex-1 h-1.5 rounded-sm bg-white/[0.07] overflow-hidden">
                                        <div
                                          className="h-full bg-[#38BDF8]"
                                          style={{ width: `${allocPct}%` }}
                                        />
                                      </div>
                                      <span className="text-[10px] text-[#848E9C] w-9 text-right">
                                        {allocPct.toFixed(1)}%
                                      </span>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  {/* Open Futures Positions (Strictly Read-Only — Zero Action Buttons) */}
                  <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-[#F8FAFC]">
                        Open Futures Positions (Read-Only View)
                      </h3>
                      <span className="font-mono text-[11px] text-[#6E7785]">
                        {roBalances.futuresPositions.length} active
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                        <thead>
                          <tr className="border-b border-white/[0.06] bg-[#080A0F] text-[10px] uppercase tracking-wider text-[#6E7785]">
                            <th className="px-4 py-2.5">Symbol</th>
                            <th className="px-3 py-2.5">Side</th>
                            <th className="px-3 py-2.5 text-right">Size</th>
                            <th className="px-3 py-2.5 text-right">Entry</th>
                            <th className="px-3 py-2.5 text-right">Mark</th>
                            <th className="px-3 py-2.5 text-right">Liq. Price</th>
                            <th className="px-4 py-2.5 text-right">Unrealized PnL</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05]">
                          {roBalances.futuresPositions.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="px-4 py-8 text-center font-sans text-[#848E9C]">
                                No open Futures positions on this account.
                              </td>
                            </tr>
                          ) : (
                            roBalances.futuresPositions.map((p) => (
                              <tr key={`${p.symbol}-${p.side}`} className="hover:bg-white/[0.02]">
                                <td className="px-4 py-2.5 font-semibold text-[#F8FAFC]">
                                  {p.symbol}{' '}
                                  <span className="text-[10px] text-[#F0B90B]">{p.leverage}×</span>
                                </td>
                                <td className="px-3 py-2.5">
                                  <span
                                    className={`px-1.5 py-0.5 rounded-sm text-[10px] font-semibold ${
                                      p.side === 'LONG'
                                        ? 'bg-[#0ECB81]/12 text-[#0ECB81]'
                                        : 'bg-[#F6465D]/12 text-[#F6465D]'
                                    }`}
                                  >
                                    {p.side} · {p.marginType.toUpperCase()}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 text-right text-[#EAECEF]">
                                  {hideBalances ? '••••' : Math.abs(p.positionAmt)}
                                </td>
                                <td className="px-3 py-2.5 text-right text-[#CBD5E1]">
                                  ${formatPrice(p.entryPrice, 2)}
                                </td>
                                <td className="px-3 py-2.5 text-right text-[#F0B90B]">
                                  ${formatPrice(p.markPrice, 2)}
                                </td>
                                <td className="px-3 py-2.5 text-right text-[#F6465D]">
                                  {p.liquidationPrice > 0 ? `$${formatPrice(p.liquidationPrice, 2)}` : '—'}
                                </td>
                                <td
                                  className={`px-4 py-2.5 text-right font-semibold ${
                                    p.unrealizedProfit >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                                  }`}
                                >
                                  {formatMoney(p.unrealizedProfit, displayCurrency, {
                                    signed: true,
                                    hide: hideBalances,
                                  })}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
