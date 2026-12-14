import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Layers,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Unlock,
  X,
  XCircle,
} from 'lucide-react';
import { ModuleId } from '../types/trading';
import { TradingStore } from '../store/useTradingStore';
import {
  AutopilotConfig,
  AutopilotMarketScope,
  AutopilotSignalDirection,
  AutopilotSignalGrade,
  AutopilotStatusSnapshot,
  CoreEngineArchitectureSnapshot,
  DailyExecutionNote,
  DailyNoteEvent,
  EvaluatedOpenOrder,
  EvaluatedPosition,
  ExecutionControlMode,
  PendingApprovalOrder,
  ServerHealthSnapshot,
  SpotEngineScanResponse,
  UpgradedStrongSignal,
  binanceApi,
  getOperatorToken,
} from '../services/binanceClient';
import { detectAccidentalSensitiveInput } from '../utils/credentialGuard';

interface AutopilotMachineProps {
  store: TradingStore;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

type AutopilotTab = 'signals' | 'pipeline' | 'approvals' | 'protection' | 'notes' | 'settings';
type SignalFilter = 'ALL' | 'QUALIFIED' | 'LONG' | 'SHORT' | 'FUTURES' | 'STOCKS';
type NoteEventFilter = 'ALL' | 'EXECUTION' | 'PROTECTION' | 'SIGNALS' | 'NOTES';

const WATCHLIST_UNIVERSE = [
  'BTCUSDT',
  'ETHUSDT',
  'BNBUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'ADAUSDT',
  'DOGEUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'DOTUSDT',
  'TRXUSDT',
  'LTCUSDT',
  'MATICUSDT',
  'ATOMUSDT',
  'NEARUSDT',
  'SUIUSDT',
] as const;

const STOCK_WATCHLIST_UNIVERSE = [
  'NVDA',
  'AAPL',
  'MSFT',
  'GOOGL',
  'AMZN',
  'META',
  'TSLA',
  'AMD',
  'SPY',
  'QQQ',
  'SMH',
  'IBIT',
  'AVGO',
  'NFLX',
  'JPM',
  'VOO',
] as const;

const INTERVAL_PRESETS = [
  { sec: 60, label: '1 min' },
  { sec: 180, label: '3 min' },
  { sec: 300, label: '5 min' },
  { sec: 900, label: '15 min' },
] as const;

function formatEatTime(ts: number | null | undefined, includeDate = false): string {
  if (!ts) return '—';
  const eatMs = ts + 3 * 60 * 60 * 1000;
  const d = new Date(eatMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  if (!includeDate) return `${hh}:${mm}:${ss} EAT`;
  const yyyy = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const da = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mo}-${da} ${hh}:${mm}:${ss} EAT`;
}

function formatCountdown(targetTs: number | null, nowMs: number): string {
  if (!targetTs) return '—';
  const diffSec = Math.max(0, Math.floor((targetTs - nowMs) / 1000));
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatPrice(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0';
  if (value >= 1000) return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (value >= 10) return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  if (value >= 1) return value.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 4 });
  return value.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

function formatUsd(value: number, signed = false): string {
  const abs = Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (value < 0) return `-$${abs}`;
  if (signed && value > 0) return `+$${abs}`;
  return `$${abs}`;
}

function csvEscape(raw: string | number | null | undefined): string {
  const str = String(raw ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadBlob(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function gradeBadgeStyle(grade: AutopilotSignalGrade): string {
  switch (grade) {
    case 'A+ STRONG':
      return 'border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#6EE7B7]';
    case 'A HIGH':
      return 'border-[#38BDF8]/45 bg-[#38BDF8]/15 text-[#BAE6FD]';
    case 'B MODERATE':
      return 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#FDE68A]';
    case 'C WEAK':
      return 'border-white/[0.14] bg-white/[0.04] text-[#CBD5E1]';
    default:
      return 'border-white/[0.08] bg-white/[0.02] text-[#6E7785]';
  }
}

function directionTile(dir: AutopilotSignalDirection, label: string) {
  const style =
    dir === 'LONG'
      ? 'border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#0ECB81]'
      : dir === 'SHORT'
        ? 'border-[#F6465D]/40 bg-[#F6465D]/12 text-[#F6465D]'
        : 'border-white/[0.09] bg-white/[0.03] text-[#848E9C]';
  const arrow = dir === 'LONG' ? '▲' : dir === 'SHORT' ? '▼' : '·';
  return (
    <span
      key={label}
      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-mono tabular-nums ${style}`}
      title={`${label} bias: ${dir}`}
    >
      <span className="opacity-75">{label}</span>
      <span>{arrow}</span>
    </span>
  );
}

function orderVerdictStyle(verdict: EvaluatedOpenOrder['verdict']): string {
  switch (verdict) {
    case 'KEEP':
      return 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#6EE7B7]';
    case 'CANCEL_NO_HOPE':
      return 'border-[#F6465D]/50 bg-[#F6465D]/15 text-[#FDA4AF]';
    case 'CANCEL_REVERSED':
      return 'border-[#F6465D]/45 bg-[#F6465D]/12 text-[#FCA5A5]';
    case 'CANCEL_STALE':
      return 'border-[#F0B90B]/45 bg-[#F0B90B]/12 text-[#FDE68A]';
    case 'CANCEL_DIVERSE':
      return 'border-[#A78BFA]/45 bg-[#A78BFA]/12 text-[#DDD6FE]';
  }
}

function positionVerdictStyle(verdict: EvaluatedPosition['verdict']): string {
  switch (verdict) {
    case 'HOLD':
      return 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#6EE7B7]';
    case 'WATCH':
      return 'border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[#FDE68A]';
    case 'CLOSE_REVERSED':
    case 'CLOSE_TP_REVERSAL':
    case 'CLOSE_NO_HOPE':
    case 'CLOSE_HARD_LOSS':
    case 'CLOSE_LIQ_RISK':
    case 'CLOSE_DRAWDOWN_BREACH':
      return 'border-[#F6465D]/55 bg-[#F6465D]/15 text-[#FDA4AF]';
  }
}

function noteEventCategory(kind: DailyNoteEvent['kind']): NoteEventFilter {
  if (kind === 'ORDER_EXECUTED' || kind === 'ORDER_SKIPPED') return 'EXECUTION';
  if (
    kind === 'ORDER_CANCELLED_HOPELESS' ||
    kind === 'ORDER_CANCELLED_DIVERSE' ||
    kind === 'POSITION_CLOSED_PROTECTION' ||
    kind === 'PROTECTION_DRY_RUN' ||
    kind === 'RISK_GUARD'
  ) {
    return 'PROTECTION';
  }
  if (kind === 'SIGNAL_STRONG' || kind === 'CYCLE') return 'SIGNALS';
  return 'NOTES';
}

function noteEventBadge(ev: DailyNoteEvent): { label: string; style: string } {
  switch (ev.kind) {
    case 'ORDER_EXECUTED':
      return { label: 'EXECUTED', style: 'border-[#0ECB81]/45 bg-[#0ECB81]/15 text-[#6EE7B7]' };
    case 'ORDER_SKIPPED':
      return { label: 'SKIPPED', style: 'border-white/[0.14] bg-white/[0.04] text-[#CBD5E1]' };
    case 'ORDER_CANCELLED_HOPELESS':
      return { label: 'CANCELLED', style: 'border-[#F6465D]/50 bg-[#F6465D]/15 text-[#FDA4AF]' };
    case 'ORDER_CANCELLED_DIVERSE':
      return { label: 'PRUNED', style: 'border-[#A78BFA]/45 bg-[#A78BFA]/15 text-[#DDD6FE]' };
    case 'POSITION_CLOSED_PROTECTION':
      return { label: 'CLOSED GUARD', style: 'border-[#F6465D]/55 bg-[#F6465D]/18 text-[#FECDD3]' };
    case 'PROTECTION_DRY_RUN':
      return { label: 'DRY-RUN FLAG', style: 'border-[#F0B90B]/45 bg-[#F0B90B]/12 text-[#FDE68A]' };
    case 'RISK_GUARD':
      return { label: 'RISK GUARD', style: 'border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#FEF08A]' };
    case 'SIGNAL_STRONG':
      return { label: 'STRONG SIG', style: 'border-[#38BDF8]/45 bg-[#38BDF8]/15 text-[#BAE6FD]' };
    case 'CYCLE':
      return { label: 'SCAN CYCLE', style: 'border-white/[0.12] bg-white/[0.03] text-[#94A3B8]' };
    case 'OPERATOR_NOTE':
      return { label: 'NOTE', style: 'border-[#F0B90B]/35 bg-[#F0B90B]/10 text-[#FDE68A]' };
    default:
      return { label: 'ENGINE', style: 'border-[#38BDF8]/35 bg-[#38BDF8]/10 text-[#7DD3FC]' };
  }
}

export const AutopilotMachine: React.FC<AutopilotMachineProps> = ({ store, onJumpToModule }) => {
  const [activeTab, setActiveTab] = useState<AutopilotTab>('signals');
  const [status, setStatus] = useState<AutopilotStatusSnapshot | null>(null);
  const [health, setHealth] = useState<ServerHealthSnapshot | null>(null);
  const [architecture, setArchitecture] = useState<CoreEngineArchitectureSnapshot | null>(null);
  const [spotEngine, setSpotEngine] = useState<SpotEngineScanResponse | null>(null);
  const [spotScanning, setSpotScanning] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [copiedHealthUrl, setCopiedHealthUrl] = useState(false);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Operator session state (token strictly in JS memory via binanceClient)
  const [isUnlocked, setIsUnlocked] = useState(() => Boolean(getOperatorToken()));
  const [authMode, setAuthMode] = useState<'env' | 'claimed' | 'unclaimed'>('env');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Action states
  const [busyAction, setBusyAction] = useState<'toggle' | 'cycle' | 'scanOnly' | 'sweep' | 'save' | 'note' | 'mode' | null>(null);
  const [analyzingPairId, setAnalyzingPairId] = useState<string | null>(null);
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [queueingSignalId, setQueueingSignalId] = useState<string | null>(null);
  const [approvalEdits, setApprovalEdits] = useState<
    Record<string, { notionalUsdt: string; stopLoss: string; takeProfit: string; leverage: string }>
  >({});
  const [confirmLiveSweep, setConfirmLiveSweep] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // Signals filter & expanded row
  const [signalFilter, setSignalFilter] = useState<SignalFilter>('ALL');
  const [signalSearch, setSignalSearch] = useState('');
  const [expandedSignalId, setExpandedSignalId] = useState<string | null>(null);

  // Daily execution notes state
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [activeNote, setActiveNote] = useState<DailyExecutionNote | null>(null);
  const [activeMarkdown, setActiveMarkdown] = useState('');
  const [noteLoading, setNoteLoading] = useState(false);
  const [noteFilter, setNoteFilter] = useState<NoteEventFilter>('ALL');
  const [noteInput, setNoteInput] = useState('');
  const [noteWarning, setNoteWarning] = useState<string | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);

  // Config draft state
  const [draft, setDraft] = useState<AutopilotConfig | null>(null);
  const [draftDirty, setDraftDirty] = useState(false);
  const draftDirtyRef = useRef(draftDirty);
  const hasLoadedStatusRef = useRef(false);

  useEffect(() => {
    draftDirtyRef.current = draftDirty;
  }, [draftDirty]);

  const loadStatus = useCallback(async (syncDraftIfClean = true) => {
    const [res, hRes, archRes, spotRes] = await Promise.all([
      binanceApi.getAutopilotStatus(),
      binanceApi.getHealthStatus(),
      binanceApi.getEngineArchitecture(),
      binanceApi.getSpotEngineSignals(),
    ]);
    if (hRes.ok) {
      setHealth(hRes.data);
    }
    if (archRes.ok) {
      setArchitecture(archRes.data);
    }
    if (spotRes.ok) {
      setSpotEngine(spotRes.data);
    }
    if (res.ok) {
      hasLoadedStatusRef.current = true;
      setStatus(res.data);
      setIsUnlocked(Boolean(getOperatorToken()));
      if (syncDraftIfClean) {
        setDraft((prev) =>
          !prev || !draftDirtyRef.current
            ? {
                ...res.data.config,
                symbols: [...res.data.config.symbols],
                stockSymbols: [...(res.data.config.stockSymbols ?? [])],
              }
            : prev
        );
      }
      if (res.data.todayNote?.dayKey) {
        setSelectedDay((prev) => prev ?? res.data.todayNote.dayKey);
      }
    } else if (!hasLoadedStatusRef.current) {
      setBanner({ kind: 'err', text: res.error });
    }
    setLoading(false);
  }, []);

  const handleRefreshSpotEngine = async () => {
    setSpotScanning(true);
    if (isUnlocked) {
      const scanRes = await binanceApi.scanSpotEngineSignals();
      if (scanRes.ok) {
        setSpotEngine(scanRes.data);
        setBanner({
          kind: 'ok',
          text: `Spot Engine updated ${scanRes.data.plans.length} pairs in ${scanRes.data.scanLatencyMs}ms (${scanRes.data.buyZoneReadyCount} in Buy Zone · automation suspended).`,
        });
      } else {
        setBanner({ kind: 'err', text: scanRes.error });
      }
    }
    const [archRes, spotRes] = await Promise.all([
      binanceApi.getEngineArchitecture(),
      binanceApi.getSpotEngineSignals(),
    ]);
    if (archRes.ok) setArchitecture(archRes.data);
    if (spotRes.ok) setSpotEngine(spotRes.data);
    setSpotScanning(false);
  };

  const handleDownloadSourceZip = async () => {
    if (!isUnlocked) {
      setBanner({
        kind: 'warn',
        text: 'Unlock your operator passcode at the top of this page to download the sanitized full-app source ZIP.',
      });
      return;
    }
    setZipBusy(true);
    const res = await binanceApi.downloadSourceZip();
    setZipBusy(false);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: res.error });
      return;
    }
    setBanner({
      kind: 'ok',
      text: `Downloaded ${res.filename} (${res.fileCount} files · ${Math.round(res.sizeBytes / 1024)} KB · secrets excluded).`,
    });
  };

  const loadNoteForDay = useCallback(async (dayKey?: string) => {
    setNoteLoading(true);
    const res = await binanceApi.getAutopilotNotes(dayKey);
    if (res.ok) {
      setActiveNote(res.data.note);
      setActiveMarkdown(res.data.markdown);
      if (res.data.note?.dayKey) {
        setSelectedDay(res.data.note.dayKey);
      }
    }
    setNoteLoading(false);
  }, []);

  // Initial fetch + auth mode probe
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [stRes, bRes, nRes, hRes, archRes, spotRes] = await Promise.all([
        binanceApi.getAutopilotStatus(),
        binanceApi.getStatus(),
        binanceApi.getAutopilotNotes(),
        binanceApi.getHealthStatus(),
        binanceApi.getEngineArchitecture(),
        binanceApi.getSpotEngineSignals(),
      ]);
      if (!alive) return;
      if (hRes.ok) {
        setHealth(hRes.data);
      }
      if (archRes.ok) {
        setArchitecture(archRes.data);
      }
      if (spotRes.ok) {
        setSpotEngine(spotRes.data);
      }
      if (bRes.ok) {
        setAuthMode(bRes.data.authMode);
      }
      if (stRes.ok) {
        hasLoadedStatusRef.current = true;
        setStatus(stRes.data);
        setDraft({
          ...stRes.data.config,
          symbols: [...stRes.data.config.symbols],
          stockSymbols: [...(stRes.data.config.stockSymbols ?? [])],
        });
        if (stRes.data.todayNote?.dayKey) {
          setSelectedDay(stRes.data.todayNote.dayKey);
        }
      } else {
        setBanner({ kind: 'err', text: stRes.error });
      }
      if (nRes.ok) {
        setActiveNote(nRes.data.note);
        setActiveMarkdown(nRes.data.markdown);
      }
      setIsUnlocked(Boolean(getOperatorToken()));
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Soft 15s background polling while mounted
  useEffect(() => {
    const id = window.setInterval(() => {
      void loadStatus(true);
    }, 15_000);
    return () => window.clearInterval(id);
  }, [loadStatus]);

  // 1s live clock & next-cycle countdown ticker
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Sync todayNote into activeNote when viewing today
  useEffect(() => {
    if (status?.todayNote?.dayKey && selectedDay === status.todayNote.dayKey && activeTab !== 'notes') {
      setActiveNote(status.todayNote);
    }
  }, [status, selectedDay, activeTab]);

  // Refresh full markdown note when opening Notes tab
  useEffect(() => {
    if (activeTab === 'notes') {
      void loadNoteForDay(selectedDay ?? undefined);
    }
  }, [activeTab, selectedDay, loadNoteForDay]);

  // Auto-reset two-click sweep confirmation after 8 seconds
  useEffect(() => {
    if (!confirmLiveSweep) return;
    const t = window.setTimeout(() => setConfirmLiveSweep(false), 8000);
    return () => window.clearTimeout(t);
  }, [confirmLiveSweep]);

  // Keep unlocked state synchronized with global top-bar operator session
  useEffect(() => {
    setIsUnlocked(store.isOperatorUnlocked);
    setAuthMode(store.operatorAuthMode);
    if (store.isOperatorUnlocked) {
      void loadStatus(true);
    }
  }, [store.isOperatorUnlocked, store.operatorAuthMode, loadStatus]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = passcodeInput.trim();
    if (code.length < 4) {
      setAuthError('Enter your operator passcode (minimum 4 characters).');
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    const res = await store.unlockOperatorSession(code);
    setAuthBusy(false);
    if (!res.ok) {
      setAuthError(res.error ?? 'Invalid operator passcode.');
      return;
    }
    setIsUnlocked(true);
    setPasscodeInput('');
    setShowPasscode(false);
    setBanner({
      kind: 'ok',
      text: 'Binance session unlocked across the entire app. Real account balances, positions, TP/SL orders, and 24/7 execution controls are active.',
    });
    await Promise.all([loadStatus(true), loadNoteForDay(selectedDay ?? undefined)]);
  };

  const handleLock = async () => {
    await store.lockOperatorSession();
    setIsUnlocked(false);
    setConfirmLiveSweep(false);
    setBanner({ kind: 'warn', text: 'Operator session locked. The 24/7 server loop keeps its current running state.' });
    await loadStatus(false);
  };

  const handleSwitchExecutionMode = async (mode: ExecutionControlMode) => {
    if (!isUnlocked) {
      setBanner({ kind: 'warn', text: 'Unlock your Binance operator session first to change the execution mode.' });
      return;
    }
    setBusyAction('mode');
    setBanner(null);
    const res = await binanceApi.updateAutopilotConfig({
      executionMode: mode,
      autoExecuteEntries: mode === 'AUTO',
    });
    setBusyAction(null);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: res.error });
      return;
    }
    setStatus(res.data.status);
    setDraft({
      ...res.data.config,
      symbols: [...res.data.config.symbols],
      stockSymbols: [...(res.data.config.stockSymbols ?? [])],
    });
    setDraftDirty(false);
    void store.refreshExecutionMeta();
    const desc =
      mode === 'AUTO'
        ? 'AUTOMATIC — server executes strong Futures & Stock setups automatically with TP & SL brackets.'
        : mode === 'APPROVED'
          ? 'APPROVED — server automatically queues strong Futures & Stock setups with TP & SL for your 1-click approval.'
          : 'MANUAL — zero auto-entries; scanning, account sync, TP/SL tracking & capital protection stay automatic.';
    setBanner({ kind: 'ok', text: `Execution mode switched to ${desc}` });
    if (mode === 'APPROVED' && (res.data.status.pendingApprovalsCount ?? 0) > 0) {
      setActiveTab('approvals');
    }
  };

  const handleQueueSignalForApproval = async (sig: UpgradedStrongSignal) => {
    if (!isUnlocked) {
      setBanner({ kind: 'warn', text: 'Unlock your operator session first to queue a signal for approval.' });
      return;
    }
    if (sig.direction === 'NEUTRAL') {
      setBanner({ kind: 'warn', text: `${sig.symbol} is NEUTRAL — wait for a directional setup.` });
      return;
    }
    setQueueingSignalId(sig.id);
    setBanner(null);
    const res = await binanceApi.queueApprovalOrder({
      symbol: sig.symbol,
      market: sig.market,
      side: sig.direction === 'SHORT' ? 'SELL' : 'BUY',
      orderType: 'MARKET',
      notionalUsdt: status?.config.notionalUsdt ?? 40,
      leverage:
        sig.market === 'FUTURES' || sig.market === 'STOCKS'
          ? status?.config.leverage ?? 4
          : undefined,
      marginMode: sig.market === 'FUTURES' ? 'ISOLATED' : undefined,
      entryPrice: sig.levels.entry,
      stopLoss: sig.levels.stopLoss,
      takeProfit: sig.levels.takeProfit2,
      takeProfit1: sig.levels.takeProfit1,
      score: sig.score,
      mtfLabel: `${sig.mtfBias.tf15m}/${sig.mtfBias.tf1h}/${sig.mtfBias.tf4h}`,
      summary: sig.summary,
      sourceLabel: sig.market === 'STOCKS' ? 'Autopilot Stock Scanner' : 'Autopilot Strong Scanner',
    });
    setQueueingSignalId(null);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: res.error });
      return;
    }
    setStatus(res.data.status);
    void store.refreshExecutionMeta();
    setBanner({
      kind: 'ok',
      text: `Queued ${sig.direction} ${sig.symbol} (${sig.market}) with SL ${formatPrice(sig.levels.stopLoss)} & TP ${formatPrice(sig.levels.takeProfit2)} in Approval Queue.`,
    });
    setActiveTab('approvals');
  };

  const getApprovalDraft = (item: PendingApprovalOrder) =>
    approvalEdits[item.id] ?? {
      notionalUsdt: String(item.notionalUsdt),
      stopLoss: String(item.stopLoss),
      takeProfit: String(item.takeProfit),
      leverage: String(item.leverage ?? status?.config.leverage ?? 4),
    };

  const patchApprovalDraft = (
    item: PendingApprovalOrder,
    patch: Partial<{ notionalUsdt: string; stopLoss: string; takeProfit: string; leverage: string }>
  ) => {
    setApprovalEdits((prev) => ({
      ...prev,
      [item.id]: { ...getApprovalDraft(item), ...patch },
    }));
  };

  const handleApproveOrder = async (item: PendingApprovalOrder) => {
    setApprovalBusyId(item.id);
    setBanner(null);
    const edit = getApprovalDraft(item);
    const notionalUsdt = parseFloat(edit.notionalUsdt);
    const stopLoss = parseFloat(edit.stopLoss);
    const takeProfit = parseFloat(edit.takeProfit);
    const leverage = parseInt(edit.leverage, 10);
    const res = await binanceApi.approvePendingOrder(item.id, {
      notionalUsdt: Number.isFinite(notionalUsdt) && notionalUsdt > 0 ? notionalUsdt : undefined,
      stopLoss: Number.isFinite(stopLoss) && stopLoss > 0 ? stopLoss : undefined,
      takeProfit: Number.isFinite(takeProfit) && takeProfit > 0 ? takeProfit : undefined,
      leverage:
        (item.market === 'FUTURES' || item.market === 'STOCKS') && Number.isFinite(leverage) && leverage >= 1
          ? leverage
          : undefined,
    });
    setApprovalBusyId(null);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: `Approval execution failed (${item.symbol}): ${res.error}` });
      return;
    }
    setStatus(res.data.status);
    const brackets = (res.data.item.protectiveOrders ?? [])
      .map((b) => `${b.type}:${formatPrice(b.price)}(${b.status})`)
      .join(' · ');
    setBanner({
      kind: 'ok',
      text:
        item.market === 'STOCKS'
          ? `Approved & opened automated Stock ${item.direction}: ${item.symbol} (${res.data.item.leverage ?? 1}x) @ $${formatPrice(res.data.avgPrice)} · SL $${formatPrice(res.data.item.stopLoss)} · TP $${formatPrice(res.data.item.takeProfit)}`
          : `Approved & executed on Binance: ${item.direction} ${item.symbol} (${item.market}) #${res.data.orderId ?? 'sent'} @ $${formatPrice(res.data.avgPrice)}${brackets ? ` · ${brackets}` : ''}`,
    });
    if (item.market === 'FUTURES') {
      void store.syncBinanceAccount(true, true);
    }
    void store.refreshExecutionMeta();
  };

  const handleRejectOrder = async (item: PendingApprovalOrder) => {
    setApprovalBusyId(item.id);
    setBanner(null);
    const res = await binanceApi.rejectPendingOrder(item.id, 'Rejected by operator');
    setApprovalBusyId(null);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: res.error });
      return;
    }
    setStatus(res.data.status);
    void store.refreshExecutionMeta();
    setBanner({ kind: 'warn', text: `Rejected queued order ${item.direction} ${item.symbol}.` });
  };

  const handleCloseStockPosition = async (posId: string, symbol: string) => {
    setApprovalBusyId(posId);
    setBanner(null);
    const res = await binanceApi.closeAutomatedStockPosition(posId);
    setApprovalBusyId(null);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: `Failed closing ${symbol}: ${res.error}` });
      return;
    }
    setStatus(res.data.status);
    setBanner({
      kind: res.data.pnlUsdt >= 0 ? 'ok' : 'warn',
      text: `Closed automated Stock position ${symbol} · Realized ${formatUsd(res.data.pnlUsdt, true)}.`,
    });
  };

  const handleToggleEngine = async () => {
    if (!status) return;
    setBusyAction('toggle');
    setBanner(null);
    const starting = !status.config.enabled;
    const res = starting ? await binanceApi.startAutopilot() : await binanceApi.stopAutopilot();
    setBusyAction(null);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: res.error });
      return;
    }
    setStatus(res.data.status);
    setDraft({
      ...res.data.status.config,
      symbols: [...res.data.status.config.symbols],
      stockSymbols: [...(res.data.status.config.stockSymbols ?? [])],
    });
    setDraftDirty(false);
    setBanner({
      kind: starting ? 'ok' : 'warn',
      text: starting
        ? `24/7 Autopilot STARTED — scanning ${res.data.status.config.symbols.length} Futures + ${res.data.status.config.stockSymbols?.length ?? 0} Stocks every ${res.data.status.config.intervalSec}s.`
        : '24/7 Autopilot PAUSED — automatic server cycles and auto-execution have been disarmed.',
    });
    if (activeTab === 'notes') void loadNoteForDay(selectedDay ?? undefined);
  };

  const handleRunCycle = async (allowExecution: boolean, forceAnalysis = false) => {
    setBusyAction(allowExecution ? 'cycle' : 'scanOnly');
    setBanner(null);
    const res = await binanceApi.runAutopilotCycle(allowExecution, forceAnalysis);
    setBusyAction(null);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: res.error });
      return;
    }
    setStatus(res.data.status);
    if (res.data.skipped) {
      setBanner({ kind: 'warn', text: res.data.reason ?? 'Cycle already in progress; skipped duplicate run.' });
    } else {
      const scanStatus = res.data.status.latestScanAnalysis;
      const aiTag =
        scanStatus?.status === 'AI_SYNTHESIZED'
          ? ` · AI: ${scanStatus.confirmedCount} confirmed, ${scanStatus.cautionCount} caution, ${scanStatus.conflictCount} conflict`
          : '';
      setBanner({
        kind: 'ok',
        text: `${allowExecution ? 'Full scan & analysis cycle' : 'Scan & analysis'} completed in ${(res.data.durationMs / 1000).toFixed(1)}s — ${res.data.signalsCount} evaluated, ${res.data.strongCount} strong${aiTag}, ${res.data.executedCount} executed, ${res.data.cancelledCount} cancelled.`,
      });
    }
    if (activeTab === 'notes') void loadNoteForDay(selectedDay ?? undefined);
    void store.syncBinanceAccount(true, true);
    void store.refreshExecutionMeta();
  };

  const handleAnalyzeSinglePair = async (sig: UpgradedStrongSignal) => {
    if (!isUnlocked) {
      setBanner({
        kind: 'warn',
        text: `Unlock your operator session above to run on-demand single-pair deep indicator & AI analysis on ${sig.symbol}.`,
      });
      return;
    }
    setAnalyzingPairId(sig.id);
    setBanner(null);
    const res = await binanceApi.analyzeSingleAutopilotPair(sig.symbol, sig.market);
    setAnalyzingPairId(null);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: `Single-pair analysis failed (${sig.symbol}): ${res.error}` });
      return;
    }
    setStatus(res.data.status);
    setExpandedSignalId(res.data.signal.id);
    const updated = res.data.signal;
    const aiVerdict = updated.aiAnalysis ? ` · AI ${updated.aiAnalysis.verdict}` : '';
    const sizeText =
      updated.recommendedNotionalUsdt > 0
        ? ` · Rec size $${updated.recommendedNotionalUsdt}`
        : ' · Blocked by Shield/AI';
    setBanner({
      kind: updated.lossMinShield?.passed === false || updated.aiAnalysis?.verdict === 'CONFLICT' ? 'warn' : 'ok',
      text: `Single-Pair Deep Analysis complete for ${updated.symbol} (${updated.market}): Score ${updated.score}/100${aiVerdict}${sizeText}.`,
    });
  };

  const handleRunSweep = async () => {
    if (!status) return;
    if (!status.config.dryRunProtectionOnly && !confirmLiveSweep) {
      setConfirmLiveSweep(true);
      return;
    }
    setConfirmLiveSweep(false);
    setBusyAction('sweep');
    setBanner(null);
    const res = await binanceApi.runAutopilotSweep();
    setBusyAction(null);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: res.error });
      return;
    }
    setStatus(res.data.status);
    const dryNote = res.data.dryRunFlags > 0 ? ` · ${res.data.dryRunFlags} dry-run flagged` : '';
    setBanner({
      kind: res.data.cancelledCount > 0 || res.data.closedCount > 0 ? 'warn' : 'ok',
      text: `Capital protection sweep complete — ${res.data.cancelledCount} open order(s) cancelled, ${res.data.closedCount} adverse position(s) closed${dryNote}.`,
    });
    if (activeTab === 'notes') void loadNoteForDay(selectedDay ?? undefined);
    void store.syncBinanceAccount(true, true);
  };

  const updateDraft = <K extends keyof AutopilotConfig>(key: K, value: AutopilotConfig[K]) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    setDraftDirty(true);
  };

  const toggleWatchlistSymbol = (sym: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const exists = prev.symbols.includes(sym);
      if (exists) {
        if (prev.symbols.length <= 1) return prev;
        return { ...prev, symbols: prev.symbols.filter((s) => s !== sym) };
      }
      if (prev.symbols.length >= 12) {
        setBanner({ kind: 'warn', text: 'Futures watchlist is capped at 12 focused pairs to keep strong-signal sweeps fast.' });
        return prev;
      }
      return { ...prev, symbols: [...prev.symbols, sym] };
    });
    setDraftDirty(true);
  };

  const toggleStockWatchlistSymbol = (sym: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const current = prev.stockSymbols ?? [];
      const exists = current.includes(sym);
      if (exists) {
        if (current.length <= 1) return prev;
        return { ...prev, stockSymbols: current.filter((s) => s !== sym) };
      }
      if (current.length >= 16) {
        setBanner({ kind: 'warn', text: 'Stock watchlist is capped at 16 US equities/ETFs to keep Yahoo Finance quotes fast.' });
        return prev;
      }
      return { ...prev, stockSymbols: [...current, sym] };
    });
    setDraftDirty(true);
  };

  const applyPreset = (preset: 'active' | 'balanced' | 'conservative' | 'shadow') => {
    setDraft((prev) => {
      if (!prev) return prev;
      if (preset === 'active') {
        return {
          ...prev,
          intervalSec: 120,
          executionMode: 'AUTO',
          autoExecuteEntries: true,
          scanFullMarketUniverse: true,
          lossMinimizationEnabled: true,
          maxSpreadBps: 12,
          blockOverextendedEntries: true,
          scaleSizeByAnalysis: true,
          minSignalScore: 60,
          requireFullMtfAlignment: false,
          minRiskReward: 1.5,
          minAdx: 13,
          notionalUsdt: 40,
          leverage: 3,
          maxDailyTrades: 16,
          maxConcurrentPositions: 8,
          maxSameDirectionPositions: 4,
          protectCapitalEnabled: true,
          dryRunProtectionOnly: false,
          autoCancelHopelessOrders: true,
          autoCancelReversedOrders: true,
          autoCancelDiverseOrders: true,
          cancelUnlistedSymbols: false,
          maxOpenOrders: 4,
          maxOrderAgeMinutes: 60,
          maxOrderDriftPct: 2.0,
          extremeDriftPct: 3.5,
          autoCloseHopelessPositions: true,
          minRecoveryProbabilityPct: 34,
          maxPositionLossPct: 3.5,
          maxPositionLossUsdt: 35,
          minLossToTriggerUsdt: 1.5,
          minLiquidationBufferPct: 14,
          dailyLossStopUsdt: 100,
        };
      }
      if (preset === 'conservative') {
        return {
          ...prev,
          intervalSec: 300,
          executionMode: 'AUTO',
          autoExecuteEntries: true,
          scanFullMarketUniverse: true,
          lossMinimizationEnabled: true,
          maxSpreadBps: 9,
          blockOverextendedEntries: true,
          scaleSizeByAnalysis: true,
          minSignalScore: 78,
          requireFullMtfAlignment: true,
          minRiskReward: 1.9,
          minAdx: 20,
          notionalUsdt: 25,
          leverage: 3,
          maxDailyTrades: 6,
          maxConcurrentPositions: 4,
          maxSameDirectionPositions: 2,
          protectCapitalEnabled: true,
          dryRunProtectionOnly: false,
          autoCancelHopelessOrders: true,
          autoCancelReversedOrders: true,
          autoCancelDiverseOrders: true,
          cancelUnlistedSymbols: false,
          maxOpenOrders: 3,
          maxOrderAgeMinutes: 45,
          maxOrderDriftPct: 1.4,
          extremeDriftPct: 2.8,
          autoCloseHopelessPositions: true,
          minRecoveryProbabilityPct: 42,
          maxPositionLossPct: 2.5,
          maxPositionLossUsdt: 20,
          minLossToTriggerUsdt: 1.5,
          minLiquidationBufferPct: 20,
          dailyLossStopUsdt: 40,
        };
      }
      if (preset === 'balanced') {
        return {
          ...prev,
          intervalSec: 180,
          executionMode: 'AUTO',
          autoExecuteEntries: true,
          scanFullMarketUniverse: true,
          lossMinimizationEnabled: true,
          maxSpreadBps: 12,
          blockOverextendedEntries: true,
          scaleSizeByAnalysis: true,
          minSignalScore: 68,
          requireFullMtfAlignment: false,
          minRiskReward: 1.7,
          minAdx: 16,
          notionalUsdt: 40,
          leverage: 4,
          maxDailyTrades: 12,
          maxConcurrentPositions: 6,
          maxSameDirectionPositions: 3,
          protectCapitalEnabled: true,
          dryRunProtectionOnly: false,
          autoCancelHopelessOrders: true,
          autoCancelReversedOrders: true,
          autoCancelDiverseOrders: true,
          cancelUnlistedSymbols: false,
          maxOpenOrders: 4,
          maxOrderAgeMinutes: 60,
          maxOrderDriftPct: 1.8,
          extremeDriftPct: 3.5,
          autoCloseHopelessPositions: true,
          minRecoveryProbabilityPct: 34,
          maxPositionLossPct: 3.5,
          maxPositionLossUsdt: 35,
          minLossToTriggerUsdt: 1.5,
          minLiquidationBufferPct: 14,
          dailyLossStopUsdt: 75,
        };
      }
      return {
        ...prev,
        intervalSec: 300,
        executionMode: 'APPROVED',
        autoExecuteEntries: false,
        protectCapitalEnabled: true,
        dryRunProtectionOnly: true,
      };
    });
    setDraftDirty(true);
    setBanner({
      kind: 'ok',
      text:
        preset === 'active'
          ? 'Loaded Active Daily 24/7 preset (2/3+ MTF, Score >= 60). Click Save Rules to apply.'
          : preset === 'conservative'
            ? 'Loaded Strict 3/3 Shield preset (AUTO execution). Click Save Rules to apply.'
            : preset === 'balanced'
              ? 'Loaded Balanced 24/7 preset (2/3+ MTF, Score >= 68). Click Save Rules to apply.'
              : 'Loaded Approval Queue + Shadow Protection preset. Click Save Rules to apply.',
    });
  };

  const handleSaveConfig = async () => {
    if (!draft) return;
    setBusyAction('save');
    setBanner(null);
    const { enabled: _ignored, updatedAt: _u, ...patch } = draft;
    const res = await binanceApi.updateAutopilotConfig(patch);
    setBusyAction(null);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: res.error });
      return;
    }
    setStatus(res.data.status);
    setDraft({
      ...res.data.config,
      symbols: [...res.data.config.symbols],
      stockSymbols: [...(res.data.config.stockSymbols ?? [])],
    });
    setDraftDirty(false);
    setBanner({ kind: 'ok', text: '24/7 Autopilot & capital protection rules saved to server.' });
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = noteInput.trim();
    if (!trimmed) return;
    const guardReason = detectAccidentalSensitiveInput(trimmed, { fieldKind: 'generic' });
    if (guardReason) {
      setNoteWarning(guardReason);
      return;
    }
    setNoteWarning(null);
    setBusyAction('note');
    const res = await binanceApi.addAutopilotOperatorNote(trimmed);
    setBusyAction(null);
    if (!res.ok) {
      if (res.status === 401) setIsUnlocked(false);
      setBanner({ kind: 'err', text: res.error });
      return;
    }
    setNoteInput('');
    setBanner({ kind: 'ok', text: 'Operator journal note recorded in today’s EAT execution ledger.' });
    await loadNoteForDay(res.data.note.dayKey);
  };

  const handleCopyMarkdown = async () => {
    if (!activeMarkdown) return;
    try {
      await navigator.clipboard.writeText(activeMarkdown);
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 2000);
    } catch {
      setBanner({ kind: 'warn', text: 'Clipboard access blocked by browser. Use Export .md instead.' });
    }
  };

  const handleExportCsv = () => {
    if (!activeNote) return;
    const header = ['Day', 'Time (EAT)', 'Kind', 'Severity', 'Market', 'Symbol', 'Title', 'Detail', 'Score', 'Recovery%', 'Amount (USDT)'];
    const rows = activeNote.events.map((ev) => [
      activeNote.dayKey,
      ev.timeEat,
      ev.kind,
      ev.severity,
      ev.market ?? '',
      ev.symbol ?? '',
      ev.title,
      ev.detail,
      ev.score ?? '',
      ev.recoveryPct ?? '',
      ev.amountUsdt ?? '',
    ]);
    const csv = [header, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
    downloadBlob(`autopilot-note-${activeNote.dayKey}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const filteredSignals = useMemo(() => {
    const list = status?.latestSignals ?? [];
    const q = signalSearch.trim().toUpperCase();
    return list.filter((s) => {
      if (q && !s.symbol.includes(q)) return false;
      if (signalFilter === 'QUALIFIED' && !s.qualifiedForAutoExec) return false;
      if (signalFilter === 'LONG' && s.direction !== 'LONG') return false;
      if (signalFilter === 'SHORT' && s.direction !== 'SHORT') return false;
      if (signalFilter === 'FUTURES' && s.market !== 'FUTURES') return false;
      if (signalFilter === 'STOCKS' && s.market !== 'STOCKS') return false;
      return true;
    });
  }, [status?.latestSignals, signalFilter, signalSearch]);

  const filteredNoteEvents = useMemo(() => {
    const list = activeNote?.events ?? [];
    if (noteFilter === 'ALL') return list;
    return list.filter((ev) => noteEventCategory(ev.kind) === noteFilter);
  }, [activeNote?.events, noteFilter]);

  const todayMetrics = status?.todayNote?.metrics;
  const totalCancelledToday = todayMetrics
    ? todayMetrics.ordersCancelledHopeless +
      todayMetrics.ordersCancelledReversed +
      todayMetrics.ordersCancelledStale +
      todayMetrics.ordersCancelledDiverse
    : 0;
  const totalProtectedToday = totalCancelledToday + (todayMetrics?.positionsClosedProtection ?? 0);

  const engineBadge = useMemo(() => {
    const st = status?.engineState ?? 'STANDBY';
    switch (st) {
      case 'RUNNING_24_7':
        return { label: 'RUNNING 24/7', cls: 'border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#6EE7B7]' };
      case 'HALTED_KILL_SWITCH':
        return { label: 'HALTED — KILL SWITCH', cls: 'border-[#F6465D]/60 bg-[#F6465D]/18 text-[#FECDD3]' };
      case 'DRAWDOWN_PAUSED':
        return { label: 'DRAWDOWN PAUSED', cls: 'border-[#F0B90B]/55 bg-[#F0B90B]/15 text-[#FEF08A]' };
      case 'DEGRADED_PAUSED':
        return { label: 'DEGRADED PAUSED', cls: 'border-[#F6465D]/50 bg-[#F6465D]/15 text-[#FDA4AF]' };
      default:
        return { label: 'STANDBY', cls: 'border-white/[0.15] bg-white/[0.05] text-[#CBD5E1]' };
    }
  }, [status?.engineState]);

  if (loading && !status) {
    return (
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-8 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
        <RefreshCw className="w-4 h-4 animate-spin text-[#0ECB81]" />
        <span>Loading 24/7 Autopilot engine & strong-signal telemetry…</span>
      </div>
    );
  }

  const displayNote = activeNote ?? status?.todayNote ?? null;
  const displayCancelledTotal = displayNote
    ? displayNote.metrics.ordersCancelledHopeless +
      displayNote.metrics.ordersCancelledReversed +
      displayNote.metrics.ordersCancelledStale +
      displayNote.metrics.ordersCancelledDiverse
    : 0;

  return (
    <div className="space-y-5">
      {/* Header & Live 24/7 Control Bar */}
      <section className="rounded-xl border border-[#0ECB81]/25 bg-[#061310] px-5 py-4 sm:px-6 sm:py-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-start xl:justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono uppercase tracking-[0.11em]">
              <span className="inline-flex items-center gap-1.5 text-[#6EE7B7]">
                <Cpu className="w-3.5 h-3.5 shrink-0" strokeWidth={1.9} />
                24/7 Automated Machine
              </span>
              <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold tracking-wider ${engineBadge.cls}`}>
                {engineBadge.label}
              </span>
              <span className="px-2 py-0.5 rounded border border-white/[0.12] bg-[#080A0F] text-[10px] text-[#F0B90B]">
                BINANCE {(status?.env ?? store.binanceEnv).toUpperCase()}
              </span>
              <span
                className={`px-2 py-0.5 rounded border text-[10px] ${
                  status?.orderExecutionMode === 'LIVE'
                    ? 'border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#6EE7B7]'
                    : 'border-[#38BDF8]/40 bg-[#38BDF8]/10 text-[#BAE6FD]'
                }`}
              >
                {status?.orderExecutionMode === 'LIVE' ? 'LIVE ROUTING' : 'DRY-RUN TEST'}
              </span>
              <span
                className={`px-2 py-0.5 rounded border text-[10px] ${
                  !status?.config.protectCapitalEnabled
                    ? 'border-[#F6465D]/40 bg-[#F6465D]/10 text-[#FDA4AF]'
                    : status?.config.dryRunProtectionOnly
                      ? 'border-[#F0B90B]/40 bg-[#F0B90B]/10 text-[#FDE68A]'
                      : 'border-[#0ECB81]/40 bg-[#0ECB81]/10 text-[#6EE7B7]'
                }`}
              >
                SHIELD: {!status?.config.protectCapitalEnabled ? 'OFF' : status.config.dryRunProtectionOnly ? 'DRY-RUN' : 'AUTO-CANCEL ACTIVE'}
              </span>
            </div>

            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#F8FAFC]">
              24/7 Autopilot &amp; Capital Protection Desk
            </h1>
            <p className="text-xs sm:text-[13px] text-[#94A3B8] max-w-3xl leading-relaxed">
              Server-side automated loop engineered for traders working other jobs — scans 15m/1h/4h strong-signal confluence continuously, cancels hopeless or over-diversified open orders, cuts low-recovery adverse Futures positions, and records daily automated execution notes in EAT (UTC+3).
            </p>
          </div>

          {/* Right telemetry & nav links */}
          <div className="flex flex-col items-start xl:items-end gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-[#94A3B8] bg-[#080A0F]/90 border border-white/[0.08] rounded-lg px-3 py-2">
              <span className="inline-flex items-center gap-1.5 text-[#EAECEF]">
                <Clock className="w-3.5 h-3.5 text-[#0ECB81]" />
                {formatEatTime(nowMs)}
              </span>
              <span className="text-white/15" aria-hidden="true">|</span>
              <span>
                Next cycle:{' '}
                <strong className="text-[#F8FAFC]">
                  {status?.config.enabled ? formatCountdown(status.nextCycleAt, nowMs) : 'Paused'}
                </strong>
              </span>
              <span className="text-white/15" aria-hidden="true">|</span>
              <span>
                Last scan: <strong className="text-[#CBD5E1]">{formatEatTime(status?.lastCycleAt)}</strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onJumpToModule('operations')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.05] text-[11px] font-medium text-[#CBD5E1] transition-colors cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-[#38BDF8]" />
                Operations L3
              </button>
              <button
                type="button"
                onClick={() => onJumpToModule('security')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#080A0F] hover:bg-white/[0.05] text-[11px] font-medium text-[#CBD5E1] transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[#0ECB81]" />
                Security Centre
              </button>
              {isUnlocked && (
                <button
                  type="button"
                  onClick={() => void handleLock()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#F0B90B]/35 bg-[#F0B90B]/10 hover:bg-[#F0B90B]/20 text-[11px] font-medium text-[#FDE68A] transition-colors cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Lock Session
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Inline Operator Unlock Strip OR Primary Action Controls */}
        {!isUnlocked ? (
          <form
            onSubmit={(e) => void handleUnlock(e)}
            className="rounded-lg border border-[#F0B90B]/35 bg-[#0B0E13] px-4 py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <KeyRound className="w-4 h-4 text-[#F0B90B] shrink-0 mt-0.5" />
              <div className="text-xs text-[#CBD5E1] leading-snug">
                <span className="font-semibold text-[#F8FAFC]">Operator unlock required for live controls.</span>{' '}
                Strong-signal scans and anonymized daily summaries are visible below. Unlock with your server passcode to arm 24/7 execution, inspect private orders/positions, run protection sweeps, or edit rules (session kept strictly in memory).
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="relative">
                <input
                  type={showPasscode ? 'text' : 'password'}
                  value={passcodeInput}
                  onChange={(e) => {
                    setPasscodeInput(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  placeholder={authMode === 'unclaimed' ? 'Set passcode (min 4)…' : 'Operator passcode…'}
                  autoComplete="off"
                  className="w-48 sm:w-56 rounded-lg border border-white/[0.14] bg-[#06070A] pl-3 pr-9 py-2 text-xs text-[#F8FAFC] placeholder-[#6E7785] focus:outline-none focus:border-[#F0B90B]/70"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((v) => !v)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6E7785] hover:text-[#CBD5E1] cursor-pointer"
                >
                  {showPasscode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F5C93D] disabled:opacity-60 text-[#06070A] text-xs font-semibold transition-colors cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                {authBusy ? 'Unlocking…' : authMode === 'unclaimed' ? 'Set & Unlock' : 'Unlock'}
              </button>
              {authError && <span className="w-full text-[11px] text-[#F6465D] font-mono">{authError}</span>}
            </div>
          </form>
        ) : (
          <div className="rounded-lg border border-white/[0.08] bg-[#080A0F]/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleToggleEngine()}
                disabled={busyAction !== null || status?.killSwitchActive}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                  status?.config.enabled
                    ? 'bg-[#F0B90B] hover:bg-[#F5C93D] text-[#06070A]'
                    : 'bg-[#0ECB81] hover:bg-[#19E093] text-[#04140D]'
                }`}
              >
                {busyAction === 'toggle' ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : status?.config.enabled ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                {status?.config.enabled ? 'Pause 24/7 Machine' : 'Start 24/7 Machine'}
              </button>

              <button
                type="button"
                onClick={() => void handleRunCycle(true, true)}
                disabled={busyAction !== null || status?.cycleInFlight}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/12 hover:bg-[#38BDF8]/20 disabled:opacity-50 text-xs font-semibold text-[#BAE6FD] transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'cycle' || status?.cycleInFlight ? 'animate-spin' : ''}`} />
                {busyAction === 'cycle' || status?.cycleInFlight ? 'Scanning & Analyzing…' : 'Run Scan & Analysis'}
              </button>

              <button
                type="button"
                onClick={() => void handleRunSweep()}
                disabled={busyAction !== null}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                  confirmLiveSweep
                    ? 'border-[#F6465D] bg-[#F6465D] text-white'
                    : 'border-[#F6465D]/40 bg-[#F6465D]/12 hover:bg-[#F6465D]/20 text-[#FDA4AF]'
                }`}
              >
                <ShieldAlert className={`w-3.5 h-3.5 ${busyAction === 'sweep' ? 'animate-spin' : ''}`} />
                {busyAction === 'sweep'
                  ? 'Sweeping…'
                  : confirmLiveSweep
                    ? 'Confirm: Cancel/Close Flagged Now'
                    : status?.config.dryRunProtectionOnly
                      ? 'Run Protection Sweep (Dry-Run)'
                      : 'Run Protection Sweep Now'}
              </button>
              {confirmLiveSweep && (
                <button
                  type="button"
                  onClick={() => setConfirmLiveSweep(false)}
                  className="px-2 py-1.5 rounded-lg border border-white/[0.12] text-[11px] text-[#CBD5E1] hover:bg-white/[0.06] cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-[#848E9C]">
              <span>
                Hourly cap:{' '}
                <strong className="text-[#EAECEF]">
                  {status?.quotas.ordersLastHour ?? 0}/{status?.quotas.maxOrdersPerHour ?? 0}
                </strong>
              </span>
              <span className="text-white/15">·</span>
              <span>
                Daily notional:{' '}
                <strong className="text-[#EAECEF]">
                  {formatUsd(status?.quotas.dailyNotionalUsedUsdt ?? 0)} / {formatUsd(status?.quotas.maxDailyNotionalUsdt ?? 0)}
                </strong>
              </span>
              {status && status.quotas.cooldownRemainingSec > 0 && (
                <>
                  <span className="text-white/15">·</span>
                  <span className="text-[#F0B90B]">Cooldown {status.quotas.cooldownRemainingSec}s</span>
                </>
              )}
            </div>
          </div>
        )}

        {/* Critical engine error / kill switch notice */}
        {status?.killSwitchActive && (
          <div className="rounded-lg border border-[#F6465D]/50 bg-[#1B090D] px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-[#FECDD3]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#F6465D] shrink-0" />
              <span>Emergency Kill Switch is engaged. All automated entries are blocked until disarmed in Operations L3.</span>
            </div>
            <button
              type="button"
              onClick={() => onJumpToModule('operations')}
              className="px-2.5 py-1 rounded border border-[#F6465D]/40 bg-[#F6465D]/15 text-[11px] font-semibold hover:bg-[#F6465D]/25 cursor-pointer shrink-0"
            >
              Open L3 →
            </button>
          </div>
        )}

        {status?.lastError && (
          <div className="rounded-lg border border-[#F0B90B]/40 bg-[#171206] px-4 py-2.5 flex items-center gap-2 text-xs text-[#FDE68A]">
            <AlertTriangle className="w-4 h-4 text-[#F0B90B] shrink-0" />
            <span className="font-mono">
              Engine notice ({status.consecutiveErrors} consecutive error{status.consecutiveErrors === 1 ? '' : 's'}): {status.lastError}
            </span>
          </div>
        )}

        {banner && (
          <div
            className={`rounded-lg border px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${
              banner.kind === 'ok'
                ? 'border-[#0ECB81]/40 bg-[#071D15] text-[#A7F3D0]'
                : banner.kind === 'warn'
                  ? 'border-[#F0B90B]/40 bg-[#181307] text-[#FDE68A]'
                  : 'border-[#F6465D]/45 bg-[#1C0A0F] text-[#FECDD3]'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {banner.kind === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-[#0ECB81] shrink-0" />
              ) : banner.kind === 'warn' ? (
                <AlertTriangle className="w-4 h-4 text-[#F0B90B] shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-[#F6465D] shrink-0" />
              )}
              <span className="leading-snug">{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss notice"
              className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {/* 24/7 Server Watchdog & Uptime Monitor Strip */}
        <div className="rounded-lg border border-[#0ECB81]/25 bg-[#060B0F] px-3.5 py-2.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
            <span className="inline-flex items-center gap-1.5 text-[#0ECB81] font-semibold">
              <span className="w-2 h-2 rounded-full bg-[#0ECB81] animate-pulse" />
              24/7 SERVER WATCHDOG {health?.watchdog.active ? 'ACTIVE' : 'STANDBY'}
            </span>
            <span className="text-[#848E9C]">
              Uptime:{' '}
              <strong className="text-[#EAECEF]">
                {health ? `${Math.floor(health.uptimeSec / 3600)}h ${Math.floor((health.uptimeSec % 3600) / 60)}m` : '—'}
              </strong>
            </span>
            <span className="text-[#848E9C]">
              WS Streams:{' '}
              <strong className={health?.realtimeWs.spotWsConnected || health?.realtimeWs.futuresWsConnected ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}>
                {health?.realtimeWs.spotWsConnected ? 'SPOT ' : ''}
                {health?.realtimeWs.futuresWsConnected ? 'FUTURES' : !health?.realtimeWs.spotWsConnected ? 'RECONNECTING' : ''}
              </strong>
            </span>
            <span className="text-[#848E9C]">
              Bot 2 24/7 Poll:{' '}
              <strong className={health?.telegram.bot2PollingActive ? 'text-[#38BDF8]' : 'text-[#9DA7B5]'}>
                {health?.telegram.bot2PollingActive ? 'ON' : 'OFF'}
              </strong>
            </span>
            {health && health.watchdog.recoveriesSinceBoot > 0 && (
              <span className="text-[#F0B90B]">
                Auto-heals: {health.watchdog.recoveriesSinceBoot}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[#94A3B8]">
              Keep published app warm 24/7 with a 5-min ping to:
            </span>
            <code className="px-2 py-0.5 rounded bg-[#0B0E13] border border-white/[0.08] font-mono text-[#7DD3FC]">
              /api/health
            </code>
            <button
              type="button"
              onClick={() => {
                const url = `${window.location.origin}/api/health`;
                void navigator.clipboard.writeText(url).then(() => {
                  setCopiedHealthUrl(true);
                  window.setTimeout(() => setCopiedHealthUrl(false), 2000);
                });
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#38BDF8]/35 bg-[#38BDF8]/10 hover:bg-[#38BDF8]/20 text-[#BAE6FD] font-mono cursor-pointer"
            >
              {copiedHealthUrl ? <Check className="w-3 h-3 text-[#0ECB81]" /> : <Copy className="w-3 h-3" />}
              {copiedHealthUrl ? 'Copied' : 'Copy Ping URL'}
            </button>
          </div>
        </div>

        {/* 3-Option Execution Mode Selector (ONLY Execution has options — everything else is 100% automatic) */}
        <div className="rounded-lg border border-white/[0.08] bg-[#080A0F] p-3.5 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#EAECEF] font-semibold">
              Execution Mode (Real Binance Orders · TP &amp; SL Always Attached)
            </span>
            <span className="text-[10.5px] text-[#848E9C]">
              Market streams, Binance account reading, TP/SL syncing, scanning &amp; daily notes run <strong className="text-[#0ECB81]">100% automatically</strong>.
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {(
              [
                {
                  id: 'AUTO' as ExecutionControlMode,
                  title: 'Automatic (24/7 Hands-Free)',
                  desc: 'Server executes strong signals directly on Binance with real SL & TP brackets.',
                  activeCls: 'border-[#0ECB81]/60 bg-[#082218] text-[#E2FFF4]',
                  tagCls: 'text-[#0ECB81]',
                },
                {
                  id: 'APPROVED' as ExecutionControlMode,
                  title: 'Approved (Review Queue)',
                  desc: 'Auto-queues strong signals with pre-computed SL & TP; click Approve to send to Binance.',
                  activeCls: 'border-[#38BDF8]/60 bg-[#081D28] text-[#E0F2FE]',
                  tagCls: 'text-[#38BDF8]',
                },
                {
                  id: 'MANUAL' as ExecutionControlMode,
                  title: 'Manual (Self-Execution)',
                  desc: 'Zero auto-entries. Place manual Futures, Stock, or Spot orders directly with TP & SL.',
                  activeCls: 'border-[#F0B90B]/60 bg-[#1D1606] text-[#FEF3C7]',
                  tagCls: 'text-[#F0B90B]',
                },
              ]
            ).map((opt) => {
              const currentMode = status?.config.executionMode ?? store.executionMode ?? 'AUTO';
              const active = currentMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={busyAction === 'mode'}
                  onClick={() => void handleSwitchExecutionMode(opt.id)}
                  className={`text-left rounded-lg border px-3 py-2.5 transition-colors cursor-pointer disabled:opacity-60 ${
                    active
                      ? opt.activeCls
                      : 'border-white/[0.07] bg-[#0B0E13] text-[#94A3B8] hover:border-white/[0.16] hover:text-[#EAECEF]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{opt.title}</span>
                    <span className={`font-mono text-[10px] font-bold ${active ? opt.tagCls : 'text-[#6E7785]'}`}>
                      {active ? 'ACTIVE' : opt.id}
                    </span>
                  </div>
                  <p className="mt-1 text-[10.5px] opacity-85 leading-snug">{opt.desc}</p>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 4 Top KPI Strip Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-4 py-3.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[#848E9C]">
            <span>Today&apos;s Cycles &amp; Signals</span>
            <Activity className="w-3.5 h-3.5 text-[#38BDF8]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-2xl font-bold text-[#F8FAFC]">{todayMetrics?.cyclesRun ?? 0}</span>
            <span className="text-xs text-[#38BDF8] font-semibold">
              {status?.strongSignalsCount ?? 0} live strong
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-[#6E7785]">
            {todayMetrics?.strongSignalsFound ?? 0} strong hits · {todayMetrics?.signalsScanned ?? 0} pairs scanned today
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-4 py-3.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[#848E9C]">
            <span>Auto-Executed Today</span>
            <TrendingUp className="w-3.5 h-3.5 text-[#0ECB81]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-2xl font-bold text-[#F8FAFC]">
              {todayMetrics?.ordersExecuted ?? 0}
              <span className="text-sm font-normal text-[#6E7785]"> / {status?.config.maxDailyTrades ?? 8}</span>
            </span>
            <span className="text-xs text-[#0ECB81]">
              {formatUsd(todayMetrics?.notionalDeployedUsdt ?? 0)}
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-[#6E7785]">
            {todayMetrics?.ordersDryRun ?? 0} test/dry-run · {todayMetrics?.ordersSkipped ?? 0} skipped by guards
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-4 py-3.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[#848E9C]">
            <span>Capital Protected</span>
            <Shield className="w-3.5 h-3.5 text-[#A78BFA]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-2xl font-bold text-[#F8FAFC]">{totalProtectedToday}</span>
            <span className="text-xs text-[#A78BFA] font-semibold">
              {formatUsd(todayMetrics?.estimatedRiskProtectedUsdt ?? 0)} freed
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-[#6E7785]">
            {totalCancelledToday} orders cancelled · {todayMetrics?.positionsClosedProtection ?? 0} positions closed
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-4 py-3.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[#848E9C]">
            <span>Daily Drawdown Guard</span>
            <ShieldCheck
              className={`w-3.5 h-3.5 ${
                status?.protection.dailyLossStopBreached ? 'text-[#F6465D]' : 'text-[#0ECB81]'
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span
              className={`text-2xl font-bold ${
                !isUnlocked || status?.protection.accountUnrealizedPnlUsdt === null
                  ? 'text-[#CBD5E1]'
                  : (status?.protection.accountUnrealizedPnlUsdt ?? 0) >= 0
                    ? 'text-[#0ECB81]'
                    : 'text-[#F6465D]'
              }`}
            >
              {isUnlocked && status?.protection.accountUnrealizedPnlUsdt !== null
                ? formatUsd(status?.protection.accountUnrealizedPnlUsdt ?? 0, true)
                : 'Locked'}
            </span>
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                status?.protection.dailyLossStopBreached
                  ? 'border-[#F6465D]/50 bg-[#F6465D]/15 text-[#FDA4AF]'
                  : 'border-[#0ECB81]/40 bg-[#0ECB81]/12 text-[#6EE7B7]'
              }`}
            >
              {status?.protection.dailyLossStopBreached ? 'BREACHED' : 'SAFE'}
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-[#6E7785]">
            Floor: -{formatUsd(status?.config.dailyLossStopUsdt ?? 75)} ·{' '}
            {isUnlocked
              ? `${status?.protection.openPositionsTotal ?? 0} pos · ${status?.protection.openOrdersTotal ?? 0} open`
              : 'Unlock to view live uPnL'}
          </div>
        </div>
      </section>

      {/* Sub-Tab Selector */}
      <nav
        aria-label="Autopilot sections"
        className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.08] pb-2"
      >
        {(
          [
            {
              id: 'signals',
              label: 'Strong Signal Scanner',
              badge: `${status?.strongSignalsCount ?? 0}/${status?.latestSignals.length ?? 0}`,
              icon: <TrendingUp className="w-3.5 h-3.5" />,
            },
            {
              id: 'pipeline',
              label: 'Engine Pipeline',
              badge: architecture?.collector.subSecondHealthy ? '<1s live' : '9 engines',
              icon: <Layers className="w-3.5 h-3.5" />,
            },
            {
              id: 'approvals',
              label: 'Approval Queue',
              badge: `${status?.pendingApprovalsCount ?? 0} pending`,
              icon: <ClipboardCheck className="w-3.5 h-3.5" />,
            },
            {
              id: 'protection',
              label: 'Capital Protection',
              badge: isUnlocked
                ? `${(status?.protection.flaggedOrdersCount ?? 0) + (status?.protection.flaggedPositionsCount ?? 0)} flagged`
                : 'locked',
              icon: <ShieldAlert className="w-3.5 h-3.5" />,
            },
            {
              id: 'notes',
              label: 'Daily Execution Notes',
              badge: `${status?.todayNote?.events?.length ?? 0}`,
              icon: <FileText className="w-3.5 h-3.5" />,
            },
            {
              id: 'settings',
              label: 'Machine & Protection Rules',
              badge: draftDirty ? 'unsaved' : `${status?.config.intervalSec ?? 180}s`,
              icon: <Settings2 className="w-3.5 h-3.5" />,
            },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'border-[#0ECB81]/45 bg-[#0C2B20] text-[#E2FFF4]'
                  : 'border-white/[0.06] bg-[#080A0F] text-[#94A3B8] hover:text-[#EAECEF] hover:border-white/[0.14]'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                  active ? 'bg-[#0ECB81]/20 text-[#6EE7B7]' : 'bg-white/[0.05] text-[#848E9C]'
                }`}
              >
                {tab.badge}
              </span>
            </button>
          );
        })}
      </nav>

      {/* ================================================================= */}
      {/* TAB 1: UPGRADED STRONG SIGNAL SCANNER (MTF 15m / 1h / 4h)         */}
      {/* ================================================================= */}
      {activeTab === 'signals' && (
        <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.07] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                <span>Integrated MTF Scan &amp; Signal Analysis (15m / 1h / 4h)</span>
                {status?.latestScanAnalysis?.status === 'AI_SYNTHESIZED' && (
                  <span className="px-2 py-0.5 rounded border border-[#38BDF8]/45 bg-[#38BDF8]/12 text-[10px] font-mono text-[#7DD3FC]">
                    AI + QUANT PAIRED
                  </span>
                )}
              </h2>
              <p className="text-[11px] text-[#848E9C] mt-0.5">
                Every scan automatically runs 8 quantitative gates alongside technical &amp; AI thesis validation. Auto-entry requires score ≥ {status?.config.minSignalScore ?? 78}/100{status?.config.requireFullMtfAlignment ? ' + 3/3 MTF alignment' : ''} + R:R ≥ {status?.config.minRiskReward ?? 1.8}:1 and zero AI conflict.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={signalSearch}
                  onChange={(e) => setSignalSearch(e.target.value)}
                  placeholder="Filter pair…"
                  className="w-32 rounded-lg border border-white/[0.1] bg-[#06070A] pl-8 pr-2.5 py-1.5 text-xs text-[#F8FAFC] placeholder-[#6E7785] focus:outline-none focus:border-[#38BDF8]/60"
                />
              </div>
              {isUnlocked && (
                <button
                  type="button"
                  onClick={() => void handleRunCycle(false, true)}
                  disabled={busyAction !== null || status?.cycleInFlight}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/12 hover:bg-[#38BDF8]/20 disabled:opacity-50 text-xs font-semibold text-[#BAE6FD] cursor-pointer"
                >
                  <Sparkles className={`w-3.5 h-3.5 ${busyAction === 'scanOnly' ? 'animate-spin' : ''}`} />
                  {busyAction === 'scanOnly' ? 'Scanning & Analyzing…' : 'Scan & Analyze'}
                </button>
              )}
            </div>
          </div>

          {status?.latestScanAnalysis && (
            <div className="px-4 sm:px-5 py-3 border-b border-white/[0.06] bg-[#07121A] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Brain className="w-4 h-4 text-[#38BDF8] shrink-0" />
                  <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-[#E0F2FE]">
                    Combined Wide-Net Scan &amp; Sequential 1-Pair Analysis
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold ${
                      status.latestScanAnalysis.status === 'AI_SYNTHESIZED'
                        ? 'border-[#0ECB81]/45 bg-[#0ECB81]/12 text-[#6EE7B7]'
                        : status.latestScanAnalysis.status === 'QUANT_ONLY'
                          ? 'border-[#38BDF8]/40 bg-[#38BDF8]/10 text-[#BAE6FD]'
                          : 'border-[#F0B90B]/40 bg-[#F0B90B]/10 text-[#FDE68A]'
                    }`}
                  >
                    {status.latestScanAnalysis.status === 'AI_SYNTHESIZED'
                      ? 'AI + QUANT LIVE'
                      : status.latestScanAnalysis.status === 'QUANT_ONLY'
                        ? 'QUANT ACTIVE'
                        : status.latestScanAnalysis.status === 'AI_UNAVAILABLE'
                          ? 'QUANT ACTIVE (AI KEY NEEDED)'
                          : 'QUANT ACTIVE (AI RETRY)'}
                  </span>
                  {status.latestScanAnalysis.status === 'AI_SYNTHESIZED' && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono tabular-nums">
                      <span className="px-1.5 py-0.5 rounded border border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#6EE7B7]">
                        {status.latestScanAnalysis.confirmedCount} CONFIRMED
                      </span>
                      <span className="px-1.5 py-0.5 rounded border border-[#F0B90B]/35 bg-[#F0B90B]/10 text-[#FDE68A]">
                        {status.latestScanAnalysis.cautionCount} CAUTION
                      </span>
                      {status.latestScanAnalysis.conflictCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded border border-[#F6465D]/40 bg-[#F6465D]/12 text-[#FDA4AF]">
                          {status.latestScanAnalysis.conflictCount} CONFLICT BLOCKED
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <div className="text-[10.5px] font-mono tabular-nums text-[#94A3B8]">
                  Skew {status.latestScanAnalysis.bullCount}L / {status.latestScanAnalysis.bearCount}S / {status.latestScanAnalysis.neutralCount}N · Avg ADX {status.latestScanAnalysis.avgAdx} · Avg Score {status.latestScanAnalysis.avgScore}/100
                </div>
              </div>

              {/* 3-Stage Wide-Net Funnel Telemetry Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[10.5px] font-mono tabular-nums">
                <div className="rounded-lg border border-white/[0.08] bg-[#06070A] px-3 py-2">
                  <div className="text-[9.5px] uppercase tracking-wider text-[#6E7785]">Stage 1 · Universe Scan</div>
                  <div className="text-[#F8FAFC] font-semibold mt-0.5">
                    {status.latestScanAnalysis.universeStats
                      ? `${status.latestScanAnalysis.universeStats.totalRawPairs} pairs -> ${status.latestScanAnalysis.universeStats.shortlistedCount} liquid`
                      : `${status.latestSignals.length} watchlist pairs`}
                  </div>
                  <div className="text-[10px] text-[#848E9C] mt-0.5">
                    {status.latestScanAnalysis.universeStats
                      ? `Spot ${status.latestScanAnalysis.universeStats.spotTotalPairs} · Fut ${status.latestScanAnalysis.universeStats.futuresTotalPairs} · Pruned ${status.latestScanAnalysis.universeStats.filteredIlliquidCount}`
                      : 'Focused watchlist mode'}
                  </div>
                </div>

                <div className="rounded-lg border border-white/[0.08] bg-[#06070A] px-3 py-2">
                  <div className="text-[9.5px] uppercase tracking-wider text-[#6E7785]">Stage 2 · All Indicators</div>
                  <div className="text-[#38BDF8] font-semibold mt-0.5">
                    {status.latestSignals.length} Pairs × 14 Metrics
                  </div>
                  <div className="text-[10px] text-[#848E9C] mt-0.5">
                    EMA200 · ADX · StochRSI · BB · VWAP · OBV
                  </div>
                </div>

                <div className="rounded-lg border border-white/[0.08] bg-[#06070A] px-3 py-2">
                  <div className="text-[9.5px] uppercase tracking-wider text-[#6E7785]">Loss-Min Shield</div>
                  <div className="mt-0.5 flex items-center gap-2 font-semibold">
                    <span className="text-[#F6465D]">{status.latestScanAnalysis.shieldBlockedCount ?? 0} Blocked</span>
                    <span className="text-[#6E7785]">·</span>
                    <span className="text-[#F0B90B]">{status.latestScanAnalysis.shieldScaledCount ?? 0} Risk-Scaled</span>
                  </div>
                  <div className="text-[10px] text-[#848E9C] mt-0.5">
                    Anti-chase, S/R headroom &amp; spread check
                  </div>
                </div>

                <div className="rounded-lg border border-white/[0.08] bg-[#06070A] px-3 py-2">
                  <div className="text-[9.5px] uppercase tracking-wider text-[#6E7785]">Stage 3 · 1-Pair AI Depth</div>
                  <div className="text-[#0ECB81] font-semibold mt-0.5">
                    {status.strongSignalsCount} Qualified Entries
                  </div>
                  <div className="text-[10px] text-[#848E9C] mt-0.5">
                    {status.latestScanAnalysis.universeStats
                      ? `Breadth ${status.latestScanAnalysis.universeStats.advancers}↑ / ${status.latestScanAnalysis.universeStats.decliners}↓ (${status.latestScanAnalysis.universeStats.avgChangePct >= 0 ? '+' : ''}${status.latestScanAnalysis.universeStats.avgChangePct}%)`
                      : 'Sequential 1-pair-at-a-time review'}
                  </div>
                </div>
              </div>

              <p className="text-xs text-[#CBD5E1] leading-relaxed">
                {status.latestScanAnalysis.marketBrief}
              </p>
              {status.latestScanAnalysis.error && (
                <div className="text-[11px] font-mono text-[#FDE68A] flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#F0B90B] shrink-0" />
                  <span>{status.latestScanAnalysis.error}</span>
                </div>
              )}
            </div>
          )}

          <div className="px-4 sm:px-5 py-2.5 border-b border-white/[0.06] bg-[#080A0F] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'QUALIFIED', 'LONG', 'SHORT', 'FUTURES', 'STOCKS'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setSignalFilter(f)}
                  className={`px-2.5 py-1 rounded border text-[11px] font-mono transition-colors cursor-pointer ${
                    signalFilter === f
                      ? f === 'STOCKS'
                        ? 'border-[#F0B90B]/55 bg-[#F0B90B]/15 text-[#FDE68A]'
                        : 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#E0F2FE]'
                      : 'border-white/[0.07] bg-transparent text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {f === 'QUALIFIED' ? `QUALIFIED (${status?.strongSignalsCount ?? 0})` : f}
                </button>
              ))}
              <span className="text-[10.5px] font-mono text-[#6E7785] pl-1.5">
                Futures &amp; Stocks: Full 24/7 LONG/SHORT automation · Spot: Buy/Sell zones in Spot Terminal
              </span>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-[#6E7785]">
              Showing {filteredSignals.length} of {status?.latestSignals.length ?? 0} evaluated pairs &amp; stocks
            </span>
          </div>

          {filteredSignals.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-[#848E9C] space-y-2">
              <p>
                {(status?.latestSignals.length ?? 0) === 0
                  ? 'Initial 3-timeframe Binance scan & analysis is warming up. Refresh in a few seconds or trigger Scan & Analyze.'
                  : 'No signals match your current filter. Switch to ALL to inspect every scanned pair and its paired analysis.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSignalFilter('ALL');
                  setSignalSearch('');
                  void loadStatus(false);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#080A0F] hover:bg-white/[0.05] text-xs text-[#EAECEF] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reset &amp; Refresh
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[1060px]">
                <thead>
                  <tr className="border-b border-white/[0.07] bg-[#07090D] text-[10px] font-mono uppercase tracking-wider text-[#6E7785]">
                    <th className="py-2.5 px-4">Pair / Market</th>
                    <th className="py-2.5 px-3">Grade</th>
                    <th className="py-2.5 px-3">Bias</th>
                    <th className="py-2.5 px-3">Analysis</th>
                    <th className="py-2.5 px-3">Score</th>
                    <th className="py-2.5 px-3">MTF Ribbon</th>
                    <th className="py-2.5 px-3">Regime</th>
                    <th className="py-2.5 px-3 text-right">ADX / RSI</th>
                    <th className="py-2.5 px-3 text-right">Vol / Stab</th>
                    <th className="py-2.5 px-3 text-right">Entry / SL / TP2</th>
                    <th className="py-2.5 px-3 text-right">R:R</th>
                    <th className="py-2.5 px-4 text-right">Gates</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] text-xs">
                  {filteredSignals.map((sig: UpgradedStrongSignal) => {
                    const isOpen = expandedSignalId === sig.id;
                    const passedCount = sig.gates.filter((g) => g.passed).length;
                    const barColor =
                      sig.score >= (status?.config.minSignalScore ?? 78)
                        ? 'bg-[#0ECB81]'
                        : sig.score >= 62
                          ? 'bg-[#F0B90B]'
                          : 'bg-[#64748B]';
                    const aiVerdict = sig.aiAnalysis?.verdict;
                    const analysisBadge = aiVerdict
                      ? aiVerdict === 'CONFIRMED'
                        ? {
                            label: 'AI CONFIRMED',
                            cls: 'border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#6EE7B7]',
                          }
                        : aiVerdict === 'CONFLICT'
                          ? {
                              label: 'AI CONFLICT',
                              cls: 'border-[#F6465D]/50 bg-[#F6465D]/15 text-[#FDA4AF]',
                            }
                          : {
                              label: 'AI CAUTION',
                              cls: 'border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#FDE68A]',
                            }
                      : {
                          label: `QUANT ${passedCount}/8`,
                          cls: 'border-white/[0.12] bg-white/[0.04] text-[#94A3B8]',
                        };
                    return (
                      <React.Fragment key={sig.id}>
                        <tr
                          onClick={() => setExpandedSignalId(isOpen ? null : sig.id)}
                          className={`transition-colors cursor-pointer ${
                            sig.qualifiedForAutoExec
                              ? 'bg-[#071A13]/60 hover:bg-[#09241B]'
                              : 'hover:bg-white/[0.025]'
                          }`}
                        >
                          <td className="py-3 px-4">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-semibold text-[#F8FAFC]">{sig.symbol}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded border text-[9px] font-mono ${
                                  sig.market === 'FUTURES'
                                    ? 'border-[#A78BFA]/40 bg-[#A78BFA]/10 text-[#DDD6FE]'
                                    : 'border-[#F0B90B]/45 bg-[#F0B90B]/12 text-[#FDE68A]'
                                }`}
                              >
                                {sig.market === 'FUTURES'
                                  ? 'FUT'
                                  : sig.buySellGuide?.assetClass === 'ETF'
                                    ? 'ETF'
                                    : 'STOCK'}
                              </span>
                              {sig.inWatchlist === false && sig.market === 'FUTURES' && (
                                <span className="px-1.5 py-0.5 rounded border border-[#38BDF8]/35 bg-[#081A24] text-[9px] font-mono text-[#7DD3FC]">
                                  UNIVERSE
                                </span>
                              )}
                              {sig.qualifiedForAutoExec && (
                                <span className="px-1.5 py-0.5 rounded border border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[9px] font-mono text-[#6EE7B7]">
                                  AUTO-OK
                                </span>
                              )}
                              {sig.lossMinShield && !sig.lossMinShield.passed && sig.direction !== 'NEUTRAL' && (
                                <span className="px-1.5 py-0.5 rounded border border-[#F6465D]/45 bg-[#F6465D]/12 text-[9px] font-mono text-[#FDA4AF]">
                                  SHIELD BLOCK
                                </span>
                              )}
                              {sig.lossMinShield && sig.lossMinShield.passed && sig.lossMinShield.positionScaleFactor < 0.99 && sig.direction !== 'NEUTRAL' && (
                                <span className="px-1.5 py-0.5 rounded border border-[#F0B90B]/40 bg-[#F0B90B]/12 text-[9px] font-mono text-[#FDE68A]">
                                  {sig.lossMinShield.positionScaleFactor}x SIZE
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono tabular-nums text-[#6E7785] mt-0.5">
                              ${formatPrice(sig.metrics.price)}
                              {typeof sig.recommendedNotionalUsdt === 'number' && sig.recommendedNotionalUsdt > 0 && (
                                <span className="text-[#94A3B8]"> · Rec ${sig.recommendedNotionalUsdt}</span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-mono font-semibold whitespace-nowrap ${gradeBadgeStyle(sig.grade)}`}>
                              {sig.grade}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            {sig.direction === 'LONG' ? (
                              <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#0ECB81]">
                                <ArrowUpRight className="w-3.5 h-3.5" />
                                LONG
                              </span>
                            ) : sig.direction === 'SHORT' ? (
                              <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#F6465D]">
                                <ArrowDownRight className="w-3.5 h-3.5" />
                                SHORT
                              </span>
                            ) : (
                              <span className="font-mono text-[#6E7785]">NEUTRAL</span>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-mono font-semibold whitespace-nowrap ${analysisBadge.cls}`}>
                              {analysisBadge.label}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            <div className="w-24">
                              <div className="flex items-center justify-between font-mono tabular-nums text-[11px]">
                                <span className="font-bold text-[#F8FAFC]">{sig.score}</span>
                                <span className="text-[#6E7785]">/100</span>
                              </div>
                              <div className="mt-1 h-1.5 w-full rounded bg-white/[0.07] overflow-hidden">
                                <div className={`h-full ${barColor}`} style={{ width: `${Math.min(100, sig.score)}%` }} />
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1">
                              {directionTile(sig.mtfBias.tf15m, sig.mtfBias.tfLabels?.[0] ?? '15m')}
                              {directionTile(sig.mtfBias.tf1h, sig.mtfBias.tfLabels?.[1] ?? '1h')}
                              {directionTile(sig.mtfBias.tf4h, sig.mtfBias.tfLabels?.[2] ?? '4h')}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`text-[10px] font-mono ${
                                sig.regime === 'STRONG_TREND'
                                  ? 'text-[#0ECB81]'
                                  : sig.regime === 'TRENDING'
                                    ? 'text-[#38BDF8]'
                                    : sig.regime === 'VOLATILE_CHOP'
                                      ? 'text-[#F6465D]'
                                      : 'text-[#848E9C]'
                              }`}
                            >
                              {sig.regime.replace('_', ' ')}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">
                            <div className="text-[#EAECEF]">{(sig.metrics?.adx1h ?? 0).toFixed(1)}</div>
                            <div className="text-[10px] text-[#6E7785]">RSI {(sig.metrics?.rsi15m ?? 50).toFixed(0)}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">
                            <div className="text-[#EAECEF]">{(sig.metrics?.volumeRatio15m ?? 1).toFixed(2)}x</div>
                            <div
                              className={`text-[10px] ${
                                sig.stabilizationProbabilityPct >= 65
                                  ? 'text-[#0ECB81]'
                                  : sig.stabilizationProbabilityPct >= 45
                                    ? 'text-[#F0B90B]'
                                    : 'text-[#F6465D]'
                              }`}
                            >
                              Stab {sig.stabilizationProbabilityPct}%
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-[11px]">
                            <div className="text-[#F8FAFC]">{formatPrice(sig.levels?.entry ?? 0)}</div>
                            <div className="text-[10px] text-[#848E9C]">
                              <span className="text-[#F6465D]">SL {formatPrice(sig.levels?.stopLoss ?? 0)}</span>
                              {' · '}
                              <span className="text-[#0ECB81]">TP {formatPrice(sig.levels?.takeProfit2 ?? 0)}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#EAECEF]">
                            {(sig.levels?.riskReward ?? 0).toFixed(2)}:1
                          </td>
                          <td className="py-3 px-4 text-right">
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums text-[11px] text-[#CBD5E1]">
                              {passedCount}/{sig.gates.length}
                              {isOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            </span>
                          </td>
                        </tr>

                        {isOpen && (
                          <tr className="bg-[#06070A]">
                            <td colSpan={12} className="px-5 py-4 border-b border-white/[0.08]">
                              <div className="space-y-3">
                                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                                  <div className="text-xs">
                                    <span className="font-mono uppercase text-[10px] tracking-wider text-[#848E9C]">
                                      Verdict:{' '}
                                    </span>
                                    <span className={sig.qualifiedForAutoExec ? 'text-[#6EE7B7] font-medium' : 'text-[#FDE68A]'}>
                                      {sig.summary}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <span className="text-[10px] font-mono tabular-nums text-[#848E9C]">
                                      TP1: {formatPrice(sig.levels.takeProfit1)} · ATR(15m): {formatPrice(sig.metrics.atr15m)} ({sig.metrics.atrPct15m}%)
                                    </span>
                                    <button
                                      type="button"
                                      disabled={analyzingPairId === sig.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleAnalyzeSinglePair(sig);
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#38BDF8]/50 bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 disabled:opacity-50 text-[11px] font-semibold text-[#E0F2FE] cursor-pointer"
                                    >
                                      <Sparkles className={`w-3 h-3 ${analyzingPairId === sig.id ? 'animate-spin' : ''}`} />
                                      {analyzingPairId === sig.id ? 'Analyzing 1 Pair…' : 'Analyze This Pair Now'}
                                    </button>
                                    {sig.direction !== 'NEUTRAL' && (
                                      <button
                                        type="button"
                                        disabled={queueingSignalId === sig.id}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleQueueSignalForApproval(sig);
                                        }}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#0ECB81]/45 bg-[#0ECB81]/12 hover:bg-[#0ECB81]/22 disabled:opacity-50 text-[11px] font-medium text-[#6EE7B7] cursor-pointer"
                                      >
                                        <ClipboardCheck className="w-3 h-3" />
                                        {queueingSignalId === sig.id ? 'Queueing…' : 'Queue for Approval'}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onJumpToModule('ai', sig.symbol);
                                      }}
                                      className="px-2.5 py-1 rounded border border-[#A78BFA]/45 bg-[#A78BFA]/12 hover:bg-[#A78BFA]/22 text-[11px] font-medium text-[#DDD6FE] cursor-pointer"
                                    >
                                      Open AI Research →
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onJumpToModule(sig.market === 'FUTURES' ? 'futures' : 'stocks', sig.symbol);
                                      }}
                                      className="px-2.5 py-1 rounded border border-[#38BDF8]/40 bg-[#38BDF8]/10 hover:bg-[#38BDF8]/20 text-[11px] font-medium text-[#BAE6FD] cursor-pointer"
                                    >
                                      Open {sig.market === 'FUTURES' ? 'Futures' : 'Stock'} Terminal →
                                    </button>
                                  </div>
                                </div>

                                {sig.market === 'STOCKS' && (
                                  <div className="rounded-lg border border-[#F0B90B]/30 bg-[#171206]/70 px-3.5 py-2.5 grid grid-cols-1 sm:grid-cols-4 gap-3 text-[11px] font-mono tabular-nums">
                                    <div>
                                      <div className="text-[9.5px] uppercase text-[#F0B90B]">Automated Stock Position</div>
                                      <div className="text-[#F8FAFC] font-semibold mt-0.5">
                                        {sig.direction} · {sig.buySellGuide?.assetClass ?? 'STOCK'}
                                      </div>
                                      <div className="text-[10px] text-[#94A3B8]">
                                        Full 24/7 LONG &amp; SHORT Engine
                                      </div>
                                    </div>
                                    <div>
                                      <div className="text-[9.5px] uppercase text-[#0ECB81]">Entry &amp; TP1 (BE Trail)</div>
                                      <div className="text-[#6EE7B7] font-semibold mt-0.5">
                                        Entry ${formatPrice(sig.levels.entry)}
                                      </div>
                                      <div className="text-[10px] text-[#94A3B8]">
                                        TP1 ${formatPrice(sig.levels.takeProfit1)}
                                      </div>
                                    </div>
                                    <div>
                                      <div className="text-[9.5px] uppercase text-[#38BDF8]">Take-Profit 2</div>
                                      <div className="text-[#BAE6FD] font-semibold mt-0.5">
                                        TP2 ${formatPrice(sig.levels.takeProfit2)}
                                      </div>
                                      <div className="text-[10px] text-[#FDE68A]">
                                        R:R {sig.levels.riskReward}:1
                                      </div>
                                    </div>
                                    <div>
                                      <div className="text-[9.5px] uppercase text-[#F6465D]">Stop-Loss Floor</div>
                                      <div className="text-[#FDA4AF] font-semibold mt-0.5">
                                        SL ${formatPrice(sig.levels.stopLoss)}
                                      </div>
                                      <div className="text-[10px] text-[#94A3B8]">
                                        Auto-trailed to BE @ TP1
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* Stage 2: Automatic Complete Institutional Indicator Dossier */}
                                <div className="rounded-lg border border-white/[0.08] bg-[#0B0E13] p-3 space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[10px] font-mono uppercase tracking-wider text-[#38BDF8] font-semibold">
                                      Automatic All-Indicator Telemetry ({sig.symbol} · {sig.market})
                                    </span>
                                    <span className="text-[10px] font-mono tabular-nums text-[#848E9C]">
                                      24h Vol:{' '}
                                      {typeof sig.quoteVolume24h === 'number' && sig.quoteVolume24h > 0
                                        ? `$${(sig.quoteVolume24h / 1_000_000).toFixed(1)}M`
                                        : 'Core Watchlist'}
                                      {' · '}Spread {sig.metrics?.spreadBps?.toFixed(1) ?? '—'} bps · Book Imb{' '}
                                      {(sig.metrics?.bookImbalancePct ?? 0) >= 0 ? '+' : ''}
                                      {(sig.metrics?.bookImbalancePct ?? 0).toFixed(1)}%
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px] font-mono tabular-nums">
                                    <div className="rounded border border-white/[0.06] bg-[#06070A] px-2.5 py-2">
                                      <div className="text-[9.5px] text-[#6E7785] uppercase">MTF EMAs</div>
                                      <div className="text-[#F8FAFC] mt-0.5">
                                        9/21/55: {formatPrice(sig.metrics?.ema9_15m ?? sig.metrics?.price ?? 0)}
                                      </div>
                                      <div className="text-[10px] text-[#94A3B8]">
                                        1h EMA200: {(sig.metrics?.ema200DistPct ?? 0) >= 0 ? '+' : ''}{(sig.metrics?.ema200DistPct ?? 0).toFixed(2)}%
                                      </div>
                                    </div>
                                    <div className="rounded border border-white/[0.06] bg-[#06070A] px-2.5 py-2">
                                      <div className="text-[9.5px] text-[#6E7785] uppercase">ADX &amp; DI (1h)</div>
                                      <div className="text-[#F8FAFC] mt-0.5">
                                        ADX {(sig.metrics?.adx1h ?? 0).toFixed(1)}
                                      </div>
                                      <div className="text-[10px] text-[#94A3B8]">
                                        +DI {(sig.metrics?.plusDi1h ?? 0).toFixed(0)} / -DI {(sig.metrics?.minusDi1h ?? 0).toFixed(0)}
                                      </div>
                                    </div>
                                    <div className="rounded border border-white/[0.06] bg-[#06070A] px-2.5 py-2">
                                      <div className="text-[9.5px] text-[#6E7785] uppercase">RSI &amp; StochRSI</div>
                                      <div className="text-[#F8FAFC] mt-0.5">
                                        RSI {(sig.metrics?.rsi15m ?? 50).toFixed(0)} / {(sig.metrics?.rsi1h ?? 50).toFixed(0)}
                                      </div>
                                      <div className="text-[10px] text-[#94A3B8]">
                                        Stoch K/D {(sig.metrics?.stochRsiK ?? 50).toFixed(0)}/{(sig.metrics?.stochRsiD ?? 50).toFixed(0)}
                                      </div>
                                    </div>
                                    <div className="rounded border border-white/[0.06] bg-[#06070A] px-2.5 py-2">
                                      <div className="text-[9.5px] text-[#6E7785] uppercase">Bollinger (20,2)</div>
                                      <div className="text-[#F8FAFC] mt-0.5">
                                        Width {(sig.metrics?.bbWidthPct ?? 0).toFixed(2)}%
                                      </div>
                                      <div className={`text-[10px] ${sig.metrics?.bbSqueeze ? 'text-[#F0B90B]' : 'text-[#94A3B8]'}`}>
                                        Pos {(sig.metrics?.bbPositionPct ?? 50).toFixed(0)}%{sig.metrics?.bbSqueeze ? ' · SQUEEZE' : ''}
                                      </div>
                                    </div>
                                    <div className="rounded border border-white/[0.06] bg-[#06070A] px-2.5 py-2">
                                      <div className="text-[9.5px] text-[#6E7785] uppercase">VWAP &amp; OBV Flow</div>
                                      <div className="text-[#F8FAFC] mt-0.5">
                                        z={(sig.metrics?.vwapZScore ?? 0) >= 0 ? '+' : ''}{(sig.metrics?.vwapZScore ?? 0).toFixed(2)} ({(sig.metrics?.vwapDistancePct ?? 0) >= 0 ? '+' : ''}{(sig.metrics?.vwapDistancePct ?? 0).toFixed(2)}%)
                                      </div>
                                      <div className={`text-[10px] ${(sig.metrics?.obvSlopePct ?? 0) >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                                        OBV Slope {(sig.metrics?.obvSlopePct ?? 0) >= 0 ? '+' : ''}{(sig.metrics?.obvSlopePct ?? 0).toFixed(1)}%
                                      </div>
                                    </div>
                                    <div className="rounded border border-white/[0.06] bg-[#06070A] px-2.5 py-2">
                                      <div className="text-[9.5px] text-[#6E7785] uppercase">S/R Headroom</div>
                                      <div className="text-[#F8FAFC] mt-0.5">
                                        {(sig.metrics?.srHeadroomRatio ?? 1).toFixed(2)}x Room
                                      </div>
                                      <div className="text-[10px] text-[#94A3B8]">
                                        S {formatPrice(sig.metrics?.nearestSupport ?? 0)} · R {formatPrice(sig.metrics?.nearestResistance ?? 0)}
                                      </div>
                                    </div>
                                  </div>
                                </div>

                                {/* Loss-Minimization Shield Breakdown */}
                                {sig.lossMinShield && (
                                  <div
                                    className={`rounded-lg border p-3 space-y-2 ${
                                      sig.lossMinShield.passed
                                        ? 'border-[#0ECB81]/30 bg-[#071812]/80'
                                        : 'border-[#F6465D]/40 bg-[#1B0B10]/80'
                                    }`}
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono">
                                      <div className="flex items-center gap-2 font-semibold text-[#F8FAFC]">
                                        <Shield className={`w-3.5 h-3.5 ${sig.lossMinShield.passed ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`} />
                                        <span>
                                          Loss-Minimization Shield:{' '}
                                          {sig.lossMinShield.passed
                                            ? sig.lossMinShield.positionScaleFactor < 1
                                              ? `PASS (RISK-SCALED ${Math.round(sig.lossMinShield.positionScaleFactor * 100)}%)`
                                              : 'PASS (FULL SIZE)'
                                            : 'ENTRY BLOCKED'}
                                        </span>
                                      </div>
                                      <div className="text-[#94A3B8] tabular-nums">
                                        Risk Score {sig.lossMinShield.riskScore}/100 · Recommended Notional:{' '}
                                        <strong className="text-[#F8FAFC]">${sig.recommendedNotionalUsdt ?? 0}</strong>
                                      </div>
                                    </div>
                                    {sig.lossMinShield.blockedReason && (
                                      <div className="text-[11px] font-mono text-[#FDA4AF]">
                                        {sig.lossMinShield.blockedReason}
                                      </div>
                                    )}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                                      {sig.lossMinShield.checks.map((chk) => (
                                        <div
                                          key={chk.id}
                                          className={`rounded border px-2.5 py-1.5 text-[10px] font-mono ${
                                            chk.passed
                                              ? 'border-[#0ECB81]/25 bg-[#06070A] text-[#CBD5E1]'
                                              : 'border-[#F6465D]/40 bg-[#06070A] text-[#FECDD3]'
                                          }`}
                                        >
                                          <div className="flex items-center gap-1 font-semibold text-[#F8FAFC]">
                                            {chk.passed ? (
                                              <CheckCircle2 className="w-3 h-3 text-[#0ECB81] shrink-0" />
                                            ) : (
                                              <AlertTriangle className="w-3 h-3 text-[#F6465D] shrink-0" />
                                            )}
                                            <span className="truncate">{chk.label}</span>
                                          </div>
                                          <div className="mt-0.5 text-[#94A3B8] leading-snug">{chk.detail}</div>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {/* Paired Technical & Sequential Single-Pair AI Analysis Breakdown */}
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                                  {sig.technicalDiagnosis && (
                                    <div className="rounded-lg border border-white/[0.08] bg-[#0B0E13] p-3 space-y-1.5">
                                      <div className="text-[10px] font-mono uppercase tracking-wider text-[#38BDF8] font-semibold">
                                        Quantitative Technical Diagnosis
                                      </div>
                                      <div className="text-[11px] text-[#CBD5E1] space-y-1 leading-relaxed">
                                        <div><strong className="text-[#F8FAFC]">Trend:</strong> {sig.technicalDiagnosis.trendNote}</div>
                                        <div><strong className="text-[#F8FAFC]">Momentum:</strong> {sig.technicalDiagnosis.momentumNote}</div>
                                        <div><strong className="text-[#F8FAFC]">Liquidity &amp; Levels:</strong> {sig.technicalDiagnosis.liquidityNote}</div>
                                        <div className="text-[#94A3B8]">{sig.technicalDiagnosis.invalidationNote}</div>
                                      </div>
                                    </div>
                                  )}

                                  {sig.aiAnalysis ? (
                                    <div
                                      className={`rounded-lg border p-3 space-y-1.5 ${
                                        sig.aiAnalysis.verdict === 'CONFIRMED'
                                          ? 'border-[#0ECB81]/35 bg-[#071812]'
                                          : sig.aiAnalysis.verdict === 'CONFLICT'
                                            ? 'border-[#F6465D]/40 bg-[#1B0B10]'
                                            : 'border-[#F0B90B]/35 bg-[#181307]'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider font-semibold text-[#E0F2FE]">
                                          <Sparkles className="w-3 h-3 text-[#38BDF8]" />
                                          Single-Pair AI Verdict: {sig.aiAnalysis.verdict}
                                          {typeof sig.aiAnalysis.recommendedSizePct === 'number' && (
                                            <span className="text-[#94A3B8]"> · Size {sig.aiAnalysis.recommendedSizePct}%</span>
                                          )}
                                        </span>
                                        <span className="text-[10px] font-mono text-[#94A3B8]">
                                          {new Date(sig.aiAnalysis.analyzedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                        </span>
                                      </div>
                                      <div className="text-[11px] text-[#E2E8F0] space-y-1 leading-relaxed">
                                        <div><strong className="text-[#F8FAFC]">Thesis:</strong> {sig.aiAnalysis.thesis}</div>
                                        {sig.aiAnalysis.indicatorConfluence && (
                                          <div><strong className="text-[#38BDF8]">Indicator Confluence:</strong> {sig.aiAnalysis.indicatorConfluence}</div>
                                        )}
                                        <div><strong className="text-[#0ECB81]">Execution Edge:</strong> {sig.aiAnalysis.executionEdge}</div>
                                        {sig.aiAnalysis.lossPreventionNote && (
                                          <div><strong className="text-[#F0B90B]">Loss Prevention:</strong> {sig.aiAnalysis.lossPreventionNote}</div>
                                        )}
                                        <div><strong className="text-[#F6465D]">Risk Warning:</strong> {sig.aiAnalysis.riskWarning}</div>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="rounded-lg border border-white/[0.07] bg-[#0B0E13] p-3 flex flex-col justify-between gap-2">
                                      <div className="text-[10px] font-mono uppercase tracking-wider text-[#848E9C] font-semibold">
                                        Quantitative Edge Verdict
                                      </div>
                                      <p className="text-[11px] text-[#CBD5E1] leading-relaxed">
                                        {sig.technicalDiagnosis?.edgeVerdict ?? sig.summary}
                                      </p>
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-[10px] font-mono text-[#6E7785]">
                                          Deep AI inspects top 4 setups sequentially; trigger any pair on demand.
                                        </span>
                                        <button
                                          type="button"
                                          disabled={analyzingPairId === sig.id}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void handleAnalyzeSinglePair(sig);
                                          }}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#38BDF8]/45 bg-[#38BDF8]/12 hover:bg-[#38BDF8]/22 disabled:opacity-50 text-[10.5px] font-semibold text-[#BAE6FD] cursor-pointer"
                                        >
                                          <Sparkles className={`w-3 h-3 ${analyzingPairId === sig.id ? 'animate-spin' : ''}`} />
                                          {analyzingPairId === sig.id ? 'Analyzing…' : `Analyze ${sig.symbol}`}
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                  {sig.gates.map((g) => (
                                    <div
                                      key={g.id}
                                      className={`rounded-lg border px-3 py-2.5 ${
                                        g.passed
                                          ? 'border-[#0ECB81]/30 bg-[#071812]'
                                          : 'border-white/[0.08] bg-[#0B0E13]'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#F8FAFC]">
                                          {g.passed ? (
                                            <CheckCircle2 className="w-3.5 h-3.5 text-[#0ECB81] shrink-0" />
                                          ) : (
                                            <XCircle className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                                          )}
                                          <span className="truncate">{g.label}</span>
                                        </span>
                                        <span className="text-[10px] font-mono tabular-nums text-[#848E9C] shrink-0">
                                          +{g.weight}pt
                                        </span>
                                      </div>
                                      <p className="mt-1 text-[10px] font-mono text-[#94A3B8] leading-snug">
                                        {g.detail}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* ================================================================= */}
      {/* TAB 1B: PENDING APPROVAL EXECUTION QUEUE                          */}
      {/* ================================================================= */}
      {activeTab === 'approvals' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-[#38BDF8]/30 bg-[#07151D] px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="space-y-1 max-w-3xl">
              <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-[#BAE6FD]">
                <ClipboardCheck className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>Approved Execution Queue · Mandatory Binance TP &amp; SL</span>
              </div>
              <p className="text-xs text-[#CBD5E1] leading-relaxed">
                In <strong className="text-[#BAE6FD]">APPROVED</strong> mode, strong Binance Futures and US Stock/ETF scanner setups queue here with Entry/Buy Zone, Stop-Loss, and Sell Targets pre-calculated. Adjust size, leverage, SL, or TP if desired, then approve to execute.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {status?.config.executionMode !== 'APPROVED' && isUnlocked && (
                <button
                  type="button"
                  onClick={() => void handleSwitchExecutionMode('APPROVED')}
                  className="px-3 py-1.5 rounded-lg border border-[#38BDF8]/50 bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 text-xs font-semibold text-[#E0F2FE] cursor-pointer"
                >
                  Switch to APPROVED Mode
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadStatus(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#080A0F] hover:bg-white/[0.06] text-xs text-[#EAECEF] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh
              </button>
            </div>
          </section>

          {!isUnlocked ? (
            <section className="rounded-xl border border-white/[0.08] bg-[#0B0E13] px-6 py-10 text-center space-y-2 text-xs text-[#94A3B8]">
              <Lock className="w-5 h-5 text-[#F0B90B] mx-auto" />
              <div className="font-semibold text-[#F8FAFC]">Unlock Binance session to view &amp; approve queued orders</div>
              <p>Pending approvals hold live account sizing and private execution actions, protected by your operator passcode.</p>
            </section>
          ) : (() => {
            const allItems = status?.pendingApprovals ?? [];
            const pendingItems = allItems.filter((a) => a.status === 'PENDING');
            const historyItems = allItems.filter((a) => a.status !== 'PENDING');
            return (
              <div className="space-y-4">
                <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
                  <div className="px-5 py-3 border-b border-white/[0.07] bg-[#080A0F] flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#F8FAFC]">
                      Awaiting Your Approval ({pendingItems.length})
                    </h3>
                    <span className="text-[10.5px] font-mono text-[#848E9C]">
                      Expires automatically after 2 hours
                    </span>
                  </div>

                  {pendingItems.length === 0 ? (
                    <div className="px-6 py-9 text-center text-xs text-[#848E9C] space-y-2">
                      <p>No pending orders in the Approval Queue right now.</p>
                      <p className="text-[11px] text-[#6E7785]">
                        Expand any pair in <strong className="text-[#CBD5E1]">Strong Signal Scanner</strong> and click <em>Queue for Approval</em>, or run a scan cycle while in <strong className="text-[#BAE6FD]">APPROVED</strong> mode.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06]">
                      {pendingItems.map((item) => {
                        const edit = getApprovalDraft(item);
                        const slNum = parseFloat(edit.stopLoss) || item.stopLoss;
                        const tpNum = parseFloat(edit.takeProfit) || item.takeProfit;
                        const risk = Math.abs(item.entryPrice - slNum);
                        const reward = Math.abs(tpNum - item.entryPrice);
                        const liveRr = risk > 0 ? reward / risk : item.riskReward;
                        const busy = approvalBusyId === item.id;
                        return (
                          <div key={item.id} className="p-4 sm:p-5 space-y-3 hover:bg-white/[0.015]">
                            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-mono font-bold text-[#F8FAFC] text-sm">{item.symbol}</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                                    item.market === 'FUTURES'
                                      ? 'border-[#A78BFA]/40 bg-[#A78BFA]/10 text-[#DDD6FE]'
                                      : 'border-[#38BDF8]/40 bg-[#38BDF8]/10 text-[#BAE6FD]'
                                  }`}
                                >
                                  {item.market}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold ${
                                    item.direction === 'LONG'
                                      ? 'border-[#0ECB81]/45 bg-[#0ECB81]/12 text-[#0ECB81]'
                                      : 'border-[#F6465D]/45 bg-[#F6465D]/12 text-[#F6465D]'
                                  }`}
                                >
                                  {item.direction} ({item.side})
                                </span>
                                <span className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${gradeBadgeStyle(item.grade)}`}>
                                  {item.grade} · {item.score}/100
                                </span>
                                <span className="text-[10.5px] font-mono text-[#848E9C]">
                                  {item.sourceLabel}
                                </span>
                              </div>
                              <div className="flex items-center gap-3 text-[10.5px] font-mono tabular-nums text-[#848E9C]">
                                <span>Entry ref: <strong className="text-[#EAECEF]">${formatPrice(item.entryPrice)}</strong></span>
                                <span>R:R <strong className="text-[#0ECB81]">{liveRr.toFixed(2)}:1</strong></span>
                                <span>Exp: {formatCountdown(item.expiresAt, nowMs)}</span>
                              </div>
                            </div>

                            <p className="text-[11px] text-[#94A3B8] leading-snug">{item.summary}</p>
                            {item.market === 'STOCKS' && item.takeProfit1 && (
                              <div className="flex flex-wrap items-center gap-3 text-[10.5px] font-mono tabular-nums text-[#FDE68A]">
                                <span>
                                  TP1 (BE Trail): <strong className="text-[#38BDF8]">${formatPrice(item.takeProfit1)}</strong>
                                </span>
                                <span>
                                  TP2 (Exit): <strong className="text-[#0ECB81]">${formatPrice(item.takeProfit)}</strong>
                                </span>
                              </div>
                            )}

                            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 items-end">
                              <div>
                                <label className="block text-[10px] font-mono text-[#848E9C] mb-1">Notional (USDT)</label>
                                <input
                                  type="number"
                                  min={5}
                                  step="any"
                                  value={edit.notionalUsdt}
                                  onChange={(e) => patchApprovalDraft(item, { notionalUsdt: e.target.value })}
                                  className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#F8FAFC] focus:border-[#F0B90B] focus:outline-none"
                                />
                              </div>
                              {(item.market === 'FUTURES' || item.market === 'STOCKS') && (
                                <div>
                                  <label className="block text-[10px] font-mono text-[#848E9C] mb-1">Leverage (x)</label>
                                  <input
                                    type="number"
                                    min={1}
                                    max={20}
                                    step={1}
                                    value={edit.leverage}
                                    onChange={(e) => patchApprovalDraft(item, { leverage: e.target.value })}
                                    className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#F0B90B] focus:border-[#F0B90B] focus:outline-none"
                                  />
                                </div>
                              )}
                              <div>
                                <label className="block text-[10px] font-mono text-[#F6465D] mb-1">Stop-Loss</label>
                                <input
                                  type="number"
                                  step="any"
                                  value={edit.stopLoss}
                                  onChange={(e) => patchApprovalDraft(item, { stopLoss: e.target.value })}
                                  className="w-full rounded-lg border border-[#F6465D]/35 bg-[#06070A] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#FDA4AF] focus:border-[#F6465D] focus:outline-none"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-mono text-[#0ECB81] mb-1">
                                  Take-Profit (TP2)
                                </label>
                                <input
                                  type="number"
                                  step="any"
                                  value={edit.takeProfit}
                                  onChange={(e) => patchApprovalDraft(item, { takeProfit: e.target.value })}
                                  className="w-full rounded-lg border border-[#0ECB81]/35 bg-[#06070A] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#6EE7B7] focus:border-[#0ECB81] focus:outline-none"
                                />
                              </div>
                              <div className={`flex items-center gap-2 ${item.market === 'FUTURES' || item.market === 'STOCKS' ? 'col-span-2' : 'col-span-2 lg:col-span-3'}`}>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleApproveOrder(item)}
                                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#19E093] disabled:opacity-50 text-[#04140D] text-xs font-semibold cursor-pointer"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  {busy
                                    ? 'Executing…'
                                    : item.market === 'STOCKS'
                                      ? `Approve & Open Stock ${item.direction}`
                                      : 'Approve & Send to Binance'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleRejectOrder(item)}
                                  className="px-3 py-2 rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 hover:bg-[#F6465D]/20 disabled:opacity-50 text-xs font-semibold text-[#FDA4AF] cursor-pointer"
                                >
                                  Reject
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {historyItems.length > 0 && (
                  <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
                    <div className="px-5 py-3 border-b border-white/[0.07] bg-[#080A0F]">
                      <h3 className="text-xs font-semibold text-[#CBD5E1]">
                        Recent Queue Decisions ({historyItems.length})
                      </h3>
                    </div>
                    <div className="divide-y divide-white/[0.05] text-xs">
                      {historyItems.slice(0, 15).map((item) => (
                        <div key={item.id} className="px-5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 font-mono">
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold ${
                                item.status === 'APPROVED'
                                  ? 'border-[#0ECB81]/45 bg-[#0ECB81]/12 text-[#6EE7B7]'
                                  : item.status === 'REJECTED'
                                    ? 'border-[#F6465D]/40 bg-[#F6465D]/10 text-[#FDA4AF]'
                                    : 'border-white/[0.12] bg-white/[0.04] text-[#848E9C]'
                              }`}
                            >
                              {item.status}
                            </span>
                            <span className="font-semibold text-[#F8FAFC]">{item.symbol}</span>
                            <span className="text-[10.5px] text-[#848E9C]">
                              {item.market} {item.direction} · ${item.notionalUsdt}
                            </span>
                            {item.binanceOrderId && (
                              <span className="text-[10.5px] text-[#0ECB81]">#{item.binanceOrderId}</span>
                            )}
                          </div>
                          <div className="text-[10.5px] font-mono text-[#94A3B8] truncate">
                            {item.resolutionNote ?? `SL ${formatPrice(item.stopLoss)} · TP ${formatPrice(item.takeProfit)}`}
                            {' · '}
                            {formatEatTime(item.resolvedAt ?? item.createdAt)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: CAPITAL & ACCOUNT PROTECTION SWEEPER                       */}
      {/* ================================================================= */}
      {activeTab === 'protection' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-[#A78BFA]/30 bg-[#0D0A18] px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="space-y-1 max-w-3xl">
              <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-[#DDD6FE]">
                <Shield className="w-3.5 h-3.5 text-[#A78BFA]" />
                <span>Automated Account &amp; Capital Protection Scope</span>
              </div>
              <p className="text-xs text-[#CBD5E1] leading-relaxed">
                On every 24/7 cycle, the protection sweeper cancels open entry orders with no realistic hope of returning to profit (extreme price drift ≥ {status?.config.extremeDriftPct ?? 3.5}%, reversed MTF trend, stale unfilled orders, or stabilization &lt; 28%), prunes diverse/duplicate/unlisted/excess orders beyond {status?.config.maxOpenOrders ?? 4} max, and closes adverse Futures positions when recovery probability drops below {status?.config.minRecoveryProbabilityPct ?? 34}% or loss/liquidation floors breach. Active Stop-Loss &amp; Take-Profit brackets guarding open positions are always preserved, and unrelated Spot wallet holdings are never liquidated.
              </p>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-[#94A3B8] shrink-0 bg-[#080A0F] border border-white/[0.08] rounded-lg px-3.5 py-2.5 space-y-0.5">
              <div>
                Mode:{' '}
                <strong className={status?.config.dryRunProtectionOnly ? 'text-[#F0B90B]' : 'text-[#0ECB81]'}>
                  {!status?.config.protectCapitalEnabled
                    ? 'DISABLED'
                    : status?.config.dryRunProtectionOnly
                      ? 'DRY-RUN (FLAG ONLY)'
                      : 'LIVE AUTO-PROTECT'}
                </strong>
              </div>
              <div>Last sweep: {formatEatTime(status?.protection.lastSweepAt)}</div>
              <div>Account synced: {status?.protection.accountSynced ? 'YES' : 'AWAITING SYNC'}</div>
            </div>
          </section>

          {!isUnlocked ? (
            <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] px-6 py-10 text-center space-y-2">
              <Lock className="w-6 h-6 text-[#F0B90B] mx-auto" />
              <h3 className="text-sm font-semibold text-[#F8FAFC]">Private Orders &amp; Positions Protected</h3>
              <p className="text-xs text-[#848E9C] max-w-md mx-auto">
                Unlock your operator session above to inspect live open Spot &amp; Futures orders, recovery probability scores, liquidation buffers, and trigger manual protection sweeps.
              </p>
            </div>
          ) : (
            <>
              {/* Futures Positions Health & Recovery Probability */}
              <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#F8FAFC]">
                      Open Futures Position Health &amp; Recovery Probability
                    </h2>
                    <p className="text-[11px] text-[#848E9C]">
                      Auto-close cut: recovery &lt; {status?.config.minRecoveryProbabilityPct ?? 34}% (min loss ${status?.config.minLossToTriggerUsdt ?? 1.5}), move ≥ {status?.config.maxPositionLossPct ?? 3.5}%, hard loss ≥ ${status?.config.maxPositionLossUsdt ?? 35}, or liq buffer &lt; {status?.config.minLiquidationBufferPct ?? 14}%.
                    </p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-[#94A3B8]">
                    {status?.protection.evaluatedPositions.length ?? 0} active · {status?.protection.flaggedPositionsCount ?? 0} flagged
                  </span>
                </div>

                {(status?.protection.evaluatedPositions.length ?? 0) === 0 ? (
                  <div className="px-6 py-8 text-center text-xs text-[#848E9C]">
                    No open Futures positions found in the latest sweep. Run a protection sweep after opening positions to evaluate live recovery probability.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[960px]">
                      <thead>
                        <tr className="border-b border-white/[0.07] bg-[#07090D] text-[10px] font-mono uppercase tracking-wider text-[#6E7785]">
                          <th className="py-2.5 px-4">Symbol / Side</th>
                          <th className="py-2.5 px-3 text-right">Entry / Mark</th>
                          <th className="py-2.5 px-3 text-right">Size / Lev</th>
                          <th className="py-2.5 px-3 text-right">uPnL / ROE</th>
                          <th className="py-2.5 px-3 text-right">Liq Buffer</th>
                          <th className="py-2.5 px-3">MTF Signal</th>
                          <th className="py-2.5 px-3">Recovery Prob</th>
                          <th className="py-2.5 px-3">Verdict</th>
                          <th className="py-2.5 px-4">Action / Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05] text-xs">
                        {status?.protection.evaluatedPositions.map((pos) => {
                          const recColor =
                            pos.recoveryProbabilityPct >= 55
                              ? 'bg-[#0ECB81]'
                              : pos.recoveryProbabilityPct >= (status?.config.minRecoveryProbabilityPct ?? 34)
                                ? 'bg-[#F0B90B]'
                                : 'bg-[#F6465D]';
                          return (
                            <tr key={`${pos.symbol}-${pos.side}`} className="hover:bg-white/[0.02]">
                              <td className="py-3 px-4 font-mono">
                                <div className="font-semibold text-[#F8FAFC]">{pos.symbol}</div>
                                <span className={`text-[10px] font-semibold ${pos.side === 'LONG' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                                  {pos.side}
                                </span>
                              </td>
                              <td className="py-3 px-3 text-right font-mono tabular-nums text-[11px]">
                                <div className="text-[#EAECEF]">{formatPrice(pos.entryPrice)}</div>
                                <div className="text-[#848E9C]">{formatPrice(pos.markPrice)}</div>
                                {(pos.stopLoss || pos.takeProfit) && (
                                  <div className="text-[10px] text-[#94A3B8] mt-0.5">
                                    {pos.stopLoss ? `SL ${formatPrice(pos.stopLoss)}` : 'SL --'} · {pos.takeProfit ? `TP ${formatPrice(pos.takeProfit)}` : 'TP --'}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-3 text-right font-mono tabular-nums text-[11px]">
                                <div className="text-[#EAECEF]">{formatUsd(pos.notionalUsdt)}</div>
                                <div className="text-[#848E9C]">{pos.leverage}x</div>
                              </td>
                              <td className="py-3 px-3 text-right font-mono tabular-nums">
                                <div className={`font-semibold ${pos.unrealizedPnlUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                                  {formatUsd(pos.unrealizedPnlUsdt, true)}
                                </div>
                                <div className="text-[10px] text-[#848E9C]">
                                  {pos.roePct >= 0 ? '+' : ''}{pos.roePct.toFixed(1)}% ROE
                                  {typeof pos.peakPnlUsdt === 'number' && pos.peakPnlUsdt > 0.2 ? ` · Peak +$${pos.peakPnlUsdt.toFixed(2)}` : ''}
                                </div>
                              </td>
                              <td className="py-3 px-3 text-right font-mono tabular-nums">
                                <span
                                  className={
                                    pos.liquidationBufferPct < (status?.config.minLiquidationBufferPct ?? 14)
                                      ? 'text-[#F6465D] font-bold'
                                      : 'text-[#CBD5E1]'
                                  }
                                >
                                  {pos.liquidationBufferPct.toFixed(1)}%
                                </span>
                              </td>
                              <td className="py-3 px-3 font-mono text-[11px]">
                                <div className="text-[#EAECEF]">{pos.mtfLabel}</div>
                                <div className="text-[10px] text-[#6E7785]">Score {pos.signalScore}/100</div>
                              </td>
                              <td className="py-3 px-3">
                                <div className="w-24">
                                  <div className="flex justify-between text-[11px] font-mono tabular-nums">
                                    <span className="font-semibold text-[#F8FAFC]">{pos.recoveryProbabilityPct}%</span>
                                  </div>
                                  <div className="mt-1 h-1.5 rounded bg-white/[0.08] overflow-hidden">
                                    <div className={`h-full ${recColor}`} style={{ width: `${pos.recoveryProbabilityPct}%` }} />
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-3">
                                <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-mono font-semibold whitespace-nowrap ${positionVerdictStyle(pos.verdict)}`}>
                                  {pos.verdict.replace(/_/g, ' ')}
                                </span>
                              </td>
                              <td className="py-3 px-4 max-w-xs">
                                {pos.actionTaken !== 'NONE' && (
                                  <div className="text-[10px] font-mono uppercase text-[#F0B90B] mb-0.5">
                                    Action: {pos.actionTaken.replace(/_/g, ' ')}
                                  </div>
                                )}
                                <p className="text-[11px] text-[#94A3B8] leading-snug">{pos.reason}</p>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Automated US Stocks & ETFs Positions (Full Futures-Grade LONG & SHORT Protection) */}
              <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#F8FAFC]">
                      Open Automated Stock &amp; ETF Positions (LONG &amp; SHORT · Recovery &amp; SL/TP Shield)
                    </h2>
                    <p className="text-[11px] text-[#848E9C]">
                      Runs full Futures-grade protection: bidirectional LONG/SHORT with leverage, trails Stop-Loss to breakeven at TP1, takes profit at TP2, and cuts reversed/no-hope positions when recovery probability drops below {status?.config.minRecoveryProbabilityPct ?? 34}%.
                    </p>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-[#94A3B8]">
                    {status?.protection.stockPositionsTotal ?? 0} open · Unrealized{' '}
                    <strong className={(status?.protection.stockUnrealizedPnlUsdt ?? 0) >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                      {formatUsd(status?.protection.stockUnrealizedPnlUsdt ?? 0, true)}
                    </strong>
                    {' · '}Realized{' '}
                    <strong className={(status?.protection.stockRealizedPnlUsdt ?? 0) >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                      {formatUsd(status?.protection.stockRealizedPnlUsdt ?? 0, true)}
                    </strong>
                  </div>
                </div>

                {!(status?.protection.stockPositions && status.protection.stockPositions.length > 0) ? (
                  <div className="px-6 py-7 text-center text-xs text-[#848E9C]">
                    No open automated Stock positions yet. Strong LONG or SHORT US Stock/ETF signals auto-open (in AUTO mode) or queue in Approvals with full SL/TP protection.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[1040px]">
                      <thead>
                        <tr className="border-b border-white/[0.07] bg-[#07090D] text-[10px] font-mono uppercase tracking-wider text-[#6E7785]">
                          <th className="py-2.5 px-4">Ticker / Side</th>
                          <th className="py-2.5 px-3 text-right">Entry / Mark</th>
                          <th className="py-2.5 px-3 text-right">Size / Lev</th>
                          <th className="py-2.5 px-3 text-right">SL / TP1 / TP2</th>
                          <th className="py-2.5 px-3 text-right">uPnL / ROE</th>
                          <th className="py-2.5 px-3">Recovery Prob</th>
                          <th className="py-2.5 px-3">Verdict</th>
                          <th className="py-2.5 px-3">Protection Note</th>
                          <th className="py-2.5 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
                        {status.protection.stockPositions.map((sp) => {
                          const recProb = sp.recoveryProbabilityPct ?? 60;
                          const recColor =
                            recProb >= 55
                              ? 'bg-[#0ECB81]'
                              : recProb >= (status?.config.minRecoveryProbabilityPct ?? 34)
                                ? 'bg-[#F0B90B]'
                                : 'bg-[#F6465D]';
                          const posVerdict = sp.verdict ?? 'HOLD';
                          const posSide = sp.side ?? 'LONG';
                          return (
                            <tr key={sp.id} className="hover:bg-white/[0.02]">
                              <td className="py-3 px-4">
                                <div className="font-semibold text-[#F8FAFC]">{sp.symbol}</div>
                                <div className="flex items-center gap-1.5 text-[10px]">
                                  <span className={`font-semibold ${posSide === 'SHORT' ? 'text-[#F6465D]' : 'text-[#0ECB81]'}`}>
                                    {posSide}
                                  </span>
                                  <span className="text-[#F0B90B]">{sp.assetClass} · {sp.score}/100</span>
                                </div>
                              </td>
                              <td className="py-3 px-3 text-right text-[11px]">
                                <div className="text-[#EAECEF]">${formatPrice(sp.entryPrice)}</div>
                                <div className="text-[#38BDF8]">${formatPrice(sp.markPrice)}</div>
                              </td>
                              <td className="py-3 px-3 text-right text-[11px]">
                                <div className="text-[#EAECEF]">{formatUsd(sp.notionalUsdt)} ({sp.shares} sh)</div>
                                <div className="text-[#F0B90B]">{sp.leverage ?? 1}x · {sp.mtfLabel}</div>
                              </td>
                              <td className="py-3 px-3 text-right text-[10.5px]">
                                <div className="text-[#FDA4AF]">
                                  SL ${formatPrice(sp.stopLoss)} {sp.tp1Trimmed ? '· BE' : ''}
                                </div>
                                <div className="text-[#BAE6FD]">
                                  TP1 ${formatPrice(sp.sellTarget1)} · TP2 ${formatPrice(sp.sellTarget2)}
                                </div>
                              </td>
                              <td className="py-3 px-3 text-right">
                                <div className={`font-semibold ${sp.unrealizedPnlUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                                  {formatUsd(sp.unrealizedPnlUsdt, true)}
                                </div>
                                <div className="text-[10px] text-[#848E9C]">
                                  {sp.roePct >= 0 ? '+' : ''}{sp.roePct.toFixed(1)}% ROE
                                  {sp.peakPnlUsdt > 0.2 ? ` · Peak +$${sp.peakPnlUsdt.toFixed(2)}` : ''}
                                </div>
                              </td>
                              <td className="py-3 px-3">
                                <div className="w-24">
                                  <div className="flex justify-between text-[11px]">
                                    <span className="font-semibold text-[#F8FAFC]">{recProb}%</span>
                                  </div>
                                  <div className="mt-1 h-1.5 rounded bg-white/[0.08] overflow-hidden">
                                    <div className={`h-full ${recColor}`} style={{ width: `${recProb}%` }} />
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-3">
                                <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${positionVerdictStyle(posVerdict)}`}>
                                  {posVerdict.replace(/_/g, ' ')}
                                </span>
                              </td>
                              <td className="py-3 px-3 max-w-xs font-sans">
                                <p className="text-[11px] text-[#94A3B8] leading-snug">
                                  {sp.protectionReason ?? `Active ${posSide} bracket guarded 24/7.`}
                                </p>
                              </td>
                              <td className="py-3 px-4 text-right">
                                <button
                                  type="button"
                                  disabled={approvalBusyId === sp.id}
                                  onClick={() => void handleCloseStockPosition(sp.id, sp.symbol)}
                                  className="px-2.5 py-1 rounded border border-[#F6465D]/45 bg-[#F6465D]/12 hover:bg-[#F6465D]/22 disabled:opacity-50 text-[11px] font-semibold text-[#FDA4AF] cursor-pointer"
                                >
                                  {approvalBusyId === sp.id ? 'Closing…' : 'Close'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Open Order Stability & Drift Table */}
              <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#F8FAFC]">
                      Open Spot &amp; Futures Order Stability Audit
                    </h2>
                    <p className="text-[11px] text-[#848E9C]">
                      Cancels hopeless drift (≥ {status?.config.extremeDriftPct ?? 3.5}%), reversed MTF trends, stale unfilled orders (≥ {status?.config.maxOrderAgeMinutes ?? 60}m &amp; ≥ {status?.config.maxOrderDriftPct ?? 1.8}% drift), duplicates, and unlisted diverse pairs.
                    </p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-[#94A3B8]">
                    {status?.protection.evaluatedOrders.length ?? 0} open · {status?.protection.flaggedOrdersCount ?? 0} flagged
                  </span>
                </div>

                {(status?.protection.evaluatedOrders.length ?? 0) === 0 ? (
                  <div className="px-6 py-8 text-center text-xs text-[#848E9C]">
                    No open Spot or Futures orders detected in the latest sweep. Account margin is clean.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[960px]">
                      <thead>
                        <tr className="border-b border-white/[0.07] bg-[#07090D] text-[10px] font-mono uppercase tracking-wider text-[#6E7785]">
                          <th className="py-2.5 px-4">Order / Market</th>
                          <th className="py-2.5 px-3">Side / Type</th>
                          <th className="py-2.5 px-3 text-right">Limit vs Live</th>
                          <th className="py-2.5 px-3 text-right">Drift / ATR</th>
                          <th className="py-2.5 px-3 text-right">Age</th>
                          <th className="py-2.5 px-3">Stabilization</th>
                          <th className="py-2.5 px-3">Signal</th>
                          <th className="py-2.5 px-3">Verdict</th>
                          <th className="py-2.5 px-4">Action / Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05] text-xs">
                        {status?.protection.evaluatedOrders.map((ord) => {
                          const sColor =
                            ord.stabilizationPct >= 55
                              ? 'bg-[#0ECB81]'
                              : ord.stabilizationPct >= 30
                                ? 'bg-[#F0B90B]'
                                : 'bg-[#F6465D]';
                          return (
                            <tr key={`${ord.market}-${ord.orderId}`} className="hover:bg-white/[0.02]">
                              <td className="py-3 px-4 font-mono">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold text-[#F8FAFC]">{ord.symbol}</span>
                                  <span className="text-[9px] px-1 py-0.5 rounded border border-white/[0.12] text-[#94A3B8]">
                                    {ord.market === 'FUTURES' ? 'FUT' : 'SPOT'}
                                  </span>
                                </div>
                                <div className="text-[10px] text-[#6E7785]">
                                  #{ord.orderId} · {formatUsd(ord.notionalUsdt)}
                                </div>
                              </td>
                              <td className="py-3 px-3 font-mono text-[11px]">
                                <span className={ord.side === 'BUY' ? 'text-[#0ECB81] font-semibold' : 'text-[#F6465D] font-semibold'}>
                                  {ord.side}
                                </span>
                                <div className="text-[10px] text-[#848E9C]">{ord.type}</div>
                              </td>
                              <td className="py-3 px-3 text-right font-mono tabular-nums text-[11px]">
                                <div className="text-[#EAECEF]">{formatPrice(ord.limitPrice)}</div>
                                <div className="text-[#848E9C]">{formatPrice(ord.livePrice)}</div>
                              </td>
                              <td className="py-3 px-3 text-right font-mono tabular-nums text-[11px]">
                                <div className={ord.driftPct >= (status?.config.maxOrderDriftPct ?? 1.8) ? 'text-[#F6465D] font-semibold' : 'text-[#EAECEF]'}>
                                  {ord.driftPct.toFixed(2)}%
                                </div>
                                <div className="text-[10px] text-[#6E7785]">{ord.driftAtrMultiple.toFixed(1)}x ATR</div>
                              </td>
                              <td className="py-3 px-3 text-right font-mono tabular-nums text-[11px] text-[#CBD5E1]">
                                {ord.ageMinutes >= 60
                                  ? `${(ord.ageMinutes / 60).toFixed(1)}h`
                                  : `${Math.round(ord.ageMinutes)}m`}
                              </td>
                              <td className="py-3 px-3">
                                <div className="w-20">
                                  <div className="text-[11px] font-mono tabular-nums text-[#F8FAFC] font-semibold">
                                    {ord.stabilizationPct}%
                                  </div>
                                  <div className="mt-1 h-1.5 rounded bg-white/[0.08] overflow-hidden">
                                    <div className={`h-full ${sColor}`} style={{ width: `${ord.stabilizationPct}%` }} />
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-3 font-mono text-[11px]">
                                <span
                                  className={
                                    ord.signalDirection === 'LONG'
                                      ? 'text-[#0ECB81]'
                                      : ord.signalDirection === 'SHORT'
                                        ? 'text-[#F6465D]'
                                        : 'text-[#6E7785]'
                                  }
                                >
                                  {ord.signalDirection}
                                </span>
                                <div className="text-[10px] text-[#6E7785]">{ord.signalScore}/100</div>
                              </td>
                              <td className="py-3 px-3">
                                <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-mono font-semibold whitespace-nowrap ${orderVerdictStyle(ord.verdict)}`}>
                                  {ord.verdict.replace(/_/g, ' ')}
                                </span>
                              </td>
                              <td className="py-3 px-4 max-w-xs">
                                {ord.actionTaken !== 'NONE' && (
                                  <div className="text-[10px] font-mono uppercase text-[#F0B90B] mb-0.5">
                                    {ord.actionTaken.replace(/_/g, ' ')}
                                  </div>
                                )}
                                <p className="text-[11px] text-[#94A3B8] leading-snug">{ord.reason}</p>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: DAILY AUTOMATED EXECUTION NOTES (EAT / UTC+3)              */}
      {/* ================================================================= */}
      {activeTab === 'notes' && displayNote && (
        <div className="space-y-4">
          {/* Rolling 14-Day Selector + Export Controls */}
          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-5 py-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <div className="text-[11px] font-mono uppercase tracking-wider text-[#F0B90B]">
                  Automated Daily Execution Ledger · {displayNote.timezone}
                </div>
                <h2 className="text-base font-semibold text-[#F8FAFC] mt-0.5">
                  Daily Note — {displayNote.dayKey}
                </h2>
                <p className="text-xs text-[#94A3B8] mt-0.5">{displayNote.headline}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopyMarkdown()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#080A0F] hover:bg-white/[0.06] text-xs font-medium text-[#EAECEF] cursor-pointer"
                >
                  {copiedMd ? <Check className="w-3.5 h-3.5 text-[#0ECB81]" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedMd ? 'Copied' : 'Copy .md'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      `autopilot-note-${displayNote.dayKey}.md`,
                      activeMarkdown || displayNote.headline,
                      'text/markdown;charset=utf-8'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#080A0F] hover:bg-white/[0.06] text-xs font-medium text-[#EAECEF] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#38BDF8]" />
                  .md
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      `autopilot-note-${displayNote.dayKey}.json`,
                      JSON.stringify(displayNote, null, 2),
                      'application/json;charset=utf-8'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#080A0F] hover:bg-white/[0.06] text-xs font-medium text-[#EAECEF] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#0ECB81]" />
                  .json
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#080A0F] hover:bg-white/[0.06] text-xs font-medium text-[#EAECEF] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#F0B90B]" />
                  .csv
                </button>
              </div>
            </div>

            {/* Day Chips */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/[0.06]">
              {(status?.availableDays ?? []).map((d) => {
                const isSel = d.dayKey === displayNote.dayKey;
                return (
                  <button
                    key={d.dayKey}
                    type="button"
                    onClick={() => void loadNoteForDay(d.dayKey)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                      isSel
                        ? 'border-[#F0B90B]/55 bg-[#F0B90B]/15 text-[#FEF08A]'
                        : 'border-white/[0.08] bg-[#080A0F] text-[#94A3B8] hover:text-[#EAECEF]'
                    }`}
                  >
                    <span>{d.dayKey}</span>
                    <span className="ml-1.5 opacity-70">
                      ({d.ordersExecuted}ex/{d.cancelledTotal + d.positionsClosedProtection}p)
                    </span>
                  </button>
                );
              })}
            </div>

            {/* 12-Metric Daily Summary Ledger Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1">
              {[
                { label: 'Cycles Run', value: String(displayNote.metrics.cyclesRun), tone: 'text-[#F8FAFC]' },
                { label: 'Signals Scanned', value: String(displayNote.metrics.signalsScanned), tone: 'text-[#CBD5E1]' },
                { label: 'Strong Signals', value: String(displayNote.metrics.strongSignalsFound), tone: 'text-[#38BDF8]' },
                { label: 'Auto-Executed', value: String(displayNote.metrics.ordersExecuted), tone: 'text-[#0ECB81]' },
                { label: 'Notional Deployed', value: formatUsd(displayNote.metrics.notionalDeployedUsdt), tone: 'text-[#0ECB81]' },
                { label: 'Skipped by Guard', value: String(displayNote.metrics.ordersSkipped), tone: 'text-[#94A3B8]' },
                { label: 'Cancelled Total', value: String(displayCancelledTotal), tone: 'text-[#F6465D]' },
                { label: '— Hopeless Drift', value: String(displayNote.metrics.ordersCancelledHopeless), tone: 'text-[#FDA4AF]' },
                { label: '— Trend Reversed', value: String(displayNote.metrics.ordersCancelledReversed), tone: 'text-[#FCA5A5]' },
                { label: '— Stale Unfilled', value: String(displayNote.metrics.ordersCancelledStale), tone: 'text-[#FDE68A]' },
                { label: '— Diverse / Excess', value: String(displayNote.metrics.ordersCancelledDiverse), tone: 'text-[#DDD6FE]' },
                { label: 'Pos. Closed / Risk $', value: `${displayNote.metrics.positionsClosedProtection} · ${formatUsd(displayNote.metrics.estimatedRiskProtectedUsdt)}`, tone: 'text-[#A78BFA]' },
              ].map((m) => (
                <div key={m.label} className="rounded-lg border border-white/[0.06] bg-[#080A0F] px-3 py-2">
                  <div className="text-[10px] font-mono text-[#6E7785] truncate">{m.label}</div>
                  <div className={`text-sm font-mono font-semibold tabular-nums mt-0.5 ${m.tone}`}>{m.value}</div>
                </div>
              ))}
            </div>
          </section>

          {/* Add Operator Journal Note */}
          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-5 py-3.5">
            <form onSubmit={(e) => void handleAddNote(e)} className="space-y-2">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={noteInput}
                  onChange={(e) => {
                    setNoteInput(e.target.value);
                    if (noteWarning) setNoteWarning(null);
                  }}
                  maxLength={400}
                  disabled={!isUnlocked || busyAction === 'note'}
                  placeholder={
                    isUnlocked
                      ? 'Add a brief daily shift note (e.g., "Away at work 08:00–17:00 EAT, tightened recovery cut to 38%")…'
                      : 'Unlock operator session above to append manual journal notes…'
                  }
                  className="flex-1 rounded-lg border border-white/[0.12] bg-[#06070A] px-3.5 py-2 text-xs text-[#F8FAFC] placeholder-[#6E7785] disabled:opacity-50 focus:outline-none focus:border-[#F0B90B]/60"
                />
                <button
                  type="submit"
                  disabled={!isUnlocked || busyAction === 'note' || !noteInput.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F5C93D] disabled:opacity-45 text-[#06070A] text-xs font-semibold cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {busyAction === 'note' ? 'Saving…' : 'Log Note'}
                </button>
              </div>
              {noteWarning && (
                <div className="text-[11px] text-[#F6465D] flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                  <span>{noteWarning}</span>
                </div>
              )}
            </form>
          </section>

          {/* Chronological Auto-Journal Timeline */}
          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
            <div className="px-5 py-3 border-b border-white/[0.07] bg-[#080A0F] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', 'EXECUTION', 'PROTECTION', 'SIGNALS', 'NOTES'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setNoteFilter(f)}
                    className={`px-2.5 py-1 rounded border text-[11px] font-mono transition-colors cursor-pointer ${
                      noteFilter === f
                        ? 'border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#A7F3D0]'
                        : 'border-white/[0.07] text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <span className="text-[11px] font-mono tabular-nums text-[#6E7785]">
                {noteLoading ? 'Refreshing…' : `${filteredNoteEvents.length} event(s) · Updated ${formatEatTime(displayNote.updatedAt)}`}
              </span>
            </div>

            {filteredNoteEvents.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-[#848E9C]">
                No timeline entries in this category for {displayNote.dayKey}.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.05]">
                {filteredNoteEvents.map((ev) => {
                  const badge = noteEventBadge(ev);
                  return (
                    <div key={ev.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-start gap-2.5 hover:bg-white/[0.02]">
                      <div className="flex items-center gap-2 shrink-0 sm:w-52">
                        <span className="text-[11px] font-mono tabular-nums text-[#848E9C]">{ev.timeEat}</span>
                        <span className={`px-1.5 py-0.5 rounded border text-[9px] font-mono font-semibold ${badge.style}`}>
                          {badge.label}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {ev.symbol && (
                            <span className="font-mono font-semibold text-[#F0B90B]">
                              {ev.symbol}
                              {ev.market ? ` · ${ev.market === 'FUTURES' ? 'FUT' : ev.market === 'STOCKS' ? 'STOCK' : 'SPOT'}` : ''}
                            </span>
                          )}
                          <span className="font-medium text-[#F8FAFC]">{ev.title}</span>
                        </div>
                        <p className="text-[11px] text-[#94A3B8] leading-snug">{ev.detail}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono tabular-nums">
                        {typeof ev.score === 'number' && (
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[#BAE6FD]">
                            {ev.score}/100
                          </span>
                        )}
                        {typeof ev.recoveryPct === 'number' && (
                          <span className="px-1.5 py-0.5 rounded bg-[#F6465D]/15 text-[#FDA4AF]">
                            Rec {ev.recoveryPct}%
                          </span>
                        )}
                        {typeof ev.amountUsdt === 'number' && ev.amountUsdt > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-[#0ECB81]/12 text-[#6EE7B7]">
                            {formatUsd(ev.amountUsdt)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: 24/7 MACHINE & CAPITAL PROTECTION RULES                    */}
      {/* ================================================================= */}
      {activeTab === 'settings' && draft && (
        <div className="space-y-4">
          {/* Quick Presets Bar */}
          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] px-5 py-3.5 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#F8FAFC]">Risk &amp; Automation Presets</h2>
              <p className="text-[11px] text-[#848E9C]">
                Start with Shadow Watch or Conservative Shield while testing on Binance Demo, then fine-tune individual thresholds below.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => applyPreset('active')}
                className="px-3 py-1.5 rounded-lg border border-[#0ECB81]/50 bg-[#0ECB81]/15 hover:bg-[#0ECB81]/25 text-xs font-semibold text-[#6EE7B7] cursor-pointer"
              >
                Active Daily 24/7
              </button>
              <button
                type="button"
                onClick={() => applyPreset('balanced')}
                className="px-3 py-1.5 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/10 hover:bg-[#38BDF8]/20 text-xs font-semibold text-[#BAE6FD] cursor-pointer"
              >
                Balanced Shield
              </button>
              <button
                type="button"
                onClick={() => applyPreset('conservative')}
                className="px-3 py-1.5 rounded-lg border border-white/[0.15] bg-white/[0.04] hover:bg-white/[0.09] text-xs font-semibold text-[#CBD5E1] cursor-pointer"
              >
                Strict 3/3 MTF
              </button>
              <button
                type="button"
                onClick={() => applyPreset('shadow')}
                className="px-3 py-1.5 rounded-lg border border-[#F0B90B]/40 bg-[#F0B90B]/10 hover:bg-[#F0B90B]/20 text-xs font-semibold text-[#FDE68A] cursor-pointer"
              >
                Approval Queue Only
              </button>
            </div>
          </section>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            {/* Card 1: Scheduler & Watchlist */}
            <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
                <Clock className="w-4 h-4 text-[#38BDF8]" />
                <span>1. Scheduler &amp; Watchlist</span>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-mono uppercase tracking-wider text-[#848E9C]">
                  Automated Cycle Interval
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {INTERVAL_PRESETS.map((p) => (
                    <button
                      key={p.sec}
                      type="button"
                      onClick={() => updateDraft('intervalSec', p.sec)}
                      className={`py-2 rounded-lg border text-xs font-mono cursor-pointer transition-colors ${
                        draft.intervalSec === p.sec
                          ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#E0F2FE] font-semibold'
                          : 'border-white/[0.09] bg-[#080A0F] text-[#94A3B8] hover:text-[#EAECEF]'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-mono uppercase tracking-wider text-[#848E9C]">
                  Market Scope (Spot Automation Suspended)
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['FUTURES', 'STOCKS', 'BOTH'] as AutopilotMarketScope[]).map((scope) => (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => updateDraft('marketScope', scope)}
                      className={`py-2 rounded-lg border text-xs font-mono cursor-pointer transition-colors ${
                        draft.marketScope === scope
                          ? 'border-[#0ECB81]/55 bg-[#0ECB81]/15 text-[#A7F3D0] font-semibold'
                          : 'border-white/[0.09] bg-[#080A0F] text-[#94A3B8] hover:text-[#EAECEF]'
                      }`}
                    >
                      {scope === 'BOTH' ? 'FUT + STOCKS' : scope}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-[#6E7785]">
                  Automated Spot trading is suspended — use the Spot Terminal for live &ldquo;Where to Buy &amp; Where to Sell&rdquo; indicators. Both FUTURES and US STOCKS run full bidirectional LONG &amp; SHORT 24/7 automation with leverage, SL/TP brackets &amp; capital protection.
                </p>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-[#38BDF8]/30 bg-[#07161E] px-3 py-2.5 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-[#E0F2FE]">Scan Full Binance Futures Universe</div>
                  <div className="text-[10px] text-[#94A3B8]">
                    Screens all liquid Futures USDT pairs alongside your selected US Stocks &amp; ETFs before ranking top setups.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.scanFullMarketUniverse}
                  onChange={(e) => updateDraft('scanFullMarketUniverse', e.target.checked)}
                  className="w-4 h-4 accent-[#38BDF8]"
                />
              </label>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[#848E9C]">
                  <span>Futures Watchlist (Prioritized)</span>
                  <span className="text-[#EAECEF] tabular-nums">{draft.symbols.length} / 12 max</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-1.5">
                  {WATCHLIST_UNIVERSE.map((sym) => {
                    const active = draft.symbols.includes(sym);
                    return (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => toggleWatchlistSymbol(sym)}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono text-left flex items-center justify-between cursor-pointer transition-colors ${
                          active
                            ? 'border-[#0ECB81]/45 bg-[#0ECB81]/12 text-[#D1FAE5]'
                            : 'border-white/[0.07] bg-[#080A0F] text-[#6E7785] hover:text-[#CBD5E1]'
                        }`}
                      >
                        <span>{sym.replace('USDT', '')}</span>
                        {active && <Check className="w-3 h-3 text-[#0ECB81]" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-white/[0.07]">
                <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[#F0B90B]">
                  <span>US Stocks &amp; ETFs Watchlist</span>
                  <span className="text-[#EAECEF] tabular-nums">{(draft.stockSymbols ?? []).length} / 16 max</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-1.5">
                  {STOCK_WATCHLIST_UNIVERSE.map((sym) => {
                    const active = (draft.stockSymbols ?? []).includes(sym);
                    return (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => toggleStockWatchlistSymbol(sym)}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono text-left flex items-center justify-between cursor-pointer transition-colors ${
                          active
                            ? 'border-[#F0B90B]/50 bg-[#F0B90B]/12 text-[#FDE68A]'
                            : 'border-white/[0.07] bg-[#080A0F] text-[#6E7785] hover:text-[#CBD5E1]'
                        }`}
                      >
                        <span>{sym}</span>
                        {active && <Check className="w-3 h-3 text-[#F0B90B]" />}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10px] text-[#6E7785]">
                  When &ldquo;Cancel unlisted symbols&rdquo; is active, non-scanned outside orders are auto-pruned.
                </p>
              </div>
            </section>

            {/* Card 2: Strong-Signal & Loss-Minimization Rules */}
            <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
                <TrendingUp className="w-4 h-4 text-[#0ECB81]" />
                <span>2. Strong-Signal &amp; Loss-Min Shield</span>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#080A0F] px-3 py-2.5 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-[#F8FAFC]">Auto-Execute Qualified Entries</div>
                  <div className="text-[10px] text-[#6E7785]">Max 2 distinct strong signals per cycle via dual-gate check.</div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.autoExecuteEntries}
                  onChange={(e) => updateDraft('autoExecuteEntries', e.target.checked)}
                  className="w-4 h-4 accent-[#0ECB81]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#080A0F] px-3 py-2.5 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-[#F8FAFC]">Require 3/3 MTF Alignment</div>
                  <div className="text-[10px] text-[#6E7785]">15m, 1h, and 4h EMA ribbons must all agree.</div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.requireFullMtfAlignment}
                  onChange={(e) => updateDraft('requireFullMtfAlignment', e.target.checked)}
                  className="w-4 h-4 accent-[#0ECB81]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-[#0ECB81]/25 bg-[#071812] px-3 py-2 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-[#D1FAE5]">Loss-Minimization Shield</div>
                  <div className="text-[10px] text-[#94A3B8]">Enforce tight L2 spread, S/R headroom &amp; OBV verification.</div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.lossMinimizationEnabled}
                  onChange={(e) => updateDraft('lossMinimizationEnabled', e.target.checked)}
                  className="w-4 h-4 accent-[#0ECB81]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#080A0F] px-3 py-2 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-[#F8FAFC]">Block Over-Extended Entries</div>
                  <div className="text-[10px] text-[#6E7785]">Prevent chasing stretched VWAP Z-scores / StochRSI extremes.</div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.blockOverextendedEntries}
                  onChange={(e) => updateDraft('blockOverextendedEntries', e.target.checked)}
                  className="w-4 h-4 accent-[#0ECB81]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#080A0F] px-3 py-2 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-[#F8FAFC]">Scale Position Size by Analysis</div>
                  <div className="text-[10px] text-[#6E7785]">Reduce order notional &amp; cap leverage on CAUTION setups.</div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.scaleSizeByAnalysis}
                  onChange={(e) => updateDraft('scaleSizeByAnalysis', e.target.checked)}
                  className="w-4 h-4 accent-[#0ECB81]"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <NumberField
                  label="Min Signal Score (50–96)"
                  value={draft.minSignalScore}
                  min={50}
                  max={96}
                  step={1}
                  onChange={(v) => updateDraft('minSignalScore', v)}
                />
                <NumberField
                  label="Min ADX(1h) Trend"
                  value={draft.minAdx}
                  min={8}
                  max={45}
                  step={1}
                  onChange={(v) => updateDraft('minAdx', v)}
                />
                <NumberField
                  label="Min Risk : Reward"
                  value={draft.minRiskReward}
                  min={1.1}
                  max={4.5}
                  step={0.1}
                  onChange={(v) => updateDraft('minRiskReward', v)}
                />
                <NumberField
                  label="Max L2 Spread (bps)"
                  value={draft.maxSpreadBps}
                  min={4}
                  max={40}
                  step={1}
                  onChange={(v) => updateDraft('maxSpreadBps', v)}
                />
                <NumberField
                  label="Order Size (USDT)"
                  value={draft.notionalUsdt}
                  min={10}
                  max={5000}
                  step={5}
                  onChange={(v) => updateDraft('notionalUsdt', v)}
                />
                <NumberField
                  label="Futures Leverage (x)"
                  value={draft.leverage}
                  min={1}
                  max={20}
                  step={1}
                  onChange={(v) => updateDraft('leverage', v)}
                />
                <NumberField
                  label="Max Daily Trades"
                  value={draft.maxDailyTrades}
                  min={1}
                  max={30}
                  step={1}
                  onChange={(v) => updateDraft('maxDailyTrades', v)}
                />
                <NumberField
                  label="Max Concurrent Pos."
                  value={draft.maxConcurrentPositions}
                  min={1}
                  max={16}
                  step={1}
                  onChange={(v) => updateDraft('maxConcurrentPositions', v)}
                />
                <NumberField
                  label="Max Same Direction"
                  value={draft.maxSameDirectionPositions}
                  min={1}
                  max={10}
                  step={1}
                  onChange={(v) => updateDraft('maxSameDirectionPositions', v)}
                />
              </div>
              <p className="text-[10px] leading-relaxed text-[#64748B]">
                Each market (Futures &amp; US Stocks) allows up to <strong className="text-[#CBD5E1]">{draft.maxSameDirectionPositions}</strong> open LONGs or SHORTs at once (plus +1 A+ &ge;82 score slot) so a sudden reversal doesn&apos;t hit multiple correlated trades at once. Raise this limit if you want more same-side positions active.
              </p>
            </section>

            {/* Card 3: Capital Protection Thresholds */}
            <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
                <TrendingDown className="w-4 h-4 text-[#F6465D]" />
                <span>3. Capital Protection &amp; Auto-Cancel</span>
              </div>

              <div className="space-y-1.5">
                {[
                  { key: 'protectCapitalEnabled', label: 'Enable Capital Protection Sweeper' },
                  { key: 'dryRunProtectionOnly', label: 'Dry-Run Protection Only (Flag, Don’t Cancel)' },
                  { key: 'autoCancelHopelessOrders', label: 'Cancel Hopeless / Drifted / Stale Orders' },
                  { key: 'autoCancelReversedOrders', label: 'Cancel Orders Against Reversed MTF Trend' },
                  { key: 'autoCancelDiverseOrders', label: 'Cancel Diverse / Duplicate / Excess Orders' },
                  { key: 'cancelUnlistedSymbols', label: 'Cancel Orders Outside Watchlist' },
                  { key: 'autoCloseHopelessPositions', label: 'Close Low-Recovery Adverse Positions' },
                ].map((item) => (
                  <label
                    key={item.key}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#080A0F] px-3 py-2 text-[11px] text-[#CBD5E1] cursor-pointer"
                  >
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(draft[item.key as keyof AutopilotConfig])}
                      onChange={(e) =>
                        updateDraft(item.key as keyof AutopilotConfig, e.target.checked as never)
                      }
                      className="w-3.5 h-3.5 accent-[#F6465D] shrink-0"
                    />
                  </label>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <NumberField
                  label="Max Open Orders"
                  value={draft.maxOpenOrders}
                  min={1}
                  max={20}
                  step={1}
                  onChange={(v) => updateDraft('maxOpenOrders', v)}
                />
                <NumberField
                  label="Max Order Age (min)"
                  value={draft.maxOrderAgeMinutes}
                  min={10}
                  max={720}
                  step={5}
                  onChange={(v) => updateDraft('maxOrderAgeMinutes', v)}
                />
                <NumberField
                  label="Stale Drift Limit (%)"
                  value={draft.maxOrderDriftPct}
                  min={0.4}
                  max={10}
                  step={0.1}
                  onChange={(v) => updateDraft('maxOrderDriftPct', v)}
                />
                <NumberField
                  label="Extreme Drift Cut (%)"
                  value={draft.extremeDriftPct}
                  min={1}
                  max={20}
                  step={0.1}
                  onChange={(v) => updateDraft('extremeDriftPct', v)}
                />
                <NumberField
                  label="Min Recovery Prob (%)"
                  value={draft.minRecoveryProbabilityPct}
                  min={15}
                  max={65}
                  step={1}
                  onChange={(v) => updateDraft('minRecoveryProbabilityPct', v)}
                />
                <NumberField
                  label="Max Adverse Move (%)"
                  value={draft.maxPositionLossPct}
                  min={0.8}
                  max={15}
                  step={0.1}
                  onChange={(v) => updateDraft('maxPositionLossPct', v)}
                />
                <NumberField
                  label="Hard Loss Cap ($)"
                  value={draft.maxPositionLossUsdt}
                  min={5}
                  max={2500}
                  step={5}
                  onChange={(v) => updateDraft('maxPositionLossUsdt', v)}
                />
                <NumberField
                  label="Min Loss Trigger ($)"
                  value={draft.minLossToTriggerUsdt}
                  min={0.5}
                  max={100}
                  step={0.5}
                  onChange={(v) => updateDraft('minLossToTriggerUsdt', v)}
                />
                <NumberField
                  label="Min Liq Buffer (%)"
                  value={draft.minLiquidationBufferPct}
                  min={5}
                  max={45}
                  step={1}
                  onChange={(v) => updateDraft('minLiquidationBufferPct', v)}
                />
                <NumberField
                  label="Daily Loss Stop ($)"
                  value={draft.dailyLossStopUsdt}
                  min={10}
                  max={5000}
                  step={5}
                  onChange={(v) => updateDraft('dailyLossStopUsdt', v)}
                />
              </div>
            </section>
          </div>

          {/* Save Rules Footer Bar */}
          <div className="rounded-xl border border-white/[0.09] bg-[#080A0F] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[#94A3B8]">
              {!isUnlocked ? (
                <span className="text-[#F0B90B]">Unlock your operator session above to save updated rules.</span>
              ) : draftDirty ? (
                <span className="text-[#FDE68A]">You have unsaved rule changes.</span>
              ) : (
                <span>All rules synced with server · Last saved {formatEatTime(status?.config.updatedAt, true)}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!draftDirty}
                onClick={() => {
                  if (status) {
                    setDraft({
                      ...status.config,
                      symbols: [...status.config.symbols],
                      stockSymbols: [...(status.config.stockSymbols ?? [])],
                    });
                    setDraftDirty(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.12] bg-[#0B0E13] hover:bg-white/[0.05] disabled:opacity-40 text-xs font-medium text-[#CBD5E1] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Draft
              </button>
              <button
                type="button"
                disabled={!isUnlocked || !draftDirty || busyAction === 'save'}
                onClick={() => void handleSaveConfig()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#19E093] disabled:opacity-45 text-[#04140D] text-xs font-semibold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {busyAction === 'save' ? 'Saving…' : 'Save Rules'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 6: 9-ENGINE SUB-SECOND ARCHITECTURE & SPOT ZONE MATRIX        */}
      {/* ================================================================= */}
      {activeTab === 'pipeline' && (
        <div className="space-y-5">
          {/* 01. High-Speed Sub-Second Data Collector */}
          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-white/[0.06] pb-3">
              <div>
                <h2 className="text-sm font-semibold text-[#F8FAFC]">
                  01. Sub-Second Collector &amp; Core Orchestrator
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
                  <span>
                    Status:{' '}
                    <strong className={architecture?.collector.subSecondHealthy ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}>
                      {architecture?.collector.status ?? 'CONNECTING'}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Spot Automation Suspended (Manual Zones Only)</span>
                  <span aria-hidden="true">·</span>
                  <span>P2P Format Preserved</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownloadSourceZip()}
                  disabled={zipBusy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/10 hover:bg-[#38BDF8]/20 disabled:opacity-50 text-xs font-medium text-[#BAE6FD] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {zipBusy ? 'Packing ZIP...' : 'Download Source ZIP'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleRefreshSpotEngine()}
                  disabled={spotScanning}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/[0.12] bg-[#080A0F] hover:bg-white/[0.04] disabled:opacity-50 text-xs font-medium text-[#E2E8F0] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${spotScanning ? 'animate-spin' : ''}`} />
                  {spotScanning ? 'Refreshing...' : 'Refresh Pipeline'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Read Latency</div>
                <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#F8FAFC]">
                  {architecture ? `${architecture.collector.avgReadLatencyMs} ms` : '—'}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#64748B]">
                  WS Flush {architecture?.collector.wsFlushIntervalMs ?? 250}ms
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Fresh Tick Age</div>
                <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#0ECB81]">
                  {architecture?.collector.freshTickAgeMs !== null && architecture?.collector.freshTickAgeMs !== undefined
                    ? `${architecture.collector.freshTickAgeMs} ms`
                    : '—'}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#64748B]">
                  {architecture?.collector.upstreamMessagesPerSec ?? 0} msg/s
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Binance WS Feeds</div>
                <div className="mt-1 text-xs font-semibold font-mono text-[#F8FAFC]">
                  Fut {architecture?.collector.futuresWsConnected ? 'Connected' : 'Standby'} · Spot{' '}
                  {architecture?.collector.spotWsConnected ? 'Connected' : 'Standby'}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#64748B]">
                  {architecture?.collector.trackedCryptoSymbols ?? 0} pairs live
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Ticks Processed</div>
                <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#F8FAFC]">
                  {(architecture?.collector.ticksProcessedSinceBoot ?? 0).toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#64748B]">
                  Equities {architecture?.collector.cachedEquitiesCount ?? 0} · Metrics {architecture?.collector.cachedFuturesMetricsCount ?? 0}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Confirmation Gate</div>
                <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#F8FAFC]">
                  {architecture?.engines.confirmation.totalConfirmed ?? 0} / {architecture?.engines.confirmation.totalEvaluated ?? 0}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#64748B]">
                  Blocked {architecture?.engines.confirmation.totalRejected ?? 0}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Post-Trade Shield</div>
                <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#38BDF8]">
                  {Math.round((architecture?.engines.shield.sweepIntervalMs ?? 10000) / 1000)}s + WS
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#64748B]">
                  Fast Cuts {architecture?.engines.shield.wsFastTriggersCount ?? 0} · Sweeps {architecture?.engines.shield.sweepsRunSinceBoot ?? 0}
                </div>
              </div>
            </div>
          </section>

          {/* 02. Two-Stage Market Engines (Scan First -> Pro Analysis) */}
          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
            <div className="border-b border-white/[0.06] pb-3">
              <h2 className="text-sm font-semibold text-[#F8FAFC]">
                02. Decoupled Market &amp; Desk Engines
              </h2>
              <p className="text-xs text-[#848E9C] mt-0.5">
                Futures, US Stocks, and Spot share a strict two-stage flow: fast universe scan first, followed by deep multi-timeframe technical indicator scoring. P2P preserves existing KES/M-Pesa formatting.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              {/* Futures Engine */}
              <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F8FAFC]">Futures Engine</span>
                  <span className="text-[11px] font-mono text-[#0ECB81]">
                    {architecture?.engines.futures.status ?? 'STANDBY'}
                  </span>
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Scan First &rarr; 15m/1h/4h Pro Indicators
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-xs font-mono tabular-nums">
                  <div>
                    <div className="text-[10px] text-[#64748B]">Stage 1 Screened</div>
                    <div className="text-[#E2E8F0]">
                      {architecture?.engines.futures.stage1RawPairsCount ?? 0} &rarr; {architecture?.engines.futures.stage1ShortlistedCount ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B]">Qualified / Avg</div>
                    <div className="text-[#E2E8F0]">
                      {architecture?.engines.futures.qualifiedCount ?? 0} ({architecture?.engines.futures.avgScore ?? 0})
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-[#94A3B8] truncate" title={architecture?.engines.futures.topSignalSummary ?? ''}>
                  Top: {architecture?.engines.futures.topSignalSummary ?? 'Waiting for scan'}
                </div>
              </div>

              {/* Stock Engine */}
              <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F8FAFC]">Stock Engine</span>
                  <span className="text-[11px] font-mono text-[#38BDF8]">
                    {architecture?.engines.stocks.usSessionStatus ?? 'CLOSED'}
                  </span>
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Automated LONG &amp; SHORT · Exact Futures Logic
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-xs font-mono tabular-nums">
                  <div>
                    <div className="text-[10px] text-[#64748B]">Analyzed / Qual</div>
                    <div className="text-[#E2E8F0]">
                      {architecture?.engines.stocks.stage2AnalyzedCount ?? 0} / {architecture?.engines.stocks.qualifiedCount ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B]">LONG / SHORT</div>
                    <div className="text-[#E2E8F0]">
                      {architecture?.engines.stocks.longSignalsCount ?? 0}L · {architecture?.engines.stocks.shortSignalsCount ?? 0}S
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-[#94A3B8] truncate" title={architecture?.engines.stocks.topSignalSummary ?? ''}>
                  Top: {architecture?.engines.stocks.topSignalSummary ?? 'Waiting for scan'}
                </div>
              </div>

              {/* Spot Engine */}
              <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F8FAFC]">Spot Engine</span>
                  <span className="text-[11px] font-mono text-[#F0B90B]">AUTO SUSPENDED</span>
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Pro Buy/Sell &amp; Protective Stop Indicators Only
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-xs font-mono tabular-nums">
                  <div>
                    <div className="text-[10px] text-[#64748B]">Pairs Scanned</div>
                    <div className="text-[#E2E8F0]">
                      {architecture?.engines.spot.analyzedPairsCount ?? 0} pairs
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B]">Buy / Sell Ready</div>
                    <div className="text-[#E2E8F0]">
                      {architecture?.engines.spot.buyZoneCount ?? 0} Buy · {architecture?.engines.spot.sellZoneCount ?? 0} Sell
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-[#94A3B8] truncate">
                  Best Buy Zone: {architecture?.engines.spot.topBuyPair ?? 'Refreshing zones'}
                </div>
              </div>

              {/* P2P Engine */}
              <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F8FAFC]">P2P Engine</span>
                  <span className="text-[11px] font-mono text-[#94A3B8]">FORMAT PRESERVED</span>
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  KES / M-Pesa Schemas Kept Intact For Blueprint
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-xs font-mono tabular-nums">
                  <div>
                    <div className="text-[10px] text-[#64748B]">Best Spread</div>
                    <div className="text-[#E2E8F0]">
                      {architecture?.engines.p2p.bestSpreadPct !== null && architecture?.engines.p2p.bestSpreadPct !== undefined
                        ? `${architecture.engines.p2p.bestSpreadPct}%`
                        : 'Open P2P tab'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B]">Verified / FX</div>
                    <div className="text-[#E2E8F0]">
                      {architecture?.engines.p2p.verifiedMerchantCount ?? 0} ·{' '}
                      {architecture?.engines.p2p.usdKesReference ?? '—'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onJumpToModule('p2p')}
                  className="text-[11px] font-medium text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
                >
                  Open P2P Desk
                </button>
              </div>
            </div>
          </section>

          {/* 03. Confirmation Firewall, Automated Executor & Post-Trade Shield */}
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-2.5">
                <h3 className="text-xs font-semibold text-[#F8FAFC]">03A. Confirmation Engine</h3>
                <span className="text-[11px] font-mono text-[#0ECB81]">MANDATORY GATE</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                <div>
                  <div className="text-[10px] text-[#64748B]">Confirmed</div>
                  <div className="text-sm font-semibold text-[#0ECB81]">
                    {architecture?.engines.confirmation.totalConfirmed ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748B]">Rejected</div>
                  <div className="text-sm font-semibold text-[#F6465D]">
                    {architecture?.engines.confirmation.totalRejected ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748B]">Spot Lock</div>
                  <div className="text-sm font-semibold text-[#F0B90B]">ACTIVE</div>
                </div>
              </div>
              <div className="space-y-1.5 pt-1 max-h-40 overflow-y-auto">
                {(architecture?.engines.confirmation.recentLogs ?? []).slice(0, 5).map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-2 text-[11px] border-t border-white/[0.05] pt-1.5"
                  >
                    <span className="font-mono text-[#E2E8F0] truncate">
                      {log.symbol} {log.direction} ({log.score})
                    </span>
                    <span className={`font-mono shrink-0 ${log.approved ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                      {log.code}
                    </span>
                  </div>
                ))}
                {(architecture?.engines.confirmation.recentLogs.length ?? 0) === 0 && (
                  <div className="text-xs text-[#64748B]">No candidate orders evaluated yet this session.</div>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-2.5">
                <h3 className="text-xs font-semibold text-[#F8FAFC]">03B. Automated Execution Engine</h3>
                <span className="text-[11px] font-mono text-[#38BDF8]">TICKET ONLY</span>
              </div>
              <p className="text-xs text-[#848E9C]">
                Accepts single-use Confirmation Tickets and places ISOLATED Futures brackets or Stock Book trades.
              </p>
              <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums pt-1">
                <div>
                  <div className="text-[10px] text-[#64748B]">Futures</div>
                  <div className="text-sm font-semibold text-[#F8FAFC]">
                    {architecture?.engines.executor.futuresDispatchedCount ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748B]">Stocks</div>
                  <div className="text-sm font-semibold text-[#F8FAFC]">
                    {architecture?.engines.executor.stocksDispatchedCount ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748B]">Blocked Raw</div>
                  <div className="text-sm font-semibold text-[#F0B90B]">
                    {architecture?.engines.executor.rejectedUnconfirmedCount ?? 0}
                  </div>
                </div>
              </div>
              <div className="text-[11px] font-mono text-[#94A3B8] border-t border-white/[0.06] pt-2">
                Last Dispatch: {architecture?.engines.executor.lastExecutionTarget ?? 'None since boot'}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-2.5">
                <h3 className="text-xs font-semibold text-[#F8FAFC]">03C. Post-Trade Protection Shield</h3>
                <span className="text-[11px] font-mono text-[#F6465D]">
                  {architecture?.engines.shield.status ?? 'GUARDING_24_7'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                <div>
                  <div className="text-[10px] text-[#64748B]">Cancelled</div>
                  <div className="text-sm font-semibold text-[#F8FAFC]">
                    {architecture?.engines.shield.totalOrdersCancelled ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748B]">Closed Cuts</div>
                  <div className="text-sm font-semibold text-[#F6465D]">
                    {architecture?.engines.shield.totalPositionsClosed ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748B]">SL/TP Healed</div>
                  <div className="text-sm font-semibold text-[#0ECB81]">
                    {architecture?.engines.shield.totalBracketsHealed ?? 0}
                  </div>
                </div>
              </div>
              <div className="text-xs text-[#94A3B8] border-t border-white/[0.06] pt-2 leading-relaxed">
                {architecture?.engines.shield.lastActionSummary ??
                  'Monitoring executed orders & active positions every 10s + sub-second WS ticks for opposite reversals or pre-TP divergence.'}
              </div>
            </div>
          </section>

          {/* 04. Reporter Engine — Balances & Active Trade Movements */}
          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-white/[0.06] pb-3">
              <div>
                <h2 className="text-sm font-semibold text-[#F8FAFC]">
                  04. Reporter Engine — Balances &amp; Trade Movements
                </h2>
                <p className="text-xs text-[#848E9C] mt-0.5">
                  {architecture?.report.todayLedger.headline ?? 'Aggregating account equity, active movements, and today’s execution ledger.'}
                </p>
              </div>
              <div className="text-xs font-mono tabular-nums text-[#94A3B8]">
                {architecture?.report.todayLedger.dayKey || 'Today EAT'} · Executed {architecture?.report.todayLedger.ordersExecuted ?? 0} · Risk Shielded{' '}
                {formatUsd(architecture?.report.todayLedger.estimatedRiskProtectedUsdt ?? 0)}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Total Account Equity</div>
                <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#F8FAFC]">
                  {isUnlocked && architecture?.report.balances.totalEquityUsdt !== null && architecture?.report.balances.totalEquityUsdt !== undefined
                    ? formatUsd(architecture.report.balances.totalEquityUsdt)
                    : 'Locked'}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Futures Wallet / Avail</div>
                <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#F8FAFC]">
                  {isUnlocked && architecture?.report.balances.futuresWalletUsdt !== null && architecture?.report.balances.futuresWalletUsdt !== undefined
                    ? `${formatUsd(architecture.report.balances.futuresWalletUsdt)} / ${formatUsd(architecture.report.balances.futuresAvailableUsdt ?? 0)}`
                    : 'Locked'}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Futures Open uPnL</div>
                <div
                  className={`mt-1 text-base font-semibold font-mono tabular-nums ${
                    (architecture?.report.balances.futuresUnrealizedPnlUsdt ?? 0) >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }`}
                >
                  {isUnlocked && architecture?.report.balances.futuresUnrealizedPnlUsdt !== null && architecture?.report.balances.futuresUnrealizedPnlUsdt !== undefined
                    ? formatUsd(architecture.report.balances.futuresUnrealizedPnlUsdt, true)
                    : 'Locked'}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Stock Open uPnL</div>
                <div
                  className={`mt-1 text-base font-semibold font-mono tabular-nums ${
                    (architecture?.report.balances.stockUnrealizedPnlUsdt ?? 0) >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }`}
                >
                  {isUnlocked ? formatUsd(architecture?.report.balances.stockUnrealizedPnlUsdt ?? 0, true) : 'Locked'}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Stock Realized PnL</div>
                <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#F8FAFC]">
                  {isUnlocked ? formatUsd(architecture?.report.balances.stockRealizedPnlUsdt ?? 0, true) : 'Locked'}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#080A0F] p-3">
                <div className="text-[11px] text-[#848E9C]">Spot Free USDT</div>
                <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#F8FAFC]">
                  {isUnlocked && architecture?.report.balances.spotUsdtFree !== null && architecture?.report.balances.spotUsdtFree !== undefined
                    ? formatUsd(architecture.report.balances.spotUsdtFree)
                    : 'Locked'}
                </div>
              </div>
            </div>

            {isUnlocked && (architecture?.report.activeMovements.length ?? 0) > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] text-[#848E9C]">
                      <th className="py-2 pr-3 font-medium">Instrument</th>
                      <th className="py-2 pr-3 font-medium">Side</th>
                      <th className="py-2 pr-3 font-medium text-right">Entry</th>
                      <th className="py-2 pr-3 font-medium text-right">Live Price</th>
                      <th className="py-2 pr-3 font-medium text-right">Move</th>
                      <th className="py-2 pr-3 font-medium text-right">uPnL (ROE)</th>
                      <th className="py-2 pr-3 font-medium text-right">SL / TP</th>
                      <th className="py-2 font-medium">Shield Verdict</th>
                    </tr>
                  </thead>
                  <tbody>
                    {architecture!.report.activeMovements.map((mv) => (
                      <tr key={`${mv.market}-${mv.symbol}`} className="border-b border-white/[0.05] hover:bg-white/[0.02]">
                        <td className="py-2.5 pr-3 font-semibold text-[#F8FAFC]">
                          {mv.symbol} <span className="text-[10px] font-mono text-[#64748B]">{mv.market}</span>
                        </td>
                        <td className={`py-2.5 pr-3 font-mono ${mv.side === 'LONG' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                          {mv.side}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                          ${formatPrice(mv.entryPrice)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#F8FAFC]">
                          ${formatPrice(mv.livePrice)}
                        </td>
                        <td
                          className={`py-2.5 pr-3 text-right font-mono tabular-nums ${
                            mv.priceChangeFromEntryPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                          }`}
                        >
                          {mv.priceChangeFromEntryPct >= 0 ? '+' : ''}
                          {mv.priceChangeFromEntryPct}%
                        </td>
                        <td
                          className={`py-2.5 pr-3 text-right font-mono tabular-nums ${
                            mv.unrealizedPnlUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                          }`}
                        >
                          {formatUsd(mv.unrealizedPnlUsdt, true)} ({mv.roePct >= 0 ? '+' : ''}
                          {mv.roePct}%)
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#94A3B8]">
                          {mv.stopLoss ? `$${formatPrice(mv.stopLoss)}` : '—'} /{' '}
                          {mv.takeProfit ? `$${formatPrice(mv.takeProfit)}` : '—'}
                        </td>
                        <td className="py-2.5 text-[#94A3B8] max-w-xs truncate" title={mv.statusNote}>
                          {mv.statusNote}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-xs text-[#64748B] pt-1">
                {isUnlocked
                  ? 'No active Futures or Stock positions are currently open.'
                  : 'Unlock your operator session to inspect live wallet balances and active trade movements.'}
              </div>
            )}
          </section>

          {/* 05. Spot Trading Engine — Where to Buy & Where to Sell Zones */}
          <section className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
            <div className="px-5 py-4 border-b border-white/[0.07] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#F8FAFC]">
                  05. Spot Engine — Where to Buy &amp; Where to Sell Matrix
                </h2>
                <p className="text-xs text-[#848E9C] mt-0.5">
                  Automated Spot orders remain strictly suspended. Use these live Scan-First + Pro multi-indicator support/resistance zones for manual Limit or OCO entries.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRefreshSpotEngine()}
                disabled={spotScanning}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#F0B90B]/40 bg-[#F0B90B]/10 hover:bg-[#F0B90B]/20 disabled:opacity-50 text-xs font-semibold text-[#FDE68A] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${spotScanning ? 'animate-spin' : ''}`} />
                {spotScanning ? 'Scanning Spot...' : 'Scan Spot Zones'}
              </button>
            </div>

            {spotEngine && spotEngine.plans.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-[#080A0F] text-[11px] text-[#848E9C]">
                      <th className="py-2.5 px-4 font-medium">Spot Pair</th>
                      <th className="py-2.5 pr-3 font-medium text-right">Live Price</th>
                      <th className="py-2.5 pr-3 font-medium">Action Now</th>
                      <th className="py-2.5 pr-3 font-medium text-right">Score</th>
                      <th className="py-2.5 pr-3 font-medium">Where to Buy</th>
                      <th className="py-2.5 pr-3 font-medium">Where to Sell (TP1 / TP2)</th>
                      <th className="py-2.5 pr-3 font-medium text-right">Stop Loss</th>
                      <th className="py-2.5 pr-3 font-medium">Pro Indicators</th>
                      <th className="py-2.5 px-4 font-medium text-right">Terminal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {spotEngine.plans.map((plan) => {
                      const actionTone =
                        plan.actionNow === 'BUY_ZONE'
                          ? 'text-[#0ECB81]'
                          : plan.actionNow === 'SELL_ZONE' || plan.actionNow === 'TAKE_PROFIT'
                            ? 'text-[#F0B90B]'
                            : plan.actionNow === 'HOLD_OFF'
                              ? 'text-[#F6465D]'
                              : 'text-[#CBD5E1]';
                      return (
                        <tr key={plan.symbol} className="border-b border-white/[0.05] hover:bg-white/[0.02]">
                          <td className="py-2.5 px-4 font-semibold text-[#F8FAFC] whitespace-nowrap">
                            {plan.symbol}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#F8FAFC]">
                            ${formatPrice(plan.price)}
                          </td>
                          <td className={`py-2.5 pr-3 font-medium ${actionTone}`}>
                            {plan.actionLabel}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#E2E8F0]">
                            {plan.score}/100 ({plan.grade})
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums text-[#6EE7B7]">
                            ${formatPrice(plan.buyZoneLow)} – ${formatPrice(plan.buyZoneHigh)}
                            <span className="block text-[10px] text-[#64748B]">
                              Ideal ${formatPrice(plan.idealBuyPrice)}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums text-[#FDE68A]">
                            ${formatPrice(plan.sellTarget1)} / ${formatPrice(plan.sellTarget2)}
                            <span className="block text-[10px] text-[#64748B]">
                              R:R {plan.riskReward}:1
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#FDA4AF]">
                            ${formatPrice(plan.stopLoss)}
                          </td>
                          <td className="py-2.5 pr-3 text-[11px] font-mono text-[#94A3B8]">
                            {plan.indicatorsSummary}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => onJumpToModule('spot', plan.symbol)}
                              className="text-xs font-medium text-[#38BDF8] hover:text-[#7DD3FC] whitespace-nowrap cursor-pointer"
                            >
                              Spot Chart
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-6 text-xs text-[#848E9C]">
                Spot Engine is completing its initial Stage-1/Stage-2 zone scan. Click Scan Spot Zones above to refresh immediately.
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

interface NumberFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}

const NumberField: React.FC<NumberFieldProps> = ({ label, value, min, max, step, onChange }) => (
  <label className="block space-y-1">
    <span className="block text-[10px] font-mono text-[#848E9C] truncate" title={label}>
      {label}
    </span>
    <input
      type="number"
      value={Number.isFinite(value) ? value : min}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        const parsed = Number(e.target.value);
        if (Number.isFinite(parsed)) {
          onChange(Math.min(max, Math.max(min, parsed)));
        }
      }}
      className="w-full rounded-lg border border-white/[0.11] bg-[#06070A] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#F8FAFC] focus:outline-none focus:border-[#0ECB81]/60"
    />
  </label>
);
