import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  FileSpreadsheet,
  Layers,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { DisplayCurrency, ModuleId, TradeCategory } from '../types/trading';
import { TradingStore } from '../store/useTradingStore';
import { getOperatorToken } from '../services/binanceClient';
import { HoldingsOverviewPanel } from './finance/HoldingsOverviewPanel';
import { PnlFeesPanels } from './finance/PnlFeesPanels';
import { CurrencyConverterPanel } from './finance/CurrencyConverterPanel';
import {
  CustomFeeEntry,
  FxRateMode,
  buildFeeAnalytics,
  buildPnlAnalytics,
  buildUnifiedHoldings,
  computeLiveKesRates,
  formatDualMoney,
  formatKesVal,
  loadCustomFees,
  loadFxPref,
  pickActiveKesRate,
  saveCustomFees,
  saveFxPref,
} from '../utils/portfolioEngine';
import { loadMpesaRecords } from '../utils/mpesa';
import {
  downloadCsv,
  formatDateTime,
  formatPct,
  formatTimeWithSeconds,
  safeIsoDate,
} from '../utils/format';

interface FinanceManagerProps {
  store: TradingStore;
  onJumpToModule?: (mod: ModuleId, symbol?: string) => void;
}

type FinanceTab = 'holdings' | 'pnl' | 'fees' | 'fx' | 'ledger';

const TABS: Array<{
  id: FinanceTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'holdings', label: 'Holdings', icon: Layers },
  { id: 'pnl', label: 'P/L Analytics', icon: TrendingUp },
  { id: 'fees', label: 'Fees & Costs', icon: Receipt },
  { id: 'fx', label: 'KSh / USDT FX', icon: ArrowLeftRight },
  { id: 'ledger', label: 'Trade Ledger', icon: FileSpreadsheet },
];

const CURRENCIES: DisplayCurrency[] = ['USDT', 'KES', 'USD'];

export const FinanceManager: React.FC<FinanceManagerProps> = ({ store, onJumpToModule }) => {
  const {
    metrics,
    cashUsdt,
    spotHoldings,
    stockHoldings,
    futuresPositions,
    p2pAds,
    p2pOrders,
    cryptoMap,
    stockMap,
    tradeHistory,
    displayCurrency,
    setDisplayCurrency,
    hideBalances,
    transferFunds,
    closeFuturesPosition,
    resetDemoAccount,
    binanceEnv,
    binanceSyncedAt,
    isAccountSyncedToBinance,
    syncBinanceAccount,
  } = store;

  const [activeTab, setActiveTab] = useState<FinanceTab>('holdings');
  const [pnlScope, setPnlScope] = useState<'today' | 'all'>('all');

  // Persisted FX conversion mode & custom rate
  const [fxPref, setFxPref] = useState<{ mode: FxRateMode; customRate: number }>(() =>
    loadFxPref()
  );

  // Persisted custom/other fees
  const [customFees, setCustomFees] = useState<CustomFeeEntry[]>(() => loadCustomFees());

  // M-Pesa records loaded from shared P2P M-Pesa ledger storage
  const mpesaRecords = useMemo(() => loadMpesaRecords(p2pOrders), [p2pOrders]);

  // Trade Ledger filters
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | TradeCategory>('ALL');
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | 'WIN' | 'LOSS'>('ALL');
  const [envFilter, setEnvFilter] = useState<'ALL' | 'demo' | 'testnet' | 'mainnet'>('ALL');
  const [search, setSearch] = useState('');

  // Modals & Binance sync
  const [syncing, setSyncing] = useState(false);
  const [transferModal, setTransferModal] = useState<'DEPOSIT' | 'WITHDRAW' | null>(null);
  const [transferAmt, setTransferAmt] = useState('5000');
  const [transferNote, setTransferNote] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);

  const hasOperatorSession = Boolean(getOperatorToken());
  const jump = (mod: ModuleId, symbol?: string) => {
    onJumpToModule?.(mod, symbol);
  };

  // ---------------- LIVE FX RATES ----------------
  const liveRates = useMemo(
    () => computeLiveKesRates(p2pAds, fxPref.customRate),
    [p2pAds, fxPref.customRate]
  );
  const activeKesRate = useMemo(
    () => pickActiveKesRate(liveRates, fxPref.mode),
    [liveRates, fxPref.mode]
  );

  const handleChangeFxMode = (mode: FxRateMode) => {
    setFxPref((prev) => {
      const next = { ...prev, mode };
      saveFxPref(next.mode, next.customRate);
      return next;
    });
  };

  const handleChangeCustomRate = (rate: number) => {
    setFxPref((prev) => {
      const next = { ...prev, customRate: rate };
      saveFxPref(next.mode, next.customRate);
      return next;
    });
  };

  // ---------------- UNIFIED PORTFOLIO ENGINE ----------------
  const holdingsData = useMemo(
    () =>
      buildUnifiedHoldings({
        cashUsdt,
        useBinanceEquity: metrics.useBinanceEquity,
        spotUsdtTotal: metrics.spotUsdtTotal,
        futuresWalletUsdt: metrics.futuresWalletUsdt,
        spotHoldings,
        stockHoldings,
        futuresPositions,
        p2pOrders,
        cryptoMap,
        stockMap,
        tradeHistory,
      }),
    [
      cashUsdt,
      metrics.useBinanceEquity,
      metrics.spotUsdtTotal,
      metrics.futuresWalletUsdt,
      spotHoldings,
      stockHoldings,
      futuresPositions,
      p2pOrders,
      cryptoMap,
      stockMap,
      tradeHistory,
    ]
  );

  const pnlSummary = useMemo(
    () =>
      buildPnlAnalytics({
        scope: pnlScope,
        tradeHistory,
        holdings: holdingsData.rows,
        stockMap,
        isAccountSyncedToBinance,
        totalEquityUsdt: metrics.totalEquity,
      }),
    [
      pnlScope,
      tradeHistory,
      holdingsData.rows,
      stockMap,
      isAccountSyncedToBinance,
      metrics.totalEquity,
    ]
  );

  const feeSummary = useMemo(
    () =>
      buildFeeAnalytics({
        tradeHistory,
        futuresPositions,
        cryptoMap,
        stockMap,
        mpesaRecords,
        customFees,
        kesRate: activeKesRate,
      }),
    [tradeHistory, futuresPositions, cryptoMap, stockMap, mpesaRecords, customFees, activeKesRate]
  );

  const handleAddCustomFee = (entry: Omit<CustomFeeEntry, 'id' | 'timestamp'>) => {
    const item: CustomFeeEntry = {
      ...entry,
      id: `fee-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
    };
    setCustomFees((prev) => {
      const next = [item, ...prev];
      saveCustomFees(next);
      return next;
    });
  };

  const handleDeleteCustomFee = (id: string) => {
    setCustomFees((prev) => {
      const next = prev.filter((f) => f.id !== id);
      saveCustomFees(next);
      return next;
    });
  };

  const handleManualSync = async () => {
    if (!getOperatorToken() || syncing) return;
    setSyncing(true);
    try {
      await syncBinanceAccount(false, true);
    } catch {
      // Transient network error handled gracefully
    } finally {
      setSyncing(false);
    }
  };

  const filteredLedger = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tradeHistory.filter((t) => {
      if (categoryFilter !== 'ALL' && t.category !== categoryFilter) return false;
      if (outcomeFilter !== 'ALL' && t.outcome !== outcomeFilter) return false;
      const rowEnv = t.env ?? 'demo';
      if (envFilter !== 'ALL' && rowEnv !== envFilter) return false;
      if (!q) return true;
      return (
        t.symbol.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        (t.orderId ?? '').toLowerCase().includes(q) ||
        (t.note ?? '').toLowerCase().includes(q)
      );
    });
  }, [tradeHistory, categoryFilter, outcomeFilter, envFilter, search]);

  const handleExportLedgerCsv = () => {
    downloadCsv(
      `trading-ultimate-pro-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'ID',
        'Timestamp',
        'Environment',
        'Source',
        'Category',
        'Symbol',
        'Side',
        'Quantity',
        'Entry',
        'Exit',
        'Notional (USDT)',
        `Notional (KES @ ${activeKesRate.toFixed(2)})`,
        'Fee (USDT)',
        'Fee (KES)',
        'Realized PnL (USDT)',
        'Realized PnL (KES)',
        'Outcome',
        'Note',
      ],
      filteredLedger.map((t) => [
        t.id,
        safeIsoDate(t.timestamp),
        (t.env ?? 'demo').toUpperCase(),
        t.source ?? 'LOCAL',
        t.category,
        t.symbol,
        t.side,
        t.quantity,
        t.entryPrice,
        t.exitPrice ?? '',
        t.notional.toFixed(2),
        (t.notional * activeKesRate).toFixed(2),
        t.fee.toFixed(4),
        (t.fee * activeKesRate).toFixed(2),
        t.realizedPnl.toFixed(2),
        (t.realizedPnl * activeKesRate).toFixed(2),
        t.outcome,
        t.note ?? '',
      ])
    );
  };

  const handleTransferSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferModal) return;
    const ok = transferFunds(
      transferModal,
      parseFloat(transferAmt) || 0,
      transferNote.trim() || undefined
    );
    if (ok) {
      setTransferModal(null);
      setTransferNote('');
    }
  };

  // Hero Dual-Currency KPI formatters
  const eqDual = formatDualMoney(metrics.totalEquity, activeKesRate, displayCurrency, {
    hide: hideBalances,
  });
  const uplDual = formatDualMoney(metrics.unrealizedPnl, activeKesRate, displayCurrency, {
    signed: true,
    hide: hideBalances,
  });
  const rplDual = formatDualMoney(pnlSummary.grossRealizedUsdt, activeKesRate, displayCurrency, {
    signed: true,
    hide: hideBalances,
  });
  const feeDual = formatDualMoney(feeSummary.totalAllInUsdt, activeKesRate, displayCurrency, {
    hide: hideBalances,
  });
  const netAfterFeesDual = formatDualMoney(
    pnlSummary.grossRealizedUsdt + metrics.unrealizedPnl - feeSummary.totalAllInUsdt,
    activeKesRate,
    displayCurrency,
    { signed: true, hide: hideBalances }
  );

  const transferParsed = Math.max(0, parseFloat(transferAmt) || 0);
  const fxModeTag =
    fxPref.mode === 'reference'
      ? 'Ref'
      : fxPref.mode === 'p2p_mid'
        ? 'P2P Mid'
        : fxPref.mode === 'p2p_buy'
          ? 'P2P Buy'
          : fxPref.mode === 'p2p_sell'
            ? 'P2P Sell'
            : 'Custom';

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="rounded-xl border border-[#42260E] bg-[#1B1006] px-4 py-4 sm:px-5 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Wallet className="w-5 h-5 text-[#F0B90B]" />
            <h2 className="font-display text-lg font-bold text-[#F8FAFC]">
              Portfolio &amp; Financial Manager
            </h2>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                binanceEnv === 'mainnet'
                  ? 'bg-[#0ECB81]/12 text-[#0ECB81] border-[#0ECB81]/30'
                  : 'bg-[#38BDF8]/12 text-[#38BDF8] border-[#38BDF8]/30'
              }`}
            >
              BINANCE {binanceEnv === 'mainnet' ? 'LIVE' : binanceEnv.toUpperCase()}
              {isAccountSyncedToBinance ? ' · SYNCED' : ''}
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('fx')}
              title="Click to configure USDT/KSh conversion rate"
              className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-[#0ECB81]/12 text-[#0ECB81] border border-[#0ECB81]/25 hover:border-[#0ECB81]/50 transition-colors"
            >
              1 USDT = KSh {activeKesRate.toFixed(2)} ({fxModeTag})
            </button>
          </div>
          <p className="text-xs text-[#9DA7B5] mt-1">
            Cross-market holdings, realized &amp; unrealized P/L, trading commissions, M-Pesa tariffs &amp; live KSh/USDT valuation
            {binanceSyncedAt ? ` · Synced ${formatTimeWithSeconds(binanceSyncedAt)}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Primary Display Currency Switcher (synced globally!) */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#06070A] border border-white/[0.1]">
            {CURRENCIES.map((cur) => (
              <button
                key={cur}
                type="button"
                onClick={() => setDisplayCurrency(cur)}
                className={`px-2.5 py-1 text-[11px] font-mono font-semibold rounded-md transition-colors cursor-pointer ${
                  displayCurrency === cur
                    ? 'bg-[#F0B90B] text-[#06070A]'
                    : 'text-[#9DA7B5] hover:text-[#F8FAFC]'
                }`}
              >
                {cur === 'KES' ? 'KSh' : cur}
              </button>
            ))}
          </div>

          {hasOperatorSession && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleManualSync()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#38BDF8]/35 bg-[#38BDF8]/10 hover:bg-[#38BDF8]/20 text-xs font-medium text-[#BAE6FD] transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing…' : 'Sync'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setTransferAmt('5000');
              setTransferModal('DEPOSIT');
            }}
            className="px-3 py-1.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
          >
            Deposit
          </button>
          <button
            type="button"
            onClick={() => {
              setTransferAmt('2500');
              setTransferModal('WITHDRAW');
            }}
            className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-[#EAECEF] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            Withdraw
          </button>
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/[0.12] hover:bg-white/[0.06] text-xs text-[#CBD5E1] transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Reset Demo</span>
          </button>
        </div>
      </div>

      {/* Top Hero Dual-Currency KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 font-mono tabular-nums">
        <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] px-4 py-3.5">
          <div className="flex items-center justify-between font-sans text-[11px] text-[#9DA7B5]">
            <span>Total Portfolio Value</span>
            <span
              className={`font-mono font-semibold ${
                metrics.change24hPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
              }`}
            >
              {formatPct(metrics.change24hPct)}
            </span>
          </div>
          <div className="text-lg font-bold text-[#F8FAFC] mt-1">{eqDual.primary}</div>
          <div className="text-[11px] text-[#848E9C] mt-0.5">{eqDual.secondary}</div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] px-4 py-3.5">
          <div className="flex items-center justify-between font-sans text-[11px] text-[#9DA7B5]">
            <span>Unrealized P/L</span>
            <span className="text-[10px] text-[#38BDF8] font-mono">LIVE</span>
          </div>
          <div
            className={`text-lg font-bold mt-1 ${
              metrics.unrealizedPnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {uplDual.primary}
          </div>
          <div className="text-[11px] text-[#848E9C] mt-0.5">{uplDual.secondary}</div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] px-4 py-3.5">
          <div className="flex items-center justify-between font-sans text-[11px] text-[#9DA7B5]">
            <span>Realized P/L</span>
            <span className="text-[10px] text-[#64748B] font-mono uppercase">
              {pnlScope === 'today' ? '24h' : 'All-Time'}
            </span>
          </div>
          <div
            className={`text-lg font-bold mt-1 ${
              pnlSummary.grossRealizedUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {rplDual.primary}
          </div>
          <div className="text-[11px] text-[#848E9C] mt-0.5">{rplDual.secondary}</div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] px-4 py-3.5">
          <div className="flex items-center justify-between font-sans text-[11px] text-[#9DA7B5]">
            <span>All-In Fees &amp; M-Pesa</span>
            <span className="text-[10px] text-[#F0B90B] font-mono">
              {feeSummary.feeDragPctOfGrossProfit.toFixed(1)}% drag
            </span>
          </div>
          <div className="text-lg font-bold text-[#F0B90B] mt-1">{feeDual.primary}</div>
          <div className="text-[11px] text-[#848E9C] mt-0.5">{feeDual.secondary}</div>
        </div>

        <div className="sm:col-span-2 lg:col-span-1 rounded-xl border border-[#F0B90B]/30 bg-[#140F08] px-4 py-3.5">
          <div className="flex items-center justify-between font-sans text-[11px] text-[#FDE68A]">
            <span>Net P/L After Fees</span>
            <span className="text-[10px] font-mono text-[#CBD5E1]">
              WR {pnlSummary.winRate.toFixed(0)}%
            </span>
          </div>
          <div
            className={`text-lg font-bold mt-1 ${
              pnlSummary.grossRealizedUsdt + metrics.unrealizedPnl - feeSummary.totalAllInUsdt >= 0
                ? 'text-[#0ECB81]'
                : 'text-[#F6465D]'
            }`}
          >
            {netAfterFeesDual.primary}
          </div>
          <div className="text-[11px] text-[#CBD5E1]/80 mt-0.5">{netAfterFeesDual.secondary}</div>
        </div>
      </div>

      {/* 5-Tab Segmented Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-white/[0.07]">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const countBadge =
            tab.id === 'holdings'
              ? holdingsData.rows.length
              : tab.id === 'fees'
                ? feeSummary.rows.length
                : tab.id === 'ledger'
                  ? tradeHistory.length
                  : null;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-t-lg text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[#F0B90B] text-[#F0B90B] bg-[#F0B90B]/[0.08]'
                  : 'border-transparent text-[#9DA7B5] hover:text-[#F8FAFC] hover:bg-white/[0.03]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {countBadge !== null && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                    active ? 'bg-[#F0B90B]/20 text-[#F0B90B]' : 'bg-white/[0.06] text-[#9DA7B5]'
                  }`}
                >
                  {countBadge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CROSS-MARKET HOLDINGS */}
      {activeTab === 'holdings' && (
        <HoldingsOverviewPanel
          rows={holdingsData.rows}
          allocations={holdingsData.allocations}
          totalEquityUsdt={holdingsData.totalEquityUsdt}
          totalNotionalExposureUsdt={holdingsData.totalNotionalExposureUsdt}
          totalCostBasisUsdt={holdingsData.totalCostBasisUsdt}
          totalUnrealizedUsdt={holdingsData.totalUnrealizedUsdt}
          displayCurrency={displayCurrency}
          kesRate={activeKesRate}
          hideBalances={hideBalances}
          useBinanceEquity={metrics.useBinanceEquity}
          onJumpToModule={jump}
          onCloseFuturesPosition={closeFuturesPosition}
        />
      )}

      {/* TAB 2: REALIZED & UNREALIZED P/L ANALYTICS */}
      {activeTab === 'pnl' && (
        <PnlFeesPanels
          view="pnl"
          pnlScope={pnlScope}
          onChangePnlScope={setPnlScope}
          pnlSummary={pnlSummary}
          feeSummary={feeSummary}
          displayCurrency={displayCurrency}
          kesRate={activeKesRate}
          hideBalances={hideBalances}
          onAddCustomFee={handleAddCustomFee}
          onDeleteCustomFee={handleDeleteCustomFee}
          onJumpToModule={jump}
        />
      )}

      {/* TAB 3: COMMISSIONS, M-PESA & OTHER FEES */}
      {activeTab === 'fees' && (
        <PnlFeesPanels
          view="fees"
          pnlScope={pnlScope}
          onChangePnlScope={setPnlScope}
          pnlSummary={pnlSummary}
          feeSummary={feeSummary}
          displayCurrency={displayCurrency}
          kesRate={activeKesRate}
          hideBalances={hideBalances}
          onAddCustomFee={handleAddCustomFee}
          onDeleteCustomFee={handleDeleteCustomFee}
          onJumpToModule={jump}
        />
      )}

      {/* TAB 4: KSH / USDT PORTFOLIO CONVERTER & FX DESK */}
      {activeTab === 'fx' && (
        <CurrencyConverterPanel
          rates={liveRates}
          fxMode={fxPref.mode}
          activeKesRate={activeKesRate}
          onChangeFxMode={handleChangeFxMode}
          onChangeCustomRate={handleChangeCustomRate}
          allocations={holdingsData.allocations}
          totalEquityUsdt={metrics.totalEquity}
          cashUsdt={metrics.useBinanceEquity ? metrics.spotUsdtTotal : cashUsdt}
          realizedPnlUsdt={pnlSummary.netRealizedUsdt}
          unrealizedPnlUsdt={metrics.unrealizedPnl}
          totalFeesUsdt={feeSummary.totalAllInUsdt}
          usdExposedUsdt={holdingsData.usdExposedUsdt}
          kesNativeUsdt={holdingsData.kesNativeUsdt}
          hideBalances={hideBalances}
        />
      )}

      {/* TAB 5: FULL TRANSACTION RECORDS LEDGER */}
      {activeTab === 'ledger' && (
        <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 border-b border-white/[0.07]">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search ID, symbol, note..."
                  className="w-52 rounded-lg border border-white/[0.08] bg-[#06070A] pl-8 pr-3 py-1.5 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#F0B90B] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06] overflow-x-auto">
                {(['ALL', 'FUTURES', 'SPOT', 'STOCKS', 'P2P', 'TRANSFER'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap cursor-pointer ${
                      categoryFilter === cat
                        ? 'bg-white/[0.11] text-[#EAECEF]'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {cat === 'ALL' ? 'All' : cat.charAt(0) + cat.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06]">
                {(['ALL', 'WIN', 'LOSS'] as const).map((o) => (
                  <button
                    key={o}
                    type="button"
                    onClick={() => setOutcomeFilter(o)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                      outcomeFilter === o
                        ? 'bg-white/[0.11] text-[#EAECEF]'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {o === 'ALL' ? 'Any' : o === 'WIN' ? 'Wins' : 'Losses'}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06]">
                {(
                  [
                    { id: 'ALL', label: 'All Modes' },
                    { id: 'demo', label: 'Demo' },
                    { id: 'testnet', label: 'Testnet' },
                    { id: 'mainnet', label: 'Live' },
                  ] as const
                ).map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => setEnvFilter(e.id)}
                    className={`px-2 py-1 text-[11px] font-mono rounded-md cursor-pointer whitespace-nowrap ${
                      envFilter === e.id
                        ? 'bg-white/[0.11] text-[#EAECEF]'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {e.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={handleExportLedgerCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] hover:bg-white/[0.06] text-xs font-medium text-[#EAECEF] cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#F0B90B]" />
              Export CSV (USDT + KSh)
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[920px]">
              <thead>
                <tr className="border-b border-white/[0.06] bg-[#06070A] text-[#6E7785] text-left uppercase text-[10px] tracking-wider">
                  <th className="py-2.5 px-4 font-medium">ID / Date</th>
                  <th className="py-2.5 px-3 font-medium">Market / Mode</th>
                  <th className="py-2.5 px-3 font-medium">Asset / Side</th>
                  <th className="py-2.5 px-3 font-medium text-right">Notional</th>
                  <th className="py-2.5 px-3 font-medium text-right">Fee</th>
                  <th className="py-2.5 px-3 font-medium text-right">Realized PnL</th>
                  <th className="py-2.5 px-3 font-medium">Outcome</th>
                  <th className="py-2.5 px-4 font-medium">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                {filteredLedger.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center font-sans text-[#848E9C]">
                      No transactions match your search criteria.
                    </td>
                  </tr>
                ) : (
                  filteredLedger.map((t) => {
                    const notDual = formatDualMoney(t.notional, activeKesRate, displayCurrency, {
                      hide: hideBalances,
                    });
                    const tFeeDual = formatDualMoney(t.fee, activeKesRate, displayCurrency, {
                      hide: hideBalances,
                    });
                    const pnlDual = formatDualMoney(t.realizedPnl, activeKesRate, displayCurrency, {
                      signed: true,
                      hide: hideBalances,
                    });
                    return (
                      <tr key={t.id} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-4">
                          <div className="text-[#EAECEF]">{t.id}</div>
                          <div className="text-[10px] text-[#6E7785]">
                            {formatDateTime(t.timestamp)}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-sans text-[#CBD5E1]">
                          <div>
                            {(t.category || 'SPOT').charAt(0) +
                              (t.category || 'SPOT').slice(1).toLowerCase()}
                          </div>
                          <div className="text-[10px] font-mono">
                            <span
                              className={
                                t.env === 'mainnet' ? 'text-[#0ECB81]' : 'text-[#38BDF8]'
                              }
                            >
                              {t.env === 'mainnet'
                                ? 'LIVE'
                                : t.env === 'testnet'
                                  ? 'TESTNET'
                                  : 'DEMO'}
                            </span>
                            <span className="text-[#6E7785]">
                              {' · '}
                              {t.source === 'BINANCE' ? 'Binance' : 'Local'}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-sans">
                          <span className="font-semibold text-[#EAECEF]">{t.symbol}</span>{' '}
                          <span
                            className={
                              t.side === 'LONG' || t.side === 'BUY' || t.side === 'DEPOSIT'
                                ? 'text-[#0ECB81]'
                                : 'text-[#F6465D]'
                            }
                          >
                            {t.side}
                            {t.leverage ? ` ${t.leverage}x` : ''}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="text-[#EAECEF]">{notDual.primary}</div>
                          <div className="text-[10px] text-[#6E7785]">{notDual.secondary}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="text-[#F0B90B]">{tFeeDual.primary}</div>
                          <div className="text-[10px] text-[#6E7785]">{tFeeDual.secondary}</div>
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-medium ${
                            t.outcome === 'NEUTRAL'
                              ? 'text-[#848E9C]'
                              : t.realizedPnl >= 0
                                ? 'text-[#0ECB81]'
                                : 'text-[#F6465D]'
                          }`}
                        >
                          {t.outcome === 'NEUTRAL' ? (
                            '—'
                          ) : (
                            <>
                              <div>{pnlDual.primary}</div>
                              <div className="text-[10px] opacity-75">{pnlDual.secondary}</div>
                            </>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-sans">
                          <span
                            className={
                              t.outcome === 'WIN'
                                ? 'text-[#0ECB81]'
                                : t.outcome === 'LOSS'
                                  ? 'text-[#F6465D]'
                                  : 'text-[#6E7785]'
                            }
                          >
                            {t.outcome === 'WIN'
                              ? 'Win'
                              : t.outcome === 'LOSS'
                                ? 'Loss'
                                : 'Settled'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-sans text-[#848E9C] max-w-[220px] truncate">
                          {t.note ?? '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Deposit / Withdraw Modal with Live KSh Equivalent */}
      {transferModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleTransferSubmit}
            className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#0B0E13] overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.07]">
              <h3 className="font-display text-base font-semibold text-[#F8FAFC]">
                {transferModal === 'DEPOSIT' ? 'Deposit USDT' : 'Withdraw USDT'}
              </h3>
              <button
                type="button"
                onClick={() => setTransferModal(null)}
                aria-label="Close"
                className="text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div>
                <div className="flex justify-between text-[#848E9C] mb-1">
                  <span>Amount (USDT)</span>
                  <span className="font-mono tabular-nums">
                    Avail ${metrics.cashUsdt.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </span>
                </div>
                <input
                  type="number"
                  min={1}
                  step="any"
                  required
                  value={transferAmt}
                  onChange={(e) => setTransferAmt(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-3 py-2.5 text-sm font-mono tabular-nums text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                />
                <div className="mt-1.5 text-[11px] font-mono tabular-nums text-[#0ECB81]">
                  ≈ {formatKesVal(transferParsed, activeKesRate)} (@ KSh {activeKesRate.toFixed(2)})
                </div>
              </div>
              <div>
                <label className="block text-[#848E9C] mb-1">Reference Note (optional)</label>
                <input
                  type="text"
                  value={transferNote}
                  onChange={(e) => setTransferNote(e.target.value)}
                  placeholder="e.g. M-Pesa P2P top-up or rebalance"
                  className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-3 py-2 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#F0B90B] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] font-semibold cursor-pointer"
              >
                Confirm {transferModal === 'DEPOSIT' ? 'Deposit' : 'Withdrawal'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Reset Modal */}
      {confirmReset && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#0B0E13] p-5 space-y-4 shadow-2xl">
            <h3 className="font-display text-base font-semibold text-[#F8FAFC]">
              Reset Demo Account?
            </h3>
            <p className="text-xs leading-relaxed text-[#9DA7B5]">
              This restores starting balances, open positions, P2P ads, and the 24-hour trade ledger back to initial defaults.
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="py-2 rounded-lg border border-white/[0.12] hover:bg-white/[0.06] text-xs font-medium text-[#EAECEF] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  resetDemoAccount();
                  setConfirmReset(false);
                }}
                className="py-2 rounded-lg bg-[#F6465D] hover:bg-[#FF586E] text-white text-xs font-semibold cursor-pointer"
              >
                Reset Account
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
