import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Flag,
  Megaphone,
  Plus,
  Search,
  Trash2,
  TrendingUp,
  Wallet,
  X,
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
import { AISignal, DisplayCurrency, FiatCurrency, ModuleId, P2PAd, TradeCategory } from '../../types/trading';
import { TradingStore, calcFuturesPnl } from '../../store/useTradingStore';
import {
  FIAT_REFERENCE_RATES,
  KES_PER_USDT,
  downloadCsv,
  formatDateTime,
  formatFiat,
  formatMoney,
  formatPct,
  formatPrice,
  getFiatMeta,
  safeIsoDate,
} from '../../utils/format';

export type Level2Stage = 'ads' | 'orders' | 'balance' | 'pnl' | 'record';

interface Level2PipelineProps {
  store: TradingStore;
  activeStage: Level2Stage;
  onStageChange: (stage: Level2Stage) => void;
  queuedSignals: AISignal[];
  onToggleQueueSignal: (sigId: string) => void;
  onClearQueue: () => void;
  riskPct: number;
  onRiskPctChange: (pct: number) => void;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
  onGoToLevel1Scanner: () => void;
  onGoToLevel3: () => void;
}

const RISK_PRESETS = [0.5, 1, 1.5, 2, 3];
const FIAT_LIST: FiatCurrency[] = ['KES', 'USD', 'NGN', 'EUR', 'UGX'];
const PAYMENT_RAILS_BY_FIAT: Record<FiatCurrency, string[]> = {
  KES: ['M-Pesa', 'Equity Bank', 'KCB Bank', 'Pesalink', 'NCBA Bank', 'Airtel Money'],
  USD: ['Bank Transfer', 'Wise', 'Zelle', 'Revolut', 'AirTM'],
  NGN: ['Bank Transfer', 'OPay', 'PalmPay', 'Kuda Bank'],
  EUR: ['SEPA Instant', 'Revolut', 'Wise', 'N26'],
  UGX: ['MTN MoMo', 'Airtel Money', 'Stanbic Bank', 'Centenary Bank'],
};

function formatCountdown(expiresAt: number | undefined, nowMs: number): string {
  if (!expiresAt || !Number.isFinite(expiresAt)) return '—';
  const diffSec = Math.floor((expiresAt - nowMs) / 1000);
  if (diffSec <= 0) return 'Expired';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const Level2Pipeline: React.FC<Level2PipelineProps> = ({
  store,
  activeStage,
  onStageChange,
  queuedSignals,
  onToggleQueueSignal,
  onClearQueue,
  riskPct,
  onRiskPctChange,
  onJumpToModule,
  onGoToLevel1Scanner,
  onGoToLevel3,
}) => {
  const {
    cryptoMap,
    stockMap,
    cashUsdt,
    futuresPositions,
    spotHoldings,
    stockHoldings,
    p2pAds,
    p2pOrders,
    tradeHistory,
    perfSeries,
    metrics,
    riskSettings,
    displayCurrency,
    setDisplayCurrency,
    hideBalances,
    setHideBalances,
    openFuturesPosition,
    closeFuturesPosition,
    closeMultipleFutures,
    updatePositionTpSl,
    executeSpotOrder,
    executeStockOrder,
    publishP2PAd,
    updateMyAd,
    deleteMyAd,
    toggleMyAdActive,
    markP2POrderPaid,
    completeP2POrder,
    cancelP2POrder,
    flagP2POrderDispute,
    updateP2POrderDetails,
    transferFunds,
  } = store;

  // Live 1s countdown clock when viewing Orders stage
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (activeStage !== 'orders') return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeStage]);

  // ================= STAGE 2.1: MANAGE P2P ADS STATE =================
  const [adFiatFilter, setAdFiatFilter] = useState<'ALL' | FiatCurrency>('ALL');
  const [adSideFilter, setAdSideFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [showNewAdForm, setShowNewAdForm] = useState(false);
  const [newSide, setNewSide] = useState<'BUY' | 'SELL'>('SELL');
  const [newAsset, setNewAsset] = useState<'USDT' | 'BTC' | 'ETH' | 'BNB'>('USDT');
  const [newFiat, setNewFiat] = useState<FiatCurrency>('KES');
  const [newPricing, setNewPricing] = useState<'FIXED' | 'FLOATING'>('FIXED');
  const [newPrice, setNewPrice] = useState<string>('130.15');
  const [newAvailable, setNewAvailable] = useState<string>('3500');
  const [newMinLimit, setNewMinLimit] = useState<string>('5000');
  const [newMaxLimit, setNewMaxLimit] = useState<string>('250000');
  const [newWindowMin, setNewWindowMin] = useState<number>(15);
  const [newRails, setNewRails] = useState<string[]>(['M-Pesa', 'Equity Bank']);
  const [newTerms, setNewTerms] = useState<string>('Fast release after M-Pesa confirmation. Name must match Binance KYC.');

  const [editingAdId, setEditingAdId] = useState<string | null>(null);
  const [editPrice, setEditPrice] = useState('');
  const [editAvail, setEditAvail] = useState('');
  const [editMin, setEditMin] = useState('');
  const [editMax, setEditMax] = useState('');
  const [confirmDeleteAdId, setConfirmDeleteAdId] = useState<string | null>(null);

  // ================= STAGE 2.2: ORDERS STATE =================
  const [orderSubTab, setOrderSubTab] = useState<'ALL' | 'P2P' | 'FUTURES' | 'QUEUE'>('ALL');
  const [p2pStatusFilter, setP2pStatusFilter] = useState<'ACTIVE' | 'ALL' | 'COMPLETED' | 'CANCELLED'>('ACTIVE');
  const [receiptDrafts, setReceiptDrafts] = useState<Record<string, string>>({});
  const [disputeOrderId, setDisputeOrderId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [editingTpSlId, setEditingTpSlId] = useState<string | null>(null);
  const [tpDraft, setTpDraft] = useState('');
  const [slDraft, setSlDraft] = useState('');
  const [confirmFlattenMode, setConfirmFlattenMode] = useState<'losers' | 'all' | null>(null);

  // ================= STAGE 2.3: BALANCE STATE =================
  const [holdingFilter, setHoldingFilter] = useState<'ALL' | 'SPOT' | 'STOCKS'>('ALL');
  const [transferType, setTransferType] = useState<'DEPOSIT' | 'WITHDRAW'>('DEPOSIT');
  const [transferAmount, setTransferAmount] = useState('1000');
  const [transferNote, setTransferNote] = useState('');

  // ================= STAGE 2.4: PNL STATE =================
  const [pnlCurveMode, setPnlCurveMode] = useState<'netPnl' | 'realized' | 'equity'>('netPnl');

  // ================= STAGE 2.5: TRADING RECORD STATE =================
  const [recCategory, setRecCategory] = useState<'ALL' | TradeCategory>('ALL');
  const [recOutcome, setRecOutcome] = useState<'ALL' | 'WIN' | 'LOSS' | 'NEUTRAL'>('ALL');
  const [recWindow, setRecWindow] = useState<'ALL' | 'TODAY'>('ALL');
  const [recSort, setRecSort] = useState<'NEWEST' | 'PNL_HIGH' | 'PNL_LOW' | 'NOTIONAL'>('NEWEST');
  const [recSearch, setRecSearch] = useState('');
  const [expandedTradeId, setExpandedTradeId] = useState<string | null>(null);

  // ================= DERIVED COMPUTATIONS =================
  const myAds = useMemo(() => p2pAds.filter((a) => a.isMine), [p2pAds]);
  const filteredMyAds = useMemo(
    () =>
      myAds.filter((a) => {
        if (adFiatFilter !== 'ALL' && a.fiat !== adFiatFilter) return false;
        if (adSideFilter !== 'ALL' && a.side !== adSideFilter) return false;
        return true;
      }),
    [myAds, adFiatFilter, adSideFilter]
  );

  const getAdRank = (ad: P2PAd): number => {
    const peers = p2pAds
      .filter((p) => p.fiat === ad.fiat && p.asset === ad.asset && p.side === ad.side && p.active !== false)
      .sort((a, b) => (ad.side === 'BUY' ? a.price - b.price : b.price - a.price));
    const idx = peers.findIndex((p) => p.id === ad.id);
    return idx === -1 ? peers.length + 1 : idx + 1;
  };

  const getBestPeerQuote = (fiat: FiatCurrency, side: 'BUY' | 'SELL', asset: P2PAd['asset'] = 'USDT', excludeId?: string) => {
    const peers = p2pAds.filter(
      (p) => p.fiat === fiat && p.asset === asset && p.side === side && p.active !== false && p.id !== excludeId
    );
    const ref = getFiatMeta(fiat).rate;
    if (peers.length === 0) return side === 'SELL' ? ref * 1.005 : ref * 0.998;
    return side === 'BUY' ? Math.min(...peers.map((p) => p.price)) : Math.max(...peers.map((p) => p.price));
  };

  const adsKpi = useMemo(() => {
    const online = myAds.filter((a) => a.active !== false);
    const totalDepth = online.reduce((sum, a) => sum + (Number.isFinite(a.available) ? a.available : 0), 0);
    const avgMargin =
      online.length > 0
        ? online.reduce((sum, a) => {
            const ref = getFiatMeta(a.fiat).rate;
            return sum + (ref > 0 ? ((a.price - ref) / ref) * 100 : 0);
          }, 0) / online.length
        : 0;
    const top1Count = online.filter((a) => getAdRank(a) === 1).length;
    const kesBuys = p2pAds.filter((a) => a.fiat === 'KES' && a.side === 'BUY' && a.active !== false);
    const kesSells = p2pAds.filter((a) => a.fiat === 'KES' && a.side === 'SELL' && a.active !== false);
    const bestKesBuy = kesBuys.length ? Math.min(...kesBuys.map((a) => a.price)) : FIAT_REFERENCE_RATES.KES.rate;
    const bestKesSell = kesSells.length ? Math.max(...kesSells.map((a) => a.price)) : FIAT_REFERENCE_RATES.KES.rate;
    const kesSpreadPct = bestKesBuy > 0 ? ((bestKesSell - bestKesBuy) / bestKesBuy) * 100 : 0;
    return {
      total: myAds.length,
      online: online.length,
      totalDepth,
      avgMargin,
      top1Count,
      bestKesBuy,
      bestKesSell,
      kesSpreadPct,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myAds, p2pAds]);

  const benchmarkFiat: FiatCurrency = adFiatFilter === 'ALL' ? 'KES' : adFiatFilter;
  const benchmarkBook = useMemo(() => {
    const active = p2pAds.filter((a) => a.fiat === benchmarkFiat && a.asset === 'USDT' && a.active !== false);
    return {
      buys: active.filter((a) => a.side === 'BUY').sort((a, b) => a.price - b.price).slice(0, 3),
      sells: active.filter((a) => a.side === 'SELL').sort((a, b) => b.price - a.price).slice(0, 3),
    };
  }, [p2pAds, benchmarkFiat]);

  // Orders calculations
  const activeP2pOrders = useMemo(
    () =>
      p2pOrders.filter(
        (o) => o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_RELEASE' || o.status === 'DISPUTED'
      ),
    [p2pOrders]
  );
  const disputedP2pCount = useMemo(
    () => p2pOrders.filter((o) => o.status === 'DISPUTED').length,
    [p2pOrders]
  );
  const visibleP2pOrders = useMemo(() => {
    if (p2pStatusFilter === 'ALL') return p2pOrders;
    if (p2pStatusFilter === 'ACTIVE') return activeP2pOrders;
    return p2pOrders.filter((o) => o.status === p2pStatusFilter);
  }, [p2pOrders, activeP2pOrders, p2pStatusFilter]);

  const futuresRows = useMemo(() => {
    return futuresPositions.map((pos) => {
      const pair = cryptoMap.get(pos.symbol);
      const mark = pair?.price ?? pos.entryPrice;
      const decimals = pair?.decimals ?? 2;
      const { pnl, roePct } = calcFuturesPnl(pos, mark);
      const liqDistPct =
        mark > 0
          ? pos.side === 'LONG'
            ? Math.max(0, ((mark - pos.liquidationPrice) / mark) * 100)
            : Math.max(0, ((pos.liquidationPrice - mark) / mark) * 100)
          : 0;
      return { pos, mark, decimals, pnl, roePct, liqDistPct };
    });
  }, [futuresPositions, cryptoMap]);

  const totalFuturesNotional = useMemo(
    () => futuresPositions.reduce((s, p) => s + p.notional, 0),
    [futuresPositions]
  );

  const riskBudgetUsdt = useMemo(
    () => Math.max(10, (metrics.totalEquity * riskPct) / 100),
    [metrics.totalEquity, riskPct]
  );

  const computeSizing = (sig: AISignal) => {
    const entry = sig.currentPrice > 0 ? sig.currentPrice : sig.entryPrice;
    const stopDistPct =
      sig.stopLoss > 0 && entry > 0 ? Math.max(0.005, Math.abs(entry - sig.stopLoss) / entry) : 0.02;

    if (sig.market === 'FUTURES') {
      const lev = Math.min(sig.suggestedLeverage ?? 5, riskSettings.maxLeverage);
      const targetNotional = riskBudgetUsdt / stopDistPct;
      const maxMarginByCash = Math.max(0, cashUsdt * 0.25);
      const margin = Math.max(25, Math.min(maxMarginByCash, targetNotional / lev, 2500));
      return {
        leverage: lev,
        allocationUsdt: Number(margin.toFixed(2)),
        notionalUsdt: Number((margin * lev).toFixed(2)),
        stopDistPct: stopDistPct * 100,
      };
    }

    if (sig.market === 'SPOT' || sig.market === 'STOCKS') {
      const rawAlloc = riskBudgetUsdt / stopDistPct;
      const alloc = Math.max(25, Math.min(cashUsdt * 0.2, rawAlloc, 3500));
      return {
        leverage: 1,
        allocationUsdt: Number(alloc.toFixed(2)),
        notionalUsdt: Number(alloc.toFixed(2)),
        stopDistPct: stopDistPct * 100,
      };
    }

    const p2pAlloc = Math.min(1000, Math.max(100, Number((cashUsdt * 0.1).toFixed(2))));
    return { leverage: 1, allocationUsdt: p2pAlloc, notionalUsdt: p2pAlloc, stopDistPct: 0 };
  };

  const handleExecuteSignal = (sig: AISignal) => {
    const sizing = computeSizing(sig);
    if (sig.market === 'FUTURES') {
      const ok = openFuturesPosition({
        symbol: sig.symbol,
        side: sig.direction === 'SHORT' ? 'SHORT' : 'LONG',
        marginMode: 'ISOLATED',
        leverage: sizing.leverage,
        marginUsdt: sizing.allocationUsdt,
        takeProfit: sig.targetPrice,
        stopLoss: sig.stopLoss,
      });
      if (ok) onToggleQueueSignal(sig.id);
      return;
    }
    if (sig.market === 'SPOT') {
      const ok = executeSpotOrder({
        symbol: sig.symbol,
        side: 'BUY',
        usdtAmount: sizing.allocationUsdt,
        useBnbDiscount: true,
      });
      if (ok) onToggleQueueSignal(sig.id);
      return;
    }
    if (sig.market === 'STOCKS') {
      const live = stockMap.get(sig.symbol)?.price ?? sig.currentPrice;
      const shares = live > 0 ? sizing.allocationUsdt / live : 0;
      const ok = executeStockOrder({
        symbol: sig.symbol,
        side: 'BUY',
        shares: Number(shares.toFixed(4)),
      });
      if (ok) onToggleQueueSignal(sig.id);
      return;
    }
    onJumpToModule('p2p');
  };

  // Balance calculations
  const allocationBuckets = useMemo(() => {
    const futEquity = Math.max(0, metrics.futuresMargin + metrics.futuresUnrealized);
    const items = [
      { key: 'cash', label: 'Available Cash', value: Math.max(0, cashUsdt), color: '#F0B90B' },
      { key: 'spot', label: 'Spot Crypto', value: Math.max(0, metrics.spotValue), color: '#38BDF8' },
      { key: 'stocks', label: 'US Stocks & ETFs', value: Math.max(0, metrics.stockValue), color: '#F59E0B' },
      { key: 'futures', label: 'Futures Margin', value: futEquity, color: '#A855F7' },
      { key: 'p2p', label: 'P2P Escrow', value: Math.max(0, metrics.p2pEscrowValue), color: '#0ECB81' },
    ];
    const denom = Math.max(1, items.reduce((s, i) => s + i.value, 0));
    return items.map((i) => ({
      ...i,
      pct: Number(((i.value / denom) * 100).toFixed(1)),
    }));
  }, [cashUsdt, metrics]);

  const unifiedHoldings = useMemo(() => {
    const totalEq = Math.max(1, metrics.totalEquity);
    const spotRows = spotHoldings.map((h) => {
      const pair = cryptoMap.get(h.symbol);
      const price = pair?.price ?? h.avgEntry;
      const value = h.quantity * price;
      const cost = h.quantity * h.avgEntry;
      const pnl = value - cost;
      const pnlPct = cost > 0 ? (pnl / cost) * 100 : 0;
      return {
        kind: 'SPOT' as const,
        symbol: h.symbol,
        displaySymbol: h.base,
        name: h.name,
        quantity: h.quantity,
        avgEntry: h.avgEntry,
        price,
        decimals: pair?.decimals ?? 2,
        value,
        pnl,
        pnlPct,
        weightPct: (value / totalEq) * 100,
      };
    });
    const equityRows = stockHoldings.map((h) => {
      const stk = stockMap.get(h.symbol);
      const price = stk?.price ?? h.avgEntry;
      const fxToUsd = stk?.currency === 'KES' || stk?.exchange === 'NSE' ? 1 / KES_PER_USDT : 1;
      const value = h.quantity * price * fxToUsd;
      const cost = h.quantity * h.avgEntry * fxToUsd;
      const pnl = value - cost;
      const pnlPct = cost > 0 ? (pnl / cost) * 100 : 0;
      return {
        kind: 'STOCKS' as const,
        symbol: h.symbol,
        displaySymbol: h.symbol,
        name: h.name,
        quantity: h.quantity,
        avgEntry: h.avgEntry,
        price,
        decimals: 2,
        value,
        pnl,
        pnlPct,
        weightPct: (value / totalEq) * 100,
      };
    });
    return [...spotRows, ...equityRows]
      .filter((r) => holdingFilter === 'ALL' || r.kind === holdingFilter)
      .sort((a, b) => b.value - a.value);
  }, [spotHoldings, stockHoldings, cryptoMap, stockMap, metrics.totalEquity, holdingFilter]);

  // PnL calculations
  const currencyMult = displayCurrency === 'KES' ? KES_PER_USDT : 1;
  const pnlCurveData = useMemo(
    () =>
      perfSeries.map((pt) => ({
        label: pt.label,
        netPnl: Number((pt.netPnl * currencyMult).toFixed(displayCurrency === 'KES' ? 0 : 2)),
        realized: Number((pt.realizedCum * currencyMult).toFixed(displayCurrency === 'KES' ? 0 : 2)),
        equity: Number((pt.equity * currencyMult).toFixed(displayCurrency === 'KES' ? 0 : 2)),
      })),
    [perfSeries, currencyMult, displayCurrency]
  );

  const deskAttribution = useMemo(() => {
    const desks: Array<{ key: 'FUTURES' | 'SPOT' | 'STOCKS' | 'P2P'; label: string; color: string; unrealized: number }> = [
      { key: 'FUTURES', label: 'Futures', color: '#A855F7', unrealized: metrics.futuresUnrealized },
      { key: 'SPOT', label: 'Spot', color: '#38BDF8', unrealized: metrics.spotUnrealized },
      { key: 'STOCKS', label: 'Stocks & ETFs', color: '#F59E0B', unrealized: metrics.stockUnrealized },
      { key: 'P2P', label: 'P2P Desk', color: '#0ECB81', unrealized: 0 },
    ];
    return desks.map((d) => {
      const list = tradeHistory.filter((t) => t.category === d.key);
      const wins = list.filter((t) => t.outcome === 'WIN').length;
      const losses = list.filter((t) => t.outcome === 'LOSS').length;
      const closed = wins + losses;
      const grossProfit = list.filter((t) => t.realizedPnl > 0).reduce((s, t) => s + t.realizedPnl, 0);
      const grossLoss = Math.abs(list.filter((t) => t.realizedPnl < 0).reduce((s, t) => s + t.realizedPnl, 0));
      const realized = list.reduce((s, t) => s + t.realizedPnl, 0);
      const fees = list.reduce((s, t) => s + t.fee, 0);
      return {
        ...d,
        trades: list.length,
        wins,
        losses,
        winRate: closed > 0 ? (wins / closed) * 100 : 0,
        grossProfit,
        grossLoss,
        realized,
        dispRealized: Number((realized * currencyMult).toFixed(displayCurrency === 'KES' ? 0 : 2)),
        fees,
        totalImpact: realized + d.unrealized,
      };
    });
  }, [tradeHistory, metrics, currencyMult, displayCurrency]);

  const expectancyStats = useMemo(() => {
    const closedToday = metrics.winsToday + metrics.lossesToday;
    const payoffRatio = metrics.avgLoss > 0 ? metrics.avgWin / metrics.avgLoss : metrics.avgWin > 0 ? 9.99 : 0;
    const winProb = closedToday > 0 ? metrics.winsToday / closedToday : 0;
    const expectancy = winProb * metrics.avgWin - (1 - winProb) * metrics.avgLoss;
    const feePct = metrics.volumeToday > 0 ? (metrics.totalFeesToday / metrics.volumeToday) * 100 : 0;
    return { payoffRatio, expectancy, feePct };
  }, [metrics]);

  // Trading record filtering
  const filteredRecords = useMemo(() => {
    const q = recSearch.trim().toLowerCase();
    const list = tradeHistory.filter((t) => {
      if (recCategory !== 'ALL' && t.category !== recCategory) return false;
      if (recOutcome !== 'ALL' && t.outcome !== recOutcome) return false;
      if (recWindow === 'TODAY' && !t.isToday) return false;
      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.symbol.toLowerCase().includes(q) ||
        t.side.toLowerCase().includes(q) ||
        (t.note ?? '').toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    if (recSort === 'NEWEST') sorted.sort((a, b) => b.timestamp - a.timestamp);
    else if (recSort === 'PNL_HIGH') sorted.sort((a, b) => b.realizedPnl - a.realizedPnl);
    else if (recSort === 'PNL_LOW') sorted.sort((a, b) => a.realizedPnl - b.realizedPnl);
    else if (recSort === 'NOTIONAL') sorted.sort((a, b) => b.notional - a.notional);
    return sorted;
  }, [tradeHistory, recCategory, recOutcome, recWindow, recSort, recSearch]);

  const recordStats = useMemo(() => {
    const nonTransfers = filteredRecords.filter((t) => t.category !== 'TRANSFER');
    const volume = nonTransfers.reduce((s, t) => s + t.notional, 0);
    const realized = nonTransfers.reduce((s, t) => s + t.realizedPnl, 0);
    const fees = nonTransfers.reduce((s, t) => s + t.fee, 0);
    const wins = nonTransfers.filter((t) => t.outcome === 'WIN').length;
    const losses = nonTransfers.filter((t) => t.outcome === 'LOSS').length;
    const closed = wins + losses;
    return {
      count: filteredRecords.length,
      volume,
      realized,
      fees,
      wins,
      losses,
      winRate: closed > 0 ? (wins / closed) * 100 : 0,
    };
  }, [filteredRecords]);

  // ================= HANDLERS =================
  const handleSelectNewFiat = (f: FiatCurrency) => {
    setNewFiat(f);
    const ref = getFiatMeta(f).rate;
    const dec = f === 'USD' || f === 'EUR' ? 3 : 2;
    setNewPrice((ref * (newSide === 'SELL' ? 1.005 : 0.998)).toFixed(dec));
    setNewMinLimit(f === 'KES' ? '5000' : String(Math.round(50 * ref)));
    setNewMaxLimit(f === 'KES' ? '250000' : String(Math.round(3000 * ref)));
    setNewRails(PAYMENT_RAILS_BY_FIAT[f].slice(0, 2));
  };

  const handleToggleRail = (rail: string) => {
    setNewRails((prev) =>
      prev.includes(rail) ? (prev.length > 1 ? prev.filter((r) => r !== rail) : prev) : [...prev, rail]
    );
  };

  const handleCreateAd = (e: React.FormEvent) => {
    e.preventDefault();
    const price = parseFloat(newPrice);
    const available = parseFloat(newAvailable);
    const minLimit = parseFloat(newMinLimit);
    const maxLimit = parseFloat(newMaxLimit);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(available) || available <= 0) return;
    const safeMin = Number.isFinite(minLimit) && minLimit > 0 ? minLimit : 100;
    const safeMax = Number.isFinite(maxLimit) && maxLimit >= safeMin ? maxLimit : safeMin * 20;
    publishP2PAd({
      side: newSide,
      asset: newAsset,
      fiat: newFiat,
      price,
      available,
      minLimit: safeMin,
      maxLimit: safeMax,
      paymentMethods: newRails,
      pricingType: newPricing,
      paymentWindowMin: newWindowMin,
      terms: newTerms.trim() || undefined,
    });
    setShowNewAdForm(false);
  };

  const startEditAd = (ad: P2PAd) => {
    const dec = ad.fiat === 'USD' || ad.fiat === 'EUR' ? 3 : 2;
    setEditingAdId(ad.id);
    setEditPrice(ad.price.toFixed(dec));
    setEditAvail(String(ad.available));
    setEditMin(String(ad.minLimit));
    setEditMax(String(ad.maxLimit));
  };

  const saveEditAd = (adId: string) => {
    const p = parseFloat(editPrice);
    const av = parseFloat(editAvail);
    const mn = parseFloat(editMin);
    const mx = parseFloat(editMax);
    if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(av) || av < 0) return;
    updateMyAd(adId, {
      price: p,
      available: av,
      minLimit: Number.isFinite(mn) && mn > 0 ? mn : undefined,
      maxLimit: Number.isFinite(mx) && mx > 0 ? mx : undefined,
    });
    setEditingAdId(null);
  };

  const matchTopRank = (ad: P2PAd) => {
    const best = getBestPeerQuote(ad.fiat, ad.side, ad.asset, ad.id);
    const step = ad.fiat === 'USD' || ad.fiat === 'EUR' ? 0.001 : ad.fiat === 'KES' ? 0.02 : 1;
    const dec = ad.fiat === 'USD' || ad.fiat === 'EUR' ? 3 : 2;
    const next = ad.side === 'BUY' ? Math.max(step, best - step) : best + step;
    updateMyAd(ad.id, { price: Number(next.toFixed(dec)) });
  };

  const handleTransferSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(transferAmount);
    if (!Number.isFinite(amt) || amt <= 0) return;
    const ok = transferFunds(transferType, amt, transferNote.trim() || undefined);
    if (ok) setTransferNote('');
  };

  const handleExportRecordsCsv = () => {
    downloadCsv(
      `level2-trading-record-${safeIsoDate(Date.now()).slice(0, 10)}.csv`,
      ['ID', 'Timestamp', 'Market', 'Symbol', 'Side', 'Leverage', 'Quantity', 'Entry', 'Exit', 'Notional', 'Fee', 'Realized PnL', 'Outcome', 'Note'],
      filteredRecords.map((t) => [
        t.id,
        safeIsoDate(t.timestamp),
        t.category,
        t.symbol,
        t.side,
        t.leverage ?? '',
        t.quantity,
        t.entryPrice,
        t.exitPrice ?? '',
        t.notional,
        t.fee,
        t.realizedPnl,
        t.outcome,
        t.note ?? '',
      ])
    );
  };

  const totalActiveOrdersBadge = activeP2pOrders.length + futuresPositions.length + queuedSignals.length;

  return (
    <div className="space-y-4">
      {/* Level 2 Five-Stage Selector Tiles */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2.5">
        {[
          {
            id: 'ads' as const,
            num: '2.1',
            title: 'Manage P2P Ads',
            subtitle: `${adsKpi.online}/${adsKpi.total} online · ${adsKpi.totalDepth.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT`,
            icon: <Megaphone className="w-4 h-4 text-[#F0B90B]" />,
          },
          {
            id: 'orders' as const,
            num: '2.2',
            title: 'Orders',
            subtitle: `${totalActiveOrdersBadge} active · ${queuedSignals.length} queued`,
            icon: <ClipboardList className="w-4 h-4 text-[#F0B90B]" />,
          },
          {
            id: 'balance' as const,
            num: '2.3',
            title: 'Balance',
            subtitle: formatMoney(metrics.totalEquity, displayCurrency, { hide: hideBalances, compact: true }),
            icon: <Wallet className="w-4 h-4 text-[#F0B90B]" />,
          },
          {
            id: 'pnl' as const,
            num: '2.4',
            title: 'Profit & Loss',
            subtitle: `${formatMoney(metrics.netPnlToday, displayCurrency, { signed: true, hide: hideBalances, compact: true })} · ${metrics.winRate.toFixed(0)}% WR`,
            icon: <TrendingUp className="w-4 h-4 text-[#F0B90B]" />,
          },
          {
            id: 'record' as const,
            num: '2.5',
            title: 'Trading Record',
            subtitle: `${tradeHistory.length} entries · ${metrics.winsToday}W/${metrics.lossesToday}L`,
            icon: <BookOpen className="w-4 h-4 text-[#F0B90B]" />,
          },
        ].map((st) => {
          const active = activeStage === st.id;
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => onStageChange(st.id)}
              className={`rounded-xl border px-3.5 py-3 text-left transition-colors cursor-pointer flex items-center gap-3 ${
                active
                  ? 'border-[#F0B90B]/55 bg-[#1B1506]'
                  : 'border-white/[0.07] bg-[#0B0E13] hover:border-white/[0.15]'
              }`}
            >
              <div className="shrink-0">{st.icon}</div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-mono text-[#F0B90B]">{st.num}</span>
                  <span className="text-xs font-semibold text-[#F8FAFC] truncate">{st.title}</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#848E9C] truncate mt-0.5">
                  {st.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Stage Surface */}
      <section className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
        {/* ================= STAGE 2.1: MANAGE P2P ADS ================= */}
        {activeStage === 'ads' && (
          <div className="p-4 sm:p-5 space-y-5">
            {/* KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">My Maker Ads</div>
                <div className="text-sm font-semibold text-[#F8FAFC] mt-1">
                  {adsKpi.online} <span className="text-[#6E7785] font-normal">/ {adsKpi.total} online</span>
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Active merchant desk</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Quoted Liquidity</div>
                <div className="text-sm font-semibold text-[#F0B90B] mt-1">
                  {hideBalances ? '••••••' : `${adsKpi.totalDepth.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT`}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Online float available</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">KSh/USDT Corridor</div>
                <div className="text-sm font-semibold text-[#EAECEF] mt-1">
                  {adsKpi.bestKesBuy.toFixed(2)} / {adsKpi.bestKesSell.toFixed(2)}
                </div>
                <div className="text-[10px] font-sans text-[#0ECB81]">
                  {formatPct(adsKpi.kesSpreadPct, false)} gross spread
                </div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Avg Maker Margin</div>
                <div className={`text-sm font-semibold mt-1 ${adsKpi.avgMargin >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                  {formatPct(adsKpi.avgMargin)}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">vs FX reference rate</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Top Book Rank</div>
                <div className="text-sm font-semibold text-[#38BDF8] mt-1">
                  {adsKpi.top1Count} <span className="text-[#6E7785] font-normal">at #1</span>
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Best verified quote</div>
              </div>
            </div>

            {/* Filter & Action Toolbar */}
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#06070A] p-1">
                  {(['ALL', ...FIAT_LIST] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setAdFiatFilter(f)}
                      className={`px-2 py-1 rounded-md text-[11px] font-mono transition-colors cursor-pointer ${
                        adFiatFilter === f
                          ? 'bg-white/[0.11] text-[#F8FAFC]'
                          : 'text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      {f === 'KES' ? 'KSh' : f}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#06070A] p-1">
                  {(['ALL', 'BUY', 'SELL'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setAdSideFilter(s)}
                      className={`px-2 py-1 rounded-md text-[11px] font-mono transition-colors cursor-pointer ${
                        adSideFilter === s
                          ? 'bg-white/[0.11] text-[#F8FAFC]'
                          : 'text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewAdForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold transition-colors cursor-pointer"
                >
                  {showNewAdForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  {showNewAdForm ? 'Cancel New Ad' : 'Post P2P Ad'}
                </button>
                <button
                  type="button"
                  onClick={() => onJumpToModule('p2p')}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-white/[0.09] hover:bg-white/[0.05] text-xs text-[#CBD5E1] transition-colors cursor-pointer"
                >
                  Full P2P Desk
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Inline Post New P2P Ad Form */}
            {showNewAdForm && (
              <form
                onSubmit={handleCreateAd}
                className="rounded-xl border border-[#F0B90B]/30 bg-[#06070A] p-4 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                  <span className="font-display text-sm font-semibold text-[#F8FAFC]">
                    Create New Merchant Ad
                  </span>
                  <span className="text-[11px] font-mono text-[#848E9C]">
                    Ref FX: {getFiatMeta(newFiat).symbol} {getFiatMeta(newFiat).rate.toFixed(newFiat === 'USD' || newFiat === 'EUR' ? 3 : 2)}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] text-[#848E9C] mb-1">Side</label>
                    <div className="grid grid-cols-2 gap-1">
                      {(['BUY', 'SELL'] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setNewSide(s)}
                          className={`py-1.5 rounded-md font-mono text-[11px] font-semibold cursor-pointer ${
                            newSide === s
                              ? s === 'BUY'
                                ? 'bg-[#0ECB81] text-[#06070A]'
                                : 'bg-[#F6465D] text-[#06070A]'
                              : 'bg-[#0B0E13] border border-white/[0.08] text-[#848E9C]'
                          }`}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#848E9C] mb-1">Asset</label>
                    <select
                      value={newAsset}
                      onChange={(e) => setNewAsset(e.target.value as P2PAd['asset'])}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-[#F8FAFC]"
                    >
                      {(['USDT', 'BTC', 'ETH', 'BNB'] as const).map((a) => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#848E9C] mb-1">Fiat</label>
                    <select
                      value={newFiat}
                      onChange={(e) => handleSelectNewFiat(e.target.value as FiatCurrency)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-[#F8FAFC]"
                    >
                      {FIAT_LIST.map((f) => (
                        <option key={f} value={f}>{f === 'KES' ? 'KES (KSh)' : f}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] text-[#848E9C]">Quote Price</label>
                      <button
                        type="button"
                        onClick={() => {
                          const best = getBestPeerQuote(newFiat, newSide, newAsset);
                          const dec = newFiat === 'USD' || newFiat === 'EUR' ? 3 : 2;
                          setNewPrice(best.toFixed(dec));
                        }}
                        className="text-[10px] text-[#F0B90B] hover:underline cursor-pointer"
                      >
                        Match Best
                      </button>
                    </div>
                    <input
                      type="number"
                      step="any"
                      value={newPrice}
                      onChange={(e) => setNewPrice(e.target.value)}
                      required
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono tabular-nums text-[#F8FAFC]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#848E9C] mb-1">Liquidity ({newAsset})</label>
                    <input
                      type="number"
                      step="any"
                      value={newAvailable}
                      onChange={(e) => setNewAvailable(e.target.value)}
                      required
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono tabular-nums text-[#F8FAFC]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#848E9C] mb-1">Pricing / Window</label>
                    <div className="flex gap-1">
                      <select
                        value={newPricing}
                        onChange={(e) => setNewPricing(e.target.value as 'FIXED' | 'FLOATING')}
                        className="w-1/2 rounded-md border border-white/[0.1] bg-[#0B0E13] px-1.5 py-1.5 font-mono text-[11px] text-[#F8FAFC]"
                      >
                        <option value="FIXED">Fixed</option>
                        <option value="FLOATING">Float</option>
                      </select>
                      <select
                        value={newWindowMin}
                        onChange={(e) => setNewWindowMin(Number(e.target.value))}
                        className="w-1/2 rounded-md border border-white/[0.1] bg-[#0B0E13] px-1.5 py-1.5 font-mono text-[11px] text-[#F8FAFC]"
                      >
                        <option value={15}>15m</option>
                        <option value={30}>30m</option>
                        <option value={45}>45m</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#848E9C] mb-1">Min Limit ({newFiat})</label>
                      <input
                        type="number"
                        step="any"
                        value={newMinLimit}
                        onChange={(e) => setNewMinLimit(e.target.value)}
                        className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono tabular-nums text-[#F8FAFC]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#848E9C] mb-1">Max Limit ({newFiat})</label>
                      <input
                        type="number"
                        step="any"
                        value={newMaxLimit}
                        onChange={(e) => setNewMaxLimit(e.target.value)}
                        className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono tabular-nums text-[#F8FAFC]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#848E9C] mb-1">Payment Rails</label>
                    <div className="flex flex-wrap gap-1.5">
                      {PAYMENT_RAILS_BY_FIAT[newFiat].map((rail) => {
                        const selected = newRails.includes(rail);
                        return (
                          <button
                            key={rail}
                            type="button"
                            onClick={() => handleToggleRail(rail)}
                            className={`px-2 py-1 rounded text-[11px] border transition-colors cursor-pointer ${
                              selected
                                ? 'border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#FEF3C7]'
                                : 'border-white/[0.08] bg-[#0B0E13] text-[#848E9C] hover:text-[#EAECEF]'
                            }`}
                          >
                            {rail}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#848E9C] mb-1">Counterparty Terms</label>
                    <input
                      type="text"
                      value={newTerms}
                      onChange={(e) => setNewTerms(e.target.value)}
                      placeholder="Settlement instructions…"
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-[#EAECEF]"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => setShowNewAdForm(false)}
                    className="px-3 py-1.5 rounded-md border border-white/[0.1] text-xs text-[#9DA7B5] hover:text-[#EAECEF] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[#0ECB81] hover:bg-[#22DF96] text-[#06070A] text-xs font-semibold cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Publish Live Ad
                  </button>
                </div>
              </form>
            )}

            {/* My Maker Ads Table */}
            <div className="overflow-x-auto border border-white/[0.07] rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#06070A] border-b border-white/[0.07] text-[11px] text-[#6E7785]">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Side / Pair</th>
                    <th className="py-2.5 px-3 font-medium">Rank</th>
                    <th className="py-2.5 px-3 font-medium text-right">Quote Price</th>
                    <th className="py-2.5 px-3 font-medium text-right">Margin</th>
                    <th className="py-2.5 px-3 font-medium text-right">Available</th>
                    <th className="py-2.5 px-3 font-medium">Limits</th>
                    <th className="py-2.5 px-3 font-medium">Rails</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                  {filteredMyAds.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center font-sans text-xs text-[#848E9C]">
                        No maker ads match this filter. Click <span className="text-[#F0B90B]">Post P2P Ad</span> to publish a live listing.
                      </td>
                    </tr>
                  ) : (
                    filteredMyAds.map((ad) => {
                      const online = ad.active !== false;
                      const ref = getFiatMeta(ad.fiat).rate;
                      const margin = ref > 0 ? ((ad.price - ref) / ref) * 100 : 0;
                      const rank = online ? getAdRank(ad) : null;
                      const dec = ad.fiat === 'USD' || ad.fiat === 'EUR' ? 3 : 2;
                      const isEditing = editingAdId === ad.id;
                      const isDeleting = confirmDeleteAdId === ad.id;

                      return (
                        <tr key={ad.id} className={online ? 'hover:bg-white/[0.02]' : 'opacity-60'}>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span className={ad.side === 'BUY' ? 'text-[#0ECB81] font-semibold' : 'text-[#F6465D] font-semibold'}>
                              {ad.side}
                            </span>{' '}
                            <span className="text-[#F8FAFC] font-medium">
                              {ad.asset}/{ad.fiat === 'KES' ? 'KSh' : ad.fiat}
                            </span>
                            <div className="text-[10px] text-[#6E7785]">
                              {ad.pricingType ?? 'FIXED'} · {ad.paymentWindowMin ?? 15}m window
                            </div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {rank ? (
                              <span className={rank === 1 ? 'text-[#0ECB81] font-semibold' : 'text-[#9DA7B5]'}>
                                #{rank}
                              </span>
                            ) : (
                              <span className="text-[#6E7785]">—</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            {isEditing ? (
                              <input
                                type="number"
                                step="any"
                                value={editPrice}
                                onChange={(e) => setEditPrice(e.target.value)}
                                className="w-24 rounded border border-[#F0B90B]/50 bg-[#06070A] px-2 py-1 text-right text-[#F8FAFC]"
                              />
                            ) : (
                              <span className="text-[#F8FAFC] font-medium">
                                {getFiatMeta(ad.fiat).symbol} {ad.price.toFixed(dec)}
                              </span>
                            )}
                          </td>
                          <td className={`py-3 px-3 text-right whitespace-nowrap ${margin >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                            {formatPct(margin)}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            {isEditing ? (
                              <input
                                type="number"
                                step="any"
                                value={editAvail}
                                onChange={(e) => setEditAvail(e.target.value)}
                                className="w-24 rounded border border-[#F0B90B]/50 bg-[#06070A] px-2 py-1 text-right text-[#F8FAFC]"
                              />
                            ) : (
                              <span className="text-[#EAECEF]">
                                {ad.available.toLocaleString('en-US', { maximumFractionDigits: 2 })} {ad.asset}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap text-[11px] text-[#9DA7B5]">
                            {isEditing ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  value={editMin}
                                  onChange={(e) => setEditMin(e.target.value)}
                                  className="w-20 rounded border border-white/[0.15] bg-[#06070A] px-1.5 py-1 text-[#F8FAFC]"
                                />
                                <span>–</span>
                                <input
                                  type="number"
                                  value={editMax}
                                  onChange={(e) => setEditMax(e.target.value)}
                                  className="w-20 rounded border border-white/[0.15] bg-[#06070A] px-1.5 py-1 text-[#F8FAFC]"
                                />
                              </div>
                            ) : (
                              <span>
                                {ad.minLimit.toLocaleString()} – {ad.maxLimit.toLocaleString()} {ad.fiat === 'KES' ? 'KSh' : ad.fiat}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 font-sans text-[11px] text-[#9DA7B5] max-w-[170px] truncate" title={ad.paymentMethods.join(' · ')}>
                            {ad.paymentMethods.join(' · ')}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => toggleMyAdActive(ad.id)}
                              className={`text-[11px] font-medium cursor-pointer hover:underline ${
                                online ? 'text-[#0ECB81]' : 'text-[#848E9C]'
                              }`}
                            >
                              {online ? 'Online' : 'Offline'}
                            </button>
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap font-sans">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => saveEditAd(ad.id)}
                                  className="px-2 py-1 rounded bg-[#0ECB81] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingAdId(null)}
                                  className="px-2 py-1 rounded border border-white/[0.1] text-[11px] text-[#9DA7B5] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : isDeleting ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    deleteMyAd(ad.id);
                                    setConfirmDeleteAdId(null);
                                  }}
                                  className="px-2 py-1 rounded bg-[#F6465D] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                                >
                                  Remove
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteAdId(null)}
                                  className="px-2 py-1 rounded border border-white/[0.1] text-[11px] text-[#9DA7B5] cursor-pointer"
                                >
                                  Keep
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                {rank !== 1 && (
                                  <button
                                    type="button"
                                    onClick={() => matchTopRank(ad)}
                                    className="px-2 py-1 rounded border border-[#F0B90B]/35 text-[11px] text-[#F0B90B] hover:bg-[#F0B90B]/10 cursor-pointer"
                                    title="Beat current #1 competing quote by 1 tick"
                                  >
                                    Beat #1
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => startEditAd(ad)}
                                  aria-label={`Edit ad ${ad.id}`}
                                  className="p-1.5 rounded border border-white/[0.08] text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteAdId(ad.id)}
                                  aria-label={`Delete ad ${ad.id}`}
                                  className="p-1.5 rounded border border-white/[0.08] text-[#9DA7B5] hover:text-[#F6465D] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Competing Top-of-Book Benchmark */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="flex items-center justify-between text-xs pb-2 border-b border-white/[0.06]">
                  <span className="font-medium text-[#0ECB81]">
                    Top 3 BUY Quotes · USDT/{benchmarkFiat === 'KES' ? 'KSh' : benchmarkFiat}
                  </span>
                  <span className="font-mono text-[11px] text-[#6E7785]">Lowest ask first</span>
                </div>
                <div className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
                  {benchmarkBook.buys.map((b, i) => (
                    <div key={b.id} className="py-2 flex items-center justify-between gap-2">
                      <span className={`font-sans truncate ${b.isMine ? 'text-[#F0B90B] font-medium' : 'text-[#CBD5E1]'}`}>
                        #{i + 1} {b.merchant}
                      </span>
                      <span className="text-[#EAECEF] shrink-0">
                        {getFiatMeta(b.fiat).symbol} {b.price.toFixed(b.fiat === 'USD' || b.fiat === 'EUR' ? 3 : 2)} ·{' '}
                        <span className="text-[#848E9C]">{b.available.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="flex items-center justify-between text-xs pb-2 border-b border-white/[0.06]">
                  <span className="font-medium text-[#F6465D]">
                    Top 3 SELL Quotes · USDT/{benchmarkFiat === 'KES' ? 'KSh' : benchmarkFiat}
                  </span>
                  <span className="font-mono text-[11px] text-[#6E7785]">Highest bid first</span>
                </div>
                <div className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
                  {benchmarkBook.sells.map((s, i) => (
                    <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                      <span className={`font-sans truncate ${s.isMine ? 'text-[#F0B90B] font-medium' : 'text-[#CBD5E1]'}`}>
                        #{i + 1} {s.merchant}
                      </span>
                      <span className="text-[#EAECEF] shrink-0">
                        {getFiatMeta(s.fiat).symbol} {s.price.toFixed(s.fiat === 'USD' || s.fiat === 'EUR' ? 3 : 2)} ·{' '}
                        <span className="text-[#848E9C]">{s.available.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= STAGE 2.2: ORDERS ================= */}
        {activeStage === 'orders' && (
          <div className="p-4 sm:p-5 space-y-5">
            {/* KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Active P2P Escrow</div>
                <div className="text-sm font-semibold text-[#F0B90B] mt-1">{activeP2pOrders.length}</div>
                <div className="text-[10px] font-sans text-[#6E7785]">
                  {formatMoney(metrics.p2pEscrowValue, displayCurrency, { hide: hideBalances, compact: true })} locked
                </div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Open Futures</div>
                <div className="text-sm font-semibold text-[#A855F7] mt-1">{futuresPositions.length}</div>
                <div className="text-[10px] font-sans text-[#6E7785]">
                  {formatMoney(totalFuturesNotional, displayCurrency, { hide: hideBalances, compact: true })} notional
                </div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Queued L1 Setups</div>
                <div className="text-sm font-semibold text-[#38BDF8] mt-1">{queuedSignals.length}</div>
                <div className="text-[10px] font-sans text-[#6E7785]">Risk {riskPct.toFixed(1)}% / trade</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Futures Margin Used</div>
                <div className="text-sm font-semibold text-[#EAECEF] mt-1">
                  {formatMoney(metrics.futuresMargin, displayCurrency, { hide: hideBalances })}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Cap {riskSettings.maxLeverage}x leverage</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Disputed P2P</div>
                <div className={`text-sm font-semibold mt-1 ${disputedP2pCount > 0 ? 'text-[#F6465D]' : 'text-[#0ECB81]'}`}>
                  {disputedP2pCount}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">
                  {disputedP2pCount > 0 ? 'Requires desk review' : 'All tickets clean'}
                </div>
              </div>
            </div>

            {/* Sub-view Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/[0.07] bg-[#06070A] p-1">
                {(
                  [
                    ['ALL', `All Active (${totalActiveOrdersBadge})`],
                    ['P2P', `P2P Orders (${activeP2pOrders.length})`],
                    ['FUTURES', `Futures (${futuresPositions.length})`],
                    ['QUEUE', `L1 Queue (${queuedSignals.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setOrderSubTab(key)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      orderSubTab === key
                        ? 'bg-white/[0.11] text-[#F8FAFC]'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={onGoToLevel1Scanner}
                className="text-xs text-[#7DD3FC] hover:text-[#BAE6FD] cursor-pointer"
              >
                + Promote setups from Level 1 Scanner
              </button>
            </div>

            {/* P2P Orders & Escrow Maintenance */}
            {(orderSubTab === 'ALL' || orderSubTab === 'P2P') && (
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                  <div className="text-xs font-semibold text-[#F8FAFC]">
                    P2P Order &amp; Escrow Queue
                  </div>
                  <div className="flex items-center gap-1 text-[11px]">
                    {(['ACTIVE', 'ALL', 'COMPLETED', 'CANCELLED'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setP2pStatusFilter(st)}
                        className={`px-2 py-1 rounded font-mono cursor-pointer ${
                          p2pStatusFilter === st
                            ? 'bg-white/[0.1] text-[#F8FAFC]'
                            : 'text-[#848E9C] hover:text-[#EAECEF]'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                {visibleP2pOrders.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#848E9C]">
                    No P2P orders under this status filter.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {visibleP2pOrders.map((ord) => {
                      const isActive =
                        ord.status === 'PENDING_PAYMENT' ||
                        ord.status === 'ESCROW_RELEASE' ||
                        ord.status === 'DISPUTED';
                      const draftRef = receiptDrafts[ord.id] ?? ord.paymentRef ?? '';
                      const isDisputing = disputeOrderId === ord.id;
                      const dec = ord.fiat === 'USD' || ord.fiat === 'EUR' ? 3 : 2;

                      return (
                        <div key={ord.id} className="py-3 space-y-2.5">
                          <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                                <span className="font-semibold text-[#F8FAFC]">{ord.id}</span>
                                <span className="text-white/20" aria-hidden="true">·</span>
                                <span className={ord.side === 'BUY' ? 'text-[#0ECB81] font-semibold' : 'text-[#F6465D] font-semibold'}>
                                  {ord.side} {ord.cryptoAmount.toFixed(2)} {ord.asset}
                                </span>
                                <span className="text-white/20" aria-hidden="true">·</span>
                                <span
                                  className={
                                    ord.status === 'COMPLETED'
                                      ? 'text-[#0ECB81]'
                                      : ord.status === 'DISPUTED'
                                        ? 'text-[#F6465D]'
                                        : ord.status === 'ESCROW_RELEASE'
                                          ? 'text-[#38BDF8]'
                                          : ord.status === 'PENDING_PAYMENT'
                                            ? 'text-[#F0B90B]'
                                            : 'text-[#848E9C]'
                                  }
                                >
                                  {ord.status.replace('_', ' ')}
                                </span>
                                {isActive && ord.expiresAt && (
                                  <>
                                    <span className="text-white/20" aria-hidden="true">·</span>
                                    <span className="text-[#F59E0B]">
                                      TTL {formatCountdown(ord.expiresAt, nowMs)}
                                    </span>
                                  </>
                                )}
                              </div>
                              <div className="text-[11px] text-[#9DA7B5] flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                <span>{ord.merchant}</span>
                                <span className="text-white/15" aria-hidden="true">·</span>
                                <span>{ord.paymentMethod}</span>
                                <span className="text-white/15" aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums text-[#EAECEF]">
                                  {formatFiat(ord.fiatAmount, ord.fiat)} @ {ord.price.toFixed(dec)}
                                </span>
                                <span className="text-white/15" aria-hidden="true">·</span>
                                <span className={`font-mono tabular-nums ${ord.spreadProfitUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                                  {formatMoney(ord.spreadProfitUsdt, displayCurrency, { signed: true, hide: hideBalances })} spread
                                </span>
                              </div>
                              {ord.disputeReason && (
                                <div className="text-[11px] text-[#F6465D] font-mono">
                                  Dispute: {ord.disputeReason}
                                </div>
                              )}
                            </div>

                            {isActive && (
                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <input
                                  type="text"
                                  value={draftRef}
                                  onChange={(e) =>
                                    setReceiptDrafts((prev) => ({ ...prev, [ord.id]: e.target.value }))
                                  }
                                  placeholder="Receipt ref (e.g. SLK829KE)"
                                  className="w-40 rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-[11px] font-mono text-[#EAECEF]"
                                />
                                {ord.status === 'PENDING_PAYMENT' && (
                                  <button
                                    type="button"
                                    onClick={() => markP2POrderPaid(ord.id, draftRef)}
                                    className="px-2.5 py-1.5 rounded-md bg-[#38BDF8] hover:bg-[#7DD3FC] text-[#041016] text-[11px] font-semibold cursor-pointer"
                                  >
                                    Mark Paid
                                  </button>
                                )}
                                {(ord.status === 'ESCROW_RELEASE' || ord.status === 'DISPUTED') && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (draftRef && draftRef !== ord.paymentRef) {
                                        updateP2POrderDetails(ord.id, { paymentRef: draftRef });
                                      }
                                      completeP2POrder(ord.id);
                                    }}
                                    className="px-2.5 py-1.5 rounded-md bg-[#0ECB81] hover:bg-[#22DF96] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                                  >
                                    {ord.status === 'DISPUTED' ? 'Resolve & Release' : 'Release Escrow'}
                                  </button>
                                )}
                                {ord.status !== 'DISPUTED' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDisputeOrderId(isDisputing ? null : ord.id);
                                      setDisputeReason('');
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md border border-white/[0.1] hover:border-[#F59E0B]/40 text-[11px] text-[#9DA7B5] hover:text-[#F59E0B] cursor-pointer"
                                  >
                                    <Flag className="w-3 h-3" />
                                    Dispute
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => cancelP2POrder(ord.id)}
                                  className="px-2 py-1.5 rounded-md border border-white/[0.08] hover:border-[#F6465D]/40 text-[11px] text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            )}
                          </div>

                          {isDisputing && (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <input
                                type="text"
                                value={disputeReason}
                                onChange={(e) => setDisputeReason(e.target.value)}
                                placeholder="Enter dispute reason (e.g. M-Pesa sender mismatch)…"
                                className="flex-1 min-w-[220px] rounded-md border border-[#F59E0B]/40 bg-[#0B0E13] px-2.5 py-1.5 text-xs text-[#EAECEF]"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  flagP2POrderDispute(ord.id, disputeReason);
                                  setDisputeOrderId(null);
                                  setDisputeReason('');
                                }}
                                className="px-3 py-1.5 rounded-md bg-[#F6465D] text-[#06070A] text-xs font-semibold cursor-pointer"
                              >
                                Lock Escrow
                              </button>
                              <button
                                type="button"
                                onClick={() => setDisputeOrderId(null)}
                                className="px-2.5 py-1.5 rounded-md border border-white/[0.1] text-xs text-[#9DA7B5] cursor-pointer"
                              >
                                Dismiss
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Open Futures Positions */}
            {(orderSubTab === 'ALL' || orderSubTab === 'FUTURES') && (
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                  <span className="text-xs font-semibold text-[#F8FAFC]">
                    Open Leveraged Positions ({futuresRows.length})
                  </span>
                  {futuresRows.length > 0 && (
                    <div className="flex items-center gap-2 text-[11px]">
                      {confirmFlattenMode ? (
                        <>
                          <span className="text-[#F59E0B]">
                            {confirmFlattenMode === 'losers' ? 'Close all losing?' : 'Flatten ALL positions?'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              closeMultipleFutures(confirmFlattenMode === 'losers');
                              setConfirmFlattenMode(null);
                            }}
                            className="px-2 py-1 rounded bg-[#F6465D] text-[#06070A] font-semibold cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmFlattenMode(null)}
                            className="px-2 py-1 rounded border border-white/[0.1] text-[#CBD5E1] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setConfirmFlattenMode('losers')}
                            className="px-2.5 py-1 rounded border border-white/[0.1] text-[#CBD5E1] hover:text-[#F59E0B] cursor-pointer"
                          >
                            Cut Losers
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmFlattenMode('all')}
                            className="px-2.5 py-1 rounded border border-[#F6465D]/35 text-[#F6465D] hover:bg-[#F6465D]/10 cursor-pointer"
                          >
                            Flatten All
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {futuresRows.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#848E9C]">No open futures positions.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs font-mono tabular-nums">
                      <thead>
                        <tr className="border-b border-white/[0.06] font-sans text-[11px] text-[#6E7785]">
                          <th className="py-2 pr-3 font-medium">Contract</th>
                          <th className="py-2 pr-3 font-medium text-right">Entry / Mark</th>
                          <th className="py-2 pr-3 font-medium text-right">Liq. Buffer</th>
                          <th className="py-2 pr-3 font-medium text-right">Margin / Size</th>
                          <th className="py-2 pr-3 font-medium">TP / SL</th>
                          <th className="py-2 pr-3 font-medium text-right">Unrealized PnL</th>
                          <th className="py-2 font-medium text-right">Close</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {futuresRows.map(({ pos, mark, decimals, pnl, roePct, liqDistPct }) => {
                          const isEdit = editingTpSlId === pos.id;
                          return (
                            <tr key={pos.id}>
                              <td className="py-2.5 pr-3 whitespace-nowrap">
                                <div className="text-[#F8FAFC] font-semibold">{pos.symbol}</div>
                                <div className={`text-[10px] ${pos.side === 'LONG' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                                  {pos.side} {pos.leverage}x · {pos.marginMode}
                                </div>
                              </td>
                              <td className="py-2.5 pr-3 text-right whitespace-nowrap">
                                <div className="text-[#EAECEF]">${formatPrice(mark, decimals)}</div>
                                <div className="text-[10px] text-[#6E7785]">In ${formatPrice(pos.entryPrice, decimals)}</div>
                              </td>
                              <td className="py-2.5 pr-3 text-right whitespace-nowrap">
                                <div className={liqDistPct < 8 ? 'text-[#F59E0B] font-semibold' : 'text-[#9DA7B5]'}>
                                  {liqDistPct.toFixed(1)}%
                                </div>
                                <div className="text-[10px] text-[#6E7785]">${formatPrice(pos.liquidationPrice, decimals)}</div>
                              </td>
                              <td className="py-2.5 pr-3 text-right whitespace-nowrap">
                                <div className="text-[#EAECEF]">{formatMoney(pos.margin, displayCurrency, { hide: hideBalances })}</div>
                                <div className="text-[10px] text-[#6E7785]">{formatMoney(pos.notional, displayCurrency, { hide: hideBalances, compact: true })}</div>
                              </td>
                              <td className="py-2.5 pr-3 whitespace-nowrap text-[11px]">
                                {isEdit ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      step="any"
                                      value={tpDraft}
                                      onChange={(e) => setTpDraft(e.target.value)}
                                      placeholder="TP"
                                      className="w-18 rounded border border-white/[0.15] bg-[#0B0E13] px-1.5 py-0.5 text-[#0ECB81]"
                                    />
                                    <input
                                      type="number"
                                      step="any"
                                      value={slDraft}
                                      onChange={(e) => setSlDraft(e.target.value)}
                                      placeholder="SL"
                                      className="w-18 rounded border border-white/[0.15] bg-[#0B0E13] px-1.5 py-0.5 text-[#F6465D]"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        updatePositionTpSl(pos.id, parseFloat(tpDraft) || undefined, parseFloat(slDraft) || undefined);
                                        setEditingTpSlId(null);
                                      }}
                                      className="px-1.5 py-0.5 rounded bg-[#0ECB81] text-[#06070A] font-sans font-semibold cursor-pointer"
                                    >
                                      OK
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingTpSlId(pos.id);
                                      setTpDraft(pos.takeProfit ? String(pos.takeProfit) : '');
                                      setSlDraft(pos.stopLoss ? String(pos.stopLoss) : '');
                                    }}
                                    className="text-left hover:underline cursor-pointer"
                                  >
                                    <div className="text-[#0ECB81]">TP {pos.takeProfit ? formatPrice(pos.takeProfit, decimals) : '—'}</div>
                                    <div className="text-[#F6465D]">SL {pos.stopLoss ? formatPrice(pos.stopLoss, decimals) : '—'}</div>
                                  </button>
                                )}
                              </td>
                              <td className="py-2.5 pr-3 text-right whitespace-nowrap">
                                <div className={pnl >= 0 ? 'text-[#0ECB81] font-semibold' : 'text-[#F6465D] font-semibold'}>
                                  {formatMoney(pnl, displayCurrency, { signed: true, hide: hideBalances })}
                                </div>
                                <div className="text-[10px] text-[#848E9C]">{formatPct(roePct)} ROE</div>
                              </td>
                              <td className="py-2.5 text-right whitespace-nowrap font-sans">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => closeFuturesPosition(pos.id, 0.5)}
                                    className="px-2 py-1 rounded border border-white/[0.1] text-[11px] text-[#CBD5E1] hover:bg-white/[0.06] cursor-pointer"
                                  >
                                    50%
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => closeFuturesPosition(pos.id, 1)}
                                    className="px-2 py-1 rounded border border-[#F6465D]/35 text-[11px] text-[#F6465D] hover:bg-[#F6465D]/10 cursor-pointer"
                                  >
                                    Close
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
            )}

            {/* Promoted Level 1 Execution Queue */}
            {(orderSubTab === 'ALL' || orderSubTab === 'QUEUE') && (
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4 space-y-3">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                  <div className="text-xs font-semibold text-[#F8FAFC]">
                    Level 1 → Level 2 Promoted Execution Queue ({queuedSignals.length})
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-[11px] text-[#848E9C]">Risk/trade</span>
                    {RISK_PRESETS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => onRiskPctChange(pct)}
                        className={`px-2 py-0.5 rounded text-[11px] font-mono tabular-nums cursor-pointer ${
                          riskPct === pct
                            ? 'bg-[#F0B90B]/20 text-[#FEF3C7] border border-[#F0B90B]/45'
                            : 'bg-[#0B0E13] text-[#848E9C] border border-white/[0.07]'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                    {queuedSignals.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearQueue}
                        className="text-[11px] text-[#848E9C] hover:text-[#F6465D] ml-1 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {queuedSignals.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#848E9C]">
                    No promoted signals queued. Send setups from Level 1 (Identify Opportunity) to size and execute here.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {queuedSignals.map((sig) => {
                      const sizing = computeSizing(sig);
                      const isShort = sig.direction === 'SHORT';
                      const targetMod: ModuleId =
                        sig.market === 'FUTURES'
                          ? 'futures'
                          : sig.market === 'SPOT'
                            ? 'spot'
                            : sig.market === 'STOCKS'
                              ? 'stocks'
                              : 'p2p';
                      return (
                        <div key={sig.id} className="py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                              <span className="font-semibold text-[#F8FAFC]">{sig.symbol}</span>
                              <span className="text-[#848E9C]">{sig.market}</span>
                              <span className={isShort ? 'text-[#F6465D] font-semibold' : 'text-[#0ECB81] font-semibold'}>
                                {sig.direction}
                              </span>
                              <span className="text-[#7DD3FC]">{sig.confidence}% conf</span>
                              <span className="text-[#848E9C]">R:R {sig.riskReward.toFixed(2)}x</span>
                            </div>
                            <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#848E9C]">
                              Live ${formatPrice(sig.currentPrice, sig.decimals)} · TP{' '}
                              <span className="text-[#0ECB81]">${formatPrice(sig.targetPrice, sig.decimals)}</span> · SL{' '}
                              <span className="text-[#F6465D]">${formatPrice(sig.stopLoss, sig.decimals)}</span> · Size{' '}
                              <span className="text-[#EAECEF]">
                                {formatMoney(sizing.allocationUsdt, displayCurrency, { hide: hideBalances })}
                                {sig.market === 'FUTURES' ? ` (${sizing.leverage}x)` : ''}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleExecuteSignal(sig)}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                                isShort
                                  ? 'bg-[#F6465D] hover:bg-[#FF5B71] text-[#06070A]'
                                  : 'bg-[#0ECB81] hover:bg-[#22DF96] text-[#06070A]'
                              }`}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {sig.market === 'P2P' ? 'Open Desk' : `Execute ${sig.direction}`}
                            </button>
                            <button
                              type="button"
                              onClick={() => onJumpToModule(targetMod, sig.market === 'P2P' ? undefined : sig.symbol)}
                              className="px-2.5 py-1.5 rounded-md border border-white/[0.1] text-xs text-[#CBD5E1] hover:bg-white/[0.05] cursor-pointer"
                            >
                              Terminal
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleQueueSignal(sig.id)}
                              aria-label={`Remove ${sig.symbol} from queue`}
                              className="p-1.5 rounded-md border border-white/[0.08] text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ================= STAGE 2.3: BALANCE ================= */}
        {activeStage === 'balance' && (
          <div className="p-4 sm:p-5 space-y-5">
            {/* Top Currency / Privacy Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#9DA7B5]">
                Unified live balance across spot crypto, futures collateral, US equities, and P2P escrow.
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#06070A] p-1">
                  {(['USDT', 'USD', 'KES'] as DisplayCurrency[]).map((cur) => (
                    <button
                      key={cur}
                      type="button"
                      onClick={() => setDisplayCurrency(cur)}
                      className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                        displayCurrency === cur
                          ? 'bg-white/[0.12] text-[#F8FAFC]'
                          : 'text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      {cur}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setHideBalances(!hideBalances)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/[0.08] bg-[#06070A] text-xs text-[#9DA7B5] hover:text-[#EAECEF] cursor-pointer"
                >
                  {hideBalances ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  {hideBalances ? 'Show' : 'Hide'}
                </button>
              </div>
            </div>

            {/* 5-Column Balance KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Total Equity</div>
                <div className="text-sm font-semibold text-[#F8FAFC] mt-1">
                  {formatMoney(metrics.totalEquity, displayCurrency, { hide: hideBalances })}
                </div>
                <div className={`text-[10px] ${metrics.change24hPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                  {formatPct(metrics.change24hPct)} 24h
                </div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Available Cash</div>
                <div className="text-sm font-semibold text-[#F0B90B] mt-1">
                  {formatMoney(cashUsdt, displayCurrency, { hide: hideBalances })}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Free buying power</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Spot Crypto</div>
                <div className="text-sm font-semibold text-[#38BDF8] mt-1">
                  {formatMoney(metrics.spotValue, displayCurrency, { hide: hideBalances })}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">{spotHoldings.length} assets</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">US Stocks &amp; ETFs</div>
                <div className="text-sm font-semibold text-[#F59E0B] mt-1">
                  {formatMoney(metrics.stockValue, displayCurrency, { hide: hideBalances })}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">{stockHoldings.length} positions</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Futures + P2P Lock</div>
                <div className="text-sm font-semibold text-[#0ECB81] mt-1">
                  {formatMoney(metrics.futuresMargin + metrics.p2pEscrowValue, displayCurrency, { hide: hideBalances })}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Margin &amp; escrow</div>
              </div>
            </div>

            {/* Allocation Chart + Instant Deposit/Withdraw Ticket */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 rounded-lg border border-white/[0.07] bg-[#06070A] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#F8FAFC]">Wallet Allocation Breakdown</span>
                  <span className="font-mono text-[11px] text-[#848E9C]">Weight % of capital</span>
                </div>
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart data={allocationBuckets} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 0 }}>
                      <CartesianGrid stroke="rgba(255,255,255,0.05)" horizontal={false} />
                      <XAxis
                        type="number"
                        domain={[0, 100]}
                        tick={{ fill: '#6E7785', fontSize: 10 }}
                        tickFormatter={(v) => `${v}%`}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        type="category"
                        dataKey="label"
                        width={116}
                        tick={{ fill: '#CBD5E1', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                        contentStyle={{
                          backgroundColor: '#0B0E13',
                          border: '1px solid rgba(255,255,255,0.12)',
                          borderRadius: '8px',
                          fontSize: '11px',
                        }}
                        formatter={(val: unknown, _name: unknown, props: { payload?: { value: number } }) => [
                          `${Number(val).toFixed(1)}% (${formatMoney(props?.payload?.value ?? 0, displayCurrency, { hide: hideBalances })})`,
                          'Allocation',
                        ]}
                      />
                      <Bar dataKey="pct" radius={[0, 4, 4, 0]} barSize={16}>
                        {allocationBuckets.map((entry) => (
                          <Cell key={entry.key} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <form
                onSubmit={handleTransferSubmit}
                className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4 space-y-3"
              >
                <div className="grid grid-cols-2 gap-1 rounded-md border border-white/[0.08] bg-[#0B0E13] p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setTransferType('DEPOSIT')}
                    className={`inline-flex items-center justify-center gap-1 py-1.5 rounded font-medium cursor-pointer ${
                      transferType === 'DEPOSIT' ? 'bg-[#0ECB81] text-[#06070A] font-semibold' : 'text-[#848E9C]'
                    }`}
                  >
                    <ArrowDownLeft className="w-3.5 h-3.5" />
                    Deposit
                  </button>
                  <button
                    type="button"
                    onClick={() => setTransferType('WITHDRAW')}
                    className={`inline-flex items-center justify-center gap-1 py-1.5 rounded font-medium cursor-pointer ${
                      transferType === 'WITHDRAW' ? 'bg-[#F0B90B] text-[#06070A] font-semibold' : 'text-[#848E9C]'
                    }`}
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    Withdraw
                  </button>
                </div>

                <div className="text-xs">
                  <div className="flex items-center justify-between text-[11px] text-[#848E9C] mb-1">
                    <span>Amount (USDT)</span>
                    <span className="font-mono tabular-nums">
                      Avail {formatMoney(cashUsdt, 'USDT', { hide: hideBalances, compact: true })}
                    </span>
                  </div>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    required
                    className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-3 py-2 font-mono tabular-nums text-[#F8FAFC]"
                  />
                  <div className="mt-1.5 flex items-center gap-1">
                    {[250, 1000, 5000, 10000].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setTransferAmount(String(amt))}
                        className="flex-1 py-1 rounded border border-white/[0.07] bg-[#0B0E13] hover:bg-white/[0.06] text-[10px] font-mono text-[#9DA7B5] cursor-pointer"
                      >
                        ${amt >= 1000 ? `${amt / 1000}k` : amt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="text-xs">
                  <label className="block text-[11px] text-[#848E9C] mb-1">Reference Note (optional)</label>
                  <input
                    type="text"
                    value={transferNote}
                    onChange={(e) => setTransferNote(e.target.value)}
                    placeholder={transferType === 'DEPOSIT' ? 'M-Pesa float top-up' : 'Treasury sweep'}
                    className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-[#EAECEF]"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold transition-colors cursor-pointer"
                >
                  {transferType === 'DEPOSIT' ? 'Credit USDT Balance' : 'Process Withdrawal'}
                </button>
              </form>
            </div>

            {/* Unified Spot + Equity Holdings Table */}
            <div className="rounded-lg border border-white/[0.07] bg-[#06070A] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F8FAFC]">
                  Asset Balances ({unifiedHoldings.length})
                </span>
                <div className="flex items-center gap-1 text-[11px]">
                  {(['ALL', 'SPOT', 'STOCKS'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setHoldingFilter(k)}
                      className={`px-2 py-1 rounded font-mono cursor-pointer ${
                        holdingFilter === k ? 'bg-white/[0.11] text-[#F8FAFC]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      {k === 'STOCKS' ? 'EQUITIES' : k}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono tabular-nums">
                  <thead className="border-b border-white/[0.06] font-sans text-[11px] text-[#6E7785]">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Asset</th>
                      <th className="py-2.5 px-3 font-medium">Desk</th>
                      <th className="py-2.5 px-3 font-medium text-right">Quantity</th>
                      <th className="py-2.5 px-3 font-medium text-right">Avg Entry</th>
                      <th className="py-2.5 px-3 font-medium text-right">Live Price</th>
                      <th className="py-2.5 px-3 font-medium text-right">Value</th>
                      <th className="py-2.5 px-3 font-medium text-right">Weight</th>
                      <th className="py-2.5 px-3 font-medium text-right">Unrealized PnL</th>
                      <th className="py-2.5 px-4 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {unifiedHoldings.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center font-sans text-xs text-[#848E9C]">
                          No holdings in this category.
                        </td>
                      </tr>
                    ) : (
                      unifiedHoldings.map((row) => (
                        <tr key={`${row.kind}-${row.symbol}`} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <div className="text-[#F8FAFC] font-semibold">{row.displaySymbol}</div>
                            <div className="font-sans text-[10px] text-[#6E7785]">{row.name}</div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-[#9DA7B5]">{row.kind}</td>
                          <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                            {hideBalances ? '••••' : row.quantity.toFixed(row.quantity < 1 ? 5 : 3)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#848E9C]">
                            ${formatPrice(row.avgEntry, row.decimals)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                            ${formatPrice(row.price, row.decimals)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#F8FAFC] font-medium">
                            {formatMoney(row.value, displayCurrency, { hide: hideBalances })}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#848E9C]">
                            {row.weightPct.toFixed(1)}%
                          </td>
                          <td className={`py-2.5 px-3 text-right whitespace-nowrap ${row.pnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                            <div>{formatMoney(row.pnl, displayCurrency, { signed: true, hide: hideBalances })}</div>
                            <div className="text-[10px]">{formatPct(row.pnlPct)}</div>
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap font-sans">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onJumpToModule(row.kind === 'SPOT' ? 'spot' : 'stocks', row.symbol)}
                                className="px-2 py-1 rounded border border-white/[0.1] text-[11px] text-[#CBD5E1] hover:bg-white/[0.06] cursor-pointer"
                              >
                                Trade
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const qty = row.quantity * 0.25;
                                  if (row.kind === 'SPOT') {
                                    executeSpotOrder({ symbol: row.symbol, side: 'SELL', baseQty: qty });
                                  } else {
                                    executeStockOrder({ symbol: row.symbol, side: 'SELL', shares: qty });
                                  }
                                }}
                                className="px-2 py-1 rounded border border-[#F6465D]/30 text-[11px] text-[#F6465D] hover:bg-[#F6465D]/10 cursor-pointer"
                                title="Trim 25% of holding to USDT"
                              >
                                Trim 25%
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ================= STAGE 2.4: PROFIT & LOSS ================= */}
        {activeStage === 'pnl' && (
          <div className="p-4 sm:p-5 space-y-5">
            {/* 5-Column PnL KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Net 24h PnL</div>
                <div className={`text-sm font-semibold mt-1 ${metrics.netPnlToday >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                  {formatMoney(metrics.netPnlToday, displayCurrency, { signed: true, hide: hideBalances })}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">{formatPct(metrics.change24hPct)} return</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Realized Today</div>
                <div className={`text-sm font-semibold mt-1 ${metrics.realizedPnlToday >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                  {formatMoney(metrics.realizedPnlToday, displayCurrency, { signed: true, hide: hideBalances })}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">{metrics.closedCountToday} closed trades</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Unrealized PnL</div>
                <div className={`text-sm font-semibold mt-1 ${metrics.unrealizedPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                  {formatMoney(metrics.unrealizedPnl, displayCurrency, { signed: true, hide: hideBalances })}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Live mark-to-market</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Win Rate / W-L</div>
                <div className="text-sm font-semibold text-[#F8FAFC] mt-1">
                  {metrics.winRate.toFixed(1)}%
                </div>
                <div className="text-[10px]">
                  <span className="text-[#0ECB81]">{metrics.winsToday}W</span>
                  {' / '}
                  <span className="text-[#F6465D]">{metrics.lossesToday}L</span>
                </div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Profit Factor</div>
                <div className="text-sm font-semibold text-[#F0B90B] mt-1">
                  {Number.isFinite(metrics.profitFactor) ? metrics.profitFactor.toFixed(2) : '∞'}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">
                  Fees {formatMoney(metrics.totalFeesToday, displayCurrency, { hide: hideBalances })}
                </div>
              </div>
            </div>

            {/* Dual PnL Charts */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F8FAFC]">24-Hour Performance Curve</span>
                  <div className="flex items-center gap-1 text-[11px]">
                    {(
                      [
                        ['netPnl', 'Net PnL'],
                        ['realized', 'Realized'],
                        ['equity', 'Equity'],
                      ] as const
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPnlCurveMode(m)}
                        className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                          pnlCurveMode === m ? 'bg-white/[0.12] text-[#F8FAFC]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <AreaChart data={pnlCurveData} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="l2PnlGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop
                            offset="0%"
                            stopColor={pnlCurveMode === 'equity' ? '#F0B90B' : metrics.netPnlToday >= 0 ? '#0ECB81' : '#F6465D'}
                            stopOpacity={0.32}
                          />
                          <stop
                            offset="100%"
                            stopColor={pnlCurveMode === 'equity' ? '#F0B90B' : metrics.netPnlToday >= 0 ? '#0ECB81' : '#F6465D'}
                            stopOpacity={0}
                          />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: '#6E7785', fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
                      <YAxis
                        tick={{ fill: '#6E7785', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        width={58}
                        domain={['auto', 'auto']}
                      />
                      {pnlCurveMode !== 'equity' && <ReferenceLine y={0} stroke="rgba(255,255,255,0.18)" strokeDasharray="3 3" />}
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0B0E13',
                          border: '1px solid rgba(255,255,255,0.12)',
                          borderRadius: '8px',
                          fontSize: '11px',
                        }}
                        formatter={(val: unknown) => [
                          hideBalances ? '••••••' : `${displayCurrency === 'KES' ? 'KES ' : '$'}${Number(val).toLocaleString()}`,
                          pnlCurveMode === 'equity' ? 'Equity' : pnlCurveMode === 'realized' ? 'Realized' : 'Net PnL',
                        ]}
                      />
                      <Area
                        type="monotone"
                        dataKey={pnlCurveMode}
                        stroke={pnlCurveMode === 'equity' ? '#F0B90B' : metrics.netPnlToday >= 0 ? '#0ECB81' : '#F6465D'}
                        strokeWidth={2}
                        fill="url(#l2PnlGrad)"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#F8FAFC]">Realized PnL by Market Desk</span>
                  <span className="font-mono text-[11px] text-[#848E9C]">{displayCurrency}</span>
                </div>
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart data={deskAttribution} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: '#CBD5E1', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: '#6E7785', fontSize: 10 }} axisLine={false} tickLine={false} width={56} />
                      <ReferenceLine y={0} stroke="rgba(255,255,255,0.18)" />
                      <Tooltip
                        cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                        contentStyle={{
                          backgroundColor: '#0B0E13',
                          border: '1px solid rgba(255,255,255,0.12)',
                          borderRadius: '8px',
                          fontSize: '11px',
                        }}
                        formatter={(val: unknown) => [
                          hideBalances
                            ? '••••••'
                            : `${Number(val) >= 0 ? '+' : ''}${displayCurrency === 'KES' ? 'KES ' : '$'}${Number(val).toLocaleString()}`,
                          'Realized PnL',
                        ]}
                      />
                      <Bar dataKey="dispRealized" radius={[4, 4, 0, 0]} barSize={36} isAnimationActive={false}>
                        {deskAttribution.map((d) => (
                          <Cell key={d.key} fill={d.realized >= 0 ? '#0ECB81' : '#F6465D'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            {/* Expectancy & Quality Metrics Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono tabular-nums text-xs">
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
                <div className="font-sans text-[11px] text-[#6E7785]">Best Trade</div>
                <div className="mt-1 text-[#0ECB81] font-semibold">
                  {formatMoney(metrics.bestTrade, displayCurrency, { signed: true, hide: hideBalances })}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
                <div className="font-sans text-[11px] text-[#6E7785]">Worst Trade</div>
                <div className="mt-1 text-[#F6465D] font-semibold">
                  {formatMoney(metrics.worstTrade, displayCurrency, { signed: true, hide: hideBalances })}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
                <div className="font-sans text-[11px] text-[#6E7785]">Avg Win</div>
                <div className="mt-1 text-[#0ECB81] font-medium">
                  {formatMoney(metrics.avgWin, displayCurrency, { signed: true, hide: hideBalances })}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
                <div className="font-sans text-[11px] text-[#6E7785]">Avg Loss</div>
                <div className="mt-1 text-[#F6465D] font-medium">
                  {formatMoney(-metrics.avgLoss, displayCurrency, { signed: true, hide: hideBalances })}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
                <div className="font-sans text-[11px] text-[#6E7785]">Expectancy</div>
                <div className={`mt-1 font-semibold ${expectancyStats.expectancy >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                  {formatMoney(expectancyStats.expectancy, displayCurrency, { signed: true, hide: hideBalances })}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
                <div className="font-sans text-[11px] text-[#6E7785]">Payoff / Fee %</div>
                <div className="mt-1 text-[#EAECEF] font-medium">
                  {expectancyStats.payoffRatio.toFixed(2)}x · {expectancyStats.feePct.toFixed(2)}%
                </div>
              </div>
            </div>

            {/* Per-Desk Attribution Table */}
            <div className="overflow-x-auto border border-white/[0.07] rounded-lg">
              <table className="w-full text-left text-xs font-mono tabular-nums">
                <thead className="bg-[#06070A] border-b border-white/[0.07] font-sans text-[11px] text-[#6E7785]">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Desk</th>
                    <th className="py-2.5 px-3 font-medium text-right">Trades</th>
                    <th className="py-2.5 px-3 font-medium text-right">W / L</th>
                    <th className="py-2.5 px-3 font-medium text-right">Win Rate</th>
                    <th className="py-2.5 px-3 font-medium text-right">Gross Profit</th>
                    <th className="py-2.5 px-3 font-medium text-right">Gross Loss</th>
                    <th className="py-2.5 px-3 font-medium text-right">Fees</th>
                    <th className="py-2.5 px-3 font-medium text-right">Realized</th>
                    <th className="py-2.5 px-3 font-medium text-right">Unrealized</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total Impact</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {deskAttribution.map((d) => (
                    <tr key={d.key} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-4 font-sans font-medium text-[#F8FAFC]">{d.label}</td>
                      <td className="py-2.5 px-3 text-right text-[#CBD5E1]">{d.trades}</td>
                      <td className="py-2.5 px-3 text-right">
                        <span className="text-[#0ECB81]">{d.wins}W</span>
                        {' / '}
                        <span className="text-[#F6465D]">{d.losses}L</span>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#EAECEF]">{d.winRate.toFixed(1)}%</td>
                      <td className="py-2.5 px-3 text-right text-[#0ECB81]">
                        {formatMoney(d.grossProfit, displayCurrency, { hide: hideBalances })}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#F6465D]">
                        {formatMoney(-d.grossLoss, displayCurrency, { hide: hideBalances })}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#848E9C]">
                        {formatMoney(d.fees, displayCurrency, { hide: hideBalances })}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-medium ${d.realized >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                        {formatMoney(d.realized, displayCurrency, { signed: true, hide: hideBalances })}
                      </td>
                      <td className={`py-2.5 px-3 text-right ${d.unrealized >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                        {d.unrealized === 0 ? '—' : formatMoney(d.unrealized, displayCurrency, { signed: true, hide: hideBalances })}
                      </td>
                      <td className={`py-2.5 px-4 text-right font-semibold ${d.totalImpact >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                        {formatMoney(d.totalImpact, displayCurrency, { signed: true, hide: hideBalances })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ================= STAGE 2.5: TRADING RECORD ================= */}
        {activeStage === 'record' && (
          <div className="p-4 sm:p-5 space-y-5">
            {/* KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Matching Records</div>
                <div className="text-sm font-semibold text-[#F8FAFC] mt-1">
                  {recordStats.count} <span className="text-[#6E7785] font-normal">/ {tradeHistory.length}</span>
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Click row for details</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Filtered Volume</div>
                <div className="text-sm font-semibold text-[#EAECEF] mt-1">
                  {formatMoney(recordStats.volume, displayCurrency, { hide: hideBalances, compact: true })}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Excluding transfers</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Filtered Realized</div>
                <div className={`text-sm font-semibold mt-1 ${recordStats.realized >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                  {formatMoney(recordStats.realized, displayCurrency, { signed: true, hide: hideBalances })}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Net PnL</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Filtered W / L</div>
                <div className="text-sm font-semibold text-[#F8FAFC] mt-1">
                  <span className="text-[#0ECB81]">{recordStats.wins}W</span>
                  {' / '}
                  <span className="text-[#F6465D]">{recordStats.losses}L</span>
                </div>
                <div className="text-[10px] text-[#848E9C]">{recordStats.winRate.toFixed(1)}% win rate</div>
              </div>
              <div className="p-3.5">
                <div className="font-sans text-[11px] text-[#848E9C]">Filtered Fees</div>
                <div className="text-sm font-semibold text-[#F0B90B] mt-1">
                  {formatMoney(recordStats.fees, displayCurrency, { hide: hideBalances })}
                </div>
                <div className="text-[10px] font-sans text-[#6E7785]">Maker / taker paid</div>
              </div>
            </div>

            {/* Filter & Search Bar */}
            <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/[0.07] bg-[#06070A] p-1">
                  {(['ALL', 'FUTURES', 'SPOT', 'STOCKS', 'P2P', 'TRANSFER'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setRecCategory(cat)}
                      className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer ${
                        recCategory === cat ? 'bg-white/[0.11] text-[#F8FAFC]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <select
                  value={recOutcome}
                  onChange={(e) => setRecOutcome(e.target.value as typeof recOutcome)}
                  aria-label="Filter by outcome"
                  className="rounded-lg border border-white/[0.09] bg-[#06070A] px-2.5 py-1.5 text-xs font-mono text-[#EAECEF]"
                >
                  <option value="ALL">All Outcomes</option>
                  <option value="WIN">Wins Only</option>
                  <option value="LOSS">Losses Only</option>
                  <option value="NEUTRAL">Neutral / Open</option>
                </select>

                <select
                  value={recWindow}
                  onChange={(e) => setRecWindow(e.target.value as typeof recWindow)}
                  aria-label="Filter by window"
                  className="rounded-lg border border-white/[0.09] bg-[#06070A] px-2.5 py-1.5 text-xs font-mono text-[#EAECEF]"
                >
                  <option value="ALL">All Time</option>
                  <option value="TODAY">Today Only</option>
                </select>

                <select
                  value={recSort}
                  onChange={(e) => setRecSort(e.target.value as typeof recSort)}
                  aria-label="Sort trading records"
                  className="rounded-lg border border-white/[0.09] bg-[#06070A] px-2.5 py-1.5 text-xs font-mono text-[#EAECEF]"
                >
                  <option value="NEWEST">Newest First</option>
                  <option value="PNL_HIGH">Highest PnL</option>
                  <option value="PNL_LOW">Lowest PnL</option>
                  <option value="NOTIONAL">Largest Size</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 sm:flex-initial">
                  <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={recSearch}
                    onChange={(e) => setRecSearch(e.target.value)}
                    placeholder="Search symbol, ID, note…"
                    className="w-full sm:w-52 rounded-lg border border-white/[0.09] bg-[#06070A] pl-8 pr-3 py-1.5 text-xs text-[#EAECEF]"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleExportRecordsCsv}
                  disabled={filteredRecords.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] hover:bg-white/[0.05] disabled:opacity-40 text-xs text-[#CBD5E1] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
              </div>
            </div>

            {/* Full Trading Record Table */}
            <div className="overflow-x-auto border border-white/[0.07] rounded-lg max-h-[500px] overflow-y-auto">
              <table className="w-full text-left text-xs font-mono tabular-nums">
                <thead className="sticky top-0 bg-[#06070A] border-b border-white/[0.07] font-sans text-[11px] text-[#6E7785]">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">ID / Time</th>
                    <th className="py-2.5 px-3 font-medium">Market</th>
                    <th className="py-2.5 px-3 font-medium">Symbol</th>
                    <th className="py-2.5 px-3 font-medium">Side</th>
                    <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                    <th className="py-2.5 px-3 font-medium text-right">Entry → Exit</th>
                    <th className="py-2.5 px-3 font-medium text-right">Notional</th>
                    <th className="py-2.5 px-3 font-medium text-right">Fee</th>
                    <th className="py-2.5 px-3 font-medium text-right">Realized PnL</th>
                    <th className="py-2.5 px-3 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-10 text-center font-sans text-xs text-[#848E9C]">
                        No trades match the active filters.
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((tr) => {
                      const isExpanded = expandedTradeId === tr.id;
                      const isBuy = tr.side === 'LONG' || tr.side === 'BUY' || tr.side === 'DEPOSIT';
                      return (
                        <React.Fragment key={tr.id}>
                          <tr
                            onClick={() => setExpandedTradeId(isExpanded ? null : tr.id)}
                            className="hover:bg-white/[0.03] cursor-pointer"
                          >
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="text-[#CBD5E1]">{tr.id}</div>
                              <div className="text-[10px] text-[#6E7785]">{formatDateTime(tr.timestamp)}</div>
                            </td>
                            <td className="py-2.5 px-3 text-[11px] text-[#9DA7B5] whitespace-nowrap">{tr.category}</td>
                            <td className="py-2.5 px-3 text-[#F8FAFC] font-medium whitespace-nowrap">{tr.symbol}</td>
                            <td className={`py-2.5 px-3 whitespace-nowrap ${isBuy ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                              {tr.side}
                              {tr.leverage ? ` ${tr.leverage}x` : ''}
                            </td>
                            <td className="py-2.5 px-3 text-right text-[#EAECEF] whitespace-nowrap">
                              {hideBalances ? '••' : tr.quantity.toLocaleString('en-US', { maximumFractionDigits: 4 })}
                            </td>
                            <td className="py-2.5 px-3 text-right text-[#9DA7B5] whitespace-nowrap">
                              {formatPrice(tr.entryPrice, tr.entryPrice < 10 ? 4 : 2)}
                              {tr.exitPrice !== undefined && ` → ${formatPrice(tr.exitPrice, tr.exitPrice < 10 ? 4 : 2)}`}
                            </td>
                            <td className="py-2.5 px-3 text-right text-[#EAECEF] whitespace-nowrap">
                              {formatMoney(tr.notional, displayCurrency, { hide: hideBalances })}
                            </td>
                            <td className="py-2.5 px-3 text-right text-[#848E9C] whitespace-nowrap">
                              {tr.fee > 0 ? formatMoney(tr.fee, displayCurrency, { hide: hideBalances }) : '—'}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-medium whitespace-nowrap ${
                                tr.realizedPnl > 0
                                  ? 'text-[#0ECB81]'
                                  : tr.realizedPnl < 0
                                    ? 'text-[#F6465D]'
                                    : 'text-[#848E9C]'
                              }`}
                            >
                              {tr.realizedPnl === 0
                                ? '—'
                                : formatMoney(tr.realizedPnl, displayCurrency, { signed: true, hide: hideBalances })}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-[11px]">
                              <span
                                className={
                                  tr.outcome === 'WIN'
                                    ? 'text-[#0ECB81]'
                                    : tr.outcome === 'LOSS'
                                      ? 'text-[#F6465D]'
                                      : 'text-[#848E9C]'
                                }
                              >
                                {tr.outcome}
                              </span>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-[#06070A]">
                              <td colSpan={10} className="px-4 py-2.5 font-sans text-[11px] text-[#9DA7B5]">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span>
                                    <span className="text-[#6E7785]">Execution Note:</span>{' '}
                                    {tr.note || 'Standard desk execution'} ·{' '}
                                    <span className="font-mono text-[#6E7785]">{safeIsoDate(tr.timestamp)}</span>
                                  </span>
                                  <span>{tr.isToday ? 'Counted in 24h session' : 'Historical archive'}</span>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E7785]">
              <span>Synchronized in real time across Futures, Spot, US Stocks &amp; ETFs, and P2P escrow settlements.</span>
              <button
                type="button"
                onClick={onGoToLevel3}
                className="inline-flex items-center gap-1 text-[#0ECB81] hover:underline cursor-pointer"
              >
                Continue to Level 3 Control
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
