// ============================================================================
// Client-Side Credential Safety Guard
// Prevents users from accidentally pasting M-Pesa PINs, Binance passwords,
// seed/recovery phrases, private keys, or API secrets into profile or settings
// text fields before anything is saved or sent over the network.
// ============================================================================

const SENSITIVE_TEXT_RULES: ReadonlyArray<{ test: RegExp; reason: string }> = [
  {
    test: /-----BEGIN\s+[A-Z0-9 ]*KEY-----/i,
    reason: 'Private keys must never be entered into profile or settings fields.',
  },
  {
    test: /\b(m[_-]?pesa\s*pin|safaricom\s*pin|sim\s*pin|atm\s*pin|pin\s*code)\b/i,
    reason: 'Never enter your M-Pesa or SIM PIN. Trading Ultimate Pro never requests or stores PINs.',
  },
  {
    test: /\b(binance\s*pass(word)?|exchange\s*pass(word)?|api\s*secret)\b/i,
    reason: 'Never enter your Binance password or API secret in browser forms. Manage API secrets only on the server.',
  },
  {
    test: /\b(seed\s*phrase|recovery\s*phrase|mnemonic)\b/i,
    reason: 'Never enter wallet seed or recovery phrases into this platform.',
  },
  {
    test: /\bpin\s*[:=]\s*\d{4,8}\b/i,
    reason: 'This looks like a PIN code. Never enter PINs into this platform.',
  },
  {
    test: /^[A-Za-z0-9]{64}$/,
    reason: 'This looks like a 64-character exchange API key or secret. Never paste API credentials into profile fields.',
  },
];

/**
 * Returns a plain-language warning if the supplied text looks like an accidental
 * PIN, password, seed phrase, private key, or API secret; otherwise returns null.
 * Never echoes the user's input value.
 */
export function detectAccidentalSensitiveInput(
  rawText: string,
  options?: { fieldKind?: 'mpesaAlias' | 'displayName' | 'generic' }
): string | null {
  const value = rawText.trim();
  if (!value) return null;

  // Bare 4-digit PIN accidentally typed into an M-Pesa alias field
  if (options?.fieldKind === 'mpesaAlias' && /^\d{4}$/.test(value)) {
    return 'A bare 4-digit number looks like an M-Pesa PIN. Enter a short alias label (e.g. "Safaricom Main") instead — never your PIN.';
  }

  // 12 or 24 lowercase dictionary-style words resemble a wallet seed phrase
  const words = value.split(/\s+/);
  if ((words.length === 12 || words.length === 24) && words.every((w) => /^[a-z]{3,10}$/.test(w))) {
    return 'This resembles a wallet recovery phrase. Never paste seed phrases into this platform.';
  }

  for (const rule of SENSITIVE_TEXT_RULES) {
    if (rule.test.test(value)) {
      return rule.reason;
    }
  }

  return null;
}
