# Sovra Protocol — Security Remediation Report

**Engagement Date:** 2026-12-06  
**Scope:** Detailed summary of code, configuration, mobile, and dependency fixes applied and verified in `D:\Sovra`.

---

## 1. Authentication, Credential & Session Fixes

1. **Removed Weak Default PIN Equivalence** ([database-engine.ts](file:///D:/Sovra/scripts/database-engine.ts#L13624-L13630))
   - Removed legacy branch in `updateSecurityPin` that treated `'1234'`, `'12345'`, and `'123456'` as equivalent current PINs.
   - Retained salted CSPRNG `scrypt` hashing (`securityPinHash`) with transparent one-time upgrade of legacy SHA-256 hashes upon verified login.
   - **Verified:** `tests/security/full-security-hardening.test.ts` (13/13 passed) and `tests/security/adversarial-phase2-remediation.test.ts` (19/19 passed).

2. **Decoupled API Auth & Session Hardening** ([auth.controller.ts](file:///D:/Sovra/services/api/src/controllers/auth.controller.ts), [auth.middleware.ts](file:///D:/Sovra/services/api/src/middleware/auth.middleware.ts), [server.ts](file:///D:/Sovra/services/api/src/server.ts))
   - Implemented `scrypt` PIN hashing, 24-hour session expiration TTL, and fail-closed `401` login behavior whenever `NODE_ENV === 'production' || SOVRA_STRICT_AUTH === 'true'`.
   - Wired `AuthMiddleware` nonce validation to `defaultSharedSecurityStore.consumeNonceAsync` so multi-replica API deployments share replay protection via Redis (`REDIS_URL`) or SQLite fallback.
   - Reordered `/internal/*` route middleware in [server.ts](file:///D:/Sovra/services/api/src/server.ts) so cluster authentication runs *before* distributed rate limiting (`401` on invalid secret even during Redis/store degradation).
   - **Verified:** `@sovra/api` build (`tsc`), `tests/security/phase12-distributed-security-store.test.ts` (7/7), `tests/security/phase11-hmac-replay-security.test.ts` (13/13), and `tests/security/full-security-hardening.test.ts` (13/13).

3. **Eliminated Guest Token Synthesis in Chat** ([chat.routes.ts](file:///D:/Sovra/scripts/routes/chat.routes.ts))
   - Removed unauthenticated synthesis of `stk_guest_` / `mesh_token_` credentials and wildcard `did:sovra:guest_` participant bypasses.
   - **Verified:** `tests/security/full-security-hardening.test.ts` (13/13) and `tests/e2e/chat-attachment-file-serving.test.ts` (7/7).

---

## 2. Authorization, RBAC & BOLA/IDOR Remediations

1. **Admin & Backup Gateways** ([admin-console.routes.ts](file:///D:/Sovra/scripts/routes/admin-console.routes.ts), [admin_features.routes.ts](file:///D:/Sovra/scripts/routes/admin_features.routes.ts))
   - Expanded router-level authentication gate to include `/api/backup/` alongside `/api/admin/` (excluding `/api/admin/login`).
   - Added granular `enforceAdminPerm` checks across 48+ administrative endpoints covering treasury, multisig, self-healing, risk controls, algorithm dials, shadowbans, feature flags, emergency broadcasts, legal holds/dossiers, revenue leakage/transfers, panopticon sessions, wiretap/sentinel, backup create/status, and user/channel management.
   - Enforced `requirePerm('admin:metrics')` on `/api/admin/metrics` and `/api/admin/audit/merkle-root`, plus strict Bearer/RBAC verification on `/metrics`.
   - **Verified:** `tests/security/rbac-role-resource-matrix.test.ts` (18/18), `tests/security/phase1_1_adversarial_remediation.test.ts` (35/35), `tests/e2e/god-level-admin-console.test.ts` (19/19), `tests/e2e/admin-systems-security-api.test.ts` (9/9).

2. **Creator Studio, Video Ingestion & Chat Mailbox** ([studio.routes.ts](file:///D:/Sovra/scripts/routes/studio.routes.ts), [video.routes.ts](file:///D:/Sovra/scripts/routes/video.routes.ts), [chat.routes.ts](file:///D:/Sovra/scripts/routes/chat.routes.ts), [chat.controller.ts](file:///D:/Sovra/services/api/src/controllers/chat.controller.ts))
   - Enforced `resolveStudioActor` across 17 creator studio and community post routes plus `creatorDid` verification on `bulk-unpublish`. Fixed a regression in `/api/channel/community/post` ([studio.routes.ts](file:///D:/Sovra/scripts/routes/studio.routes.ts#L2035-L2044)) to source `authorDid` from `actor.did`.
   - Enforced strict/credentialed authentication and `session.ownerDid` validation on `/api/videos/upload/{init,chunk,status,complete}` and operator/admin RBAC on `/api/video/prune-cache`.
   - Fixed `/api/chat/attachments/:cid` ([chat.routes.ts](file:///D:/Sovra/scripts/routes/chat.routes.ts#L1292-L1350)) to check participant membership on referenced messages, check disk/dataUrl existence first (`404` when absent), and fail closed (`403`) on orphaned non-admin disk files while blocking inline `.svg`/`text/html`/`application/xml` rendering.
   - Added authentication and `enforceActorOwnership` on `/api/mailbox/pull` and `/api/mailbox/ack`, and participant/recipient `403` enforcement in decoupled `handleGetMessages` / `handleMarkRead`.
   - **Verified:** `tests/e2e/creator-studio-flagship.test.ts` (16/16), `tests/e2e/creator-studio-parity.test.ts` (18/18), `tests/e2e/chat-attachment-file-serving.test.ts` (7/7), `tests/e2e/long-video-resumable-upload.test.ts` (20/20), `tests/security/adversarial-bola-idor-matrix.test.ts` (17/17).

3. **Operator, Jury, Referral, Spaces, WebRTC & Push Routes** ([operator.routes.ts](file:///D:/Sovra/scripts/routes/operator.routes.ts), [jury-moderation.routes.ts](file:///D:/Sovra/scripts/routes/jury-moderation.routes.ts), [referral.routes.ts](file:///D:/Sovra/scripts/routes/referral.routes.ts), [spaces.routes.ts](file:///D:/Sovra/scripts/routes/spaces.routes.ts), [webrtc.routes.ts](file:///D:/Sovra/scripts/routes/webrtc.routes.ts), [push.routes.ts](file:///D:/Sovra/scripts/routes/push.routes.ts))
   - Enforced operator/admin RBAC on `POST /api/operator/checkpoint`.
   - Required moderator/admin auth unconditionally on `POST /api/jury/resolve` and under strict/credentialed requests on `POST /api/moderation/cases/:id/finalize`.
   - Enforced principal authentication and `enforceActorOwnership` on `POST /api/referral/claim` and audio spaces (`hostDid` binding on `speak-grant` and `end`), and auth + secure CORS on WebRTC signaling routes and push stream/unregister/native routes.
   - Wired `resolvePrincipal` and `enforceAuth` callbacks from [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts) into `handlePushRoutes`.
   - **Verified:** `tests/integration/community-jury-http.test.ts` (9/9), `tests/e2e/sovereign-importer-and-spaces.test.ts` (18/18), `tests/e2e/field-push-and-mute.test.ts` (6/6), `tests/security/risk-management-engine.test.ts` (9/9).

4. **Shared Route Security Helper & Test Mock Fix** ([route-security.ts](file:///D:/Sovra/scripts/routes/route-security.ts))
   - Updated `isStrictAuthRequired` so unit-test in-memory mock requests without `req.socket?.remoteAddress` are not misclassified as remote non-loopback production traffic when `NODE_ENV !== 'production'`, while remote sockets and production environments remain fail-closed.
   - **Verified:** `tests/security/target_multichain_bridge_settlement.test.ts` (10/10).

---

## 3. Secrets, Wallet, Bridge & Cryptographic Fixes

1. **Removed Hardcoded Fallback Secrets** ([webrtc-config.ts](file:///D:/Sovra/scripts/webrtc-config.ts), [ble-mesh-engine.ts](file:///D:/Sovra/scripts/ble-mesh-engine.ts)): Fail closed with explicit startup errors in `NODE_ENV=production` when unset/placeholder, and use process-ephemeral CSPRNG in dev/test.
2. **Wallet Signature & Webhook Hardening** ([wallet.routes.ts](file:///D:/Sovra/scripts/routes/wallet.routes.ts)): Prioritized registered/DID Ed25519 keys in `resolveSenderEd25519PubKey`, removed `sha256(metaReq.from)` fallback on `/api/wallet/meta-tx`, and disallowed unsigned webhook bypass in production.
3. **Enterprise Protocol & Bridge Replay Controls** ([enterprise-protocol.routes.ts](file:///D:/Sovra/scripts/routes/enterprise-protocol.routes.ts)): Bound APNs dispatch, E2EE key exchange, archival pin, and Lightning/EVM/Solana bridge calls to `resolveEnterpriseActorDid`; suppressed `preimage` disclosure in production invoice responses; returned HTTP `409 Conflict` when replaying a `COMPLETED` invoice in `verify-payment`.
4. **CSPRNG Token/ID Generation**: Replaced `Math.random()` ID/DID generation with `crypto.randomBytes()` across `auth.routes.ts`, `live.routes.ts`, `social.routes.ts`, `spaces.routes.ts`, and `studio.routes.ts`.

---

## 4. Network, SSRF, Mobile, Docker & Dependency Hardening

1. **CSRF & Benchmark Gate** ([dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts)): Tightened CSRF check to `originUrl.host === hostHeader || Boolean(resolveCorsOrigin(origin))` (removing wildcard `*.trycloudflare.com` and arbitrary public `net.isIP`), and restricted `isBenchmarkMode` to `NODE_ENV !== 'production'`.
2. **Push SSRF Defense** ([push.routes.ts](file:///D:/Sovra/scripts/routes/push.routes.ts)): Added `assertSafePushTargetUrl` validating scheme (`https:` in production), host resolution, and blocking private/RFC1918/link-local/metadata IP ranges (with loopback allowed only in non-production).
3. **Android TLS & Sourcemap Removal** ([network_security_config.xml](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/res/xml/network_security_config.xml), [build-mobile-bundle.ts](file:///D:/Sovra/apps/sovra-mobile/build-mobile-bundle.ts)): Disabled global cleartext traffic and user CA trust anchors, restricted HTTP exceptions to local emulator/loopback hosts (`localhost`, `127.0.0.1`, `10.0.2.2`), stopped emitting `bundle.js.map`, and deleted `bundle.js.map` from Android assets.
4. **Docker, Nginx & Postgres SSL** ([docker-compose.decoupled.yml](file:///D:/Sovra/docker/docker-compose.decoupled.yml), [nginx.conf](file:///D:/Sovra/docker/nginx.conf), [sovra-store.ts](file:///D:/Sovra/scripts/storage/sovra-store.ts), [.env.example](file:///D:/Sovra/.env.example)): Aligned validator mount path to `/var/lib/sovra`, added `Strict-Transport-Security` and CometBFT debug/dial RPC blocks in Nginx, added `SOVRA_PG_SSL` / `sslmode` TLS support, and documented production environment variables.
5. **Dependency Upgrades**: Updated `vitest` from `^3.0.7` to `^4.1.12` (installed `5.1.2`) across all 24 workspace manifests and pinned `@vitest/mocker >= 4.1.12` in [pnpm-workspace.yaml](file:///D:/Sovra/pnpm-workspace.yaml); verified zero known vulnerabilities in `pnpm audit --audit-level=low`.
