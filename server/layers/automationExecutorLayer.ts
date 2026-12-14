// ============================================================================
// AUTOMATED EXECUTION ENGINE
// Receives ONLY verified single-use ConfirmationTickets from the Confirmation
// Engine and places calibrated orders cleanly in the right target book:
//   - Binance Futures (ISOLATED margin, calibrated leverage + atomic SL & TP)
//   - Automated US Stocks & ETFs Book (LONG/SHORT + SL/TP1/TP2)
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeApprovedBinanceOrder, updateFuturesPositionTpSl } from './exchangeExecutionLayer.ts';
import { type ExecutionOrderRequest } from './riskEngineLayer.ts';
import {
  consumeConfirmationTicket,
  type ConfirmationTicket,
} from './confirmationEngineLayer.ts';
import { formatPriceSmart, roundTo } from './quantIndicatorsLayer.ts';

export interface AutomatedExecutionTelemetry {
  engineId: 'automation_executor';
  name: string;
  status: 'READY_DISPATCH' | 'HALTED_PROTECTION';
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

// Persistent fail-closed latch. A process restart must never silently clear a
// protection failure: the operator must inspect the affected demo position and
// deliberately remove the lock file only after confirming SL and TP manually.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const EXECUTOR_DATA_DIR = path.resolve(__dirname, '../../data');
const FUTURES_PROTECTION_LOCK_FILE = path.resolve(EXECUTOR_DATA_DIR, 'futures-protection-halt.json');

function loadFuturesProtectionHalt(): string | null {
  try {
    if (!fs.existsSync(FUTURES_PROTECTION_LOCK_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(FUTURES_PROTECTION_LOCK_FILE, 'utf8')) as { reason?: unknown };
    return typeof parsed.reason === 'string' && parsed.reason.trim()
      ? parsed.reason.slice(0, 1000)
      : 'Persisted Futures protection lock found; manual inspection required.';
  } catch {
    // A corrupt lock is treated as HALTED, never as permission to trade.
    return 'Futures protection lock could not be read; manual inspection required.';
  }
}

let futuresProtectionHaltReason: string | null = loadFuturesProtectionHalt();

function persistFuturesProtectionHalt(reason: string): void {
  futuresProtectionHaltReason = reason.slice(0, 1000);
  try {
    fs.mkdirSync(EXECUTOR_DATA_DIR, { recursive: true });
    const tmp = `${FUTURES_PROTECTION_LOCK_FILE}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({ version: 1, active: true, reason: futuresProtectionHaltReason, updatedAt: Date.now() }),
      { encoding: 'utf8', mode: 0o600 }
    );
    fs.renameSync(tmp, FUTURES_PROTECTION_LOCK_FILE);
  } catch {
    // Keep the in-memory latch active if disk persistence fails.
    futuresProtectionHaltReason = `${futuresProtectionHaltReason} (WARNING: persistent lock write failed)`;
  }
}

export function getFuturesProtectionHalt(): { active: boolean; reason: string | null } {
  return { active: Boolean(futuresProtectionHaltReason), reason: futuresProtectionHaltReason };
}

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
  if (futuresProtectionHaltReason) {
    return { ok: false, error: `Futures entries paused by protection guard: ${futuresProtectionHaltReason}` };
  }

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

  // For an actually filled position, independently re-attach and verify both
  // protective legs using a fresh Binance account snapshot. A successful
  // entry response alone is never treated as proof of active protection.
  const executedQty = Number(execRes.executedQty || 0);
  let verifiedProtection: Array<{ type: 'SL' | 'TP'; orderId?: string; price: number; status: string }> | undefined;
  if (executedQty > 0) {
    const protectionRes = await updateFuturesPositionTpSl({
      symbol: ticket.symbol,
      stopLoss: ticket.stopLoss,
      takeProfit: ticket.takeProfit,
      automated: ticket.triggerSource === 'AUTO',
    });
    if (!protectionRes.ok) {
      persistFuturesProtectionHalt(`${ticket.symbol}: ${protectionRes.error}`);
      return {
        ok: false,
        error: `ENTRY WAS PLACED but TP/SL protection could not be verified. All further Futures entries are paused. Inspect the open demo position immediately. ${protectionRes.error}`,
      };
    }
    verifiedProtection = protectionRes.protectiveOrders;
    const hasVerifiedSl = verifiedProtection.some((p) => p.type === 'SL' && p.status.startsWith('VERIFIED'));
    const hasVerifiedTp = verifiedProtection.some((p) => p.type === 'TP' && p.status.startsWith('VERIFIED'));
    if (!hasVerifiedSl || !hasVerifiedTp) {
      persistFuturesProtectionHalt(`${ticket.symbol}: missing verified SL or TP`);
      return {
        ok: false,
        error: `ENTRY WAS PLACED but both SL and TP were not independently verified. All further Futures entries are paused. Inspect the open demo position immediately.`,
      };
    }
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
    protectiveOrders: verifiedProtection ?? execRes.entry.protectiveOrders,
  };
}

export interface StockExecutionPlacement {
  ok: true;
  executionMode: 'PAPER_SIMULATION';
  testOnly: true;
  ticket: ConfirmationTicket;
  shares: number;
  marginUsdt: number;
  entryPrice: number;
}

export function dispatchConfirmedStockTicket(
  _ticketId: string,
  _liveFillPrice?: number
): StockExecutionPlacement | { ok: false; error: string } {
  // TradeSphere is Binance-only. Keep this legacy function as a hard deny so
  // stale API routes or old clients cannot dispatch non-Binance stock tickets.
  rejectedUnconfirmedCount += 1;
  return { ok: false, error: 'Stock execution is disabled. TradeSphere supports Binance only.' };
}

export function getAutomatedExecutionTelemetry(): AutomatedExecutionTelemetry {
  return {
    engineId: 'automation_executor',
    name: 'Automated Execution Engine',
    status: futuresProtectionHaltReason ? 'HALTED_PROTECTION' : 'READY_DISPATCH',
    futuresDispatchedCount,
    stocksDispatchedCount,
    rejectedUnconfirmedCount,
    lastExecutionAt,
    lastExecutionTarget,
  };
}
