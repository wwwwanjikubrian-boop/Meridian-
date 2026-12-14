import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  ArrowUpRight,
  Download,
  Layers,
  Search,
  Wallet,
  XCircle,
} from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { DisplayCurrency, ModuleId } from '../../types/trading';
import {
  AllocationSlice,
  HoldingMarketKind,
  UnifiedHoldingRow,
  formatDualMoney,
  formatNativeQuote,
} from '../../utils/portfolioEngine';
import { downloadCsv, formatPct } from '../../utils/format';

interface HoldingsOverviewPanelProps {
  rows: UnifiedHoldingRow[];
  allocations: AllocationSlice[];
  totalEquityUsdt: number;
  totalNotionalExposureUsdt: number;
  totalCostBasisUsdt: number;
  totalUnrealizedUsdt: number;
  displayCurrency: DisplayCurrency;
  kesRate: number;
  hideBalances: boolean;
  useBinanceEquity: boolean;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
  onCloseFuturesPosition: (positionId: string) => void;
}

const MARKET_FILTERS: Array<{ id: 'ALL' | HoldingMarketKind; label: string }> = [
  { id: 'ALL', label: 'All Markets' },
  { id: 'CASH', label: 'Cash' },
  { id: 'SPOT', label: 'Spot' },
  { id: 'FUTURES', label: 'Futures' },
  { id: 'US_STOCK', label: 'US Stocks' },
  { id: 'ETF', label: 'ETFs' },
  { id: 'NSE', label: 'NSE Kenya' },
  { id: 'P2P_ESCROW', label: 'P2P Escrow' },
];

type SortKey =
  | 'marketValueUsdt'
  | 'weightPct'
  | 'unrealizedPnlUsdt'
  | 'unrealizedPct'
  | 'dayChangePct'
  | 'symbol';

function marketBadgeCls(m: HoldingMarketKind): string {
  switch (m) {
    case 'CASH':
      return 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30';
    case 'SPOT':
      return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30';
    case 'FUTURES':
      return 'bg-[#A78BFA]/15 text-[#C4B5FD] border-[#A78BFA]/30';
    case 'US_STOCK':
      return 'bg-[#60A5FA]/12 text-[#93C5FD] border-[#60A5FA]/25';
    case 'ETF':
      return 'bg-[#FBBF24]/12 text-[#FDE68A] border-[#FBBF24]/25';
    case 'NSE':
      return 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30';
    case 'P2P_ESCROW':
      return 'bg-[#FB923C]/15 text-[#FDBA74] border-[#FB923C]/30';
  }
}

export const HoldingsOverviewPanel: React.FC<HoldingsOverviewPanelProps> = ({
  rows,
  allocations,
  totalEquityUsdt,
  totalNotionalExposureUsdt,
  totalCostBasisUsdt,
  totalUnrealizedUsdt,
  displayCurrency,
  kesRate,
  hideBalances,
  useBinanceEquity,
  onJumpToModule,
  onCloseFuturesPosition,
}) => {
  const [marketFilter, setMarketFilter] = useState<'ALL' | HoldingMarketKind>('ALL');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('marketValueUsdt');
  const [sortAsc, setSortAsc] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = rows.filter((r) => {
      if (marketFilter !== 'ALL' && r.market !== marketFilter) return false;
      if (
        q &&
        !r.symbol.toLowerCase().includes(q) &&
        !r.name.toLowerCase().includes(q) &&
        !r.marketLabel.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return [...base].sort((a, b) => {
      const diff =
        sortKey === 'symbol'
          ? a.symbol.localeCompare(b.symbol)
          : a[sortKey] - b[sortKey];
      return sortAsc ? diff : -diff;
    });
  }, [rows, marketFilter, search, sortKey, sortAsc]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(key === 'symbol');
    }
  };

  const leverageRatio =
    totalEquityUsdt > 0 ? totalNotionalExposureUsdt / totalEquityUsdt : 1;
  const totalUplPct =
    totalCostBasisUsdt > 0 ? (totalUnrealizedUsdt / totalCostBasisUsdt) * 100 : 0;

  const eqFmt = formatDualMoney(totalEquityUsdt, kesRate, displayCurrency, {
    hide: hideBalances,
  });
  const expFmt = formatDualMoney(totalNotionalExposureUsdt, kesRate, displayCurrency, {
    hide: hideBalances,
    compact: true,
  });
  const costFmt = formatDualMoney(totalCostBasisUsdt, kesRate, displayCurrency, {
    hide: hideBalances,
    compact: true,
  });
  const uplFmt = formatDualMoney(totalUnrealizedUsdt, kesRate, displayCurrency, {
    signed: true,
    hide: hideBalances,
  });

  const handleExportCsv = () => {
    downloadCsv(
      `portfolio-holdings-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Symbol',
        'Name',
        'Market',
        'Quantity',
        'Unit',
        'Native Currency',
        'Avg Entry',
        'Mark Price',
        'Cost Basis (USDT)',
        'Value (USDT)',
        `Value (KES @ ${kesRate.toFixed(2)})`,
        'Notional Exposure (USDT)',
        'Unrealized PnL (USDT)',
        'Unrealized PnL (KES)',
        'ROI %',
        '24h %',
        'Weight %',
        'Fees Paid (USDT)',
      ],
      filtered.map((r) => [
        r.symbol,
        r.name,
        r.marketLabel,
        r.quantity,
        r.qtyUnit,
        r.nativeCurrency,
        r.nativeEntry.toFixed(r.decimals),
        r.nativeMark.toFixed(r.decimals),
        r.costBasisUsdt.toFixed(2),
        r.marketValueUsdt.toFixed(2),
        (r.marketValueUsdt * kesRate).toFixed(2),
        r.notionalUsdt.toFixed(2),
        r.unrealizedPnlUsdt.toFixed(2),
        (r.unrealizedPnlUsdt * kesRate).toFixed(2),
        r.unrealizedPct.toFixed(2),
        r.dayChangePct.toFixed(2),
        r.weightPct.toFixed(2),
        r.feesPaidUsdt.toFixed(2),
      ])
    );
  };

  return (
    <div className="space-y-4">
      {/* Allocation Donut + Capital Distribution */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div>
              <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                <Wallet className="w-4 h-4 text-[#F0B90B]" />
                Asset Class Allocation
              </h3>
              <p className="text-[11px] text-[#9DA7B5]">
                {useBinanceEquity
                  ? 'Live synced Binance Spot & Futures wallet equity'
                  : 'Unified exposure across Cash, Crypto, Futures, US Equities, NSE & P2P'}
              </p>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-[#9DA7B5]">
              {rows.length} lines
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
            <div className="sm:col-span-6 w-full" style={{ height: 196 }}>
              <ResponsiveContainer width="100%" height={196}>
                <PieChart>
                  <Pie
                    data={allocations}
                    dataKey="valueUsdt"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={80}
                    paddingAngle={2}
                    stroke="#06070A"
                    strokeWidth={2}
                    isAnimationActive={false}
                  >
                    {allocations.map((slice) => (
                      <Cell key={slice.key} fill={slice.color} />
                    ))}
                  </Pie>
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
                      const d = formatDualMoney(num, kesRate, displayCurrency, {
                        hide: hideBalances,
                      });
                      return [`${d.primary} (${d.secondary})`, String(name ?? '')];
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>

            <div className="sm:col-span-6 space-y-2 text-xs font-mono tabular-nums">
              {allocations.map((slice) => {
                const dual = formatDualMoney(slice.valueUsdt, kesRate, displayCurrency, {
                  hide: hideBalances,
                  compact: true,
                });
                const isSelected = marketFilter === slice.key;
                return (
                  <button
                    key={slice.key}
                    type="button"
                    onClick={() =>
                      setMarketFilter((cur) => (cur === slice.key ? 'ALL' : slice.key))
                    }
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border text-left transition-colors ${
                      isSelected
                        ? 'bg-white/[0.08] border-[#F0B90B]/50'
                        : 'bg-[#06070A] border-white/[0.05] hover:border-white/[0.14]'
                    }`}
                  >
                    <span className="flex items-center gap-2 font-sans text-[#CBD5E1] min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: slice.color }}
                      />
                      <span className="truncate text-[11px]">{slice.name}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="text-[#F8FAFC] text-[11px] font-semibold">
                        {slice.pct.toFixed(1)}%
                      </span>
                      <span className="block text-[9px] text-[#64748B]">{dual.primary}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Summary Exposure Metrics & Stacked Bar */}
        <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#38BDF8]" />
                Cross-Market Portfolio Valuation &amp; Leverage
              </h3>
              <p className="text-[11px] text-[#9DA7B5]">
                Every position marked-to-market live in both USDT and KSh (@ {kesRate.toFixed(2)}).
              </p>
            </div>
            <span className="px-2 py-1 rounded-md bg-[#06070A] border border-white/[0.08] text-[11px] font-mono tabular-nums text-[#F0B90B]">
              Gross Leverage {leverageRatio.toFixed(2)}x
            </span>
          </div>

          {/* Stacked Capital Bar */}
          <div className="space-y-1.5">
            <div className="h-3 w-full rounded-sm overflow-hidden bg-[#06070A] flex border border-white/[0.06]">
              {allocations.map((a) => (
                <button
                  key={a.key}
                  type="button"
                  title={`${a.name}: ${a.pct.toFixed(1)}%`}
                  onClick={() => setMarketFilter((cur) => (cur === a.key ? 'ALL' : a.key))}
                  style={{ width: `${Math.max(1.5, a.pct)}%`, backgroundColor: a.color }}
                  className="h-full hover:opacity-85 transition-opacity"
                />
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between text-[10px] text-[#64748B]">
              <span>Click any bar segment to filter holdings below</span>
              {marketFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setMarketFilter('ALL')}
                  className="text-[#F0B90B] hover:underline"
                >
                  Clear market filter
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
            <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3">
              <div className="text-[10px] font-sans text-[#9DA7B5]">Net Equity</div>
              <div className="text-sm font-bold text-[#F8FAFC] mt-1">{eqFmt.primary}</div>
              <div className="text-[10px] text-[#64748B] mt-0.5">{eqFmt.secondary}</div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3">
              <div className="text-[10px] font-sans text-[#9DA7B5]">Cost Basis</div>
              <div className="text-sm font-bold text-[#CBD5E1] mt-1">{costFmt.primary}</div>
              <div className="text-[10px] text-[#64748B] mt-0.5">{costFmt.secondary}</div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3">
              <div className="text-[10px] font-sans text-[#9DA7B5]">Notional Exposure</div>
              <div className="text-sm font-bold text-[#A78BFA] mt-1">{expFmt.primary}</div>
              <div className="text-[10px] text-[#64748B] mt-0.5">{expFmt.secondary}</div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3">
              <div className="text-[10px] font-sans text-[#9DA7B5]">Open Unrealized</div>
              <div
                className={`text-sm font-bold mt-1 ${
                  totalUnrealizedUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {uplFmt.primary}
              </div>
              <div className="text-[10px] text-[#64748B] mt-0.5">
                {formatPct(totalUplPct)} · {uplFmt.secondary}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
        <div className="p-3.5 border-b border-white/[0.07] flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
            {MARKET_FILTERS.map((opt) => {
              const count =
                opt.id === 'ALL'
                  ? rows.length
                  : rows.filter((r) => r.market === opt.id).length;
              const active = marketFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMarketFilter(opt.id)}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40'
                      : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.07] hover:text-[#F8FAFC]'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className="text-[10px] font-mono opacity-75">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-52">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search symbol or desk..."
                className="w-full pl-8 pr-3 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#F0B90B]/50"
              />
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#CBD5E1] hover:text-[#F8FAFC] hover:border-[#F0B90B]/40 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-[#F0B90B]" />
              <span className="hidden sm:inline">Export CSV</span>
            </button>
          </div>
        </div>

        {/* Unified Cross-Market Holdings Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[1020px]">
            <thead>
              <tr className="border-b border-white/[0.07] bg-[#06070A] text-[11px] font-medium text-[#9DA7B5] uppercase tracking-wider">
                <th className="py-2.5 px-3.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('symbol')}
                    className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                  >
                    Asset / Market <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">Quantity</th>
                <th className="py-2.5 px-3 text-right">Avg Entry / Mark</th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('marketValueUsdt')}
                    className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                  >
                    Value (USDT / KSh) <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('unrealizedPnlUsdt')}
                    className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                  >
                    Unrealized P/L <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('dayChangePct')}
                    className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                  >
                    24h % <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('weightPct')}
                    className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                  >
                    Weight <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
              {filtered.map((row) => {
                const valDual = formatDualMoney(
                  row.marketValueUsdt,
                  kesRate,
                  displayCurrency,
                  { hide: hideBalances }
                );
                const uplDual = formatDualMoney(
                  row.unrealizedPnlUsdt,
                  kesRate,
                  displayCurrency,
                  { signed: true, hide: hideBalances }
                );
                const isPos = row.unrealizedPnlUsdt >= 0;
                const qtyDecimals =
                  row.market === 'US_STOCK' || row.market === 'ETF' || row.market === 'NSE'
                    ? row.quantity % 1 === 0
                      ? 0
                      : 2
                    : row.market === 'CASH'
                      ? 2
                      : row.quantity < 1
                        ? 4
                        : row.quantity < 100
                          ? 3
                          : 2;

                return (
                  <tr key={row.id} className="hover:bg-white/[0.025] transition-colors">
                    <td className="py-3 px-3.5 font-sans">
                      <div className="flex items-start gap-2">
                        <span
                          className={`mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase border shrink-0 ${marketBadgeCls(
                            row.market
                          )}`}
                        >
                          {row.marketLabel}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-[#F8FAFC]">
                              {row.symbol}
                            </span>
                            {row.side && (
                              <span
                                className={`px-1 py-0.5 rounded text-[9px] font-bold ${
                                  row.side === 'LONG'
                                    ? 'bg-[#0ECB81]/15 text-[#0ECB81]'
                                    : 'bg-[#F6465D]/15 text-[#F6465D]'
                                }`}
                              >
                                {row.side} {row.leverage}x
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#64748B] truncate max-w-[210px]">
                            {row.subtitle}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right text-[#E2E8F0]">
                      {hideBalances
                        ? '••••'
                        : `${row.quantity.toLocaleString('en-US', {
                            minimumFractionDigits: qtyDecimals,
                            maximumFractionDigits: qtyDecimals,
                          })} ${row.qtyUnit}`}
                      {row.market === 'FUTURES' && row.liquidationPrice && (
                        <div className="text-[10px] text-[#F0B90B]">
                          Liq ${row.liquidationPrice.toLocaleString('en-US', {
                            maximumFractionDigits: row.decimals,
                          })}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 text-right">
                      <div className="text-[#F8FAFC]">
                        {formatNativeQuote(row.nativeMark, row.nativeCurrency, row.decimals)}
                      </div>
                      <div className="text-[10px] text-[#64748B]">
                        Avg {formatNativeQuote(row.nativeEntry, row.nativeCurrency, row.decimals)}
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right">
                      <div className="font-semibold text-[#F8FAFC]">{valDual.primary}</div>
                      <div className="text-[10px] text-[#848E9C]">{valDual.secondary}</div>
                    </td>

                    <td className="py-3 px-3 text-right">
                      {row.market === 'CASH' ? (
                        <span className="text-[#64748B]">—</span>
                      ) : (
                        <>
                          <div
                            className={`font-semibold ${
                              isPos ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                            }`}
                          >
                            {uplDual.primary}
                          </div>
                          <div
                            className={`text-[10px] ${
                              isPos ? 'text-[#0ECB81]/80' : 'text-[#F6465D]/80'
                            }`}
                          >
                            {formatPct(row.unrealizedPct)} · {uplDual.secondary}
                          </div>
                        </>
                      )}
                    </td>

                    <td
                      className={`py-3 px-3 text-right font-medium ${
                        row.market === 'CASH' || row.market === 'P2P_ESCROW'
                          ? 'text-[#64748B]'
                          : row.dayChangePct >= 0
                            ? 'text-[#0ECB81]'
                            : 'text-[#F6465D]'
                      }`}
                    >
                      {row.market === 'CASH' || row.market === 'P2P_ESCROW'
                        ? '0.00%'
                        : formatPct(row.dayChangePct)}
                    </td>

                    <td className="py-3 px-3">
                      <div className="w-24 space-y-1">
                        <div className="text-[11px] text-[#CBD5E1]">
                          {row.weightPct.toFixed(1)}%
                        </div>
                        <div className="h-1.5 w-full rounded-sm bg-[#06070A] overflow-hidden">
                          <div
                            className="h-full bg-[#F0B90B]"
                            style={{ width: `${Math.min(100, Math.max(2, row.weightPct))}%` }}
                          />
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-3.5 text-right font-sans">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onJumpToModule(
                              row.jumpModule,
                              row.market === 'CASH' || row.market === 'P2P_ESCROW'
                                ? undefined
                                : row.symbol
                            )
                          }
                          className="inline-flex items-center gap-0.5 px-2 py-1 rounded text-[11px] font-medium bg-white/[0.05] text-[#E2E8F0] border border-white/[0.09] hover:border-[#F0B90B]/40 transition-colors"
                        >
                          Trade <ArrowUpRight className="w-3 h-3" />
                        </button>
                        {row.positionId && (
                          <button
                            type="button"
                            onClick={() => onCloseFuturesPosition(row.positionId!)}
                            title="Close open futures position at market"
                            className="inline-flex items-center gap-0.5 px-2 py-1 rounded text-[11px] font-medium bg-[#F6465D]/12 text-[#F6465D] border border-[#F6465D]/30 hover:bg-[#F6465D]/20 transition-colors"
                          >
                            <XCircle className="w-3 h-3" /> Close
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center font-sans text-xs text-[#64748B]">
                    No holdings match your filter criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
