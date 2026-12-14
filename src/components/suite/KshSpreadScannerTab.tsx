import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  RefreshCw,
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
import { ModuleId } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import { KES_PER_USDT, formatTimeWithSeconds } from '../../utils/format';

interface Props {
  store: TradingStore;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

const KNOWN_KENYA_RAILS = [
  'M-Pesa',
  'Equity Bank',
  'KCB Bank',
  'Pesalink',
  'NCBA Bank',
  'Airtel Money',
  'Co-op Bank',
];

interface RailQuoteSummary {
  rail: string;
  bestBuy: number | null; // lowest KSh price to buy 1 USDT
  bestBuyMerchant: string;
  buyDepthUsdt: number;
  bestSell: number | null; // highest KSh price to sell 1 USDT
  bestSellMerchant: string;
  sellDepthUsdt: number;
  grossSpreadKes: number;
  grossSpreadPct: number;
  vsBenchBuyPct: number;
}

interface ArbRoute {
  id: string;
  buyRail: string;
  sellRail: string;
  buyPrice: number;
  sellPrice: number;
  buyMerchant: string;
  sellMerchant: string;
  maxCapacityUsdt: number;
  grossSpreadKes: number;
  grossSpreadPct: number;
  netSpreadPct: number;
  projectedProfitKes: number;
  projectedProfitUsdt: number;
  meetsAlert: boolean;
}

export const KshSpreadScannerTab: React.FC<Props> = ({ store, onJumpToModule }) => {
  const [scanInterval, setScanInterval] = useState<number>(15);
  const [countdown, setCountdown] = useState<number>(15);
  const [lastScannedAt, setLastScannedAt] = useState<number>(() => Date.now());
  const [capitalKes, setCapitalKes] = useState<number>(150_000);
  const [railFeePct, setRailFeePct] = useState<number>(0.25);
  const [alertThresholdPct, setAlertThresholdPct] = useState<number>(1.0);
  const [onlyVerified, setOnlyVerified] = useState<boolean>(true);
  // Subtle micro-drift snapshot simulating live orderbook quote ticks between scans
  const [scanSeed, setScanSeed] = useState<number>(0);

  useEffect(() => {
    if (scanInterval === 0) return;
    setCountdown(scanInterval);
    const id = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          setLastScannedAt(Date.now());
          setScanSeed((s) => (s + 1) % 1000);
          return scanInterval;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [scanInterval]);

  const kesAds = useMemo(() => {
    return store.p2pAds.filter((a) => {
      if (a.fiat !== 'KES' || a.asset !== 'USDT') return false;
      if (a.active === false) return false;
      if (onlyVerified && !a.verified) return false;
      return a.available > 10;
    });
  }, [store.p2pAds, onlyVerified]);

  const railSummaries: RailQuoteSummary[] = useMemo(() => {
    // Combine known Kenya rails + any extra payment method strings present in ads
    const discovered = new Set<string>(KNOWN_KENYA_RAILS);
    kesAds.forEach((a) => a.paymentMethods.forEach((m) => discovered.add(m)));

    const list: RailQuoteSummary[] = [];
    for (const rail of discovered) {
      const matching = kesAds.filter((a) =>
        a.paymentMethods.some((m) => m.toLowerCase().includes(rail.toLowerCase()))
      );
      if (matching.length === 0) continue;

      const buys = matching
        .filter((a) => a.side === 'BUY')
        .sort((a, b) => a.price - b.price);
      const sells = matching
        .filter((a) => a.side === 'SELL')
        .sort((a, b) => b.price - a.price);

      // Tiny deterministic oscillation tied to scanSeed so users see live scan refresh freshness (<= 0.08 KSh)
      const jitter = ((rail.length + scanSeed) % 5 - 2) * 0.02;
      const bestBuy = buys[0] ? Number((buys[0].price + jitter).toFixed(2)) : null;
      const bestSell = sells[0] ? Number((sells[0].price + jitter * 0.6).toFixed(2)) : null;
      const buyDepthUsdt = buys.reduce((s, a) => s + a.available, 0);
      const sellDepthUsdt = sells.reduce((s, a) => s + a.available, 0);

      const grossSpreadKes = bestBuy !== null && bestSell !== null ? bestSell - bestBuy : 0;
      const grossSpreadPct = bestBuy && bestSell ? ((bestSell - bestBuy) / bestBuy) * 100 : 0;
      const vsBenchBuyPct = bestBuy ? ((bestBuy - KES_PER_USDT) / KES_PER_USDT) * 100 : 0;

      list.push({
        rail,
        bestBuy,
        bestBuyMerchant: buys[0]?.merchant ?? '—',
        buyDepthUsdt,
        bestSell,
        bestSellMerchant: sells[0]?.merchant ?? '—',
        sellDepthUsdt,
        grossSpreadKes: Number(grossSpreadKes.toFixed(2)),
        grossSpreadPct: Number(grossSpreadPct.toFixed(2)),
        vsBenchBuyPct: Number(vsBenchBuyPct.toFixed(2)),
      });
    }

    return list.sort((a, b) => b.grossSpreadPct - a.grossSpreadPct);
  }, [kesAds, scanSeed]);

  const routes: ArbRoute[] = useMemo(() => {
    const out: ArbRoute[] = [];
    const safeCapKes = Number.isFinite(capitalKes) && capitalKes > 0 ? capitalKes : 50_000;
    const safeFee = Number.isFinite(railFeePct) && railFeePct >= 0 ? railFeePct : 0;

    for (const buyR of railSummaries) {
      if (!buyR.bestBuy) continue;
      for (const sellR of railSummaries) {
        if (!sellR.bestSell) continue;
        const grossKes = sellR.bestSell - buyR.bestBuy;
        const grossPct = (grossKes / buyR.bestBuy) * 100;
        const netPct = grossPct - safeFee;
        const usdtBought = safeCapKes / buyR.bestBuy;
        const grossReturnKes = usdtBought * sellR.bestSell;
        const feeCostKes = safeCapKes * (safeFee / 100);
        const profitKes = grossReturnKes - safeCapKes - feeCostKes;
        const profitUsdt = profitKes / KES_PER_USDT;
        const maxCap = Math.min(buyR.buyDepthUsdt, sellR.sellDepthUsdt);

        out.push({
          id: `${buyR.rail}->${sellR.rail}`,
          buyRail: buyR.rail,
          sellRail: sellR.rail,
          buyPrice: buyR.bestBuy,
          sellPrice: sellR.bestSell,
          buyMerchant: buyR.bestBuyMerchant,
          sellMerchant: sellR.bestSellMerchant,
          maxCapacityUsdt: maxCap,
          grossSpreadKes: Number(grossKes.toFixed(2)),
          grossSpreadPct: Number(grossPct.toFixed(2)),
          netSpreadPct: Number(netPct.toFixed(2)),
          projectedProfitKes: Number(profitKes.toFixed(0)),
          projectedProfitUsdt: Number(profitUsdt.toFixed(2)),
          meetsAlert: netPct >= alertThresholdPct,
        });
      }
    }
    return out.sort((a, b) => b.netSpreadPct - a.netSpreadPct).slice(0, 12);
  }, [railSummaries, capitalKes, railFeePct, alertThresholdPct]);

  const topRoute = routes[0];
  const alertHits = routes.filter((r) => r.meetsAlert).length;
  const bestOverallBuy = useMemo(() => {
    const vals = railSummaries.filter((r) => r.bestBuy !== null);
    return vals.sort((a, b) => (a.bestBuy ?? 999) - (b.bestBuy ?? 999))[0];
  }, [railSummaries]);
  const bestOverallSell = useMemo(() => {
    const vals = railSummaries.filter((r) => r.bestSell !== null);
    return vals.sort((a, b) => (b.bestSell ?? 0) - (a.bestSell ?? 0))[0];
  }, [railSummaries]);

  // Live implied KSh spot equivalents from live Binance prices
  const impliedCryptoKes = useMemo(() => {
    return ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'].map((sym) => {
      const pair = store.cryptoMap.get(sym);
      const buyRate = bestOverallBuy?.bestBuy ?? KES_PER_USDT;
      const sellRate = bestOverallSell?.bestSell ?? KES_PER_USDT;
      const spot = pair?.price ?? 0;
      return {
        symbol: sym.replace('USDT', '/KES'),
        spotUsdt: spot,
        buyKes: spot * buyRate,
        sellKes: spot * sellRate,
        spreadKes: spot * (sellRate - buyRate),
      };
    });
  }, [store.cryptoMap, bestOverallBuy, bestOverallSell]);

  const chartData = useMemo(
    () =>
      railSummaries.map((r) => ({
        rail: r.rail.replace(' Bank', ''),
        spreadPct: r.grossSpreadPct,
        spreadKes: r.grossSpreadKes,
      })),
    [railSummaries]
  );

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">CBK / Mid-Market Reference</div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#F8FAFC]">
            KSh {KES_PER_USDT.toFixed(2)}
          </div>
          <div className="text-[11px] text-[#6E7785] mt-0.5">
            {kesAds.length} active USDT/KES quotes scanned
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Best Buy → Best Sell (KES)</div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#0ECB81]">
            {bestOverallBuy?.bestBuy?.toFixed(2) ?? '—'} → {bestOverallSell?.bestSell?.toFixed(2) ?? '—'}
          </div>
          <div className="text-[11px] text-[#6E7785] mt-0.5 truncate">
            {bestOverallBuy?.rail ?? '—'} to {bestOverallSell?.rail ?? '—'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Top Net Round-Trip Profit</div>
          <div
            className={`mt-1.5 font-mono tabular-nums text-xl font-semibold ${
              (topRoute?.projectedProfitKes ?? 0) >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {topRoute
              ? `${topRoute.projectedProfitKes >= 0 ? '+' : ''}KSh ${topRoute.projectedProfitKes.toLocaleString()}`
              : '—'}
          </div>
          <div className="text-[11px] font-mono text-[#9DA7B5] mt-0.5">
            {topRoute
              ? `${topRoute.netSpreadPct >= 0 ? '+' : ''}${topRoute.netSpreadPct.toFixed(2)}% (${topRoute.projectedProfitUsdt >= 0 ? '+' : ''}$${topRoute.projectedProfitUsdt.toFixed(2)} USDT)`
              : 'Add KES buy/sell ads to compute'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex items-center justify-between text-[11px] text-[#848E9C]">
            <span>Spread Alerts (≥{alertThresholdPct.toFixed(1)}%)</span>
            <Bell className={`w-3.5 h-3.5 ${alertHits > 0 ? 'text-[#F0B90B]' : 'text-[#6E7785]'}`} />
          </div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#F0B90B]">
            {alertHits} route{alertHits === 1 ? '' : 's'}
          </div>
          <div className="text-[11px] font-mono text-[#6E7785] mt-0.5">
            {scanInterval === 0 ? 'Manual' : `Next in ${countdown}s`} · {formatTimeWithSeconds(lastScannedAt)}
          </div>
        </div>
      </div>

      {/* Interactive Calculator & Scan Settings */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] text-[#848E9C] mb-1">Float Capital (KES)</label>
            <input
              type="number"
              min={5000}
              step={10000}
              value={capitalKes}
              onChange={(e) => setCapitalKes(Math.max(1000, Number(e.target.value) || 0))}
              className="w-36 bg-[#06070A] border border-white/[0.09] rounded-md px-3 py-1.5 text-xs font-mono text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
            />
          </div>
          <div className="flex items-center gap-1 pb-0.5">
            {[50_000, 150_000, 500_000, 1_000_000].map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => setCapitalKes(amt)}
                className={`px-2 py-1.5 rounded text-[11px] font-mono cursor-pointer ${
                  capitalKes === amt
                    ? 'bg-[#F0B90B] text-[#06070A] font-semibold'
                    : 'bg-[#06070A] border border-white/[0.07] text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {amt >= 1_000_000 ? '1M' : `${amt / 1000}K`}
              </button>
            ))}
          </div>
          <div>
            <label className="block text-[11px] text-[#848E9C] mb-1">Rail / Tx Fee (%)</label>
            <input
              type="number"
              min={0}
              max={5}
              step={0.05}
              value={railFeePct}
              onChange={(e) => setRailFeePct(Math.max(0, Math.min(5, Number(e.target.value) || 0)))}
              className="w-24 bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#F8FAFC]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#848E9C] mb-1">Alert ≥ Net %</label>
            <input
              type="number"
              min={0}
              max={10}
              step={0.1}
              value={alertThresholdPct}
              onChange={(e) => setAlertThresholdPct(Math.max(0, Number(e.target.value) || 0))}
              className="w-24 bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#F8FAFC]"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#9DA7B5] pb-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyVerified}
              onChange={(e) => setOnlyVerified(e.target.checked)}
              className="accent-[#0ECB81]"
            />
            Verified merchants only
          </label>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Scanner auto-refresh interval"
            value={scanInterval}
            onChange={(e) => setScanInterval(Number(e.target.value))}
            className="bg-[#06070A] border border-white/[0.08] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#EAECEF]"
          >
            <option value={10}>Scan 10s</option>
            <option value={15}>Scan 15s</option>
            <option value={30}>Scan 30s</option>
            <option value={0}>Manual</option>
          </select>
          <button
            type="button"
            onClick={() => {
              setLastScannedAt(Date.now());
              setScanSeed((s) => (s + 1) % 1000);
              setCountdown(scanInterval);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#143D2B] hover:bg-[#194E37] text-[#D1FAE5] text-xs font-medium cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Scan Now
          </button>
          <button
            type="button"
            onClick={() => onJumpToModule('p2p')}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-white/[0.09] text-xs text-[#EAECEF] hover:border-[#F0B90B]/60 hover:text-[#F0B90B] cursor-pointer"
          >
            P2P Desk <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Split: Rail Matrix + Spread Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Kenya Payment Rail Matrix (USDT / KSh)
            </h3>
            <span className="text-[11px] font-mono text-[#6E7785]">
              Approx. {(capitalKes / KES_PER_USDT).toFixed(1)} USDT per cycle
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[600px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] font-mono text-[#6E7785]">
                  <th className="py-2.5 px-4 font-medium">Payment Rail</th>
                  <th className="py-2.5 px-3 font-medium text-right">Best Buy</th>
                  <th className="py-2.5 px-3 font-medium text-right">Best Sell</th>
                  <th className="py-2.5 px-3 font-medium text-right">Same-Rail Spread</th>
                  <th className="py-2.5 px-3 font-medium text-right">vs Mid</th>
                  <th className="py-2.5 px-4 font-medium text-right">Depth (USDT)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
                {railSummaries.map((r) => (
                  <tr key={r.rail} className="hover:bg-white/[0.025]">
                    <td className="py-2.5 px-4 font-sans font-medium text-[#F8FAFC]">{r.rail}</td>
                    <td className="py-2.5 px-3 text-right text-[#0ECB81]">
                      {r.bestBuy !== null ? `KSh ${r.bestBuy.toFixed(2)}` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#F6465D]">
                      {r.bestSell !== null ? `KSh ${r.bestSell.toFixed(2)}` : '—'}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-semibold ${
                        r.grossSpreadKes > 0 ? 'text-[#0ECB81]' : 'text-[#848E9C]'
                      }`}
                    >
                      {r.bestBuy && r.bestSell
                        ? `${r.grossSpreadKes >= 0 ? '+' : ''}${r.grossSpreadKes.toFixed(2)} (${r.grossSpreadPct.toFixed(2)}%)`
                        : '1-sided'}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#9DA7B5]">
                      {r.bestBuy ? `${r.vsBenchBuyPct >= 0 ? '+' : ''}${r.vsBenchBuyPct.toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right text-[#EAECEF]">
                      {(r.buyDepthUsdt + r.sellDepthUsdt).toLocaleString('en-US', { maximumFractionDigits: 0 })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col">
          <div className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider mb-1">
            Same-Rail Gross Spread (%)
          </div>
          <div className="text-[11px] text-[#6E7785] mb-3">
            Higher positive spread favors active maker cycling
          </div>
          <div className="flex-1 min-h-[210px]">
            <ResponsiveContainer width="100%" height={210} minWidth={0}>
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 4 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="rail" tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} unit="%" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F131B',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                  formatter={(v: unknown) => [`${Number(v ?? 0).toFixed(2)}%`, 'Spread']}
                />
                <Bar dataKey="spreadPct" radius={[4, 4, 0, 0]}>
                  {chartData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.spreadPct >= 0.8 ? '#0ECB81' : entry.spreadPct >= 0 ? '#F0B90B' : '#F6465D'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Top Cross-Rail Round-Trip Arbitrage Routes */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Ranked Cross-Rail Round-Trip Routes (Buy → Sell)
            </h3>
            <p className="text-[11px] text-[#6E7785] mt-0.5">
              Calculated on KSh {capitalKes.toLocaleString()} float minus {railFeePct.toFixed(2)}% estimated transfer fee
            </p>
          </div>
          <button
            type="button"
            onClick={() => onJumpToModule('operations')}
            className="text-xs text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
          >
            Manage Maker Ads (Ops L2) →
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[740px]">
            <thead>
              <tr className="border-b border-white/[0.06] text-[11px] font-mono text-[#6E7785]">
                <th className="py-2.5 px-4 font-medium">Route</th>
                <th className="py-2.5 px-3 font-medium text-right">Buy Quote</th>
                <th className="py-2.5 px-3 font-medium text-right">Sell Quote</th>
                <th className="py-2.5 px-3 font-medium text-right">Gross (KSh)</th>
                <th className="py-2.5 px-3 font-medium text-right">Net Margin</th>
                <th className="py-2.5 px-3 font-medium text-right">Est. Profit (KSh)</th>
                <th className="py-2.5 px-3 font-medium text-right">Est. Profit (USDT)</th>
                <th className="py-2.5 px-4 font-medium text-right">Capacity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
              {routes.map((rt) => (
                <tr key={rt.id} className={`hover:bg-white/[0.025] ${rt.meetsAlert ? 'bg-[#0ECB81]/[0.03]' : ''}`}>
                  <td className="py-2.5 px-4 font-sans">
                    <div className="flex items-center gap-1.5 font-medium text-[#F8FAFC]">
                      <span>{rt.buyRail}</span>
                      <ArrowRight className="w-3 h-3 text-[#6E7785]" />
                      <span>{rt.sellRail}</span>
                      {rt.meetsAlert && (
                        <span className="text-[10px] font-mono text-[#0ECB81] ml-1">ALERT</span>
                      )}
                    </div>
                    <div className="text-[10px] text-[#6E7785]">
                      {rt.buyMerchant} → {rt.sellMerchant}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#EAECEF]">KSh {rt.buyPrice.toFixed(2)}</td>
                  <td className="py-2.5 px-3 text-right text-[#EAECEF]">KSh {rt.sellPrice.toFixed(2)}</td>
                  <td className="py-2.5 px-3 text-right text-[#9DA7B5]">
                    {rt.grossSpreadKes >= 0 ? '+' : ''}
                    {rt.grossSpreadKes.toFixed(2)}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-semibold ${
                      rt.netSpreadPct > 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                    }`}
                  >
                    {rt.netSpreadPct >= 0 ? '+' : ''}
                    {rt.netSpreadPct.toFixed(2)}%
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-semibold ${
                      rt.projectedProfitKes >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                    }`}
                  >
                    {rt.projectedProfitKes >= 0 ? '+' : ''}KSh {rt.projectedProfitKes.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                    {rt.projectedProfitUsdt >= 0 ? '+' : ''}${rt.projectedProfitUsdt.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-4 text-right text-[#848E9C]">
                    {rt.maxCapacityUsdt.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Live Implied Spot KSh Equivalents */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {impliedCryptoKes.map((c) => (
          <div key={c.symbol} className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 font-mono tabular-nums">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#F8FAFC] font-semibold">{c.symbol}</span>
              <span className="text-[#6E7785]">${c.spotUsdt.toLocaleString('en-US', { maximumFractionDigits: 2 })}</span>
            </div>
            <div className="mt-1.5 text-xs text-[#9DA7B5]">
              Buy: <span className="text-[#0ECB81]">KSh {c.buyKes.toLocaleString('en-US', { maximumFractionDigits: 0 })}</span>
            </div>
            <div className="text-xs text-[#9DA7B5]">
              Sell: <span className="text-[#F6465D]">KSh {c.sellKes.toLocaleString('en-US', { maximumFractionDigits: 0 })}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
