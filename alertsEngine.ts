import type { SpotPriceAlert, StockPriceAlert } from '../types/trading';

/**
 * Pure Alert Evaluation Engine (Core Application Engine).
 * Decouples threshold evaluation from UI rendering and polling transports.
 */
export function evaluatePriceAlerts<T extends Pick<SpotPriceAlert | StockPriceAlert, 'id' | 'symbol' | 'condition' | 'targetPrice' | 'status'>>(
  alerts: T[],
  symbol: string,
  livePrice: number
): T[] {
  if (!Number.isFinite(livePrice) || livePrice <= 0) return [];
  const triggered: T[] = [];
  for (const alert of alerts) {
    if (alert.status !== 'ACTIVE' || alert.symbol !== symbol) continue;
    if (
      (alert.condition === 'ABOVE' && livePrice >= alert.targetPrice) ||
      (alert.condition === 'BELOW' && livePrice <= alert.targetPrice)
    ) {
      triggered.push(alert);
    }
  }
  return triggered;
}
