# Sovra Protocol — API Security Audit

**Date:** 2026-12-06  
**Entrypoints Covered:** [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts), `scripts/routes/*.routes.ts`, [services/api/src/server.ts](file:///D:/Sovra/services/api/src/server.ts), [nginx.conf](file:///D:/Sovra/docker/nginx.conf)

---

## 1. Security Headers, CORS & CSRF Protection

### 1.1 Live Localhost Security Headers Verified (`http://127.0.0.1:3001/healthz`)
Probed after final edits against running `dev-server.ts`:
- `X-Frame-Options: SAMEORIGIN`
- `X-Content-Type-Options: nosniff`
- `Content-Security-Policy`:
  `default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https:; media-src 'self' blob: data: https:; connect-src 'self' ws: wss: https: http: stun: turn: turns:; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; report-uri /api/security/csp-report; report-to default;`
- Reverse Proxy ([nginx.conf](file:///D:/Sovra/docker/nginx.conf)):
  - Added `Strict-Transport-Security` header for HTTPS termination.
  - Explicitly blocked sensitive CometBFT P2P/unsafe RPC endpoints (`/rpc/dial_peers`, `/rpc/dial_seeds`, `/rpc/unsafe_`).

*Observation on CSP:* Inline script/style allowances (`'unsafe-inline'`, `'unsafe-eval'`) remain active to preserve legacy inline UI/PWA bundles tested in `test:fast` and `adversarial-phase36-remediation.test.ts` (which specifically validates CSP functionality compatibility). Strict object blocking (`object-src 'none'`), framing constraints (`frame-ancestors 'self'`), and CSP violation telemetry (`/api/security/csp-report`) are active.

### 1.2 CORS & CSRF Controls
- Centralized CORS helper [route-security.ts](file:///D:/Sovra/scripts/routes/route-security.ts) (`resolveCorsOrigin`, `buildCorsHeaders`, `handleSecureCorsPreflight`, `sendSecureJson`) replaces ad-hoc origin reflection on protected route controllers and avoids credentials on untrusted origins.
- Tightened CSRF Origin verification in [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts) to accept `originUrl.host === hostHeader || Boolean(resolveCorsOrigin(origin))`, removing blind trusts on `*.trycloudflare.com` and arbitrary IPv4/IPv6 addresses via `net.isIP`.
- Verified by `tests/security/phase12-cors-validation.test.ts` (10/10 passed).
- *Documented Exceptions:* Static scan identified `Access-Control-Allow-Origin: *` on intentionally public read-only media/HLS segments (`media.routes.ts`, `media_player.routes.ts`, `video.routes.ts`), ActivityPub/WebFinger federation (`enterprise-protocol.routes.ts`), and `dev-server.ts:5626`.

---

## 2. Input Validation, XSS, SSRF & Content Handling

1. **Bounded Request Body Parsing:** Route controllers read payloads via bounded body readers (e.g., 64 KiB JSON limits on studio/push/jury routes), preventing unbounded JSON memory exhaustion.
2. **Stored / Attachment XSS Controls:**
   - [chat.routes.ts](file:///D:/Sovra/scripts/routes/chat.routes.ts) blocks inline browser execution of `.svg`, `text/html`, and `application/xml` chat attachments by serving them with `Content-Disposition: attachment` and sanitized filenames.
   - SSR routes apply HTML escaping, verified alongside moderation quarantine in `tests/security/phase16-sanitization-quarantine.test.ts` (14/14 passed).
3. **SSRF Protections:**
   - [push.routes.ts](file:///D:/Sovra/scripts/routes/push.routes.ts) enforces `assertSafePushTargetUrl` on caller-supplied WebPush and UnifiedPush `endpointUrl` targets: resolves DNS, rejects private/RFC1918/loopback (in production)/link-local/metadata IP ranges, and requires `https:` in production.
   - `tests/security/target_c_media_proxy_ssrf_hardening.test.ts` (5/5 passed) confirms SSRF hardening on media proxy logic.
4. **Error Hygiene & Production Flags:**
   - [route-security.ts](file:///D:/Sovra/scripts/routes/route-security.ts) exports `sanitizeErrorMessage`.
   - [services/api/src/server.ts](file:///D:/Sovra/services/api/src/server.ts#L686) suppresses stack traces when `NODE_ENV === 'production'`.
   - `isBenchmarkMode` and `isTestMode` in [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts) are explicitly disabled when `NODE_ENV === 'production'`.
   - Production build ([dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts), [build-mobile-bundle.ts](file:///D:/Sovra/apps/sovra-mobile/build-mobile-bundle.ts)) disables sourcemap emission.

---

## 3. Rate Limiting & Replay Protection

- **Token-Bucket & Persistent Throttling:** Finance, storage, login, and PIN recovery paths apply token-bucket rate limiting and persistent SQLite throttle state surviving restarts (`adversarial-phase35-remediation.test.ts` 14/14 passed) and immune to 50,000-row table flooding eviction (`adversarial-phase36-remediation.test.ts` 7/7 passed).
- **Multi-Replica Shared Security Store:** [shared-security-store.ts](file:///D:/Sovra/services/api/src/storage/shared-security-store.ts) uses Redis (`REDIS_URL`) when configured or SQLite/memory fallback for distributed rate limiting and nonce replay deduplication (`phase12-distributed-security-store.test.ts` 7/7 passed).
- **Financial & Bridge Replay Prevention:**
  - Welcome gas voucher redemption and bridge settlement state machines enforce idempotency and conflict rejections (`409`) across voucher/invoice replay attempts (`target_a_wallet_voucher_hardening.test.ts` 4/4, `target_multichain_bridge_settlement.test.ts` 10/10, `enterprise-protocol.routes.ts` Lightning `verify-payment`).

---

## 4. API Route Verification Note

Automated regex static mapping (`route-auth-map.mjs`) initially flagged 64 lines in `admin-console.routes.ts` and 23 in `studio.routes.ts` because it only scanned 20 lines locally below `url.pathname ===`. Manual code inspection and live Vitest suites confirm:
- `admin-console.routes.ts` enforces both the router-level `/api/admin/` + `/api/backup/` gate (except `/api/admin/login`) and `enforceAdminPerm` RBAC helpers.
- `studio.routes.ts` enforces `resolveStudioActor` across the 17 studio/channel write handlers (all `full-security-hardening.test.ts`, `creator-studio-flagship.test.ts`, and `creator-studio-parity.test.ts` tests pass).
- Intentionally unauthenticated public write routes include user login/registration/recovery initiation, CSPRNG client error/CSP telemetry (`/api/security/csp-report`), and external ActivityPub federation `/users/:id/inbox` or HMAC-signed fiat payment webhooks (`wallet.routes.ts` — which validate cryptographic signatures in production).
