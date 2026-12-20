# Sovra Protocol — Authentication & Authorization Audit

**Date:** 2026-12-06  
**Sources Reviewed:** [principal.ts](file:///D:/Sovra/packages/identity/src/principal.ts), [admin-console.routes.ts](file:///D:/Sovra/scripts/routes/admin-console.routes.ts), [admin_features.routes.ts](file:///D:/Sovra/scripts/routes/admin_features.routes.ts), [auth.routes.ts](file:///D:/Sovra/scripts/routes/auth.routes.ts), [route-security.ts](file:///D:/Sovra/scripts/routes/route-security.ts), [auth.middleware.ts](file:///D:/Sovra/services/api/src/middleware/auth.middleware.ts), [auth.controller.ts](file:///D:/Sovra/services/api/src/controllers/auth.controller.ts), [database-engine.ts](file:///D:/Sovra/scripts/database-engine.ts)

---

## 1. Authentication Architecture

### 1.1 Supported Authentication Mechanisms
Per [principal.ts](file:///D:/Sovra/packages/identity/src/principal.ts#L30-L39), an `AuthenticatedPrincipal` carries:
- `did`, `deviceId`, `sessionId`, `role` (`AdminRole`), `capabilities` (`PrincipalCapability[]`), `authenticationMethod` (`'BEARER_TOKEN' | 'ED25519_SIGNATURE' | 'PASSKEY'`), `issuedAt`, and `expiresAt` (default TTL: `24 * 3600` seconds).
- **Consumer Sessions:**
  - Issued via `/api/user/register`, `/api/user/login` (and `/api/auth/*` aliases), Passkey/WebAuthn verification, and token refresh rotation (`target_sec07_session_cookie_hardening.test.ts` 5/5 pass).
  - Delivered to web clients via `HttpOnly; Secure; SameSite=Strict` cookies and to native/API clients via `Authorization: Bearer <token>` (`adversarial-phase2-remediation.test.ts` 19/19 pass).
  - Query-string session token passage on auth-protected API routes is rejected in test verification (CWE-598).
- **Security PIN Storage & Brute-Force Protection:**
  - Monolithic engine ([database-engine.ts](file:///D:/Sovra/scripts/database-engine.ts)) and decoupled API ([auth.controller.ts](file:///D:/Sovra/services/api/src/controllers/auth.controller.ts)) both hash Security PINs using per-user salted `scrypt`.
  - Default PIN equivalence (`'1234'/'12345'/'123456'`) was eliminated in `updateSecurityPin`.
  - Uniform `401 Invalid credentials` errors with dummy `scrypt` execution prevent account enumeration; unauthenticated per-account lockout DoS is mitigated via rate throttling while legitimate PIN login still succeeds and resets throttles (`adversarial-phase2-remediation.test.ts` 19/19 pass; `adversarial-auth-bypass-remediation.test.ts` 16/16 pass).
  - Mnemonic recovery phrases (`SovraDatabaseEngine`) store `scrypt` verifiers rather than plaintext mnemonics (`adversarial-phase2-remediation.test.ts` tests 14–15) and globally revoke existing device sessions on PIN recovery (tests 11–13).
- **Admin Console Authentication:**
  - Admin tokens are extracted by `createCheckAdminRbac` ([admin-console.routes.ts](file:///D:/Sovra/scripts/routes/admin-console.routes.ts#L63-L95)) from `Authorization: Bearer`, `x-sovra-session-token`, or cookies (`sovra_admin_token`, `sovra_session_token`, `sovra_session`) resolved against `adminSecurity`.
  - Cookies include the `; Secure` attribute, the legacy 5-second bypass window was removed, and failed admin logins enforce account/engine lockouts (`rbac-role-resource-matrix.test.ts` 18/18 pass).
- **Ed25519 Signature & Nonce Anti-Replay:**
  - `wallet.routes.ts` resolves sender public keys strictly in order: `did:key:z` -> registered `userRecord.publicKey` -> non-production `explicitPubKey` (when unregistered).
  - `AuthMiddleware` ([auth.middleware.ts](file:///D:/Sovra/services/api/src/middleware/auth.middleware.ts)) binds signed request nonces to `defaultSharedSecurityStore.consumeNonceAsync` (`phase12-distributed-security-store.test.ts` 7/7 pass, `phase11-hmac-replay-security.test.ts` 13/13 pass).
- **Cluster Internal Endpoints (`services/api`):**
  - `/internal/*` endpoints authenticate internal service secrets in [server.ts](file:///D:/Sovra/services/api/src/server.ts) before rate-limit checks, failing closed (`401`) if credentials are missing or invalid.

---

## 2. Canonical Role–Resource–Permission Matrix

Derived directly from `getRoleCapabilities(role)` in [principal.ts](file:///D:/Sovra/packages/identity/src/principal.ts#L44-L105) and verified by [rbac-role-resource-matrix.test.ts](file:///D:/Sovra/tests/security/rbac-role-resource-matrix.test.ts):

| Role (`AdminRole`) | Consumer Social & Knowledge (`social:read/write/delete`, `knowledge:read/write`) | Chat & Wallet (`chat:read/send`, `financial:transfer`) | `admin:metrics` | `admin:moderate` | `admin:security` | `admin:panic` | `admin:super` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`SUPER_ADMIN`** | `social:*`, `knowledge:*` | `chat:*`, `financial:transfer` | Yes | Yes | Yes | Yes | Yes |
| **`SECURITY_ADMIN`** | `social:read`, `knowledge:read` | No | Yes | No | Yes | Yes | No |
| **`MODERATOR`** | `social:read`, `social:delete`, `knowledge:read` | No | Yes | Yes | No | No | No |
| **`INFRA_OPERATOR`** | None | No | Yes | No | Yes | No | No |
| **`ANALYST`** | None | No | Yes | No | No | No | No |
| **`SUPPORT`** | `social:read` | No | Yes | No | No | No | No |
| **`USER`** | `social:*`, `knowledge:*` | `chat:*`, `financial:transfer` | No | No | No | No | No |

---

## 3. Route-Group Authorization Coverage

| Route Domain | Enforcement Mechanism | Ownership / BOLA Boundary |
| :--- | :--- | :--- |
| `/api/admin/*` & `/api/backup/*` ([admin-console.routes.ts](file:///D:/Sovra/scripts/routes/admin-console.routes.ts)) | Router prefix gate (`!== '/api/admin/login'`) + `enforceAdminPerm` per action | Role-restricted via `AdminSecurityEngine` & `PrincipalCapability` |
| `/api/admin/metrics`, `/api/admin/audit/merkle-root`, `/metrics` ([admin_features.routes.ts](file:///D:/Sovra/scripts/routes/admin_features.routes.ts)) | `requirePerm('admin:metrics')` + strict Bearer/RBAC check on `/metrics` | Blocks unauthenticated and non-privileged `USER` callers |
| `/api/operator/checkpoint` ([operator.routes.ts](file:///D:/Sovra/scripts/routes/operator.routes.ts)) | `isStrictAuthRequired(req) \|\| hasAuthCredentials(req)` + `INFRA_OPERATOR`/`ADMIN` RBAC | Blocks unauthorized node checkpoint creation |
| `/api/jury/resolve`, `/api/moderation/cases/:id/finalize` ([jury-moderation.routes.ts](file:///D:/Sovra/scripts/routes/jury-moderation.routes.ts)) | Unconditional moderator/admin auth on `jury/resolve`; strict/credentialed check on `finalize` | Prevents self-resolution / tampering by non-moderators |
| `/api/chat/*` & `/api/mailbox/*` ([chat.routes.ts](file:///D:/Sovra/scripts/routes/chat.routes.ts), [chat.controller.ts](file:///D:/Sovra/services/api/src/controllers/chat.controller.ts)) | Authenticated principal + participant/recipient verification | Users can only read/ack their own mailbox, messages, and conversation attachments (`403` cross-tenant; `404` non-existent CID) |
| `/api/studio/*`, `/api/channel/*`, `/api/videos/upload/*` ([studio.routes.ts](file:///D:/Sovra/scripts/routes/studio.routes.ts), [video.routes.ts](file:///D:/Sovra/scripts/routes/video.routes.ts)) | `resolveStudioActor` + `enforceActorOwnership`; `session.ownerDid` match on upload init/chunk/status/complete; operator RBAC on cache prune | Prevents cross-creator channel edits, unpublish tampering, and upload hijacking |
| `/api/spaces/*`, `/api/referral/claim`, `/api/webrtc/*` | `enforceAuth` + `enforceActorOwnership` (`hostDid` validation for spaces `speak-grant` & `end`) | Prevents unauthorized referral claims and space moderation spoofing |
| `/api/bridge/*`, `/api/push/apns/*`, `/api/chat/groups/e2ee-key-exchange`, `/api/media/archival/pin` ([enterprise-protocol.routes.ts](file:///D:/Sovra/scripts/routes/enterprise-protocol.routes.ts)) | `resolveEnterpriseActorDid` actor validation; `verify-payment` enforces `COMPLETED` replay rejection (`409`) | Prevents unauthorized cross-actor bridge settlements & replay double-crediting |
| Strict Local vs. Remote / Production Semantics ([route-security.ts](file:///D:/Sovra/scripts/routes/route-security.ts)) | `isStrictAuthRequired(req)` returns `true` whenever `NODE_ENV === 'production'`, `SOVRA_STRICT_AUTH === 'true'`, or non-loopback `remoteAddress` is present | Keeps mock unit tests functional while failing closed on any network/production deployment |
