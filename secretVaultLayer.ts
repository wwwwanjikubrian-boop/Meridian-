// ============================================================================
// SERVER LAYER — AES-256-GCM Secret Vault & Forbidden Credential Scanner
// Keeps exchange API secrets sealed in memory (AES-256-GCM, 96-bit IV, 128-bit
// auth tag) with transient Buffer decryption + immediate zero-fill on signing.
// Supports optional pre-encrypted `enc:v1:<iv>:<tag>:<ct>` env secrets via
// SECRETS_ENCRYPTION_KEY, plus automatic runtime sealing for standard env keys.
// ============================================================================

import crypto from 'node:crypto';

const VAULT_ALGORITHM = 'aes-256-gcm' as const;
const IV_BYTES = 12; // 96-bit GCM nonce
const AUTH_TAG_BYTES = 16; // 128-bit authentication tag
const KEY_BYTES = 32; // 256-bit AES key
const ENC_PREFIX = 'enc:v1:';
const MASTER_SALT = 'trading-ultimate-pro:secret-vault:v1';

export type VaultKeySource = 'env-master-key' | 'ephemeral-runtime-key';
export type VaultInputMode = 'unconfigured' | 'pre-encrypted-env' | 'runtime-sealed-env';

interface SealedEnvelope {
  iv: Buffer;
  authTag: Buffer;
  ciphertext: Buffer;
  sourceDigest: string;
  secretFingerprint: string;
  secretLen: number;
  inputMode: VaultInputMode;
  sealedAt: number;
}

export interface SecretFormatInspection {
  secretLen: number;
  secretIsAlnum: boolean;
  secretHasWhitespace: boolean;
  secretLooksPem: boolean;
  keyEqualsSecret: boolean;
}

export interface SecretVaultStatus {
  algorithm: 'AES-256-GCM';
  ivBits: 96;
  authTagBits: 128;
  keySource: VaultKeySource;
  inputMode: VaultInputMode;
  sealed: boolean;
  zeroFillOnSign: true;
  secretFingerprint: string | null;
  sealedAt: number | null;
  masterKeyConfigured: boolean;
  decryptError: string | null;
}

// Per-process ephemeral fallback key generated once when SECRETS_ENCRYPTION_KEY is absent
const EPHEMERAL_RUNTIME_KEY: Buffer = crypto.randomBytes(KEY_BYTES);

let cachedMasterDigest: string | null = null;
let cachedMasterKey: Buffer | null = null;
let cachedEnvelope: SealedEnvelope | null = null;
let lastDecryptError: string | null = null;

function stripEnvQuotes(raw: string | undefined): string {
  if (!raw) return '';
  let s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function sha256Hex(value: string | Buffer): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function getMasterKeyInfo(): { key: Buffer; source: VaultKeySource; configured: boolean } {
  const rawMaster = stripEnvQuotes(process.env.SECRETS_ENCRYPTION_KEY);
  if (!rawMaster) {
    if (cachedMasterKey) {
      cachedMasterKey.fill(0);
      cachedMasterKey = null;
      cachedMasterDigest = null;
    }
    return { key: EPHEMERAL_RUNTIME_KEY, source: 'ephemeral-runtime-key', configured: false };
  }

  const digest = sha256Hex(rawMaster);
  if (cachedMasterKey && cachedMasterDigest === digest) {
    return { key: cachedMasterKey, source: 'env-master-key', configured: true };
  }

  if (cachedMasterKey) {
    cachedMasterKey.fill(0);
  }
  cachedMasterKey = crypto.scryptSync(rawMaster, MASTER_SALT, KEY_BYTES);
  cachedMasterDigest = digest;
  return { key: cachedMasterKey, source: 'env-master-key', configured: true };
}

function sealPlaintextBuffer(
  plaintext: Buffer,
  wrappingKey: Buffer,
  sourceDigest: string,
  inputMode: VaultInputMode
): SealedEnvelope {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(VAULT_ALGORITHM, wrappingKey, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const secretFingerprint = sha256Hex(plaintext).slice(0, 8);
  return {
    iv,
    authTag,
    ciphertext,
    sourceDigest,
    secretFingerprint,
    secretLen: plaintext.length,
    inputMode,
    sealedAt: Date.now(),
  };
}

function parsePreEncryptedEnvelope(raw: string, wrappingKey: Buffer): Buffer {
  const payload = raw.slice(ENC_PREFIX.length);
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed pre-encrypted BINANCE_API_SECRET envelope (expected enc:v1:<iv>:<tag>:<ct>).');
  }
  const [ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(ctB64, 'base64');
  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES || ciphertext.length === 0) {
    throw new Error('Invalid AES-256-GCM envelope dimensions in BINANCE_API_SECRET.');
  }
  const decipher = crypto.createDecipheriv(VAULT_ALGORITHM, wrappingKey, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function clearCachedEnvelope(): void {
  if (!cachedEnvelope) return;
  cachedEnvelope.iv.fill(0);
  cachedEnvelope.authTag.fill(0);
  cachedEnvelope.ciphertext.fill(0);
  cachedEnvelope = null;
}

function ensureBinanceSecretSealed(): SealedEnvelope | null {
  const raw = stripEnvQuotes(process.env.BINANCE_API_SECRET);
  const { key: wrappingKey, configured: masterConfigured } = getMasterKeyInfo();

  if (!raw) {
    clearCachedEnvelope();
    lastDecryptError = null;
    return null;
  }

  const keyTag = masterConfigured ? cachedMasterDigest || 'master' : 'ephemeral';
  const sourceDigest = sha256Hex(`${keyTag}:${raw}`);

  if (cachedEnvelope && cachedEnvelope.sourceDigest === sourceDigest) {
    return cachedEnvelope;
  }

  clearCachedEnvelope();
  lastDecryptError = null;

  let transientBuf: Buffer | null = null;
  try {
    if (raw.startsWith(ENC_PREFIX)) {
      if (!masterConfigured) {
        lastDecryptError = 'SECRETS_ENCRYPTION_KEY is required to decrypt enc:v1: BINANCE_API_SECRET.';
        return null;
      }
      transientBuf = parsePreEncryptedEnvelope(raw, wrappingKey);
      cachedEnvelope = sealPlaintextBuffer(transientBuf, wrappingKey, sourceDigest, 'pre-encrypted-env');
      return cachedEnvelope;
    }

    transientBuf = Buffer.from(raw, 'utf8');
    cachedEnvelope = sealPlaintextBuffer(transientBuf, wrappingKey, sourceDigest, 'runtime-sealed-env');
    return cachedEnvelope;
  } catch {
    lastDecryptError = 'Failed to decrypt pre-encrypted BINANCE_API_SECRET with SECRETS_ENCRYPTION_KEY.';
    return null;
  } finally {
    if (transientBuf) {
      transientBuf.fill(0);
    }
  }
}

function withDecryptedBinanceSecret<T>(fn: (secretBuf: Buffer) => T): T {
  const envelope = ensureBinanceSecretSealed();
  if (!envelope) {
    throw new Error(
      lastDecryptError || 'Binance API secret is not configured in backend environment secrets.'
    );
  }
  const { key: wrappingKey } = getMasterKeyInfo();
  const decipher = crypto.createDecipheriv(VAULT_ALGORITHM, wrappingKey, envelope.iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAuthTag(envelope.authTag);
  const plainBuf = Buffer.concat([decipher.update(envelope.ciphertext), decipher.final()]);
  try {
    return fn(plainBuf);
  } finally {
    plainBuf.fill(0);
  }
}

/**
 * Returns true if a valid Binance API secret (>=16 chars) is sealed in the AES-256-GCM vault.
 */
export function isBinanceSecretConfigured(): boolean {
  const env = ensureBinanceSecretSealed();
  return env !== null && env.secretLen >= 16;
}

/**
 * Computes HMAC-SHA256 signature for a Binance query string using the sealed
 * secret, decrypting into a transient Buffer that is zero-filled immediately.
 */
export function hmacSignBinancePayload(queryString: string): string {
  return withDecryptedBinanceSecret((secretBuf) =>
    crypto.createHmac('sha256', secretBuf).update(queryString).digest('hex')
  );
}

/**
 * Inspects non-secret format properties of the sealed API secret inside a
 * transient Buffer without exposing the secret value outside this module.
 */
export function inspectBinanceSecretFormat(apiKey: string): SecretFormatInspection {
  const envelope = ensureBinanceSecretSealed();
  if (!envelope) {
    return {
      secretLen: 0,
      secretIsAlnum: false,
      secretHasWhitespace: false,
      secretLooksPem: false,
      keyEqualsSecret: false,
    };
  }
  return withDecryptedBinanceSecret((secretBuf) => {
    const len = secretBuf.length;
    let isAlnum = len > 0;
    let hasWhitespace = false;
    for (let i = 0; i < len; i += 1) {
      const b = secretBuf[i];
      const alnum =
        (b >= 48 && b <= 57) || // 0-9
        (b >= 65 && b <= 90) || // A-Z
        (b >= 97 && b <= 122); // a-z
      if (!alnum) isAlnum = false;
      if (b === 32 || b === 9 || b === 10 || b === 13) hasWhitespace = true;
    }
    const looksPem = secretBuf.includes(Buffer.from('BEGIN', 'ascii'));
    const apiKeyBuf = Buffer.from(apiKey || '', 'utf8');
    const keyEqualsSecret =
      apiKeyBuf.length > 0 &&
      apiKeyBuf.length === secretBuf.length &&
      crypto.timingSafeEqual(apiKeyBuf, secretBuf);
    apiKeyBuf.fill(0);
    return {
      secretLen: len,
      secretIsAlnum: isAlnum,
      secretHasWhitespace: hasWhitespace,
      secretLooksPem: looksPem,
      keyEqualsSecret,
    };
  });
}

/**
 * Helper to seal a plaintext secret into `enc:v1:<iv_b64>:<tag_b64>:<ct_b64>`
 * using SECRETS_ENCRYPTION_KEY (for backend admin tooling only — never expose
 * on unauthenticated routes).
 */
export function encryptSecretEnvelope(plaintext: string): string {
  const { key, configured } = getMasterKeyInfo();
  if (!configured) {
    throw new Error('SECRETS_ENCRYPTION_KEY must be set to produce a portable enc:v1: envelope.');
  }
  const plainBuf = Buffer.from(plaintext, 'utf8');
  try {
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv(VAULT_ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_BYTES,
    });
    const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${ENC_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
  } finally {
    plainBuf.fill(0);
  }
}

/**
 * Returns non-sensitive operational metadata about the backend AES-256-GCM vault.
 */
export function getSecretVaultStatus(): SecretVaultStatus {
  const { source, configured } = getMasterKeyInfo();
  const envelope = ensureBinanceSecretSealed();
  return {
    algorithm: 'AES-256-GCM',
    ivBits: 96,
    authTagBits: 128,
    keySource: source,
    inputMode: envelope ? envelope.inputMode : 'unconfigured',
    sealed: envelope !== null,
    zeroFillOnSign: true,
    secretFingerprint: envelope ? envelope.secretFingerprint : null,
    sealedAt: envelope ? envelope.sealedAt : null,
    masterKeyConfigured: configured,
    decryptError: lastDecryptError,
  };
}

// ----------------------------------------------------------------------------
// Forbidden Credential Key Scanner (Never store or collect PINs / passwords)
// ----------------------------------------------------------------------------

export const FORBIDDEN_CREDENTIAL_KEY_RE =
  /^(m[_-]?pesa[_-]?pin|safaricom[_-]?pin|sim[_-]?pin|atm[_-]?pin|card[_-]?pin|wallet[_-]?pin|user[_-]?pin|pin[_-]?code|binance[_-]?pass(word)?|exchange[_-]?pass(word)?|account[_-]?pass(word)?|seed[_-]?phrase|mnemonic|recovery[_-]?phrase|private[_-]?key|cvv|cvc)$/i;

/**
 * Recursively scans a parsed request payload for prohibited credential keys.
 * Returns ONLY the matched key names (never the values!).
 */
export function findForbiddenCredentialKeys(obj: unknown, maxDepth = 6): string[] {
  const found = new Set<string>();
  const visited = new WeakSet<object>();

  const walk = (node: unknown, depth: number) => {
    if (depth > maxDepth || node === null || typeof node !== 'object') return;
    if (visited.has(node as object)) return;
    visited.add(node as object);

    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }

    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      if (FORBIDDEN_CREDENTIAL_KEY_RE.test(key.trim())) {
        found.add(key.trim());
      }
      if (val !== null && typeof val === 'object') {
        walk(val, depth + 1);
      }
    }
  };

  walk(obj, 0);
  return Array.from(found);
}
