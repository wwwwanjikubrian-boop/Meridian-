import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  RefreshCw,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ModuleId } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import {
  calculateBreakEvenPrice,
  calculateTieredLiquidationPrice,
} from '../../core/calculations';
import { formatMoney, formatPrice } from '../../utils/format';

interface Props {
  store: TradingStore;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

const LEVERAGE_PRESETS = [2, 3, 5, 10, 15, 20, 25, 50, 75, 100, 125];

export const LiquidationCalculatorTab: React.FC<Props> = ({ store, onJumpToModule }) => {
  const defaultPair = store.cryptos[0];
  const [symbol, setSymbol] = useState<string>(defaultPair?.symbol ?? 'BTCUSDT');
  const [side, setSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [marginMode, setMarginMode] = useState<'ISOLATED' | 'CROSS'>('ISOLATED');
  const [leverage, setLeverage] = useState<number>(10);
  const [entryPrice, setEntryPrice] = useState<number>(() => defaultPair?.price ?? 96000);
  const [marginUsdt, setMarginUsdt] = useState<number>(500);
  const [walletBalance, setWalletBalance] = useState<number>(() => Math.max(1000, Math.round(store.cashUsdt)));
  const [exitPrice, setExitPrice] = useState<number>(() => Number(((defaultPair?.price ?? 96000) * 1.04).toFixed(2)));
  const [feeType, setFeeType] = useState<'TAKER' | 'MAKER'>('TAKER');
  const [bnbDiscount, setBnbDiscount] = useState<boolean>(false);

  const pair = store.cryptoMap.get(symbol) ?? defaultPair;
  const dec = pair?.decimals ?? 2;

  const syncLivePrice = (sym: string, nextSide = side) => {
    const target = store.cryptoMap.get(sym);
    if (!target) return;
    const p = Number(target.price.toFixed(target.decimals));
    setEntryPrice(p);
    setExitPrice(Number((p * (nextSide === 'LONG' ? 1.04 : 0.96)).toFixed(target.decimals)));
  };

  const handleSymbolChange = (nextSym: string) => {
    setSymbol(nextSym);
    syncLivePrice(nextSym, side);
  };

  const handleSideChange = (nextSide: 'LONG' | 'SHORT') => {
    setSide(nextSide);
    if (entryPrice > 0) {
      setExitPrice(Number((entryPrice * (nextSide === 'LONG' ? 1.04 : 0.96)).toFixed(dec)));
    }
  };

  const calc = useMemo(() => {
    const safeEntry = Math.max(0.000001, Number.isFinite(entryPrice) ? entryPrice : pair?.price ?? 1);
    const safeMargin = Math.max(1, Number.isFinite(marginUsdt) ? marginUsdt : 100);
    const safeLev = Math.max(1, Math.min(125, Number.isFinite(leverage) ? leverage : 1));
    const safeWallet = Math.max(safeMargin, Number.isFinite(walletBalance) ? walletBalance : safeMargin);
    const safeExit = Math.max(0.000001, Number.isFinite(exitPrice) ? exitPrice : safeEntry);

    const notional = safeMargin * safeLev;
    const qty = notional / safeEntry;
    const liqMeta = calculateTieredLiquidationPrice({
      side,
      marginMode,
      entryPrice: safeEntry,
      quantity: qty,
      marginUsdt: safeMargin,
      walletBalanceUsdt: safeWallet,
      notionalUsdt: notional,
    });
    const tier = liqMeta.tier;
    const exceedsTierLev = safeLev > tier.maxLeverage;

    const baseFeeRate = feeType === 'TAKER' ? 0.0004 : 0.0002;
    const feeRate = bnbDiscount ? baseFeeRate * 0.9 : baseFeeRate;
    const openFee = notional * feeRate;
    const closeFee = qty * safeExit * feeRate;
    const totalFees = openFee + closeFee;

    const maintMarginUsdt = liqMeta.maintenanceMarginUsdt;
    const liqPrice = liqMeta.liquidationPrice;
    const distPct = liqMeta.distancePct;
    const breakEvenPrice = calculateBreakEvenPrice(side, safeEntry, feeRate);

    const grossPnl = side === 'LONG' ? (safeExit - safeEntry) * qty : (safeEntry - safeExit) * qty;
    const netPnl = grossPnl - totalFees;
    const roePct = (netPnl / safeMargin) * 100;
    const collateral = marginMode === 'CROSS' ? safeWallet : safeMargin;
    const marginRatioPct = collateral > 0 ? (maintMarginUsdt / collateral) * 100 : 100;

    return {
      safeEntry,
      safeMargin,
      safeLev,
      safeWallet,
      safeExit,
      notional,
      qty,
      tier,
      exceedsTierLev,
      feeRate,
      openFee,
      closeFee,
      totalFees,
      maintMarginUsdt,
      liqPrice,
      distPct,
      breakEvenPrice,
      grossPnl,
      netPnl,
      roePct,
      marginRatioPct,
    };
  }, [entryPrice, marginUsdt, leverage, walletBalance, exitPrice, feeType, bnbDiscount, side, marginMode, pair?.price]);

  const sensitivityRows = useMemo(() => {
    return LEVERAGE_PRESETS.filter((l) => l !== 15).map((lev) => {
      const not = calc.safeMargin * lev;
      const q = not / calc.safeEntry;
      const liqMeta = calculateTieredLiquidationPrice({
        side,
        marginMode,
        entryPrice: calc.safeEntry,
        quantity: q,
        marginUsdt: calc.safeMargin,
        walletBalanceUsdt: calc.safeWallet,
        notionalUsdt: not,
      });
      const tier = liqMeta.tier;
      const liq = liqMeta.liquidationPrice;
      const dist = liqMeta.distancePct;
      const pnlAtTarget =
        (side === 'LONG' ? (calc.safeExit - calc.safeEntry) * q : (calc.safeEntry - calc.safeExit) * q) -
        (not + q * calc.safeExit) * calc.feeRate;
      const roeAtTarget = (pnlAtTarget / calc.safeMargin) * 100;
      return {
        lev,
        notional: not,
        mmrPct: tier.mmr * 100,
        liq,
        dist,
        pnlAtTarget,
        roeAtTarget,
        allowedByTier: lev <= tier.maxLeverage,
      };
    });
  }, [calc, side, marginMode]);

  const payoffCurve = useMemo(() => {
    const moveSpan = Math.min(0.45, Math.max(0.06, Math.abs(calc.distPct) / 100 * 1.35));
    const steps = 25;
    const pts: Array<{ price: number; label: string; pnl: number }> = [];
    for (let i = 0; i <= steps; i++) {
      const pct = -moveSpan + (2 * moveSpan * i) / steps;
      const px = Math.max(0.0001, calc.safeEntry * (1 + pct));
      const gross = side === 'LONG' ? (px - calc.safeEntry) * calc.qty : (calc.safeEntry - px) * calc.qty;
      const fee = (calc.notional + calc.qty * px) * calc.feeRate;
      const floored = Math.max(-calc.safeMargin * (marginMode === 'CROSS' ? 2 : 1), gross - fee);
      pts.push({
        price: Number(px.toFixed(dec)),
        label: `${pct >= 0 ? '+' : ''}${(pct * 100).toFixed(1)}%`,
        pnl: Number(floored.toFixed(2)),
      });
    }
    return pts;
  }, [calc, side, marginMode, dec]);

  const riskGrade =
    calc.distPct < 2.5
      ? { label: 'EXTREME', color: 'text-[#F6465D]' }
      : calc.distPct < 6
        ? { label: 'HIGH', color: 'text-[#F59E0B]' }
        : calc.distPct < 15
          ? { label: 'MODERATE', color: 'text-[#F0B90B]' }
          : { label: 'CONSERVATIVE', color: 'text-[#0ECB81]' };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Input Form */}
        <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Position Parameters
            </h3>
            <button
              type="button"
              onClick={() => syncLivePrice(symbol)}
              className="inline-flex items-center gap-1 text-[11px] font-mono text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              Use Live ${formatPrice(pair?.price ?? 0, dec)}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Perpetual Pair</label>
              <select
                value={symbol}
                onChange={(e) => handleSymbolChange(e.target.value)}
                className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-2 text-xs font-mono text-[#F8FAFC]"
              >
                {store.cryptos.map((c) => (
                  <option key={c.symbol} value={c.symbol}>
                    {c.symbol} (${formatPrice(c.price, c.decimals)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Margin Mode</label>
              <div className="grid grid-cols-2 gap-1 bg-[#06070A] p-0.5 rounded-md border border-white/[0.08]">
                {(['ISOLATED', 'CROSS'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMarginMode(m)}
                    className={`py-1.5 rounded text-[11px] font-mono cursor-pointer ${
                      marginMode === m ? 'bg-white/[0.12] text-[#F8FAFC] font-semibold' : 'text-[#848E9C]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Direction */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleSideChange('LONG')}
              className={`py-2 rounded-md text-xs font-semibold cursor-pointer border transition-colors ${
                side === 'LONG'
                  ? 'bg-[#0ECB81]/20 border-[#0ECB81]/60 text-[#0ECB81]'
                  : 'bg-[#06070A] border-white/[0.08] text-[#848E9C]'
              }`}
            >
              LONG (Buy)
            </button>
            <button
              type="button"
              onClick={() => handleSideChange('SHORT')}
              className={`py-2 rounded-md text-xs font-semibold cursor-pointer border transition-colors ${
                side === 'SHORT'
                  ? 'bg-[#F6465D]/20 border-[#F6465D]/60 text-[#F6465D]'
                  : 'bg-[#06070A] border-white/[0.08] text-[#848E9C]'
              }`}
            >
              SHORT (Sell)
            </button>
          </div>

          {/* Leverage Slider */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-[#848E9C]">Leverage</span>
              <span className="font-mono font-bold text-[#F0B90B]">{leverage}x</span>
            </div>
            <input
              type="range"
              min={1}
              max={125}
              value={leverage}
              onChange={(e) => setLeverage(Number(e.target.value))}
              className="w-full accent-[#F0B90B]"
            />
            <div className="flex flex-wrap gap-1 mt-2">
              {[2, 5, 10, 20, 25, 50, 75, 100, 125].map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLeverage(l)}
                  className={`px-2 py-1 rounded text-[10px] font-mono cursor-pointer ${
                    leverage === l
                      ? 'bg-[#F0B90B] text-[#06070A] font-semibold'
                      : 'bg-[#06070A] border border-white/[0.07] text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {l}x
                </button>
              ))}
            </div>
          </div>

          {/* Numeric Inputs */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Entry Price (USDT)</label>
              <input
                type="number"
                step="any"
                value={entryPrice}
                onChange={(e) => setEntryPrice(Math.max(0, Number(e.target.value) || 0))}
                className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-3 py-2 text-xs font-mono text-[#F8FAFC]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Target Exit Price</label>
              <input
                type="number"
                step="any"
                value={exitPrice}
                onChange={(e) => setExitPrice(Math.max(0, Number(e.target.value) || 0))}
                className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-3 py-2 text-xs font-mono text-[#F8FAFC]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Initial Margin (USDT)</label>
              <input
                type="number"
                min={1}
                step={50}
                value={marginUsdt}
                onChange={(e) => setMarginUsdt(Math.max(1, Number(e.target.value) || 0))}
                className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-3 py-2 text-xs font-mono text-[#F8FAFC]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">
                {marginMode === 'CROSS' ? 'Cross Wallet Balance' : 'Ref. Account Balance'}
              </label>
              <input
                type="number"
                min={marginUsdt}
                step={100}
                disabled={marginMode === 'ISOLATED'}
                value={walletBalance}
                onChange={(e) => setWalletBalance(Math.max(marginUsdt, Number(e.target.value) || 0))}
                className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-3 py-2 text-xs font-mono text-[#F8FAFC] disabled:opacity-45"
              />
            </div>
          </div>

          {/* Fee Options */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-xs">
            <div className="flex items-center gap-1.5">
              {(['TAKER', 'MAKER'] as const).map((ft) => (
                <button
                  key={ft}
                  type="button"
                  onClick={() => setFeeType(ft)}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono cursor-pointer ${
                    feeType === ft
                      ? 'bg-white/[0.12] text-[#F8FAFC]'
                      : 'text-[#848E9C] border border-white/[0.07]'
                  }`}
                >
                  {ft} ({ft === 'TAKER' ? '0.04%' : '0.02%'})
                </button>
              ))}
            </div>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[#9DA7B5] cursor-pointer">
              <input
                type="checkbox"
                checked={bnbDiscount}
                onChange={(e) => setBnbDiscount(e.target.checked)}
                className="accent-[#F0B90B]"
              />
              BNB -10% fee
            </label>
          </div>

          {calc.exceedsTierLev && (
            <div className="rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 px-3 py-2 text-[11px] text-[#FCA5A5] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#F6465D]" />
              <span>
                Binance Tier {calc.tier.tier} (notional up to ${calc.tier.maxNotional.toLocaleString()}) caps leverage at{' '}
                <strong>{calc.tier.maxLeverage}x</strong>. Reduce size or leverage.
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={() => onJumpToModule('futures', symbol)}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer"
          >
            Trade {symbol} in Futures Desk <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Outputs & Payoff Chart */}
        <div className="xl:col-span-7 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
              <div className="text-[11px] text-[#848E9C]">Est. Liquidation Price</div>
              <div className="mt-1.5 font-mono tabular-nums text-xl font-bold text-[#F6465D]">
                ${formatPrice(calc.liqPrice, dec)}
              </div>
              <div className="text-[11px] font-mono text-[#9DA7B5] mt-0.5">
                {calc.distPct.toFixed(2)}% away · <span className={riskGrade.color}>{riskGrade.label}</span>
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
              <div className="text-[11px] text-[#848E9C]">Target Net PnL (ROE)</div>
              <div
                className={`mt-1.5 font-mono tabular-nums text-xl font-bold ${
                  calc.netPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatMoney(calc.netPnl, 'USDT', { signed: true })}
              </div>
              <div className={`text-[11px] font-mono mt-0.5 ${calc.roePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                {calc.roePct >= 0 ? '+' : ''}
                {calc.roePct.toFixed(1)}% ROE
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 col-span-2 sm:col-span-1">
              <div className="text-[11px] text-[#848E9C]">Break-Even Price</div>
              <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#F8FAFC]">
                ${formatPrice(calc.breakEvenPrice, dec)}
              </div>
              <div className="text-[11px] font-mono text-[#6E7785] mt-0.5">
                Fees: ${calc.totalFees.toFixed(2)} USDT
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
            <div>
              <div className="text-[10px] text-[#6E7785] font-sans">Position Notional</div>
              <div className="text-[#F8FAFC] font-semibold mt-0.5">
                ${calc.notional.toLocaleString('en-US', { maximumFractionDigits: 2 })}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#6E7785] font-sans">Contract Qty</div>
              <div className="text-[#F8FAFC] font-semibold mt-0.5">
                {calc.qty.toFixed(dec >= 3 ? 1 : 4)} {pair?.base}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#6E7785] font-sans">Maint. Margin (Tier {calc.tier.tier})</div>
              <div className="text-[#F0B90B] font-semibold mt-0.5">
                ${calc.maintMarginUsdt.toFixed(2)} ({(calc.tier.mmr * 100).toFixed(2)}%)
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#6E7785] font-sans">Margin Ratio</div>
              <div className="text-[#EAECEF] font-semibold mt-0.5">{calc.marginRatioPct.toFixed(2)}%</div>
            </div>
          </div>

          {/* Payoff Curve */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h4 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
                  Net PnL & Liquidation Payoff Curve (USDT)
                </h4>
                <p className="text-[11px] text-[#6E7785]">
                  Simulated net return across price moves around entry (${formatPrice(calc.safeEntry, dec)})
                </p>
              </div>
            </div>
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height={220} minWidth={0}>
                <AreaChart data={payoffCurve} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} interval={4} />
                  <YAxis tick={{ fill: '#848E9C', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => `$${v}`} />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.22)" strokeDasharray="3 3" />
                  <ReferenceLine x="+0.0%" stroke="#F0B90B" strokeOpacity={0.5} strokeDasharray="2 2" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F131B',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    formatter={(v: unknown) => [`$${Number(v ?? 0).toFixed(2)} USDT`, 'Est. Net PnL']}
                    labelFormatter={(lbl, payload) => {
                      const px = payload?.[0]?.payload?.price;
                      return px !== undefined ? `Move ${lbl} · $${formatPrice(Number(px), dec)}` : String(lbl);
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="pnl"
                    stroke={side === 'LONG' ? '#0ECB81' : '#38BDF8'}
                    fill={side === 'LONG' ? 'rgba(14,203,129,0.14)' : 'rgba(56,189,248,0.14)'}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* Leverage Sensitivity Matrix */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between">
          <h3 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
            Leverage Sensitivity Matrix ({marginMode} · ${calc.safeMargin.toLocaleString()} Margin)
          </h3>
          <span className="text-[11px] font-mono text-[#6E7785]">
            Target ${formatPrice(calc.safeExit, dec)}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[680px]">
            <thead>
              <tr className="border-b border-white/[0.06] text-[11px] font-mono text-[#6E7785]">
                <th className="py-2.5 px-4 font-medium">Leverage</th>
                <th className="py-2.5 px-3 font-medium text-right">Notional (USDT)</th>
                <th className="py-2.5 px-3 font-medium text-right">MMR Tier</th>
                <th className="py-2.5 px-3 font-medium text-right">Liquidation Price</th>
                <th className="py-2.5 px-3 font-medium text-right">Distance to Liq</th>
                <th className="py-2.5 px-3 font-medium text-right">PnL at Target</th>
                <th className="py-2.5 px-4 font-medium text-right">ROE at Target</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
              {sensitivityRows.map((r) => {
                const isSelected = r.lev === leverage;
                return (
                  <tr
                    key={r.lev}
                    onClick={() => setLeverage(r.lev)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#F0B90B]/[0.08]' : 'hover:bg-white/[0.025]'
                    }`}
                  >
                    <td className="py-2.5 px-4 font-semibold text-[#F8FAFC]">
                      {r.lev}x {!r.allowedByTier && <span className="text-[10px] text-[#F6465D] ml-1">CAP</span>}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                      ${r.notional.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#848E9C]">{r.mmrPct.toFixed(2)}%</td>
                    <td className="py-2.5 px-3 text-right text-[#F6465D]">${formatPrice(r.liq, dec)}</td>
                    <td
                      className={`py-2.5 px-3 text-right ${
                        r.dist < 3 ? 'text-[#F6465D]' : r.dist < 8 ? 'text-[#F0B90B]' : 'text-[#0ECB81]'
                      }`}
                    >
                      {r.dist.toFixed(2)}%
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-semibold ${
                        r.pnlAtTarget >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }`}
                    >
                      {r.pnlAtTarget >= 0 ? '+' : ''}${r.pnlAtTarget.toFixed(2)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right ${
                        r.roeAtTarget >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }`}
                    >
                      {r.roeAtTarget >= 0 ? '+' : ''}
                      {r.roeAtTarget.toFixed(1)}%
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
