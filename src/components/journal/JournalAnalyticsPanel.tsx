import React, { useMemo, useState } from 'react';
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
import { Calculator, ShieldAlert, Target, TrendingUp } from 'lucide-react';
import {
  GroupBreakdownRow,
  JournalAnalyticsSummary,
  computeRiskOfRuinPct,
} from '../../utils/journalAnalytics';
import { DisplayCurrency } from '../../types/trading';
import { formatMoney } from '../../utils/format';

interface Props {
  analytics: JournalAnalyticsSummary;
  accountEquityUsdt: number;
  displayCurrency: DisplayCurrency;
  hideBalances: boolean;
  onOpenLesson: (lessonId: string) => void;
}

type BreakdownDim = 'strategy' | 'market' | 'session' | 'emotion' | 'exit';

export const JournalAnalyticsPanel: React.FC<Props> = ({
  analytics,
  accountEquityUsdt,
  displayCurrency,
  hideBalances,
  onOpenLesson,
}) => {
  const [curveUnit, setCurveUnit] = useState<'USDT' | 'R'>('USDT');
  const [breakdownDim, setBreakdownDim] = useState<BreakdownDim>('strategy');

  // Interactive Position Size & Risk-of-Ruin Calculator state
  const [calcEquity, setCalcEquity] = useState<number>(() =>
    Math.max(100, Math.round(accountEquityUsdt || 10_000))
  );
  const [calcRiskPct, setCalcRiskPct] = useState<number>(1.5);
  const [calcSide, setCalcSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [calcEntry, setCalcEntry] = useState<number>(95000);
  const [calcStop, setCalcStop] = useState<number>(93800);
  const [calcTarget, setCalcTarget] = useState<number>(97800);
  const [calcFeePct, setCalcFeePct] = useState<number>(0.05);

  const calcResult = useMemo(() => {
    const eq = Math.max(1, Number.isFinite(calcEquity) ? calcEquity : 1000);
    const rPct = Math.max(0.1, Math.min(25, Number.isFinite(calcRiskPct) ? calcRiskPct : 1));
    const riskUsd = (eq * rPct) / 100;
    const stopDist = calcSide === 'LONG' ? calcEntry - calcStop : calcStop - calcEntry;
    const targetDist = calcSide === 'LONG' ? calcTarget - calcEntry : calcEntry - calcTarget;
    const valid = calcEntry > 0 && calcStop > 0 && stopDist > 0;
    const qty = valid ? riskUsd / stopDist : 0;
    const notional = qty * calcEntry;
    const estFees = notional * (Math.max(0, calcFeePct) / 100) * 2;
    const grossReward = valid && targetDist > 0 ? qty * targetDist : 0;
    const netReward = grossReward - estFees;
    const rr = valid && targetDist > 0 ? targetDist / stopDist : 0;
    const requiredWr = rr > 0 ? (1 / (1 + rr)) * 100 : 50;
    const suggestedLeverage = Math.max(1, Math.ceil((notional / eq) * 1.25));
    const stopPct = calcEntry > 0 && stopDist > 0 ? (stopDist / calcEntry) * 100 : 0;

    // Analytical Risk of Ruin using your actual win rate if >= 3 trades, else 50%
    const effectiveWr = analytics.closedCount >= 3 ? analytics.winRatePct : 50;
    const effectivePayoff = rr > 0 ? rr : analytics.payoffRatio || 1.5;
    const ror30 = computeRiskOfRuinPct({
      winRatePct: effectiveWr,
      payoffRatio: effectivePayoff,
      riskPerTradePct: rPct,
      drawdownLimitPct: 30,
    });
    const ror50 = computeRiskOfRuinPct({
      winRatePct: effectiveWr,
      payoffRatio: effectivePayoff,
      riskPerTradePct: rPct,
      drawdownLimitPct: 50,
    });
    const consecutiveToDd30 = Math.max(1, Math.floor(Math.log(0.7) / Math.log(1 - rPct / 100)));

    return {
      valid,
      riskUsd,
      qty,
      notional,
      estFees,
      netReward,
      rr,
      requiredWr,
      suggestedLeverage,
      stopPct,
      effectiveWr,
      ror30,
      ror50,
      consecutiveToDd30,
    };
  }, [
    calcEquity,
    calcRiskPct,
    calcSide,
    calcEntry,
    calcStop,
    calcTarget,
    calcFeePct,
    analytics.closedCount,
    analytics.winRatePct,
    analytics.payoffRatio,
  ]);

  const activeRows: GroupBreakdownRow[] = useMemo(() => {
    switch (breakdownDim) {
      case 'market':
        return analytics.byMarket;
      case 'session':
        return analytics.bySession;
      case 'emotion':
        return analytics.byEmotion;
      case 'exit':
        return analytics.byExitTrigger;
      default:
        return analytics.byStrategy;
    }
  }, [breakdownDim, analytics]);

  const riskHealth =
    analytics.avgRiskPctOfEquity === null
      ? { label: 'No risk logged', color: 'text-[#848E9C]' }
      : analytics.avgRiskPctOfEquity <= 1.5
        ? { label: 'Conservative (≤1.5%)', color: 'text-[#0ECB81]' }
        : analytics.avgRiskPctOfEquity <= 2.5
          ? { label: 'Moderate (1.5–2.5%)', color: 'text-[#F0B90B]' }
          : { label: 'Elevated (>2.5%)', color: 'text-[#F6465D]' };

  return (
    <div className="space-y-4">
      {/* Core Win & Risk Rate Metric Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex items-center justify-between text-[11px] text-[#848E9C]">
            <span>Win Rate vs Breakeven</span>
            <Target className="w-3.5 h-3.5 text-[#0ECB81]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
            <span
              className={`text-2xl font-bold ${
                analytics.edgeMarginPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
              }`}
            >
              {analytics.winRatePct.toFixed(1)}%
            </span>
            <span className="text-[11px] text-[#6E7785]">
              BE {analytics.breakevenWinRatePct.toFixed(1)}%
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full bg-white/[0.06] overflow-hidden relative">
            <div
              className={`h-full ${analytics.edgeMarginPct >= 0 ? 'bg-[#0ECB81]' : 'bg-[#F6465D]'}`}
              style={{ width: `${Math.min(100, Math.max(0, analytics.winRatePct))}%` }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono tabular-nums">
            <span className="text-[#848E9C]">
              {analytics.wins}W · {analytics.losses}L · {analytics.breakevens}BE
            </span>
            <span className={analytics.edgeMarginPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
              {analytics.edgeMarginPct >= 0 ? '+' : ''}
              {analytics.edgeMarginPct.toFixed(1)}pp edge
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex items-center justify-between text-[11px] text-[#848E9C]">
            <span>Avg Risk Rate / Trade</span>
            <ShieldAlert className="w-3.5 h-3.5 text-[#38BDF8]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
            <span className={`text-2xl font-bold ${riskHealth.color}`}>
              {analytics.avgRiskPctOfEquity !== null ? `${analytics.avgRiskPctOfEquity.toFixed(2)}%` : '—'}
            </span>
            {analytics.avgRiskUsdt !== null && (
              <span className="text-[11px] text-[#848E9C]">
                ({formatMoney(analytics.avgRiskUsdt, displayCurrency, { hide: hideBalances })})
              </span>
            )}
          </div>
          <div className="mt-1.5 text-[11px] font-mono text-[#9DA7B5]">{riskHealth.label}</div>
          <div className="mt-1 text-[10px] font-mono tabular-nums text-[#6E7785]">
            Stop-loss coverage: {analytics.stopLossCoveragePct}% · Max risk{' '}
            {analytics.maxRiskPctSeen !== null ? `${analytics.maxRiskPctSeen.toFixed(2)}%` : '—'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex items-center justify-between text-[11px] text-[#848E9C]">
            <span>Payoff & Profit Factor</span>
            <TrendingUp className="w-3.5 h-3.5 text-[#A78BFA]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-2xl font-bold text-[#F8FAFC]">
              1 : {analytics.payoffRatio.toFixed(2)}
            </span>
            <span
              className={`text-xs font-semibold ${
                analytics.profitFactor >= 1.5
                  ? 'text-[#0ECB81]'
                  : analytics.profitFactor >= 1
                    ? 'text-[#F0B90B]'
                    : 'text-[#F6465D]'
              }`}
            >
              PF {analytics.profitFactor.toFixed(2)}
            </span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-[#848E9C]">
            Avg Win{' '}
            <span className="text-[#0ECB81]">
              +{formatMoney(analytics.avgWinUsdt, displayCurrency, { hide: hideBalances })}
            </span>{' '}
            · Loss{' '}
            <span className="text-[#F6465D]">
              -{formatMoney(analytics.avgLossUsdt, displayCurrency, { hide: hideBalances })}
            </span>
          </div>
          <div className="mt-1 text-[10px] font-mono tabular-nums text-[#6E7785]">
            Planned R:R {analytics.avgPlannedRR !== null ? `1:${analytics.avgPlannedRR}` : '—'} · Realized{' '}
            {analytics.avgRealizedR !== null
              ? `${analytics.avgRealizedR >= 0 ? '+' : ''}${analytics.avgRealizedR}R`
              : '—'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Expectancy & Drawdown</div>
          <div
            className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
              analytics.expectancyUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {formatMoney(analytics.expectancyUsdt, displayCurrency, { signed: true, hide: hideBalances })}
            <span className="text-[11px] font-normal text-[#6E7785] ml-1">/ trade</span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-[#848E9C]">
            Max DD{' '}
            <span className="text-[#F6465D]">
              -{formatMoney(analytics.maxDrawdownUsdt, displayCurrency, { hide: hideBalances })}
            </span>{' '}
            ({analytics.maxDrawdownPct.toFixed(2)}%)
          </div>
          <div className="mt-1 text-[10px] font-mono tabular-nums text-[#6E7785]">
            30% Ruin Risk:{' '}
            <span
              className={
                analytics.riskOfRuinPct < 2
                  ? 'text-[#0ECB81]'
                  : analytics.riskOfRuinPct < 15
                    ? 'text-[#F0B90B]'
                    : 'text-[#F6465D]'
              }
            >
              {analytics.riskOfRuinPct.toFixed(2)}%
            </span>{' '}
            · Fees {analytics.feesPctOfGrossProfit.toFixed(1)}% of wins
          </div>
        </div>
      </div>

      {/* Streaks & Best/Worst Compact Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
        <div className="rounded-lg border border-white/[0.06] bg-[#0B0E13] px-3.5 py-2.5 flex items-center justify-between">
          <span className="font-sans text-[11px] text-[#848E9C]">Current Streak</span>
          <span
            className={
              analytics.currentStreak.type === 'WIN'
                ? 'text-[#0ECB81] font-semibold'
                : analytics.currentStreak.type === 'LOSS'
                  ? 'text-[#F6465D] font-semibold'
                  : 'text-[#6E7785]'
            }
          >
            {analytics.currentStreak.type === 'NONE'
              ? '—'
              : `${analytics.currentStreak.count} ${analytics.currentStreak.type}`}
          </span>
        </div>
        <div className="rounded-lg border border-white/[0.06] bg-[#0B0E13] px-3.5 py-2.5 flex items-center justify-between">
          <span className="font-sans text-[11px] text-[#848E9C]">Max W / L Streak</span>
          <span>
            <span className="text-[#0ECB81]">{analytics.maxWinStreak}W</span>
            <span className="text-[#4B5563]"> / </span>
            <span className="text-[#F6465D]">{analytics.maxLossStreak}L</span>
          </span>
        </div>
        <div className="rounded-lg border border-white/[0.06] bg-[#0B0E13] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <span className="font-sans text-[11px] text-[#848E9C] shrink-0">Best Trade</span>
          <span className="text-[#0ECB81] truncate">
            {analytics.bestTrade
              ? `${analytics.bestTrade.symbol} +$${analytics.bestTrade.pnlUsdt.toFixed(0)}`
              : '—'}
          </span>
        </div>
        <div className="rounded-lg border border-white/[0.06] bg-[#0B0E13] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <span className="font-sans text-[11px] text-[#848E9C] shrink-0">Worst Trade</span>
          <span className="text-[#F6465D] truncate">
            {analytics.worstTrade && analytics.worstTrade.pnlUsdt < 0
              ? `${analytics.worstTrade.symbol} -$${Math.abs(analytics.worstTrade.pnlUsdt).toFixed(0)}`
              : '—'}
          </span>
        </div>
      </div>

      {/* Equity Curve + Breakdown Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
                Cumulative Performance Curve
              </h3>
              <p className="text-[11px] text-[#6E7785]">
                Chronological closed trades across Demo & Live journal history
              </p>
            </div>
            <div className="inline-flex rounded-md border border-white/[0.08] bg-[#06070A] p-0.5 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => setCurveUnit('USDT')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  curveUnit === 'USDT' ? 'bg-white/[0.12] text-[#F8FAFC]' : 'text-[#848E9C]'
                }`}
              >
                USDT ($)
              </button>
              <button
                type="button"
                onClick={() => setCurveUnit('R')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  curveUnit === 'R' ? 'bg-white/[0.12] text-[#A78BFA]' : 'text-[#848E9C]'
                }`}
              >
                R-Multiple
              </button>
            </div>
          </div>

          {analytics.equityCurve.length === 0 ? (
            <div className="h-[250px] flex items-center justify-center text-xs text-[#6E7785]">
              Log closed trades to plot your equity and R-multiple curve.
            </div>
          ) : (
            <div className="h-[250px]">
              <ResponsiveContainer width="100%" height={250} minWidth={0}>
                <AreaChart data={analytics.equityCurve} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <defs>
                    <linearGradient id="jrnCurveGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="5%"
                        stopColor={curveUnit === 'R' ? '#A78BFA' : analytics.netPnlUsdt >= 0 ? '#0ECB81' : '#F6465D'}
                        stopOpacity={0.28}
                      />
                      <stop
                        offset="95%"
                        stopColor={curveUnit === 'R' ? '#A78BFA' : analytics.netPnlUsdt >= 0 ? '#0ECB81' : '#F6465D'}
                        stopOpacity={0.0}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#848E9C', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#848E9C', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => (curveUnit === 'R' ? `${v}R` : `$${v}`)}
                    width={54}
                  />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.16)" strokeDasharray="3 3" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F131B',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    formatter={(value: unknown, _name, item) => {
                      const num = Number(value) || 0;
                      const sym = (item?.payload as { symbol?: string } | undefined)?.symbol ?? '';
                      return curveUnit === 'R'
                        ? [`${num >= 0 ? '+' : ''}${num.toFixed(2)}R (${sym})`, 'Cumulative R']
                        : [`${num >= 0 ? '+' : ''}$${num.toFixed(2)} (${sym})`, 'Cumulative PnL'];
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey={curveUnit === 'R' ? 'cumR' : 'cumPnl'}
                    stroke={curveUnit === 'R' ? '#A78BFA' : analytics.netPnlUsdt >= 0 ? '#0ECB81' : '#F6465D'}
                    strokeWidth={2}
                    fill="url(#jrnCurveGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
              Performance Breakdown
            </h3>
            <div className="flex flex-wrap gap-1 text-[10px] font-mono">
              {(
                [
                  ['strategy', 'Strategy'],
                  ['market', 'Market'],
                  ['session', 'EAT Session'],
                  ['emotion', 'Emotion'],
                  ['exit', 'Exit'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setBreakdownDim(id)}
                  className={`px-2 py-1 rounded border cursor-pointer ${
                    breakdownDim === id
                      ? 'border-[#38BDF8]/60 bg-[#38BDF8]/12 text-[#BAE6FD]'
                      : 'border-white/[0.07] bg-[#06070A] text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {activeRows.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-xs text-[#6E7785] py-10">
              No categorized trades yet.
            </div>
          ) : (
            <>
              <div className="h-[145px] mb-3">
                <ResponsiveContainer width="100%" height={145} minWidth={0}>
                  <BarChart data={activeRows} margin={{ top: 4, right: 8, left: 0, bottom: 2 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis
                      dataKey="key"
                      tick={{ fill: '#848E9C', fontSize: 9 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: string) => (v.length > 10 ? `${v.slice(0, 9)}…` : v)}
                    />
                    <YAxis
                      tick={{ fill: '#848E9C', fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => `$${v}`}
                      width={46}
                    />
                    <ReferenceLine y={0} stroke="rgba(255,255,255,0.14)" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F131B',
                        border: '1px solid rgba(255,255,255,0.12)',
                        borderRadius: 8,
                        fontSize: 11,
                      }}
                      formatter={(val: unknown) => {
                        const n = Number(val) || 0;
                        return [`${n >= 0 ? '+' : ''}$${n.toFixed(2)}`, 'Net PnL'];
                      }}
                    />
                    <Bar dataKey="netPnlUsdt" radius={[3, 3, 0, 0]}>
                      {activeRows.map((row) => (
                        <Cell key={row.key} fill={row.netPnlUsdt >= 0 ? '#0ECB81' : '#F6465D'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="divide-y divide-white/[0.05] text-[11px] font-mono tabular-nums overflow-x-auto">
                {activeRows.map((r) => (
                  <div key={r.key} className="py-1.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-sans text-xs text-[#EAECEF] truncate">{r.key}</div>
                      <div className="text-[10px] text-[#6E7785]">
                        {r.trades}T · {r.winRatePct.toFixed(0)}% WR
                        {r.avgR !== null ? ` · Avg ${r.avgR >= 0 ? '+' : ''}${r.avgR}R` : ''}
                      </div>
                    </div>
                    <div
                      className={`font-semibold shrink-0 ${
                        r.netPnlUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }`}
                    >
                      {r.netPnlUsdt >= 0 ? '+' : ''}${r.netPnlUsdt.toFixed(2)}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Interactive Position Size & Risk-of-Ruin Calculator */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-[#F0B90B]" />
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
                Position Size, R:R & Risk-of-Ruin Calculator
              </h3>
              <p className="text-[11px] text-[#6E7785]">
                Size every trade strictly by stop-loss distance and see your mathematical risk of hitting a 30% / 50% drawdown
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-mono">
            <button
              type="button"
              onClick={() => setCalcEquity(Math.max(100, Math.round(accountEquityUsdt || 10_000)))}
              className="px-2.5 py-1 rounded border border-white/[0.09] text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
            >
              Use Account Equity
            </button>
            <button
              type="button"
              onClick={() => onOpenLesson('risk-position-sizing')}
              className="text-[#38BDF8] hover:underline cursor-pointer"
            >
              Sizing Lesson →
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Equity (USDT)</label>
              <input
                type="number"
                step="any"
                value={calcEquity}
                onChange={(e) => setCalcEquity(Math.max(1, Number(e.target.value) || 0))}
                className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-1.5 font-mono text-[#F8FAFC]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Risk / Trade (%)</label>
              <input
                type="number"
                step="0.25"
                min="0.1"
                max="20"
                value={calcRiskPct}
                onChange={(e) => setCalcRiskPct(Math.max(0.1, Number(e.target.value) || 0.5))}
                className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-1.5 font-mono text-[#F0B90B]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Direction</label>
              <div className="grid grid-cols-2 rounded-md border border-white/[0.09] bg-[#06070A] p-0.5 font-mono text-[11px]">
                <button
                  type="button"
                  onClick={() => setCalcSide('LONG')}
                  className={`py-1 rounded cursor-pointer ${
                    calcSide === 'LONG' ? 'bg-[#0ECB81]/20 text-[#0ECB81] font-semibold' : 'text-[#848E9C]'
                  }`}
                >
                  LONG
                </button>
                <button
                  type="button"
                  onClick={() => setCalcSide('SHORT')}
                  className={`py-1 rounded cursor-pointer ${
                    calcSide === 'SHORT' ? 'bg-[#F6465D]/20 text-[#F6465D] font-semibold' : 'text-[#848E9C]'
                  }`}
                >
                  SHORT
                </button>
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Entry Price</label>
              <input
                type="number"
                step="any"
                value={calcEntry}
                onChange={(e) => setCalcEntry(Number(e.target.value) || 0)}
                className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-1.5 font-mono text-[#F8FAFC]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Stop-Loss</label>
              <input
                type="number"
                step="any"
                value={calcStop}
                onChange={(e) => setCalcStop(Number(e.target.value) || 0)}
                className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-1.5 font-mono text-[#F6465D]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Take-Profit</label>
              <input
                type="number"
                step="any"
                value={calcTarget}
                onChange={(e) => setCalcTarget(Number(e.target.value) || 0)}
                className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-1.5 font-mono text-[#0ECB81]"
              />
            </div>
            <div className="col-span-2 sm:col-span-3 flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-1.5 text-[10px] font-mono">
                <span className="text-[#6E7785]">Quick Risk:</span>
                {[0.5, 1, 1.5, 2, 3].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setCalcRiskPct(p)}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      calcRiskPct === p
                        ? 'border-[#F0B90B]/60 bg-[#F0B90B]/15 text-[#F0B90B]'
                        : 'border-white/[0.08] text-[#848E9C]'
                    }`}
                  >
                    {p}%
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5 text-[10px] font-mono text-[#848E9C]">
                <span>Fee/side %</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="2"
                  value={calcFeePct}
                  onChange={(e) => setCalcFeePct(Math.max(0, Number(e.target.value) || 0))}
                  className="w-16 bg-[#06070A] border border-white/[0.09] rounded px-1.5 py-0.5 text-[#EAECEF]"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-3 gap-2.5 font-mono tabular-nums">
            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
              <div className="font-sans text-[10px] text-[#848E9C]">Exact Risk Amount</div>
              <div className="text-base font-bold text-[#F6465D] mt-1">
                -${calcResult.riskUsd.toFixed(2)}
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                {calcResult.stopPct > 0 ? `${calcResult.stopPct.toFixed(2)}% stop distance` : 'Invalid stop side'}
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
              <div className="font-sans text-[10px] text-[#848E9C]">Position Size (Units)</div>
              <div className="text-base font-bold text-[#F8FAFC] mt-1">
                {calcResult.valid
                  ? calcResult.qty >= 10
                    ? calcResult.qty.toFixed(2)
                    : calcResult.qty.toFixed(4)
                  : '—'}
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                Notional ${calcResult.notional.toFixed(0)} · ≥{calcResult.suggestedLeverage}× lev
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
              <div className="font-sans text-[10px] text-[#848E9C]">Planned R:R (Net)</div>
              <div
                className={`text-base font-bold mt-1 ${
                  calcResult.rr >= 2
                    ? 'text-[#0ECB81]'
                    : calcResult.rr >= 1.5
                      ? 'text-[#F0B90B]'
                      : 'text-[#F6465D]'
                }`}
              >
                {calcResult.rr > 0 ? `1 : ${calcResult.rr.toFixed(2)}` : '—'}
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                Net TP +${Math.max(0, calcResult.netReward).toFixed(2)} (fee ${calcResult.estFees.toFixed(2)})
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
              <div className="font-sans text-[10px] text-[#848E9C]">Breakeven Win Rate</div>
              <div className="text-sm font-semibold text-[#38BDF8] mt-1">
                {calcResult.requiredWr.toFixed(1)}%
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                Your WR: {calcResult.effectiveWr.toFixed(0)}%
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
              <div className="font-sans text-[10px] text-[#848E9C]">30% DD Risk of Ruin</div>
              <div
                className={`text-sm font-semibold mt-1 ${
                  calcResult.ror30 < 2
                    ? 'text-[#0ECB81]'
                    : calcResult.ror30 < 15
                      ? 'text-[#F0B90B]'
                      : 'text-[#F6465D]'
                }`}
              >
                {calcResult.ror30.toFixed(2)}%
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                50% DD: {calcResult.ror50.toFixed(2)}%
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
              <div className="font-sans text-[10px] text-[#848E9C]">Loss Streak Buffer</div>
              <div className="text-sm font-semibold text-[#EAECEF] mt-1">
                {calcResult.consecutiveToDd30} losses
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">in a row to hit −30%</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
