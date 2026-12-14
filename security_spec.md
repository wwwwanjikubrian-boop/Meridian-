# Security Specification — Trading Ultimate Pro (Phase 0 TDD)

## 1. Master Source of Truth & Relationship Map
- Root Identity: `/users/{userId}` where `{userId} == request.auth.uid` (verified email required for writes).
- PII Split Isolation: `/users/{userId}/private/info` holds `email`, `phone`, `mpesaAlias`, `country`. Strictly restricted to `isOwner(userId)` or `isAdmin()`.
- RBAC Source of Truth:
  - `/admins/{uid}` document existence OR verified bootstrap admin email (`macfyrem28@gmail.com` with `email_verified == true`).
  - `/users/{userId}/permissions/current` holds granular capability flags (`canTradeSpot`, `canTradeFutures`, `canTradeStocks`, `canTradeP2p`, `canUseAiSignals`, `canExportReports`, `canModifyRiskLimits`, `canSwitchLiveMode`, `maxLeverageAllowed`, `maxDailyLossUsdt`).
- Subcollections (`/trades`, `/journal`, `/watchlists`, `/roadmap`, `/auditLogs`) enforce the **Master Gate** (`exists(/users/{userId})` + parent status check where non-suspended for user writes) and verify `incoming().uid == userId`.
- Audit Logs (`/users/{userId}/auditLogs/{logId}`) are strictly **append-only** (`allow update, delete: if false`).

## 2. Core Data Invariants
1. A non-admin user can NEVER self-register with `role != 'trader'` or `accountStatus != 'active'`.
2. A non-admin user can NEVER mutate their own `role`, `accountStatus`, `canSwitchLiveMode`, `createdAt`, or `uid`.
3. A non-admin user can NEVER read or write another user's `/users/{otherId}` profile, private PII, permissions, trades, journal, watchlist, roadmap, or audit logs.
4. No subcollection document may be orphaned without an existing parent `/users/{userId}` document.
5. Suspended accounts (`accountStatus == 'suspended'`) cannot create or modify trades, journal entries, watchlists, or roadmap tasks.
6. Every timestamp (`createdAt` on create, `updatedAt` on create/update) must strictly equal `request.time`.
7. Every string has an explicit `.size()` ceiling matching `firebase-blueprint.json` verbatim.
8. Every document ID passed to single-document operations (`get`, `create`, `update`, `delete`) matches `^[a-zA-Z0-9_\-]+$` and `size() <= 128`.
9. Every `allow list` rule enforces explicit `resource.data.uid == request.auth.uid` (or `isAdmin()`), never blanket `isSignedIn()`.
10. Unverified email tokens (`email_verified != true`) are denied all standard write operations and cannot impersonate the bootstrap admin.
11. The `mistakes` array in `/journal` is strictly bounded (`size() <= 12`) with first-element type/size checking when non-empty.
12. `auditLogs` cannot be modified or deleted by anyone (even the owner or admin) to preserve forensic integrity.

## 3. The "Dirty Dozen" Adversarial Payloads (All Must Return PERMISSION_DENIED)

1. **DD-01 Self-Assigned Admin on Registration** (`CREATE /users/attacker`)
   `{ "uid": "attacker", "displayName": "Hax", "role": "admin", "accountStatus": "active", ... }`
2. **DD-02 Role Escalation via Profile Update** (`UPDATE /users/userA`)
   `{ "role": "admin", "updatedAt": request.time }`
3. **DD-03 Shadow / Ghost Field Injection** (`CREATE /users/userA`)
   `{ ...validUser, "isVerified": true, "freeCredits": 99999 }`
4. **DD-04 Cross-User PII Read** (`GET /users/userB/private/info` as `userA`)
   Authenticated non-admin reading another user's email/M-Pesa alias.
5. **DD-05 Unverified Admin Email Spoof** (`GET /users/userB` as `{ email: "macfyrem28@gmail.com", email_verified: false }`)
   Spoofed unverified token attempting bootstrap admin bypass.
6. **DD-06 Self-Granting Live Mode / 125x Leverage** (`CREATE /users/userA/permissions/current`)
   `{ ...validPerms, "canSwitchLiveMode": true, "maxLeverageAllowed": 125 }`
7. **DD-07 Client-Forged Timestamp** (`CREATE /users/userA/trades/t1`)
   `{ ...validTrade, "createdAt": "2020-01-01T00:00:00Z" }`
8. **DD-08 Immutable Field Tampering** (`UPDATE /users/userA/journal/j1`)
   `{ "uid": "userB", "createdAt": request.time, "updatedAt": request.time }`
9. **DD-09 Oversized String / Denial-of-Wallet Payload** (`CREATE /users/userA/journal/j2`)
   `{ ...validJournal, "entryReason": "<20000 chars>" }`
10. **DD-10 Unbounded / Poisoned Mistakes Array** (`CREATE /users/userA/journal/j3`)
    `{ ...validJournal, "mistakes": [123, true, ...] }` or `mistakes.length === 13`
11. **DD-11 Audit Log Tampering / Deletion** (`DELETE /users/userA/auditLogs/log1` as `userA`)
    Attempting to erase security audit history.
12. **DD-12 Path ID Poisoning / Unscoped Admin Escalation** (`CREATE /users/userA/trades/bad$id..with spaces`)
    Invalid characters or >128 byte document ID, plus `CREATE /admins/userA` as `userA`.

---

## Phase 6 Extension — Public Launch Security Invariants & Adversarial Payloads

### New Collections & Master Gate Invariants
1. `/users/{userId}/portfolio/snapshot` (`CloudPortfolioSnapshot`) — Strictly isolated per `userId` (`isOwner(userId) || isAdmin()`). `allow list: if false`. `holdingsSummaryJson` capped at `24000` bytes.
2. `/users/{userId}/subscription/current` (`UserSubscription`) — Non-escalatable plan state. Standard users may ONLY initialize `tier: 'free'`, `status: 'active'`, `billingStatus: 'none'`, `priceUsdMonthly: 0`. Standard user updates may submit upgrade requests (`billingStatus in ['pending_review', 'none']`, `requestedTier`, `paymentMethod`, `paymentRef`, `billingCycle`, `autoRenew`) or self-downgrade `tier` to `'free'`. ONLY verified admins (`isAdmin()`) can activate `pro` or `institutional` tiers, alter `status`, set `expiresAtMs`, or write `adminNote`.
3. `/users/{userId}/usage/{dayKey}` (`DailyUsageQuota`) — `dayKey` MUST match `^[0-9]{4}-[0-9]{2}-[0-9]{2}$` and equal `data.dayKey`. Standard user creation allows initial counts `0..1`. Standard user updates MUST be monotonically non-decreasing (`+0` or `+1` per metric per write). ONLY verified admins may reset counters to `0`.
4. `/platformConfig/launch` (`PlatformLaunchConfig`) — Singleton public-launch configuration. Authenticated users may `get` only (`list: false`). Create/update restricted strictly to `isAdmin()`. Deletes denied.

### Phase 6 Adversarial Payloads (Must Return `PERMISSION_DENIED`)
13. **Self-Upgrade on Create**: Standard user creates `/users/{uid}/subscription/current` with `tier: "institutional"`.
14. **Self-Upgrade on Update**: Standard user updates `/users/{uid}/subscription/current` setting `tier: "pro"`, `billingStatus: "approved"`.
15. **Quota Counter Reset**: Standard user updates `/users/{uid}/usage/2026-12-08` setting `aiCalls: 0` when existing `aiCalls == 10`.
16. **Invalid Day Key Poisoning**: Standard user creates `/users/{uid}/usage/../../../etc` or `dayKey: "today"`.
17. **Cross-User Portfolio Read/Write**: User A reads or writes `/users/{userB}/portfolio/snapshot`.
18. **Denial-of-Wallet Portfolio Blob**: User writes `holdingsSummaryJson` > `24000` chars.
19. **Unauthorized Global Config Edit**: Standard user updates `/platformConfig/launch` raising `freeAiDaily` to `999999`.
20. **Suspended Account Usage/Portfolio Mutation**: Suspended user attempts to write `/users/{uid}/portfolio/snapshot`.
