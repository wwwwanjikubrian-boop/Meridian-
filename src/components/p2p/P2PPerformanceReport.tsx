import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileSpreadsheet } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FiatCurrency } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import { MpesaTransactionRecord } from '../../utils/mpesa';
import {
  FIAT_REFERENCE_RATES,
  downloadCsv,
  formatDateTime,
  formatFiat,
  isSameLocalDay,
} from '../../utils/format';

interface P2PPerformanceReportProps {
  store: TradingStore;
  fiat: FiatCurrency;
  mpesaRecords: MpesaTransactionRecord[];
}

type ReportRange = 'TODAY' | '7D' | '30D' | 'ALL';

export const P2PPerformanceReport: React.FC<P2PPerformanceReportProps> = ({
  store,
  fiat,
  mpesaRecords,
}) => {
  const { p2pOrders, tradeHistory, hideBalances } = store;
  const [range, setRange] = useState<ReportRange>('ALL');
  const [copied, setCopied] = useState(false);

  const fiatMeta = FIAT_REFERENCE_RATES[fiat] ?? FIAT_REFERENCE_RATES.USD;
  const refRate = fiatMeta.rate > 0 ? fiatMeta.rate : 1;
  const kesRate = FIAT_REFERENCE_RATES.KES.rate > 0 ? FIAT_REFERENCE_RATES.KES.rate : 129.4;
  const displayFiatLabel = fiat === 'KES' ? 'KSh' : fiat;

  const isInRange = (ts: number): boolean => {
    if (range === 'ALL') return true;
    const now = Date.now();
    if (range === 'TODAY') return isSameLocalDay(ts, now);
    const days = range === '7D' ? 7 : 30;
    return now - ts <= days * 24 * 3600_000;
  };

  const report = useMemo(() => {
    const orders = p2pOrders.filter((o) => isInRange(o.createdAt));
    const completed = orders.filter((o) => o.status === 'COMPLETED');
    const cancelled = orders.filter((o) => o.status === 'CANCELLED');
    const disputed = orders.filter((o) => o.status === 'DISPUTED');
    const pending = orders.filter(
      (o) => o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_RELEASE'
    );

    const ledgerP2p = tradeHistory.filter(
      (t) => t.category === 'P2P' && isInRange(t.timestamp)
    );
    const rangeMpesa = mpesaRecords.filter((r) => isInRange(r.timestamp));

    const totalVolUsdt = completed.reduce((s, o) => s + o.cryptoAmount, 0);
    const totalVolFiat = completed.reduce((s, o) => {
      const r = (FIAT_REFERENCE_RATES[o.fiat] ?? FIAT_REFERENCE_RATES.USD).rate || 1;
      return s + (o.fiat === fiat ? o.fiatAmount : (o.fiatAmount / r) * refRate);
    }, 0);

    const grossSpreadUsdt = completed.reduce((s, o) => s + o.spreadProfitUsdt, 0);
    const mpesaFeesKes = rangeMpesa.reduce((s, r) => s + r.feeKes, 0);
    const mpesaFeesUsdt = mpesaFeesKes / kesRate;
    const netProfitUsdt = grossSpreadUsdt - mpesaFeesUsdt;
    const netProfitFiat = netProfitUsdt * refRate;
    const avgYieldPct = totalVolUsdt > 0 ? (netProfitUsdt / totalVolUsdt) * 100 : 0;
    const feeDragPct = grossSpreadUsdt > 0 ? (mpesaFeesUsdt / grossSpreadUsdt) * 100 : 0;

    const settledTimesMin = completed
      .filter((o) => o.settledAt && o.settledAt > o.createdAt)
      .map((o) => (o.settledAt! - o.createdAt) / 60_000);
    const avgSettleMin =
      settledTimesMin.length > 0
        ? settledTimesMin.reduce((a, b) => a + b, 0) / settledTimesMin.length
        : 0;

    const finished = completed.length + cancelled.length;
    const completionRate = finished > 0 ? (completed.length / finished) * 100 : 100;
    const disputeRate = orders.length > 0 ? (disputed.length / orders.length) * 100 : 0;

    // Buy vs Sell breakdown
    const buildSide = (side: 'BUY' | 'SELL') => {
      const list = completed.filter((o) => o.side === side);
      const usdt = list.reduce((s, o) => s + o.cryptoAmount, 0);
      const fiatSum = list.reduce((s, o) => s + (o.fiat === fiat ? o.fiatAmount : o.cryptoAmount * refRate), 0);
      const weightedRate = usdt > 0 ? fiatSum / usdt : 0;
      const spreadUsdt = list.reduce((s, o) => s + o.spreadProfitUsdt, 0);
      const edgeVsFxPct = weightedRate > 0 ? ((weightedRate - refRate) / refRate) * 100 : 0;
      return { count: list.length, usdt, fiatSum, weightedRate, spreadUsdt, edgeVsFxPct };
    };
    const buySide = buildSide('BUY');
    const sellSide = buildSide('SELL');

    // Payment rail profitability breakdown
    const railMap = new Map<
      string,
      { rail: string; orders: number; volumeUsdt: number; profitUsdt: number; avgTicket: number }
    >();
    for (const o of completed) {
      const cur = railMap.get(o.paymentMethod) ?? {
        rail: o.paymentMethod,
        orders: 0,
        volumeUsdt: 0,
        profitUsdt: 0,
        avgTicket: 0,
      };
      cur.orders += 1;
      cur.volumeUsdt += o.cryptoAmount;
      cur.profitUsdt += o.spreadProfitUsdt;
      railMap.set(o.paymentMethod, cur);
    }
    const railRows = Array.from(railMap.values())
      .map((r) => ({
        ...r,
        volumeUsdt: Math.round(r.volumeUsdt),
        profitUsdt: Number(r.profitUsdt.toFixed(2)),
        avgTicket: r.orders > 0 ? Math.round(r.volumeUsdt / r.orders) : 0,
      }))
      .sort((a, b) => b.profitUsdt - a.profitUsdt);

    // Order-by-order chronological equity & volume series
    const chrono = [...orders]
      .filter((o) => o.status === 'COMPLETED' || o.status === 'ESCROW_RELEASE')
      .sort((a, b) => a.createdAt - b.createdAt);
    let cumProfit = 0;
    const trendSeries = chrono.map((o) => {
      if (o.status === 'COMPLETED') cumProfit += o.spreadProfitUsdt;
      return {
        label: o.id.replace('P2P-', '#'),
        volumeUsdt: Math.round(o.cryptoAmount),
        orderPnl: Number(o.spreadProfitUsdt.toFixed(2)),
        cumPnl: Number(cumProfit.toFixed(2)),
        status: o.status,
      };
    });

    // Counterparty leaderboard
    const cpMap = new Map<
      string,
      {
        merchant: string;
        total: number;
        completed: number;
        disputed: number;
        volumeUsdt: number;
        spreadUsdt: number;
      }
    >();
    for (const o of orders) {
      const cur = cpMap.get(o.merchant) ?? {
        merchant: o.merchant,
        total: 0,
        completed: 0,
        disputed: 0,
        volumeUsdt: 0,
        spreadUsdt: 0,
      };
      cur.total += 1;
      if (o.status === 'COMPLETED') {
        cur.completed += 1;
        cur.volumeUsdt += o.cryptoAmount;
        cur.spreadUsdt += o.spreadProfitUsdt;
      }
      if (o.status === 'DISPUTED') cur.disputed += 1;
      cpMap.set(o.merchant, cur);
    }
    const counterparties = Array.from(cpMap.values())
      .map((c) => ({
        ...c,
        completionPct: c.total > 0 ? (c.completed / c.total) * 100 : 0,
        avgTicket: c.completed > 0 ? c.volumeUsdt / c.completed : 0,
      }))
      .sort((a, b) => b.volumeUsdt - a.volumeUsdt);

    // Deterministic plain-language insights
    const insights: string[] = [];
    if (railRows[0]) {
      insights.push(
        `Top earning rail: ${railRows[0].rail} generated +$${railRows[0].profitUsdt.toFixed(2)} USDT across ${railRows[0].orders} settled order${railRows[0].orders === 1 ? '' : 's'}.`
      );
    }
    if (mpesaFeesKes > 0) {
      insights.push(
        `M-Pesa tariff drag is KSh ${mpesaFeesKes.toLocaleString()} (${feeDragPct.toFixed(1)}% of gross spread). Batch larger cycles to protect net yield.`
      );
    } else {
      insights.push('Zero M-Pesa outflow tariffs recorded in this period.');
    }
    if (disputed.length > 0) {
      insights.push(
        `${disputed.length} disputed order${disputed.length === 1 ? '' : 's'} (${disputeRate.toFixed(1)}%) — resolve verification proof in Orders & Tracking.`
      );
    } else {
      insights.push('Zero active disputes in this period — merchant reputation metrics remain healthy.');
    }
    if (pending.length > 0) {
      const openUsdt = pending.reduce((s, o) => s + o.cryptoAmount, 0);
      insights.push(
        `${pending.length} active escrow order${pending.length === 1 ? '' : 's'} (${openUsdt.toLocaleString()} USDT) currently in flight.`
      );
    }

    return {
      ordersCount: orders.length,
      completedCount: completed.length,
      cancelledCount: cancelled.length,
      disputedCount: disputed.length,
      pendingCount: pending.length,
      ledgerP2pCount: ledgerP2p.length,
      totalVolUsdt,
      totalVolFiat,
      grossSpreadUsdt,
      mpesaFeesKes,
      mpesaFeesUsdt,
      netProfitUsdt,
      netProfitFiat,
      avgYieldPct,
      avgSettleMin,
      completionRate,
      disputeRate,
      buySide,
      sellSide,
      railRows,
      trendSeries,
      counterparties,
      insights,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p2pOrders, tradeHistory, mpesaRecords, range, fiat, refRate, kesRate]);

  const handleCopySummary = async () => {
    const lines = [
      `P2P PERFORMANCE REPORT (${range}) · ${displayFiatLabel}/USDT`,
      `Generated: ${formatDateTime(Date.now())}`,
      `Orders: ${report.completedCount} completed / ${report.ordersCount} total (${report.completionRate.toFixed(1)}% completion)`,
      `Settled Volume: ${report.totalVolUsdt.toLocaleString()} USDT (${formatFiat(report.totalVolFiat, fiat)})`,
      `Gross Spread Profit: +$${report.grossSpreadUsdt.toFixed(2)} USDT`,
      `M-Pesa Tariff Fees: KSh ${report.mpesaFeesKes.toLocaleString()} (-$${report.mpesaFeesUsdt.toFixed(2)} USDT)`,
      `Net Profit After Fees: ${report.netProfitUsdt >= 0 ? '+' : ''}$${report.netProfitUsdt.toFixed(2)} USDT (${formatFiat(report.netProfitFiat, fiat)})`,
      `Avg Net Yield: ${report.avgYieldPct.toFixed(2)}% (${Math.round(report.avgYieldPct * 100)} bps)`,
      `Avg Settlement Time: ${report.avgSettleMin > 0 ? `${report.avgSettleMin.toFixed(1)} min` : 'N/A'}`,
      `Disputes: ${report.disputedCount} (${report.disputeRate.toFixed(1)}%)`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors inside restricted frames
    }
  };

  const handleExportReportCsv = () => {
    downloadCsv(
      `p2p-performance-report-${range.toLowerCase()}.csv`,
      ['Section', 'Label', 'Orders', 'Volume (USDT)', 'Spread PnL (USDT)', 'Rate / Metric'],
      [
        ['Summary', `Net Profit (${range})`, report.completedCount, report.totalVolUsdt, report.netProfitUsdt.toFixed(2), `${report.avgYieldPct.toFixed(2)}% yield`],
        ['Summary', 'M-Pesa Fees (KSh)', mpesaRecords.length, 0, (-report.mpesaFeesUsdt).toFixed(2), `KSh ${report.mpesaFeesKes}`],
        ['Side', 'BUY USDT', report.buySide.count, report.buySide.usdt, report.buySide.spreadUsdt.toFixed(2), report.buySide.weightedRate.toFixed(2)],
        ['Side', 'SELL USDT', report.sellSide.count, report.sellSide.usdt, report.sellSide.spreadUsdt.toFixed(2), report.sellSide.weightedRate.toFixed(2)],
        ...report.railRows.map((r) => ['Rail', r.rail, r.orders, r.volumeUsdt, r.profitUsdt.toFixed(2), `Avg ${r.avgTicket} USDT`]),
        ...report.counterparties.map((c) => ['Counterparty', c.merchant, c.completed, Math.round(c.volumeUsdt), c.spreadUsdt.toFixed(2), `${c.completionPct.toFixed(0)}% complete`]),
      ]
    );
  };

  return (
    <div className="p-4 sm:p-5 space-y-5">
      {/* Header & Period Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#0ECB81]" />
            <span>P2P Merchant Performance Report ({displayFiatLabel} / USDT)</span>
          </h3>
          <p className="text-[11px] text-[#6E7785] mt-0.5">
            Consolidates escrow settlements, spread capture, counterparty reliability, and M-Pesa tariff costs
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-0.5 rounded-md bg-[#06070A] border border-white/[0.08] text-[11px]">
            {(
              [
                { id: 'TODAY', label: 'Today' },
                { id: '7D', label: '7D' },
                { id: '30D', label: '30D' },
                { id: 'ALL', label: 'All Time' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`px-2.5 py-1 rounded cursor-pointer whitespace-nowrap ${
                  range === opt.id
                    ? 'bg-[#143D2B] text-[#D1FAE5] font-medium'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              void handleCopySummary();
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] hover:bg-white/[0.06] text-xs text-[#CBD5E1] cursor-pointer whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#0ECB81]" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Summary'}
          </button>

          <button
            type="button"
            onClick={handleExportReportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A] text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Executive KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Settled Volume</div>
          <div className="text-sm font-semibold text-[#F8FAFC] mt-1">
            {hideBalances ? '••••••' : `${report.totalVolUsdt.toLocaleString()} USDT`}
          </div>
          <div className="text-[10px] text-[#6E7785]">
            {hideBalances ? '••••••' : formatFiat(report.totalVolFiat, fiat)}
          </div>
        </div>
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Gross Spread PnL</div>
          <div className="text-sm font-semibold text-[#0ECB81] mt-1">
            {hideBalances
              ? '••••••'
              : `${report.grossSpreadUsdt >= 0 ? '+' : ''}$${report.grossSpreadUsdt.toFixed(2)}`}
          </div>
          <div className="text-[10px] text-[#6E7785]">{report.completedCount} completed</div>
        </div>
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">M-Pesa Fees</div>
          <div className="text-sm font-semibold text-[#F0B90B] mt-1">
            {hideBalances ? '••••••' : `KSh ${report.mpesaFeesKes.toLocaleString()}`}
          </div>
          <div className="text-[10px] text-[#6E7785]">
            -${report.mpesaFeesUsdt.toFixed(2)} USDT
          </div>
        </div>
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Net Profit</div>
          <div
            className={`text-sm font-semibold mt-1 ${
              report.netProfitUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {hideBalances
              ? '••••••'
              : `${report.netProfitUsdt >= 0 ? '+' : ''}$${report.netProfitUsdt.toFixed(2)}`}
          </div>
          <div className="text-[10px] text-[#6E7785]">
            {hideBalances ? '••••••' : formatFiat(report.netProfitFiat, fiat)}
          </div>
        </div>
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Avg Net Yield</div>
          <div className="text-sm font-semibold text-[#38BDF8] mt-1">
            {report.avgYieldPct.toFixed(2)}%
          </div>
          <div className="text-[10px] text-[#6E7785]">
            {Math.round(report.avgYieldPct * 100)} bps / cycle
          </div>
        </div>
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Completion / Speed</div>
          <div className="text-sm font-semibold text-[#EAECEF] mt-1">
            {report.completionRate.toFixed(1)}%
          </div>
          <div className="text-[10px] text-[#6E7785]">
            {report.avgSettleMin > 0 ? `~${report.avgSettleMin.toFixed(1)}m settle` : `${report.disputeRate.toFixed(0)}% dispute`}
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#F8FAFC]">Order Volume &amp; Cumulative Spread Profit</span>
            <span className="font-mono text-[10.5px] text-[#848E9C]">
              Bars: USDT · Line: Cum. PnL ($)
            </span>
          </div>
          {report.trendSeries.length === 0 ? (
            <div className="h-[215px] flex items-center justify-center text-xs text-[#6E7785]">
              Complete P2P orders in this range to plot profit progression.
            </div>
          ) : (
            <div className="h-[215px] w-full">
              <ResponsiveContainer width="100%" height={215} minWidth={0}>
                <ComposedChart data={report.trendSeries} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.04)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#848E9C', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="vol"
                    tick={{ fill: '#6E7785', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => `${v >= 1000 ? `${(v / 1000).toFixed(1)}K` : v}`}
                  />
                  <YAxis
                    yAxisId="pnl"
                    orientation="right"
                    tick={{ fill: '#0ECB81', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => `$${v}`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F131B',
                      borderColor: 'rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '11px',
                      fontFamily: 'JetBrains Mono',
                    }}
                  />
                  <Bar
                    yAxisId="vol"
                    dataKey="volumeUsdt"
                    name="Volume (USDT)"
                    radius={[3, 3, 0, 0]}
                    barSize={26}
                    isAnimationActive={false}
                  >
                    {report.trendSeries.map((pt, i) => (
                      <Cell
                        key={i}
                        fill={pt.status === 'COMPLETED' ? '#38BDF8' : '#F0B90B'}
                        fillOpacity={pt.status === 'COMPLETED' ? 0.55 : 0.35}
                      />
                    ))}
                  </Bar>
                  <Line
                    yAxisId="pnl"
                    type="monotone"
                    dataKey="cumPnl"
                    name="Cum. Spread ($)"
                    stroke="#0ECB81"
                    strokeWidth={2}
                    dot={{ r: 3, fill: '#0ECB81' }}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="xl:col-span-5 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#F8FAFC]">Spread Profit by Payment Rail</span>
            <span className="font-mono text-[10.5px] text-[#0ECB81]">USDT</span>
          </div>
          {report.railRows.length === 0 ? (
            <div className="h-[215px] flex items-center justify-center text-xs text-[#6E7785]">
              No settled payment rail data yet.
            </div>
          ) : (
            <div className="h-[215px] w-full">
              <ResponsiveContainer width="100%" height={215} minWidth={0}>
                <BarChart
                  data={report.railRows}
                  layout="vertical"
                  margin={{ top: 6, right: 18, left: 6, bottom: 0 }}
                >
                  <CartesianGrid stroke="rgba(255,255,255,0.04)" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fill: '#6E7785', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    tickFormatter={(v: number) => `$${v}`}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="rail"
                    width={86}
                    tick={{ fill: '#CBD5E1', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                    contentStyle={{
                      backgroundColor: '#0F131B',
                      borderColor: 'rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '11px',
                      fontFamily: 'JetBrains Mono',
                    }}
                    formatter={(val: unknown) => [`$${Number(val).toFixed(2)} USDT`, 'Spread PnL']}
                  />
                  <Bar
                    dataKey="profitUsdt"
                    fill="#0ECB81"
                    fillOpacity={0.85}
                    radius={[2, 2, 2, 2]}
                    barSize={18}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Buy vs Sell Breakdown + Counterparty Performance */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-5 border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.07]">
            <h4 className="text-xs font-semibold text-[#F8FAFC]">Buy vs Sell Side Breakdown</h4>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono tabular-nums">
              <thead>
                <tr className="border-b border-white/[0.06] text-[#6E7785] text-left font-sans">
                  <th className="py-2 px-3.5 font-medium">Side</th>
                  <th className="py-2 px-2.5 font-medium text-right">Orders</th>
                  <th className="py-2 px-2.5 font-medium text-right">Volume</th>
                  <th className="py-2 px-2.5 font-medium text-right">Avg Rate</th>
                  <th className="py-2 px-3.5 font-medium text-right">Spread PnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {(
                  [
                    { label: 'BUY', color: 'text-[#0ECB81]', data: report.buySide },
                    { label: 'SELL', color: 'text-[#F6465D]', data: report.sellSide },
                  ] as const
                ).map((row) => (
                  <tr key={row.label}>
                    <td className={`py-3 px-3.5 font-sans font-semibold ${row.color}`}>
                      {row.label} USDT
                    </td>
                    <td className="py-3 px-2.5 text-right text-[#CBD5E1]">{row.data.count}</td>
                    <td className="py-3 px-2.5 text-right text-[#EAECEF]">
                      {row.data.usdt.toLocaleString()}
                    </td>
                    <td className="py-3 px-2.5 text-right text-[#CBD5E1]">
                      {row.data.weightedRate > 0 ? formatFiat(row.data.weightedRate, fiat) : '—'}
                    </td>
                    <td className="py-3 px-3.5 text-right text-[#0ECB81] font-medium">
                      +${row.data.spreadUsdt.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="p-4 border-t border-white/[0.07] space-y-1.5">
            <div className="text-[11px] font-semibold text-[#EAECEF]">Desk Report Takeaways</div>
            {report.insights.map((line, i) => (
              <p key={i} className="text-[11px] text-[#9DA7B5] leading-relaxed">
                • {line}
              </p>
            ))}
          </div>
        </div>

        <div className="xl:col-span-7 border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between">
            <h4 className="text-xs font-semibold text-[#F8FAFC]">Counterparty Performance</h4>
            <span className="text-[10.5px] font-mono text-[#6E7785]">
              {report.counterparties.length} merchants
            </span>
          </div>
          {report.counterparties.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#6E7785]">
              No counterparty activity in the selected window.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[#6E7785] text-left font-sans">
                    <th className="py-2 px-4 font-medium">Advertiser</th>
                    <th className="py-2 px-3 font-medium text-right">Completed</th>
                    <th className="py-2 px-3 font-medium text-right">Reliability</th>
                    <th className="py-2 px-3 font-medium text-right">Volume (USDT)</th>
                    <th className="py-2 px-3 font-medium text-right">Avg Ticket</th>
                    <th className="py-2 px-4 font-medium text-right">Spread Earned</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {report.counterparties.map((cp) => (
                    <tr key={cp.merchant} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-4 font-sans font-medium text-[#F8FAFC]">
                        {cp.merchant}
                        {cp.disputed > 0 && (
                          <span className="ml-1.5 text-[10px] text-[#F6465D]">
                            ({cp.disputed} dispute)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#CBD5E1]">
                        {cp.completed}/{cp.total}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right ${
                          cp.completionPct >= 90
                            ? 'text-[#0ECB81]'
                            : cp.completionPct >= 60
                              ? 'text-[#F0B90B]'
                              : 'text-[#F6465D]'
                        }`}
                      >
                        {cp.completionPct.toFixed(0)}%
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                        {cp.volumeUsdt.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#848E9C]">
                        {cp.avgTicket > 0 ? Math.round(cp.avgTicket).toLocaleString() : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right text-[#0ECB81] font-medium">
                        +${cp.spreadUsdt.toFixed(2)}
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
