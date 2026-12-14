import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  BellOff,
  BellRing,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Globe2,
  Landmark,
  Newspaper,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ModuleId } from '../types/trading';
import { TradingStore } from '../store/useTradingStore';
import {
  EconomicCalendarController,
  useEconomicCalendar,
} from '../hooks/useEconomicCalendar';
import {
  AlertLeadMinutes,
  CENTRAL_BANK_PROFILES,
  CalendarDisplayTz,
  ImpactLevel,
  MacroEventKind,
  NewsTopicKind,
  UnifiedCalendarEvent,
  formatDateKeyInTz,
  formatDateTimeInTz,
  formatDayHeadingInTz,
  formatPreciseCountdown,
  formatRelativeAge,
  formatTimeInTz,
  getTzLabel,
  getTzShort,
} from '../utils/economicCalendar';
import { downloadCsv } from '../utils/format';

interface EconomicCalendarProps {
  store: TradingStore;
  calendar?: EconomicCalendarController;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
  compactHeader?: boolean;
}

type CalTab = 'macro' | 'central-banks' | 'earnings' | 'news' | 'alerts';

const LEAD_OPTIONS: Array<{ value: AlertLeadMinutes; label: string }> = [
  { value: 60, label: '60m before' },
  { value: 30, label: '30m before' },
  { value: 15, label: '15m before' },
  { value: 5, label: '5m before' },
  { value: 0, label: 'At release' },
];

const TZ_OPTIONS: Array<{ id: CalendarDisplayTz; label: string }> = [
  { id: 'EAT', label: 'EAT (UTC+3)' },
  { id: 'LOCAL', label: 'Device Local' },
  { id: 'UTC', label: 'UTC' },
];

function impactBadgeCls(impact: ImpactLevel): string {
  if (impact === 'HIGH') return 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/35';
  if (impact === 'MEDIUM') return 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30';
  return 'bg-white/[0.06] text-[#9DA7B5] border-white/[0.1]';
}

function kindBadgeMeta(kind: MacroEventKind): { label: string; cls: string } {
  switch (kind) {
    case 'CENTRAL_BANK':
      return {
        label: 'Central Bank',
        cls: 'bg-[#A78BFA]/15 text-[#C4B5FD] border-[#A78BFA]/30',
      };
    case 'INFLATION':
      return {
        label: 'Inflation',
        cls: 'bg-[#F6465D]/12 text-[#FDA4AF] border-[#F6465D]/25',
      };
    case 'EMPLOYMENT':
      return {
        label: 'Employment',
        cls: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
      };
    case 'EARNINGS':
      return {
        label: 'Earnings',
        cls: 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30',
      };
    case 'CRYPTO_FUNDING':
      return {
        label: 'Funding',
        cls: 'bg-[#0ECB81]/12 text-[#0ECB81] border-[#0ECB81]/25',
      };
    case 'HOLIDAY':
      return {
        label: 'Holiday',
        cls: 'bg-white/[0.05] text-[#94A3B8] border-white/[0.1]',
      };
    default:
      return {
        label: 'Macro',
        cls: 'bg-white/[0.05] text-[#CBD5E1] border-white/[0.1]',
      };
  }
}

function newsTopicCls(topic: NewsTopicKind): string {
  switch (topic) {
    case 'CENTRAL_BANK':
      return 'bg-[#A78BFA]/15 text-[#C4B5FD] border-[#A78BFA]/30';
    case 'INFLATION_JOBS':
      return 'bg-[#F6465D]/12 text-[#FDA4AF] border-[#F6465D]/25';
    case 'EARNINGS':
      return 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30';
    case 'CRYPTO':
      return 'bg-[#0ECB81]/12 text-[#0ECB81] border-[#0ECB81]/25';
    case 'EQUITIES':
      return 'bg-[#38BDF8]/12 text-[#7DD3FC] border-[#38BDF8]/25';
    default:
      return 'bg-white/[0.06] text-[#CBD5E1] border-white/[0.1]';
  }
}

const EconomicCalendarBody: React.FC<{
  cal: EconomicCalendarController;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
  compactHeader?: boolean;
}> = ({ cal, onJumpToModule, compactHeader }) => {
  // Isolated 1-second live clock for crisp EAT seconds & event countdowns
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const [activeTab, setActiveTab] = useState<CalTab>('macro');

  // Macro filters
  const [windowFilter, setWindowFilter] = useState<'TODAY' | 'UPCOMING' | 'PAST' | 'ALL'>('UPCOMING');
  const [kindFilter, setKindFilter] = useState<'ALL' | MacroEventKind>('ALL');
  const [impactFilter, setImpactFilter] = useState<'ALL' | ImpactLevel>('ALL');
  const [regionFilter, setRegionFilter] = useState<string>('ALL');
  const [onlyFollowed, setOnlyFollowed] = useState<boolean>(false);
  const [onlyPortfolio, setOnlyPortfolio] = useState<boolean>(false);
  const [macroSearch, setMacroSearch] = useState<string>('');

  // Earnings filters
  const [earnSessionFilter, setEarnSessionFilter] = useState<'ALL' | 'PRE' | 'AFTER'>('ALL');
  const [earnImpactFilter, setEarnImpactFilter] = useState<'ALL' | ImpactLevel>('ALL');
  const [earnSearch, setEarnSearch] = useState<string>('');

  // News filters
  const [newsTopic, setNewsTopic] = useState<'ALL' | NewsTopicKind>('ALL');
  const [newsUrgentOnly, setNewsUrgentOnly] = useState<boolean>(false);
  const [newsSearch, setNewsSearch] = useState<string>('');

  const tz = cal.settings.displayTz;
  const tzShort = getTzShort(tz);
  const todayKey = formatDateKeyInTz(nowMs, tz);

  // ---------------- KPI STATS ----------------
  const nextMajorEvent = useMemo(
    () => cal.allEvents.find((e) => e.impact === 'HIGH' && e.timestamp > nowMs) ?? null,
    [cal.allEvents, nowMs]
  );

  const centralBankEvents = useMemo(
    () => cal.macroAndFunding.filter((e) => e.kind === 'CENTRAL_BANK'),
    [cal.macroAndFunding]
  );

  const inflationAndJobsEvents = useMemo(
    () =>
      cal.macroAndFunding.filter((e) => e.kind === 'INFLATION' || e.kind === 'EMPLOYMENT'),
    [cal.macroAndFunding]
  );

  const nextCentralBank = useMemo(
    () => centralBankEvents.find((e) => e.timestamp > nowMs) ?? null,
    [centralBankEvents, nowMs]
  );

  const todayHighCount = useMemo(
    () =>
      cal.allEvents.filter(
        (e) => e.impact === 'HIGH' && formatDateKeyInTz(e.timestamp, tz) === todayKey
      ).length,
    [cal.allEvents, tz, todayKey]
  );

  const portfolioAffectedUpcoming = useMemo(
    () =>
      cal.allEvents.filter(
        (e) =>
          e.timestamp > nowMs &&
          e.impact !== 'LOW' &&
          cal.checkPortfolioOverlap(e).length > 0
      ).length,
    [cal.allEvents, nowMs, cal]
  );

  const availableRegions = useMemo(() => {
    const set = new Set<string>();
    for (const e of cal.macroAndFunding) set.add(e.country);
    const preferred = ['USD', 'KES', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'CHF', 'CNY', 'NZD', 'CRYPTO'];
    return preferred.filter((r) => set.has(r)).concat([...set].filter((r) => !preferred.includes(r)));
  }, [cal.macroAndFunding]);

  // ---------------- MACRO FILTERED + GROUPED ----------------
  const filteredMacro = useMemo(() => {
    const q = macroSearch.trim().toLowerCase();
    return cal.macroAndFunding.filter((ev) => {
      if (kindFilter !== 'ALL' && ev.kind !== kindFilter) return false;
      if (impactFilter !== 'ALL' && ev.impact !== impactFilter) return false;
      if (regionFilter !== 'ALL' && ev.country !== regionFilter) return false;
      if (onlyFollowed && !cal.checkEventFollowed(ev).followed) return false;
      if (onlyPortfolio && cal.checkPortfolioOverlap(ev).length === 0) return false;
      if (windowFilter === 'TODAY' && formatDateKeyInTz(ev.timestamp, tz) !== todayKey) return false;
      if (windowFilter === 'UPCOMING' && ev.timestamp < nowMs - 20 * 60_000) return false;
      if (windowFilter === 'PAST' && ev.timestamp >= nowMs) return false;
      if (
        q &&
        !ev.title.toLowerCase().includes(q) &&
        !ev.country.toLowerCase().includes(q) &&
        !ev.categoryLabel.toLowerCase().includes(q) &&
        !ev.affectedAssets.some((a) => a.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [
    cal,
    macroSearch,
    kindFilter,
    impactFilter,
    regionFilter,
    onlyFollowed,
    onlyPortfolio,
    windowFilter,
    tz,
    todayKey,
    nowMs,
  ]);

  const groupedMacro = useMemo(() => {
    const map = new Map<string, { label: string; isToday: boolean; items: UnifiedCalendarEvent[] }>();
    for (const ev of filteredMacro) {
      const key = formatDateKeyInTz(ev.timestamp, tz);
      const hit = map.get(key);
      if (hit) hit.items.push(ev);
      else {
        const heading = formatDayHeadingInTz(ev.timestamp, nowMs, tz);
        map.set(key, { label: heading.label, isToday: heading.isToday, items: [ev] });
      }
    }
    return Array.from(map.entries());
  }, [filteredMacro, tz, nowMs]);

  // ---------------- EARNINGS FILTERED + GROUPED ----------------
  const filteredEarnings = useMemo(() => {
    const q = earnSearch.trim().toLowerCase();
    return cal.earnings.filter((ev) => {
      if (earnImpactFilter !== 'ALL' && ev.impact !== earnImpactFilter) return false;
      const lbl = (ev.earningsMeta?.sessionLabel ?? '').toLowerCase();
      if (earnSessionFilter === 'PRE' && !lbl.includes('before')) return false;
      if (earnSessionFilter === 'AFTER' && !lbl.includes('after')) return false;
      if (q && !ev.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [cal.earnings, earnImpactFilter, earnSessionFilter, earnSearch]);

  const groupedEarnings = useMemo(() => {
    const map = new Map<string, { label: string; isToday: boolean; items: UnifiedCalendarEvent[] }>();
    for (const ev of filteredEarnings) {
      const key = formatDateKeyInTz(ev.timestamp, tz);
      const hit = map.get(key);
      if (hit) hit.items.push(ev);
      else {
        const heading = formatDayHeadingInTz(ev.timestamp, nowMs, tz);
        map.set(key, { label: heading.label, isToday: heading.isToday, items: [ev] });
      }
    }
    return Array.from(map.entries());
  }, [filteredEarnings, tz, nowMs]);

  // ---------------- NEWS FILTERED ----------------
  const filteredNews = useMemo(() => {
    const q = newsSearch.trim().toLowerCase();
    return cal.newsItems.filter((item) => {
      if (newsTopic !== 'ALL' && item.topic !== newsTopic) return false;
      if (newsUrgentOnly && item.urgency === 'NORMAL') return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.summary.toLowerCase().includes(q) &&
        !item.source.toLowerCase().includes(q) &&
        !item.tickers.some((t) => t.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [cal.newsItems, newsTopic, newsUrgentOnly, newsSearch]);

  // ---------------- UPCOMING ALERT QUEUE ----------------
  const upcomingAlertQueue = useMemo(() => {
    const rows: Array<{
      event: UnifiedCalendarEvent;
      reason: string;
      nextFireAt: number;
      leadMin: AlertLeadMinutes;
    }> = [];
    const leadsDesc = [...cal.settings.leadMinutes].sort((a, b) => b - a);
    if (leadsDesc.length === 0) return rows;

    for (const ev of cal.allEvents) {
      if (ev.timestamp <= nowMs) continue;
      const follow = cal.checkEventFollowed(ev);
      if (!follow.followed) continue;
      const nextLead = leadsDesc.find((m) => ev.timestamp - m * 60_000 > nowMs) ?? leadsDesc[leadsDesc.length - 1];
      rows.push({
        event: ev,
        reason: follow.reason,
        nextFireAt: ev.timestamp - nextLead * 60_000,
        leadMin: nextLead,
      });
      if (rows.length >= 25) break;
    }
    return rows.sort((a, b) => a.nextFireAt - b.nextFireAt);
  }, [cal, nowMs]);

  const handleExportMacroCsv = () => {
    downloadCsv(
      `economic-calendar-${tz.toLowerCase()}-${todayKey}.csv`,
      [
        `DateTime (${tzShort})`,
        'UTC Time',
        'Country',
        'Impact',
        'Category',
        'Event',
        'Forecast',
        'Previous',
        'Actual',
        'Affected Assets',
        'Followed',
        'Source',
      ],
      filteredMacro.map((e) => [
        formatDateTimeInTz(e.timestamp, tz),
        `${formatTimeInTz(e.timestamp, 'UTC')} UTC`,
        e.country,
        e.impact,
        e.categoryLabel,
        e.title,
        e.forecast,
        e.previous,
        e.actual ?? 'Pending',
        e.affectedAssets.join(' | '),
        cal.checkEventFollowed(e).followed ? 'YES' : 'NO',
        e.source,
      ])
    );
  };

  const handleExportEarningsCsv = () => {
    downloadCsv(
      `earnings-calendar-${tz.toLowerCase()}-${todayKey}.csv`,
      [
        `Release Time (${tzShort})`,
        'Symbol',
        'Company',
        'Session',
        'Market Cap',
        'Quarter',
        'EPS Forecast',
        'Prior Year EPS',
        'Estimates',
        'Impact',
      ],
      filteredEarnings.map((e) => [
        formatDateTimeInTz(e.timestamp, tz),
        e.earningsMeta?.symbol ?? '',
        e.title,
        e.earningsMeta?.sessionLabel ?? '',
        e.earningsMeta?.marketCapRaw ?? '',
        e.earningsMeta?.fiscalQuarter ?? '',
        e.forecast,
        e.previous,
        e.earningsMeta?.numEstimates ?? '',
        e.impact,
      ])
    );
  };

  const nextSyncSec = Math.max(0, Math.floor((cal.nextSyncAt - nowMs) / 1000));
  const nextSyncLabel =
    nextSyncSec >= 60
      ? `${Math.floor(nextSyncSec / 60)}m ${String(nextSyncSec % 60).padStart(2, '0')}s`
      : `${nextSyncSec}s`;

  const tabs: Array<{
    id: CalTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge: number | null;
  }> = [
    { id: 'macro', label: 'Macro Schedule', icon: CalendarClock, badge: cal.macroAndFunding.length },
    {
      id: 'central-banks',
      label: 'Central Banks & CPI/Jobs',
      icon: Landmark,
      badge: centralBankEvents.length + inflationAndJobsEvents.length,
    },
    { id: 'earnings', label: 'Earnings', icon: Building2, badge: cal.earnings.length },
    { id: 'news', label: 'Market News', icon: Newspaper, badge: cal.newsItems.length },
    { id: 'alerts', label: 'Auto-Follow & Alerts', icon: BellRing, badge: cal.followedUpcomingCount },
  ];

  const renderEventRow = (ev: UnifiedCalendarEvent) => {
    const diff = ev.timestamp - nowMs;
    const isReleased = diff <= 0;
    const isImminent = diff > 0 && diff <= 60 * 60_000;
    const follow = cal.checkEventFollowed(ev);
    const overlap = cal.checkPortfolioOverlap(ev);
    const kMeta = kindBadgeMeta(ev.kind);

    return (
      <tr
        key={ev.id}
        className={`hover:bg-white/[0.025] transition-colors ${
          isImminent && ev.impact === 'HIGH' ? 'bg-[#F6465D]/[0.04]' : ''
        }`}
      >
        <td className="py-3 px-3.5 font-mono tabular-nums align-top whitespace-nowrap">
          <div className="text-[#F8FAFC] font-semibold">
            {formatTimeInTz(ev.timestamp, tz)}{' '}
            <span className="text-[10px] text-[#38BDF8] font-normal">{tzShort}</span>
          </div>
          {tz !== 'UTC' && (
            <div className="text-[10px] text-[#64748B]">{formatTimeInTz(ev.timestamp, 'UTC')} UTC</div>
          )}
          <div
            className={`text-[10px] mt-0.5 font-medium ${
              isImminent
                ? 'text-[#F0B90B]'
                : isReleased
                  ? 'text-[#64748B]'
                  : 'text-[#0ECB81]'
            }`}
          >
            {formatPreciseCountdown(diff)}
          </div>
        </td>

        <td className="py-3 px-3 font-mono align-top whitespace-nowrap">
          <span
            className={`font-bold ${
              ev.country === 'KES'
                ? 'text-[#0ECB81]'
                : ev.country === 'CRYPTO'
                  ? 'text-[#F0B90B]'
                  : ev.country === 'USD'
                    ? 'text-[#38BDF8]'
                    : 'text-[#E2E8F0]'
            }`}
          >
            {ev.country}
          </span>
          <div className="mt-1">
            <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-sans font-semibold border ${kMeta.cls}`}>
              {kMeta.label}
            </span>
          </div>
        </td>

        <td className="py-3 px-3 align-top whitespace-nowrap">
          <span
            className={`inline-block px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${impactBadgeCls(
              ev.impact
            )}`}
          >
            {ev.impact}
          </span>
        </td>

        <td className="py-3 px-3 align-top">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-[#F8FAFC] text-xs">{ev.title}</span>
            {overlap.length > 0 && (
              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold bg-[#F0B90B]/15 text-[#F0B90B] border border-[#F0B90B]/35">
                HOLDS {overlap.slice(0, 2).join(', ')}
              </span>
            )}
            {follow.followed && follow.reason.startsWith('Auto') && (
              <span className="px-1.5 py-0.5 rounded text-[9px] font-sans bg-[#0ECB81]/12 text-[#0ECB81] border border-[#0ECB81]/25">
                {follow.reason}
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#9DA7B5] mt-0.5 leading-relaxed">{ev.note}</p>
          <div className="text-[10px] font-mono text-[#64748B] mt-1">
            Watch: {ev.affectedAssets.join(' · ')} · {ev.source}
          </div>
        </td>

        <td className="py-3 px-3 text-right font-mono tabular-nums align-top whitespace-nowrap">
          {ev.actual ? (
            <span className="text-[#0ECB81] font-semibold">{ev.actual}</span>
          ) : (
            <span className="text-[#4B5563]">—</span>
          )}
        </td>
        <td className="py-3 px-3 text-right font-mono tabular-nums text-[#E2E8F0] align-top whitespace-nowrap">
          {ev.forecast}
        </td>
        <td className="py-3 px-3 text-right font-mono tabular-nums text-[#848E9C] align-top whitespace-nowrap">
          {ev.previous}
        </td>

        <td className="py-3 px-3.5 text-right align-top whitespace-nowrap">
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => cal.toggleFollowEvent(ev)}
              title={
                follow.followed
                  ? `Following (${follow.reason}) — click to mute/unfollow`
                  : 'Follow & alert before this event'
              }
              className={`p-1.5 rounded-md border cursor-pointer transition-colors ${
                follow.followed
                  ? 'border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]'
                  : 'border-white/[0.08] bg-[#06070A] text-[#64748B] hover:text-[#F8FAFC]'
              }`}
            >
              {follow.followed ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => onJumpToModule(ev.jumpModule, ev.jumpSymbol)}
              className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-md border border-white/[0.09] bg-white/[0.04] text-[11px] font-medium text-[#E2E8F0] hover:border-[#38BDF8]/50 hover:text-[#38BDF8] cursor-pointer"
            >
              {ev.jumpModule === 'p2p' ? 'P2P' : ev.jumpSymbol ?? 'Trade'}
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      {!compactHeader && (
        <div className="rounded-xl border border-[#143D2B] bg-[#061812] px-4 py-4 sm:px-5 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <CalendarClock className="w-5 h-5 text-[#0ECB81]" />
              <h2 className="font-display text-lg font-bold text-[#F8FAFC]">
                Economic Calendar &amp; Market News
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-[#0ECB81]/15 text-[#0ECB81] border border-[#0ECB81]/30">
                <Radio className="w-3 h-3" />
                {cal.settings.autoFollowEnabled ? 'AUTO-FOLLOW ACTIVE' : 'MANUAL WATCH'}
              </span>
              <span className="px-2 py-0.5 rounded text-[10px] font-mono text-[#7DD3FC] bg-[#38BDF8]/12 border border-[#38BDF8]/25">
                {formatTimeInTz(nowMs, tz, true)} {tzShort}
              </span>
            </div>
            <p className="text-xs text-[#9DA7B5] mt-1">
              Live central bank decisions, inflation &amp; employment prints, Nasdaq earnings, and breaking market news automatically converted to{' '}
              <strong className="text-[#E2E8F0]">{getTzLabel(tz)}</strong> · Next auto-sync in{' '}
              <span className="font-mono text-[#CBD5E1]">{nextSyncLabel}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Timezone Switcher (EAT default!) */}
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#06070A] border border-white/[0.1]">
              {TZ_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => cal.updateSettings({ displayTz: opt.id })}
                  className={`px-2.5 py-1 text-[11px] font-mono font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    tz === opt.id
                      ? 'bg-[#0ECB81] text-[#06070A]'
                      : 'text-[#9DA7B5] hover:text-[#F8FAFC]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                cal.updateSettings({ autoFollowEnabled: !cal.settings.autoFollowEnabled })
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                cal.settings.autoFollowEnabled
                  ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40'
                  : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.1] hover:text-[#F8FAFC]'
              }`}
            >
              <BellRing className="w-3.5 h-3.5" />
              {cal.settings.autoFollowEnabled ? 'Auto-Alert ON' : 'Auto-Alert OFF'}
            </button>

            <button
              type="button"
              disabled={cal.isRefreshing}
              onClick={cal.refreshNow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-xs font-medium text-[#F8FAFC] cursor-pointer disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${cal.isRefreshing ? 'animate-spin' : ''}`} />
              Sync Now
            </button>
          </div>
        </div>
      )}

      {/* Non-blocking feed warning if an upstream temporarily fails */}
      {cal.feedError && (
        <div className="rounded-lg border border-[#F0B90B]/35 bg-[#F0B90B]/[0.07] px-3.5 py-2.5 text-xs text-[#FDE68A] flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#F0B90B] shrink-0" />
            {cal.feedError}
          </span>
          <button
            type="button"
            onClick={cal.refreshNow}
            className="text-[11px] font-semibold underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex items-center justify-between text-[11px] text-[#9DA7B5]">
            <span>Nairobi / Active Clock</span>
            <Clock className="w-3.5 h-3.5 text-[#0ECB81]" />
          </div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-bold text-[#F8FAFC]">
            {formatTimeInTz(nowMs, tz, true)}{' '}
            <span className="text-xs text-[#0ECB81] font-semibold">{tzShort}</span>
          </div>
          <div className="mt-1 text-[11px] font-mono text-[#64748B]">
            Africa/Nairobi · UTC {formatTimeInTz(nowMs, 'UTC')}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex items-center justify-between text-[11px] text-[#9DA7B5]">
            <span>Next Major High-Impact</span>
            <AlertTriangle className="w-3.5 h-3.5 text-[#F6465D]" />
          </div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-bold text-[#F6465D]">
            {nextMajorEvent ? formatPreciseCountdown(nextMajorEvent.timestamp - nowMs) : 'None queued'}
          </div>
          <div className="mt-1 text-[11px] text-[#CBD5E1] truncate">
            {nextMajorEvent
              ? `${formatTimeInTz(nextMajorEvent.timestamp, tz)} ${tzShort} · ${nextMajorEvent.country} ${nextMajorEvent.title}`
              : 'All weekly high-impact prints settled'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex items-center justify-between text-[11px] text-[#9DA7B5]">
            <span>Next Central Bank Event</span>
            <Landmark className="w-3.5 h-3.5 text-[#A78BFA]" />
          </div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-bold text-[#C4B5FD]">
            {nextCentralBank ? formatPreciseCountdown(nextCentralBank.timestamp - nowMs) : `${centralBankEvents.length} this wk`}
          </div>
          <div className="mt-1 text-[11px] text-[#CBD5E1] truncate">
            {nextCentralBank
              ? `${nextCentralBank.country} · ${nextCentralBank.title}`
              : 'No remaining rate decisions this week'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="flex items-center justify-between text-[11px] text-[#9DA7B5]">
            <span>Today &amp; Auto-Follow Watch</span>
            <Globe2 className="w-3.5 h-3.5 text-[#F0B90B]" />
          </div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-bold text-[#F8FAFC]">
            {todayHighCount} High · <span className="text-[#F0B90B]">{cal.followedUpcomingCount} Watched</span>
          </div>
          <div className="mt-1 text-[11px] text-[#9DA7B5]">
            {portfolioAffectedUpcoming} affect held assets · Lead{' '}
            {cal.settings.leadMinutes.map((m) => (m === 0 ? 'Now' : `${m}m`)).join('/')}
          </div>
        </div>
      </div>

      {/* 5-Tab Segmented Navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-white/[0.07]">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-t-lg text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[#0ECB81] text-[#0ECB81] bg-[#0ECB81]/[0.08]'
                  : 'border-transparent text-[#9DA7B5] hover:text-[#F8FAFC] hover:bg-white/[0.03]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {tab.badge !== null && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                    active ? 'bg-[#0ECB81]/20 text-[#0ECB81]' : 'bg-white/[0.06] text-[#9DA7B5]'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* TAB 1: MACRO SCHEDULE (ALL LIVE EVENTS IN EAT)                    */}
      {/* ================================================================= */}
      {activeTab === 'macro' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 space-y-3">
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
                {(
                  [
                    { id: 'ALL', label: 'All Types' },
                    { id: 'CENTRAL_BANK', label: 'Central Bank' },
                    { id: 'INFLATION', label: 'Inflation' },
                    { id: 'EMPLOYMENT', label: 'Employment' },
                    { id: 'GROWTH_MACRO', label: 'Growth & PMI' },
                    { id: 'CRYPTO_FUNDING', label: '8h Funding' },
                  ] as const
                ).map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => setKindFilter(k.id)}
                    className={`shrink-0 px-2.5 py-1.5 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
                      kindFilter === k.id
                        ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/40'
                        : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.07] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {k.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(['TODAY', 'UPCOMING', 'PAST', 'ALL'] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setWindowFilter(w)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      windowFilter === w
                        ? 'bg-[#F0B90B] text-[#06070A]'
                        : 'bg-[#06070A] text-[#9DA7B5] border border-white/[0.07] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {w === 'TODAY' ? 'Today (EAT)' : w === 'UPCOMING' ? 'Upcoming' : w === 'PAST' ? 'Released' : 'Full Week'}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-md bg-[#06070A] border border-white/[0.07] p-0.5">
                  {(['ALL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((imp) => (
                    <button
                      key={imp}
                      type="button"
                      onClick={() => setImpactFilter(imp)}
                      className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer ${
                        impactFilter === imp
                          ? 'bg-white/[0.14] text-[#F8FAFC] font-semibold'
                          : 'text-[#9DA7B5] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {imp}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Filter by region"
                  value={regionFilter}
                  onChange={(e) => setRegionFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#E2E8F0] focus:outline-none focus:border-[#0ECB81]"
                >
                  <option value="ALL">All Regions</option>
                  {availableRegions.map((r) => (
                    <option key={r} value={r}>
                      {r === 'KES' ? 'KES · Kenya (CBK/KNBS)' : r === 'USD' ? 'USD · United States' : r}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setOnlyPortfolio((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-md text-xs border cursor-pointer ${
                    onlyPortfolio
                      ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40'
                      : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.08]'
                  }`}
                >
                  My Portfolio
                </button>

                <button
                  type="button"
                  onClick={() => setOnlyFollowed((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs border cursor-pointer ${
                    onlyFollowed
                      ? 'bg-[#0ECB81]/15 text-[#0ECB81] border-[#0ECB81]/40'
                      : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.08]'
                  }`}
                >
                  <Bell className="w-3 h-3" /> Followed
                </button>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative w-48">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={macroSearch}
                    onChange={(e) => setMacroSearch(e.target.value)}
                    placeholder="Search CPI, FOMC, CBK..."
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#0ECB81]"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleExportMacroCsv}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#0ECB81]" />
                  CSV
                </button>
              </div>
            </div>
          </div>

          {groupedMacro.length === 0 ? (
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-10 text-center text-xs text-[#848E9C]">
              {cal.isLoading
                ? 'Loading live economic calendar feed...'
                : 'No economic events match your current filters. Try switching to Full Week or All Types.'}
            </div>
          ) : (
            <div className="space-y-4">
              {groupedMacro.map(([dateKey, group]) => (
                <section
                  key={dateKey}
                  className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden"
                >
                  <div className="px-4 py-2.5 border-b border-white/[0.07] bg-[#06070A] flex items-center justify-between">
                    <span
                      className={`text-xs font-semibold ${
                        group.isToday ? 'text-[#0ECB81]' : 'text-[#EAECEF]'
                      }`}
                    >
                      {group.label}
                    </span>
                    <span className="text-[11px] font-mono text-[#64748B]">
                      {group.items.length} event{group.items.length === 1 ? '' : 's'} · {tzShort}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[880px]">
                      <thead>
                        <tr className="border-b border-white/[0.06] text-[10px] text-[#6E7785] font-mono uppercase tracking-wider">
                          <th className="py-2 px-3.5 w-32">Time ({tzShort})</th>
                          <th className="py-2 px-3 w-28">Region / Type</th>
                          <th className="py-2 px-3 w-20">Impact</th>
                          <th className="py-2 px-3">Event &amp; Market Impact</th>
                          <th className="py-2 px-3 text-right w-22">Actual</th>
                          <th className="py-2 px-3 text-right w-22">Forecast</th>
                          <th className="py-2 px-3 text-right w-22">Previous</th>
                          <th className="py-2 px-3.5 text-right w-32">Alert / Trade</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05] text-xs">
                        {group.items.map(renderEventRow)}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: CENTRAL BANKS, INFLATION & EMPLOYMENT RADAR                */}
      {/* ================================================================= */}
      {activeTab === 'central-banks' && (
        <div className="space-y-4">
          {/* Global & Kenya Central Bank Policy Matrix */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                <Landmark className="w-4 h-4 text-[#A78BFA]" />
                Major Central Bank Policy Rates &amp; Stance
              </h3>
              <p className="text-[11px] text-[#9DA7B5] mt-0.5">
                Benchmark policy rates alongside this week&apos;s live scheduled MPC / FOMC / ECB / CBK meetings in {tzShort}.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {CENTRAL_BANK_PROFILES.map((cb) => {
                const upcoming = centralBankEvents.find(
                  (e) => e.country === cb.country && e.timestamp > nowMs
                );
                const stanceCls =
                  cb.stance === 'Easing'
                    ? 'bg-[#0ECB81]/12 text-[#0ECB81] border-[#0ECB81]/25'
                    : cb.stance === 'Tightening'
                      ? 'bg-[#F6465D]/12 text-[#F6465D] border-[#F6465D]/25'
                      : 'bg-[#F0B90B]/12 text-[#F0B90B] border-[#F0B90B]/25';
                return (
                  <div
                    key={cb.code}
                    className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-xs text-[#F8FAFC]">
                        {cb.code}{' '}
                        <span className="text-[10px] font-normal text-[#64748B]">({cb.country})</span>
                      </span>
                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border ${stanceCls}`}>
                        {cb.stance}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#CBD5E1] truncate">{cb.bank}</div>
                    <div className="text-base font-bold font-mono tabular-nums text-[#C4B5FD]">
                      {cb.policyRate}
                    </div>
                    <div className="text-[10px] text-[#64748B] leading-snug">{cb.note}</div>
                    {upcoming && (
                      <div className="pt-1.5 mt-1 border-t border-white/[0.06] text-[10px] font-mono text-[#0ECB81] truncate">
                        Next: {formatDateTimeInTz(upcoming.timestamp, tz)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Live Central Bank Events This Week */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07] bg-[#06070A] flex items-center justify-between">
              <span className="text-xs font-semibold text-[#C4B5FD]">
                Central Bank Decisions, Statements &amp; Speeches ({centralBankEvents.length})
              </span>
              <span className="text-[11px] font-mono text-[#64748B]">{tzShort}</span>
            </div>
            {centralBankEvents.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#64748B]">
                No central bank meetings scheduled in this week&apos;s feed.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[860px]">
                  <tbody className="divide-y divide-white/[0.05] text-xs">
                    {centralBankEvents.map(renderEventRow)}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Live Inflation & Employment Reports */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07] bg-[#06070A] flex items-center justify-between">
              <span className="text-xs font-semibold text-[#38BDF8] flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                Inflation (CPI/PPI/PCE) &amp; Employment Reports ({inflationAndJobsEvents.length})
              </span>
              <span className="text-[11px] font-mono text-[#64748B]">{tzShort}</span>
            </div>
            {inflationAndJobsEvents.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#64748B]">
                No inflation or employment reports scheduled in this week&apos;s feed.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[860px]">
                  <tbody className="divide-y divide-white/[0.05] text-xs">
                    {inflationAndJobsEvents.map(renderEventRow)}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: LIVE EARNINGS ANNOUNCEMENTS (NASDAQ 5-DAY FEED)            */}
      {/* ================================================================= */}
      {activeTab === 'earnings' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-md bg-[#06070A] border border-white/[0.07] p-0.5">
                {(
                  [
                    { id: 'ALL', label: 'All Sessions' },
                    { id: 'PRE', label: 'Pre-Market (15:30 EAT)' },
                    { id: 'AFTER', label: 'After-Hours (00:05 EAT)' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setEarnSessionFilter(s.id)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                      earnSessionFilter === s.id
                        ? 'bg-[#F0B90B]/20 text-[#F0B90B]'
                        : 'text-[#9DA7B5] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex rounded-md bg-[#06070A] border border-white/[0.07] p-0.5">
                {(['ALL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((imp) => (
                  <button
                    key={imp}
                    type="button"
                    onClick={() => setEarnImpactFilter(imp)}
                    className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer ${
                      earnImpactFilter === imp
                        ? 'bg-white/[0.12] text-[#F8FAFC]'
                        : 'text-[#9DA7B5] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {imp}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative w-48">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={earnSearch}
                  onChange={(e) => setEarnSearch(e.target.value)}
                  placeholder="Search ticker or company..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#F0B90B]"
                />
              </div>
              <button
                type="button"
                onClick={handleExportEarningsCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#F0B90B]" />
                CSV
              </button>
            </div>
          </div>

          {groupedEarnings.length === 0 ? (
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-10 text-center text-xs text-[#64748B]">
              {cal.isLoading
                ? 'Loading live 5-day Nasdaq earnings calendar...'
                : 'No upcoming major earnings announcements match your filters.'}
            </div>
          ) : (
            <div className="space-y-4">
              {groupedEarnings.map(([dateKey, group]) => (
                <section
                  key={dateKey}
                  className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden"
                >
                  <div className="px-4 py-2.5 border-b border-white/[0.07] bg-[#06070A] flex items-center justify-between">
                    <span
                      className={`text-xs font-semibold ${
                        group.isToday ? 'text-[#F0B90B]' : 'text-[#EAECEF]'
                      }`}
                    >
                      {group.label} ({tzShort} release date)
                    </span>
                    <span className="text-[11px] font-mono text-[#64748B]">
                      {group.items.length} report{group.items.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[820px]">
                      <thead>
                        <tr className="border-b border-white/[0.06] text-[10px] font-mono uppercase tracking-wider text-[#64748B]">
                          <th className="py-2 px-3.5">Est. Time ({tzShort})</th>
                          <th className="py-2 px-3">Ticker &amp; Company</th>
                          <th className="py-2 px-3">Session</th>
                          <th className="py-2 px-3">Impact</th>
                          <th className="py-2 px-3 text-right">Market Cap</th>
                          <th className="py-2 px-3 text-right">EPS Forecast</th>
                          <th className="py-2 px-3 text-right">Prior Yr EPS</th>
                          <th className="py-2 px-3.5 text-right">Alert / Trade</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
                        {group.items.map((ev) => {
                          const meta = ev.earningsMeta;
                          const follow = cal.checkEventFollowed(ev);
                          const held = meta ? cal.heldSymbols.has(meta.symbol) : false;
                          return (
                            <tr key={ev.id} className="hover:bg-white/[0.025]">
                              <td className="py-2.5 px-3.5 whitespace-nowrap">
                                <div className="text-[#F8FAFC] font-semibold">
                                  {formatTimeInTz(ev.timestamp, tz)} {tzShort}
                                </div>
                                <div className="text-[10px] text-[#0ECB81]">
                                  {formatPreciseCountdown(ev.timestamp - nowMs)}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 font-sans">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-bold text-[#F0B90B]">
                                    {meta?.symbol}
                                  </span>
                                  {held && (
                                    <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold bg-[#0ECB81]/15 text-[#0ECB81] border border-[#0ECB81]/30">
                                      IN PORTFOLIO
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-[#CBD5E1] truncate max-w-[240px]">
                                  {ev.title.replace(`${meta?.symbol ?? ''} · `, '').replace(/ Earnings.*$/, '')}
                                </div>
                                <div className="text-[10px] text-[#64748B]">
                                  Qtr {meta?.fiscalQuarter} · {meta?.numEstimates} est.
                                </div>
                              </td>
                              <td className="py-2.5 px-3 font-sans text-[11px] text-[#9DA7B5] whitespace-nowrap">
                                {meta?.sessionLabel}
                              </td>
                              <td className="py-2.5 px-3">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${impactBadgeCls(
                                    ev.impact
                                  )}`}
                                >
                                  {ev.impact}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right text-[#CBD5E1]">
                                {meta?.marketCapRaw}
                              </td>
                              <td className="py-2.5 px-3 text-right text-[#F8FAFC] font-semibold">
                                {ev.forecast.replace('EPS ', '')}
                              </td>
                              <td className="py-2.5 px-3 text-right text-[#848E9C]">
                                {ev.previous.replace('EPS ', '')}
                              </td>
                              <td className="py-2.5 px-3.5 text-right font-sans">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => cal.toggleFollowEvent(ev)}
                                    className={`p-1.5 rounded border cursor-pointer ${
                                      follow.followed
                                        ? 'border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]'
                                        : 'border-white/[0.08] text-[#64748B] hover:text-[#F8FAFC]'
                                    }`}
                                  >
                                    {follow.followed ? (
                                      <Bell className="w-3.5 h-3.5" />
                                    ) : (
                                      <BellOff className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onJumpToModule('stocks', meta?.symbol)}
                                    className="inline-flex items-center gap-0.5 px-2 py-1 rounded border border-white/[0.08] text-[11px] text-[#E2E8F0] hover:border-[#F0B90B]/50 hover:text-[#F0B90B] cursor-pointer"
                                  >
                                    Stocks <ArrowUpRight className="w-3 h-3" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: IMPORTANT MARKET NEWS (LIVE MULTI-FEED IN EAT)             */}
      {/* ================================================================= */}
      {activeTab === 'news' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
              {(
                [
                  { id: 'ALL', label: 'All News' },
                  { id: 'CENTRAL_BANK', label: 'Central Banks' },
                  { id: 'INFLATION_JOBS', label: 'Inflation & Jobs' },
                  { id: 'EARNINGS', label: 'Earnings' },
                  { id: 'CRYPTO', label: 'Crypto' },
                  { id: 'EQUITIES', label: 'Equities' },
                  { id: 'MACRO_FX', label: 'FX & Macro' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setNewsTopic(t.id)}
                  className={`shrink-0 px-2.5 py-1.5 rounded-md text-xs font-medium border cursor-pointer ${
                    newsTopic === t.id
                      ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/40'
                      : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.07] hover:text-[#F8FAFC]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setNewsUrgentOnly((v) => !v)}
                className={`px-2.5 py-1.5 rounded-md text-xs border cursor-pointer whitespace-nowrap ${
                  newsUrgentOnly
                    ? 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/40'
                    : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.08]'
                }`}
              >
                High Priority Only
              </button>
              <div className="relative flex-1 sm:w-52">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={newsSearch}
                  onChange={(e) => setNewsSearch(e.target.value)}
                  placeholder="Search headline, source..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
                />
              </div>
            </div>
          </div>

          {filteredNews.length === 0 ? (
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-10 text-center text-xs text-[#64748B]">
              {cal.isLoading
                ? 'Streaming live headlines from CNBC, Yahoo Finance, and Cointelegraph...'
                : 'No market headlines match the active filters.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredNews.map((item) => {
                const isSafeHref =
                  item.link.startsWith('https://') || item.link.startsWith('http://');
                return (
                  <article
                    key={item.id}
                    className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col justify-between gap-3 hover:border-white/[0.16] transition-colors"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded font-semibold border ${newsTopicCls(
                              item.topic
                            )}`}
                          >
                            {item.topicLabel}
                          </span>
                          {item.urgency !== 'NORMAL' && (
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono font-bold border ${
                                item.urgency === 'BREAKING'
                                  ? 'bg-[#F6465D]/20 text-[#F6465D] border-[#F6465D]/40'
                                  : 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30'
                              }`}
                            >
                              {item.urgency}
                            </span>
                          )}
                          <span className="text-[#9DA7B5] font-medium">{item.source}</span>
                        </div>
                        <span className="font-mono tabular-nums text-[#64748B]">
                          {formatRelativeAge(item.publishedAt, nowMs)} ·{' '}
                          {formatTimeInTz(item.publishedAt, tz)} {tzShort}
                        </span>
                      </div>

                      {isSafeHref ? (
                        <a
                          href={item.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block text-sm font-semibold text-[#F8FAFC] hover:text-[#38BDF8] leading-snug transition-colors"
                        >
                          {item.title}
                        </a>
                      ) : (
                        <h4 className="text-sm font-semibold text-[#F8FAFC] leading-snug">
                          {item.title}
                        </h4>
                      )}

                      {item.summary && (
                        <p className="text-xs text-[#9DA7B5] leading-relaxed line-clamp-3">
                          {item.summary}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.05]">
                      <div className="flex flex-wrap items-center gap-1">
                        {item.tickers.map((tk) => (
                          <button
                            key={tk}
                            type="button"
                            onClick={() => {
                              if (tk === 'BTC' || tk === 'ETH' || tk === 'SOL') {
                                onJumpToModule('futures', `${tk}USDT`);
                              } else if (tk === 'KES') {
                                onJumpToModule('p2p');
                              } else {
                                onJumpToModule('stocks', tk);
                              }
                            }}
                            className="px-1.5 py-0.5 rounded bg-[#06070A] border border-white/[0.08] text-[10px] font-mono text-[#CBD5E1] hover:border-[#38BDF8]/50 hover:text-[#38BDF8] cursor-pointer"
                          >
                            {tk}
                          </button>
                        ))}
                      </div>
                      {isSafeHref && (
                        <a
                          href={item.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#38BDF8] hover:underline shrink-0"
                        >
                          Read <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 5: AUTOMATIC FOLLOW & PRE-EVENT ALERT ENGINE                  */}
      {/* ================================================================= */}
      {activeTab === 'alerts' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Automatic Follow Rules */}
            <div className="xl:col-span-7 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                    <BellRing className="w-4 h-4 text-[#F0B90B]" />
                    Automatic App-Wide Event Following
                  </h3>
                  <p className="text-[11px] text-[#9DA7B5] mt-0.5">
                    Runs silently across every trading desk (Futures, Spot, Stocks, P2P &amp; Portfolio) and alerts you before major releases in {tzShort}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    cal.updateSettings({ autoFollowEnabled: !cal.settings.autoFollowEnabled })
                  }
                  className={`px-3 py-1.5 rounded-md text-xs font-bold border cursor-pointer ${
                    cal.settings.autoFollowEnabled
                      ? 'bg-[#0ECB81] text-[#06070A] border-[#0ECB81]'
                      : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.15]'
                  }`}
                >
                  {cal.settings.autoFollowEnabled ? 'ENABLED' : 'PAUSED'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {(
                  [
                    {
                      key: 'followAllHighImpact',
                      label: 'All HIGH Impact Macro Events',
                      desc: 'Auto-follow every red-folder global print',
                    },
                    {
                      key: 'followCentralBanks',
                      label: 'Central Bank Decisions',
                      desc: 'FOMC, CBK Kenya, ECB, BoE, BoJ, BoC, RBA',
                    },
                    {
                      key: 'followInflation',
                      label: 'Inflation Reports',
                      desc: 'CPI, Core CPI, PPI, PCE price indices',
                    },
                    {
                      key: 'followEmployment',
                      label: 'Employment Reports',
                      desc: 'NFP payrolls, Unemployment, Jobless Claims',
                    },
                    {
                      key: 'followMajorEarnings',
                      label: 'Major Earnings ($25B+ & Watchlist)',
                      desc: 'Mega-cap US quarterly earnings calls',
                    },
                    {
                      key: 'followHeldPortfolio',
                      label: 'Open Portfolio Exposure',
                      desc: 'Any release touching symbols you hold',
                    },
                    {
                      key: 'followMediumImpact',
                      label: 'Include MEDIUM Impact',
                      desc: 'PMI, retail sales, confidence, auctions',
                    },
                    {
                      key: 'followBinanceFunding',
                      label: 'Binance 8h Funding Windows',
                      desc: 'Alert before 03:00 / 11:00 / 19:00 EAT',
                    },
                  ] as const
                ).map((rule) => {
                  const checked = cal.settings[rule.key];
                  return (
                    <label
                      key={rule.key}
                      className={`rounded-lg border p-3 flex items-start gap-2.5 cursor-pointer transition-colors ${
                        checked && cal.settings.autoFollowEnabled
                          ? 'bg-[#081A14] border-[#0ECB81]/30'
                          : 'bg-[#06070A] border-white/[0.06]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => cal.updateSettings({ [rule.key]: e.target.checked })}
                        className="mt-0.5 accent-[#0ECB81]"
                      />
                      <div>
                        <div className="font-semibold text-[#F8FAFC]">{rule.label}</div>
                        <div className="text-[10px] text-[#9DA7B5] mt-0.5">{rule.desc}</div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Lead Times & Delivery Channels */}
            <div className="xl:col-span-5 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-[#F8FAFC]">
                  Pre-Event Alert Lead Times
                </h4>
                <p className="text-[11px] text-[#9DA7B5]">
                  Choose how far ahead of each release the app should notify you.
                </p>
                <div className="flex flex-wrap gap-2">
                  {LEAD_OPTIONS.map((opt) => {
                    const active = cal.settings.leadMinutes.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => cal.toggleLeadMinute(opt.value)}
                        className={`px-3 py-1.5 rounded-md text-xs font-mono font-semibold border cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#F0B90B]/20 text-[#F0B90B] border-[#F0B90B]/50'
                            : 'bg-[#06070A] text-[#9DA7B5] border-white/[0.08] hover:text-[#F8FAFC]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5 pt-3 border-t border-white/[0.07]">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[#9DA7B5]">
                  Delivery Channels
                </h4>

                <div className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-[#06070A] px-3 py-2.5 text-xs">
                  <span className="inline-flex items-center gap-2 text-[#E2E8F0]">
                    {cal.settings.soundEnabled ? (
                      <Volume2 className="w-4 h-4 text-[#0ECB81]" />
                    ) : (
                      <VolumeX className="w-4 h-4 text-[#64748B]" />
                    )}
                    Audio Alert Chime
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      cal.updateSettings({ soundEnabled: !cal.settings.soundEnabled })
                    }
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      cal.settings.soundEnabled
                        ? 'bg-[#0ECB81]/20 text-[#0ECB81]'
                        : 'bg-white/[0.06] text-[#9DA7B5]'
                    }`}
                  >
                    {cal.settings.soundEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-[#06070A] px-3 py-2.5 text-xs">
                  <div>
                    <div className="text-[#E2E8F0]">Browser / Mobile Push Alert</div>
                    <div className="text-[10px] text-[#64748B]">
                      Status: {cal.browserPermission === 'unsupported' ? 'Not supported' : cal.browserPermission}
                    </div>
                  </div>
                  {cal.browserPermission === 'granted' ? (
                    <button
                      type="button"
                      onClick={() =>
                        cal.updateSettings({
                          browserNotifyEnabled: !cal.settings.browserNotifyEnabled,
                        })
                      }
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                        cal.settings.browserNotifyEnabled
                          ? 'bg-[#0ECB81]/20 text-[#0ECB81]'
                          : 'bg-white/[0.06] text-[#9DA7B5]'
                      }`}
                    >
                      {cal.settings.browserNotifyEnabled ? 'ACTIVE' : 'MUTED'}
                    </button>
                  ) : cal.browserPermission === 'unsupported' ? (
                    <span className="text-[10px] text-[#64748B]">In-App Only</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void cal.requestBrowserNotifications()}
                      className="px-2.5 py-1 rounded bg-[#38BDF8]/15 border border-[#38BDF8]/35 text-[11px] font-semibold text-[#38BDF8] cursor-pointer"
                    >
                      Enable
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={cal.triggerTestAlert}
                  className="w-full py-2.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-bold cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5"
                >
                  <BellRing className="w-3.5 h-3.5" />
                  Send Test Pre-Event Alert (Chime + Toast)
                </button>
              </div>
            </div>
          </div>

          {/* Upcoming Automatic Alert Queue */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07] bg-[#06070A] flex items-center justify-between">
              <span className="text-xs font-semibold text-[#F8FAFC]">
                Next Scheduled Automatic Alerts ({upcomingAlertQueue.length})
              </span>
              <span className="text-[11px] font-mono text-[#0ECB81]">All times in {tzShort}</span>
            </div>
            {upcomingAlertQueue.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#64748B]">
                No upcoming events are currently followed. Enable Auto-Follow rules above or star events in the calendar.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[720px] text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[10px] font-mono uppercase text-[#64748B]">
                      <th className="py-2 px-4">Next Alert Fires ({tzShort})</th>
                      <th className="py-2 px-3">Event Time</th>
                      <th className="py-2 px-3">Region / Impact</th>
                      <th className="py-2 px-3">Event</th>
                      <th className="py-2 px-3">Rule</th>
                      <th className="py-2 px-4 text-right">Mute</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                    {upcomingAlertQueue.map(({ event, reason, nextFireAt, leadMin }) => (
                      <tr key={event.id} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-4 text-[#F0B90B] font-semibold whitespace-nowrap">
                          {formatDateTimeInTz(nextFireAt, tz)}
                          <div className="text-[10px] text-[#9DA7B5] font-normal">
                            {leadMin === 0 ? 'At release' : `${leadMin}m prior`} ·{' '}
                            {formatPreciseCountdown(nextFireAt - nowMs)}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-[#CBD5E1] whitespace-nowrap">
                          {formatTimeInTz(event.timestamp, tz)} {tzShort}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="text-[#F8FAFC] font-bold mr-1.5">{event.country}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${impactBadgeCls(
                              event.impact
                            )}`}
                          >
                            {event.impact}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-sans text-[#F8FAFC]">{event.title}</td>
                        <td className="py-2.5 px-3 font-sans text-[11px] text-[#0ECB81] whitespace-nowrap">
                          {reason}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => cal.toggleFollowEvent(event)}
                            className="p-1.5 rounded border border-white/[0.08] text-[#9DA7B5] hover:text-[#F6465D] hover:border-[#F6465D]/40 cursor-pointer"
                            title="Mute alerts for this event"
                          >
                            <BellOff className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Fired Alert History Log */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.07] bg-[#06070A] flex items-center justify-between">
              <span className="text-xs font-semibold text-[#F8FAFC] inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0ECB81]" />
                Fired Alert History ({cal.firedAlerts.length})
              </span>
              {cal.firedAlerts.length > 0 && (
                <button
                  type="button"
                  onClick={cal.clearAlertLog}
                  className="inline-flex items-center gap-1 text-[11px] text-[#9DA7B5] hover:text-[#F6465D] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" /> Clear Log
                </button>
              )}
            </div>
            {cal.firedAlerts.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#64748B]">
                No alerts fired yet. Trigger a test alert above or keep the app open as a major event approaches.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.05] text-xs">
                {cal.firedAlerts.slice(0, 20).map((a) => (
                  <div
                    key={a.id}
                    className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border ${impactBadgeCls(
                            a.impact
                          )}`}
                        >
                          {a.country} · {a.impact}
                        </span>
                        <span className="font-semibold text-[#F8FAFC] truncate">{a.title}</span>
                        {a.isTest && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-[#38BDF8]/15 text-[#38BDF8]">
                            TEST
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#9DA7B5] font-mono mt-0.5">
                        {a.leadMinutes === 0 ? 'At release' : `${a.leadMinutes}m warning`} · Event{' '}
                        {formatTimeInTz(a.eventTimestamp, tz)} {tzShort}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono text-[#64748B]">
                      Fired {formatDateTimeInTz(a.firedAt, tz)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// Standalone fallback wrapper when mounted without external controller
const StandaloneEconomicCalendar: React.FC<{
  store: TradingStore;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
  compactHeader?: boolean;
}> = ({ store, onJumpToModule, compactHeader }) => {
  const localCal = useEconomicCalendar(store);
  return (
    <EconomicCalendarBody
      cal={localCal}
      onJumpToModule={onJumpToModule}
      compactHeader={compactHeader}
    />
  );
};

export const EconomicCalendar: React.FC<EconomicCalendarProps> = ({
  store,
  calendar,
  onJumpToModule,
  compactHeader,
}) => {
  if (calendar) {
    return (
      <EconomicCalendarBody
        cal={calendar}
        onJumpToModule={onJumpToModule}
        compactHeader={compactHeader}
      />
    );
  }
  return (
    <StandaloneEconomicCalendar
      store={store}
      onJumpToModule={onJumpToModule}
      compactHeader={compactHeader}
    />
  );
};
