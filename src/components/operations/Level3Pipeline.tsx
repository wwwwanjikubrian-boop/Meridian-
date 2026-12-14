import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileCheck2,
  KeyRound,
  Link2,
  Lock,
  OctagonAlert,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  Unlock,
  X,
  XCircle,
} from 'lucide-react';
import { AISignal, ModuleId } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import {
  AuditLogEntry,
  BinanceAccountSnapshot,
  BinanceAccountTradeItem,
  BinanceMarket,
  BinanceStatusResponse,
  DualGateValidationResult,
  ExecutionOrderRequest,
  MarginMode,
  OrderSide,
  OrderType,
  QuotaStats,
  ServerRiskPolicy,
  binanceApi,
  getOperatorToken,
  setOperatorToken,
} from '../../services/binanceClient';
import { captureError } from '../../utils/errorCollector';
import {
  downloadCsv,
  formatDateTime,
  formatMoney,
  formatPrice,
  formatTimeShort,
  formatTimeWithSeconds,
  getLocalTimeZoneInfo,
  safeIsoDate,
} from '../../utils/format';

export type Level3Stage = 'exchange' | 'risk' | 'approval' | 'audit';

interface Level3PipelineProps {
  store: TradingStore;
  activeStage: Level3Stage;
  onStageChange: (stage: Level3Stage) => void;
  queuedSignals: AISignal[];
  onToggleQueueSignal: (sigId: string) => void;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
  onGoToLevel1Scanner: () => void;
  onGoToLevel2Orders: () => void;
}

interface StagedCustomOrder {
  id: string;
  createdAt: number;
  label: string;
  order: ExecutionOrderRequest;
}

interface UnifiedApprovalItem {
  id: string;
  kind: 'SIGNAL' | 'CUSTOM';
  label: string;
  subtitle: string;
  signalId?: string;
  order: ExecutionOrderRequest;
  isBinanceEligible: boolean;
  ineligibleReason?: string;
}

const STAGED_STORAGE_KEY = 'tup_ops_level3_staged_v1';
const AUTO_POLL_INTERVAL_SEC = 15;
const ALL_BINANCE_SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'ADAUSDT',
  'DOGEUSDT',
  'SUIUSDT',
  'NEARUSDT',
  'DOTUSDT',
  'ARBUSDT',
  'ATOMUSDT',
  'OPUSDT',
  'POLUSDT',
];

function loadStagedOrders(): StagedCustomOrder[] {
  try {
    const raw = localStorage.getItem(STAGED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is StagedCustomOrder =>
          x &&
          typeof x.id === 'string' &&
          typeof x.label === 'string' &&
          x.order &&
          typeof x.order.symbol === 'string' &&
          Number.isFinite(Number(x.order.notionalUsdt))
      )
      .slice(0, 30);
  } catch {
    return [];
  }
}

export const Level3Pipeline: React.FC<Level3PipelineProps> = ({
  store,
  activeStage,
  onStageChange,
  queuedSignals,
  onToggleQueueSignal,
  onJumpToModule,
  onGoToLevel1Scanner,
  onGoToLevel2Orders,
}) => {
  const { cryptos, cryptoMap, metrics, riskSettings, displayCurrency, hideBalances } = store;

  // Backend status & operator session (Bearer token kept strictly in JS memory)
  const [status, setStatus] = useState<BinanceStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [authenticated, setAuthenticated] = useState<boolean>(() => Boolean(getOperatorToken()));

  // Passcode inline form
  const [passcodeInput, setPasscodeInput] = useState('');
  const [passcodeConfirm, setPasscodeConfirm] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Banner feedback
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // Authenticated server resources
  const [policy, setPolicy] = useState<ServerRiskPolicy | null>(null);
  const [policyDraft, setPolicyDraft] = useState<ServerRiskPolicy | null>(null);
  const [policySaving, setPolicySaving] = useState(false);
  const [quotas, setQuotas] = useState<QuotaStats>({
    dailyNotionalUsedUsdt: 0,
    ordersLastHour: 0,
    cooldownRemainingSec: 0,
    lastExecutionAt: null,
  });
  const [account, setAccount] = useState<BinanceAccountSnapshot | null>(null);
  const [accountLoading, setAccountLoading] = useState(false);
  const [recentTrades, setRecentTrades] = useState<BinanceAccountTradeItem[]>([]);
  const [autoSyncDashboard, setAutoSyncDashboard] = useState<boolean>(true);
  const [liveAccountPolling, setLiveAccountPolling] = useState<boolean>(true);
  const [egressIp, setEgressIp] = useState<string | null>(null);
  const [egressIpLoading, setEgressIpLoading] = useState(false);
  const [confirmCloseSymbol, setConfirmCloseSymbol] = useState<string | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const tzInfo = useMemo(() => getLocalTimeZoneInfo(), []);

  // Two-click confirmations (no window.confirm)
  const [confirmCancelKey, setConfirmCancelKey] = useState<string | null>(null);
  const [confirmKillCancelAll, setConfirmKillCancelAll] = useState(false);
  const [confirmArmAuto, setConfirmArmAuto] = useState(false);
  const [confirmSwitchLive, setConfirmSwitchLive] = useState(false);

  // Staged orders & per-item sizing/validation maps
  const [stagedOrders, setStagedOrders] = useState<StagedCustomOrder[]>(loadStagedOrders);
  const [defaultNotionalUsdt, setDefaultNotionalUsdt] = useState<number>(150);
  const [notionalOverrides, setNotionalOverrides] = useState<Record<string, number>>({});
  const [validations, setValidations] = useState<Record<string, DualGateValidationResult>>({});
  const [expandedGates, setExpandedGates] = useState<Record<string, boolean>>({});
  const [busyItemIds, setBusyItemIds] = useState<Record<string, 'validating' | 'executing'>>({});
  const [batchValidating, setBatchValidating] = useState(false);
  const [dispatchedIds, setDispatchedIds] = useState<Record<string, { orderId?: string; testOnly: boolean; at: number }>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Custom order composer
  const [showComposer, setShowComposer] = useState(false);
  const [draftMarket, setDraftMarket] = useState<BinanceMarket>('SPOT');
  const [draftSymbol, setDraftSymbol] = useState('BTCUSDT');
  const [draftSide, setDraftSide] = useState<OrderSide>('BUY');
  const [draftOrderType, setDraftOrderType] = useState<OrderType>('MARKET');
  const [draftNotional, setDraftNotional] = useState('150');
  const [draftLimitPrice, setDraftLimitPrice] = useState('');
  const [draftLeverage, setDraftLeverage] = useState('5');
  const [draftMarginMode, setDraftMarginMode] = useState<MarginMode>('ISOLATED');
  const [draftSl, setDraftSl] = useState('');
  const [draftTp, setDraftTp] = useState('');
  const [draftLabel, setDraftLabel] = useState('');

  // Auto-execution engine loop state
  const [autoCountdown, setAutoCountdown] = useState(AUTO_POLL_INTERVAL_SEC);
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoIncludeAllHighConf, setAutoIncludeAllHighConf] = useState(false);
  const autoBusyRef = useRef(false);
  const dispatchedIdsRef = useRef<Set<string>>(new Set());

  // Audit filters
  const [auditFilter, setAuditFilter] = useState<'ALL' | 'LIVE' | 'AUTO' | 'TEST_OK' | 'BLOCKED' | 'ERROR' | 'OTHER'>('ALL');
  const [auditSearch, setAuditSearch] = useState('');
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STAGED_STORAGE_KEY, JSON.stringify(stagedOrders));
    } catch {
      // ignore storage quota errors
    }
  }, [stagedOrders]);

  // 1s clock for approval token TTLs & cooldown counter
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const flashNotice = useCallback((tone: 'ok' | 'warn' | 'err', text: string) => {
    setNotice({ tone, text });
  }, []);

  const refreshStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    const res = await binanceApi.getStatus();
    if (res.ok) {
      setStatus(res.data);
      setAuthenticated(res.data.authenticated);
      setQuotas(res.data.quotas);
    } else {
      setStatusError(res.error);
    }
    setStatusLoading(false);
  }, []);

  const refreshProtectedData = useCallback(async (includeAccount = false) => {
    if (!getOperatorToken()) return;
    const [polRes, audRes] = await Promise.all([binanceApi.getRiskPolicy(), binanceApi.getAudit()]);
    if (polRes.ok) {
      setPolicy(polRes.data.policy);
      setPolicyDraft((prev) => (prev ? prev : polRes.data.policy));
      setQuotas(polRes.data.quotas);
    } else if (polRes.status === 401) {
      setAuthenticated(false);
      return;
    }
    if (audRes.ok) {
      setAuditEntries(audRes.data.entries);
      setQuotas(audRes.data.quotas);
    }
    if (includeAccount) {
      setAccountLoading(true);
      const acctRes = await binanceApi.getAccount();
      if (acctRes.ok) {
        setAccount(acctRes.data);
        const activeSyms = Array.from(
          new Set([
            ...acctRes.data.spotBalances
              .filter((b) => b.asset !== 'USDT' && b.asset !== 'USDC' && b.asset !== 'FDUSD')
              .map((b) => `${b.asset}USDT`),
            ...acctRes.data.futuresPositions.map((p) => p.symbol),
            'BTCUSDT',
            'ETHUSDT',
            'SOLUSDT',
            'BNBUSDT',
          ])
        ).slice(0, 8);
        const trRes = await binanceApi.getTrades(activeSyms);
        const loadedTrades = trRes.ok ? trRes.data.trades : [];
        if (trRes.ok) {
          setRecentTrades(loadedTrades);
        }
        if (autoSyncDashboard && (acctRes.data.spotReachable || acctRes.data.futuresReachable)) {
          store.applyBinanceAccountSync(acctRes.data, loadedTrades.length > 0 ? loadedTrades : undefined, true);
        }
      } else if (acctRes.status === 401) {
        setAuthenticated(false);
      }
      setAccountLoading(false);
    }
  }, [autoSyncDashboard, store.applyBinanceAccountSync]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (authenticated) {
      void refreshProtectedData(true);
    }
  }, [authenticated, refreshProtectedData]);

  // Periodic 12s live Binance account & fills sync while unlocked and tab is visible
  useEffect(() => {
    if (!authenticated || !liveAccountPolling) return;
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshProtectedData(true);
    }, 12_000);
    return () => window.clearInterval(id);
  }, [authenticated, liveAccountPolling, refreshProtectedData]);

  const handleCloseLivePosition = async (symbol: string) => {
    if (confirmCloseSymbol !== symbol) {
      setConfirmCloseSymbol(symbol);
      return;
    }
    setConfirmCloseSymbol(null);
    const res = await binanceApi.closePosition(symbol);
    if (!res.ok) {
      flashNotice('err', res.error);
      return;
    }
    flashNotice(
      'ok',
      res.data.testOnly
        ? `Dry-run reduceOnly close verified for ${symbol} (switch to Live Fill in 3.2 to execute on Binance).`
        : `Closed live Binance Futures position on ${symbol}.`
    );
    await refreshProtectedData(true);
  };

  const handleFetchEgressIp = async () => {
    setEgressIpLoading(true);
    const res = await binanceApi.getEgressIp();
    setEgressIpLoading(false);
    if (res.ok) {
      setEgressIp(res.data.ip);
      flashNotice('ok', `Current server outbound IP: ${res.data.ip}`);
    } else {
      flashNotice('err', res.error);
    }
  };

  // Pre-fill sensible SL/TP when composer symbol or side changes
  const composerRefPrice = cryptoMap.get(draftSymbol)?.price ?? 0;
  const applyQuickComposerStops = () => {
    if (!composerRefPrice) return;
    const dec = cryptoMap.get(draftSymbol)?.decimals ?? 2;
    const sl = draftSide === 'BUY' ? composerRefPrice * 0.975 : composerRefPrice * 1.025;
    const tp = draftSide === 'BUY' ? composerRefPrice * 1.05 : composerRefPrice * 0.95;
    setDraftSl(sl.toFixed(dec));
    setDraftTp(tp.toFixed(dec));
  };

  // Operator Auth handlers
  const handleClaimOrLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const mode = status?.authMode ?? 'unclaimed';
    if (!passcodeInput.trim()) {
      setAuthError('Enter an operator passcode.');
      return;
    }
    if (mode === 'unclaimed') {
      if (passcodeInput.trim().length < 8) {
        setAuthError('Use at least 8 characters for the operator passcode.');
        return;
      }
      if (passcodeInput !== passcodeConfirm) {
        setAuthError('Passcodes do not match.');
        return;
      }
    }
    setAuthBusy(true);
    const res =
      mode === 'unclaimed'
        ? await binanceApi.setupPasscode(passcodeInput)
        : await binanceApi.login(passcodeInput);
    setAuthBusy(false);

    if (!res.ok) {
      setAuthError(res.error);
      return;
    }
    setOperatorToken(res.data.token);
    setPasscodeInput('');
    setPasscodeConfirm('');
    setAuthenticated(true);
    flashNotice(
      'ok',
      mode === 'unclaimed'
        ? 'Operator passcode set and session unlocked in memory.'
        : 'Operator session unlocked. Protected Binance controls are active.'
    );
    await refreshStatus();
    await refreshProtectedData(true);
  };

  const handleLogout = async () => {
    await binanceApi.logout();
    setAuthenticated(false);
    setAccount(null);
    setPolicy(null);
    setPolicyDraft(null);
    setValidations({});
    flashNotice('warn', 'Operator session locked.');
    await refreshStatus();
  };

  // Save Risk Policy
  const handleSavePolicy = async (overridePatch?: Partial<ServerRiskPolicy>, quiet = false) => {
    const payload = overridePatch ?? policyDraft;
    if (!payload) return;
    setPolicySaving(true);
    const res = await binanceApi.updateRiskPolicy(payload);
    setPolicySaving(false);
    if (!res.ok) {
      flashNotice('err', res.error);
      if (res.status === 401) setAuthenticated(false);
      return false;
    }
    setPolicy(res.data.policy);
    setPolicyDraft(res.data.policy);
    setQuotas(res.data.quotas);
    setStatus((prev) =>
      prev
        ? {
            ...prev,
            killSwitchActive: res.data.policy.killSwitchActive,
            autoExecEnabled: res.data.policy.autoExecEnabled,
            orderExecutionMode: res.data.policy.orderExecutionMode,
            quotas: res.data.quotas,
          }
        : prev
    );
    // Clear existing cached approval tokens if risk policy tightened
    setValidations({});
    if (!quiet) {
      flashNotice('ok', 'Server-side risk control policy saved.');
    }
    const audRes = await binanceApi.getAudit();
    if (audRes.ok) setAuditEntries(audRes.data.entries);
    return true;
  };

  const handleToggleKillSwitch = async (active: boolean, cancelAllOpen = false) => {
    setPolicySaving(true);
    const res = await binanceApi.setKillSwitch(active, cancelAllOpen);
    setPolicySaving(false);
    setConfirmKillCancelAll(false);
    setConfirmArmAuto(false);
    if (!res.ok) {
      flashNotice('err', res.error);
      return;
    }
    setPolicy(res.data.policy);
    setPolicyDraft(res.data.policy);
    setQuotas(res.data.quotas);
    setValidations({});
    setStatus((prev) =>
      prev
        ? {
            ...prev,
            killSwitchActive: res.data.policy.killSwitchActive,
            autoExecEnabled: res.data.policy.autoExecEnabled,
          }
        : prev
    );
    flashNotice(
      active ? 'err' : 'ok',
      active
        ? `Kill switch engaged. Automated execution halted.${cancelAllOpen ? ` Cancelled ${res.data.cancelledCount} open Binance order(s).` : ''}`
        : 'Kill switch disarmed. Re-validate before executing orders.'
    );
    await refreshProtectedData(cancelAllOpen);
  };

  const handleCancelOpenOrder = async (market: BinanceMarket, symbol: string, orderId: string) => {
    const key = `${market}:${orderId}`;
    if (confirmCancelKey !== key) {
      setConfirmCancelKey(key);
      return;
    }
    setConfirmCancelKey(null);
    const res = await binanceApi.cancelOrder(market, symbol, orderId);
    if (!res.ok) {
      flashNotice('err', res.error);
      return;
    }
    flashNotice('ok', `Cancelled ${market} order #${orderId} on ${symbol}.`);
    await refreshProtectedData(true);
  };

  // Build unified queue from Level 1/2 promoted signals + custom staged orders
  const unifiedQueue = useMemo<UnifiedApprovalItem[]>(() => {
    const items: UnifiedApprovalItem[] = [];

    for (const custom of stagedOrders) {
      const ovNotional = notionalOverrides[custom.id];
      items.push({
        id: custom.id,
        kind: 'CUSTOM',
        label: custom.label || `${custom.order.symbol} Manual Ticket`,
        subtitle: `Staged ${formatTimeShort(custom.createdAt)} · ${custom.order.orderType}`,
        order: {
          ...custom.order,
          notionalUsdt: ovNotional !== undefined ? ovNotional : custom.order.notionalUsdt,
          clientDailyRealizedPnlUsdt: metrics.realizedPnlToday,
        },
        isBinanceEligible: true,
      });
    }

    const baseSignals = autoIncludeAllHighConf
      ? Array.from(
          new Map(
            [...queuedSignals, ...store.aiSignals.filter((s) => s.confidence >= (policy?.minConfidencePct ?? 68))].map(
              (s) => [s.id, s]
            )
          ).values()
        )
      : queuedSignals;

    for (const sig of baseSignals) {
      const itemId = `sig:${sig.id}`;
      const isCryptoBinance = (sig.market === 'FUTURES' || sig.market === 'SPOT') && cryptoMap.has(sig.symbol);
      const binanceMarket: BinanceMarket = sig.market === 'FUTURES' ? 'FUTURES' : 'SPOT';
      const side: OrderSide = sig.direction === 'SHORT' ? 'SELL' : 'BUY';
      const pair = cryptoMap.get(sig.symbol);
      const notional = notionalOverrides[itemId] ?? defaultNotionalUsdt;
      const lev = binanceMarket === 'FUTURES' ? Math.min(policy?.maxLeverage ?? 10, sig.suggestedLeverage ?? 5) : 1;

      items.push({
        id: itemId,
        kind: 'SIGNAL',
        signalId: sig.id,
        label: `${sig.symbol} · ${sig.pattern}`,
        subtitle: `${sig.timeframe} · Conf ${sig.confidence.toFixed(0)}% · ${sig.riskReward.toFixed(2)}R · ${sig.emaTrend}`,
        isBinanceEligible: isCryptoBinance,
        ineligibleReason:
          sig.market === 'STOCKS'
            ? 'US Equity/ETF — route in Stock Trading desk (not Binance crypto)'
            : sig.market === 'P2P'
              ? 'P2P Escrow — settle via Level 2 P2P Orders'
              : !pair
                ? 'Pair not mapped to a Binance USDT ticker'
                : undefined,
        order: {
          symbol: pair?.binanceSymbol ?? sig.symbol,
          market: binanceMarket,
          side,
          orderType: 'MARKET',
          notionalUsdt: notional,
          leverage: lev,
          marginMode: 'ISOLATED',
          stopLoss: Number(sig.stopLoss.toFixed(sig.decimals)),
          takeProfit: Number(sig.targetPrice.toFixed(sig.decimals)),
          confidence: sig.confidence,
          riskReward: sig.riskReward,
          sourceSignalId: sig.id,
          sourceLabel: `L1 ${sig.pattern} (${sig.timeframe})`,
          clientDailyRealizedPnlUsdt: metrics.realizedPnlToday,
        },
      });
    }

    return items;
  }, [
    stagedOrders,
    queuedSignals,
    autoIncludeAllHighConf,
    store.aiSignals,
    cryptoMap,
    notionalOverrides,
    defaultNotionalUsdt,
    policy?.maxLeverage,
    policy?.minConfidencePct,
    metrics.realizedPnlToday,
  ]);

  const eligibleQueue = useMemo(() => unifiedQueue.filter((i) => i.isBinanceEligible), [unifiedQueue]);
  const nonBinanceQueue = useMemo(() => unifiedQueue.filter((i) => !i.isBinanceEligible), [unifiedQueue]);

  // Stage custom order ticket
  const handleAddCustomOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const notional = Number(draftNotional);
    if (!Number.isFinite(notional) || notional < 5) {
      flashNotice('err', 'Order notional must be at least $5 USDT.');
      return;
    }
    const limitPrice = draftOrderType === 'LIMIT' ? Number(draftLimitPrice) : undefined;
    if (draftOrderType === 'LIMIT' && (!limitPrice || !Number.isFinite(limitPrice) || limitPrice <= 0)) {
      flashNotice('err', 'Enter a valid positive Limit price.');
      return;
    }
    const sl = draftSl.trim() ? Number(draftSl) : undefined;
    const tp = draftTp.trim() ? Number(draftTp) : undefined;
    const lev = draftMarket === 'FUTURES' ? Math.max(1, Math.min(125, Math.round(Number(draftLeverage) || 5))) : 1;

    const id = `custom:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const newItem: StagedCustomOrder = {
      id,
      createdAt: Date.now(),
      label: draftLabel.trim() || `${draftSymbol} ${draftMarket} ${draftSide}`,
      order: {
        symbol: draftSymbol,
        market: draftMarket,
        side: draftSide,
        orderType: draftOrderType,
        notionalUsdt: Math.round(notional * 100) / 100,
        limitPrice,
        leverage: lev,
        marginMode: draftMarginMode,
        stopLoss: sl && Number.isFinite(sl) && sl > 0 ? sl : undefined,
        takeProfit: tp && Number.isFinite(tp) && tp > 0 ? tp : undefined,
        sourceLabel: draftLabel.trim() || 'L3 Manual Ticket',
      },
    };
    setStagedOrders((prev) => [newItem, ...prev].slice(0, 30));
    setShowComposer(false);
    setDraftLabel('');
    flashNotice('ok', `Staged ${draftMarket} ${draftSide} ${draftSymbol} ($${notional.toFixed(2)}) in Approval Queue.`);
  };

  const handleRemoveItem = (item: UnifiedApprovalItem) => {
    if (item.kind === 'CUSTOM') {
      setStagedOrders((prev) => prev.filter((x) => x.id !== item.id));
    } else if (item.signalId) {
      onToggleQueueSignal(item.signalId);
    }
    setValidations((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
  };

  const handleValidateItem = useCallback(
    async (item: UnifiedApprovalItem): Promise<DualGateValidationResult | null> => {
      if (!authenticated) {
        flashNotice('warn', 'Unlock the Operator Gate in Stage 3.1 (or inline bar above) before validating orders.');
        return null;
      }
      setBusyItemIds((prev) => ({ ...prev, [item.id]: 'validating' }));
      const res = await binanceApi.validateOrder(item.order, false);
      setBusyItemIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      if (!res.ok) {
        flashNotice('err', res.error);
        if (res.status === 401) setAuthenticated(false);
        return null;
      }
      setValidations((prev) => ({ ...prev, [item.id]: res.data }));
      setExpandedGates((prev) => ({ ...prev, [item.id]: true }));
      const audRes = await binanceApi.getAudit();
      if (audRes.ok) {
        setAuditEntries(audRes.data.entries);
        setQuotas(audRes.data.quotas);
      }
      return res.data;
    },
    [authenticated, flashNotice]
  );

  const handleValidateAll = async () => {
    if (!authenticated) {
      flashNotice('warn', 'Unlock the Operator Gate before validating queued orders.');
      return;
    }
    if (eligibleQueue.length === 0) return;
    setBatchValidating(true);
    let passed = 0;
    for (const item of eligibleQueue) {
      const res = await handleValidateItem(item);
      if (res?.approved) passed += 1;
    }
    setBatchValidating(false);
    flashNotice(
      passed > 0 ? 'ok' : 'warn',
      `Dual-gate validation finished: ${passed} / ${eligibleQueue.length} order(s) approved for Binance dispatch.`
    );
  };

  const handleExecuteItem = useCallback(
    async (item: UnifiedApprovalItem, automated = false): Promise<boolean> => {
      if (!getOperatorToken()) return false;
      const existingVal = validations[item.id];
      const validToken =
        !automated && existingVal?.approved && existingVal.approvalId && (existingVal.expiresAt ?? 0) > Date.now()
          ? existingVal.approvalId
          : undefined;

      setBusyItemIds((prev) => ({ ...prev, [item.id]: 'executing' }));
      const res = await binanceApi.executeOrder({
        order: item.order,
        approvalId: validToken,
        automated,
      });
      setBusyItemIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });

      if (!res.ok) {
        const rawVal = res.raw?.validation as DualGateValidationResult | undefined;
        if (rawVal) {
          setValidations((prev) => ({ ...prev, [item.id]: rawVal }));
          setExpandedGates((prev) => ({ ...prev, [item.id]: true }));
        }
        if (!automated) {
          flashNotice('err', res.error);
        }
        const audRes = await binanceApi.getAudit();
        if (audRes.ok) {
          setAuditEntries(audRes.data.entries);
          setQuotas(audRes.data.quotas);
        }
        return false;
      }

      dispatchedIdsRef.current.add(item.id);
      setDispatchedIds((prev) => ({
        ...prev,
        [item.id]: { orderId: res.data.orderId, testOnly: res.data.testOnly, at: Date.now() },
      }));
      setValidations((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setQuotas(res.data.quotas);
      setAuditEntries((prev) => [res.data.entry, ...prev].slice(0, 250));
      flashNotice(
        'ok',
        res.data.testOnly
          ? `Test-Order verified on Binance (${item.order.symbol} ${item.order.side} ${res.data.executedQty}) — no live fill placed.`
          : `${automated ? 'Auto-executed' : 'Executed'} on Binance: ${item.order.market} ${item.order.side} ${res.data.executedQty} ${item.order.symbol} @ $${res.data.avgPrice.toFixed(4)}${res.data.orderId ? ` (#${res.data.orderId})` : ''}`
      );
      return true;
    },
    [validations, flashNotice]
  );

  // Automated direct-to-Binance execution cycle
  const runAutoCycle = useCallback(async () => {
    if (autoBusyRef.current) return;
    if (!authenticated || !policy?.autoExecEnabled || policy.killSwitchActive) return;
    if (!status?.keysConfigured) return;

    const candidates = eligibleQueue.filter((item) => !dispatchedIdsRef.current.has(item.id));
    if (candidates.length === 0) return;

    autoBusyRef.current = true;
    setAutoRunning(true);
    try {
      // Execute at most 1 eligible setup per cycle so server cooldown & risk caps are respected deterministically
      for (const candidate of candidates) {
        const ok = await handleExecuteItem(candidate, true);
        if (ok) {
          break;
        }
      }
    } catch (err) {
      captureError({
        error: err,
        source: 'action',
        severity: 'error',
        module: 'level3-auto-exec',
        message: 'Unexpected error in Level 3 automated Binance execution cycle.',
      });
    } finally {
      autoBusyRef.current = false;
      setAutoRunning(false);
    }
  }, [authenticated, policy?.autoExecEnabled, policy?.killSwitchActive, status?.keysConfigured, eligibleQueue, handleExecuteItem]);

  useEffect(() => {
    if (!authenticated || !policy?.autoExecEnabled || policy.killSwitchActive || !status?.keysConfigured) {
      setAutoCountdown(AUTO_POLL_INTERVAL_SEC);
      return;
    }
    const timer = window.setInterval(() => {
      setAutoCountdown((prev) => {
        if (prev <= 1) {
          void runAutoCycle();
          return AUTO_POLL_INTERVAL_SEC;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [authenticated, policy?.autoExecEnabled, policy?.killSwitchActive, status?.keysConfigured, runAutoCycle]);

  // Derived metrics
  const activeApprovedCount = useMemo(() => {
    return eligibleQueue.filter((item) => {
      const v = validations[item.id];
      return v?.approved && (v.expiresAt ?? 0) > nowMs;
    }).length;
  }, [eligibleQueue, validations, nowMs]);

  const auditStats = useMemo(() => {
    let live = 0;
    let auto = 0;
    let testOk = 0;
    let blocked = 0;
    let errors = 0;
    for (const e of auditEntries) {
      if (e.action === 'EXECUTE_LIVE') live += 1;
      if (e.action === 'EXECUTE_AUTO') {
        live += 1;
        auto += 1;
      }
      if (e.action === 'EXECUTE_TEST') testOk += 1;
      if (e.status === 'BLOCKED') blocked += 1;
      if (e.status === 'ERROR') errors += 1;
    }
    return { total: auditEntries.length, live, auto, testOk, blocked, errors };
  }, [auditEntries]);

  const filteredAudit = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditEntries.filter((e) => {
      if (auditFilter === 'LIVE' && e.action !== 'EXECUTE_LIVE' && e.action !== 'EXECUTE_AUTO') return false;
      if (auditFilter === 'AUTO' && !e.automated) return false;
      if (auditFilter === 'TEST_OK' && e.status !== 'TEST_OK') return false;
      if (auditFilter === 'BLOCKED' && e.status !== 'BLOCKED') return false;
      if (auditFilter === 'ERROR' && e.status !== 'ERROR') return false;
      if (
        auditFilter === 'OTHER' &&
        e.action !== 'CANCEL_ORDER' &&
        e.action !== 'KILL_SWITCH' &&
        e.action !== 'POLICY_UPDATE'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        e.id.toLowerCase().includes(q) ||
        (e.symbol ?? '').toLowerCase().includes(q) ||
        (e.binanceOrderId ?? '').toLowerCase().includes(q) ||
        (e.clientOrderId ?? '').toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q)
      );
    });
  }, [auditEntries, auditFilter, auditSearch]);

  const handleExportAuditCsv = () => {
    const headers = [
      'id',
      'timestamp_iso',
      'env',
      'action',
      'status',
      'automated',
      'market',
      'symbol',
      'side',
      'orderType',
      'notionalUsdt',
      'quantity',
      'avgPrice',
      'leverage',
      'binanceOrderId',
      'clientOrderId',
      'summary',
    ];
    const rows = filteredAudit.map((e) => [
      e.id,
      safeIsoDate(e.timestamp),
      e.env,
      e.action,
      e.status,
      e.automated ? 'YES' : 'NO',
      e.market ?? '',
      e.symbol ?? '',
      e.side ?? '',
      e.orderType ?? '',
      e.notionalUsdt ?? '',
      e.quantity ?? '',
      e.avgPrice ?? '',
      e.leverage ?? '',
      e.binanceOrderId ?? '',
      e.clientOrderId ?? '',
      e.summary,
    ]);
    downloadCsv(`binance-level3-audit-${safeIsoDate(Date.now()).slice(0, 10)}.csv`, headers, rows);
  };

  const activeEnv = status?.env ?? 'testnet';
  const keysReady = Boolean(status?.keysConfigured);
  const killActive = Boolean(policy?.killSwitchActive ?? status?.killSwitchActive);
  const autoArmed = Boolean(policy?.autoExecEnabled ?? status?.autoExecEnabled);
  const execMode = policy?.orderExecutionMode ?? status?.orderExecutionMode ?? 'TEST_ENDPOINT';
  const dailyPct = policy && policy.maxDailyNotionalUsdt > 0
    ? Math.min(100, (quotas.dailyNotionalUsedUsdt / policy.maxDailyNotionalUsdt) * 100)
    : 0;
  const hourlyPct = policy && policy.maxOrdersPerHour > 0
    ? Math.min(100, (quotas.ordersLastHour / policy.maxOrdersPerHour) * 100)
    : 0;
  const liveCooldownSec =
    quotas.lastExecutionAt && policy
      ? Math.max(0, Math.ceil((quotas.lastExecutionAt + policy.cooldownSeconds * 1000 - nowMs) / 1000))
      : 0;

  return (
    <div className="space-y-4">
      {/* 4-Stage Level 3 Selector Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {[
          {
            id: 'exchange' as const,
            num: '3.1',
            title: 'Exchange Integration',
            subtitle: keysReady
              ? `${activeEnv.toUpperCase()} · ${status?.keyMask ?? 'Configured'}`
              : 'Keys unset · Setup',
            icon: <Link2 className="w-4 h-4 text-[#0ECB81]" />,
          },
          {
            id: 'risk' as const,
            num: '3.2',
            title: 'Risk Control Gate',
            subtitle: killActive
              ? 'KILL SWITCH HALTED'
              : policy
                ? `$${policy.maxOrderNotionalUsdt} max · ${policy.maxLeverage}x`
                : 'Policy locked',
            icon: <SlidersHorizontal className="w-4 h-4 text-[#0ECB81]" />,
          },
          {
            id: 'approval' as const,
            num: '3.3',
            title: 'Approval & Auto-Exec',
            subtitle: `${eligibleQueue.length} queued · ${autoArmed ? 'AUTO ON' : 'Manual'}`,
            icon: <Bot className="w-4 h-4 text-[#0ECB81]" />,
          },
          {
            id: 'audit' as const,
            num: '3.4',
            title: 'Execution Audit',
            subtitle: `${auditStats.live} live · ${auditStats.testOk} test · ${auditStats.blocked} blocked`,
            icon: <FileCheck2 className="w-4 h-4 text-[#0ECB81]" />,
          },
        ].map((st) => {
          const active = activeStage === st.id;
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => onStageChange(st.id)}
              className={`rounded-xl border px-3.5 py-3 text-left transition-colors cursor-pointer flex items-center gap-3 ${
                active
                  ? 'border-[#0ECB81]/55 bg-[#071F16]'
                  : 'border-white/[0.07] bg-[#0B0E13] hover:border-white/[0.15]'
              }`}
            >
              <div className="shrink-0">{st.icon}</div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-mono text-[#0ECB81]">{st.num}</span>
                  <span className="text-xs font-semibold text-[#F8FAFC] truncate">{st.title}</span>
                </div>
                <div
                  className={`text-[11px] font-mono tabular-nums truncate mt-0.5 ${
                    st.id === 'risk' && killActive ? 'text-[#F6465D]' : 'text-[#848E9C]'
                  }`}
                >
                  {st.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Inline Operator Gate & Kill-Switch Bar */}
      <div
        className={`rounded-xl border px-4 py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 ${
          killActive
            ? 'border-[#F6465D]/50 bg-[#1F090D]'
            : 'border-white/[0.08] bg-[#06070A]'
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-mono tabular-nums">
          <span className="inline-flex items-center gap-1.5 text-[#F8FAFC] font-sans font-semibold">
            <ShieldCheck className="w-4 h-4 text-[#0ECB81]" />
            Binance Direct Route
          </span>
          <span className={activeEnv === 'mainnet' ? 'text-[#F0B90B]' : 'text-[#38BDF8]'}>
            {activeEnv === 'mainnet'
              ? 'MAINNET LIVE'
              : activeEnv === 'demo'
                ? 'LIVE IN DEMO · MAINNET SOON'
                : 'TESTNET · MAINNET SOON'}
          </span>
          <span className="text-white/15" aria-hidden="true">|</span>
          <span className={keysReady ? 'text-[#0ECB81]' : 'text-[#F59E0B]'}>
            {keysReady ? `API ${status?.keyMask ?? '••••'}` : 'API Keys Missing'}
          </span>
          <span className="text-white/15" aria-hidden="true">|</span>
          <span className={execMode === 'LIVE' ? 'text-[#0ECB81]' : 'text-[#7DD3FC]'}>
            {execMode === 'LIVE'
              ? activeEnv === 'mainnet'
                ? 'Live Fill Mode'
                : 'Demo Fill Mode'
              : 'Dry-Run (/order/test)'}
          </span>
          <span className="text-white/15" aria-hidden="true">|</span>
          <span className={killActive ? 'text-[#F6465D] font-semibold' : autoArmed ? 'text-[#0ECB81]' : 'text-[#9DA7B5]'}>
            {killActive ? 'HALTED · KILL SWITCH' : autoArmed ? `AUTO ARMED (${autoCountdown}s)` : 'MANUAL APPROVAL'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {authenticated ? (
            <>
              <button
                type="button"
                onClick={() => void handleToggleKillSwitch(!killActive, false)}
                disabled={policySaving}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  killActive
                    ? 'border-[#0ECB81]/50 bg-[#071F16] text-[#0ECB81] hover:bg-[#0B2C1F]'
                    : 'border-[#F6465D]/40 bg-[#1B090D] text-[#F6465D] hover:bg-[#2A0D14]'
                }`}
              >
                <OctagonAlert className="w-3.5 h-3.5" />
                {killActive ? 'Disarm Kill Switch' : 'Kill Switch'}
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/[0.1] hover:bg-white/[0.05] text-xs text-[#CBD5E1] transition-colors cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5 text-[#848E9C]" />
                Lock
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => onStageChange('exchange')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0ECB81] hover:bg-[#16DF90] text-[#04120C] text-xs font-semibold transition-colors cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" />
              {status?.authMode === 'unclaimed' ? 'Set Operator Passcode' : 'Unlock Operator Gate'}
            </button>
          )}
        </div>
      </div>

      {/* Inline Feedback Notice */}
      {notice && (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-start justify-between gap-3 ${
            notice.tone === 'ok'
              ? 'border-[#0ECB81]/35 bg-[#071F16] text-[#A7F3D0]'
              : notice.tone === 'warn'
                ? 'border-[#F0B90B]/35 bg-[#1B1506] text-[#FDE68A]'
                : 'border-[#F6465D]/40 bg-[#1F090D] text-[#FECACA]'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="text-current opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {statusError && (
        <div className="rounded-lg border border-[#F6465D]/40 bg-[#1F090D] px-3.5 py-2.5 text-xs text-[#FECACA] flex items-center justify-between gap-3">
          <span>Execution backend unreachable: {statusError}</span>
          <button
            type="button"
            onClick={() => void refreshStatus()}
            className="px-2.5 py-1 rounded-md border border-white/15 hover:bg-white/10 text-[#F8FAFC] cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Main Stage Surface */}
      <section className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
        {/* ==================== STAGE 3.1: EXCHANGE INTEGRATION ==================== */}
        {activeStage === 'exchange' && (
          <div className="p-4 sm:p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-white/[0.07]">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
                  3.1 · Binance Exchange Integration
                </h2>
                <p className="text-xs text-[#848E9C] mt-0.5">
                  Server-side HMAC-SHA256 signing proxy. Your API keys remain exclusively in server secrets and never reach the browser.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                {authenticated && (
                  <>
                    <button
                      type="button"
                      onClick={() => setLiveAccountPolling((v) => !v)}
                      className={`px-2.5 py-2 rounded-lg border text-xs font-mono cursor-pointer transition-colors ${
                        liveAccountPolling
                          ? 'border-[#0ECB81]/45 bg-[#071F16] text-[#0ECB81]'
                          : 'border-white/[0.12] bg-[#06070A] text-[#848E9C]'
                      }`}
                    >
                      12s Poll: {liveAccountPolling ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoSyncDashboard((v) => !v)}
                      className={`px-2.5 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                        autoSyncDashboard
                          ? 'border-[#38BDF8]/45 bg-[#081C26] text-[#7DD3FC]'
                          : 'border-white/[0.12] bg-[#06070A] text-[#848E9C]'
                      }`}
                    >
                      Auto-Sync: {autoSyncDashboard ? 'ON' : 'OFF'}
                    </button>
                    {account && (account.spotReachable || account.futuresReachable) && (
                      <button
                        type="button"
                        onClick={() =>
                          store.applyBinanceAccountSync(
                            account,
                            recentTrades.length > 0 ? recentTrades : undefined,
                            false
                          )
                        }
                        className="px-3 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#16DF90] text-[#04120C] text-xs font-semibold cursor-pointer"
                      >
                        Sync to Dashboard
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    void refreshStatus();
                    if (authenticated) void refreshProtectedData(true);
                  }}
                  disabled={statusLoading || accountLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.12] bg-[#06070A] hover:bg-white/[0.05] text-xs font-medium text-[#EAECEF] transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${statusLoading || accountLoading ? 'animate-spin' : ''}`} />
                  Refresh Connection
                </button>
              </div>
            </div>

            {/* 5-KPI Readout */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="text-[11px] text-[#848E9C]">API Credentials</div>
                <div className={`mt-1 font-mono text-sm font-semibold ${keysReady ? 'text-[#0ECB81]' : 'text-[#F59E0B]'}`}>
                  {keysReady ? 'Configured' : 'Not Set'}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-[#6E7785]">
                  {keysReady ? `Key ${status?.keyMask ?? '••••'}` : 'Server env empty'}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="text-[11px] text-[#848E9C]">Target Network</div>
                <div className={`mt-1 font-mono text-sm font-semibold ${activeEnv === 'mainnet' ? 'text-[#F0B90B]' : 'text-[#38BDF8]'}`}>
                  {activeEnv.toUpperCase()}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-[#6E7785] truncate">
                  {activeEnv === 'mainnet'
                    ? 'api.binance.com'
                    : activeEnv === 'demo'
                      ? 'demo-api.binance.com'
                      : 'testnet.binance.vision'}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="text-[11px] text-[#848E9C]">Spot Permission</div>
                <div
                  className={`mt-1 font-mono text-sm font-semibold ${
                    account?.canTradeSpot ? 'text-[#0ECB81]' : 'text-[#9DA7B5]'
                  }`}
                >
                  {!authenticated ? 'Locked' : !account ? '—' : account.canTradeSpot ? 'Enabled' : 'Unavailable'}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-[#6E7785]">
                  {account?.spotReachable
                    ? account.env !== 'mainnet'
                      ? 'Withdrawals locked (sandbox)'
                      : account.canWithdrawSpot
                        ? 'Withdraw ON (disable!)'
                        : 'Withdrawals disabled'
                    : 'Awaiting sync'}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="text-[11px] text-[#848E9C]">USDT-M Futures</div>
                <div
                  className={`mt-1 font-mono text-sm font-semibold ${
                    account?.canTradeFutures ? 'text-[#0ECB81]' : 'text-[#9DA7B5]'
                  }`}
                >
                  {!authenticated ? 'Locked' : !account ? '—' : account.canTradeFutures ? 'Enabled' : 'Unavailable'}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#6E7785]">
                  {account?.futuresReachable ? `${account.futuresPositions.length} open pos` : 'Awaiting sync'}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="text-[11px] text-[#848E9C]">Local Time · Sync</div>
                <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-[#F8FAFC]">
                  {formatTimeWithSeconds(nowMs)} <span className="text-[11px] text-[#0ECB81]">{tzInfo.shortName}</span>
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#6E7785] truncate" title={tzInfo.iana}>
                  {account
                    ? `Offset ${account.timeOffsetMs >= 0 ? '+' : ''}${account.timeOffsetMs}ms · RTT ${account.latencyMs ?? 0}ms`
                    : `${tzInfo.offsetLabel} · Auto-calibrated`}
                </div>
              </div>
            </div>

            {status?.mainnetRequested && !status.mainnetAllowed && (
              <div className="rounded-lg border border-[#F0B90B]/35 bg-[#1B1506] px-4 py-3 text-xs text-[#FDE68A] flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#F0B90B]" />
                <div>
                  <span className="font-semibold">Mainnet Safety Latch Active:</span>{' '}
                  <span className="font-mono">BINANCE_ENV=mainnet</span> is set, but traffic stays routed to{' '}
                  <span className="font-mono">testnet</span> until you also set{' '}
                  <span className="font-mono">BINANCE_ALLOW_MAINNET=true</span> in server secrets.
                </div>
              </div>
            )}

            {/* Two-column: Operator Passcode Gate + Server Secrets Checklist */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
                    <KeyRound className="w-4 h-4 text-[#0ECB81]" />
                    Operator Execution Gate
                  </div>
                  <span className={`text-[11px] font-mono ${authenticated ? 'text-[#0ECB81]' : 'text-[#F0B90B]'}`}>
                    {authenticated ? 'UNLOCKED' : status?.authMode === 'unclaimed' ? 'FIRST-RUN SETUP' : 'LOCKED'}
                  </span>
                </div>

                {authenticated ? (
                  <div className="space-y-3 text-xs text-[#9DA7B5]">
                    <p>
                      Your session token is active in browser memory only and unlocks account snapshots, risk policy edits, dual-gate validation, and direct Binance order dispatch.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#6E7785]">
                      <span>Auth source: {status?.authMode === 'env' ? 'OPERATOR_PASSCODE secret' : 'Claimed operator passcode'}</span>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onStageChange('approval')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#16DF90] text-[#04120C] text-xs font-semibold cursor-pointer"
                      >
                        Go to Approval Queue
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleLogout()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.12] hover:bg-white/[0.05] text-xs text-[#CBD5E1] cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        Lock Session
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={(e) => void handleClaimOrLogin(e)} className="space-y-3">
                    <p className="text-xs text-[#848E9C]">
                      {status?.authMode === 'unclaimed'
                        ? 'Create an operator passcode (min 8 characters) to guard live execution and risk controls. Setting OPERATOR_PASSCODE in Settings → Secrets always overrides this.'
                        : 'Enter your operator passcode to unlock Binance account sync, risk policy settings, and automated order execution.'}
                    </p>
                    <div className="space-y-2">
                      <input
                        type="password"
                        value={passcodeInput}
                        onChange={(e) => setPasscodeInput(e.target.value)}
                        autoComplete={status?.authMode === 'unclaimed' ? 'new-password' : 'current-password'}
                        placeholder={status?.authMode === 'unclaimed' ? 'New operator passcode (min 8 chars)' : 'Operator passcode'}
                        className="w-full rounded-lg border border-white/[0.1] bg-[#0B0E13] px-3 py-2 text-xs text-[#F8FAFC] placeholder:text-[#4B5563] focus:outline-none focus:border-[#0ECB81]/60"
                      />
                      {status?.authMode === 'unclaimed' && (
                        <input
                          type="password"
                          value={passcodeConfirm}
                          onChange={(e) => setPasscodeConfirm(e.target.value)}
                          autoComplete="new-password"
                          placeholder="Confirm operator passcode"
                          className="w-full rounded-lg border border-white/[0.1] bg-[#0B0E13] px-3 py-2 text-xs text-[#F8FAFC] placeholder:text-[#4B5563] focus:outline-none focus:border-[#0ECB81]/60"
                        />
                      )}
                    </div>
                    {authError && <div className="text-[11px] text-[#F6465D]">{authError}</div>}
                    <button
                      type="submit"
                      disabled={authBusy}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#16DF90] disabled:opacity-50 text-[#04120C] text-xs font-semibold cursor-pointer"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      {authBusy
                        ? 'Verifying…'
                        : status?.authMode === 'unclaimed'
                          ? 'Claim & Unlock Gate'
                          : 'Unlock Gate'}
                    </button>
                  </form>
                )}
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[#F8FAFC]">
                    Server Secret Setup (Settings → Secrets)
                  </div>
                  <span className="text-[11px] font-mono text-[#6E7785]">Zero browser key storage</span>
                </div>
                <p className="text-xs text-[#848E9C]">
                  Add these environment variables in your workspace Secrets panel and restart the app. Create Binance HMAC-SHA256 keys with <span className="text-[#EAECEF]">Spot/Futures Trading ON</span> and <span className="text-[#0ECB81]">Withdrawals OFF</span>.
                </p>
                <div className="divide-y divide-white/[0.06] text-[11px] font-mono">
                  {[
                    { name: 'BINANCE_API_KEY', desc: 'Your Binance API key (Demo, Testnet, or Mainnet)', ok: keysReady },
                    { name: 'BINANCE_API_SECRET', desc: 'HMAC-SHA256 signing secret', ok: keysReady },
                    { name: 'BINANCE_ENV', desc: '"demo" (default), "testnet", or "mainnet"', ok: true },
                    { name: 'BINANCE_ALLOW_MAINNET', desc: '"true" required to unlock real-money mainnet', ok: Boolean(status?.mainnetAllowed) },
                    { name: 'OPERATOR_PASSCODE', desc: 'Shared operator password for Level 3', ok: status?.authMode === 'env' },
                  ].map((row) => (
                    <div key={row.name} className="py-1.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[#F8FAFC] truncate">{row.name}</div>
                        <div className="font-sans text-[#6E7785] truncate">{row.desc}</div>
                      </div>
                      <span className={`shrink-0 ${row.ok ? 'text-[#0ECB81]' : 'text-[#848E9C]'}`}>
                        {row.ok ? 'SET' : 'OPTIONAL / UNSET'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Live Binance Account Snapshot (only when authenticated) */}
            {authenticated && (
              <div className="space-y-4">
                {(account?.spotError || account?.futuresError) && (
                  <div className="rounded-lg border border-white/[0.08] bg-[#06070A] p-3.5 text-xs space-y-2">
                    {account?.spotError && (
                      <div className="text-[#F59E0B]">
                        <span className="font-mono text-[#848E9C]">SPOT:</span> {account.spotError}
                      </div>
                    )}
                    {account?.futuresError && (
                      <div className="text-[#F59E0B]">
                        <span className="font-mono text-[#848E9C]">FUTURES:</span> {account.futuresError}
                      </div>
                    )}
                    <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => void handleFetchEgressIp()}
                        disabled={egressIpLoading}
                        className="px-2.5 py-1 rounded-md border border-white/[0.14] hover:bg-white/[0.06] text-[#EAECEF] cursor-pointer"
                      >
                        {egressIpLoading ? 'Checking IP…' : egressIp ? `Server IP: ${egressIp}` : 'Show Server Outbound IP (for -2015)'}
                      </button>
                      {egressIp && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(egressIp);
                            flashNotice('ok', `Copied ${egressIp} to clipboard for Binance API IP whitelist.`);
                          }}
                          className="text-[#0ECB81] hover:underline font-mono cursor-pointer"
                        >
                          Copy IP
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {account?.env === 'mainnet' && account.canWithdrawSpot && (
                  <div className="rounded-lg border border-[#F6465D]/45 bg-[#1F090D] p-3.5 text-xs text-[#FECACA] flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#F6465D]" />
                    <span>
                      Your Mainnet Binance API key reports <strong>Withdrawals Enabled</strong>. Disable withdrawal permissions inside Binance API Management immediately for safer automated trading.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Live Spot Wallet */}
                  <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4">
                    <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                      <h3 className="text-xs font-semibold text-[#F8FAFC]">
                        Binance Spot Wallet ({account?.spotBalances.length ?? 0})
                      </h3>
                      <span className="text-[11px] font-mono tabular-nums text-[#848E9C]">
                        Free USDT: {account?.spotReachable ? formatMoney(account.spotUsdtFree, displayCurrency, { hide: hideBalances }) : '—'}
                      </span>
                    </div>
                    {!account?.spotReachable || account.spotBalances.length === 0 ? (
                      <div className="py-6 text-center text-xs text-[#6E7785]">
                        {accountLoading ? 'Syncing Spot wallet…' : 'No live Binance Spot balances loaded.'}
                      </div>
                    ) : (
                      <div className="overflow-x-auto max-h-56">
                        <table className="w-full text-left text-xs font-mono tabular-nums">
                          <thead>
                            <tr className="border-b border-white/[0.06] text-[11px] text-[#6E7785] font-sans">
                              <th className="py-2 pr-3 font-medium">Asset</th>
                              <th className="py-2 pr-3 font-medium text-right">Free</th>
                              <th className="py-2 font-medium text-right">Locked</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.05]">
                            {account.spotBalances.map((b) => (
                              <tr key={b.asset}>
                                <td className="py-2 pr-3 text-[#F8FAFC] font-medium">{b.asset}</td>
                                <td className="py-2 pr-3 text-right text-[#EAECEF]">
                                  {hideBalances ? '••••' : b.free.toLocaleString(undefined, { maximumFractionDigits: 6 })}
                                </td>
                                <td className="py-2 text-right text-[#848E9C]">
                                  {hideBalances ? '••••' : b.locked.toLocaleString(undefined, { maximumFractionDigits: 6 })}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Live Futures Positions */}
                  <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4">
                    <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                      <h3 className="text-xs font-semibold text-[#F8FAFC]">
                        Binance USDT-M Positions ({account?.futuresPositions.length ?? 0})
                      </h3>
                      <span className="text-[11px] font-mono tabular-nums text-[#848E9C]">
                        Avail: {account?.futuresReachable ? formatMoney(account.futuresAvailableUsdt, displayCurrency, { hide: hideBalances }) : '—'}
                      </span>
                    </div>
                    {!account?.futuresReachable || account.futuresPositions.length === 0 ? (
                      <div className="py-6 text-center text-xs text-[#6E7785]">
                        {accountLoading ? 'Syncing Futures positions…' : 'No active USDT-M Futures positions on Binance.'}
                      </div>
                    ) : (
                      <div className="overflow-x-auto max-h-60">
                        <table className="w-full text-left text-xs font-mono tabular-nums">
                          <thead>
                            <tr className="border-b border-white/[0.06] text-[11px] text-[#6E7785] font-sans">
                              <th className="py-2 pr-2 font-medium">Symbol</th>
                              <th className="py-2 pr-2 font-medium">Side</th>
                              <th className="py-2 pr-2 font-medium text-right">Mark / Liq</th>
                              <th className="py-2 pr-2 font-medium text-right">uPnL</th>
                              <th className="py-2 font-medium text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.05]">
                            {account.futuresPositions.map((p) => {
                              const confirming = confirmCloseSymbol === p.symbol;
                              return (
                                <tr key={`${p.symbol}-${p.side}`}>
                                  <td className="py-2 pr-2 text-[#F8FAFC] font-medium">
                                    <div>{p.symbol}</div>
                                    <div className="text-[10px] text-[#6E7785]">{p.positionAmt} qty</div>
                                  </td>
                                  <td className={`py-2 pr-2 ${p.side === 'LONG' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                                    <div>{p.side} {p.leverage}x</div>
                                    <div className="text-[10px] text-[#6E7785]">{p.marginType}</div>
                                  </td>
                                  <td className="py-2 pr-2 text-right text-[#EAECEF]">
                                    <div>${p.markPrice.toLocaleString(undefined, { maximumFractionDigits: 4 })}</div>
                                    <div className="text-[10px] text-[#F59E0B]">
                                      {p.liquidationPrice > 0
                                        ? `Liq $${p.liquidationPrice.toLocaleString(undefined, { maximumFractionDigits: 4 })}`
                                        : '—'}
                                    </div>
                                  </td>
                                  <td
                                    className={`py-2 pr-2 text-right font-medium ${
                                      p.unrealizedProfit >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                                    }`}
                                  >
                                    {formatMoney(p.unrealizedProfit, displayCurrency, { signed: true, hide: hideBalances })}
                                  </td>
                                  <td className="py-2 text-right">
                                    <button
                                      type="button"
                                      onClick={() => void handleCloseLivePosition(p.symbol)}
                                      className={`px-2 py-1 rounded-md border text-[10px] cursor-pointer transition-colors ${
                                        confirming
                                          ? 'border-[#F6465D] bg-[#F6465D] text-white font-semibold'
                                          : 'border-white/[0.12] text-[#CBD5E1] hover:border-[#F6465D]/50 hover:text-[#F6465D]'
                                      }`}
                                    >
                                      {confirming ? 'Confirm' : 'Close'}
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>

                {/* Open Binance Orders */}
                <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4">
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                    <h3 className="text-xs font-semibold text-[#F8FAFC]">
                      Live Open Binance Orders ({account?.openOrders.length ?? 0})
                    </h3>
                    <span className="text-[11px] font-mono text-[#6E7785]">Spot + USDT-M</span>
                  </div>
                  {!account || account.openOrders.length === 0 ? (
                    <div className="py-5 text-center text-xs text-[#6E7785]">
                      No resting open orders returned from your Binance account.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs font-mono tabular-nums">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-[11px] text-[#6E7785] font-sans">
                            <th className="py-2 pr-3 font-medium">Market</th>
                            <th className="py-2 pr-3 font-medium">Symbol</th>
                            <th className="py-2 pr-3 font-medium">Side / Type</th>
                            <th className="py-2 pr-3 font-medium text-right">Price</th>
                            <th className="py-2 pr-3 font-medium text-right">Qty</th>
                            <th className="py-2 pr-3 font-medium">Order ID</th>
                            <th className="py-2 font-medium text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05]">
                          {account.openOrders.map((ord) => {
                            const key = `${ord.market}:${ord.orderId}`;
                            const confirming = confirmCancelKey === key;
                            return (
                              <tr key={key}>
                                <td className="py-2 pr-3 text-[#9DA7B5]">{ord.market}</td>
                                <td className="py-2 pr-3 text-[#F8FAFC] font-medium">{ord.symbol}</td>
                                <td className={`py-2 pr-3 ${ord.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                                  {ord.side} · {ord.type}
                                </td>
                                <td className="py-2 pr-3 text-right text-[#EAECEF]">
                                  {ord.price > 0 ? `$${ord.price}` : 'MKT'}
                                </td>
                                <td className="py-2 pr-3 text-right text-[#EAECEF]">
                                  {ord.executedQty}/{ord.origQty}
                                </td>
                                <td className="py-2 pr-3 text-[#848E9C]">#{ord.orderId}</td>
                                <td className="py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => void handleCancelOpenOrder(ord.market, ord.symbol, ord.orderId)}
                                    className={`px-2.5 py-1 rounded-md border text-[11px] cursor-pointer transition-colors ${
                                      confirming
                                        ? 'border-[#F6465D] bg-[#F6465D] text-white font-semibold'
                                        : 'border-white/[0.12] text-[#CBD5E1] hover:border-[#F6465D]/50 hover:text-[#F6465D]'
                                    }`}
                                  >
                                    {confirming ? 'Confirm Cancel' : 'Cancel'}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Live Recent Binance Account Fills (Local Time) */}
                <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                    <h3 className="text-xs font-semibold text-[#F8FAFC]">
                      Recent Binance Account Fills ({recentTrades.length})
                    </h3>
                    <span className="text-[11px] font-mono text-[#6E7785]">
                      Timestamps in local time ({tzInfo.shortName})
                    </span>
                  </div>
                  {recentTrades.length === 0 ? (
                    <div className="py-5 text-center text-xs text-[#6E7785]">
                      No recent Binance Spot or Futures executions returned for active pairs.
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-60">
                      <table className="w-full text-left text-xs font-mono tabular-nums">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-[11px] text-[#6E7785] font-sans">
                            <th className="py-2 pr-3 font-medium">Local Time</th>
                            <th className="py-2 pr-3 font-medium">Market</th>
                            <th className="py-2 pr-3 font-medium">Symbol</th>
                            <th className="py-2 pr-3 font-medium">Side</th>
                            <th className="py-2 pr-3 font-medium text-right">Price</th>
                            <th className="py-2 pr-3 font-medium text-right">Qty</th>
                            <th className="py-2 font-medium text-right">Realized PnL</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05]">
                          {recentTrades.slice(0, 20).map((t) => (
                            <tr key={t.id}>
                              <td className="py-2 pr-3 text-[#848E9C] whitespace-nowrap">
                                {formatDateTime(t.time)}
                              </td>
                              <td className="py-2 pr-3 text-[#9DA7B5]">{t.market}</td>
                              <td className="py-2 pr-3 text-[#F8FAFC] font-medium">{t.symbol}</td>
                              <td className={`py-2 pr-3 ${t.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                                {t.side}
                              </td>
                              <td className="py-2 pr-3 text-right text-[#EAECEF]">
                                ${t.price.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                              </td>
                              <td className="py-2 pr-3 text-right text-[#EAECEF]">
                                {hideBalances ? '••••' : t.qty.toLocaleString(undefined, { maximumFractionDigits: 6 })}
                              </td>
                              <td
                                className={`py-2 text-right ${
                                  t.realizedPnl > 0
                                    ? 'text-[#0ECB81]'
                                    : t.realizedPnl < 0
                                      ? 'text-[#F6465D]'
                                      : 'text-[#6E7785]'
                                }`}
                              >
                                {t.realizedPnl === 0
                                  ? '—'
                                  : formatMoney(t.realizedPnl, displayCurrency, { signed: true, hide: hideBalances })}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ==================== STAGE 3.2: RISK CONTROL GATE ==================== */}
        {activeStage === 'risk' && (
          <div className="p-4 sm:p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-white/[0.07]">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
                  3.2 · Server-Enforced Risk Control Gate
                </h2>
                <p className="text-xs text-[#848E9C] mt-0.5">
                  Every manual and automated Binance order must pass these rules on the server before an HMAC signature is generated.
                </p>
              </div>
              {authenticated && policyDraft && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setPolicyDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              maxLeverage: Math.min(125, Math.max(1, riskSettings.maxLeverage)),
                              dailyLossLimitUsdt: Math.max(10, riskSettings.dailyLossLimitUsdt),
                            }
                          : prev
                      )
                    }
                    className="px-3 py-2 rounded-lg border border-white/[0.12] bg-[#06070A] hover:bg-white/[0.05] text-xs text-[#CBD5E1] cursor-pointer"
                  >
                    Sync from Futures Desk
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSavePolicy()}
                    disabled={policySaving}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#16DF90] disabled:opacity-50 text-[#04120C] text-xs font-semibold cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {policySaving ? 'Saving…' : 'Save Policy'}
                  </button>
                </div>
              )}
            </div>

            {!authenticated || !policyDraft ? (
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-8 text-center space-y-3">
                <Lock className="w-6 h-6 text-[#848E9C] mx-auto" />
                <div className="text-sm font-medium text-[#F8FAFC]">Operator Gate Locked</div>
                <p className="text-xs text-[#848E9C] max-w-md mx-auto">
                  Unlock the operator passcode in Stage 3.1 to view or edit server-enforced risk limits, symbol whitelists, and the emergency kill switch.
                </p>
                <button
                  type="button"
                  onClick={() => onStageChange('exchange')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#16DF90] text-[#04120C] text-xs font-semibold cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  Unlock in Stage 3.1
                </button>
              </div>
            ) : (
              <>
                {/* Emergency Kill Switch Card */}
                <div
                  className={`rounded-lg border p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 ${
                    killActive ? 'border-[#F6465D]/60 bg-[#1F090D]' : 'border-white/[0.08] bg-[#06070A]'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
                      <OctagonAlert className={`w-4 h-4 ${killActive ? 'text-[#F6465D]' : 'text-[#F0B90B]'}`} />
                      Emergency Kill Switch
                      <span className={`font-mono text-[11px] ${killActive ? 'text-[#F6465D]' : 'text-[#0ECB81]'}`}>
                        {killActive ? '· HALTED' : '· READY'}
                      </span>
                    </div>
                    <p className="text-xs text-[#848E9C] mt-1">
                      Instantly blocks all new orders, disarms automated execution, and purges active approval tokens on the server.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleToggleKillSwitch(!killActive, false)}
                      disabled={policySaving}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        killActive
                          ? 'bg-[#0ECB81] hover:bg-[#16DF90] text-[#04120C]'
                          : 'bg-[#F6465D] hover:bg-[#FF5B72] text-white'
                      }`}
                    >
                      {killActive ? 'Disarm & Re-Enable Gate' : 'Engage Kill Switch'}
                    </button>
                    {keysReady && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!confirmKillCancelAll) {
                            setConfirmKillCancelAll(true);
                            return;
                          }
                          void handleToggleKillSwitch(true, true);
                        }}
                        disabled={policySaving}
                        className={`px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                          confirmKillCancelAll
                            ? 'border-[#F6465D] bg-[#2D0D14] text-[#FECACA]'
                            : 'border-[#F6465D]/40 text-[#F6465D] hover:bg-[#1F090D]'
                        }`}
                      >
                        {confirmKillCancelAll ? 'Click Again: Halt + Cancel All' : 'Halt & Cancel Open Orders'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Live Quota Progress Bars */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#848E9C]">Daily Notional Used</span>
                      <span className="font-mono tabular-nums text-[#F8FAFC]">
                        ${quotas.dailyNotionalUsedUsdt.toFixed(0)} / ${policyDraft.maxDailyNotionalUsdt.toFixed(0)}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 rounded bg-white/[0.07] overflow-hidden">
                      <div
                        className={`h-full transition-all ${dailyPct >= 85 ? 'bg-[#F6465D]' : 'bg-[#0ECB81]'}`}
                        style={{ width: `${dailyPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#848E9C]">Orders (Past 60m)</span>
                      <span className="font-mono tabular-nums text-[#F8FAFC]">
                        {quotas.ordersLastHour} / {policyDraft.maxOrdersPerHour}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 rounded bg-white/[0.07] overflow-hidden">
                      <div
                        className={`h-full transition-all ${hourlyPct >= 85 ? 'bg-[#F0B90B]' : 'bg-[#38BDF8]'}`}
                        style={{ width: `${hourlyPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#848E9C]">Order Cooldown</span>
                      <span
                        className={`font-mono tabular-nums ${
                          liveCooldownSec > 0 ? 'text-[#F0B90B]' : 'text-[#0ECB81]'
                        }`}
                      >
                        {liveCooldownSec > 0 ? `${liveCooldownSec}s remaining` : `Ready (${policyDraft.cooldownSeconds}s rule)`}
                      </span>
                    </div>
                    <div className="mt-2 text-[11px] font-mono tabular-nums text-[#6E7785]">
                      Last dispatch: {quotas.lastExecutionAt ? formatTimeShort(quotas.lastExecutionAt) : 'None yet'}
                    </div>
                  </div>
                </div>

                {/* Order Execution Mode Switch */}
                <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-[#F8FAFC]">Binance Order Dispatch Mode</div>
                    <p className="text-xs text-[#848E9C] mt-0.5">
                      Use <span className="font-mono text-[#7DD3FC]">Dry-Run (/order/test)</span> to verify HMAC signatures and filters with zero fill, or switch to <span className="font-mono text-[#0ECB81]">Live Fill</span> to submit orders directly to your Binance {activeEnv} account.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmSwitchLive(false);
                        setPolicyDraft((p) => (p ? { ...p, orderExecutionMode: 'TEST_ENDPOINT' } : p));
                      }}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                        policyDraft.orderExecutionMode === 'TEST_ENDPOINT'
                          ? 'border-[#38BDF8]/60 bg-[#081C26] text-[#7DD3FC]'
                          : 'border-white/[0.1] text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      /order/test Dry-Run
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (policyDraft.orderExecutionMode !== 'LIVE' && !confirmSwitchLive) {
                          setConfirmSwitchLive(true);
                          return;
                        }
                        setConfirmSwitchLive(false);
                        setPolicyDraft((p) => (p ? { ...p, orderExecutionMode: 'LIVE' } : p));
                      }}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                        policyDraft.orderExecutionMode === 'LIVE'
                          ? 'border-[#0ECB81]/60 bg-[#071F16] text-[#0ECB81]'
                          : confirmSwitchLive
                            ? 'border-[#F0B90B] bg-[#1B1506] text-[#F0B90B]'
                            : 'border-white/[0.1] text-[#848E9C] hover:text-[#EAECEF]'
                      }`}
                    >
                      {confirmSwitchLive ? `Confirm Live (${activeEnv.toUpperCase()})` : 'Live Fill Mode'}
                    </button>
                  </div>
                </div>

                {/* Numeric Risk Limits Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    { key: 'maxOrderNotionalUsdt', label: 'Max Order Notional (USDT)', step: 10, min: 10 },
                    { key: 'maxDailyNotionalUsdt', label: 'Max Daily Notional (USDT)', step: 50, min: 10 },
                    { key: 'maxLeverage', label: 'Max Futures Leverage (x)', step: 1, min: 1 },
                    { key: 'dailyLossLimitUsdt', label: 'Daily Loss Limit (USDT)', step: 25, min: 10 },
                    { key: 'maxOrdersPerHour', label: 'Max Orders / Hour', step: 1, min: 1 },
                    { key: 'cooldownSeconds', label: 'Cooldown Between Orders (s)', step: 5, min: 0 },
                    { key: 'minConfidencePct', label: 'Min Signal Confidence (%)', step: 1, min: 0 },
                    { key: 'minRiskReward', label: 'Min Risk : Reward (R)', step: 0.1, min: 0.5 },
                  ].map((field) => (
                    <label
                      key={field.key}
                      className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3 block space-y-1.5"
                    >
                      <span className="text-[11px] text-[#848E9C] block">{field.label}</span>
                      <input
                        type="number"
                        step={field.step}
                        min={field.min}
                        value={policyDraft[field.key as keyof ServerRiskPolicy] as number}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setPolicyDraft((prev) =>
                            prev && Number.isFinite(val) ? { ...prev, [field.key]: val } : prev
                          );
                        }}
                        className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#F8FAFC] focus:outline-none focus:border-[#0ECB81]/60"
                      />
                    </label>
                  ))}
                </div>

                {/* Boolean Guardrail Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {[
                    { key: 'allowSpot', label: 'Allow Spot Market', desc: 'Binance /api/v3/order' },
                    { key: 'allowFutures', label: 'Allow USDT-M Futures', desc: 'Binance /fapi/v1/order' },
                    { key: 'requireStopLoss', label: 'Require Stop-Loss', desc: 'Reject naked orders' },
                    { key: 'requireDualGateApproval', label: 'Dual-Gate Pre-Check', desc: 'Exchange + Risk mandatory' },
                  ].map((item) => {
                    const checked = Boolean(policyDraft[item.key as keyof ServerRiskPolicy]);
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() =>
                          setPolicyDraft((prev) => (prev ? { ...prev, [item.key]: !checked } : prev))
                        }
                        className={`rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                          checked
                            ? 'border-[#0ECB81]/40 bg-[#071F16]'
                            : 'border-white/[0.07] bg-[#06070A] hover:border-white/[0.14]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#F8FAFC] truncate">{item.label}</div>
                          <div className="text-[11px] text-[#6E7785] truncate">{item.desc}</div>
                        </div>
                        <span className={`text-[10px] font-mono shrink-0 ${checked ? 'text-[#0ECB81]' : 'text-[#6E7785]'}`}>
                          {checked ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Symbol Whitelist */}
                <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#F8FAFC]">
                        Approved Symbol Whitelist ({policyDraft.allowedSymbols.length} / {ALL_BINANCE_SYMBOLS.length})
                      </div>
                      <div className="text-[11px] text-[#6E7785]">
                        Only toggled Binance pairs can pass Gate 2 Risk Control.
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPolicyDraft((p) => (p ? { ...p, allowedSymbols: [...ALL_BINANCE_SYMBOLS] } : p))}
                        className="text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
                      >
                        Select all
                      </button>
                      <span className="text-white/20">·</span>
                      <button
                        type="button"
                        onClick={() => setPolicyDraft((p) => (p ? { ...p, allowedSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] } : p))}
                        className="text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
                      >
                        Majors only
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                    {ALL_BINANCE_SYMBOLS.map((sym) => {
                      const on = policyDraft.allowedSymbols.includes(sym);
                      return (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => {
                            setPolicyDraft((prev) => {
                              if (!prev) return prev;
                              const next = on
                                ? prev.allowedSymbols.filter((s) => s !== sym)
                                : [...prev.allowedSymbols, sym];
                              if (next.length === 0) return prev;
                              return { ...prev, allowedSymbols: next };
                            });
                          }}
                          className={`rounded-md border px-2.5 py-1.5 text-[11px] font-mono text-center transition-colors cursor-pointer ${
                            on
                              ? 'border-[#0ECB81]/45 bg-[#071F16] text-[#A7F3D0]'
                              : 'border-white/[0.07] bg-[#0B0E13] text-[#6E7785] hover:text-[#CBD5E1]'
                          }`}
                        >
                          {sym}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* ==================== STAGE 3.3: APPROVAL & AUTO-EXEC ==================== */}
        {activeStage === 'approval' && (
          <div className="p-4 sm:p-5 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-4 border-b border-white/[0.07]">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
                  3.3 · Dual-Gate Approval &amp; Automated Binance Execution
                </h2>
                <p className="text-xs text-[#848E9C] mt-0.5">
                  Every setup is verified against live Binance exchange rules and your Risk Control policy before direct execution to your account.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowComposer((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.12] bg-[#06070A] hover:bg-white/[0.05] text-xs font-medium text-[#EAECEF] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#0ECB81]" />
                  {showComposer ? 'Close Ticket' : 'Stage Order'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleValidateAll()}
                  disabled={batchValidating || !authenticated || eligibleQueue.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#0ECB81]/40 bg-[#071F16] hover:bg-[#0B2C1F] disabled:opacity-45 text-xs font-medium text-[#0ECB81] cursor-pointer"
                >
                  <ShieldCheck className={`w-3.5 h-3.5 ${batchValidating ? 'animate-spin' : ''}`} />
                  {batchValidating ? 'Validating…' : `Validate All (${eligibleQueue.length})`}
                </button>
              </div>
            </div>

            {/* 3-Gate Flow Readout */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-[#0ECB81]">GATE 1 · EXCHANGE</span>
                  <span className={keysReady ? 'text-[#0ECB81]' : 'text-[#F59E0B]'}>
                    {keysReady ? 'KEYS READY' : 'SETUP NEEDED'}
                  </span>
                </div>
                <div className="mt-1 text-xs font-medium text-[#F8FAFC]">Binance Exchange Integration</div>
                <div className="mt-0.5 text-[11px] text-[#6E7785]">
                  HMAC auth, clock drift &lt;2s, TRADING status, lot step, min notional &amp; /order/test.
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-[#0ECB81]">GATE 2 · RISK CONTROL</span>
                  <span className={killActive ? 'text-[#F6465D]' : 'text-[#0ECB81]'}>
                    {killActive ? 'HALTED' : 'ENFORCED'}
                  </span>
                </div>
                <div className="mt-1 text-xs font-medium text-[#F8FAFC]">Server-Side Risk Engine</div>
                <div className="mt-0.5 text-[11px] text-[#6E7785]">
                  Whitelist, ${policy?.maxOrderNotionalUsdt ?? 500} cap, {policy?.maxLeverage ?? 10}x max lev, SL required, cooldown &amp; daily cap.
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3.5">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-[#0ECB81]">GATE 3 · DISPATCH</span>
                  <span className={autoArmed ? 'text-[#0ECB81]' : 'text-[#9DA7B5]'}>
                    {autoArmed ? 'AUTOMATED' : `${activeApprovedCount} APPROVED`}
                  </span>
                </div>
                <div className="mt-1 text-xs font-medium text-[#F8FAFC]">Direct to Binance Account</div>
                <div className="mt-0.5 text-[11px] text-[#6E7785]">
                  120s single-use signed approval token or continuous rule-gated auto-dispatch.
                </div>
              </div>
            </div>

            {/* Automated Execution Engine Strip */}
            <div
              className={`rounded-lg border p-4 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 ${
                autoArmed && !killActive
                  ? 'border-[#0ECB81]/50 bg-[#071F16]'
                  : 'border-white/[0.07] bg-[#06070A]'
              }`}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
                  <Bot className="w-4 h-4 text-[#0ECB81]" />
                  <span>Automated Direct-to-Binance Engine</span>
                  <span className={`font-mono text-[11px] ${autoArmed ? 'text-[#0ECB81]' : 'text-[#848E9C]'}`}>
                    · {autoArmed ? `ARMED (${autoRunning ? 'DISPATCHING…' : `next check ${autoCountdown}s`})` : 'PAUSED'}
                  </span>
                </div>
                <p className="text-xs text-[#848E9C]">
                  When armed, eligible setups are automatically verified through both Exchange &amp; Risk gates every {AUTO_POLL_INTERVAL_SEC}s and sent directly to your Binance <span className="font-mono text-[#EAECEF]">{activeEnv}</span> account (<span className="font-mono text-[#EAECEF]">{execMode === 'LIVE' ? 'Live Fill' : '/order/test Dry-Run'}</span>). Each setup executes once at most.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <label className="flex items-center gap-1.5 text-[11px] text-[#9DA7B5] bg-[#0B0E13] border border-white/[0.08] rounded-lg px-2.5 py-1.5">
                  <span>Default $</span>
                  <input
                    type="number"
                    min={10}
                    max={policy?.maxOrderNotionalUsdt ?? 10000}
                    step={10}
                    value={defaultNotionalUsdt}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n) && n >= 0) setDefaultNotionalUsdt(n);
                    }}
                    className="w-16 bg-transparent font-mono tabular-nums text-xs text-[#F8FAFC] focus:outline-none text-right"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => setAutoIncludeAllHighConf((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                    autoIncludeAllHighConf
                      ? 'border-[#38BDF8]/50 bg-[#081C26] text-[#7DD3FC]'
                      : 'border-white/[0.1] bg-[#0B0E13] text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  Source: {autoIncludeAllHighConf ? 'Queue + All L1 High-Conf' : 'Queued Only'}
                </button>

                {authenticated && autoArmed && !killActive && (
                  <button
                    type="button"
                    onClick={() => void runAutoCycle()}
                    disabled={autoRunning || !keysReady}
                    className="px-3 py-1.5 rounded-lg border border-white/[0.14] bg-[#0B0E13] hover:bg-white/[0.06] disabled:opacity-45 text-xs text-[#EAECEF] cursor-pointer"
                  >
                    Run Now
                  </button>
                )}

                {authenticated ? (
                  autoArmed ? (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmArmAuto(false);
                        void handleSavePolicy({ autoExecEnabled: false });
                      }}
                      disabled={policySaving}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#F0B90B]/50 bg-[#1B1506] text-[#F0B90B] hover:bg-[#2A2009] text-xs font-semibold cursor-pointer"
                    >
                      <Square className="w-3 h-3" />
                      Pause Auto-Exec
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={policySaving || killActive || !keysReady}
                      onClick={() => {
                        if (!confirmArmAuto) {
                          setConfirmArmAuto(true);
                          return;
                        }
                        setConfirmArmAuto(false);
                        void handleSavePolicy({ autoExecEnabled: true });
                      }}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors disabled:opacity-45 ${
                        confirmArmAuto
                          ? 'bg-[#F0B90B] hover:bg-[#F5C82E] text-[#110D03]'
                          : 'bg-[#0ECB81] hover:bg-[#16DF90] text-[#04120C]'
                      }`}
                    >
                      <Play className="w-3 h-3" />
                      {!keysReady
                        ? 'Add Keys to Arm'
                        : confirmArmAuto
                          ? `Confirm Arm (${execMode === 'LIVE' ? activeEnv.toUpperCase() : 'TEST'})`
                          : 'Arm Auto-Exec'}
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => onStageChange('exchange')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0ECB81] hover:bg-[#16DF90] text-[#04120C] text-xs font-semibold cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    Unlock to Arm
                  </button>
                )}
              </div>
            </div>

            {/* Inline Quick Stage Order Composer */}
            {showComposer && (
              <form
                onSubmit={handleAddCustomOrder}
                className="rounded-lg border border-[#0ECB81]/35 bg-[#06070A] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[#F8FAFC]">Stage Custom Binance Order for Dual-Gate Approval</div>
                  <button
                    type="button"
                    onClick={applyQuickComposerStops}
                    className="text-[11px] font-mono text-[#0ECB81] hover:underline cursor-pointer"
                  >
                    Auto ±2.5% SL / 5% TP
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#848E9C] block">Market</span>
                    <select
                      value={draftMarket}
                      onChange={(e) => setDraftMarket(e.target.value as BinanceMarket)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-[#F8FAFC]"
                    >
                      <option value="SPOT">SPOT</option>
                      <option value="FUTURES">FUTURES (USDT-M)</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-[#848E9C] block">Symbol</span>
                    <select
                      value={draftSymbol}
                      onChange={(e) => setDraftSymbol(e.target.value)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-[#F8FAFC]"
                    >
                      {cryptos.map((c) => (
                        <option key={c.symbol} value={c.binanceSymbol}>
                          {c.binanceSymbol} (${formatPrice(c.price, c.decimals)})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-[#848E9C] block">Side</span>
                    <select
                      value={draftSide}
                      onChange={(e) => setDraftSide(e.target.value as OrderSide)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-[#F8FAFC]"
                    >
                      <option value="BUY">BUY / LONG</option>
                      <option value="SELL">SELL / SHORT</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-[#848E9C] block">Order Type</span>
                    <select
                      value={draftOrderType}
                      onChange={(e) => setDraftOrderType(e.target.value as OrderType)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-[#F8FAFC]"
                    >
                      <option value="MARKET">MARKET</option>
                      <option value="LIMIT">LIMIT (GTC)</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-[#848E9C] block">Notional (USDT)</span>
                    <input
                      type="number"
                      min={5}
                      step={5}
                      value={draftNotional}
                      onChange={(e) => setDraftNotional(e.target.value)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono tabular-nums text-[#F8FAFC]"
                    />
                  </label>

                  {draftOrderType === 'LIMIT' ? (
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#848E9C] block">Limit Price</span>
                      <input
                        type="number"
                        step="any"
                        placeholder={composerRefPrice ? String(composerRefPrice) : '0.00'}
                        value={draftLimitPrice}
                        onChange={(e) => setDraftLimitPrice(e.target.value)}
                        className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono tabular-nums text-[#F8FAFC]"
                      />
                    </label>
                  ) : draftMarket === 'FUTURES' ? (
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#848E9C] block">Leverage (x)</span>
                      <input
                        type="number"
                        min={1}
                        max={policy?.maxLeverage ?? 50}
                        value={draftLeverage}
                        onChange={(e) => setDraftLeverage(e.target.value)}
                        className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono tabular-nums text-[#F8FAFC]"
                      />
                    </label>
                  ) : (
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#848E9C] block">Margin</span>
                      <input
                        type="text"
                        readOnly
                        value="1x Spot"
                        className="w-full rounded-md border border-white/[0.06] bg-[#0B0E13]/60 px-2.5 py-1.5 font-mono text-[#6E7785]"
                      />
                    </label>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                  {draftMarket === 'FUTURES' && (
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#848E9C] block">Margin Mode</span>
                      <select
                        value={draftMarginMode}
                        onChange={(e) => setDraftMarginMode(e.target.value as MarginMode)}
                        className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-[#F8FAFC]"
                      >
                        <option value="ISOLATED">ISOLATED</option>
                        <option value="CROSS">CROSS</option>
                      </select>
                    </label>
                  )}
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#848E9C] block">Stop-Loss Price</span>
                    <input
                      type="number"
                      step="any"
                      placeholder="Required if SL policy ON"
                      value={draftSl}
                      onChange={(e) => setDraftSl(e.target.value)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono tabular-nums text-[#F8FAFC]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#848E9C] block">Take-Profit Price</span>
                    <input
                      type="number"
                      step="any"
                      placeholder="Optional"
                      value={draftTp}
                      onChange={(e) => setDraftTp(e.target.value)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono tabular-nums text-[#F8FAFC]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#848E9C] block">Setup Note</span>
                    <input
                      type="text"
                      maxLength={80}
                      placeholder="e.g. Breakout entry"
                      value={draftLabel}
                      onChange={(e) => setDraftLabel(e.target.value)}
                      className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-[#F8FAFC]"
                    />
                  </label>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowComposer(false)}
                    className="px-3 py-1.5 rounded-lg border border-white/[0.1] text-xs text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 rounded-lg bg-[#0ECB81] hover:bg-[#16DF90] text-[#04120C] text-xs font-semibold cursor-pointer"
                  >
                    Add to Approval Queue
                  </button>
                </div>
              </form>
            )}

            {/* Eligible Binance Approval Queue */}
            {eligibleQueue.length === 0 ? (
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-8 text-center space-y-3">
                <div className="text-sm font-medium text-[#F8FAFC]">No Binance orders queued for approval</div>
                <p className="text-xs text-[#848E9C] max-w-md mx-auto">
                  Promote Spot or Futures setups from the Level 1 Opportunity Scanner or stage a custom Binance ticket above.
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowComposer(true)}
                    className="px-3 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#16DF90] text-[#04120C] text-xs font-semibold cursor-pointer"
                  >
                    + Stage Custom Order
                  </button>
                  <button
                    type="button"
                    onClick={onGoToLevel1Scanner}
                    className="px-3 py-2 rounded-lg border border-white/[0.12] hover:bg-white/[0.05] text-xs text-[#CBD5E1] cursor-pointer"
                  >
                    Open Level 1 Scanner
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {eligibleQueue.map((item) => {
                  const val = validations[item.id];
                  const busy = busyItemIds[item.id];
                  const expanded = Boolean(expandedGates[item.id]);
                  const dispatched = dispatchedIds[item.id];
                  const ttlSec = val?.expiresAt ? Math.max(0, Math.floor((val.expiresAt - nowMs) / 1000)) : 0;
                  const tokenActive = Boolean(val?.approved && val.approvalId && ttlSec > 0);
                  const pair = cryptoMap.get(item.order.symbol);

                  return (
                    <div
                      key={item.id}
                      className={`rounded-lg border bg-[#06070A] overflow-hidden ${
                        tokenActive
                          ? 'border-[#0ECB81]/50'
                          : val && !val.approved
                            ? 'border-[#F6465D]/35'
                            : 'border-white/[0.07]'
                      }`}
                    >
                      <div className="p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                            <span className="font-semibold text-[#F8FAFC]">{item.order.symbol}</span>
                            <span className={item.order.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                              {item.order.market} {item.order.side}
                              {item.order.market === 'FUTURES' ? ` ${item.order.leverage}x` : ''}
                            </span>
                            <span className="text-[#6E7785]">{item.order.orderType}</span>
                            {item.order.stopLoss && (
                              <span className="text-[#9DA7B5]">SL ${item.order.stopLoss}</span>
                            )}
                            {item.order.takeProfit && (
                              <span className="text-[#9DA7B5]">TP ${item.order.takeProfit}</span>
                            )}
                            {dispatched && (
                              <span className="text-[#0ECB81]">
                                · {dispatched.testOnly ? 'TEST PASSED' : `SENT #${dispatched.orderId ?? 'OK'}`}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[#CBD5E1] truncate">{item.label}</div>
                          <div className="text-[11px] font-mono tabular-nums text-[#6E7785]">
                            {item.subtitle}
                            {pair ? ` · Ref $${formatPrice(pair.price, pair.decimals)}` : ''}
                          </div>
                        </div>

                        {/* Size + Gate Statuses + Actions */}
                        <div className="flex flex-wrap items-center gap-3 shrink-0">
                          <label className="flex items-center gap-1 rounded-md border border-white/[0.1] bg-[#0B0E13] px-2 py-1 text-[11px] font-mono">
                            <span className="text-[#6E7785]">$</span>
                            <input
                              type="number"
                              min={5}
                              step={10}
                              value={item.order.notionalUsdt}
                              onChange={(e) => {
                                const n = Number(e.target.value);
                                if (Number.isFinite(n) && n >= 0) {
                                  setNotionalOverrides((prev) => ({ ...prev, [item.id]: n }));
                                  setValidations((prev) => {
                                    const next = { ...prev };
                                    delete next[item.id];
                                    return next;
                                  });
                                }
                              }}
                              className="w-16 bg-transparent text-[#F8FAFC] tabular-nums text-right focus:outline-none"
                            />
                          </label>

                          {/* Gate 1 & Gate 2 inline badges (non-pill flat text + icon) */}
                          <button
                            type="button"
                            onClick={() => setExpandedGates((p) => ({ ...p, [item.id]: !expanded }))}
                            className="inline-flex items-center gap-2.5 text-[11px] font-mono cursor-pointer px-2 py-1 rounded-md hover:bg-white/[0.04]"
                            title="Toggle dual-gate check breakdown"
                          >
                            <span
                              className={`inline-flex items-center gap-1 ${
                                !val
                                  ? 'text-[#6E7785]'
                                  : val.exchangeGate.passed
                                    ? 'text-[#0ECB81]'
                                    : 'text-[#F6465D]'
                              }`}
                            >
                              {val ? (
                                val.exchangeGate.passed ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <XCircle className="w-3.5 h-3.5" />
                                )
                              ) : null}
                              EX:{!val ? '—' : val.exchangeGate.passed ? 'PASS' : 'FAIL'}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 ${
                                !val
                                  ? 'text-[#6E7785]'
                                  : val.riskGate.passed
                                    ? 'text-[#0ECB81]'
                                    : 'text-[#F6465D]'
                              }`}
                            >
                              {val ? (
                                val.riskGate.passed ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <XCircle className="w-3.5 h-3.5" />
                                )
                              ) : null}
                              RK:{!val ? '—' : val.riskGate.passed ? 'PASS' : 'FAIL'}
                            </span>
                            {val && (expanded ? <ChevronDown className="w-3.5 h-3.5 text-[#848E9C]" /> : <ChevronRight className="w-3.5 h-3.5 text-[#848E9C]" />)}
                          </button>

                          <button
                            type="button"
                            disabled={Boolean(busy) || !authenticated}
                            onClick={() => void handleValidateItem(item)}
                            className="px-2.5 py-1.5 rounded-md border border-white/[0.12] hover:border-[#0ECB81]/50 disabled:opacity-40 text-xs text-[#EAECEF] cursor-pointer"
                          >
                            {busy === 'validating' ? 'Checking…' : tokenActive ? `Re-Check (${ttlSec}s)` : 'Validate'}
                          </button>

                          <button
                            type="button"
                            disabled={Boolean(busy) || !tokenActive || killActive || !authenticated}
                            onClick={() => void handleExecuteItem(item, false)}
                            className="px-3 py-1.5 rounded-md bg-[#0ECB81] hover:bg-[#16DF90] disabled:opacity-35 text-[#04120C] text-xs font-semibold cursor-pointer"
                          >
                            {busy === 'executing'
                              ? 'Sending…'
                              : execMode === 'LIVE'
                                ? 'Approve & Send'
                                : 'Approve Test'}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleRemoveItem(item)}
                            aria-label="Remove from queue"
                            className="p-1.5 rounded-md text-[#6E7785] hover:text-[#F6465D] hover:bg-white/[0.04] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Expandable Gate-by-Gate Breakdown */}
                      {val && expanded && (
                        <div className="border-t border-white/[0.06] bg-[#0B0E13]/70 p-3.5 grid grid-cols-1 lg:grid-cols-2 gap-4 text-[11px]">
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between font-mono text-[#CBD5E1] pb-1 border-b border-white/[0.06]">
                              <span>GATE 1 · EXCHANGE INTEGRATION</span>
                              <span className={val.exchangeGate.passed ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                                {val.exchangeGate.summary}
                              </span>
                            </div>
                            {val.exchangeGate.checks.map((c) => (
                              <div key={c.id} className="flex items-start justify-between gap-2 py-0.5">
                                <span className={c.passed ? 'text-[#9DA7B5]' : 'text-[#FECACA]'}>
                                  {c.passed ? '✓' : '✕'} {c.label}
                                </span>
                                <span className="font-mono text-right text-[#6E7785]">{c.detail}</span>
                              </div>
                            ))}
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between font-mono text-[#CBD5E1] pb-1 border-b border-white/[0.06]">
                              <span>GATE 2 · RISK CONTROL</span>
                              <span className={val.riskGate.passed ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                                {val.riskGate.summary}
                              </span>
                            </div>
                            {val.riskGate.checks.map((c) => (
                              <div key={c.id} className="flex items-start justify-between gap-2 py-0.5">
                                <span className={c.passed ? 'text-[#9DA7B5]' : 'text-[#FECACA]'}>
                                  {c.passed ? '✓' : '✕'} {c.label}
                                </span>
                                <span className="font-mono text-right text-[#6E7785]">{c.detail}</span>
                              </div>
                            ))}
                          </div>

                          {val.approved && val.approvalId && (
                            <div className="lg:col-span-2 pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 font-mono text-[#0ECB81]">
                              <span>
                                Approval Token: {val.approvalId} · Qty {val.exchangeGate.computedQty} {item.order.symbol} @ ~${val.exchangeGate.livePrice}
                              </span>
                              <span>{ttlSec > 0 ? `Valid ${ttlSec}s` : 'Expired — click Validate'}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Non-Binance Queued Items Notice */}
            {nonBinanceQueue.length > 0 && (
              <div className="rounded-lg border border-white/[0.06] bg-[#06070A] p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#9DA7B5]">
                    Non-Binance Setups Excluded from Automated Routing ({nonBinanceQueue.length})
                  </span>
                  <button
                    type="button"
                    onClick={onGoToLevel2Orders}
                    className="text-[11px] text-[#38BDF8] hover:underline cursor-pointer"
                  >
                    Manage in Level 2 →
                  </button>
                </div>
                <div className="divide-y divide-white/[0.05] text-[11px]">
                  {nonBinanceQueue.map((item) => (
                    <div key={item.id} className="py-1.5 flex items-center justify-between gap-3">
                      <span className="font-mono text-[#CBD5E1]">{item.label}</span>
                      <span className="text-[#6E7785]">{item.ineligibleReason}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ==================== STAGE 3.4: EXECUTION AUDIT ==================== */}
        {activeStage === 'audit' && (
          <div className="p-4 sm:p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-white/[0.07]">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
                  3.4 · Binance Execution &amp; Gate Audit Log
                </h2>
                <p className="text-xs text-[#848E9C] mt-0.5">
                  Server-recorded trail of dual-gate approvals, rejected orders, dry-run tests, live fills, automated runs, and kill-switch events.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {authenticated && (
                  <button
                    type="button"
                    onClick={async () => {
                      setAuditLoading(true);
                      const res = await binanceApi.getAudit();
                      if (res.ok) {
                        setAuditEntries(res.data.entries);
                        setQuotas(res.data.quotas);
                      }
                      setAuditLoading(false);
                    }}
                    disabled={auditLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#06070A] hover:bg-white/[0.05] text-xs text-[#EAECEF] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExportAuditCsv}
                  disabled={filteredAudit.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#06070A] hover:bg-white/[0.05] disabled:opacity-40 text-xs text-[#EAECEF] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
              </div>
            </div>

            {!authenticated ? (
              <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-8 text-center space-y-3">
                <Lock className="w-6 h-6 text-[#848E9C] mx-auto" />
                <div className="text-sm font-medium text-[#F8FAFC]">Operator Gate Locked</div>
                <p className="text-xs text-[#848E9C]">
                  Unlock Stage 3.1 to inspect server-side Binance execution logs and dual-gate check records.
                </p>
                <button
                  type="button"
                  onClick={() => onStageChange('exchange')}
                  className="px-3.5 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#16DF90] text-[#04120C] text-xs font-semibold cursor-pointer"
                >
                  Unlock in Stage 3.1
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono tabular-nums">
                  {[
                    { label: 'Total Events', val: auditStats.total, color: 'text-[#F8FAFC]' },
                    { label: 'Live Fills', val: auditStats.live, color: 'text-[#0ECB81]' },
                    { label: 'Auto-Executed', val: auditStats.auto, color: 'text-[#38BDF8]' },
                    { label: 'Test Dry-Runs', val: auditStats.testOk, color: 'text-[#7DD3FC]' },
                    { label: 'Blocked / Errors', val: auditStats.blocked + auditStats.errors, color: auditStats.blocked + auditStats.errors > 0 ? 'text-[#F6465D]' : 'text-[#848E9C]' },
                  ].map((k) => (
                    <div key={k.label} className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3">
                      <div className="font-sans text-[11px] text-[#848E9C]">{k.label}</div>
                      <div className={`mt-1 text-base font-semibold ${k.color}`}>{k.val}</div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        ['ALL', 'All'],
                        ['LIVE', 'Live'],
                        ['AUTO', 'Auto'],
                        ['TEST_OK', 'Test OK'],
                        ['BLOCKED', 'Blocked'],
                        ['ERROR', 'Errors'],
                        ['OTHER', 'Policy / Kill'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setAuditFilter(id)}
                        className={`px-2.5 py-1 rounded-md border text-[11px] cursor-pointer transition-colors ${
                          auditFilter === id
                            ? 'border-[#0ECB81]/50 bg-[#071F16] text-[#0ECB81]'
                            : 'border-white/[0.07] bg-[#06070A] text-[#848E9C] hover:text-[#EAECEF]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="relative w-full md:w-64">
                    <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder="Filter symbol, orderId…"
                      className="w-full rounded-lg border border-white/[0.09] bg-[#06070A] pl-8 pr-3 py-1.5 text-xs text-[#F8FAFC] placeholder:text-[#4B5563] focus:outline-none focus:border-[#0ECB81]/50"
                    />
                  </div>
                </div>

                {filteredAudit.length === 0 ? (
                  <div className="rounded-lg border border-white/[0.07] bg-[#06070A] py-8 text-center text-xs text-[#6E7785]">
                    No audit entries match the current filter. Validate or execute an order in Stage 3.3 to populate the trail.
                  </div>
                ) : (
                  <div className="rounded-lg border border-white/[0.07] bg-[#06070A] overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-white/[0.06] text-[11px] text-[#6E7785]">
                          <th className="py-2.5 px-3 font-medium">Time</th>
                          <th className="py-2.5 px-3 font-medium">Env</th>
                          <th className="py-2.5 px-3 font-medium">Action</th>
                          <th className="py-2.5 px-3 font-medium">Order</th>
                          <th className="py-2.5 px-3 font-medium">Status</th>
                          <th className="py-2.5 px-3 font-medium">Summary</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                        {filteredAudit.map((entry) => {
                          const isOpen = expandedAuditId === entry.id;
                          const hasDetails = Boolean(entry.exchangeChecks || entry.riskChecks || entry.protectiveOrders);
                          return (
                            <React.Fragment key={entry.id}>
                              <tr
                                onClick={() => hasDetails && setExpandedAuditId(isOpen ? null : entry.id)}
                                className={hasDetails ? 'hover:bg-white/[0.03] cursor-pointer' : ''}
                              >
                                <td className="py-2.5 px-3 text-[#848E9C] whitespace-nowrap">
                                  {formatDateTime(entry.timestamp)}
                                </td>
                                <td className="py-2.5 px-3 text-[11px] text-[#9DA7B5] uppercase">{entry.env}</td>
                                <td className="py-2.5 px-3 text-[#F8FAFC] whitespace-nowrap">
                                  {entry.action}
                                  {entry.automated ? ' · AUTO' : ''}
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap text-[#CBD5E1]">
                                  {entry.symbol ? `${entry.market ?? ''} ${entry.side ?? ''} ${entry.symbol}` : '—'}
                                </td>
                                <td
                                  className={`py-2.5 px-3 whitespace-nowrap font-medium ${
                                    entry.status === 'OK'
                                      ? 'text-[#0ECB81]'
                                      : entry.status === 'TEST_OK'
                                        ? 'text-[#38BDF8]'
                                        : entry.status === 'BLOCKED'
                                          ? 'text-[#F0B90B]'
                                          : 'text-[#F6465D]'
                                  }`}
                                >
                                  {entry.status}
                                </td>
                                <td className="py-2.5 px-3 font-sans text-[#9DA7B5] max-w-md truncate">
                                  {entry.summary}
                                </td>
                              </tr>
                              {isOpen && hasDetails && (
                                <tr className="bg-[#0B0E13]">
                                  <td colSpan={6} className="p-3.5 text-[11px]">
                                    <div className="flex flex-wrap gap-x-5 gap-y-1 text-[#848E9C] pb-2 mb-2 border-b border-white/[0.06]">
                                      <span>ID: {entry.id}</span>
                                      {entry.binanceOrderId && <span>Binance Order: #{entry.binanceOrderId}</span>}
                                      {entry.clientOrderId && <span>Client ID: {entry.clientOrderId}</span>}
                                      {entry.notionalUsdt !== undefined && <span>Notional: ${entry.notionalUsdt.toFixed(2)}</span>}
                                      {entry.avgPrice !== undefined && <span>Avg Price: ${entry.avgPrice.toFixed(4)}</span>}
                                    </div>
                                    {entry.protectiveOrders && entry.protectiveOrders.length > 0 && (
                                      <div className="mb-2 text-[#A7F3D0]">
                                        Protective orders:{' '}
                                        {entry.protectiveOrders
                                          .map((po) => `${po.type} @ $${po.price} (${po.status}${po.orderId ? ` #${po.orderId}` : ''})`)
                                          .join(' · ')}
                                      </div>
                                    )}
                                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                      {entry.exchangeChecks && (
                                        <div className="space-y-1">
                                          <div className="text-[#CBD5E1] font-semibold">Exchange Checks</div>
                                          {entry.exchangeChecks.map((c) => (
                                            <div key={c.id} className="flex justify-between gap-2">
                                              <span className={c.passed ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                                                {c.passed ? '✓' : '✕'} {c.label}
                                              </span>
                                              <span className="text-[#6E7785] text-right">{c.detail}</span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                      {entry.riskChecks && (
                                        <div className="space-y-1">
                                          <div className="text-[#CBD5E1] font-semibold">Risk Checks</div>
                                          {entry.riskChecks.map((c) => (
                                            <div key={c.id} className="flex justify-between gap-2">
                                              <span className={c.passed ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                                                {c.passed ? '✓' : '✕'} {c.label}
                                              </span>
                                              <span className="text-[#6E7785] text-right">{c.detail}</span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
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
              </>
            )}

            <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E7785]">
              <span>Quick jump to trading desks:</span>
              <div className="flex flex-wrap items-center gap-3">
                {(
                  [
                    ['futures', 'Futures'],
                    ['spot', 'Spot'],
                    ['p2p', 'P2P'],
                    ['finance', 'Finance'],
                  ] as const
                ).map(([mod, label]) => (
                  <button
                    key={mod}
                    type="button"
                    onClick={() => onJumpToModule(mod)}
                    className="text-[#9DA7B5] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
