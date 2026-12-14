import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Clock,
  Download,
  Layers,
  Percent,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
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
import { CryptoPair, FuturesContractType } from '../../types/trading';
import {
  buildContractSpec,
  buildFundingHistory,
  buildOiPriceHistory,
  classifyOiPriceRegime,
  formatFundingCountdown,
  getNextFundingTimestampMs,
  isCoinMSupported,
} from '../../utils/futuresContracts';
import {
  downloadCsv,
  formatCompactNumber,
  formatPct,
  formatPrice,
} from '../../utils/format';

interface FundingOpenInterestPanelProps {
  cryptos: CryptoPair[];
  activePair: CryptoPair;
  contractType: FuturesContractType;
  nextFundingTimeMs: number | null;
  currentNotionalUsd: number;
  onSelectContract: (symbol: string, type: FuturesContractType) => void;
}

type ScreenerFilter = 'ALL' | 'USDS_M' | 'COIN_M' | 'HIGH_CARRY';
type ScreenerSort = 'funding' | 'apr' | 'oi' | 'oiChange' | 'basis' | 'arbSpread';

export const FundingOpenInterestPanel: React.FC<FundingOpenInterestPanelProps> = ({
  cryptos,
  activePair,
  contractType,
  nextFundingTimeMs,
  currentNotionalUsd,
  onSelectContract,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [cashflowNotional, setCashflowNotional] = useState<string>(() =>
    String(Math.max(1000, Math.round(currentNotionalUsd || 10_000)))
  );
  const [cashflowSide, setCashflowSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [screenerFilter, setScreenerFilter] = useState<ScreenerFilter>('ALL');
  const [sortKey, setSortKey] = useState<ScreenerSort>('oi');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Tick 1s live funding countdown
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const targetFundingMs = useMemo(
    () => getNextFundingTimestampMs(nextFundingTimeMs),
    [nextFundingTimeMs]
  );
  const countdown = formatFundingCountdown(targetFundingMs, nowMs);

  const activeSpec = useMemo(
    () => buildContractSpec(activePair, contractType),
    [activePair, contractType]
  );

  const activeChange24h = useMemo(() => {
    const open = activePair.open24h > 0 ? activePair.open24h : activePair.price || 1;
    return ((activePair.price - open) / open) * 100;
  }, [activePair.price, activePair.open24h]);

  const activeRegime = useMemo(
    () => classifyOiPriceRegime(activeChange24h, activeSpec.oiChange24hPct),
    [activeChange24h, activeSpec.oiChange24hPct]
  );

  const fundingHistory = useMemo(() => buildFundingHistory(activeSpec, 12), [activeSpec]);
  const oiPriceHistory = useMemo(
    () => buildOiPriceHistory(activePair, activeSpec, 20),
    [activePair, activeSpec]
  );

  // Build full cross-market USDⓈ-M + COIN-M screener rows
  const allContractRows = useMemo(() => {
    const rows: Array<{
      id: string;
      pair: CryptoPair;
      spec: ReturnType<typeof buildContractSpec>;
      change24h: number;
      regime: ReturnType<typeof classifyOiPriceRegime>;
      arbSpreadAprPct: number;
      oiVolRatio: number;
    }> = [];

    for (const pair of cryptos) {
      const open = pair.open24h > 0 ? pair.open24h : pair.price || 1;
      const change24h = ((pair.price - open) / open) * 100;
      const usdsSpec = buildContractSpec(pair, 'USDS_M');
      const hasCoinM = isCoinMSupported(pair.base);
      const coinMSpec = hasCoinM ? buildContractSpec(pair, 'COIN_M') : null;
      const spreadApr = coinMSpec
        ? Number(Math.abs(coinMSpec.annualizedFundingPct - usdsSpec.annualizedFundingPct).toFixed(2))
        : 0;

      rows.push({
        id: `${pair.symbol}_USDS_M`,
        pair,
        spec: usdsSpec,
        change24h,
        regime: classifyOiPriceRegime(change24h, usdsSpec.oiChange24hPct),
        arbSpreadAprPct: spreadApr,
        oiVolRatio: usdsSpec.volume24hUsd > 0 ? usdsSpec.openInterestUsd / usdsSpec.volume24hUsd : 0,
      });

      if (coinMSpec) {
        rows.push({
          id: `${pair.symbol}_COIN_M`,
          pair,
          spec: coinMSpec,
          change24h,
          regime: classifyOiPriceRegime(change24h, coinMSpec.oiChange24hPct),
          arbSpreadAprPct: spreadApr,
          oiVolRatio:
            coinMSpec.volume24hUsd > 0 ? coinMSpec.openInterestUsd / coinMSpec.volume24hUsd : 0,
        });
      }
    }
    return rows;
  }, [cryptos]);

  const marketTotals = useMemo(() => {
    let usdsOi = 0;
    let coinMOi = 0;
    let positiveFunding = 0;
    let totalCount = 0;
    for (const r of allContractRows) {
      totalCount++;
      if (r.spec.fundingRate >= 0) positiveFunding++;
      if (r.spec.contractType === 'USDS_M') usdsOi += r.spec.openInterestUsd;
      else coinMOi += r.spec.openInterestUsd;
    }
    const combinedOi = Math.max(1, usdsOi + coinMOi);
    return {
      usdsOi,
      coinMOi,
      combinedOi: usdsOi + coinMOi,
      usdsSharePct: (usdsOi / combinedOi) * 100,
      coinMSharePct: (coinMOi / combinedOi) * 100,
      positiveFunding,
      totalCount,
    };
  }, [allContractRows]);

  const filteredRows = useMemo(() => {
    const list = allContractRows.filter((r) => {
      if (screenerFilter === 'USDS_M' && r.spec.contractType !== 'USDS_M') return false;
      if (screenerFilter === 'COIN_M' && r.spec.contractType !== 'COIN_M') return false;
      if (screenerFilter === 'HIGH_CARRY' && Math.abs(r.spec.annualizedFundingPct) < 10) return false;
      return true;
    });
    const mult = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortKey) {
        case 'funding':
          return (a.spec.fundingRate - b.spec.fundingRate) * mult;
        case 'apr':
          return (Math.abs(a.spec.annualizedFundingPct) - Math.abs(b.spec.annualizedFundingPct)) * mult;
        case 'oi':
          return (a.spec.openInterestUsd - b.spec.openInterestUsd) * mult;
        case 'oiChange':
          return (a.spec.oiChange24hPct - b.spec.oiChange24hPct) * mult;
        case 'basis':
          return (a.spec.basisPct - b.spec.basisPct) * mult;
        case 'arbSpread':
          return (a.arbSpreadAprPct - b.arbSpreadAprPct) * mult;
        default:
          return 0;
      }
    });
  }, [allContractRows, screenerFilter, sortKey, sortDir]);

  // Interactive funding cashflow calculator
  const parsedNotional = Math.max(0, parseFloat(cashflowNotional) || 0);
  // Positive fundingRate: LONG pays (-), SHORT receives (+)
  const signedCashflowFactor =
    cashflowSide === 'LONG' ? -activeSpec.fundingRate : activeSpec.fundingRate;
  const cf8h = parsedNotional * signedCashflowFactor;
  const cf24h = cf8h * 3;
  const cf7d = cf24h * 7;
  const cf30d = cf24h * 30;
  const cf8hCoin = activeSpec.markPrice > 0 ? cf8h / activeSpec.markPrice : 0;

  const handleSort = (key: ScreenerSort) => {
    if (sortKey === key) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const renderSortIcon = (key: ScreenerSort) => {
    if (sortKey !== key) return <ArrowUpDown className="w-3 h-3 text-[#4B5563]" />;
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 text-[#C4B5FD]" />
    ) : (
      <ArrowUp className="w-3 h-3 text-[#C4B5FD]" />
    );
  };

  const handleExportCsv = () => {
    const headers = [
      'Contract',
      'Family',
      'Settlement',
      'Multiplier USD',
      'Mark Price',
      'Index Price',
      'Basis %',
      'Funding 8h %',
      'Annualized APR %',
      'Open Interest USD',
      'OI 24h %',
      'OI/Vol Ratio',
      'Regime',
      'USDS-M vs COIN-M Spread APR %',
    ];
    const rows = filteredRows.map((r) => [
      r.spec.contractLabel,
      r.spec.contractType === 'USDS_M' ? 'USDⓈ-M' : 'COIN-M',
      r.spec.settlementAsset,
      r.spec.contractSizeUsd,
      r.spec.markPrice.toFixed(r.pair.decimals),
      r.spec.indexPrice.toFixed(r.pair.decimals),
      r.spec.basisPct.toFixed(4),
      (r.spec.fundingRate * 100).toFixed(4),
      r.spec.annualizedFundingPct.toFixed(2),
      Math.round(r.spec.openInterestUsd),
      r.spec.oiChange24hPct.toFixed(2),
      r.oiVolRatio.toFixed(2),
      r.regime.regime,
      r.arbSpreadAprPct.toFixed(2),
    ]);
    downloadCsv('futures-funding-open-interest.csv', headers, rows);
  };

  const regimeBadgeClass = (regime: string) => {
    if (regime === 'Long Buildup') return 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30';
    if (regime === 'Short Buildup') return 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30';
    if (regime === 'Short Covering') return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30';
    return 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30';
  };

  const avgHistFundingPct =
    fundingHistory.length > 0
      ? fundingHistory.reduce((acc, p) => acc + p.ratePct, 0) / fundingHistory.length
      : activeSpec.fundingRate * 100;

  return (
    <div className="space-y-4">
      {/* Top KPI Strip: Countdown, Live Funding, APR, Open Interest, OI Regime */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.07]">
          <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[#6B7280]">
            <Clock className="w-3 h-3 text-[#C4B5FD]" />
            <span>Next Settlement</span>
          </div>
          <div className="text-base font-mono font-semibold text-[#EAECEF] tabular-nums mt-1">
            {countdown}
          </div>
          <div className="text-[10px] text-[#848E9C] mt-0.5">
            {nextFundingTimeMs ? 'Synced w/ Binance' : '8h UTC schedule'}
          </div>
        </div>

        <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.07]">
          <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[#6B7280]">
            <Percent className="w-3 h-3 text-[#F0B90B]" />
            <span>Funding (8h)</span>
          </div>
          <div
            className={`text-base font-mono font-semibold tabular-nums mt-1 ${
              activeSpec.fundingRate >= 0 ? 'text-[#F0B90B]' : 'text-[#38BDF8]'
            }`}
          >
            {activeSpec.fundingRate >= 0 ? '+' : ''}
            {(activeSpec.fundingRate * 100).toFixed(4)}%
          </div>
          <div className="text-[10px] text-[#848E9C] mt-0.5">
            {activeSpec.fundingRate >= 0 ? 'Longs pay Shorts' : 'Shorts pay Longs'}
          </div>
        </div>

        <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.07]">
          <div className="text-[10px] uppercase tracking-wider text-[#6B7280]">
            Annualized APR
          </div>
          <div
            className={`text-base font-mono font-semibold tabular-nums mt-1 ${
              Math.abs(activeSpec.annualizedFundingPct) >= 15
                ? 'text-[#F0B90B]'
                : activeSpec.annualizedFundingPct >= 0
                  ? 'text-[#0ECB81]'
                  : 'text-[#38BDF8]'
            }`}
          >
            {activeSpec.annualizedFundingPct >= 0 ? '+' : ''}
            {activeSpec.annualizedFundingPct.toFixed(1)}%
          </div>
          <div className="text-[10px] font-mono text-[#848E9C] mt-0.5 tabular-nums">
            12-cyc avg {avgHistFundingPct >= 0 ? '+' : ''}
            {avgHistFundingPct.toFixed(4)}%
          </div>
        </div>

        <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.07]">
          <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[#6B7280]">
            <Layers className="w-3 h-3 text-[#38BDF8]" />
            <span>Open Interest</span>
          </div>
          <div className="text-base font-mono font-semibold text-[#EAECEF] tabular-nums mt-1">
            ${formatCompactNumber(activeSpec.openInterestUsd)}
          </div>
          <div className="text-[10px] font-mono text-[#848E9C] mt-0.5 tabular-nums truncate">
            {contractType === 'COIN_M'
              ? `${formatCompactNumber(activeSpec.openInterestNative)} cont`
              : `${formatCompactNumber(activeSpec.openInterestNative)} ${activePair.base}`}
          </div>
        </div>

        <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.07]">
          <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[#6B7280]">
            <TrendingUp className="w-3 h-3 text-[#0ECB81]" />
            <span>OI 24h Delta</span>
          </div>
          <div
            className={`text-base font-mono font-semibold tabular-nums mt-1 ${
              activeSpec.oiChange24hPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {formatPct(activeSpec.oiChange24hPct)}
          </div>
          <div className="text-[10px] font-mono text-[#848E9C] mt-0.5 tabular-nums">
            Basis {activeSpec.basisPct >= 0 ? '+' : ''}
            {activeSpec.basisPct.toFixed(3)}%
          </div>
        </div>

        <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.07]">
          <div className="text-[10px] uppercase tracking-wider text-[#6B7280]">
            OI × Price Regime
          </div>
          <div className="mt-1">
            <span
              className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold border ${regimeBadgeClass(
                activeRegime.regime
              )}`}
            >
              {activeRegime.regime}
            </span>
          </div>
          <div className="text-[10px] text-[#848E9C] mt-1">{activeRegime.bias} flow</div>
        </div>
      </div>

      {/* Market-Wide OI Dominance Bar (USDⓈ-M vs COIN-M) */}
      <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-medium text-[#EAECEF]">
            Ecosystem Open Interest Split:{' '}
            <span className="font-mono text-[#C4B5FD]">
              ${formatCompactNumber(marketTotals.combinedOi)}
            </span>
          </div>
          <div className="flex items-center gap-4 text-[11px] font-mono tabular-nums">
            <span className="text-[#C4B5FD]">
              USDⓈ-M: ${formatCompactNumber(marketTotals.usdsOi)} (
              {marketTotals.usdsSharePct.toFixed(1)}%)
            </span>
            <span className="text-[#F0B90B]">
              COIN-M: ${formatCompactNumber(marketTotals.coinMOi)} (
              {marketTotals.coinMSharePct.toFixed(1)}%)
            </span>
            <span className="text-[#848E9C] hidden sm:inline">
              {marketTotals.positiveFunding}/{marketTotals.totalCount} positive funding
            </span>
          </div>
        </div>
        <div className="flex h-2 rounded-sm overflow-hidden bg-white/[0.05] gap-0.5">
          <div
            className="bg-[#A78BFA] h-full rounded-sm"
            style={{ width: `${marketTotals.usdsSharePct.toFixed(1)}%` }}
          />
          <div
            className="bg-[#F0B90B] h-full rounded-sm"
            style={{ width: `${marketTotals.coinMSharePct.toFixed(1)}%` }}
          />
        </div>
      </div>

      {/* Dual Charts: 8h Funding Rate History + Open Interest vs Price */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Historical 8h Funding Rates */}
        <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
          <div className="flex items-center justify-between mb-2">
            <div>
              <div className="text-xs font-semibold text-[#EAECEF]">
                8h Funding Rate History — {activeSpec.contractLabel}
              </div>
              <div className="text-[10px] text-[#6B7280]">
                Amber = Longs pay Shorts · Blue = Shorts pay Longs (last 12 cycles)
              </div>
            </div>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-white/[0.05] text-[#CBD5E1]">
              {activeSpec.contractType === 'COIN_M' ? 'COIN-M' : 'USDⓈ-M'}
            </span>
          </div>
          <ResponsiveContainer width="100%" height={196}>
            <BarChart data={fundingHistory} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tick={{ fill: '#6B7280', fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                minTickGap={22}
              />
              <YAxis
                tick={{ fill: '#6B7280', fontSize: 10 }}
                tickFormatter={(v) => `${Number(v).toFixed(3)}%`}
                tickLine={false}
                axisLine={false}
                width={52}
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
                  return [
                    `${num >= 0 ? '+' : ''}${num.toFixed(4)}% (${(num * 3 * 365).toFixed(1)}% APR)`,
                    '8h Funding',
                  ];
                }}
              />
              <ReferenceLine y={0} stroke="rgba(255,255,255,0.22)" />
              <Bar dataKey="ratePct" radius={[2, 2, 0, 0]} isAnimationActive={false}>
                {fundingHistory.map((pt, idx) => (
                  <Cell
                    key={`fh-${idx}`}
                    fill={pt.ratePct >= 0 ? '#F0B90B' : '#38BDF8'}
                    fillOpacity={idx === fundingHistory.length - 1 ? 1 : 0.68}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Open Interest vs Mark Price Correlation */}
        <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06]">
          <div className="flex items-center justify-between mb-2">
            <div>
              <div className="text-xs font-semibold text-[#EAECEF]">
                Open Interest vs Price — {activeSpec.contractLabel}
              </div>
              <div className="text-[10px] text-[#6B7280]">
                {activeRegime.summary}
              </div>
            </div>
            <div className="flex items-center gap-2 text-[10px] font-mono shrink-0 ml-2">
              <span className="text-[#A78BFA]">■ OI</span>
              <span className="text-[#0ECB81]">— Price</span>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={196}>
            <ComposedChart data={oiPriceHistory} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
              <defs>
                <linearGradient id="oiAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#A78BFA" stopOpacity={0.32} />
                  <stop offset="95%" stopColor="#A78BFA" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tick={{ fill: '#6B7280', fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                minTickGap={26}
              />
              <YAxis
                yAxisId="oi"
                domain={['auto', 'auto']}
                tick={{ fill: '#A78BFA', fontSize: 10 }}
                tickFormatter={(v) => `$${Number(v).toFixed(2)}B`}
                tickLine={false}
                axisLine={false}
                width={52}
              />
              <YAxis
                yAxisId="price"
                orientation="right"
                domain={['auto', 'auto']}
                tick={{ fill: '#0ECB81', fontSize: 10 }}
                tickFormatter={(v) => formatPrice(Number(v), activePair.decimals > 2 ? 2 : 0)}
                tickLine={false}
                axisLine={false}
                width={54}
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
                  if (name === 'oiBillions') return [`$${num.toFixed(3)}B`, 'Open Interest'];
                  return [formatPrice(num, activePair.decimals), 'Price'];
                }}
              />
              <Area
                yAxisId="oi"
                type="monotone"
                dataKey="oiBillions"
                stroke="#A78BFA"
                strokeWidth={1.6}
                fill="url(#oiAreaGrad)"
                isAnimationActive={false}
              />
              <Line
                yAxisId="price"
                type="monotone"
                dataKey="price"
                stroke="#0ECB81"
                strokeWidth={1.7}
                dot={false}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Interactive Funding Cashflow Estimator */}
      <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-[#EAECEF]">
            Funding Payment / Rebate Estimator — {activeSpec.contractLabel}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setCashflowNotional(String(Math.max(100, Math.round(currentNotionalUsd || 10_000))))
              }
              className="px-2 py-1 rounded text-[10px] bg-white/[0.05] text-[#CBD5E1] hover:bg-white/[0.1] cursor-pointer"
            >
              Sync Ticket (${formatCompactNumber(currentNotionalUsd || 10_000)})
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center">
          <div className="lg:col-span-4 flex items-center gap-2">
            <div className="grid grid-cols-2 p-0.5 rounded bg-[#0B0E13] border border-white/[0.08] shrink-0">
              <button
                type="button"
                onClick={() => setCashflowSide('LONG')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  cashflowSide === 'LONG' ? 'bg-[#0ECB81] text-[#06070A]' : 'text-[#848E9C]'
                }`}
              >
                Long
              </button>
              <button
                type="button"
                onClick={() => setCashflowSide('SHORT')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  cashflowSide === 'SHORT' ? 'bg-[#F6465D] text-white' : 'text-[#848E9C]'
                }`}
              >
                Short
              </button>
            </div>
            <div className="relative flex-1">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[#6B7280] font-mono">
                $
              </span>
              <input
                type="number"
                min={0}
                step="any"
                value={cashflowNotional}
                onChange={(e) => setCashflowNotional(e.target.value)}
                aria-label="Position notional USD"
                className="w-full pl-6 pr-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] text-xs font-mono text-[#EAECEF] focus:outline-none focus:border-[#C4B5FD]/50"
              />
            </div>
          </div>

          <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
            {[
              { label: 'Next 8h', val: cf8h, sub: `${cf8hCoin >= 0 ? '+' : ''}${cf8hCoin.toFixed(5)} ${activePair.base}` },
              { label: 'Daily (3×)', val: cf24h, sub: `${cf24h >= 0 ? 'Receive' : 'Pay'}` },
              { label: 'Weekly (21×)', val: cf7d, sub: `${cf7d >= 0 ? 'Net credit' : 'Net cost'}` },
              { label: '30-Day (90×)', val: cf30d, sub: `${Math.abs(activeSpec.annualizedFundingPct).toFixed(1)}% APR` },
            ].map((item) => (
              <div
                key={item.label}
                className="px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.06]"
              >
                <div className="text-[10px] font-sans text-[#6B7280]">{item.label}</div>
                <div
                  className={`font-semibold ${
                    item.val >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }`}
                >
                  {item.val >= 0 ? '+' : '-'}${Math.abs(item.val).toFixed(2)}
                </div>
                <div className="text-[9px] text-[#6B7280] truncate">{item.sub}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Cross-Market USDⓈ-M & COIN-M Funding + OI Screener Table */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `All Contracts (${allContractRows.length})` },
                { id: 'USDS_M', label: `USDⓈ-M (${cryptos.length})` },
                {
                  id: 'COIN_M',
                  label: `COIN-M (${allContractRows.length - cryptos.length})`,
                },
                { id: 'HIGH_CARRY', label: 'Carry ≥10% APR' },
              ] as Array<{ id: ScreenerFilter; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setScreenerFilter(f.id)}
                className={`px-2.5 py-1 rounded text-xs font-medium border cursor-pointer transition-colors ${
                  screenerFilter === f.id
                    ? f.id === 'COIN_M'
                      ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40'
                      : 'bg-[#A78BFA]/15 text-[#C4B5FD] border-[#A78BFA]/40'
                    : 'bg-[#06070A] text-[#848E9C] border-white/[0.07] hover:text-[#EAECEF]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#06070A] border border-white/[0.08] text-xs text-[#CBD5E1] hover:text-[#EAECEF] cursor-pointer self-start sm:self-auto"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>

        <div className="overflow-x-auto border border-white/[0.06] rounded-lg">
          <table className="w-full min-w-[860px] text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#06070A] border-b border-white/[0.06] text-[10px] uppercase tracking-wider text-[#6B7280]">
                <th className="py-2 px-3 font-medium">Contract</th>
                <th className="py-2 px-2 font-medium text-right">Mark / 24h</th>
                <th className="py-2 px-2 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('basis')}
                    className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                  >
                    Basis {renderSortIcon('basis')}
                  </button>
                </th>
                <th className="py-2 px-2 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('funding')}
                    className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                  >
                    8h Funding {renderSortIcon('funding')}
                  </button>
                </th>
                <th className="py-2 px-2 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('apr')}
                    className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                  >
                    Ann. APR {renderSortIcon('apr')}
                  </button>
                </th>
                <th className="py-2 px-2 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('oi')}
                    className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                  >
                    Open Interest {renderSortIcon('oi')}
                  </button>
                </th>
                <th className="py-2 px-2 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('oiChange')}
                    className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                  >
                    OI 24h {renderSortIcon('oiChange')}
                  </button>
                </th>
                <th className="py-2 px-2 font-medium text-center">Regime</th>
                <th className="py-2 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('arbSpread')}
                    className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer"
                  >
                    Spread APR {renderSortIcon('arbSpread')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04] font-mono tabular-nums">
              {filteredRows.map((r) => {
                const isSelected =
                  r.pair.symbol === activePair.symbol && r.spec.contractType === contractType;
                return (
                  <tr
                    key={r.id}
                    onClick={() => onSelectContract(r.pair.symbol, r.spec.contractType)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#A78BFA]/10' : 'hover:bg-white/[0.025]'
                    }`}
                  >
                    <td className="py-2 px-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-[#EAECEF]">
                          {r.spec.contractLabel}
                        </span>
                        <span
                          className={`px-1 py-0.2 rounded text-[9px] font-sans font-semibold border ${
                            r.spec.contractType === 'COIN_M'
                              ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30'
                              : 'bg-[#A78BFA]/15 text-[#C4B5FD] border-[#A78BFA]/30'
                          }`}
                        >
                          {r.spec.contractType === 'COIN_M' ? 'COIN-M' : 'USDⓈ-M'}
                        </span>
                      </div>
                      <div className="text-[10px] font-sans text-[#6B7280]">
                        {r.spec.contractType === 'COIN_M'
                          ? `Settled in ${r.spec.settlementAsset} · $${r.spec.contractSizeUsd}/cont`
                          : 'Linear · Settled in USDT'}
                      </div>
                    </td>

                    <td className="py-2 px-2 text-right">
                      <div className="text-[#EAECEF]">
                        {formatPrice(r.spec.markPrice, r.pair.decimals)}
                      </div>
                      <div
                        className={`text-[10px] ${
                          r.change24h >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {formatPct(r.change24h)}
                      </div>
                    </td>

                    <td
                      className={`py-2 px-2 text-right ${
                        r.spec.basisPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }`}
                    >
                      {r.spec.basisPct >= 0 ? '+' : ''}
                      {r.spec.basisPct.toFixed(3)}%
                    </td>

                    <td
                      className={`py-2 px-2 text-right font-medium ${
                        r.spec.fundingRate >= 0 ? 'text-[#F0B90B]' : 'text-[#38BDF8]'
                      }`}
                    >
                      {r.spec.fundingRate >= 0 ? '+' : ''}
                      {(r.spec.fundingRate * 100).toFixed(4)}%
                    </td>

                    <td
                      className={`py-2 px-2 text-right ${
                        r.spec.annualizedFundingPct >= 0 ? 'text-[#0ECB81]' : 'text-[#38BDF8]'
                      }`}
                    >
                      {r.spec.annualizedFundingPct >= 0 ? '+' : ''}
                      {r.spec.annualizedFundingPct.toFixed(1)}%
                    </td>

                    <td className="py-2 px-2 text-right">
                      <div className="text-[#EAECEF]">
                        ${formatCompactNumber(r.spec.openInterestUsd)}
                      </div>
                      <div className="text-[10px] text-[#6B7280]">
                        OI/Vol {r.oiVolRatio.toFixed(2)}x
                      </div>
                    </td>

                    <td
                      className={`py-2 px-2 text-right ${
                        r.spec.oiChange24hPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }`}
                    >
                      {formatPct(r.spec.oiChange24hPct)}
                    </td>

                    <td className="py-2 px-2 text-center font-sans">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold border ${regimeBadgeClass(
                          r.regime.regime
                        )}`}
                      >
                        {r.regime.regime}
                      </span>
                    </td>

                    <td className="py-2 px-3 text-right text-[#CBD5E1]">
                      {r.arbSpreadAprPct > 0 ? (
                        <span
                          className={
                            r.arbSpreadAprPct >= 4 ? 'text-[#F0B90B] font-semibold' : 'text-[#848E9C]'
                          }
                        >
                          {r.arbSpreadAprPct.toFixed(1)}%
                        </span>
                      ) : (
                        <span className="text-[#4B5563]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
