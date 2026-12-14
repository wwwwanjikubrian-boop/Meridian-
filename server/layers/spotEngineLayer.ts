// ============================================================================
// SPOT TRADING ENGINE
// Follows the identical 2-Stage Pipeline (Stage 1: Sub-Second Universe Scan
// -> Stage 2: Full Pro Multi-Indicator Analysis) as Futures & Stock engines
// to indicate exact Where-to-Buy & Where-to-Sell zones + Protective Stops.
//
// IMPORTANT: Automated Spot execution remains STRICTLY SUSPENDED per operator policy.
// Spot outputs manual/OCO buy/sell zones only and NEVER dispatches auto orders.
// ============================================================================

import {
  fetchLiveKlines,
  fetchLiveMarkets,
  fetchLiveOrderBook,
} from './marketDataLayer.ts';
import {
  collectSubSecondTicker,
  collectFastMarketBundle,
} from './highSpeedCollectorLayer.ts';
import {
  clampNum,
  classifyTfTrend,
  computeAdx,
  computeAtr,
  computeBollingerBands,
  computeEmaSeries,
  computeMacd,
  computeObvSlopePct,
  computeSma,
  computeStochRsi,
  computeSupportResistance,
  computeVwapWithZ,
  formatPriceSmart,
  roundTo,
} from './quantIndicatorsLayer.ts';

export const SPOT_UNIVERSE_SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'ADAUSDT',
  'DOGEUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'SUIUSDT',
] as const;

export interface SpotSignalPlan {
  symbol: string;
  baseAsset: string;
  price: number;
  change24hPct: number;
  spreadBps: number;
  bookImbalancePct: number;
  actionNow: 'BUY_ZONE' | 'WAIT_PULLBACK' | 'SELL_ZONE' | 'TAKE_PROFIT' | 'HOLD_OFF';
  actionLabel: string;
  score: number;
  grade: 'A+ STRONG' | 'A HIGH' | 'B MODERATE' | 'C WEAK' | 'NO_TRADE';
  mtfLabel: string;
  alignedCount: number;
  adx1h: number;
  rsi15m: number;
  rsi1h: number;
  stochRsiK: number;
  vwapZScore: number;
  bbPositionPct: number;
  obvSlopePct: number;
  buyZoneLow: number;
  buyZoneHigh: number;
  idealBuyPrice: number;
  sellTarget1: number;
  sellTarget2: number;
  stopLoss: number;
  riskReward: number;
  upsideToT1Pct: number;
  upsideToT2Pct: number;
  downsideToStopPct: number;
  indicatorsSummary: string;
  automationSuspended: true;
  executionNote: string;
  evaluatedAt: number;
}

export interface SpotEngineScanResponse {
  ok: true;
  engineId: 'spot_engine';
  automationSuspended: true;
  suspensionNote: string;
  scannedAt: number;
  scanLatencyMs: number;
  stage1UniverseCount: number;
  stage2AnalyzedCount: number;
  buyZoneReadyCount: number;
  sellZoneReadyCount: number;
  plans: SpotSignalPlan[];
}

export interface SpotEngineTelemetry {
  engineId: 'spot_engine';
  name: string;
  status: 'ZONE_SCANNER_LIVE' | 'WARMING_UP';
  automationSuspended: true;
  lastScanAt: number | null;
  lastScanLatencyMs: number | null;
  analyzedPairsCount: number;
  buyZoneCount: number;
  sellZoneCount: number;
  topBuyPair: string | null;
}

let latestSpotResponse: SpotEngineScanResponse = {
  ok: true,
  engineId: 'spot_engine',
  automationSuspended: true,
  suspensionNote: 'Automated Spot trading is suspended — manual Where-to-Buy & Where-to-Sell indicator zones only.',
  scannedAt: 0,
  scanLatencyMs: 0,
  stage1UniverseCount: 0,
  stage2AnalyzedCount: 0,
  buyZoneReadyCount: 0,
  sellZoneReadyCount: 0,
  plans: [],
};

let spotScanInFlight = false;

async function analyzeSpotPairPro(
  symbol: string,
  livePriceHint?: number,
  change24hHint?: number,
  spreadHintBps?: number
): Promise<SpotSignalPlan | null> {
  const [k15Res, k1hRes, k4hRes, bookRes] = await Promise.all([
    fetchLiveKlines('SPOT', symbol, '15m', 80),
    fetchLiveKlines('SPOT', symbol, '1h', 120),
    fetchLiveKlines('SPOT', symbol, '4h', 60),
    fetchLiveOrderBook('SPOT', symbol, 10),
  ]);

  if (!k15Res.ok || !k1hRes.ok || !k4hRes.ok) return null;
  const k15 = k15Res.klines;
  const k1h = k1hRes.klines;
  const k4h = k4hRes.klines;
  if (k15.length < 30 || k1h.length < 30 || k4h.length < 20) return null;

  const subTick = collectSubSecondTicker(symbol);
  const rawPrice = subTick?.price ?? livePriceHint ?? k15[k15.length - 1].close;
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return null;
  const price = formatPriceSmart(rawPrice);

  const t15 = classifyTfTrend(k15);
  const t1h = classifyTfTrend(k1h);
  const t4h = classifyTfTrend(k4h);

  const bullCount =
    (t15.direction === 'LONG' ? 1 : 0) +
    (t1h.direction === 'LONG' ? 1 : 0) +
    (t4h.direction === 'LONG' ? 1 : 0);
  const bearCount =
    (t15.direction === 'SHORT' ? 1 : 0) +
    (t1h.direction === 'SHORT' ? 1 : 0) +
    (t4h.direction === 'SHORT' ? 1 : 0);

  const closes15 = k15.map((k) => k.close);
  const macd15 = computeMacd(closes15);
  const stochRsi = computeStochRsi(closes15, 14, 14);
  const bb = computeBollingerBands(closes15, 20, 2);
  const obvSlopePct = computeObvSlopePct(k15, 16);
  const atr15 = Math.max(computeAtr(k15, 14), price * 0.0025);
  const { adx: adx1h, plusDi, minusDi } = computeAdx(k1h, 14);
  const avgVol20 = computeSma(k15.slice(0, -1).map((k) => k.volume), 20);
  const curVol = k15[k15.length - 1]?.volume ?? 0;
  const volumeRatio15m = avgVol20 > 0 ? curVol / avgVol20 : 1;
  const { vwap, zScore: vwapZScore } = computeVwapWithZ(k15, 24);
  const ema200Series = computeEmaSeries(k1h.map((k) => k.close), Math.min(200, k1h.length));
  const ema200Val = ema200Series[ema200Series.length - 1] ?? price;

  let spreadBps = subTick?.spreadBps ?? spreadHintBps ?? 2.5;
  let bookImbalancePct = 0;
  if (bookRes.ok && bookRes.book.bids.length > 0 && bookRes.book.asks.length > 0) {
    const bestBid = bookRes.book.bids[0].price;
    const bestAsk = bookRes.book.asks[0].price;
    if (bestBid > 0 && bestAsk >= bestBid) {
      spreadBps = ((bestAsk - bestBid) / ((bestAsk + bestBid) / 2)) * 10_000;
    }
    const bidNotional = bookRes.book.bids.reduce((s, b) => s + b.price * b.qty, 0);
    const askNotional = bookRes.book.asks.reduce((s, a) => s + a.price * a.qty, 0);
    const tot = bidNotional + askNotional;
    if (tot > 0) bookImbalancePct = ((bidNotional - askNotional) / tot) * 100;
  }

  const sr = computeSupportResistance(k1h, k4h, price, 'LONG', atr15 * 1.65);
  const swingAtr = Math.max(atr15 * 1.35, price * 0.0045);

  const valueAnchor = Math.min(
    price,
    Math.max(sr.nearestSupport * 1.001, ((t1h.emaMid > 0 ? t1h.emaMid : price) + (vwap > 0 ? vwap : price)) / 2)
  );
  const buyZoneLow = formatPriceSmart(Math.max(price * 0.88, Math.min(sr.nearestSupport, valueAnchor - 0.55 * swingAtr)));
  const buyZoneHigh = formatPriceSmart(Math.max(buyZoneLow * 1.004, Math.min(price * 1.003, valueAnchor + 0.3 * swingAtr)));
  const idealBuyPrice = formatPriceSmart((buyZoneLow + buyZoneHigh) / 2);
  const stopLoss = formatPriceSmart(Math.max(price * 0.82, Math.min(buyZoneLow - 0.85 * swingAtr, sr.nearestSupport - 0.45 * swingAtr)));
  const riskDist = Math.max(price * 0.006, idealBuyPrice - stopLoss);
  const sellTarget1 = formatPriceSmart(Math.max(price * 1.012, sr.nearestResistance * 0.996, idealBuyPrice + 1.65 * riskDist));
  const sellTarget2 = formatPriceSmart(Math.max(sellTarget1 * 1.01, idealBuyPrice + 2.75 * riskDist));
  const rewardDist = Math.abs(sellTarget2 - idealBuyPrice);
  const riskReward = riskDist > 0 ? roundTo(rewardDist / riskDist, 2) : 0;

  let actionNow: SpotSignalPlan['actionNow'] = 'WAIT_PULLBACK';
  let actionLabel = `Wait pullback to $${buyZoneLow}–$${buyZoneHigh}`;
  if (price >= sellTarget2 * 0.994 || (t15.rsi >= 75 && vwapZScore >= 2.0)) {
    actionNow = 'TAKE_PROFIT';
    actionLabel = `Take Profit / Sell near $${sellTarget2}`;
  } else if (price >= sellTarget1 * 0.994 || (t15.rsi >= 68 && vwapZScore >= 1.5)) {
    actionNow = 'SELL_ZONE';
    actionLabel = `Sell Zone active ($${sellTarget1}–$${sellTarget2})`;
  } else if (bearCount >= 2 && t1h.rsi < 43) {
    actionNow = 'HOLD_OFF';
    actionLabel = `Bearish pressure — wait lower support $${buyZoneLow}`;
  } else if (price <= buyZoneHigh * 1.005 && price >= stopLoss * 1.004) {
    actionNow = 'BUY_ZONE';
    actionLabel = `Buy Zone active ($${buyZoneLow}–$${buyZoneHigh})`;
  }

  // Quantitative Confluence Score (0-100) for Spot accumulation accuracy
  let score = 38;
  if (bullCount === 3) score += 24;
  else if (bullCount === 2) score += 16;
  else if (bearCount >= 2) score -= 12;
  if (price >= ema200Val) score += 6;
  if (adx1h >= 18 && plusDi >= minusDi) score += 9;
  if (macd15.hist > macd15.prevHist) score += 8;
  if (t15.rsi >= 34 && t15.rsi <= 64 && stochRsi.k <= 82) score += 8;
  if (obvSlopePct > -5 && volumeRatio15m >= 0.85) score += 6;
  if (spreadBps <= 8) score += 4;
  if (riskReward >= 1.8) score += 5;
  score = Math.round(clampNum(score, 12, 96, 50));

  const grade: SpotSignalPlan['grade'] =
    actionNow === 'HOLD_OFF' && bearCount >= 2
      ? 'NO_TRADE'
      : score >= 82
        ? 'A+ STRONG'
        : score >= 68
          ? 'A HIGH'
          : score >= 54
            ? 'B MODERATE'
            : 'C WEAK';

  const alignedCount = Math.max(bullCount, bearCount);
  const mtfLabel =
    bullCount >= 2
      ? `${bullCount}/3 BULL`
      : bearCount >= 2
        ? `${bearCount}/3 BEAR`
        : 'MIXED';

  const upsideToT1Pct = price > 0 ? roundTo(((sellTarget1 - price) / price) * 100, 2) : 0;
  const upsideToT2Pct = price > 0 ? roundTo(((sellTarget2 - price) / price) * 100, 2) : 0;
  const downsideToStopPct = price > 0 ? roundTo(Math.max(0.2, ((price - stopLoss) / price) * 100), 2) : 0;

  return {
    symbol,
    baseAsset: symbol.replace(/USDT$/, ''),
    price,
    change24hPct: roundTo(subTick?.priceChangePct ?? change24hHint ?? 0, 2),
    spreadBps: roundTo(spreadBps, 1),
    bookImbalancePct: roundTo(bookImbalancePct, 1),
    actionNow,
    actionLabel,
    score,
    grade,
    mtfLabel,
    alignedCount,
    adx1h: roundTo(adx1h, 1),
    rsi15m: roundTo(t15.rsi, 1),
    rsi1h: roundTo(t1h.rsi, 1),
    stochRsiK: roundTo(stochRsi.k, 1),
    vwapZScore: roundTo(vwapZScore, 2),
    bbPositionPct: roundTo(bb.positionPct, 1),
    obvSlopePct: roundTo(obvSlopePct, 1),
    buyZoneLow,
    buyZoneHigh,
    idealBuyPrice,
    sellTarget1,
    sellTarget2,
    stopLoss,
    riskReward,
    upsideToT1Pct,
    upsideToT2Pct,
    downsideToStopPct,
    indicatorsSummary: `${mtfLabel} · RSI ${roundTo(t15.rsi, 0)}/${roundTo(t1h.rsi, 0)} · ADX ${roundTo(adx1h, 0)} · MACD ${macd15.hist > macd15.prevHist ? 'Rising' : 'Cooling'} · VWAP z=${roundTo(vwapZScore, 1)}`,
    automationSuspended: true,
    executionNote: 'Manual / OCO limit only — automated Spot execution suspended.',
    evaluatedAt: Date.now(),
  };
}

/**
 * Stage 1 (Sub-second Spot Universe Scan) -> Stage 2 (Pro Multi-Indicator Analysis)
 */
export async function runSpotEngineScan(symbols?: string[]): Promise<SpotEngineScanResponse> {
  if (spotScanInFlight && latestSpotResponse.plans.length > 0) {
    return latestSpotResponse;
  }
  spotScanInFlight = true;
  const started = performance.now();
  try {
    const targetSyms = (symbols && symbols.length > 0 ? symbols : [...SPOT_UNIVERSE_SYMBOLS])
      .map((s) => s.trim().toUpperCase())
      .slice(0, 12);

    // Stage 1: Collect sub-second Spot prices from High-Speed Collector + fill missing
    const bundle = await collectFastMarketBundle({
      cryptoSymbols: targetSyms,
      includeFuturesMetrics: false,
      includeMacro: false,
    });
    const restFallback = bundle.cryptoTickers.size < targetSyms.length
      ? await fetchLiveMarkets(targetSyms).catch(() => null)
      : null;
    const changeMap = new Map<string, number>();
    if (restFallback?.ok) {
      for (const tk of restFallback.tickers) {
        changeMap.set(tk.symbol.toUpperCase(), tk.priceChangePct);
      }
    }

    // Stage 2: Pro Indicator Analysis across Spot universe in polite batches of 5
    const plans: SpotSignalPlan[] = [];
    for (let i = 0; i < targetSyms.length; i += 5) {
      const chunk = targetSyms.slice(i, i + 5);
      const resList = await Promise.all(
        chunk.map((sym) => {
          const fast = bundle.cryptoTickers.get(sym);
          return analyzeSpotPairPro(
            sym,
            fast?.price,
            fast?.priceChangePct ?? changeMap.get(sym),
            fast?.spreadBps ?? undefined
          ).catch(() => null);
        })
      );
      for (const p of resList) {
        if (p) plans.push(p);
      }
    }

    plans.sort((a, b) => {
      const rank = (act: SpotSignalPlan['actionNow']) =>
        act === 'BUY_ZONE' ? 0 : act === 'WAIT_PULLBACK' ? 1 : act === 'SELL_ZONE' ? 2 : act === 'TAKE_PROFIT' ? 3 : 4;
      const ra = rank(a.actionNow);
      const rb = rank(b.actionNow);
      if (ra !== rb) return ra - rb;
      return b.score - a.score;
    });

    const elapsedMs = Math.round(performance.now() - started);
    latestSpotResponse = {
      ok: true,
      engineId: 'spot_engine',
      automationSuspended: true,
      suspensionNote: 'Automated Spot trading is suspended — manual Where-to-Buy & Where-to-Sell indicator zones only.',
      scannedAt: Date.now(),
      scanLatencyMs: elapsedMs,
      stage1UniverseCount: targetSyms.length,
      stage2AnalyzedCount: plans.length,
      buyZoneReadyCount: plans.filter((p) => p.actionNow === 'BUY_ZONE').length,
      sellZoneReadyCount: plans.filter((p) => p.actionNow === 'SELL_ZONE' || p.actionNow === 'TAKE_PROFIT').length,
      plans,
    };
    return latestSpotResponse;
  } finally {
    spotScanInFlight = false;
  }
}

export function getLatestSpotEngineSignals(): SpotEngineScanResponse {
  return latestSpotResponse;
}

export function getSpotEngineTelemetry(): SpotEngineTelemetry {
  const buyTop = latestSpotResponse.plans.find((p) => p.actionNow === 'BUY_ZONE') ?? latestSpotResponse.plans[0];
  return {
    engineId: 'spot_engine',
    name: 'Spot Engine (Buy/Sell Zones · Auto Suspended)',
    status: latestSpotResponse.plans.length > 0 ? 'ZONE_SCANNER_LIVE' : 'WARMING_UP',
    automationSuspended: true,
    lastScanAt: latestSpotResponse.scannedAt || null,
    lastScanLatencyMs: latestSpotResponse.scanLatencyMs || null,
    analyzedPairsCount: latestSpotResponse.plans.length,
    buyZoneCount: latestSpotResponse.buyZoneReadyCount,
    sellZoneCount: latestSpotResponse.sellZoneReadyCount,
    topBuyPair: buyTop ? `${buyTop.symbol} (${buyTop.actionNow})` : null,
  };
}
