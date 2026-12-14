import fs from 'node:fs';
import path from 'node:path';

// Server-side automatic Economic Calendar, Earnings & Market News aggregator.
// Uses strictly allowlisted public HTTPS endpoints with in-memory + disk TTL caching,
// single-flight deduplication, 429 cooldown backoff, request timeouts, IP refresh
// rate-limiting, and safe text-only XML parsing.

export type MacroEventKind =
  | 'CENTRAL_BANK'
  | 'INFLATION'
  | 'EMPLOYMENT'
  | 'GROWTH_MACRO'
  | 'EARNINGS'
  | 'CRYPTO_FUNDING'
  | 'HOLIDAY';

export type ServerImpactLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export interface ServerMacroEvent {
  id: string;
  timestamp: number; // UTC epoch ms
  title: string;
  country: string; // USD, EUR, GBP, JPY, CAD, AUD, CHF, NZD, CNY, KES
  impact: ServerImpactLevel;
  kind: MacroEventKind;
  categoryLabel: string;
  forecast: string;
  previous: string;
  actual?: string;
  affectedAssets: string[];
  jumpModule: 'futures' | 'spot' | 'stocks' | 'p2p';
  jumpSymbol?: string;
  note: string;
  source: string;
  isLive: boolean;
}

export interface ServerEarningsEvent {
  id: string;
  timestamp: number; // UTC epoch ms
  dateIso: string; // YYYY-MM-DD (US market session date)
  symbol: string;
  name: string;
  session: 'PRE_MARKET' | 'AFTER_HOURS' | 'DURING_HOURS' | 'TBD';
  sessionLabel: string;
  marketCapRaw: string;
  marketCapUsd: number;
  epsForecast: string;
  lastYearEps: string;
  fiscalQuarter: string;
  numEstimates: string;
  impact: ServerImpactLevel;
  inAppWatchlist: boolean;
  source: string;
}

export type NewsTopicKind =
  | 'CENTRAL_BANK'
  | 'INFLATION_JOBS'
  | 'EARNINGS'
  | 'CRYPTO'
  | 'EQUITIES'
  | 'MACRO_FX';

export interface ServerNewsItem {
  id: string;
  title: string;
  summary: string;
  link: string;
  source: string;
  publishedAt: number; // UTC epoch ms
  topic: NewsTopicKind;
  topicLabel: string;
  urgency: 'BREAKING' | 'HIGH' | 'NORMAL';
  tickers: string[];
}

export interface CalendarFeedPayload {
  ok: true;
  fetchedAt: number;
  macroUpdatedAt: number | null;
  earningsUpdatedAt: number | null;
  newsUpdatedAt: number | null;
  nextAutoRefreshSec: number;
  sources: {
    macro: 'live' | 'cached' | 'unavailable';
    earnings: 'live' | 'cached' | 'unavailable';
    news: 'live' | 'cached' | 'unavailable';
  };
  macroEvents: ServerMacroEvent[];
  earningsEvents: ServerEarningsEvent[];
  newsItems: ServerNewsItem[];
}

const MACRO_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const NASDAQ_EARNINGS_BASE = 'https://api.nasdaq.com/api/calendar/earnings?date=';

const NEWS_FEEDS: ReadonlyArray<{ url: string; source: string; defaultTopic: NewsTopicKind }> = [
  {
    url: 'https://www.cnbc.com/id/20910258/device/rss/rss.html',
    source: 'CNBC Economy',
    defaultTopic: 'MACRO_FX',
  },
  {
    url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html',
    source: 'CNBC Markets',
    defaultTopic: 'EQUITIES',
  },
  {
    url: 'https://www.cnbc.com/id/15839135/device/rss/rss.html',
    source: 'CNBC Earnings',
    defaultTopic: 'EARNINGS',
  },
  {
    url: 'https://cointelegraph.com/rss',
    source: 'Cointelegraph',
    defaultTopic: 'CRYPTO',
  },
  {
    url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=^GSPC,BTC-USD,NVDA,AAPL&region=US&lang=en-US',
    source: 'Yahoo Finance',
    defaultTopic: 'EQUITIES',
  },
];

const APP_STOCK_SYMBOLS = new Set([
  'AAPL',
  'NVDA',
  'MSFT',
  'AMZN',
  'GOOGL',
  'META',
  'TSLA',
  'AMD',
  'NFLX',
  'JPM',
  'COIN',
  'MSTR',
  'LLY',
  'AVGO',
  'ORCL',
  'ADBE',
  'COST',
  'CRM',
  'TOL',
  'SNPS',
  'BHP',
]);

const MACRO_TTL_MS = 45 * 60_000;
const MACRO_MIN_REFRESH_GAP_MS = 5 * 60_000;
const MACRO_RATE_LIMIT_COOLDOWN_MS = 35 * 60_000;
const MACRO_MAX_COOLDOWN_MS = 60 * 60_000;
const EARNINGS_TTL_MS = 30 * 60_000;
const NEWS_TTL_MS = 3 * 60_000;
const FETCH_TIMEOUT_MS = 5500;
const USER_AGENT = 'Mozilla/5.0 (compatible; TradingUltimatePro/1.0)';
const CALENDAR_CACHE_FILE = path.join(process.cwd(), 'data', 'calendar-cache.json');

interface PersistedCalendarCache {
  macroCache?: { data: ServerMacroEvent[]; updatedAt: number } | null;
  earningsCache?: { data: ServerEarningsEvent[]; updatedAt: number } | null;
  newsCache?: { data: ServerNewsItem[]; updatedAt: number } | null;
  macroCooldownUntil?: number;
}

let macroCache: { data: ServerMacroEvent[]; updatedAt: number } | null = null;
let earningsCache: { data: ServerEarningsEvent[]; updatedAt: number } | null = null;
let newsCache: { data: ServerNewsItem[]; updatedAt: number } | null = null;
let macroCooldownUntil = 0;

type LoadResult<T> = {
  data: T[];
  status: 'live' | 'cached' | 'unavailable';
  updatedAt: number | null;
};

let macroInFlight: Promise<LoadResult<ServerMacroEvent>> | null = null;
let earningsInFlight: Promise<LoadResult<ServerEarningsEvent>> | null = null;
let newsInFlight: Promise<LoadResult<ServerNewsItem>> | null = null;

function hydrateCalendarDiskCache(): void {
  try {
    if (!fs.existsSync(CALENDAR_CACHE_FILE)) return;
    const raw = fs.readFileSync(CALENDAR_CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as PersistedCalendarCache;
    if (
      parsed.macroCache &&
      Array.isArray(parsed.macroCache.data) &&
      typeof parsed.macroCache.updatedAt === 'number'
    ) {
      macroCache = parsed.macroCache;
    }
    if (
      parsed.earningsCache &&
      Array.isArray(parsed.earningsCache.data) &&
      typeof parsed.earningsCache.updatedAt === 'number'
    ) {
      earningsCache = parsed.earningsCache;
    }
    if (
      parsed.newsCache &&
      Array.isArray(parsed.newsCache.data) &&
      typeof parsed.newsCache.updatedAt === 'number'
    ) {
      newsCache = parsed.newsCache;
    }
    if (typeof parsed.macroCooldownUntil === 'number' && Number.isFinite(parsed.macroCooldownUntil)) {
      macroCooldownUntil = parsed.macroCooldownUntil;
    }
  } catch {
    // Ignore corrupt or unavailable disk cache on startup
  }
}

function persistCalendarDiskCache(): void {
  try {
    fs.mkdirSync(path.dirname(CALENDAR_CACHE_FILE), { recursive: true });
    const payload: PersistedCalendarCache = {
      macroCache,
      earningsCache,
      newsCache,
      macroCooldownUntil,
    };
    fs.writeFileSync(CALENDAR_CACHE_FILE, JSON.stringify(payload), 'utf8');
  } catch {
    // Ignore read-only filesystem or transient disk errors
  }
}

hydrateCalendarDiskCache();

const refreshRateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkCalendarRefreshRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = refreshRateBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    refreshRateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= 8) return false;
  bucket.count += 1;
  return true;
}

class HttpFetchError extends Error {
  status: number;
  retryAfterSec: number | null;

  constructor(status: number, retryAfterSec: number | null) {
    super(`HTTP ${status}`);
    this.name = 'HttpFetchError';
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

function parseRetryAfterSeconds(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds);
  }
  const targetMs = Date.parse(trimmed);
  if (Number.isFinite(targetMs)) {
    const diffSec = Math.ceil((targetMs - Date.now()) / 1000);
    return diffSec > 0 ? diffSec : null;
  }
  return null;
}

async function fetchTextWithTimeout(url: string, accept = '*/*'): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new HttpFetchError(res.status, parseRetryAfterSeconds(res.headers.get('retry-after')));
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&rsquo;|&lsquo;/g, "'")
    .replace(/&rdquo;|&ldquo;/g, '"')
    .replace(/&mdash;|&ndash;/g, '—')
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n >= 32 && n <= 126 ? String.fromCharCode(n) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeHttpUrl(raw: string): string {
  const cleaned = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return '';
}

function classifyMacroEvent(title: string, rawImpact: string): {
  kind: MacroEventKind;
  categoryLabel: string;
} {
  const t = title.toLowerCase();
  if (rawImpact.toLowerCase() === 'holiday' || t.includes('bank holiday')) {
    return { kind: 'HOLIDAY', categoryLabel: 'Market Holiday' };
  }
  if (
    /\b(fomc|federal funds|cash rate|overnight rate|official bank rate|main refinancing|deposit facility|monetary policy|rate statement|interest rate|policy rate|press conference|mpc|ecb |boj |boe |rba |rbnz |snb |boc |powell|lagarde|bailey|ueda|bullock|macklem|schlegel|central bank|fed chair|fed vice|rate decision|beige book|minutes)\b/i.test(
      t
    )
  ) {
    return { kind: 'CENTRAL_BANK', categoryLabel: 'Central Bank Decision' };
  }
  if (
    /\b(cpi|ppi|pce|inflation|hicp|consumer price|producer price|trimmed mean|import price|export price|gdp deflator|price index|wage price)\b/i.test(
      t
    )
  ) {
    return { kind: 'INFLATION', categoryLabel: 'Inflation Report' };
  }
  if (
    /\b(non-farm|nonfarm|payroll|unemployment|employment change|jobless|initial claims|continuing claims|jolts|adp |claimant count|average hourly earnings|labor force|labour|job ads|job advertisements|participation rate|layoffs)\b/i.test(
      t
    )
  ) {
    return { kind: 'EMPLOYMENT', categoryLabel: 'Employment Report' };
  }
  return { kind: 'GROWTH_MACRO', categoryLabel: 'Macro & Growth' };
}

function mapAffectedAssets(country: string, kind: MacroEventKind): {
  affectedAssets: string[];
  jumpModule: 'futures' | 'spot' | 'stocks' | 'p2p';
  jumpSymbol?: string;
  note: string;
} {
  const c = country.toUpperCase();
  if (c === 'USD') {
    if (kind === 'CENTRAL_BANK') {
      return {
        affectedAssets: ['BTCUSDT', 'ETHUSDT', 'SPY', 'QQQ', 'USDT/KES'],
        jumpModule: 'futures',
        jumpSymbol: 'BTCUSDT',
        note: 'US monetary policy drives DXY, global risk appetite, BTC perpetual volatility, and USD/KES flows.',
      };
    }
    if (kind === 'INFLATION') {
      return {
        affectedAssets: ['BTCUSDT', 'SPY', 'QQQ', 'GLD', 'USDT/KES'],
        jumpModule: 'futures',
        jumpSymbol: 'BTCUSDT',
        note: 'Hotter US inflation reprices Fed rate expectations higher; watch fast wicks at release.',
      };
    }
    if (kind === 'EMPLOYMENT') {
      return {
        affectedAssets: ['BTCUSDT', 'ETHUSDT', 'SPY', 'NVDA'],
        jumpModule: 'futures',
        jumpSymbol: 'BTCUSDT',
        note: 'US labor market surprises spark rapid liquidity sweeps across crypto futures and index ETFs.',
      };
    }
    return {
      affectedAssets: ['SPY', 'QQQ', 'BTCUSDT'],
      jumpModule: 'stocks',
      jumpSymbol: 'SPY',
      note: 'US macro growth indicator influencing Treasury yields, equities, and dollar liquidity.',
    };
  }
  if (c === 'EUR' || c === 'GBP' || c === 'CHF') {
    return {
      affectedAssets: ['BTCUSDT', 'ETHUSDT', 'SPY'],
      jumpModule: 'spot',
      jumpSymbol: 'BTCUSDT',
      note: `${c} policy and macro prints shift European yields and the DXY basket across global crypto.`,
    };
  }
  if (c === 'JPY') {
    return {
      affectedAssets: ['BTCUSDT', 'SOLUSDT', 'QQQ'],
      jumpModule: 'futures',
      jumpSymbol: 'BTCUSDT',
      note: 'Yen & BoJ rate shifts drive global carry-trade positioning across Nasdaq and crypto leverage.',
    };
  }
  if (c === 'CNY' || c === 'AUD' || c === 'NZD' || c === 'CAD') {
    return {
      affectedAssets: ['BTCUSDT', 'BNBUSDT', 'XLE'],
      jumpModule: 'spot',
      jumpSymbol: 'BTCUSDT',
      note: `${c} macro catalyst influencing commodities, Asia-Pacific session risk tone, and crypto volume.`,
    };
  }
  return {
    affectedAssets: ['BTCUSDT', 'SPY'],
    jumpModule: 'spot',
    jumpSymbol: 'BTCUSDT',
    note: 'Scheduled international macroeconomic release.',
  };
}

interface RawFairEconomyRow {
  title?: unknown;
  country?: unknown;
  date?: unknown;
  impact?: unknown;
  forecast?: unknown;
  previous?: unknown;
  actual?: unknown;
}

async function loadMacroCalendar(forceRefresh: boolean): Promise<LoadResult<ServerMacroEvent>> {
  const now = Date.now();
  const withinCacheTtl = Boolean(macroCache && now - macroCache.updatedAt < MACRO_TTL_MS);
  const withinManualGap = Boolean(
    macroCache && now - macroCache.updatedAt < MACRO_MIN_REFRESH_GAP_MS
  );

  if (now < macroCooldownUntil || (!forceRefresh && withinCacheTtl) || (forceRefresh && withinManualGap)) {
    if (macroCache) {
      return { data: macroCache.data, status: 'cached', updatedAt: macroCache.updatedAt };
    }
    return { data: [], status: 'unavailable', updatedAt: null };
  }

  if (macroInFlight) {
    return macroInFlight;
  }

  macroInFlight = (async (): Promise<LoadResult<ServerMacroEvent>> => {
    const fetchNow = Date.now();
    try {
      const rawText = await fetchTextWithTimeout(MACRO_URL, 'application/json');
      const parsed = JSON.parse(rawText) as unknown;
      if (!Array.isArray(parsed)) throw new Error('Unexpected macro payload');

      const seen = new Set<string>();
      const out: ServerMacroEvent[] = [];

      for (let i = 0; i < parsed.length; i++) {
        const row = parsed[i] as RawFairEconomyRow;
        const title = typeof row.title === 'string' ? row.title.trim() : '';
        const country = typeof row.country === 'string' ? row.country.trim().toUpperCase() : 'USD';
        const dateStr = typeof row.date === 'string' ? row.date.trim() : '';
        const rawImpact = typeof row.impact === 'string' ? row.impact.trim() : 'Low';
        if (!title || !dateStr) continue;

        const ts = Date.parse(dateStr);
        if (!Number.isFinite(ts)) continue;

        const dedupeKey = `${country}|${title}|${ts}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const impact: ServerImpactLevel =
          rawImpact.toLowerCase() === 'high'
            ? 'HIGH'
            : rawImpact.toLowerCase() === 'medium'
              ? 'MEDIUM'
              : 'LOW';

        const { kind, categoryLabel } = classifyMacroEvent(title, rawImpact);
        const mapped = mapAffectedAssets(country, kind);
        const forecast =
          typeof row.forecast === 'string' && row.forecast.trim() ? row.forecast.trim() : '—';
        const previous =
          typeof row.previous === 'string' && row.previous.trim() ? row.previous.trim() : '—';
        const actual =
          typeof row.actual === 'string' && row.actual.trim() ? row.actual.trim() : undefined;

        out.push({
          id: `ff-${country}-${ts}-${i}`,
          timestamp: ts,
          title,
          country,
          impact,
          kind,
          categoryLabel,
          forecast,
          previous,
          actual,
          affectedAssets: mapped.affectedAssets,
          jumpModule: mapped.jumpModule,
          jumpSymbol: mapped.jumpSymbol,
          note: mapped.note,
          source: 'FairEconomy Live',
          isLive: true,
        });
      }

      out.sort((a, b) => a.timestamp - b.timestamp);
      macroCache = { data: out, updatedAt: fetchNow };
      macroCooldownUntil = 0;
      persistCalendarDiskCache();
      return { data: out, status: 'live', updatedAt: fetchNow };
    } catch (err) {
      if (err instanceof HttpFetchError && (err.status === 429 || err.status === 403)) {
        const retryMs = err.retryAfterSec ? err.retryAfterSec * 1000 : MACRO_RATE_LIMIT_COOLDOWN_MS;
        const cooldownMs = Math.min(
          MACRO_MAX_COOLDOWN_MS,
          Math.max(MACRO_RATE_LIMIT_COOLDOWN_MS, retryMs)
        );
        macroCooldownUntil = Date.now() + cooldownMs;
        persistCalendarDiskCache();
      } else {
        macroCooldownUntil = Date.now() + 5 * 60_000;
      }

      if (macroCache) {
        return { data: macroCache.data, status: 'cached', updatedAt: macroCache.updatedAt };
      }
      return { data: [], status: 'unavailable', updatedAt: null };
    } finally {
      macroInFlight = null;
    }
  })();

  return macroInFlight;
}

function parseMarketCapUsd(raw: string): number {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function getUpcomingWeekdaysIso(count: number): string[] {
  const dates: string[] = [];
  const d = new Date();
  let guard = 0;
  while (dates.length < count && guard < 14) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) {
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(d.getUTCDate()).padStart(2, '0');
      dates.push(`${y}-${m}-${dd}`);
    }
    d.setUTCDate(d.getUTCDate() + 1);
    guard += 1;
  }
  return dates;
}

interface RawNasdaqRow {
  symbol?: unknown;
  name?: unknown;
  time?: unknown;
  marketCap?: unknown;
  epsForecast?: unknown;
  lastYearEPS?: unknown;
  fiscalQuarterEnding?: unknown;
  noOfEsts?: unknown;
}

async function loadEarningsCalendar(forceRefresh: boolean): Promise<LoadResult<ServerEarningsEvent>> {
  const now = Date.now();
  if (!forceRefresh && earningsCache && now - earningsCache.updatedAt < EARNINGS_TTL_MS) {
    return { data: earningsCache.data, status: 'cached', updatedAt: earningsCache.updatedAt };
  }
  if (earningsInFlight) {
    return earningsInFlight;
  }

  earningsInFlight = (async (): Promise<LoadResult<ServerEarningsEvent>> => {
    try {

  const dates = getUpcomingWeekdaysIso(5);
  const results = await Promise.allSettled(
    dates.map(async (dateIso) => {
      const txt = await fetchTextWithTimeout(
        `${NASDAQ_EARNINGS_BASE}${encodeURIComponent(dateIso)}`,
        'application/json'
      );
      const parsed = JSON.parse(txt) as { data?: { rows?: RawNasdaqRow[] | null } };
      const rows = Array.isArray(parsed?.data?.rows) ? parsed.data.rows : [];
      return { dateIso, rows };
    })
  );

  let anySuccess = false;
  const collected: ServerEarningsEvent[] = [];

  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    anySuccess = true;
    const { dateIso, rows } = res.value;
    const [yy, mm, dd] = dateIso.split('-').map(Number);

    for (const r of rows) {
      const symbol = typeof r.symbol === 'string' ? r.symbol.trim().toUpperCase() : '';
      const name = typeof r.name === 'string' ? r.name.trim() : '';
      if (!symbol || !name) continue;

      const marketCapRaw = typeof r.marketCap === 'string' ? r.marketCap.trim() : '';
      const marketCapUsd = parseMarketCapUsd(marketCapRaw);
      const inAppWatchlist = APP_STOCK_SYMBOLS.has(symbol);

      // Keep notable companies (>= $1B cap) or anything in app watchlist
      if (!inAppWatchlist && marketCapUsd < 1_000_000_000) continue;

      const rawTime = typeof r.time === 'string' ? r.time.toLowerCase() : '';
      let session: ServerEarningsEvent['session'] = 'TBD';
      let sessionLabel = 'Time TBD';
      // Standard US Eastern (winter EST = UTC-5) mapped to exact UTC hour
      let utcHour = 14;
      let utcMin = 30;
      if (rawTime.includes('pre-market')) {
        session = 'PRE_MARKET';
        sessionLabel = 'Before Market Open';
        utcHour = 12;
        utcMin = 30; // 07:30 EST = 15:30 EAT
      } else if (rawTime.includes('after-hours')) {
        session = 'AFTER_HOURS';
        sessionLabel = 'After Market Close';
        utcHour = 21;
        utcMin = 5; // 16:05 EST = 00:05 EAT (+1 day)
      } else if (rawTime.includes('during')) {
        session = 'DURING_HOURS';
        sessionLabel = 'During Session';
        utcHour = 16;
        utcMin = 0; // 11:00 EST = 19:00 EAT
      }

      const timestamp = Date.UTC(yy, mm - 1, dd, utcHour, utcMin, 0, 0);
      const impact: ServerImpactLevel =
        inAppWatchlist || marketCapUsd >= 25_000_000_000
          ? 'HIGH'
          : marketCapUsd >= 5_000_000_000
            ? 'MEDIUM'
            : 'LOW';

      const epsForecast =
        typeof r.epsForecast === 'string' && r.epsForecast.trim() && r.epsForecast !== 'N/A'
          ? r.epsForecast.trim()
          : '—';
      const lastYearEps =
        typeof r.lastYearEPS === 'string' && r.lastYearEPS.trim() && r.lastYearEPS !== 'N/A'
          ? r.lastYearEPS.trim()
          : '—';
      const fiscalQuarter =
        typeof r.fiscalQuarterEnding === 'string' ? r.fiscalQuarterEnding.trim() : '—';
      const numEstimates =
        typeof r.noOfEsts === 'string' && r.noOfEsts.trim() ? r.noOfEsts.trim() : '—';

      collected.push({
        id: `earn-${dateIso}-${symbol}`,
        timestamp,
        dateIso,
        symbol,
        name,
        session,
        sessionLabel,
        marketCapRaw: marketCapRaw || '—',
        marketCapUsd,
        epsForecast,
        lastYearEps,
        fiscalQuarter,
        numEstimates,
        impact,
        inAppWatchlist,
        source: 'Nasdaq Live',
      });
    }
  }

  if (anySuccess) {
    // Sort chronologically by date, then biggest market cap first; cap at 60 items
    collected.sort((a, b) => {
      if (a.dateIso !== b.dateIso) return a.dateIso.localeCompare(b.dateIso);
      if (a.inAppWatchlist !== b.inAppWatchlist) return a.inAppWatchlist ? -1 : 1;
      return b.marketCapUsd - a.marketCapUsd;
    });
    const trimmed = collected.slice(0, 60);
    earningsCache = { data: trimmed, updatedAt: now };
    persistCalendarDiskCache();
    return { data: trimmed, status: 'live', updatedAt: now };
  }

  if (earningsCache) {
    return { data: earningsCache.data, status: 'cached', updatedAt: earningsCache.updatedAt };
  }
  return { data: [], status: 'unavailable', updatedAt: null };
    } finally {
      earningsInFlight = null;
    }
  })();

  return earningsInFlight;
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = block.match(re);
  return m ? m[1] : '';
}

function classifyNews(title: string, summary: string, defaultTopic: NewsTopicKind): {
  topic: NewsTopicKind;
  topicLabel: string;
  urgency: 'BREAKING' | 'HIGH' | 'NORMAL';
  tickers: string[];
} {
  const text = `${title} ${summary}`;
  const lower = text.toLowerCase();

  let topic: NewsTopicKind = defaultTopic;
  if (
    /\b(fed|fomc|powell|ecb|lagarde|boe|boj|central bank|rate cut|rate hike|interest rate|monetary policy|cbk)\b/i.test(
      lower
    )
  ) {
    topic = 'CENTRAL_BANK';
  } else if (
    /\b(cpi|ppi|pce|inflation|payroll|jobs report|unemployment|jobless|labor market|wage growth)\b/i.test(
      lower
    )
  ) {
    topic = 'INFLATION_JOBS';
  } else if (
    /\b(earnings|eps|revenue beat|guidance|quarterly results|profit jumps|profit drops|fiscal q[1-4])\b/i.test(
      lower
    )
  ) {
    topic = 'EARNINGS';
  } else if (
    /\b(bitcoin|btc|ethereum|eth|crypto|solana|binance|stablecoin|usdt|etf inflows|altcoin|blockchain)\b/i.test(
      lower
    )
  ) {
    topic = 'CRYPTO';
  }

  const labelMap: Record<NewsTopicKind, string> = {
    CENTRAL_BANK: 'Central Bank',
    INFLATION_JOBS: 'Inflation & Jobs',
    EARNINGS: 'Earnings',
    CRYPTO: 'Crypto',
    EQUITIES: 'Equities',
    MACRO_FX: 'FX & Macro',
  };

  const urgency: 'BREAKING' | 'HIGH' | 'NORMAL' =
    /\b(breaking|urgent|surprise|emergency|plunge|surge|slump|soar|alert|halted)\b/i.test(title)
      ? 'BREAKING'
      : topic === 'CENTRAL_BANK' ||
          topic === 'INFLATION_JOBS' ||
          /\b(fomc|rate decision|cpi|payroll|tariffs|recession|treasury|bitcoin|nvidia|apple|earnings)\b/i.test(
            title
          )
        ? 'HIGH'
        : 'NORMAL';

  const tickerCandidates: string[] = [];
  if (/\b(bitcoin|btc)\b/i.test(text)) tickerCandidates.push('BTC');
  if (/\b(ethereum|eth)\b/i.test(text)) tickerCandidates.push('ETH');
  if (/\b(solana|sol)\b/i.test(text)) tickerCandidates.push('SOL');
  if (/\b(nvidia|nvda)\b/i.test(text)) tickerCandidates.push('NVDA');
  if (/\b(apple|aapl)\b/i.test(text)) tickerCandidates.push('AAPL');
  if (/\b(tesla|tsla)\b/i.test(text)) tickerCandidates.push('TSLA');
  if (/\b(microsoft|msft)\b/i.test(text)) tickerCandidates.push('MSFT');
  if (/\b(s&p 500|spy|nasdaq|qqq|wall street)\b/i.test(text)) tickerCandidates.push('SPY');
  if (/\b(kenya|shilling|nairobi|safaricom|cbk)\b/i.test(text)) tickerCandidates.push('KES');
  if (/\b(gold|bullion)\b/i.test(text)) tickerCandidates.push('GLD');
  if (/\b(oil|crude|opec|brent)\b/i.test(text)) tickerCandidates.push('XLE');

  return {
    topic,
    topicLabel: labelMap[topic],
    urgency,
    tickers: tickerCandidates.slice(0, 4),
  };
}

async function loadMarketNews(forceRefresh: boolean): Promise<LoadResult<ServerNewsItem>> {
  const now = Date.now();
  if (!forceRefresh && newsCache && now - newsCache.updatedAt < NEWS_TTL_MS) {
    return { data: newsCache.data, status: 'cached', updatedAt: newsCache.updatedAt };
  }
  if (newsInFlight) {
    return newsInFlight;
  }

  newsInFlight = (async (): Promise<LoadResult<ServerNewsItem>> => {
    try {

  const results = await Promise.allSettled(
    NEWS_FEEDS.map(async (feed) => {
      const xml = await fetchTextWithTimeout(feed.url, 'application/rss+xml, application/xml, text/xml');
      const items: ServerNewsItem[] = [];
      const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
      let match: RegExpExecArray | null;
      let count = 0;

      while ((match = itemRegex.exec(xml)) !== null && count < 12) {
        const block = match[1];
        const title = decodeHtmlEntities(extractXmlTag(block, 'title')).slice(0, 180);
        const link = sanitizeHttpUrl(extractXmlTag(block, 'link'));
        const summary = decodeHtmlEntities(extractXmlTag(block, 'description')).slice(0, 260);
        const pubRaw = decodeHtmlEntities(
          extractXmlTag(block, 'pubDate') || extractXmlTag(block, 'dc:date')
        );
        if (!title || !link) continue;

        const parsedDate = Date.parse(pubRaw);
        const publishedAt = Number.isFinite(parsedDate) ? parsedDate : now - count * 60_000;
        const meta = classifyNews(title, summary, feed.defaultTopic);

        items.push({
          id: `news-${feed.source.toLowerCase().replace(/\s+/g, '-')}-${count}-${publishedAt}`,
          title,
          summary: summary === title ? '' : summary,
          link,
          source: feed.source,
          publishedAt,
          topic: meta.topic,
          topicLabel: meta.topicLabel,
          urgency: meta.urgency,
          tickers: meta.tickers,
        });
        count += 1;
      }
      return items;
    })
  );

  let anySuccess = false;
  const dedupe = new Set<string>();
  const all: ServerNewsItem[] = [];

  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    anySuccess = true;
    for (const item of res.value) {
      const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 56);
      if (!key || dedupe.has(key)) continue;
      dedupe.add(key);
      all.push(item);
    }
  }

  if (anySuccess) {
    all.sort((a, b) => b.publishedAt - a.publishedAt);
    const trimmed = all.slice(0, 48);
    newsCache = { data: trimmed, updatedAt: now };
    persistCalendarDiskCache();
    return { data: trimmed, status: 'live', updatedAt: now };
  }

  if (newsCache) {
    return { data: newsCache.data, status: 'cached', updatedAt: newsCache.updatedAt };
  }
  return { data: [], status: 'unavailable', updatedAt: null };
    } finally {
      newsInFlight = null;
    }
  })();

  return newsInFlight;
}

export async function getEconomicCalendarFeed(forceRefresh = false): Promise<CalendarFeedPayload> {
  const [macro, earnings, news] = await Promise.all([
    loadMacroCalendar(forceRefresh),
    loadEarningsCalendar(forceRefresh),
    loadMarketNews(forceRefresh),
  ]);

  return {
    ok: true,
    fetchedAt: Date.now(),
    macroUpdatedAt: macro.updatedAt,
    earningsUpdatedAt: earnings.updatedAt,
    newsUpdatedAt: news.updatedAt,
    nextAutoRefreshSec: 300,
    sources: {
      macro: macro.status,
      earnings: earnings.status,
      news: news.status,
    },
    macroEvents: macro.data,
    earningsEvents: earnings.data,
    newsItems: news.data,
  };
}
