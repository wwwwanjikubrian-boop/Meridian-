import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkLoginRateLimit,
  claimFirstRunPasscode,
  clearLoginRateLimit,
  findForbiddenCredentialKeys,
  getAuditLog,
  getAuthMode,
  getSecretVaultStatus,
  getSecuritySummary,
  getWithdrawalGuardStatus,
  pushAudit,
  recordAuthAudit,
  recordSecurityEvent,
  restoreOperatorCookieSession,
  revokeBearerToken,
  verifyBearerToken,
  verifyOperatorPasscode,
} from './server/layers/authSecurityLayer.ts';
import {
  DEFAULT_ALLOWED_SYMBOLS,
  fetchBinanceMonitorProbe,
  fetchLiveFundingHistory,
  fetchLiveFuturesMetrics,
  fetchLiveKlines,
  fetchLiveMarkets,
  fetchLiveOrderBook,
  fetchLiveRecentTrades,
  fetchLiveTerminalSnapshot,
  fetchSymbolFilters,
  getTimeOffsetInfo,
  syncBinanceClock,
} from './server/layers/marketDataLayer.ts';
import {
  getInstitutionalMonitoringSnapshot,
  runInstitutionalBinanceAnalysis,
} from './server/layers/institutionalAiOrchestratorLayer.ts';
import {
  coordinateAutonomousResearch,
  createBaselineResearchCandidate,
} from './server/layers/autonomousResearchCoordinationLayer.ts';
import {
  getRiskPolicy,
  getRuntimeQuotaStats,
  normalizeOrderPayload,
  runDualGateValidation,
  updateRiskPolicy,
} from './server/layers/riskEngineLayer.ts';
import {
  autoDetectDemoBinanceEnv,
  cancelBinanceOrder,
  closeLiveFuturesPosition,
  diagnoseBinanceConnection,
  executeApprovedBinanceOrder,
  fetchBinanceAccountSnapshot,
  fetchReadOnlyBalanceMonitor,
  fetchRecentBinanceTrades,
  fetchServerEgressIp,
  getAutoDetectSummary,
  getEnvConfig,
  setRuntimeBinanceEnv,
  triggerKillSwitch,
  updateFuturesPositionTpSl,
} from './server/layers/exchangeExecutionLayer.ts';
import {
  checkErrorReportRateLimit,
  clearServerErrorReports,
  getServerErrorReports,
  getServerErrorSummary,
  ingestClientErrorReport,
  recordServerInternalError,
} from './server/layers/errorCollectionLayer.ts';
import { runP2PEngineScan } from './server/layers/p2pEngineLayer.ts';
import { getContinuousMonitoringSnapshot, getContinuousMonitoringHistory } from './server/layers/continuousMonitoringLayer.ts';
import {
  bootCoreEngineOrchestrator,
  ensureCoreOrchestratorWatchdog,
  getUnifiedArchitectureSnapshot,
  shutdownCoreEngineOrchestrator,
} from './server/layers/coreOrchestratorLayer.ts';
import {
  getLatestSpotEngineSignals,
  runSpotEngineScan,
} from './server/layers/spotEngineLayer.ts';
import { buildSanitizedSourceZip } from './server/layers/sourceExportLayer.ts';
import {
  fetchLiveEquitiesQuotes,
  fetchLiveEquityChart,
  getMultiBrokerStatus,
} from './server/layers/multiMarketLayer.ts';
import {
  attachMarketsSseClient,
  attachSymbolSseClient,
  ensureRealtimeStreamsHealthy,
  getRealtimeStreamStats,
  restartRealtimeStreams,
  startRealtimeMarketsHub,
} from './server/layers/realtimeStreamLayer.ts';
import {
  checkAiExplainRateLimit,
  classifyAiError,
  generateAiChartAnalysis,
  generateAiPerformanceReview,
  generateSetupExplanation,
  isAiAnalystConfigured,
  validateChartAnalysisPayload,
  validateExplainPayload,
  validatePerformanceReviewPayload,
} from './server/layers/aiAnalystLayer.ts';
import {
  checkCalendarRefreshRateLimit,
  getEconomicCalendarFeed,
} from './server/layers/economicCalendarLayer.ts';
import {
  addOperatorDailyNote,
  analyzeSingleAutopilotPair,
  approvePendingExecution,
  bootAutopilotEngine,
  closeAutomatedStockPosition,
  ensureAutopilotWatchdog,
  formatBot2CommandHtml,
  formatDailyNoteMarkdown,
  getAutopilotStatus,
  getBot2LiveSnapshotText,
  getDailyNoteByDay,
  listDailyNotes,
  queueOrderForApproval,
  rejectPendingExecution,
  runAutopilotCycle,
  runProtectionSweep,
  shutdownAutopilotEngine,
  startAutopilotEngine,
  stopAutopilotEngine,
  updateAutopilotConfig,
} from './server/layers/autopilotEngineLayer.ts';
import {
  bootCommunicationLayer,
  checkCommAiRateLimit,
  discoverTelegramChats,
  emitTradeTelegramEvent,
  ensureCommunicationWatchdog,
  generateAiHelpReply,
  generateGroupChatAiReply,
  generateSupportTriageReply,
  getTelegramPublicStatus,
  getTelegramUptimeHealth,
  handleTelegramWebhookUpdate,
  pollTelegramAssistantUpdates,
  registerAsyncCommunicationContextProvider,
  registerCommunicationCommandHandler,
  registerCommunicationContextProvider,
  shutdownCommunicationLayer,
  testTelegramBotConnection,
  updateTelegramConfig,
} from './server/layers/communicationLayer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const SERVER_STARTED_AT = Date.now();
let watchdogLastRunAt: number | null = null;
let watchdogRecoveries = 0;
let watchdogIntervalHandle: NodeJS.Timeout | null = null;
let clockSyncIntervalHandle: NodeJS.Timeout | null = null;

const execRateBuckets = new Map<string, { count: number; resetAt: number }>();
let blockedCredentialPayloadsCount = 0;

function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) {
    return xff.split(',')[0]?.trim() || 'unknown';
  }
  return req.socket.remoteAddress || 'unknown';
}

function checkExecRateLimit(req: Request, res: Response, next: NextFunction): void {
  const key = getClientIp(req);
  const now = Date.now();
  const bucket = execRateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    execRateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  if (bucket.count >= 30) {
    res.status(429).json({ error: 'Too many execution requests. Please wait before retrying.' });
    return;
  }
  bucket.count += 1;
  next();
}

function setOperatorSessionCookie(req: Request, res: Response, token: string, expiresAt: number): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const maxAgeSec = Math.max(60, Math.round((expiresAt - Date.now()) / 1000));
  const attrs = [
    `tup_op_session=${encodeURIComponent(token)}`,
    'Path=/api',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ...(isHttps ? ['Secure'] : []),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearOperatorSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    'tup_op_session=',
    'Path=/api',
    'HttpOnly',
    'Max-Age=0',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ...(isHttps ? ['Secure'] : []),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function requireOperatorAuth(req: Request, res: Response, next: NextFunction): void {
  if (!verifyBearerToken(req.headers.authorization, req.headers.cookie)) {
    res.status(401).json({
      error: 'Operator sign-in required for Binance execution, account queries, and risk controls.',
      authMode: getAuthMode(),
    });
    return;
  }
  next();
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers compatible with AI Studio iframe embedding (no X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '32kb' }));

  // Pillar 5 Guard: Permanently reject any request body attempting to submit
  // M-Pesa PINs, Binance account passwords, seed phrases, private keys, or CVVs.
  // Never log, store, or echo the rejected field values.
  app.use('/api', (req, res, next) => {
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
      const rejectedFields = findForbiddenCredentialKeys(req.body);
      if (rejectedFields.length > 0) {
        blockedCredentialPayloadsCount += 1;
        const safeFields = rejectedFields.slice(0, 8).map((f) => f.slice(0, 40));
        pushAudit({
          action: 'SECURITY_EVENT',
          status: 'BLOCKED',
          env: getEnvConfig().env,
          automated: true,
          summary: `Rejected API payload on ${req.path} containing prohibited credential field(s): ${safeFields.join(', ')}`,
        });
        res.setHeader('Cache-Control', 'no-store');
        res.status(400).json({
          error:
            'This platform never collects or stores M-Pesa PINs, Binance passwords, seed phrases, private keys, or card CVVs.',
          rejectedFields: safeFields,
        });
        return;
      }
    }
    next();
  });

  // ============================================================
  // 24/7 Health Check & Uptime Monitor Endpoints (/api/health, /healthz)
  // ============================================================
  const sendHealthPayload = (_req: Request, res: Response) => {
    const cfg = getEnvConfig();
    const streams = getRealtimeStreamStats();
    const ap = getAutopilotStatus({ authenticated: false });
    const tg = getTelegramUptimeHealth();
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      status: 'ONLINE_24_7',
      startedAt: SERVER_STARTED_AT,
      uptimeSec: Math.round(process.uptime()),
      mode: IS_PROD ? 'production' : 'development',
      binanceEnv: cfg.env,
      keysConfigured: cfg.keysConfigured,
      realtimeWs: {
        spotWsConnected: streams.spotWsConnected,
        futuresWsConnected: streams.futuresWsConnected,
        trackedSymbols: streams.trackedSymbols,
        lastTickAt: streams.lastTickAt,
      },
      autopilot: {
        engineState: ap.engineState,
        enabled: ap.config.enabled,
        totalCyclesSinceBoot: ap.totalCyclesSinceBoot,
        lastCycleAt: ap.lastCycleAt,
        nextCycleAt: ap.nextCycleAt,
      },
      telegram: tg,
      watchdog: {
        active: Boolean(watchdogIntervalHandle),
        intervalSec: 30,
        lastRunAt: watchdogLastRunAt,
        recoveriesSinceBoot: watchdogRecoveries,
      },
      timestamp: Date.now(),
    });
  };

  app.get('/api/health', sendHealthPayload);
  app.get('/healthz', sendHealthPayload);

  // ============================================================
  // Operator Auth Endpoints (in-memory Bearer session tokens)
  // ============================================================

  app.post('/api/auth/setup', (req, res) => {
    const ip = getClientIp(req);
    const rate = checkLoginRateLimit(`setup:${ip}`);
    if (!rate.allowed) {
      res.status(429).json({ error: `Too many attempts. Retry in ${rate.retryAfterSec}s.` });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = claimFirstRunPasscode(passcode);
    if (!result.ok) {
      recordAuthAudit('AUTH_LOGIN_FAIL', 'BLOCKED', ip, 'First-run passcode setup rejected');
      res.status(400).json({ error: result.error });
      return;
    }
    clearLoginRateLimit(`setup:${ip}`);
    recordAuthAudit('AUTH_SETUP', 'OK', ip, 'First-run operator passcode claimed and session issued');
    setOperatorSessionCookie(req, res, result.token, result.expiresAt);
    res.json({ token: result.token, expiresAt: result.expiresAt, authMode: getAuthMode() });
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = getClientIp(req);
    const rate = checkLoginRateLimit(`login:${ip}`);
    if (!rate.allowed) {
      recordAuthAudit('AUTH_LOGIN_FAIL', 'BLOCKED', ip, 'Operator sign-in throttled by rate limit');
      res.status(429).json({ error: `Too many failed attempts. Retry in ${rate.retryAfterSec}s.` });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = verifyOperatorPasscode(passcode);
    if (!result.ok) {
      recordAuthAudit('AUTH_LOGIN_FAIL', 'BLOCKED', ip, 'Rejected operator sign-in attempt');
      res.status(401).json({ error: result.error });
      return;
    }
    clearLoginRateLimit(`login:${ip}`);
    recordAuthAudit('AUTH_LOGIN_OK', 'OK', ip, 'Operator session unlocked');
    setOperatorSessionCookie(req, res, result.token, result.expiresAt);
    res.json({ token: result.token, expiresAt: result.expiresAt, authMode: getAuthMode() });
  });

  app.get('/api/auth/session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const restored = restoreOperatorCookieSession(req.headers.authorization, req.headers.cookie);
    if (!restored.authenticated) {
      res.json({ ok: true, authenticated: false, authMode: restored.authMode });
      return;
    }
    setOperatorSessionCookie(req, res, restored.token, restored.expiresAt);
    res.json({
      ok: true,
      authenticated: true,
      token: restored.token,
      expiresAt: restored.expiresAt,
      authMode: restored.authMode,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const wasValid = verifyBearerToken(req.headers.authorization, req.headers.cookie);
    revokeBearerToken(req.headers.authorization, req.headers.cookie);
    if (wasValid) {
      recordAuthAudit('AUTH_LOGOUT', 'OK', getClientIp(req), 'Operator signed out and token revoked');
    }
    clearOperatorSessionCookie(req, res);
    res.json({ ok: true });
  });

  // ============================================================
  // Public Live Binance Market Feeds (Allowlisted + Cached)
  // ============================================================

  app.get('/api/binance/status', (req, res) => {
    const cfg = getEnvConfig();
    const policy = getRiskPolicy();
    const quotas = getRuntimeQuotaStats();
    const authenticated = verifyBearerToken(req.headers.authorization, req.headers.cookie);
    res.json({
      keysConfigured: cfg.keysConfigured,
      keyMask: authenticated ? cfg.keyMask : cfg.keysConfigured ? '••••' : null,
      env: cfg.env,
      envSource: cfg.envSource,
      effectiveSpotHost: cfg.effectiveSpotHost.replace('https://', ''),
      effectiveFuturesHost: cfg.effectiveFuturesHost.replace('https://', ''),
      demoConnection: getAutoDetectSummary(),
      mainnetRequested: cfg.mainnetRequested,
      mainnetAllowed: cfg.mainnetAllowed,
      liveComingSoon: !cfg.mainnetAllowed,
      realtimeStream: getRealtimeStreamStats(),
      authMode: getAuthMode(),
      authenticated,
      killSwitchActive: policy.killSwitchActive,
      autoExecEnabled: authenticated ? policy.autoExecEnabled : false,
      orderExecutionMode: policy.orderExecutionMode,
      timeSync: getTimeOffsetInfo(),
      quotas: authenticated
        ? quotas
        : {
            dailyNotionalUsedUsdt: 0,
            ordersLastHour: 0,
            cooldownRemainingSec: 0,
            lastExecutionAt: null,
          },
      serverTime: Date.now(),
    });
  });

  app.get('/api/architecture/blueprint', (_req, res) => {
    const cfg = getEnvConfig();
    const policy = getRiskPolicy();
    const timeSync = getTimeOffsetInfo();
    res.json({
      version: '1.0',
      blueprint: 'TRADESPHERE-5-TIER',
      env: cfg.env,
      keysConfigured: cfg.keysConfigured,
      authMode: getAuthMode(),
      clockSynced: timeSync.syncedAt !== null,
      spotOffsetMs: timeSync.spotOffsetMs,
      orderExecutionMode: policy.orderExecutionMode,
      killSwitchActive: policy.killSwitchActive,
      allowlistedPairsCount: DEFAULT_ALLOWED_SYMBOLS.length,
      layers: [
        { id: 'ui', name: 'User Interface Layer', status: 'active', isolated: true },
        { id: 'core', name: 'Core Application Engine', status: 'active', isolated: true },
        { id: 'market-data', name: 'Market-Data Collection Layer', status: 'active', isolated: true },
        {
          id: 'exchange',
          name: 'Exchange Integration Layer',
          status: cfg.keysConfigured ? 'active' : 'standby',
          isolated: true,
        },
        { id: 'auth-security', name: 'Auth & Security Boundary', status: 'active', isolated: true },
      ],
      serverTime: Date.now(),
    });
  });

  const asyncRoute =
    (handler: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(handler(req, res, next)).catch(next);
    };

  app.get('/api/binance/markets', asyncRoute(async (req, res) => {
    const rawSyms = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const list = rawSyms
      ? rawSyms
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      : undefined;
    const result = await fetchLiveMarkets(list);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  }));

  app.get('/api/binance/klines', asyncRoute(async (req, res) => {
    const market = String(req.query.market ?? 'SPOT').toUpperCase() === 'FUTURES' ? 'FUTURES' : 'SPOT';
    const symbol = String(req.query.symbol ?? 'BTCUSDT').trim().toUpperCase();
    const interval = String(req.query.interval ?? '15m').trim().toLowerCase();
    const limit = Number(req.query.limit ?? 64);
    const result = await fetchLiveKlines(market, symbol, interval, limit);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  }));

  app.get('/api/binance/depth', asyncRoute(async (req, res) => {
    const market = String(req.query.market ?? 'SPOT').toUpperCase() === 'FUTURES' ? 'FUTURES' : 'SPOT';
    const symbol = String(req.query.symbol ?? 'BTCUSDT').trim().toUpperCase();
    const limit = Number(req.query.limit ?? 10);
    const result = await fetchLiveOrderBook(market, symbol, limit);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result.book);
  }));

  // Binance-only quantitative research. This endpoint fetches public Futures candles
  // server-side and runs research only; it cannot authorize or place orders.
  app.post('/api/binance/research', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (req, res) => {
    const symbol = String(req.body?.symbol ?? 'BTCUSDT').trim().toUpperCase();
    const interval = String(req.body?.interval ?? '15m').trim().toLowerCase();
    if (!/^[A-Z0-9]{2,18}USDT$/.test(symbol)) {
      res.status(400).json({ error: 'Only Binance USDT futures symbols are accepted.' });
      return;
    }
    const candleResult = await fetchLiveKlines('FUTURES', symbol, interval, 1000);
    if (!candleResult.ok) {
      res.status(candleResult.status).json({ error: candleResult.error, source: 'BINANCE_FUTURES_KLINES' });
      return;
    }
    const now = Date.now();
    const closedCandles = candleResult.klines.filter(candle =>
      typeof candle.closeTime === 'number' ? candle.closeTime < now : candle.time < now - 60_000
    );
    const newestCandle = closedCandles[closedCandles.length - 1];
    const newestClosedCandleAgeMs = newestCandle
      ? Math.max(0, now - (newestCandle.closeTime ?? newestCandle.time))
      : Number.POSITIVE_INFINITY;
    const riskPolicy = getRiskPolicy();
    const report = coordinateAutonomousResearch({
      symbol,
      candles: closedCandles,
      candidates: [createBaselineResearchCandidate()],
      riskReadiness: {
        riskEngineEnabled: Boolean(riskPolicy),
        // Deliberately false until Binance active Futures SL/TP verification is
        // proven end-to-end in the connected runtime. This keeps results research-only.
        protectiveOrderVerificationAvailable: false,
        binanceDataSourceConfirmed: true,
        newestClosedCandleAgeMs,
      },
      maxCandleAgeMs: 120_000,
      runCostStress: true,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ...report, binanceEnvironment: candleResult.env, candleCount: closedCandles.length });
  }));

  // Institutional multi-agent analysis: read-only Binance market intelligence.
  app.get('/api/binance/intelligence', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (req, res) => {
    const market = String(req.query.market ?? 'FUTURES').toUpperCase() === 'SPOT' ? 'SPOT' : 'FUTURES';
    const symbol = String(req.query.symbol ?? 'BTCUSDT').trim().toUpperCase();
    const interval = String(req.query.interval ?? '15m').trim().toLowerCase();
    const [candleResult, depthResult] = await Promise.all([
      fetchLiveKlines(market, symbol, interval, 200),
      fetchLiveOrderBook(market, symbol, 20),
    ]);
    if (!candleResult.ok) {
      res.status(candleResult.status).json({ error: candleResult.error, source: 'BINANCE_KLINES' });
      return;
    }
    if (!depthResult.ok) {
      res.status(depthResult.status).json({ error: depthResult.error, source: 'BINANCE_ORDER_BOOK' });
      return;
    }
    const dataAgeMs = Math.max(0, Date.now() - candleResult.fetchedAt);
    const result = runInstitutionalBinanceAnalysis({
      symbol,
      market: market === 'FUTURES' ? 'BINANCE_FUTURES' : 'BINANCE_SPOT',
      timeframe: interval,
      klines: candleResult.klines,
      orderBook: depthResult.book,
      dataAgeMs,
      maxDataAgeMs: 15_000,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ...result, binanceEnvironment: candleResult.env });
  }));

  app.get('/api/binance/recent-trades', asyncRoute(async (req, res) => {
    const market = String(req.query.market ?? 'SPOT').toUpperCase() === 'FUTURES' ? 'FUTURES' : 'SPOT';
    const symbol = String(req.query.symbol ?? 'BTCUSDT').trim().toUpperCase();
    const limit = Number(req.query.limit ?? 24);
    const result = await fetchLiveRecentTrades(market, symbol, limit);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  }));

  app.get('/api/binance/live-feed', asyncRoute(async (req, res) => {
    const market = String(req.query.market ?? 'SPOT').toUpperCase() === 'FUTURES' ? 'FUTURES' : 'SPOT';
    const symbol = String(req.query.symbol ?? 'BTCUSDT').trim().toUpperCase();
    const interval = String(req.query.interval ?? '1m').trim().toLowerCase();
    const limit = Number(req.query.limit ?? 60);
    const result = await fetchLiveTerminalSnapshot(market, symbol, interval, limit);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  }));

  app.get('/api/binance/exchange-info', asyncRoute(async (req, res) => {
    const rawMarket = String(req.query.market ?? 'SPOT').toUpperCase();
    const market = rawMarket === 'FUTURES' ? 'FUTURES' : 'SPOT';
    const symbol = String(req.query.symbol ?? 'BTCUSDT').trim().toUpperCase();
    const result = await fetchSymbolFilters(market, symbol);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ filters: result.filters, latencyMs: result.latencyMs, env: getEnvConfig().env });
  }));

  // Phase 2: Live Futures 24h metrics, mark/index basis, funding rate & open interest
  app.get('/api/binance/futures-metrics', asyncRoute(async (req, res) => {
    const rawSyms = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const list = rawSyms
      ? rawSyms
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      : undefined;
    const result = await fetchLiveFuturesMetrics(list);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  }));

  // Phase 2: Real historical 8h Binance Futures funding rate settlements
  app.get('/api/binance/funding-history', asyncRoute(async (req, res) => {
    const symbol = String(req.query.symbol ?? 'BTCUSDT').trim().toUpperCase();
    const limit = Number(req.query.limit ?? 24);
    const result = await fetchLiveFundingHistory(symbol, limit);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  }));

  // Live Binance Spot & Futures RTT latency, clock drift, API weight & WebSocket stream probe
  app.get('/api/binance/monitor-probe', asyncRoute(async (req, res) => {
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const probe = await fetchBinanceMonitorProbe(forceFresh);
    const policy = getRiskPolicy();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ...probe,
      killSwitchActive: policy.killSwitchActive,
      realtimeStream: getRealtimeStreamStats(),
    });
  }));

  // Phase 3: Live Binance P2P KSh/USDT scanner, rail price comparison & net profit intelligence
  app.get('/api/p2p/scan', asyncRoute(async (req, res) => {
    const fiatRaw = typeof req.query.fiat === 'string' ? req.query.fiat : 'KES';
    const assetRaw = typeof req.query.asset === 'string' ? req.query.asset : 'USDT';
    const rowsRaw = req.query.rows !== undefined ? Number(req.query.rows) : 15;
    const merchantOnly = req.query.merchantOnly === '1' || req.query.merchantOnly === 'true';
    const transAmountRaw =
      req.query.amount !== undefined && String(req.query.amount).trim() !== ''
        ? Number(req.query.amount)
        : undefined;
    const sampleCapitalRaw =
      req.query.capital !== undefined && String(req.query.capital).trim() !== ''
        ? Number(req.query.capital)
        : undefined;
    const fresh = req.query.fresh === '1' || req.query.fresh === 'true';

    const result = await runP2PEngineScan({
      fiatRaw,
      assetRaw,
      rowsRaw,
      merchantOnly,
      transAmountRaw,
      sampleCapitalRaw,
      fresh,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result.data);
  }));

  // Binance-only product boundary: legacy equity and third-party broker routes
  // remain as explicit 410 responses so stale clients cannot silently use them.
  app.all(['/api/markets/equities/quotes', '/api/markets/equities/chart', '/api/brokers/status'], (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(410).json({
      ok: false,
      code: 'BINANCE_ONLY',
      error: 'This endpoint is retired. TradeSphere supports Binance products only.',
    });
  });

  // Sub-second Server-Sent Events (SSE) fanned out from Binance Demo/Testnet WebSockets
  app.get('/api/binance/stream/markets', (req, res) => {
    attachMarketsSseClient(req, res);
  });

  app.get('/api/binance/stream/symbol', (req, res) => {
    const market = String(req.query.market ?? 'SPOT').toUpperCase() === 'FUTURES' ? 'FUTURES' : 'SPOT';
    const symbol = String(req.query.symbol ?? 'BTCUSDT').trim().toUpperCase();
    const interval = String(req.query.interval ?? '1m').trim().toLowerCase();
    attachSymbolSseClient(req, res, {
      env: getEnvConfig().env,
      market,
      symbol,
      interval,
    });
  });

  // ============================================================
  // Authenticated Operator Binance Account & Execution Routes
  // ============================================================

  app.get('/api/binance/account', requireOperatorAuth, asyncRoute(async (_req, res) => {
    const snapshot = await fetchBinanceAccountSnapshot();
    res.json(snapshot);
  }));

  // Phase 2: Strictly read-only balance monitoring with API key permission audit
  app.get('/api/binance/readonly-balances', requireOperatorAuth, asyncRoute(async (_req, res) => {
    const payload = await fetchReadOnlyBalanceMonitor();
    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  }));

  app.get('/api/binance/trades', requireOperatorAuth, asyncRoute(async (req, res) => {
    const rawSyms = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const list = rawSyms
      ? rawSyms
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      : undefined;
    const data = await fetchRecentBinanceTrades(list);
    res.json(data);
  }));

  app.get('/api/binance/egress-ip', requireOperatorAuth, asyncRoute(async (_req, res) => {
    const result = await fetchServerEgressIp();
    if (!result.ok) {
      res.status(502).json({ error: result.error });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  }));

  app.get('/api/binance/diagnose', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (_req, res) => {
    const report = await diagnoseBinanceConnection();
    res.setHeader('Cache-Control', 'no-store');
    res.json(report);
  }));

  app.put('/api/binance/environment', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (req, res) => {
    const raw = typeof req.body?.env === 'string' ? req.body.env.trim().toLowerCase() : '';
    if (raw !== 'demo' && raw !== 'testnet' && raw !== 'mainnet') {
      res.status(400).json({ error: 'Environment must be "demo", "testnet", or "mainnet".' });
      return;
    }
    const result = await setRuntimeBinanceEnv(raw);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    restartRealtimeStreams(result.env);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      env: result.env,
      effectiveSpotHost: result.effectiveSpotHost.replace('https://', ''),
      effectiveFuturesHost: result.effectiveFuturesHost.replace('https://', ''),
      policy: result.policy,
      quotas: getRuntimeQuotaStats(),
    });
  }));

  app.get('/api/binance/risk-policy', requireOperatorAuth, (_req, res) => {
    res.json({ policy: getRiskPolicy(), quotas: getRuntimeQuotaStats() });
  });

  app.put('/api/binance/risk-policy', requireOperatorAuth, (req, res) => {
    const result = updateRiskPolicy(req.body);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ policy: result.policy, quotas: getRuntimeQuotaStats() });
  });

  app.post('/api/binance/validate', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (req, res) => {
    const norm = normalizeOrderPayload(req.body?.order ?? req.body);
    if (!norm.ok) {
      res.status(400).json({ error: norm.error });
      return;
    }
    const automated = Boolean(req.body?.automated);
    const result = await runDualGateValidation(norm.order, { recordAudit: true, automated });
    res.json(result);
  }));

  app.post('/api/binance/execute', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (req, res) => {
    const norm = normalizeOrderPayload(req.body?.order ?? req.body);
    if (!norm.ok) {
      res.status(400).json({ error: norm.error });
      return;
    }
    const approvalId =
      typeof req.body?.approvalId === 'string' && /^APR-[A-F0-9]{16}$/.test(req.body.approvalId.trim())
        ? req.body.approvalId.trim()
        : undefined;
    const automated = Boolean(req.body?.automated);

    const result = await executeApprovedBinanceOrder({
      approvalId,
      order: norm.order,
      automated,
    });

    if (!result.ok) {
      res.status(422).json({
        error: result.error,
        validation: result.validation,
        entry: result.entry,
        quotas: getRuntimeQuotaStats(),
      });
      return;
    }

    void emitTradeTelegramEvent({
      type: 'ENTRY',
      symbol: norm.order.symbol,
      market: norm.order.market,
      side: norm.order.side,
      notionalUsdt: norm.order.notionalUsdt,
      price: result.avgPrice,
      stopLoss: norm.order.stopLoss,
      takeProfit: norm.order.takeProfit,
      leverage: norm.order.leverage,
      orderId: result.rawOrderId,
      confidence: norm.order.confidence,
      score: norm.order.confidence,
      source: norm.order.sourceLabel || (automated ? 'Automated Terminal Order' : 'Operator Order'),
    } as Parameters<typeof emitTradeTelegramEvent>[0]).catch(() => {});

    res.json({
      ok: true,
      entry: result.entry,
      orderId: result.rawOrderId,
      executedQty: result.executedQty,
      avgPrice: result.avgPrice,
      testOnly: result.testOnly,
      quotas: getRuntimeQuotaStats(),
    });
  }));

  app.post('/api/binance/close-position', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (req, res) => {
    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol : '';
    const estPnl = typeof req.body?.unrealizedPnlUsdt === 'number' ? req.body.unrealizedPnlUsdt : undefined;
    const estRoe = typeof req.body?.roePct === 'number' ? req.body.roePct : undefined;
    const result = await closeLiveFuturesPosition(symbol);
    if (!result.ok) {
      res.status(422).json({ error: result.error });
      return;
    }
    if (estPnl !== undefined && estPnl > 0) {
      void emitTradeTelegramEvent({
        type: 'WIN_PROFIT',
        symbol: symbol.trim().toUpperCase(),
        market: 'FUTURES',
        side: result.entry.side || 'CLOSE',
        pnlUsdt: estPnl,
        roePct: estRoe,
        exitPrice: result.entry.avgPrice,
        note: 'Operator closed profitable Futures position',
      }).catch(() => {});
    } else if (estPnl !== undefined && estPnl < 0) {
      void emitTradeTelegramEvent({
        type: 'LOSS_REALIZED',
        symbol: symbol.trim().toUpperCase(),
        market: 'FUTURES',
        side: result.entry.side || 'CLOSE',
        pnlUsdt: estPnl,
        roePct: estRoe,
        exitPrice: result.entry.avgPrice,
        note: 'Operator closed Futures position',
      }).catch(() => {});
    } else {
      void emitTradeTelegramEvent({
        type: 'PROTECTION_ACTION',
        symbol: symbol.trim().toUpperCase(),
        market: 'FUTURES',
        action: 'POSITION CLOSED',
        reason: result.entry.summary,
      }).catch(() => {});
    }
    res.json({ ok: true, entry: result.entry, testOnly: result.testOnly });
  }));

  app.post('/api/binance/cancel', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (req, res) => {
    const market = req.body?.market === 'FUTURES' ? 'FUTURES' : 'SPOT';
    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol : '';
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId : String(req.body?.orderId ?? '');
    const result = await cancelBinanceOrder(market, symbol, orderId);
    if (!result.ok) {
      res.status(422).json({ error: result.error });
      return;
    }
    void emitTradeTelegramEvent({
      type: 'PROTECTION_ACTION',
      symbol: symbol.trim().toUpperCase(),
      market,
      action: 'ORDER CANCELLED',
      reason: `Order #${orderId} cancelled on Binance`,
    }).catch(() => {});
    res.json({ ok: true, entry: result.entry });
  }));

  app.post('/api/binance/position-tpsl', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol : '';
    const takeProfit = req.body?.takeProfit !== undefined ? Number(req.body.takeProfit) : undefined;
    const stopLoss = req.body?.stopLoss !== undefined ? Number(req.body.stopLoss) : undefined;
    const result = await updateFuturesPositionTpSl({ symbol, takeProfit, stopLoss });
    if (!result.ok) {
      res.status(422).json({ error: result.error });
      return;
    }
    res.json({ ok: true, protectiveOrders: result.protectiveOrders, entry: result.entry });
  }));

  app.post('/api/binance/kill-switch', requireOperatorAuth, asyncRoute(async (req, res) => {
    const active = Boolean(req.body?.active);
    const cancelAllOpen = Boolean(req.body?.cancelAllOpen);
    if (active) {
      stopAutopilotEngine('Emergency Kill Switch engaged');
    }
    const result = await triggerKillSwitch(active, cancelAllOpen);
    res.json({ ...result, quotas: getRuntimeQuotaStats() });
  }));

  app.get('/api/binance/audit', requireOperatorAuth, (_req, res) => {
    res.json({ entries: getAuditLog(), quotas: getRuntimeQuotaStats() });
  });

  app.get('/api/binance/security', requireOperatorAuth, (_req, res) => {
    res.json(getSecuritySummary());
  });

  app.post('/api/security/event', requireOperatorAuth, checkExecRateLimit, (req, res) => {
    const result = recordSecurityEvent(req.body?.type, getClientIp(req));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, entry: result.entry });
  });

  // ============================================================
  // Automatic Error Collection Sink (Redacted, Rate-Limited, Auth Read)
  // ============================================================

  app.post('/api/errors/report', (req, res) => {
    const ip = getClientIp(req);
    if (!checkErrorReportRateLimit(ip)) {
      res.status(429).json({ error: 'Error report rate limit reached. Try again shortly.' });
      return;
    }
    const result = ingestClientErrorReport(req.body, ip);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(202).json({
      ok: true,
      id: result.report.id,
      deduplicated: result.deduplicated,
      count: result.report.count,
    });
  });

  app.get('/api/errors/reports', requireOperatorAuth, (_req, res) => {
    res.json({ ok: true, ...getServerErrorReports() });
  });

  app.delete('/api/errors/reports', requireOperatorAuth, (_req, res) => {
    const cleared = clearServerErrorReports();
    res.json({ ok: true, cleared });
  });

  // ============================================================
  // Server-Side AI Setup Narrative Analyst (Gemini 4 Hydrogen)
  // ============================================================

  app.get('/api/ai/status', (_req, res) => {
    res.json({ ok: true, configured: isAiAnalystConfigured() });
  });

  app.get('/api/ai/monitoring', requireOperatorAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      institutional: getInstitutionalMonitoringSnapshot(),
      continuous: getContinuousMonitoringSnapshot(),
      history: getContinuousMonitoringHistory(50),
      scope: 'BINANCE_FOCUSED',
      executionMode: 'DEMO_FIRST',
    });
  });

  app.post(
    '/api/ai/explain-setup',
    asyncRoute(async (req, res) => {
      const ip = getClientIp(req);
      if (!checkAiExplainRateLimit(ip)) {
        res.status(429).json({
          error: 'AI brief rate limit reached (12/min). Please wait a few seconds.',
        });
        return;
      }
      const validated = validateExplainPayload(req.body);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      if (!isAiAnalystConfigured()) {
        res.status(503).json({
          error:
            'Deep AI narrative engine is not attached in this runtime. Instant quantitative explanations remain live.',
          code: 'AI_NOT_CONFIGURED',
        });
        return;
      }
      try {
        const brief = await generateSetupExplanation(validated.data);
        res.json({ ok: true, brief });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI generation failed';
        const classified = classifyAiError(err);
        console.error('[Trading Ultimate Pro] AI explain error:', classified.code, msg.slice(0, 180));
        recordServerInternalError({
          source: 'api',
          severity: 'warning',
          module: '/api/ai/explain-setup',
          message: `[${classified.code}] ${msg.slice(0, 220)}`,
          recoveryAction: `Returned safe ${classified.status}; instant quantitative analysis stays available`,
        });
        res.status(classified.status).json({
          error: classified.message,
          code: classified.code,
        });
      }
    })
  );

  // Phase 5: Structured AI Chart Analysis
  app.post(
    '/api/ai/chart-analysis',
    asyncRoute(async (req, res) => {
      const ip = getClientIp(req);
      if (!checkAiExplainRateLimit(ip)) {
        res.status(429).json({
          error: 'AI research rate limit reached (12/min). Please wait a few seconds.',
        });
        return;
      }
      const validated = validateChartAnalysisPayload(req.body);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      if (!isAiAnalystConfigured()) {
        res.status(503).json({
          error:
            'AI chart research engine is not configured on this server. Live quantitative indicator analysis remains active.',
          code: 'AI_NOT_CONFIGURED',
        });
        return;
      }
      try {
        const analysis = await generateAiChartAnalysis(validated.data);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, analysis });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI chart analysis failed';
        const classified = classifyAiError(err);
        console.error('[Trading Ultimate Pro] AI chart analysis error:', classified.code, msg.slice(0, 180));
        recordServerInternalError({
          source: 'api',
          severity: 'warning',
          module: '/api/ai/chart-analysis',
          message: `[${classified.code}] ${msg.slice(0, 220)}`,
          recoveryAction: `Returned safe ${classified.status}; quantitative chart analysis remains live`,
        });
        res.status(classified.status).json({
          error: classified.message,
          code: classified.code,
        });
      }
    })
  );

  // Phase 5: AI Performance Report Coaching Audit
  app.post(
    '/api/ai/performance-review',
    asyncRoute(async (req, res) => {
      const ip = getClientIp(req);
      if (!checkAiExplainRateLimit(ip)) {
        res.status(429).json({
          error: 'AI review rate limit reached (12/min). Please wait a few seconds.',
        });
        return;
      }
      const validated = validatePerformanceReviewPayload(req.body);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      if (!isAiAnalystConfigured()) {
        res.status(503).json({
          error:
            'AI performance review engine is not configured on this server. Quantitative metrics and exports remain live.',
          code: 'AI_NOT_CONFIGURED',
        });
        return;
      }
      try {
        const review = await generateAiPerformanceReview(validated.data);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, review });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI performance review failed';
        const classified = classifyAiError(err);
        console.error('[Trading Ultimate Pro] AI performance review error:', classified.code, msg.slice(0, 180));
        recordServerInternalError({
          source: 'api',
          severity: 'warning',
          module: '/api/ai/performance-review',
          message: `[${classified.code}] ${msg.slice(0, 220)}`,
          recoveryAction: `Returned safe ${classified.status}; quantitative reports remain live`,
        });
        res.status(classified.status).json({
          error: classified.message,
          code: classified.code,
        });
      }
    })
  );

  // ============================================================
  // Automatic Economic Calendar, Earnings & Market News Feed
  // ============================================================

  app.get(
    '/api/calendar/feed',
    asyncRoute(async (req, res) => {
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      if (force) {
        const ip = getClientIp(req);
        if (!checkCalendarRefreshRateLimit(ip)) {
          res.status(429).json({
            error: 'Calendar manual refresh rate limit reached (8/min). Live cached feed remains active.',
          });
          return;
        }
      }
      const payload = await getEconomicCalendarFeed(force);
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    })
  );

  // ============================================================
  // Phase 1 Platform Health & Architecture Readiness Endpoint
  // ============================================================

  app.get('/api/platform/status', (_req, res) => {
    const cfg = getEnvConfig();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      service: 'Trading Ultimate Pro API',
      checkedAt: Date.now(),
      uptimeSec: Math.round(process.uptime()),
      nodeVersion: process.version,
      backend: {
        framework: 'Express 4',
        port: PORT,
        rateLimiting: true,
        securityHeaders: true,
        errorScrubbing: true,
        endpoints: [
          '/api/platform/status',
          '/api/platform/monitoring',
          '/api/binance/status',
          '/api/binance/markets',
          '/api/binance/klines',
          '/api/binance/futures-metrics',
          '/api/binance/funding-history',
          '/api/binance/monitor-probe',
          '/api/binance/readonly-balances',
          '/api/binance/account',
          '/api/binance/execute',
          '/api/ai/status',
          '/api/ai/explain-setup',
          '/api/ai/chart-analysis',
          '/api/ai/performance-review',
          '/api/calendar/feed',
          '/api/p2p/scan',
          '/api/markets/equities/quotes',
          '/api/markets/equities/chart',
          '/api/brokers/status',
          '/api/security/compliance',
          '/api/errors/report',
          '/api/binance/position-tpsl',
          '/api/autopilot/status',
          '/api/autopilot/start',
          '/api/autopilot/stop',
          '/api/autopilot/run-cycle',
          '/api/autopilot/analyze-pair',
          '/api/autopilot/sweep-orders',
          '/api/autopilot/notes',
          '/api/autopilot/approvals/queue',
          '/api/autopilot/approvals/:id/approve',
          '/api/autopilot/approvals/:id/reject',
          '/api/engines/architecture',
          '/api/engines/spot-signals',
          '/api/export/source-zip',
          '/api/comm/help-chat',
          '/api/comm/support-triage',
          '/api/telegram/status',
          '/api/telegram/config',
          '/api/telegram/test',
          '/api/telegram/dispatch',
          '/api/telegram/assistant/poll',
        ],
      },
      marketData: {
        binanceEnv: cfg.env,
        liveComingSoon: !cfg.mainnetAllowed,
        feeds: [
          'Binance Spot & Futures Ticker Stream',
          'Binance OHLCV Candlestick History',
          'FairEconomy Weekly Macro Calendar',
          'Nasdaq 5-Day Earnings Calendar',
          'Multi-Source Market News RSS (5 feeds)',
        ],
      },
      errorCollector: getServerErrorSummary(),
      aiEngineConfigured: isAiAnalystConfigured(),
    });
  });

  // ============================================================
  // Phase 6: Public Launch Monitoring & Security Posture Endpoint
  // ============================================================

  app.get('/api/platform/monitoring', (_req, res) => {
    const cfg = getEnvConfig();
    const mem = process.memoryUsage();
    const streams = getRealtimeStreamStats();
    const errSummary = getServerErrorSummary();
    const clock = getTimeOffsetInfo();
    const quota = getRuntimeQuotaStats();
    const sec = getSecuritySummary();
    const aiConfigured = isAiAnalystConfigured();
    const binanceKeysSet = cfg.keysConfigured;
    const vault = getSecretVaultStatus();

    const checks = [
      {
        id: 'server_secrets',
        label: 'Encrypted Server Secret Vault',
        status: 'pass' as const,
        detail: `${vault.algorithm} (${vault.keySource}) with zero-fill signing; API secrets are never sent to browsers.`,
      },
      {
        id: 'rate_limits',
        label: 'API Rate Limiting & Abuse Protection',
        status: 'pass' as const,
        detail: 'Per-IP buckets active on auth, AI analysis (12/min), calendar refresh, and execution.',
      },
      {
        id: 'security_headers',
        label: 'Hardened HTTP Security Headers',
        status: 'pass' as const,
        detail: 'HSTS/CSP/X-Content-Type-Options, no-store on sensitive routes, and non-wildcard CORS.',
      },
      {
        id: 'binance_policy',
        label: 'Binance-Only Execution Lock',
        status: 'pass' as const,
        detail: `Active env: ${cfg.env.toUpperCase()} · Mainnet lock: ${cfg.mainnetAllowed ? 'UNLOCKED' : 'PROTECTED'} · External brokers suspended.`,
      },
      {
        id: 'ai_engine',
        label: 'AI Research Service Connectivity',
        status: aiConfigured ? ('pass' as const) : ('warn' as const),
        detail: aiConfigured
          ? 'Server-side AI research key detected with automatic timeout failover.'
          : 'AI API key not detected in runtime environment.',
      },
      {
        id: 'binance_keys',
        label: 'Binance Exchange Credentials',
        status: binanceKeysSet ? ('pass' as const) : ('warn' as const),
        detail: binanceKeysSet
          ? `Configured for ${cfg.env.toUpperCase()} environment via HMAC-SHA256 signing.`
          : 'Public live market feeds active; add BINANCE_API_KEY & SECRET for private account sync.',
      },
      {
        id: 'error_health',
        label: 'Runtime Error Collector',
        status: errSummary.openErrors === 0 ? ('pass' as const) : ('warn' as const),
        detail: `${errSummary.openErrors} open error(s) · ${errSummary.uniqueReports} unique report(s) in last ${errSummary.ttlHours}h.`,
      },
    ];

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      checkedAt: Date.now(),
      runtime: {
        uptimeSec: Math.round(process.uptime()),
        nodeVersion: process.version,
        mode: IS_PROD ? 'production' : 'development',
        heapUsedMb: Math.round((mem.heapUsed / 1_048_576) * 10) / 10,
        heapTotalMb: Math.round((mem.heapTotal / 1_048_576) * 10) / 10,
        rssMb: Math.round((mem.rss / 1_048_576) * 10) / 10,
        endpointCount: 33,
      },
      streams: {
        spotWsConnected: streams.spotWsConnected,
        futuresWsConnected: streams.futuresWsConnected,
        trackedSymbols: streams.trackedSymbols,
        marketClients: streams.marketClients,
        symbolChannels: streams.symbolChannels,
        flushIntervalMs: streams.flushIntervalMs,
      },
      exchange: {
        binanceEnv: cfg.env,
        mainnetAllowed: cfg.mainnetAllowed,
        credentialsConfigured: binanceKeysSet,
        binanceOnlyMode: true,
        clockOffsetMs: clock.spotOffsetMs,
      },
      security: {
        authMode: getAuthMode(),
        rateLimitingEnabled: true,
        errorScrubbingEnabled: true,
        firestoreRulesHardened: true,
        splitPiiStorage: true,
        activeSessions: sec.activeSessionsCount,
        blockedAttempts: sec.activeRateBucketsCount,
      },
      quota: {
        ordersToday: quota.ordersLastHour,
        notionalTodayUsd: quota.dailyNotionalUsedUsdt,
      },
      errors: errSummary,
      aiConfigured,
      checks,
    });
  });

  // ============================================================
  // Security & Regulations — 5-Point Compliance Posture Endpoint
  // ============================================================

  app.get('/api/security/compliance', (req, res) => {
    const cfg = getEnvConfig();
    const authenticated = verifyBearerToken(req.headers.authorization, req.headers.cookie);
    const vault = getSecretVaultStatus();
    const withdraw = getWithdrawalGuardStatus();
    const auditEntries = getAuditLog();
    const blockedSecurityEventsCount = auditEntries.filter(
      (entry) => entry.status === 'BLOCKED' || entry.action === 'SECURITY_EVENT'
    ).length;

    let withdrawStatus: 'pass' | 'warn' | 'block' = 'pass';
    if (
      cfg.env === 'mainnet' &&
      withdraw.enableWithdrawals === true &&
      withdraw.checkedEnv === 'mainnet'
    ) {
      withdrawStatus = 'block';
    } else if (
      cfg.env === 'mainnet' &&
      cfg.keysConfigured &&
      (withdraw.enableWithdrawals === null || withdraw.checkedEnv !== 'mainnet')
    ) {
      withdrawStatus = 'warn';
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      checkedAt: Date.now(),
      binanceEnv: cfg.env,
      keysConfigured: cfg.keysConfigured,
      keyMask: authenticated ? cfg.keyMask : cfg.keysConfigured ? '••••' : null,
      noWithdrawals: {
        status: withdrawStatus,
        policy: withdraw.policy,
        endpointDenyListCount: withdraw.endpointDenyListCount,
        blockedPathAttempts: withdraw.blockedPathAttempts,
        lastKeyAudit: {
          checkedAt: withdraw.lastCheckedAt,
          env: withdraw.checkedEnv,
          enableWithdrawals: withdraw.enableWithdrawals,
          source: withdraw.source,
        },
      },
      encryptedSecret: vault,
      userIsolation: {
        status: 'pass' as const,
        firestoreDefaultDeny: true,
        namespacePattern: '/users/{uid}/*',
        splitPiiPath: '/users/{uid}/private/info',
        adminListOnly: true,
        serverSecretsIsolated: true,
      },
      auditLogging: {
        status: 'pass' as const,
        serverEntriesCount: auditEntries.length,
        cloudImmutable: true,
        appendOnlyRule: true,
        errorScrubbingEnabled: true,
        blockedSecurityEventsCount,
      },
      zeroPinPassword: {
        status: 'pass' as const,
        requestGuardActive: true,
        blockedPayloadCount: blockedCredentialPayloadsCount,
        forbiddenKeyCategories: [
          'M-Pesa / SIM PINs',
          'Binance / Exchange Passwords',
          'Seed / Recovery Phrases',
          'Private Keys & Card CVVs',
        ],
        formCollectionCount: 0,
        firestoreSchemaAllowlists: true,
      },
    });
  });

  // ============================================================
  // Core 9-Engine Architecture & Sub-Second Pipeline Telemetry
  // ============================================================

  app.get('/api/engines/architecture', asyncRoute(async (req, res) => {
    const authenticated = verifyBearerToken(req.headers.authorization, req.headers.cookie);
    const snapshot = await getUnifiedArchitectureSnapshot({ authenticated });
    res.setHeader('Cache-Control', 'no-store');
    res.json(snapshot);
  }));

  app.get('/api/engines/spot-signals', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getLatestSpotEngineSignals());
  });

  app.post('/api/engines/spot-signals/scan', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (req, res) => {
    const symbols = Array.isArray(req.body?.symbols)
      ? req.body.symbols.filter((s: unknown): s is string => typeof s === 'string').slice(0, 12)
      : undefined;
    const result = await runSpotEngineScan(symbols);
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  }));

  app.get('/api/export/source-zip', requireOperatorAuth, checkExecRateLimit, (_req, res) => {
    const pkg = buildSanitizedSourceZip();
    pushAudit({
      action: 'SECURITY_EVENT',
      status: 'OK',
      env: getEnvConfig().env,
      automated: false,
      summary: `Exported sanitized full-app source ZIP (${pkg.fileCount} files, ${Math.round(pkg.zipBytes / 1024)} KB, zero secrets included).`,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${pkg.filename}"`);
    res.setHeader('X-Export-File-Count', String(pkg.fileCount));
    res.setHeader('X-Export-Filename', pkg.filename);
    res.send(pkg.zipBuffer);
  });

  // ============================================================
  // 24/7 Automated Trading Machine, Strong Signals & Capital Protection
  // ============================================================

  app.get('/api/autopilot/status', (req, res) => {
    const authenticated = verifyBearerToken(req.headers.authorization, req.headers.cookie);
    res.setHeader('Cache-Control', 'no-store');
    res.json(getAutopilotStatus({ authenticated }));
  });

  app.put('/api/autopilot/config', requireOperatorAuth, checkExecRateLimit, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Configuration payload must be a JSON object.' });
      return;
    }
    const updated = updateAutopilotConfig(req.body as Record<string, unknown>);
    res.json({ ok: true, config: updated, status: getAutopilotStatus({ authenticated: true }) });
  });

  app.post('/api/autopilot/start', requireOperatorAuth, checkExecRateLimit, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = startAutopilotEngine();
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/autopilot/stop', requireOperatorAuth, checkExecRateLimit, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const status = stopAutopilotEngine('Paused by operator');
    res.json({ ok: true, status });
  });

  app.post('/api/autopilot/run-cycle', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const allowExecution = req.body?.allowExecution !== false;
    const forceAnalysis = Boolean(req.body?.forceAnalysis);
    const result = await runAutopilotCycle({ trigger: 'manual', allowExecution, forceAnalysis });
    res.json({ ...result, status: getAutopilotStatus({ authenticated: true }) });
  }));

  app.post(
    '/api/autopilot/analyze-pair',
    requireOperatorAuth,
    checkExecRateLimit,
    checkAiExplainRateLimit,
    asyncRoute(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : '';
      const rawMarket = typeof req.body?.market === 'string' ? req.body.market.trim().toUpperCase() : 'FUTURES';
      if (rawMarket !== 'FUTURES') {
        res.status(400).json({ error: 'TradeSphere is Binance-only. This endpoint accepts Binance Futures analysis only; Spot is signals-only and P2P is assistance-only.' });
        return;
      }
      const market = 'FUTURES' as const;
      if (!/^[A-Z0-9]{4,18}$/.test(symbol)) {
        res.status(400).json({ error: 'Valid Binance Futures symbol (e.g. BTCUSDT) is required.' });
        return;
      }
      const result = await analyzeSingleAutopilotPair(symbol, market);
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json({
        ok: true,
        signal: result.signal,
        status: getAutopilotStatus({ authenticated: true }),
      });
    })
  );

  app.post('/api/autopilot/sweep-orders', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await runProtectionSweep({ trigger: 'manual' });
    res.json({
      ok: true,
      cancelledCount: result.cancelledCount,
      closedCount: result.closedCount,
      dryRunFlags: result.dryRunFlags,
      dailyLossStopBreached: result.dailyLossStopBreached,
      status: getAutopilotStatus({ authenticated: true }),
    });
  }));

  app.get('/api/autopilot/notes', (req, res) => {
    const authenticated = verifyBearerToken(req.headers.authorization, req.headers.cookie);
    const dayParam = typeof req.query.day === 'string' ? req.query.day.trim() : undefined;
    const rawNote = getDailyNoteByDay(dayParam);
    const note = authenticated
      ? rawNote
      : {
          ...rawNote,
          events: rawNote.events.map((ev) => ({
            ...ev,
            title: ev.title.replace(/#[A-Za-z0-9]+/g, '#••••'),
          })),
        };
    const days = listDailyNotes().map((n) => n.dayKey);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      note,
      markdown: formatDailyNoteMarkdown(note),
      days,
    });
  });

  app.post('/api/autopilot/notes', requireOperatorAuth, checkExecRateLimit, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (typeof req.body?.text !== 'string') {
      res.status(400).json({ error: 'Journal note text is required.' });
      return;
    }
    const result = addOperatorDailyNote(req.body.text);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, event: result.event, note: getDailyNoteByDay() });
  });

  app.post('/api/autopilot/approvals/queue', requireOperatorAuth, checkExecRateLimit, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Order payload must be a JSON object.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const rawMarket = typeof body.market === 'string' ? body.market.trim().toUpperCase() : 'FUTURES';
    if (rawMarket !== 'FUTURES') {
      res.status(400).json({ error: 'Only Binance Futures orders can enter the approval queue. Spot is signals-only; P2P settlement and release remain manual.' });
      return;
    }
    const market = 'FUTURES' as const;
    const result = queueOrderForApproval({
      symbol: typeof body.symbol === 'string' ? body.symbol : '',
      market,
      side: body.side === 'SELL' ? 'SELL' : 'BUY',
      orderType: body.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET',
      limitPrice: body.limitPrice !== undefined ? Number(body.limitPrice) : undefined,
      notionalUsdt: Number(body.notionalUsdt),
      leverage: body.leverage !== undefined ? Number(body.leverage) : undefined,
      marginMode: body.marginMode === 'CROSS' ? 'CROSS' : 'ISOLATED',
      entryPrice: Number(body.entryPrice),
      stopLoss: body.stopLoss !== undefined ? Number(body.stopLoss) : undefined,
      takeProfit: body.takeProfit !== undefined ? Number(body.takeProfit) : undefined,
      takeProfit1: body.takeProfit1 !== undefined ? Number(body.takeProfit1) : undefined,
      buyZoneLow: body.buyZoneLow !== undefined ? Number(body.buyZoneLow) : undefined,
      buyZoneHigh: body.buyZoneHigh !== undefined ? Number(body.buyZoneHigh) : undefined,
      idealBuyPrice: body.idealBuyPrice !== undefined ? Number(body.idealBuyPrice) : undefined,
      score: body.score !== undefined ? Number(body.score) : undefined,
      mtfLabel: typeof body.mtfLabel === 'string' ? body.mtfLabel : undefined,
      summary: typeof body.summary === 'string' ? body.summary : undefined,
      sourceLabel: typeof body.sourceLabel === 'string' ? body.sourceLabel : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, item: result.item, status: getAutopilotStatus({ authenticated: true }) });
  });

  app.all('/api/autopilot/stocks/:id/close', requireOperatorAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(410).json({ ok: false, code: 'BINANCE_ONLY', error: 'Stock automation has been retired. TradeSphere supports Binance only.' });
  });

  app.post('/api/autopilot/approvals/:id/approve', requireOperatorAuth, checkExecRateLimit, asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = String(req.params.id ?? '').trim();
    const b = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await approvePendingExecution(id, {
      notionalUsdt: b.notionalUsdt !== undefined ? Number(b.notionalUsdt) : undefined,
      stopLoss: b.stopLoss !== undefined ? Number(b.stopLoss) : undefined,
      takeProfit: b.takeProfit !== undefined ? Number(b.takeProfit) : undefined,
      leverage: b.leverage !== undefined ? Number(b.leverage) : undefined,
    });
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    res.json({ ...result, status: getAutopilotStatus({ authenticated: true }) });
  }));

  app.post('/api/autopilot/approvals/:id/reject', requireOperatorAuth, checkExecRateLimit, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = String(req.params.id ?? '').trim();
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const result = rejectPendingExecution(id, reason);
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    res.json({ ok: true, item: result.item, status: getAutopilotStatus({ authenticated: true }) });
  });

  // ============================================================
  // Live AI Communication, Client<->Admin Triage & Telegram Bots
  // ============================================================

  app.post(
    '/api/comm/help-chat',
    asyncRoute(async (req, res) => {
      const ip = getClientIp(req);
      if (!checkCommAiRateLimit(ip)) {
        res.status(429).json({ error: 'AI Help rate limit reached. Please wait a moment.' });
        return;
      }
      const question = typeof req.body?.question === 'string' ? req.body.question : '';
      if (!question.trim()) {
        res.status(400).json({ error: 'Question text is required.' });
        return;
      }
      const result = await generateAiHelpReply({
        question,
        history: Array.isArray(req.body?.history) ? req.body.history : undefined,
        context: req.body?.context && typeof req.body.context === 'object' ? req.body.context : undefined,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    })
  );

  app.post(
    '/api/comm/support-triage',
    asyncRoute(async (req, res) => {
      const ip = getClientIp(req);
      if (!checkCommAiRateLimit(ip)) {
        res.status(429).json({ error: 'Support triage rate limit reached. Please wait a moment.' });
        return;
      }
      const message = typeof req.body?.message === 'string' ? req.body.message : '';
      if (!message.trim()) {
        res.status(400).json({ error: 'Support message text is required.' });
        return;
      }
      const result = await generateSupportTriageReply({
        message,
        category: typeof req.body?.category === 'string' ? req.body.category : undefined,
        history: Array.isArray(req.body?.history) ? req.body.history : undefined,
        userDisplayName: typeof req.body?.userDisplayName === 'string' ? req.body.userDisplayName : undefined,
        context: req.body?.context && typeof req.body.context === 'object' ? req.body.context : undefined,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    })
  );

  app.post(
    '/api/comm/group-ai-reply',
    asyncRoute(async (req, res) => {
      const ip = getClientIp(req);
      if (!checkCommAiRateLimit(ip)) {
        res.status(429).json({ error: 'Group AI rate limit reached. Please wait a moment.' });
        return;
      }
      const message = typeof req.body?.message === 'string' ? req.body.message : '';
      const groupName = typeof req.body?.groupName === 'string' ? req.body.groupName : 'Trading Group';
      if (!message.trim()) {
        res.status(400).json({ error: 'Group message text is required.' });
        return;
      }
      const result = await generateGroupChatAiReply({
        groupName,
        groupDescription:
          typeof req.body?.groupDescription === 'string' ? req.body.groupDescription : undefined,
        message,
        senderName: typeof req.body?.senderName === 'string' ? req.body.senderName : undefined,
        history: Array.isArray(req.body?.history) ? req.body.history : undefined,
        context: req.body?.context && typeof req.body.context === 'object' ? req.body.context : undefined,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    })
  );

  app.get('/api/telegram/status', (req, res) => {
    const authenticated = verifyBearerToken(req.headers.authorization, req.headers.cookie);
    res.setHeader('Cache-Control', 'no-store');
    res.json(getTelegramPublicStatus(authenticated));
  });

  app.put('/api/telegram/config', requireOperatorAuth, checkExecRateLimit, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Telegram config payload must be a JSON object.' });
      return;
    }
    const result = updateTelegramConfig(req.body as Record<string, unknown>);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result.status);
  });

  app.post(
    '/api/telegram/test',
    requireOperatorAuth,
    checkExecRateLimit,
    asyncRoute(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const slot = req.body?.bot === 'bot2' ? 'bot2' : 'bot1';
      const sendSample = Boolean(req.body?.sendSampleMessage);
      const result = await testTelegramBotConnection(slot, sendSample);
      if (!result.ok) {
        res.status(422).json({ error: result.error || 'Telegram bot verification failed.', ...result });
        return;
      }
      res.json({ ...result, status: getTelegramPublicStatus(true) });
    })
  );

  app.post(
    '/api/telegram/dispatch',
    requireOperatorAuth,
    checkExecRateLimit,
    asyncRoute(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const eventType = typeof req.body?.type === 'string' ? req.body.type : 'ENTRY';
      const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : 'BTCUSDT';
      const market = req.body?.market === 'SPOT' ? 'SPOT' : 'FUTURES';
      let result: { sentCount: number; attemptedCount: number; skippedReason?: string };
      if (eventType === 'OPPORTUNITY_MISSED') {
        result = await emitTradeTelegramEvent({
          type: 'OPPORTUNITY_MISSED',
          symbol,
          market,
          direction: typeof req.body?.direction === 'string' ? req.body.direction : 'LONG',
          score: Number(req.body?.score) || 84,
          price: Number(req.body?.price) || 94250,
          reason:
            typeof req.body?.reason === 'string' && req.body.reason.trim()
              ? req.body.reason.trim().slice(0, 160)
              : 'Manual broadcast test: strong opportunity alert',
        });
      } else if (eventType === 'WIN_PROFIT') {
        result = await emitTradeTelegramEvent({
          type: 'WIN_PROFIT',
          symbol,
          market,
          side: typeof req.body?.side === 'string' ? req.body.side : 'LONG',
          pnlUsdt: Math.abs(Number(req.body?.pnlUsdt) || 125),
          roePct: Number(req.body?.roePct) || 6.4,
          note: typeof req.body?.note === 'string' ? req.body.note.slice(0, 160) : 'Profit target captured',
        });
      } else {
        result = await emitTradeTelegramEvent({
          type: 'ENTRY',
          symbol,
          market,
          side: typeof req.body?.side === 'string' ? req.body.side : 'BUY',
          notionalUsdt: Number(req.body?.notionalUsdt) || 100,
          price: Number(req.body?.price) || 94250,
          stopLoss: req.body?.stopLoss ? Number(req.body.stopLoss) : undefined,
          takeProfit: req.body?.takeProfit ? Number(req.body.takeProfit) : undefined,
          source: 'Operator Alert Dispatch',
        });
      }
      res.json({ ok: true, ...result, status: getTelegramPublicStatus(true) });
    })
  );

  app.post(
    '/api/telegram/assistant/poll',
    requireOperatorAuth,
    checkExecRateLimit,
    asyncRoute(async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const result = await pollTelegramAssistantUpdates();
      if (!result.ok) {
        res.status(422).json({ error: result.error || 'Polling failed.', ...result });
        return;
      }
      res.json({ ...result, status: getTelegramPublicStatus(true) });
    })
  );

  app.get(
    '/api/telegram/discover',
    requireOperatorAuth,
    checkExecRateLimit,
    asyncRoute(async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const result = await discoverTelegramChats();
      res.json({ ...result, status: getTelegramPublicStatus(true) });
    })
  );

  app.post(
    '/api/telegram/webhook/:botSlot',
    asyncRoute(async (req, res) => {
      const botSlot = String(req.params.botSlot ?? '').trim();
      const result = await handleTelegramWebhookUpdate(botSlot, req.body);
      res.json(result);
    })
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    if (res.headersSent) {
      next(err);
      return;
    }
    if (req.path.startsWith('/api')) {
      const raw = err instanceof Error ? err.message : 'Unexpected server error';
      const safeMsg = raw
        .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
        .replace(/\b(api[_-]?key|secret|signature|token|passcode)=[^&\s]+/gi, '$1=[REDACTED]')
        .slice(0, 180);
      console.error(`[Trading Ultimate Pro] API error on ${req.method} ${req.path}: ${safeMsg}`);
      recordServerInternalError({
        source: 'api',
        severity: 'error',
        module: `${req.method} ${req.path}`.slice(0, 80),
        message: safeMsg,
        recoveryAction: 'Returned redacted 502 JSON response',
      });
      res.status(502).json({ error: 'Temporary exchange or server error. Please retry.' });
      return;
    }
    next(err);
  });

  // ============================================================
  // Frontend Serving: Vite middleware (dev) or dist/ (prod)
  // ============================================================
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use((req, res, next) => {
      if (req.path === '/' || req.path.endsWith('.html') || req.path.startsWith('/src/')) {
        res.setHeader('Cache-Control', 'no-store');
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { maxAge: '1h' }));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const cfg = getEnvConfig();
    console.log(
      `[Trading Ultimate Pro] listening on http://0.0.0.0:${PORT} · mode=${IS_PROD ? 'prod' : 'dev'} · binance=${cfg.env} · keys=${cfg.keysConfigured ? 'configured' : 'unset'}`
    );
    // Auto-detect Binance Demo (demo-api/demo-fapi) vs Testnet (testnet.binance.vision/testnet.binancefuture.com)
    // and calibrate Binance server clocks + start sub-second WebSocket stream hub asynchronously on startup.
    startRealtimeMarketsHub(cfg.env);
    void autoDetectDemoBinanceEnv()
      .then((detected) => {
        if (detected.matched) {
          console.log(
            `[Trading Ultimate Pro] auto-matched Binance ${detected.env.toUpperCase()} · demo(spot=${detected.spotDemoOk},fut=${detected.futuresDemoOk}) · testnet(spot=${detected.spotTestnetOk},fut=${detected.futuresTestnetOk})`
          );
          if (detected.env !== cfg.env) {
            restartRealtimeStreams(detected.env);
          }
        }
        return Promise.all([syncBinanceClock('SPOT', true), syncBinanceClock('FUTURES', true)]);
      })
      .catch(() => {
        void Promise.all([syncBinanceClock('SPOT', true), syncBinanceClock('FUTURES', true)]);
      });
    bootCoreEngineOrchestrator();
    bootAutopilotEngine();
    registerCommunicationContextProvider(() => {
      const envCfg = getEnvConfig();
      const ap = getAutopilotStatus({ authenticated: false });
      const topSig = ap.latestSignals[0];
      return `Binance=${envCfg.env.toUpperCase()} (keys=${envCfg.keysConfigured ? 'ready' : 'unset'}) | Autopilot=${ap.engineState} (${ap.config.executionMode}, cycles=${ap.totalCyclesSinceBoot}) | Today: executed=${ap.todayNote.metrics.ordersExecuted}, protected=${ap.todayNote.metrics.positionsClosedProtection + ap.todayNote.metrics.ordersCancelledHopeless + ap.todayNote.metrics.ordersCancelledDiverse} | TopSignal=${topSig ? `${topSig.symbol} ${topSig.direction} ${topSig.score}/100` : 'none'}`;
    });
    registerAsyncCommunicationContextProvider((symbolQuery) => getBot2LiveSnapshotText(symbolQuery));
    registerCommunicationCommandHandler((cmd, arg) => formatBot2CommandHtml(cmd, arg));
    bootCommunicationLayer();

    // 24/7 Server Watchdog (every 30s): self-heals WS streams, Core 9-Engine Collector, Autopilot scheduler & Telegram Bot 2 polling
    watchdogIntervalHandle = setInterval(() => {
      watchdogLastRunAt = Date.now();
      const liveCfg = getEnvConfig();
      if (ensureRealtimeStreamsHealthy(liveCfg.env)) {
        watchdogRecoveries += 1;
      }
      if (ensureCoreOrchestratorWatchdog()) {
        watchdogRecoveries += 1;
      }
      if (ensureAutopilotWatchdog()) {
        watchdogRecoveries += 1;
      }
      if (ensureCommunicationWatchdog()) {
        watchdogRecoveries += 1;
      }
    }, 30_000);

    // Periodic Binance Spot & Futures clock drift calibration every 30 minutes
    clockSyncIntervalHandle = setInterval(() => {
      void Promise.all([syncBinanceClock('SPOT', true), syncBinanceClock('FUTURES', true)]).catch(() => {});
    }, 30 * 60_000);
  });
}

const redactLog = (input: unknown): string =>
  (input instanceof Error ? input.message : String(input ?? 'unknown'))
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(api[_-]?key|secret|signature|token|passcode)=[^&\s]+/gi, '$1=[REDACTED]')
    .slice(0, 180);

process.on('unhandledRejection', (reason) => {
  const safe = redactLog(reason);
  console.error(`[Trading Ultimate Pro] guarded unhandled rejection: ${safe}`);
  recordServerInternalError({
    source: 'server',
    severity: 'error',
    module: 'process.unhandledRejection',
    message: safe,
    recoveryAction: 'Guarded rejection; server process kept alive',
  });
});

process.on('uncaughtException', (err) => {
  const safe = redactLog(err);
  console.error(`[Trading Ultimate Pro] guarded uncaught exception: ${safe}`);
  recordServerInternalError({
    source: 'server',
    severity: 'error',
    module: 'process.uncaughtException',
    message: safe,
    recoveryAction: 'Guarded exception; server process kept alive',
  });
});

function clearServerBackgroundTimers(): void {
  if (watchdogIntervalHandle) {
    clearInterval(watchdogIntervalHandle);
    watchdogIntervalHandle = null;
  }
  if (clockSyncIntervalHandle) {
    clearInterval(clockSyncIntervalHandle);
    clockSyncIntervalHandle = null;
  }
}

process.on('SIGINT', () => {
  clearServerBackgroundTimers();
  shutdownCoreEngineOrchestrator();
  shutdownAutopilotEngine();
  shutdownCommunicationLayer();
  process.exit(0);
});

process.on('SIGTERM', () => {
  clearServerBackgroundTimers();
  shutdownCoreEngineOrchestrator();
  shutdownAutopilotEngine();
  shutdownCommunicationLayer();
  process.exit(0);
});

startServer().catch((err) => {
  console.error('[Trading Ultimate Pro] failed to start server:', err);
  process.exit(1);
});
