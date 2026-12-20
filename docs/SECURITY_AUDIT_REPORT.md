# SOVRA — DEFENSIVE SECURITY AUDIT REPORT

**Audit Baseline:** `D:\Sovra` (`main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`)  
**Standard:** OWASP Top 10 & OWASP API Security Top 10  
**Scope:** Authentication, Authorization/RBAC, IDOR, CSRF, XSS, File Uploads, Cryptographic Key Boundaries, Rate Limiting, Secrets & Exposure (live-tested against strict `:3097`, `:3098`, `:3099`).

---

## Verified Security Posture Summary

Several Wave 1–4 controls ARE active and verified live in strict mode (`SOVRA_STRICT_AUTH=true`):
- Refresh token rotation and compromised-reuse family revocation (`401`, `isCompromised: true`).
- Client registration balance spoofing rejected (`403 Forbidden`), logout token revocation enforced (`401`).
- Security headers emitted (`Content-Security-Policy`, `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`).
- Strict HTTP `/api/wallet/transfer` atomic concurrency enforcement (`10` succeed, `5` fail for `15 x 10 SOV` against `100 SOV`).
- Zero-vulnerability `pnpm audit --prod`.

However, live defensive testing uncovered **multiple Critical and High exploitable vulnerabilities**:

---

## Security Findings Register (All 11 Mandatory Fields)

### SEC-001
- **Unique issue ID:** `SEC-001`
- **Affected module:** Economy / Staking Engine (`scripts/routes/economy.routes.ts`)
- **Exact file and code location:** `scripts/routes/economy.routes.ts:633-655` (`POST /api/blockchain/staking/mature`)
- **Evidence:** Line 637 calls nullable `resolvePrincipal(req, parsed)` (instead of `enforceAuth`), trusts client-supplied `parsed.asOfTimestampMs` (`line 638`), and computes `const ownerMatch = !principal || u.ownerDid === principal.did` (`line 644`). When called unauthenticated (`!principal`), `ownerMatch` evaluates to **`true` for EVERY user's locked unbonding entry**. Live request in `task-63630` and `phase-live-extra.mjs` (`POST /api/blockchain/staking/mature` with no credentials + `{ asOfTimestampMs: Date.now() + 90*86400*1000 }`) returned **`200 OK`**.
- **Reproduction steps:**
  1. Send `POST /api/blockchain/staking/mature` with NO `Authorization` header or session cookie and JSON `{ "asOfTimestampMs": 1999999999999 }`.
  2. Observe `HTTP 200` executing maturity release loop across all queued users.
- **Business impact:** Any anonymous attacker can bypass 14-day unbonding locks for every staker on the network on demand, collapsing liquidity lock guarantees.
- **Technical impact:** Missing authentication check (`enforceAuth`), inverted `!principal` authorization boolean, and client-controlled clock override (`asOfTimestampMs`).
- **Severity:** **Critical**
- **Recommended fix:** Enforce `enforceAuth(req, res, parsed)` (or admin/cron internal auth), remove client-controlled `asOfTimestampMs` (use server `Date.now()` strictly), and filter strictly by `u.ownerDid === principal.did`.
- **Verification test:** Assert anonymous `POST /api/blockchain/staking/mature` returns `401` and future `asOfTimestampMs` never matures a `completionTime > Date.now()` entry.

### SEC-002
- **Unique issue ID:** `SEC-002`
- **Affected module:** Wallet Balance & Stats API (`scripts/dev-server.ts`)
- **Exact file and code location:** `scripts/dev-server.ts:3931-3960` (`GET /api/wallet/balance`, `GET /api/wallet/stats`)
- **Evidence:** Both endpoints call nullable `resolvePrincipal(req)` and read `const queryDid = url.searchParams.get('did')` (`3933, 3945`) without enforcing authentication or ownership! If `targetUser` is not found (`3936, 3949`), they return **`500.0` SOV**. Live test (`task-63630`): unauthenticated `GET /api/wallet/balance?did=<aliceDid>` returned `200 OK` revealing Alice's live SOV balance (`walletBalanceIdorStatus: 200`), and `GET /api/wallet/balance?did=did:sov:nonexistent_xyz` returned `{ ok: true, balance: 500, balanceSov: 500 }`.
- **Reproduction steps:** Send unauthenticated `GET /api/wallet/balance?did=<victimDid>` and `GET /api/wallet/stats?did=<victimDid>`.
- **Business impact:** OWASP API1 BOLA/IDOR exposing private financial balances and tip/voucher flows of any user on the platform, plus false `500 SOV` balance reporting on unknown DIDs.
- **Technical impact:** Missing `enforceAuth` + `enforceActorOwnership` guard and hardcoded non-zero dev fallback `500.0`.
- **Severity:** **High**
- **Recommended fix:** Enforce `enforceAuth` + `enforceActorOwnership` on `/api/wallet/balance` and `/api/wallet/stats`, and return `404` or `0.0` (never `500.0`) if user record is absent.
- **Verification test:** Assert unauthenticated `GET /api/wallet/balance` returns `401` and User A querying `?did=<UserB>` returns `403`.

### SEC-003
- **Unique issue ID:** `SEC-003`
- **Affected module:** CSRF Protection on Cookie-Authenticated Mutations (`scripts/dev-server.ts` & `scripts/routes/admin-console.routes.ts`)
- **Exact file and code location:** `scripts/dev-server.ts:2821-2857` (`resolvePrincipal`); `scripts/routes/admin-console.routes.ts:64-179` (`createCheckAdminRbac`)
- **Evidence:**
  1. In `dev-server.ts:2825-2833`, any truthy `X-CSRF-Token`, `X-Sovra-CSRF`, or `X-Requested-With` header sets `isSameOriginOrTrusted = true` without verifying the header value against any server-issued token/session secret, AND `secFetchSite === 'same-site'` (`L2829`) is unconditionally trusted. Live exploit (`task-63630`): sending `Cookie: sovra_session_token=...` with `Origin: https://evil.example`, `Sec-Fetch-Site: cross-site`, and forged `X-CSRF-Token: arbitrary_attacker_val` returned **`200 OK`** (`csrfCookieCrossOriginForgedHeaderStatus: 200`), and `Sec-Fetch-Site: same-site` from `https://untrusted-sub.sovra.network` also returned **`200 OK`**.
  2. `createCheckAdminRbac` (`admin-console.routes.ts:74-179`) accepts admin cookies (`sovra_admin_token`, `sovra_session_token`, `sovra_session`) with **zero** `Origin` or `Sec-Fetch-Site` check. Live exploit (`phase-live-extra.mjs`): `POST /api/admin/features/create` with `Cookie: sovra_admin_token=...`, `Origin: https://evil.attacker.example`, `Sec-Fetch-Site: cross-site` bypassed auth & RBAC cleanly and reached SQLite `INSERT` execution (returning `400` SQLite bind error on omitted field rather than `401`/`403`).
- **Reproduction steps:** Replay authenticated cookie with `Origin: https://evil.example`, `Sec-Fetch-Site: cross-site`, and `X-CSRF-Token: anything` on `POST /api/profile/update`, or cross-site admin cookie without CSRF header on `POST /api/admin/features/create`.
- **Business impact:** Allows cross-subdomain / header-injection CSRF attacks and cross-origin CSRF against privileged admin routes (`checkAdminRbac`-only endpoints).
- **Technical impact:** Unvalidated client CSRF header acceptance, permissive `same-site` trust, and omitted CSRF check in `createCheckAdminRbac`.
- **Severity:** **High**
- **Recommended fix:** Bind HMAC-signed per-session CSRF tokens verified server-side, reject `Origin !== allowlist` regardless of arbitrary headers, treat `same-site` as untrusted unless exact origin matches, and invoke shared CSRF verification inside `createCheckAdminRbac`.
- **Verification test:** Assert cookie mutation with cross-site `Origin` + arbitrary `X-CSRF-Token` fails `403`, and admin cookie mutation with cross-site `Origin` returns `403`.

### SEC-004
- **Unique issue ID:** `SEC-004`
- **Affected module:** Media Upload Magic-Byte Validation (`scripts/dev-server.ts`, `scripts/routes/video.routes.ts`, `scripts/routes/chat.routes.ts`)
- **Exact file and code location:** `scripts/dev-server.ts:2581-2584` (`validateMediaMagicBytes`), `scripts/dev-server.ts:5162-5195` (`/api/feed/create`)
- **Evidence:**
  1. `validateMediaMagicBytes()` contains a fallback branch at `2582-2584`: `if (declaredMime && (declaredMime === 'video/mp4' || declaredMime === 'video/webm' || declaredMime.startsWith('video/'))) return { valid: true, detectedMime: declaredMime };`. Any payload that does not start with `<script`, `<?php`, `#!/bin`, `<html>`, `MZ`, or `ELF` passes as valid video! Live exploit (`phase-live-extra.mjs`): `POST /api/media/upload` with `mimeType: 'video/mp4'` and raw JavaScript string `'alert(document.domain)//not_real_mp4_bytes'` returned **`200 OK`** (`cid: bafkreihy3...`) and wrote `exploit.mp4` (`42` bytes) to disk.
  2. `POST /api/feed/create` (`dev-server.ts:5162-5195`) decodes `parsed.mediaImage` and `parsed.mediaVideo` base64 strings directly to disk without invoking `validateMediaMagicBytes` at all! Live exploit (`task-63630`): `POST /api/feed/create` with base64 `<svg onload=alert(1)>` as `mediaImage` returned **`200 OK`**.
- **Reproduction steps:** Upload arbitrary text or SVG/JS payload via `POST /api/media/upload` with `mimeType: 'video/mp4'`, or `POST /api/feed/create` with `mediaImage`.
- **Business impact:** Allows malicious polyglot/corrupt or XSS-bearing payloads (`image/svg+xml`, HTML snippets) to be ingested into content-addressed storage and distributed over P2P/HTTP.
- **Technical impact:** Bypassable magic-byte validator and unvalidated base64 ingest endpoint.
- **Severity:** **High**
- **Recommended fix:** Delete the fallback acceptance branch at `dev-server.ts:2582-2584`, strictly require valid ISO BMFF `ftyp` / WebM EBML magic headers for video, and enforce `validateMediaMagicBytes` inside `/api/feed/create`.
- **Verification test:** Assert `POST /api/media/upload` (`video/mp4` with ASCII JS text) returns `400`, and `POST /api/feed/create` with SVG payload returns `400`.

### SEC-005
- **Unique issue ID:** `SEC-005`
- **Affected module:** Direct Messaging Rest Encryption Key Derivation (`scripts/database-sqlite.ts`, `scripts/database-migrations.ts`)
- **Exact file and code location:** `scripts/database-sqlite.ts:2739-2749` (`createChatMessage`), `scripts/database-migrations.ts:738-745` (`010_e2ee_encrypted_chat_messages`)
- **Evidence:**
  1. When plaintext falls back in `createChatMessage()`, SQLite derives the AES-256-GCM key as `crypto.createHash('sha256').update('SOVRA_MSG_SEAL|' + (msg.threadId || 'thread')).digest()` (`line 2740`) — deterministic SHA-256 over a public constant string and `threadId` (`didA:didB`), using zero secret key or KMS entropy.
  2. Migration `010` (`database-migrations.ts:741`) sets `is_e2ee = 1` and copies raw `hex(text)` unencrypted plaintext into `ciphertext_hex`.
- **Reproduction steps:** Inspect `sovra-social.sqlite` `direct_messages` rows or derive `sha256('SOVRA_MSG_SEAL|' + thread_id)` to decrypt server-sealed rows offline.
- **Business impact:** False cryptographic confidentiality claims (`privacyData` states all DMs are X25519 E2EE) expose user private chats to trivial key recovery.
- **Technical impact:** Keyless deterministic symmetric encryption violates OWASP A02 Cryptographic Failures.
- **Severity:** **Critical**
- **Recommended fix:** Reject plaintext DM persistence at API boundaries or seal fallback envelopes using an HSM/KMS-backed AEAD key (never deterministic public hash strings), and remove misleading `is_e2ee = 1` flags from unencrypted/hex-encoded legacy rows.
- **Verification test:** Inspect stored DB ciphertext after `/api/chat/send` and assert `threadId`-derived key cannot decrypt stored payload.

### SEC-006
- **Unique issue ID:** `SEC-006`
- **Affected module:** Public Telemetry & Node Status Information Disclosure (`scripts/routes/operator.routes.ts`, `scripts/cloudflare-url.txt`)
- **Exact file and code location:** `scripts/routes/operator.routes.ts:179-231`, `scripts/cloudflare-url.txt:1`
- **Evidence:** Unauthenticated `GET /api/status` on `:3099` (`NODE_ENV=production`, `task-63630`) returned internal OS filesystem temp path (`database.path: "C:\\Users\\alamr\\AppData\\Local\\Temp\\..."`), internal host LAN IP (`lanIp: "192.168.100.7"`), device key, libp2p listen port, system CPU/RAM metrics, and a hardcoded repo file URL (`cloudflareUrl: "https://mariah-adjust-insulation-beatles.trycloudflare.com"` read from `scripts/cloudflare-url.txt`). Also note `database.tablesCount` inaccurately reported `14` while SQLite holds `63` tables.
- **Reproduction steps:** Send unauthenticated `GET /api/status` in production mode.
- **Business impact:** Leaks server directory layout, internal network topology, host LAN IPs, and stale tunnel URLs for reconnaissance.
- **Technical impact:** Missing public vs operator redaction on `/api/status` + committed dev tunnel file loaded unconditionally in production.
- **Severity:** **Medium**
- **Recommended fix:** Return only `{ ok: true, status: 'online' }` on unauthenticated `/api/status`, gate full path/LAN/peer diagnostics behind admin/metrics authentication, and remove `scripts/cloudflare-url.txt` fallback in production.
- **Verification test:** Assert unauthenticated `GET /api/status` in `NODE_ENV=production` omits `database.path`, `lanIp`, `httpUrl`, and `cloudflareUrl`.

### SEC-007
- **Unique issue ID:** `SEC-007`
- **Affected module:** Client DOM XSS Sinks (`scripts/views/scripts.view.ts`)
- **Exact file and code location:** `scripts/views/scripts.view.ts:7493, 7682, 4408`
- **Evidence:** Lines `7493` and `7682` concatenate raw `err.message` directly into HTML via `listEl.innerHTML = '<div ...>Failed to load conversations: ' + err.message + ...'` without passing through `escapeHtmlClient()`, while surrounding handlers properly escape.
- **Reproduction steps:** Inject an API error JSON containing HTML markup in `err.message` returned to conversation/message loaders.
- **Business impact:** Potential DOM XSS if server/proxy error payload contains unescaped markup (partially mitigated by prod CSP `script-src 'self'`, unless inline/attribute vector executes or dev CSP is active).
- **Technical impact:** Inconsistent HTML escaping across client DOM template string sinks.
- **Severity:** **Medium**
- **Recommended fix:** Wrap all dynamic error strings and tab labels with `escapeHtmlClient(...)` or assign `.textContent`.
- **Verification test:** Return `{ error: '<img src=x onerror=alert(1)>' }` from `/api/chat/contacts` and verify rendered DOM treats payload as literal text.

### SEC-008
- **Unique issue ID:** `SEC-008`
- **Affected module:** Nginx Reverse Proxy CSP / TLS Mismatch (`docker/nginx.conf`)
- **Exact file and code location:** `docker/nginx.conf:63-74`
- **Evidence:** Listens solely on plain HTTP port `80` (`listen 80;`) while emitting `Strict-Transport-Security` header AND setting static `Content-Security-Policy "default-src 'self'; script-src 'self'; ..."` — blocking inline scripts and `onclick="..."` handlers rendered by `scripts/views/layout.view.ts` and `index.view.ts` (since `injectCspNonce` exists only on `dev-server.ts`).
- **Reproduction steps:** Inspect `docker/nginx.conf:64-74` and compare with inline event handlers in `scripts/views/layout.view.ts:10258`.
- **Business impact:** Deploying `docker-compose.decoupled.yml` + `nginx.conf` breaks interactive UI buttons in modern browsers via CSP violations.
- **Technical impact:** Proxy security headers overwrite upstream nonce-based CSP and omit TLS termination (`listen 443 ssl`).
- **Severity:** **Medium**
- **Recommended fix:** Do not override upstream nonce CSP statically in Nginx (or remove inline scripts/handlers first) and configure TLS termination before sending HSTS.
- **Verification test:** Load homepage behind Nginx in headless browser with zero CSP script console errors.

### SEC-009
- **Unique issue ID:** `SEC-009`
- **Affected module:** Unauthenticated / Guest Fallback in Modular API (`services/api/src/routes/index.ts`, `auth.controller.ts`)
- **Exact file and code location:** `services/api/src/routes/index.ts:52-55`; `services/api/src/controllers/auth.controller.ts:245-276`
- **Evidence:** `GET /api/user/me` executes `authController.handleGetMe` using optional `authenticate(req)` instead of `requireAuth`, and when unauthenticated returns `200 OK` with `{ ok: true, authenticated: false, user: { did: 'did:sovra:guest_observer', role: 'guest' } }` plus external Dicebear avatar URL `https://api.dicebear.com/7.x/identicon/svg?seed=guest`.
- **Reproduction steps:** Call `GET /api/user/me` unauthenticated against `services/api/src/server.ts`.
- **Business impact:** Confuses client auth state and leaks third-party tracker/CDN avatar requests (`dicebear.com`) violating zero-third-party tracking policy.
- **Technical impact:** Violates fail-closed authentication expectations and CSP external dependency minimization.
- **Severity:** **Medium**
- **Recommended fix:** Require valid session auth on `/api/user/me` (returning `401`) or return clean `{ ok: false, authenticated: false }` with zero external URLs.
- **Verification test:** Request `GET /api/user/me` unauthenticated and assert `401 Unauthorized`.

### SEC-010
- **Unique issue ID:** `SEC-010`
- **Affected module:** Raw Unscrubbed Error Logging & Unpinned Loopback PoW / Rate-Limit Bypass Risk
- **Exact file and code location:** `scripts/dev-server.ts:2154-2158, 3387-3398`; `scripts/routes/admin-console.routes.ts:2193`; `scripts/routes/auth.routes.ts:126-152`
- **Evidence:** `ProductionLogger` (`scripts/env-validator.ts:175-261`) is not imported or called in `scripts/dev-server.ts` or any file in `scripts/routes/*.ts`; uncaught exceptions (`2154-2158`) dump raw `err.stack` via `console.error`, bypassing `scrubSecrets()`. In `auth.routes.ts:139, 149-151`, loopback IP requests (`127.0.0.1`) increase registration throttle from `10` to `5000/hr` and skip PoW unless `SOVRA_REQUIRE_POW=true` — dangerous if `SOVRA_TRUST_PROXY` trusts forwarded loopback/reverse-proxy misconfigurations (`dev-server.ts:3357-3379` sets `clientIp` from `X-Forwarded-For` when reverse proxy runs on localhost!).
- **Reproduction steps:** Check `Select-String -Path scripts\*.ts, scripts\routes\*.ts -Pattern 'logger'` (`step/63556`); observe zero route/server consumers of `ProductionLogger`.
- **Business impact:** Potential stack-trace/credential disclosure in log aggregators and PoW/rate-limit relaxation if reverse proxy forwards spoofable client IPs or sits on loopback.
- **Technical impact:** Disconnected log-scrubbing utility and fragile loopback exemption logic.
- **Severity:** **Medium**
- **Recommended fix:** Route all `dev-server.ts` and `routes/*.ts` logging through `ProductionLogger` (`logger`), enforce PoW by explicit config (`SOVRA_DISABLE_POW !== 'true'` in dev only) rather than loopback IP heuristics, and require explicit trusted proxy CIDRs.
- **Verification test:** Confirm injected `stk_...` token in error logs is masked `[REDACTED]` via `ProductionLogger`, and PoW runs for all registration requests in `NODE_ENV=production` even via localhost reverse proxy.

### SEC-011
- **Unique issue ID:** `SEC-011`
- **Affected module:** KYC Enforcement Gap on Fiat/Bridge Gating (`wallet.routes.ts`, `sovra-store.ts`)
- **Exact file and code location:** `scripts/routes/wallet.routes.ts:765-795`; `scripts/storage/sovra-store.ts:862-881`
- **Evidence:** Even with `NODE_ENV=production` (`strictKyc = true`), `bridge_transfers` daily cap calculation calls `store.getDailyBridgeSov(callerDid)`, which fails SQL execution (`no such column: amount_sov`) and returns `0` (`task-63630` confirmed `seededCompletedBridgeSov: 9999 -> reportedDailyBridgeSov: 0`). Additionally, KYC review/tier assignment flows in sandbox mode lack third-party identity document verification integration.
- **Reproduction steps:** Submit KYC Tier 1 approval on sandbox/local store and exceed `dailyBridgeMaxSov` via bridge transfers; observe cap never trips on SQLite.
- **Business impact:** Regulatory AML/KYC transfer limits can be bypassed indefinitely without cap detection.
- **Technical impact:** Silent SQL exception catch masks broken daily aggregation query.
- **Severity:** **Critical**
- **Recommended fix:** Fix `getDailyBridgeSov()` SQLite query to sum `CAST(amount AS REAL)` on `status != 'FAILED'`, fail closed (`throw` / reject) instead of returning `0` on SQL errors, and require cryptographic/provider-signed KYC attestations in production.
- **Verification test:** Insert `9999 SOV` bridge row into SQLite and assert `getDailyBridgeSov()` returns `9999` and subsequent bridge exceeding Tier cap returns `403 KYC_TIER_LIMIT_EXCEEDED`.
