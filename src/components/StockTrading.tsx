import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  Building2,
  ClipboardCheck,
  Eye,
  Globe2,
  PieChart as PieChartIcon,
  Search,
  Star,
} from 'lucide-react';
import { StockAsset, Timeframe } from '../types/trading';
import { TradingStore } from '../store/useTradingStore';
import { binanceApi, getOperatorToken } from '../services/binanceClient';
import { CandlestickChart, PriceLineOverlay } from './CandlestickChart';
import { analyzeCandles, computeATR, computeTrendAndSupportResistance } from '../utils/indicators';
import { KES_PER_USDT, formatMoney, formatPct } from '../utils/format';
import {
  computeFundamentalScore,
  equityFxToUsd,
  formatEquityPrice,
  formatEquityShortPrice,
  getFundamentalProfile,
  isNseAsset,
  loadNseEnabled,
  saveNseEnabled,
} from '../utils/equityFundamentals';
import {
  StockAnalyticsDeck,
  StockToolTab,
  computeStockPivots,
} from './stocks/StockAnalyticsDeck';

export type StockSidebarFilter = 'ALL' | 'STOCK' | 'ETF' | 'NSE' | 'WATCHLIST';

interface StockTradingProps {
  store: TradingStore;
  initialSymbol?: string;
  initialFilter?: StockSidebarFilter;
  activeBrokerLabel?: string;
  isBinanceBStocks?: boolean;
  liveQuoteSymbols?: Set<string>;
  onOpenBrokerConnections?: () => void;
}

type SidebarFilter = StockSidebarFilter;
type OrderType = 'MARKET' | 'LIMIT';
type InputMode = 'CASH' | 'SHARES';

const QUICK_US = ['NVDA', 'AAPL', 'MSFT', 'GOOGL', 'SPY', 'QQQ', 'VOO', 'SCHD'];
const QUICK_NSE = ['SCOM', 'EQTY', 'KCB', 'EABL'];

interface StockAutomationPlan {
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  takeProfit1: number;
  takeProfit2: number;
  stopLoss: number;
  riskReward: number;
}

export const StockTrading: React.FC<StockTradingProps> = ({
  store,
  initialSymbol,
  initialFilter,
  activeBrokerLabel,
  isBinanceBStocks = false,
  liveQuoteSymbols,
  onOpenBrokerConnections,
}) => {
  const {
    stocks,
    stockMap,
    stockHoldings,
    stockAlerts,
    cashUsdt,
    favorites,
    toggleFavorite,
    displayCurrency,
    hideBalances,
    executeStockOrder,
    applyLiveEquityCandles,
    metrics,
  } = store;

  const [nseEnabled, setNseEnabled] = useState<boolean>(() =>
    initialFilter === 'NSE' ? true : loadNseEnabled()
  );
  const [selectedSymbol, setSelectedSymbol] = useState(() => {
    if (initialSymbol) return initialSymbol;
    if (initialFilter === 'ETF') return 'SPY';
    if (initialFilter === 'NSE') return 'SCOM';
    return 'NVDA';
  });
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>(initialFilter ?? 'ALL');
  const [search, setSearch] = useState('');
  const [timeframe, setTimeframe] = useState<Timeframe>('1H');

  // Sync external tab filter switches from MultiMarketHub
  const lastInitialFilterRef = useRef<SidebarFilter | undefined>(initialFilter);
  useEffect(() => {
    if (!initialFilter || lastInitialFilterRef.current === initialFilter) return;
    lastInitialFilterRef.current = initialFilter;
    setSidebarFilter(initialFilter);
    if (initialFilter === 'NSE') {
      setNseEnabled(true);
      saveNseEnabled(true);
      setSelectedSymbol((prev) => {
        const cur = stockMap.get(prev);
        return cur && isNseAsset(cur) ? prev : 'SCOM';
      });
    } else if (initialFilter === 'ETF') {
      setSelectedSymbol((prev) => {
        const cur = stockMap.get(prev);
        return cur && cur.assetType === 'ETF' ? prev : 'SPY';
      });
    } else if (initialFilter === 'STOCK') {
      setSelectedSymbol((prev) => {
        const cur = stockMap.get(prev);
        return cur && !isNseAsset(cur) && cur.assetType === 'STOCK' ? prev : 'NVDA';
      });
    }
  }, [initialFilter, stockMap]);

  // Also sync external initialSymbol jumps from MultiMarketHub overview
  useEffect(() => {
    if (initialSymbol) {
      setSelectedSymbol(initialSymbol);
    }
  }, [initialSymbol]);

  // Hydrate real Yahoo Finance OHLCV candlestick history for US Stocks & ETFs (once per symbol+tf)
  const loadedChartKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const cur = stockMap.get(selectedSymbol);
    if (!cur || isNseAsset(cur)) return;
    const key = `${cur.symbol}:${timeframe}`;
    if (loadedChartKeysRef.current.has(key)) return;
    loadedChartKeysRef.current.add(key);
    let cancelled = false;
    void binanceApi.getEquityChart(cur.symbol, timeframe).then((res) => {
      if (cancelled || !res.ok || !res.data.candles.length) {
        loadedChartKeysRef.current.delete(key);
        return;
      }
      applyLiveEquityCandles(cur.symbol, res.data.candles, timeframe);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedSymbol, timeframe, stockMap, applyLiveEquityCandles]);

  // Order ticket state
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [limitPriceInput, setLimitPriceInput] = useState('');
  const [inputMode, setInputMode] = useState<InputMode>('CASH');
  const [amountInput, setAmountInput] = useState('1000');

  // Chart overlays & 5-pillar deck state
  const [activeToolTab, setActiveToolTab] = useState<StockToolTab>('markets');
  const [showBuySellOnChart, setShowBuySellOnChart] = useState(true);
  const [showPivotsOnChart, setShowPivotsOnChart] = useState(false);
  const [showSwingOnChart, setShowSwingOnChart] = useState(false);
  const [showTargetOnChart, setShowTargetOnChart] = useState(false);
  const [alertDraftSymbol, setAlertDraftSymbol] = useState<string | null>(null);
  const [queueBusy, setQueueBusy] = useState(false);

  const deckRef = useRef<HTMLDivElement>(null);
  const ticketRef = useRef<HTMLFormElement>(null);

  const visibleStocks = useMemo(
    () => (nseEnabled ? stocks : stocks.filter((s) => !isNseAsset(s))),
    [stocks, nseEnabled]
  );

  const stock = useMemo(() => {
    const found = stockMap.get(selectedSymbol);
    if (found && (nseEnabled || !isNseAsset(found))) return found;
    return visibleStocks[0] ?? stocks[0];
  }, [stockMap, selectedSymbol, nseEnabled, visibleStocks, stocks]);

  const isNse = isNseAsset(stock);
  const fxToUsd = equityFxToUsd(stock);
  const isFav = favorites.includes(stock.symbol);
  const safeOpen = stock.open24h > 0 ? stock.open24h : stock.price || 1;
  const safePrice = stock.price > 0 ? stock.price : 1;
  const change24h = ((stock.price - safeOpen) / safeOpen) * 100;
  const changeAmt = stock.price - stock.open24h;
  const holding = stockHoldings.find((h) => h.symbol === stock.symbol);

  const tech = useMemo(() => analyzeCandles(stock.candles), [stock.candles]);
  const trendSr = useMemo(
    () => computeTrendAndSupportResistance(stock.candles, stock.price, stock.high24h, stock.low24h),
    [stock.candles, stock.price, stock.high24h, stock.low24h]
  );
  const pivots = useMemo(() => computeStockPivots(stock), [stock]);
  const fundScore = useMemo(
    () => computeFundamentalScore(stock, getFundamentalProfile(stock)),
    [stock]
  );

  const autoPlan = useMemo<StockAutomationPlan>(() => {
    const price = stock.price > 0 ? stock.price : 1;
    const atrRaw = computeATR(stock.candles, 14);
    const atr = atrRaw > 0 ? Math.max(atrRaw, price * 0.008) : price * 0.018;
    const direction: 'LONG' | 'SHORT' = side === 'SELL' ? 'SHORT' : 'LONG';
    const support =
      trendSr.nearestSupport?.price && trendSr.nearestSupport.price < price * 1.01
        ? trendSr.nearestSupport.price
        : Math.min(pivots.s1, stock.low24h || price * 0.978);
    const resistance =
      trendSr.nearestResistance?.price && trendSr.nearestResistance.price > price * 1.005
        ? trendSr.nearestResistance.price
        : Math.max(pivots.r1, stock.high24h || price * 1.03);

    if (direction === 'SHORT') {
      const stopLoss = Number(Math.max(resistance, price + atr * 1.4).toFixed(2));
      const riskPerShare = Math.max(stopLoss - price, atr * 0.9);
      const takeProfit1 = Number(Math.max(0.01, price - riskPerShare * 1.5).toFixed(2));
      const takeProfit2 = Number(Math.max(0.01, price - riskPerShare * 2.6).toFixed(2));
      const riskReward = Number(((price - takeProfit2) / Math.max(0.01, stopLoss - price)).toFixed(2));
      return { direction, entryPrice: Number(price.toFixed(2)), takeProfit1, takeProfit2, stopLoss, riskReward };
    }

    const stopLoss = Number(Math.min(support, price - atr * 1.4).toFixed(2));
    const riskPerShare = Math.max(price - stopLoss, atr * 0.9);
    const takeProfit1 = Number((price + riskPerShare * 1.5).toFixed(2));
    const takeProfit2 = Number((price + riskPerShare * 2.6).toFixed(2));
    const riskReward = Number(((takeProfit2 - price) / Math.max(0.01, price - stopLoss)).toFixed(2));
    return { direction, entryPrice: Number(price.toFixed(2)), takeProfit1, takeProfit2, stopLoss, riskReward };
  }, [stock, side, trendSr, pivots]);

  const usStockCount = useMemo(
    () => stocks.filter((s) => !isNseAsset(s) && s.assetType === 'STOCK').length,
    [stocks]
  );
  const etfCount = useMemo(
    () => stocks.filter((s) => s.assetType === 'ETF').length,
    [stocks]
  );
  const nseCount = useMemo(
    () => stocks.filter((s) => isNseAsset(s)).length,
    [stocks]
  );
  const starredStockCount = useMemo(
    () => visibleStocks.filter((s) => favorites.includes(s.symbol)).length,
    [visibleStocks, favorites]
  );
  const activeAlertCount = useMemo(
    () => stockAlerts.filter((a) => a.status === 'ACTIVE').length,
    [stockAlerts]
  );

  const handleToggleNseEnabled = () => {
    setNseEnabled((prev) => {
      const next = !prev;
      saveNseEnabled(next);
      if (!next) {
        if (sidebarFilter === 'NSE') setSidebarFilter('ALL');
        const cur = stockMap.get(selectedSymbol);
        if (cur && isNseAsset(cur)) {
          setSelectedSymbol('NVDA');
          setAmountInput('1000');
          setInputMode('CASH');
        }
      }
      return next;
    });
  };

  const filteredStocks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleStocks.filter((s) => {
      if (sidebarFilter === 'STOCK' && (s.assetType !== 'STOCK' || isNseAsset(s))) return false;
      if (sidebarFilter === 'ETF' && s.assetType !== 'ETF') return false;
      if (sidebarFilter === 'NSE' && !isNseAsset(s)) return false;
      if (sidebarFilter === 'WATCHLIST' && !favorites.includes(s.symbol)) return false;
      if (!q) return true;
      return (
        s.symbol.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.sector.toLowerCase().includes(q) ||
        s.exchange.toLowerCase().includes(q)
      );
    });
  }, [visibleStocks, sidebarFilter, favorites, search]);

  const parsedLimit = parseFloat(limitPriceInput);
  const execPrice =
    orderType === 'LIMIT' && Number.isFinite(parsedLimit) && parsedLimit > 0
      ? parsedLimit
      : stock.price;

  const rawAmount = Math.max(0, parseFloat(amountInput) || 0);
  const shares = inputMode === 'SHARES' ? rawAmount : execPrice > 0 ? rawAmount / execPrice : 0;
  const orderValueNative = inputMode === 'CASH' ? rawAmount : rawAmount * execPrice;
  const orderValueUsd = orderValueNative * fxToUsd;

  const estAnnualDividendNative =
    side === 'BUY' && stock.dividendYield > 0 ? orderValueNative * (stock.dividendYield / 100) : 0;
  const estRealizedPnlNative =
    side === 'SELL' && holding && shares > 0
      ? Math.min(holding.quantity, shares) * (execPrice - holding.avgEntry)
      : null;

  const range52Pct = Math.min(
    100,
    Math.max(0, ((stock.price - stock.low52w) / Math.max(0.01, stock.high52w - stock.low52w)) * 100)
  );
  const upsidePct = ((stock.analystTarget - safePrice) / safePrice) * 100;

  // Dynamic chart price line overlays
  const chartPriceLines = useMemo<PriceLineOverlay[]>(() => {
    const lines: PriceLineOverlay[] = [];
    if (holding) {
      lines.push({
        price: holding.avgEntry,
        label: `Avg ${formatEquityPrice(holding.avgEntry, stock)}`,
        color: '#F0B90B',
      });
    }
    if (showTargetOnChart) {
      lines.push({
        price: stock.analystTarget,
        label: `12M PT ${formatEquityShortPrice(stock.analystTarget, stock)}`,
        color: '#38BDF8',
        dashed: true,
      });
    }
    if (showSwingOnChart) {
      trendSr.resistances.slice(0, 2).forEach((z) => {
        lines.push({
          price: z.price,
          label: `${z.label} ${formatEquityPrice(z.price, stock)}`,
          color: '#F6465D',
          dashed: true,
        });
      });
      trendSr.supports.slice(0, 2).forEach((z) => {
        lines.push({
          price: z.price,
          label: `${z.label} ${formatEquityPrice(z.price, stock)}`,
          color: '#0ECB81',
          dashed: true,
        });
      });
    }
    if (showPivotsOnChart) {
      lines.push(
        { price: pivots.r1, label: `R1 ${formatEquityPrice(pivots.r1, stock)}`, color: '#F6465D', dashed: true },
        { price: pivots.pivot, label: `P ${formatEquityPrice(pivots.pivot, stock)}`, color: '#94A3B8', dashed: true },
        { price: pivots.s1, label: `S1 ${formatEquityPrice(pivots.s1, stock)}`, color: '#0ECB81', dashed: true }
      );
    }
    const activeSymAlerts = stockAlerts.filter(
      (a) => a.symbol === stock.symbol && a.status === 'ACTIVE'
    );
    for (const al of activeSymAlerts) {
      lines.push({
        price: al.targetPrice,
        label: `Alert ${al.condition === 'ABOVE' ? '≥' : '≤'} ${formatEquityPrice(al.targetPrice, stock)}`,
        color: al.condition === 'ABOVE' ? '#0ECB81' : '#F6465D',
        dashed: true,
      });
    }
    if (showBuySellOnChart) {
      lines.push(
        {
          price: autoPlan.takeProfit1,
          label: `TP1 ${formatEquityPrice(autoPlan.takeProfit1, stock)}`,
          color: '#38BDF8',
          dashed: true,
        },
        {
          price: autoPlan.takeProfit2,
          label: `TP2 ${formatEquityPrice(autoPlan.takeProfit2, stock)}`,
          color: '#0ECB81',
          dashed: true,
        },
        {
          price: autoPlan.stopLoss,
          label: `SL ${formatEquityPrice(autoPlan.stopLoss, stock)}`,
          color: '#F6465D',
          dashed: true,
        }
      );
    }
    if (orderType === 'LIMIT' && Number.isFinite(parsedLimit) && parsedLimit > 0) {
      lines.push({
        price: parsedLimit,
        label: `Limit ${side === 'BUY' ? 'Buy' : 'Sell'} ${formatEquityPrice(parsedLimit, stock)}`,
        color: side === 'BUY' ? '#0ECB81' : '#F6465D',
      });
    }
    return lines;
  }, [
    holding,
    showTargetOnChart,
    showSwingOnChart,
    trendSr.resistances,
    trendSr.supports,
    stock,
    showPivotsOnChart,
    pivots,
    stockAlerts,
    showBuySellOnChart,
    autoPlan,
    orderType,
    parsedLimit,
    side,
  ]);

  const jumpToDeckTab = (tab: StockToolTab) => {
    setActiveToolTab(tab);
    window.setTimeout(() => {
      deckRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const handleSelectStock = (symbol: string) => {
    const next = stockMap.get(symbol);
    if (!next) return;
    const prevWasNse = isNseAsset(stock);
    const nextIsNse = isNseAsset(next);
    if (nextIsNse && !nseEnabled) {
      setNseEnabled(true);
      saveNseEnabled(true);
    }
    setSelectedSymbol(symbol);
    if (orderType === 'LIMIT') {
      setLimitPriceInput(next.price.toFixed(2));
    }
    if (prevWasNse !== nextIsNse) {
      setInputMode('CASH');
      setAmountInput(nextIsNse ? '25000' : '1000');
    }
  };

  const handlePrefillOrder = (params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    orderType: 'MARKET' | 'LIMIT';
    price?: number;
    dollars?: number;
    shares?: number;
  }) => {
    const next = stockMap.get(params.symbol);
    const targetIsNse = isNseAsset(next);
    if (targetIsNse && !nseEnabled) {
      setNseEnabled(true);
      saveNseEnabled(true);
    }
    setSelectedSymbol(params.symbol);
    setSide(params.side);
    setOrderType(params.orderType);
    if (params.orderType === 'LIMIT' && params.price) {
      setLimitPriceInput(params.price.toFixed(2));
    }
    if (params.dollars !== undefined) {
      setInputMode('CASH');
      setAmountInput(
        targetIsNse ? String(Math.round(params.dollars * KES_PER_USDT)) : String(params.dollars)
      );
    } else if (params.shares !== undefined) {
      setInputMode('SHARES');
      setAmountInput(String(params.shares));
    }
    window.setTimeout(() => {
      ticketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 40);
  };

  const handleSwitchInputMode = (nextMode: InputMode) => {
    if (nextMode === inputMode) return;
    if (nextMode === 'SHARES') {
      setAmountInput(
        shares > 0
          ? Number(shares.toFixed(isNse ? 0 : 3)).toString()
          : isNse
            ? '500'
            : '5'
      );
    } else {
      setAmountInput(
        orderValueNative > 0 ? orderValueNative.toFixed(0) : isNse ? '25000' : '1000'
      );
    }
    setInputMode(nextMode);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (shares <= 0) return;
    executeStockOrder({
      symbol: stock.symbol,
      side,
      shares: Number(shares.toFixed(isNse ? 2 : 6)),
      limitPrice:
        orderType === 'LIMIT' && Number.isFinite(parsedLimit) && parsedLimit > 0
          ? parsedLimit
          : undefined,
    });
  };

  const handleQueueStockToAutopilot = async () => {
    if (isNse) {
      store.pushToast('NSE Stocks Manual Only', 'Autopilot Stock automation scans US Stocks & ETFs.', 'info');
      return;
    }
    if (!getOperatorToken()) {
      store.pushToast(
        'Unlock Autopilot Session First',
        'Open 24/7 Autopilot and enter your operator passcode to queue Stock plans.',
        'info'
      );
      return;
    }
    setQueueBusy(true);
    const res = await binanceApi.queueApprovalOrder({
      symbol: stock.symbol,
      market: 'STOCKS',
      side,
      orderType: 'MARKET',
      notionalUsdt: orderValueUsd >= 10 ? Number(orderValueUsd.toFixed(2)) : 100,
      leverage: 4,
      entryPrice: autoPlan.entryPrice,
      stopLoss: autoPlan.stopLoss,
      takeProfit: autoPlan.takeProfit2,
      takeProfit1: autoPlan.takeProfit1,
      score: tech.score >= 2 ? 80 : tech.score >= 1 ? 72 : 64,
      mtfLabel: `1H ${tech.emaTrend}`,
      summary: `${stock.symbol} Stock ${autoPlan.direction} Setup: Entry $${autoPlan.entryPrice} · TP1 $${autoPlan.takeProfit1} / TP2 $${autoPlan.takeProfit2} · SL $${autoPlan.stopLoss}`,
      sourceLabel: `Stock Terminal ${autoPlan.direction} Setup`,
    });
    setQueueBusy(false);
    if (!res.ok) {
      store.pushToast(`Queue failed (${stock.symbol})`, res.error, 'error');
      return;
    }
    void store.refreshExecutionMeta();
    store.pushToast(
      `Queued Stock ${autoPlan.direction}: ${stock.symbol}`,
      `Entry $${autoPlan.entryPrice} · TP2 $${autoPlan.takeProfit2} · SL $${autoPlan.stopLoss}`,
      'success'
    );
  };

  const quickPickSymbols = useMemo(
    () => (nseEnabled ? [...QUICK_US, ...QUICK_NSE] : QUICK_US),
    [nseEnabled]
  );

  return (
    <div className="space-y-4">
      {/* Amber-Gold Multi-Market Equities Banner (US Stocks · ETFs · Optional NSE Kenya) */}
      <div className="rounded-xl border border-[#403310] bg-[#1A1506]/85 px-4 sm:px-5 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => toggleFavorite(stock.symbol)}
              aria-label={`Toggle ${stock.symbol} watchlist`}
              className="text-[#848E9C] hover:text-[#F0B90B] transition-colors cursor-pointer shrink-0"
            >
              <Star className={`w-4 h-4 ${isFav ? 'fill-[#F0B90B] text-[#F0B90B]' : ''}`} />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-lg font-bold text-[#F8FAFC]">{stock.symbol}</h2>
                <span
                  className={`text-[11px] font-medium px-1.5 py-0.5 rounded-sm ${
                    isNse
                      ? 'bg-[#143D2B] text-[#6EE7B7]'
                      : stock.assetType === 'ETF'
                        ? 'bg-[#0C4A6E]/70 text-[#7DD3FC]'
                        : 'bg-[#403310] text-[#FCD34D]'
                  }`}
                >
                  {isNse ? 'NSE Share' : stock.assetType === 'ETF' ? 'US ETF' : 'US Stock'}
                </span>
                <span className="text-xs text-[#CBD5E1]">{stock.exchange}</span>
                <span className="text-xs text-[#6E7785]" aria-hidden="true">·</span>
                <span className="text-xs text-[#848E9C]">{stock.sector}</span>
                <span className="text-xs text-[#6E7785] hidden sm:inline" aria-hidden="true">·</span>
                <span className="text-[11px] font-mono text-[#F0B90B]/90 hidden sm:inline">
                  Demo · Live coming soon
                </span>
              </div>
              <div className="text-xs text-[#9DA7B5] truncate">{stock.name}</div>
            </div>

            <div className="font-mono tabular-nums pl-3 border-l border-white/[0.1] shrink-0">
              <div className="text-base sm:text-lg font-semibold text-[#F8FAFC]">
                {formatEquityPrice(stock.price, stock)}
              </div>
              <div className={`text-[11px] ${change24h >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                {changeAmt >= 0 ? '+' : ''}
                {isNse ? `KSh ${changeAmt.toFixed(2)}` : `$${changeAmt.toFixed(2)}`} ({formatPct(change24h)})
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Optional NSE Kenya Additional Market Toggle */}
            <button
              type="button"
              onClick={handleToggleNseEnabled}
              title="Toggle optional Nairobi Securities Exchange (NSE) Kenya market"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                nseEnabled
                  ? 'border-[#0ECB81]/45 bg-[#071A12] text-[#6EE7B7]'
                  : 'border-white/[0.12] bg-[#06070A] text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              <Globe2 className="w-3.5 h-3.5" />
              <span>NSE Market: {nseEnabled ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setAlertDraftSymbol(stock.symbol);
                jumpToDeckTab('watchlist');
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#F0B90B]/35 bg-[#403310]/60 hover:bg-[#403310] text-[#FEF3C7] font-sans text-xs font-medium transition-colors cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5 text-[#F0B90B]" />
              <span>Alert</span>
            </button>
          </div>
        </div>

        {/* Compact Key Stats Strip */}
        <div className="pt-2.5 border-t border-white/[0.08] flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-mono tabular-nums">
          <div>
            <div className="text-[10px] font-sans text-[#848E9C]">
              {stock.assetType === 'ETF' ? 'Fund AUM' : 'Market Cap'}
            </div>
            <div className="text-[#EAECEF]">{stock.marketCap}</div>
          </div>
          <div>
            <div className="text-[10px] font-sans text-[#848E9C]">
              {stock.expenseRatio ? 'Exp. Ratio' : 'P/E Ratio'}
            </div>
            <div className="text-[#EAECEF]">{stock.expenseRatio ?? stock.peRatio}</div>
          </div>
          <div>
            <div className="text-[10px] font-sans text-[#848E9C]">Div Yield</div>
            <div className={stock.dividendYield >= 3 ? 'text-[#F0B90B]' : 'text-[#EAECEF]'}>
              {stock.dividendYield > 0 ? `${stock.dividendYield.toFixed(2)}%` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-sans text-[#848E9C]">Beta</div>
            <div className="text-[#EAECEF]">{stock.beta.toFixed(2)}</div>
          </div>
          <div>
            <div className="text-[10px] font-sans text-[#848E9C]">Quality Grade</div>
            <div className="text-[#0ECB81] font-semibold">
              {fundScore.grade} ({fundScore.total})
            </div>
          </div>
          <div className="min-w-[125px]">
            <div className="flex justify-between text-[10px] text-[#848E9C]">
              <span>52W {formatEquityShortPrice(stock.low52w, stock)}</span>
              <span>{formatEquityShortPrice(stock.high52w, stock)}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-sm bg-white/[0.1] overflow-hidden">
              <div className="h-full bg-[#F0B90B]" style={{ width: `${range52Pct}%` }} />
            </div>
          </div>
          <div>
            <div className="text-[10px] font-sans text-[#848E9C]">12M Target</div>
            <div className="text-[#EAECEF]">
              {formatEquityShortPrice(stock.analystTarget, stock)}{' '}
              <span className={`text-[10px] ${upsidePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                {formatPct(upsidePct)}
              </span>
            </div>
          </div>
          <div className="ml-auto text-[10px] text-[#848E9C] hidden md:block">
            {isNse
              ? `FX ≈ $${(stock.price / KES_PER_USDT).toFixed(3)} USD`
              : `FX ≈ KSh ${(stock.price * KES_PER_USDT).toLocaleString('en-US', { maximumFractionDigits: 0 })}`}
          </div>
        </div>
      </div>

      {/* Horizontal Quick-Pick Ticker Rail (Mobile Chrome Friendly) */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {quickPickSymbols.map((sym) => {
          const item = stockMap.get(sym);
          if (!item) return null;
          const active = item.symbol === stock.symbol;
          const chg = item.open24h > 0 ? ((item.price - item.open24h) / item.open24h) * 100 : 0;
          const itemIsNse = isNseAsset(item);
          return (
            <button
              key={sym}
              type="button"
              onClick={() => handleSelectStock(sym)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                active
                  ? itemIsNse
                    ? 'border-[#0ECB81]/50 bg-[#071A12] text-[#F8FAFC]'
                    : 'border-[#F0B90B]/50 bg-[#1A1506] text-[#F8FAFC]'
                  : 'border-white/[0.07] bg-[#0B0E13] text-[#CBD5E1] hover:border-white/[0.15]'
              }`}
            >
              <span className="font-semibold">{sym}</span>
              {itemIsNse && <span className="text-[9px] text-[#6EE7B7]">KE</span>}
              {item.assetType === 'ETF' && <span className="text-[9px] text-[#7DD3FC]">ETF</span>}
              <span className={chg >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                {chg >= 0 ? '+' : ''}
                {chg.toFixed(1)}%
              </span>
            </button>
          );
        })}
      </div>

      {/* 5-Pillar Quick Jump Bar */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2">
        {[
          {
            id: 'markets' as const,
            title: 'Markets Screener',
            subtitle: nseEnabled
              ? `${usStockCount} US · ${etfCount} ETF · ${nseCount} NSE`
              : `${usStockCount} US Stocks · ${etfCount} ETFs`,
            icon: <Building2 className="w-4 h-4 text-[#F0B90B]" />,
          },
          {
            id: 'fundamentals' as const,
            title: 'Fundamentals',
            subtitle: `${stock.symbol} ${fundScore.grade} (${fundScore.total}/100)`,
            icon: <BookOpen className="w-4 h-4 text-[#38BDF8]" />,
          },
          {
            id: 'technicals' as const,
            title: 'Technicals & S/R',
            subtitle: `${tech.verdict} · RSI ${tech.rsi.toFixed(0)}`,
            icon: <Activity className="w-4 h-4 text-[#0ECB81]" />,
          },
          {
            id: 'watchlist' as const,
            title: 'Watchlist & Alerts',
            subtitle: `${starredStockCount} starred · ${activeAlertCount} alerts`,
            icon: <Eye className="w-4 h-4 text-[#F0B90B]" />,
          },
          {
            id: 'portfolio' as const,
            title: 'Portfolio Tracking',
            subtitle: `${formatMoney(metrics.stockValue, displayCurrency, { compact: true, hide: hideBalances })} · ${formatMoney(metrics.stockUnrealized, displayCurrency, { signed: true, compact: true, hide: hideBalances })}`,
            icon: <PieChartIcon className="w-4 h-4 text-[#0ECB81]" />,
          },
        ].map((item) => {
          const active = activeToolTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => jumpToDeckTab(item.id)}
              className={`rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer flex items-center gap-2.5 ${
                active
                  ? 'border-[#F0B90B]/45 bg-[#1A1506]/70'
                  : 'border-white/[0.07] bg-[#0B0E13] hover:border-white/[0.15]'
              }`}
            >
              <div className="shrink-0">{item.icon}</div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#F8FAFC] truncate">{item.title}</div>
                <div className="text-[10px] font-mono tabular-nums text-[#848E9C] truncate">
                  {item.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Full 24/7 Stock Automation Status & Bracket Strip */}
      <section className="rounded-xl border border-[#0ECB81]/25 bg-[#061310]/85 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[#0ECB81]/45 bg-[#0ECB81]/12 font-mono text-[10.5px] font-semibold text-[#6EE7B7]">
            24/7 FULL AUTOMATION · LONG &amp; SHORT
          </span>
          <span className="text-[#CBD5E1]">
            US Stocks &amp; ETFs run Futures-grade MTF auto-execution, leverage, TP1 breakeven trailing &amp; reversal protection.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[11px]">
          <span className="text-[#94A3B8]">
            {autoPlan.direction} Setup: TP1 <strong className="text-[#38BDF8]">{formatEquityPrice(autoPlan.takeProfit1, stock)}</strong> · TP2 <strong className="text-[#0ECB81]">{formatEquityPrice(autoPlan.takeProfit2, stock)}</strong> · SL <strong className="text-[#FDA4AF]">{formatEquityPrice(autoPlan.stopLoss, stock)}</strong> (R:R {autoPlan.riskReward}:1)
          </span>
          {!isNse && (
            <button
              type="button"
              disabled={queueBusy}
              onClick={() => void handleQueueStockToAutopilot()}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#F0B90B]/45 bg-[#F0B90B]/12 hover:bg-[#F0B90B]/22 disabled:opacity-50 text-[11px] font-semibold text-[#FDE68A] cursor-pointer whitespace-nowrap"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              {queueBusy ? 'Queueing…' : `Queue ${autoPlan.direction} in Autopilot`}
            </button>
          )}
        </div>
      </section>

      {/* Main 3-Column Trading Terminal */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Left: Searchable US Stocks, ETFs & Optional NSE Sidebar */}
        <div className="xl:col-span-3 rounded-xl border border-white/[0.08] bg-[#0B0E13] flex flex-col overflow-hidden max-h-[470px] order-2 xl:order-1">
          <div className="p-3 border-b border-white/[0.07] space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={nseEnabled ? 'Search US, ETF, or NSE...' : 'Search US stock or ETF...'}
                className="w-full rounded-lg border border-white/[0.08] bg-[#06070A] pl-8 pr-3 py-1.5 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#F0B90B] focus:outline-none"
              />
            </div>
            <div
              className={`grid gap-1 p-0.5 rounded-md bg-[#06070A] border border-white/[0.06] ${
                nseEnabled ? 'grid-cols-5' : 'grid-cols-4'
              }`}
            >
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'STOCK', label: 'US' },
                  { id: 'ETF', label: 'ETFs' },
                  ...(nseEnabled ? [{ id: 'NSE' as const, label: 'NSE' }] : []),
                  { id: 'WATCHLIST', label: '★' },
                ] as Array<{ id: SidebarFilter; label: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSidebarFilter(f.id)}
                  className={`py-1 text-[10px] font-medium rounded cursor-pointer transition-colors ${
                    sidebarFilter === f.id
                      ? f.id === 'NSE'
                        ? 'bg-[#143D2B] text-[#6EE7B7]'
                        : 'bg-[#403310] text-[#FCD34D]'
                      : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04]">
            {filteredStocks.length === 0 ? (
              <div className="py-10 px-3 text-center text-xs text-[#6E7785]">
                {sidebarFilter === 'WATCHLIST'
                  ? 'No starred equities yet.'
                  : 'No matching tickers found.'}
              </div>
            ) : (
              filteredStocks.map((s) => {
                const chg = s.open24h > 0 ? ((s.price - s.open24h) / s.open24h) * 100 : 0;
                const active = s.symbol === stock.symbol;
                const starred = favorites.includes(s.symbol);
                const isHeld = stockHoldings.some((h) => h.symbol === s.symbol);
                const rowIsNse = isNseAsset(s);
                return (
                  <div
                    key={s.symbol}
                    onClick={() => handleSelectStock(s.symbol)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectStock(s.symbol);
                      }
                    }}
                    className={`flex items-center justify-between px-3 py-2.5 text-xs cursor-pointer transition-colors ${
                      active
                        ? rowIsNse
                          ? 'bg-[#071A12]'
                          : 'bg-[#403310]/45'
                        : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavorite(s.symbol);
                        }}
                        aria-label={`Star ${s.symbol}`}
                        className="text-[#6E7785] hover:text-[#F0B90B] cursor-pointer shrink-0"
                      >
                        <Star className={`w-3.5 h-3.5 ${starred ? 'fill-[#F0B90B] text-[#F0B90B]' : ''}`} />
                      </button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-[#EAECEF]">{s.symbol}</span>
                          {rowIsNse && <span className="text-[9px] text-[#6EE7B7]">NSE</span>}
                          {s.assetType === 'ETF' && (
                            <span className="text-[9px] text-[#7DD3FC]">ETF</span>
                          )}
                          {isHeld && (
                            <span className="text-[9px] text-[#0ECB81]">· Held</span>
                          )}
                        </div>
                        <div className="text-[10px] text-[#6E7785] truncate">{s.name}</div>
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0 ml-2">
                      <div className="text-[#EAECEF]">{formatEquityPrice(s.price, s)}</div>
                      <div className={`text-[10px] ${chg >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                        {formatPct(chg)}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Center: Candlestick Chart with EMA/SMA/BB & S/R Overlay Controls */}
        <div className="xl:col-span-6 rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden flex flex-col order-1 xl:order-2">
          <div className="px-3.5 py-2 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2 text-[#848E9C] font-mono tabular-nums flex-wrap">
              <span className="font-sans font-medium text-[#EAECEF]">
                {stock.symbol} ({isNse ? 'KSh' : 'USD'})
              </span>
              {liveQuoteSymbols?.has(stock.symbol) && (
                <span className="px-1.5 py-0.5 rounded-sm border border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[9px] font-semibold text-[#0ECB81] uppercase">
                  LIVE QUOTE
                </span>
              )}
              {!isNse && isBinanceBStocks && (
                <span className="px-1.5 py-0.5 rounded-sm border border-[#F0B90B]/35 bg-[#F0B90B]/10 text-[9px] font-semibold text-[#F0B90B]">
                  b{stock.symbol} · 24/7
                </span>
              )}
              <span className="text-[#374151]" aria-hidden="true">·</span>
              <span>H {formatEquityPrice(stock.high24h, stock)}</span>
              <span>L {formatEquityPrice(stock.low24h, stock)}</span>
              <span className="text-[#374151]" aria-hidden="true">·</span>
              <span
                className={`font-sans font-medium ${
                  tech.verdict.includes('Buy')
                    ? 'text-[#0ECB81]'
                    : tech.verdict.includes('Sell')
                      ? 'text-[#F6465D]'
                      : 'text-[#F0B90B]'
                }`}
              >
                {tech.verdict}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowBuySellOnChart((v) => !v)}
                className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                  showBuySellOnChart
                    ? 'bg-[#143D2B] text-[#6EE7B7]'
                    : 'bg-white/[0.04] text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                SL/TP Brackets
              </button>
              <button
                type="button"
                onClick={() => setShowSwingOnChart((v) => !v)}
                className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                  showSwingOnChart
                    ? 'bg-[#143D2B] text-[#6EE7B7]'
                    : 'bg-white/[0.04] text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                Swing S/R
              </button>
              <button
                type="button"
                onClick={() => setShowPivotsOnChart((v) => !v)}
                className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                  showPivotsOnChart
                    ? 'bg-[#403310] text-[#FCD34D]'
                    : 'bg-white/[0.04] text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                Pivots
              </button>
              <button
                type="button"
                onClick={() => setShowTargetOnChart((v) => !v)}
                className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                  showTargetOnChart
                    ? 'bg-[#0C4A6E]/70 text-[#7DD3FC]'
                    : 'bg-white/[0.04] text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                12M Target
              </button>
            </div>
          </div>
          <div className="flex-1">
            <CandlestickChart
              candles={stock.candles}
              decimals={2}
              height={375}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              priceLines={chartPriceLines}
            />
          </div>
        </div>

        {/* Right: Dual-Currency Equity & ETF Order Ticket */}
        <form
          ref={ticketRef}
          onSubmit={handleSubmit}
          className="xl:col-span-3 rounded-xl border border-white/[0.08] bg-[#0B0E13] p-4 flex flex-col justify-between space-y-3.5 order-3"
        >
          <div className="space-y-3.5">
            {/* Active broker routing bar */}
            {activeBrokerLabel && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-white/[0.08] bg-[#06070A] text-[10px]">
                <span className="text-[#848E9C] truncate">
                  Route:{' '}
                  <strong className={isBinanceBStocks && !isNse ? 'text-[#F0B90B]' : 'text-[#EAECEF]'}>
                    {isNse ? 'Local KSh Paper Desk' : activeBrokerLabel}
                  </strong>
                  {isBinanceBStocks && !isNse && ' · $5 min'}
                </span>
                {onOpenBrokerConnections && (
                  <button
                    type="button"
                    onClick={onOpenBrokerConnections}
                    className="font-mono text-[#38BDF8] hover:underline shrink-0 cursor-pointer"
                  >
                    Status
                  </button>
                )}
              </div>
            )}

            {/* Buy / Sell switch */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/[0.06]">
              <button
                type="button"
                onClick={() => setSide('BUY')}
                className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  side === 'BUY' ? 'bg-[#0ECB81] text-[#06070A]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                Buy {stock.symbol}
              </button>
              <button
                type="button"
                onClick={() => setSide('SELL')}
                className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  side === 'SELL' ? 'bg-[#F6465D] text-white' : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                Sell {stock.symbol}
              </button>
            </div>

            {/* Market / Limit & Cash / Shares row */}
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-xs">
                {(['MARKET', 'LIMIT'] as const).map((ot) => (
                  <button
                    key={ot}
                    type="button"
                    onClick={() => {
                      setOrderType(ot);
                      if (ot === 'LIMIT' && (!limitPriceInput || parseFloat(limitPriceInput) <= 0)) {
                        setLimitPriceInput(stock.price.toFixed(2));
                      }
                    }}
                    className={`pb-0.5 text-[11px] font-medium border-b cursor-pointer transition-colors ${
                      orderType === ot
                        ? 'border-[#F0B90B] text-[#F8FAFC]'
                        : 'border-transparent text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {ot === 'MARKET' ? 'Market' : 'Limit'}
                  </button>
                ))}
              </div>

              <div className="inline-flex p-0.5 rounded bg-[#06070A] border border-white/[0.08] text-[10px]">
                <button
                  type="button"
                  onClick={() => handleSwitchInputMode('CASH')}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    inputMode === 'CASH' ? 'bg-[#403310] text-[#FCD34D]' : 'text-[#848E9C]'
                  }`}
                >
                  {isNse ? 'KSh' : 'USD ($)'}
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchInputMode('SHARES')}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    inputMode === 'SHARES' ? 'bg-[#403310] text-[#FCD34D]' : 'text-[#848E9C]'
                  }`}
                >
                  Shares
                </button>
              </div>
            </div>

            {/* Limit Price input */}
            {orderType === 'LIMIT' && (
              <div>
                <div className="flex items-center justify-between text-[11px] text-[#848E9C] mb-1">
                  <span>Limit Price ({isNse ? 'KSh' : 'USD'})</span>
                  <button
                    type="button"
                    onClick={() => setLimitPriceInput(stock.price.toFixed(2))}
                    className="text-[10px] font-mono text-[#F0B90B] hover:underline cursor-pointer"
                  >
                    Last {formatEquityPrice(stock.price, stock)}
                  </button>
                </div>
                <input
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={limitPriceInput}
                  onChange={(e) => setLimitPriceInput(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-1.5 text-xs font-mono tabular-nums text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                />
              </div>
            )}

            {/* Amount / Shares input */}
            <div>
              <div className="flex items-center justify-between text-[11px] text-[#848E9C] mb-1">
                <span>
                  {inputMode === 'CASH'
                    ? isNse
                      ? 'Amount in KSh'
                      : 'Amount in USD'
                    : isNse
                      ? 'Shares (NSE lots)'
                      : 'Shares (fractional ok)'}
                </span>
                <span className="font-mono tabular-nums">
                  Owned{' '}
                  {(holding?.quantity ?? 0).toLocaleString('en-US', {
                    maximumFractionDigits: holding && holding.quantity % 1 !== 0 ? 3 : 0,
                  })}
                </span>
              </div>
              <div className="relative">
                {inputMode === 'CASH' && (
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono text-[#6E7785]">
                    {isNse ? 'KSh' : '$'}
                  </span>
                )}
                <input
                  type="number"
                  min={inputMode === 'CASH' ? (isNse ? 150 : 1) : 0.001}
                  step="any"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className={`w-full rounded-lg border border-white/[0.1] bg-[#06070A] ${
                    inputMode === 'CASH' ? (isNse ? 'pl-10' : 'pl-6') : 'pl-3'
                  } pr-3 py-2 text-xs font-mono tabular-nums text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none`}
                />
              </div>

              {/* Preset chips */}
              <div className="grid grid-cols-4 gap-1.5 mt-2">
                {side === 'BUY'
                  ? inputMode === 'CASH'
                    ? (isNse ? [5000, 10000, 25000, 50000] : [250, 500, 1000, 2500]).map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setAmountInput(String(amt))}
                          className="py-1 text-[11px] font-mono rounded bg-white/[0.04] hover:bg-white/[0.09] text-[#CBD5E1] cursor-pointer"
                        >
                          {isNse
                            ? `${amt / 1000}K`
                            : amt >= 1000
                              ? `$${amt / 1000}K`
                              : `$${amt}`}
                        </button>
                      ))
                    : (isNse ? [100, 500, 1000, 2500] : [1, 5, 10, 25]).map((sh) => (
                        <button
                          key={sh}
                          type="button"
                          onClick={() => setAmountInput(String(sh))}
                          className="py-1 text-[11px] font-mono rounded bg-white/[0.04] hover:bg-white/[0.09] text-[#CBD5E1] cursor-pointer"
                        >
                          {sh >= 1000 ? `${sh / 1000}K` : `${sh} sh`}
                        </button>
                      ))
                  : [0.25, 0.5, 0.75, 1].map((frac) => (
                      <button
                        key={frac}
                        type="button"
                        onClick={() => {
                          if (!holding) return;
                          const qty = holding.quantity * frac;
                          if (inputMode === 'SHARES') {
                            setAmountInput(Number(qty.toFixed(isNse ? 0 : 4)).toString());
                          } else {
                            setAmountInput((qty * execPrice).toFixed(isNse ? 0 : 2));
                          }
                        }}
                        className="py-1 text-[11px] font-mono rounded bg-white/[0.04] hover:bg-white/[0.09] text-[#CBD5E1] cursor-pointer"
                      >
                        {frac * 100}%
                      </button>
                    ))}
              </div>
            </div>

            {/* Order Breakdown */}
            <div className="pt-2.5 border-t border-white/[0.07] space-y-1.5 text-[11px] font-mono tabular-nums">
              <div className="flex justify-between text-[#848E9C]">
                <span className="font-sans">
                  {orderType === 'LIMIT' ? 'Limit Price' : 'Market Price'}
                </span>
                <span className="text-[#EAECEF]">{formatEquityPrice(execPrice, stock)}</span>
              </div>
              <div className="flex justify-between text-[#848E9C]">
                <span className="font-sans">
                  {inputMode === 'CASH' ? 'Est. Shares' : 'Est. Total'}
                </span>
                <span className="text-[#F8FAFC] font-medium">
                  {inputMode === 'CASH'
                    ? `${shares.toLocaleString('en-US', { maximumFractionDigits: isNse ? 0 : 4 })} sh`
                    : formatEquityPrice(orderValueNative, stock)}
                </span>
              </div>
              {isNse && (
                <div className="flex justify-between text-[#848E9C]">
                  <span className="font-sans">USD Settlement</span>
                  <span className="text-[#6EE7B7]">
                    ${orderValueUsd.toFixed(2)} (@ {KES_PER_USDT.toFixed(2)})
                  </span>
                </div>
              )}
              {side === 'BUY' && estAnnualDividendNative > 0 && (
                <div className="flex justify-between text-[#848E9C]">
                  <span className="font-sans">Est. Annual Div</span>
                  <span className="text-[#F0B90B]">
                    +{formatEquityPrice(estAnnualDividendNative, stock)}/yr ({stock.dividendYield.toFixed(1)}%)
                  </span>
                </div>
              )}
              {estRealizedPnlNative !== null && (
                <div className="flex justify-between text-[#848E9C]">
                  <span className="font-sans">Est. Realized P&amp;L</span>
                  <span className={estRealizedPnlNative >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                    {estRealizedPnlNative >= 0 ? '+' : ''}
                    {formatEquityPrice(estRealizedPnlNative, stock)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-[#848E9C]">
                <span className="font-sans">Commission (Demo)</span>
                <span className="text-[#0ECB81]">$0.00</span>
              </div>
              <div className="flex justify-between text-[#848E9C]">
                <span className="font-sans">Buying Power</span>
                <span className="text-[#CBD5E1]">
                  {formatMoney(cashUsdt, displayCurrency, { hide: hideBalances })}
                </span>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={shares <= 0 || orderValueUsd < 0.5 || (side === 'SELL' && !holding)}
            className={`w-full py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              side === 'BUY'
                ? 'bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A]'
                : 'bg-[#F6465D] hover:bg-[#FF586E] text-white'
            }`}
          >
            {side === 'BUY'
              ? `Buy ${shares > 0 ? Number(shares.toFixed(isNse ? 0 : 3)).toLocaleString() : 0} ${stock.symbol} (${formatEquityShortPrice(orderValueNative, stock)})`
              : `Sell ${shares > 0 ? Number(shares.toFixed(isNse ? 0 : 3)).toLocaleString() : 0} ${stock.symbol}`}
          </button>
        </form>
      </div>

      {/* 5-Pillar Stock, ETF & NSE Analytics, Watchlist & Portfolio Deck */}
      <div ref={deckRef} className="scroll-mt-20">
        <StockAnalyticsDeck
          store={store}
          activeStock={stock}
          visibleStocks={visibleStocks}
          nseEnabled={nseEnabled}
          onToggleNseEnabled={handleToggleNseEnabled}
          activeTab={activeToolTab}
          onTabChange={setActiveToolTab}
          onSelectStock={handleSelectStock}
          onPrefillOrder={handlePrefillOrder}
          showPivotsOnChart={showPivotsOnChart}
          onTogglePivotsOnChart={() => setShowPivotsOnChart((v) => !v)}
          showSwingOnChart={showSwingOnChart}
          onToggleSwingOnChart={() => setShowSwingOnChart((v) => !v)}
          alertDraftSymbol={alertDraftSymbol}
          onClearAlertDraft={() => setAlertDraftSymbol(null)}
        />
      </div>
    </div>
  );
};
