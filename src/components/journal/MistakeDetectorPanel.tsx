import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Flame,
  ShieldCheck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { JournalAnalyticsSummary } from '../../utils/journalAnalytics';
import { DisplayCurrency } from '../../types/trading';
import { formatMoney } from '../../utils/format';
import { formatDateTimeInTz } from '../../utils/economicCalendar';

interface Props {
  analytics: JournalAnalyticsSummary;
  displayCurrency: DisplayCurrency;
  hideBalances: boolean;
  onFilterByMistake: (mistakeTag: string) => void;
  onOpenLesson: (lessonId: string) => void;
}

export const MistakeDetectorPanel: React.FC<Props> = ({
  analytics,
  displayCurrency,
  hideBalances,
  onFilterByMistake,
  onOpenLesson,
}) => {
  const [chartMetric, setChartMetric] = useState<'cost' | 'count'>('cost');

  const chartData = analytics.mistakeStats.map((m) => ({
    tag: m.tag,
    cost: m.totalLossCost,
    count: m.count,
    severity: m.severity,
  }));

  const deltaPlan = analytics.planFollowedPnl - analytics.planBrokenPnl;

  return (
    <div className="space-y-4">
      {/* Recovery Potential Hero Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-5 rounded-xl border border-[#F6465D]/30 bg-[#150A0E] p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#FDA4AF]">
              Avoidable Mistake Cost
            </span>
            <AlertTriangle className="w-4 h-4 text-[#F6465D]" />
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#F6465D]">
            -{formatMoney(analytics.topMistakesSavingsUsdt, displayCurrency, { hide: hideBalances })}
          </div>
          <p className="text-xs text-[#CBD5E1] leading-relaxed">
            Eliminating losing trades with tagged mistakes would lift your net PnL from{' '}
            <span className="font-mono font-semibold text-[#F8FAFC]">
              {formatMoney(analytics.netPnlUsdt, displayCurrency, { signed: true, hide: hideBalances })}
            </span>{' '}
            to{' '}
            <span className="font-mono font-semibold text-[#0ECB81]">
              {formatMoney(analytics.projectedPnlWithoutMistakes, displayCurrency, {
                signed: true,
                hide: hideBalances,
              })}
            </span>{' '}
            and boost Win Rate to{' '}
            <span className="font-mono font-semibold text-[#0ECB81]">
              {analytics.projectedWinRateWithoutMistakes.toFixed(1)}%
            </span>
            .
          </p>
        </div>

        {/* Followed Plan vs Broke Plan side-by-side */}
        <div className="lg:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#9DA7B5]">
              Followed Plan vs Broke Plan
            </span>
            <span className="text-[11px] font-mono text-[#38BDF8]">
              {analytics.planAdherencePct}% adherence
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 font-mono tabular-nums">
            <div className="rounded-lg border border-[#0ECB81]/25 bg-[#0ECB81]/[0.05] p-3">
              <div className="font-sans text-[11px] text-[#9DA7B5]">Followed Plan</div>
              <div
                className={`text-lg font-bold mt-1 ${
                  analytics.planFollowedPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatMoney(analytics.planFollowedPnl, displayCurrency, {
                  signed: true,
                  hide: hideBalances,
                })}
              </div>
              <div className="text-[10px] text-[#848E9C] mt-0.5">
                {analytics.planFollowedCount} trade{analytics.planFollowedCount === 1 ? '' : 's'} ·{' '}
                {analytics.planFollowedWinRate}% WR
              </div>
            </div>
            <div className="rounded-lg border border-[#F6465D]/25 bg-[#F6465D]/[0.05] p-3">
              <div className="font-sans text-[11px] text-[#9DA7B5]">Broke Plan</div>
              <div
                className={`text-lg font-bold mt-1 ${
                  analytics.planBrokenPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatMoney(analytics.planBrokenPnl, displayCurrency, {
                  signed: true,
                  hide: hideBalances,
                })}
              </div>
              <div className="text-[10px] text-[#848E9C] mt-0.5">
                {analytics.planBrokenCount} trade{analytics.planBrokenCount === 1 ? '' : 's'} ·{' '}
                {analytics.planBrokenWinRate}% WR
              </div>
            </div>
          </div>
          <div className="text-[11px] text-[#848E9C] font-mono tabular-nums">
            Discipline spread:{' '}
            <span className={deltaPlan >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
              {deltaPlan >= 0 ? '+' : ''}
              {formatMoney(deltaPlan, displayCurrency, { hide: hideBalances })}
            </span>
          </div>
        </div>

        <div className="lg:col-span-2 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-[11px] text-[#848E9C]">
            <span>Clean Streak</span>
            <Flame className="w-4 h-4 text-[#F0B90B]" />
          </div>
          <div className="font-mono tabular-nums text-3xl font-bold text-[#0ECB81] my-2">
            {analytics.cleanExecutionStreak}
          </div>
          <div className="text-[11px] text-[#6E7785] leading-snug">
            Consecutive on-plan trades with zero mistake tags
          </div>
        </div>
      </div>

      {/* Automatic Behavioral Pattern Detector */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
              Auto-Detected Behavioral Patterns
            </h3>
            <p className="text-[11px] text-[#6E7785]">
              Deterministic scan across timestamps, leverage, stop-losses, emotion logs, and mistake clusters
            </p>
          </div>
          <span className="text-[11px] font-mono text-[#848E9C]">
            {analytics.detectedLeaks.length} signal{analytics.detectedLeaks.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {analytics.detectedLeaks.map((leak) => {
            const tone =
              leak.severity === 'CRITICAL'
                ? {
                    border: 'border-[#F6465D]/40 bg-[#140A0D]',
                    badge: 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/35',
                  }
                : leak.severity === 'HIGH'
                  ? {
                      border: 'border-[#F0B90B]/35 bg-[#141108]',
                      badge: 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/35',
                    }
                  : leak.severity === 'MODERATE'
                    ? {
                        border: 'border-[#38BDF8]/30 bg-[#0A1117]',
                        badge: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
                      }
                    : {
                        border: 'border-[#0ECB81]/30 bg-[#09140F]',
                        badge: 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30',
                      };

            return (
              <div
                key={leak.id}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${tone.border}`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-1.5 py-0.5 rounded-sm border font-mono text-[10px] font-semibold uppercase ${tone.badge}`}
                    >
                      {leak.severity}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-[#CBD5E1]">
                      {leak.metricLabel}
                    </span>
                  </div>
                  <h4 className="text-sm font-semibold text-[#F8FAFC]">{leak.title}</h4>
                  <p className="text-xs text-[#9DA7B5] leading-relaxed">{leak.summary}</p>
                  <div className="rounded-md border border-white/[0.06] bg-[#06070A]/70 px-2.5 py-2 text-[11px] text-[#EAECEF]">
                    <span className="font-mono text-[10px] uppercase text-[#0ECB81] mr-1.5">
                      Rule:
                    </span>
                    {leak.actionRule}
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-white/[0.06] text-[11px]">
                  <span className="font-mono text-[#6E7785]">
                    {leak.estimatedSavingsUsdt > 0
                      ? `Est. recovery +$${leak.estimatedSavingsUsdt.toFixed(0)}`
                      : 'Process check'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenLesson(leak.lessonId)}
                    className="inline-flex items-center gap-1 font-mono text-[#A78BFA] hover:text-[#C4B5FD] cursor-pointer"
                  >
                    <BookOpen className="w-3 h-3" />
                    Take Lesson
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Repeated Mistake Cost Chart + Action Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
                Mistake Impact Chart
              </h3>
              <p className="text-[11px] text-[#6E7785]">Rank mistakes by $ lost or repeat count</p>
            </div>
            <div className="inline-flex rounded-md border border-white/[0.08] bg-[#06070A] p-0.5 text-[10px] font-mono">
              <button
                type="button"
                onClick={() => setChartMetric('cost')}
                className={`px-2 py-1 rounded cursor-pointer ${
                  chartMetric === 'cost' ? 'bg-white/[0.12] text-[#F6465D]' : 'text-[#848E9C]'
                }`}
              >
                $ Cost
              </button>
              <button
                type="button"
                onClick={() => setChartMetric('count')}
                className={`px-2 py-1 rounded cursor-pointer ${
                  chartMetric === 'count' ? 'bg-white/[0.12] text-[#F0B90B]' : 'text-[#848E9C]'
                }`}
              >
                Count
              </button>
            </div>
          </div>

          {chartData.length === 0 ? (
            <div className="h-[240px] flex flex-col items-center justify-center gap-2 text-xs text-[#0ECB81]">
              <CheckCircle2 className="w-6 h-6" />
              <span>Zero mistake tags recorded so far.</span>
            </div>
          ) : (
            <div className="h-[240px]">
              <ResponsiveContainer width="100%" height={240} minWidth={0}>
                <BarChart
                  data={chartData}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 6, bottom: 4 }}
                >
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" horizontal={false} />
                  <XAxis
                    type="number"
                    allowDecimals={chartMetric === 'cost'}
                    tick={{ fill: '#848E9C', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => (chartMetric === 'cost' ? `$${v}` : String(v))}
                  />
                  <YAxis
                    type="category"
                    dataKey="tag"
                    width={102}
                    tick={{ fill: '#EAECEF', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F131B',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    formatter={(val: unknown) => {
                      const n = Number(val) || 0;
                      return chartMetric === 'cost'
                        ? [`-$${n.toFixed(2)}`, 'Loss Cost']
                        : [`${n} trade${n === 1 ? '' : 's'}`, 'Occurrences'];
                    }}
                  />
                  <Bar dataKey={chartMetric} radius={[0, 4, 4, 0]}>
                    {chartData.map((row) => (
                      <Cell
                        key={row.tag}
                        fill={
                          row.severity === 'CRITICAL'
                            ? '#F6465D'
                            : row.severity === 'HIGH'
                              ? '#F0B90B'
                              : '#38BDF8'
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
              Repeated Mistake Ledger & Fix Actions
            </h3>
            <span className="text-[11px] font-mono text-[#6E7785]">
              {analytics.mistakeStats.length} unique tag{analytics.mistakeStats.length === 1 ? '' : 's'}
            </span>
          </div>

          {analytics.mistakeStats.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#848E9C] space-y-2">
              <ShieldCheck className="w-6 h-6 text-[#0ECB81] mx-auto" />
              <p>Tag mistakes on closed trades in the Trade Log to measure exact dollar leaks here.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.06] text-[10px] font-mono uppercase text-[#6E7785] bg-[#080A0F]">
                  <tr>
                    <th className="px-4 py-2.5">Mistake</th>
                    <th className="px-3 py-2.5 text-right">Repeats</th>
                    <th className="px-3 py-2.5 text-right">Loss Cost</th>
                    <th className="px-3 py-2.5 hidden sm:table-cell">Pairs & Last Seen</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {analytics.mistakeStats.map((m) => (
                    <tr key={m.tag} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-1.5 py-0.5 rounded-sm font-mono text-[9px] font-semibold uppercase border ${
                              m.severity === 'CRITICAL'
                                ? 'border-[#F6465D]/40 bg-[#F6465D]/15 text-[#F6465D]'
                                : m.severity === 'HIGH'
                                  ? 'border-[#F0B90B]/40 bg-[#F0B90B]/15 text-[#F0B90B]'
                                  : 'border-[#38BDF8]/30 bg-[#38BDF8]/12 text-[#38BDF8]'
                            }`}
                          >
                            {m.severity}
                          </span>
                          <span className="font-semibold text-[#F8FAFC]">{m.tag}</span>
                        </div>
                        <div className="text-[11px] text-[#848E9C] mt-1 max-w-xs leading-snug">
                          {m.fixHint}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-[#F8FAFC] font-semibold">{m.count}×</div>
                        <div className="text-[10px] text-[#6E7785]">{m.pctOfAllTrades}% of all</div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className={m.totalLossCost > 0 ? 'text-[#F6465D] font-semibold' : 'text-[#848E9C]'}>
                          {m.totalLossCost > 0 ? `-$${m.totalLossCost.toFixed(2)}` : '$0.00'}
                        </div>
                        <div className="text-[10px] text-[#6E7785]">
                          {m.lossCount}L / {m.winCount}W
                        </div>
                      </td>
                      <td className="px-3 py-3 hidden sm:table-cell font-mono text-[10px] text-[#848E9C]">
                        <div className="text-[#CBD5E1]">{m.symbols.join(', ')}</div>
                        <div className="text-[#6E7785] mt-0.5">
                          {formatDateTimeInTz(m.lastOccurredAt, 'EAT')}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="flex flex-col items-end gap-1 font-mono text-[10px]">
                          <button
                            type="button"
                            onClick={() => onFilterByMistake(m.tag)}
                            className="text-[#38BDF8] hover:underline cursor-pointer"
                          >
                            View Trades
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenLesson(m.lessonId)}
                            className="text-[#A78BFA] hover:underline cursor-pointer"
                          >
                            Study Fix →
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
      </div>
    </div>
  );
};
