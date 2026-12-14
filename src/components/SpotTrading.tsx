import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Bell, Crosshair, Search, Star } from 'lucide-react';
import { Candle, CryptoPair, Timeframe } from '../types/trading';
import { TradingStore } from '../store/useTradingStore';
import { CandlestickChart, PriceLineOverlay } from './CandlestickChart';
import { OrderBook } from './OrderBook';
import {
  CRYPTO_CATEGORIES,
  SpotAnalyticsDeck,
  SpotToolTab,
} from './spot/SpotAnalyticsDeck';
import { SpotPlanChartOverlay } from './spot/SpotTradePlanner';
import { fetchLiveTerminalFeed } from '../marketData/marketDataProvider';
import {
  binanceApi,
  getOperatorToken,
  type SseSymbolTickPayload,
} from '../services/binanceClient';
import { analyzeCandles, computeATR, computeTrendAndSupportResistance } from '../utils/indicators';
import {
  formatCandleLabel,
  formatCompactNumber,
  formatMoney,
  formatPct,
  formatPrice,
} from '../utils/format';

interface SpotBuySellPlan {
  actionNow: 'BUY_ZONE' | 'WAIT_PULLBACK' | 'SELL_ZONE' | 'TAKE_PROFIT';
  actionLabel: string;
  buyZoneLow: number;
  buyZoneHigh: number;
  idealBuyPrice: number;
  sellTarget1: number;
  sellTarget2: number;
  stopLoss: number;
  upsideToT1Pct: number;
  upsideToT2Pct: number;
  downsideToStopPct: number;
  pullbackPct: number;
  riskReward: number;
}

function computeQuickSpotZones(item: CryptoPair): {
  buyPrice: number;
  sellPrice: number;
  inBuyZone: boolean;
  inSellZone: boolean;
} {
  const atrEst = Math.max(computeATR(item.candles, 14), item.price * 0.015);
  const support = item.low24h > 0 ? Math.min(item.low24h, item.price - atrEst * 0.65) : item.price * 0.98;
  const resist = item.high24h > 0 ? Math.max(item.high24h, item.price + atrEst * 1.1) : item.price * 1.03;
  const buyPrice = Number((support + atrEst * 0.2).toFixed(item.decimals));
  const sellPrice = Number(Math.max(resist, buyPrice + atrEst * 1.8).toFixed(item.decimals));
  return {
    buyPrice,
    sellPrice,
    inBuyZone: item.price > 0 && item.price <= buyPrice * 1.012,
    inSellZone: item.price > 0 && item.price >= sellPrice * 0.992,
  };
}

interface SpotTradingProps {
  store: TradingStore;
  initialSymbol?: string;
}

const PINNED_SPOT_PAIRS = [
  'BTCUSDT',
  'ETHUSDT',
  'BNBUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'DOGEUSDT',
];

export const SpotTrading: React.FC<SpotTradingProps> = ({ store, initialSymbol }) => {
  const {
    cryptos,
    cryptoMap,
    cashUsdt,
    spotHoldings,
    spotAlerts,
    trackedSignals,
    favorites,
    toggleFavorite,
    metrics,
    displayCurrency,
    hideBalances,
    isOperatorUnlocked,
    binanceEnv,
    recordLiveDeskExecution,
    syncBinanceAccount,
    loadBinanceKlines,
  } = store;

  const [selectedSymbol, setSelectedSymbol] = useState(initialSymbol || 'BTCUSDT');
  const [search, setSearch] = useState('');
  const [onlyFavs, setOnlyFavs] = useState(false);
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');

  // Sub-second live Spot SSE state for the active symbol + timeframe
  const [liveCandles, setLiveCandles] = useState<Candle[]>([]);
  const [livePrice, setLivePrice] = useState<number | null>(null);
  const [liveBid, setLiveBid] = useState<number | null>(null);
  const [liveAsk, setLiveAsk] = useState<number | null>(null);
  const [liveTickerMeta, setLiveTickerMeta] = useState<{
    open24h: number;
    high24h: number;
    low24h: number;
    volume24h: number;
  } | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0);
  const [sseConnected, setSseConnected] = useState<boolean>(false);

  const mountedRef = useRef(true);
  const lastSseCommitRef = useRef(0);
  const sseConnectedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (initialSymbol) {
      setSelectedSymbol(initialSymbol.toUpperCase());
    }
  }, [initialSymbol]);

  const hydrateSpotHistory = useCallback(
    async (sym: string, tf: Timeframe) => {
      try {
        const res = await fetchLiveTerminalFeed({
          symbol: sym,
          timeframe: tf,
          limit: 72,
          market: 'SPOT',
        });
        if (!mountedRef.current) return;
        if (res.ok && res.candles.length > 0) {
          setLiveCandles(res.candles);
          const tk = res.snapshot.ticker;
          if (Number.isFinite(tk.price) && tk.price > 0) {
            setLivePrice(tk.price);
          }
          if (Number.isFinite(tk.bidPrice) && tk.bidPrice > 0) {
            setLiveBid(tk.bidPrice);
          }
          if (Number.isFinite(tk.askPrice) && tk.askPrice > 0) {
            setLiveAsk(tk.askPrice);
          }
          setLiveTickerMeta({
            open24h: Number.isFinite(tk.open24h) && tk.open24h > 0 ? tk.open24h : tk.price,
            high24h: Number.isFinite(tk.high24h) && tk.high24h > 0 ? tk.high24h : tk.price,
            low24h: Number.isFinite(tk.low24h) && tk.low24h > 0 ? tk.low24h : tk.price,
            volume24h: Number.isFinite(tk.volume24h) && tk.volume24h >= 0 ? tk.volume24h : 0,
          });
          if (Number.isFinite(res.snapshot.clockOffsetMs)) {
            setClockOffsetMs(res.snapshot.clockOffsetMs);
          }
          void loadBinanceKlines(sym, tf, 'SPOT');
          return;
        }
      } catch {
        // Fallback to store klines loader below
      }
      void loadBinanceKlines(sym, tf, 'SPOT', true);
    },
    [loadBinanceKlines]
  );

  // Hydrate initial 72-bar exact OHLCV history & reconcile slowly while SSE streams ~250ms ticks
  useEffect(() => {
    let active = true;
    setLiveCandles([]);
    setLivePrice(null);
    setLiveBid(null);
    setLiveAsk(null);
    setLiveTickerMeta(null);
    void hydrateSpotHistory(selectedSymbol, timeframe);

    const reconcileGap =
      timeframe === '1m' || timeframe === '3m'
        ? 12_000
        : timeframe === '5m' || timeframe === '15m'
          ? 20_000
          : 45_000;
    const t = window.setInterval(() => {
      if (!active || (typeof document !== 'undefined' && document.hidden)) return;
      if (!sseConnectedRef.current) {
        void hydrateSpotHistory(selectedSymbol, timeframe);
      } else {
        void loadBinanceKlines(selectedSymbol, timeframe, 'SPOT');
      }
    }, reconcileGap);

    return () => {
      active = false;
      window.clearInterval(t);
    };
  }, [selectedSymbol, timeframe, hydrateSpotHistory, loadBinanceKlines]);

  // Real-time sub-second SSE stream for selected Spot symbol & timeframe
  useEffect(() => {
    let cancelled = false;
    let es: EventSource | null = null;
    sseConnectedRef.current = false;
    setSseConnected(false);

    if (typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      try {
        const q = new URLSearchParams({
          symbol: selectedSymbol,
          market: 'SPOT',
          interval: timeframe.toLowerCase(),
        });
        es = new EventSource(`/api/binance/stream/symbol?${q.toString()}`);

        const handleFrame = (event: Event) => {
          if (cancelled || !mountedRef.current) return;
          if (typeof document !== 'undefined' && document.hidden) return;
          const now = Date.now();
          if (event.type === 'tick' && now - lastSseCommitRef.current < 210) return;

          const msg = event as MessageEvent<string>;
          if (!msg.data) return;

          let payload: SseSymbolTickPayload;
          try {
            payload = JSON.parse(msg.data) as SseSymbolTickPayload;
          } catch {
            return;
          }
          if (payload.symbol !== selectedSymbol || payload.market !== 'SPOT') return;

          lastSseCommitRef.current = now;
          sseConnectedRef.current = true;
          setSseConnected(true);

          if (typeof payload.price === 'number' && Number.isFinite(payload.price) && payload.price > 0) {
            setLivePrice(payload.price);
          }
          const nextBid =
            typeof payload.bidPrice === 'number' && payload.bidPrice > 0
              ? payload.bidPrice
              : payload.book?.bestBid ?? null;
          const nextAsk =
            typeof payload.askPrice === 'number' && payload.askPrice > 0
              ? payload.askPrice
              : payload.book?.bestAsk ?? null;
          if (nextBid && Number.isFinite(nextBid)) setLiveBid(nextBid);
          if (nextAsk && Number.isFinite(nextAsk)) setLiveAsk(nextAsk);

          if (
            payload.kline &&
            Number.isFinite(payload.kline.open) &&
            Number.isFinite(payload.kline.high) &&
            Number.isFinite(payload.kline.low) &&
            Number.isFinite(payload.kline.close) &&
            payload.kline.close > 0
          ) {
            const k = payload.kline;
            const liveBar: Candle = {
              time: k.time,
              closeTime: k.closeTime,
              label: formatCandleLabel(k.time, timeframe),
              open: k.open,
              high: k.high,
              low: k.low,
              close: k.close,
              volume: Number.isFinite(k.volume) ? k.volume : 0,
            };
            setLiveCandles((prev) => {
              // Prevent 1-bar initial flash before REST OHLCV history completes
              if (prev.length === 0) return prev;
              const last = prev[prev.length - 1];
              if (k.time === last.time) {
                const next = [...prev];
                next[next.length - 1] = liveBar;
                return next;
              }
              if (k.time > last.time) {
                return [...prev.slice(-71), liveBar];
              }
              return prev;
            });
          }
        };

        es.addEventListener('snapshot', handleFrame);
        es.addEventListener('tick', handleFrame);
        es.onerror = () => {
          if (cancelled || !mountedRef.current) return;
          sseConnectedRef.current = false;
          setSseConnected(false);
        };
      } catch {
        sseConnectedRef.current = false;
        setSseConnected(false);
      }
    }

    return () => {
      cancelled = true;
      sseConnectedRef.current = false;
      if (es) {
        try {
          es.close();
        } catch {
          // ignore close errors
        }
      }
    };
  }, [selectedSymbol, timeframe]);

  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [limitPrice, setLimitPrice] = useState('');
  const [amountInput, setAmountInput] = useState('50');
  const [tpInput, setTpInput] = useState('');
  const [slInput, setSlInput] = useState('');
  const [useBnbDiscount, setUseBnbDiscount] = useState(true);
  const [showBuySellOnChart, setShowBuySellOnChart] = useState(true);
  const [showPivotsOnChart, setShowPivotsOnChart] = useState(true);
  const [toolTab, setToolTab] = useState<SpotToolTab>('technical');
  const [planOverlay, setPlanOverlay] = useState<SpotPlanChartOverlay | null>(null);
  const [prefillPlanLevel, setPrefillPlanLevel] = useState<{
    price: number;
    kind: 'Support' | 'Resistance' | 'Pivot';
    nonce: number;
  } | null>(null);

  // Direct Binance routing only (fake local paper trading removed)
  const canRouteBinanceDemo = isOperatorUnlocked && Boolean(getOperatorToken());
  const [dispatchingOrder, setDispatchingOrder] = useState(false);
  const [orderNotice, setOrderNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const deckRef = useRef<HTMLDivElement>(null);
  const ticketRef = useRef<HTMLFormElement>(null);

  const pair = useMemo<CryptoPair>(() => {
    const existing = cryptoMap.get(selectedSymbol);
    if (existing) {
      return liveTickerMeta
        ? {
            ...existing,
            open24h: liveTickerMeta.open24h || existing.open24h,
            high24h: liveTickerMeta.high24h || existing.high24h,
            low24h: liveTickerMeta.low24h || existing.low24h,
            volume24h: liveTickerMeta.volume24h || existing.volume24h,
          }
        : existing;
    }
    const cleanSym = selectedSymbol.trim().toUpperCase();
    if (!cleanSym) return cryptos[0];
    const refPrice =
      livePrice && livePrice > 0
        ? livePrice
        : liveCandles.length > 0
          ? liveCandles[liveCandles.length - 1].close
          : 0;
    const decimals =
      refPrice >= 1000 ? 2 : refPrice >= 10 ? 3 : refPrice >= 1 ? 4 : refPrice >= 0.01 ? 5 : 6;
    const base = cleanSym.endsWith('USDT') ? cleanSym.slice(0, -4) : cleanSym;
    const quote = cleanSym.endsWith('USDT') ? 'USDT' : 'USD';
    return {
      symbol: cleanSym,
      base,
      quote,
      name: `${base} / ${quote}`,
      price: refPrice,
      open24h: liveTickerMeta?.open24h ?? (liveCandles[0]?.open || refPrice),
      high24h: liveTickerMeta?.high24h ?? refPrice,
      low24h: liveTickerMeta?.low24h ?? refPrice,
      volume24h: liveTickerMeta?.volume24h ?? 0,
      fundingRate: 0.0001,
      openInterest: 0,
      decimals,
      volatility: 0.025,
      candles: liveCandles,
      binanceSymbol: cleanSym,
    };
  }, [cryptoMap, selectedSymbol, cryptos, livePrice, liveTickerMeta, liveCandles]);
  const displayPrice = livePrice && livePrice > 0 ? livePrice : pair.price;
  const activeCandles = liveCandles.length > 0 ? liveCandles : pair.candles;
  const change24h = pair.open24h > 0 ? ((displayPrice - pair.open24h) / pair.open24h) * 100 : 0;
  const high24h = Math.max(pair.high24h, displayPrice);
  const low24h = pair.low24h > 0 ? Math.min(pair.low24h, displayPrice) : displayPrice;

  const holding = spotHoldings.find((h) => h.symbol === pair.symbol);
  const tech = useMemo(() => analyzeCandles(activeCandles), [activeCandles]);
  const sr = useMemo(
    () => computeTrendAndSupportResistance(activeCandles, displayPrice, high24h, low24h),
    [activeCandles, displayPrice, high24h, low24h]
  );
  const buySellPlan = useMemo<SpotBuySellPlan>(() => {
    const price = displayPrice > 0 ? displayPrice : 1;
    const atrRaw = computeATR(activeCandles, 14);
    const atr = atrRaw > 0 ? Math.max(atrRaw, price * 0.01) : price * 0.02;
    const support =
      sr.nearestSupport?.price && sr.nearestSupport.price < price * 1.01
        ? sr.nearestSupport.price
        : low24h > 0
          ? low24h
          : price * 0.978;
    const resistance =
      sr.nearestResistance?.price && sr.nearestResistance.price > price * 1.005
        ? sr.nearestResistance.price
        : high24h > price * 1.005
          ? high24h
          : price * 1.03;
    const emaAnchor = tech.ema21 > 0 ? tech.ema21 : price;

    const buyZoneLow = Number(Math.max(support, Math.min(price, emaAnchor) - atr * 0.55).toFixed(pair.decimals));
    const buyZoneHigh = Number(
      Math.max(buyZoneLow * 1.004, Math.min(price * 1.003, Math.max(support + atr * 0.35, emaAnchor))).toFixed(
        pair.decimals
      )
    );
    const idealBuyPrice = Number(((buyZoneLow + buyZoneHigh) / 2).toFixed(pair.decimals));
    const stopLoss = Number(Math.max(0.000001, Math.min(buyZoneLow - atr * 0.95, support * 0.985)).toFixed(pair.decimals));
    const riskPerUnit = Math.max(idealBuyPrice - stopLoss, atr * 0.75);

    const sellTarget1 = Number(
      Math.max(price * 1.016, idealBuyPrice + riskPerUnit * 1.65, resistance * 0.996).toFixed(pair.decimals)
    );
    const sellTarget2 = Number(
      Math.max(sellTarget1 * 1.022, idealBuyPrice + riskPerUnit * 2.85).toFixed(pair.decimals)
    );

    const upsideToT1Pct = ((sellTarget1 - price) / price) * 100;
    const upsideToT2Pct = ((sellTarget2 - price) / price) * 100;
    const downsideToStopPct = ((price - stopLoss) / price) * 100;
    const pullbackPct = Math.max(0, ((price - buyZoneHigh) / price) * 100);
    const riskReward = Number(
      ((sellTarget2 - idealBuyPrice) / Math.max(0.000001, idealBuyPrice - stopLoss)).toFixed(2)
    );

    let actionNow: SpotBuySellPlan['actionNow'] = 'WAIT_PULLBACK';
    let actionLabel = `WAIT PULLBACK ${pullbackPct.toFixed(1)}%`;
    if (price >= sellTarget2 * 0.992) {
      actionNow = 'TAKE_PROFIT';
      actionLabel = 'TAKE PROFIT / SELL T2';
    } else if (price >= sellTarget1 * 0.995) {
      actionNow = 'SELL_ZONE';
      actionLabel = 'SELL ZONE (TARGET 1 HIT)';
    } else if (price <= buyZoneHigh * 1.006 && price >= stopLoss * 1.004) {
      actionNow = 'BUY_ZONE';
      actionLabel = 'IN BUY ZONE NOW';
    }

    return {
      actionNow,
      actionLabel,
      buyZoneLow,
      buyZoneHigh,
      idealBuyPrice,
      sellTarget1,
      sellTarget2,
      stopLoss,
      upsideToT1Pct,
      upsideToT2Pct,
      downsideToStopPct,
      pullbackPct,
      riskReward,
    };
  }, [displayPrice, activeCandles, sr, low24h, high24h, tech.ema21, pair.decimals]);
  const hasBnb = spotHoldings.some((h) => h.base === 'BNB' && h.quantity > 0.01);

  const quickPickPairs = useMemo(() => {
    const set = new Set<string>(PINNED_SPOT_PAIRS);
    if (pair?.symbol) set.add(pair.symbol);
    return Array.from(set)
      .map((sym) => cryptoMap.get(sym))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [cryptoMap, pair?.symbol]);

  const topGainer = useMemo(() => {
    let best = cryptos[0];
    let bestChg = -Infinity;
    for (const c of cryptos) {
      const chg = c.open24h > 0 ? ((c.price - c.open24h) / c.open24h) * 100 : 0;
      if (chg > bestChg) {
        bestChg = chg;
        best = c;
      }
    }
    return { pair: best, chg: Number.isFinite(bestChg) ? bestChg : 0 };
  }, [cryptos]);

  const activeAlertsCount = spotAlerts.filter((a) => a.status === 'ACTIVE').length;
  const activeSignalsCount = trackedSignals.filter((s) => s.status === 'ACTIVE').length;
  const cryptoFavCount = cryptos.filter((c) => favorites.includes(c.symbol)).length;

  const filteredPairs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cryptos.filter((c) => {
      if (onlyFavs && !favorites.includes(c.symbol)) return false;
      if (!q) return true;
      return (
        c.symbol.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        (CRYPTO_CATEGORIES[c.symbol] ?? '').toLowerCase().includes(q)
      );
    });
  }, [cryptos, search, onlyFavs, favorites]);

  // Price overlays: Avg Cost, active Alerts, active Signal TP/SL, Swing S/R zones, Trade Plan levels
  const priceLines: PriceLineOverlay[] = useMemo(() => {
    const lines: PriceLineOverlay[] = [];
    if (holding) {
      lines.push({
        price: holding.avgEntry,
        label: `Avg Cost $${formatPrice(holding.avgEntry, pair.decimals)}`,
        color: '#F0B90B',
        dashed: false,
      });
    }
    spotAlerts
      .filter((a) => a.status === 'ACTIVE' && a.symbol === pair.symbol)
      .forEach((a) => {
        lines.push({
          price: a.targetPrice,
          label: `Alert ${a.condition === 'ABOVE' ? '≥' : '≤'} ${formatPrice(a.targetPrice, pair.decimals)}`,
          color: '#38BDF8',
        });
      });
    trackedSignals
      .filter((s) => s.status === 'ACTIVE' && s.symbol === pair.symbol)
      .slice(0, 1)
      .forEach((s) => {
        lines.push({
          price: s.targetPrice,
          label: `Sig TP ${formatPrice(s.targetPrice, pair.decimals)}`,
          color: '#0ECB81',
        });
        lines.push({
          price: s.stopLoss,
          label: `Sig SL ${formatPrice(s.stopLoss, pair.decimals)}`,
          color: '#F6465D',
        });
      });
    if (showPivotsOnChart) {
      sr.resistances.slice(0, 2).forEach((z) => {
        lines.push({
          price: z.price,
          label: `${z.label} ${formatPrice(z.price, pair.decimals)}`,
          color: '#FB7185',
        });
      });
      sr.supports.slice(0, 2).forEach((z) => {
        lines.push({
          price: z.price,
          label: `${z.label} ${formatPrice(z.price, pair.decimals)}`,
          color: '#34D399',
        });
      });
    }
    if (showBuySellOnChart) {
      lines.push(
        {
          price: buySellPlan.idealBuyPrice,
          label: `BUY ZONE ${formatPrice(buySellPlan.idealBuyPrice, pair.decimals)}`,
          color: '#0ECB81',
          dashed: false,
        },
        {
          price: buySellPlan.sellTarget1,
          label: `SELL T1 ${formatPrice(buySellPlan.sellTarget1, pair.decimals)}`,
          color: '#38BDF8',
          dashed: true,
        },
        {
          price: buySellPlan.sellTarget2,
          label: `SELL T2 ${formatPrice(buySellPlan.sellTarget2, pair.decimals)}`,
          color: '#F0B90B',
          dashed: true,
        },
        {
          price: buySellPlan.stopLoss,
          label: `STOP ${formatPrice(buySellPlan.stopLoss, pair.decimals)}`,
          color: '#F6465D',
          dashed: true,
        }
      );
    }
    if (planOverlay && planOverlay.symbol === pair.symbol) {
      lines.push({
        price: planOverlay.entry,
        label: `Plan Entry ${formatPrice(planOverlay.entry, pair.decimals)}`,
        color: '#38BDF8',
        dashed: false,
      });
      lines.push({
        price: planOverlay.stopLoss,
        label: `Plan SL ${formatPrice(planOverlay.stopLoss, pair.decimals)}`,
        color: '#F6465D',
      });
      lines.push({
        price: planOverlay.tp1,
        label: `Plan TP1 ${formatPrice(planOverlay.tp1, pair.decimals)}`,
        color: '#0ECB81',
      });
      if (planOverlay.tp2 && Number.isFinite(planOverlay.tp2) && planOverlay.tp2 > 0) {
        lines.push({
          price: planOverlay.tp2,
          label: `Plan TP2 ${formatPrice(planOverlay.tp2, pair.decimals)}`,
          color: '#2DD4BF',
        });
      }
    }
    return lines;
  }, [holding, spotAlerts, trackedSignals, showPivotsOnChart, showBuySellOnChart, buySellPlan, sr, planOverlay, pair.symbol, pair.decimals]);

  const execPrice =
    orderType === 'LIMIT' && parseFloat(limitPrice) > 0 ? parseFloat(limitPrice) : displayPrice;
  const parsedAmount = Math.max(0, parseFloat(amountInput) || 0);
  const estTotalUsdt = side === 'BUY' ? parsedAmount : parsedAmount * execPrice;
  const estBaseQty = side === 'BUY' ? parsedAmount / Math.max(0.000001, execPrice) : parsedAmount;
  const effectiveFeeRate = useBnbDiscount && hasBnb ? 0.00075 : 0.001;
  const estFee = estTotalUsdt * effectiveFeeRate;

  const estSellPnl =
    side === 'SELL' && holding && parsedAmount > 0
      ? (execPrice - holding.avgEntry) * Math.min(holding.quantity, parsedAmount) - estFee
      : null;

  const defaultSpotTp = execPrice > 0 ? Number((execPrice * 1.04).toFixed(pair.decimals)) : 0;
  const defaultSpotSl = execPrice > 0 ? Number((execPrice * 0.98).toFixed(pair.decimals)) : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderNotice(null);

    if (!canRouteBinanceDemo) {
      setOrderNotice({
        ok: false,
        text: 'Unlock Binance in the top bar first. Fake local Spot execution is disabled.',
      });
      return;
    }

    if (estTotalUsdt < 10) {
      setOrderNotice({ ok: false, text: 'Minimum Spot notional for Binance is $10 USDT.' });
      return;
    }

    const parsedTp = parseFloat(tpInput);
    const parsedSl = parseFloat(slInput);
    const resolvedTp =
      side === 'BUY'
        ? Number.isFinite(parsedTp) && parsedTp > execPrice
          ? parsedTp
          : defaultSpotTp
        : undefined;
    const resolvedSl =
      side === 'BUY'
        ? Number.isFinite(parsedSl) && parsedSl > 0 && parsedSl < execPrice
          ? parsedSl
          : defaultSpotSl
        : undefined;

    setDispatchingOrder(true);
    try {
      const res = await binanceApi.executeOrder({
        order: {
          symbol: pair.binanceSymbol,
          market: 'SPOT',
          side,
          orderType,
          notionalUsdt: Number(estTotalUsdt.toFixed(2)),
          limitPrice: orderType === 'LIMIT' ? execPrice : undefined,
          takeProfit: resolvedTp,
          stopLoss: resolvedSl,
          sourceLabel: 'Spot Trading Intelligence',
        },
        automated: false,
      });
      if (!mountedRef.current) return;
      if (res.ok) {
        const qtyNum = parseFloat(res.data.executedQty) || estBaseQty;
        const fillPrice = res.data.avgPrice > 0 ? res.data.avgPrice : execPrice;
        const realized =
          side === 'SELL' && holding && holding.avgEntry > 0
            ? (fillPrice - holding.avgEntry) * Math.min(holding.quantity, qtyNum) - estFee
            : 0;
        const bracketNote = (res.data.entry.protectiveOrders ?? [])
          .map((b) => `${b.type}:${formatPrice(b.price, pair.decimals)}(${b.status})`)
          .join(' · ');
        recordLiveDeskExecution({
          env: binanceEnv,
          market: 'SPOT',
          symbol: pair.binanceSymbol,
          side,
          quantity: qtyNum,
          avgPrice: fillPrice,
          notionalUsdt: qtyNum * fillPrice,
          orderId: res.data.orderId,
          realizedPnl: realized,
          note: `Binance ${binanceEnv.toUpperCase()} Spot ${orderType}${res.data.orderId ? ` #${res.data.orderId}` : ''}${bracketNote ? ` · ${bracketNote}` : ''}`,
        });
        setOrderNotice({
          ok: true,
          text: `Executed on Binance #${res.data.orderId ?? 'sent'}: ${side} ${qtyNum.toFixed(5)} ${pair.base} @ $${formatPrice(fillPrice, pair.decimals)}${bracketNote ? ` · ${bracketNote}` : ''}`,
        });
        void syncBinanceAccount(true, true);
      } else {
        setOrderNotice({ ok: false, text: res.error || 'Binance order blocked by risk gate.' });
      }
    } catch (err) {
      if (mountedRef.current) {
        setOrderNotice({
          ok: false,
          text: err instanceof Error ? err.message : 'Unable to submit Spot order.',
        });
      }
    } finally {
      if (mountedRef.current) setDispatchingOrder(false);
    }
  };

  const applyPct = (pct: number) => {
    if (side === 'BUY') {
      setAmountInput(((cashUsdt / (1 + effectiveFeeRate)) * pct).toFixed(2));
    } else if (holding) {
      setAmountInput((holding.quantity * pct).toFixed(6));
    }
  };

  const jumpToTool = (tab: SpotToolTab) => {
    setToolTab(tab);
    deckRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSelectPair = (sym: string) => {
    setSelectedSymbol(sym);
    setLimitPrice('');
    setTpInput('');
    setSlInput('');
    setOrderNotice(null);
  };

  const handlePrefillOrder = (params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    limitPrice?: number;
    amount?: string;
  }) => {
    setSelectedSymbol(params.symbol);
    setSide(params.side);
    if (params.limitPrice) {
      setOrderType('LIMIT');
      setLimitPrice(String(params.limitPrice));
    } else {
      setOrderType('MARKET');
      setLimitPrice('');
    }
    if (params.amount) setAmountInput(params.amount);
    setOrderNotice(null);
    ticketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleSendLevelToPlanner = (price: number, kind: 'Support' | 'Resistance' | 'Pivot') => {
    setPrefillPlanLevel({ price, kind, nonce: Date.now() });
    setToolTab('planner');
    deckRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const activePairForDeck = useMemo(
    () => ({
      ...pair,
      price: displayPrice,
      high24h,
      low24h,
      candles: activeCandles,
    }),
    [pair, displayPrice, high24h, low24h, activeCandles]
  );

  return (
    <div className="space-y-4">
      {/* Header: Spot Trading Intelligence + Quick-Pick Pairs + Ticker + 5-Pillar Jump Bar */}
      <div className="rounded-xl border border-[#162B4D] bg-[#081222]/90 overflow-hidden">
        {/* Top bar: Title + Quick-Pick Pair Switcher */}
        <div className="px-4 py-2.5 border-b border-white/[0.07] bg-[#06070A]/65 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-display text-xs font-semibold tracking-wide text-[#F8FAFC] uppercase whitespace-nowrap">
              Spot Trading Intelligence
            </span>
            <span className="text-[11px] font-mono tabular-nums text-[#0ECB81] whitespace-nowrap">
              {sseConnected ? 'Binance DEMO · 250ms' : 'Binance DEMO · Sync'}
            </span>
            <span className="hidden sm:inline px-1.5 py-0.5 rounded border border-[#F0B90B]/35 bg-[#F0B90B]/10 text-[10px] font-mono text-[#FDE68A] whitespace-nowrap">
              Manual + Buy/Sell Zones (Automation Suspended)
            </span>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto max-w-full pb-0.5 sm:pb-0">
            {quickPickPairs.map((c) => {
              const chg = c.open24h > 0 ? ((c.price - c.open24h) / c.open24h) * 100 : 0;
              const isSelected = c.symbol === pair.symbol;
              return (
                <button
                  key={c.symbol}
                  type="button"
                  onClick={() => handleSelectPair(c.symbol)}
                  className={`px-2 py-1 rounded text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer border ${
                    isSelected
                      ? 'bg-[#162B4D] border-[#38BDF8]/50 text-[#F8FAFC] font-semibold'
                      : 'bg-white/[0.03] border-white/[0.06] text-[#9DA7B5] hover:text-[#EAECEF] hover:bg-white/[0.07]'
                  }`}
                >
                  <span>{c.base}</span>{' '}
                  <span className={chg >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                    {chg >= 0 ? '+' : ''}
                    {chg.toFixed(1)}%
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Ticker & Indicator Strip */}
        <div className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => toggleFavorite(pair.symbol)}
                aria-label="Toggle watchlist favorite"
                className="text-[#848E9C] hover:text-[#F0B90B] cursor-pointer"
              >
                <Star
                  className={`w-4 h-4 ${
                    favorites.includes(pair.symbol) ? 'fill-[#F0B90B] text-[#F0B90B]' : ''
                  }`}
                />
              </button>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-lg font-bold text-[#F8FAFC]">
                    {pair.base} / {pair.quote}
                  </h2>
                  <span className="text-xs text-[#93C5FD]">
                    {CRYPTO_CATEGORIES[pair.symbol] ?? 'Layer 1'}
                  </span>
                </div>
                <div className="text-xs text-[#848E9C]">{pair.name}</div>
              </div>
            </div>

            <div className="font-mono tabular-nums pl-3 border-l border-white/[0.08]">
              <div className={`text-lg font-semibold ${change24h >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                ${formatPrice(displayPrice, pair.decimals)}
              </div>
              <div className={`text-[11px] ${change24h >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                {formatPct(change24h)} (24h)
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-mono tabular-nums">
            {liveBid && liveAsk && (
              <div>
                <div className="text-[11px] font-sans text-[#848E9C]">Bid / Ask</div>
                <div>
                  <span className="text-[#0ECB81]">{formatPrice(liveBid, pair.decimals)}</span>
                  <span className="text-[#6E7785]"> / </span>
                  <span className="text-[#F6465D]">{formatPrice(liveAsk, pair.decimals)}</span>
                </div>
              </div>
            )}
            <div>
              <div className="text-[11px] font-sans text-[#848E9C]">24h High / Low</div>
              <div className="text-[#EAECEF]">
                {formatPrice(high24h, pair.decimals)} / {formatPrice(low24h, pair.decimals)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-[#848E9C]">24h Volume</div>
              <div className="text-[#EAECEF]">${formatCompactNumber(pair.volume24h)}</div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-[#848E9C]">RSI (14)</div>
              <div
                className={
                  tech.rsi < 38 ? 'text-[#0ECB81]' : tech.rsi > 65 ? 'text-[#F6465D]' : 'text-[#EAECEF]'
                }
              >
                {tech.rsi.toFixed(1)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-[#848E9C]">MACD Hist</div>
              <div className={tech.macdHist >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                {tech.macdHist >= 0 ? '+' : ''}
                {tech.macdHist.toFixed(pair.decimals > 2 ? 4 : 2)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-[#848E9C]">Trend / Structure</div>
              <div
                className={`font-sans font-medium ${
                  sr.direction === 'Bullish Uptrend'
                    ? 'text-[#0ECB81]'
                    : sr.direction === 'Bearish Downtrend'
                      ? 'text-[#F6465D]'
                      : 'text-[#F0B90B]'
                }`}
              >
                {sr.structure}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-[#848E9C]">Bollinger</div>
              <div className="font-sans text-[#CBD5E1]">
                {sr.bbRegime} · {tech.bbPosition}
              </div>
            </div>
            <button
              type="button"
              onClick={() => jumpToTool('watchlist')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] font-sans text-xs text-[#DBEAFE] cursor-pointer whitespace-nowrap"
            >
              <Bell className="w-3.5 h-3.5 text-[#38BDF8]" />
              Alerts ({activeAlertsCount})
            </button>
          </div>
        </div>

        {/* 5-Pillar Spot Intelligence Jump Bar */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 border-t border-white/[0.08] divide-y lg:divide-y-0 divide-x divide-white/[0.08] bg-[#0B0E13]/70 text-xs">
          <button
            type="button"
            onClick={() => jumpToTool('technical')}
            className={`px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
              toolTab === 'technical' ? 'bg-[#162B4D]/45' : 'hover:bg-white/[0.04]'
            }`}
          >
            <div className="text-[11px] text-[#848E9C]">Indicators &amp; S/R</div>
            <div className="mt-0.5 flex items-center justify-between gap-2">
              <span
                className={`font-semibold ${
                  tech.verdict.includes('Buy')
                    ? 'text-[#0ECB81]'
                    : tech.verdict.includes('Sell')
                      ? 'text-[#F6465D]'
                      : 'text-[#F0B90B]'
                }`}
              >
                {tech.verdict}
              </span>
              <span className="font-mono text-[10.5px] text-[#848E9C] truncate">{sr.maAlignment}</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => jumpToTool('planner')}
            className={`px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
              toolTab === 'planner' ? 'bg-[#162B4D]/45' : 'hover:bg-white/[0.04]'
            }`}
          >
            <div className="text-[11px] text-[#848E9C]">Trading Planner</div>
            <div className="mt-0.5 font-mono tabular-nums flex items-center justify-between gap-2">
              <span className="text-[#38BDF8] font-medium">
                {sr.impliedRR ? `${sr.impliedRR.toFixed(1)}R setup` : 'Entry / SL / TP'}
              </span>
              <span className="text-[10.5px] text-[#848E9C]">
                {planOverlay?.symbol === pair.symbol ? 'Plotted' : 'Ready'}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => jumpToTool('watchlist')}
            className={`px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
              toolTab === 'watchlist' ? 'bg-[#162B4D]/45' : 'hover:bg-white/[0.04]'
            }`}
          >
            <div className="text-[11px] text-[#848E9C]">Watchlist &amp; Alerts</div>
            <div className="mt-0.5 font-mono tabular-nums flex items-center justify-between gap-2">
              <span className="text-[#F0B90B] font-medium">{cryptoFavCount} starred</span>
              <span className="text-[10.5px] text-[#38BDF8]">{activeAlertsCount} active</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => jumpToTool('pairs')}
            className={`px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
              toolTab === 'pairs' ? 'bg-[#162B4D]/45' : 'hover:bg-white/[0.04]'
            }`}
          >
            <div className="text-[11px] text-[#848E9C]">All Pairs ({cryptos.length})</div>
            <div className="mt-0.5 font-mono tabular-nums flex items-center justify-between gap-2">
              <span className="text-[#F8FAFC] font-medium">{topGainer.pair.base}</span>
              <span className={`text-[10.5px] ${topGainer.chg >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                {formatPct(topGainer.chg)}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => jumpToTool('portfolio')}
            className={`px-3.5 py-2.5 text-left transition-colors cursor-pointer col-span-2 md:col-span-1 ${
              toolTab === 'portfolio' ? 'bg-[#162B4D]/45' : 'hover:bg-white/[0.04]'
            }`}
          >
            <div className="text-[11px] text-[#848E9C]">Portfolio &amp; Signals</div>
            <div className="mt-0.5 font-mono tabular-nums flex items-center justify-between gap-2">
              <span className="text-[#EAECEF] font-medium">
                {formatMoney(metrics.spotValue, displayCurrency, { compact: true, hide: hideBalances })}
              </span>
              <span className="text-[10.5px] text-[#93C5FD]">{activeSignalsCount} sigs</span>
            </div>
          </button>
        </div>
      </div>

      {/* Explicit Where-to-Buy & Where-to-Sell Indicator Bar */}
      <section className="rounded-xl border border-white/[0.08] bg-[#0B0E13] px-4 py-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 items-center">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-wider text-[#848E9C]">
              <span>Where to Buy &amp; Sell · {pair.base}/{pair.quote}</span>
              <span className="text-white/20">·</span>
              <span className="text-[#CBD5E1] tabular-nums">R:R {buySellPlan.riskReward}:1</span>
            </div>
            <div className="flex items-center gap-2">
              {buySellPlan.actionNow === 'BUY_ZONE' ? (
                <ArrowUpRight className="w-4 h-4 text-[#0ECB81] shrink-0" />
              ) : (
                <ArrowDownRight
                  className={`w-4 h-4 shrink-0 ${
                    buySellPlan.actionNow === 'TAKE_PROFIT' || buySellPlan.actionNow === 'SELL_ZONE'
                      ? 'text-[#F0B90B]'
                      : 'text-[#38BDF8]'
                  }`}
                />
              )}
              <span
                className={`text-sm font-mono font-bold ${
                  buySellPlan.actionNow === 'BUY_ZONE'
                    ? 'text-[#0ECB81]'
                    : buySellPlan.actionNow === 'TAKE_PROFIT' || buySellPlan.actionNow === 'SELL_ZONE'
                      ? 'text-[#F0B90B]'
                      : 'text-[#7DD3FC]'
                }`}
              >
                {buySellPlan.actionLabel}
              </span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-[#848E9C]">
              Live ${formatPrice(displayPrice, pair.decimals)} · RSI {tech.rsi.toFixed(0)} · {tech.emaTrend}
            </div>
          </div>

          <div className="border-t sm:border-t-0 sm:border-l border-white/[0.07] pt-2.5 sm:pt-0 sm:pl-3.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#0ECB81]">
                Where to Buy (Zone)
              </div>
              <div className="text-sm font-mono font-semibold tabular-nums text-[#F8FAFC] mt-0.5">
                ${formatPrice(buySellPlan.buyZoneLow, pair.decimals)} – ${formatPrice(buySellPlan.buyZoneHigh, pair.decimals)}
              </div>
              <div className="text-[10.5px] font-mono tabular-nums text-[#848E9C]">
                Ideal bid ${formatPrice(buySellPlan.idealBuyPrice, pair.decimals)}
                {buySellPlan.pullbackPct > 0.2 ? ` (-${buySellPlan.pullbackPct.toFixed(1)}%)` : ' (At zone)'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSide('BUY');
                setOrderType('LIMIT');
                setLimitPrice(buySellPlan.idealBuyPrice.toFixed(pair.decimals));
                setTpInput(buySellPlan.sellTarget1.toFixed(pair.decimals));
                setSlInput(buySellPlan.stopLoss.toFixed(pair.decimals));
                setOrderNotice(null);
                ticketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              className="shrink-0 px-2.5 py-1.5 rounded-lg border border-[#0ECB81]/45 bg-[#0ECB81]/12 hover:bg-[#0ECB81]/22 text-[11px] font-semibold text-[#6EE7B7] cursor-pointer whitespace-nowrap"
            >
              Bid @ Zone
            </button>
          </div>

          <div className="border-t xl:border-t-0 xl:border-l border-white/[0.07] pt-2.5 xl:pt-0 xl:pl-3.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#38BDF8]">
                Where to Sell (Targets)
              </div>
              <div className="text-sm font-mono font-semibold tabular-nums text-[#F8FAFC] mt-0.5">
                T1 ${formatPrice(buySellPlan.sellTarget1, pair.decimals)}{' '}
                <span className="text-[11px] text-[#0ECB81]">(+{buySellPlan.upsideToT1Pct.toFixed(1)}%)</span>
              </div>
              <div className="text-[10.5px] font-mono tabular-nums text-[#F0B90B]">
                T2 ${formatPrice(buySellPlan.sellTarget2, pair.decimals)} (+{buySellPlan.upsideToT2Pct.toFixed(1)}%)
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSide('SELL');
                setOrderType('LIMIT');
                setLimitPrice(buySellPlan.sellTarget1.toFixed(pair.decimals));
                if (holding) {
                  setAmountInput(Number(holding.quantity.toFixed(5)).toString());
                }
                setOrderNotice(null);
                ticketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              className="shrink-0 px-2.5 py-1.5 rounded-lg border border-[#38BDF8]/45 bg-[#38BDF8]/12 hover:bg-[#38BDF8]/22 text-[11px] font-semibold text-[#BAE6FD] cursor-pointer whitespace-nowrap"
            >
              Sell @ T1
            </button>
          </div>

          <div className="border-t xl:border-t-0 sm:border-l border-white/[0.07] pt-2.5 xl:pt-0 sm:pl-3.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#F6465D]">
                Stop-Loss Floor
              </div>
              <div className="text-sm font-mono font-semibold tabular-nums text-[#FDA4AF] mt-0.5">
                ${formatPrice(buySellPlan.stopLoss, pair.decimals)}
              </div>
              <div className="text-[10.5px] font-mono tabular-nums text-[#848E9C]">
                -{buySellPlan.downsideToStopPct.toFixed(1)}% invalidation
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSide('BUY');
                setTpInput(buySellPlan.sellTarget1.toFixed(pair.decimals));
                setSlInput(buySellPlan.stopLoss.toFixed(pair.decimals));
                setOrderNotice({
                  ok: true,
                  text: `OCO prefilled for ${pair.base}: TP $${formatPrice(buySellPlan.sellTarget1, pair.decimals)} · SL $${formatPrice(buySellPlan.stopLoss, pair.decimals)}.`,
                });
                ticketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              className="shrink-0 px-2.5 py-1.5 rounded-lg border border-[#F0B90B]/45 bg-[#F0B90B]/12 hover:bg-[#F0B90B]/22 text-[11px] font-semibold text-[#FDE68A] cursor-pointer whitespace-nowrap"
            >
              Apply OCO TP/SL
            </button>
          </div>
        </div>
      </section>

      {/* Main Responsive Terminal Grid (Mobile stacks: Chart -> Order Ticket -> OrderBook -> Pairs) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Pair Selector Sidebar */}
        <div className="order-4 xl:order-1 xl:col-span-2 rounded-xl border border-white/[0.08] bg-[#0B0E13] flex flex-col overflow-hidden max-h-[485px]">
          <div className="p-2.5 border-b border-white/[0.07] space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Search ${cryptos.length} supported pairs...`}
                className="w-full rounded-lg border border-white/[0.08] bg-[#06070A] pl-8 pr-2.5 py-1.5 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => setOnlyFavs(false)}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  !onlyFavs ? 'bg-white/[0.1] text-[#EAECEF]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                All ({cryptos.length})
              </button>
              <button
                type="button"
                onClick={() => setOnlyFavs(true)}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  onlyFavs ? 'bg-white/[0.1] text-[#F0B90B]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                Watch ({cryptoFavCount})
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04]">
            {filteredPairs.length === 0 ? (
              <div className="p-5 text-center text-xs text-[#848E9C]">No matching pairs found.</div>
            ) : (
              filteredPairs.map((c) => {
                const chg = c.open24h > 0 ? ((c.price - c.open24h) / c.open24h) * 100 : 0;
                const isSelected = c.symbol === pair.symbol;
                const isFav = favorites.includes(c.symbol);
                const isOwned = spotHoldings.some((h) => h.symbol === c.symbol);
                return (
                  <div
                    key={c.symbol}
                    onClick={() => handleSelectPair(c.symbol)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectPair(c.symbol);
                      }
                    }}
                    className={`flex items-center justify-between px-2.5 py-2 text-xs cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#162B4D]/55' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavorite(c.symbol);
                        }}
                        aria-label={`Favorite ${c.symbol}`}
                        className="text-[#6E7785] hover:text-[#F0B90B] cursor-pointer shrink-0"
                      >
                        <Star className={`w-3 h-3 ${isFav ? 'fill-[#F0B90B] text-[#F0B90B]' : ''}`} />
                      </button>
                      <div className="truncate">
                        <div className="truncate">
                          <span className="font-semibold text-[#EAECEF]">{c.base}</span>
                          {isOwned && (
                            <span className="ml-1 text-[9.5px] text-[#38BDF8]">Held</span>
                          )}
                        </div>
                        <div className="text-[10px] text-[#6E7785] truncate">
                          {CRYPTO_CATEGORIES[c.symbol] ?? 'Layer 1'}
                        </div>
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0 pl-1">
                      {(() => {
                        const qz = computeQuickSpotZones(c);
                        return (
                          <>
                            <div className="text-[11px] text-[#EAECEF] flex items-center justify-end gap-1">
                              {qz.inBuyZone && (
                                <span className="px-1 rounded bg-[#0ECB81]/15 text-[8.5px] font-semibold text-[#0ECB81]">
                                  BUY
                                </span>
                              )}
                              {qz.inSellZone && (
                                <span className="px-1 rounded bg-[#F0B90B]/15 text-[8.5px] font-semibold text-[#F0B90B]">
                                  SELL
                                </span>
                              )}
                              <span>{formatPrice(c.price, c.decimals)}</span>
                            </div>
                            <div className={`text-[10px] ${chg >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                              {formatPct(chg)}
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Chart (Primary Focus) */}
        <div className="order-1 xl:order-2 xl:col-span-5 rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden flex flex-col">
          <CandlestickChart
            candles={activeCandles}
            decimals={pair.decimals}
            height={400}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            priceLines={priceLines}
            defaultShowEMA
            defaultShowSMA
            defaultShowBB
            clockOffsetMs={clockOffsetMs}
            liveCountdown
          />
          <div className="mt-auto px-4 py-2 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#848E9C]">
            <span className="font-mono tabular-nums truncate">
              {holding
                ? `Held ${holding.quantity.toFixed(4)} ${pair.base} @ $${formatPrice(holding.avgEntry, pair.decimals)}`
                : sr.nearestSupport && sr.nearestResistance
                  ? `SUP1 $${formatPrice(sr.nearestSupport.price, pair.decimals)} · RES1 $${formatPrice(sr.nearestResistance.price, pair.decimals)}`
                  : `No ${pair.base} currently held`}
            </span>
            <div className="flex items-center gap-3 shrink-0">
              {planOverlay?.symbol === pair.symbol && (
                <button
                  type="button"
                  onClick={() => setPlanOverlay(null)}
                  className="text-[#38BDF8] hover:text-[#EAECEF] cursor-pointer whitespace-nowrap"
                >
                  Clear Plan Lines
                </button>
              )}
              <button
                type="button"
                onClick={() => jumpToTool('planner')}
                className="inline-flex items-center gap-1 hover:text-[#EAECEF] cursor-pointer whitespace-nowrap"
              >
                <Crosshair className="w-3 h-3 text-[#F0B90B]" />
                Plan Trade
              </button>
              <button
                type="button"
                onClick={() => setShowBuySellOnChart((v) => !v)}
                className={`cursor-pointer transition-colors whitespace-nowrap ${
                  showBuySellOnChart ? 'text-[#0ECB81] font-medium' : 'hover:text-[#EAECEF]'
                }`}
              >
                {showBuySellOnChart ? 'Buy/Sell Zones: On' : 'Plot Buy/Sell Zones'}
              </button>
              <button
                type="button"
                onClick={() => setShowPivotsOnChart((v) => !v)}
                className={`cursor-pointer transition-colors whitespace-nowrap ${
                  showPivotsOnChart ? 'text-[#38BDF8] font-medium' : 'hover:text-[#EAECEF]'
                }`}
              >
                {showPivotsOnChart ? 'S/R Lines: On' : 'Plot S/R Lines'}
              </button>
            </div>
          </div>
        </div>

        {/* Order Book */}
        <div className="order-3 xl:order-3 xl:col-span-2 rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden min-h-[380px]">
          <OrderBook
            price={displayPrice}
            baseSymbol={pair.base}
            decimals={pair.decimals}
            rows={8}
            binanceSymbol={pair.binanceSymbol}
            market="SPOT"
            onSelectPrice={(p) => {
              setOrderType('LIMIT');
              setLimitPrice(p.toFixed(pair.decimals));
            }}
          />
        </div>

        {/* Buy / Sell Spot Ticket */}
        <form
          ref={ticketRef}
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="order-2 xl:order-4 xl:col-span-3 rounded-xl border border-white/[0.08] bg-[#0B0E13] p-4 flex flex-col justify-between space-y-4"
        >
          <div className="space-y-3.5">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setSide('BUY');
                  setAmountInput('500');
                  setOrderNotice(null);
                }}
                className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  side === 'BUY' ? 'bg-[#0ECB81] text-[#06070A]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                Buy {pair.base}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSide('SELL');
                  setAmountInput(holding ? (holding.quantity * 0.25).toFixed(4) : '0');
                  setOrderNotice(null);
                }}
                className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  side === 'SELL' ? 'bg-[#F6465D] text-white' : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                Sell {pair.base}
              </button>
            </div>

            <div className="flex items-center justify-between border-b border-white/[0.07] text-xs font-medium">
              <div className="flex items-center gap-4">
                {(['MARKET', 'LIMIT'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setOrderType(t)}
                    className={`pb-2 border-b-2 transition-colors cursor-pointer ${
                      orderType === t
                        ? 'border-[#F0B90B] text-[#EAECEF]'
                        : 'border-transparent text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {t === 'MARKET' ? 'Market' : 'Limit'}
                  </button>
                ))}
              </div>
              {canRouteBinanceDemo ? (
                <span className="pb-1.5 text-[10.5px] font-mono text-[#0ECB81]">
                  Binance {binanceEnv.toUpperCase()} (Manual)
                </span>
              ) : (
                <span className="pb-1.5 text-[10.5px] font-mono text-[#F0B90B]">Unlock to Trade</span>
              )}
            </div>

            {orderType === 'LIMIT' && (
              <div>
                <div className="flex items-center justify-between text-[11px] text-[#848E9C] mb-1">
                  <label>Limit Price (USDT)</label>
                  {sr.nearestSupport && side === 'BUY' && (
                    <button
                      type="button"
                      onClick={() => setLimitPrice(sr.nearestSupport!.price.toFixed(pair.decimals))}
                      className="text-[10px] font-mono text-[#0ECB81] hover:underline cursor-pointer"
                    >
                      SUP1 {formatPrice(sr.nearestSupport.price, pair.decimals)}
                    </button>
                  )}
                  {sr.nearestResistance && side === 'SELL' && (
                    <button
                      type="button"
                      onClick={() => setLimitPrice(sr.nearestResistance!.price.toFixed(pair.decimals))}
                      className="text-[10px] font-mono text-[#F6465D] hover:underline cursor-pointer"
                    >
                      RES1 {formatPrice(sr.nearestResistance.price, pair.decimals)}
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  step="any"
                  value={limitPrice}
                  onChange={(e) => setLimitPrice(e.target.value)}
                  placeholder={formatPrice(displayPrice, pair.decimals)}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-2 text-xs font-mono tabular-nums text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                />
              </div>
            )}

            <div>
              <div className="flex items-center justify-between text-[11px] text-[#848E9C] mb-1">
                <span>{side === 'BUY' ? 'Spend (USDT)' : `Sell Amount (${pair.base})`}</span>
                <span className="font-mono tabular-nums">
                  {side === 'BUY'
                    ? formatMoney(cashUsdt, 'USDT', { hide: hideBalances })
                    : `${(holding?.quantity ?? 0).toFixed(4)} ${pair.base}`}
                </span>
              </div>
              <input
                type="number"
                min={0}
                step="any"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-2 text-xs font-mono tabular-nums text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
              />
              <div className="grid grid-cols-4 gap-1.5 mt-2">
                {[0.25, 0.5, 0.75, 1].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => applyPct(pct)}
                    className="py-1 text-[11px] font-mono rounded bg-white/[0.04] hover:bg-white/[0.09] text-[#CBD5E1] cursor-pointer"
                  >
                    {pct * 100}%
                  </button>
                ))}
              </div>
            </div>

            {side === 'BUY' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10.5px] text-[#848E9C]">
                  <span className="font-medium text-[#CBD5E1]">Binance OCO TP / SL (Always Attached)</span>
                  <span className="font-mono text-[10px] text-[#0ECB81]">Auto +4% / -2%</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-mono text-[#0ECB81] mb-1">Take-Profit</label>
                    <input
                      type="number"
                      step="any"
                      value={tpInput}
                      onChange={(e) => setTpInput(e.target.value)}
                      placeholder={defaultSpotTp > 0 ? formatPrice(defaultSpotTp, pair.decimals) : 'Auto +4%'}
                      className="w-full rounded-lg border border-[#0ECB81]/25 bg-[#06070A] px-2.5 py-1.5 text-[11px] font-mono tabular-nums text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-[#F6465D] mb-1">Stop-Loss</label>
                    <input
                      type="number"
                      step="any"
                      value={slInput}
                      onChange={(e) => setSlInput(e.target.value)}
                      placeholder={defaultSpotSl > 0 ? formatPrice(defaultSpotSl, pair.decimals) : 'Auto -2%'}
                      className="w-full rounded-lg border border-[#F6465D]/25 bg-[#06070A] px-2.5 py-1.5 text-[11px] font-mono tabular-nums text-[#EAECEF] focus:border-[#F6465D] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-white/[0.07] space-y-1.5 text-[11px] font-mono tabular-nums">
              <div className="flex justify-between text-[#848E9C]">
                <span className="font-sans">{side === 'BUY' ? 'Est. Receive' : 'Est. Proceeds'}</span>
                <span className="text-[#EAECEF]">
                  {side === 'BUY'
                    ? `${estBaseQty.toFixed(5)} ${pair.base}`
                    : `$${estTotalUsdt.toFixed(2)} USDT`}
                </span>
              </div>
              <div className="flex justify-between text-[#848E9C]">
                <span className="font-sans">
                  Spot Fee ({(effectiveFeeRate * 100).toFixed(3)}%)
                </span>
                <span className="text-[#CBD5E1]">${estFee.toFixed(2)}</span>
              </div>
              {estSellPnl !== null && (
                <div className="flex justify-between text-[#848E9C]">
                  <span className="font-sans">Est. Realized PnL</span>
                  <span className={estSellPnl >= 0 ? 'text-[#0ECB81] font-medium' : 'text-[#F6465D] font-medium'}>
                    {estSellPnl >= 0 ? '+' : ''}${estSellPnl.toFixed(2)}
                  </span>
                </div>
              )}
            </div>

            <label className="flex items-center justify-between text-[11px] text-[#848E9C] cursor-pointer">
              <span>BNB fee discount (−25%)</span>
              <input
                type="checkbox"
                checked={useBnbDiscount && hasBnb}
                disabled={!hasBnb}
                onChange={(e) => setUseBnbDiscount(e.target.checked)}
                className="accent-[#F0B90B] w-3.5 h-3.5"
              />
            </label>

            {orderNotice && (
              <div
                className={`rounded-lg border px-2.5 py-2 text-[11px] leading-snug ${
                  orderNotice.ok
                    ? 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#0ECB81]'
                    : 'border-[#F6465D]/35 bg-[#F6465D]/10 text-[#F6465D]'
                }`}
              >
                {orderNotice.text}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={dispatchingOrder}
            className={`w-full py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
              side === 'BUY'
                ? 'bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A]'
                : 'bg-[#F6465D] hover:bg-[#FF586E] text-white'
            }`}
          >
            {dispatchingOrder
              ? 'Sending to Binance…'
              : !canRouteBinanceDemo
                ? 'Unlock Binance in Top Bar to Trade'
                : side === 'BUY'
                  ? `Buy ${pair.base} on Binance + OCO TP/SL`
                  : `Sell ${pair.base} on Binance`}
          </button>
        </form>
      </div>

      {/* 5-PILLAR SPOT TRADING INTELLIGENCE SUITE */}
      <div ref={deckRef}>
        <SpotAnalyticsDeck
          store={store}
          pair={activePairForDeck}
          timeframe={timeframe}
          activeTab={toolTab}
          onTabChange={setToolTab}
          onSelectPair={handleSelectPair}
          onPrefillOrder={handlePrefillOrder}
          showPivotsOnChart={showPivotsOnChart}
          onTogglePivotsOnChart={() => setShowPivotsOnChart((v) => !v)}
          planOverlay={planOverlay}
          onSetPlanOverlay={setPlanOverlay}
          prefillPlanLevel={prefillPlanLevel}
          onSendLevelToPlanner={handleSendLevelToPlanner}
        />
      </div>
    </div>
  );
};
