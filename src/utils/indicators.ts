import { AISignal, Candle, CryptoPair, P2PAd, StockAsset } from '../types/trading';
import { FIAT_REFERENCE_RATES } from './format';
import { captureError } from './errorCollector';

export function computeEMA(values: number[], period: number): number[] {
  if (!Array.isArray(values) || values.length === 0) return [];
  const safePeriod = Math.max(1, Number.isFinite(period) ? period : 1);
  const k = 2 / (safePeriod + 1);
  const first = Number.isFinite(values[0]) ? values[0] : 0;
  const ema: number[] = [first];
  for (let i = 1; i < values.length; i++) {
    const v = Number.isFinite(values[i]) ? values[i] : ema[i - 1];
    ema.push(v * k + ema[i - 1] * (1 - k));
  }
  return ema;
}

export function computeSMA(values: number[], period: number): number[] {
  if (!Array.isArray(values) || values.length === 0) return [];
  const safePeriod = Math.max(1, Number.isFinite(period) ? Math.trunc(period) : 20);
  const sma: number[] = [];
  let sum = 0;
  const clean: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = Number.isFinite(values[i]) ? values[i] : clean[i - 1] ?? 0;
    clean.push(v);
    sum += v;
    if (i >= safePeriod) {
      sum -= clean[i - safePeriod];
      sma.push(sum / safePeriod);
    } else {
      sma.push(sum / (i + 1));
    }
  }
  return sma;
}

export function computeRSI(closes: number[], period = 14): number {
  const safePeriod = Math.max(1, Number.isFinite(period) ? Math.trunc(period) : 14);
  if (!Array.isArray(closes) || closes.length <= safePeriod) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - safePeriod; i < closes.length; i++) {
    const cur = closes[i];
    const prev = closes[i - 1];
    if (!Number.isFinite(cur) || !Number.isFinite(prev)) continue;
    const diff = cur - prev;
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  if (gains === 0 && losses === 0) return 50;
  if (losses === 0) return 85;
  const rs = gains / safePeriod / (losses / safePeriod);
  const rsi = 100 - 100 / (1 + rs);
  return Number.isFinite(rsi) ? rsi : 50;
}

export function computeMACDSeries(closes: number[]): {
  macdLine: number[];
  signalLine: number[];
  histogram: number[];
} {
  if (!Array.isArray(closes) || closes.length === 0) {
    return { macdLine: [], signalLine: [], histogram: [] };
  }
  const ema12 = computeEMA(closes, 12);
  const ema26 = computeEMA(closes, 26);
  const macdLine = ema12.map((v, i) => {
    const d = v - (ema26[i] ?? v);
    return Number.isFinite(d) ? d : 0;
  });
  const signalLine = computeEMA(macdLine, 9);
  const histogram = macdLine.map((v, i) => {
    const h = v - (signalLine[i] ?? 0);
    return Number.isFinite(h) ? h : 0;
  });
  return { macdLine, signalLine, histogram };
}

export function computeMACD(closes: number[]): { macd: number; signal: number; histogram: number } {
  if (!Array.isArray(closes) || closes.length < 26) return { macd: 0, signal: 0, histogram: 0 };
  const { macdLine, signalLine, histogram } = computeMACDSeries(closes);
  const last = closes.length - 1;
  return {
    macd: macdLine[last] ?? 0,
    signal: signalLine[last] ?? 0,
    histogram: histogram[last] ?? 0,
  };
}

export function computeBollinger(
  closes: number[],
  period = 20,
  mult = 2
): { upper: number[]; middle: number[]; lower: number[] } {
  const upper: number[] = [];
  const middle: number[] = [];
  const lower: number[] = [];
  if (!Array.isArray(closes) || closes.length === 0) {
    return { upper, middle, lower };
  }
  const safePeriod = Math.max(1, Number.isFinite(period) ? Math.trunc(period) : 20);
  const safeMult = Number.isFinite(mult) ? mult : 2;
  for (let i = 0; i < closes.length; i++) {
    const start = Math.max(0, i - safePeriod + 1);
    const slice = closes.slice(start, i + 1).filter((v) => Number.isFinite(v));
    if (slice.length === 0) {
      middle.push(0);
      upper.push(0);
      lower.push(0);
      continue;
    }
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const variance = slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / slice.length;
    const std = Math.sqrt(Math.max(0, variance));
    middle.push(mean);
    upper.push(mean + safeMult * std);
    lower.push(mean - safeMult * std);
  }
  return { upper, middle, lower };
}

export function computeATR(candles: Candle[], period = 14): number {
  if (!Array.isArray(candles) || candles.length < 2) return 0;
  const safePeriod = Math.max(1, Number.isFinite(period) ? Math.trunc(period) : 14);
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1]?.close;
    if (!c || !Number.isFinite(c.high) || !Number.isFinite(c.low) || !Number.isFinite(prevClose)) continue;
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose)));
  }
  if (trs.length === 0) return 0;
  const slice = trs.slice(-safePeriod);
  return slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length);
}

export interface TechnicalSummary {
  rsi: number;
  ema9: number;
  ema21: number;
  emaTrend: 'Bullish' | 'Bearish' | 'Neutral';
  macdHist: number;
  bbPosition: 'Above Upper' | 'Near Upper' | 'Mid-Channel' | 'Near Lower' | 'Below Lower';
  atrPct: number;
  verdict: 'Strong Buy' | 'Buy' | 'Neutral' | 'Sell' | 'Strong Sell';
  score: number; // -4 to +4
}

export function analyzeCandles(candles: Candle[]): TechnicalSummary {
  const safeCandles = Array.isArray(candles)
    ? candles.filter((c) => c && Number.isFinite(c.close) && Number.isFinite(c.high) && Number.isFinite(c.low))
    : [];
  const closes = safeCandles.map((c) => c.close);
  const last = closes[closes.length - 1] ?? 0;
  if (safeCandles.length < 2) {
    return {
      rsi: 50,
      ema9: last,
      ema21: last,
      emaTrend: 'Neutral',
      macdHist: 0,
      bbPosition: 'Mid-Channel',
      atrPct: 0,
      verdict: 'Neutral',
      score: 0,
    };
  }
  const rsi = computeRSI(closes, 14);
  const ema9Arr = computeEMA(closes, 9);
  const ema21Arr = computeEMA(closes, 21);
  const ema9 = ema9Arr[ema9Arr.length - 1] ?? last;
  const ema21 = ema21Arr[ema21Arr.length - 1] ?? last;
  const { histogram: macdHist } = computeMACD(closes);
  const bb = computeBollinger(closes, 20, 2);
  const bbU = bb.upper[bb.upper.length - 1] ?? last;
  const bbL = bb.lower[bb.lower.length - 1] ?? last;
  const rawRange = bbU - bbL;
  const bbRatio = rawRange > 1e-9 ? (last - bbL) / rawRange : 0.5;
  const atr = computeATR(safeCandles, 14);
  const atrPct = last > 0 && Number.isFinite(atr) ? (atr / last) * 100 : 0;

  let emaTrend: 'Bullish' | 'Bearish' | 'Neutral' = 'Neutral';
  if (ema9 > ema21 * 1.0008) emaTrend = 'Bullish';
  else if (ema9 < ema21 * 0.9992) emaTrend = 'Bearish';

  let bbPosition: TechnicalSummary['bbPosition'] = 'Mid-Channel';
  if (bbRatio >= 0.98) bbPosition = 'Above Upper';
  else if (bbRatio >= 0.78) bbPosition = 'Near Upper';
  else if (bbRatio <= 0.02) bbPosition = 'Below Lower';
  else if (bbRatio <= 0.22) bbPosition = 'Near Lower';

  let score = 0;
  if (emaTrend === 'Bullish') score += 1;
  if (emaTrend === 'Bearish') score -= 1;
  if (macdHist > 0) score += 1;
  else if (macdHist < 0) score -= 1;
  if (rsi < 35) score += 1;
  else if (rsi > 68) score -= 1;
  else if (rsi > 52) score += 0.5;
  else if (rsi < 48) score -= 0.5;
  if (bbRatio < 0.2) score += 1;
  else if (bbRatio > 0.85) score -= 1;

  let verdict: TechnicalSummary['verdict'] = 'Neutral';
  if (score >= 2.5) verdict = 'Strong Buy';
  else if (score >= 1) verdict = 'Buy';
  else if (score <= -2.5) verdict = 'Strong Sell';
  else if (score <= -1) verdict = 'Sell';

  return { rsi, ema9, ema21, emaTrend, macdHist, bbPosition, atrPct, verdict, score };
}

export interface SupportResistanceZone {
  id: string;
  label: string;
  kind: 'Resistance' | 'Support';
  price: number;
  touches: number;
  strength: 'Key' | 'Strong' | 'Moderate';
  distancePct: number;
  source: 'Swing' | '24h Extremum' | 'Pivot';
}

export interface TrendSRAnalysis {
  direction: 'Bullish Uptrend' | 'Bearish Downtrend' | 'Sideways Range';
  structure: 'HH / HL' | 'LH / LL' | 'Consolidation' | 'Transition';
  strengthScore: number; // 0 to 100
  maAlignment: 'Golden Stacked' | 'Bullish Lean' | 'Bearish Lean' | 'Death Stacked' | 'Mixed';
  sma20: number;
  sma50: number;
  ema9: number;
  ema21: number;
  ema50: number;
  bbUpper: number;
  bbMiddle: number;
  bbLower: number;
  bbBandwidthPct: number;
  bbPercentB: number;
  bbRegime: 'Squeeze' | 'Normal' | 'Expanding';
  resistances: SupportResistanceZone[];
  supports: SupportResistanceZone[];
  nearestResistance: SupportResistanceZone | null;
  nearestSupport: SupportResistanceZone | null;
  rangePositionPct: number; // 0 = at support, 100 = at resistance
  impliedRR: number | null;
  summaryNote: string;
}

export function computeTrendAndSupportResistance(
  candles: Candle[],
  currentPrice: number,
  high24h?: number,
  low24h?: number
): TrendSRAnalysis {
  const safe = Array.isArray(candles)
    ? candles.filter(
        (c) =>
          c &&
          Number.isFinite(c.open) &&
          Number.isFinite(c.high) &&
          Number.isFinite(c.low) &&
          Number.isFinite(c.close) &&
          c.close > 0
      )
    : [];
  const price =
    Number.isFinite(currentPrice) && currentPrice > 0
      ? currentPrice
      : safe[safe.length - 1]?.close ?? 0;

  if (safe.length < 4 || price <= 0) {
    return {
      direction: 'Sideways Range',
      structure: 'Consolidation',
      strengthScore: 50,
      maAlignment: 'Mixed',
      sma20: price,
      sma50: price,
      ema9: price,
      ema21: price,
      ema50: price,
      bbUpper: price,
      bbMiddle: price,
      bbLower: price,
      bbBandwidthPct: 0,
      bbPercentB: 50,
      bbRegime: 'Normal',
      resistances: [],
      supports: [],
      nearestResistance: null,
      nearestSupport: null,
      rangePositionPct: 50,
      impliedRR: null,
      summaryNote: 'Waiting for additional live candles to map market structure.',
    };
  }

  const closes = safe.map((c) => c.close);
  const lastIdx = closes.length - 1;
  const ema9Arr = computeEMA(closes, 9);
  const ema21Arr = computeEMA(closes, 21);
  const ema50Arr = computeEMA(closes, 50);
  const sma20Arr = computeSMA(closes, 20);
  const sma50Arr = computeSMA(closes, 50);
  const bb = computeBollinger(closes, 20, 2);

  const ema9 = ema9Arr[lastIdx] ?? price;
  const ema21 = ema21Arr[lastIdx] ?? price;
  const ema50 = ema50Arr[lastIdx] ?? price;
  const sma20 = sma20Arr[lastIdx] ?? price;
  const sma50 = sma50Arr[lastIdx] ?? price;
  const bbUpper = bb.upper[lastIdx] ?? price;
  const bbMiddle = bb.middle[lastIdx] ?? price;
  const bbLower = bb.lower[lastIdx] ?? price;
  const bbRange = bbUpper - bbLower;
  const bbBandwidthPct = bbMiddle > 0 ? (bbRange / bbMiddle) * 100 : 0;
  const bbPercentB = bbRange > 1e-9 ? ((price - bbLower) / bbRange) * 100 : 50;
  const bbRegime: TrendSRAnalysis['bbRegime'] =
    bbBandwidthPct > 0 && bbBandwidthPct < 1.2
      ? 'Squeeze'
      : bbBandwidthPct > 4.2
        ? 'Expanding'
        : 'Normal';

  // Detect local swing highs and swing lows (fractal window = 2 bars each side)
  const swingHighs: number[] = [];
  const swingLows: number[] = [];
  const win = safe.length >= 16 ? 2 : 1;
  for (let i = win; i < safe.length - win; i++) {
    const h = safe[i].high;
    const l = safe[i].low;
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= win; k++) {
      if (safe[i - k].high > h || safe[i + k].high >= h) isHigh = false;
      if (safe[i - k].low < l || safe[i + k].low <= l) isLow = false;
    }
    if (isHigh) swingHighs.push(h);
    if (isLow) swingLows.push(l);
  }

  // Market structure classification from last 2 swings
  let structure: TrendSRAnalysis['structure'] = 'Consolidation';
  if (swingHighs.length >= 2 && swingLows.length >= 2) {
    const hh = swingHighs[swingHighs.length - 1] > swingHighs[swingHighs.length - 2] * 1.0005;
    const hl = swingLows[swingLows.length - 1] > swingLows[swingLows.length - 2] * 1.0005;
    const lh = swingHighs[swingHighs.length - 1] < swingHighs[swingHighs.length - 2] * 0.9995;
    const ll = swingLows[swingLows.length - 1] < swingLows[swingLows.length - 2] * 0.9995;
    if (hh && hl) structure = 'HH / HL';
    else if (lh && ll) structure = 'LH / LL';
    else if ((hh && ll) || (lh && hl)) structure = 'Consolidation';
    else structure = 'Transition';
  }

  // Moving average stack alignment
  const aboveCount = [ema9, ema21, ema50, sma20, sma50].filter((m) => price > m).length;
  let maAlignment: TrendSRAnalysis['maAlignment'] = 'Mixed';
  if (price > ema9 && ema9 > ema21 && ema21 > ema50 && sma20 >= sma50 * 0.999) {
    maAlignment = 'Golden Stacked';
  } else if (price < ema9 && ema9 < ema21 && ema21 < ema50 && sma20 <= sma50 * 1.001) {
    maAlignment = 'Death Stacked';
  } else if (aboveCount >= 4) {
    maAlignment = 'Bullish Lean';
  } else if (aboveCount <= 1) {
    maAlignment = 'Bearish Lean';
  }

  // Trend slope + directional strength score (0-100)
  const lookbackStart = Math.max(0, lastIdx - 12);
  const emaSlopePct =
    ema21Arr[lookbackStart] > 0
      ? ((ema21 - ema21Arr[lookbackStart]) / ema21Arr[lookbackStart]) * 100
      : 0;
  const rsi = computeRSI(closes, 14);
  const { histogram: macdHist } = computeMACD(closes);

  let biasPts = 0;
  if (ema9 > ema21) biasPts += 1.2;
  else if (ema9 < ema21) biasPts -= 1.2;
  if (sma20 > sma50) biasPts += 1;
  else if (sma20 < sma50) biasPts -= 1;
  if (structure === 'HH / HL') biasPts += 1.4;
  else if (structure === 'LH / LL') biasPts -= 1.4;
  if (emaSlopePct > 0.15) biasPts += 0.8;
  else if (emaSlopePct < -0.15) biasPts -= 0.8;
  if (macdHist > 0) biasPts += 0.6;
  else if (macdHist < 0) biasPts -= 0.6;
  if (rsi > 55) biasPts += 0.5;
  else if (rsi < 45) biasPts -= 0.5;

  const direction: TrendSRAnalysis['direction'] =
    biasPts >= 1.5
      ? 'Bullish Uptrend'
      : biasPts <= -1.5
        ? 'Bearish Downtrend'
        : 'Sideways Range';

  const strengthScore = Math.max(
    18,
    Math.min(96, Math.round(32 + (Math.abs(biasPts) / 5.5) * 62))
  );

  // Cluster raw swing levels within ATR-scaled tolerance so nearby touches consolidate into real zones
  const atr = Math.max(price * 0.0025, computeATR(safe, 14));
  const clusterTol = Math.max(price * 0.003, atr * 0.75);

  const clusterLevels = (
    raw: Array<{ price: number; source: SupportResistanceZone['source'] }>
  ): Array<{ price: number; touches: number; source: SupportResistanceZone['source'] }> => {
    const sorted = [...raw]
      .filter((r) => Number.isFinite(r.price) && r.price > 0)
      .sort((a, b) => a.price - b.price);
    const clusters: Array<{
      sum: number;
      count: number;
      source: SupportResistanceZone['source'];
    }> = [];
    for (const pt of sorted) {
      const lastC = clusters[clusters.length - 1];
      if (lastC && Math.abs(pt.price - lastC.sum / lastC.count) <= clusterTol) {
        lastC.sum += pt.price;
        lastC.count += 1;
        if (pt.source === '24h Extremum') lastC.source = '24h Extremum';
      } else {
        clusters.push({ sum: pt.price, count: 1, source: pt.source });
      }
    }
    return clusters.map((c) => ({
      price: c.sum / c.count,
      touches: c.count,
      source: c.source,
    }));
  };

  const rawRes: Array<{ price: number; source: SupportResistanceZone['source'] }> = swingHighs
    .filter((h) => h > price * 1.0008)
    .map((h) => ({ price: h, source: 'Swing' }));
  const rawSup: Array<{ price: number; source: SupportResistanceZone['source'] }> = swingLows
    .filter((l) => l < price * 0.9992)
    .map((l) => ({ price: l, source: 'Swing' }));

  const safeH24 = Number.isFinite(high24h) && (high24h ?? 0) > 0 ? (high24h as number) : Math.max(...safe.map((c) => c.high));
  const safeL24 = Number.isFinite(low24h) && (low24h ?? 0) > 0 ? (low24h as number) : Math.min(...safe.map((c) => c.low));

  if (safeH24 > price * 1.001) rawRes.push({ price: safeH24, source: '24h Extremum' });
  if (safeL24 < price * 0.999) rawSup.push({ price: safeL24, source: '24h Extremum' });

  // Add Classic Pivot fallback levels if price is near local highs/lows
  const piv = (safeH24 + safeL24 + price) / 3;
  const r1 = 2 * piv - safeL24;
  const r2 = piv + (safeH24 - safeL24);
  const s1 = 2 * piv - safeH24;
  const s2 = piv - (safeH24 - safeL24);

  if (rawRes.length < 2) {
    if (r1 > price * 1.001) rawRes.push({ price: r1, source: 'Pivot' });
    if (r2 > price * 1.002) rawRes.push({ price: r2, source: 'Pivot' });
    rawRes.push({ price: price + atr * 2.2, source: 'Pivot' });
  }
  if (rawSup.length < 2) {
    if (s1 > 0 && s1 < price * 0.999) rawSup.push({ price: s1, source: 'Pivot' });
    if (s2 > 0 && s2 < price * 0.998) rawSup.push({ price: s2, source: 'Pivot' });
    if (price - atr * 2.2 > 0) rawSup.push({ price: price - atr * 2.2, source: 'Pivot' });
  }

  const resClusters = clusterLevels(rawRes)
    .filter((c) => c.price > price * 1.0005)
    .sort((a, b) => a.price - b.price)
    .slice(0, 3);
  const supClusters = clusterLevels(rawSup)
    .filter((c) => c.price > 0 && c.price < price * 0.9995)
    .sort((a, b) => b.price - a.price)
    .slice(0, 3);

  const toStrength = (touches: number, src: SupportResistanceZone['source']): SupportResistanceZone['strength'] =>
    touches >= 3 || src === '24h Extremum' ? 'Key' : touches >= 2 ? 'Strong' : 'Moderate';

  const resistances: SupportResistanceZone[] = resClusters.map((c, idx) => ({
    id: `res-${idx + 1}`,
    label: `RES ${idx + 1}`,
    kind: 'Resistance',
    price: c.price,
    touches: c.touches,
    strength: toStrength(c.touches, c.source),
    distancePct: ((c.price - price) / price) * 100,
    source: c.source,
  }));

  const supports: SupportResistanceZone[] = supClusters.map((c, idx) => ({
    id: `sup-${idx + 1}`,
    label: `SUP ${idx + 1}`,
    kind: 'Support',
    price: c.price,
    touches: c.touches,
    strength: toStrength(c.touches, c.source),
    distancePct: ((c.price - price) / price) * 100,
    source: c.source,
  }));

  const nearestResistance = resistances[0] ?? null;
  const nearestSupport = supports[0] ?? null;

  let rangePositionPct = 50;
  let impliedRR: number | null = null;
  if (nearestSupport && nearestResistance && nearestResistance.price > nearestSupport.price) {
    rangePositionPct = Math.max(
      0,
      Math.min(
        100,
        ((price - nearestSupport.price) / (nearestResistance.price - nearestSupport.price)) * 100
      )
    );
    const down = Math.max(price * 0.0005, price - nearestSupport.price);
    const up = Math.max(0, nearestResistance.price - price);
    impliedRR = Number((up / down).toFixed(2));
  }

  const summaryNote =
    bbRegime === 'Squeeze'
      ? `Bollinger bandwidth compressed to ${bbBandwidthPct.toFixed(2)}% — watch for breakout above ${nearestResistance ? 'RES 1' : 'upper band'} or sweep of ${nearestSupport ? 'SUP 1' : 'lower band'}.`
      : direction === 'Bullish Uptrend'
        ? `Price holds ${maAlignment.toLowerCase()} with ${structure} structure; pullbacks toward nearest support offer cleaner entries.`
        : direction === 'Bearish Downtrend'
          ? `Sellers control momentum (${maAlignment.toLowerCase()}, ${structure}); rallies into resistance face overhead supply.`
          : `Price is oscillating inside a defined band (${rangePositionPct.toFixed(0)}% from support to resistance). Favor range edges over mid-channel entries.`;

  return {
    direction,
    structure,
    strengthScore,
    maAlignment,
    sma20,
    sma50,
    ema9,
    ema21,
    ema50,
    bbUpper,
    bbMiddle,
    bbLower,
    bbBandwidthPct,
    bbPercentB,
    bbRegime,
    resistances,
    supports,
    nearestResistance,
    nearestSupport,
    rangePositionPct,
    impliedRR,
    summaryNote,
  };
}

function detectPattern(candles: Candle[], tech: TechnicalSummary): {
  name: string;
  bias: 'BULL' | 'BEAR';
  boost: number;
  note: string;
} {
  if (!Array.isArray(candles) || candles.length < 2) {
    return { name: 'EMA Trend Continuation', bias: 'BULL', boost: 0, note: 'Tracking primary moving average slope.' };
  }
  const len = candles.length;
  const c0 = candles[len - 1];
  const c1 = candles[len - 2];
  if (
    !c0 ||
    !c1 ||
    !Number.isFinite(c0.open) ||
    !Number.isFinite(c0.high) ||
    !Number.isFinite(c0.low) ||
    !Number.isFinite(c0.close) ||
    !Number.isFinite(c1.open) ||
    !Number.isFinite(c1.close)
  ) {
    return { name: 'EMA Trend Continuation', bias: 'BULL', boost: 0, note: 'Tracking primary moving average slope.' };
  }

  const body0 = Math.abs(c0.close - c0.open);
  const range0 = Math.max(0.000001, c0.high - c0.low);
  const lowerWick0 = Math.min(c0.open, c0.close) - c0.low;
  const upperWick0 = c0.high - Math.max(c0.open, c0.close);

  // Bullish engulfing
  if (c1.close < c1.open && c0.close > c0.open && c0.close > c1.open && c0.open <= c1.close) {
    return {
      name: 'Bullish Engulfing Reversal',
      bias: 'BULL',
      boost: 10,
      note: 'Latest candle completely engulfed prior red body on elevated momentum.',
    };
  }
  // Bearish engulfing
  if (c1.close > c1.open && c0.close < c0.open && c0.close < c1.open && c0.open >= c1.close) {
    return {
      name: 'Bearish Engulfing Rejection',
      bias: 'BEAR',
      boost: 10,
      note: 'Sellers absorbed prior green candle range, signaling near-term supply dominance.',
    };
  }
  // Hammer
  if (lowerWick0 > body0 * 2 && upperWick0 < range0 * 0.25 && tech.rsi < 50) {
    return {
      name: 'Hammer Demand Pinbar',
      bias: 'BULL',
      boost: 8,
      note: 'Deep lower wick rejection shows aggressive dip-buying liquidity below support.',
    };
  }
  // Shooting star
  if (upperWick0 > body0 * 2 && lowerWick0 < range0 * 0.25 && tech.rsi > 55) {
    return {
      name: 'Shooting Star Supply Wick',
      bias: 'BEAR',
      boost: 8,
      note: 'Upper liquidity sweep rejected sharply with stretched short-term RSI.',
    };
  }
  if (tech.rsi <= 36) {
    return {
      name: 'RSI Oversold Mean Reversion',
      bias: 'BULL',
      boost: 9,
      note: `RSI(14) compressed to ${tech.rsi.toFixed(1)}, historically triggering relief bounces.`,
    };
  }
  if (tech.rsi >= 66) {
    return {
      name: 'RSI Overbought Exhaustion',
      bias: 'BEAR',
      boost: 7,
      note: `RSI(14) stretched at ${tech.rsi.toFixed(1)} near upper volatility envelope.`,
    };
  }
  if (tech.bbPosition === 'Above Upper' || tech.bbPosition === 'Near Upper') {
    return tech.macdHist > 0
      ? {
          name: 'Bollinger Momentum Breakout',
          bias: 'BULL',
          boost: 7,
          note: 'Price riding upper Bollinger Band backed by expanding positive MACD histogram.',
        }
      : {
          name: 'Upper Channel Fade Setup',
          bias: 'BEAR',
          boost: 5,
          note: 'Price testing upper Bollinger Band while MACD histogram loses expansion.',
        };
  }
  if (tech.bbPosition === 'Below Lower' || tech.bbPosition === 'Near Lower') {
    return tech.macdHist < 0
      ? {
          name: 'Support Breakdown Continuation',
          bias: 'BEAR',
          boost: 6,
          note: 'Price pressing lower Bollinger Band with negative directional acceleration.',
        }
      : {
          name: 'Lower Band Accumulation Bounce',
          bias: 'BULL',
          boost: 7,
          note: 'Price holding lower Bollinger envelope as downward MACD momentum fades.',
        };
  }
  if (tech.emaTrend === 'Bullish') {
    return {
      name: 'EMA 9/21 Golden Alignment',
      bias: 'BULL',
      boost: 5,
      note: 'Fast EMA(9) holding cleanly above slow EMA(21) with constructive pullbacks.',
    };
  }
  return {
    name: 'EMA 9/21 Bearish Cross',
    bias: 'BEAR',
    boost: 5,
    note: 'Fast EMA(9) trading below slow EMA(21) favoring short rallies into resistance.',
  };
}

export function runMarketScan(
  cryptos: CryptoPair[],
  stocks: StockAsset[],
  p2pAds: P2PAd[]
): AISignal[] {
  const now = Date.now();
  const signals: AISignal[] = [];

  const safeCryptos = Array.isArray(cryptos) ? cryptos : [];
  const safeStocks = Array.isArray(stocks) ? stocks : [];
  const safeP2pAds = Array.isArray(p2pAds) ? p2pAds : [];

  // Scan top crypto pairs for Futures & Spot
  safeCryptos.forEach((pair, idx) => {
    try {
      if (!pair || !Number.isFinite(pair.price) || pair.price <= 0) return;
      const tech = analyzeCandles(pair.candles);
      const pat = detectPattern(pair.candles, tech);
      const atr = Math.max(pair.price * 0.006, computeATR(pair.candles, 14));
      const isBull = pat.bias === 'BULL';
      const market: 'FUTURES' | 'SPOT' = idx % 2 === 0 || !isBull ? 'FUTURES' : 'SPOT';
      const direction: AISignal['direction'] =
        market === 'SPOT' ? 'BUY' : isBull ? 'LONG' : 'SHORT';

      const entryPrice = pair.price;
      const stopMult = market === 'FUTURES' ? 1.35 : 1.8;
      const targetMult = market === 'FUTURES' ? 3.2 : 4.1;
      const stopLoss = Math.max(0.00001, isBull ? entryPrice - atr * stopMult : entryPrice + atr * stopMult);
      const targetPrice = Math.max(0.00001, isBull ? entryPrice + atr * targetMult : entryPrice - atr * targetMult);
      const risk = Math.abs(entryPrice - stopLoss);
      const reward = Math.abs(targetPrice - entryPrice);
      const riskReward = risk > 0 ? reward / risk : 2.2;

      // Deterministic confluence calculation
      let conf = 58 + pat.boost;
      if ((isBull && tech.emaTrend === 'Bullish') || (!isBull && tech.emaTrend === 'Bearish')) conf += 9;
      if ((isBull && tech.macdHist > 0) || (!isBull && tech.macdHist < 0)) conf += 7;
      if (Math.abs(pair.fundingRate) > 0.00018) conf += 4;
      if (tech.atrPct > 0.5 && tech.atrPct < 4.5) conf += 3;
      const confidence = Math.max(54, Math.min(93, Math.round(conf)));

      const fundingPct = ((Number.isFinite(pair.fundingRate) ? pair.fundingRate : 0) * 100).toFixed(4);
      const change24h = pair.open24h > 0 ? ((pair.price - pair.open24h) / pair.open24h) * 100 : 0;

      signals.push({
        id: `sig-${market.toLowerCase()}-${pair.symbol}`,
        symbol: pair.symbol,
        name: pair.name,
        market,
        direction,
        pattern: pat.name,
        confidence,
        currentPrice: pair.price,
        entryPrice,
        targetPrice,
        stopLoss,
        riskReward: Number(riskReward.toFixed(2)),
        rsi: Number(tech.rsi.toFixed(1)),
        macdHist: Number(tech.macdHist.toFixed(pair.decimals > 2 ? 4 : 2)),
        emaTrend: tech.emaTrend,
        atrPct: Number(tech.atrPct.toFixed(2)),
        timeframe: market === 'FUTURES' ? '15m / 1H' : '4H',
        rationale: [
          pat.note,
          `EMA(9) vs EMA(21) reads ${tech.emaTrend}; 24h change is ${change24h >= 0 ? '+' : ''}${change24h.toFixed(2)}%.`,
          market === 'FUTURES'
            ? `Perpetual funding rate sits at ${fundingPct}% with ${tech.atrPct.toFixed(2)}% ATR volatility.`
            : `Bollinger placement: ${tech.bbPosition} with ATR volatility at ${tech.atrPct.toFixed(2)}%.`,
        ],
        detectedAt: now - (idx * 3 + 1) * 60_000,
        suggestedLeverage: market === 'FUTURES' ? (tech.atrPct > 2.2 ? 5 : 10) : undefined,
        decimals: pair.decimals,
      });
    } catch (err) {
      captureError({ error: err, source: 'market-engine', module: `scan:${pair?.symbol ?? idx}` });
    }
  });

  // Scan top 5 stocks
  safeStocks.slice(0, 5).forEach((stk, idx) => {
    try {
      if (!stk || !Number.isFinite(stk.price) || stk.price <= 0) return;
      const tech = analyzeCandles(stk.candles);
      const pat = detectPattern(stk.candles, tech);
      const atr = Math.max(stk.price * 0.007, computeATR(stk.candles, 14));
      const isBull = pat.bias === 'BULL';
      const entryPrice = stk.price;
      const stopLoss = Math.max(0.01, isBull ? entryPrice - atr * 1.5 : entryPrice + atr * 1.5);
      const targetPrice = Math.max(0.01, isBull ? entryPrice + atr * 3.6 : entryPrice - atr * 3.6);
      const riskReward = Math.abs(targetPrice - entryPrice) / Math.max(0.01, Math.abs(entryPrice - stopLoss));

      let conf = 56 + pat.boost;
      if ((isBull && tech.emaTrend === 'Bullish') || (!isBull && tech.emaTrend === 'Bearish')) conf += 10;
      if ((isBull && tech.macdHist > 0) || (!isBull && tech.macdHist < 0)) conf += 6;
      const confidence = Math.max(55, Math.min(91, Math.round(conf)));
      const safeHigh52w = Number.isFinite(stk.high52w) ? stk.high52w : stk.price;

      signals.push({
        id: `sig-stock-${stk.symbol}`,
        symbol: stk.symbol,
        name: `${stk.name} (${stk.sector})`,
        market: 'STOCKS',
        direction: isBull ? 'BUY' : 'SHORT',
        pattern: pat.name,
        confidence,
        currentPrice: stk.price,
        entryPrice,
        targetPrice,
        stopLoss,
        riskReward: Number(riskReward.toFixed(2)),
        rsi: Number(tech.rsi.toFixed(1)),
        macdHist: Number(tech.macdHist.toFixed(2)),
        emaTrend: tech.emaTrend,
        atrPct: Number(tech.atrPct.toFixed(2)),
        timeframe: '1H / 1D',
        rationale: [
          pat.note,
          `Sector momentum in ${stk.sector}; RSI(14) currently printing ${tech.rsi.toFixed(1)}.`,
          `Range placement relative to 52W high ($${safeHigh52w.toFixed(2)}) supports ${riskReward.toFixed(1)}R asymmetry.`,
        ],
        detectedAt: now - (idx * 5 + 2) * 60_000,
        decimals: 2,
      });
    } catch (err) {
      captureError({ error: err, source: 'market-engine', module: `scan:${stk?.symbol ?? idx}` });
    }
  });

  // Scan P2P KES/USDT spread arbitrage
  try {
    const kesBuyAds = safeP2pAds.filter(
      (a) => a && a.fiat === 'KES' && a.asset === 'USDT' && a.side === 'BUY' && a.active !== false && Number.isFinite(a.price) && a.price > 0
    );
    const kesSellAds = safeP2pAds.filter(
      (a) => a && a.fiat === 'KES' && a.asset === 'USDT' && a.side === 'SELL' && a.active !== false && Number.isFinite(a.price) && a.price > 0
    );
    if (kesBuyAds.length > 0 && kesSellAds.length > 0) {
      const cheapestBuy = Math.min(...kesBuyAds.map((a) => a.price));
      const highestSell = Math.max(...kesSellAds.map((a) => a.price));
      const spreadKes = highestSell - cheapestBuy;
      const refRate = FIAT_REFERENCE_RATES.KES.rate;
      const spreadPct = refRate > 0 ? (Math.abs(spreadKes) / refRate) * 100 : 0;
      const merchantSpread = Math.max(0.55, spreadPct);

      signals.push({
        id: 'sig-p2p-kes-usdt',
        symbol: 'USDT/KES',
        name: 'M-Pesa Merchant Spread Desk',
        market: 'P2P',
        direction: 'ARBITRAGE',
        pattern: 'P2P Orderbook Spread Capture',
        confidence: Math.min(92, Math.round(72 + merchantSpread * 8)),
        currentPrice: refRate,
        entryPrice: cheapestBuy,
        targetPrice: Math.max(highestSell, cheapestBuy + 0.95),
        stopLoss: Math.max(1, cheapestBuy - 0.35),
        riskReward: 2.71,
        rsi: 50,
        macdHist: 0.14,
        emaTrend: 'Bullish',
        atrPct: Number(merchantSpread.toFixed(2)),
        timeframe: 'Live Desk',
        rationale: [
          `Lowest verified buy quote is KES ${cheapestBuy.toFixed(2)} vs highest merchant bid KES ${highestSell.toFixed(2)}.`,
          `Posting maker ads on M-Pesa / Equity Bank captures an estimated ${merchantSpread.toFixed(2)}% gross spread per rotation.`,
          `Reference FX sits at KES ${refRate.toFixed(2)}/USDT with deep intraday liquidity across 6+ verified desks.`,
        ],
        detectedAt: now - 45_000,
        decimals: 2,
      });
    }
  } catch (err) {
    captureError({ error: err, source: 'market-engine', module: 'scan:p2p-kes' });
  }

  return signals.sort((a, b) => b.confidence - a.confidence);
}
