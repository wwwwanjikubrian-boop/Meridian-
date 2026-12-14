import React, { useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Bot,
  Building2,
  CandlestickChart,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  TrendingUp,
  Wallet,
  Zap,
} from 'lucide-react';
import { ModuleId } from '../types/trading';
import { calcFuturesPnl, TradingStore } from '../store/useTradingStore';
import { binanceApi, getOperatorToken } from '../services/binanceClient';
import { FinancialManagementBar } from './FinancialManagementBar';
import { LiveBinanceTerminal } from './LiveBinanceTerminal';
import { ErrorBoundary } from './ErrorBoundary';
import { formatMoney, formatPct, formatPrice, formatTimeShort } from '../utils/format';

interface OverviewDashboardProps {
  store: TradingStore;
  initialSymbol?: string;
  onNavigate: (module: ModuleId, symbol?: string) => void;
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  store,
  initialSymbol,
  onNavigate,
}) => {
  const {
    cryptos,
    stocks,
    futuresPositions,
    spotHoldings,
    stockHoldings,
    p2pAds,
    p2pOrders,
    aiSignals,
    tradeHistory,
    metrics,
    cryptoMap,
    displayCurrency,
    hideBalances,
    closeFuturesPosition,
    binanceEnv,
    isAccountSyncedToBinance,
    streamIntervalMs,
    streamTransport,
    syncBinanceAccount,
    recordLiveDeskExecution,
  } = store;

  const [deskExpanded, setDeskExpanded] = useState(true);
  const [closingPosId, setClosingPosId] = useState<string | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);

  const btc = cryptoMap.get('BTCUSDT');
  const btcChg = btc && btc.open24h > 0 ? ((btc.price - btc.open24h) / btc.open24h) * 100 : 0;

  // P2P KES spread calculation
  const kesBuys = p2pAds.filter((a) => a.fiat === 'KES' && a.side === 'BUY' && a.active !== false && a.price > 0);
  const kesSells = p2pAds.filter((a) => a.fiat === 'KES' && a.side === 'SELL' && a.active !== false && a.price > 0);
  const bestKesBuy = kesBuys.length ? Math.min(...kesBuys.map((a) => a.price)) : 129.15;
  const bestKesSell = kesSells.length ? Math.max(...kesSells.map((a) => a.price)) : 130.08;
  const kesSpreadPct = bestKesBuy > 0 ? ((bestKesSell - bestKesBuy) / bestKesBuy) * 100 : 0;
  const activeEscrowCount = p2pOrders.filter(
    (o) => o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_RELEASE' || o.status === 'DISPUTED'
  ).length;

  const nvda = stocks.find((s) => s.symbol === 'NVDA');
  const nvdaChg = nvda && nvda.open24h > 0 ? ((nvda.price - nvda.open24h) / nvda.open24h) * 100 : 0;

  const topSignal = aiSignals[0];

  const handleCloseRow = async (pos: (typeof futuresPositions)[number]) => {
    setCloseError(null);
    if (pos.id.startsWith('BN-') && isAccountSyncedToBinance) {
      if (!getOperatorToken()) {
        setCloseError('Unlock your Binance desk above to close live exchange positions.');
        return;
      }
      setClosingPosId(pos.id);
      try {
        const res = await binanceApi.closePosition(pos.symbol);
        if (!res.ok) {
          setCloseError(res.error);
          return;
        }
        if (!res.data.testOnly) {
          const mark = cryptoMap.get(pos.symbol)?.price ?? pos.entryPrice;
          const { pnl } = calcFuturesPnl(pos, mark);
          recordLiveDeskExecution({
            env: binanceEnv,
            market: 'FUTURES',
            symbol: pos.symbol,
            side: pos.side === 'LONG' ? 'SELL' : 'BUY',
            quantity: Math.abs(pos.quantity),
            avgPrice: mark,
            notionalUsdt: Math.abs(pos.quantity) * mark,
            leverage: pos.leverage,
            orderId: res.data.entry?.binanceOrderId
              ? String(res.data.entry.binanceOrderId)
              : undefined,
            realizedPnl: pnl,
            note: `Closed ${pos.side} ${pos.leverage}x · Binance ${binanceEnv.toUpperCase()}`,
          });
        }
        await syncBinanceAccount(true, true);
      } catch {
        setCloseError('Connection interrupted while closing position. Please try again.');
      } finally {
        setClosingPosId(null);
      }
      return;
    }
    closeFuturesPosition(pos.id, 1);
  };

  const ecosystemModules: Array<{
    id: ModuleId;
    title: string;
    description: string;
    cardClass: string;
    iconColor: string;
    icon: React.ReactNode;
    liveLeft: string;
    liveRight: string;
    liveRightTone?: 'profit' | 'loss' | 'neutral' | 'accent';
  }> = [
    {
      id: 'p2p',
      title: 'P2P Trading',
      description: 'KSh/USDT, ads, liquidity, spreads and transaction maintenance',
      cardClass: 'eco-card-p2p',
      iconColor: 'text-[#EAECEF]',
      icon: <ArrowLeftRight className="w-6 h-6" strokeWidth={1.75} />,
      liveLeft: `KSh ${bestKesBuy.toFixed(2)} – ${bestKesSell.toFixed(2)}`,
      liveRight: `${kesSpreadPct.toFixed(2)}% spread · ${activeEscrowCount} open`,
      liveRightTone: 'profit',
    },
    {
      id: 'spot',
      title: 'Spot Trading',
      description: 'Crypto pairs, technical analysis, signals and portfolio',
      cardClass: 'eco-card-spot',
      iconColor: 'text-[#EAECEF]',
      icon: <CandlestickChart className="w-6 h-6" strokeWidth={1.75} />,
      liveLeft: `BTC $${btc ? formatPrice(btc.price, 0) : '96,420'} (${formatPct(btcChg)})`,
      liveRight: `${spotHoldings.length} assets · ${cryptos.length} pairs`,
      liveRightTone: btcChg >= 0 ? 'profit' : 'loss',
    },
    {
      id: 'futures',
      title: 'Futures Trading',
      description: 'Long/short analysis, leverage, liquidation and risk controls',
      cardClass: 'eco-card-futures',
      iconColor: 'text-[#EAECEF]',
      icon: <TrendingUp className="w-6 h-6" strokeWidth={1.75} />,
      liveLeft: `${futuresPositions.length} open positions`,
      liveRight: formatMoney(metrics.futuresUnrealized, displayCurrency, {
        signed: true,
        hide: hideBalances,
      }),
      liveRightTone: metrics.futuresUnrealized >= 0 ? 'profit' : 'loss',
    },
    {
      id: 'stocks',
      title: 'Stock Trading',
      description: 'US stocks & ETFs, market analysis, watchlists and portfolio tracking',
      cardClass: 'eco-card-stocks',
      iconColor: 'text-[#EAECEF]',
      icon: <Building2 className="w-6 h-6" strokeWidth={1.75} />,
      liveLeft: `NVDA $${nvda ? nvda.price.toFixed(2) : '146.82'} (${formatPct(nvdaChg)})`,
      liveRight: `${stockHoldings.length} holdings`,
      liveRightTone: nvdaChg >= 0 ? 'profit' : 'loss',
    },
    {
      id: 'ai',
      title: 'AI Intelligence',
      description: 'Market scanning, pattern recognition and opportunity analysis',
      cardClass: 'eco-card-ai',
      iconColor: 'text-[#EAECEF]',
      icon: <Bot className="w-6 h-6" strokeWidth={1.75} />,
      liveLeft: `${aiSignals.length} active setups`,
      liveRight: topSignal ? `${topSignal.symbol} · ${topSignal.direction}` : 'Ready',
      liveRightTone: 'accent',
    },
    {
      id: 'finance',
      title: 'Finance Manager',
      description: 'Balances, profits, losses, fees and live Demo/Live ledger records',
      cardClass: 'eco-card-finance',
      iconColor: 'text-[#EAECEF]',
      icon: <Wallet className="w-6 h-6" strokeWidth={1.75} />,
      liveLeft: formatMoney(metrics.totalEquity, displayCurrency, { hide: hideBalances }),
      liveRight: `Fees ${formatMoney(metrics.totalFeesToday, displayCurrency, { hide: hideBalances })}`,
      liveRightTone: 'neutral',
    },
  ];

  const recentTrades = tradeHistory.filter((t) => t.category !== 'TRANSFER').slice(0, 8);
  const envLabel = binanceEnv === 'mainnet' ? 'LIVE' : binanceEnv === 'testnet' ? 'TESTNET' : 'DEMO';

  return (
    <div className="space-y-8">
      {/* 1. TOP FINANCIAL MANAGEMENT MODULE (Unified real-time recorder for Demo & Live) */}
      <FinancialManagementBar store={store} onOpenFinance={() => onNavigate('finance')} />

      {/* 2. INTEGRATED BINANCE LIVE EXECUTION DESK (Feeds directly into Financial Management above) */}
      <section aria-label="Binance Live Desk" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 px-1">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <Zap className="w-4 h-4 text-[#F0B90B] shrink-0" strokeWidth={2} />
            <h2 className="font-display text-base font-semibold tracking-tight text-[#F8FAFC]">
              Live Execution Desk
            </h2>
            <span className="text-white/20 hidden sm:inline" aria-hidden="true">·</span>
            <span className="text-xs font-mono tabular-nums text-[#848E9C]">
              Binance {envLabel}
              {binanceEnv !== 'mainnet' ? ' (Live coming soon)' : ''}
              {' · '}
              {streamTransport === 'ws-sse' ? `${streamIntervalMs}ms feed` : 'Syncing feed'}
              {' · '}
              {isAccountSyncedToBinance ? 'Recording directly to Finance Manager' : 'Unlock below to sync & record fills'}
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="font-mono text-[11px] text-[#F0B90B] hover:text-[#F8D12F] whitespace-nowrap cursor-pointer"
            >
              Ledger ({tradeHistory.length}) →
            </button>
            <button
              type="button"
              onClick={() => setDeskExpanded((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-white/[0.08] bg-[#0B0E13] hover:bg-white/[0.05] text-[11px] font-medium text-[#CBD5E1] cursor-pointer whitespace-nowrap"
            >
              {deskExpanded ? (
                <>
                  Collapse Desk
                  <ChevronUp className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  Expand Desk
                  <ChevronDown className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {deskExpanded && (
          <ErrorBoundary scope="inline" moduleName="Live Execution Desk">
            <LiveBinanceTerminal
              store={store}
              initialSymbol={initialSymbol}
              embedded
              onJumpToModule={(m, sym) => onNavigate(m, sym)}
            />
          </ErrorBoundary>
        )}
      </section>

      {/* 3. SIGNATURE TRADE ECOSYSTEM COMMAND PANEL */}
      <section aria-label="Trade Ecosystem" className="space-y-5">
        <div className="text-center space-y-1.5 pt-1">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-[0.04em] text-[#EAECEF]">
            TRADE ECOSYSTEM
          </h1>
          <p className="text-xs font-medium text-[#0ECB81]">
            Binance Unified Platform · Live in {envLabel}
          </p>
          <p className="text-sm text-[#848E9C]">
            One dashboard · Multiple financial markets · Unified ledger
          </p>
        </div>

        {/* 6 Tinted Ecosystem Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {ecosystemModules.map((mod) => (
            <button
              key={mod.id}
              type="button"
              onClick={() => onNavigate(mod.id)}
              className={`group text-left rounded-2xl border p-6 transition-all duration-150 flex flex-col justify-between min-h-[210px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F0B90B] ${mod.cardClass}`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <div className={mod.iconColor}>{mod.icon}</div>
                  <ArrowRight className="w-4 h-4 text-[#848E9C] opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all" />
                </div>
                <h3 className="mt-4 font-display text-xl font-semibold tracking-tight text-[#F8FAFC]">
                  {mod.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[#9DA7B5]">
                  {mod.description}
                </p>
              </div>

              <div className="mt-5 pt-3.5 border-t border-white/[0.08] flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                <span className="text-[#CBD5E1] truncate">{mod.liveLeft}</span>
                <span
                  className={`whitespace-nowrap shrink-0 ${
                    mod.liveRightTone === 'profit'
                      ? 'text-[#0ECB81]'
                      : mod.liveRightTone === 'loss'
                        ? 'text-[#F6465D]'
                        : mod.liveRightTone === 'accent'
                          ? 'text-[#38BDF8]'
                          : 'text-[#848E9C]'
                  }`}
                >
                  {mod.liveRight}
                </span>
              </div>
            </button>
          ))}
        </div>

        <div className="border-t border-white/[0.08] pt-7 pb-2 text-center">
          <div className="inline-flex items-center justify-center text-[#EAECEF] mb-2">
            <LayoutGrid className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <h3 className="font-display text-lg font-semibold text-[#F8FAFC]">
            One unified command centre
          </h3>
          <p className="mt-1 text-sm text-[#848E9C]">
            Every Demo and Live execution flows directly into your Financial Management ledger.
          </p>
        </div>
      </section>

      {/* 4. LIVE CROSS-MARKET SNAPSHOT (Open Futures + Recent Recorded Executions) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Open Futures Positions */}
        <div className="xl:col-span-7 rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.07]">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#EAECEF]">
              <span>Open Futures Positions</span>
              <span className="text-xs font-mono tabular-nums text-[#848E9C]">
                ({futuresPositions.length})
              </span>
              {isAccountSyncedToBinance && (
                <span className="text-[10px] font-mono text-[#38BDF8]">
                  Binance {envLabel}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('futures')}
              className="text-xs font-medium text-[#F0B90B] hover:text-[#F8D12F] whitespace-nowrap cursor-pointer"
            >
              Open Futures View
            </button>
          </div>

          {closeError && (
            <div className="px-5 py-2 border-b border-[#F6465D]/30 bg-[#F6465D]/10 text-xs text-[#FCA5A5] flex items-center justify-between gap-2">
              <span>{closeError}</span>
              <button
                type="button"
                onClick={() => setCloseError(null)}
                className="text-[11px] underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {futuresPositions.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <p className="text-sm text-[#848E9C]">No open leveraged positions right now.</p>
              <button
                type="button"
                onClick={() => onNavigate('futures')}
                className="mt-3 px-4 py-2 text-xs font-medium rounded-lg bg-[#F0B90B] text-[#06070A] hover:bg-[#F8D12F] transition-colors cursor-pointer"
              >
                Place Futures Trade
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                    <th className="py-2.5 px-4 font-medium">Contract</th>
                    <th className="py-2.5 px-3 font-medium text-right">Entry</th>
                    <th className="py-2.5 px-3 font-medium text-right">Mark</th>
                    <th className="py-2.5 px-3 font-medium text-right">Unrealized PnL</th>
                    <th className="py-2.5 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                  {futuresPositions.map((pos) => {
                    const pair = cryptoMap.get(pos.symbol);
                    const mark = pair?.price ?? pos.entryPrice;
                    const dec = pair?.decimals ?? 2;
                    const { pnl, roePct } = calcFuturesPnl(pos, mark);
                    return (
                      <tr key={pos.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3 px-4 font-sans">
                          <div className="font-semibold text-[#EAECEF]">{pos.symbol}</div>
                          <div className="text-[11px] text-[#848E9C]">
                            <span className={pos.side === 'LONG' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                              {pos.side === 'LONG' ? 'Long' : 'Short'}
                            </span>
                            {' · '}
                            {pos.leverage}x · {pos.marginMode === 'ISOLATED' ? 'Isolated' : 'Cross'}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right text-[#CBD5E1]">
                          {formatPrice(pos.entryPrice, dec)}
                        </td>
                        <td className="py-3 px-3 text-right text-[#EAECEF]">
                          {formatPrice(mark, dec)}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className={pnl >= 0 ? 'text-[#0ECB81] font-medium' : 'text-[#F6465D] font-medium'}>
                            {formatMoney(pnl, displayCurrency, { signed: true, hide: hideBalances })}
                          </div>
                          <div className={`text-[10px] ${roePct >= 0 ? 'text-[#0ECB81]/80' : 'text-[#F6465D]/80'}`}>
                            {formatPct(roePct)} ROE
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-sans">
                          <button
                            type="button"
                            disabled={closingPosId === pos.id}
                            onClick={() => void handleCloseRow(pos)}
                            className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-[#EAECEF] transition-colors whitespace-nowrap cursor-pointer"
                          >
                            {closingPosId === pos.id ? 'Closing…' : 'Close'}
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

        {/* Recent Recorded Executions (Unified Ledger Preview) */}
        <div className="xl:col-span-5 rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.07]">
            <span className="text-sm font-semibold text-[#EAECEF]">Recent Recorded Executions</span>
            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="text-xs font-medium text-[#848E9C] hover:text-[#EAECEF] whitespace-nowrap cursor-pointer"
            >
              Full Ledger
            </button>
          </div>
          <div className="divide-y divide-white/[0.05]">
            {recentTrades.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-[#848E9C]">
                Executions placed from your Live Desk or market views record here automatically.
              </div>
            ) : (
              recentTrades.map((t) => {
                const rowEnv = t.env === 'mainnet' ? 'LIVE' : t.env === 'testnet' ? 'TEST' : 'DEMO';
                return (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-3 px-5 py-3 text-xs hover:bg-white/[0.02] transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#EAECEF]">{t.symbol}</span>
                        <span className="text-[11px] text-[#848E9C]">
                          {(t.category || 'SPOT').charAt(0) + (t.category || 'SPOT').slice(1).toLowerCase()} · {t.side || 'BUY'}
                        </span>
                        <span
                          className={`text-[10px] font-mono ${
                            rowEnv === 'LIVE' ? 'text-[#0ECB81]' : 'text-[#38BDF8]'
                          }`}
                        >
                          {rowEnv}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#6E7785] truncate mt-0.5">
                        {formatTimeShort(t.timestamp)} {t.note ? `· ${t.note}` : ''}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      {t.outcome === 'NEUTRAL' ? (
                        <span className="text-[#848E9C]">
                          {formatMoney(t.notional, displayCurrency, { hide: hideBalances })}
                        </span>
                      ) : (
                        <>
                          <div className={t.realizedPnl >= 0 ? 'text-[#0ECB81] font-medium' : 'text-[#F6465D] font-medium'}>
                            {formatMoney(t.realizedPnl, displayCurrency, { signed: true, hide: hideBalances })}
                          </div>
                          <div className="text-[10px] text-[#6E7785] font-sans">
                            {t.outcome === 'WIN' ? 'Win' : 'Loss'}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
