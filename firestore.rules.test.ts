/**
 * Phase 0 TDD Security Rules Verification Spec — Trading Ultimate Pro
 *
 * Documents and verifies all 12 "Dirty Dozen" adversarial payloads against `firestore.rules`.
 * To run locally with the Firebase Emulator Suite:
 *   firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */

export interface AdversarialCase {
  id: string;
  title: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  actor: { uid: string; email?: string; email_verified?: boolean };
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
  enforcingGate: string;
}

export const DIRTY_DOZEN_CASES: AdversarialCase[] = [
  {
    id: 'DD-01',
    title: 'Self-Assigned Admin Role on Registration',
    operation: 'create',
    path: '/users/attacker_1',
    actor: { uid: 'attacker_1', email: 'attacker@example.com', email_verified: true },
    payload: {
      uid: 'attacker_1',
      displayName: 'Attacker',
      role: 'admin',
      accountStatus: 'active',
      preferredCurrency: 'USDT',
      timezone: 'Africa/Nairobi',
      experienceLevel: 'advanced',
      tradingMode: 'DEMO',
      onboardingCompleted: true,
    },
    expected: 'PERMISSION_DENIED',
    enforcingGate: "incoming().role == 'trader' && incoming().accountStatus == 'active'",
  },
  {
    id: 'DD-02',
    title: 'Role Escalation via Profile Update',
    operation: 'update',
    path: '/users/user_a',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { role: 'admin' },
    expected: 'PERMISSION_DENIED',
    enforcingGate: 'affectedKeys().hasOnly(ownerEditableProfileKeys) + incoming().role == existing().role',
  },
  {
    id: 'DD-03',
    title: 'Shadow / Ghost Field Injection',
    operation: 'create',
    path: '/users/user_a',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { uid: 'user_a', displayName: 'Alice', isVerified: true, ghostField: 999 },
    expected: 'PERMISSION_DENIED',
    enforcingGate: 'data.keys().hasAll(...) && data.keys().hasOnly(...)',
  },
  {
    id: 'DD-04',
    title: 'Cross-User PII Blanket Read',
    operation: 'get',
    path: '/users/user_b/private/info',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
    enforcingGate: 'isOwner(userId) || isAdmin()',
  },
  {
    id: 'DD-05',
    title: 'Unverified Bootstrap Admin Email Spoof',
    operation: 'get',
    path: '/users/user_b',
    actor: { uid: 'spoof_uid', email: 'macfyrem28@gmail.com', email_verified: false },
    expected: 'PERMISSION_DENIED',
    enforcingGate: 'isVerified() && request.auth.token.email == "macfyrem28@gmail.com"',
  },
  {
    id: 'DD-06',
    title: 'Self-Granting Live Mode & Excessive Leverage',
    operation: 'create',
    path: '/users/user_a/permissions/current',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: {
      uid: 'user_a',
      role: 'trader',
      canSwitchLiveMode: true,
      maxLeverageAllowed: 125,
    },
    expected: 'PERMISSION_DENIED',
    enforcingGate: 'incoming().canSwitchLiveMode == false && incoming().maxLeverageAllowed <= 10',
  },
  {
    id: 'DD-07',
    title: 'Client-Forged Historical Timestamp',
    operation: 'create',
    path: '/users/user_a/trades/trade_1',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { uid: 'user_a', clientTradeId: 'trade_1', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
    enforcingGate: 'incoming().createdAt == request.time && incoming().updatedAt == request.time',
  },
  {
    id: 'DD-08',
    title: 'Immutable UID / createdAt Tampering on Update',
    operation: 'update',
    path: '/users/user_a/journal/jrn_1',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { uid: 'user_b' },
    expected: 'PERMISSION_DENIED',
    enforcingGate: 'incoming().uid == existing().uid && incoming().createdAt == existing().createdAt',
  },
  {
    id: 'DD-09',
    title: 'Oversized String Resource Exhaustion (Denial of Wallet)',
    operation: 'create',
    path: '/users/user_a/journal/jrn_2',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { uid: 'user_a', entryReason: 'X'.repeat(2000) },
    expected: 'PERMISSION_DENIED',
    enforcingGate: 'data.entryReason is string && data.entryReason.size() <= 1000',
  },
  {
    id: 'DD-10',
    title: 'Poisoned or Unbounded Mistakes Array',
    operation: 'create',
    path: '/users/user_a/journal/jrn_3',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { uid: 'user_a', mistakes: [12345, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'] },
    expected: 'PERMISSION_DENIED',
    enforcingGate: 'data.mistakes is list && data.mistakes.size() <= 12 && (size == 0 || (mistakes[0] is string && mistakes[0].size() <= 48))',
  },
  {
    id: 'DD-11',
    title: 'Immutable Audit Log Deletion Attempt',
    operation: 'delete',
    path: '/users/user_a/auditLogs/log_1',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
    enforcingGate: 'allow update, delete: if false;',
  },
  {
    id: 'DD-12',
    title: 'Path ID Poisoning & Self-Admin Registry Insert',
    operation: 'create',
    path: '/admins/user_a',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { uid: 'user_a', grantedBy: 'user_a' },
    expected: 'PERMISSION_DENIED',
    enforcingGate: 'isValidId(adminUid) && isAdmin()',
  },
];
