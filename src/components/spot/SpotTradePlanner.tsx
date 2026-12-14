import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BookmarkCheck,
  Check,
  Crosshair,
  Eye,
  EyeOff,
  Plus,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { CryptoPair, Timeframe } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import {
  analyzeCandles,
  computeATR,
  computeTrendAndSupportResistance,
} from '../../utils/indicators';
import { formatDateTime, formatMoney, formatPrice } from '../../utils/format';

export interface SpotPlanChartOverlay {
  symbol: string;
  side: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2?: number;
}

export type SpotPlanStatus = 'PLANNED' | 'READY' | 'EXECUTED' | 'ARCHIVED';

export interface SavedSpotTradePlan {
  id: string;
  createdAt: number;
  symbol: string;
  base: string;
  side: 'BUY' | 'SELL';
  timeframe: Timeframe;
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2?: number;
  tp1SplitPct: number;
  riskPct: number;
  capitalUsdt: number;
  positionUsdt: number;
  baseQty: number;
  blendedRR: number;
  thesis: string;
  checklistPassed: number;
  checklistTotal: number;
  status: SpotPlanStatus;
}

const PLAN_STORAGE_KEY = 'tup_spot_trade_plans_v1';
const MAX_PLANS = 40;
const VALID_STATUS = new Set<SpotPlanStatus>(['PLANNED', 'READY', 'EXECUTED', 'ARCHIVED']);
const VALID_TF = new Set<Timeframe>(['1m', '3m', '5m', '15m', '30m', '1H', '4H', '1D']);

function loadSavedPlans(): SavedSpotTradePlan[] {
  try {
    const raw = window.localStorage.getItem(PLAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (p): p is SavedSpotTradePlan =>
          Boolean(p) &&
          typeof p === 'object' &&
          typeof p.id === 'string' &&
          typeof p.symbol === 'string' &&
          typeof p.base === 'string' &&
          (p.side === 'BUY' || p.side === 'SELL') &&
          Number.isFinite(p.entry) &&
          p.entry > 0 &&
          Number.isFinite(p.stopLoss) &&
          p.stopLoss > 0 &&
          Number.isFinite(p.tp1) &&
          p.tp1 > 0 &&
          Number.isFinite(p.positionUsdt) &&
          Number.isFinite(p.blendedRR)
      )
      .map((p) => ({
        ...p,
        timeframe: VALID_TF.has(p.timeframe) ? p.timeframe : '15m',
        status: VALID_STATUS.has(p.status) ? p.status : 'PLANNED',
        tp1SplitPct: Number.isFinite(p.tp1SplitPct) ? Math.min(100, Math.max(10, p.tp1SplitPct)) : 50,
        thesis: typeof p.thesis === 'string' ? p.thesis : '',
        checklistPassed: Number.isFinite(p.checklistPassed) ? p.checklistPassed : 0,
        checklistTotal: Number.isFinite(p.checklistTotal) ? p.checklistTotal : 5,
      }))
      .slice(0, MAX_PLANS);
  } catch {
    return [];
  }
}

interface SpotTradePlannerProps {
  store: TradingStore;
  pair: CryptoPair;
  timeframe: Timeframe;
  activeOverlay: SpotPlanChartOverlay | null;
  onSetOverlay: (overlay: SpotPlanChartOverlay | null) => void;
  onSelectPair: (symbol: string) => void;
  onPrefillOrder: (params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    limitPrice?: number;
    amount?: string;
  }) => void;
  prefillLevel?: { price: number; kind: 'Support' | 'Resistance' | 'Pivot'; nonce: number } | null;
}

const CHECKLIST_ITEMS = [
  { id: 'trend', label: 'Higher-timeframe trend aligned with bias' },
  { id: 'sr', label: 'Entry positioned near key Support / Resistance' },
  { id: 'rsi', label: 'RSI momentum confirms (not chasing extreme)' },
  { id: 'macd', label: 'MACD histogram supports direction' },
  { id: 'rr', label: 'Blended Reward:Risk is at least 2.0R' },
] as const;

export const SpotTradePlanner: React.FC<SpotTradePlannerProps> = ({
  store,
  pair,
  timeframe,
  activeOverlay,
  onSetOverlay,
  onSelectPair,
  onPrefillOrder,
  prefillLevel,
}) => {
  const { cryptoMap, metrics, displayCurrency, hideBalances, addSpotAlert } = store;

  const tech = useMemo(() => analyzeCandles(pair.candles), [pair.candles]);
  const sr = useMemo(
    () => computeTrendAndSupportResistance(pair.candles, pair.price, pair.high24h, pair.low24h),
    [pair.candles, pair.price, pair.high24h, pair.low24h]
  );
  const atr = useMemo(
    () => Math.max(pair.price * 0.004, computeATR(pair.candles, 14)),
    [pair.candles, pair.price]
  );

  const defaultCapital = Math.max(
    100,
    Math.round(metrics.totalEquity > 0 ? metrics.totalEquity : metrics.cashUsdt || 10_000)
  );

  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [planTf, setPlanTf] = useState<Timeframe>(timeframe);
  const [capitalInput, setCapitalInput] = useState<string>(String(defaultCapital));
  const [riskPctInput, setRiskPctInput] = useState<string>('1.5');
  const [entryInput, setEntryInput] = useState<string>('');
  const [slInput, setSlInput] = useState<string>('');
  const [tp1Input, setTp1Input] = useState<string>('');
  const [tp2Input, setTp2Input] = useState<string>('');
  const [tp1SplitPct, setTp1SplitPct] = useState<number>(50);
  const [thesis, setThesis] = useState<string>('');
  const [manualChecks, setManualChecks] = useState<Record<string, boolean>>({});
  const [savedPlans, setSavedPlans] = useState<SavedSpotTradePlan[]>(() => loadSavedPlans());
  const [statusFilter, setStatusFilter] = useState<'ALL' | SpotPlanStatus>('ALL');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Sync draft price levels when switching active pair
  useEffect(() => {
    const dec = pair.decimals;
    const price = pair.price;
    if (!Number.isFinite(price) || price <= 0) return;
    const isBuy = tech.verdict.includes('Sell') ? false : true;
    setSide(isBuy ? 'BUY' : 'SELL');
    setPlanTf(timeframe);
    const localAtr = Math.max(price * 0.0045, computeATR(pair.candles, 14));
    const sup = sr.nearestSupport?.price;
    const res = sr.nearestResistance?.price;
    if (isBuy) {
      const entry = price;
      const sl = sup && sup < entry * 0.996 ? Math.max(0.00001, sup - localAtr * 0.35) : Math.max(0.00001, entry - localAtr * 1.6);
      const risk = Math.max(entry * 0.002, entry - sl);
      const tp1 = res && res > entry + risk * 1.2 ? res : entry + risk * 2.0;
      const tp2 = Math.max(tp1 + risk * 1.1, entry + risk * 3.2);
      setEntryInput(entry.toFixed(dec));
      setSlInput(sl.toFixed(dec));
      setTp1Input(tp1.toFixed(dec));
      setTp2Input(tp2.toFixed(dec));
    } else {
      const entry = price;
      const sl = res && res > entry * 1.004 ? res + localAtr * 0.35 : entry + localAtr * 1.6;
      const risk = Math.max(entry * 0.002, sl - entry);
      const tp1 = sup && sup < entry - risk * 1.2 ? sup : Math.max(0.00001, entry - risk * 2.0);
      const tp2 = Math.max(0.00001, Math.min(tp1 - risk * 1.1, entry - risk * 3.2));
      setEntryInput(entry.toFixed(dec));
      setSlInput(sl.toFixed(dec));
      setTp1Input(tp1.toFixed(dec));
      setTp2Input(tp2.toFixed(dec));
    }
    setManualChecks({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pair.symbol]);

  // Apply level clicked from S/R table
  useEffect(() => {
    if (!prefillLevel || !Number.isFinite(prefillLevel.price) || prefillLevel.price <= 0) return;
    const dec = pair.decimals;
    const lv = prefillLevel.price;
    const isBuy = prefillLevel.kind === 'Support' || lv <= pair.price;
    setSide(isBuy ? 'BUY' : 'SELL');
    setEntryInput(lv.toFixed(dec));
    if (isBuy) {
      const sl = Math.max(0.00001, lv - atr * 1.35);
      const risk = Math.max(lv * 0.002, lv - sl);
      setSlInput(sl.toFixed(dec));
      setTp1Input((sr.nearestResistance && sr.nearestResistance.price > lv + risk * 1.2 ? sr.nearestResistance.price : lv + risk * 2).toFixed(dec));
      setTp2Input((lv + risk * 3.3).toFixed(dec));
      setThesis(`Planned pullback buy at ${prefillLevel.kind} ($${formatPrice(lv, dec)}).`);
    } else {
      const sl = lv + atr * 1.35;
      const risk = Math.max(lv * 0.002, sl - lv);
      setSlInput(sl.toFixed(dec));
      setTp1Input(Math.max(0.00001, sr.nearestSupport && sr.nearestSupport.price < lv - risk * 1.2 ? sr.nearestSupport.price : lv - risk * 2).toFixed(dec));
      setTp2Input(Math.max(0.00001, lv - risk * 3.3).toFixed(dec));
      setThesis(`Planned take-profit / distribution near ${prefillLevel.kind} ($${formatPrice(lv, dec)}).`);
    }
    setFeedback(`Loaded ${prefillLevel.kind} $${formatPrice(lv, dec)} into plan draft.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillLevel?.nonce]);

  // Persist plans cleanly
  useEffect(() => {
    try {
      window.localStorage.setItem(PLAN_STORAGE_KEY, JSON.stringify(savedPlans.slice(0, MAX_PLANS)));
    } catch {
      // Ignore storage quota / private mode
    }
  }, [savedPlans]);

  const autoFillFromSR = (targetSide: 'BUY' | 'SELL') => {
    setSide(targetSide);
    const dec = pair.decimals;
    const p = pair.price;
    if (!Number.isFinite(p) || p <= 0) return;
    const sup1 = sr.supports[0]?.price;
    const sup2 = sr.supports[1]?.price;
    const res1 = sr.resistances[0]?.price;
    const res2 = sr.resistances[1]?.price;
    if (targetSide === 'BUY') {
      const entry = sup1 && (p - sup1) / p < 0.03 ? sup1 : p;
      const sl = sup2 && sup2 < entry * 0.995 ? sup2 : Math.max(0.00001, entry - atr * 1.5);
      const risk = Math.max(entry * 0.002, entry - sl);
      const tp1 = res1 && res1 > entry + risk * 1.25 ? res1 : entry + risk * 2.0;
      const tp2 = res2 && res2 > tp1 * 1.003 ? res2 : entry + risk * 3.2;
      setEntryInput(entry.toFixed(dec));
      setSlInput(sl.toFixed(dec));
      setTp1Input(tp1.toFixed(dec));
      setTp2Input(tp2.toFixed(dec));
      setThesis(`${sr.direction} (${sr.structure}) · Auto-mapped from live S/R & 14-bar ATR.`);
    } else {
      const entry = res1 && (res1 - p) / p < 0.03 ? res1 : p;
      const sl = res2 && res2 > entry * 1.005 ? res2 : entry + atr * 1.5;
      const risk = Math.max(entry * 0.002, sl - entry);
      const tp1 = sup1 && sup1 < entry - risk * 1.25 ? sup1 : Math.max(0.00001, entry - risk * 2.0);
      const tp2 = sup2 && sup2 < tp1 * 0.997 ? sup2 : Math.max(0.00001, entry - risk * 3.2);
      setEntryInput(entry.toFixed(dec));
      setSlInput(sl.toFixed(dec));
      setTp1Input(tp1.toFixed(dec));
      setTp2Input(tp2.toFixed(dec));
      setThesis(`${sr.direction} (${sr.structure}) · Resistance exit / rebalance plan.`);
    }
    setFeedback(`Auto-filled ${targetSide === 'BUY' ? 'Buy' : 'Sell'} plan from live ${pair.base} S/R zones.`);
  };

  const calc = useMemo(() => {
    const capital = Math.max(0, parseFloat(capitalInput) || 0);
    const riskPct = Math.max(0.1, Math.min(25, parseFloat(riskPctInput) || 1));
    const entry = parseFloat(entryInput) || 0;
    const sl = parseFloat(slInput) || 0;
    const tp1 = parseFloat(tp1Input) || 0;
    const tp2 = parseFloat(tp2Input) || 0;

    const validGeometry =
      entry > 0 &&
      sl > 0 &&
      tp1 > 0 &&
      (side === 'BUY' ? sl < entry && tp1 > entry : sl > entry && tp1 < entry);

    const stopDist = validGeometry ? Math.abs(entry - sl) : 0;
    const stopPct = entry > 0 && validGeometry ? (stopDist / entry) * 100 : 0;
    const riskUsdt = capital * (riskPct / 100);
    // Spot cannot exceed 1x account capital without leverage
    const uncappedQty = stopDist > 0 ? riskUsdt / stopDist : 0;
    const uncappedUsdt = uncappedQty * entry;
    const cappedBySpot = uncappedUsdt > capital && capital > 0;
    const positionUsdt = cappedBySpot ? capital : uncappedUsdt;
    const baseQty = entry > 0 ? positionUsdt / entry : 0;
    const actualRiskUsdt = baseQty * stopDist;

    const hasTp2 =
      tp2 > 0 && (side === 'BUY' ? tp2 > tp1 : tp2 < tp1);
    const w1 = hasTp2 ? tp1SplitPct / 100 : 1;
    const w2 = hasTp2 ? 1 - w1 : 0;

    const r1 = validGeometry && stopDist > 0 ? Math.abs(tp1 - entry) / stopDist : 0;
    const r2 = hasTp2 && validGeometry && stopDist > 0 ? Math.abs(tp2 - entry) / stopDist : r1;
    const blendedRR = validGeometry ? r1 * w1 + r2 * w2 : 0;

    const tp1Pct = entry > 0 && validGeometry ? (Math.abs(tp1 - entry) / entry) * 100 : 0;
    const tp2Pct = entry > 0 && hasTp2 ? (Math.abs(tp2 - entry) / entry) * 100 : 0;
    const tp1Profit = baseQty * w1 * Math.abs(tp1 - entry);
    const tp2Profit = hasTp2 ? baseQty * w2 * Math.abs(tp2 - entry) : 0;
    const totalEstProfit = tp1Profit + tp2Profit;
    const breakevenWinRate = blendedRR > 0 ? (1 / (1 + blendedRR)) * 100 : 0;

    return {
      capital,
      riskPct,
      entry,
      sl,
      tp1,
      tp2: hasTp2 ? tp2 : undefined,
      validGeometry,
      stopPct,
      riskUsdt: actualRiskUsdt,
      targetRiskUsdt: riskUsdt,
      positionUsdt,
      baseQty,
      cappedBySpot,
      r1,
      r2,
      blendedRR,
      tp1Pct,
      tp2Pct,
      tp1Profit,
      tp2Profit,
      totalEstProfit,
      breakevenWinRate,
    };
  }, [capitalInput, riskPctInput, entryInput, slInput, tp1Input, tp2Input, tp1SplitPct, side]);

  // Live intelligent auto-evaluation hints for each checklist item
  const autoChecklist = useMemo<Record<string, boolean>>(() => {
    const trendOk =
      side === 'BUY'
        ? sr.direction === 'Bullish Uptrend' || tech.emaTrend === 'Bullish'
        : sr.direction === 'Bearish Downtrend' || tech.emaTrend === 'Bearish';
    const srOk =
      side === 'BUY' ? sr.rangePositionPct <= 45 : sr.rangePositionPct >= 55;
    const rsiOk = side === 'BUY' ? tech.rsi <= 62 : tech.rsi >= 38;
    const macdOk = side === 'BUY' ? tech.macdHist >= 0 : tech.macdHist <= 0;
    const rrOk = calc.validGeometry && calc.blendedRR >= 2.0;
    return { trend: trendOk, sr: srOk, rsi: rsiOk, macd: macdOk, rr: rrOk };
  }, [side, sr.direction, sr.rangePositionPct, tech.emaTrend, tech.rsi, tech.macdHist, calc.validGeometry, calc.blendedRR]);

  const resolvedChecks = useMemo(() => {
    const out: Record<string, boolean> = {};
    for (const item of CHECKLIST_ITEMS) {
      out[item.id] =
        manualChecks[item.id] !== undefined ? manualChecks[item.id] : autoChecklist[item.id];
    }
    return out;
  }, [manualChecks, autoChecklist]);

  const passedCount = Object.values(resolvedChecks).filter(Boolean).length;

  const isCurrentPlotted =
    activeOverlay !== null &&
    activeOverlay.symbol === pair.symbol &&
    Math.abs(activeOverlay.entry - calc.entry) < 1e-8 &&
    Math.abs(activeOverlay.stopLoss - calc.sl) < 1e-8 &&
    Math.abs(activeOverlay.tp1 - calc.tp1) < 1e-8;

  const handleTogglePlot = () => {
    if (isCurrentPlotted) {
      onSetOverlay(null);
      return;
    }
    if (!calc.validGeometry) {
      setFeedback('Set valid Entry, Stop Loss, and TP1 before plotting on chart.');
      return;
    }
    onSetOverlay({
      symbol: pair.symbol,
      side,
      entry: calc.entry,
      stopLoss: calc.sl,
      tp1: calc.tp1,
      tp2: calc.tp2,
    });
    setFeedback(`Plotted ${pair.base} Entry / SL / TP lines on the live chart above.`);
  };

  const handleSavePlan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!calc.validGeometry) {
      setFeedback(
        side === 'BUY'
          ? 'For a BUY plan, Stop Loss must be below Entry and TP1 above Entry.'
          : 'For a SELL plan, Stop Loss must be above Entry and TP1 below Entry.'
      );
      return;
    }
    const created: SavedSpotTradePlan = {
      id: `PLN-${Math.floor(1000 + Math.random() * 9000)}`,
      createdAt: Date.now(),
      symbol: pair.symbol,
      base: pair.base,
      side,
      timeframe: planTf,
      entry: calc.entry,
      stopLoss: calc.sl,
      tp1: calc.tp1,
      tp2: calc.tp2,
      tp1SplitPct,
      riskPct: calc.riskPct,
      capitalUsdt: calc.capital,
      positionUsdt: Number(calc.positionUsdt.toFixed(2)),
      baseQty: Number(calc.baseQty.toFixed(6)),
      blendedRR: Number(calc.blendedRR.toFixed(2)),
      thesis: thesis.trim() || `${sr.direction} (${sr.structure}) · RSI ${tech.rsi.toFixed(0)}`,
      checklistPassed: passedCount,
      checklistTotal: CHECKLIST_ITEMS.length,
      status: 'PLANNED',
    };
    setSavedPlans((prev) => [created, ...prev].slice(0, MAX_PLANS));
    onSetOverlay({
      symbol: pair.symbol,
      side,
      entry: calc.entry,
      stopLoss: calc.sl,
      tp1: calc.tp1,
      tp2: calc.tp2,
    });
    setFeedback(`Saved plan ${created.id} for ${pair.base}/USDT and plotted levels on chart.`);
  };

  const updatePlanStatus = (id: string, next: SpotPlanStatus) => {
    setSavedPlans((prev) => prev.map((p) => (p.id === id ? { ...p, status: next } : p)));
  };

  const deletePlan = (id: string) => {
    setSavedPlans((prev) => prev.filter((p) => p.id !== id));
  };

  const filteredPlans = useMemo(
    () => savedPlans.filter((p) => (statusFilter === 'ALL' ? true : p.status === statusFilter)),
    [savedPlans, statusFilter]
  );

  return (
    <div className="divide-y divide-white/[0.07]">
      <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-white/[0.07]">
        {/* Left: Interactive Trade Plan Builder */}
        <form onSubmit={handleSavePlan} className="xl:col-span-7 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#F8FAFC]">
                Spot Trade Plan Builder · {pair.base}/USDT
              </h3>
              <p className="text-xs text-[#848E9C] mt-0.5">
                Position sizing, S/R-anchored stops, partial profit splits &amp; pre-trade checklist
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => autoFillFromSR('BUY')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#0ECB81]/30 bg-[#0ECB81]/10 hover:bg-[#0ECB81]/20 text-[11px] font-medium text-[#0ECB81] cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3 h-3" />
                Auto Buy Plan
              </button>
              <button
                type="button"
                onClick={() => autoFillFromSR('SELL')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#F6465D]/30 bg-[#F6465D]/10 hover:bg-[#F6465D]/20 text-[11px] font-medium text-[#F6465D] cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3 h-3" />
                Auto Sell Plan
              </button>
            </div>
          </div>

          {feedback && (
            <div className="px-3 py-2 rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/10 text-[11px] text-[#BAE6FD] flex items-center justify-between gap-2">
              <span>{feedback}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="text-[10px] text-[#7DD3FC] hover:underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Side + Timeframe Bias + Capital + Risk % */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Direction</label>
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#06070A] border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setSide('BUY')}
                  className={`py-1.5 rounded text-[11px] font-semibold cursor-pointer ${
                    side === 'BUY' ? 'bg-[#0ECB81] text-[#06070A]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  Buy
                </button>
                <button
                  type="button"
                  onClick={() => setSide('SELL')}
                  className={`py-1.5 rounded text-[11px] font-semibold cursor-pointer ${
                    side === 'SELL' ? 'bg-[#F6465D] text-white' : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  Sell
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Setup Timeframe</label>
              <select
                value={planTf}
                onChange={(e) => setPlanTf(e.target.value as Timeframe)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 font-mono text-xs text-[#EAECEF] focus:border-[#38BDF8] focus:outline-none"
              >
                {(['1m', '5m', '15m', '30m', '1H', '4H', '1D'] as Timeframe[]).map((tf) => (
                  <option key={tf} value={tf} className="bg-[#0B0E13]">
                    {tf}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px] text-[#848E9C] mb-1">
                <span>Capital (USDT)</span>
                <button
                  type="button"
                  onClick={() =>
                    setCapitalInput(
                      String(Math.max(10, Math.round(metrics.totalEquity || metrics.cashUsdt || 10000)))
                    )
                  }
                  className="text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
                >
                  Use Wallet
                </button>
              </div>
              <input
                type="number"
                min={1}
                step="any"
                value={capitalInput}
                onChange={(e) => setCapitalInput(e.target.value)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 font-mono tabular-nums text-xs text-[#EAECEF] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#848E9C] mb-1">Risk / Trade (%)</label>
              <input
                type="number"
                min={0.1}
                max={25}
                step="0.1"
                value={riskPctInput}
                onChange={(e) => setRiskPctInput(e.target.value)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 font-mono tabular-nums text-xs text-[#EAECEF] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
            <span className="text-[#6E7785] font-sans mr-1">Quick risk:</span>
            {['0.5', '1', '1.5', '2', '3'].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRiskPctInput(r)}
                className={`px-2 py-0.5 rounded border cursor-pointer ${
                  riskPctInput === r
                    ? 'border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]'
                    : 'border-white/[0.08] bg-white/[0.03] text-[#9DA7B5] hover:text-[#EAECEF]'
                }`}
              >
                {r}%
              </button>
            ))}
            {sr.nearestSupport && (
              <button
                type="button"
                onClick={() => setEntryInput(sr.nearestSupport!.price.toFixed(pair.decimals))}
                className="ml-auto px-2 py-0.5 rounded border border-[#0ECB81]/30 text-[#0ECB81] hover:bg-[#0ECB81]/10 cursor-pointer"
              >
                Entry @ SUP1 ${formatPrice(sr.nearestSupport.price, pair.decimals)}
              </button>
            )}
            {sr.nearestResistance && (
              <button
                type="button"
                onClick={() => setTp1Input(sr.nearestResistance!.price.toFixed(pair.decimals))}
                className="px-2 py-0.5 rounded border border-[#F6465D]/30 text-[#F6465D] hover:bg-[#F6465D]/10 cursor-pointer"
              >
                TP1 @ RES1 ${formatPrice(sr.nearestResistance.price, pair.decimals)}
              </button>
            )}
          </div>

          {/* Entry, SL, TP1, TP2 Inputs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <div className="flex items-center justify-between text-[11px] text-[#848E9C] mb-1">
                <span>Entry Price</span>
                <button
                  type="button"
                  onClick={() => setEntryInput(pair.price.toFixed(pair.decimals))}
                  className="text-[10px] text-[#F0B90B] hover:underline cursor-pointer"
                >
                  Spot
                </button>
              </div>
              <input
                type="number"
                step="any"
                required
                value={entryInput}
                onChange={(e) => setEntryInput(e.target.value)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 font-mono tabular-nums text-[#F8FAFC] focus:border-[#F0B90B] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#F6465D] mb-1">
                Stop Loss {calc.validGeometry ? `(−${calc.stopPct.toFixed(2)}%)` : ''}
              </label>
              <input
                type="number"
                step="any"
                required
                value={slInput}
                onChange={(e) => setSlInput(e.target.value)}
                className="w-full rounded-lg border border-[#F6465D]/30 bg-[#06070A] px-2.5 py-2 font-mono tabular-nums text-[#EAECEF] focus:border-[#F6465D] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#0ECB81] mb-1">
                TP1 {calc.validGeometry ? `(+${calc.tp1Pct.toFixed(2)}%)` : ''}
              </label>
              <input
                type="number"
                step="any"
                required
                value={tp1Input}
                onChange={(e) => setTp1Input(e.target.value)}
                className="w-full rounded-lg border border-[#0ECB81]/30 bg-[#06070A] px-2.5 py-2 font-mono tabular-nums text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#34D399] mb-1">
                TP2 (opt.) {calc.tp2 ? `(+${calc.tp2Pct.toFixed(2)}%)` : ''}
              </label>
              <input
                type="number"
                step="any"
                value={tp2Input}
                onChange={(e) => setTp2Input(e.target.value)}
                placeholder="Runner target"
                className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 font-mono tabular-nums text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#0ECB81] focus:outline-none"
              />
            </div>
          </div>

          {/* Partial Exit Split + Thesis */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs items-end">
            <div className="sm:col-span-4">
              <div className="flex justify-between text-[11px] text-[#848E9C] mb-1">
                <span>TP1 / TP2 Split</span>
                <span className="font-mono text-[#EAECEF]">
                  {tp1SplitPct}% / {100 - tp1SplitPct}%
                </span>
              </div>
              <input
                type="range"
                min={20}
                max={100}
                step={10}
                value={tp1SplitPct}
                onChange={(e) => setTp1SplitPct(Number(e.target.value))}
                className="w-full accent-[#0ECB81] cursor-pointer"
              />
            </div>
            <div className="sm:col-span-8">
              <label className="block text-[11px] text-[#848E9C] mb-1">Setup Thesis / Invalidation Note</label>
              <input
                type="text"
                value={thesis}
                onChange={(e) => setThesis(e.target.value)}
                placeholder={`e.g. Bounce above ${pair.base} support with EMA 9/21 cross & RSI holding > 45`}
                className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-2 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </div>

          {/* Action Bar */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Save Trading Plan
            </button>
            <button
              type="button"
              onClick={handleTogglePlot}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap ${
                isCurrentPlotted
                  ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#38BDF8]'
                  : 'border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.08] text-[#EAECEF]'
              }`}
            >
              {isCurrentPlotted ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {isCurrentPlotted ? 'Hide Plan Lines' : 'Plot on Chart'}
            </button>
            <button
              type="button"
              disabled={!calc.validGeometry}
              onClick={() => {
                onPrefillOrder({
                  symbol: pair.symbol,
                  side,
                  limitPrice: calc.entry,
                  amount:
                    side === 'BUY'
                      ? Math.max(10, calc.positionUsdt).toFixed(2)
                      : calc.baseQty.toFixed(6),
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#0ECB81]/35 bg-[#0ECB81]/10 hover:bg-[#0ECB81]/20 disabled:opacity-40 text-xs font-medium text-[#0ECB81] cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              Send to Ticket
            </button>
            <button
              type="button"
              disabled={!(calc.entry > 0)}
              onClick={() => {
                addSpotAlert({
                  symbol: pair.symbol,
                  condition: calc.entry >= pair.price ? 'ABOVE' : 'BELOW',
                  targetPrice: calc.entry,
                  note: `Plan ${side} entry (${planTf})`,
                });
                setFeedback(`Price alert armed at ${pair.base} $${formatPrice(calc.entry, pair.decimals)}.`);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.1] hover:bg-white/[0.06] disabled:opacity-40 text-xs text-[#CBD5E1] cursor-pointer whitespace-nowrap"
            >
              <Bell className="w-3.5 h-3.5 text-[#38BDF8]" />
              Alert Entry
            </button>
          </div>
        </form>

        {/* Right: Live Computed Risk / Size Output & Pre-Trade Checklist */}
        <div className="xl:col-span-5 p-5 space-y-4 bg-[#080B10]/70">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-[#EAECEF]">Risk &amp; Position Output</h4>
            <span
              className={`text-xs font-mono font-semibold tabular-nums ${
                !calc.validGeometry
                  ? 'text-[#F6465D]'
                  : calc.blendedRR >= 2.0
                    ? 'text-[#0ECB81]'
                    : calc.blendedRR >= 1.3
                      ? 'text-[#F0B90B]'
                      : 'text-[#F6465D]'
              }`}
            >
              {calc.validGeometry ? `${calc.blendedRR.toFixed(2)}R Blended` : 'Check SL / TP'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-px bg-white/[0.07] border border-white/[0.07] rounded-lg overflow-hidden text-xs font-mono tabular-nums">
            <div className="bg-[#0B0E13] p-3">
              <div className="font-sans text-[10px] text-[#848E9C]">Position Size</div>
              <div className="mt-0.5 text-sm font-semibold text-[#F8FAFC]">
                {calc.validGeometry
                  ? formatMoney(calc.positionUsdt, displayCurrency, { hide: hideBalances })
                  : '—'}
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                {calc.validGeometry ? `${calc.baseQty.toFixed(5)} ${pair.base}` : 'Spot 1x sizing'}
                {calc.cappedBySpot ? ' (capped 1x)' : ''}
              </div>
            </div>

            <div className="bg-[#0B0E13] p-3">
              <div className="font-sans text-[10px] text-[#848E9C]">Max Stop Risk</div>
              <div className="mt-0.5 text-sm font-semibold text-[#F6465D]">
                {calc.validGeometry
                  ? `-${formatMoney(calc.riskUsdt, displayCurrency, { hide: hideBalances })}`
                  : '—'}
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                {calc.validGeometry
                  ? `${calc.riskPct.toFixed(1)}% rule · ${calc.stopPct.toFixed(2)}% stop`
                  : 'Invalid geometry'}
              </div>
            </div>

            <div className="bg-[#0B0E13] p-3">
              <div className="font-sans text-[10px] text-[#848E9C]">Projected Total Profit</div>
              <div className="mt-0.5 text-sm font-semibold text-[#0ECB81]">
                {calc.validGeometry
                  ? `+${formatMoney(calc.totalEstProfit, displayCurrency, { hide: hideBalances })}`
                  : '—'}
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                {calc.validGeometry
                  ? calc.tp2
                    ? `TP1 +$${calc.tp1Profit.toFixed(0)} · TP2 +$${calc.tp2Profit.toFixed(0)}`
                    : `100% @ TP1 (${calc.r1.toFixed(1)}R)`
                  : 'Set target'}
              </div>
            </div>

            <div className="bg-[#0B0E13] p-3">
              <div className="font-sans text-[10px] text-[#848E9C]">Breakeven Win Rate</div>
              <div className="mt-0.5 text-sm font-semibold text-[#CBD5E1]">
                {calc.validGeometry ? `${calc.breakevenWinRate.toFixed(1)}%` : '—'}
              </div>
              <div className="text-[10px] text-[#6E7785] mt-0.5">
                {calc.validGeometry
                  ? `TP1 ${calc.r1.toFixed(1)}R${calc.tp2 ? ` / TP2 ${calc.r2.toFixed(1)}R` : ''}`
                  : 'Need positive R'}
              </div>
            </div>
          </div>

          {/* Pre-Trade Intelligence Checklist */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#EAECEF]">Pre-Trade Confluence Checklist</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  passedCount >= 4
                    ? 'text-[#0ECB81]'
                    : passedCount >= 3
                      ? 'text-[#F0B90B]'
                      : 'text-[#848E9C]'
                }`}
              >
                {passedCount}/{CHECKLIST_ITEMS.length} passed
              </span>
            </div>
            <div className="h-1.5 rounded-sm bg-white/[0.08] overflow-hidden">
              <div
                className={`h-full transition-all ${
                  passedCount >= 4
                    ? 'bg-[#0ECB81]'
                    : passedCount >= 3
                      ? 'bg-[#F0B90B]'
                      : 'bg-[#F6465D]'
                }`}
                style={{ width: `${(passedCount / CHECKLIST_ITEMS.length) * 100}%` }}
              />
            </div>
            <div className="divide-y divide-white/[0.05] text-xs">
              {CHECKLIST_ITEMS.map((item) => {
                const checked = resolvedChecks[item.id];
                const isAuto = manualChecks[item.id] === undefined;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      setManualChecks((prev) => ({
                        ...prev,
                        [item.id]: !checked,
                      }))
                    }
                    className="w-full flex items-center justify-between gap-2 py-2 text-left hover:bg-white/[0.025] px-1 -mx-1 rounded cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-4 h-4 rounded-xs border flex items-center justify-center shrink-0 ${
                          checked
                            ? 'border-[#0ECB81] bg-[#0ECB81]/20 text-[#0ECB81]'
                            : 'border-white/[0.18] bg-[#06070A] text-transparent'
                        }`}
                      >
                        <Check className="w-3 h-3" strokeWidth={2.5} />
                      </span>
                      <span className={checked ? 'text-[#EAECEF] truncate' : 'text-[#848E9C] truncate'}>
                        {item.label}
                      </span>
                    </span>
                    <span className="text-[10px] font-mono text-[#6E7785] shrink-0">
                      {isAuto ? (checked ? 'Auto OK' : 'Auto —') : 'Manual'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom: Saved Watchlist Trading Plans Book */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.07]">
          <div className="flex items-center gap-2">
            <BookmarkCheck className="w-4 h-4 text-[#F0B90B]" />
            <h4 className="font-display text-sm font-semibold text-[#F8FAFC]">
              Saved Spot Trading Plans ({savedPlans.length})
            </h4>
          </div>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06] text-[11px] overflow-x-auto">
            {(['ALL', 'PLANNED', 'READY', 'EXECUTED', 'ARCHIVED'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 rounded-md cursor-pointer whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white/[0.12] text-[#F8FAFC]'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {st === 'ALL' ? 'All' : st.charAt(0) + st.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>

        {filteredPlans.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-[#848E9C]">
            No saved trading plans in this filter yet. Configure Entry, Stop Loss, and Targets above and save your setup.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                  <th className="py-2.5 px-4 font-medium">Plan / Pair</th>
                  <th className="py-2.5 px-3 font-medium text-right">Entry (vs Live)</th>
                  <th className="py-2.5 px-3 font-medium text-right">Stop / Targets</th>
                  <th className="py-2.5 px-3 font-medium text-right">Size / R:R</th>
                  <th className="py-2.5 px-3 font-medium">Checks</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                {filteredPlans.map((pl) => {
                  const meta = cryptoMap.get(pl.symbol);
                  const live = meta?.price ?? pl.entry;
                  const dec = meta?.decimals ?? 2;
                  const distPct = live > 0 ? ((pl.entry - live) / live) * 100 : 0;
                  const atZone = Math.abs(distPct) <= 0.65;
                  return (
                    <tr key={pl.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4 font-sans">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectPair(pl.symbol)}
                            className="font-semibold text-[#F8FAFC] hover:text-[#93C5FD] cursor-pointer"
                          >
                            {pl.base}/USDT
                          </button>
                          <span
                            className={`text-[10px] font-mono font-semibold ${
                              pl.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                            }`}
                          >
                            {pl.side} · {pl.timeframe}
                          </span>
                          {atZone && pl.status === 'PLANNED' && (
                            <span className="text-[10px] font-mono text-[#F0B90B]">In Zone</span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#6E7785] truncate max-w-[240px]" title={pl.thesis}>
                          {pl.thesis}
                        </div>
                        <div className="text-[10px] text-[#566070] font-mono">
                          {pl.id} · {formatDateTime(pl.createdAt)}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="text-[#F8FAFC]">${formatPrice(pl.entry, dec)}</div>
                        <div className="text-[10px] text-[#848E9C]">
                          {distPct >= 0 ? '+' : ''}
                          {distPct.toFixed(2)}% vs spot
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="text-[#F6465D]">SL ${formatPrice(pl.stopLoss, dec)}</div>
                        <div className="text-[#0ECB81]">
                          TP1 ${formatPrice(pl.tp1, dec)}
                          {pl.tp2 ? ` · TP2 $${formatPrice(pl.tp2, dec)}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="text-[#EAECEF]">
                          {formatMoney(pl.positionUsdt, displayCurrency, { hide: hideBalances })}
                        </div>
                        <div
                          className={`text-[10px] ${
                            pl.blendedRR >= 2 ? 'text-[#0ECB81]' : 'text-[#F0B90B]'
                          }`}
                        >
                          {pl.blendedRR.toFixed(2)}R · {pl.riskPct}% risk
                        </div>
                      </td>
                      <td className="py-3 px-3 text-[11px] text-[#CBD5E1]">
                        {pl.checklistPassed}/{pl.checklistTotal}
                      </td>
                      <td className="py-3 px-3 font-sans">
                        <select
                          value={pl.status}
                          onChange={(e) => updatePlanStatus(pl.id, e.target.value as SpotPlanStatus)}
                          className="rounded border border-white/[0.1] bg-[#06070A] px-2 py-1 text-[11px] text-[#EAECEF] cursor-pointer"
                        >
                          <option value="PLANNED" className="bg-[#0B0E13]">Planned</option>
                          <option value="READY" className="bg-[#0B0E13]">Ready</option>
                          <option value="EXECUTED" className="bg-[#0B0E13]">Executed</option>
                          <option value="ARCHIVED" className="bg-[#0B0E13]">Archived</option>
                        </select>
                      </td>
                      <td className="py-3 px-4 text-right font-sans">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title="Plot plan on chart"
                            onClick={() => {
                              onSelectPair(pl.symbol);
                              onSetOverlay({
                                symbol: pl.symbol,
                                side: pl.side,
                                entry: pl.entry,
                                stopLoss: pl.stopLoss,
                                tp1: pl.tp1,
                                tp2: pl.tp2,
                              });
                            }}
                            className="p-1.5 rounded bg-white/[0.05] hover:bg-white/[0.12] text-[#38BDF8] cursor-pointer"
                          >
                            <Crosshair className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onPrefillOrder({
                                symbol: pl.symbol,
                                side: pl.side,
                                limitPrice: pl.entry,
                                amount:
                                  pl.side === 'BUY'
                                    ? pl.positionUsdt.toFixed(2)
                                    : pl.baseQty.toFixed(6),
                              });
                              updatePlanStatus(pl.id, 'READY');
                            }}
                            className="px-2 py-1 rounded bg-[#0ECB81]/15 hover:bg-[#0ECB81]/25 text-[#0ECB81] text-[11px] font-medium cursor-pointer"
                          >
                            Load
                          </button>
                          <button
                            type="button"
                            title="Delete plan"
                            onClick={() => deletePlan(pl.id)}
                            className="p-1.5 text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
