import React, { useEffect, useMemo, useState } from 'react';
import {
  Cpu,
  Layers,
  Pause,
  Play,
  Radar,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { ModuleId } from '../types/trading';
import { TradingStore } from '../store/useTradingStore';
import { Level1Pipeline, Level1Stage } from './operations/Level1Pipeline';
import { Level2Pipeline, Level2Stage } from './operations/Level2Pipeline';
import { Level3Pipeline, Level3Stage } from './operations/Level3Pipeline';
import { ErrorBoundary } from './ErrorBoundary';
import { captureError } from '../utils/errorCollector';
import { formatMoney, formatTimeShort, formatTimeWithSeconds, getLocalTimeZoneInfo } from '../utils/format';

interface OperationsCenterProps {
  store: TradingStore;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

const QUEUE_STORAGE_KEY = 'tup_ops_level2_queue_v1';

export const OperationsCenter: React.FC<OperationsCenterProps> = ({ store, onJumpToModule }) => {
  const {
    aiSignals,
    futuresPositions,
    p2pAds,
    p2pOrders,
    metrics,
    riskSettings,
    displayCurrency,
    hideBalances,
    isLiveFeed,
    setIsLiveFeed,
    isScanning,
    lastScanAt,
    triggerDeepScan,
  } = store;

  const [activeLevel, setActiveLevel] = useState<1 | 2 | 3>(3);
  const [level1Stage, setLevel1Stage] = useState<Level1Stage>('collect');
  const [level2Stage, setLevel2Stage] = useState<Level2Stage>('ads');
  const [level3Stage, setLevel3Stage] = useState<Level3Stage>('exchange');
  const [localNow, setLocalNow] = useState<number>(() => Date.now());
  const tzInfo = useMemo(() => getLocalTimeZoneInfo(), []);

  useEffect(() => {
    const id = window.setInterval(() => setLocalNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const [riskPct, setRiskPct] = useState<number>(Math.min(3, Math.max(0.5, riskSettings.maxRiskPerTradePct || 1.5)));
  const [queuedSignalIds, setQueuedSignalIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
      }
    } catch (err) {
      captureError({
        error: err,
        source: 'storage',
        severity: 'warning',
        module: 'operations-queue',
        message: 'Corrupted signal queue was reset.',
      });
    }
    return aiSignals.slice(0, 2).map((s) => s.id);
  });

  useEffect(() => {
    try {
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queuedSignalIds));
    } catch (err) {
      captureError({
        error: err,
        source: 'storage',
        severity: 'warning',
        module: 'operations-queue',
        message: 'Unable to persist signal queue.',
      });
    }
  }, [queuedSignalIds]);

  const queuedSignals = useMemo(() => {
    const idSet = new Set(queuedSignalIds);
    return aiSignals.filter((sig) => idSet.has(sig.id));
  }, [aiSignals, queuedSignalIds]);

  const handleToggleQueueSignal = (sigId: string) => {
    setQueuedSignalIds((prev) => (prev.includes(sigId) ? prev.filter((id) => id !== sigId) : [...prev, sigId]));
  };

  const handleClearQueue = () => setQueuedSignalIds([]);

  const myOnlineAdsCount = useMemo(
    () => p2pAds.filter((a) => a.isMine && a.active !== false).length,
    [p2pAds]
  );

  const openP2pOrders = useMemo(
    () =>
      p2pOrders.filter(
        (o) => o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_RELEASE' || o.status === 'DISPUTED'
      ),
    [p2pOrders]
  );

  const activeAlertsCount = useMemo(
    () =>
      store.spotAlerts.filter((a) => a.status === 'ACTIVE').length +
      store.stockAlerts.filter((a) => a.status === 'ACTIVE').length,
    [store.spotAlerts, store.stockAlerts]
  );

  const highConfSignalsCount = useMemo(
    () => aiSignals.filter((s) => s.confidence >= 68).length,
    [aiSignals]
  );

  const binanceQueuedCount = useMemo(
    () => queuedSignals.filter((s) => s.market === 'SPOT' || s.market === 'FUTURES').length,
    [queuedSignals]
  );

  return (
    <div className="space-y-5">
      {/* Ocean-Teal Header Banner */}
      <section className="rounded-xl border border-[#123B4D] bg-[#061820] px-5 py-4 sm:px-6 sm:py-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.12em] text-[#7DD3FC]">
              <Layers className="w-3.5 h-3.5 shrink-0" strokeWidth={1.9} />
              <span>Operations Pipeline</span>
              <span className="text-[#38BDF8]/40" aria-hidden="true">·</span>
              <span>3-Level Architecture</span>
            </div>
            <h1 className="mt-1 font-display text-xl sm:text-2xl font-bold tracking-tight text-[#F8FAFC]">
              Operations Pipeline · 3-Level Command
            </h1>
            <p className="mt-1 text-xs sm:text-[13px] text-[#94A3B8] max-w-2xl">
              End-to-end command from market intelligence and desk ledger operations to dual-gate Binance exchange approval and automated direct execution.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="text-xs font-mono tabular-nums text-[#94A3B8] flex flex-wrap items-center gap-2 pr-1">
              <span
                className={
                  !isLiveFeed
                    ? 'text-[#F59E0B]'
                    : store.binanceFeedStatus === 'live'
                      ? 'text-[#0ECB81]'
                      : 'text-[#7DD3FC]'
                }
              >
                {!isLiveFeed
                  ? 'Feed paused'
                  : store.binanceFeedStatus === 'live'
                    ? `Binance ${store.binanceEnv.toUpperCase()} live`
                    : 'Connecting Binance…'}
              </span>
              <span className="text-white/20" aria-hidden="true">·</span>
              <span className="text-[#EAECEF]" title={`${tzInfo.iana} (${tzInfo.offsetLabel})`}>
                {formatTimeWithSeconds(localNow)} {tzInfo.shortName}
              </span>
              <span className="text-white/20" aria-hidden="true">·</span>
              <span>Scan {formatTimeShort(lastScanAt)}</span>
            </div>

            <button
              type="button"
              onClick={() => setIsLiveFeed(!isLiveFeed)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.12] bg-[#0B0E13]/80 hover:bg-white/[0.06] text-xs font-medium text-[#EAECEF] transition-colors cursor-pointer"
            >
              {isLiveFeed ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {isLiveFeed ? 'Pause' : 'Resume'}
            </button>

            <button
              type="button"
              onClick={() => onJumpToModule('autopilot')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#0ECB81]/40 bg-[#0ECB81]/10 hover:bg-[#0ECB81]/20 text-xs font-semibold text-[#D1FAE5] transition-colors cursor-pointer"
            >
              <Cpu className="w-3.5 h-3.5 text-[#0ECB81]" strokeWidth={1.9} />
              24/7 Autopilot →
            </button>

            <button
              type="button"
              onClick={triggerDeepScan}
              disabled={isScanning}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] disabled:opacity-60 text-[#041016] text-xs font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
              {isScanning ? 'Scanning…' : 'Run Deep Scan'}
            </button>
          </div>
        </div>
      </section>

      {/* 3-Level Selector Bar */}
      <section aria-label="Operations pipeline levels" className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setActiveLevel(1)}
          className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
            activeLevel === 1
              ? 'border-[#38BDF8]/50 bg-[#081C26]'
              : 'border-white/[0.07] bg-[#0B0E13] hover:border-white/[0.14]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[#38BDF8]">
              <Radar className="w-3.5 h-3.5" strokeWidth={1.9} />
              Level 1
            </span>
            <span className="text-[11px] font-mono tabular-nums text-[#0ECB81]">4 / 4 Stages</span>
          </div>
          <div className="mt-1.5 font-display text-[15px] font-semibold text-[#F8FAFC]">
            Market Intelligence
          </div>
          <div className="mt-1 text-xs text-[#848E9C]">
            Collect · Monitor · Opportunity · Chart
          </div>
          <div className="mt-2.5 pt-2.5 border-t border-white/[0.06] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#9DA7B5]">
            <span>{store.cryptos.length + store.stocks.length} assets · {activeAlertsCount} alerts</span>
            <span>{highConfSignalsCount} high-conf</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveLevel(2)}
          className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
            activeLevel === 2
              ? 'border-[#F0B90B]/55 bg-[#1B1506]'
              : 'border-white/[0.07] bg-[#0B0E13] hover:border-white/[0.14]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[#F0B90B]">
              <Zap className="w-3.5 h-3.5" strokeWidth={1.9} />
              Level 2
            </span>
            <span className="text-[11px] font-mono tabular-nums text-[#0ECB81]">5 / 5 Stages</span>
          </div>
          <div className="mt-1.5 font-display text-[15px] font-semibold text-[#F8FAFC]">
            Desk Execution &amp; Ledger
          </div>
          <div className="mt-1 text-xs text-[#848E9C]">
            P2P Ads · Orders · Balance · PnL · Record
          </div>
          <div className="mt-2.5 pt-2.5 border-t border-white/[0.06] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#9DA7B5]">
            <span>{myOnlineAdsCount} ads · {openP2pOrders.length + futuresPositions.length} active</span>
            <span>{queuedSignals.length} queued</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveLevel(3)}
          className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
            activeLevel === 3
              ? 'border-[#0ECB81]/50 bg-[#071F16]'
              : 'border-white/[0.07] bg-[#0B0E13] hover:border-white/[0.14]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[#0ECB81]">
              <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.9} />
              Level 3
            </span>
            <span className="text-[11px] font-mono tabular-nums text-[#0ECB81]">4 / 4 Stages</span>
          </div>
          <div className="mt-1.5 font-display text-[15px] font-semibold text-[#F8FAFC]">
            Binance Auto-Execution
          </div>
          <div className="mt-1 text-xs text-[#848E9C]">
            Exchange · Risk Gate · Approval · Audit
          </div>
          <div className="mt-2.5 pt-2.5 border-t border-white/[0.06] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#9DA7B5]">
            <span>{binanceQueuedCount} Binance queued</span>
            <span className={metrics.netPnlToday >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
              {formatMoney(metrics.netPnlToday, displayCurrency, { signed: true, hide: hideBalances, compact: true })}
            </span>
          </div>
        </button>
      </section>

      {/* LEVEL 1: Full 4-Stage Pipeline */}
      {activeLevel === 1 && (
        <ErrorBoundary scope="inline" moduleName="Level 1 Pipeline" resetKey={level1Stage}>
          <Level1Pipeline
            store={store}
            activeStage={level1Stage}
            onStageChange={setLevel1Stage}
            queuedSignalIds={queuedSignalIds}
            onToggleQueueSignal={handleToggleQueueSignal}
            onJumpToModule={onJumpToModule}
            onGoToLevel2={() => {
              setActiveLevel(2);
              setLevel2Stage('orders');
            }}
          />
        </ErrorBoundary>
      )}

      {/* LEVEL 2: Full 5-Stage Desk Execution & Accounting Pipeline */}
      {activeLevel === 2 && (
        <ErrorBoundary scope="inline" moduleName="Level 2 Pipeline" resetKey={level2Stage}>
          <Level2Pipeline
            store={store}
            activeStage={level2Stage}
            onStageChange={setLevel2Stage}
            queuedSignals={queuedSignals}
            onToggleQueueSignal={handleToggleQueueSignal}
            onClearQueue={handleClearQueue}
            riskPct={riskPct}
            onRiskPctChange={setRiskPct}
            onJumpToModule={onJumpToModule}
            onGoToLevel1Scanner={() => {
              setActiveLevel(1);
              setLevel1Stage('opportunity');
            }}
            onGoToLevel3={() => {
              setActiveLevel(3);
              setLevel3Stage('approval');
            }}
          />
        </ErrorBoundary>
      )}

      {/* LEVEL 3: Exchange Integration, Risk Control, Approval & Automated Binance Execution */}
      {activeLevel === 3 && (
        <ErrorBoundary scope="inline" moduleName="Level 3 Binance Execution" resetKey={level3Stage}>
          <Level3Pipeline
            store={store}
            activeStage={level3Stage}
            onStageChange={setLevel3Stage}
            queuedSignals={queuedSignals}
            onToggleQueueSignal={handleToggleQueueSignal}
            onJumpToModule={onJumpToModule}
            onGoToLevel1Scanner={() => {
              setActiveLevel(1);
              setLevel1Stage('opportunity');
            }}
            onGoToLevel2Orders={() => {
              setActiveLevel(2);
              setLevel2Stage('orders');
            }}
          />
        </ErrorBoundary>
      )}
    </div>
  );
};
