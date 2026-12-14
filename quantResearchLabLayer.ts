/**
 * TradeSphere Institutional Quant Research Lab — Binance-only, simulation-only.
 *
 * Deterministic OHLCV backtester with conservative next-bar execution, fees,
 * slippage, position sizing, stop-loss/take-profit, drawdown and holdout metrics.
 * This module has no exchange credentials, network access, or order-placement
 * imports. It cannot trade. Strategy callbacks receive data only through the
 * current candle index; callers must use closed candles and avoid look-ahead.
 */
import type { LiveKlineItem } from './marketDataLayer.ts';
import { computeEmaSeries, computeRsi, computeMacd } from './quantIndicatorsLayer.ts';

export type ResearchDirection = 'LONG' | 'SHORT' | 'FLAT';
export type ResearchMarket = 'BINANCE_SPOT' | 'BINANCE_USDT_FUTURES';

export interface ResearchSignal {
  direction: ResearchDirection;
  /** Fraction of available research equity allocated as margin/notional budget. */
  allocationPct?: number;
  /** Stop distance from entry as a decimal fraction, e.g. 0.01 = 1%. */
  stopPct?: number;
  /** Target distance from entry as a decimal fraction, e.g. 0.02 = 2%. */
  takeProfitPct?: number;
}

export interface ResearchStrategyContext {
  /** Index of the most recently CLOSED candle available to the strategy. */
  index: number;
  /** Closed candles from start through index. No future candles are exposed. */
  history: readonly LiveKlineItem[];
  equity: number;
  position: 'LONG' | 'SHORT' | 'FLAT';
}

export type ResearchStrategy = (context: ResearchStrategyContext) => ResearchSignal;


/** Built-in research baseline: EMA trend + RSI/MACD confirmation. */
export function createEmaMomentumResearchStrategy(options?: {
  fastEma?: number; slowEma?: number; rsiLongMin?: number; rsiShortMax?: number;
  stopPct?: number; takeProfitPct?: number; allocationPct?: number;
}): ResearchStrategy {
  const fast = Math.max(5, Math.min(50, Math.floor(options?.fastEma ?? 20)));
  const slow = Math.max(fast + 5, Math.min(200, Math.floor(options?.slowEma ?? 50)));
  const rsiLongMin = options?.rsiLongMin ?? 52;
  const rsiShortMax = options?.rsiShortMax ?? 48;
  return ({ history }) => {
    const closes = history.map(c => c.close);
    if (closes.length < slow + 5) return { direction: 'FLAT' };
    const fastLine = computeEmaSeries(closes, fast).at(-1) ?? 0;
    const slowLine = computeEmaSeries(closes, slow).at(-1) ?? 0;
    const rsi = computeRsi(closes, 14);
    const macd = computeMacd(closes);
    if (fastLine > slowLine && rsi >= rsiLongMin && macd.hist > 0) {
      return { direction: 'LONG', stopPct: options?.stopPct ?? 0.012, takeProfitPct: options?.takeProfitPct ?? 0.024, allocationPct: options?.allocationPct };
    }
    if (fastLine < slowLine && rsi <= rsiShortMax && macd.hist < 0) {
      return { direction: 'SHORT', stopPct: options?.stopPct ?? 0.012, takeProfitPct: options?.takeProfitPct ?? 0.024, allocationPct: options?.allocationPct };
    }
    return { direction: 'FLAT' };
  };
}

export interface QuantResearchConfig {
  market: ResearchMarket;
  symbol: string;
  initialCapital: number;
  feeBps: number;
  slippageBps: number;
  allocationPct: number;
  maxLeverage: number;
  maxTrades: number;
  cooldownBars: number;
  trainPct: number;
  /** Futures only. Spot shorts are rejected. */
  allowShorts: boolean;
  /** Research leverage is capped and never reaches an exchange. */
}

export interface ResearchTrade {
  id: number;
  direction: 'LONG' | 'SHORT';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnl: number;
  fees: number;
  netPnl: number;
  returnPct: number;
  exitReason: 'SIGNAL' | 'STOP_LOSS' | 'TAKE_PROFIT' | 'END_OF_DATA';
  barsHeld: number;
}

export interface ResearchMetrics {
  startingEquity: number;
  endingEquity: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  tradeCount: number;
  winRatePct: number;
  profitFactor: number;
  averageTradeReturnPct: number;
  expectancy: number;
  sharpeApprox: number;
  grossProfit: number;
  grossLoss: number;
  totalFees: number;
}

export interface QuantResearchReport {
  ok: true;
  mode: 'BACKTEST_ONLY';
  market: ResearchMarket;
  symbol: string;
  candleCount: number;
  splitIndex: number;
  train: ResearchMetrics;
  holdout: ResearchMetrics;
  combined: ResearchMetrics;
  trades: ResearchTrade[];
  warnings: string[];
  generatedAt: number;
  executionAuthorized: false;
}

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const finitePositive = (n: number): boolean => Number.isFinite(n) && n > 0;

const DEFAULTS: QuantResearchConfig = {
  market: 'BINANCE_USDT_FUTURES', symbol: 'BTCUSDT', initialCapital: 10_000,
  feeBps: 5, slippageBps: 2, allocationPct: 10, maxLeverage: 1,
  maxTrades: 2_000, cooldownBars: 1, trainPct: 70, allowShorts: true,
};

function normalizeConfig(input: Partial<QuantResearchConfig>): QuantResearchConfig {
  const config = { ...DEFAULTS, ...input };
  if (!/^[A-Z0-9]{2,18}USDT$/.test(String(config.symbol).toUpperCase())) throw new Error('Only Binance USDT pairs are supported.');
  config.symbol = String(config.symbol).toUpperCase();
  if (!finitePositive(config.initialCapital)) throw new Error('initialCapital must be positive.');
  if (config.feeBps < 0 || config.feeBps > 100) throw new Error('feeBps must be between 0 and 100.');
  if (config.slippageBps < 0 || config.slippageBps > 200) throw new Error('slippageBps must be between 0 and 200.');
  if (config.allocationPct <= 0 || config.allocationPct > 100) throw new Error('allocationPct must be in (0, 100].');
  if (config.maxLeverage < 1 || config.maxLeverage > 3) throw new Error('Research leverage is capped at 3x.');
  if (!Number.isInteger(config.maxTrades) || config.maxTrades < 1 || config.maxTrades > 20_000) throw new Error('maxTrades must be between 1 and 20,000.');
  if (!Number.isInteger(config.cooldownBars) || config.cooldownBars < 0 || config.cooldownBars > 500) throw new Error('cooldownBars must be between 0 and 500.');
  if (config.trainPct < 50 || config.trainPct > 90) throw new Error('trainPct must be between 50 and 90.');
  if (config.market === 'BINANCE_SPOT' && config.allowShorts) config.allowShorts = false;
  return config;
}

function validCandles(candles: readonly LiveKlineItem[]): LiveKlineItem[] {
  return candles.filter(c => Number.isFinite(c.time) && finitePositive(c.open) && finitePositive(c.high) &&
    finitePositive(c.low) && finitePositive(c.close) && Number.isFinite(c.volume) && c.volume >= 0 &&
    c.high >= Math.max(c.open, c.close, c.low) && c.low <= Math.min(c.open, c.close, c.high));
}

function fillPrice(rawPrice: number, direction: 'BUY' | 'SELL', slippageBps: number): number {
  const slip = slippageBps / 10_000;
  return rawPrice * (direction === 'BUY' ? 1 + slip : 1 - slip);
}

function calculateMetrics(startingEquity: number, endingEquity: number, trades: ResearchTrade[], equityCurve: number[]): ResearchMetrics {
  const wins = trades.filter(t => t.netPnl > 0);
  const losses = trades.filter(t => t.netPnl < 0);
  const grossProfit = wins.reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
  let peak = startingEquity;
  let maxDrawdown = 0;
  for (const equity of equityCurve) {
    peak = Math.max(peak, equity);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - equity) / peak * 100);
  }
  const returns = trades.map(t => t.returnPct / 100);
  const mean = returns.length ? returns.reduce((s, x) => s + x, 0) / returns.length : 0;
  const variance = returns.length > 1 ? returns.reduce((s, x) => s + (x - mean) ** 2, 0) / (returns.length - 1) : 0;
  const std = Math.sqrt(variance);
  const totalFees = trades.reduce((s, t) => s + t.fees, 0);
  return {
    startingEquity, endingEquity,
    netReturnPct: startingEquity > 0 ? (endingEquity / startingEquity - 1) * 100 : 0,
    maxDrawdownPct: maxDrawdown, tradeCount: trades.length,
    winRatePct: trades.length ? wins.length / trades.length * 100 : 0,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Number.POSITIVE_INFINITY : 0,
    averageTradeReturnPct: trades.length ? trades.reduce((s, t) => s + t.returnPct, 0) / trades.length : 0,
    expectancy: trades.length ? trades.reduce((s, t) => s + t.netPnl, 0) / trades.length : 0,
    sharpeApprox: std > 0 ? mean / std * Math.sqrt(252) : 0,
    grossProfit, grossLoss, totalFees,
  };
}

/**
 * Runs a chronological train/holdout split. Strategy is restarted for each
 * segment, so holdout results do not inherit a training position or equity.
 */
export function runQuantResearchBacktest(
  rawCandles: readonly LiveKlineItem[],
  strategy: ResearchStrategy,
  overrides: Partial<QuantResearchConfig> = {},
): QuantResearchReport {
  const config = normalizeConfig(overrides);
  const candles = validCandles(rawCandles);
  if (candles.length < 300) throw new Error('At least 300 valid candles are required for train/holdout research.');
  for (let i = 1; i < candles.length; i += 1) {
    if (candles[i].time <= candles[i - 1].time) throw new Error('Candles must be strictly chronological with no duplicate timestamps.');
  }
  const splitIndex = clamp(Math.floor(candles.length * config.trainPct / 100), 150, candles.length - 100);
  const warnings: string[] = [
    'Backtest fills are approximations; OHLCV cannot reproduce queue position, partial fills or market impact.',
    'Sharpe is an approximate trade-return statistic, not an audited daily Sharpe ratio.',
    'No strategy is approved for live trading by this report.',
  ];
  if (candles.length < 1_000) warnings.push('Limited history: seek multiple market regimes and longer holdout periods before judging robustness.');

  const runSegment = (segment: LiveKlineItem[], segmentName: string) => {
    let equity = config.initialCapital;
    let peakEquity = equity;
    const equityCurve = [equity];
    const trades: ResearchTrade[] = [];
    let position: null | { direction: 'LONG' | 'SHORT'; qty: number; entry: number; entryTime: number; entryIndex: number; entryFee: number; stop: number | null; target: number | null; allocation: number } = null;
    let lastExitIndex = -Infinity;

    const closePosition = (rawExit: number, time: number, index: number, reason: ResearchTrade['exitReason']) => {
      if (!position) return;
      const exitSide = position.direction === 'LONG' ? 'SELL' : 'BUY';
      const exit = fillPrice(rawExit, exitSide, config.slippageBps);
      const gross = (exit - position.entry) * position.qty * (position.direction === 'LONG' ? 1 : -1);
      const exitFee = Math.abs(exit * position.qty) * config.feeBps / 10_000;
      const fees = position.entryFee + exitFee;
      const net = gross - fees;
      equity += net;
      const riskCapital = Math.max(1e-9, position.entry * position.qty / Math.max(1, config.maxLeverage));
      trades.push({ id: trades.length + 1, direction: position.direction, entryTime: position.entryTime, exitTime: time,
        entryPrice: position.entry, exitPrice: exit, quantity: position.qty, grossPnl: gross, fees, netPnl: net,
        returnPct: net / riskCapital * 100, exitReason: reason, barsHeld: index - position.entryIndex });
      position = null;
      lastExitIndex = index;
      equityCurve.push(equity);
      peakEquity = Math.max(peakEquity, equity);
    };

    for (let i = 1; i < segment.length; i += 1) {
      const candle = segment[i];
      // Stops/targets are evaluated before a new signal. If both are touched
      // inside one OHLC candle, assume the adverse stop happened first.
      if (position) {
        if (position.direction === 'LONG') {
          if (position.stop !== null && candle.low <= position.stop) closePosition(position.stop, candle.time, i, 'STOP_LOSS');
          else if (position.target !== null && candle.high >= position.target) closePosition(position.target, candle.time, i, 'TAKE_PROFIT');
        } else {
          if (position.stop !== null && candle.high >= position.stop) closePosition(position.stop, candle.time, i, 'STOP_LOSS');
          else if (position.target !== null && candle.low <= position.target) closePosition(position.target, candle.time, i, 'TAKE_PROFIT');
        }
      }
      if (position) {
        const signal = strategy({ index: i - 1, history: segment.slice(0, i), equity, position: position.direction });
        if (signal.direction === 'FLAT' || signal.direction !== position.direction) closePosition(candle.open, candle.time, i, 'SIGNAL');
      }
      if (!position && trades.length < config.maxTrades && i - lastExitIndex > config.cooldownBars && equity > 0) {
        const signal = strategy({ index: i - 1, history: segment.slice(0, i), equity, position: 'FLAT' });
        const direction = signal.direction;
        const permitted = direction === 'LONG' || (direction === 'SHORT' && config.market === 'BINANCE_USDT_FUTURES' && config.allowShorts);
        if (permitted) {
          const allocationPct = clamp(signal.allocationPct ?? config.allocationPct, 0.1, config.allocationPct) / 100;
          const leverage = clamp(config.maxLeverage, 1, 3);
          const budget = equity * allocationPct * leverage;
          const side = direction === 'LONG' ? 'BUY' : 'SELL';
          const entry = fillPrice(candle.open, side, config.slippageBps);
          const qty = budget / entry;
          const entryFee = budget * config.feeBps / 10_000;
          const stopPct = clamp(signal.stopPct ?? 0.01, 0.001, 0.1);
          const targetPct = clamp(signal.takeProfitPct ?? 0.02, 0.001, 0.3);
          if (finitePositive(qty) && entryFee < equity) {
            position = { direction, qty, entry, entryTime: candle.time, entryIndex: i, entryFee,
              stop: direction === 'LONG' ? entry * (1 - stopPct) : entry * (1 + stopPct),
              target: direction === 'LONG' ? entry * (1 + targetPct) : entry * (1 - targetPct), allocation: allocationPct };
          }
        }
      }
    }
    if (position) {
      const last = segment[segment.length - 1];
      closePosition(last.close, last.time, segment.length - 1, 'END_OF_DATA');
    }
    return { trades, metrics: calculateMetrics(config.initialCapital, equity, trades, equityCurve), segmentName };
  };

  const train = runSegment(candles.slice(0, splitIndex), 'TRAIN');
  const holdout = runSegment(candles.slice(splitIndex), 'HOLDOUT');
  const combined = runSegment(candles, 'COMBINED');
  return {
    ok: true, mode: 'BACKTEST_ONLY', market: config.market, symbol: config.symbol,
    candleCount: candles.length, splitIndex,
    train: train.metrics, holdout: holdout.metrics, combined: combined.metrics,
    trades: combined.trades, warnings, generatedAt: Date.now(), executionAuthorized: false,
  };
}

/** Conservative promotion screen; this is a research gate, not live approval. */
export function evaluateResearchCandidate(report: QuantResearchReport): {
  eligibleForFurtherDemoValidation: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  const h = report.holdout;
  if (h.tradeCount < 30) reasons.push('Holdout has fewer than 30 trades.');
  if (h.netReturnPct <= 0) reasons.push('Holdout net return is not positive after costs.');
  if (h.profitFactor < 1.15) reasons.push('Holdout profit factor is below 1.15.');
  if (h.maxDrawdownPct > 15) reasons.push('Holdout maximum drawdown exceeds 15%.');
  if (h.winRatePct <= 0) reasons.push('No winning holdout trades.');
  if (report.candleCount < 1_000) reasons.push('Insufficient history for a robust regime assessment.');
  return { eligibleForFurtherDemoValidation: reasons.length === 0, reasons };
}
