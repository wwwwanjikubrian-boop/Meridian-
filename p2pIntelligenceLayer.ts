/**
 * Server Layer — Phase 3 Live P2P Intelligence Scanner.
 * Queries public Binance P2P merchant books (unsigned read-only search)
 * and live USD interbank FX rates, normalizing payment rails, calculating
 * cross-rail price comparisons, and estimating net turnaround profit after
 * Safaricom M-Pesa Kenya transfer tariffs.
 */

export type AllowedP2PFiat = 'KES' | 'USD' | 'NGN' | 'EUR' | 'UGX';
export type AllowedP2PAsset = 'USDT' | 'BTC' | 'ETH' | 'BNB';

const ALLOWED_FIATS = new Set<AllowedP2PFiat>(['KES', 'USD', 'NGN', 'EUR', 'UGX']);
const ALLOWED_ASSETS = new Set<AllowedP2PAsset>(['USDT', 'BTC', 'ETH', 'BNB']);

const FALLBACK_FX_RATES: Record<AllowedP2PFiat, number> = {
  KES: 130.2,
  USD: 1.0,
  NGN: 1580,
  EUR: 0.92,
  UGX: 3700,
};

export interface LiveP2PAdItem {
  id: string;
  advNo: string;
  merchant: string;
  merchantId: string;
  verified: boolean;
  proMerchant: boolean;
  isOnline: boolean;
  tradesCount: number;
  completionRate: number; // 0..100
  positiveRate: number; // 0..100
  avgReleaseMin: number;
  side: 'BUY' | 'SELL'; // User perspective: BUY = user buys crypto, SELL = user sells crypto
  asset: AllowedP2PAsset;
  fiat: AllowedP2PFiat;
  price: number;
  available: number;
  minLimit: number;
  maxLimit: number;
  paymentMethods: string[];
  paymentIdentifiers: string[];
  paymentWindowMin: number;
  pricingType: 'FIXED' | 'FLOATING';
  remarks?: string;
}

export interface P2PRailComparisonItem {
  rail: string;
  buyAdCount: number;
  sellAdCount: number;
  bestBuy: number | null;
  bestSell: number | null;
  avgTop3Buy: number | null;
  avgTop3Sell: number | null;
  buyLiquidityUsdt: number;
  sellLiquidityUsdt: number;
  grossSpreadFiat: number | null;
  grossSpreadPct: number | null;
  bestBuyVsFxPct: number | null;
  bestSellVsFxPct: number | null;
  estFeeFiatForSample: number;
  estNetProfitFiatForSample: number | null;
  estNetProfitUsdtForSample: number | null;
}

export interface P2PArbitrageOpportunity {
  id: string;
  buyAdId: string;
  sellAdId: string;
  buyMerchant: string;
  sellMerchant: string;
  buyVerified: boolean;
  sellVerified: boolean;
  buyCompletionRate: number;
  sellCompletionRate: number;
  buyRail: string;
  sellRail: string;
  buyPrice: number;
  sellPrice: number;
  grossSpreadFiat: number;
  grossSpreadPct: number;
  maxUsableUsdt: number;
  sampleFiatCapital: number;
  sampleUsdt: number;
  estRailFeeFiat: number;
  estGrossProfitFiat: number;
  estNetProfitFiat: number;
  estNetProfitUsdt: number;
  estNetRoiPct: number;
}

export interface LiveP2PScanResponse {
  ok: true;
  source: 'binance-p2p-live' | 'fallback';
  sourceNote?: string;
  asset: AllowedP2PAsset;
  fiat: AllowedP2PFiat;
  fetchedAt: number;
  latencyMs: number;
  fxRate: number;
  fxSource: 'open-er-api' | 'fallback';
  fxUpdatedAt: string | null;
  sampleCapitalFiat: number;
  summary: {
    buyCount: number;
    sellCount: number;
    bestBuy: number | null;
    bestSell: number | null;
    midRate: number | null;
    avgTop5Buy: number | null;
    avgTop5Sell: number | null;
    grossSpreadFiat: number | null;
    grossSpreadPct: number | null;
    totalBuyLiquidityUsdt: number;
    totalSellLiquidityUsdt: number;
    verifiedMerchantCount: number;
  };
  buyAds: LiveP2PAdItem[];
  sellAds: LiveP2PAdItem[];
  railComparison: P2PRailComparisonItem[];
  topOpportunities: P2PArbitrageOpportunity[];
}

interface RawBinanceP2PRow {
  adv?: {
    advNo?: string;
    price?: string;
    surplusAmount?: string;
    tradableQuantity?: string;
    minSingleTransAmount?: string;
    maxSingleTransAmount?: string;
    dynamicMaxSingleTransAmount?: string;
    payTimeLimit?: number;
    priceType?: number | null;
    remarks?: string | null;
    tradeMethods?: Array<{
      identifier?: string;
      tradeMethodName?: string;
      tradeMethodShortName?: string;
    }>;
  };
  advertiser?: {
    userNo?: string;
    nickName?: string;
    monthOrderCount?: number;
    monthFinishRate?: number;
    positiveRate?: number;
    userType?: string;
    proMerchant?: boolean | null;
    isOnline?: boolean | null;
  };
}

/**
 * Standard Safaricom M-Pesa Send Money outbound tariff bands (KES).
 * Bank-to-M-Pesa / Pesalink fallback uses conservative flat estimates.
 */
function estimateKenyanRailFeeKes(amountKes: number, rail: string): number {
  const amt = Math.max(0, amountKes);
  if (amt <= 0) return 0;
  const lower = rail.toLowerCase();
  if (lower.includes('m-pesa') || lower.includes('mpesa') || lower.includes('pochi')) {
    if (amt <= 100) return 0;
    if (amt <= 500) return 7;
    if (amt <= 1000) return 13;
    if (amt <= 1500) return 23;
    if (amt <= 2500) return 33;
    if (amt <= 3500) return 53;
    if (amt <= 5000) return 57;
    if (amt <= 7500) return 78;
    if (amt <= 10000) return 90;
    if (amt <= 15000) return 100;
    if (amt <= 20000) return 105;
    if (amt <= 250000) return 108;
    return 108 * Math.ceil(amt / 250000);
  }
  if (lower.includes('airtel')) {
    if (amt <= 100) return 0;
    if (amt <= 1000) return 10;
    if (amt <= 5000) return 35;
    if (amt <= 20000) return 75;
    return 95;
  }
  if (lower.includes('pesalink') || lower.includes('equity') || lower.includes('kcb') || lower.includes('ncba') || lower.includes('bank')) {
    if (amt <= 500) return 0;
    if (amt <= 10000) return 55;
    if (amt <= 50000) return 110;
    return 165;
  }
  return 65;
}

function normalizePaymentRailName(identifierRaw?: string, nameRaw?: string): string {
  const id = (identifierRaw ?? '').toLowerCase();
  const name = (nameRaw ?? '').trim();
  const lower = name.toLowerCase();

  if (id === 'mpesakenya' || lower.includes('m-pesa kenya') || lower === 'mpesa') return 'M-Pesa';
  if (id === 'mpesapaybill' || lower.includes('paybill')) return 'M-Pesa Paybill';
  if (id.includes('mpesatill') || lower.includes('buy goods') || lower.includes('till')) return 'M-Pesa Till';
  if (lower.includes('pochi')) return 'Pochi La Biashara';
  if (id.includes('equity') || lower.includes('equity')) return 'Equity Bank';
  if (id.includes('kcb') || lower.includes('kcb')) return 'KCB';
  if (id.includes('ncba') || lower.includes('ncba')) return 'NCBA';
  if (id.includes('coop') || lower.includes('co-op')) return 'Co-op Bank';
  if (id.includes('pesalink') || lower.includes('pesalink')) return 'Pesalink';
  if (id.includes('airtel') || lower.includes('airtel')) return 'Airtel Money';
  if (id.includes('absa') || lower.includes('absa')) return 'Absa Bank';
  if (id.includes('stanbic') || lower.includes('stanbic')) return 'Stanbic';
  if (id.includes('ecobank') || lower.includes('ecobank')) return 'Ecobank';
  if (id === 'bank' || lower === 'bank transfer') return 'Bank Transfer';
  if (name.length > 0) return name.slice(0, 28);
  return 'Bank Transfer';
}

// 1-hour live FX cache
let fxCache: {
  rates: Record<string, number>;
  updatedAt: string | null;
  fetchedAt: number;
} | null = null;
const FX_CACHE_TTL_MS = 60 * 60 * 1_000;

async function fetchLiveFxRate(fiat: AllowedP2PFiat): Promise<{
  rate: number;
  source: 'open-er-api' | 'fallback';
  updatedAt: string | null;
}> {
  if (fiat === 'USD') {
    return { rate: 1, source: 'open-er-api', updatedAt: new Date().toUTCString() };
  }
  const now = Date.now();
  if (fxCache && now - fxCache.fetchedAt < FX_CACHE_TTL_MS) {
    const cachedRate = fxCache.rates[fiat];
    if (typeof cachedRate === 'number' && cachedRate > 0) {
      return { rate: cachedRate, source: 'open-er-api', updatedAt: fxCache.updatedAt };
    }
  }
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4_500),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        rates?: Record<string, number>;
        time_last_update_utc?: string;
      };
      if (json?.rates && typeof json.rates[fiat] === 'number' && json.rates[fiat] > 0) {
        fxCache = {
          rates: json.rates,
          updatedAt: json.time_last_update_utc ?? null,
          fetchedAt: now,
        };
        return {
          rate: json.rates[fiat],
          source: 'open-er-api',
          updatedAt: fxCache.updatedAt,
        };
      }
    }
  } catch {
    // Fall through to cached or default rate
  }
  if (fxCache && typeof fxCache.rates[fiat] === 'number' && fxCache.rates[fiat] > 0) {
    return { rate: fxCache.rates[fiat], source: 'open-er-api', updatedAt: fxCache.updatedAt };
  }
  return { rate: FALLBACK_FX_RATES[fiat], source: 'fallback', updatedAt: null };
}

async function queryBinanceP2PSide(params: {
  asset: AllowedP2PAsset;
  fiat: AllowedP2PFiat;
  tradeType: 'BUY' | 'SELL';
  rows: number;
  merchantOnly: boolean;
  transAmount?: number;
}): Promise<{ ok: true; items: LiveP2PAdItem[] } | { ok: false; error: string }> {
  const payload: Record<string, unknown> = {
    asset: params.asset,
    fiat: params.fiat,
    tradeType: params.tradeType,
    page: 1,
    rows: params.rows,
    payTypes: [],
    publisherType: params.merchantOnly ? 'merchant' : null,
  };
  if (params.transAmount && params.transAmount > 0) {
    payload.transAmount = String(Math.round(params.transAmount));
  }

  try {
    const res = await fetch('https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; TradingUltimatePro/1.0)',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6_500),
    });
    if (!res.ok) {
      return { ok: false, error: `Binance P2P HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      code?: string;
      message?: string | null;
      data?: RawBinanceP2PRow[];
    };
    if (!Array.isArray(json?.data)) {
      return { ok: false, error: json?.message || 'Unexpected Binance P2P payload' };
    }

    const items: LiveP2PAdItem[] = [];
    for (const row of json.data) {
      const adv = row.adv;
      const merch = row.advertiser;
      if (!adv?.advNo || !merch?.nickName) continue;
      const price = Number(adv.price);
      const avail = Number(adv.tradableQuantity ?? adv.surplusAmount);
      const minLimit = Number(adv.minSingleTransAmount) || 0;
      const maxLimit =
        Number(adv.dynamicMaxSingleTransAmount ?? adv.maxSingleTransAmount) || minLimit;
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(avail) || avail <= 0) continue;

      const methodsRaw = Array.isArray(adv.tradeMethods) ? adv.tradeMethods : [];
      const seenRails = new Set<string>();
      const paymentMethods: string[] = [];
      const paymentIdentifiers: string[] = [];
      for (const m of methodsRaw) {
        const clean = normalizePaymentRailName(
          m.identifier,
          m.tradeMethodShortName || m.tradeMethodName
        );
        if (!seenRails.has(clean)) {
          seenRails.add(clean);
          paymentMethods.push(clean);
        }
        if (m.identifier) paymentIdentifiers.push(m.identifier);
      }
      if (paymentMethods.length === 0) paymentMethods.push('Bank Transfer');

      const finishRateRaw = Number(merch.monthFinishRate);
      const completionRate = Number.isFinite(finishRateRaw)
        ? Math.min(100, Math.max(0, Number((finishRateRaw * 100).toFixed(1))))
        : 0;
      const posRateRaw = Number(merch.positiveRate);
      const positiveRate = Number.isFinite(posRateRaw)
        ? Math.min(100, Math.max(0, Number((posRateRaw * 100).toFixed(1))))
        : 0;

      const payWindow = Number(adv.payTimeLimit) || 15;
      const isMerchant = merch.userType === 'merchant' || Boolean(merch.proMerchant);
      const ordersCount = Number(merch.monthOrderCount) || 0;
      const avgReleaseMin = Math.max(
        2,
        Math.min(payWindow, isMerchant ? 5 : ordersCount >= 100 ? 7 : 11)
      );

      items.push({
        id: `live-${params.tradeType.toLowerCase()}-${adv.advNo}`,
        advNo: String(adv.advNo),
        merchant: String(merch.nickName).slice(0, 40),
        merchantId: String(merch.userNo ?? ''),
        verified: isMerchant,
        proMerchant: Boolean(merch.proMerchant),
        isOnline: merch.isOnline !== false,
        tradesCount: ordersCount,
        completionRate,
        positiveRate,
        avgReleaseMin,
        side: params.tradeType,
        asset: params.asset,
        fiat: params.fiat,
        price,
        available: Number(avail.toFixed(4)),
        minLimit: Number(minLimit.toFixed(2)),
        maxLimit: Number(Math.max(minLimit, maxLimit).toFixed(2)),
        paymentMethods,
        paymentIdentifiers,
        paymentWindowMin: payWindow,
        pricingType: adv.priceType === 2 ? 'FLOATING' : 'FIXED',
        remarks: typeof adv.remarks === 'string' && adv.remarks.trim() ? adv.remarks.trim().slice(0, 180) : undefined,
      });
    }

    return { ok: true, items };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 120) : 'Binance P2P request failed',
    };
  }
}

function buildRailComparison(
  buyAds: LiveP2PAdItem[],
  sellAds: LiveP2PAdItem[],
  fxRate: number,
  fiat: AllowedP2PFiat,
  sampleCapitalFiat: number
): P2PRailComparisonItem[] {
  const railMap = new Map<
    string,
    { buys: LiveP2PAdItem[]; sells: LiveP2PAdItem[] }
  >();

  for (const ad of buyAds) {
    for (const rail of ad.paymentMethods) {
      const bucket = railMap.get(rail) ?? { buys: [], sells: [] };
      bucket.buys.push(ad);
      railMap.set(rail, bucket);
    }
  }
  for (const ad of sellAds) {
    for (const rail of ad.paymentMethods) {
      const bucket = railMap.get(rail) ?? { buys: [], sells: [] };
      bucket.sells.push(ad);
      railMap.set(rail, bucket);
    }
  }

  const rows: P2PRailComparisonItem[] = [];
  for (const [rail, { buys, sells }] of railMap.entries()) {
    const sortedBuys = [...buys].sort((a, b) => a.price - b.price);
    const sortedSells = [...sells].sort((a, b) => b.price - a.price);
    const bestBuy = sortedBuys[0]?.price ?? null;
    const bestSell = sortedSells[0]?.price ?? null;
    const top3B = sortedBuys.slice(0, 3);
    const top3S = sortedSells.slice(0, 3);
    const avgTop3Buy =
      top3B.length > 0 ? top3B.reduce((s, a) => s + a.price, 0) / top3B.length : null;
    const avgTop3Sell =
      top3S.length > 0 ? top3S.reduce((s, a) => s + a.price, 0) / top3S.length : null;
    const buyLiquidityUsdt = sortedBuys.reduce((s, a) => s + a.available, 0);
    const sellLiquidityUsdt = sortedSells.reduce((s, a) => s + a.available, 0);

    const grossSpreadFiat =
      bestBuy !== null && bestSell !== null ? bestSell - bestBuy : null;
    const grossSpreadPct =
      grossSpreadFiat !== null && bestBuy !== null && bestBuy > 0
        ? (grossSpreadFiat / bestBuy) * 100
        : null;

    const estFeeFiat =
      fiat === 'KES' ? estimateKenyanRailFeeKes(sampleCapitalFiat, rail) : 0;

    let estNetProfitFiat: number | null = null;
    let estNetProfitUsdt: number | null = null;
    if (bestBuy !== null && bestSell !== null && bestBuy > 0) {
      const units = sampleCapitalFiat / bestBuy;
      const grossFiat = units * (bestSell - bestBuy);
      estNetProfitFiat = grossFiat - estFeeFiat;
      estNetProfitUsdt = estNetProfitFiat / bestBuy;
    }

    rows.push({
      rail,
      buyAdCount: sortedBuys.length,
      sellAdCount: sortedSells.length,
      bestBuy,
      bestSell,
      avgTop3Buy,
      avgTop3Sell,
      buyLiquidityUsdt: Number(buyLiquidityUsdt.toFixed(2)),
      sellLiquidityUsdt: Number(sellLiquidityUsdt.toFixed(2)),
      grossSpreadFiat: grossSpreadFiat !== null ? Number(grossSpreadFiat.toFixed(4)) : null,
      grossSpreadPct: grossSpreadPct !== null ? Number(grossSpreadPct.toFixed(3)) : null,
      bestBuyVsFxPct:
        bestBuy !== null && fxRate > 0 ? Number((((bestBuy - fxRate) / fxRate) * 100).toFixed(3)) : null,
      bestSellVsFxPct:
        bestSell !== null && fxRate > 0 ? Number((((bestSell - fxRate) / fxRate) * 100).toFixed(3)) : null,
      estFeeFiatForSample: Number(estFeeFiat.toFixed(2)),
      estNetProfitFiatForSample:
        estNetProfitFiat !== null ? Number(estNetProfitFiat.toFixed(2)) : null,
      estNetProfitUsdtForSample:
        estNetProfitUsdt !== null ? Number(estNetProfitUsdt.toFixed(2)) : null,
    });
  }

  return rows.sort((a, b) => {
    const aBoth = a.buyAdCount > 0 && a.sellAdCount > 0 ? 1 : 0;
    const bBoth = b.buyAdCount > 0 && b.sellAdCount > 0 ? 1 : 0;
    if (aBoth !== bBoth) return bBoth - aBoth;
    return b.buyAdCount + b.sellAdCount - (a.buyAdCount + a.sellAdCount);
  });
}

function buildTopOpportunities(
  buyAds: LiveP2PAdItem[],
  sellAds: LiveP2PAdItem[],
  fiat: AllowedP2PFiat,
  sampleCapitalFiat: number
): P2PArbitrageOpportunity[] {
  const topBuys = [...buyAds]
    .filter((a) => a.available >= 10)
    .sort((a, b) => a.price - b.price)
    .slice(0, 8);
  const topSells = [...sellAds]
    .filter((a) => a.available >= 10)
    .sort((a, b) => b.price - a.price)
    .slice(0, 8);

  const opps: P2PArbitrageOpportunity[] = [];
  for (const b of topBuys) {
    for (const s of topSells) {
      if (b.merchant === s.merchant) continue;
      const buyRail = b.paymentMethods[0] ?? 'Bank Transfer';
      const sellRail = s.paymentMethods[0] ?? 'Bank Transfer';
      const maxUsableUsdt = Math.min(b.available, s.available);
      if (maxUsableUsdt <= 0) continue;

      const grossSpreadFiat = s.price - b.price;
      const grossSpreadPct = b.price > 0 ? (grossSpreadFiat / b.price) * 100 : 0;
      const sampleUsdt = Math.min(maxUsableUsdt, sampleCapitalFiat / b.price);
      const effectiveCapital = sampleUsdt * b.price;
      const estRailFeeFiat =
        fiat === 'KES' ? estimateKenyanRailFeeKes(effectiveCapital, buyRail) : 0;
      const estGrossProfitFiat = sampleUsdt * grossSpreadFiat;
      const estNetProfitFiat = estGrossProfitFiat - estRailFeeFiat;
      const estNetProfitUsdt = b.price > 0 ? estNetProfitFiat / b.price : 0;
      const estNetRoiPct = effectiveCapital > 0 ? (estNetProfitFiat / effectiveCapital) * 100 : 0;

      opps.push({
        id: `${b.advNo}-${s.advNo}`,
        buyAdId: b.id,
        sellAdId: s.id,
        buyMerchant: b.merchant,
        sellMerchant: s.merchant,
        buyVerified: b.verified,
        sellVerified: s.verified,
        buyCompletionRate: b.completionRate,
        sellCompletionRate: s.completionRate,
        buyRail,
        sellRail,
        buyPrice: b.price,
        sellPrice: s.price,
        grossSpreadFiat: Number(grossSpreadFiat.toFixed(4)),
        grossSpreadPct: Number(grossSpreadPct.toFixed(3)),
        maxUsableUsdt: Number(maxUsableUsdt.toFixed(2)),
        sampleFiatCapital: Number(effectiveCapital.toFixed(2)),
        sampleUsdt: Number(sampleUsdt.toFixed(2)),
        estRailFeeFiat: Number(estRailFeeFiat.toFixed(2)),
        estGrossProfitFiat: Number(estGrossProfitFiat.toFixed(2)),
        estNetProfitFiat: Number(estNetProfitFiat.toFixed(2)),
        estNetProfitUsdt: Number(estNetProfitUsdt.toFixed(2)),
        estNetRoiPct: Number(estNetRoiPct.toFixed(3)),
      });
    }
  }

  return opps
    .sort((a, b) => b.estNetProfitFiat - a.estNetProfitFiat)
    .slice(0, 8);
}

// 18-second per-query scan cache to avoid excessive upstream calls
const scanCache = new Map<string, { data: LiveP2PScanResponse; at: number }>();
const SCAN_CACHE_TTL_MS = 18_000;

export async function scanLiveBinanceP2P(options: {
  fiatRaw?: string;
  assetRaw?: string;
  rowsRaw?: number;
  merchantOnly?: boolean;
  transAmountRaw?: number;
  sampleCapitalRaw?: number;
  fresh?: boolean;
}): Promise<
  | { ok: true; data: LiveP2PScanResponse }
  | { ok: false; status: number; error: string }
> {
  const fiatUpper = String(options.fiatRaw ?? 'KES').trim().toUpperCase() as AllowedP2PFiat;
  if (!ALLOWED_FIATS.has(fiatUpper)) {
    return {
      ok: false,
      status: 400,
      error: `Unsupported fiat currency "${fiatUpper}". Allowed: KES, USD, NGN, EUR, UGX.`,
    };
  }
  const assetUpper = String(options.assetRaw ?? 'USDT').trim().toUpperCase() as AllowedP2PAsset;
  if (!ALLOWED_ASSETS.has(assetUpper)) {
    return {
      ok: false,
      status: 400,
      error: `Unsupported P2P asset "${assetUpper}". Allowed: USDT, BTC, ETH, BNB.`,
    };
  }

  const rows = Math.max(5, Math.min(20, Math.round(Number(options.rowsRaw) || 15)));
  const merchantOnly = Boolean(options.merchantOnly);
  const transAmount =
    options.transAmountRaw && Number.isFinite(options.transAmountRaw) && options.transAmountRaw > 0
      ? Math.min(100_000_000, Math.round(options.transAmountRaw))
      : undefined;

  const defaultSampleCapital =
    fiatUpper === 'KES'
      ? 50_000
      : fiatUpper === 'NGN'
        ? 500_000
        : fiatUpper === 'UGX'
          ? 1_500_000
          : 500;
  const sampleCapitalFiat =
    options.sampleCapitalRaw && Number.isFinite(options.sampleCapitalRaw) && options.sampleCapitalRaw > 0
      ? Math.min(50_000_000, options.sampleCapitalRaw)
      : transAmount ?? defaultSampleCapital;

  const cacheKey = `${assetUpper}:${fiatUpper}:${rows}:${merchantOnly ? 'M' : 'A'}:${transAmount ?? 0}:${Math.round(sampleCapitalFiat)}`;
  const now = Date.now();
  if (!options.fresh) {
    const cached = scanCache.get(cacheKey);
    if (cached && now - cached.at < SCAN_CACHE_TTL_MS) {
      return { ok: true, data: cached.data };
    }
  }

  const startedAt = Date.now();
  const [buyRes, sellRes, fx] = await Promise.all([
    queryBinanceP2PSide({
      asset: assetUpper,
      fiat: fiatUpper,
      tradeType: 'BUY',
      rows,
      merchantOnly,
      transAmount,
    }),
    queryBinanceP2PSide({
      asset: assetUpper,
      fiat: fiatUpper,
      tradeType: 'SELL',
      rows,
      merchantOnly,
      transAmount,
    }),
    fetchLiveFxRate(fiatUpper),
  ]);
  const latencyMs = Math.max(1, Date.now() - startedAt);

  if (!buyRes.ok && !sellRes.ok) {
    const empty: LiveP2PScanResponse = {
      ok: true,
      source: 'fallback',
      sourceNote: `Live Binance P2P unreachable (${buyRes.error}). Displaying local desk quotes.`,
      asset: assetUpper,
      fiat: fiatUpper,
      fetchedAt: Date.now(),
      latencyMs,
      fxRate: fx.rate,
      fxSource: fx.source,
      fxUpdatedAt: fx.updatedAt,
      sampleCapitalFiat,
      summary: {
        buyCount: 0,
        sellCount: 0,
        bestBuy: null,
        bestSell: null,
        midRate: null,
        avgTop5Buy: null,
        avgTop5Sell: null,
        grossSpreadFiat: null,
        grossSpreadPct: null,
        totalBuyLiquidityUsdt: 0,
        totalSellLiquidityUsdt: 0,
        verifiedMerchantCount: 0,
      },
      buyAds: [],
      sellAds: [],
      railComparison: [],
      topOpportunities: [],
    };
    return { ok: true, data: empty };
  }

  const buyAds = (buyRes.ok ? buyRes.items : []).sort((a, b) => a.price - b.price);
  const sellAds = (sellRes.ok ? sellRes.items : []).sort((a, b) => b.price - a.price);

  const bestBuy = buyAds[0]?.price ?? null;
  const bestSell = sellAds[0]?.price ?? null;
  const midRate = bestBuy !== null && bestSell !== null ? (bestBuy + bestSell) / 2 : bestBuy ?? bestSell;
  const top5B = buyAds.slice(0, 5);
  const top5S = sellAds.slice(0, 5);
  const avgTop5Buy =
    top5B.length > 0 ? top5B.reduce((s, a) => s + a.price, 0) / top5B.length : null;
  const avgTop5Sell =
    top5S.length > 0 ? top5S.reduce((s, a) => s + a.price, 0) / top5S.length : null;
  const grossSpreadFiat =
    bestBuy !== null && bestSell !== null ? bestSell - bestBuy : null;
  const grossSpreadPct =
    grossSpreadFiat !== null && bestBuy !== null && bestBuy > 0
      ? (grossSpreadFiat / bestBuy) * 100
      : null;

  const totalBuyLiquidityUsdt = buyAds.reduce((s, a) => s + a.available, 0);
  const totalSellLiquidityUsdt = sellAds.reduce((s, a) => s + a.available, 0);
  const verifiedNames = new Set<string>();
  for (const a of [...buyAds, ...sellAds]) {
    if (a.verified) verifiedNames.add(a.merchant);
  }

  const data: LiveP2PScanResponse = {
    ok: true,
    source: 'binance-p2p-live',
    asset: assetUpper,
    fiat: fiatUpper,
    fetchedAt: Date.now(),
    latencyMs,
    fxRate: fx.rate,
    fxSource: fx.source,
    fxUpdatedAt: fx.updatedAt,
    sampleCapitalFiat,
    summary: {
      buyCount: buyAds.length,
      sellCount: sellAds.length,
      bestBuy,
      bestSell,
      midRate: midRate !== null ? Number(midRate.toFixed(4)) : null,
      avgTop5Buy: avgTop5Buy !== null ? Number(avgTop5Buy.toFixed(4)) : null,
      avgTop5Sell: avgTop5Sell !== null ? Number(avgTop5Sell.toFixed(4)) : null,
      grossSpreadFiat: grossSpreadFiat !== null ? Number(grossSpreadFiat.toFixed(4)) : null,
      grossSpreadPct: grossSpreadPct !== null ? Number(grossSpreadPct.toFixed(3)) : null,
      totalBuyLiquidityUsdt: Number(totalBuyLiquidityUsdt.toFixed(2)),
      totalSellLiquidityUsdt: Number(totalSellLiquidityUsdt.toFixed(2)),
      verifiedMerchantCount: verifiedNames.size,
    },
    buyAds,
    sellAds,
    railComparison: buildRailComparison(buyAds, sellAds, fx.rate, fiatUpper, sampleCapitalFiat),
    topOpportunities: buildTopOpportunities(buyAds, sellAds, fiatUpper, sampleCapitalFiat),
  };

  if (scanCache.size > 32) scanCache.clear();
  scanCache.set(cacheKey, { data, at: data.fetchedAt });
  return { ok: true, data };
}
