import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Calculator,
  Download,
  Radar,
  RefreshCw,
  Scale,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  LiveP2PScanResponse,
  P2PArbitrageOpportunity,
} from '../../services/binanceClient';
import { FiatCurrency, P2PAd } from '../../types/trading';
import { downloadCsv, formatFiat, formatLocalDateKey } from '../../utils/format';
import { useAuth } from '../../contexts/AuthContext';

interface LiveP2PIntelligencePanelProps {
  fiat: FiatCurrency;
  scan: LiveP2PScanResponse | null;
  loading: boolean;
  error: string | null;
  autoScanSec: 0 | 30 | 60;
  onAutoScanSecChange: (sec: 0 | 30 | 60) => void;
  merchantOnly: boolean;
  onMerchantOnlyChange: (v: boolean) => void;
  sampleCapitalFiat: number;
  onSampleCapitalChange: (val: number) => void;
  makerFeePct: number;
  onMakerFeePctChange: (val: number) => void;
  onScanNow: () => void;
  onLoadCalcPair: (buyPrice: number, sellPrice: number, amountUsdt?: number) => void;
  onFilterRail: (rail: string) => void;
  onOpenOrderForAd: (ad: P2PAd) => void;
  adLookup: Map<string, P2PAd>;
}

function formatEatTime(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Nairobi',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(11, 19);
  }
}

export const LiveP2PIntelligencePanel: React.FC<LiveP2PIntelligencePanelProps> = ({
  fiat,
  scan,
  loading,
  error,
  autoScanSec,
  onAutoScanSecChange,
  merchantOnly,
  onMerchantOnlyChange,
  sampleCapitalFiat,
  onSampleCapitalChange,
  makerFeePct,
  onMakerFeePctChange,
  onScanNow,
  onLoadCalcPair,
  onFilterRail,
  onOpenOrderForAd,
  adLookup,
}) => {
  const auth = useAuth();
  const [subView, setSubView] = useState<'rails' | 'opportunities'>('rails');
  const [capitalDraft, setCapitalDraft] = useState<string>(String(sampleCapitalFiat));
  const [quotaWarning, setQuotaWarning] = useState<string | null>(null);

  const handleManualScanClick = async () => {
    setQuotaWarning(null);
    const q = await auth.consumeUsageQuota('p2pScans');
    if (!q.allowed) {
      setQuotaWarning(q.reason ?? 'Daily P2P live scan limit reached.');
      return;
    }
    onScanNow();
  };

  const fiatLabel = fiat === 'KES' ? 'KSh' : fiat;
  const priceDec = fiat === 'USD' || fiat === 'EUR' ? 3 : 2;
  const isLive = scan?.source === 'binance-p2p-live';

  // Keep draft synced when fiat switches to a new default capital
  React.useEffect(() => {
    setCapitalDraft(String(Math.round(sampleCapitalFiat)));
  }, [sampleCapitalFiat]);

  // Adjust server-side rail net profit for user's live maker fee & local capital
  const railRows = useMemo(() => {
    if (!scan) return [];
    return scan.railComparison.map((r) => {
      let netFiat: number | null = null;
      let netUsdt: number | null = null;
      let makerFeeFiat = 0;
      let grossFiat: number | null = null;
      if (r.bestBuy !== null && r.bestSell !== null && r.bestBuy > 0) {
        const units = sampleCapitalFiat / r.bestBuy;
        grossFiat = units * (r.bestSell - r.bestBuy);
        makerFeeFiat = sampleCapitalFiat * (makerFeePct / 100) * 2;
        netFiat = grossFiat - r.estFeeFiatForSample - makerFeeFiat;
        netUsdt = netFiat / r.bestBuy;
      }
      return {
        ...r,
        grossFiat,
        makerFeeFiat,
        netFiat,
        netUsdt,
      };
    });
  }, [scan, sampleCapitalFiat, makerFeePct]);

  // Adjust top turnaround opportunities with optional maker fee %
  const opportunities = useMemo(() => {
    if (!scan) return [];
    return scan.topOpportunities
      .map((op) => {
        const makerFeeFiat = op.sampleFiatCapital * (makerFeePct / 100) * 2;
        const netFiat = op.estGrossProfitFiat - op.estRailFeeFiat - makerFeeFiat;
        const netUsdt = op.buyPrice > 0 ? netFiat / op.buyPrice : 0;
        const netRoiPct = op.sampleFiatCapital > 0 ? (netFiat / op.sampleFiatCapital) * 100 : 0;
        return {
          ...op,
          makerFeeFiat,
          netFiat,
          netUsdt,
          netRoiPct,
        };
      })
      .sort((a, b) => b.netFiat - a.netFiat);
  }, [scan, makerFeePct]);

  const chartData = useMemo(() => {
    return railRows
      .filter((r) => r.bestBuy !== null || r.bestSell !== null)
      .slice(0, 7)
      .map((r) => ({
        rail: r.rail.replace('M-Pesa ', 'MP '),
        bestBuy: r.bestBuy,
        bestSell: r.bestSell,
      }));
  }, [railRows]);

  const chartDomain = useMemo<[number, number] | ['auto', 'auto']>(() => {
    const vals: number[] = [];
    for (const row of chartData) {
      if (typeof row.bestBuy === 'number' && row.bestBuy > 0) vals.push(row.bestBuy);
      if (typeof row.bestSell === 'number' && row.bestSell > 0) vals.push(row.bestSell);
    }
    if (vals.length === 0) return ['auto', 'auto'];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const pad = Math.max((max - min) * 0.25, min * 0.002);
    return [Number((min - pad).toFixed(priceDec)), Number((max + pad).toFixed(priceDec))];
  }, [chartData, priceDec]);

  const commitCapital = () => {
    const num = Number(capitalDraft);
    if (Number.isFinite(num) && num > 0) {
      onSampleCapitalChange(Math.round(num));
    } else {
      setCapitalDraft(String(Math.round(sampleCapitalFiat)));
    }
  };

  const handleExportComparison = () => {
    if (railRows.length === 0) return;
    downloadCsv(
      `p2p-${fiat.toLowerCase()}-usdt-scanner-${formatLocalDateKey(Date.now())}.csv`,
      [
        'Payment Rail',
        'Buy Ads',
        'Sell Ads',
        `Best Buy (${fiatLabel})`,
        `Best Sell (${fiatLabel})`,
        `Spread (${fiatLabel})`,
        'Spread (%)',
        'Buy Liquidity (USDT)',
        'Sell Liquidity (USDT)',
        `Rail Fee (${fiatLabel})`,
        `Est Net Profit (${fiatLabel})`,
        'Est Net Profit (USDT)',
      ],
      railRows.map((r) => [
        r.rail,
        r.buyAdCount,
        r.sellAdCount,
        r.bestBuy ?? '',
        r.bestSell ?? '',
        r.grossSpreadFiat ?? '',
        r.grossSpreadPct ?? '',
        r.buyLiquidityUsdt,
        r.sellLiquidityUsdt,
        r.estFeeFiatForSample,
        r.netFiat !== null ? r.netFiat.toFixed(2) : '',
        r.netUsdt !== null ? r.netUsdt.toFixed(2) : '',
      ])
    );
  };

  const handleQuickOrder = (op: P2PArbitrageOpportunity, leg: 'BUY' | 'SELL') => {
    const ad = adLookup.get(leg === 'BUY' ? op.buyAdId : op.sellAdId);
    if (ad) {
      onOpenOrderForAd(ad);
    }
  };

  const bestOpp = opportunities[0] ?? null;

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
      {/* Scanner Header & Controls */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Radar className="w-4 h-4 text-[#F0B90B] shrink-0" />
            <h3 className="text-sm font-semibold text-[#F8FAFC]">
              Live {fiatLabel}/USDT Scanner &amp; Rail Price Comparison
            </h3>
            <span
              className={`px-2 py-0.5 rounded-sm border font-mono text-[10px] font-semibold uppercase ${
                isLive
                  ? 'border-[#0ECB81]/35 bg-[#0ECB81]/12 text-[#0ECB81]'
                  : 'border-[#F0B90B]/35 bg-[#F0B90B]/12 text-[#F0B90B]'
              }`}
            >
              {isLive ? 'LIVE BINANCE P2P' : scan ? 'LOCAL DESK FALLBACK' : 'SCANNING…'}
            </span>
            {scan && (
              <span className="font-mono text-[10px] text-[#848E9C] tabular-nums">
                {formatEatTime(scan.fetchedAt)} EAT · {scan.latencyMs}ms
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#848E9C]">
            Compares real-time Binance P2P {fiatLabel}/USDT quotes by payment rail against{' '}
            <span className="font-mono text-[#EAECEF]">
              1 USD = {scan ? formatFiat(scan.fxRate, fiat) : '—'}
            </span>{' '}
            ({scan?.fxSource === 'open-er-api' ? 'live interbank FX' : 'reference FX'}) with M-Pesa tariff &amp; maker fee deductions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Verified Merchants Only Toggle */}
          <button
            type="button"
            onClick={() => onMerchantOnlyChange(!merchantOnly)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
              merchantOnly
                ? 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B]'
                : 'border-white/[0.09] bg-[#080A0F] text-[#9DA7B5] hover:text-[#EAECEF]'
            }`}
          >
            <BadgeCheck className="w-3.5 h-3.5" />
            <span>Merchants Only</span>
          </button>

          {/* Auto-scan interval */}
          <div className="inline-flex rounded-lg border border-white/[0.09] bg-[#080A0F] p-0.5 font-mono text-[10px]">
            {([0, 30, 60] as const).map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => onAutoScanSecChange(sec)}
                className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                  autoScanSec === sec
                    ? 'bg-white/[0.12] text-[#0ECB81] font-semibold'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {sec === 0 ? 'Manual' : `${sec}s`}
              </button>
            ))}
          </div>

          {railRows.length > 0 && (
            <button
              type="button"
              onClick={handleExportComparison}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/[0.09] bg-[#080A0F] hover:bg-white/[0.05] text-[11px] font-mono text-[#EAECEF] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">CSV</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleManualScanClick()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0ECB81]/40 bg-[#0ECB81]/12 hover:bg-[#0ECB81]/20 text-[11px] font-semibold text-[#0ECB81] cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Scan Now</span>
          </button>
        </div>
      </div>

      {quotaWarning && (
        <div className="px-4 sm:px-5 py-2 border-b border-[#F0B90B]/35 bg-[#181308] text-xs text-[#FEF3C7]">
          {quotaWarning}
        </div>
      )}

      {/* Parameter & Quick Net Profit Bar */}
      <div className="px-4 sm:px-5 py-3 border-b border-white/[0.06] bg-[#080A0F] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Sub-view switcher */}
          <div className="inline-flex rounded-lg border border-white/[0.09] bg-[#0B0E13] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setSubView('rails')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                subView === 'rails'
                  ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                  : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              <Scale className="w-3.5 h-3.5" />
              <span>Rail Comparison ({railRows.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('opportunities')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                subView === 'opportunities'
                  ? 'bg-[#0ECB81]/15 text-[#0ECB81]'
                  : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Est. Net Profit Pairs ({opportunities.length})</span>
            </button>
          </div>

          {/* Sample turnaround capital */}
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#848E9C]">
            <span>Capital ({fiatLabel}):</span>
            <input
              type="number"
              min="1"
              step="any"
              value={capitalDraft}
              onChange={(e) => setCapitalDraft(e.target.value)}
              onBlur={commitCapital}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitCapital();
              }}
              className="w-24 rounded-md border border-white/[0.1] bg-[#0B0E13] px-2 py-1 font-mono text-xs text-[#F8FAFC] tabular-nums focus:outline-none focus:border-[#F0B90B]/60"
            />
          </label>

          {/* Maker fee % selector */}
          <div className="inline-flex items-center gap-1.5 text-[11px] text-[#848E9C]">
            <span>Fee/leg:</span>
            <div className="inline-flex rounded-md border border-white/[0.09] bg-[#0B0E13] p-0.5 font-mono text-[10px]">
              {[0, 0.1, 0.2].map((fee) => (
                <button
                  key={fee}
                  type="button"
                  onClick={() => onMakerFeePctChange(fee)}
                  className={`px-1.5 py-0.5 rounded-sm cursor-pointer ${
                    makerFeePct === fee
                      ? 'bg-white/[0.12] text-[#F0B90B] font-semibold'
                      : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {fee}%
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Best estimated turnaround readout */}
        {bestOpp && (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="text-[#6E7785]">Top cycle est:</span>
            <span
              className={`font-semibold ${
                bestOpp.netFiat >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
              }`}
            >
              {bestOpp.netFiat >= 0 ? '+' : ''}
              {formatFiat(bestOpp.netFiat, fiat)} ({bestOpp.netUsdt >= 0 ? '+' : ''}$
              {bestOpp.netUsdt.toFixed(2)})
            </span>
            <span className="text-[#848E9C]">({bestOpp.netRoiPct.toFixed(2)}% ROI)</span>
          </div>
        )}
      </div>

      {error && (
        <div className="px-4 py-2.5 bg-[#F6465D]/10 border-b border-[#F6465D]/30 text-xs text-[#F6465D]">
          Scanner warning: {error}
        </div>
      )}

      {scan?.sourceNote && !error && (
        <div className="px-4 py-2 bg-[#F0B90B]/10 border-b border-[#F0B90B]/25 text-[11px] text-[#F0B90B]">
          {scan.sourceNote}
        </div>
      )}

      {/* Sub-view 1: Payment-Rail Price Comparison Matrix + Grouped Bar Chart */}
      {subView === 'rails' && (
        <div className="p-4 grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-8 overflow-x-auto rounded-lg border border-white/[0.06] bg-[#080A0F]">
            <table className="w-full text-left border-collapse font-mono text-[11px] tabular-nums">
              <thead>
                <tr className="border-b border-white/[0.07] text-[10px] text-[#6E7785] uppercase font-sans">
                  <th className="px-3 py-2 font-medium">Payment Rail</th>
                  <th className="px-3 py-2 font-medium text-right">Best Buy</th>
                  <th className="px-3 py-2 font-medium text-right">Best Sell</th>
                  <th className="px-3 py-2 font-medium text-right">Spread</th>
                  <th className="px-3 py-2 font-medium text-right">Depth (USDT)</th>
                  <th className="px-3 py-2 font-medium text-right">
                    Est. Net ({formatFiat(sampleCapitalFiat, fiat)})
                  </th>
                  <th className="px-3 py-2 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {railRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center font-sans text-xs text-[#6E7785]">
                      {loading
                        ? `Scanning live Binance P2P ${fiatLabel}/USDT order books…`
                        : 'No live payment-rail comparison data yet. Click Scan Now.'}
                    </td>
                  </tr>
                ) : (
                  railRows.map((row) => {
                    const hasBoth = row.bestBuy !== null && row.bestSell !== null;
                    const positiveNet = row.netFiat !== null && row.netFiat >= 0;
                    return (
                      <tr key={row.rail} className="hover:bg-white/[0.03] transition-colors">
                        <td className="px-3 py-2 font-sans">
                          <div className="font-semibold text-[#F8FAFC] text-xs">{row.rail}</div>
                          <div className="font-mono text-[10px] text-[#6E7785]">
                            {row.buyAdCount}B / {row.sellAdCount}S ads
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          {row.bestBuy !== null ? (
                            <div>
                              <div className="text-[#0ECB81] font-semibold">
                                {row.bestBuy.toFixed(priceDec)}
                              </div>
                              {row.bestBuyVsFxPct !== null && (
                                <div className="text-[10px] text-[#6E7785]">
                                  {row.bestBuyVsFxPct >= 0 ? '+' : ''}
                                  {row.bestBuyVsFxPct.toFixed(2)}% FX
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#4B5563]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {row.bestSell !== null ? (
                            <div>
                              <div className="text-[#EAECEF] font-semibold">
                                {row.bestSell.toFixed(priceDec)}
                              </div>
                              {row.bestSellVsFxPct !== null && (
                                <div className="text-[10px] text-[#6E7785]">
                                  {row.bestSellVsFxPct >= 0 ? '+' : ''}
                                  {row.bestSellVsFxPct.toFixed(2)}% FX
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#4B5563]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {row.grossSpreadPct !== null && row.grossSpreadFiat !== null ? (
                            <div>
                              <div
                                className={`font-semibold ${
                                  row.grossSpreadFiat >= 0 ? 'text-[#F0B90B]' : 'text-[#F6465D]'
                                }`}
                              >
                                {row.grossSpreadPct >= 0 ? '+' : ''}
                                {row.grossSpreadPct.toFixed(2)}%
                              </div>
                              <div className="text-[10px] text-[#6E7785]">
                                {row.grossSpreadFiat >= 0 ? '+' : ''}
                                {row.grossSpreadFiat.toFixed(priceDec)} {fiatLabel}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[#4B5563]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right text-[#9DA7B5]">
                          <div>B {Math.round(row.buyLiquidityUsdt).toLocaleString()}</div>
                          <div className="text-[10px] text-[#6E7785]">
                            S {Math.round(row.sellLiquidityUsdt).toLocaleString()}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          {row.netFiat !== null && row.netUsdt !== null ? (
                            <div>
                              <div
                                className={`font-semibold ${
                                  positiveNet ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                                }`}
                              >
                                {row.netFiat >= 0 ? '+' : ''}
                                {Math.round(row.netFiat).toLocaleString()} {fiatLabel}
                              </div>
                              <div className="text-[10px] text-[#6E7785]">
                                {row.netUsdt >= 0 ? '+' : ''}${row.netUsdt.toFixed(2)} · fee{' '}
                                {Math.round(row.estFeeFiatForSample + row.makerFeeFiat)}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[#4B5563]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-sans">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onFilterRail(row.rail)}
                              className="px-2 py-1 rounded-sm border border-white/[0.09] bg-white/[0.03] hover:bg-white/[0.08] text-[10px] text-[#EAECEF] cursor-pointer"
                            >
                              Filter
                            </button>
                            {hasBoth && row.bestBuy !== null && row.bestSell !== null && (
                              <button
                                type="button"
                                onClick={() =>
                                  onLoadCalcPair(
                                    row.bestBuy as number,
                                    row.bestSell as number,
                                    Number((sampleCapitalFiat / (row.bestBuy as number)).toFixed(2))
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-sm border border-[#F0B90B]/35 bg-[#F0B90B]/12 hover:bg-[#F0B90B]/20 text-[10px] font-medium text-[#F0B90B] cursor-pointer"
                              >
                                <Calculator className="w-3 h-3" />
                                <span>Calc</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Grouped Buy vs Sell Bar Chart */}
          <div className="xl:col-span-4 rounded-lg border border-white/[0.06] bg-[#080A0F] p-3 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-[#F8FAFC]">
                Buy vs Sell by Rail ({fiatLabel})
              </span>
              {scan && (
                <span className="font-mono text-[10px] text-[#848E9C]">
                  FX {scan.fxRate.toFixed(priceDec)}
                </span>
              )}
            </div>
            <div className="h-[220px] w-full">
              {chartData.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-[#6E7785]">
                  Waiting for live quotes…
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 6, right: 6, left: -14, bottom: 16 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="rail"
                      tick={{ fill: '#848E9C', fontSize: 9 }}
                      axisLine={false}
                      tickLine={false}
                      angle={-18}
                      textAnchor="end"
                      interval={0}
                    />
                    <YAxis
                      domain={chartDomain}
                      tick={{ fill: '#6E7785', fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0B0E13',
                        border: '1px solid rgba(255,255,255,0.12)',
                        borderRadius: '6px',
                        fontSize: '11px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '10px', paddingTop: '6px' }} />
                    <Bar dataKey="bestBuy" name="Best Buy" fill="#0ECB81" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="bestSell" name="Best Sell" fill="#F0B90B" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sub-view 2: Top Live Turnaround / Arbitrage Pair Opportunities */}
      {subView === 'opportunities' && (
        <div className="p-4">
          {opportunities.length === 0 ? (
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-4 py-8 text-center text-xs text-[#6E7785]">
              {loading
                ? 'Computing live turnaround profit pairs…'
                : 'No cross-merchant turnaround pairs available for this filter. Try disabling Merchants Only or clicking Scan Now.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 font-mono tabular-nums">
              {opportunities.map((op, idx) => {
                const isProfit = op.netFiat > 0;
                return (
                  <div
                    key={op.id}
                    className={`rounded-lg border p-3 space-y-2.5 ${
                      isProfit
                        ? 'border-[#0ECB81]/30 bg-[#08130E]'
                        : 'border-white/[0.07] bg-[#080A0F]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="px-1.5 py-0.5 rounded-sm bg-white/[0.06] text-[#9DA7B5] font-semibold">
                        #{idx + 1} TURNAROUND
                      </span>
                      <span
                        className={`font-bold ${
                          isProfit ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {op.netRoiPct >= 0 ? '+' : ''}
                        {op.netRoiPct.toFixed(2)}% NET ROI
                      </span>
                    </div>

                    {/* Buy → Sell Pair */}
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 text-[11px]">
                      <div className="min-w-0">
                        <div className="text-[9px] text-[#0ECB81] uppercase font-sans">Buy @</div>
                        <div className="font-bold text-[#F8FAFC] text-sm">
                          {op.buyPrice.toFixed(priceDec)}
                        </div>
                        <div className="text-[10px] text-[#9DA7B5] truncate font-sans flex items-center gap-0.5">
                          <span className="truncate">{op.buyMerchant}</span>
                          {op.buyVerified && <BadgeCheck className="w-3 h-3 text-[#F0B90B] shrink-0" />}
                        </div>
                        <div className="text-[9px] text-[#6E7785] truncate">{op.buyRail}</div>
                      </div>

                      <ArrowRight className="w-3.5 h-3.5 text-[#6E7785]" />

                      <div className="min-w-0 text-right">
                        <div className="text-[9px] text-[#F0B90B] uppercase font-sans">Sell @</div>
                        <div className="font-bold text-[#F8FAFC] text-sm">
                          {op.sellPrice.toFixed(priceDec)}
                        </div>
                        <div className="text-[10px] text-[#9DA7B5] truncate font-sans flex items-center justify-end gap-0.5">
                          <span className="truncate">{op.sellMerchant}</span>
                          {op.sellVerified && <BadgeCheck className="w-3 h-3 text-[#F0B90B] shrink-0" />}
                        </div>
                        <div className="text-[9px] text-[#6E7785] truncate">{op.sellRail}</div>
                      </div>
                    </div>

                    {/* Profit breakdown */}
                    <div className="pt-2 border-t border-white/[0.06] space-y-1 text-[10px]">
                      <div className="flex justify-between">
                        <span className="text-[#6E7785] font-sans">Cycle Size</span>
                        <span className="text-[#EAECEF]">
                          {op.sampleUsdt.toFixed(1)} USDT ({formatFiat(op.sampleFiatCapital, fiat)})
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#6E7785] font-sans">Gross Spread</span>
                        <span className="text-[#F0B90B]">
                          {op.grossSpreadFiat >= 0 ? '+' : ''}
                          {op.grossSpreadFiat.toFixed(priceDec)} {fiatLabel} ({op.grossSpreadPct.toFixed(2)}%)
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#6E7785] font-sans">Est. Rail + Maker Fees</span>
                        <span className="text-[#9DA7B5]">
                          -{Math.round(op.estRailFeeFiat + op.makerFeeFiat).toLocaleString()} {fiatLabel}
                        </span>
                      </div>
                      <div className="flex justify-between pt-1 border-t border-white/[0.05] text-[11px] font-bold">
                        <span className="text-[#EAECEF] font-sans">Est. Net Profit</span>
                        <span className={isProfit ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                          {op.netFiat >= 0 ? '+' : ''}
                          {Math.round(op.netFiat).toLocaleString()} {fiatLabel} ({op.netUsdt >= 0 ? '+' : ''}$
                          {op.netUsdt.toFixed(2)})
                        </span>
                      </div>
                    </div>

                    {/* Quick actions */}
                    <div className="grid grid-cols-3 gap-1.5 pt-1 font-sans text-[10px]">
                      <button
                        type="button"
                        onClick={() => onLoadCalcPair(op.buyPrice, op.sellPrice, op.sampleUsdt)}
                        className="px-2 py-1 rounded-sm border border-[#F0B90B]/35 bg-[#F0B90B]/12 hover:bg-[#F0B90B]/20 text-[#F0B90B] font-medium cursor-pointer"
                      >
                        Calc
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuickOrder(op, 'BUY')}
                        className="px-2 py-1 rounded-sm border border-[#0ECB81]/35 bg-[#0ECB81]/12 hover:bg-[#0ECB81]/20 text-[#0ECB81] font-medium cursor-pointer"
                      >
                        Log Buy
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuickOrder(op, 'SELL')}
                        className="px-2 py-1 rounded-sm border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.1] text-[#EAECEF] font-medium cursor-pointer"
                      >
                        Log Sell
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
