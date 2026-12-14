import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  Check,
  Lock,
  ShieldCheck,
  Target,
  Zap,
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
import { CryptoPair, FuturesContractType } from '../../types/trading';
import { calcFuturesPnl, TradingStore } from '../../store/useTradingStore';
import {
  buildContractSpec,
  calculateContractLiquidation,
  computeRiskRewardPlan,
  getCoinMContractMultiplier,
  isCoinMSupported,
} from '../../utils/futuresContracts';
import { formatCompactNumber, formatMoney, formatPrice } from '../../utils/format';

export interface LoadedSetupPayload {
  contractType?: FuturesContractType;
  side: 'LONG' | 'SHORT';
  entryPrice?: number;
  orderType: 'MARKET' | 'LIMIT';
  takeProfit: number;
  stopLoss: number;
  leverage: number;
  marginUsdt: number;
}

interface LiquidationRiskPanelProps {
  view: 'liquidation' | 'risk';
  store: TradingStore;
  pair: CryptoPair;
  contractType: FuturesContractType;
  currentLeverage: number;
  currentMargin: number;
  currentMarginMode: 'ISOLATED' | 'CROSS';
  atr: number;
  onApplyLeverage: (lev: number) => void;
  onLoadSetup: (setup: LoadedSetupPayload) => void;
  onOpenMarginModal: (posId: string) => void;
}

const SENSITIVITY_LEVS = [1, 2, 3, 5, 10, 15, 20, 25, 50, 75, 100, 125];

export const LiquidationRiskPanel: React.FC<LiquidationRiskPanelProps> = ({
  view,
  store,
  pair,
  contractType,
  currentLeverage,
  currentMargin,
  currentMarginMode,
  atr,
  onApplyLeverage,
  onLoadSetup,
  onOpenMarginModal,
}) => {
  const {
    futuresPositions,
    cryptoMap,
    metrics,
    cashUsdt,
    riskSettings,
    updateRiskSettings,
    closeMultipleFutures,
    displayCurrency,
    hideBalances,
  } = store;

  const coinMAvailable = isCoinMSupported(pair.base);
  const [calcContractType, setCalcContractType] = useState<FuturesContractType>(
    contractType === 'COIN_M' && coinMAvailable ? 'COIN_M' : 'USDS_M'
  );

  useEffect(() => {
    setCalcContractType(contractType === 'COIN_M' && coinMAvailable ? 'COIN_M' : 'USDS_M');
  }, [contractType, coinMAvailable]);

  const spec = useMemo(
    () => buildContractSpec(pair, calcContractType),
    [pair, calcContractType]
  );
  const contractMult = getCoinMContractMultiplier(pair.base);

  // =========================================================================
  // LIQUIDATION CALCULATOR STATE
  // =========================================================================
  const [liqSide, setLiqSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [liqMode, setLiqMode] = useState<'ISOLATED' | 'CROSS'>(currentMarginMode);
  const [liqEntryInput, setLiqEntryInput] = useState<string>('');
  const [liqLeverage, setLiqLeverage] = useState<number>(currentLeverage);
  const [liqMarginInput, setLiqMarginInput] = useState<string>(() =>
    String(Math.max(100, Math.round(currentMargin || 1500)))
  );
  const [liqExtraInput, setLiqExtraInput] = useState<string>('0');
  const [liqTargetInput, setLiqTargetInput] = useState<string>('');
  const [shockPct, setShockPct] = useState<number>(0);

  const liqEntry = useMemo(() => {
    const p = parseFloat(liqEntryInput);
    return Number.isFinite(p) && p > 0 ? p : spec.markPrice;
  }, [liqEntryInput, spec.markPrice]);

  const liqMarginUsd = Math.max(0, parseFloat(liqMarginInput) || 0);
  const liqExtraUsd = Math.max(0, parseFloat(liqExtraInput) || 0);
  const liqTarget = useMemo(() => {
    const p = parseFloat(liqTargetInput);
    if (Number.isFinite(p) && p > 0) return p;
    return liqSide === 'LONG' ? liqEntry * 1.05 : liqEntry * 0.95;
  }, [liqTargetInput, liqSide, liqEntry]);

  const clampedLiqLev = Math.min(spec.maxLeverage, Math.max(1, liqLeverage));

  const liqResult = useMemo(
    () =>
      calculateContractLiquidation({
        contractType: calcContractType,
        side: liqSide,
        marginMode: liqMode,
        entryPrice: liqEntry,
        leverage: clampedLiqLev,
        marginUsd: liqMarginUsd,
        extraBalanceUsd: liqMode === 'CROSS' ? Math.max(liqExtraUsd, 0) : liqExtraUsd,
        contractSizeUsd: contractMult,
      }),
    [calcContractType, liqSide, liqMode, liqEntry, clampedLiqLev, liqMarginUsd, liqExtraUsd, contractMult]
  );

  const targetPnlUsd = useMemo(() => {
    if (liqResult.quantityBase <= 0) return 0;
    const diff = liqSide === 'LONG' ? liqTarget - liqEntry : liqEntry - liqTarget;
    return diff * liqResult.quantityBase;
  }, [liqResult.quantityBase, liqSide, liqTarget, liqEntry]);

  const targetRoePct = liqMarginUsd > 0 ? (targetPnlUsd / liqMarginUsd) * 100 : 0;

  const targetPnlCoin = useMemo(() => {
    if (calcContractType !== 'COIN_M' || liqResult.notionalUsd <= 0 || liqTarget <= 0 || liqEntry <= 0) {
      return 0;
    }
    return liqSide === 'LONG'
      ? liqResult.notionalUsd * (1 / liqEntry - 1 / liqTarget)
      : liqResult.notionalUsd * (1 / liqTarget - 1 / liqEntry);
  }, [calcContractType, liqResult.notionalUsd, liqSide, liqEntry, liqTarget]);

  const sensitivityRows = useMemo(() => {
    return SENSITIVITY_LEVS.filter((lv) => lv <= spec.maxLeverage).map((lv) => {
      const res = calculateContractLiquidation({
        contractType: calcContractType,
        side: liqSide,
        marginMode: liqMode,
        entryPrice: liqEntry,
        leverage: lv,
        marginUsd: liqMarginUsd,
        extraBalanceUsd: liqExtraUsd,
        contractSizeUsd: contractMult,
      });
      const diff = liqSide === 'LONG' ? liqTarget - liqEntry : liqEntry - liqTarget;
      const projPnl = diff * res.quantityBase;
      const projRoe = liqMarginUsd > 0 ? (projPnl / liqMarginUsd) * 100 : 0;
      const riskLabel =
        res.distancePct === null
          ? 'No Liq'
          : res.distancePct < 2.5
            ? 'Extreme'
            : res.distancePct < 6
              ? 'High'
              : res.distancePct < 15
                ? 'Moderate'
                : 'Conservative';
      return { lev: lv, res, projPnl, projRoe, riskLabel };
    });
  }, [spec.maxLeverage, calcContractType, liqSide, liqMode, liqEntry, liqMarginUsd, liqExtraUsd, contractMult, liqTarget]);

  // Price ladder visual markers (Liq <-> Entry <-> Mark <-> Target)
  const ladderBounds = useMemo(() => {
    const pts = [liqEntry, spec.markPrice, liqTarget];
    if (liqResult.liquidationPrice !== null && liqResult.liquidationPrice > 0) {
      pts.push(liqResult.liquidationPrice);
    }
    const min = Math.min(...pts) * 0.985;
    const max = Math.max(...pts) * 1.015;
    const span = Math.max(0.0001, max - min);
    const toPct = (v: number) => Math.min(98, Math.max(2, ((v - min) / span) * 100));
    return {
      min,
      max,
      liqPct: liqResult.liquidationPrice ? toPct(liqResult.liquidationPrice) : null,
      entryPct: toPct(liqEntry),
      markPct: toPct(spec.markPrice),
      targetPct: toPct(liqTarget),
    };
  }, [liqEntry, spec.markPrice, liqTarget, liqResult.liquidationPrice]);

  // Portfolio stress-test simulation
  const stressRows = useMemo(() => {
    return futuresPositions.map((pos) => {
      const pMeta = cryptoMap.get(pos.symbol);
      const mark = pMeta?.price ?? pos.entryPrice;
      const shockedPrice = Math.max(0.00001, mark * (1 + shockPct / 100));
      const { pnl: nowPnl } = calcFuturesPnl(pos, mark);
      const { pnl: projPnl, roePct: projRoe } = calcFuturesPnl(pos, shockedPrice);
      const hasLiq = pos.liquidationPrice > 0;
      const isLiquidated =
        hasLiq &&
        (pos.side === 'LONG'
          ? shockedPrice <= pos.liquidationPrice
          : shockedPrice >= pos.liquidationPrice);
      const bufferPct = !hasLiq
        ? null
        : pos.side === 'LONG'
          ? ((shockedPrice - pos.liquidationPrice) / shockedPrice) * 100
          : ((pos.liquidationPrice - shockedPrice) / shockedPrice) * 100;
      return {
        pos,
        dec: pMeta?.decimals ?? 2,
        mark,
        shockedPrice,
        nowPnl,
        projPnl: isLiquidated ? -pos.margin : projPnl,
        projRoe: isLiquidated ? -100 : projRoe,
        isLiquidated,
        bufferPct,
      };
    });
  }, [futuresPositions, cryptoMap, shockPct]);

  const stressTotalDelta = useMemo(
    () => stressRows.reduce((acc, r) => acc + (r.projPnl - r.nowPnl), 0),
    [stressRows]
  );

  // =========================================================================
  // RISK & REWARD ANALYSIS STATE
  // =========================================================================
  const [rrSide, setRrSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [rrEquityInput, setRrEquityInput] = useState<string>('');
  const [rrRiskPctInput, setRrRiskPctInput] = useState<string>(
    String(riskSettings.maxRiskPerTradePct)
  );
  const [rrLeverage, setRrLeverage] = useState<number>(Math.min(20, currentLeverage));
  const [rrEntryInput, setRrEntryInput] = useState<string>('');
  const [rrStopPctInput, setRrStopPctInput] = useState<string>('1.8');
  const [rrTargetMultipleInput, setRrTargetMultipleInput] = useState<string>('2.5');
  const [rrFeeTier, setRrFeeTier] = useState<'MAKER' | 'TAKER'>('TAKER');
  const [rrHoldCycles, setRrHoldCycles] = useState<number>(3); // 24h = 3x 8h cycles
  const [rrWinRatePct, setRrWinRatePct] = useState<number>(48);
  const [tp1R, setTp1R] = useState<string>('1.2');
  const [tp2R, setTp2R] = useState<string>('2.2');
  const [tp3R, setTp3R] = useState<string>('3.5');
  const [confirmFlatten, setConfirmFlatten] = useState<'all' | 'losing' | null>(null);

  const rrEquity = useMemo(() => {
    const v = parseFloat(rrEquityInput);
    if (Number.isFinite(v) && v > 0) return v;
    return Math.max(1000, metrics.totalEquity || cashUsdt || 25_000);
  }, [rrEquityInput, metrics.totalEquity, cashUsdt]);

  const rrEntry = useMemo(() => {
    const v = parseFloat(rrEntryInput);
    return Number.isFinite(v) && v > 0 ? v : spec.markPrice;
  }, [rrEntryInput, spec.markPrice]);

  const rrStopPct = Math.max(0.1, Math.min(40, parseFloat(rrStopPctInput) || 1.8));
  const rrTargetMult = Math.max(0.3, Math.min(20, parseFloat(rrTargetMultipleInput) || 2.5));
  const rrStopPrice =
    rrSide === 'LONG'
      ? Math.max(0.00001, rrEntry * (1 - rrStopPct / 100))
      : rrEntry * (1 + rrStopPct / 100);
  const rrTpPrice =
    rrSide === 'LONG'
      ? rrEntry * (1 + (rrStopPct * rrTargetMult) / 100)
      : Math.max(0.00001, rrEntry * (1 - (rrStopPct * rrTargetMult) / 100));

  const activeFeeRate =
    rrFeeTier === 'MAKER' ? spec.makerFeeRate : spec.takerFeeRate;

  const rrPlan = useMemo(
    () =>
      computeRiskRewardPlan({
        contractType: calcContractType,
        side: rrSide,
        marginMode: currentMarginMode,
        accountEquityUsd: rrEquity,
        riskPct: parseFloat(rrRiskPctInput) || 1.5,
        leverage: Math.min(spec.maxLeverage, Math.max(1, rrLeverage)),
        entryPrice: rrEntry,
        stopLossPrice: rrStopPrice,
        takeProfitPrice: rrTpPrice,
        feeRate: activeFeeRate,
        fundingRate: spec.fundingRate,
        holdCycles8h: rrHoldCycles,
        winRatePct: rrWinRatePct,
        contractSizeUsd: contractMult,
        tpMultiples: [
          Math.max(0.3, parseFloat(tp1R) || 1.2),
          Math.max(0.5, parseFloat(tp2R) || 2.2),
          Math.max(0.8, parseFloat(tp3R) || 3.5),
        ],
        tpWeights: [30, 40, 30],
      }),
    [
      calcContractType,
      rrSide,
      currentMarginMode,
      rrEquity,
      rrRiskPctInput,
      spec.maxLeverage,
      spec.fundingRate,
      rrLeverage,
      rrEntry,
      rrStopPrice,
      rrTpPrice,
      activeFeeRate,
      rrHoldCycles,
      rrWinRatePct,
      contractMult,
      tp1R,
      tp2R,
      tp3R,
    ]
  );

  // Expectancy curve across 20%..80% win rates
  const expectancyCurve = useMemo(() => {
    const out: Array<{ wr: number; evUsd: number; evR: number }> = [];
    for (let wr = 20; wr <= 80; wr += 5) {
      const p = wr / 100;
      const evUsd = p * rrPlan.netRewardUsd - (1 - p) * rrPlan.netRiskUsd;
      const evR = rrPlan.netRiskUsd > 0 ? evUsd / rrPlan.netRiskUsd : 0;
      out.push({ wr, evUsd: Number(evUsd.toFixed(2)), evR: Number(evR.toFixed(2)) });
    }
    return out;
  }, [rrPlan.netRewardUsd, rrPlan.netRiskUsd]);

  const losingPositionsCount = useMemo(
    () =>
      futuresPositions.filter((p) => {
        const m = cryptoMap.get(p.symbol)?.price ?? p.entryPrice;
        return calcFuturesPnl(p, m).pnl < 0;
      }).length,
    [futuresPositions, cryptoMap]
  );

  const applyAtrStop = () => {
    if (rrEntry <= 0) return;
    const pct = Math.max(0.25, Math.min(15, ((atr * 1.4) / rrEntry) * 100));
    setRrStopPctInput(pct.toFixed(2));
  };

  // =========================================================================
  // RENDER: LIQUIDATION PRICE CALCULATOR VIEW
  // =========================================================================
  if (view === 'liquidation') {
    const riskBarColor =
      liqResult.distancePct === null
        ? 'bg-[#0ECB81]'
        : liqResult.distancePct < 3
          ? 'bg-[#F6465D]'
          : liqResult.distancePct < 8
            ? 'bg-[#F0B90B]'
            : 'bg-[#0ECB81]';

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Input Panel */}
          <div className="lg:col-span-5 p-3.5 rounded-lg bg-[#06070A] border border-white/[0.07] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#EAECEF]">
                <Calculator className="w-3.5 h-3.5 text-[#F0B90B]" />
                <span>Liquidation Calculator · {pair.base}</span>
              </div>
              <div className="flex items-center gap-1 bg-[#0B0E13] p-0.5 rounded border border-white/[0.07] text-[10px]">
                <button
                  type="button"
                  onClick={() => setCalcContractType('USDS_M')}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                    calcContractType === 'USDS_M'
                      ? 'bg-[#A78BFA]/20 text-[#C4B5FD]'
                      : 'text-[#848E9C]'
                  }`}
                >
                  USDⓈ-M
                </button>
                <button
                  type="button"
                  disabled={!coinMAvailable}
                  onClick={() => coinMAvailable && setCalcContractType('COIN_M')}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    calcContractType === 'COIN_M'
                      ? 'bg-[#F0B90B]/20 text-[#F0B90B]'
                      : 'text-[#848E9C]'
                  }`}
                >
                  COIN-M
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="grid grid-cols-2 p-0.5 rounded bg-[#0B0E13] border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setLiqSide('LONG')}
                  className={`py-1.5 rounded text-xs font-semibold cursor-pointer ${
                    liqSide === 'LONG' ? 'bg-[#0ECB81] text-[#06070A]' : 'text-[#848E9C]'
                  }`}
                >
                  Long
                </button>
                <button
                  type="button"
                  onClick={() => setLiqSide('SHORT')}
                  className={`py-1.5 rounded text-xs font-semibold cursor-pointer ${
                    liqSide === 'SHORT' ? 'bg-[#F6465D] text-white' : 'text-[#848E9C]'
                  }`}
                >
                  Short
                </button>
              </div>

              <div className="grid grid-cols-2 p-0.5 rounded bg-[#0B0E13] border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setLiqMode('ISOLATED')}
                  className={`py-1.5 rounded text-xs font-medium cursor-pointer ${
                    liqMode === 'ISOLATED'
                      ? 'bg-white/[0.12] text-[#EAECEF]'
                      : 'text-[#848E9C]'
                  }`}
                >
                  Isolated
                </button>
                <button
                  type="button"
                  onClick={() => setLiqMode('CROSS')}
                  className={`py-1.5 rounded text-xs font-medium cursor-pointer ${
                    liqMode === 'CROSS'
                      ? 'bg-white/[0.12] text-[#EAECEF]'
                      : 'text-[#848E9C]'
                  }`}
                >
                  Cross
                </button>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="flex justify-between text-[10px] text-[#848E9C] mb-1">
                    <span>Entry Price</span>
                    <button
                      type="button"
                      onClick={() => setLiqEntryInput(spec.markPrice.toFixed(pair.decimals))}
                      className="text-[#C4B5FD] hover:underline cursor-pointer"
                    >
                      Mark
                    </button>
                  </div>
                  <input
                    type="number"
                    step="any"
                    value={liqEntryInput}
                    placeholder={spec.markPrice.toFixed(pair.decimals)}
                    onChange={(e) => setLiqEntryInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono tabular-nums text-[#EAECEF] focus:outline-none focus:border-[#F0B90B]/50"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[10px] text-[#848E9C] mb-1">
                    <span>Target Exit</span>
                    <span className="font-mono text-[#6B7280]">
                      {liqSide === 'LONG' ? '+5%' : '-5%'}
                    </span>
                  </div>
                  <input
                    type="number"
                    step="any"
                    value={liqTargetInput}
                    placeholder={liqTarget.toFixed(pair.decimals)}
                    onChange={(e) => setLiqTargetInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono tabular-nums text-[#EAECEF] focus:outline-none focus:border-[#0ECB81]/50"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[10px] text-[#848E9C] mb-1">
                  <span>Leverage (Max {spec.maxLeverage}x)</span>
                  <span className="font-mono text-xs font-semibold text-[#C4B5FD]">
                    {clampedLiqLev}x
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={spec.maxLeverage}
                  value={clampedLiqLev}
                  onChange={(e) => setLiqLeverage(Number(e.target.value))}
                  className="w-full accent-[#A78BFA] cursor-pointer"
                />
                <div className="flex flex-wrap gap-1 mt-1">
                  {[1, 3, 5, 10, 20, 50, 100]
                    .filter((lv) => lv <= spec.maxLeverage)
                    .map((lv) => (
                      <button
                        key={lv}
                        type="button"
                        onClick={() => setLiqLeverage(lv)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer border ${
                          clampedLiqLev === lv
                            ? 'bg-[#A78BFA]/20 text-[#C4B5FD] border-[#A78BFA]/40'
                            : 'bg-[#0B0E13] text-[#848E9C] border-white/[0.06] hover:text-[#EAECEF]'
                        }`}
                      >
                        {lv}x
                      </button>
                    ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-[#848E9C] mb-1">
                    Initial Margin ({calcContractType === 'COIN_M' ? 'USD eq.' : 'USDT'})
                  </label>
                  <input
                    type="number"
                    min={10}
                    step="any"
                    value={liqMarginInput}
                    onChange={(e) => setLiqMarginInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono tabular-nums text-[#EAECEF] focus:outline-none focus:border-[#F0B90B]/50"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[10px] text-[#848E9C] mb-1">
                    <span>{liqMode === 'CROSS' ? 'Extra Wallet Bal' : 'Added Margin'}</span>
                    {liqMode === 'CROSS' && (
                      <button
                        type="button"
                        onClick={() =>
                          setLiqExtraInput(String(Math.max(0, Math.round(cashUsdt - liqMarginUsd))))
                        }
                        className="text-[#C4B5FD] hover:underline cursor-pointer"
                      >
                        Use Bal
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={liqExtraInput}
                    onChange={(e) => setLiqExtraInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono tabular-nums text-[#EAECEF] focus:outline-none focus:border-[#F0B90B]/50"
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                onApplyLeverage(clampedLiqLev);
                const sl =
                  liqSide === 'LONG'
                    ? liqResult.liquidationPrice
                      ? liqEntry - (liqEntry - liqResult.liquidationPrice) * 0.55
                      : liqEntry * 0.96
                    : liqResult.liquidationPrice
                      ? liqEntry + (liqResult.liquidationPrice - liqEntry) * 0.55
                      : liqEntry * 1.04;
                onLoadSetup({
                  contractType: calcContractType,
                  side: liqSide,
                  orderType: liqEntryInput ? 'LIMIT' : 'MARKET',
                  entryPrice: liqEntry,
                  leverage: clampedLiqLev,
                  marginUsdt: Math.max(10, Math.round(liqMarginUsd)),
                  takeProfit: Number(liqTarget.toFixed(pair.decimals)),
                  stopLoss: Number(Math.max(0.0001, sl).toFixed(pair.decimals)),
                });
              }}
              className="w-full py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8C832] text-[#06070A] text-xs font-semibold cursor-pointer transition-colors"
            >
              Load {calcContractType === 'COIN_M' ? 'COIN-M' : 'USDⓈ-M'} Setup into Ticket
            </button>
          </div>

          {/* Output & Visual Price Ladder */}
          <div className="lg:col-span-7 p-3.5 rounded-lg bg-[#06070A] border border-white/[0.07] space-y-3.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[#6B7280]">
                  Estimated {calcContractType === 'COIN_M' ? 'Inverse (COIN-M)' : 'Linear (USDⓈ-M)'}{' '}
                  Liquidation Price
                </div>
                {liqResult.isZeroLiqHedge ? (
                  <div className="text-2xl font-mono font-bold text-[#0ECB81] mt-0.5">
                    No Liquidation (1x Hedge)
                  </div>
                ) : (
                  <div className="text-2xl font-mono font-bold text-[#F59E0B] tabular-nums mt-0.5">
                    {liqResult.liquidationPrice !== null
                      ? formatPrice(liqResult.liquidationPrice, pair.decimals)
                      : '—'}
                  </div>
                )}
                <div className="text-[11px] text-[#848E9C] mt-0.5">
                  {liqResult.isZeroLiqHedge
                    ? `1x COIN-M Short collateralized in ${pair.base} forms a delta-neutral synthetic USD hedge.`
                    : `Tier ${liqResult.tier.tier} · MMR ${liqResult.tier.mmr}% · Eff. Leverage ${liqResult.effectiveLeverage}x`}
                </div>
              </div>

              <div className="text-right font-mono tabular-nums">
                <div className="text-[10px] font-sans text-[#6B7280]">Buffer from Entry</div>
                <div
                  className={`text-lg font-semibold ${
                    liqResult.distancePct === null
                      ? 'text-[#0ECB81]'
                      : liqResult.distancePct < 3
                        ? 'text-[#F6465D]'
                        : liqResult.distancePct < 8
                          ? 'text-[#F0B90B]'
                          : 'text-[#0ECB81]'
                  }`}
                >
                  {liqResult.distancePct === null ? '∞' : `${liqResult.distancePct.toFixed(2)}%`}
                </div>
                <div className="w-28 h-1.5 bg-white/[0.07] rounded-sm overflow-hidden mt-1 ml-auto">
                  <div
                    className={`h-full rounded-sm ${riskBarColor}`}
                    style={{
                      width: `${
                        liqResult.distancePct === null
                          ? 100
                          : Math.min(100, Math.max(4, liqResult.distancePct * 3))
                      }%`,
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Detail KPI Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
              <div className="p-2 rounded bg-[#0B0E13] border border-white/[0.05]">
                <div className="text-[10px] font-sans text-[#6B7280]">Position Size</div>
                <div className="text-[#EAECEF] font-semibold mt-0.5">
                  ${formatCompactNumber(liqResult.notionalUsd)}
                </div>
                <div className="text-[10px] text-[#6B7280]">
                  {calcContractType === 'COIN_M'
                    ? `${Math.round(liqResult.contracts).toLocaleString()} cont ($${contractMult})`
                    : `${liqResult.quantityBase.toFixed(4)} ${pair.base}`}
                </div>
              </div>

              <div className="p-2 rounded bg-[#0B0E13] border border-white/[0.05]">
                <div className="text-[10px] font-sans text-[#6B7280]">Bankruptcy Price</div>
                <div className="text-[#F6465D] font-semibold mt-0.5">
                  {liqResult.bankruptcyPrice !== null
                    ? formatPrice(liqResult.bankruptcyPrice, pair.decimals)
                    : 'None'}
                </div>
                <div className="text-[10px] text-[#6B7280]">
                  Maint ${liqResult.maintenanceMarginUsd.toFixed(2)}
                </div>
              </div>

              <div className="p-2 rounded bg-[#0B0E13] border border-white/[0.05]">
                <div className="text-[10px] font-sans text-[#6B7280]">Breakeven (Fees)</div>
                <div className="text-[#CBD5E1] font-semibold mt-0.5">
                  {formatPrice(liqResult.breakevenPrice, pair.decimals)}
                </div>
                <div className="text-[10px] text-[#6B7280]">
                  {calcContractType === 'COIN_M' ? '0.05%×2 taker' : '0.04%×2 taker'}
                </div>
              </div>

              <div className="p-2 rounded bg-[#0B0E13] border border-white/[0.05]">
                <div className="text-[10px] font-sans text-[#6B7280]">PnL @ Target</div>
                <div
                  className={`font-semibold mt-0.5 ${
                    targetPnlUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }`}
                >
                  {targetPnlUsd >= 0 ? '+' : ''}${targetPnlUsd.toFixed(2)}
                </div>
                <div className="text-[10px] text-[#848E9C]">
                  {calcContractType === 'COIN_M'
                    ? `${targetPnlCoin >= 0 ? '+' : ''}${targetPnlCoin.toFixed(4)} ${pair.base}`
                    : `${targetRoePct >= 0 ? '+' : ''}${targetRoePct.toFixed(1)}% ROE`}
                </div>
              </div>
            </div>

            {/* Visual Price Ladder */}
            <div className="p-3 rounded bg-[#0B0E13] border border-white/[0.05] space-y-2">
              <div className="flex items-center justify-between text-[10px] text-[#848E9C]">
                <span>Visual Price Ladder</span>
                <span className="font-mono">
                  {formatPrice(ladderBounds.min, pair.decimals)} —{' '}
                  {formatPrice(ladderBounds.max, pair.decimals)}
                </span>
              </div>
              <div className="relative h-7 bg-white/[0.04] rounded-sm border border-white/[0.06]">
                {ladderBounds.liqPct !== null && (
                  <div
                    title={`Liquidation: ${formatPrice(liqResult.liquidationPrice!, pair.decimals)}`}
                    className="absolute top-0 bottom-0 w-1 bg-[#F59E0B]"
                    style={{ left: `${ladderBounds.liqPct}%` }}
                  />
                )}
                <div
                  title={`Entry: ${formatPrice(liqEntry, pair.decimals)}`}
                  className="absolute top-0 bottom-0 w-1 bg-[#EAECEF]"
                  style={{ left: `${ladderBounds.entryPct}%` }}
                />
                <div
                  title={`Mark: ${formatPrice(spec.markPrice, pair.decimals)}`}
                  className="absolute top-1 bottom-1 w-0.5 bg-[#38BDF8]"
                  style={{ left: `${ladderBounds.markPct}%` }}
                />
                <div
                  title={`Target: ${formatPrice(liqTarget, pair.decimals)}`}
                  className="absolute top-0 bottom-0 w-1 bg-[#0ECB81]"
                  style={{ left: `${ladderBounds.targetPct}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-mono tabular-nums">
                <span className="text-[#F59E0B]">
                  ■ Liq:{' '}
                  {liqResult.liquidationPrice !== null
                    ? formatPrice(liqResult.liquidationPrice, pair.decimals)
                    : 'None'}
                </span>
                <span className="text-[#EAECEF]">
                  ■ Entry: {formatPrice(liqEntry, pair.decimals)}
                </span>
                <span className="text-[#38BDF8]">
                  ■ Mark: {formatPrice(spec.markPrice, pair.decimals)}
                </span>
                <span className="text-[#0ECB81]">
                  ■ Target: {formatPrice(liqTarget, pair.decimals)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Leverage Sensitivity Matrix */}
        <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#EAECEF]">
              Leverage Sensitivity Matrix ({calcContractType === 'COIN_M' ? 'COIN-M Inverse' : 'USDⓈ-M Linear'})
            </span>
            <span className="text-[10px] text-[#6B7280]">Click any row to apply leverage</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-xs font-mono tabular-nums border-collapse">
              <thead>
                <tr className="border-b border-white/[0.06] text-[10px] font-sans uppercase text-[#6B7280] text-right">
                  <th className="py-1.5 px-2 text-left">Lev</th>
                  <th className="py-1.5 px-2">Notional</th>
                  <th className="py-1.5 px-2">MMR</th>
                  <th className="py-1.5 px-2">Liq Price</th>
                  <th className="py-1.5 px-2">Buffer</th>
                  <th className="py-1.5 px-2">Target PnL</th>
                  <th className="py-1.5 px-2">Target ROE</th>
                  <th className="py-1.5 px-2 text-center">Risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {sensitivityRows.map((row) => {
                  const isCur = row.lev === clampedLiqLev;
                  return (
                    <tr
                      key={row.lev}
                      onClick={() => {
                        setLiqLeverage(row.lev);
                        onApplyLeverage(row.lev);
                      }}
                      className={`cursor-pointer transition-colors ${
                        isCur ? 'bg-[#A78BFA]/12' : 'hover:bg-white/[0.025]'
                      }`}
                    >
                      <td className="py-1.5 px-2 text-left font-semibold text-[#C4B5FD]">
                        {row.lev}x
                      </td>
                      <td className="py-1.5 px-2 text-right text-[#EAECEF]">
                        ${formatCompactNumber(row.res.notionalUsd)}
                      </td>
                      <td className="py-1.5 px-2 text-right text-[#848E9C]">
                        {row.res.tier.mmr}%
                      </td>
                      <td className="py-1.5 px-2 text-right text-[#F59E0B]">
                        {row.res.liquidationPrice !== null
                          ? formatPrice(row.res.liquidationPrice, pair.decimals)
                          : 'No Liq'}
                      </td>
                      <td className="py-1.5 px-2 text-right text-[#CBD5E1]">
                        {row.res.distancePct === null ? '∞' : `${row.res.distancePct.toFixed(2)}%`}
                      </td>
                      <td
                        className={`py-1.5 px-2 text-right ${
                          row.projPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {row.projPnl >= 0 ? '+' : ''}${row.projPnl.toFixed(0)}
                      </td>
                      <td
                        className={`py-1.5 px-2 text-right ${
                          row.projRoe >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {row.projRoe >= 0 ? '+' : ''}
                        {row.projRoe.toFixed(0)}%
                      </td>
                      <td className="py-1.5 px-2 text-center font-sans">
                        <span
                          className={`inline-block px-1.5 py-0.2 rounded text-[10px] font-semibold ${
                            row.riskLabel === 'Extreme'
                              ? 'bg-[#F6465D]/15 text-[#F6465D]'
                              : row.riskLabel === 'High'
                                ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                                : row.riskLabel === 'Moderate'
                                  ? 'bg-[#38BDF8]/15 text-[#38BDF8]'
                                  : 'bg-[#0ECB81]/15 text-[#0ECB81]'
                          }`}
                        >
                          {row.riskLabel}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Portfolio Market Shock Stress-Test */}
        <div className="p-3 rounded-lg bg-[#06070A] border border-white/[0.06] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[#EAECEF]">
                Live Portfolio Shock Stress-Test ({futuresPositions.length} open)
              </div>
              <div className="text-[10px] text-[#6B7280]">
                Simulate an instant market move across all open USDⓈ-M &amp; COIN-M positions
              </div>
            </div>
            <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
              <span
                className={`font-semibold ${
                  shockPct > 0
                    ? 'text-[#0ECB81]'
                    : shockPct < 0
                      ? 'text-[#F6465D]'
                      : 'text-[#CBD5E1]'
                }`}
              >
                Shock: {shockPct >= 0 ? '+' : ''}
                {shockPct}%
              </span>
              {futuresPositions.length > 0 && (
                <span
                  className={
                    stressTotalDelta >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }
                >
                  Δ {stressTotalDelta >= 0 ? '+' : ''}
                  {formatMoney(stressTotalDelta, displayCurrency, { hide: hideBalances })}
                </span>
              )}
              {shockPct !== 0 && (
                <button
                  type="button"
                  onClick={() => setShockPct(0)}
                  className="text-[10px] font-sans text-[#848E9C] hover:text-[#EAECEF] underline cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          <input
            type="range"
            min={-25}
            max={25}
            step={1}
            value={shockPct}
            onChange={(e) => setShockPct(Number(e.target.value))}
            className="w-full accent-[#F0B90B] cursor-pointer"
          />

          {stressRows.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {stressRows.map((r) => (
                <div
                  key={r.pos.id}
                  className={`p-2.5 rounded border text-xs ${
                    r.isLiquidated
                      ? 'bg-[#F6465D]/10 border-[#F6465D]/40'
                      : 'bg-[#0B0E13] border-white/[0.06]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-[#EAECEF]">
                      {r.pos.contractLabel ?? r.pos.symbol}{' '}
                      <span
                        className={
                          r.pos.side === 'LONG' ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }
                      >
                        {r.pos.side} {r.pos.leverage}x
                      </span>
                    </span>
                    {r.isLiquidated ? (
                      <span className="px-1.5 py-0.2 rounded bg-[#F6465D] text-white text-[9px] font-bold">
                        LIQUIDATED
                      </span>
                    ) : (
                      <span className="font-mono text-[10px] text-[#848E9C]">
                        Buf {r.bufferPct === null ? '∞' : `${r.bufferPct.toFixed(1)}%`}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between mt-1.5 font-mono tabular-nums">
                    <span className="text-[11px] text-[#848E9C]">
                      {formatPrice(r.shockedPrice, r.dec)}
                    </span>
                    <span
                      className={
                        r.projPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }
                    >
                      {r.projPnl >= 0 ? '+' : ''}
                      {formatMoney(r.projPnl, displayCurrency, { hide: hideBalances })} (
                      {r.projRoe.toFixed(0)}%)
                    </span>
                  </div>
                  {(r.isLiquidated || (r.bufferPct !== null && r.bufferPct < 8)) && (
                    <button
                      type="button"
                      onClick={() => onOpenMarginModal(r.pos.id)}
                      className="mt-2 w-full py-1 rounded bg-[#F0B90B]/15 hover:bg-[#F0B90B]/25 text-[#F0B90B] text-[10px] font-semibold cursor-pointer"
                    >
                      Add Margin to Defend
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-[#6B7280] py-1">
              Open a USDⓈ-M or COIN-M futures position to stress-test live liquidation buffers.
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // RENDER: RISK & REWARD ANALYSIS VIEW
  // =========================================================================
  const riskBarWidthPct =
    rrPlan.netRiskUsd + Math.max(0, rrPlan.netRewardUsd) > 0
      ? (rrPlan.netRiskUsd / (rrPlan.netRiskUsd + Math.max(0, rrPlan.netRewardUsd))) * 100
      : 50;

  const exceedsRiskCap =
    riskSettings.enforceGuardrails && rrPlan.riskPctOfEquity > riskSettings.maxRiskPerTradePct;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Position Sizer & Risk Parameters */}
        <div className="lg:col-span-5 p-3.5 rounded-lg bg-[#06070A] border border-white/[0.07] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#EAECEF]">
              <Target className="w-3.5 h-3.5 text-[#0ECB81]" />
              <span>Risk &amp; Reward Planner · {pair.base}</span>
            </div>
            <div className="flex items-center gap-1 bg-[#0B0E13] p-0.5 rounded border border-white/[0.07] text-[10px]">
              <button
                type="button"
                onClick={() => setCalcContractType('USDS_M')}
                className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                  calcContractType === 'USDS_M'
                    ? 'bg-[#A78BFA]/20 text-[#C4B5FD]'
                    : 'text-[#848E9C]'
                }`}
              >
                USDⓈ-M
              </button>
              <button
                type="button"
                disabled={!coinMAvailable}
                onClick={() => coinMAvailable && setCalcContractType('COIN_M')}
                className={`px-2 py-0.5 rounded font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  calcContractType === 'COIN_M'
                    ? 'bg-[#F0B90B]/20 text-[#F0B90B]'
                    : 'text-[#848E9C]'
                }`}
              >
                COIN-M
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="grid grid-cols-2 p-0.5 rounded bg-[#0B0E13] border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setRrSide('LONG')}
                className={`py-1.5 rounded text-xs font-semibold cursor-pointer ${
                  rrSide === 'LONG' ? 'bg-[#0ECB81] text-[#06070A]' : 'text-[#848E9C]'
                }`}
              >
                Long
              </button>
              <button
                type="button"
                onClick={() => setRrSide('SHORT')}
                className={`py-1.5 rounded text-xs font-semibold cursor-pointer ${
                  rrSide === 'SHORT' ? 'bg-[#F6465D] text-white' : 'text-[#848E9C]'
                }`}
              >
                Short
              </button>
            </div>

            <div className="grid grid-cols-2 p-0.5 rounded bg-[#0B0E13] border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setRrFeeTier('MAKER')}
                className={`py-1.5 rounded text-[11px] font-medium cursor-pointer ${
                  rrFeeTier === 'MAKER'
                    ? 'bg-white/[0.12] text-[#EAECEF]'
                    : 'text-[#848E9C]'
                }`}
              >
                Maker 0.02%
              </button>
              <button
                type="button"
                onClick={() => setRrFeeTier('TAKER')}
                className={`py-1.5 rounded text-[11px] font-medium cursor-pointer ${
                  rrFeeTier === 'TAKER'
                    ? 'bg-white/[0.12] text-[#EAECEF]'
                    : 'text-[#848E9C]'
                }`}
              >
                Taker {(spec.takerFeeRate * 100).toFixed(2)}%
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <label className="block text-[10px] text-[#848E9C] mb-1">
                Account Equity (USD)
              </label>
              <input
                type="number"
                min={100}
                step="any"
                value={rrEquityInput}
                placeholder={Math.round(rrEquity).toString()}
                onChange={(e) => setRrEquityInput(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono tabular-nums text-[#EAECEF] focus:outline-none focus:border-[#0ECB81]/50"
              />
            </div>
            <div>
              <label className="block text-[10px] text-[#848E9C] mb-1">
                Risk per Trade (%)
              </label>
              <input
                type="number"
                min={0.1}
                max={25}
                step={0.1}
                value={rrRiskPctInput}
                onChange={(e) => setRrRiskPctInput(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono tabular-nums text-[#EAECEF] focus:outline-none focus:border-[#F0B90B]/50"
              />
            </div>

            <div>
              <div className="flex justify-between text-[10px] text-[#848E9C] mb-1">
                <span>Entry Price</span>
                <button
                  type="button"
                  onClick={() => setRrEntryInput(spec.markPrice.toFixed(pair.decimals))}
                  className="text-[#C4B5FD] hover:underline cursor-pointer"
                >
                  Mark
                </button>
              </div>
              <input
                type="number"
                step="any"
                value={rrEntryInput}
                placeholder={spec.markPrice.toFixed(pair.decimals)}
                onChange={(e) => setRrEntryInput(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono tabular-nums text-[#EAECEF] focus:outline-none focus:border-[#C4B5FD]/50"
              />
            </div>
            <div>
              <label className="block text-[10px] text-[#848E9C] mb-1">
                Leverage (1–{spec.maxLeverage}x)
              </label>
              <input
                type="number"
                min={1}
                max={spec.maxLeverage}
                value={rrLeverage}
                onChange={(e) => setRrLeverage(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono tabular-nums text-[#EAECEF] focus:outline-none focus:border-[#C4B5FD]/50"
              />
            </div>

            <div>
              <div className="flex justify-between text-[10px] text-[#848E9C] mb-1">
                <span>Stop Loss (%)</span>
                <button
                  type="button"
                  onClick={applyAtrStop}
                  className="text-[#F0B90B] hover:underline cursor-pointer"
                >
                  1.4× ATR
                </button>
              </div>
              <input
                type="number"
                min={0.1}
                max={40}
                step={0.1}
                value={rrStopPctInput}
                onChange={(e) => setRrStopPctInput(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono tabular-nums text-[#F6465D] focus:outline-none focus:border-[#F6465D]/50"
              />
            </div>
            <div>
              <label className="block text-[10px] text-[#848E9C] mb-1">
                Target R:R Multiple
              </label>
              <input
                type="number"
                min={0.3}
                max={20}
                step={0.1}
                value={rrTargetMultipleInput}
                onChange={(e) => setRrTargetMultipleInput(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono tabular-nums text-[#0ECB81] focus:outline-none focus:border-[#0ECB81]/50"
              />
            </div>
          </div>

          {/* Win Rate + Expected Hold Funding Cycles */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <div>
              <div className="flex justify-between text-[10px] text-[#848E9C] mb-1">
                <span>Assumed Win Rate</span>
                <span className="font-mono text-[#EAECEF]">{rrWinRatePct}%</span>
              </div>
              <input
                type="range"
                min={20}
                max={80}
                value={rrWinRatePct}
                onChange={(e) => setRrWinRatePct(Number(e.target.value))}
                className="w-full accent-[#0ECB81] cursor-pointer"
              />
            </div>
            <div>
              <div className="flex justify-between text-[10px] text-[#848E9C] mb-1">
                <span>Hold (8h Funding)</span>
                <span className="font-mono text-[#F0B90B]">
                  {rrHoldCycles}× ({rrHoldCycles * 8}h)
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={21}
                value={rrHoldCycles}
                onChange={(e) => setRrHoldCycles(Number(e.target.value))}
                className="w-full accent-[#F0B90B] cursor-pointer"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={!rrPlan.valid}
            onClick={() =>
              onLoadSetup({
                contractType: calcContractType,
                side: rrSide,
                orderType: rrEntryInput ? 'LIMIT' : 'MARKET',
                entryPrice: rrEntry,
                leverage: Math.min(spec.maxLeverage, Math.max(1, rrLeverage)),
                marginUsdt: Math.max(10, Math.round(rrPlan.requiredMarginUsd)),
                takeProfit: Number(rrTpPrice.toFixed(pair.decimals)),
                stopLoss: Number(rrStopPrice.toFixed(pair.decimals)),
              })
            }
            className="w-full py-2 rounded-lg bg-[#0ECB81] hover:bg-[#12DF8F] text-[#06070A] text-xs font-semibold cursor-pointer transition-colors disabled:opacity-40"
          >
            Load Sized Plan (${Math.round(rrPlan.requiredMarginUsd).toLocaleString()} Margin)
          </button>
        </div>

        {/* Right: R:R Breakdown, Fees/Funding Drag, Multi-TP & Expectancy Chart */}
        <div className="lg:col-span-7 p-3.5 rounded-lg bg-[#06070A] border border-white/[0.07] space-y-3.5">
          {/* Top Net R:R Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
            <div className="p-2.5 rounded bg-[#0B0E13] border border-white/[0.06]">
              <div className="text-[10px] font-sans text-[#6B7280]">Net R:R (Gross)</div>
              <div
                className={`text-base font-bold mt-0.5 ${
                  rrPlan.netRR >= 2
                    ? 'text-[#0ECB81]'
                    : rrPlan.netRR >= 1.2
                      ? 'text-[#F0B90B]'
                      : 'text-[#F6465D]'
                }`}
              >
                1 : {rrPlan.netRR.toFixed(2)}
              </div>
              <div className="text-[10px] text-[#6B7280]">
                Gross 1:{rrPlan.grossRR.toFixed(2)}
              </div>
            </div>

            <div className="p-2.5 rounded bg-[#0B0E13] border border-white/[0.06]">
              <div className="text-[10px] font-sans text-[#6B7280]">Breakeven WR</div>
              <div className="text-base font-bold text-[#EAECEF] mt-0.5">
                {rrPlan.breakevenWinRatePct.toFixed(1)}%
              </div>
              <div
                className={`text-[10px] ${
                  rrWinRatePct > rrPlan.breakevenWinRatePct
                    ? 'text-[#0ECB81]'
                    : 'text-[#F6465D]'
                }`}
              >
                {rrWinRatePct > rrPlan.breakevenWinRatePct
                  ? `+${(rrWinRatePct - rrPlan.breakevenWinRatePct).toFixed(1)}% edge`
                  : `${(rrWinRatePct - rrPlan.breakevenWinRatePct).toFixed(1)}% deficit`}
              </div>
            </div>

            <div className="p-2.5 rounded bg-[#0B0E13] border border-white/[0.06]">
              <div className="text-[10px] font-sans text-[#6B7280]">Expected Value</div>
              <div
                className={`text-base font-bold mt-0.5 ${
                  rrPlan.expectedValueUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {rrPlan.expectedValueUsd >= 0 ? '+' : '-'}$
                {Math.abs(rrPlan.expectedValueUsd).toFixed(0)}
              </div>
              <div className="text-[10px] text-[#848E9C]">
                {rrPlan.expectedValueR >= 0 ? '+' : ''}
                {rrPlan.expectedValueR.toFixed(2)}R / trade
              </div>
            </div>

            <div className="p-2.5 rounded bg-[#0B0E13] border border-white/[0.06]">
              <div className="text-[10px] font-sans text-[#6B7280]">Half-Kelly Size</div>
              <div className="text-base font-bold text-[#C4B5FD] mt-0.5">
                {rrPlan.halfKellyPct.toFixed(2)}%
              </div>
              <div className="text-[10px] text-[#6B7280]">Optimal risk %</div>
            </div>
          </div>

          {/* Visual Risk vs Reward Bar + Fee/Funding Drag */}
          <div className="p-3 rounded bg-[#0B0E13] border border-white/[0.06] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
              <span className="text-[#F6465D]">
                Net Risk: -${rrPlan.netRiskUsd.toFixed(2)} (SL {formatPrice(rrStopPrice, pair.decimals)})
              </span>
              <span className="text-[#0ECB81]">
                Net Reward: +${rrPlan.netRewardUsd.toFixed(2)} (TP {formatPrice(rrTpPrice, pair.decimals)})
              </span>
            </div>
            <div className="flex h-3 rounded-sm overflow-hidden bg-white/[0.05] gap-0.5">
              <div
                className="bg-[#F6465D] h-full rounded-sm"
                style={{ width: `${Math.min(90, Math.max(8, riskBarWidthPct)).toFixed(1)}%` }}
              />
              <div
                className="bg-[#0ECB81] h-full rounded-sm flex-1"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#848E9C] tabular-nums">
              <span>
                Size: ${formatCompactNumber(rrPlan.positionNotionalUsd)} (
                {calcContractType === 'COIN_M'
                  ? `${rrPlan.contracts.toLocaleString()} cont`
                  : `${rrPlan.quantityBase.toFixed(4)} ${pair.base}`}
                )
              </span>
              <span>Fees: -${rrPlan.estFeesUsd.toFixed(2)}</span>
              <span className={rrPlan.estFundingUsd <= 0 ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}>
                Funding ({rrHoldCycles}×): {rrPlan.estFundingUsd <= 0 ? '+' : '-'}$
                {Math.abs(rrPlan.estFundingUsd).toFixed(2)}
              </span>
            </div>
          </div>

          {/* Safety Warnings */}
          {(!rrPlan.stopBeforeLiq || exceedsRiskCap) && (
            <div className="space-y-1.5">
              {!rrPlan.stopBeforeLiq && (
                <div className="flex items-center gap-2 px-2.5 py-1.5 rounded bg-[#F6465D]/12 border border-[#F6465D]/35 text-[11px] text-[#F6465D]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Stop loss sits <strong>beyond</strong> liquidation (
                    {rrPlan.liquidationPrice !== null
                      ? formatPrice(rrPlan.liquidationPrice, pair.decimals)
                      : '—'}
                    ). Lower leverage or tighten SL %.
                  </span>
                </div>
              )}
              {exceedsRiskCap && (
                <div className="flex items-center gap-2 px-2.5 py-1.5 rounded bg-[#F0B90B]/12 border border-[#F0B90B]/35 text-[11px] text-[#F0B90B]">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Risk {rrPlan.riskPctOfEquity.toFixed(1)}% exceeds your guardrail cap (
                    {riskSettings.maxRiskPerTradePct}%).
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Multi-Target Partial Take-Profit Ladder */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#EAECEF]">
                Multi-Target Scaling Ladder (30% / 40% / 30%)
              </span>
              <span className="font-mono text-[#0ECB81] tabular-nums">
                Blended 1:{rrPlan.blendedNetRR.toFixed(2)} (+${rrPlan.blendedNetProfitUsd.toFixed(0)})
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {rrPlan.tpLegs.map((leg, idx) => {
                const setter = idx === 0 ? setTp1R : idx === 1 ? setTp2R : setTp3R;
                const val = idx === 0 ? tp1R : idx === 1 ? tp2R : tp3R;
                return (
                  <div
                    key={leg.label}
                    className="p-2 rounded bg-[#0B0E13] border border-white/[0.06] text-xs font-mono tabular-nums"
                  >
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="font-semibold text-[#0ECB81]">
                        {leg.label} ({leg.weightPct}%)
                      </span>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={0.3}
                          max={20}
                          step={0.1}
                          value={val}
                          onChange={(e) => setter(e.target.value)}
                          aria-label={`${leg.label} R multiple`}
                          className="w-12 px-1 py-0.5 rounded bg-[#06070A] border border-white/[0.1] text-right text-[10px] text-[#EAECEF]"
                        />
                        <span className="text-[#6B7280]">R</span>
                      </div>
                    </div>
                    <div className="text-[#EAECEF] font-semibold mt-1">
                      {formatPrice(leg.targetPrice, pair.decimals)}
                    </div>
                    <div className="text-[10px] text-[#0ECB81]">
                      +${leg.netProfitUsd.toFixed(0)} ({leg.roiOnMarginPct.toFixed(0)}% ROI)
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Win Rate × Expected Value Curve */}
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-[#848E9C]">Expected Value (USD) across Win Rates</span>
              <span className="font-mono text-[10px] text-[#6B7280]">
                Zero line = {rrPlan.breakevenWinRatePct.toFixed(1)}% WR
              </span>
            </div>
            <ResponsiveContainer width="100%" height={160}>
              <AreaChart data={expectancyCurve} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="evGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0ECB81" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#0ECB81" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="3 3" />
                <XAxis
                  dataKey="wr"
                  tick={{ fill: '#6B7280', fontSize: 10 }}
                  tickFormatter={(v) => `${v}%`}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  tick={{ fill: '#6B7280', fontSize: 10 }}
                  tickFormatter={(v) => `$${v}`}
                  tickLine={false}
                  axisLine={false}
                  width={52}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0E13',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 8,
                    fontSize: 11,
                  }}
                  labelFormatter={(v) => `Win Rate: ${v}%`}
                  formatter={(val) => {
                    const num = Number(Array.isArray(val) ? val[0] : (val ?? 0));
                    return [`${num >= 0 ? '+' : '-'}$${Math.abs(num).toFixed(2)}`, 'EV / Trade'];
                  }}
                />
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.22)" />
                <ReferenceLine
                  x={Math.round(rrWinRatePct / 5) * 5}
                  stroke="#F0B90B"
                  strokeDasharray="3 3"
                />
                <Area
                  type="monotone"
                  dataKey="evUsd"
                  stroke="#0ECB81"
                  strokeWidth={1.7}
                  fill="url(#evGrad)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Institutional Risk Guardrails & Emergency Flatten */}
      <div className="p-3.5 rounded-lg bg-[#06070A] border border-white/[0.07] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#EAECEF]">
            <ShieldCheck className="w-4 h-4 text-[#0ECB81]" />
            <span>Account Risk Guardrails &amp; Protection</span>
          </div>

          <button
            type="button"
            onClick={() => updateRiskSettings({ enforceGuardrails: !riskSettings.enforceGuardrails })}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold border cursor-pointer ${
              riskSettings.enforceGuardrails
                ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/35'
                : 'bg-white/[0.04] text-[#848E9C] border-white/[0.1]'
            }`}
          >
            {riskSettings.enforceGuardrails ? <Check className="w-3 h-3" /> : <Zap className="w-3 h-3" />}
            <span>{riskSettings.enforceGuardrails ? 'Guardrails Active' : 'Guardrails Paused'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div>
            <label className="block text-[10px] text-[#848E9C] mb-1">Max Leverage Cap</label>
            <input
              type="number"
              min={1}
              max={125}
              value={riskSettings.maxLeverage}
              onChange={(e) =>
                updateRiskSettings({
                  maxLeverage: Math.max(1, Math.min(125, Number(e.target.value) || 1)),
                })
              }
              className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono text-[#EAECEF]"
            />
          </div>
          <div>
            <label className="block text-[10px] text-[#848E9C] mb-1">Max Risk / Trade (%)</label>
            <input
              type="number"
              min={0.25}
              max={20}
              step={0.25}
              value={riskSettings.maxRiskPerTradePct}
              onChange={(e) =>
                updateRiskSettings({
                  maxRiskPerTradePct: Math.max(0.25, Math.min(20, Number(e.target.value) || 1)),
                })
              }
              className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono text-[#EAECEF]"
            />
          </div>
          <div>
            <label className="block text-[10px] text-[#848E9C] mb-1">Daily Loss Limit ($)</label>
            <input
              type="number"
              min={100}
              step={100}
              value={riskSettings.dailyLossLimitUsdt}
              onChange={(e) =>
                updateRiskSettings({
                  dailyLossLimitUsdt: Math.max(100, Number(e.target.value) || 500),
                })
              }
              className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono text-[#EAECEF]"
            />
          </div>
          <div>
            <label className="block text-[10px] text-[#848E9C] mb-1">Max Open Positions</label>
            <input
              type="number"
              min={1}
              max={25}
              value={riskSettings.maxOpenPositions}
              onChange={(e) =>
                updateRiskSettings({
                  maxOpenPositions: Math.max(1, Math.min(25, Number(e.target.value) || 5)),
                })
              }
              className="w-full px-2.5 py-1.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono text-[#EAECEF]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
          <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
            <input
              type="checkbox"
              checked={riskSettings.lockOnDailyLimit}
              onChange={(e) => updateRiskSettings({ lockOnDailyLimit: e.target.checked })}
              className="accent-[#F6465D]"
            />
            <span>Lock new futures entries once daily loss limit is breached</span>
          </label>

          <div className="flex items-center gap-2">
            {confirmFlatten === 'losing' ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    closeMultipleFutures(true);
                    setConfirmFlatten(null);
                  }}
                  className="px-2.5 py-1 rounded bg-[#F0B90B] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                >
                  Confirm Cut {losingPositionsCount}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmFlatten(null)}
                  className="px-2 py-1 rounded bg-white/[0.05] text-[11px] text-[#848E9C] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={losingPositionsCount === 0}
                onClick={() => setConfirmFlatten('losing')}
                className="px-2.5 py-1 rounded bg-[#F0B90B]/15 text-[#F0B90B] border border-[#F0B90B]/30 text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Cut Losers ({losingPositionsCount})
              </button>
            )}

            {confirmFlatten === 'all' ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    closeMultipleFutures(false);
                    setConfirmFlatten(null);
                  }}
                  className="px-2.5 py-1 rounded bg-[#F6465D] text-white text-[11px] font-semibold cursor-pointer"
                >
                  Confirm Flatten All
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmFlatten(null)}
                  className="px-2 py-1 rounded bg-white/[0.05] text-[11px] text-[#848E9C] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={futuresPositions.length === 0}
                onClick={() => setConfirmFlatten('all')}
                className="px-2.5 py-1 rounded bg-[#F6465D]/15 text-[#F6465D] border border-[#F6465D]/30 text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Flatten All ({futuresPositions.length})
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
