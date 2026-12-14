import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Layers,
  Scale,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { StockAsset } from '../../types/trading';
import { KES_PER_USDT, formatCompactNumber, formatPct } from '../../utils/format';
import {
  computeFundamentalScore,
  formatEquityPrice,
  formatEquityShortPrice,
  getEquityMarket,
  getFundamentalProfile,
  isNseAsset,
} from '../../utils/equityFundamentals';

interface FundamentalAnalysisPanelProps {
  activeStock: StockAsset;
  allStocks: StockAsset[];
  onSelectStock: (symbol: string) => void;
}

function gradeTone(grade: string): string {
  if (grade.startsWith('A')) return 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/40';
  if (grade.startsWith('B')) return 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40';
  if (grade.startsWith('C')) return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/40';
  return 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/40';
}

function barTone(score: number): string {
  if (score >= 76) return 'bg-[#0ECB81]';
  if (score >= 58) return 'bg-[#F0B90B]';
  return 'bg-[#F6465D]';
}

export const FundamentalAnalysisPanel: React.FC<FundamentalAnalysisPanelProps> = ({
  activeStock,
  allStocks,
  onSelectStock,
}) => {
  const isNse = isNseAsset(activeStock);
  const isEtf = activeStock.assetType === 'ETF';
  const profile = useMemo(() => getFundamentalProfile(activeStock), [activeStock]);
  const scorecard = useMemo(
    () => computeFundamentalScore(activeStock, profile),
    [activeStock, profile]
  );

  const safePrice = activeStock.price > 0 ? activeStock.price : 1;
  const upsidePct = ((activeStock.analystTarget - safePrice) / safePrice) * 100;

  // 52W Range + target diagram positions
  const rangeMin = Math.min(activeStock.low52w, activeStock.price, activeStock.analystTarget);
  const rangeMax = Math.max(activeStock.high52w, activeStock.price, activeStock.analystTarget);
  const rangeSpan = Math.max(0.01, rangeMax - rangeMin);
  const curPosPct = ((activeStock.price - rangeMin) / rangeSpan) * 100;
  const targetPosPct = ((activeStock.analystTarget - rangeMin) / rangeSpan) * 100;

  // Analyst distribution totals
  const votes = profile.analystVotes;
  const totalVotes = Math.max(1, votes.strongBuy + votes.buy + votes.hold + votes.sell);
  const voteSegments = [
    { label: 'Strong Buy', count: votes.strongBuy, pct: (votes.strongBuy / totalVotes) * 100, color: '#0ECB81' },
    { label: 'Buy', count: votes.buy, pct: (votes.buy / totalVotes) * 100, color: '#34D399' },
    { label: 'Hold', count: votes.hold, pct: (votes.hold / totalVotes) * 100, color: '#F0B90B' },
    { label: 'Sell', count: votes.sell, pct: (votes.sell / totalVotes) * 100, color: '#F6465D' },
  ];

  // Peer comparison: same market & same asset type / sector prioritized
  const peers = useMemo(() => {
    const activeMarket = getEquityMarket(activeStock);
    const samePool = allStocks.filter(
      (s) =>
        s.symbol !== activeStock.symbol &&
        getEquityMarket(s) === activeMarket &&
        s.assetType === activeStock.assetType
    );
    const sameSector = samePool.filter((s) => s.sector === activeStock.sector);
    const otherSector = samePool.filter((s) => s.sector !== activeStock.sector);
    return [activeStock, ...sameSector, ...otherSector].slice(0, 6);
  }, [activeStock, allStocks]);

  return (
    <div className="p-4 sm:p-5 space-y-5">
      {/* Header Summary + Composite Score */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Composite Fundamental Scorecard */}
        <div className="xl:col-span-5 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-semibold text-[#F8FAFC]">
                  {activeStock.symbol} Fundamental Score
                </h3>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-sm bg-white/[0.06] text-[#CBD5E1]">
                  {isNse ? 'NSE Kenya' : isEtf ? 'US ETF' : activeStock.exchange}
                </span>
              </div>
              <p className="text-[11px] text-[#848E9C] mt-1 leading-relaxed">
                {profile.summary}
              </p>
            </div>
            <div
              className={`shrink-0 border rounded-lg px-3 py-2 text-center font-mono tabular-nums ${gradeTone(
                scorecard.grade
              )}`}
            >
              <div className="text-lg font-bold leading-none">{scorecard.grade}</div>
              <div className="text-[10px] mt-1 opacity-90">{scorecard.total}/100</div>
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-white/[0.07]">
            {scorecard.pillars.map((p) => (
              <div key={p.label} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#CBD5E1] font-medium">{p.label}</span>
                  <div className="font-mono tabular-nums flex items-center gap-2">
                    <span className="text-[10px] text-[#6E7785]">{p.detail}</span>
                    <span className="text-[#F8FAFC] font-semibold w-6 text-right">{p.score}</span>
                  </div>
                </div>
                <div className="h-1.5 rounded-sm bg-white/[0.07] overflow-hidden">
                  <div
                    className={`h-full ${barTone(p.score)}`}
                    style={{ width: `${p.score}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="pt-2.5 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-[#9DA7B5]">
              <Calendar className="w-3.5 h-3.5 text-[#F0B90B]" />
              <span>{profile.nextEventLabel}:</span>
              <span className="font-mono text-[#F8FAFC]">{profile.nextEventDate}</span>
            </span>
            <span className="font-mono text-[10px] text-[#848E9C]">
              Div: {profile.dividendFrequency}
            </span>
          </div>
        </div>

        {/* Key Fundamental Ratios + Analyst Consensus + 52W Target */}
        <div className="xl:col-span-7 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold text-[#F8FAFC]">
                {isEtf ? 'Fund Structure & Trailing Returns' : 'Valuation, Profitability & Health Ratios'}
              </h3>
              <p className="text-[11px] text-[#6E7785]">
                {isNse
                  ? `Quoted in KSh · FX equiv ≈ $${(activeStock.price / KES_PER_USDT).toFixed(3)} USD (1 USD = KSh ${KES_PER_USDT.toFixed(2)})`
                  : `Quoted in USD · FX equiv ≈ KSh ${(activeStock.price * KES_PER_USDT).toLocaleString('en-US', { maximumFractionDigits: 0 })}`}
              </p>
            </div>
            <div className="text-right font-mono tabular-nums">
              <div className="text-xs font-semibold text-[#F8FAFC]">
                {formatEquityPrice(activeStock.price, activeStock)}
              </div>
              <div className="text-[10px] text-[#848E9C]">
                12M PT {formatEquityPrice(activeStock.analystTarget, activeStock)} (
                <span className={upsidePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                  {formatPct(upsidePct)}
                </span>
                )
              </div>
            </div>
          </div>

          {/* Ratios Grid */}
          {isEtf ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums text-xs">
              {[
                { label: 'Fund AUM', value: activeStock.marketCap },
                { label: 'Expense Ratio', value: activeStock.expenseRatio ?? '—', tone: 'text-[#0ECB81]' },
                { label: 'Holdings Count', value: String(profile.holdingsCount ?? '—') },
                { label: 'P/E Ratio', value: activeStock.peRatio },
                { label: 'Distribution Yield', value: activeStock.dividendYield > 0 ? `${activeStock.dividendYield.toFixed(2)}%` : 'None', tone: activeStock.dividendYield > 0 ? 'text-[#F0B90B]' : undefined },
                { label: '1Y Return', value: profile.return1YPct ? formatPct(profile.return1YPct) : '—', tone: (profile.return1YPct ?? 0) >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]' },
                { label: '3Y Ann. Return', value: profile.return3YPct ? formatPct(profile.return3YPct) : 'New' },
                { label: '5Y Ann. Return', value: profile.return5YPct ? formatPct(profile.return5YPct) : 'New' },
              ].map((stat) => (
                <div key={stat.label} className="rounded-md border border-white/[0.06] bg-[#0B0E13] px-3 py-2">
                  <div className="font-sans text-[10px] text-[#6E7785]">{stat.label}</div>
                  <div className={`mt-0.5 font-semibold ${stat.tone ?? 'text-[#EAECEF]'}`}>
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums text-xs">
              {[
                { label: 'Market Cap', value: activeStock.marketCap },
                { label: 'P/E (TTM)', value: activeStock.peRatio },
                { label: 'Forward P/E', value: profile.forwardPe ? `${profile.forwardPe.toFixed(1)}x` : '—' },
                { label: 'Price / Book', value: profile.pbRatio ? `${profile.pbRatio.toFixed(2)}x` : '—' },
                {
                  label: 'EPS (TTM)',
                  value:
                    profile.epsTtm !== undefined
                      ? formatEquityPrice(profile.epsTtm, activeStock)
                      : '—',
                },
                {
                  label: 'Rev Growth YoY',
                  value:
                    profile.revGrowthYoYPct !== undefined
                      ? formatPct(profile.revGrowthYoYPct)
                      : '—',
                  tone: (profile.revGrowthYoYPct ?? 0) >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]',
                },
                {
                  label: 'ROE %',
                  value: profile.roePct !== undefined ? `${profile.roePct.toFixed(1)}%` : '—',
                  tone: (profile.roePct ?? 0) >= 18 ? 'text-[#0ECB81]' : undefined,
                },
                {
                  label: 'Net Margin',
                  value: profile.netMarginPct !== undefined ? `${profile.netMarginPct.toFixed(1)}%` : '—',
                },
                {
                  label: 'Gross Margin',
                  value: profile.grossMarginPct !== undefined ? `${profile.grossMarginPct.toFixed(1)}%` : '—',
                },
                {
                  label: 'Debt / Equity',
                  value: profile.debtToEquity !== undefined ? `${profile.debtToEquity.toFixed(2)}x` : '—',
                },
                {
                  label: 'FCF Yield',
                  value: profile.fcfYieldPct !== undefined ? `${profile.fcfYieldPct.toFixed(1)}%` : '—',
                },
                {
                  label: 'Div Yield / Payout',
                  value:
                    activeStock.dividendYield > 0
                      ? `${activeStock.dividendYield.toFixed(2)}%${profile.payoutRatioPct ? ` (${profile.payoutRatioPct.toFixed(0)}%)` : ''}`
                      : 'None',
                  tone: activeStock.dividendYield > 0 ? 'text-[#F0B90B]' : undefined,
                },
              ].map((stat) => (
                <div key={stat.label} className="rounded-md border border-white/[0.06] bg-[#0B0E13] px-2.5 py-2">
                  <div className="font-sans text-[10px] text-[#6E7785]">{stat.label}</div>
                  <div className={`mt-0.5 text-[11px] font-semibold truncate ${stat.tone ?? 'text-[#EAECEF]'}`}>
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 52W Range + Target Position Bar (Zero rounded-full!) */}
          <div className="space-y-1.5 pt-1">
            <div className="flex justify-between text-[10px] font-mono tabular-nums text-[#848E9C]">
              <span>52W Low {formatEquityPrice(activeStock.low52w, activeStock)}</span>
              <span>Live {formatEquityPrice(activeStock.price, activeStock)}</span>
              <span>52W High {formatEquityPrice(activeStock.high52w, activeStock)}</span>
            </div>
            <div className="relative h-2 rounded-sm bg-white/[0.08]">
              <div
                className="absolute top-0 bottom-0 rounded-sm bg-[#F0B90B]/35"
                style={{
                  left: `${Math.min(curPosPct, targetPosPct)}%`,
                  width: `${Math.max(1.5, Math.abs(targetPosPct - curPosPct))}%`,
                }}
              />
              <div
                title={`Current: ${formatEquityPrice(activeStock.price, activeStock)}`}
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-3.5 rounded-xs bg-[#F8FAFC] border border-[#06070A]"
                style={{ left: `${curPosPct}%` }}
              />
              <div
                title={`12M Target: ${formatEquityPrice(activeStock.analystTarget, activeStock)}`}
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-3.5 rounded-xs bg-[#0ECB81] border border-[#06070A]"
                style={{ left: `${targetPosPct}%` }}
              />
            </div>
          </div>

          {/* Analyst Consensus Vote Bar */}
          <div className="pt-2.5 border-t border-white/[0.07] space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#CBD5E1] font-medium">
                Analyst Coverage ({totalVotes} ratings) ·{' '}
                <span className="text-[#0ECB81]">{activeStock.analystRating}</span>
              </span>
              <span className="font-mono text-[10px] text-[#848E9C]">
                {(((votes.strongBuy + votes.buy) / totalVotes) * 100).toFixed(0)}% Buy-side
              </span>
            </div>
            <div className="h-2 rounded-sm overflow-hidden flex bg-white/[0.06]">
              {voteSegments.map((seg) =>
                seg.count > 0 ? (
                  <div
                    key={seg.label}
                    title={`${seg.label}: ${seg.count} (${seg.pct.toFixed(0)}%)`}
                    style={{ width: `${seg.pct}%`, backgroundColor: seg.color }}
                    className="h-full"
                  />
                ) : null
              )}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] font-mono tabular-nums text-[#848E9C]">
              {voteSegments.map((seg) => (
                <span key={seg.label} className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs" style={{ backgroundColor: seg.color }} />
                  <span>{seg.label}: {seg.count}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Middle Row: Quarterly Revenue & Net Income (OR ETF Top Holdings) + Thesis/Risks */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-3">
          {isEtf && profile.topHoldings ? (
            <>
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#F0B90B]" />
                    <span>Top Constituents &amp; Index Weight</span>
                  </h3>
                  <p className="text-[11px] text-[#6E7785]">
                    Benchmark: {profile.trackingIndex ?? 'Broad Index'} · {profile.holdingsCount ?? 1} total positions
                  </p>
                </div>
                <span className="text-[10px] font-mono text-[#848E9C]">
                  Top {profile.topHoldings.length}:{' '}
                  {profile.topHoldings.reduce((s, h) => s + h.weightPct, 0).toFixed(1)}%
                </span>
              </div>
              <div className="space-y-3 pt-1">
                {profile.topHoldings.map((h) => {
                  const linkable = allStocks.some((st) => st.symbol === h.symbol);
                  return (
                    <div key={h.symbol} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          {linkable ? (
                            <button
                              type="button"
                              onClick={() => onSelectStock(h.symbol)}
                              className="font-mono font-semibold text-[#F0B90B] hover:underline cursor-pointer"
                            >
                              {h.symbol}
                            </button>
                          ) : (
                            <span className="font-mono font-semibold text-[#F8FAFC]">{h.symbol}</span>
                          )}
                          <span className="text-[#848E9C] truncate text-[11px]">{h.name}</span>
                        </div>
                        <span className="font-mono tabular-nums text-[#EAECEF] font-medium shrink-0">
                          {h.weightPct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-sm bg-white/[0.07] overflow-hidden">
                        <div
                          className="h-full bg-[#F0B90B]"
                          style={{ width: `${Math.min(100, Math.max(3, h.weightPct))}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-[#0ECB81]" />
                    <span>
                      {activeStock.symbol} Revenue vs Net Income ({profile.revenueUnitLabel ?? '$B'})
                    </span>
                  </h3>
                  <p className="text-[11px] text-[#6E7785]">
                    Reported recent periods showing top-line growth &amp; earnings conversion
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[10px] font-mono text-[#848E9C]">
                  <span className="text-[#38BDF8]">■ Revenue</span>
                  <span className="text-[#0ECB81]">■ Net Income</span>
                </div>
              </div>
              <div className="w-full">
                <ResponsiveContainer width="100%" height={200} minWidth={0}>
                  <BarChart
                    data={profile.quarterly ?? []}
                    margin={{ top: 8, right: 12, left: -8, bottom: 0 }}
                  >
                    <CartesianGrid stroke="rgba(255,255,255,0.04)" vertical={false} />
                    <XAxis
                      dataKey="quarter"
                      tick={{ fill: '#848E9C', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: '#6E7785', fontSize: 10, fontFamily: 'JetBrains Mono' }}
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
                      formatter={(val: unknown, name: unknown) => [
                        `${Number(val).toFixed(2)} ${profile.revenueUnitLabel ?? '$B'}`,
                        name === 'revenue' ? 'Revenue' : 'Net Income',
                      ]}
                    />
                    <Bar dataKey="revenue" fill="#38BDF8" fillOpacity={0.85} radius={[3, 3, 0, 0]} barSize={24} />
                    <Bar dataKey="netIncome" fill="#0ECB81" fillOpacity={0.9} radius={[3, 3, 0, 0]} barSize={24} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
        </div>

        {/* Deterministic Thesis Drivers & Risk Checkpoints */}
        <div className="xl:col-span-5 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-4">
          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-[#0ECB81] flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Key Fundamental Drivers</span>
            </h4>
            <ul className="space-y-2 text-xs text-[#CBD5E1]">
              {profile.bullDrivers.map((item) => (
                <li
                  key={item}
                  className="rounded-md border border-[#0ECB81]/20 bg-[#0ECB81]/[0.04] px-3 py-2 leading-relaxed"
                >
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-2 pt-2 border-t border-white/[0.07]">
            <h4 className="text-xs font-semibold text-[#F59E0B] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Risk Factors &amp; Watch-Outs</span>
            </h4>
            <ul className="space-y-2 text-xs text-[#CBD5E1]">
              {profile.riskFactors.map((item) => (
                <li
                  key={item}
                  className="rounded-md border border-[#F59E0B]/20 bg-[#F59E0B]/[0.04] px-3 py-2 leading-relaxed"
                >
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Peer Valuation Comparison Table */}
      <div className="border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
            <Scale className="w-3.5 h-3.5 text-[#F0B90B]" />
            <span>
              Peer Valuation Comparison · {isNse ? 'NSE Kenya' : isEtf ? 'US ETFs' : 'US Equities'}
            </span>
          </h3>
          <span className="text-[11px] text-[#6E7785]">Tap any peer row to inspect fundamentals</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                <th className="py-2.5 px-4 font-medium">Ticker</th>
                <th className="py-2.5 px-3 font-medium">Sector</th>
                <th className="py-2.5 px-3 font-medium text-right">Price</th>
                <th className="py-2.5 px-3 font-medium text-right">Cap / AUM</th>
                <th className="py-2.5 px-3 font-medium text-right">{isEtf ? 'Exp. Ratio' : 'P/E'}</th>
                <th className="py-2.5 px-3 font-medium text-right">{isEtf ? '1Y Return' : 'ROE %'}</th>
                <th className="py-2.5 px-3 font-medium text-right">Div Yield</th>
                <th className="py-2.5 px-3 font-medium text-right">Volume</th>
                <th className="py-2.5 px-3 font-medium text-right">12M Target</th>
                <th className="py-2.5 px-4 font-medium text-right">Grade</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
              {peers.map((peer) => {
                const pProf = getFundamentalProfile(peer);
                const pScore = computeFundamentalScore(peer, pProf);
                const pUpside =
                  peer.price > 0 ? ((peer.analystTarget - peer.price) / peer.price) * 100 : 0;
                const isCur = peer.symbol === activeStock.symbol;
                return (
                  <tr
                    key={peer.symbol}
                    onClick={() => onSelectStock(peer.symbol)}
                    className={`cursor-pointer transition-colors ${
                      isCur ? 'bg-[#403310]/35' : 'hover:bg-white/[0.025]'
                    }`}
                  >
                    <td className="py-2.5 px-4 font-sans">
                      <div className="font-semibold text-[#F8FAFC]">
                        {peer.symbol}
                        {isCur && <span className="ml-1.5 text-[10px] text-[#F0B90B]">Active</span>}
                      </div>
                      <div className="text-[10px] text-[#6E7785] truncate max-w-[150px]">{peer.name}</div>
                    </td>
                    <td className="py-2.5 px-3 font-sans text-[#9DA7B5]">{peer.sector}</td>
                    <td className="py-2.5 px-3 text-right text-[#F8FAFC]">
                      {formatEquityPrice(peer.price, peer)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#CBD5E1]">{peer.marketCap}</td>
                    <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                      {isEtf ? peer.expenseRatio ?? '—' : peer.peRatio}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#0ECB81]">
                      {isEtf
                        ? pProf.return1YPct !== undefined
                          ? formatPct(pProf.return1YPct)
                          : '—'
                        : pProf.roePct !== undefined
                          ? `${pProf.roePct.toFixed(1)}%`
                          : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#F0B90B]">
                      {peer.dividendYield > 0 ? `${peer.dividendYield.toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#848E9C]">
                      {formatCompactNumber(peer.volume24h)}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <span className="text-[#EAECEF]">
                        {formatEquityShortPrice(peer.analystTarget, peer)}
                      </span>{' '}
                      <span className={`text-[10px] ${pUpside >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                        {formatPct(pUpside)}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <span className={`inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded-sm border ${gradeTone(pScore.grade)}`}>
                        {pScore.grade} ({pScore.total})
                      </span>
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
