import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Flame,
  ShieldCheck,
  SlidersHorizontal,
  TrendingDown,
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
import { TradingStore } from '../../store/useTradingStore';
import { ModuleId } from '../../types/trading';
import { equityFxToUsd, isNseAsset } from '../../utils/equityFundamentals';
import { formatMoney, formatPrice } from '../../utils/format';
import { RiskCalculatorPrefill } from './AiChartAnalysisLab';

interface RiskManagementWorkbenchProps {
  store: TradingStore;
  prefill?: RiskCalculatorPrefill | null;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

export const RiskManagementWorkbench: React.FC<RiskManagementWorkbenchProps> = ({
  store,
  prefill,
  onJumpToModule,
}) => {
  const {
    cryptos,
    stocks,
    cryptoMap,
    stockMap,
    futuresPositions,
    spotHoldings,
    stockHoldings,
    metrics,
    riskSettings,
    updateRiskSettings,
    displayCurrency,
    hideBalances,
  } = store;

  // Position Sizer state
  const [symbol, setSymbol] = useState<string>(prefill?.symbol ?? cryptos[0]?.symbol ?? 'BTCUSDT');
  const [side, setSide] = useState<'LONG' | 'SHORT'>(prefill?.side ?? 'LONG');
  const [accountSize, setAccountSize] = useState<number>(() =>
    Math.max(100, Math.round(metrics.totalEquity))
  );
  const [riskPct, setRiskPct] = useState<number>(riskSettings.maxRiskPerTradePct || 1.5);
  const [leverage, setLeverage] = useState<number>(Math.min(10, riskSettings.maxLeverage || 5));
  const [feeRateBps, setFeeRateBps] = useState<number>(4); // 0.04% taker default
  const [expectedWinRate, setExpectedWinRate] = useState<number>(() =>
    metrics.winRate > 0 ? Math.round(metrics.winRate) : 52
  );

  const initialPrice = cryptoMap.get(symbol)?.price ?? stockMap.get(symbol)?.price ?? 100;
  const [entryPrice, setEntryPrice] = useState<string>(
    String(prefill?.entry ?? Number(initialPrice.toFixed(2)))
  );
  const [stopLoss, setStopLoss] = useState<string>(
    String(prefill?.stopLoss ?? Number((initialPrice * 0.98).toFixed(2)))
  );
  const [takeProfit, setTakeProfit] = useState<string>(
    String(prefill?.target ?? Number((initialPrice * 1.04).toFixed(2)))
  );

  // Stress test shock selector
  const [shockPct, setShockPct] = useState<-5 | -10 | -15 | -20>(-10);

  // Apply external prefill from AI Chart Lab
  useEffect(() => {
    if (!prefill) return;
    setSymbol(prefill.symbol);
    setSide(prefill.side);
    setEntryPrice(String(prefill.entry));
    setStopLoss(String(prefill.stopLoss));
    setTakeProfit(String(prefill.target));
  }, [prefill]);

  const applySymbolLive = (sym: string, dir: 'LONG' | 'SHORT' = side) => {
    setSymbol(sym);
    const c = cryptoMap.get(sym);
    const s = stockMap.get(sym);
    const live = c?.price ?? s?.price ?? 100;
    const dec = c?.decimals ?? 2;
    const pct = c ? 0.02 : 0.025;
    setEntryPrice(live.toFixed(dec));
    setStopLoss((dir === 'LONG' ? live * (1 - pct) : live * (1 + pct)).toFixed(dec));
    setTakeProfit((dir === 'LONG' ? live * (1 + pct * 2) : live * (1 - pct * 2)).toFixed(dec));
  };

  const sizer = useMemo(() => {
    const entry = Number(entryPrice);
    const sl = Number(stopLoss);
    const tp = Number(takeProfit);
    const eq = Math.max(1, accountSize);
    const riskUsd = eq * (Math.max(0.1, Math.min(25, riskPct)) / 100);
    const validPrices = Number.isFinite(entry) && entry > 0 && Number.isFinite(sl) && sl > 0 && entry !== sl;
    if (!validPrices) {
      return { valid: false as const, riskUsd };
    }
    const wrongStop = (side === 'LONG' && sl >= entry) || (side === 'SHORT' && sl <= entry);
    const stopDist = Math.abs(entry - sl);
    const stopDistPct = (stopDist / entry) * 100;
    const qty = riskUsd / stopDist;
    const notional = qty * entry;
    const lev = Math.max(1, Math.min(125, leverage));
    const marginReq = notional / lev;
    const marginPctOfEquity = (marginReq / eq) * 100;
    const roundTripFee = notional * (feeRateBps / 10_000) * 2;
    const rewardDist = Number.isFinite(tp) && tp > 0 ? Math.abs(tp - entry) : stopDist * 2;
    const rewardUsd = qty * rewardDist - roundTripFee;
    const rr = stopDist > 0 ? rewardDist / stopDist : 0;
    const breakEvenWr = rr > 0 ? (1 / (1 + rr)) * 100 : 50;

    // Kelly Criterion: f* = (p*b - q) / b
    const p = Math.max(0.05, Math.min(0.95, expectedWinRate / 100));
    const q = 1 - p;
    const fullKellyPct = rr > 0 ? ((p * rr - q) / rr) * 100 : 0;
    const halfKellyPct = Math.max(0, Math.min(10, fullKellyPct * 0.5));

    // Simplified isolated futures liquidation estimate (0.5% maint margin)
    const maint = 0.005;
    const estLiq =
      lev <= 1
        ? side === 'LONG'
          ? 0
          : entry * 2
        : side === 'LONG'
          ? entry * (1 - 1 / lev + maint)
          : entry * (1 + 1 / lev - maint);
    const liqBeforeStop =
      lev > 1 &&
      ((side === 'LONG' && estLiq >= sl) || (side === 'SHORT' && estLiq <= sl));

    const breachesMaxRisk = riskPct > riskSettings.maxRiskPerTradePct;
    const breachesMaxLev = lev > riskSettings.maxLeverage;

    return {
      valid: true as const,
      wrongStop,
      riskUsd,
      stopDist,
      stopDistPct,
      qty,
      notional,
      marginReq,
      marginPctOfEquity,
      roundTripFee,
      rewardUsd,
      rr,
      breakEvenWr,
      fullKellyPct,
      halfKellyPct,
      estLiq,
      liqBeforeStop,
      breachesMaxRisk,
      breachesMaxLev,
      rLadder: [1, 2, 3, 4].map((r) => ({
        r,
        price: side === 'LONG' ? entry + stopDist * r : entry - stopDist * r,
        profit: riskUsd * r - roundTripFee,
      })),
    };
  }, [
    entryPrice,
    stopLoss,
    takeProfit,
    accountSize,
    riskPct,
    leverage,
    feeRateBps,
    expectedWinRate,
    side,
    riskSettings.maxRiskPerTradePct,
    riskSettings.maxLeverage,
  ]);

  // Portfolio Heat & Open Exposure Audit
  const portfolioAudit = useMemo(() => {
    const eq = Math.max(1, metrics.totalEquity);
    let futuresMargin = 0;
    let futuresNotional = 0;
    let openStopRiskUsd = 0;
    let unhedgedCount = 0;

    const exposures: Array<{ label: string; value: number; kind: string; color: string }> = [];

    for (const pos of futuresPositions) {
      const mark = cryptoMap.get(pos.symbol)?.price ?? pos.entryPrice;
      const notional = Math.abs(pos.quantity * mark);
      futuresMargin += pos.margin;
      futuresNotional += notional;
      if (pos.stopLoss && pos.stopLoss > 0) {
        openStopRiskUsd += Math.abs(mark - pos.stopLoss) * pos.quantity;
      } else {
        openStopRiskUsd += pos.margin * 0.5; // estimate 50% margin at risk if no stop set
        unhedgedCount += 1;
      }
      exposures.push({
        label: `${pos.symbol.replace('USDT', '')} ${pos.leverage}x`,
        value: Math.round(notional),
        kind: 'FUTURES',
        color: pos.side === 'LONG' ? '#0ECB81' : '#F6465D',
      });
    }

    let spotTotal = 0;
    for (const h of spotHoldings) {
      const price = cryptoMap.get(h.symbol)?.price ?? h.avgEntry;
      const val = h.quantity * price;
      spotTotal += val;
      if (val >= 50) {
        exposures.push({
          label: `${h.symbol.replace('USDT', '')} Spot`,
          value: Math.round(val),
          kind: 'SPOT',
          color: '#F0B90B',
        });
      }
    }

    let equityTotal = 0;
    for (const h of stockHoldings) {
      const stk = stockMap.get(h.symbol);
      if (!stk) continue;
      const val = h.quantity * stk.price * equityFxToUsd(stk);
      equityTotal += val;
      if (val >= 50) {
        exposures.push({
          label: isNseAsset(stk) ? `${stk.symbol} NSE` : `${stk.symbol} bSTK`,
          value: Math.round(val),
          kind: 'EQUITY',
          color: isNseAsset(stk) ? '#F97316' : '#A78BFA',
        });
      }
    }

    exposures.sort((a, b) => b.value - a.value);
    const totalGrossExposure = futuresNotional + spotTotal + equityTotal;
    const effectiveLeverage = totalGrossExposure / eq;
    const portfolioHeatPct = (openStopRiskUsd / eq) * 100;
    const largestPosPct = exposures[0] ? (exposures[0].value / Math.max(1, totalGrossExposure)) * 100 : 0;

    // Daily Loss Limit usage
    const dailyLossUsed = Math.max(0, -metrics.realizedPnlToday);
    const dailyLimit = Math.max(1, riskSettings.dailyLossLimitUsdt);
    const dailyLimitPct = Math.min(100, (dailyLossUsed / dailyLimit) * 100);

    // Shock scenario simulation
    const factor = shockPct / 100; // negative e.g. -0.10
    let futuresShockPnl = 0;
    let liquidatedCount = 0;
    for (const pos of futuresPositions) {
      const mark = cryptoMap.get(pos.symbol)?.price ?? pos.entryPrice;
      const shocked = mark * (1 + factor);
      const pnlDelta = (pos.side === 'LONG' ? shocked - mark : mark - shocked) * pos.quantity;
      futuresShockPnl += pnlDelta;
      if (
        (pos.side === 'LONG' && shocked <= pos.liquidationPrice) ||
        (pos.side === 'SHORT' && shocked >= pos.liquidationPrice)
      ) {
        liquidatedCount += 1;
      }
    }
    const spotShockPnl = spotTotal * factor;
    const equityShockPnl = equityTotal * (factor * 0.65); // equities beta ~0.65 vs crypto shock
    const totalShockPnl = futuresShockPnl + spotShockPnl + equityShockPnl;
    const postShockEquity = Math.max(0, eq + totalShockPnl);

    return {
      futuresMargin,
      futuresNotional,
      spotTotal,
      equityTotal,
      totalGrossExposure,
      effectiveLeverage,
      openStopRiskUsd,
      portfolioHeatPct,
      unhedgedCount,
      largestPosLabel: exposures[0]?.label ?? 'None',
      largestPosPct,
      dailyLossUsed,
      dailyLimitPct,
      exposures: exposures.slice(0, 8),
      shock: {
        futuresShockPnl,
        spotShockPnl,
        equityShockPnl,
        totalShockPnl,
        postShockEquity,
        equityImpactPct: (totalShockPnl / eq) * 100,
        liquidatedCount,
      },
    };
  }, [
    futuresPositions,
    spotHoldings,
    stockHoldings,
    cryptoMap,
    stockMap,
    metrics.totalEquity,
    metrics.realizedPnlToday,
    riskSettings.dailyLossLimitUsdt,
    shockPct,
  ]);

  const activeDecimals = cryptoMap.get(symbol)?.decimals ?? 2;
  const riskHeatTone =
    portfolioAudit.portfolioHeatPct >= 8
      ? 'text-[#F6465D]'
      : portfolioAudit.portfolioHeatPct >= 4
        ? 'text-[#F0B90B]'
        : 'text-[#0ECB81]';

  return (
    <div className="space-y-4">
      {/* Top 4 Portfolio Risk KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono tabular-nums">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C] flex items-center gap-1">
            <Flame className="w-3.5 h-3.5 text-[#F0B90B]" />
            Open Portfolio Heat
          </div>
          <div className={`text-xl font-bold mt-1 ${riskHeatTone}`}>
            {portfolioAudit.portfolioHeatPct.toFixed(2)}%
          </div>
          <div className="text-[10px] text-[#6E7785] mt-0.5">
            {hideBalances
              ? '••••'
              : `${formatMoney(portfolioAudit.openStopRiskUsd, displayCurrency)} at stop`}
            {portfolioAudit.unhedgedCount > 0 && ` · ${portfolioAudit.unhedgedCount} no-SL`}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Gross Exposure / Eff. Lev</div>
          <div className="text-xl font-bold text-[#F8FAFC] mt-1">
            {portfolioAudit.effectiveLeverage.toFixed(2)}x
          </div>
          <div className="text-[10px] text-[#6E7785] mt-0.5">
            {hideBalances
              ? '••••'
              : formatMoney(portfolioAudit.totalGrossExposure, displayCurrency, { compact: true })}{' '}
            gross notional
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Daily Loss Budget Used</div>
          <div
            className={`text-xl font-bold mt-1 ${
              portfolioAudit.dailyLimitPct >= 80
                ? 'text-[#F6465D]'
                : portfolioAudit.dailyLimitPct >= 45
                  ? 'text-[#F0B90B]'
                  : 'text-[#0ECB81]'
            }`}
          >
            {portfolioAudit.dailyLimitPct.toFixed(0)}%
          </div>
          <div className="mt-1.5 h-1.5 bg-white/[0.07] rounded-sm overflow-hidden">
            <div
              className={`h-full ${
                portfolioAudit.dailyLimitPct >= 80
                  ? 'bg-[#F6465D]'
                  : portfolioAudit.dailyLimitPct >= 45
                    ? 'bg-[#F0B90B]'
                    : 'bg-[#0ECB81]'
              }`}
              style={{ width: `${Math.max(2, portfolioAudit.dailyLimitPct)}%` }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Top Concentration</div>
          <div className="text-xl font-bold text-[#38BDF8] mt-1">
            {portfolioAudit.largestPosPct.toFixed(1)}%
          </div>
          <div className="text-[10px] text-[#6E7785] mt-0.5 truncate">
            {portfolioAudit.largestPosLabel}
          </div>
        </div>
      </div>

      {/* Position Sizer + Account Guardrails */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Interactive Position Sizer & Kelly Calculator */}
        <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[#F0B90B]" />
              <h3 className="text-sm font-semibold text-[#F8FAFC]">
                Position Sizer, Liquidation &amp; Kelly Calculator
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setAccountSize(Math.max(100, Math.round(metrics.totalEquity)))}
              className="font-mono text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
            >
              Sync Live Equity (${Math.round(metrics.totalEquity).toLocaleString()})
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 block">
              <span className="text-[11px] text-[#848E9C]">Instrument</span>
              <select
                value={symbol}
                onChange={(e) => applySymbolLive(e.target.value)}
                className="w-full px-2.5 py-2 rounded-md border border-white/[0.1] bg-[#06070A] font-mono text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]"
              >
                <optgroup label="Binance Crypto">
                  {cryptos.map((c) => (
                    <option key={c.symbol} value={c.symbol}>
                      {c.symbol} (${c.price.toFixed(c.decimals)})
                    </option>
                  ))}
                </optgroup>
                <optgroup label="US Stocks / ETFs / NSE">
                  {stocks.map((s) => (
                    <option key={s.symbol} value={s.symbol}>
                      {s.symbol} ({isNseAsset(s) ? 'KSh' : '$'}
                      {s.price.toFixed(2)})
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>

            <div className="space-y-1">
              <span className="text-[11px] text-[#848E9C] block">Direction</span>
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-md border border-white/[0.1] bg-[#06070A]">
                {(['LONG', 'SHORT'] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => {
                      setSide(dir);
                      applySymbolLive(symbol, dir);
                    }}
                    className={`py-1.5 rounded-sm font-mono text-xs font-bold cursor-pointer ${
                      side === dir
                        ? dir === 'LONG'
                          ? 'bg-[#0ECB81] text-[#06070A]'
                          : 'bg-[#F6465D] text-[#F8FAFC]'
                        : 'text-[#848E9C]'
                    }`}
                  >
                    {dir}
                  </button>
                ))}
              </div>
            </div>

            <label className="space-y-1 block">
              <span className="text-[11px] text-[#848E9C]">Account Equity (USDT)</span>
              <input
                type="number"
                min={10}
                step={100}
                value={accountSize}
                onChange={(e) => setAccountSize(Math.max(10, Number(e.target.value) || 0))}
                className="w-full px-2.5 py-2 rounded-md border border-white/[0.1] bg-[#06070A] font-mono text-xs text-[#F8FAFC] tabular-nums focus:outline-none focus:border-[#F0B90B]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 block">
              <span className="text-[11px] text-[#848E9C]">Entry Price</span>
              <input
                type="number"
                step="any"
                value={entryPrice}
                onChange={(e) => setEntryPrice(e.target.value)}
                className="w-full px-2.5 py-2 rounded-md border border-white/[0.1] bg-[#06070A] font-mono text-xs text-[#F8FAFC] tabular-nums focus:outline-none focus:border-[#38BDF8]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[#FDA4AF]">Stop Loss</span>
              <input
                type="number"
                step="any"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                className="w-full px-2.5 py-2 rounded-md border border-[#F6465D]/35 bg-[#06070A] font-mono text-xs text-[#F6465D] tabular-nums focus:outline-none focus:border-[#F6465D]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[#6EE7B7]">Take Profit</span>
              <input
                type="number"
                step="any"
                value={takeProfit}
                onChange={(e) => setTakeProfit(e.target.value)}
                className="w-full px-2.5 py-2 rounded-md border border-[#0ECB81]/35 bg-[#06070A] font-mono text-xs text-[#0ECB81] tabular-nums focus:outline-none focus:border-[#0ECB81]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <label className="space-y-1.5 block">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#848E9C]">Risk Per Trade</span>
                <span className="font-mono text-[#F0B90B] font-semibold">{riskPct.toFixed(2)}%</span>
              </div>
              <input
                type="range"
                min={0.25}
                max={5}
                step={0.25}
                value={riskPct}
                onChange={(e) => setRiskPct(Number(e.target.value))}
                className="w-full accent-[#F0B90B] cursor-pointer"
              />
            </label>

            <label className="space-y-1.5 block">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#848E9C]">Leverage</span>
                <span className="font-mono text-[#38BDF8] font-semibold">{leverage}x</span>
              </div>
              <input
                type="range"
                min={1}
                max={50}
                step={1}
                value={leverage}
                onChange={(e) => setLeverage(Number(e.target.value))}
                className="w-full accent-[#38BDF8] cursor-pointer"
              />
            </label>

            <label className="space-y-1.5 block">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#848E9C]">Est. Win Rate (Kelly)</span>
                <span className="font-mono text-[#0ECB81] font-semibold">{expectedWinRate}%</span>
              </div>
              <input
                type="range"
                min={20}
                max={80}
                step={1}
                value={expectedWinRate}
                onChange={(e) => setExpectedWinRate(Number(e.target.value))}
                className="w-full accent-[#0ECB81] cursor-pointer"
              />
            </label>
          </div>

          {/* Calculator Outputs */}
          {sizer.valid ? (
            <div className="space-y-3 pt-2 border-t border-white/[0.06]">
              {(sizer.wrongStop || sizer.liqBeforeStop || sizer.breachesMaxRisk || sizer.breachesMaxLev) && (
                <div className="rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 px-3 py-2 text-[11px] text-[#FDA4AF] space-y-0.5">
                  {sizer.wrongStop && (
                    <div className="flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      Stop-loss is on the wrong side of entry for a {side} position.
                    </div>
                  )}
                  {sizer.liqBeforeStop && (
                    <div className="flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      Estimated liquidation hits BEFORE your stop-loss — lower leverage immediately.
                    </div>
                  )}
                  {sizer.breachesMaxRisk && (
                    <div>
                      · Risk ({riskPct.toFixed(2)}%) exceeds your active guardrail cap ({riskSettings.maxRiskPerTradePct}%).
                    </div>
                  )}
                  {sizer.breachesMaxLev && (
                    <div>
                      · Leverage ({leverage}x) exceeds your active guardrail cap ({riskSettings.maxLeverage}x).
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
                <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-2.5">
                  <div className="font-sans text-[10px] text-[#6E7785]">Max Dollar Risk</div>
                  <div className="text-sm font-bold text-[#F6465D] mt-0.5">
                    {formatMoney(sizer.riskUsd, displayCurrency)}
                  </div>
                  <div className="text-[9px] text-[#6E7785]">{sizer.stopDistPct.toFixed(2)}% stop</div>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-2.5">
                  <div className="font-sans text-[10px] text-[#6E7785]">Position Size (Qty)</div>
                  <div className="text-sm font-bold text-[#F8FAFC] mt-0.5">
                    {sizer.qty >= 100 ? sizer.qty.toFixed(2) : sizer.qty.toFixed(4)}
                  </div>
                  <div className="text-[9px] text-[#6E7785]">
                    {formatMoney(sizer.notional, displayCurrency, { compact: true })} notional
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-2.5">
                  <div className="font-sans text-[10px] text-[#6E7785]">Required Margin</div>
                  <div className="text-sm font-bold text-[#38BDF8] mt-0.5">
                    {formatMoney(sizer.marginReq, displayCurrency)}
                  </div>
                  <div className="text-[9px] text-[#6E7785]">
                    {sizer.marginPctOfEquity.toFixed(1)}% of equity
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-2.5">
                  <div className="font-sans text-[10px] text-[#6E7785]">Est. Liquidation</div>
                  <div
                    className={`text-sm font-bold mt-0.5 ${
                      sizer.liqBeforeStop ? 'text-[#F6465D]' : 'text-[#F0B90B]'
                    }`}
                  >
                    {leverage <= 1 && side === 'LONG'
                      ? 'None (1x)'
                      : `$${formatPrice(Math.max(0, sizer.estLiq), activeDecimals)}`}
                  </div>
                  <div className="text-[9px] text-[#6E7785]">
                    Fees ~${sizer.roundTripFee.toFixed(2)} ({feeRateBps} bps)
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-xs">
                <div className="rounded-md border border-[#0ECB81]/25 bg-[#0ECB81]/[0.06] px-3 py-2 flex items-center justify-between">
                  <span className="font-sans text-[10px] text-[#9DA7B5]">R:R Ratio</span>
                  <span className="font-bold text-[#0ECB81]">1 : {sizer.rr.toFixed(2)}</span>
                </div>
                <div className="rounded-md border border-white/[0.07] bg-[#080A0F] px-3 py-2 flex items-center justify-between">
                  <span className="font-sans text-[10px] text-[#9DA7B5]">Breakeven WR</span>
                  <span className="font-bold text-[#EAECEF]">{sizer.breakEvenWr.toFixed(1)}%</span>
                </div>
                <div className="rounded-md border border-[#A78BFA]/25 bg-[#A78BFA]/[0.06] px-3 py-2 flex items-center justify-between">
                  <span className="font-sans text-[10px] text-[#9DA7B5]">Half-Kelly %</span>
                  <span className="font-bold text-[#C4B5FD]">
                    {sizer.halfKellyPct > 0 ? `${sizer.halfKellyPct.toFixed(2)}%` : 'No Edge'}
                  </span>
                </div>
              </div>

              {/* Multi-R Profit Ladder */}
              <div className="grid grid-cols-4 gap-1.5 font-mono tabular-nums text-[10px]">
                {sizer.rLadder.map((step) => (
                  <div
                    key={step.r}
                    className="rounded-md border border-white/[0.06] bg-[#06070A] px-2 py-1.5 text-center"
                  >
                    <div className="text-[#848E9C]">{step.r}R Target</div>
                    <div className="text-[#EAECEF] font-semibold mt-0.5">
                      {formatPrice(Math.max(0, step.price), activeDecimals)}
                    </div>
                    <div className="text-[#0ECB81]">
                      +{formatMoney(Math.max(0, step.profit), displayCurrency, { compact: true })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <label className="inline-flex items-center gap-2 text-[#848E9C]">
                  <span>Fee (bps/side):</span>
                  <select
                    value={feeRateBps}
                    onChange={(e) => setFeeRateBps(Number(e.target.value))}
                    className="px-2 py-1 rounded-sm border border-white/[0.1] bg-[#06070A] font-mono text-[10px] text-[#EAECEF]"
                  >
                    <option value={2}>2 bps (Maker)</option>
                    <option value={4}>4 bps (Futures Taker)</option>
                    <option value={10}>10 bps (Spot Standard)</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() =>
                    onJumpToModule(cryptoMap.has(symbol) ? 'futures' : 'stocks', symbol)
                  }
                  className="px-3 py-1.5 rounded-md bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] font-semibold cursor-pointer"
                >
                  Open {symbol} Order Ticket →
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-3 text-xs text-[#848E9C]">
              Enter valid Entry and Stop-Loss prices (must differ) to calculate exact sizing.
            </div>
          )}
        </div>

        {/* Right: Live Account Guardrails synced to Store */}
        <div className="xl:col-span-5 space-y-4">
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[#0ECB81]" />
                Active Account Risk Guardrails
              </h3>
              <span
                className={`px-2 py-0.5 rounded-sm font-mono text-[9px] font-semibold uppercase border ${
                  riskSettings.enforceGuardrails
                    ? 'border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#0ECB81]'
                    : 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B]'
                }`}
              >
                {riskSettings.enforceGuardrails ? 'Enforced' : 'Advisory'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1 block">
                <span className="text-[11px] text-[#848E9C]">Max Leverage (x)</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={riskSettings.maxLeverage}
                  onChange={(e) =>
                    updateRiskSettings({
                      maxLeverage: Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] font-mono tabular-nums text-[#F8FAFC]"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] text-[#848E9C]">Max Risk / Trade (%)</span>
                <input
                  type="number"
                  min={0.25}
                  max={15}
                  step={0.25}
                  value={riskSettings.maxRiskPerTradePct}
                  onChange={(e) =>
                    updateRiskSettings({
                      maxRiskPerTradePct: Math.max(
                        0.25,
                        Math.min(15, Number(e.target.value) || 1)
                      ),
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] font-mono tabular-nums text-[#F8FAFC]"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] text-[#848E9C]">Daily Loss Limit (USDT)</span>
                <input
                  type="number"
                  min={50}
                  step={50}
                  value={riskSettings.dailyLossLimitUsdt}
                  onChange={(e) =>
                    updateRiskSettings({
                      dailyLossLimitUsdt: Math.max(50, Number(e.target.value) || 50),
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] font-mono tabular-nums text-[#F8FAFC]"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] text-[#848E9C]">Max Open Positions</span>
                <input
                  type="number"
                  min={1}
                  max={25}
                  value={riskSettings.maxOpenPositions}
                  onChange={(e) =>
                    updateRiskSettings({
                      maxOpenPositions: Math.max(1, Math.min(25, Number(e.target.value) || 1)),
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] font-mono tabular-nums text-[#F8FAFC]"
                />
              </label>
            </div>

            <div className="space-y-2 pt-1 text-xs">
              <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-white/[0.06] bg-[#080A0F] cursor-pointer">
                <span className="text-[#CBD5E1]">Block orders breaching leverage / risk caps</span>
                <input
                  type="checkbox"
                  checked={riskSettings.enforceGuardrails}
                  onChange={(e) => updateRiskSettings({ enforceGuardrails: e.target.checked })}
                  className="accent-[#0ECB81]"
                />
              </label>
              <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-white/[0.06] bg-[#080A0F] cursor-pointer">
                <span className="text-[#CBD5E1]">Auto-lock new trades on daily loss limit</span>
                <input
                  type="checkbox"
                  checked={riskSettings.lockOnDailyLimit}
                  onChange={(e) => updateRiskSettings({ lockOnDailyLimit: e.target.checked })}
                  className="accent-[#0ECB81]"
                />
              </label>
            </div>

            <div className="text-[11px] text-[#6E7785] flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#0ECB81] shrink-0" />
              Changes sync live across Futures, Operations Level 3, and Quick Trade tickets.
            </div>
          </div>

          {/* Drawdown / Market Shock Stress Test */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                <TrendingDown className="w-3.5 h-3.5 text-[#F6465D]" />
                Portfolio Drawdown Stress Test
              </h3>
              <div className="inline-flex rounded-md border border-white/[0.09] bg-[#06070A] p-0.5 font-mono text-[10px]">
                {([-5, -10, -15, -20] as const).map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setShockPct(pct)}
                    className={`px-2 py-0.5 rounded-sm cursor-pointer ${
                      shockPct === pct
                        ? 'bg-[#F6465D]/20 text-[#F6465D] font-bold'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-[11px]">
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-2.5">
                <div className="font-sans text-[10px] text-[#6E7785]">Est. Total Impact</div>
                <div
                  className={`text-sm font-bold mt-0.5 ${
                    portfolioAudit.shock.totalShockPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }`}
                >
                  {hideBalances
                    ? '••••'
                    : formatMoney(portfolioAudit.shock.totalShockPnl, displayCurrency, {
                        signed: true,
                      })}
                </div>
                <div className="text-[9px] text-[#6E7785]">
                  {portfolioAudit.shock.equityImpactPct.toFixed(1)}% of equity
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-2.5">
                <div className="font-sans text-[10px] text-[#6E7785]">Post-Shock Equity</div>
                <div className="text-sm font-bold text-[#EAECEF] mt-0.5">
                  {hideBalances
                    ? '••••'
                    : formatMoney(portfolioAudit.shock.postShockEquity, displayCurrency)}
                </div>
                <div
                  className={`text-[9px] ${
                    portfolioAudit.shock.liquidatedCount > 0
                      ? 'text-[#F6465D] font-semibold'
                      : 'text-[#0ECB81]'
                  }`}
                >
                  {portfolioAudit.shock.liquidatedCount > 0
                    ? `${portfolioAudit.shock.liquidatedCount} futures liq. risk`
                    : '0 liquidations triggered'}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom: Active Position Notional Exposure Chart */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[#F8FAFC]">
            Open Exposure by Position (USD Equivalent Notional)
          </h3>
          <span className="font-mono text-[10px] text-[#848E9C]">
            {futuresPositions.length} Futures · {spotHoldings.length} Spot · {stockHoldings.length} Equities
          </span>
        </div>

        {portfolioAudit.exposures.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#6E7785] flex items-center justify-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#0ECB81]" />
            100% cash — zero open directional exposure.
          </div>
        ) : (
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={portfolioAudit.exposures}
                margin={{ top: 8, right: 16, left: 0, bottom: 4 }}
              >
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
                  tickFormatter={(v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v}`)}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#080A0F',
                    borderColor: 'rgba(255,255,255,0.12)',
                    fontSize: 11,
                    borderRadius: 6,
                  }}
                  formatter={(value: unknown) => [
                    `$${Number(value ?? 0).toLocaleString()}`,
                    'Notional',
                  ]}
                />
                <Bar dataKey="value" radius={[3, 3, 0, 0]}>
                  {portfolioAudit.exposures.map((entry, idx) => (
                    <Cell key={`${entry.label}-${idx}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
};
