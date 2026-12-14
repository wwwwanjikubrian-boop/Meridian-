import type { FuturesPosition } from '../types/trading';
import { BINANCE_MMR_TIERS, getBinanceFuturesMmrTier, type MmrTier } from '../utils/proEngines';

export { BINANCE_MMR_TIERS, getBinanceFuturesMmrTier };
export type { MmrTier };

/**
 * Pure Trading Calculations Module (Core Application Engine).
 * Zero React, DOM, or network dependencies so formulas can be tested or upgraded independently.
 */

export function calculateFuturesPnl(
  pos: Pick<FuturesPosition, 'side' | 'entryPrice' | 'quantity' | 'margin'>,
  markPrice: number
): { pnl: number; roePct: number } {
  const safeMark = Number.isFinite(markPrice) ? markPrice : pos.entryPrice;
  const safeEntry = Number.isFinite(pos.entryPrice) ? pos.entryPrice : safeMark;
  const safeQty = Number.isFinite(pos.quantity) ? pos.quantity : 0;
  const diff = pos.side === 'LONG' ? safeMark - safeEntry : safeEntry - safeMark;
  const pnl = Number.isFinite(diff * safeQty) ? diff * safeQty : 0;
  const roePct = pos.margin > 0 && Number.isFinite(pos.margin) ? (pnl / pos.margin) * 100 : 0;
  return { pnl, roePct: Number.isFinite(roePct) ? roePct : 0 };
}

export function calculateTieredLiquidationPrice(params: {
  side: 'LONG' | 'SHORT';
  marginMode: 'ISOLATED' | 'CROSS';
  entryPrice: number;
  quantity: number;
  marginUsdt: number;
  walletBalanceUsdt?: number;
  notionalUsdt?: number;
}): {
  liquidationPrice: number;
  distancePct: number;
  tier: MmrTier;
  maintenanceMarginUsdt: number;
} {
  const { side, marginMode, entryPrice, quantity, marginUsdt, walletBalanceUsdt } = params;
  const safeEntry = Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : 0;
  const safeQty = Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
  const notional = params.notionalUsdt ?? safeEntry * safeQty;
  const tier = getBinanceFuturesMmrTier(notional);
  const maintenanceMarginUsdt = Math.max(0, notional * tier.mmr - tier.cumMaintenance);

  if (safeEntry <= 0 || safeQty <= 0) {
    return { liquidationPrice: 0, distancePct: 0, tier, maintenanceMarginUsdt: 0 };
  }

  const wb =
    marginMode === 'CROSS'
      ? Math.max(marginUsdt, walletBalanceUsdt ?? marginUsdt)
      : Math.max(0, marginUsdt);

  let liquidationPrice = 0;
  if (side === 'LONG') {
    const denom = safeQty * (1 - tier.mmr);
    liquidationPrice = denom > 0 ? Math.max(0, (safeQty * safeEntry - wb - tier.cumMaintenance) / denom) : 0;
  } else {
    const denom = safeQty * (1 + tier.mmr);
    liquidationPrice = denom > 0 ? Math.max(0, (safeQty * safeEntry + wb + tier.cumMaintenance) / denom) : 0;
  }

  const distancePct =
    side === 'LONG'
      ? ((safeEntry - liquidationPrice) / safeEntry) * 100
      : ((liquidationPrice - safeEntry) / safeEntry) * 100;

  return {
    liquidationPrice,
    distancePct: Number.isFinite(distancePct) ? distancePct : 0,
    tier,
    maintenanceMarginUsdt,
  };
}

export function calculateBreakEvenPrice(
  side: 'LONG' | 'SHORT',
  entryPrice: number,
  feeRate: number
): number {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return 0;
  const safeFee = Math.max(0, Math.min(0.05, Number.isFinite(feeRate) ? feeRate : 0));
  return side === 'LONG'
    ? (entryPrice * (1 + safeFee)) / (1 - safeFee)
    : (entryPrice * (1 - safeFee)) / (1 + safeFee);
}

export function calculateP2PSpread(params: {
  buyPrice: number;
  sellPrice: number;
  capitalFiat: number;
  railFeePct?: number;
  midRate: number;
}): {
  grossSpreadFiat: number;
  grossSpreadPct: number;
  netSpreadPct: number;
  profitFiat: number;
  profitUsdt: number;
} {
  const { buyPrice, sellPrice, capitalFiat, midRate } = params;
  const feePct = Math.max(0, params.railFeePct ?? 0);
  if (buyPrice <= 0 || sellPrice <= 0 || capitalFiat <= 0 || midRate <= 0) {
    return { grossSpreadFiat: 0, grossSpreadPct: 0, netSpreadPct: 0, profitFiat: 0, profitUsdt: 0 };
  }
  const grossSpreadFiat = sellPrice - buyPrice;
  const grossSpreadPct = (grossSpreadFiat / buyPrice) * 100;
  const netSpreadPct = grossSpreadPct - feePct;
  const units = capitalFiat / buyPrice;
  const profitFiat = units * sellPrice - capitalFiat - capitalFiat * (feePct / 100);
  return {
    grossSpreadFiat: Number(grossSpreadFiat.toFixed(2)),
    grossSpreadPct: Number(grossSpreadPct.toFixed(2)),
    netSpreadPct: Number(netSpreadPct.toFixed(2)),
    profitFiat: Number(profitFiat.toFixed(2)),
    profitUsdt: Number((profitFiat / midRate).toFixed(2)),
  };
}
