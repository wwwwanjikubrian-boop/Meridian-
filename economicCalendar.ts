import { ModuleId } from '../types/trading';
import { buildLocalEconomicCalendar } from './proEngines';

export type CalendarDisplayTz = 'EAT' | 'LOCAL' | 'UTC';

export type MacroEventKind =
  | 'CENTRAL_BANK'
  | 'INFLATION'
  | 'EMPLOYMENT'
  | 'GROWTH_MACRO'
  | 'EARNINGS'
  | 'CRYPTO_FUNDING'
  | 'HOLIDAY';

export type ImpactLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export interface UnifiedCalendarEvent {
  id: string;
  timestamp: number; // UTC epoch ms
  title: string;
  country: string; // USD, KES, EUR, GBP, JPY, CAD, AUD, CHF, NZD, CNY, CRYPTO
  impact: ImpactLevel;
  kind: MacroEventKind;
  categoryLabel: string;
  forecast: string;
  previous: string;
  actual?: string;
  affectedAssets: string[];
  jumpModule: ModuleId;
  jumpSymbol?: string;
  note: string;
  source: string;
  isLive: boolean;
  // Earnings-specific metadata when kind === 'EARNINGS'
  earningsMeta?: {
    symbol: string;
    sessionLabel: string;
    marketCapRaw: string;
    marketCapUsd: number;
    fiscalQuarter: string;
    numEstimates: string;
  };
}

export type NewsTopicKind =
  | 'CENTRAL_BANK'
  | 'INFLATION_JOBS'
  | 'EARNINGS'
  | 'CRYPTO'
  | 'EQUITIES'
  | 'MACRO_FX';

export interface MarketNewsItem {
  id: string;
  title: string;
  summary: string;
  link: string;
  source: string;
  publishedAt: number;
  topic: NewsTopicKind;
  topicLabel: string;
  urgency: 'BREAKING' | 'HIGH' | 'NORMAL';
  tickers: string[];
}

export interface ServerCalendarResponse {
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
  macroEvents: Array<Omit<UnifiedCalendarEvent, 'jumpModule'> & { jumpModule: ModuleId }>;
  earningsEvents: Array<{
    id: string;
    timestamp: number;
    dateIso: string;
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
    impact: ImpactLevel;
    inAppWatchlist: boolean;
    source: string;
  }>;
  newsItems: MarketNewsItem[];
}

export type AlertLeadMinutes = 60 | 30 | 15 | 5 | 0;

export interface CalendarAlertSettings {
  autoFollowEnabled: boolean;
  followAllHighImpact: boolean;
  followCentralBanks: boolean;
  followInflation: boolean;
  followEmployment: boolean;
  followMajorEarnings: boolean;
  followHeldPortfolio: boolean;
  followMediumImpact: boolean;
  followBinanceFunding: boolean;
  leadMinutes: AlertLeadMinutes[];
  soundEnabled: boolean;
  browserNotifyEnabled: boolean;
  displayTz: CalendarDisplayTz;
}

export interface FiredCalendarAlert {
  id: string;
  dedupeKey: string;
  eventId: string;
  title: string;
  country: string;
  impact: ImpactLevel;
  kind: MacroEventKind;
  leadMinutes: AlertLeadMinutes;
  eventTimestamp: number;
  firedAt: number;
  affectedAssets: string[];
  jumpModule: ModuleId;
  jumpSymbol?: string;
  isTest?: boolean;
}

export const DEFAULT_ALERT_SETTINGS: CalendarAlertSettings = {
  autoFollowEnabled: true,
  followAllHighImpact: true,
  followCentralBanks: true,
  followInflation: true,
  followEmployment: true,
  followMajorEarnings: true,
  followHeldPortfolio: true,
  followMediumImpact: false,
  followBinanceFunding: false,
  leadMinutes: [30, 15, 5],
  soundEnabled: true,
  browserNotifyEnabled: false,
  displayTz: 'EAT',
};

const SETTINGS_KEY = 'tup_econ_alert_settings_v1';
const BOOKMARKS_KEY = 'tup_calendar_bookmarks_v1';
const MUTED_KEY = 'tup_calendar_muted_v1';
const FIRED_LOG_KEY = 'tup_econ_fired_alerts_v1';

export const EAT_IANA = 'Africa/Nairobi';

export function resolveTzName(tz: CalendarDisplayTz): string | undefined {
  if (tz === 'EAT') return EAT_IANA;
  if (tz === 'UTC') return 'UTC';
  return undefined; // browser device local
}

export function getTzLabel(tz: CalendarDisplayTz): string {
  if (tz === 'EAT') return 'EAT (UTC+3)';
  if (tz === 'UTC') return 'UTC';
  try {
    const offMin = -new Date().getTimezoneOffset();
    const sign = offMin >= 0 ? '+' : '-';
    const hh = Math.floor(Math.abs(offMin) / 60);
    const mm = Math.abs(offMin) % 60;
    return mm === 0 ? `Local (UTC${sign}${hh})` : `Local (UTC${sign}${hh}:${String(mm).padStart(2, '0')})`;
  } catch {
    return 'Local';
  }
}

export function getTzShort(tz: CalendarDisplayTz): string {
  if (tz === 'EAT') return 'EAT';
  if (tz === 'UTC') return 'UTC';
  return 'LOC';
}

export function formatTimeInTz(ts: number, tz: CalendarDisplayTz, withSeconds = false): string {
  if (!Number.isFinite(ts)) return withSeconds ? '--:--:--' : '--:--';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: resolveTzName(tz),
      hour: '2-digit',
      minute: '2-digit',
      second: withSeconds ? '2-digit' : undefined,
      hour12: false,
    }).format(new Date(ts));
  } catch {
    // Pure UTC+3 fallback for EAT if Intl zone missing
    const shifted = tz === 'EAT' ? new Date(ts + 3 * 3600_000) : new Date(ts);
    const hh = String(shifted.getUTCHours()).padStart(2, '0');
    const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
    const ss = String(shifted.getUTCSeconds()).padStart(2, '0');
    return withSeconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
  }
}

export function formatDateKeyInTz(ts: number, tz: CalendarDisplayTz): string {
  if (!Number.isFinite(ts)) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: resolveTzName(tz),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(ts));
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    const shifted = tz === 'EAT' ? new Date(ts + 3 * 3600_000) : new Date(ts);
    return shifted.toISOString().slice(0, 10);
  }
}

export function formatDayHeadingInTz(
  ts: number,
  nowMs: number,
  tz: CalendarDisplayTz
): { label: string; isToday: boolean } {
  const key = formatDateKeyInTz(ts, tz);
  const todayKey = formatDateKeyInTz(nowMs, tz);
  const tmrwKey = formatDateKeyInTz(nowMs + 86_400_000, tz);
  const yestKey = formatDateKeyInTz(nowMs - 86_400_000, tz);
  let base: string;
  try {
    base = new Intl.DateTimeFormat('en-US', {
      timeZone: resolveTzName(tz),
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(ts));
  } catch {
    base = key;
  }
  const prefix =
    key === todayKey
      ? 'Today · '
      : key === tmrwKey
        ? 'Tomorrow · '
        : key === yestKey
          ? 'Yesterday · '
          : '';
  return { label: `${prefix}${base}`, isToday: key === todayKey };
}

export function formatDateTimeInTz(ts: number, tz: CalendarDisplayTz): string {
  if (!Number.isFinite(ts)) return '—';
  try {
    const d = new Intl.DateTimeFormat('en-US', {
      timeZone: resolveTzName(tz),
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ts));
    return `${d} ${getTzShort(tz)}`;
  } catch {
    return `${formatTimeInTz(ts, tz)} ${getTzShort(tz)}`;
  }
}

export function formatRelativeAge(ts: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  return `${days}d ago`;
}

export function formatPreciseCountdown(diffMs: number): string {
  if (!Number.isFinite(diffMs)) return '—';
  if (diffMs <= 0) {
    const agoMin = Math.floor(Math.abs(diffMs) / 60_000);
    if (agoMin < 1) return 'JUST NOW';
    if (agoMin < 60) return `${agoMin}m ago`;
    const agoHr = Math.floor(agoMin / 60);
    if (agoHr < 24) return `${agoHr}h ago`;
    return `${Math.floor(agoHr / 24)}d ago`;
  }
  const totalSec = Math.floor(diffMs / 1000);
  const d = Math.floor(totalSec / 86_400);
  const h = Math.floor((totalSec % 86_400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `in ${d}d ${h}h`;
  if (h > 0) return `in ${h}h ${String(m).padStart(2, '0')}m`;
  return `in ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

export function loadAlertSettings(): CalendarAlertSettings {
  try {
    if (typeof window === 'undefined') return DEFAULT_ALERT_SETTINGS;
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_ALERT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<CalendarAlertSettings>;
    const validLeads: AlertLeadMinutes[] = [60, 30, 15, 5, 0];
    const leadMinutes = Array.isArray(parsed.leadMinutes)
      ? parsed.leadMinutes.filter((n): n is AlertLeadMinutes =>
          validLeads.includes(n as AlertLeadMinutes)
        )
      : DEFAULT_ALERT_SETTINGS.leadMinutes;
    const displayTz: CalendarDisplayTz =
      parsed.displayTz === 'LOCAL' || parsed.displayTz === 'UTC' || parsed.displayTz === 'EAT'
        ? parsed.displayTz
        : 'EAT';
    return {
      ...DEFAULT_ALERT_SETTINGS,
      ...parsed,
      leadMinutes: leadMinutes.length > 0 ? leadMinutes : [30, 15, 5],
      displayTz,
    };
  } catch {
    return DEFAULT_ALERT_SETTINGS;
  }
}

export function saveAlertSettings(s: CalendarAlertSettings): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // ignore storage errors
  }
}

export function loadStringList(key: string): string[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 150)
      : [];
  } catch {
    return [];
  }
}

export function saveStringList(key: string, list: string[]): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, JSON.stringify(list.slice(0, 150)));
  } catch {
    // ignore
  }
}

export const loadBookmarks = () => loadStringList(BOOKMARKS_KEY);
export const saveBookmarks = (list: string[]) => saveStringList(BOOKMARKS_KEY, list);
export const loadMutedIds = () => loadStringList(MUTED_KEY);
export const saveMutedIds = (list: string[]) => saveStringList(MUTED_KEY, list);

export function loadFiredAlerts(): FiredCalendarAlert[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(FIRED_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is FiredCalendarAlert => x && typeof x.dedupeKey === 'string')
      .slice(0, 80);
  } catch {
    return [];
  }
}

export function saveFiredAlerts(items: FiredCalendarAlert[]): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(FIRED_LOG_KEY, JSON.stringify(items.slice(0, 80)));
  } catch {
    // ignore
  }
}

/** Synthesizes a clean, subtle dual-tone trading alert chime using Web Audio API. */
export function playEventAlertChime(isHighImpact = true): void {
  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = isHighImpact ? [784, 1046.5, 1318.5] : [659.25, 880];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.3);
    });

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 900);
  } catch {
    // Gracefully ignore autoplay-blocked audio context
  }
}

/** Determine whether an event overlaps any symbol the user currently holds. */
export function getPortfolioOverlap(
  event: UnifiedCalendarEvent,
  heldSymbols: Set<string>
): string[] {
  if (heldSymbols.size === 0) return [];
  const hits: string[] = [];
  for (const raw of event.affectedAssets) {
    const clean = raw.toUpperCase();
    if (heldSymbols.has(clean)) {
      hits.push(clean);
    } else if (clean.endsWith('USDT') && heldSymbols.has(clean.replace('USDT', ''))) {
      hits.push(clean);
    }
  }
  if (event.earningsMeta && heldSymbols.has(event.earningsMeta.symbol.toUpperCase())) {
    if (!hits.includes(event.earningsMeta.symbol.toUpperCase())) {
      hits.push(event.earningsMeta.symbol.toUpperCase());
    }
  }
  return hits;
}

/** Decide whether the automatic alert engine should follow an event. */
export function isEventFollowed(params: {
  event: UnifiedCalendarEvent;
  settings: CalendarAlertSettings;
  bookmarks: Set<string>;
  muted: Set<string>;
  heldSymbols: Set<string>;
}): { followed: boolean; reason: string } {
  const { event, settings, bookmarks, muted, heldSymbols } = params;
  if (muted.has(event.id)) return { followed: false, reason: 'Muted' };
  if (bookmarks.has(event.id)) return { followed: true, reason: 'Starred' };
  if (!settings.autoFollowEnabled) return { followed: false, reason: '' };
  if (event.kind === 'HOLIDAY') return { followed: false, reason: '' };

  if (event.kind === 'CRYPTO_FUNDING') {
    return settings.followBinanceFunding
      ? { followed: true, reason: 'Auto · Funding' }
      : { followed: false, reason: '' };
  }

  if (settings.followHeldPortfolio) {
    const hits = getPortfolioOverlap(event, heldSymbols);
    if (hits.length > 0 && (event.impact === 'HIGH' || event.kind === 'EARNINGS')) {
      return { followed: true, reason: `Auto · Holds ${hits[0]}` };
    }
  }

  if (event.kind === 'CENTRAL_BANK' && settings.followCentralBanks && event.impact !== 'LOW') {
    return { followed: true, reason: 'Auto · Central Bank' };
  }
  if (event.kind === 'INFLATION' && settings.followInflation && event.impact === 'HIGH') {
    return { followed: true, reason: 'Auto · Inflation' };
  }
  if (event.kind === 'EMPLOYMENT' && settings.followEmployment && event.impact === 'HIGH') {
    return { followed: true, reason: 'Auto · Employment' };
  }
  if (event.kind === 'EARNINGS' && settings.followMajorEarnings && event.impact === 'HIGH') {
    return { followed: true, reason: 'Auto · Major Earnings' };
  }
  if (settings.followAllHighImpact && event.impact === 'HIGH') {
    return { followed: true, reason: 'Auto · High Impact' };
  }
  if (settings.followMediumImpact && event.impact === 'MEDIUM') {
    return { followed: true, reason: 'Auto · Medium' };
  }

  return { followed: false, reason: '' };
}

/** Merge live server macro + earnings feeds with live Binance 8h funding + Kenya CBK/KNBS anchors. */
export function mergeUnifiedCalendarEvents(params: {
  serverFeed: ServerCalendarResponse | null;
  nowMs: number;
  liveNextFundingMs?: number | null;
  btcFundingRate?: number;
}): {
  macroAndFunding: UnifiedCalendarEvent[];
  earnings: UnifiedCalendarEvent[];
  allEvents: UnifiedCalendarEvent[];
} {
  const { serverFeed, nowMs, liveNextFundingMs, btcFundingRate } = params;

  // Build local schedule for Binance live 8h funding slots + Kenya CBK/KNBS local anchors
  // (plus fallback global macro ONLY if live server macro feed is unavailable)
  const localBuilt = buildLocalEconomicCalendar(nowMs, liveNextFundingMs, btcFundingRate);
  const hasLiveMacro = Boolean(serverFeed && serverFeed.macroEvents.length > 0);

  const mappedLocal: UnifiedCalendarEvent[] = localBuilt
    .filter((ev) => {
      if (ev.isLiveExchangeEvent) return true; // Always include live Binance 8h funding!
      if (ev.region === 'KES') return true; // Always include Kenya CBK/KNBS catalysts!
      return !hasLiveMacro; // Fallback global macro only if upstream offline
    })
    .map((ev) => {
      const catLower = ev.category.toLowerCase();
      const titleLower = ev.title.toLowerCase();
      let kind: MacroEventKind = 'GROWTH_MACRO';
      if (ev.isLiveExchangeEvent) kind = 'CRYPTO_FUNDING';
      else if (catLower.includes('central') || titleLower.includes('cbk') || titleLower.includes('mpc') || titleLower.includes('rate')) {
        kind = 'CENTRAL_BANK';
      } else if (catLower.includes('inflation') || titleLower.includes('cpi') || titleLower.includes('pce')) {
        kind = 'INFLATION';
      } else if (catLower.includes('job') || catLower.includes('employ') || titleLower.includes('payroll')) {
        kind = 'EMPLOYMENT';
      }
      return {
        id: ev.id,
        timestamp: ev.timestamp,
        title: ev.title,
        country: ev.region,
        impact: ev.impact,
        kind,
        categoryLabel: ev.isLiveExchangeEvent
          ? 'Binance Funding'
          : ev.region === 'KES'
            ? 'Kenya Macro (CBK/KNBS)'
            : ev.category,
        forecast: ev.forecast,
        previous: ev.previous,
        actual: ev.actual,
        affectedAssets: ev.affectedAssets,
        jumpModule: ev.jumpModule,
        jumpSymbol: ev.jumpSymbol,
        note: ev.note,
        source: ev.isLiveExchangeEvent
          ? 'Binance Futures'
          : ev.region === 'KES'
            ? 'CBK / KNBS Schedule'
            : 'Rolling Schedule',
        isLive: Boolean(ev.isLiveExchangeEvent),
      };
    });

  const serverMacro: UnifiedCalendarEvent[] = (serverFeed?.macroEvents ?? []).map((ev) => ({
    ...ev,
  }));

  const macroAndFunding = [...serverMacro, ...mappedLocal].sort(
    (a, b) => a.timestamp - b.timestamp
  );

  const earnings: UnifiedCalendarEvent[] = (serverFeed?.earningsEvents ?? []).map((e) => ({
    id: e.id,
    timestamp: e.timestamp,
    title: `${e.symbol} · ${e.name} Earnings (${e.fiscalQuarter})`,
    country: 'USD',
    impact: e.impact,
    kind: 'EARNINGS',
    categoryLabel: e.sessionLabel,
    forecast: e.epsForecast !== '—' ? `EPS ${e.epsForecast}` : '—',
    previous: e.lastYearEps !== '—' ? `EPS ${e.lastYearEps}` : '—',
    affectedAssets: [e.symbol, 'SPY', 'QQQ'],
    jumpModule: 'stocks',
    jumpSymbol: e.symbol,
    note: `Market Cap ${e.marketCapRaw} · ${e.numEstimates} analyst estimate(s) · ${e.sessionLabel}`,
    source: e.source,
    isLive: true,
    earningsMeta: {
      symbol: e.symbol,
      sessionLabel: e.sessionLabel,
      marketCapRaw: e.marketCapRaw,
      marketCapUsd: e.marketCapUsd,
      fiscalQuarter: e.fiscalQuarter,
      numEstimates: e.numEstimates,
    },
  }));

  const allEvents = [...macroAndFunding, ...earnings].sort((a, b) => a.timestamp - b.timestamp);

  return { macroAndFunding, earnings, allEvents };
}

export const CENTRAL_BANK_PROFILES: ReadonlyArray<{
  code: string;
  country: string;
  bank: string;
  policyRate: string;
  stance: 'Easing' | 'Hold / Cautious' | 'Tightening';
  note: string;
}> = [
  { code: 'FED', country: 'USD', bank: 'Federal Reserve (FOMC)', policyRate: '3.75% – 4.00%', stance: 'Hold / Cautious', note: 'Primary driver for BTC, US equities & USD/KES' },
  { code: 'CBK', country: 'KES', bank: 'Central Bank of Kenya (MPC)', policyRate: '10.00%', stance: 'Easing', note: 'Sets KSh T-bill yields, NSE bank margins & P2P flow' },
  { code: 'ECB', country: 'EUR', bank: 'European Central Bank', policyRate: '2.25%', stance: 'Hold / Cautious', note: 'Deposit facility & Eurozone inflation mandate' },
  { code: 'BOE', country: 'GBP', bank: 'Bank of England (MPC)', policyRate: '3.75%', stance: 'Hold / Cautious', note: 'Services CPI & UK labor market driven' },
  { code: 'BOJ', country: 'JPY', bank: 'Bank of Japan', policyRate: '0.75%', stance: 'Tightening', note: 'Yen carry-trade sensitivity for Nasdaq & crypto' },
  { code: 'BOC', country: 'CAD', bank: 'Bank of Canada', policyRate: '2.50%', stance: 'Hold / Cautious', note: 'North American trade & energy linkage' },
  { code: 'RBA', country: 'AUD', bank: 'Reserve Bank of Australia', policyRate: '3.60%', stance: 'Hold / Cautious', note: 'Asia-Pacific commodity & trimmed CPI watch' },
  { code: 'SNB', country: 'CHF', bank: 'Swiss National Bank', policyRate: '0.25%', stance: 'Hold / Cautious', note: 'Safe-haven FX & liquidity proxy' },
];
