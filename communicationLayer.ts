// ============================================================================
// SERVER LAYER — Live AI Triage, AI Help Desk & Dual-Bot Telegram Engine
// 1. AI-Only Help Desk (Gemini 4 Hydrogen) — instant workspace assistance
// 2. Client <-> Admin Support Triage — resolves routine issues or escalates
//    severe/unresolved matters to a human Admin
// 3. Telegram Bot 1 (Trade Alerts) — Entries, Missed Best Opportunities,
//    Wins/Profits, Losses & Capital Protection actions across Channels & Groups
// 4. Telegram Bot 2 (AI Assistant) — Interactive Q&A & live telemetry inside
//    registered Telegram Channels & Groups (safe polling + optional webhook)
// ============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const MODEL_ID = 'gemini-4-hydrogen';
const FALLBACK_MODEL_ID = 'gemini-3.5-flash-lite';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const TELEGRAM_CONFIG_FILE = path.join(DATA_DIR, 'telegram-config.json');

const CHAT_ID_RE = /^(-?\d{5,20}|@[a-zA-Z0-9_]{4,32})$/;
const BOT_TOKEN_RE = /^\d{6,14}:[A-Za-z0-9_-]{20,64}$/;

const commRateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkCommAiRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = commRateBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    commRateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= 24) return false;
  bucket.count += 1;
  return true;
}

function getGeminiApiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY?.trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY' || raw.length < 12) return null;
  return raw;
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

function cleanText(val: unknown, maxLen = 400): string {
  if (typeof val !== 'string') return '';
  return val.replace(/\u0000/g, '').trim().slice(0, maxLen);
}

function formatEatTimestamp(ms = Date.now()): string {
  const d = new Date(ms + 3 * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} EAT`;
}

// ============================================================================
// Sealed In-Memory Vault for Bot 1 & Bot 2 Tokens (AES-256-GCM)
// ============================================================================

interface SealedBotSecret {
  iv: Buffer;
  authTag: Buffer;
  ciphertext: Buffer;
  mask: string;
  source: 'env' | 'runtime-sealed';
  sealedAt: number;
}

const TELEGRAM_MASTER_KEY_FILE = path.join(DATA_DIR, '.tg-master.key');
const EPHEMERAL_TELEGRAM_KEY = crypto.randomBytes(32);
let cachedBotKeyDigest: string | null = null;
let cachedBotKey: Buffer | null = null;

function getTelegramWrappingKey(): Buffer {
  const master = process.env.SECRETS_ENCRYPTION_KEY?.trim();
  if (master) {
    const digest = crypto.createHash('sha256').update(master).digest('hex');
    if (cachedBotKey && cachedBotKeyDigest === digest) return cachedBotKey;
    if (cachedBotKey) cachedBotKey.fill(0);
    cachedBotKey = crypto.scryptSync(master, 'trading-ultimate-pro:telegram:v1', 32);
    cachedBotKeyDigest = digest;
    return cachedBotKey;
  }

  if (cachedBotKey && cachedBotKeyDigest === 'disk-master') return cachedBotKey;

  try {
    if (fs.existsSync(TELEGRAM_MASTER_KEY_FILE)) {
      const hex = fs.readFileSync(TELEGRAM_MASTER_KEY_FILE, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        cachedBotKey = Buffer.from(hex, 'hex');
        cachedBotKeyDigest = 'disk-master';
        return cachedBotKey;
      }
    }
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const freshKey = crypto.randomBytes(32);
    const tmp = `${TELEGRAM_MASTER_KEY_FILE}.tmp`;
    fs.writeFileSync(tmp, freshKey.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, TELEGRAM_MASTER_KEY_FILE);
    cachedBotKey = freshKey;
    cachedBotKeyDigest = 'disk-master';
    return cachedBotKey;
  } catch {
    return EPHEMERAL_TELEGRAM_KEY;
  }
}

interface SealedBotEnvelopeJson {
  iv: string;
  authTag: string;
  ciphertext: string;
  mask: string;
  sealedAt: number;
}

const sealedBots: Record<'bot1' | 'bot2', SealedBotSecret | null> = {
  bot1: null,
  bot2: null,
};

function clearBotSecret(slot: 'bot1' | 'bot2'): void {
  const existing = sealedBots[slot];
  if (!existing) return;
  existing.iv.fill(0);
  existing.authTag.fill(0);
  existing.ciphertext.fill(0);
  sealedBots[slot] = null;
}

function exportSealedBotEnvelope(slot: 'bot1' | 'bot2'): SealedBotEnvelopeJson | null {
  const entry = sealedBots[slot];
  if (!entry || entry.source !== 'runtime-sealed') return null;
  return {
    iv: entry.iv.toString('hex'),
    authTag: entry.authTag.toString('hex'),
    ciphertext: entry.ciphertext.toString('hex'),
    mask: entry.mask,
    sealedAt: entry.sealedAt,
  };
}

function importSealedBotEnvelope(slot: 'bot1' | 'bot2', envJson: SealedBotEnvelopeJson | null | undefined): void {
  if (!envJson || sealedBots[slot]) return;
  if (
    typeof envJson.iv !== 'string' ||
    typeof envJson.authTag !== 'string' ||
    typeof envJson.ciphertext !== 'string'
  ) {
    return;
  }
  try {
    const iv = Buffer.from(envJson.iv, 'hex');
    const authTag = Buffer.from(envJson.authTag, 'hex');
    const ciphertext = Buffer.from(envJson.ciphertext, 'hex');
    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) return;

    const key = getTelegramWrappingKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAuthTag(authTag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const token = plain.toString('utf8');
    plain.fill(0);
    if (!BOT_TOKEN_RE.test(token)) return;
    sealedBots[slot] = {
      iv,
      authTag,
      ciphertext,
      mask: typeof envJson.mask === 'string' && envJson.mask ? envJson.mask : `••••${token.slice(-4)}`,
      source: 'runtime-sealed',
      sealedAt: typeof envJson.sealedAt === 'number' ? envJson.sealedAt : Date.now(),
    };
  } catch {
    // Ignore stale envelope if encryption key rotated
  }
}

function sealBotToken(
  slot: 'bot1' | 'bot2',
  rawToken: string,
  source: 'env' | 'runtime-sealed'
): { ok: true; mask: string } | { ok: false; error: string } {
  const clean = rawToken.trim();
  if (!BOT_TOKEN_RE.test(clean)) {
    return {
      ok: false,
      error: `Invalid Telegram Bot token format for ${slot === 'bot1' ? 'Bot 1 (Trade Alerts)' : 'Bot 2 (Assistant)'}. Expected 123456789:ABC... format.`,
    };
  }
  clearBotSecret(slot);
  const key = getTelegramWrappingKey();
  const plainBuf = Buffer.from(clean, 'utf8');
  try {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const mask = `••••${clean.slice(-4)}`;
    sealedBots[slot] = {
      iv,
      authTag,
      ciphertext,
      mask,
      source,
      sealedAt: Date.now(),
    };
    return { ok: true, mask };
  } finally {
    plainBuf.fill(0);
  }
}

function initBotTokensFromEnv(): void {
  const env1 = process.env.TELEGRAM_TRADE_BOT_TOKEN?.trim();
  if (env1 && !sealedBots.bot1 && BOT_TOKEN_RE.test(env1)) {
    sealBotToken('bot1', env1, 'env');
  }
  const env2 = process.env.TELEGRAM_ASSISTANT_BOT_TOKEN?.trim();
  if (env2 && !sealedBots.bot2 && BOT_TOKEN_RE.test(env2)) {
    sealBotToken('bot2', env2, 'env');
  }
}

function withDecryptedBotToken<T>(
  slot: 'bot1' | 'bot2',
  fn: (token: string) => Promise<T>
): Promise<T> {
  initBotTokensFromEnv();
  const sealed = sealedBots[slot];
  if (!sealed) {
    return Promise.reject(
      new Error(
        slot === 'bot1'
          ? 'Telegram Bot 1 (Trade Notifier) token is not configured.'
          : 'Telegram Bot 2 (AI Assistant) token is not configured.'
      )
    );
  }
  const key = getTelegramWrappingKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, sealed.iv, { authTagLength: 16 });
  decipher.setAuthTag(sealed.authTag);
  const buf = Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]);
  const token = buf.toString('utf8');
  buf.fill(0);
  return fn(token);
}

// ============================================================================
// Persistent Telegram Channels, Groups & Delivery State
// ============================================================================

export type TelegramChatType = 'CHANNEL' | 'GROUP';

export interface TelegramTarget {
  id: string;
  chatId: string;
  label: string;
  type: TelegramChatType;
  bot1Enabled: boolean;
  bot2Enabled: boolean;
  notifyEntries: boolean;
  notifyMissedOpportunities: boolean;
  notifyWinsProfits: boolean;
  notifyLossesProtections: boolean;
  addedAt: number;
}

export interface TelegramDeliveryLog {
  id: string;
  timestamp: number;
  bot: 'BOT1_TRADE' | 'BOT2_ASSISTANT';
  eventType:
    | 'ENTRY'
    | 'OPPORTUNITY_MISSED'
    | 'WIN_PROFIT'
    | 'LOSS_REALIZED'
    | 'PROTECTION_ACTION'
    | 'ASSISTANT_REPLY'
    | 'TEST_BROADCAST';
  title: string;
  summary: string;
  targetsAttempted: number;
  targetsDelivered: number;
  errors: string[];
}

export interface TelegramDiscoveredChat {
  chatId: string;
  title: string;
  type: TelegramChatType | 'PRIVATE';
  username?: string;
  seenByBot1: boolean;
  seenByBot2: boolean;
  migratedFrom?: string;
  lastSeenAt: number;
}

export interface PersistedTelegramConfig {
  bot1Enabled: boolean;
  bot2Enabled: boolean;
  bot2PollingEnabled: boolean;
  respondToAllChannelPosts: boolean;
  respondToAllGroupMessages: boolean;
  bot1Username: string | null;
  bot2Username: string | null;
  bot2UpdateOffset: number;
  targets: TelegramTarget[];
  discoveredChats?: TelegramDiscoveredChat[];
  logs: TelegramDeliveryLog[];
  sealedBots?: {
    bot1?: SealedBotEnvelopeJson | null;
    bot2?: SealedBotEnvelopeJson | null;
  };
}

const telegramConfig: PersistedTelegramConfig = {
  bot1Enabled: true,
  bot2Enabled: true,
  bot2PollingEnabled: true,
  respondToAllChannelPosts: false,
  respondToAllGroupMessages: false,
  bot1Username: null,
  bot2Username: null,
  bot2UpdateOffset: 0,
  targets: [],
  discoveredChats: [],
  logs: [],
};

function normalizeTelegramChatId(raw: string): string {
  const clean = raw.trim();
  // Common copy-paste bug: Telegram supergroup/channel ID copied from web URL without leading "-" (e.g. 1006040143884 -> -1006040143884)
  if (/^100\d{9,14}$/.test(clean)) {
    return `-${clean}`;
  }
  return clean;
}

let configLoaded = false;
const missedOpportunityDedup = new Map<string, number>();
let bot2PollTimer: NodeJS.Timeout | null = null;
let bot2PollInFlight = false;
let lastBot2PollAt: number | null = null;
let lastBot2PollOk = true;
let liveContextProvider: (() => string) | null = null;
let asyncContextProvider: ((symbolQuery?: string) => Promise<string>) | null = null;
let bot2CommandHandler: ((command: string, arg?: string) => Promise<string | null>) | null = null;

interface Bot2ChatTurn {
  role: 'user' | 'assistant';
  name: string;
  text: string;
  at: number;
}
const bot2ChatHistory = new Map<string, Bot2ChatTurn[]>();
const BOT2_HISTORY_TTL_MS = 6 * 60 * 60_000;

function recordBot2Turn(chatId: string | undefined, role: 'user' | 'assistant', name: string, text: string): void {
  if (!chatId) return;
  const now = Date.now();
  const prev = (bot2ChatHistory.get(chatId) ?? []).filter((t) => now - t.at < BOT2_HISTORY_TTL_MS);
  prev.push({ role, name: cleanText(name, 36), text: cleanText(text, 420), at: now });
  bot2ChatHistory.set(chatId, prev.slice(-10));
}

function getBot2HistoryLines(chatId: string | undefined): string {
  if (!chatId) return '';
  const now = Date.now();
  const turns = (bot2ChatHistory.get(chatId) ?? []).filter((t) => now - t.at < BOT2_HISTORY_TTL_MS);
  if (turns.length === 0) return '';
  return turns
    .slice(-8)
    .map((t) => `${t.role === 'assistant' ? 'Bot2' : t.name}: ${t.text}`)
    .join('\n');
}

export function registerCommunicationContextProvider(fn: () => string): void {
  liveContextProvider = fn;
}

export function registerAsyncCommunicationContextProvider(fn: (symbolQuery?: string) => Promise<string>): void {
  asyncContextProvider = fn;
}

export function registerCommunicationCommandHandler(
  fn: (command: string, arg?: string) => Promise<string | null>
): void {
  bot2CommandHandler = fn;
}

function getLivePlatformContextSummary(): string {
  if (!liveContextProvider) {
    return 'Platform status: live market feeds & Binance sync engine active.';
  }
  try {
    return liveContextProvider();
  } catch {
    return 'Platform status: active.';
  }
}

async function getLivePlatformContextSummaryAsync(symbolQuery?: string): Promise<string> {
  if (!asyncContextProvider) {
    return getLivePlatformContextSummary();
  }
  try {
    const rich = await Promise.race([
      asyncContextProvider(symbolQuery),
      new Promise<string>((resolve) => setTimeout(() => resolve(getLivePlatformContextSummary()), 6500)),
    ]);
    return rich || getLivePlatformContextSummary();
  } catch {
    return getLivePlatformContextSummary();
  }
}

function seedTargetsFromEnvIfEmpty(): void {
  if (telegramConfig.targets.length > 0) return;
  const raw = process.env.TELEGRAM_CHANNELS?.trim();
  if (!raw) return;
  const items = raw
    .split(',')
    .map((s) => normalizeTelegramChatId(s))
    .filter((s) => CHAT_ID_RE.test(s))
    .slice(0, 12);
  items.forEach((chatId, idx) => {
    const isChannel = chatId.startsWith('@') || chatId.startsWith('-100');
    telegramConfig.targets.push({
      id: `tg-${idx + 1}-${crypto.randomBytes(2).toString('hex')}`,
      chatId,
      label: isChannel ? `Channel ${idx + 1}` : `Group ${idx + 1}`,
      type: isChannel ? 'CHANNEL' : 'GROUP',
      bot1Enabled: true,
      bot2Enabled: true,
      notifyEntries: true,
      notifyMissedOpportunities: true,
      notifyWinsProfits: true,
      notifyLossesProtections: true,
      addedAt: Date.now(),
    });
  });
}

function ensureConfigLoaded(): void {
  if (configLoaded) return;
  configLoaded = true;
  initBotTokensFromEnv();
  try {
    if (fs.existsSync(TELEGRAM_CONFIG_FILE)) {
      const raw = JSON.parse(fs.readFileSync(TELEGRAM_CONFIG_FILE, 'utf8')) as Partial<PersistedTelegramConfig>;
      if (typeof raw.bot1Enabled === 'boolean') telegramConfig.bot1Enabled = raw.bot1Enabled;
      if (typeof raw.bot2Enabled === 'boolean') telegramConfig.bot2Enabled = raw.bot2Enabled;
      if (typeof raw.bot2PollingEnabled === 'boolean') telegramConfig.bot2PollingEnabled = raw.bot2PollingEnabled;
      if (typeof raw.respondToAllChannelPosts === 'boolean') {
        telegramConfig.respondToAllChannelPosts = raw.respondToAllChannelPosts;
      }
      if (typeof raw.respondToAllGroupMessages === 'boolean') {
        telegramConfig.respondToAllGroupMessages = raw.respondToAllGroupMessages;
      }
      if (typeof raw.bot1Username === 'string') telegramConfig.bot1Username = raw.bot1Username;
      if (typeof raw.bot2Username === 'string') telegramConfig.bot2Username = raw.bot2Username;
      if (typeof raw.bot2UpdateOffset === 'number' && Number.isFinite(raw.bot2UpdateOffset)) {
        telegramConfig.bot2UpdateOffset = raw.bot2UpdateOffset;
      }
      if (Array.isArray(raw.targets)) {
        telegramConfig.targets = raw.targets
          .filter((t) => t && typeof t.chatId === 'string' && CHAT_ID_RE.test(t.chatId.trim()))
          .slice(0, 25)
          .map((t) => {
            const normId = normalizeTelegramChatId(t.chatId);
            const rawTrim = t.chatId.trim();
            const rawLabel = cleanText(t.label, 48);
            return {
              id: typeof t.id === 'string' ? t.id : `tg-${crypto.randomBytes(3).toString('hex')}`,
              chatId: normId,
              label: rawLabel && rawLabel !== rawTrim ? rawLabel : normId,
              type: t.type === 'GROUP' ? 'GROUP' : 'CHANNEL',
              bot1Enabled: t.bot1Enabled !== false,
              bot2Enabled: t.bot2Enabled !== false,
              notifyEntries: t.notifyEntries !== false,
              notifyMissedOpportunities: t.notifyMissedOpportunities !== false,
              notifyWinsProfits: t.notifyWinsProfits !== false,
              notifyLossesProtections: t.notifyLossesProtections !== false,
              addedAt: typeof t.addedAt === 'number' ? t.addedAt : Date.now(),
            };
          });
      }
      if (Array.isArray(raw.discoveredChats)) {
        telegramConfig.discoveredChats = raw.discoveredChats.slice(0, 25);
      }
      if (Array.isArray(raw.logs)) {
        telegramConfig.logs = raw.logs.slice(0, 60);
      }
      if (raw.sealedBots && typeof raw.sealedBots === 'object') {
        importSealedBotEnvelope('bot1', raw.sealedBots.bot1);
        importSealedBotEnvelope('bot2', raw.sealedBots.bot2);
      }
    }
  } catch {
    // ignore malformed disk config
  }
  seedTargetsFromEnvIfEmpty();
}

function saveConfigToDisk(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const safePayload: PersistedTelegramConfig = {
      ...telegramConfig,
      logs: telegramConfig.logs.slice(0, 60),
      sealedBots: {
        bot1: exportSealedBotEnvelope('bot1'),
        bot2: exportSealedBotEnvelope('bot2'),
      },
    };
    const tmp = `${TELEGRAM_CONFIG_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(safePayload, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, TELEGRAM_CONFIG_FILE);
  } catch {
    // non-fatal if read-only fs
  }
}

function pushTelegramLog(entry: Omit<TelegramDeliveryLog, 'id' | 'timestamp'>): void {
  telegramConfig.logs.unshift({
    id: `tglog-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    timestamp: Date.now(),
    ...entry,
  });
  if (telegramConfig.logs.length > 60) {
    telegramConfig.logs = telegramConfig.logs.slice(0, 60);
  }
  saveConfigToDisk();
}

// ============================================================================
// Telegram Bot HTTP Client (Strictly Locked to https://api.telegram.org)
// ============================================================================

async function callTelegramApi<T = unknown>(
  slot: 'bot1' | 'bot2',
  method: 'getMe' | 'sendMessage' | 'getUpdates' | 'getChat' | 'getChatMember',
  body?: Record<string, unknown>
): Promise<{ ok: true; result: T } | { ok: false; error: string }> {
  try {
    return await withDecryptedBotToken(slot, async (token) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      try {
        const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: body ? JSON.stringify(body) : '{}',
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          result?: T;
          description?: string;
        } | null;
        if (!res.ok || !data?.ok || data.result === undefined) {
          const desc = data?.description || `Telegram HTTP ${res.status}`;
          return { ok: false, error: desc.slice(0, 180) };
        }
        return { ok: true, result: data.result };
      } finally {
        clearTimeout(timer);
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Telegram request failed.';
    return { ok: false, error: msg.slice(0, 180) };
  }
}

async function explainTelegramSendError(
  slot: 'bot1' | 'bot2',
  rawChatId: string,
  errMsg: string
): Promise<string> {
  const lower = errMsg.toLowerCase();
  if (!lower.includes('chat not found') && !lower.includes('not a member') && !lower.includes('kicked')) {
    return errMsg;
  }

  const botUsername =
    slot === 'bot1'
      ? telegramConfig.bot1Username
        ? `@${telegramConfig.bot1Username}`
        : 'Bot 1'
      : telegramConfig.bot2Username
        ? `@${telegramConfig.bot2Username}`
        : 'Bot 2';

  if (/^\d+$/.test(rawChatId)) {
    return `${errMsg} — Groups/Channels must have a negative ID (e.g. -100${rawChatId.replace(/^100/, '')}). For private DMs, the user must send /start to ${botUsername} first.`;
  }

  const otherSlot = slot === 'bot1' ? 'bot2' : 'bot1';
  if (sealedBots[otherSlot]) {
    const otherCheck = await callTelegramApi<{ title?: string; type?: string }>(otherSlot, 'getChat', {
      chat_id: rawChatId,
    });
    if (otherCheck.ok) {
      const chatName = otherCheck.result.title || rawChatId;
      return `${botUsername} is NOT a member/admin of "${chatName}" (the other bot IS connected there!). Open Telegram -> "${chatName}" -> Add Members/Admins -> add ${botUsername}.`;
    }
  }

  return `${errMsg} — Ensure ${botUsername} has been added as Member/Admin in this Group or Channel (and click "Detect Added Groups & Channels" to verify the exact negative -100... ID).`;
}

function escapeTelegramHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// ============================================================================
// Gemini AI Engines: Help Desk, Support Triage & Telegram Assistant
// ============================================================================

const PLATFORM_KNOWLEDGE_BRIEF = `
You are an expert product & trading engineering specialist for Trading Ultimate Pro.
Core platform capabilities:
- Exchange Sync: Direct Binance Spot & USDS-M Futures read/trade execution via server-side HMAC-SHA256 + AES-256-GCM Secret Vault (demo, testnet, and protected mainnet environments). Zero fake positions or simulated fills—account activity reflects verified exchange responses.
- 24/7 Autopilot Machine: High-throughput quantitative multi-pair scanner paired with single-pair Gemini AI deep analysis, dynamic ATR SL/TP brackets, and optional Manual Approval Queue (where user confirms TP/SL before live routing).
- Capital Protection: Continuous background sweep that cancels hopeless/diverging/stale open orders and closes unrecoverable Futures positions to safeguard user equity.
- Markets Covered: Binance Crypto Spot & Perpetual Futures, P2P M-Pesa/KES Escrow Desk, US Equities/ETFs, and NSE Kenya tickers (SCOM, EQTY, KCB, EABL).
- Calendar & Academy: East Africa Time (EAT, UTC+3) macro economic calendar, Trading Journal with mistake attribution, and 12-lesson Interactive Academy.
- Security: Split private PII (/users/{uid}/private/info), RBAC permissions, immutable audit logs, and strict zero-PIN/password policy (never ask for or store M-Pesa PINs, Binance passwords, or seed phrases).
- Communication: Live AI support with human Admin escalation, Admin-to-client Notification Channels, AI-only Help desk, and Dual Telegram Bots (Bot 1: Trade Entries/Missed Best Opportunities/Wins/Protections; Bot 2: Telegram AI Assistant in Channels & Groups).
Never guarantee financial profits or give personalized investment promises; focus on clear troubleshooting, feature walkthroughs, risk discipline, and exchange diagnostics.
`.trim();

async function runGeminiTextOrJson(opts: {
  prompt: string;
  responseSchema?: Record<string, unknown>;
}): Promise<{ text: string; modelUsed: string }> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('AI_NOT_CONFIGURED');
  }
  const ai = createGeminiClient(apiKey);
  const attempts = [
    { model: MODEL_ID, useThinking: true, timeoutMs: 18_000 },
    { model: FALLBACK_MODEL_ID, useThinking: false, timeoutMs: 14_000 },
  ];

  let lastErr: unknown;
  for (const attempt of attempts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('AI_TIMEOUT')), attempt.timeoutMs);
    try {
      const config: Record<string, unknown> = {
        abortSignal: controller.signal,
      };
      if (opts.responseSchema) {
        config.responseMimeType = 'application/json';
        config.responseSchema = opts.responseSchema;
      }
      if (attempt.useThinking) {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: opts.prompt,
        config,
      });
      const text = response.text?.trim();
      if (!text) throw new Error('Empty AI response.');
      return { text, modelUsed: attempt.model };
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr ?? new Error('AI temporarily unavailable.');
}

export interface HelpChatResponse {
  reply: string;
  suggestedModule?: string;
  model: string;
  aiPowered: boolean;
}

export async function generateAiHelpReply(input: {
  question: string;
  history?: Array<{ role: string; text: string }>;
  context?: {
    module?: string;
    tradingMode?: string;
    binanceEnv?: string;
  };
}): Promise<HelpChatResponse> {
  const cleanQ = cleanText(input.question, 900);
  if (!cleanQ) {
    return {
      reply: 'Ask any question about Binance sync, 24/7 Autopilot, TP/SL protection, P2P M-Pesa, Telegram bots, or account settings.',
      model: 'rule-fallback',
      aiPowered: false,
    };
  }

  const historyLines = Array.isArray(input.history)
    ? input.history
        .slice(-6)
        .map((h) => `${h.role === 'AI' ? 'Assistant' : 'User'}: ${cleanText(h.text, 300)}`)
        .join('\n')
    : '';

  const liveSnapshot = getLivePlatformContextSummary();
  const prompt = [
    PLATFORM_KNOWLEDGE_BRIEF,
    '',
    'Role: AI-Only Quick Help Assistant (handle directly without escalating to human staff). Answer concisely in 2-5 short sentences or crisp bullets.',
    `User workspace context: module=${cleanText(input.context?.module, 30) || 'overview'}, mode=${cleanText(input.context?.tradingMode, 12) || 'DEMO'}, env=${cleanText(input.context?.binanceEnv, 16) || 'demo'}`,
    `Live Server Context: ${liveSnapshot}`,
    historyLines ? `Recent conversation:\n${historyLines}` : '',
    `User question: ${cleanQ}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const { text, modelUsed } = await runGeminiTextOrJson({ prompt });
    return {
      reply: cleanText(text, 1600),
      model: modelUsed,
      aiPowered: true,
    };
  } catch {
    return {
      reply:
        'AI assistant is temporarily offline, but here is immediate guidance: verify your Binance connection under Binance Sync (Demo vs Testnet/Mainnet), review open SL/TP brackets inside 24/7 Autopilot, or open Support & Channels if an account issue needs a human Admin.',
      model: 'deterministic-fallback',
      aiPowered: false,
    };
  }
}

export type SupportCategory =
  | 'GENERAL'
  | 'BINANCE_SYNC'
  | 'AUTOPILOT'
  | 'P2P_MPESA'
  | 'BILLING'
  | 'SECURITY';

export type SupportSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface SupportTriageResponse {
  reply: string;
  category: SupportCategory;
  severity: SupportSeverity;
  shouldEscalateToHuman: boolean;
  escalationReason: string;
  model: string;
  aiPowered: boolean;
}

const HARD_ESCALATE_RE =
  /\b(human|admin|real person|speak to (someone|agent|support|admin)|escalate|manager|hacked|unauthorized|compromised|stolen|frozen|stuck funds|missing (funds|deposit|balance|money)|liquidation dispute|billing dispute|refund|wrong charge|cannot close)\b/i;

function detectCategoryFallback(text: string): SupportCategory {
  const lower = text.toLowerCase();
  if (/binance|api key|secret|encryption|sync|timestamp|order|position/.test(lower)) return 'BINANCE_SYNC';
  if (/autopilot|bot|scanner|signal|sweep|cancel|tp|sl|telegram/.test(lower)) return 'AUTOPILOT';
  if (/p2p|m-pesa|mpesa|escrow|kes/.test(lower)) return 'P2P_MPESA';
  if (/billing|upgrade|pro|institutional|payment|subscription|invoice/.test(lower)) return 'BILLING';
  if (/security|hack|lock|suspend|password|pin|role|permission/.test(lower)) return 'SECURITY';
  return 'GENERAL';
}

export async function generateSupportTriageReply(input: {
  message: string;
  category?: string;
  history?: Array<{ role: string; text: string }>;
  userDisplayName?: string;
  context?: {
    module?: string;
    tradingMode?: string;
    binanceEnv?: string;
  };
}): Promise<SupportTriageResponse> {
  const cleanMsg = cleanText(input.message, 1200);
  const explicitEscalate = HARD_ESCALATE_RE.test(cleanMsg);
  const fallbackCategory = detectCategoryFallback(cleanMsg);

  const historyLines = Array.isArray(input.history)
    ? input.history
        .slice(-8)
        .map((h) => `${h.role}: ${cleanText(h.text, 350)}`)
        .join('\n')
    : '';

  const liveSnapshot = getLivePlatformContextSummary();
  const prompt = [
    PLATFORM_KNOWLEDGE_BRIEF,
    '',
    'Role: Frontline AI Support Specialist in the Client <-> Admin live communication channel.',
    'Task: Diagnose and resolve the client issue thoroughly if possible. Escalate to a HUMAN ADMIN (shouldEscalateToHuman=true) ONLY when:',
    '  1. The client asks for a human/admin/manager or continues reporting failure after standard troubleshooting,',
    '  2. The issue involves account suspension, permissions/RBAC override, subscription billing approval, P2P escrow dispute, stuck/missing funds, API/account security incident, or live order/liquidation emergency (severity HIGH or CRITICAL).',
    `Client Name: ${cleanText(input.userDisplayName, 60) || 'Trader'}`,
    `Workspace Context: module=${cleanText(input.context?.module, 30) || 'comms'}, mode=${cleanText(input.context?.tradingMode, 12) || 'DEMO'}, env=${cleanText(input.context?.binanceEnv, 16) || 'demo'}`,
    `Live Server Context: ${liveSnapshot}`,
    historyLines ? `Thread history:\n${historyLines}` : '',
    `Latest client message: ${cleanMsg}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const { text, modelUsed } = await runGeminiTextOrJson({
      prompt,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          reply: {
            type: Type.STRING,
            description: 'Helpful, accurate response to the client (2-5 clear sentences).',
          },
          category: {
            type: Type.STRING,
            description: 'One of GENERAL, BINANCE_SYNC, AUTOPILOT, P2P_MPESA, BILLING, SECURITY',
          },
          severity: {
            type: Type.STRING,
            description: 'One of LOW, MEDIUM, HIGH, CRITICAL',
          },
          shouldEscalateToHuman: {
            type: Type.BOOLEAN,
            description: 'True if issue is severe, unresolved, disputes funds/billing, or client requests a human admin.',
          },
          escalationReason: {
            type: Type.STRING,
            description: 'Brief 1-sentence reason for escalation when true, otherwise empty string.',
          },
        },
        required: ['reply', 'category', 'severity', 'shouldEscalateToHuman', 'escalationReason'],
      },
    });

    const parsed = JSON.parse(text) as Partial<SupportTriageResponse>;
    const validCat: SupportCategory =
      parsed.category === 'BINANCE_SYNC' ||
      parsed.category === 'AUTOPILOT' ||
      parsed.category === 'P2P_MPESA' ||
      parsed.category === 'BILLING' ||
      parsed.category === 'SECURITY'
        ? parsed.category
        : fallbackCategory;

    let severity: SupportSeverity =
      parsed.severity === 'LOW' ||
      parsed.severity === 'MEDIUM' ||
      parsed.severity === 'HIGH' ||
      parsed.severity === 'CRITICAL'
        ? parsed.severity
        : 'LOW';

    let shouldEscalate = Boolean(parsed.shouldEscalateToHuman) || explicitEscalate;
    if (severity === 'HIGH' || severity === 'CRITICAL') {
      shouldEscalate = true;
    }
    if (explicitEscalate && (severity === 'LOW' || severity === 'MEDIUM')) {
      severity = 'HIGH';
    }

    const escalationReason = shouldEscalate
      ? cleanText(parsed.escalationReason, 260) ||
        (explicitEscalate
          ? 'Client requested direct human Admin review or reported an urgent account issue.'
          : 'AI triage flagged high-severity operational review for human Admin.')
      : '';

    return {
      reply:
        cleanText(parsed.reply, 1600) ||
        (shouldEscalate
          ? 'This issue requires direct Administrator review. Your conversation has been escalated to a human Admin who can reply directly in this thread.'
          : 'Please review your configuration in the workspace module and let me know if the issue persists.'),
      category: validCat,
      severity,
      shouldEscalateToHuman: shouldEscalate,
      escalationReason,
      model: modelUsed,
      aiPowered: true,
    };
  } catch {
    const shouldEscalate = explicitEscalate || fallbackCategory === 'BILLING' || fallbackCategory === 'SECURITY';
    return {
      reply: shouldEscalate
        ? 'I am routing your ticket directly to a human Administrator because this request requires live account review. An Admin will respond in this thread shortly.'
        : 'AI triage could not reach the model service right now, so here is a quick check: inspect Binance Sync status, check Autopilot Protection logs, or click "Escalate to Human Admin" if urgent.',
      category: fallbackCategory,
      severity: shouldEscalate ? 'HIGH' : 'MEDIUM',
      shouldEscalateToHuman: shouldEscalate,
      escalationReason: shouldEscalate
        ? 'Automatic escalation triggered due to urgent keywords or billing/security category.'
        : '',
      model: 'deterministic-fallback',
      aiPowered: false,
    };
  }
}

const MENTIONED_SYMBOL_RE =
  /\b(BTCUSDT|ETHUSDT|SOLUSDT|BNBUSDT|XRPUSDT|ADAUSDT|DOGEUSDT|AVAXUSDT|LINKUSDT|DOTUSDT|NEARUSDT|ARBUSDT|OPUSDT|APTUSDT|SUIUSDT|BTC|ETH|SOL|BNB|XRP|NVDA|AAPL|MSFT|GOOGL|AMZN|META|TSLA|AMD|COIN|LLY|JPM|AVGO|SPY|QQQ|VOO|IWM|IBIT|SCHD|GLD|SMH)\b/i;

function extractMentionedSymbol(text: string): string | undefined {
  const m = text.match(MENTIONED_SYMBOL_RE);
  return m ? m[1].toUpperCase() : undefined;
}

function formatBot2HelpHtml(): string {
  return [
    '<b>Trading Ultimate Pro — Telegram AI Assistant (Bot 2)</b>',
    'I have live access to your Futures &amp; Stock positions, SL/TP brackets, Spot Buy/Sell zones, Today’s execution timeline, pending approvals, and macro events.',
    '',
    '<b>Live Commands:</b>',
    '• <code>/status</code> — Portfolio balances, Autopilot state &amp; open position counts',
    '• <code>/positions</code> — Live Futures &amp; Stock positions with Entry, Mark, PnL &amp; SL/TP',
    '• <code>/trades</code> — Today’s executed trades, profit closes &amp; protections',
    '• <code>/stocks</code> — Automated US Stocks / ETFs status &amp; open Stock trades',
    '• <code>/signals</code> — Top Futures &amp; Stock signals + scores',
    '• <code>/spot [SYM]</code> — Live Spot Where-to-Buy &amp; Where-to-Sell zones (e.g. <code>/spot BTC</code>)',
    '• <code>/approvals</code> — Orders awaiting operator confirmation',
    '• <code>/missed</code> — Skipped/capped opportunities &amp; why they paused',
    '• <code>/macro</code> — Market sessions &amp; high-impact EAT calendar events',
    '• <code>/health</code> — 24/7 Watchdog &amp; server connection status',
    '',
    '<i>Tip: Reply to any trade alert or ask any trading question in plain English (e.g. "Why did NVDA skip?" or "Where should I buy ETH spot?").</i>',
  ].join('\n');
}

export async function generateTelegramAssistantReply(input: {
  chatId?: string;
  chatLabel: string;
  senderName: string;
  text: string;
  replyToText?: string;
}): Promise<string> {
  const clean = cleanText(input.text, 900);
  const lower = clean.toLowerCase();

  // Record incoming user message in per-chat memory
  recordBot2Turn(input.chatId, 'user', input.senderName, clean);

  // Parse slash commands (strip optional @botname suffix)
  if (clean.startsWith('/')) {
    const parts = clean.split(/\s+/);
    const rawCmd = parts[0].split('@')[0].toLowerCase();
    const arg = parts.slice(1).join(' ').trim();

    if (rawCmd === '/start' || rawCmd === '/help') {
      const helpHtml = formatBot2HelpHtml();
      recordBot2Turn(input.chatId, 'assistant', 'Bot2', 'Sent command menu (/status, /positions, /trades, /stocks, /signals, /spot, /approvals, /missed, /macro, /health)');
      return helpHtml;
    }

    if (bot2CommandHandler) {
      try {
        const customHtml = await bot2CommandHandler(rawCmd, arg || undefined);
        if (customHtml) {
          recordBot2Turn(input.chatId, 'assistant', 'Bot2', customHtml.replace(/<[^>]+>/g, ' ').slice(0, 380));
          return customHtml;
        }
      } catch {
        // fall through to live snapshot or AI
      }
    }
  }

  const symbolQuery = extractMentionedSymbol(`${clean} ${input.replyToText ?? ''}`);
  const liveSnapshot = await getLivePlatformContextSummaryAsync(symbolQuery);

  if (lower.startsWith('/status') || lower.startsWith('/signals')) {
    const fallbackHtml = [
      '<b>Live Telemetry Snapshot</b>',
      `<code>${escapeTelegramHtml(formatEatTimestamp())}</code>`,
      escapeTelegramHtml(liveSnapshot),
    ].join('\n');
    recordBot2Turn(input.chatId, 'assistant', 'Bot2', liveSnapshot.slice(0, 380));
    return fallbackHtml;
  }

  const historyLines = getBot2HistoryLines(input.chatId);
  const prompt = [
    PLATFORM_KNOWLEDGE_BRIEF,
    '',
    'Role: Telegram Group/Channel AI Trading Assistant (Bot 2) with LIVE real-time access to the operator’s trading system.',
    'Rules:',
    '1. Ground every answer in the Live Platform Snapshot below (exact open positions, SL/TP prices, conviction scores, cap settings, Spot Buy/Sell zones, Today’s execution timeline, and macro events).',
    '2. If the user asks about a skipped/missed alert (such as "Same-direction Stock cap" or "Max concurrent positions"), explain simply what the safety cap is, how many positions are currently open, and where to raise it (Autopilot -> Settings -> Max Same Direction / Max Concurrent Pos.).',
    '3. Keep answers clear, direct, and concise (max 1400 chars). Plain text only — no markdown tables, no backticks, no raw # or * formatting.',
    '4. Never fabricate positions, fills, balances, or prices that are not present in the Live Platform Snapshot.',
    `Channel/Group: ${cleanText(input.chatLabel, 48)} | Sender: ${cleanText(input.senderName, 40)}`,
    input.replyToText ? `User is replying to this earlier message/alert: "${cleanText(input.replyToText, 360)}"` : '',
    historyLines ? `Recent chat context:\n${historyLines}` : '',
    `Live Platform Snapshot:\n${liveSnapshot}`,
    `User Message: ${clean}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const { text } = await runGeminiTextOrJson({ prompt });
    const cleanedReply = cleanText(text, 1600);
    recordBot2Turn(input.chatId, 'assistant', 'Bot2', cleanedReply);
    return escapeTelegramHtml(cleanedReply);
  } catch {
    const fallback = `Live Status (${formatEatTimestamp()}):\n${liveSnapshot}\n\nCommands: /status /positions /trades /stocks /signals /spot /missed /macro`;
    recordBot2Turn(input.chatId, 'assistant', 'Bot2', fallback.slice(0, 360));
    return escapeTelegramHtml(fallback.slice(0, 1800));
  }
}

export async function generateGroupChatAiReply(input: {
  groupName: string;
  groupDescription?: string;
  message: string;
  senderName?: string;
  history?: Array<{ role: string; name?: string; text: string }>;
  context?: {
    module?: string;
    tradingMode?: string;
    binanceEnv?: string;
  };
}): Promise<{ reply: string; model: string; aiPowered: boolean }> {
  const cleanMsg = cleanText(input.message, 1000);
  const liveSnapshot = getLivePlatformContextSummary();
  const historyLines = Array.isArray(input.history)
    ? input.history
        .slice(-10)
        .map((h) => `${h.role}${h.name ? ` (${cleanText(h.name, 30)})` : ''}: ${cleanText(h.text, 280)}`)
        .join('\n')
    : '';

  const prompt = [
    PLATFORM_KNOWLEDGE_BRIEF,
    '',
    'Role: AI Co-Moderator & Trading Analyst participating inside a live multi-user Group Chat alongside Clients and Admins.',
    'Style: Clear, concise, neutral, helpful to all members in the group (2-4 sentences). Address the question directly using live context where helpful, and remind users to tag an Admin if an account-specific override or billing decision is needed.',
    `Group: ${cleanText(input.groupName, 80)}${input.groupDescription ? ` — ${cleanText(input.groupDescription, 200)}` : ''}`,
    `Workspace Context: mode=${cleanText(input.context?.tradingMode, 12) || 'DEMO'}, env=${cleanText(input.context?.binanceEnv, 16) || 'demo'}`,
    `Live Server Context: ${liveSnapshot}`,
    historyLines ? `Recent group chat:\n${historyLines}` : '',
    `Latest message from ${cleanText(input.senderName, 40) || 'Member'}: ${cleanMsg}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const { text, modelUsed } = await runGeminiTextOrJson({ prompt });
    return {
      reply: cleanText(text, 1600),
      model: modelUsed,
      aiPowered: true,
    };
  } catch {
    return {
      reply: `Live snapshot: ${liveSnapshot}. For individual Binance sync or risk-cap adjustments, open Autopilot or Support & Channels.`,
      model: 'deterministic-fallback',
      aiPowered: false,
    };
  }
}

// ============================================================================
// Bot 1: Trade Entries, Missed Best Opportunities, Wins/Profits & Protections
// ============================================================================

export type TradeTelegramEvent =
  | {
      type: 'ENTRY';
      symbol: string;
      market: 'SPOT' | 'FUTURES' | 'STOCKS';
      side: string;
      notionalUsdt: number;
      price: number;
      stopLoss?: number;
      takeProfit?: number;
      leverage?: number;
      orderId?: string;
      score?: number;
      source: string;
    }
  | {
      type: 'OPPORTUNITY_MISSED';
      symbol: string;
      market: 'SPOT' | 'FUTURES' | 'STOCKS';
      direction: string;
      score: number;
      price: number;
      stopLoss?: number;
      takeProfit?: number;
      reason: string;
    }
  | {
      type: 'WIN_PROFIT';
      symbol: string;
      market: 'SPOT' | 'FUTURES' | 'STOCKS';
      side: string;
      pnlUsdt: number;
      roePct?: number;
      exitPrice?: number;
      note?: string;
    }
  | {
      type: 'LOSS_REALIZED';
      symbol: string;
      market: 'SPOT' | 'FUTURES' | 'STOCKS';
      side: string;
      pnlUsdt: number;
      roePct?: number;
      exitPrice?: number;
      note?: string;
    }
  | {
      type: 'PROTECTION_ACTION';
      symbol: string;
      market: 'SPOT' | 'FUTURES' | 'STOCKS';
      action: string;
      reason: string;
      amountUsdt?: number;
    };

function formatTradeEventHtml(event: TradeTelegramEvent): { title: string; summary: string; html: string } {
  const ts = escapeTelegramHtml(formatEatTimestamp());
  if (event.type === 'ENTRY') {
    const title = `ENTRY · ${event.side} ${event.symbol} (${event.market})`;
    const summary = `$${event.notionalUsdt.toFixed(2)} @ ${event.price}${event.stopLoss ? ` | SL ${event.stopLoss}` : ''}${event.takeProfit ? ` | TP ${event.takeProfit}` : ''}`;
    const lines = [
      `<b>[BOT 1 · TRADE ENTRY] ${escapeTelegramHtml(event.side)} ${escapeTelegramHtml(event.symbol)}</b> (${escapeTelegramHtml(event.market)})`,
      `• Notional: <b>$${event.notionalUsdt.toFixed(2)}</b>${event.leverage ? ` · ${event.leverage}x` : ''}`,
      `• Entry Price: <code>${event.price}</code>`,
      event.stopLoss || event.takeProfit
        ? `• Brackets: SL <code>${event.stopLoss ?? '—'}</code> | TP <code>${event.takeProfit ?? '—'}</code>`
        : '',
      event.score ? `• Signal Score: <b>${Math.round(event.score)}/100</b>` : '',
      `• Source: ${escapeTelegramHtml(event.source)}${event.orderId ? ` (#${escapeTelegramHtml(event.orderId)})` : ''}`,
      `<i>${ts}</i>`,
    ].filter(Boolean);
    return { title, summary, html: lines.join('\n') };
  }

  if (event.type === 'OPPORTUNITY_MISSED') {
    const title = `BEST OPPORTUNITY MISSED · ${event.direction} ${event.symbol} (${Math.round(event.score)}/100)`;
    const summary = event.reason;
    const lines = [
      `<b>[BOT 1 · OPPORTUNITY MISSED] ${escapeTelegramHtml(event.direction)} ${escapeTelegramHtml(event.symbol)}</b> (${escapeTelegramHtml(event.market)})`,
      `• Conviction: <b>${Math.round(event.score)}/100</b> @ <code>${event.price}</code>`,
      event.stopLoss && event.takeProfit
        ? `• Projected Brackets: SL <code>${event.stopLoss}</code> | TP <code>${event.takeProfit}</code>`
        : '',
      `• Why Missed: ${escapeTelegramHtml(event.reason)}`,
      `<i>${ts}</i>`,
    ].filter(Boolean);
    return { title, summary, html: lines.join('\n') };
  }

  if (event.type === 'WIN_PROFIT') {
    const signPnl = `+$${Math.abs(event.pnlUsdt).toFixed(2)}`;
    const title = `WIN / PROFIT · ${event.symbol} ${signPnl}`;
    const summary = `${event.side} closed in profit${event.roePct !== undefined ? ` (${event.roePct >= 0 ? '+' : ''}${event.roePct.toFixed(2)}% ROE)` : ''}`;
    const lines = [
      `<b>[BOT 1 · WIN / PROFIT SECURED] ${escapeTelegramHtml(event.symbol)}</b> (${escapeTelegramHtml(event.market)})`,
      `• Realized Profit: <b>${signPnl}</b>${event.roePct !== undefined ? ` (${event.roePct >= 0 ? '+' : ''}${event.roePct.toFixed(2)}%)` : ''}`,
      event.exitPrice ? `• Exit Price: <code>${event.exitPrice}</code>` : '',
      event.note ? `• Note: ${escapeTelegramHtml(event.note)}` : '',
      `<i>${ts}</i>`,
    ].filter(Boolean);
    return { title, summary, html: lines.join('\n') };
  }

  if (event.type === 'LOSS_REALIZED') {
    const absLoss = `-$${Math.abs(event.pnlUsdt).toFixed(2)}`;
    const title = `LOSS CUT · ${event.symbol} ${absLoss}`;
    const summary = `${event.side} closed (${event.note || 'Risk protection'})`;
    const lines = [
      `<b>[BOT 1 · LOSS CONTROLLED] ${escapeTelegramHtml(event.symbol)}</b> (${escapeTelegramHtml(event.market)})`,
      `• Realized PnL: <b>${absLoss}</b>${event.roePct !== undefined ? ` (${event.roePct.toFixed(2)}%)` : ''}`,
      event.exitPrice ? `• Exit Price: <code>${event.exitPrice}</code>` : '',
      event.note ? `• Note: ${escapeTelegramHtml(event.note)}` : '',
      `<i>${ts}</i>`,
    ].filter(Boolean);
    return { title, summary, html: lines.join('\n') };
  }

  const title = `PROTECTION · ${event.action} ${event.symbol}`;
  const summary = event.reason;
  const lines = [
    `<b>[BOT 1 · CAPITAL PROTECTION] ${escapeTelegramHtml(event.action)} · ${escapeTelegramHtml(event.symbol)}</b> (${escapeTelegramHtml(event.market)})`,
    event.amountUsdt !== undefined ? `• Value Protected/Closed: <code>$${Math.abs(event.amountUsdt).toFixed(2)}</code>` : '',
    `• Reason: ${escapeTelegramHtml(event.reason)}`,
    `<i>${ts}</i>`,
  ].filter(Boolean);
  return { title, summary, html: lines.join('\n') };
}

export async function emitTradeTelegramEvent(event: TradeTelegramEvent): Promise<{
  sentCount: number;
  attemptedCount: number;
  skippedReason?: string;
}> {
  ensureConfigLoaded();

  if (event.type === 'OPPORTUNITY_MISSED') {
    const dedupKey = `${event.symbol}:${event.direction}:${event.reason.slice(0, 48)}`;
    const lastSent = missedOpportunityDedup.get(dedupKey) ?? 0;
    if (Date.now() - lastSent < 60 * 60_000) {
      return { sentCount: 0, attemptedCount: 0, skippedReason: 'deduplicated' };
    }
    missedOpportunityDedup.set(dedupKey, Date.now());
  }

  const { title, summary, html } = formatTradeEventHtml(event);

  const matchingTargets = telegramConfig.targets.filter((t) => {
    if (!t.bot1Enabled) return false;
    if (event.type === 'ENTRY') return t.notifyEntries;
    if (event.type === 'OPPORTUNITY_MISSED') return t.notifyMissedOpportunities;
    if (event.type === 'WIN_PROFIT') return t.notifyWinsProfits;
    return t.notifyLossesProtections;
  });

  if (!telegramConfig.bot1Enabled || !sealedBots.bot1 || matchingTargets.length === 0) {
    // Still log locally if targets exist or skipped cleanly only when Bot 1 not active
    if (matchingTargets.length > 0) {
      pushTelegramLog({
        bot: 'BOT1_TRADE',
        eventType: event.type,
        title,
        summary,
        targetsAttempted: matchingTargets.length,
        targetsDelivered: 0,
        errors: ['Bot 1 token unset or Bot 1 disabled'],
      });
    }
    return { sentCount: 0, attemptedCount: matchingTargets.length, skippedReason: 'bot1_unconfigured_or_no_targets' };
  }

  let delivered = 0;
  const errors: string[] = [];

  await Promise.all(
    matchingTargets.map(async (target) => {
      const res = await callTelegramApi('bot1', 'sendMessage', {
        chat_id: target.chatId,
        text: html,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
      if (res.ok) {
        delivered += 1;
      } else {
        const detailed = await explainTelegramSendError('bot1', target.chatId, res.error);
        errors.push(`${target.label}: ${detailed}`);
      }
    })
  );

  pushTelegramLog({
    bot: 'BOT1_TRADE',
    eventType: event.type,
    title,
    summary,
    targetsAttempted: matchingTargets.length,
    targetsDelivered: delivered,
    errors: errors.slice(0, 4),
  });

  return { sentCount: delivered, attemptedCount: matchingTargets.length };
}

// ============================================================================
// Bot 2: Telegram Assistant Update Processor (Groups & Channels)
// ============================================================================

interface TelegramIncomingMessage {
  message_id?: number;
  from?: { id?: number; is_bot?: boolean; first_name?: string; username?: string };
  chat?: { id?: number | string; title?: string; type?: string; username?: string };
  reply_to_message?: {
    from?: { is_bot?: boolean; username?: string };
    text?: string;
    caption?: string;
  };
  text?: string;
  caption?: string;
  migrate_to_chat_id?: number | string;
}

interface TelegramUpdateItem {
  update_id: number;
  message?: TelegramIncomingMessage;
  channel_post?: TelegramIncomingMessage;
  my_chat_member?: {
    chat?: { id?: number | string; title?: string; type?: string; username?: string };
  };
}

function recordDiscoveredChat(
  slot: 'bot1' | 'bot2',
  chat?: { id?: number | string; title?: string; type?: string; username?: string },
  migratedToId?: string
): void {
  if (!chat?.id) return;
  const chatId = String(migratedToId || chat.id).trim();
  if (!CHAT_ID_RE.test(chatId)) return;
  const list = telegramConfig.discoveredChats ?? [];
  const existing = list.find((c) => c.chatId === chatId);
  const mappedType: TelegramDiscoveredChat['type'] =
    chat.type === 'channel'
      ? 'CHANNEL'
      : chat.type === 'group' || chat.type === 'supergroup'
        ? 'GROUP'
        : 'PRIVATE';
  const title = cleanText(chat.title || (chat.username ? `@${chat.username}` : chatId), 64) || chatId;

  if (existing) {
    existing.title = title;
    existing.type = mappedType;
    if (chat.username) existing.username = chat.username;
    if (slot === 'bot1') existing.seenByBot1 = true;
    if (slot === 'bot2') existing.seenByBot2 = true;
    existing.lastSeenAt = Date.now();
  } else {
    list.unshift({
      chatId,
      title,
      type: mappedType,
      username: chat.username,
      seenByBot1: slot === 'bot1',
      seenByBot2: slot === 'bot2',
      lastSeenAt: Date.now(),
    });
  }
  telegramConfig.discoveredChats = list.slice(0, 25);
}

function findMatchingBot2Target(chat?: TelegramIncomingMessage['chat']): TelegramTarget | undefined {
  if (!chat) return undefined;
  const idStr = chat.id !== undefined ? String(chat.id) : '';
  const uname = chat.username ? `@${chat.username.toLowerCase()}` : '';
  return telegramConfig.targets.find((t) => {
    if (!t.bot2Enabled) return false;
    const targetLower = t.chatId.toLowerCase();
    return t.chatId === idStr || (uname && targetLower === uname);
  });
}

async function processSingleBot2Update(update: TelegramUpdateItem): Promise<boolean> {
  if (update.my_chat_member?.chat) {
    recordDiscoveredChat('bot2', update.my_chat_member.chat);
  }
  const msg = update.message ?? update.channel_post;
  if (!msg || !msg.chat?.id) return false;
  recordDiscoveredChat(
    'bot2',
    msg.chat,
    msg.migrate_to_chat_id !== undefined ? String(msg.migrate_to_chat_id) : undefined
  );
  if (msg.from?.is_bot) return false;

  const rawText = cleanText(msg.text ?? msg.caption ?? '', 800);
  if (!rawText) return false;

  const isChannelPost = Boolean(update.channel_post);
  const isGroupChat = msg.chat.type === 'group' || msg.chat.type === 'supergroup';
  const isPrivate = msg.chat.type === 'private';
  const matchedTarget = findMatchingBot2Target(msg.chat);
  if (!isPrivate && !matchedTarget) {
    return false;
  }

  const botUname = telegramConfig.bot2Username ? `@${telegramConfig.bot2Username.toLowerCase()}` : '';
  const lower = rawText.toLowerCase();
  const isReplyToBot = Boolean(msg.reply_to_message?.from?.is_bot);
  const explicitlyAddressed =
    lower.startsWith('/') ||
    isReplyToBot ||
    (botUname && lower.includes(botUname)) ||
    lower.includes('?') ||
    /\b(assistant|bot|help|status|signal|signals|position|positions|trade|trades|stock|stocks|spot|futures|btc|eth|sol|bnb|nvda|aapl|tsla|spy|qqq|sl|tp|pnl|loss|profit|buy|sell|zone|macro|news|why|miss|missed|cap|balance|account|health|risk|note|approvals)\b/i.test(
      lower
    );

  if (
    !isPrivate &&
    !explicitlyAddressed &&
    !(isChannelPost && telegramConfig.respondToAllChannelPosts) &&
    !(isGroupChat && telegramConfig.respondToAllGroupMessages)
  ) {
    return false;
  }

  const senderName =
    cleanText(msg.from?.first_name || msg.from?.username || msg.chat.title || 'Member', 48) || 'Member';
  const chatLabel = cleanText(matchedTarget?.label || msg.chat.title || String(msg.chat.id), 48);
  const replyToText = cleanText(msg.reply_to_message?.text ?? msg.reply_to_message?.caption ?? '', 400) || undefined;

  const replyHtml = await generateTelegramAssistantReply({
    chatId: String(msg.chat.id),
    chatLabel,
    senderName,
    text: rawText,
    replyToText,
  });

  const sendRes = await callTelegramApi('bot2', 'sendMessage', {
    chat_id: msg.chat.id,
    text: replyHtml,
    parse_mode: 'HTML',
    reply_to_message_id: msg.message_id,
    disable_web_page_preview: true,
  });

  pushTelegramLog({
    bot: 'BOT2_ASSISTANT',
    eventType: 'ASSISTANT_REPLY',
    title: `Assistant reply in ${chatLabel}`,
    summary: `Replied to "${rawText.slice(0, 70)}"`,
    targetsAttempted: 1,
    targetsDelivered: sendRes.ok ? 1 : 0,
    errors: sendRes.ok ? [] : [sendRes.error],
  });

  return sendRes.ok;
}

export async function pollTelegramAssistantUpdates(): Promise<{
  ok: boolean;
  updatesProcessed: number;
  repliesSent: number;
  error?: string;
}> {
  ensureConfigLoaded();
  if (!telegramConfig.bot2Enabled || !sealedBots.bot2) {
    return { ok: false, updatesProcessed: 0, repliesSent: 0, error: 'Bot 2 is disabled or token is not configured.' };
  }
  if (bot2PollInFlight) {
    return { ok: true, updatesProcessed: 0, repliesSent: 0 };
  }
  bot2PollInFlight = true;
  try {
    const res = await callTelegramApi<TelegramUpdateItem[]>('bot2', 'getUpdates', {
      offset: telegramConfig.bot2UpdateOffset > 0 ? telegramConfig.bot2UpdateOffset : undefined,
      limit: 15,
      timeout: 0,
      allowed_updates: ['message', 'channel_post', 'my_chat_member'],
    });
    if (!res.ok) {
      return { ok: false, updatesProcessed: 0, repliesSent: 0, error: res.error };
    }
    const list = Array.isArray(res.result) ? res.result : [];
    lastBot2PollAt = Date.now();
    lastBot2PollOk = true;
    let repliesSent = 0;
    for (const upd of list) {
      if (typeof upd.update_id === 'number' && upd.update_id >= telegramConfig.bot2UpdateOffset) {
        telegramConfig.bot2UpdateOffset = upd.update_id + 1;
      }
      const replied = await processSingleBot2Update(upd);
      if (replied) repliesSent += 1;
    }
    if (list.length > 0) saveConfigToDisk();
    return { ok: true, updatesProcessed: list.length, repliesSent };
  } catch (err) {
    lastBot2PollAt = Date.now();
    lastBot2PollOk = false;
    return {
      ok: false,
      updatesProcessed: 0,
      repliesSent: 0,
      error: err instanceof Error ? err.message : 'Telegram polling error',
    };
  } finally {
    bot2PollInFlight = false;
  }
}

export async function handleTelegramWebhookUpdate(
  botSlot: string,
  payload: unknown
): Promise<{ ok: boolean; handled: boolean }> {
  ensureConfigLoaded();
  if (botSlot !== 'bot2' || !telegramConfig.bot2Enabled || !sealedBots.bot2) {
    return { ok: false, handled: false };
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, handled: false };
  }
  const upd = payload as TelegramUpdateItem;
  if (typeof upd.update_id === 'number' && upd.update_id >= telegramConfig.bot2UpdateOffset) {
    telegramConfig.bot2UpdateOffset = upd.update_id + 1;
    saveConfigToDisk();
  }
  const handled = await processSingleBot2Update(upd);
  return { ok: true, handled };
}

function syncBot2PollingTimer(): void {
  if (bot2PollTimer) {
    clearInterval(bot2PollTimer);
    bot2PollTimer = null;
  }
  if (telegramConfig.bot2Enabled && telegramConfig.bot2PollingEnabled && sealedBots.bot2) {
    bot2PollTimer = setInterval(() => {
      pollTelegramAssistantUpdates().catch(() => {
        lastBot2PollOk = false;
      });
    }, 12_000);
  }
}

export function ensureCommunicationWatchdog(): boolean {
  ensureConfigLoaded();
  if (telegramConfig.bot2Enabled && telegramConfig.bot2PollingEnabled && sealedBots.bot2 && !bot2PollTimer) {
    syncBot2PollingTimer();
    return true;
  }
  return false;
}

export function getTelegramUptimeHealth() {
  ensureConfigLoaded();
  return {
    bot1Configured: Boolean(sealedBots.bot1),
    bot1Enabled: telegramConfig.bot1Enabled,
    bot2Configured: Boolean(sealedBots.bot2),
    bot2Enabled: telegramConfig.bot2Enabled,
    bot2PollingActive: Boolean(bot2PollTimer),
    lastBot2PollAt,
    lastBot2PollOk,
    targetsCount: telegramConfig.targets.length,
  };
}

export function bootCommunicationLayer(): void {
  ensureConfigLoaded();
  syncBot2PollingTimer();
}

export function shutdownCommunicationLayer(): void {
  if (bot2PollTimer) {
    clearInterval(bot2PollTimer);
    bot2PollTimer = null;
  }
}

// ============================================================================
// Admin Management API Helpers (Masked Status, Config Update, Test & Dispatch)
// ============================================================================

export function getTelegramPublicStatus(authenticated: boolean) {
  ensureConfigLoaded();
  const base = {
    ok: true,
    bot1: {
      configured: Boolean(sealedBots.bot1),
      source: sealedBots.bot1?.source ?? 'unset',
      mask: authenticated ? sealedBots.bot1?.mask ?? null : sealedBots.bot1 ? '••••' : null,
      enabled: telegramConfig.bot1Enabled,
      username: telegramConfig.bot1Username,
      role: 'Trade Entries, Best Opportunities Missed, Wins/Profits & Account Protection',
    },
    bot2: {
      configured: Boolean(sealedBots.bot2),
      source: sealedBots.bot2?.source ?? 'unset',
      mask: authenticated ? sealedBots.bot2?.mask ?? null : sealedBots.bot2 ? '••••' : null,
      enabled: telegramConfig.bot2Enabled,
      pollingEnabled: telegramConfig.bot2PollingEnabled,
      respondToAllChannelPosts: telegramConfig.respondToAllChannelPosts,
      respondToAllGroupMessages: telegramConfig.respondToAllGroupMessages,
      username: telegramConfig.bot2Username,
      role: 'Conversational AI Assistant for Channels & Groups',
    },
    channelsCount: telegramConfig.targets.filter((t) => t.type === 'CHANNEL').length,
    groupsCount: telegramConfig.targets.filter((t) => t.type === 'GROUP').length,
  };

  if (!authenticated) {
    return {
      ...base,
      targets: [],
      logs: [],
    };
  }

  return {
    ...base,
    targets: telegramConfig.targets,
    logs: telegramConfig.logs,
  };
}

export function updateTelegramConfig(body: Record<string, unknown>):
  | { ok: true; status: ReturnType<typeof getTelegramPublicStatus> }
  | { ok: false; error: string } {
  ensureConfigLoaded();

  if (typeof body.bot1Token === 'string' && body.bot1Token.trim()) {
    const sealed = sealBotToken('bot1', body.bot1Token, 'runtime-sealed');
    if (!sealed.ok) return { ok: false, error: sealed.error };
    telegramConfig.bot1Username = null;
  }
  if (typeof body.bot2Token === 'string' && body.bot2Token.trim()) {
    const sealed = sealBotToken('bot2', body.bot2Token, 'runtime-sealed');
    if (!sealed.ok) return { ok: false, error: sealed.error };
    telegramConfig.bot2Username = null;
  }
  if (body.clearBot1Token === true) {
    clearBotSecret('bot1');
    telegramConfig.bot1Username = null;
  }
  if (body.clearBot2Token === true) {
    clearBotSecret('bot2');
    telegramConfig.bot2Username = null;
  }
  if (typeof body.bot1Enabled === 'boolean') telegramConfig.bot1Enabled = body.bot1Enabled;
  if (typeof body.bot2Enabled === 'boolean') telegramConfig.bot2Enabled = body.bot2Enabled;
  if (typeof body.bot2PollingEnabled === 'boolean') telegramConfig.bot2PollingEnabled = body.bot2PollingEnabled;
  if (typeof body.respondToAllChannelPosts === 'boolean') {
    telegramConfig.respondToAllChannelPosts = body.respondToAllChannelPosts;
  }
  if (typeof body.respondToAllGroupMessages === 'boolean') {
    telegramConfig.respondToAllGroupMessages = body.respondToAllGroupMessages;
  }

  if (Array.isArray(body.targets)) {
    const nextTargets: TelegramTarget[] = [];
    for (const rawItem of body.targets.slice(0, 25)) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      const rawChatId = typeof item.chatId === 'string' ? item.chatId.trim() : '';
      const chatId = normalizeTelegramChatId(rawChatId);
      if (!CHAT_ID_RE.test(chatId)) {
        return {
          ok: false,
          error: `Invalid Telegram Channel/Group ID "${rawChatId}". Use -100... numeric ID, -... group ID, or @username.`,
        };
      }
      const rawLabel = cleanText(item.label, 48);
      nextTargets.push({
        id:
          typeof item.id === 'string' && /^[a-zA-Z0-9_-]{3,40}$/.test(item.id)
            ? item.id
            : `tg-${crypto.randomBytes(3).toString('hex')}`,
        chatId,
        label: rawLabel && rawLabel !== rawChatId ? rawLabel : chatId,
        type: item.type === 'GROUP' ? 'GROUP' : 'CHANNEL',
        bot1Enabled: item.bot1Enabled !== false,
        bot2Enabled: item.bot2Enabled !== false,
        notifyEntries: item.notifyEntries !== false,
        notifyMissedOpportunities: item.notifyMissedOpportunities !== false,
        notifyWinsProfits: item.notifyWinsProfits !== false,
        notifyLossesProtections: item.notifyLossesProtections !== false,
        addedAt: typeof item.addedAt === 'number' ? item.addedAt : Date.now(),
      });
    }
    telegramConfig.targets = nextTargets;
  }

  saveConfigToDisk();
  syncBot2PollingTimer();
  return { ok: true, status: getTelegramPublicStatus(true) };
}

export async function testTelegramBotConnection(
  slot: 'bot1' | 'bot2',
  sendSampleMessage = false
): Promise<{
  ok: boolean;
  username?: string;
  firstName?: string;
  delivered?: number;
  attempted?: number;
  error?: string;
}> {
  ensureConfigLoaded();
  const me = await callTelegramApi<{ username?: string; first_name?: string }>(slot, 'getMe');
  if (!me.ok) {
    return { ok: false, error: me.error };
  }
  const username = me.result.username || null;
  if (slot === 'bot1') telegramConfig.bot1Username = username;
  else telegramConfig.bot2Username = username;
  saveConfigToDisk();

  if (!sendSampleMessage) {
    return { ok: true, username: username || undefined, firstName: me.result.first_name };
  }

  const eligible = telegramConfig.targets.filter((t) =>
    slot === 'bot1' ? t.bot1Enabled : t.bot2Enabled
  );
  if (eligible.length === 0) {
    return {
      ok: true,
      username: username || undefined,
      firstName: me.result.first_name,
      delivered: 0,
      attempted: 0,
    };
  }

  let delivered = 0;
  const errors: string[] = [];
  const label = slot === 'bot1' ? 'Bot 1 (Trade & Opportunity Alerts)' : 'Bot 2 (Telegram AI Assistant)';
  const html = [
    `<b>[${escapeTelegramHtml(label)} · CONNECTED]</b>`,
    `Verified active connection to Trading Ultimate Pro.`,
    `<i>${escapeTelegramHtml(formatEatTimestamp())}</i>`,
  ].join('\n');

  await Promise.all(
    eligible.map(async (target) => {
      const res = await callTelegramApi(slot, 'sendMessage', {
        chat_id: target.chatId,
        text: html,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
      if (res.ok) delivered += 1;
      else {
        const detailed = await explainTelegramSendError(slot, target.chatId, res.error);
        errors.push(`${target.label}: ${detailed}`);
      }
    })
  );

  pushTelegramLog({
    bot: slot === 'bot1' ? 'BOT1_TRADE' : 'BOT2_ASSISTANT',
    eventType: 'TEST_BROADCAST',
    title: `Connectivity test (${label})`,
    summary: `Verified @${username || slot} across ${delivered}/${eligible.length} target(s)`,
    targetsAttempted: eligible.length,
    targetsDelivered: delivered,
    errors: errors.slice(0, 4),
  });

  return {
    ok: delivered > 0 || errors.length === 0,
    username: username || undefined,
    firstName: me.result.first_name,
    delivered,
    attempted: eligible.length,
    error: errors[0],
  };
}

export interface TargetDiagnostic {
  id: string;
  chatId: string;
  label: string;
  type: TelegramChatType;
  bot1Reachable: boolean;
  bot1Error?: string;
  bot2Reachable: boolean;
  bot2Error?: string;
  resolvedTitle?: string;
  resolvedType?: string;
  hint?: string;
}

export async function discoverTelegramChats(): Promise<{
  ok: boolean;
  bot1Username: string | null;
  bot2Username: string | null;
  discoveredChats: TelegramDiscoveredChat[];
  targetDiagnostics: TargetDiagnostic[];
}> {
  ensureConfigLoaded();

  const [me1, me2] = await Promise.all([
    sealedBots.bot1
      ? callTelegramApi<{ username?: string }>('bot1', 'getMe')
      : Promise.resolve({ ok: false as const, error: 'Bot 1 unconfigured' }),
    sealedBots.bot2
      ? callTelegramApi<{ username?: string }>('bot2', 'getMe')
      : Promise.resolve({ ok: false as const, error: 'Bot 2 unconfigured' }),
  ]);

  if (me1.ok && me1.result.username) telegramConfig.bot1Username = me1.result.username;
  if (me2.ok && me2.result.username) telegramConfig.bot2Username = me2.result.username;

  // Peek Bot 1 updates (Bot 1 doesn't run polling loop, so its recent group/channel joins remain readable)
  if (sealedBots.bot1) {
    const upd1 = await callTelegramApi<TelegramUpdateItem[]>('bot1', 'getUpdates', {
      limit: 50,
      timeout: 0,
      allowed_updates: ['message', 'channel_post', 'my_chat_member'],
    });
    if (upd1.ok && Array.isArray(upd1.result)) {
      for (const u of upd1.result) {
        if (u.my_chat_member?.chat) recordDiscoveredChat('bot1', u.my_chat_member.chat);
        const m = u.message ?? u.channel_post;
        if (m?.chat) {
          recordDiscoveredChat(
            'bot1',
            m.chat,
            m.migrate_to_chat_id !== undefined ? String(m.migrate_to_chat_id) : undefined
          );
        }
      }
    }
  }

  // Also grab any unseen Bot 2 updates without skipping commands
  if (sealedBots.bot2) {
    const upd2 = await callTelegramApi<TelegramUpdateItem[]>('bot2', 'getUpdates', {
      offset: telegramConfig.bot2UpdateOffset > 0 ? telegramConfig.bot2UpdateOffset : undefined,
      limit: 30,
      timeout: 0,
      allowed_updates: ['message', 'channel_post', 'my_chat_member'],
    });
    if (upd2.ok && Array.isArray(upd2.result)) {
      for (const u of upd2.result) {
        if (u.my_chat_member?.chat) recordDiscoveredChat('bot2', u.my_chat_member.chat);
        const m = u.message ?? u.channel_post;
        if (m?.chat) {
          recordDiscoveredChat(
            'bot2',
            m.chat,
            m.migrate_to_chat_id !== undefined ? String(m.migrate_to_chat_id) : undefined
          );
        }
      }
    }
  }

  // Re-verify all discovered chats against both bots so user sees which bot is missing from each chat
  const discovered = telegramConfig.discoveredChats ?? [];
  await Promise.all(
    discovered.map(async (dc) => {
      if (sealedBots.bot1) {
        const c1 = await callTelegramApi<{ title?: string }>('bot1', 'getChat', { chat_id: dc.chatId });
        dc.seenByBot1 = c1.ok;
      }
      if (sealedBots.bot2) {
        const c2 = await callTelegramApi<{ title?: string }>('bot2', 'getChat', { chat_id: dc.chatId });
        dc.seenByBot2 = c2.ok;
      }
    })
  );

  // Diagnose every currently configured target
  const targetDiagnostics: TargetDiagnostic[] = await Promise.all(
    telegramConfig.targets.map(async (t) => {
      const [r1, r2] = await Promise.all([
        sealedBots.bot1
          ? callTelegramApi<{ title?: string; type?: string }>('bot1', 'getChat', { chat_id: t.chatId })
          : Promise.resolve({ ok: false as const, error: 'Bot 1 token not configured' }),
        sealedBots.bot2
          ? callTelegramApi<{ title?: string; type?: string }>('bot2', 'getChat', { chat_id: t.chatId })
          : Promise.resolve({ ok: false as const, error: 'Bot 2 token not configured' }),
      ]);

      const resolvedTitle = r1.ok ? r1.result.title : r2.ok ? r2.result.title : undefined;
      const resolvedType = r1.ok ? r1.result.type : r2.ok ? r2.result.type : undefined;

      let hint: string | undefined;
      if (!r1.ok && r2.ok) {
        hint = `Add @${telegramConfig.bot1Username || 'Bot1'} to "${resolvedTitle || t.chatId}" (Bot 2 is connected, Bot 1 is missing).`;
      } else if (r1.ok && !r2.ok) {
        hint = `Add @${telegramConfig.bot2Username || 'Bot2'} to "${resolvedTitle || t.chatId}" (Bot 1 is connected, Bot 2 is missing).`;
      } else if (!r1.ok && !r2.ok) {
        hint = /^\d+$/.test(t.chatId)
          ? `Telegram Group/Channel IDs must be negative (try -100${t.chatId.replace(/^100/, '')}) and both bots must be members/admins.`
          : `Neither bot can find "${t.chatId}". Send a message or re-add @${telegramConfig.bot1Username || 'Bot1'} & @${telegramConfig.bot2Username || 'Bot2'} in Telegram, then click Detect again.`;
      }

      return {
        id: t.id,
        chatId: t.chatId,
        label: t.label,
        type: t.type,
        bot1Reachable: r1.ok,
        bot1Error: r1.ok ? undefined : r1.error,
        bot2Reachable: r2.ok,
        bot2Error: r2.ok ? undefined : r2.error,
        resolvedTitle,
        resolvedType,
        hint,
      };
    })
  );

  saveConfigToDisk();
  return {
    ok: true,
    bot1Username: telegramConfig.bot1Username,
    bot2Username: telegramConfig.bot2Username,
    discoveredChats: discovered,
    targetDiagnostics,
  };
}

