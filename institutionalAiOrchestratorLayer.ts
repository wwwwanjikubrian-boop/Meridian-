/**
 * TradeSphere Institutional AI Orchestrator.
 * Connects Binance specialist analysis and continuous monitoring.
 * Research output is advisory only; this module has no execution authority.
 */
import {
  getContinuousMonitoringSnapshot,
  recordMonitoringObservation,
  type MonitoringObservation,
  type MonitoringSnapshot,
} from './continuousMonitoringLayer.ts';
import {
  runBinanceIntelligence,
  type BinanceIntelligenceInput,
  type BinanceIntelligenceReport,
} from './multiAgentIntelligenceLayer.ts';

export interface InstitutionalAnalysisResult {
  ok: true;
  engine: 'TRADESPHERE_INSTITUTIONAL_AI';
  demoOnly: true;
  executionAuthorized: false;
  analysis: BinanceIntelligenceReport;
  monitoring: MonitoringSnapshot;
}

export function runInstitutionalBinanceAnalysis(input: BinanceIntelligenceInput): InstitutionalAnalysisResult {
  const startedAt = Date.now();
  const analysis = runBinanceIntelligence(input);
  const elapsedMs = Date.now() - startedAt;
  const marketDataAge = typeof input.dataAgeMs === 'number' ? input.dataAgeMs : 0;
  recordMonitoringObservation({
    component: 'MARKET_DATA',
    dataAgeMs: marketDataAge,
    details: `${input.market} ${input.symbol} ${input.timeframe}; ${input.klines.length} candles`,
  });
  recordMonitoringObservation({
    component: 'MODEL',
    inferenceLatencyMs: elapsedMs,
    details: `Multi-agent analysis ${analysis.verdict}; score ${analysis.consensusScore}`,
  });
  return {
    ok: true,
    engine: 'TRADESPHERE_INSTITUTIONAL_AI',
    demoOnly: true,
    executionAuthorized: false,
    analysis,
    monitoring: getContinuousMonitoringSnapshot(),
  };
}

export function recordInstitutionalHealthObservation(input: MonitoringObservation): MonitoringSnapshot {
  return recordMonitoringObservation(input);
}

export function getInstitutionalMonitoringSnapshot(): MonitoringSnapshot {
  return getContinuousMonitoringSnapshot();
}
