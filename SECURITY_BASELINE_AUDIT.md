# SECURITY BASELINE AUDIT — Sovra

**Date:** 2026-12-19
**Repository:** `D:\Sovra` (Git branch `main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`)
**Phase:** Phase 0 (Project Discovery) & Phase 1 (20-Point Baseline Security Audit — Read-Only)
**Scope:** Full monorepo discovery and evidence-based audit prior to implementing Phase 4 security fixes.

---

## 1. Repository & Technology Discovery (Phase 0)

### 1.1 Monorepo Structure
Sovra is a pnpm 12.8.1 / Node.js >=20 (observed Node v24.22.0) monorepo paired with a Go 1.26.0 Layer-1 blockchain node (`chain/`):

- **Frontend / Client Apps (`apps/`):**
  - `apps/sovra-app`: Primary desktop/web SPA client (built via `scripts/build-client-bundle.ts` using esbuild, synchronized to `chain/cmd/sovrad/static`).
  - `apps/sovra-mobile`: Mobile web/React-Native/Android hybrid app (`apps/sovra-mobile/android`).
  - `apps/sovra-admin`: Admin console frontend.
  - `apps/ios`, `apps/twa`: iOS shell and Trusted Web Activity wrapper.
- **Backend Servers & Services:**
  - `scripts/dev-server.ts` (10,801 lines): Primary HTTP/HTTPS monolith server dispatching 39 route modules under `scripts/routes/*.ts` and SSR views under `scripts/views/*.ts` (`scripts/views/index.view.ts`, `layout.view.ts`, `scripts.view.ts`).
  - `services/api/`: Decoupled API server (`server.ts`, `routes/index.ts`, `middleware/{auth,security}.middleware.ts`, `controllers/{auth,wallet,social,chat}.controller.ts`, `storage/shared-security-store.ts`).
  - Workers: `services/moderation-worker`, `services/search`, `services/transcoder`.
- **Shared Packages (`packages/`):**
  - `ai`, `crypto`, `identity` (`AdminSecurityEngine`, RBAC capabilities), `messaging`, `moderation`, `p2p` (`upnp.ts`, `light-client.ts`), `protocol`, `shared`, `social`, `storage` (`cold-peer-fallback.ts`), `ui`.
- **Layer-1 Chain (`chain/`):**
  - Go 1.26.0 (`module github.com/sovra/chain`), `cosmossdk.io/math v1.4.0`, `pebble v1.1.5`, `gorilla/websocket v1.5.3`, `wazero v1.9.0`, `golang.org/x/crypto v0.22.0`, `golang.org/x/term v0.47.0`.
- **Databases & Persistence:**
  - Primary local/single-node store: SQLite WAL (`scripts/database-sqlite.ts`, `scripts/database-moderation.ts`) + legacy JSON snapshot synchronization (`scripts/database-engine.ts`, 21,722 lines).
  - Enterprise multi-replica persistence: PostgreSQL 16 (`pg`, `scripts/storage/sovra-store.ts`) with Row-Level Security (RLS) DDL and Redis 7 (`ioredis`, TLS enforced in `docker/docker-compose.decoupled.yml`).
- **Authentication & Authorization:**
  - Opaque session tokens (`stk_`) and refresh tokens (`rtk_`) with rotation/reuse detection, salted `scrypt(N=16384,r=8,p=1)` PIN and BIP-39 recovery-phrase hashing, RFC 6238 TOTP 2FA, FIDO2 WebAuthn passkeys (`scripts/webauthn-engine.ts`), Ed25519 request signatures (`SOVRA-REQ-V2`), and `AdminSecurityEngine` (`ADMIN_SECRET_KEY`).
- **File Storage & Media Uploads:**
  - Local disk storage under `SOVRA_STORAGE_DIR` (`avatars/`, `covers/`, `reels/`, `hls/`, `storyboards/`), UnixFS/BitSwap P2P storage (`scripts/routes/storage.routes.ts`), external stream proxy (`scripts/routes/media_player.routes.ts`).
- **External Integrations & Webhooks:**
  - Fiat payment rails (`scripts/payments/fiat-gateway.ts`: Stripe, RazorpayX).
  - KYC providers (`scripts/payments/kyc-provider.ts`: Sumsub, Onfido, Stripe Identity).
  - Web Push / VAPID (`scripts/routes/push.routes.ts`) and APNs ES256 JWT (`scripts/routes/enterprise-protocol.routes.ts`).
- **CI/CD & Infrastructure:**
  - `.github/workflows/ci.yml`: Pinned action SHAs, Gitleaks worktree scan, OpenAPI duplicate securitySchemes check, `pnpm audit --prod --audit-level=high`, dependency architecture checks, workspace & root typecheck, ESLint, Go vet/test/build, Vitest suite, production bundle & zero-sourcemap gate, Playwright Chromium E2E, and live PG 16 TLS + Redis 7 TLS integration job.
  - `docker/docker-compose.decoupled.yml`: Enforces Postgres SSL (`ssl=on`, `TLSv1.2`), Redis TLS (`--port 0 --tls-port 6379`), `no-new-privileges:true`, `cap_drop: [ALL]`, loopback-bound host ports (`127.0.0.1:3001`, `127.0.0.1:26657`).

### 1.2 Baseline Dependency Audit & Package Metadata
- `corepack pnpm audit --prod --audit-level=high` (executed 2026-12-19): **No known vulnerabilities found** (exit code 0).
- `package.json`: `"private": true`, `"license": "Apache-2.0"`, `"@types/pg": "^8.23.1"` is already correctly placed in `devDependencies`.

---

## 2. Application Attack-Surface Map

| Surface | Entrypoint / Module | Auth Mechanism | Key Risks Identified |
|---|---|---|---|
| Public Auth / Identity | `scripts/routes/auth.routes.ts`, `scripts/database-engine.ts` | PIN/TOTP/WebAuthn/BIP-39/Session | Unauthenticated `GET /api/user/me` user creation & IDOR, `!securityPinHash` login bypass, `did:sovra:admin*` registration spoofing, `forceSync` PIN bypass, weak `defaultValidateMediaMagicBytes`, TOTP replay & disable gaps, recovery brute force, `Host` header WebAuthn RP spoofing, dummy scrypt `ln=14` timing bug |
| Decoupled API Server | `services/api/src/middleware/auth.middleware.ts`, `services/api/src/routes/index.ts` | Bearer / Cookie / Ed25519 | Cookie-authenticated mutating routes lack CSRF validation |
| Monolith Middleware & Admin | `scripts/dev-server.ts`, `scripts/routes/admin-console.routes.ts` | Cookie / Bearer / `ADMIN_SECRET_KEY` | Weak CSRF check (`X-Forwarded-Host` trusted, arbitrary non-empty `x-csrf-token`, `sec-fetch-site: same-site`), `getClientIp` blindly trusts `X-Forwarded-For[0]`, non-prod hardcoded fallback `adminSecret` |
| Video / HLS / Storyboards / Seeder | `scripts/routes/video.routes.ts` | Mixed (`enforceAuth` + test bypass) | Unauthenticated path traversal in `/api/video[s]/hls/*` & `/api/video[s]/storyboard/*`, missing `nosniff`, unlimited unverified `/api/video/seeder/claim` minting |
| Live Streaming & Tipping | `scripts/routes/live.routes.ts` | Supposedly `enforceAuth` | Unauthenticated financial drain via client-supplied `parsed.senderDid` on `/api/live/stream/tip` |
| Creator Studio | `scripts/routes/studio.routes.ts` | `resolveStudioActor` | `resolveStudioActor` accepts unauthenticated `creatorDid` when `NODE_ENV !== 'production'` and `SOVRA_STRICT_AUTH !== 'true'` without credentials |
| Wallet, Trading & Explorer | `scripts/routes/wallet.routes.ts`, `trading.routes.ts`, `explorer.routes.ts` | `enforceAuth` / `enforceActorOwnership` | `GET /api/wallet/assets?did=...` IDOR; `explorer.routes.ts` offline/missing-contract synthetic commit fallback |
| WebRTC Calls & ZK Proofs | `scripts/routes/call.routes.ts`, `scripts/routes/zk.routes.ts` | `enforceAuth` | `call.routes.ts:943` grants admin privilege on `did.startsWith('did:sovra:admin')`; `zk.routes.ts` lacks auth/ownership on verify/attest |
| Chat Attachments & Media Proxy | `scripts/routes/chat.routes.ts`, `scripts/routes/media_player.routes.ts` | `enforceAuth` / Public proxy | Chat download missing `nosniff` & serves `text/*` inline; media proxy forwards arbitrary upstream `Content-Type` (e.g. `text/html`, `image/svg+xml`) without `nosniff` + `Access-Control-Allow-Origin: *` |
| Web UI / Identity Surfaces | `apps/sovra-app/src/ui/sovra-identity-discovery/*.ts`, `scripts/views/layout.view.ts`, `scripts/views/scripts.view.ts` | Bearer + `localStorage` | Stored/DOM XSS via raw `.innerHTML` across 6 `Sovra*Surface.ts` files and `layout.view.ts` alert banner; `localStorage` stores `sovra_session_token` |
| Outbound Network / P2P | `packages/p2p/src/upnp.ts`, `packages/storage/src/cold-peer-fallback.ts`, `scripts/routes/push.routes.ts` | Server/Node outbound HTTP | SSDP `LOCATION` / `controlUrl` SSRF in `upnp.ts`; unvalidated `fetch(url)` SSRF in `cold-peer-fallback.ts` |
| PostgreSQL Multi-Tenant Store | `scripts/storage/sovra-store.ts` | RLS via `sovra.tenant_did` | Fail-open `USING (NULLIF(current_setting('sovra.tenant_did', true), '') IS NULL OR ...)`, missing `FORCE ROW LEVEL SECURITY`, incomplete table coverage |
| External Webhooks | `scripts/payments/kyc-provider.ts`, `fiat-gateway.ts`, `scripts/routes/wallet.routes.ts` | HMAC signatures | `StripeIdentityKycAdapter` parses timestamp `t` without replay window validation; missing secret rotation arrays; PG-only mode skips KYC idempotency check |
| Spaces / Moderation / Storage | `scripts/routes/spaces.routes.ts`, `jury-moderation.routes.ts`, `storage.routes.ts` | `resolvePrincipal` / `enforceAuth` | Verified auth guards on inspected mutations (`spaces` mutations, `jury` report/defense/policies, `storage` publish/stats/verify/gc/pins) |

---

## 3. Baseline Audit Summary (Pre-Remediation)

Baseline read-only findings before Phase 4 remediation:
- **CRITICAL findings:** 6 (`SEC-001` through `SEC-006`)
- **HIGH findings:** 10 (`SEC-007` through `SEC-016`)
- **MEDIUM findings:** 6 (`SEC-017` through `SEC-022`)
- **LOW / INFO findings:** 3 (`SEC-023` through `SEC-025`)
- **Clean / Passing baselines confirmed:**
  - Parameterized SQL queries: zero dynamic SQL template interpolations in `scripts/storage/`.
  - Structured logging in routes/services: zero raw `console.log`/`warn`/`error` calls found in `scripts/routes/` or `services/api/src/`.
  - Production dependency vulnerabilities: `corepack pnpm audit --prod --audit-level=high` returned zero known vulnerabilities.
  - `scripts/views/index.view.ts:84` and `scripts/views/scripts.view.ts:43`: SSR `hostSessionToken` is hardcoded empty string `''` (no server secret leaked into HTML payload).
  - `docker/docker-compose.decoupled.yml`: Postgres SSL and Redis TLS (`--port 0 --tls-port 6379`) properly configured with required env vars and `cap_drop: [ALL]`.

Detailed per-control evaluation and remediation plans are recorded in `SECURITY_GAP_ANALYSIS.md` and `SECURITY_REMEDIATION_ROADMAP.md`.
