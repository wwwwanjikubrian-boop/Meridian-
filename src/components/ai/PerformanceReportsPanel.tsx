import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Brain,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  ShieldAlert,
  Sparkles,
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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TradingStore } from '../../store/useTradingStore';
import { TradeCategory } from '../../types/trading';
import { AiPerformanceReviewResult, binanceApi } from '../../services/binanceClient';
import { downloadCsv, formatMoney } from '../../utils/format';
import { useAuth } from '../../contexts/AuthContext';

interface PerformanceReportsPanelProps {
  store: TradingStore;
  onOpenJournalTab: () => void;
}

type PeriodFilter = 'ALL' | '30D' | '7D' | 'TODAY';
type CatFilter = 'ALL' | Exclude<TradeCategory, 'TRANSFER'>;

const PERIOD_LABELS: Record<PeriodFilter, string> = {
  ALL: 'All Time',
  '30D': 'Last 30 Days',
  '7D': 'Last 7 Days',
  TODAY: 'Today',
};

function formatEatDateTime(ts: number): string {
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

function gradeBadgeStyle(grade: AiPerformanceReviewResult['grade']): string {
  if (grade === 'A' || grade === 'B+') {
    return 'border-[#0ECB81]/45 bg-[#0ECB81]/15 text-[#0ECB81]';
  }
  if (grade === 'B' || grade === 'C+') {
    return 'border-[#38BDF8]/45 bg-[#38BDF8]/15 text-[#38BDF8]';
  }
  return 'border-[#F0B90B]/45 bg-[#F0B90B]/15 text-[#F0B90B]';
}

export const PerformanceReportsPanel: React.FC<PerformanceReportsPanelProps> = ({
  store,
  onOpenJournalTab,
}) => {
  const auth = useAuth();
  const {
    tradeHistory,
    journalEntries,
    perfSeries,
    metrics,
    displayCurrency,
    hideBalances,
  } = store;

  const [period, setPeriod] = useState<PeriodFilter>('ALL');
  const [category, setCategory] = useState<CatFilter>('ALL');
  const [aiReview, setAiReview] = useState<AiPerformanceReviewResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const filteredTrades = useMemo(() => {
    const now = Date.now();
    const cutoff =
      period === '30D'
        ? now - 30 * 86_400_000
        : period === '7D'
          ? now - 7 * 86_400_000
          : 0;
    return tradeHistory
      .filter((t) => t.category !== 'TRANSFER')
      .filter((t) => (category === 'ALL' ? true : t.category === category))
      .filter((t) => {
        if (period === 'TODAY') return t.isToday;
        if (cutoff > 0) return t.timestamp >= cutoff;
        return true;
      })
      .sort((a, b) => a.timestamp - b.timestamp);
  }, [tradeHistory, period, category]);

  const report = useMemo(() => {
    const closed = filteredTrades.filter(
      (t) => t.outcome === 'WIN' || t.outcome === 'LOSS' || t.realizedPnl !== 0
    );
    const wins = closed.filter((t) => t.realizedPnl > 0 || t.outcome === 'WIN');
    const losses = closed.filter((t) => t.realizedPnl < 0 || t.outcome === 'LOSS');

    const grossProfit = wins.reduce((s, t) => s + Math.max(0, t.realizedPnl), 0);
    const grossLoss = losses.reduce((s, t) => s + Math.abs(Math.min(0, t.realizedPnl)), 0);
    const totalFees = filteredTrades.reduce((s, t) => s + Math.max(0, t.fee), 0);
    const netPnl = closed.reduce((s, t) => s + t.realizedPnl, 0);
    const totalVolume = filteredTrades.reduce((s, t) => s + Math.max(0, t.notional), 0);

    const winRate = closed.length > 0 ? (wins.length / closed.length) * 100 : 0;
    const avgWin = wins.length > 0 ? grossProfit / wins.length : 0;
    const avgLoss = losses.length > 0 ? grossLoss / losses.length : 0;
    const payoffRatio = avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? 3 : 0;
    const profitFactor =
      grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 9.99 : 0;
    const expectancy = closed.length > 0 ? netPnl / closed.length : 0;
    const feeDragPct = grossProfit > 0 ? (totalFees / grossProfit) * 100 : 0;

    // Max win / loss streaks
    let maxWinStreak = 0;
    let maxLossStreak = 0;
    let curW = 0;
    let curL = 0;
    for (const t of closed) {
      if (t.realizedPnl > 0) {
        curW += 1;
        curL = 0;
        if (curW > maxWinStreak) maxWinStreak = curW;
      } else if (t.realizedPnl < 0) {
        curL += 1;
        curW = 0;
        if (curL > maxLossStreak) maxLossStreak = curL;
      }
    }

    // Best & worst trade
    const sortedByPnl = [...closed].sort((a, b) => b.realizedPnl - a.realizedPnl);
    const bestTrade = sortedByPnl[0] ?? null;
    const worstTrade = sortedByPnl[sortedByPnl.length - 1] ?? null;

    // Cumulative PnL + Underwater Drawdown curve
    const baseEq = Math.max(1000, metrics.totalEquity - netPnl);
    let runningPnl = 0;
    let peakEq = baseEq;
    let maxDrawdownPct = 0;

    const curve =
      closed.length >= 2
        ? closed.map((t, idx) => {
            runningPnl += t.realizedPnl;
            const eq = baseEq + runningPnl;
            if (eq > peakEq) peakEq = eq;
            const ddPct = peakEq > 0 ? ((peakEq - eq) / peakEq) * 100 : 0;
            if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
            return {
              label: `#${idx + 1} ${t.symbol.replace('USDT', '')}`,
              cumPnl: Number(runningPnl.toFixed(2)),
              equity: Number(eq.toFixed(2)),
              drawdown: Number((-ddPct).toFixed(2)),
            };
          })
        : perfSeries.map((p) => {
            if (p.equity > peakEq) peakEq = p.equity;
            const ddPct = peakEq > 0 ? ((peakEq - p.equity) / peakEq) * 100 : 0;
            if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
            return {
              label: p.label,
              cumPnl: Number(p.netPnl.toFixed(2)),
              equity: Number(p.equity.toFixed(2)),
              drawdown: Number((-ddPct).toFixed(2)),
            };
          });

    // Simple trade-return Sharpe estimate
    let sharpeEstimate = 0;
    if (closed.length >= 3) {
      const returns = closed.map((t) => t.realizedPnl / baseEq);
      const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
      const variance =
        returns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (returns.length - 1);
      const std = Math.sqrt(Math.max(1e-12, variance));
      sharpeEstimate = (mean / std) * Math.sqrt(Math.min(252, Math.max(12, closed.length * 4)));
      if (!Number.isFinite(sharpeEstimate)) sharpeEstimate = 0;
    }

    // Market category attribution
    const cats: Array<Exclude<TradeCategory, 'TRANSFER'>> = ['FUTURES', 'SPOT', 'STOCKS', 'P2P'];
    const categoryBreakdown = cats
      .map((cat) => {
        const rows = closed.filter((t) => t.category === cat);
        const w = rows.filter((t) => t.realizedPnl > 0).length;
        const pnl = rows.reduce((s, t) => s + t.realizedPnl, 0);
        const fees = filteredTrades
          .filter((t) => t.category === cat)
          .reduce((s, t) => s + t.fee, 0);
        return {
          category: cat === 'STOCKS' ? 'STOCKS / bSTK' : cat,
          rawCategory: cat,
          trades: rows.length,
          netPnl: Number(pnl.toFixed(2)),
          winRate: rows.length > 0 ? (w / rows.length) * 100 : 0,
          fees: Number(fees.toFixed(2)),
        };
      })
      .filter((c) => c.trades > 0 || c.fees > 0);

    // Journal strategy & mistake attribution
    const stratMap = new Map<string, { count: number; wins: number; netPnl: number }>();
    const mistakeMap = new Map<string, { count: number; totalPnl: number }>();
    for (const j of journalEntries) {
      const s = stratMap.get(j.strategy) ?? { count: 0, wins: 0, netPnl: 0 };
      s.count += 1;
      if (j.outcome === 'WIN') s.wins += 1;
      s.netPnl += j.pnlUsdt;
      stratMap.set(j.strategy, s);

      for (const m of j.mistakes) {
        const cur = mistakeMap.get(m) ?? { count: 0, totalPnl: 0 };
        cur.count += 1;
        cur.totalPnl += j.pnlUsdt;
        mistakeMap.set(m, cur);
      }
    }

    const topStrategies = Array.from(stratMap.entries())
      .map(([name, v]) => ({
        name,
        count: v.count,
        winRate: v.count > 0 ? (v.wins / v.count) * 100 : 0,
        netPnl: Number(v.netPnl.toFixed(2)),
      }))
      .sort((a, b) => b.netPnl - a.netPnl);

    const topMistakes = Array.from(mistakeMap.entries())
      .map(([tag, v]) => ({
        tag,
        count: v.count,
        totalPnl: Number(v.totalPnl.toFixed(2)),
      }))
      .sort((a, b) => b.count - a.count || a.totalPnl - b.totalPnl)
      .slice(0, 6);

    return {
      totalExecutions: filteredTrades.length,
      closedCount: closed.length,
      winCount: wins.length,
      lossCount: losses.length,
      winRate,
      grossProfit,
      grossLoss,
      netPnl,
      totalFees,
      totalVolume,
      avgWin,
      avgLoss,
      payoffRatio,
      profitFactor,
      expectancy,
      feeDragPct,
      maxWinStreak,
      maxLossStreak,
      bestTrade,
      worstTrade,
      maxDrawdownPct,
      sharpeEstimate,
      curve,
      categoryBreakdown,
      topStrategies,
      topMistakes,
      recentClosed: [...closed].reverse().slice(0, 15),
    };
  }, [filteredTrades, journalEntries, perfSeries, metrics.totalEquity]);

  const runAiAudit = async () => {
    if (aiLoading) return;
    setAiError(null);
    const quota = await auth.consumeUsageQuota('aiCalls');
    if (!quota.allowed) {
      setAiError(quota.reason ?? 'Daily AI analysis quota reached. Open Launch & Admin to view limits.');
      return;
    }
    setAiLoading(true);
    const res = await binanceApi.reviewPerformanceWithAi({
      periodLabel: `${PERIOD_LABELS[period]}${category === 'ALL' ? '' : ` · ${category}`}`,
      totalEquityUsdt: metrics.totalEquity,
      closedTrades: report.closedCount,
      wins: report.winCount,
      losses: report.lossCount,
      winRatePct: report.winRate,
      netPnlUsdt: report.netPnl,
      totalFeesUsdt: report.totalFees,
      profitFactor: report.profitFactor,
      expectancyUsdt: report.expectancy,
      avgWinUsdt: report.avgWin,
      avgLossUsdt: report.avgLoss,
      maxDrawdownPct: report.maxDrawdownPct,
      sharpeEstimate: report.sharpeEstimate,
      categoryBreakdown: report.categoryBreakdown.map((c) => ({
        category: c.category,
        trades: c.trades,
        netPnl: c.netPnl,
        winRate: c.winRate,
      })),
      topMistakes: report.topMistakes,
      topStrategies: report.topStrategies,
    });
    setAiLoading(false);
    if (!res.ok) {
      setAiError(res.error);
      return;
    }
    setAiReview(res.data.review);
  };

  const handleExportCsv = async () => {
    const quota = await auth.consumeUsageQuota('reportExports');
    if (!quota.allowed) {
      setAiError(quota.reason ?? 'Daily report export quota reached.');
      return;
    }
    downloadCsv(
      `performance-report-${period.toLowerCase()}-${category.toLowerCase()}.csv`,
      [
        'Timestamp (EAT)',
        'Category',
        'Symbol',
        'Side',
        'Qty',
        'Entry',
        'Exit',
        'Notional (USDT)',
        'Fee (USDT)',
        'Realized PnL (USDT)',
        'Outcome',
      ],
      filteredTrades.map((t) => [
        formatEatDateTime(t.timestamp),
        t.category,
        t.symbol,
        t.side,
        t.quantity.toFixed(4),
        t.entryPrice.toFixed(4),
        t.exitPrice !== undefined ? t.exitPrice.toFixed(4) : '',
        t.notional.toFixed(2),
        t.fee.toFixed(2),
        t.realizedPnl.toFixed(2),
        t.outcome,
      ])
    );
  };

  const handleExportMarkdown = async () => {
    const quota = await auth.consumeUsageQuota('reportExports');
    if (!quota.allowed) {
      setAiError(quota.reason ?? 'Daily report export quota reached.');
      return;
    }
    const lines = [
      `# Trading Performance Report — ${PERIOD_LABELS[period]} (${category})`,
      `Generated: ${formatEatDateTime(Date.now())} EAT · Account Equity: $${metrics.totalEquity.toFixed(2)}`,
      '',
      `## Core Metrics`,
      `- Closed Trades: ${report.closedCount} (${report.winCount}W / ${report.lossCount}L)`,
      `- Win Rate: ${report.winRate.toFixed(1)}%`,
      `- Net Realized PnL: $${report.netPnl.toFixed(2)}`,
      `- Gross Profit / Gross Loss: $${report.grossProfit.toFixed(2)} / -$${report.grossLoss.toFixed(2)}`,
      `- Profit Factor: ${report.profitFactor.toFixed(2)}`,
      `- Expectancy / Trade: $${report.expectancy.toFixed(2)}`,
      `- Avg Win / Avg Loss: $${report.avgWin.toFixed(2)} / -$${report.avgLoss.toFixed(2)} (${report.payoffRatio.toFixed(2)}x payoff)`,
      `- Max Drawdown: ${report.maxDrawdownPct.toFixed(2)}% | Sharpe Est.: ${report.sharpeEstimate.toFixed(2)}`,
      `- Total Fees: $${report.totalFees.toFixed(2)} (${report.feeDragPct.toFixed(1)}% of gross profit)`,
      `- Total Volume: $${report.totalVolume.toFixed(2)}`,
      '',
      `## Market Attribution`,
      ...report.categoryBreakdown.map(
        (c) => `- ${c.category}: ${c.trades} trades · ${c.winRate.toFixed(1)}% WR · $${c.netPnl.toFixed(2)} net PnL`
      ),
      '',
      `## Repeated Mistakes (Journal)`,
      ...(report.topMistakes.length > 0
        ? report.topMistakes.map((m) => `- ${m.tag}: ${m.count}x ($${m.totalPnl.toFixed(2)})`)
        : ['- None recorded']),
    ];
    if (aiReview) {
      lines.push(
        '',
        `## AI Performance Audit — Grade ${aiReview.grade}`,
        `**${aiReview.headline}**`,
        '',
        aiReview.executiveSummary,
        '',
        `### Strengths`,
        ...aiReview.strengths.map((s) => `- ${s}`),
        '',
        `### Biggest Leaks`,
        ...aiReview.biggestLeaks.map((l) => `- ${l}`),
        '',
        `### 7-Day Action Plan`,
        ...aiReview.actionPlan.map((a, i) => `${i + 1}. ${a}`),
        '',
        `### Risk Directive`,
        aiReview.riskDirective
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `performance-report-${period.toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Report Filter & Export Bar */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-white/[0.09] bg-[#06070A] p-0.5 font-mono text-[11px]">
            {(['ALL', '30D', '7D', 'TODAY'] as PeriodFilter[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${
                  period === p
                    ? 'bg-[#38BDF8]/20 text-[#38BDF8] font-semibold'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-white/[0.09] bg-[#06070A] p-0.5 font-mono text-[11px]">
            {(['ALL', 'FUTURES', 'SPOT', 'STOCKS', 'P2P'] as CatFilter[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={`px-2 py-1 rounded-md cursor-pointer ${
                  category === c
                    ? 'bg-white/[0.12] text-[#F0B90B] font-semibold'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.06] text-xs text-[#EAECEF] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#0ECB81]" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportMarkdown}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.06] text-xs text-[#EAECEF] cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-[#38BDF8]" />
            Report (.md)
          </button>
          <button
            type="button"
            onClick={() => void runAiAudit()}
            disabled={aiLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            {aiLoading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Auditing…
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                {aiReview ? 'Refresh AI Audit' : 'Run AI Audit'}
              </>
            )}
          </button>
        </div>
      </div>

      {/* 8-Metric Institutional KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono tabular-nums">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Net Realized PnL</div>
          <div
            className={`text-xl font-bold mt-1 ${
              report.netPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {formatMoney(report.netPnl, displayCurrency, { signed: true, hide: hideBalances })}
          </div>
          <div className="text-[10px] text-[#6E7785] mt-0.5">
            {report.closedCount} closed · {report.totalExecutions} total fills
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Win Rate &amp; Streaks</div>
          <div className="text-xl font-bold text-[#F8FAFC] mt-1">{report.winRate.toFixed(1)}%</div>
          <div className="text-[10px] text-[#6E7785] mt-0.5">
            <span className="text-[#0ECB81]">{report.winCount}W</span> /{' '}
            <span className="text-[#F6465D]">{report.lossCount}L</span> · Best {report.maxWinStreak}W / {report.maxLossStreak}L
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Profit Factor</div>
          <div
            className={`text-xl font-bold mt-1 ${
              report.profitFactor >= 1.5
                ? 'text-[#0ECB81]'
                : report.profitFactor >= 1
                  ? 'text-[#F0B90B]'
                  : 'text-[#F6465D]'
            }`}
          >
            {report.profitFactor.toFixed(2)}
          </div>
          <div className="text-[10px] text-[#6E7785] mt-0.5">
            Payoff {report.payoffRatio.toFixed(2)}x (Win/Loss)
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Expectancy / Trade</div>
          <div
            className={`text-xl font-bold mt-1 ${
              report.expectancy >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {formatMoney(report.expectancy, displayCurrency, { signed: true, hide: hideBalances })}
          </div>
          <div className="text-[10px] text-[#6E7785] mt-0.5">
            Avg +{formatMoney(report.avgWin, displayCurrency, { hide: hideBalances, compact: true })} / -
            {formatMoney(report.avgLoss, displayCurrency, { hide: hideBalances, compact: true })}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Max Drawdown</div>
          <div
            className={`text-lg font-bold mt-1 ${
              report.maxDrawdownPct >= 10 ? 'text-[#F6465D]' : 'text-[#F0B90B]'
            }`}
          >
            -{report.maxDrawdownPct.toFixed(2)}%
          </div>
          <div className="text-[10px] text-[#6E7785] mt-0.5">Peak-to-trough window</div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Sharpe Ratio (Est.)</div>
          <div className="text-lg font-bold text-[#38BDF8] mt-1">
            {report.sharpeEstimate.toFixed(2)}
          </div>
          <div className="text-[10px] text-[#6E7785] mt-0.5">Risk-adjusted return</div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Total Fees Paid</div>
          <div className="text-lg font-bold text-[#EAECEF] mt-1">
            {formatMoney(report.totalFees, displayCurrency, { hide: hideBalances })}
          </div>
          <div className="text-[10px] text-[#6E7785] mt-0.5">
            {report.feeDragPct.toFixed(1)}% fee drag · Vol{' '}
            {formatMoney(report.totalVolume, displayCurrency, { compact: true, hide: hideBalances })}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Best / Worst Trade</div>
          <div className="text-xs font-bold mt-1.5 flex items-center justify-between">
            <span className="text-[#0ECB81]">
              {report.bestTrade
                ? `${report.bestTrade.symbol.replace('USDT', '')} +$${Math.max(0, report.bestTrade.realizedPnl).toFixed(0)}`
                : '—'}
            </span>
            <span className="text-[#F6465D]">
              {report.worstTrade && report.worstTrade.realizedPnl < 0
                ? `${report.worstTrade.symbol.replace('USDT', '')} -$${Math.abs(report.worstTrade.realizedPnl).toFixed(0)}`
                : '—'}
            </span>
          </div>
          <div className="text-[10px] text-[#6E7785] mt-1">Extreme realized fills</div>
        </div>
      </div>

      {/* AI Coaching Audit Card (when triggered or error) */}
      {aiError && (
        <div className="rounded-lg border border-[#F6465D]/35 bg-[#F6465D]/10 px-4 py-2.5 text-xs text-[#FDA4AF] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-[#F6465D]" />
          <span>{aiError}</span>
        </div>
      )}

      {aiReview && (
        <div className="rounded-xl border border-[#F0B90B]/35 bg-[#120F07] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 max-w-3xl">
              <div className="flex items-center gap-2 font-mono text-[10px]">
                <Brain className="w-3.5 h-3.5 text-[#F0B90B]" />
                <span className="text-[#F0B90B] font-semibold uppercase">AI Performance Audit</span>
                <span className="text-[#848E9C]">· {formatEatDateTime(aiReview.generatedAt)} EAT</span>
              </div>
              <h3 className="font-display text-base font-bold text-[#F8FAFC]">{aiReview.headline}</h3>
              <p className="text-xs text-[#CBD5E1] leading-relaxed">{aiReview.executiveSummary}</p>
            </div>
            <div
              className={`px-3.5 py-2 rounded-lg border font-mono text-center shrink-0 ${gradeBadgeStyle(aiReview.grade)}`}
            >
              <div className="text-[9px] uppercase opacity-80">Desk Grade</div>
              <div className="text-2xl font-bold leading-none mt-0.5">{aiReview.grade}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="rounded-lg border border-[#0ECB81]/25 bg-[#0B0E13] p-3 space-y-1.5">
              <div className="font-mono text-[10px] text-[#0ECB81] uppercase flex items-center gap-1 font-semibold">
                <CheckCircle2 className="w-3 h-3" /> Verified Strengths
              </div>
              <ul className="space-y-1 text-[#CBD5E1]">
                {aiReview.strengths.map((s, i) => (
                  <li key={i}>· {s}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-lg border border-[#F6465D]/25 bg-[#0B0E13] p-3 space-y-1.5">
              <div className="font-mono text-[10px] text-[#F6465D] uppercase flex items-center gap-1 font-semibold">
                <ShieldAlert className="w-3 h-3" /> Biggest Leaks
              </div>
              <ul className="space-y-1 text-[#CBD5E1]">
                {aiReview.biggestLeaks.map((l, i) => (
                  <li key={i}>· {l}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-lg border border-[#38BDF8]/25 bg-[#0B0E13] p-3 space-y-1.5">
              <div className="font-mono text-[10px] text-[#38BDF8] uppercase flex items-center gap-1 font-semibold">
                <Award className="w-3 h-3" /> 7-Day Action Plan
              </div>
              <ul className="space-y-1 text-[#CBD5E1]">
                {aiReview.actionPlan.map((a, i) => (
                  <li key={i}>
                    <span className="font-mono text-[#38BDF8]">{i + 1}.</span> {a}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="px-3 py-2 rounded-lg border border-[#F0B90B]/30 bg-[#0B0E13] text-xs text-[#FDE68A]">
            <strong className="font-mono text-[10px] uppercase text-[#F0B90B] mr-2">Risk Directive:</strong>
            {aiReview.riskDirective}
          </div>
        </div>
      )}

      {/* Equity Curve & Drawdown Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-[#0ECB81]" />
              Cumulative Realized PnL Curve (USDT)
            </h3>
            <span className="font-mono text-[10px] text-[#848E9C]">{report.curve.length} pts</span>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={report.curve} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#848E9C', fontSize: 10 }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#848E9C', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => `$${v}`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#080A0F',
                    borderColor: 'rgba(255,255,255,0.12)',
                    fontSize: 11,
                    borderRadius: 6,
                  }}
                  formatter={(v: unknown) => [`$${Number(v ?? 0).toFixed(2)}`, 'Cum PnL']}
                />
                <Area
                  type="monotone"
                  dataKey="cumPnl"
                  stroke={report.netPnl >= 0 ? '#0ECB81' : '#F6465D'}
                  fill={report.netPnl >= 0 ? 'rgba(14,203,129,0.14)' : 'rgba(246,70,93,0.14)'}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
              <TrendingDown className="w-3.5 h-3.5 text-[#F6465D]" />
              Underwater Drawdown (%)
            </h3>
            <span className="font-mono text-[10px] text-[#F6465D]">
              Max -{report.maxDrawdownPct.toFixed(2)}%
            </span>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={report.curve} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#848E9C', fontSize: 10 }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#848E9C', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => `${v}%`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#080A0F',
                    borderColor: 'rgba(255,255,255,0.12)',
                    fontSize: 11,
                    borderRadius: 6,
                  }}
                  formatter={(v: unknown) => [`${Number(v ?? 0).toFixed(2)}%`, 'Drawdown']}
                />
                <Area
                  type="monotone"
                  dataKey="drawdown"
                  stroke="#F6465D"
                  fill="rgba(246,70,93,0.16)"
                  strokeWidth={1.8}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Category Attribution + Journal Strategy & Mistake Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <h3 className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
            <BarChart3 className="w-3.5 h-3.5 text-[#38BDF8]" />
            PnL by Asset Class
          </h3>
          {report.categoryBreakdown.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#6E7785]">
              No closed trades in this filter window.
            </div>
          ) : (
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report.categoryBreakdown} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                  <XAxis dataKey="category" tick={{ fill: '#848E9C', fontSize: 9 }} tickLine={false} />
                  <YAxis tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#080A0F',
                      borderColor: 'rgba(255,255,255,0.12)',
                      fontSize: 11,
                      borderRadius: 6,
                    }}
                    formatter={(v: unknown) => [`$${Number(v ?? 0).toFixed(2)}`, 'Net PnL']}
                  />
                  <Bar dataKey="netPnl" radius={[3, 3, 0, 0]}>
                    {report.categoryBreakdown.map((c) => (
                      <Cell key={c.category} fill={c.netPnl >= 0 ? '#0ECB81' : '#F6465D'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#F8FAFC]">Top Strategies (Journal)</h3>
            <button
              type="button"
              onClick={onOpenJournalTab}
              className="font-mono text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
            >
              Journal →
            </button>
          </div>
          {report.topStrategies.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6E7785]">Log trades to rank setups.</div>
          ) : (
            <div className="divide-y divide-white/[0.05] text-xs">
              {report.topStrategies.slice(0, 5).map((s) => (
                <div key={s.name} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[#EAECEF] truncate">{s.name}</div>
                    <div className="font-mono text-[10px] text-[#6E7785]">
                      {s.count} entries · {s.winRate.toFixed(0)}% WR
                    </div>
                  </div>
                  <span
                    className={`font-mono tabular-nums font-semibold shrink-0 ${
                      s.netPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                    }`}
                  >
                    {formatMoney(s.netPnl, displayCurrency, { signed: true, hide: hideBalances })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#F8FAFC]">Repeated Mistake Leaks</h3>
            <span className="font-mono text-[10px] text-[#F6465D]">
              {report.topMistakes.reduce((s, m) => s + m.count, 0)} tagged
            </span>
          </div>
          {report.topMistakes.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#0ECB81]">
              Zero repeated mistake tags recorded.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.05] text-xs">
              {report.topMistakes.map((m) => (
                <div key={m.tag} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[#EAECEF] truncate">{m.tag}</div>
                    <div className="font-mono text-[10px] text-[#F0B90B]">
                      Occurred {m.count}×
                    </div>
                  </div>
                  <span
                    className={`font-mono tabular-nums font-semibold shrink-0 ${
                      m.totalPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                    }`}
                  >
                    {formatMoney(m.totalPnl, displayCurrency, { signed: true, hide: hideBalances })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Closed Trades Table */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
          <h3 className="text-xs font-semibold text-[#F8FAFC]">
            Recent Closed Trades ({report.recentClosed.length})
          </h3>
          <span className="font-mono text-[10px] text-[#6E7785]">Timestamps in E.A.T (UTC+3)</span>
        </div>
        {report.recentClosed.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#6E7785]">
            No closed trades match the selected period and market filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono tabular-nums">
              <thead className="bg-[#080A0F] text-[10px] text-[#848E9C] uppercase border-b border-white/[0.06]">
                <tr>
                  <th className="px-3.5 py-2.5">Time (EAT)</th>
                  <th className="px-3.5 py-2.5">Market</th>
                  <th className="px-3.5 py-2.5">Symbol</th>
                  <th className="px-3.5 py-2.5">Side</th>
                  <th className="px-3.5 py-2.5 text-right">Notional</th>
                  <th className="px-3.5 py-2.5 text-right">Fee</th>
                  <th className="px-3.5 py-2.5 text-right">Net PnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {report.recentClosed.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.02]">
                    <td className="px-3.5 py-2 text-[#848E9C] whitespace-nowrap">
                      {formatEatDateTime(t.timestamp)}
                    </td>
                    <td className="px-3.5 py-2 text-[#CBD5E1]">{t.category}</td>
                    <td className="px-3.5 py-2 font-semibold text-[#F8FAFC]">{t.symbol}</td>
                    <td className="px-3.5 py-2">
                      <span
                        className={`px-1.5 py-0.5 rounded-sm text-[9px] font-bold ${
                          t.side === 'LONG' || t.side === 'BUY'
                            ? 'bg-[#0ECB81]/15 text-[#0ECB81]'
                            : 'bg-[#F6465D]/15 text-[#F6465D]'
                        }`}
                      >
                        {t.side}
                      </span>
                    </td>
                    <td className="px-3.5 py-2 text-right text-[#CBD5E1]">
                      {formatMoney(t.notional, displayCurrency, { hide: hideBalances })}
                    </td>
                    <td className="px-3.5 py-2 text-right text-[#848E9C]">
                      {formatMoney(t.fee, displayCurrency, { hide: hideBalances })}
                    </td>
                    <td
                      className={`px-3.5 py-2 text-right font-semibold ${
                        t.realizedPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }`}
                    >
                      {formatMoney(t.realizedPnl, displayCurrency, {
                        signed: true,
                        hide: hideBalances,
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
