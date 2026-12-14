import React, { useMemo } from 'react';
import {
  Activity,
  Calculator,
  Layers,
  Percent,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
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
import { CryptoPair, FuturesContractType, Timeframe } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import {
  analyzeCandles,
  computeATR,
  computeTrendAndSupportResistance,
} from '../../utils/indicators';
import {
  FUTURES_MMR_TIERS,
  buildContractSpec,
  calculateContractLiquidation,
  classifyOiPriceRegime,
  getFuturesMmrTier,
  isCoinMSupported,
} from '../../utils/futuresContracts';
import { formatCompactNumber, formatPct, formatPrice } from '../../utils/format';
import { FundingOpenInterestPanel } from './FundingOpenInterestPanel';
import { LiquidationRiskPanel, type LoadedSetupPayload } from './LiquidationRiskPanel';

export type { LoadedSetupPayload };
export type FuturesToolTab = 'analysis' | 'funding' | 'leverage' | 'liquidation' | 'risk';

export function getTierForNotional(notional: number) {
  return getFuturesMmrTier(notional);
}

interface FuturesAnalyticsDeckProps {
  store: TradingStore;
  pair: CryptoPair;
  contractType: FuturesContractType;
  activeTab: FuturesToolTab;
  onTabChange: (tab: FuturesToolTab) => void;
  currentLeverage: number;
  currentMargin: number;
  currentMarginMode: 'ISOLATED' | 'CROSS';
  onApplyLeverage: (lev: number) => void;
  onSelectContract: (symbol: string, type: FuturesContractType) => void;
  onLoadSetup: (setup: LoadedSetupPayload) => void;
  onOpenMarginModal: (posId: string) => void;
}

const COMPARE_LEVERAGES = [1, 2, 3, 5, 10, 15, 20, 25, 50, 75, 100, 125];

export const FuturesAnalyticsDeck: React.FC<FuturesAnalyticsDeckProps> = ({
  store,
  pair,
  contractType,
  activeTab,
  onTabChange,
  currentLeverage,
  currentMargin,
  currentMarginMode,
  onApplyLeverage,
  onSelectContract,
  onLoadSetup,
  onOpenMarginModal,
}) => {
  const { cryptos, futuresPositions, nextFundingTimeMs, riskSettings } = store;

  const activeSpec = useMemo(
    () => buildContractSpec(pair, contractType),
    [pair, contractType]
  );
  const usdsSpec = useMemo(() => buildContractSpec(pair, 'USDS_M'), [pair]);
  const coinMAvailable = isCoinMSupported(pair.base);
  const coinMSpec = useMemo(
    () => (coinMAvailable ? buildContractSpec(pair, 'COIN_M') : null),
    [pair, coinMAvailable]
  );

  const safeOpen = pair.open24h > 0 ? pair.open24h : pair.price || 1;
  const change24h = ((pair.price - safeOpen) / safeOpen) * 100;

  const primaryTech = useMemo(() => analyzeCandles(pair.candles), [pair.candles]);
  const trendSr = useMemo(
    () => computeTrendAndSupportResistance(pair.candles, pair.price, pair.high24h, pair.low24h),
    [pair.candles, pair.price, pair.high24h, pair.low24h]
  );
  const atr = useMemo(
    () => Math.max(pair.price * 0.0055, computeATR(pair.candles, 14)),
    [pair.candles, pair.price]
  );

  // Multi-timeframe Long/Short alignment derived from pair.candles windows
  const mtfSignals = useMemo(() => {
    const configs: Array<{ tf: Timeframe; lookback: number; stride: number }> = [
      { tf: '1m', lookback: 18, stride: 1 },
      { tf: '5m', lookback: 26, stride: 1 },
      { tf: '15m', lookback: 38, stride: 1 },
      { tf: '1H', lookback: 50, stride: 2 },
      { tf: '4H', lookback: 60, stride: 3 },
      { tf: '1D', lookback: 64, stride: 4 },
    ];
    return configs.map(({ tf, lookback, stride }) => {
      const slice = pair.candles.slice(-lookback);
      const sampled = slice.filter((_, i) => i % stride === 0 || i === slice.length - 1);
      const t = analyzeCandles(sampled.length >= 6 ? sampled : slice);
      const bias: 'LONG' | 'SHORT' | 'NEUTRAL' =
        t.score >= 1 ? 'LONG' : t.score <= -1 ? 'SHORT' : 'NEUTRAL';
      return { tf, ...t, bias };
    });
  }, [pair.candles]);

  // Long & Short positioning metrics
  const sentiment = useMemo(() => {
    const fundingBias = activeSpec.fundingRate * 10_000; // bps
    const rawLong = 50 + primaryTech.score * 3.4 + change24h * 0.85 + fundingBias * 1.1;
    const longPct = Math.max(28, Math.min(76, Number(rawLong.toFixed(1))));
    const shortPct = Number((100 - longPct).toFixed(1));
    const lsRatio = Number((longPct / Math.max(1, shortPct)).toFixed(2));

    const topTraderLong = Math.max(
      30,
      Math.min(78, Number((longPct + (primaryTech.emaTrend === 'Bullish' ? 3.8 : -3.4)).toFixed(1)))
    );
    const topTraderShort = Number((100 - topTraderLong).toFixed(1));
    const topRatio = Number((topTraderLong / Math.max(1, topTraderShort)).toFixed(2));

    const takerBuyPct = Math.max(
      32,
      Math.min(
        72,
        Number((50 + primaryTech.score * 2.9 + (primaryTech.macdHist >= 0 ? 3.2 : -3.2)).toFixed(1))
      )
    );
    const takerSellPct = Number((100 - takerBuyPct).toFixed(1));

    const longVotes = mtfSignals.filter((m) => m.bias === 'LONG').length;
    const shortVotes = mtfSignals.filter((m) => m.bias === 'SHORT').length;
    const overallBias: 'Long Bias' | 'Short Bias' | 'Balanced' =
      longVotes - shortVotes >= 2
        ? 'Long Bias'
        : shortVotes - longVotes >= 2
          ? 'Short Bias'
          : primaryTech.score >= 1
            ? 'Long Bias'
            : primaryTech.score <= -1
              ? 'Short Bias'
              : 'Balanced';

    const now = Date.now();
    const ratioHistory = Array.from({ length: 12 }, (_, i) => {
      const ts = now - (11 - i) * 2 * 3600_000;
      const label = new Date(ts).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const wave = i === 11 ? 0 : Math.sin(i * 0.78 + pair.decimals) * 0.16;
      const ratio = Number(Math.max(0.55, lsRatio - (11 - i) * 0.012 + wave).toFixed(2));
      return { label, ratio };
    });

    return {
      longPct,
      shortPct,
      lsRatio,
      topTraderLong,
      topTraderShort,
      topRatio,
      takerBuyPct,
      takerSellPct,
      longVotes,
      shortVotes,
      overallBias,
      ratioHistory,
    };
  }, [activeSpec.fundingRate, primaryTech, change24h, mtfSignals, pair.decimals]);

  // Estimated liquidation cluster heatmap around active mark price
  const liqClusters = useMemo(() => {
    const baseLiq = activeSpec.openInterestUsd * 0.0018;
    const offsets = [-8, -6, -4, -2.5, -1.5, 1.5, 2.5, 4, 6, 8];
    return offsets.map((pct) => {
      const level = activeSpec.markPrice * (1 + pct / 100);
      const isLongLiq = pct < 0;
      const proximityWeight = Math.exp(-Math.abs(pct) / 4.8);
      const skew = isLongLiq ? sentiment.longPct / 50 : sentiment.shortPct / 50;
      const wave = 0.78 + Math.abs(Math.sin(pct * 1.9 + pair.decimals)) * 0.55;
      const estUsdM = Number(((baseLiq * proximityWeight * skew * wave) / 1_000_000).toFixed(2));
      return {
        label: `${pct > 0 ? '+' : ''}${pct}%`,
        priceLabel: formatPrice(level, pair.decimals),
        estUsdM: Math.max(0.05, estUsdM),
        side: isLongLiq ? 'Long Liq' : 'Short Liq',
      };
    });
  }, [activeSpec.openInterestUsd, activeSpec.markPrice, sentiment.longPct, sentiment.shortPct, pair.decimals]);

  // Actionable ATR-based Long & Short setups
  const setups = useMemo(() => {
    const entry = activeSpec.markPrice;
    const stopDist = atr * 1.35;
    const safeLev = Math.min(riskSettings.maxLeverage, activeSpec.maxLeverage, 10);
    const defaultMargin = Math.max(100, Math.round(currentMargin || 1000));

    const longSl = Math.max(0.00001, entry - stopDist);
    const longTp = entry + stopDist * 2.4;
    const shortSl = entry + stopDist;
    const shortTp = Math.max(0.00001, entry - stopDist * 2.4);

    return {
      long: {
        side: 'LONG' as const,
        entry,
        sl: Number(longSl.toFixed(pair.decimals)),
        tp: Number(longTp.toFixed(pair.decimals)),
        slPct: ((entry - longSl) / entry) * 100,
        tpPct: ((longTp - entry) / entry) * 100,
        rr: 2.4,
        leverage: safeLev,
        marginUsdt: defaultMargin,
      },
      short: {
        side: 'SHORT' as const,
        entry,
        sl: Number(shortSl.toFixed(pair.decimals)),
        tp: Number(shortTp.toFixed(pair.decimals)),
        slPct: ((shortSl - entry) / entry) * 100,
        tpPct: ((entry - shortTp) / entry) * 100,
        rr: 2.4,
        leverage: safeLev,
        marginUsdt: defaultMargin,
      },
    };
  }, [activeSpec.markPrice, activeSpec.maxLeverage, atr, pair.decimals, riskSettings.maxLeverage, currentMargin]);

  const activeRegime = useMemo(
    () => classifyOiPriceRegime(change24h, activeSpec.oiChange24hPct),
    [change24h, activeSpec.oiChange24hPct]
  );

  const currentNotional = Math.max(0, currentMargin) * Math.max(1, currentLeverage);
  const currentTier = getFuturesMmrTier(currentNotional);

  const tabs: Array<{ id: FuturesToolTab; label: string; icon: React.ReactNode }> = [
    {
      id: 'analysis',
      label: 'Long / Short',
      icon: <Activity className="w-3.5 h-3.5" />,
    },
    {
      id: 'funding',
      label: 'Funding & OI',
      icon: <Percent className="w-3.5 h-3.5" />,
    },
    {
      id: 'leverage',
      label: 'Leverage & Tiers',
      icon: <Layers className="w-3.5 h-3.5" />,
    },
    {
      id: 'liquidation',
      label: 'Liq Calculator',
      icon: <Calculator className="w-3.5 h-3.5" />,
    },
    {
      id: 'risk',
      label: 'Risk & Reward',
      icon: <ShieldCheck className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <div className="bg-[#0B0E13] border border-white/[0.08] rounded-xl overflow-hidden">
      {/* Segmented 5-Pillar Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 sm:px-4 py-2.5 border-b border-white/[0.07] bg-[#06070A]/75">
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
                    ? contractType === 'COIN_M'
                      ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/35'
                      : 'bg-[#A78BFA]/15 text-[#C4B5FD] border-[#A78BFA]/35'
                    : 'bg-transparent text-[#848E9C] border-transparent hover:text-[#EAECEF] hover:bg-white/[0.04]'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono shrink-0">
          <span
            className={`px-2 py-0.5 rounded border font-semibold ${
              contractType === 'COIN_M'
                ? 'bg-[#F0B90B]/12 text-[#F0B90B] border-[#F0B90B]/30'
                : 'bg-[#A78BFA]/12 text-[#C4B5FD] border-[#A78BFA]/30'
            }`}
          >
            {activeSpec.contractLabel}
          </span>
          {futuresPositions.length > 0 && (
            <span className="text-[#848E9C] hidden md:inline">
              {futuresPositions.length} open
            </span>
          )}
        </div>
      </div>

      {/* =================================================================== */}
      {/* TAB 1: LONG & SHORT ANALYSIS + USDⓈ-M / COIN-M CONTRACT MATRIX      */}
      {/* =================================================================== */}
      {activeTab === 'analysis' && (
        <div className="p-3 sm:p-4 space-y-4">
          {/* Positioning Ratios + Consensus */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Global Long / Short Accounts */}
            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#848E9C]">Global Long / Short Ratio</span>
                <span className="font-mono font-semibold text-[#EAECEF] tabular-nums">
                  {sentiment.lsRatio.toFixed(2)}
                </span>
              </div>
              <div className="flex h-2.5 rounded-sm overflow-hidden bg-white/[0.05] gap-0.5">
                <div
                  className="bg-[#0ECB81] h-full rounded-sm"
                  style={{ width: `${sentiment.longPct}%` }}
                />
                <div
                  className="bg-[#F6465D] h-full rounded-sm"
                  style={{ width: `${sentiment.shortPct}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-mono tabular-nums">
                <span className="text-[#0ECB81]">{sentiment.longPct}% Long</span>
                <span className="text-[#F6465D]">{sentiment.shortPct}% Short</span>
              </div>
            </div>

            {/* Top Trader Positioning */}
            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#848E9C]">Top Trader Positions</span>
                <span className="font-mono font-semibold text-[#EAECEF] tabular-nums">
                  {sentiment.topRatio.toFixed(2)}
                </span>
              </div>
              <div className="flex h-2.5 rounded-sm overflow-hidden bg-white/[0.05] gap-0.5">
                <div
                  className="bg-[#34D399] h-full rounded-sm"
                  style={{ width: `${sentiment.topTraderLong}%` }}
                />
                <div
                  className="bg-[#FB7185] h-full rounded-sm"
                  style={{ width: `${sentiment.topTraderShort}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-mono tabular-nums">
                <span className="text-[#34D399]">{sentiment.topTraderLong}% Long</span>
                <span className="text-[#FB7185]">{sentiment.topTraderShort}% Short</span>
              </div>
            </div>

            {/* Taker Buy / Sell Volume */}
            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#848E9C]">Taker Buy / Sell Flow</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                    sentiment.overallBias === 'Long Bias'
                      ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30'
                      : sentiment.overallBias === 'Short Bias'
                        ? 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30'
                        : 'bg-white/[0.05] text-[#CBD5E1] border-white/[0.1]'
                  }`}
                >
                  {sentiment.overallBias}
                </span>
              </div>
              <div className="flex h-2.5 rounded-sm overflow-hidden bg-white/[0.05] gap-0.5">
                <div
                  className="bg-[#0ECB81] h-full rounded-sm"
                  style={{ width: `${sentiment.takerBuyPct}%` }}
                />
                <div
                  className="bg-[#F6465D] h-full rounded-sm"
                  style={{ width: `${sentiment.takerSellPct}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-mono tabular-nums">
                <span className="text-[#0ECB81]">{sentiment.takerBuyPct}% Buy</span>
                <span className="text-[#F6465D]">{sentiment.takerSellPct}% Sell</span>
              </div>
            </div>
          </div>

          {/* Side-by-Side USDⓈ-M vs COIN-M Contract Specification Comparison */}
          <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#EAECEF]">
                USDⓈ-M vs COIN-M Contract Comparison — {pair.base}
              </span>
              <span className="text-[10px] text-[#6B7280]">
                Switch directly between linear USDT and inverse {pair.base} settlement
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {/* USDⓈ-M Card */}
              <div
                onClick={() => onSelectContract(pair.symbol, 'USDS_M')}
                className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                  contractType === 'USDS_M'
                    ? 'bg-[#A78BFA]/[0.08] border-[#A78BFA]/45'
                    : 'bg-[#0B0E13] border-white/[0.06] hover:border-white/[0.18]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#EAECEF]">
                      {usdsSpec.contractLabel}
                    </span>
                    <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-[#A78BFA]/20 text-[#C4B5FD]">
                      USDⓈ-M Linear
                    </span>
                  </div>
                  {contractType === 'USDS_M' && (
                    <span className="text-[10px] font-semibold text-[#C4B5FD]">ACTIVE</span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 mt-2.5 text-[11px] font-mono tabular-nums">
                  <div>
                    <div className="text-[9px] font-sans text-[#6B7280]">Margin / Settle</div>
                    <div className="text-[#EAECEF]">USDT</div>
                  </div>
                  <div>
                    <div className="text-[9px] font-sans text-[#6B7280]">8h Funding</div>
                    <div
                      className={
                        usdsSpec.fundingRate >= 0 ? 'text-[#F0B90B]' : 'text-[#38BDF8]'
                      }
                    >
                      {usdsSpec.fundingRate >= 0 ? '+' : ''}
                      {(usdsSpec.fundingRate * 100).toFixed(4)}%
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[9px] font-sans text-[#6B7280]">Open Interest</div>
                    <div className="text-[#EAECEF]">
                      ${formatCompactNumber(usdsSpec.openInterestUsd)}
                    </div>
                  </div>
                </div>
                <div className="flex justify-between text-[10px] text-[#848E9C] mt-2 pt-1.5 border-t border-white/[0.05]">
                  <span>Max Lev: {usdsSpec.maxLeverage}x · Fee 0.02%/0.04%</span>
                  <span className="font-mono">
                    Basis {usdsSpec.basisPct >= 0 ? '+' : ''}
                    {usdsSpec.basisPct.toFixed(3)}%
                  </span>
                </div>
              </div>

              {/* COIN-M Card */}
              {coinMSpec ? (
                <div
                  onClick={() => onSelectContract(pair.symbol, 'COIN_M')}
                  className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                    contractType === 'COIN_M'
                      ? 'bg-[#F0B90B]/[0.08] border-[#F0B90B]/45'
                      : 'bg-[#0B0E13] border-white/[0.06] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#EAECEF]">
                        {coinMSpec.contractLabel}
                      </span>
                      <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-[#F0B90B]/20 text-[#F0B90B]">
                        COIN-M Inverse
                      </span>
                    </div>
                    {contractType === 'COIN_M' && (
                      <span className="text-[10px] font-semibold text-[#F0B90B]">ACTIVE</span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-2.5 text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="text-[9px] font-sans text-[#6B7280]">Margin / Mult</div>
                      <div className="text-[#EAECEF]">
                        {coinMSpec.settlementAsset} · ${coinMSpec.contractSizeUsd}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] font-sans text-[#6B7280]">8h Funding</div>
                      <div
                        className={
                          coinMSpec.fundingRate >= 0 ? 'text-[#F0B90B]' : 'text-[#38BDF8]'
                        }
                      >
                        {coinMSpec.fundingRate >= 0 ? '+' : ''}
                        {(coinMSpec.fundingRate * 100).toFixed(4)}%
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[9px] font-sans text-[#6B7280]">Open Interest</div>
                      <div className="text-[#EAECEF]">
                        ${formatCompactNumber(coinMSpec.openInterestUsd)}
                      </div>
                    </div>
                  </div>
                  <div className="flex justify-between text-[10px] text-[#848E9C] mt-2 pt-1.5 border-t border-white/[0.05]">
                    <span>
                      Max Lev: {coinMSpec.maxLeverage}x · Qtr: {coinMSpec.quarterlyCode}
                    </span>
                    <span className="font-mono">
                      Basis {coinMSpec.basisPct >= 0 ? '+' : ''}
                      {coinMSpec.basisPct.toFixed(3)}%
                    </span>
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-lg border border-dashed border-white/[0.1] bg-[#0B0E13] flex flex-col justify-center gap-1 text-xs">
                  <span className="font-semibold text-[#9CA3AF]">
                    COIN-M Not Listed for {pair.base}
                  </span>
                  <span className="text-[11px] text-[#6B7280]">
                    {pair.symbol} trades on linear USDⓈ-M only. Select BTC, ETH, BNB, SOL, XRP, ADA, DOGE, LINK, AVAX, DOT, NEAR, or ATOM for COIN-M inverse contracts.
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Charts Row: Intraday L/S Ratio Trend + Estimated Liquidation Heatmap */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <div className="text-xs font-semibold text-[#EAECEF]">
                    Intraday Long / Short Ratio Trend
                  </div>
                  <div className="text-[10px] text-[#6B7280]">
                    &gt;1.00 = Net Long Crowding · &lt;1.00 = Net Short Crowding
                  </div>
                </div>
                <span className="font-mono text-xs font-semibold text-[#C4B5FD]">
                  {sentiment.lsRatio.toFixed(2)}x
                </span>
              </div>
              <ResponsiveContainer width="100%" height={184}>
                <AreaChart
                  data={sentiment.ratioHistory}
                  margin={{ top: 6, right: 8, left: -20, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="lsRatioGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0ECB81" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#0ECB81" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#6B7280', fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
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
                    formatter={(val) => {
                      const num = Number(Array.isArray(val) ? val[0] : (val ?? 0));
                      return [`${num.toFixed(2)}`, 'L/S Ratio'];
                    }}
                  />
                  <ReferenceLine y={1} stroke="rgba(255,255,255,0.22)" strokeDasharray="3 3" />
                  <Area
                    type="monotone"
                    dataKey="ratio"
                    stroke="#0ECB81"
                    strokeWidth={1.7}
                    fill="url(#lsRatioGrad)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <div className="text-xs font-semibold text-[#EAECEF]">
                    Est. Liquidation Clusters ($M)
                  </div>
                  <div className="text-[10px] text-[#6B7280]">
                    Green = Long liq below mark · Red = Short liq above mark
                  </div>
                </div>
                <span className="text-[10px] font-mono text-[#848E9C]">
                  Regime: {activeRegime.regime}
                </span>
              </div>
              <ResponsiveContainer width="100%" height={184}>
                <BarChart data={liqClusters} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#6B7280', fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#6B7280', fontSize: 10 }}
                    tickFormatter={(v) => `$${v}M`}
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
                    formatter={(val, _name, item) => {
                      const num = Number(Array.isArray(val) ? val[0] : (val ?? 0));
                      const p = (item?.payload as { priceLabel?: string; side?: string } | undefined);
                      return [
                        `$${num.toFixed(2)}M @ ${p?.priceLabel ?? ''}`,
                        p?.side ?? 'Cluster',
                      ];
                    }}
                  />
                  <Bar dataKey="estUsdM" radius={[2, 2, 0, 0]} isAnimationActive={false}>
                    {liqClusters.map((c) => (
                      <Cell
                        key={c.label}
                        fill={c.side === 'Long Liq' ? '#0ECB81' : '#F6465D'}
                        fillOpacity={0.75}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Multi-Timeframe Confluence Strip */}
          <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#EAECEF]">
                Multi-Timeframe Signal Confluence ({sentiment.longVotes}L / {sentiment.shortVotes}S)
              </span>
              <span className="text-[11px] font-mono text-[#848E9C]">
                Structure: {trendSr.structure} · BB {trendSr.bbRegime} · {trendSr.maAlignment}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {mtfSignals.map((m) => (
                <div
                  key={m.tf}
                  className="p-2 rounded bg-[#0B0E13] border border-white/[0.06] text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-[#EAECEF]">{m.tf}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded text-[9px] font-semibold border ${
                        m.bias === 'LONG'
                          ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30'
                          : m.bias === 'SHORT'
                            ? 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30'
                            : 'bg-white/[0.04] text-[#9CA3AF] border-white/[0.08]'
                      }`}
                    >
                      {m.bias}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-[#848E9C] mt-1 tabular-nums">
                    RSI {m.rsi.toFixed(0)} · {m.emaTrend}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* One-Click ATR Long & Short Trade Setups */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[setups.long, setups.short].map((s) => {
              const isLong = s.side === 'LONG';
              return (
                <div
                  key={s.side}
                  className={`p-3 rounded-lg bg-[#06070A] border ${
                    isLong ? 'border-[#0ECB81]/25' : 'border-[#F6465D]/25'
                  } space-y-2.5`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      {isLong ? (
                        <TrendingUp className="w-4 h-4 text-[#0ECB81]" />
                      ) : (
                        <TrendingDown className="w-4 h-4 text-[#F6465D]" />
                      )}
                      <span className="text-xs font-semibold text-[#EAECEF]">
                        {isLong ? 'Bullish Long' : 'Bearish Short'} ATR Plan ({s.leverage}x)
                      </span>
                    </div>
                    <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-white/[0.05] text-[#F0B90B]">
                      R:R 1:{s.rr.toFixed(1)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                    <div className="p-2 rounded bg-[#0B0E13]">
                      <div className="text-[9px] font-sans text-[#6B7280]">Entry (Mark)</div>
                      <div className="text-[#EAECEF]">
                        {formatPrice(s.entry, pair.decimals)}
                      </div>
                    </div>
                    <div className="p-2 rounded bg-[#0B0E13]">
                      <div className="text-[9px] font-sans text-[#0ECB81]">
                        TP ({isLong ? '+' : '-'}
                        {s.tpPct.toFixed(1)}%)
                      </div>
                      <div className="text-[#0ECB81]">
                        {formatPrice(s.tp, pair.decimals)}
                      </div>
                    </div>
                    <div className="p-2 rounded bg-[#0B0E13]">
                      <div className="text-[9px] font-sans text-[#F6465D]">
                        SL ({isLong ? '-' : '+'}
                        {s.slPct.toFixed(1)}%)
                      </div>
                      <div className="text-[#F6465D]">
                        {formatPrice(s.sl, pair.decimals)}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onLoadSetup({
                        contractType,
                        side: s.side,
                        orderType: 'MARKET',
                        entryPrice: s.entry,
                        takeProfit: s.tp,
                        stopLoss: s.sl,
                        leverage: s.leverage,
                        marginUsdt: s.marginUsdt,
                      })
                    }
                    className={`w-full py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors ${
                      isLong
                        ? 'bg-[#0ECB81]/15 hover:bg-[#0ECB81]/25 text-[#0ECB81]'
                        : 'bg-[#F6465D]/15 hover:bg-[#F6465D]/25 text-[#F6465D]'
                    }`}
                  >
                    Load {s.side} Setup into {activeSpec.contractLabel} Ticket
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: FUNDING RATE & OPEN INTEREST INTELLIGENCE                    */}
      {/* =================================================================== */}
      {activeTab === 'funding' && (
        <div className="p-3 sm:p-4">
          <FundingOpenInterestPanel
            cryptos={cryptos}
            activePair={pair}
            contractType={contractType}
            nextFundingTimeMs={nextFundingTimeMs}
            currentNotionalUsd={currentNotional}
            onSelectContract={onSelectContract}
          />
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: LEVERAGE MATRIX & BINANCE TIERED MMR BRACKETS                */}
      {/* =================================================================== */}
      {activeTab === 'leverage' && (
        <div className="p-3 sm:p-4 space-y-4">
          {/* Active Tier Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono tabular-nums">
            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="text-[10px] font-sans text-[#6B7280]">Active Contract</div>
              <div className="text-sm font-semibold text-[#EAECEF] mt-0.5">
                {activeSpec.contractLabel}
              </div>
              <div className="text-[10px] font-sans text-[#848E9C]">
                {contractType === 'COIN_M'
                  ? `Inverse · $${activeSpec.contractSizeUsd}/cont`
                  : 'Linear · USDT settled'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="text-[10px] font-sans text-[#6B7280]">Current Notional</div>
              <div className="text-sm font-semibold text-[#C4B5FD] mt-0.5">
                ${formatCompactNumber(currentNotional)}
              </div>
              <div className="text-[10px] text-[#848E9C]">
                ${Math.round(currentMargin).toLocaleString()} × {currentLeverage}x
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="text-[10px] font-sans text-[#6B7280]">Active MMR Tier</div>
              <div className="text-sm font-semibold text-[#F0B90B] mt-0.5">
                Tier {currentTier.tier} ({currentTier.mmr}%)
              </div>
              <div className="text-[10px] text-[#848E9C]">
                Maint Amt ${currentTier.maintAmt.toLocaleString()}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
              <div className="text-[10px] font-sans text-[#6B7280]">Max Allowed Leverage</div>
              <div className="text-sm font-semibold text-[#0ECB81] mt-0.5">
                {Math.min(activeSpec.maxLeverage, currentTier.maxLev)}x
              </div>
              <div className="text-[10px] font-sans text-[#848E9C]">
                Policy cap: {riskSettings.enforceGuardrails ? `${riskSettings.maxLeverage}x` : 'Off'}
              </div>
            </div>
          </div>

          {/* Tiered MMR Brackets Table */}
          <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2">
            <div className="text-xs font-semibold text-[#EAECEF]">
              Notional Leverage &amp; Maintenance Margin Brackets
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-xs font-mono tabular-nums border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[10px] font-sans uppercase text-[#6B7280] text-right">
                    <th className="py-2 px-2 text-left">Tier</th>
                    <th className="py-2 px-2 text-left">Notional Bracket (USD)</th>
                    <th className="py-2 px-2">Max Leverage</th>
                    <th className="py-2 px-2">Maint. Margin Rate</th>
                    <th className="py-2 px-2">Cum. Maint. Amt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {FUTURES_MMR_TIERS.map((t) => {
                    const active = t.tier === currentTier.tier;
                    return (
                      <tr
                        key={t.tier}
                        className={active ? 'bg-[#F0B90B]/10 text-[#EAECEF]' : 'text-[#9CA3AF]'}
                      >
                        <td className="py-2 px-2 text-left font-semibold">
                          Tier {t.tier}
                          {active && (
                            <span className="ml-2 px-1 py-0.2 rounded text-[9px] font-sans bg-[#F0B90B] text-[#06070A] font-bold">
                              ACTIVE
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-left">
                          ${formatCompactNumber(t.min)} — ${formatCompactNumber(t.max)}
                        </td>
                        <td className="py-2 px-2 text-right text-[#C4B5FD]">
                          {Math.min(activeSpec.maxLeverage, t.maxLev)}x
                        </td>
                        <td className="py-2 px-2 text-right text-[#F0B90B]">{t.mmr}%</td>
                        <td className="py-2 px-2 text-right">${t.maintAmt.toLocaleString()}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Leverage Comparison: Long & Short Liq across Presets */}
          <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#EAECEF]">
                Quick Leverage Matrix (${Math.round(currentMargin || 1000).toLocaleString()} Margin ·{' '}
                {activeSpec.contractType === 'COIN_M' ? 'COIN-M Inverse' : 'USDⓈ-M Linear'})
              </span>
              <span className="text-[10px] text-[#6B7280]">Click to apply to order ticket</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[660px] text-xs font-mono tabular-nums border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[10px] font-sans uppercase text-[#6B7280] text-right">
                    <th className="py-1.5 px-2 text-left">Leverage</th>
                    <th className="py-1.5 px-2">Size (USD)</th>
                    <th className="py-1.5 px-2">Long Liq</th>
                    <th className="py-1.5 px-2">Long Buf</th>
                    <th className="py-1.5 px-2">Short Liq</th>
                    <th className="py-1.5 px-2">Short Buf</th>
                    <th className="py-1.5 px-2 text-right">+1% Move ROE</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {COMPARE_LEVERAGES.filter((lv) => lv <= activeSpec.maxLeverage).map((lv) => {
                    const m = Math.max(100, currentMargin || 1000);
                    const longRes = calculateContractLiquidation({
                      contractType,
                      side: 'LONG',
                      marginMode: currentMarginMode,
                      entryPrice: activeSpec.markPrice,
                      leverage: lv,
                      marginUsd: m,
                      contractSizeUsd: activeSpec.contractSizeUsd,
                    });
                    const shortRes = calculateContractLiquidation({
                      contractType,
                      side: 'SHORT',
                      marginMode: currentMarginMode,
                      entryPrice: activeSpec.markPrice,
                      leverage: lv,
                      marginUsd: m,
                      contractSizeUsd: activeSpec.contractSizeUsd,
                    });
                    const isCur = lv === currentLeverage;
                    const overCap = riskSettings.enforceGuardrails && lv > riskSettings.maxLeverage;
                    return (
                      <tr
                        key={lv}
                        onClick={() => onApplyLeverage(lv)}
                        className={`cursor-pointer transition-colors ${
                          isCur ? 'bg-[#A78BFA]/15' : 'hover:bg-white/[0.025]'
                        }`}
                      >
                        <td className="py-1.5 px-2 text-left font-semibold">
                          <span className={overCap ? 'text-[#F6465D]' : 'text-[#C4B5FD]'}>
                            {lv}x
                          </span>
                          {overCap && (
                            <span className="ml-1.5 text-[9px] font-sans text-[#F6465D]">
                              over cap
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 text-right text-[#EAECEF]">
                          ${formatCompactNumber(m * lv)}
                        </td>
                        <td className="py-1.5 px-2 text-right text-[#0ECB81]">
                          {longRes.liquidationPrice !== null
                            ? formatPrice(longRes.liquidationPrice, pair.decimals)
                            : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-[#848E9C]">
                          {longRes.distancePct !== null ? `-${longRes.distancePct.toFixed(1)}%` : '∞'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-[#F6465D]">
                          {shortRes.liquidationPrice !== null
                            ? formatPrice(shortRes.liquidationPrice, pair.decimals)
                            : 'No Liq'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-[#848E9C]">
                          {shortRes.distancePct !== null
                            ? `+${shortRes.distancePct.toFixed(1)}%`
                            : '∞'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-[#F0B90B]">
                          {formatPct(lv)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: LIQUIDATION PRICE CALCULATOR (USDⓈ-M & COIN-M)               */}
      {/* =================================================================== */}
      {activeTab === 'liquidation' && (
        <div className="p-3 sm:p-4">
          <LiquidationRiskPanel
            view="liquidation"
            store={store}
            pair={pair}
            contractType={contractType}
            currentLeverage={currentLeverage}
            currentMargin={currentMargin}
            currentMarginMode={currentMarginMode}
            atr={atr}
            onApplyLeverage={onApplyLeverage}
            onLoadSetup={onLoadSetup}
            onOpenMarginModal={onOpenMarginModal}
          />
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 5: RISK & REWARD ANALYSIS + GUARDRAILS                          */}
      {/* =================================================================== */}
      {activeTab === 'risk' && (
        <div className="p-3 sm:p-4">
          <LiquidationRiskPanel
            view="risk"
            store={store}
            pair={pair}
            contractType={contractType}
            currentLeverage={currentLeverage}
            currentMargin={currentMargin}
            currentMarginMode={currentMarginMode}
            atr={atr}
            onApplyLeverage={onApplyLeverage}
            onLoadSetup={onLoadSetup}
            onOpenMarginModal={onOpenMarginModal}
          />
        </div>
      )}
    </div>
  );
};
