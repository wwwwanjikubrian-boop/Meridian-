import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TradingStore } from '../store/useTradingStore';
import {
  AlertLeadMinutes,
  CalendarAlertSettings,
  FiredCalendarAlert,
  MarketNewsItem,
  ServerCalendarResponse,
  UnifiedCalendarEvent,
  formatTimeInTz,
  getPortfolioOverlap,
  getTzShort,
  isEventFollowed,
  loadAlertSettings,
  loadBookmarks,
  loadFiredAlerts,
  loadMutedIds,
  mergeUnifiedCalendarEvents,
  playEventAlertChime,
  saveAlertSettings,
  saveBookmarks,
  saveFiredAlerts,
  saveMutedIds,
} from '../utils/economicCalendar';

const AUTO_REFRESH_INTERVAL_MS = 5 * 60_000; // 5 minutes automatic background polling
const ALERT_CHECK_INTERVAL_MS = 5_000; // Check every 5s without re-rendering whole App at 1Hz

export interface ActiveCalendarPopup extends FiredCalendarAlert {
  message: string;
}

export function useEconomicCalendar(store: TradingStore) {
  const [serverFeed, setServerFeed] = useState<ServerCalendarResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [nextSyncAt, setNextSyncAt] = useState<number>(() => Date.now() + AUTO_REFRESH_INTERVAL_MS);

  const [settings, setSettings] = useState<CalendarAlertSettings>(() => loadAlertSettings());
  const [bookmarks, setBookmarks] = useState<string[]>(() => loadBookmarks());
  const [mutedIds, setMutedIds] = useState<string[]>(() => loadMutedIds());
  const [firedAlerts, setFiredAlerts] = useState<FiredCalendarAlert[]>(() => loadFiredAlerts());
  const [activePopups, setActivePopups] = useState<ActiveCalendarPopup[]>([]);
  const [dismissedBannerId, setDismissedBannerId] = useState<string | null>(null);
  const [evalTickMs, setEvalTickMs] = useState<number>(() => Date.now());

  const [browserPermission, setBrowserPermission] = useState<NotificationPermission | 'unsupported'>(
    () => {
      if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
      return window.Notification.permission;
    }
  );

  // Set of currently held portfolio symbols for automatic exposure alerts
  const heldSymbols = useMemo(() => {
    const s = new Set<string>();
    for (const p of store.futuresPositions) {
      s.add(p.symbol.toUpperCase());
      s.add(p.symbol.toUpperCase().replace('USDT', ''));
    }
    for (const h of store.spotHoldings) {
      if (h.quantity > 0) {
        s.add(h.symbol.toUpperCase());
        s.add(h.base.toUpperCase());
      }
    }
    for (const h of store.stockHoldings) {
      if (h.quantity > 0) s.add(h.symbol.toUpperCase());
    }
    if (store.p2pOrders.some((o) => o.fiat === 'KES')) {
      s.add('USDT/KES');
      s.add('KES');
    }
    return s;
  }, [store.futuresPositions, store.spotHoldings, store.stockHoldings, store.p2pOrders]);

  const bookmarkSet = useMemo(() => new Set(bookmarks), [bookmarks]);
  const mutedSet = useMemo(() => new Set(mutedIds), [mutedIds]);

  const fetchFeed = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setIsRefreshing(true);
    try {
      const url = forceRefresh ? '/api/calendar/feed?refresh=1' : '/api/calendar/feed';
      const res = await fetch(url, { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as Partial<ServerCalendarResponse> & {
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Feed unavailable (HTTP ${res.status})`);
      }
      setServerFeed(data as ServerCalendarResponse);
      setFeedError(null);
      setNextSyncAt(Date.now() + (data.nextAutoRefreshSec ?? 300) * 1000);
    } catch (err) {
      setFeedError(
        err instanceof Error
          ? err.message
          : 'Live calendar feed momentarily unavailable; rolling schedule active.'
      );
      setNextSyncAt(Date.now() + 90_000);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  // Automatic initial load + background 5-minute polling across the whole app
  useEffect(() => {
    void fetchFeed(false);
    const id = window.setInterval(() => {
      void fetchFeed(false);
    }, AUTO_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [fetchFeed]);

  // Background 5-second alert evaluation clock
  useEffect(() => {
    const id = window.setInterval(() => setEvalTickMs(Date.now()), ALERT_CHECK_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, []);

  const btcFundingRate = store.cryptoMap.get('BTCUSDT')?.fundingRate;
  const minuteBucket = Math.floor(evalTickMs / 60_000);

  const merged = useMemo(
    () =>
      mergeUnifiedCalendarEvents({
        serverFeed,
        nowMs: minuteBucket * 60_000,
        liveNextFundingMs: store.nextFundingTimeMs,
        btcFundingRate,
      }),
    [serverFeed, minuteBucket, store.nextFundingTimeMs, btcFundingRate]
  );

  const newsItems: MarketNewsItem[] = useMemo(
    () => serverFeed?.newsItems ?? [],
    [serverFeed]
  );

  const updateSettings = useCallback((patch: Partial<CalendarAlertSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveAlertSettings(next);
      return next;
    });
  }, []);

  const toggleLeadMinute = useCallback((min: AlertLeadMinutes) => {
    setSettings((prev) => {
      const exists = prev.leadMinutes.includes(min);
      const nextList = exists
        ? prev.leadMinutes.filter((m) => m !== min)
        : [...prev.leadMinutes, min].sort((a, b) => b - a);
      const safeList = nextList.length > 0 ? nextList : [min];
      const next = { ...prev, leadMinutes: safeList };
      saveAlertSettings(next);
      return next;
    });
  }, []);

  const toggleFollowEvent = useCallback(
    (event: UnifiedCalendarEvent) => {
      const currently = isEventFollowed({
        event,
        settings,
        bookmarks: bookmarkSet,
        muted: mutedSet,
        heldSymbols,
      }).followed;

      if (currently) {
        // If explicitly starred, unstar. If auto-followed, add to muted list.
        if (bookmarkSet.has(event.id)) {
          setBookmarks((prev) => {
            const next = prev.filter((id) => id !== event.id);
            saveBookmarks(next);
            return next;
          });
        } else {
          setMutedIds((prev) => {
            const next = prev.includes(event.id) ? prev : [...prev, event.id];
            saveMutedIds(next);
            return next;
          });
        }
      } else {
        // Unmute if muted and star it
        if (mutedSet.has(event.id)) {
          setMutedIds((prev) => {
            const next = prev.filter((id) => id !== event.id);
            saveMutedIds(next);
            return next;
          });
        }
        setBookmarks((prev) => {
          const next = prev.includes(event.id) ? prev : [...prev, event.id];
          saveBookmarks(next);
          return next;
        });
      }
    },
    [settings, bookmarkSet, mutedSet, heldSymbols]
  );

  const checkEventFollowed = useCallback(
    (event: UnifiedCalendarEvent) =>
      isEventFollowed({
        event,
        settings,
        bookmarks: bookmarkSet,
        muted: mutedSet,
        heldSymbols,
      }),
    [settings, bookmarkSet, mutedSet, heldSymbols]
  );

  const checkPortfolioOverlap = useCallback(
    (event: UnifiedCalendarEvent) => getPortfolioOverlap(event, heldSymbols),
    [heldSymbols]
  );

  const requestBrowserNotifications = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setBrowserPermission('unsupported');
      return;
    }
    try {
      const perm = await window.Notification.requestPermission();
      setBrowserPermission(perm);
      if (perm === 'granted') {
        updateSettings({ browserNotifyEnabled: true });
      } else {
        updateSettings({ browserNotifyEnabled: false });
      }
    } catch {
      // Ignore permission rejection
    }
  }, [updateSettings]);

  const dismissPopup = useCallback((id: string) => {
    setActivePopups((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const clearAlertLog = useCallback(() => {
    setFiredAlerts([]);
    saveFiredAlerts([]);
  }, []);

  // Track already-fired dedupe keys in a ref for fast synchronous dedupe
  const firedKeysRef = useRef<Set<string>>(new Set(firedAlerts.map((a) => a.dedupeKey)));
  useEffect(() => {
    firedKeysRef.current = new Set(firedAlerts.map((a) => a.dedupeKey));
  }, [firedAlerts]);

  const dispatchAlert = useCallback(
    (alert: FiredCalendarAlert) => {
      const tzShort = getTzShort(settings.displayTz);
      const timeLabel = formatTimeInTz(alert.eventTimestamp, settings.displayTz);
      const leadLabel =
        alert.leadMinutes === 0
          ? 'Releasing NOW'
          : `In ${alert.leadMinutes} min (${timeLabel} ${tzShort})`;
      const message = `${alert.country} · ${alert.impact} Impact · ${leadLabel}`;

      const popup: ActiveCalendarPopup = { ...alert, message };
      setActivePopups((prev) => [popup, ...prev].slice(0, 3));

      // Auto-dismiss popup toast after 12 seconds
      window.setTimeout(() => {
        setActivePopups((prev) => prev.filter((p) => p.id !== popup.id));
      }, 12_000);

      if (settings.soundEnabled) {
        playEventAlertChime(alert.impact === 'HIGH');
      }

      if (
        settings.browserNotifyEnabled &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        window.Notification.permission === 'granted'
      ) {
        try {
          new window.Notification(`Macro Alert: ${alert.title}`, {
            body: `${message}${alert.affectedAssets.length ? ` · Watch ${alert.affectedAssets.slice(0, 3).join(', ')}` : ''}`,
            tag: alert.dedupeKey,
          });
        } catch {
          // Ignore notification constructor error inside restricted iframe
        }
      }
    },
    [settings.displayTz, settings.soundEnabled, settings.browserNotifyEnabled]
  );

  // Automatic pre-event alert watcher (runs continuously across the entire app!)
  useEffect(() => {
    if (!settings.leadMinutes.length) return;
    const now = evalTickMs;
    const newlyFired: FiredCalendarAlert[] = [];

    for (const ev of merged.allEvents) {
      const diffMs = ev.timestamp - now;
      // Ignore events further than 62m away or older than 90s
      if (diffMs > 62 * 60_000 || diffMs < -90_000) continue;

      const status = isEventFollowed({
        event: ev,
        settings,
        bookmarks: bookmarkSet,
        muted: mutedSet,
        heldSymbols,
      });
      if (!status.followed) continue;

      for (const lead of settings.leadMinutes) {
        const targetMs = lead * 60_000;
        // Fire when crossing into [targetMs - 90s, targetMs + 10s]
        if (diffMs <= targetMs + 10_000 && diffMs >= targetMs - 90_000) {
          const dedupeKey = `${ev.id}::${lead}m`;
          if (firedKeysRef.current.has(dedupeKey)) continue;
          firedKeysRef.current.add(dedupeKey);
          const item: FiredCalendarAlert = {
            id: `cal-alert-${now}-${Math.random().toString(36).slice(2, 6)}`,
            dedupeKey,
            eventId: ev.id,
            title: ev.title,
            country: ev.country,
            impact: ev.impact,
            kind: ev.kind,
            leadMinutes: lead,
            eventTimestamp: ev.timestamp,
            firedAt: now,
            affectedAssets: ev.affectedAssets,
            jumpModule: ev.jumpModule,
            jumpSymbol: ev.jumpSymbol,
          };
          newlyFired.push(item);
        }
      }
    }

    if (newlyFired.length > 0) {
      setFiredAlerts((prev) => {
        const next = [...newlyFired, ...prev].slice(0, 80);
        saveFiredAlerts(next);
        return next;
      });
      // Dispatch at most the top 2 simultaneous alerts to stay clean
      newlyFired.slice(0, 2).forEach((item) => dispatchAlert(item));
    }
  }, [evalTickMs, merged.allEvents, settings, bookmarkSet, mutedSet, heldSymbols, dispatchAlert]);

  // Nearest followed upcoming event inside longest active alert window (shows global top banner!)
  const maxLeadMin = useMemo(
    () => (settings.leadMinutes.length > 0 ? Math.max(...settings.leadMinutes) : 30),
    [settings.leadMinutes]
  );

  const imminentEvent = useMemo(() => {
    const windowMs = Math.max(30, maxLeadMin) * 60_000;
    return (
      merged.allEvents.find((ev) => {
        const diff = ev.timestamp - evalTickMs;
        if (diff <= -60_000 || diff > windowMs) return false;
        if (ev.id === dismissedBannerId) return false;
        if (ev.impact === 'LOW') return false;
        return isEventFollowed({
          event: ev,
          settings,
          bookmarks: bookmarkSet,
          muted: mutedSet,
          heldSymbols,
        }).followed;
      }) ?? null
    );
  }, [merged.allEvents, evalTickMs, maxLeadMin, dismissedBannerId, settings, bookmarkSet, mutedSet, heldSymbols]);

  const followedUpcomingCount = useMemo(() => {
    return merged.allEvents.filter((ev) => {
      if (ev.timestamp <= evalTickMs) return false;
      return isEventFollowed({
        event: ev,
        settings,
        bookmarks: bookmarkSet,
        muted: mutedSet,
        heldSymbols,
      }).followed;
    }).length;
  }, [merged.allEvents, evalTickMs, settings, bookmarkSet, mutedSet, heldSymbols]);

  const triggerTestAlert = useCallback(() => {
    const nextUpcoming =
      merged.allEvents.find((e) => e.impact === 'HIGH' && e.timestamp > Date.now()) ??
      merged.allEvents[0];
    const now = Date.now();
    const lead: AlertLeadMinutes = settings.leadMinutes[0] ?? 15;
    const item: FiredCalendarAlert = {
      id: `test-alert-${now}`,
      dedupeKey: `test-${now}`,
      eventId: nextUpcoming?.id ?? 'test',
      title: nextUpcoming?.title ?? 'US FOMC Interest Rate Decision (Sample)',
      country: nextUpcoming?.country ?? 'USD',
      impact: 'HIGH',
      kind: nextUpcoming?.kind ?? 'CENTRAL_BANK',
      leadMinutes: lead,
      eventTimestamp: nextUpcoming?.timestamp ?? now + lead * 60_000,
      firedAt: now,
      affectedAssets: nextUpcoming?.affectedAssets ?? ['BTCUSDT', 'SPY', 'USDT/KES'],
      jumpModule: nextUpcoming?.jumpModule ?? 'futures',
      jumpSymbol: nextUpcoming?.jumpSymbol ?? 'BTCUSDT',
      isTest: true,
    };
    setFiredAlerts((prev) => {
      const next = [item, ...prev].slice(0, 80);
      saveFiredAlerts(next);
      return next;
    });
    dispatchAlert(item);
  }, [merged.allEvents, settings.leadMinutes, dispatchAlert]);

  return {
    serverFeed,
    isLoading,
    isRefreshing,
    feedError,
    nextSyncAt,
    refreshNow: () => void fetchFeed(true),
    macroAndFunding: merged.macroAndFunding,
    earnings: merged.earnings,
    allEvents: merged.allEvents,
    newsItems,
    settings,
    updateSettings,
    toggleLeadMinute,
    bookmarks,
    mutedIds,
    toggleFollowEvent,
    checkEventFollowed,
    checkPortfolioOverlap,
    heldSymbols,
    followedUpcomingCount,
    firedAlerts,
    clearAlertLog,
    activePopups,
    dismissPopup,
    imminentEvent,
    dismissImminentBanner: (id: string) => setDismissedBannerId(id),
    browserPermission,
    requestBrowserNotifications,
    triggerTestAlert,
  };
}

export type EconomicCalendarController = ReturnType<typeof useEconomicCalendar>;
