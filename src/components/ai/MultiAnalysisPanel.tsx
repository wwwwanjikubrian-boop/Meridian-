import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Brain,
  CheckCircle2,
  GitCompare,
  Layers,
  Loader2,
  ShieldAlert,
  Sparkles,
  Target,
  Zap,
} from 'lucide-react';
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import { ModuleId, Timeframe } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import { CandlestickChart, PriceLineOverlay } from '../CandlestickChart';
import {
  EnrichedChartPattern,
  buildMultiAnalysis,
  formatAssetPrice,
} from '../../utils/aiMarketEngine';
import { equityFxToUsd, isNseAsset } from '../../utils/equityFundamentals';
import { formatCompactNumber, formatMoney, formatPct, formatTimeShort } from '../../utils/format';

export interface DeepAiBriefPayload {
  symbol: string;
  name: string;
  market: string;
  currency?: string;
  direction: string;
  pattern: string;
  timeframe: string;
  price: number;
  entryPrice: number;
  targetPrice: number;
  stopLoss: number;
  riskReward: number;
  confidence: number;
  trendRegime: string;
  volatilityState: string;
  rsi: number;
  atrPct: number;
  bbWidthPct?: number;
  emaTrend?: string;
  volumeRatio?: number;
  extraContext?: string;
  rationale?: string[];
}

export interface DeepAiBrief {
  headline: string;
  whyInteresting: string;
  confluenceDrivers: string[];
  invalidationRule: string;
  executionPlan: string;
  watchOuts: string[];
  model: string;
  generatedAt: number;
}

export async function fetchDeepAiBrief(payload: DeepAiBriefPayload): Promise<DeepAiBrief> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 48_000);
  try {
    const res = await fetch('/api/ai/explain-setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      brief?: DeepAiBrief;
      error?: string;
      code?: string;
    };
    if (!res.ok || !data.ok || !data.brief) {
      throw new Error(
        data.error ||
          (res.status === 503
            ? 'Deep AI Brief is currently unavailable on the server. Instant quantitative thesis remains active.'
            : res.status === 429
              ? 'Rate limit reached (12 requests/min). Please wait a moment before generating another brief.'
              : `Deep AI Brief request failed (HTTP ${res.status}).`)
      );
    }
    return data.brief;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Deep AI Brief timed out waiting for the server. Please retry.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

interface MultiAnalysisPanelProps {
  store: TradingStore;
  selectedSymbol: string;
  onChangeSymbol: (symbol: string) => void;
  patterns: EnrichedChartPattern[];
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

function gradeBadgeClass(grade: string): string {
  if (grade === 'A+' || grade === 'A') {
    return 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/35';
  }
  if (grade === 'B+' || grade === 'B') {
    return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/35';
  }
  if (grade === 'C+' || grade === 'C') {
    return 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/35';
  }
  return 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/35';
}

function verdictBadgeClass(verdict: string): string {
  if (verdict.includes('Buy')) {
    return 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30';
  }
  if (verdict.includes('Sell')) {
    return 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30';
  }
  return 'bg-white/[0.06] text-[#CBD5E1] border-white/[0.12]';
}

function pillarBarColor(score: number): string {
  if (score >= 72) return '#0ECB81';
  if (score >= 54) return '#38BDF8';
  if (score >= 40) return '#F0B90B';
  return '#F6465D';
}

export const MultiAnalysisPanel: React.FC<MultiAnalysisPanelProps> = ({
  store,
  selectedSymbol,
  onChangeSymbol,
  patterns,
  onJumpToModule,
}) => {
  const {
    cryptos,
    stocks,
    stockMap,
    metrics,
    displayCurrency,
    hideBalances,
    openFuturesPosition,
    executeSpotOrder,
    executeStockOrder,
  } = store;

  const [compareSymbol, setCompareSymbol] = useState<string>('');
  const [chartTf, setChartTf] = useState<Timeframe>('15m');
  const [riskPct, setRiskPct] = useState<number>(1.5);
  const [leverage, setLeverage] = useState<number>(5);

  const [briefCache, setBriefCache] = useState<Record<string, DeepAiBrief>>({});
  const [briefLoading, setBriefLoading] = useState<boolean>(false);
  const [briefError, setBriefError] = useState<string | null>(null);

  const groupedOptions = useMemo(() => {
    const usStocks = stocks.filter((s) => !isNseAsset(s) && s.assetType !== 'ETF');
    const etfs = stocks.filter((s) => !isNseAsset(s) && s.assetType === 'ETF');
    const nse = stocks.filter((s) => isNseAsset(s));
    return { cryptos, usStocks, etfs, nse };
  }, [cryptos, stocks]);

  const effectiveSymbol = useMemo(() => {
    if (cryptos.some((c) => c.symbol === selectedSymbol)) return selectedSymbol;
    if (stocks.some((s) => s.symbol === selectedSymbol)) return selectedSymbol;
    return cryptos[0]?.symbol ?? stocks[0]?.symbol ?? 'BTCUSDT';
  }, [selectedSymbol, cryptos, stocks]);

  const report = useMemo(
    () =>
      buildMultiAnalysis({
        symbol: effectiveSymbol,
        cryptos,
        stocks,
        patterns,
      }),
    [effectiveSymbol, cryptos, stocks, patterns]
  );

  const compareReport = useMemo(() => {
    if (!compareSymbol || compareSymbol === effectiveSymbol) return null;
    return buildMultiAnalysis({
      symbol: compareSymbol,
      cryptos,
      stocks,
      patterns,
    });
  }, [compareSymbol, effectiveSymbol, cryptos, stocks, patterns]);

  const radarData = useMemo(() => {
    if (!report) return [];
    return report.pillars.map((p, idx) => ({
      axis: p.key === 'flow' ? 'Flow / Fund.' : p.label,
      primary: Math.round(p.score),
      secondary: compareReport ? Math.round(compareReport.pillars[idx]?.score ?? 0) : undefined,
    }));
  }, [report, compareReport]);

  const priceLines: PriceLineOverlay[] = useMemo(() => {
    if (!report) return [];
    const lines: PriceLineOverlay[] = [
      {
        price: report.explanation.tp2,
        label: `TP2 ${formatAssetPrice(report.explanation.tp2, report.currency, report.decimals)}`,
        color: '#0ECB81',
      },
      {
        price: report.explanation.tp1,
        label: `TP1 ${formatAssetPrice(report.explanation.tp1, report.currency, report.decimals)}`,
        color: '#34D399',
      },
      {
        price: report.suggestedEntry,
        label: `Entry ${formatAssetPrice(report.suggestedEntry, report.currency, report.decimals)}`,
        color: '#38BDF8',
        dashed: false,
      },
      {
        price: report.suggestedSl,
        label: `SL ${formatAssetPrice(report.suggestedSl, report.currency, report.decimals)}`,
        color: '#F6465D',
      },
    ];
    if (report.nearestResistance && report.nearestResistance > 0) {
      lines.push({
        price: report.nearestResistance,
        label: `Res ${formatAssetPrice(report.nearestResistance, report.currency, report.decimals)}`,
        color: '#F0B90B',
      });
    }
    if (report.nearestSupport && report.nearestSupport > 0) {
      lines.push({
        price: report.nearestSupport,
        label: `Sup ${formatAssetPrice(report.nearestSupport, report.currency, report.decimals)}`,
        color: '#94A3B8',
      });
    }
    return lines;
  }, [report]);

  if (!report) {
    return (
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-8 text-center text-sm text-[#9DA7B5]">
        Select an asset to run 5-pillar Multi-Analysis.
      </div>
    );
  }

  const cachedBrief = briefCache[report.symbol];
  const isCrypto = report.universe === 'CRYPTO';
  const primaryPattern = report.patterns[0]?.pattern ?? `${report.trend.regime} Setup`;

  const riskBudgetUsd = (metrics.totalEquity * riskPct) / 100;
  const stopDistPct = Math.max(
    0.004,
    Math.abs(report.suggestedEntry - report.suggestedSl) / Math.max(0.0001, report.suggestedEntry)
  );
  const rawNotionalUsd = riskBudgetUsd / stopDistPct;
  const clampedMarginUsd = isCrypto
    ? Math.max(25, Math.min(metrics.cashUsdt * 0.4, rawNotionalUsd / Math.max(1, leverage)))
    : Math.max(25, Math.min(metrics.cashUsdt * 0.4, Math.max(riskBudgetUsd * 4, rawNotionalUsd * 0.5)));

  const activeStock = !isCrypto ? stockMap.get(report.symbol) : undefined;
  const equityFx = activeStock ? equityFxToUsd(activeStock) : 1;
  const estShares = !isCrypto
    ? Math.max(1, Math.round(clampedMarginUsd / equityFx / Math.max(0.01, report.price)))
    : 0;

  const handleGenerateBrief = async () => {
    setBriefLoading(true);
    setBriefError(null);
    try {
      const extraParts: string[] = [];
      if (report.cryptoMeta) {
        extraParts.push(
          `Funding 8h ${report.cryptoMeta.fundingRatePct.toFixed(4)}% (${report.cryptoMeta.annualizedFundingPct.toFixed(1)}% APR), OI ${formatCompactNumber(report.cryptoMeta.openInterestUsd)} (${formatPct(report.cryptoMeta.oiChange24hPct)}), regime: ${report.cryptoMeta.oiRegime}`
        );
      }
      if (report.equityMeta) {
        extraParts.push(
          `${report.equityMeta.exchange} ${report.equityMeta.sector}, Fundamentals ${report.equityMeta.fundamentalGrade} (${report.equityMeta.fundamentalScore}/100), ${report.equityMeta.peOrErLabel} ${report.equityMeta.peOrErValue}, Analyst ${report.equityMeta.analystRating} target ${formatAssetPrice(report.equityMeta.analystTarget, report.currency, report.decimals)}`
        );
      }
      extraParts.push(`5-Pillar total ${report.totalScore}/100 (Grade ${report.grade})`);

      const brief = await fetchDeepAiBrief({
        symbol: report.symbol,
        name: report.name,
        market: report.universe,
        currency: report.currency,
        direction: report.direction,
        pattern: primaryPattern,
        timeframe: chartTf,
        price: report.price,
        entryPrice: report.suggestedEntry,
        targetPrice: report.suggestedTp,
        stopLoss: report.suggestedSl,
        riskReward: report.impliedRR,
        confidence: report.totalScore,
        trendRegime: report.trend.regime,
        volatilityState: report.volatility.state,
        rsi: report.rsi,
        atrPct: report.volatility.atrPct,
        bbWidthPct: report.volatility.bbWidthPct,
        emaTrend: report.ema9 >= report.ema21 ? 'Bullish' : 'Bearish',
        volumeRatio: report.volatility.volumeRatio,
        extraContext: extraParts.join(' | '),
        rationale: report.explanation.confluenceChecks.map((c) => `${c.label}: ${c.detail}`),
      });
      setBriefCache((prev) => ({ ...prev, [report.symbol]: brief }));
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : 'Unable to generate Deep AI Brief.');
    } finally {
      setBriefLoading(false);
    }
  };

  const handleDemoTrade = (side: 'LONG' | 'SHORT' | 'SPOT_BUY' | 'STOCK_BUY' | 'STOCK_SELL') => {
    if (side === 'LONG' || side === 'SHORT') {
      openFuturesPosition({
        symbol: report.symbol,
        side,
        marginMode: 'ISOLATED',
        leverage,
        marginUsdt: Number(clampedMarginUsd.toFixed(2)),
        takeProfit: Number(report.suggestedTp.toFixed(report.decimals)),
        stopLoss: Number(report.suggestedSl.toFixed(report.decimals)),
      });
    } else if (side === 'SPOT_BUY') {
      executeSpotOrder({
        symbol: report.symbol,
        side: 'BUY',
        usdtAmount: Number(clampedMarginUsd.toFixed(2)),
      });
    } else if (side === 'STOCK_BUY' || side === 'STOCK_SELL') {
      executeStockOrder({
        symbol: report.symbol,
        side: side === 'STOCK_BUY' ? 'BUY' : 'SELL',
        shares: estShares,
      });
    }
  };

  const renderSelectGroups = () => (
    <>
      <optgroup label="Crypto Pairs (16)">
        {groupedOptions.cryptos.map((c) => (
          <option key={c.symbol} value={c.symbol}>
            {c.symbol} — {c.name}
          </option>
        ))}
      </optgroup>
      <optgroup label="US Stocks (12)">
        {groupedOptions.usStocks.map((s) => (
          <option key={s.symbol} value={s.symbol}>
            {s.symbol} — {s.name}
          </option>
        ))}
      </optgroup>
      <optgroup label="US ETFs (8)">
        {groupedOptions.etfs.map((s) => (
          <option key={s.symbol} value={s.symbol}>
            {s.symbol} — {s.name}
          </option>
        ))}
      </optgroup>
      <optgroup label="NSE Kenya · KSh (10)">
        {groupedOptions.nse.map((s) => (
          <option key={s.symbol} value={s.symbol}>
            {s.symbol} — {s.name} (KSh)
          </option>
        ))}
      </optgroup>
    </>
  );

  return (
    <div className="space-y-4">
      {/* Asset A / Compare B Picker Bar */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1 max-w-2xl">
          <label className="space-y-1 block">
            <span className="text-[11px] font-medium text-[#9DA7B5] uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#38BDF8]" /> Primary Asset
            </span>
            <select
              value={effectiveSymbol}
              onChange={(e) => {
                setBriefError(null);
                onChangeSymbol(e.target.value);
              }}
              className="w-full px-3 py-2 rounded-md bg-[#06070A] border border-white/[0.1] text-xs font-medium text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]/50"
            >
              {renderSelectGroups()}
            </select>
          </label>

          <label className="space-y-1 block">
            <span className="text-[11px] font-medium text-[#9DA7B5] uppercase tracking-wider flex items-center gap-1.5">
              <GitCompare className="w-3.5 h-3.5 text-[#F0B90B]" /> Side-by-Side Compare
            </span>
            <select
              value={compareSymbol}
              onChange={(e) => setCompareSymbol(e.target.value)}
              className="w-full px-3 py-2 rounded-md bg-[#06070A] border border-white/[0.1] text-xs font-medium text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/50"
            >
              <option value="">None (Single Asset View)</option>
              {renderSelectGroups()}
            </select>
          </label>
        </div>

        <button
          type="button"
          onClick={() => onJumpToModule(report.jumpModule, report.symbol)}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-white/[0.05] border border-white/[0.1] text-xs font-medium text-[#E2E8F0] hover:text-[#F8FAFC] hover:border-[#38BDF8]/40 transition-colors"
        >
          Open Terminal <ArrowUpRight className="w-3.5 h-3.5 text-[#38BDF8]" />
        </button>
      </div>

      {/* Top Conviction Score Banner */}
      <div className="rounded-xl border border-[#123B4D] bg-[#08151D] p-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-4">
          <div
            className={`w-14 h-14 rounded-lg border flex flex-col items-center justify-center shrink-0 ${gradeBadgeClass(
              report.grade
            )}`}
          >
            <span className="text-xl font-bold font-display leading-none">{report.grade}</span>
            <span className="text-[10px] font-mono tabular-nums mt-0.5 opacity-85">
              {report.totalScore.toFixed(0)}/100
            </span>
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold text-[#F8FAFC] font-mono">{report.symbol}</h3>
              <span className="text-xs text-[#9DA7B5]">{report.name}</span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${verdictBadgeClass(
                  report.verdict
                )}`}
              >
                {report.verdict}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px]">
              <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[#CBD5E1] border border-white/[0.08]">
                {report.universe.replace('_', ' ')}
              </span>
              <span className="px-2 py-0.5 rounded bg-[#38BDF8]/12 text-[#38BDF8] border border-[#38BDF8]/25">
                {report.trend.regime}
              </span>
              <span className="px-2 py-0.5 rounded bg-[#F0B90B]/12 text-[#F0B90B] border border-[#F0B90B]/25">
                Vol: {report.volatility.state}
              </span>
              <span className="text-[#9DA7B5] font-mono tabular-nums">
                R:R {report.impliedRR.toFixed(2)}x
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 font-mono tabular-nums">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#9DA7B5]">Last Price</div>
            <div className="text-xl font-bold text-[#F8FAFC]">
              {formatAssetPrice(report.price, report.currency, report.decimals)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#9DA7B5]">24h Change</div>
            <div
              className={`text-base font-bold ${
                report.change24hPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
              }`}
            >
              {formatPct(report.change24hPct)}
            </div>
          </div>
          {compareReport && (
            <div className="pl-4 border-l border-white/[0.1]">
              <div className="text-[10px] uppercase tracking-wider text-[#F0B90B]">
                vs {compareReport.symbol}
              </div>
              <div className="text-sm font-bold text-[#F8FAFC]">
                {compareReport.grade} ({compareReport.totalScore.toFixed(0)}/100)
              </div>
              <div className="text-[10px] text-[#9DA7B5]">
                Delta:{' '}
                <span
                  className={
                    report.totalScore >= compareReport.totalScore
                      ? 'text-[#0ECB81]'
                      : 'text-[#F6465D]'
                  }
                >
                  {report.totalScore >= compareReport.totalScore ? '+' : ''}
                  {(report.totalScore - compareReport.totalScore).toFixed(0)} pts
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Chart + 5-Pillar Radar Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Live Structure &amp; Key Levels ({report.symbol})
            </h4>
            <span className="text-[11px] font-mono tabular-nums text-[#9DA7B5]">
              RSI {report.rsi.toFixed(1)} · EMA9/21{' '}
              <span className={report.ema9 >= report.ema21 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                {report.ema9 >= report.ema21 ? 'Bull' : 'Bear'}
              </span>
            </span>
          </div>
          <CandlestickChart
            candles={report.candles}
            decimals={report.decimals}
            height={250}
            timeframe={chartTf}
            onTimeframeChange={setChartTf}
            priceLines={priceLines}
            defaultShowEMA
            defaultShowBB
            compact
          />
        </div>

        <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 mb-1">
            <div>
              <h4 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
                5-Pillar Multi-Analysis Radar
              </h4>
              <p className="text-[11px] text-[#9DA7B5]">
                Weighted 0–100 score across Trend, Momentum, Volatility, Flow/Fund. &amp; R:R.
              </p>
            </div>
            <div className="flex items-center gap-2 text-[10px] font-mono">
              <span className="inline-flex items-center gap-1 text-[#38BDF8]">
                <span className="w-2 h-2 rounded-sm bg-[#38BDF8]" />
                {report.symbol.replace('USDT', '')}
              </span>
              {compareReport && (
                <span className="inline-flex items-center gap-1 text-[#F0B90B]">
                  <span className="w-2 h-2 rounded-sm bg-[#F0B90B]" />
                  {compareReport.symbol.replace('USDT', '')}
                </span>
              )}
            </div>
          </div>

          <div className="w-full" style={{ height: 250 }}>
            <ResponsiveContainer width="100%" height={250}>
              <RadarChart data={radarData} outerRadius="72%">
                <PolarGrid stroke="rgba(255,255,255,0.1)" />
                <PolarAngleAxis dataKey="axis" tick={{ fill: '#CBD5E1', fontSize: 10 }} />
                <PolarRadiusAxis
                  domain={[0, 100]}
                  tickCount={5}
                  tick={{ fill: '#64748B', fontSize: 9 }}
                  axisLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#06070A',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F8FAFC',
                  }}
                  formatter={(val, name) => {
                    const num = Number(Array.isArray(val) ? val[0] : (val ?? 0));
                    return [`${num} / 100`, String(name ?? '')];
                  }}
                />
                <Radar
                  name={report.symbol}
                  dataKey="primary"
                  stroke="#38BDF8"
                  fill="#38BDF8"
                  fillOpacity={0.25}
                  strokeWidth={2}
                />
                {compareReport && (
                  <Radar
                    name={compareReport.symbol}
                    dataKey="secondary"
                    stroke="#F0B90B"
                    fill="#F0B90B"
                    fillOpacity={0.14}
                    strokeWidth={2}
                    strokeDasharray="4 3"
                  />
                )}
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* 5-Pillar Horizontal Breakdown Bars */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
            Pillar-by-Pillar Quantitative Scorecard
          </h4>
          {compareReport && (
            <span className="text-[11px] text-[#9DA7B5] font-mono">
              Showing delta vs {compareReport.symbol}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          {report.pillars.map((pillar, idx) => {
            const cmp = compareReport?.pillars[idx];
            const delta = cmp ? Math.round(pillar.score - cmp.score) : null;
            return (
              <div
                key={pillar.key}
                className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold text-[#E2E8F0] truncate">
                    {pillar.label}
                  </span>
                  <span className="text-[10px] font-mono text-[#9DA7B5]">{pillar.status}</span>
                </div>
                <div className="flex items-baseline justify-between font-mono tabular-nums">
                  <span className="text-lg font-bold text-[#F8FAFC]">
                    {Math.round(pillar.score)}
                    <span className="text-[10px] text-[#64748B]">/100</span>
                  </span>
                  {delta !== null && (
                    <span
                      className={`text-[11px] font-semibold ${
                        delta > 0
                          ? 'text-[#0ECB81]'
                          : delta < 0
                            ? 'text-[#F6465D]'
                            : 'text-[#64748B]'
                      }`}
                    >
                      {delta > 0 ? `+${delta}` : delta}
                    </span>
                  )}
                </div>
                <div className="space-y-1">
                  <div className="h-1.5 w-full rounded-sm bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full"
                      style={{
                        width: `${Math.min(100, Math.max(2, pillar.score))}%`,
                        backgroundColor: pillarBarColor(pillar.score),
                      }}
                    />
                  </div>
                  {cmp && (
                    <div className="h-1 w-full rounded-sm bg-white/[0.04] overflow-hidden">
                      <div
                        className="h-full bg-[#F0B90B]/80"
                        style={{ width: `${Math.min(100, Math.max(2, cmp.score))}%` }}
                      />
                    </div>
                  )}
                </div>
                <p className="text-[10px] text-[#9DA7B5] leading-relaxed">{pillar.detail}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Multi-Timeframe Alignment + Active Patterns */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Multi-Timeframe Alignment
            </h4>
            <span className="text-[11px] font-mono tabular-nums text-[#9DA7B5]">
              <span className="text-[#0ECB81]">{report.trend.bullTfCount} Bull</span> ·{' '}
              <span className="text-[#F6465D]">{report.trend.bearTfCount} Bear</span>
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {report.trend.mtf.map((tf) => {
              const cls =
                tf.bias === 'BULL'
                  ? 'border-[#0ECB81]/30 bg-[#0ECB81]/[0.06]'
                  : tf.bias === 'BEAR'
                    ? 'border-[#F6465D]/30 bg-[#F6465D]/[0.06]'
                    : 'border-white/[0.08] bg-[#06070A]';
              const txt =
                tf.bias === 'BULL'
                  ? 'text-[#0ECB81]'
                  : tf.bias === 'BEAR'
                    ? 'text-[#F6465D]'
                    : 'text-[#9DA7B5]';
              return (
                <div key={tf.tf} className={`rounded-lg border p-2.5 space-y-1 ${cls}`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold font-mono text-[#F8FAFC]">{tf.tf}</span>
                    <span className={`text-[10px] font-semibold ${txt}`}>{tf.bias}</span>
                  </div>
                  <div className={`text-[11px] font-medium truncate ${txt}`}>{tf.verdict}</div>
                  <div className="text-[10px] font-mono tabular-nums text-[#9DA7B5]">
                    RSI {tf.rsi.toFixed(0)} · {tf.emaTrend}
                  </div>
                  <div className="text-[10px] text-[#64748B] truncate">{tf.bbPosition}</div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Active Detected Patterns
            </h4>
            <span className="text-[11px] font-mono text-[#9DA7B5]">
              {report.patterns.length} active
            </span>
          </div>
          {report.patterns.length > 0 ? (
            <div className="space-y-2 max-h-[156px] overflow-y-auto pr-1">
              {report.patterns.map((p) => (
                <div
                  key={p.id}
                  className="rounded-lg border border-white/[0.07] bg-[#06070A] p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-[#F8FAFC] truncate">
                        {p.pattern}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-mono border border-white/[0.1] text-[#9DA7B5]">
                        {p.category}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#9DA7B5] mt-0.5">
                      {p.status} · {p.timeframe} · R:R {p.riskReward.toFixed(2)}x
                    </div>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    <span
                      className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold border ${gradeBadgeClass(
                        p.grade
                      )}`}
                    >
                      {p.grade} · {p.confidence.toFixed(0)}%
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-4 text-xs text-[#64748B]">
              No standalone chart pattern triggered on the current bar. Trend &amp; volatility models remain active below.
            </div>
          )}
        </div>
      </div>

      {/* Market-Specific Edge Strip (Derivatives for Crypto / Fundamentals for Equities) */}
      {report.cryptoMeta && (
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8] mb-2.5">
            Derivatives &amp; Positioning Context
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 font-mono tabular-nums">
            <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-[#64748B] font-sans">Funding (8h)</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  report.cryptoMeta.fundingRatePct > 0.02
                    ? 'text-[#F0B90B]'
                    : report.cryptoMeta.fundingRatePct < 0
                      ? 'text-[#0ECB81]'
                      : 'text-[#F8FAFC]'
                }`}
              >
                {report.cryptoMeta.fundingRatePct >= 0 ? '+' : ''}
                {report.cryptoMeta.fundingRatePct.toFixed(4)}%
              </div>
            </div>
            <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-[#64748B] font-sans">Ann. Funding APR</div>
              <div className="text-sm font-bold text-[#F8FAFC] mt-0.5">
                {report.cryptoMeta.annualizedFundingPct >= 0 ? '+' : ''}
                {report.cryptoMeta.annualizedFundingPct.toFixed(1)}%
              </div>
            </div>
            <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-[#64748B] font-sans">Open Interest</div>
              <div className="text-sm font-bold text-[#F8FAFC] mt-0.5">
                ${formatCompactNumber(report.cryptoMeta.openInterestUsd)}
              </div>
            </div>
            <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-[#64748B] font-sans">OI 24h Delta</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  report.cryptoMeta.oiChange24hPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatPct(report.cryptoMeta.oiChange24hPct)}
              </div>
            </div>
            <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-[#64748B] font-sans">OI / Price Regime</div>
              <div className="text-xs font-semibold font-sans text-[#E2E8F0] mt-1 truncate">
                {report.cryptoMeta.oiRegime}
              </div>
            </div>
            <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-[#64748B] font-sans">COIN-M Inverse</div>
              <div className="text-xs font-semibold text-[#F8FAFC] mt-1">
                {report.cryptoMeta.coinMSupported
                  ? `Active (${(report.cryptoMeta.coinMFundingPct ?? 0).toFixed(4)}%)`
                  : 'USDⓈ-M Only'}
              </div>
            </div>
          </div>
        </div>
      )}

      {report.equityMeta && (
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0ECB81] mb-2.5">
            Fundamental &amp; Valuation Context · {report.equityMeta.exchange} ({report.equityMeta.sector})
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 font-mono tabular-nums">
            <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-[#64748B] font-sans">Fundamental Grade</div>
              <div className="text-sm font-bold text-[#0ECB81] mt-0.5">
                {report.equityMeta.fundamentalGrade} ({report.equityMeta.fundamentalScore}/100)
              </div>
            </div>
            <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-[#64748B] font-sans">
                {report.equityMeta.peOrErLabel}
              </div>
              <div className="text-sm font-bold text-[#F8FAFC] mt-0.5">
                {report.equityMeta.peOrErValue}
              </div>
            </div>
            <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-[#64748B] font-sans">Dividend Yield</div>
              <div className="text-sm font-bold text-[#F8FAFC] mt-0.5">
                {report.equityMeta.dividendYieldPct.toFixed(2)}%
              </div>
            </div>
            <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-[#64748B] font-sans">Analyst Consensus</div>
              <div className="text-xs font-semibold font-sans text-[#38BDF8] mt-1">
                {report.equityMeta.analystRating}
              </div>
            </div>
            <div className="rounded-lg bg-[#06070A] border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-[#64748B] font-sans">12M Target / Upside</div>
              <div className="text-sm font-bold text-[#F8FAFC] mt-0.5">
                {formatAssetPrice(report.equityMeta.analystTarget, report.currency, report.decimals)}{' '}
                <span
                  className={`text-[11px] ${
                    report.equityMeta.upsidePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }`}
                >
                  ({formatPct(report.equityMeta.upsidePct)})
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated "Why This Setup Is Interesting" Deep Explainer Card */}
      <div className="rounded-xl border border-white/[0.09] bg-[#0B0E13] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider bg-[#38BDF8]/12 text-[#38BDF8] border border-[#38BDF8]/25 mb-1.5">
              <Brain className="w-3 h-3" /> {report.explanation.contextTag}
            </div>
            <h4 className="text-base font-bold text-[#F8FAFC]">
              Why This Setup Is Interesting
            </h4>
          </div>
          <button
            type="button"
            disabled={briefLoading}
            onClick={handleGenerateBrief}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-md bg-[#38BDF8]/15 border border-[#38BDF8]/40 text-xs font-semibold text-[#38BDF8] hover:bg-[#38BDF8]/25 disabled:opacity-60 transition-colors shrink-0"
          >
            {briefLoading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Generating Brief...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                {cachedBrief ? 'Refresh Deep AI Brief' : 'Generate Deep AI Brief'}
              </>
            )}
          </button>
        </div>

        {/* Instant Quantitative Thesis (Always visible!) */}
        <div className="space-y-3">
          <div className="text-sm font-semibold text-[#F8FAFC]">{report.explanation.headline}</div>
          <p className="text-xs text-[#CBD5E1] leading-relaxed">
            {report.explanation.whyInteresting}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {report.explanation.confluenceChecks.map((chk, idx) => (
              <div
                key={`${chk.label}-${idx}`}
                className="rounded-lg border border-white/[0.06] bg-[#06070A] p-2.5 flex items-start gap-2"
              >
                {chk.impact === 'positive' ? (
                  <CheckCircle2 className="w-4 h-4 text-[#0ECB81] shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-[#F0B90B] shrink-0 mt-0.5" />
                )}
                <div className="text-xs">
                  <div className="font-semibold text-[#F8FAFC]">{chk.label}</div>
                  <div className="text-[11px] text-[#9DA7B5] mt-0.5">{chk.detail}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="rounded-lg border border-[#0ECB81]/20 bg-[#0ECB81]/[0.04] p-3 space-y-1">
              <div className="text-[11px] font-semibold text-[#0ECB81] flex items-center gap-1.5">
                <Target className="w-3.5 h-3.5" /> Execution Plan
              </div>
              <p className="text-xs text-[#CBD5E1] leading-relaxed">
                {report.explanation.executionPlan}
              </p>
            </div>
            <div className="rounded-lg border border-[#F6465D]/20 bg-[#F6465D]/[0.04] p-3 space-y-1">
              <div className="text-[11px] font-semibold text-[#F6465D] flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5" /> Invalidation Rule
              </div>
              <p className="text-xs text-[#CBD5E1] leading-relaxed">
                {report.explanation.invalidationRule}
              </p>
            </div>
          </div>

          {report.explanation.watchOuts.length > 0 && (
            <div className="text-[11px] text-[#9DA7B5] flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
              <span className="font-semibold text-[#F0B90B]">Watch-outs:</span>
              {report.explanation.watchOuts.map((w, i) => (
                <span key={i}>• {w}</span>
              ))}
            </div>
          )}
        </div>

        {/* Inline error (never hides instant quantitative thesis, never asks for API key) */}
        {briefError && (
          <div className="rounded-lg border border-[#F0B90B]/30 bg-[#F0B90B]/[0.06] px-3.5 py-2.5 text-xs text-[#FDE68A] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-[#F0B90B] shrink-0 mt-0.5" />
            <span>{briefError}</span>
          </div>
        )}

        {/* On-Demand Server-Side Deep AI Brief Output */}
        {cachedBrief && (
          <div className="rounded-xl border border-[#38BDF8]/40 bg-[#061820] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#38BDF8] uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5" /> Deep AI Analyst Brief
              </span>
              <span className="text-[10px] font-mono text-[#7DD3FC]">
                Generated {formatTimeShort(cachedBrief.generatedAt)}
              </span>
            </div>
            <div className="text-sm font-bold text-[#F8FAFC]">{cachedBrief.headline}</div>
            <p className="text-xs text-[#E2E8F0] leading-relaxed">{cachedBrief.whyInteresting}</p>
            {cachedBrief.confluenceDrivers.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-[#38BDF8]">Key Confluence Drivers</div>
                <ul className="space-y-1 text-xs text-[#CBD5E1]">
                  {cachedBrief.confluenceDrivers.map((d, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#0ECB81] shrink-0 mt-0.5" />
                      <span>{d}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-[#06070A]/70 border border-white/[0.08] p-2.5">
                <div className="text-[10px] font-semibold uppercase text-[#0ECB81] mb-1">
                  Execution Plan
                </div>
                <div className="text-[#CBD5E1]">{cachedBrief.executionPlan}</div>
              </div>
              <div className="rounded-lg bg-[#06070A]/70 border border-white/[0.08] p-2.5">
                <div className="text-[10px] font-semibold uppercase text-[#F6465D] mb-1">
                  Invalidation Rule
                </div>
                <div className="text-[#CBD5E1]">{cachedBrief.invalidationRule}</div>
              </div>
            </div>
            {cachedBrief.watchOuts.length > 0 && (
              <div className="text-[11px] text-[#FDE68A] space-y-0.5">
                <span className="font-semibold">Risk Watch-outs: </span>
                {cachedBrief.watchOuts.join(' · ')}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Risk-Sized Demo Execution Bar */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1">
          <label className="space-y-1 block">
            <span className="text-[10px] uppercase tracking-wider text-[#9DA7B5] flex justify-between font-mono">
              <span>Risk %</span>
              <span className="text-[#38BDF8] font-semibold">{riskPct.toFixed(1)}%</span>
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

          {isCrypto && (
            <label className="space-y-1 block">
              <span className="text-[10px] uppercase tracking-wider text-[#9DA7B5] flex justify-between font-mono">
                <span>Leverage</span>
                <span className="text-[#F0B90B] font-semibold">{leverage}x</span>
              </span>
              <input
                type="range"
                min={1}
                max={20}
                step={1}
                value={leverage}
                onChange={(e) => setLeverage(Number(e.target.value))}
                className="w-full accent-[#F0B90B]"
              />
            </label>
          )}

          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#9DA7B5]">Risk Budget</div>
            <div className="text-sm font-bold font-mono tabular-nums text-[#F8FAFC] mt-0.5">
              {hideBalances ? '••••' : formatMoney(riskBudgetUsd, displayCurrency)}
            </div>
          </div>

          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#9DA7B5]">
              {isCrypto ? 'Est. Margin' : 'Est. Order / Shares'}
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-[#F8FAFC] mt-0.5">
              {hideBalances ? '••••' : formatMoney(clampedMarginUsd, displayCurrency)}
              {!isCrypto && (
                <span className="text-[11px] text-[#38BDF8] ml-1.5">({estShares} sh)</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isCrypto ? (
            <>
              <button
                type="button"
                onClick={() => handleDemoTrade('LONG')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0ECB81] text-[#06070A] text-xs font-bold hover:bg-[#0ECB81]/90 transition-colors"
              >
                <Zap className="w-3.5 h-3.5" /> Demo Long {leverage}x
              </button>
              <button
                type="button"
                onClick={() => handleDemoTrade('SHORT')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#F6465D] text-[#F8FAFC] text-xs font-bold hover:bg-[#F6465D]/90 transition-colors"
              >
                Demo Short {leverage}x
              </button>
              <button
                type="button"
                onClick={() => handleDemoTrade('SPOT_BUY')}
                className="px-3 py-2 rounded-md bg-white/[0.06] border border-white/[0.12] text-xs font-semibold text-[#F8FAFC] hover:border-[#38BDF8]/40 transition-colors"
              >
                Spot Buy
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleDemoTrade('STOCK_BUY')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0ECB81] text-[#06070A] text-xs font-bold hover:bg-[#0ECB81]/90 transition-colors"
              >
                <Zap className="w-3.5 h-3.5" /> Demo Buy {estShares} sh
              </button>
              <button
                type="button"
                onClick={() => handleDemoTrade('STOCK_SELL')}
                className="px-3 py-2 rounded-md bg-[#F6465D]/15 border border-[#F6465D]/40 text-xs font-semibold text-[#F6465D] hover:bg-[#F6465D]/25 transition-colors"
              >
                Sell {estShares} sh
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
