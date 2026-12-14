import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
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
import { TradeCategory } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import {
  downloadCsv,
  formatLocalDateKey,
  formatMoney,
  getLocalTimeZoneInfo,
  isSameLocalDay,
  safeIsoDate,
} from '../../utils/format';

interface Props {
  store: TradingStore;
}

export const PnlAnalyticsTab: React.FC<Props> = ({ store }) => {
  const [deskFilter, setDeskFilter] = useState<'ALL' | Exclude<TradeCategory, 'TRANSFER'>>('ALL');
  const [rangeFilter, setRangeFilter] = useState<'TODAY' | '7D' | 'ALL'>('ALL');
  const tz = useMemo(() => getLocalTimeZoneInfo(), []);
  const { displayCurrency, hideBalances } = store;

  const scopedTrades = useMemo(() => {
    const now = Date.now();
    return store.tradeHistory
      .filter((t) => {
        if (t.category === 'TRANSFER') return false;
        if (deskFilter !== 'ALL' && t.category !== deskFilter) return false;
        if (rangeFilter === 'TODAY' && !isSameLocalDay(t.timestamp, now)) return false;
        if (rangeFilter === '7D' && now - t.timestamp > 7 * 86_400_000) return false;
        return true;
      })
      .sort((a, b) => a.timestamp - b.timestamp);
  }, [store.tradeHistory, deskFilter, rangeFilter]);

  const analytics = useMemo(() => {
    const realizedTrades = scopedTrades.filter((t) => t.outcome === 'WIN' || t.outcome === 'LOSS' || t.realizedPnl !== 0);
    const wins = realizedTrades.filter((t) => t.realizedPnl > 0);
    const losses = realizedTrades.filter((t) => t.realizedPnl < 0);
    const grossProfit = wins.reduce((s, t) => s + t.realizedPnl, 0);
    const grossLossAbs = Math.abs(losses.reduce((s, t) => s + t.realizedPnl, 0));
    const netRealized = grossProfit - grossLossAbs;
    const totalFees = scopedTrades.reduce((s, t) => s + (Number.isFinite(t.fee) ? t.fee : 0), 0);
    const totalVolume = scopedTrades.reduce((s, t) => s + (Number.isFinite(t.notional) ? t.notional : 0), 0);

    const winRate = realizedTrades.length > 0 ? (wins.length / realizedTrades.length) * 100 : 0;
    const profitFactor = grossLossAbs > 0 ? grossProfit / grossLossAbs : grossProfit > 0 ? 9.99 : 0;
    const avgWin = wins.length > 0 ? grossProfit / wins.length : 0;
    const avgLoss = losses.length > 0 ? grossLossAbs / losses.length : 0;
    const expectancy =
      realizedTrades.length > 0
        ? (winRate / 100) * avgWin - (1 - winRate / 100) * avgLoss
        : 0;

    // Streaks
    let curWin = 0;
    let maxWinStreak = 0;
    let curLoss = 0;
    let maxLossStreak = 0;
    for (const t of realizedTrades) {
      if (t.realizedPnl > 0) {
        curWin += 1;
        curLoss = 0;
        if (curWin > maxWinStreak) maxWinStreak = curWin;
      } else if (t.realizedPnl < 0) {
        curLoss += 1;
        curWin = 0;
        if (curLoss > maxLossStreak) maxLossStreak = curLoss;
      }
    }

    // Equity & Drawdown curve
    const baseEquity = Math.max(1000, store.metrics.totalEquity - netRealized);
    let running = 0;
    let peakEquity = baseEquity;
    let maxDrawdownUsd = 0;
    let maxDrawdownPct = 0;
    const equityCurve: Array<{ label: string; cumPnl: number; equity: number; drawdownPct: number }> = [];

    realizedTrades.forEach((t, idx) => {
      running += t.realizedPnl;
      const eq = baseEquity + running;
      if (eq > peakEquity) peakEquity = eq;
      const ddUsd = peakEquity - eq;
      const ddPct = peakEquity > 0 ? -(ddUsd / peakEquity) * 100 : 0;
      if (ddUsd > maxDrawdownUsd) maxDrawdownUsd = ddUsd;
      if (Math.abs(ddPct) > maxDrawdownPct) maxDrawdownPct = Math.abs(ddPct);
      const d = new Date(t.timestamp);
      equityCurve.push({
        label: `#${idx + 1} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
        cumPnl: Number(running.toFixed(2)),
        equity: Number(eq.toFixed(2)),
        drawdownPct: Number(ddPct.toFixed(2)),
      });
    });

    // Simple Sharpe estimate from trade return series
    const pnls = realizedTrades.map((t) => t.realizedPnl);
    const mean = pnls.length > 0 ? pnls.reduce((a, b) => a + b, 0) / pnls.length : 0;
    const variance =
      pnls.length > 1 ? pnls.reduce((s, x) => s + (x - mean) ** 2, 0) / (pnls.length - 1) : 0;
    const std = Math.sqrt(variance);
    const sharpe = std > 0 ? (mean / std) * Math.sqrt(Math.min(pnls.length, 30)) : 0;

    // Local Hour-of-Day PnL distribution (00:00 - 23:00 local browser time)
    const hourBuckets = Array.from({ length: 24 }, (_, h) => ({
      hour: `${String(h).padStart(2, '0')}h`,
      pnl: 0,
      trades: 0,
    }));
    for (const t of realizedTrades) {
      const h = new Date(t.timestamp).getHours();
      if (hourBuckets[h]) {
        hourBuckets[h].pnl = Number((hourBuckets[h].pnl + t.realizedPnl).toFixed(2));
        hourBuckets[h].trades += 1;
      }
    }

    // Desk breakdown
    const deskMap = new Map<string, { desk: string; pnl: number; volume: number; count: number }>();
    for (const cat of ['FUTURES', 'SPOT', 'STOCKS', 'P2P']) {
      deskMap.set(cat, { desk: cat, pnl: 0, volume: 0, count: 0 });
    }
    for (const t of scopedTrades) {
      const b = deskMap.get(t.category);
      if (b) {
        b.pnl = Number((b.pnl + t.realizedPnl).toFixed(2));
        b.volume += t.notional;
        b.count += 1;
      }
    }
    const deskBreakdown = Array.from(deskMap.values());

    // Asset performance ranking
    const symMap = new Map<
      string,
      { symbol: string; category: string; trades: number; wins: number; netPnl: number; volume: number; fees: number }
    >();
    for (const t of scopedTrades) {
      const cur = symMap.get(t.symbol) ?? {
        symbol: t.symbol,
        category: t.category,
        trades: 0,
        wins: 0,
        netPnl: 0,
        volume: 0,
        fees: 0,
      };
      cur.trades += 1;
      if (t.realizedPnl > 0) cur.wins += 1;
      cur.netPnl = Number((cur.netPnl + t.realizedPnl).toFixed(2));
      cur.volume += t.notional;
      cur.fees += t.fee;
      symMap.set(t.symbol, cur);
    }
    const symbolRanking = Array.from(symMap.values()).sort((a, b) => b.netPnl - a.netPnl);

    // 28-day local calendar PnL grid
    const byDay = new Map<string, { pnl: number; count: number }>();
    for (const t of scopedTrades) {
      const key = formatLocalDateKey(t.timestamp);
      const cur = byDay.get(key) ?? { pnl: 0, count: 0 };
      cur.pnl += t.realizedPnl;
      cur.count += 1;
      byDay.set(key, cur);
    }
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const calendarDays: Array<{ key: string; dayLabel: string; pnl: number; count: number; isToday: boolean }> = [];
    for (let offset = 27; offset >= 0; offset--) {
      const ts = today.getTime() - offset * 86_400_000;
      const d = new Date(ts);
      const key = formatLocalDateKey(ts);
      const stats = byDay.get(key);
      calendarDays.push({
        key,
        dayLabel: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        pnl: Number((stats?.pnl ?? 0).toFixed(2)),
        count: stats?.count ?? 0,
        isToday: offset === 0,
      });
    }

    return {
      count: scopedTrades.length,
      closedCount: realizedTrades.length,
      winsCount: wins.length,
      lossesCount: losses.length,
      netRealized,
      grossProfit,
      grossLossAbs,
      totalFees,
      totalVolume,
      winRate,
      profitFactor,
      avgWin,
      avgLoss,
      expectancy,
      maxWinStreak,
      maxLossStreak,
      maxDrawdownUsd,
      maxDrawdownPct,
      sharpe,
      equityCurve,
      hourBuckets,
      deskBreakdown,
      symbolRanking,
      calendarDays,
    };
  }, [scopedTrades, store.metrics.totalEquity]);

  const handleExport = () => {
    downloadCsv(
      `pnl-analytics-${deskFilter.toLowerCase()}-${formatLocalDateKey()}.csv`,
      ['Trade ID', 'Local Time', 'Desk', 'Symbol', 'Side', 'Notional', 'Fee', 'Realized PnL (USDT)', 'Outcome'],
      scopedTrades.map((t) => [
        t.id,
        safeIsoDate(t.timestamp),
        t.category,
        t.symbol,
        t.side,
        t.notional.toFixed(2),
        t.fee.toFixed(2),
        t.realizedPnl.toFixed(2),
        t.outcome,
      ])
    );
  };

  return (
    <div className="space-y-4">
      {/* Filter Header */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['ALL', 'FUTURES', 'SPOT', 'STOCKS', 'P2P'] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDeskFilter(d)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-mono cursor-pointer ${
                deskFilter === d
                  ? 'bg-[#F0B90B] text-[#06070A] font-semibold'
                  : 'bg-[#06070A] border border-white/[0.07] text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              {d}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {(['TODAY', '7D', 'ALL'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRangeFilter(r)}
              className={`px-2.5 py-1.5 rounded-md text-xs cursor-pointer ${
                rangeFilter === r ? 'bg-white/[0.12] text-[#F8FAFC]' : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              {r === 'TODAY' ? 'Today' : r === '7D' ? '7 Days' : 'All Ledger'}
            </button>
          ))}
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.09] text-xs text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
        </div>
      </div>

      {/* 8 Quantitative KPI Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Net Realized PnL</div>
          <div
            className={`mt-1.5 font-mono tabular-nums text-xl font-bold ${
              analytics.netRealized >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {formatMoney(analytics.netRealized, displayCurrency, { signed: true, hide: hideBalances })}
          </div>
          <div className="text-[11px] font-mono text-[#6E7785] mt-0.5">
            Fees: ${analytics.totalFees.toFixed(2)} · Vol ${analytics.totalVolume.toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Win Rate & Profit Factor</div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#F8FAFC]">
            {analytics.winRate.toFixed(1)}% · <span className="text-[#F0B90B]">{analytics.profitFactor.toFixed(2)}</span>
          </div>
          <div className="text-[11px] font-mono text-[#6E7785] mt-0.5">
            <span className="text-[#0ECB81]">{analytics.winsCount}W</span> /{' '}
            <span className="text-[#F6465D]">{analytics.lossesCount}L</span> ({analytics.closedCount} closed)
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Expectancy / Trade</div>
          <div
            className={`mt-1.5 font-mono tabular-nums text-xl font-semibold ${
              analytics.expectancy >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {formatMoney(analytics.expectancy, displayCurrency, { signed: true, hide: hideBalances })}
          </div>
          <div className="text-[11px] font-mono text-[#6E7785] mt-0.5">
            Avg W ${analytics.avgWin.toFixed(0)} · Avg L ${analytics.avgLoss.toFixed(0)}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Max Drawdown & Sharpe</div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#F6465D]">
            -{analytics.maxDrawdownPct.toFixed(2)}%
          </div>
          <div className="text-[11px] font-mono text-[#6E7785] mt-0.5">
            Sharpe {analytics.sharpe.toFixed(2)} · Streaks {analytics.maxWinStreak}W / {analytics.maxLossStreak}L
          </div>
        </div>
      </div>

      {/* Charts Row 1: Equity & Drawdown */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
                Cumulative Realized PnL Curve
              </h3>
              <p className="text-[11px] text-[#6E7785]">Chronological fill curve ({tz.shortName})</p>
            </div>
            <span className="text-[11px] font-mono text-[#848E9C]">
              Live Unrealized:{' '}
              <span className={store.metrics.unrealizedPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                {formatMoney(store.metrics.unrealizedPnl, 'USDT', { signed: true, hide: hideBalances })}
              </span>
            </span>
          </div>
          <div className="h-[220px]">
            {analytics.equityCurve.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#6E7785]">
                No closed trades in this window.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={220} minWidth={0}>
                <AreaChart data={analytics.equityCurve} margin={{ top: 8, right: 12, left: -8, bottom: 4 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => `$${v}`} />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.18)" strokeDasharray="3 3" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F131B',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    formatter={(v: unknown) => [`$${Number(v ?? 0).toFixed(2)} USDT`, 'Cumulative PnL']}
                  />
                  <Area
                    type="monotone"
                    dataKey="cumPnl"
                    stroke={analytics.netRealized >= 0 ? '#0ECB81' : '#F6465D'}
                    fill={analytics.netRealized >= 0 ? 'rgba(14,203,129,0.16)' : 'rgba(246,70,93,0.16)'}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="mb-3">
            <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Underwater Drawdown (%)
            </h3>
            <p className="text-[11px] text-[#6E7785]">
              Peak-to-trough depth · Max -${analytics.maxDrawdownUsd.toFixed(2)} USDT
            </p>
          </div>
          <div className="h-[220px]">
            {analytics.equityCurve.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#6E7785]">
                No closed trades in this window.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={220} minWidth={0}>
                <AreaChart data={analytics.equityCurve} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} unit="%" />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F131B',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    formatter={(v: unknown) => [`${Number(v ?? 0).toFixed(2)}%`, 'Drawdown']}
                  />
                  <Area
                    type="monotone"
                    dataKey="drawdownPct"
                    stroke="#F6465D"
                    fill="rgba(246,70,93,0.18)"
                    strokeWidth={1.75}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Charts Row 2: Local Hour-of-Day + Desk Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="mb-3">
            <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Performance by Local Hour of Day ({tz.shortName}, {tz.offsetLabel})
            </h3>
            <p className="text-[11px] text-[#6E7785]">
              Identify which local trading hours generate your strongest edge
            </p>
          </div>
          <div className="h-[200px]">
            <ResponsiveContainer width="100%" height={200} minWidth={0}>
              <BarChart data={analytics.hourBuckets} margin={{ top: 6, right: 8, left: -10, bottom: 2 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="hour" tick={{ fill: '#848E9C', fontSize: 9 }} axisLine={false} tickLine={false} interval={1} />
                <YAxis tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => `$${v}`} />
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.18)" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F131B',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                  formatter={(v: unknown) => [`$${Number(v ?? 0).toFixed(2)} USDT`, 'Net PnL']}
                />
                <Bar dataKey="pnl" radius={[3, 3, 0, 0]}>
                  {analytics.hourBuckets.map((entry, idx) => (
                    <Cell key={idx} fill={entry.pnl >= 0 ? '#0ECB81' : '#F6465D'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-4 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="mb-3">
            <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Net PnL by Desk
            </h3>
            <p className="text-[11px] text-[#6E7785]">Futures, Spot, Stocks & P2P attribution</p>
          </div>
          <div className="h-[200px]">
            <ResponsiveContainer width="100%" height={200} minWidth={0}>
              <BarChart data={analytics.deskBreakdown} margin={{ top: 6, right: 8, left: -12, bottom: 2 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="desk" tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => `$${v}`} />
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.18)" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F131B',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                  formatter={(v: unknown) => [`$${Number(v ?? 0).toFixed(2)} USDT`, 'Net PnL']}
                />
                <Bar dataKey="pnl" radius={[4, 4, 0, 0]}>
                  {analytics.deskBreakdown.map((entry, idx) => (
                    <Cell key={idx} fill={entry.pnl >= 0 ? '#0ECB81' : '#F6465D'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* 28-Day Local Calendar Heatmap */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              28-Day Local PnL Calendar ({tz.shortName})
            </h3>
            <p className="text-[11px] text-[#6E7785]">Daily realized profit & loss rolled over at local midnight</p>
          </div>
        </div>
        <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
          {analytics.calendarDays.map((day) => {
            const bg =
              day.count === 0
                ? 'bg-[#06070A] border-white/[0.05]'
                : day.pnl > 0
                  ? 'bg-[#0ECB81]/12 border-[#0ECB81]/35'
                  : day.pnl < 0
                    ? 'bg-[#F6465D]/12 border-[#F6465D]/35'
                    : 'bg-white/[0.04] border-white/[0.1]';
            return (
              <div
                key={day.key}
                className={`rounded-lg border p-2 font-mono tabular-nums ${bg} ${
                  day.isToday ? 'ring-1 ring-[#F0B90B]/60' : ''
                }`}
              >
                <div className="flex items-center justify-between text-[10px]">
                  <span className={day.isToday ? 'text-[#F0B90B] font-semibold' : 'text-[#848E9C]'}>
                    {day.dayLabel}
                  </span>
                  {day.count > 0 && <span className="text-[#6E7785]">{day.count}t</span>}
                </div>
                <div
                  className={`text-[11px] font-semibold mt-1 truncate ${
                    day.count === 0
                      ? 'text-[#374151]'
                      : day.pnl > 0
                        ? 'text-[#0ECB81]'
                        : day.pnl < 0
                          ? 'text-[#F6465D]'
                          : 'text-[#EAECEF]'
                  }`}
                >
                  {day.count === 0
                    ? '—'
                    : hideBalances
                      ? '••••'
                      : `${day.pnl >= 0 ? '+' : ''}$${day.pnl.toFixed(0)}`}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Asset Performance Ranking Table */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.07]">
          <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
            Asset Performance Attribution
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[600px]">
            <thead>
              <tr className="border-b border-white/[0.06] text-[11px] font-mono text-[#6E7785]">
                <th className="py-2.5 px-4 font-medium">Symbol</th>
                <th className="py-2.5 px-3 font-medium">Desk</th>
                <th className="py-2.5 px-3 font-medium text-right">Trades</th>
                <th className="py-2.5 px-3 font-medium text-right">Win Rate</th>
                <th className="py-2.5 px-3 font-medium text-right">Volume (USDT)</th>
                <th className="py-2.5 px-3 font-medium text-right">Fees</th>
                <th className="py-2.5 px-4 font-medium text-right">Net PnL</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
              {analytics.symbolRanking.map((row) => (
                <tr key={row.symbol} className="hover:bg-white/[0.025]">
                  <td className="py-2.5 px-4 font-semibold text-[#F8FAFC]">{row.symbol}</td>
                  <td className="py-2.5 px-3 text-[#848E9C]">{row.category}</td>
                  <td className="py-2.5 px-3 text-right text-[#EAECEF]">{row.trades}</td>
                  <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                    {row.trades > 0 ? `${Math.round((row.wins / row.trades) * 100)}%` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#9DA7B5]">
                    ${row.volume.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#848E9C]">${row.fees.toFixed(2)}</td>
                  <td
                    className={`py-2.5 px-4 text-right font-semibold ${
                      row.netPnl > 0 ? 'text-[#0ECB81]' : row.netPnl < 0 ? 'text-[#F6465D]' : 'text-[#9DA7B5]'
                    }`}
                  >
                    {formatMoney(row.netPnl, displayCurrency, { signed: true, hide: hideBalances })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
