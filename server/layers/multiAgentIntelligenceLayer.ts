/**
 * TradeSphere Multi-Agent Intelligence Core (Binance-only)
 *
 * This layer produces research consensus only. It NEVER places orders, changes
 * risk policy, or promotes a strategy to live trading. Execution must continue
 * through the independent confirmation/risk/executor pipeline.
 */
import type { LiveKlineItem, LiveOrderBookSnapshot } from './marketDataLayer.ts';
import {
  computeAdx,
  computeAtr,
  computeBollingerBands,
  computeEmaSeries,
  computeMacd,
  computeObvSlopePct,
  computeRsi,
} from './quantIndicatorsLayer.ts';

export type AgentDirection = 'LONG' | 'SHORT' | 'NEUTRAL';
export type AgentName = 'QUANT' | 'TREND' | 'MOMENTUM' | 'LIQUIDITY' | 'REGIME' | 'RISK';

export interface AgentVerdict {
  agent: AgentName;
  direction: AgentDirection;
  score: number; // 0..100, confidence in this agent's own assessment
  weight: number;
  rationale: string[];
  warnings: string[];
}

export interface BinanceIntelligenceInput {
  symbol: string;
  market: 'BINANCE_FUTURES' | 'BINANCE_SPOT';
  timeframe: string;
  klines: LiveKlineItem[];
  orderBook?: LiveOrderBookSnapshot | null;
  maxSpreadBps?: number;
  minRiskReward?: number;
  proposedRiskReward?: number;
  dataAgeMs?: number;
  maxDataAgeMs?: number;
  fundingRatePct?: number | null;
}

export interface BinanceIntelligenceReport {
  ok: true;
  symbol: string;
  market: BinanceIntelligenceInput['market'];
  timeframe: string;
  verdict: 'LONG_BIAS' | 'SHORT_BIAS' | 'NO_TRADE';
  consensusScore: number;
  agreementPct: number;
  riskState: 'CLEAR' | 'CAUTION' | 'BLOCKED';
  agents: AgentVerdict[];
  metrics: {
    lastPrice: number;
    ema20: number;
    ema50: number;
    ema200: number;
    rsi14: number;
    macdHistogram: number;
    adx14: number;
    atrPct: number;
    bollingerWidthPct: number;
    obvSlopePct: number;
    spreadBps: number | null;
    bookImbalancePct: number | null;
  };
  hardBlocks: string[];
  generatedAt: number;
  executionAuthorized: false;
}

const clamp = (n: number, lo = 0, hi = 100): number => Math.max(lo, Math.min(hi, n));
const average = (values: number[]): number => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;

function orderBookMetrics(book?: LiveOrderBookSnapshot | null): { spreadBps: number | null; imbalancePct: number | null } {
  if (!book || !book.bids?.length || !book.asks?.length) return { spreadBps: null, imbalancePct: null };
  const bid = book.bids[0].price;
  const ask = book.asks[0].price;
  if (!(bid > 0 && ask > bid)) return { spreadBps: null, imbalancePct: null };
  const bidDepth = book.bids.slice(0, 10).reduce((s, x) => s + x.price * x.qty, 0);
  const askDepth = book.asks.slice(0, 10).reduce((s, x) => s + x.price * x.qty, 0);
  const total = bidDepth + askDepth;
  return {
    spreadBps: ((ask - bid) / ((ask + bid) / 2)) * 10_000,
    imbalancePct: total > 0 ? ((bidDepth - askDepth) / total) * 100 : 0,
  };
}

function agent(agent: AgentName, direction: AgentDirection, score: number, weight: number, rationale: string[], warnings: string[] = []): AgentVerdict {
  return { agent, direction, score: clamp(score), weight, rationale, warnings };
}

/** Deterministic specialist agents; all use only the supplied Binance observations. */
export function runBinanceIntelligence(input: BinanceIntelligenceInput): BinanceIntelligenceReport {
  const symbol = String(input.symbol || '').trim().toUpperCase();
  const klines = Array.isArray(input.klines) ? input.klines.filter(k =>
    Number.isFinite(k.open) && Number.isFinite(k.high) && Number.isFinite(k.low) &&
    Number.isFinite(k.close) && Number.isFinite(k.volume) && k.close > 0 && k.high >= k.low
  ) : [];
  const hardBlocks: string[] = [];
  if (!/^[A-Z0-9]{4,18}USDT$/.test(symbol)) hardBlocks.push('Symbol is not an allowlisted-format Binance USDT pair.');
  if (klines.length < 200) hardBlocks.push('At least 200 valid candles are required for the full multi-agent trend assessment.');
  if (input.dataAgeMs !== undefined && input.dataAgeMs > (input.maxDataAgeMs ?? 15_000)) hardBlocks.push('Market data is stale.');
  if (input.proposedRiskReward !== undefined && input.proposedRiskReward < (input.minRiskReward ?? 1.5)) hardBlocks.push('Proposed reward-to-risk is below the configured minimum.');

  const closes = klines.map(k => k.close);
  const last = closes.at(-1) ?? 0;
  const ema20Series = computeEmaSeries(closes, 20);
  const ema50Series = computeEmaSeries(closes, 50);
  const ema200Series = computeEmaSeries(closes, 200);
  const ema20 = ema20Series.at(-1) ?? 0;
  const ema50 = ema50Series.at(-1) ?? 0;
  const ema200 = ema200Series.at(-1) ?? 0;
  const rsi = computeRsi(closes, 14);
  const macd = computeMacd(closes);
  const adx = computeAdx(klines, 14);
  const atr = computeAtr(klines, 14);
  const bb = computeBollingerBands(closes, 20, 2);
  const obvSlope = computeObvSlopePct(klines, 16);
  const book = orderBookMetrics(input.orderBook);
  const atrPct = last > 0 ? atr / last * 100 : 0;

  // Quant agent: multi-indicator directional evidence, not a standalone trade signal.
  const quantBull = [rsi > 52, macd.hist > 0, last > ema20, obvSlope > 0].filter(Boolean).length;
  const quantBear = [rsi < 48, macd.hist < 0, last < ema20, obvSlope < 0].filter(Boolean).length;
  const quantDir: AgentDirection = quantBull >= 3 ? 'LONG' : quantBear >= 3 ? 'SHORT' : 'NEUTRAL';
  const quant = agent('QUANT', quantDir, Math.max(quantBull, quantBear) * 18 + 28, 1.25,
    [`${quantBull}/4 bullish and ${quantBear}/4 bearish quantitative checks align.`],
    rsi >= 70 || rsi <= 30 ? ['RSI is in an extreme zone; avoid chasing without confirmation.'] : []);

  // Trend agent: long-term structure is deliberately weighted heavily.
  const trendBull = last > ema20 && ema20 > ema50 && ema50 > ema200;
  const trendBear = last < ema20 && ema20 < ema50 && ema50 < ema200;
  const trendDir: AgentDirection = trendBull ? 'LONG' : trendBear ? 'SHORT' : 'NEUTRAL';
  const trend = agent('TREND', trendDir, trendBull || trendBear ? clamp(55 + adx.adx * 0.8) : 35, 1.4,
    [trendBull ? 'Price and EMA20/50/200 form bullish alignment.' : trendBear ? 'Price and EMA20/50/200 form bearish alignment.' : 'EMA structure is mixed or transitional.'],
    adx.adx < 18 ? ['ADX indicates weak trend strength.'] : []);

  // Momentum agent: RSI and MACD must agree; overbought/oversold alone is not a signal.
  const momBull = rsi > 52 && macd.hist > 0 && macd.hist >= macd.prevHist;
  const momBear = rsi < 48 && macd.hist < 0 && macd.hist <= macd.prevHist;
  const momentum = agent('MOMENTUM', momBull ? 'LONG' : momBear ? 'SHORT' : 'NEUTRAL', momBull || momBear ? 72 : 38, 1.0,
    [momBull ? 'RSI and strengthening MACD histogram support bullish momentum.' : momBear ? 'RSI and weakening MACD histogram support bearish momentum.' : 'Momentum confirmation is incomplete.']);

  // Liquidity agent: book imbalance and spread only count when fresh book data exists.
  const maxSpread = input.maxSpreadBps ?? 12;
  const liquidityWarnings: string[] = [];
  if (book.spreadBps === null) liquidityWarnings.push('Order-book snapshot unavailable; liquidity confirmation is missing.');
  else if (book.spreadBps > maxSpread) liquidityWarnings.push(`Spread ${book.spreadBps.toFixed(1)} bps exceeds ${maxSpread} bps limit.`);
  const liquidityDir: AgentDirection = book.imbalancePct !== null && book.imbalancePct > 12 ? 'LONG' : book.imbalancePct !== null && book.imbalancePct < -12 ? 'SHORT' : 'NEUTRAL';
  const liquidity = agent('LIQUIDITY', liquidityDir, book.spreadBps === null ? 35 : book.spreadBps <= maxSpread ? 68 : 20, 0.85,
    [book.imbalancePct === null ? 'No order-book imbalance evidence.' : `Top-10 depth imbalance is ${book.imbalancePct.toFixed(1)}%.`], liquidityWarnings);

  // Regime agent: high volatility and low trend strength favour caution/no-trade.
  const volatile = atrPct > 3.5 || bb.widthPct > 12;
  const choppy = adx.adx < 16;
  const regime = agent('REGIME', 'NEUTRAL', volatile || choppy ? 30 : 65, 0.9,
    [volatile ? 'Volatility is elevated.' : 'Volatility is within the engine caution threshold.', choppy ? 'Trend strength is weak; range/chop risk is elevated.' : 'Trend strength is not classified as weak.'],
    [...(volatile ? ['Elevated volatility: reduce risk or wait.'] : []), ...(choppy ? ['Choppy regime: directional setups need stronger confirmation.'] : [])]);

  // Independent risk agent: hard blocks cannot be outvoted by strategy agents.
  if (book.spreadBps !== null && book.spreadBps > maxSpread * 2) hardBlocks.push('Order-book spread is more than twice the configured maximum.');
  if (atrPct > 6) hardBlocks.push('ATR volatility exceeds the hard safety threshold.');
  if (!Number.isFinite(last) || last <= 0) hardBlocks.push('Invalid last price.');
  const riskWarnings = [...hardBlocks];
  if (volatile) riskWarnings.push('Volatility regime requires reduced exposure or no trade.');
  if (choppy) riskWarnings.push('Weak trend regime increases false-breakout risk.');
  const risk = agent('RISK', hardBlocks.length ? 'NEUTRAL' : 'NEUTRAL', hardBlocks.length ? 0 : volatile || choppy ? 45 : 80, 1.6,
    [hardBlocks.length ? 'Risk gate has blocked this assessment.' : 'No hard safety block was triggered by the supplied observations.'], riskWarnings);

  const agents = [quant, trend, momentum, liquidity, regime, risk];
  const directional = agents.filter(a => a.agent !== 'RISK' && a.direction !== 'NEUTRAL');
  const longWeight = directional.filter(a => a.direction === 'LONG').reduce((s, a) => s + a.weight * a.score, 0);
  const shortWeight = directional.filter(a => a.direction === 'SHORT').reduce((s, a) => s + a.weight * a.score, 0);
  const totalWeight = directional.reduce((s, a) => s + a.weight * a.score, 0);
  const winning = longWeight > shortWeight ? 'LONG' : shortWeight > longWeight ? 'SHORT' : 'NEUTRAL';
  const agreementPct = totalWeight > 0 ? clamp(Math.max(longWeight, shortWeight) / totalWeight * 100) : 0;
  const consensusScore = clamp(average(agents.filter(a => a.agent !== 'RISK').map(a => a.score)) * (agreementPct / 100));
  const riskBlocked = hardBlocks.length > 0;
  const riskCaution = volatile || choppy || liquidityWarnings.length > 0;
  const enoughAgents = directional.length >= 2;
  const verdict = riskBlocked || !enoughAgents || winning === 'NEUTRAL' || agreementPct < 65 || consensusScore < 55
    ? 'NO_TRADE' : winning === 'LONG' ? 'LONG_BIAS' : 'SHORT_BIAS';

  return {
    ok: true, symbol, market: input.market, timeframe: input.timeframe,
    verdict, consensusScore: Math.round(consensusScore), agreementPct: Math.round(agreementPct),
    riskState: riskBlocked ? 'BLOCKED' : riskCaution ? 'CAUTION' : 'CLEAR',
    agents,
    metrics: { lastPrice: last, ema20, ema50, ema200, rsi14: rsi, macdHistogram: macd.hist, adx14: adx.adx,
      atrPct, bollingerWidthPct: bb.widthPct, obvSlopePct: obvSlope,
      spreadBps: book.spreadBps, bookImbalancePct: book.imbalancePct },
    hardBlocks, generatedAt: Date.now(), executionAuthorized: false,
  };
}
