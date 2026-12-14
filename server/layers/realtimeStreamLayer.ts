import type { Request, Response } from 'express';
import {
  DEFAULT_ALLOWED_SYMBOLS,
  type BinanceEnv,
  type BinanceMarket,
  type LiveKlineItem,
  type LiveRecentTrade,
} from '../binanceService.ts';

// Strictly hardcoded allowlist of official Binance WebSocket endpoints (prevents SSRF).
const BINANCE_WS_HOSTS = {
  spot: {
    demo: 'wss://demo-stream.binance.com/stream',
    testnet: 'wss://stream.testnet.binance.vision/stream',
    mainnet: 'wss://stream.binance.com:9443/stream',
  },
  futures: {
    demo: 'wss://demo-fstream.binance.com/stream',
    testnet: 'wss://fstream.binancefuture.com/stream',
    mainnet: 'wss://fstream.binance.com/stream',
  },
} as const;

const SYMBOL_REGEX = /^[A-Z0-9]{4,16}$/;
const VALID_STREAM_INTERVALS = new Set([
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '12h',
  '1d',
]);

const FLUSH_INTERVAL_MS = 250; // 4 Hz sub-second relay
const HEARTBEAT_INTERVAL_MS = 15_000;
const SYMBOL_IDLE_CLOSE_MS = 10_000;
const MAX_MARKET_SSE_CLIENTS = 64;
const MAX_SYMBOL_CHANNELS = 12;
const MAX_CLIENTS_PER_SYMBOL = 32;
const MAX_RECENT_TRADES = 24;
const BACKOFF_STEPS_MS = [1_000, 2_000, 4_000, 8_000, 10_000];

export interface StreamMarketTicker {
  symbol: string;
  price: number;
  bidPrice?: number;
  askPrice?: number;
  open24h?: number;
  high24h?: number;
  low24h?: number;
  volume24h?: number;
  priceChangePct?: number;
  markPrice?: number;
  indexPrice?: number;
  fundingRate?: number;
  nextFundingTime?: number;
  updatedAt: number;
}

export interface StreamOrderBook {
  bids: Array<{ price: number; qty: number }>;
  asks: Array<{ price: number; qty: number }>;
  bestBid: number;
  bestAsk: number;
  spread: number;
  spreadPct: number;
  bidVolume: number;
  askVolume: number;
  imbalancePct: number;
}

export interface StreamKline extends LiveKlineItem {
  isClosed: boolean;
}

export interface RealtimeStreamStats {
  env: BinanceEnv;
  flushIntervalMs: number;
  spotWsConnected: boolean;
  futuresWsConnected: boolean;
  trackedSymbols: number;
  marketClients: number;
  symbolChannels: number;
  symbolClients: number;
  upstreamMessagesPerSec: number;
  lastTickAt: number | null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseBookLevels(raw: unknown, limit = 10): Array<{ price: number; qty: number }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ price: number; qty: number }> = [];
  for (let i = 0; i < raw.length && out.length < limit; i++) {
    const entry = raw[i];
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const price = toFiniteNumber(entry[0]);
    const qty = toFiniteNumber(entry[1]);
    if (price !== null && price > 0 && qty !== null && qty >= 0) {
      if (qty > 0) out.push({ price, qty });
    }
  }
  return out;
}

function buildStreamBook(
  bidsRaw: unknown,
  asksRaw: unknown
): StreamOrderBook | null {
  const bids = parseBookLevels(bidsRaw, 10);
  const asks = parseBookLevels(asksRaw, 10);
  if (bids.length === 0 || asks.length === 0) return null;

  bids.sort((a, b) => b.price - a.price);
  asks.sort((a, b) => a.price - b.price);

  const bestBid = bids[0].price;
  const bestAsk = asks[0].price;
  const spread = Math.max(0, bestAsk - bestBid);
  const mid = (bestBid + bestAsk) / 2;
  const spreadPct = mid > 0 ? (spread / mid) * 100 : 0;

  let bidVolume = 0;
  let askVolume = 0;
  for (const b of bids) bidVolume += b.qty;
  for (const a of asks) askVolume += a.qty;
  const totalVol = bidVolume + askVolume;
  const imbalancePct = totalVol > 0 ? ((bidVolume - askVolume) / totalVol) * 100 : 0;

  return {
    bids,
    asks,
    bestBid,
    bestAsk,
    spread,
    spreadPct,
    bidVolume,
    askVolume,
    imbalancePct,
  };
}

function applySseHeaders(req: Request, res: Response): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  req.socket?.setNoDelay?.(true);
  req.socket?.setTimeout?.(0);
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }
}

function safeSseWrite(res: Response, chunk: string): boolean {
  if (res.writableEnded || res.destroyed) return false;
  try {
    res.write(chunk);
    return true;
  } catch {
    return false;
  }
}

function closeSocketQuietly(ws: WebSocket | null): void {
  if (!ws) return;
  try {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }
  } catch {
    // ignore socket teardown error
  }
}

// ============================================================
// Global 16-Pair Markets Sub-Second Hub (Spot + Futures WS)
// ============================================================

const allowedSymbolSet = new Set(DEFAULT_ALLOWED_SYMBOLS);
let currentEnv: BinanceEnv = 'demo';
let hubGeneration = 0;
let spotWs: WebSocket | null = null;
let futuresWs: WebSocket | null = null;
let spotWsConnected = false;
let futuresWsConnected = false;
let spotReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let futuresReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let spotReconnectAttempt = 0;
let futuresReconnectAttempt = 0;
let marketFlushTimer: ReturnType<typeof setInterval> | null = null;
let marketHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
let lastGlobalTickAt: number | null = null;

// Rolling 1-second upstream message counter (two 1s buckets)
let currentSecBucket = 0;
let currentSecCount = 0;
let prevSecBucket = 0;
let prevSecCount = 0;

function bumpUpstreamMessageCounter(now: number): void {
  const sec = Math.floor(now / 1000);
  if (sec === currentSecBucket) {
    currentSecCount += 1;
  } else {
    prevSecBucket = currentSecBucket;
    prevSecCount = currentSecCount;
    currentSecBucket = sec;
    currentSecCount = 1;
  }
}

function getUpstreamMessagesPerSec(): number {
  const sec = Math.floor(Date.now() / 1000);
  if (currentSecBucket === sec) {
    return prevSecBucket === sec - 1 ? Math.max(currentSecCount, prevSecCount) : currentSecCount;
  }
  if (currentSecBucket === sec - 1) {
    return currentSecCount;
  }
  return 0;
}

const marketTickers = new Map<string, StreamMarketTicker>();
const dirtyMarketSymbols = new Set<string>();
const marketClients = new Set<Response>();

export type StreamTickListener = (ticker: StreamMarketTicker) => void;
const tickListeners = new Set<StreamTickListener>();

export function registerRealtimeTickHook(listener: StreamTickListener): () => void {
  tickListeners.add(listener);
  return () => {
    tickListeners.delete(listener);
  };
}

function upsertTicker(symbol: string, patch: Partial<StreamMarketTicker>, now: number): void {
  if (!allowedSymbolSet.has(symbol)) return;
  const existing = marketTickers.get(symbol);
  const price = patch.price ?? existing?.price;
  if (price === undefined || !Number.isFinite(price) || price <= 0) return;

  const merged: StreamMarketTicker = {
    ...(existing ?? { symbol, price, updatedAt: now }),
    ...patch,
    symbol,
    price,
    updatedAt: now,
  };
  if (
    merged.open24h !== undefined &&
    merged.open24h > 0 &&
    patch.priceChangePct === undefined
  ) {
    merged.priceChangePct = ((merged.price - merged.open24h) / merged.open24h) * 100;
  }
  marketTickers.set(symbol, merged);
  dirtyMarketSymbols.add(symbol);
  lastGlobalTickAt = now;
  for (const listener of tickListeners) {
    try {
      listener(merged);
    } catch {
      // keep WS ingest non-blocking
    }
  }
}

function handleSpotMarketMessage(raw: string): void {
  let parsed: { stream?: string; data?: Record<string, unknown> };
  try {
    parsed = JSON.parse(raw) as { stream?: string; data?: Record<string, unknown> };
  } catch {
    return;
  }
  const data = parsed?.data;
  if (!data || typeof data !== 'object') return;
  const symbol = typeof data.s === 'string' ? data.s.toUpperCase() : '';
  if (!symbol || !allowedSymbolSet.has(symbol)) return;

  const now = Date.now();
  bumpUpstreamMessageCounter(now);

  const eventType = typeof data.e === 'string' ? data.e : '';
  if (eventType === '24hrMiniTicker') {
    const close = toFiniteNumber(data.c);
    const open = toFiniteNumber(data.o);
    const high = toFiniteNumber(data.h);
    const low = toFiniteNumber(data.l);
    const quoteVol = toFiniteNumber(data.q);
    if (close !== null && close > 0) {
      upsertTicker(
        symbol,
        {
          price: close,
          open24h: open !== null && open > 0 ? open : undefined,
          high24h: high !== null && high > 0 ? high : undefined,
          low24h: low !== null && low > 0 ? low : undefined,
          volume24h: quoteVol !== null && quoteVol >= 0 ? quoteVol : undefined,
          priceChangePct: open !== null && open > 0 ? ((close - open) / open) * 100 : undefined,
        },
        now
      );
    }
    return;
  }

  // @bookTicker update (no `e` field on Spot)
  const bid = toFiniteNumber(data.b);
  const ask = toFiniteNumber(data.a);
  if (bid !== null && bid > 0 && ask !== null && ask > 0) {
    const mid = (bid + ask) / 2;
    const existing = marketTickers.get(symbol);
    upsertTicker(
      symbol,
      {
        price: mid,
        bidPrice: bid,
        askPrice: ask,
        high24h:
          existing?.high24h !== undefined ? Math.max(existing.high24h, mid) : undefined,
        low24h:
          existing?.low24h !== undefined ? Math.min(existing.low24h, mid) : undefined,
      },
      now
    );
  }
}

function handleFuturesMarketMessage(raw: string): void {
  let parsed: { stream?: string; data?: Record<string, unknown> };
  try {
    parsed = JSON.parse(raw) as { stream?: string; data?: Record<string, unknown> };
  } catch {
    return;
  }
  const data = parsed?.data;
  if (!data || typeof data !== 'object') return;
  const symbol = typeof data.s === 'string' ? data.s.toUpperCase() : '';
  if (!symbol || !allowedSymbolSet.has(symbol)) return;

  const now = Date.now();
  bumpUpstreamMessageCounter(now);

  const eventType = typeof data.e === 'string' ? data.e : '';
  if (eventType === 'markPriceUpdate') {
    const mark = toFiniteNumber(data.p);
    const idx = toFiniteNumber(data.i);
    const rate = toFiniteNumber(data.r);
    const nextFund = toFiniteNumber(data.T);
    const existing = marketTickers.get(symbol);
    const price = existing?.price ?? mark ?? undefined;
    if (price !== undefined && price > 0) {
      upsertTicker(
        symbol,
        {
          price,
          markPrice: mark !== null && mark > 0 ? mark : undefined,
          indexPrice: idx !== null && idx > 0 ? idx : undefined,
          fundingRate: rate !== null ? rate : undefined,
          nextFundingTime: nextFund !== null && nextFund > 0 ? nextFund : undefined,
        },
        now
      );
    }
    return;
  }

  if (eventType === 'bookTicker') {
    const bid = toFiniteNumber(data.b);
    const ask = toFiniteNumber(data.a);
    const existing = marketTickers.get(symbol);
    // Only use Futures bookTicker to drive primary price if Spot ticker hasn't populated yet
    if (bid !== null && bid > 0 && ask !== null && ask > 0 && !existing) {
      upsertTicker(
        symbol,
        {
          price: (bid + ask) / 2,
          bidPrice: bid,
          askPrice: ask,
        },
        now
      );
    }
  }
}

function connectSpotMarketsWs(gen: number, env: BinanceEnv): void {
  if (gen !== hubGeneration) return;
  if (typeof globalThis.WebSocket !== 'function') return;

  closeSocketQuietly(spotWs);
  spotWs = null;
  spotWsConnected = false;

  const streams = DEFAULT_ALLOWED_SYMBOLS.flatMap((sym) => {
    const lower = sym.toLowerCase();
    return [`${lower}@bookTicker`, `${lower}@miniTicker`];
  }).join('/');
  const url = `${BINANCE_WS_HOSTS.spot[env]}?streams=${streams}`;

  let ws: WebSocket;
  try {
    ws = new globalThis.WebSocket(url);
  } catch {
    scheduleSpotReconnect(gen, env);
    return;
  }
  spotWs = ws;

  ws.onopen = () => {
    if (gen !== hubGeneration) {
      closeSocketQuietly(ws);
      return;
    }
    spotWsConnected = true;
    spotReconnectAttempt = 0;
  };

  ws.onmessage = (event) => {
    if (gen !== hubGeneration) return;
    if (typeof event.data === 'string') {
      handleSpotMarketMessage(event.data);
    }
  };

  ws.onerror = () => {
    // onclose will trigger reconnect
  };

  ws.onclose = () => {
    if (gen !== hubGeneration) return;
    spotWsConnected = false;
    spotWs = null;
    scheduleSpotReconnect(gen, env);
  };
}

function scheduleSpotReconnect(gen: number, env: BinanceEnv): void {
  if (gen !== hubGeneration) return;
  if (spotReconnectTimer) clearTimeout(spotReconnectTimer);
  const delay = BACKOFF_STEPS_MS[Math.min(spotReconnectAttempt, BACKOFF_STEPS_MS.length - 1)];
  spotReconnectAttempt += 1;
  spotReconnectTimer = setTimeout(() => {
    spotReconnectTimer = null;
    connectSpotMarketsWs(gen, env);
  }, delay);
}

function connectFuturesMarketsWs(gen: number, env: BinanceEnv): void {
  if (gen !== hubGeneration) return;
  if (typeof globalThis.WebSocket !== 'function') return;

  closeSocketQuietly(futuresWs);
  futuresWs = null;
  futuresWsConnected = false;

  const streams = DEFAULT_ALLOWED_SYMBOLS.flatMap((sym) => {
    const lower = sym.toLowerCase();
    return [`${lower}@markPrice@1s`];
  }).join('/');
  const url = `${BINANCE_WS_HOSTS.futures[env]}?streams=${streams}`;

  let ws: WebSocket;
  try {
    ws = new globalThis.WebSocket(url);
  } catch {
    scheduleFuturesReconnect(gen, env);
    return;
  }
  futuresWs = ws;

  ws.onopen = () => {
    if (gen !== hubGeneration) {
      closeSocketQuietly(ws);
      return;
    }
    futuresWsConnected = true;
    futuresReconnectAttempt = 0;
  };

  ws.onmessage = (event) => {
    if (gen !== hubGeneration) return;
    if (typeof event.data === 'string') {
      handleFuturesMarketMessage(event.data);
    }
  };

  ws.onerror = () => {
    // onclose handles backoff
  };

  ws.onclose = () => {
    if (gen !== hubGeneration) return;
    futuresWsConnected = false;
    futuresWs = null;
    scheduleFuturesReconnect(gen, env);
  };
}

function scheduleFuturesReconnect(gen: number, env: BinanceEnv): void {
  if (gen !== hubGeneration) return;
  if (futuresReconnectTimer) clearTimeout(futuresReconnectTimer);
  const delay = BACKOFF_STEPS_MS[Math.min(futuresReconnectAttempt, BACKOFF_STEPS_MS.length - 1)];
  futuresReconnectAttempt += 1;
  futuresReconnectTimer = setTimeout(() => {
    futuresReconnectTimer = null;
    connectFuturesMarketsWs(gen, env);
  }, delay);
}

function flushDirtyMarketsToClients(): void {
  if (dirtyMarketSymbols.size === 0 || marketClients.size === 0) {
    dirtyMarketSymbols.clear();
    return;
  }
  const tickers: StreamMarketTicker[] = [];
  for (const sym of dirtyMarketSymbols) {
    const item = marketTickers.get(sym);
    if (item) tickers.push(item);
  }
  dirtyMarketSymbols.clear();
  if (tickers.length === 0) return;

  const payload = JSON.stringify({
    env: currentEnv,
    fetchedAt: Date.now(),
    flushIntervalMs: FLUSH_INTERVAL_MS,
    spotWsConnected,
    futuresWsConnected,
    tickers,
  });
  const frame = `event: tick\ndata: ${payload}\n\n`;

  for (const client of Array.from(marketClients)) {
    if (!safeSseWrite(client, frame)) {
      marketClients.delete(client);
    }
  }
}

function broadcastMarketHeartbeat(): void {
  if (marketClients.size === 0) return;
  for (const client of Array.from(marketClients)) {
    if (!safeSseWrite(client, `: ping ${Date.now()}\n\n`)) {
      marketClients.delete(client);
    }
  }
}

function ensureGlobalTimers(): void {
  if (!marketFlushTimer) {
    marketFlushTimer = setInterval(flushDirtyMarketsToClients, FLUSH_INTERVAL_MS);
  }
  if (!marketHeartbeatTimer) {
    marketHeartbeatTimer = setInterval(broadcastMarketHeartbeat, HEARTBEAT_INTERVAL_MS);
  }
}

export function startRealtimeMarketsHub(env: BinanceEnv): void {
  currentEnv = env;
  hubGeneration += 1;
  const gen = hubGeneration;
  if (spotReconnectTimer) {
    clearTimeout(spotReconnectTimer);
    spotReconnectTimer = null;
  }
  if (futuresReconnectTimer) {
    clearTimeout(futuresReconnectTimer);
    futuresReconnectTimer = null;
  }
  spotReconnectAttempt = 0;
  futuresReconnectAttempt = 0;

  ensureGlobalTimers();
  connectSpotMarketsWs(gen, env);
  connectFuturesMarketsWs(gen, env);
}

export function attachMarketsSseClient(req: Request, res: Response): void {
  if (marketClients.size >= MAX_MARKET_SSE_CLIENTS) {
    res.status(503).json({ error: 'Too many active market stream subscribers. Retry shortly.' });
    return;
  }

  applySseHeaders(req, res);
  marketClients.add(res);

  // Immediately push current snapshot on subscribe
  const snapshot = Array.from(marketTickers.values());
  const initPayload = JSON.stringify({
    env: currentEnv,
    fetchedAt: Date.now(),
    flushIntervalMs: FLUSH_INTERVAL_MS,
    spotWsConnected,
    futuresWsConnected,
    tickers: snapshot,
  });
  safeSseWrite(res, `retry: 1500\nevent: init\ndata: ${initPayload}\n\n`);

  const cleanup = () => {
    marketClients.delete(res);
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
}

export function getRealtimeTickerSnapshot(symbols?: string[]): StreamMarketTicker[] {
  if (!symbols || symbols.length === 0) {
    return Array.from(marketTickers.values());
  }
  const out: StreamMarketTicker[] = [];
  for (const s of symbols) {
    const hit = marketTickers.get(s.toUpperCase());
    if (hit) out.push(hit);
  }
  return out;
}

// ============================================================
// Per-Symbol Ref-Counted Sub-Second Hub (Book + Trades + Kline)
// ============================================================

interface SymbolChannel {
  key: string;
  env: BinanceEnv;
  market: BinanceMarket;
  symbol: string;
  interval: string;
  generation: number;
  ws: WebSocket | null;
  wsConnected: boolean;
  reconnectAttempt: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  flushTimer: ReturnType<typeof setInterval> | null;
  heartbeatTimer: ReturnType<typeof setInterval> | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  clients: Set<Response>;
  dirty: boolean;
  price: number | null;
  bidPrice: number | null;
  askPrice: number | null;
  markPrice: number | null;
  indexPrice: number | null;
  fundingRate: number | null;
  nextFundingTime: number | null;
  kline: StreamKline | null;
  book: StreamOrderBook | null;
  recentTrades: LiveRecentTrade[];
  tradeIds: Set<string>;
  lastTickAt: number | null;
}

const symbolChannels = new Map<string, SymbolChannel>();

function destroySymbolChannel(channel: SymbolChannel): void {
  channel.generation += 1;
  if (channel.reconnectTimer) {
    clearTimeout(channel.reconnectTimer);
    channel.reconnectTimer = null;
  }
  if (channel.flushTimer) {
    clearInterval(channel.flushTimer);
    channel.flushTimer = null;
  }
  if (channel.heartbeatTimer) {
    clearInterval(channel.heartbeatTimer);
    channel.heartbeatTimer = null;
  }
  if (channel.idleTimer) {
    clearTimeout(channel.idleTimer);
    channel.idleTimer = null;
  }
  closeSocketQuietly(channel.ws);
  channel.ws = null;
  channel.wsConnected = false;
  symbolChannels.delete(channel.key);
}

function buildSymbolPayload(channel: SymbolChannel): string {
  return JSON.stringify({
    env: channel.env,
    market: channel.market,
    symbol: channel.symbol,
    interval: channel.interval,
    fetchedAt: Date.now(),
    flushIntervalMs: FLUSH_INTERVAL_MS,
    wsConnected: channel.wsConnected,
    price: channel.price,
    bidPrice: channel.bidPrice,
    askPrice: channel.askPrice,
    markPrice: channel.markPrice,
    indexPrice: channel.indexPrice,
    fundingRate: channel.fundingRate,
    nextFundingTime: channel.nextFundingTime,
    kline: channel.kline,
    book: channel.book,
    recentTrades: channel.recentTrades,
  });
}

function handleSymbolMessage(channel: SymbolChannel, raw: string): void {
  let parsed: { stream?: string; data?: Record<string, unknown> };
  try {
    parsed = JSON.parse(raw) as { stream?: string; data?: Record<string, unknown> };
  } catch {
    return;
  }
  const stream = typeof parsed?.stream === 'string' ? parsed.stream : '';
  const data = parsed?.data;
  if (!data || typeof data !== 'object') return;

  const now = Date.now();
  bumpUpstreamMessageCounter(now);
  let changed = false;

  if (stream.includes('@bookTicker') || data.e === 'bookTicker') {
    const bid = toFiniteNumber(data.b);
    const ask = toFiniteNumber(data.a);
    if (bid !== null && bid > 0 && ask !== null && ask > 0) {
      channel.bidPrice = bid;
      channel.askPrice = ask;
      if (channel.price === null) {
        channel.price = (bid + ask) / 2;
      }
      changed = true;
    }
  } else if (stream.includes('@depth') || data.e === 'depthUpdate') {
    const book = buildStreamBook(data.bids ?? data.b, data.asks ?? data.a);
    if (book) {
      channel.book = book;
      channel.bidPrice = book.bestBid;
      channel.askPrice = book.bestAsk;
      changed = true;
    }
  } else if (
    stream.includes('@trade') ||
    stream.includes('@aggTrade') ||
    data.e === 'trade' ||
    data.e === 'aggTrade'
  ) {
    const rawId = data.t ?? data.a;
    const id = rawId !== undefined && rawId !== null ? String(rawId) : `${now}-${data.p ?? ''}`;
    const price = toFiniteNumber(data.p);
    const qty = toFiniteNumber(data.q);
    const time = toFiniteNumber(data.T) ?? toFiniteNumber(data.E) ?? now;
    const isBuyerMaker = Boolean(data.m);
    if (price !== null && price > 0 && qty !== null && qty > 0) {
      channel.price = price;
      if (!channel.tradeIds.has(id)) {
        channel.tradeIds.add(id);
        const trade: LiveRecentTrade = {
          id,
          price,
          qty,
          quoteQty: price * qty,
          time,
          isBuyerMaker,
          side: isBuyerMaker ? 'SELL' : 'BUY',
        };
        channel.recentTrades.unshift(trade);
        if (channel.recentTrades.length > MAX_RECENT_TRADES) {
          const removed = channel.recentTrades.pop();
          if (removed) channel.tradeIds.delete(removed.id);
        }
        // Keep Set bounded
        if (channel.tradeIds.size > MAX_RECENT_TRADES * 3) {
          channel.tradeIds = new Set(channel.recentTrades.map((t) => t.id));
        }
      }
      changed = true;
    }
  } else if (stream.includes('@kline_') || data.e === 'kline') {
    const k = data.k as Record<string, unknown> | undefined;
    if (k && typeof k === 'object') {
      const time = toFiniteNumber(k.t);
      const closeTime = toFiniteNumber(k.T);
      const open = toFiniteNumber(k.o);
      const high = toFiniteNumber(k.h);
      const low = toFiniteNumber(k.l);
      const close = toFiniteNumber(k.c);
      const volume = toFiniteNumber(k.v);
      const quoteVolume = toFiniteNumber(k.q);
      const tradesCount = toFiniteNumber(k.n);
      const takerBuyVolume = toFiniteNumber(k.V);
      if (
        time !== null &&
        open !== null &&
        high !== null &&
        low !== null &&
        close !== null &&
        close > 0 &&
        volume !== null
      ) {
        channel.kline = {
          time,
          closeTime: closeTime ?? undefined,
          open,
          high,
          low,
          close,
          volume,
          quoteVolume: quoteVolume ?? undefined,
          tradesCount: tradesCount ?? undefined,
          takerBuyVolume: takerBuyVolume ?? undefined,
          isClosed: Boolean(k.x),
        };
        channel.price = close;
        changed = true;
      }
    }
  } else if (stream.includes('@markPrice') || data.e === 'markPriceUpdate') {
    const mark = toFiniteNumber(data.p);
    const idx = toFiniteNumber(data.i);
    const rate = toFiniteNumber(data.r);
    const nextFund = toFiniteNumber(data.T);
    if (mark !== null && mark > 0) channel.markPrice = mark;
    if (idx !== null && idx > 0) channel.indexPrice = idx;
    if (rate !== null) channel.fundingRate = rate;
    if (nextFund !== null && nextFund > 0) channel.nextFundingTime = nextFund;
    changed = true;
  }

  if (changed) {
    channel.dirty = true;
    channel.lastTickAt = now;
    lastGlobalTickAt = now;
  }
}

function connectSymbolChannelWs(channel: SymbolChannel, gen: number): void {
  if (gen !== channel.generation) return;
  if (typeof globalThis.WebSocket !== 'function') return;

  closeSocketQuietly(channel.ws);
  channel.ws = null;
  channel.wsConnected = false;

  const lower = channel.symbol.toLowerCase();
  const baseHost =
    channel.market === 'FUTURES'
      ? BINANCE_WS_HOSTS.futures[channel.env]
      : BINANCE_WS_HOSTS.spot[channel.env];

  const streamList =
    channel.market === 'FUTURES'
      ? [
          `${lower}@bookTicker`,
          `${lower}@depth10@100ms`,
          `${lower}@aggTrade`,
          `${lower}@kline_${channel.interval}`,
          `${lower}@markPrice@1s`,
        ]
      : [
          `${lower}@bookTicker`,
          `${lower}@depth10@100ms`,
          `${lower}@trade`,
          `${lower}@kline_${channel.interval}`,
        ];

  const url = `${baseHost}?streams=${streamList.join('/')}`;
  let ws: WebSocket;
  try {
    ws = new globalThis.WebSocket(url);
  } catch {
    scheduleSymbolReconnect(channel, gen);
    return;
  }
  channel.ws = ws;

  ws.onopen = () => {
    if (gen !== channel.generation) {
      closeSocketQuietly(ws);
      return;
    }
    channel.wsConnected = true;
    channel.reconnectAttempt = 0;
  };

  ws.onmessage = (event) => {
    if (gen !== channel.generation) return;
    if (typeof event.data === 'string') {
      handleSymbolMessage(channel, event.data);
    }
  };

  ws.onerror = () => {
    // onclose retries
  };

  ws.onclose = () => {
    if (gen !== channel.generation) return;
    channel.wsConnected = false;
    channel.ws = null;
    if (channel.clients.size > 0) {
      scheduleSymbolReconnect(channel, gen);
    }
  };
}

function scheduleSymbolReconnect(channel: SymbolChannel, gen: number): void {
  if (gen !== channel.generation || channel.clients.size === 0) return;
  if (channel.reconnectTimer) clearTimeout(channel.reconnectTimer);
  const delay =
    BACKOFF_STEPS_MS[Math.min(channel.reconnectAttempt, BACKOFF_STEPS_MS.length - 1)];
  channel.reconnectAttempt += 1;
  channel.reconnectTimer = setTimeout(() => {
    channel.reconnectTimer = null;
    connectSymbolChannelWs(channel, gen);
  }, delay);
}

function getOrCreateSymbolChannel(
  env: BinanceEnv,
  market: BinanceMarket,
  symbol: string,
  interval: string
): SymbolChannel | null {
  const key = `${env}:${market}:${symbol}:${interval}`;
  const existing = symbolChannels.get(key);
  if (existing) {
    if (existing.idleTimer) {
      clearTimeout(existing.idleTimer);
      existing.idleTimer = null;
    }
    if (!existing.ws && !existing.reconnectTimer) {
      connectSymbolChannelWs(existing, existing.generation);
    }
    return existing;
  }

  // Evict any idle (0-client) channel first if at capacity
  if (symbolChannels.size >= MAX_SYMBOL_CHANNELS) {
    for (const candidate of symbolChannels.values()) {
      if (candidate.clients.size === 0) {
        destroySymbolChannel(candidate);
        if (symbolChannels.size < MAX_SYMBOL_CHANNELS) break;
      }
    }
  }
  if (symbolChannels.size >= MAX_SYMBOL_CHANNELS) {
    return null;
  }

  const seeded = marketTickers.get(symbol);
  const channel: SymbolChannel = {
    key,
    env,
    market,
    symbol,
    interval,
    generation: 1,
    ws: null,
    wsConnected: false,
    reconnectAttempt: 0,
    reconnectTimer: null,
    flushTimer: null,
    heartbeatTimer: null,
    idleTimer: null,
    clients: new Set<Response>(),
    dirty: false,
    price: seeded?.price ?? null,
    bidPrice: seeded?.bidPrice ?? null,
    askPrice: seeded?.askPrice ?? null,
    markPrice: seeded?.markPrice ?? null,
    indexPrice: seeded?.indexPrice ?? null,
    fundingRate: seeded?.fundingRate ?? null,
    nextFundingTime: seeded?.nextFundingTime ?? null,
    kline: null,
    book: null,
    recentTrades: [],
    tradeIds: new Set<string>(),
    lastTickAt: null,
  };

  channel.flushTimer = setInterval(() => {
    if (!channel.dirty || channel.clients.size === 0) {
      channel.dirty = false;
      return;
    }
    channel.dirty = false;
    const frame = `event: tick\ndata: ${buildSymbolPayload(channel)}\n\n`;
    for (const client of Array.from(channel.clients)) {
      if (!safeSseWrite(client, frame)) {
        channel.clients.delete(client);
      }
    }
  }, FLUSH_INTERVAL_MS);

  channel.heartbeatTimer = setInterval(() => {
    if (channel.clients.size === 0) return;
    for (const client of Array.from(channel.clients)) {
      if (!safeSseWrite(client, `: ping ${Date.now()}\n\n`)) {
        channel.clients.delete(client);
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  symbolChannels.set(key, channel);
  connectSymbolChannelWs(channel, channel.generation);
  return channel;
}

export function attachSymbolSseClient(
  req: Request,
  res: Response,
  params: { env: BinanceEnv; market: string; symbol: string; interval: string }
): void {
  const market: BinanceMarket =
    params.market.toUpperCase() === 'FUTURES' ? 'FUTURES' : 'SPOT';
  const symbol = params.symbol.trim().toUpperCase();
  const interval = params.interval.trim().toLowerCase() || '1m';

  if (!SYMBOL_REGEX.test(symbol)) {
    res.status(400).json({ error: 'Invalid trading symbol format.' });
    return;
  }
  if (!VALID_STREAM_INTERVALS.has(interval)) {
    res.status(400).json({ error: 'Unsupported kline interval for real-time stream.' });
    return;
  }

  const channel = getOrCreateSymbolChannel(params.env, market, symbol, interval);
  if (!channel) {
    res.status(503).json({ error: 'Maximum live symbol stream channels active. Retry shortly.' });
    return;
  }
  if (channel.clients.size >= MAX_CLIENTS_PER_SYMBOL) {
    res.status(503).json({ error: 'Too many subscribers on this symbol stream.' });
    return;
  }

  applySseHeaders(req, res);
  channel.clients.add(res);

  safeSseWrite(
    res,
    `retry: 1500\nevent: init\ndata: ${buildSymbolPayload(channel)}\n\n`
  );

  const cleanup = () => {
    channel.clients.delete(res);
    if (channel.clients.size === 0 && !channel.idleTimer) {
      channel.idleTimer = setTimeout(() => {
        channel.idleTimer = null;
        if (channel.clients.size === 0) {
          destroySymbolChannel(channel);
        }
      }, SYMBOL_IDLE_CLOSE_MS);
    }
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
}

export function restartRealtimeStreams(env: BinanceEnv): void {
  marketTickers.clear();
  dirtyMarketSymbols.clear();
  startRealtimeMarketsHub(env);

  // Close existing symbol SSE channels so clients reconnect cleanly to the new Binance environment
  for (const channel of Array.from(symbolChannels.values())) {
    const notice = `event: env-changed\ndata: ${JSON.stringify({ env })}\n\n`;
    for (const client of Array.from(channel.clients)) {
      safeSseWrite(client, notice);
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    channel.clients.clear();
    destroySymbolChannel(channel);
  }

  // Notify global market clients of env change so UI refreshes metadata
  const initFrame = `event: env-changed\ndata: ${JSON.stringify({ env, fetchedAt: Date.now() })}\n\n`;
  for (const client of Array.from(marketClients)) {
    if (!safeSseWrite(client, initFrame)) {
      marketClients.delete(client);
    }
  }
}

export function ensureRealtimeStreamsHealthy(env: BinanceEnv): boolean {
  const now = Date.now();
  const staleMs = lastGlobalTickAt !== null ? now - lastGlobalTickAt : 0;
  const bothDownWithoutPendingReconnect =
    !spotWsConnected && !futuresWsConnected && !spotReconnectTimer && !futuresReconnectTimer;
  const staleTicks = lastGlobalTickAt !== null && staleMs > 90_000;
  if (bothDownWithoutPendingReconnect || staleTicks || currentEnv !== env) {
    startRealtimeMarketsHub(env);
    return true;
  }
  return false;
}

export function getRealtimeStreamStats(): RealtimeStreamStats {
  let symbolClients = 0;
  for (const ch of symbolChannels.values()) {
    symbolClients += ch.clients.size;
  }
  return {
    env: currentEnv,
    flushIntervalMs: FLUSH_INTERVAL_MS,
    spotWsConnected,
    futuresWsConnected,
    trackedSymbols: marketTickers.size,
    marketClients: marketClients.size,
    symbolChannels: symbolChannels.size,
    symbolClients,
    upstreamMessagesPerSec: getUpstreamMessagesPerSec(),
    lastTickAt: lastGlobalTickAt,
  };
}
