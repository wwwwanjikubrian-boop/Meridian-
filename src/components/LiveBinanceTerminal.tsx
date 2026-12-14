import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Lock,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type { Candle, ModuleId, Timeframe } from '../types/trading';
import type { TradingStore } from '../store/useTradingStore';
import { CandlestickChart, type PriceLineOverlay } from './CandlestickChart';
import { fetchLiveTerminalFeed } from '../marketData/marketDataProvider';
import {
  binanceApi,
  getOperatorToken,
  setOperatorToken,
  type AuditLogEntry,
  type BinanceDiagnosticResponse,
  type BinanceEnv,
  type BinanceMarket,
  type BinanceStatusResponse,
  type DualGateValidationResult,
  type ExecutionOrderRequest,
  type LiveTerminalSnapshot,
  type ServerRiskPolicy,
  type SseSymbolTickPayload,
} from '../services/binanceClient';
import { analyzeCandles, computeATR } from '../utils/indicators';
import {
  formatCandleLabel,
  formatCompactNumber,
  formatDateTime,
  formatMoney,
  formatPct,
  formatPrice,
  formatTimeWithSeconds,
  getLocalTimeZoneInfo,
} from '../utils/format';

interface LiveBinanceTerminalProps {
  store: TradingStore;
  initialSymbol?: string;
  embedded?: boolean;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

const SUB_HOUR_TIMEFRAMES: Timeframe[] = ['1m', '3m', '5m', '15m', '30m', '1H'];
const SPEED_OPTIONS: Array<{ label: string; ms: number }> = [
  { label: '250ms', ms: 250 },
  { label: '500ms', ms: 500 },
  { label: '1s', ms: 1000 },
  { label: '2s', ms: 2000 },
];
const QUICK_PAIRS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'AVAXUSDT', 'LINKUSDT', 'DOGEUSDT'];
const LEVERAGE_STEPS = [1, 2, 3, 5, 10, 15, 20];

type TapeTab = 'book' | 'trades' | 'split';
type AccountTab = 'balances' | 'positions' | 'orders' | 'fills' | 'audit';

function formatFundingCountdown(targetMs: number | undefined, nowMs: number): string {
  if (!targetMs || !Number.isFinite(targetMs)) return '--:--:--';
  const diff = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const LiveBinanceTerminal: React.FC<LiveBinanceTerminalProps> = ({
  store,
  initialSymbol,
  embedded = false,
  onJumpToModule,
}) => {
  const {
    cryptos,
    cryptoMap,
    displayCurrency,
    hideBalances,
    binanceAccount,
    binanceRecentTrades,
    syncBinanceAccount,
    recordLiveDeskExecution,
  } = store;

  const [market, setMarket] = useState<BinanceMarket>('SPOT');
  const [symbol, setSymbol] = useState<string>(() => (initialSymbol || 'BTCUSDT').toUpperCase());

  useEffect(() => {
    if (initialSymbol) {
      setSymbol(initialSymbol.toUpperCase());
    }
  }, [initialSymbol]);
  const [timeframe, setTimeframe] = useState<Timeframe>('1m');
  const [pollMs, setPollMs] = useState<number>(250);
  const [streaming, setStreaming] = useState<boolean>(true);
  const [sseActive, setSseActive] = useState<boolean>(false);
  const [tapeTab, setTapeTab] = useState<TapeTab>('split');
  const [accountTab, setAccountTab] = useState<AccountTab>('balances');

  // Exact live Binance snapshot for selected pair + interval
  const [feed, setFeed] = useState<LiveTerminalSnapshot | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [pulling, setPulling] = useState<boolean>(false);
  const [nowClock, setNowClock] = useState<number>(() => Date.now());
  const inFlightRef = useRef(false);
  const sseConnectedRef = useRef(false);
  const pollMsRef = useRef<number>(250);
  const lastSseCommitRef = useRef<number>(0);
  const lastRestReconcileRef = useRef<number>(0);

  // Authenticated Binance operator state
  const [status, setStatus] = useState<BinanceStatusResponse | null>(null);
  const [policy, setPolicy] = useState<ServerRiskPolicy | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [unlocked, setUnlocked] = useState<boolean>(() => Boolean(getOperatorToken()));
  const [passcode, setPasscode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncingAcct, setSyncingAcct] = useState(false);

  // Instant Order Ticket state
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [limitPrice, setLimitPrice] = useState('');
  const [notionalInput, setNotionalInput] = useState('25');
  const [leverage, setLeverage] = useState<number>(5);
  const [marginMode, setMarginMode] = useState<'ISOLATED' | 'CROSS'>('ISOLATED');
  const [stopLossInput, setStopLossInput] = useState('');
  const [takeProfitInput, setTakeProfitInput] = useState('');
  const [execBusy, setExecBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [modeBusy, setModeBusy] = useState(false);
  const [envBusy, setEnvBusy] = useState(false);
  const [slPolicyBusy, setSlPolicyBusy] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [lastValidation, setLastValidation] = useState<DualGateValidationResult | null>(null);
  const [execFeedback, setExecFeedback] = useState<{
    kind: 'ok' | 'test' | 'error';
    title: string;
    detail: string;
  } | null>(null);

  // Inline Binance -2015 IP & connection diagnostic state
  const [egressIp, setEgressIp] = useState<string | null>(null);
  const [egressIpLoading, setEgressIpLoading] = useState(false);
  const [copiedIp, setCopiedIp] = useState(false);
  const [diagBusy, setDiagBusy] = useState(false);
  const [diagReport, setDiagReport] = useState<BinanceDiagnosticResponse | null>(null);
  const [diagError, setDiagError] = useState<string | null>(null);
  const diagPanelRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const tz = useMemo(() => getLocalTimeZoneInfo(), []);
  const pairMeta = cryptoMap.get(symbol) ?? cryptos[0];
  const baseAsset = pairMeta?.base ?? symbol.replace(/USDT$/, '');
  const decimals = useMemo(() => {
    if (pairMeta) return pairMeta.decimals;
    const p = feed?.ticker.price ?? 0;
    if (p >= 1000) return 2;
    if (p >= 1) return 4;
    return 5;
  }, [pairMeta, feed?.ticker.price]);

  // 1s local clock for accurate live Binance time & funding countdown
  useEffect(() => {
    const t = window.setInterval(() => setNowClock(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Fast batched live Binance snapshot puller (ticker + exact OHLCV klines + L2 depth + recent trades)
  const pullLiveFeed = useCallback(
    async (manual = false) => {
      if (inFlightRef.current && !manual) return;
      inFlightRef.current = true;
      if (manual) setPulling(true);
      try {
        const res = await fetchLiveTerminalFeed({
          symbol,
          timeframe,
          limit: 60,
          market,
        });
        if (!mountedRef.current) return;
        if (res.ok) {
          setFeed(res.snapshot);
          setCandles(res.candles);
          setFeedError(null);
        } else {
          setFeedError(res.error);
        }
      } catch {
        if (mountedRef.current) {
          setFeedError('Temporary feed interruption — retrying automatically.');
        }
      } finally {
        inFlightRef.current = false;
        if (manual && mountedRef.current) setPulling(false);
      }
    },
    [symbol, timeframe, market]
  );

  useEffect(() => {
    pollMsRef.current = pollMs;
  }, [pollMs]);

  useEffect(() => {
    lastRestReconcileRef.current = Date.now();
    void pullLiveFeed(true);
  }, [pullLiveFeed]);

  // Real-time sub-second SSE stream (250ms ticks from Binance Demo WebSocket -> server SSE hub)
  // Merges live price, bid/ask, forming OHLCV bar, top-10 L2 depth, and recent trades idempotently.
  useEffect(() => {
    if (!streaming) {
      sseConnectedRef.current = false;
      setSseActive(false);
      return;
    }

    let cancelled = false;
    let es: EventSource | null = null;
    const intervalParam = timeframe.toLowerCase();

    if (typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      try {
        const q = new URLSearchParams({
          symbol,
          market,
          interval: intervalParam,
        });
        es = new EventSource(`/api/binance/stream/symbol?${q.toString()}`);

        const applySymbolFrame = (event: Event) => {
          if (cancelled) return;
          if (typeof document !== 'undefined' && document.hidden) return;
          const now = Date.now();
          const minGap = Math.max(0, pollMsRef.current - 30);
          if (event.type === 'tick' && now - lastSseCommitRef.current < minGap) {
            return;
          }
          const msg = event as MessageEvent<string>;
          if (!msg.data) return;

          let payload: SseSymbolTickPayload;
          try {
            payload = JSON.parse(msg.data) as SseSymbolTickPayload;
          } catch {
            return;
          }
          if (payload.symbol !== symbol || payload.market !== market) return;

          sseConnectedRef.current = true;
          setSseActive(true);
          lastSseCommitRef.current = now;
          setFeedError(null);

          setFeed((prev) => {
            if (!prev || prev.symbol !== symbol || prev.market !== market) return prev;
            const nextPrice =
              typeof payload.price === 'number' && payload.price > 0
                ? payload.price
                : prev.ticker.price;
            const nextBid =
              typeof payload.bidPrice === 'number' && payload.bidPrice > 0
                ? payload.bidPrice
                : payload.book?.bestBid ?? prev.ticker.bidPrice;
            const nextAsk =
              typeof payload.askPrice === 'number' && payload.askPrice > 0
                ? payload.askPrice
                : payload.book?.bestAsk ?? prev.ticker.askPrice;
            const open24 = prev.ticker.open24h;
            const nextPct =
              open24 > 0 ? ((nextPrice - open24) / open24) * 100 : prev.ticker.priceChangePct;

            // Idempotent trade tape merge (dedupe by trade id, newest first, cap 24)
            const prevTradeList = Array.isArray(prev.recentTrades) ? prev.recentTrades : [];
            let nextTrades = prevTradeList;
            if (Array.isArray(payload.recentTrades) && payload.recentTrades.length > 0) {
              const seen = new Set<string>();
              const merged = [];
              for (const tr of payload.recentTrades) {
                if (tr && !seen.has(tr.id)) {
                  seen.add(tr.id);
                  merged.push(tr);
                }
              }
              for (const tr of prevTradeList) {
                if (merged.length >= 24) break;
                if (tr && !seen.has(tr.id)) {
                  seen.add(tr.id);
                  merged.push(tr);
                }
              }
              merged.sort((a, b) => b.time - a.time);
              nextTrades = merged.slice(0, 24);
            }

            const tickLatency = Math.max(
              1,
              Math.min(2500, Math.abs(now - (payload.fetchedAt || now)))
            );

            return {
              ...prev,
              env: payload.env,
              fetchedAt: payload.fetchedAt || now,
              binanceServerTime: (payload.fetchedAt || now) + prev.clockOffsetMs,
              latencyMs: payload.wsConnected ? Math.min(prev.latencyMs, tickLatency + 12) : prev.latencyMs,
              ticker: {
                ...prev.ticker,
                price: nextPrice,
                bidPrice: nextBid,
                askPrice: nextAsk,
                high24h: Math.max(prev.ticker.high24h, nextPrice),
                low24h:
                  prev.ticker.low24h > 0
                    ? Math.min(prev.ticker.low24h, nextPrice)
                    : nextPrice,
                priceChangePct: nextPct,
                markPrice:
                  typeof payload.markPrice === 'number' && payload.markPrice > 0
                    ? payload.markPrice
                    : prev.ticker.markPrice,
                indexPrice:
                  typeof payload.indexPrice === 'number' && payload.indexPrice > 0
                    ? payload.indexPrice
                    : prev.ticker.indexPrice,
                fundingRate:
                  typeof payload.fundingRate === 'number'
                    ? payload.fundingRate
                    : prev.ticker.fundingRate,
                nextFundingTime:
                  typeof payload.nextFundingTime === 'number' && payload.nextFundingTime > 0
                    ? payload.nextFundingTime
                    : prev.ticker.nextFundingTime,
              },
              book:
                payload.book &&
                Array.isArray(payload.book.bids) &&
                Array.isArray(payload.book.asks) &&
                payload.book.bids.length > 0 &&
                payload.book.asks.length > 0
                  ? payload.book
                  : prev.book,
              recentTrades: nextTrades,
            };
          });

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
              label: formatCandleLabel(k.time, timeframe),
              open: k.open,
              high: k.high,
              low: k.low,
              close: k.close,
              volume: Number.isFinite(k.volume) ? k.volume : 0,
            };
            setCandles((prev) => {
              // Wait for initial 60-bar REST history before overlaying live forming candle to prevent 1-bar flash
              if (prev.length === 0) return prev;
              const last = prev[prev.length - 1];
              if (k.time === last.time) {
                const next = [...prev];
                next[next.length - 1] = liveBar;
                return next;
              }
              if (k.time > last.time) {
                return [...prev.slice(-59), liveBar];
              }
              return prev;
            });
          } else if (typeof payload.price === 'number' && payload.price > 0) {
            const tickPrice = payload.price;
            setCandles((prev) => {
              if (prev.length === 0) return prev;
              const last = prev[prev.length - 1];
              if (last.close === tickPrice) return prev;
              const next = [...prev];
              next[next.length - 1] = {
                ...last,
                close: tickPrice,
                high: Math.max(last.high, tickPrice),
                low: Math.min(last.low, tickPrice),
              };
              return next;
            });
          }
        };

        es.onopen = () => {
          if (cancelled) return;
          sseConnectedRef.current = true;
          setSseActive(true);
        };
        es.addEventListener('init', applySymbolFrame);
        es.addEventListener('tick', applySymbolFrame);
        es.addEventListener('env-changed', () => {
          if (cancelled) return;
          lastRestReconcileRef.current = Date.now();
          void pullLiveFeed(false);
        });
        es.onerror = () => {
          if (cancelled) return;
          sseConnectedRef.current = false;
          setSseActive(false);
        };
      } catch {
        sseConnectedRef.current = false;
        setSseActive(false);
      }
    }

    // Automatic fast REST fallback if SSE disconnects; light 20s reconciliation while SSE is live
    const timer = window.setInterval(() => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const now = Date.now();
      if (!sseConnectedRef.current) {
        if (now - lastRestReconcileRef.current >= Math.max(500, pollMsRef.current)) {
          lastRestReconcileRef.current = now;
          void pullLiveFeed(false);
        }
      } else if (now - lastRestReconcileRef.current >= 20_000) {
        lastRestReconcileRef.current = now;
        void pullLiveFeed(false);
      }
    }, 500);

    return () => {
      cancelled = true;
      sseConnectedRef.current = false;
      setSseActive(false);
      window.clearInterval(timer);
      if (es) {
        try {
          es.close();
        } catch {
          // ignore
        }
      }
    };
  }, [streaming, symbol, market, timeframe, pullLiveFeed]);

  // Load server status + authenticated policy/account/audit/trades
  const refreshOperatorState = useCallback(
    async (includeTrades = false, quiet = true) => {
      try {
        const st = await binanceApi.getStatus();
        if (!mountedRef.current || !st.ok) return;
        setStatus(st.data);
        const authed = Boolean(st.data.authenticated && getOperatorToken());
        setUnlocked(authed);
        if (authed) {
          setSyncingAcct(true);
          try {
            const [polRes, audRes] = await Promise.all([
              binanceApi.getRiskPolicy(),
              binanceApi.getAudit(),
              syncBinanceAccount(quiet, includeTrades),
            ]);
            if (!mountedRef.current) return;
            if (polRes.ok) {
              setPolicy(polRes.data.policy);
              setLeverage((prev) => Math.min(prev, polRes.data.policy.maxLeverage));
            }
            if (audRes.ok && Array.isArray(audRes.data.entries)) {
              setAuditEntries(audRes.data.entries);
            }
          } finally {
            if (mountedRef.current) setSyncingAcct(false);
          }
        }
      } catch {
        if (mountedRef.current) setSyncingAcct(false);
      }
    },
    [syncBinanceAccount]
  );

  useEffect(() => {
    void refreshOperatorState(true, true);
  }, [refreshOperatorState]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = passcode.trim();
    if (!trimmed) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const isSetup = status?.authMode === 'unclaimed';
      const res = isSetup ? await binanceApi.setupPasscode(trimmed) : await binanceApi.login(trimmed);
      if (!mountedRef.current) return;
      if (!res.ok) {
        setAuthError(res.error);
        return;
      }
      setOperatorToken(res.data.token);
      setPasscode('');
      setUnlocked(true);
      await refreshOperatorState(true, false);
    } catch {
      if (mountedRef.current) {
        setAuthError('Connection interrupted while unlocking desk. Please try again.');
      }
    } finally {
      if (mountedRef.current) setAuthBusy(false);
    }
  };

  const handleLock = async () => {
    try {
      await binanceApi.logout();
    } catch {
      // Clear local session state even if network request fails
    }
    if (!mountedRef.current) return;
    setUnlocked(false);
    setPolicy(null);
    setLastValidation(null);
    setExecFeedback(null);
    setEgressIp(null);
    setDiagReport(null);
    setDiagError(null);
  };

  const hasGate2015 = useMemo(() => {
    if (!lastValidation) return false;
    return [...lastValidation.exchangeGate.checks, ...lastValidation.riskGate.checks].some(
      (c) => !c.passed && c.detail.includes('-2015')
    );
  }, [lastValidation]);

  const hasGateSlBlock = useMemo(() => {
    if (!lastValidation) return false;
    return lastValidation.riskGate.checks.some(
      (c) => !c.passed && (/stop/i.test(c.id) || /stop-loss/i.test(c.label) || /stop-loss/i.test(c.detail))
    );
  }, [lastValidation]);

  const needsConnectionFix = Boolean(
    unlocked &&
      ((binanceAccount && (!binanceAccount.spotReachable || !binanceAccount.futuresReachable)) || hasGate2015)
  );

  // Auto-fetch current outbound server IP whenever unlocked and Binance reports a reachability / -2015 error
  useEffect(() => {
    if (!needsConnectionFix || egressIp !== null || egressIpLoading) return;
    let active = true;
    setEgressIpLoading(true);
    void binanceApi.getEgressIp().then((res) => {
      if (!active) return;
      setEgressIpLoading(false);
      if (res.ok && res.data.ip) {
        setEgressIp(res.data.ip);
      }
    });
    return () => {
      active = false;
    };
  }, [needsConnectionFix, egressIp, egressIpLoading]);

  const handleCopyIp = async (ip: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(ip);
        setCopiedIp(true);
        window.setTimeout(() => setCopiedIp(false), 2200);
      }
    } catch {
      // Clipboard blocked in restricted frame — IP remains selectable in monospace box
    }
  };

  const handleRunDiagnostic = async (scrollToPanel = false) => {
    if (!unlocked || diagBusy) return;
    setDiagBusy(true);
    setDiagError(null);
    if (scrollToPanel) {
      window.setTimeout(() => {
        diagPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    }
    try {
      const res = await binanceApi.diagnoseConnection();
      if (!mountedRef.current) return;
      if (!res.ok) {
        setDiagError(res.error);
        return;
      }
      setDiagReport(res.data);
      if (res.data.egressIp) {
        setEgressIp(res.data.egressIp);
      }
    } catch {
      if (mountedRef.current) {
        setDiagError('Diagnostic check interrupted. Please retry.');
      }
    } finally {
      if (mountedRef.current) setDiagBusy(false);
    }
  };

  const handleToggleRequireStopLoss = async (nextRequired?: boolean) => {
    if (!policy || !unlocked || slPolicyBusy) return;
    const target = typeof nextRequired === 'boolean' ? nextRequired : !policy.requireStopLoss;
    setSlPolicyBusy(true);
    try {
      const res = await binanceApi.updateRiskPolicy({ requireStopLoss: target });
      if (!mountedRef.current) return;
      if (res.ok) {
        setPolicy(res.data.policy);
        setExecFeedback({
          kind: target ? 'ok' : 'test',
          title: target ? 'Stop-Loss requirement enabled' : 'Stop-Loss requirement disabled',
          detail: target
            ? 'Risk gate now requires a protective Stop Loss on every order.'
            : 'Orders can now submit without a Stop Loss (you can still fill ATR SL/TP anytime).',
        });
      } else {
        setExecFeedback({ kind: 'error', title: 'Policy update failed', detail: res.error });
      }
    } catch {
      if (mountedRef.current) {
        setExecFeedback({ kind: 'error', title: 'Policy update failed', detail: 'Temporary connection error.' });
      }
    } finally {
      if (mountedRef.current) setSlPolicyBusy(false);
    }
  };

  const handleSwitchEnv = async (targetEnv: BinanceEnv) => {
    if (!unlocked || envBusy || status?.env === targetEnv) return;
    setEnvBusy(true);
    setExecFeedback(null);
    try {
      const res = await binanceApi.setEnvironment(targetEnv);
      if (!mountedRef.current) return;
      if (!res.ok) {
        setExecFeedback({ kind: 'error', title: 'Environment switch blocked', detail: res.error });
        return;
      }
      setPolicy(res.data.policy);
      setLastValidation(null);
      setDiagReport(null);
      if (targetEnv !== 'mainnet') {
        store.setTradingMode('DEMO');
      }
      setExecFeedback({
        kind: targetEnv === 'mainnet' ? 'test' : 'ok',
        title: `Routed to Binance ${targetEnv.toUpperCase()}`,
        detail: `Spot: ${res.data.effectiveSpotHost} · Futures: ${res.data.effectiveFuturesHost}. Syncing balances now…`,
      });
      await Promise.all([refreshOperatorState(true, false), pullLiveFeed(true)]);
    } catch {
      if (mountedRef.current) {
        setExecFeedback({ kind: 'error', title: 'Environment switch failed', detail: 'Temporary connection error.' });
      }
    } finally {
      if (mountedRef.current) setEnvBusy(false);
    }
  };

  const handleToggleExecMode = async () => {
    if (!policy || !unlocked) return;
    const nextMode = policy.orderExecutionMode === 'LIVE' ? 'TEST_ENDPOINT' : 'LIVE';
    const currentEnv = status?.env ?? store.binanceEnv;
    const isSandbox = currentEnv !== 'mainnet';
    setModeBusy(true);
    try {
      const res = await binanceApi.updateRiskPolicy({ orderExecutionMode: nextMode });
      if (!mountedRef.current) return;
      if (res.ok) {
        setPolicy(res.data.policy);
        store.setTradingMode(!isSandbox && nextMode === 'LIVE' ? 'LIVE' : 'DEMO');
        setExecFeedback({
          kind: nextMode === 'LIVE' ? 'ok' : 'test',
          title:
            nextMode === 'LIVE'
              ? isSandbox
                ? `Direct Binance ${currentEnv.toUpperCase()} virtual orders armed`
                : 'Direct LIVE Mainnet Binance orders armed'
              : 'Switched to Binance /order/test dry-run endpoint',
          detail:
            nextMode === 'LIVE'
              ? isSandbox
                ? `Orders now fill against your virtual Binance ${currentEnv.toUpperCase()} balance (no real money).`
                : 'Orders now execute directly on your real-money Binance account after server risk verification.'
              : 'Orders validate against Binance /test endpoint with zero fills.',
        });
      } else {
        setExecFeedback({ kind: 'error', title: 'Mode update blocked', detail: res.error });
      }
    } catch {
      if (mountedRef.current) {
        setExecFeedback({ kind: 'error', title: 'Mode update failed', detail: 'Temporary connection error.' });
      }
    } finally {
      if (mountedRef.current) setModeBusy(false);
    }
  };

  // Exact live technical analysis & real Binance taker buy/sell orderflow delta
  const activeCandles = candles.length > 0 ? candles : pairMeta?.candles ?? [];
  const tech = useMemo(() => analyzeCandles(activeCandles), [activeCandles]);
  const atr = useMemo(
    () => Math.max((feed?.ticker.price ?? pairMeta?.price ?? 1) * 0.0012, computeATR(activeCandles, 14)),
    [activeCandles, feed?.ticker.price, pairMeta?.price]
  );

  const subHourStats = useMemo(() => {
    if (activeCandles.length < 2) {
      return {
        windowChangePct: 0,
        windowHigh: 0,
        windowLow: 0,
        vwap: feed?.ticker.price ?? 0,
        vwapDeltaPct: 0,
        takerBuyPct: 50,
        netDeltaLabel: 'Balanced',
        lastBarTrades: 0,
      };
    }
    const first = activeCandles[0];
    const last = activeCandles[activeCandles.length - 1];
    const windowChangePct = first.open > 0 ? ((last.close - first.open) / first.open) * 100 : 0;
    let high = -Infinity;
    let low = Infinity;
    let cumPv = 0;
    let cumVol = 0;
    let recentVol = 0;
    let recentTakerBuy = 0;
    const recentStart = Math.max(0, activeCandles.length - 12);
    for (let i = 0; i < activeCandles.length; i++) {
      const c = activeCandles[i];
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
      const vol = c.volume > 0 ? c.volume : 0;
      cumPv += ((c.high + c.low + c.close) / 3) * vol;
      cumVol += vol;
      if (i >= recentStart && c.takerBuyVolume !== undefined) {
        recentVol += vol;
        recentTakerBuy += c.takerBuyVolume;
      }
    }
    const vwap = cumVol > 0 ? cumPv / cumVol : last.close;
    const vwapDeltaPct = vwap > 0 ? ((last.close - vwap) / vwap) * 100 : 0;
    const takerBuyPct = recentVol > 0 ? (recentTakerBuy / recentVol) * 100 : 50;
    const netDeltaLabel =
      takerBuyPct >= 55 ? 'Buyers Aggressive' : takerBuyPct <= 45 ? 'Sellers Aggressive' : 'Balanced Flow';
    return {
      windowChangePct,
      windowHigh: Number.isFinite(high) ? high : last.high,
      windowLow: Number.isFinite(low) ? low : last.low,
      vwap,
      vwapDeltaPct,
      takerBuyPct,
      netDeltaLabel,
      lastBarTrades: last.tradesCount ?? 0,
    };
  }, [activeCandles, feed?.ticker.price]);

  const livePrice = feed?.ticker.price ?? pairMeta?.price ?? 0;
  const effectivePrice =
    orderType === 'LIMIT' && parseFloat(limitPrice) > 0 ? parseFloat(limitPrice) : livePrice;
  const parsedNotional = Math.max(0, parseFloat(notionalInput) || 0);
  const estQty = effectivePrice > 0 ? parsedNotional / effectivePrice : 0;
  const estMarginReq = market === 'FUTURES' ? parsedNotional / Math.max(1, leverage) : parsedNotional;
  const estFee = parsedNotional * (market === 'FUTURES' ? 0.0004 : 0.001);

  // Exact Binance available balance for current market & side
  const spotBaseHolding = useMemo(
    () => (Array.isArray(binanceAccount?.spotBalances) ? binanceAccount.spotBalances : []).find((b) => b.asset === baseAsset),
    [binanceAccount, baseAsset]
  );
  const spotUsdtFree = binanceAccount?.spotUsdtFree ?? 0;
  const spotUsdtLocked = binanceAccount?.spotUsdtLocked ?? 0;
  const spotTotalValue = binanceAccount?.spotTotalUsdtValue ?? spotUsdtFree + spotUsdtLocked;
  const futWalletUsdt = binanceAccount?.futuresWalletUsdt ?? 0;
  const futAvailUsdt = binanceAccount?.futuresAvailableUsdt ?? 0;
  const futUnrealPnl = binanceAccount?.futuresUnrealizedPnlUsdt ?? 0;
  const totalEquityUsdt = binanceAccount?.totalAccountEquityUsdt ?? spotTotalValue + futWalletUsdt + futUnrealPnl;

  const availableNotionalForTicket = useMemo(() => {
    if (!binanceAccount) return 0;
    if (market === 'SPOT') {
      if (side === 'BUY') return spotUsdtFree;
      return (spotBaseHolding?.free ?? 0) * livePrice;
    }
    return futAvailUsdt * leverage;
  }, [binanceAccount, market, side, spotUsdtFree, spotBaseHolding, livePrice, futAvailUsdt, leverage]);

  // Price line overlays from REAL Binance positions, open orders, and draft SL/TP
  const priceLines: PriceLineOverlay[] = useMemo(() => {
    const lines: PriceLineOverlay[] = [];
    if (binanceAccount) {
      const fpList = Array.isArray(binanceAccount.futuresPositions) ? binanceAccount.futuresPositions : [];
      const ooList = Array.isArray(binanceAccount.openOrders) ? binanceAccount.openOrders : [];
      fpList
        .filter((p) => p.symbol === symbol && market === 'FUTURES')
        .forEach((p) => {
          lines.push({
            price: p.entryPrice,
            label: `${p.side} ${p.leverage}x ${formatPrice(p.entryPrice, decimals)}`,
            color: p.side === 'LONG' ? '#0ECB81' : '#F6465D',
            dashed: false,
          });
          if (p.liquidationPrice > 0) {
            lines.push({
              price: p.liquidationPrice,
              label: `Liq ${formatPrice(p.liquidationPrice, decimals)}`,
              color: '#F0B90B',
            });
          }
        });
      ooList
        .filter((o) => o.symbol === symbol && o.market === market && o.price > 0)
        .slice(0, 4)
        .forEach((o) => {
          lines.push({
            price: o.price,
            label: `${o.side} ${o.type} ${formatPrice(o.price, decimals)}`,
            color: o.side === 'BUY' ? '#38BDF8' : '#FB7185',
          });
        });
    }
    const sl = parseFloat(stopLossInput);
    const tp = parseFloat(takeProfitInput);
    if (Number.isFinite(tp) && tp > 0) {
      lines.push({ price: tp, label: `Draft TP ${formatPrice(tp, decimals)}`, color: '#0ECB81' });
    }
    if (Number.isFinite(sl) && sl > 0) {
      lines.push({ price: sl, label: `Draft SL ${formatPrice(sl, decimals)}`, color: '#F6465D' });
    }
    return lines;
  }, [binanceAccount, symbol, market, decimals, stopLossInput, takeProfitInput]);

  const applyScalpTpSl = (targetSide: 'BUY' | 'SELL' = side) => {
    if (effectivePrice <= 0) return;
    const stopDist = Math.max(atr * 1.25, effectivePrice * 0.002);
    const rewardDist = stopDist * 2.0;
    const sl = targetSide === 'BUY' ? Math.max(0.00001, effectivePrice - stopDist) : effectivePrice + stopDist;
    const tp = targetSide === 'BUY' ? effectivePrice + rewardDist : Math.max(0.00001, effectivePrice - rewardDist);
    setStopLossInput(sl.toFixed(decimals));
    setTakeProfitInput(tp.toFixed(decimals));
  };

  const applyBalancePct = (pct: number) => {
    if (availableNotionalForTicket <= 0) return;
    const cap = policy?.maxOrderNotionalUsdt ? Math.min(availableNotionalForTicket * pct, policy.maxOrderNotionalUsdt) : availableNotionalForTicket * pct;
    // Leave tiny 0.25% buffer for fees/slippage on 100%
    const safe = pct >= 1 ? cap * 0.995 : cap;
    setNotionalInput(Math.max(0, safe).toFixed(2));
  };

  const buildOrderPayload = (): ExecutionOrderRequest => {
    const sl = parseFloat(stopLossInput);
    const tp = parseFloat(takeProfitInput);
    const hasSl = Number.isFinite(sl) && sl > 0;
    const hasTp = Number.isFinite(tp) && tp > 0;
    const needsProtection = market === 'FUTURES' || side === 'BUY';
    const refP = effectivePrice > 0 ? effectivePrice : 0;
    const autoSl =
      !hasSl && needsProtection && refP > 0
        ? Number((side === 'BUY' ? refP * 0.98 : refP * 1.02).toPrecision(6))
        : undefined;
    const autoTp =
      !hasTp && needsProtection && refP > 0
        ? Number((side === 'BUY' ? refP * 1.04 : refP * 0.96).toPrecision(6))
        : undefined;
    const finalSl = hasSl ? sl : autoSl;
    const finalTp = hasTp ? tp : autoTp;
    let rr: number | undefined;
    if (finalSl && finalTp && effectivePrice > 0) {
      const risk = Math.abs(effectivePrice - finalSl);
      const reward = Math.abs(finalTp - effectivePrice);
      if (risk > 0) rr = Number((reward / risk).toFixed(2));
    }
    return {
      symbol,
      market,
      side,
      orderType,
      notionalUsdt: Number(parsedNotional.toFixed(2)),
      limitPrice: orderType === 'LIMIT' && effectivePrice > 0 ? effectivePrice : undefined,
      leverage: market === 'FUTURES' ? leverage : 1,
      marginMode: market === 'FUTURES' ? marginMode : undefined,
      stopLoss: finalSl,
      takeProfit: finalTp,
      confidence: Math.min(95, Math.max(60, Math.round(70 + Math.abs(tech.score) * 5))),
      riskReward: rr,
      sourceLabel: `Live Terminal ${timeframe} (${market})`,
    };
  };

  const handlePreviewGate = async () => {
    if (!unlocked) return;
    setPreviewBusy(true);
    setExecFeedback(null);
    try {
      const res = await binanceApi.validateOrder(buildOrderPayload(), false);
      if (!mountedRef.current) return;
      if (!res.ok) {
        setExecFeedback({ kind: 'error', title: 'Validation error', detail: res.error });
        return;
      }
      setLastValidation(res.data);
    } catch {
      if (mountedRef.current) {
        setExecFeedback({ kind: 'error', title: 'Validation error', detail: 'Temporary connection error.' });
      }
    } finally {
      if (mountedRef.current) setPreviewBusy(false);
    }
  };

  const handleInstantExecute = async () => {
    if (!unlocked || parsedNotional <= 0) return;
    setExecBusy(true);
    setExecFeedback(null);
    try {
      const payload = buildOrderPayload();
      const res = await binanceApi.executeOrder({ order: payload, automated: false });
      if (!mountedRef.current) return;

      if (!res.ok) {
        const rawVal = res.raw?.validation as DualGateValidationResult | undefined;
        if (rawVal) setLastValidation(rawVal);
        setExecFeedback({
          kind: 'error',
          title: 'Order not dispatched',
          detail: res.error,
        });
        return;
      }

      const execEnv: BinanceEnv = status?.env ?? feed?.env ?? store.binanceEnv;
      const sandboxOrder = execEnv !== 'mainnet';
      const qtyNum = parseFloat(String(res.data.executedQty ?? '0')) || 0;
      const avgNum = Number(res.data.avgPrice ?? 0) || effectivePrice;

      if (!res.data.testOnly) {
        recordLiveDeskExecution({
          env: execEnv,
          market,
          symbol,
          side,
          quantity: qtyNum > 0 ? qtyNum : avgNum > 0 ? payload.notionalUsdt / avgNum : 0,
          avgPrice: avgNum,
          notionalUsdt: qtyNum > 0 && avgNum > 0 ? qtyNum * avgNum : payload.notionalUsdt,
          leverage: market === 'FUTURES' ? leverage : 1,
          orderId: res.data.orderId ? String(res.data.orderId) : undefined,
          note: `Binance ${execEnv.toUpperCase()} Live Desk${res.data.orderId ? ` #${res.data.orderId}` : ''}`,
        });
      }

      setLastValidation(null);
      setExecFeedback({
        kind: res.data.testOnly ? 'test' : 'ok',
        title: res.data.testOnly
          ? `DRY-RUN OK · ${side} ${symbol}`
          : `${sandboxOrder ? 'DEMO FILLED' : 'FILLED'} · ${side} ${symbol}${res.data.orderId ? ` #${res.data.orderId}` : ''}`,
        detail: res.data.testOnly
          ? `Qty ${res.data.executedQty} ${baseAsset} @ $${formatPrice(res.data.avgPrice, decimals)} · Test check only (not recorded)`
          : `Qty ${res.data.executedQty} ${baseAsset} @ $${formatPrice(res.data.avgPrice, decimals)} · Recorded in Financial Management (${execEnv.toUpperCase()})`,
      });

      // Immediately re-pull exact live Binance wallet balance, positions, open orders, fills & audit
      void Promise.all([refreshOperatorState(true, true), pullLiveFeed(false)]);
    } catch {
      if (mountedRef.current) {
        setExecFeedback({
          kind: 'error',
          title: 'Order request interrupted',
          detail: 'Sync Binance balances below to verify status before retrying.',
        });
      }
    } finally {
      if (mountedRef.current) setExecBusy(false);
    }
  };

  const handleClosePosition = async (posSymbol: string) => {
    setActionBusyId(`close-${posSymbol}`);
    try {
      const existingPos = (
        Array.isArray(binanceAccount?.futuresPositions) ? binanceAccount.futuresPositions : []
      ).find((p) => p.symbol === posSymbol);
      const res = await binanceApi.closePosition(posSymbol);
      if (!mountedRef.current) return;
      if (!res.ok) {
        setExecFeedback({ kind: 'error', title: `Close ${posSymbol} failed`, detail: res.error });
      } else {
        const execEnv: BinanceEnv = status?.env ?? feed?.env ?? store.binanceEnv;
        if (!res.data.testOnly && existingPos) {
          const mark = cryptoMap.get(posSymbol)?.price ?? existingPos.markPrice ?? existingPos.entryPrice;
          recordLiveDeskExecution({
            env: execEnv,
            market: 'FUTURES',
            symbol: posSymbol,
            side: existingPos.side === 'LONG' ? 'SELL' : 'BUY',
            quantity: Math.abs(existingPos.positionAmt),
            avgPrice: mark,
            notionalUsdt: Math.abs(existingPos.positionAmt) * mark,
            leverage: existingPos.leverage,
            orderId: res.data.entry?.binanceOrderId ? String(res.data.entry.binanceOrderId) : undefined,
            realizedPnl: existingPos.unrealizedProfit,
            note: `Closed ${existingPos.side} ${existingPos.leverage}x · Binance ${execEnv.toUpperCase()}`,
          });
        }
        const summaryText = res.data.entry?.summary || `${posSymbol} position closed.`;
        setExecFeedback({
          kind: res.data.testOnly ? 'test' : 'ok',
          title: `${res.data.testOnly ? 'TEST ' : ''}Closed ${posSymbol} position`,
          detail: res.data.testOnly
            ? summaryText
            : `${summaryText} · Recorded in Financial Management`,
        });
        void refreshOperatorState(true, true);
      }
    } catch {
      if (mountedRef.current) {
        setExecFeedback({
          kind: 'error',
          title: `Close ${posSymbol} interrupted`,
          detail: 'Temporary connection error. Sync to verify position status.',
        });
      }
    } finally {
      if (mountedRef.current) setActionBusyId(null);
    }
  };

  const handleCancelOrder = async (ordMarket: BinanceMarket, ordSymbol: string, orderId: string) => {
    setActionBusyId(`cancel-${orderId}`);
    try {
      const res = await binanceApi.cancelOrder(ordMarket, ordSymbol, orderId);
      if (!mountedRef.current) return;
      if (!res.ok) {
        setExecFeedback({ kind: 'error', title: `Cancel #${orderId} failed`, detail: res.error });
      } else {
        setExecFeedback({
          kind: 'ok',
          title: `Cancelled #${orderId}`,
          detail: `${ordMarket} ${ordSymbol} open order cancelled on Binance.`,
        });
        void refreshOperatorState(true, true);
      }
    } catch {
      if (mountedRef.current) {
        setExecFeedback({
          kind: 'error',
          title: `Cancel #${orderId} interrupted`,
          detail: 'Temporary connection error. Sync to verify order status.',
        });
      }
    } finally {
      if (mountedRef.current) setActionBusyId(null);
    }
  };

  const binanceClockNow = nowClock + (feed?.clockOffsetMs ?? status?.timeSync?.spotOffsetMs ?? 0);
  const rawPriceChangePct =
    feed?.ticker.priceChangePct ??
    (pairMeta && pairMeta.open24h > 0 ? ((pairMeta.price - pairMeta.open24h) / pairMeta.open24h) * 100 : 0);
  const priceChangePct = Number.isFinite(rawPriceChangePct) ? rawPriceChangePct : 0;
  const isUp = priceChangePct >= 0;
  const isLiveExec = policy?.orderExecutionMode === 'LIVE';
  const activeEnv: BinanceEnv = status?.env ?? feed?.env ?? store.binanceEnv;
  const isSandboxEnv = activeEnv !== 'mainnet';
  const envLabel = activeEnv === 'demo' ? 'DEMO' : activeEnv === 'testnet' ? 'TESTNET' : 'MAINNET';

  // Compute compact L2 book cumulative bars
  const bookRows = useMemo(() => {
    const rawAsks = feed?.book.asks.slice(0, 8) ?? [];
    const rawBids = feed?.book.bids.slice(0, 8) ?? [];
    const qtyDec = livePrice > 1000 ? 4 : livePrice > 20 ? 3 : 1;
    let ca = 0;
    const asks = rawAsks.map((a) => {
      ca += a.qty;
      return { price: a.price, qty: a.qty, total: ca, qtyDec };
    });
    let cb = 0;
    const bids = rawBids.map((b) => {
      cb += b.qty;
      return { price: b.price, qty: b.qty, total: cb, qtyDec };
    });
    const maxTot = Math.max(ca, cb, 0.0001);
    return { asks: asks.reverse(), bids, maxTot };
  }, [feed?.book, livePrice]);

  const signalColor =
    tech.verdict.includes('Buy')
      ? 'text-[#0ECB81]'
      : tech.verdict.includes('Sell')
        ? 'text-[#F6465D]'
        : 'text-[#F0B90B]';

  return (
    <div className={embedded ? 'space-y-3' : 'space-y-4'}>
      {/* Top Bar: Market Switch + Pair Quick Strip + Sync Controls */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/[0.06] bg-[#080A0F] flex flex-wrap items-center justify-between gap-3">
          {/* Spot / Futures switcher + Quick pair links */}
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="inline-flex items-center rounded-md border border-white/[0.09] bg-[#06070A] p-0.5">
              {(['SPOT', 'FUTURES'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMarket(m);
                    setLimitPrice('');
                    setLastValidation(null);
                    const cur = parseFloat(notionalInput) || 0;
                    if (m === 'FUTURES' && cur < 60) {
                      setNotionalInput('100');
                    } else if (m === 'SPOT' && cur === 100) {
                      setNotionalInput('25');
                    }
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    market === m
                      ? 'bg-[#F0B90B] text-[#06070A]'
                      : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {m === 'SPOT' ? 'Spot' : 'Futures'}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 overflow-x-auto max-w-full">
              {QUICK_PAIRS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => {
                    setSymbol(sym);
                    setLimitPrice('');
                    setStopLossInput('');
                    setTakeProfitInput('');
                    setLastValidation(null);
                  }}
                  className={`px-2 py-1 rounded text-[11px] font-mono transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    symbol === sym
                      ? 'bg-white/[0.12] text-[#F8FAFC] font-semibold'
                      : 'text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.04]'
                  }`}
                >
                  {sym.replace('USDT', '')}
                </button>
              ))}
              <select
                aria-label="Select trading pair"
                value={symbol}
                onChange={(e) => {
                  setSymbol(e.target.value);
                  setLimitPrice('');
                  setStopLossInput('');
                  setTakeProfitInput('');
                  setLastValidation(null);
                }}
                className="ml-1 px-2 py-1 rounded bg-[#06070A] border border-white/[0.09] text-[11px] font-mono text-[#CBD5E1] focus:outline-none focus:border-[#F0B90B]/60 cursor-pointer"
              >
                {cryptos.map((c) => (
                  <option key={c.binanceSymbol} value={c.binanceSymbol}>
                    {c.binanceSymbol}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Fast Polling Speed & Exact Binance Clock Readout */}
          <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono tabular-nums text-[#848E9C]">
            <span className="text-[#CBD5E1]">
              Binance {envLabel}
            </span>
            <span className="text-white/20" aria-hidden="true">·</span>
            <span>
              {formatTimeWithSeconds(binanceClockNow)} {tz.shortName}
            </span>
            {feed && (
              <>
                <span className="text-white/20" aria-hidden="true">·</span>
                <span className={sseActive ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}>
                  {sseActive ? `${pollMs < 1000 ? `${pollMs}ms` : `${pollMs / 1000}s`} stream` : `${feed.latencyMs}ms`}
                </span>
                <span className="text-white/20 hidden sm:inline" aria-hidden="true">·</span>
                <span className="hidden sm:inline text-[#6E7785]">
                  offset {feed.clockOffsetMs >= 0 ? '+' : ''}{feed.clockOffsetMs}ms
                </span>
              </>
            )}
            <div className="inline-flex items-center rounded border border-white/[0.08] bg-[#06070A] p-0.5">
              {SPEED_OPTIONS.map((opt) => (
                <button
                  key={opt.ms}
                  type="button"
                  onClick={() => {
                    setPollMs(opt.ms);
                    setStreaming(true);
                  }}
                  className={`px-1.5 py-0.5 rounded text-[10px] transition-colors cursor-pointer ${
                    streaming && pollMs === opt.ms
                      ? 'bg-[#0ECB81]/20 text-[#0ECB81] font-semibold'
                      : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setStreaming((v) => !v)}
                aria-label={streaming ? 'Pause live pull' : 'Resume live pull'}
                className="px-1.5 py-0.5 text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
              >
                {streaming ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 text-[#F0B90B]" />}
              </button>
            </div>
            <button
              type="button"
              onClick={() => void Promise.all([pullLiveFeed(true), unlocked ? refreshOperatorState(false, true) : Promise.resolve()])}
              aria-label="Pull fresh Binance data"
              className="p-1 rounded border border-white/[0.08] hover:bg-white/[0.05] text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${pulling || syncingAcct ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Exact Binance Live Ticker Strip */}
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-5">
            <div>
              <div className="flex items-baseline gap-2">
                <h2 className="font-display text-lg font-bold text-[#F8FAFC] tracking-tight">
                  {baseAsset}/USDT
                </h2>
                <span className="text-[11px] font-mono text-[#848E9C]">
                  {market === 'SPOT' ? 'Spot Live' : 'USDⓈ-M Perp'}
                </span>
              </div>
              <div className="text-[11px] text-[#6E7785]">
                {feed ? `Updated ${formatTimeWithSeconds(feed.fetchedAt)}` : 'Connecting to Binance…'}
              </div>
            </div>

            <div className="pl-4 border-l border-white/[0.07] font-mono tabular-nums">
              <div className={`text-xl font-bold leading-tight ${isUp ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                ${formatPrice(livePrice, decimals)}
              </div>
              <div className={`text-[11px] ${isUp ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                {formatPct(priceChangePct)} (24h)
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] font-mono tabular-nums">
              <div>
                <div className="text-[#6E7785] text-[10px]">Bid / Ask</div>
                <div className="text-[#EAECEF]">
                  <span className="text-[#0ECB81]">{formatPrice(feed?.book.bestBid ?? livePrice, decimals)}</span>
                  <span className="text-white/25 mx-1">/</span>
                  <span className="text-[#F6465D]">{formatPrice(feed?.book.bestAsk ?? livePrice, decimals)}</span>
                </div>
              </div>
              <div>
                <div className="text-[#6E7785] text-[10px]">24h High / Low</div>
                <div className="text-[#CBD5E1]">
                  {formatPrice(feed?.ticker.high24h ?? pairMeta?.high24h ?? 0, decimals)} /{' '}
                  {formatPrice(feed?.ticker.low24h ?? pairMeta?.low24h ?? 0, decimals)}
                </div>
              </div>
              <div>
                <div className="text-[#6E7785] text-[10px]">24h Volume</div>
                <div className="text-[#CBD5E1]">
                  ${formatCompactNumber(feed?.ticker.volume24h ?? pairMeta?.volume24h ?? 0)}
                </div>
              </div>
              {market === 'FUTURES' && (
                <>
                  <div>
                    <div className="text-[#6E7785] text-[10px]">Mark Price</div>
                    <div className="text-[#F0B90B]">
                      ${formatPrice(feed?.ticker.markPrice ?? livePrice, decimals)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#6E7785] text-[10px]">Funding / Next</div>
                    <div className="text-[#CBD5E1]">
                      <span
                        className={
                          (feed?.ticker.fundingRate ?? 0) >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }
                      >
                        {((feed?.ticker.fundingRate ?? 0) * 100).toFixed(4)}%
                      </span>{' '}
                      <span className="text-[#848E9C]">
                        {formatFundingCountdown(feed?.ticker.nextFundingTime, binanceClockNow)}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Connected Account Equity Summary */}
          <div className="font-mono tabular-nums text-left sm:text-right border-t sm:border-t-0 pt-2 sm:pt-0 border-white/[0.06] w-full sm:w-auto">
            {unlocked && binanceAccount ? (
              <>
                <div className="text-[10px] uppercase tracking-wider text-[#0ECB81] font-medium">
                  {isSandboxEnv ? `Binance ${envLabel} Equity` : 'Binance Equity (Live)'}
                </div>
                <div className="text-base font-bold text-[#F8FAFC]">
                  {formatMoney(totalEquityUsdt, displayCurrency, { hide: hideBalances })}
                </div>
                <div className="text-[10px] text-[#848E9C]">
                  Spot {formatMoney(spotUsdtFree, displayCurrency, { hide: hideBalances })} free · Fut{' '}
                  {formatMoney(futAvailUsdt, displayCurrency, { hide: hideBalances })} avail
                </div>
              </>
            ) : (
              <div className="text-[11px] text-[#848E9C]">
                Unlock ticket below to pull exact Binance balances
              </div>
            )}
          </div>
        </div>

        {feedError && (
          <div className="px-4 py-2 border-t border-[#F6465D]/25 bg-[#F6465D]/10 text-[11px] font-mono text-[#FCA5A5] flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{feedError}</span>
          </div>
        )}
      </div>

      {/* Main 3-Column Trading Grid: Chart + Analysis (7 cols) | Book & Tape (2 cols) | Instant Ticket (3 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT: Exact Sub-Hour Chart + Real-Time Technical & Orderflow Analysis */}
        <div className="xl:col-span-7 space-y-4 min-w-0">
          <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
            <CandlestickChart
              candles={activeCandles}
              decimals={decimals}
              height={375}
              timeframe={timeframe}
              timeframes={SUB_HOUR_TIMEFRAMES}
              onTimeframeChange={setTimeframe}
              priceLines={priceLines}
              defaultShowEMA={true}
              defaultShowVwap={true}
              defaultShowBB={false}
              clockOffsetMs={feed?.clockOffsetMs ?? 0}
              liveCountdown={true}
            />

            {/* Sub-Hour Live Graph Analysis Ribbon */}
            <div className="border-t border-white/[0.07] bg-[#080A0F]">
              <div className="px-4 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                  <span className="text-[#848E9C]">{timeframe} Analysis</span>
                  <span className="text-white/20" aria-hidden="true">·</span>
                  <span className={`font-semibold ${signalColor}`}>{tech.verdict}</span>
                  <span className="text-white/20" aria-hidden="true">·</span>
                  <span className={subHourStats.windowChangePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                    60-bar {formatPct(subHourStats.windowChangePct)}
                  </span>
                  {subHourStats.lastBarTrades > 0 && (
                    <>
                      <span className="text-white/20 hidden sm:inline" aria-hidden="true">·</span>
                      <span className="hidden sm:inline text-[#6E7785]">
                        {subHourStats.lastBarTrades.toLocaleString()} trades in bar
                      </span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => applyScalpTpSl(side)}
                  className="text-[11px] font-medium text-[#F0B90B] hover:text-[#F8D12F] cursor-pointer whitespace-nowrap"
                >
                  Auto-fill 2R Scalp SL/TP
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06] text-[11px] font-mono tabular-nums">
                <div className="px-3.5 py-2.5">
                  <div className="text-[10px] text-[#6E7785]">RSI (14)</div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      tech.rsi <= 32 ? 'text-[#0ECB81]' : tech.rsi >= 68 ? 'text-[#F6465D]' : 'text-[#EAECEF]'
                    }`}
                  >
                    {tech.rsi.toFixed(1)}
                  </div>
                </div>
                <div className="px-3.5 py-2.5">
                  <div className="text-[10px] text-[#6E7785]">MACD Hist</div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      tech.macdHist >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                    }`}
                  >
                    {tech.macdHist >= 0 ? '+' : ''}
                    {tech.macdHist.toFixed(decimals > 2 ? 4 : 2)}
                  </div>
                </div>
                <div className="px-3.5 py-2.5">
                  <div className="text-[10px] text-[#6E7785]">vs VWAP</div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      subHourStats.vwapDeltaPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                    }`}
                  >
                    {formatPct(subHourStats.vwapDeltaPct)}
                  </div>
                </div>
                <div className="px-3.5 py-2.5">
                  <div className="text-[10px] text-[#6E7785]">ATR (14)</div>
                  <div className="mt-0.5 font-semibold text-[#CBD5E1]">
                    {formatPrice(atr, decimals)}
                  </div>
                </div>
                <div className="px-3.5 py-2.5">
                  <div className="text-[10px] text-[#6E7785]">Taker Buy (12b)</div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      subHourStats.takerBuyPct >= 52
                        ? 'text-[#0ECB81]'
                        : subHourStats.takerBuyPct <= 48
                          ? 'text-[#F6465D]'
                          : 'text-[#EAECEF]'
                    }`}
                  >
                    {subHourStats.takerBuyPct.toFixed(1)}%
                  </div>
                </div>
                <div className="px-3.5 py-2.5">
                  <div className="text-[10px] text-[#6E7785]">Book Imbal.</div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      (feed?.book.imbalancePct ?? 0) >= 8
                        ? 'text-[#0ECB81]'
                        : (feed?.book.imbalancePct ?? 0) <= -8
                          ? 'text-[#F6465D]'
                          : 'text-[#EAECEF]'
                    }`}
                  >
                    {(feed?.book.imbalancePct ?? 0) >= 0 ? '+' : ''}
                    {(feed?.book.imbalancePct ?? 0).toFixed(1)}%
                  </div>
                </div>
              </div>

              {/* Taker Flow Pressure Bar */}
              <div className="px-4 py-2 border-t border-white/[0.05] flex items-center gap-3 text-[10px] font-mono tabular-nums">
                <span className="text-[#0ECB81] whitespace-nowrap">
                  Buy {subHourStats.takerBuyPct.toFixed(0)}%
                </span>
                <div className="flex-1 h-1.5 rounded-xs overflow-hidden bg-[#F6465D]/45">
                  <div
                    className="h-full bg-[#0ECB81] transition-all duration-300"
                    style={{ width: `${Math.max(5, Math.min(95, subHourStats.takerBuyPct))}%` }}
                  />
                </div>
                <span className="text-[#F6465D] whitespace-nowrap">
                  Sell {(100 - subHourStats.takerBuyPct).toFixed(0)}%
                </span>
                <span className="hidden md:inline text-[#6E7785]">{subHourStats.netDeltaLabel}</span>
              </div>
            </div>
          </div>
        </div>

        {/* MIDDLE: Exact Live L2 Order Book + Real-Time Market Trades Tape */}
        <div className="xl:col-span-2 rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden min-w-0">
          <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between gap-1 bg-[#080A0F]">
            <div className="flex items-center gap-1">
              {(
                [
                  ['split', 'Both'],
                  ['book', 'Book'],
                  ['trades', 'Tape'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTapeTab(key)}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                    tapeTab === key ? 'bg-white/[0.11] text-[#F8FAFC]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-[10px] font-mono text-[#6E7785]">
              {feed ? `${feed.book.spreadPct.toFixed(3)}%` : '—'}
            </span>
          </div>

          {(tapeTab === 'book' || tapeTab === 'split') && (
            <div className="px-2.5 py-2 text-[10.5px] font-mono tabular-nums">
              <div className="flex justify-between text-[9.5px] text-[#6E7785] pb-1">
                <span>Price</span>
                <span>Qty ({baseAsset})</span>
              </div>
              <div className="space-y-0.5">
                {(tapeTab === 'split' ? bookRows.asks.slice(-5) : bookRows.asks).map((a, idx) => {
                  const pct = Math.min(100, (a.total / bookRows.maxTot) * 100);
                  return (
                    <button
                      key={`a-${idx}`}
                      type="button"
                      onClick={() => {
                        setOrderType('LIMIT');
                        setLimitPrice(a.price.toFixed(decimals));
                      }}
                      className="relative w-full flex items-center justify-between px-1 py-0.5 rounded-xs hover:bg-white/[0.05] cursor-pointer overflow-hidden"
                    >
                      <span
                        className="absolute inset-y-0 right-0 bg-[#F6465D]/14 pointer-events-none"
                        style={{ width: `${pct}%` }}
                      />
                      <span className="relative text-[#F6465D]">{formatPrice(a.price, decimals)}</span>
                      <span className="relative text-[#CBD5E1]">{a.qty.toFixed(a.qtyDec)}</span>
                    </button>
                  );
                })}
              </div>

              <div className="my-1.5 py-1 border-y border-white/[0.06] flex items-center justify-between px-1">
                <span className={`text-xs font-bold ${isUp ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                  {formatPrice(livePrice, decimals)}
                </span>
                <span className="text-[9.5px] text-[#6E7785]">
                  Spr {formatPrice(feed?.book.spread ?? 0, decimals)}
                </span>
              </div>

              <div className="space-y-0.5">
                {(tapeTab === 'split' ? bookRows.bids.slice(0, 5) : bookRows.bids).map((b, idx) => {
                  const pct = Math.min(100, (b.total / bookRows.maxTot) * 100);
                  return (
                    <button
                      key={`b-${idx}`}
                      type="button"
                      onClick={() => {
                        setOrderType('LIMIT');
                        setLimitPrice(b.price.toFixed(decimals));
                      }}
                      className="relative w-full flex items-center justify-between px-1 py-0.5 rounded-xs hover:bg-white/[0.05] cursor-pointer overflow-hidden"
                    >
                      <span
                        className="absolute inset-y-0 right-0 bg-[#0ECB81]/14 pointer-events-none"
                        style={{ width: `${pct}%` }}
                      />
                      <span className="relative text-[#0ECB81]">{formatPrice(b.price, decimals)}</span>
                      <span className="relative text-[#CBD5E1]">{b.qty.toFixed(b.qtyDec)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {(tapeTab === 'trades' || tapeTab === 'split') && (
            <div
              className={`px-2.5 py-2 text-[10.5px] font-mono tabular-nums ${
                tapeTab === 'split' ? 'border-t border-white/[0.07]' : ''
              }`}
            >
              <div className="flex justify-between text-[9.5px] text-[#6E7785] pb-1">
                <span>Live Tape</span>
                <span>Time</span>
              </div>
              <div className={`space-y-0.5 overflow-y-auto ${tapeTab === 'split' ? 'max-h-[168px]' : 'max-h-[430px]'}`}>
                {(feed?.recentTrades ?? []).slice(0, tapeTab === 'split' ? 10 : 24).map((t) => (
                  <div key={t.id} className="flex items-center justify-between px-1 py-0.5">
                    <span className={t.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                      {formatPrice(t.price, decimals)}
                    </span>
                    <span className="text-[#9DA7B5] text-[9.5px]">
                      {t.qty < 1 ? t.qty.toFixed(4) : t.qty.toFixed(2)}
                    </span>
                    <span className="text-[#6E7785] text-[9.5px]">
                      {formatTimeWithSeconds(t.time).slice(-5)}
                    </span>
                  </div>
                ))}
                {(feed?.recentTrades?.length ?? 0) === 0 && (
                  <div className="py-6 text-center text-[#6E7785] text-[10px]">Waiting for trades…</div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT: Instant Binance Order Execution Ticket */}
        <div className="xl:col-span-3 rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden min-w-0">
          <div className="px-4 py-2.5 border-b border-white/[0.06] bg-[#080A0F] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F8FAFC]">
              <Zap className="w-3.5 h-3.5 text-[#F0B90B]" />
              <span>Instant Execution</span>
            </div>
            {unlocked ? (
              <button
                type="button"
                onClick={() => void handleLock()}
                className="inline-flex items-center gap-1 text-[10.5px] font-mono text-[#0ECB81] hover:text-[#CBD5E1] cursor-pointer"
              >
                <Unlock className="w-3 h-3" />
                Lock
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-[#848E9C]">
                <Lock className="w-3 h-3" />
                Locked
              </span>
            )}
          </div>

          {!unlocked ? (
            <form onSubmit={handleUnlock} className="p-4 space-y-3">
              <div className="text-xs text-[#CBD5E1] leading-relaxed">
                {status?.authMode === 'unclaimed'
                  ? 'Create your operator passcode once to unlock live Binance balances and instant order execution.'
                  : 'Enter your operator passcode to pull your exact Binance balances and place instant orders.'}
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] px-3 py-2 text-[11px] font-mono space-y-1 text-[#848E9C]">
                <div className="flex items-center justify-between gap-2">
                  <span>Network</span>
                  <span className={isSandboxEnv ? 'text-[#38BDF8] font-semibold' : 'text-[#F0B90B] font-semibold'}>
                    Binance {envLabel}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>API Status</span>
                  <span className={status?.keysConfigured ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                    {!status?.keysConfigured
                      ? 'Not set'
                      : status.demoConnection?.matched
                        ? 'Verified & Connected'
                        : 'Configured'}
                  </span>
                </div>
                {status?.demoConnection?.matched && (
                  <div className="flex items-center justify-between gap-2 text-[10px] pt-0.5 border-t border-white/[0.06]">
                    <span>
                      Spot:{' '}
                      <strong className={status.demoConnection.spotOk ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}>
                        {status.demoConnection.spotOk ? 'Ready' : 'Check perm'}
                      </strong>
                    </span>
                    <span>
                      Futures:{' '}
                      <strong className={status.demoConnection.futuresOk ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}>
                        {status.demoConnection.futuresOk ? 'Ready' : 'Not active'}
                      </strong>
                    </span>
                  </div>
                )}
              </div>
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder={status?.authMode === 'unclaimed' ? 'Choose passcode (min 6 chars)' : 'Operator passcode'}
                className="w-full px-3 py-2 rounded-lg bg-[#06070A] border border-white/[0.1] text-xs text-[#F8FAFC] placeholder:text-[#6E7785] focus:outline-none focus:border-[#F0B90B]/60"
                autoComplete="current-password"
              />
              {authError && <div className="text-[11px] text-[#F6465D] font-mono">{authError}</div>}
              <button
                type="submit"
                disabled={authBusy || !passcode.trim()}
                className="w-full py-2.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] disabled:opacity-45 text-[#06070A] text-xs font-semibold transition-colors cursor-pointer"
              >
                {authBusy
                  ? 'Connecting…'
                  : status?.authMode === 'unclaimed'
                    ? 'Set Passcode & Connect'
                    : isSandboxEnv
                      ? `Connect Binance ${envLabel === 'DEMO' ? 'Demo' : 'Testnet'}`
                      : 'Unlock Live Binance'}
              </button>
              <button
                type="button"
                onClick={() => onJumpToModule('security')}
                className="w-full text-[11px] text-[#848E9C] hover:text-[#EAECEF] text-center cursor-pointer"
              >
                Check API permissions in Security Centre
              </button>
            </form>
          ) : (
            <div className="p-4 space-y-3">
              {/* Binance Endpoint Switcher (Demo / Testnet / Mainnet) */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] font-mono text-[#848E9C]">
                  <span>Binance Network</span>
                  <span className={isSandboxEnv ? 'text-[#38BDF8]' : 'text-[#F0B90B]'}>
                    {activeEnv === 'demo'
                      ? 'demo-api.binance.com'
                      : activeEnv === 'testnet'
                        ? 'testnet.binance.vision'
                        : 'api.binance.com (REAL)'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-md border border-white/[0.08] bg-[#06070A] p-0.5 text-[10.5px] font-mono">
                  {(['demo', 'testnet', 'mainnet'] as const).map((target) => {
                    const isActive = activeEnv === target;
                    const mainnetLocked =
                      target === 'mainnet' &&
                      (status?.liveComingSoon !== false || !status?.mainnetAllowed);
                    const disabled = envBusy || mainnetLocked;
                    return (
                      <button
                        key={target}
                        type="button"
                        disabled={disabled}
                        title={
                          mainnetLocked
                            ? 'Live real-money trading is coming soon — using Binance Demo'
                            : undefined
                        }
                        onClick={() => void handleSwitchEnv(target)}
                        className={`py-1 rounded transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          isActive
                            ? target === 'mainnet'
                              ? 'bg-[#F0B90B]/20 text-[#F0B90B] font-semibold'
                              : 'bg-[#38BDF8]/20 text-[#38BDF8] font-semibold'
                            : 'text-[#848E9C] hover:text-[#EAECEF]'
                        }`}
                      >
                        {target === 'demo'
                          ? 'Demo'
                          : target === 'testnet'
                            ? 'Testnet'
                            : mainnetLocked
                              ? 'Live · Soon'
                              : 'Mainnet'}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Execution Mode & Kill Switch Row */}
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span
                  className={
                    isLiveExec
                      ? isSandboxEnv
                        ? 'text-[#38BDF8] font-semibold'
                        : 'text-[#0ECB81] font-semibold'
                      : 'text-[#F0B90B] font-semibold'
                  }
                >
                  {isLiveExec ? (isSandboxEnv ? `${envLabel} FILLS ON` : 'LIVE MAINNET') : `${envLabel} DRY-RUN`}
                </span>
                <button
                  type="button"
                  disabled={modeBusy}
                  onClick={() => void handleToggleExecMode()}
                  className="text-[10.5px] text-[#38BDF8] hover:underline disabled:opacity-40 cursor-pointer"
                >
                  {modeBusy
                    ? 'Switching…'
                    : isLiveExec
                      ? 'Switch to Dry-Run'
                      : isSandboxEnv
                        ? `Arm ${envLabel === 'DEMO' ? 'Demo' : 'Testnet'} Fills`
                        : 'Arm LIVE Orders'}
                </button>
              </div>

              {policy?.killSwitchActive && (
                <div className="rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 px-3 py-2 text-[11px] text-[#FCA5A5] flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    Kill switch active
                  </span>
                  <button
                    type="button"
                    onClick={() => onJumpToModule('security')}
                    className="underline text-[#F8FAFC] cursor-pointer"
                  >
                    Disarm
                  </button>
                </div>
              )}

              {/* Exact Live Binance Available Balance */}
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] px-3 py-2 text-[11px] font-mono tabular-nums space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[#6E7785]">
                    {market === 'SPOT'
                      ? side === 'BUY'
                        ? 'Spot Free USDT'
                        : `Spot Free ${baseAsset}`
                      : 'Futures Available'}
                  </span>
                  <span className="text-[#F8FAFC] font-semibold">
                    {hideBalances
                      ? '••••••'
                      : market === 'SPOT'
                        ? side === 'BUY'
                          ? `${spotUsdtFree.toFixed(2)} USDT`
                          : `${(spotBaseHolding?.free ?? 0).toFixed(6)} ${baseAsset}`
                        : `${futAvailUsdt.toFixed(2)} USDT`}
                  </span>
                </div>
                {market === 'SPOT' && side === 'SELL' && spotBaseHolding && (
                  <div className="flex items-center justify-between text-[10px] text-[#848E9C]">
                    <span>Est. Value</span>
                    <span>${((spotBaseHolding.free ?? 0) * livePrice).toFixed(2)}</span>
                  </div>
                )}
                {market === 'FUTURES' && (
                  <div className="flex items-center justify-between text-[10px] text-[#848E9C]">
                    <span>Unrealized PnL</span>
                    <span className={futUnrealPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                      {futUnrealPnl >= 0 ? '+' : ''}${futUnrealPnl.toFixed(2)}
                    </span>
                  </div>
                )}
              </div>

              {/* Buy / Sell Tabs */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSide('BUY');
                    setLastValidation(null);
                  }}
                  className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    side === 'BUY'
                      ? 'bg-[#0ECB81] text-[#06070A]'
                      : 'bg-white/[0.05] text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {market === 'SPOT' ? `Buy ${baseAsset}` : 'Long'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSide('SELL');
                    setLastValidation(null);
                  }}
                  className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    side === 'SELL'
                      ? 'bg-[#F6465D] text-[#F8FAFC]'
                      : 'bg-white/[0.05] text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {market === 'SPOT' ? `Sell ${baseAsset}` : 'Short'}
                </button>
              </div>

              {/* Order Type + Futures Margin/Leverage */}
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center rounded-md border border-white/[0.08] bg-[#06070A] p-0.5 text-[11px]">
                  {(['MARKET', 'LIMIT'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setOrderType(t);
                        if (t === 'LIMIT' && !limitPrice && livePrice > 0) {
                          setLimitPrice(livePrice.toFixed(decimals));
                        }
                      }}
                      className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                        orderType === t ? 'bg-white/[0.12] text-[#F8FAFC]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      {t === 'MARKET' ? 'Market' : 'Limit'}
                    </button>
                  ))}
                </div>
                {market === 'FUTURES' && (
                  <button
                    type="button"
                    onClick={() => setMarginMode((m) => (m === 'ISOLATED' ? 'CROSS' : 'ISOLATED'))}
                    className="px-2 py-1 rounded border border-white/[0.08] bg-[#06070A] text-[10.5px] font-mono text-[#CBD5E1] hover:border-white/[0.18] cursor-pointer"
                  >
                    {marginMode}
                  </button>
                )}
              </div>

              {market === 'FUTURES' && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[10.5px] font-mono text-[#848E9C]">
                    <span>Leverage</span>
                    <span className="text-[#F0B90B]">
                      {leverage}x (cap {policy?.maxLeverage ?? 10}x)
                    </span>
                  </div>
                  <div className="grid grid-cols-7 gap-1">
                    {LEVERAGE_STEPS.map((lv) => {
                      const disabled = Boolean(policy && lv > policy.maxLeverage);
                      return (
                        <button
                          key={lv}
                          type="button"
                          disabled={disabled}
                          onClick={() => setLeverage(lv)}
                          className={`py-1 rounded text-[10px] font-mono cursor-pointer transition-colors ${
                            leverage === lv
                              ? 'bg-[#F0B90B] text-[#06070A] font-semibold'
                              : 'bg-white/[0.04] text-[#9DA7B5] hover:bg-white/[0.08] disabled:opacity-25 disabled:cursor-not-allowed'
                          }`}
                        >
                          {lv}x
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Limit Price */}
              {orderType === 'LIMIT' && (
                <div>
                  <label className="block text-[10.5px] text-[#848E9C] mb-1">Limit Price (USDT)</label>
                  <input
                    type="number"
                    step="any"
                    value={limitPrice}
                    onChange={(e) => setLimitPrice(e.target.value)}
                    placeholder={livePrice.toFixed(decimals)}
                    className="w-full px-3 py-2 rounded-lg bg-[#06070A] border border-white/[0.1] font-mono text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
                  />
                </div>
              )}

              {/* Order Notional (USDT) */}
              <div>
                <div className="flex items-center justify-between text-[10.5px] text-[#848E9C] mb-1">
                  <span>Order Size (USDT)</span>
                  <span className="font-mono text-[#6E7785]">
                    Max ${policy?.maxOrderNotionalUsdt ?? 500}
                  </span>
                </div>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={notionalInput}
                  onChange={(e) => setNotionalInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#06070A] border border-white/[0.1] font-mono text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
                />
                <div className="mt-1.5 grid grid-cols-4 gap-1 text-[10px] font-mono">
                  {[0.25, 0.5, 0.75, 1].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => applyBalancePct(pct)}
                      disabled={availableNotionalForTicket <= 0}
                      className="py-1 rounded bg-white/[0.04] hover:bg-white/[0.09] disabled:opacity-35 text-[#CBD5E1] cursor-pointer"
                    >
                      {Math.round(pct * 100)}%
                    </button>
                  ))}
                </div>
                <div className="mt-1 grid grid-cols-4 gap-1 text-[10px] font-mono">
                  {(market === 'FUTURES' ? [50, 100, 250, 500] : [15, 25, 50, 100]).map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setNotionalInput(String(amt))}
                      className="py-1 rounded border border-white/[0.07] hover:border-white/[0.18] text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
                    >
                      ${amt}
                    </button>
                  ))}
                </div>
              </div>

              {/* Protective SL / TP */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-[#848E9C] truncate">Stop Loss / Take Profit</span>
                  <div className="flex items-center gap-2 shrink-0 font-mono">
                    {policy && (
                      <button
                        type="button"
                        disabled={slPolicyBusy}
                        onClick={() => void handleToggleRequireStopLoss()}
                        className={`px-1.5 py-0.5 rounded border text-[9.5px] transition-colors cursor-pointer disabled:opacity-40 ${
                          policy.requireStopLoss
                            ? 'border-[#F0B90B]/40 bg-[#F0B90B]/10 text-[#F0B90B]'
                            : 'border-white/[0.1] bg-[#06070A] text-[#848E9C] hover:text-[#EAECEF]'
                        }`}
                      >
                        {slPolicyBusy ? 'Saving…' : `SL Req: ${policy.requireStopLoss ? 'ON' : 'OFF'}`}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => applyScalpTpSl(side)}
                      className="text-[#38BDF8] hover:underline cursor-pointer text-[10px]"
                    >
                      Fill ATR
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    step="any"
                    value={stopLossInput}
                    onChange={(e) => setStopLossInput(e.target.value)}
                    placeholder="Stop Loss"
                    className="px-2.5 py-1.5 rounded-lg bg-[#06070A] border border-white/[0.09] font-mono text-[11px] text-[#F8FAFC] placeholder:text-[#6E7785] focus:outline-none focus:border-[#F6465D]/60"
                  />
                  <input
                    type="number"
                    step="any"
                    value={takeProfitInput}
                    onChange={(e) => setTakeProfitInput(e.target.value)}
                    placeholder="Take Profit"
                    className="px-2.5 py-1.5 rounded-lg bg-[#06070A] border border-white/[0.09] font-mono text-[11px] text-[#F8FAFC] placeholder:text-[#6E7785] focus:outline-none focus:border-[#0ECB81]/60"
                  />
                </div>
              </div>

              {/* Estimated Qty / Margin / Fee */}
              <div className="text-[10.5px] font-mono tabular-nums space-y-1 pt-1 border-t border-white/[0.06] text-[#848E9C]">
                <div className="flex justify-between">
                  <span>Est. Qty</span>
                  <span className="text-[#EAECEF]">
                    {estQty.toFixed(livePrice > 1000 ? 5 : 3)} {baseAsset}
                  </span>
                </div>
                {market === 'FUTURES' && (
                  <div className="flex justify-between">
                    <span>Est. Margin</span>
                    <span className="text-[#EAECEF]">${estMarginReq.toFixed(2)} USDT</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Est. Binance Fee</span>
                  <span className="text-[#9DA7B5]">${estFee.toFixed(4)}</span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="space-y-1.5 pt-1">
                <button
                  type="button"
                  disabled={execBusy || parsedNotional <= 0 || Boolean(policy?.killSwitchActive)}
                  onClick={() => void handleInstantExecute()}
                  className={`w-full py-2.5 rounded-lg text-xs font-bold transition-colors disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1.5 ${
                    side === 'BUY'
                      ? 'bg-[#0ECB81] hover:bg-[#19DC90] text-[#06070A]'
                      : 'bg-[#F6465D] hover:bg-[#FF5B71] text-[#F8FAFC]'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  {execBusy
                    ? `Sending to Binance ${envLabel}…`
                    : `${isLiveExec ? (isSandboxEnv ? `${activeEnv === 'demo' ? 'Demo' : 'Testnet'} ` : 'Instant ') : 'Dry-Run '}${side === 'BUY' ? (market === 'SPOT' ? 'Buy' : 'Long') : market === 'SPOT' ? 'Sell' : 'Short'} ${baseAsset}`}
                </button>
                <button
                  type="button"
                  disabled={previewBusy || parsedNotional <= 0}
                  onClick={() => void handlePreviewGate()}
                  className="w-full py-1.5 rounded-lg border border-white/[0.1] hover:bg-white/[0.05] text-[11px] font-medium text-[#CBD5E1] disabled:opacity-40 cursor-pointer"
                >
                  {previewBusy ? 'Checking gates…' : 'Preview Exchange & Risk Gate'}
                </button>
              </div>

              {/* Execution Feedback */}
              {execFeedback && (
                <div
                  className={`rounded-lg border px-3 py-2 text-[11px] font-mono ${
                    execFeedback.kind === 'ok'
                      ? 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#A7F3D0]'
                      : execFeedback.kind === 'test'
                        ? 'border-[#F0B90B]/35 bg-[#F0B90B]/10 text-[#FDE68A]'
                        : 'border-[#F6465D]/35 bg-[#F6465D]/10 text-[#FCA5A5]'
                  }`}
                >
                  <div className="font-semibold flex items-center justify-between gap-2">
                    <span>{execFeedback.title}</span>
                    <button
                      type="button"
                      onClick={() => setExecFeedback(null)}
                      aria-label="Dismiss"
                      className="opacity-70 hover:opacity-100 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="mt-0.5 text-[10px] opacity-90 break-words">{execFeedback.detail}</div>
                </div>
              )}

              {/* Gate Validation Breakdown */}
              {lastValidation && (
                <div className="rounded-lg border border-white/[0.08] bg-[#06070A] p-2.5 text-[10px] font-mono space-y-2">
                  <div className="flex items-center justify-between">
                    <span className={lastValidation.approved ? 'text-[#0ECB81] font-semibold' : 'text-[#F6465D] font-semibold'}>
                      {lastValidation.approved ? 'DUAL-GATE APPROVED' : 'BLOCKED BY GATE'}
                    </span>
                    {lastValidation.exchangeGate.computedQty && (
                      <span className="text-[#848E9C]">qty {lastValidation.exchangeGate.computedQty}</span>
                    )}
                  </div>
                  {[...lastValidation.exchangeGate.checks, ...lastValidation.riskGate.checks]
                    .filter((c) => !c.passed)
                    .map((c) => (
                      <div key={c.id} className="flex items-start gap-1.5 text-[#FCA5A5]">
                        <XCircle className="w-3 h-3 shrink-0 mt-0.5" />
                        <span>
                          {c.label}: {c.detail}
                        </span>
                      </div>
                    ))}
                  {!lastValidation.approved && (hasGateSlBlock || hasGate2015) && (
                    <div className="pt-2 border-t border-white/[0.07] space-y-1.5">
                      {hasGateSlBlock && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => applyScalpTpSl(side)}
                            className="px-2 py-1 rounded bg-[#F0B90B]/15 border border-[#F0B90B]/35 text-[#FDE68A] hover:bg-[#F0B90B]/25 text-[10px] font-medium cursor-pointer"
                          >
                            Fill ATR SL/TP
                          </button>
                          {policy?.requireStopLoss && (
                            <button
                              type="button"
                              disabled={slPolicyBusy}
                              onClick={() => void handleToggleRequireStopLoss(false)}
                              className="px-2 py-1 rounded border border-white/[0.12] text-[#CBD5E1] hover:text-[#F8FAFC] hover:bg-white/[0.05] text-[10px] disabled:opacity-40 cursor-pointer"
                            >
                              {slPolicyBusy ? 'Updating…' : 'Allow No-SL'}
                            </button>
                          )}
                        </div>
                      )}
                      {hasGate2015 && (
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-[#FDE68A]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[#848E9C]">Server IP:</span>
                            <span className="select-all text-[#F8FAFC]">
                              {egressIp ?? (egressIpLoading ? 'Checking…' : 'Unavailable')}
                            </span>
                            {egressIp && (
                              <button
                                type="button"
                                onClick={() => void handleCopyIp(egressIp)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-white/[0.12] text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
                              >
                                {copiedIp ? <Check className="w-2.5 h-2.5 text-[#0ECB81]" /> : <Copy className="w-2.5 h-2.5" />}
                                {copiedIp ? 'Copied' : 'Copy'}
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={diagBusy}
                            onClick={() => void handleRunDiagnostic(true)}
                            className="text-[#38BDF8] hover:underline disabled:opacity-40 cursor-pointer"
                          >
                            {diagBusy ? 'Diagnosing…' : 'Run Diagnostic'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  {lastValidation.approved && (
                    <div className="flex items-center gap-1.5 text-[#0ECB81]">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>All exchange filter &amp; risk limits passed.</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Connected Binance Live Account Deck */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/[0.07] bg-[#080A0F] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ['balances', `Binance Balances (${binanceAccount?.spotBalances?.length ?? 0})`],
                ['positions', `Futures Positions (${binanceAccount?.futuresPositions?.length ?? 0})`],
                ['orders', `Open Orders (${binanceAccount?.openOrders?.length ?? 0})`],
                ['fills', `Recent Fills (${binanceRecentTrades?.length ?? 0})`],
                ['audit', `Execution Log (${auditEntries?.length ?? 0})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setAccountTab(key)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  accountTab === key
                    ? 'bg-white/[0.11] text-[#F8FAFC]'
                    : 'text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.04]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {unlocked && (
            <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-[#848E9C]">
              {binanceAccount && (
                <span>
                  Synced {formatTimeWithSeconds(binanceAccount.fetchedAt)}
                  {binanceAccount.latencyMs ? ` · ${binanceAccount.latencyMs}ms` : ''}
                </span>
              )}
              <button
                type="button"
                disabled={syncingAcct}
                onClick={() => void refreshOperatorState(true, false)}
                className="inline-flex items-center gap-1 text-[#38BDF8] hover:underline disabled:opacity-40 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${syncingAcct ? 'animate-spin' : ''}`} />
                Sync Binance
              </button>
            </div>
          )}
        </div>

        <div className="p-4">
          {!unlocked ? (
            <div className="py-10 text-center space-y-2">
              <ShieldCheck className="w-6 h-6 text-[#848E9C] mx-auto" strokeWidth={1.6} />
              <div className="text-sm font-medium text-[#F8FAFC]">Sign in to stream your live Binance account</div>
              <p className="text-xs text-[#848E9C] max-w-md mx-auto">
                Unlock the execution ticket above with your operator passcode to see your exact Spot free/locked balances, USDⓈ-M Futures wallet &amp; positions, open orders, and real trade fills automatically synced every 5 seconds.
              </p>
            </div>
          ) : (
            <>
              {/* Reachability error callout & inline Binance -2015 diagnostic fixer */}
              {((binanceAccount && (!binanceAccount.spotReachable || !binanceAccount.futuresReachable)) || diagReport) && (
                <div
                  ref={diagPanelRef}
                  className={`mb-4 rounded-lg border px-3.5 py-3 text-[11px] font-mono space-y-2.5 ${
                    diagReport?.verdict.code === 'OK' &&
                    binanceAccount?.spotReachable &&
                    binanceAccount?.futuresReachable
                      ? 'border-[#0ECB81]/30 bg-[#0ECB81]/[0.07] text-[#D1FAE5]'
                      : 'border-[#F0B90B]/30 bg-[#F0B90B]/[0.07] text-[#FDE68A]'
                  }`}
                >
                  {binanceAccount && (!binanceAccount.spotReachable || !binanceAccount.futuresReachable) && (
                    <div className="space-y-1">
                      {!binanceAccount.spotReachable && binanceAccount.spotError && (
                        <div>Spot API: {binanceAccount.spotError}</div>
                      )}
                      {!binanceAccount.futuresReachable && binanceAccount.futuresError && (
                        <div>Futures API: {binanceAccount.futuresError}</div>
                      )}
                    </div>
                  )}

                  {/* Copyable live outbound server IP & diagnostic controls */}
                  <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5 text-[#CBD5E1]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[#848E9C]">Server Outbound IP:</span>
                      <code className="px-2 py-0.5 rounded bg-[#06070A] border border-white/[0.1] text-[#F8FAFC] select-all">
                        {egressIp ?? (egressIpLoading ? 'Detecting…' : 'Unavailable')}
                      </code>
                      {egressIp && (
                        <button
                          type="button"
                          onClick={() => void handleCopyIp(egressIp)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-white/[0.14] bg-[#06070A] hover:bg-white/[0.06] text-[#F8FAFC] text-[10.5px] cursor-pointer"
                        >
                          {copiedIp ? (
                            <>
                              <Check className="w-3 h-3 text-[#0ECB81]" />
                              Copied!
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              Copy IP
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={diagBusy}
                        onClick={() => void handleRunDiagnostic(false)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] font-semibold text-[10.5px] disabled:opacity-50 cursor-pointer"
                      >
                        <Activity className="w-3 h-3" />
                        {diagBusy ? 'Running Diagnostic…' : 'Run Connection Diagnostic'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onJumpToModule('security')}
                        className="text-[#38BDF8] hover:underline text-[10.5px] cursor-pointer"
                      >
                        Security Centre
                      </button>
                    </div>
                  </div>

                  <div className="text-[10px] text-[#9DA7B5]">
                    Cloud server outbound IPs can rotate on restart. Add the live IP above under Binance API Management → Edit restrictions → Trusted IPs, and enable Reading, Spot &amp; Margin, and Futures.
                  </div>

                  {diagError && (
                    <div className="rounded border border-[#F6465D]/35 bg-[#F6465D]/10 px-2.5 py-1.5 text-[10.5px] text-[#FCA5A5]">
                      Diagnostic error: {diagError}
                    </div>
                  )}

                  {diagReport && (
                    <div className="rounded-md border border-white/[0.09] bg-[#06070A] p-3 space-y-2.5 text-[10.5px]">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div
                            className={`font-semibold ${
                              diagReport.verdict.code === 'OK'
                                ? 'text-[#0ECB81]'
                                : diagReport.verdict.code === 'PARTIAL_FUTURES' ||
                                    diagReport.verdict.code === 'PARTIAL_SPOT' ||
                                    diagReport.verdict.code.startsWith('ENV_MISMATCH')
                                  ? 'text-[#F0B90B]'
                                  : 'text-[#FCA5A5]'
                            }`}
                          >
                            {diagReport.verdict.title}
                          </div>
                          <div className="text-[#CBD5E1] font-sans text-[11px] leading-relaxed">
                            {diagReport.verdict.detail}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDiagReport(null)}
                          aria-label="Close diagnostic report"
                          className="text-[#6E7785] hover:text-[#EAECEF] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Key format summary (zero secret values) */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-[#848E9C] border-t border-white/[0.06] pt-2">
                        <span>
                          Active Env:{' '}
                          <strong className="text-[#F8FAFC]">{diagReport.env.toUpperCase()}</strong>
                        </span>
                        {diagReport.keyMask && (
                          <span>
                            Key: <strong className="text-[#F8FAFC]">{diagReport.keyMask}</strong>
                          </span>
                        )}
                        <span>
                          Format:{' '}
                          <strong
                            className={
                              diagReport.keyFormat.keyLen === 64 &&
                              diagReport.keyFormat.secretLen === 64 &&
                              diagReport.keyFormat.keyIsAlnum &&
                              diagReport.keyFormat.secretIsAlnum &&
                              !diagReport.keyFormat.secretLooksPem &&
                              !diagReport.keyFormat.keyEqualsSecret
                                ? 'text-[#0ECB81]'
                                : 'text-[#F6465D]'
                            }
                          >
                            {diagReport.keyFormat.secretLooksPem
                              ? 'PEM (Not HMAC)'
                              : `${diagReport.keyFormat.keyLen}/${diagReport.keyFormat.secretLen} chars HMAC`}
                          </strong>
                        </span>
                        <span className="text-[#6E7785]">
                          Checked {formatTimeWithSeconds(diagReport.checkedAt)}
                        </span>
                      </div>

                      {/* Live Demo / Testnet / Mainnet Probe Matrix */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 text-[10px]">
                        {(
                          [
                            ['Spot Demo', diagReport.probes.spotDemo],
                            ['Futures Demo', diagReport.probes.futuresDemo],
                            ['Spot Testnet', diagReport.probes.spotTestnet],
                            ['Futures Testnet', diagReport.probes.futuresTestnet],
                            ['Spot Mainnet', diagReport.probes.spotMainnet],
                            ['Futures Mainnet', diagReport.probes.futuresMainnet],
                          ] as const
                        ).map(([label, probe]) => (
                          <div
                            key={label}
                            className="rounded border border-white/[0.07] bg-[#0B0E13] px-2.5 py-1.5 space-y-0.5"
                          >
                            <div className="flex items-center justify-between text-[#9DA7B5]">
                              <span>{label}</span>
                              <span className={probe.ok ? 'text-[#0ECB81] font-semibold' : 'text-[#F6465D] font-semibold'}>
                                {probe.ok ? 'OK' : probe.code ? `${probe.code}` : `HTTP ${probe.status || 'ERR'}`}
                              </span>
                            </div>
                            <div className="text-[9.5px] text-[#6E7785] truncate" title={probe.message}>
                              {probe.ok ? `Connected · ${probe.latencyMs}ms` : `${probe.latencyMs}ms · ${probe.message}`}
                            </div>
                          </div>
                        ))}
                      </div>

                      {diagReport.verdict.suggestedEnv && diagReport.verdict.suggestedEnv !== activeEnv && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={envBusy}
                            onClick={() => void handleSwitchEnv(diagReport.verdict.suggestedEnv!)}
                            className="px-3 py-1.5 rounded bg-[#0ECB81] hover:bg-[#19DC90] text-[#06070A] font-semibold text-[10.5px] disabled:opacity-40 cursor-pointer"
                          >
                            {envBusy
                              ? 'Switching…'
                              : `Switch to Binance ${diagReport.verdict.suggestedEnv.toUpperCase()} Now`}
                          </button>
                        </div>
                      )}

                      {/* API Permission Flags (only shown when Binance returns /apiRestrictions) */}
                      {diagReport.probes.apiRestrictions.flags && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-[#9DA7B5] border-t border-white/[0.06] pt-2">
                          <span>
                            Reading:{' '}
                            <strong
                              className={
                                diagReport.probes.apiRestrictions.flags.enableReading
                                  ? 'text-[#0ECB81]'
                                  : 'text-[#F6465D]'
                              }
                            >
                              {diagReport.probes.apiRestrictions.flags.enableReading ? 'ON' : 'OFF'}
                            </strong>
                          </span>
                          <span>
                            Spot &amp; Margin:{' '}
                            <strong
                              className={
                                diagReport.probes.apiRestrictions.flags.enableSpotAndMarginTrading
                                  ? 'text-[#0ECB81]'
                                  : 'text-[#F6465D]'
                              }
                            >
                              {diagReport.probes.apiRestrictions.flags.enableSpotAndMarginTrading ? 'ON' : 'OFF'}
                            </strong>
                          </span>
                          <span>
                            Futures:{' '}
                            <strong
                              className={
                                diagReport.probes.apiRestrictions.flags.enableFutures
                                  ? 'text-[#0ECB81]'
                                  : 'text-[#F6465D]'
                              }
                            >
                              {diagReport.probes.apiRestrictions.flags.enableFutures ? 'ON' : 'OFF'}
                            </strong>
                          </span>
                          <span>
                            IP Restrict:{' '}
                            <strong className="text-[#CBD5E1]">
                              {diagReport.probes.apiRestrictions.flags.ipRestrict ? 'ON' : 'OFF'}
                            </strong>
                          </span>
                          <span>
                            Withdrawals:{' '}
                            <strong
                              className={
                                diagReport.probes.apiRestrictions.flags.enableWithdrawals
                                  ? 'text-[#F0B90B]'
                                  : 'text-[#0ECB81]'
                              }
                            >
                              {diagReport.probes.apiRestrictions.flags.enableWithdrawals ? 'ON (Recommend OFF)' : 'OFF'}
                            </strong>
                          </span>
                        </div>
                      )}

                      {/* Numbered Fix Checklist */}
                      {diagReport.verdict.steps.length > 0 && (
                        <ol className="list-decimal list-inside space-y-1 text-[10.5px] font-sans text-[#CBD5E1] border-t border-white/[0.06] pt-2">
                          {diagReport.verdict.steps.map((step, i) => (
                            <li key={i} className="leading-snug">
                              {step}
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  )}
                </div>
              )}

              {accountTab === 'balances' && (
                <div className="space-y-4">
                  {/* Top Exact Binance Wallet Totals */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 border border-white/[0.07] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-white/[0.06] bg-[#080A0F] font-mono tabular-nums">
                    <div className="px-4 py-3">
                      <div className="text-[10px] uppercase tracking-wider text-[#6E7785]">Total Binance Equity</div>
                      <div className="mt-1 text-base font-bold text-[#F8FAFC]">
                        {formatMoney(totalEquityUsdt, displayCurrency, { hide: hideBalances })}
                      </div>
                    </div>
                    <div className="px-4 py-3">
                      <div className="text-[10px] uppercase tracking-wider text-[#6E7785]">Spot Portfolio Value</div>
                      <div className="mt-1 text-base font-semibold text-[#EAECEF]">
                        {formatMoney(spotTotalValue, displayCurrency, { hide: hideBalances })}
                      </div>
                      <div className="text-[10px] text-[#848E9C]">
                        Free USDT {hideBalances ? '••••' : `$${spotUsdtFree.toFixed(2)}`} · Locked{' '}
                        {hideBalances ? '••••' : `$${spotUsdtLocked.toFixed(2)}`}
                      </div>
                    </div>
                    <div className="px-4 py-3">
                      <div className="text-[10px] uppercase tracking-wider text-[#6E7785]">Futures Wallet</div>
                      <div className="mt-1 text-base font-semibold text-[#EAECEF]">
                        {formatMoney(futWalletUsdt, displayCurrency, { hide: hideBalances })}
                      </div>
                      <div className="text-[10px] text-[#848E9C]">
                        Available {hideBalances ? '••••' : `$${futAvailUsdt.toFixed(2)}`}
                      </div>
                    </div>
                    <div className="px-4 py-3">
                      <div className="text-[10px] uppercase tracking-wider text-[#6E7785]">Futures Unrealized PnL</div>
                      <div
                        className={`mt-1 text-base font-semibold ${
                          futUnrealPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {formatMoney(futUnrealPnl, displayCurrency, { signed: true, hide: hideBalances })}
                      </div>
                    </div>
                  </div>

                  {/* Exact Spot Asset Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs font-mono tabular-nums">
                      <thead>
                        <tr className="border-b border-white/[0.07] text-[10px] uppercase tracking-wider text-[#6E7785]">
                          <th className="py-2 pr-4">Asset</th>
                          <th className="py-2 px-4 text-right">Free</th>
                          <th className="py-2 px-4 text-right">Locked</th>
                          <th className="py-2 px-4 text-right">Total</th>
                          <th className="py-2 px-4 text-right">Binance Price</th>
                          <th className="py-2 pl-4 text-right">USDT Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {(binanceAccount?.spotBalances ?? []).map((b) => (
                          <tr key={b.asset} className="hover:bg-white/[0.02]">
                            <td className="py-2.5 pr-4 font-semibold text-[#F8FAFC]">
                              {b.asset !== 'USDT' && cryptoMap.has(`${b.asset}USDT`) ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMarket('SPOT');
                                    setSymbol(`${b.asset}USDT`);
                                  }}
                                  className="hover:text-[#F0B90B] cursor-pointer"
                                >
                                  {b.asset}
                                </button>
                              ) : (
                                b.asset
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right text-[#EAECEF]">
                              {hideBalances ? '••••' : b.free.toLocaleString('en-US', { maximumFractionDigits: 6 })}
                            </td>
                            <td className="py-2.5 px-4 text-right text-[#848E9C]">
                              {hideBalances ? '••••' : b.locked.toLocaleString('en-US', { maximumFractionDigits: 6 })}
                            </td>
                            <td className="py-2.5 px-4 text-right text-[#CBD5E1]">
                              {hideBalances ? '••••' : b.total.toLocaleString('en-US', { maximumFractionDigits: 6 })}
                            </td>
                            <td className="py-2.5 px-4 text-right text-[#9DA7B5]">
                              {b.usdtPrice && b.usdtPrice > 0
                                ? `$${formatPrice(b.usdtPrice, b.usdtPrice >= 100 ? 2 : 4)}`
                                : '—'}
                            </td>
                            <td className="py-2.5 pl-4 text-right font-semibold text-[#F8FAFC]">
                              {b.usdtValue && b.usdtValue > 0
                                ? formatMoney(b.usdtValue, displayCurrency, { hide: hideBalances })
                                : '—'}
                            </td>
                          </tr>
                        ))}
                        {(binanceAccount?.spotBalances?.length ?? 0) === 0 && (
                          <tr>
                            <td colSpan={6} className="py-8 text-center text-[#6E7785]">
                              No non-zero Spot assets returned from Binance yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {accountTab === 'positions' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-white/[0.07] text-[10px] uppercase tracking-wider text-[#6E7785]">
                        <th className="py-2 pr-3">Symbol</th>
                        <th className="py-2 px-3">Side</th>
                        <th className="py-2 px-3 text-right">Qty</th>
                        <th className="py-2 px-3 text-right">Entry</th>
                        <th className="py-2 px-3 text-right">Mark</th>
                        <th className="py-2 px-3 text-right">Liq.</th>
                        <th className="py-2 px-3 text-right">uPnL</th>
                        <th className="py-2 pl-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {(binanceAccount?.futuresPositions ?? []).map((p) => (
                        <tr key={`${p.symbol}-${p.side}`} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 pr-3 font-semibold text-[#F8FAFC]">
                            <button
                              type="button"
                              onClick={() => {
                                setMarket('FUTURES');
                                setSymbol(p.symbol);
                              }}
                              className="hover:text-[#F0B90B] cursor-pointer"
                            >
                              {p.symbol}
                            </button>
                          </td>
                          <td className="py-2.5 px-3">
                            <span className={p.side === 'LONG' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                              {p.side} {p.leverage}x
                            </span>{' '}
                            <span className="text-[#6E7785] text-[10px]">{p.marginType}</span>
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#EAECEF]">{p.positionAmt}</td>
                          <td className="py-2.5 px-3 text-right text-[#CBD5E1]">
                            ${formatPrice(p.entryPrice, p.entryPrice > 100 ? 2 : 4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#F0B90B]">
                            ${formatPrice(p.markPrice, p.markPrice > 100 ? 2 : 4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#FCA5A5]">
                            {p.liquidationPrice > 0
                              ? `$${formatPrice(p.liquidationPrice, p.liquidationPrice > 100 ? 2 : 4)}`
                              : '—'}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-semibold ${
                              p.unrealizedProfit >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                            }`}
                          >
                            {formatMoney(p.unrealizedProfit, displayCurrency, { signed: true, hide: hideBalances })}
                          </td>
                          <td className="py-2.5 pl-3 text-right">
                            <button
                              type="button"
                              disabled={actionBusyId === `close-${p.symbol}`}
                              onClick={() => void handleClosePosition(p.symbol)}
                              className="px-2.5 py-1 rounded border border-[#F6465D]/40 text-[#F6465D] hover:bg-[#F6465D]/15 text-[11px] disabled:opacity-40 cursor-pointer"
                            >
                              {actionBusyId === `close-${p.symbol}` ? 'Closing…' : 'Market Close'}
                            </button>
                          </td>
                        </tr>
                      ))}
                      {(binanceAccount?.futuresPositions?.length ?? 0) === 0 && (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-[#6E7785]">
                            No open USDⓈ-M Futures positions on Binance.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {accountTab === 'orders' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-white/[0.07] text-[10px] uppercase tracking-wider text-[#6E7785]">
                        <th className="py-2 pr-3">Time</th>
                        <th className="py-2 px-3">Market</th>
                        <th className="py-2 px-3">Symbol</th>
                        <th className="py-2 px-3">Side / Type</th>
                        <th className="py-2 px-3 text-right">Price</th>
                        <th className="py-2 px-3 text-right">Filled / Qty</th>
                        <th className="py-2 pl-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {(binanceAccount?.openOrders ?? []).map((o) => (
                        <tr key={`${o.market}-${o.orderId}`} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 pr-3 text-[#848E9C]">{formatDateTime(o.time)}</td>
                          <td className="py-2.5 px-3 text-[#9DA7B5]">{o.market}</td>
                          <td className="py-2.5 px-3 font-semibold text-[#F8FAFC]">{o.symbol}</td>
                          <td className="py-2.5 px-3">
                            <span className={o.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                              {o.side}
                            </span>{' '}
                            <span className="text-[#848E9C]">{o.type}</span>
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                            {o.price > 0 ? `$${formatPrice(o.price, o.price > 100 ? 2 : 4)}` : 'Market'}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#CBD5E1]">
                            {o.executedQty} / {o.origQty}
                          </td>
                          <td className="py-2.5 pl-3 text-right">
                            <button
                              type="button"
                              disabled={actionBusyId === `cancel-${o.orderId}`}
                              onClick={() => void handleCancelOrder(o.market, o.symbol, o.orderId)}
                              className="px-2 py-1 rounded border border-white/[0.12] hover:border-[#F6465D]/40 text-[#9DA7B5] hover:text-[#F6465D] text-[11px] disabled:opacity-40 cursor-pointer"
                            >
                              {actionBusyId === `cancel-${o.orderId}` ? '…' : 'Cancel'}
                            </button>
                          </td>
                        </tr>
                      ))}
                      {(binanceAccount?.openOrders?.length ?? 0) === 0 && (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-[#6E7785]">
                            No open Spot or Futures orders on Binance.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {accountTab === 'fills' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-white/[0.07] text-[10px] uppercase tracking-wider text-[#6E7785]">
                        <th className="py-2 pr-3">Local Time</th>
                        <th className="py-2 px-3">Market</th>
                        <th className="py-2 px-3">Symbol</th>
                        <th className="py-2 px-3">Side</th>
                        <th className="py-2 px-3 text-right">Price</th>
                        <th className="py-2 px-3 text-right">Qty</th>
                        <th className="py-2 px-3 text-right">Total</th>
                        <th className="py-2 pl-3 text-right">Realized PnL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {binanceRecentTrades.slice(0, 30).map((t) => (
                        <tr key={t.id} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 pr-3 text-[#848E9C]">{formatDateTime(t.time)}</td>
                          <td className="py-2.5 px-3 text-[#9DA7B5]">{t.market}</td>
                          <td className="py-2.5 px-3 font-semibold text-[#F8FAFC]">{t.symbol}</td>
                          <td className={`py-2.5 px-3 ${t.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                            {t.side}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#EAECEF]">
                            ${formatPrice(t.price, t.price > 100 ? 2 : 4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#CBD5E1]">{t.qty}</td>
                          <td className="py-2.5 px-3 text-right text-[#CBD5E1]">
                            ${(t.quoteQty || t.price * t.qty).toFixed(2)}
                          </td>
                          <td
                            className={`py-2.5 pl-3 text-right ${
                              t.realizedPnl > 0
                                ? 'text-[#0ECB81]'
                                : t.realizedPnl < 0
                                  ? 'text-[#F6465D]'
                                  : 'text-[#6E7785]'
                            }`}
                          >
                            {t.realizedPnl !== 0
                              ? `${t.realizedPnl > 0 ? '+' : ''}$${t.realizedPnl.toFixed(2)}`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                      {binanceRecentTrades.length === 0 && (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-[#6E7785]">
                            No recent executed Binance fills loaded. Click Sync Binance to fetch latest history.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {accountTab === 'audit' && (
                <div className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums max-h-72 overflow-y-auto">
                  {auditEntries.slice(0, 25).map((a) => (
                    <div key={a.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span
                            className={
                              a.status === 'OK'
                                ? 'text-[#0ECB81] font-semibold'
                                : a.status === 'TEST_OK'
                                  ? 'text-[#F0B90B] font-semibold'
                                  : 'text-[#F6465D] font-semibold'
                            }
                          >
                            {a.action}
                          </span>
                          {a.symbol && <span className="text-[#F8FAFC]">{a.symbol}</span>}
                          <span className="text-[#6E7785]">{formatDateTime(a.timestamp)}</span>
                        </div>
                        <div className="text-[11px] text-[#9DA7B5] truncate">{a.summary}</div>
                      </div>
                      {a.binanceOrderId && (
                        <span className="text-[10.5px] text-[#38BDF8]">#{a.binanceOrderId}</span>
                      )}
                    </div>
                  ))}
                  {auditEntries.length === 0 && (
                    <div className="py-8 text-center text-[#6E7785]">No server execution events yet.</div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
