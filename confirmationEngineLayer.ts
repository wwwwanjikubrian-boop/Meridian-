// ============================================================================
// MANDATORY CONFIRMATION ENGINE
// Pre-execution validation & accuracy firewall before ANY trade is dispatched
// to the Automated Execution Engine or Operator Approval Queue.
//
// Guarantees:
// 1. Hard blocks Automated Spot orders (SPOT_AUTOMATION_SUSPENDED).
// 2. Validates signal confluence score, MTF alignment & Risk:Reward floor.
// 3. Verifies live sub-second collector spread (<= maxSpreadBps) and price freshness
//    (blocks stale fills if price already drifted > 0.65% away).
// 4. Validates mandatory SL & TP bracket orientation & Loss-Minimization Shield.
// 5. Calibrates cautious leverage & position sizing, minting a single-use
//    ConfirmationTicket consumed exclusively by AutomationExecutorEngine.
// ============================================================================

import crypto from 'node:crypto';
import { collectSubSecondTicker } from './highSpeedCollectorLayer.ts';
import { roundTo, formatPriceSmart } from './quantIndicatorsLayer.ts';

export interface ConfirmationCheckItem {
  gate: string;
  passed: boolean;
  detail: string;
}

export interface TradeConfirmationRequest {
  symbol: string;
  market: 'FUTURES' | 'STOCKS' | 'SPOT';
  direction: 'LONG' | 'SHORT';
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  takeProfit1?: number;
  score: number;
  grade: string;
  mtfAlignedCount: number;
  requireFullMtfAlignment: boolean;
  minSignalScore: number;
  minRiskReward: number;
  riskReward: number;
  spreadBps: number;
  maxSpreadBps: number;
  lossMinPassed: boolean;
  lossMinScaleFactor: number;
  lossMinBlockedReason?: string | null;
  aiVerdict?: 'CONFIRMED' | 'CAUTION' | 'CONFLICT';
  requestedNotionalUsdt: number;
  maxOrderNotionalUsdt: number;
  requestedLeverage: number;
  maxPolicyLeverage: number;
  triggerSource: 'AUTO' | 'APPROVED';
  signalId?: string;
}

export interface ConfirmationTicket {
  id: string;
  hash: string;
  issuedAt: number;
  expiresAt: number;
  consumed: boolean;
  symbol: string;
  market: 'FUTURES' | 'STOCKS';
  direction: 'LONG' | 'SHORT';
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT';
  confirmedEntryPrice: number;
  stopLoss: number;
  takeProfit: number;
  takeProfit1?: number;
  calibratedNotionalUsdt: number;
  calibratedLeverage: number;
  marginMode: 'ISOLATED';
  score: number;
  grade: string;
  riskReward: number;
  triggerSource: 'AUTO' | 'APPROVED';
  signalId?: string;
  checks: ConfirmationCheckItem[];
}

export type ConfirmationResult =
  | {
      approved: true;
      ticket: ConfirmationTicket;
      checks: ConfirmationCheckItem[];
    }
  | {
      approved: false;
      code: string;
      reason: string;
      checks: ConfirmationCheckItem[];
    };

export interface ConfirmationLogItem {
  id: string;
  timestamp: number;
  symbol: string;
  market: string;
  direction: string;
  score: number;
  approved: boolean;
  code: string;
  reason: string;
  spreadBps: number | null;
  driftPct: number | null;
}

export interface ConfirmationEngineTelemetry {
  engineId: 'confirmation_engine';
  name: string;
  status: 'ACTIVE_GATEKEEPER';
  spotExecutionBlocked: true;
  totalEvaluated: number;
  totalConfirmed: number;
  totalRejected: number;
  activeTicketsCount: number;
  recentLogs: ConfirmationLogItem[];
}

const issuedTickets = new Map<string, ConfirmationTicket>();
const recentLogs: ConfirmationLogItem[] = [];
let totalEvaluated = 0;
let totalConfirmed = 0;
let totalRejected = 0;

function recordConfirmationLog(entry: ConfirmationLogItem): void {
  recentLogs.unshift(entry);
  if (recentLogs.length > 35) recentLogs.length = 35;
}

function pruneTickets(): void {
  const now = Date.now();
  for (const [id, tk] of issuedTickets.entries()) {
    if (tk.consumed || tk.expiresAt <= now) {
      issuedTickets.delete(id);
    }
  }
}

export function confirmTradeCandidate(req: TradeConfirmationRequest): ConfirmationResult {
  totalEvaluated += 1;
  pruneTickets();
  const checks: ConfirmationCheckItem[] = [];
  const sym = req.symbol.trim().toUpperCase();

  // Gate 1: Spot Automation Lock (Mandatory)
  if (req.market === 'SPOT') {
    checks.push({
      gate: 'spot_suspension_lock',
      passed: false,
      detail: 'Automated Spot execution is permanently suspended.',
    });
    totalRejected += 1;
    recordConfirmationLog({
      id: `cnf-${Date.now().toString(36)}`,
      timestamp: Date.now(),
      symbol: sym,
      market: 'SPOT',
      direction: req.direction,
      score: req.score,
      approved: false,
      code: 'SPOT_AUTOMATION_SUSPENDED',
      reason: 'Automated Spot execution is suspended (manual Buy/Sell zones only).',
      spreadBps: req.spreadBps,
      driftPct: null,
    });
    return {
      approved: false,
      code: 'SPOT_AUTOMATION_SUSPENDED',
      reason: 'Automated Spot trading is suspended. Use Spot Engine Buy/Sell indicators for manual trades.',
      checks,
    };
  }
  checks.push({ gate: 'spot_suspension_lock', passed: true, detail: `${req.market} eligible for automated confirmation.` });

  // Gate 2: Signal Accuracy & MTF Floor
  const scoreOk = req.score >= req.minSignalScore;
  const mtfOk = !req.requireFullMtfAlignment || req.mtfAlignedCount >= 3;
  const aiOk = req.aiVerdict !== 'CONFLICT';
  checks.push({
    gate: 'accuracy_confluence',
    passed: scoreOk && mtfOk && aiOk,
    detail: `Score ${req.score}/${req.minSignalScore} · MTF ${req.mtfAlignedCount}/3 · AI ${req.aiVerdict ?? 'QUANT'}`,
  });
  if (!scoreOk || !mtfOk || !aiOk) {
    const reason = !aiOk
      ? 'Rejected by Confirmation Engine: Single-Pair AI flagged CONFLICT.'
      : !mtfOk
        ? `Rejected by Confirmation Engine: Requires 3/3 MTF alignment (${req.mtfAlignedCount}/3).`
        : `Rejected by Confirmation Engine: Conviction ${req.score}/100 below ${req.minSignalScore}.`;
    totalRejected += 1;
    recordConfirmationLog({
      id: `cnf-${Date.now().toString(36)}`,
      timestamp: Date.now(),
      symbol: sym,
      market: req.market,
      direction: req.direction,
      score: req.score,
      approved: false,
      code: 'ACCURACY_FLOOR',
      reason,
      spreadBps: req.spreadBps,
      driftPct: null,
    });
    return { approved: false, code: 'ACCURACY_FLOOR', reason, checks };
  }

  // Gate 3: Sub-Second Collector Freshness & Spread Guard (Futures WS / live tick check)
  const fastTick = req.market === 'FUTURES' ? collectSubSecondTicker(sym) : null;
  const liveSpread = fastTick?.spreadBps ?? req.spreadBps;
  const spreadOk = liveSpread <= req.maxSpreadBps;
  const liveRefPrice = fastTick?.price ?? req.entryPrice;
  const driftPct =
    req.entryPrice > 0 && liveRefPrice > 0
      ? roundTo((Math.abs(liveRefPrice - req.entryPrice) / req.entryPrice) * 100, 3)
      : 0;
  const driftOk = req.triggerSource === 'APPROVED' || req.orderType === 'LIMIT' || driftPct <= 0.65;

  checks.push({
    gate: 'subsecond_spread_freshness',
    passed: spreadOk && driftOk,
    detail: `Spread ${roundTo(liveSpread, 1)}bps (cap ${req.maxSpreadBps}) · Sub-second drift ${driftPct}%`,
  });
  if (!spreadOk || !driftOk) {
    const reason = !spreadOk
      ? `Spread ${roundTo(liveSpread, 1)}bps exceeded max ${req.maxSpreadBps}bps cap.`
      : `Sub-second price already drifted ${driftPct}% (>0.65% max) from signal entry.`;
    totalRejected += 1;
    recordConfirmationLog({
      id: `cnf-${Date.now().toString(36)}`,
      timestamp: Date.now(),
      symbol: sym,
      market: req.market,
      direction: req.direction,
      score: req.score,
      approved: false,
      code: 'SPREAD_OR_DRIFT_REJECTED',
      reason,
      spreadBps: liveSpread,
      driftPct,
    });
    return { approved: false, code: 'SPREAD_OR_DRIFT_REJECTED', reason, checks };
  }

  // Gate 4: Loss-Minimization Shield & R:R
  const rrOk = req.riskReward >= req.minRiskReward;
  const shieldOk = req.lossMinPassed;
  checks.push({
    gate: 'loss_min_and_rr',
    passed: rrOk && shieldOk,
    detail: `R:R ${req.riskReward}:1 (min ${req.minRiskReward}) · Shield ${shieldOk ? 'PASS' : req.lossMinBlockedReason ?? 'BLOCKED'}`,
  });
  if (!rrOk || !shieldOk) {
    const reason = !shieldOk
      ? req.lossMinBlockedReason || 'Blocked by Loss-Minimization Shield.'
      : `Risk:Reward ${req.riskReward}:1 below ${req.minRiskReward}:1 floor.`;
    totalRejected += 1;
    recordConfirmationLog({
      id: `cnf-${Date.now().toString(36)}`,
      timestamp: Date.now(),
      symbol: sym,
      market: req.market,
      direction: req.direction,
      score: req.score,
      approved: false,
      code: 'RISK_REWARD_OR_SHIELD',
      reason,
      spreadBps: liveSpread,
      driftPct,
    });
    return { approved: false, code: 'RISK_REWARD_OR_SHIELD', reason, checks };
  }

  // Gate 5: Mandatory SL & TP Bracket Geometry Validation
  const isLong = req.direction === 'LONG';
  const confirmedEntry = formatPriceSmart(liveRefPrice > 0 ? liveRefPrice : req.entryPrice);
  const slValid =
    Number.isFinite(req.stopLoss) &&
    req.stopLoss > 0 &&
    (isLong ? req.stopLoss < confirmedEntry : req.stopLoss > confirmedEntry);
  const tpValid =
    Number.isFinite(req.takeProfit) &&
    req.takeProfit > 0 &&
    (isLong ? req.takeProfit > confirmedEntry : req.takeProfit < confirmedEntry);

  checks.push({
    gate: 'mandatory_sl_tp_brackets',
    passed: slValid && tpValid,
    detail: `Entry ${confirmedEntry} · SL ${req.stopLoss} (${slValid ? 'OK' : 'INVALID'}) · TP ${req.takeProfit} (${tpValid ? 'OK' : 'INVALID'})`,
  });
  if (!slValid || !tpValid) {
    const reason = 'Mandatory protective SL/TP bracket failed geometry validation against live price.';
    totalRejected += 1;
    recordConfirmationLog({
      id: `cnf-${Date.now().toString(36)}`,
      timestamp: Date.now(),
      symbol: sym,
      market: req.market,
      direction: req.direction,
      score: req.score,
      approved: false,
      code: 'INVALID_SL_TP_GEOMETRY',
      reason,
      spreadBps: liveSpread,
      driftPct,
    });
    return { approved: false, code: 'INVALID_SL_TP_GEOMETRY', reason, checks };
  }

  // Gate 6: Size & Leverage Calibration
  const cautious = req.lossMinScaleFactor < 0.85 || req.aiVerdict === 'CAUTION';
  const scaledNotional = roundTo(
    Math.max(10, Math.min(req.requestedNotionalUsdt * (req.lossMinScaleFactor || 1), req.maxOrderNotionalUsdt)),
    2
  );
  const calibratedLeverage = Math.max(
    1,
    Math.min(
      req.maxPolicyLeverage,
      cautious ? Math.min(req.requestedLeverage, 2) : req.requestedLeverage
    )
  );
  checks.push({
    gate: 'sizing_leverage_calibration',
    passed: true,
    detail: `Notional $${scaledNotional} · Leverage ${calibratedLeverage}x ISOLATED${cautious ? ' (Cautious step-down)' : ''}`,
  });

  const now = Date.now();
  const id = `tkt-${now.toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const hash = crypto
    .createHash('sha256')
    .update(`${id}:${sym}:${req.market}:${req.direction}:${confirmedEntry}:${req.stopLoss}:${req.takeProfit}`)
    .digest('hex')
    .slice(0, 16);

  const ticket: ConfirmationTicket = {
    id,
    hash,
    issuedAt: now,
    expiresAt: now + 60_000,
    consumed: false,
    symbol: sym,
    market: req.market,
    direction: req.direction,
    side: req.side,
    orderType: req.orderType,
    confirmedEntryPrice: confirmedEntry,
    stopLoss: formatPriceSmart(req.stopLoss),
    takeProfit: formatPriceSmart(req.takeProfit),
    takeProfit1: req.takeProfit1 ? formatPriceSmart(req.takeProfit1) : undefined,
    calibratedNotionalUsdt: scaledNotional,
    calibratedLeverage,
    marginMode: 'ISOLATED',
    score: req.score,
    grade: req.grade,
    riskReward: req.riskReward,
    triggerSource: req.triggerSource,
    signalId: req.signalId,
    checks,
  };

  issuedTickets.set(id, ticket);
  totalConfirmed += 1;
  recordConfirmationLog({
    id,
    timestamp: now,
    symbol: sym,
    market: req.market,
    direction: req.direction,
    score: req.score,
    approved: true,
    code: 'CONFIRMED',
    reason: `Ticket #${hash.slice(0, 8)} confirmed ($${scaledNotional} · ${calibratedLeverage}x · SL ${ticket.stopLoss} · TP ${ticket.takeProfit})`,
    spreadBps: liveSpread,
    driftPct,
  });

  return { approved: true, ticket, checks };
}

export function consumeConfirmationTicket(ticketId: string): ConfirmationTicket | null {
  pruneTickets();
  const tk = issuedTickets.get(ticketId);
  if (!tk || tk.consumed || tk.expiresAt <= Date.now()) return null;
  tk.consumed = true;
  return tk;
}

export function getConfirmationEngineTelemetry(): ConfirmationEngineTelemetry {
  pruneTickets();
  return {
    engineId: 'confirmation_engine',
    name: 'Confirmation Engine (Pre-Execution Gate)',
    status: 'ACTIVE_GATEKEEPER',
    spotExecutionBlocked: true,
    totalEvaluated,
    totalConfirmed,
    totalRejected,
    activeTicketsCount: issuedTickets.size,
    recentLogs: recentLogs.slice(0, 18),
  };
}
