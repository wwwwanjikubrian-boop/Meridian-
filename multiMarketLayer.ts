/**
 * Server Layer — Phase 4 Multi-Market Expansion & Broker Connections.
 * Provides live allowlisted US Stock & ETF quotes/candles via Yahoo Finance,
 * live USD/KES FX reference rate, Nairobi Securities Exchange (NSE) market
 * session status, and server-side multi-broker connection auditing (zero
 * client-side API key exposure; Binance Stock Trading / bStocks prioritized).
 */

import { getEnvConfig } from '../binanceService.ts';

export const ALLOWED_US_STOCK_SYMBOLS = [
  'NVDA',
  'AAPL',
  'MSFT',
  'GOOGL',
  'AMZN',
  'META',
  'TSLA',
  'AMD',
  'COIN',
  'LLY',
  'JPM',
  'AVGO',
] as const;

export const ALLOWED_ETF_SYMBOLS = [
  'SPY',
  'QQQ',
  'VOO',
  'IWM',
  'IBIT',
  'SCHD',
  'GLD',
  'SMH',
] as const;

export const ALLOWED_NSE_SYMBOLS = [
  'SCOM',
  'EQTY',
  'KCB',
  'COOP',
  'EABL',
  'ABSA',
  'SCBK',
  'NCBA',
  'BAT',
  'KEGN',
] as const;

/** Symbols eligible for 24/7 fractional tokenized trading on Binance bStocks (1:1 backed) */
export const BINANCE_BSTOCKS_ELIGIBLE = new Set<string>([
  'NVDA',
  'AAPL',
  'MSFT',
  'GOOGL',
  'AMZN',
  'META',
  'TSLA',
  'AMD',
  'COIN',
  'LLY',
  'JPM',
  'AVGO',
  'SPY',
  'QQQ',
  'VOO',
  'IBIT',
  'GLD',
  'SMH',
]);

const ALLOWED_LIVE_EQUITY_SET = new Set<string>([
  ...ALLOWED_US_STOCK_SYMBOLS,
  ...ALLOWED_ETF_SYMBOLS,
]);

export interface LiveEquityQuoteItem {
  symbol: string;
  assetClass: 'STOCK' | 'ETF';
  price: number;
  open24h: number;
  previousClose: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  changePct: number;
  high52w: number | null;
  low52w: number | null;
  currency: string;
  exchange: string;
  marketState: string;
  bStocksEligible: boolean;
  bStocksTicker: string | null;
  updatedAt: number;
}

export interface MarketSessionInfo {
  id: 'binance' | 'us' | 'nse';
  name: string;
  status: 'OPEN' | 'PRE_MARKET' | 'AFTER_HOURS' | 'CLOSED';
  hoursEat: string;
  note: string;
}

export interface LiveEquitiesQuotesResponse {
  ok: true;
  source: 'yahoo-finance-live' | 'partial' | 'fallback';
  fetchedAt: number;
  latencyMs: number;
  usdKesRate: number;
  fxSource: 'open-er-api' | 'fallback';
  liveCount: number;
  requestedCount: number;
  quotes: LiveEquityQuoteItem[];
  sessions: MarketSessionInfo[];
}

export interface LiveEquityCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BrokerConnectionItem {
  id: 'binance_bstocks' | 'alpaca' | 'ibkr' | 'nse_bridge' | 'yahoo_feed' | 'finnhub';
  name: string;
  shortName: string;
  category: 'EXECUTION_BROKER' | 'MARKET_DATA';
  recommended: boolean;
  suspended?: boolean;
  suspendedReason?: string;
  badge: string;
  tagline: string;
  assetClasses: string[];
  settlement: string;
  tradingHours: string;
  minOrderNote: string;
  regionNote: string;
  configured: boolean;
  mode: 'LIVE_FEED' | 'DEMO_CONNECTED' | 'LIVE_CONFIGURED' | 'PAPER_SIM' | 'NOT_CONFIGURED' | 'SUSPENDED';
  keyMask: string | null;
  endpointHost: string;
  envVars: string[];
  probe?: {
    checked: boolean;
    ok: boolean;
    latencyMs: number | null;
    httpStatus: number | null;
    detail: string;
  };
}

export interface BrokersStatusResponse {
  ok: true;
  checkedAt: number;
  binanceOnlyMode: boolean;
  recommendedBrokerId: 'binance_bstocks';
  recommendedNote: string;
  configuredExecutionCount: number;
  totalExecutionBrokers: number;
  suspendedCount: number;
  brokers: BrokerConnectionItem[];
  sessions: MarketSessionInfo[];
}

function maskKey(key: string): string | null {
  if (key.length < 4) return null;
  return `••••${key.slice(-4)}`;
}

/** Computes live market session statuses displayed in E.A.T (Africa/Nairobi, UTC+3) */
export function computeMarketSessions(nowMs = Date.now()): MarketSessionInfo[] {
  const now = new Date(nowMs);
  // Nairobi (EAT) = UTC + 3 (no DST)
  const eatMs = nowMs + 3 * 60 * 60 * 1_000;
  const eat = new Date(eatMs);
  const eatDay = eat.getUTCDay(); // 0 Sun .. 6 Sat
  const eatMin = eat.getUTCHours() * 60 + eat.getUTCMinutes();
  const isWeekdayEat = eatDay >= 1 && eatDay <= 5;

  // NSE Nairobi: Mon-Fri 09:30 - 15:00 EAT
  const nseOpen = isWeekdayEat && eatMin >= 9 * 60 + 30 && eatMin < 15 * 60;
  const nsePre = isWeekdayEat && eatMin >= 9 * 60 && eatMin < 9 * 60 + 30;

  // US NYSE/NASDAQ in America/New_York
  let nyDay = now.getUTCDay();
  let nyMin = now.getUTCHours() * 60 + now.getUTCMinutes() - 5 * 60;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const wd = parts.find((p) => p.type === 'weekday')?.value ?? '';
    const hr = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    const mn = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    nyDay = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd);
    nyMin = (hr % 24) * 60 + mn;
  } catch {
    // Fallback EST estimate
  }
  const isWeekdayNy = nyDay >= 1 && nyDay <= 5;
  let usStatus: MarketSessionInfo['status'] = 'CLOSED';
  if (isWeekdayNy) {
    if (nyMin >= 9 * 60 + 30 && nyMin < 16 * 60) usStatus = 'OPEN';
    else if (nyMin >= 4 * 60 && nyMin < 9 * 60 + 30) usStatus = 'PRE_MARKET';
    else if (nyMin >= 16 * 60 && nyMin < 20 * 60) usStatus = 'AFTER_HOURS';
  }

  return [
    {
      id: 'binance',
      name: 'Binance Crypto & bStocks',
      status: 'OPEN',
      hoursEat: '24/7 Continuous (EAT)',
      note: 'Crypto Spot, Futures & 1:1 backed bStocks trade around the clock including weekends.',
    },
    {
      id: 'us',
      name: 'NYSE / NASDAQ (US)',
      status: usStatus,
      hoursEat: '16:30–23:00 EAT (or 17:30–00:00 winter)',
      note: usStatus === 'OPEN'
        ? 'Regular cash session open.'
        : 'Outside regular US hours — trade 24/7 via Binance bStocks.',
    },
    {
      id: 'nse',
      name: 'NSE Kenya (Nairobi)',
      status: nseOpen ? 'OPEN' : nsePre ? 'PRE_MARKET' : 'CLOSED',
      hoursEat: '09:30–15:00 EAT (Mon–Fri)',
      note: nseOpen
        ? 'Nairobi Securities Exchange regular session active.'
        : 'Automated pre-open starts 09:00 EAT, Mon–Fri.',
    },
  ];
}

// 1-hour live USD/KES FX cache
let kesFxCache: { rate: number; source: 'open-er-api' | 'fallback'; at: number } | null = null;
const KES_FX_TTL_MS = 60 * 60 * 1_000;

async function fetchUsdKesRate(): Promise<{ rate: number; source: 'open-er-api' | 'fallback' }> {
  const now = Date.now();
  if (kesFxCache && now - kesFxCache.at < KES_FX_TTL_MS) {
    return { rate: kesFxCache.rate, source: kesFxCache.source };
  }
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4_000),
    });
    if (res.ok) {
      const json = (await res.json()) as { rates?: { KES?: number } };
      const kes = Number(json?.rates?.KES);
      if (Number.isFinite(kes) && kes > 50 && kes < 500) {
        kesFxCache = { rate: kes, source: 'open-er-api', at: now };
        return { rate: kes, source: 'open-er-api' };
      }
    }
  } catch {
    // Use fallback
  }
  return { rate: kesFxCache?.rate ?? 130.2, source: kesFxCache?.source ?? 'fallback' };
}

const YAHOO_HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'] as const;
const YAHOO_RATE_LIMIT_COOLDOWN_MS = 90_000;
let yahooRateLimitedUntil = 0;

const symbolQuoteCache = new Map<string, { quote: LiveEquityQuoteItem; at: number }>();

function parseYahooQuotePayload(symbol: string, json: {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketVolume?: number;
        regularMarketTime?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        fiftyTwoWeekHigh?: number;
        fiftyTwoWeekLow?: number;
        currency?: string;
        exchangeName?: string;
        marketState?: string;
      };
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}): LiveEquityQuoteItem | null {
  const result = json?.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta || typeof meta.regularMarketPrice !== 'number' || !Number.isFinite(meta.regularMarketPrice)) {
    return null;
  }

  const q = result?.indicators?.quote?.[0];
  const closes = (q?.close ?? []).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const opens = (q?.open ?? []).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const prevClose =
    (typeof meta.previousClose === 'number' && meta.previousClose > 0 ? meta.previousClose : null) ??
    (closes.length >= 2 ? closes[closes.length - 2] : null) ??
    (typeof meta.chartPreviousClose === 'number' && meta.chartPreviousClose > 0
      ? meta.chartPreviousClose
      : meta.regularMarketPrice);

  const price = meta.regularMarketPrice;
  const open24h = prevClose > 0 ? prevClose : opens[opens.length - 1] ?? price;
  const high24h =
    typeof meta.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0
      ? meta.regularMarketDayHigh
      : Math.max(price, open24h);
  const low24h =
    typeof meta.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0
      ? meta.regularMarketDayLow
      : Math.min(price, open24h);
  const volume24h =
    typeof meta.regularMarketVolume === 'number' && meta.regularMarketVolume >= 0
      ? meta.regularMarketVolume
      : 0;
  const changePct = open24h > 0 ? ((price - open24h) / open24h) * 100 : 0;
  const isEtf = (ALLOWED_ETF_SYMBOLS as readonly string[]).includes(symbol);
  const eligible = BINANCE_BSTOCKS_ELIGIBLE.has(symbol);

  return {
    symbol,
    assetClass: isEtf ? 'ETF' : 'STOCK',
    price: Number(price.toFixed(2)),
    open24h: Number(open24h.toFixed(2)),
    previousClose: Number(prevClose.toFixed(2)),
    high24h: Number(high24h.toFixed(2)),
    low24h: Number(low24h.toFixed(2)),
    volume24h,
    changePct: Number(changePct.toFixed(3)),
    high52w:
      typeof meta.fiftyTwoWeekHigh === 'number' && meta.fiftyTwoWeekHigh > 0
        ? Number(meta.fiftyTwoWeekHigh.toFixed(2))
        : null,
    low52w:
      typeof meta.fiftyTwoWeekLow === 'number' && meta.fiftyTwoWeekLow > 0
        ? Number(meta.fiftyTwoWeekLow.toFixed(2))
        : null,
    currency: meta.currency ?? 'USD',
    exchange: meta.exchangeName ?? 'NASDAQ',
    marketState: meta.marketState ?? 'REGULAR',
    bStocksEligible: eligible,
    bStocksTicker: eligible ? `b${symbol}` : null,
    updatedAt: meta.regularMarketTime ? meta.regularMarketTime * 1_000 : Date.now(),
  };
}

async function fetchSingleYahooQuote(symbol: string): Promise<LiveEquityQuoteItem | null> {
  const now = Date.now();
  if (now < yahooRateLimitedUntil) {
    return symbolQuoteCache.get(symbol)?.quote ?? null;
  }

  let saw429 = false;
  for (const host of YAHOO_HOSTS) {
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`;
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; TradingUltimatePro/1.0)',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(5_000),
      });
      if (res.status === 429 || res.status === 403) {
        saw429 = true;
        continue;
      }
      if (!res.ok) continue;
      const json = (await res.json()) as Parameters<typeof parseYahooQuotePayload>[1];
      const item = parseYahooQuotePayload(symbol, json);
      if (item) {
        symbolQuoteCache.set(symbol, { quote: item, at: Date.now() });
        return item;
      }
    } catch {
      // try mirror host or cached value
    }
  }

  if (saw429) {
    yahooRateLimitedUntil = Date.now() + YAHOO_RATE_LIMIT_COOLDOWN_MS;
  }
  return symbolQuoteCache.get(symbol)?.quote ?? null;
}

let quotesCache: { data: LiveEquitiesQuotesResponse; key: string; at: number } | null = null;
const QUOTES_CACHE_TTL_MS = 120_000;

export async function fetchLiveEquitiesQuotes(
  requestedSymbols?: string[],
  fresh = false
): Promise<LiveEquitiesQuotesResponse> {
  const targetSymbols =
    requestedSymbols && requestedSymbols.length > 0
      ? Array.from(
          new Set(
            requestedSymbols
              .map((s) => s.trim().toUpperCase())
              .filter((s) => ALLOWED_LIVE_EQUITY_SET.has(s))
          )
        )
      : [...ALLOWED_US_STOCK_SYMBOLS, ...ALLOWED_ETF_SYMBOLS];

  const key = targetSymbols.join(',');
  const now = Date.now();
  if (!fresh && quotesCache && quotesCache.key === key && now - quotesCache.at < QUOTES_CACHE_TTL_MS) {
    return {
      ...quotesCache.data,
      sessions: computeMarketSessions(now),
    };
  }

  // Circuit breaker: return stale-while-revalidate quotes immediately during 429 cooldown
  if (now < yahooRateLimitedUntil) {
    const fx = await fetchUsdKesRate();
    const cachedList = targetSymbols
      .map((sym) => symbolQuoteCache.get(sym)?.quote)
      .filter((q): q is LiveEquityQuoteItem => Boolean(q));
    if (cachedList.length > 0) {
      return {
        ok: true,
        source: cachedList.length === targetSymbols.length ? 'partial' : 'fallback',
        fetchedAt: quotesCache?.at ?? now,
        latencyMs: 1,
        usdKesRate: fx.rate,
        fxSource: fx.source,
        liveCount: cachedList.length,
        requestedCount: targetSymbols.length,
        quotes: cachedList,
        sessions: computeMarketSessions(now),
      };
    }
    if (quotesCache && quotesCache.key === key) {
      return { ...quotesCache.data, sessions: computeMarketSessions(now) };
    }
  }

  const startedAt = Date.now();
  const fxPromise = fetchUsdKesRate();
  const quotes: LiveEquityQuoteItem[] = [];

  // Staggered batches of 5 symbols (120ms pause) to prevent Yahoo HTTP 429 rate-limit bursts
  const BATCH_SIZE = 5;
  for (let i = 0; i < targetSymbols.length; i += BATCH_SIZE) {
    if (Date.now() < yahooRateLimitedUntil) {
      for (const sym of targetSymbols.slice(i)) {
        const cached = symbolQuoteCache.get(sym)?.quote;
        if (cached) quotes.push(cached);
      }
      break;
    }
    const batch = targetSymbols.slice(i, i + BATCH_SIZE);
    const batchRes = await Promise.all(batch.map((sym) => fetchSingleYahooQuote(sym)));
    for (const q of batchRes) {
      if (q) quotes.push(q);
    }
    if (i + BATCH_SIZE < targetSymbols.length && Date.now() >= yahooRateLimitedUntil) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  const fx = await fxPromise;
  const latencyMs = Math.max(1, Date.now() - startedAt);

  // Backfill any still-missing symbol from prior quotesCache if available
  if (quotes.length < targetSymbols.length && quotesCache) {
    const present = new Set(quotes.map((q) => q.symbol));
    for (const oldQ of quotesCache.data.quotes) {
      if (targetSymbols.includes(oldQ.symbol) && !present.has(oldQ.symbol)) {
        quotes.push(oldQ);
        present.add(oldQ.symbol);
      }
    }
  }

  const source: LiveEquitiesQuotesResponse['source'] =
    quotes.length === targetSymbols.length && Date.now() >= yahooRateLimitedUntil && quotes.length > 0
      ? 'yahoo-finance-live'
      : quotes.length > 0
        ? 'partial'
        : 'fallback';

  const data: LiveEquitiesQuotesResponse = {
    ok: true,
    source,
    fetchedAt: Date.now(),
    latencyMs,
    usdKesRate: fx.rate,
    fxSource: fx.source,
    liveCount: quotes.length,
    requestedCount: targetSymbols.length,
    quotes,
    sessions: computeMarketSessions(),
  };

  if (quotes.length > 0) {
    quotesCache = { data, key, at: data.fetchedAt };
  }
  return data;
}

const CHART_INTERVAL_MAP: Record<string, { interval: string; range: string }> = {
  '5m': { interval: '5m', range: '1d' },
  '15m': { interval: '15m', range: '5d' },
  '30m': { interval: '30m', range: '5d' },
  '1h': { interval: '1h', range: '1mo' },
  '4h': { interval: '1h', range: '1mo' },
  '1d': { interval: '1d', range: '6mo' },
};

const equityChartCache = new Map<string, { candles: LiveEquityCandle[]; at: number }>();
const EQUITY_CHART_TTL_MS = 120_000;

export async function fetchLiveEquityChart(
  symbolRaw: string,
  timeframeRaw = '1h'
): Promise<
  | { ok: true; symbol: string; interval: string; fetchedAt: number; candles: LiveEquityCandle[] }
  | { ok: false; status: number; error: string }
> {
  const symbol = symbolRaw.trim().toUpperCase();
  if (!ALLOWED_LIVE_EQUITY_SET.has(symbol)) {
    return {
      ok: false,
      status: 400,
      error: `Live chart symbol "${symbol}" is not in the allowlisted US Stock / ETF list.`,
    };
  }
  const tfKey = timeframeRaw.trim().toLowerCase();
  const cfg = CHART_INTERVAL_MAP[tfKey] ?? CHART_INTERVAL_MAP['1h'];
  const cacheKey = `${symbol}:${cfg.interval}:${cfg.range}`;
  const now = Date.now();
  const cached = equityChartCache.get(cacheKey);
  if (cached && now - cached.at < EQUITY_CHART_TTL_MS) {
    return { ok: true, symbol, interval: cfg.interval, fetchedAt: cached.at, candles: cached.candles };
  }

  if (now < yahooRateLimitedUntil && cached) {
    return { ok: true, symbol, interval: cfg.interval, fetchedAt: cached.at, candles: cached.candles };
  }

  let lastStatus = 502;
  let lastErrorMsg = 'Unable to fetch equity candles.';
  let saw429 = false;

  for (const host of YAHOO_HOSTS) {
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${cfg.interval}&range=${cfg.range}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradingUltimatePro/1.0)', Accept: 'application/json' },
        signal: AbortSignal.timeout(5_500),
      });
      if (res.status === 429 || res.status === 403) {
        saw429 = true;
        lastStatus = res.status;
        lastErrorMsg = `Upstream equity chart HTTP ${res.status}`;
        continue;
      }
      if (!res.ok) {
        lastStatus = res.status;
        lastErrorMsg = `Upstream equity chart HTTP ${res.status}`;
        continue;
      }
      const json = (await res.json()) as {
        chart?: {
          result?: Array<{
            timestamp?: number[];
            indicators?: {
              quote?: Array<{
                open?: Array<number | null>;
                high?: Array<number | null>;
                low?: Array<number | null>;
                close?: Array<number | null>;
                volume?: Array<number | null>;
              }>;
            };
          }>;
        };
      };
      const r = json?.chart?.result?.[0];
      const ts = r?.timestamp ?? [];
      const q = r?.indicators?.quote?.[0];
      const candles: LiveEquityCandle[] = [];
      for (let i = 0; i < ts.length; i++) {
        const o = q?.open?.[i];
        const h = q?.high?.[i];
        const l = q?.low?.[i];
        const c = q?.close?.[i];
        const v = q?.volume?.[i] ?? 0;
        if (
          typeof o !== 'number' ||
          typeof h !== 'number' ||
          typeof l !== 'number' ||
          typeof c !== 'number' ||
          !Number.isFinite(o) ||
          !Number.isFinite(c)
        ) {
          continue;
        }
        candles.push({
          time: ts[i] * 1_000,
          open: Number(o.toFixed(2)),
          high: Number(h.toFixed(2)),
          low: Number(l.toFixed(2)),
          close: Number(c.toFixed(2)),
          volume: typeof v === 'number' && Number.isFinite(v) ? v : 0,
        });
      }
      const trimmed = candles.slice(-72);
      if (trimmed.length > 0) {
        if (equityChartCache.size > 60) equityChartCache.clear();
        equityChartCache.set(cacheKey, { candles: trimmed, at: now });
        return { ok: true, symbol, interval: cfg.interval, fetchedAt: now, candles: trimmed };
      }
    } catch (err) {
      lastErrorMsg = err instanceof Error ? err.message.slice(0, 120) : 'Unable to fetch equity candles.';
    }
  }

  if (saw429) {
    yahooRateLimitedUntil = Date.now() + YAHOO_RATE_LIMIT_COOLDOWN_MS;
  }
  if (cached) {
    return { ok: true, symbol, interval: cfg.interval, fetchedAt: cached.at, candles: cached.candles };
  }
  return {
    ok: false,
    status: lastStatus === 429 ? 503 : 502,
    error: lastErrorMsg,
  };
}

async function pingPublicHost(
  url: string,
  extraHeaders?: Record<string, string>
): Promise<{ ok: boolean; latencyMs: number | null; httpStatus: number | null; detail: string }> {
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TradingUltimatePro/1.0)',
        Accept: 'application/json',
        ...extraHeaders,
      },
      signal: AbortSignal.timeout(4_500),
    });
    const latencyMs = Math.max(1, Date.now() - start);
    return {
      ok: res.ok,
      latencyMs,
      httpStatus: res.status,
      detail: res.ok ? `Reachable (${latencyMs}ms)` : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: null,
      httpStatus: null,
      detail: err instanceof Error ? err.message.slice(0, 80) : 'Unreachable',
    };
  }
}

/**
 * Inspects server-side multi-broker environment variables (zero secrets exposed)
 * and optionally executes safe read-only GET reachability probes.
 */
export async function getMultiBrokerStatus(runProbe = false): Promise<BrokersStatusResponse> {
  const binanceCfg = getEnvConfig();
  const nseProvider = 'Faida / Hisa / AIB-AXYS';
  const binanceCleanHost = binanceCfg.effectiveSpotHost.replace(/^https?:\/\//, '');

  const suspendedDetail = 'Suspended — Binance-only execution mode is active.';
  const suspendedProbe: BrokerConnectionItem['probe'] = runProbe
    ? {
        checked: false,
        ok: false,
        latencyMs: null,
        httpStatus: null,
        detail: suspendedDetail,
      }
    : undefined;

  let binanceProbe: BrokerConnectionItem['probe'];
  let yahooProbe: BrokerConnectionItem['probe'];

  if (runProbe) {
    // Only probe active Binance execution host and public Yahoo quote feed; suspended brokers are never contacted.
    const [bRes, yRes] = await Promise.all([
      pingPublicHost(`${binanceCfg.effectiveSpotHost.replace(/\/+$/, '')}/api/v3/time`),
      pingPublicHost('https://query1.finance.yahoo.com/v8/finance/chart/SPY?interval=1d&range=1d'),
    ]);
    binanceProbe = { checked: true, ...bRes };
    yahooProbe = { checked: true, ...yRes };
  }

  const brokers: BrokerConnectionItem[] = [
    {
      id: 'binance_bstocks',
      name: 'Binance Stock Trading (bStocks & TradFi)',
      shortName: 'Binance bStocks',
      category: 'EXECUTION_BROKER',
      recommended: true,
      suspended: false,
      badge: 'SOLE ACTIVE BROKER',
      tagline: 'Unified execution across Crypto Spot, USDⓈ-M Futures, P2P KSh, and 1:1 custodian-backed tokenized US Stocks & ETFs inside your single Binance account.',
      assetClasses: ['US Stocks', 'ETFs', 'Crypto Spot', 'USDⓈ-M Futures', 'P2P KSh'],
      settlement: 'USDT / USDC (automated stablecoin dividends)',
      tradingHours: '24/7 Continuous (including weekends)',
      minOrderNote: '$5 fractional minimum · Margin collateral eligible',
      regionNote: 'Single-wallet unified execution via Binance API (subject to regional eligibility rules).',
      configured: binanceCfg.keysConfigured,
      mode: binanceCfg.keysConfigured
        ? binanceCfg.env === 'mainnet'
          ? 'LIVE_CONFIGURED'
          : 'DEMO_CONNECTED'
        : 'PAPER_SIM',
      keyMask: binanceCfg.keysConfigured ? maskKey(binanceCfg.apiKey) : null,
      endpointHost: binanceCleanHost,
      envVars: ['BINANCE_API_KEY', 'BINANCE_API_SECRET', 'BINANCE_ENV'],
      probe: binanceProbe,
    },
    {
      id: 'yahoo_feed',
      name: 'Yahoo Finance Live Equity Quotes',
      shortName: 'Yahoo Feed',
      category: 'MARKET_DATA',
      recommended: false,
      suspended: false,
      badge: 'READ-ONLY PRICE FEED',
      tagline: 'Public read-only quote proxy providing live US Stock & ETF prices and OHLCV candlestick charts (no broker account or API key required).',
      assetClasses: ['US Stocks', 'ETFs'],
      settlement: 'Read-only market data (non-execution)',
      tradingHours: 'Real-time / 90s cached snapshots',
      minOrderNote: '20 allowlisted US equities & ETFs active',
      regionNote: 'Paired with live open.er-api.com USD/KES FX conversion.',
      configured: true,
      mode: 'LIVE_FEED',
      keyMask: null,
      endpointHost: 'query1.finance.yahoo.com',
      envVars: [],
      probe: yahooProbe,
    },
    {
      id: 'alpaca',
      name: 'Alpaca Markets (US Equities API)',
      shortName: 'Alpaca',
      category: 'EXECUTION_BROKER',
      recommended: false,
      suspended: true,
      suspendedReason: 'Disabled — all US Stock & ETF routing runs exclusively via Binance.',
      badge: 'SUSPENDED',
      tagline: 'Third-party US broker integration suspended per Binance-only policy.',
      assetClasses: ['US Stocks', 'ETFs'],
      settlement: 'USD (T+1)',
      tradingHours: 'Suspended',
      minOrderNote: 'Disabled',
      regionNote: 'No credentials read or outbound connections made while suspended.',
      configured: false,
      mode: 'SUSPENDED',
      keyMask: null,
      endpointHost: 'suspended',
      envVars: [],
      probe: suspendedProbe,
    },
    {
      id: 'ibkr',
      name: 'Interactive Brokers (IBKR Client Portal)',
      shortName: 'IBKR',
      category: 'EXECUTION_BROKER',
      recommended: false,
      suspended: true,
      suspendedReason: 'Disabled — external gateway routing suspended in favor of Binance.',
      badge: 'SUSPENDED',
      tagline: 'Third-party institutional gateway integration suspended per Binance-only policy.',
      assetClasses: ['US Stocks', 'ETFs', 'Global Equities'],
      settlement: 'Multi-currency',
      tradingHours: 'Suspended',
      minOrderNote: 'Disabled',
      regionNote: 'No credentials read or outbound connections made while suspended.',
      configured: false,
      mode: 'SUSPENDED',
      keyMask: null,
      endpointHost: 'suspended',
      envVars: [],
      probe: suspendedProbe,
    },
    {
      id: 'nse_bridge',
      name: `NSE Kenya Broker Bridge (${nseProvider})`,
      shortName: 'NSE Kenya CMA',
      category: 'EXECUTION_BROKER',
      recommended: false,
      suspended: true,
      suspendedReason: 'Disabled — NSE Kenya blue-chips remain viewable on the local KSh paper desk.',
      badge: 'SUSPENDED',
      tagline: 'External Kenyan CMA broker bridge suspended per Binance-only policy.',
      assetClasses: ['NSE Shares (KSh)'],
      settlement: 'Local KSh paper desk only',
      tradingHours: 'Suspended (09:30–15:00 EAT reference)',
      minOrderNote: 'Paper simulation only',
      regionNote: 'No external CMA broker calls are made while suspended.',
      configured: false,
      mode: 'SUSPENDED',
      keyMask: null,
      endpointHost: 'suspended',
      envVars: [],
      probe: suspendedProbe,
    },
    {
      id: 'finnhub',
      name: 'Finnhub Market Data (Optional)',
      shortName: 'Finnhub',
      category: 'MARKET_DATA',
      recommended: false,
      suspended: true,
      suspendedReason: 'Disabled — redundant secondary feed suspended.',
      badge: 'SUSPENDED',
      tagline: 'Secondary equity feed suspended; Yahoo Finance handles live read-only quotes.',
      assetClasses: ['US Stocks', 'ETFs'],
      settlement: 'Read-only market data',
      tradingHours: 'Suspended',
      minOrderNote: 'Disabled',
      regionNote: 'No outbound connections made while suspended.',
      configured: false,
      mode: 'SUSPENDED',
      keyMask: null,
      endpointHost: 'suspended',
      envVars: [],
      probe: suspendedProbe,
    },
  ];

  const activeExecBrokers = brokers.filter((b) => b.category === 'EXECUTION_BROKER' && !b.suspended);
  const configuredExecutionCount = activeExecBrokers.filter((b) => b.configured).length;
  const suspendedCount = brokers.filter((b) => b.suspended).length;

  return {
    ok: true,
    checkedAt: Date.now(),
    binanceOnlyMode: true,
    recommendedBrokerId: 'binance_bstocks',
    recommendedNote:
      'Binance-only execution mode is active. All external third-party brokers (Alpaca, Interactive Brokers, NSE CMA Bridge, Finnhub) are suspended so your entire ecosystem runs through Binance.',
    configuredExecutionCount,
    totalExecutionBrokers: activeExecBrokers.length,
    suspendedCount,
    brokers,
    sessions: computeMarketSessions(),
  };
}
