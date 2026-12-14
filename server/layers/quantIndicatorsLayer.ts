// ============================================================================
// QUANTITATIVE PRO INDICATORS ENGINE CORE
// Pure, deterministic multi-timeframe quantitative technical analysis math
// shared across Futures Engine, Stock Engine, and Spot Engine (<1ms compute).
// ============================================================================

import type { LiveKlineItem } from './marketDataLayer.ts';

export type IndicatorDirection = 'LONG' | 'SHORT' | 'NEUTRAL';

export function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function roundTo(val: number, digits = 4): number {
  if (!Number.isFinite(val)) return 0;
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

export function formatPriceSmart(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  if (price >= 1000) return roundTo(price, 2);
  if (price >= 10) return roundTo(price, 3);
  if (price >= 1) return roundTo(price, 4);
  return roundTo(price, 5);
}

export function computeEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i += 1) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

export function computeSma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const slice = values.slice(-Math.min(period, values.length));
  return slice.reduce((acc, v) => acc + v, 0) / slice.length;
}

export function computeRsi(closes: number[], period = 14): number {
  if (closes.length < period + 2) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
  }
  if (avgLoss <= 1e-12) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function computeMacd(closes: number[]): {
  macd: number;
  signal: number;
  hist: number;
  prevHist: number;
} {
  if (closes.length < 30) return { macd: 0, signal: 0, hist: 0, prevHist: 0 };
  const ema12 = computeEmaSeries(closes, 12);
  const ema26 = computeEmaSeries(closes, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]);
  const signalLine = computeEmaSeries(macdLine, 9);
  const last = macdLine.length - 1;
  const prev = Math.max(0, last - 1);
  return {
    macd: macdLine[last],
    signal: signalLine[last],
    hist: macdLine[last] - signalLine[last],
    prevHist: macdLine[prev] - signalLine[prev],
  };
}

export function computeAtr(klines: LiveKlineItem[], period = 14): number {
  if (klines.length < 3) return 0;
  const trs: number[] = [];
  for (let i = 1; i < klines.length; i += 1) {
    const cur = klines[i];
    const prevClose = klines[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
    trs.push(tr);
  }
  if (trs.length < period) return computeSma(trs, trs.length);
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i += 1) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

export function computeAdx(klines: LiveKlineItem[], period = 14): { adx: number; plusDi: number; minusDi: number } {
  if (klines.length < period * 2 + 2) return { adx: 18, plusDi: 20, minusDi: 20 };
  const trs: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];
  for (let i = 1; i < klines.length; i += 1) {
    const h = klines[i].high;
    const l = klines[i].low;
    const ph = klines[i - 1].high;
    const pl = klines[i - 1].low;
    const pc = klines[i - 1].close;
    const up = h - ph;
    const dn = pl - l;
    plusDm.push(up > dn && up > 0 ? up : 0);
    minusDm.push(dn > up && dn > 0 ? dn : 0);
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }

  let sTr = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let sPlus = plusDm.slice(0, period).reduce((a, b) => a + b, 0);
  let sMinus = minusDm.slice(0, period).reduce((a, b) => a + b, 0);
  const dxArr: number[] = [];

  for (let i = period; i < trs.length; i += 1) {
    sTr = sTr - sTr / period + trs[i];
    sPlus = sPlus - sPlus / period + plusDm[i];
    sMinus = sMinus - sMinus / period + minusDm[i];
    const pdi = sTr > 0 ? (100 * sPlus) / sTr : 0;
    const mdi = sTr > 0 ? (100 * sMinus) / sTr : 0;
    const denom = pdi + mdi;
    dxArr.push(denom > 0 ? (100 * Math.abs(pdi - mdi)) / denom : 0);
  }

  if (dxArr.length === 0) return { adx: 18, plusDi: 20, minusDi: 20 };
  let adx = dxArr.slice(0, Math.min(period, dxArr.length)).reduce((a, b) => a + b, 0) / Math.min(period, dxArr.length);
  for (let i = period; i < dxArr.length; i += 1) {
    adx = (adx * (period - 1) + dxArr[i]) / period;
  }
  const plusDi = sTr > 0 ? (100 * sPlus) / sTr : 0;
  const minusDi = sTr > 0 ? (100 * sMinus) / sTr : 0;
  return { adx, plusDi, minusDi };
}

export function computeVwapWithZ(klines: LiveKlineItem[], lookback = 24): { vwap: number; zScore: number } {
  const slice = klines.slice(-Math.min(lookback, klines.length));
  if (slice.length === 0) return { vwap: 0, zScore: 0 };
  let pv = 0;
  let v = 0;
  const typicals: number[] = [];
  for (const k of slice) {
    const typical = (k.high + k.low + k.close) / 3;
    typicals.push(typical);
    const vol = Math.max(0, k.volume);
    pv += typical * vol;
    v += vol;
  }
  const vwap = v > 0 ? pv / v : slice[slice.length - 1].close;
  const variance =
    typicals.reduce((acc, t) => acc + (t - vwap) ** 2, 0) / Math.max(1, typicals.length);
  const stdDev = Math.sqrt(variance);
  const lastPrice = slice[slice.length - 1].close;
  const zScore = stdDev > 1e-12 ? (lastPrice - vwap) / stdDev : 0;
  return { vwap, zScore };
}

export function computeStochRsi(closes: number[], rsiPeriod = 14, stochPeriod = 14): { k: number; d: number } {
  if (closes.length < rsiPeriod + stochPeriod + 6) return { k: 50, d: 50 };
  const rsiSeries: number[] = [];
  for (let end = rsiPeriod + 2; end <= closes.length; end += 1) {
    rsiSeries.push(computeRsi(closes.slice(0, end), rsiPeriod));
  }
  if (rsiSeries.length < stochPeriod) return { k: 50, d: 50 };
  const rawK: number[] = [];
  for (let i = stochPeriod - 1; i < rsiSeries.length; i += 1) {
    const win = rsiSeries.slice(i - stochPeriod + 1, i + 1);
    const lo = Math.min(...win);
    const hi = Math.max(...win);
    const k = hi - lo > 1e-9 ? ((rsiSeries[i] - lo) / (hi - lo)) * 100 : 50;
    rawK.push(k);
  }
  const kSmooth: number[] = [];
  for (let i = 0; i < rawK.length; i += 1) {
    const sl = rawK.slice(Math.max(0, i - 2), i + 1);
    kSmooth.push(sl.reduce((a, b) => a + b, 0) / sl.length);
  }
  const dSlice = kSmooth.slice(-3);
  const kVal = kSmooth[kSmooth.length - 1] ?? 50;
  const dVal = dSlice.length > 0 ? dSlice.reduce((a, b) => a + b, 0) / dSlice.length : kVal;
  return { k: kVal, d: dVal };
}

export function computeBollingerBands(closes: number[], period = 20, mult = 2): {
  upper: number;
  mid: number;
  lower: number;
  widthPct: number;
  positionPct: number;
  squeeze: boolean;
} {
  if (closes.length < period) {
    const p = closes[closes.length - 1] ?? 0;
    return { upper: p, mid: p, lower: p, widthPct: 1, positionPct: 50, squeeze: false };
  }
  const widths: number[] = [];
  const startIdx = Math.max(period, closes.length - 18);
  for (let end = startIdx; end <= closes.length; end += 1) {
    const win = closes.slice(end - period, end);
    const mean = win.reduce((a, b) => a + b, 0) / period;
    const std = Math.sqrt(win.reduce((a, b) => a + (b - mean) ** 2, 0) / period);
    widths.push(mean > 0 ? ((std * mult * 2) / mean) * 100 : 0);
  }
  const win = closes.slice(-period);
  const mid = win.reduce((a, b) => a + b, 0) / period;
  const std = Math.sqrt(win.reduce((a, b) => a + (b - mid) ** 2, 0) / period);
  const upper = mid + std * mult;
  const lower = mid - std * mult;
  const last = closes[closes.length - 1];
  const widthPct = mid > 0 ? ((upper - lower) / mid) * 100 : 0;
  const positionPct = upper > lower ? clampNum(((last - lower) / (upper - lower)) * 100, 0, 100, 50) : 50;
  const avgWidth = widths.length > 0 ? widths.reduce((a, b) => a + b, 0) / widths.length : widthPct;
  const squeeze = widthPct > 0 && widthPct <= Math.min(2.2, avgWidth * 0.78);
  return { upper, mid, lower, widthPct, positionPct, squeeze };
}

export function computeObvSlopePct(klines: LiveKlineItem[], lookback = 16): number {
  if (klines.length < lookback + 2) return 0;
  const slice = klines.slice(-lookback - 1);
  let obv = 0;
  const obvSeries: number[] = [0];
  let volSum = 0;
  for (let i = 1; i < slice.length; i += 1) {
    const cur = slice[i];
    const prev = slice[i - 1];
    volSum += Math.max(0, cur.volume);
    if (cur.close > prev.close) obv += cur.volume;
    else if (cur.close < prev.close) obv -= cur.volume;
    obvSeries.push(obv);
  }
  const avgVol = volSum / Math.max(1, slice.length - 1);
  if (avgVol <= 1e-12) return 0;
  const firstHalf = obvSeries.slice(0, Math.floor(obvSeries.length / 2));
  const secondHalf = obvSeries.slice(Math.floor(obvSeries.length / 2));
  const avg1 = firstHalf.reduce((a, b) => a + b, 0) / Math.max(1, firstHalf.length);
  const avg2 = secondHalf.reduce((a, b) => a + b, 0) / Math.max(1, secondHalf.length);
  return clampNum(((avg2 - avg1) / (avgVol * Math.max(1, firstHalf.length))) * 100, -100, 100, 0);
}

export function computeSupportResistance(
  k1h: LiveKlineItem[],
  k4h: LiveKlineItem[],
  price: number,
  direction: IndicatorDirection,
  slDist: number
): {
  nearestSupport: number;
  nearestResistance: number;
  distToSupportPct: number;
  distToResistancePct: number;
  srHeadroomRatio: number;
} {
  const levels: number[] = [];
  const collectSwings = (bars: LiveKlineItem[]) => {
    const recent = bars.slice(-48);
    for (let i = 2; i < recent.length - 2; i += 1) {
      const b = recent[i];
      if (
        b.high >= recent[i - 1].high &&
        b.high >= recent[i - 2].high &&
        b.high >= recent[i + 1].high &&
        b.high >= recent[i + 2].high
      ) {
        levels.push(b.high);
      }
      if (
        b.low <= recent[i - 1].low &&
        b.low <= recent[i - 2].low &&
        b.low <= recent[i + 1].low &&
        b.low <= recent[i + 2].low
      ) {
        levels.push(b.low);
      }
    }
  };
  collectSwings(k1h);
  collectSwings(k4h);

  const supportsBelow = levels.filter((l) => l < price * 0.9985).sort((a, b) => b - a);
  const resistsAbove = levels.filter((l) => l > price * 1.0015).sort((a, b) => a - b);

  const fallbackSup = Math.min(...k1h.slice(-24).map((k) => k.low), price * 0.985);
  const fallbackRes = Math.max(...k1h.slice(-24).map((k) => k.high), price * 1.015);

  const nearestSupport = formatPriceSmart(supportsBelow[0] ?? fallbackSup);
  const nearestResistance = formatPriceSmart(resistsAbove[0] ?? fallbackRes);
  const distToSupportPct = price > 0 ? Math.max(0.1, ((price - nearestSupport) / price) * 100) : 1.5;
  const distToResistancePct = price > 0 ? Math.max(0.1, ((nearestResistance - price) / price) * 100) : 1.5;

  const slPct = price > 0 ? Math.max(0.2, (slDist / price) * 100) : 1.0;
  const headroomPct =
    direction === 'LONG'
      ? distToResistancePct
      : direction === 'SHORT'
        ? distToSupportPct
        : Math.min(distToResistancePct, distToSupportPct);
  const srHeadroomRatio = roundTo(headroomPct / slPct, 2);

  return {
    nearestSupport,
    nearestResistance,
    distToSupportPct: roundTo(distToSupportPct, 2),
    distToResistancePct: roundTo(distToResistancePct, 2),
    srHeadroomRatio,
  };
}

export function classifyTfTrend(klines: LiveKlineItem[]): {
  direction: IndicatorDirection;
  emaFast: number;
  emaMid: number;
  emaSlow: number;
  slopePct: number;
  rsi: number;
} {
  const closes = klines.map((k) => k.close);
  if (closes.length < 25) {
    const p = closes[closes.length - 1] ?? 0;
    return { direction: 'NEUTRAL', emaFast: p, emaMid: p, emaSlow: p, slopePct: 0, rsi: 50 };
  }
  const e9 = computeEmaSeries(closes, 9);
  const e21 = computeEmaSeries(closes, 21);
  const e55 = computeEmaSeries(closes, Math.min(55, closes.length - 1));
  const last = closes.length - 1;
  const prev3 = Math.max(0, last - 3);
  const emaFast = e9[last];
  const emaMid = e21[last];
  const emaSlow = e55[last];
  const price = closes[last];
  const slopePct = e21[prev3] > 0 ? ((emaMid - e21[prev3]) / e21[prev3]) * 100 : 0;
  const rsi = computeRsi(closes, 14);

  if (price > emaFast && emaFast > emaMid && emaMid >= emaSlow * 0.999 && slopePct > -0.02) {
    return { direction: 'LONG', emaFast, emaMid, emaSlow, slopePct, rsi };
  }
  if (price < emaFast && emaFast < emaMid && emaMid <= emaSlow * 1.001 && slopePct < 0.02) {
    return { direction: 'SHORT', emaFast, emaMid, emaSlow, slopePct, rsi };
  }
  if (price > emaMid && emaMid > emaSlow && rsi >= 52) {
    return { direction: 'LONG', emaFast, emaMid, emaSlow, slopePct, rsi };
  }
  if (price < emaMid && emaMid < emaSlow && rsi <= 48) {
    return { direction: 'SHORT', emaFast, emaMid, emaSlow, slopePct, rsi };
  }
  return { direction: 'NEUTRAL', emaFast, emaMid, emaSlow, slopePct, rsi };
}
