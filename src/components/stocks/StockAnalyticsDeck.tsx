import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  BookOpen,
  Building2,
  Check,
  Download,
  Eye,
  Globe2,
  Pencil,
  PieChart as PieChartIcon,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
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
import { Candle, StockAsset, StockSector } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import {
  analyzeCandles,
  computeMACDSeries,
  computeRSI,
  computeTrendAndSupportResistance,
} from '../../utils/indicators';
import {
  KES_PER_USDT,
  downloadCsv,
  formatCompactNumber,
  formatDateTime,
  formatMoney,
  formatPct,
} from '../../utils/format';
import {
  WatchlistEquityNote,
  computeFundamentalScore,
  equityFxToUsd,
  formatEquityPrice,
  formatEquityShortPrice,
  getFundamentalProfile,
  isNseAsset,
  loadWatchlistNotes,
  saveWatchlistNotes,
} from '../../utils/equityFundamentals';
import { FundamentalAnalysisPanel } from './FundamentalAnalysisPanel';

export type StockToolTab = 'markets' | 'fundamentals' | 'technicals' | 'watchlist' | 'portfolio';

export interface StockPivotLevels {
  pivot: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
}

export function computeStockPivots(stock: StockAsset): StockPivotLevels {
  const high = Number.isFinite(stock.high24h) ? stock.high24h : stock.price;
  const low = Number.isFinite(stock.low24h) ? stock.low24h : stock.price;
  const close = Number.isFinite(stock.price) ? stock.price : 0;
  const pivot = (high + low + close) / 3;
  const range = Math.max(0.01, high - low);
  return {
    pivot: Number(pivot.toFixed(2)),
    r1: Number((2 * pivot - low).toFixed(2)),
    r2: Number((pivot + range).toFixed(2)),
    r3: Number((high + 2 * (pivot - low)).toFixed(2)),
    s1: Number((2 * pivot - high).toFixed(2)),
    s2: Number((pivot - range).toFixed(2)),
    s3: Number((low - 2 * (high - pivot)).toFixed(2)),
  };
}

interface StockAnalyticsDeckProps {
  store: TradingStore;
  activeStock: StockAsset;
  visibleStocks: StockAsset[];
  nseEnabled: boolean;
  onToggleNseEnabled: () => void;
  activeTab: StockToolTab;
  onTabChange: (tab: StockToolTab) => void;
  onSelectStock: (symbol: string) => void;
  onPrefillOrder: (params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    orderType: 'MARKET' | 'LIMIT';
    price?: number;
    dollars?: number;
    shares?: number;
  }) => void;
  showPivotsOnChart: boolean;
  onTogglePivotsOnChart: () => void;
  showSwingOnChart: boolean;
  onToggleSwingOnChart: () => void;
  alertDraftSymbol?: string | null;
  onClearAlertDraft?: () => void;
}

type SortKey = 'price' | 'change' | 'volume' | 'dividend' | 'score' | 'beta' | 'upside';
type AssetTypeFilter = 'ALL' | 'US_STOCK' | 'ETF' | 'NSE';
type WatchlistFilter = 'ALL' | 'US' | 'ETF' | 'NSE';
type LevelViewMode = 'SWING' | 'PIVOTS';

const ALL_SECTORS: Array<'All' | StockSector> = [
  'All',
  'Technology',
  'Semiconductors',
  'Consumer',
  'Banking',
  'Telecom',
  'Energy',
  'Fintech',
  'Healthcare',
  'ETF',
];

const ALLOC_COLORS = [
  '#F0B90B',
  '#0ECB81',
  '#38BDF8',
  '#A78BFA',
  '#FB923C',
  '#F472B6',
  '#34D399',
  '#EAB308',
];

const US_BENCHMARKS = ['SPY', 'QQQ', 'IWM', 'IBIT'];
const NSE_LEADERS = ['SCOM', 'EQTY', 'KCB', 'EABL', 'SCBK'];
const US_CORE_PACK = ['NVDA', 'AAPL', 'MSFT', 'SPY', 'QQQ', 'SCHD'];
const NSE_CORE_PACK = ['SCOM', 'EQTY', 'KCB', 'EABL'];

const MiniSparkline: React.FC<{ values: number[]; positive: boolean }> = ({ values, positive }) => {
  const safeVals = values.filter((v) => Number.isFinite(v));
  if (safeVals.length < 2) return null;
  const w = 78;
  const h = 24;
  const min = Math.min(...safeVals);
  const max = Math.max(...safeVals);
  const span = Math.max(0.0001, max - min);
  const pts = safeVals
    .map((v, i) => {
      const x = (i / (safeVals.length - 1)) * w;
      const y = h - 2 - ((v - min) / span) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible shrink-0">
      <polyline
        fill="none"
        stroke={positive ? '#0ECB81' : '#F6465D'}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={pts}
      />
    </svg>
  );
};

function aggregateCandles(candles: Candle[], groupSize: number): Candle[] {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  if (groupSize <= 1) return candles;
  const out: Candle[] = [];
  for (let i = 0; i < candles.length; i += groupSize) {
    const chunk = candles.slice(i, i + groupSize);
    if (chunk.length === 0) continue;
    const first = chunk[0];
    const last = chunk[chunk.length - 1];
    let high = -Infinity;
    let low = Infinity;
    let volume = 0;
    for (const c of chunk) {
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
      volume += c.volume;
    }
    out.push({
      time: first.time,
      label: last.label,
      open: first.open,
      high: Number.isFinite(high) ? high : last.high,
      low: Number.isFinite(low) ? low : last.low,
      close: last.close,
      volume,
    });
  }
  return out;
}

function getGradeBadgeClass(grade: string): string {
  if (grade === 'A+' || grade === 'A') {
    return 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30';
  }
  if (grade === 'B+' || grade === 'B') {
    return 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30';
  }
  if (grade === 'C+' || grade === 'C') {
    return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30';
  }
  return 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30';
}

function getVerdictBadgeClass(verdict: string): string {
  if (verdict === 'Strong Buy') return 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30';
  if (verdict === 'Buy') return 'bg-[#0ECB81]/10 text-[#34D399] border-[#0ECB81]/25';
  if (verdict === 'Strong Sell') return 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30';
  if (verdict === 'Sell') return 'bg-[#F6465D]/10 text-[#FB7185] border-[#F6465D]/25';
  return 'bg-white/[0.04] text-[#9CA3AF] border-white/[0.08]';
}

function getDayChangePct(s: StockAsset): number {
  const open = s.open24h > 0 ? s.open24h : s.price;
  if (!Number.isFinite(open) || open <= 0) return 0;
  return ((s.price - open) / open) * 100;
}

function getUpsidePct(s: StockAsset): number {
  if (!Number.isFinite(s.price) || s.price <= 0) return 0;
  return ((s.analystTarget - s.price) / s.price) * 100;
}

export const StockAnalyticsDeck: React.FC<StockAnalyticsDeckProps> = ({
  store,
  activeStock,
  visibleStocks,
  nseEnabled,
  onToggleNseEnabled,
  activeTab,
  onTabChange,
  onSelectStock,
  onPrefillOrder,
  showPivotsOnChart,
  onTogglePivotsOnChart,
  showSwingOnChart,
  onToggleSwingOnChart,
  alertDraftSymbol,
  onClearAlertDraft,
}) => {
  const {
    stocks,
    stockMap,
    stockHoldings,
    stockAlerts,
    tradeHistory,
    favorites,
    toggleFavorite,
    addStockAlert,
    removeStockAlert,
    rearmStockAlert,
    executeStockOrder,
    displayCurrency,
    hideBalances,
  } = store;

  // Screener state
  const [assetFilter, setAssetFilter] = useState<AssetTypeFilter>('ALL');
  const [sectorFilter, setSectorFilter] = useState<'All' | StockSector>('All');
  const [screenerSearch, setScreenerSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('change');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Technicals state
  const [levelMode, setLevelMode] = useState<LevelViewMode>('SWING');

  // Watchlist & Thesis Notes state
  const [watchlistFilter, setWatchlistFilter] = useState<WatchlistFilter>('ALL');
  const [addWatchSymbol, setAddWatchSymbol] = useState('');
  const [watchlistNotes, setWatchlistNotes] = useState<Record<string, WatchlistEquityNote>>(() =>
    loadWatchlistNotes()
  );
  const [editingNoteSymbol, setEditingNoteSymbol] = useState<string | null>(null);
  const [noteTargetDraft, setNoteTargetDraft] = useState('');
  const [noteThesisDraft, setNoteThesisDraft] = useState('');

  // Alert creation form state
  const [alertSymbol, setAlertSymbol] = useState(activeStock.symbol);
  const [alertCondition, setAlertCondition] = useState<'ABOVE' | 'BELOW'>('ABOVE');
  const [alertPriceInput, setAlertPriceInput] = useState(
    (activeStock.price * 1.03).toFixed(2)
  );
  const [alertNoteInput, setAlertNoteInput] = useState('');

  // Reset NSE filter when NSE market is turned off
  useEffect(() => {
    if (!nseEnabled && assetFilter === 'NSE') {
      setAssetFilter('ALL');
    }
    if (!nseEnabled && watchlistFilter === 'NSE') {
      setWatchlistFilter('ALL');
    }
  }, [nseEnabled, assetFilter, watchlistFilter]);

  // Sync draft alert symbol when triggered from header Bell button
  useEffect(() => {
    if (!alertDraftSymbol) return;
    const found = stockMap.get(alertDraftSymbol);
    if (found) {
      setAlertSymbol(found.symbol);
      setAlertCondition('ABOVE');
      setAlertPriceInput((found.price * 1.03).toFixed(2));
    }
    onClearAlertDraft?.();
  }, [alertDraftSymbol, stockMap, onClearAlertDraft]);

  // Counts
  const usStockCount = useMemo(
    () => visibleStocks.filter((s) => !isNseAsset(s) && s.assetType === 'STOCK').length,
    [visibleStocks]
  );
  const etfCount = useMemo(
    () => visibleStocks.filter((s) => s.assetType === 'ETF').length,
    [visibleStocks]
  );
  const nseCount = useMemo(
    () => visibleStocks.filter((s) => isNseAsset(s)).length,
    [visibleStocks]
  );

  // Fundamental score map (memoized across visibleStocks)
  const scoreMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeFundamentalScore>>();
    for (const s of stocks) {
      map.set(s.symbol, computeFundamentalScore(s, getFundamentalProfile(s)));
    }
    return map;
  }, [stocks]);

  // =========================================================================
  // TAB 1: SCREENER DATA
  // =========================================================================
  const filteredScreener = useMemo(() => {
    const q = screenerSearch.trim().toLowerCase();
    const list = visibleStocks.filter((s) => {
      const nse = isNseAsset(s);
      if (assetFilter === 'US_STOCK' && (nse || s.assetType !== 'STOCK')) return false;
      if (assetFilter === 'ETF' && s.assetType !== 'ETF') return false;
      if (assetFilter === 'NSE' && !nse) return false;
      if (sectorFilter !== 'All' && s.sector !== sectorFilter) return false;
      if (!q) return true;
      return (
        s.symbol.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.sector.toLowerCase().includes(q) ||
        s.exchange.toLowerCase().includes(q)
      );
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortKey) {
        case 'price':
          return (a.price * equityFxToUsd(a) - b.price * equityFxToUsd(b)) * mult;
        case 'change':
          return (getDayChangePct(a) - getDayChangePct(b)) * mult;
        case 'volume':
          return (a.volume24h - b.volume24h) * mult;
        case 'dividend':
          return (a.dividendYield - b.dividendYield) * mult;
        case 'score':
          return ((scoreMap.get(a.symbol)?.total ?? 0) - (scoreMap.get(b.symbol)?.total ?? 0)) * mult;
        case 'beta':
          return (a.beta - b.beta) * mult;
        case 'upside':
          return (getUpsidePct(a) - getUpsidePct(b)) * mult;
        default:
          return 0;
      }
    });
  }, [visibleStocks, assetFilter, sectorFilter, screenerSearch, sortKey, sortDir, scoreMap]);

  const screenerStats = useMemo(() => {
    if (filteredScreener.length === 0) {
      return { avgChange: 0, leader: null as StockAsset | null, laggard: null as StockAsset | null };
    }
    let sum = 0;
    let leader = filteredScreener[0];
    let laggard = filteredScreener[0];
    let bestPct = getDayChangePct(leader);
    let worstPct = bestPct;
    for (const s of filteredScreener) {
      const pct = getDayChangePct(s);
      sum += pct;
      if (pct > bestPct) {
        bestPct = pct;
        leader = s;
      }
      if (pct < worstPct) {
        worstPct = pct;
        laggard = s;
      }
    }
    return {
      avgChange: sum / filteredScreener.length,
      leader,
      laggard,
    };
  }, [filteredScreener]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const handleExportScreenerCsv = () => {
    const headers = [
      'Symbol',
      'Name',
      'Market',
      'Exchange',
      'Type',
      'Sector',
      'Currency',
      'Price',
      'USD Equiv',
      '24h Change %',
      '52W Low',
      '52W High',
      'Volume',
      'Market Cap / Exp',
      'Div Yield %',
      'Score',
      'Grade',
      'Beta',
      '12M Target',
      'Upside %',
    ];
    const rows = filteredScreener.map((s) => {
      const sc = scoreMap.get(s.symbol);
      const cur = isNseAsset(s) ? 'KES' : 'USD';
      return [
        s.symbol,
        s.name,
        isNseAsset(s) ? 'NSE Kenya' : 'US',
        s.exchange,
        s.assetType,
        s.sector,
        cur,
        s.price.toFixed(2),
        (s.price * equityFxToUsd(s)).toFixed(4),
        getDayChangePct(s).toFixed(2),
        s.low52w.toFixed(2),
        s.high52w.toFixed(2),
        Math.round(s.volume24h),
        s.assetType === 'ETF' ? s.expenseRatio ?? s.marketCap : s.marketCap,
        s.dividendYield.toFixed(2),
        sc?.total ?? '',
        sc?.grade ?? '',
        s.beta.toFixed(2),
        s.analystTarget.toFixed(2),
        getUpsidePct(s).toFixed(2),
      ];
    });
    downloadCsv('equities-screener.csv', headers, rows);
  };

  // =========================================================================
  // TAB 3: TECHNICALS & MARKET BREADTH DATA
  // =========================================================================
  const benchmarkRows = useMemo(
    () => US_BENCHMARKS.map((sym) => stockMap.get(sym)).filter((x): x is StockAsset => Boolean(x)),
    [stockMap]
  );

  const nseLeaderRows = useMemo(
    () =>
      nseEnabled
        ? NSE_LEADERS.map((sym) => stockMap.get(sym)).filter((x): x is StockAsset => Boolean(x))
        : [],
    [nseEnabled, stockMap]
  );

  const marketBreadth = useMemo(() => {
    let adv = 0;
    let dec = 0;
    let flat = 0;
    for (const s of visibleStocks) {
      const pct = getDayChangePct(s);
      if (pct > 0.05) adv++;
      else if (pct < -0.05) dec++;
      else flat++;
    }
    const total = Math.max(1, visibleStocks.length);
    return {
      adv,
      dec,
      flat,
      advPct: (adv / total) * 100,
      decPct: (dec / total) * 100,
      flatPct: (flat / total) * 100,
    };
  }, [visibleStocks]);

  const trendSr = useMemo(
    () =>
      computeTrendAndSupportResistance(
        activeStock.candles,
        activeStock.price,
        activeStock.high24h,
        activeStock.low24h
      ),
    [activeStock.candles, activeStock.price, activeStock.high24h, activeStock.low24h]
  );

  const pivots = useMemo(() => computeStockPivots(activeStock), [activeStock]);

  const rsiSeries = useMemo(() => {
    const candles = activeStock.candles;
    if (candles.length < 4) return [];
    const closes = candles.map((c) => c.close);
    const sliceCount = Math.min(36, candles.length);
    const startIdx = candles.length - sliceCount;
    const out: Array<{ label: string; rsi: number }> = [];
    for (let i = startIdx; i < candles.length; i++) {
      const sub = closes.slice(0, i + 1);
      const val = sub.length > 14 ? computeRSI(sub, 14) : computeRSI(sub, Math.max(2, sub.length - 1));
      out.push({
        label: candles[i].label,
        rsi: Number(val.toFixed(1)),
      });
    }
    return out;
  }, [activeStock.candles]);

  const macdChartData = useMemo(() => {
    const candles = activeStock.candles;
    if (candles.length < 4) return [];
    const closes = candles.map((c) => c.close);
    const { macdLine, signalLine, histogram } = computeMACDSeries(closes);
    const sliceCount = Math.min(36, candles.length);
    const startIdx = candles.length - sliceCount;
    return candles.slice(startIdx).map((c, offset) => {
      const idx = startIdx + offset;
      return {
        label: c.label,
        macd: Number((macdLine[idx] ?? 0).toFixed(3)),
        signal: Number((signalLine[idx] ?? 0).toFixed(3)),
        hist: Number((histogram[idx] ?? 0).toFixed(3)),
      };
    });
  }, [activeStock.candles]);

  const mtfSignals = useMemo(() => {
    const base = activeStock.candles;
    const specs: Array<{ tf: string; candles: Candle[] }> = [
      { tf: '15m', candles: base.slice(-24) },
      { tf: '1H', candles: base },
      { tf: '4H', candles: aggregateCandles(base, 2) },
      { tf: '1D', candles: aggregateCandles(base, 4) },
    ];
    return specs.map(({ tf, candles }) => {
      const summary = analyzeCandles(candles.length >= 2 ? candles : base);
      return { tf, ...summary };
    });
  }, [activeStock.candles]);

  const sectorPerfData = useMemo(() => {
    const grouped = new Map<string, { sum: number; count: number }>();
    for (const s of visibleStocks) {
      const cur = grouped.get(s.sector) ?? { sum: 0, count: 0 };
      cur.sum += getDayChangePct(s);
      cur.count += 1;
      grouped.set(s.sector, cur);
    }
    return Array.from(grouped.entries())
      .map(([sector, { sum, count }]) => ({
        sector,
        avgPct: Number((sum / Math.max(1, count)).toFixed(2)),
        count,
      }))
      .sort((a, b) => b.avgPct - a.avgPct);
  }, [visibleStocks]);

  // =========================================================================
  // TAB 4: WATCHLIST & ALERTS DATA
  // =========================================================================
  const starredStocks = useMemo(
    () => visibleStocks.filter((s) => favorites.includes(s.symbol)),
    [visibleStocks, favorites]
  );

  const filteredWatchlist = useMemo(() => {
    return starredStocks.filter((s) => {
      const nse = isNseAsset(s);
      if (watchlistFilter === 'US' && (nse || s.assetType !== 'STOCK')) return false;
      if (watchlistFilter === 'ETF' && s.assetType !== 'ETF') return false;
      if (watchlistFilter === 'NSE' && !nse) return false;
      return true;
    });
  }, [starredStocks, watchlistFilter]);

  const unstarredStocks = useMemo(
    () => visibleStocks.filter((s) => !favorites.includes(s.symbol)),
    [visibleStocks, favorites]
  );

  const alertTargetStock = useMemo(
    () => stockMap.get(alertSymbol) ?? activeStock,
    [stockMap, alertSymbol, activeStock]
  );

  const handleOpenNoteEditor = (sym: string) => {
    const existing = watchlistNotes[sym];
    setEditingNoteSymbol(sym);
    setNoteTargetDraft(existing?.targetEntry ? String(existing.targetEntry) : '');
    setNoteThesisDraft(existing?.thesis ?? '');
  };

  const handleSaveNote = (sym: string) => {
    const parsed = parseFloat(noteTargetDraft);
    const trimmed = noteThesisDraft.trim().slice(0, 180);
    setWatchlistNotes((prev) => {
      const next = { ...prev };
      if (!trimmed && (!Number.isFinite(parsed) || parsed <= 0)) {
        delete next[sym];
      } else {
        next[sym] = {
          symbol: sym,
          targetEntry: Number.isFinite(parsed) && parsed > 0 ? Number(parsed.toFixed(2)) : undefined,
          thesis: trimmed,
          updatedAt: Date.now(),
        };
      }
      saveWatchlistNotes(next);
      return next;
    });
    setEditingNoteSymbol(null);
  };

  const handleAddPack = (symbols: string[]) => {
    for (const sym of symbols) {
      if (stockMap.has(sym) && !favorites.includes(sym)) {
        toggleFavorite(sym);
      }
    }
  };

  const handleCreateAlert = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseFloat(alertPriceInput);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    addStockAlert({
      symbol: alertTargetStock.symbol,
      condition: alertCondition,
      targetPrice: parsed,
      note: alertNoteInput.trim() || undefined,
    });
    setAlertNoteInput('');
  };

  // =========================================================================
  // TAB 5: PORTFOLIO & DIVIDEND TRACKER DATA (FX-NORMALIZED USD)
  // =========================================================================
  const portfolioData = useMemo(() => {
    let totalValueUsd = 0;
    let totalCostUsd = 0;
    let estAnnualDivUsd = 0;
    let weightedBetaNum = 0;
    let usStockValUsd = 0;
    let etfValUsd = 0;
    let nseValUsd = 0;
    const sectorValMap = new Map<string, number>();

    const rows = stockHoldings.map((h) => {
      const meta = stockMap.get(h.symbol);
      const live = meta?.price ?? h.avgEntry;
      const fx = equityFxToUsd(meta);
      const valueUsd = h.quantity * live * fx;
      const costUsd = h.quantity * h.avgEntry * fx;
      const pnlUsd = valueUsd - costUsd;
      const pnlPct = costUsd > 0 ? (pnlUsd / costUsd) * 100 : 0;
      const divYield = meta?.dividendYield ?? 0;
      const estDivUsd = valueUsd * (divYield / 100);
      const nse = isNseAsset(meta);
      const sector = meta?.sector ?? 'Technology';
      const beta = meta?.beta ?? 1;
      const profile = meta ? getFundamentalProfile(meta) : null;
      const tech = meta ? analyzeCandles(meta.candles) : null;

      totalValueUsd += valueUsd;
      totalCostUsd += costUsd;
      estAnnualDivUsd += estDivUsd;
      weightedBetaNum += valueUsd * beta;

      if (nse) nseValUsd += valueUsd;
      else if (meta?.assetType === 'ETF') etfValUsd += valueUsd;
      else usStockValUsd += valueUsd;

      sectorValMap.set(sector, (sectorValMap.get(sector) ?? 0) + valueUsd);

      return {
        holding: h,
        meta,
        live,
        fx,
        isNse: nse,
        valueUsd,
        costUsd,
        pnlUsd,
        pnlPct,
        divYield,
        estDivUsd,
        divFrequency: profile?.dividendFrequency ?? 'None',
        verdict: tech?.verdict ?? 'Neutral',
      };
    });

    const sortedRows = [...rows].sort((a, b) => b.valueUsd - a.valueUsd);
    const safeTotal = totalValueUsd > 0 ? totalValueUsd : 1;
    const rowsWithWeight = sortedRows.map((r, idx) => ({
      ...r,
      weightPct: totalValueUsd > 0 ? (r.valueUsd / totalValueUsd) * 100 : 0,
      color: ALLOC_COLORS[idx % ALLOC_COLORS.length],
    }));

    const topHoldingWeight = rowsWithWeight[0]?.weightPct ?? 0;
    const topHoldingSymbol = rowsWithWeight[0]?.holding.symbol ?? '';

    const sectorWeights = Array.from(sectorValMap.entries())
      .map(([sector, val]) => ({
        sector,
        valueUsd: val,
        weightPct: totalValueUsd > 0 ? Number(((val / safeTotal) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.weightPct - a.weightPct);

    const unrealizedUsd = totalValueUsd - totalCostUsd;
    const unrealizedPct = totalCostUsd > 0 ? (unrealizedUsd / totalCostUsd) * 100 : 0;
    const weightedYieldPct = totalValueUsd > 0 ? (estAnnualDivUsd / totalValueUsd) * 100 : 0;
    const portfolioBeta = totalValueUsd > 0 ? weightedBetaNum / totalValueUsd : 0;

    return {
      rows: rowsWithWeight,
      totalValueUsd,
      totalCostUsd,
      unrealizedUsd,
      unrealizedPct,
      estAnnualDivUsd,
      weightedYieldPct,
      portfolioBeta,
      usStockSplitPct: totalValueUsd > 0 ? (usStockValUsd / totalValueUsd) * 100 : 0,
      etfSplitPct: totalValueUsd > 0 ? (etfValUsd / totalValueUsd) * 100 : 0,
      nseSplitPct: totalValueUsd > 0 ? (nseValUsd / totalValueUsd) * 100 : 0,
      sectorWeights,
      topHoldingWeight,
      topHoldingSymbol,
    };
  }, [stockHoldings, stockMap]);

  const equityTrades = useMemo(
    () => tradeHistory.filter((t) => t.category === 'STOCKS'),
    [tradeHistory]
  );

  const realizedTodayUsd = useMemo(
    () => equityTrades.filter((t) => t.isToday).reduce((acc, t) => acc + t.realizedPnl, 0),
    [equityTrades]
  );

  const dividendPayers = useMemo(
    () =>
      portfolioData.rows
        .filter((r) => r.estDivUsd > 0)
        .sort((a, b) => b.estDivUsd - a.estDivUsd)
        .slice(0, 6),
    [portfolioData.rows]
  );

  // Portfolio vs SPY normalized intraday curve (FX-normalized USD!)
  const benchmarkCompareSeries = useMemo(() => {
    const spy = stockMap.get('SPY');
    if (!spy || spy.candles.length < 2) return [];
    const items = stockHoldings
      .map((h) => ({ qty: h.quantity, asset: stockMap.get(h.symbol) }))
      .filter((x): x is { qty: number; asset: StockAsset } => Boolean(x.asset && x.asset.candles.length >= 2));

    const len = spy.candles.length;
    const sampleCount = Math.min(32, len);
    const startIdx = len - sampleCount;
    const spyBase = spy.candles[startIdx]?.close || spy.price || 1;

    const getPortUsdAt = (spyIdx: number): number => {
      if (items.length === 0) return 0;
      let sum = 0;
      for (const item of items) {
        const cArr = item.asset.candles;
        const mappedIdx = Math.min(
          cArr.length - 1,
          Math.max(0, cArr.length - (len - spyIdx))
        );
        const close = cArr[mappedIdx]?.close ?? item.asset.price;
        sum += item.qty * close * equityFxToUsd(item.asset);
      }
      return sum;
    };

    const portBase = getPortUsdAt(startIdx);
    const out: Array<{ label: string; portfolioPct: number; spyPct: number }> = [];
    for (let i = startIdx; i < len; i++) {
      const spyClose = spy.candles[i]?.close ?? spyBase;
      const portVal = getPortUsdAt(i);
      out.push({
        label: spy.candles[i].label,
        portfolioPct:
          portBase > 0 ? Number((((portVal - portBase) / portBase) * 100).toFixed(2)) : 0,
        spyPct: spyBase > 0 ? Number((((spyClose - spyBase) / spyBase) * 100).toFixed(2)) : 0,
      });
    }
    return out;
  }, [stockHoldings, stockMap]);

  const handleExportPortfolioCsv = () => {
    const headers = [
      'Symbol',
      'Name',
      'Market',
      'Currency',
      'Shares',
      'Avg Cost (Native)',
      'Live Price (Native)',
      'FX to USD',
      'Value (USD)',
      'Weight %',
      'Cost (USD)',
      'Unrealized P&L (USD)',
      'P&L %',
      'Div Yield %',
      'Est. Annual Div (USD)',
      'Signal',
    ];
    const rows = portfolioData.rows.map((r) => [
      r.holding.symbol,
      r.holding.name,
      r.isNse ? 'NSE Kenya' : 'US',
      r.isNse ? 'KES' : 'USD',
      r.isNse ? Math.round(r.holding.quantity) : Number(r.holding.quantity.toFixed(4)),
      r.holding.avgEntry.toFixed(2),
      r.live.toFixed(2),
      r.fx.toFixed(6),
      r.valueUsd.toFixed(2),
      r.weightPct.toFixed(2),
      r.costUsd.toFixed(2),
      r.pnlUsd.toFixed(2),
      r.pnlPct.toFixed(2),
      r.divYield.toFixed(2),
      r.estDivUsd.toFixed(2),
      r.verdict,
    ]);
    downloadCsv('equities-portfolio.csv', headers, rows);
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="w-3 h-3 text-[#4B5563]" />;
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 text-[#F0B90B]" />
    ) : (
      <ArrowUp className="w-3 h-3 text-[#F0B90B]" />
    );
  };

  const activeAlertsCount = stockAlerts.filter((a) => a.status === 'ACTIVE').length;

  const tabs: Array<{ id: StockToolTab; label: string; icon: React.ReactNode }> = [
    {
      id: 'markets',
      label: `Markets (${visibleStocks.length})`,
      icon: <Building2 className="w-3.5 h-3.5" />,
    },
    {
      id: 'fundamentals',
      label: 'Fundamentals',
      icon: <BookOpen className="w-3.5 h-3.5" />,
    },
    {
      id: 'technicals',
      label: 'Technicals & S/R',
      icon: <Activity className="w-3.5 h-3.5" />,
    },
    {
      id: 'watchlist',
      label: `Watchlist & Alerts (${starredStocks.length})`,
      icon: <Eye className="w-3.5 h-3.5" />,
    },
    {
      id: 'portfolio',
      label: `Portfolio (${stockHoldings.length})`,
      icon: <PieChartIcon className="w-3.5 h-3.5" />,
    },
  ];

  const activeRsi = rsiSeries[rsiSeries.length - 1]?.rsi ?? 50;
  const activeMacd = macdChartData[macdChartData.length - 1] ?? { macd: 0, signal: 0, hist: 0 };

  return (
    <div className="bg-[#0B0E13] border border-white/[0.07] rounded-xl overflow-hidden">
      {/* Segmented 5-Pillar Tab Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 sm:px-4 py-2.5 border-b border-white/[0.07] bg-[#06070A]/70">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer border ${
                  isActive
                    ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/35'
                    : 'bg-transparent text-[#848E9C] border-transparent hover:text-[#EAECEF] hover:bg-white/[0.04]'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[11px]">
          <span className="text-[#848E9C] hidden md:inline">Active:</span>
          <span className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] font-mono text-[#EAECEF]">
            {activeStock.symbol} · {formatEquityPrice(activeStock.price, activeStock)}
          </span>
          {activeAlertsCount > 0 && (
            <button
              type="button"
              onClick={() => onTabChange('watchlist')}
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#F0B90B]/10 border border-[#F0B90B]/25 text-[#F0B90B] font-mono cursor-pointer hover:bg-[#F0B90B]/20"
            >
              <Bell className="w-3 h-3" />
              {activeAlertsCount}
            </button>
          )}
        </div>
      </div>

      {/* =================================================================== */}
      {/* TAB 1: MARKETS SCREENER (US STOCKS, ETFS & OPTIONAL NSE KENYA)      */}
      {/* =================================================================== */}
      {activeTab === 'markets' && (
        <div className="p-3 sm:p-4 space-y-3">
          {/* Controls bar */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: `All (${visibleStocks.length})` },
                  { id: 'US_STOCK', label: `US Stocks (${usStockCount})` },
                  { id: 'ETF', label: `ETFs (${etfCount})` },
                ] as Array<{ id: AssetTypeFilter; label: string }>
              ).map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => setAssetFilter(btn.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                    assetFilter === btn.id
                      ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40'
                      : 'bg-[#06070A] text-[#848E9C] border-white/[0.07] hover:text-[#EAECEF]'
                  }`}
                >
                  {btn.label}
                </button>
              ))}

              {nseEnabled ? (
                <button
                  type="button"
                  onClick={() => setAssetFilter('NSE')}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                    assetFilter === 'NSE'
                      ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/40'
                      : 'bg-[#06070A] text-[#0ECB81]/80 border-[#0ECB81]/25 hover:bg-[#0ECB81]/10'
                  }`}
                >
                  <Globe2 className="w-3.5 h-3.5" />
                  <span>NSE Kenya ({nseCount})</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onToggleNseEnabled}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-dashed border-[#0ECB81]/35 text-[#0ECB81] bg-[#0ECB81]/[0.04] hover:bg-[#0ECB81]/10 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Enable NSE Market</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={screenerSearch}
                  onChange={(e) => setScreenerSearch(e.target.value)}
                  placeholder="Search ticker, sector, NSE..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#EAECEF] placeholder:text-[#4B5563] focus:outline-none focus:border-[#F0B90B]/50"
                />
              </div>
              <button
                type="button"
                onClick={handleExportScreenerCsv}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#CBD5E1] hover:text-[#EAECEF] hover:border-white/[0.18] transition-colors cursor-pointer shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Export CSV</span>
              </button>
            </div>
          </div>

          {/* Sector Filter Bar */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {ALL_SECTORS.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setSectorFilter(sec)}
                className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                  sectorFilter === sec
                    ? 'bg-white/[0.1] text-[#EAECEF] border-white/[0.22]'
                    : 'bg-transparent text-[#848E9C] border-white/[0.05] hover:text-[#CBD5E1] hover:bg-white/[0.03]'
                }`}
              >
                {sec}
              </button>
            ))}
          </div>

          {/* Optional NSE Kenya Info Banner */}
          {assetFilter === 'NSE' && nseEnabled && (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 py-2 rounded-lg bg-[#0ECB81]/[0.06] border border-[#0ECB81]/25 text-xs">
              <div className="flex items-start sm:items-center gap-2 text-[#CBD5E1]">
                <Globe2 className="w-4 h-4 text-[#0ECB81] shrink-0 mt-0.5 sm:mt-0" />
                <span>
                  <span className="font-semibold text-[#0ECB81]">Nairobi Securities Exchange (Optional Add-On)</span>
                  {' — '}Quoted natively in Kenyan Shillings (KSh). Portfolio valuation &amp; Financial Management ledger settle automatically at{' '}
                  <span className="font-mono text-[#EAECEF]">1 USD = KSh {KES_PER_USDT.toFixed(2)}</span>.
                </span>
              </div>
              <button
                type="button"
                onClick={onToggleNseEnabled}
                className="text-[11px] text-[#848E9C] hover:text-[#EAECEF] underline underline-offset-2 shrink-0 cursor-pointer self-start sm:self-center"
              >
                Hide NSE Market
              </button>
            </div>
          )}

          {/* Screener Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#06070A] border border-white/[0.06] text-[11px] font-mono tabular-nums">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#848E9C]">
              <span>
                Showing <strong className="text-[#EAECEF]">{filteredScreener.length}</strong> instruments
              </span>
              <span>
                Avg 24h:{' '}
                <strong
                  className={screenerStats.avgChange >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}
                >
                  {formatPct(screenerStats.avgChange)}
                </strong>
              </span>
              {screenerStats.leader && (
                <span>
                  Leader:{' '}
                  <button
                    type="button"
                    onClick={() => onSelectStock(screenerStats.leader!.symbol)}
                    className="text-[#0ECB81] hover:underline cursor-pointer"
                  >
                    {screenerStats.leader.symbol} {formatPct(getDayChangePct(screenerStats.leader))}
                  </button>
                </span>
              )}
              {screenerStats.laggard && (
                <span>
                  Laggard:{' '}
                  <button
                    type="button"
                    onClick={() => onSelectStock(screenerStats.laggard!.symbol)}
                    className="text-[#F6465D] hover:underline cursor-pointer"
                  >
                    {screenerStats.laggard.symbol} {formatPct(getDayChangePct(screenerStats.laggard))}
                  </button>
                </span>
              )}
            </div>
            <span className="text-[#6B7280] font-sans">
              Price sort normalized to USD
            </span>
          </div>

          {/* Sortable Screener Table */}
          <div className="overflow-x-auto border border-white/[0.06] rounded-lg">
            <table className="w-full min-w-[920px] text-left border-collapse">
              <thead>
                <tr className="bg-[#06070A] border-b border-white/[0.06] text-[10px] uppercase tracking-wider text-[#6B7280]">
                  <th className="py-2.5 px-3 font-medium">Instrument</th>
                  <th className="py-2.5 px-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('price')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      Price {renderSortIcon('price')}
                    </button>
                  </th>
                  <th className="py-2.5 px-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('change')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      24h {renderSortIcon('change')}
                    </button>
                  </th>
                  <th className="py-2.5 px-2 font-medium text-center">52W Range</th>
                  <th className="py-2.5 px-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('volume')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      Volume {renderSortIcon('volume')}
                    </button>
                  </th>
                  <th className="py-2.5 px-2 font-medium text-right">Cap / Exp.</th>
                  <th className="py-2.5 px-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('dividend')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      Div % {renderSortIcon('dividend')}
                    </button>
                  </th>
                  <th className="py-2.5 px-2 font-medium text-center">
                    <button
                      type="button"
                      onClick={() => handleSort('score')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      Grade {renderSortIcon('score')}
                    </button>
                  </th>
                  <th className="py-2.5 px-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('beta')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      Beta {renderSortIcon('beta')}
                    </button>
                  </th>
                  <th className="py-2.5 px-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('upside')}
                      className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                    >
                      12M Target {renderSortIcon('upside')}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04] text-xs">
                {filteredScreener.map((s) => {
                  const pct = getDayChangePct(s);
                  const upside = getUpsidePct(s);
                  const nse = isNseAsset(s);
                  const starred = favorites.includes(s.symbol);
                  const isSelected = s.symbol === activeStock.symbol;
                  const rangeSpan = Math.max(0.01, s.high52w - s.low52w);
                  const rangePos = Math.min(100, Math.max(0, ((s.price - s.low52w) / rangeSpan) * 100));
                  const sc = scoreMap.get(s.symbol);

                  return (
                    <tr
                      key={s.symbol}
                      className={`transition-colors ${
                        isSelected ? 'bg-[#F0B90B]/[0.06]' : 'hover:bg-white/[0.025]'
                      }`}
                    >
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleFavorite(s.symbol)}
                            aria-label={`Toggle ${s.symbol} watchlist`}
                            className="text-[#4B5563] hover:text-[#F0B90B] cursor-pointer shrink-0"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                starred ? 'fill-[#F0B90B] text-[#F0B90B]' : ''
                              }`}
                            />
                          </button>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onSelectStock(s.symbol)}
                                className="font-semibold text-[#EAECEF] hover:text-[#F0B90B] cursor-pointer font-mono"
                              >
                                {s.symbol}
                              </button>
                              {nse ? (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-[#0ECB81]/15 text-[#0ECB81] border border-[#0ECB81]/30">
                                  NSE
                                </span>
                              ) : s.assetType === 'ETF' ? (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-[#F0B90B]/15 text-[#F0B90B] border border-[#F0B90B]/30">
                                  ETF
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-medium bg-white/[0.05] text-[#848E9C] border border-white/[0.08]">
                                  {s.exchange}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-[#6B7280] truncate max-w-[175px]">
                              {s.name} · {s.sector}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#EAECEF]">
                        <div>{formatEquityPrice(s.price, s)}</div>
                        {nse && (
                          <div className="text-[10px] text-[#6B7280]">
                            ${(s.price * equityFxToUsd(s)).toFixed(3)}
                          </div>
                        )}
                      </td>

                      <td
                        className={`py-2.5 px-2 text-right font-mono tabular-nums font-medium ${
                          pct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {formatPct(pct)}
                      </td>

                      <td className="py-2.5 px-2">
                        <div className="w-28 mx-auto">
                          <div className="relative h-1.5 bg-white/[0.08] rounded-sm overflow-hidden">
                            <div
                              className="h-full bg-[#F0B90B]/70 rounded-sm"
                              style={{ width: `${rangePos.toFixed(1)}%` }}
                            />
                          </div>
                          <div className="flex justify-between text-[9px] font-mono text-[#6B7280] mt-0.5 tabular-nums">
                            <span>{formatEquityShortPrice(s.low52w, s)}</span>
                            <span>{formatEquityShortPrice(s.high52w, s)}</span>
                          </div>
                        </div>
                      </td>

                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#CBD5E1]">
                        {formatCompactNumber(s.volume24h)}
                      </td>

                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#CBD5E1]">
                        {s.assetType === 'ETF' ? (
                          <div>
                            <div>{s.marketCap}</div>
                            <div className="text-[10px] text-[#F0B90B]">ER {s.expenseRatio ?? '0.09%'}</div>
                          </div>
                        ) : (
                          s.marketCap
                        )}
                      </td>

                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                        {s.dividendYield > 0 ? (
                          <span className="text-[#0ECB81]">{s.dividendYield.toFixed(2)}%</span>
                        ) : (
                          <span className="text-[#4B5563]">—</span>
                        )}
                      </td>

                      <td className="py-2.5 px-2 text-center">
                        {sc && (
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${getGradeBadgeClass(
                              sc.grade
                            )}`}
                          >
                            {sc.grade}
                            <span className="opacity-70">{sc.total}</span>
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#9CA3AF]">
                        {s.beta.toFixed(2)}
                      </td>

                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                        <div className="text-[#CBD5E1]">{formatEquityShortPrice(s.analystTarget, s)}</div>
                        <div
                          className={`text-[10px] ${
                            upside >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                          }`}
                        >
                          {upside >= 0 ? '+' : ''}
                          {upside.toFixed(1)}%
                        </div>
                      </td>

                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onSelectStock(s.symbol)}
                            className="px-2 py-1 rounded text-[10px] font-medium bg-white/[0.05] text-[#CBD5E1] hover:bg-white/[0.1] hover:text-[#EAECEF] cursor-pointer"
                          >
                            Chart
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectStock(s.symbol);
                              onTabChange('fundamentals');
                            }}
                            className="px-2 py-1 rounded text-[10px] font-medium bg-[#F0B90B]/10 text-[#F0B90B] hover:bg-[#F0B90B]/20 cursor-pointer"
                          >
                            Fund
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onPrefillOrder({
                                symbol: s.symbol,
                                side: 'BUY',
                                orderType: 'MARKET',
                                dollars: nse ? 200 : 1000,
                              })
                            }
                            className="px-2 py-1 rounded text-[10px] font-semibold bg-[#0ECB81]/15 text-[#0ECB81] hover:bg-[#0ECB81]/25 cursor-pointer"
                          >
                            Buy
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredScreener.length === 0 && (
                  <tr>
                    <td colSpan={11} className="py-8 text-center text-xs text-[#6B7280]">
                      No equities match the current filter. Clear search or switch market tab.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: FUNDAMENTAL ANALYSIS                                         */}
      {/* =================================================================== */}
      {activeTab === 'fundamentals' && (
        <div className="p-3 sm:p-4">
          <FundamentalAnalysisPanel
            activeStock={activeStock}
            allStocks={visibleStocks}
            onSelectStock={onSelectStock}
          />
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: TECHNICALS, OSCILLATORS & SUPPORT / RESISTANCE               */}
      {/* =================================================================== */}
      {activeTab === 'technicals' && (
        <div className="p-3 sm:p-4 space-y-4">
          {/* US Benchmarks & Market Breadth */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-2">
              {benchmarkRows.map((bm) => {
                const pct = getDayChangePct(bm);
                const isActive = bm.symbol === activeStock.symbol;
                return (
                  <button
                    key={bm.symbol}
                    type="button"
                    onClick={() => onSelectStock(bm.symbol)}
                    className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#F0B90B]/[0.08] border-[#F0B90B]/40'
                        : 'bg-[#06070A] border-white/[0.06] hover:border-white/[0.15]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] text-[#848E9C]">
                      <span className="font-mono font-semibold text-[#EAECEF]">{bm.symbol}</span>
                      <span>ETF</span>
                    </div>
                    <div className="text-sm font-mono font-semibold text-[#EAECEF] tabular-nums mt-1">
                      {formatEquityPrice(bm.price, bm)}
                    </div>
                    <div
                      className={`text-[11px] font-mono tabular-nums ${
                        pct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }`}
                    >
                      {formatPct(pct)}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-4 p-3 rounded-lg bg-[#06070A] border border-white/[0.06] flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#848E9C] font-medium">Market Breadth</span>
                <span className="font-mono text-[#EAECEF] tabular-nums">
                  {marketBreadth.adv}↑ / {marketBreadth.dec}↓
                </span>
              </div>
              <div className="flex h-2 rounded-sm overflow-hidden bg-white/[0.05] my-2 gap-0.5">
                <div
                  className="bg-[#0ECB81] h-full rounded-sm"
                  style={{ width: `${marketBreadth.advPct.toFixed(1)}%` }}
                />
                {marketBreadth.flat > 0 && (
                  <div
                    className="bg-[#6B7280] h-full rounded-sm"
                    style={{ width: `${marketBreadth.flatPct.toFixed(1)}%` }}
                  />
                )}
                <div
                  className="bg-[#F6465D] h-full rounded-sm"
                  style={{ width: `${marketBreadth.decPct.toFixed(1)}%` }}
                />
              </div>
              <div className="flex justify-between text-[10px] font-mono tabular-nums text-[#848E9C]">
                <span className="text-[#0ECB81]">{marketBreadth.advPct.toFixed(0)}% Adv</span>
                <span>{marketBreadth.flat} Flat</span>
                <span className="text-[#F6465D]">{marketBreadth.decPct.toFixed(0)}% Dec</span>
              </div>
            </div>
          </div>

          {/* NSE Kenya Leaders Strip (when NSE enabled) */}
          {nseEnabled && nseLeaderRows.length > 0 && (
            <div className="p-2.5 rounded-lg bg-[#0ECB81]/[0.04] border border-[#0ECB81]/20">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-medium text-[#0ECB81] flex items-center gap-1.5">
                  <Globe2 className="w-3.5 h-3.5" />
                  NSE Kenya Leaders (KSh)
                </span>
                <span className="text-[10px] text-[#848E9C] font-mono">Click to analyze</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {nseLeaderRows.map((s) => {
                  const pct = getDayChangePct(s);
                  const active = s.symbol === activeStock.symbol;
                  return (
                    <button
                      key={s.symbol}
                      type="button"
                      onClick={() => onSelectStock(s.symbol)}
                      className={`px-2.5 py-1.5 rounded border text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#0ECB81]/15 border-[#0ECB81]/50'
                          : 'bg-[#06070A] border-white/[0.06] hover:border-[#0ECB81]/35'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-mono font-semibold text-[#EAECEF]">{s.symbol}</span>
                        <span
                          className={`font-mono tabular-nums ${
                            pct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                          }`}
                        >
                          {formatPct(pct)}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-[#CBD5E1] tabular-nums mt-0.5">
                        {formatEquityPrice(s.price, s)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Trend & Bollinger Structure Strip */}
          <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-[#EAECEF]">
                  {activeStock.symbol} Trend &amp; Bollinger Structure
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                    trendSr.direction === 'Bullish Uptrend'
                      ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30'
                      : trendSr.direction === 'Bearish Downtrend'
                        ? 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30'
                        : 'bg-white/[0.05] text-[#CBD5E1] border-white/[0.1]'
                  }`}
                >
                  {trendSr.direction}
                </span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-white/[0.04] text-[#9CA3AF] border border-white/[0.07]">
                  {trendSr.structure}
                </span>
              </div>
              <span className="text-[11px] font-mono text-[#F0B90B] tabular-nums">
                Strength {trendSr.strengthScore}/100
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
              <div className="p-2 rounded bg-[#0B0E13] border border-white/[0.05]">
                <div className="text-[10px] text-[#6B7280]">MA Alignment</div>
                <div className="font-medium text-[#EAECEF] mt-0.5 truncate">
                  {trendSr.maAlignment}
                </div>
              </div>
              <div className="p-2 rounded bg-[#0B0E13] border border-white/[0.05]">
                <div className="text-[10px] text-[#6B7280]">EMA 9 / 21</div>
                <div className="font-mono text-[11px] text-[#EAECEF] tabular-nums mt-0.5">
                  {formatEquityPrice(trendSr.ema9, activeStock)} /{' '}
                  {formatEquityPrice(trendSr.ema21, activeStock)}
                </div>
              </div>
              <div className="p-2 rounded bg-[#0B0E13] border border-white/[0.05]">
                <div className="text-[10px] text-[#6B7280]">SMA 20 / 50</div>
                <div className="font-mono text-[11px] text-[#EAECEF] tabular-nums mt-0.5">
                  {formatEquityPrice(trendSr.sma20, activeStock)} /{' '}
                  {formatEquityPrice(trendSr.sma50, activeStock)}
                </div>
              </div>
              <div className="p-2 rounded bg-[#0B0E13] border border-white/[0.05]">
                <div className="text-[10px] text-[#6B7280]">BB %B</div>
                <div className="font-mono text-[#38BDF8] tabular-nums mt-0.5">
                  {trendSr.bbPercentB.toFixed(1)}%
                </div>
              </div>
              <div className="p-2 rounded bg-[#0B0E13] border border-white/[0.05]">
                <div className="text-[10px] text-[#6B7280]">BB Regime</div>
                <div className="font-medium text-[#EAECEF] mt-0.5">
                  {trendSr.bbRegime}{' '}
                  <span className="text-[10px] font-mono text-[#848E9C]">
                    ({trendSr.bbBandwidthPct.toFixed(1)}%)
                  </span>
                </div>
              </div>
              <div className="p-2 rounded bg-[#0B0E13] border border-white/[0.05]">
                <div className="text-[10px] text-[#6B7280]">Implied R:R</div>
                <div className="font-mono text-[#0ECB81] tabular-nums mt-0.5">
                  {trendSr.impliedRR !== null ? `${trendSr.impliedRR.toFixed(2)}x` : '—'}
                </div>
              </div>
            </div>

            <p className="text-[11px] text-[#848E9C]">{trendSr.summaryNote}</p>
          </div>

          {/* Oscillators: RSI(14) + MACD(12,26,9) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* RSI(14) */}
            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <div className="text-xs font-semibold text-[#EAECEF]">
                    RSI(14) Oscillator — {activeStock.symbol}
                  </div>
                  <div className="text-[10px] text-[#6B7280]">
                    Overbought 70 · Neutral 50 · Oversold 30
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded font-mono text-xs font-semibold border tabular-nums ${
                    activeRsi >= 70
                      ? 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30'
                      : activeRsi <= 30
                        ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30'
                        : 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30'
                  }`}
                >
                  {activeRsi.toFixed(1)}
                </span>
              </div>
              <ResponsiveContainer width="100%" height={176}>
                <AreaChart data={rsiSeries} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
                  <defs>
                    <linearGradient id="stockRsiGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F0B90B" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#F0B90B" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#6B7280', fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={28}
                  />
                  <YAxis
                    domain={[10, 90]}
                    ticks={[30, 50, 70]}
                    tick={{ fill: '#6B7280', fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0B0E13',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 8,
                      fontSize: 11,
                    }}
                    formatter={(val) => [
                      `${Number(Array.isArray(val) ? val[0] : (val ?? 0)).toFixed(1)}`,
                      'RSI(14)',
                    ]}
                  />
                  <ReferenceLine y={70} stroke="#F6465D" strokeDasharray="3 3" strokeOpacity={0.55} />
                  <ReferenceLine y={50} stroke="#6B7280" strokeDasharray="2 2" strokeOpacity={0.35} />
                  <ReferenceLine y={30} stroke="#0ECB81" strokeDasharray="3 3" strokeOpacity={0.55} />
                  <Area
                    type="monotone"
                    dataKey="rsi"
                    stroke="#F0B90B"
                    strokeWidth={1.75}
                    fill="url(#stockRsiGrad)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {/* MACD(12,26,9) */}
            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <div className="text-xs font-semibold text-[#EAECEF]">
                    MACD(12,26,9) — {activeStock.symbol}
                  </div>
                  <div className="text-[10px] text-[#6B7280]">
                    <span className="text-[#38BDF8]">MACD</span> ·{' '}
                    <span className="text-[#F0B90B]">Signal</span> · Histogram
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded font-mono text-xs font-semibold border tabular-nums ${
                    activeMacd.hist >= 0
                      ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30'
                      : 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30'
                  }`}
                >
                  {activeMacd.hist >= 0 ? '+' : ''}
                  {activeMacd.hist.toFixed(3)}
                </span>
              </div>
              <ResponsiveContainer width="100%" height={176}>
                <ComposedChart
                  data={macdChartData}
                  margin={{ top: 6, right: 6, left: -18, bottom: 0 }}
                >
                  <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#6B7280', fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={28}
                  />
                  <YAxis
                    tick={{ fill: '#6B7280', fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    width={46}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0B0E13',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 8,
                      fontSize: 11,
                    }}
                    formatter={(val, name) => [
                      Number(Array.isArray(val) ? val[0] : (val ?? 0)).toFixed(3),
                      name === 'hist' ? 'Histogram' : name === 'macd' ? 'MACD' : 'Signal',
                    ]}
                  />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
                  <Bar dataKey="hist" isAnimationActive={false} radius={[1, 1, 0, 0]}>
                    {macdChartData.map((entry, idx) => (
                      <Cell
                        key={`mh-${idx}`}
                        fill={entry.hist >= 0 ? 'rgba(14,203,129,0.55)' : 'rgba(246,70,93,0.55)'}
                      />
                    ))}
                  </Bar>
                  <Line
                    type="monotone"
                    dataKey="macd"
                    stroke="#38BDF8"
                    strokeWidth={1.6}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="signal"
                    stroke="#F0B90B"
                    strokeWidth={1.4}
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Multi-Timeframe Alignment + Swing S/R vs Classic Pivots */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* Multi-Timeframe Alignment */}
            <div className="lg:col-span-5 p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2.5">
              <div className="text-xs font-semibold text-[#EAECEF]">
                Multi-Timeframe Alignment
              </div>
              <div className="grid grid-cols-2 gap-2">
                {mtfSignals.map((sig) => (
                  <div
                    key={sig.tf}
                    className="p-2.5 rounded-lg bg-[#0B0E13] border border-white/[0.06] space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-[#EAECEF]">
                        {sig.tf}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${getVerdictBadgeClass(
                          sig.verdict
                        )}`}
                      >
                        {sig.verdict}
                      </span>
                    </div>
                    <div className="flex justify-between text-[10px] font-mono text-[#848E9C] tabular-nums">
                      <span>RSI {sig.rsi.toFixed(0)}</span>
                      <span
                        className={
                          sig.emaTrend === 'Bullish'
                            ? 'text-[#0ECB81]'
                            : sig.emaTrend === 'Bearish'
                              ? 'text-[#F6465D]'
                              : 'text-[#9CA3AF]'
                        }
                      >
                        EMA {sig.emaTrend}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#6B7280] truncate">
                      BB: {sig.bbPosition}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Swing S/R Zones vs Classic Pivots */}
            <div className="lg:col-span-7 p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 bg-[#0B0E13] p-0.5 rounded-md border border-white/[0.07]">
                  <button
                    type="button"
                    onClick={() => setLevelMode('SWING')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                      levelMode === 'SWING'
                        ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    Swing S/R Zones
                  </button>
                  <button
                    type="button"
                    onClick={() => setLevelMode('PIVOTS')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                      levelMode === 'PIVOTS'
                        ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    Classic Pivots
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onToggleSwingOnChart}
                    className={`px-2 py-1 rounded text-[10px] font-medium border cursor-pointer transition-colors ${
                      showSwingOnChart
                        ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/40'
                        : 'bg-[#0B0E13] text-[#848E9C] border-white/[0.08] hover:text-[#EAECEF]'
                    }`}
                  >
                    {showSwingOnChart ? 'Swing: ON' : 'Plot Swing'}
                  </button>
                  <button
                    type="button"
                    onClick={onTogglePivotsOnChart}
                    className={`px-2 py-1 rounded text-[10px] font-medium border cursor-pointer transition-colors ${
                      showPivotsOnChart
                        ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40'
                        : 'bg-[#0B0E13] text-[#848E9C] border-white/[0.08] hover:text-[#EAECEF]'
                    }`}
                  >
                    {showPivotsOnChart ? 'Pivots: ON' : 'Plot Pivots'}
                  </button>
                </div>
              </div>

              {levelMode === 'SWING' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-[#F6465D] font-semibold">
                      Resistances (Click → Limit Sell)
                    </div>
                    {trendSr.resistances.slice(0, 3).map((z) => (
                      <button
                        key={z.id}
                        type="button"
                        onClick={() =>
                          onPrefillOrder({
                            symbol: activeStock.symbol,
                            side: 'SELL',
                            orderType: 'LIMIT',
                            price: z.price,
                          })
                        }
                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded bg-[#0B0E13] border border-[#F6465D]/20 hover:border-[#F6465D]/50 text-xs cursor-pointer transition-colors"
                      >
                        <div className="text-left">
                          <span className="font-mono font-semibold text-[#F6465D]">{z.label}</span>
                          <span className="text-[10px] text-[#6B7280] ml-1.5">
                            {z.strength} · {z.touches}t
                          </span>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <span className="text-[#EAECEF]">
                            {formatEquityPrice(z.price, activeStock)}
                          </span>
                          <span className="text-[10px] text-[#F6465D] ml-1.5">
                            +{Math.abs(z.distancePct).toFixed(1)}%
                          </span>
                        </div>
                      </button>
                    ))}
                    {trendSr.resistances.length === 0 && (
                      <div className="text-[11px] text-[#6B7280] py-2">
                        Trading at session highs — no overhead swing zones.
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-[#0ECB81] font-semibold">
                      Supports (Click → Limit Buy)
                    </div>
                    {trendSr.supports.slice(0, 3).map((z) => (
                      <button
                        key={z.id}
                        type="button"
                        onClick={() =>
                          onPrefillOrder({
                            symbol: activeStock.symbol,
                            side: 'BUY',
                            orderType: 'LIMIT',
                            price: z.price,
                            dollars: isNseAsset(activeStock) ? 200 : 1000,
                          })
                        }
                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded bg-[#0B0E13] border border-[#0ECB81]/20 hover:border-[#0ECB81]/50 text-xs cursor-pointer transition-colors"
                      >
                        <div className="text-left">
                          <span className="font-mono font-semibold text-[#0ECB81]">{z.label}</span>
                          <span className="text-[10px] text-[#6B7280] ml-1.5">
                            {z.strength} · {z.touches}t
                          </span>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <span className="text-[#EAECEF]">
                            {formatEquityPrice(z.price, activeStock)}
                          </span>
                          <span className="text-[10px] text-[#0ECB81] ml-1.5">
                            -{Math.abs(z.distancePct).toFixed(1)}%
                          </span>
                        </div>
                      </button>
                    ))}
                    {trendSr.supports.length === 0 && (
                      <div className="text-[11px] text-[#6B7280] py-2">
                        Trading at session lows — watch classic pivot supports.
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { key: 'R3', price: pivots.r3, side: 'SELL' as const, tone: 'text-[#F6465D] border-[#F6465D]/25' },
                      { key: 'R2', price: pivots.r2, side: 'SELL' as const, tone: 'text-[#F6465D] border-[#F6465D]/25' },
                      { key: 'R1', price: pivots.r1, side: 'SELL' as const, tone: 'text-[#F6465D] border-[#F6465D]/25' },
                      { key: 'P', price: pivots.pivot, side: 'BUY' as const, tone: 'text-[#F0B90B] border-[#F0B90B]/30' },
                      { key: 'S1', price: pivots.s1, side: 'BUY' as const, tone: 'text-[#0ECB81] border-[#0ECB81]/25' },
                      { key: 'S2', price: pivots.s2, side: 'BUY' as const, tone: 'text-[#0ECB81] border-[#0ECB81]/25' },
                      { key: 'S3', price: pivots.s3, side: 'BUY' as const, tone: 'text-[#0ECB81] border-[#0ECB81]/25' },
                    ]
                  ).map((lv) => {
                    const dist =
                      activeStock.price > 0
                        ? ((lv.price - activeStock.price) / activeStock.price) * 100
                        : 0;
                    return (
                      <button
                        key={lv.key}
                        type="button"
                        onClick={() =>
                          onPrefillOrder({
                            symbol: activeStock.symbol,
                            side: lv.side,
                            orderType: 'LIMIT',
                            price: lv.price,
                            dollars: lv.side === 'BUY' ? (isNseAsset(activeStock) ? 200 : 1000) : undefined,
                          })
                        }
                        className={`p-2 rounded bg-[#0B0E13] border ${lv.tone} hover:bg-white/[0.04] text-left cursor-pointer transition-colors`}
                      >
                        <div className="flex items-center justify-between text-[10px] font-mono">
                          <span className="font-semibold">{lv.key}</span>
                          <span className="text-[#6B7280] tabular-nums">
                            {dist >= 0 ? '+' : ''}
                            {dist.toFixed(1)}%
                          </span>
                        </div>
                        <div className="text-xs font-mono text-[#EAECEF] tabular-nums mt-0.5">
                          {formatEquityPrice(lv.price, activeStock)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="text-[10px] text-[#6B7280]">
                Click any price level to prefill a Limit Buy or Limit Sell ticket in native{' '}
                {isNseAsset(activeStock) ? 'KSh' : 'USD'}.
              </div>
            </div>
          </div>

          {/* Sector Performance (24h Avg) */}
          <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-semibold text-[#EAECEF]">
                Sector Performance (24h Average)
              </div>
              <span className="text-[10px] text-[#6B7280]">
                {nseEnabled ? 'US Equities, ETFs & NSE Kenya' : 'US Equities & ETFs'}
              </span>
            </div>
            <ResponsiveContainer width="100%" height={224}>
              <BarChart
                data={sectorPerfData}
                layout="vertical"
                margin={{ top: 4, right: 24, left: 12, bottom: 4 }}
              >
                <CartesianGrid stroke="rgba(255,255,255,0.04)" horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fill: '#6B7280', fontSize: 10 }}
                  tickFormatter={(v) => `${Number(v).toFixed(1)}%`}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="sector"
                  width={106}
                  tick={{ fill: '#CBD5E1', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0E13',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 8,
                    fontSize: 11,
                  }}
                  formatter={(val) => {
                    const num = Number(Array.isArray(val) ? val[0] : (val ?? 0));
                    return [`${num >= 0 ? '+' : ''}${num.toFixed(2)}%`, 'Avg 24h'];
                  }}
                />
                <ReferenceLine x={0} stroke="rgba(255,255,255,0.2)" />
                <Bar dataKey="avgPct" radius={[0, 3, 3, 0]} isAnimationActive={false}>
                  {sectorPerfData.map((entry) => (
                    <Cell
                      key={entry.sector}
                      fill={entry.avgPct >= 0 ? '#0ECB81' : '#F6465D'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: WATCHLIST, THESIS NOTES & LIVE PRICE ALERTS                  */}
      {/* =================================================================== */}
      {activeTab === 'watchlist' && (
        <div className="p-3 sm:p-4 space-y-4">
          {/* Watchlist Toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: `All (${starredStocks.length})` },
                  { id: 'US', label: 'US Stocks' },
                  { id: 'ETF', label: 'ETFs' },
                  ...(nseEnabled ? [{ id: 'NSE' as const, label: 'NSE Kenya' }] : []),
                ] as Array<{ id: WatchlistFilter; label: string }>
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setWatchlistFilter(chip.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
                    watchlistFilter === chip.id
                      ? chip.id === 'NSE'
                        ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/40'
                        : 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40'
                      : 'bg-[#06070A] text-[#848E9C] border-white/[0.07] hover:text-[#EAECEF]'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                <select
                  value={addWatchSymbol}
                  onChange={(e) => setAddWatchSymbol(e.target.value)}
                  className="px-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#EAECEF] focus:outline-none focus:border-[#F0B90B]/50"
                >
                  <option value="">+ Add ticker...</option>
                  {unstarredStocks.map((s) => (
                    <option key={s.symbol} value={s.symbol}>
                      {s.symbol} ({isNseAsset(s) ? 'NSE' : s.assetType}) — {s.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!addWatchSymbol}
                  onClick={() => {
                    if (!addWatchSymbol) return;
                    toggleFavorite(addWatchSymbol);
                    setAddWatchSymbol('');
                  }}
                  className="px-2.5 py-1.5 rounded-md bg-[#F0B90B] text-[#06070A] text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Add
                </button>
              </div>

              <button
                type="button"
                onClick={() => handleAddPack(US_CORE_PACK)}
                className="px-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-[11px] text-[#CBD5E1] hover:border-[#F0B90B]/40 hover:text-[#F0B90B] cursor-pointer"
              >
                + US Core
              </button>
              {nseEnabled && (
                <button
                  type="button"
                  onClick={() => handleAddPack(NSE_CORE_PACK)}
                  className="px-2.5 py-1.5 rounded-md bg-[#0ECB81]/[0.06] border border-[#0ECB81]/25 text-[11px] text-[#0ECB81] hover:bg-[#0ECB81]/15 cursor-pointer"
                >
                  + NSE Pack
                </button>
              )}
            </div>
          </div>

          {/* Watchlist Grid */}
          {filteredWatchlist.length === 0 ? (
            <div className="p-8 rounded-lg bg-[#06070A] border border-white/[0.06] text-center space-y-2">
              <div className="text-xs text-[#848E9C]">
                No starred instruments match this filter.
              </div>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAddPack(US_CORE_PACK)}
                  className="px-3 py-1.5 rounded bg-[#F0B90B]/15 text-[#F0B90B] border border-[#F0B90B]/30 text-xs font-medium cursor-pointer"
                >
                  Add US Core Watchlist
                </button>
                {nseEnabled && (
                  <button
                    type="button"
                    onClick={() => handleAddPack(NSE_CORE_PACK)}
                    className="px-3 py-1.5 rounded bg-[#0ECB81]/15 text-[#0ECB81] border border-[#0ECB81]/30 text-xs font-medium cursor-pointer"
                  >
                    Add NSE Pack
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {filteredWatchlist.map((s) => {
                const pct = getDayChangePct(s);
                const nse = isNseAsset(s);
                const tech = analyzeCandles(s.candles);
                const note = watchlistNotes[s.symbol];
                const isEditing = editingNoteSymbol === s.symbol;
                const sparkVals = s.candles.slice(-20).map((c) => c.close);
                const targetDiffPct =
                  note?.targetEntry && s.price > 0
                    ? ((note.targetEntry - s.price) / s.price) * 100
                    : null;

                return (
                  <div
                    key={s.symbol}
                    className="p-3 rounded-lg bg-[#06070A] border border-white/[0.07] flex flex-col justify-between gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onSelectStock(s.symbol)}
                            className="font-mono text-sm font-semibold text-[#EAECEF] hover:text-[#F0B90B] cursor-pointer"
                          >
                            {s.symbol}
                          </button>
                          {nse ? (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-[#0ECB81]/15 text-[#0ECB81] border border-[#0ECB81]/30">
                              NSE
                            </span>
                          ) : s.assetType === 'ETF' ? (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-[#F0B90B]/15 text-[#F0B90B] border border-[#F0B90B]/30">
                              ETF
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.2 rounded text-[9px] bg-white/[0.05] text-[#848E9C]">
                              {s.exchange}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#6B7280] truncate">{s.name}</div>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setAlertSymbol(s.symbol);
                            setAlertCondition('ABOVE');
                            setAlertPriceInput((s.price * 1.03).toFixed(2));
                          }}
                          title="Prefill price alert"
                          className="p-1 rounded text-[#6B7280] hover:text-[#F0B90B] hover:bg-white/[0.04] cursor-pointer"
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleFavorite(s.symbol)}
                          title="Remove from watchlist"
                          className="p-1 rounded text-[#F0B90B] hover:bg-white/[0.04] cursor-pointer"
                        >
                          <Star className="w-3.5 h-3.5 fill-[#F0B90B]" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-mono text-base font-semibold text-[#EAECEF] tabular-nums">
                          {formatEquityPrice(s.price, s)}
                        </div>
                        <div
                          className={`text-xs font-mono tabular-nums ${
                            pct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                          }`}
                        >
                          {formatPct(pct)}
                        </div>
                      </div>
                      <MiniSparkline values={sparkVals} positive={pct >= 0} />
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 text-[10px] py-1.5 border-y border-white/[0.05]">
                      <div>
                        <div className="text-[#6B7280]">Div Yield</div>
                        <div className="font-mono text-[#CBD5E1] tabular-nums">
                          {s.dividendYield > 0 ? `${s.dividendYield.toFixed(2)}%` : '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#6B7280]">12M PT</div>
                        <div className="font-mono text-[#CBD5E1] tabular-nums">
                          {formatEquityShortPrice(s.analystTarget, s)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[#6B7280]">Tech</div>
                        <span
                          className={`inline-block px-1 py-0.2 rounded text-[9px] font-semibold border ${getVerdictBadgeClass(
                            tech.verdict
                          )}`}
                        >
                          {tech.verdict}
                        </span>
                      </div>
                    </div>

                    {/* Editable Target Entry & Personal Thesis Note */}
                    {isEditing ? (
                      <div className="space-y-1.5 bg-[#0B0E13] p-2 rounded border border-[#F0B90B]/30">
                        <input
                          type="number"
                          step="any"
                          value={noteTargetDraft}
                          onChange={(e) => setNoteTargetDraft(e.target.value)}
                          placeholder={`Target entry (${nse ? 'KSh' : 'USD'})`}
                          className="w-full px-2 py-1 rounded bg-[#06070A] border border-white/[0.08] text-[11px] font-mono text-[#EAECEF] focus:outline-none focus:border-[#F0B90B]/50"
                        />
                        <textarea
                          rows={2}
                          maxLength={180}
                          value={noteThesisDraft}
                          onChange={(e) => setNoteThesisDraft(e.target.value)}
                          placeholder="Personal thesis / entry plan (max 180 chars)..."
                          className="w-full px-2 py-1 rounded bg-[#06070A] border border-white/[0.08] text-[11px] text-[#EAECEF] resize-none focus:outline-none focus:border-[#F0B90B]/50"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingNoteSymbol(null)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
                          >
                            <X className="w-3 h-3" /> Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveNote(s.symbol)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-[#F0B90B] text-[#06070A] cursor-pointer"
                          >
                            <Check className="w-3 h-3" /> Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-2 text-[11px] bg-[#0B0E13] px-2 py-1.5 rounded border border-white/[0.05]">
                        <div className="min-w-0 flex-1">
                          {note?.targetEntry ? (
                            <div className="font-mono text-[10px] text-[#F0B90B] tabular-nums">
                              Entry Plan: {formatEquityPrice(note.targetEntry, s)}
                              {targetDiffPct !== null && (
                                <span className="text-[#848E9C] ml-1">
                                  ({targetDiffPct >= 0 ? '+' : ''}
                                  {targetDiffPct.toFixed(1)}%)
                                </span>
                              )}
                            </div>
                          ) : null}
                          <div className="text-[11px] text-[#9CA3AF] truncate">
                            {note?.thesis || 'Add target entry & thesis note...'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleOpenNoteEditor(s.symbol)}
                          className="p-1 text-[#6B7280] hover:text-[#F0B90B] cursor-pointer shrink-0"
                          title="Edit thesis note"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onSelectStock(s.symbol)}
                        className="flex-1 py-1.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-medium text-[#EAECEF] cursor-pointer"
                      >
                        Open Chart
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onPrefillOrder({
                            symbol: s.symbol,
                            side: 'BUY',
                            orderType: note?.targetEntry ? 'LIMIT' : 'MARKET',
                            price: note?.targetEntry,
                            dollars: nse ? 200 : 1000,
                          })
                        }
                        className="flex-1 py-1.5 rounded bg-[#0ECB81]/15 hover:bg-[#0ECB81]/25 text-[11px] font-semibold text-[#0ECB81] cursor-pointer"
                      >
                        {note?.targetEntry ? 'Limit Buy' : 'Buy Now'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Live Price Alerts Engine */}
          <div className="p-3 sm:p-4 rounded-lg bg-[#06070A] border border-white/[0.07] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#F0B90B]" />
                <span className="text-xs font-semibold text-[#EAECEF]">
                  Live Equity Price Alerts
                </span>
                <span className="text-[10px] font-mono text-[#848E9C]">
                  ({activeAlertsCount} active · {stockAlerts.length} total)
                </span>
              </div>
              <span className="text-[10px] text-[#6B7280]">
                Triggers automatically in native quote currency (USD or KSh)
              </span>
            </div>

            <form
              onSubmit={handleCreateAlert}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2"
            >
              <select
                value={alertSymbol}
                onChange={(e) => {
                  const sym = e.target.value;
                  setAlertSymbol(sym);
                  const stk = stockMap.get(sym);
                  if (stk) {
                    setAlertPriceInput(
                      (stk.price * (alertCondition === 'ABOVE' ? 1.03 : 0.97)).toFixed(2)
                    );
                  }
                }}
                className="lg:col-span-3 px-2.5 py-2 rounded-md bg-[#0B0E13] border border-white/[0.08] text-xs font-mono text-[#EAECEF] focus:outline-none focus:border-[#F0B90B]/50"
              >
                {visibleStocks.map((s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.symbol} — {formatEquityPrice(s.price, s)}
                  </option>
                ))}
              </select>

              <select
                value={alertCondition}
                onChange={(e) => setAlertCondition(e.target.value as 'ABOVE' | 'BELOW')}
                className="lg:col-span-2 px-2.5 py-2 rounded-md bg-[#0B0E13] border border-white/[0.08] text-xs text-[#EAECEF] focus:outline-none focus:border-[#F0B90B]/50"
              >
                <option value="ABOVE">Crosses Above</option>
                <option value="BELOW">Crosses Below</option>
              </select>

              <input
                type="number"
                step="any"
                required
                value={alertPriceInput}
                onChange={(e) => setAlertPriceInput(e.target.value)}
                placeholder={`Target Price (${isNseAsset(alertTargetStock) ? 'KSh' : 'USD'})`}
                className="lg:col-span-2 px-2.5 py-2 rounded-md bg-[#0B0E13] border border-white/[0.08] text-xs font-mono text-[#EAECEF] focus:outline-none focus:border-[#F0B90B]/50"
              />

              <input
                type="text"
                maxLength={80}
                value={alertNoteInput}
                onChange={(e) => setAlertNoteInput(e.target.value)}
                placeholder="Optional note (e.g. breakout level)"
                className="lg:col-span-3 px-2.5 py-2 rounded-md bg-[#0B0E13] border border-white/[0.08] text-xs text-[#EAECEF] focus:outline-none focus:border-[#F0B90B]/50"
              />

              <button
                type="submit"
                className="lg:col-span-2 px-3 py-2 rounded-md bg-[#F0B90B] hover:bg-[#F8C832] text-[#06070A] text-xs font-semibold cursor-pointer transition-colors"
              >
                Create Alert
              </button>
            </form>

            {stockAlerts.length > 0 && (
              <div className="divide-y divide-white/[0.05] border border-white/[0.06] rounded-md overflow-hidden">
                {stockAlerts.map((al) => {
                  const meta = stockMap.get(al.symbol);
                  const live = meta?.price ?? al.targetPrice;
                  const dist = live > 0 ? ((al.targetPrice - live) / live) * 100 : 0;
                  return (
                    <div
                      key={al.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#0B0E13] text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                            al.status === 'TRIGGERED'
                              ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30'
                              : 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30'
                          }`}
                        >
                          {al.status}
                        </span>
                        <button
                          type="button"
                          onClick={() => onSelectStock(al.symbol)}
                          className="font-mono font-semibold text-[#EAECEF] hover:text-[#F0B90B] cursor-pointer"
                        >
                          {al.symbol}
                        </button>
                        <span className="text-[#848E9C]">
                          {al.condition === 'ABOVE' ? '≥' : '≤'}{' '}
                          <strong className="font-mono text-[#EAECEF]">
                            {formatEquityPrice(al.targetPrice, meta)}
                          </strong>
                        </span>
                        <span className="text-[10px] font-mono text-[#6B7280] tabular-nums">
                          (Live {formatEquityPrice(live, meta)} · {dist >= 0 ? '+' : ''}
                          {dist.toFixed(1)}%)
                        </span>
                        {al.note && (
                          <span className="text-[11px] text-[#9CA3AF] truncate max-w-[200px]">
                            — {al.note}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {al.status === 'TRIGGERED' && (
                          <button
                            type="button"
                            onClick={() => rearmStockAlert(al.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.05] text-[10px] text-[#CBD5E1] hover:text-[#EAECEF] cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" /> Rearm
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeStockAlert(al.id)}
                          aria-label="Delete alert"
                          className="p-1 rounded text-[#6B7280] hover:text-[#F6465D] hover:bg-white/[0.04] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 5: MULTI-MARKET PORTFOLIO & DIVIDEND TRACKER                    */}
      {/* =================================================================== */}
      {activeTab === 'portfolio' && (
        <div className="p-3 sm:p-4 space-y-4">
          {/* 6-KPI Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="text-[10px] uppercase tracking-wider text-[#6B7280]">
                Equities Value
              </div>
              <div className="text-sm sm:text-base font-mono font-semibold text-[#EAECEF] tabular-nums mt-1">
                {formatMoney(portfolioData.totalValueUsd, displayCurrency, { hide: hideBalances })}
              </div>
              <div className="text-[10px] font-mono text-[#848E9C] mt-0.5 truncate">
                US {portfolioData.usStockSplitPct.toFixed(0)}% · ETF{' '}
                {portfolioData.etfSplitPct.toFixed(0)}% · NSE{' '}
                {portfolioData.nseSplitPct.toFixed(0)}%
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="text-[10px] uppercase tracking-wider text-[#6B7280]">
                Cost Basis
              </div>
              <div className="text-sm sm:text-base font-mono font-semibold text-[#CBD5E1] tabular-nums mt-1">
                {formatMoney(portfolioData.totalCostUsd, displayCurrency, { hide: hideBalances })}
              </div>
              <div className="text-[10px] text-[#6B7280] mt-0.5">
                {stockHoldings.length} positions
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="text-[10px] uppercase tracking-wider text-[#6B7280]">
                Unrealized P&amp;L
              </div>
              <div
                className={`text-sm sm:text-base font-mono font-semibold tabular-nums mt-1 ${
                  portfolioData.unrealizedUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {portfolioData.unrealizedUsd >= 0 ? '+' : ''}
                {formatMoney(portfolioData.unrealizedUsd, displayCurrency, { hide: hideBalances })}
              </div>
              <div
                className={`text-[10px] font-mono tabular-nums mt-0.5 ${
                  portfolioData.unrealizedPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatPct(portfolioData.unrealizedPct)}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="text-[10px] uppercase tracking-wider text-[#6B7280]">
                Realized Today
              </div>
              <div
                className={`text-sm sm:text-base font-mono font-semibold tabular-nums mt-1 ${
                  realizedTodayUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {realizedTodayUsd >= 0 ? '+' : ''}
                {formatMoney(realizedTodayUsd, displayCurrency, { hide: hideBalances })}
              </div>
              <div className="text-[10px] text-[#6B7280] mt-0.5">
                Synced w/ ledger
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="text-[10px] uppercase tracking-wider text-[#6B7280]">
                Est. Annual Div
              </div>
              <div className="text-sm sm:text-base font-mono font-semibold text-[#F0B90B] tabular-nums mt-1">
                {formatMoney(portfolioData.estAnnualDivUsd, displayCurrency, {
                  hide: hideBalances,
                })}
              </div>
              <div className="text-[10px] font-mono text-[#0ECB81] tabular-nums mt-0.5">
                {portfolioData.weightedYieldPct.toFixed(2)}% yield
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="text-[10px] uppercase tracking-wider text-[#6B7280]">
                Portfolio Beta
              </div>
              <div className="text-sm sm:text-base font-mono font-semibold text-[#EAECEF] tabular-nums mt-1">
                {portfolioData.portfolioBeta.toFixed(2)}
              </div>
              <div className="text-[10px] text-[#6B7280] mt-0.5">
                {portfolioData.portfolioBeta > 1.2
                  ? 'Growth tilt'
                  : portfolioData.portfolioBeta < 0.85
                    ? 'Defensive'
                    : 'Market inline'}
              </div>
            </div>
          </div>

          {/* Allocation + Portfolio vs S&P 500 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* Ticker & Sector Allocation */}
            <div className="lg:col-span-6 p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#EAECEF]">
                  Ticker &amp; Sector Allocation
                </span>
                <span className="text-[10px] font-mono text-[#848E9C]">
                  FX: 1 USD = KSh {KES_PER_USDT.toFixed(2)}
                </span>
              </div>

              {portfolioData.rows.length > 0 ? (
                <>
                  <div className="flex h-3 rounded-sm overflow-hidden bg-white/[0.05] gap-0.5">
                    {portfolioData.rows.map((r) => (
                      <div
                        key={r.holding.symbol}
                        title={`${r.holding.symbol}: ${r.weightPct.toFixed(1)}%`}
                        className="h-full rounded-sm"
                        style={{
                          width: `${Math.max(1.5, r.weightPct).toFixed(1)}%`,
                          backgroundColor: r.color,
                        }}
                      />
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-mono tabular-nums">
                    {portfolioData.rows.map((r) => (
                      <button
                        key={r.holding.symbol}
                        type="button"
                        onClick={() => onSelectStock(r.holding.symbol)}
                        className="inline-flex items-center gap-1 text-[#CBD5E1] hover:text-[#EAECEF] cursor-pointer"
                      >
                        <span
                          className="w-2 h-2 rounded-sm inline-block"
                          style={{ backgroundColor: r.color }}
                        />
                        <span>{r.holding.symbol}</span>
                        <span className="text-[#6B7280]">{r.weightPct.toFixed(1)}%</span>
                      </button>
                    ))}
                  </div>

                  {portfolioData.topHoldingWeight > 50 && (
                    <div className="flex items-center gap-2 px-2.5 py-1.5 rounded bg-[#F0B90B]/10 border border-[#F0B90B]/30 text-[11px] text-[#F0B90B]">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        Concentration notice: <strong>{portfolioData.topHoldingSymbol}</strong> is{' '}
                        {portfolioData.topHoldingWeight.toFixed(1)}% of equity value.
                      </span>
                    </div>
                  )}

                  <ResponsiveContainer width="100%" height={164}>
                    <BarChart
                      data={portfolioData.sectorWeights}
                      layout="vertical"
                      margin={{ top: 2, right: 18, left: 6, bottom: 2 }}
                    >
                      <CartesianGrid stroke="rgba(255,255,255,0.04)" horizontal={false} />
                      <XAxis
                        type="number"
                        domain={[0, 100]}
                        tick={{ fill: '#6B7280', fontSize: 10 }}
                        tickFormatter={(v) => `${v}%`}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        type="category"
                        dataKey="sector"
                        width={98}
                        tick={{ fill: '#CBD5E1', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0B0E13',
                          border: '1px solid rgba(255,255,255,0.12)',
                          borderRadius: 8,
                          fontSize: 11,
                        }}
                        formatter={(val) => [
                          `${Number(Array.isArray(val) ? val[0] : (val ?? 0)).toFixed(1)}%`,
                          'Weight',
                        ]}
                      />
                      <Bar dataKey="weightPct" fill="#F0B90B" radius={[0, 3, 3, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </>
              ) : (
                <div className="py-10 text-center text-xs text-[#6B7280]">
                  No open equity positions yet. Place a demo Buy order above to track allocations.
                </div>
              )}
            </div>

            {/* Portfolio vs S&P 500 Normalized Curve */}
            <div className="lg:col-span-6 p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-[#EAECEF]">
                    Portfolio vs S&amp;P 500 (SPY)
                  </div>
                  <div className="text-[10px] text-[#6B7280]">
                    Intraday normalized return (USD FX-weighted)
                  </div>
                </div>
                <div className="flex items-center gap-3 text-[10px] font-mono">
                  <span className="text-[#0ECB81]">■ Portfolio</span>
                  <span className="text-[#38BDF8]">■ SPY</span>
                </div>
              </div>

              <ResponsiveContainer width="100%" height={210}>
                <AreaChart
                  data={benchmarkCompareSeries}
                  margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="portCompareGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0ECB81" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#0ECB81" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#6B7280', fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={28}
                  />
                  <YAxis
                    tick={{ fill: '#6B7280', fontSize: 10 }}
                    tickFormatter={(v) => `${Number(v).toFixed(1)}%`}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0B0E13',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 8,
                      fontSize: 11,
                    }}
                    formatter={(val, name) => {
                      const num = Number(Array.isArray(val) ? val[0] : (val ?? 0));
                      return [
                        `${num >= 0 ? '+' : ''}${num.toFixed(2)}%`,
                        name === 'portfolioPct' ? 'Portfolio' : 'SPY',
                      ];
                    }}
                  />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.18)" />
                  <Area
                    type="monotone"
                    dataKey="portfolioPct"
                    stroke="#0ECB81"
                    strokeWidth={1.8}
                    fill="url(#portCompareGrad)"
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="spyPct"
                    stroke="#38BDF8"
                    strokeWidth={1.4}
                    strokeDasharray="4 3"
                    fill="none"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Projected Dividend Income Breakdown */}
          <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#EAECEF]">
                Projected Dividend Income Breakdown
              </span>
              <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                <span className="text-[#848E9C]">
                  Annual:{' '}
                  <strong className="text-[#F0B90B]">
                    {formatMoney(portfolioData.estAnnualDivUsd, displayCurrency, {
                      hide: hideBalances,
                    })}
                  </strong>
                </span>
                <span className="text-[#848E9C]">
                  Quarterly Avg:{' '}
                  <strong className="text-[#EAECEF]">
                    {formatMoney(portfolioData.estAnnualDivUsd / 4, displayCurrency, {
                      hide: hideBalances,
                    })}
                  </strong>
                </span>
                <span className="text-[#848E9C]">
                  Monthly Avg:{' '}
                  <strong className="text-[#0ECB81]">
                    {formatMoney(portfolioData.estAnnualDivUsd / 12, displayCurrency, {
                      hide: hideBalances,
                    })}
                  </strong>
                </span>
              </div>
            </div>

            {dividendPayers.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {dividendPayers.map((r) => (
                  <button
                    key={r.holding.symbol}
                    type="button"
                    onClick={() => onSelectStock(r.holding.symbol)}
                    className="p-2 rounded bg-[#0B0E13] border border-white/[0.06] hover:border-[#F0B90B]/35 text-left cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="font-mono font-semibold text-[#EAECEF]">
                        {r.holding.symbol}
                      </span>
                      <span className="font-mono text-[#0ECB81] tabular-nums">
                        {r.divYield.toFixed(2)}%
                      </span>
                    </div>
                    <div className="font-mono text-xs font-semibold text-[#F0B90B] tabular-nums mt-1">
                      {formatMoney(r.estDivUsd, displayCurrency, { hide: hideBalances })}/yr
                    </div>
                    <div className="text-[10px] text-[#6B7280] mt-0.5">{r.divFrequency}</div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-[#6B7280]">
                No dividend-paying shares currently held. Explore SCHD, SPY, VOO, or NSE dividend leaders like SCOM, EQTY, and SCBK.
              </div>
            )}
          </div>

          {/* Holdings Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#EAECEF]">
                Open Equity Holdings ({portfolioData.rows.length})
              </span>
              <button
                type="button"
                onClick={handleExportPortfolioCsv}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#06070A] border border-white/[0.08] text-[11px] text-[#CBD5E1] hover:text-[#EAECEF] cursor-pointer"
              >
                <Download className="w-3 h-3" /> Export CSV
              </button>
            </div>

            <div className="overflow-x-auto border border-white/[0.06] rounded-lg">
              <table className="w-full min-w-[860px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#06070A] border-b border-white/[0.06] text-[10px] uppercase tracking-wider text-[#6B7280]">
                    <th className="py-2 px-3 font-medium">Asset</th>
                    <th className="py-2 px-2 font-medium text-right">Shares</th>
                    <th className="py-2 px-2 font-medium text-right">Avg Cost</th>
                    <th className="py-2 px-2 font-medium text-right">Live Price</th>
                    <th className="py-2 px-2 font-medium text-right">Value / Weight</th>
                    <th className="py-2 px-2 font-medium text-right">Est. Annual Div</th>
                    <th className="py-2 px-2 font-medium text-right">Unrealized P&amp;L</th>
                    <th className="py-2 px-2 font-medium text-center">Signal</th>
                    <th className="py-2 px-3 font-medium text-right">Quick Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] text-xs">
                  {portfolioData.rows.map((r) => {
                    const dcaUsd = r.isNse ? 100 : 500;
                    const dcaShares = r.live > 0 && r.fx > 0 ? dcaUsd / r.fx / r.live : 0;
                    return (
                      <tr key={r.holding.symbol} className="hover:bg-white/[0.025]">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onSelectStock(r.holding.symbol)}
                              className="font-mono font-semibold text-[#EAECEF] hover:text-[#F0B90B] cursor-pointer"
                            >
                              {r.holding.symbol}
                            </button>
                            {r.isNse && (
                              <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-[#0ECB81]/15 text-[#0ECB81] border border-[#0ECB81]/30">
                                NSE
                              </span>
                            )}
                            {!r.isNse && r.meta?.assetType === 'ETF' && (
                              <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-[#F0B90B]/15 text-[#F0B90B] border border-[#F0B90B]/30">
                                ETF
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-[#6B7280] truncate max-w-[155px]">
                            {r.holding.name}
                          </div>
                        </td>

                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#CBD5E1]">
                          {hideBalances
                            ? '••••'
                            : r.isNse
                              ? Math.round(r.holding.quantity).toLocaleString()
                              : Number(r.holding.quantity.toFixed(3)).toLocaleString()}
                        </td>

                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#9CA3AF]">
                          {formatEquityPrice(r.holding.avgEntry, r.meta)}
                        </td>

                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#EAECEF]">
                          {formatEquityPrice(r.live, r.meta)}
                        </td>

                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          <div className="text-[#EAECEF]">
                            {formatMoney(r.valueUsd, displayCurrency, { hide: hideBalances })}
                          </div>
                          <div className="text-[10px] text-[#6B7280]">
                            {r.weightPct.toFixed(1)}%
                          </div>
                        </td>

                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {r.estDivUsd > 0 ? (
                            <div>
                              <div className="text-[#F0B90B]">
                                {formatMoney(r.estDivUsd, displayCurrency, { hide: hideBalances })}
                              </div>
                              <div className="text-[10px] text-[#0ECB81]">
                                {r.divYield.toFixed(2)}%
                              </div>
                            </div>
                          ) : (
                            <span className="text-[#4B5563]">—</span>
                          )}
                        </td>

                        <td
                          className={`py-2.5 px-2 text-right font-mono tabular-nums ${
                            r.pnlUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                          }`}
                        >
                          <div>
                            {r.pnlUsd >= 0 ? '+' : ''}
                            {formatMoney(r.pnlUsd, displayCurrency, { hide: hideBalances })}
                          </div>
                          <div className="text-[10px]">{formatPct(r.pnlPct)}</div>
                        </td>

                        <td className="py-2.5 px-2 text-center">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold border ${getVerdictBadgeClass(
                              r.verdict
                            )}`}
                          >
                            {r.verdict}
                          </span>
                        </td>

                        <td className="py-2.5 px-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                executeStockOrder({
                                  symbol: r.holding.symbol,
                                  side: 'BUY',
                                  shares: r.isNse ? Math.max(1, Math.round(dcaShares)) : dcaShares,
                                })
                              }
                              className="px-2 py-1 rounded text-[10px] font-semibold bg-[#0ECB81]/15 text-[#0ECB81] hover:bg-[#0ECB81]/25 cursor-pointer font-mono"
                            >
                              +${dcaUsd}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                executeStockOrder({
                                  symbol: r.holding.symbol,
                                  side: 'SELL',
                                  shares: r.holding.quantity * 0.5,
                                })
                              }
                              className="px-2 py-1 rounded text-[10px] font-medium bg-white/[0.06] text-[#CBD5E1] hover:bg-white/[0.12] cursor-pointer font-mono"
                            >
                              50%
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                executeStockOrder({
                                  symbol: r.holding.symbol,
                                  side: 'SELL',
                                  shares: r.holding.quantity,
                                })
                              }
                              className="px-2 py-1 rounded text-[10px] font-semibold bg-[#F6465D]/15 text-[#F6465D] hover:bg-[#F6465D]/25 cursor-pointer"
                            >
                              Sell All
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {portfolioData.rows.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-6 text-center text-xs text-[#6B7280]">
                        Your equity portfolio is empty.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recent Equity Executions */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#EAECEF]">
                Recent Equity Executions ({equityTrades.length})
              </span>
              <span className="text-[10px] text-[#6B7280]">
                Settled in Financial Management ledger (USD normalized)
              </span>
            </div>

            <div className="overflow-x-auto border border-white/[0.06] rounded-lg">
              <table className="w-full min-w-[700px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#06070A] border-b border-white/[0.06] text-[10px] uppercase tracking-wider text-[#6B7280]">
                    <th className="py-2 px-3 font-medium">Time</th>
                    <th className="py-2 px-2 font-medium">Symbol</th>
                    <th className="py-2 px-2 font-medium">Side</th>
                    <th className="py-2 px-2 font-medium text-right">Shares</th>
                    <th className="py-2 px-2 font-medium text-right">Fill Price</th>
                    <th className="py-2 px-2 font-medium text-right">Notional (USD)</th>
                    <th className="py-2 px-3 font-medium text-right">Realized P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] text-xs">
                  {equityTrades.slice(0, 12).map((t) => {
                    const meta = stockMap.get(t.symbol);
                    const nse = isNseAsset(meta);
                    const fillPrice = t.exitPrice ?? t.entryPrice;
                    return (
                      <tr key={t.id} className="hover:bg-white/[0.02]">
                        <td className="py-2 px-3 font-mono text-[11px] text-[#848E9C] tabular-nums">
                          {formatDateTime(t.timestamp)}
                        </td>
                        <td className="py-2 px-2">
                          <span className="font-mono font-semibold text-[#EAECEF]">{t.symbol}</span>
                          {nse && (
                            <span className="ml-1.5 px-1 rounded text-[9px] bg-[#0ECB81]/15 text-[#0ECB81]">
                              NSE
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              t.side === 'BUY'
                                ? 'bg-[#0ECB81]/15 text-[#0ECB81]'
                                : 'bg-[#F6465D]/15 text-[#F6465D]'
                            }`}
                          >
                            {t.side}
                          </span>
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-[#CBD5E1]">
                          {nse
                            ? Math.round(t.quantity).toLocaleString()
                            : Number(t.quantity.toFixed(3)).toLocaleString()}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-[#EAECEF]">
                          {formatEquityPrice(fillPrice, meta)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-[#CBD5E1]">
                          {formatMoney(t.notional, displayCurrency, { hide: hideBalances })}
                        </td>
                        <td
                          className={`py-2 px-3 text-right font-mono tabular-nums ${
                            t.realizedPnl > 0
                              ? 'text-[#0ECB81]'
                              : t.realizedPnl < 0
                                ? 'text-[#F6465D]'
                                : 'text-[#6B7280]'
                          }`}
                        >
                          {t.realizedPnl === 0
                            ? '—'
                            : `${t.realizedPnl > 0 ? '+' : ''}${formatMoney(
                                t.realizedPnl,
                                displayCurrency,
                                { hide: hideBalances }
                              )}`}
                        </td>
                      </tr>
                    );
                  })}
                  {equityTrades.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-xs text-[#6B7280]">
                        No stock, ETF, or NSE executions recorded yet.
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
