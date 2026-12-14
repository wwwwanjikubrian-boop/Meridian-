// ============================================================================
// AUTOMATED EXECUTION ENGINE
// Receives ONLY verified single-use ConfirmationTickets from the Confirmation
// Engine and places calibrated orders cleanly in the right target book:
//   - Binance Futures (ISOLATED margin, calibrated leverage + atomic SL & TP)
//   - Automated US Stocks & ETFs Book (LONG/SHORT + SL/TP1/TP2)
// ============================================================================

import { executeApprovedBinanceOrder } from './exchangeExecutionLayer.ts';
import { type ExecutionOrderRequest } from './riskEngineLayer.ts';
import {
  consumeConfirmationTicket,
  type ConfirmationTicket,
} from './confirmationEngineLayer.ts';
import { formatPriceSmart, roundTo } from './quantIndicatorsLayer.ts';

export interface AutomatedExecutionTelemetry {
  engineId: 'automation_executor';
  name: string;
  status: 'READY_DISPATCH';
  futuresDispatchedCount: number;
  stocksDispatchedCount: number;
  rejectedUnconfirmedCount: number;
  lastExecutionAt: number | null;
  lastExecutionTarget: string | null;
}

let futuresDispatchedCount = 0;
let stocksDispatchedCount = 0;
let rejectedUnconfirmedCount = 0;
let lastExecutionAt: number | null = null;
let lastExecutionTarget: string | null = null;

export interface DispatchFuturesParams {
  ticketId: string;
  sourceLabel?: string;
}

export async function dispatchConfirmedFuturesTicket(params: DispatchFuturesParams): Promise<
  | {
      ok: true;
      ticket: ConfirmationTicket;
      rawOrderId?: string;
      avgPrice: number;
      testOnly: boolean;
      summary: string;
      protectiveOrders?: Array<{ type: 'SL' | 'TP'; orderId?: string; price: number; status: string }>;
    }
  | { ok: false; error: string }
> {
  const ticket = consumeConfirmationTicket(params.ticketId);
  if (!ticket || ticket.market !== 'FUTURES') {
    rejectedUnconfirmedCount += 1;
    return { ok: false, error: 'Missing or expired Futures ConfirmationTicket.' };
  }

  const order: ExecutionOrderRequest = {
    symbol: ticket.symbol,
    market: 'FUTURES',
    side: ticket.side,
    orderType: ticket.orderType,
    notionalUsdt: ticket.calibratedNotionalUsdt,
    leverage: ticket.calibratedLeverage,
    marginMode: ticket.marginMode,
    stopLoss: ticket.stopLoss,
    takeProfit: ticket.takeProfit,
    confidence: ticket.score,
    riskReward: ticket.riskReward,
    sourceSignalId: ticket.signalId,
    sourceLabel: params.sourceLabel ?? `Confirmed Auto (${ticket.grade})`,
  };

  const execRes = await executeApprovedBinanceOrder({
    order,
    automated: ticket.triggerSource === 'AUTO',
  });

  if (!execRes.ok) {
    return { ok: false, error: execRes.error };
  }

  futuresDispatchedCount += 1;
  lastExecutionAt = Date.now();
  lastExecutionTarget = `FUTURES:${ticket.side}:${ticket.symbol}`;

  return {
    ok: true,
    ticket,
    rawOrderId: execRes.rawOrderId,
    avgPrice: execRes.avgPrice || ticket.confirmedEntryPrice,
    testOnly: execRes.testOnly,
    summary: execRes.entry.summary,
    protectiveOrders: execRes.entry.protectiveOrders,
  };
}

export interface StockExecutionPlacement {
  ok: true;
  ticket: ConfirmationTicket;
  shares: number;
  marginUsdt: number;
  entryPrice: number;
}

export function dispatchConfirmedStockTicket(
  ticketId: string,
  liveFillPrice?: number
): StockExecutionPlacement | { ok: false; error: string } {
  const ticket = consumeConfirmationTicket(ticketId);
  if (!ticket || ticket.market !== 'STOCKS') {
    rejectedUnconfirmedCount += 1;
    return { ok: false, error: 'Missing or expired Stock ConfirmationTicket.' };
  }
  const entryPrice = formatPriceSmart(
    liveFillPrice && liveFillPrice > 0 ? liveFillPrice : ticket.confirmedEntryPrice
  );
  const shares = entryPrice > 0 ? roundTo(ticket.calibratedNotionalUsdt / entryPrice, 4) : 0;
  if (shares <= 0) {
    return { ok: false, error: 'Invalid share quantity at confirmed Stock price.' };
  }
  const marginUsdt = roundTo(ticket.calibratedNotionalUsdt / Math.max(1, ticket.calibratedLeverage), 2);
  stocksDispatchedCount += 1;
  lastExecutionAt = Date.now();
  lastExecutionTarget = `STOCKS:${ticket.direction}:${ticket.symbol}`;

  return {
    ok: true,
    ticket,
    shares,
    marginUsdt,
    entryPrice,
  };
}

export function getAutomatedExecutionTelemetry(): AutomatedExecutionTelemetry {
  return {
    engineId: 'automation_executor',
    name: 'Automated Execution Engine',
    status: 'READY_DISPATCH',
    futuresDispatchedCount,
    stocksDispatchedCount,
    rejectedUnconfirmedCount,
    lastExecutionAt,
    lastExecutionTarget,
  };
}
