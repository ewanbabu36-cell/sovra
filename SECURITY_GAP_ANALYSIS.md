# SECURITY GAP ANALYSIS — 20-Point Matrix

**Date:** 2026-12-19
**Repository:** `D:\Sovra`
**Baseline Reference:** `SECURITY_BASELINE_AUDIT.md`

---

## 1. 20-Point Security Control Matrix (Baseline State)

| # | Security Control | Current Implementation | Gap / Vulnerability | Severity | Finding IDs |
|---|---|---|---|---|---|
| 1 | SQL Injection & Input Validation | Parameterized SQLite/PG queries (0 template-interpolated queries in `scripts/storage/`). | Generally strong; input validation gaps on media/file path segments and webhook payloads. | LOW | `SEC-001`, `SEC-023` |
| 2 | XSS — Cross-Site Scripting | CSP headers with nonces in `dev-server.ts`; `safeJsonForScript` in `scripts.view.ts`. | Stored/DOM XSS in 6 `Sovra*Surface.ts` components and `layout.view.ts` alert banner (raw `.innerHTML`); `dapp.routes.ts` unescaped fallback HTML; `media_player.routes.ts` proxies arbitrary `Content-Type` (e.g. `text/html`, `image/svg+xml`) without `nosniff`. | HIGH | `SEC-008`, `SEC-018` |
| 3 | CSRF Protection | Origin check in `dev-server.ts` and `admin-console.routes.ts`. | `dev-server.ts:2832-2866` accepts any non-empty `x-csrf-token`, trusts `sec-fetch-site: same-site`, and validates Origin against spoofable `X-Forwarded-Host`. `services/api/src/middleware/auth.middleware.ts:162-165` accepts session cookies with zero CSRF check. | HIGH | `SEC-007` |
| 4 | File Upload Security | `validateMediaMagicBytes` in `dev-server.ts`; bounded bodies. | Unauthenticated path traversal in `video.routes.ts:694-700, 867-873` (`hls`/`storyboard`); `auth.routes.ts:58-79` `defaultValidateMediaMagicBytes` fails open for unknown files; `auth.routes.ts:1829,1944` avatar/cover serving lacks `isFile()` + `nosniff`; `chat.routes.ts:1469-1491` lacks `nosniff` and serves `text/*` inline. | CRITICAL | `SEC-001`, `SEC-009`, `SEC-017` |
| 5 | SSRF Protection | `media_player.routes.ts` blocks private IPs/ports and pins DNS IP; `push.routes.ts` uses `assertSafePushTargetUrl` + IP pinning. | `packages/p2p/src/upnp.ts:199-239` fetches raw SSDP `LOCATION` and SOAP `controlUrl` without IP/scheme validation; `packages/storage/src/cold-peer-fallback.ts:230-248` calls raw `fetch(url)` following redirects with no private/metadata IP checks. | HIGH | `SEC-010` |
| 6 | Authentication, BOLA & IDOR | `stk_`/`rtk_` sessions, `enforceAuth`, `enforceActorOwnership`. | `live.routes.ts:296-311` accepts unauthenticated `parsed.senderDid` (financial drain); `database-engine.ts:13419-13429` allows login with zero credentials when `!user.securityPinHash` (dead prod guard); `auth.routes.ts:1973-2013` `GET /api/user/me` auto-creates users & exposes PII by `?did`/`?handle` without auth; `video.routes.ts:788-856` `/api/video/seeder/claim` mints SOV without proof or idempotency (and skips auth in test mode); `wallet.routes.ts:144` `GET /api/wallet/assets?did=...` IDOR; `zk.routes.ts:57,201` missing auth/ownership. | CRITICAL | `SEC-002`, `SEC-003`, `SEC-004`, `SEC-005`, `SEC-011` |
| 7 | Rate Limiting | Multi-tier `TokenBucketRateLimiter` (`dev-server.ts:2215-2219`) + account/IP throttle (`database-engine.ts`). | `dev-server.ts:3147-3153` `getClientIp()` blindly trusts `x-forwarded-for` first IP (rate-limit/IP-lock bypass). `resetSecurityPinWithRecoveryPhrase` has zero attempt throttling. | HIGH | `SEC-012`, `SEC-016` |
| 8 | Password / PIN Hashing | Salted `scrypt(N=16384,r=8,p=1)` with `timingSafeEqual` for PINs and BIP-39 phrases; legacy SHA-256 disabled in prod. | `database-engine.ts:13289` dummy timing-equalization hash has typo `$scrypt$ln=14,...` (parses as `N=14` and exits immediately, leaking user existence via timing). `updateSecurityPin` supports client-triggered `forceSync: true` bypass (`auth.routes.ts:918`). | HIGH | `SEC-006`, `SEC-019` |
| 9 | MFA Authentication | RFC 6238 TOTP (`verifyTotpCode`) + WebAuthn passkeys (`webauthn-engine.ts`). | No TOTP single-use step replay guard (`totpLastUsedStep`); `disableUserTotp` skips PIN check if `!securityPinHash` and lacks TOTP step-up; `auth.routes.ts:1020` uses raw `Host` header for WebAuthn RP ID; social recovery `approve` accepts `m2` signature missing `targetDid`. | HIGH | `SEC-013`, `SEC-020` |
| 10 | Server-Side Permissions | RBAC roles + `AdminSecurityEngine` + capability checks (`storage.routes.ts`, `jury-moderation.routes.ts`). | `auth.routes.ts:201-203` allows registering `did:sovra:admin*` prefix; `call.routes.ts:943` grants admin privilege if `principal.did.startsWith('did:sovra:admin')`; `studio.routes.ts` `resolveStudioActor` trusts unauthenticated `creatorDid` in non-strict dev mode. | CRITICAL | `SEC-006`, `SEC-014` |
| 11 | Database Row-Level Security | RLS DDL exists in `scripts/storage/sovra-store.ts:522-540`. | Policy uses fail-open `NULLIF(current_setting('sovra.tenant_did', true), '') IS NULL OR ...` (exposes all rows when tenant context unset), omits `FORCE ROW LEVEL SECURITY`, and covers only 3 of 25+ tables. | HIGH | `SEC-015` |
| 12 | Secrets & JWT Security | Opaque `stk_`/`rtk_` tokens (no user-session JWT); ES256 JWT only for APNs/VAPID outbound push. | APNs/VAPID outbound JWTs verified structurally; `explorer.routes.ts:748-827` fabricates local `fallbackHash` commit receipts on missing contract / RPC outage. | MEDIUM | `SEC-021` |
| 13 | Server-Side API Keys | `.env.example` blanks out third-party keys; SSR `hostSessionToken` emitted as `''` in `index.view.ts:84` and `scripts.view.ts:43`. | Clean separation observed; continue gating prod env via `env-validator.ts`. | INFORMATIONAL | — |
| 14 | Authentication Token Storage | `scripts.view.ts:49-55` purges tokens on logout and removes `sovra_session_token_enc`. | Browser runtime (`scripts.view.ts`, `Sovra*Surface.ts`) still stores and reads `sovra_session_token` from `localStorage`, increasing XSS blast radius compared to pure `HttpOnly` BFF cookies. | MEDIUM | `SEC-022` |
| 15 | Default Credentials | Prod fails fast if `SOVRA_THROTTLE_SECRET` or `ADMIN_SECRET_KEY` missing (`dev-server.ts:2200-2212`). | `dev-server.ts:2212` has hardcoded non-prod fallback `'sovra-test-admin-secret-key-32-chars-ok!'` (safe only outside prod, documented as defense-in-depth). | LOW | `SEC-024` |
| 16 | Configuration Hygiene & CORS | `resolveCorsOrigin`/`buildCorsHeaders` in `route-security.ts`; TLS enforced in `docker-compose.decoupled.yml`. | Wildcard `Access-Control-Allow-Origin: *` present on `media_player.routes.ts:178` and `video.routes.ts:709,734` (public media, acceptable only without credentials). | LOW | `SEC-025` |
| 17 | Webhook Security | HMAC verification in `fiat-gateway.ts` & `kyc-provider.ts`. | `StripeIdentityKycAdapter` (`kyc-provider.ts:321-334`) parses timestamp `t` without enforcing a 300s replay window; adapters lack `*_ROTATION` secret arrays; `wallet.routes.ts:2824` skips KYC idempotency when PG-only (`if (sqliteRaw)`). | HIGH | `SEC-016` |
| 18 | Source Maps & Build Security | `build-client-bundle.ts` deletes `.map` files when `!includeSourceMap`; CI runs `test:prod-build`. | Needs post-edit build verification to confirm 0 `.map` files in all dist/static dirs. | LOW | — |
| 19 | Secure Logging | `ProductionLogger` + `scrubSecrets()` in `env-validator.ts`; 0 raw `console.*` in `scripts/routes/` and `services/api/src/`. | `scripts/list-users.ts` CLI prints `YES/NO` only (no raw token); verify no sensitive fields logged in error responses (`storage.routes.ts:89` returns `String(e)`). | LOW | `SEC-023` |
| 20 | Dependency & Supply Chain | Pinned GitHub Actions SHAs, `--frozen-lockfile`, Gitleaks worktree scan, `pnpm audit --prod --audit-level=high` = 0 vulns; `@types/pg` in `devDependencies`. | Verify root `LICENSE` consistency vs `package.json` (`private: true` + `Apache-2.0`) and monitor Go `golang.org/x/crypto v0.22.0` (`chain/go.mod`) upgrade cadence. | INFORMATIONAL | — |

---

## 2. Detailed High-Impact Finding Catalog

### `SEC-001` — Unauthenticated Path Traversal Arbitrary File Read (CRITICAL)
- **Location:** `scripts/routes/video.routes.ts:694-714` (HLS), `scripts/routes/video.routes.ts:867-887` (storyboards); related hardening gap in `scripts/routes/auth.routes.ts:1829-1838, 1944-1953` (avatars/covers).
- **Exploit Path:** URL-encoded or literal `..` segments in `videoId`/`filename` are passed directly into `path.join(baseStorage, 'hls', videoId, filename)` and streamed via `fs.createReadStream(targetFile)` without canonical prefix check, regex validation, `isFile()` check, extension allowlist, or `X-Content-Type-Options: nosniff`.
- **Impact:** Arbitrary file read from the host filesystem (secrets, SQLite DB, `.env`, private keys).

### `SEC-002` — Unauthenticated Financial Drain on `/api/live/stream/tip` (CRITICAL)
- **Location:** `scripts/routes/live.routes.ts:296-311`.
- **Exploit Path:** When unauthenticated, the handler reads `parsed.senderDid` directly from the JSON body and skips `ctx.enforceAuth(req, res)`.
- **Impact:** Any unauthenticated attacker can drain arbitrary users' SOV balances via forged live tips.

### `SEC-003` — Authentication Bypass for Accounts Without `securityPinHash` (CRITICAL)
- **Location:** `scripts/database-engine.ts:13419-13429`.
- **Exploit Path:** `else if (!user.securityPinHash)` accepts logins with zero credentials and even sets `user.securityPinHash` to an attacker-supplied `factor.pin`. The subsequent `else if (!user.securityPinHash && !factor && process.env.NODE_ENV === 'production')` is completely unreachable dead code.
- **Impact:** Full account takeover of any PIN-less account (including setting the attacker's PIN).

### `SEC-004` — Unauthenticated User Auto-Creation & Cross-User PII Read on `GET /api/user/me` (CRITICAL)
- **Location:** `scripts/routes/auth.routes.ts:1973-2013`.
- **Exploit Path:** Calling `GET /api/user/me?handle=...` or `?did=...` without auth returns arbitrary users' profile records and auto-provisions arbitrary `@handle` accounts with `role: 'creator'` and active `stk_` session tokens.
- **Impact:** Unauthorized account creation, PII exposure, and handle squatting / DoS.

### `SEC-005` — Unlimited Unverified SOV Minting via `/api/video/seeder/claim` (CRITICAL)
- **Location:** `scripts/routes/video.routes.ts:788-856`.
- **Exploit Path:** Trusts client-supplied `bytesSeeded` (up to 10 GB per call -> ~51.2 SOV) with no recipient delivery proof, no replay/idempotency guard on `(videoId, chunkHash, seederDid)`, and bypasses authentication completely when `NODE_ENV === 'test' || VITEST`.
- **Impact:** Infinite token inflation / economic collapse.

### `SEC-006` — Privilege Escalation via `did:sovra:admin*` Prefix & `forceSync` PIN Bypass (CRITICAL)
- **Location:** `scripts/routes/auth.routes.ts:201-203` (register), `scripts/routes/call.routes.ts:943` (call admin check), `scripts/routes/auth.routes.ts:918` + `scripts/database-engine.ts:13781-13793` (`forceSync`).
- **Exploit Path:** Attacker registers `did:sovra:admin_<random>` via `/api/user/register`; `call.routes.ts:943` grants admin privileges solely on `principal.did.startsWith('did:sovra:admin')`. Separately, `POST /api/auth/pin/update` passes client-supplied `forceSync: true`, skipping current PIN verification.
- **Impact:** Admin privilege escalation on call moderation routes; silent PIN takeover on compromised session.

### `SEC-007` — Weak/Missing CSRF Protection & `X-Forwarded-Host` Bypass (HIGH)
- **Location:** `scripts/dev-server.ts:2832-2866`, `scripts/routes/admin-console.routes.ts:106-135`, `services/api/src/middleware/auth.middleware.ts:162-165`.
- **Exploit Path:** `dev-server.ts` accepts any non-empty `x-csrf-token`, trusts `sec-fetch-site === 'same-site'`, and compares `Origin` against spoofable `X-Forwarded-Host`. `services/api` accepts session cookies on state-changing requests with zero CSRF check.

### `SEC-008` — Stored/DOM XSS & Open Media Proxy HTML/SVG Serving (HIGH)
- **Location:** `apps/sovra-app/src/ui/sovra-identity-discovery/{SovraProfileSurface,SovraSearchSurface,SovraRelationshipsSurface,SovraPrivacySurface,SovraTopicSurface,SovraEditProfileSurface}.ts`, `scripts/views/layout.view.ts:151-161`, `scripts/routes/dapp.routes.ts`, `scripts/routes/media_player.routes.ts:177-197`.
- **Exploit Path:** Unescaped user fields inserted into `.innerHTML`; alert banners interpolate `alert.level`/`title`/`message`/`actionUrl` directly into HTML; media proxy relays attacker `text/html` / `image/svg+xml` on app origin without `nosniff`.

### `SEC-009` — Fail-Open Upload Magic Check & Inline `text/*` Chat Downloads (HIGH)
- **Location:** `scripts/routes/auth.routes.ts:58-79`, `scripts/routes/chat.routes.ts:1469-1491`.
- **Exploit Path:** `defaultValidateMediaMagicBytes` accepts unknown binary/script formats. Chat downloads omit `X-Content-Type-Options: nosniff` and render `text/*` inline.

### `SEC-010` — Outbound SSRF in UPnP SSDP Discovery & Cold-Peer Fallback (HIGH)
- **Location:** `packages/p2p/src/upnp.ts:199-240`, `packages/storage/src/cold-peer-fallback.ts:230-248`.
- **Exploit Path:** Unvalidated SSDP `LOCATION`/`controlUrl` and peer `endpoint`/gateway URLs can trigger requests to cloud metadata (`169.254.169.254`), loopback, or internal services (including via redirects in `fetch`).

### `SEC-011` — Wallet Assets IDOR & Unauthenticated ZK Routes (HIGH)
- **Location:** `scripts/routes/wallet.routes.ts:144-196`, `scripts/routes/zk.routes.ts:57-219`.
- **Exploit Path:** `GET /api/wallet/assets?did=<victim>` leaks `balance_sov` without auth/ownership. ZK verify/attest endpoints lack `enforceAuth`/`enforceActorOwnership`.

### `SEC-012` — `X-Forwarded-For` Spoofing Bypasses Rate Limiting & IP Lockouts (HIGH)
- **Location:** `scripts/dev-server.ts:3147-3153`.
- **Exploit Path:** Blindly returns the leftmost `X-Forwarded-For` header value without verifying trusted proxy configuration (`SOVRA_TRUST_PROXY`).

### `SEC-013` — TOTP Replay, Unprotected 2FA Disable & `Host` Spoofing in WebAuthn (HIGH)
- **Location:** `scripts/database-engine.ts:13332, 13371, 13625, 13757, 13766-13779`, `scripts/routes/auth.routes.ts:885, 1020, 1291-1293`.
- **Exploit Path:** Same 6-digit TOTP code can be replayed within the validity window; `disableUserTotp` skips PIN verification if `!securityPinHash` and lacks TOTP step-up; WebAuthn RP ID trusts raw `Host`; social recovery `m2` signature omits `targetDid`.

### `SEC-014` — Unauthenticated Creator Studio Actor Fallback in Non-Strict Mode (HIGH)
- **Location:** `scripts/routes/studio.routes.ts` (`resolveStudioActor`).
- **Exploit Path:** In default non-strict mode when no credentials are supplied, routes accept client-supplied `creatorDid` or default to `'did:sovra:creator_primary'`.

### `SEC-015` — PostgreSQL RLS Fail-Open Policy & Incomplete Table Coverage (HIGH)
- **Location:** `scripts/storage/sovra-store.ts:522-540`.
- **Exploit Path:** `USING (NULLIF(current_setting('sovra.tenant_did', true), '') IS NULL OR ...)` grants full cross-tenant read/write whenever `sovra.tenant_did` is unset, lacks `FORCE ROW LEVEL SECURITY`, and only covers 3 tables.

### `SEC-016` — Webhook Replay Window, Secret Rotation & Recovery Throttling Gaps (HIGH)
- **Location:** `scripts/payments/kyc-provider.ts:321-334`, `scripts/payments/fiat-gateway.ts`, `scripts/routes/wallet.routes.ts:2824`, `scripts/database-engine.ts:13805-13845`.
- **Exploit Path:** `StripeIdentityKycAdapter` skips replay window validation on parsed timestamp `t`; KYC/fiat webhook adapters lack rotation secret arrays; PG-only webhook path skips idempotency check; `resetSecurityPinWithRecoveryPhrase` has zero failed-attempt throttling.

### `SEC-017`–`SEC-025` — Medium / Low Findings
- `SEC-017` (MED): Avatar/cover static file serving lacks `isFile()` + `nosniff` (`auth.routes.ts:1829, 1944`).
- `SEC-018` (MED): `dapp.routes.ts` unescaped `dapp.name` / unsanitized `entryHtml`.
- `SEC-019` (MED): Dummy scrypt hash typo `ln=14` causes timing side-channel (`database-engine.ts:13289`).
- `SEC-020` (MED): Recovery approval `m2` signature lacks `targetDid` binding (`auth.routes.ts:1292`).
- `SEC-021` (MED): `explorer.routes.ts:748-827` fabricates local `fallbackHash` receipts when RPC returns `not found` or is offline.
- `SEC-022` (MED): `localStorage` stores `sovra_session_token` across web client code (`scripts.view.ts`, `Sovra*Surface.ts`).
- `SEC-023` (LOW): `storage.routes.ts:89` returns raw `String(e)` in HTTP 500 error body instead of sanitized error message.
- `SEC-024` (LOW): Non-prod hardcoded fallback `ADMIN_SECRET_KEY` in `dev-server.ts:2212`.
- `SEC-025` (LOW): Wildcard `Access-Control-Allow-Origin: *` on media endpoints (`media_player.routes.ts:178`, `video.routes.ts:709,734`).
