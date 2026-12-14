import {
  AISignal,
  Candle,
  CryptoPair,
  ModuleId,
  P2PAd,
  StockAsset,
} from '../types/trading';
import {
  analyzeCandles,
  computeATR,
  computeBollinger,
  computeEMA,
  computeMACDSeries,
  computeRSI,
  computeTrendAndSupportResistance,
} from './indicators';
import {
  DetectedChartPattern,
  PatternBias,
  PatternCategory,
  detectChartPatterns,
} from './proEngines';
import {
  computeFundamentalScore,
  equityFxToUsd,
  formatEquityPrice,
  getFundamentalProfile,
  isNseAsset,
} from './equityFundamentals';
import {
  buildContractSpec,
  classifyOiPriceRegime,
  isCoinMSupported,
} from './futuresContracts';
import { formatPrice } from './format';

export type AssetUniverseKind = 'CRYPTO' | 'US_STOCK' | 'ETF' | 'NSE';

export type TrendRegimeLabel =
  | 'Strong Uptrend'
  | 'Moderate Uptrend'
  | 'Bullish Reversal'
  | 'Sideways Range'
  | 'Moderate Downtrend'
  | 'Strong Downtrend';

export type VolatilityStateLabel =
  | 'Squeeze'
  | 'Calm'
  | 'Normal'
  | 'Elevated'
  | 'Expansion'
  | 'Spike Alert';

export type ExtendedPatternCategory = PatternCategory | 'GEOMETRY';

export interface EnrichedChartPattern extends Omit<DetectedChartPattern, 'category'> {
  category: ExtendedPatternCategory;
  universe: AssetUniverseKind;
  currency: 'USD' | 'KES';
  grade: 'A+' | 'A' | 'B+' | 'B' | 'C';
  status: 'Breakout Live' | 'Retest Zone' | 'Forming';
  trendRegime: TrendRegimeLabel;
  volatilityState: VolatilityStateLabel;
  whyInteresting: string;
}

export interface TimeframeReading {
  tf: '5m' | '15m' | '1H' | '4H' | '1D';
  bias: 'BULL' | 'BEAR' | 'NEUTRAL';
  verdict: string;
  rsi: number;
  emaTrend: 'Bullish' | 'Bearish' | 'Neutral';
  macdHist: number;
  bbPosition: string;
}

export interface TrendClassificationRow {
  symbol: string;
  name: string;
  universe: AssetUniverseKind;
  currency: 'USD' | 'KES';
  decimals: number;
  price: number;
  change24hPct: number;
  regime: TrendRegimeLabel;
  directionScore: number; // -100 to +100
  strengthScore: number; // 0 to 100 (ADX-style magnitude)
  structure: string;
  maAlignment: string;
  slopePct: number;
  rsi: number;
  mtf: TimeframeReading[];
  bullTfCount: number;
  bearTfCount: number;
  jumpModule: ModuleId;
  summary: string;
}

export interface VolatilityDetectionRow {
  symbol: string;
  name: string;
  universe: AssetUniverseKind;
  currency: 'USD' | 'KES';
  decimals: number;
  price: number;
  change24hPct: number;
  atr: number;
  atrPct: number;
  annualizedVolPct: number;
  bbWidthPct: number;
  bbWidthPercentile: number; // 0-100 (low = tight squeeze!)
  bbPercentB: number;
  volumeRatio: number;
  state: VolatilityStateLabel;
  squeezeScore: number; // 0-100 (higher = tighter coil ready to expand)
  expectedBarMove: number;
  expectedSessionMove: number;
  breakoutBias: 'UP' | 'DOWN' | 'NEUTRAL';
  jumpModule: ModuleId;
  note: string;
}

export interface MultiAnalysisPillar {
  key: string;
  label: string;
  score: number; // 0-100
  status: 'Strong' | 'Constructive' | 'Mixed' | 'Weak';
  detail: string;
}

export interface SetupExplanation {
  contextTag: string;
  headline: string;
  whyInteresting: string;
  confluenceChecks: Array<{ label: string; impact: 'positive' | 'caution'; detail: string }>;
  invalidationRule: string;
  executionPlan: string;
  tp1: number;
  tp2: number;
  watchOuts: string[];
}

export interface MultiAnalysisReport {
  symbol: string;
  name: string;
  universe: AssetUniverseKind;
  currency: 'USD' | 'KES';
  decimals: number;
  price: number;
  change24hPct: number;
  candles: Candle[];
  totalScore: number; // 0-100
  grade: 'A+' | 'A' | 'B+' | 'B' | 'C+' | 'C' | 'D';
  direction: 'LONG' | 'SHORT' | 'BUY' | 'NEUTRAL';
  verdict: 'Strong Buy' | 'Buy' | 'Neutral' | 'Sell' | 'Strong Sell';
  pillars: MultiAnalysisPillar[];
  trend: TrendClassificationRow;
  volatility: VolatilityDetectionRow;
  patterns: EnrichedChartPattern[];
  nearestSupport: number | null;
  nearestResistance: number | null;
  suggestedEntry: number;
  suggestedTp: number;
  suggestedSl: number;
  impliedRR: number;
  rsi: number;
  macdHist: number;
  ema9: number;
  ema21: number;
  sma20: number;
  sma50: number;
  // Market-specific context
  cryptoMeta?: {
    fundingRatePct: number;
    annualizedFundingPct: number;
    openInterestUsd: number;
    oiChange24hPct: number;
    oiRegime: string;
    coinMSupported: boolean;
    coinMFundingPct?: number;
  };
  equityMeta?: {
    exchange: string;
    sector: string;
    fundamentalScore: number;
    fundamentalGrade: string;
    peOrErLabel: string;
    peOrErValue: string;
    dividendYieldPct: number;
    analystRating: string;
    analystTarget: number;
    upsidePct: number;
  };
  explanation: SetupExplanation;
  jumpModule: ModuleId;
}

export interface UnifiedOpportunity {
  id: string;
  symbol: string;
  name: string;
  market: 'FUTURES' | 'SPOT' | 'US_STOCK' | 'ETF' | 'NSE' | 'P2P';
  currency: 'USD' | 'KES';
  decimals: number;
  direction: 'LONG' | 'SHORT' | 'BUY' | 'ARBITRAGE';
  pattern: string;
  source: 'Signal' | 'Pattern' | 'Squeeze' | 'P2P Spread';
  timeframe: string;
  conviction: number; // 0-100
  grade: 'A+' | 'A' | 'B+' | 'B' | 'C';
  price: number;
  entryPrice: number;
  targetPrice: number;
  stopLoss: number;
  riskReward: number;
  suggestedLeverage?: number;
  rsi: number;
  atrPct: number;
  bbWidthPct: number;
  volumeRatio: number;
  trendRegime: TrendRegimeLabel;
  volatilityState: VolatilityStateLabel;
  emaTrend: 'Bullish' | 'Bearish' | 'Neutral';
  extraContext: string;
  rationale: string[];
  explanation: SetupExplanation;
  jumpModule: ModuleId;
}

export function formatAssetPrice(
  price: number,
  currency: 'USD' | 'KES',
  decimals = 2
): string {
  const safe = Number.isFinite(price) ? price : 0;
  if (currency === 'KES') {
    return `KSh ${safe.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`;
  }
  return `$${formatPrice(safe, decimals)}`;
}

export function scoreToGrade(score: number): 'A+' | 'A' | 'B+' | 'B' | 'C+' | 'C' | 'D' {
  if (score >= 86) return 'A+';
  if (score >= 78) return 'A';
  if (score >= 70) return 'B+';
  if (score >= 62) return 'B';
  if (score >= 54) return 'C+';
  if (score >= 45) return 'C';
  return 'D';
}

function patternGrade(conf: number): 'A+' | 'A' | 'B+' | 'B' | 'C' {
  if (conf >= 86) return 'A+';
  if (conf >= 78) return 'A';
  if (conf >= 71) return 'B+';
  if (conf >= 64) return 'B';
  return 'C';
}

function getStockUniverse(s: StockAsset): 'US_STOCK' | 'ETF' | 'NSE' {
  if (isNseAsset(s)) return 'NSE';
  if (s.assetType === 'ETF') return 'ETF';
  return 'US_STOCK';
}

function buildMtfReadings(candles: Candle[]): TimeframeReading[] {
  const specs: Array<{ tf: TimeframeReading['tf']; lookback: number; stride: number }> = [
    { tf: '5m', lookback: 20, stride: 1 },
    { tf: '15m', lookback: 34, stride: 1 },
    { tf: '1H', lookback: 48, stride: 2 },
    { tf: '4H', lookback: 60, stride: 3 },
    { tf: '1D', lookback: 64, stride: 4 },
  ];
  return specs.map(({ tf, lookback, stride }) => {
    const slice = candles.slice(-lookback);
    const sampled = slice.filter((_, i) => i % stride === 0 || i === slice.length - 1);
    const t = analyzeCandles(sampled.length >= 6 ? sampled : slice);
    const bias: TimeframeReading['bias'] =
      t.score >= 0.8 ? 'BULL' : t.score <= -0.8 ? 'BEAR' : 'NEUTRAL';
    return {
      tf,
      bias,
      verdict: t.verdict,
      rsi: Number(t.rsi.toFixed(1)),
      emaTrend: t.emaTrend,
      macdHist: t.macdHist,
      bbPosition: t.bbPosition,
    };
  });
}

function linearSlopePct(values: number[]): number {
  const n = values.length;
  if (n < 3) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumX2 = 0;
  for (let i = 0; i < n; i++) {
    const y = Number.isFinite(values[i]) ? values[i] : values[0] || 1;
    sumX += i;
    sumY += y;
    sumXY += i * y;
    sumX2 += i * i;
  }
  const denom = n * sumX2 - sumX * sumX;
  if (Math.abs(denom) < 1e-9) return 0;
  const slopePerBar = (n * sumXY - sumX * sumY) / denom;
  const avgY = sumY / n;
  if (avgY <= 0) return 0;
  return ((slopePerBar * n) / avgY) * 100;
}

export function classifyAssetTrend(params: {
  symbol: string;
  name: string;
  universe: AssetUniverseKind;
  currency: 'USD' | 'KES';
  decimals: number;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  candles: Candle[];
}): TrendClassificationRow {
  const { symbol, name, universe, currency, decimals, price, open24h, high24h, low24h, candles } =
    params;
  const safeOpen = open24h > 0 ? open24h : price || 1;
  const change24hPct = ((price - safeOpen) / safeOpen) * 100;
  const tech = analyzeCandles(candles);
  const tsr = computeTrendAndSupportResistance(candles, price, high24h, low24h);
  const mtf = buildMtfReadings(candles);
  const bullTfCount = mtf.filter((m) => m.bias === 'BULL').length;
  const bearTfCount = mtf.filter((m) => m.bias === 'BEAR').length;

  const recentCloses = candles.slice(-20).map((c) => c.close);
  const slopePct = Number(linearSlopePct(recentCloses).toFixed(2));
  const emaSpreadPct =
    tsr.ema21 > 0 ? ((tsr.ema9 - tsr.ema21) / tsr.ema21) * 100 : 0;

  const rawDir =
    (bullTfCount - bearTfCount) * 13 +
    slopePct * 6.5 +
    emaSpreadPct * 16 +
    (tech.macdHist >= 0 ? 8 : -8) +
    (tech.rsi - 50) * 0.55;
  const directionScore = Math.max(-100, Math.min(100, Math.round(rawDir)));
  const strengthScore = Math.max(
    12,
    Math.min(
      98,
      Math.round(
        tsr.strengthScore * 0.55 + Math.abs(directionScore) * 0.45
      )
    )
  );

  let regime: TrendRegimeLabel = 'Sideways Range';
  if (directionScore >= 46 && bullTfCount >= 4) {
    regime = 'Strong Uptrend';
  } else if (directionScore >= 20) {
    regime =
      change24hPct < -0.6 && tech.rsi < 46 && tech.macdHist > 0
        ? 'Bullish Reversal'
        : 'Moderate Uptrend';
  } else if (directionScore <= -46 && bearTfCount >= 4) {
    regime = 'Strong Downtrend';
  } else if (directionScore <= -20) {
    regime = 'Moderate Downtrend';
  } else if (tech.rsi <= 38 && tech.macdHist > 0 && slopePct > -0.5) {
    regime = 'Bullish Reversal';
  } else {
    regime = 'Sideways Range';
  }

  const summary =
    regime === 'Strong Uptrend'
      ? `${bullTfCount}/5 timeframes aligned bullish with ${tsr.maAlignment.toLowerCase()} moving averages and +${Math.abs(slopePct).toFixed(1)}% slope.`
      : regime === 'Moderate Uptrend'
        ? `Constructive upside bias (${tsr.structure}) holding near moving-average support.`
        : regime === 'Bullish Reversal'
          ? `Early momentum shift off depressed RSI (${tech.rsi.toFixed(0)}) with improving MACD impulse.`
          : regime === 'Strong Downtrend'
            ? `${bearTfCount}/5 timeframes aligned bearish with sustained downside pressure (${slopePct.toFixed(1)}% slope).`
            : regime === 'Moderate Downtrend'
              ? `Soft structure (${tsr.structure}) trading beneath short-term trend resistance.`
              : `Balanced two-way rotation between support and resistance (${bullTfCount}B / ${bearTfCount}S).`;

  return {
    symbol,
    name,
    universe,
    currency,
    decimals,
    price,
    change24hPct: Number(change24hPct.toFixed(2)),
    regime,
    directionScore,
    strengthScore,
    structure: tsr.structure,
    maAlignment: tsr.maAlignment,
    slopePct,
    rsi: Number(tech.rsi.toFixed(1)),
    mtf,
    bullTfCount,
    bearTfCount,
    jumpModule: universe === 'CRYPTO' ? 'futures' : 'stocks',
    summary,
  };
}

export function detectAssetVolatility(params: {
  symbol: string;
  name: string;
  universe: AssetUniverseKind;
  currency: 'USD' | 'KES';
  decimals: number;
  price: number;
  open24h: number;
  candles: Candle[];
}): VolatilityDetectionRow {
  const { symbol, name, universe, currency, decimals, price, open24h, candles } = params;
  const safePrice = price > 0 ? price : 1;
  const safeOpen = open24h > 0 ? open24h : safePrice;
  const change24hPct = ((safePrice - safeOpen) / safeOpen) * 100;

  const closes = candles.map((c) => c.close);
  const atr = computeATR(candles, 14);
  const atrPct = (atr / safePrice) * 100;

  // Realized return standard deviation (scaled to annualized volatility estimate)
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1];
    if (prev > 0) returns.push(Math.log(closes[i] / prev));
  }
  const meanRet =
    returns.length > 0 ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const variance =
    returns.length > 1
      ? returns.reduce((acc, r) => acc + (r - meanRet) ** 2, 0) / (returns.length - 1)
      : 0;
  const barStd = Math.sqrt(Math.max(0, variance));
  // 15m/1H proxy annualization factor tailored per market type
  const periodsPerYear = universe === 'CRYPTO' ? 365 * 24 : 252 * 6.5;
  const annualizedVolPct = Math.min(260, barStd * Math.sqrt(periodsPerYear) * 100);

  const bb = computeBollinger(closes, 20, 2);
  const widths: number[] = [];
  for (let i = 0; i < bb.middle.length; i++) {
    const m = bb.middle[i];
    if (m > 0) widths.push(((bb.upper[i] - bb.lower[i]) / m) * 100);
  }
  const currentWidth = widths[widths.length - 1] ?? 1.5;
  const recentWidths = widths.slice(-36);
  const belowCount = recentWidths.filter((w) => w <= currentWidth).length;
  const bbWidthPercentile =
    recentWidths.length > 0 ? Math.round((belowCount / recentWidths.length) * 100) : 50;

  const lastU = bb.upper[bb.upper.length - 1] ?? safePrice * 1.01;
  const lastL = bb.lower[bb.lower.length - 1] ?? safePrice * 0.99;
  const lastM = bb.middle[bb.middle.length - 1] ?? safePrice;
  const bbSpan = Math.max(1e-9, lastU - lastL);
  const bbPercentB = ((safePrice - lastL) / bbSpan) * 100;

  const vols = candles.slice(-20).map((c) => c.volume);
  const lastVol = vols[vols.length - 1] ?? 1;
  const avgVol =
    vols.length > 1
      ? vols.slice(0, -1).reduce((a, b) => a + b, 0) / (vols.length - 1)
      : lastVol;
  const volumeRatio = avgVol > 0 ? lastVol / avgVol : 1;

  // Thresholds scale naturally between Crypto vs Equities/ETFs/NSE
  const isCrypto = universe === 'CRYPTO';
  const squeezeWidthCut = isCrypto ? 1.8 : 1.15;
  const highAtrCut = isCrypto ? 1.45 : 0.95;

  let state: VolatilityStateLabel = 'Normal';
  if (volumeRatio >= 1.95 && atrPct >= highAtrCut * 0.85) {
    state = 'Spike Alert';
  } else if (bbWidthPercentile <= 22 || currentWidth < squeezeWidthCut) {
    state = 'Squeeze';
  } else if (bbWidthPercentile >= 84 || atrPct >= highAtrCut) {
    state = 'Expansion';
  } else if (bbWidthPercentile >= 65) {
    state = 'Elevated';
  } else if (bbWidthPercentile <= 36) {
    state = 'Calm';
  }

  const squeezeScore = Math.max(
    5,
    Math.min(
      99,
      Math.round((100 - bbWidthPercentile) * 0.65 + (currentWidth < squeezeWidthCut ? 28 : 8))
    )
  );

  const breakoutBias: VolatilityDetectionRow['breakoutBias'] =
    safePrice > lastM * 1.0005 ? 'UP' : safePrice < lastM * 0.9995 ? 'DOWN' : 'NEUTRAL';

  const expectedBarMove = Number(atr.toFixed(decimals));
  const expectedSessionMove = Number((atr * 2.8).toFixed(decimals));

  const note =
    state === 'Squeeze'
      ? `Bollinger band width sits in the ${bbWidthPercentile}th percentile (${currentWidth.toFixed(2)}%) — energy coiled for expansion.`
      : state === 'Spike Alert'
        ? `Volume surged ${volumeRatio.toFixed(1)}x above 20-bar average with elevated ATR (${atrPct.toFixed(2)}%).`
        : state === 'Expansion'
          ? `Active range expansion (${currentWidth.toFixed(2)}% BB width). Widen stops to avoid wick noise.`
          : state === 'Elevated'
            ? `Above-average movement; ATR suggests ±${atrPct.toFixed(2)}% per bar swing.`
            : state === 'Calm'
              ? `Quiet tape with tight intraday variance — watch for range-boundary triggers.`
              : `Healthy, tradable volatility inside historical norms.`;

  return {
    symbol,
    name,
    universe,
    currency,
    decimals,
    price: safePrice,
    change24hPct: Number(change24hPct.toFixed(2)),
    atr,
    atrPct: Number(atrPct.toFixed(2)),
    annualizedVolPct: Number(annualizedVolPct.toFixed(1)),
    bbWidthPct: Number(currentWidth.toFixed(2)),
    bbWidthPercentile,
    bbPercentB: Number(bbPercentB.toFixed(1)),
    volumeRatio: Number(volumeRatio.toFixed(2)),
    state,
    squeezeScore,
    expectedBarMove,
    expectedSessionMove,
    breakoutBias,
    jumpModule: universe === 'CRYPTO' ? 'futures' : 'stocks',
    note,
  };
}

export function classifyAllTrends(
  cryptos: CryptoPair[],
  stocks: StockAsset[]
): TrendClassificationRow[] {
  const rows: TrendClassificationRow[] = [
    ...cryptos.map((c) =>
      classifyAssetTrend({
        symbol: c.symbol,
        name: c.name,
        universe: 'CRYPTO',
        currency: 'USD',
        decimals: c.decimals,
        price: c.price,
        open24h: c.open24h,
        high24h: c.high24h,
        low24h: c.low24h,
        candles: c.candles,
      })
    ),
    ...stocks.map((s) =>
      classifyAssetTrend({
        symbol: s.symbol,
        name: s.name,
        universe: getStockUniverse(s),
        currency: isNseAsset(s) ? 'KES' : 'USD',
        decimals: 2,
        price: s.price,
        open24h: s.open24h,
        high24h: s.high24h,
        low24h: s.low24h,
        candles: s.candles,
      })
    ),
  ];
  return rows.sort((a, b) => b.strengthScore - a.strengthScore);
}

export function detectAllVolatility(
  cryptos: CryptoPair[],
  stocks: StockAsset[]
): VolatilityDetectionRow[] {
  const rows: VolatilityDetectionRow[] = [
    ...cryptos.map((c) =>
      detectAssetVolatility({
        symbol: c.symbol,
        name: c.name,
        universe: 'CRYPTO',
        currency: 'USD',
        decimals: c.decimals,
        price: c.price,
        open24h: c.open24h,
        candles: c.candles,
      })
    ),
    ...stocks.map((s) =>
      detectAssetVolatility({
        symbol: s.symbol,
        name: s.name,
        universe: getStockUniverse(s),
        currency: isNseAsset(s) ? 'KES' : 'USD',
        decimals: 2,
        price: s.price,
        open24h: s.open24h,
        candles: s.candles,
      })
    ),
  ];
  return rows;
}

/**
 * Adds classic geometric chart pattern detection (Triangles, Wedges, Head & Shoulders)
 * on top of `detectChartPatterns` for richer Auto Chart Pattern Recognition.
 */
function detectGeometricPatternsForAsset(params: {
  symbol: string;
  name: string;
  market: 'CRYPTO' | 'STOCK';
  universe: AssetUniverseKind;
  currency: 'USD' | 'KES';
  price: number;
  decimals: number;
  candles: Candle[];
  trendRegime: TrendRegimeLabel;
  volatilityState: VolatilityStateLabel;
  nowMs: number;
}): EnrichedChartPattern[] {
  const {
    symbol,
    name,
    market,
    universe,
    currency,
    price,
    decimals,
    candles,
    trendRegime,
    volatilityState,
    nowMs,
  } = params;
  if (candles.length < 24 || price <= 0) return [];
  const win = candles.slice(-24);
  const highs = win.map((c) => c.high);
  const lows = win.map((c) => c.low);
  const closes = win.map((c) => c.close);
  const highSlope = linearSlopePct(highs);
  const lowSlope = linearSlopePct(lows);
  const atr = Math.max(price * 0.004, computeATR(candles, 14));
  const rsi = computeRSI(candles.map((c) => c.close), 14);
  const vols = win.map((c) => c.volume);
  const avgVol = vols.slice(0, -1).reduce((a, b) => a + b, 0) / Math.max(1, vols.length - 1);
  const volumeRatio = avgVol > 0 ? Number((vols[vols.length - 1] / avgVol).toFixed(2)) : 1;
  const sparkline = closes.slice(-20);

  const out: EnrichedChartPattern[] = [];
  const addGeo = (
    key: string,
    pattern: string,
    bias: PatternBias,
    conf: number,
    slDist: number,
    tpDist: number,
    status: EnrichedChartPattern['status'],
    reason: string,
    whyInteresting: string
  ) => {
    const safeConf = Math.max(58, Math.min(94, Math.round(conf)));
    const entry = Number(price.toFixed(decimals));
    const stopLoss =
      bias === 'BEARISH'
        ? Number((entry + slDist).toFixed(decimals))
        : Number(Math.max(entry * 0.1, entry - slDist).toFixed(decimals));
    const target =
      bias === 'BEARISH'
        ? Number(Math.max(entry * 0.1, entry - tpDist).toFixed(decimals))
        : Number((entry + tpDist).toFixed(decimals));
    const rr = Math.abs(entry - stopLoss) > 0 ? Math.abs(target - entry) / Math.abs(entry - stopLoss) : 2.0;

    out.push({
      id: `${symbol}-geo-${key}`,
      symbol,
      name,
      market,
      universe,
      currency,
      pattern,
      category: 'GEOMETRY',
      bias,
      confidence: safeConf,
      grade: patternGrade(safeConf),
      status,
      price,
      entry,
      target,
      stopLoss,
      riskReward: Number(rr.toFixed(2)),
      decimals,
      rsi: Number(rsi.toFixed(1)),
      volumeRatio,
      detectedAt: nowMs,
      timeframe: '1H',
      reason,
      whyInteresting,
      sparkline,
      trendRegime,
      volatilityState,
    });
  };

  // Ascending Triangle: flat ceiling + rising floor
  if (Math.abs(highSlope) < 0.45 && lowSlope > 0.65) {
    const ceiling = Math.max(...highs.slice(-16));
    const nearBreak = price >= ceiling * 0.992;
    addGeo(
      'asc-triangle',
      'Ascending Triangle',
      'BULLISH',
      74 + (nearBreak ? 8 : 0) + (volumeRatio > 1.15 ? 5 : 0),
      atr * 1.35,
      atr * 3.1,
      nearBreak ? 'Breakout Live' : 'Forming',
      `Higher lows (+${lowSlope.toFixed(1)}% slope) pressing into flat resistance near ${formatAssetPrice(ceiling, currency, decimals)}.`,
      `Buyers are stepping in at progressively higher dips while supply stays capped near ${formatAssetPrice(ceiling, currency, decimals)} — repeated pressure weakens overhead offers.`
    );
  }

  // Descending Triangle: flat floor + falling ceiling
  if (Math.abs(lowSlope) < 0.45 && highSlope < -0.65) {
    const floor = Math.min(...lows.slice(-16));
    const nearBreak = price <= floor * 1.008;
    addGeo(
      'desc-triangle',
      'Descending Triangle',
      'BEARISH',
      73 + (nearBreak ? 8 : 0) + (volumeRatio > 1.15 ? 5 : 0),
      atr * 1.35,
      atr * 3.0,
      nearBreak ? 'Breakout Live' : 'Forming',
      `Lower highs (${highSlope.toFixed(1)}% slope) compressing onto flat support at ${formatAssetPrice(floor, currency, decimals)}.`,
      `Each bounce stalls earlier as sellers aggressively cap rallies above flat support at ${formatAssetPrice(floor, currency, decimals)}, raising breakdown odds.`
    );
  }

  // Falling Wedge (bullish contraction)
  if (highSlope < -0.8 && lowSlope < -0.25 && highSlope < lowSlope * 1.35 && rsi < 54) {
    addGeo(
      'falling-wedge',
      'Falling Wedge',
      'BULLISH',
      72 + (rsi < 44 ? 7 : 0),
      atr * 1.3,
      atr * 2.9,
      'Forming',
      `Converging downward trendlines (highs ${highSlope.toFixed(1)}% vs lows ${lowSlope.toFixed(1)}%) losing downside momentum.`,
      `Selling range is shrinking on each push lower while RSI (${rsi.toFixed(0)}) stabilizes — classic exhaustion coil that often snaps upward on resistance reclaim.`
    );
  }

  // Rising Wedge (bearish contraction)
  if (lowSlope > 0.8 && highSlope > 0.25 && lowSlope > highSlope * 1.35 && rsi > 48) {
    addGeo(
      'rising-wedge',
      'Rising Wedge',
      'BEARISH',
      71 + (rsi > 62 ? 7 : 0),
      atr * 1.3,
      atr * 2.8,
      'Forming',
      `Narrowing upward channel (lows +${lowSlope.toFixed(1)}% vs highs +${highSlope.toFixed(1)}%) showing fading upside thrust.`,
      `New highs are producing smaller extensions while lower support climbs steeply — leaves longs vulnerable to a sharp sweep if the rising floor snaps.`
    );
  }

  // Symmetrical Pennant / Coil
  if (out.length === 0 && highSlope < -0.45 && lowSlope > 0.45) {
    const e9 = computeEMA(closes, 9);
    const e21 = computeEMA(closes, 21);
    const isBull = (e9[e9.length - 1] ?? price) >= (e21[e21.length - 1] ?? price);
    addGeo(
      'sym-triangle',
      'Symmetrical Triangle Coil',
      isBull ? 'BULLISH' : 'BEARISH',
      70 + (volatilityState === 'Squeeze' ? 8 : 0),
      atr * 1.25,
      atr * 2.8,
      'Forming',
      `Apex compression forming with lower highs (${highSlope.toFixed(1)}%) and higher lows (+${lowSlope.toFixed(1)}%).`,
      `Equilibrium range is tightening toward an apex during ${volatilityState.toLowerCase()} volatility — breakout direction typically defines the next multi-bar impulse.`
    );
  }

  // Head & Shoulders / Inverse H&S across 3 equal segments of 24 bars
  const segA = win.slice(0, 8);
  const segB = win.slice(8, 16);
  const segC = win.slice(16, 24);
  const pA = Math.max(...segA.map((c) => c.high));
  const pB = Math.max(...segB.map((c) => c.high));
  const pC = Math.max(...segC.map((c) => c.high));
  if (pB > pA * 1.006 && pB > pC * 1.006 && Math.abs(pA - pC) / Math.max(pA, 1e-9) < 0.008) {
    const neck = Math.min(...segB.map((c) => c.low));
    addGeo(
      'head-shoulders',
      'Head & Shoulders',
      'BEARISH',
      76 + (price <= neck * 1.005 ? 6 : 0),
      atr * 1.4,
      Math.max(atr * 2.8, (pB - neck) * 0.9),
      price <= neck * 1.004 ? 'Breakout Live' : 'Retest Zone',
      `Peak ${formatAssetPrice(pB, currency, decimals)} flanked by symmetric shoulders; neckline near ${formatAssetPrice(neck, currency, decimals)}.`,
      `Right shoulder failed to reclaim the central peak, signaling institutional distribution ahead of the ${formatAssetPrice(neck, currency, decimals)} neckline.`
    );
  }

  const lA = Math.min(...segA.map((c) => c.low));
  const lB = Math.min(...segB.map((c) => c.low));
  const lC = Math.min(...segC.map((c) => c.low));
  if (lB < lA * 0.994 && lB < lC * 0.994 && Math.abs(lA - lC) / Math.max(lA, 1e-9) < 0.008) {
    const neck = Math.max(...segB.map((c) => c.high));
    addGeo(
      'inv-head-shoulders',
      'Inverse Head & Shoulders',
      'BULLISH',
      76 + (price >= neck * 0.995 ? 6 : 0),
      atr * 1.4,
      Math.max(atr * 2.9, (neck - lB) * 0.9),
      price >= neck * 0.996 ? 'Breakout Live' : 'Retest Zone',
      `Trough ${formatAssetPrice(lB, currency, decimals)} framed by higher symmetric shoulders; neckline ${formatAssetPrice(neck, currency, decimals)}.`,
      `Higher right-shoulder low confirms dip absorption above the capitulation trough; reclaiming ${formatAssetPrice(neck, currency, decimals)} opens measured upside.`
    );
  }

  return out.slice(0, 1);
}

export function scanAdvancedPatterns(
  cryptos: CryptoPair[],
  stocks: StockAsset[],
  trendMap: Map<string, TrendClassificationRow>,
  volMap: Map<string, VolatilityDetectionRow>,
  nowMs = Date.now()
): EnrichedChartPattern[] {
  const stockMap = new Map(stocks.map((s) => [s.symbol, s]));
  const base = detectChartPatterns(cryptos, stocks, nowMs);

  const enrichedBase: EnrichedChartPattern[] = base.map((p) => {
    const stk = p.market === 'STOCK' ? stockMap.get(p.symbol) : undefined;
    const universe: AssetUniverseKind =
      p.market === 'CRYPTO' ? 'CRYPTO' : stk ? getStockUniverse(stk) : 'US_STOCK';
    const currency: 'USD' | 'KES' = universe === 'NSE' ? 'KES' : 'USD';
    const trendRegime = trendMap.get(p.symbol)?.regime ?? 'Sideways Range';
    const volatilityState = volMap.get(p.symbol)?.state ?? 'Normal';
    const isBreakout =
      p.pattern.includes('Breakout') ||
      p.pattern.includes('Breakdown') ||
      p.pattern.includes('Cross') ||
      p.pattern.includes('Engulfing');
    const status: EnrichedChartPattern['status'] = isBreakout
      ? 'Breakout Live'
      : p.pattern.includes('Squeeze') || p.pattern.includes('Flag')
        ? 'Forming'
        : 'Retest Zone';

    const alignedWithTrend =
      (p.bias === 'BULLISH' && trendRegime.includes('Uptrend')) ||
      (p.bias === 'BEARISH' && trendRegime.includes('Downtrend'));
    const whyInteresting = alignedWithTrend
      ? `${p.reason} Aligns directly with the broader ${trendRegime.toLowerCase()} regime offering ${p.riskReward.toFixed(1)}:1 reward-to-risk.`
      : `${p.reason} Contrarian setup during ${trendRegime.toLowerCase()} & ${volatilityState.toLowerCase()} volatility — crisp invalidation at ${formatAssetPrice(p.stopLoss, currency, p.decimals)}.`;

    return {
      ...p,
      universe,
      currency,
      grade: patternGrade(p.confidence),
      status,
      trendRegime,
      volatilityState,
      whyInteresting,
    };
  });

  const geo: EnrichedChartPattern[] = [];
  for (const c of cryptos) {
    geo.push(
      ...detectGeometricPatternsForAsset({
        symbol: c.symbol,
        name: c.name,
        market: 'CRYPTO',
        universe: 'CRYPTO',
        currency: 'USD',
        price: c.price,
        decimals: c.decimals,
        candles: c.candles,
        trendRegime: trendMap.get(c.symbol)?.regime ?? 'Sideways Range',
        volatilityState: volMap.get(c.symbol)?.state ?? 'Normal',
        nowMs,
      })
    );
  }
  for (const s of stocks) {
    const universe = getStockUniverse(s);
    geo.push(
      ...detectGeometricPatternsForAsset({
        symbol: s.symbol,
        name: s.name,
        market: 'STOCK',
        universe,
        currency: universe === 'NSE' ? 'KES' : 'USD',
        price: s.price,
        decimals: 2,
        candles: s.candles,
        trendRegime: trendMap.get(s.symbol)?.regime ?? 'Sideways Range',
        volatilityState: volMap.get(s.symbol)?.state ?? 'Normal',
        nowMs,
      })
    );
  }

  // Merge and sort by confidence descending, keeping top results crisp
  return [...geo, ...enrichedBase].sort((a, b) => b.confidence - a.confidence);
}

export function buildSetupExplanation(params: {
  symbol: string;
  name: string;
  currency: 'USD' | 'KES';
  decimals: number;
  direction: 'LONG' | 'SHORT' | 'BUY' | 'ARBITRAGE' | 'NEUTRAL';
  pattern: string;
  price: number;
  entryPrice: number;
  targetPrice: number;
  stopLoss: number;
  riskReward: number;
  rsi: number;
  macdHist: number;
  trend: TrendClassificationRow;
  volatility: VolatilityDetectionRow;
  extraBullCheck?: { label: string; detail: string };
  extraCautionCheck?: { label: string; detail: string };
}): SetupExplanation {
  const {
    symbol,
    currency,
    decimals,
    direction,
    pattern,
    price,
    entryPrice,
    targetPrice,
    stopLoss,
    riskReward,
    rsi,
    macdHist,
    trend,
    volatility,
    extraBullCheck,
    extraCautionCheck,
  } = params;

  const isBull = direction === 'LONG' || direction === 'BUY';
  const isBear = direction === 'SHORT';
  const aligned =
    (isBull && trend.directionScore >= 15) || (isBear && trend.directionScore <= -15);
  const stopPct = entryPrice > 0 ? (Math.abs(entryPrice - stopLoss) / entryPrice) * 100 : 1.5;
  const targetPct = entryPrice > 0 ? (Math.abs(targetPrice - entryPrice) / entryPrice) * 100 : 3.0;
  const tp1 = Number(
    (entryPrice + (targetPrice - entryPrice) * 0.52).toFixed(decimals)
  );
  const tp2 = Number(targetPrice.toFixed(decimals));

  const contextTag =
    volatility.state === 'Squeeze'
      ? 'Squeeze Breakout'
      : aligned
        ? 'Trend Continuation'
        : trend.regime === 'Bullish Reversal'
          ? 'Reversal Pivot'
          : trend.universe === 'NSE'
            ? 'NSE Kenya Focus'
            : 'Mean Reversion';

  const headline = isBull
    ? `${symbol} ${pattern} sets up a 1:${riskReward.toFixed(1)} upside profile inside ${trend.regime.toLowerCase()}.`
    : isBear
      ? `${symbol} ${pattern} flags asymmetric downside risk (1:${riskReward.toFixed(1)} R:R) beneath resistance.`
      : `${symbol} trading in a ${volatility.state.toLowerCase()} ${trend.regime.toLowerCase()} — awaiting range trigger.`;

  const whyInteresting = [
    `${symbol} is printing a ${pattern} around ${formatAssetPrice(price, currency, decimals)} with ${trend.bullTfCount}/5 bullish vs ${trend.bearTfCount}/5 bearish timeframe readings (${trend.structure}).`,
    volatility.state === 'Squeeze'
      ? `Volatility is compressed to the ${volatility.bbWidthPercentile}th percentile (${volatility.bbWidthPct.toFixed(2)}% BB width), which historically precedes sharp directional expansion.`
      : `ATR(14) sits at ${volatility.atrPct.toFixed(2)}% per bar (${volatility.state.toLowerCase()} regime) with ${volatility.volumeRatio.toFixed(1)}x relative volume participation.`,
    `Measured risk to invalidation is ${stopPct.toFixed(2)}% against +${targetPct.toFixed(2)}% target potential (1:${riskReward.toFixed(2)} R:R), requiring only ${(100 / Math.max(1.01, 1 + riskReward)).toFixed(0)}% win rate to break even.`,
  ].join(' ');

  const checks: SetupExplanation['confluenceChecks'] = [];

  checks.push({
    label: aligned ? 'Trend Alignment' : 'Counter-Trend Caution',
    impact: aligned ? 'positive' : 'caution',
    detail: `${trend.regime} · ${trend.maAlignment} (${trend.bullTfCount}B / ${trend.bearTfCount}S across 5 TFs).`,
  });

  const rsiFavorable =
    (isBull && rsi >= 35 && rsi <= 64) ||
    (isBear && rsi >= 36 && rsi <= 68) ||
    (isBull && rsi < 35) ||
    (isBear && rsi > 68);
  checks.push({
    label: 'Momentum & RSI',
    impact: rsiFavorable ? 'positive' : 'caution',
    detail: `RSI(14) at ${rsi.toFixed(1)} with MACD histogram ${macdHist >= 0 ? 'positive' : 'negative'} (${macdHist >= 0 ? '+' : ''}${macdHist.toFixed(3)}).`,
  });

  checks.push({
    label: volatility.state === 'Squeeze' ? 'Volatility Coil' : 'Volatility Regime',
    impact:
      volatility.state === 'Squeeze' || volatility.state === 'Normal'
        ? 'positive'
        : 'caution',
    detail: `${volatility.state}: BB width ${volatility.bbWidthPct.toFixed(2)}% (${volatility.bbWidthPercentile}th pct), vol ${volatility.volumeRatio.toFixed(1)}x avg.`,
  });

  if (extraBullCheck) {
    checks.push({ label: extraBullCheck.label, impact: 'positive', detail: extraBullCheck.detail });
  }
  if (extraCautionCheck) {
    checks.push({
      label: extraCautionCheck.label,
      impact: 'caution',
      detail: extraCautionCheck.detail,
    });
  }

  checks.push({
    label: 'Reward / Risk Geometry',
    impact: riskReward >= 1.8 ? 'positive' : 'caution',
    detail: `Stop ${stopPct.toFixed(2)}% vs Target ${targetPct.toFixed(2)}% → 1:${riskReward.toFixed(2)} ratio.`,
  });

  const invalidationRule = isBear
    ? `A sustained close above ${formatAssetPrice(stopLoss, currency, decimals)} (+${stopPct.toFixed(2)}%) negates the bearish structure and warns of a short squeeze.`
    : `A decisive break below ${formatAssetPrice(stopLoss, currency, decimals)} (-${stopPct.toFixed(2)}%) invalidates demand support — exit without averaging down.`;

  const executionPlan = isBear
    ? `Enter short near ${formatAssetPrice(entryPrice, currency, decimals)} on rejection confirmation. Trim 50% at TP1 (${formatAssetPrice(tp1, currency, decimals)}), shift stop to breakeven, and trail toward TP2 (${formatAssetPrice(tp2, currency, decimals)}).`
    : `Stage entry around ${formatAssetPrice(entryPrice, currency, decimals)} while support holds. Lock 50% profit at TP1 (${formatAssetPrice(tp1, currency, decimals)}), move stop to entry, and let remainder target TP2 (${formatAssetPrice(tp2, currency, decimals)}).`;

  const watchOuts: string[] = [];
  if (!aligned) {
    watchOuts.push(`Setup fades the dominant ${trend.regime.toLowerCase()} — reduce position size by 25–50%.`);
  }
  if (volatility.state === 'Expansion' || volatility.state === 'Spike Alert') {
    watchOuts.push(
      `High intraday range (±${formatAssetPrice(volatility.expectedBarMove, currency, decimals)}/bar) raises stop-hunt wick risk.`
    );
  }
  if (volatility.volumeRatio < 0.75) {
    watchOuts.push(`Volume is subdued (${volatility.volumeRatio.toFixed(2)}x avg) — wait for volume expansion on trigger.`);
  }
  if (watchOuts.length === 0) {
    watchOuts.push('Monitor surrounding macro catalysts and keep total trade risk within your account guardrail.');
  }

  return {
    contextTag,
    headline,
    whyInteresting,
    confluenceChecks: checks,
    invalidationRule,
    executionPlan,
    tp1,
    tp2,
    watchOuts,
  };
}

export function buildMultiAnalysis(params: {
  symbol: string;
  cryptos: CryptoPair[];
  stocks: StockAsset[];
  patterns: EnrichedChartPattern[];
}): MultiAnalysisReport | null {
  const { symbol, cryptos, stocks, patterns } = params;
  const crypto = cryptos.find((c) => c.symbol === symbol);
  const stock = !crypto ? stocks.find((s) => s.symbol === symbol) : undefined;
  if (!crypto && !stock) return null;

  const isCrypto = Boolean(crypto);
  const universe: AssetUniverseKind = isCrypto ? 'CRYPTO' : getStockUniverse(stock!);
  const currency: 'USD' | 'KES' = universe === 'NSE' ? 'KES' : 'USD';
  const decimals = isCrypto ? crypto!.decimals : 2;
  const price = isCrypto ? crypto!.price : stock!.price;
  const open24h = isCrypto ? crypto!.open24h : stock!.open24h;
  const high24h = isCrypto ? crypto!.high24h : stock!.high24h;
  const low24h = isCrypto ? crypto!.low24h : stock!.low24h;
  const candles = isCrypto ? crypto!.candles : stock!.candles;
  const name = isCrypto ? crypto!.name : stock!.name;

  const trend = classifyAssetTrend({
    symbol,
    name,
    universe,
    currency,
    decimals,
    price,
    open24h,
    high24h,
    low24h,
    candles,
  });
  const volatility = detectAssetVolatility({
    symbol,
    name,
    universe,
    currency,
    decimals,
    price,
    open24h,
    candles,
  });
  const tech = analyzeCandles(candles);
  const tsr = computeTrendAndSupportResistance(candles, price, high24h, low24h);
  const { histogram } = computeMACDSeries(candles.map((c) => c.close));
  const macdNow = histogram[histogram.length - 1] ?? 0;
  const macdPrev = histogram[histogram.length - 2] ?? macdNow;

  const assetPatterns = patterns.filter((p) => p.symbol === symbol);
  const topPattern = assetPatterns[0];

  // 5-Pillar Scores (0-100)
  const trendPillarScore = Math.max(
    18,
    Math.min(96, Math.round(50 + trend.directionScore * 0.44))
  );

  const momRaw =
    50 +
    (tech.rsi > 50 && tech.rsi < 72 ? 16 : tech.rsi < 34 ? 18 : tech.rsi > 74 ? -16 : -10) +
    (macdNow > 0 ? 12 : -12) +
    (macdNow > macdPrev ? 10 : -8);
  const momentumScore = Math.max(15, Math.min(96, Math.round(momRaw)));

  const volTimingScore = Math.max(
    25,
    Math.min(
      95,
      Math.round(
        volatility.state === 'Squeeze'
          ? 84
          : volatility.state === 'Normal'
            ? 74
            : volatility.state === 'Calm'
              ? 66
              : volatility.state === 'Elevated'
                ? 58
                : 44
      )
    )
  );

  let fourthPillar: MultiAnalysisPillar;
  let cryptoMeta: MultiAnalysisReport['cryptoMeta'];
  let equityMeta: MultiAnalysisReport['equityMeta'];
  let extraBull: { label: string; detail: string } | undefined;
  let extraCaution: { label: string; detail: string } | undefined;

  if (isCrypto && crypto) {
    const usds = buildContractSpec(crypto, 'USDS_M');
    const hasCoinM = isCoinMSupported(crypto.base);
    const coinM = hasCoinM ? buildContractSpec(crypto, 'COIN_M') : null;
    const reg = classifyOiPriceRegime(trend.change24hPct, usds.oiChange24hPct);
    const derivScore = Math.max(
      22,
      Math.min(
        95,
        Math.round(
          52 +
            (reg.regime === 'Long Buildup'
              ? 20
              : reg.regime === 'Short Covering'
                ? 12
                : reg.regime === 'Short Buildup'
                  ? -16
                  : -8) +
            (volatility.volumeRatio > 1.15 ? 10 : -4) +
            (Math.abs(usds.annualizedFundingPct) < 20 ? 8 : -10)
        )
      )
    );
    fourthPillar = {
      key: 'derivatives',
      label: 'Flow & Deriv.',
      score: derivScore,
      status:
        derivScore >= 75
          ? 'Strong'
          : derivScore >= 58
            ? 'Constructive'
            : derivScore >= 42
              ? 'Mixed'
              : 'Weak',
      detail: `${reg.regime} · Funding ${usds.fundingRate >= 0 ? '+' : ''}${(usds.fundingRate * 100).toFixed(4)}% · Vol ${volatility.volumeRatio.toFixed(1)}x`,
    };
    cryptoMeta = {
      fundingRatePct: Number((usds.fundingRate * 100).toFixed(4)),
      annualizedFundingPct: usds.annualizedFundingPct,
      openInterestUsd: usds.openInterestUsd,
      oiChange24hPct: usds.oiChange24hPct,
      oiRegime: reg.regime,
      coinMSupported: hasCoinM,
      coinMFundingPct: coinM ? Number((coinM.fundingRate * 100).toFixed(4)) : undefined,
    };
    if (reg.regime === 'Long Buildup' || reg.regime === 'Short Covering') {
      extraBull = {
        label: 'Derivatives Flow',
        detail: `${reg.regime}: OI ${usds.oiChange24hPct >= 0 ? '+' : ''}${usds.oiChange24hPct.toFixed(1)}% 24h backing price action.`,
      };
    } else if (Math.abs(usds.annualizedFundingPct) >= 22) {
      extraCaution = {
        label: 'Crowded Funding',
        detail: `Annualized funding at ${usds.annualizedFundingPct.toFixed(1)}% APR raises squeeze risk.`,
      };
    }
  } else if (stock) {
    const profile = getFundamentalProfile(stock);
    const fScore = computeFundamentalScore(stock, profile);
    const upsidePct = price > 0 ? ((stock.analystTarget - price) / price) * 100 : 0;
    fourthPillar = {
      key: 'fundamentals',
      label: 'Fundamentals',
      score: fScore.total,
      status:
        fScore.total >= 75
          ? 'Strong'
          : fScore.total >= 58
            ? 'Constructive'
            : fScore.total >= 45
              ? 'Mixed'
              : 'Weak',
      detail: `Grade ${fScore.grade} (${fScore.total}/100) · ${stock.analystRating} (${upsidePct >= 0 ? '+' : ''}${upsidePct.toFixed(1)}% to PT)`,
    };
    equityMeta = {
      exchange: stock.exchange,
      sector: stock.sector,
      fundamentalScore: fScore.total,
      fundamentalGrade: fScore.grade,
      peOrErLabel: stock.assetType === 'ETF' ? 'Exp. Ratio' : 'P/E Ratio',
      peOrErValue: stock.assetType === 'ETF' ? stock.expenseRatio ?? '0.09%' : stock.peRatio,
      dividendYieldPct: stock.dividendYield,
      analystRating: stock.analystRating,
      analystTarget: stock.analystTarget,
      upsidePct: Number(upsidePct.toFixed(1)),
    };
    if (fScore.total >= 70) {
      extraBull = {
        label: 'Fundamental Quality',
        detail: `Score ${fScore.total}/100 (${fScore.grade}) with consensus ${stock.analystRating} target ${formatEquityPrice(stock.analystTarget, stock)}.`,
      };
    } else if (upsidePct < 0) {
      extraCaution = {
        label: 'Valuation Headwind',
        detail: `Trading ${Math.abs(upsidePct).toFixed(1)}% above consensus 12M target.`,
      };
    }
  } else {
    fourthPillar = {
      key: 'flow',
      label: 'Market Flow',
      score: 55,
      status: 'Mixed',
      detail: 'Balanced flow reading.',
    };
  }

  const atr = Math.max(price * 0.005, volatility.atr);
  const direction: MultiAnalysisReport['direction'] = topPattern
    ? topPattern.bias === 'BEARISH'
      ? isCrypto
        ? 'SHORT'
        : 'NEUTRAL'
      : isCrypto
        ? 'LONG'
        : 'BUY'
    : trend.directionScore >= 18
      ? isCrypto
        ? 'LONG'
        : 'BUY'
      : trend.directionScore <= -18
        ? isCrypto
          ? 'SHORT'
          : 'NEUTRAL'
        : 'NEUTRAL';

  const suggestedEntry = Number(price.toFixed(decimals));
  const suggestedSl = topPattern
    ? topPattern.stopLoss
    : direction === 'SHORT'
      ? Number((price + atr * 1.4).toFixed(decimals))
      : Number(Math.max(price * 0.1, price - atr * 1.4).toFixed(decimals));
  const suggestedTp = topPattern
    ? topPattern.target
    : direction === 'SHORT'
      ? Number(Math.max(price * 0.1, price - atr * 3.1).toFixed(decimals))
      : Number((price + atr * 3.1).toFixed(decimals));

  const riskDist = Math.abs(suggestedEntry - suggestedSl);
  const rewardDist = Math.abs(suggestedTp - suggestedEntry);
  const impliedRR = riskDist > 0 ? Number((rewardDist / riskDist).toFixed(2)) : 2.1;

  const rrScore = Math.max(
    25,
    Math.min(96, Math.round(35 + Math.min(3.5, impliedRR) * 18 + (topPattern ? 8 : 0)))
  );

  const pillars: MultiAnalysisPillar[] = [
    {
      key: 'trend',
      label: 'Trend',
      score: trendPillarScore,
      status:
        trendPillarScore >= 72
          ? 'Strong'
          : trendPillarScore >= 56
            ? 'Constructive'
            : trendPillarScore >= 42
              ? 'Mixed'
              : 'Weak',
      detail: `${trend.regime} · ${trend.bullTfCount}/5 bullish TFs`,
    },
    {
      key: 'momentum',
      label: 'Momentum',
      score: momentumScore,
      status:
        momentumScore >= 72
          ? 'Strong'
          : momentumScore >= 56
            ? 'Constructive'
            : momentumScore >= 42
              ? 'Mixed'
              : 'Weak',
      detail: `RSI ${tech.rsi.toFixed(1)} · MACD ${macdNow >= macdPrev ? 'rising' : 'softening'}`,
    },
    {
      key: 'volatility',
      label: 'Volatility',
      score: volTimingScore,
      status:
        volTimingScore >= 75
          ? 'Strong'
          : volTimingScore >= 60
            ? 'Constructive'
            : volTimingScore >= 46
              ? 'Mixed'
              : 'Weak',
      detail: `${volatility.state} · BB ${volatility.bbWidthPct.toFixed(2)}% (${volatility.bbWidthPercentile}th pct)`,
    },
    fourthPillar,
    {
      key: 'rr',
      label: 'Risk / Reward',
      score: rrScore,
      status:
        rrScore >= 75
          ? 'Strong'
          : rrScore >= 60
            ? 'Constructive'
            : rrScore >= 45
              ? 'Mixed'
              : 'Weak',
      detail: `1:${impliedRR.toFixed(2)} R:R${topPattern ? ` · ${topPattern.pattern}` : ''}`,
    },
  ];

  const totalScore = Math.round(
    pillars.reduce((sum, p) => sum + p.score, 0) / pillars.length
  );
  const verdict: MultiAnalysisReport['verdict'] =
    totalScore >= 78
      ? 'Strong Buy'
      : totalScore >= 63
        ? 'Buy'
        : totalScore <= 32
          ? 'Strong Sell'
          : totalScore <= 44
            ? 'Sell'
            : 'Neutral';

  const explanation = buildSetupExplanation({
    symbol,
    name,
    currency,
    decimals,
    direction,
    pattern: topPattern?.pattern ?? trend.regime,
    price,
    entryPrice: suggestedEntry,
    targetPrice: suggestedTp,
    stopLoss: suggestedSl,
    riskReward: impliedRR,
    rsi: tech.rsi,
    macdHist: macdNow,
    trend,
    volatility,
    extraBullCheck: extraBull,
    extraCautionCheck: extraCaution,
  });

  return {
    symbol,
    name,
    universe,
    currency,
    decimals,
    price,
    change24hPct: trend.change24hPct,
    candles,
    totalScore,
    grade: scoreToGrade(totalScore),
    direction,
    verdict,
    pillars,
    trend,
    volatility,
    patterns: assetPatterns,
    nearestSupport: tsr.nearestSupport?.price ?? null,
    nearestResistance: tsr.nearestResistance?.price ?? null,
    suggestedEntry,
    suggestedTp,
    suggestedSl,
    impliedRR,
    rsi: Number(tech.rsi.toFixed(1)),
    macdHist: macdNow,
    ema9: tsr.ema9,
    ema21: tsr.ema21,
    sma20: tsr.sma20,
    sma50: tsr.sma50,
    cryptoMeta,
    equityMeta,
    explanation,
    jumpModule: isCrypto ? 'futures' : 'stocks',
  };
}

export function buildOpportunityScanner(params: {
  aiSignals: AISignal[];
  patterns: EnrichedChartPattern[];
  trends: TrendClassificationRow[];
  volatilities: VolatilityDetectionRow[];
  stocks: StockAsset[];
  p2pAds: P2PAd[];
}): UnifiedOpportunity[] {
  const { aiSignals, patterns, trends, volatilities, stocks, p2pAds } = params;
  const trendMap = new Map(trends.map((t) => [t.symbol, t]));
  const volMap = new Map(volatilities.map((v) => [v.symbol, v]));
  const stockMap = new Map(stocks.map((s) => [s.symbol, s]));
  const seen = new Set<string>();
  const out: UnifiedOpportunity[] = [];

  // 1. Existing live AI signals
  for (const sig of aiSignals) {
    if (sig.market === 'P2P') continue; // We'll synthesize live KES/USDT spread below
    const stk = sig.market === 'STOCKS' ? stockMap.get(sig.symbol) : undefined;
    const market: UnifiedOpportunity['market'] =
      sig.market === 'FUTURES'
        ? 'FUTURES'
        : sig.market === 'SPOT'
          ? 'SPOT'
          : stk
            ? getStockUniverse(stk)
            : 'US_STOCK';
    const currency: 'USD' | 'KES' = market === 'NSE' ? 'KES' : 'USD';
    const trend = trendMap.get(sig.symbol);
    const vol = volMap.get(sig.symbol);
    if (!trend || !vol) continue;

    const key = `${sig.symbol}-${market}`;
    seen.add(key);

    const explanation = buildSetupExplanation({
      symbol: sig.symbol,
      name: sig.name,
      currency,
      decimals: sig.decimals,
      direction: sig.direction,
      pattern: sig.pattern,
      price: sig.currentPrice,
      entryPrice: sig.entryPrice,
      targetPrice: sig.targetPrice,
      stopLoss: sig.stopLoss,
      riskReward: sig.riskReward,
      rsi: sig.rsi,
      macdHist: sig.macdHist,
      trend,
      volatility: vol,
    });

    out.push({
      id: sig.id,
      symbol: sig.symbol,
      name: sig.name,
      market,
      currency,
      decimals: sig.decimals,
      direction: sig.direction,
      pattern: sig.pattern,
      source: 'Signal',
      timeframe: sig.timeframe,
      conviction: sig.confidence,
      grade: patternGrade(sig.confidence),
      price: sig.currentPrice,
      entryPrice: sig.entryPrice,
      targetPrice: sig.targetPrice,
      stopLoss: sig.stopLoss,
      riskReward: sig.riskReward,
      suggestedLeverage: sig.suggestedLeverage,
      rsi: sig.rsi,
      atrPct: vol.atrPct,
      bbWidthPct: vol.bbWidthPct,
      volumeRatio: vol.volumeRatio,
      trendRegime: trend.regime,
      volatilityState: vol.state,
      emaTrend: sig.emaTrend,
      extraContext:
        market === 'NSE'
          ? `NSE Kenya share quoted natively in KSh (FX 1 USD = KSh ${(1 / equityFxToUsd(stk)).toFixed(2)})`
          : `${market} market · ${trend.maAlignment}`,
      rationale: sig.rationale,
      explanation,
      jumpModule:
        market === 'FUTURES' ? 'futures' : market === 'SPOT' ? 'spot' : 'stocks',
    });
  }

  // 2. High-conviction Auto Chart Patterns not already listed
  for (const p of patterns) {
    if (p.confidence < 68) continue;
    const market: UnifiedOpportunity['market'] =
      p.universe === 'CRYPTO'
        ? p.bias === 'BEARISH'
          ? 'FUTURES'
          : 'SPOT'
        : p.universe;
    const key = `${p.symbol}-${market}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const trend = trendMap.get(p.symbol);
    const vol = volMap.get(p.symbol);
    if (!trend || !vol) continue;

    const dir: UnifiedOpportunity['direction'] =
      p.bias === 'BEARISH'
        ? market === 'FUTURES'
          ? 'SHORT'
          : 'BUY'
        : market === 'FUTURES'
          ? 'LONG'
          : 'BUY';
    if (p.bias === 'BEARISH' && market !== 'FUTURES') continue;

    const explanation = buildSetupExplanation({
      symbol: p.symbol,
      name: p.name,
      currency: p.currency,
      decimals: p.decimals,
      direction: dir,
      pattern: p.pattern,
      price: p.price,
      entryPrice: p.entry,
      targetPrice: p.target,
      stopLoss: p.stopLoss,
      riskReward: p.riskReward,
      rsi: p.rsi,
      macdHist: dir === 'SHORT' ? -0.1 : 0.1,
      trend,
      volatility: vol,
    });

    out.push({
      id: `opp-${p.id}`,
      symbol: p.symbol,
      name: p.name,
      market,
      currency: p.currency,
      decimals: p.decimals,
      direction: dir,
      pattern: p.pattern,
      source: 'Pattern',
      timeframe: p.timeframe,
      conviction: p.confidence,
      grade: p.grade,
      price: p.price,
      entryPrice: p.entry,
      targetPrice: p.target,
      stopLoss: p.stopLoss,
      riskReward: p.riskReward,
      suggestedLeverage: market === 'FUTURES' ? 5 : undefined,
      rsi: p.rsi,
      atrPct: vol.atrPct,
      bbWidthPct: vol.bbWidthPct,
      volumeRatio: vol.volumeRatio,
      trendRegime: trend.regime,
      volatilityState: vol.state,
      emaTrend: trend.directionScore >= 0 ? 'Bullish' : 'Bearish',
      extraContext: `${p.category} pattern · Status: ${p.status}`,
      rationale: [p.reason, p.whyInteresting],
      explanation,
      jumpModule:
        market === 'FUTURES' ? 'futures' : market === 'SPOT' ? 'spot' : 'stocks',
    });
  }

  // 3. Top Volatility Squeeze candidates (breakout radar)
  const squeezes = volatilities
    .filter((v) => v.state === 'Squeeze' && v.squeezeScore >= 72)
    .sort((a, b) => b.squeezeScore - a.squeezeScore)
    .slice(0, 4);

  for (const v of squeezes) {
    const market: UnifiedOpportunity['market'] =
      v.universe === 'CRYPTO' ? 'FUTURES' : v.universe;
    const key = `${v.symbol}-${market}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const trend = trendMap.get(v.symbol);
    if (!trend) continue;
    const isShort = v.breakoutBias === 'DOWN' && market === 'FUTURES';
    const dir: UnifiedOpportunity['direction'] = isShort
      ? 'SHORT'
      : market === 'FUTURES'
        ? 'LONG'
        : 'BUY';
    const sl = isShort
      ? Number((v.price + v.atr * 1.3).toFixed(v.decimals))
      : Number(Math.max(v.price * 0.1, v.price - v.atr * 1.3).toFixed(v.decimals));
    const tp = isShort
      ? Number(Math.max(v.price * 0.1, v.price - v.atr * 3.0).toFixed(v.decimals))
      : Number((v.price + v.atr * 3.0).toFixed(v.decimals));
    const conf = Math.min(89, Math.max(66, Math.round(v.squeezeScore * 0.92)));

    const explanation = buildSetupExplanation({
      symbol: v.symbol,
      name: v.name,
      currency: v.currency,
      decimals: v.decimals,
      direction: dir,
      pattern: 'Volatility Squeeze Coil',
      price: v.price,
      entryPrice: v.price,
      targetPrice: tp,
      stopLoss: sl,
      riskReward: 2.3,
      rsi: trend.rsi,
      macdHist: isShort ? -0.05 : 0.05,
      trend,
      volatility: v,
    });

    out.push({
      id: `sqz-${v.symbol}`,
      symbol: v.symbol,
      name: v.name,
      market,
      currency: v.currency,
      decimals: v.decimals,
      direction: dir,
      pattern: 'Volatility Squeeze Coil',
      source: 'Squeeze',
      timeframe: '15m',
      conviction: conf,
      grade: patternGrade(conf),
      price: v.price,
      entryPrice: v.price,
      targetPrice: tp,
      stopLoss: sl,
      riskReward: 2.3,
      suggestedLeverage: market === 'FUTURES' ? 5 : undefined,
      rsi: trend.rsi,
      atrPct: v.atrPct,
      bbWidthPct: v.bbWidthPct,
      volumeRatio: v.volumeRatio,
      trendRegime: trend.regime,
      volatilityState: v.state,
      emaTrend: trend.directionScore >= 0 ? 'Bullish' : 'Bearish',
      extraContext: `BB Width ${v.bbWidthPct.toFixed(2)}% (${v.bbWidthPercentile}th pct) · Expected move ±${formatAssetPrice(v.expectedSessionMove, v.currency, v.decimals)}`,
      rationale: [v.note, `Directional lean: ${v.breakoutBias}`],
      explanation,
      jumpModule: market === 'FUTURES' ? 'futures' : 'stocks',
    });
  }

  // 4. Live P2P KES/USDT Arbitrage Opportunity
  const kesBuyAds = p2pAds.filter((a) => a.fiat === 'KES' && a.asset === 'USDT' && a.side === 'BUY' && a.active !== false);
  const kesSellAds = p2pAds.filter((a) => a.fiat === 'KES' && a.asset === 'USDT' && a.side === 'SELL' && a.active !== false);
  if (kesBuyAds.length > 0 && kesSellAds.length > 0) {
    const bestBuy = Math.min(...kesBuyAds.map((a) => a.price));
    const bestSell = Math.max(...kesSellAds.map((a) => a.price));
    const spreadKes = bestSell - bestBuy;
    const spreadPct = bestBuy > 0 ? (spreadKes / bestBuy) * 100 : 0;
    if (spreadPct > 0.2) {
      const conf = Math.min(92, Math.round(68 + spreadPct * 8));
      out.push({
        id: 'opp-p2p-kes-usdt',
        symbol: 'USDT/KES',
        name: 'Kenya P2P M-Pesa Desk',
        market: 'P2P',
        currency: 'KES',
        decimals: 2,
        direction: 'ARBITRAGE',
        pattern: `Spread Capture (${spreadPct.toFixed(2)}%)`,
        source: 'P2P Spread',
        timeframe: 'Live',
        conviction: conf,
        grade: patternGrade(conf),
        price: Number(((bestBuy + bestSell) / 2).toFixed(2)),
        entryPrice: bestBuy,
        targetPrice: bestSell,
        stopLoss: Number((bestBuy * 0.995).toFixed(2)),
        riskReward: Number(Math.max(1.4, spreadPct / 0.35).toFixed(2)),
        rsi: 50,
        atrPct: Number(spreadPct.toFixed(2)),
        bbWidthPct: Number(spreadPct.toFixed(2)),
        volumeRatio: 1.2,
        trendRegime: 'Sideways Range',
        volatilityState: 'Calm',
        emaTrend: 'Neutral',
        extraContext: `Best Buy KSh ${bestBuy.toFixed(2)} · Best Sell KSh ${bestSell.toFixed(2)} · Gross spread KSh ${spreadKes.toFixed(2)}/USDT`,
        rationale: [
          `Verified M-Pesa spread of KSh ${spreadKes.toFixed(2)} per USDT (${spreadPct.toFixed(2)}%).`,
          `Est. gross profit on KSh 100,000 rotation: KSh ${Math.round((100_000 / bestBuy) * spreadKes).toLocaleString()}.`,
        ],
        explanation: {
          contextTag: 'P2P Spread Arb',
          headline: `USDT/KES offers a KSh ${spreadKes.toFixed(2)} (${spreadPct.toFixed(2)}%) gross bid-ask spread across live advertisers.`,
          whyInteresting: `Buying USDT near KSh ${bestBuy.toFixed(2)} and selling toward KSh ${bestSell.toFixed(2)} via M-Pesa captures non-directional merchant spread without holding overnight crypto price risk.`,
          confluenceChecks: [
            {
              label: 'Positive Bid-Ask Edge',
              impact: 'positive',
              detail: `+KSh ${spreadKes.toFixed(2)}/USDT gross margin across ${kesBuyAds.length} buy & ${kesSellAds.length} sell ads.`,
            },
            {
              label: 'Market Neutrality',
              impact: 'positive',
              detail: 'Zero directional leverage or liquidation risk while rotating stablecoin inventory.',
            },
            {
              label: 'M-Pesa Tariff Check',
              impact: 'caution',
              detail: 'Account for Safaricom M-Pesa send/withdrawal tier fees in the P2P Command Center calculator.',
            },
          ],
          invalidationRule:
            'Pause rotation if the spread narrows below M-Pesa transaction fee cost (~0.35%).',
          executionPlan:
            'Open P2P Command Center, verify merchant completion rate (>97%), execute buy leg via M-Pesa, log receipt SMS, and flip into the best sell quote.',
          tp1: Number((bestBuy + spreadKes * 0.6).toFixed(2)),
          tp2: bestSell,
          watchOuts: [
            'Release escrow only after verifying actual M-Pesa balance increment.',
            'Watch order expiry windows during peak Nairobi hours.',
          ],
        },
        jumpModule: 'p2p',
      });
    }
  }

  return out.sort((a, b) => b.conviction - a.conviction);
}
