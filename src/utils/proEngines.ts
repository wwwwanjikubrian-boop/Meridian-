import { Candle, CryptoPair, StockAsset } from '../types/trading';

function calcEMA(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function calcRSI(values: number[], period = 14): number[] {
  const n = values.length;
  if (n === 0) return [];
  const out = new Array<number>(n).fill(50);
  if (n <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff > 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function calcBollinger(values: number[], period = 20, mult = 2): { upper: number[]; middle: number[]; lower: number[] } {
  const upper: number[] = [];
  const middle: number[] = [];
  const lower: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const start = Math.max(0, i - period + 1);
    const slice = values.slice(start, i + 1);
    const mean = slice.reduce((s, v) => s + v, 0) / slice.length;
    const variance = slice.reduce((s, v) => s + (v - mean) ** 2, 0) / slice.length;
    const std = Math.sqrt(variance);
    middle.push(mean);
    upper.push(mean + mult * std);
    lower.push(mean - mult * std);
  }
  return { upper, middle, lower };
}

// ============================================================
// 1. Automatic Local-Time Economic Calendar Engine
// ============================================================

export type CalendarImpact = 'HIGH' | 'MEDIUM' | 'LOW';
export type CalendarRegion = 'USD' | 'KES' | 'EUR' | 'GBP' | 'CRYPTO';

export interface EconomicCalendarEvent {
  id: string;
  timestamp: number; // epoch ms — always rendered in user's browser local time
  title: string;
  region: CalendarRegion;
  country: string;
  impact: CalendarImpact;
  category: 'Inflation' | 'Central Bank' | 'Labor' | 'Growth' | 'Crypto Funding' | 'Liquidity';
  forecast: string;
  previous: string;
  actual?: string;
  affectedAssets: string[];
  jumpModule: 'futures' | 'spot' | 'stocks' | 'p2p';
  jumpSymbol?: string;
  note: string;
  isLiveExchangeEvent?: boolean;
}

export function formatCountdown(diffMs: number): string {
  if (!Number.isFinite(diffMs)) return '—';
  if (diffMs <= 0) {
    const agoMin = Math.floor(Math.abs(diffMs) / 60_000);
    if (agoMin < 1) return 'Just released';
    if (agoMin < 60) return `${agoMin}m ago`;
    const agoH = Math.floor(agoMin / 60);
    if (agoH < 24) return `${agoH}h ${agoMin % 60}m ago`;
    return `${Math.floor(agoH / 24)}d ago`;
  }
  const totalSec = Math.floor(diffMs / 1000);
  const d = Math.floor(totalSec / 86_400);
  const h = Math.floor((totalSec % 86_400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `in ${d}d ${h}h ${m}m`;
  if (h > 0) return `in ${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  return `in ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

function getNextUtcFundingSlots(nowMs: number, liveNextFundingMs?: number | null): number[] {
  const slots: number[] = [];
  if (liveNextFundingMs && Number.isFinite(liveNextFundingMs) && liveNextFundingMs > nowMs - 60_000) {
    slots.push(liveNextFundingMs - 8 * 3600_000);
    slots.push(liveNextFundingMs);
    slots.push(liveNextFundingMs + 8 * 3600_000);
    slots.push(liveNextFundingMs + 16 * 3600_000);
    return slots;
  }
  const d = new Date(nowMs);
  const baseUtcDay = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0);
  for (let offsetHours = -8; offsetHours <= 40; offsetHours += 8) {
    const ts = baseUtcDay + offsetHours * 3600_000;
    if (ts >= nowMs - 8 * 3600_000 && slots.length < 4) {
      slots.push(ts);
    }
  }
  return slots;
}

function utcAnchor(baseDayStartUtc: number, dayOffset: number, utcHour: number, utcMin = 0): number {
  return baseDayStartUtc + dayOffset * 86_400_000 + utcHour * 3600_000 + utcMin * 60_000;
}

/**
 * Generates an automatic rolling economic & Binance funding schedule.
 * Every timestamp is standard epoch ms anchored to real UTC market schedules
 * (NY 13:30 UTC, Nairobi CBK/KNBS 07:00-14:00 UTC, ECB 13:15 UTC, Binance 00/08/16 UTC)
 * so browsers automatically render every event in the user's local timezone.
 */
export function buildLocalEconomicCalendar(
  nowMs: number,
  liveNextFundingMs?: number | null,
  btcFundingRate?: number
): EconomicCalendarEvent[] {
  const nowDate = new Date(nowMs);
  const utcDayStart = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate(), 0, 0, 0, 0);
  const fundingSlots = getNextUtcFundingSlots(nowMs, liveNextFundingMs);
  const fundingLabel =
    btcFundingRate !== undefined && Number.isFinite(btcFundingRate)
      ? `${btcFundingRate >= 0 ? '+' : ''}${(btcFundingRate * 100).toFixed(4)}%`
      : '+0.0100%';

  const events: EconomicCalendarEvent[] = [];

  fundingSlots.forEach((ts, idx) => {
    const elapsed = ts <= nowMs;
    const utcH = String(new Date(ts).getUTCHours()).padStart(2, '0');
    events.push({
      id: `bn-funding-${ts}`,
      timestamp: ts,
      title: `Binance USDT-M 8h Funding Settlement (${utcH}:00 UTC)`,
      region: 'CRYPTO',
      country: 'Binance Global',
      impact: Math.abs(btcFundingRate ?? 0.0001) >= 0.00025 ? 'HIGH' : 'MEDIUM',
      category: 'Crypto Funding',
      forecast: fundingLabel,
      previous: '+0.0098%',
      actual: elapsed ? fundingLabel : undefined,
      affectedAssets: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
      jumpModule: 'futures',
      jumpSymbol: 'BTCUSDT',
      note:
        idx === 1 && liveNextFundingMs
          ? 'Exact next settlement synced directly from live Binance Futures premiumIndex.'
          : 'Recurring 8-hour perpetual swap funding window paid directly between longs and shorts.',
      isLiveExchangeEvent: true,
    });
  });

  const macroTemplates: Array<Omit<EconomicCalendarEvent, 'id' | 'timestamp' | 'actual'> & {
    dayOffset: number;
    utcHour: number;
    utcMin: number;
    actualIfElapsed: string;
  }> = [
    {
      dayOffset: 0,
      utcHour: 7,
      utcMin: 0,
      title: 'CBK Kenya Daily Interbank & Mean FX Rate Fixing',
      region: 'KES',
      country: 'Kenya',
      impact: 'MEDIUM',
      category: 'Liquidity',
      forecast: '129.35 KES',
      previous: '129.48 KES',
      actualIfElapsed: '129.40 KES',
      affectedAssets: ['USDT/KES', 'BTC/KES'],
      jumpModule: 'p2p',
      note: 'Guides Nairobi bank wire & M-Pesa USDT P2P desk mid-market benchmarks.',
    },
    {
      dayOffset: 0,
      utcHour: 10,
      utcMin: 0,
      title: 'Eurozone Core CPI Flash Estimate (YoY)',
      region: 'EUR',
      country: 'Eurozone',
      impact: 'HIGH',
      category: 'Inflation',
      forecast: '2.6%',
      previous: '2.7%',
      actualIfElapsed: '2.6%',
      affectedAssets: ['BTCUSDT', 'EUR/USDT'],
      jumpModule: 'spot',
      jumpSymbol: 'BTCUSDT',
      note: 'Moves DXY and global liquidity expectations across spot crypto pairs.',
    },
    {
      dayOffset: 0,
      utcHour: 13,
      utcMin: 30,
      title: 'US Initial Jobless Claims',
      region: 'USD',
      country: 'United States',
      impact: 'HIGH',
      category: 'Labor',
      forecast: '218K',
      previous: '214K',
      actualIfElapsed: '219K',
      affectedAssets: ['BTCUSDT', 'SPY', 'QQQ'],
      jumpModule: 'futures',
      jumpSymbol: 'BTCUSDT',
      note: 'High short-term intraday volatility at New York pre-market open.',
    },
    {
      dayOffset: 0,
      utcHour: 14,
      utcMin: 45,
      title: 'US S&P Global Services PMI',
      region: 'USD',
      country: 'United States',
      impact: 'MEDIUM',
      category: 'Growth',
      forecast: '55.4',
      previous: '55.0',
      actualIfElapsed: '55.6',
      affectedAssets: ['SPY', 'NVDA', 'ETHUSDT'],
      jumpModule: 'stocks',
      jumpSymbol: 'SPY',
      note: 'Tracks US risk-on sentiment across tech equities and large-cap altcoins.',
    },
    {
      dayOffset: 0,
      utcHour: 18,
      utcMin: 0,
      title: 'US 10-Year Treasury Note Auction',
      region: 'USD',
      country: 'United States',
      impact: 'LOW',
      category: 'Liquidity',
      forecast: '4.18%',
      previous: '4.22%',
      actualIfElapsed: '4.17%',
      affectedAssets: ['QQQ', 'BTCUSDT'],
      jumpModule: 'stocks',
      jumpSymbol: 'QQQ',
      note: 'Tail yields affect dollar strength and leveraged perpetual positioning.',
    },
    {
      dayOffset: 1,
      utcHour: 7,
      utcMin: 0,
      title: 'UK Monthly GDP & Industrial Output (MoM)',
      region: 'GBP',
      country: 'United Kingdom',
      impact: 'MEDIUM',
      category: 'Growth',
      forecast: '0.2%',
      previous: '0.1%',
      actualIfElapsed: '0.2%',
      affectedAssets: ['ETHUSDT', 'BNBUSDT'],
      jumpModule: 'spot',
      jumpSymbol: 'ETHUSDT',
      note: 'Sets early European session tone for crypto & equities.',
    },
    {
      dayOffset: 1,
      utcHour: 11,
      utcMin: 0,
      title: 'KNBS Kenya Monthly CPI / Inflation Release (YoY)',
      region: 'KES',
      country: 'Kenya',
      impact: 'HIGH',
      category: 'Inflation',
      forecast: '3.4%',
      previous: '3.6%',
      actualIfElapsed: '3.5%',
      affectedAssets: ['USDT/KES', 'M-Pesa Spread'],
      jumpModule: 'p2p',
      note: 'Primary local inflation print impacting KSh/USDT demand and P2P merchant margins.',
    },
    {
      dayOffset: 1,
      utcHour: 13,
      utcMin: 30,
      title: 'US Consumer Price Index — Core CPI (YoY)',
      region: 'USD',
      country: 'United States',
      impact: 'HIGH',
      category: 'Inflation',
      forecast: '3.1%',
      previous: '3.2%',
      actualIfElapsed: '3.1%',
      affectedAssets: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'SPY'],
      jumpModule: 'futures',
      jumpSymbol: 'BTCUSDT',
      note: 'Highest-impact macro print for BTC leverage & funding spikes. Consider trimming leverage beforehand.',
    },
    {
      dayOffset: 2,
      utcHour: 8,
      utcMin: 0,
      title: 'Deribit & Binance Weekly Crypto Options Expiry',
      region: 'CRYPTO',
      country: 'Global Crypto',
      impact: 'HIGH',
      category: 'Liquidity',
      forecast: '$3.2B Notional',
      previous: '$2.8B Notional',
      actualIfElapsed: '$3.2B Settled',
      affectedAssets: ['BTCUSDT', 'ETHUSDT'],
      jumpModule: 'futures',
      jumpSymbol: 'BTCUSDT',
      note: 'Pin-risk unwind around max-pain strikes right after 08:00 UTC settlement.',
    },
    {
      dayOffset: 2,
      utcHour: 12,
      utcMin: 0,
      title: 'CBK Kenya 91-Day T-Bill Auction Yield Result',
      region: 'KES',
      country: 'Kenya',
      impact: 'MEDIUM',
      category: 'Central Bank',
      forecast: '11.45%',
      previous: '11.62%',
      actualIfElapsed: '11.48%',
      affectedAssets: ['USDT/KES'],
      jumpModule: 'p2p',
      note: 'Signals domestic KES yield appetite relative to USD stablecoin parking.',
    },
    {
      dayOffset: 2,
      utcHour: 13,
      utcMin: 30,
      title: 'US Producer Price Index — PPI (MoM)',
      region: 'USD',
      country: 'United States',
      impact: 'HIGH',
      category: 'Inflation',
      forecast: '0.2%',
      previous: '0.3%',
      actualIfElapsed: '0.2%',
      affectedAssets: ['BTCUSDT', 'SPY', 'NVDA'],
      jumpModule: 'futures',
      jumpSymbol: 'ETHUSDT',
      note: 'Wholesale inflation gauge feeding directly into Fed Core PCE projections.',
    },
    {
      dayOffset: 3,
      utcHour: 13,
      utcMin: 15,
      title: 'ECB Interest Rate Decision & Press Statement',
      region: 'EUR',
      country: 'Eurozone',
      impact: 'HIGH',
      category: 'Central Bank',
      forecast: '2.75%',
      previous: '3.00%',
      actualIfElapsed: '2.75%',
      affectedAssets: ['BTCUSDT', 'ETHUSDT', 'EUR/USDT'],
      jumpModule: 'spot',
      jumpSymbol: 'ETHUSDT',
      note: 'Rate path guidance drives Euro liquidity and cross-currency risk appetite.',
    },
    {
      dayOffset: 3,
      utcHour: 15,
      utcMin: 0,
      title: 'US ISM Manufacturing PMI',
      region: 'USD',
      country: 'United States',
      impact: 'MEDIUM',
      category: 'Growth',
      forecast: '49.8',
      previous: '49.3',
      actualIfElapsed: '49.9',
      affectedAssets: ['SPY', 'AAPL', 'MSFT'],
      jumpModule: 'stocks',
      jumpSymbol: 'NVDA',
      note: 'Readings above 50 indicate industrial expansion.',
    },
    {
      dayOffset: 4,
      utcHour: 14,
      utcMin: 0,
      title: 'CBK Monetary Policy Committee (MPC) Rate Decision',
      region: 'KES',
      country: 'Kenya',
      impact: 'HIGH',
      category: 'Central Bank',
      forecast: '10.75%',
      previous: '11.00%',
      actualIfElapsed: '10.75%',
      affectedAssets: ['USDT/KES', 'Equity / M-Pesa'],
      jumpModule: 'p2p',
      note: 'Key Kenyan central bank decision influencing KES exchange rate expectations and P2P spreads.',
    },
    {
      dayOffset: 4,
      utcHour: 19,
      utcMin: 0,
      title: 'FOMC Federal Funds Rate Decision & Dot Plot',
      region: 'USD',
      country: 'United States',
      impact: 'HIGH',
      category: 'Central Bank',
      forecast: '4.25%',
      previous: '4.50%',
      actualIfElapsed: '4.25%',
      affectedAssets: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'SPY', 'QQQ'],
      jumpModule: 'futures',
      jumpSymbol: 'BTCUSDT',
      note: 'Major two-way liquidation sweeps typical during FOMC press conference.',
    },
    {
      dayOffset: 5,
      utcHour: 12,
      utcMin: 0,
      title: 'Bank of England Monetary Policy Summary',
      region: 'GBP',
      country: 'United Kingdom',
      impact: 'MEDIUM',
      category: 'Central Bank',
      forecast: '4.50%',
      previous: '4.50%',
      actualIfElapsed: '4.50%',
      affectedAssets: ['BTCUSDT', 'ETHUSDT'],
      jumpModule: 'spot',
      jumpSymbol: 'BTCUSDT',
      note: 'Vote split details can jolt London afternoon FX and crypto flow.',
    },
    {
      dayOffset: 5,
      utcHour: 13,
      utcMin: 30,
      title: 'US Non-Farm Payrolls (NFP) & Unemployment Rate',
      region: 'USD',
      country: 'United States',
      impact: 'HIGH',
      category: 'Labor',
      forecast: '185K · 4.1%',
      previous: '192K · 4.1%',
      actualIfElapsed: '188K · 4.1%',
      affectedAssets: ['BTCUSDT', 'SOLUSDT', 'SPY', 'QQQ'],
      jumpModule: 'futures',
      jumpSymbol: 'BTCUSDT',
      note: 'Flagship monthly labor report — widen stops or enforce Level 3 cooldown.',
    },
    {
      dayOffset: 6,
      utcHour: 13,
      utcMin: 30,
      title: 'US Core PCE Price Index (MoM)',
      region: 'USD',
      country: 'United States',
      impact: 'HIGH',
      category: 'Inflation',
      forecast: '0.2%',
      previous: '0.3%',
      actualIfElapsed: '0.2%',
      affectedAssets: ['BTCUSDT', 'SPY', 'NVDA'],
      jumpModule: 'stocks',
      jumpSymbol: 'SPY',
      note: 'Federal Reserve preferred inflation gauge.',
    },
  ];

  macroTemplates.forEach((tpl, i) => {
    const ts = utcAnchor(utcDayStart, tpl.dayOffset, tpl.utcHour, tpl.utcMin);
    const elapsed = ts <= nowMs;
    events.push({
      id: `macro-${i}-${tpl.dayOffset}-${tpl.utcHour}`,
      timestamp: ts,
      title: tpl.title,
      region: tpl.region,
      country: tpl.country,
      impact: tpl.impact,
      category: tpl.category,
      forecast: tpl.forecast,
      previous: tpl.previous,
      actual: elapsed ? tpl.actualIfElapsed : undefined,
      affectedAssets: tpl.affectedAssets,
      jumpModule: tpl.jumpModule,
      jumpSymbol: tpl.jumpSymbol,
      note: tpl.note,
    });
  });

  // Add one recent released benchmark event earlier yesterday for "Past" review tab
  events.push({
    id: `macro-past-dxy`,
    timestamp: utcAnchor(utcDayStart, -1, 15, 0),
    title: 'US JOLTS Job Openings Report',
    region: 'USD',
    country: 'United States',
    impact: 'MEDIUM',
    category: 'Labor',
    forecast: '7.55M',
    previous: '7.44M',
    actual: '7.61M',
    affectedAssets: ['BTCUSDT', 'SPY'],
    jumpModule: 'futures',
    jumpSymbol: 'BTCUSDT',
    note: 'Slightly firmer openings kept US yields supported into close.',
  });

  return events.sort((a, b) => a.timestamp - b.timestamp);
}

// ============================================================
// 2. Deterministic Real-Time AI Pattern Recognition Engine
// ============================================================

export type PatternBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type PatternCategory = 'CANDLE' | 'STRUCTURE' | 'MOMENTUM';

export interface DetectedChartPattern {
  id: string;
  symbol: string;
  name: string;
  market: 'CRYPTO' | 'STOCK';
  pattern: string;
  category: PatternCategory;
  bias: PatternBias;
  confidence: number; // 55 - 94
  price: number;
  entry: number;
  target: number;
  stopLoss: number;
  riskReward: number;
  decimals: number;
  rsi: number;
  volumeRatio: number;
  detectedAt: number;
  timeframe: string;
  reason: string;
  sparkline: number[]; // last 24 closes
}

function calcAtrSimple(candles: Candle[], period = 14): number {
  if (candles.length < 2) return 0;
  const start = Math.max(1, candles.length - period);
  let sum = 0;
  let count = 0;
  for (let i = start; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const tr = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    if (Number.isFinite(tr)) {
      sum += tr;
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}

function clampConfidence(v: number): number {
  return Math.max(55, Math.min(94, Math.round(v)));
}

function scanAssetCandles(params: {
  symbol: string;
  name: string;
  market: 'CRYPTO' | 'STOCK';
  price: number;
  decimals: number;
  candles: Candle[];
  nowMs: number;
}): DetectedChartPattern[] {
  const { symbol, name, market, price, decimals, candles, nowMs } = params;
  if (!candles || candles.length < 22 || !Number.isFinite(price) || price <= 0) return [];

  const closes = candles.map((c) => c.close);
  const vols = candles.map((c) => c.volume);
  const n = candles.length;
  const last = candles[n - 1];
  const prev = candles[n - 2];
  const prev2 = candles[n - 3];

  const ema9 = calcEMA(closes, 9);
  const ema21 = calcEMA(closes, 21);
  const rsiSeries = calcRSI(closes, 14);
  const rsi = rsiSeries[rsiSeries.length - 1] ?? 50;
  const rsiPrev5 = rsiSeries[Math.max(0, rsiSeries.length - 7)] ?? rsi;
  const bb = calcBollinger(closes, 20, 2);
  const atr = Math.max(calcAtrSimple(candles, 14), price * 0.0035);

  const avgVol =
    vols.slice(Math.max(0, n - 21), n - 1).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0) /
      Math.max(1, Math.min(20, n - 1)) || 1;
  const volumeRatio = Number(((last.volume || avgVol) / avgVol).toFixed(2));
  const sparkline = closes.slice(-24);

  const out: DetectedChartPattern[] = [];

  const pushPattern = (
    key: string,
    pattern: string,
    category: PatternCategory,
    bias: PatternBias,
    confidence: number,
    slDist: number,
    tpDist: number,
    reason: string
  ) => {
    const entry = price;
    const stopLoss =
      bias === 'BEARISH'
        ? Number((entry + slDist).toFixed(decimals))
        : Number(Math.max(entry * 0.05, entry - slDist).toFixed(decimals));
    const target =
      bias === 'BEARISH'
        ? Number(Math.max(entry * 0.05, entry - tpDist).toFixed(decimals))
        : Number((entry + tpDist).toFixed(decimals));
    const risk = Math.abs(entry - stopLoss);
    const reward = Math.abs(target - entry);
    const riskReward = risk > 0 ? Number((reward / risk).toFixed(2)) : 1.5;

    out.push({
      id: `${symbol}-${key}`,
      symbol,
      name,
      market,
      pattern,
      category,
      bias,
      confidence: clampConfidence(confidence),
      price,
      entry,
      target,
      stopLoss,
      riskReward,
      decimals,
      rsi: Number(rsi.toFixed(1)),
      volumeRatio,
      detectedAt: nowMs,
      timeframe: '15m',
      reason,
      sparkline,
    });
  };

  // --- Candlestick detectors ---
  const lastBody = Math.abs(last.close - last.open);
  const prevBody = Math.abs(prev.close - prev.open);
  const lastRange = Math.max(last.high - last.low, 1e-9);
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;

  if (prev.close < prev.open && last.close > last.open && last.close >= prev.open && last.open <= prev.close && lastBody > prevBody * 1.05) {
    pushPattern(
      'bull-engulf',
      'Bullish Engulfing',
      'CANDLE',
      'BULLISH',
      71 + (rsi < 48 ? 10 : 0) + (volumeRatio > 1.2 ? 8 : 0),
      atr * 1.35,
      atr * 2.8,
      `Green body engulfed prior red bar (${volumeRatio.toFixed(1)}x avg vol, RSI ${rsi.toFixed(0)}).`
    );
  } else if (prev.close > prev.open && last.close < last.open && last.open >= prev.close && last.close <= prev.open && lastBody > prevBody * 1.05) {
    pushPattern(
      'bear-engulf',
      'Bearish Engulfing',
      'CANDLE',
      'BEARISH',
      70 + (rsi > 55 ? 10 : 0) + (volumeRatio > 1.2 ? 8 : 0),
      atr * 1.35,
      atr * 2.75,
      `Red body fully rejected prior advance (${volumeRatio.toFixed(1)}x avg vol, RSI ${rsi.toFixed(0)}).`
    );
  }

  // Morning Star / Evening Star (3-candle reversal)
  const prev2Body = Math.abs(prev2.close - prev2.open);
  if (
    prev2.close < prev2.open &&
    prevBody < prev2Body * 0.45 &&
    last.close > last.open &&
    last.close > (prev2.open + prev2.close) / 2
  ) {
    pushPattern(
      'morning-star',
      'Morning Star',
      'CANDLE',
      'BULLISH',
      74 + (rsi < 45 ? 10 : 3),
      atr * 1.4,
      atr * 3.1,
      `3-bar bottoming sequence reclaiming >50% of prior sell-off bar.`
    );
  } else if (
    prev2.close > prev2.open &&
    prevBody < prev2Body * 0.45 &&
    last.close < last.open &&
    last.close < (prev2.open + prev2.close) / 2
  ) {
    pushPattern(
      'evening-star',
      'Evening Star',
      'CANDLE',
      'BEARISH',
      73 + (rsi > 58 ? 10 : 3),
      atr * 1.4,
      atr * 3.0,
      `3-bar exhaustion top closing back below midpoint of prior rally bar.`
    );
  }

  // Hammer / Shooting Star
  if (lowerWick > lastBody * 2.0 && upperWick < lastRange * 0.25 && lastRange > atr * 0.6) {
    pushPattern(
      'hammer',
      'Hammer Reversal',
      'CANDLE',
      'BULLISH',
      66 + (rsi < 46 ? 12 : 2) + (volumeRatio > 1.15 ? 6 : 0),
      atr * 1.2,
      atr * 2.5,
      `Long lower rejection wick absorbed selling pressure near local demand.`
    );
  } else if (upperWick > lastBody * 2.0 && lowerWick < lastRange * 0.25 && lastRange > atr * 0.6) {
    pushPattern(
      'shooting-star',
      'Shooting Star',
      'CANDLE',
      'BEARISH',
      66 + (rsi > 56 ? 12 : 2) + (volumeRatio > 1.15 ? 6 : 0),
      atr * 1.2,
      atr * 2.5,
      `Extended upper wick rejected overhead supply with RSI at ${rsi.toFixed(0)}.`
    );
  }

  // --- Structural detectors ---
  const priorWindow = candles.slice(-21, -1);
  const swingHigh = Math.max(...priorWindow.map((c) => c.high));
  const swingLow = Math.min(...priorWindow.map((c) => c.low));

  if (last.close > swingHigh * 0.999) {
    pushPattern(
      'res-breakout',
      'Resistance Breakout',
      'STRUCTURE',
      'BULLISH',
      75 + (volumeRatio > 1.25 ? 10 : 2) + (ema9[n - 1] > ema21[n - 1] ? 5 : 0),
      atr * 1.4,
      atr * 3.2,
      `Cleared 20-bar high (${swingHigh.toFixed(decimals)}) with ${volumeRatio.toFixed(1)}x volume participation.`
    );
  } else if (last.close < swingLow * 1.001) {
    pushPattern(
      'sup-breakdown',
      'Support Breakdown',
      'STRUCTURE',
      'BEARISH',
      74 + (volumeRatio > 1.25 ? 10 : 2) + (ema9[n - 1] < ema21[n - 1] ? 5 : 0),
      atr * 1.4,
      atr * 3.1,
      `Lost 20-bar floor (${swingLow.toFixed(decimals)}) confirming downward continuation.`
    );
  }

  // Double Bottom / Double Top across two halves of the last 24 bars
  const halfA = candles.slice(-24, -12);
  const halfB = candles.slice(-12);
  if (halfA.length >= 6 && halfB.length >= 6) {
    const lowA = Math.min(...halfA.map((c) => c.low));
    const lowB = Math.min(...halfB.map((c) => c.low));
    const midHigh = Math.max(...candles.slice(-16, -6).map((c) => c.high));
    if (Math.abs(lowA - lowB) / Math.max(lowA, 1e-9) < 0.008 && last.close > lowB + (midHigh - lowB) * 0.48) {
      pushPattern(
        'double-bottom',
        'Double Bottom (W)',
        'STRUCTURE',
        'BULLISH',
        72 + (rsi > 48 ? 7 : 0),
        Math.max(atr * 1.1, price - Math.min(lowA, lowB) * 0.998),
        Math.max(atr * 2.6, (midHigh - lowB) * 1.1),
        `Equal twin lows around ${((lowA + lowB) / 2).toFixed(decimals)} defending neckline rebound.`
      );
    }
    const highA = Math.max(...halfA.map((c) => c.high));
    const highB = Math.max(...halfB.map((c) => c.high));
    const midLow = Math.min(...candles.slice(-16, -6).map((c) => c.low));
    if (Math.abs(highA - highB) / Math.max(highA, 1e-9) < 0.008 && last.close < highB - (highB - midLow) * 0.48) {
      pushPattern(
        'double-top',
        'Double Top (M)',
        'STRUCTURE',
        'BEARISH',
        71 + (rsi < 52 ? 7 : 0),
        Math.max(atr * 1.1, Math.max(highA, highB) * 1.002 - price),
        Math.max(atr * 2.5, (highB - midLow) * 1.1),
        `Repeated rejection near ${((highA + highB) / 2).toFixed(decimals)} rotating toward neckline.`
      );
    }
  }

  // Bull Flag / Bear Flag continuation
  const impulseStart = closes[Math.max(0, n - 15)];
  const impulsePeak = closes[Math.max(0, n - 6)];
  const impulsePct = ((impulsePeak - impulseStart) / Math.max(impulseStart, 1e-9)) * 100;
  const flagSlice = closes.slice(-6);
  const flagRangePct = ((Math.max(...flagSlice) - Math.min(...flagSlice)) / Math.max(price, 1e-9)) * 100;
  if (impulsePct > 1.4 && flagRangePct < Math.abs(impulsePct) * 0.75 && last.close >= ema21[n - 1]) {
    pushPattern(
      'bull-flag',
      'Bull Flag Continuation',
      'STRUCTURE',
      'BULLISH',
      73 + (volumeRatio > 1.1 ? 6 : 0),
      atr * 1.3,
      atr * 2.9,
      `+${impulsePct.toFixed(1)}% impulse consolidating tightly (${flagRangePct.toFixed(1)}% range) above EMA(21).`
    );
  } else if (impulsePct < -1.4 && flagRangePct < Math.abs(impulsePct) * 0.75 && last.close <= ema21[n - 1]) {
    pushPattern(
      'bear-flag',
      'Bear Flag Continuation',
      'STRUCTURE',
      'BEARISH',
      72 + (volumeRatio > 1.1 ? 6 : 0),
      atr * 1.3,
      atr * 2.8,
      `${impulsePct.toFixed(1)}% drop digesting in narrow ${flagRangePct.toFixed(1)}% channel below EMA(21).`
    );
  }

  // Bollinger Volatility Squeeze
  const bbLastIdx = bb.upper.length - 1;
  const upper = bb.upper[bbLastIdx] ?? price * 1.02;
  const lower = bb.lower[bbLastIdx] ?? price * 0.98;
  const mid = bb.middle[bbLastIdx] ?? price;
  const bbWidthPct = mid > 0 ? ((upper - lower) / mid) * 100 : 3;
  if (bbWidthPct > 0 && bbWidthPct < (market === 'CRYPTO' ? 1.85 : 1.15)) {
    const squeezeBias: PatternBias = last.close > mid ? 'BULLISH' : last.close < mid ? 'BEARISH' : 'NEUTRAL';
    pushPattern(
      'bb-squeeze',
      'Bollinger Volatility Squeeze',
      'STRUCTURE',
      squeezeBias,
      69 + (bbWidthPct < 1.0 ? 10 : 4),
      atr * 1.25,
      atr * 2.7,
      `Band width compressed to ${bbWidthPct.toFixed(2)}% — coiled for directional expansion.`
    );
  }

  // --- Momentum detectors ---
  const e9Now = ema9[n - 1];
  const e21Now = ema21[n - 1];
  const e9Prev = ema9[n - 3] ?? e9Now;
  const e21Prev = ema21[n - 3] ?? e21Now;

  if (e9Prev <= e21Prev && e9Now > e21Now) {
    pushPattern(
      'ema-bull-cross',
      'Golden Cross (EMA 9/21)',
      'MOMENTUM',
      'BULLISH',
      76 + (rsi > 50 && rsi < 70 ? 8 : 0),
      atr * 1.35,
      atr * 2.9,
      `Fast EMA(9) crossed above EMA(21) with RSI ${rsi.toFixed(1)} confirming upside shift.`
    );
  } else if (e9Prev >= e21Prev && e9Now < e21Now) {
    pushPattern(
      'ema-bear-cross',
      'Death Cross (EMA 9/21)',
      'MOMENTUM',
      'BEARISH',
      75 + (rsi < 50 && rsi > 30 ? 8 : 0),
      atr * 1.35,
      atr * 2.8,
      `Fast EMA(9) crossed below EMA(21) signaling downward trend transition.`
    );
  }

  // RSI Divergence (price lower low vs RSI higher low, or vice versa)
  const pricePrev5 = closes[Math.max(0, n - 7)];
  if (last.close < pricePrev5 * 0.996 && rsi > rsiPrev5 + 3.5 && rsi < 48) {
    pushPattern(
      'rsi-bull-div',
      'Bullish RSI Divergence',
      'MOMENTUM',
      'BULLISH',
      74 + Math.min(10, rsi - rsiPrev5),
      atr * 1.3,
      atr * 2.75,
      `Price set a lower dip while RSI climbed from ${rsiPrev5.toFixed(0)} to ${rsi.toFixed(0)}.`
    );
  } else if (last.close > pricePrev5 * 1.004 && rsi < rsiPrev5 - 3.5 && rsi > 52) {
    pushPattern(
      'rsi-bear-div',
      'Bearish RSI Divergence',
      'MOMENTUM',
      'BEARISH',
      73 + Math.min(10, rsiPrev5 - rsi),
      atr * 1.3,
      atr * 2.7,
      `Price pushed higher while RSI faded from ${rsiPrev5.toFixed(0)} to ${rsi.toFixed(0)}.`
    );
  }

  // Keep highest-confidence fallback trend/mean-reversion reading for top assets if none fired
  if (out.length === 0) {
    const spreadPct = ((e9Now - e21Now) / Math.max(e21Now, 1e-9)) * 100;
    if (Math.abs(spreadPct) >= 0.22) {
      const bullish = spreadPct > 0;
      pushPattern(
        bullish ? 'trend-channel-up' : 'trend-channel-dn',
        bullish ? 'Ascending EMA Channel' : 'Descending EMA Channel',
        'MOMENTUM',
        bullish ? 'BULLISH' : 'BEARISH',
        62 + Math.min(18, Math.abs(spreadPct) * 14),
        atr * 1.3,
        atr * 2.5,
        `EMA(9) tracking ${Math.abs(spreadPct).toFixed(2)}% ${bullish ? 'above' : 'below'} EMA(21) · RSI ${rsi.toFixed(0)}.`
      );
    }
  }

  // Return top 2 distinct detections per symbol so feed stays rich yet clean
  return out.sort((a, b) => b.confidence - a.confidence).slice(0, 2);
}

export function detectChartPatterns(
  cryptos: CryptoPair[],
  stocks: StockAsset[],
  nowMs = Date.now()
): DetectedChartPattern[] {
  const results: DetectedChartPattern[] = [];

  for (const c of cryptos) {
    results.push(
      ...scanAssetCandles({
        symbol: c.symbol,
        name: c.name,
        market: 'CRYPTO',
        price: c.price,
        decimals: c.decimals,
        candles: c.candles,
        nowMs,
      })
    );
  }

  for (const s of stocks) {
    results.push(
      ...scanAssetCandles({
        symbol: s.symbol,
        name: s.name,
        market: 'STOCK',
        price: s.price,
        decimals: 2,
        candles: s.candles,
        nowMs,
      })
    );
  }

  return results.sort((a, b) => b.confidence - a.confidence);
}

// ============================================================
// 3. Binance USDT-M Maintenance Margin Tier Lookup
// ============================================================

export interface MmrTier {
  tier: number;
  maxNotional: number;
  maxLeverage: number;
  mmr: number; // e.g. 0.004 = 0.4%
  cumMaintenance: number; // USDT deduction
}

export const BINANCE_MMR_TIERS: MmrTier[] = [
  { tier: 1, maxNotional: 50_000, maxLeverage: 125, mmr: 0.004, cumMaintenance: 0 },
  { tier: 2, maxNotional: 250_000, maxLeverage: 100, mmr: 0.005, cumMaintenance: 50 },
  { tier: 3, maxNotional: 1_000_000, maxLeverage: 50, mmr: 0.01, cumMaintenance: 1_300 },
  { tier: 4, maxNotional: 5_000_000, maxLeverage: 20, mmr: 0.025, cumMaintenance: 16_300 },
  { tier: 5, maxNotional: 20_000_000, maxLeverage: 10, mmr: 0.05, cumMaintenance: 141_300 },
  { tier: 6, maxNotional: 50_000_000, maxLeverage: 5, mmr: 0.1, cumMaintenance: 1_141_300 },
  { tier: 7, maxNotional: Infinity, maxLeverage: 3, mmr: 0.125, cumMaintenance: 2_391_300 },
];

export function getBinanceFuturesMmrTier(notionalUsdt: number): MmrTier {
  const safe = Number.isFinite(notionalUsdt) && notionalUsdt > 0 ? notionalUsdt : 0;
  return BINANCE_MMR_TIERS.find((t) => safe <= t.maxNotional) ?? BINANCE_MMR_TIERS[BINANCE_MMR_TIERS.length - 1];
}
