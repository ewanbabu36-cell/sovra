# PHASE 8 — BASELINE FORENSIC REPORT (Sovra)

**Date:** 2026-12-20  
**Repository:** `D:\Sovra`  
**Phase 8 Branch:** `phase8/security-certification` (created non-destructively from `main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`)  
**Initial Dirty Working Tree:** `407` entries (`242` modified, `1` deleted [`apps/sovra-mobile/android/app/src/main/assets/bundle.js.map`], `164` untracked) — **preserved intact**.  
**Tags Present:** `audit-pqc-zk-baseline`, `backup/dc0ab30-pre-phase2`, `baseline-god-level-audit`, `phase1-baseline-start`, `phase1-remediation-complete`, `pre-remediation-phase2`, `pre-remediation-phase3`  
**Prior Baseline Reports Audited:** `SECURITY_BASELINE_AUDIT.md`, `SECURITY_GAP_ANALYSIS.md`, `SECURITY_REMEDIATION_ROADMAP.md`, `SECURITY_IMPLEMENTATION_REPORT.md`, `SECURITY_TEST_EXECUTION_REPORT.md`, `SECURITY_INDEPENDENT_VERIFICATION.md`, `SECURITY_REMAINING_RISKS.md`, `SECURITY_FINAL_CERTIFICATION.md`.

---

## 1. Host & Toolchain Forensic Snapshot

| Component | Verified Value | Availability / Notes |
|---|---|---|
| CPU | `11th Gen Intel(R) Core(TM) i3-1115G4 @ 3.00GHz` | `2` cores / `4` threads |
| RAM | `7.79 GB` total (`0.91 GB`–`1.08 GB` free at snapshots) | Memory/CPU contention affects parallel Vitest bursts |
| Node.js (System) | `v24.19.0` (`openssl: 3.5.7`) at `C:\Program Files\nodejs\node.exe` | **MUST prepend** to `PATH` (Electron `node.cmd` reports `ossl: 0.0.0`) |
| Package Manager | `pnpm 12.8.1` (`corepack pnpm`) | Root `LICENSE` = Apache-2.0 (`8,780` bytes); `package.json`: `"private": true`, `"license": "Apache-2.0"` |
| Go Toolchain | `go1.27.4 windows/amd64` (`chain/go.mod`: `go 1.26.0`) | 4 stdlib vulns fixed in `go1.27.5` |
| Python | `3.14.7` | Present |
| Security Scanners (Win) | `gitleaks` (WinGet), `govulncheck` (`C:\Users\alamr\go\bin\govulncheck.exe`) | **Prior report incorrectly claimed neither was installed locally** |
| Android Tools (Win) | `jdk-25.0.5.10002-hotspot`, `adb` (`D:\Self-X\tools\platform-tools\adb.exe`) | `0` devices attached; `gradle` not on `PATH` |
| Missing on Windows | `docker`, `kubectl`, `helm`, `openssl`, `psql`, `redis-cli` | External infra / Linux CI required for Docker/K8s/WAN |
| WSL2 `Ubuntu-24.04` | `openssl`, `psql`/`postgresql-16` (`16.16`), `redis-server`/`redis-cli` (`7.0.15`) | Missing `docker`, `kubectl`, `gcc`, `pkg-config`, `softhsm2-util`, `gitleaks`, `govulncheck` |
| CI Workflows | `.github/workflows/ci.yml`, `mobile-release.yml`, `production-release.yml` | Found Redis ACL bug in `ci.yml:117` (fixed in Phase 8) |

---

## 2. Independent Claim-Verification Matrix (`SEC-001` through `SEC-026`)

Verification Legend: **Locally Tested** = code inspected + automated test executed; **Live Infra Verified** = executed against live PostgreSQL 16.16 TLS + Redis 7.0.15 TLS; **Partial / Remediated in Phase 8** = gap found in Phase 8 audit and fixed.

| Finding ID | Prior Report Claim | Actual Code Verified | Test Evidence | Reproduced Gap? | Phase 8 Status | Phase 8 Remediation |
|---|---|---|---|---|---|---|
| `SEC-001` | Path traversal blocked + `nosniff` in `video.routes.ts` | `decodeURIComponent`, strict segment regex, `statSync().isFile()`, `X-Content-Type-Options: nosniff` confirmed | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-002` | Live tip requires `enforceAuth` & rejects mismatched `senderDid` | `scripts/routes/live.routes.ts:298-305` verifies `ctx.enforceAuth(req, res, parsed)` and `parsed.senderDid !== principal.did` → `403` | `twenty_point_security_remediation.test.ts` PASS | Dead helper `resolveAuthenticatedActorDid` (`L36-48`) noted | Locally tested | Code hygiene note only |
| `SEC-003` | PIN-less login fails closed; `scrypt` work equalized | `scripts/database-engine.ts` (`securityPinHash`, `webauthnVerified`, `scrypt`) confirmed | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-004` | `/api/user/me` enforces auth & stops auto-provisioning | `scripts/routes/auth.routes.ts` (`enforceAuth`, no auto-create) confirmed | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-005` | `/api/video/seeder/claim` requires auth, Ed25519 receipt, `5.0 SOV` cap, replay guard | `scripts/routes/video.routes.ts` confirmed | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-006` | Reserved DID prefix block + role-only admin check + no `forceSync` bypass | `scripts/routes/auth.routes.ts` (`network_treasury`, `forceSync`), `call.routes.ts` confirmed | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-007` | `timingSafeEqual` CSRF double-submit check in `dev-server.ts`, `admin-console.routes.ts`, `services/api` | Validators existed, **BUT `sovra_csrf` cookie was NEVER issued** anywhere on login/register/admin-login! | New `phase8-csrf-and-bff-cookies.test.ts` PASS (`4/4`) | **YES — Real Gap** | **Remediated in Phase 8 & locally tested** | Issued 32-byte random `sovra_csrf` (`SameSite=Strict`, non-`HttpOnly`, `Secure` on HTTPS/prod) on all session creation/rotation routes & cleared on logout |
| `SEC-008` | XSS escaping in 6 identity surfaces, `layout.view.ts`, `media_player.routes.ts` (`415` + `nosniff`) | `htmlEscape.ts` (`escapeHtml`, `sanitizeImageUrl`, `escapeJsAttrArg`) + `media_player.routes.ts` confirmed | Code check + `prod-build` + Playwright PASS | No | Locally tested | None |
| `SEC-009` | Magic-byte fail-closed + chat attachment `nosniff`/`attachment` | `auth.routes.ts` (`25504446`, `ftyp`), `chat.routes.ts` (`nosniff`, `attachment`) confirmed | Code check + prior suite | No | Locally tested | None |
| `SEC-010` | SSRF guards in `upnp.ts` & `cold-peer-fallback.ts` | `isSafeUpnpLanUrl`, `169.254` block, `isSafeExternalFetchUrl`, `redirect: 'manual'` confirmed | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-011` | Auth + ownership on `GET /api/wallet/assets` and ZK routes | `wallet.routes.ts` & `zk.routes.ts` (`enforceAuth`, `enforceActorOwnership`) confirmed | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-012` | `getClientIp()` ignores spoofed `XFF` unless `SOVRA_TRUST_PROXY=true` | `scripts/dev-server.ts` confirmed | Code check | No | Locally tested | None |
| `SEC-013` | TOTP replay guard + disable step-up + WebAuthn RP allowlist | `verifyTotpCodeWithStep`, `totpLastUsedStep`, `SOVRA_ALLOWED_RP_IDS` confirmed | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-014` | Studio mutating routes enforce auth & ownership | `resolveStudioActor` + `enforceActorOwnership` in `studio.routes.ts` confirmed | Code check | No | Locally tested | None |
| `SEC-015` | PG Migration v3 fail-closed RLS + `withTenantContext()` | Confirmed in `scripts/storage/sovra-store.ts` **AND live-verified on PG 16.16 TLS 1.3** | `verify-live-pg-redis-tls.ts` (`PG-03`, `PG-04` PASS) | **YES — `verify-live-pg-redis-tls.ts` was stale (`v1/v2` only & un-scoped insert hit `42501`)** | **Live infra verified (after Phase 8 verifier fix)** | Updated `PG-03` & `PG-04` to assert v3 fail-closed denials (`42501` un-scoped/cross-tenant insert, `0` un-scoped select) |
| `SEC-016` | Stripe replay timestamp + rotation arrays across 5 webhook adapters + recovery throttle | `WEBHOOK_SECRET_ROTATION`, `StripeIdentityKycAdapter` confirmed | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-017` | Avatar/cover traversal guard + `nosniff` | `auth.routes.ts` (`path.resolve`, `nosniff`) confirmed | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-018` | dApp fallback HTML escaping | `dapp.routes.ts` confirmed | Code check | No | Locally tested | None |
| `SEC-019` | Dummy scrypt hash `$scrypt$n=16384,r=8,p=1$` | `scripts/database-engine.ts` confirmed | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-020` | Social recovery guardian signature bound to `targetDid` | `scripts/routes/auth.routes.ts` confirmed | Code check | No | Locally tested | None |
| `SEC-021` | Explorer removes synthetic local commit fallback in prod/strict (`503`) | `scripts/routes/explorer.routes.ts` confirmed | Code check | No | Locally tested | None |
| `SEC-022` | Transitional `localStorage` fallback (not removed) | **Undercounted in prior report (`124` vs actual `217` auth/token refs incl. `15` in `admin-console.ts` + non-`HttpOnly` `document.cookie` overwrite + `sovra_lock_pin` plaintext default `'1234'`)** | `phase8-csrf-and-bff-cookies.test.ts` PASS | **YES — Real Gap** | **Partially remediated (admin + 6 identity surfaces = `0` refs); `scripts.view.ts` remains open (`RISK-004`)** | Removed JS token storage & `document.cookie` overwrite from `admin-console.ts` + all 6 identity surfaces |
| `SEC-023` | Storage HTTP 500 errors sanitized | `storage.routes.ts` uses `sanitizeErrorMessage` | `twenty_point_security_remediation.test.ts` PASS | No | Locally tested | None |
| `SEC-024` | Admin console removes static fallback secret & pre-filled UI key | `admin-console.ts` + `dev-server.ts` confirmed | `twenty_point_security_remediation.test.ts` PASS | **Found predictable `'stk_' + Date.now()` in `auth.routes.ts:550,653,2329`** | **Remediated in Phase 8 & locally tested** | Replaced WebAuthn fallback with fail-closed `401` and device-link token with pure CSPRNG |
| `SEC-025` | Public media CORS non-credentialed + `nosniff` | `video.routes.ts` confirmed | Code check | No | Locally tested | None |
| `SEC-026` | SQLite `users` table persists PIN/TOTP/recovery columns | `database-sqlite.ts` (`security_pin_hash`, `totp_secret`, `totp_last_used_step`, `recovery_phrase_hash`, `updateUserAuthCredentials`) confirmed | Code check | No | Locally tested | None |

---

## 3. Additional Phase 8 Forensic Findings (Missed by Prior Reports)

1. **`P8-FIND-001` (HIGH):** `chain/scripts/scrub-compromised-keys-history.ps1:15` listed `validator-4.key.json` instead of actual `chain/mytestnet/node4/validator.key.json` (which was touched by **3 commits**: `9bc310b`, `50b9c46`, `c40011b`). **FIXED** in script (dry-run verified; `-Execute` NOT run).
2. **`P8-FIND-002` (HIGH):** `govulncheck ./...` **was** installed locally and exited `3` with **5 reachable vulnerabilities** (`GO-2026-6865` in `klauspost/compress@v1.17.7` — **FIXED** by upgrading to `v1.20.2`; plus 4 Go stdlib `1.27.4` vulns `GO-2026-7052/7051/7049/7038`, fixed in `go1.27.5`).
3. **`P8-FIND-003` (HIGH):** `sovra_csrf` cookie was validated by 3 servers but **never issued** on any login/register/admin-login route. **FIXED** in `auth.routes.ts` and `admin-console.routes.ts`.
4. **`P8-FIND-004` (HIGH):** `scripts/admin-console.ts:7220-7222` overwrote the server's `HttpOnly` session cookies with JS-writable non-`HttpOnly` `document.cookie` AND persisted admin tokens in `sessionStorage`/`localStorage`. **FIXED**.
5. **`P8-FIND-005` (HIGH):** `.github/workflows/ci.yml:117` granted Redis user `sovra_sec` `+@all`, which would fail `REDIS-01`'s `FLUSHALL` denial test in CI. **FIXED** (`+@all -@dangerous`).
6. **`P8-FIND-006` (MEDIUM):** `scripts/views/scripts.view.ts` stores `sovra_lock_pin` in plaintext `localStorage` with default `'1234'` (`L14487`, `L14600`, `L14866`). Open (`RISK-004`).
7. **`P8-FIND-007` (HIGH — WebAuthn/Device-Link):** `scripts/routes/auth.routes.ts:550,653` fell back to `'stk_' + Date.now()` and `L2329` prepended `Date.now()` to device-link tokens. **FIXED** (fail-closed `401` + pure CSPRNG).
8. **`P8-FIND-008` (MEDIUM — Infra):** `docker/docker-compose.decoupled.yml:129` uses plaintext `http://validator-0:26657`; workers/gateway/storage-node lack `cap_drop: [ALL]` & `no-new-privileges:true`; mutable tags (`postgres:16-alpine`, `redis:7-alpine`, `nginx:alpine`) lack `@sha256:` digests; `deploy/kubernetes/sovra-node.yaml` `NetworkPolicy` lacks `Egress` rules and `from:` selector on `sovra-api-netpol`. Open (`RISK-002`).
9. **`P8-FIND-009` (LOW — Hygiene):** Temp test directories (`.sovra-test-modernization-*`, `.test-drill-*`, `test_tmp_insta_*`) persist in repo root (gitignored).
