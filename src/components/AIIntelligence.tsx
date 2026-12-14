import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  BookmarkPlus,
  Brain,
  CandlestickChart as CandlestickIcon,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  Layers,
  Loader2,
  Radar as RadarIcon,
  RefreshCw,
  Search,
  Shapes,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { ModuleId, Timeframe } from '../types/trading';
import { TradingStore } from '../store/useTradingStore';
import { CandlestickChart, PriceLineOverlay } from './CandlestickChart';
import { TrendVolatilityPanels } from './ai/TrendVolatilityPanels';
import {
  DeepAiBrief,
  MultiAnalysisPanel,
  fetchDeepAiBrief,
} from './ai/MultiAnalysisPanel';
import {
  AiChartAnalysisLab,
  RiskCalculatorPrefill,
} from './ai/AiChartAnalysisLab';
import { RiskManagementWorkbench } from './ai/RiskManagementWorkbench';
import { PerformanceReportsPanel } from './ai/PerformanceReportsPanel';
import { TradingJournal } from './TradingJournal';
import {
  AssetUniverseKind,
  EnrichedChartPattern,
  ExtendedPatternCategory,
  UnifiedOpportunity,
  buildOpportunityScanner,
  classifyAllTrends,
  detectAllVolatility,
  formatAssetPrice,
  scanAdvancedPatterns,
} from '../utils/aiMarketEngine';
import { equityFxToUsd } from '../utils/equityFundamentals';
import { downloadCsv, formatMoney, formatTimeShort } from '../utils/format';
import { AutopilotStatusSnapshot, binanceApi } from '../services/binanceClient';

interface AIIntelligenceProps {
  store: TradingStore;
  initialSymbol?: string;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

type AiHubTab =
  | 'chart'
  | 'patterns'
  | 'risk'
  | 'scanner'
  | 'journal'
  | 'reports'
  | 'trends'
  | 'volatility'
  | 'multi';
type AutoScanSec = 0 | 15 | 30 | 60;

const TABS: Array<{ id: AiHubTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'chart', label: '1. AI Chart Analysis', icon: CandlestickIcon },
  { id: 'patterns', label: '2. Pattern Recognition', icon: Shapes },
  { id: 'risk', label: '3. Risk Management', icon: ShieldCheck },
  { id: 'scanner', label: '4. Opportunity Scanner', icon: RadarIcon },
  { id: 'journal', label: '5. Trading Journal', icon: BookOpen },
  { id: 'reports', label: '6. Performance Reports', icon: BarChart3 },
  { id: 'trends', label: 'Trends', icon: TrendingUp },
  { id: 'volatility', label: 'Volatility', icon: Activity },
  { id: 'multi', label: '5-Pillar', icon: Layers },
];

function marketTagStyle(m: UnifiedOpportunity['market']): { label: string; cls: string } {
  switch (m) {
    case 'FUTURES':
      return { label: 'FUTURES', cls: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30' };
    case 'SPOT':
      return { label: 'SPOT', cls: 'bg-[#38BDF8]/10 text-[#7DD3FC] border-[#38BDF8]/20' };
    case 'US_STOCK':
      return { label: 'US STOCK', cls: 'bg-white/[0.06] text-[#E2E8F0] border-white/[0.12]' };
    case 'ETF':
      return { label: 'ETF', cls: 'bg-[#F0B90B]/12 text-[#F0B90B] border-[#F0B90B]/25' };
    case 'NSE':
      return { label: 'NSE', cls: 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30' };
    case 'P2P':
      return { label: 'P2P KES', cls: 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/35' };
  }
}

function directionBadge(dir: UnifiedOpportunity['direction']): string {
  if (dir === 'LONG' || dir === 'BUY') {
    return 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30';
  }
  if (dir === 'SHORT') {
    return 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30';
  }
  return 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/35';
}

function gradeBadge(grade: string): string {
  if (grade === 'A+' || grade === 'A') {
    return 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/35';
  }
  if (grade === 'B+' || grade === 'B') {
    return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30';
  }
  return 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30';
}

function statusBadge(status: EnrichedChartPattern['status']): string {
  if (status === 'Breakout Live') {
    return 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/35';
  }
  if (status === 'Retest Zone') {
    return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30';
  }
  return 'bg-white/[0.06] text-[#9DA7B5] border-white/[0.12]';
}

function patternSparklineSvg(pat: EnrichedChartPattern) {
  const pts = pat.sparkline.length >= 2 ? pat.sparkline : [pat.stopLoss, pat.price, pat.target];
  const minVal = Math.min(...pts, pat.stopLoss, pat.target);
  const maxVal = Math.max(...pts, pat.stopLoss, pat.target);
  const span = Math.max(1e-9, maxVal - minVal);
  const w = 220;
  const h = 64;
  const padY = 6;
  const yFor = (v: number) => padY + ((maxVal - v) / span) * (h - padY * 2);
  const poly = pts
    .map((v, i) => `${((i / Math.max(1, pts.length - 1)) * w).toFixed(1)},${yFor(v).toFixed(1)}`)
    .join(' ');
  const stroke =
    pat.bias === 'BULLISH' ? '#0ECB81' : pat.bias === 'BEARISH' ? '#F6465D' : '#38BDF8';
  const tpY = yFor(pat.target);
  const slY = yFor(pat.stopLoss);
  const lastX = w;
  const lastY = yFor(pts[pts.length - 1]);

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full h-16 rounded-md bg-[#06070A] border border-white/[0.06]"
      preserveAspectRatio="none"
    >
      <line
        x1={0}
        y1={tpY}
        x2={w}
        y2={tpY}
        stroke="#0ECB81"
        strokeWidth={1}
        strokeDasharray="3 3"
        strokeOpacity={0.65}
      />
      <line
        x1={0}
        y1={slY}
        x2={w}
        y2={slY}
        stroke="#F6465D"
        strokeWidth={1}
        strokeDasharray="3 3"
        strokeOpacity={0.65}
      />
      <polyline fill="none" stroke={stroke} strokeWidth={1.75} points={poly} />
      <rect x={lastX - 3.5} y={lastY - 2.5} width={3.5} height={5} fill={stroke} />
    </svg>
  );
}

export const AIIntelligence: React.FC<AIIntelligenceProps> = ({ store, initialSymbol, onJumpToModule }) => {
  const {
    aiSignals,
    cryptos,
    stocks,
    p2pAds,
    cryptoMap,
    stockMap,
    metrics,
    lastScanAt,
    isScanning,
    triggerDeepScan,
    openFuturesPosition,
    executeSpotOrder,
    executeStockOrder,
    trackSpotSignal,
    displayCurrency,
    hideBalances,
  } = store;

  const [activeTab, setActiveTab] = useState<AiHubTab>('chart');
  const [riskPrefill, setRiskPrefill] = useState<RiskCalculatorPrefill | null>(null);
  const [scanTick, setScanTick] = useState<number>(() => Date.now());
  const [autoScanSec, setAutoScanSec] = useState<AutoScanSec>(30);
  const [countdown, setCountdown] = useState<number>(30);

  // Scanner state
  const [marketFilter, setMarketFilter] = useState<'ALL' | UnifiedOpportunity['market']>('ALL');
  const [biasFilter, setBiasFilter] = useState<'ALL' | 'BULL' | 'BEAR' | 'ARBITRAGE'>('ALL');
  const [minConviction, setMinConviction] = useState<number>(58);
  const [scannerSearch, setScannerSearch] = useState<string>('');
  const [selectedOppId, setSelectedOppId] = useState<string>('');
  const [riskPct, setRiskPct] = useState<number>(1.5);
  const [scannerTf, setScannerTf] = useState<Timeframe>('15m');
  const [autoAnalyzeSelected, setAutoAnalyzeSelected] = useState<boolean>(true);
  const [autopilotLive, setAutopilotLive] = useState<AutopilotStatusSnapshot | null>(null);

  // Deep AI Brief cache for Opportunity Scanner
  const [briefCache, setBriefCache] = useState<Record<string, DeepAiBrief>>({});
  const [briefLoadingId, setBriefLoadingId] = useState<string | null>(null);
  const [briefError, setBriefError] = useState<string | null>(null);
  const autoAttemptedRef = useRef<Set<string>>(new Set());

  // Pattern Gallery state
  const [patUniverse, setPatUniverse] = useState<'ALL' | AssetUniverseKind>('ALL');
  const [patBias, setPatBias] = useState<'ALL' | 'BULLISH' | 'BEARISH' | 'NEUTRAL'>('ALL');
  const [patCategory, setPatCategory] = useState<'ALL' | ExtendedPatternCategory>('ALL');
  const [patMinConf, setPatMinConf] = useState<number>(60);
  const [patSearch, setPatSearch] = useState<string>('');

  // Multi-Analysis target symbol
  const [multiSymbol, setMultiSymbol] = useState<string>(initialSymbol || cryptos[0]?.symbol || 'BTCUSDT');

  // Sync external navigation jump (e.g. from 24/7 Autopilot signal matrix)
  useEffect(() => {
    if (!initialSymbol) return;
    setMultiSymbol(initialSymbol);
    setActiveTab('chart');
  }, [initialSymbol]);

  const refreshAutopilotSnapshot = useCallback(async () => {
    const res = await binanceApi.getAutopilotStatus();
    if (res.ok) {
      setAutopilotLive(res.data);
    }
  }, []);

  useEffect(() => {
    void refreshAutopilotSnapshot();
  }, [refreshAutopilotSnapshot]);

  // Auto-scan countdown timer
  useEffect(() => {
    if (autoScanSec === 0) return;
    setCountdown(autoScanSec);
    const id = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          setScanTick(Date.now());
          return autoScanSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [autoScanSec]);

  const handleManualScan = () => {
    triggerDeepScan();
    setScanTick(Date.now());
    void refreshAutopilotSnapshot();
    autoAttemptedRef.current.clear();
    if (autoScanSec > 0) setCountdown(autoScanSec);
  };

  // ---------------- LIVE MULTI-MARKET ENGINE ----------------
  const trends = useMemo(() => classifyAllTrends(cryptos, stocks), [cryptos, stocks]);
  const volatilities = useMemo(() => detectAllVolatility(cryptos, stocks), [cryptos, stocks]);

  const trendMap = useMemo(() => new Map(trends.map((t) => [t.symbol, t])), [trends]);
  const volMap = useMemo(() => new Map(volatilities.map((v) => [v.symbol, v])), [volatilities]);

  const patterns = useMemo(
    () => scanAdvancedPatterns(cryptos, stocks, trendMap, volMap, scanTick),
    [cryptos, stocks, trendMap, volMap, scanTick]
  );

  const opportunities = useMemo(
    () =>
      buildOpportunityScanner({
        aiSignals,
        patterns,
        trends,
        volatilities,
        stocks,
        p2pAds,
      }),
    [aiSignals, patterns, trends, volatilities, stocks, p2pAds]
  );

  // ---------------- KPI METRICS ----------------
  const kpi = useMemo(() => {
    const bull = opportunities.filter((o) => o.direction === 'LONG' || o.direction === 'BUY').length;
    const bear = opportunities.filter((o) => o.direction === 'SHORT').length;
    const squeezes = volatilities.filter((v) => v.state === 'Squeeze').length;
    const nonP2p = opportunities.filter((o) => o.market !== 'P2P');
    const avgRR =
      nonP2p.length > 0
        ? nonP2p.reduce((acc, o) => acc + o.riskReward, 0) / nonP2p.length
        : 0;
    return {
      totalOpps: opportunities.length,
      activePatterns: patterns.length,
      bull,
      bear,
      squeezes,
      avgRR,
    };
  }, [opportunities, patterns, volatilities]);

  // ---------------- SCANNER FILTERING ----------------
  const filteredOpps = useMemo(() => {
    const q = scannerSearch.trim().toLowerCase();
    return opportunities.filter((o) => {
      if (marketFilter !== 'ALL' && o.market !== marketFilter) return false;
      if (biasFilter === 'BULL' && o.direction !== 'LONG' && o.direction !== 'BUY') return false;
      if (biasFilter === 'BEAR' && o.direction !== 'SHORT') return false;
      if (biasFilter === 'ARBITRAGE' && o.direction !== 'ARBITRAGE') return false;
      if (o.conviction < minConviction) return false;
      if (
        q &&
        !o.symbol.toLowerCase().includes(q) &&
        !o.name.toLowerCase().includes(q) &&
        !o.pattern.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [opportunities, marketFilter, biasFilter, minConviction, scannerSearch]);

  const activeOpp = useMemo(
    () => filteredOpps.find((o) => o.id === selectedOppId) ?? filteredOpps[0] ?? opportunities[0],
    [filteredOpps, selectedOppId, opportunities]
  );

  const inspectedCandles = useMemo(() => {
    if (!activeOpp || activeOpp.market === 'P2P') return [];
    if (activeOpp.market === 'FUTURES' || activeOpp.market === 'SPOT') {
      return cryptoMap.get(activeOpp.symbol)?.candles ?? [];
    }
    return stockMap.get(activeOpp.symbol)?.candles ?? [];
  }, [activeOpp, cryptoMap, stockMap]);

  const priceLines: PriceLineOverlay[] = useMemo(() => {
    if (!activeOpp || activeOpp.market === 'P2P') return [];
    return [
      {
        price: activeOpp.explanation.tp2,
        label: `TP2 ${formatAssetPrice(activeOpp.explanation.tp2, activeOpp.currency, activeOpp.decimals)}`,
        color: '#0ECB81',
      },
      {
        price: activeOpp.explanation.tp1,
        label: `TP1 ${formatAssetPrice(activeOpp.explanation.tp1, activeOpp.currency, activeOpp.decimals)}`,
        color: '#34D399',
      },
      {
        price: activeOpp.entryPrice,
        label: `Entry ${formatAssetPrice(activeOpp.entryPrice, activeOpp.currency, activeOpp.decimals)}`,
        color: '#38BDF8',
        dashed: false,
      },
      {
        price: activeOpp.stopLoss,
        label: `Stop ${formatAssetPrice(activeOpp.stopLoss, activeOpp.currency, activeOpp.decimals)}`,
        color: '#F6465D',
      },
    ];
  }, [activeOpp]);

  // Risk-based position sizer (with NSE native KSh -> USD FX fix!)
  const riskBudgetUsdt = (metrics.totalEquity * riskPct) / 100;
  const stopDistPct = activeOpp
    ? Math.max(
        0.003,
        Math.abs(activeOpp.entryPrice - activeOpp.stopLoss) / Math.max(0.0001, activeOpp.entryPrice)
      )
    : 0.015;
  const recommendedNotional = Math.min(
    metrics.cashUsdt * (activeOpp?.suggestedLeverage ?? 1) * 0.5,
    riskBudgetUsdt / stopDistPct
  );
  const recommendedMargin = activeOpp?.suggestedLeverage
    ? Math.max(
        25,
        Math.min(metrics.cashUsdt * 0.4, recommendedNotional / activeOpp.suggestedLeverage)
      )
    : Math.max(25, Math.min(metrics.cashUsdt * 0.4, riskBudgetUsdt * 4));

  const isEquityOpp =
    activeOpp &&
    (activeOpp.market === 'US_STOCK' || activeOpp.market === 'ETF' || activeOpp.market === 'NSE');
  const activeEquityObj = isEquityOpp ? stockMap.get(activeOpp.symbol) : undefined;
  const activeEquityFx = activeEquityObj ? equityFxToUsd(activeEquityObj) : 1;
  const recommendedShares = isEquityOpp
    ? Math.max(
        1,
        Math.round(recommendedMargin / activeEquityFx / Math.max(0.01, activeOpp.price))
      )
    : 0;

  const handleExecuteOpportunity = (opp: UnifiedOpportunity) => {
    if (opp.market === 'P2P') {
      onJumpToModule('p2p');
      return;
    }
    if (opp.market === 'FUTURES') {
      openFuturesPosition({
        symbol: opp.symbol,
        side: opp.direction === 'SHORT' ? 'SHORT' : 'LONG',
        marginMode: 'ISOLATED',
        leverage: opp.suggestedLeverage ?? 5,
        marginUsdt: Number(recommendedMargin.toFixed(2)),
        takeProfit: Number(opp.targetPrice.toFixed(opp.decimals)),
        stopLoss: Number(opp.stopLoss.toFixed(opp.decimals)),
      });
    } else if (opp.market === 'SPOT') {
      executeSpotOrder({
        symbol: opp.symbol,
        side: 'BUY',
        usdtAmount: Number(recommendedMargin.toFixed(2)),
      });
    } else {
      const stk = stockMap.get(opp.symbol);
      const fx = stk ? equityFxToUsd(stk) : 1;
      const shares = Math.max(1, Math.round(recommendedMargin / fx / Math.max(0.01, opp.price)));
      executeStockOrder({
        symbol: opp.symbol,
        side: opp.direction === 'SHORT' ? 'SELL' : 'BUY',
        shares,
      });
    }
  };

  const handleGenerateScannerBrief = useCallback(async (opp: UnifiedOpportunity) => {
    setBriefLoadingId(opp.id);
    setBriefError(null);
    try {
      const brief = await fetchDeepAiBrief({
        symbol: opp.symbol,
        name: opp.name,
        market: opp.market,
        currency: opp.currency,
        direction: opp.direction,
        pattern: opp.pattern,
        timeframe: opp.timeframe,
        price: opp.price,
        entryPrice: opp.entryPrice,
        targetPrice: opp.targetPrice,
        stopLoss: opp.stopLoss,
        riskReward: opp.riskReward,
        confidence: opp.conviction,
        trendRegime: opp.trendRegime,
        volatilityState: opp.volatilityState,
        rsi: opp.rsi,
        atrPct: opp.atrPct,
        bbWidthPct: opp.bbWidthPct,
        emaTrend: opp.emaTrend,
        volumeRatio: opp.volumeRatio,
        extraContext: opp.extraContext,
        rationale: opp.rationale,
      });
      setBriefCache((prev) => ({ ...prev, [opp.id]: brief }));
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : 'Unable to generate Deep AI Brief.');
    } finally {
      setBriefLoadingId(null);
    }
  }, []);

  // Automatically pair Opportunity Scanner selection with Deep AI Brief once per setup when Auto-Analyze is ON
  useEffect(() => {
    if (activeTab !== 'scanner' || !autoAnalyzeSelected || !activeOpp) return;
    if (activeOpp.price <= 0 || briefLoadingId !== null) return;
    if (briefCache[activeOpp.id]) return;
    if (autoAttemptedRef.current.has(activeOpp.id)) return;
    autoAttemptedRef.current.add(activeOpp.id);
    void handleGenerateScannerBrief(activeOpp);
  }, [activeTab, autoAnalyzeSelected, activeOpp, briefCache, briefLoadingId, handleGenerateScannerBrief]);

  const handleExportScannerCsv = () => {
    downloadCsv(
      `ai-opportunity-scanner-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Symbol',
        'Name',
        'Market',
        'Currency',
        'Direction',
        'Source',
        'Pattern',
        'Timeframe',
        'Grade',
        'Conviction %',
        'Price',
        'Entry',
        'Target',
        'Stop Loss',
        'R:R',
        'Trend Regime',
        'Volatility State',
        'RSI',
        'ATR %',
      ],
      filteredOpps.map((o) => [
        o.symbol,
        o.name,
        o.market,
        o.currency,
        o.direction,
        o.source,
        o.pattern,
        o.timeframe,
        o.grade,
        o.conviction.toFixed(0),
        o.price.toFixed(o.decimals),
        o.entryPrice.toFixed(o.decimals),
        o.targetPrice.toFixed(o.decimals),
        o.stopLoss.toFixed(o.decimals),
        o.riskReward.toFixed(2),
        o.trendRegime,
        o.volatilityState,
        o.rsi.toFixed(1),
        o.atrPct.toFixed(2),
      ])
    );
  };

  // ---------------- PATTERN GALLERY FILTERING ----------------
  const filteredPatterns = useMemo(() => {
    const q = patSearch.trim().toLowerCase();
    return patterns.filter((p) => {
      if (patUniverse !== 'ALL' && p.universe !== patUniverse) return false;
      if (patBias !== 'ALL' && p.bias !== patBias) return false;
      if (patCategory !== 'ALL' && p.category !== patCategory) return false;
      if (p.confidence < patMinConf) return false;
      if (
        q &&
        !p.symbol.toLowerCase().includes(q) &&
        !p.name.toLowerCase().includes(q) &&
        !p.pattern.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [patterns, patUniverse, patBias, patCategory, patMinConf, patSearch]);

  const handleInspectInMulti = (symbol: string) => {
    if (symbol === 'USDT/KES') {
      onJumpToModule('p2p');
      return;
    }
    setMultiSymbol(symbol);
    setActiveTab('multi');
  };

  const handleTrackPattern = (p: EnrichedChartPattern) => {
    const verdict: 'Strong Buy' | 'Buy' | 'Sell' | 'Strong Sell' =
      p.bias === 'BEARISH'
        ? p.confidence >= 80
          ? 'Strong Sell'
          : 'Sell'
        : p.confidence >= 80
          ? 'Strong Buy'
          : 'Buy';
    trackSpotSignal({
      symbol: p.symbol,
      pattern: p.pattern,
      verdict,
      timeframe: p.timeframe,
      entryPrice: Number(p.entry.toFixed(p.decimals)),
      targetPrice: Number(p.target.toFixed(p.decimals)),
      stopLoss: Number(p.stopLoss.toFixed(p.decimals)),
    });
  };

  const activeBrief = activeOpp ? briefCache[activeOpp.id] : undefined;

  return (
    <div className="space-y-4">
      {/* Module Header */}
      <div className="rounded-xl border border-[#123B4D] bg-[#061820] px-4 py-4 sm:px-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Brain className="w-5 h-5 text-[#38BDF8]" />
            <span className="px-2 py-0.5 rounded-sm text-[10px] font-mono font-semibold uppercase tracking-wider bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/35">
              Phase 05 · Intelligence &amp; Analytics
            </span>
            <span className="px-2 py-0.5 rounded-sm text-[10px] font-mono font-semibold uppercase tracking-wider bg-white/[0.06] text-[#CBD5E1] border border-white/[0.12]">
              {cryptos.length + stocks.length} Live Assets + P2P
            </span>
          </div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-[#F8FAFC] mt-1">
            Intelligence Trading Research Platform
          </h2>
          <p className="text-xs text-[#9DA7B5] mt-0.5">
            AI chart analysis, pattern recognition, risk management, multi-market opportunity scanner, trading journal &amp; performance reports · Last scan {formatTimeShort(Math.max(lastScanAt, scanTick))}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Auto-scan interval selector */}
          <div className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-[#06070A] p-0.5 text-[11px]">
            <span className="px-2 text-[#64748B] inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {autoScanSec > 0 ? `${countdown}s` : 'Auto'}
            </span>
            {([0, 15, 30, 60] as AutoScanSec[]).map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setAutoScanSec(sec)}
                className={`px-2 py-1 rounded font-mono transition-colors ${
                  autoScanSec === sec
                    ? 'bg-[#38BDF8]/20 text-[#38BDF8] font-semibold'
                    : 'text-[#9DA7B5] hover:text-[#F8FAFC]'
                }`}
              >
                {sec === 0 ? 'Off' : `${sec}s`}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleManualScan}
            disabled={isScanning}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#38BDF8] text-[#06070A] text-xs font-bold hover:bg-[#38BDF8]/90 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            Run Deep Scan &amp; Analyze
          </button>
        </div>
      </div>

      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-3.5 py-3">
          <div className="text-[11px] text-[#9DA7B5]">Total Opportunities</div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#F8FAFC] mt-0.5">
            {kpi.totalOpps}
          </div>
          <div className="text-[10px] text-[#38BDF8] mt-0.5">Ranked cross-market</div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-3.5 py-3">
          <div className="text-[11px] text-[#9DA7B5]">Active Patterns</div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#F8FAFC] mt-0.5">
            {kpi.activePatterns}
          </div>
          <div className="text-[10px] text-[#9DA7B5] mt-0.5">Geometry · Candle · Struct.</div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-3.5 py-3">
          <div className="text-[11px] text-[#9DA7B5]">Bullish / Bearish</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-0.5">
            <span className="text-[#0ECB81]">{kpi.bull}</span>
            <span className="text-[#64748B] mx-1">/</span>
            <span className="text-[#F6465D]">{kpi.bear}</span>
          </div>
          <div className="text-[10px] text-[#9DA7B5] mt-0.5">Directional skew</div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-3.5 py-3">
          <div className="text-[11px] text-[#9DA7B5] flex items-center gap-1">
            <Flame className="w-3 h-3 text-[#F0B90B]" /> Volatility Squeezes
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#F0B90B] mt-0.5">
            {kpi.squeezes}
          </div>
          <div className="text-[10px] text-[#9DA7B5] mt-0.5">BB compression coils</div>
        </div>

        <div className="col-span-2 sm:col-span-1 rounded-xl border border-white/[0.07] bg-[#0B0E13] px-3.5 py-3">
          <div className="text-[11px] text-[#9DA7B5]">Avg Risk / Reward</div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#0ECB81] mt-0.5">
            {kpi.avgRR.toFixed(2)}x
          </div>
          <div className="text-[10px] text-[#9DA7B5] mt-0.5">Across active setups</div>
        </div>
      </div>

      {/* 5-Pillar Segmented Tab Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-white/[0.07]">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const badge =
            tab.id === 'scanner'
              ? kpi.totalOpps
              : tab.id === 'patterns'
                ? kpi.activePatterns
                : tab.id === 'volatility'
                  ? kpi.squeezes
                  : tab.id === 'journal' && store.journalEntries.length > 0
                    ? store.journalEntries.length
                    : null;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-t-lg text-xs font-semibold border-b-2 transition-colors ${
                active
                  ? 'border-[#38BDF8] text-[#38BDF8] bg-[#38BDF8]/[0.08]'
                  : 'border-transparent text-[#9DA7B5] hover:text-[#F8FAFC] hover:bg-white/[0.03]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {badge !== null && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                    active ? 'bg-[#38BDF8]/20 text-[#38BDF8]' : 'bg-white/[0.06] text-[#9DA7B5]'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* PHASE 5 TAB 1: AI CHART ANALYSIS LAB                              */}
      {/* ================================================================= */}
      {activeTab === 'chart' && (
        <AiChartAnalysisLab
          store={store}
          selectedSymbol={multiSymbol}
          onChangeSymbol={setMultiSymbol}
          patterns={patterns}
          onSendToRiskCalc={(prefill) => {
            setRiskPrefill(prefill);
            setActiveTab('risk');
          }}
          onOpenJournalTab={() => setActiveTab('journal')}
          onJumpToModule={onJumpToModule}
        />
      )}

      {/* ================================================================= */}
      {/* PHASE 5 TAB 3: RISK MANAGEMENT WORKBENCH                          */}
      {/* ================================================================= */}
      {activeTab === 'risk' && (
        <RiskManagementWorkbench
          store={store}
          prefill={riskPrefill}
          onJumpToModule={onJumpToModule}
        />
      )}

      {/* ================================================================= */}
      {/* PHASE 5 TAB 5: INTEGRATED TRADING JOURNAL                         */}
      {/* ================================================================= */}
      {activeTab === 'journal' && (
        <TradingJournal store={store} onJumpToModule={onJumpToModule} />
      )}

      {/* ================================================================= */}
      {/* PHASE 5 TAB 6: PERFORMANCE REPORTS SUITE                          */}
      {/* ================================================================= */}
      {activeTab === 'reports' && (
        <PerformanceReportsPanel
          store={store}
          onOpenJournalTab={() => setActiveTab('journal')}
        />
      )}

      {/* ================================================================= */}
      {/* PHASE 5 TAB 4: OPPORTUNITY SCANNER                                */}
      {/* ================================================================= */}
      {activeTab === 'scanner' && (
        <div className="space-y-4">
          {/* Scanner Filters Bar */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 space-y-3">
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
                {(
                  [
                    { id: 'ALL', label: 'All' },
                    { id: 'FUTURES', label: 'Futures' },
                    { id: 'SPOT', label: 'Spot' },
                    { id: 'US_STOCK', label: 'US Stocks' },
                    { id: 'ETF', label: 'ETFs' },
                    { id: 'NSE', label: 'NSE' },
                    { id: 'P2P', label: 'P2P' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMarketFilter(m.id)}
                    className={`shrink-0 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                      marketFilter === m.id
                        ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/40'
                        : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.07] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-md border border-white/[0.07] bg-[#06070A] p-0.5">
                  {(
                    [
                      { id: 'ALL', label: 'All Bias' },
                      { id: 'BULL', label: 'Bullish' },
                      { id: 'BEAR', label: 'Bearish' },
                      { id: 'ARBITRAGE', label: 'Arb' },
                    ] as const
                  ).map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setBiasFilter(b.id)}
                      className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                        biasFilter === b.id
                          ? 'bg-white/[0.12] text-[#F8FAFC]'
                          : 'text-[#9DA7B5] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#06070A] border border-white/[0.07] text-[11px] text-[#9DA7B5]">
                  <span>Min</span>
                  <input
                    type="range"
                    min={55}
                    max={85}
                    step={1}
                    value={minConviction}
                    onChange={(e) => setMinConviction(Number(e.target.value))}
                    className="w-20 accent-[#38BDF8]"
                  />
                  <span className="font-mono tabular-nums text-[#38BDF8] font-semibold w-8 text-right">
                    {minConviction}%
                  </span>
                </label>

                <div className="relative flex-1 sm:w-44">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={scannerSearch}
                    onChange={(e) => setScannerSearch(e.target.value)}
                    placeholder="Search symbol..."
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.07] text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]/50"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setAutoAnalyzeSelected((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
                    autoAnalyzeSelected
                      ? 'border-[#38BDF8]/45 bg-[#38BDF8]/15 text-[#BAE6FD]'
                      : 'border-white/[0.08] bg-[#06070A] text-[#9DA7B5] hover:text-[#F8FAFC]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#38BDF8]" />
                  Auto-Analyze: {autoAnalyzeSelected ? 'ON' : 'OFF'}
                </button>

                <button
                  type="button"
                  onClick={handleExportScannerCsv}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#CBD5E1] hover:text-[#F8FAFC] hover:border-[#38BDF8]/40 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span className="hidden sm:inline">CSV</span>
                </button>
              </div>
            </div>
          </div>

          {/* Live 24/7 Exchange Scan + Integrated AI Synthesis Telemetry */}
          {autopilotLive?.latestScanAnalysis && (
            <div className="rounded-xl border border-[#123B4D] bg-[#07131A] px-4 py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider font-semibold text-[#38BDF8]">
                    <Brain className="w-3.5 h-3.5" />
                    24/7 Wide-Net Binance Scan + 1-Pair AI Analysis
                  </span>
                  {autopilotLive.latestScanAnalysis.universeStats && (
                    <span className="px-1.5 py-0.5 rounded border border-white/[0.14] bg-[#06070A] text-[10px] font-mono tabular-nums text-[#E2E8F0]">
                      {autopilotLive.latestScanAnalysis.universeStats.totalRawPairs} PAIRS SCANNED → {autopilotLive.latestScanAnalysis.universeStats.shortlistedCount} LIQUID
                    </span>
                  )}
                  <span className="px-1.5 py-0.5 rounded border border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[10px] font-mono text-[#6EE7B7]">
                    {autopilotLive.strongSignalsCount}/{autopilotLive.latestSignals.length} STRONG
                  </span>
                  {autopilotLive.latestScanAnalysis.status === 'AI_SYNTHESIZED' && (
                    <span className="px-1.5 py-0.5 rounded border border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[10px] font-mono text-[#BAE6FD]">
                      {autopilotLive.latestScanAnalysis.confirmedCount} AI CONFIRMED
                    </span>
                  )}
                  {(autopilotLive.latestScanAnalysis.shieldBlockedCount > 0 ||
                    autopilotLive.latestScanAnalysis.shieldScaledCount > 0) && (
                    <span className="px-1.5 py-0.5 rounded border border-[#F0B90B]/35 bg-[#F0B90B]/10 text-[10px] font-mono text-[#FDE68A]">
                      SHIELD: {autopilotLive.latestScanAnalysis.shieldBlockedCount} BLOCKED · {autopilotLive.latestScanAnalysis.shieldScaledCount} SCALED
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#CBD5E1] leading-relaxed">
                  {autopilotLive.latestScanAnalysis.marketBrief}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {autopilotLive.latestSignals[0] && (
                  <button
                    type="button"
                    onClick={() => {
                      const topSig = autopilotLive.latestSignals[0];
                      if (topSig) {
                        setMultiSymbol(topSig.symbol);
                        setActiveTab('chart');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#38BDF8]/40 bg-[#38BDF8]/12 hover:bg-[#38BDF8]/20 text-[11px] font-semibold text-[#BAE6FD] cursor-pointer"
                  >
                    <CandlestickIcon className="w-3.5 h-3.5" />
                    Analyze {autopilotLive.latestSignals[0].symbol}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onJumpToModule('autopilot')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-white/[0.12] bg-[#0B0E13] hover:bg-white/[0.06] text-[11px] font-semibold text-[#EAECEF] cursor-pointer"
                >
                  Open 24/7 Autopilot
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Split Layout: Ranked List (Left) + Deep Inspection & Explanation (Right) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* Ranked Opportunities List */}
            <div className="xl:col-span-5 space-y-2 max-h-[820px] overflow-y-auto pr-0.5">
              {filteredOpps.map((opp) => {
                const selected = activeOpp?.id === opp.id;
                const mTag = marketTagStyle(opp.market);
                return (
                  <button
                    key={opp.id}
                    type="button"
                    onClick={() => {
                      setSelectedOppId(opp.id);
                      setBriefError(null);
                    }}
                    className={`w-full text-left rounded-xl border p-3.5 transition-colors space-y-2 ${
                      selected
                        ? 'bg-[#0C1924] border-[#38BDF8]/55'
                        : 'bg-[#0B0E13] border-white/[0.07] hover:border-white/[0.16]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-bold text-sm text-[#F8FAFC]">
                            {opp.symbol}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border ${mTag.cls}`}
                          >
                            {mTag.label}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${directionBadge(
                              opp.direction
                            )}`}
                          >
                            {opp.direction}
                          </span>
                        </div>
                        <div className="text-xs text-[#CBD5E1] font-medium mt-1 truncate">
                          {opp.pattern}
                        </div>
                      </div>

                      <div className="text-right shrink-0 font-mono tabular-nums">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded text-[11px] font-bold border ${gradeBadge(
                            opp.grade
                          )}`}
                        >
                          {opp.grade} · {opp.conviction.toFixed(0)}%
                        </span>
                        <div className="text-[10px] text-[#64748B] mt-1">
                          {opp.source} · {opp.timeframe}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#9DA7B5] pt-1 border-t border-white/[0.05]">
                      <span>{formatAssetPrice(opp.price, opp.currency, opp.decimals)}</span>
                      <span>
                        {opp.market === 'P2P'
                          ? `Spread ${opp.riskReward.toFixed(2)}%`
                          : `R:R ${opp.riskReward.toFixed(2)}x`}
                      </span>
                      <span className="truncate max-w-[110px] font-sans text-[10px]">
                        {opp.volatilityState}
                      </span>
                    </div>
                  </button>
                );
              })}

              {filteredOpps.length === 0 && (
                <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-8 text-center text-xs text-[#64748B]">
                  No setups meet the current conviction or market filters. Lower the minimum conviction slider to broaden the scan.
                </div>
              )}
            </div>

            {/* Right Deep Inspection Panel */}
            <div className="xl:col-span-7 space-y-4">
              {activeOpp ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] p-4 sm:p-5 space-y-4">
                  {/* Top Title Row */}
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-lg font-bold font-mono text-[#F8FAFC]">
                          {activeOpp.symbol}
                        </h3>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                            marketTagStyle(activeOpp.market).cls
                          }`}
                        >
                          {marketTagStyle(activeOpp.market).label}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border ${directionBadge(
                            activeOpp.direction
                          )}`}
                        >
                          {activeOpp.direction}
                          {activeOpp.suggestedLeverage ? ` · ${activeOpp.suggestedLeverage}x` : ''}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono border ${gradeBadge(
                            activeOpp.grade
                          )}`}
                        >
                          {activeOpp.grade} ({activeOpp.conviction.toFixed(0)}%)
                        </span>
                      </div>
                      <div className="text-xs text-[#9DA7B5] mt-1">
                        {activeOpp.name} · <strong className="text-[#E2E8F0]">{activeOpp.pattern}</strong> · {activeOpp.trendRegime} · Vol: {activeOpp.volatilityState}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {activeOpp.market !== 'P2P' && (
                        <button
                          type="button"
                          onClick={() => handleInspectInMulti(activeOpp.symbol)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#38BDF8]/12 border border-[#38BDF8]/30 text-[11px] font-semibold text-[#38BDF8] hover:bg-[#38BDF8]/20 transition-colors"
                        >
                          Full Multi-Analysis <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onJumpToModule(activeOpp.jumpModule, activeOpp.symbol)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.05] border border-white/[0.1] text-[11px] font-medium text-[#E2E8F0] hover:border-white/[0.2] transition-colors"
                      >
                        Terminal <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Live Chart (non-P2P) */}
                  {activeOpp.market !== 'P2P' && inspectedCandles.length > 0 && (
                    <CandlestickChart
                      candles={inspectedCandles}
                      decimals={activeOpp.decimals}
                      height={224}
                      timeframe={scannerTf}
                      onTimeframeChange={setScannerTf}
                      priceLines={priceLines}
                      defaultShowEMA
                      compact
                    />
                  )}

                  {/* Entry / TP1 / TP2 / SL Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
                    <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-2.5">
                      <div className="text-[10px] font-sans text-[#9DA7B5]">
                        {activeOpp.market === 'P2P' ? 'Buy Leg' : 'Entry Price'}
                      </div>
                      <div className="text-sm font-bold text-[#38BDF8] mt-0.5">
                        {formatAssetPrice(activeOpp.entryPrice, activeOpp.currency, activeOpp.decimals)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-2.5">
                      <div className="text-[10px] font-sans text-[#9DA7B5]">
                        {activeOpp.market === 'P2P' ? 'Mid Target' : 'Take Profit 1'}
                      </div>
                      <div className="text-sm font-bold text-[#34D399] mt-0.5">
                        {formatAssetPrice(
                          activeOpp.explanation.tp1,
                          activeOpp.currency,
                          activeOpp.decimals
                        )}
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-2.5">
                      <div className="text-[10px] font-sans text-[#9DA7B5]">
                        {activeOpp.market === 'P2P' ? 'Sell Leg' : 'Take Profit 2'}
                      </div>
                      <div className="text-sm font-bold text-[#0ECB81] mt-0.5">
                        {formatAssetPrice(
                          activeOpp.explanation.tp2,
                          activeOpp.currency,
                          activeOpp.decimals
                        )}
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-2.5">
                      <div className="text-[10px] font-sans text-[#9DA7B5]">
                        {activeOpp.market === 'P2P' ? 'Risk Guard' : 'Stop Loss'}
                      </div>
                      <div className="text-sm font-bold text-[#F6465D] mt-0.5">
                        {formatAssetPrice(activeOpp.stopLoss, activeOpp.currency, activeOpp.decimals)}
                      </div>
                    </div>
                  </div>

                  {/* Why This Setup Is Interesting */}
                  <div className="rounded-xl border border-white/[0.08] bg-[#06070A] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-[#38BDF8]">
                          {activeOpp.explanation.contextTag}
                        </span>
                        <h4 className="text-sm font-bold text-[#F8FAFC]">
                          Why This Setup Is Interesting
                        </h4>
                      </div>
                      <button
                        type="button"
                        disabled={briefLoadingId === activeOpp.id}
                        onClick={() => handleGenerateScannerBrief(activeOpp)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#38BDF8]/15 border border-[#38BDF8]/40 text-[11px] font-semibold text-[#38BDF8] hover:bg-[#38BDF8]/25 disabled:opacity-60 transition-colors"
                      >
                        {briefLoadingId === activeOpp.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Analyzing...
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5" />
                            {activeBrief ? 'Refresh AI Brief' : 'Deep AI Brief'}
                          </>
                        )}
                      </button>
                    </div>

                    <div className="text-xs font-semibold text-[#F8FAFC]">
                      {activeOpp.explanation.headline}
                    </div>
                    <p className="text-xs text-[#CBD5E1] leading-relaxed">
                      {activeOpp.explanation.whyInteresting}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {activeOpp.explanation.confluenceChecks.map((chk, idx) => (
                        <div
                          key={`${chk.label}-${idx}`}
                          className="rounded-lg border border-white/[0.06] bg-[#0B0E13] p-2 flex items-start gap-2"
                        >
                          {chk.impact === 'positive' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#0ECB81] shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 text-[#F0B90B] shrink-0 mt-0.5" />
                          )}
                          <div className="text-[11px]">
                            <div className="font-semibold text-[#F8FAFC]">{chk.label}</div>
                            <div className="text-[#9DA7B5]">{chk.detail}</div>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
                      <div className="rounded-lg border border-[#0ECB81]/20 bg-[#0ECB81]/[0.04] p-2.5">
                        <div className="font-semibold text-[#0ECB81] flex items-center gap-1 mb-0.5">
                          <Target className="w-3 h-3" /> Execution Plan
                        </div>
                        <div className="text-[#CBD5E1]">{activeOpp.explanation.executionPlan}</div>
                      </div>
                      <div className="rounded-lg border border-[#F6465D]/20 bg-[#F6465D]/[0.04] p-2.5">
                        <div className="font-semibold text-[#F6465D] flex items-center gap-1 mb-0.5">
                          <ShieldAlert className="w-3 h-3" /> Invalidation Rule
                        </div>
                        <div className="text-[#CBD5E1]">
                          {activeOpp.explanation.invalidationRule}
                        </div>
                      </div>
                    </div>

                    {briefError && (
                      <div className="rounded-lg border border-[#F0B90B]/30 bg-[#F0B90B]/[0.06] px-3 py-2 text-[11px] text-[#FDE68A] flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-[#F0B90B] shrink-0 mt-0.5" />
                        <span>{briefError}</span>
                      </div>
                    )}

                    {activeBrief && (
                      <div className="rounded-lg border border-[#38BDF8]/40 bg-[#061820] p-3.5 space-y-2">
                        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[#38BDF8]">
                          <span className="inline-flex items-center gap-1">
                            <Sparkles className="w-3 h-3" /> Deep AI Analyst Brief
                          </span>
                          <span className="font-mono text-[#7DD3FC]">
                            {formatTimeShort(activeBrief.generatedAt)}
                          </span>
                        </div>
                        <div className="text-xs font-bold text-[#F8FAFC]">
                          {activeBrief.headline}
                        </div>
                        <p className="text-[11px] text-[#E2E8F0] leading-relaxed">
                          {activeBrief.whyInteresting}
                        </p>
                        {activeBrief.confluenceDrivers.length > 0 && (
                          <ul className="space-y-1 text-[11px] text-[#CBD5E1]">
                            {activeBrief.confluenceDrivers.map((d, i) => (
                              <li key={i} className="flex items-start gap-1.5">
                                <CheckCircle2 className="w-3 h-3 text-[#0ECB81] shrink-0 mt-0.5" />
                                <span>{d}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        <div className="text-[11px] text-[#CBD5E1] pt-1 border-t border-white/[0.08]">
                          <strong className="text-[#0ECB81]">Plan:</strong> {activeBrief.executionPlan}
                        </div>
                        <div className="text-[11px] text-[#CBD5E1]">
                          <strong className="text-[#F6465D]">Invalidation:</strong>{' '}
                          {activeBrief.invalidationRule}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Risk-Based Position Sizer + Demo Execute */}
                  <div className="rounded-xl border border-white/[0.07] bg-[#06070A] p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    {activeOpp.market === 'P2P' ? (
                      <div className="text-xs text-[#CBD5E1]">
                        Live <strong className="text-[#F0B90B]">USDT/KES</strong> merchant spread ready in P2P Command Center.
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-3 flex-1">
                        <label className="space-y-1 block">
                          <span className="text-[10px] text-[#9DA7B5] flex justify-between font-mono">
                            <span>Risk</span>
                            <span className="text-[#38BDF8]">{riskPct.toFixed(1)}%</span>
                          </span>
                          <input
                            type="range"
                            min={0.5}
                            max={5}
                            step={0.5}
                            value={riskPct}
                            onChange={(e) => setRiskPct(Number(e.target.value))}
                            className="w-full accent-[#38BDF8]"
                          />
                        </label>
                        <div>
                          <div className="text-[10px] text-[#9DA7B5]">Risk Budget</div>
                          <div className="text-xs font-bold font-mono tabular-nums text-[#F8FAFC] mt-0.5">
                            {hideBalances ? '••••' : formatMoney(riskBudgetUsdt, displayCurrency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-[#9DA7B5]">
                            {isEquityOpp ? 'Size / Shares' : 'Rec. Margin'}
                          </div>
                          <div className="text-xs font-bold font-mono tabular-nums text-[#F8FAFC] mt-0.5">
                            {hideBalances ? '••••' : formatMoney(recommendedMargin, displayCurrency)}
                            {isEquityOpp && (
                              <span className="text-[#0ECB81] ml-1">({recommendedShares} sh)</span>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {activeOpp.market !== 'P2P' && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setMultiSymbol(activeOpp.symbol);
                            setActiveTab('chart');
                          }}
                          className="px-2.5 py-2 rounded-md border border-[#38BDF8]/35 bg-[#38BDF8]/12 hover:bg-[#38BDF8]/20 text-[11px] font-semibold text-[#38BDF8] cursor-pointer"
                        >
                          Chart Lab
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRiskPrefill({
                              symbol: activeOpp.symbol,
                              side: activeOpp.direction === 'SHORT' ? 'SHORT' : 'LONG',
                              entry: activeOpp.entryPrice,
                              stopLoss: activeOpp.stopLoss,
                              target: activeOpp.targetPrice,
                            });
                            setActiveTab('risk');
                          }}
                          className="px-2.5 py-2 rounded-md border border-[#F0B90B]/35 bg-[#F0B90B]/12 hover:bg-[#F0B90B]/20 text-[11px] font-semibold text-[#F0B90B] cursor-pointer"
                        >
                          Size Risk
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => handleExecuteOpportunity(activeOpp)}
                      className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md text-xs font-bold shrink-0 transition-colors cursor-pointer ${
                        activeOpp.direction === 'SHORT'
                          ? 'bg-[#F6465D] text-[#F8FAFC] hover:bg-[#F6465D]/90'
                          : activeOpp.market === 'P2P'
                            ? 'bg-[#F0B90B] text-[#06070A] hover:bg-[#F0B90B]/90'
                            : 'bg-[#0ECB81] text-[#06070A] hover:bg-[#0ECB81]/90'
                      }`}
                    >
                      <Zap className="w-3.5 h-3.5" />
                      {activeOpp.market === 'P2P'
                        ? 'Open P2P Desk'
                        : activeOpp.market === 'FUTURES'
                          ? `Demo ${activeOpp.direction} ${activeOpp.suggestedLeverage ?? 5}x`
                          : activeOpp.market === 'SPOT'
                            ? 'Demo Spot Buy'
                            : `Demo ${activeOpp.direction === 'SHORT' ? 'Sell' : 'Buy'} ${recommendedShares} sh`}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-10 text-center text-xs text-[#64748B]">
                  Select an opportunity from the ranked feed to inspect its chart, explanation, and risk sizing.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: AUTO CHART PATTERN RECOGNITION                             */}
      {/* ================================================================= */}
      {activeTab === 'patterns' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 flex flex-col gap-3">
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
                {(
                  [
                    { id: 'ALL', label: 'All Markets' },
                    { id: 'CRYPTO', label: 'Crypto' },
                    { id: 'US_STOCK', label: 'US Stocks' },
                    { id: 'ETF', label: 'ETFs' },
                    { id: 'NSE', label: 'NSE Kenya' },
                  ] as const
                ).map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => setPatUniverse(u.id)}
                    className={`shrink-0 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                      patUniverse === u.id
                        ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/40'
                        : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.07] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {u.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={patCategory}
                  onChange={(e) => setPatCategory(e.target.value as 'ALL' | ExtendedPatternCategory)}
                  className="px-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#E2E8F0] focus:outline-none focus:border-[#38BDF8]/50"
                >
                  <option value="ALL">All Categories</option>
                  <option value="GEOMETRY">Geometry (Triangles / Wedges / H&amp;S)</option>
                  <option value="STRUCTURE">Structure (BOS / Double Top-Bottom)</option>
                  <option value="CANDLE">Candlestick</option>
                  <option value="MOMENTUM">Momentum / Divergence</option>
                </select>

                <select
                  value={patBias}
                  onChange={(e) =>
                    setPatBias(e.target.value as 'ALL' | 'BULLISH' | 'BEARISH' | 'NEUTRAL')
                  }
                  className="px-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#E2E8F0] focus:outline-none focus:border-[#38BDF8]/50"
                >
                  <option value="ALL">All Bias</option>
                  <option value="BULLISH">Bullish</option>
                  <option value="BEARISH">Bearish</option>
                  <option value="NEUTRAL">Neutral</option>
                </select>

                <label className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#06070A] border border-white/[0.07] text-[11px] text-[#9DA7B5]">
                  <span>Conf</span>
                  <input
                    type="range"
                    min={55}
                    max={88}
                    step={1}
                    value={patMinConf}
                    onChange={(e) => setPatMinConf(Number(e.target.value))}
                    className="w-16 accent-[#38BDF8]"
                  />
                  <span className="font-mono tabular-nums text-[#38BDF8] font-semibold">
                    {patMinConf}%
                  </span>
                </label>

                <div className="relative flex-1 sm:w-44">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={patSearch}
                    onChange={(e) => setPatSearch(e.target.value)}
                    placeholder="Search pattern..."
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.07] text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]/50"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {filteredPatterns.map((pat) => {
              const biasCls =
                pat.bias === 'BULLISH'
                  ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30'
                  : pat.bias === 'BEARISH'
                    ? 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30'
                    : 'bg-white/[0.06] text-[#CBD5E1] border-white/[0.12]';
              const jumpMod: ModuleId = pat.universe === 'CRYPTO' ? 'spot' : 'stocks';

              return (
                <div
                  key={pat.id}
                  className="rounded-xl border border-white/[0.08] bg-[#0B0E13] p-4 flex flex-col justify-between gap-3 hover:border-[#38BDF8]/35 transition-colors"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-bold text-sm text-[#F8FAFC]">
                            {pat.symbol}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${biasCls}`}>
                            {pat.bias}
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-mono text-[#9DA7B5] bg-white/[0.05] border border-white/[0.08]">
                            {pat.category}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-[#E2E8F0] mt-1 truncate">
                          {pat.pattern}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 px-1.5 py-0.5 rounded text-[11px] font-bold font-mono tabular-nums border ${gradeBadge(
                          pat.grade
                        )}`}
                      >
                        {pat.grade} · {pat.confidence.toFixed(0)}%
                      </span>
                    </div>

                    {patternSparklineSvg(pat)}

                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span
                        className={`px-1.5 py-0.5 rounded font-semibold border ${statusBadge(
                          pat.status
                        )}`}
                      >
                        {pat.status}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[#CBD5E1] border border-white/[0.07]">
                        {pat.trendRegime}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[#F0B90B]/10 text-[#F0B90B] border border-[#F0B90B]/20">
                        {pat.volatilityState}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums rounded-lg bg-[#06070A] border border-white/[0.06] p-2">
                      <div>
                        <div className="text-[9px] font-sans text-[#64748B]">Entry</div>
                        <div className="text-[#38BDF8] font-semibold">
                          {formatAssetPrice(pat.entry, pat.currency, pat.decimals)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9px] font-sans text-[#64748B]">Target</div>
                        <div className="text-[#0ECB81] font-semibold">
                          {formatAssetPrice(pat.target, pat.currency, pat.decimals)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9px] font-sans text-[#64748B]">Stop ({pat.riskReward.toFixed(1)}x)</div>
                        <div className="text-[#F6465D] font-semibold">
                          {formatAssetPrice(pat.stopLoss, pat.currency, pat.decimals)}
                        </div>
                      </div>
                    </div>

                    <p className="text-[11px] text-[#9DA7B5] leading-relaxed">
                      {pat.whyInteresting}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => {
                        setMultiSymbol(pat.symbol);
                        setActiveTab('chart');
                      }}
                      className="flex-1 px-2.5 py-1.5 rounded-md bg-[#38BDF8]/12 border border-[#38BDF8]/30 text-[11px] font-semibold text-[#38BDF8] hover:bg-[#38BDF8]/20 transition-colors cursor-pointer"
                    >
                      AI Chart
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRiskPrefill({
                          symbol: pat.symbol,
                          side: pat.bias === 'BEARISH' ? 'SHORT' : 'LONG',
                          entry: pat.entry,
                          stopLoss: pat.stopLoss,
                          target: pat.target,
                        });
                        setActiveTab('risk');
                      }}
                      className="px-2.5 py-1.5 rounded-md bg-[#F0B90B]/12 border border-[#F0B90B]/30 text-[11px] font-semibold text-[#F0B90B] hover:bg-[#F0B90B]/20 transition-colors cursor-pointer"
                    >
                      Size Risk
                    </button>
                    <button
                      type="button"
                      onClick={() => handleInspectInMulti(pat.symbol)}
                      className="px-2 py-1.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-[11px] font-medium text-[#CBD5E1] hover:text-[#F8FAFC] transition-colors cursor-pointer"
                    >
                      5-Pillar
                    </button>
                    {pat.universe === 'CRYPTO' && (
                      <button
                        type="button"
                        onClick={() => handleTrackPattern(pat)}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md bg-[#0ECB81]/12 border border-[#0ECB81]/30 text-[11px] font-semibold text-[#0ECB81] hover:bg-[#0ECB81]/20 transition-colors cursor-pointer"
                      >
                        <BookmarkPlus className="w-3 h-3" /> Track
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onJumpToModule(jumpMod, pat.symbol)}
                      className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-[11px] font-medium text-[#CBD5E1] hover:text-[#F8FAFC] transition-colors cursor-pointer"
                    >
                      Trade <ArrowUpRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {filteredPatterns.length === 0 && (
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-10 text-center text-xs text-[#64748B]">
              No active chart patterns match the current filters. Try lowering the confidence threshold or switching categories.
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: MARKET TREND CLASSIFICATION                                */}
      {/* ================================================================= */}
      {activeTab === 'trends' && (
        <TrendVolatilityPanels
          view="trends"
          trends={trends}
          volatilities={volatilities}
          onInspectSymbol={handleInspectInMulti}
          onJumpToModule={onJumpToModule}
        />
      )}

      {/* ================================================================= */}
      {/* TAB 4: VOLATILITY DETECTION                                       */}
      {/* ================================================================= */}
      {activeTab === 'volatility' && (
        <TrendVolatilityPanels
          view="volatility"
          trends={trends}
          volatilities={volatilities}
          onInspectSymbol={handleInspectInMulti}
          onJumpToModule={onJumpToModule}
        />
      )}

      {/* ================================================================= */}
      {/* TAB 5: MULTI-ANALYSIS                                             */}
      {/* ================================================================= */}
      {activeTab === 'multi' && (
        <MultiAnalysisPanel
          store={store}
          selectedSymbol={multiSymbol}
          onChangeSymbol={setMultiSymbol}
          patterns={patterns}
          onJumpToModule={onJumpToModule}
        />
      )}
    </div>
  );
};
