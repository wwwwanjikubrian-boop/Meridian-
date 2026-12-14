import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BellOff,
  BookOpen,
  CandlestickChart,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  Gauge,
  Lock,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  Wallet,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BinanceMarket,
  BinanceMonitorProbeResponse,
  BinanceReadOnlyBalanceResponse,
  LiveFuturesMetricItem,
  LiveOrderBookSnapshot,
  LiveRecentTrade,
  SseSymbolTickPayload,
  binanceApi,
} from '../services/binanceClient';
import { TradingStore } from '../store/useTradingStore';
import { ModuleId } from '../types/trading';
import {
  KES_PER_USDT,
  downloadCsv,
  formatCompactNumber,
  formatLocalDateKey,
  formatMoney,
  formatPct,
  formatPrice,
} from '../utils/format';

export type MonitorAlertCondition =
  | 'PRICE_ABOVE'
  | 'PRICE_BELOW'
  | 'CHANGE_ABS'
  | 'FUNDING_ABS'
  | 'BASIS_ABS';

export interface MonitorAlertRule {
  id: string;
  symbol: string;
  condition: MonitorAlertCondition;
  threshold: number;
  enabled: boolean;
  note: string;
  createdAt: number;
  lastTriggeredAt: number | null;
}

export interface TriggeredMonitorAlert {
  id: string;
  ruleId: string;
  symbol: string;
  condition: MonitorAlertCondition;
  threshold: number;
  observedValue: number;
  message: string;
  severity: 'info' | 'warning' | 'critical';
  triggeredAt: number;
  acknowledged: boolean;
}

interface LatencySample {
  timeLabel: string;
  ts: number;
  spotMs: number | null;
  futuresMs: number | null;
  msgRate: number;
}

interface BinanceMonitoringCentreProps {
  store: TradingStore;
  futuresMetrics: LiveFuturesMetricItem[];
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  onOpenTab: (tab: 'spot' | 'chart' | 'futures' | 'funding' | 'balances', symbol?: string) => void;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
  roBalance: BinanceReadOnlyBalanceResponse | null;
  isUnlocked: boolean;
  onUnreadAlertsChange?: (count: number) => void;
}

const RULES_STORAGE_KEY = 'tup_binance_monitor_rules_v1';
const EVENTS_STORAGE_KEY = 'tup_binance_monitor_events_v1';
const RULE_COOLDOWN_MS = 60_000;
const MAX_EVENTS = 60;
const MAX_LATENCY_SAMPLES = 20;

const CONDITION_LABELS: Record<MonitorAlertCondition, { label: string; unit: string; short: string }> = {
  PRICE_ABOVE: { label: 'Spot Price ≥', unit: 'USDT', short: 'Price ≥' },
  PRICE_BELOW: { label: 'Spot Price ≤', unit: 'USDT', short: 'Price ≤' },
  CHANGE_ABS: { label: '24h |Move| ≥', unit: '%', short: '|24h %| ≥' },
  FUNDING_ABS: { label: '|8h Funding| ≥', unit: '%', short: '|Fund %| ≥' },
  BASIS_ABS: { label: '|Fut Basis| ≥', unit: '%', short: '|Basis %| ≥' },
};

const WHALE_FILTERS = [
  { label: 'All', minUsd: 0 },
  { label: '≥ $5K', minUsd: 5_000 },
  { label: '≥ $25K', minUsd: 25_000 },
  { label: '≥ $100K', minUsd: 100_000 },
] as const;

const REFRESH_OPTIONS = [
  { label: '5s', ms: 5_000 },
  { label: '10s', ms: 10_000 },
  { label: '15s', ms: 15_000 },
  { label: '30s', ms: 30_000 },
] as const;

function formatEatClock(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Nairobi',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(11, 19);
  }
}

function playSubtleAlertTone(): void {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.29);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 400);
  } catch {
    // Ignore autoplay restrictions
  }
}

function loadSavedRules(defaultBtcPrice: number): MonitorAlertRule[] {
  try {
    const raw = window.localStorage.getItem(RULES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (r): r is MonitorAlertRule =>
            typeof r === 'object' &&
            r !== null &&
            typeof (r as MonitorAlertRule).id === 'string' &&
            typeof (r as MonitorAlertRule).symbol === 'string' &&
            typeof (r as MonitorAlertRule).threshold === 'number'
        );
      }
    }
  } catch {
    // Fallback to initial rules
  }
  const refBtc = defaultBtcPrice > 0 ? Math.round(defaultBtcPrice * 1.03) : 95_000;
  return [
    {
      id: 'seed-btc-breakout',
      symbol: 'BTCUSDT',
      condition: 'PRICE_ABOVE',
      threshold: refBtc,
      enabled: true,
      note: 'BTC +3% breakout watch',
      createdAt: Date.now(),
      lastTriggeredAt: null,
    },
    {
      id: 'seed-btc-volatility',
      symbol: 'BTCUSDT',
      condition: 'CHANGE_ABS',
      threshold: 5,
      enabled: true,
      note: 'Intraday expansion move',
      createdAt: Date.now(),
      lastTriggeredAt: null,
    },
    {
      id: 'seed-eth-funding',
      symbol: 'ETHUSDT',
      condition: 'FUNDING_ABS',
      threshold: 0.05,
      enabled: true,
      note: 'Crowded futures funding watch',
      createdAt: Date.now(),
      lastTriggeredAt: null,
    },
  ];
}

function loadSavedEvents(): TriggeredMonitorAlert[] {
  try {
    const raw = window.localStorage.getItem(EVENTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.slice(0, MAX_EVENTS) as TriggeredMonitorAlert[];
      }
    }
  } catch {
    // Ignore storage errors
  }
  return [];
}

function getPairChangePct(pair: { price: number; open24h: number }): number {
  return pair.open24h > 0 ? ((pair.price - pair.open24h) / pair.open24h) * 100 : 0;
}

function formatRuleValue(condition: MonitorAlertCondition, value: number): string {
  if (condition === 'PRICE_ABOVE' || condition === 'PRICE_BELOW') {
    return `$${formatPrice(value)}`;
  }
  if (condition === 'FUNDING_ABS') {
    return `${value.toFixed(4)}%`;
  }
  return `${value.toFixed(2)}%`;
}

export const BinanceMonitoringCentre: React.FC<BinanceMonitoringCentreProps> = ({
  store,
  futuresMetrics,
  selectedSymbol,
  onSelectSymbol,
  onOpenTab,
  onJumpToModule,
  roBalance,
  isUnlocked,
  onUnreadAlertsChange,
}) => {
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Monitoring controls
  const [monitoringActive, setMonitoringActive] = useState(true);
  const [probeIntervalMs, setProbeIntervalMs] = useState<number>(10_000);
  const [bookMarket, setBookMarket] = useState<BinanceMarket>('SPOT');
  const [minTradeUsd, setMinTradeUsd] = useState<number>(0);
  const [soundEnabled, setSoundEnabled] = useState(false);

  // Live probe state & rolling latency chart
  const [probe, setProbe] = useState<BinanceMonitorProbeResponse | null>(null);
  const [probeLoading, setProbeLoading] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [latencyHistory, setLatencyHistory] = useState<LatencySample[]>([]);

  // Order book & live trade tape state
  const [orderBook, setOrderBook] = useState<LiveOrderBookSnapshot | null>(null);
  const [recentTrades, setRecentTrades] = useState<LiveRecentTrade[]>([]);
  const [bookStreamLive, setBookStreamLive] = useState(false);
  const [bookLoading, setBookLoading] = useState(false);
  const [bookUpdatedAt, setBookUpdatedAt] = useState<number | null>(null);

  // Alert engine state
  const initialBtc = store.cryptoMap.get('BTCUSDT')?.price ?? 0;
  const [rules, setRules] = useState<MonitorAlertRule[]>(() => loadSavedRules(initialBtc));
  const [events, setEvents] = useState<TriggeredMonitorAlert[]>(() => loadSavedEvents());

  // New alert form state
  const [draftSymbol, setDraftSymbol] = useState<string>(selectedSymbol || 'BTCUSDT');
  const [draftCondition, setDraftCondition] = useState<MonitorAlertCondition>('PRICE_ABOVE');
  const [draftThreshold, setDraftThreshold] = useState<string>('');
  const [draftNote, setDraftNote] = useState<string>('');
  const [ruleError, setRuleError] = useState<string | null>(null);

  const favSet = useMemo(() => new Set(store.favorites), [store.favorites]);

  const futuresMap = useMemo(() => {
    const m = new Map<string, LiveFuturesMetricItem>();
    for (const item of futuresMetrics) {
      m.set(item.symbol, item);
    }
    return m;
  }, [futuresMetrics]);

  // Persist alert rules & triggered log
  useEffect(() => {
    try {
      window.localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(rules));
    } catch {
      // Ignore quota errors
    }
  }, [rules]);

  useEffect(() => {
    try {
      window.localStorage.setItem(EVENTS_STORAGE_KEY, JSON.stringify(events.slice(0, MAX_EVENTS)));
    } catch {
      // Ignore quota errors
    }
  }, [events]);

  const unreadCount = useMemo(
    () => events.filter((e) => !e.acknowledged).length,
    [events]
  );

  useEffect(() => {
    onUnreadAlertsChange?.(unreadCount);
  }, [unreadCount, onUnreadAlertsChange]);

  // Live latency & exchange clock probe
  const runProbe = useCallback(async (fresh = false) => {
    setProbeLoading(true);
    const res = await binanceApi.getMonitorProbe(fresh);
    if (!isMountedRef.current) return;
    setProbeLoading(false);
    if (!res.ok) {
      setProbeError(res.error);
      return;
    }
    setProbeError(null);
    setProbe(res.data);
    setLatencyHistory((prev) => {
      const next: LatencySample = {
        timeLabel: formatEatClock(res.data.checkedAt),
        ts: res.data.checkedAt,
        spotMs: res.data.spot.latencyMs,
        futuresMs: res.data.futures.latencyMs,
        msgRate: res.data.realtimeStream?.upstreamMessagesPerSec ?? 0,
      };
      return [...prev.slice(-(MAX_LATENCY_SAMPLES - 1)), next];
    });
  }, []);

  useEffect(() => {
    void runProbe(false);
  }, [runProbe]);

  useEffect(() => {
    if (!monitoringActive) return;
    const id = window.setInterval(() => {
      void runProbe(true);
    }, probeIntervalMs);
    return () => window.clearInterval(id);
  }, [monitoringActive, probeIntervalMs, runProbe]);

  // Order book & live trades bootstrap via REST
  const loadBookAndTrades = useCallback(async (sym: string, mkt: BinanceMarket) => {
    setBookLoading(true);
    const [depthRes, tradesRes] = await Promise.all([
      binanceApi.getDepth(sym, 12, mkt),
      binanceApi.getRecentTrades(sym, 30, mkt),
    ]);
    if (!isMountedRef.current) return;
    setBookLoading(false);
    if (depthRes.ok) {
      setOrderBook(depthRes.data);
      setBookUpdatedAt(depthRes.data.fetchedAt || Date.now());
    }
    if (tradesRes.ok) {
      setRecentTrades(tradesRes.data.trades);
      setBookUpdatedAt(tradesRes.data.fetchedAt || Date.now());
    }
  }, []);

  useEffect(() => {
    void loadBookAndTrades(selectedSymbol, bookMarket);
  }, [selectedSymbol, bookMarket, loadBookAndTrades]);

  // Sub-second SSE stream for selected symbol order book & live trade tape
  useEffect(() => {
    if (!monitoringActive) {
      setBookStreamLive(false);
      return;
    }
    let es: EventSource | null = null;
    try {
      const url = `/api/binance/stream/symbol?market=${encodeURIComponent(bookMarket)}&symbol=${encodeURIComponent(selectedSymbol)}&interval=1m`;
      es = new EventSource(url);
      es.addEventListener('tick', (ev) => {
        if (!isMountedRef.current) return;
        try {
          const payload = JSON.parse((ev as MessageEvent<string>).data) as SseSymbolTickPayload;
          if (payload.symbol !== selectedSymbol || payload.market !== bookMarket) return;
          setBookStreamLive(Boolean(payload.wsConnected));
          if (payload.book && (payload.book.bids?.length || payload.book.asks?.length)) {
            setOrderBook({
              symbol: payload.symbol,
              market: payload.market,
              env: payload.env,
              fetchedAt: payload.fetchedAt,
              bids: payload.book.bids.slice(0, 12).map((b) => ({ price: b.price, qty: b.qty })),
              asks: payload.book.asks.slice(0, 12).map((a) => ({ price: a.price, qty: a.qty })),
            });
            setBookUpdatedAt(payload.fetchedAt);
          }
          if (Array.isArray(payload.recentTrades) && payload.recentTrades.length > 0) {
            setRecentTrades((prev) => {
              const merged = [...payload.recentTrades, ...prev];
              const seen = new Set<string>();
              const deduped: LiveRecentTrade[] = [];
              for (const tr of merged) {
                const key = `${tr.id}-${tr.time}`;
                if (seen.has(key)) continue;
                seen.add(key);
                deduped.push(tr);
                if (deduped.length >= 40) break;
              }
              return deduped;
            });
            setBookUpdatedAt(payload.fetchedAt);
          }
        } catch {
          // Ignore malformed SSE payload
        }
      });
      es.onerror = () => {
        if (isMountedRef.current) setBookStreamLive(false);
      };
    } catch {
      setBookStreamLive(false);
    }

    // Gentle REST safety refresh if WS stream isn't pushing depth updates
    const fallbackId = window.setInterval(() => {
      if (!isMountedRef.current) return;
      void loadBookAndTrades(selectedSymbol, bookMarket);
    }, 15_000);

    return () => {
      if (es) es.close();
      window.clearInterval(fallbackId);
      setBookStreamLive(false);
    };
  }, [monitoringActive, selectedSymbol, bookMarket, loadBookAndTrades]);

  // Evaluate alert rules against live spot & futures ticks (with 60s cooldown per rule)
  const rulesRef = useRef(rules);
  rulesRef.current = rules;

  useEffect(() => {
    if (!monitoringActive || store.cryptos.length === 0) return;
    const now = Date.now();
    const newlyTriggered: TriggeredMonitorAlert[] = [];
    const triggeredRuleIds = new Set<string>();

    for (const rule of rulesRef.current) {
      if (!rule.enabled) continue;
      if (rule.lastTriggeredAt && now - rule.lastTriggeredAt < RULE_COOLDOWN_MS) continue;

      const spot = store.cryptoMap.get(rule.symbol);
      const fut = futuresMap.get(rule.symbol);
      let observed: number | null = null;
      let hit = false;
      let severity: TriggeredMonitorAlert['severity'] = 'info';

      if (rule.condition === 'PRICE_ABOVE' && spot && spot.price > 0) {
        observed = spot.price;
        hit = spot.price >= rule.threshold;
        severity = 'warning';
      } else if (rule.condition === 'PRICE_BELOW' && spot && spot.price > 0) {
        observed = spot.price;
        hit = spot.price <= rule.threshold;
        severity = 'critical';
      } else if (rule.condition === 'CHANGE_ABS' && spot) {
        observed = Math.abs(getPairChangePct(spot));
        hit = observed >= rule.threshold;
        severity = observed >= rule.threshold * 1.5 ? 'critical' : 'warning';
      } else if (rule.condition === 'FUNDING_ABS' && fut) {
        observed = Math.abs(fut.lastFundingRate * 100);
        hit = observed >= rule.threshold;
        severity = observed >= 0.08 ? 'critical' : 'warning';
      } else if (rule.condition === 'BASIS_ABS' && fut) {
        observed = Math.abs(fut.basisPct);
        hit = observed >= rule.threshold;
        severity = 'warning';
      }

      if (hit && observed !== null) {
        triggeredRuleIds.add(rule.id);
        const meta = CONDITION_LABELS[rule.condition];
        newlyTriggered.push({
          id: `${rule.id}-${now}`,
          ruleId: rule.id,
          symbol: rule.symbol,
          condition: rule.condition,
          threshold: rule.threshold,
          observedValue: observed,
          message: `${rule.symbol.replace('USDT', '')} ${meta.short} ${formatRuleValue(rule.condition, rule.threshold)} (live: ${formatRuleValue(rule.condition, observed)})${rule.note ? ` · ${rule.note}` : ''}`,
          severity,
          triggeredAt: now,
          acknowledged: false,
        });
      }
    }

    if (newlyTriggered.length > 0) {
      setRules((prev) =>
        prev.map((r) => (triggeredRuleIds.has(r.id) ? { ...r, lastTriggeredAt: now } : r))
      );
      setEvents((prev) => [...newlyTriggered, ...prev].slice(0, MAX_EVENTS));
      if (soundEnabled) playSubtleAlertTone();
    }
  }, [monitoringActive, store.cryptos, store.cryptoMap, futuresMap, soundEnabled]);

  // Derived watchlist pairs (pinned favorites, or top 4 by 24h volume)
  const watchedPairs = useMemo(() => {
    const pinned = store.cryptos.filter((c) => favSet.has(c.symbol));
    if (pinned.length > 0) return pinned.slice(0, 6);
    return store.cryptos.slice(0, 4);
  }, [store.cryptos, favSet]);

  // Order book depth math
  const bookStats = useMemo(() => {
    const asks = (orderBook?.asks ?? []).slice(0, 8);
    const bids = (orderBook?.bids ?? []).slice(0, 8);
    const bestAsk = asks[0]?.price ?? 0;
    const bestBid = bids[0]?.price ?? 0;
    const mid = bestAsk > 0 && bestBid > 0 ? (bestAsk + bestBid) / 2 : 0;
    const spread = bestAsk > 0 && bestBid > 0 ? Math.max(0, bestAsk - bestBid) : 0;
    const spreadBps = mid > 0 ? (spread / mid) * 10_000 : 0;

    let cumAsk = 0;
    const askRows = asks.map((a) => {
      const notional = a.price * a.qty;
      cumAsk += notional;
      return { ...a, notional, cumNotional: cumAsk };
    });

    let cumBid = 0;
    const bidRows = bids.map((b) => {
      const notional = b.price * b.qty;
      cumBid += notional;
      return { ...b, notional, cumNotional: cumBid };
    });

    const maxCum = Math.max(cumAsk, cumBid, 1);
    const totalDepth = cumAsk + cumBid;
    const bidSharePct = totalDepth > 0 ? (cumBid / totalDepth) * 100 : 50;

    return {
      askRows, // best (lowest) ask at row 0 to align with best bid
      bidRows,
      bestAsk,
      bestBid,
      spread,
      spreadBps,
      totalBidUsd: cumBid,
      totalAskUsd: cumAsk,
      bidSharePct,
      maxCum,
    };
  }, [orderBook]);

  // Trade tape + taker buy/sell flow pressure
  const tapeStats = useMemo(() => {
    let buyUsd = 0;
    let sellUsd = 0;
    for (const tr of recentTrades) {
      const usd = tr.quoteQty || tr.price * tr.qty;
      if (tr.side === 'BUY') buyUsd += usd;
      else sellUsd += usd;
    }
    const totalUsd = buyUsd + sellUsd;
    const buyPct = totalUsd > 0 ? (buyUsd / totalUsd) * 100 : 50;
    const filtered = recentTrades.filter((tr) => {
      const usd = tr.quoteQty || tr.price * tr.qty;
      return usd >= minTradeUsd;
    });
    return { buyUsd, sellUsd, buyPct, filtered: filtered.slice(0, 18) };
  }, [recentTrades, minTradeUsd]);

  // Top market movers & extreme funding
  const movers = useMemo(() => {
    const sorted = [...store.cryptos].sort((a, b) => getPairChangePct(b) - getPairChangePct(a));
    const gainers = sorted.slice(0, 4);
    const losers = [...sorted].reverse().slice(0, 4);
    const extremeFunding = [...futuresMetrics]
      .sort((a, b) => Math.abs(b.lastFundingRate) - Math.abs(a.lastFundingRate))
      .slice(0, 4);
    return { gainers, losers, extremeFunding };
  }, [store.cryptos, futuresMetrics]);

  // Fill suggested threshold when symbol/condition changes
  const applySuggestedThreshold = (sym: string, cond: MonitorAlertCondition) => {
    const spot = store.cryptoMap.get(sym);
    if (cond === 'PRICE_ABOVE' && spot) {
      setDraftThreshold((spot.price * 1.02).toFixed(spot.price >= 100 ? 2 : 4));
    } else if (cond === 'PRICE_BELOW' && spot) {
      setDraftThreshold((spot.price * 0.98).toFixed(spot.price >= 100 ? 2 : 4));
    } else if (cond === 'CHANGE_ABS') {
      setDraftThreshold('5');
    } else if (cond === 'FUNDING_ABS') {
      setDraftThreshold('0.03');
    } else if (cond === 'BASIS_ABS') {
      setDraftThreshold('0.15');
    }
  };

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(draftThreshold);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setRuleError('Enter a valid positive threshold number.');
      return;
    }
    setRuleError(null);
    const nextRule: MonitorAlertRule = {
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      symbol: draftSymbol,
      condition: draftCondition,
      threshold: numeric,
      enabled: true,
      note: draftNote.trim().slice(0, 60),
      createdAt: Date.now(),
      lastTriggeredAt: null,
    };
    setRules((prev) => [nextRule, ...prev]);
    setDraftThreshold('');
    setDraftNote('');
  };

  const handleExportAlerts = () => {
    if (events.length === 0) return;
    downloadCsv(
      `binance-monitor-alerts-${formatLocalDateKey(Date.now())}.csv`,
      ['Time (EAT)', 'Symbol', 'Condition', 'Threshold', 'Observed', 'Severity', 'Acknowledged', 'Message'],
      events.map((ev) => [
        formatEatClock(ev.triggeredAt),
        ev.symbol,
        ev.condition,
        ev.threshold,
        ev.observedValue,
        ev.severity,
        ev.acknowledged ? 'YES' : 'NO',
        ev.message,
      ])
    );
  };

  const { displayCurrency, hideBalances } = store;
  const spotWeightPct =
    probe?.spot.usedWeight1m !== null && probe?.spot.usedWeight1m !== undefined
      ? Math.min(100, (probe.spot.usedWeight1m / probe.spot.weightLimit1m) * 100)
      : null;
  const futWeightPct =
    probe?.futures.usedWeight1m !== null && probe?.futures.usedWeight1m !== undefined
      ? Math.min(100, (probe.futures.usedWeight1m / probe.futures.weightLimit1m) * 100)
      : null;

  return (
    <div className="space-y-4">
      {/* Control Strip */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm border font-mono text-[11px] font-semibold uppercase ${
              monitoringActive && probe?.overallHealthy !== false
                ? 'border-[#0ECB81]/35 bg-[#0ECB81]/12 text-[#0ECB81]'
                : !monitoringActive
                  ? 'border-[#F0B90B]/35 bg-[#F0B90B]/12 text-[#F0B90B]'
                  : 'border-[#F6465D]/35 bg-[#F6465D]/12 text-[#F6465D]'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            {monitoringActive ? (probe?.overallHealthy === false ? 'DEGRADED' : 'MONITORING ACTIVE') : 'PAUSED'}
          </span>

          <span className="font-mono text-[11px] text-[#848E9C] tabular-nums">
            Spot RTT:{' '}
            <strong className="text-[#EAECEF]">
              {probe?.spot.latencyMs !== null && probe?.spot.latencyMs !== undefined
                ? `${probe.spot.latencyMs}ms`
                : '—'}
            </strong>
          </span>
          <span className="text-white/[0.15]">|</span>
          <span className="font-mono text-[11px] text-[#848E9C] tabular-nums">
            Futures RTT:{' '}
            <strong className="text-[#EAECEF]">
              {probe?.futures.latencyMs !== null && probe?.futures.latencyMs !== undefined
                ? `${probe.futures.latencyMs}ms`
                : '—'}
            </strong>
          </span>
          <span className="text-white/[0.15] hidden sm:inline">|</span>
          <span className="font-mono text-[11px] text-[#848E9C] tabular-nums hidden sm:inline">
            Feed:{' '}
            <strong className="text-[#38BDF8]">
              {probe?.realtimeStream?.upstreamMessagesPerSec ?? 0} msg/s
            </strong>
          </span>
          {probe?.checkedAt && (
            <>
              <span className="text-white/[0.15] hidden md:inline">|</span>
              <span className="font-mono text-[11px] text-[#6E7785] tabular-nums hidden md:inline">
                Last probe {formatEatClock(probe.checkedAt)} EAT
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Interval selector */}
          <div className="inline-flex rounded-lg border border-white/[0.09] bg-[#080A0F] p-0.5 font-mono text-[11px]">
            {REFRESH_OPTIONS.map((opt) => (
              <button
                key={opt.ms}
                type="button"
                onClick={() => setProbeIntervalMs(opt.ms)}
                className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                  probeIntervalMs === opt.ms
                    ? 'bg-white/[0.12] text-[#F0B90B] font-semibold'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSoundEnabled((v) => !v)}
            title={soundEnabled ? 'Mute alert chime' : 'Enable alert chime'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
              soundEnabled
                ? 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#F0B90B]'
                : 'border-white/[0.09] bg-[#080A0F] text-[#848E9C] hover:text-[#EAECEF]'
            }`}
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{soundEnabled ? 'Chime On' : 'Muted'}</span>
          </button>

          <button
            type="button"
            onClick={() => setMonitoringActive((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/[0.09] bg-[#080A0F] hover:bg-white/[0.05] text-xs font-medium text-[#EAECEF] cursor-pointer"
          >
            {monitoringActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{monitoringActive ? 'Pause' : 'Resume'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void runProbe(true);
              void loadBookAndTrades(selectedSymbol, bookMarket);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#F0B90B]/35 bg-[#F0B90B]/12 hover:bg-[#F0B90B]/20 text-xs font-semibold text-[#F0B90B] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${probeLoading || bookLoading ? 'animate-spin' : ''}`} />
            <span>Probe Now</span>
          </button>
        </div>
      </div>

      {probeError && (
        <div className="rounded-lg border border-[#F6465D]/35 bg-[#F6465D]/10 px-4 py-2.5 text-xs text-[#F6465D] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Binance probe warning: {probeError}</span>
        </div>
      )}

      {/* Row 1: Pinned Multi-Asset Watchlist Strip */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Star className="w-4 h-4 text-[#F0B90B]" />
            <h2 className="text-sm font-semibold text-[#F8FAFC]">
              Watchlist Live Tape
            </h2>
            <span className="font-mono text-[10px] text-[#6E7785] uppercase">
              {store.favorites.length > 0 ? `${watchedPairs.length} pinned` : 'Top 4 active pairs'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onOpenTab('spot')}
            className="text-[11px] font-mono text-[#F0B90B] hover:underline cursor-pointer"
          >
            Manage all {store.cryptos.length} pairs →
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {watchedPairs.map((pair) => {
            const fut = futuresMap.get(pair.symbol);
            const isSelected = pair.symbol === selectedSymbol;
            const changePct = getPairChangePct(pair);
            const isUp = changePct >= 0;
            const rangeSpan = Math.max(pair.high24h - pair.low24h, 1e-9);
            const rangePos = Math.min(100, Math.max(0, ((pair.price - pair.low24h) / rangeSpan) * 100));

            return (
              <div
                key={pair.symbol}
                className={`rounded-lg border p-3 transition-colors font-mono tabular-nums ${
                  isSelected
                    ? 'border-[#F0B90B]/45 bg-[#12161E]'
                    : 'border-white/[0.07] bg-[#080A0F] hover:border-white/[0.15]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectSymbol(pair.symbol)}
                    className="flex items-center gap-1.5 text-left cursor-pointer"
                  >
                    <span className="text-xs font-bold text-[#F8FAFC]">
                      {pair.symbol.replace('USDT', '')}
                      <span className="text-[#6E7785] font-normal">/USDT</span>
                    </span>
                    {isSelected && (
                      <span className="px-1.5 py-0.5 rounded-sm bg-[#F0B90B]/15 text-[9px] text-[#F0B90B] uppercase">
                        Watching
                      </span>
                    )}
                  </button>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`inline-flex items-center text-[11px] font-semibold ${
                        isUp ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }`}
                    >
                      {isUp ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                      {formatPct(changePct)}
                    </span>
                    <button
                      type="button"
                      onClick={() => store.toggleFavorite(pair.symbol)}
                      aria-label={`Toggle ${pair.symbol} watchlist`}
                      className="text-[#6E7785] hover:text-[#F0B90B] cursor-pointer"
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          favSet.has(pair.symbol) ? 'fill-[#F0B90B] text-[#F0B90B]' : ''
                        }`}
                      />
                    </button>
                  </div>
                </div>

                <div className="mt-1.5 flex items-baseline justify-between gap-2">
                  <span className="text-base font-bold text-[#F8FAFC]">
                    ${formatPrice(pair.price)}
                  </span>
                  <span className="text-[10px] text-[#848E9C]">
                    KSh {formatCompactNumber(pair.price * KES_PER_USDT)}
                  </span>
                </div>

                {/* 24h range bar */}
                <div className="mt-2 space-y-1">
                  <div className="h-1 w-full rounded-sm bg-white/[0.06] overflow-hidden">
                    <div
                      className={`h-full rounded-sm ${isUp ? 'bg-[#0ECB81]' : 'bg-[#F6465D]'}`}
                      style={{ width: `${rangePos}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-[#6E7785]">
                    <span>L ${formatPrice(pair.low24h)}</span>
                    <span>H ${formatPrice(pair.high24h)}</span>
                  </div>
                </div>

                <div className="mt-2 pt-2 border-t border-white/[0.06] flex items-center justify-between text-[10px]">
                  <span className="text-[#848E9C]">
                    Fund:{' '}
                    <span
                      className={
                        fut
                          ? fut.lastFundingRate >= 0
                            ? 'text-[#0ECB81]'
                            : 'text-[#F6465D]'
                          : 'text-[#6E7785]'
                      }
                    >
                      {fut ? `${(fut.lastFundingRate * 100 >= 0 ? '+' : '')}${(fut.lastFundingRate * 100).toFixed(4)}%` : '—'}
                    </span>
                  </span>
                  <div className="flex items-center gap-2 font-sans">
                    <button
                      type="button"
                      onClick={() => onSelectSymbol(pair.symbol)}
                      className="text-[#38BDF8] hover:underline cursor-pointer"
                    >
                      Depth
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenTab('chart', pair.symbol)}
                      className="text-[#F0B90B] hover:underline cursor-pointer"
                    >
                      Chart
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Row 2: Live Order Book Depth & Whale Trade Tape */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Order Book Liquidity Monitor */}
        <div className="xl:col-span-6 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#38BDF8]" />
              <h2 className="text-sm font-semibold text-[#F8FAFC]">
                Live Order Book &amp; Spread
              </h2>
              <span
                className={`px-1.5 py-0.5 rounded-sm border font-mono text-[9px] uppercase ${
                  bookStreamLive
                    ? 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#0ECB81]'
                    : 'border-white/[0.1] bg-white/[0.04] text-[#848E9C]'
                }`}
              >
                {bookStreamLive ? 'SSE LIVE' : 'REST SNAPSHOT'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={selectedSymbol}
                onChange={(e) => onSelectSymbol(e.target.value)}
                aria-label="Order book symbol"
                className="rounded-md border border-white/[0.1] bg-[#080A0F] px-2 py-1 font-mono text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
              >
                {store.cryptos.map((c) => (
                  <option key={c.symbol} value={c.symbol}>
                    {c.symbol}
                  </option>
                ))}
              </select>

              <div className="inline-flex rounded-md border border-white/[0.09] bg-[#080A0F] p-0.5 font-mono text-[10px]">
                {(['SPOT', 'FUTURES'] as BinanceMarket[]).map((mkt) => (
                  <button
                    key={mkt}
                    type="button"
                    onClick={() => setBookMarket(mkt)}
                    className={`px-2 py-0.5 rounded-sm cursor-pointer transition-colors ${
                      bookMarket === mkt
                        ? 'bg-white/[0.12] text-[#F0B90B] font-semibold'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {mkt}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Bid/Ask Imbalance Bar */}
          <div className="space-y-1.5 font-mono tabular-nums">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#0ECB81]">
                Bids {bookStats.bidSharePct.toFixed(1)}% (${formatCompactNumber(bookStats.totalBidUsd)})
              </span>
              <span className="text-[#848E9C]">
                Spread: ${formatPrice(bookStats.spread)} ({bookStats.spreadBps.toFixed(2)} bps)
              </span>
              <span className="text-[#F6465D]">
                Asks {(100 - bookStats.bidSharePct).toFixed(1)}% (${formatCompactNumber(bookStats.totalAskUsd)})
              </span>
            </div>
            <div className="h-2 w-full rounded-sm bg-[#F6465D]/40 overflow-hidden flex">
              <div
                className="h-full bg-[#0ECB81]"
                style={{ width: `${bookStats.bidSharePct}%` }}
              />
            </div>
          </div>

          {/* Ladder Table */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 font-mono text-[11px] tabular-nums">
            {/* Bids */}
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] overflow-hidden">
              <div className="grid grid-cols-3 px-2.5 py-1.5 border-b border-white/[0.06] text-[10px] text-[#6E7785] uppercase">
                <span>Bid Price</span>
                <span className="text-right">Qty</span>
                <span className="text-right">Total $</span>
              </div>
              {bookStats.bidRows.length === 0 ? (
                <div className="px-3 py-6 text-center text-[#6E7785]">Loading live bids…</div>
              ) : (
                bookStats.bidRows.map((b, i) => (
                  <div
                    key={`bid-${i}-${b.price}`}
                    className="relative grid grid-cols-3 px-2.5 py-1 border-b border-white/[0.03] last:border-b-0"
                  >
                    <div
                      className="absolute inset-y-0 right-0 bg-[#0ECB81]/12 pointer-events-none"
                      style={{ width: `${Math.min(100, (b.cumNotional / bookStats.maxCum) * 100)}%` }}
                    />
                    <span className="relative text-[#0ECB81] font-medium">${formatPrice(b.price)}</span>
                    <span className="relative text-right text-[#EAECEF]">{b.qty.toFixed(4)}</span>
                    <span className="relative text-right text-[#848E9C]">${formatCompactNumber(b.notional)}</span>
                  </div>
                ))
              )}
            </div>

            {/* Asks */}
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] overflow-hidden">
              <div className="grid grid-cols-3 px-2.5 py-1.5 border-b border-white/[0.06] text-[10px] text-[#6E7785] uppercase">
                <span>Ask Price</span>
                <span className="text-right">Qty</span>
                <span className="text-right">Total $</span>
              </div>
              {bookStats.askRows.length === 0 ? (
                <div className="px-3 py-6 text-center text-[#6E7785]">Loading live asks…</div>
              ) : (
                bookStats.askRows.map((a, i) => (
                  <div
                    key={`ask-${i}-${a.price}`}
                    className="relative grid grid-cols-3 px-2.5 py-1 border-b border-white/[0.03] last:border-b-0"
                  >
                    <div
                      className="absolute inset-y-0 left-0 bg-[#F6465D]/12 pointer-events-none"
                      style={{ width: `${Math.min(100, (a.cumNotional / bookStats.maxCum) * 100)}%` }}
                    />
                    <span className="relative text-[#F6465D] font-medium">${formatPrice(a.price)}</span>
                    <span className="relative text-right text-[#EAECEF]">{a.qty.toFixed(4)}</span>
                    <span className="relative text-right text-[#848E9C]">${formatCompactNumber(a.notional)}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono text-[#6E7785]">
            <span>
              {selectedSymbol} · {bookMarket} Top 8 Levels
            </span>
            <span>Updated: {bookUpdatedAt ? `${formatEatClock(bookUpdatedAt)} EAT` : '—'}</span>
          </div>
        </div>

        {/* Live Trade Tape & Large Print (Whale) Filter */}
        <div className="xl:col-span-6 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#F0B90B]" />
              <h2 className="text-sm font-semibold text-[#F8FAFC]">
                Live Trade Tape &amp; Whale Prints
              </h2>
            </div>
            <div className="inline-flex rounded-md border border-white/[0.09] bg-[#080A0F] p-0.5 font-mono text-[10px]">
              {WHALE_FILTERS.map((f) => (
                <button
                  key={f.minUsd}
                  type="button"
                  onClick={() => setMinTradeUsd(f.minUsd)}
                  className={`px-2 py-0.5 rounded-sm cursor-pointer transition-colors ${
                    minTradeUsd === f.minUsd
                      ? 'bg-[#F0B90B]/20 text-[#F0B90B] font-semibold'
                      : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Taker Buy vs Sell Flow */}
          <div className="space-y-1.5 font-mono tabular-nums">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#0ECB81]">
                Taker Buy {tapeStats.buyPct.toFixed(1)}% (${formatCompactNumber(tapeStats.buyUsd)})
              </span>
              <span className="text-[#6E7785]">Last {recentTrades.length} fills</span>
              <span className="text-[#F6465D]">
                Taker Sell {(100 - tapeStats.buyPct).toFixed(1)}% (${formatCompactNumber(tapeStats.sellUsd)})
              </span>
            </div>
            <div className="h-2 w-full rounded-sm bg-[#F6465D]/40 overflow-hidden flex">
              <div
                className="h-full bg-[#0ECB81]"
                style={{ width: `${tapeStats.buyPct}%` }}
              />
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] overflow-hidden">
            <div className="grid grid-cols-5 px-2.5 py-1.5 border-b border-white/[0.06] font-mono text-[10px] text-[#6E7785] uppercase">
              <span>Time (EAT)</span>
              <span>Side</span>
              <span className="text-right">Price</span>
              <span className="text-right">Qty</span>
              <span className="text-right">Value $</span>
            </div>
            <div className="max-h-[214px] overflow-y-auto divide-y divide-white/[0.03] font-mono text-[11px] tabular-nums">
              {tapeStats.filtered.length === 0 ? (
                <div className="px-3 py-8 text-center text-[#6E7785]">
                  {recentTrades.length === 0
                    ? 'Waiting for live fills…'
                    : `No recent trades ≥ $${formatCompactNumber(minTradeUsd)} in current buffer.`}
                </div>
              ) : (
                tapeStats.filtered.map((tr) => {
                  const usd = tr.quoteQty || tr.price * tr.qty;
                  const isWhale = usd >= 25_000;
                  return (
                    <div
                      key={`${tr.id}-${tr.time}`}
                      className={`grid grid-cols-5 px-2.5 py-1 items-center ${
                        isWhale ? 'bg-[#F0B90B]/[0.07]' : ''
                      }`}
                    >
                      <span className="text-[#848E9C]">{formatEatClock(tr.time)}</span>
                      <span>
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded-sm text-[9px] font-semibold ${
                            tr.side === 'BUY'
                              ? 'bg-[#0ECB81]/15 text-[#0ECB81]'
                              : 'bg-[#F6465D]/15 text-[#F6465D]'
                          }`}
                        >
                          {tr.side}
                        </span>
                      </span>
                      <span
                        className={`text-right font-medium ${
                          tr.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        ${formatPrice(tr.price)}
                      </span>
                      <span className="text-right text-[#EAECEF]">{tr.qty.toFixed(4)}</span>
                      <span
                        className={`text-right ${
                          isWhale ? 'text-[#F0B90B] font-bold' : 'text-[#9DA7B5]'
                        }`}
                      >
                        ${formatCompactNumber(usd)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono text-[#6E7785]">
            <span>Amber highlight indicates fills ≥ $25,000 USDT</span>
            <button
              type="button"
              onClick={() => onJumpToModule('terminal', selectedSymbol)}
              className="text-[#F0B90B] hover:underline font-sans cursor-pointer"
            >
              Open {selectedSymbol} Terminal →
            </button>
          </div>
        </div>
      </div>

      {/* Row 3: Live Price / Funding / Basis Alert Rules & Triggered Feed */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Alert Rules Builder & Active Rules */}
        <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#F0B90B]" />
              <h2 className="text-sm font-semibold text-[#F8FAFC]">
                Live Monitoring Alert Rules
              </h2>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-sm bg-white/[0.05] text-[#9DA7B5]">
                {rules.filter((r) => r.enabled).length} armed / {rules.length} total
              </span>
            </div>
            <span className="text-[11px] text-[#6E7785]">
              Evaluated on every live tick (60s cooldown)
            </span>
          </div>

          {/* Add Rule Form */}
          <form onSubmit={handleAddRule} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <select
              value={draftSymbol}
              onChange={(e) => {
                setDraftSymbol(e.target.value);
                if (!draftThreshold) applySuggestedThreshold(e.target.value, draftCondition);
              }}
              aria-label="Alert rule symbol"
              className="sm:col-span-3 rounded-lg border border-white/[0.1] bg-[#080A0F] px-2.5 py-2 font-mono text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
            >
              {store.cryptos.map((c) => (
                <option key={c.symbol} value={c.symbol}>
                  {c.symbol}
                </option>
              ))}
            </select>

            <select
              value={draftCondition}
              onChange={(e) => {
                const cond = e.target.value as MonitorAlertCondition;
                setDraftCondition(cond);
                applySuggestedThreshold(draftSymbol, cond);
              }}
              aria-label="Alert condition"
              className="sm:col-span-3 rounded-lg border border-white/[0.1] bg-[#080A0F] px-2.5 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
            >
              {(Object.keys(CONDITION_LABELS) as MonitorAlertCondition[]).map((k) => (
                <option key={k} value={k}>
                  {CONDITION_LABELS[k].label}
                </option>
              ))}
            </select>

            <div className="sm:col-span-2 relative">
              <input
                type="number"
                step="any"
                min="0"
                value={draftThreshold}
                onChange={(e) => setDraftThreshold(e.target.value)}
                placeholder={CONDITION_LABELS[draftCondition].unit}
                aria-label="Alert threshold"
                className="w-full rounded-lg border border-white/[0.1] bg-[#080A0F] px-2.5 py-2 font-mono text-xs text-[#F8FAFC] placeholder:text-[#6E7785] focus:outline-none focus:border-[#F0B90B]/60"
              />
            </div>

            <input
              type="text"
              value={draftNote}
              onChange={(e) => setDraftNote(e.target.value)}
              placeholder="Optional note"
              maxLength={60}
              aria-label="Alert note"
              className="sm:col-span-2 rounded-lg border border-white/[0.1] bg-[#080A0F] px-2.5 py-2 text-xs text-[#F8FAFC] placeholder:text-[#6E7785] focus:outline-none focus:border-[#F0B90B]/60"
            />

            <button
              type="submit"
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-[#F0B90B] hover:bg-[#F0B90B]/90 text-[#06070A] font-semibold text-xs px-3 py-2 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </form>

          {ruleError && (
            <div className="text-[11px] text-[#F6465D]">{ruleError}</div>
          )}

          {/* Rules List */}
          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] divide-y divide-white/[0.04] max-h-[220px] overflow-y-auto">
            {rules.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-[#6E7785]">
                No alert rules configured. Add a price, move %, funding, or basis rule above.
              </div>
            ) : (
              rules.map((r) => {
                const spot = store.cryptoMap.get(r.symbol);
                const fut = futuresMap.get(r.symbol);
                let liveDisplay = '—';
                if (r.condition === 'PRICE_ABOVE' || r.condition === 'PRICE_BELOW') {
                  liveDisplay = spot ? `$${formatPrice(spot.price)}` : '—';
                } else if (r.condition === 'CHANGE_ABS') {
                  liveDisplay = spot ? `${Math.abs(getPairChangePct(spot)).toFixed(2)}%` : '—';
                } else if (r.condition === 'FUNDING_ABS') {
                  liveDisplay = fut ? `${Math.abs(fut.lastFundingRate * 100).toFixed(4)}%` : '—';
                } else if (r.condition === 'BASIS_ABS') {
                  liveDisplay = fut ? `${Math.abs(fut.basisPct).toFixed(2)}%` : '—';
                }

                return (
                  <div
                    key={r.id}
                    className={`px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                      r.enabled ? '' : 'opacity-55'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-mono font-bold text-[#F8FAFC]">
                        {r.symbol.replace('USDT', '')}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-sm bg-white/[0.06] font-mono text-[10px] text-[#EAECEF]">
                        {CONDITION_LABELS[r.condition].short} {formatRuleValue(r.condition, r.threshold)}
                      </span>
                      <span className="font-mono text-[11px] text-[#848E9C] tabular-nums">
                        now {liveDisplay}
                      </span>
                      {r.note && (
                        <span className="text-[11px] text-[#6E7785] truncate max-w-[160px]">
                          · {r.note}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {r.lastTriggeredAt && (
                        <span className="font-mono text-[10px] text-[#F0B90B]">
                          Hit {formatEatClock(r.lastTriggeredAt)}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setRules((prev) =>
                            prev.map((item) =>
                              item.id === r.id
                                ? { ...item, enabled: !item.enabled, lastTriggeredAt: null }
                                : item
                            )
                          )
                        }
                        aria-label={r.enabled ? 'Disable rule' : 'Enable rule'}
                        className={`p-1 rounded-md border cursor-pointer ${
                          r.enabled
                            ? 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#0ECB81]'
                            : 'border-white/[0.08] bg-white/[0.03] text-[#6E7785]'
                        }`}
                      >
                        {r.enabled ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRules((prev) => prev.filter((item) => item.id !== r.id))}
                        aria-label="Delete alert rule"
                        className="p-1 rounded-md border border-white/[0.08] bg-white/[0.03] text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Triggered Alerts Feed */}
        <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#F6465D]" />
              <h2 className="text-sm font-semibold text-[#F8FAFC]">
                Triggered Alerts
              </h2>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-sm bg-[#F6465D]/20 border border-[#F6465D]/40 font-mono text-[10px] font-semibold text-[#F6465D]">
                  {unreadCount} new
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setEvents((prev) => prev.map((ev) => ({ ...ev, acknowledged: true })))
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/[0.09] bg-[#080A0F] hover:bg-white/[0.05] text-[10px] font-mono text-[#0ECB81] cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  <span>Ack All</span>
                </button>
              )}
              {events.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleExportAlerts}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/[0.09] bg-[#080A0F] hover:bg-white/[0.05] text-[10px] font-mono text-[#EAECEF] cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEvents([])}
                    className="px-2 py-1 rounded-md border border-white/[0.09] bg-[#080A0F] hover:text-[#F6465D] text-[10px] font-mono text-[#848E9C] cursor-pointer"
                  >
                    Clear
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] divide-y divide-white/[0.04] max-h-[268px] overflow-y-auto">
            {events.length === 0 ? (
              <div className="px-4 py-10 text-center space-y-1">
                <CheckCircle2 className="w-5 h-5 text-[#0ECB81] mx-auto" />
                <p className="text-xs text-[#9DA7B5]">No triggered alerts yet.</p>
                <p className="text-[11px] text-[#6E7785]">
                  Armed rules will appear here automatically in E.A.T when crossed.
                </p>
              </div>
            ) : (
              events.map((ev) => (
                <div
                  key={ev.id}
                  className={`px-3 py-2 flex items-start justify-between gap-2 text-xs ${
                    ev.acknowledged ? 'opacity-60' : 'bg-[#F0B90B]/[0.04]'
                  }`}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 font-mono text-[10px]">
                      <span
                        className={`px-1.5 py-0.5 rounded-sm uppercase font-semibold ${
                          ev.severity === 'critical'
                            ? 'bg-[#F6465D]/15 text-[#F6465D]'
                            : 'bg-[#F0B90B]/15 text-[#F0B90B]'
                        }`}
                      >
                        {ev.severity}
                      </span>
                      <span className="text-[#848E9C] tabular-nums">
                        {formatEatClock(ev.triggeredAt)} EAT
                      </span>
                    </div>
                    <p className="text-[11px] text-[#EAECEF] leading-snug break-words">
                      {ev.message}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenTab('chart', ev.symbol)}
                      title="Open chart"
                      className="p-1 rounded-sm text-[#848E9C] hover:text-[#F0B90B] cursor-pointer"
                    >
                      <CandlestickChart className="w-3.5 h-3.5" />
                    </button>
                    {!ev.acknowledged && (
                      <button
                        type="button"
                        onClick={() =>
                          setEvents((prev) =>
                            prev.map((item) =>
                              item.id === ev.id ? { ...item, acknowledged: true } : item
                            )
                          )
                        }
                        title="Acknowledge alert"
                        className="p-1 rounded-sm text-[#848E9C] hover:text-[#0ECB81] cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Row 4: Market Movers Scanner + Exchange Latency & Connectivity Monitor */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Market Movers & Funding Extremes */}
        <div className="xl:col-span-6 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-[#F0B90B]" />
              <h2 className="text-sm font-semibold text-[#F8FAFC]">
                Market Movers &amp; Funding Radar
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onOpenTab('funding')}
              className="text-[11px] font-mono text-[#38BDF8] hover:underline cursor-pointer"
            >
              Full Funding Matrix →
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono text-[11px] tabular-nums">
            {/* Gainers */}
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-2.5 space-y-1.5">
              <div className="flex items-center gap-1 font-sans text-[11px] font-semibold text-[#0ECB81]">
                <TrendingUp className="w-3.5 h-3.5" />
                <span>Top Gainers</span>
              </div>
              {movers.gainers.map((c) => (
                <button
                  key={`g-${c.symbol}`}
                  type="button"
                  onClick={() => onSelectSymbol(c.symbol)}
                  className="w-full flex items-center justify-between py-1 px-1.5 rounded-sm hover:bg-white/[0.04] cursor-pointer text-left"
                >
                  <span className="text-[#EAECEF] font-semibold">{c.symbol.replace('USDT', '')}</span>
                  <span className="text-[#0ECB81]">{formatPct(getPairChangePct(c))}</span>
                </button>
              ))}
            </div>

            {/* Losers */}
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-2.5 space-y-1.5">
              <div className="flex items-center gap-1 font-sans text-[11px] font-semibold text-[#F6465D]">
                <TrendingDown className="w-3.5 h-3.5" />
                <span>Top Losers</span>
              </div>
              {movers.losers.map((c) => (
                <button
                  key={`l-${c.symbol}`}
                  type="button"
                  onClick={() => onSelectSymbol(c.symbol)}
                  className="w-full flex items-center justify-between py-1 px-1.5 rounded-sm hover:bg-white/[0.04] cursor-pointer text-left"
                >
                  <span className="text-[#EAECEF] font-semibold">{c.symbol.replace('USDT', '')}</span>
                  <span className="text-[#F6465D]">{formatPct(getPairChangePct(c))}</span>
                </button>
              ))}
            </div>

            {/* Extreme Funding */}
            <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-2.5 space-y-1.5">
              <div className="flex items-center gap-1 font-sans text-[11px] font-semibold text-[#F0B90B]">
                <Flame className="w-3.5 h-3.5" />
                <span>|Funding| Leaders</span>
              </div>
              {movers.extremeFunding.length === 0 ? (
                <div className="py-4 text-center text-[#6E7785] font-sans text-[10px]">
                  Loading…
                </div>
              ) : (
                movers.extremeFunding.map((f) => {
                  const pct = f.lastFundingRate * 100;
                  return (
                    <button
                      key={`f-${f.symbol}`}
                      type="button"
                      onClick={() => onOpenTab('funding', f.symbol)}
                      className="w-full flex items-center justify-between py-1 px-1.5 rounded-sm hover:bg-white/[0.04] cursor-pointer text-left"
                    >
                      <span className="text-[#EAECEF] font-semibold">{f.symbol.replace('USDT', '')}</span>
                      <span className={pct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                        {pct >= 0 ? '+' : ''}
                        {pct.toFixed(4)}%
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Live Exchange Connectivity & RTT Latency History */}
        <div className="xl:col-span-6 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gauge className="w-4 h-4 text-[#38BDF8]" />
              <h2 className="text-sm font-semibold text-[#F8FAFC]">
                Exchange Latency &amp; Stream Health
              </h2>
            </div>
            <div className="flex items-center gap-2 font-mono text-[10px]">
              <span
                className={`px-1.5 py-0.5 rounded-sm border ${
                  probe?.realtimeStream?.spotWsConnected
                    ? 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#0ECB81]'
                    : 'border-white/[0.1] bg-white/[0.04] text-[#848E9C]'
                }`}
              >
                SPOT WS: {probe?.realtimeStream?.spotWsConnected ? 'OK' : 'OFF'}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded-sm border ${
                  probe?.realtimeStream?.futuresWsConnected
                    ? 'border-[#38BDF8]/35 bg-[#38BDF8]/10 text-[#38BDF8]'
                    : 'border-white/[0.1] bg-white/[0.04] text-[#848E9C]'
                }`}
              >
                FUT WS: {probe?.realtimeStream?.futuresWsConnected ? 'OK' : 'OFF'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums text-xs">
            <div className="rounded-md border border-white/[0.06] bg-[#080A0F] px-2.5 py-2">
              <div className="font-sans text-[10px] text-[#6E7785]">Spot Drift</div>
              <div className="mt-0.5 font-semibold text-[#EAECEF]">
                {probe?.spot.clockDriftMs !== null && probe?.spot.clockDriftMs !== undefined
                  ? `${probe.spot.clockDriftMs >= 0 ? '+' : ''}${probe.spot.clockDriftMs}ms`
                  : '—'}
              </div>
            </div>
            <div className="rounded-md border border-white/[0.06] bg-[#080A0F] px-2.5 py-2">
              <div className="font-sans text-[10px] text-[#6E7785]">Futures Drift</div>
              <div className="mt-0.5 font-semibold text-[#EAECEF]">
                {probe?.futures.clockDriftMs !== null && probe?.futures.clockDriftMs !== undefined
                  ? `${probe.futures.clockDriftMs >= 0 ? '+' : ''}${probe.futures.clockDriftMs}ms`
                  : '—'}
              </div>
            </div>
            <div className="rounded-md border border-white/[0.06] bg-[#080A0F] px-2.5 py-2">
              <div className="font-sans text-[10px] text-[#6E7785]">Spot 1m Weight</div>
              <div className="mt-0.5 font-semibold text-[#0ECB81]">
                {probe?.spot.usedWeight1m !== null && probe?.spot.usedWeight1m !== undefined
                  ? `${probe.spot.usedWeight1m}/${probe.spot.weightLimit1m}`
                  : 'n/a'}
              </div>
              {spotWeightPct !== null && (
                <div className="mt-1 h-1 w-full rounded-sm bg-white/[0.06] overflow-hidden">
                  <div className="h-full bg-[#0ECB81]" style={{ width: `${spotWeightPct}%` }} />
                </div>
              )}
            </div>
            <div className="rounded-md border border-white/[0.06] bg-[#080A0F] px-2.5 py-2">
              <div className="font-sans text-[10px] text-[#6E7785]">Futures 1m Weight</div>
              <div className="mt-0.5 font-semibold text-[#38BDF8]">
                {probe?.futures.usedWeight1m !== null && probe?.futures.usedWeight1m !== undefined
                  ? `${probe.futures.usedWeight1m}/${probe.futures.weightLimit1m}`
                  : 'n/a'}
              </div>
              {futWeightPct !== null && (
                <div className="mt-1 h-1 w-full rounded-sm bg-white/[0.06] overflow-hidden">
                  <div className="h-full bg-[#38BDF8]" style={{ width: `${futWeightPct}%` }} />
                </div>
              )}
            </div>
          </div>

          <div className="h-[116px] w-full rounded-lg border border-white/[0.06] bg-[#080A0F] px-2 pt-2">
            {latencyHistory.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#6E7785] gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                <span>Measuring live Binance RTT…</span>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={latencyHistory} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="timeLabel"
                    tick={{ fill: '#6E7785', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    tick={{ fill: '#6E7785', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    unit="ms"
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0B0E13',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '6px',
                      fontSize: '11px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="spotMs"
                    name="Spot RTT (ms)"
                    stroke="#0ECB81"
                    fill="#0ECB81"
                    fillOpacity={0.12}
                    strokeWidth={1.75}
                    isAnimationActive={false}
                    connectNulls
                  />
                  <Area
                    type="monotone"
                    dataKey="futuresMs"
                    name="Futures RTT (ms)"
                    stroke="#38BDF8"
                    fill="#38BDF8"
                    fillOpacity={0.1}
                    strokeWidth={1.75}
                    isAnimationActive={false}
                    connectNulls
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Row 5: Read-Only Account Balance Snapshot Strip */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-4 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-2 rounded-lg border border-white/[0.08] bg-[#080A0F] text-[#F0B90B]">
            {isUnlocked ? <ShieldCheck className="w-4 h-4 text-[#0ECB81]" /> : <Lock className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#F8FAFC]">
                Read-Only Account Monitor
              </span>
              <span className="px-1.5 py-0.5 rounded-sm border border-[#0ECB81]/30 bg-[#0ECB81]/10 font-mono text-[9px] text-[#0ECB81] uppercase">
                GET-Only Enforced
              </span>
              {roBalance?.permissionAudit?.assessment && (
                <span className="px-1.5 py-0.5 rounded-sm border border-white/[0.1] bg-white/[0.04] font-mono text-[9px] text-[#EAECEF]">
                  {roBalance.permissionAudit.assessment.replace(/_/g, ' ')}
                </span>
              )}
            </div>
            {isUnlocked && roBalance ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
                <span className="text-[#848E9C]">
                  Equity:{' '}
                  <strong className="text-[#F8FAFC]">
                    {hideBalances
                      ? '••••••'
                      : formatMoney(roBalance.totals.totalAccountEquityUsdt, displayCurrency)}
                  </strong>
                </span>
                <span className="text-[#848E9C]">
                  Spot Free:{' '}
                  <strong className="text-[#0ECB81]">
                    {hideBalances
                      ? '••••'
                      : formatMoney(roBalance.totals.spotUsdtFree, displayCurrency)}
                  </strong>
                </span>
                <span className="text-[#848E9C]">
                  Fut uPnL:{' '}
                  <strong
                    className={
                      roBalance.totals.futuresUnrealizedPnlUsdt >= 0
                        ? 'text-[#0ECB81]'
                        : 'text-[#F6465D]'
                    }
                  >
                    {hideBalances
                      ? '••••'
                      : `${roBalance.totals.futuresUnrealizedPnlUsdt >= 0 ? '+' : ''}${formatMoney(roBalance.totals.futuresUnrealizedPnlUsdt, displayCurrency)}`}
                  </strong>
                </span>
                <span className="text-[#848E9C]">
                  Open Positions: <strong className="text-[#EAECEF]">{roBalance.totals.openPositionsCount}</strong>
                </span>
              </div>
            ) : (
              <p className="text-[11px] text-[#848E9C] mt-0.5">
                {probe?.keysConfigured
                  ? 'Server API keys detected. Unlock operator session in Read-Only Balances to inspect live wallet equity and permission audit.'
                  : 'Configure Binance read-only API keys in server environment variables to monitor live wallet balances.'}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenTab('balances')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#080A0F] hover:bg-white/[0.06] text-xs font-medium text-[#EAECEF] cursor-pointer shrink-0"
        >
          <Wallet className="w-3.5 h-3.5 text-[#F0B90B]" />
          <span>{isUnlocked ? 'Open Full Balance Audit' : 'Unlock Read-Only Balances'}</span>
        </button>
      </div>
    </div>
  );
};
