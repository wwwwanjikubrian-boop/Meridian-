/**
 * TradeSphere Autonomous Research & Risk Coordination Layer.
 * Binance-only research orchestration. This module can evaluate candidates,
 * challenge results with adverse-cost and holdout checks, and issue a research
 * disposition. It has NO exchange, credential, order-placement, or live-mode
 * authority. Passing this screen only permits a separate demo-validation stage.
 */
import type { LiveKlineItem } from './marketDataLayer.ts';
import {
  createEmaMomentumResearchStrategy,
  evaluateResearchCandidate,
  runQuantResearchBacktest,
  type QuantResearchConfig,
  type QuantResearchReport,
  type ResearchStrategy,
} from './quantResearchLabLayer.ts';

export type ResearchDisposition =
  | 'REJECTED'
  | 'RESEARCH_ONLY'
  | 'ELIGIBLE_FOR_DEMO_VALIDATION';

export interface ResearchCandidate {
  id: string;
  name: string;
  strategy: ResearchStrategy;
  config?: Partial<QuantResearchConfig>;
}

export interface IndependentRiskReadiness {
  /** Must be explicitly true; missing values fail closed. */
  riskEngineEnabled: boolean;
  /** Must be explicitly true; this is a research gate, not order permission. */
  protectiveOrderVerificationAvailable: boolean;
  /** Must be explicitly true for the research data source. */
  binanceDataSourceConfirmed: boolean;
  /** Age of the newest closed candle in milliseconds. */
  newestClosedCandleAgeMs: number;
}

export interface ResearchCoordinationInput {
  symbol: string;
  candles: readonly LiveKlineItem[];
  candidates: readonly ResearchCandidate[];
  baseConfig?: Partial<QuantResearchConfig>;
  riskReadiness: IndependentRiskReadiness;
  maxCandleAgeMs?: number;
  /** When true, run an additional adverse-cost challenge. Defaults true. */
  runCostStress?: boolean;
}

export interface ResearchChallenge {
  challenger: 'HOLDOUT_VALIDATOR' | 'COST_STRESS' | 'RISK_VETO' | 'DATA_QUALITY';
  passed: boolean;
  findings: string[];
}

export interface CoordinatedCandidateResult {
  id: string;
  name: string;
  disposition: ResearchDisposition;
  score: number;
  challenges: ResearchChallenge[];
  baseline: QuantResearchReport | null;
  stressed: QuantResearchReport | null;
  reasons: string[];
}

export interface AutonomousResearchReport {
  ok: true;
  engine: 'TRADESPHERE_AUTONOMOUS_RESEARCH_COORDINATOR';
  market: 'BINANCE_USDT_FUTURES';
  symbol: string;
  generatedAt: number;
  disposition: 'NO_CANDIDATE_PASSED' | 'CANDIDATES_READY_FOR_DEMO_REVIEW';
  candidates: CoordinatedCandidateResult[];
  globalVetoes: string[];
  executionAuthorized: false;
  livePromotionAuthorized: false;
  notes: string[];
}

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const validSymbol = (symbol: string): boolean => /^[A-Z0-9]{2,18}USDT$/.test(symbol);

function validateInput(input: ResearchCoordinationInput): string[] {
  const errors: string[] = [];
  if (!validSymbol(input.symbol.toUpperCase())) errors.push('Only Binance USDT pairs are accepted.');
  if (!Array.isArray(input.candles) || input.candles.length < 300) errors.push('At least 300 historical candles are required.');
  if (!Array.isArray(input.candidates) || input.candidates.length === 0) errors.push('At least one research candidate is required.');
  if (input.candidates.length > 5) errors.push('At most five candidates may be evaluated per research run.');
  const age = input.riskReadiness?.newestClosedCandleAgeMs;
  if (!finite(age) || age < 0 || age > (input.maxCandleAgeMs ?? 60_000)) errors.push('Newest closed Binance candle is stale or its age is unknown.');
  return errors;
}

function assessReport(report: QuantResearchReport): { passed: boolean; score: number; findings: string[] } {
  const findings: string[] = [];
  const holdout = report.holdout;
  if (report.candleCount < 1_000) findings.push('History is shorter than the 1,000-candle robustness target.');
  if (holdout.tradeCount < 30) findings.push('Holdout contains fewer than 30 trades.');
  if (holdout.netReturnPct <= 0) findings.push('Holdout return is not positive after estimated costs.');
  if (holdout.profitFactor < 1.15) findings.push('Holdout profit factor is below 1.15.');
  if (holdout.maxDrawdownPct > 15) findings.push('Holdout drawdown exceeds 15%.');
  if (!finite(holdout.sharpeApprox) || holdout.sharpeApprox <= 0) findings.push('Holdout risk-adjusted return is not positive.');
  const passed = findings.length === 0;
  const returnScore = clamp(50 + holdout.netReturnPct * 1.5, 0, 100);
  const pfScore = clamp((holdout.profitFactor / 2) * 100, 0, 100);
  const ddScore = clamp(100 - holdout.maxDrawdownPct * 5, 0, 100);
  const sharpeScore = clamp(50 + holdout.sharpeApprox * 15, 0, 100);
  const score = Math.round(returnScore * 0.2 + pfScore * 0.3 + ddScore * 0.3 + sharpeScore * 0.2);
  return { passed, score, findings };
}

/**
 * Evaluates a small candidate set. Every candidate must pass holdout and
 * adverse-cost checks. A global readiness failure vetoes all candidates.
 * No result can trigger or authorize an exchange order.
 */
export function coordinateAutonomousResearch(input: ResearchCoordinationInput): AutonomousResearchReport {
  const symbol = String(input.symbol ?? '').trim().toUpperCase();
  const globalVetoes = validateInput({ ...input, symbol });
  const readinessVetoes: string[] = [];
  if (input.riskReadiness?.riskEngineEnabled !== true) readinessVetoes.push('Independent risk engine readiness is not confirmed.');
  if (input.riskReadiness?.protectiveOrderVerificationAvailable !== true) readinessVetoes.push('Futures protective-order verification capability is not confirmed.');
  if (input.riskReadiness?.binanceDataSourceConfirmed !== true) readinessVetoes.push('Binance data source is not confirmed.');
  const runStress = input.runCostStress !== false;
  const candidates: CoordinatedCandidateResult[] = [];

  for (const candidate of (input.candidates ?? []).slice(0, 5)) {
    const challenges: ResearchChallenge[] = [];
    const reasons: string[] = [];
    if (globalVetoes.length) {
      challenges.push({ challenger: 'RISK_VETO', passed: false, findings: [...globalVetoes] });
      candidates.push({ id: candidate.id, name: candidate.name, disposition: 'REJECTED', score: 0, challenges, baseline: null, stressed: null, reasons: [...globalVetoes] });
      continue;
    }

    let baseline: QuantResearchReport | null = null;
    let stressed: QuantResearchReport | null = null;
    try {
      baseline = runQuantResearchBacktest(input.candles, candidate.strategy, {
        ...input.baseConfig,
        ...candidate.config,
        market: 'BINANCE_USDT_FUTURES',
        symbol,
      });
      const holdout = assessReport(baseline);
      challenges.push({ challenger: 'HOLDOUT_VALIDATOR', passed: holdout.passed, findings: holdout.findings.length ? holdout.findings : ['Holdout passed configured minimum checks.'] });
      if (!holdout.passed) reasons.push(...holdout.findings);

      const legacyGate = evaluateResearchCandidate(baseline);
      if (!legacyGate.eligibleForFurtherDemoValidation) reasons.push(...legacyGate.reasons);

      let stressPassed = true;
      if (runStress) {
        stressed = runQuantResearchBacktest(input.candles, candidate.strategy, {
          ...input.baseConfig,
          ...candidate.config,
          market: 'BINANCE_USDT_FUTURES',
          symbol,
          feeBps: Math.min(100, (candidate.config?.feeBps ?? input.baseConfig?.feeBps ?? 5) * 1.5),
          slippageBps: Math.min(200, (candidate.config?.slippageBps ?? input.baseConfig?.slippageBps ?? 2) * 2),
        });
        const stressedAssessment = assessReport(stressed);
        stressPassed = stressedAssessment.passed && stressed.holdout.netReturnPct > 0;
        challenges.push({ challenger: 'COST_STRESS', passed: stressPassed, findings: stressPassed ? ['Holdout remained above minimum thresholds under higher fees and slippage.'] : ['Candidate failed adverse-cost holdout checks.', ...stressedAssessment.findings] });
        if (!stressPassed) reasons.push('Candidate failed the adverse-cost challenge.');
      }

      const score = Math.round(holdout.score * (runStress && stressed ? (stressPassed ? 1 : 0.65) : 1));
      const researchPassed = holdout.passed && legacyGate.eligibleForFurtherDemoValidation && (!runStress || stressPassed);
      const safetyReady = readinessVetoes.length === 0;
      if (!safetyReady) {
        challenges.push({ challenger: 'RISK_VETO', passed: false, findings: [...readinessVetoes] });
        reasons.push(...readinessVetoes);
      }
      candidates.push({
        id: candidate.id,
        name: candidate.name,
        disposition: !researchPassed ? 'REJECTED' : safetyReady ? 'ELIGIBLE_FOR_DEMO_VALIDATION' : 'RESEARCH_ONLY',
        score,
        challenges,
        baseline,
        stressed,
        reasons: [...new Set(reasons)],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown research evaluation error.';
      challenges.push({ challenger: 'DATA_QUALITY', passed: false, findings: [message] });
      candidates.push({ id: candidate.id, name: candidate.name, disposition: 'REJECTED', score: 0, challenges, baseline, stressed, reasons: [message] });
    }
  }

  const anyEligible = candidates.some(candidate => candidate.disposition === 'ELIGIBLE_FOR_DEMO_VALIDATION');
  return {
    ok: true,
    engine: 'TRADESPHERE_AUTONOMOUS_RESEARCH_COORDINATOR',
    market: 'BINANCE_USDT_FUTURES',
    symbol,
    generatedAt: Date.now(),
    disposition: anyEligible ? 'CANDIDATES_READY_FOR_DEMO_REVIEW' : 'NO_CANDIDATE_PASSED',
    candidates,
    globalVetoes,
    executionAuthorized: false,
    livePromotionAuthorized: false,
    notes: [
      'Research may complete even when execution-readiness checks fail; such candidates remain RESEARCH_ONLY.',
      'A pass only permits a separate human-reviewed demo-validation stage; it is not trading approval.',
      'Backtest fills and OHLCV-based costs are approximations and cannot model full order-book impact or queue position.',
      'No candidate is automatically promoted, persisted as active, or connected to exchange execution.',
    ],
  };
}

/** Convenience candidate for smoke tests and initial research only. */
export function createBaselineResearchCandidate(): ResearchCandidate {
  return {
    id: 'ema-momentum-baseline',
    name: 'EMA + RSI + MACD baseline',
    strategy: createEmaMomentumResearchStrategy({ allocationPct: 5, stopPct: 0.012, takeProfitPct: 0.024 }),
  };
}
