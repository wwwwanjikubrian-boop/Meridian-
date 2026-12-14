import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Bell,
  CandlestickChart as CandleIcon,
  Check,
  Database,
  Download,
  Pause,
  Play,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AISignal, Candle, ModuleId, Timeframe } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import { CandlestickChart, PriceLineOverlay } from '../CandlestickChart';
import { analyzeCandles, computeEMA, computeRSI } from '../../utils/indicators';
import {
  FIAT_REFERENCE_RATES,
  downloadCsv,
  formatCompactNumber,
  formatDateTime,
  formatPct,
  formatPrice,
  formatTimeShort,
} from '../../utils/format';

export type Level1Stage = 'collect' | 'monitor' | 'opportunity' | 'chart';

interface Level1PipelineProps {
  store: TradingStore;
  activeStage: Level1Stage;
  onStageChange: (stage: Level1Stage) => void;
  queuedSignalIds: string[];
  onToggleQueueSignal: (sigId: string) => void;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
  onGoToLevel2: () => void;
}

interface UnifiedInstrument {
  symbol: string;
  displaySymbol: string;
  name: string;
  group: 'CRYPTO' | 'STOCK' | 'ETF';
  sourceLabel: string;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  changePct: number;
  volume24h: number;
  decimals: number;
  candles: Candle[];
  extraLabel: string;
  extraValue: string;
  targetMod: ModuleId;
}

interface SnapshotBatch {
  id: string;
  timestamp: number;
  records: number;
  candles: number;
  kshSpreadPct: number;
}

const MiniSparkline: React.FC<{ values: number[]; positive: boolean }> = ({ values, positive }) => {
  const safeVals = values.filter((v) => Number.isFinite(v));
  if (safeVals.length < 2) return null;
  const w = 74;
  const h = 22;
  const min = Math.min(...safeVals);
  const max = Math.max(...safeVals);
  const span = Math.max(0.00001, max - min);
  const pts = safeVals
    .map((v, i) => {
      const x = (i / (safeVals.length - 1)) * w;
      const y = h - 2 - ((v - min) / span) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="inline-block overflow-visible" aria-hidden="true">
      <polyline
        fill="none"
        stroke={positive ? '#0ECB81' : '#F6465D'}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
};

function verdictTone(verdict: string): string {
  if (verdict.includes('Buy')) return 'text-[#0ECB81]';
  if (verdict.includes('Sell')) return 'text-[#F6465D]';
  return 'text-[#F0B90B]';
}

export const Level1Pipeline: React.FC<Level1PipelineProps> = ({
  store,
  activeStage,
  onStageChange,
  queuedSignalIds,
  onToggleQueueSignal,
  onJumpToModule,
  onGoToLevel2,
}) => {
  const {
    cryptos,
    stocks,
    p2pAds,
    aiSignals,
    favorites,
    toggleFavorite,
    isLiveFeed,
    setIsLiveFeed,
    lastScanAt,
    isScanning,
    triggerDeepScan,
    spotAlerts,
    addSpotAlert,
    removeSpotAlert,
    rearmSpotAlert,
    stockAlerts,
    addStockAlert,
    removeStockAlert,
    rearmStockAlert,
    trackSpotSignal,
    futuresPositions,
    spotHoldings,
    stockHoldings,
  } = store;

  // Stage 1: Feed toggles & snapshot logs
  const [enabledFeeds, setEnabledFeeds] = useState({
    crypto: true,
    stocks: true,
    etfs: true,
    p2p: true,
  });
  const [collectFilter, setCollectFilter] = useState<'ALL' | 'CRYPTO' | 'STOCK' | 'ETF'>('ALL');
  const [collectSearch, setCollectSearch] = useState('');

  // Stage 2: Price monitor & inline alert state
  const [monitorFilter, setMonitorFilter] = useState<'ALL' | 'WATCHLIST' | 'CRYPTO' | 'STOCK' | 'ETF' | 'MOVERS'>('ALL');
  const [monitorSearch, setMonitorSearch] = useState('');
  const [alertTargetSym, setAlertTargetSym] = useState<string>('BTCUSDT');
  const [alertCond, setAlertCond] = useState<'ABOVE' | 'BELOW'>('ABOVE');
  const [alertPrice, setAlertPrice] = useState<string>('98000');
  const [alertNote, setAlertNote] = useState<string>('');

  // Stage 3: Opportunity identification filters
  const [oppMarket, setOppMarket] = useState<'ALL' | AISignal['market']>('ALL');
  const [oppBias, setOppBias] = useState<'ALL' | 'BULL' | 'BEAR' | 'ARBITRAGE'>('ALL');
  const [minConfidence, setMinConfidence] = useState<number>(60);
  const [minRR, setMinRR] = useState<number>(0);

  // Stage 4: Chart analysis state
  const [chartSymbol, setChartSymbol] = useState<string>('BTCUSDT');
  const [chartTimeframe, setChartTimeframe] = useState<Timeframe>('1H');
  const [showSignalLines, setShowSignalLines] = useState<boolean>(true);
  const [showPivotLines, setShowPivotLines] = useState<boolean>(true);
  const [showAlertLines, setShowAlertLines] = useState<boolean>(true);

  // Unified instrument index (29 live streaming instruments)
  const allInstruments = useMemo<UnifiedInstrument[]>(() => {
    const cList: UnifiedInstrument[] = cryptos.map((c) => ({
      symbol: c.symbol,
      displaySymbol: `${c.base}/USDT`,
      name: c.name,
      group: 'CRYPTO',
      sourceLabel: 'Binance Spot / Perp',
      price: c.price,
      open24h: c.open24h,
      high24h: c.high24h,
      low24h: c.low24h,
      changePct: c.open24h > 0 ? ((c.price - c.open24h) / c.open24h) * 100 : 0,
      volume24h: c.volume24h,
      decimals: c.decimals,
      candles: c.candles,
      extraLabel: 'Funding',
      extraValue: `${c.fundingRate >= 0 ? '+' : ''}${(c.fundingRate * 100).toFixed(4)}%`,
      targetMod: 'futures',
    }));

    const sList: UnifiedInstrument[] = stocks.map((s) => ({
      symbol: s.symbol,
      displaySymbol: s.symbol,
      name: s.name,
      group: s.assetType === 'ETF' ? 'ETF' : 'STOCK',
      sourceLabel: s.exchange,
      price: s.price,
      open24h: s.open24h,
      high24h: s.high24h,
      low24h: s.low24h,
      changePct: s.open24h > 0 ? ((s.price - s.open24h) / s.open24h) * 100 : 0,
      volume24h: s.volume24h,
      decimals: 2,
      candles: s.candles,
      extraLabel: s.assetType === 'ETF' ? 'Exp. Ratio' : 'Div Yield',
      extraValue: s.expenseRatio ?? (s.dividendYield > 0 ? `${s.dividendYield.toFixed(2)}%` : '—'),
      targetMod: 'stocks',
    }));

    return [...cList, ...sList];
  }, [cryptos, stocks]);

  const instrumentMap = useMemo(() => {
    const m = new Map<string, UnifiedInstrument>();
    allInstruments.forEach((i) => m.set(i.symbol, i));
    return m;
  }, [allInstruments]);

  // P2P KSh/USDT feed summary
  const p2pKesStats = useMemo(() => {
    const active = p2pAds.filter((a) => a.fiat === 'KES' && a.active !== false);
    const buys = active.filter((a) => a.side === 'BUY');
    const sells = active.filter((a) => a.side === 'SELL');
    const bestBuy = buys.length ? Math.min(...buys.map((a) => a.price)) : FIAT_REFERENCE_RATES.KES.rate;
    const bestSell = sells.length ? Math.max(...sells.map((a) => a.price)) : FIAT_REFERENCE_RATES.KES.rate;
    const spreadPct = bestBuy > 0 ? ((bestSell - bestBuy) / bestBuy) * 100 : 0;
    const depthUsdt = active.reduce((s, a) => s + a.available, 0);
    return { count: active.length, bestBuy, bestSell, spreadPct, depthUsdt };
  }, [p2pAds]);

  // Stage 1: Snapshot ingestion metrics & log
  const feedTotals = useMemo(() => {
    const cryptoCandles = enabledFeeds.crypto
      ? cryptos.reduce((s, c) => s + c.candles.length, 0)
      : 0;
    const equityStocks = stocks.filter((s) => s.assetType === 'STOCK');
    const equityEtfs = stocks.filter((s) => s.assetType === 'ETF');
    const stockCandles = enabledFeeds.stocks
      ? equityStocks.reduce((s, x) => s + x.candles.length, 0)
      : 0;
    const etfCandles = enabledFeeds.etfs
      ? equityEtfs.reduce((s, x) => s + x.candles.length, 0)
      : 0;
    const activeCount =
      (enabledFeeds.crypto ? cryptos.length : 0) +
      (enabledFeeds.stocks ? equityStocks.length : 0) +
      (enabledFeeds.etfs ? equityEtfs.length : 0) +
      (enabledFeeds.p2p ? p2pKesStats.count : 0);
    const cryptoVol = cryptos.reduce((s, c) => s + c.volume24h, 0);
    const equityVol = stocks.reduce((s, x) => s + x.volume24h, 0);
    return {
      totalCandles: cryptoCandles + stockCandles + etfCandles,
      activeCount,
      cryptoVol,
      equityVol,
      equityStocksCount: equityStocks.length,
      equityEtfsCount: equityEtfs.length,
    };
  }, [cryptos, stocks, enabledFeeds, p2pKesStats.count]);

  const [snapshots, setSnapshots] = useState<SnapshotBatch[]>(() => {
    const now = Date.now();
    return [
      { id: 'SNP-409', timestamp: now - 2 * 60_000, records: 40, candles: 1796, kshSpreadPct: 0.72 },
      { id: 'SNP-408', timestamp: now - 17 * 60_000, records: 40, candles: 1796, kshSpreadPct: 0.69 },
      { id: 'SNP-407', timestamp: now - 32 * 60_000, records: 40, candles: 1796, kshSpreadPct: 0.74 },
    ];
  });

  const handleCaptureSnapshot = () => {
    const nextNum = 410 + snapshots.length - 3;
    setSnapshots((prev) => [
      {
        id: `SNP-${nextNum}`,
        timestamp: Date.now(),
        records: feedTotals.activeCount,
        candles: feedTotals.totalCandles,
        kshSpreadPct: Number(p2pKesStats.spreadPct.toFixed(2)),
      },
      ...prev.slice(0, 7),
    ]);
    triggerDeepScan();
  };

  const collectedRows = useMemo(() => {
    const q = collectSearch.trim().toLowerCase();
    return allInstruments.filter((inst) => {
      if (inst.group === 'CRYPTO' && !enabledFeeds.crypto) return false;
      if (inst.group === 'STOCK' && !enabledFeeds.stocks) return false;
      if (inst.group === 'ETF' && !enabledFeeds.etfs) return false;
      if (collectFilter !== 'ALL' && inst.group !== collectFilter) return false;
      if (!q) return true;
      return (
        inst.symbol.toLowerCase().includes(q) ||
        inst.name.toLowerCase().includes(q) ||
        inst.sourceLabel.toLowerCase().includes(q)
      );
    });
  }, [allInstruments, enabledFeeds, collectFilter, collectSearch]);

  const handleExportSnapshotCsv = () => {
    downloadCsv(
      'level1-market-data-snapshot.csv',
      ['Symbol', 'Name', 'Asset Class', 'Source', 'Price', '24h Open', '24h High', '24h Low', '24h Change %', '24h Volume', 'Candles', 'Extra'],
      collectedRows.map((r) => [
        r.symbol,
        r.name,
        r.group,
        r.sourceLabel,
        r.price,
        r.open24h,
        r.high24h,
        r.low24h,
        r.changePct.toFixed(2),
        Math.round(r.volume24h),
        r.candles.length,
        `${r.extraLabel}: ${r.extraValue}`,
      ])
    );
  };

  // Stage 2: Monitoring prices computations
  const monitorHighlights = useMemo(() => {
    if (allInstruments.length === 0) return null;
    const byChg = [...allInstruments].sort((a, b) => b.changePct - a.changePct);
    const byAtr = [...allInstruments]
      .map((i) => ({ inst: i, atr: analyzeCandles(i.candles).atrPct }))
      .sort((a, b) => b.atr - a.atr);
    return {
      topGainer: byChg[0],
      topDecliner: byChg[byChg.length - 1],
      mostVolatile: byAtr[0],
    };
  }, [allInstruments]);

  const monitoredRows = useMemo(() => {
    const q = monitorSearch.trim().toLowerCase();
    return allInstruments.filter((inst) => {
      if (monitorFilter === 'WATCHLIST' && !favorites.includes(inst.symbol)) return false;
      if (monitorFilter === 'CRYPTO' && inst.group !== 'CRYPTO') return false;
      if (monitorFilter === 'STOCK' && inst.group !== 'STOCK') return false;
      if (monitorFilter === 'ETF' && inst.group !== 'ETF') return false;
      if (monitorFilter === 'MOVERS' && Math.abs(inst.changePct) < 2) return false;
      if (!q) return true;
      return inst.symbol.toLowerCase().includes(q) || inst.name.toLowerCase().includes(q);
    });
  }, [allInstruments, monitorFilter, favorites, monitorSearch]);

  const unifiedAlerts = useMemo(() => {
    const c = spotAlerts.map((a) => ({ ...a, kind: 'CRYPTO' as const }));
    const s = stockAlerts.map((a) => ({ ...a, kind: 'EQUITY' as const }));
    return [...c, ...s].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'ACTIVE' ? -1 : 1;
      return b.createdAt - a.createdAt;
    });
  }, [spotAlerts, stockAlerts]);

  const activeAlertsCount = useMemo(
    () => unifiedAlerts.filter((a) => a.status === 'ACTIVE').length,
    [unifiedAlerts]
  );

  const prefillQuickAlert = (inst: UnifiedInstrument) => {
    setAlertTargetSym(inst.symbol);
    setAlertCond('ABOVE');
    setAlertPrice((inst.price * 1.02).toFixed(inst.decimals));
  };

  const handleCreateUnifiedAlert = (e: React.FormEvent) => {
    e.preventDefault();
    const target = parseFloat(alertPrice);
    if (!Number.isFinite(target) || target <= 0) return;
    const inst = instrumentMap.get(alertTargetSym);
    if (!inst) return;
    if (inst.group === 'CRYPTO') {
      addSpotAlert({ symbol: inst.symbol, condition: alertCond, targetPrice: target, note: alertNote });
    } else {
      addStockAlert({ symbol: inst.symbol, condition: alertCond, targetPrice: target, note: alertNote });
    }
    setAlertNote('');
  };

  // Stage 3: Qualified opportunities
  const qualifiedOpportunities = useMemo(() => {
    return aiSignals.filter((s) => {
      if (s.market === 'FUTURES' || s.market === 'SPOT') {
        if (!enabledFeeds.crypto) return false;
      }
      if (s.market === 'STOCKS' && !enabledFeeds.stocks && !enabledFeeds.etfs) return false;
      if (s.market === 'P2P' && !enabledFeeds.p2p) return false;
      if (oppMarket !== 'ALL' && s.market !== oppMarket) return false;
      if (oppBias === 'BULL' && s.direction !== 'LONG' && s.direction !== 'BUY') return false;
      if (oppBias === 'BEAR' && s.direction !== 'SHORT') return false;
      if (oppBias === 'ARBITRAGE' && s.direction !== 'ARBITRAGE') return false;
      if (s.confidence < minConfidence) return false;
      if (s.riskReward < minRR) return false;
      return true;
    });
  }, [aiSignals, enabledFeeds, oppMarket, oppBias, minConfidence, minRR]);

  const oppSummary = useMemo(() => {
    const bull = qualifiedOpportunities.filter((s) => s.direction === 'LONG' || s.direction === 'BUY').length;
    const bear = qualifiedOpportunities.filter((s) => s.direction === 'SHORT').length;
    const arb = qualifiedOpportunities.filter((s) => s.direction === 'ARBITRAGE').length;
    const avgRR =
      qualifiedOpportunities.length > 0
        ? qualifiedOpportunities.reduce((sum, s) => sum + s.riskReward, 0) / qualifiedOpportunities.length
        : 0;
    const totalDir = Math.max(1, bull + bear);
    return {
      bull,
      bear,
      arb,
      bullPct: (bull / totalDir) * 100,
      avgRR,
      top: qualifiedOpportunities[0] ?? null,
    };
  }, [qualifiedOpportunities]);

  // Stage 4: Chart Analysis instrument & indicators
  const chartInst = instrumentMap.get(chartSymbol) ?? allInstruments[0];
  const chartSignal = useMemo(
    () => aiSignals.find((s) => s.symbol === chartInst?.symbol && s.market !== 'P2P') ?? null,
    [aiSignals, chartInst?.symbol]
  );
  const chartTech = useMemo(
    () => (chartInst ? analyzeCandles(chartInst.candles) : null),
    [chartInst]
  );

  const chartPivots = useMemo(() => {
    if (!chartInst) return null;
    const h = chartInst.high24h;
    const l = chartInst.low24h;
    const c = chartInst.price;
    const p = (h + l + c) / 3;
    const range = Math.max(0.0001, h - l);
    return {
      r3: h + 2 * (p - l),
      r2: p + range,
      r1: 2 * p - l,
      pivot: p,
      s1: 2 * p - h,
      s2: p - range,
      s3: l - 2 * (h - p),
    };
  }, [chartInst]);

  const chartOscillators = useMemo(() => {
    if (!chartInst || chartInst.candles.length < 20) return [];
    const closes = chartInst.candles.map((c) => c.close);
    const ema12 = computeEMA(closes, 12);
    const ema26 = computeEMA(closes, 26);
    const macdLine = ema12.map((v, i) => v - ema26[i]);
    const signalLine = computeEMA(macdLine, 9);

    const start = Math.max(15, closes.length - 30);
    const out: Array<{ label: string; rsi: number; hist: number }> = [];
    for (let i = start; i < closes.length; i++) {
      const rsi = computeRSI(closes.slice(0, i + 1), 14);
      const hist = macdLine[i] - signalLine[i];
      out.push({
        label: chartInst.candles[i].label,
        rsi: Number(rsi.toFixed(1)),
        hist: Number(hist.toFixed(chartInst.decimals > 2 ? 4 : 3)),
      });
    }
    return out;
  }, [chartInst]);

  const chartMtf = useMemo(() => {
    if (!chartInst) return [];
    const c = chartInst.candles;
    const len = c.length;
    const defs = [
      { tf: '15m', slice: c.slice(Math.max(0, len - 20)) },
      { tf: '1H', slice: c.slice(Math.max(0, len - 36)) },
      { tf: '4H', slice: c.filter((_, i) => i % 2 === 0 || i === len - 1) },
      { tf: '1D', slice: c },
    ];
    return defs.map((d) => ({
      tf: d.tf,
      ...analyzeCandles(d.slice.length >= 16 ? d.slice : c),
    }));
  }, [chartInst]);

  const chartPriceLines = useMemo<PriceLineOverlay[]>(() => {
    if (!chartInst) return [];
    const lines: PriceLineOverlay[] = [];
    if (showSignalLines && chartSignal) {
      lines.push(
        {
          price: chartSignal.targetPrice,
          label: `TP ${formatPrice(chartSignal.targetPrice, chartInst.decimals)}`,
          color: '#0ECB81',
        },
        {
          price: chartSignal.entryPrice,
          label: `Entry ${formatPrice(chartSignal.entryPrice, chartInst.decimals)}`,
          color: '#38BDF8',
          dashed: false,
        },
        {
          price: chartSignal.stopLoss,
          label: `SL ${formatPrice(chartSignal.stopLoss, chartInst.decimals)}`,
          color: '#F6465D',
        }
      );
    }
    if (showPivotLines && chartPivots) {
      lines.push(
        {
          price: chartPivots.r1,
          label: `R1 ${formatPrice(chartPivots.r1, chartInst.decimals)}`,
          color: '#FB7185',
          dashed: true,
        },
        {
          price: chartPivots.pivot,
          label: `P ${formatPrice(chartPivots.pivot, chartInst.decimals)}`,
          color: '#94A3B8',
          dashed: true,
        },
        {
          price: chartPivots.s1,
          label: `S1 ${formatPrice(chartPivots.s1, chartInst.decimals)}`,
          color: '#34D399',
          dashed: true,
        }
      );
    }
    if (showAlertLines) {
      unifiedAlerts
        .filter((a) => a.status === 'ACTIVE' && a.symbol === chartInst.symbol)
        .forEach((a) =>
          lines.push({
            price: a.targetPrice,
            label: `Alert ${a.condition === 'ABOVE' ? '≥' : '≤'} ${formatPrice(a.targetPrice, chartInst.decimals)}`,
            color: '#F0B90B',
            dashed: true,
          })
        );
    }
    // Held position avg entry line
    const fut = futuresPositions.find((p) => p.symbol === chartInst.symbol);
    const spt = spotHoldings.find((h) => h.symbol === chartInst.symbol);
    const stk = stockHoldings.find((h) => h.symbol === chartInst.symbol);
    if (fut) {
      lines.push({
        price: fut.entryPrice,
        label: `${fut.side} Entry ${formatPrice(fut.entryPrice, chartInst.decimals)}`,
        color: '#A78BFA',
      });
    } else if (spt) {
      lines.push({
        price: spt.avgEntry,
        label: `Spot Avg ${formatPrice(spt.avgEntry, chartInst.decimals)}`,
        color: '#F0B90B',
      });
    } else if (stk) {
      lines.push({
        price: stk.avgEntry,
        label: `Avg Cost $${stk.avgEntry.toFixed(2)}`,
        color: '#F0B90B',
      });
    }
    return lines;
  }, [
    chartInst,
    showSignalLines,
    chartSignal,
    showPivotLines,
    chartPivots,
    showAlertLines,
    unifiedAlerts,
    futuresPositions,
    spotHoldings,
    stockHoldings,
  ]);

  const openChartFor = (symbol: string) => {
    if (instrumentMap.has(symbol)) {
      setChartSymbol(symbol);
      onStageChange('chart');
    }
  };

  return (
    <div className="space-y-4">
      {/* Level 1 Four-Stage Selector Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {[
          {
            id: 'collect' as const,
            num: '1.1',
            title: 'Collect Market Data',
            subtitle: `${feedTotals.activeCount} feeds · ${feedTotals.totalCandles.toLocaleString()} candles`,
            icon: <Database className="w-4 h-4 text-[#38BDF8]" />,
          },
          {
            id: 'monitor' as const,
            num: '1.2',
            title: 'Monitoring Prices',
            subtitle: `${allInstruments.length} live · ${activeAlertsCount} active alerts`,
            icon: <Activity className="w-4 h-4 text-[#38BDF8]" />,
          },
          {
            id: 'opportunity' as const,
            num: '1.3',
            title: 'Identify Opportunity',
            subtitle: `${qualifiedOpportunities.length} qualified · ${queuedSignalIds.length} queued`,
            icon: <Radar className="w-4 h-4 text-[#38BDF8]" />,
          },
          {
            id: 'chart' as const,
            num: '1.4',
            title: 'Analysis Chart',
            subtitle: `${chartInst?.displaySymbol ?? 'BTC/USDT'} · ${chartTech?.verdict ?? 'Ready'}`,
            icon: <CandleIcon className="w-4 h-4 text-[#38BDF8]" />,
          },
        ].map((st) => {
          const active = activeStage === st.id;
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => onStageChange(st.id)}
              className={`rounded-xl border px-3.5 py-3 text-left transition-colors cursor-pointer flex items-center gap-3 ${
                active
                  ? 'border-[#38BDF8]/55 bg-[#061820]'
                  : 'border-white/[0.07] bg-[#0B0E13] hover:border-white/[0.15]'
              }`}
            >
              <div className="shrink-0">{st.icon}</div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-mono text-[#38BDF8]">{st.num}</span>
                  <span className="text-xs font-semibold text-[#F8FAFC] truncate">{st.title}</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#848E9C] truncate mt-0.5">
                  {st.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Stage Surface */}
      <section className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
        {/* ================= STAGE 1.1: COLLECT MARKET DATA ================= */}
        {activeStage === 'collect' && (
          <div className="p-4 sm:p-5 space-y-5">
            {/* Ingestion KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Active Records</div>
                <div className="text-sm font-semibold text-[#F8FAFC] mt-1">{feedTotals.activeCount}</div>
                <div className="text-[10px] font-sans text-[#6E7785]">Across 4 market feeds</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">OHLCV Candles</div>
                <div className="text-sm font-semibold text-[#38BDF8] mt-1">
                  {feedTotals.totalCandles.toLocaleString()}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Buffered in memory</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Crypto 24h Volume</div>
                <div className="text-sm font-semibold text-[#EAECEF] mt-1">
                  ${formatCompactNumber(feedTotals.cryptoVol)}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">{cryptos.length} USDT pairs</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">US Equity Volume</div>
                <div className="text-sm font-semibold text-[#EAECEF] mt-1">
                  {formatCompactNumber(feedTotals.equityVol)} sh
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">
                  {feedTotals.equityStocksCount} stocks · {feedTotals.equityEtfsCount} ETFs
                </div>
              </div>
              <div className="p-3.5 col-span-2 lg:col-span-1">
                <div className="font-sans text-[11px] text-[#848E9C]">P2P KSh/USDT Book</div>
                <div className="text-sm font-semibold text-[#0ECB81] mt-1">
                  {formatCompactNumber(p2pKesStats.depthUsdt)} USDT
                </div>
                <div className="text-[10px] text-[#848E9C]">
                  {p2pKesStats.spreadPct.toFixed(2)}% gross spread
                </div>
              </div>
            </div>

            {/* 4 Market Data Feed Connectors */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              {[
                {
                  key: 'crypto' as const,
                  name: 'Binance Crypto Feed',
                  detail: `${cryptos.length} pairs · Spot + Perp funding & OI`,
                  coverage: 'OHLCV · 1.6s micro-tick',
                  accent: 'text-[#38BDF8]',
                },
                {
                  key: 'stocks' as const,
                  name: 'US Stocks Feed',
                  detail: `${feedTotals.equityStocksCount} tickers · NASDAQ / NYSE`,
                  coverage: 'OHLCV · P/E · Targets',
                  accent: 'text-[#F0B90B]',
                },
                {
                  key: 'etfs' as const,
                  name: 'US ETFs Feed',
                  detail: `${feedTotals.equityEtfsCount} funds · SPY, QQQ, VOO, IWM, IBIT`,
                  coverage: 'OHLCV · AUM · Expense',
                  accent: 'text-[#F0B90B]',
                },
                {
                  key: 'p2p' as const,
                  name: 'P2P KSh/USDT Desk',
                  detail: `${p2pKesStats.count} active ads · KSh ${p2pKesStats.bestBuy.toFixed(2)}–${p2pKesStats.bestSell.toFixed(2)}`,
                  coverage: 'M-Pesa · Equity · KCB · Pesalink',
                  accent: 'text-[#0ECB81]',
                },
              ].map((feed) => {
                const on = enabledFeeds[feed.key];
                return (
                  <div
                    key={feed.key}
                    className={`rounded-lg border p-3.5 bg-[#06070A] flex flex-col justify-between gap-3 ${
                      on ? 'border-white/[0.1]' : 'border-white/[0.05] opacity-60'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#F8FAFC]">{feed.name}</span>
                        <span className={`text-[10px] font-medium ${on ? feed.accent : 'text-[#6E7785]'}`}>
                          {on ? (isLiveFeed ? 'Streaming' : 'Paused') : 'Excluded'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#9DA7B5] mt-1">{feed.detail}</div>
                      <div className="text-[10px] font-mono text-[#6E7785] mt-1">{feed.coverage}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setEnabledFeeds((prev) => ({ ...prev, [feed.key]: !prev[feed.key] }))
                      }
                      className={`w-full py-1.5 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                        on
                          ? 'border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-[#EAECEF]'
                          : 'border-[#38BDF8]/40 bg-[#38BDF8]/10 text-[#38BDF8]'
                      }`}
                    >
                      {on ? 'Exclude from Scan' : 'Include in Scan'}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Raw Collected Dataset + Snapshot Batches */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
              <div className="xl:col-span-9 border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
                <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#0B0E13] border border-white/[0.07]">
                    {(
                      [
                        { id: 'ALL', label: `All (${collectedRows.length})` },
                        { id: 'CRYPTO', label: 'Crypto' },
                        { id: 'STOCK', label: 'US Stocks' },
                        { id: 'ETF', label: 'ETFs' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setCollectFilter(f.id)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                          collectFilter === f.id
                            ? 'bg-[#123B4D] text-[#E0F2FE]'
                            : 'text-[#848E9C] hover:text-[#EAECEF]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative w-44">
                      <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={collectSearch}
                        onChange={(e) => setCollectSearch(e.target.value)}
                        placeholder="Search feed..."
                        className="w-full rounded-md border border-white/[0.08] bg-[#0B0E13] pl-8 pr-2.5 py-1.5 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsLiveFeed(!isLiveFeed)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#0B0E13] hover:bg-white/[0.05] text-xs text-[#CBD5E1] cursor-pointer"
                    >
                      {isLiveFeed ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 text-[#0ECB81]" />}
                      <span>{isLiveFeed ? 'Pause Feed' : 'Resume Feed'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportSnapshotCsv}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#0B0E13] hover:bg-white/[0.05] text-xs text-[#CBD5E1] cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>Export CSV</span>
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-[#06070A] z-10">
                      <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                        <th className="py-2.5 px-4 font-medium">Instrument</th>
                        <th className="py-2.5 px-3 font-medium text-right">Last Price</th>
                        <th className="py-2.5 px-3 font-medium text-right">24h H / L</th>
                        <th className="py-2.5 px-3 font-medium text-right">24h Vol</th>
                        <th className="py-2.5 px-3 font-medium text-right">Candles</th>
                        <th className="py-2.5 px-3 font-medium text-right">ATR %</th>
                        <th className="py-2.5 px-3 font-medium text-right">Feed Metric</th>
                        <th className="py-2.5 px-4 font-medium text-right">Next</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04] font-mono tabular-nums">
                      {collectedRows.map((r) => {
                        const t = analyzeCandles(r.candles);
                        return (
                          <tr key={r.symbol} className="hover:bg-white/[0.02]">
                            <td className="py-2.5 px-4 font-sans">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-[#F8FAFC]">{r.displaySymbol}</span>
                                <span className="text-[10px] text-[#848E9C]">{r.group}</span>
                              </div>
                              <div className="text-[10px] text-[#6E7785]">{r.sourceLabel}</div>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="text-[#EAECEF]">${formatPrice(r.price, r.decimals)}</div>
                              <div className={`text-[10px] ${r.changePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                                {formatPct(r.changePct)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right text-[11px] text-[#9DA7B5]">
                              <div>{formatPrice(r.high24h, r.decimals)}</div>
                              <div className="text-[#6E7785]">{formatPrice(r.low24h, r.decimals)}</div>
                            </td>
                            <td className="py-2.5 px-3 text-right text-[#CBD5E1]">
                              {r.group === 'CRYPTO' ? `$${formatCompactNumber(r.volume24h)}` : formatCompactNumber(r.volume24h)}
                            </td>
                            <td className="py-2.5 px-3 text-right text-[#38BDF8]">{r.candles.length}</td>
                            <td className="py-2.5 px-3 text-right text-[#CBD5E1]">{t.atrPct.toFixed(2)}%</td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="text-[#EAECEF] text-[11px]">{r.extraValue}</div>
                              <div className="text-[9px] font-sans text-[#6E7785]">{r.extraLabel}</div>
                            </td>
                            <td className="py-2.5 px-4 text-right font-sans">
                              <button
                                type="button"
                                onClick={() => openChartFor(r.symbol)}
                                className="px-2 py-1 text-[11px] rounded bg-white/[0.05] hover:bg-[#123B4D] text-[#CBD5E1] hover:text-[#E0F2FE] cursor-pointer"
                              >
                                Chart
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Snapshot Batches History */}
              <div className="xl:col-span-3 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[#F8FAFC]">Captured Snapshots</h3>
                  <button
                    type="button"
                    onClick={handleCaptureSnapshot}
                    disabled={isScanning}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#38BDF8] hover:underline cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${isScanning ? 'animate-spin' : ''}`} />
                    Capture
                  </button>
                </div>
                <p className="text-[11px] text-[#6E7785]">
                  Manual &amp; scheduled data pulls feeding Stage 1.3 opportunity detection.
                </p>
                <div className="divide-y divide-white/[0.05] text-[11px] font-mono tabular-nums">
                  {snapshots.map((sn) => (
                    <div key={sn.id} className="py-2.5 space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[#F8FAFC] font-semibold">{sn.id}</span>
                        <span className="text-[#6E7785]">{formatTimeShort(sn.timestamp)}</span>
                      </div>
                      <div className="text-[#9DA7B5]">
                        {sn.records} feeds · {sn.candles.toLocaleString()} candles
                      </div>
                      <div className="text-[10px] text-[#0ECB81]">
                        KSh/USDT spread {sn.kshSpreadPct.toFixed(2)}%
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= STAGE 1.2: MONITORING PRICES ================= */}
        {activeStage === 'monitor' && (
          <div className="p-4 sm:p-5 space-y-5">
            {/* Live Movers & Volatility Summary */}
            {monitorHighlights && (
              <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
                <button
                  type="button"
                  onClick={() => openChartFor(monitorHighlights.topGainer.symbol)}
                  className="p-3.5 text-left hover:bg-white/[0.025] cursor-pointer"
                >
                  <div className="font-sans text-[11px] text-[#848E9C]">Top 24h Gainer</div>
                  <div className="flex items-baseline justify-between mt-1">
                    <span className="text-sm font-semibold text-[#F8FAFC]">
                      {monitorHighlights.topGainer.displaySymbol}
                    </span>
                    <span className="text-xs font-semibold text-[#0ECB81]">
                      {formatPct(monitorHighlights.topGainer.changePct)}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#6E7785] mt-0.5">
                    ${formatPrice(monitorHighlights.topGainer.price, monitorHighlights.topGainer.decimals)}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => openChartFor(monitorHighlights.topDecliner.symbol)}
                  className="p-3.5 text-left hover:bg-white/[0.025] cursor-pointer"
                >
                  <div className="font-sans text-[11px] text-[#848E9C]">Top 24h Decliner</div>
                  <div className="flex items-baseline justify-between mt-1">
                    <span className="text-sm font-semibold text-[#F8FAFC]">
                      {monitorHighlights.topDecliner.displaySymbol}
                    </span>
                    <span className="text-xs font-semibold text-[#F6465D]">
                      {formatPct(monitorHighlights.topDecliner.changePct)}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#6E7785] mt-0.5">
                    ${formatPrice(monitorHighlights.topDecliner.price, monitorHighlights.topDecliner.decimals)}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => openChartFor(monitorHighlights.mostVolatile.inst.symbol)}
                  className="p-3.5 text-left hover:bg-white/[0.025] cursor-pointer"
                >
                  <div className="font-sans text-[11px] text-[#848E9C]">Highest Volatility (ATR)</div>
                  <div className="flex items-baseline justify-between mt-1">
                    <span className="text-sm font-semibold text-[#F8FAFC]">
                      {monitorHighlights.mostVolatile.inst.displaySymbol}
                    </span>
                    <span className="text-xs font-semibold text-[#F0B90B]">
                      {monitorHighlights.mostVolatile.atr.toFixed(2)}%
                    </span>
                  </div>
                  <div className="text-[10px] text-[#6E7785] mt-0.5">
                    {monitorHighlights.mostVolatile.inst.group}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onJumpToModule('p2p')}
                  className="p-3.5 text-left hover:bg-white/[0.025] cursor-pointer"
                >
                  <div className="font-sans text-[11px] text-[#848E9C]">KSh/USDT Live Desk</div>
                  <div className="flex items-baseline justify-between mt-1">
                    <span className="text-sm font-semibold text-[#F8FAFC]">
                      KSh {p2pKesStats.bestBuy.toFixed(2)}
                    </span>
                    <span className="text-xs font-semibold text-[#0ECB81]">
                      {p2pKesStats.spreadPct.toFixed(2)}% spread
                    </span>
                  </div>
                  <div className="text-[10px] text-[#6E7785] mt-0.5">
                    Sell KSh {p2pKesStats.bestSell.toFixed(2)} · Ref 129.40
                  </div>
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
              {/* Live Unified Price Tape */}
              <div className="xl:col-span-8 border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
                <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-1 overflow-x-auto p-0.5 rounded-md bg-[#0B0E13] border border-white/[0.07]">
                    {(
                      [
                        { id: 'ALL', label: `All (${allInstruments.length})` },
                        { id: 'WATCHLIST', label: `Starred (${favorites.length})` },
                        { id: 'CRYPTO', label: 'Crypto' },
                        { id: 'STOCK', label: 'Stocks' },
                        { id: 'ETF', label: 'ETFs' },
                        { id: 'MOVERS', label: 'Movers ±2%' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setMonitorFilter(f.id)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap cursor-pointer ${
                          monitorFilter === f.id
                            ? 'bg-[#123B4D] text-[#E0F2FE]'
                            : 'text-[#848E9C] hover:text-[#EAECEF]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative w-44">
                    <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={monitorSearch}
                      onChange={(e) => setMonitorSearch(e.target.value)}
                      placeholder="Filter symbol..."
                      className="w-full rounded-md border border-white/[0.08] bg-[#0B0E13] pl-8 pr-2.5 py-1.5 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>

                {monitoredRows.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[#848E9C]">
                    No instruments match the current price monitor filter.
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[470px] overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-[#06070A] z-10">
                        <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                          <th className="py-2.5 px-4 font-medium">Asset</th>
                          <th className="py-2.5 px-3 font-medium">Trend</th>
                          <th className="py-2.5 px-3 font-medium text-right">Live Price</th>
                          <th className="py-2.5 px-3 font-medium text-right">24h %</th>
                          <th className="py-2.5 px-3 font-medium min-w-[110px]">24h Range</th>
                          <th className="py-2.5 px-3 font-medium text-right">RSI</th>
                          <th className="py-2.5 px-4 font-medium text-right">Monitor</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.04] font-mono tabular-nums">
                        {monitoredRows.map((inst) => {
                          const isFav = favorites.includes(inst.symbol);
                          const tech = analyzeCandles(inst.candles);
                          const pos = Math.min(
                            100,
                            Math.max(
                              0,
                              ((inst.price - inst.low24h) / Math.max(0.00001, inst.high24h - inst.low24h)) * 100
                            )
                          );
                          const closes = inst.candles.slice(-22).map((c) => c.close);
                          return (
                            <tr key={inst.symbol} className="hover:bg-white/[0.025]">
                              <td className="py-2.5 px-4 font-sans">
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => toggleFavorite(inst.symbol)}
                                    aria-label={`Star ${inst.symbol}`}
                                    className="text-[#6E7785] hover:text-[#F0B90B] cursor-pointer"
                                  >
                                    <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-[#F0B90B] text-[#F0B90B]' : ''}`} />
                                  </button>
                                  <div>
                                    <div className="font-semibold text-[#F8FAFC]">{inst.displaySymbol}</div>
                                    <div className="text-[10px] text-[#6E7785]">{inst.group}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <MiniSparkline values={closes} positive={inst.changePct >= 0} />
                              </td>
                              <td className="py-2.5 px-3 text-right text-[#F8FAFC] font-medium">
                                ${formatPrice(inst.price, inst.decimals)}
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-medium ${
                                  inst.changePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                                }`}
                              >
                                {formatPct(inst.changePct)}
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="h-1.5 rounded-sm bg-white/[0.08] overflow-hidden">
                                  <div className="h-full bg-[#38BDF8]" style={{ width: `${pos}%` }} />
                                </div>
                                <div className="text-[9px] text-[#6E7785] mt-0.5 text-right">
                                  {pos.toFixed(0)}% of range
                                </div>
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right ${
                                  tech.rsi >= 68
                                    ? 'text-[#F6465D]'
                                    : tech.rsi <= 34
                                      ? 'text-[#0ECB81]'
                                      : 'text-[#CBD5E1]'
                                }`}
                              >
                                {tech.rsi.toFixed(1)}
                              </td>
                              <td className="py-2.5 px-4 text-right font-sans whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => prefillQuickAlert(inst)}
                                    title={`Create alert for ${inst.symbol}`}
                                    aria-label={`Alert ${inst.symbol}`}
                                    className="p-1.5 rounded bg-white/[0.04] hover:bg-[#123B4D] text-[#CBD5E1] hover:text-[#38BDF8] cursor-pointer"
                                  >
                                    <Bell className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openChartFor(inst.symbol)}
                                    className="px-2 py-1 text-[11px] rounded bg-white/[0.05] hover:bg-white/[0.1] text-[#CBD5E1] cursor-pointer"
                                  >
                                    Chart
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

              {/* Unified Cross-Market Threshold Alerts */}
              <div className="xl:col-span-4 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-4">
                <div>
                  <h3 className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                    <Bell className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>Unified Price Alerts ({activeAlertsCount} watching)</span>
                  </h3>
                  <p className="text-[11px] text-[#6E7785] mt-0.5">
                    Monitors both Crypto &amp; US Stocks/ETFs every tick
                  </p>
                </div>

                <form onSubmit={handleCreateUnifiedAlert} className="space-y-2.5 pb-4 border-b border-white/[0.07] text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={alertTargetSym}
                      onChange={(e) => {
                        const sym = e.target.value;
                        setAlertTargetSym(sym);
                        const found = instrumentMap.get(sym);
                        if (found) {
                          setAlertPrice(
                            (found.price * (alertCond === 'ABOVE' ? 1.02 : 0.98)).toFixed(found.decimals)
                          );
                        }
                      }}
                      className="rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-xs text-[#EAECEF]"
                    >
                      {allInstruments.map((i) => (
                        <option key={i.symbol} value={i.symbol} className="bg-[#0B0E13]">
                          {i.displaySymbol} ({i.group})
                        </option>
                      ))}
                    </select>
                    <div className="grid grid-cols-2 gap-1 p-0.5 rounded-md bg-[#0B0E13] border border-white/[0.08]">
                      {(['ABOVE', 'BELOW'] as const).map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setAlertCond(c)}
                          className={`py-1 text-[11px] font-medium rounded cursor-pointer ${
                            alertCond === c
                              ? c === 'ABOVE'
                                ? 'bg-[#0ECB81]/20 text-[#0ECB81]'
                                : 'bg-[#F6465D]/20 text-[#F6465D]'
                              : 'text-[#848E9C]'
                          }`}
                        >
                          {c === 'ABOVE' ? 'Above' : 'Below'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="number"
                    step="any"
                    required
                    value={alertPrice}
                    onChange={(e) => setAlertPrice(e.target.value)}
                    placeholder="Trigger price (USD)"
                    className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-xs text-[#EAECEF] focus:border-[#38BDF8] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={alertNote}
                    onChange={(e) => setAlertNote(e.target.value)}
                    placeholder="Optional trigger note..."
                    className="w-full rounded-md border border-white/[0.08] bg-[#0B0E13] px-2.5 py-1.5 text-xs text-[#EAECEF] placeholder:text-[#6E7785]"
                  />
                  <button
                    type="submit"
                    className="w-full py-2 rounded-md bg-[#38BDF8] hover:bg-[#56C8FA] text-[#06070A] font-semibold text-xs cursor-pointer"
                  >
                    Add Price Trigger
                  </button>
                </form>

                <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                  {unifiedAlerts.map((al) => {
                    const inst = instrumentMap.get(al.symbol);
                    const live = inst?.price ?? al.targetPrice;
                    const distPct = ((al.targetPrice - live) / live) * 100;
                    const dec = inst?.decimals ?? 2;
                    const triggered = al.status === 'TRIGGERED';
                    return (
                      <div
                        key={`${al.kind}-${al.id}`}
                        className="rounded-md border border-white/[0.06] bg-[#0B0E13] p-2.5 flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => openChartFor(al.symbol)}
                              className="font-semibold text-[#F8FAFC] hover:text-[#38BDF8] cursor-pointer"
                            >
                              {al.symbol}
                            </button>
                            <span className="font-mono text-[11px] text-[#CBD5E1]">
                              {al.condition === 'ABOVE' ? '≥' : '≤'} ${formatPrice(al.targetPrice, dec)}
                            </span>
                            <span className="text-[#4B5563]" aria-hidden="true">·</span>
                            <span className={`text-[10px] font-medium ${triggered ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}`}>
                              {triggered ? 'Triggered' : 'Watching'}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono text-[#6E7785] mt-0.5">
                            {triggered && al.triggeredAt
                              ? `Hit ${formatDateTime(al.triggeredAt)}`
                              : `${formatPct(distPct)} from $${formatPrice(live, dec)}`}
                          </div>
                          {al.note && <div className="text-[11px] text-[#9DA7B5] truncate mt-0.5">{al.note}</div>}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {triggered && (
                            <button
                              type="button"
                              onClick={() =>
                                al.kind === 'CRYPTO' ? rearmSpotAlert(al.id) : rearmStockAlert(al.id)
                              }
                              aria-label={`Re-arm ${al.symbol}`}
                              className="p-1 text-[#848E9C] hover:text-[#38BDF8] cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              al.kind === 'CRYPTO' ? removeSpotAlert(al.id) : removeStockAlert(al.id)
                            }
                            aria-label={`Delete ${al.symbol} alert`}
                            className="p-1 text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= STAGE 1.3: IDENTIFY OPPORTUNITY ================= */}
        {activeStage === 'opportunity' && (
          <div className="p-4 sm:p-5 space-y-5">
            {/* Opportunity KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Qualified Setups</div>
                <div className="text-sm font-semibold text-[#F8FAFC] mt-1">
                  {qualifiedOpportunities.length}{' '}
                  <span className="text-[11px] font-normal text-[#6E7785]">/ {aiSignals.length} scanned</span>
                </div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Bullish / Bearish</div>
                <div className="text-sm font-semibold mt-1">
                  <span className="text-[#0ECB81]">{oppSummary.bull}</span>
                  <span className="text-[#4B5563]"> / </span>
                  <span className="text-[#F6465D]">{oppSummary.bear}</span>
                  {oppSummary.arb > 0 && (
                    <span className="text-[11px] text-[#F0B90B] ml-1.5">+{oppSummary.arb} Arb</span>
                  )}
                </div>
                <div className="mt-1.5 h-1 rounded-sm bg-[#F6465D]/70 overflow-hidden">
                  <div className="h-full bg-[#0ECB81]" style={{ width: `${oppSummary.bullPct}%` }} />
                </div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Top Confluence</div>
                <div className="text-sm font-semibold text-[#38BDF8] mt-1">
                  {oppSummary.top ? `${oppSummary.top.symbol} (${oppSummary.top.confidence}%)` : '—'}
                </div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Avg Risk : Reward</div>
                <div className="text-sm font-semibold text-[#EAECEF] mt-1">
                  1 : {oppSummary.avgRR.toFixed(2)}
                </div>
              </div>
              <div className="p-3.5 col-span-2 lg:col-span-1 flex items-center justify-between gap-2">
                <div>
                  <div className="font-sans text-[11px] text-[#848E9C]">Level 2 Queue</div>
                  <div className="text-sm font-semibold text-[#F0B90B] mt-1">
                    {queuedSignalIds.length} staged
                  </div>
                </div>
                {queuedSignalIds.length > 0 && (
                  <button
                    type="button"
                    onClick={onGoToLevel2}
                    className="px-2.5 py-1.5 rounded-md bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] font-sans text-[11px] font-semibold cursor-pointer"
                  >
                    Open L2
                  </button>
                )}
              </div>
            </div>

            {/* Scanner Filter Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border border-white/[0.07] rounded-lg bg-[#06070A] px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex p-0.5 rounded-md bg-[#0B0E13] border border-white/[0.07]">
                  {(['ALL', 'FUTURES', 'SPOT', 'STOCKS', 'P2P'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setOppMarket(m)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                        oppMarket === m
                          ? 'bg-[#123B4D] text-[#E0F2FE]'
                          : 'text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      {m === 'ALL' ? 'All' : m.charAt(0) + m.slice(1).toLowerCase()}
                    </button>
                  ))}
                </div>

                <div className="inline-flex p-0.5 rounded-md bg-[#0B0E13] border border-white/[0.07]">
                  {(
                    [
                      { id: 'ALL', label: 'All Bias' },
                      { id: 'BULL', label: 'Bullish' },
                      { id: 'BEAR', label: 'Bearish' },
                      { id: 'ARBITRAGE', label: 'Arbitrage' },
                    ] as const
                  ).map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setOppBias(b.id)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                        oppBias === b.id
                          ? 'bg-white/[0.11] text-[#F8FAFC]'
                          : 'text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[#848E9C] whitespace-nowrap">
                    Min Confidence <span className="font-mono text-[#38BDF8]">{minConfidence}%</span>
                  </span>
                  <input
                    type="range"
                    min={50}
                    max={85}
                    step={5}
                    value={minConfidence}
                    onChange={(e) => setMinConfidence(Number(e.target.value))}
                    className="pro-slider w-24"
                  />
                </div>
                <select
                  value={minRR}
                  onChange={(e) => setMinRR(Number(e.target.value))}
                  aria-label="Minimum risk reward ratio"
                  className="rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1 text-xs font-mono text-[#EAECEF]"
                >
                  <option value={0} className="bg-[#0B0E13]">R:R Any</option>
                  <option value={1.5} className="bg-[#0B0E13]">R:R ≥ 1:1.5</option>
                  <option value={2} className="bg-[#0B0E13]">R:R ≥ 1:2.0</option>
                  <option value={2.5} className="bg-[#0B0E13]">R:R ≥ 1:2.5</option>
                </select>
              </div>
            </div>

            {/* Opportunity Table / Cards */}
            {qualifiedOpportunities.length === 0 ? (
              <div className="py-12 text-center border border-white/[0.07] rounded-lg bg-[#06070A] space-y-2">
                <p className="text-sm text-[#848E9C]">
                  No opportunities pass your current confluence threshold ({minConfidence}%).
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setOppMarket('ALL');
                    setOppBias('ALL');
                    setMinConfidence(55);
                    setMinRR(0);
                  }}
                  className="text-xs font-medium text-[#38BDF8] hover:underline cursor-pointer"
                >
                  Reset Scanner Thresholds
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                {qualifiedOpportunities.map((sig) => {
                  const queued = queuedSignalIds.includes(sig.id);
                  const dirTone =
                    sig.direction === 'LONG' || sig.direction === 'BUY'
                      ? 'text-[#0ECB81]'
                      : sig.direction === 'SHORT'
                        ? 'text-[#F6465D]'
                        : 'text-[#F0B90B]';
                  const targetMod: ModuleId =
                    sig.market === 'FUTURES'
                      ? 'futures'
                      : sig.market === 'SPOT'
                        ? 'spot'
                        : sig.market === 'STOCKS'
                          ? 'stocks'
                          : 'p2p';
                  return (
                    <div
                      key={sig.id}
                      className={`rounded-lg border p-4 bg-[#06070A] flex flex-col justify-between gap-3 ${
                        queued ? 'border-[#F0B90B]/45' : 'border-white/[0.07]'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-sm flex-wrap">
                              <span className="font-semibold text-[#F8FAFC]">{sig.symbol}</span>
                              <span className={`text-xs font-semibold ${dirTone}`}>
                                {sig.direction}
                                {sig.suggestedLeverage ? ` ${sig.suggestedLeverage}x` : ''}
                              </span>
                              <span className="text-[#4B5563]" aria-hidden="true">·</span>
                              <span className="text-xs text-[#848E9C]">
                                {sig.market} · {sig.timeframe}
                              </span>
                            </div>
                            <div className="text-xs font-medium text-[#38BDF8] mt-0.5">{sig.pattern}</div>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div className="text-xs font-semibold text-[#F8FAFC]">{sig.confidence}%</div>
                            <div className="text-[10px] text-[#848E9C]">R:R 1:{sig.riskReward.toFixed(1)}</div>
                          </div>
                        </div>

                        <div className="h-1 rounded-sm bg-white/[0.07] overflow-hidden">
                          <div
                            className="h-full bg-[#38BDF8]"
                            style={{ width: `${sig.confidence}%` }}
                          />
                        </div>

                        <div className="grid grid-cols-4 gap-2 text-[11px] font-mono tabular-nums pt-1">
                          <div>
                            <div className="font-sans text-[10px] text-[#6E7785]">Entry</div>
                            <div className="text-[#EAECEF]">{formatPrice(sig.entryPrice, sig.decimals)}</div>
                          </div>
                          <div>
                            <div className="font-sans text-[10px] text-[#6E7785]">Target</div>
                            <div className="text-[#0ECB81]">{formatPrice(sig.targetPrice, sig.decimals)}</div>
                          </div>
                          <div>
                            <div className="font-sans text-[10px] text-[#6E7785]">Stop</div>
                            <div className="text-[#F6465D]">{formatPrice(sig.stopLoss, sig.decimals)}</div>
                          </div>
                          <div>
                            <div className="font-sans text-[10px] text-[#6E7785]">RSI / ATR</div>
                            <div className="text-[#CBD5E1]">
                              {sig.rsi.toFixed(0)} · {sig.atrPct}%
                            </div>
                          </div>
                        </div>

                        <p className="text-[11px] text-[#9DA7B5] leading-relaxed">
                          {sig.rationale[0]}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.06]">
                        <div className="flex items-center gap-1.5">
                          {sig.market !== 'P2P' && (
                            <button
                              type="button"
                              onClick={() => openChartFor(sig.symbol)}
                              className="px-2.5 py-1 rounded bg-white/[0.05] hover:bg-[#123B4D] text-[11px] text-[#CBD5E1] hover:text-[#E0F2FE] cursor-pointer"
                            >
                              Analyze Chart
                            </button>
                          )}
                          {sig.market === 'SPOT' && (
                            <button
                              type="button"
                              onClick={() =>
                                trackSpotSignal({
                                  symbol: sig.symbol,
                                  pattern: sig.pattern,
                                  verdict: sig.confidence >= 78 ? 'Strong Buy' : 'Buy',
                                  timeframe: sig.timeframe,
                                  entryPrice: sig.entryPrice,
                                  targetPrice: sig.targetPrice,
                                  stopLoss: sig.stopLoss,
                                })
                              }
                              className="px-2.5 py-1 rounded bg-white/[0.04] hover:bg-white/[0.09] text-[11px] text-[#9DA7B5] cursor-pointer"
                            >
                              Journal
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onJumpToModule(targetMod, sig.market === 'P2P' ? undefined : sig.symbol)}
                            className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
                          >
                            Terminal
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => onToggleQueueSignal(sig.id)}
                          className={`inline-flex items-center gap-1 px-3 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                            queued
                              ? 'bg-[#F0B90B]/20 text-[#F0B90B] border border-[#F0B90B]/40'
                              : 'bg-[#38BDF8] hover:bg-[#56C8FA] text-[#06070A]'
                          }`}
                        >
                          {queued ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                          <span>{queued ? 'Queued (L2)' : 'Send to L2'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Cross-Market Momentum Heat Grid */}
            <div className="border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between text-xs">
                <span className="font-semibold text-[#F8FAFC]">Cross-Market Momentum Heatmap</span>
                <span className="text-[11px] text-[#6E7785]">Click any cell to open Stage 1.4 Chart Analysis</span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-8 divide-x divide-y divide-white/[0.05]">
                {allInstruments.slice(0, 16).map((inst) => {
                  const tint =
                    inst.changePct >= 2.5
                      ? 'bg-[#0ECB81]/[0.14]'
                      : inst.changePct > 0
                        ? 'bg-[#0ECB81]/[0.05]'
                        : inst.changePct <= -2.5
                          ? 'bg-[#F6465D]/[0.14]'
                          : 'bg-[#F6465D]/[0.05]';
                  return (
                    <button
                      key={inst.symbol}
                      type="button"
                      onClick={() => openChartFor(inst.symbol)}
                      className={`p-2.5 text-left hover:bg-white/[0.07] transition-colors cursor-pointer ${tint}`}
                    >
                      <div className="text-[11px] font-semibold text-[#F8FAFC] truncate">
                        {inst.group === 'CRYPTO' ? inst.symbol.replace('USDT', '') : inst.symbol}
                      </div>
                      <div
                        className={`text-[11px] font-mono tabular-nums font-medium mt-0.5 ${
                          inst.changePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {formatPct(inst.changePct)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ================= STAGE 1.4: ANALYSIS CHART ================= */}
        {activeStage === 'chart' && chartInst && chartTech && chartPivots && (
          <div className="p-4 sm:p-5 space-y-4">
            {/* Instrument Picker + Overlay Toggles */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.07]">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={chartInst.symbol}
                  onChange={(e) => setChartSymbol(e.target.value)}
                  aria-label="Select asset to analyze"
                  className="rounded-lg border border-white/[0.12] bg-[#06070A] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] focus:border-[#38BDF8] focus:outline-none cursor-pointer"
                >
                  <optgroup label="Crypto Pairs (Binance)">
                    {cryptos.map((c) => (
                      <option key={c.symbol} value={c.symbol} className="bg-[#0B0E13]">
                        {c.base}/USDT — {c.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="US Stocks & ETFs">
                    {stocks.map((s) => (
                      <option key={s.symbol} value={s.symbol} className="bg-[#0B0E13]">
                        {s.symbol} — {s.name} ({s.assetType})
                      </option>
                    ))}
                  </optgroup>
                </select>

                <div className="hidden md:flex items-center gap-1">
                  {['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'NVDA', 'AAPL', 'SPY'].map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => setChartSymbol(sym)}
                      className={`px-2 py-1 text-[11px] font-mono rounded cursor-pointer transition-colors ${
                        chartInst.symbol === sym
                          ? 'bg-[#123B4D] text-[#E0F2FE]'
                          : 'bg-white/[0.04] text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      {sym.replace('USDT', '')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setShowSignalLines((v) => !v)}
                  className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                    showSignalLines ? 'bg-[#123B4D] text-[#7DD3FC]' : 'bg-white/[0.04] text-[#848E9C]'
                  }`}
                >
                  TP / SL Lines
                </button>
                <button
                  type="button"
                  onClick={() => setShowPivotLines((v) => !v)}
                  className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                    showPivotLines ? 'bg-[#123B4D] text-[#7DD3FC]' : 'bg-white/[0.04] text-[#848E9C]'
                  }`}
                >
                  S/R Pivots
                </button>
                <button
                  type="button"
                  onClick={() => setShowAlertLines((v) => !v)}
                  className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                    showAlertLines ? 'bg-[#403310] text-[#FCD34D]' : 'bg-white/[0.04] text-[#848E9C]'
                  }`}
                >
                  Alerts
                </button>
                <button
                  type="button"
                  onClick={() => onJumpToModule(chartInst.targetMod, chartInst.symbol)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-white/[0.12] hover:bg-white/[0.06] text-[#EAECEF] cursor-pointer"
                >
                  Open Terminal
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
            </div>

            {/* Price & Signal Strip */}
            <div className="flex flex-wrap items-center justify-between gap-4 text-xs font-mono tabular-nums">
              <div className="flex items-baseline gap-3">
                <span className="font-display text-lg font-bold text-[#F8FAFC]">
                  ${formatPrice(chartInst.price, chartInst.decimals)}
                </span>
                <span className={chartInst.changePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                  {formatPct(chartInst.changePct)}
                </span>
                <span className="text-[#6E7785] font-sans">
                  {chartInst.name} · {chartInst.sourceLabel}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <span className="text-[#848E9C]">
                  Verdict{' '}
                  <span className={`font-sans font-semibold ${verdictTone(chartTech.verdict)}`}>
                    {chartTech.verdict}
                  </span>
                </span>
                <span className="text-[#848E9C]">
                  RSI <span className="text-[#EAECEF]">{chartTech.rsi.toFixed(1)}</span>
                </span>
                <span className="text-[#848E9C]">
                  ATR <span className="text-[#EAECEF]">{chartTech.atrPct.toFixed(2)}%</span>
                </span>
                {chartSignal && (
                  <button
                    type="button"
                    onClick={() => onToggleQueueSignal(chartSignal.id)}
                    className={`font-sans px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      queuedSignalIds.includes(chartSignal.id)
                        ? 'bg-[#F0B90B]/20 text-[#F0B90B]'
                        : 'bg-[#38BDF8] text-[#06070A]'
                    }`}
                  >
                    {queuedSignalIds.includes(chartSignal.id)
                      ? 'Queued for L2'
                      : `Queue ${chartSignal.direction} Setup`}
                  </button>
                )}
              </div>
            </div>

            {/* Main Candlestick Chart */}
            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] overflow-hidden">
              <CandlestickChart
                candles={chartInst.candles}
                decimals={chartInst.decimals}
                height={360}
                timeframe={chartTimeframe}
                onTimeframeChange={setChartTimeframe}
                priceLines={chartPriceLines}
                defaultShowBB
              />
            </div>

            {/* Dual Oscillators: RSI(14) + MACD Histogram */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-semibold text-[#F8FAFC]">RSI (14) Oscillator</span>
                  <span className="font-mono text-[#38BDF8]">{chartTech.rsi.toFixed(1)}</span>
                </div>
                <div className="h-36 w-full">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <AreaChart data={chartOscillators} margin={{ top: 4, right: 6, left: -20, bottom: 0 }}>
                      <defs>
                        <linearGradient id="opsRsiGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#38BDF8" stopOpacity={0.28} />
                          <stop offset="95%" stopColor="#38BDF8" stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(255,255,255,0.04)" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#6E7785', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                        interval="preserveStartEnd"
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        domain={[15, 85]}
                        ticks={[30, 50, 70]}
                        tick={{ fill: '#6E7785', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <ReferenceLine y={70} stroke="#F6465D" strokeDasharray="3 3" strokeOpacity={0.65} />
                      <ReferenceLine y={30} stroke="#0ECB81" strokeDasharray="3 3" strokeOpacity={0.65} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0F131B',
                          borderColor: 'rgba(255,255,255,0.12)',
                          borderRadius: '8px',
                          fontSize: '11px',
                          fontFamily: 'JetBrains Mono',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="rsi"
                        stroke="#38BDF8"
                        strokeWidth={1.7}
                        fill="url(#opsRsiGrad)"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-semibold text-[#F8FAFC]">MACD (12, 26, 9) Histogram</span>
                  <span
                    className={`font-mono ${
                      chartTech.macdHist >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                    }`}
                  >
                    {chartTech.macdHist >= 0 ? '+' : ''}
                    {chartTech.macdHist.toFixed(chartInst.decimals > 2 ? 4 : 2)}
                  </span>
                </div>
                <div className="h-36 w-full">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart data={chartOscillators} margin={{ top: 4, right: 6, left: -12, bottom: 0 }}>
                      <CartesianGrid stroke="rgba(255,255,255,0.04)" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#6E7785', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                        interval="preserveStartEnd"
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fill: '#6E7785', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <ReferenceLine y={0} stroke="rgba(255,255,255,0.18)" />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0F131B',
                          borderColor: 'rgba(255,255,255,0.12)',
                          borderRadius: '8px',
                          fontSize: '11px',
                          fontFamily: 'JetBrains Mono',
                        }}
                      />
                      <Bar dataKey="hist" radius={[2, 2, 0, 0]} isAnimationActive={false}>
                        {chartOscillators.map((entry, idx) => (
                          <Cell
                            key={idx}
                            fill={entry.hist >= 0 ? '#0ECB81' : '#F6465D'}
                            fillOpacity={0.82}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            {/* MTF Alignment + Pivot Ladder + Indicator Readouts */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 rounded-lg border border-white/[0.07] bg-[#06070A] p-4 space-y-4">
                <div>
                  <h3 className="text-xs font-semibold text-[#F8FAFC] mb-2.5">Multi-Timeframe Alignment</h3>
                  <div className="grid grid-cols-4 gap-2 text-center">
                    {chartMtf.map((m) => (
                      <div key={m.tf} className="rounded-md border border-white/[0.06] bg-[#0B0E13] py-2.5 px-2">
                        <div className="text-[11px] font-mono text-[#848E9C]">{m.tf}</div>
                        <div className={`text-xs font-semibold mt-1 ${verdictTone(m.verdict)}`}>
                          {m.verdict}
                        </div>
                        <div className="text-[10px] font-mono text-[#6E7785] mt-0.5">
                          RSI {m.rsi.toFixed(0)} · {m.emaTrend}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-white/[0.07] text-xs font-mono tabular-nums">
                  <div>
                    <div className="font-sans text-[10px] text-[#6E7785]">EMA (9)</div>
                    <div className="text-[#EAECEF] mt-0.5">${formatPrice(chartTech.ema9, chartInst.decimals)}</div>
                  </div>
                  <div>
                    <div className="font-sans text-[10px] text-[#6E7785]">EMA (21)</div>
                    <div className="text-[#EAECEF] mt-0.5">${formatPrice(chartTech.ema21, chartInst.decimals)}</div>
                  </div>
                  <div>
                    <div className="font-sans text-[10px] text-[#6E7785]">Bollinger Zone</div>
                    <div className="font-sans text-[#EAECEF] mt-0.5">{chartTech.bbPosition}</div>
                  </div>
                  <div>
                    <div className="font-sans text-[10px] text-[#6E7785]">Confluence Score</div>
                    <div className="text-[#38BDF8] mt-0.5">
                      {chartTech.score >= 0 ? '+' : ''}
                      {chartTech.score.toFixed(1)} / 4.0
                    </div>
                  </div>
                </div>

                {chartSignal && (
                  <div className="pt-3 border-t border-white/[0.07] space-y-1.5 text-xs">
                    <div className="font-semibold text-[#F8FAFC]">
                      Active Pattern: <span className="text-[#38BDF8]">{chartSignal.pattern}</span>
                    </div>
                    <ul className="list-disc pl-4 space-y-1 text-[11px] text-[#9DA7B5]">
                      {chartSignal.rationale.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 rounded-lg border border-white/[0.07] bg-[#06070A] p-4">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-semibold text-[#F8FAFC]">Classic Pivot Levels</h3>
                  <span className="text-[10px] text-[#6E7785]">
                    Last scan {formatTimeShort(lastScanAt)}
                  </span>
                </div>
                <div className="divide-y divide-white/[0.04] text-[11px] font-mono tabular-nums">
                  {[
                    { k: 'R3', v: chartPivots.r3, tone: 'text-[#F6465D]' },
                    { k: 'R2', v: chartPivots.r2, tone: 'text-[#F6465D]' },
                    { k: 'R1', v: chartPivots.r1, tone: 'text-[#F6465D]' },
                    { k: 'Pivot', v: chartPivots.pivot, tone: 'text-[#F0B90B]' },
                    { k: 'S1', v: chartPivots.s1, tone: 'text-[#0ECB81]' },
                    { k: 'S2', v: chartPivots.s2, tone: 'text-[#0ECB81]' },
                    { k: 'S3', v: chartPivots.s3, tone: 'text-[#0ECB81]' },
                  ].map((lv) => {
                    const dist = ((lv.v - chartInst.price) / chartInst.price) * 100;
                    return (
                      <div key={lv.k} className="flex items-center justify-between py-2">
                        <span className={`font-semibold w-12 ${lv.tone}`}>{lv.k}</span>
                        <span className="text-[#EAECEF]">${formatPrice(lv.v, chartInst.decimals)}</span>
                        <span className="text-[#848E9C] w-20 text-right">{formatPct(dist)}</span>
                        <button
                          type="button"
                          onClick={() => {
                            const cond = lv.v >= chartInst.price ? 'ABOVE' : 'BELOW';
                            if (chartInst.group === 'CRYPTO') {
                              addSpotAlert({
                                symbol: chartInst.symbol,
                                condition: cond,
                                targetPrice: Number(lv.v.toFixed(chartInst.decimals)),
                                note: `${lv.k} pivot level`,
                              });
                            } else {
                              addStockAlert({
                                symbol: chartInst.symbol,
                                condition: cond,
                                targetPrice: Number(lv.v.toFixed(2)),
                                note: `${lv.k} pivot level`,
                              });
                            }
                          }}
                          className="font-sans text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
                        >
                          + Alert
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
