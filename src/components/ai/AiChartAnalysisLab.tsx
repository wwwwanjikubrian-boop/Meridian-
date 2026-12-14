import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookmarkPlus,
  Brain,
  Calculator,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Candle, ModuleId, Timeframe } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import {
  AiChartAnalysisResult,
  binanceApi,
} from '../../services/binanceClient';
import { CandlestickChart, PriceLineOverlay } from '../CandlestickChart';
import {
  analyzeCandles,
  computeTrendAndSupportResistance,
} from '../../utils/indicators';
import { EnrichedChartPattern, formatAssetPrice } from '../../utils/aiMarketEngine';
import { isNseAsset } from '../../utils/equityFundamentals';
import { formatPct } from '../../utils/format';
import { useAuth } from '../../contexts/AuthContext';

export interface RiskCalculatorPrefill {
  symbol: string;
  side: 'LONG' | 'SHORT';
  entry: number;
  stopLoss: number;
  target: number;
}

interface AiChartAnalysisLabProps {
  store: TradingStore;
  selectedSymbol: string;
  onChangeSymbol: (symbol: string) => void;
  patterns: EnrichedChartPattern[];
  onSendToRiskCalc: (prefill: RiskCalculatorPrefill) => void;
  onOpenJournalTab: () => void;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

type AssetOption = {
  symbol: string;
  name: string;
  group: 'CRYPTO' | 'US_STOCK' | 'ETF' | 'NSE';
  marketLabel: string;
  currency: 'USD' | 'KES';
  decimals: number;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  candles: Candle[];
};

const CHART_TIMEFRAMES: Timeframe[] = ['5m', '15m', '30m', '1H', '4H', '1D'];
const QUICK_PROMPTS = [
  'Is this breakout clean or extended?',
  'Best pullback entry near support?',
  'Where does the setup invalidate?',
  'Check volatility squeeze direction',
];

function formatEatStamp(ts: number): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Nairobi',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
  }
}

export const AiChartAnalysisLab: React.FC<AiChartAnalysisLabProps> = ({
  store,
  selectedSymbol,
  onChangeSymbol,
  patterns,
  onSendToRiskCalc,
  onOpenJournalTab,
  onJumpToModule,
}) => {
  const auth = useAuth();
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [timeframe, setTimeframe] = useState<Timeframe>('1H');
  const [groupFilter, setGroupFilter] = useState<'ALL' | AssetOption['group']>('ALL');
  const [search, setSearch] = useState('');
  const [showSrLines, setShowSrLines] = useState(true);
  const [showAiLevels, setShowAiLevels] = useState(true);
  const [focusNote, setFocusNote] = useState('');
  const [candlesLoading, setCandlesLoading] = useState(false);

  const [analysisCache, setAnalysisCache] = useState<Record<string, AiChartAnalysisResult>>({});
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [loggedNote, setLoggedNote] = useState<string | null>(null);

  const fetchedCandleKeysRef = useRef<Set<string>>(new Set());

  const allAssets = useMemo<AssetOption[]>(() => {
    const cryptoOpts: AssetOption[] = store.cryptos.map((c) => ({
      symbol: c.symbol,
      name: c.name,
      group: 'CRYPTO',
      marketLabel: 'BINANCE CRYPTO',
      currency: 'USD',
      decimals: c.decimals,
      price: c.price,
      open24h: c.open24h,
      high24h: c.high24h,
      low24h: c.low24h,
      candles: c.candles,
    }));
    const stockOpts: AssetOption[] = store.stocks.map((s) => {
      const nse = isNseAsset(s);
      const group: AssetOption['group'] = nse
        ? 'NSE'
        : s.assetType === 'ETF'
          ? 'ETF'
          : 'US_STOCK';
      return {
        symbol: s.symbol,
        name: s.name,
        group,
        marketLabel: nse ? 'NSE KENYA (KSh)' : s.assetType === 'ETF' ? 'BINANCE bSTOCKS ETF' : 'BINANCE bSTOCKS',
        currency: nse ? 'KES' : 'USD',
        decimals: 2,
        price: s.price,
        open24h: s.open24h,
        high24h: s.high24h,
        low24h: s.low24h,
        candles: s.candles,
      };
    });
    return [...cryptoOpts, ...stockOpts];
  }, [store.cryptos, store.stocks]);

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allAssets.filter((a) => {
      if (groupFilter !== 'ALL' && a.group !== groupFilter) return false;
      if (q && !a.symbol.toLowerCase().includes(q) && !a.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allAssets, groupFilter, search]);

  const activeAsset = useMemo(() => {
    const found = allAssets.find((a) => a.symbol === selectedSymbol);
    if (found) return found;
    const upper = selectedSymbol.trim().toUpperCase();
    if (/^[A-Z0-9]{4,16}$/.test(upper)) {
      const base = upper.endsWith('USDT') ? upper.slice(0, -4) : upper;
      return {
        symbol: upper,
        name: `${base} / USDT`,
        group: 'CRYPTO' as const,
        marketLabel: 'BINANCE CRYPTO',
        currency: 'USD' as const,
        decimals: 4,
        price: 0,
        open24h: 0,
        high24h: 0,
        low24h: 0,
        volume24h: 0,
        candles: [],
      };
    }
    return allAssets[0];
  }, [allAssets, selectedSymbol]);

  // Hydrate real OHLCV candles when symbol or timeframe changes (once per key)
  const hydrateCandles = useCallback(
    async (asset: AssetOption, tf: Timeframe, force = false) => {
      const key = `${asset.symbol}:${tf}`;
      if (!force && fetchedCandleKeysRef.current.has(key)) return;
      if (asset.group === 'NSE') return; // NSE uses local KSh reference series

      fetchedCandleKeysRef.current.add(key);
      setCandlesLoading(true);
      try {
        if (asset.group === 'CRYPTO') {
          await store.loadBinanceKlines(asset.symbol, tf);
        } else {
          const res = await binanceApi.getEquityChart(asset.symbol, tf.toLowerCase());
          if (isMountedRef.current && res.ok && res.data.candles.length >= 5) {
            store.applyLiveEquityCandles(asset.symbol, res.data.candles, tf);
          }
        }
      } finally {
        if (isMountedRef.current) setCandlesLoading(false);
      }
    },
    [store]
  );

  useEffect(() => {
    if (!activeAsset) return;
    void hydrateCandles(activeAsset, timeframe, false);
  }, [activeAsset?.symbol, activeAsset?.group, timeframe, hydrateCandles]);

  const tech = useMemo(
    () => analyzeCandles(activeAsset?.candles ?? []),
    [activeAsset?.candles]
  );

  const trendSr = useMemo(
    () =>
      computeTrendAndSupportResistance(
        activeAsset?.candles ?? [],
        activeAsset?.price ?? 0,
        activeAsset?.high24h,
        activeAsset?.low24h
      ),
    [activeAsset?.candles, activeAsset?.price, activeAsset?.high24h, activeAsset?.low24h]
  );

  const symbolPatterns = useMemo(
    () => (activeAsset ? patterns.filter((p) => p.symbol === activeAsset.symbol) : []),
    [patterns, activeAsset]
  );

  const cacheKey = activeAsset ? `${activeAsset.symbol}:${timeframe}` : '';
  const activeAnalysis = cacheKey ? analysisCache[cacheKey] : undefined;

  const change24hPct = activeAsset && activeAsset.open24h > 0
    ? ((activeAsset.price - activeAsset.open24h) / activeAsset.open24h) * 100
    : 0;

  // Deterministic chart price line overlays
  const priceLines = useMemo<PriceLineOverlay[]>(() => {
    if (!activeAsset) return [];
    const lines: PriceLineOverlay[] = [];
    if (showSrLines) {
      for (const r of trendSr.resistances.slice(0, 2)) {
        lines.push({
          price: r.price,
          label: `R · ${r.strength}`,
          color: '#F6465D',
          dashed: true,
        });
      }
      for (const s of trendSr.supports.slice(0, 2)) {
        lines.push({
          price: s.price,
          label: `S · ${s.strength}`,
          color: '#0ECB81',
          dashed: true,
        });
      }
    }
    if (showAiLevels && activeAnalysis) {
      const kl = activeAnalysis.keyLevels;
      lines.push(
        { price: (kl.entryLow + kl.entryHigh) / 2, label: 'AI Entry', color: '#38BDF8', dashed: false },
        { price: kl.stopLoss, label: 'AI Stop', color: '#F6465D', dashed: false },
        { price: kl.tp1, label: 'AI TP1', color: '#0ECB81', dashed: false },
        { price: kl.tp2, label: 'AI TP2', color: '#F0B90B', dashed: true }
      );
    }
    return lines;
  }, [activeAsset, showSrLines, showAiLevels, trendSr, activeAnalysis]);

  const computedAiRR = useMemo(() => {
    if (!activeAnalysis) return null;
    const midEntry = (activeAnalysis.keyLevels.entryLow + activeAnalysis.keyLevels.entryHigh) / 2;
    const risk = Math.abs(midEntry - activeAnalysis.keyLevels.stopLoss);
    const reward = Math.abs(activeAnalysis.keyLevels.tp1 - midEntry);
    const reward2 = Math.abs(activeAnalysis.keyLevels.tp2 - midEntry);
    if (risk <= 1e-9) return null;
    return { rr1: reward / risk, rr2: reward2 / risk, midEntry };
  }, [activeAnalysis]);

  const runAiAnalysis = async (customFocus?: string) => {
    if (!activeAsset || aiLoading) return;
    setAiError(null);
    const quota = await auth.consumeUsageQuota('aiCalls');
    if (!quota.allowed) {
      setAiError(quota.reason ?? 'Daily AI analysis quota reached. Open Launch & Admin to view limits.');
      return;
    }
    setAiLoading(true);
    const note = (customFocus ?? focusNote).trim();
    const res = await binanceApi.analyzeChartWithAi({
      symbol: activeAsset.symbol,
      name: activeAsset.name,
      market: activeAsset.marketLabel,
      currency: activeAsset.currency,
      timeframe,
      price: activeAsset.price,
      change24hPct,
      high24h: activeAsset.high24h,
      low24h: activeAsset.low24h,
      rsi: tech.rsi,
      ema9: trendSr.ema9,
      ema21: trendSr.ema21,
      ema50: trendSr.ema50,
      macdHist: tech.macdHist,
      atrPct: tech.atrPct || 1.2,
      bbRegime: trendSr.bbRegime,
      bbWidthPct: trendSr.bbBandwidthPct,
      trendDirection: trendSr.direction,
      trendStructure: trendSr.structure,
      trendStrength: trendSr.strengthScore,
      supports: trendSr.supports.slice(0, 3).map((s) => s.price),
      resistances: trendSr.resistances.slice(0, 3).map((r) => r.price),
      patterns: symbolPatterns.slice(0, 4).map((p) => `${p.pattern} (${p.bias} ${p.confidence}%)`),
      recentCandles: activeAsset.candles.slice(-24).map((c) => ({
        o: c.open,
        h: c.high,
        l: c.low,
        c: c.close,
        v: c.volume,
      })),
      focusNote: note || undefined,
    });
    if (!isMountedRef.current) return;
    setAiLoading(false);
    if (!res.ok) {
      setAiError(res.error);
      return;
    }
    setAnalysisCache((prev) => ({ ...prev, [cacheKey]: res.data.analysis }));
  };

  const handleLogToJournal = () => {
    if (!activeAsset) return;
    const isBear = activeAnalysis
      ? activeAnalysis.bias === 'BEARISH'
      : tech.verdict === 'Sell' || tech.verdict === 'Strong Sell';
    const atrDist = activeAsset.price * Math.max(0.005, tech.atrPct / 100);
    const entry = activeAnalysis
      ? (activeAnalysis.keyLevels.entryLow + activeAnalysis.keyLevels.entryHigh) / 2
      : activeAsset.price;
    const sl = activeAnalysis
      ? activeAnalysis.keyLevels.stopLoss
      : isBear
        ? entry + atrDist * 1.5
        : entry - atrDist * 1.5;
    const tp = activeAnalysis
      ? activeAnalysis.keyLevels.tp1
      : isBear
        ? entry - atrDist * 2.5
        : entry + atrDist * 2.5;

    store.addJournalEntry({
      symbol: activeAsset.symbol,
      market: activeAsset.group === 'CRYPTO' ? 'FUTURES' : 'STOCKS',
      side: isBear ? 'SHORT' : 'LONG',
      outcome: 'OPEN',
      entryPrice: Number(entry.toFixed(activeAsset.decimals)),
      stopLoss: Number(sl.toFixed(activeAsset.decimals)),
      takeProfit: Number(tp.toFixed(activeAsset.decimals)),
      quantity: activeAsset.group === 'CRYPTO' ? Number((250 / Math.max(0.0001, entry)).toFixed(4)) : 1,
      accountEquityAtEntry: store.metrics.totalEquity,
      pnlUsdt: 0,
      feeUsdt: 0,
      strategy: symbolPatterns.length > 0 ? 'Pattern Setup' : 'Trend Pullback',
      setupTags: [
        `AI ${timeframe}`,
        trendSr.structure,
        ...(symbolPatterns[0] ? [symbolPatterns[0].pattern] : []),
      ].slice(0, 4),
      timeframe,
      entryReason: activeAnalysis
        ? `${activeAnalysis.headline} — ${activeAnalysis.structureSummary}`
        : `${trendSr.direction} (${trendSr.maAlignment}), RSI ${tech.rsi.toFixed(1)}, verdict ${tech.verdict}.`,
      exitReason: activeAnalysis
        ? activeAnalysis.keyLevels.invalidationNote
        : `Target ${formatAssetPrice(tp, activeAsset.currency, activeAsset.decimals)} / Stop ${formatAssetPrice(sl, activeAsset.currency, activeAsset.decimals)}.`,
      exitTrigger: 'Still Open',
      thesis: activeAnalysis
        ? activeAnalysis.headline
        : `${activeAsset.symbol} ${timeframe} ${trendSr.direction} (${tech.verdict})`,
      executionNotes: activeAnalysis
        ? activeAnalysis.momentumRead
        : `RSI ${tech.rsi.toFixed(1)}, ATR ${tech.atrPct.toFixed(2)}%, BB ${trendSr.bbRegime}.`,
      lesson: activeAnalysis?.actionChecklist.slice(0, 2).join(' · ') ?? 'Follow planned stop-loss and scaling rules.',
      mistakes: [],
      emotion: 'Disciplined',
      rating: activeAnalysis ? (activeAnalysis.conviction >= 75 ? 5 : 4) : 3,
      followedPlan: true,
      sessionTag: 'London/NY Overlap',
      mode: store.tradingMode,
    });
    setLoggedNote(`Saved ${activeAsset.symbol} (${timeframe}) thesis to Trading Journal.`);
    window.setTimeout(() => setLoggedNote(null), 4000);
  };

  const handleExportMemo = async () => {
    if (!activeAsset) return;
    const quota = await auth.consumeUsageQuota('reportExports');
    if (!quota.allowed) {
      setAiError(quota.reason ?? 'Daily report export quota reached.');
      return;
    }
    const fmt = (v: number) => formatAssetPrice(v, activeAsset.currency, activeAsset.decimals);
    const lines = [
      `# AI Chart Research Memo — ${activeAsset.symbol} (${timeframe})`,
      `Generated: ${formatEatStamp(Date.now())} EAT · Market: ${activeAsset.marketLabel}`,
      '',
      `## Live Snapshot`,
      `- Price: ${fmt(activeAsset.price)} (${change24hPct >= 0 ? '+' : ''}${change24hPct.toFixed(2)}% 24h)`,
      `- 24h Range: ${fmt(activeAsset.low24h)} – ${fmt(activeAsset.high24h)}`,
      `- Trend: ${trendSr.direction} (${trendSr.structure}, strength ${trendSr.strengthScore}/100)`,
      `- Technical Verdict: ${tech.verdict} | RSI(14): ${tech.rsi.toFixed(1)} | ATR%: ${tech.atrPct.toFixed(2)}% | BB: ${trendSr.bbRegime} (${trendSr.bbBandwidthPct.toFixed(2)}%)`,
      `- EMA 9 / 21 / 50: ${fmt(trendSr.ema9)} / ${fmt(trendSr.ema21)} / ${fmt(trendSr.ema50)}`,
      '',
      `## Detected Patterns`,
      ...(symbolPatterns.length > 0
        ? symbolPatterns.map((p) => `- ${p.pattern} (${p.bias}, ${p.confidence}% conf, ${p.status})`)
        : ['- None flagged on current scan']),
      '',
    ];
    if (activeAnalysis) {
      lines.push(
        `## AI Chart Thesis — ${activeAnalysis.bias} (${activeAnalysis.conviction}% conviction)`,
        `**${activeAnalysis.headline}**`,
        '',
        activeAnalysis.structureSummary,
        '',
        `### Momentum & Volatility`,
        activeAnalysis.momentumRead,
        '',
        `### Key Price Levels`,
        `- Entry Zone: ${fmt(activeAnalysis.keyLevels.entryLow)} – ${fmt(activeAnalysis.keyLevels.entryHigh)}`,
        `- Stop Loss: ${fmt(activeAnalysis.keyLevels.stopLoss)}`,
        `- Take Profit 1: ${fmt(activeAnalysis.keyLevels.tp1)}`,
        `- Take Profit 2: ${fmt(activeAnalysis.keyLevels.tp2)}`,
        `- Invalidation: ${activeAnalysis.keyLevels.invalidationNote}`,
        '',
        `### Scenarios`,
        `- Bull Case: ${activeAnalysis.bullScenario}`,
        `- Bear Case: ${activeAnalysis.bearScenario}`,
        '',
        `### Action Checklist`,
        ...activeAnalysis.actionChecklist.map((c) => `- [ ] ${c}`),
        '',
        `### Risk Notes`,
        ...activeAnalysis.riskNotes.map((r) => `- ${r}`)
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-chart-memo-${activeAsset.symbol.toLowerCase()}-${timeframe.toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!activeAsset) {
    return (
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-8 text-center text-xs text-[#848E9C]">
        No market instruments loaded yet.
      </div>
    );
  }

  const fmtP = (v: number) => formatAssetPrice(v, activeAsset.currency, activeAsset.decimals);

  const openRiskWithActive = () => {
    const isBear = activeAnalysis
      ? activeAnalysis.bias === 'BEARISH'
      : tech.verdict === 'Sell' || tech.verdict === 'Strong Sell';
    const atrDist = activeAsset.price * Math.max(0.006, tech.atrPct / 100);
    const entry = activeAnalysis
      ? (activeAnalysis.keyLevels.entryLow + activeAnalysis.keyLevels.entryHigh) / 2
      : activeAsset.price;
    const stopLoss = activeAnalysis
      ? activeAnalysis.keyLevels.stopLoss
      : isBear
        ? entry + atrDist * 1.5
        : entry - atrDist * 1.5;
    const target = activeAnalysis
      ? activeAnalysis.keyLevels.tp1
      : isBear
        ? entry - atrDist * 2.4
        : entry + atrDist * 2.4;
    onSendToRiskCalc({
      symbol: activeAsset.symbol,
      side: isBear ? 'SHORT' : 'LONG',
      entry: Number(entry.toFixed(activeAsset.decimals)),
      stopLoss: Number(stopLoss.toFixed(activeAsset.decimals)),
      target: Number(target.toFixed(activeAsset.decimals)),
    });
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left Rail: Cross-Asset Instrument Picker */}
      <div className="xl:col-span-3 rounded-xl border border-white/[0.07] bg-[#0B0E13] flex flex-col max-h-[740px]">
        <div className="p-3 border-b border-white/[0.06] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#F8FAFC]">Research Watchlist</span>
            <span className="font-mono text-[10px] text-[#6E7785] tabular-nums">
              {filteredAssets.length} symbols
            </span>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search BTC, NVDA, SPY, SCOM…"
              className="w-full pl-8 pr-2.5 py-1.5 rounded-md border border-white/[0.09] bg-[#06070A] text-xs text-[#F8FAFC] placeholder:text-[#6E7785] focus:outline-none focus:border-[#38BDF8]"
            />
          </div>
          <div className="grid grid-cols-5 gap-1 font-mono text-[9px]">
            {(
              [
                ['ALL', 'All'],
                ['CRYPTO', 'Crypto'],
                ['US_STOCK', 'Stocks'],
                ['ETF', 'ETFs'],
                ['NSE', 'NSE'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setGroupFilter(id)}
                className={`py-1 rounded-sm border cursor-pointer transition-colors ${
                  groupFilter === id
                    ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8] font-semibold'
                    : 'border-white/[0.06] bg-[#080A0F] text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04]">
          {filteredAssets.map((a) => {
            const chg = a.open24h > 0 ? ((a.price - a.open24h) / a.open24h) * 100 : 0;
            const active = a.symbol === activeAsset.symbol;
            const patCount = patterns.filter((p) => p.symbol === a.symbol).length;
            const hasAi = Boolean(analysisCache[`${a.symbol}:${timeframe}`]);
            return (
              <button
                key={a.symbol}
                type="button"
                onClick={() => {
                  onChangeSymbol(a.symbol);
                  setAiError(null);
                }}
                className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                  active ? 'bg-[#38BDF8]/12' : 'hover:bg-white/[0.03]'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={`font-mono text-xs font-semibold ${active ? 'text-[#38BDF8]' : 'text-[#F8FAFC]'}`}>
                      {a.symbol}
                    </span>
                    <span className="font-mono text-[8px] px-1 py-0.2 rounded-sm bg-white/[0.06] text-[#848E9C]">
                      {a.group === 'US_STOCK' ? 'bSTK' : a.group}
                    </span>
                    {hasAi && (
                      <span className="font-mono text-[8px] px-1 py-0.2 rounded-sm bg-[#F0B90B]/15 text-[#F0B90B]">
                        AI
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-[#6E7785] truncate">
                    {a.name}
                    {patCount > 0 ? ` · ${patCount} pat` : ''}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0">
                  <div className="text-[11px] font-medium text-[#EAECEF]">
                    {formatAssetPrice(a.price, a.currency, a.decimals)}
                  </div>
                  <div className={`text-[10px] ${chg >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                    {formatPct(chg)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Column: Live Chart + AI Structured Analysis */}
      <div className="xl:col-span-9 space-y-4 min-w-0">
        {/* Live Chart Card */}
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-lg font-bold text-[#F8FAFC]">
                  {activeAsset.symbol}
                </h3>
                <span className="text-xs text-[#848E9C]">{activeAsset.name}</span>
                <span className="px-1.5 py-0.5 rounded-sm border border-white/[0.1] bg-white/[0.04] font-mono text-[9px] text-[#CBD5E1]">
                  {activeAsset.marketLabel}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded-sm border font-mono text-[9px] font-semibold uppercase ${
                    tech.verdict.includes('Buy')
                      ? 'border-[#0ECB81]/35 bg-[#0ECB81]/12 text-[#0ECB81]'
                      : tech.verdict.includes('Sell')
                        ? 'border-[#F6465D]/35 bg-[#F6465D]/12 text-[#F6465D]'
                        : 'border-white/[0.12] bg-white/[0.05] text-[#CBD5E1]'
                  }`}
                >
                  Quant: {tech.verdict}
                </span>
              </div>
              <div className="flex flex-wrap items-baseline gap-3 font-mono tabular-nums">
                <span className="text-xl font-bold text-[#F8FAFC]">{fmtP(activeAsset.price)}</span>
                <span className={`text-xs font-semibold ${change24hPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                  {formatPct(change24hPct)} (24h)
                </span>
                <span className="text-[11px] text-[#6E7785]">
                  H {fmtP(activeAsset.high24h)} · L {fmtP(activeAsset.low24h)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowSrLines((v) => !v)}
                className={`px-2.5 py-1.5 rounded-md border font-mono text-[10px] cursor-pointer ${
                  showSrLines
                    ? 'border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#0ECB81]'
                    : 'border-white/[0.09] bg-[#080A0F] text-[#848E9C]'
                }`}
              >
                S/R Zones {showSrLines ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => setShowAiLevels((v) => !v)}
                className={`px-2.5 py-1.5 rounded-md border font-mono text-[10px] cursor-pointer ${
                  showAiLevels
                    ? 'border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#38BDF8]'
                    : 'border-white/[0.09] bg-[#080A0F] text-[#848E9C]'
                }`}
              >
                AI Levels {showAiLevels ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => void hydrateCandles(activeAsset, timeframe, true)}
                disabled={candlesLoading || activeAsset.group === 'NSE'}
                className="p-1.5 rounded-md border border-white/[0.09] bg-[#080A0F] text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer disabled:opacity-40"
                title="Refresh live OHLCV candles"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${candlesLoading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() =>
                  onJumpToModule(
                    activeAsset.group === 'CRYPTO' ? 'futures' : 'stocks',
                    activeAsset.symbol
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.05] text-[11px] font-medium text-[#EAECEF] cursor-pointer"
              >
                Trade <ArrowUpRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          <CandlestickChart
            candles={activeAsset.candles}
            decimals={activeAsset.decimals}
            height={330}
            timeframe={timeframe}
            timeframes={CHART_TIMEFRAMES}
            onTimeframeChange={(tf) => setTimeframe(tf)}
            priceLines={priceLines}
            defaultShowEMA={true}
            defaultShowBB={true}
          />

          {/* Compact Quantitative Indicator Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-1 font-mono tabular-nums text-[11px]">
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-2.5 py-2">
              <div className="font-sans text-[10px] text-[#6E7785]">RSI (14)</div>
              <div
                className={`font-semibold mt-0.5 ${
                  tech.rsi >= 68 ? 'text-[#F6465D]' : tech.rsi <= 34 ? 'text-[#0ECB81]' : 'text-[#F8FAFC]'
                }`}
              >
                {tech.rsi.toFixed(1)}
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-2.5 py-2">
              <div className="font-sans text-[10px] text-[#6E7785]">EMA Stack</div>
              <div className="font-semibold text-[#EAECEF] mt-0.5 truncate">{trendSr.maAlignment}</div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-2.5 py-2">
              <div className="font-sans text-[10px] text-[#6E7785]">Structure</div>
              <div className="font-semibold text-[#38BDF8] mt-0.5">{trendSr.structure}</div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-2.5 py-2">
              <div className="font-sans text-[10px] text-[#6E7785]">ATR % (14)</div>
              <div className="font-semibold text-[#F0B90B] mt-0.5">{tech.atrPct.toFixed(2)}%</div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-2.5 py-2">
              <div className="font-sans text-[10px] text-[#6E7785]">Bollinger</div>
              <div className="font-semibold text-[#EAECEF] mt-0.5">
                {trendSr.bbRegime} · {trendSr.bbBandwidthPct.toFixed(1)}%
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-2.5 py-2">
              <div className="font-sans text-[10px] text-[#6E7785]">Nearest S / R</div>
              <div className="font-semibold text-[#CBD5E1] mt-0.5 truncate">
                {trendSr.nearestSupport ? `-${Math.abs(trendSr.nearestSupport.distancePct).toFixed(1)}%` : '—'}
                {' / '}
                {trendSr.nearestResistance ? `+${Math.abs(trendSr.nearestResistance.distancePct).toFixed(1)}%` : '—'}
              </div>
            </div>
          </div>
        </div>

        {/* AI Chart Analyst Control Bar */}
        <div className="rounded-xl border border-[#38BDF8]/30 bg-[#08131A] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Brain className="w-4 h-4 text-[#38BDF8]" />
              <h4 className="text-sm font-semibold text-[#F8FAFC]">
                AI Chart Research Engine
              </h4>
              <span className="font-mono text-[9px] px-1.5 py-0.5 rounded-sm border border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#38BDF8] uppercase">
                Live Candles · {timeframe}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={openRiskWithActive}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#0B0E13] hover:bg-white/[0.06] text-[11px] text-[#EAECEF] cursor-pointer"
              >
                <Calculator className="w-3 h-3 text-[#F0B90B]" />
                Size Position
              </button>
              <button
                type="button"
                onClick={handleLogToJournal}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#0B0E13] hover:bg-white/[0.06] text-[11px] text-[#EAECEF] cursor-pointer"
              >
                <BookmarkPlus className="w-3 h-3 text-[#0ECB81]" />
                Save to Journal
              </button>
              <button
                type="button"
                onClick={handleExportMemo}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#0B0E13] hover:bg-white/[0.06] text-[11px] text-[#EAECEF] cursor-pointer"
              >
                <Download className="w-3 h-3 text-[#38BDF8]" />
                Export Memo
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={focusNote}
              onChange={(e) => setFocusNote(e.target.value)}
              maxLength={180}
              placeholder="Optional analyst focus (e.g. 'Evaluate pullback near EMA21' or 'Key breakout levels')…"
              className="flex-1 px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] placeholder:text-[#6E7785] focus:outline-none focus:border-[#38BDF8]"
            />
            <button
              type="button"
              onClick={() => void runAiAnalysis()}
              disabled={aiLoading}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-bold cursor-pointer disabled:opacity-60 shrink-0"
            >
              {aiLoading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Analyzing {activeAsset.symbol}…</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{activeAnalysis ? 'Re-Analyze Chart' : 'Run AI Chart Analysis'}</span>
                </>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  setFocusNote(q);
                  void runAiAnalysis(q);
                }}
                disabled={aiLoading}
                className="px-2 py-1 rounded-sm border border-white/[0.08] bg-[#0B0E13] hover:border-[#38BDF8]/40 text-[10px] text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>

          {loggedNote && (
            <div className="px-3 py-2 rounded-md border border-[#0ECB81]/35 bg-[#0ECB81]/10 text-xs text-[#0ECB81] flex items-center justify-between gap-2">
              <span>{loggedNote}</span>
              <button
                type="button"
                onClick={onOpenJournalTab}
                className="font-mono text-[11px] underline cursor-pointer"
              >
                Open Journal →
              </button>
            </div>
          )}

          {aiError && (
            <div className="px-3 py-2 rounded-md border border-[#F6465D]/35 bg-[#F6465D]/10 text-xs text-[#FDA4AF] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-[#F6465D]" />
              <span>{aiError}</span>
            </div>
          )}

          {/* AI Structured Report Output */}
          {activeAnalysis ? (
            <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] p-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm border font-bold uppercase ${
                        activeAnalysis.bias === 'BULLISH'
                          ? 'border-[#0ECB81]/40 bg-[#0ECB81]/15 text-[#0ECB81]'
                          : activeAnalysis.bias === 'BEARISH'
                            ? 'border-[#F6465D]/40 bg-[#F6465D]/15 text-[#F6465D]'
                            : 'border-[#F0B90B]/40 bg-[#F0B90B]/15 text-[#F0B90B]'
                      }`}
                    >
                      {activeAnalysis.bias === 'BULLISH' ? (
                        <TrendingUp className="w-3 h-3" />
                      ) : activeAnalysis.bias === 'BEARISH' ? (
                        <TrendingDown className="w-3 h-3" />
                      ) : (
                        <Target className="w-3 h-3" />
                      )}
                      {activeAnalysis.bias}
                    </span>
                    <span className="px-2 py-0.5 rounded-sm bg-white/[0.06] text-[#CBD5E1]">
                      Conviction {activeAnalysis.conviction}/100
                    </span>
                    <span className="text-[#848E9C]">{activeAnalysis.regimeLabel}</span>
                    <span className="text-[#6E7785]">
                      · {formatEatStamp(activeAnalysis.generatedAt)} EAT
                    </span>
                  </div>
                  <h4 className="font-display text-base font-bold text-[#F8FAFC]">
                    {activeAnalysis.headline}
                  </h4>
                </div>
                {computedAiRR && (
                  <div className="font-mono tabular-nums text-right rounded-lg border border-white/[0.07] bg-[#080A0F] px-3 py-1.5">
                    <div className="text-[9px] text-[#6E7785] uppercase">Implied R:R</div>
                    <div className="text-xs font-bold text-[#0ECB81]">
                      1:{computedAiRR.rr1.toFixed(2)} / 1:{computedAiRR.rr2.toFixed(2)}
                    </div>
                  </div>
                )}
              </div>

              {/* Plotted Key Price Levels */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
                <div className="rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/[0.06] p-2.5">
                  <div className="font-sans text-[10px] text-[#7DD3FC]">Entry Zone</div>
                  <div className="text-xs font-bold text-[#F8FAFC] mt-0.5">
                    {fmtP(activeAnalysis.keyLevels.entryLow)} – {fmtP(activeAnalysis.keyLevels.entryHigh)}
                  </div>
                </div>
                <div className="rounded-lg border border-[#F6465D]/30 bg-[#F6465D]/[0.06] p-2.5">
                  <div className="font-sans text-[10px] text-[#FDA4AF]">Stop Loss</div>
                  <div className="text-xs font-bold text-[#F6465D] mt-0.5">
                    {fmtP(activeAnalysis.keyLevels.stopLoss)}
                  </div>
                </div>
                <div className="rounded-lg border border-[#0ECB81]/30 bg-[#0ECB81]/[0.06] p-2.5">
                  <div className="font-sans text-[10px] text-[#6EE7B7]">Take Profit 1</div>
                  <div className="text-xs font-bold text-[#0ECB81] mt-0.5">
                    {fmtP(activeAnalysis.keyLevels.tp1)}
                  </div>
                </div>
                <div className="rounded-lg border border-[#F0B90B]/30 bg-[#F0B90B]/[0.06] p-2.5">
                  <div className="font-sans text-[10px] text-[#FDE68A]">Take Profit 2</div>
                  <div className="text-xs font-bold text-[#F0B90B] mt-0.5">
                    {fmtP(activeAnalysis.keyLevels.tp2)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3 space-y-1">
                  <div className="font-mono text-[10px] text-[#38BDF8] uppercase">Market Structure</div>
                  <p className="text-[#CBD5E1] leading-relaxed">{activeAnalysis.structureSummary}</p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3 space-y-1">
                  <div className="font-mono text-[10px] text-[#A78BFA] uppercase">Momentum &amp; Volatility</div>
                  <p className="text-[#CBD5E1] leading-relaxed">{activeAnalysis.momentumRead}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-[#0ECB81]/20 bg-[#0ECB81]/[0.04] p-3 space-y-1">
                  <div className="font-mono text-[10px] text-[#0ECB81] uppercase font-semibold">
                    Bull Scenario
                  </div>
                  <p className="text-[#CBD5E1] leading-relaxed">{activeAnalysis.bullScenario}</p>
                </div>
                <div className="rounded-lg border border-[#F6465D]/20 bg-[#F6465D]/[0.04] p-3 space-y-1">
                  <div className="font-mono text-[10px] text-[#F6465D] uppercase font-semibold">
                    Bear Scenario
                  </div>
                  <p className="text-[#CBD5E1] leading-relaxed">{activeAnalysis.bearScenario}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="space-y-1.5">
                  <div className="font-mono text-[10px] text-[#848E9C] uppercase flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3 text-[#0ECB81]" />
                    Pre-Trade Checklist
                  </div>
                  <ul className="space-y-1">
                    {activeAnalysis.actionChecklist.map((item, i) => (
                      <li key={i} className="text-[#EAECEF] flex items-start gap-2">
                        <span className="font-mono text-[10px] text-[#0ECB81] mt-0.5">{i + 1}.</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-1.5">
                  <div className="font-mono text-[10px] text-[#848E9C] uppercase flex items-center gap-1">
                    <ShieldAlert className="w-3 h-3 text-[#F0B90B]" />
                    Invalidation &amp; Risk Notes
                  </div>
                  <p className="text-[#FDE68A] text-[11px]">{activeAnalysis.keyLevels.invalidationNote}</p>
                  <ul className="space-y-1">
                    {activeAnalysis.riskNotes.map((r, i) => (
                      <li key={i} className="text-[#9DA7B5] flex items-start gap-2 text-[11px]">
                        <span className="text-[#F6465D]">·</span>
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-white/[0.06] bg-[#0B0E13] p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div>
                <div className="font-mono text-[10px] text-[#848E9C] uppercase">Instant Quant Summary</div>
                <p className="text-[#CBD5E1] mt-1 leading-relaxed">{trendSr.summaryNote}</p>
              </div>
              <div>
                <div className="font-mono text-[10px] text-[#848E9C] uppercase">Active Support / Resistance</div>
                <div className="mt-1 space-y-1 font-mono text-[11px] tabular-nums">
                  {trendSr.resistances.slice(0, 2).map((r) => (
                    <div key={r.id} className="flex justify-between text-[#F6465D]">
                      <span>Res ({r.strength})</span>
                      <span>{fmtP(r.price)}</span>
                    </div>
                  ))}
                  {trendSr.supports.slice(0, 2).map((s) => (
                    <div key={s.id} className="flex justify-between text-[#0ECB81]">
                      <span>Sup ({s.strength})</span>
                      <span>{fmtP(s.price)}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="font-mono text-[10px] text-[#848E9C] uppercase">Patterns on {activeAsset.symbol}</div>
                {symbolPatterns.length > 0 ? (
                  <div className="mt-1 space-y-1">
                    {symbolPatterns.slice(0, 3).map((p) => (
                      <div key={p.id} className="flex items-center justify-between text-[11px]">
                        <span className="text-[#EAECEF] truncate">{p.pattern}</span>
                        <span
                          className={`font-mono text-[10px] shrink-0 ml-2 ${
                            p.bias === 'BULLISH' ? 'text-[#0ECB81]' : p.bias === 'BEARISH' ? 'text-[#F6465D]' : 'text-[#38BDF8]'
                          }`}
                        >
                          {p.confidence}%
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[#6E7785] mt-1 text-[11px]">
                    Click <strong className="text-[#F0B90B]">Run AI Chart Analysis</strong> above to plot AI entry, stop-loss, and TP1/TP2 zones on the chart.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
