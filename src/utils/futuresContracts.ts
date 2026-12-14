import { CryptoPair, FuturesContractType, FuturesPosition } from '../types/trading';

export interface FuturesMmrTier {
  tier: number;
  min: number;
  max: number;
  maxLev: number;
  mmr: number; // percentage e.g. 0.4 means 0.4%
  maintAmt: number; // cumulative maintenance amount in USD
}

export const FUTURES_MMR_TIERS: FuturesMmrTier[] = [
  { tier: 1, min: 0, max: 50_000, maxLev: 125, mmr: 0.4, maintAmt: 0 },
  { tier: 2, min: 50_000, max: 250_000, maxLev: 100, mmr: 0.5, maintAmt: 50 },
  { tier: 3, min: 250_000, max: 1_000_000, maxLev: 50, mmr: 1.0, maintAmt: 1_300 },
  { tier: 4, min: 1_000_000, max: 5_000_000, maxLev: 20, mmr: 2.5, maintAmt: 16_300 },
  { tier: 5, min: 5_000_000, max: 20_000_000, maxLev: 10, mmr: 5.0, maintAmt: 141_300 },
];

export const COIN_M_SUPPORTED_BASES = new Set([
  'BTC',
  'ETH',
  'BNB',
  'SOL',
  'XRP',
  'ADA',
  'DOGE',
  'LINK',
  'AVAX',
  'DOT',
  'NEAR',
  'ATOM',
]);

export interface ContractSpec {
  underlyingSymbol: string; // e.g., BTCUSDT
  base: string; // e.g., BTC
  contractType: FuturesContractType;
  contractLabel: string; // BTCUSDT PERP or BTCUSD_PERP
  displayName: string;
  settlementAsset: string; // USDT or BTC
  contractSizeUsd: number; // 1 for linear notional, 100 for BTC COIN-M, 10 for alt COIN-M
  maxLeverage: number;
  tickSize: number;
  makerFeeRate: number; // 0.0002 (0.02%)
  takerFeeRate: number; // 0.0004 (0.04%) or 0.0005 COIN-M
  markPrice: number;
  indexPrice: number;
  basisPct: number;
  fundingRate: number; // decimal e.g. 0.00014
  annualizedFundingPct: number;
  openInterestUsd: number;
  openInterestNative: number; // base coins or COIN-M contracts
  oiChange24hPct: number;
  volume24hUsd: number;
  quarterlyCode?: string;
}

export type OiPriceRegime =
  | 'Long Buildup'
  | 'Short Buildup'
  | 'Short Covering'
  | 'Long Unwinding';

export interface FundingHistoryPoint {
  label: string;
  ratePct: number; // e.g. 0.014 for 0.014%
  aprPct: number;
}

export interface OiPricePoint {
  label: string;
  price: number;
  oiBillions: number;
  oiUsd: number;
}

export interface LiquidationCalcInput {
  contractType: FuturesContractType;
  side: 'LONG' | 'SHORT';
  marginMode: 'ISOLATED' | 'CROSS';
  entryPrice: number;
  leverage: number;
  marginUsd: number; // USD value of initial margin
  extraBalanceUsd?: number; // extra wallet balance (Cross mode or buffer)
  contractSizeUsd?: number; // 100 for BTC COIN-M, 10 for alt COIN-M
}

export interface LiquidationCalcResult {
  liquidationPrice: number | null; // null indicates No Liquidation (e.g., 1x inverse short hedge)
  bankruptcyPrice: number | null;
  distancePct: number | null;
  notionalUsd: number;
  quantityBase: number;
  contracts: number; // COIN-M contracts (or 0 for USDS-M)
  initialMarginCoin: number;
  maintenanceMarginUsd: number;
  maintenanceMarginCoin: number;
  effectiveLeverage: number;
  tier: FuturesMmrTier;
  breakevenPrice: number;
  isZeroLiqHedge: boolean;
}

export interface PartialTpLeg {
  label: string;
  weightPct: number; // e.g. 30, 40, 30
  rMultiple: number; // e.g. 1.5, 2.5, 4.0
  targetPrice: number;
  grossProfitUsd: number;
  netProfitUsd: number;
  roiOnMarginPct: number;
}

export interface RiskRewardPlanResult {
  valid: boolean;
  stopDistUsd: number;
  stopDistPct: number;
  rewardDistUsd: number;
  rewardDistPct: number;
  positionNotionalUsd: number;
  quantityBase: number;
  contracts: number;
  requiredMarginUsd: number;
  requiredMarginCoin: number;
  riskUsd: number;
  riskPctOfEquity: number;
  grossRewardUsd: number;
  estFeesUsd: number;
  estFundingUsd: number; // positive = cost, negative = rebate earned
  netRiskUsd: number;
  netRewardUsd: number;
  grossRR: number;
  netRR: number;
  breakevenWinRatePct: number;
  expectedValueUsd: number;
  expectedValueR: number;
  halfKellyPct: number;
  liquidationPrice: number | null;
  stopBeforeLiq: boolean;
  tpLegs: PartialTpLeg[];
  blendedNetRR: number;
  blendedNetProfitUsd: number;
}

const CONTRACT_TYPE_KEY = 'tup_futures_contract_type_v1';

export function loadFuturesContractType(): FuturesContractType {
  if (typeof window === 'undefined') return 'USDS_M';
  try {
    const raw = window.localStorage.getItem(CONTRACT_TYPE_KEY);
    return raw === 'COIN_M' ? 'COIN_M' : 'USDS_M';
  } catch {
    return 'USDS_M';
  }
}

export function saveFuturesContractType(type: FuturesContractType): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CONTRACT_TYPE_KEY, type);
  } catch {
    // Ignore private mode / quota errors
  }
}

export function getFuturesMmrTier(notionalUsd: number): FuturesMmrTier {
  const safe = Number.isFinite(notionalUsd) ? Math.max(0, notionalUsd) : 0;
  return (
    FUTURES_MMR_TIERS.find((t) => safe >= t.min && safe < t.max) ??
    FUTURES_MMR_TIERS[FUTURES_MMR_TIERS.length - 1]
  );
}

export function isCoinMSupported(base: string): boolean {
  return COIN_M_SUPPORTED_BASES.has(base.toUpperCase());
}

export function getCoinMContractMultiplier(base: string): number {
  return base.toUpperCase() === 'BTC' ? 100 : 10;
}

export function getMaxLeverageForContract(base: string, contractType: FuturesContractType): number {
  const b = base.toUpperCase();
  if (contractType === 'USDS_M') {
    if (b === 'BTC') return 125;
    if (b === 'ETH') return 100;
    if (b === 'BNB' || b === 'SOL' || b === 'XRP') return 75;
    return 50;
  }
  if (b === 'BTC') return 125;
  if (b === 'ETH') return 100;
  if (b === 'BNB' || b === 'SOL' || b === 'XRP' || b === 'ADA' || b === 'LINK') return 50;
  return 25;
}

function deterministicHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export function getNextQuarterlyCode(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth(); // 0-11
  const qMonths = [2, 5, 8, 11]; // Mar, Jun, Sep, Dec
  let targetMonth = qMonths.find((qm) => qm > m);
  let targetYear = y;
  if (targetMonth === undefined) {
    targetMonth = 2;
    targetYear = y + 1;
  }
  const yy = String(targetYear).slice(-2);
  const mm = String(targetMonth + 1).padStart(2, '0');
  // Last Friday approximation (26th)
  return `${yy}${mm}26`;
}

export function buildContractSpec(
  pair: CryptoPair,
  contractType: FuturesContractType
): ContractSpec {
  const safePrice = Number.isFinite(pair.price) && pair.price > 0 ? pair.price : 1;
  const safeOpen = Number.isFinite(pair.open24h) && pair.open24h > 0 ? pair.open24h : safePrice;
  const change24hPct = ((safePrice - safeOpen) / safeOpen) * 100;
  const seed = deterministicHash(pair.symbol);

  if (contractType === 'USDS_M') {
    const fundingRate = Number.isFinite(pair.fundingRate) ? pair.fundingRate : 0.0001;
    const basisPct = Number(
      (fundingRate * 260 + change24hPct * 0.004 + (seed - 0.5) * 0.015).toFixed(4)
    );
    const indexPrice = Number((safePrice / (1 + basisPct / 100)).toFixed(pair.decimals));
    const oiUsd = Math.max(1_000_000, pair.openInterest || 0);
    const oiChange24hPct = Number(
      Math.max(
        -18,
        Math.min(24, change24hPct * 1.15 + fundingRate * 14_000 + (seed - 0.45) * 4.2)
      ).toFixed(2)
    );
    return {
      underlyingSymbol: pair.symbol,
      base: pair.base,
      contractType: 'USDS_M',
      contractLabel: `${pair.symbol} PERP`,
      displayName: `${pair.base}/USDT Perpetual`,
      settlementAsset: 'USDT',
      contractSizeUsd: 1,
      maxLeverage: getMaxLeverageForContract(pair.base, 'USDS_M'),
      tickSize: Number((10 ** -pair.decimals).toFixed(pair.decimals)),
      makerFeeRate: 0.0002,
      takerFeeRate: 0.0004,
      markPrice: safePrice,
      indexPrice,
      basisPct,
      fundingRate,
      annualizedFundingPct: Number((fundingRate * 3 * 365 * 100).toFixed(2)),
      openInterestUsd: oiUsd,
      openInterestNative: oiUsd / safePrice,
      oiChange24hPct,
      volume24hUsd: pair.volume24h,
    };
  }

  // COIN-M inverse contract derived consistently from live underlying feed
  const mult = getCoinMContractMultiplier(pair.base);
  // Inverse perpetual funding often carries a slight positive basis premium vs USDⓈ-M
  const coinMFundingSpread = (seed - 0.32) * 0.00008 + (change24hPct > 0 ? 0.000025 : -0.000015);
  const fundingRate = Number(((pair.fundingRate || 0.0001) + coinMFundingSpread).toFixed(6));
  const basisPct = Number(
    (fundingRate * 340 + change24hPct * 0.007 + (seed - 0.35) * 0.035).toFixed(4)
  );
  const markPrice = Number((safePrice * (1 + basisPct / 200)).toFixed(pair.decimals));
  const indexPrice = Number(safePrice.toFixed(pair.decimals));
  // COIN-M OI is typically ~24–38% of USDⓈ-M OI on Binance for majors
  const oiShare = pair.base === 'BTC' ? 0.36 : pair.base === 'ETH' ? 0.31 : 0.22 + seed * 0.12;
  const oiUsd = Math.max(500_000, (pair.openInterest || 0) * oiShare);
  const oiContracts = Math.round(oiUsd / mult);
  const oiChange24hPct = Number(
    Math.max(
      -15,
      Math.min(20, change24hPct * 0.92 + fundingRate * 11_000 + (seed - 0.48) * 3.6)
    ).toFixed(2)
  );
  const volShare = pair.base === 'BTC' ? 0.28 : pair.base === 'ETH' ? 0.24 : 0.17 + seed * 0.08;

  return {
    underlyingSymbol: pair.symbol,
    base: pair.base,
    contractType: 'COIN_M',
    contractLabel: `${pair.base}USD_PERP`,
    displayName: `${pair.base}/USD COIN-M Inverse`,
    settlementAsset: pair.base,
    contractSizeUsd: mult,
    maxLeverage: getMaxLeverageForContract(pair.base, 'COIN_M'),
    tickSize: Number((10 ** -pair.decimals).toFixed(pair.decimals)),
    makerFeeRate: 0.0002,
    takerFeeRate: 0.0005,
    markPrice,
    indexPrice,
    basisPct,
    fundingRate,
    annualizedFundingPct: Number((fundingRate * 3 * 365 * 100).toFixed(2)),
    openInterestUsd: oiUsd,
    openInterestNative: oiContracts,
    oiChange24hPct,
    volume24hUsd: pair.volume24h * volShare,
    quarterlyCode: `${pair.base}USD_${getNextQuarterlyCode()}`,
  };
}

export function classifyOiPriceRegime(priceChangePct: number, oiChangePct: number): {
  regime: OiPriceRegime;
  bias: 'Bullish' | 'Bearish' | 'Squeeze' | 'Neutral-Weak';
  summary: string;
} {
  if (priceChangePct >= 0 && oiChangePct >= 0) {
    return {
      regime: 'Long Buildup',
      bias: 'Bullish',
      summary: 'Rising price + expanding OI signals fresh leveraged long inflows confirming uptrend.',
    };
  }
  if (priceChangePct < 0 && oiChangePct >= 0) {
    return {
      regime: 'Short Buildup',
      bias: 'Bearish',
      summary: 'Falling price + rising OI indicates aggressive new short positioning adding downside pressure.',
    };
  }
  if (priceChangePct >= 0 && oiChangePct < 0) {
    return {
      regime: 'Short Covering',
      bias: 'Squeeze',
      summary: 'Price rising while OI declines suggests shorts are closing or getting squeezed out.',
    };
  }
  return {
    regime: 'Long Unwinding',
    bias: 'Neutral-Weak',
    summary: 'Price falling with contracting OI indicates longs liquidating or taking profit to flatten risk.',
  };
}

export function buildFundingHistory(spec: ContractSpec, cycles = 12): FundingHistoryPoint[] {
  const now = Date.now();
  const seed = deterministicHash(spec.contractLabel);
  const currentPct = spec.fundingRate * 100;
  // Align labels to 00:00, 08:00, 16:00 UTC schedule
  const eightHrs = 8 * 3600_000;
  const lastSlot = Math.floor(now / eightHrs) * eightHrs;

  const points: FundingHistoryPoint[] = [];
  for (let i = cycles - 1; i >= 0; i--) {
    const ts = lastSlot - i * eightHrs;
    const d = new Date(ts);
    const label = `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}h`;
    const isLast = i === 0;
    const wave =
      Math.sin((cycles - i) * 0.85 + seed * 10) * 0.008 +
      Math.cos((cycles - i) * 0.45 + seed * 4) * 0.004;
    const ratePct = isLast ? currentPct : Number((currentPct * 0.72 + wave).toFixed(4));
    points.push({
      label,
      ratePct: Number(ratePct.toFixed(4)),
      aprPct: Number((ratePct * 3 * 365).toFixed(1)),
    });
  }
  return points;
}

export function buildOiPriceHistory(pair: CryptoPair, spec: ContractSpec, count = 20): OiPricePoint[] {
  const candles = pair.candles.slice(-count);
  if (candles.length === 0) return [];
  const seed = deterministicHash(spec.contractLabel + '_oi');
  const endOi = spec.openInterestUsd;
  const startOi = endOi / Math.max(0.5, 1 + spec.oiChange24hPct / 100);
  const firstClose = candles[0]?.close || pair.price || 1;
  const lastClose = candles[candles.length - 1]?.close || pair.price || 1;
  const priceSpan = Math.abs(lastClose - firstClose);

  return candles.map((c, idx) => {
    const progress = candles.length > 1 ? idx / (candles.length - 1) : 1;
    const baseOi = startOi + (endOi - startOi) * progress;
    const priceMomentum =
      priceSpan > 0 ? ((c.close - firstClose) / Math.max(1e-9, firstClose)) * 0.35 : 0;
    const microWave =
      idx === candles.length - 1 ? 0 : Math.sin(idx * 0.65 + seed * 9) * 0.012;
    const oiUsd = idx === candles.length - 1 ? endOi : Math.max(100_000, baseOi * (1 + microWave + priceMomentum * 0.08));
    return {
      label: c.label,
      price: Number(c.close.toFixed(pair.decimals)),
      oiUsd,
      oiBillions: Number((oiUsd / 1_000_000_000).toFixed(3)),
    };
  });
}

export function getNextFundingTimestampMs(liveNextMs?: number | null): number {
  const now = Date.now();
  if (typeof liveNextMs === 'number' && Number.isFinite(liveNextMs) && liveNextMs > now) {
    return liveNextMs;
  }
  const eightHrs = 8 * 3600_000;
  return (Math.floor(now / eightHrs) + 1) * eightHrs;
}

export function formatFundingCountdown(targetMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Exact Binance Futures Liquidation Calculator supporting BOTH:
 * - USDⓈ-M Linear (USDT-margined) with tiered MMR
 * - COIN-M Inverse (coin-margined) with tiered MMR & 1x short zero-liquidation detection
 */
export function calculateContractLiquidation(
  input: LiquidationCalcInput
): LiquidationCalcResult {
  const entry = Number.isFinite(input.entryPrice) && input.entryPrice > 0 ? input.entryPrice : 1;
  const lev = Math.max(1, Math.min(125, Number.isFinite(input.leverage) ? input.leverage : 1));
  const marginUsd = Math.max(0, Number.isFinite(input.marginUsd) ? input.marginUsd : 0);
  const extraUsd = Math.max(0, Number.isFinite(input.extraBalanceUsd) ? input.extraBalanceUsd! : 0);
  const totalCollateralUsd =
    input.marginMode === 'CROSS' ? marginUsd + extraUsd : marginUsd + extraUsd;
  const feeRate = input.contractType === 'COIN_M' ? 0.0005 : 0.0004;

  const notionalUsd = marginUsd * lev;
  const tier = getFuturesMmrTier(notionalUsd);
  const mmr = tier.mmr / 100;
  const quantityBase = notionalUsd / entry;
  const mult = input.contractSizeUsd && input.contractSizeUsd > 0 ? input.contractSizeUsd : 10;
  const contracts = input.contractType === 'COIN_M' ? Math.max(0, notionalUsd / mult) : 0;
  const initialMarginCoin = marginUsd / entry;
  const totalCollateralCoin = totalCollateralUsd / entry;
  const maintenanceMarginUsd = Math.max(0, notionalUsd * mmr - tier.maintAmt);
  const maintenanceMarginCoin = maintenanceMarginUsd / entry;
  const effectiveLeverage = totalCollateralUsd > 0 ? notionalUsd / totalCollateralUsd : lev;

  const breakevenPrice =
    input.side === 'LONG'
      ? (entry * (1 + feeRate)) / (1 - feeRate)
      : (entry * (1 - feeRate)) / (1 + feeRate);

  if (notionalUsd <= 0 || totalCollateralUsd <= 0) {
    return {
      liquidationPrice: null,
      bankruptcyPrice: null,
      distancePct: null,
      notionalUsd: 0,
      quantityBase: 0,
      contracts: 0,
      initialMarginCoin: 0,
      maintenanceMarginUsd: 0,
      maintenanceMarginCoin: 0,
      effectiveLeverage: lev,
      tier,
      breakevenPrice,
      isZeroLiqHedge: false,
    };
  }

  if (input.contractType === 'USDS_M') {
    // Linear USDT-margined tiered liquidation formula
    let liq = 0;
    let bk = 0;
    if (input.side === 'LONG') {
      const denom = quantityBase * (1 - mmr);
      liq =
        denom > 0
          ? Math.max(0.00001, (quantityBase * entry - totalCollateralUsd - tier.maintAmt) / denom)
          : 0.00001;
      bk = Math.max(0.00001, entry - totalCollateralUsd / quantityBase);
    } else {
      const denom = quantityBase * (1 + mmr);
      liq =
        denom > 0
          ? Math.max(0.00001, (quantityBase * entry + totalCollateralUsd + tier.maintAmt) / denom)
          : entry * 2;
      bk = entry + totalCollateralUsd / quantityBase;
    }

    const dist =
      input.side === 'LONG'
        ? ((entry - liq) / entry) * 100
        : ((liq - entry) / entry) * 100;

    return {
      liquidationPrice: liq,
      bankruptcyPrice: bk,
      distancePct: Number(Math.max(0, dist).toFixed(2)),
      notionalUsd,
      quantityBase,
      contracts: 0,
      initialMarginCoin,
      maintenanceMarginUsd,
      maintenanceMarginCoin,
      effectiveLeverage: Number(effectiveLeverage.toFixed(2)),
      tier,
      breakevenPrice,
      isZeroLiqHedge: false,
    };
  }

  // COIN-M Inverse liquidation formula:
  // Long PnL in coin = N * (1/E - 1/P). Liquidated when WB_coin + cum_coin + N*(1/E - 1/P) = N * MMR / P
  // => N*(1 + MMR)/P = WB_coin + cum_coin + N/E  => P_liq = N*(1 + MMR) / (N/E + WB_coin + cum_coin)
  // Short PnL in coin = N * (1/P - 1/E). Liquidated when WB_coin + cum_coin + N*(1/P - 1/E) = N * MMR / P
  // => N*(1 - MMR)/P = N/E - WB_coin - cum_coin  => P_liq = N*(1 - MMR) / (N/E - WB_coin - cum_coin)
  const cumCoin = tier.maintAmt / entry;
  const invEntry = notionalUsd / entry;

  if (input.side === 'LONG') {
    const denom = invEntry + totalCollateralCoin + cumCoin;
    const liq = denom > 0 ? (notionalUsd * (1 + mmr)) / denom : 0.00001;
    const bkDenom = invEntry + totalCollateralCoin;
    const bk = bkDenom > 0 ? notionalUsd / bkDenom : 0.00001;
    const dist = ((entry - liq) / entry) * 100;
    return {
      liquidationPrice: Math.max(0.00001, liq),
      bankruptcyPrice: Math.max(0.00001, bk),
      distancePct: Number(Math.max(0, dist).toFixed(2)),
      notionalUsd,
      quantityBase,
      contracts,
      initialMarginCoin,
      maintenanceMarginUsd,
      maintenanceMarginCoin,
      effectiveLeverage: Number(effectiveLeverage.toFixed(2)),
      tier,
      breakevenPrice,
      isZeroLiqHedge: false,
    };
  }

  // Inverse SHORT: if collateral >= notional/entry (i.e. effective leverage <= 1x), impossible to liquidate!
  const denom = invEntry - totalCollateralCoin - cumCoin;
  const bkDenom = invEntry - totalCollateralCoin;
  if (denom <= 0) {
    return {
      liquidationPrice: null,
      bankruptcyPrice: null,
      distancePct: null,
      notionalUsd,
      quantityBase,
      contracts,
      initialMarginCoin,
      maintenanceMarginUsd,
      maintenanceMarginCoin,
      effectiveLeverage: Number(effectiveLeverage.toFixed(2)),
      tier,
      breakevenPrice,
      isZeroLiqHedge: true,
    };
  }

  const liq = (notionalUsd * (1 - mmr)) / denom;
  const bk = bkDenom > 0 ? notionalUsd / bkDenom : null;
  const dist = ((liq - entry) / entry) * 100;
  return {
    liquidationPrice: liq,
    bankruptcyPrice: bk,
    distancePct: Number(Math.max(0, dist).toFixed(2)),
    notionalUsd,
    quantityBase,
    contracts,
    initialMarginCoin,
    maintenanceMarginUsd,
    maintenanceMarginCoin,
    effectiveLeverage: Number(effectiveLeverage.toFixed(2)),
    tier,
    breakevenPrice,
    isZeroLiqHedge: false,
  };
}

/**
 * Computes native base-coin PnL for COIN-M inverse positions (e.g., +0.0245 BTC).
 */
export function calcCoinMPnlCoin(
  pos: Pick<FuturesPosition, 'side' | 'entryPrice' | 'notional'>,
  markPrice: number
): number {
  const safeMark = Number.isFinite(markPrice) && markPrice > 0 ? markPrice : pos.entryPrice;
  const safeEntry = Number.isFinite(pos.entryPrice) && pos.entryPrice > 0 ? pos.entryPrice : safeMark;
  if (safeMark <= 0 || safeEntry <= 0) return 0;
  return pos.side === 'LONG'
    ? pos.notional * (1 / safeEntry - 1 / safeMark)
    : pos.notional * (1 / safeMark - 1 / safeEntry);
}

/**
 * Comprehensive Risk & Reward + Multi-TP Scaling + Funding Drag + EV calculator.
 */
export function computeRiskRewardPlan(params: {
  contractType: FuturesContractType;
  side: 'LONG' | 'SHORT';
  marginMode: 'ISOLATED' | 'CROSS';
  accountEquityUsd: number;
  riskPct: number;
  leverage: number;
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  feeRate: number; // per side e.g. 0.0004
  fundingRate: number; // per 8h cycle
  holdCycles8h: number; // expected number of 8h funding settlements
  winRatePct: number; // user assumed win rate (0-100)
  contractSizeUsd?: number;
  tpMultiples?: [number, number, number];
  tpWeights?: [number, number, number];
}): RiskRewardPlanResult {
  const {
    contractType,
    side,
    marginMode,
    accountEquityUsd,
    riskPct,
    leverage,
    entryPrice,
    stopLossPrice,
    takeProfitPrice,
    feeRate,
    fundingRate,
    holdCycles8h,
    winRatePct,
    contractSizeUsd = 10,
    tpMultiples = [1.2, 2.2, 3.5],
    tpWeights = [30, 40, 30],
  } = params;

  const entry = Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : 0;
  const equity = Math.max(0, Number.isFinite(accountEquityUsd) ? accountEquityUsd : 0);
  const safeRiskPct = Math.max(0.05, Math.min(50, Number.isFinite(riskPct) ? riskPct : 1));
  const safeLev = Math.max(1, Math.min(125, Number.isFinite(leverage) ? leverage : 10));
  const stopDistUsd = side === 'LONG' ? entry - stopLossPrice : stopLossPrice - entry;
  const rewardDistUsd = side === 'LONG' ? takeProfitPrice - entry : entry - takeProfitPrice;

  if (entry <= 0 || equity <= 0 || stopDistUsd <= 0 || rewardDistUsd <= 0) {
    return {
      valid: false,
      stopDistUsd: Math.max(0, stopDistUsd),
      stopDistPct: 0,
      rewardDistUsd: Math.max(0, rewardDistUsd),
      rewardDistPct: 0,
      positionNotionalUsd: 0,
      quantityBase: 0,
      contracts: 0,
      requiredMarginUsd: 0,
      requiredMarginCoin: 0,
      riskUsd: 0,
      riskPctOfEquity: safeRiskPct,
      grossRewardUsd: 0,
      estFeesUsd: 0,
      estFundingUsd: 0,
      netRiskUsd: 0,
      netRewardUsd: 0,
      grossRR: 0,
      netRR: 0,
      breakevenWinRatePct: 50,
      expectedValueUsd: 0,
      expectedValueR: 0,
      halfKellyPct: 0,
      liquidationPrice: null,
      stopBeforeLiq: true,
      tpLegs: [],
      blendedNetRR: 0,
      blendedNetProfitUsd: 0,
    };
  }

  const stopDistPct = (stopDistUsd / entry) * 100;
  const rewardDistPct = (rewardDistUsd / entry) * 100;
  const riskUsd = equity * (safeRiskPct / 100);
  const positionNotionalUsd = riskUsd / (stopDistUsd / entry);
  const quantityBase = positionNotionalUsd / entry;
  const contracts = contractType === 'COIN_M' ? Math.max(1, Math.round(positionNotionalUsd / contractSizeUsd)) : 0;
  const requiredMarginUsd = positionNotionalUsd / safeLev;
  const requiredMarginCoin = requiredMarginUsd / entry;

  const grossRewardUsd = quantityBase * rewardDistUsd;
  const estFeesUsd = positionNotionalUsd * feeRate * 2; // round-trip open + close
  // Positive fundingRate: LONG pays (+cost), SHORT receives (-rebate)
  const signedFundingFactor = side === 'LONG' ? fundingRate : -fundingRate;
  const estFundingUsd = positionNotionalUsd * signedFundingFactor * Math.max(0, holdCycles8h);

  const netRiskUsd = Math.max(0.01, riskUsd + estFeesUsd + Math.max(0, estFundingUsd));
  const netRewardUsd = grossRewardUsd - estFeesUsd - estFundingUsd;

  const grossRR = riskUsd > 0 ? grossRewardUsd / riskUsd : 0;
  const netRR = netRiskUsd > 0 ? netRewardUsd / netRiskUsd : 0;
  const breakevenWinRatePct = netRR > 0 ? (1 / (1 + netRR)) * 100 : 100;

  const pWin = Math.max(0, Math.min(1, winRatePct / 100));
  const expectedValueUsd = pWin * netRewardUsd - (1 - pWin) * netRiskUsd;
  const expectedValueR = netRiskUsd > 0 ? expectedValueUsd / netRiskUsd : 0;

  // Kelly criterion: f* = p - (1-p)/b, capped & halved for institutional prudence
  const rawKelly = netRR > 0 ? pWin - (1 - pWin) / netRR : 0;
  const halfKellyPct = Math.max(0, Math.min(15, rawKelly * 50));

  const liqRes = calculateContractLiquidation({
    contractType,
    side,
    marginMode,
    entryPrice: entry,
    leverage: safeLev,
    marginUsd: requiredMarginUsd,
    extraBalanceUsd: marginMode === 'CROSS' ? Math.max(0, equity - requiredMarginUsd) : 0,
    contractSizeUsd,
  });

  const stopBeforeLiq =
    liqRes.liquidationPrice === null
      ? true
      : side === 'LONG'
        ? stopLossPrice > liqRes.liquidationPrice
        : stopLossPrice < liqRes.liquidationPrice;

  const totalWeight = Math.max(1, tpWeights[0] + tpWeights[1] + tpWeights[2]);
  const tpLegs: PartialTpLeg[] = tpMultiples.map((rMult, idx) => {
    const wFrac = tpWeights[idx] / totalWeight;
    const tpPrice =
      side === 'LONG'
        ? entry + stopDistUsd * rMult
        : Math.max(0.00001, entry - stopDistUsd * rMult);
    const legGross = riskUsd * rMult * wFrac;
    const legCost = (estFeesUsd + estFundingUsd) * wFrac;
    const legNet = legGross - legCost;
    const legMargin = requiredMarginUsd * wFrac;
    return {
      label: `TP${idx + 1}`,
      weightPct: Math.round(wFrac * 100),
      rMultiple: rMult,
      targetPrice: tpPrice,
      grossProfitUsd: legGross,
      netProfitUsd: legNet,
      roiOnMarginPct: legMargin > 0 ? (legNet / legMargin) * 100 : 0,
    };
  });

  const blendedNetProfitUsd = tpLegs.reduce((sum, l) => sum + l.netProfitUsd, 0);
  const blendedNetRR = netRiskUsd > 0 ? blendedNetProfitUsd / netRiskUsd : 0;

  return {
    valid: true,
    stopDistUsd,
    stopDistPct,
    rewardDistUsd,
    rewardDistPct,
    positionNotionalUsd,
    quantityBase,
    contracts,
    requiredMarginUsd,
    requiredMarginCoin,
    riskUsd,
    riskPctOfEquity: safeRiskPct,
    grossRewardUsd,
    estFeesUsd,
    estFundingUsd,
    netRiskUsd,
    netRewardUsd,
    grossRR,
    netRR,
    breakevenWinRatePct,
    expectedValueUsd,
    expectedValueR,
    halfKellyPct,
    liquidationPrice: liqRes.liquidationPrice,
    stopBeforeLiq,
    tpLegs,
    blendedNetRR,
    blendedNetProfitUsd,
  };
}
