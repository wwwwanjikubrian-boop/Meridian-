import type { FuturesRiskSettings, TradeRecord } from '../types/trading';

export interface RiskCheckResult {
  allowed: boolean;
  title?: string;
  reason?: string;
}

/**
 * Pure Client Pre-Trade Risk Guardrail Engine (Core Application Engine).
 * Server-side Binance executions additionally run authoritative dual-gate risk checks.
 */
export function evaluateFuturesGuardrails(params: {
  marginUsdt: number;
  leverage: number;
  availableCashUsdt: number;
  openPositionsCount: number;
  riskSettings: FuturesRiskSettings;
  tradeHistory: TradeRecord[];
  feeRate?: number;
}): RiskCheckResult {
  const {
    marginUsdt,
    leverage,
    availableCashUsdt,
    openPositionsCount,
    riskSettings,
    tradeHistory,
    feeRate = 0.0004,
  } = params;

  if (!Number.isFinite(marginUsdt) || !Number.isFinite(leverage) || leverage <= 0) {
    return {
      allowed: false,
      title: 'Invalid order parameters',
      reason: 'Enter a valid positive margin and leverage.',
    };
  }
  if (marginUsdt < 10) {
    return {
      allowed: false,
      title: 'Order too small',
      reason: 'Minimum margin is $10.00 USDT.',
    };
  }

  if (riskSettings.enforceGuardrails) {
    if (leverage > riskSettings.maxLeverage) {
      return {
        allowed: false,
        title: 'Blocked by Risk Control',
        reason: `Requested ${leverage}x exceeds your ${riskSettings.maxLeverage}x leverage cap.`,
      };
    }
    if (openPositionsCount >= riskSettings.maxOpenPositions) {
      return {
        allowed: false,
        title: 'Position limit reached',
        reason: `Maximum ${riskSettings.maxOpenPositions} open futures positions allowed by Risk Control.`,
      };
    }
    const dailyFuturesLoss = Math.abs(
      tradeHistory
        .filter((t) => t.isToday && t.category === 'FUTURES' && t.realizedPnl < 0)
        .reduce((s, t) => s + t.realizedPnl, 0)
    );
    if (riskSettings.lockOnDailyLimit && dailyFuturesLoss >= riskSettings.dailyLossLimitUsdt) {
      return {
        allowed: false,
        title: 'Daily loss limit active',
        reason: `Today's realized futures losses ($${dailyFuturesLoss.toFixed(0)}) reached your $${riskSettings.dailyLossLimitUsdt} limit.`,
      };
    }
  }

  const totalRequired = marginUsdt + marginUsdt * leverage * feeRate;
  if (totalRequired > availableCashUsdt) {
    return {
      allowed: false,
      title: 'Insufficient available balance',
      reason: `Need $${totalRequired.toFixed(2)} USDT (incl. fee).`,
    };
  }

  return { allowed: true };
}
