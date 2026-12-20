# SOVRA — API SURFACE, CONTRACT & DOCUMENTATION AUDIT

**Audit Baseline:** `D:\Sovra` (`main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`)  
**Scope:** Route handlers across `scripts/dev-server.ts`, `scripts/routes/*.routes.ts`, `services/api/src/`, rate limiting, pagination, validation, versioning, idempotency, timeouts, error formatting, and `docs/api/openapi.json`.

---

## API Surface Inventory

- **Main Runtime (`scripts/dev-server.ts` + `scripts/routes/*.ts`):** Contains **`782`** route conditional checks (`Select-String` count, `step/63551`), implementing `250+` distinct HTTP endpoints across auth, wallet, trading, economy, DePIN, quadratic voting, ZK, video/HLS/WHIP/WHEP, chat, calling, moderation/jury, admin, and operator telemetry.
- **Decoupled Service (`services/api/src/routes/index.ts`):** Implements exactly **`17`** REST routes matching the prototype gateway.
- **OpenAPI Spec (`docs/api/openapi.json`):** Documents **`17`** paths (`916` lines), leaving **`>90%` of the production monolith API completely undocumented**, and even among those 17 paths, `/api/auth/register` documents HTTP `201` whereas runtime `auth.routes.ts:250` returns HTTP `200`.

---

## API Findings Register (All 11 Mandatory Fields)

### API-001
- **Unique issue ID:** `API-001`
- **Affected module:** OpenAPI Specification & Contract Alignment (`docs/api/openapi.json`)
- **Exact file and code location:** `docs/api/openapi.json:1-916` vs `scripts/dev-server.ts` & `scripts/routes/*.ts` (`782` route checks)
- **Evidence:** `docs/api/openapi.json` enumerates `17` paths (`/api/auth/{register,login,logout}`, `/api/user/me`, `/api/wallet/{balance,transfer,transactions}`, `/api/posts*`, `/api/chat/*`, `/api/status`, `/api/alerts/active`). It omits all primary routes in `scripts/routes/*.ts` (`/api/user/register`, `/api/user/refresh`, `/api/feed/*`, `/api/blockchain/*`, `/api/trading/*`, `/api/media/*`, `/api/videos/*`, `/api/admin/*`), incorrectly marks `/api/auth/register` as returning `201` instead of `200`, and omits required headers (`X-CSRF-Token`, `X-Idempotency-Key`, `X-Sovra-Signature`).
- **Reproduction steps:** Count paths in `docs/api/openapi.json` (`17`) vs `Select-String -Path scripts\dev-server.ts, scripts\routes\*.ts -Pattern 'url\.pathname'` (`782`).
- **Business impact:** Mobile/external client integrators (`apps/sovra-mobile`) rely on stale/wrong field contracts (observed during testing where `/api/chat/send` expected `text` while OpenAPI documented `content`!).
- **Technical impact:** Schema drift (`content` vs `text`, `201` vs `200`, `recipientDid` vs `toDid`) causes silent 400s and brittle clients.
- **Severity:** **High**
- **Recommended fix:** Generate or validate `docs/api/openapi.json` directly from typed route schemas (e.g., Zod/TypeBox) covering all public endpoints and enforce contract tests in CI.
- **Verification test:** Automated contract test validating every route status code and request/response body schema against `openapi.json`.

### API-002
- **Unique issue ID:** `API-002`
- **Affected module:** Pagination & Query Bounding (`scripts/routes/*.ts`, `scripts/dev-server.ts`)
- **Exact file and code location:** `scripts/routes/feed.routes.ts:95, 134, 240, 469`; `scripts/routes/admin-console.routes.ts:1543`; `scripts/routes/admin_features.routes.ts:405, 595, 878, 925`; `scripts/routes/enterprise-protocol.routes.ts:887`; `scripts/routes/studio.routes.ts:1840`; `scripts/routes/video.routes.ts:66`; `scripts/routes/social.routes.ts:227, 246`; `scripts/dev-server.ts:7012, 7211`
- **Evidence:** Direct scan (`step/63591`) showed over a dozen endpoints parse `Number(url.searchParams.get('limit') || default)` or `parseInt(..., 10)` **without upper-bound `Math.min(MAX, ...)` or lower-bound (`> 0`) validation** (contrast with `trading.routes.ts:116` which properly clamps `Math.min(100, Math.max(1, ...))`). Meanwhile `feed.routes.ts:202` and `database-sqlite.ts:2587` execute uncapped queries without `LIMIT`.
- **Reproduction steps:** Call `GET /api/feed?limit=9999999` or negative `?limit=-5` against endpoints lacking `Math.min(...)` clamps.
- **Business impact:** OWASP API4 Unrestricted Resource Consumption — attackers or misconfigured clients trigger large JSON serialization and DB scans.
- **Technical impact:** Event-loop stalls and V8 heap spikes on high-row collections.
- **Severity:** **High**
- **Recommended fix:** Create a single shared `parsePagination(url, { maxLimit: 100, defaultLimit: 25 })` helper enforcing positive integer bounds and cursor/offset validation across every list route.
- **Verification test:** Assert `?limit=100000` clamps cleanly to `<= 100` items and `?limit=-1` / `NaN` defaults safely or returns `400`.

### API-003
- **Unique issue ID:** `API-003`
- **Affected module:** Request Schema Validation & SQLite Bind Crashes (`scripts/dev-server.ts`, `scripts/routes/*.ts`)
- **Exact file and code location:** `scripts/dev-server.ts:4277-4293` (`/api/admin/features/create` -> `createPlatformFeature`); `scripts/routes/wallet.routes.ts:959, 1085`
- **Evidence:**
  1. Endpoints manually destructure untyped `JSON.parse(body)` objects without schema validation. Live request in `phase-live-extra.mjs` (`POST /api/admin/features/create` missing `icon`/`category`) returned `400` with internal DB exception message **`"Provided value cannot be bound to SQLite parameter 3."`** leaking raw `node:sqlite` driver error text!
  2. `POST /api/wallet/transfer` silently checks `recipientDid || recipient` (failing `400` if caller uses standard `toDid`) and `amount` (ignoring `amountSov`).
- **Reproduction steps:** Send `{ "id": "test", "name": "Flag" }` to `POST /api/admin/features/create` as admin and observe internal SQLite parameter-index error returned in HTTP response.
- **Business impact:** Leaks internal storage implementation details in 400/500 responses and breaks API integrations due to inconsistent field names.
- **Technical impact:** Absence of schema validation layer (Zod/Ajv) + inconsistent error normalization (`sanitizeErrorMessage` inconsistently applied or invoked after `err.message`).
- **Severity:** **Medium**
- **Recommended fix:** Add declarative schema validation before any DB call across all routes returning standardized `{ ok: false, code: 'VALIDATION_ERROR', error, details }`, and sanitize all `4xx`/`5xx` DB error strings.
- **Verification test:** Fuzz missing/invalid/wrong-type fields across routes and assert clean HTTP `400` without `SQLite parameter` or stack traces.

### API-004
- **Unique issue ID:** `API-004`
- **Affected module:** API Versioning & Endpoint Namespace Consistency (`scripts/dev-server.ts`, `services/api/src/routes/index.ts`)
- **Exact file and code location:** `scripts/dev-server.ts` (`/api/user/register`, `/api/feed/*`, `/api/chat/*`), `services/api/src/routes/index.ts` (`/api/auth/register`, `/api/posts`), `docs/api/openapi.json`
- **Evidence:** Neither gateway exposes versioned path prefixes (`/api/v1/...`), AND the two servers implement incompatible route shapes and payloads (`POST /api/user/register` + `/api/feed/create` + `/api/chat/send` with `{ text }` in monolith vs `POST /api/auth/register` + `/api/posts` + `/api/chat/messages` with `{ content }` in `services/api` and `openapi.json`).
- **Reproduction steps:** Compare `scripts/routes/chat.routes.ts:339-374` with `services/api/src/routes/index.ts:40-138` and `docs/api/openapi.json`.
- **Business impact:** Breaks mobile OTA backward compatibility (`apps/sovra-mobile`) whenever route schemas evolve, as old app binaries cannot target `/api/v1/`.
- **Technical impact:** Unversioned unaligned multi-backend API contracts.
- **Severity:** **Medium**
- **Recommended fix:** Introduce `/api/v1/...` version routing (retaining documented deprecation aliases for legacy mobile clients), unify route/payload schemas between `scripts/routes` and `services/api`, and test both against one OpenAPI contract.
- **Verification test:** Confirm both `/api/v1/*` and compatibility routes pass identical contract tests.

### API-005
- **Unique issue ID:** `API-005`
- **Affected module:** Financial Idempotency Enforcement Across Mutation Endpoints (`wallet.routes.ts`, `economy.routes.ts`, `trading.routes.ts`, `database-sqlite.ts`)
- **Exact file and code location:** `scripts/routes/wallet.routes.ts:857-915, 1680-1763`; `scripts/routes/economy.routes.ts:90-110, 633-801`; `scripts/database-sqlite.ts` (`token_transfers`, `financial_ledger`, `financial_settlement_intents`)
- **Evidence:** While `/api/wallet/transfer` properly honors `X-Idempotency-Key` / `idempotencyKey`, critical sibling financial endpoints (`POST /api/blockchain/staking/*`, `POST /api/wallet/faucet`, `/api/seeder/claim-epoch`, `/api/quadratic/*`) either ignore `Idempotency-Key` entirely or lack `UNIQUE` constraints on `idempotency_key` columns.
- **Reproduction steps:** Retry identical `POST /api/blockchain/staking/delegate` or `/seeder/claim-epoch` requests twice due to mobile client timeout.
- **Business impact:** Network retries execute duplicate financial debits, double staking locks, or duplicate reward claims.
- **Technical impact:** Non-uniform idempotency middleware; relies per-route on ad-hoc checks instead of DB-enforced unique idempotency ledger.
- **Severity:** **High**
- **Recommended fix:** Enforce `Idempotency-Key` middleware on every financial `POST` route backed by a `UNIQUE` key + canonical request SHA-256 hash table in `SovraStore`.
- **Verification test:** Replay identical `Idempotency-Key` across transfer, bridge, stake, fiat topup, and marketplace escrow endpoints asserting `1` side-effect + replay response.

### API-006
- **Unique issue ID:** `API-006`
- **Affected module:** Rate Limiting & Reverse Proxy Client IP Trust (`scripts/dev-server.ts`, `scripts/routes/auth.routes.ts`, `services/api/src/middleware/security.middleware.ts`)
- **Exact file and code location:** `scripts/dev-server.ts:2208-2212, 3355-3439`; `scripts/routes/auth.routes.ts:126-147`
- **Evidence:**
  1. `dev-server.ts` partitions general rate limits by `usr_${did}` when authenticated (`L3383`), yet `/api/user/*` and `/api/auth/*` rate limits (`authRateLimiter` 30 burst / 5/s) key solely on `clientIp` (`L3409`), AND `rateLimiter` (`200` burst, `40/s`) aggressively throttled single-IP automated test traffic (`concurrency_150` returned `291/300` HTTP `429`!).
  2. When `SOVRA_TRUST_PROXY` defaults to `'loopback'`, if any local proxy/tunnel omits header stripping or misconfigures `X-Forwarded-For`, the parser picks the rightmost valid IP (`3366-3372`), and `auth.routes.ts:139` jumps registration cap from `10` to `5000/hr` whenever `regIp` is loopback.
  3. Notice `services/api/src/middleware/security.middleware.ts:195-208` calls synchronous `consumeRateLimit` (`ip`, `120 req/min`) without user partitioning or `Retry-After` HTTP headers (neither gateway emits `Retry-After` or `X-RateLimit-*` headers on `429`!).
- **Reproduction steps:** Trigger `429` burst on `GET /api/feed` (`concurrency_150`) and inspect headers (`Retry-After` absent).
- **Business impact:** NAT/CGNAT mobile carriers share one IP (`clientIp`), causing legitimate users behind carrier NAT to lock each other out of `/api/user/login`, while missing `Retry-After` breaks backoff clients.
- **Technical impact:** Missing standard rate-limit response headers (`Retry-After`, `X-RateLimit-Remaining`) and coarse IP-only auth limiting.
- **Severity:** **Medium**
- **Recommended fix:** Emit RFC-compliant `Retry-After` & `X-RateLimit-*` headers on `429`, key login throttles by `(IP + identifier)` tuple, and remove the `5000/hr` loopback registration exemption in `NODE_ENV=production`.
- **Verification test:** Trigger `429` and assert presence of integer `Retry-After` header; verify production loopback registration obeys standard limits.

### API-007
- **Unique issue ID:** `API-007`
- **Affected module:** Request Timeouts & Outbound Fetch Hygiene (`scripts/dev-server.ts`, `scripts/routes/*.ts`, `scripts/l1-relayer.ts`)
- **Exact file and code location:** `scripts/dev-server.ts:3047, 3073` (uses `1200 ms` AbortController cleanly on L1 probe); `scripts/l1-relayer.ts` & HTTP server `requestTimeout` / `headersTimeout` configuration
- **Evidence:** `scripts/dev-server.ts` configures HTTP/HTTPS servers without setting explicit `server.requestTimeout`, `server.headersTimeout`, or `server.keepAliveTimeout` values above Nginx/Caddy upstream defaults (default Node `requestTimeout` is 300s/5 minutes, while Nginx `proxy_read_timeout` is `30s` and `proxy_send_timeout` is `15s` in `docker/nginx.conf:119-120`!). Meanwhile large uploads (`50 MB` limit in `/api/media/upload` at `5407`) buffer entire JSON base64 strings into memory before decoding (`readBoundedBody`), consuming ~2x memory per concurrent upload vs streaming multipart.
- **Reproduction steps:** Inspect `http.createServer` setup in `scripts/dev-server.ts` and `readBoundedBody` JSON base64 buffering at `5407-5424`.
- **Business impact:** Large base64 JSON media uploads cause avoidable V8 heap spikes and `504 Gateway Timeout` errors behind Nginx when uploads exceed 15–30s.
- **Technical impact:** Unaligned HTTP server timeouts vs reverse proxy timeouts and non-streaming `50 MB` base64 JSON buffering.
- **Severity:** **Medium**
- **Recommended fix:** Align Node `keepAliveTimeout` (`> 65s`), `headersTimeout`, and per-route `requestTimeout` with Caddy/Nginx configs, and convert `/api/media/upload` and chunked endpoints cleanly to streaming binary ingestion (`Buffer`/streams) instead of 50 MB JSON string buffering.
- **Verification test:** Upload `40 MB` binary stream under `concurrency=5` while monitoring V8 heap peak RSS `< 512 MB` and zero upstream timeout mismatches.
