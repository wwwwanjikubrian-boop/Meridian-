import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BadgeCheck,
  CheckCircle2,
  Clock,
  Download,
  Droplets,
  Edit3,
  FileSpreadsheet,
  Megaphone,
  Pause,
  Play,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Star,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FiatCurrency, P2PAd, P2POrder } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import {
  FIAT_REFERENCE_RATES,
  downloadCsv,
  formatDateTime,
  formatFiat,
} from '../../utils/format';
import {
  estimateMpesaFeeKes,
  type MpesaTransactionRecord,
  type TrackedAdvertiser,
} from '../../utils/mpesa';
import { MpesaLedgerPanel } from './MpesaLedgerPanel';
import { P2PPerformanceReport } from './P2PPerformanceReport';
import { UnifiedP2PLedgerSection } from './UnifiedP2PLedgerSection';

export type P2PToolTab = 'spread' | 'liquidity' | 'maintenance' | 'mpesa' | 'reports' | 'ads';

export interface P2PCalcPreset {
  buyPrice: number;
  sellPrice: number;
  amountUsdt?: number;
  nonce: number;
}

interface P2PAnalyticsDeckProps {
  store: TradingStore;
  fiat: FiatCurrency;
  activeTab: P2PToolTab;
  onTabChange: (tab: P2PToolTab) => void;
  onOpenNewAd: (preset?: { side: 'BUY' | 'SELL'; fiat: FiatCurrency; price: number }) => void;
  onOpenEditAd: (ad: P2PAd) => void;
  mpesaRecords: MpesaTransactionRecord[];
  onChangeMpesaRecords: (next: MpesaTransactionRecord[]) => void;
  trackedAdvertisers: TrackedAdvertiser[];
  onToggleTrackAdvertiser: (merchant: string) => void;
  onUpdateTrackedAdvertiser: (
    merchant: string,
    patch: Partial<Pick<TrackedAdvertiser, 'tag' | 'note'>>
  ) => void;
  calcPreset?: P2PCalcPreset | null;
  liveAds?: P2PAd[];
  liveRefRate?: number;
}

type OrderStatusFilter = 'ALL' | 'PENDING_PAYMENT' | 'ESCROW_RELEASE' | 'DISPUTED' | 'COMPLETED' | 'CANCELLED';

function formatCountdown(expiresAt: number | undefined, nowMs: number): string {
  if (!expiresAt) return '—';
  const diffSec = Math.floor((expiresAt - nowMs) / 1000);
  if (diffSec <= 0) return 'Overdue';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function statusMeta(status: P2POrder['status']): { label: string; color: string; step: number } {
  switch (status) {
    case 'PENDING_PAYMENT':
      return { label: 'Awaiting Payment', color: 'text-[#F0B90B]', step: 1 };
    case 'ESCROW_RELEASE':
      return { label: 'Ready to Release', color: 'text-[#38BDF8]', step: 2 };
    case 'DISPUTED':
      return { label: 'Disputed (Locked)', color: 'text-[#F6465D]', step: 2 };
    case 'COMPLETED':
      return { label: 'Completed', color: 'text-[#0ECB81]', step: 3 };
    case 'CANCELLED':
      return { label: 'Cancelled', color: 'text-[#848E9C]', step: 0 };
  }
}

export const P2PAnalyticsDeck: React.FC<P2PAnalyticsDeckProps> = ({
  store,
  fiat,
  activeTab,
  onTabChange,
  onOpenNewAd,
  onOpenEditAd,
  mpesaRecords,
  onChangeMpesaRecords,
  trackedAdvertisers,
  onToggleTrackAdvertiser,
  onUpdateTrackedAdvertiser,
  calcPreset,
  liveAds,
  liveRefRate,
}) => {
  const {
    p2pAds: storeP2pAds,
    p2pOrders,
    cashUsdt,
    hideBalances,
    toggleMyAdActive,
    updateMyAd,
    deleteMyAd,
    markP2POrderPaid,
    completeP2POrder,
    cancelP2POrder,
    flagP2POrderDispute,
    updateP2POrderDetails,
  } = store;

  const p2pAds = liveAds && liveAds.length > 0 ? liveAds : storeP2pAds;

  const fiatMeta = FIAT_REFERENCE_RATES[fiat] ?? FIAT_REFERENCE_RATES.USD;
  const refRate = liveRefRate && liveRefRate > 0 ? liveRefRate : fiatMeta.rate;
  const priceDec = fiat === 'USD' || fiat === 'EUR' ? 3 : 2;
  const displayFiatLabel = fiat === 'KES' ? 'KSh' : fiat;

  // Live 1s clock for escrow countdowns
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (activeTab !== 'maintenance') return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeTab]);

  // Tab 2: Desk fiat float rebalancer input
  const [fiatFloatInput, setFiatFloatInput] = useState<string>(() =>
    fiat === 'KES' ? '3200000' : String(Math.round(25000 * refRate))
  );
  useEffect(() => {
    setFiatFloatInput(fiat === 'KES' ? '3200000' : String(Math.round(25000 * refRate)));
  }, [fiat, refRate]);

  // Active ads for chosen fiat
  const activeFiatAds = useMemo(
    () => p2pAds.filter((a) => a.fiat === fiat && a.active !== false),
    [p2pAds, fiat]
  );
  const buyAds = useMemo(
    () => activeFiatAds.filter((a) => a.side === 'BUY').sort((a, b) => a.price - b.price),
    [activeFiatAds]
  );
  const sellAds = useMemo(
    () => activeFiatAds.filter((a) => a.side === 'SELL').sort((a, b) => b.price - a.price),
    [activeFiatAds]
  );

  const bestBuy = buyAds[0]?.price ?? refRate * 0.998;
  const bestSell = sellAds[0]?.price ?? refRate * 1.005;
  const midPrice = (bestBuy + bestSell) / 2;
  const grossSpread = bestSell - bestBuy;
  const grossSpreadPct = bestBuy > 0 ? (grossSpread / bestBuy) * 100 : 0;

  // Tab 3: Spread calculator state
  const [calcCapitalUsdt, setCalcCapitalUsdt] = useState<string>('2500');
  const [calcBuyPrice, setCalcBuyPrice] = useState<string>(() => bestBuy.toFixed(priceDec));
  const [calcSellPrice, setCalcSellPrice] = useState<string>(() => bestSell.toFixed(priceDec));
  const [calcRailFeeFiat, setCalcRailFeeFiat] = useState<string>(() => (fiat === 'KES' ? '108' : '0'));
  const [calcMakerFeePct, setCalcMakerFeePct] = useState<string>('0');
  const [calcRotations, setCalcRotations] = useState<number>(6);
  const [trackCandidate, setTrackCandidate] = useState<string>('');

  const lastCalcSeedKeyRef = React.useRef<string>('');
  useEffect(() => {
    const hasLiveSeed = Boolean(liveAds && liveAds.some((a) => a.id.startsWith('live-')));
    const seedKey = `${fiat}:${hasLiveSeed ? 'live' : 'base'}`;
    if (lastCalcSeedKeyRef.current === seedKey) return;
    lastCalcSeedKeyRef.current = seedKey;
    setCalcBuyPrice(bestBuy.toFixed(priceDec));
    setCalcSellPrice(bestSell.toFixed(priceDec));
    setCalcRailFeeFiat(fiat === 'KES' ? '108' : '0');
  }, [fiat, bestBuy, bestSell, priceDec, liveAds]);

  useEffect(() => {
    if (!calcPreset) return;
    setCalcBuyPrice(calcPreset.buyPrice.toFixed(priceDec));
    setCalcSellPrice(calcPreset.sellPrice.toFixed(priceDec));
    if (calcPreset.amountUsdt && calcPreset.amountUsdt > 0) {
      setCalcCapitalUsdt(String(calcPreset.amountUsdt));
      if (fiat === 'KES') {
        setCalcRailFeeFiat(
          String(estimateMpesaFeeKes(calcPreset.amountUsdt * calcPreset.buyPrice, 'Send Money', 'OUTFLOW'))
        );
      }
    }
  }, [calcPreset?.nonce, priceDec, fiat]);

  // Tab 4: Transaction maintenance filters & inspector
  const [orderStatusFilter, setOrderStatusFilter] = useState<OrderStatusFilter>('ALL');
  const [orderSearch, setOrderSearch] = useState('');
  const [orderRailFilter, setOrderRailFilter] = useState('All');
  const [selectedOrderId, setSelectedOrderId] = useState<string>(() => p2pOrders[0]?.id ?? '');
  const [refDraft, setRefDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeDraft, setDisputeDraft] = useState('');

  const selectedOrder = useMemo(
    () => p2pOrders.find((o) => o.id === selectedOrderId) ?? p2pOrders[0] ?? null,
    [p2pOrders, selectedOrderId]
  );

  useEffect(() => {
    if (selectedOrder) {
      setRefDraft(selectedOrder.paymentRef ?? '');
      setNoteDraft(selectedOrder.counterpartyNote ?? '');
      setDisputeOpen(false);
      setDisputeDraft('');
    }
  }, [selectedOrder?.id, selectedOrder?.paymentRef, selectedOrder?.counterpartyNote]);

  // === TAB 1: MY ADS STATS ===
  const myAds = useMemo(() => p2pAds.filter((a) => a.isMine), [p2pAds]);
  const myAdsStats = useMemo(() => {
    const online = myAds.filter((a) => a.active !== false);
    const totalUsdt = online.reduce((s, a) => s + a.available, 0);
    const fiatBuy = online.filter((a) => a.fiat === fiat && a.side === 'BUY');
    const fiatSell = online.filter((a) => a.fiat === fiat && a.side === 'SELL');
    const wBuy =
      fiatBuy.length > 0
        ? fiatBuy.reduce((s, a) => s + a.price * a.available, 0) /
          Math.max(1, fiatBuy.reduce((s, a) => s + a.available, 0))
        : null;
    const wSell =
      fiatSell.length > 0
        ? fiatSell.reduce((s, a) => s + a.price * a.available, 0) /
          Math.max(1, fiatSell.reduce((s, a) => s + a.available, 0))
        : null;
    const cycleSpread = wBuy !== null && wSell !== null ? wSell - wBuy : null;
    const cyclePct = cycleSpread !== null && wBuy ? (cycleSpread / wBuy) * 100 : null;
    return {
      onlineCount: online.length,
      totalUsdt,
      wBuy,
      wSell,
      cycleSpread,
      cyclePct,
    };
  }, [myAds, fiat]);

  const getBookRank = (ad: P2PAd): string => {
    if (ad.active === false) return 'Paused';
    const peers = p2pAds
      .filter((a) => a.active !== false && a.fiat === ad.fiat && a.side === ad.side)
      .sort((a, b) => (ad.side === 'BUY' ? a.price - b.price : b.price - a.price));
    const idx = peers.findIndex((p) => p.id === ad.id);
    if (idx === -1) return '—';
    return idx === 0 ? '#1 Best' : `#${idx + 1} of ${peers.length}`;
  };

  // === TAB 2: LIQUIDITY DEPTH & RAIL BREAKDOWN ===
  const liquidityStats = useMemo(() => {
    const buyVol = buyAds.reduce((s, a) => s + a.available, 0);
    const sellVol = sellAds.reduce((s, a) => s + a.available, 0);
    const totalVol = buyVol + sellVol;
    const buyPct = totalVol > 0 ? (buyVol / totalVol) * 100 : 50;
    const verifiedCount = activeFiatAds.filter((a) => a.verified).length;
    const avgRelease =
      activeFiatAds.length > 0
        ? activeFiatAds.reduce((s, a) => s + a.avgReleaseMin, 0) / activeFiatAds.length
        : 0;

    // Cumulative depth chart sorted by price ascending
    const pricePoints = new Map<string, { price: number; buyAdd: number; sellAdd: number }>();
    for (const a of buyAds) {
      const k = a.price.toFixed(priceDec);
      const cur = pricePoints.get(k) ?? { price: a.price, buyAdd: 0, sellAdd: 0 };
      cur.buyAdd += a.available;
      pricePoints.set(k, cur);
    }
    for (const a of sellAds) {
      const k = a.price.toFixed(priceDec);
      const cur = pricePoints.get(k) ?? { price: a.price, buyAdd: 0, sellAdd: 0 };
      cur.sellAdd += a.available;
      pricePoints.set(k, cur);
    }
    const sortedPrices = Array.from(pricePoints.values()).sort((a, b) => a.price - b.price);
    let cumBuy = 0;
    let cumSell = 0;
    const depthSeries = sortedPrices.map((pt) => {
      cumBuy += pt.buyAdd;
      cumSell += pt.sellAdd;
      return {
        label: pt.price.toFixed(priceDec),
        price: pt.price,
        buyDepth: Math.round(cumBuy),
        sellDepth: Math.round(cumSell),
      };
    });

    // Payment rail breakdown
    const railMap = new Map<
      string,
      {
        rail: string;
        usdt: number;
        ads: number;
        bestBuy: number | null;
        bestSell: number | null;
        releaseSum: number;
      }
    >();
    for (const ad of activeFiatAds) {
      for (const rail of ad.paymentMethods) {
        const cur = railMap.get(rail) ?? {
          rail,
          usdt: 0,
          ads: 0,
          bestBuy: null,
          bestSell: null,
          releaseSum: 0,
        };
        cur.usdt += ad.available;
        cur.ads += 1;
        cur.releaseSum += ad.avgReleaseMin;
        if (ad.side === 'BUY') {
          cur.bestBuy = cur.bestBuy === null ? ad.price : Math.min(cur.bestBuy, ad.price);
        } else {
          cur.bestSell = cur.bestSell === null ? ad.price : Math.max(cur.bestSell, ad.price);
        }
        railMap.set(rail, cur);
      }
    }
    const rails = Array.from(railMap.values())
      .map((r) => {
        const spread = r.bestBuy !== null && r.bestSell !== null ? r.bestSell - r.bestBuy : null;
        const spreadPct = spread !== null && r.bestBuy ? (spread / r.bestBuy) * 100 : null;
        return {
          ...r,
          usdt: Math.round(r.usdt),
          avgRelease: r.ads > 0 ? r.releaseSum / r.ads : 0,
          spread,
          spreadPct,
        };
      })
      .sort((a, b) => b.usdt - a.usdt);

    return {
      buyVol,
      sellVol,
      totalVol,
      buyPct,
      verifiedPct: activeFiatAds.length > 0 ? (verifiedCount / activeFiatAds.length) * 100 : 0,
      avgRelease,
      depthSeries,
      rails,
    };
  }, [activeFiatAds, buyAds, sellAds, priceDec]);

  // Unique active advertisers monitoring aggregation
  const trackedSet = useMemo(
    () => new Set(trackedAdvertisers.map((t) => t.merchant)),
    [trackedAdvertisers]
  );

  const advertiserMonitor = useMemo(() => {
    const map = new Map<
      string,
      {
        merchant: string;
        verified: boolean;
        hasBuy: boolean;
        hasSell: boolean;
        bestBuy: number | null;
        bestSell: number | null;
        totalUsdt: number;
        tradesCount: number;
        completionSum: number;
        releaseSum: number;
        adCount: number;
        rails: Set<string>;
      }
    >();
    for (const ad of activeFiatAds) {
      const cur = map.get(ad.merchant) ?? {
        merchant: ad.merchant,
        verified: false,
        hasBuy: false,
        hasSell: false,
        bestBuy: null,
        bestSell: null,
        totalUsdt: 0,
        tradesCount: 0,
        completionSum: 0,
        releaseSum: 0,
        adCount: 0,
        rails: new Set<string>(),
      };
      cur.verified = cur.verified || Boolean(ad.verified);
      cur.totalUsdt += ad.available;
      cur.tradesCount = Math.max(cur.tradesCount, ad.tradesCount);
      cur.completionSum += ad.completionRate;
      cur.releaseSum += ad.avgReleaseMin;
      cur.adCount += 1;
      ad.paymentMethods.forEach((m) => cur.rails.add(m));
      if (ad.side === 'BUY') {
        cur.hasBuy = true;
        cur.bestBuy = cur.bestBuy === null ? ad.price : Math.min(cur.bestBuy, ad.price);
      } else {
        cur.hasSell = true;
        cur.bestSell = cur.bestSell === null ? ad.price : Math.max(cur.bestSell, ad.price);
      }
      map.set(ad.merchant, cur);
    }
    const bookTotal = Math.max(1, liquidityStats.totalVol);
    return Array.from(map.values())
      .map((m) => {
        const avgComp = m.adCount > 0 ? m.completionSum / m.adCount : 0;
        const avgRel = m.adCount > 0 ? m.releaseSum / m.adCount : 0;
        const ownSpread =
          m.bestBuy !== null && m.bestSell !== null ? m.bestSell - m.bestBuy : null;
        const ownSpreadPct =
          ownSpread !== null && m.bestBuy && m.bestBuy > 0 ? (ownSpread / m.bestBuy) * 100 : null;
        const tier: 'Tier 1' | 'Verified' | 'Standard' =
          m.verified && avgComp >= 98.5 && m.tradesCount >= 500
            ? 'Tier 1'
            : m.verified
              ? 'Verified'
              : 'Standard';
        const sideLabel: 'TWO-SIDED' | 'BUY' | 'SELL' =
          m.hasBuy && m.hasSell ? 'TWO-SIDED' : m.hasBuy ? 'BUY' : 'SELL';
        return {
          ...m,
          avgComp,
          avgRel,
          ownSpread,
          ownSpreadPct,
          tier,
          sideLabel,
          sharePct: (m.totalUsdt / bookTotal) * 100,
          railsList: Array.from(m.rails),
        };
      })
      .sort((a, b) => b.totalUsdt - a.totalUsdt);
  }, [activeFiatAds, liquidityStats.totalVol]);

  const untrackedMerchants = useMemo(
    () => advertiserMonitor.map((m) => m.merchant).filter((name) => !trackedSet.has(name)),
    [advertiserMonitor, trackedSet]
  );

  // Float rebalancer math
  const floatStats = useMemo(() => {
    const fiatFloat = Math.max(0, parseFloat(fiatFloatInput) || 0);
    const fiatFloatUsdt = refRate > 0 ? fiatFloat / refRate : 0;
    const totalDeskUsdt = cashUsdt + fiatFloatUsdt;
    const usdtSharePct = totalDeskUsdt > 0 ? (cashUsdt / totalDeskUsdt) * 100 : 50;
    const fiatSharePct = 100 - usdtSharePct;
    const targetHalfUsdt = totalDeskUsdt / 2;
    const deltaUsdt = cashUsdt - targetHalfUsdt; // >0 means convert USDT -> fiat
    const maxRotationUsdt = Math.min(cashUsdt, fiatFloatUsdt);
    const imbalanced = usdtSharePct < 25 || fiatSharePct < 25;
    return {
      fiatFloat,
      fiatFloatUsdt,
      totalDeskUsdt,
      usdtSharePct,
      fiatSharePct,
      deltaUsdt,
      maxRotationUsdt,
      imbalanced,
    };
  }, [cashUsdt, fiatFloatInput, refRate]);

  // === TAB 3: SPREAD SERIES & CALCULATOR ===
  const top3WeightedSpread = useMemo(() => {
    const tb = buyAds.slice(0, 3);
    const ts = sellAds.slice(0, 3);
    const wb =
      tb.length > 0
        ? tb.reduce((s, a) => s + a.price * a.available, 0) /
          Math.max(1, tb.reduce((s, a) => s + a.available, 0))
        : bestBuy;
    const ws =
      ts.length > 0
        ? ts.reduce((s, a) => s + a.price * a.available, 0) /
          Math.max(1, ts.reduce((s, a) => s + a.available, 0))
        : bestSell;
    const diff = ws - wb;
    const pct = wb > 0 ? (diff / wb) * 100 : 0;
    return { wb, ws, diff, pct };
  }, [buyAds, sellAds, bestBuy, bestSell]);

  const intradaySpreadSeries = useMemo(() => {
    const pts: Array<{ label: string; buy: number; sell: number; ref: number; spreadBps: number }> = [];
    const now = new Date();
    for (let i = 15; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 90 * 60_000);
      const label = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
      const wave = i === 0 ? 0 : Math.sin(i * 0.65) * 0.0018 + Math.cos(i * 0.35) * 0.001;
      const spreadPulse = i === 0 ? 1 : 0.84 + Math.abs(Math.sin(i * 0.52)) * 0.32;
      const refPt = refRate * (1 + wave * 0.45);
      const halfSpread = (grossSpread / 2) * spreadPulse;
      const buyPt = i === 0 ? bestBuy : midPrice * (1 + wave) - halfSpread;
      const sellPt = i === 0 ? bestSell : midPrice * (1 + wave) + halfSpread;
      const bps = buyPt > 0 ? ((sellPt - buyPt) / buyPt) * 10_000 : 0;
      pts.push({
        label,
        buy: Number(buyPt.toFixed(priceDec)),
        sell: Number(sellPt.toFixed(priceDec)),
        ref: Number(refPt.toFixed(priceDec)),
        spreadBps: Math.round(bps),
      });
    }
    return pts;
  }, [refRate, grossSpread, bestBuy, bestSell, midPrice, priceDec]);

  const calcResult = useMemo(() => {
    const capUsdt = Math.max(0, parseFloat(calcCapitalUsdt) || 0);
    const b = Math.max(0.0001, parseFloat(calcBuyPrice) || bestBuy);
    const s = Math.max(0.0001, parseFloat(calcSellPrice) || bestSell);
    const railFee = Math.max(0, parseFloat(calcRailFeeFiat) || 0);
    const makerFeePct = Math.max(0, Math.min(5, parseFloat(calcMakerFeePct) || 0));
    const makerFeeRate = makerFeePct / 100;
    const grossFiat = capUsdt * (s - b);
    const makerFeeFiat = capUsdt * (b + s) * makerFeeRate;
    const netFiatPerCycle = grossFiat - railFee - makerFeeFiat;
    const netUsdtPerCycle = refRate > 0 ? netFiatPerCycle / refRate : 0;
    const breakEvenSell =
      capUsdt > 0
        ? (b * (1 + makerFeeRate) + railFee / capUsdt) / Math.max(0.0001, 1 - makerFeeRate)
        : b;
    const dailyFiat = netFiatPerCycle * calcRotations;
    const dailyUsdt = netUsdtPerCycle * calcRotations;
    const monthlyFiat = dailyFiat * 22;
    const monthlyUsdt = dailyUsdt * 22;
    const netYieldPct = capUsdt * b > 0 ? (netFiatPerCycle / (capUsdt * b)) * 100 : 0;
    const autoMpesaFee =
      fiat === 'KES' ? estimateMpesaFeeKes(capUsdt * b, 'Send Money', 'OUTFLOW') : 0;
    return {
      capUsdt,
      b,
      s,
      railFee,
      makerFeePct,
      makerFeeFiat,
      breakEvenSell,
      grossFiat,
      netFiatPerCycle,
      netUsdtPerCycle,
      dailyFiat,
      dailyUsdt,
      monthlyFiat,
      monthlyUsdt,
      netYieldPct,
      autoMpesaFee,
    };
  }, [
    calcCapitalUsdt,
    calcBuyPrice,
    calcSellPrice,
    calcRailFeeFiat,
    calcMakerFeePct,
    calcRotations,
    bestBuy,
    bestSell,
    refRate,
    fiat,
  ]);

  const ticketMatrix = useMemo(() => {
    const sizes = [100, 500, 1000, 2500, 5000];
    const makerRate = calcResult.makerFeePct / 100;
    return sizes.map((qty) => {
      const grossFiat = qty * (calcResult.s - calcResult.b);
      const railFee =
        fiat === 'KES'
          ? estimateMpesaFeeKes(qty * calcResult.b, 'Send Money', 'OUTFLOW')
          : calcResult.railFee;
      const makerFee = qty * (calcResult.b + calcResult.s) * makerRate;
      const netFiat = grossFiat - railFee - makerFee;
      const netUsdt = refRate > 0 ? netFiat / refRate : 0;
      const capitalFiat = qty * calcResult.b;
      const netYieldPct = capitalFiat > 0 ? (netFiat / capitalFiat) * 100 : 0;
      return { qty, capitalFiat, grossFiat, railFee, makerFee, netFiat, netUsdt, netYieldPct };
    });
  }, [calcResult.b, calcResult.s, calcResult.makerFeePct, calcResult.railFee, fiat, refRate]);

  // === TAB 4: TRANSACTION MAINTENANCE ===
  const orderStats = useMemo(() => {
    const pending = p2pOrders.filter((o) => o.status === 'PENDING_PAYMENT').length;
    const ready = p2pOrders.filter((o) => o.status === 'ESCROW_RELEASE').length;
    const disputed = p2pOrders.filter((o) => o.status === 'DISPUTED').length;
    const completed = p2pOrders.filter((o) => o.status === 'COMPLETED');
    const cancelled = p2pOrders.filter((o) => o.status === 'CANCELLED').length;
    const settledSpreadUsdt = completed.reduce((s, o) => s + o.spreadProfitUsdt, 0);
    const finished = completed.length + cancelled;
    const completionRate = finished > 0 ? (completed.length / finished) * 100 : 100;
    const escrowUsdt = p2pOrders
      .filter((o) => o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_RELEASE' || o.status === 'DISPUTED')
      .reduce((s, o) => s + o.cryptoAmount, 0);
    return {
      pending,
      ready,
      disputed,
      completedCount: completed.length,
      settledSpreadUsdt,
      completionRate,
      escrowUsdt,
    };
  }, [p2pOrders]);

  const orderRails = useMemo(() => {
    const set = new Set<string>();
    p2pOrders.forEach((o) => set.add(o.paymentMethod));
    return ['All', ...Array.from(set)];
  }, [p2pOrders]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return p2pOrders.filter((o) => {
      if (orderStatusFilter !== 'ALL' && o.status !== orderStatusFilter) return false;
      if (orderRailFilter !== 'All' && o.paymentMethod !== orderRailFilter) return false;
      if (!q) return true;
      return (
        o.id.toLowerCase().includes(q) ||
        o.merchant.toLowerCase().includes(q) ||
        (o.paymentRef?.toLowerCase().includes(q) ?? false) ||
        o.paymentMethod.toLowerCase().includes(q)
      );
    });
  }, [p2pOrders, orderStatusFilter, orderRailFilter, orderSearch]);

  const handleExportOrdersCsv = () => {
    downloadCsv(
      `p2p-transactions-${fiat.toLowerCase()}.csv`,
      ['Order ID', 'Created', 'Side', 'Counterparty', 'Rail', 'Fiat', 'Fiat Amount', 'Rate', 'USDT', 'Spread PnL (USDT)', 'Status', 'Receipt Ref', 'Note'],
      filteredOrders.map((o) => [
        o.id,
        formatDateTime(o.createdAt),
        o.side,
        o.merchant,
        o.paymentMethod,
        o.fiat,
        o.fiatAmount,
        o.price,
        o.cryptoAmount,
        o.spreadProfitUsdt,
        o.status,
        o.paymentRef ?? '',
        o.counterpartyNote ?? o.disputeReason ?? '',
      ])
    );
  };

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
      {/* Segmented 6-Pillar Command Center Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-white/[0.07] bg-[#080B0F]">
        <div className="flex items-center gap-1 overflow-x-auto">
          {[
            { id: 'spread' as const, label: 'Spread & Calc', icon: <TrendingUp className="w-3.5 h-3.5" /> },
            {
              id: 'liquidity' as const,
              label: `Liquidity & Advertisers (${advertiserMonitor.length})`,
              icon: <Droplets className="w-3.5 h-3.5" />,
            },
            {
              id: 'maintenance' as const,
              label: `Order Management (${orderStats.pending + orderStats.ready + orderStats.disputed})`,
              icon: <ShieldCheck className="w-3.5 h-3.5" />,
            },
            {
              id: 'mpesa' as const,
              label: `Transaction Ledger (${p2pOrders.length + mpesaRecords.length})`,
              icon: <Smartphone className="w-3.5 h-3.5" />,
            },
            {
              id: 'reports' as const,
              label: 'Performance Reports',
              icon: <FileSpreadsheet className="w-3.5 h-3.5" />,
            },
            { id: 'ads' as const, label: `My Ads Manager (${myAds.length})`, icon: <Megaphone className="w-3.5 h-3.5" /> },
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#143D2B] text-[#D1FAE5]'
                    : 'text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.04]'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="text-[11px] font-mono tabular-nums text-[#848E9C] flex items-center gap-2">
          <span>USDT / {displayFiatLabel}</span>
          <span className="text-[#374151]" aria-hidden="true">·</span>
          <span>FX {formatFiat(refRate, fiat)}</span>
          <span className="text-[#374151]" aria-hidden="true">·</span>
          <span className="text-[#0ECB81]">0% P2P Fee</span>
        </div>
      </div>

      {/* ================= TAB 1: ADS MANAGER ================= */}
      {activeTab === 'ads' && (
        <div className="p-4 sm:p-5 space-y-5">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Online Maker Ads</div>
              <div className="text-sm font-semibold text-[#F8FAFC] mt-1">
                {myAdsStats.onlineCount} <span className="text-xs text-[#6E7785] font-normal">/ {myAds.length} total</span>
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Posted Liquidity</div>
              <div className="text-sm font-semibold text-[#EAECEF] mt-1">
                {hideBalances ? '••••••' : `${myAdsStats.totalUsdt.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT`}
              </div>
              <div className="text-[10px] text-[#6E7785]">
                {hideBalances ? '••••••' : formatFiat(myAdsStats.totalUsdt * refRate, fiat)}
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Weighted Buy Maker</div>
              <div className="text-sm font-semibold text-[#0ECB81] mt-1">
                {myAdsStats.wBuy !== null ? formatFiat(myAdsStats.wBuy, fiat) : '—'}
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Weighted Sell Maker</div>
              <div className="text-sm font-semibold text-[#EAECEF] mt-1">
                {myAdsStats.wSell !== null ? formatFiat(myAdsStats.wSell, fiat) : '—'}
              </div>
            </div>
            <div className="p-3.5 col-span-2 lg:col-span-1">
              <div className="font-sans text-[11px] text-[#848E9C]">Maker Cycle Spread</div>
              <div className="text-sm font-semibold text-[#F0B90B] mt-1">
                {myAdsStats.cycleSpread !== null && myAdsStats.cyclePct !== null ? (
                  <>
                    {myAdsStats.cyclePct.toFixed(2)}%{' '}
                    <span className="text-[11px] text-[#9DA7B5] font-normal">
                      ({myAdsStats.cycleSpread.toFixed(priceDec)} {displayFiatLabel})
                    </span>
                  </>
                ) : (
                  'Post both sides'
                )}
              </div>
            </div>
          </div>

          <div className="border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-[#F8FAFC]">My Merchant Advertisements</h3>
                <p className="text-[11px] text-[#6E7785]">
                  Adjust quotes, limits, and active liquidity live against the {displayFiatLabel}/USDT orderbook
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenNewAd({ side: 'BUY', fiat, price: Number((bestBuy - (fiat === 'KES' ? 0.02 : 0.001)).toFixed(priceDec)) })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#0ECB81]/35 bg-[#0ECB81]/10 hover:bg-[#0ECB81]/20 text-[#0ECB81] text-xs font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Buy Ad
                </button>
                <button
                  type="button"
                  onClick={() => onOpenNewAd({ side: 'SELL', fiat, price: Number((bestSell + (fiat === 'KES' ? 0.02 : 0.001)).toFixed(priceDec)) })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Sell Ad
                </button>
              </div>
            </div>

            {myAds.length === 0 ? (
              <div className="py-12 text-center space-y-3">
                <p className="text-sm text-[#848E9C]">No published merchant ads yet.</p>
                <button
                  type="button"
                  onClick={() => onOpenNewAd({ side: 'SELL', fiat, price: Number((refRate * 1.005).toFixed(priceDec)) })}
                  className="px-3.5 py-2 rounded-md bg-[#0ECB81] text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  Create First {displayFiatLabel}/USDT Ad
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                      <th className="py-2.5 px-4 font-medium">Listing</th>
                      <th className="py-2.5 px-3 font-medium text-right">Quote / Margin</th>
                      <th className="py-2.5 px-3 font-medium">Book Rank</th>
                      <th className="py-2.5 px-3 font-medium text-right">Available Liquidity</th>
                      <th className="py-2.5 px-3 font-medium text-right">Order Limits</th>
                      <th className="py-2.5 px-3 font-medium">Payment Rails</th>
                      <th className="py-2.5 px-4 font-medium text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                    {myAds.map((ad) => {
                      const online = ad.active !== false;
                      const ref = (FIAT_REFERENCE_RATES[ad.fiat] ?? FIAT_REFERENCE_RATES.USD).rate;
                      const margin = ref > 0 ? ((ad.price - ref) / ref) * 100 : 0;
                      const rank = getBookRank(ad);
                      return (
                        <tr key={ad.id} className="hover:bg-white/[0.02]">
                          <td className="py-3 px-4 font-sans">
                            <div className="flex items-center gap-1.5 font-semibold">
                              <span className={ad.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                                {ad.side}
                              </span>
                              <span className="text-[#F8FAFC]">
                                {ad.asset}/{ad.fiat === 'KES' ? 'KSh' : ad.fiat}
                              </span>
                              <span className="text-[#4B5563]" aria-hidden="true">·</span>
                              <span className={online ? 'text-[#0ECB81] font-normal' : 'text-[#848E9C] font-normal'}>
                                {online ? 'Online' : 'Paused'}
                              </span>
                            </div>
                            <div className="text-[10px] text-[#6E7785] mt-0.5">
                              {ad.pricingType === 'FLOATING' ? 'Floating FX' : 'Fixed price'} · {ad.paymentWindowMin ?? 15}m window
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right">
                            <div className="text-[#F8FAFC] font-semibold">{formatFiat(ad.price, ad.fiat)}</div>
                            <div className={`text-[10px] ${margin >= 0 ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}`}>
                              {margin >= 0 ? '+' : ''}
                              {margin.toFixed(2)}% vs FX
                            </div>
                          </td>
                          <td className="py-3 px-3 font-sans">
                            <span
                              className={
                                rank.startsWith('#1')
                                  ? 'text-[#0ECB81] font-medium'
                                  : online
                                    ? 'text-[#CBD5E1]'
                                    : 'text-[#6E7785]'
                              }
                            >
                              {rank}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right">
                            <div className="text-[#EAECEF]">
                              {ad.available.toLocaleString('en-US', { maximumFractionDigits: 0 })} {ad.asset}
                            </div>
                            <div className="text-[10px] text-[#6E7785]">
                              {formatFiat(ad.available * ad.price, ad.fiat)}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right text-[#CBD5E1]">
                            {ad.minLimit.toLocaleString()} – {ad.maxLimit.toLocaleString()} {ad.fiat === 'KES' ? 'KSh' : ad.fiat}
                          </td>
                          <td className="py-3 px-3 font-sans text-[#CBD5E1] text-[11px]">
                            {ad.paymentMethods.join(' · ')}
                            {ad.terms && (
                              <div className="text-[10px] text-[#6E7785] truncate max-w-[200px] mt-0.5">
                                {ad.terms}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-sans whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => updateMyAd(ad.id, { available: ad.available + 1000 })}
                                title="Top up 1,000 USDT liquidity"
                                className="px-2 py-1 text-[11px] font-mono rounded bg-[#0ECB81]/15 hover:bg-[#0ECB81]/25 text-[#0ECB81] cursor-pointer"
                              >
                                +1K
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenEditAd(ad)}
                                title="Edit ad"
                                aria-label={`Edit ${ad.id}`}
                                className="p-1.5 rounded bg-white/[0.05] hover:bg-white/[0.11] text-[#CBD5E1] cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleMyAdActive(ad.id)}
                                title={online ? 'Pause ad' : 'Resume ad'}
                                aria-label={online ? `Pause ${ad.id}` : `Resume ${ad.id}`}
                                className="p-1.5 rounded bg-white/[0.05] hover:bg-white/[0.11] text-[#CBD5E1] cursor-pointer"
                              >
                                {online ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 text-[#0ECB81]" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteMyAd(ad.id)}
                                title="Delete ad"
                                aria-label={`Delete ${ad.id}`}
                                className="p-1.5 rounded bg-white/[0.04] hover:bg-[#F6465D]/20 text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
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
      )}

      {/* ================= TAB 2: LIQUIDITY & DEPTH ================= */}
      {activeTab === 'liquidity' && (
        <div className="p-4 sm:p-5 space-y-5">
          {/* Liquidity KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Total Active Book</div>
              <div className="text-sm font-semibold text-[#F8FAFC] mt-1">
                {liquidityStats.totalVol.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT
              </div>
              <div className="text-[10px] text-[#6E7785]">
                {formatFiat(liquidityStats.totalVol * refRate, fiat)}
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Buy-Side Depth</div>
              <div className="text-sm font-semibold text-[#0ECB81] mt-1">
                {liquidityStats.buyVol.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT
              </div>
              <div className="text-[10px] text-[#6E7785]">
                {buyAds.length} ad{buyAds.length === 1 ? '' : 's'} ({liquidityStats.buyPct.toFixed(0)}%)
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Sell-Side Depth</div>
              <div className="text-sm font-semibold text-[#F6465D] mt-1">
                {liquidityStats.sellVol.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT
              </div>
              <div className="text-[10px] text-[#6E7785]">
                {sellAds.length} ad{sellAds.length === 1 ? '' : 's'} ({(100 - liquidityStats.buyPct).toFixed(0)}%)
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Avg Release Speed</div>
              <div className="text-sm font-semibold text-[#EAECEF] mt-1">
                ~{liquidityStats.avgRelease.toFixed(1)} min
              </div>
              <div className="text-[10px] text-[#6E7785]">
                {liquidityStats.verifiedPct.toFixed(0)}% verified ads
              </div>
            </div>
            <div className="p-3.5 col-span-2 lg:col-span-1">
              <div className="font-sans text-[11px] text-[#848E9C]">Deepest Rail</div>
              <div className="text-sm font-semibold font-sans text-[#0ECB81] mt-1">
                {liquidityStats.rails[0]?.rail ?? '—'}
              </div>
              <div className="text-[10px] text-[#6E7785]">
                {liquidityStats.rails[0]
                  ? `${liquidityStats.rails[0].usdt.toLocaleString()} USDT`
                  : 'No active rail'}
              </div>
            </div>
          </div>

          {/* Depth Chart + Rail Liquidity Bar Chart */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-6 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold text-[#F8FAFC]">
                    Cumulative {displayFiatLabel}/USDT Orderbook Depth
                  </h3>
                  <p className="text-[11px] text-[#6E7785]">
                    Cumulative USDT available across live merchant price tiers
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[10px] font-mono text-[#848E9C]">
                  <span className="inline-flex items-center gap-1 text-[#0ECB81]">■ Buy</span>
                  <span className="inline-flex items-center gap-1 text-[#F6465D]">■ Sell</span>
                </div>
              </div>
              <div className="w-full">
                <ResponsiveContainer width="100%" height={224} minWidth={0}>
                  <AreaChart data={liquidityStats.depthSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="p2pBuyDepth" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0ECB81" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#0ECB81" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="p2pSellDepth" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#F6465D" stopOpacity={0.32} />
                        <stop offset="95%" stopColor="#F6465D" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.04)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: '#848E9C', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tickFormatter={(v: number) => `${(v / 1000).toFixed(0)}K`}
                      tick={{ fill: '#6E7785', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F131B',
                        borderColor: 'rgba(255,255,255,0.12)',
                        borderRadius: '8px',
                        fontSize: '11px',
                        fontFamily: 'JetBrains Mono',
                      }}
                      formatter={(val: unknown, name: unknown) => [
                        `${Number(val).toLocaleString()} USDT`,
                        name === 'buyDepth' ? 'Cum. Buy Depth' : 'Cum. Sell Depth',
                      ]}
                    />
                    <Area
                      type="stepAfter"
                      dataKey="buyDepth"
                      stroke="#0ECB81"
                      strokeWidth={1.75}
                      fill="url(#p2pBuyDepth)"
                      isAnimationActive={false}
                    />
                    <Area
                      type="stepAfter"
                      dataKey="sellDepth"
                      stroke="#F6465D"
                      strokeWidth={1.75}
                      fill="url(#p2pSellDepth)"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                <div className="flex justify-between text-[11px] font-mono tabular-nums">
                  <span className="text-[#0ECB81]">Buy Pressure {liquidityStats.buyPct.toFixed(1)}%</span>
                  <span className="text-[#F6465D]">Sell Pressure {(100 - liquidityStats.buyPct).toFixed(1)}%</span>
                </div>
                <div className="h-1.5 rounded-sm bg-[#F6465D]/70 overflow-hidden">
                  <div className="h-full bg-[#0ECB81]" style={{ width: `${liquidityStats.buyPct}%` }} />
                </div>
              </div>
            </div>

            <div className="xl:col-span-6 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-3">
              <div>
                <h3 className="text-xs font-semibold text-[#F8FAFC]">Liquidity by Payment Rail (USDT)</h3>
                <p className="text-[11px] text-[#6E7785]">
                  Available USDT accessible across Kenyan mobile money &amp; bank rails
                </p>
              </div>
              <div className="w-full">
                <ResponsiveContainer width="100%" height={224} minWidth={0}>
                  <BarChart
                    data={liquidityStats.rails}
                    layout="vertical"
                    margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
                  >
                    <CartesianGrid stroke="rgba(255,255,255,0.04)" horizontal={false} />
                    <XAxis
                      type="number"
                      tickFormatter={(v: number) => `${(v / 1000).toFixed(0)}K`}
                      tick={{ fill: '#6E7785', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="rail"
                      width={92}
                      tick={{ fill: '#CBD5E1', fontSize: 11 }}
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
                      formatter={(val: unknown) => [`${Number(val).toLocaleString()} USDT`, 'Rail Depth']}
                    />
                    <Bar dataKey="usdt" fill="#0ECB81" fillOpacity={0.82} radius={[3, 3, 3, 3]} barSize={16} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="text-[10px] text-[#6E7785]">
                Ads accepting multiple rails contribute liquidity to each supported settlement method.
              </div>
            </div>
          </div>

          {/* Desk Inventory & Fiat Float Rebalancer */}
          <div className="border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                  <ArrowLeftRight className="w-3.5 h-3.5 text-[#0ECB81]" />
                  <span>Desk Float &amp; Inventory Rebalancer ({displayFiatLabel} / USDT)</span>
                </h3>
                <p className="text-[11px] text-[#6E7785]">
                  Balance your wallet USDT against off-exchange {displayFiatLabel} mobile/bank float for uninterrupted two-sided rotations
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <label className="text-[#848E9C] whitespace-nowrap">My {displayFiatLabel} Float:</label>
                <input
                  type="number"
                  min={0}
                  value={fiatFloatInput}
                  onChange={(e) => setFiatFloatInput(e.target.value)}
                  className="w-36 rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between text-xs font-mono tabular-nums">
                <span className="text-[#0ECB81]">
                  USDT Wallet: {hideBalances ? '••••••' : `${cashUsdt.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT`} ({floatStats.usdtSharePct.toFixed(1)}%)
                </span>
                <span className="text-[#F0B90B]">
                  {displayFiatLabel} Float: {hideBalances ? '••••••' : formatFiat(floatStats.fiatFloat, fiat)} ({floatStats.fiatSharePct.toFixed(1)}%)
                </span>
              </div>
              <div className="h-2.5 rounded-md bg-[#F0B90B]/70 overflow-hidden">
                <div
                  className="h-full bg-[#0ECB81] transition-all duration-300"
                  style={{ width: `${floatStats.usdtSharePct}%` }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-white/[0.06] text-xs font-mono tabular-nums">
              <div>
                <div className="font-sans text-[11px] text-[#6E7785]">Combined Working Capital</div>
                <div className="text-[#F8FAFC] font-semibold mt-0.5">
                  {hideBalances ? '••••••' : `${floatStats.totalDeskUsdt.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT`}
                </div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-[#6E7785]">Max Simultaneous Cycle Size</div>
                <div className="text-[#EAECEF] font-semibold mt-0.5">
                  {hideBalances ? '••••••' : `${floatStats.maxRotationUsdt.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT`}
                </div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-[#6E7785]">50/50 Rebalance Suggestion</div>
                <div className="text-[#0ECB81] font-sans font-medium mt-0.5">
                  {Math.abs(floatStats.deltaUsdt) < 250
                    ? 'Balanced within target band'
                    : floatStats.deltaUsdt > 0
                      ? `Sell ~${Math.round(floatStats.deltaUsdt).toLocaleString()} USDT into ${displayFiatLabel}`
                      : `Buy ~${Math.round(Math.abs(floatStats.deltaUsdt)).toLocaleString()} USDT using ${displayFiatLabel}`}
                </div>
              </div>
            </div>

            {floatStats.imbalanced && (
              <div className="flex items-center gap-1.5 text-[11px] text-[#F59E0B]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Inventory skew detected: one side holds under 25% of desk float, which may pause two-sided ad fulfillment.
                </span>
              </div>
            )}
          </div>

          {/* Live Advertiser Liquidity & Reliability Monitor */}
          <div className="border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-[#F8FAFC]">
                  Live Advertiser Liquidity &amp; Reliability Monitor ({advertiserMonitor.length} active)
                </h3>
                <p className="text-[11px] text-[#6E7785]">
                  Aggregated quote depth, book share, own-spread, and release speed across {displayFiatLabel}/USDT merchants
                </p>
              </div>
              <span className="text-[11px] font-mono text-[#848E9C]">
                {trackedAdvertisers.length} tracked in watchlist
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                    <th className="py-2.5 px-4 font-medium">Advertiser</th>
                    <th className="py-2.5 px-3 font-medium">Side</th>
                    <th className="py-2.5 px-3 font-medium text-right">Best Buy</th>
                    <th className="py-2.5 px-3 font-medium text-right">Best Sell</th>
                    <th className="py-2.5 px-3 font-medium text-right">Own Spread</th>
                    <th className="py-2.5 px-3 font-medium text-right min-w-[140px]">Liquidity / Share</th>
                    <th className="py-2.5 px-3 font-medium text-right">Orders / Comp</th>
                    <th className="py-2.5 px-3 font-medium text-right">Release</th>
                    <th className="py-2.5 px-4 font-medium text-right">Track</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                  {advertiserMonitor.map((m) => {
                    const isTracked = trackedSet.has(m.merchant);
                    return (
                      <tr key={m.merchant} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-4 font-sans">
                          <div className="flex items-center gap-1.5 font-medium text-[#F8FAFC]">
                            <span>{m.merchant}</span>
                            {m.verified && <BadgeCheck className="w-3.5 h-3.5 text-[#F0B90B]" />}
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded-sm font-mono ${
                                m.tier === 'Tier 1'
                                  ? 'bg-[#143D2B] text-[#6EE7B7]'
                                  : m.tier === 'Verified'
                                    ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                                    : 'bg-white/[0.05] text-[#848E9C]'
                              }`}
                            >
                              {m.tier}
                            </span>
                          </div>
                          <div className="text-[10px] text-[#6E7785] mt-0.5 truncate max-w-[220px]">
                            {m.railsList.join(' · ')}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`text-[10px] font-semibold ${
                              m.sideLabel === 'TWO-SIDED'
                                ? 'text-[#38BDF8]'
                                : m.sideLabel === 'BUY'
                                  ? 'text-[#0ECB81]'
                                  : 'text-[#F6465D]'
                            }`}
                          >
                            {m.sideLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#0ECB81]">
                          {m.bestBuy !== null ? formatFiat(m.bestBuy, fiat) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#F8FAFC]">
                          {m.bestSell !== null ? formatFiat(m.bestSell, fiat) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {m.ownSpread !== null && m.ownSpreadPct !== null ? (
                            <span className="text-[#F0B90B]">
                              {m.ownSpreadPct.toFixed(2)}% ({m.ownSpread.toFixed(priceDec)})
                            </span>
                          ) : (
                            <span className="text-[#6E7785]">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="text-[#EAECEF]">
                            {m.totalUsdt.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT
                          </div>
                          <div className="mt-1 flex items-center justify-end gap-1.5">
                            <span className="text-[10px] text-[#848E9C]">{m.sharePct.toFixed(1)}%</span>
                            <div className="h-1 w-16 rounded-sm bg-white/[0.08] overflow-hidden">
                              <div
                                className="h-full bg-[#0ECB81]"
                                style={{ width: `${Math.min(100, Math.max(4, m.sharePct))}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#CBD5E1]">
                          {m.tradesCount.toLocaleString()} · {m.avgComp.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#848E9C]">
                          ~{m.avgRel.toFixed(1)}m
                        </td>
                        <td className="py-2.5 px-4 text-right font-sans">
                          <button
                            type="button"
                            onClick={() => onToggleTrackAdvertiser(m.merchant)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                              isTracked
                                ? 'bg-[#F0B90B]/15 text-[#F0B90B] border border-[#F0B90B]/35'
                                : 'bg-white/[0.04] hover:bg-white/[0.09] text-[#9DA7B5]'
                            }`}
                          >
                            <Star className={`w-3 h-3 ${isTracked ? 'fill-[#F0B90B]' : ''}`} />
                            {isTracked ? 'Tracked' : 'Track'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 3: SPREAD & ARBITRAGE ================= */}
      {activeTab === 'spread' && (
        <div className="p-4 sm:p-5 space-y-5">
          {/* Spread Matrix KPI Strip */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Best Buy (Bid)</div>
              <div className="text-sm font-semibold text-[#0ECB81] mt-1">{formatFiat(bestBuy, fiat)}</div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Best Sell (Ask)</div>
              <div className="text-sm font-semibold text-[#F8FAFC] mt-1">{formatFiat(bestSell, fiat)}</div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Mid-Market Rate</div>
              <div className="text-sm font-semibold text-[#EAECEF] mt-1">{formatFiat(midPrice, fiat)}</div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Reference FX</div>
              <div className="text-sm font-semibold text-[#CBD5E1] mt-1">{formatFiat(refRate, fiat)}</div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Top-of-Book Spread</div>
              <div className="text-sm font-semibold text-[#F0B90B] mt-1">
                {grossSpreadPct.toFixed(2)}% ({Math.round(grossSpreadPct * 100)} bps)
              </div>
              <div className="text-[10px] text-[#848E9C]">
                {grossSpread.toFixed(priceDec)} {displayFiatLabel} / USDT
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Top-3 Weighted</div>
              <div className="text-sm font-semibold text-[#0ECB81] mt-1">
                {top3WeightedSpread.pct.toFixed(2)}%
              </div>
              <div className="text-[10px] text-[#848E9C]">
                {top3WeightedSpread.diff.toFixed(priceDec)} {displayFiatLabel} / USDT
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Intraday Spread & FX Curve */}
            <div className="xl:col-span-7 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-[#F8FAFC]">
                    24h Intraday {displayFiatLabel}/USDT Spread Corridor
                  </h3>
                  <p className="text-[11px] text-[#6E7785]">
                    Best Sell vs Reference FX vs Best Buy rate channel
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[10px] font-mono text-[#848E9C]">
                  <span className="text-[#F0B90B]">— Sell</span>
                  <span className="text-[#94A3B8]">-- FX</span>
                  <span className="text-[#0ECB81]">— Buy</span>
                </div>
              </div>
              <div className="w-full">
                <ResponsiveContainer width="100%" height={224} minWidth={0}>
                  <AreaChart data={intradaySpreadSeries} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
                    <defs>
                      <linearGradient id="p2pSpreadCorridor" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#F0B90B" stopOpacity={0.22} />
                        <stop offset="95%" stopColor="#0ECB81" stopOpacity={0.04} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.04)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: '#6E7785', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                      interval="preserveStartEnd"
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[
                        (dataMin: number) => dataMin - Math.max(grossSpread * 0.45, refRate * 0.0015),
                        (dataMax: number) => dataMax + Math.max(grossSpread * 0.45, refRate * 0.0015),
                      ]}
                      tickFormatter={(v: number) => v.toFixed(priceDec === 3 ? 3 : fiat === 'NGN' || fiat === 'UGX' ? 0 : 1)}
                      tick={{ fill: '#6E7785', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <ReferenceLine y={refRate} stroke="rgba(148,163,184,0.35)" strokeDasharray="3 3" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F131B',
                        borderColor: 'rgba(255,255,255,0.12)',
                        borderRadius: '8px',
                        fontSize: '11px',
                        fontFamily: 'JetBrains Mono',
                      }}
                      formatter={(val: unknown, name: unknown) => [
                        formatFiat(Number(val), fiat),
                        name === 'sell' ? 'Best Sell' : name === 'buy' ? 'Best Buy' : 'Ref FX',
                      ]}
                    />
                    <Area
                      type="monotone"
                      dataKey="sell"
                      stroke="#F0B90B"
                      strokeWidth={1.75}
                      fill="url(#p2pSpreadCorridor)"
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="buy"
                      stroke="#0ECB81"
                      strokeWidth={1.75}
                      fill="none"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Interactive Rotation & Arbitrage Profit Calculator */}
            <div className="xl:col-span-5 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[#F8FAFC]">Rotation Profit Calculator</h3>
                  <button
                    type="button"
                    onClick={() => {
                      setCalcBuyPrice(bestBuy.toFixed(priceDec));
                      setCalcSellPrice(bestSell.toFixed(priceDec));
                    }}
                    className="text-[10px] font-medium text-[#0ECB81] hover:underline cursor-pointer"
                  >
                    Use Market Best
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[10px] text-[#848E9C] mb-1">Cycle Size (USDT)</label>
                    <input
                      type="number"
                      min={10}
                      value={calcCapitalUsdt}
                      onChange={(e) => setCalcCapitalUsdt(e.target.value)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#848E9C] mb-1">
                      Rail Fee / Cycle ({displayFiatLabel})
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={calcRailFeeFiat}
                      onChange={(e) => setCalcRailFeeFiat(e.target.value)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#848E9C] mb-1">
                      Buy Rate ({displayFiatLabel})
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={calcBuyPrice}
                      onChange={(e) => setCalcBuyPrice(e.target.value)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-[#0ECB81] focus:border-[#0ECB81] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#848E9C] mb-1">
                      Sell Rate ({displayFiatLabel})
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={calcSellPrice}
                      onChange={(e) => setCalcSellPrice(e.target.value)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-[#F0B90B] focus:border-[#0ECB81] focus:outline-none"
                    />
                  </div>
                  <div className="col-span-2 grid grid-cols-2 gap-2.5 items-end">
                    <div>
                      <label className="block text-[10px] text-[#848E9C] mb-1">
                        Maker Fee / Leg (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        max={5}
                        value={calcMakerFeePct}
                        onChange={(e) => setCalcMakerFeePct(e.target.value)}
                        className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
                      />
                    </div>
                    {fiat === 'KES' && (
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => setCalcRailFeeFiat('0')}
                          className="px-2 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[10px] font-mono text-[#CBD5E1] cursor-pointer"
                        >
                          KSh 0
                        </button>
                        <button
                          type="button"
                          onClick={() => setCalcRailFeeFiat('33')}
                          className="px-2 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[10px] font-mono text-[#CBD5E1] cursor-pointer"
                        >
                          Pesalink 33
                        </button>
                        <button
                          type="button"
                          onClick={() => setCalcRailFeeFiat(String(calcResult.autoMpesaFee))}
                          className="px-2 py-1 rounded bg-[#143D2B] hover:bg-[#1B513A] text-[10px] font-mono text-[#6EE7B7] cursor-pointer"
                        >
                          M-Pesa {calcResult.autoMpesaFee}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-[#848E9C] mb-1">
                    <span>Daily Rotations</span>
                    <span className="font-mono text-[#F8FAFC]">{calcRotations} cycles / day</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={20}
                    value={calcRotations}
                    onChange={(e) => setCalcRotations(Number(e.target.value))}
                    className="pro-slider w-full"
                  />
                </div>

                <div className="pt-3 border-t border-white/[0.07] space-y-1.5 text-xs font-mono tabular-nums">
                  <div className="flex justify-between text-[#848E9C]">
                    <span className="font-sans">Break-Even Sell Rate</span>
                    <span className="text-[#CBD5E1]">
                      {formatFiat(calcResult.breakEvenSell, fiat)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#848E9C]">
                    <span className="font-sans">Net Profit / Cycle</span>
                    <span className={calcResult.netFiatPerCycle >= 0 ? 'text-[#0ECB81] font-medium' : 'text-[#F6465D] font-medium'}>
                      {calcResult.netFiatPerCycle >= 0 ? '+' : ''}
                      {formatFiat(calcResult.netFiatPerCycle, fiat)} ({calcResult.netUsdtPerCycle >= 0 ? '+' : ''}${calcResult.netUsdtPerCycle.toFixed(2)})
                    </span>
                  </div>
                  <div className="flex justify-between text-[#848E9C]">
                    <span className="font-sans">Net Spread Yield</span>
                    <span className={calcResult.netYieldPct >= 0 ? 'text-[#EAECEF]' : 'text-[#F6465D]'}>
                      {calcResult.netYieldPct >= 0 ? '+' : ''}
                      {calcResult.netYieldPct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="flex justify-between text-[#848E9C]">
                    <span className="font-sans">Daily Net ({calcRotations}x)</span>
                    <span className={calcResult.dailyFiat >= 0 ? 'text-[#0ECB81] font-semibold' : 'text-[#F6465D] font-semibold'}>
                      {calcResult.dailyFiat >= 0 ? '+' : ''}
                      {formatFiat(calcResult.dailyFiat, fiat)} (${calcResult.dailyUsdt.toFixed(0)})
                    </span>
                  </div>
                  <div className="flex justify-between text-[#848E9C]">
                    <span className="font-sans">Monthly Est. (22 days)</span>
                    <span className="text-[#F0B90B] font-semibold">
                      {calcResult.monthlyFiat >= 0 ? '+' : ''}
                      {formatFiat(calcResult.monthlyFiat, fiat)} (${calcResult.monthlyUsdt.toFixed(0)})
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onOpenNewAd({ side: 'BUY', fiat, price: calcResult.b })}
                  className="py-2 rounded-md border border-[#0ECB81]/40 bg-[#0ECB81]/10 hover:bg-[#0ECB81]/20 text-[#0ECB81] text-xs font-medium cursor-pointer"
                >
                  Post Buy @ {calcResult.b.toFixed(priceDec)}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenNewAd({ side: 'SELL', fiat, price: calcResult.s })}
                  className="py-2 rounded-md bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  Post Sell @ {calcResult.s.toFixed(priceDec)}
                </button>
              </div>
            </div>
          </div>

          {/* Quick Ticket Profit Matrix */}
          <div className="border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#F8FAFC]">
                Quick Ticket Profit Matrix · Buy {calcResult.b.toFixed(priceDec)} → Sell {calcResult.s.toFixed(priceDec)} {displayFiatLabel}
              </h3>
              <span className="text-[10px] font-mono text-[#6E7785]">
                {fiat === 'KES' ? 'Auto Safaricom M-Pesa tariff applied per tranche' : 'Uses configured rail fee'}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                    <th className="py-2 px-4 font-medium">Ticket (USDT)</th>
                    <th className="py-2 px-3 font-medium text-right">Buy Capital</th>
                    <th className="py-2 px-3 font-medium text-right">Gross Spread</th>
                    <th className="py-2 px-3 font-medium text-right">Rail / M-Pesa Fee</th>
                    <th className="py-2 px-3 font-medium text-right">Net Profit ({displayFiatLabel})</th>
                    <th className="py-2 px-3 font-medium text-right">Net (USDT)</th>
                    <th className="py-2 px-4 font-medium text-right">Net Yield</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                  {ticketMatrix.map((row) => (
                    <tr
                      key={row.qty}
                      onClick={() => {
                        setCalcCapitalUsdt(String(row.qty));
                        setCalcRailFeeFiat(String(Math.round(row.railFee)));
                      }}
                      className="hover:bg-white/[0.025] cursor-pointer"
                    >
                      <td className="py-2 px-4 font-semibold text-[#F8FAFC]">
                        {row.qty.toLocaleString()} USDT
                      </td>
                      <td className="py-2 px-3 text-right text-[#CBD5E1]">
                        {formatFiat(row.capitalFiat, fiat)}
                      </td>
                      <td className="py-2 px-3 text-right text-[#EAECEF]">
                        {formatFiat(row.grossFiat, fiat)}
                      </td>
                      <td className="py-2 px-3 text-right text-[#F59E0B]">
                        -{formatFiat(row.railFee + row.makerFee, fiat)}
                      </td>
                      <td
                        className={`py-2 px-3 text-right font-semibold ${
                          row.netFiat >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {row.netFiat >= 0 ? '+' : ''}
                        {formatFiat(row.netFiat, fiat)}
                      </td>
                      <td
                        className={`py-2 px-3 text-right ${
                          row.netUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {row.netUsdt >= 0 ? '+' : ''}${row.netUsdt.toFixed(2)}
                      </td>
                      <td
                        className={`py-2 px-4 text-right ${
                          row.netYieldPct >= 0 ? 'text-[#F0B90B]' : 'text-[#F6465D]'
                        }`}
                      >
                        {row.netYieldPct >= 0 ? '+' : ''}
                        {row.netYieldPct.toFixed(2)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Rail-by-Rail Spread Comparison Table */}
          <div className="border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07]">
              <h3 className="text-xs font-semibold text-[#F8FAFC]">
                Payment Rail Spread Matrix ({displayFiatLabel}/USDT)
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                    <th className="py-2.5 px-4 font-medium">Payment Rail</th>
                    <th className="py-2.5 px-3 font-medium text-right">Active Ads</th>
                    <th className="py-2.5 px-3 font-medium text-right">Depth (USDT)</th>
                    <th className="py-2.5 px-3 font-medium text-right">Best Buy</th>
                    <th className="py-2.5 px-3 font-medium text-right">Best Sell</th>
                    <th className="py-2.5 px-3 font-medium text-right">Gross Spread</th>
                    <th className="py-2.5 px-3 font-medium text-right">Est. / 1,000 USDT</th>
                    <th className="py-2.5 px-4 font-medium text-right">Avg Release</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                  {liquidityStats.rails.map((r) => (
                    <tr key={r.rail} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-4 font-sans font-medium text-[#F8FAFC]">{r.rail}</td>
                      <td className="py-2.5 px-3 text-right text-[#CBD5E1]">{r.ads}</td>
                      <td className="py-2.5 px-3 text-right text-[#EAECEF]">{r.usdt.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right text-[#0ECB81]">
                        {r.bestBuy !== null ? formatFiat(r.bestBuy, fiat) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                        {r.bestSell !== null ? formatFiat(r.bestSell, fiat) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {r.spread !== null && r.spreadPct !== null ? (
                          <span className={r.spread >= 0 ? 'text-[#F0B90B] font-medium' : 'text-[#F6465D]'}>
                            {r.spreadPct.toFixed(2)}% ({r.spread.toFixed(priceDec)})
                          </span>
                        ) : (
                          <span className="text-[#6E7785]">One-sided</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {r.spread !== null ? (
                          <span className={r.spread >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                            {r.spread >= 0 ? '+' : ''}
                            {formatFiat(r.spread * 1000, fiat)}
                          </span>
                        ) : (
                          <span className="text-[#6E7785]">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right text-[#848E9C]">~{r.avgRelease.toFixed(1)}m</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 4: TRANSACTION MAINTENANCE ================= */}
      {activeTab === 'maintenance' && (
        <div className="p-4 sm:p-5 space-y-5">
          {/* Operational Health KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Locked in Escrow</div>
              <div className="text-sm font-semibold text-[#F8FAFC] mt-1">
                {hideBalances ? '••••••' : `${orderStats.escrowUsdt.toLocaleString()} USDT`}
              </div>
              <div className="text-[10px] text-[#6E7785]">
                {orderStats.pending + orderStats.ready + orderStats.disputed} open orders
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Awaiting Payment</div>
              <div className="text-sm font-semibold text-[#F0B90B] mt-1">{orderStats.pending}</div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Ready to Release</div>
              <div className="text-sm font-semibold text-[#38BDF8] mt-1">{orderStats.ready}</div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Disputes</div>
              <div
                className={`text-sm font-semibold mt-1 ${
                  orderStats.disputed > 0 ? 'text-[#F6465D]' : 'text-[#0ECB81]'
                }`}
              >
                {orderStats.disputed}
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Settled Spread PnL</div>
              <div
                className={`text-sm font-semibold mt-1 ${
                  orderStats.settledSpreadUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {orderStats.settledSpreadUsdt >= 0 ? '+' : ''}${orderStats.settledSpreadUsdt.toFixed(2)}
              </div>
              <div className="text-[10px] text-[#6E7785]">
                {formatFiat(orderStats.settledSpreadUsdt * refRate, fiat)}
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-sans text-[11px] text-[#848E9C]">Completion Rate</div>
              <div className="text-sm font-semibold text-[#0ECB81] mt-1">
                {orderStats.completionRate.toFixed(1)}%
              </div>
              <div className="text-[10px] text-[#6E7785]">{orderStats.completedCount} completed</div>
            </div>
          </div>

          {/* Filter & Export Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 overflow-x-auto p-0.5 rounded-md bg-[#06070A] border border-white/[0.07]">
              {(
                [
                  { id: 'ALL', label: `All (${p2pOrders.length})` },
                  { id: 'PENDING_PAYMENT', label: `Pending (${orderStats.pending})` },
                  { id: 'ESCROW_RELEASE', label: `Release (${orderStats.ready})` },
                  { id: 'DISPUTED', label: `Disputed (${orderStats.disputed})` },
                  { id: 'COMPLETED', label: `Completed (${orderStats.completedCount})` },
                  { id: 'CANCELLED', label: 'Cancelled' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setOrderStatusFilter(f.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap cursor-pointer transition-colors ${
                    orderStatusFilter === f.id
                      ? 'bg-[#143D2B] text-[#D1FAE5]'
                      : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-48">
                <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Order ID, ref, merchant..."
                  className="w-full rounded-md border border-white/[0.08] bg-[#06070A] pl-8 pr-2.5 py-1.5 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#0ECB81] focus:outline-none"
                />
              </div>
              <select
                value={orderRailFilter}
                onChange={(e) => setOrderRailFilter(e.target.value)}
                aria-label="Filter transactions by payment rail"
                className="rounded-md border border-white/[0.08] bg-[#06070A] px-2.5 py-1.5 text-xs text-[#EAECEF] cursor-pointer"
              >
                {orderRails.map((rail) => (
                  <option key={rail} value={rail} className="bg-[#0B0E13]">
                    {rail === 'All' ? 'All Rails' : rail}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleExportOrdersCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] hover:bg-white/[0.05] text-xs text-[#CBD5E1] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
          </div>

          {/* Orders Queue + Live Inspector Console */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            <div className="xl:col-span-8 border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
              {filteredOrders.length === 0 ? (
                <div className="py-12 text-center text-sm text-[#848E9C]">
                  No P2P transactions match your current filter.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                        <th className="py-2.5 px-4 font-medium">Order / Ref</th>
                        <th className="py-2.5 px-3 font-medium">Counterparty / Rail</th>
                        <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                        <th className="py-2.5 px-3 font-medium text-right">Spread PnL</th>
                        <th className="py-2.5 px-3 font-medium">Status / Timer</th>
                        <th className="py-2.5 px-4 font-medium text-right">Quick Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                      {filteredOrders.map((ord) => {
                        const meta = statusMeta(ord.status);
                        const isSel = selectedOrder?.id === ord.id;
                        const isActiveTimer =
                          ord.status === 'PENDING_PAYMENT' || ord.status === 'ESCROW_RELEASE';
                        return (
                          <tr
                            key={ord.id}
                            onClick={() => setSelectedOrderId(ord.id)}
                            className={`cursor-pointer transition-colors ${
                              isSel ? 'bg-[#143D2B]/35' : 'hover:bg-white/[0.025]'
                            }`}
                          >
                            <td className="py-3 px-4">
                              <div className="font-semibold text-[#F8FAFC]">{ord.id}</div>
                              <div className="text-[10px] text-[#6E7785]">
                                {ord.paymentRef ? `Ref ${ord.paymentRef}` : formatDateTime(ord.createdAt)}
                              </div>
                            </td>
                            <td className="py-3 px-3 font-sans">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={
                                    ord.side === 'BUY'
                                      ? 'text-[#0ECB81] font-semibold'
                                      : 'text-[#F6465D] font-semibold'
                                  }
                                >
                                  {ord.side}
                                </span>
                                <span className="text-[#EAECEF]">{ord.merchant}</span>
                              </div>
                              <div className="text-[10px] text-[#848E9C]">{ord.paymentMethod}</div>
                            </td>
                            <td className="py-3 px-3 text-right">
                              <div className="text-[#EAECEF]">{formatFiat(ord.fiatAmount, ord.fiat)}</div>
                              <div className="text-[10px] text-[#848E9C]">
                                {ord.cryptoAmount.toLocaleString()} {ord.asset} @{' '}
                                {ord.price.toFixed(ord.fiat === 'USD' || ord.fiat === 'EUR' ? 3 : 2)}
                              </div>
                            </td>
                            <td
                              className={`py-3 px-3 text-right font-medium ${
                                ord.spreadProfitUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                              }`}
                            >
                              {ord.spreadProfitUsdt >= 0 ? '+' : ''}${ord.spreadProfitUsdt.toFixed(2)}
                            </td>
                            <td className="py-3 px-3 font-sans">
                              <div className={`text-[11px] font-medium ${meta.color}`}>{meta.label}</div>
                              {isActiveTimer && ord.expiresAt && (
                                <div className="text-[10px] font-mono text-[#9DA7B5] flex items-center gap-1 mt-0.5">
                                  <Clock className="w-2.5 h-2.5" />
                                  <span>{formatCountdown(ord.expiresAt, nowMs)}</span>
                                </div>
                              )}
                            </td>
                            <td
                              className="py-3 px-4 text-right font-sans whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {ord.status === 'PENDING_PAYMENT' && (
                                <button
                                  type="button"
                                  onClick={() => markP2POrderPaid(ord.id)}
                                  className="px-2.5 py-1 text-[11px] font-medium rounded bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] cursor-pointer"
                                >
                                  Mark Paid
                                </button>
                              )}
                              {ord.status === 'ESCROW_RELEASE' && (
                                <button
                                  type="button"
                                  onClick={() => completeP2POrder(ord.id)}
                                  className="px-2.5 py-1 text-[11px] font-medium rounded bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A] cursor-pointer"
                                >
                                  Release
                                </button>
                              )}
                              {ord.status === 'DISPUTED' && (
                                <button
                                  type="button"
                                  onClick={() => setSelectedOrderId(ord.id)}
                                  className="px-2.5 py-1 text-[11px] font-medium rounded bg-[#F6465D]/15 text-[#F6465D] hover:bg-[#F6465D]/25 cursor-pointer"
                                >
                                  Review
                                </button>
                              )}
                              {(ord.status === 'COMPLETED' || ord.status === 'CANCELLED') && (
                                <span className="text-[11px] text-[#6E7785]">Inspect</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Maintenance & Verification Inspector Panel */}
            <div className="xl:col-span-4 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-4">
              {selectedOrder ? (
                <>
                  <div className="flex items-start justify-between gap-2 pb-3 border-b border-white/[0.07]">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-[#F8FAFC]">
                          {selectedOrder.id}
                        </span>
                        <span
                          className={`text-xs font-medium ${statusMeta(selectedOrder.status).color}`}
                        >
                          {statusMeta(selectedOrder.status).label}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#848E9C] mt-0.5">
                        {selectedOrder.side} {selectedOrder.cryptoAmount.toLocaleString()} {selectedOrder.asset} · {selectedOrder.merchant}
                      </div>
                    </div>
                    {(selectedOrder.status === 'PENDING_PAYMENT' ||
                      selectedOrder.status === 'ESCROW_RELEASE') &&
                      selectedOrder.expiresAt && (
                        <div className="text-right font-mono tabular-nums">
                          <div className="text-[10px] font-sans text-[#6E7785]">Window</div>
                          <div className="text-xs font-semibold text-[#F0B90B]">
                            {formatCountdown(selectedOrder.expiresAt, nowMs)}
                          </div>
                        </div>
                      )}
                  </div>

                  {/* 3-Step Lifecycle Bar */}
                  {selectedOrder.status !== 'CANCELLED' && (
                    <div className="grid grid-cols-3 gap-1.5 text-center text-[10px]">
                      {[
                        { step: 1, label: '1. Created' },
                        { step: 2, label: '2. Fiat Paid' },
                        { step: 3, label: '3. Released' },
                      ].map((s) => {
                        const cur = statusMeta(selectedOrder.status).step;
                        const done = cur >= s.step;
                        return (
                          <div key={s.step} className="space-y-1">
                            <div
                              className={`h-1 rounded-sm ${
                                done
                                  ? selectedOrder.status === 'DISPUTED' && s.step === 2
                                    ? 'bg-[#F6465D]'
                                    : 'bg-[#0ECB81]'
                                  : 'bg-white/[0.08]'
                              }`}
                            />
                            <span className={done ? 'text-[#EAECEF]' : 'text-[#6E7785]'}>{s.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Dispute Alert Banner */}
                  {selectedOrder.status === 'DISPUTED' && selectedOrder.disputeReason && (
                    <div className="rounded-md border border-[#F6465D]/35 bg-[#F6465D]/10 p-3 text-xs space-y-1">
                      <div className="flex items-center gap-1.5 font-semibold text-[#F6465D]">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Active Appeal Reason</span>
                      </div>
                      <p className="text-[11px] text-[#FCA5A5] leading-relaxed">
                        {selectedOrder.disputeReason}
                      </p>
                    </div>
                  )}

                  {/* Order Facts */}
                  <div className="space-y-1.5 text-[11px] font-mono tabular-nums">
                    <div className="flex justify-between text-[#848E9C]">
                      <span className="font-sans">Fiat Settlement</span>
                      <span className="text-[#F8FAFC] font-medium">
                        {formatFiat(selectedOrder.fiatAmount, selectedOrder.fiat)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#848E9C]">
                      <span className="font-sans">Execution Rate</span>
                      <span className="text-[#EAECEF]">
                        {formatFiat(selectedOrder.price, selectedOrder.fiat)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#848E9C]">
                      <span className="font-sans">Payment Rail</span>
                      <span className="font-sans text-[#CBD5E1]">{selectedOrder.paymentMethod}</span>
                    </div>
                    <div className="flex justify-between text-[#848E9C]">
                      <span className="font-sans">Est. Spread PnL</span>
                      <span
                        className={
                          selectedOrder.spreadProfitUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }
                      >
                        {selectedOrder.spreadProfitUsdt >= 0 ? '+' : ''}$
                        {selectedOrder.spreadProfitUsdt.toFixed(2)} USDT
                      </span>
                    </div>
                    <div className="flex justify-between text-[#848E9C]">
                      <span className="font-sans">Created</span>
                      <span className="text-[#CBD5E1]">{formatDateTime(selectedOrder.createdAt)}</span>
                    </div>
                    {selectedOrder.settledAt && (
                      <div className="flex justify-between text-[#848E9C]">
                        <span className="font-sans">
                          {selectedOrder.status === 'COMPLETED' ? 'Released' : 'Cancelled'}
                        </span>
                        <span className="text-[#CBD5E1]">{formatDateTime(selectedOrder.settledAt)}</span>
                      </div>
                    )}
                  </div>

                  {/* Receipt Reference & Desk Maintenance Note */}
                  <div className="pt-3 border-t border-white/[0.07] space-y-2.5 text-xs">
                    <div>
                      <label className="block text-[10px] text-[#848E9C] mb-1">
                        M-Pesa / Bank Receipt Code
                      </label>
                      <input
                        type="text"
                        value={refDraft}
                        onChange={(e) => setRefDraft(e.target.value.toUpperCase())}
                        placeholder="e.g. SLK48X92MP"
                        className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-xs font-mono text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#0ECB81] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#848E9C] mb-1">
                        Desk Verification Note
                      </label>
                      <textarea
                        rows={2}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder="KYC name match, bank slip verified..."
                        className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#0ECB81] focus:outline-none resize-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updateP2POrderDetails(selectedOrder.id, {
                          paymentRef: refDraft,
                          counterpartyNote: noteDraft,
                        })
                      }
                      className="w-full py-1.5 rounded-md border border-white/[0.12] hover:bg-white/[0.06] text-[11px] font-medium text-[#EAECEF] cursor-pointer"
                    >
                      Save Verification Details
                    </button>
                  </div>

                  {/* Stage Action Controls */}
                  {selectedOrder.status === 'PENDING_PAYMENT' && (
                    <div className="pt-3 border-t border-white/[0.07] space-y-2">
                      <button
                        type="button"
                        onClick={() => markP2POrderPaid(selectedOrder.id, refDraft)}
                        className="w-full py-2 rounded-md bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer"
                      >
                        Mark Fiat Paid &amp; Move to Escrow
                      </button>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setDisputeOpen((v) => !v)}
                          className="py-1.5 rounded-md border border-[#F6465D]/35 text-[#F6465D] hover:bg-[#F6465D]/10 text-[11px] font-medium cursor-pointer"
                        >
                          Flag Dispute
                        </button>
                        <button
                          type="button"
                          onClick={() => cancelP2POrder(selectedOrder.id)}
                          className="py-1.5 rounded-md border border-white/[0.1] text-[#CBD5E1] hover:bg-white/[0.06] text-[11px] cursor-pointer"
                        >
                          Cancel Order
                        </button>
                      </div>
                    </div>
                  )}

                  {selectedOrder.status === 'ESCROW_RELEASE' && (
                    <div className="pt-3 border-t border-white/[0.07] space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (refDraft !== (selectedOrder.paymentRef ?? '')) {
                            updateP2POrderDetails(selectedOrder.id, { paymentRef: refDraft });
                          }
                          completeP2POrder(selectedOrder.id);
                        }}
                        className="w-full py-2 rounded-md bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Verify &amp; Release USDT
                      </button>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setDisputeOpen((v) => !v)}
                          className="py-1.5 rounded-md border border-[#F6465D]/35 text-[#F6465D] hover:bg-[#F6465D]/10 text-[11px] font-medium cursor-pointer"
                        >
                          Flag Dispute
                        </button>
                        <button
                          type="button"
                          onClick={() => cancelP2POrder(selectedOrder.id)}
                          className="py-1.5 rounded-md border border-white/[0.1] text-[#CBD5E1] hover:bg-white/[0.06] text-[11px] cursor-pointer"
                        >
                          Cancel &amp; Refund
                        </button>
                      </div>
                    </div>
                  )}

                  {disputeOpen &&
                    (selectedOrder.status === 'PENDING_PAYMENT' ||
                      selectedOrder.status === 'ESCROW_RELEASE') && (
                      <div className="rounded-md border border-[#F6465D]/35 bg-[#0B0E13] p-2.5 space-y-2">
                        <input
                          type="text"
                          value={disputeDraft}
                          onChange={(e) => setDisputeDraft(e.target.value)}
                          placeholder="Reason (e.g. third-party M-Pesa sender)"
                          className="w-full rounded border border-white/[0.1] bg-[#06070A] px-2.5 py-1.5 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#F6465D] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            flagP2POrderDispute(selectedOrder.id, disputeDraft);
                            setDisputeOpen(false);
                          }}
                          className="w-full py-1.5 rounded bg-[#F6465D] hover:bg-[#FF586E] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Confirm Lock in Dispute
                        </button>
                      </div>
                    )}

                  {selectedOrder.status === 'DISPUTED' && (
                    <div className="pt-3 border-t border-white/[0.07] grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => completeP2POrder(selectedOrder.id)}
                        className="py-2 rounded-md bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                      >
                        Resolve: Release
                      </button>
                      <button
                        type="button"
                        onClick={() => cancelP2POrder(selectedOrder.id)}
                        className="py-2 rounded-md border border-[#F6465D]/40 bg-[#F6465D]/15 hover:bg-[#F6465D]/25 text-[#F6465D] text-[11px] font-semibold cursor-pointer"
                      >
                        Resolve: Refund
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div className="py-10 text-center text-xs text-[#6E7785]">
                  Select a P2P order to verify receipts, notes, and escrow status.
                </div>
              )}
            </div>
          </div>

          {/* Tracked Advertisers & Quote Drift Monitor */}
          <div className="border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <h3 className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                  <Star className="w-3.5 h-3.5 text-[#F0B90B] fill-[#F0B90B]" />
                  <span>Tracked Advertisers &amp; Quote Drift ({trackedAdvertisers.length})</span>
                </h3>
                <p className="text-[11px] text-[#6E7785]">
                  Monitor competitor quote drift against captured baseline rates and review past order history
                </p>
              </div>
              {untrackedMerchants.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <select
                    value={trackCandidate}
                    onChange={(e) => setTrackCandidate(e.target.value)}
                    aria-label="Select advertiser to track"
                    className="rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-xs text-[#EAECEF]"
                  >
                    <option value="" className="bg-[#0B0E13]">
                      + Track active merchant...
                    </option>
                    {untrackedMerchants.map((name) => (
                      <option key={name} value={name} className="bg-[#0B0E13]">
                        {name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!trackCandidate}
                    onClick={() => {
                      if (!trackCandidate) return;
                      onToggleTrackAdvertiser(trackCandidate);
                      setTrackCandidate('');
                    }}
                    className="px-2.5 py-1.5 rounded-md bg-[#143D2B] hover:bg-[#1B513A] text-[#D1FAE5] text-xs font-medium cursor-pointer disabled:opacity-40"
                  >
                    Add
                  </button>
                </div>
              )}
            </div>

            {trackedAdvertisers.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#6E7785]">
                No advertisers tracked yet. Tap the star beside any merchant in the marketplace or pick one above.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                      <th className="py-2.5 px-4 font-medium">Merchant</th>
                      <th className="py-2.5 px-3 font-medium text-right">Live Buy / Drift</th>
                      <th className="py-2.5 px-3 font-medium text-right">Live Sell / Drift</th>
                      <th className="py-2.5 px-3 font-medium text-right">Active Depth</th>
                      <th className="py-2.5 px-3 font-medium text-right">Orders Together</th>
                      <th className="py-2.5 px-3 font-medium min-w-[180px]">Tag &amp; Desk Note</th>
                      <th className="py-2.5 px-4 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                    {trackedAdvertisers.map((item) => {
                      const live = advertiserMonitor.find((m) => m.merchant === item.merchant);
                      const buyDrift =
                        live?.bestBuy !== null &&
                        live?.bestBuy !== undefined &&
                        item.baselineBuy !== null
                          ? live.bestBuy - item.baselineBuy
                          : null;
                      const sellDrift =
                        live?.bestSell !== null &&
                        live?.bestSell !== undefined &&
                        item.baselineSell !== null
                          ? live.bestSell - item.baselineSell
                          : null;
                      const history = p2pOrders.filter((o) => o.merchant === item.merchant);
                      const completedHist = history.filter((o) => o.status === 'COMPLETED');
                      const histUsdt = completedHist.reduce((s, o) => s + o.cryptoAmount, 0);
                      return (
                        <tr key={item.merchant} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 px-4 font-sans">
                            <div className="flex items-center gap-1.5 font-medium text-[#F8FAFC]">
                              <span>{item.merchant}</span>
                              {live?.verified && <BadgeCheck className="w-3.5 h-3.5 text-[#F0B90B]" />}
                            </div>
                            <div className="text-[10px] text-[#6E7785] font-mono">
                              {live ? `${live.adCount} live ad${live.adCount === 1 ? '' : 's'}` : 'Offline in ' + displayFiatLabel}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="text-[#0ECB81]">
                              {live?.bestBuy !== null && live?.bestBuy !== undefined
                                ? formatFiat(live.bestBuy, fiat)
                                : '—'}
                            </div>
                            {buyDrift !== null && (
                              <div
                                className={`text-[10px] ${
                                  buyDrift <= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                                }`}
                              >
                                {buyDrift >= 0 ? '+' : ''}
                                {buyDrift.toFixed(priceDec)} vs base
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="text-[#F8FAFC]">
                              {live?.bestSell !== null && live?.bestSell !== undefined
                                ? formatFiat(live.bestSell, fiat)
                                : '—'}
                            </div>
                            {sellDrift !== null && (
                              <div
                                className={`text-[10px] ${
                                  sellDrift >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                                }`}
                              >
                                {sellDrift >= 0 ? '+' : ''}
                                {sellDrift.toFixed(priceDec)} vs base
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                            {live
                              ? `${live.totalUsdt.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT`
                              : '0 USDT'}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="text-[#CBD5E1]">{completedHist.length} / {history.length}</div>
                            <div className="text-[10px] text-[#6E7785]">
                              {histUsdt.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-sans">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={item.tag ?? ''}
                                onChange={(e) =>
                                  onUpdateTrackedAdvertiser(item.merchant, { tag: e.target.value })
                                }
                                placeholder="Tag"
                                className="w-20 rounded border border-white/[0.08] bg-[#0B0E13] px-1.5 py-1 text-[11px] text-[#F0B90B] placeholder:text-[#4B5563] focus:border-[#0ECB81] focus:outline-none"
                              />
                              <input
                                type="text"
                                value={item.note ?? ''}
                                onChange={(e) =>
                                  onUpdateTrackedAdvertiser(item.merchant, { note: e.target.value })
                                }
                                placeholder="Desk note..."
                                className="flex-1 min-w-[110px] rounded border border-white/[0.08] bg-[#0B0E13] px-2 py-1 text-[11px] text-[#CBD5E1] placeholder:text-[#4B5563] focus:border-[#0ECB81] focus:outline-none"
                              />
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right font-sans">
                            <button
                              type="button"
                              onClick={() => onToggleTrackAdvertiser(item.merchant)}
                              className="px-2 py-1 rounded text-[11px] text-[#848E9C] hover:text-[#F6465D] hover:bg-[#F6465D]/10 cursor-pointer"
                            >
                              Untrack
                            </button>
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
      )}

      {/* ================= TAB 5: UNIFIED TRANSACTION LEDGER & M-PESA RECORD ================= */}
      {activeTab === 'mpesa' && (
        <div className="p-4 sm:p-5 space-y-5">
          <UnifiedP2PLedgerSection
            orders={p2pOrders}
            mpesaRecords={mpesaRecords}
            liveKesRate={fiat === 'KES' ? refRate : FIAT_REFERENCE_RATES.KES.rate}
            hideBalances={hideBalances}
          />
          <MpesaLedgerPanel
            store={store}
            records={mpesaRecords}
            onChangeRecords={onChangeMpesaRecords}
          />
        </div>
      )}

      {/* ================= TAB 6: P2P PERFORMANCE REPORTS ================= */}
      {activeTab === 'reports' && (
        <div className="p-4 sm:p-5">
          <P2PPerformanceReport store={store} fiat={fiat} mpesaRecords={mpesaRecords} />
        </div>
      )}
    </section>
  );
};
