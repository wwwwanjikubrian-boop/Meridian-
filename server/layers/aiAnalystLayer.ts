import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export interface ExplainSetupRequest {
  symbol: string;
  name: string;
  market: string;
  currency?: string;
  direction: string;
  pattern: string;
  timeframe: string;
  price: number;
  entryPrice: number;
  targetPrice: number;
  stopLoss: number;
  riskReward: number;
  confidence: number;
  trendRegime: string;
  volatilityState: string;
  rsi: number;
  atrPct: number;
  bbWidthPct?: number;
  emaTrend?: string;
  volumeRatio?: number;
  extraContext?: string;
  rationale?: string[];
}

export interface ExplainSetupResponse {
  headline: string;
  whyInteresting: string;
  confluenceDrivers: string[];
  invalidationRule: string;
  executionPlan: string;
  watchOuts: string[];
  model: string;
  generatedAt: number;
}

const aiRateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkAiExplainRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = aiRateBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    aiRateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= 12) return false;
  bucket.count += 1;
  return true;
}

function getApiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY?.trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY' || raw.length < 12) return null;
  return raw;
}

export function isAiAnalystConfigured(): boolean {
  return getApiKey() !== null;
}

function cleanStr(val: unknown, maxLen = 120): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
}

function cleanNum(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function validateExplainPayload(
  body: unknown
): { ok: true; data: ExplainSetupRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid JSON request body.' };
  }
  const b = body as Record<string, unknown>;
  const symbol = cleanStr(b.symbol, 24).toUpperCase();
  if (!symbol) return { ok: false, error: 'Missing required field: symbol.' };

  const price = cleanNum(b.price, 0);
  if (price <= 0) return { ok: false, error: 'Field price must be a positive number.' };

  const rationaleRaw = Array.isArray(b.rationale) ? b.rationale : [];
  const rationale = rationaleRaw
    .slice(0, 6)
    .map((r) => cleanStr(r, 160))
    .filter(Boolean);

  return {
    ok: true,
    data: {
      symbol,
      name: cleanStr(b.name, 60) || symbol,
      market: cleanStr(b.market, 24) || 'CRYPTO',
      currency: cleanStr(b.currency, 8) || 'USD',
      direction: cleanStr(b.direction, 16) || 'NEUTRAL',
      pattern: cleanStr(b.pattern, 64) || 'Technical Setup',
      timeframe: cleanStr(b.timeframe, 12) || '15m',
      price,
      entryPrice: cleanNum(b.entryPrice, price),
      targetPrice: cleanNum(b.targetPrice, price),
      stopLoss: cleanNum(b.stopLoss, price),
      riskReward: Math.max(0, Math.min(50, cleanNum(b.riskReward, 1.5))),
      confidence: Math.max(0, Math.min(100, cleanNum(b.confidence, 60))),
      trendRegime: cleanStr(b.trendRegime, 40) || 'Sideways Range',
      volatilityState: cleanStr(b.volatilityState, 40) || 'Normal',
      rsi: Math.max(0, Math.min(100, cleanNum(b.rsi, 50))),
      atrPct: Math.max(0, Math.min(100, cleanNum(b.atrPct, 1))),
      bbWidthPct:
        b.bbWidthPct !== undefined
          ? Math.max(0, Math.min(100, cleanNum(b.bbWidthPct, 2)))
          : undefined,
      emaTrend: cleanStr(b.emaTrend, 24) || undefined,
      volumeRatio:
        b.volumeRatio !== undefined
          ? Math.max(0, Math.min(50, cleanNum(b.volumeRatio, 1)))
          : undefined,
      extraContext: cleanStr(b.extraContext, 220) || undefined,
      rationale,
    },
  };
}

const MODEL_ID = 'gemini-4-hydrogen';
const FALLBACK_MODEL_ID = 'gemini-3.5-flash-lite';

function isRateLimitStatus(err: unknown): boolean {
  const statusProp =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  if (statusProp === 429) return true;
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return msg.includes('429') || msg.includes('resource_exhausted') || msg.includes('quota');
}

function isTransientStatus(err: unknown): boolean {
  const statusProp =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  if (statusProp === 502 || statusProp === 503 || statusProp === 504 || statusProp === 408) return true;
  if (err instanceof Error && (err.name === 'AbortError' || err.message === 'AI_ATTEMPT_TIMEOUT')) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('timed out') ||
    msg.includes('aborted')
  );
}

async function generateWithBackoff(
  ai: GoogleGenAI,
  contents: string,
  responseSchema: Record<string, unknown>
): Promise<{ text: string; modelUsed: string }> {
  const attempts: Array<{ model: string; useThinking: boolean; timeoutMs: number; delayBeforeMs: number }> = [
    { model: MODEL_ID, useThinking: true, timeoutMs: 20_000, delayBeforeMs: 0 },
    { model: FALLBACK_MODEL_ID, useThinking: false, timeoutMs: 14_000, delayBeforeMs: 250 },
    { model: FALLBACK_MODEL_ID, useThinking: false, timeoutMs: 14_000, delayBeforeMs: 450 },
  ];

  let lastErr: unknown;
  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    if (attempt.delayBeforeMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, attempt.delayBeforeMs));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('AI_ATTEMPT_TIMEOUT')), attempt.timeoutMs);
    try {
      const config: Record<string, unknown> = {
        responseMimeType: 'application/json',
        responseSchema,
        abortSignal: controller.signal,
      };
      if (attempt.useThinking) {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents,
        config,
      });
      const text = response.text?.trim();
      if (!text) {
        throw new Error('Empty response returned from AI service.');
      }
      return { text, modelUsed: attempt.model };
    } catch (err) {
      lastErr = controller.signal.aborted ? new Error('AI_ATTEMPT_TIMEOUT') : err;
      const canFallbackOnQuota =
        isRateLimitStatus(lastErr) &&
        attempt.model === MODEL_ID &&
        i + 1 < attempts.length;
      if (!canFallbackOnQuota && !isTransientStatus(lastErr)) {
        throw lastErr;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr ?? new Error('AI service temporarily unavailable (503).');
}

export async function generateSetupExplanation(
  req: ExplainSetupRequest
): Promise<ExplainSetupResponse> {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('AI_NOT_CONFIGURED');
  }

  const ai = createGeminiClient(apiKey);

  const ccyPrefix = req.currency === 'KES' ? 'KSh ' : '$';
  const prompt = [
    'You are a concise, objective institutional market strategist explaining why a live trading setup is interesting for educational and demo analysis purposes (never give guaranteed returns).',
    'Ground EVERY claim strictly in the provided live metrics — do not invent news, earnings dates, or prices outside the snapshot.',
    '',
    `Asset: ${req.symbol} (${req.name}) | Market: ${req.market} | Timeframe: ${req.timeframe}`,
    `Bias: ${req.direction} | Detected Pattern: ${req.pattern} | Conviction: ${req.confidence}/100`,
    `Quote Currency: ${req.currency}`,
    `Live Price: ${ccyPrefix}${req.price} | Entry: ${ccyPrefix}${req.entryPrice} | Target: ${ccyPrefix}${req.targetPrice} | Stop Loss: ${ccyPrefix}${req.stopLoss} | R:R 1:${req.riskReward.toFixed(2)}`,
    `Trend Regime: ${req.trendRegime} | Volatility State: ${req.volatilityState}`,
    `RSI(14): ${req.rsi.toFixed(1)} | ATR%: ${req.atrPct.toFixed(2)}%${
      req.bbWidthPct !== undefined ? ` | BB Width: ${req.bbWidthPct.toFixed(2)}%` : ''
    }${req.emaTrend ? ` | EMA Trend: ${req.emaTrend}` : ''}${
      req.volumeRatio !== undefined ? ` | Volume Ratio: ${req.volumeRatio.toFixed(2)}x` : ''
    }`,
    req.extraContext ? `Context: ${req.extraContext}` : '',
    req.rationale && req.rationale.length > 0
      ? `Signal notes: ${req.rationale.join(' ; ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const { text: rawText, modelUsed } = await generateWithBackoff(ai, prompt, {
    type: Type.OBJECT,
    properties: {
      headline: {
        type: Type.STRING,
        description: 'Punchy 1-sentence headline summarizing why the setup stands out.',
      },
      whyInteresting: {
        type: Type.STRING,
        description:
          'Clear 2-3 sentence plain-English explanation of what makes the setup interesting right now.',
      },
      confluenceDrivers: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '3 to 4 crisp bullet points explaining aligned technical or market factors.',
      },
      invalidationRule: {
        type: Type.STRING,
        description: '1 concise sentence stating what price action invalidates the thesis.',
      },
      executionPlan: {
        type: Type.STRING,
        description:
          '2 concise sentences describing disciplined entry trigger, scaling out, and stop management.',
      },
      watchOuts: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '2 to 3 key risk factors or counter-arguments to monitor.',
      },
    },
    required: [
      'headline',
      'whyInteresting',
      'confluenceDrivers',
      'invalidationRule',
      'executionPlan',
      'watchOuts',
    ],
  });

  const parsed = JSON.parse(rawText) as Partial<ExplainSetupResponse>;
  return {
    headline: cleanStr(parsed.headline, 180) || `${req.symbol} ${req.pattern} brief`,
    whyInteresting:
      cleanStr(parsed.whyInteresting, 650) ||
      'Live indicator alignment highlights an asymmetric risk/reward structure.',
    confluenceDrivers: Array.isArray(parsed.confluenceDrivers)
      ? parsed.confluenceDrivers.slice(0, 5).map((x) => cleanStr(x, 220)).filter(Boolean)
      : [],
    invalidationRule:
      cleanStr(parsed.invalidationRule, 260) ||
      `Thesis invalidates cleanly beyond ${ccyPrefix}${req.stopLoss}.`,
    executionPlan:
      cleanStr(parsed.executionPlan, 420) ||
      `Stage entries near ${ccyPrefix}${req.entryPrice} with protective stop at ${ccyPrefix}${req.stopLoss}.`,
    watchOuts: Array.isArray(parsed.watchOuts)
      ? parsed.watchOuts.slice(0, 4).map((x) => cleanStr(x, 220)).filter(Boolean)
      : [],
    model: modelUsed,
    generatedAt: Date.now(),
  };
}

// ============================================================
// Phase 5: AI Chart Analysis (Structured Technical Research)
// ============================================================

export interface ChartAnalysisRequest {
  symbol: string;
  name: string;
  market: string;
  currency: string;
  timeframe: string;
  price: number;
  change24hPct: number;
  high24h: number;
  low24h: number;
  rsi: number;
  ema9: number;
  ema21: number;
  ema50: number;
  macdHist: number;
  atrPct: number;
  bbRegime: string;
  bbWidthPct: number;
  trendDirection: string;
  trendStructure: string;
  trendStrength: number;
  supports: number[];
  resistances: number[];
  patterns: string[];
  recentCandles: Array<{ o: number; h: number; l: number; c: number; v: number }>;
  focusNote?: string;
}

export interface ChartAnalysisResponse {
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  conviction: number;
  regimeLabel: string;
  headline: string;
  structureSummary: string;
  momentumRead: string;
  keyLevels: {
    entryLow: number;
    entryHigh: number;
    stopLoss: number;
    tp1: number;
    tp2: number;
    invalidationNote: string;
  };
  bullScenario: string;
  bearScenario: string;
  actionChecklist: string[];
  riskNotes: string[];
  generatedAt: number;
}

export function validateChartAnalysisPayload(
  body: unknown
): { ok: true; data: ChartAnalysisRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid JSON request body.' };
  }
  const b = body as Record<string, unknown>;
  const symbol = cleanStr(b.symbol, 24).toUpperCase().replace(/[^A-Z0-9/_-]/g, '');
  if (!symbol) return { ok: false, error: 'Missing required field: symbol.' };

  const price = cleanNum(b.price, 0);
  if (price <= 0) return { ok: false, error: 'Field price must be a positive number.' };

  const numList = (raw: unknown, max = 4): number[] =>
    Array.isArray(raw)
      ? raw
          .slice(0, max)
          .map((x) => cleanNum(x, 0))
          .filter((n) => n > 0)
      : [];

  const strList = (raw: unknown, max = 5): string[] =>
    Array.isArray(raw)
      ? raw
          .slice(0, max)
          .map((x) => cleanStr(x, 80))
          .filter(Boolean)
      : [];

  const rawCandles = Array.isArray(b.recentCandles) ? b.recentCandles.slice(-28) : [];
  const recentCandles = rawCandles
    .map((c) => {
      if (!c || typeof c !== 'object') return null;
      const obj = c as Record<string, unknown>;
      const o = cleanNum(obj.o, 0);
      const h = cleanNum(obj.h, 0);
      const l = cleanNum(obj.l, 0);
      const cl = cleanNum(obj.c, 0);
      const v = Math.max(0, cleanNum(obj.v, 0));
      if (o <= 0 || h <= 0 || l <= 0 || cl <= 0) return null;
      return { o, h, l, c: cl, v };
    })
    .filter((x): x is { o: number; h: number; l: number; c: number; v: number } => x !== null);

  return {
    ok: true,
    data: {
      symbol,
      name: cleanStr(b.name, 60) || symbol,
      market: cleanStr(b.market, 24) || 'CRYPTO',
      currency: cleanStr(b.currency, 8).toUpperCase() === 'KES' ? 'KES' : 'USD',
      timeframe: cleanStr(b.timeframe, 10) || '1H',
      price,
      change24hPct: Math.max(-99, Math.min(500, cleanNum(b.change24hPct, 0))),
      high24h: cleanNum(b.high24h, price),
      low24h: cleanNum(b.low24h, price),
      rsi: Math.max(0, Math.min(100, cleanNum(b.rsi, 50))),
      ema9: cleanNum(b.ema9, price),
      ema21: cleanNum(b.ema21, price),
      ema50: cleanNum(b.ema50, price),
      macdHist: cleanNum(b.macdHist, 0),
      atrPct: Math.max(0.05, Math.min(50, cleanNum(b.atrPct, 1.2))),
      bbRegime: cleanStr(b.bbRegime, 24) || 'Normal',
      bbWidthPct: Math.max(0, Math.min(100, cleanNum(b.bbWidthPct, 2))),
      trendDirection: cleanStr(b.trendDirection, 40) || 'Sideways Range',
      trendStructure: cleanStr(b.trendStructure, 32) || 'Consolidation',
      trendStrength: Math.max(0, Math.min(100, cleanNum(b.trendStrength, 50))),
      supports: numList(b.supports, 4),
      resistances: numList(b.resistances, 4),
      patterns: strList(b.patterns, 5),
      recentCandles,
      focusNote: cleanStr(b.focusNote, 200) || undefined,
    },
  };
}

function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function generateAiChartAnalysis(
  req: ChartAnalysisRequest
): Promise<ChartAnalysisResponse> {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error('AI_NOT_CONFIGURED');

  const ai = createGeminiClient(apiKey);
  const ccy = req.currency === 'KES' ? 'KSh ' : '$';
  const last12 = req.recentCandles
    .slice(-12)
    .map((c, idx) => `#${idx + 1}:O=${c.o},H=${c.h},L=${c.l},C=${c.c}`)
    .join(' | ');

  const prompt = [
    'You are an institutional technical research analyst producing a structured chart analysis note for research & demo execution purposes (never guarantee profits).',
    'Ground EVERY price level strictly near the provided live price, S/R zones, ATR%, and candles. Do NOT fabricate external news.',
    '',
    `Symbol: ${req.symbol} (${req.name}) | Market: ${req.market} | Timeframe: ${req.timeframe} | Currency: ${req.currency}`,
    `Live Price: ${ccy}${req.price} | 24h Change: ${req.change24hPct.toFixed(2)}% | 24h Range: ${ccy}${req.low24h} - ${ccy}${req.high24h}`,
    `Trend: ${req.trendDirection} (${req.trendStructure}) | Strength: ${req.trendStrength}/100`,
    `EMAs: EMA9=${req.ema9}, EMA21=${req.ema21}, EMA50=${req.ema50}`,
    `Momentum & Vol: RSI(14)=${req.rsi.toFixed(1)} | MACD Hist=${req.macdHist.toFixed(5)} | ATR%=${req.atrPct.toFixed(2)}% | BB=${req.bbRegime} (width ${req.bbWidthPct.toFixed(2)}%)`,
    req.supports.length > 0 ? `Key Supports: ${req.supports.map((s) => `${ccy}${s}`).join(', ')}` : 'Key Supports: none provided',
    req.resistances.length > 0 ? `Key Resistances: ${req.resistances.map((r) => `${ccy}${r}`).join(', ')}` : 'Key Resistances: none provided',
    req.patterns.length > 0 ? `Detected Patterns: ${req.patterns.join(', ')}` : 'Detected Patterns: None prominent',
    last12 ? `Last 12 Candles (oldest->newest): ${last12}` : '',
    req.focusNote ? `Trader Focus Question: ${req.focusNote}` : '',
    '',
    'Return numeric entryLow, entryHigh, stopLoss, tp1, tp2 consistent with the chosen bias and realistic ATR multiples around the live price.',
  ]
    .filter(Boolean)
    .join('\n');

  const { text: rawText } = await generateWithBackoff(ai, prompt, {
    type: Type.OBJECT,
    properties: {
      bias: { type: Type.STRING, description: 'One of BULLISH, BEARISH, or NEUTRAL' },
      conviction: { type: Type.NUMBER, description: 'Integer 0 to 100 reflecting signal alignment' },
      regimeLabel: { type: Type.STRING, description: 'Short 2-4 word market regime tag' },
      headline: { type: Type.STRING, description: 'Crisp 1-sentence technical thesis headline' },
      structureSummary: { type: Type.STRING, description: '2-3 sentences analyzing market structure, S/R zones, and candle behavior' },
      momentumRead: { type: Type.STRING, description: '2 sentences on RSI, EMA stack, MACD histogram, and volatility state' },
      keyLevels: {
        type: Type.OBJECT,
        properties: {
          entryLow: { type: Type.NUMBER },
          entryHigh: { type: Type.NUMBER },
          stopLoss: { type: Type.NUMBER },
          tp1: { type: Type.NUMBER },
          tp2: { type: Type.NUMBER },
          invalidationNote: { type: Type.STRING },
        },
        required: ['entryLow', 'entryHigh', 'stopLoss', 'tp1', 'tp2', 'invalidationNote'],
      },
      bullScenario: { type: Type.STRING, description: '1-2 sentences detailing bullish trigger and path' },
      bearScenario: { type: Type.STRING, description: '1-2 sentences detailing bearish trigger and path' },
      actionChecklist: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '3-4 concrete pre-trade confirmation steps',
      },
      riskNotes: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '2-3 objective counter-risks or volatility caveats',
      },
    },
    required: [
      'bias',
      'conviction',
      'regimeLabel',
      'headline',
      'structureSummary',
      'momentumRead',
      'keyLevels',
      'bullScenario',
      'bearScenario',
      'actionChecklist',
      'riskNotes',
    ],
  });

  const parsed = JSON.parse(rawText) as Partial<ChartAnalysisResponse>;
  const rawBias = String(parsed.bias ?? '').toUpperCase();
  const bias: ChartAnalysisResponse['bias'] =
    rawBias === 'BULLISH' || rawBias === 'BEARISH' ? rawBias : 'NEUTRAL';

  const atrDist = req.price * (req.atrPct / 100);
  const clampNearPrice = (val: unknown, fallback: number): number => {
    const n = cleanNum(val, fallback);
    if (n <= 0 || n > req.price * 2.5 || n < req.price * 0.25) return fallback;
    return n;
  };

  const kl = parsed.keyLevels;
  const fallbackEntryLow = bias === 'BEARISH' ? req.price * 0.999 : req.price - atrDist * 0.35;
  const fallbackEntryHigh = bias === 'BEARISH' ? req.price + atrDist * 0.35 : req.price * 1.001;
  const fallbackSl = bias === 'BEARISH' ? req.price + atrDist * 1.5 : req.price - atrDist * 1.5;
  const fallbackTp1 = bias === 'BEARISH' ? req.price - atrDist * 1.8 : req.price + atrDist * 1.8;
  const fallbackTp2 = bias === 'BEARISH' ? req.price - atrDist * 3.2 : req.price + atrDist * 3.2;

  return {
    bias,
    conviction: Math.round(Math.max(15, Math.min(96, cleanNum(parsed.conviction, 62)))),
    regimeLabel: cleanStr(parsed.regimeLabel, 48) || req.trendDirection,
    headline: cleanStr(parsed.headline, 190) || `${req.symbol} ${req.timeframe} technical structure brief`,
    structureSummary:
      cleanStr(parsed.structureSummary, 600) ||
      `Price is trading at ${ccy}${req.price} within a ${req.trendDirection.toLowerCase()} regime.`,
    momentumRead:
      cleanStr(parsed.momentumRead, 420) ||
      `RSI(14) at ${req.rsi.toFixed(1)} with ${req.bbRegime.toLowerCase()} Bollinger volatility (${req.atrPct.toFixed(2)}% ATR).`,
    keyLevels: {
      entryLow: clampNearPrice(kl?.entryLow, fallbackEntryLow),
      entryHigh: clampNearPrice(kl?.entryHigh, fallbackEntryHigh),
      stopLoss: clampNearPrice(kl?.stopLoss, fallbackSl),
      tp1: clampNearPrice(kl?.tp1, fallbackTp1),
      tp2: clampNearPrice(kl?.tp2, fallbackTp2),
      invalidationNote:
        cleanStr(kl?.invalidationNote, 240) ||
        `Structure invalidates on a ${req.timeframe} close beyond ${ccy}${fallbackSl.toFixed(2)}.`,
    },
    bullScenario:
      cleanStr(parsed.bullScenario, 340) ||
      'Sustained hold above near-term support opens continuation toward upper resistance.',
    bearScenario:
      cleanStr(parsed.bearScenario, 340) ||
      'Loss of immediate support invites rotation into the lower liquidity zone.',
    actionChecklist: Array.isArray(parsed.actionChecklist)
      ? parsed.actionChecklist.slice(0, 5).map((x) => cleanStr(x, 180)).filter(Boolean)
      : [],
    riskNotes: Array.isArray(parsed.riskNotes)
      ? parsed.riskNotes.slice(0, 4).map((x) => cleanStr(x, 180)).filter(Boolean)
      : [],
    generatedAt: Date.now(),
  };
}

// ============================================================
// Phase 5: AI Performance Report Review (Coaching Audit)
// ============================================================

export interface PerformanceReviewRequest {
  periodLabel: string;
  totalEquityUsdt: number;
  closedTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsdt: number;
  totalFeesUsdt: number;
  profitFactor: number;
  expectancyUsdt: number;
  avgWinUsdt: number;
  avgLossUsdt: number;
  maxDrawdownPct: number;
  sharpeEstimate: number;
  categoryBreakdown: Array<{ category: string; trades: number; netPnl: number; winRate: number }>;
  topMistakes: Array<{ tag: string; count: number; totalPnl: number }>;
  topStrategies: Array<{ name: string; count: number; winRate: number; netPnl: number }>;
}

export interface PerformanceReviewResponse {
  grade: 'A' | 'B+' | 'B' | 'C+' | 'C' | 'D';
  headline: string;
  executiveSummary: string;
  strengths: string[];
  biggestLeaks: string[];
  actionPlan: string[];
  riskDirective: string;
  generatedAt: number;
}

export function classifyAiError(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  const raw = err instanceof Error ? err.message : String(err ?? 'AI request failed');
  const lower = raw.toLowerCase();
  const statusProp =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;

  if (raw === 'AI_NOT_CONFIGURED') {
    return {
      status: 503,
      code: 'AI_NOT_CONFIGURED',
      message: 'AI research engine is not configured on the server.',
    };
  }
  if (statusProp === 429 || lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      status: 429,
      code: 'AI_QUOTA_EXCEEDED',
      message: 'AI request quota temporarily exceeded. Please wait a moment and retry.',
    };
  }
  if (statusProp === 401 || statusProp === 403 || lower.includes('api key') || lower.includes('permission_denied') || lower.includes('unauthenticated')) {
    return {
      status: 503,
      code: 'AI_AUTH_ERROR',
      message: 'AI service credentials were rejected by the upstream provider.',
    };
  }
  if (statusProp === 404 || lower.includes('not_found') || lower.includes('is not found')) {
    return {
      status: 502,
      code: 'AI_MODEL_UNAVAILABLE',
      message: 'Configured AI analysis model is currently unavailable upstream.',
    };
  }
  if (statusProp === 400 || lower.includes('invalid_argument')) {
    const cleanDetail = raw
      .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted]')
      .replace(/gemini-[a-z0-9.-]+/gi, 'ai-model')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    return {
      status: 502,
      code: 'AI_INVALID_REQUEST',
      message: `AI request schema rejected upstream: ${cleanDetail}`,
    };
  }
  if (err instanceof SyntaxError || lower.includes('unexpected token') || lower.includes('json')) {
    return {
      status: 502,
      code: 'AI_PARSE_ERROR',
      message: 'AI returned a malformed structured response. Please retry.',
    };
  }
  if (raw === 'AI_ATTEMPT_TIMEOUT' || lower.includes('timed out')) {
    return {
      status: 504,
      code: 'AI_TIMEOUT',
      message: 'AI analysis request timed out under upstream load. Please retry in a few seconds.',
    };
  }
  if (statusProp === 503 || lower.includes('503') || lower.includes('overloaded') || lower.includes('unavailable')) {
    return {
      status: 503,
      code: 'AI_SERVICE_BUSY',
      message: 'AI analysis service is temporarily experiencing high demand. Please retry in a few seconds.',
    };
  }
  const safeStatus = Number.isFinite(statusProp) && statusProp >= 400 ? ` (HTTP ${statusProp})` : '';
  return {
    status: 502,
    code: 'AI_UPSTREAM_ERROR',
    message: `Unable to reach the AI analysis engine right now${safeStatus}. Please retry shortly.`,
  };
}

export function validatePerformanceReviewPayload(
  body: unknown
): { ok: true; data: PerformanceReviewRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid JSON request body.' };
  }
  const b = body as Record<string, unknown>;
  if (b.closedTrades === undefined && b.totalEquityUsdt === undefined) {
    return {
      ok: false,
      error: 'Missing required metrics: provide closedTrades or totalEquityUsdt.',
    };
  }
  const catRaw = Array.isArray(b.categoryBreakdown) ? b.categoryBreakdown.slice(0, 8) : [];
  const misRaw = Array.isArray(b.topMistakes) ? b.topMistakes.slice(0, 8) : [];
  const strRaw = Array.isArray(b.topStrategies) ? b.topStrategies.slice(0, 8) : [];

  return {
    ok: true,
    data: {
      periodLabel: cleanStr(b.periodLabel, 32) || 'All Time',
      totalEquityUsdt: Math.max(0, cleanNum(b.totalEquityUsdt, 0)),
      closedTrades: Math.max(0, Math.min(100_000, Math.round(cleanNum(b.closedTrades, 0)))),
      wins: Math.max(0, Math.round(cleanNum(b.wins, 0))),
      losses: Math.max(0, Math.round(cleanNum(b.losses, 0))),
      winRatePct: Math.max(0, Math.min(100, cleanNum(b.winRatePct, 0))),
      netPnlUsdt: cleanNum(b.netPnlUsdt, 0),
      totalFeesUsdt: Math.max(0, cleanNum(b.totalFeesUsdt, 0)),
      profitFactor: Math.max(0, Math.min(99, cleanNum(b.profitFactor, 0))),
      expectancyUsdt: cleanNum(b.expectancyUsdt, 0),
      avgWinUsdt: Math.max(0, cleanNum(b.avgWinUsdt, 0)),
      avgLossUsdt: Math.max(0, cleanNum(b.avgLossUsdt, 0)),
      maxDrawdownPct: Math.max(0, Math.min(100, cleanNum(b.maxDrawdownPct, 0))),
      sharpeEstimate: Math.max(-20, Math.min(20, cleanNum(b.sharpeEstimate, 0))),
      categoryBreakdown: catRaw.map((c) => {
        const o = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
        return {
          category: cleanStr(o.category, 24) || 'OTHER',
          trades: Math.max(0, Math.round(cleanNum(o.trades, 0))),
          netPnl: cleanNum(o.netPnl, 0),
          winRate: Math.max(0, Math.min(100, cleanNum(o.winRate, 0))),
        };
      }),
      topMistakes: misRaw.map((m) => {
        const o = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
        return {
          tag: cleanStr(o.tag, 48) || 'Unspecified',
          count: Math.max(0, Math.round(cleanNum(o.count, 0))),
          totalPnl: cleanNum(o.totalPnl, 0),
        };
      }),
      topStrategies: strRaw.map((s) => {
        const o = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
        return {
          name: cleanStr(o.name, 48) || 'Setup',
          count: Math.max(0, Math.round(cleanNum(o.count, 0))),
          winRate: Math.max(0, Math.min(100, cleanNum(o.winRate, 0))),
          netPnl: cleanNum(o.netPnl, 0),
        };
      }),
    },
  };
}

export async function generateAiPerformanceReview(
  req: PerformanceReviewRequest
): Promise<PerformanceReviewResponse> {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error('AI_NOT_CONFIGURED');

  const ai = createGeminiClient(apiKey);
  const prompt = [
    'You are an institutional trading desk performance coach auditing a trader portfolio report.',
    'Be direct, data-grounded, constructive, and practical. Reference ONLY the supplied numbers.',
    '',
    `Window: ${req.periodLabel} | Account Equity: $${req.totalEquityUsdt.toFixed(2)}`,
    `Closed Trades: ${req.closedTrades} (${req.wins}W / ${req.losses}L) | Win Rate: ${req.winRatePct.toFixed(1)}%`,
    `Net Realized PnL: $${req.netPnlUsdt.toFixed(2)} | Total Fees: $${req.totalFeesUsdt.toFixed(2)}`,
    `Profit Factor: ${req.profitFactor.toFixed(2)} | Expectancy/Trade: $${req.expectancyUsdt.toFixed(2)}`,
    `Avg Win: $${req.avgWinUsdt.toFixed(2)} | Avg Loss: $${req.avgLossUsdt.toFixed(2)} | Max Drawdown: ${req.maxDrawdownPct.toFixed(2)}% | Sharpe Est.: ${req.sharpeEstimate.toFixed(2)}`,
    req.categoryBreakdown.length > 0
      ? `By Market: ${req.categoryBreakdown.map((c) => `${c.category}(${c.trades} trades, ${c.winRate.toFixed(0)}% WR, $${c.netPnl.toFixed(2)})`).join('; ')}`
      : '',
    req.topStrategies.length > 0
      ? `Journal Strategies: ${req.topStrategies.map((s) => `${s.name}(${s.count}, ${s.winRate.toFixed(0)}% WR, $${s.netPnl.toFixed(2)})`).join('; ')}`
      : '',
    req.topMistakes.length > 0
      ? `Repeated Mistakes: ${req.topMistakes.map((m) => `${m.tag} x${m.count} ($${m.totalPnl.toFixed(2)})`).join('; ')}`
      : 'Repeated Mistakes: None logged yet.',
  ]
    .filter(Boolean)
    .join('\n');

  const { text: rawText } = await generateWithBackoff(ai, prompt, {
    type: Type.OBJECT,
    properties: {
      grade: { type: Type.STRING, description: 'One of A, B+, B, C+, C, D' },
      headline: { type: Type.STRING, description: 'Concise 1-sentence verdict on trading execution quality' },
      executiveSummary: { type: Type.STRING, description: '2-3 sentence executive synthesis of edge, payoff ratio, fee drag, and drawdown' },
      strengths: { type: Type.ARRAY, items: { type: Type.STRING }, description: '2-3 verified strengths' },
      biggestLeaks: { type: Type.ARRAY, items: { type: Type.STRING }, description: '2-3 concrete performance or behavioral leaks' },
      actionPlan: { type: Type.ARRAY, items: { type: Type.STRING }, description: '3-4 actionable rules for the next 7 trading sessions' },
      riskDirective: { type: Type.STRING, description: '1-2 sentence sizing & drawdown directive' },
    },
    required: [
      'grade',
      'headline',
      'executiveSummary',
      'strengths',
      'biggestLeaks',
      'actionPlan',
      'riskDirective',
    ],
  });

  const parsed = JSON.parse(rawText) as Partial<PerformanceReviewResponse>;
  const validGrades = new Set(['A', 'B+', 'B', 'C+', 'C', 'D']);
  const grade = (validGrades.has(String(parsed.grade)) ? parsed.grade : 'B') as PerformanceReviewResponse['grade'];

  return {
    grade,
    headline: cleanStr(parsed.headline, 180) || `${req.periodLabel} performance audit complete`,
    executiveSummary:
      cleanStr(parsed.executiveSummary, 600) ||
      `Closed ${req.closedTrades} trades at a ${req.winRatePct.toFixed(1)}% win rate and ${req.profitFactor.toFixed(2)} profit factor.`,
    strengths: Array.isArray(parsed.strengths)
      ? parsed.strengths.slice(0, 4).map((x) => cleanStr(x, 200)).filter(Boolean)
      : [],
    biggestLeaks: Array.isArray(parsed.biggestLeaks)
      ? parsed.biggestLeaks.slice(0, 4).map((x) => cleanStr(x, 200)).filter(Boolean)
      : [],
    actionPlan: Array.isArray(parsed.actionPlan)
      ? parsed.actionPlan.slice(0, 5).map((x) => cleanStr(x, 200)).filter(Boolean)
      : [],
    riskDirective:
      cleanStr(parsed.riskDirective, 280) ||
      'Keep single-trade risk capped at 1%–1.5% of account equity until expectancy stabilizes.',
    generatedAt: Date.now(),
  };
}

// ============================================================
// Integrated Scan + AI Analysis Synthesis (Autopilot & Scanner)
// ============================================================

export interface ScannerBatchCandidateInput {
  id: string;
  symbol: string;
  market: string;
  direction: 'LONG' | 'SHORT';
  score: number;
  grade: string;
  regime: string;
  mtfLabel: string;
  adx1h: number;
  rsi15m: number;
  rsi1h: number;
  macdSlopeUp: boolean;
  volumeRatio15m: number;
  vwapDistancePct: number;
  spreadBps: number;
  bookImbalancePct: number;
  fundingRatePct: number | null;
  price: number;
  stopLoss: number;
  takeProfit2: number;
  riskReward: number;
  stabilizationPct: number;
  passedGates: string[];
  failedGates: string[];
}

export interface ScannerCandidateAiVerdict {
  id: string;
  symbol: string;
  market: string;
  verdict: 'CONFIRMED' | 'CAUTION' | 'CONFLICT';
  thesis: string;
  riskWarning: string;
  executionEdge: string;
}

export interface ScannerBatchAnalysisResponse {
  marketBrief: string;
  verdicts: ScannerCandidateAiVerdict[];
  model: string;
  generatedAt: number;
}

export async function analyzeScannerSignalsBatch(
  candidates: ScannerBatchCandidateInput[],
  envLabel: string
): Promise<ScannerBatchAnalysisResponse> {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('AI_NOT_CONFIGURED');
  }
  if (!candidates || candidates.length === 0) {
    throw new Error('No directional candidates available for integrated analysis.');
  }

  const trimmed = candidates.slice(0, 6);
  const ai = createGeminiClient(apiKey);

  const lines = trimmed.map((c, idx) => {
    const fundPart =
      c.fundingRatePct !== null ? `Funding ${c.fundingRatePct.toFixed(4)}%` : 'Spot (no funding)';
    return [
      `${idx + 1}. id="${c.id}" | ${c.symbol} (${c.market}) ${c.direction} | Score ${c.score}/100 (${c.grade})`,
      `   MTF: ${c.mtfLabel} | Regime: ${c.regime} | ADX(1h): ${c.adx1h.toFixed(1)} | RSI15m/1h: ${c.rsi15m.toFixed(1)}/${c.rsi1h.toFixed(1)}`,
      `   MACD slope: ${c.macdSlopeUp ? 'rising' : 'falling'} | VolRatio: ${c.volumeRatio15m.toFixed(2)}x | VWAP dist: ${c.vwapDistancePct >= 0 ? '+' : ''}${c.vwapDistancePct.toFixed(2)}%`,
      `   Book: spread ${c.spreadBps.toFixed(1)}bps, imb ${c.bookImbalancePct >= 0 ? '+' : ''}${c.bookImbalancePct.toFixed(1)}% | ${fundPart}`,
      `   Levels: Entry ${c.price}, SL ${c.stopLoss}, TP2 ${c.takeProfit2}, R:R ${c.riskReward.toFixed(2)}:1 | Stab ${c.stabilizationPct}%`,
      `   Passed gates: ${c.passedGates.join(', ') || 'none'} | Failed gates: ${c.failedGates.join(', ') || 'none'}`,
    ].join('\n');
  });

  const prompt = [
    'You are the integrated Quantitative + AI Signal Analyst for an automated Binance trading terminal.',
    `Environment: ${envLabel.toUpperCase()}. Reference ONLY the supplied live Binance scan telemetry — never invent external prices or news.`,
    'Analyze the scanned directional setups together as one cross-market snapshot:',
    '- Give a crisp 1-2 sentence marketBrief summarizing overall breadth, momentum alignment, and regime.',
    '- For EACH candidate id listed below, assign verdict:',
    '  * "CONFIRMED": strong MTF/momentum/liquidity alignment with clean R:R and manageable risk.',
    '  * "CAUTION": tradeable setup but extended VWAP, thin volume, RSI nearing edge, or mixed gate needs tighter vigilance.',
    '  * "CONFLICT": contradictory structure (e.g. momentum opposing direction, stretched beyond healthy entry, choppy/unstable regime, or adverse liquidity/funding).',
    '- Provide concise thesis, riskWarning, and executionEdge (1 sentence each, metric-grounded).',
    '',
    ...lines,
  ].join('\n');

  const { text: rawText, modelUsed } = await generateWithBackoff(ai, prompt, {
    type: Type.OBJECT,
    properties: {
      marketBrief: {
        type: Type.STRING,
        description: '1-2 sentence synthesis of the current cross-pair scanned market regime and directional edge.',
      },
      verdicts: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING, description: 'Exact candidate id from input' },
            verdict: {
              type: Type.STRING,
              description: 'Must be exactly one of CONFIRMED, CAUTION, or CONFLICT',
            },
            thesis: {
              type: Type.STRING,
              description: 'Concise 1-sentence technical thesis grounded in the metrics.',
            },
            riskWarning: {
              type: Type.STRING,
              description: 'Concise 1-sentence invalidation or key risk factor.',
            },
            executionEdge: {
              type: Type.STRING,
              description: 'Concise 1-sentence execution guidance (timing, slippage, or scaling).',
            },
          },
          required: ['id', 'verdict', 'thesis', 'riskWarning', 'executionEdge'],
        },
      },
    },
    required: ['marketBrief', 'verdicts'],
  });

  const parsed = JSON.parse(rawText) as {
    marketBrief?: unknown;
    verdicts?: Array<Record<string, unknown>>;
  };

  const validVerdicts = new Set(['CONFIRMED', 'CAUTION', 'CONFLICT']);
  const candidateMap = new Map(trimmed.map((c) => [c.id, c]));
  const rawList = Array.isArray(parsed.verdicts) ? parsed.verdicts : [];

  const verdicts: ScannerCandidateAiVerdict[] = [];
  for (const row of rawList) {
    const id = cleanStr(row?.id, 80);
    const match = candidateMap.get(id);
    if (!match) continue;
    const rawV = cleanStr(row?.verdict, 16).toUpperCase();
    const verdict = (validVerdicts.has(rawV) ? rawV : 'CAUTION') as ScannerCandidateAiVerdict['verdict'];
    verdicts.push({
      id: match.id,
      symbol: match.symbol,
      market: match.market,
      verdict,
      thesis:
        cleanStr(row?.thesis, 240) ||
        `${match.direction} bias across ${match.mtfLabel} with ADX ${match.adx1h.toFixed(1)} and R:R ${match.riskReward.toFixed(2)}:1.`,
      riskWarning:
        cleanStr(row?.riskWarning, 200) ||
        `Invalidates if price breaches stop at ${match.stopLoss}.`,
      executionEdge:
        cleanStr(row?.executionEdge, 200) ||
        `Respect spread (${match.spreadBps.toFixed(1)}bps) and trailing TP1/TP2 brackets.`,
    });
  }

  return {
    marketBrief:
      cleanStr(parsed.marketBrief, 420) ||
      `Evaluated ${trimmed.length} top directional setups across Binance Spot and Futures.`,
    verdicts,
    model: modelUsed,
    generatedAt: Date.now(),
  };
}

// ============================================================
// Single-Pair Deep Indicator & Loss-Minimization AI Analysis
// ============================================================

export interface SinglePairAnalysisInput {
  id: string;
  symbol: string;
  market: string;
  direction: 'LONG' | 'SHORT';
  score: number;
  grade: string;
  regime: string;
  mtfLabel: string;
  price: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  riskReward: number;
  stabilizationPct: number;
  // Automatic institutional indicator dossier
  ema200DistPct: number;
  adx1h: number;
  plusDi: number;
  minusDi: number;
  rsi15m: number;
  rsi1h: number;
  stochRsiK: number;
  stochRsiD: number;
  macdHist: number;
  macdSlopeUp: boolean;
  bbWidthPct: number;
  bbPositionPct: number;
  bbSqueeze: boolean;
  volumeRatio15m: number;
  obvSlopePct: number;
  vwapDistancePct: number;
  vwapZScore: number;
  atrPct15m: number;
  distToSupportPct: number;
  distToResistancePct: number;
  srHeadroomRatio: number;
  spreadBps: number;
  bookImbalancePct: number;
  fundingRatePct: number | null;
  passedGates: string[];
  failedGates: string[];
  // Loss-Minimization Shield context
  lossMinPassed: boolean;
  lossMinRiskScore: number;
  lossMinScaleFactor: number;
  lossMinWarnings: string[];
}

export interface SinglePairAnalysisResult {
  id: string;
  symbol: string;
  market: string;
  verdict: 'CONFIRMED' | 'CAUTION' | 'CONFLICT';
  thesis: string;
  indicatorConfluence: string;
  lossPreventionNote: string;
  riskWarning: string;
  executionEdge: string;
  recommendedSizePct: number;
  model: string;
  generatedAt: number;
}

export async function analyzeSinglePairSignal(
  c: SinglePairAnalysisInput,
  envLabel: string
): Promise<SinglePairAnalysisResult> {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('AI_NOT_CONFIGURED');
  }

  const ai = createGeminiClient(apiKey);
  const fundPart =
    c.fundingRatePct !== null ? `${c.fundingRatePct.toFixed(4)}%` : 'Spot (no funding)';

  const prompt = [
    'You are an institutional risk-first quantitative analyst evaluating ONE SINGLE live Binance trading pair in isolation.',
    `Environment: ${envLabel.toUpperCase()}. Ground every statement strictly in the live indicator metrics below — never invent news or external prices.`,
    'Your primary objective is capital preservation and loss minimization: catch exhausted chases, low-headroom traps against support/resistance, thin books, or conflicting indicators.',
    '',
    `PAIR UNDER REVIEW: ${c.symbol} (${c.market}) | Bias: ${c.direction} | Score: ${c.score}/100 (${c.grade}) | Regime: ${c.regime}`,
    `Price: ${c.price} | SL: ${c.stopLoss} | TP1: ${c.takeProfit1} | TP2: ${c.takeProfit2} | R:R ${c.riskReward.toFixed(2)}:1 | Stab: ${c.stabilizationPct}%`,
    `MTF Trend Stack: ${c.mtfLabel} | EMA200 Distance: ${c.ema200DistPct >= 0 ? '+' : ''}${c.ema200DistPct.toFixed(2)}%`,
    `Trend Strength: ADX(1h) ${c.adx1h.toFixed(1)} | +DI ${c.plusDi.toFixed(1)} / -DI ${c.minusDi.toFixed(1)}`,
    `Momentum: RSI 15m/1h = ${c.rsi15m.toFixed(1)} / ${c.rsi1h.toFixed(1)} | StochRSI K/D = ${c.stochRsiK.toFixed(1)} / ${c.stochRsiD.toFixed(1)} | MACD Hist ${c.macdHist.toFixed(5)} (${c.macdSlopeUp ? 'rising' : 'falling'})`,
    `Bands & VWAP: BB Width ${c.bbWidthPct.toFixed(2)}% | BB Pos ${c.bbPositionPct.toFixed(1)}%${c.bbSqueeze ? ' (SQUEEZE)' : ''} | VWAP Dist ${c.vwapDistancePct >= 0 ? '+' : ''}${c.vwapDistancePct.toFixed(2)}% (z=${c.vwapZScore.toFixed(2)}) | ATR% ${c.atrPct15m.toFixed(2)}%`,
    `Volume & Orderbook: VolRatio ${c.volumeRatio15m.toFixed(2)}x | OBV Slope ${c.obvSlopePct >= 0 ? '+' : ''}${c.obvSlopePct.toFixed(2)}% | Spread ${c.spreadBps.toFixed(1)}bps | Book Imbalance ${c.bookImbalancePct >= 0 ? '+' : ''}${c.bookImbalancePct.toFixed(1)}% | Funding: ${fundPart}`,
    `Structure S/R Headroom: Support ${c.distToSupportPct.toFixed(2)}% below | Resistance ${c.distToResistancePct.toFixed(2)}% above | Headroom/SL Ratio: ${c.srHeadroomRatio.toFixed(2)}x`,
    `Loss-Min Shield: ${c.lossMinPassed ? 'PASSED' : 'FLAGGED'} (RiskScore ${c.lossMinRiskScore}/100 · Auto-Scale ${Math.round(c.lossMinScaleFactor * 100)}%)${c.lossMinWarnings.length > 0 ? ` | Warnings: ${c.lossMinWarnings.join(' ; ')}` : ''}`,
    `Passed Gates: ${c.passedGates.join(', ') || 'none'}`,
    `Failed Gates: ${c.failedGates.join(', ') || 'none'}`,
    '',
    'Assign verdict:',
    '- "CONFIRMED": clean multi-indicator confluence, healthy VWAP/StochRSI entry location, adequate S/R headroom, tight spread -> recommendedSizePct 80-100.',
    '- "CAUTION": valid directional bias but partial headwinds (e.g. slight stretch, mixed OBV, moderate S/R proximity, or failed non-critical gate) -> recommendedSizePct 45-70.',
    '- "CONFLICT": dangerous chase (extreme VWAP z/StochRSI), buying right into nearby resistance / shorting onto support, weak liquidity, or opposing momentum -> recommendedSizePct 0.',
  ].join('\n');

  const { text: rawText, modelUsed } = await generateWithBackoff(ai, prompt, {
    type: Type.OBJECT,
    properties: {
      verdict: { type: Type.STRING, description: 'Exactly CONFIRMED, CAUTION, or CONFLICT' },
      thesis: { type: Type.STRING, description: '1-2 concise sentences summarizing technical setup quality grounded in exact indicator numbers.' },
      indicatorConfluence: { type: Type.STRING, description: '1 concise sentence detailing how EMA/ADX/RSI/StochRSI/MACD/BB/OBV align or diverge.' },
      lossPreventionNote: { type: Type.STRING, description: '1 concise sentence specifically addressing downside protection, avoiding over-extension, and S/R headroom.' },
      riskWarning: { type: Type.STRING, description: '1 concise sentence stating exact structural invalidation level and main trap to watch.' },
      executionEdge: { type: Type.STRING, description: '1 concise sentence on entry timing, scaling, and SL/TP management.' },
      recommendedSizePct: { type: Type.NUMBER, description: 'Integer 0 to 100 indicating safe fraction of base position size (0 for CONFLICT, 45-70 CAUTION, 80-100 CONFIRMED).' },
    },
    required: [
      'verdict',
      'thesis',
      'indicatorConfluence',
      'lossPreventionNote',
      'riskWarning',
      'executionEdge',
      'recommendedSizePct',
    ],
  });

  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const rawV = cleanStr(parsed.verdict, 16).toUpperCase();
  const verdict: SinglePairAnalysisResult['verdict'] =
    rawV === 'CONFIRMED' || rawV === 'CONFLICT' ? rawV : 'CAUTION';

  const defaultSize = verdict === 'CONFIRMED' ? 100 : verdict === 'CAUTION' ? 60 : 0;
  let recSize = Math.round(clampNumber(parsed.recommendedSizePct, 0, 100, defaultSize));
  if (verdict === 'CONFLICT') recSize = 0;
  else if (verdict === 'CAUTION' && recSize > 75) recSize = 65;

  return {
    id: c.id,
    symbol: c.symbol,
    market: c.market,
    verdict,
    thesis:
      cleanStr(parsed.thesis, 300) ||
      `${c.direction} bias across ${c.mtfLabel} with ADX ${c.adx1h.toFixed(1)}, StochRSI ${c.stochRsiK.toFixed(0)}/${c.stochRsiD.toFixed(0)}, and R:R ${c.riskReward.toFixed(2)}:1.`,
    indicatorConfluence:
      cleanStr(parsed.indicatorConfluence, 240) ||
      `EMA200 offset ${c.ema200DistPct.toFixed(2)}%, BB pos ${c.bbPositionPct.toFixed(0)}%, OBV slope ${c.obvSlopePct.toFixed(2)}%.`,
    lossPreventionNote:
      cleanStr(parsed.lossPreventionNote, 240) ||
      `Spread ${c.spreadBps.toFixed(1)}bps with ${c.srHeadroomRatio.toFixed(2)}x S/R headroom; scale ${recSize}% of base size.`,
    riskWarning:
      cleanStr(parsed.riskWarning, 220) ||
      `Setup invalidates beyond SL ${c.stopLoss}.`,
    executionEdge:
      cleanStr(parsed.executionEdge, 220) ||
      `Use ATR SL (${c.stopLoss}) and scale out into TP1 ${c.takeProfit1} / TP2 ${c.takeProfit2}.`,
    recommendedSizePct: recSize,
    model: modelUsed,
    generatedAt: Date.now(),
  };
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}



