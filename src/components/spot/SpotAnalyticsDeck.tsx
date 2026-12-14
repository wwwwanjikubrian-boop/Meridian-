import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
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
  ArrowUpDown,
  Bell,
  BookmarkPlus,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import { CryptoCategory, CryptoPair, Timeframe } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import {
  analyzeCandles,
  computeATR,
  computeEMA,
  computeMACDSeries,
  computeRSI,
  computeSMA,
  computeTrendAndSupportResistance,
} from '../../utils/indicators';
import {
  formatCompactNumber,
  formatDateTime,
  formatMoney,
  formatPct,
  formatPrice,
} from '../../utils/format';
import { SpotPlanChartOverlay, SpotTradePlanner } from './SpotTradePlanner';

export type SpotToolTab = 'technical' | 'planner' | 'watchlist' | 'pairs' | 'portfolio';

export const CRYPTO_CATEGORIES: Record<string, CryptoCategory> = {
  BTCUSDT: 'Layer 1',
  ETHUSDT: 'Layer 1',
  BNBUSDT: 'Layer 1',
  SOLUSDT: 'Layer 1',
  AVAXUSDT: 'Layer 1',
  ADAUSDT: 'Layer 1',
  SUIUSDT: 'Layer 1',
  NEARUSDT: 'Layer 1',
  DOTUSDT: 'Layer 1',
  ATOMUSDT: 'Layer 1',
  ARBUSDT: 'Layer 2',
  OPUSDT: 'Layer 2',
  POLUSDT: 'Layer 2',
  LINKUSDT: 'DeFi',
  XRPUSDT: 'Payments',
  DOGEUSDT: 'Meme',
};

const CATEGORY_FILTERS: Array<'All' | CryptoCategory> = [
  'All',
  'Layer 1',
  'Layer 2',
  'DeFi',
  'Payments',
  'Meme',
];

const ALLOC_COLORS = ['#38BDF8', '#F0B90B', '#0ECB81', '#A78BFA', '#FB923C', '#F472B6', '#2DD4BF'];

export function computeClassicPivots(pair: CryptoPair) {
  const h = pair.high24h;
  const l = pair.low24h;
  const c = pair.price;
  const p = (h + l + c) / 3;
  const r1 = 2 * p - l;
  const s1 = 2 * p - h;
  const r2 = p + (h - l);
  const s2 = p - (h - l);
  const r3 = h + 2 * (p - l);
  const s3 = l - 2 * (h - p);
  return [
    { level: 'R3', kind: 'Resistance' as const, price: r3 },
    { level: 'R2', kind: 'Resistance' as const, price: r2 },
    { level: 'R1', kind: 'Resistance' as const, price: r1 },
    { level: 'Pivot', kind: 'Pivot' as const, price: p },
    { level: 'S1', kind: 'Support' as const, price: s1 },
    { level: 'S2', kind: 'Support' as const, price: s2 },
    { level: 'S3', kind: 'Support' as const, price: s3 },
  ];
}

const MiniSparkline: React.FC<{ values: number[]; positive: boolean }> = ({ values, positive }) => {
  const slice = values.slice(-24);
  if (slice.length < 2) return null;
  const min = Math.min(...slice);
  const max = Math.max(...slice);
  const range = Math.max(0.000001, max - min);
  const w = 88;
  const h = 26;
  const pts = slice
    .map((v, i) => {
      const x = (i / (slice.length - 1)) * w;
      const y = h - 3 - ((v - min) / range) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} className="block overflow-visible" aria-hidden="true">
      <polyline
        fill="none"
        stroke={positive ? '#0ECB81' : '#F6465D'}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
};

interface SpotAnalyticsDeckProps {
  store: TradingStore;
  pair: CryptoPair;
  timeframe?: Timeframe;
  activeTab: SpotToolTab;
  onTabChange: (tab: SpotToolTab) => void;
  onSelectPair: (symbol: string) => void;
  onPrefillOrder: (params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    limitPrice?: number;
    amount?: string;
  }) => void;
  showPivotsOnChart: boolean;
  onTogglePivotsOnChart: () => void;
  planOverlay?: SpotPlanChartOverlay | null;
  onSetPlanOverlay?: (overlay: SpotPlanChartOverlay | null) => void;
  prefillPlanLevel?: {
    price: number;
    kind: 'Support' | 'Resistance' | 'Pivot';
    nonce: number;
  } | null;
  onSendLevelToPlanner?: (price: number, kind: 'Support' | 'Resistance' | 'Pivot') => void;
}

type PairSortKey = 'volume' | 'change' | 'price' | 'rsi';

export const SpotAnalyticsDeck: React.FC<SpotAnalyticsDeckProps> = ({
  store,
  pair,
  timeframe = '15m',
  activeTab,
  onTabChange,
  onSelectPair,
  onPrefillOrder,
  showPivotsOnChart,
  onTogglePivotsOnChart,
  planOverlay = null,
  onSetPlanOverlay,
  prefillPlanLevel = null,
  onSendLevelToPlanner,
}) => {
  const {
    cryptos,
    cryptoMap,
    favorites,
    toggleFavorite,
    spotHoldings,
    tradeHistory,
    metrics,
    cashUsdt,
    spotAlerts,
    addSpotAlert,
    removeSpotAlert,
    rearmSpotAlert,
    trackedSignals,
    trackSpotSignal,
    removeTrackedSignal,
    executeSpotOrder,
    displayCurrency,
    hideBalances,
  } = store;

  // === Tab 1: Pairs Explorer state ===
  const [pairSearch, setPairSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'All' | CryptoCategory>('All');
  const [quoteMode, setQuoteMode] = useState<'USDT' | 'BTC'>('USDT');
  const [sortKey, setSortKey] = useState<PairSortKey>('volume');
  const [sortDesc, setSortDesc] = useState(true);

  // === Tab 3: Alert form state ===
  const [alertSymbol, setAlertSymbol] = useState(pair.symbol);
  const [alertCond, setAlertCond] = useState<'ABOVE' | 'BELOW'>('ABOVE');
  const [alertPrice, setAlertPrice] = useState('');
  const [alertNote, setAlertNote] = useState('');

  // === Tab 2: S/R view toggle ===
  const [srMode, setSrMode] = useState<'swing' | 'pivots'>('swing');

  // === Tab 4: Portfolio / History sub-filter ===
  const [signalFilter, setSignalFilter] = useState<'ALL' | 'ACTIVE' | 'TARGET_HIT' | 'STOPPED'>('ALL');

  const btcPrice = Math.max(1, cryptoMap.get('BTCUSDT')?.price ?? 96420);

  // Enrich all crypto pairs with computed technicals
  const enrichedPairs = useMemo(() => {
    return cryptos.map((c) => {
      const chg = c.open24h > 0 ? ((c.price - c.open24h) / c.open24h) * 100 : 0;
      const tech = analyzeCandles(c.candles);
      const atr = Math.max(c.price * 0.006, computeATR(c.candles, 14));
      const rangePct = Math.min(
        100,
        Math.max(0, ((c.price - c.low24h) / Math.max(0.00001, c.high24h - c.low24h)) * 100)
      );
      return {
        pair: c,
        category: CRYPTO_CATEGORIES[c.symbol] ?? 'Layer 1',
        chg,
        tech,
        atr,
        rangePct,
        isFav: favorites.includes(c.symbol),
      };
    });
  }, [cryptos, favorites]);

  const filteredPairs = useMemo(() => {
    const q = pairSearch.trim().toLowerCase();
    const list = enrichedPairs.filter((item) => {
      if (catFilter !== 'All' && item.category !== catFilter) return false;
      if (!q) return true;
      return (
        item.pair.symbol.toLowerCase().includes(q) ||
        item.pair.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const mul = sortDesc ? -1 : 1;
      if (sortKey === 'volume') return (a.pair.volume24h - b.pair.volume24h) * mul;
      if (sortKey === 'change') return (a.chg - b.chg) * mul;
      if (sortKey === 'price') return (a.pair.price - b.pair.price) * mul;
      return (a.tech.rsi - b.tech.rsi) * mul;
    });
  }, [enrichedPairs, pairSearch, catFilter, sortKey, sortDesc]);

  const handleSort = (key: PairSortKey) => {
    if (sortKey === key) setSortDesc((v) => !v);
    else {
      setSortKey(key);
      setSortDesc(true);
    }
  };

  // === Tab 1: Deep Technical Analysis + Trend & S/R for active pair ===
  const technicalDetail = useMemo(() => {
    const candles = pair.candles;
    const closes = candles.map((c) => c.close);
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    const last = closes[closes.length - 1] ?? pair.price;
    const lastIdx = Math.max(0, closes.length - 1);

    const ema9 = computeEMA(closes, 9);
    const ema21 = computeEMA(closes, 21);
    const ema50 = computeEMA(closes, 50);
    const sma20Arr = computeSMA(closes, 20);
    const sma50Arr = computeSMA(closes, 50);
    const sr = computeTrendAndSupportResistance(candles, pair.price, pair.high24h, pair.low24h);

    const sma20 = sma20Arr[lastIdx] ?? last;
    const sma50 = sma50Arr[lastIdx] ?? last;

    // Stochastic %K(14) & Williams %R(14)
    const highSlice = highs.slice(-14);
    const lowSlice = lows.slice(-14);
    const hh14 = highSlice.length > 0 ? Math.max(...highSlice) : last;
    const ll14 = lowSlice.length > 0 ? Math.min(...lowSlice) : last;
    const stochK = hh14 !== ll14 ? ((last - ll14) / (hh14 - ll14)) * 100 : 50;
    const willR = hh14 !== ll14 ? ((hh14 - last) / (hh14 - ll14)) * -100 : -50;
    const baseClose10 = closes.length > 10 ? closes[closes.length - 11] : 0;
    const mom10 = baseClose10 > 0 ? ((last - baseClose10) / baseClose10) * 100 : 0;

    // Full MACD series (line, signal, histogram) & RSI series for Recharts sub-charts
    const { macdLine, signalLine, histogram } = computeMACDSeries(closes);
    const macdNow = macdLine[lastIdx] ?? 0;
    const sigNow = signalLine[lastIdx] ?? 0;
    const macdHistNow = histogram[lastIdx] ?? 0;
    const rsiNow = computeRSI(closes, 14);
    const macdPrec = pair.decimals > 2 ? 4 : 2;

    const tailCount = Math.min(36, candles.length);
    const subSeries = candles.slice(-tailCount).map((c, idx) => {
      const fullIdx = candles.length - tailCount + idx;
      const rsiSlice = closes.slice(0, Math.max(16, fullIdx + 1));
      return {
        label: c.label,
        rsi: Number(computeRSI(rsiSlice, 14).toFixed(1)),
        macd: Number((macdLine[fullIdx] ?? 0).toFixed(macdPrec)),
        signal: Number((signalLine[fullIdx] ?? 0).toFixed(macdPrec)),
        macdHist: Number((histogram[fullIdx] ?? 0).toFixed(macdPrec)),
      };
    });

    type Action = 'Buy' | 'Neutral' | 'Sell';
    const oscillators: Array<{ name: string; value: string; action: Action }> = [
      {
        name: 'RSI (14)',
        value: rsiNow.toFixed(1),
        action: rsiNow < 38 ? 'Buy' : rsiNow > 65 ? 'Sell' : 'Neutral',
      },
      {
        name: 'Stochastic %K (14)',
        value: stochK.toFixed(1),
        action: stochK < 25 ? 'Buy' : stochK > 78 ? 'Sell' : 'Neutral',
      },
      {
        name: 'MACD (12, 26, 9)',
        value: `${macdHistNow >= 0 ? '+' : ''}${macdHistNow.toFixed(macdPrec)}`,
        action: macdHistNow > 0 ? 'Buy' : macdHistNow < 0 ? 'Sell' : 'Neutral',
      },
      {
        name: 'Momentum (10)',
        value: `${mom10 >= 0 ? '+' : ''}${mom10.toFixed(2)}%`,
        action: mom10 > 0.35 ? 'Buy' : mom10 < -0.35 ? 'Sell' : 'Neutral',
      },
      {
        name: 'Williams %R (14)',
        value: willR.toFixed(1),
        action: willR < -78 ? 'Buy' : willR > -22 ? 'Sell' : 'Neutral',
      },
    ];

    const movingAverages: Array<{ name: string; value: string; action: Action }> = [
      {
        name: 'EMA (9)',
        value: formatPrice(ema9[lastIdx] ?? last, pair.decimals),
        action:
          last > (ema9[lastIdx] ?? last) * 1.0004
            ? 'Buy'
            : last < (ema9[lastIdx] ?? last) * 0.9996
              ? 'Sell'
              : 'Neutral',
      },
      {
        name: 'EMA (21)',
        value: formatPrice(ema21[lastIdx] ?? last, pair.decimals),
        action:
          last > (ema21[lastIdx] ?? last) * 1.0005
            ? 'Buy'
            : last < (ema21[lastIdx] ?? last) * 0.9995
              ? 'Sell'
              : 'Neutral',
      },
      {
        name: 'EMA (50)',
        value: formatPrice(ema50[lastIdx] ?? last, pair.decimals),
        action:
          last > (ema50[lastIdx] ?? last) * 1.0005
            ? 'Buy'
            : last < (ema50[lastIdx] ?? last) * 0.9995
              ? 'Sell'
              : 'Neutral',
      },
      {
        name: 'SMA (20)',
        value: formatPrice(sma20, pair.decimals),
        action: last > sma20 * 1.0005 ? 'Buy' : last < sma20 * 0.9995 ? 'Sell' : 'Neutral',
      },
      {
        name: 'SMA (50)',
        value: formatPrice(sma50, pair.decimals),
        action: last > sma50 * 1.0005 ? 'Buy' : last < sma50 * 0.9995 ? 'Sell' : 'Neutral',
      },
      {
        name: 'Bollinger Mid (20)',
        value: formatPrice(sr.bbMiddle || last, pair.decimals),
        action: last >= (sr.bbMiddle || last) ? 'Buy' : 'Sell',
      },
    ];

    const allVotes = [...oscillators, ...movingAverages];
    const totalVotes = Math.max(1, allVotes.length);
    const buyCount = allVotes.filter((v) => v.action === 'Buy').length;
    const neutralCount = allVotes.filter((v) => v.action === 'Neutral').length;
    const sellCount = allVotes.filter((v) => v.action === 'Sell').length;
    const summaryLabel =
      buyCount >= 8
        ? 'Strong Buy'
        : buyCount > sellCount + 1
          ? 'Buy'
          : sellCount >= 8
            ? 'Strong Sell'
            : sellCount > buyCount + 1
              ? 'Sell'
              : 'Neutral';

    // Multi-timeframe consensus
    const tfConfigs: Array<{ tf: Timeframe; lookback: number; stride: number }> = [
      { tf: '1m', lookback: 18, stride: 1 },
      { tf: '5m', lookback: 26, stride: 1 },
      { tf: '15m', lookback: 38, stride: 1 },
      { tf: '1H', lookback: 50, stride: 2 },
      { tf: '4H', lookback: 60, stride: 3 },
      { tf: '1D', lookback: 72, stride: 4 },
    ];
    const mtf = tfConfigs.map(({ tf, lookback, stride }) => {
      const sl = candles.slice(-lookback);
      const sampled = sl.filter((_, i) => i % stride === 0 || i === sl.length - 1);
      return { tf, ...analyzeCandles(sampled.length >= 8 ? sampled : sl) };
    });

    return {
      oscillators,
      movingAverages,
      totalVotes,
      buyCount,
      neutralCount,
      sellCount,
      summaryLabel,
      macdNow,
      sigNow,
      macdHistNow,
      macdPrec,
      sr,
      subSeries,
      mtf,
      pivots: computeClassicPivots(pair),
    };
  }, [pair]);

  // === Tab 3: Watchlist rows ===
  const watchlistItems = useMemo(
    () => enrichedPairs.filter((item) => item.isFav),
    [enrichedPairs]
  );

  const handleCreateAlert = (e: React.FormEvent) => {
    e.preventDefault();
    const target = parseFloat(alertPrice);
    if (!Number.isFinite(target) || target <= 0) return;
    addSpotAlert({
      symbol: alertSymbol,
      condition: alertCond,
      targetPrice: target,
      note: alertNote,
    });
    setAlertPrice('');
    setAlertNote('');
  };

  // === Tab 4: Portfolio allocation & live signal scanner ===
  const spotPortfolioStats = useMemo(() => {
    let totalValue = 0;
    let totalCost = 0;
    const rows = spotHoldings.map((h, i) => {
      const meta = cryptoMap.get(h.symbol);
      const live = meta?.price ?? h.avgEntry;
      const dec = meta?.decimals ?? 2;
      const value = h.quantity * live;
      const cost = h.quantity * h.avgEntry;
      const pnl = value - cost;
      const pnlPct = cost > 0 ? (pnl / cost) * 100 : 0;
      totalValue += value;
      totalCost += cost;
      return {
        holding: h,
        live,
        dec,
        value,
        cost,
        pnl,
        pnlPct,
        color: ALLOC_COLORS[i % ALLOC_COLORS.length],
        tech: meta ? analyzeCandles(meta.candles) : null,
      };
    });
    const sortedByPnl = [...rows].sort((a, b) => b.pnlPct - a.pnlPct);
    const spotRealizedToday = tradeHistory
      .filter((t) => t.isToday && t.category === 'SPOT')
      .reduce((s, t) => s + t.realizedPnl, 0);
    const totalWithCash = totalValue + cashUsdt;
    return {
      rows: rows.map((r) => ({
        ...r,
        weightPct: totalValue > 0 ? (r.value / totalValue) * 100 : 0,
        walletWeightPct: totalWithCash > 0 ? (r.value / totalWithCash) * 100 : 0,
      })),
      totalValue,
      totalCost,
      unrealized: totalValue - totalCost,
      unrealizedPct: totalCost > 0 ? ((totalValue - totalCost) / totalCost) * 100 : 0,
      spotRealizedToday,
      best: sortedByPnl[0] ?? null,
      worst: sortedByPnl[sortedByPnl.length - 1] ?? null,
    };
  }, [spotHoldings, cryptoMap, tradeHistory, cashUsdt]);

  // Live discoverable Spot signals across all 14 pairs
  const liveSpotSignals = useMemo(() => {
    return enrichedPairs
      .filter((item) => item.tech.verdict !== 'Neutral')
      .sort((a, b) => Math.abs(b.tech.score) - Math.abs(a.tech.score))
      .slice(0, 6)
      .map((item) => {
        const isBuy = item.tech.verdict.includes('Buy');
        const entry = item.pair.price;
        const target = isBuy
          ? entry + item.atr * 3.4
          : Math.max(0.0001, entry - item.atr * 3.4);
        const stop = isBuy
          ? Math.max(0.0001, entry - item.atr * 1.6)
          : entry + item.atr * 1.6;
        const pattern =
          item.tech.rsi < 36
            ? 'RSI Oversold Accumulation'
            : item.tech.rsi > 66
              ? 'RSI Overbought Profit Zone'
              : item.tech.bbPosition === 'Near Lower' || item.tech.bbPosition === 'Below Lower'
                ? 'Lower Bollinger Support Bounce'
                : item.tech.bbPosition === 'Near Upper' || item.tech.bbPosition === 'Above Upper'
                  ? 'Upper Bollinger Breakout'
                  : item.tech.emaTrend === 'Bullish'
                    ? 'EMA 9/21 Bullish Alignment'
                    : 'EMA 9/21 Bearish Rejection';
        return {
          symbol: item.pair.symbol,
          base: item.pair.base,
          decimals: item.pair.decimals,
          verdict: item.tech.verdict as 'Strong Buy' | 'Buy' | 'Sell' | 'Strong Sell',
          pattern,
          rsi: item.tech.rsi,
          timeframe: Math.abs(item.tech.score) >= 2.5 ? '4H' : '1H',
          entry: Number(entry.toFixed(item.pair.decimals)),
          target: Number(target.toFixed(item.pair.decimals)),
          stop: Number(stop.toFixed(item.pair.decimals)),
        };
      });
  }, [enrichedPairs]);

  const filteredTracked = useMemo(() => {
    return trackedSignals.filter((s) => (signalFilter === 'ALL' ? true : s.status === signalFilter));
  }, [trackedSignals, signalFilter]);

  const signalHitRate = useMemo(() => {
    const resolved = trackedSignals.filter((s) => s.status === 'TARGET_HIT' || s.status === 'STOPPED');
    const hits = resolved.filter((s) => s.status === 'TARGET_HIT').length;
    return { hits, total: resolved.length, pct: resolved.length > 0 ? (hits / resolved.length) * 100 : 0 };
  }, [trackedSignals]);

  const spotHistory = useMemo(
    () => tradeHistory.filter((t) => t.category === 'SPOT').slice(0, 10),
    [tradeHistory]
  );

  const activeAlertCount = spotAlerts.filter((a) => a.status === 'ACTIVE').length;

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
      {/* 5-Pillar Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-white/[0.07]">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06] overflow-x-auto max-w-full">
          {(
            [
              { id: 'technical', label: 'Indicators & S/R' },
              { id: 'planner', label: 'Trading Planner' },
              { id: 'watchlist', label: `Watchlist & Alerts (${watchlistItems.length})` },
              { id: 'pairs', label: `All Pairs (${cryptos.length})` },
              { id: 'portfolio', label: `Portfolio & Signals (${trackedSignals.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === t.id
                  ? 'bg-[#162B4D] text-[#F8FAFC]'
                  : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="text-xs font-mono tabular-nums text-[#848E9C]">
          Active pair: <span className="text-[#EAECEF] font-medium">{pair.base}/USDT</span> ·{' '}
          <span
            className={
              technicalDetail.summaryLabel.includes('Buy')
                ? 'text-[#0ECB81]'
                : technicalDetail.summaryLabel.includes('Sell')
                  ? 'text-[#F6465D]'
                  : 'text-[#F0B90B]'
            }
          >
            {technicalDetail.summaryLabel}
          </span>
        </div>
      </div>

      {/* ================================================================= */}
      {/* TAB 1: CRYPTO PAIRS EXPLORER                                      */}
      {/* ================================================================= */}
      {activeTab === 'pairs' && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.07]">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={pairSearch}
                  onChange={(e) => setPairSearch(e.target.value)}
                  placeholder="Filter pair or sector..."
                  className="w-48 rounded-lg border border-white/[0.08] bg-[#06070A] pl-8 pr-3 py-1.5 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06] overflow-x-auto">
                {CATEGORY_FILTERS.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCatFilter(cat)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap cursor-pointer ${
                      catFilter === cat
                        ? 'bg-white/[0.11] text-[#EAECEF]'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* Quote denomination switcher */}
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06]">
              {(['USDT', 'BTC'] as const).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setQuoteMode(q)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded-md cursor-pointer ${
                    quoteMode === q ? 'bg-white/[0.12] text-[#93C5FD]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  Quote: {q}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                  <th className="py-2.5 px-4 font-medium">Pair / Sector</th>
                  <th className="py-2.5 px-3 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('price')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      Last Price ({quoteMode})
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('change')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      24h Change
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-medium">24h Range</th>
                  <th className="py-2.5 px-3 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('volume')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      24h Volume
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('rsi')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      RSI (14)
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-medium">Signal</th>
                  <th className="py-2.5 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                {filteredPairs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center font-sans text-[#848E9C]">
                      No crypto pairs match your filter.
                    </td>
                  </tr>
                ) : (
                  filteredPairs.map(({ pair: c, category, chg, tech, rangePct, isFav }) => {
                    const isCurrent = c.symbol === pair.symbol;
                    const priceText =
                      quoteMode === 'USDT'
                        ? `$${formatPrice(c.price, c.decimals)}`
                        : c.base === 'BTC'
                          ? '1.000000'
                          : (c.price / btcPrice).toFixed(6);
                    return (
                      <tr
                        key={c.symbol}
                        className={`transition-colors ${
                          isCurrent ? 'bg-[#162B4D]/40' : 'hover:bg-white/[0.025]'
                        }`}
                      >
                        <td className="py-3 px-4 font-sans">
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => toggleFavorite(c.symbol)}
                              aria-label={`Toggle ${c.symbol} watchlist`}
                              className="text-[#6E7785] hover:text-[#F0B90B] cursor-pointer"
                            >
                              <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-[#F0B90B] text-[#F0B90B]' : ''}`} />
                            </button>
                            <div>
                              <button
                                type="button"
                                onClick={() => onSelectPair(c.symbol)}
                                className="font-semibold text-[#F8FAFC] hover:text-[#93C5FD] cursor-pointer"
                              >
                                {c.base}
                                <span className="text-[#6E7785] font-normal">/{quoteMode}</span>
                              </button>
                              <div className="text-[11px] text-[#848E9C]">
                                {c.name} · {category}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right text-[#F8FAFC] font-medium">{priceText}</td>
                        <td
                          className={`py-3 px-3 text-right font-medium ${
                            chg >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                          }`}
                        >
                          {formatPct(chg)}
                        </td>
                        <td className="py-3 px-3 min-w-[130px]">
                          <div className="flex justify-between text-[10px] text-[#6E7785]">
                            <span>{formatPrice(c.low24h, c.decimals)}</span>
                            <span>{formatPrice(c.high24h, c.decimals)}</span>
                          </div>
                          <div className="mt-1 h-1 rounded-sm bg-white/[0.1] overflow-hidden">
                            <div
                              className="h-full bg-[#38BDF8]"
                              style={{ width: `${Math.max(4, rangePct)}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right text-[#CBD5E1]">
                          ${formatCompactNumber(c.volume24h)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right ${
                            tech.rsi < 38 ? 'text-[#0ECB81]' : tech.rsi > 65 ? 'text-[#F6465D]' : 'text-[#CBD5E1]'
                          }`}
                        >
                          {tech.rsi.toFixed(1)}
                        </td>
                        <td className="py-3 px-3 font-sans font-medium">
                          <span
                            className={
                              tech.verdict.includes('Buy')
                                ? 'text-[#0ECB81]'
                                : tech.verdict.includes('Sell')
                                  ? 'text-[#F6465D]'
                                  : 'text-[#F0B90B]'
                            }
                          >
                            {tech.verdict}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-sans">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onSelectPair(c.symbol)}
                              className="px-2.5 py-1 text-[11px] rounded bg-white/[0.06] hover:bg-white/[0.13] text-[#EAECEF] cursor-pointer whitespace-nowrap"
                            >
                              Trade
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onPrefillOrder({ symbol: c.symbol, side: 'BUY', amount: '250' })
                              }
                              className="px-2.5 py-1 text-[11px] font-medium rounded bg-[#0ECB81]/15 hover:bg-[#0ECB81]/25 text-[#0ECB81] cursor-pointer whitespace-nowrap"
                            >
                              Buy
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
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: TECHNICAL ANALYSIS, TREND & SUPPORT / RESISTANCE SUITE     */}
      {/* ================================================================= */}
      {activeTab === 'technical' && (
        <div className="divide-y divide-white/[0.07]">
          {/* Trend Structure & Support / Resistance Range Strip */}
          <div className="p-4 sm:p-5 bg-[#081222]/40 grid grid-cols-1 xl:grid-cols-12 gap-4 items-center">
            <div className="xl:col-span-5 space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#848E9C] uppercase tracking-wide text-[10.5px] font-semibold">
                  Trend Analysis ({timeframe})
                </span>
                <span
                  className={`font-display font-bold text-sm ${
                    technicalDetail.sr.direction === 'Bullish Uptrend'
                      ? 'text-[#0ECB81]'
                      : technicalDetail.sr.direction === 'Bearish Downtrend'
                        ? 'text-[#F6465D]'
                        : 'text-[#F0B90B]'
                  }`}
                >
                  {technicalDetail.sr.direction}
                </span>
                <span className="px-1.5 py-0.5 rounded border border-white/[0.1] bg-white/[0.04] font-mono text-[10.5px] text-[#EAECEF]">
                  {technicalDetail.sr.structure}
                </span>
                <span className="px-1.5 py-0.5 rounded border border-white/[0.08] bg-[#06070A] font-mono text-[10.5px] text-[#93C5FD]">
                  {technicalDetail.sr.maAlignment}
                </span>
              </div>
              <p className="text-xs text-[#9DA7B5] leading-relaxed">
                {technicalDetail.sr.summaryNote}
              </p>
              <div className="flex items-center gap-3 pt-0.5">
                <span className="text-[11px] text-[#848E9C] whitespace-nowrap">Trend Strength</span>
                <div className="flex-1 h-1.5 rounded-sm bg-white/[0.08] overflow-hidden max-w-[200px]">
                  <div
                    className={`h-full ${
                      technicalDetail.sr.direction === 'Bullish Uptrend'
                        ? 'bg-[#0ECB81]'
                        : technicalDetail.sr.direction === 'Bearish Downtrend'
                          ? 'bg-[#F6465D]'
                          : 'bg-[#F0B90B]'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(8, technicalDetail.sr.strengthScore))}%` }}
                  />
                </div>
                <span className="font-mono text-[11px] tabular-nums text-[#EAECEF]">
                  {technicalDetail.sr.strengthScore}/100
                </span>
              </div>
            </div>

            {/* Support <-> Live Price <-> Resistance Range Bar */}
            <div className="xl:col-span-4 rounded-lg border border-white/[0.07] bg-[#06070A]/75 p-3 space-y-2 text-xs font-mono tabular-nums">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#0ECB81]">
                  SUP1{' '}
                  {technicalDetail.sr.nearestSupport
                    ? `$${formatPrice(technicalDetail.sr.nearestSupport.price, pair.decimals)}`
                    : '—'}
                </span>
                <span className="font-sans text-[#848E9C]">
                  {technicalDetail.sr.rangePositionPct.toFixed(0)}% of channel
                </span>
                <span className="text-[#F6465D]">
                  RES1{' '}
                  {technicalDetail.sr.nearestResistance
                    ? `$${formatPrice(technicalDetail.sr.nearestResistance.price, pair.decimals)}`
                    : '—'}
                </span>
              </div>
              <div className="relative h-2 rounded-sm bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-[#38BDF8]/70"
                  style={{
                    width: `${Math.min(100, Math.max(3, technicalDetail.sr.rangePositionPct))}%`,
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[10.5px] text-[#848E9C]">
                <span>
                  Live <span className="text-[#F8FAFC]">${formatPrice(pair.price, pair.decimals)}</span>
                </span>
                <span>
                  Channel R:R{' '}
                  <span className="text-[#F0B90B]">
                    {technicalDetail.sr.impliedRR ? `${technicalDetail.sr.impliedRR.toFixed(2)}R` : '—'}
                  </span>
                </span>
              </div>
            </div>

            {/* Bollinger Bands Volatility Snapshot */}
            <div className="xl:col-span-3 rounded-lg border border-white/[0.07] bg-[#06070A]/75 p-3 space-y-1.5 text-[11px] font-mono tabular-nums">
              <div className="flex items-center justify-between">
                <span className="font-sans font-semibold text-[#EAECEF]">Bollinger (20, 2)</span>
                <span
                  className={`font-sans text-[10.5px] font-medium ${
                    technicalDetail.sr.bbRegime === 'Squeeze'
                      ? 'text-[#F0B90B]'
                      : technicalDetail.sr.bbRegime === 'Expanding'
                        ? 'text-[#38BDF8]'
                        : 'text-[#CBD5E1]'
                  }`}
                >
                  {technicalDetail.sr.bbRegime}
                </span>
              </div>
              <div className="flex justify-between text-[#848E9C]">
                <span>Upper / Lower</span>
                <span className="text-[#38BDF8]">
                  {formatPrice(technicalDetail.sr.bbUpper, pair.decimals)} /{' '}
                  {formatPrice(technicalDetail.sr.bbLower, pair.decimals)}
                </span>
              </div>
              <div className="flex justify-between text-[#848E9C]">
                <span>Width · %B</span>
                <span className="text-[#EAECEF]">
                  {technicalDetail.sr.bbBandwidthPct.toFixed(2)}% · {technicalDetail.sr.bbPercentB.toFixed(0)}%
                </span>
              </div>
            </div>
          </div>

          {/* Consensus + RSI / MACD Live Sub-Charts */}
          <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-white/[0.07]">
            {/* 11-Indicator Summary */}
            <div className="xl:col-span-4 p-5 space-y-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#F8FAFC]">
                  Technical Consensus · {pair.base}/USDT
                </h3>
                <p className="text-xs text-[#848E9C] mt-0.5">
                  Synthesized across 5 oscillators &amp; 6 EMA/SMA/Bollinger signals
                </p>
              </div>

              <div className="py-4 border-y border-white/[0.07] text-center space-y-2">
                <div
                  className={`font-display text-2xl font-bold ${
                    technicalDetail.summaryLabel.includes('Buy')
                      ? 'text-[#0ECB81]'
                      : technicalDetail.summaryLabel.includes('Sell')
                        ? 'text-[#F6465D]'
                        : 'text-[#F0B90B]'
                  }`}
                >
                  {technicalDetail.summaryLabel}
                </div>
                <div className="h-2 rounded-sm overflow-hidden flex bg-white/[0.08] max-w-xs mx-auto">
                  <div
                    className="h-full bg-[#0ECB81]"
                    style={{ width: `${(technicalDetail.buyCount / technicalDetail.totalVotes) * 100}%` }}
                  />
                  <div
                    className="h-full bg-[#F0B90B]/70"
                    style={{ width: `${(technicalDetail.neutralCount / technicalDetail.totalVotes) * 100}%` }}
                  />
                  <div
                    className="h-full bg-[#F6465D]"
                    style={{ width: `${(technicalDetail.sellCount / technicalDetail.totalVotes) * 100}%` }}
                  />
                </div>
                <div className="flex items-center justify-center gap-5 text-xs font-mono tabular-nums pt-1">
                  <span className="text-[#0ECB81]">{technicalDetail.buyCount} Buy</span>
                  <span className="text-[#F0B90B]">{technicalDetail.neutralCount} Neutral</span>
                  <span className="text-[#F6465D]">{technicalDetail.sellCount} Sell</span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    const atrVal = Math.max(pair.price * 0.006, computeATR(pair.candles, 14));
                    const isSell = technicalDetail.summaryLabel.includes('Sell');
                    trackSpotSignal({
                      symbol: pair.symbol,
                      pattern: `Technical Consensus (${technicalDetail.buyCount}B/${technicalDetail.sellCount}S)`,
                      verdict:
                        technicalDetail.summaryLabel === 'Neutral'
                          ? 'Buy'
                          : (technicalDetail.summaryLabel as 'Strong Buy' | 'Buy' | 'Sell' | 'Strong Sell'),
                      timeframe,
                      entryPrice: pair.price,
                      targetPrice: Number(
                        (isSell ? Math.max(0.0001, pair.price - atrVal * 3.2) : pair.price + atrVal * 3.2).toFixed(
                          pair.decimals
                        )
                      ),
                      stopLoss: Number(
                        (isSell ? pair.price + atrVal * 1.5 : Math.max(0.0001, pair.price - atrVal * 1.5)).toFixed(
                          pair.decimals
                        )
                      ),
                    });
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#162B4D] hover:bg-[#1E3B6B] text-[#DBEAFE] font-medium cursor-pointer"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  Track Signal
                </button>
                <button
                  type="button"
                  onClick={onTogglePivotsOnChart}
                  className={`py-2 px-3 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap ${
                    showPivotsOnChart
                      ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#38BDF8]'
                      : 'border-white/[0.1] text-[#CBD5E1] hover:bg-white/[0.05]'
                  }`}
                >
                  {showPivotsOnChart ? 'Hide S/R Lines' : 'Plot S/R Lines'}
                </button>
              </div>
            </div>

            {/* Live RSI(14) Chart */}
            <div className="xl:col-span-4 p-5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#EAECEF]">RSI (14) Oscillator</span>
                <span className="font-mono tabular-nums text-[#38BDF8]">
                  {technicalDetail.oscillators[0]?.value}
                </span>
              </div>
              <div className="h-[175px] w-full">
                <ResponsiveContainer width="100%" height={175} minWidth={0}>
                  <AreaChart data={technicalDetail.subSeries} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
                    <defs>
                      <linearGradient id="rsiGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#38BDF8" stopOpacity={0.28} />
                        <stop offset="100%" stopColor="#38BDF8" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.04)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke="#6E7785"
                      fontSize={9.5}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={26}
                      fontFamily="JetBrains Mono, monospace"
                    />
                    <YAxis
                      domain={[15, 85]}
                      ticks={[30, 50, 70]}
                      stroke="#6E7785"
                      fontSize={9.5}
                      tickLine={false}
                      axisLine={false}
                      fontFamily="JetBrains Mono, monospace"
                    />
                    <ReferenceLine y={70} stroke="rgba(246,70,93,0.45)" strokeDasharray="3 3" />
                    <ReferenceLine y={30} stroke="rgba(14,203,129,0.45)" strokeDasharray="3 3" />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const row = payload[0].payload as { label: string; rsi: number };
                        return (
                          <div className="rounded border border-white/[0.12] bg-[#0F131B] px-2.5 py-1 text-[11px] font-mono tabular-nums">
                            {row.label} · RSI {row.rsi}
                          </div>
                        );
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="rsi"
                      stroke="#38BDF8"
                      strokeWidth={1.7}
                      fill="url(#rsiGrad)"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <div className="text-[11px] text-[#6E7785]">
                70 overbought threshold · 30 oversold accumulation threshold
              </div>
            </div>

            {/* Live MACD (12, 26, 9) Composed Chart: Histogram + MACD Line + Signal Line */}
            <div className="xl:col-span-4 p-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#EAECEF]">MACD (12, 26, 9)</span>
                <div className="flex items-center gap-2.5 font-mono text-[10.5px] tabular-nums">
                  <span className="text-[#38BDF8]">
                    M {technicalDetail.macdNow.toFixed(technicalDetail.macdPrec)}
                  </span>
                  <span className="text-[#F0B90B]">
                    S {technicalDetail.sigNow.toFixed(technicalDetail.macdPrec)}
                  </span>
                  <span className={technicalDetail.macdHistNow >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                    H {technicalDetail.macdHistNow >= 0 ? '+' : ''}
                    {technicalDetail.macdHistNow.toFixed(technicalDetail.macdPrec)}
                  </span>
                </div>
              </div>
              <div className="h-[175px] w-full">
                <ResponsiveContainer width="100%" height={175} minWidth={0}>
                  <ComposedChart data={technicalDetail.subSeries} margin={{ top: 6, right: 6, left: -20, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.04)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke="#6E7785"
                      fontSize={9.5}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={26}
                      fontFamily="JetBrains Mono, monospace"
                    />
                    <YAxis
                      stroke="#6E7785"
                      fontSize={9.5}
                      tickLine={false}
                      axisLine={false}
                      fontFamily="JetBrains Mono, monospace"
                    />
                    <ReferenceLine y={0} stroke="rgba(255,255,255,0.18)" />
                    <Tooltip
                      cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const row = payload[0].payload as {
                          label: string;
                          macd: number;
                          signal: number;
                          macdHist: number;
                        };
                        return (
                          <div className="rounded border border-white/[0.12] bg-[#0F131B] px-2.5 py-1.5 text-[11px] font-mono tabular-nums space-y-0.5">
                            <div className="text-[#848E9C]">{row.label}</div>
                            <div className="text-[#38BDF8]">MACD {row.macd}</div>
                            <div className="text-[#F0B90B]">Signal {row.signal}</div>
                            <div className={row.macdHist >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                              Hist {row.macdHist >= 0 ? '+' : ''}
                              {row.macdHist}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="macdHist" radius={[2, 2, 0, 0]} isAnimationActive={false}>
                      {technicalDetail.subSeries.map((pt, i) => (
                        <Cell key={i} fill={pt.macdHist >= 0 ? '#0ECB81' : '#F6465D'} fillOpacity={0.72} />
                      ))}
                    </Bar>
                    <Line
                      type="monotone"
                      dataKey="macd"
                      stroke="#38BDF8"
                      strokeWidth={1.5}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="signal"
                      stroke="#F0B90B"
                      strokeWidth={1.3}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="text-[11px] text-[#6E7785]">
                Blue MACD line · Gold Signal line · Bars show momentum crossover spread
              </div>
            </div>
          </div>

          {/* Oscillators + Moving Averages + Support/Resistance Zones & Pivots */}
          <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07]">
            {/* Oscillators Table */}
            <div className="p-5">
              <h4 className="text-xs font-semibold text-[#EAECEF] mb-3">Oscillators</h4>
              <div className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
                {technicalDetail.oscillators.map((row) => (
                  <div key={row.name} className="flex items-center justify-between py-2.5">
                    <span className="font-sans text-[#CBD5E1]">{row.name}</span>
                    <div className="flex items-center gap-4">
                      <span className="text-[#EAECEF]">{row.value}</span>
                      <span
                        className={`font-sans w-12 text-right font-medium ${
                          row.action === 'Buy'
                            ? 'text-[#0ECB81]'
                            : row.action === 'Sell'
                              ? 'text-[#F6465D]'
                              : 'text-[#848E9C]'
                        }`}
                      >
                        {row.action}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Moving Averages Table */}
            <div className="p-5">
              <h4 className="text-xs font-semibold text-[#EAECEF] mb-3">EMA / SMA / Bollinger</h4>
              <div className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
                {technicalDetail.movingAverages.map((row) => (
                  <div key={row.name} className="flex items-center justify-between py-2.5">
                    <span className="font-sans text-[#CBD5E1]">{row.name}</span>
                    <div className="flex items-center gap-4">
                      <span className="text-[#EAECEF]">${row.value}</span>
                      <span
                        className={`font-sans w-12 text-right font-medium ${
                          row.action === 'Buy'
                            ? 'text-[#0ECB81]'
                            : row.action === 'Sell'
                              ? 'text-[#F6465D]'
                              : 'text-[#848E9C]'
                        }`}
                      >
                        {row.action}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Key Support & Resistance Zones (Swing OHLCV / Classic Pivots) */}
            <div className="p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h4 className="text-xs font-semibold text-[#EAECEF]">Support &amp; Resistance</h4>
                <div className="flex items-center gap-1 p-0.5 rounded bg-white/[0.04] border border-white/[0.06] text-[10px]">
                  <button
                    type="button"
                    onClick={() => setSrMode('swing')}
                    className={`px-2 py-0.5 rounded cursor-pointer ${
                      srMode === 'swing' ? 'bg-[#162B4D] text-[#F8FAFC]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    Swing Zones
                  </button>
                  <button
                    type="button"
                    onClick={() => setSrMode('pivots')}
                    className={`px-2 py-0.5 rounded cursor-pointer ${
                      srMode === 'pivots' ? 'bg-[#162B4D] text-[#F8FAFC]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    Pivots
                  </button>
                </div>
              </div>

              {srMode === 'swing' ? (
                <div className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
                  {[...technicalDetail.sr.resistances.slice().reverse(), ...technicalDetail.sr.supports].length === 0 ? (
                    <div className="py-6 text-center font-sans text-[#848E9C]">
                      Collecting live OHLCV swings for S/R clustering.
                    </div>
                  ) : (
                    [...technicalDetail.sr.resistances.slice().reverse(), ...technicalDetail.sr.supports].map((z) => (
                      <div key={z.id} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`font-semibold text-[11px] ${
                                z.kind === 'Resistance' ? 'text-[#F6465D]' : 'text-[#0ECB81]'
                              }`}
                            >
                              {z.label}
                            </span>
                            <span className="font-sans text-[10px] text-[#848E9C]">
                              {z.strength} · {z.touches}x
                            </span>
                          </div>
                          <div className="text-[#EAECEF] text-[11.5px]">
                            ${formatPrice(z.price, pair.decimals)}{' '}
                            <span className="text-[10px] text-[#6E7785]">
                              ({z.distancePct >= 0 ? '+' : ''}
                              {z.distancePct.toFixed(2)}%)
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 font-sans">
                          <button
                            type="button"
                            onClick={() =>
                              onPrefillOrder({
                                symbol: pair.symbol,
                                side: z.price < pair.price ? 'BUY' : 'SELL',
                                limitPrice: Number(z.price.toFixed(pair.decimals)),
                              })
                            }
                            className="px-2 py-0.5 text-[10px] rounded bg-white/[0.06] hover:bg-white/[0.14] text-[#EAECEF] cursor-pointer"
                          >
                            Limit
                          </button>
                          {onSendLevelToPlanner && (
                            <button
                              type="button"
                              onClick={() => onSendLevelToPlanner(z.price, z.kind)}
                              className="px-2 py-0.5 text-[10px] rounded bg-[#162B4D] hover:bg-[#1E3B6B] text-[#93C5FD] cursor-pointer"
                            >
                              Plan
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
                  {technicalDetail.pivots.map((pv) => {
                    const dist = pair.price > 0 ? ((pv.price - pair.price) / pair.price) * 100 : 0;
                    return (
                      <div key={pv.level} className="flex items-center justify-between gap-2 py-2">
                        <span
                          className={`font-semibold w-10 text-left ${
                            pv.kind === 'Resistance'
                              ? 'text-[#F6465D]'
                              : pv.kind === 'Support'
                                ? 'text-[#0ECB81]'
                                : 'text-[#F0B90B]'
                          }`}
                        >
                          {pv.level}
                        </span>
                        <span className="text-[#EAECEF]">${formatPrice(pv.price, pair.decimals)}</span>
                        <span className="text-[10.5px] text-[#848E9C] w-14 text-right">
                          {dist >= 0 ? '+' : ''}
                          {dist.toFixed(2)}%
                        </span>
                        <div className="flex items-center gap-1 shrink-0 font-sans">
                          <button
                            type="button"
                            onClick={() =>
                              onPrefillOrder({
                                symbol: pair.symbol,
                                side: pv.price < pair.price ? 'BUY' : 'SELL',
                                limitPrice: Number(pv.price.toFixed(pair.decimals)),
                              })
                            }
                            className="px-2 py-0.5 text-[10px] rounded bg-white/[0.06] hover:bg-white/[0.14] text-[#EAECEF] cursor-pointer"
                          >
                            Limit
                          </button>
                          {onSendLevelToPlanner && (
                            <button
                              type="button"
                              onClick={() => onSendLevelToPlanner(pv.price, pv.kind)}
                              className="px-2 py-0.5 text-[10px] rounded bg-[#162B4D] hover:bg-[#1E3B6B] text-[#93C5FD] cursor-pointer"
                            >
                              Plan
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Multi-Timeframe Overview */}
          <div className="p-5">
            <div className="text-xs font-semibold text-[#EAECEF] mb-3">
              Multi-Timeframe Spot Matrix
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-x divide-y lg:divide-y-0 divide-white/[0.06] border border-white/[0.07] rounded-lg overflow-hidden text-xs font-mono tabular-nums">
              {technicalDetail.mtf.map((m) => (
                <div key={m.tf} className="p-3 bg-white/[0.015]">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#EAECEF]">{m.tf}</span>
                    <span
                      className={`font-sans text-[11px] font-semibold ${
                        m.verdict.includes('Buy')
                          ? 'text-[#0ECB81]'
                          : m.verdict.includes('Sell')
                            ? 'text-[#F6465D]'
                            : 'text-[#F0B90B]'
                      }`}
                    >
                      {m.verdict}
                    </span>
                  </div>
                  <div className="mt-2 text-[11px] text-[#848E9C] space-y-0.5">
                    <div>RSI {m.rsi.toFixed(1)}</div>
                    <div>EMA {m.emaTrend}</div>
                    <div>ATR {m.atrPct.toFixed(2)}%</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2B: INTERACTIVE SPOT TRADING PLANNER                          */}
      {/* ================================================================= */}
      {activeTab === 'planner' && (
        <SpotTradePlanner
          store={store}
          pair={pair}
          timeframe={timeframe}
          activeOverlay={planOverlay}
          onSetOverlay={(ov) => onSetPlanOverlay?.(ov)}
          onSelectPair={onSelectPair}
          onPrefillOrder={onPrefillOrder}
          prefillLevel={prefillPlanLevel}
        />
      )}

      {/* ================================================================= */}
      {/* TAB 3: WATCHLIST & PRICE ALERTS                                   */}
      {/* ================================================================= */}
      {activeTab === 'watchlist' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-white/[0.07]">
          {/* Starred Watchlist Table */}
          <div className="xl:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-white/[0.07]">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#F8FAFC]">
                  Starred Watchlist ({watchlistItems.length})
                </h3>
                <p className="text-xs text-[#848E9C]">
                  Live 24h mini-trends, signals, and quick alert setup
                </p>
              </div>
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value && !favorites.includes(e.target.value)) {
                    toggleFavorite(e.target.value);
                  }
                }}
                aria-label="Add coin to watchlist"
                className="rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-1.5 text-xs text-[#CBD5E1] focus:border-[#38BDF8] focus:outline-none cursor-pointer"
              >
                <option value="">+ Add pair to watchlist</option>
                {cryptos
                  .filter((c) => !favorites.includes(c.symbol))
                  .map((c) => (
                    <option key={c.symbol} value={c.symbol} className="bg-[#0B0E13]">
                      {c.base}/USDT — {c.name}
                    </option>
                  ))}
              </select>
            </div>

            {watchlistItems.length === 0 ? (
              <div className="py-14 px-5 text-center space-y-2">
                <p className="text-sm text-[#848E9C]">Your spot watchlist is empty.</p>
                <p className="text-xs text-[#6E7785]">
                  Star any crypto pair in the sidebar or pick one from the dropdown above.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                      <th className="py-2.5 px-4 font-medium">Asset</th>
                      <th className="py-2.5 px-3 font-medium">Trend</th>
                      <th className="py-2.5 px-3 font-medium text-right">Price</th>
                      <th className="py-2.5 px-3 font-medium text-right">24h %</th>
                      <th className="py-2.5 px-3 font-medium">Signal</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                    {watchlistItems.map(({ pair: c, chg, tech }) => (
                      <tr key={c.symbol} className="hover:bg-white/[0.025]">
                        <td className="py-3 px-4 font-sans">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => toggleFavorite(c.symbol)}
                              aria-label={`Remove ${c.symbol} from watchlist`}
                              className="text-[#F0B90B] hover:opacity-75 cursor-pointer"
                            >
                              <Star className="w-3.5 h-3.5 fill-[#F0B90B]" />
                            </button>
                            <div>
                              <button
                                type="button"
                                onClick={() => onSelectPair(c.symbol)}
                                className="font-semibold text-[#F8FAFC] hover:text-[#93C5FD] cursor-pointer"
                              >
                                {c.base}/USDT
                              </button>
                              <div className="text-[10px] text-[#6E7785]">{c.name}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <MiniSparkline
                            values={c.candles.map((k) => k.close)}
                            positive={chg >= 0}
                          />
                        </td>
                        <td className="py-3 px-3 text-right text-[#F8FAFC] font-medium">
                          ${formatPrice(c.price, c.decimals)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-medium ${
                            chg >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                          }`}
                        >
                          {formatPct(chg)}
                        </td>
                        <td className="py-3 px-3 font-sans">
                          <span
                            className={`font-medium ${
                              tech.verdict.includes('Buy')
                                ? 'text-[#0ECB81]'
                                : tech.verdict.includes('Sell')
                                  ? 'text-[#F6465D]'
                                  : 'text-[#F0B90B]'
                            }`}
                          >
                            {tech.verdict}
                          </span>
                          <div className="text-[10px] font-mono text-[#6E7785]">
                            RSI {tech.rsi.toFixed(0)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-sans">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setAlertSymbol(c.symbol);
                                setAlertCond('ABOVE');
                                setAlertPrice((c.price * 1.015).toFixed(c.decimals));
                              }}
                              title="Prefill price alert"
                              className="p-1.5 rounded bg-white/[0.05] hover:bg-white/[0.12] text-[#CBD5E1] cursor-pointer"
                            >
                              <Bell className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectPair(c.symbol);
                                onTabChange('planner');
                              }}
                              className="px-2 py-1 text-[11px] rounded bg-white/[0.06] hover:bg-white/[0.13] text-[#F0B90B] cursor-pointer"
                            >
                              Plan
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectPair(c.symbol)}
                              className="px-2.5 py-1 text-[11px] rounded bg-[#162B4D] hover:bg-[#1E3B6B] text-[#DBEAFE] cursor-pointer"
                            >
                              Chart
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Live Price Alerts Engine */}
          <div className="xl:col-span-5 p-5 space-y-5">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#F8FAFC]">
                Live Price Alerts ({activeAlertCount} active)
              </h3>
              <p className="text-xs text-[#848E9C] mt-0.5">
                Checked automatically on every live market tick with toast notification
              </p>
            </div>

            <form onSubmit={handleCreateAlert} className="space-y-3 pb-4 border-b border-white/[0.07] text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Pair</label>
                  <select
                    value={alertSymbol}
                    onChange={(e) => setAlertSymbol(e.target.value)}
                    className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 text-[#EAECEF]"
                  >
                    {cryptos.map((c) => (
                      <option key={c.symbol} value={c.symbol} className="bg-[#0B0E13]">
                        {c.base}/USDT (${formatPrice(c.price, c.decimals)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Condition</label>
                  <select
                    value={alertCond}
                    onChange={(e) => setAlertCond(e.target.value as 'ABOVE' | 'BELOW')}
                    className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 text-[#EAECEF]"
                  >
                    <option value="ABOVE" className="bg-[#0B0E13]">Crosses Above</option>
                    <option value="BELOW" className="bg-[#0B0E13]">Drops Below</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Target Price (USDT)</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={alertPrice}
                    onChange={(e) => setAlertPrice(e.target.value)}
                    placeholder={formatPrice(
                      cryptoMap.get(alertSymbol)?.price ?? pair.price,
                      cryptoMap.get(alertSymbol)?.decimals ?? 2
                    )}
                    className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 font-mono tabular-nums text-[#EAECEF] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Note (optional)</label>
                  <input
                    type="text"
                    value={alertNote}
                    onChange={(e) => setAlertNote(e.target.value)}
                    placeholder="e.g. Support buy zone"
                    className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Create Price Alert
              </button>
            </form>

            {/* Alerts List */}
            <div className="divide-y divide-white/[0.05] max-h-[280px] overflow-y-auto">
              {spotAlerts.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#848E9C]">No alerts configured yet.</div>
              ) : (
                spotAlerts.map((al) => {
                  const meta = cryptoMap.get(al.symbol);
                  const live = meta?.price ?? al.targetPrice;
                  const dist = ((al.targetPrice - live) / Math.max(0.0001, live)) * 100;
                  return (
                    <div key={al.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-mono tabular-nums">
                          <span className="font-sans font-semibold text-[#EAECEF]">
                            {al.symbol.replace('USDT', '/USDT')}
                          </span>
                          <span className={al.condition === 'ABOVE' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                            {al.condition === 'ABOVE' ? '≥' : '≤'} ${formatPrice(al.targetPrice, meta?.decimals ?? 2)}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#848E9C] truncate mt-0.5">
                          <span className={al.status === 'TRIGGERED' ? 'text-[#F0B90B]' : 'text-[#38BDF8]'}>
                            {al.status === 'TRIGGERED' ? 'Triggered' : 'Watching'}
                          </span>
                          {al.status === 'ACTIVE' && ` (${dist >= 0 ? '+' : ''}${dist.toFixed(2)}% away)`}
                          {al.note ? ` · ${al.note}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {al.status === 'TRIGGERED' && (
                          <button
                            type="button"
                            onClick={() => rearmSpotAlert(al.id)}
                            title="Re-arm alert"
                            className="p-1.5 text-[#848E9C] hover:text-[#0ECB81] cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeSpotAlert(al.id)}
                          title="Delete alert"
                          className="p-1.5 text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: PORTFOLIO & SIGNAL TRACKING                                */}
      {/* ================================================================= */}
      {activeTab === 'portfolio' && (
        <div className="divide-y divide-white/[0.07]">
          {/* Spot Portfolio KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 divide-x divide-white/[0.07] font-mono tabular-nums text-xs">
            <div className="p-4">
              <div className="font-sans text-[11px] text-[#848E9C]">Spot Holdings Value</div>
              <div className="mt-1 text-base font-semibold text-[#F8FAFC]">
                {formatMoney(spotPortfolioStats.totalValue, displayCurrency, { hide: hideBalances })}
              </div>
            </div>
            <div className="p-4">
              <div className="font-sans text-[11px] text-[#848E9C]">Cost Basis</div>
              <div className="mt-1 text-base font-semibold text-[#CBD5E1]">
                {formatMoney(spotPortfolioStats.totalCost, displayCurrency, { hide: hideBalances })}
              </div>
            </div>
            <div className="p-4">
              <div className="font-sans text-[11px] text-[#848E9C]">Unrealized PnL</div>
              <div
                className={`mt-1 text-base font-semibold ${
                  spotPortfolioStats.unrealized >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatMoney(spotPortfolioStats.unrealized, displayCurrency, { signed: true, hide: hideBalances })}{' '}
                <span className="text-[11px] font-normal">
                  ({formatPct(spotPortfolioStats.unrealizedPct)})
                </span>
              </div>
            </div>
            <div className="p-4">
              <div className="font-sans text-[11px] text-[#848E9C]">Realized Today</div>
              <div
                className={`mt-1 text-base font-semibold ${
                  spotPortfolioStats.spotRealizedToday >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatMoney(spotPortfolioStats.spotRealizedToday, displayCurrency, {
                  signed: true,
                  hide: hideBalances,
                })}
              </div>
            </div>
            <div className="p-4 col-span-2 lg:col-span-1">
              <div className="font-sans text-[11px] text-[#848E9C]">Signal Hit Rate</div>
              <div className="mt-1 text-base font-semibold text-[#38BDF8]">
                {signalHitRate.total > 0
                  ? `${signalHitRate.pct.toFixed(0)}% (${signalHitRate.hits}/${signalHitRate.total})`
                  : 'Pending'}
              </div>
            </div>
          </div>

          {/* Portfolio Allocation Bar + Holdings Table */}
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#F8FAFC]">
                  Spot Portfolio Allocation ({spotPortfolioStats.rows.length} coins)
                </h3>
                {spotPortfolioStats.best && (
                  <p className="text-xs text-[#848E9C] mt-0.5">
                    Top performer:{' '}
                    <span className="text-[#0ECB81] font-mono">
                      {spotPortfolioStats.best.holding.base} ({formatPct(spotPortfolioStats.best.pnlPct)})
                    </span>
                    {spotPortfolioStats.worst && spotPortfolioStats.rows.length > 1 && (
                      <>
                        {' · '}Lagging:{' '}
                        <span
                          className={
                            spotPortfolioStats.worst.pnlPct >= 0
                              ? 'text-[#CBD5E1] font-mono'
                              : 'text-[#F6465D] font-mono'
                          }
                        >
                          {spotPortfolioStats.worst.holding.base} ({formatPct(spotPortfolioStats.worst.pnlPct)})
                        </span>
                      </>
                    )}
                  </p>
                )}
              </div>
              <span className="text-xs font-mono tabular-nums text-[#848E9C]">
                Free USDT: {formatMoney(metrics.cashUsdt, displayCurrency, { hide: hideBalances })}
              </span>
            </div>

            {spotPortfolioStats.rows.length > 0 && (
              <div className="space-y-2">
                <div className="h-2.5 rounded-sm overflow-hidden flex bg-white/[0.06]">
                  {spotPortfolioStats.rows.map((r) => (
                    <div
                      key={r.holding.symbol}
                      style={{ width: `${Math.max(1.5, r.weightPct)}%`, backgroundColor: r.color }}
                      title={`${r.holding.base}: ${r.weightPct.toFixed(1)}%`}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-[#CBD5E1]">
                  {spotPortfolioStats.rows.map((r) => (
                    <span key={r.holding.symbol} className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-xs" style={{ backgroundColor: r.color }} />
                      <span className="font-sans">{r.holding.base}</span>
                      <span className="text-[#848E9C]">{r.weightPct.toFixed(1)}%</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {spotPortfolioStats.rows.length === 0 ? (
              <div className="py-8 text-center text-sm text-[#848E9C]">
                No spot crypto holdings yet. Place a Buy order above to start building your portfolio.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                      <th className="py-2.5 px-3 font-medium">Asset</th>
                      <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                      <th className="py-2.5 px-3 font-medium text-right">Avg Entry</th>
                      <th className="py-2.5 px-3 font-medium text-right">Live Price</th>
                      <th className="py-2.5 px-3 font-medium text-right">Value / Weight</th>
                      <th className="py-2.5 px-3 font-medium text-right">Unrealized PnL</th>
                      <th className="py-2.5 px-3 font-medium">Signal</th>
                      <th className="py-2.5 px-3 font-medium text-right">Manage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                    {spotPortfolioStats.rows.map((r) => (
                      <tr key={r.holding.symbol} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-3 font-sans">
                          <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-xs shrink-0" style={{ backgroundColor: r.color }} />
                            <div>
                              <button
                                type="button"
                                onClick={() => onSelectPair(r.holding.symbol)}
                                className="font-semibold text-[#F8FAFC] hover:text-[#93C5FD] cursor-pointer"
                              >
                                {r.holding.base}
                              </button>
                              <div className="text-[10px] text-[#6E7785]">{r.holding.name}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right text-[#EAECEF]">
                          {r.holding.quantity.toFixed(4)}
                        </td>
                        <td className="py-3 px-3 text-right text-[#CBD5E1]">
                          ${formatPrice(r.holding.avgEntry, r.dec)}
                        </td>
                        <td className="py-3 px-3 text-right text-[#EAECEF]">
                          ${formatPrice(r.live, r.dec)}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="text-[#EAECEF]">
                            {formatMoney(r.value, displayCurrency, { hide: hideBalances })}
                          </div>
                          <div className="text-[10px] text-[#6E7785]">{r.weightPct.toFixed(1)}%</div>
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className={r.pnl >= 0 ? 'text-[#0ECB81] font-medium' : 'text-[#F6465D] font-medium'}>
                            {formatMoney(r.pnl, displayCurrency, { signed: true, hide: hideBalances })}
                          </div>
                          <div className={`text-[10px] ${r.pnlPct >= 0 ? 'text-[#0ECB81]/80' : 'text-[#F6465D]/80'}`}>
                            {formatPct(r.pnlPct)}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-sans text-[11px]">
                          {r.tech ? (
                            <span
                              className={
                                r.tech.verdict.includes('Buy')
                                  ? 'text-[#0ECB81]'
                                  : r.tech.verdict.includes('Sell')
                                    ? 'text-[#F6465D]'
                                    : 'text-[#848E9C]'
                              }
                            >
                              {r.tech.verdict}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-sans">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                onPrefillOrder({ symbol: r.holding.symbol, side: 'BUY', amount: '500' })
                              }
                              className="px-2 py-1 text-[11px] rounded bg-[#0ECB81]/15 hover:bg-[#0ECB81]/25 text-[#0ECB81] cursor-pointer"
                            >
                              DCA
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                executeSpotOrder({
                                  symbol: r.holding.symbol,
                                  side: 'SELL',
                                  baseQty: r.holding.quantity * 0.5,
                                })
                              }
                              className="px-2 py-1 text-[11px] rounded bg-white/[0.06] hover:bg-white/[0.12] text-[#CBD5E1] cursor-pointer"
                            >
                              50%
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                executeSpotOrder({
                                  symbol: r.holding.symbol,
                                  side: 'SELL',
                                  baseQty: r.holding.quantity,
                                })
                              }
                              className="px-2 py-1 text-[11px] font-medium rounded bg-[#F6465D]/15 hover:bg-[#F6465D]/25 text-[#F6465D] cursor-pointer whitespace-nowrap"
                            >
                              Sell All
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Signal Tracking Journal + Live Discoverable Scanner */}
          <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-white/[0.07]">
            {/* Tracked Signals Performance Journal */}
            <div className="xl:col-span-8 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-[#F8FAFC]">
                    Tracked Signals Performance Journal
                  </h3>
                  <p className="text-xs text-[#848E9C]">
                    Monitors live return from capture price and auto-marks Target Hit or Stopped
                  </p>
                </div>
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06]">
                  {(
                    [
                      { id: 'ALL', label: 'All' },
                      { id: 'ACTIVE', label: 'Active' },
                      { id: 'TARGET_HIT', label: 'Target Hit' },
                      { id: 'STOPPED', label: 'Stopped' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setSignalFilter(f.id)}
                      className={`px-2.5 py-1 text-[11px] rounded-md cursor-pointer whitespace-nowrap ${
                        signalFilter === f.id
                          ? 'bg-white/[0.11] text-[#EAECEF]'
                          : 'text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredTracked.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#848E9C]">
                  No signals in this status. Click &ldquo;Track&rdquo; on any live signal on the right to start monitoring.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-white/[0.06] text-[#6E7785] text-left font-sans">
                        <th className="py-2 px-3 font-medium">Signal</th>
                        <th className="py-2 px-2.5 font-medium text-right">Entry</th>
                        <th className="py-2 px-2.5 font-medium text-right">Live</th>
                        <th className="py-2 px-2.5 font-medium text-right">TP / SL</th>
                        <th className="py-2 px-2.5 font-medium text-right">Return</th>
                        <th className="py-2 px-2.5 font-medium">Status</th>
                        <th className="py-2 px-3 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {filteredTracked.map((sig) => {
                        const meta = cryptoMap.get(sig.symbol);
                        const live = meta?.price ?? sig.entryPrice;
                        const dec = meta?.decimals ?? 2;
                        const isSell = sig.verdict.includes('Sell');
                        const entrySafe = sig.entryPrice > 0 ? sig.entryPrice : 1;
                        const movePct =
                          sig.status === 'TARGET_HIT'
                            ? ((isSell ? sig.entryPrice - sig.targetPrice : sig.targetPrice - sig.entryPrice) /
                                entrySafe) *
                              100
                            : sig.status === 'STOPPED'
                              ? ((isSell ? sig.entryPrice - sig.stopLoss : sig.stopLoss - sig.entryPrice) /
                                  entrySafe) *
                                100
                              : ((isSell ? sig.entryPrice - live : live - sig.entryPrice) / entrySafe) * 100;

                        const progress =
                          sig.status === 'TARGET_HIT'
                            ? 100
                            : sig.status === 'STOPPED'
                              ? 0
                              : Math.min(
                                  100,
                                  Math.max(
                                    0,
                                    ((live - sig.stopLoss) / Math.max(0.00001, sig.targetPrice - sig.stopLoss)) * 100
                                  )
                                );
                        return (
                          <tr key={sig.id} className="hover:bg-white/[0.02]">
                            <td className="py-2.5 px-3 font-sans">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onSelectPair(sig.symbol)}
                                  className="font-semibold text-[#F8FAFC] hover:text-[#93C5FD] cursor-pointer"
                                >
                                  {sig.symbol.replace('USDT', '')}
                                </button>
                                <span
                                  className={`text-[11px] font-medium ${
                                    isSell ? 'text-[#F6465D]' : 'text-[#0ECB81]'
                                  }`}
                                >
                                  {sig.verdict}
                                </span>
                                <span className="text-[10px] text-[#6E7785]">{sig.timeframe}</span>
                              </div>
                              <div className="text-[10px] text-[#848E9C] truncate max-w-[180px]">
                                {sig.pattern}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 text-right text-[#CBD5E1]">
                              {formatPrice(sig.entryPrice, dec)}
                            </td>
                            <td className="py-2.5 px-2.5 text-right text-[#EAECEF]">
                              {formatPrice(live, dec)}
                            </td>
                            <td className="py-2.5 px-2.5 text-right text-[10.5px]">
                              <div className="text-[#0ECB81]">{formatPrice(sig.targetPrice, dec)}</div>
                              <div className="text-[#F6465D]">{formatPrice(sig.stopLoss, dec)}</div>
                            </td>
                            <td
                              className={`py-2.5 px-2.5 text-right font-semibold ${
                                movePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                              }`}
                            >
                              {formatPct(movePct)}
                            </td>
                            <td className="py-2.5 px-2.5 font-sans min-w-[92px]">
                              <div
                                className={`text-[11px] font-medium ${
                                  sig.status === 'TARGET_HIT'
                                    ? 'text-[#0ECB81]'
                                    : sig.status === 'STOPPED'
                                      ? 'text-[#F6465D]'
                                      : 'text-[#38BDF8]'
                                }`}
                              >
                                {sig.status === 'TARGET_HIT'
                                  ? 'Target Hit'
                                  : sig.status === 'STOPPED'
                                    ? 'Stopped'
                                    : 'Active'}
                              </div>
                              <div className="mt-1 h-1 w-16 rounded-sm bg-white/[0.1] overflow-hidden">
                                <div
                                  className={`h-full ${
                                    sig.status === 'STOPPED' ? 'bg-[#F6465D]' : 'bg-[#0ECB81]'
                                  }`}
                                  style={{ width: `${isSell ? 100 - progress : progress}%` }}
                                />
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-sans">
                              <div className="inline-flex items-center gap-1">
                                {sig.status === 'ACTIVE' && !isSell && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onPrefillOrder({
                                        symbol: sig.symbol,
                                        side: 'BUY',
                                        amount: '500',
                                      })
                                    }
                                    className="px-2 py-1 text-[10.5px] font-medium rounded bg-[#0ECB81]/15 hover:bg-[#0ECB81]/25 text-[#0ECB81] cursor-pointer"
                                  >
                                    Buy
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => removeTrackedSignal(sig.id)}
                                  aria-label="Remove tracked signal"
                                  className="p-1 text-[#6E7785] hover:text-[#F6465D] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Live Spot Signal Feed (Quick Track) */}
            <div className="xl:col-span-4 p-5 space-y-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#F8FAFC]">
                  Live Spot Signals
                </h3>
                <p className="text-xs text-[#848E9C]">
                  Auto-detected setups across all {cryptos.length} pairs
                </p>
              </div>
              <div className="divide-y divide-white/[0.05]">
                {liveSpotSignals.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#848E9C]">
                    All pairs currently reading neutral.
                  </div>
                ) : (
                  liveSpotSignals.map((sig) => (
                    <div key={sig.symbol} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-[#F8FAFC]">{sig.base}/USDT</span>
                          <span
                            className={`text-[11px] font-medium ${
                              sig.verdict.includes('Buy') ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                            }`}
                          >
                            {sig.verdict}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#848E9C] truncate">{sig.pattern}</div>
                        <div className="text-[10px] font-mono tabular-nums text-[#6E7785] mt-0.5">
                          TP {formatPrice(sig.target, sig.decimals)} · SL {formatPrice(sig.stop, sig.decimals)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          trackSpotSignal({
                            symbol: sig.symbol,
                            pattern: sig.pattern,
                            verdict: sig.verdict,
                            timeframe: sig.timeframe,
                            entryPrice: sig.entry,
                            targetPrice: sig.target,
                            stopLoss: sig.stop,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-[#162B4D] text-[#EAECEF] text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        + Track
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Recent Spot Order History */}
          {spotHistory.length > 0 && (
            <div className="p-5 space-y-2.5">
              <h4 className="text-xs font-semibold text-[#EAECEF]">Recent Spot Executions</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono tabular-nums">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[#6E7785] text-left font-sans">
                      <th className="py-2 px-3 font-medium">Time</th>
                      <th className="py-2 px-3 font-medium">Pair / Side</th>
                      <th className="py-2 px-3 font-medium text-right">Qty</th>
                      <th className="py-2 px-3 font-medium text-right">Price</th>
                      <th className="py-2 px-3 font-medium text-right">Fee</th>
                      <th className="py-2 px-3 font-medium text-right">Realized PnL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {spotHistory.map((t) => (
                      <tr key={t.id} className="hover:bg-white/[0.02]">
                        <td className="py-2 px-3 text-[#848E9C]">{formatDateTime(t.timestamp)}</td>
                        <td className="py-2 px-3 font-sans">
                          <span className="font-semibold text-[#EAECEF]">{t.symbol}</span>{' '}
                          <span className={t.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                            {t.side}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right text-[#CBD5E1]">{t.quantity}</td>
                        <td className="py-2 px-3 text-right text-[#EAECEF]">
                          ${(t.exitPrice ?? t.entryPrice).toLocaleString()}
                        </td>
                        <td className="py-2 px-3 text-right text-[#848E9C]">${t.fee.toFixed(2)}</td>
                        <td
                          className={`py-2 px-3 text-right font-medium ${
                            t.outcome === 'NEUTRAL'
                              ? 'text-[#6E7785]'
                              : t.realizedPnl >= 0
                                ? 'text-[#0ECB81]'
                                : 'text-[#F6465D]'
                          }`}
                        >
                          {t.outcome === 'NEUTRAL'
                            ? 'Opened'
                            : formatMoney(t.realizedPnl, displayCurrency, { signed: true, hide: hideBalances })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
