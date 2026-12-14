import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Download,
  Plus,
  Receipt,
  Search,
  Trash2,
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
import { DisplayCurrency, ModuleId } from '../../types/trading';
import {
  CustomFeeEntry,
  FEE_CATEGORY_META,
  FeeAnalyticsSummary,
  FeeCategoryKind,
  PnlAnalyticsSummary,
  formatDualMoney,
  formatKesVal,
  formatUsdtVal,
} from '../../utils/portfolioEngine';
import { downloadCsv, formatDateTime, safeIsoDate } from '../../utils/format';

interface PnlFeesPanelsProps {
  view: 'pnl' | 'fees';
  pnlScope: 'today' | 'all';
  onChangePnlScope: (scope: 'today' | 'all') => void;
  pnlSummary: PnlAnalyticsSummary;
  feeSummary: FeeAnalyticsSummary;
  displayCurrency: DisplayCurrency;
  kesRate: number;
  hideBalances: boolean;
  onAddCustomFee: (entry: Omit<CustomFeeEntry, 'id' | 'timestamp'>) => void;
  onDeleteCustomFee: (id: string) => void;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

const FEE_CATEGORIES: FeeCategoryKind[] = [
  'COMMISSION',
  'FUNDING',
  'MPESA',
  'WITHDRAWAL',
  'STATUTORY',
  'PLATFORM',
  'OTHER',
];

const CUSTOM_MARKETS: CustomFeeEntry['market'][] = [
  'FUTURES',
  'SPOT',
  'STOCKS',
  'NSE',
  'P2P',
  'GENERAL',
];

export const PnlFeesPanels: React.FC<PnlFeesPanelsProps> = ({
  view,
  pnlScope,
  onChangePnlScope,
  pnlSummary,
  feeSummary,
  displayCurrency,
  kesRate,
  hideBalances,
  onAddCustomFee,
  onDeleteCustomFee,
  onJumpToModule,
}) => {
  // P/L attribution filter
  const [assetSearch, setAssetSearch] = useState('');

  // Fee ledger filter & custom fee form
  const [feeCatFilter, setFeeCatFilter] = useState<'ALL' | FeeCategoryKind>('ALL');
  const [feeSearch, setFeeSearch] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newCat, setNewCat] = useState<FeeCategoryKind>('WITHDRAWAL');
  const [newMarket, setNewMarket] = useState<CustomFeeEntry['market']>('GENERAL');
  const [newSymbol, setNewSymbol] = useState('USDT');
  const [newCurrency, setNewCurrency] = useState<'USDT' | 'KES'>('KES');
  const [newAmount, setNewAmount] = useState('');
  const [newNote, setNewNote] = useState('');

  const filteredAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    if (!q) return pnlSummary.byAsset;
    return pnlSummary.byAsset.filter(
      (a) => a.symbol.toLowerCase().includes(q) || a.market.toLowerCase().includes(q)
    );
  }, [pnlSummary.byAsset, assetSearch]);

  const marketChartData = useMemo(() => {
    const mult = displayCurrency === 'KES' ? kesRate : 1;
    return pnlSummary.byMarket.map((m) => ({
      label: m.label,
      realized: Number((m.netRealizedUsdt * mult).toFixed(displayCurrency === 'KES' ? 0 : 2)),
      unrealized: Number((m.unrealizedUsdt * mult).toFixed(displayCurrency === 'KES' ? 0 : 2)),
      realizedUsdt: m.netRealizedUsdt,
      unrealizedUsdt: m.unrealizedUsdt,
      feesUsdt: m.feesUsdt,
    }));
  }, [pnlSummary.byMarket, displayCurrency, kesRate]);

  const curveChartData = useMemo(() => {
    const mult = displayCurrency === 'KES' ? kesRate : 1;
    return pnlSummary.curve.map((pt) => ({
      ...pt,
      dispGross: Number((pt.grossCum * mult).toFixed(displayCurrency === 'KES' ? 0 : 2)),
      dispNet: Number((pt.netCum * mult).toFixed(displayCurrency === 'KES' ? 0 : 2)),
      dispFee: Number((pt.feeCum * mult).toFixed(displayCurrency === 'KES' ? 0 : 2)),
    }));
  }, [pnlSummary.curve, displayCurrency, kesRate]);

  const filteredFees = useMemo(() => {
    const q = feeSearch.trim().toLowerCase();
    return feeSummary.rows.filter((r) => {
      if (feeCatFilter !== 'ALL' && r.category !== feeCatFilter) return false;
      if (
        q &&
        !r.symbol.toLowerCase().includes(q) &&
        !r.note.toLowerCase().includes(q) &&
        !r.categoryLabel.toLowerCase().includes(q) &&
        !r.market.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [feeSummary.rows, feeCatFilter, feeSearch]);

  const feeChartData = useMemo(() => {
    const mult = displayCurrency === 'KES' ? kesRate : 1;
    return feeSummary.breakdown.map((s) => ({
      category: s.category,
      label: s.label.replace('Trading ', '').replace('Network / ', ''),
      fullLabel: s.label,
      value: Number((s.amountUsdt * mult).toFixed(displayCurrency === 'KES' ? 0 : 2)),
      amountUsdt: s.amountUsdt,
      pct: s.pct,
      color: s.color,
    }));
  }, [feeSummary.breakdown, displayCurrency, kesRate]);

  const handleExportPnlCsv = () => {
    downloadCsv(
      `portfolio-pnl-${pnlScope}-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Symbol',
        'Market',
        'Trades',
        'Wins',
        'Losses',
        'Volume (USDT)',
        'Gross Realized (USDT)',
        'Fees (USDT)',
        'Net Realized (USDT)',
        'Unrealized (USDT)',
        'Combined Total P/L (USDT)',
        `Combined Total P/L (KES @ ${kesRate.toFixed(2)})`,
        'Open Position',
      ],
      filteredAssets.map((a) => [
        a.symbol,
        a.market,
        a.tradeCount,
        a.wins,
        a.losses,
        a.volumeUsdt.toFixed(2),
        a.grossRealizedUsdt.toFixed(2),
        a.feesUsdt.toFixed(2),
        a.netRealizedUsdt.toFixed(2),
        a.unrealizedUsdt.toFixed(2),
        a.totalPnlUsdt.toFixed(2),
        (a.totalPnlUsdt * kesRate).toFixed(2),
        a.isOpen ? 'YES' : 'NO',
      ])
    );
  };

  const handleExportFeesCsv = () => {
    downloadCsv(
      `portfolio-fees-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Timestamp',
        'Source',
        'Category',
        'Market',
        'Symbol',
        'Native Amount',
        'Amount (USDT)',
        `Amount (KES @ ${kesRate.toFixed(2)})`,
        'Notional (USDT)',
        'Rate (bps)',
        'Note',
      ],
      filteredFees.map((r) => [
        safeIsoDate(r.timestamp),
        r.source,
        r.categoryLabel,
        r.market,
        r.symbol,
        r.nativeLabel,
        r.amountUsdt.toFixed(4),
        r.amountKes.toFixed(2),
        r.notionalUsdt !== undefined ? r.notionalUsdt.toFixed(2) : '',
        r.rateBps !== undefined ? r.rateBps.toFixed(2) : '',
        r.note,
      ])
    );
  };

  const handleSubmitFee = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseFloat(newAmount);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    onAddCustomFee({
      category: newCat,
      market: newMarket,
      symbol: newSymbol.trim().toUpperCase() || 'ACCT',
      inputCurrency: newCurrency,
      inputAmount: parsed,
      note: newNote.trim() || `${FEE_CATEGORY_META[newCat].label} expense`,
    });
    setNewAmount('');
    setNewNote('');
    setShowAddForm(false);
  };

  // =========================================================================
  // VIEW 1: REALIZED & UNREALIZED P/L ANALYTICS
  // =========================================================================
  if (view === 'pnl') {
    const grossFmt = formatDualMoney(pnlSummary.grossRealizedUsdt, kesRate, displayCurrency, {
      signed: true,
      hide: hideBalances,
    });
    const feeFmt = formatDualMoney(-pnlSummary.realizedFeesUsdt, kesRate, displayCurrency, {
      signed: true,
      hide: hideBalances,
    });
    const netRealFmt = formatDualMoney(pnlSummary.netRealizedUsdt, kesRate, displayCurrency, {
      signed: true,
      hide: hideBalances,
    });
    const unrFmt = formatDualMoney(pnlSummary.unrealizedUsdt, kesRate, displayCurrency, {
      signed: true,
      hide: hideBalances,
    });
    const combinedFmt = formatDualMoney(pnlSummary.combinedNetPnlUsdt, kesRate, displayCurrency, {
      signed: true,
      hide: hideBalances,
    });

    return (
      <div className="space-y-4">
        {/* Scope Header + P/L Waterfall Bridge */}
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[#0ECB81]" />
                Realized &amp; Unrealized Profit / Loss Bridge
              </h3>
              <p className="text-[11px] text-[#9DA7B5] mt-0.5">
                Exact reconciliation from gross settled trades, minus trading fees, plus live mark-to-market positions.
              </p>
            </div>
            <div className="inline-flex rounded-md border border-white/[0.08] bg-[#06070A] p-0.5">
              <button
                type="button"
                onClick={() => onChangePnlScope('today')}
                className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                  pnlScope === 'today'
                    ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                    : 'text-[#9DA7B5] hover:text-[#F8FAFC]'
                }`}
              >
                Today (24h)
              </button>
              <button
                type="button"
                onClick={() => onChangePnlScope('all')}
                className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                  pnlScope === 'all'
                    ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                    : 'text-[#9DA7B5] hover:text-[#F8FAFC]'
                }`}
              >
                All-Time Ledger
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 font-mono tabular-nums">
            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
              <div className="text-[10px] font-sans text-[#9DA7B5]">1. Gross Realized</div>
              <div
                className={`text-sm font-bold mt-1 ${
                  pnlSummary.grossRealizedUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {grossFmt.primary}
              </div>
              <div className="text-[10px] text-[#64748B] mt-0.5">{grossFmt.secondary}</div>
            </div>

            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
              <div className="text-[10px] font-sans text-[#9DA7B5]">2. Less Commissions</div>
              <div className="text-sm font-bold text-[#F0B90B] mt-1">{feeFmt.primary}</div>
              <div className="text-[10px] text-[#64748B] mt-0.5">{feeFmt.secondary}</div>
            </div>

            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
              <div className="text-[10px] font-sans text-[#9DA7B5]">3. Net Realized</div>
              <div
                className={`text-sm font-bold mt-1 ${
                  pnlSummary.netRealizedUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {netRealFmt.primary}
              </div>
              <div className="text-[10px] text-[#64748B] mt-0.5">{netRealFmt.secondary}</div>
            </div>

            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
              <div className="text-[10px] font-sans text-[#9DA7B5]">4. Live Unrealized</div>
              <div
                className={`text-sm font-bold mt-1 ${
                  pnlSummary.unrealizedUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {unrFmt.primary}
              </div>
              <div className="text-[10px] text-[#64748B] mt-0.5">{unrFmt.secondary}</div>
            </div>

            <div className="rounded-lg border border-[#F0B90B]/35 bg-[#1B1006] p-3">
              <div className="text-[10px] font-sans text-[#FDE68A]">5. Combined Net P/L</div>
              <div
                className={`text-sm font-bold mt-1 ${
                  pnlSummary.combinedNetPnlUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {combinedFmt.primary}
              </div>
              <div className="text-[10px] text-[#CBD5E1] mt-0.5">{combinedFmt.secondary}</div>
            </div>
          </div>

          {/* Performance Statistics Row */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2 border-t border-white/[0.06] text-xs font-mono tabular-nums">
            <div>
              <div className="text-[10px] font-sans text-[#64748B]">Win Rate</div>
              <div className="text-[#F8FAFC] font-semibold mt-0.5">
                {pnlSummary.winRate.toFixed(1)}%{' '}
                <span className="text-[10px] text-[#9DA7B5]">
                  ({pnlSummary.wins}W/{pnlSummary.losses}L)
                </span>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#64748B]">Profit Factor</div>
              <div className="text-[#F8FAFC] font-semibold mt-0.5">
                {pnlSummary.profitFactor.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#64748B]">Expectancy / Trade</div>
              <div
                className={`font-semibold mt-0.5 ${
                  pnlSummary.expectancyUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatDualMoney(pnlSummary.expectancyUsdt, kesRate, displayCurrency, {
                  signed: true,
                  hide: hideBalances,
                }).primary}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#64748B]">Avg Win / Loss</div>
              <div className="font-semibold mt-0.5 text-[11px]">
                <span className="text-[#0ECB81]">
                  +{formatUsdtVal(pnlSummary.avgWinUsdt, { decimals: 0, hide: hideBalances })}
                </span>
                <span className="text-[#64748B]"> / </span>
                <span className="text-[#F6465D]">
                  -{formatUsdtVal(pnlSummary.avgLossUsdt, { decimals: 0, hide: hideBalances })}
                </span>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#64748B]">Best / Worst</div>
              <div className="font-semibold mt-0.5 text-[11px]">
                <span className="text-[#0ECB81]">
                  {formatUsdtVal(pnlSummary.bestTradeUsdt, {
                    signed: true,
                    decimals: 0,
                    hide: hideBalances,
                  })}
                </span>
                <span className="text-[#64748B]"> / </span>
                <span className="text-[#F6465D]">
                  {formatUsdtVal(pnlSummary.worstTradeUsdt, { decimals: 0, hide: hideBalances })}
                </span>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#64748B]">Max Drawdown</div>
              <div className="text-[#F6465D] font-semibold mt-0.5">
                -{formatUsdtVal(pnlSummary.maxDrawdownUsdt, { decimals: 0, hide: hideBalances })}{' '}
                <span className="text-[10px] text-[#9DA7B5]">
                  ({pnlSummary.maxDrawdownPct.toFixed(2)}%)
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Charts Grid: Realized vs Unrealized by Market + Cumulative Net vs Gross Curve */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-6 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
                  Net Realized vs Unrealized by Market
                </h4>
                <p className="text-[11px] text-[#9DA7B5]">
                  Side-by-side desk comparison ({displayCurrency})
                </p>
              </div>
              <div className="flex items-center gap-3 text-[10px] text-[#9DA7B5]">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#0ECB81]" /> Realized
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#38BDF8]" /> Unrealized
                </span>
              </div>
            </div>
            <div className="w-full" style={{ height: 224 }}>
              <ResponsiveContainer width="100%" height={224}>
                <BarChart data={marketChartData} margin={{ top: 8, right: 8, left: -8, bottom: 2 }}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="rgba(255,255,255,0.05)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#9DA7B5', fontSize: 10 }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#64748B', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) =>
                      hideBalances
                        ? '••'
                        : Math.abs(v) >= 1000
                          ? `${(v / 1000).toFixed(1)}k`
                          : v.toFixed(0)
                    }
                  />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
                  <Tooltip
                    cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                    contentStyle={{
                      backgroundColor: '#06070A',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F8FAFC',
                    }}
                    formatter={(val, name) => {
                      const num = Number(Array.isArray(val) ? val[0] : (val ?? 0));
                      if (hideBalances) return ['••••••', String(name ?? '')];
                      const prefix = displayCurrency === 'KES' ? 'KSh ' : '$';
                      return [
                        `${num > 0 ? '+' : ''}${prefix}${num.toLocaleString('en-US', {
                          maximumFractionDigits: displayCurrency === 'KES' ? 0 : 2,
                        })}`,
                        name === 'realized' ? 'Net Realized' : 'Live Unrealized',
                      ];
                    }}
                  />
                  <Bar
                    dataKey="realized"
                    fill="#0ECB81"
                    radius={[2, 2, 0, 0]}
                    maxBarSize={24}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="unrealized"
                    fill="#38BDF8"
                    radius={[2, 2, 0, 0]}
                    maxBarSize={24}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="xl:col-span-6 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
                  Cumulative Realized Curve &amp; Fee Drag
                </h4>
                <p className="text-[11px] text-[#9DA7B5]">
                  Gross vs net settled P/L after commission deductions
                </p>
              </div>
              <div className="flex items-center gap-3 text-[10px] text-[#9DA7B5]">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#0ECB81]" /> Net
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#F0B90B]" /> Fees
                </span>
              </div>
            </div>
            <div className="w-full" style={{ height: 224 }}>
              <ResponsiveContainer width="100%" height={224}>
                <AreaChart data={curveChartData} margin={{ top: 8, right: 8, left: -8, bottom: 2 }}>
                  <defs>
                    <linearGradient id="netPnlFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0ECB81" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="#0ECB81" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="rgba(255,255,255,0.05)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#9DA7B5', fontSize: 10 }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                    tickLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    tick={{ fill: '#64748B', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) =>
                      hideBalances
                        ? '••'
                        : Math.abs(v) >= 1000
                          ? `${(v / 1000).toFixed(1)}k`
                          : v.toFixed(0)
                    }
                  />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" strokeDasharray="3 3" />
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
                      if (hideBalances) return ['••••••', String(name ?? '')];
                      const prefix = displayCurrency === 'KES' ? 'KSh ' : '$';
                      const label =
                        name === 'dispNet'
                          ? 'Net Realized'
                          : name === 'dispGross'
                            ? 'Gross Realized'
                            : 'Cumulative Fees';
                      return [
                        `${prefix}${num.toLocaleString('en-US', {
                          maximumFractionDigits: displayCurrency === 'KES' ? 0 : 2,
                        })}`,
                        label,
                      ];
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="dispGross"
                    stroke="#64748B"
                    strokeDasharray="3 3"
                    strokeWidth={1.5}
                    fill="none"
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="dispNet"
                    stroke="#0ECB81"
                    strokeWidth={2}
                    fill="url(#netPnlFill)"
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="dispFee"
                    stroke="#F0B90B"
                    strokeWidth={1.5}
                    fill="none"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Per-Market P/L Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono tabular-nums">
          {pnlSummary.byMarket.map((m) => {
            const totalDual = formatDualMoney(m.totalNetPnlUsdt, kesRate, displayCurrency, {
              signed: true,
              hide: hideBalances,
              compact: true,
            });
            return (
              <div
                key={m.key}
                className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3 space-y-1"
              >
                <div className="flex items-center justify-between font-sans text-[11px] text-[#9DA7B5]">
                  <span>{m.label}</span>
                  <span className="font-mono text-[10px]">
                    {m.wins}W/{m.losses}L
                  </span>
                </div>
                <div
                  className={`text-sm font-bold ${
                    m.totalNetPnlUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }`}
                >
                  {totalDual.primary}
                </div>
                <div className="text-[10px] text-[#64748B]">
                  R: {formatUsdtVal(m.netRealizedUsdt, { signed: true, decimals: 0, hide: hideBalances })} · U:{' '}
                  {formatUsdtVal(m.unrealizedUsdt, { signed: true, decimals: 0, hide: hideBalances })}
                </div>
                <div className="text-[10px] text-[#F0B90B]">
                  Fee {formatUsdtVal(m.feesUsdt, { decimals: 2, hide: hideBalances })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Per-Symbol P/L Attribution Table */}
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
          <div className="p-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
                Per-Asset P/L Attribution ({filteredAssets.length} symbols)
              </h4>
              <p className="text-[11px] text-[#9DA7B5]">
                Combines settled ledger fills with live open unrealized P/L per symbol.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative w-44">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={assetSearch}
                  onChange={(e) => setAssetSearch(e.target.value)}
                  placeholder="Filter symbol..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#F0B90B]/50"
                />
              </div>
              <button
                type="button"
                onClick={handleExportPnlCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#CBD5E1] hover:text-[#F8FAFC] hover:border-[#F0B90B]/40 transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#F0B90B]" />
                CSV
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[880px]">
              <thead>
                <tr className="border-b border-white/[0.07] bg-[#06070A] text-[11px] font-medium text-[#9DA7B5] uppercase tracking-wider">
                  <th className="py-2.5 px-3.5">Symbol / Market</th>
                  <th className="py-2.5 px-3 text-right">Trades (W/L)</th>
                  <th className="py-2.5 px-3 text-right">Volume</th>
                  <th className="py-2.5 px-3 text-right">Gross Realized</th>
                  <th className="py-2.5 px-3 text-right">Fees</th>
                  <th className="py-2.5 px-3 text-right">Unrealized</th>
                  <th className="py-2.5 px-3 text-right">Total Net P/L</th>
                  <th className="py-2.5 px-3.5 text-right">Desk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
                {filteredAssets.map((row) => {
                  const totDual = formatDualMoney(row.totalPnlUsdt, kesRate, displayCurrency, {
                    signed: true,
                    hide: hideBalances,
                  });
                  return (
                    <tr
                      key={`${row.symbol}-${row.market}`}
                      className="hover:bg-white/[0.025] transition-colors"
                    >
                      <td className="py-2.5 px-3.5">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-[#F8FAFC]">{row.symbol}</span>
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-sans font-semibold bg-white/[0.06] text-[#CBD5E1] border border-white/[0.08]">
                            {row.market.replace('_', ' ')}
                          </span>
                          {row.isOpen && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-sans font-semibold bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/30">
                              OPEN
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#CBD5E1]">
                        {row.tradeCount}{' '}
                        <span className="text-[10px] text-[#64748B]">
                          ({row.wins}W/{row.losses}L)
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#9DA7B5]">
                        {formatUsdtVal(row.volumeUsdt, { compact: true, hide: hideBalances })}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right ${
                          row.grossRealizedUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {formatUsdtVal(row.grossRealizedUsdt, { signed: true, hide: hideBalances })}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#F0B90B]">
                        {formatUsdtVal(row.feesUsdt, { hide: hideBalances })}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right ${
                          row.unrealizedUsdt === 0
                            ? 'text-[#64748B]'
                            : row.unrealizedUsdt > 0
                              ? 'text-[#0ECB81]'
                              : 'text-[#F6465D]'
                        }`}
                      >
                        {row.unrealizedUsdt === 0
                          ? '—'
                          : formatUsdtVal(row.unrealizedUsdt, { signed: true, hide: hideBalances })}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div
                          className={`font-semibold ${
                            row.totalPnlUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                          }`}
                        >
                          {totDual.primary}
                        </div>
                        <div className="text-[10px] text-[#64748B]">{totDual.secondary}</div>
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-sans">
                        <button
                          type="button"
                          onClick={() => onJumpToModule(row.jumpModule, row.symbol)}
                          className="inline-flex items-center gap-0.5 px-2 py-1 rounded text-[11px] bg-white/[0.04] border border-white/[0.08] text-[#CBD5E1] hover:text-[#F8FAFC]"
                        >
                          Open <ArrowUpRight className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {filteredAssets.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center font-sans text-xs text-[#64748B]">
                      No realized or open asset records in this scope.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: COMMISSIONS, M-PESA & OTHER FEES TRACKER
  // =========================================================================
  const totalFeeDual = formatDualMoney(feeSummary.totalAllInUsdt, kesRate, displayCurrency, {
    hide: hideBalances,
  });
  const commDual = formatDualMoney(feeSummary.commissionsUsdt, kesRate, displayCurrency, {
    hide: hideBalances,
  });
  const mpesaDual = formatDualMoney(feeSummary.mpesaFeesUsdt, kesRate, displayCurrency, {
    hide: hideBalances,
  });
  const customDual = formatDualMoney(feeSummary.customOtherFeesUsdt, kesRate, displayCurrency, {
    hide: hideBalances,
  });
  const previewVal = parseFloat(newAmount);
  const hasPreview = Number.isFinite(previewVal) && previewVal > 0;

  return (
    <div className="space-y-4">
      {/* 5 Fee KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 font-mono tabular-nums">
        <div className="rounded-xl border border-[#F0B90B]/30 bg-[#1B1006] p-3.5">
          <div className="text-[11px] font-sans text-[#FDE68A]">All-In Total Fees</div>
          <div className="text-lg font-bold text-[#F0B90B] mt-1">{totalFeeDual.primary}</div>
          <div className="text-[10px] text-[#CBD5E1] mt-0.5">{totalFeeDual.secondary}</div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="text-[11px] font-sans text-[#9DA7B5]">Trading Commissions</div>
          <div className="text-lg font-bold text-[#F8FAFC] mt-1">{commDual.primary}</div>
          <div className="text-[10px] text-[#64748B] mt-0.5">
            Eff. {feeSummary.effectiveCommissionBps.toFixed(2)} bps · {commDual.secondary}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="text-[11px] font-sans text-[#9DA7B5]">M-Pesa Tariffs (Synced)</div>
          <div className="text-lg font-bold text-[#0ECB81] mt-1">{mpesaDual.primary}</div>
          <div className="text-[10px] text-[#64748B] mt-0.5">
            KSh {feeSummary.mpesaFeesKes.toLocaleString('en-US', { maximumFractionDigits: 0 })} total
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="text-[11px] font-sans text-[#9DA7B5]">Other Logged Costs</div>
          <div className="text-lg font-bold text-[#38BDF8] mt-1">{customDual.primary}</div>
          <div className="text-[10px] text-[#64748B] mt-0.5">{customDual.secondary}</div>
        </div>

        <div className="col-span-2 lg:col-span-1 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="text-[11px] font-sans text-[#9DA7B5]">Fee Drag / Est. Funding</div>
          <div className="text-lg font-bold text-[#F6465D] mt-1">
            {feeSummary.feeDragPctOfGrossProfit.toFixed(1)}%
          </div>
          <div className="text-[10px] text-[#9DA7B5] mt-0.5">
            24h fund:{' '}
            <span
              className={
                feeSummary.estFundingDailyUsdt > 0 ? 'text-[#F0B90B]' : 'text-[#0ECB81]'
              }
            >
              {feeSummary.estFundingDailyUsdt > 0 ? 'Pay ' : 'Earn '}
              ${Math.abs(feeSummary.estFundingDailyUsdt).toFixed(2)}
            </span>
          </div>
        </div>
      </div>

      {/* Category Breakdown Chart + Composition Strip */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[#F0B90B]" />
                Fee &amp; Commission Breakdown by Category
              </h3>
              <p className="text-[11px] text-[#9DA7B5]">
                Auto-aggregates Futures/Spot/Equity commissions, P2P M-Pesa charges, and custom expenses.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#F0B90B] text-[#06070A] text-xs font-bold hover:bg-[#F8D12F] transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Log Other Fee
            </button>
          </div>

          <div className="w-full" style={{ height: 200 }}>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={feeChartData} margin={{ top: 8, right: 10, left: -10, bottom: 2 }}>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="rgba(255,255,255,0.05)"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#9DA7B5', fontSize: 10 }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#64748B', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(240,185,11,0.06)' }}
                  contentStyle={{
                    backgroundColor: '#06070A',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F8FAFC',
                  }}
                  formatter={(val, _name, item) => {
                    const num = Number(Array.isArray(val) ? val[0] : (val ?? 0));
                    const payload = item?.payload as { fullLabel?: string; pct?: number } | undefined;
                    if (hideBalances) return ['••••••', payload?.fullLabel ?? 'Fee'];
                    const prefix = displayCurrency === 'KES' ? 'KSh ' : '$';
                    return [
                      `${prefix}${num.toLocaleString('en-US', {
                        maximumFractionDigits: displayCurrency === 'KES' ? 0 : 2,
                      })} (${(payload?.pct ?? 0).toFixed(1)}%)`,
                      payload?.fullLabel ?? 'Fee',
                    ];
                  }}
                />
                <Bar dataKey="value" radius={[3, 3, 0, 0]} maxBarSize={42} isAnimationActive={false}>
                  {feeChartData.map((d) => (
                    <Cell key={d.category} fill={d.color} fillOpacity={0.88} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col justify-between gap-3">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
              Cost Share Composition
            </h4>
            <div className="mt-3 h-2.5 w-full rounded-sm overflow-hidden bg-[#06070A] flex border border-white/[0.06]">
              {feeSummary.breakdown.map((s) => (
                <div
                  key={s.category}
                  style={{ width: `${Math.max(2, s.pct)}%`, backgroundColor: s.color }}
                  title={`${s.label}: ${s.pct.toFixed(1)}%`}
                />
              ))}
            </div>
          </div>

          <div className="divide-y divide-white/[0.06] text-xs font-mono tabular-nums">
            {feeSummary.breakdown.map((s) => {
              const dual = formatDualMoney(s.amountUsdt, kesRate, displayCurrency, {
                hide: hideBalances,
              });
              return (
                <div key={s.category} className="flex items-center justify-between py-2">
                  <span className="flex items-center gap-2 font-sans text-[#CBD5E1]">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: s.color }}
                    />
                    <span>{s.label}</span>
                    <span className="text-[10px] font-mono text-[#64748B]">({s.count})</span>
                  </span>
                  <span className="text-right">
                    <span className="text-[#F8FAFC] font-semibold">{dual.primary}</span>
                    <span className="text-[10px] text-[#64748B] ml-2">{s.pct.toFixed(1)}%</span>
                  </span>
                </div>
              );
            })}
            {feeSummary.breakdown.length === 0 && (
              <div className="py-6 text-center font-sans text-[#64748B]">No fees recorded yet.</div>
            )}
          </div>
        </div>
      </div>

      {/* Inline Custom Fee / Expense Form */}
      {showAddForm && (
        <form
          onSubmit={handleSubmitFee}
          className="rounded-xl border border-[#F0B90B]/35 bg-[#120E08] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#F0B90B]">
              Log Commission, Withdrawal, M-Pesa, Funding, or Statutory Fee
            </h4>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs text-[#9DA7B5] hover:text-[#F8FAFC]"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="text-[10px] text-[#9DA7B5] block">Category</span>
              <select
                value={newCat}
                onChange={(e) => setNewCat(e.target.value as FeeCategoryKind)}
                className="w-full px-2.5 py-2 rounded-md bg-[#06070A] border border-white/[0.1] text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]"
              >
                {FEE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {FEE_CATEGORY_META[c].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#9DA7B5] block">Market</span>
              <select
                value={newMarket}
                onChange={(e) => setNewMarket(e.target.value as CustomFeeEntry['market'])}
                className="w-full px-2.5 py-2 rounded-md bg-[#06070A] border border-white/[0.1] text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]"
              >
                {CUSTOM_MARKETS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#9DA7B5] block">Symbol / Asset</span>
              <input
                type="text"
                value={newSymbol}
                onChange={(e) => setNewSymbol(e.target.value)}
                placeholder="e.g. USDT, SCOM"
                className="w-full px-2.5 py-2 rounded-md bg-[#06070A] border border-white/[0.1] text-[#F8FAFC] font-mono focus:outline-none focus:border-[#F0B90B]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#9DA7B5] block">Currency</span>
              <select
                value={newCurrency}
                onChange={(e) => setNewCurrency(e.target.value as 'USDT' | 'KES')}
                className="w-full px-2.5 py-2 rounded-md bg-[#06070A] border border-white/[0.1] text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]"
              >
                <option value="KES">KSh (KES)</option>
                <option value="USDT">USDT ($)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#9DA7B5] block">Amount ({newCurrency})</span>
              <input
                type="number"
                required
                min={0.01}
                step="any"
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
                placeholder={newCurrency === 'KES' ? 'e.g. 108' : 'e.g. 1.00'}
                className="w-full px-2.5 py-2 rounded-md bg-[#06070A] border border-white/[0.1] text-[#F8FAFC] font-mono focus:outline-none focus:border-[#F0B90B]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#9DA7B5] block">Note / Ref</span>
              <input
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="TRC20 fee, CDSC levy..."
                className="w-full px-2.5 py-2 rounded-md bg-[#06070A] border border-white/[0.1] text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] font-mono text-[#9DA7B5]">
              {hasPreview
                ? newCurrency === 'KES'
                  ? `≈ ${formatUsdtVal(previewVal / kesRate, { decimals: 2, suffix: true })} @ KSh ${kesRate.toFixed(2)}`
                  : `≈ ${formatKesVal(previewVal, kesRate, { decimals: 2 })} @ KSh ${kesRate.toFixed(2)}`
                : 'Enter an amount to preview live KSh / USDT conversion.'}
            </span>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-md bg-[#F0B90B] text-[#06070A] text-xs font-bold hover:bg-[#F8D12F] transition-colors"
            >
              Save Fee Entry
            </button>
          </div>
        </form>
      )}

      {/* Unified Fee Ledger */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
        <div className="p-3.5 border-b border-white/[0.07] flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
            <button
              type="button"
              onClick={() => setFeeCatFilter('ALL')}
              className={`shrink-0 px-2.5 py-1 rounded-md text-xs font-medium border ${
                feeCatFilter === 'ALL'
                  ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40'
                  : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.07]'
              }`}
            >
              All ({feeSummary.rows.length})
            </button>
            {FEE_CATEGORIES.map((cat) => {
              const cnt = feeSummary.rows.filter((r) => r.category === cat).length;
              if (cnt === 0) return null;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFeeCatFilter(cat)}
                  className={`shrink-0 px-2.5 py-1 rounded-md text-xs font-medium border ${
                    feeCatFilter === cat
                      ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40'
                      : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.07]'
                  }`}
                >
                  {FEE_CATEGORY_META[cat].label.replace('Trading ', '')} ({cnt})
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-48">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={feeSearch}
                onChange={(e) => setFeeSearch(e.target.value)}
                placeholder="Search symbol or ref..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#F0B90B]/50"
              />
            </div>
            <button
              type="button"
              onClick={handleExportFeesCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#CBD5E1] hover:text-[#F8FAFC]"
            >
              <Download className="w-3.5 h-3.5 text-[#F0B90B]" />
              CSV
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[860px]">
            <thead>
              <tr className="border-b border-white/[0.07] bg-[#06070A] text-[11px] font-medium text-[#9DA7B5] uppercase tracking-wider">
                <th className="py-2.5 px-3.5">Date / Source</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Market / Asset</th>
                <th className="py-2.5 px-3 text-right">Fee (USDT)</th>
                <th className="py-2.5 px-3 text-right">Fee (KSh)</th>
                <th className="py-2.5 px-3 text-right">Eff. bps</th>
                <th className="py-2.5 px-3.5">Reference Note</th>
                <th className="py-2.5 px-3 text-right"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
              {filteredFees.map((row) => (
                <tr key={row.id} className="hover:bg-white/[0.025] transition-colors">
                  <td className="py-2.5 px-3.5">
                    <div className="text-[#CBD5E1]">{formatDateTime(row.timestamp)}</div>
                    <div className="text-[10px] text-[#64748B]">{row.source}</div>
                  </td>
                  <td className="py-2.5 px-3 font-sans">
                    <span className="inline-flex items-center gap-1.5 text-[#E2E8F0]">
                      <span
                        className="w-2 h-2 rounded-sm shrink-0"
                        style={{ backgroundColor: FEE_CATEGORY_META[row.category].color }}
                      />
                      {row.categoryLabel}
                    </span>
                  </td>
                  <td className="py-2.5 px-3">
                    <span className="font-semibold text-[#F8FAFC]">{row.symbol}</span>{' '}
                    <span className="text-[10px] font-sans text-[#64748B]">{row.market}</span>
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#F0B90B] font-semibold">
                    {hideBalances ? '••••' : `$${row.amountUsdt.toFixed(2)}`}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#CBD5E1]">
                    {hideBalances
                      ? '••••'
                      : `KSh ${row.amountKes.toLocaleString('en-US', {
                          minimumFractionDigits: 0,
                          maximumFractionDigits: 0,
                        })}`}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#9DA7B5]">
                    {row.rateBps !== undefined ? `${row.rateBps.toFixed(1)} bps` : '—'}
                  </td>
                  <td className="py-2.5 px-3.5 font-sans text-[#9DA7B5] max-w-[240px] truncate">
                    {row.note}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {row.customId && (
                      <button
                        type="button"
                        onClick={() => onDeleteCustomFee(row.customId!)}
                        title="Delete custom fee"
                        className="p-1 rounded text-[#64748B] hover:text-[#F6465D] hover:bg-[#F6465D]/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {filteredFees.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center font-sans text-xs text-[#64748B]">
                    No fees match the selected filters.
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
