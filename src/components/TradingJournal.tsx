import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Download,
  GraduationCap,
  Import,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  JournalEmotion,
  JournalEntry,
  JournalExitTrigger,
  JournalOutcome,
  JournalSessionTag,
  JournalStrategy,
  ModuleId,
  TradingMode,
} from '../types/trading';
import { TradingStore } from '../store/useTradingStore';
import { binanceApi, getOperatorToken } from '../services/binanceClient';
import {
  downloadCsv,
  formatLocalDateKey,
  formatMoney,
  safeIsoDate,
} from '../utils/format';
import { formatDateTimeInTz } from '../utils/economicCalendar';
import {
  ENTRY_REASON_PRESETS,
  EXIT_REASON_PRESETS,
  JOURNAL_EMOTIONS,
  JOURNAL_EXIT_TRIGGERS,
  JOURNAL_STRATEGIES,
  MISTAKE_TAGS,
  SETUP_TAG_PRESETS,
  computeEntryRiskUsdt,
  computeJournalAnalytics,
  computePlannedRR,
  computeRealizedR,
  inferEatSession,
} from '../utils/journalAnalytics';
import {
  TRADING_LESSONS,
  loadAutoRecordPref,
  loadEducationProgress,
  saveAutoRecordPref,
} from '../data/tradingLessons';
import { JournalAnalyticsPanel } from './journal/JournalAnalyticsPanel';
import { MistakeDetectorPanel } from './journal/MistakeDetectorPanel';
import { EducationAcademyPanel } from './journal/EducationAcademyPanel';

export type JournalHubTab = 'log' | 'analytics' | 'mistakes' | 'academy';

interface Props {
  store: TradingStore;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
  compactHeader?: boolean;
  initialTab?: JournalHubTab;
}

type DraftChecklist = {
  stopLossDefined: boolean;
  riskWithinLimit: boolean;
  trendAligned: boolean;
  calendarChecked: boolean;
  clearInvalidation: boolean;
};

type JournalDraft = Omit<JournalEntry, 'id' | 'createdAt' | 'updatedAt'> & {
  checklistPassed: DraftChecklist;
  setupTags: string[];
};

const DEFAULT_CHECKLIST: DraftChecklist = {
  stopLossDefined: true,
  riskWithinLimit: true,
  trendAligned: true,
  calendarChecked: true,
  clearInvalidation: true,
};

const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1H', '4H', '1D', '1W'];

const SESSIONS: JournalSessionTag[] = [
  'Asian',
  'NSE Nairobi',
  'London',
  'London/NY Overlap',
  'New York',
  'Weekend',
];

function createEmptyDraft(mode: TradingMode, defaultEntry: number, equity: number): JournalDraft {
  return {
    symbol: 'BTCUSDT',
    market: 'FUTURES',
    side: 'LONG',
    timeframe: '15m',
    strategy: 'Breakout',
    emotion: 'Disciplined',
    rating: 4,
    entryPrice: defaultEntry,
    exitPrice: undefined,
    stopLoss: undefined,
    takeProfit: undefined,
    quantity: undefined,
    leverage: 5,
    riskAmountUsdt: Number(Math.max(10, equity * 0.01).toFixed(2)),
    accountEquityAtEntry: Math.round(equity || 10_000),
    feeUsdt: 0,
    pnlUsdt: 0,
    outcome: 'WIN',
    followedPlan: true,
    mistakes: [],
    setupTags: [],
    sessionTag: inferEatSession(Date.now()),
    exitTrigger: 'Take-Profit Hit',
    entryReason: '',
    exitReason: '',
    checklistPassed: { ...DEFAULT_CHECKLIST },
    needsReview: false,
    thesis: '',
    executionNotes: '',
    lesson: '',
    mode,
  };
}

function marketToModule(market: JournalEntry['market']): ModuleId {
  switch (market) {
    case 'FUTURES':
      return 'futures';
    case 'SPOT':
      return 'spot';
    case 'STOCKS':
      return 'stocks';
    case 'P2P':
      return 'p2p';
  }
}

export const TradingJournal: React.FC<Props> = ({
  store,
  onJumpToModule,
  compactHeader = false,
  initialTab = 'log',
}) => {
  const [activeTab, setActiveTab] = useState<JournalHubTab>(initialTab);
  const [targetLessonId, setTargetLessonId] = useState<string | null>(null);

  // Filters for Trade Log
  const [search, setSearch] = useState('');
  const [marketFilter, setMarketFilter] = useState<'ALL' | JournalEntry['market']>('ALL');
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | JournalOutcome>('ALL');
  const [strategyFilter, setStrategyFilter] = useState<'ALL' | JournalStrategy>('ALL');
  const [modeFilter, setModeFilter] = useState<'ALL' | TradingMode>('ALL');
  const [mistakeFilter, setMistakeFilter] = useState<'ALL' | string>('ALL');
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);

  // Auto-record newly executed trades preference
  const [autoRecord, setAutoRecord] = useState<boolean>(() => loadAutoRecordPref());
  const seenTradeIdsRef = useRef<Set<string>>(
    new Set(store.tradeHistory.map((t) => t.id))
  );

  // Form / Import Drawer states
  const [formOpen, setFormOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [draft, setDraft] = useState<JournalDraft>(() =>
    createEmptyDraft(
      store.tradingMode,
      Number((store.cryptoMap.get('BTCUSDT')?.price ?? 95000).toFixed(2)),
      store.metrics.totalEquity
    )
  );

  // Automatically record any BRAND NEW trades executed while auto-record is active
  useEffect(() => {
    if (!autoRecord) {
      for (const t of store.tradeHistory) seenTradeIdsRef.current.add(t.id);
      return;
    }
    const brandNew = store.tradeHistory.filter(
      (t) => t.category !== 'TRANSFER' && !seenTradeIdsRef.current.has(t.id)
    );
    if (brandNew.length > 0) {
      for (const t of brandNew) seenTradeIdsRef.current.add(t.id);
      store.importAllTradesToJournal(brandNew, false);
    }
  }, [autoRecord, store.tradeHistory, store]);

  const toggleAutoRecord = () => {
    setAutoRecord((prev) => {
      const next = !prev;
      saveAutoRecordPref(next);
      return next;
    });
  };

  const analytics = useMemo(
    () =>
      computeJournalAnalytics({
        entries: store.journalEntries,
        tradeHistory: store.tradeHistory,
        accountEquityUsdt: store.metrics.totalEquity,
        maxLeverageGuardrail: store.riskSettings?.maxLeverage ?? 10,
      }),
    [
      store.journalEntries,
      store.tradeHistory,
      store.metrics.totalEquity,
      store.riskSettings?.maxLeverage,
    ]
  );

  const eduCompletedCount = useMemo(
    () => loadEducationProgress().completedIds.length,
    // Refresh count when switching back from Academy
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeTab]
  );

  const unlinkedTrades = useMemo(() => {
    const linked = new Set(
      store.journalEntries.map((e) => e.linkedTradeId).filter(Boolean)
    );
    return store.tradeHistory.filter(
      (t) => t.category !== 'TRANSFER' && !linked.has(t.id)
    );
  }, [store.tradeHistory, store.journalEntries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toUpperCase();
    return store.journalEntries.filter((e) => {
      if (marketFilter !== 'ALL' && e.market !== marketFilter) return false;
      if (outcomeFilter !== 'ALL' && e.outcome !== outcomeFilter) return false;
      if (strategyFilter !== 'ALL' && e.strategy !== strategyFilter) return false;
      if (modeFilter !== 'ALL' && e.mode !== modeFilter) return false;
      if (mistakeFilter !== 'ALL' && !e.mistakes.includes(mistakeFilter)) return false;
      if (onlyNeedsReview) {
        const needs =
          e.needsReview ||
          (!e.entryReason?.trim() && (!e.thesis?.trim() || e.thesis.startsWith('Imported '))) ||
          (e.outcome !== 'OPEN' && !e.exitReason?.trim() && !e.lesson?.trim());
        if (!needs) return false;
      }
      if (
        q &&
        !e.symbol.toUpperCase().includes(q) &&
        !(e.entryReason ?? '').toUpperCase().includes(q) &&
        !(e.exitReason ?? '').toUpperCase().includes(q) &&
        !e.thesis.toUpperCase().includes(q) &&
        !e.lesson.toUpperCase().includes(q) &&
        !e.strategy.toUpperCase().includes(q) &&
        !e.mistakes.some((m) => m.toUpperCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [
    store.journalEntries,
    marketFilter,
    outcomeFilter,
    strategyFilter,
    modeFilter,
    mistakeFilter,
    onlyNeedsReview,
    search,
  ]);

  const openNewForm = () => {
    setEditingId(null);
    const btc = store.cryptoMap.get('BTCUSDT')?.price ?? 95000;
    setDraft(createEmptyDraft(store.tradingMode, Number(btc.toFixed(2)), store.metrics.totalEquity));
    setFormOpen(true);
    setImportOpen(false);
    setActiveTab('log');
  };

  const openEditForm = (entry: JournalEntry) => {
    setEditingId(entry.id);
    setDraft({
      linkedTradeId: entry.linkedTradeId,
      symbol: entry.symbol,
      market: entry.market,
      side: entry.side,
      timeframe: entry.timeframe,
      strategy: entry.strategy,
      emotion: entry.emotion,
      rating: entry.rating,
      entryPrice: entry.entryPrice,
      exitPrice: entry.exitPrice,
      stopLoss: entry.stopLoss,
      takeProfit: entry.takeProfit,
      quantity: entry.quantity,
      leverage: entry.leverage,
      riskAmountUsdt: entry.riskAmountUsdt,
      accountEquityAtEntry: entry.accountEquityAtEntry ?? Math.round(store.metrics.totalEquity || 10_000),
      feeUsdt: entry.feeUsdt ?? 0,
      pnlUsdt: entry.pnlUsdt,
      outcome: entry.outcome,
      followedPlan: entry.followedPlan,
      mistakes: [...entry.mistakes],
      setupTags: [...(entry.setupTags ?? [])],
      sessionTag: entry.sessionTag ?? inferEatSession(entry.createdAt),
      exitTrigger:
        entry.exitTrigger ??
        (entry.outcome === 'OPEN'
          ? 'Still Open'
          : entry.outcome === 'WIN'
            ? 'Take-Profit Hit'
            : 'Stop-Loss Hit'),
      entryReason: entry.entryReason ?? entry.thesis ?? '',
      exitReason: entry.exitReason ?? '',
      checklistPassed: {
        ...DEFAULT_CHECKLIST,
        ...(entry.checklistPassed ?? {}),
      },
      needsReview: false,
      thesis: entry.thesis,
      executionNotes: entry.executionNotes,
      lesson: entry.lesson,
      mode: entry.mode,
    });
    setFormOpen(true);
    setImportOpen(false);
    setActiveTab('log');
  };

  const toggleDraftMistake = (m: string) => {
    setDraft((prev) => ({
      ...prev,
      mistakes: prev.mistakes.includes(m)
        ? prev.mistakes.filter((x) => x !== m)
        : [...prev.mistakes, m],
    }));
  };

  const toggleDraftSetupTag = (tag: string) => {
    setDraft((prev) => ({
      ...prev,
      setupTags: prev.setupTags.includes(tag)
        ? prev.setupTags.filter((x) => x !== tag)
        : [...prev.setupTags, tag],
    }));
  };

  const appendReasonPreset = (field: 'entryReason' | 'exitReason', text: string) => {
    setDraft((prev) => {
      const cur = (prev[field] ?? '').trim();
      if (cur.toLowerCase().includes(text.toLowerCase())) return prev;
      return { ...prev, [field]: cur ? `${cur}; ${text}` : text };
    });
  };

  // Auto-calculate derived preview risk & R:R inside the form
  const draftDerived = useMemo(() => {
    const plannedRR = computePlannedRR(draft.entryPrice, draft.stopLoss, draft.takeProfit, draft.side);
    const derivedRisk =
      draft.stopLoss && draft.stopLoss > 0 && draft.entryPrice > 0 && draft.quantity && draft.quantity > 0
        ? Number((Math.abs(draft.entryPrice - draft.stopLoss) * draft.quantity).toFixed(2))
        : null;
    const activeRisk =
      draft.riskAmountUsdt && draft.riskAmountUsdt > 0 ? draft.riskAmountUsdt : derivedRisk;
    const eq = Math.max(100, store.metrics.totalEquity || 10_000);
    const riskPct = activeRisk ? (activeRisk / eq) * 100 : null;
    const realizedR =
      activeRisk && activeRisk > 0 && draft.outcome !== 'OPEN'
        ? Number((draft.pnlUsdt / activeRisk).toFixed(2))
        : null;
    const checksPassed = Object.values(draft.checklistPassed).filter(Boolean).length;
    return { plannedRR, derivedRisk, activeRisk, riskPct, realizedR, checksPassed };
  }, [draft, store.metrics.totalEquity]);

  const handleSaveEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedSymbol = draft.symbol.trim().toUpperCase();
    if (!cleanedSymbol) return;
    const cleanedEntryReason = (draft.entryReason ?? '').trim();
    const cleanedExitReason = (draft.exitReason ?? '').trim();
    const effectiveRisk =
      draft.riskAmountUsdt && draft.riskAmountUsdt > 0
        ? draft.riskAmountUsdt
        : draftDerived.derivedRisk ?? undefined;

    const payload: Omit<JournalEntry, 'id' | 'createdAt' | 'updatedAt'> = {
      ...draft,
      symbol: cleanedSymbol,
      riskAmountUsdt: effectiveRisk,
      entryReason: cleanedEntryReason,
      exitReason: cleanedExitReason,
      thesis: cleanedEntryReason || draft.thesis.trim(),
      executionNotes: draft.executionNotes.trim(),
      lesson: draft.lesson.trim(),
      needsReview: false,
    };
    if (editingId) {
      store.updateJournalEntry(editingId, payload);
    } else {
      store.addJournalEntry(payload);
    }
    setFormOpen(false);
    setEditingId(null);
  };

  const handleExportCsv = () => {
    downloadCsv(
      `trading-journal-${formatLocalDateKey()}.csv`,
      [
        'ID',
        'EAT Timestamp',
        'ISO Timestamp',
        'Session',
        'Mode',
        'Market',
        'Symbol',
        'Side',
        'Timeframe',
        'Strategy',
        'Emotion',
        'Rating',
        'Entry',
        'Stop-Loss',
        'Take-Profit',
        'Exit',
        'Qty',
        'Leverage',
        'Risk (USDT)',
        'Fee (USDT)',
        'Net PnL (USDT)',
        'Realized R',
        'Outcome',
        'Exit Trigger',
        'Followed Plan',
        'Mistakes',
        'Entry Reason',
        'Exit Reason',
        'Execution Notes',
        'Lesson',
      ],
      filteredEntries.map((e) => [
        e.id,
        formatDateTimeInTz(e.createdAt, 'EAT'),
        safeIsoDate(e.createdAt),
        e.sessionTag ?? inferEatSession(e.createdAt),
        e.mode,
        e.market,
        e.symbol,
        e.side,
        e.timeframe,
        e.strategy,
        e.emotion,
        e.rating,
        e.entryPrice,
        e.stopLoss ?? '',
        e.takeProfit ?? '',
        e.exitPrice ?? '',
        e.quantity ?? '',
        e.leverage ?? '',
        computeEntryRiskUsdt(e) ?? '',
        e.feeUsdt ?? '',
        e.pnlUsdt,
        computeRealizedR(e, analytics.avgLossUsdt) ?? '',
        e.outcome,
        e.exitTrigger ?? '',
        e.followedPlan ? 'YES' : 'NO',
        e.mistakes.join(' | '),
        e.entryReason || e.thesis,
        e.exitReason || '',
        e.executionNotes,
        e.lesson,
      ])
    );
    store.recordLocalSecurityEvent({
      category: 'EXPORT',
      severity: 'ok',
      action: 'JOURNAL_CSV_EXPORT',
      summary: `Exported ${filteredEntries.length} journal trade review(s) to CSV (EAT)`,
    });
    if (getOperatorToken()) {
      void binanceApi.logSecurityEvent('JOURNAL_EXPORT');
    }
  };

  const openLessonInAcademy = (lessonId: string) => {
    setTargetLessonId(lessonId);
    setActiveTab('academy');
  };

  const jumpToMistakeFilter = (tag: string) => {
    setMistakeFilter(tag);
    setActiveTab('log');
  };

  const hasActiveFilters =
    search.trim() !== '' ||
    marketFilter !== 'ALL' ||
    outcomeFilter !== 'ALL' ||
    strategyFilter !== 'ALL' ||
    modeFilter !== 'ALL' ||
    mistakeFilter !== 'ALL' ||
    onlyNeedsReview;

  const { displayCurrency, hideBalances } = store;

  return (
    <div className="space-y-5">
      {/* Header */}
      {!compactHeader && (
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#F8FAFC]">
              Trading Journal & Education
            </h1>
            <p className="text-xs text-[#848E9C] mt-1">
              Record every trade with entry & exit reasons, measure win & risk rates, uncover repeated mistakes, and master interactive lessons.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleAutoRecord}
              title="Automatically capture new executed trades into your journal for review"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono cursor-pointer transition-colors ${
                autoRecord
                  ? 'border-[#0ECB81]/45 bg-[#0ECB81]/10 text-[#0ECB81]'
                  : 'border-white/[0.09] bg-[#0B0E13] text-[#848E9C]'
              }`}
            >
              <RefreshCw className="w-3 h-3" />
              Auto-Record: {autoRecord ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={openNewForm}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
              Record Trade
            </button>
          </div>
        </div>
      )}

      {/* Top 4 KPI Summary Deck */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Recorded Trades</div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-xl font-bold text-[#F8FAFC]">{analytics.totalEntries}</span>
            {analytics.needsReviewCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setOnlyNeedsReview(true);
                  setActiveTab('log');
                }}
                className="text-[10px] text-[#F0B90B] hover:underline cursor-pointer"
              >
                {analytics.needsReviewCount} need review
              </button>
            )}
          </div>
          <div className="text-[11px] font-mono text-[#6E7785] mt-0.5">
            {unlinkedTrades.length > 0
              ? `${unlinkedTrades.length} ledger trade${unlinkedTrades.length === 1 ? '' : 's'} ready to sync`
              : 'All ledger trades synced'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Win Rate & Edge</div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
            <span
              className={`text-xl font-bold ${
                analytics.edgeMarginPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
              }`}
            >
              {analytics.winRatePct.toFixed(1)}%
            </span>
            <span className="text-[10px] text-[#6E7785]">
              ({analytics.wins}W / {analytics.losses}L)
            </span>
          </div>
          <div className="text-[11px] font-mono text-[#6E7785] mt-0.5">
            Breakeven {analytics.breakevenWinRatePct.toFixed(1)}% · PF {analytics.profitFactor.toFixed(2)}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Avg Risk Rate & R:R</div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
            <span
              className={`text-xl font-bold ${
                analytics.avgRiskPctOfEquity === null
                  ? 'text-[#848E9C]'
                  : analytics.avgRiskPctOfEquity <= 2
                    ? 'text-[#38BDF8]'
                    : 'text-[#F6465D]'
              }`}
            >
              {analytics.avgRiskPctOfEquity !== null
                ? `${analytics.avgRiskPctOfEquity.toFixed(2)}%`
                : '—'}
            </span>
            <span className="text-[10px] text-[#9DA7B5]">
              1:{analytics.payoffRatio.toFixed(2)} payoff
            </span>
          </div>
          <div className="text-[11px] font-mono text-[#6E7785] mt-0.5">
            Plan adherence {analytics.planAdherencePct}% · {analytics.avgRating}/5 rating
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Net PnL & Top Leak</div>
          <div
            className={`mt-1.5 font-mono tabular-nums text-xl font-bold ${
              analytics.netPnlUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {formatMoney(analytics.netPnlUsdt, displayCurrency, {
              signed: true,
              hide: hideBalances,
            })}
          </div>
          <div className="text-[11px] font-mono mt-0.5 truncate">
            {analytics.mistakeStats[0] ? (
              <button
                type="button"
                onClick={() => setActiveTab('mistakes')}
                className="text-[#F6465D] hover:underline cursor-pointer"
              >
                Leak: {analytics.mistakeStats[0].tag} ({analytics.mistakeStats[0].count}×)
              </button>
            ) : (
              <span className="text-[#0ECB81]">Zero mistakes logged</span>
            )}
          </div>
        </div>
      </div>

      {/* 4-Tab Sub-Navigation */}
      <div
        role="tablist"
        aria-label="Trading Journal & Education tabs"
        className="grid grid-cols-2 lg:grid-cols-4 gap-2"
      >
        {(
          [
            {
              id: 'log' as const,
              label: 'Trade Log',
              sub: 'Entry & exit reasons',
              count: String(analytics.totalEntries),
              icon: <BookOpen className="w-4 h-4" />,
              accent: 'border-[#F0B90B]/55 bg-[#F0B90B]/[0.08] text-[#FEF3C7]',
              iconColor: 'text-[#F0B90B]',
            },
            {
              id: 'analytics' as const,
              label: 'Win & Risk Rate',
              sub: 'Expectancy & calculator',
              count: `${analytics.winRatePct.toFixed(0)}% WR`,
              icon: <BarChart3 className="w-4 h-4" />,
              accent: 'border-[#38BDF8]/55 bg-[#38BDF8]/[0.08] text-[#E0F2FE]',
              iconColor: 'text-[#38BDF8]',
            },
            {
              id: 'mistakes' as const,
              label: 'Mistake Detector',
              sub: 'Repeated leaks & cost',
              count: `${analytics.mistakeStats.length} tags`,
              icon: <AlertTriangle className="w-4 h-4" />,
              accent: 'border-[#F6465D]/55 bg-[#F6465D]/[0.08] text-[#FFE4E6]',
              iconColor: 'text-[#F6465D]',
            },
            {
              id: 'academy' as const,
              label: 'Lessons & Tutorials',
              sub: 'Guides, quizzes & EAT',
              count: `${eduCompletedCount}/${TRADING_LESSONS.length}`,
              icon: <GraduationCap className="w-4 h-4" />,
              accent: 'border-[#A78BFA]/55 bg-[#A78BFA]/[0.08] text-[#F3E8FF]',
              iconColor: 'text-[#A78BFA]',
            },
          ]
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                active
                  ? tab.accent
                  : 'border-white/[0.07] bg-[#0B0E13] text-[#848E9C] hover:text-[#EAECEF] hover:border-white/[0.15]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={active ? tab.iconColor : 'text-[#6E7785]'}>{tab.icon}</span>
                <span className="text-[10px] font-mono tabular-nums opacity-80">{tab.count}</span>
              </div>
              <div className="text-xs font-semibold mt-1.5 truncate">{tab.label}</div>
              <div className="text-[10px] text-[#6E7785] truncate">{tab.sub}</div>
            </button>
          );
        })}
      </div>

      {/* TAB 1: TRADE LOG & ENTRY/EXIT REASONS */}
      {activeTab === 'log' && (
        <div className="space-y-4">
          {/* Unlogged Executed Trades Sync Banner */}
          {unlinkedTrades.length > 0 && !importOpen && !formOpen && (
            <div className="rounded-xl border border-[#38BDF8]/30 bg-[#0A1118] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-[#BAE6FD]">
                <Import className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                <span>
                  <strong className="font-mono">{unlinkedTrades.length}</strong> executed trade
                  {unlinkedTrades.length === 1 ? '' : 's'} from Spot, Futures, Stocks or P2P are not yet recorded in your journal.
                </span>
              </div>
              <div className="flex items-center gap-2 font-mono text-[11px]">
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="px-2.5 py-1 rounded border border-[#38BDF8]/40 text-[#7DD3FC] hover:bg-[#38BDF8]/10 cursor-pointer"
                >
                  Pick Individual
                </button>
                <button
                  type="button"
                  onClick={() => store.importAllTradesToJournal(unlinkedTrades)}
                  className="px-2.5 py-1 rounded bg-[#38BDF8] hover:bg-[#7DD3FC] text-[#06070A] font-semibold cursor-pointer"
                >
                  Sync All ({unlinkedTrades.length})
                </button>
              </div>
            </div>
          )}

          {/* Filter & Action Toolbar */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search pair, reason…"
                  className="pl-8 pr-3 py-1.5 w-44 bg-[#06070A] border border-white/[0.08] rounded-md text-xs text-[#EAECEF]"
                />
              </div>
              <select
                aria-label="Filter by market"
                value={marketFilter}
                onChange={(e) => setMarketFilter(e.target.value as 'ALL' | JournalEntry['market'])}
                className="bg-[#06070A] border border-white/[0.08] rounded-md px-2 py-1.5 text-xs text-[#EAECEF]"
              >
                <option value="ALL">All Markets</option>
                <option value="FUTURES">Futures</option>
                <option value="SPOT">Spot</option>
                <option value="STOCKS">Stocks / NSE</option>
                <option value="P2P">P2P KSh</option>
              </select>
              <select
                aria-label="Filter by outcome"
                value={outcomeFilter}
                onChange={(e) => setOutcomeFilter(e.target.value as 'ALL' | JournalOutcome)}
                className="bg-[#06070A] border border-white/[0.08] rounded-md px-2 py-1.5 text-xs text-[#EAECEF]"
              >
                <option value="ALL">All Outcomes</option>
                <option value="WIN">Wins</option>
                <option value="LOSS">Losses</option>
                <option value="BREAKEVEN">Breakeven</option>
                <option value="OPEN">Open</option>
              </select>
              <select
                aria-label="Filter by strategy"
                value={strategyFilter}
                onChange={(e) => setStrategyFilter(e.target.value as 'ALL' | JournalStrategy)}
                className="bg-[#06070A] border border-white/[0.08] rounded-md px-2 py-1.5 text-xs text-[#EAECEF]"
              >
                <option value="ALL">All Strategies</option>
                {JOURNAL_STRATEGIES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by mistake"
                value={mistakeFilter}
                onChange={(e) => setMistakeFilter(e.target.value)}
                className="bg-[#06070A] border border-white/[0.08] rounded-md px-2 py-1.5 text-xs text-[#EAECEF]"
              >
                <option value="ALL">All Mistakes</option>
                {MISTAKE_TAGS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by mode"
                value={modeFilter}
                onChange={(e) => setModeFilter(e.target.value as 'ALL' | TradingMode)}
                className="bg-[#06070A] border border-white/[0.08] rounded-md px-2 py-1.5 text-xs font-mono text-[#EAECEF]"
              >
                <option value="ALL">DEMO + LIVE</option>
                <option value="DEMO">DEMO</option>
                <option value="LIVE">LIVE</option>
              </select>
              {analytics.needsReviewCount > 0 && (
                <button
                  type="button"
                  onClick={() => setOnlyNeedsReview((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-md border text-[11px] font-mono cursor-pointer ${
                    onlyNeedsReview
                      ? 'border-[#F0B90B]/60 bg-[#F0B90B]/15 text-[#F0B90B]'
                      : 'border-white/[0.08] text-[#848E9C]'
                  }`}
                >
                  Needs Review ({analytics.needsReviewCount})
                </button>
              )}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setMarketFilter('ALL');
                    setOutcomeFilter('ALL');
                    setStrategyFilter('ALL');
                    setModeFilter('ALL');
                    setMistakeFilter('ALL');
                    setOnlyNeedsReview(false);
                  }}
                  className="text-[11px] font-mono text-[#38BDF8] hover:underline cursor-pointer px-1"
                >
                  Reset
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setImportOpen((v) => !v);
                  setFormOpen(false);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.09] text-xs text-[#EAECEF] hover:border-[#38BDF8]/60 hover:text-[#38BDF8] cursor-pointer"
              >
                <Import className="w-3.5 h-3.5" />
                Import ({unlinkedTrades.length})
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/[0.09] text-xs text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </button>
              {compactHeader && (
                <button
                  type="button"
                  onClick={openNewForm}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
                  New Entry
                </button>
              )}
            </div>
          </div>

          {/* Individual Trade Import Drawer */}
          {importOpen && (
            <div className="rounded-xl border border-[#38BDF8]/30 bg-[#0B0E13] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
                    Import Executed Ledger Trades
                  </h4>
                  <p className="text-[11px] text-[#848E9C]">
                    Pull filled orders from Spot, Futures, Stocks/NSE, or P2P directly into your journal without duplicates.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {unlinkedTrades.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        store.importAllTradesToJournal(unlinkedTrades);
                        setImportOpen(false);
                      }}
                      className="px-3 py-1 rounded bg-[#38BDF8] hover:bg-[#7DD3FC] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                    >
                      Sync All ({unlinkedTrades.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setImportOpen(false)}
                    aria-label="Close import drawer"
                    className="p-1 text-[#848E9C] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              {unlinkedTrades.length === 0 ? (
                <div className="text-xs text-[#0ECB81] py-3 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Every executed trade in your ledger is already logged.
                </div>
              ) : (
                <div className="max-h-64 overflow-y-auto divide-y divide-white/[0.05] border border-white/[0.06] rounded-lg">
                  {unlinkedTrades.slice(0, 30).map((t) => (
                    <div
                      key={t.id}
                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[#F8FAFC] font-semibold">{t.symbol}</span>
                        <span className="text-[#848E9C]">
                          {t.category} · {t.side}
                          {t.leverage ? ` · ${t.leverage}×` : ''}
                        </span>
                        <span className="text-[10px] text-[#6E7785]">
                          {formatDateTimeInTz(t.timestamp, 'EAT')}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span
                          className={
                            t.realizedPnl > 0
                              ? 'text-[#0ECB81]'
                              : t.realizedPnl < 0
                                ? 'text-[#F6465D]'
                                : 'text-[#848E9C]'
                          }
                        >
                          {t.realizedPnl >= 0 ? '+' : ''}${t.realizedPnl.toFixed(2)}
                        </span>
                        <button
                          type="button"
                          onClick={() => store.importTradeToJournal(t)}
                          className="px-2.5 py-1 rounded bg-[#123B4D] hover:bg-[#184F67] text-[#E0F2FE] text-[11px] font-sans cursor-pointer"
                        >
                          Import
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* New / Edit Full Trade Review Form */}
          {formOpen && (
            <form
              onSubmit={handleSaveEntry}
              className="rounded-xl border border-[#F0B90B]/40 bg-[#0B0E13] p-4 sm:p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                <div>
                  <h4 className="text-xs font-semibold text-[#F0B90B] uppercase tracking-wider">
                    {editingId ? `Edit Trade Review (${editingId})` : 'Record New Trade & Reasons'}
                  </h4>
                  <p className="text-[11px] text-[#6E7785] mt-0.5">
                    Save exact prices, stop-loss risk, entry/exit reasons, emotion, and discipline checklist
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {/* Live calculated risk badges */}
                  <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono tabular-nums">
                    {draftDerived.plannedRR !== null && (
                      <span className="px-2 py-0.5 rounded bg-[#38BDF8]/12 border border-[#38BDF8]/30 text-[#7DD3FC]">
                        Plan 1:{draftDerived.plannedRR}
                      </span>
                    )}
                    {draftDerived.riskPct !== null && (
                      <span
                        className={`px-2 py-0.5 rounded border ${
                          draftDerived.riskPct <= 2
                            ? 'bg-[#0ECB81]/12 border-[#0ECB81]/30 text-[#0ECB81]'
                            : 'bg-[#F6465D]/12 border-[#F6465D]/35 text-[#F6465D]'
                        }`}
                      >
                        Risk {draftDerived.riskPct.toFixed(2)}%
                      </span>
                    )}
                    {draftDerived.realizedR !== null && (
                      <span
                        className={`px-2 py-0.5 rounded border ${
                          draftDerived.realizedR >= 0
                            ? 'bg-[#0ECB81]/12 border-[#0ECB81]/30 text-[#0ECB81]'
                            : 'bg-[#F6465D]/12 border-[#F6465D]/35 text-[#F6465D]'
                        }`}
                      >
                        {draftDerived.realizedR >= 0 ? '+' : ''}
                        {draftDerived.realizedR}R
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setFormOpen(false)}
                    aria-label="Close form"
                    className="p-1 text-[#848E9C] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Row 1: Instrument & Context */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Symbol *</label>
                  <input
                    required
                    type="text"
                    value={draft.symbol}
                    onChange={(e) => setDraft({ ...draft, symbol: e.target.value })}
                    placeholder="BTCUSDT / SCOM"
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-1.5 font-mono text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Market</label>
                  <select
                    value={draft.market}
                    onChange={(e) =>
                      setDraft({ ...draft, market: e.target.value as JournalEntry['market'] })
                    }
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 text-[#F8FAFC]"
                  >
                    <option value="FUTURES">FUTURES</option>
                    <option value="SPOT">SPOT</option>
                    <option value="STOCKS">STOCKS / NSE</option>
                    <option value="P2P">P2P KSh</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Side</label>
                  <select
                    value={draft.side}
                    onChange={(e) =>
                      setDraft({ ...draft, side: e.target.value as JournalEntry['side'] })
                    }
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 font-mono text-[#F8FAFC]"
                  >
                    <option value="LONG">LONG</option>
                    <option value="SHORT">SHORT</option>
                    <option value="BUY">BUY</option>
                    <option value="SELL">SELL</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Timeframe</label>
                  <select
                    value={draft.timeframe}
                    onChange={(e) => setDraft({ ...draft, timeframe: e.target.value })}
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 font-mono text-[#F8FAFC]"
                  >
                    {TIMEFRAMES.map((tf) => (
                      <option key={tf} value={tf}>
                        {tf}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Strategy</label>
                  <select
                    value={draft.strategy}
                    onChange={(e) =>
                      setDraft({ ...draft, strategy: e.target.value as JournalStrategy })
                    }
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 text-[#F8FAFC]"
                  >
                    {JOURNAL_STRATEGIES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">EAT Session</label>
                  <select
                    value={draft.sessionTag ?? 'London/NY Overlap'}
                    onChange={(e) =>
                      setDraft({ ...draft, sessionTag: e.target.value as JournalSessionTag })
                    }
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 text-[#F8FAFC]"
                  >
                    {SESSIONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Mode</label>
                  <select
                    value={draft.mode}
                    onChange={(e) =>
                      setDraft({ ...draft, mode: e.target.value as TradingMode })
                    }
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 font-mono text-[#F8FAFC]"
                  >
                    <option value="DEMO">DEMO</option>
                    <option value="LIVE">LIVE</option>
                  </select>
                </div>
              </div>

              {/* Row 2: Prices, Stop-Loss, Take-Profit, Sizing & Risk */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Entry Price</label>
                  <input
                    type="number"
                    step="any"
                    value={draft.entryPrice}
                    onChange={(e) =>
                      setDraft({ ...draft, entryPrice: Number(e.target.value) || 0 })
                    }
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 font-mono text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#F6465D] mb-1">Stop-Loss</label>
                  <input
                    type="number"
                    step="any"
                    value={draft.stopLoss ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        stopLoss: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                    placeholder="Optional"
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 font-mono text-[#FCA5A5]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#0ECB81] mb-1">Take-Profit</label>
                  <input
                    type="number"
                    step="any"
                    value={draft.takeProfit ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        takeProfit: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                    placeholder="Optional"
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 font-mono text-[#86EFAC]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Exit Price</label>
                  <input
                    type="number"
                    step="any"
                    value={draft.exitPrice ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        exitPrice: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                    placeholder="Open"
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 font-mono text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Quantity</label>
                  <input
                    type="number"
                    step="any"
                    value={draft.quantity ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        quantity: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                    placeholder="Units"
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 font-mono text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Risk (USDT)</label>
                  <input
                    type="number"
                    step="any"
                    value={draft.riskAmountUsdt ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        riskAmountUsdt: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                    placeholder={
                      draftDerived.derivedRisk ? String(draftDerived.derivedRisk) : '$ risked'
                    }
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 font-mono text-[#F0B90B]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Leverage / Fee</label>
                  <div className="grid grid-cols-2 gap-1">
                    <input
                      type="number"
                      min="1"
                      max="125"
                      value={draft.leverage ?? ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          leverage: e.target.value === '' ? undefined : Number(e.target.value),
                        })
                      }
                      placeholder="1×"
                      title="Leverage (Futures)"
                      className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-1.5 py-1.5 font-mono text-[#EAECEF]"
                    />
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={draft.feeUsdt ?? ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          feeUsdt: e.target.value === '' ? 0 : Number(e.target.value),
                        })
                      }
                      placeholder="Fee$"
                      title="Commission / Fees in USDT"
                      className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-1.5 py-1.5 font-mono text-[#9DA7B5]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Net PnL ($)</label>
                  <input
                    type="number"
                    step="any"
                    value={draft.pnlUsdt}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      setDraft({
                        ...draft,
                        pnlUsdt: val,
                        outcome: val > 0 ? 'WIN' : val < 0 ? 'LOSS' : 'BREAKEVEN',
                      });
                    }}
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2 py-1.5 font-mono text-[#F8FAFC]"
                  />
                </div>
              </div>

              {/* Row 3: Outcome, Exit Trigger, Emotion, Rating, Followed Plan */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Outcome</label>
                  <select
                    value={draft.outcome}
                    onChange={(e) =>
                      setDraft({ ...draft, outcome: e.target.value as JournalOutcome })
                    }
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-1.5 font-mono text-[#F8FAFC]"
                  >
                    <option value="WIN">WIN</option>
                    <option value="LOSS">LOSS</option>
                    <option value="BREAKEVEN">BREAKEVEN</option>
                    <option value="OPEN">OPEN</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Exit Trigger</label>
                  <select
                    value={draft.exitTrigger ?? 'Take-Profit Hit'}
                    onChange={(e) =>
                      setDraft({ ...draft, exitTrigger: e.target.value as JournalExitTrigger })
                    }
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-1.5 text-[#F8FAFC]"
                  >
                    {JOURNAL_EXIT_TRIGGERS.map((tr) => (
                      <option key={tr} value={tr}>
                        {tr}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Emotional State</label>
                  <select
                    value={draft.emotion}
                    onChange={(e) =>
                      setDraft({ ...draft, emotion: e.target.value as JournalEmotion })
                    }
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md px-2.5 py-1.5 text-[#F8FAFC]"
                  >
                    {JOURNAL_EMOTIONS.map((em) => (
                      <option key={em} value={em}>
                        {em}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">
                    Process Rating & Plan
                  </label>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-0.5">
                      {([1, 2, 3, 4, 5] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setDraft({ ...draft, rating: r })}
                          className="cursor-pointer"
                          aria-label={`Rate ${r} stars`}
                        >
                          <Star
                            className={`w-4 h-4 ${
                              r <= draft.rating
                                ? 'text-[#F0B90B] fill-[#F0B90B]'
                                : 'text-[#374151]'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[#EAECEF] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.followedPlan}
                        onChange={(e) => setDraft({ ...draft, followedPlan: e.target.checked })}
                        className="accent-[#0ECB81]"
                      />
                      Followed Plan
                    </label>
                  </div>
                </div>
              </div>

              {/* Row 4: Dedicated ENTRY REASON & EXIT REASON with quick preset chips */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-1">
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-[#0ECB81] uppercase tracking-wider font-mono">
                    Entry Reason (Why did you enter?)
                  </label>
                  <textarea
                    rows={3}
                    value={draft.entryReason ?? ''}
                    onChange={(e) => setDraft({ ...draft, entryReason: e.target.value })}
                    placeholder="Record exact trigger, indicator confluence, higher-TF trend, or spread…"
                    className="w-full bg-[#06070A] border border-[#0ECB81]/30 rounded-md p-2.5 text-[#EAECEF]"
                  />
                  <div className="flex flex-wrap gap-1">
                    {ENTRY_REASON_PRESETS.slice(0, 5).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => appendReasonPreset('entryReason', preset)}
                        className="px-2 py-0.5 rounded border border-white/[0.07] bg-[#06070A] hover:border-[#0ECB81]/50 text-[10px] text-[#9DA7B5] hover:text-[#D1FAE5] cursor-pointer"
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-[#38BDF8] uppercase tracking-wider font-mono">
                    Exit Reason (Why did you close / manage?)
                  </label>
                  <textarea
                    rows={3}
                    value={draft.exitReason ?? ''}
                    onChange={(e) => setDraft({ ...draft, exitReason: e.target.value })}
                    placeholder="Record why you exited: target hit, stop triggered, news risk, early manual exit…"
                    className="w-full bg-[#06070A] border border-[#38BDF8]/30 rounded-md p-2.5 text-[#EAECEF]"
                  />
                  <div className="flex flex-wrap gap-1">
                    {EXIT_REASON_PRESETS.slice(0, 5).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => appendReasonPreset('exitReason', preset)}
                        className="px-2 py-0.5 rounded border border-white/[0.07] bg-[#06070A] hover:border-[#38BDF8]/50 text-[10px] text-[#9DA7B5] hover:text-[#BAE6FD] cursor-pointer"
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Row 5: Pre-Trade 5-Item Discipline Checklist */}
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-mono uppercase text-[#9DA7B5] inline-flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5 text-[#0ECB81]" />
                    Discipline Checklist
                  </span>
                  <span className="font-mono tabular-nums text-[#0ECB81]">
                    {draftDerived.checksPassed} / 5 checked
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-2 text-[11px] text-[#CBD5E1]">
                  {(
                    [
                      ['stopLossDefined', 'Hard stop-loss placed'],
                      ['riskWithinLimit', 'Risk ≤ 2% of equity'],
                      ['trendAligned', 'Aligned with HTF trend'],
                      ['calendarChecked', 'Checked E.A.T news calendar'],
                      ['clearInvalidation', 'Clear invalidation price'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.checklistPassed[key]}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            checklistPassed: {
                              ...draft.checklistPassed,
                              [key]: e.target.checked,
                            },
                          })
                        }
                        className="accent-[#0ECB81]"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>

              {/* Row 6: Mistake Tags & Setup Tags */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div>
                  <div className="text-[11px] text-[#FCA5A5] mb-1.5 font-medium">
                    Mistake Tags (feeds Mistake Detector automatically)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {MISTAKE_TAGS.map((m) => {
                      const active = draft.mistakes.includes(m);
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => toggleDraftMistake(m)}
                          className={`px-2 py-1 rounded text-[11px] cursor-pointer border ${
                            active
                              ? 'border-[#F6465D]/60 bg-[#F6465D]/15 text-[#FCA5A5]'
                              : 'border-white/[0.08] bg-[#06070A] text-[#848E9C] hover:text-[#EAECEF]'
                          }`}
                        >
                          {m}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#9DA7B5] mb-1.5 font-medium">
                    Setup / Confluence Tags
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {SETUP_TAG_PRESETS.map((tag) => {
                      const active = draft.setupTags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleDraftSetupTag(tag)}
                          className={`px-2 py-1 rounded text-[11px] cursor-pointer border ${
                            active
                              ? 'border-[#A78BFA]/60 bg-[#A78BFA]/15 text-[#E9D5FF]'
                              : 'border-white/[0.08] bg-[#06070A] text-[#848E9C] hover:text-[#EAECEF]'
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Row 7: Execution Notes & Key Lesson */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] text-[#848E9C] mb-1">Execution Notes</label>
                  <textarea
                    rows={2}
                    value={draft.executionNotes}
                    onChange={(e) => setDraft({ ...draft, executionNotes: e.target.value })}
                    placeholder="Fill quality, slippage, scaling, M-Pesa receipt code…"
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md p-2 text-[#EAECEF]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#F0B90B] mb-1">
                    Key Lesson Learned
                  </label>
                  <textarea
                    rows={2}
                    value={draft.lesson}
                    onChange={(e) => setDraft({ ...draft, lesson: e.target.value })}
                    placeholder="One concrete thing to repeat or fix on the next setup…"
                    className="w-full bg-[#06070A] border border-white/[0.09] rounded-md p-2 text-[#EAECEF]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-3.5 py-1.5 rounded-md border border-white/[0.09] text-xs text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[#0ECB81] hover:bg-[#14E090] text-[#06070A] text-xs font-semibold cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  {editingId ? 'Save Review Changes' : 'Save Trade Entry'}
                </button>
              </div>
            </form>
          )}

          {/* Recorded Trade Cards */}
          {filteredEntries.length === 0 ? (
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-10 text-center space-y-2">
              <div className="text-sm text-[#EAECEF]">No journal entries match your filters.</div>
              <div className="text-xs text-[#6E7785]">
                Record a trade manually or click Import to pull filled trades from your live ledger.
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredEntries.map((entry) => {
                const pnlColor =
                  entry.pnlUsdt > 0
                    ? 'text-[#0ECB81]'
                    : entry.pnlUsdt < 0
                      ? 'text-[#F6465D]'
                      : 'text-[#9DA7B5]';
                const isConfirming = confirmDeleteId === entry.id;
                const riskUsd = computeEntryRiskUsdt(entry);
                const realizedR = computeRealizedR(entry, analytics.avgLossUsdt);
                const plannedRR = computePlannedRR(
                  entry.entryPrice,
                  entry.stopLoss,
                  entry.takeProfit,
                  entry.side
                );
                const sessionLabel = entry.sessionTag ?? inferEatSession(entry.createdAt);
                const entryReasonText = entry.entryReason?.trim() || entry.thesis?.trim() || '';
                const exitReasonText = entry.exitReason?.trim() || '';
                const needsRev =
                  entry.needsReview ||
                  (!entry.entryReason?.trim() && (!entry.thesis?.trim() || entry.thesis.startsWith('Imported '))) ||
                  (entry.outcome !== 'OPEN' && !exitReasonText && !entry.lesson?.trim());

                return (
                  <article
                    key={entry.id}
                    className={`rounded-xl border bg-[#0B0E13] p-4 space-y-3 ${
                      needsRev ? 'border-[#F0B90B]/35' : 'border-white/[0.07]'
                    }`}
                  >
                    {/* Card Header */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-sm text-[#F8FAFC]">
                            {entry.symbol}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-sm font-mono text-[10px] font-semibold ${
                              entry.side === 'LONG' || entry.side === 'BUY'
                                ? 'bg-[#0ECB81]/15 text-[#0ECB81]'
                                : 'bg-[#F6465D]/15 text-[#F6465D]'
                            }`}
                          >
                            {entry.side}
                            {entry.leverage && entry.market === 'FUTURES' ? ` ${entry.leverage}×` : ''}
                          </span>
                          <span className="text-[#848E9C] font-mono text-[11px]">
                            {entry.market} · {entry.timeframe} · {entry.mode}
                          </span>
                          <span className="text-[#38BDF8] font-medium">{entry.strategy}</span>
                          {entry.exitTrigger && (
                            <span className="px-1.5 py-0.5 rounded-sm border border-white/[0.08] bg-[#06070A] font-mono text-[10px] text-[#CBD5E1]">
                              {entry.exitTrigger}
                            </span>
                          )}
                          {needsRev && (
                            <button
                              type="button"
                              onClick={() => openEditForm(entry)}
                              className="px-1.5 py-0.5 rounded-sm border border-[#F0B90B]/45 bg-[#F0B90B]/15 font-mono text-[10px] text-[#F0B90B] cursor-pointer"
                            >
                              Add Entry/Exit Reason
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono text-[#6E7785]">
                          <span>{formatDateTimeInTz(entry.createdAt, 'EAT')}</span>
                          <span>· {sessionLabel}</span>
                          <span>
                            · Emotion:{' '}
                            <span
                              className={
                                entry.emotion === 'FOMO' ||
                                entry.emotion === 'Revenge' ||
                                entry.emotion === 'Anxious'
                                  ? 'text-[#FCA5A5]'
                                  : 'text-[#CBD5E1]'
                              }
                            >
                              {entry.emotion}
                            </span>
                          </span>
                          <span
                            className={entry.followedPlan ? 'text-[#0ECB81]' : 'text-[#F6465D]'}
                          >
                            · {entry.followedPlan ? 'Followed plan' : 'Broke plan'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right font-mono tabular-nums">
                          <div className={`text-sm font-bold ${pnlColor}`}>
                            {formatMoney(entry.pnlUsdt, displayCurrency, {
                              signed: true,
                              hide: hideBalances,
                            })}
                          </div>
                          <div className="flex items-center justify-end gap-2 mt-0.5 text-[10px]">
                            {realizedR !== null && (
                              <span
                                className={
                                  realizedR >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                                }
                              >
                                {realizedR >= 0 ? '+' : ''}
                                {realizedR}R
                              </span>
                            )}
                            <span className="inline-flex items-center gap-0.5">
                              {Array.from({ length: 5 }).map((_, i) => (
                                <Star
                                  key={i}
                                  className={`w-2.5 h-2.5 ${
                                    i < entry.rating
                                      ? 'text-[#F0B90B] fill-[#F0B90B]'
                                      : 'text-[#2D3644]'
                                  }`}
                                />
                              ))}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              onJumpToModule(
                                marketToModule(entry.market),
                                entry.market === 'P2P' ? undefined : entry.symbol
                              )
                            }
                            title={`Open ${entry.symbol} in ${entry.market}`}
                            className="p-1.5 rounded border border-white/[0.07] text-[#848E9C] hover:text-[#38BDF8] cursor-pointer"
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditForm(entry)}
                            title="Edit trade review"
                            className="p-1.5 rounded border border-white/[0.07] text-[#848E9C] hover:text-[#F8FAFC] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {isConfirming ? (
                            <button
                              type="button"
                              onClick={() => {
                                store.deleteJournalEntry(entry.id);
                                setConfirmDeleteId(null);
                              }}
                              className="px-2 py-1 rounded bg-[#F6465D] text-white text-[10px] font-semibold cursor-pointer"
                            >
                              Delete
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(entry.id);
                                window.setTimeout(
                                  () =>
                                    setConfirmDeleteId((cur) => (cur === entry.id ? null : cur)),
                                  3000
                                );
                              }}
                              title="Delete entry"
                              className="p-1.5 rounded border border-white/[0.07] text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Exact Price & Risk Line */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 rounded-md bg-[#06070A] border border-white/[0.05] text-[11px] font-mono tabular-nums text-[#9DA7B5]">
                      <span>
                        Entry <strong className="text-[#F8FAFC]">{entry.entryPrice}</strong>
                      </span>
                      {entry.stopLoss !== undefined && (
                        <span>
                          SL <strong className="text-[#F6465D]">{entry.stopLoss}</strong>
                        </span>
                      )}
                      {entry.takeProfit !== undefined && (
                        <span>
                          TP <strong className="text-[#0ECB81]">{entry.takeProfit}</strong>
                        </span>
                      )}
                      <span>
                        Exit{' '}
                        <strong className="text-[#F8FAFC]">
                          {entry.exitPrice !== undefined ? entry.exitPrice : 'Open'}
                        </strong>
                      </span>
                      {riskUsd !== null && (
                        <span>
                          Risk <strong className="text-[#F0B90B]">${riskUsd.toFixed(2)}</strong>
                        </span>
                      )}
                      {plannedRR !== null && (
                        <span>
                          Plan R:R <strong className="text-[#38BDF8]">1:{plannedRR}</strong>
                        </span>
                      )}
                      {entry.feeUsdt !== undefined && entry.feeUsdt > 0 && (
                        <span>Fee ${entry.feeUsdt.toFixed(2)}</span>
                      )}
                    </div>

                    {/* Dedicated Entry Reason · Exit Reason · Lesson Columns */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
                      <div>
                        <div className="text-[#0ECB81] font-mono uppercase text-[10px]">
                          Entry Reason
                        </div>
                        <p className="text-[#EAECEF] mt-0.5 leading-relaxed">
                          {entryReasonText || 'Not recorded yet — click edit to log entry thesis.'}
                        </p>
                      </div>
                      <div>
                        <div className="text-[#38BDF8] font-mono uppercase text-[10px]">
                          Exit Reason
                        </div>
                        <p className="text-[#CBD5E1] mt-0.5 leading-relaxed">
                          {exitReasonText ||
                            (entry.outcome === 'OPEN'
                              ? 'Position still open.'
                              : entry.executionNotes || 'Not recorded yet.')}
                        </p>
                      </div>
                      <div>
                        <div className="text-[#F0B90B] font-mono uppercase text-[10px]">
                          Key Lesson
                        </div>
                        <p className="text-[#FDE68A]/90 mt-0.5 leading-relaxed">
                          {entry.lesson || '—'}
                        </p>
                      </div>
                    </div>

                    {/* Tags Footer */}
                    {(entry.mistakes.length > 0 || (entry.setupTags && entry.setupTags.length > 0)) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.05]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {entry.mistakes.map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setActiveTab('mistakes')}
                              className="px-2 py-0.5 rounded-sm border border-[#F6465D]/35 bg-[#F6465D]/10 text-[10px] font-mono text-[#FCA5A5] hover:border-[#F6465D]/65 cursor-pointer"
                            >
                              {m}
                            </button>
                          ))}
                          {entry.setupTags?.map((t) => (
                            <span
                              key={t}
                              className="px-2 py-0.5 rounded-sm border border-[#A78BFA]/25 bg-[#A78BFA]/10 text-[10px] font-mono text-[#DDD6FE]"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                        {entry.checklistPassed && (
                          <span className="text-[10px] font-mono text-[#6E7785]">
                            Checklist{' '}
                            {Object.values(entry.checklistPassed).filter(Boolean).length}/5
                          </span>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: WIN RATE & RISK RATE ANALYTICS */}
      {activeTab === 'analytics' && (
        <JournalAnalyticsPanel
          analytics={analytics}
          accountEquityUsdt={store.metrics.totalEquity}
          displayCurrency={displayCurrency}
          hideBalances={hideBalances}
          onOpenLesson={openLessonInAcademy}
        />
      )}

      {/* TAB 3: REPEATED MISTAKE DETECTOR */}
      {activeTab === 'mistakes' && (
        <MistakeDetectorPanel
          analytics={analytics}
          displayCurrency={displayCurrency}
          hideBalances={hideBalances}
          onFilterByMistake={jumpToMistakeFilter}
          onOpenLesson={openLessonInAcademy}
        />
      )}

      {/* TAB 4: TRADING LESSONS & TUTORIALS ACADEMY */}
      {activeTab === 'academy' && (
        <EducationAcademyPanel
          topMistakes={analytics.mistakeStats}
          initialLessonId={targetLessonId}
          onClearInitialLesson={() => setTargetLessonId(null)}
          onJumpToModule={onJumpToModule}
        />
      )}
    </div>
  );
};
