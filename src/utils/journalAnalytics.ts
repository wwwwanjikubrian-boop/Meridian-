import {
  JournalEmotion,
  JournalEntry,
  JournalExitTrigger,
  JournalSessionTag,
  JournalStrategy,
  TradeRecord,
} from '../types/trading';

export const JOURNAL_STRATEGIES: JournalStrategy[] = [
  'Breakout',
  'Trend Pullback',
  'Liquidity Sweep',
  'Mean Reversion',
  'Pattern Setup',
  'P2P Arbitrage',
  'Macro / News',
];

export const JOURNAL_EMOTIONS: JournalEmotion[] = [
  'Disciplined',
  'Calm',
  'Confident',
  'FOMO',
  'Anxious',
  'Revenge',
];

export const JOURNAL_EXIT_TRIGGERS: JournalExitTrigger[] = [
  'Take-Profit Hit',
  'Stop-Loss Hit',
  'Trailing Stop',
  'Manual Early Exit',
  'Thesis Invalidated',
  'News Risk Trim',
  'Time Stop',
  'Still Open',
];

export const MISTAKE_TAXONOMY: Array<{
  tag: string;
  category: 'ENTRY' | 'RISK' | 'EXIT' | 'PSYCHOLOGY' | 'MACRO';
  description: string;
  fixHint: string;
  lessonId: string;
}> = [
  {
    tag: 'Late Entry',
    category: 'ENTRY',
    description: 'Entered after price had already moved away from structure, inflating stop distance.',
    fixHint: 'Use limit orders at retest zones or skip setups > 0.5× ATR past trigger.',
    lessonId: 'ta-entry-timing',
  },
  {
    tag: 'Chased Candle',
    category: 'ENTRY',
    description: 'Jumped into a large impulse candle out of fear of missing the move.',
    fixHint: 'Wait for candle close and a 38–50% wick pullback before clicking execute.',
    lessonId: 'psych-fomo-revenge',
  },
  {
    tag: 'Early Exit',
    category: 'EXIT',
    description: 'Closed a winning trade before target due to normal pullback anxiety.',
    fixHint: 'Scale out 40–50% at +1R and let the runner trail to planned Take-Profit.',
    lessonId: 'risk-rr-expectancy',
  },
  {
    tag: 'Moved Stop-Loss',
    category: 'EXIT',
    description: 'Widened stop-loss while in drawdown hoping price would bounce back.',
    fixHint: 'Only ever move stops toward profit or breakeven—never widen invalidation.',
    lessonId: 'risk-stop-loss',
  },
  {
    tag: 'No Stop-Loss',
    category: 'RISK',
    description: 'Opened a position without a hard predefined invalidation price.',
    fixHint: 'Attach a hard stop-loss before entering; never trade with mental stops only.',
    lessonId: 'risk-stop-loss',
  },
  {
    tag: 'Over-Leveraged',
    category: 'RISK',
    description: 'Used excessive Futures leverage, placing liquidation perilously close.',
    fixHint: 'Size from stop distance (1–2% max account risk), then pick minimum leverage.',
    lessonId: 'fut-leverage-liq',
  },
  {
    tag: 'Sized Too Big',
    category: 'RISK',
    description: 'Risked more than 2% of equity on a single idea, magnifying emotional stress.',
    fixHint: 'Always run Position Size = (Equity × Risk%) ÷ |Entry − Stop| before ordering.',
    lessonId: 'risk-position-sizing',
  },
  {
    tag: 'Revenge Trade',
    category: 'PSYCHOLOGY',
    description: 'Entered immediately after a loss attempting to win money back fast.',
    fixHint: 'Enforce a mandatory 30-minute cool-down after any stop-out or 2 losses in a row.',
    lessonId: 'psych-fomo-revenge',
  },
  {
    tag: 'Against Trend',
    category: 'ENTRY',
    description: 'Faded a strong higher-timeframe trend without structural reversal confirmation.',
    fixHint: 'Check 4H/1D EMA 20/50 slope before executing lower-timeframe signals.',
    lessonId: 'ta-trend-structure',
  },
  {
    tag: 'Ignored News',
    category: 'MACRO',
    description: 'Held full size straight through a high-impact CPI, NFP, FOMC, or CBK release.',
    fixHint: 'Check the Economic Calendar (E.A.T) and trim size 15–30 min before red events.',
    lessonId: 'macro-calendar-risk',
  },
  {
    tag: 'Over-Trading',
    category: 'PSYCHOLOGY',
    description: 'Took low-quality B/C-grade setups out of boredom during choppy ranges.',
    fixHint: 'Cap sessions to 3 A-grade trades per day and stop after hitting daily target.',
    lessonId: 'psych-journal-loop',
  },
];

export const MISTAKE_TAGS: string[] = MISTAKE_TAXONOMY.map((m) => m.tag);

export const ENTRY_REASON_PRESETS: string[] = [
  'Breakout retest held with rising volume',
  'Pullback to EMA 9/21 in higher-TF uptrend',
  'RSI bullish/bearish divergence at key level',
  'Liquidity sweep below support & reclaim',
  'Bollinger Band squeeze expansion candle',
  'MACD histogram cross + structure break',
  'M-Pesa vs bank KSh spread > 1.0% net',
  'NSE / US stock earnings & value support',
];

export const EXIT_REASON_PRESETS: string[] = [
  'Hit planned Take-Profit target zone',
  'Stopped out cleanly at invalidation level',
  'Trailing stop closed runner after +1.5R',
  'Trimmed / closed ahead of major E.A.T news',
  'Exited early on momentum stall / anxiety',
  'Market structure flipped against thesis',
  'Completed fast P2P M-Pesa escrow release',
  'Time stop — no follow-through after 4 candles',
];

export const SETUP_TAG_PRESETS: string[] = [
  'EMA Pullback',
  'Support/Resistance',
  'RSI Divergence',
  'Volume Spike',
  'Liquidity Sweep',
  'VWAP Bounce',
  'BB Squeeze',
  'Funding Extreme',
  'M-Pesa Spread',
  'Macro Print',
  'Earnings Play',
  'NSE Dividend',
];

const safeNum = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Classifies a UTC epoch timestamp into a trading session using East Africa Time (UTC+3).
 */
export function inferEatSession(timestampMs: number): JournalSessionTag {
  const safeTs = Number.isFinite(timestampMs) ? timestampMs : Date.now();
  const eatDate = new Date(safeTs + 3 * 3600_000);
  const day = eatDate.getUTCDay(); // 0 Sun, 6 Sat
  if (day === 0 || day === 6) return 'Weekend';
  const hour = eatDate.getUTCHours() + eatDate.getUTCMinutes() / 60;
  // London/NY Overlap: 15:30 - 19:00 EAT
  if (hour >= 15.5 && hour < 19) return 'London/NY Overlap';
  // New York: 19:00 - 24:00 EAT
  if (hour >= 19) return 'New York';
  // London + NSE morning/midday overlap: 10:00 - 15:30 EAT
  if (hour >= 10 && hour < 15.5) return 'London';
  // NSE Nairobi open before London: 09:00 - 10:00 EAT
  if (hour >= 9 && hour < 10) return 'NSE Nairobi';
  return 'Asian';
}

/**
 * Computes effective $ risk for a journal entry (uses explicit riskAmountUsdt if saved,
 * otherwise derives from |entryPrice - stopLoss| * quantity, or falls back to loss magnitude).
 */
export function computeEntryRiskUsdt(entry: JournalEntry): number | null {
  if (typeof entry.riskAmountUsdt === 'number' && Number.isFinite(entry.riskAmountUsdt) && entry.riskAmountUsdt > 0) {
    return entry.riskAmountUsdt;
  }
  const ep = safeNum(entry.entryPrice);
  const sl = entry.stopLoss;
  const qty = entry.quantity;
  if (typeof sl === 'number' && Number.isFinite(sl) && sl > 0 && ep > 0 && typeof qty === 'number' && qty > 0) {
    const dist = Math.abs(ep - sl);
    if (dist > 0) return Number((dist * qty).toFixed(2));
  }
  return null;
}

/**
 * Computes planned Risk:Reward ratio from entry, stopLoss, and takeProfit.
 */
export function computePlannedRR(
  entryPrice: number,
  stopLoss?: number,
  takeProfit?: number,
  side?: JournalEntry['side']
): number | null {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return null;
  if (!Number.isFinite(stopLoss) || !stopLoss || stopLoss <= 0) return null;
  if (!Number.isFinite(takeProfit) || !takeProfit || takeProfit <= 0) return null;
  const isLong = side !== 'SHORT' && side !== 'SELL';
  const risk = isLong ? entryPrice - stopLoss : stopLoss - entryPrice;
  const reward = isLong ? takeProfit - entryPrice : entryPrice - takeProfit;
  if (risk <= 0 || reward <= 0) return null;
  return Number((reward / risk).toFixed(2));
}

/**
 * Computes realized R-multiple for a closed journal entry.
 */
export function computeRealizedR(entry: JournalEntry, fallbackAvgLoss?: number): number | null {
  if (entry.outcome === 'OPEN') return null;
  const risk = computeEntryRiskUsdt(entry);
  if (risk && risk > 0) {
    return Number((safeNum(entry.pnlUsdt) / risk).toFixed(2));
  }
  const ep = safeNum(entry.entryPrice);
  const sl = entry.stopLoss;
  const ex = entry.exitPrice;
  if (sl && sl > 0 && ex && ex > 0 && ep > 0) {
    const isLong = entry.side !== 'SHORT' && entry.side !== 'SELL';
    const riskDist = Math.abs(ep - sl);
    if (riskDist > 0) {
      const move = isLong ? ex - ep : ep - ex;
      return Number((move / riskDist).toFixed(2));
    }
  }
  if (fallbackAvgLoss && fallbackAvgLoss > 0) {
    return Number((safeNum(entry.pnlUsdt) / fallbackAvgLoss).toFixed(2));
  }
  return null;
}

export interface GroupBreakdownRow {
  key: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsdt: number;
  avgPnlUsdt: number;
  avgR: number | null;
  profitFactor: number | null;
}

export interface MistakeStatRow {
  tag: string;
  category: 'ENTRY' | 'RISK' | 'EXIT' | 'PSYCHOLOGY' | 'MACRO';
  count: number;
  lossCount: number;
  winCount: number;
  pctOfAllTrades: number;
  pctOfLosses: number;
  totalPnlImpact: number; // signed sum across trades with this tag
  totalLossCost: number; // positive magnitude of losses incurred
  avgCostPerHit: number;
  severity: 'CRITICAL' | 'HIGH' | 'WATCH';
  lastOccurredAt: number;
  symbols: string[];
  fixHint: string;
  lessonId: string;
}

export interface DetectedBehavioralLeak {
  id: string;
  title: string;
  severity: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'GOOD';
  metricLabel: string;
  summary: string;
  actionRule: string;
  estimatedSavingsUsdt: number;
  lessonId: string;
  lessonTitle: string;
}

export interface EquityCurvePoint {
  idx: number;
  label: string;
  symbol: string;
  pnl: number;
  cumPnl: number;
  rMultiple: number;
  cumR: number;
  drawdown: number;
}

export interface JournalAnalyticsSummary {
  totalEntries: number;
  closedCount: number;
  wins: number;
  losses: number;
  breakevens: number;
  openCount: number;
  needsReviewCount: number;
  winRatePct: number;
  lossRatePct: number;
  breakevenWinRatePct: number;
  edgeMarginPct: number; // actual WR - breakeven WR
  netPnlUsdt: number;
  grossProfitUsdt: number;
  grossLossUsdt: number; // positive magnitude
  totalFeesUsdt: number;
  feesPctOfGrossProfit: number;
  avgWinUsdt: number;
  avgLossUsdt: number; // positive magnitude
  payoffRatio: number; // avgWin / avgLoss
  profitFactor: number;
  expectancyUsdt: number;
  expectancyR: number | null;
  avgPlannedRR: number | null;
  avgRealizedR: number | null;
  avgRiskUsdt: number | null;
  avgRiskPctOfEquity: number | null;
  maxRiskPctSeen: number | null;
  stopLossCoveragePct: number;
  planAdherencePct: number;
  planFollowedPnl: number;
  planFollowedWinRate: number;
  planFollowedCount: number;
  planBrokenPnl: number;
  planBrokenWinRate: number;
  planBrokenCount: number;
  avgRating: number;
  maxWinStreak: number;
  maxLossStreak: number;
  currentStreak: { type: 'WIN' | 'LOSS' | 'NONE'; count: number };
  maxDrawdownUsdt: number;
  maxDrawdownPct: number;
  cleanExecutionStreak: number;
  bestTrade: JournalEntry | null;
  worstTrade: JournalEntry | null;
  riskOfRuinPct: number;
  equityCurve: EquityCurvePoint[];
  byStrategy: GroupBreakdownRow[];
  byMarket: GroupBreakdownRow[];
  bySession: GroupBreakdownRow[];
  byEmotion: GroupBreakdownRow[];
  byExitTrigger: GroupBreakdownRow[];
  mistakeStats: MistakeStatRow[];
  topMistakesSavingsUsdt: number;
  projectedPnlWithoutMistakes: number;
  projectedWinRateWithoutMistakes: number;
  detectedLeaks: DetectedBehavioralLeak[];
}

/**
 * Analytical approximation of Risk of Ruin (losing `drawdownLimitPct` of account)
 * using the standard fixed-fractional formula based on win rate, payoff ratio, and risk % per trade.
 */
export function computeRiskOfRuinPct(params: {
  winRatePct: number;
  payoffRatio: number;
  riskPerTradePct: number;
  drawdownLimitPct?: number;
}): number {
  const p = Math.min(0.99, Math.max(0.01, params.winRatePct / 100));
  const q = 1 - p;
  const r = Math.max(0.05, params.payoffRatio);
  const riskPct = Math.max(0.1, Math.min(25, params.riskPerTradePct));
  const limitPct = Math.max(5, Math.min(100, params.drawdownLimitPct ?? 30));

  // Edge per unit risk: E = p*r - q
  const edge = p * r - q;
  if (edge <= 0) return 100;

  // Approximate capital units before hitting drawdown threshold
  const units = limitPct / riskPct;
  // Normalize asymmetric payoff via Kelly-adjusted ratio
  const normalizedEdge = Math.min(0.95, edge / Math.max(1, r));
  const ratio = (1 - normalizedEdge) / (1 + normalizedEdge);
  if (ratio <= 0) return 0;
  const ror = Math.pow(ratio, units) * 100;
  if (!Number.isFinite(ror)) return 0;
  return Number(Math.max(0, Math.min(100, ror)).toFixed(2));
}

function buildGroupBreakdown(
  entries: JournalEntry[],
  keyFn: (e: JournalEntry) => string,
  fallbackAvgLoss: number
): GroupBreakdownRow[] {
  const map = new Map<string, JournalEntry[]>();
  for (const e of entries) {
    const k = keyFn(e);
    const list = map.get(k);
    if (list) list.push(e);
    else map.set(k, [e]);
  }
  return Array.from(map.entries())
    .map(([key, list]) => {
      const closed = list.filter((e) => e.outcome === 'WIN' || e.outcome === 'LOSS');
      const wins = closed.filter((e) => e.outcome === 'WIN').length;
      const losses = closed.filter((e) => e.outcome === 'LOSS').length;
      const netPnlUsdt = list.reduce((s, e) => s + safeNum(e.pnlUsdt), 0);
      const grossW = list.filter((e) => safeNum(e.pnlUsdt) > 0).reduce((s, e) => s + safeNum(e.pnlUsdt), 0);
      const grossL = Math.abs(
        list.filter((e) => safeNum(e.pnlUsdt) < 0).reduce((s, e) => s + safeNum(e.pnlUsdt), 0)
      );
      const rVals = list
        .map((e) => computeRealizedR(e, fallbackAvgLoss))
        .filter((v): v is number => v !== null && Number.isFinite(v));
      return {
        key,
        trades: list.length,
        wins,
        losses,
        winRatePct: closed.length > 0 ? (wins / closed.length) * 100 : 0,
        netPnlUsdt: Number(netPnlUsdt.toFixed(2)),
        avgPnlUsdt: list.length > 0 ? Number((netPnlUsdt / list.length).toFixed(2)) : 0,
        avgR: rVals.length > 0 ? Number((rVals.reduce((a, b) => a + b, 0) / rVals.length).toFixed(2)) : null,
        profitFactor: grossL > 0 ? Number((grossW / grossL).toFixed(2)) : grossW > 0 ? 9.99 : null,
      };
    })
    .sort((a, b) => b.netPnlUsdt - a.netPnlUsdt);
}

export function computeJournalAnalytics(params: {
  entries: JournalEntry[];
  tradeHistory: TradeRecord[];
  accountEquityUsdt: number;
  maxLeverageGuardrail?: number;
}): JournalAnalyticsSummary {
  const { entries, accountEquityUsdt, maxLeverageGuardrail = 10 } = params;
  const equityBase = Math.max(100, safeNum(accountEquityUsdt, 10_000));

  const chrono = [...entries].sort((a, b) => a.createdAt - b.createdAt);
  const closed = chrono.filter((e) => e.outcome === 'WIN' || e.outcome === 'LOSS');
  const winEntries = closed.filter((e) => e.outcome === 'WIN');
  const lossEntries = closed.filter((e) => e.outcome === 'LOSS');
  const breakevens = chrono.filter((e) => e.outcome === 'BREAKEVEN').length;
  const openCount = chrono.filter((e) => e.outcome === 'OPEN').length;
  const needsReviewCount = chrono.filter(
    (e) =>
      e.needsReview ||
      (!e.entryReason?.trim() && (!e.thesis?.trim() || e.thesis.startsWith('Imported '))) ||
      (e.outcome !== 'OPEN' && !e.exitReason?.trim() && !e.lesson?.trim())
  ).length;

  const wins = winEntries.length;
  const losses = lossEntries.length;
  const closedCount = closed.length;
  const winRatePct = closedCount > 0 ? (wins / closedCount) * 100 : 0;
  const lossRatePct = closedCount > 0 ? (losses / closedCount) * 100 : 0;

  const netPnlUsdt = chrono.reduce((s, e) => s + safeNum(e.pnlUsdt), 0);
  const grossProfitUsdt = chrono
    .filter((e) => safeNum(e.pnlUsdt) > 0)
    .reduce((s, e) => s + safeNum(e.pnlUsdt), 0);
  const grossLossUsdt = Math.abs(
    chrono.filter((e) => safeNum(e.pnlUsdt) < 0).reduce((s, e) => s + safeNum(e.pnlUsdt), 0)
  );
  const totalFeesUsdt = chrono.reduce((s, e) => s + Math.max(0, safeNum(e.feeUsdt)), 0);
  const feesPctOfGrossProfit = grossProfitUsdt > 0 ? (totalFeesUsdt / grossProfitUsdt) * 100 : 0;

  const avgWinUsdt = wins > 0 ? grossProfitUsdt / wins : 0;
  const avgLossUsdt = losses > 0 ? grossLossUsdt / losses : 0;
  const payoffRatio = avgLossUsdt > 0 ? avgWinUsdt / avgLossUsdt : avgWinUsdt > 0 ? 3.0 : 0;
  const profitFactor = grossLossUsdt > 0 ? grossProfitUsdt / grossLossUsdt : grossProfitUsdt > 0 ? 9.99 : 0;

  const breakevenWinRatePct = payoffRatio > 0 ? (1 / (1 + payoffRatio)) * 100 : 50;
  const edgeMarginPct = closedCount > 0 ? winRatePct - breakevenWinRatePct : 0;
  const expectancyUsdt =
    closedCount > 0 ? (winRatePct / 100) * avgWinUsdt - (lossRatePct / 100) * avgLossUsdt : 0;

  // Risk & R-multiples
  const explicitRisks = chrono
    .map((e) => {
      const r = computeEntryRiskUsdt(e);
      if (r === null) return null;
      const base = Math.max(100, safeNum(e.accountEquityAtEntry, equityBase));
      return { usdt: r, pct: (r / base) * 100 };
    })
    .filter((x): x is { usdt: number; pct: number } => x !== null);

  const avgRiskUsdt =
    explicitRisks.length > 0
      ? Number((explicitRisks.reduce((s, x) => s + x.usdt, 0) / explicitRisks.length).toFixed(2))
      : avgLossUsdt > 0
        ? Number(avgLossUsdt.toFixed(2))
        : null;

  const avgRiskPctOfEquity =
    explicitRisks.length > 0
      ? Number((explicitRisks.reduce((s, x) => s + x.pct, 0) / explicitRisks.length).toFixed(2))
      : avgLossUsdt > 0
        ? Number(((avgLossUsdt / equityBase) * 100).toFixed(2))
        : null;

  const maxRiskPctSeen =
    explicitRisks.length > 0
      ? Number(Math.max(...explicitRisks.map((x) => x.pct)).toFixed(2))
      : avgRiskPctOfEquity;

  const withStopLoss = chrono.filter(
    (e) =>
      (typeof e.stopLoss === 'number' && e.stopLoss > 0) ||
      e.checklistPassed?.stopLossDefined ||
      e.market === 'P2P'
  ).length;
  const stopLossCoveragePct = chrono.length > 0 ? (withStopLoss / chrono.length) * 100 : 0;

  const plannedRRs = chrono
    .map((e) => computePlannedRR(e.entryPrice, e.stopLoss, e.takeProfit, e.side))
    .filter((v): v is number => v !== null);
  const avgPlannedRR =
    plannedRRs.length > 0
      ? Number((plannedRRs.reduce((a, b) => a + b, 0) / plannedRRs.length).toFixed(2))
      : null;

  const realizedRs = closed
    .map((e) => computeRealizedR(e, avgLossUsdt))
    .filter((v): v is number => v !== null);
  const avgRealizedR =
    realizedRs.length > 0
      ? Number((realizedRs.reduce((a, b) => a + b, 0) / realizedRs.length).toFixed(2))
      : null;
  const expectancyR = avgRealizedR;

  // Plan adherence vs broken plan
  const followed = chrono.filter((e) => e.followedPlan);
  const broken = chrono.filter((e) => !e.followedPlan);
  const planAdherencePct = chrono.length > 0 ? (followed.length / chrono.length) * 100 : 0;
  const followedClosed = followed.filter((e) => e.outcome === 'WIN' || e.outcome === 'LOSS');
  const brokenClosed = broken.filter((e) => e.outcome === 'WIN' || e.outcome === 'LOSS');
  const planFollowedPnl = followed.reduce((s, e) => s + safeNum(e.pnlUsdt), 0);
  const planBrokenPnl = broken.reduce((s, e) => s + safeNum(e.pnlUsdt), 0);
  const planFollowedWinRate =
    followedClosed.length > 0
      ? (followedClosed.filter((e) => e.outcome === 'WIN').length / followedClosed.length) * 100
      : 0;
  const planBrokenWinRate =
    brokenClosed.length > 0
      ? (brokenClosed.filter((e) => e.outcome === 'WIN').length / brokenClosed.length) * 100
      : 0;

  const avgRating =
    chrono.length > 0 ? chrono.reduce((s, e) => s + safeNum(e.rating, 3), 0) / chrono.length : 0;

  // Streaks & Equity Curve
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let curW = 0;
  let curL = 0;
  let cumPnl = 0;
  let cumR = 0;
  let peakPnl = 0;
  let maxDrawdownUsdt = 0;

  const equityCurve: EquityCurvePoint[] = [];
  for (let i = 0; i < chrono.length; i++) {
    const e = chrono[i];
    const pnl = safeNum(e.pnlUsdt);
    const rVal = computeRealizedR(e, avgLossUsdt) ?? 0;
    if (e.outcome === 'WIN') {
      curW++;
      curL = 0;
      if (curW > maxWinStreak) maxWinStreak = curW;
    } else if (e.outcome === 'LOSS') {
      curL++;
      curW = 0;
      if (curL > maxLossStreak) maxLossStreak = curL;
    }
    if (e.outcome !== 'OPEN') {
      cumPnl += pnl;
      cumR += rVal;
      if (cumPnl > peakPnl) peakPnl = cumPnl;
      const dd = peakPnl - cumPnl;
      if (dd > maxDrawdownUsdt) maxDrawdownUsdt = dd;
      equityCurve.push({
        idx: equityCurve.length + 1,
        label: `#${equityCurve.length + 1}`,
        symbol: e.symbol,
        pnl: Number(pnl.toFixed(2)),
        cumPnl: Number(cumPnl.toFixed(2)),
        rMultiple: Number(rVal.toFixed(2)),
        cumR: Number(cumR.toFixed(2)),
        drawdown: Number((-dd).toFixed(2)),
      });
    }
  }

  const currentStreak: JournalAnalyticsSummary['currentStreak'] =
    curW > 0 ? { type: 'WIN', count: curW } : curL > 0 ? { type: 'LOSS', count: curL } : { type: 'NONE', count: 0 };

  const maxDrawdownPct = equityBase > 0 ? (maxDrawdownUsdt / equityBase) * 100 : 0;

  // Clean execution streak (latest consecutive entries with 0 mistakes)
  let cleanExecutionStreak = 0;
  for (let i = chrono.length - 1; i >= 0; i--) {
    if (chrono[i].mistakes.length === 0 && chrono[i].followedPlan) cleanExecutionStreak++;
    else break;
  }

  const sortedByPnl = [...closed].sort((a, b) => safeNum(b.pnlUsdt) - safeNum(a.pnlUsdt));
  const bestTrade = sortedByPnl[0] ?? null;
  const worstTrade = sortedByPnl.length > 0 ? sortedByPnl[sortedByPnl.length - 1] : null;

  const riskOfRuinPct =
    closedCount >= 2
      ? computeRiskOfRuinPct({
          winRatePct,
          payoffRatio: payoffRatio || 1,
          riskPerTradePct: avgRiskPctOfEquity ?? 1.5,
          drawdownLimitPct: 30,
        })
      : 0;

  // Mistake frequency & dollar cost breakdown
  const taxMap = new Map(MISTAKE_TAXONOMY.map((t) => [t.tag, t]));
  const mistakeAcc = new Map<
    string,
    {
      count: number;
      lossCount: number;
      winCount: number;
      totalPnlImpact: number;
      totalLossCost: number;
      lastOccurredAt: number;
      symbols: Set<string>;
    }
  >();

  for (const e of chrono) {
    for (const rawTag of e.mistakes) {
      const tag = rawTag.trim();
      if (!tag) continue;
      const cur = mistakeAcc.get(tag) ?? {
        count: 0,
        lossCount: 0,
        winCount: 0,
        totalPnlImpact: 0,
        totalLossCost: 0,
        lastOccurredAt: 0,
        symbols: new Set<string>(),
      };
      cur.count += 1;
      const pnl = safeNum(e.pnlUsdt);
      if (e.outcome === 'LOSS' || pnl < 0) {
        cur.lossCount += 1;
        cur.totalLossCost += Math.abs(Math.min(0, pnl));
      } else if (e.outcome === 'WIN' || pnl > 0) {
        cur.winCount += 1;
      }
      cur.totalPnlImpact += pnl;
      if (e.createdAt > cur.lastOccurredAt) cur.lastOccurredAt = e.createdAt;
      cur.symbols.add(e.symbol);
      mistakeAcc.set(tag, cur);
    }
  }

  const mistakeStats: MistakeStatRow[] = Array.from(mistakeAcc.entries())
    .map(([tag, st]) => {
      const meta = taxMap.get(tag);
      const severity: MistakeStatRow['severity'] =
        st.count >= 3 || (st.totalLossCost >= 250 && st.lossCount >= 2)
          ? 'CRITICAL'
          : st.count >= 2 || st.totalLossCost >= 100
            ? 'HIGH'
            : 'WATCH';
      return {
        tag,
        category: meta?.category ?? 'PSYCHOLOGY',
        count: st.count,
        lossCount: st.lossCount,
        winCount: st.winCount,
        pctOfAllTrades: chrono.length > 0 ? Number(((st.count / chrono.length) * 100).toFixed(1)) : 0,
        pctOfLosses: losses > 0 ? Number(((st.lossCount / losses) * 100).toFixed(1)) : 0,
        totalPnlImpact: Number(st.totalPnlImpact.toFixed(2)),
        totalLossCost: Number(st.totalLossCost.toFixed(2)),
        avgCostPerHit: st.count > 0 ? Number((st.totalLossCost / st.count).toFixed(2)) : 0,
        severity,
        lastOccurredAt: st.lastOccurredAt,
        symbols: Array.from(st.symbols).slice(0, 5),
        fixHint: meta?.fixHint ?? 'Pause before submitting and verify against your pre-trade checklist.',
        lessonId: meta?.lessonId ?? 'psych-journal-loop',
      };
    })
    .sort((a, b) => b.totalLossCost - a.totalLossCost || b.count - a.count);

  // Deduplicated loss savings if trades with mistakes (that lost money) were avoided
  const mistakeLosingTrades = closed.filter((e) => e.mistakes.length > 0 && safeNum(e.pnlUsdt) < 0);
  const topMistakesSavingsUsdt = Number(
    mistakeLosingTrades.reduce((s, e) => s + Math.abs(safeNum(e.pnlUsdt)), 0).toFixed(2)
  );
  const projectedPnlWithoutMistakes = Number((netPnlUsdt + topMistakesSavingsUsdt).toFixed(2));
  const cleanClosed = closed.filter((e) => !(e.mistakes.length > 0 && safeNum(e.pnlUsdt) < 0));
  const projectedWinRateWithoutMistakes =
    cleanClosed.length > 0
      ? Number(((cleanClosed.filter((e) => e.outcome === 'WIN').length / cleanClosed.length) * 100).toFixed(1))
      : winRatePct;

  // Group Breakdowns
  const byStrategy = buildGroupBreakdown(chrono, (e) => e.strategy, avgLossUsdt);
  const byMarket = buildGroupBreakdown(chrono, (e) => e.market, avgLossUsdt);
  const bySession = buildGroupBreakdown(
    chrono,
    (e) => e.sessionTag ?? inferEatSession(e.createdAt),
    avgLossUsdt
  );
  const byEmotion = buildGroupBreakdown(chrono, (e) => e.emotion, avgLossUsdt);
  const byExitTrigger = buildGroupBreakdown(
    chrono,
    (e) =>
      e.exitTrigger ??
      (e.outcome === 'OPEN'
        ? 'Still Open'
        : e.outcome === 'WIN'
          ? 'Take-Profit Hit'
          : 'Stop-Loss Hit'),
    avgLossUsdt
  );

  // Automated Behavioral Pattern Detector (catches leaks even without manual tags)
  const detectedLeaks: DetectedBehavioralLeak[] = [];

  // 1. Repeated tagged mistake alert
  const repeatedTag = mistakeStats.find((m) => m.count >= 2);
  if (repeatedTag) {
    detectedLeaks.push({
      id: 'leak-repeat-tag',
      title: `Repeated Mistake: ${repeatedTag.tag}`,
      severity: repeatedTag.severity === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
      metricLabel: `${repeatedTag.count}× logged · -$${repeatedTag.totalLossCost.toFixed(0)} lost`,
      summary: `"${repeatedTag.tag}" appeared in ${repeatedTag.pctOfAllTrades.toFixed(0)}% of your logged trades (${repeatedTag.symbols.join(', ')}), costing $${repeatedTag.totalLossCost.toFixed(2)} in avoidable losses.`,
      actionRule: repeatedTag.fixHint,
      estimatedSavingsUsdt: repeatedTag.totalLossCost,
      lessonId: repeatedTag.lessonId,
      lessonTitle: 'Review Targeted Lesson',
    });
  }

  // 2. Plan-breaking cost
  if (broken.length > 0 && planBrokenPnl < 0) {
    detectedLeaks.push({
      id: 'leak-plan-break',
      title: 'Off-Plan Execution Drag',
      severity: Math.abs(planBrokenPnl) >= 200 || broken.length >= 2 ? 'HIGH' : 'MODERATE',
      metricLabel: `${broken.length} trade${broken.length === 1 ? '' : 's'} · ${planBrokenWinRate.toFixed(0)}% WR`,
      summary: `Trades where you followed your plan earned ${planFollowedPnl >= 0 ? '+' : ''}$${planFollowedPnl.toFixed(2)} (${planFollowedWinRate.toFixed(0)}% WR), while breaking rules lost $${Math.abs(planBrokenPnl).toFixed(2)}.`,
      actionRule: 'Require all 5 pre-trade checklist boxes before executing any order.',
      estimatedSavingsUsdt: Number(Math.abs(planBrokenPnl).toFixed(2)),
      lessonId: 'psych-journal-loop',
      lessonTitle: 'Building a Zero-Tilt Review Loop',
    });
  }

  // 3. Emotional tilt detection (FOMO / Anxious / Revenge vs Calm / Disciplined / Confident)
  const tilted = chrono.filter((e) => e.emotion === 'FOMO' || e.emotion === 'Anxious' || e.emotion === 'Revenge');
  const tiltedPnl = tilted.reduce((s, e) => s + safeNum(e.pnlUsdt), 0);
  if (tilted.length > 0 && tiltedPnl < 0) {
    const tiltedClosed = tilted.filter((e) => e.outcome === 'WIN' || e.outcome === 'LOSS');
    const tiltedWr =
      tiltedClosed.length > 0
        ? (tiltedClosed.filter((e) => e.outcome === 'WIN').length / tiltedClosed.length) * 100
        : 0;
    detectedLeaks.push({
      id: 'leak-emotion-tilt',
      title: 'Emotional Tilt (FOMO / Revenge / Anxiety)',
      severity: tilted.length >= 2 ? 'CRITICAL' : 'HIGH',
      metricLabel: `${tilted.length} trade${tilted.length === 1 ? '' : 's'} · -$${Math.abs(tiltedPnl).toFixed(0)}`,
      summary: `Entries logged under FOMO, Anxious, or Revenge states carry a ${tiltedWr.toFixed(0)}% win rate and dragged net PnL down by $${Math.abs(tiltedPnl).toFixed(2)}.`,
      actionRule: 'Step away for 30 minutes whenever you feel rushed to catch a candle or recover a stop-out.',
      estimatedSavingsUsdt: Number(Math.abs(tiltedPnl).toFixed(2)),
      lessonId: 'psych-fomo-revenge',
      lessonTitle: 'Eliminating FOMO & Revenge Trading',
    });
  }

  // 4. Rapid post-loss re-entry (revenge timing detector: within 45 min of prior loss)
  let rapidReentries = 0;
  let rapidReentryLoss = 0;
  for (let i = 1; i < chrono.length; i++) {
    const prev = chrono[i - 1];
    const cur = chrono[i];
    if (prev.outcome === 'LOSS' && cur.createdAt - prev.createdAt <= 45 * 60_000) {
      rapidReentries++;
      if (safeNum(cur.pnlUsdt) < 0) rapidReentryLoss += Math.abs(safeNum(cur.pnlUsdt));
    }
  }
  if (rapidReentries > 0) {
    detectedLeaks.push({
      id: 'leak-rapid-reentry',
      title: 'Rapid Post-Loss Re-Entry Cluster',
      severity: rapidReentries >= 2 ? 'HIGH' : 'MODERATE',
      metricLabel: `${rapidReentries} within 45m of a loss`,
      summary: `Detected ${rapidReentries} trade${rapidReentries === 1 ? '' : 's'} opened less than 45 minutes after taking a losing trade${rapidReentryLoss > 0 ? ` (-$${rapidReentryLoss.toFixed(2)} extra drawdown)` : ''}.`,
      actionRule: 'Journal your losing trade exit reason first before opening another ticket.',
      estimatedSavingsUsdt: Number(rapidReentryLoss.toFixed(2)),
      lessonId: 'psych-fomo-revenge',
      lessonTitle: 'Eliminating FOMO & Revenge Trading',
    });
  }

  // 5. Over-leverage detection on Futures
  const highLev = chrono.filter(
    (e) =>
      e.market === 'FUTURES' &&
      ((typeof e.leverage === 'number' && e.leverage > maxLeverageGuardrail) ||
        e.mistakes.includes('Over-Leveraged'))
  );
  if (highLev.length > 0) {
    const highLevLoss = highLev
      .filter((e) => safeNum(e.pnlUsdt) < 0)
      .reduce((s, e) => s + Math.abs(safeNum(e.pnlUsdt)), 0);
    detectedLeaks.push({
      id: 'leak-over-leverage',
      title: `Futures Leverage Above ${maxLeverageGuardrail}× Guardrail`,
      severity: highLevLoss > 150 || highLev.length >= 2 ? 'HIGH' : 'MODERATE',
      metricLabel: `${highLev.length} trade${highLev.length === 1 ? '' : 's'} over ${maxLeverageGuardrail}×`,
      summary: `High leverage shrinks liquidation cushion during normal volatility spikes and accounted for $${highLevLoss.toFixed(2)} in Futures losses.`,
      actionRule: `Cap perpetual leverage at ≤${maxLeverageGuardrail}× isolated margin and size by stop-loss distance.`,
      estimatedSavingsUsdt: Number(highLevLoss.toFixed(2)),
      lessonId: 'fut-leverage-liq',
      lessonTitle: 'Futures Leverage, Funding & Liquidation Math',
    });
  }

  // 6. Cutting winners early
  const earlyExits = chrono.filter(
    (e) => e.exitTrigger === 'Manual Early Exit' || e.mistakes.includes('Early Exit')
  );
  if (earlyExits.length > 0) {
    detectedLeaks.push({
      id: 'leak-early-exit',
      title: 'Cutting Winners Before Planned Target',
      severity: earlyExits.length >= 2 ? 'MODERATE' : 'MODERATE',
      metricLabel: `${earlyExits.length} early exit${earlyExits.length === 1 ? '' : 's'}`,
      summary: `Closing valid trends ahead of target caps your upside R-multiple and forces a higher win rate to stay profitable.`,
      actionRule: 'Take 50% off at +1R, shift stop to breakeven, and let the remaining half hit full target.',
      estimatedSavingsUsdt: Number((earlyExits.length * Math.max(40, avgWinUsdt * 0.25)).toFixed(0)),
      lessonId: 'risk-rr-expectancy',
      lessonTitle: 'Win Rate, Risk:Reward & Positive Expectancy',
    });
  }

  // 7. Missing stop-loss coverage
  if (chrono.length >= 3 && stopLossCoveragePct < 80) {
    detectedLeaks.push({
      id: 'leak-no-sl',
      title: 'Incomplete Stop-Loss Documentation',
      severity: stopLossCoveragePct < 50 ? 'HIGH' : 'MODERATE',
      metricLabel: `${stopLossCoveragePct.toFixed(0)}% trades have hard SL`,
      summary: `Several logged trades lack a recorded stop-loss price, preventing exact R-multiple tracking and exposing equity to tail moves.`,
      actionRule: 'Record Entry, Stop-Loss, and Take-Profit on every Spot, Stock, and Futures entry.',
      estimatedSavingsUsdt: 0,
      lessonId: 'risk-stop-loss',
      lessonTitle: 'Stop-Loss Placement Without Getting Wicked',
    });
  }

  // 8. Positive reinforcement if execution is clean
  if (detectedLeaks.length === 0 && chrono.length > 0) {
    detectedLeaks.push({
      id: 'leak-clean',
      title: 'Disciplined Execution Profile',
      severity: 'GOOD',
      metricLabel: `${planAdherencePct.toFixed(0)}% plan adherence`,
      summary: 'No major repeated behavioral leaks detected across your current journal entries. Keep logging entry and exit reasons consistently.',
      actionRule: 'Review your highest-R setups weekly and scale risk slowly only after 20+ consistent trades.',
      estimatedSavingsUsdt: 0,
      lessonId: 'psych-journal-loop',
      lessonTitle: 'Building a Zero-Tilt Review Loop',
    });
  }

  return {
    totalEntries: chrono.length,
    closedCount,
    wins,
    losses,
    breakevens,
    openCount,
    needsReviewCount,
    winRatePct: Number(winRatePct.toFixed(1)),
    lossRatePct: Number(lossRatePct.toFixed(1)),
    breakevenWinRatePct: Number(breakevenWinRatePct.toFixed(1)),
    edgeMarginPct: Number(edgeMarginPct.toFixed(1)),
    netPnlUsdt: Number(netPnlUsdt.toFixed(2)),
    grossProfitUsdt: Number(grossProfitUsdt.toFixed(2)),
    grossLossUsdt: Number(grossLossUsdt.toFixed(2)),
    totalFeesUsdt: Number(totalFeesUsdt.toFixed(2)),
    feesPctOfGrossProfit: Number(feesPctOfGrossProfit.toFixed(1)),
    avgWinUsdt: Number(avgWinUsdt.toFixed(2)),
    avgLossUsdt: Number(avgLossUsdt.toFixed(2)),
    payoffRatio: Number(payoffRatio.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    expectancyUsdt: Number(expectancyUsdt.toFixed(2)),
    expectancyR,
    avgPlannedRR,
    avgRealizedR,
    avgRiskUsdt,
    avgRiskPctOfEquity,
    maxRiskPctSeen,
    stopLossCoveragePct: Number(stopLossCoveragePct.toFixed(0)),
    planAdherencePct: Number(planAdherencePct.toFixed(0)),
    planFollowedPnl: Number(planFollowedPnl.toFixed(2)),
    planFollowedWinRate: Number(planFollowedWinRate.toFixed(0)),
    planFollowedCount: followed.length,
    planBrokenPnl: Number(planBrokenPnl.toFixed(2)),
    planBrokenWinRate: Number(planBrokenWinRate.toFixed(0)),
    planBrokenCount: broken.length,
    avgRating: Number(avgRating.toFixed(1)),
    maxWinStreak,
    maxLossStreak,
    currentStreak,
    maxDrawdownUsdt: Number(maxDrawdownUsdt.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    cleanExecutionStreak,
    bestTrade,
    worstTrade,
    riskOfRuinPct,
    equityCurve,
    byStrategy,
    byMarket,
    bySession,
    byEmotion,
    byExitTrigger,
    mistakeStats,
    topMistakesSavingsUsdt,
    projectedPnlWithoutMistakes,
    projectedWinRateWithoutMistakes,
    detectedLeaks,
  };
}
