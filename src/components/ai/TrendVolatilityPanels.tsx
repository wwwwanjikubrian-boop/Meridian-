import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  Download,
  Flame,
  Gauge,
  Minus,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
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
import { ModuleId } from '../../types/trading';
import {
  AssetUniverseKind,
  TrendClassificationRow,
  TrendRegimeLabel,
  VolatilityDetectionRow,
  VolatilityStateLabel,
  formatAssetPrice,
} from '../../utils/aiMarketEngine';
import { downloadCsv, formatPct } from '../../utils/format';

interface TrendVolatilityPanelsProps {
  view: 'trends' | 'volatility';
  trends: TrendClassificationRow[];
  volatilities: VolatilityDetectionRow[];
  onInspectSymbol: (symbol: string) => void;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

const UNIVERSE_OPTIONS: Array<{ id: 'ALL' | AssetUniverseKind; label: string }> = [
  { id: 'ALL', label: 'All Markets' },
  { id: 'CRYPTO', label: 'Crypto' },
  { id: 'US_STOCK', label: 'US Stocks' },
  { id: 'ETF', label: 'ETFs' },
  { id: 'NSE', label: 'NSE Kenya' },
];

const REGIME_ORDER: TrendRegimeLabel[] = [
  'Strong Uptrend',
  'Moderate Uptrend',
  'Bullish Reversal',
  'Sideways Range',
  'Moderate Downtrend',
  'Strong Downtrend',
];

const REGIME_META: Record<
  TrendRegimeLabel,
  { short: string; badge: string; bar: string; text: string }
> = {
  'Strong Uptrend': {
    short: 'Strong Up',
    badge: 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30',
    bar: '#0ECB81',
    text: 'text-[#0ECB81]',
  },
  'Moderate Uptrend': {
    short: 'Mod. Up',
    badge: 'bg-[#0ECB81]/10 text-[#34D399] border-[#0ECB81]/20',
    bar: '#34D399',
    text: 'text-[#34D399]',
  },
  'Bullish Reversal': {
    short: 'Reversal',
    badge: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
    bar: '#38BDF8',
    text: 'text-[#38BDF8]',
  },
  'Sideways Range': {
    short: 'Range',
    badge: 'bg-white/[0.06] text-[#9DA7B5] border-white/[0.12]',
    bar: '#64748B',
    text: 'text-[#9DA7B5]',
  },
  'Moderate Downtrend': {
    short: 'Mod. Down',
    badge: 'bg-[#F6465D]/10 text-[#FB7185] border-[#F6465D]/20',
    bar: '#FB7185',
    text: 'text-[#FB7185]',
  },
  'Strong Downtrend': {
    short: 'Strong Down',
    badge: 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/30',
    bar: '#F6465D',
    text: 'text-[#F6465D]',
  },
};

const VOL_ORDER: VolatilityStateLabel[] = [
  'Squeeze',
  'Calm',
  'Normal',
  'Elevated',
  'Expansion',
  'Spike Alert',
];

const VOL_META: Record<
  VolatilityStateLabel,
  { badge: string; bar: string; text: string; desc: string }
> = {
  Squeeze: {
    badge: 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/35',
    bar: '#F0B90B',
    text: 'text-[#F0B90B]',
    desc: 'Tight coil · breakout watch',
  },
  Calm: {
    badge: 'bg-[#38BDF8]/10 text-[#7DD3FC] border-[#38BDF8]/25',
    bar: '#38BDF8',
    text: 'text-[#7DD3FC]',
    desc: 'Low realized range',
  },
  Normal: {
    badge: 'bg-white/[0.06] text-[#9DA7B5] border-white/[0.12]',
    bar: '#64748B',
    text: 'text-[#9DA7B5]',
    desc: 'Baseline regime',
  },
  Elevated: {
    badge: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
    bar: '#0EA5E9',
    text: 'text-[#38BDF8]',
    desc: 'Above-average swing',
  },
  Expansion: {
    badge: 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/30',
    bar: '#0ECB81',
    text: 'text-[#0ECB81]',
    desc: 'Active band expansion',
  },
  'Spike Alert': {
    badge: 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/35',
    bar: '#F6465D',
    text: 'text-[#F6465D]',
    desc: 'Extreme range / tail risk',
  },
};

function universeBadge(u: AssetUniverseKind): { label: string; cls: string } {
  switch (u) {
    case 'CRYPTO':
      return { label: 'CRYPTO', cls: 'bg-[#38BDF8]/12 text-[#38BDF8] border-[#38BDF8]/25' };
    case 'US_STOCK':
      return { label: 'US', cls: 'bg-white/[0.06] text-[#E2E8F0] border-white/[0.12]' };
    case 'ETF':
      return { label: 'ETF', cls: 'bg-[#F0B90B]/12 text-[#F0B90B] border-[#F0B90B]/25' };
    case 'NSE':
      return { label: 'NSE', cls: 'bg-[#0ECB81]/12 text-[#0ECB81] border-[#0ECB81]/25' };
  }
}

type TrendSortKey = 'directionScore' | 'strengthScore' | 'change24hPct' | 'slopePct' | 'rsi' | 'symbol';
type VolSortKey = 'atrPct' | 'squeezeScore' | 'bbWidthPct' | 'annualizedVolPct' | 'volumeRatio' | 'symbol';

export const TrendVolatilityPanels: React.FC<TrendVolatilityPanelsProps> = ({
  view,
  trends,
  volatilities,
  onInspectSymbol,
  onJumpToModule,
}) => {
  const [universe, setUniverse] = useState<'ALL' | AssetUniverseKind>('ALL');
  const [search, setSearch] = useState('');

  // Trend-specific controls
  const [regimeFilter, setRegimeFilter] = useState<'ALL' | TrendRegimeLabel>('ALL');
  const [trendSort, setTrendSort] = useState<TrendSortKey>('directionScore');
  const [trendAsc, setTrendAsc] = useState(false);

  // Volatility-specific controls
  const [volFilter, setVolFilter] = useState<'ALL' | VolatilityStateLabel>('ALL');
  const [volChartMetric, setVolChartMetric] = useState<'atrPct' | 'squeezeScore'>('atrPct');
  const [volSort, setVolSort] = useState<VolSortKey>('squeezeScore');
  const [volAsc, setVolAsc] = useState(false);

  const q = search.trim().toLowerCase();

  // ---------------- TREND DATA ----------------
  const scopedTrends = useMemo(() => {
    return trends.filter((row) => {
      if (universe !== 'ALL' && row.universe !== universe) return false;
      if (q && !row.symbol.toLowerCase().includes(q) && !row.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [trends, universe, q]);

  const regimeCounts = useMemo(() => {
    const map: Record<TrendRegimeLabel, number> = {
      'Strong Uptrend': 0,
      'Moderate Uptrend': 0,
      'Bullish Reversal': 0,
      'Sideways Range': 0,
      'Moderate Downtrend': 0,
      'Strong Downtrend': 0,
    };
    for (const r of scopedTrends) map[r.regime] += 1;
    return map;
  }, [scopedTrends]);

  const filteredTrends = useMemo(() => {
    const base =
      regimeFilter === 'ALL'
        ? scopedTrends
        : scopedTrends.filter((r) => r.regime === regimeFilter);
    return [...base].sort((a, b) => {
      let diff = 0;
      if (trendSort === 'symbol') diff = a.symbol.localeCompare(b.symbol);
      else diff = a[trendSort] - b[trendSort];
      return trendAsc ? diff : -diff;
    });
  }, [scopedTrends, regimeFilter, trendSort, trendAsc]);

  const topDirectionalChart = useMemo(() => {
    const sorted = [...scopedTrends].sort(
      (a, b) => Math.abs(b.directionScore) - Math.abs(a.directionScore)
    );
    return sorted
      .slice(0, 14)
      .sort((a, b) => b.directionScore - a.directionScore)
      .map((r) => ({
        symbol: r.symbol.replace('USDT', ''),
        fullSymbol: r.symbol,
        score: Number(r.directionScore.toFixed(1)),
        regime: r.regime,
        chg: r.change24hPct,
      }));
  }, [scopedTrends]);

  const toggleTrendSort = (key: TrendSortKey) => {
    if (trendSort === key) setTrendAsc((v) => !v);
    else {
      setTrendSort(key);
      setTrendAsc(key === 'symbol');
    }
  };

  const handleExportTrends = () => {
    downloadCsv(
      `ai-trend-classification-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Symbol',
        'Name',
        'Universe',
        'Currency',
        'Price',
        '24h %',
        'Regime',
        'Direction Score',
        'Strength',
        'Structure',
        'MA Stack',
        'Slope %',
        'RSI(14)',
        'Bull TFs',
        'Bear TFs',
      ],
      filteredTrends.map((r) => [
        r.symbol,
        r.name,
        r.universe,
        r.currency,
        r.price.toFixed(r.decimals),
        r.change24hPct.toFixed(2),
        r.regime,
        r.directionScore.toFixed(1),
        r.strengthScore.toFixed(0),
        r.structure,
        r.maAlignment,
        r.slopePct.toFixed(2),
        r.rsi.toFixed(1),
        r.bullTfCount,
        r.bearTfCount,
      ])
    );
  };

  // ---------------- VOLATILITY DATA ----------------
  const scopedVol = useMemo(() => {
    return volatilities.filter((row) => {
      if (universe !== 'ALL' && row.universe !== universe) return false;
      if (q && !row.symbol.toLowerCase().includes(q) && !row.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [volatilities, universe, q]);

  const volCounts = useMemo(() => {
    const map: Record<VolatilityStateLabel, number> = {
      Squeeze: 0,
      Calm: 0,
      Normal: 0,
      Elevated: 0,
      Expansion: 0,
      'Spike Alert': 0,
    };
    for (const r of scopedVol) map[r.state] += 1;
    return map;
  }, [scopedVol]);

  const squeezeCandidates = useMemo(() => {
    const exact = scopedVol
      .filter((v) => v.state === 'Squeeze')
      .sort((a, b) => b.squeezeScore - a.squeezeScore);
    if (exact.length >= 4) return exact.slice(0, 4);
    const fallback = [...scopedVol]
      .sort((a, b) => b.squeezeScore - a.squeezeScore)
      .slice(0, 4);
    return fallback;
  }, [scopedVol]);

  const filteredVol = useMemo(() => {
    const base = volFilter === 'ALL' ? scopedVol : scopedVol.filter((r) => r.state === volFilter);
    return [...base].sort((a, b) => {
      let diff = 0;
      if (volSort === 'symbol') diff = a.symbol.localeCompare(b.symbol);
      else diff = a[volSort] - b[volSort];
      return volAsc ? diff : -diff;
    });
  }, [scopedVol, volFilter, volSort, volAsc]);

  const volChartData = useMemo(() => {
    return [...scopedVol]
      .sort((a, b) => b[volChartMetric] - a[volChartMetric])
      .slice(0, 14)
      .map((r) => ({
        symbol: r.symbol.replace('USDT', ''),
        fullSymbol: r.symbol,
        value: Number(r[volChartMetric].toFixed(volChartMetric === 'atrPct' ? 2 : 0)),
        state: r.state,
        bbWidth: r.bbWidthPct,
        barColor: VOL_META[r.state].bar,
      }));
  }, [scopedVol, volChartMetric]);

  const toggleVolSort = (key: VolSortKey) => {
    if (volSort === key) setVolAsc((v) => !v);
    else {
      setVolSort(key);
      setVolAsc(key === 'symbol');
    }
  };

  const handleExportVol = () => {
    downloadCsv(
      `ai-volatility-detection-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Symbol',
        'Name',
        'Universe',
        'Currency',
        'Price',
        'State',
        'ATR %',
        'Expected Bar Move',
        'Expected Session Move',
        'Ann. Vol %',
        'BB Width %',
        'BB Width Percentile',
        'Volume Ratio',
        'Squeeze Score',
        'Breakout Bias',
      ],
      filteredVol.map((r) => [
        r.symbol,
        r.name,
        r.universe,
        r.currency,
        r.price.toFixed(r.decimals),
        r.state,
        r.atrPct.toFixed(2),
        r.expectedBarMove.toFixed(r.decimals),
        r.expectedSessionMove.toFixed(r.decimals),
        r.annualizedVolPct.toFixed(1),
        r.bbWidthPct.toFixed(2),
        r.bbWidthPercentile.toFixed(0),
        r.volumeRatio.toFixed(2),
        r.squeezeScore.toFixed(0),
        r.breakoutBias,
      ])
    );
  };

  // ---------------- SHARED FILTER HEADER ----------------
  const renderUniverseBar = (onExport: () => void, countLabel: string) => (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
        {UNIVERSE_OPTIONS.map((opt) => {
          const active = universe === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setUniverse(opt.id)}
              className={`shrink-0 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                active
                  ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/40'
                  : 'bg-[#0B0E13] text-[#9DA7B5] border-white/[0.07] hover:text-[#F8FAFC] hover:border-white/[0.15]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative flex-1 sm:w-56">
          <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter symbol or name..."
            className="w-full pl-8 pr-3 py-1.5 rounded-md bg-[#0B0E13] border border-white/[0.07] text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]/50"
          />
        </div>
        <span className="hidden sm:inline-block text-[11px] font-mono tabular-nums text-[#9DA7B5] px-2">
          {countLabel}
        </span>
        <button
          type="button"
          onClick={onExport}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0B0E13] border border-white/[0.08] text-xs text-[#CBD5E1] hover:text-[#F8FAFC] hover:border-[#38BDF8]/40 transition-colors"
        >
          <Download className="w-3.5 h-3.5 text-[#38BDF8]" />
          <span className="hidden sm:inline">Export CSV</span>
        </button>
      </div>
    </div>
  );

  // =========================================================================
  // VIEW 1: MARKET TREND CLASSIFICATION
  // =========================================================================
  if (view === 'trends') {
    const totalScoped = Math.max(1, scopedTrends.length);
    const bullishTotal =
      regimeCounts['Strong Uptrend'] +
      regimeCounts['Moderate Uptrend'] +
      regimeCounts['Bullish Reversal'];
    const bearishTotal = regimeCounts['Moderate Downtrend'] + regimeCounts['Strong Downtrend'];
    const breadthPct = Math.round((bullishTotal / totalScoped) * 100);

    return (
      <div className="space-y-4">
        {renderUniverseBar(handleExportTrends, `${filteredTrends.length} / ${scopedTrends.length} assets`)}

        {/* Regime Distribution Strip & Stacked Breakdown Bar */}
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[#38BDF8]" />
                Cross-Market Trend Regime Distribution
              </h3>
              <p className="text-[11px] text-[#9DA7B5] mt-0.5">
                Classified via HH/HL swing structure, EMA(9/21)/SMA(20/50) alignment, regression slope, and 5-timeframe consensus.
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
              <span className="text-[#0ECB81]">Bullish {bullishTotal} ({breadthPct}%)</span>
              <span className="text-[#64748B]">·</span>
              <span className="text-[#9DA7B5]">Range {regimeCounts['Sideways Range']}</span>
              <span className="text-[#64748B]">·</span>
              <span className="text-[#F6465D]">Bearish {bearishTotal}</span>
            </div>
          </div>

          {/* Stacked Horizontal Breakdown Bar */}
          <div className="h-2.5 w-full rounded-sm overflow-hidden bg-[#06070A] flex border border-white/[0.06]">
            {REGIME_ORDER.map((reg) => {
              const count = regimeCounts[reg];
              if (count === 0) return null;
              const pct = (count / totalScoped) * 100;
              return (
                <button
                  key={reg}
                  type="button"
                  title={`${reg}: ${count} (${pct.toFixed(0)}%)`}
                  onClick={() => setRegimeFilter((cur) => (cur === reg ? 'ALL' : reg))}
                  style={{ width: `${pct}%`, backgroundColor: REGIME_META[reg].bar }}
                  className="h-full transition-opacity hover:opacity-85"
                />
              );
            })}
          </div>

          {/* Interactive 6-Regime Filter Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {REGIME_ORDER.map((reg) => {
              const count = regimeCounts[reg];
              const pct = Math.round((count / totalScoped) * 100);
              const active = regimeFilter === reg;
              const meta = REGIME_META[reg];
              return (
                <button
                  key={reg}
                  type="button"
                  onClick={() => setRegimeFilter((cur) => (cur === reg ? 'ALL' : reg))}
                  className={`text-left rounded-lg p-2.5 border transition-colors ${
                    active
                      ? 'bg-[#111824] border-[#38BDF8]/50'
                      : 'bg-[#06070A] border-white/[0.06] hover:border-white/[0.14]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className={`text-[11px] font-medium truncate ${meta.text}`}>
                      {meta.short}
                    </span>
                    <span
                      className="w-2 h-2 rounded-sm shrink-0"
                      style={{ backgroundColor: meta.bar }}
                    />
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
                    <span className="text-base font-bold text-[#F8FAFC]">{count}</span>
                    <span className="text-[11px] text-[#64748B]">{pct}%</span>
                  </div>
                </button>
              );
            })}
          </div>
          {regimeFilter !== 'ALL' && (
            <div className="flex items-center justify-between text-[11px] text-[#9DA7B5] pt-1">
              <span>
                Filtering regime: <strong className="text-[#F8FAFC]">{regimeFilter}</strong>
              </span>
              <button
                type="button"
                onClick={() => setRegimeFilter('ALL')}
                className="text-[#38BDF8] hover:underline"
              >
                Clear regime filter
              </button>
            </div>
          )}
        </div>

        {/* Top Directional Movers BarChart */}
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-[#F8FAFC]">
                Top Directional Trend Scores (-100 to +100)
              </h3>
              <p className="text-[11px] text-[#9DA7B5]">
                Click any bar or table row to launch full 5-pillar Multi-Analysis.
              </p>
            </div>
            <div className="hidden sm:flex items-center gap-3 text-[11px] text-[#9DA7B5]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#0ECB81]" /> Uptrend Momentum
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#F6465D]" /> Downtrend Pressure
              </span>
            </div>
          </div>
          <div className="w-full" style={{ height: 216 }}>
            <ResponsiveContainer width="100%" height={216}>
              <BarChart
                data={topDirectionalChart}
                margin={{ top: 8, right: 12, left: -16, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis
                  dataKey="symbol"
                  tick={{ fill: '#9DA7B5', fontSize: 10 }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[-100, 100]}
                  ticks={[-100, -50, 0, 50, 100]}
                  tick={{ fill: '#64748B', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.22)" />
                <Tooltip
                  cursor={{ fill: 'rgba(56,189,248,0.06)' }}
                  contentStyle={{
                    backgroundColor: '#06070A',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F8FAFC',
                  }}
                  formatter={(val) => {
                    const num = Number(Array.isArray(val) ? val[0] : (val ?? 0));
                    return [`${num > 0 ? '+' : ''}${num.toFixed(1)}`, 'Direction Score'];
                  }}
                  labelFormatter={(label, payload) => {
                    const row = payload?.[0]?.payload as { regime?: string; chg?: number } | undefined;
                    if (!row) return String(label);
                    return `${label} · ${row.regime ?? ''} (${formatPct(row.chg ?? 0)})`;
                  }}
                />
                <Bar
                  dataKey="score"
                  radius={[3, 3, 0, 0]}
                  className="cursor-pointer"
                  onClick={(entry) => {
                    const full = (entry as { fullSymbol?: string })?.fullSymbol;
                    if (full) onInspectSymbol(full);
                  }}
                >
                  {topDirectionalChart.map((d) => (
                    <Cell
                      key={d.fullSymbol}
                      fill={d.score >= 0 ? '#0ECB81' : '#F6465D'}
                      fillOpacity={0.85}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Sortable Trend Classification Table */}
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[960px]">
              <thead>
                <tr className="border-b border-white/[0.07] bg-[#06070A] text-[11px] font-medium text-[#9DA7B5] uppercase tracking-wider">
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleTrendSort('symbol')}
                      className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                    >
                      Asset <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-right">Price</th>
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleTrendSort('change24hPct')}
                      className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                    >
                      24h % <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3">Regime</th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleTrendSort('directionScore')}
                      className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                    >
                      Direction / Str. <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3">Structure &amp; MA Stack</th>
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleTrendSort('slopePct')}
                      className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                    >
                      Slope % <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3">5-TF Alignment</th>
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleTrendSort('rsi')}
                      className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                    >
                      RSI <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs">
                {filteredTrends.map((row) => {
                  const u = universeBadge(row.universe);
                  const regMeta = REGIME_META[row.regime];
                  const isPos = row.directionScore >= 0;
                  const magPct = Math.min(100, Math.abs(row.directionScore));
                  return (
                    <tr
                      key={row.symbol}
                      className="hover:bg-white/[0.025] transition-colors"
                    >
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${u.cls}`}
                          >
                            {u.label}
                          </span>
                          <div>
                            <div className="font-semibold text-[#F8FAFC] font-mono">
                              {row.symbol}
                            </div>
                            <div className="text-[11px] text-[#64748B] truncate max-w-[140px]">
                              {row.name}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#F8FAFC]">
                        {formatAssetPrice(row.price, row.currency, row.decimals)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-medium ${
                          row.change24hPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {formatPct(row.change24hPct)}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border ${regMeta.badge}`}
                        >
                          {row.regime}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="w-28 space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                            <span className={isPos ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                              {row.directionScore > 0 ? '+' : ''}
                              {row.directionScore.toFixed(0)}
                            </span>
                            <span className="text-[#64748B]">
                              Str {row.strengthScore.toFixed(0)}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-sm bg-[#06070A] overflow-hidden flex">
                            <div className="w-1/2 flex justify-end border-r border-white/[0.15]">
                              {!isPos && (
                                <div
                                  className="h-full bg-[#F6465D]"
                                  style={{ width: `${magPct}%` }}
                                />
                              )}
                            </div>
                            <div className="w-1/2 flex justify-start">
                              {isPos && (
                                <div
                                  className="h-full bg-[#0ECB81]"
                                  style={{ width: `${magPct}%` }}
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="text-[#E2E8F0] font-medium text-[11px]">
                          {row.structure}
                        </div>
                        <div className="text-[10px] text-[#64748B] truncate max-w-[155px]">
                          {row.maAlignment}
                        </div>
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                          row.slopePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {row.slopePct > 0 ? '+' : ''}
                        {row.slopePct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1">
                          {row.mtf.map((tf) => {
                            const cls =
                              tf.bias === 'BULL'
                                ? 'bg-[#0ECB81]/20 text-[#0ECB81] border-[#0ECB81]/35'
                                : tf.bias === 'BEAR'
                                  ? 'bg-[#F6465D]/20 text-[#F6465D] border-[#F6465D]/35'
                                  : 'bg-white/[0.05] text-[#64748B] border-white/[0.08]';
                            return (
                              <span
                                key={tf.tf}
                                title={`${tf.tf}: ${tf.verdict} (RSI ${tf.rsi.toFixed(0)})`}
                                className={`px-1 py-0.5 rounded-sm text-[9px] font-mono font-semibold border ${cls}`}
                              >
                                {tf.tf}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                          row.rsi >= 68
                            ? 'text-[#F0B90B]'
                            : row.rsi <= 32
                              ? 'text-[#38BDF8]'
                              : 'text-[#CBD5E1]'
                        }`}
                      >
                        {row.rsi.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onInspectSymbol(row.symbol)}
                            className="px-2 py-1 rounded text-[11px] font-medium bg-[#38BDF8]/12 text-[#38BDF8] border border-[#38BDF8]/30 hover:bg-[#38BDF8]/20 transition-colors"
                          >
                            Analyze
                          </button>
                          <button
                            type="button"
                            onClick={() => onJumpToModule(row.jumpModule, row.symbol)}
                            className="inline-flex items-center gap-0.5 px-2 py-1 rounded text-[11px] font-medium bg-white/[0.04] text-[#CBD5E1] border border-white/[0.08] hover:text-[#F8FAFC] hover:border-white/[0.2] transition-colors"
                          >
                            Trade <ArrowUpRight className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredTrends.length === 0 && (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-xs text-[#64748B]">
                      No assets match the current market and regime filters.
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
  // VIEW 2: VOLATILITY DETECTION
  // =========================================================================
  return (
    <div className="space-y-4">
      {renderUniverseBar(handleExportVol, `${filteredVol.length} / ${scopedVol.length} assets`)}

      {/* Coiled Squeeze Breakout Candidates Highlight Strip */}
      <div className="rounded-xl border border-[#F0B90B]/25 bg-[#0B0E13] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
              <Flame className="w-4 h-4 text-[#F0B90B]" />
              Coiled Squeeze Breakout Candidates
            </h3>
            <p className="text-[11px] text-[#9DA7B5] mt-0.5">
              Tightest Bollinger Band compressions poised for directional expansion across all live markets.
            </p>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-[#F0B90B]">
            {volCounts.Squeeze} active squeezes detected
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {squeezeCandidates.map((row) => {
            const u = universeBadge(row.universe);
            const biasIcon =
              row.breakoutBias === 'UP' ? (
                <ArrowUpRight className="w-3.5 h-3.5 text-[#0ECB81]" />
              ) : row.breakoutBias === 'DOWN' ? (
                <ArrowDownRight className="w-3.5 h-3.5 text-[#F6465D]" />
              ) : (
                <Minus className="w-3.5 h-3.5 text-[#9DA7B5]" />
              );
            const biasCls =
              row.breakoutBias === 'UP'
                ? 'text-[#0ECB81] bg-[#0ECB81]/12 border-[#0ECB81]/30'
                : row.breakoutBias === 'DOWN'
                  ? 'text-[#F6465D] bg-[#F6465D]/12 border-[#F6465D]/30'
                  : 'text-[#9DA7B5] bg-white/[0.05] border-white/[0.1]';
            return (
              <button
                key={row.symbol}
                type="button"
                onClick={() => onInspectSymbol(row.symbol)}
                className="text-left rounded-lg border border-white/[0.08] bg-[#06070A] p-3 hover:border-[#F0B90B]/45 transition-colors space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-bold text-sm text-[#F8FAFC]">
                        {row.symbol}
                      </span>
                      <span
                        className={`px-1 py-0.5 rounded text-[9px] font-semibold border ${u.cls}`}
                      >
                        {u.label}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#9DA7B5] mt-0.5">
                      {formatAssetPrice(row.price, row.currency, row.decimals)}
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${biasCls}`}
                  >
                    {biasIcon}
                    {row.breakoutBias}
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                    <span className="text-[#9DA7B5]">Squeeze Score</span>
                    <span className="font-bold text-[#F0B90B]">{row.squeezeScore.toFixed(0)}/100</span>
                  </div>
                  <div className="h-1.5 rounded-sm bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full bg-[#F0B90B]"
                      style={{ width: `${Math.min(100, row.squeezeScore)}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#9DA7B5]">
                  <span>BBW {row.bbWidthPct.toFixed(2)}%</span>
                  <span>Pctl {row.bbWidthPercentile.toFixed(0)}th</span>
                  <span>ATR {row.atrPct.toFixed(2)}%</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 6-State Distribution KPI Filter Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {VOL_ORDER.map((st) => {
          const meta = VOL_META[st];
          const count = volCounts[st];
          const active = volFilter === st;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setVolFilter((cur) => (cur === st ? 'ALL' : st))}
              className={`text-left rounded-lg p-3 border transition-colors ${
                active
                  ? 'bg-[#111824] border-[#38BDF8]/50'
                  : 'bg-[#0B0E13] border-white/[0.07] hover:border-white/[0.15]'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className={`text-[11px] font-semibold ${meta.text}`}>{st}</span>
                <span
                  className="w-2 h-2 rounded-sm shrink-0"
                  style={{ backgroundColor: meta.bar }}
                />
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#F8FAFC] mt-1">
                {count}
              </div>
              <div className="text-[10px] text-[#64748B] truncate mt-0.5">{meta.desc}</div>
            </button>
          );
        })}
      </div>

      {/* Volatility Comparison BarChart */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
              <Gauge className="w-4 h-4 text-[#F0B90B]" />
              {volChartMetric === 'atrPct'
                ? 'Top Realized Range — ATR % of Price'
                : 'Tightest Volatility Coils — Squeeze Score (0–100)'}
            </h3>
            <p className="text-[11px] text-[#9DA7B5]">
              Bar color maps directly to detected volatility regime. Click any bar to inspect.
            </p>
          </div>
          <div className="inline-flex rounded-md border border-white/[0.08] bg-[#06070A] p-0.5">
            <button
              type="button"
              onClick={() => setVolChartMetric('atrPct')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                volChartMetric === 'atrPct'
                  ? 'bg-[#38BDF8]/15 text-[#38BDF8]'
                  : 'text-[#9DA7B5] hover:text-[#F8FAFC]'
              }`}
            >
              ATR %
            </button>
            <button
              type="button"
              onClick={() => setVolChartMetric('squeezeScore')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                volChartMetric === 'squeezeScore'
                  ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                  : 'text-[#9DA7B5] hover:text-[#F8FAFC]'
              }`}
            >
              Squeeze /100
            </button>
          </div>
        </div>
        <div className="w-full" style={{ height: 216 }}>
          <ResponsiveContainer width="100%" height={216}>
            <BarChart data={volChartData} margin={{ top: 8, right: 12, left: -16, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
              <XAxis
                dataKey="symbol"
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
                formatter={(val) => {
                  const num = Number(Array.isArray(val) ? val[0] : (val ?? 0));
                  return volChartMetric === 'atrPct'
                    ? [`${num.toFixed(2)}%`, 'ATR %']
                    : [`${num.toFixed(0)} / 100`, 'Squeeze Score'];
                }}
                labelFormatter={(label, payload) => {
                  const row = payload?.[0]?.payload as { state?: string; bbWidth?: number } | undefined;
                  if (!row) return String(label);
                  return `${label} · ${row.state ?? ''} (BBW ${(row.bbWidth ?? 0).toFixed(2)}%)`;
                }}
              />
              <Bar
                dataKey="value"
                radius={[3, 3, 0, 0]}
                className="cursor-pointer"
                onClick={(entry) => {
                  const full = (entry as { fullSymbol?: string })?.fullSymbol;
                  if (full) onInspectSymbol(full);
                }}
              >
                {volChartData.map((d) => (
                  <Cell key={d.fullSymbol} fill={d.barColor} fillOpacity={0.88} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Sortable Volatility Table */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
        {volFilter !== 'ALL' && (
          <div className="flex items-center justify-between px-4 py-2 border-b border-white/[0.06] bg-[#06070A] text-[11px] text-[#9DA7B5]">
            <span className="inline-flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-[#38BDF8]" />
              Showing state: <strong className="text-[#F8FAFC]">{volFilter}</strong>
            </span>
            <button
              type="button"
              onClick={() => setVolFilter('ALL')}
              className="text-[#38BDF8] hover:underline"
            >
              Show all states
            </button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[980px]">
            <thead>
              <tr className="border-b border-white/[0.07] bg-[#06070A] text-[11px] font-medium text-[#9DA7B5] uppercase tracking-wider">
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleVolSort('symbol')}
                    className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                  >
                    Asset <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">Price</th>
                <th className="py-2.5 px-3">State</th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleVolSort('atrPct')}
                    className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                  >
                    ATR % / Bar <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">Exp. Session</th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleVolSort('annualizedVolPct')}
                    className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                  >
                    Ann. Vol % <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleVolSort('bbWidthPct')}
                    className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                  >
                    BB Width &amp; Pctl <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleVolSort('volumeRatio')}
                    className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                  >
                    Vol Ratio <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleVolSort('squeezeScore')}
                    className="inline-flex items-center gap-1 hover:text-[#F8FAFC]"
                  >
                    Squeeze /100 <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-xs">
              {filteredVol.map((row) => {
                const u = universeBadge(row.universe);
                const meta = VOL_META[row.state];
                return (
                  <tr key={row.symbol} className="hover:bg-white/[0.025] transition-colors">
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${u.cls}`}
                        >
                          {u.label}
                        </span>
                        <div>
                          <div className="font-semibold text-[#F8FAFC] font-mono">{row.symbol}</div>
                          <div className="text-[11px] text-[#64748B] truncate max-w-[140px]">
                            {row.name}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#F8FAFC]">
                      {formatAssetPrice(row.price, row.currency, row.decimals)}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${meta.badge}`}
                      >
                        {row.state === 'Squeeze' && <Sparkles className="w-3 h-3" />}
                        {row.state === 'Spike Alert' && <TrendingDown className="w-3 h-3" />}
                        {row.state}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      <div className="text-[#F8FAFC] font-medium">{row.atrPct.toFixed(2)}%</div>
                      <div className="text-[10px] text-[#64748B]">
                        ±{formatAssetPrice(row.expectedBarMove, row.currency, row.decimals)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                      ±{formatAssetPrice(row.expectedSessionMove, row.currency, row.decimals)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                      {row.annualizedVolPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="w-28 space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                          <span className="text-[#E2E8F0]">{row.bbWidthPct.toFixed(2)}%</span>
                          <span className="text-[#64748B]">{row.bbWidthPercentile.toFixed(0)}p</span>
                        </div>
                        <div className="h-1.5 w-full rounded-sm bg-[#06070A] overflow-hidden">
                          <div
                            className="h-full"
                            style={{
                              width: `${Math.min(100, Math.max(4, row.bbWidthPercentile))}%`,
                              backgroundColor: meta.bar,
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-medium ${
                        row.volumeRatio >= 1.5
                          ? 'text-[#0ECB81]'
                          : row.volumeRatio <= 0.7
                            ? 'text-[#64748B]'
                            : 'text-[#CBD5E1]'
                      }`}
                    >
                      {row.volumeRatio.toFixed(2)}x
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      <span
                        className={`font-semibold ${
                          row.squeezeScore >= 70
                            ? 'text-[#F0B90B]'
                            : row.squeezeScore >= 45
                              ? 'text-[#38BDF8]'
                              : 'text-[#9DA7B5]'
                        }`}
                      >
                        {row.squeezeScore.toFixed(0)}
                      </span>
                      <span className="text-[10px] text-[#64748B] ml-1">
                        {row.breakoutBias === 'UP' ? '↑' : row.breakoutBias === 'DOWN' ? '↓' : '·'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onInspectSymbol(row.symbol)}
                          className="px-2 py-1 rounded text-[11px] font-medium bg-[#38BDF8]/12 text-[#38BDF8] border border-[#38BDF8]/30 hover:bg-[#38BDF8]/20 transition-colors"
                        >
                          Analyze
                        </button>
                        <button
                          type="button"
                          onClick={() => onJumpToModule(row.jumpModule, row.symbol)}
                          className="inline-flex items-center gap-0.5 px-2 py-1 rounded text-[11px] font-medium bg-white/[0.04] text-[#CBD5E1] border border-white/[0.08] hover:text-[#F8FAFC] hover:border-white/[0.2] transition-colors"
                        >
                          Trade <ArrowUpRight className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredVol.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-xs text-[#64748B]">
                    No assets match the current market and volatility state filters.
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
