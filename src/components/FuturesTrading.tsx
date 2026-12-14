import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, ShieldAlert, SlidersHorizontal, Star, X } from 'lucide-react';
import { Candle, CryptoPair, FuturesContractType, FuturesPosition, Timeframe } from '../types/trading';
import { calcFuturesPnl, TradingStore } from '../store/useTradingStore';
import { CandlestickChart, PriceLineOverlay } from './CandlestickChart';
import { OrderBook } from './OrderBook';
import { fetchLiveTerminalFeed } from '../marketData/marketDataProvider';
import {
  FuturesAnalyticsDeck,
  FuturesToolTab,
  getTierForNotional,
  LoadedSetupPayload,
} from './futures/FuturesAnalyticsDeck';
import { analyzeCandles, computeATR } from '../utils/indicators';
import {
  buildContractSpec,
  calcCoinMPnlCoin,
  calculateContractLiquidation,
  classifyOiPriceRegime,
  formatFundingCountdown,
  getNextFundingTimestampMs,
  isCoinMSupported,
  loadFuturesContractType,
  saveFuturesContractType,
} from '../utils/futuresContracts';
import {
  formatCompactNumber,
  formatDateTime,
  formatMoney,
  formatPct,
  formatPrice,
} from '../utils/format';

interface FuturesTradingProps {
  store: TradingStore;
  initialSymbol?: string;
}

const LEVERAGE_PRESETS = [1, 3, 5, 10, 20, 50, 100, 125];

export const FuturesTrading: React.FC<FuturesTradingProps> = ({ store, initialSymbol }) => {
  const {
    cryptos,
    cryptoMap,
    cashUsdt,
    futuresPositions,
    tradeHistory,
    favorites,
    toggleFavorite,
    displayCurrency,
    hideBalances,
    riskSettings,
    nextFundingTimeMs,
    openFuturesPosition,
    closeFuturesPosition,
    updatePositionTpSl,
    adjustPositionMargin,
  } = store;

  const [contractType, setContractType] = useState<FuturesContractType>(() =>
    loadFuturesContractType()
  );
  const [selectedSymbol, setSelectedSymbol] = useState(initialSymbol ? initialSymbol.toUpperCase() : 'BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [liveContractMeta, setLiveContractMeta] = useState<{
    symbol: string;
    price: number;
    open24h: number;
    high24h: number;
    low24h: number;
    volume24h: number;
    fundingRate: number;
    candles: Candle[];
  } | null>(null);

  useEffect(() => {
    if (!initialSymbol) return;
    const upper = initialSymbol.trim().toUpperCase();
    if (!upper) return;
    setSelectedSymbol(upper);
    const base = upper.endsWith('USDT') ? upper.slice(0, -4) : upper;
    if (contractType === 'COIN_M' && !isCoinMSupported(base)) {
      setContractType('USDS_M');
      saveFuturesContractType('USDS_M');
    }
  }, [initialSymbol, contractType]);

  // Tick 1s live funding countdown
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Live Binance Futures klines & live contract snapshot sync
  useEffect(() => {
    let active = true;
    const hydrateFuturesFeed = async (forceKlines = false) => {
      try {
        const res = await fetchLiveTerminalFeed({
          symbol: selectedSymbol,
          timeframe,
          limit: 64,
          market: 'FUTURES',
        });
        if (!active) return;
        if (res.ok && res.candles.length > 0) {
          const tk = res.snapshot.ticker;
          setLiveContractMeta({
            symbol: selectedSymbol,
            price: Number.isFinite(tk.price) && tk.price > 0 ? tk.price : res.candles[res.candles.length - 1].close,
            open24h: Number.isFinite(tk.open24h) && tk.open24h > 0 ? tk.open24h : res.candles[0].open,
            high24h: Number.isFinite(tk.high24h) && tk.high24h > 0 ? tk.high24h : tk.price,
            low24h: Number.isFinite(tk.low24h) && tk.low24h > 0 ? tk.low24h : tk.price,
            volume24h: Number.isFinite(tk.volume24h) && tk.volume24h >= 0 ? tk.volume24h : 0,
            fundingRate: typeof tk.fundingRate === 'number' && Number.isFinite(tk.fundingRate) ? tk.fundingRate : 0.0001,
            candles: res.candles,
          });
        }
      } catch {
        // Store kline fallback below
      }
      void store.loadBinanceKlines(selectedSymbol, timeframe, 'FUTURES', forceKlines);
    };

    void hydrateFuturesFeed(true);
    const gap =
      timeframe === '1m' || timeframe === '3m'
        ? 2_000
        : timeframe === '5m' || timeframe === '15m'
          ? 4_000
          : 10_000;
    const t = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void hydrateFuturesFeed(false);
    }, gap);
    return () => {
      active = false;
      window.clearInterval(t);
    };
  }, [selectedSymbol, timeframe, store.loadBinanceKlines]);

  const [marginMode, setMarginMode] = useState<'ISOLATED' | 'CROSS'>('ISOLATED');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [leverage, setLeverage] = useState<number>(10);
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [marginInput, setMarginInput] = useState<string>('1000');
  const [tpInput, setTpInput] = useState<string>('');
  const [slInput, setSlInput] = useState<string>('');
  const [loadedSideHint, setLoadedSideHint] = useState<'LONG' | 'SHORT' | null>(null);
  const [positionsTab, setPositionsTab] = useState<'positions' | 'history'>('positions');
  const [toolTab, setToolTab] = useState<FuturesToolTab>('analysis');

  // Edit TP/SL modal state
  const [editTpSlPos, setEditTpSlPos] = useState<FuturesPosition | null>(null);
  const [modalTp, setModalTp] = useState('');
  const [modalSl, setModalSl] = useState('');

  // Adjust Margin modal state
  const [marginModalPos, setMarginModalPos] = useState<FuturesPosition | null>(null);
  const [marginAction, setMarginAction] = useState<'ADD' | 'REMOVE'>('ADD');
  const [marginDelta, setMarginDelta] = useState('500');

  const ticketRef = useRef<HTMLDivElement>(null);
  const deckRef = useRef<HTMLDivElement>(null);

  const availablePairs = useMemo(
    () =>
      contractType === 'COIN_M'
        ? cryptos.filter((c) => isCoinMSupported(c.base))
        : cryptos,
    [cryptos, contractType]
  );

  const pair = useMemo<CryptoPair>(() => {
    const activeMeta = liveContractMeta?.symbol === selectedSymbol ? liveContractMeta : null;
    const found = cryptoMap.get(selectedSymbol);
    if (found && (contractType === 'USDS_M' || isCoinMSupported(found.base))) {
      return activeMeta
        ? {
            ...found,
            price: activeMeta.price || found.price,
            open24h: activeMeta.open24h || found.open24h,
            high24h: activeMeta.high24h || found.high24h,
            low24h: activeMeta.low24h || found.low24h,
            volume24h: activeMeta.volume24h || found.volume24h,
            fundingRate: activeMeta.fundingRate,
            candles: activeMeta.candles.length > 0 ? activeMeta.candles : found.candles,
          }
        : found;
    }
    const cleanSym = selectedSymbol.trim().toUpperCase();
    if (cleanSym && (contractType === 'USDS_M' || isCoinMSupported(cleanSym.replace(/USDT$/, '')))) {
      const refPrice = activeMeta?.price ?? 0;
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
        open24h: activeMeta?.open24h ?? refPrice,
        high24h: activeMeta?.high24h ?? refPrice,
        low24h: activeMeta?.low24h ?? refPrice,
        volume24h: activeMeta?.volume24h ?? 0,
        fundingRate: activeMeta?.fundingRate ?? 0.0001,
        openInterest: 0,
        decimals,
        volatility: 0.025,
        candles: activeMeta?.candles ?? [],
        binanceSymbol: cleanSym,
      };
    }
    return availablePairs[0] ?? cryptos[0];
  }, [cryptoMap, selectedSymbol, contractType, availablePairs, cryptos, liveContractMeta]);

  const activeSpec = useMemo(
    () => buildContractSpec(pair, contractType),
    [pair, contractType]
  );
  const isCoinM = contractType === 'COIN_M';

  // Clamp leverage when switching to contract with lower max leverage
  useEffect(() => {
    if (leverage > activeSpec.maxLeverage) {
      setLeverage(activeSpec.maxLeverage);
    }
  }, [activeSpec.maxLeverage, leverage]);

  const handleSwitchContractType = (next: FuturesContractType) => {
    setContractType(next);
    saveFuturesContractType(next);
    if (next === 'COIN_M' && !isCoinMSupported(pair.base)) {
      const fallback = cryptos.find((c) => isCoinMSupported(c.base)) ?? cryptos[0];
      if (fallback) setSelectedSymbol(fallback.symbol);
    }
    setLimitPrice('');
    setTpInput('');
    setSlInput('');
    setLoadedSideHint(null);
  };

  const handleSelectContract = (symbol: string, nextType: FuturesContractType) => {
    setContractType(nextType);
    saveFuturesContractType(nextType);
    setSelectedSymbol(symbol);
    setLimitPrice('');
    setTpInput('');
    setSlInput('');
    setLoadedSideHint(null);
  };

  const safeOpen = pair.open24h > 0 ? pair.open24h : pair.price || 1;
  const change24h = ((pair.price - safeOpen) / safeOpen) * 100;
  const tech = useMemo(() => analyzeCandles(pair.candles), [pair.candles]);
  const atr = useMemo(
    () => Math.max(pair.price * 0.0055, computeATR(pair.candles, 14)),
    [pair.candles, pair.price]
  );

  const oiRegime = useMemo(
    () => classifyOiPriceRegime(change24h, activeSpec.oiChange24hPct),
    [change24h, activeSpec.oiChange24hPct]
  );

  const targetFundingMs = useMemo(
    () => getNextFundingTimestampMs(nextFundingTimeMs),
    [nextFundingTimeMs]
  );
  const fundingCountdown = formatFundingCountdown(targetFundingMs, nowMs);

  // Quick 5-pillar summary metrics
  const longPct = Math.max(
    28,
    Math.min(
      76,
      Number((50 + tech.score * 3.4 + change24h * 0.85 + activeSpec.fundingRate * 11_000).toFixed(1))
    )
  );

  const nearestLiqBuffer = useMemo(() => {
    if (futuresPositions.length === 0) return null;
    let minBuf = Infinity;
    let label = '';
    for (const p of futuresPositions) {
      if (p.liquidationPrice <= 0) continue; // 1x COIN-M short zero-liq hedge
      const m = cryptoMap.get(p.symbol)?.price ?? p.entryPrice;
      const buf =
        p.side === 'LONG'
          ? ((m - p.liquidationPrice) / m) * 100
          : ((p.liquidationPrice - m) / m) * 100;
      if (buf < minBuf) {
        minBuf = buf;
        label = p.contractLabel ?? p.symbol;
      }
    }
    if (!Number.isFinite(minBuf)) return { buf: Infinity, sym: '1x Hedge' };
    return { buf: Math.max(0, minBuf), sym: label };
  }, [futuresPositions, cryptoMap]);

  const dailyFuturesLoss = useMemo(
    () =>
      Math.abs(
        tradeHistory
          .filter((t) => t.isToday && t.category === 'FUTURES' && t.realizedPnl < 0)
          .reduce((s, t) => s + t.realizedPnl, 0)
      ),
    [tradeHistory]
  );

  // Order ticket calculations (USDⓈ-M linear & COIN-M inverse)
  const parsedMargin = Math.max(0, parseFloat(marginInput) || 0);
  const parsedLimit = parseFloat(limitPrice);
  const effectiveEntry =
    orderType === 'LIMIT' && Number.isFinite(parsedLimit) && parsedLimit > 0
      ? parsedLimit
      : activeSpec.markPrice;
  const notional = parsedMargin * leverage;
  const tier = getTierForNotional(notional);
  const feeRate = activeSpec.takerFeeRate;
  const estFee = notional * feeRate;
  const qty = notional / Math.max(0.00001, effectiveEntry);
  const coinMContracts = isCoinM ? Math.max(0, Math.round(notional / activeSpec.contractSizeUsd)) : 0;
  const collateralCoin = effectiveEntry > 0 ? parsedMargin / effectiveEntry : 0;

  const extraCrossUsd =
    marginMode === 'CROSS' ? Math.max(0, cashUsdt - parsedMargin - estFee) : 0;

  const longLiqCalc = useMemo(
    () =>
      calculateContractLiquidation({
        contractType,
        side: 'LONG',
        marginMode,
        entryPrice: effectiveEntry,
        leverage,
        marginUsd: parsedMargin,
        extraBalanceUsd: extraCrossUsd,
        contractSizeUsd: activeSpec.contractSizeUsd,
      }),
    [contractType, marginMode, effectiveEntry, leverage, parsedMargin, extraCrossUsd, activeSpec.contractSizeUsd]
  );

  const shortLiqCalc = useMemo(
    () =>
      calculateContractLiquidation({
        contractType,
        side: 'SHORT',
        marginMode,
        entryPrice: effectiveEntry,
        leverage,
        marginUsd: parsedMargin,
        extraBalanceUsd: extraCrossUsd,
        contractSizeUsd: activeSpec.contractSizeUsd,
      }),
    [contractType, marginMode, effectiveEntry, leverage, parsedMargin, extraCrossUsd, activeSpec.contractSizeUsd]
  );

  const est8hFundingUsd = notional * activeSpec.fundingRate;

  const parsedTp = parseFloat(tpInput) || 0;
  const parsedSl = parseFloat(slInput) || 0;

  const estTpSlPreview = useMemo(() => {
    if (parsedTp <= 0 && parsedSl <= 0) return null;
    const isShortGuess =
      loadedSideHint === 'SHORT' ||
      (loadedSideHint === null && parsedTp > 0 && parsedTp < effectiveEntry);
    const tpPnl =
      parsedTp > 0
        ? (isShortGuess ? effectiveEntry - parsedTp : parsedTp - effectiveEntry) * qty
        : null;
    const slPnl =
      parsedSl > 0
        ? (isShortGuess ? effectiveEntry - parsedSl : parsedSl - effectiveEntry) * qty
        : null;
    const rr =
      tpPnl !== null && slPnl !== null && slPnl < 0 ? Math.abs(tpPnl / slPnl) : null;
    const netRr =
      tpPnl !== null && slPnl !== null && slPnl < 0
        ? (tpPnl - estFee * 2) / Math.max(0.01, Math.abs(slPnl) + estFee * 2)
        : null;
    return { tpPnl, slPnl, rr, netRr, sideLabel: isShortGuess ? 'Short' : 'Long' };
  }, [parsedTp, parsedSl, effectiveEntry, qty, loadedSideHint, estFee]);

  const exceedsLevCap = riskSettings.enforceGuardrails && leverage > riskSettings.maxLeverage;
  const exceedsDailyLoss =
    riskSettings.enforceGuardrails &&
    riskSettings.lockOnDailyLimit &&
    dailyFuturesLoss >= riskSettings.dailyLossLimitUsdt;

  // Chart price line overlays: active positions + draft TP/SL
  const pairPositions = useMemo(
    () => futuresPositions.filter((p) => p.symbol === pair.symbol),
    [futuresPositions, pair.symbol]
  );

  const priceLines: PriceLineOverlay[] = useMemo(() => {
    const lines: PriceLineOverlay[] = [];
    pairPositions.forEach((p) => {
      const tag = p.contractType === 'COIN_M' ? 'CM ' : '';
      lines.push({
        price: p.entryPrice,
        label: `${tag}${p.side} ${p.leverage}x Entry ${formatPrice(p.entryPrice, pair.decimals)}`,
        color: p.side === 'LONG' ? '#0ECB81' : '#F6465D',
        dashed: false,
      });
      if (p.liquidationPrice > 0) {
        lines.push({
          price: p.liquidationPrice,
          label: `Liq ${formatPrice(p.liquidationPrice, pair.decimals)}`,
          color: '#F59E0B',
        });
      }
      if (p.takeProfit) {
        lines.push({
          price: p.takeProfit,
          label: `TP ${formatPrice(p.takeProfit, pair.decimals)}`,
          color: '#34D399',
        });
      }
      if (p.stopLoss) {
        lines.push({
          price: p.stopLoss,
          label: `SL ${formatPrice(p.stopLoss, pair.decimals)}`,
          color: '#FB7185',
        });
      }
    });
    if (parsedTp > 0) {
      lines.push({
        price: parsedTp,
        label: `Draft TP ${formatPrice(parsedTp, pair.decimals)}`,
        color: '#10B981',
      });
    }
    if (parsedSl > 0) {
      lines.push({
        price: parsedSl,
        label: `Draft SL ${formatPrice(parsedSl, pair.decimals)}`,
        color: '#F43F5E',
      });
    }
    return lines;
  }, [pairPositions, pair.decimals, parsedTp, parsedSl]);

  const futuresHistory = useMemo(
    () => tradeHistory.filter((t) => t.category === 'FUTURES'),
    [tradeHistory]
  );

  const handlePlaceOrder = (side: 'LONG' | 'SHORT') => {
    const ok = openFuturesPosition({
      symbol: pair.symbol,
      contractType,
      contractLabel: activeSpec.contractLabel,
      side,
      marginMode,
      leverage,
      marginUsdt: parsedMargin,
      entryPrice: orderType === 'LIMIT' ? effectiveEntry : undefined,
      takeProfit: parsedTp > 0 ? parsedTp : undefined,
      stopLoss: parsedSl > 0 ? parsedSl : undefined,
    });
    if (ok) {
      setTpInput('');
      setSlInput('');
      setLoadedSideHint(null);
    }
  };

  const applyMarginPct = (pct: number) => {
    const usable = Math.max(0, cashUsdt / (1 + leverage * feeRate));
    setMarginInput((usable * pct).toFixed(2));
  };

  const fillAtrTpSl = (side: 'LONG' | 'SHORT') => {
    const stopDist = atr * 1.35;
    const tp =
      side === 'LONG'
        ? effectiveEntry + stopDist * 2.4
        : Math.max(0.0001, effectiveEntry - stopDist * 2.4);
    const sl =
      side === 'LONG'
        ? Math.max(0.0001, effectiveEntry - stopDist)
        : effectiveEntry + stopDist;
    setTpInput(tp.toFixed(pair.decimals));
    setSlInput(sl.toFixed(pair.decimals));
    setLoadedSideHint(side);
  };

  const handleLoadSetup = (setup: LoadedSetupPayload) => {
    if (setup.contractType) {
      if (setup.contractType === 'COIN_M' && isCoinMSupported(pair.base)) {
        setContractType('COIN_M');
        saveFuturesContractType('COIN_M');
      } else if (setup.contractType === 'USDS_M') {
        setContractType('USDS_M');
        saveFuturesContractType('USDS_M');
      }
    }
    setOrderType(setup.orderType);
    if (setup.orderType === 'LIMIT' && setup.entryPrice) {
      setLimitPrice(setup.entryPrice.toFixed(pair.decimals));
    } else {
      setLimitPrice('');
    }
    setLeverage(
      riskSettings.enforceGuardrails
        ? Math.min(setup.leverage, riskSettings.maxLeverage, activeSpec.maxLeverage)
        : Math.min(setup.leverage, activeSpec.maxLeverage)
    );
    setMarginInput(String(setup.marginUsdt));
    setTpInput(setup.takeProfit.toFixed(pair.decimals));
    setSlInput(setup.stopLoss.toFixed(pair.decimals));
    setLoadedSideHint(setup.side);
    ticketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const jumpToTool = (tab: FuturesToolTab) => {
    setToolTab(tab);
    window.setTimeout(() => {
      deckRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  const openEditTpSl = (pos: FuturesPosition) => {
    const dec = cryptoMap.get(pos.symbol)?.decimals ?? 2;
    setEditTpSlPos(pos);
    setModalTp(pos.takeProfit ? pos.takeProfit.toFixed(dec) : '');
    setModalSl(pos.stopLoss ? pos.stopLoss.toFixed(dec) : '');
  };

  const openMarginModalById = (posId: string) => {
    const pos = futuresPositions.find((p) => p.id === posId);
    if (!pos) return;
    setMarginModalPos(pos);
    setMarginAction('ADD');
    setMarginDelta('500');
  };

  // Preview new liquidation price inside margin modal (supports linear & inverse)
  const marginModalPreview = useMemo(() => {
    if (!marginModalPos) return null;
    const amt = Math.max(0, parseFloat(marginDelta) || 0);
    const signed = marginAction === 'ADD' ? amt : -amt;
    const nextMargin = Math.max(10, marginModalPos.margin + signed);
    const nextLev = Math.max(1, marginModalPos.notional / nextMargin);
    const liqRes = calculateContractLiquidation({
      contractType: marginModalPos.contractType ?? 'USDS_M',
      side: marginModalPos.side,
      marginMode: marginModalPos.marginMode,
      entryPrice: marginModalPos.entryPrice,
      leverage: nextLev,
      marginUsd: nextMargin,
      contractSizeUsd: marginModalPos.contractSizeUsd,
    });
    return { signed, nextMargin, nextLev, nextLiq: liqRes.liquidationPrice };
  }, [marginModalPos, marginAction, marginDelta]);

  const totalUnrealizedUsd = useMemo(
    () =>
      futuresPositions.reduce((acc, p) => {
        const m = cryptoMap.get(p.symbol)?.price ?? p.entryPrice;
        return acc + calcFuturesPnl(p, m).pnl;
      }, 0),
    [futuresPositions, cryptoMap]
  );

  return (
    <div className="space-y-4">
      {/* Contract Ticker Bar with USDⓈ-M / COIN-M Switcher */}
      <div
        className={`rounded-xl border overflow-hidden ${
          isCoinM
            ? 'border-[#F0B90B]/30 bg-[#141007]/85'
            : 'border-[#34194D] bg-[#160A21]/80'
        }`}
      >
        <div className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {/* USDⓈ-M | COIN-M Family Toggle */}
            <div className="inline-flex p-0.5 rounded-lg bg-[#06070A] border border-white/[0.1] text-[11px]">
              <button
                type="button"
                onClick={() => handleSwitchContractType('USDS_M')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  !isCoinM
                    ? 'bg-[#A78BFA]/20 text-[#E9D5FF] border border-[#A78BFA]/40'
                    : 'text-[#848E9C] hover:text-[#EAECEF] border border-transparent'
                }`}
              >
                USDⓈ-M
              </button>
              <button
                type="button"
                onClick={() => handleSwitchContractType('COIN_M')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  isCoinM
                    ? 'bg-[#F0B90B]/20 text-[#F0B90B] border border-[#F0B90B]/40'
                    : 'text-[#848E9C] hover:text-[#EAECEF] border border-transparent'
                }`}
              >
                COIN-M
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggleFavorite(pair.symbol)}
                aria-label="Toggle favorite"
                className="text-[#848E9C] hover:text-[#F0B90B] cursor-pointer"
              >
                <Star
                  className={`w-4 h-4 ${
                    favorites.includes(pair.symbol) ? 'fill-[#F0B90B] text-[#F0B90B]' : ''
                  }`}
                />
              </button>
              <select
                value={pair.symbol}
                onChange={(e) => {
                  setSelectedSymbol(e.target.value);
                  setLimitPrice('');
                  setTpInput('');
                  setSlInput('');
                  setLoadedSideHint(null);
                }}
                aria-label="Select futures contract"
                className="bg-transparent font-display text-base sm:text-lg font-bold text-[#F8FAFC] focus:outline-none cursor-pointer pr-1"
              >
                {availablePairs.map((c) => (
                  <option key={c.symbol} value={c.symbol} className="bg-[#0B0E13] text-[#EAECEF]">
                    {isCoinM
                      ? `${c.base}USD_PERP (${c.base === 'BTC' ? '$100' : '$10'}/cont)`
                      : `${c.symbol} Perpetual`}
                  </option>
                ))}
              </select>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono border hidden sm:inline ${
                  isCoinM
                    ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30'
                    : 'bg-[#A78BFA]/15 text-[#C4B5FD] border-[#A78BFA]/30'
                }`}
              >
                {isCoinM ? `Inverse · ${pair.base}` : 'Linear · USDT'}
              </span>
            </div>

            <div className="font-mono tabular-nums">
              <div
                className={`text-lg font-semibold ${
                  change24h >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatPrice(activeSpec.markPrice, pair.decimals)}
              </div>
              <div className="text-[10px] text-[#848E9C]">
                Index {formatPrice(activeSpec.indexPrice, pair.decimals)} (
                {activeSpec.basisPct >= 0 ? '+' : ''}
                {activeSpec.basisPct.toFixed(3)}%)
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-mono tabular-nums">
            <div>
              <div className="text-[10px] font-sans text-[#848E9C]">24h Change</div>
              <div className={change24h >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                {formatPct(change24h)}
              </div>
            </div>
            <div className="hidden sm:block">
              <div className="text-[10px] font-sans text-[#848E9C]">24h High / Low</div>
              <div className="text-[#EAECEF]">
                {formatPrice(pair.high24h, pair.decimals)} /{' '}
                {formatPrice(pair.low24h, pair.decimals)}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#848E9C]">24h Volume</div>
              <div className="text-[#EAECEF]">${formatCompactNumber(activeSpec.volume24hUsd)}</div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#848E9C]">Funding / Countdown</div>
              <div className="flex items-center gap-1.5">
                <span
                  className={
                    activeSpec.fundingRate >= 0 ? 'text-[#F0B90B]' : 'text-[#38BDF8]'
                  }
                >
                  {activeSpec.fundingRate >= 0 ? '+' : ''}
                  {(activeSpec.fundingRate * 100).toFixed(4)}%
                </span>
                <span className="text-[10px] text-[#848E9C]">{fundingCountdown}</span>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#848E9C]">Open Interest</div>
              <div className="flex items-center gap-1.5">
                <span className="text-[#EAECEF]">
                  ${formatCompactNumber(activeSpec.openInterestUsd)}
                </span>
                <span
                  className={`text-[10px] ${
                    activeSpec.oiChange24hPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }`}
                >
                  {formatPct(activeSpec.oiChange24hPct)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* 5-Pillar Quick Jump Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 border-t border-white/[0.08] divide-y lg:divide-y-0 divide-x divide-white/[0.08] bg-[#0B0E13]/70 text-xs">
          <button
            type="button"
            onClick={() => jumpToTool('analysis')}
            className="px-3.5 py-2.5 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <div className="text-[10px] text-[#848E9C]">Long / Short Analysis</div>
            <div className="mt-0.5 font-mono tabular-nums flex items-center gap-1.5">
              <span className="text-[#0ECB81] font-medium">{longPct}% L</span>
              <span className="text-[#4B5563]">/</span>
              <span className="text-[#F6465D] font-medium">{(100 - longPct).toFixed(1)}% S</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => jumpToTool('funding')}
            className="px-3.5 py-2.5 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <div className="text-[10px] text-[#848E9C]">Funding &amp; Open Interest</div>
            <div className="mt-0.5 font-mono tabular-nums flex items-center justify-between gap-1">
              <span className="text-[#F0B90B] font-medium">
                {activeSpec.annualizedFundingPct >= 0 ? '+' : ''}
                {activeSpec.annualizedFundingPct.toFixed(1)}% APR
              </span>
              <span className="font-sans text-[10px] text-[#CBD5E1] truncate">
                {oiRegime.regime}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => jumpToTool('leverage')}
            className="px-3.5 py-2.5 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <div className="text-[10px] text-[#848E9C]">Leverage &amp; Tier</div>
            <div className="mt-0.5 font-mono tabular-nums flex items-center justify-between gap-1">
              <span className="text-[#E9D5FF] font-semibold">
                {leverage}x {marginMode === 'ISOLATED' ? 'Iso' : 'Cross'}
              </span>
              <span className="text-[10px] text-[#848E9C]">MMR {tier.mmr}%</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => jumpToTool('liquidation')}
            className="px-3.5 py-2.5 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <div className="text-[10px] text-[#848E9C]">Liquidation Buffer</div>
            <div className="mt-0.5 font-mono tabular-nums flex items-center justify-between gap-1">
              {nearestLiqBuffer ? (
                <>
                  <span
                    className={`font-semibold ${
                      nearestLiqBuffer.buf === Infinity
                        ? 'text-[#0ECB81]'
                        : nearestLiqBuffer.buf < 5
                          ? 'text-[#F6465D]'
                          : nearestLiqBuffer.buf < 10
                            ? 'text-[#F59E0B]'
                            : 'text-[#0ECB81]'
                    }`}
                  >
                    {nearestLiqBuffer.buf === Infinity
                      ? '∞ Safe'
                      : `${nearestLiqBuffer.buf.toFixed(1)}% min`}
                  </span>
                  <span className="text-[10px] text-[#848E9C] truncate">
                    {nearestLiqBuffer.sym}
                  </span>
                </>
              ) : (
                <span className="font-sans text-[#848E9C]">Open Calc →</span>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() => jumpToTool('risk')}
            className="px-3.5 py-2.5 text-left hover:bg-white/[0.04] transition-colors cursor-pointer col-span-2 sm:col-span-1"
          >
            <div className="text-[10px] text-[#848E9C]">Risk &amp; Reward Control</div>
            <div className="mt-0.5 font-mono tabular-nums flex items-center justify-between gap-1">
              <span
                className={`font-medium ${
                  exceedsDailyLoss ? 'text-[#F6465D]' : 'text-[#EAECEF]'
                }`}
              >
                ${dailyFuturesLoss.toFixed(0)} / ${riskSettings.dailyLossLimitUsdt}
              </span>
              <span
                className={`font-sans text-[10px] ${
                  riskSettings.enforceGuardrails ? 'text-[#0ECB81]' : 'text-[#848E9C]'
                }`}
              >
                {exceedsDailyLoss
                  ? 'Locked'
                  : riskSettings.enforceGuardrails
                    ? 'Protected'
                    : 'Manual'}
              </span>
            </div>
          </button>
        </div>
      </div>

      {/* Main 3-Column Trading Grid (Chart first on mobile) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Candlestick Chart */}
        <div className="order-1 xl:col-span-6 rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden flex flex-col">
          <CandlestickChart
            candles={pair.candles}
            decimals={pair.decimals}
            height={400}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            priceLines={priceLines}
            liveCountdown
          />
          {/* Quick Contract Switcher Strip */}
          <div className="mt-auto px-3 sm:px-4 py-2.5 border-t border-white/[0.07] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {availablePairs.slice(0, 9).map((c) => {
              const cOpen = c.open24h > 0 ? c.open24h : c.price || 1;
              const chg = ((c.price - cOpen) / cOpen) * 100;
              const active = c.symbol === pair.symbol;
              return (
                <button
                  key={c.symbol}
                  type="button"
                  onClick={() => {
                    setSelectedSymbol(c.symbol);
                    setLimitPrice('');
                    setTpInput('');
                    setSlInput('');
                    setLoadedSideHint(null);
                  }}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer border ${
                    active
                      ? isCoinM
                        ? 'bg-[#F0B90B]/15 text-[#F8FAFC] border-[#F0B90B]/45'
                        : 'bg-[#34194D]/70 text-[#F8FAFC] border-[#5B2E8A]'
                      : 'border-transparent text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="font-sans font-medium">
                    {isCoinM ? `${c.base}USD` : c.base}
                  </span>{' '}
                  <span className={chg >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                    {formatPct(chg)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Order Entry & Leverage Risk Ticket (2nd on mobile, 3rd on desktop) */}
        <div
          ref={ticketRef}
          className="order-2 xl:order-3 xl:col-span-3 rounded-xl border border-white/[0.08] bg-[#0B0E13] p-4 flex flex-col justify-between space-y-3"
        >
          <div className="space-y-3">
            {/* Active contract mode micro-header */}
            <div className="flex items-center justify-between text-[11px]">
              <span
                className={`px-2 py-0.5 rounded font-mono font-semibold border ${
                  isCoinM
                    ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30'
                    : 'bg-[#A78BFA]/15 text-[#C4B5FD] border-[#A78BFA]/30'
                }`}
              >
                {activeSpec.contractLabel}
              </span>
              <span className="text-[#848E9C] font-mono text-[10px]">
                {isCoinM ? `$${activeSpec.contractSizeUsd}/cont` : 'USDT Linear'}
              </span>
            </div>

            {/* Margin Mode & Leverage */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06] flex-1">
                {(['ISOLATED', 'CROSS'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMarginMode(m)}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      marginMode === m
                        ? 'bg-white/[0.12] text-[#EAECEF]'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {m === 'ISOLATED' ? 'Isolated' : 'Cross'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => jumpToTool('leverage')}
                title="Open Leverage Matrix & Tiers"
                className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-semibold tabular-nums whitespace-nowrap cursor-pointer ${
                  exceedsLevCap
                    ? 'bg-[#F6465D]/20 border-[#F6465D]/60 text-[#FECDD3]'
                    : isCoinM
                      ? 'bg-[#F0B90B]/15 border-[#F0B90B]/40 text-[#F0B90B]'
                      : 'bg-[#34194D]/60 border-[#4C2570] text-[#E9D5FF]'
                }`}
              >
                {leverage}x
              </button>
            </div>

            {/* Leverage Slider */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#848E9C]">
                <span>Leverage (1x – {activeSpec.maxLeverage}x)</span>
                <span
                  className={
                    exceedsLevCap
                      ? 'text-[#F6465D] font-medium'
                      : leverage >= 25
                        ? 'text-[#F59E0B] font-medium'
                        : 'text-[#CBD5E1]'
                  }
                >
                  {exceedsLevCap
                    ? `Over ${riskSettings.maxLeverage}x cap`
                    : leverage >= 50
                      ? 'Extreme Risk'
                      : leverage >= 20
                        ? 'High Risk'
                        : 'Controlled'}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={activeSpec.maxLeverage}
                value={leverage}
                onChange={(e) => setLeverage(Number(e.target.value))}
                className="w-full pro-slider cursor-pointer"
                aria-label="Leverage slider"
              />
              <div className="flex items-center justify-between gap-0.5">
                {LEVERAGE_PRESETS.filter((lv) => lv <= activeSpec.maxLeverage).map((lv) => (
                  <button
                    key={lv}
                    type="button"
                    onClick={() => setLeverage(lv)}
                    className={`px-1 py-0.5 text-[10px] font-mono rounded transition-colors cursor-pointer ${
                      leverage === lv
                        ? 'text-[#F0B90B] bg-[#F0B90B]/15'
                        : riskSettings.enforceGuardrails && lv > riskSettings.maxLeverage
                          ? 'text-[#4B5563]'
                          : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {lv}x
                  </button>
                ))}
              </div>
            </div>

            {/* Order Type */}
            <div className="grid grid-cols-2 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06] text-xs">
              {(['MARKET', 'LIMIT'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setOrderType(t);
                    if (t === 'LIMIT' && !limitPrice) {
                      setLimitPrice(activeSpec.markPrice.toFixed(pair.decimals));
                    }
                  }}
                  className={`py-1.5 rounded-md font-medium cursor-pointer transition-colors ${
                    orderType === t ? 'bg-white/[0.12] text-[#EAECEF]' : 'text-[#848E9C]'
                  }`}
                >
                  {t === 'MARKET' ? 'Market' : 'Limit'}
                </button>
              ))}
            </div>

            {orderType === 'LIMIT' && (
              <div>
                <div className="flex justify-between text-[11px] text-[#848E9C] mb-1">
                  <span>Limit Entry Price</span>
                  <button
                    type="button"
                    onClick={() => setLimitPrice(activeSpec.markPrice.toFixed(pair.decimals))}
                    className="text-[#F0B90B] hover:underline cursor-pointer"
                  >
                    Mark
                  </button>
                </div>
                <input
                  type="number"
                  step="any"
                  value={limitPrice}
                  onChange={(e) => setLimitPrice(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-3 py-2 text-xs font-mono tabular-nums text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                />
              </div>
            )}

            {/* Collateral / Margin */}
            <div>
              <div className="flex justify-between text-[11px] text-[#848E9C] mb-1">
                <span>{isCoinM ? `Collateral (USD eq. → ${pair.base})` : 'Margin (USDT)'}</span>
                <span className="font-mono tabular-nums">
                  Avail {formatMoney(cashUsdt, displayCurrency, { hide: hideBalances })}
                </span>
              </div>
              <input
                type="number"
                min={1}
                step="any"
                value={marginInput}
                onChange={(e) => setMarginInput(e.target.value)}
                className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-3 py-2 text-xs font-mono tabular-nums text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
              />
              <div className="grid grid-cols-4 gap-1.5 mt-1.5">
                {[0.1, 0.25, 0.5, 0.75].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => applyMarginPct(pct)}
                    className="py-1 rounded bg-white/[0.04] hover:bg-white/[0.09] text-[10px] font-mono text-[#9CA3AF] hover:text-[#EAECEF] cursor-pointer"
                  >
                    {Math.round(pct * 100)}%
                  </button>
                ))}
              </div>
            </div>

            {/* TP / SL with ATR Auto-Fill */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#848E9C]">
                <span>TP / SL (Optional)</span>
                <div className="flex items-center gap-1.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => fillAtrTpSl('LONG')}
                    className="text-[#0ECB81] hover:underline cursor-pointer"
                  >
                    ATR Long
                  </button>
                  <span className="text-[#4B5563]">·</span>
                  <button
                    type="button"
                    onClick={() => fillAtrTpSl('SHORT')}
                    className="text-[#F6465D] hover:underline cursor-pointer"
                  >
                    ATR Short
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="any"
                  value={tpInput}
                  onChange={(e) => setTpInput(e.target.value)}
                  placeholder="Take Profit"
                  className="rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#0ECB81] placeholder:text-[#4B5563] focus:border-[#0ECB81] focus:outline-none"
                />
                <input
                  type="number"
                  step="any"
                  value={slInput}
                  onChange={(e) => setSlInput(e.target.value)}
                  placeholder="Stop Loss"
                  className="rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#F6465D] placeholder:text-[#4B5563] focus:border-[#F6465D] focus:outline-none"
                />
              </div>
              {estTpSlPreview && (
                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums px-2 py-1 rounded bg-white/[0.03] border border-white/[0.05]">
                  <span className="text-[#0ECB81]">
                    {estTpSlPreview.tpPnl !== null
                      ? `TP ${estTpSlPreview.tpPnl >= 0 ? '+' : ''}$${estTpSlPreview.tpPnl.toFixed(0)}`
                      : '—'}
                  </span>
                  <span className="text-[#F0B90B]">
                    {estTpSlPreview.netRr !== null
                      ? `Net 1:${estTpSlPreview.netRr.toFixed(2)}`
                      : estTpSlPreview.sideLabel}
                  </span>
                  <span className="text-[#F6465D]">
                    {estTpSlPreview.slPnl !== null
                      ? `SL $${estTpSlPreview.slPnl.toFixed(0)}`
                      : '—'}
                  </span>
                </div>
              )}
            </div>

            {/* Ticket Summary Metrics */}
            <div className="pt-2 border-t border-white/[0.07] space-y-1 text-[11px] font-mono tabular-nums">
              <div className="flex justify-between text-[#848E9C]">
                <span className="font-sans">Notional Size</span>
                <span className="text-[#EAECEF]">
                  ${notional.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                </span>
              </div>
              {isCoinM ? (
                <>
                  <div className="flex justify-between text-[#848E9C]">
                    <span className="font-sans">Contracts</span>
                    <span className="text-[#F0B90B]">
                      {coinMContracts.toLocaleString()} cont (${activeSpec.contractSizeUsd})
                    </span>
                  </div>
                  <div className="flex justify-between text-[#848E9C]">
                    <span className="font-sans">Collateral Coin</span>
                    <span className="text-[#CBD5E1]">
                      {collateralCoin.toFixed(4)} {pair.base}
                    </span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between text-[#848E9C]">
                  <span className="font-sans">Qty ({pair.base})</span>
                  <span className="text-[#CBD5E1]">{qty.toFixed(4)}</span>
                </div>
              )}
              <div className="flex justify-between text-[#848E9C]">
                <span className="font-sans">Est. Liq (L / S)</span>
                <span>
                  <span className="text-[#0ECB81]">
                    {longLiqCalc.liquidationPrice !== null
                      ? formatPrice(longLiqCalc.liquidationPrice, pair.decimals)
                      : '—'}
                  </span>
                  <span className="text-[#4B5563] mx-1">/</span>
                  <span className="text-[#F6465D]">
                    {shortLiqCalc.liquidationPrice !== null
                      ? formatPrice(shortLiqCalc.liquidationPrice, pair.decimals)
                      : 'No Liq'}
                  </span>
                </span>
              </div>
              <div className="flex justify-between text-[#848E9C]">
                <span className="font-sans">Est. Fee / 8h Fund</span>
                <span className="text-[#CBD5E1]">
                  ${estFee.toFixed(2)} /{' '}
                  <span className={est8hFundingUsd >= 0 ? 'text-[#F0B90B]' : 'text-[#38BDF8]'}>
                    ${Math.abs(est8hFundingUsd).toFixed(2)}
                  </span>
                </span>
              </div>
            </div>
          </div>

          {/* Guardrail alert */}
          {(exceedsLevCap || exceedsDailyLoss) && (
            <div className="flex items-start gap-2 px-2.5 py-2 rounded-lg bg-[#F6465D]/12 border border-[#F6465D]/35 text-[11px] text-[#FECDD3]">
              <ShieldAlert className="w-3.5 h-3.5 text-[#F6465D] shrink-0 mt-0.5" />
              <span>
                {exceedsDailyLoss
                  ? 'Daily loss limit reached. Unlock in Risk & Reward tab.'
                  : `Leverage ${leverage}x exceeds your ${riskSettings.maxLeverage}x guardrail cap.`}
              </span>
            </div>
          )}

          {/* Open Long / Short Buttons */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              disabled={parsedMargin <= 0 || exceedsLevCap || exceedsDailyLoss}
              onClick={() => handlePlaceOrder('LONG')}
              className="py-2.5 rounded-lg bg-[#0ECB81] hover:bg-[#12E090] text-[#06070A] text-xs font-semibold cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Open Long
            </button>
            <button
              type="button"
              disabled={parsedMargin <= 0 || exceedsLevCap || exceedsDailyLoss}
              onClick={() => handlePlaceOrder('SHORT')}
              className="py-2.5 rounded-lg bg-[#F6465D] hover:bg-[#FF5B71] text-white text-xs font-semibold cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Open Short
            </button>
          </div>
        </div>

        {/* Order Book (3rd on mobile, 2nd on desktop) */}
        <div className="order-3 xl:order-2 xl:col-span-3 rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden min-h-[380px]">
          <OrderBook
            price={activeSpec.markPrice}
            baseSymbol={pair.base}
            decimals={pair.decimals}
            rows={10}
            binanceSymbol={pair.binanceSymbol}
            market="FUTURES"
            onSelectPrice={(p) => {
              setOrderType('LIMIT');
              setLimitPrice(p.toFixed(pair.decimals));
            }}
          />
        </div>
      </div>

      {/* 5-Pillar Futures Intelligence Analytics Deck */}
      <div ref={deckRef} className="scroll-mt-20">
        <FuturesAnalyticsDeck
          store={store}
          pair={pair}
          contractType={contractType}
          activeTab={toolTab}
          onTabChange={setToolTab}
          currentLeverage={leverage}
          currentMargin={parsedMargin}
          currentMarginMode={marginMode}
          onApplyLeverage={(lv) => setLeverage(Math.min(activeSpec.maxLeverage, lv))}
          onSelectContract={handleSelectContract}
          onLoadSetup={handleLoadSetup}
          onOpenMarginModal={openMarginModalById}
        />
      </div>

      {/* Open Positions & Trade History */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-white/[0.07] bg-[#06070A]/60">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPositionsTab('positions')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                positionsTab === 'positions'
                  ? 'bg-white/[0.1] text-[#EAECEF]'
                  : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              Open Positions ({futuresPositions.length})
            </button>
            <button
              type="button"
              onClick={() => setPositionsTab('history')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                positionsTab === 'history'
                  ? 'bg-white/[0.1] text-[#EAECEF]'
                  : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              Trade History ({futuresHistory.length})
            </button>
          </div>
          {futuresPositions.length > 0 && (
            <div className="text-xs font-mono tabular-nums">
              <span className="text-[#848E9C] font-sans mr-1.5">Unrealized:</span>
              <span
                className={`font-semibold ${
                  totalUnrealizedUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatMoney(totalUnrealizedUsd, displayCurrency, {
                  signed: true,
                  hide: hideBalances,
                })}
              </span>
            </div>
          )}
        </div>

        {positionsTab === 'positions' ? (
          futuresPositions.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#6B7280]">
              No active USDⓈ-M or COIN-M futures positions. Use the ticket above or load a setup from the Intelligence Deck.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[#6E7785] text-left text-[10px] uppercase tracking-wider">
                    <th className="py-2.5 px-4 font-medium">Contract</th>
                    <th className="py-2.5 px-3 font-medium text-right">Size / Margin</th>
                    <th className="py-2.5 px-3 font-medium text-right">Entry / Mark</th>
                    <th className="py-2.5 px-3 font-medium text-right">Liq. / Buffer</th>
                    <th className="py-2.5 px-3 font-medium text-right">TP / SL</th>
                    <th className="py-2.5 px-3 font-medium text-right">Unrealized PnL</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                  {futuresPositions.map((pos) => {
                    const pMeta = cryptoMap.get(pos.symbol);
                    const dec = pMeta?.decimals ?? 2;
                    const mark = pMeta?.price ?? pos.entryPrice;
                    const { pnl, roePct } = calcFuturesPnl(pos, mark);
                    const posIsCoinM = pos.contractType === 'COIN_M';
                    const pnlCoin = posIsCoinM ? calcCoinMPnlCoin(pos, mark) : 0;
                    const hasLiq = pos.liquidationPrice > 0;
                    const bufPct = !hasLiq
                      ? null
                      : pos.side === 'LONG'
                        ? ((mark - pos.liquidationPrice) / mark) * 100
                        : ((pos.liquidationPrice - mark) / mark) * 100;

                    return (
                      <tr key={pos.id} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-4 font-sans">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                handleSelectContract(
                                  pos.symbol,
                                  pos.contractType ?? 'USDS_M'
                                )
                              }
                              className="font-mono font-semibold text-[#EAECEF] hover:text-[#F0B90B] cursor-pointer"
                            >
                              {pos.contractLabel ?? pos.symbol}
                            </button>
                            <span
                              className={`px-1 py-0.2 rounded text-[9px] font-semibold border ${
                                posIsCoinM
                                  ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30'
                                  : 'bg-[#A78BFA]/15 text-[#C4B5FD] border-[#A78BFA]/30'
                              }`}
                            >
                              {posIsCoinM ? 'COIN-M' : 'USDⓈ-M'}
                            </span>
                          </div>
                          <div className="text-[10px] mt-0.5">
                            <span
                              className={`font-semibold ${
                                pos.side === 'LONG' ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                              }`}
                            >
                              {pos.side} {pos.leverage}x
                            </span>
                            <span className="text-[#6B7280] ml-1.5">
                              {pos.marginMode === 'ISOLATED' ? 'Iso' : 'Cross'}
                            </span>
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right">
                          <div className="text-[#EAECEF]">
                            {formatMoney(pos.notional, displayCurrency, { hide: hideBalances })}
                          </div>
                          <div className="text-[10px] text-[#848E9C]">
                            {posIsCoinM && pos.contracts
                              ? `${pos.contracts.toLocaleString()} cont · $${pos.margin.toFixed(0)} coll`
                              : `Margin ${formatMoney(pos.margin, displayCurrency, { hide: hideBalances })}`}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right">
                          <div className="text-[#CBD5E1]">{formatPrice(pos.entryPrice, dec)}</div>
                          <div className="text-[10px] text-[#EAECEF]">{formatPrice(mark, dec)}</div>
                        </td>

                        <td className="py-2.5 px-3 text-right">
                          {hasLiq ? (
                            <>
                              <div className="text-[#F59E0B]">
                                {formatPrice(pos.liquidationPrice, dec)}
                              </div>
                              <div
                                className={`text-[10px] ${
                                  bufPct !== null && bufPct < 5
                                    ? 'text-[#F6465D]'
                                    : bufPct !== null && bufPct < 10
                                      ? 'text-[#F59E0B]'
                                      : 'text-[#848E9C]'
                                }`}
                              >
                                {bufPct !== null ? `${bufPct.toFixed(1)}% buf` : ''}
                              </div>
                            </>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-[#0ECB81]/15 text-[#0ECB81] text-[10px] font-sans font-semibold">
                              No Liq (1x)
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-3 text-right text-[11px]">
                          <div className="text-[#0ECB81]">
                            {pos.takeProfit ? formatPrice(pos.takeProfit, dec) : '—'}
                          </div>
                          <div className="text-[#F6465D]">
                            {pos.stopLoss ? formatPrice(pos.stopLoss, dec) : '—'}
                          </div>
                        </td>

                        <td
                          className={`py-2.5 px-3 text-right font-medium ${
                            pnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                          }`}
                        >
                          <div>
                            {formatMoney(pnl, displayCurrency, {
                              signed: true,
                              hide: hideBalances,
                            })}
                          </div>
                          <div className="text-[10px]">
                            {formatPct(roePct)}
                            {posIsCoinM && !hideBalances && (
                              <span className="ml-1 text-[#CBD5E1]">
                                ({pnlCoin >= 0 ? '+' : ''}
                                {pnlCoin.toFixed(4)} {pos.collateralAsset ?? pMeta?.base})
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-4 text-right font-sans">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditTpSl(pos)}
                              title="Edit TP / SL"
                              className="p-1.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[#CBD5E1] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openMarginModalById(pos.id)}
                              title="Add / Remove Margin"
                              className="p-1.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[#CBD5E1] cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => closeFuturesPosition(pos.id, 0.5)}
                              className="px-2 py-1 text-[11px] font-mono rounded bg-white/[0.05] hover:bg-white/[0.1] text-[#CBD5E1] cursor-pointer"
                            >
                              50%
                            </button>
                            <button
                              type="button"
                              onClick={() => closeFuturesPosition(pos.id, 1)}
                              className="px-2.5 py-1 text-[11px] font-medium rounded bg-[#F0B90B]/15 hover:bg-[#F0B90B]/25 text-[#F0B90B] cursor-pointer whitespace-nowrap"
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
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] text-[#6E7785] text-left text-[10px] uppercase tracking-wider">
                  <th className="py-2.5 px-4 font-medium">Time</th>
                  <th className="py-2.5 px-3 font-medium">Contract</th>
                  <th className="py-2.5 px-3 font-medium text-right">Entry</th>
                  <th className="py-2.5 px-3 font-medium text-right">Exit</th>
                  <th className="py-2.5 px-3 font-medium text-right">Fee</th>
                  <th className="py-2.5 px-3 font-medium text-right">Realized PnL</th>
                  <th className="py-2.5 px-4 font-medium">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                {futuresHistory.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-4 text-[#848E9C]">{formatDateTime(t.timestamp)}</td>
                    <td className="py-2.5 px-3 font-sans">
                      <span className="font-mono font-semibold text-[#EAECEF]">{t.symbol}</span>{' '}
                      <span className={t.side === 'LONG' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                        {t.side} {t.leverage ? `${t.leverage}x` : ''}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#CBD5E1]">
                      {t.entryPrice.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                      {t.exitPrice ? t.exitPrice.toLocaleString() : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#848E9C]">
                      ${t.fee.toFixed(2)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-medium ${
                        t.realizedPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }`}
                    >
                      {formatMoney(t.realizedPnl, displayCurrency, {
                        signed: true,
                        hide: hideBalances,
                      })}
                    </td>
                    <td className="py-2.5 px-4 font-sans text-[#848E9C]">
                      <span
                        className={t.outcome === 'WIN' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}
                      >
                        {t.outcome === 'WIN' ? 'Win' : 'Loss'}
                      </span>
                      {t.note ? ` · ${t.note}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* EDIT TP/SL MODAL */}
      {editTpSlPos && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updatePositionTpSl(
                editTpSlPos.id,
                parseFloat(modalTp) || undefined,
                parseFloat(modalSl) || undefined
              );
              setEditTpSlPos(null);
            }}
            className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#0B0E13] overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.07]">
              <div>
                <h3 className="font-display text-base font-semibold text-[#F8FAFC]">
                  Edit TP / SL · {editTpSlPos.contractLabel ?? editTpSlPos.symbol}
                </h3>
                <p className="text-xs text-[#848E9C]">
                  {editTpSlPos.side} {editTpSlPos.leverage}x · Entry{' '}
                  {editTpSlPos.entryPrice.toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditTpSlPos(null)}
                aria-label="Close"
                className="text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div>
                <label className="block text-[#848E9C] mb-1">Take Profit Price</label>
                <input
                  type="number"
                  step="any"
                  value={modalTp}
                  onChange={(e) => setModalTp(e.target.value)}
                  placeholder="Leave blank to clear"
                  className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-3 py-2 font-mono tabular-nums text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[#848E9C] mb-1">Stop Loss Price</label>
                <input
                  type="number"
                  step="any"
                  value={modalSl}
                  onChange={(e) => setModalSl(e.target.value)}
                  placeholder="Leave blank to clear"
                  className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-3 py-2 font-mono tabular-nums text-[#EAECEF] focus:border-[#F6465D] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] font-semibold cursor-pointer"
              >
                Save TP / SL
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADJUST MARGIN MODAL */}
      {marginModalPos && marginModalPreview && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const ok = adjustPositionMargin(marginModalPos.id, marginModalPreview.signed);
              if (ok) setMarginModalPos(null);
            }}
            className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#0B0E13] overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.07]">
              <div>
                <h3 className="font-display text-base font-semibold text-[#F8FAFC]">
                  Adjust Margin · {marginModalPos.contractLabel ?? marginModalPos.symbol}
                </h3>
                <p className="text-xs text-[#848E9C]">
                  Defend liquidation price or release excess collateral
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMarginModalPos(null)}
                aria-label="Close"
                className="text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setMarginAction('ADD')}
                  className={`py-1.5 font-semibold rounded-md cursor-pointer ${
                    marginAction === 'ADD' ? 'bg-[#0ECB81] text-[#06070A]' : 'text-[#848E9C]'
                  }`}
                >
                  Add Margin
                </button>
                <button
                  type="button"
                  onClick={() => setMarginAction('REMOVE')}
                  className={`py-1.5 font-semibold rounded-md cursor-pointer ${
                    marginAction === 'REMOVE' ? 'bg-[#F59E0B] text-[#06070A]' : 'text-[#848E9C]'
                  }`}
                >
                  Remove Margin
                </button>
              </div>

              <div>
                <div className="flex justify-between text-[#848E9C] mb-1">
                  <span>Amount (USD equiv.)</span>
                  <span className="font-mono tabular-nums">
                    Avail ${cashUsdt.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </span>
                </div>
                <input
                  type="number"
                  min={1}
                  step="any"
                  required
                  value={marginDelta}
                  onChange={(e) => setMarginDelta(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-3 py-2 font-mono tabular-nums text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                />
              </div>

              <div className="pt-2 border-t border-white/[0.07] space-y-1.5 font-mono tabular-nums">
                <div className="flex justify-between text-[#848E9C]">
                  <span className="font-sans">Margin</span>
                  <span className="text-[#EAECEF]">
                    ${marginModalPos.margin.toFixed(0)} → ${marginModalPreview.nextMargin.toFixed(0)}
                  </span>
                </div>
                <div className="flex justify-between text-[#848E9C]">
                  <span className="font-sans">Eff. Leverage</span>
                  <span className="text-[#E9D5FF]">
                    {marginModalPos.leverage}x → {marginModalPreview.nextLev.toFixed(1)}x
                  </span>
                </div>
                <div className="flex justify-between text-[#848E9C]">
                  <span className="font-sans">Est. Liq. Price</span>
                  <span className="text-[#F59E0B]">
                    {marginModalPreview.nextLiq !== null
                      ? formatPrice(
                          marginModalPreview.nextLiq,
                          cryptoMap.get(marginModalPos.symbol)?.decimals ?? 2
                        )
                      : 'No Liq (1x Hedge)'}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] font-semibold cursor-pointer"
              >
                Confirm Margin Update
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
