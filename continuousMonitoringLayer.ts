/**
 * TradeSphere Continuous Monitoring Layer
 * Binance-only, demo-first observability for model, data, execution and risk health.
 * This module observes and recommends safety actions; it never places orders,
 * changes live permissions, or overrides the independent risk engine.
 */

export type MonitorSeverity = 'INFO' | 'WARNING' | 'CRITICAL';
export type MonitorStatus = 'UNOBSERVED' | 'HEALTHY' | 'DEGRADED' | 'HALTED';
export type MonitorComponent =
  | 'MARKET_DATA'
  | 'MODEL'
  | 'STRATEGY'
  | 'DEMO_EXECUTION'
  | 'RISK_ENGINE'
  | 'BINANCE_CONNECTION';

export interface MonitoringThresholds {
  maxDataAgeMs: number;
  maxInferenceLatencyMs: number;
  maxExecutionLatencyMs: number;
  maxErrorRatePct: number;
  maxConsecutiveFailures: number;
  maxFeatureDriftScore: number;
  maxPredictionDriftScore: number;
  minPredictionSamples: number;
  minRecentWinRatePct: number;
  minRecentExpectancyR: number;
}

export interface MonitoringObservation {
  component: MonitorComponent;
  timestamp?: number;
  dataAgeMs?: number;
  inferenceLatencyMs?: number;
  executionLatencyMs?: number;
  requestCount?: number;
  errorCount?: number;
  consecutiveFailures?: number;
  featureDriftScore?: number;
  predictionDriftScore?: number;
  predictionSamples?: number;
  recentWinRatePct?: number;
  recentExpectancyR?: number;
  connected?: boolean;
  riskEngineEnabled?: boolean;
  protectiveOrdersVerified?: boolean;
  details?: string;
}

export interface MonitoringAlert {
  id: string;
  component: MonitorComponent;
  severity: MonitorSeverity;
  code: string;
  message: string;
  firstSeenAt: number;
  lastSeenAt: number;
  occurrences: number;
  resolvedAt: number | null;
}

export interface MonitoringSnapshot {
  engineId: 'tradesphere_continuous_monitor';
  generatedAt: number;
  status: MonitorStatus;
  demoOnly: true;
  tradingAuthorization: false;
  haltRecommended: boolean;
  summary: string;
  components: Record<MonitorComponent, {
    status: MonitorStatus;
    lastObservedAt: number | null;
    observations: number;
    latestDetails: string | null;
  }>;
  activeAlerts: MonitoringAlert[];
  recentAlerts: MonitoringAlert[];
  metrics: {
    observationsReceived: number;
    activeAlertCount: number;
    criticalAlertCount: number;
    warningAlertCount: number;
  };
}

const DEFAULT_THRESHOLDS: MonitoringThresholds = {
  maxDataAgeMs: 15_000,
  maxInferenceLatencyMs: 2_500,
  maxExecutionLatencyMs: 5_000,
  maxErrorRatePct: 5,
  maxConsecutiveFailures: 3,
  maxFeatureDriftScore: 0.30,
  maxPredictionDriftScore: 0.35,
  minPredictionSamples: 30,
  minRecentWinRatePct: 35,
  minRecentExpectancyR: -0.10,
};

const COMPONENTS: MonitorComponent[] = [
  'MARKET_DATA', 'MODEL', 'STRATEGY', 'DEMO_EXECUTION', 'RISK_ENGINE', 'BINANCE_CONNECTION',
];
const MAX_ALERTS = 250;
const ALERT_DEDUPE_MS = 30 * 60_000;
const MAX_OBSERVATIONS = 2_000;

let thresholds: MonitoringThresholds = { ...DEFAULT_THRESHOLDS };
let observationsReceived = 0;
let observations: MonitoringObservation[] = [];
let alerts: MonitoringAlert[] = [];
let componentState = new Map<MonitorComponent, { status: MonitorStatus; lastObservedAt: number; count: number; details: string | null }>();

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function alertId(component: MonitorComponent, code: string): string {
  return `${component}:${code}`;
}

function raiseAlert(component: MonitorComponent, severity: MonitorSeverity, code: string, message: string, now: number): void {
  const id = alertId(component, code);
  const index = alerts.findIndex((item) => item.id === id && item.resolvedAt === null);
  if (index >= 0 && now - alerts[index].lastSeenAt <= ALERT_DEDUPE_MS) {
    const old = alerts[index];
    alerts[index] = { ...old, severity: severity === 'CRITICAL' ? 'CRITICAL' : old.severity, message, lastSeenAt: now, occurrences: Math.min(old.occurrences + 1, 100_000) };
    return;
  }
  alerts.unshift({ id, component, severity, code, message, firstSeenAt: now, lastSeenAt: now, occurrences: 1, resolvedAt: null });
  alerts = alerts.slice(0, MAX_ALERTS);
}

function resolveAlert(component: MonitorComponent, code: string, now: number): void {
  const id = alertId(component, code);
  alerts = alerts.map((item) => item.id === id && item.resolvedAt === null ? { ...item, resolvedAt: now, lastSeenAt: now } : item);
}

function evaluateObservation(input: MonitoringObservation, now: number): { status: MonitorStatus; halt: boolean } {
  let status: MonitorStatus = 'HEALTHY';
  let halt = false;
  const warn = (code: string, message: string) => { raiseAlert(input.component, 'WARNING', code, message, now); status = status === 'HALTED' ? status : 'DEGRADED'; };
  const critical = (code: string, message: string) => { raiseAlert(input.component, 'CRITICAL', code, message, now); status = 'HALTED'; halt = true; };

  if (input.component === 'MARKET_DATA') {
    if (finite(input.dataAgeMs) && input.dataAgeMs > thresholds.maxDataAgeMs) warn('STALE_DATA', `Market data is stale (${Math.round(input.dataAgeMs)} ms old).`);
  }
  if (input.component === 'MODEL' || input.component === 'STRATEGY') {
    if (finite(input.inferenceLatencyMs) && input.inferenceLatencyMs > thresholds.maxInferenceLatencyMs) warn('HIGH_INFERENCE_LATENCY', `Inference latency exceeded ${thresholds.maxInferenceLatencyMs} ms.`);
    if (finite(input.featureDriftScore) && input.featureDriftScore > thresholds.maxFeatureDriftScore) warn('FEATURE_DRIFT', `Feature drift score ${input.featureDriftScore.toFixed(3)} exceeded threshold.`);
    if (finite(input.predictionDriftScore) && finite(input.predictionSamples) && input.predictionSamples >= thresholds.minPredictionSamples && input.predictionDriftScore > thresholds.maxPredictionDriftScore) warn('PREDICTION_DRIFT', `Prediction drift score ${input.predictionDriftScore.toFixed(3)} exceeded threshold.`);
    if (finite(input.recentWinRatePct) && finite(input.recentExpectancyR) && input.recentWinRatePct < thresholds.minRecentWinRatePct && input.recentExpectancyR < thresholds.minRecentExpectancyR) warn('STRATEGY_DEGRADATION', 'Recent strategy win rate and expectancy are both below configured floors.');
  }
  if (input.component === 'DEMO_EXECUTION') {
    if (finite(input.executionLatencyMs) && input.executionLatencyMs > thresholds.maxExecutionLatencyMs) warn('SLOW_DEMO_EXECUTION', `Demo execution latency exceeded ${thresholds.maxExecutionLatencyMs} ms.`);
    if (finite(input.requestCount) && input.requestCount > 0 && finite(input.errorCount)) {
      const errorRate = clampPct((input.errorCount / input.requestCount) * 100);
      if (errorRate > thresholds.maxErrorRatePct) warn('EXECUTION_ERROR_RATE', `Demo execution error rate is ${errorRate.toFixed(1)}%.`);
    }
    if (finite(input.consecutiveFailures) && input.consecutiveFailures >= thresholds.maxConsecutiveFailures) critical('REPEATED_EXECUTION_FAILURES', `${input.consecutiveFailures} consecutive demo execution failures detected.`);
  }
  if (input.component === 'BINANCE_CONNECTION' && input.connected === false) warn('BINANCE_DISCONNECTED', 'Binance connection is unavailable; market-dependent actions should pause.');
  if (input.component === 'RISK_ENGINE') {
    if (input.riskEngineEnabled === false) critical('RISK_ENGINE_DISABLED', 'Independent risk engine is disabled. Trading must remain halted.');
    if (input.protectiveOrdersVerified === false) critical('PROTECTION_UNVERIFIED', 'Futures protective orders are not verified. New automated Futures entries must remain blocked.');
  }

  // Resolve alert codes that are no longer present in this observation.
  const activeCodes = new Set(alerts.filter((a) => a.component === input.component && a.resolvedAt === null).map((a) => a.code));
  const checks: Array<[string, boolean]> = [];
  if (input.component === 'MARKET_DATA') checks.push(['STALE_DATA', !(finite(input.dataAgeMs) && input.dataAgeMs > thresholds.maxDataAgeMs)]);
  if (input.component === 'MODEL' || input.component === 'STRATEGY') {
    checks.push(['HIGH_INFERENCE_LATENCY', !(finite(input.inferenceLatencyMs) && input.inferenceLatencyMs > thresholds.maxInferenceLatencyMs)]);
    checks.push(['FEATURE_DRIFT', !(finite(input.featureDriftScore) && input.featureDriftScore > thresholds.maxFeatureDriftScore)]);
    checks.push(['PREDICTION_DRIFT', !(finite(input.predictionDriftScore) && finite(input.predictionSamples) && input.predictionSamples >= thresholds.minPredictionSamples && input.predictionDriftScore > thresholds.maxPredictionDriftScore)]);
    checks.push(['STRATEGY_DEGRADATION', !(finite(input.recentWinRatePct) && finite(input.recentExpectancyR) && input.recentWinRatePct < thresholds.minRecentWinRatePct && input.recentExpectancyR < thresholds.minRecentExpectancyR)]);
  }
  if (input.component === 'DEMO_EXECUTION') {
    checks.push(['SLOW_DEMO_EXECUTION', !(finite(input.executionLatencyMs) && input.executionLatencyMs > thresholds.maxExecutionLatencyMs)]);
    checks.push(['EXECUTION_ERROR_RATE', !(finite(input.requestCount) && input.requestCount > 0 && finite(input.errorCount) && (input.errorCount / input.requestCount) * 100 > thresholds.maxErrorRatePct)]);
    checks.push(['REPEATED_EXECUTION_FAILURES', !(finite(input.consecutiveFailures) && input.consecutiveFailures >= thresholds.maxConsecutiveFailures)]);
  }
  if (input.component === 'BINANCE_CONNECTION') checks.push(['BINANCE_DISCONNECTED', input.connected !== false]);
  if (input.component === 'RISK_ENGINE') {
    checks.push(['RISK_ENGINE_DISABLED', input.riskEngineEnabled !== false]);
    checks.push(['PROTECTION_UNVERIFIED', input.protectiveOrdersVerified !== false]);
  }
  for (const [code, isResolved] of checks) if (isResolved && activeCodes.has(code)) resolveAlert(input.component, code, now);
  return { status, halt };
}

export function configureContinuousMonitoring(next: Partial<MonitoringThresholds>): MonitoringThresholds {
  const candidate = { ...thresholds };
  for (const [key, value] of Object.entries(next)) {
    if (!finite(value) || value < 0) throw new Error(`Invalid monitoring threshold: ${key}`);
    (candidate as unknown as Record<string, number>)[key] = value;
  }
  if (candidate.maxErrorRatePct > 100 || candidate.minRecentWinRatePct > 100) throw new Error('Percentage thresholds must not exceed 100.');
  thresholds = candidate;
  return { ...thresholds };
}

export function recordMonitoringObservation(input: MonitoringObservation): MonitoringSnapshot {
  if (!input || !COMPONENTS.includes(input.component)) throw new Error('Unsupported monitoring component.');
  const now = finite(input.timestamp) ? input.timestamp : Date.now();
  const clean: MonitoringObservation = { ...input, timestamp: now, details: typeof input.details === 'string' ? input.details.slice(0, 240) : undefined };
  observations.unshift(clean);
  observations = observations.slice(0, MAX_OBSERVATIONS);
  observationsReceived += 1;
  const evaluated = evaluateObservation(clean, now);
  const previous = componentState.get(clean.component);
  const componentAlerts = alerts.filter((item) => item.component === clean.component && item.resolvedAt === null);
  const nextStatus: MonitorStatus = componentAlerts.some((item) => item.severity === 'CRITICAL') ? 'HALTED' : componentAlerts.length > 0 ? 'DEGRADED' : 'HEALTHY';
  componentState.set(clean.component, { status: nextStatus, lastObservedAt: now, count: (previous?.count ?? 0) + 1, details: clean.details ?? null });
  return getContinuousMonitoringSnapshot();
}

export function getContinuousMonitoringSnapshot(): MonitoringSnapshot {
  const now = Date.now();
  const activeAlerts = alerts.filter((item) => item.resolvedAt === null);
  const criticalAlertCount = activeAlerts.filter((item) => item.severity === 'CRITICAL').length;
  const warningAlertCount = activeAlerts.filter((item) => item.severity === 'WARNING').length;
  const haltRecommended = criticalAlertCount > 0;
  const components = Object.fromEntries(COMPONENTS.map((name) => {
    const state = componentState.get(name);
    const isStale = Boolean(state && now - state.lastObservedAt > 60_000);
    return [name, { status: state ? (isStale && state.status === 'HEALTHY' ? 'DEGRADED' : state.status) : 'UNOBSERVED', lastObservedAt: state?.lastObservedAt ?? null, observations: state?.count ?? 0, latestDetails: state?.details ?? null }];
  })) as MonitoringSnapshot['components'];
  const anyDegraded = activeAlerts.length > 0 || Object.values(components).some((item) => item.status === 'DEGRADED' || item.status === 'UNOBSERVED');
  return {
    engineId: 'tradesphere_continuous_monitor', generatedAt: now,
    status: haltRecommended ? 'HALTED' : anyDegraded ? 'DEGRADED' : 'HEALTHY',
    demoOnly: true, tradingAuthorization: false, haltRecommended,
    summary: haltRecommended ? 'Critical system health issue detected. Keep automated demo entries halted pending operator review.' : anyDegraded ? 'System degradation or unobserved component detected. Review monitoring coverage and alerts before continuing demo activity.' : 'All observed components are healthy. This is not a trading authorization.',
    components, activeAlerts, recentAlerts: alerts.slice(0, 50),
    metrics: { observationsReceived, activeAlertCount: activeAlerts.length, criticalAlertCount, warningAlertCount },
  };
}

export function getContinuousMonitoringHistory(limit = 100): MonitoringObservation[] {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(500, Math.floor(limit))) : 100;
  return observations.slice(0, safeLimit).map((item) => ({ ...item }));
}

export function resetContinuousMonitoringForTests(): void {
  observationsReceived = 0;
  observations = [];
  alerts = [];
  componentState = new Map();
  thresholds = { ...DEFAULT_THRESHOLDS };
}
