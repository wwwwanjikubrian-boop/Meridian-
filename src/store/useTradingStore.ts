import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createInitialCryptoPairs,
  createInitialFuturesPositions,
  createInitialP2PAds,
  createInitialP2POrders,
  createInitialPerfSeries,
  createInitialSpotHoldings,
  createInitialStockHoldings,
  createInitialStocks,
  createInitialTradeHistory,
} from '../data/seedMarkets';
import {
  AISignal,
  Candle,
  CryptoPair,
  DisplayCurrency,
  FiatCurrency,
  FuturesContractType,
  FuturesPosition,
  FuturesRiskSettings,
  JournalEntry,
  LocalSecurityEvent,
  P2PAd,
  P2POrder,
  PerfPoint,
  SpotHolding,
  SpotPriceAlert,
  StockAsset,
  StockHolding,
  StockPriceAlert,
  Timeframe,
  ToastMessage,
  TrackedSpotSignal,
  TradeRecord,
  TradingMode,
} from '../types/trading';
import { runMarketScan } from '../utils/indicators';
import { FIAT_REFERENCE_RATES, formatCandleLabel, getFiatMeta, isSameLocalDay } from '../utils/format';
import { equityFxToUsd, formatEquityPrice, isNseAsset } from '../utils/equityFundamentals';
import {
  calculateContractLiquidation,
  getCoinMContractMultiplier,
} from '../utils/futuresContracts';
import { captureError } from '../utils/errorCollector';
import { idbGetJson, idbRemove, idbSetJson } from '../utils/persistentStorage';
import {
  calculateFuturesPnl,
  evaluateFuturesGuardrails,
  evaluatePriceAlerts,
} from '../core';
import { binanceMarketDataAdapter } from '../marketData';
import { binanceExchangeGateway } from '../integrations';
import {
  binanceApi,
  getOperatorToken,
  setOperatorToken,
  type BinanceAccountSnapshot,
  type BinanceAccountTradeItem,
  type BinanceEnv,
  type BinanceMarket,
  type BinanceOpenOrderItem,
  type ExecutionControlMode,
  type SseMarketTickPayload,
  type SseStreamMarketTicker,
} from '../services/binanceClient';

const STORAGE_KEY = 'trading_ultimate_pro_state_v1';
const OPS_QUEUE_KEY = 'tup_ops_level2_queue_v1';
const TRADING_MODE_KEY = 'tup_trading_mode_v1';
const JOURNAL_STORAGE_KEY = 'tup_trading_journal_v1';
const SECURITY_EVENTS_KEY = 'tup_security_events_v1';
const IDB_PORTFOLIO_KEY = 'tup_idb_portfolio_v2';
const IDB_JOURNAL_KEY = 'tup_idb_journal_v2';
const IDB_SECURITY_KEY = 'tup_idb_security_v2';
const INITIAL_CASH_USDT = 0;
const MAX_PERSISTED_TRADES = 1500;
const MAX_PERSISTED_P2P_ORDERS = 500;
const MAX_PERSISTED_P2P_ADS = 250;
const MAX_JOURNAL_ENTRIES = 600;
const MAX_SECURITY_EVENTS = 250;
const MAX_LS_TRADES = 300;
const MAX_LS_JOURNAL = 120;
const MAX_LS_P2P_ORDERS = 120;
const MAX_LS_P2P_ADS = 80;
const MAX_TICK_FAILURES = 5;
const VALID_CURRENCIES = new Set<DisplayCurrency>(['USDT', 'USD', 'KES']);
const VALID_FIATS = new Set<string>(Object.keys(FIAT_REFERENCE_RATES));

const DEFAULT_RISK_SETTINGS: FuturesRiskSettings = {
  maxLeverage: 50,
  maxRiskPerTradePct: 2.0,
  dailyLossLimitUsdt: 1500,
  maxOpenPositions: 8,
  enforceGuardrails: true,
  lockOnDailyLimit: true,
};

interface PersistedPortfolio {
  cashUsdt: number;
  futuresPositions: FuturesPosition[];
  spotHoldings: SpotHolding[];
  stockHoldings: StockHolding[];
  p2pAds: P2PAd[];
  p2pOrders: P2POrder[];
  tradeHistory: TradeRecord[];
  favorites: string[];
  displayCurrency: DisplayCurrency;
  hideBalances: boolean;
  riskSettings?: FuturesRiskSettings;
  spotAlerts?: SpotPriceAlert[];
  stockAlerts?: StockPriceAlert[];
  trackedSignals?: TrackedSpotSignal[];
  p2pSchemaVersion?: number;
}

function createDefaultSpotAlerts(): SpotPriceAlert[] {
  const now = Date.now();
  return [
    {
      id: 'alrt-btc-1',
      symbol: 'BTCUSDT',
      condition: 'ABOVE',
      targetPrice: 97800,
      note: 'Key breakout resistance',
      status: 'ACTIVE',
      createdAt: now - 3 * 3600_000,
    },
    {
      id: 'alrt-sol-1',
      symbol: 'SOLUSDT',
      condition: 'BELOW',
      targetPrice: 218.5,
      note: 'DCA accumulation zone',
      status: 'ACTIVE',
      createdAt: now - 1.5 * 3600_000,
    },
    {
      id: 'alrt-eth-1',
      symbol: 'ETHUSDT',
      condition: 'ABOVE',
      targetPrice: 3450,
      note: 'Reclaimed EMA(21)',
      status: 'TRIGGERED',
      createdAt: now - 6 * 3600_000,
      triggeredAt: now - 1.1 * 3600_000,
    },
  ];
}

function createDefaultStockAlerts(): StockPriceAlert[] {
  const now = Date.now();
  return [
    {
      id: 'salrt-nvda-1',
      symbol: 'NVDA',
      condition: 'ABOVE',
      targetPrice: 152.0,
      note: 'Breakout above resistance zone',
      status: 'ACTIVE',
      createdAt: now - 4 * 3600_000,
    },
    {
      id: 'salrt-spy-1',
      symbol: 'SPY',
      condition: 'BELOW',
      targetPrice: 594.0,
      note: 'Core S&P 500 pullback entry',
      status: 'ACTIVE',
      createdAt: now - 2.2 * 3600_000,
    },
    {
      id: 'salrt-aapl-1',
      symbol: 'AAPL',
      condition: 'ABOVE',
      targetPrice: 236.5,
      note: 'Reclaimed intraday VWAP',
      status: 'TRIGGERED',
      createdAt: now - 5.8 * 3600_000,
      triggeredAt: now - 0.9 * 3600_000,
    },
  ];
}

function createDefaultTrackedSignals(): TrackedSpotSignal[] {
  const now = Date.now();
  return [
    {
      id: 'tsig-1',
      symbol: 'SOLUSDT',
      pattern: 'EMA 9/21 Bullish Cross',
      verdict: 'Strong Buy',
      timeframe: '1H',
      entryPrice: 217.8,
      targetPrice: 234.5,
      stopLoss: 211.2,
      capturedAt: now - 4.4 * 3600_000,
      status: 'ACTIVE',
    },
    {
      id: 'tsig-2',
      symbol: 'BTCUSDT',
      pattern: 'Bollinger Midline Reclaim',
      verdict: 'Buy',
      timeframe: '4H',
      entryPrice: 94650,
      targetPrice: 98900,
      stopLoss: 92800,
      capturedAt: now - 6.8 * 3600_000,
      status: 'ACTIVE',
    },
    {
      id: 'tsig-3',
      symbol: 'SUIUSDT',
      pattern: 'RSI Momentum Breakout',
      verdict: 'Strong Buy',
      timeframe: '15m',
      entryPrice: 3.44,
      targetPrice: 3.66,
      stopLoss: 3.34,
      capturedAt: now - 9.2 * 3600_000,
      status: 'TARGET_HIT',
    },
    {
      id: 'tsig-4',
      symbol: 'LINKUSDT',
      pattern: 'Lower Band Support Bounce',
      verdict: 'Buy',
      timeframe: '1H',
      entryPrice: 24.42,
      targetPrice: 25.8,
      stopLoss: 23.98,
      capturedAt: now - 7.5 * 3600_000,
      status: 'STOPPED',
    },
  ];
}

function createInitialJournalEntries(): JournalEntry[] {
  const now = Date.now();
  return [
    {
      id: 'JRN-1001',
      createdAt: now - 3.2 * 3600_000,
      updatedAt: now - 3.2 * 3600_000,
      symbol: 'BTCUSDT',
      market: 'FUTURES',
      side: 'LONG',
      timeframe: '15m',
      strategy: 'Breakout',
      emotion: 'Disciplined',
      rating: 5,
      entryPrice: 95240,
      exitPrice: 96680,
      stopLoss: 94680,
      takeProfit: 96700,
      quantity: 0.29,
      leverage: 6,
      riskAmountUsdt: 162.4,
      feeUsdt: 11.4,
      pnlUsdt: 412.6,
      outcome: 'WIN',
      followedPlan: true,
      mistakes: [],
      setupTags: ['BB Squeeze', 'Volume Spike', 'Support/Resistance'],
      sessionTag: 'London/NY Overlap',
      exitTrigger: 'Take-Profit Hit',
      entryReason: 'Clean 15m candle close above London session high ($95,180) with 1.9× spot volume expansion and stable funding.',
      exitReason: 'Hit planned Take-Profit zone at $96,680 supply shelf (+2.54R); trailed stop to breakeven at +1R.',
      checklistPassed: {
        stopLossDefined: true,
        riskWithinLimit: true,
        trendAligned: true,
        calendarChecked: true,
        clearInvalidation: true,
      },
      thesis: 'Clean squeeze break above London session high with rising spot volume and positive funding stability.',
      executionNotes: 'Scaled in after 15m candle close above resistance. Moved stop to breakeven at +1R and exited 100% into supply.',
      lesson: 'Waiting for candle close prevented getting wicked out on the initial liquidity grab.',
      mode: 'DEMO',
    },
    {
      id: 'JRN-1002',
      createdAt: now - 9.5 * 3600_000,
      updatedAt: now - 9.5 * 3600_000,
      symbol: 'USDT/KES',
      market: 'P2P',
      side: 'SELL',
      timeframe: '1H',
      strategy: 'P2P Arbitrage',
      emotion: 'Calm',
      rating: 4,
      entryPrice: 128.85,
      exitPrice: 130.65,
      quantity: 1000,
      riskAmountUsdt: 45,
      feeUsdt: 1.65,
      pnlUsdt: 138.4,
      outcome: 'WIN',
      followedPlan: true,
      mistakes: [],
      setupTags: ['M-Pesa Spread'],
      sessionTag: 'NSE Nairobi',
      exitTrigger: 'Take-Profit Hit',
      entryReason: 'Equity Bank buy quotes dipped below KSh 129 while M-Pesa instant release demand stayed bid above KSh 130.60 (+1.4% gross spread).',
      exitReason: 'Completed 3 verified M-Pesa escrow releases inside 4 minutes average after matching sender KYC names.',
      checklistPassed: {
        stopLossDefined: true,
        riskWithinLimit: true,
        trendAligned: true,
        calendarChecked: true,
        clearInvalidation: true,
      },
      thesis: 'Equity Bank buy quotes dipped below KSh 129 while M-Pesa instant release demand stayed bid above KSh 130.60.',
      executionNotes: 'Settled 3 M-Pesa releases within 4 minutes average release time; verified receipt codes before unlocking escrow.',
      lesson: 'Keep KES float split 60/40 between M-Pesa and Equity Bank during peak afternoon spreads.',
      mode: 'DEMO',
    },
    {
      id: 'JRN-1003',
      createdAt: now - 26 * 3600_000,
      updatedAt: now - 26 * 3600_000,
      symbol: 'SOLUSDT',
      market: 'FUTURES',
      side: 'SHORT',
      timeframe: '5m',
      strategy: 'Mean Reversion',
      emotion: 'FOMO',
      rating: 2,
      entryPrice: 221.4,
      exitPrice: 225.1,
      stopLoss: 225.0,
      takeProfit: 215.2,
      quantity: 43,
      leverage: 20,
      riskAmountUsdt: 154.8,
      feeUsdt: 9.4,
      pnlUsdt: -164.2,
      outcome: 'LOSS',
      followedPlan: false,
      mistakes: ['Late Entry', 'Over-Leveraged', 'Against Trend'],
      setupTags: ['RSI Divergence'],
      sessionTag: 'New York',
      exitTrigger: 'Stop-Loss Hit',
      entryReason: 'Tried fading a parabolic breakout purely on 5m RSI overbought (>76) without waiting for bearish structure break.',
      exitReason: 'Hard stop filled at $225.10 invalidation as 4H uptrend continued squeezing shorts.',
      checklistPassed: {
        stopLossDefined: true,
        riskWithinLimit: false,
        trendAligned: false,
        calendarChecked: true,
        clearInvalidation: true,
      },
      thesis: 'Tried fading a parabolic breakout on RSI overbought without waiting for bearish engulfing confirmation.',
      executionNotes: 'Used 20x instead of planned 8x; hard stop filled cleanly at invalidation.',
      lesson: 'Never short against a higher-timeframe EMA 9/21 uptrend without structural breakdown.',
      mode: 'DEMO',
    },
    {
      id: 'JRN-1004',
      createdAt: now - 49 * 3600_000,
      updatedAt: now - 49 * 3600_000,
      symbol: 'NVDA',
      market: 'STOCKS',
      side: 'BUY',
      timeframe: '1H',
      strategy: 'Trend Pullback',
      emotion: 'Confident',
      rating: 4,
      entryPrice: 141.8,
      exitPrice: 147.2,
      stopLoss: 138.9,
      takeProfit: 149.8,
      quantity: 50,
      riskAmountUsdt: 145.0,
      feeUsdt: 1.0,
      pnlUsdt: 270.0,
      outcome: 'WIN',
      followedPlan: true,
      mistakes: ['Early Exit'],
      setupTags: ['VWAP Bounce', 'EMA Pullback'],
      sessionTag: 'London/NY Overlap',
      exitTrigger: 'News Risk Trim',
      entryReason: 'Semiconductor sector relative strength; pulled back smoothly to rising 1H VWAP & EMA 21 support.',
      exitReason: 'Closed 100% slightly early at $147.20 ahead of US macro release ($2.60 before full target).',
      checklistPassed: {
        stopLossDefined: true,
        riskWithinLimit: true,
        trendAligned: true,
        calendarChecked: true,
        clearInvalidation: true,
      },
      thesis: 'Semiconductor sector relative strength; pulled back smoothly to rising 1H VWAP support.',
      executionNotes: 'Closed slightly before target ahead of US macro release.',
      lesson: 'Trim 50% before high-impact calendar prints instead of flattening entire winning position.',
      mode: 'DEMO',
    },
    {
      id: 'JRN-1005',
      createdAt: now - 74 * 3600_000,
      updatedAt: now - 74 * 3600_000,
      symbol: 'ETHUSDT',
      market: 'FUTURES',
      side: 'LONG',
      timeframe: '15m',
      strategy: 'Breakout',
      emotion: 'Anxious',
      rating: 2,
      entryPrice: 3428,
      exitPrice: 3371,
      stopLoss: 3372,
      takeProfit: 3540,
      quantity: 2.2,
      leverage: 14,
      riskAmountUsdt: 123.2,
      feeUsdt: 6.2,
      pnlUsdt: -131.6,
      outcome: 'LOSS',
      followedPlan: false,
      mistakes: ['Late Entry', 'Chased Candle', 'Ignored News'],
      setupTags: ['Volume Spike'],
      sessionTag: 'London/NY Overlap',
      exitTrigger: 'Stop-Loss Hit',
      entryReason: 'Market-bought after two big green candles 12 minutes before US employment data release.',
      exitReason: 'Whipsaw spike on the 16:30 EAT print swept $3,371 stop before reversing higher.',
      checklistPassed: {
        stopLossDefined: true,
        riskWithinLimit: true,
        trendAligned: true,
        calendarChecked: false,
        clearInvalidation: false,
      },
      thesis: 'Chased 15m impulse breakout without checking upcoming US jobs report in E.A.T.',
      executionNotes: 'Filled late on market order right into pre-news spread widening.',
      lesson: 'Always check Economic Calendar alerts and wait for post-release candle close.',
      mode: 'DEMO',
    },
    {
      id: 'JRN-1006',
      createdAt: now - 118 * 3600_000,
      updatedAt: now - 118 * 3600_000,
      symbol: 'SCOM',
      market: 'STOCKS',
      side: 'BUY',
      timeframe: '1D',
      strategy: 'Trend Pullback',
      emotion: 'Disciplined',
      rating: 5,
      entryPrice: 17.4,
      exitPrice: 18.85,
      stopLoss: 16.6,
      takeProfit: 19.2,
      quantity: 5000,
      riskAmountUsdt: 31.0,
      feeUsdt: 2.4,
      pnlUsdt: 53.6,
      outcome: 'WIN',
      followedPlan: true,
      mistakes: ['Early Exit'],
      setupTags: ['Support/Resistance', 'NSE Dividend'],
      sessionTag: 'NSE Nairobi',
      exitTrigger: 'Manual Early Exit',
      entryReason: 'Safaricom (NSE) accumulated at KSh 17.40 daily demand zone ahead of interim dividend record window.',
      exitReason: 'Locked profit at KSh 18.85 (+8.3% move, converted to USDT equiv net of NSE levies) before KSh 19.20 resistance.',
      checklistPassed: {
        stopLossDefined: true,
        riskWithinLimit: true,
        trendAligned: true,
        calendarChecked: true,
        clearInvalidation: true,
      },
      thesis: 'NSE blue-chip dividend support accumulation during quiet Nairobi morning volume.',
      executionNotes: 'Held patiently across 6 sessions; net gain shown after NSE brokerage & statutory fees.',
      lesson: 'Swing holding NSE shares avoids repeated ~2.1% transaction cost drag.',
      mode: 'DEMO',
    },
  ];
}

function loadTradingMode(): TradingMode {
  try {
    const raw = localStorage.getItem(TRADING_MODE_KEY);
    return raw === 'LIVE' ? 'LIVE' : 'DEMO';
  } catch {
    return 'DEMO';
  }
}

function loadJournalEntries(): JournalEntry[] {
  try {
    const raw = localStorage.getItem(JOURNAL_STORAGE_KEY);
    if (!raw) return createInitialJournalEntries();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return createInitialJournalEntries();
    return parsed
      .filter((e): e is JournalEntry => Boolean(e) && typeof e.id === 'string' && typeof e.symbol === 'string')
      .slice(0, MAX_JOURNAL_ENTRIES);
  } catch {
    return createInitialJournalEntries();
  }
}

function loadLocalSecurityEvents(): LocalSecurityEvent[] {
  try {
    const raw = localStorage.getItem(SECURITY_EVENTS_KEY);
    if (!raw) {
      return [
        {
          id: 'SEC-INIT',
          timestamp: Date.now() - 600_000,
          category: 'SYSTEM',
          severity: 'ok',
          action: 'SESSION_INIT',
          summary: 'Workspace initialized in DEMO protection mode · credentials isolated server-side',
        },
      ];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e): e is LocalSecurityEvent => Boolean(e) && typeof e.id === 'string' && typeof e.summary === 'string')
      .slice(0, MAX_SECURITY_EVENTS);
  } catch {
    return [];
  }
}

function isFinitePos(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function loadPersisted(): PersistedPortfolio | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedPortfolio> | null;
    if (!parsed || typeof parsed !== 'object' || !isFiniteNum(parsed.cashUsdt) || parsed.cashUsdt < 0 || !Array.isArray(parsed.tradeHistory)) {
      captureError({
        source: 'storage',
        severity: 'warning',
        module: 'hydration',
        message: 'Saved portfolio state was invalid and safely reset to defaults.',
      });
      return null;
    }

    let repairedCount = 0;
    const filterList = <T,>(arr: unknown, predicate: (item: unknown) => item is T): T[] | undefined => {
      if (!Array.isArray(arr)) return undefined;
      const valid = arr.filter(predicate);
      repairedCount += arr.length - valid.length;
      return valid;
    };

    const futuresPositions = filterList<FuturesPosition>(
      parsed.futuresPositions,
      (p): p is FuturesPosition =>
        Boolean(p) &&
        typeof p === 'object' &&
        typeof (p as FuturesPosition).id === 'string' &&
        typeof (p as FuturesPosition).symbol === 'string' &&
        ((p as FuturesPosition).side === 'LONG' || (p as FuturesPosition).side === 'SHORT') &&
        isFinitePos((p as FuturesPosition).entryPrice) &&
        isFinitePos((p as FuturesPosition).margin) &&
        isFinitePos((p as FuturesPosition).quantity) &&
        isFinitePos((p as FuturesPosition).leverage) &&
        isFiniteNum((p as FuturesPosition).liquidationPrice)
    );

    const spotHoldings = filterList<SpotHolding>(
      parsed.spotHoldings,
      (h): h is SpotHolding =>
        Boolean(h) &&
        typeof h === 'object' &&
        typeof (h as SpotHolding).symbol === 'string' &&
        typeof (h as SpotHolding).base === 'string' &&
        isFinitePos((h as SpotHolding).quantity) &&
        isFinitePos((h as SpotHolding).avgEntry)
    );

    const stockHoldings = filterList<StockHolding>(
      parsed.stockHoldings,
      (h): h is StockHolding =>
        Boolean(h) &&
        typeof h === 'object' &&
        typeof (h as StockHolding).symbol === 'string' &&
        isFinitePos((h as StockHolding).quantity) &&
        isFinitePos((h as StockHolding).avgEntry)
    );

    const p2pAds = filterList<P2PAd>(
      parsed.p2pAds,
      (a): a is P2PAd =>
        Boolean(a) &&
        typeof a === 'object' &&
        typeof (a as P2PAd).id === 'string' &&
        typeof (a as P2PAd).merchant === 'string' &&
        VALID_FIATS.has((a as P2PAd).fiat) &&
        isFinitePos((a as P2PAd).price) &&
        isFiniteNum((a as P2PAd).available) &&
        (a as P2PAd).available >= 0 &&
        Array.isArray((a as P2PAd).paymentMethods)
    );

    const p2pOrders = filterList<P2POrder>(
      parsed.p2pOrders,
      (o): o is P2POrder =>
        Boolean(o) &&
        typeof o === 'object' &&
        typeof (o as P2POrder).id === 'string' &&
        VALID_FIATS.has((o as P2POrder).fiat) &&
        isFinitePos((o as P2POrder).price) &&
        isFiniteNum((o as P2POrder).fiatAmount) &&
        isFiniteNum((o as P2POrder).cryptoAmount) &&
        isFiniteNum((o as P2POrder).createdAt)
    );

    const validTradeCategories = new Set(['FUTURES', 'SPOT', 'STOCKS', 'P2P', 'TRANSFER']);
    const tradeHistory = filterList<TradeRecord>(
      parsed.tradeHistory,
      (t): t is TradeRecord =>
        Boolean(t) &&
        typeof t === 'object' &&
        typeof (t as TradeRecord).id === 'string' &&
        typeof (t as TradeRecord).symbol === 'string' &&
        typeof (t as TradeRecord).category === 'string' &&
        validTradeCategories.has((t as TradeRecord).category) &&
        typeof (t as TradeRecord).side === 'string' &&
        (t as TradeRecord).side.length > 0 &&
        isFiniteNum((t as TradeRecord).quantity) &&
        isFiniteNum((t as TradeRecord).entryPrice) &&
        isFiniteNum((t as TradeRecord).timestamp) &&
        isFiniteNum((t as TradeRecord).realizedPnl) &&
        isFiniteNum((t as TradeRecord).notional) &&
        isFiniteNum((t as TradeRecord).fee)
    );

    const spotAlerts = filterList<SpotPriceAlert>(
      parsed.spotAlerts,
      (a): a is SpotPriceAlert =>
        Boolean(a) &&
        typeof a === 'object' &&
        typeof (a as SpotPriceAlert).id === 'string' &&
        typeof (a as SpotPriceAlert).symbol === 'string' &&
        isFinitePos((a as SpotPriceAlert).targetPrice)
    );

    const stockAlerts = filterList<StockPriceAlert>(
      parsed.stockAlerts,
      (a): a is StockPriceAlert =>
        Boolean(a) &&
        typeof a === 'object' &&
        typeof (a as StockPriceAlert).id === 'string' &&
        typeof (a as StockPriceAlert).symbol === 'string' &&
        isFinitePos((a as StockPriceAlert).targetPrice)
    );

    const trackedSignals = filterList<TrackedSpotSignal>(
      parsed.trackedSignals,
      (s): s is TrackedSpotSignal =>
        Boolean(s) &&
        typeof s === 'object' &&
        typeof (s as TrackedSpotSignal).id === 'string' &&
        typeof (s as TrackedSpotSignal).symbol === 'string' &&
        isFinitePos((s as TrackedSpotSignal).entryPrice)
    );

    const favorites = Array.isArray(parsed.favorites)
      ? parsed.favorites.filter((s): s is string => typeof s === 'string')
      : ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'NVDA', 'AAPL', 'SPY', 'QQQ'];

    const displayCurrency: DisplayCurrency = VALID_CURRENCIES.has(parsed.displayCurrency as DisplayCurrency)
      ? (parsed.displayCurrency as DisplayCurrency)
      : 'USDT';

    const rawRisk = parsed.riskSettings;
    const riskSettings: FuturesRiskSettings = {
      maxLeverage: rawRisk && isFinitePos(rawRisk.maxLeverage) ? Math.min(125, Math.max(1, rawRisk.maxLeverage)) : DEFAULT_RISK_SETTINGS.maxLeverage,
      maxRiskPerTradePct: rawRisk && isFinitePos(rawRisk.maxRiskPerTradePct) ? Math.min(25, Math.max(0.1, rawRisk.maxRiskPerTradePct)) : DEFAULT_RISK_SETTINGS.maxRiskPerTradePct,
      dailyLossLimitUsdt: rawRisk && isFinitePos(rawRisk.dailyLossLimitUsdt) ? rawRisk.dailyLossLimitUsdt : DEFAULT_RISK_SETTINGS.dailyLossLimitUsdt,
      maxOpenPositions: rawRisk && isFinitePos(rawRisk.maxOpenPositions) ? Math.min(50, Math.max(1, Math.trunc(rawRisk.maxOpenPositions))) : DEFAULT_RISK_SETTINGS.maxOpenPositions,
      enforceGuardrails: typeof rawRisk?.enforceGuardrails === 'boolean' ? rawRisk.enforceGuardrails : DEFAULT_RISK_SETTINGS.enforceGuardrails,
      lockOnDailyLimit: typeof rawRisk?.lockOnDailyLimit === 'boolean' ? rawRisk.lockOnDailyLimit : DEFAULT_RISK_SETTINGS.lockOnDailyLimit,
    };

    if (repairedCount > 0) {
      captureError({
        source: 'storage',
        severity: 'warning',
        module: 'hydration',
        message: `Quarantined ${repairedCount} malformed persisted record${repairedCount === 1 ? '' : 's'} during startup.`,
      });
    }

    return {
      cashUsdt: parsed.cashUsdt,
      futuresPositions: futuresPositions ?? createInitialFuturesPositions(),
      spotHoldings: spotHoldings ?? createInitialSpotHoldings(),
      stockHoldings: stockHoldings ?? createInitialStockHoldings(),
      p2pAds: p2pAds ?? createInitialP2PAds(),
      p2pOrders: p2pOrders ?? createInitialP2POrders(),
      tradeHistory: (tradeHistory ?? createInitialTradeHistory()).slice(0, MAX_PERSISTED_TRADES),
      favorites,
      displayCurrency,
      hideBalances: Boolean(parsed.hideBalances),
      riskSettings,
      spotAlerts,
      stockAlerts,
      trackedSignals,
      p2pSchemaVersion: typeof parsed.p2pSchemaVersion === 'number' ? parsed.p2pSchemaVersion : 1,
    };
  } catch (err) {
    captureError({
      error: err,
      source: 'storage',
      severity: 'warning',
      module: 'hydration',
      message: 'Failed to parse local portfolio storage; fell back to clean defaults.',
    });
    return null;
  }
}

export function calcFuturesPnl(pos: FuturesPosition, markPrice: number): { pnl: number; roePct: number } {
  return calculateFuturesPnl(pos, markPrice);
}

export function useTradingStore() {
  const persisted = useMemo(() => loadPersisted(), []);

  const [cryptos, setCryptos] = useState<CryptoPair[]>(() => createInitialCryptoPairs());
  const [stocks, setStocks] = useState<StockAsset[]>(() => createInitialStocks());

  // Never hydrate fake or stale local account balances/positions — read strictly from real Binance sync
  const [cashUsdt, setCashUsdt] = useState<number>(0);
  const [futuresPositions, setFuturesPositions] = useState<FuturesPosition[]>(() =>
    createInitialFuturesPositions()
  );
  const [spotHoldings, setSpotHoldings] = useState<SpotHolding[]>(() => createInitialSpotHoldings());
  const [stockHoldings, setStockHoldings] = useState<StockHolding[]>(() => createInitialStockHoldings());
  const [p2pAds, setP2pAds] = useState<P2PAd[]>(() =>
    persisted?.p2pAds && persisted.p2pAds.length > 0 ? persisted.p2pAds : createInitialP2PAds()
  );
  const [p2pOrders, setP2pOrders] = useState<P2POrder[]>(() =>
    persisted?.p2pOrders ? persisted.p2pOrders : createInitialP2POrders()
  );
  const [tradeHistory, setTradeHistory] = useState<TradeRecord[]>(() => persisted?.tradeHistory ?? []);
  const [favorites, setFavorites] = useState<string[]>(
    () => persisted?.favorites ?? ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'NVDA', 'AAPL', 'SPY', 'QQQ']
  );
  const [displayCurrency, setDisplayCurrency] = useState<DisplayCurrency>(
    () => persisted?.displayCurrency ?? 'USDT'
  );
  const [hideBalances, setHideBalances] = useState<boolean>(() => persisted?.hideBalances ?? false);
  const [riskSettings, setRiskSettings] = useState<FuturesRiskSettings>(() => ({
    ...DEFAULT_RISK_SETTINGS,
    ...(persisted?.riskSettings ?? {}),
  }));
  const [spotAlerts, setSpotAlerts] = useState<SpotPriceAlert[]>(
    () => persisted?.spotAlerts ?? createDefaultSpotAlerts()
  );
  const [stockAlerts, setStockAlerts] = useState<StockPriceAlert[]>(
    () => persisted?.stockAlerts ?? createDefaultStockAlerts()
  );
  const [trackedSignals, setTrackedSignals] = useState<TrackedSpotSignal[]>(
    () => persisted?.trackedSignals ?? createDefaultTrackedSignals()
  );
  const [isLiveFeed, setIsLiveFeed] = useState<boolean>(true);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [lastScanAt, setLastScanAt] = useState<number>(() => Date.now());
  const [isScanning, setIsScanning] = useState<boolean>(false);

  const timersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
    };
  }, []);

  const scheduleTimeout = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
    return id;
  }, []);

  const pushToast = useCallback(
    (title: string, description?: string, tone: ToastMessage['tone'] = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, description, tone }]);
      scheduleTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3800);
    },
    [scheduleTimeout]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Live Binance stream & account sync state
  const [binanceFeedStatus, setBinanceFeedStatus] = useState<'connecting' | 'live' | 'fallback'>('connecting');
  const [streamTransport, setStreamTransport] = useState<'ws-sse' | 'rest' | 'connecting'>('connecting');
  const [streamIntervalMs, setStreamIntervalMs] = useState<number>(250);
  const [binanceEnv, setBinanceEnv] = useState<BinanceEnv>('demo');
  const [lastBinanceTickAt, setLastBinanceTickAt] = useState<number | null>(null);
  const [nextFundingTimeMs, setNextFundingTimeMs] = useState<number | null>(null);
  const [binanceSyncedAt, setBinanceSyncedAt] = useState<number | null>(null);
  const [isAccountSyncedToBinance, setIsAccountSyncedToBinance] = useState<boolean>(false);
  const [binanceAccount, setBinanceAccount] = useState<BinanceAccountSnapshot | null>(null);
  const [binanceRecentTrades, setBinanceRecentTrades] = useState<BinanceAccountTradeItem[]>([]);
  const [isOperatorUnlocked, setIsOperatorUnlocked] = useState<boolean>(() => Boolean(getOperatorToken()));
  const [operatorAuthMode, setOperatorAuthMode] = useState<'env' | 'claimed' | 'unclaimed'>('env');
  const [executionMode, setExecutionModeState] = useState<ExecutionControlMode>('AUTO');
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number>(0);
  const hasHydratedBinancePricesRef = useRef(false);
  const liveBinanceActiveRef = useRef(false);
  const liveEquitySymbolsRef = useRef<Set<string>>(new Set());
  const sseConnectedRef = useRef(false);
  const klineLoadedAtRef = useRef<Map<string, number>>(new Map());

  // Global Demo / Live trading mode, Trading Journal & Client Security Events
  const [tradingMode, setTradingModeState] = useState<TradingMode>(() => loadTradingMode());
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>(() => loadJournalEntries());
  const [securityEvents, setSecurityEvents] = useState<LocalSecurityEvent[]>(() => loadLocalSecurityEvents());

  // Keep the platform cleanly in DEMO mode while Mainnet is coming soon (non-mainnet environments)
  useEffect(() => {
    if (binanceEnv !== 'mainnet' && tradingMode === 'LIVE') {
      setTradingModeState('DEMO');
    }
  }, [binanceEnv, tradingMode]);

  useEffect(() => {
    try {
      localStorage.setItem(TRADING_MODE_KEY, tradingMode);
    } catch {
      // Ignore storage errors
    }
  }, [tradingMode]);

  useEffect(() => {
    try {
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(journalEntries.slice(0, MAX_LS_JOURNAL)));
    } catch {
      // Ignore localStorage quota — full journal is preserved in IndexedDB
    }
    void idbSetJson(IDB_JOURNAL_KEY, journalEntries.slice(0, MAX_JOURNAL_ENTRIES));
  }, [journalEntries]);

  useEffect(() => {
    try {
      localStorage.setItem(SECURITY_EVENTS_KEY, JSON.stringify(securityEvents.slice(0, MAX_SECURITY_EVENTS)));
    } catch {
      // Ignore storage errors
    }
    void idbSetJson(IDB_SECURITY_KEY, securityEvents.slice(0, MAX_SECURITY_EVENTS));
  }, [securityEvents]);

  // Startup high-capacity IndexedDB hydration: recovers older trades, P2P orders/ads,
  // alerts, preferences, and full journal history even if localStorage was evicted/capped.
  const idbHydratedRef = useRef(false);
  useEffect(() => {
    if (idbHydratedRef.current) return;
    idbHydratedRef.current = true;
    let cancelled = false;
    void (async () => {
      const [idbPortfolio, idbJournal, idbSecurity] = await Promise.all([
        idbGetJson<Partial<PersistedPortfolio>>(IDB_PORTFOLIO_KEY),
        idbGetJson<JournalEntry[]>(IDB_JOURNAL_KEY),
        idbGetJson<LocalSecurityEvent[]>(IDB_SECURITY_KEY),
      ]);
      if (cancelled) return;

      if (idbPortfolio && typeof idbPortfolio === 'object') {
        if (Array.isArray(idbPortfolio.tradeHistory) && idbPortfolio.tradeHistory.length > 0) {
          setTradeHistory((prev) => {
            const seen = new Set(prev.map((t) => t.id));
            const merged = [...prev];
            for (const item of idbPortfolio.tradeHistory!) {
              if (item && typeof item.id === 'string' && !seen.has(item.id)) {
                seen.add(item.id);
                merged.push(item);
              }
            }
            return merged.sort((a, b) => b.timestamp - a.timestamp).slice(0, MAX_PERSISTED_TRADES);
          });
        }
        if (Array.isArray(idbPortfolio.p2pOrders) && idbPortfolio.p2pOrders.length > 0) {
          setP2pOrders((prev) => {
            const seen = new Set(prev.map((o) => o.id));
            const merged = [...prev];
            for (const o of idbPortfolio.p2pOrders!) {
              if (o && typeof o.id === 'string' && !seen.has(o.id)) {
                seen.add(o.id);
                merged.push(o);
              }
            }
            return merged.slice(0, MAX_PERSISTED_P2P_ORDERS);
          });
        }
        if (Array.isArray(idbPortfolio.p2pAds) && idbPortfolio.p2pAds.length > 0) {
          setP2pAds((prev) => {
            const seen = new Set(prev.map((a) => a.id));
            const merged = [...prev];
            for (const a of idbPortfolio.p2pAds!) {
              if (a && typeof a.id === 'string' && !seen.has(a.id)) {
                seen.add(a.id);
                merged.push(a);
              }
            }
            return merged.slice(0, MAX_PERSISTED_P2P_ADS);
          });
        }
        if (Array.isArray(idbPortfolio.favorites) && idbPortfolio.favorites.length > 0) {
          setFavorites((prev) => Array.from(new Set([...prev, ...idbPortfolio.favorites!])));
        }
        if (Array.isArray(idbPortfolio.spotAlerts) && idbPortfolio.spotAlerts.length > 0) {
          setSpotAlerts((prev) => {
            const seen = new Set(prev.map((a) => a.id));
            const extra = idbPortfolio.spotAlerts!.filter((a) => a && !seen.has(a.id));
            return extra.length > 0 ? [...prev, ...extra] : prev;
          });
        }
        if (Array.isArray(idbPortfolio.stockAlerts) && idbPortfolio.stockAlerts.length > 0) {
          setStockAlerts((prev) => {
            const seen = new Set(prev.map((a) => a.id));
            const extra = idbPortfolio.stockAlerts!.filter((a) => a && !seen.has(a.id));
            return extra.length > 0 ? [...prev, ...extra] : prev;
          });
        }
        if (Array.isArray(idbPortfolio.trackedSignals) && idbPortfolio.trackedSignals.length > 0) {
          setTrackedSignals((prev) => {
            const seen = new Set(prev.map((s) => s.id));
            const extra = idbPortfolio.trackedSignals!.filter((s) => s && !seen.has(s.id));
            return extra.length > 0 ? [...prev, ...extra] : prev;
          });
        }
        if (VALID_CURRENCIES.has(idbPortfolio.displayCurrency as DisplayCurrency) && !persisted?.displayCurrency) {
          setDisplayCurrency(idbPortfolio.displayCurrency as DisplayCurrency);
        }
        if (typeof idbPortfolio.hideBalances === 'boolean' && persisted?.hideBalances === undefined) {
          setHideBalances(idbPortfolio.hideBalances);
        }
        if (idbPortfolio.riskSettings && !persisted?.riskSettings) {
          setRiskSettings((prev) => ({ ...prev, ...idbPortfolio.riskSettings }));
        }
      }

      if (Array.isArray(idbJournal) && idbJournal.length > 0) {
        setJournalEntries((prev) => {
          const seen = new Set(prev.map((j) => j.id));
          const merged = [...prev];
          for (const j of idbJournal) {
            if (j && typeof j.id === 'string' && !seen.has(j.id)) {
              seen.add(j.id);
              merged.push(j);
            }
          }
          return merged.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_JOURNAL_ENTRIES);
        });
      }

      if (Array.isArray(idbSecurity) && idbSecurity.length > 0) {
        setSecurityEvents((prev) => {
          const seen = new Set(prev.map((s) => s.id));
          const merged = [...prev];
          for (const s of idbSecurity) {
            if (s && typeof s.id === 'string' && !seen.has(s.id)) {
              seen.add(s.id);
              merged.push(s);
            }
          }
          return merged.sort((a, b) => b.timestamp - a.timestamp).slice(0, MAX_SECURITY_EVENTS);
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [persisted]);

  const recordLocalSecurityEvent = useCallback(
    (entry: Omit<LocalSecurityEvent, 'id' | 'timestamp'>) => {
      const full: LocalSecurityEvent = {
        ...entry,
        id: `SEC-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
        timestamp: Date.now(),
      };
      setSecurityEvents((prev) => [full, ...prev].slice(0, MAX_SECURITY_EVENTS));
    },
    []
  );

  const clearLocalSecurityEvents = useCallback(() => {
    setSecurityEvents([]);
  }, []);

  const setTradingMode = useCallback(
    (nextMode: TradingMode) => {
      setTradingModeState(nextMode);
      recordLocalSecurityEvent({
        category: 'MODE',
        severity: nextMode === 'LIVE' ? 'warn' : 'ok',
        action: nextMode === 'LIVE' ? 'MODE_LIVE_ARMED' : 'MODE_DEMO_ACTIVE',
        summary:
          nextMode === 'LIVE'
            ? `Switched workspace mode to LIVE trading (direct Binance execution routed via Level 3 risk gates)`
            : `Switched workspace mode to DEMO simulation (paper balances & local sandbox)`,
      });
      if (binanceExchangeGateway.getToken()) {
        void binanceExchangeGateway.logSecurityEvent(nextMode === 'LIVE' ? 'MODE_SWITCH_LIVE' : 'MODE_SWITCH_DEMO');
      }
      pushToast(
        nextMode === 'LIVE' ? 'Live trading mode armed' : 'Demo trading mode active',
        nextMode === 'LIVE'
          ? 'All automated orders in Level 3 target your connected Binance account.'
          : 'Simulated paper balances active. Live Binance execution paused unless routed manually.',
        nextMode === 'LIVE' ? 'info' : 'success'
      );
    },
    [pushToast, recordLocalSecurityEvent]
  );

  const addJournalEntry = useCallback(
    (draft: Omit<JournalEntry, 'id' | 'createdAt' | 'updatedAt'>) => {
      const now = Date.now();
      const created: JournalEntry = {
        ...draft,
        id: `JRN-${Math.floor(1000 + Math.random() * 9000)}`,
        createdAt: now,
        updatedAt: now,
      };
      setJournalEntries((prev) => [created, ...prev].slice(0, MAX_JOURNAL_ENTRIES));
      pushToast('Journal entry saved', `${created.symbol} ${created.side} · ${created.strategy}`, 'success');
      return created;
    },
    [pushToast]
  );

  const updateJournalEntry = useCallback(
    (id: string, patch: Partial<Omit<JournalEntry, 'id' | 'createdAt'>>) => {
      setJournalEntries((prev) =>
        prev.map((e) => (e.id === id ? { ...e, ...patch, updatedAt: Date.now() } : e))
      );
      pushToast('Journal entry updated', 'Saved trade review changes.', 'info');
    },
    [pushToast]
  );

  const deleteJournalEntry = useCallback(
    (id: string) => {
      setJournalEntries((prev) => prev.filter((e) => e.id !== id));
      pushToast('Journal entry deleted', 'Removed entry from your trading journal.', 'info');
    },
    [pushToast]
  );

  const buildImportedEntry = useCallback(
    (trade: TradeRecord, idxOffset = 0): JournalEntry => {
      const now = Date.now();
      const side: JournalEntry['side'] =
        trade.side === 'LONG' || trade.side === 'SHORT' || trade.side === 'BUY' || trade.side === 'SELL'
          ? trade.side
          : 'BUY';
      const outcome: JournalEntry['outcome'] =
        trade.outcome === 'WIN' ? 'WIN' : trade.outcome === 'LOSS' ? 'LOSS' : trade.exitPrice ? 'BREAKEVEN' : 'OPEN';
      const estRisk =
        outcome === 'LOSS' && trade.realizedPnl < 0
          ? Number(Math.abs(trade.realizedPnl).toFixed(2))
          : trade.notional > 0
            ? Number(Math.max(5, trade.notional * (trade.category === 'FUTURES' ? 0.015 : 0.02)).toFixed(2))
            : undefined;
      return {
        id: `JRN-${Math.floor(1000 + Math.random() * 8999)}-${idxOffset}`,
        createdAt: trade.timestamp,
        updatedAt: now,
        linkedTradeId: trade.id,
        symbol: trade.symbol,
        market: trade.category === 'TRANSFER' ? 'SPOT' : trade.category,
        side,
        timeframe: trade.category === 'STOCKS' ? '1H' : '15m',
        strategy: trade.category === 'P2P' ? 'P2P Arbitrage' : 'Breakout',
        emotion: 'Calm',
        rating: outcome === 'WIN' ? 4 : outcome === 'LOSS' ? 2 : 3,
        entryPrice: trade.entryPrice,
        exitPrice: trade.exitPrice,
        quantity: trade.quantity,
        leverage: trade.leverage,
        feeUsdt: trade.fee,
        riskAmountUsdt: estRisk,
        pnlUsdt: trade.realizedPnl,
        outcome,
        followedPlan: outcome !== 'LOSS',
        mistakes:
          trade.category === 'FUTURES' && typeof trade.leverage === 'number' && trade.leverage > 12
            ? ['Over-Leveraged']
            : [],
        exitTrigger:
          outcome === 'OPEN'
            ? 'Still Open'
            : outcome === 'WIN'
              ? 'Take-Profit Hit'
              : 'Stop-Loss Hit',
        entryReason: trade.note || '',
        exitReason:
          outcome === 'OPEN'
            ? ''
            : trade.exitPrice
              ? `Closed at ${trade.exitPrice} (${outcome})`
              : '',
        needsReview: true,
        thesis: trade.note || `Imported ${trade.category} ${side} execution (${trade.id}).`,
        executionNotes: `Qty ${trade.quantity} · Notional $${trade.notional.toFixed(2)} · Fee $${trade.fee.toFixed(2)}${trade.leverage ? ` · ${trade.leverage}×` : ''}`,
        lesson: '',
        mode: trade.env === 'mainnet' ? 'LIVE' : tradingMode,
      };
    },
    [tradingMode]
  );

  const importTradeToJournal = useCallback(
    (trade: TradeRecord): boolean => {
      if (journalEntries.some((e) => e.linkedTradeId === trade.id)) {
        pushToast('Already journaled', `Trade ${trade.id} is already in your journal.`, 'info');
        return false;
      }
      if (trade.category === 'TRANSFER') return false;
      const entry = buildImportedEntry(trade, 0);
      setJournalEntries((prev) => [entry, ...prev].slice(0, MAX_JOURNAL_ENTRIES));
      pushToast('Imported to journal', `Added ${trade.symbol} (${trade.id}) for post-trade review.`, 'success');
      return true;
    },
    [journalEntries, buildImportedEntry, pushToast]
  );

  const importAllTradesToJournal = useCallback(
    (trades: TradeRecord[], silent = false): number => {
      const existingNow = new Set(journalEntries.map((e) => e.linkedTradeId).filter(Boolean));
      const candidates = trades.filter((t) => t.category !== 'TRANSFER' && !existingNow.has(t.id));
      if (candidates.length === 0) return 0;

      setJournalEntries((prev) => {
        const existing = new Set(prev.map((e) => e.linkedTradeId).filter(Boolean));
        const toAdd: JournalEntry[] = [];
        let i = 0;
        for (const t of candidates) {
          if (existing.has(t.id)) continue;
          existing.add(t.id);
          toAdd.push(buildImportedEntry(t, ++i));
        }
        if (toAdd.length === 0) return prev;
        return [...toAdd, ...prev].slice(0, MAX_JOURNAL_ENTRIES);
      });

      if (!silent) {
        pushToast(
          'Trades synced to journal',
          `Added ${candidates.length} executed trade${candidates.length === 1 ? '' : 's'} — click Add Entry/Exit Reason to complete review.`,
          'success'
        );
      }
      return candidates.length;
    },
    [journalEntries, buildImportedEntry, pushToast]
  );

  const latestWorkspaceSnapshotRef = useRef<{
    full: PersistedPortfolio;
    compact: PersistedPortfolio;
    journal: JournalEntry[];
    security: LocalSecurityEvent[];
  } | null>(null);

  const flushWorkspacePersistenceSync = useCallback(() => {
    const snap = latestWorkspaceSnapshotRef.current;
    if (!snap) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snap.compact));
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(snap.journal.slice(0, MAX_LS_JOURNAL)));
      localStorage.setItem(SECURITY_EVENTS_KEY, JSON.stringify(snap.security.slice(0, MAX_SECURITY_EVENTS)));
    } catch {
      // Best effort synchronous flush on page exit
    }
    void idbSetJson(IDB_PORTFOLIO_KEY, snap.full);
    void idbSetJson(IDB_JOURNAL_KEY, snap.journal.slice(0, MAX_JOURNAL_ENTRIES));
    void idbSetJson(IDB_SECURITY_KEY, snap.security.slice(0, MAX_SECURITY_EVENTS));
  }, []);

  useEffect(() => {
    const full: PersistedPortfolio = {
      cashUsdt: 0,
      futuresPositions: [],
      spotHoldings: [],
      stockHoldings: [],
      p2pAds: p2pAds.slice(0, MAX_PERSISTED_P2P_ADS),
      p2pOrders: p2pOrders.slice(0, MAX_PERSISTED_P2P_ORDERS),
      tradeHistory: tradeHistory.slice(0, MAX_PERSISTED_TRADES),
      favorites,
      displayCurrency,
      hideBalances,
      riskSettings,
      spotAlerts,
      stockAlerts,
      trackedSignals,
      p2pSchemaVersion: 2,
    };
    const compact: PersistedPortfolio = {
      ...full,
      p2pAds: p2pAds.slice(0, MAX_LS_P2P_ADS),
      p2pOrders: p2pOrders.slice(0, MAX_LS_P2P_ORDERS),
      tradeHistory: tradeHistory.slice(0, MAX_LS_TRADES),
    };
    latestWorkspaceSnapshotRef.current = {
      full,
      compact,
      journal: journalEntries,
      security: securityEvents,
    };

    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
      } catch (err) {
        captureError({
          error: err,
          source: 'storage',
          severity: 'warning',
          module: 'persistence',
          message: 'localStorage compact mirror hit quota; full state saved to IndexedDB.',
        });
      }
      void idbSetJson(IDB_PORTFOLIO_KEY, full);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    p2pAds,
    p2pOrders,
    tradeHistory,
    favorites,
    displayCurrency,
    hideBalances,
    riskSettings,
    spotAlerts,
    stockAlerts,
    trackedSignals,
    journalEntries,
    securityEvents,
  ]);

  // Flush immediately before browser tab close, reload, or app backgrounding
  useEffect(() => {
    const onPageHide = () => flushWorkspacePersistenceSync();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushWorkspacePersistenceSync();
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [flushWorkspacePersistenceSync]);

  // Price maps for fast lookup
  const cryptoMap = useMemo(() => {
    const m = new Map<string, CryptoPair>();
    cryptos.forEach((c) => m.set(c.symbol, c));
    return m;
  }, [cryptos]);

  const stockMap = useMemo(() => {
    const m = new Map<string, StockAsset>();
    stocks.forEach((s) => m.set(s.symbol, s));
    return m;
  }, [stocks]);

  // Portfolio metrics computed dynamically
  const metrics = useMemo(() => {
    let futuresMargin = 0;
    let futuresUnrealized = 0;
    for (const pos of futuresPositions) {
      futuresMargin += pos.margin;
      const mark = cryptoMap.get(pos.symbol)?.price ?? pos.entryPrice;
      futuresUnrealized += calcFuturesPnl(pos, mark).pnl;
    }

    let spotValue = 0;
    let spotCost = 0;
    for (const h of spotHoldings) {
      const price = cryptoMap.get(h.symbol)?.price ?? h.avgEntry;
      spotValue += h.quantity * price;
      spotCost += h.quantity * h.avgEntry;
    }
    const spotUnrealized = spotValue - spotCost;

    let stockValue = 0;
    let stockCost = 0;
    for (const h of stockHoldings) {
      const stk = stockMap.get(h.symbol);
      const price = stk?.price ?? h.avgEntry;
      const fx = equityFxToUsd(stk);
      stockValue += h.quantity * price * fx;
      stockCost += h.quantity * h.avgEntry * fx;
    }
    const stockUnrealized = stockValue - stockCost;

    const p2pEscrowValue = p2pOrders
      .filter((o) => o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_RELEASE' || o.status === 'DISPUTED')
      .reduce((acc, o) => acc + o.cryptoAmount, 0);

    const useBinanceEquity = Boolean(
      isAccountSyncedToBinance &&
        binanceAccount &&
        (binanceAccount.spotReachable || binanceAccount.futuresReachable)
    );
    const spotUsdtTotal =
      useBinanceEquity && binanceAccount?.spotReachable
        ? binanceAccount.spotUsdtFree + binanceAccount.spotUsdtLocked
        : 0;
    const futuresWalletUsdt =
      useBinanceEquity && binanceAccount?.futuresReachable
        ? binanceAccount.futuresWalletUsdt
        : 0;

    // When synced to Binance (Demo, Testnet, or Live), match Binance's real mark-to-market equity
    // using live 250ms SSE prices for Spot assets & Futures unrealized PnL.
    // Note: Binance futuresWalletUsdt already includes locked initial margin.
    const unrealizedPnl = useBinanceEquity
      ? futuresUnrealized + spotUnrealized
      : futuresUnrealized + spotUnrealized + stockUnrealized;
    const totalEquity = useBinanceEquity
      ? spotUsdtTotal + spotValue + futuresWalletUsdt + futuresUnrealized
      : cashUsdt + futuresMargin + futuresUnrealized + spotValue + stockValue;

    const nowRef = Date.now();
    const todayTrades = tradeHistory.filter(
      (t) =>
        t.category !== 'TRANSFER' &&
        (isSameLocalDay(t.timestamp, nowRef) ||
          (t.isToday && nowRef - t.timestamp < 24 * 3600_000 && !isAccountSyncedToBinance))
    );
    const realizedPnlToday = todayTrades.reduce((acc, t) => acc + t.realizedPnl, 0);
    const totalFeesToday = todayTrades.reduce((acc, t) => acc + t.fee, 0);
    const volumeToday = todayTrades.reduce((acc, t) => acc + t.notional, 0);

    const winsToday = todayTrades.filter((t) => t.outcome === 'WIN').length;
    const lossesToday = todayTrades.filter((t) => t.outcome === 'LOSS').length;
    const closedCountToday = winsToday + lossesToday;
    const winRate = closedCountToday > 0 ? (winsToday / closedCountToday) * 100 : 0;

    const grossProfit = todayTrades
      .filter((t) => t.realizedPnl > 0)
      .reduce((acc, t) => acc + t.realizedPnl, 0);
    const grossLoss = Math.abs(
      todayTrades.filter((t) => t.realizedPnl < 0).reduce((acc, t) => acc + t.realizedPnl, 0)
    );
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 9.99 : 0;

    const openTradesCount =
      futuresPositions.length +
      p2pOrders.filter(
        (o) =>
          o.status === 'PENDING_PAYMENT' ||
          o.status === 'ESCROW_RELEASE' ||
          o.status === 'DISPUTED'
      ).length;

    const totalTradesToday = todayTrades.length + openTradesCount;
    const netPnlToday = realizedPnlToday + unrealizedPnl;
    const startEquity24h = Math.max(1, totalEquity - netPnlToday);
    const change24hPct = (netPnlToday / startEquity24h) * 100;

    const allClosed = tradeHistory.filter((t) => t.outcome === 'WIN' || t.outcome === 'LOSS');
    const bestTrade = allClosed.reduce((max, t) => Math.max(max, t.realizedPnl), 0);
    const worstTrade = allClosed.reduce((min, t) => Math.min(min, t.realizedPnl), 0);
    const avgWin = winsToday > 0 ? grossProfit / winsToday : 0;
    const avgLoss = lossesToday > 0 ? grossLoss / lossesToday : 0;
    const totalFeesAll = tradeHistory.reduce((acc, t) => acc + t.fee, 0);

    return {
      cashUsdt,
      totalEquity,
      spotUsdtTotal,
      futuresWalletUsdt,
      useBinanceEquity,
      futuresMargin,
      futuresUnrealized,
      spotValue,
      spotUnrealized,
      stockValue,
      stockUnrealized,
      p2pEscrowValue,
      unrealizedPnl,
      realizedPnlToday,
      netPnlToday,
      change24hPct,
      totalTradesToday,
      closedCountToday,
      openTradesCount,
      winsToday,
      lossesToday,
      winRate,
      grossProfit,
      grossLoss,
      profitFactor,
      totalFeesToday,
      totalFeesAll,
      volumeToday,
      bestTrade,
      worstTrade,
      avgWin,
      avgLoss,
    };
  }, [
    cashUsdt,
    futuresPositions,
    spotHoldings,
    stockHoldings,
    p2pOrders,
    tradeHistory,
    cryptoMap,
    stockMap,
    isAccountSyncedToBinance,
    binanceAccount,
  ]);

  // Dynamic 24-hour performance chart series
  const [perfSeries, setPerfSeries] = useState<PerfPoint[]>(() =>
    createInitialPerfSeries(metrics.totalEquity, metrics.realizedPnlToday, metrics.unrealizedPnl)
  );
  const rebasedPerfKeyRef = useRef<string | null>(null);
  const lastPerfCommitAtRef = useRef<number>(0);

  // Sync latest point of 24-hour curve whenever equity/pnl moves, and rebase cleanly on Binance wallet connect
  useEffect(() => {
    if (
      !Number.isFinite(metrics.totalEquity) ||
      !Number.isFinite(metrics.realizedPnlToday) ||
      !Number.isFinite(metrics.unrealizedPnl) ||
      !Number.isFinite(metrics.netPnlToday)
    ) {
      return;
    }

    if (metrics.useBinanceEquity && metrics.totalEquity > 0) {
      const envKey = `binance:${binanceEnv}`;
      if (rebasedPerfKeyRef.current !== envKey) {
        rebasedPerfKeyRef.current = envKey;
        const baseEq = Math.max(0, metrics.totalEquity - metrics.netPnlToday);
        const now = Date.now();
        const seeded: PerfPoint[] = Array.from({ length: 24 }, (_, i) => {
          const ts = now - (23 - i) * 3600_000;
          const d = new Date(ts);
          const label = d.toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          });
          const progress = i / 23;
          const eq = i === 23 ? metrics.totalEquity : baseEq + metrics.netPnlToday * progress;
          const net = i === 23 ? metrics.netPnlToday : metrics.netPnlToday * progress;
          return {
            time: ts,
            label,
            equity: Number(eq.toFixed(2)),
            realizedCum: Number((metrics.realizedPnlToday * progress).toFixed(2)),
            unrealized: i === 23 ? Number(metrics.unrealizedPnl.toFixed(2)) : 0,
            netPnl: Number(net.toFixed(2)),
            hourlyPnl: i === 23 ? Number(metrics.realizedPnlToday.toFixed(2)) : 0,
            trades: i === 23 ? metrics.totalTradesToday : 0,
          };
        });
        setPerfSeries(seeded);
        return;
      }
    }

    setPerfSeries((prev) => {
      if (prev.length === 0) return prev;
      const now = Date.now();
      const d = new Date(now);
      const label = d.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const last = prev[prev.length - 1];
      const nextEq = Number(metrics.totalEquity.toFixed(2));
      const nextRealized = Number(metrics.realizedPnlToday.toFixed(2));
      const nextUnrealized = Number(metrics.unrealizedPnl.toFixed(2));
      const nextNet = Number(metrics.netPnlToday.toFixed(2));

      const isStructuralChange =
        last.realizedCum !== nextRealized ||
        last.trades !== metrics.totalTradesToday ||
        last.label !== label;

      if (
        !isStructuralChange &&
        last.equity === nextEq &&
        last.unrealized === nextUnrealized
      ) {
        return prev;
      }

      // Throttle purely mark-to-market curve redraws to ~2s while live numeric KPIs keep updating sub-second
      if (!isStructuralChange && now - lastPerfCommitAtRef.current < 2000) {
        return prev;
      }
      lastPerfCommitAtRef.current = now;

      const prevRealized = prev.length > 1 ? prev[prev.length - 2].realizedCum : 0;
      const updatedPoint: PerfPoint = {
        ...last,
        time: now,
        label,
        equity: nextEq,
        realizedCum: nextRealized,
        unrealized: nextUnrealized,
        netPnl: nextNet,
        hourlyPnl: Number((nextRealized - prevRealized).toFixed(2)),
        trades: metrics.totalTradesToday,
      };

      // Append a new live snapshot point if a full hour elapsed; otherwise update latest point smoothly
      if (now - last.time >= 3600_000) {
        return [...prev.slice(-47), updatedPoint];
      }
      const copy = [...prev];
      copy[copy.length - 1] = updatedPoint;
      return copy;
    });
  }, [
    metrics.totalEquity,
    metrics.realizedPnlToday,
    metrics.unrealizedPnl,
    metrics.netPnlToday,
    metrics.totalTradesToday,
    metrics.useBinanceEquity,
    binanceEnv,
  ]);

  // Refs for reading current market/position/alert state inside tick without React 19 batched-updater side effects
  const cryptosRef = useRef(cryptos);
  cryptosRef.current = cryptos;
  const stocksRef = useRef(stocks);
  stocksRef.current = stocks;
  const positionsRef = useRef(futuresPositions);
  positionsRef.current = futuresPositions;
  const alertsRef = useRef(spotAlerts);
  alertsRef.current = spotAlerts;
  const stockAlertsRef = useRef(stockAlerts);
  stockAlertsRef.current = stockAlerts;
  const signalsRef = useRef(trackedSignals);
  signalsRef.current = trackedSignals;
  const tickFailureCountRef = useRef(0);

  // Live micro-tick market engine (every 1.6s, pauses while tab is hidden, with circuit breaker)
  useEffect(() => {
    if (!isLiveFeed) return;
    tickFailureCountRef.current = 0;

    const interval = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;

      try {
        const triggeredCloses: Array<{ pos: FuturesPosition; exitPrice: number; reason: string }> = [];
        const closedPosIds = new Set<string>();
        const triggeredAlerts: SpotPriceAlert[] = [];
        const triggeredStockAlerts: StockPriceAlert[] = [];
        const updatedSignalStatus: Array<{ id: string; symbol: string; status: 'TARGET_HIT' | 'STOPPED' }> = [];

        const nextCryptos = cryptosRef.current.map((pair) => {
          // When real live Binance tickers are streaming, keep real prices untouched instead of random-walking them
          if (liveBinanceActiveRef.current) {
            return pair;
          }
          const safeDec = Math.max(0, Math.min(8, Math.trunc(pair.decimals || 2)));
          const drift = (Math.random() - 0.497) * pair.volatility * 0.42;
          const rawNext = Math.max(pair.open24h * 0.4, pair.price * (1 + drift));
          const rounded = Number.isFinite(rawNext) ? Number(rawNext.toFixed(safeDec)) : pair.price;
          const lastCandles = [...pair.candles];
          const lastC = lastCandles[lastCandles.length - 1];
          if (lastC) {
            lastCandles[lastCandles.length - 1] = {
              ...lastC,
              close: rounded,
              high: Math.max(lastC.high, rounded),
              low: Math.min(lastC.low, rounded),
              volume: lastC.volume + Math.random() * 110,
            };
          }

          // Check TP / SL / Liquidation for open futures
          for (const pos of positionsRef.current) {
            if (pos.symbol !== pair.symbol || closedPosIds.has(pos.id)) continue;
            if (pos.side === 'LONG') {
              if (pos.liquidationPrice > 0 && rounded <= pos.liquidationPrice) {
                closedPosIds.add(pos.id);
                triggeredCloses.push({ pos, exitPrice: pos.liquidationPrice, reason: 'Liquidated' });
              } else if (pos.takeProfit && rounded >= pos.takeProfit) {
                closedPosIds.add(pos.id);
                triggeredCloses.push({ pos, exitPrice: pos.takeProfit, reason: 'Take Profit hit' });
              } else if (pos.stopLoss && rounded <= pos.stopLoss) {
                closedPosIds.add(pos.id);
                triggeredCloses.push({ pos, exitPrice: pos.stopLoss, reason: 'Stop Loss hit' });
              }
            } else {
              if (pos.liquidationPrice > 0 && rounded >= pos.liquidationPrice) {
                closedPosIds.add(pos.id);
                triggeredCloses.push({ pos, exitPrice: pos.liquidationPrice, reason: 'Liquidated' });
              } else if (pos.takeProfit && rounded <= pos.takeProfit) {
                closedPosIds.add(pos.id);
                triggeredCloses.push({ pos, exitPrice: pos.takeProfit, reason: 'Take Profit hit' });
              } else if (pos.stopLoss && rounded >= pos.stopLoss) {
                closedPosIds.add(pos.id);
                triggeredCloses.push({ pos, exitPrice: pos.stopLoss, reason: 'Stop Loss hit' });
              }
            }
          }

          // Check active Spot price alerts
          for (const al of alertsRef.current) {
            if (al.status !== 'ACTIVE' || al.symbol !== pair.symbol) continue;
            if (
              (al.condition === 'ABOVE' && rounded >= al.targetPrice) ||
              (al.condition === 'BELOW' && rounded <= al.targetPrice)
            ) {
              triggeredAlerts.push(al);
            }
          }

          // Check active tracked Spot signals
          for (const sig of signalsRef.current) {
            if (sig.status !== 'ACTIVE' || sig.symbol !== pair.symbol) continue;
            const isSell = sig.verdict.includes('Sell');
            if (!isSell) {
              if (rounded >= sig.targetPrice) {
                updatedSignalStatus.push({ id: sig.id, symbol: sig.symbol, status: 'TARGET_HIT' });
              } else if (rounded <= sig.stopLoss) {
                updatedSignalStatus.push({ id: sig.id, symbol: sig.symbol, status: 'STOPPED' });
              }
            } else {
              if (rounded <= sig.targetPrice) {
                updatedSignalStatus.push({ id: sig.id, symbol: sig.symbol, status: 'TARGET_HIT' });
              } else if (rounded >= sig.stopLoss) {
                updatedSignalStatus.push({ id: sig.id, symbol: sig.symbol, status: 'STOPPED' });
              }
            }
          }

          return {
            ...pair,
            price: rounded,
            high24h: Math.max(pair.high24h, rounded),
            low24h: Math.min(pair.low24h, rounded),
            volume24h: pair.volume24h + Math.random() * 650_000,
            candles: lastCandles,
          };
        });

        const nextStocks = stocksRef.current.map((stk) => {
          if (liveEquitySymbolsRef.current.has(stk.symbol)) {
            return stk;
          }
          const drift = (Math.random() - 0.498) * stk.volatility * 0.3;
          const rawNext = Math.max(stk.open24h * 0.5, stk.price * (1 + drift));
          const rounded = Number.isFinite(rawNext) ? Number(rawNext.toFixed(2)) : stk.price;
          const lastCandles = [...stk.candles];
          const lastC = lastCandles[lastCandles.length - 1];
          if (lastC) {
            lastCandles[lastCandles.length - 1] = {
              ...lastC,
              close: rounded,
              high: Math.max(lastC.high, rounded),
              low: Math.min(lastC.low, rounded),
              volume: lastC.volume + Math.random() * 80,
            };
          }

          for (const al of stockAlertsRef.current) {
            if (al.status !== 'ACTIVE' || al.symbol !== stk.symbol) continue;
            if (
              (al.condition === 'ABOVE' && rounded >= al.targetPrice) ||
              (al.condition === 'BELOW' && rounded <= al.targetPrice)
            ) {
              triggeredStockAlerts.push(al);
            }
          }

          return {
            ...stk,
            price: rounded,
            high24h: Math.max(stk.high24h, rounded),
            low24h: Math.min(stk.low24h, rounded),
            candles: lastCandles,
          };
        });

        if (!liveBinanceActiveRef.current) {
          cryptosRef.current = nextCryptos;
          setCryptos(nextCryptos);
        }
        stocksRef.current = nextStocks;
        setStocks(nextStocks);

        if (triggeredAlerts.length > 0) {
          const ids = new Set(triggeredAlerts.map((a) => a.id));
          setSpotAlerts((prev) =>
            prev.map((a) => (ids.has(a.id) ? { ...a, status: 'TRIGGERED', triggeredAt: Date.now() } : a))
          );
          triggeredAlerts.forEach((a) =>
            pushToast(
              `Price alert: ${a.symbol}`,
              `Crossed ${a.condition === 'ABOVE' ? 'above' : 'below'} $${a.targetPrice.toLocaleString()}${a.note ? ` · ${a.note}` : ''}`,
              'info'
            )
          );
        }

        if (triggeredStockAlerts.length > 0) {
          const ids = new Set(triggeredStockAlerts.map((a) => a.id));
          setStockAlerts((prev) =>
            prev.map((a) => (ids.has(a.id) ? { ...a, status: 'TRIGGERED', triggeredAt: Date.now() } : a))
          );
          triggeredStockAlerts.forEach((a) =>
            pushToast(
              `Stock alert: ${a.symbol}`,
              `Crossed ${a.condition === 'ABOVE' ? 'above' : 'below'} $${a.targetPrice.toFixed(2)}${a.note ? ` · ${a.note}` : ''}`,
              'info'
            )
          );
        }

        if (updatedSignalStatus.length > 0) {
          const map = new Map(updatedSignalStatus.map((u) => [u.id, u.status]));
          setTrackedSignals((prev) =>
            prev.map((s) => (map.has(s.id) ? { ...s, status: map.get(s.id)! } : s))
          );
          updatedSignalStatus.forEach((u) =>
            pushToast(
              `Tracked signal: ${u.symbol}`,
              u.status === 'TARGET_HIT' ? 'Target price reached' : 'Stop-loss level reached',
              u.status === 'TARGET_HIT' ? 'success' : 'error'
            )
          );
        }

        if (triggeredCloses.length > 0) {
          let totalReturned = 0;
          const newRecords: TradeRecord[] = [];
          for (const item of triggeredCloses) {
            const { pos, exitPrice, reason } = item;
            const { pnl } = calcFuturesPnl(pos, exitPrice);
            const closeFee = pos.notional * 0.0004;
            const netPnl = reason === 'Liquidated' ? -pos.margin : pnl - closeFee;
            totalReturned += Math.max(0, pos.margin + netPnl);
            newRecords.push({
              id: `TRD-${Math.floor(1000 + Math.random() * 9000)}`,
              timestamp: Date.now(),
              category: 'FUTURES',
              symbol: pos.symbol,
              side: pos.side,
              quantity: pos.quantity,
              entryPrice: pos.entryPrice,
              exitPrice,
              leverage: pos.leverage,
              notional: pos.notional,
              fee: Number(closeFee.toFixed(2)),
              realizedPnl: Number(netPnl.toFixed(2)),
              outcome: netPnl >= 0 ? 'WIN' : 'LOSS',
              note: reason,
              isToday: true,
            });
            pushToast(
              `${pos.symbol} ${pos.side} ${reason}`,
              `Realized PnL: ${netPnl >= 0 ? '+' : ''}$${netPnl.toFixed(2)}`,
              netPnl >= 0 ? 'success' : 'error'
            );
          }
          setFuturesPositions((prev) => prev.filter((p) => !closedPosIds.has(p.id)));
          setCashUsdt((prev) => prev + totalReturned);
          setTradeHistory((prev) => [...newRecords, ...prev].slice(0, MAX_PERSISTED_TRADES));
        }

        tickFailureCountRef.current = 0;
      } catch (err) {
        tickFailureCountRef.current += 1;
        captureError({
          error: err,
          source: 'market-engine',
          severity: 'error',
          module: 'live-tick',
        });
        if (tickFailureCountRef.current >= MAX_TICK_FAILURES) {
          setIsLiveFeed(false);
          pushToast(
            'Live feed paused automatically',
            'Repeated tick errors were logged to protect your session.',
            'error'
          );
        }
      }
    }, 1600);

    return () => window.clearInterval(interval);
  }, [isLiveFeed, pushToast]);

  // Load real Binance OHLCV candlesticks formatted in the user's browser local time
  const loadBinanceKlines = useCallback(
    async (symbol: string, timeframe: string = '15m', market: BinanceMarket = 'SPOT', force = false) => {
      try {
        const cleanSym = symbol.trim().toUpperCase();
        const tfLower = timeframe.trim().toLowerCase();
        const cacheKey = `${market}:${cleanSym}:${tfLower}`;
        const prevAt = klineLoadedAtRef.current.get(cacheKey) ?? 0;
        const minGap =
          tfLower === '1m' || tfLower === '3m'
            ? 1_500
            : tfLower === '5m' || tfLower === '15m'
              ? 3_000
              : tfLower === '30m' || tfLower === '1h'
                ? 5_000
                : 12_000;
        if (!force && Date.now() - prevAt < minGap) return;
        klineLoadedAtRef.current.set(cacheKey, Date.now());

        let res = await binanceMarketDataAdapter.fetchLocalCandles({
          symbol: cleanSym,
          timeframe,
          limit: 64,
          market,
        });
        if (!res.ok || !Array.isArray(res.candles) || res.candles.length === 0) {
          const altMarket: BinanceMarket = market === 'SPOT' ? 'FUTURES' : 'SPOT';
          res = await binanceMarketDataAdapter.fetchLocalCandles({
            symbol: cleanSym,
            timeframe,
            limit: 64,
            market: altMarket,
          });
        }
        if (!res.ok || !Array.isArray(res.candles) || res.candles.length === 0) return;

        const mapped = res.candles;

        setCryptos((prev) => {
          const exists = prev.some((p) => p.symbol === cleanSym || p.binanceSymbol === cleanSym);
          if (exists) {
            const next = prev.map((p) =>
              p.symbol === cleanSym || p.binanceSymbol === cleanSym ? { ...p, candles: mapped } : p
            );
            cryptosRef.current = next;
            return next;
          }
          if (!/^[A-Z0-9]{4,18}$/.test(cleanSym)) return prev;
          const first = mapped[0];
          const last = mapped[mapped.length - 1];
          const lastPrice = last?.close ?? 0;
          if (!Number.isFinite(lastPrice) || lastPrice <= 0) return prev;
          const highs = mapped.map((c) => c.high).filter((v) => Number.isFinite(v) && v > 0);
          const lows = mapped.map((c) => c.low).filter((v) => Number.isFinite(v) && v > 0);
          const volSum = mapped.reduce(
            (sum, c) => sum + (Number.isFinite(c.quoteVolume) ? Number(c.quoteVolume) : (c.volume || 0) * (c.close || lastPrice)),
            0
          );
          const decimals =
            lastPrice >= 1000 ? 2 : lastPrice >= 10 ? 3 : lastPrice >= 1 ? 4 : lastPrice >= 0.01 ? 5 : 6;
          const base = cleanSym.endsWith('USDT') ? cleanSym.slice(0, -4) : cleanSym;
          const quote = cleanSym.endsWith('USDT') ? 'USDT' : 'USD';
          const dynamicPair: CryptoPair = {
            symbol: cleanSym,
            base,
            quote,
            name: `${base} / ${quote}`,
            price: lastPrice,
            open24h: first?.open && first.open > 0 ? first.open : lastPrice,
            high24h: highs.length > 0 ? Math.max(...highs, lastPrice) : lastPrice,
            low24h: lows.length > 0 ? Math.min(...lows, lastPrice) : lastPrice,
            volume24h: volSum > 0 ? volSum : 0,
            fundingRate: 0.0001,
            openInterest: 0,
            decimals,
            volatility: 0.025,
            candles: mapped,
            binanceSymbol: cleanSym,
          };
          const next = [...prev, dynamicPair];
          cryptosRef.current = next;
          return next;
        });
      } catch {
        // Transient restart/network hiccup: self-heals on next refresh cycle
      }
    },
    []
  );

  // Real-time sub-second Binance market stream (WebSocket -> SSE 250ms relay, with automatic 800ms REST fallback)
  useEffect(() => {
    if (!isLiveFeed) {
      sseConnectedRef.current = false;
      return;
    }
    let cancelled = false;
    let lastRestPollAt = 0;

    const applyLiveTickers = (
      tickers: Array<Partial<SseStreamMarketTicker> & { symbol: string; price: number }>,
      env: BinanceEnv,
      fetchedAt: number,
      intervalMs?: number
    ) => {
      if (cancelled || tickers.length === 0) return;

      const map = new Map(tickers.map((t) => [t.symbol, t]));
      const isFirstHydration = !hasHydratedBinancePricesRef.current;
      hasHydratedBinancePricesRef.current = true;
      liveBinanceActiveRef.current = true;
      setBinanceFeedStatus('live');
      setBinanceEnv((prev) => (prev === env ? prev : env));
      setLastBinanceTickAt(fetchedAt);
      if (intervalMs && intervalMs > 0) {
        setStreamIntervalMs((prev) => (prev === intervalMs ? prev : intervalMs));
      }

      const nowTs = Date.now();
      const liveFunding = tickers.find(
        (t) => typeof t.nextFundingTime === 'number' && t.nextFundingTime > nowTs
      )?.nextFundingTime;
      if (liveFunding) {
        setNextFundingTimeMs((prev) => (prev === liveFunding ? prev : liveFunding));
      }

      const triggeredAlerts: SpotPriceAlert[] = [];
      const nowLabel = formatCandleLabel(nowTs, '15m');
      let anyChanged = false;

      const updated = cryptosRef.current.map((pair) => {
        const t = map.get(pair.binanceSymbol);
        if (!t || !Number.isFinite(t.price) || t.price <= 0) return pair;

        const nextOpen =
          typeof t.open24h === 'number' && t.open24h > 0 ? t.open24h : pair.open24h;
        const nextHigh =
          typeof t.high24h === 'number' && t.high24h > 0
            ? Math.max(t.high24h, t.price)
            : Math.max(pair.high24h, t.price);
        const nextLow =
          typeof t.low24h === 'number' && t.low24h > 0
            ? Math.min(t.low24h, t.price)
            : pair.low24h > 0
              ? Math.min(pair.low24h, t.price)
              : t.price;
        const nextVol =
          typeof t.volume24h === 'number' && t.volume24h > 0 ? t.volume24h : pair.volume24h;
        const nextFunding =
          typeof t.fundingRate === 'number' ? t.fundingRate : pair.fundingRate;

        if (
          !isFirstHydration &&
          pair.price === t.price &&
          pair.open24h === nextOpen &&
          pair.high24h === nextHigh &&
          pair.low24h === nextLow &&
          pair.volume24h === nextVol &&
          pair.fundingRate === nextFunding
        ) {
          return pair;
        }

        anyChanged = true;
        let nextCandles = pair.candles;
        if (
          isFirstHydration &&
          pair.price > 0 &&
          Math.abs(t.price - pair.price) / pair.price > 0.08
        ) {
          // Rescale placeholder candles smoothly to live Binance price until real OHLCV klines arrive
          const ratio = t.price / pair.price;
          nextCandles = pair.candles.map((c) => ({
            ...c,
            label: formatCandleLabel(c.time, '15m'),
            open: c.open * ratio,
            high: c.high * ratio,
            low: c.low * ratio,
            close: c.close * ratio,
          }));
        } else if (pair.candles.length > 0) {
          nextCandles = [...pair.candles];
          const last = nextCandles[nextCandles.length - 1];
          nextCandles[nextCandles.length - 1] = {
            ...last,
            close: t.price,
            high: Math.max(last.high, t.price),
            low: Math.min(last.low, t.price),
            label: nowTs - last.time > 15 * 60_000 ? nowLabel : last.label,
          };
        }

        if (!isFirstHydration) {
          triggeredAlerts.push(...evaluatePriceAlerts(alertsRef.current, pair.symbol, t.price));
        }

        return {
          ...pair,
          price: t.price,
          open24h: nextOpen,
          high24h: nextHigh,
          low24h: nextLow,
          volume24h: nextVol,
          fundingRate: nextFunding,
          candles: nextCandles,
        };
      });

      if (anyChanged || isFirstHydration) {
        cryptosRef.current = updated;
        setCryptos(updated);
      }

      if (isFirstHydration) {
        setLastScanAt(nowTs);
        // Hydrate real Binance 15m OHLCV candles for top pairs in parallel
        void Promise.all(
          ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'AVAXUSDT'].map((sym) =>
            loadBinanceKlines(sym, '15m', 'SPOT', true)
          )
        );
      }

      if (triggeredAlerts.length > 0) {
        const ids = new Set(triggeredAlerts.map((a) => a.id));
        setSpotAlerts((prev) =>
          prev.map((a) =>
            ids.has(a.id) ? { ...a, status: 'TRIGGERED', triggeredAt: Date.now() } : a
          )
        );
        triggeredAlerts.forEach((a) =>
          pushToast(
            `Binance price alert: ${a.symbol}`,
            `Crossed ${a.condition === 'ABOVE' ? 'above' : 'below'} $${a.targetPrice}`,
            'info'
          )
        );
      }
    };

    const pollBinanceRest = async () => {
      try {
        if (cancelled) return;
        if (
          typeof document !== 'undefined' &&
          document.hidden &&
          hasHydratedBinancePricesRef.current
        ) {
          return;
        }
        lastRestPollAt = Date.now();
        const activeSymbols = cryptosRef.current.map((c) => c.binanceSymbol).slice(0, 40);
        const res = await binanceMarketDataAdapter.fetchTickers(activeSymbols);
        if (cancelled) return;

        if (!res.ok || !Array.isArray(res.tickers) || res.tickers.length === 0) {
          if (!hasHydratedBinancePricesRef.current) {
            setBinanceFeedStatus('fallback');
          }
          return;
        }

        if (!sseConnectedRef.current) {
          setStreamTransport('rest');
        }
        applyLiveTickers(
          res.tickers,
          res.env,
          res.fetchedAt,
          sseConnectedRef.current ? 250 : 800
        );
      } catch {
        // Transient restart/network hiccup: self-heals on next stream/fallback cycle
      }
    };

    // Immediate full 24h snapshot hydration so all 16 pairs have open/high/low/volume/funding right away
    void pollBinanceRest();

    // Connect sub-second Server-Sent Events stream (250ms ticks from Binance Demo WebSocket hub)
    let es: EventSource | null = null;
    if (typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      try {
        es = new EventSource('/api/binance/stream/markets');

        const handleSseFrame = (event: Event) => {
          if (cancelled) return;
          if (typeof document !== 'undefined' && document.hidden && hasHydratedBinancePricesRef.current) {
            return;
          }
          const msg = event as MessageEvent<string>;
          if (!msg.data) return;
          try {
            const payload = JSON.parse(msg.data) as SseMarketTickPayload;
            sseConnectedRef.current = true;
            setStreamTransport('ws-sse');
            if (Array.isArray(payload.tickers) && payload.tickers.length > 0) {
              applyLiveTickers(
                payload.tickers,
                payload.env,
                payload.fetchedAt || Date.now(),
                payload.flushIntervalMs || 250
              );
            }
          } catch {
            // ignore malformed frame
          }
        };

        es.onopen = () => {
          if (cancelled) return;
          sseConnectedRef.current = true;
          setStreamTransport('ws-sse');
        };

        es.addEventListener('init', handleSseFrame);
        es.addEventListener('tick', handleSseFrame);
        es.addEventListener('env-changed', () => {
          if (cancelled) return;
          void pollBinanceRest();
        });

        es.onerror = () => {
          if (cancelled) return;
          sseConnectedRef.current = false;
          setStreamTransport('rest');
        };
      } catch {
        sseConnectedRef.current = false;
        setStreamTransport('rest');
      }
    } else {
      setStreamTransport('rest');
    }

    // Fast 800ms REST fallback ONLY when SSE is disconnected; periodic 30s full 24h reconcile while SSE is active
    const fallbackTimer = window.setInterval(() => {
      if (cancelled) return;
      if (!sseConnectedRef.current) {
        void pollBinanceRest();
      } else if (Date.now() - lastRestPollAt >= 30_000) {
        void pollBinanceRest();
      }
    }, 800);

    return () => {
      cancelled = true;
      sseConnectedRef.current = false;
      window.clearInterval(fallbackTimer);
      if (es) {
        try {
          es.close();
        } catch {
          // ignore
        }
      }
    };
  }, [isLiveFeed, loadBinanceKlines, pushToast]);

  // Apply authenticated real Binance account snapshot (balances, positions, recent trades) to main dashboard
  const applyBinanceAccountSync = useCallback(
    (snapshot: BinanceAccountSnapshot, recentTrades?: BinanceAccountTradeItem[], quiet = false) => {
      setBinanceAccount(snapshot);
      if (!snapshot.spotReachable && !snapshot.futuresReachable) return;

      const totalFreeUsdt =
        (snapshot.spotReachable ? snapshot.spotUsdtFree : 0) +
        (snapshot.futuresReachable ? snapshot.futuresAvailableUsdt : 0);
      setCashUsdt(Number(totalFreeUsdt.toFixed(2)));

      const safeSpotBalances = Array.isArray(snapshot.spotBalances) ? snapshot.spotBalances : [];
      const safeFuturesPositions = Array.isArray(snapshot.futuresPositions) ? snapshot.futuresPositions : [];

      if (snapshot.spotReachable) {
        const nextSpot: SpotHolding[] = safeSpotBalances
          .filter((b) => b && b.asset !== 'USDT' && Number.isFinite(b.total) && b.total > 0.0000001)
          .map((b) => {
            const sym = `${b.asset}USDT`;
            const matched = cryptosRef.current.find((c) => c.symbol === sym || c.base === b.asset);
            const refPrice = b.usdtPrice && b.usdtPrice > 0 ? b.usdtPrice : matched?.price ?? 0;
            return {
              base: b.asset,
              symbol: sym,
              name: matched?.name ?? b.asset,
              quantity: b.total,
              avgEntry: refPrice,
            };
          });
        setSpotHoldings(nextSpot);
      }

      if (snapshot.futuresReachable) {
        const nextFutures: FuturesPosition[] = safeFuturesPositions
          .filter((p) => p && typeof p.symbol === 'string' && Number.isFinite(p.entryPrice))
          .map((p) => ({
            id: `BN-${p.symbol}-${p.side}`,
            symbol: p.symbol,
            side: p.side === 'SHORT' ? 'SHORT' : 'LONG',
            marginMode: p.marginType === 'CROSS' ? 'CROSS' : 'ISOLATED',
            leverage: Number.isFinite(p.leverage) && p.leverage > 0 ? p.leverage : 1,
            entryPrice: p.entryPrice,
            margin: p.isolatedMargin > 0 ? p.isolatedMargin : p.notional / Math.max(1, p.leverage || 1),
            quantity: p.positionAmt,
            notional: p.notional,
            liquidationPrice: Number.isFinite(p.liquidationPrice) ? p.liquidationPrice : 0,
            takeProfit: typeof p.takeProfit === 'number' && p.takeProfit > 0 ? p.takeProfit : undefined,
            stopLoss: typeof p.stopLoss === 'number' && p.stopLoss > 0 ? p.stopLoss : undefined,
            openedAt: snapshot.fetchedAt,
            feePaid: 0,
          }));
        setFuturesPositions(nextFutures);
      }

      if (recentTrades) {
        setBinanceRecentTrades(recentTrades);
        const mapped: TradeRecord[] = recentTrades.map((t) => ({
          id: t.id,
          orderId: t.orderId,
          timestamp: t.time,
          category: t.market === 'FUTURES' ? 'FUTURES' : 'SPOT',
          symbol: t.symbol,
          side: t.side,
          quantity: t.qty,
          entryPrice: t.price,
          exitPrice: t.realizedPnl !== 0 ? t.price : undefined,
          notional: t.quoteQty > 0 ? t.quoteQty : t.qty * t.price,
          fee: t.commissionAsset === 'USDT' ? t.commission : 0,
          realizedPnl: t.realizedPnl,
          outcome: t.realizedPnl > 0 ? 'WIN' : t.realizedPnl < 0 ? 'LOSS' : 'NEUTRAL',
          note: `Binance ${snapshot.env.toUpperCase()} #${t.orderId}`,
          isToday: isSameLocalDay(t.time),
          env: snapshot.env,
          source: 'BINANCE',
        }));

        setTradeHistory((prev) => {
          const seenIds = new Set(mapped.map((m) => m.id));
          const seenOrderKeys = new Set(
            mapped
              .filter((m) => m.orderId)
              .map((m) => `${m.category}:${m.symbol}:${m.orderId}`)
          );

          // Keep strictly authoritative Binance records (zero fake local rows)
          const preserved = prev.filter((item) => {
            if (item.source !== 'BINANCE') return false;
            if (seenIds.has(item.id)) return false;
            if (
              item.orderId &&
              seenOrderKeys.has(`${item.category}:${item.symbol}:${item.orderId}`)
            ) {
              return false;
            }
            return true;
          });

          const merged = [...mapped, ...preserved];
          merged.sort((a, b) => b.timestamp - a.timestamp);
          return merged.slice(0, MAX_PERSISTED_TRADES);
        });
      }

      setBinanceSyncedAt(snapshot.fetchedAt);
      setIsAccountSyncedToBinance(true);
      setBinanceEnv(snapshot.env);

      if (!quiet) {
        pushToast(
          `Synced Binance ${snapshot.env.toUpperCase()} account`,
          `Available $${totalFreeUsdt.toFixed(2)} USDT · ${safeFuturesPositions.length} futures · ${safeSpotBalances.length} spot assets`,
          'success'
        );
      }
    },
    [pushToast]
  );

  // Immediately record a Live Desk execution (Demo, Testnet, or Live) into Financial Management ledger.
  // When the authoritative Binance trade fill arrives seconds later, it deduplicates seamlessly by orderId.
  const recordLiveDeskExecution = useCallback(
    (exec: {
      env: BinanceEnv;
      market: BinanceMarket;
      symbol: string;
      side: 'BUY' | 'SELL';
      quantity: number;
      avgPrice: number;
      notionalUsdt: number;
      leverage?: number;
      orderId?: string;
      realizedPnl?: number;
      feeUsdt?: number;
      note?: string;
      timestamp?: number;
    }) => {
      const ts = exec.timestamp ?? Date.now();
      const orderId = exec.orderId ? String(exec.orderId) : undefined;
      const realized = Number.isFinite(exec.realizedPnl) ? Number(exec.realizedPnl) : 0;
      const fee = Number.isFinite(exec.feeUsdt)
        ? Number(exec.feeUsdt)
        : Number((exec.notionalUsdt * (exec.market === 'FUTURES' ? 0.0004 : 0.001)).toFixed(4));
      const rec: TradeRecord = {
        id: orderId ? `BN-${exec.market}-${orderId}` : `BN-${exec.market}-${ts}`,
        orderId,
        timestamp: ts,
        category: exec.market === 'FUTURES' ? 'FUTURES' : 'SPOT',
        symbol: exec.symbol.toUpperCase(),
        side: exec.side,
        quantity: exec.quantity,
        entryPrice: exec.avgPrice,
        exitPrice: realized !== 0 ? exec.avgPrice : undefined,
        leverage: exec.market === 'FUTURES' ? exec.leverage : undefined,
        notional: exec.notionalUsdt > 0 ? exec.notionalUsdt : exec.quantity * exec.avgPrice,
        fee,
        realizedPnl: realized,
        outcome: realized > 0 ? 'WIN' : realized < 0 ? 'LOSS' : 'NEUTRAL',
        note: exec.note ?? `Binance ${exec.env.toUpperCase()}${orderId ? ` #${orderId}` : ''}`,
        isToday: isSameLocalDay(ts),
        env: exec.env,
        source: 'BINANCE',
      };

      setTradeHistory((prev) => {
        const exists = prev.some(
          (t) =>
            t.id === rec.id ||
            (orderId && t.orderId === orderId && t.symbol === rec.symbol && t.category === rec.category)
        );
        if (exists) return prev;
        return [rec, ...prev].slice(0, MAX_PERSISTED_TRADES);
      });
    },
    []
  );

  // Pull authenticated real Binance balances, positions, open orders, and optional trade fills
  const syncBinanceAccount = useCallback(
    async (quiet = true, includeTrades = false): Promise<BinanceAccountSnapshot | null> => {
      if (!getOperatorToken()) {
        setIsOperatorUnlocked(false);
        return null;
      }
      setIsOperatorUnlocked(true);
      try {
        const acctRes = await binanceApi.getAccount();
        if (!acctRes.ok) {
          if (acctRes.status === 401) {
            setOperatorToken(null);
            setIsOperatorUnlocked(false);
            setIsAccountSyncedToBinance(false);
          }
          return null;
        }
        let trades: BinanceAccountTradeItem[] | undefined;
        if (includeTrades) {
          const fpList = Array.isArray(acctRes.data.futuresPositions) ? acctRes.data.futuresPositions : [];
          const ooList = Array.isArray(acctRes.data.openOrders) ? acctRes.data.openOrders : [];
          const sbList = Array.isArray(acctRes.data.spotBalances) ? acctRes.data.spotBalances : [];
          const activeSyms = Array.from(
            new Set([
              ...fpList.map((p) => p.symbol),
              ...ooList.map((o) => o.symbol),
              ...sbList
                .filter((b) => b.asset !== 'USDT' && (b.usdtValue ?? 0) > 1)
                .slice(0, 5)
                .map((b) => `${b.asset}USDT`),
              'BTCUSDT',
              'ETHUSDT',
              'SOLUSDT',
            ])
          ).slice(0, 10);
          const trRes = await binanceApi.getTrades(activeSyms);
          if (trRes.ok && Array.isArray(trRes.data.trades)) {
            trades = trRes.data.trades;
          }
        }
        applyBinanceAccountSync(acctRes.data, trades, quiet);
        return acctRes.data;
      } catch {
        return null;
      }
    },
    [applyBinanceAccountSync]
  );

  const refreshExecutionMeta = useCallback(async () => {
    try {
      const [statusRes, apRes] = await Promise.all([
        binanceApi.getStatus(),
        binanceApi.getAutopilotStatus(),
      ]);
      if (statusRes.ok) {
        setOperatorAuthMode(statusRes.data.authMode);
        setBinanceEnv(statusRes.data.env);
        if (!statusRes.data.authenticated && !getOperatorToken()) {
          setIsOperatorUnlocked(false);
        } else if (getOperatorToken()) {
          setIsOperatorUnlocked(true);
        }
      }
      if (apRes.ok) {
        const mode = apRes.data.config?.executionMode;
        if (mode === 'AUTO' || mode === 'APPROVED' || mode === 'MANUAL') {
          setExecutionModeState(mode);
        }
        setPendingApprovalsCount(apRes.data.pendingApprovalsCount ?? 0);
      }
    } catch {
      // Transient poll failure ignored
    }
  }, []);

  const unlockOperatorSession = useCallback(
    async (passcode: string): Promise<{ ok: boolean; error?: string }> => {
      const trimmed = passcode.trim();
      if (trimmed.length < 4) {
        return { ok: false, error: 'Enter your operator passcode (minimum 4 characters).' };
      }
      try {
        const res =
          operatorAuthMode === 'unclaimed'
            ? await binanceApi.setupPasscode(trimmed)
            : await binanceApi.login(trimmed);
        if (!res.ok) {
          return { ok: false, error: res.error || 'Invalid operator passcode.' };
        }
        setOperatorToken(res.data.token);
        setOperatorAuthMode(res.data.authMode);
        setIsOperatorUnlocked(true);
        await Promise.all([syncBinanceAccount(false, true), refreshExecutionMeta()]);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to unlock Binance session.',
        };
      }
    },
    [operatorAuthMode, refreshExecutionMeta, syncBinanceAccount]
  );

  const lockOperatorSession = useCallback(async () => {
    try {
      await binanceApi.logout();
    } catch {
      // Clear local state regardless
    }
    setOperatorToken(null);
    setIsOperatorUnlocked(false);
    setBinanceAccount(null);
    setBinanceRecentTrades([]);
    setIsAccountSyncedToBinance(false);
    setBinanceSyncedAt(null);
    setCashUsdt(0);
    setFuturesPositions([]);
    setSpotHoldings([]);
    pushToast('Binance session locked', 'Cleared live account balances from memory.', 'info');
  }, [pushToast]);

  const setExecutionMode = useCallback(
    async (mode: ExecutionControlMode): Promise<{ ok: boolean; error?: string }> => {
      if (!getOperatorToken()) {
        pushToast('Unlock Binance required', 'Unlock your operator session to switch execution mode.', 'error');
        return { ok: false, error: 'Operator session locked.' };
      }
      const res = await binanceApi.updateAutopilotConfig({
        executionMode: mode,
        autoExecuteEntries: mode === 'AUTO',
      });
      if (!res.ok) {
        pushToast('Execution mode update failed', res.error, 'error');
        return { ok: false, error: res.error };
      }
      setExecutionModeState(res.data.config.executionMode);
      setPendingApprovalsCount(res.data.status.pendingApprovalsCount ?? 0);
      const label =
        mode === 'AUTO'
          ? 'Automatic 24/7 execution with real Binance TP & SL'
          : mode === 'APPROVED'
            ? 'Pending approval queue — review & send to Binance with TP & SL'
            : 'Manual direct Binance execution — all scanning & sync stays automatic';
      pushToast(`Execution mode: ${mode}`, label, 'success');
      return { ok: true };
    },
    [pushToast]
  );

  const cancelBinanceOpenOrder = useCallback(
    async (market: BinanceMarket, symbol: string, orderId: string): Promise<boolean> => {
      if (!getOperatorToken()) {
        pushToast('Unlock Binance required', 'Unlock your operator session to cancel Binance orders.', 'error');
        return false;
      }
      const res = await binanceApi.cancelOrder(market, symbol, orderId);
      if (!res.ok) {
        pushToast(`Cancel failed (${symbol})`, res.error, 'error');
        return false;
      }
      pushToast(`Cancelled ${symbol} order #${orderId}`, res.data.entry.summary, 'success');
      void syncBinanceAccount(true, false);
      return true;
    },
    [pushToast, syncBinanceAccount]
  );

  const openBinanceOrders: BinanceOpenOrderItem[] = useMemo(
    () => (Array.isArray(binanceAccount?.openOrders) ? binanceAccount.openOrders : []),
    [binanceAccount]
  );

  // Restore operator session seamlessly from server HttpOnly cookie on browser reload/reopen
  const sessionRestoreAttemptedRef = useRef(false);
  useEffect(() => {
    if (sessionRestoreAttemptedRef.current) return;
    sessionRestoreAttemptedRef.current = true;
    void (async () => {
      if (!getOperatorToken()) {
        const res = await binanceApi.restoreSession();
        if (res.ok) {
          setOperatorAuthMode(res.data.authMode);
          if (res.data.authenticated && res.data.token) {
            setOperatorToken(res.data.token);
            setIsOperatorUnlocked(true);
            void syncBinanceAccount(true, true);
          }
        }
      }
      void refreshExecutionMeta();
    })();
    const metaTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshExecutionMeta();
    }, 12_000);
    return () => window.clearInterval(metaTimer);
  }, [refreshExecutionMeta, syncBinanceAccount]);

  // Continuous background balance, position, and TP/SL order sync every 2s (plus fill history every 10s)
  // while operator session is unlocked — detects unlock from any component automatically.
  useEffect(() => {
    let active = true;
    let syncing = false;
    let tickCount = 0;
    let prevHadToken = Boolean(getOperatorToken());

    const tick = async (forceTrades = false) => {
      const hasToken = Boolean(getOperatorToken());
      if (hasToken !== prevHadToken) {
        prevHadToken = hasToken;
        setIsOperatorUnlocked(hasToken);
        if (hasToken) {
          forceTrades = true;
        }
      }
      if (!active || syncing || !hasToken) return;
      if (!forceTrades && typeof document !== 'undefined' && document.hidden) return;
      syncing = true;
      try {
        const pullTrades = forceTrades || tickCount % 5 === 0;
        tickCount += 1;
        await syncBinanceAccount(true, pullTrades);
      } finally {
        syncing = false;
      }
    };

    if (getOperatorToken()) {
      void tick(true);
    }
    const timer = window.setInterval(() => void tick(false), 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [syncBinanceAccount]);

  // AI Intelligence live scan
  const aiSignals: AISignal[] = useMemo(
    () => runMarketScan(cryptos, stocks, p2pAds),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lastScanAt, cryptos.length, stocks.length, p2pAds.length]
  );

  // Refresh AI signals with live prices without scrambling cards every 1.6s
  const liveAiSignals = useMemo(() => {
    return aiSignals.map((sig) => {
      if (sig.market === 'FUTURES' || sig.market === 'SPOT') {
        const live = cryptoMap.get(sig.symbol)?.price;
        return live ? { ...sig, currentPrice: live } : sig;
      }
      if (sig.market === 'STOCKS') {
        const live = stockMap.get(sig.symbol)?.price;
        return live ? { ...sig, currentPrice: live } : sig;
      }
      return sig;
    });
  }, [aiSignals, cryptoMap, stockMap]);

  const triggerDeepScan = useCallback(() => {
    setIsScanning(true);
    scheduleTimeout(() => {
      setLastScanAt(Date.now());
      setIsScanning(false);
      pushToast('Market scan complete', 'Updated indicators and chart patterns across all markets.', 'info');
    }, 550);
  }, [pushToast, scheduleTimeout]);

  const toggleFavorite = useCallback((symbol: string) => {
    setFavorites((prev) => (prev.includes(symbol) ? prev.filter((s) => s !== symbol) : [...prev, symbol]));
  }, []);

  // === FUTURES ACTIONS (REAL BINANCE ONLY — ZERO FAKE LOCAL EXECUTION) ===
  const openFuturesPosition = useCallback(
    (params: {
      symbol: string;
      contractType?: FuturesContractType;
      contractLabel?: string;
      side: 'LONG' | 'SHORT';
      marginMode: 'ISOLATED' | 'CROSS';
      leverage: number;
      marginUsdt: number;
      entryPrice?: number;
      takeProfit?: number;
      stopLoss?: number;
      bypassApprovalQueue?: boolean;
      sourceLabel?: string;
    }): boolean => {
      if (!getOperatorToken()) {
        pushToast(
          'Unlock Binance session required',
          'Fake local execution is disabled. Click Unlock Binance in the top bar to trade your real Binance account.',
          'error'
        );
        return false;
      }
      const pair = cryptoMap.get(params.symbol);
      const refPrice = pair?.price ?? 0;
      const hasCustomLimit =
        typeof params.entryPrice === 'number' &&
        Number.isFinite(params.entryPrice) &&
        params.entryPrice > 0 &&
        refPrice > 0 &&
        Math.abs(params.entryPrice - refPrice) / refPrice > 0.0015;
      const entry =
        params.entryPrice && Number.isFinite(params.entryPrice) && params.entryPrice > 0
          ? params.entryPrice
          : refPrice;
      if (!Number.isFinite(entry) || entry <= 0) {
        pushToast('Waiting for live Binance price', `Live feed for ${params.symbol} is still hydrating.`, 'error');
        return false;
      }

      const leverage = Math.max(1, Math.round(params.leverage || 1));
      const marginUsdt = Number(params.marginUsdt);
      const notionalUsdt = Number((marginUsdt * leverage).toFixed(2));
      if (!Number.isFinite(notionalUsdt) || notionalUsdt < 5) {
        pushToast('Order size too small', 'Increase margin or leverage so notional is at least $5 USDT.', 'error');
        return false;
      }

      const futuresAvail =
        binanceAccount?.futuresReachable ? binanceAccount.futuresAvailableUsdt : cashUsdt;
      const riskCheck = evaluateFuturesGuardrails({
        marginUsdt,
        leverage,
        availableCashUsdt: futuresAvail,
        openPositionsCount: futuresPositions.length,
        riskSettings,
        tradeHistory,
      });
      if (!riskCheck.allowed) {
        pushToast(riskCheck.title ?? 'Blocked by Risk Control', riskCheck.reason ?? '', 'error');
        return false;
      }

      const decimals = pair?.decimals ?? (entry >= 100 ? 2 : entry >= 1 ? 4 : 6);
      const isLong = params.side === 'LONG';
      const validSl =
        typeof params.stopLoss === 'number' &&
        Number.isFinite(params.stopLoss) &&
        params.stopLoss > 0 &&
        (isLong ? params.stopLoss < entry : params.stopLoss > entry);
      const validTp =
        typeof params.takeProfit === 'number' &&
        Number.isFinite(params.takeProfit) &&
        params.takeProfit > 0 &&
        (isLong ? params.takeProfit > entry : params.takeProfit < entry);

      // Always enforce real protective Stop-Loss & Take-Profit brackets (default 2% SL / 4% TP)
      const stopLoss = Number((validSl ? params.stopLoss! : entry * (isLong ? 0.98 : 1.02)).toFixed(decimals));
      const takeProfit = Number((validTp ? params.takeProfit! : entry * (isLong ? 1.04 : 0.96)).toFixed(decimals));
      const side: 'BUY' | 'SELL' = isLong ? 'BUY' : 'SELL';
      const orderType: 'MARKET' | 'LIMIT' = hasCustomLimit ? 'LIMIT' : 'MARKET';
      const sourceLabel = params.sourceLabel ?? 'Manual Futures Desk';

      if (executionMode === 'APPROVED' && !params.bypassApprovalQueue) {
        pushToast(
          `Queueing ${params.side} ${params.symbol} for approval…`,
          `Size $${notionalUsdt.toFixed(0)} · SL ${stopLoss} · TP ${takeProfit}`,
          'info'
        );
        void binanceApi
          .queueApprovalOrder({
            symbol: params.symbol,
            market: 'FUTURES',
            side,
            orderType,
            limitPrice: hasCustomLimit ? entry : undefined,
            notionalUsdt,
            leverage,
            marginMode: params.marginMode,
            entryPrice: entry,
            stopLoss,
            takeProfit,
            sourceLabel,
            summary: `${params.side} ${params.symbol} ${leverage}x (${params.marginMode}) queued from Futures Desk`,
          })
          .then((res) => {
            if (!res.ok) {
              pushToast(`Queue failed (${params.symbol})`, res.error, 'error');
              return;
            }
            setPendingApprovalsCount(res.data.status.pendingApprovalsCount ?? 0);
            pushToast(
              `Queued for Approval: ${params.side} ${params.symbol}`,
              `Open 24/7 Autopilot → Approval Queue to send to Binance · SL ${stopLoss} · TP ${takeProfit}`,
              'success'
            );
          })
          .catch((err) => {
            pushToast(`Queue error (${params.symbol})`, err instanceof Error ? err.message : 'Network error', 'error');
          });
        return true;
      }

      pushToast(
        `Sending ${params.side} ${params.symbol} to Binance…`,
        `$${notionalUsdt.toFixed(0)} ${leverage}x · SL ${stopLoss} · TP ${takeProfit}`,
        'info'
      );
      void binanceApi
        .executeOrder({
          order: {
            market: 'FUTURES',
            symbol: params.symbol,
            side,
            orderType,
            limitPrice: hasCustomLimit ? entry : undefined,
            notionalUsdt,
            leverage,
            marginMode: params.marginMode,
            stopLoss,
            takeProfit,
            sourceLabel,
          },
          automated: false,
        })
        .then((res) => {
          if (!res.ok) {
            pushToast(`Binance rejected ${params.symbol}`, res.error, 'error');
            return;
          }
          const { entry: audit, orderId, executedQty, avgPrice } = res.data;
          const qtyNum = Number(executedQty) || notionalUsdt / Math.max(entry, avgPrice || entry);
          const fillPrice = avgPrice > 0 ? avgPrice : entry;
          const brackets = (audit.protectiveOrders ?? [])
            .map((b) => `${b.type}:${b.price}(${b.status})`)
            .join(' · ');
          recordLiveDeskExecution({
            env: audit.env,
            market: 'FUTURES',
            symbol: params.symbol,
            side,
            quantity: qtyNum,
            avgPrice: fillPrice,
            notionalUsdt,
            leverage,
            orderId,
            note: `Binance Futures #${orderId ?? 'sent'}${brackets ? ` · ${brackets}` : ''}`,
          });
          pushToast(
            `Executed on Binance: ${params.side} ${params.symbol}${orderId ? ` #${orderId}` : ''}`,
            brackets || `SL ${stopLoss} · TP ${takeProfit} attached`,
            'success'
          );
          void syncBinanceAccount(true, true);
        })
        .catch((err) => {
          pushToast(`Binance order failed (${params.symbol})`, err instanceof Error ? err.message : 'Network error', 'error');
        });
      return true;
    },
    [
      binanceAccount,
      cashUsdt,
      cryptoMap,
      executionMode,
      futuresPositions.length,
      pushToast,
      recordLiveDeskExecution,
      riskSettings,
      syncBinanceAccount,
      tradeHistory,
    ]
  );

  const updateRiskSettings = useCallback((patch: Partial<FuturesRiskSettings>) => {
    setRiskSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const updatePositionTpSl = useCallback(
    (positionId: string, takeProfit?: number, stopLoss?: number) => {
      if (!getOperatorToken()) {
        pushToast('Unlock Binance required', 'Unlock your operator session to update real Binance TP/SL orders.', 'error');
        return;
      }
      const pos = futuresPositions.find((p) => p.id === positionId);
      if (!pos) return;
      const nextTp = takeProfit && Number.isFinite(takeProfit) && takeProfit > 0 ? takeProfit : undefined;
      const nextSl = stopLoss && Number.isFinite(stopLoss) && stopLoss > 0 ? stopLoss : undefined;
      if (!nextTp && !nextSl) {
        pushToast('Enter TP or SL price', 'Specify a valid Take-Profit and/or Stop-Loss trigger price.', 'error');
        return;
      }
      pushToast(`Updating Binance TP/SL (${pos.symbol})…`, `TP: ${nextTp ?? '—'} · SL: ${nextSl ?? '—'}`, 'info');
      void binanceApi
        .updatePositionTpSl(pos.symbol, nextTp, nextSl)
        .then((res) => {
          if (!res.ok) {
            pushToast(`TP/SL update failed (${pos.symbol})`, res.error, 'error');
            return;
          }
          const summary = res.data.protectiveOrders
            .map((b) => `${b.type} @ ${b.price}: ${b.status}`)
            .join(' · ');
          pushToast(`Binance TP/SL updated (${pos.symbol})`, summary || res.data.entry.summary, 'success');
          void syncBinanceAccount(true, false);
        })
        .catch((err) => {
          pushToast(`TP/SL update error (${pos.symbol})`, err instanceof Error ? err.message : 'Network error', 'error');
        });
    },
    [futuresPositions, pushToast, syncBinanceAccount]
  );

  const adjustPositionMargin = useCallback(
    (_positionId: string, _deltaUsdt: number): boolean => {
      pushToast(
        'Manage margin on Binance',
        'Fake local margin edits are disabled. Adjust collateral in Binance Futures and it syncs here automatically.',
        'info'
      );
      return false;
    },
    [pushToast]
  );

  const closeMultipleFutures = useCallback(
    (onlyLosing: boolean) => {
      if (!getOperatorToken()) {
        pushToast('Unlock Binance required', 'Unlock your operator session to close live Binance positions.', 'error');
        return;
      }
      const targets = futuresPositions.filter((pos) => {
        if (!onlyLosing) return true;
        const mark = cryptoMap.get(pos.symbol)?.price ?? pos.entryPrice;
        return calcFuturesPnl(pos, mark).pnl < 0;
      });
      if (targets.length === 0) {
        pushToast(
          onlyLosing ? 'No losing positions' : 'No open positions',
          'Nothing to flatten on Binance right now.',
          'info'
        );
        return;
      }
      pushToast(
        `Closing ${targets.length} position${targets.length > 1 ? 's' : ''} on Binance…`,
        targets.map((t) => t.symbol).join(', '),
        'info'
      );
      void (async () => {
        let closed = 0;
        const failed: string[] = [];
        for (const pos of targets) {
          const res = await binanceApi.closePosition(pos.symbol);
          if (res.ok) {
            closed += 1;
          } else {
            failed.push(`${pos.symbol}: ${res.error}`);
          }
        }
        pushToast(
          `Closed ${closed}/${targets.length} Binance positions`,
          failed.length > 0 ? failed.slice(0, 2).join(' · ') : 'Account & fills synced from Binance.',
          failed.length > 0 ? 'error' : 'success'
        );
        await syncBinanceAccount(true, true);
      })();
    },
    [futuresPositions, cryptoMap, pushToast, syncBinanceAccount]
  );

  const closeFuturesPosition = useCallback(
    (positionId: string, fraction = 1) => {
      if (!getOperatorToken()) {
        pushToast('Unlock Binance required', 'Unlock your operator session to close live Binance positions.', 'error');
        return;
      }
      const pos = futuresPositions.find((p) => p.id === positionId);
      if (!pos) return;
      pushToast(
        `Closing ${pos.symbol} on Binance…`,
        fraction < 0.99 ? 'Sending full reduce-only market close to Binance Futures.' : 'Sending reduce-only market close.',
        'info'
      );
      void binanceApi
        .closePosition(pos.symbol)
        .then((res) => {
          if (!res.ok) {
            pushToast(`Close failed (${pos.symbol})`, res.error, 'error');
            return;
          }
          pushToast(`Closed ${pos.symbol} on Binance`, res.data.entry.summary, 'success');
          void syncBinanceAccount(true, true);
        })
        .catch((err) => {
          pushToast(`Close error (${pos.symbol})`, err instanceof Error ? err.message : 'Network error', 'error');
        });
    },
    [futuresPositions, pushToast, syncBinanceAccount]
  );

  // === SPOT ACTIONS ===
  const addSpotAlert = useCallback(
    (params: { symbol: string; condition: 'ABOVE' | 'BELOW'; targetPrice: number; note?: string }) => {
      if (!Number.isFinite(params.targetPrice) || params.targetPrice <= 0) return;
      const alert: SpotPriceAlert = {
        id: `alrt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        symbol: params.symbol,
        condition: params.condition,
        targetPrice: params.targetPrice,
        note: params.note?.trim() || undefined,
        status: 'ACTIVE',
        createdAt: Date.now(),
      };
      setSpotAlerts((prev) => [alert, ...prev]);
      pushToast(
        `Alert set for ${params.symbol}`,
        `${params.condition === 'ABOVE' ? 'Above' : 'Below'} $${params.targetPrice.toLocaleString()}`,
        'info'
      );
    },
    [pushToast]
  );

  const removeSpotAlert = useCallback((id: string) => {
    setSpotAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const rearmSpotAlert = useCallback((id: string) => {
    setSpotAlerts((prev) =>
      prev.map((a) => (a.id === id ? { ...a, status: 'ACTIVE', triggeredAt: undefined } : a))
    );
  }, []);

  const trackSpotSignal = useCallback(
    (params: Omit<TrackedSpotSignal, 'id' | 'capturedAt' | 'status'>) => {
      const sig: TrackedSpotSignal = {
        ...params,
        id: `tsig-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        capturedAt: Date.now(),
        status: 'ACTIVE',
      };
      setTrackedSignals((prev) => [sig, ...prev]);
      pushToast(
        `Tracking ${params.symbol} signal`,
        `${params.verdict} · Entry $${params.entryPrice.toLocaleString()}`,
        'success'
      );
    },
    [pushToast]
  );

  const removeTrackedSignal = useCallback((id: string) => {
    setTrackedSignals((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const executeSpotOrder = useCallback(
    (params: {
      symbol: string;
      side: 'BUY' | 'SELL';
      usdtAmount?: number;
      baseQty?: number;
      limitPrice?: number;
      orderType?: 'MARKET' | 'LIMIT';
      takeProfit?: number;
      stopLoss?: number;
      useBnbDiscount?: boolean;
      bypassApprovalQueue?: boolean;
      sourceLabel?: string;
    }): boolean => {
      if (!getOperatorToken()) {
        pushToast(
          'Unlock Binance session required',
          'Fake local execution is disabled. Click Unlock Binance in the top bar to trade your real Binance account.',
          'error'
        );
        return false;
      }
      const pair = cryptoMap.get(params.symbol);
      const refPrice = pair?.price ?? 0;
      const hasLimit =
        params.orderType === 'LIMIT' ||
        (typeof params.limitPrice === 'number' &&
          Number.isFinite(params.limitPrice) &&
          params.limitPrice > 0 &&
          refPrice > 0 &&
          Math.abs(params.limitPrice - refPrice) / refPrice > 0.0015);
      const execPrice =
        params.limitPrice && Number.isFinite(params.limitPrice) && params.limitPrice > 0
          ? params.limitPrice
          : refPrice;
      if (!Number.isFinite(execPrice) || execPrice <= 0) {
        pushToast('Waiting for live Binance price', `Live feed for ${params.symbol} is still hydrating.`, 'error');
        return false;
      }

      const rawNotional =
        typeof params.usdtAmount === 'number' && params.usdtAmount > 0
          ? params.usdtAmount
          : (params.baseQty ?? 0) * execPrice;
      const notionalUsdt = Number(rawNotional.toFixed(2));
      if (!Number.isFinite(notionalUsdt) || notionalUsdt < 5) {
        pushToast('Order too small', 'Minimum Binance Spot order is $5.00 USDT.', 'error');
        return false;
      }

      if (params.side === 'SELL') {
        const holding = spotHoldings.find((h) => h.symbol === params.symbol);
        if (!holding || holding.quantity <= 0) {
          pushToast(`No ${pair?.base ?? params.symbol} balance`, 'Sync Binance or hold this asset before selling.', 'error');
          return false;
        }
      }

      const decimals = pair?.decimals ?? (execPrice >= 100 ? 2 : execPrice >= 1 ? 4 : 6);
      let stopLoss: number | undefined;
      let takeProfit: number | undefined;
      if (params.side === 'BUY') {
        const validSl =
          typeof params.stopLoss === 'number' &&
          Number.isFinite(params.stopLoss) &&
          params.stopLoss > 0 &&
          params.stopLoss < execPrice;
        const validTp =
          typeof params.takeProfit === 'number' &&
          Number.isFinite(params.takeProfit) &&
          params.takeProfit > execPrice;
        stopLoss = Number((validSl ? params.stopLoss! : execPrice * 0.98).toFixed(decimals));
        takeProfit = Number((validTp ? params.takeProfit! : execPrice * 1.04).toFixed(decimals));
      }

      const orderType: 'MARKET' | 'LIMIT' = hasLimit ? 'LIMIT' : 'MARKET';
      const sourceLabel = params.sourceLabel ?? 'Manual Spot Desk';

      pushToast(
        `Sending Spot ${params.side} ${params.symbol} to Binance…`,
        params.side === 'BUY'
          ? `$${notionalUsdt.toFixed(2)} · OCO SL ${stopLoss} · TP ${takeProfit}`
          : `$${notionalUsdt.toFixed(2)} market sell`,
        'info'
      );
      void binanceApi
        .executeOrder({
          order: {
            market: 'SPOT',
            symbol: params.symbol,
            side: params.side,
            orderType,
            limitPrice: hasLimit ? execPrice : undefined,
            notionalUsdt,
            stopLoss,
            takeProfit,
            sourceLabel,
          },
          automated: false,
        })
        .then((res) => {
          if (!res.ok) {
            pushToast(`Binance rejected ${params.symbol}`, res.error, 'error');
            return;
          }
          const { entry: audit, orderId, executedQty, avgPrice } = res.data;
          const fillPrice = avgPrice > 0 ? avgPrice : execPrice;
          const qtyNum = Number(executedQty) || notionalUsdt / fillPrice;
          const brackets = (audit.protectiveOrders ?? [])
            .map((b) => `${b.type}:${b.price}(${b.status})`)
            .join(' · ');
          recordLiveDeskExecution({
            env: audit.env,
            market: 'SPOT',
            symbol: params.symbol,
            side: params.side,
            quantity: qtyNum,
            avgPrice: fillPrice,
            notionalUsdt,
            orderId,
            note: `Binance Spot #${orderId ?? 'sent'}${brackets ? ` · ${brackets}` : ''}`,
          });
          pushToast(
            `Executed on Binance: Spot ${params.side} ${params.symbol}${orderId ? ` #${orderId}` : ''}`,
            brackets || `Filled ${qtyNum.toFixed(5)} @ $${fillPrice.toLocaleString()}`,
            'success'
          );
          void syncBinanceAccount(true, true);
        })
        .catch((err) => {
          pushToast(`Binance Spot error (${params.symbol})`, err instanceof Error ? err.message : 'Network error', 'error');
        });
      return true;
    },
    [
      cryptoMap,
      executionMode,
      pushToast,
      recordLiveDeskExecution,
      spotHoldings,
      syncBinanceAccount,
    ]
  );

  // === STOCK ACTIONS ===
  const addStockAlert = useCallback(
    (params: { symbol: string; condition: 'ABOVE' | 'BELOW'; targetPrice: number; note?: string }) => {
      if (!Number.isFinite(params.targetPrice) || params.targetPrice <= 0) return;
      const targetStk = stockMap.get(params.symbol);
      const alert: StockPriceAlert = {
        id: `salrt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        symbol: params.symbol,
        condition: params.condition,
        targetPrice: Number(params.targetPrice.toFixed(2)),
        note: params.note?.trim() || undefined,
        status: 'ACTIVE',
        createdAt: Date.now(),
      };
      setStockAlerts((prev) => [alert, ...prev]);
      pushToast(
        `Stock alert set: ${params.symbol}`,
        `${params.condition === 'ABOVE' ? 'Above' : 'Below'} ${formatEquityPrice(params.targetPrice, targetStk)}`,
        'info'
      );
    },
    [pushToast, stockMap]
  );

  const removeStockAlert = useCallback((id: string) => {
    setStockAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const rearmStockAlert = useCallback((id: string) => {
    setStockAlerts((prev) =>
      prev.map((a) => (a.id === id ? { ...a, status: 'ACTIVE', triggeredAt: undefined } : a))
    );
  }, []);

  const executeStockOrder = useCallback(
    (params: { symbol: string; side: 'BUY' | 'SELL'; shares: number; limitPrice?: number }): boolean => {
      const stk = stockMap.get(params.symbol);
      if (!stk || !Number.isFinite(params.shares) || params.shares <= 0) return false;
      const isLimit = Boolean(params.limitPrice && params.limitPrice > 0);
      const execPrice = isLimit ? Number(params.limitPrice!.toFixed(2)) : stk.price;
      const fxToUsd = equityFxToUsd(stk);
      const isNse = isNseAsset(stk);
      const assetLabel = isNse ? 'NSE Kenya Share' : stk.assetType === 'ETF' ? 'US ETF' : 'US Equity';

      if (params.side === 'BUY') {
        const costNative = params.shares * execPrice;
        const costUsd = costNative * fxToUsd;
        if (costUsd < 1) {
          pushToast('Order too small', 'Minimum equity order is $1.00 USD equivalent.', 'error');
          return false;
        }
        if (costUsd > cashUsdt) {
          pushToast('Insufficient buying power', `Need $${costUsd.toFixed(2)} USD equivalent.`, 'error');
          return false;
        }
        setCashUsdt((prev) => prev - costUsd);
        setStockHoldings((prev) => {
          const existing = prev.find((h) => h.symbol === stk.symbol);
          if (existing) {
            const newQty = existing.quantity + params.shares;
            const newAvg = (existing.quantity * existing.avgEntry + costNative) / newQty;
            return prev.map((h) => (h.symbol === stk.symbol ? { ...h, quantity: newQty, avgEntry: newAvg } : h));
          }
          return [...prev, { symbol: stk.symbol, name: stk.name, quantity: params.shares, avgEntry: execPrice }];
        });
        setTradeHistory((prev) => [
          {
            id: `TRD-${Math.floor(1000 + Math.random() * 9000)}`,
            timestamp: Date.now(),
            category: 'STOCKS',
            symbol: stk.symbol,
            side: 'BUY',
            quantity: Number(params.shares.toFixed(4)),
            entryPrice: execPrice,
            notional: Number(costUsd.toFixed(2)),
            fee: 0,
            realizedPnl: 0,
            outcome: 'NEUTRAL',
            note: isLimit
              ? `${assetLabel} limit buy (${formatEquityPrice(execPrice, stk)})`
              : `${assetLabel} purchase (${formatEquityPrice(execPrice, stk)})`,
            isToday: true,
          },
          ...prev,
        ]);
        pushToast(
          `Bought ${Number(params.shares.toFixed(isNse ? 0 : 3)).toLocaleString()} ${stk.symbol}`,
          `${isLimit ? 'Limit' : 'Market'} filled at ${formatEquityPrice(execPrice, stk)}${isNse ? ` ($${costUsd.toFixed(2)})` : ''}`,
          'success'
        );
        return true;
      } else {
        const holding = stockHoldings.find((h) => h.symbol === stk.symbol);
        if (!holding || holding.quantity <= 0) {
          pushToast(`No ${stk.symbol} shares owned`, 'Purchase shares first before selling.', 'error');
          return false;
        }
        const qty = Math.min(holding.quantity, params.shares);
        const proceedsNative = qty * execPrice;
        const proceedsUsd = proceedsNative * fxToUsd;
        if (proceedsUsd < 0.5) {
          pushToast('Order too small', 'Enter a valid share quantity to sell.', 'error');
          return false;
        }
        const realizedUsd = (execPrice - holding.avgEntry) * qty * fxToUsd;

        setCashUsdt((prev) => prev + proceedsUsd);
        setStockHoldings((prev) =>
          prev
            .map((h) => (h.symbol === stk.symbol ? { ...h, quantity: h.quantity - qty } : h))
            .filter((h) => h.quantity > 0.0005)
        );
        setTradeHistory((prev) => [
          {
            id: `TRD-${Math.floor(1000 + Math.random() * 9000)}`,
            timestamp: Date.now(),
            category: 'STOCKS',
            symbol: stk.symbol,
            side: 'SELL',
            quantity: Number(qty.toFixed(4)),
            entryPrice: holding.avgEntry,
            exitPrice: execPrice,
            notional: Number(proceedsUsd.toFixed(2)),
            fee: 0,
            realizedPnl: Number(realizedUsd.toFixed(2)),
            outcome: realizedUsd >= 0 ? 'WIN' : 'LOSS',
            note: isLimit
              ? `${assetLabel} limit sale (${formatEquityPrice(execPrice, stk)})`
              : `${assetLabel} sale (${formatEquityPrice(execPrice, stk)})`,
            isToday: true,
          },
          ...prev,
        ]);
        pushToast(
          `Sold ${Number(qty.toFixed(isNse ? 0 : 3)).toLocaleString()} ${stk.symbol}`,
          `Realized ${realizedUsd >= 0 ? '+' : ''}$${realizedUsd.toFixed(2)} USD`,
          realizedUsd >= 0 ? 'success' : 'error'
        );
        return true;
      }
    },
    [stockMap, cashUsdt, stockHoldings, pushToast]
  );

  // === P2P ACTIONS ===
  const createP2POrder = useCallback(
    (
      ad: P2PAd,
      fiatAmount: number,
      paymentMethod: string,
      mode: boolean | 'PENDING' | 'ESCROW' | 'INSTANT' = false,
      paymentRef?: string
    ): boolean => {
      const resolvedMode: 'PENDING' | 'ESCROW' | 'INSTANT' =
        typeof mode === 'boolean' ? (mode ? 'INSTANT' : 'ESCROW') : mode;

      if (!Number.isFinite(fiatAmount) || !Number.isFinite(ad.price) || ad.price <= 0) {
        pushToast('Invalid P2P quote', 'Enter a valid amount against an active quote.', 'error');
        return false;
      }
      if (fiatAmount < ad.minLimit || fiatAmount > ad.maxLimit) {
        pushToast(
          'Outside merchant limit',
          `Enter between ${ad.minLimit.toLocaleString()} and ${ad.maxLimit.toLocaleString()} ${ad.fiat}.`,
          'error'
        );
        return false;
      }
      const cryptoAmount = fiatAmount / ad.price;
      if (cryptoAmount > ad.available) {
        pushToast('Exceeds ad liquidity', `Only ${ad.available.toLocaleString()} ${ad.asset} available.`, 'error');
        return false;
      }
      if (ad.side === 'SELL' && cryptoAmount > cashUsdt) {
        pushToast('Insufficient USDT balance', `Need ${cryptoAmount.toFixed(2)} USDT for escrow.`, 'error');
        return false;
      }

      const refRate = getFiatMeta(ad.fiat).rate;
      const spreadProfitUsdt =
        ad.side === 'BUY'
          ? ((refRate - ad.price) / refRate) * cryptoAmount
          : ((ad.price - refRate) / refRate) * cryptoAmount;

      const now = Date.now();
      const windowMs = (ad.paymentWindowMin ?? 15) * 60_000;
      const orderId = `P2P-${Math.floor(88500 + Math.random() * 999)}`;
      const cleanedRef = paymentRef?.trim() || undefined;
      const newOrder: P2POrder = {
        id: orderId,
        adId: ad.id,
        merchant: ad.merchant,
        side: ad.side,
        asset: ad.asset,
        fiat: ad.fiat,
        price: ad.price,
        fiatAmount,
        cryptoAmount: Number(cryptoAmount.toFixed(2)),
        paymentMethod,
        status:
          resolvedMode === 'INSTANT'
            ? 'COMPLETED'
            : resolvedMode === 'PENDING'
              ? 'PENDING_PAYMENT'
              : 'ESCROW_RELEASE',
        createdAt: now,
        expiresAt: resolvedMode === 'INSTANT' ? undefined : now + windowMs,
        buyerPaidAt: resolvedMode === 'PENDING' ? undefined : now,
        settledAt: resolvedMode === 'INSTANT' ? now : undefined,
        paymentRef: cleanedRef,
        spreadProfitUsdt: Number(spreadProfitUsdt.toFixed(2)),
      };

      setP2pOrders((prev) => [newOrder, ...prev]);
      setP2pAds((prev) =>
        prev.map((a) =>
          a.id === ad.id ? { ...a, available: Math.max(0, Number((a.available - cryptoAmount).toFixed(2))) } : a
        )
      );

      if (resolvedMode === 'INSTANT') {
        setCashUsdt((prev) => prev + spreadProfitUsdt);
        setTradeHistory((prev) => [
          {
            id: `TRD-${Math.floor(1000 + Math.random() * 9000)}`,
            timestamp: now,
            category: 'P2P',
            symbol: `${ad.asset}/${ad.fiat}`,
            side: ad.side,
            quantity: Number(cryptoAmount.toFixed(2)),
            entryPrice: refRate,
            exitPrice: ad.price,
            notional: Number(cryptoAmount.toFixed(2)),
            fee: 0,
            realizedPnl: Number(spreadProfitUsdt.toFixed(2)),
            outcome: spreadProfitUsdt >= 0 ? 'WIN' : 'LOSS',
            note: `P2P ${paymentMethod} · ${ad.merchant}${cleanedRef ? ` · Ref ${cleanedRef}` : ''}`,
            isToday: true,
          },
          ...prev,
        ]);
        pushToast(
          `P2P order ${orderId} completed`,
          `${cryptoAmount.toFixed(2)} ${ad.asset} via ${paymentMethod} (${spreadProfitUsdt >= 0 ? '+' : ''}$${spreadProfitUsdt.toFixed(2)} spread)`,
          spreadProfitUsdt >= 0 ? 'success' : 'info'
        );
      } else {
        pushToast(
          resolvedMode === 'PENDING' ? `Order ${orderId} awaiting payment` : `Escrow order ${orderId} created`,
          `${ad.side} ${cryptoAmount.toFixed(2)} ${ad.asset} with ${ad.merchant} via ${paymentMethod}`,
          'info'
        );
      }
      return true;
    },
    [cashUsdt, pushToast]
  );

  const markP2POrderPaid = useCallback(
    (orderId: string, paymentRef?: string) => {
      const cleanedRef = paymentRef?.trim();
      setP2pOrders((prev) =>
        prev.map((o) =>
          o.id === orderId && o.status === 'PENDING_PAYMENT'
            ? {
                ...o,
                status: 'ESCROW_RELEASE',
                buyerPaidAt: Date.now(),
                paymentRef: cleanedRef || o.paymentRef || `MP${Math.floor(100000 + Math.random() * 899999)}KE`,
              }
            : o
        )
      );
      pushToast(`Marked ${orderId} as paid`, 'Moved to Escrow Release queue for verification.', 'info');
    },
    [pushToast]
  );

  const completeP2POrder = useCallback(
    (orderId: string) => {
      const order = p2pOrders.find((o) => o.id === orderId);
      if (!order || order.status === 'COMPLETED' || order.status === 'CANCELLED') return;

      const now = Date.now();
      const refRate = getFiatMeta(order.fiat).rate;
      setP2pOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? { ...o, status: 'COMPLETED', settledAt: now, disputeReason: undefined }
            : o
        )
      );
      setCashUsdt((prev) => prev + order.spreadProfitUsdt);
      setTradeHistory((prev) => [
        {
          id: `TRD-${Math.floor(1000 + Math.random() * 9000)}`,
          timestamp: now,
          category: 'P2P',
          symbol: `${order.asset}/${order.fiat}`,
          side: order.side,
          quantity: order.cryptoAmount,
          entryPrice: refRate,
          exitPrice: order.price,
          notional: order.cryptoAmount,
          fee: 0,
          realizedPnl: order.spreadProfitUsdt,
          outcome: order.spreadProfitUsdt >= 0 ? 'WIN' : 'LOSS',
          note: `Escrow released (${order.paymentMethod})${order.paymentRef ? ` · Ref ${order.paymentRef}` : ''}`,
          isToday: true,
        },
        ...prev,
      ]);
      pushToast(
        `Escrow ${orderId} released`,
        `Net spread settled: ${order.spreadProfitUsdt >= 0 ? '+' : ''}$${order.spreadProfitUsdt.toFixed(2)} USDT`,
        order.spreadProfitUsdt >= 0 ? 'success' : 'error'
      );
    },
    [p2pOrders, pushToast]
  );

  const cancelP2POrder = useCallback(
    (orderId: string) => {
      const order = p2pOrders.find((o) => o.id === orderId);
      if (!order || order.status === 'COMPLETED' || order.status === 'CANCELLED') return;
      setP2pOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, status: 'CANCELLED', settledAt: Date.now() } : o))
      );
      setP2pAds((prev) =>
        prev.map((a) =>
          a.id === order.adId ? { ...a, available: Number((a.available + order.cryptoAmount).toFixed(2)) } : a
        )
      );
      pushToast(`Order ${orderId} cancelled`, 'Reserved liquidity restored to merchant ad.', 'info');
    },
    [p2pOrders, pushToast]
  );

  const flagP2POrderDispute = useCallback(
    (orderId: string, reason: string) => {
      const cleanReason = reason.trim() || 'Payment verification discrepancy flagged by desk.';
      setP2pOrders((prev) =>
        prev.map((o) =>
          o.id === orderId && (o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_RELEASE')
            ? { ...o, status: 'DISPUTED', disputeReason: cleanReason }
            : o
        )
      );
      pushToast(`Dispute opened on ${orderId}`, 'Escrow locked pending appeal review.', 'error');
    },
    [pushToast]
  );

  const updateP2POrderDetails = useCallback(
    (orderId: string, patch: { paymentRef?: string; counterpartyNote?: string }) => {
      setP2pOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                paymentRef: patch.paymentRef !== undefined ? patch.paymentRef.trim() || undefined : o.paymentRef,
                counterpartyNote:
                  patch.counterpartyNote !== undefined
                    ? patch.counterpartyNote.trim() || undefined
                    : o.counterpartyNote,
              }
            : o
        )
      );
      pushToast(`Updated ${orderId}`, 'Saved verification receipt / maintenance note.', 'info');
    },
    [pushToast]
  );

  const publishP2PAd = useCallback(
    (params: {
      side: 'BUY' | 'SELL';
      asset: 'USDT' | 'BTC' | 'ETH' | 'BNB';
      fiat: FiatCurrency;
      price: number;
      available: number;
      minLimit: number;
      maxLimit: number;
      paymentMethods: string[];
      pricingType?: 'FIXED' | 'FLOATING';
      paymentWindowMin?: number;
      terms?: string;
    }) => {
      if (!Number.isFinite(params.price) || params.price <= 0 || !Number.isFinite(params.available) || params.available <= 0) {
        pushToast('Invalid ad values', 'Price and available liquidity must be positive numbers.', 'error');
        return;
      }
      const refRate = getFiatMeta(params.fiat).rate;
      const marginPct = ((params.price - refRate) / refRate) * 100;
      const newAd: P2PAd = {
        id: `ad-mine-${Date.now()}`,
        merchant: 'UltimatePro_Desk (You)',
        verified: true,
        tradesCount: 842,
        completionRate: 99.5,
        avgReleaseMin: 3,
        ...params,
        paymentMethods: params.paymentMethods.length > 0 ? params.paymentMethods : ['Bank Transfer'],
        isMine: true,
        active: true,
        marginPct: Number(marginPct.toFixed(2)),
        pricingType: params.pricingType ?? 'FIXED',
        paymentWindowMin: params.paymentWindowMin ?? 15,
      };
      setP2pAds((prev) => [newAd, ...prev]);
      pushToast(
        'P2P ad published',
        `${params.side} ${params.available.toLocaleString()} ${params.asset} at ${params.price} ${params.fiat}`,
        'success'
      );
    },
    [pushToast]
  );

  const updateMyAd = useCallback(
    (
      adId: string,
      patch: Partial<
        Pick<
          P2PAd,
          'price' | 'available' | 'minLimit' | 'maxLimit' | 'paymentMethods' | 'pricingType' | 'paymentWindowMin' | 'terms'
        >
      >
    ) => {
      if (patch.price !== undefined && (!Number.isFinite(patch.price) || patch.price <= 0)) {
        pushToast('Invalid ad price', 'Quote price must be greater than zero.', 'error');
        return;
      }
      if (patch.available !== undefined && (!Number.isFinite(patch.available) || patch.available < 0)) {
        pushToast('Invalid liquidity', 'Available amount cannot be negative.', 'error');
        return;
      }
      setP2pAds((prev) =>
        prev.map((a) => {
          if (a.id !== adId) return a;
          const nextPrice = patch.price ?? a.price;
          const refRate = getFiatMeta(a.fiat).rate;
          const marginPct = ((nextPrice - refRate) / refRate) * 100;
          return {
            ...a,
            ...patch,
            price: nextPrice,
            marginPct: Number(marginPct.toFixed(2)),
          };
        })
      );
      pushToast('Maker ad updated', 'Live quote, limits, or liquidity saved.', 'success');
    },
    [pushToast]
  );

  const deleteMyAd = useCallback(
    (adId: string) => {
      setP2pAds((prev) => prev.filter((a) => a.id !== adId));
      pushToast('Maker ad removed', 'Listing closed and pulled from marketplace.', 'info');
    },
    [pushToast]
  );

  const toggleMyAdActive = useCallback((adId: string) => {
    setP2pAds((prev) => prev.map((a) => (a.id === adId ? { ...a, active: a.active === false ? true : false } : a)));
  }, []);

  // === FINANCE TRANSFERS ===
  const transferFunds = useCallback(
    (type: 'DEPOSIT' | 'WITHDRAW', amountUsdt: number, note?: string): boolean => {
      if (!Number.isFinite(amountUsdt) || amountUsdt <= 0) return false;
      if (type === 'WITHDRAW' && amountUsdt > cashUsdt) {
        pushToast('Insufficient available USDT', `Maximum withdrawable: $${cashUsdt.toFixed(2)}`, 'error');
        return false;
      }
      setCashUsdt((prev) => (type === 'DEPOSIT' ? prev + amountUsdt : prev - amountUsdt));
      setTradeHistory((prev) => [
        {
          id: `TRF-${Math.floor(1000 + Math.random() * 9000)}`,
          timestamp: Date.now(),
          category: 'TRANSFER',
          symbol: 'USDT',
          side: type,
          quantity: amountUsdt,
          entryPrice: 1,
          notional: amountUsdt,
          fee: 0,
          realizedPnl: 0,
          outcome: 'NEUTRAL',
          note: note || (type === 'DEPOSIT' ? 'Internal wallet deposit' : 'External wallet withdrawal'),
          isToday: true,
        },
        ...prev,
      ]);
      pushToast(
        type === 'DEPOSIT' ? 'Deposit credited' : 'Withdrawal processed',
        `${type === 'DEPOSIT' ? '+' : '-'}$${amountUsdt.toLocaleString('en-US', { minimumFractionDigits: 2 })} USDT`,
        'success'
      );
      return true;
    },
    [cashUsdt, pushToast]
  );

  const resetDemoAccount = useCallback(() => {
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(OPS_QUEUE_KEY);
    } catch {
      // Ignore storage access errors
    }
    void idbRemove(IDB_PORTFOLIO_KEY);
    const freshCryptos = createInitialCryptoPairs();
    const freshStocks = createInitialStocks();
    const freshFutures = createInitialFuturesPositions();
    const freshSpot = createInitialSpotHoldings();
    const freshStockHoldings = createInitialStockHoldings();
    const freshHistory = createInitialTradeHistory();

    cryptosRef.current = freshCryptos;
    stocksRef.current = freshStocks;
    setCryptos(freshCryptos);
    setStocks(freshStocks);
    setCashUsdt(INITIAL_CASH_USDT);
    setFuturesPositions(freshFutures);
    setSpotHoldings(freshSpot);
    setStockHoldings(freshStockHoldings);
    setP2pAds(createInitialP2PAds());
    setP2pOrders(createInitialP2POrders());
    setTradeHistory(freshHistory);
    setFavorites(['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'NVDA', 'AAPL', 'SPY', 'QQQ']);
    setDisplayCurrency('USDT');
    setHideBalances(false);
    setRiskSettings(DEFAULT_RISK_SETTINGS);
    setSpotAlerts(createDefaultSpotAlerts());
    setStockAlerts(createDefaultStockAlerts());
    setTrackedSignals(createDefaultTrackedSignals());
    setIsLiveFeed(true);
    rebasedPerfKeyRef.current = null;
    lastPerfCommitAtRef.current = 0;
    setBinanceAccount(null);
    setBinanceRecentTrades([]);
    setIsAccountSyncedToBinance(false);
    setBinanceSyncedAt(null);
    setLastScanAt(Date.now());

    if (getOperatorToken()) {
      void syncBinanceAccount(false, true);
      pushToast('Local cache cleared', 'Re-syncing live balances, positions, and fills from Binance.', 'info');
    } else {
      pushToast('Local cache cleared', 'Unlock Binance in the top bar to load your real account data.', 'info');
    }
  }, [pushToast, syncBinanceAccount]);

  const applyLiveEquityQuotes = useCallback(
    (
      quotes: Array<{
        symbol: string;
        price: number;
        open24h: number;
        high24h: number;
        low24h: number;
        volume24h: number;
        high52w?: number | null;
        low52w?: number | null;
      }>
    ) => {
      if (!Array.isArray(quotes) || quotes.length === 0) return;
      const bySym = new Map(quotes.map((q) => [q.symbol.toUpperCase(), q]));
      let changed = false;
      const next = stocksRef.current.map((stk) => {
        const q = bySym.get(stk.symbol.toUpperCase());
        if (!q || !Number.isFinite(q.price) || q.price <= 0) return stk;
        const firstLive = !liveEquitySymbolsRef.current.has(stk.symbol);
        liveEquitySymbolsRef.current.add(stk.symbol);
        const nextOpen = q.open24h > 0 ? q.open24h : stk.open24h;
        const nextHigh = q.high24h > 0 ? q.high24h : Math.max(stk.high24h, q.price);
        const nextLow = q.low24h > 0 ? q.low24h : Math.min(stk.low24h, q.price);
        const nextVol = q.volume24h > 0 ? q.volume24h : stk.volume24h;
        const next52H = q.high52w && q.high52w > 0 ? q.high52w : stk.high52w;
        const next52L = q.low52w && q.low52w > 0 ? q.low52w : stk.low52w;

        let nextCandles = stk.candles;
        if (firstLive && stk.price > 0 && Math.abs(q.price - stk.price) / stk.price > 0.03) {
          const ratio = q.price / stk.price;
          nextCandles = stk.candles.map((c) => ({
            ...c,
            open: Number((c.open * ratio).toFixed(2)),
            high: Number((c.high * ratio).toFixed(2)),
            low: Number((c.low * ratio).toFixed(2)),
            close: Number((c.close * ratio).toFixed(2)),
          }));
        } else if (stk.candles.length > 0) {
          nextCandles = [...stk.candles];
          const last = nextCandles[nextCandles.length - 1];
          nextCandles[nextCandles.length - 1] = {
            ...last,
            close: q.price,
            high: Math.max(last.high, q.price),
            low: Math.min(last.low, q.price),
          };
        }

        changed = true;
        return {
          ...stk,
          price: q.price,
          open24h: nextOpen,
          high24h: nextHigh,
          low24h: nextLow,
          volume24h: nextVol,
          high52w: next52H,
          low52w: next52L,
          candles: nextCandles,
        };
      });
      if (changed) {
        stocksRef.current = next;
        setStocks(next);
      }
    },
    []
  );

  const applyLiveEquityCandles = useCallback(
    (
      symbol: string,
      candlesRaw: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }>,
      tf: Timeframe
    ) => {
      if (!Array.isArray(candlesRaw) || candlesRaw.length < 5) return;
      const upper = symbol.toUpperCase();
      const formatted: Candle[] = candlesRaw.map((c) => ({
        time: c.time,
        label: formatCandleLabel(c.time, tf),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      }));
      const next = stocksRef.current.map((stk) =>
        stk.symbol.toUpperCase() === upper ? { ...stk, candles: formatted } : stk
      );
      stocksRef.current = next;
      setStocks(next);
    },
    []
  );

  const hydrateFromCloudWorkspace = useCallback(
    (cloud: {
      trades?: TradeRecord[];
      journalEntries?: JournalEntry[];
      favorites?: string[];
      spotAlerts?: SpotPriceAlert[];
      stockAlerts?: StockPriceAlert[];
      trackedSignals?: TrackedSpotSignal[];
      p2pOrders?: P2POrder[];
      riskSettings?: Partial<FuturesRiskSettings>;
      displayCurrency?: DisplayCurrency;
      hideBalances?: boolean;
    }) => {
      if (Array.isArray(cloud.trades) && cloud.trades.length > 0) {
        setTradeHistory((prev) => {
          const seen = new Set(prev.map((t) => t.id));
          const merged = [...prev];
          for (const t of cloud.trades!) {
            if (t && typeof t.id === 'string' && !seen.has(t.id)) {
              seen.add(t.id);
              merged.push(t);
            }
          }
          return merged.sort((a, b) => b.timestamp - a.timestamp).slice(0, MAX_PERSISTED_TRADES);
        });
      }
      if (Array.isArray(cloud.journalEntries) && cloud.journalEntries.length > 0) {
        setJournalEntries((prev) => {
          const seen = new Set(prev.map((j) => j.id));
          const merged = [...prev];
          for (const j of cloud.journalEntries!) {
            if (j && typeof j.id === 'string' && !seen.has(j.id)) {
              seen.add(j.id);
              merged.push(j);
            }
          }
          return merged.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_JOURNAL_ENTRIES);
        });
      }
      if (Array.isArray(cloud.favorites) && cloud.favorites.length > 0) {
        setFavorites((prev) => Array.from(new Set([...prev, ...cloud.favorites!])));
      }
      if (Array.isArray(cloud.spotAlerts) && cloud.spotAlerts.length > 0) {
        setSpotAlerts((prev) => {
          const seen = new Set(prev.map((a) => a.id));
          const extra = cloud.spotAlerts!.filter((a) => a && !seen.has(a.id));
          return extra.length > 0 ? [...prev, ...extra] : prev;
        });
      }
      if (Array.isArray(cloud.stockAlerts) && cloud.stockAlerts.length > 0) {
        setStockAlerts((prev) => {
          const seen = new Set(prev.map((a) => a.id));
          const extra = cloud.stockAlerts!.filter((a) => a && !seen.has(a.id));
          return extra.length > 0 ? [...prev, ...extra] : prev;
        });
      }
      if (Array.isArray(cloud.trackedSignals) && cloud.trackedSignals.length > 0) {
        setTrackedSignals((prev) => {
          const seen = new Set(prev.map((s) => s.id));
          const extra = cloud.trackedSignals!.filter((s) => s && !seen.has(s.id));
          return extra.length > 0 ? [...prev, ...extra] : prev;
        });
      }
      if (Array.isArray(cloud.p2pOrders) && cloud.p2pOrders.length > 0) {
        setP2pOrders((prev) => {
          const seen = new Set(prev.map((o) => o.id));
          const extra = cloud.p2pOrders!.filter((o) => o && !seen.has(o.id));
          return extra.length > 0 ? [...prev, ...extra].slice(0, MAX_PERSISTED_P2P_ORDERS) : prev;
        });
      }
      if (cloud.riskSettings && typeof cloud.riskSettings === 'object') {
        setRiskSettings((prev) => ({ ...prev, ...cloud.riskSettings }));
      }
      if (cloud.displayCurrency && VALID_CURRENCIES.has(cloud.displayCurrency)) {
        setDisplayCurrency(cloud.displayCurrency);
      }
      if (typeof cloud.hideBalances === 'boolean') {
        setHideBalances(cloud.hideBalances);
      }
    },
    []
  );

  return {
    cryptos,
    stocks,
    cryptoMap,
    stockMap,
    cashUsdt,
    futuresPositions,
    spotHoldings,
    stockHoldings,
    p2pAds,
    p2pOrders,
    tradeHistory,
    perfSeries,
    metrics,
    aiSignals: liveAiSignals,
    lastScanAt,
    isScanning,
    triggerDeepScan,
    favorites,
    toggleFavorite,
    displayCurrency,
    setDisplayCurrency,
    hideBalances,
    setHideBalances,
    isLiveFeed,
    setIsLiveFeed,
    toasts,
    pushToast,
    dismissToast,
    openFuturesPosition,
    closeFuturesPosition,
    updatePositionTpSl,
    adjustPositionMargin,
    closeMultipleFutures,
    riskSettings,
    updateRiskSettings,
    spotAlerts,
    addSpotAlert,
    removeSpotAlert,
    rearmSpotAlert,
    stockAlerts,
    addStockAlert,
    removeStockAlert,
    rearmStockAlert,
    trackedSignals,
    trackSpotSignal,
    removeTrackedSignal,
    executeSpotOrder,
    executeStockOrder,
    createP2POrder,
    markP2POrderPaid,
    completeP2POrder,
    cancelP2POrder,
    flagP2POrderDispute,
    updateP2POrderDetails,
    publishP2PAd,
    updateMyAd,
    deleteMyAd,
    toggleMyAdActive,
    transferFunds,
    resetDemoAccount,
    binanceFeedStatus,
    streamTransport,
    streamIntervalMs,
    binanceEnv,
    lastBinanceTickAt,
    nextFundingTimeMs,
    binanceSyncedAt,
    isAccountSyncedToBinance,
    binanceAccount,
    binanceRecentTrades,
    openBinanceOrders,
    isOperatorUnlocked,
    operatorAuthMode,
    executionMode,
    pendingApprovalsCount,
    unlockOperatorSession,
    lockOperatorSession,
    setExecutionMode,
    cancelBinanceOpenOrder,
    refreshExecutionMeta,
    loadBinanceKlines,
    applyBinanceAccountSync,
    applyLiveEquityQuotes,
    applyLiveEquityCandles,
    syncBinanceAccount,
    recordLiveDeskExecution,
    tradingMode,
    setTradingMode,
    journalEntries,
    addJournalEntry,
    updateJournalEntry,
    deleteJournalEntry,
    importTradeToJournal,
    importAllTradesToJournal,
    securityEvents,
    recordLocalSecurityEvent,
    clearLocalSecurityEvents,
    hydrateFromCloudWorkspace,
    flushWorkspacePersistenceSync,
  };
}

export type TradingStore = ReturnType<typeof useTradingStore>;
