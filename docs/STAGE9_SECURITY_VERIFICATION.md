# SOVRA — STAGE 9 CRITICAL SECURITY VERIFICATION REPORT

**Audit Date:** 2026-12-06  
**Target Environments:**
1. Live Monolith Server ([`scripts/dev-server.ts`](file:///D:/Sovra/scripts/dev-server.ts)) bound at `127.0.0.1:3099` with `NODE_ENV=production`, `SOVRA_STRICT_AUTH=true`, `SOVRA_BENCHMARK_MODE=true` *(adversarially enabled to prove production ignores benchmark bypass)*, and isolated scratch storage.
2. Live Decoupled API Server ([`services/api/src/server.ts`](file:///D:/Sovra/services/api/src/server.ts)) bound at `127.0.0.1:3098` with `NODE_ENV=production`, `SOVRA_STRICT_AUTH=true`, and isolated security SQLite database.
3. Fail-Closed Subprocess Probes (`NODE_ENV=production` with intentionally missing secrets) and [`createPgPoolFromUrl`](file:///D:/Sovra/scripts/storage/sovra-store.ts#L243-L264) SSL verification.
4. Static/Archive Inspection of [`apps/sovra-mobile/android/app/src/main/res/xml/network_security_config.xml`](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/res/xml/network_security_config.xml) and built APK/AAB artifacts.

---

## 1. Phase 2 — Security Control Verification Matrix

| Security Domain | Live / Direct Proof Method | Outcome | Verified Evidence & Finding Link |
| :--- | :--- | :--- | :--- |
| **Benchmark Mode Prod Bypass** | Monolith booted with `NODE_ENV=production` + `SOVRA_BENCHMARK_MODE=true` | **PASS** | Unauth requests rejected (`401`); benchmark flag ignored in prod. |
| **Authentication & scrypt PIN Hashing** | Live `/api/user/register`, `/api/user/login`, `/api/auth/pin/update`, `/api/auth/login` (`3098`/`3099`) | **PASS** | Unknown handle -> `401`; wrong PIN -> `401`; valid PIN -> `200`; `'1234'` / `'123456'` rejected with `400`. |
| **Session Cookies & Expiration / Logout** | Live `Set-Cookie` header inspection + `/api/user/logout` + post-logout `/api/mailbox/pull` | **PASS** *(HTTP transport caveat)* | `HttpOnly; SameSite=Strict` present; logout -> `200`; token reuse -> `401`. *(Over plain HTTP loopback `Secure` attribute absent; requires HTTPS terminator).* |
| **Guest Auth Bypass Elimination** | Live requests with `Bearer stk_guest_attacker` & `Bearer mesh_token_attacker` | **PASS** | Both `/api/mailbox/pull` and `/api/chat/send` rejected with `401`. |
| **Admin RBAC Enforcement** | Live probing across `18` privileged admin, backup, and metrics endpoints (Unauth, `USER`, `ANALYST`, `SUPER_ADMIN`) | **PARTIAL / FAIL (`S9-H-01`, `S9-M-03`)** | `17/18` routes rejected Unauth & `USER` (`401/403`); **`GET /metrics` returned `200 OK` to Unauth & `USER` (`S9-H-01`)**; `ANALYST` unexpectedly blocked (`403`) on `/api/admin/backup/status` (`S9-M-03`). |
| **Decoupled Internal API HMAC & Replay** | Live requests to `:3098/internal/cluster/nodes` (Unauth, Raw `Bearer`, Valid HMAC, Replayed HMAC) | **PASS** | Unauth -> `401`; raw Bearer -> `401` (`SERVICE_AUTH_HMAC_REQUIRED`); HMAC -> `200`; replayed nonce -> `401` (`SERVICE_AUTH_REPLAY_DETECTED`). |
| **BOLA & IDOR Protection** | Cross-user attachment download, decoupled chat messages/read, studio post, operator checkpoint, jury resolve, referral claim, WHIP/push/chat channel | **PARTIAL / FAIL (`S9-H-03`, `S9-H-04`, `S9-M-02`)** | SVG attachment enforced Bob `200` (`Content-Disposition: attachment`), Eve `403`, missing CID `404`; studio/operator/jury/referral enforced `401`/`403`; **HOWEVER** `/api/live/stream/whip` (`201`), `/api/live/cohost/invite` (`200`), `/api/push/subscribe` (`200`), `/api/chat/channel/create` (`200`) allowed unauthenticated cross-tenant hijack, and URL-encoded `%3A` threadId returned `200 []` (`S9-M-02`). |
| **Blockchain Broadcast Verification** | Live unauth forged-sig tx (`pub_key: 'deadbeef'`, `sig: 'cafebabe'`) with L1 RPC offline | **FAIL (`S9-H-02`)** | Returned `200 OK { ok: true }` mutating backend contract/voucher state. |
| **CSRF Protection** | Live Cookie-auth `POST /api/channel/community/post` across untrusted origins (`attacker.trycloudflare.com`, `8.8.8.8:8080`, `127.0.0.1:3099`) | **PASS** | Untrusted `trycloudflare` & IP origins blocked (`401`); same-origin allowed (`200`). |
| **SSRF Protection** | Live `POST /api/push/register-native` targeting `169.254.169.254` & `127.0.0.1` vs `/api/push/subscribe` | **PARTIAL (`S9-H-04`)** | `/api/push/register-native` blocked metadata (`400`) & loopback (`400`); `/api/push/subscribe` remains unauthenticated & unguarded (`200 OK`). |
| **Webhook Signature & Replay** | Live `/api/wallet/fiat/webhook`, `/api/wallet/fiat/payout-webhook`, `/api/wallet/meta-tx`, `/api/bridge/lightning/*` | **PARTIAL (`S9-M-04`)** | Unsigned fiat -> `401`; bad Razorpay HMAC -> `401`; meta-tx bad sig -> `401`; `generate-invoice` hides `preimage` (`undefined`). Code at `enterprise-protocol.routes.ts:1904` enforces `409` on settled replay, while [`wallet.routes.ts#L1683-L1684`](file:///D:/Sovra/scripts/routes/wallet.routes.ts#L1683-L1684) synthesizes `'pay_' + Date.now()` if `paymentId` omitted. |
| **Secret Fail-Closed Boundaries** | Real `NODE_ENV=production` subprocess imports with empty secrets | **PASS** | `webrtc-config.ts` (`SOVRA_TURN_SECRET`), `ble-mesh-engine.ts` (`SOVRA_BLE_HMAC_SECRET`), `env-validator.ts` (`SOVRA_THROTTLE_SECRET`) each terminated with `exit=1`. |
| **Android Network Security** | Source XML inspection + APK/AAB inspection | **PARTIAL (`S9-M-01`)** | Source [`network_security_config.xml`](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/res/xml/network_security_config.xml) sets `cleartextTrafficPermitted="false"` globally with loopback exceptions and [`AndroidManifest.xml#L47`](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/AndroidManifest.xml#L47) sets `allowBackup="false"`, **HOWEVER** on-disk `app-release.apk`/`.aab` (`2026-11-25`) & `app-debug.apk` (`2026-11-27`) predate Dec 6 hardening. |
| **PostgreSQL TLS Configuration** | Executed [`createPgPoolFromUrl`](file:///D:/Sovra/scripts/storage/sovra-store.ts#L243-L264) against `?sslmode=verify-full` with `SOVRA_PG_SSL=true` | **PARTIAL (Env Gap)** | Pool configuration object returned `{ hasSsl: true, rejectUnauthorized: true }`, **HOWEVER** `psql` & Docker are `NOT_INSTALLED` locally — **live PostgreSQL TLS handshake was NOT tested**. |

---

## 2. Detailed Non-Passing Security Findings (7 Mandatory Fields)

### `S9-H-01` — Unauthenticated / `USER`-Accessible `GET /metrics` Due to Route Shadowing
- **Severity:** **HIGH**
- **Exact file and line:** [`scripts/routes/operator.routes.ts#L146`](file:///D:/Sovra/scripts/routes/operator.routes.ts#L146), dispatched before [`scripts/routes/admin_features.routes.ts#L1009-L1019`](file:///D:/Sovra/scripts/routes/admin_features.routes.ts#L1009-L1019) via [`scripts/dev-server.ts#L3449`](file:///D:/Sovra/scripts/dev-server.ts#L3449).
- **Reproducible evidence:** `GET http://127.0.0.1:3099/metrics` with no `Authorization` header returned HTTP `200`; with `USER` token returned HTTP `200`.
- **Exploit scenario:** Attacker polls `/metrics` continuously without credentials to map active traffic bursts and internal health counters.
- **Business impact:** Operational telemetry exposure bypassing `METRICS_BEARER_TOKEN` / `admin:metrics` RBAC.
- **Remediation:** Delete `/metrics` handler in `operator.routes.ts:146` or apply `admin_features.routes.ts` token/RBAC check identically inside `operator.routes.ts`.
- **Retest result:** **FAIL** (verified live in `NODE_ENV=production`).

### `S9-H-02` — Unauthenticated `/api/blockchain/broadcast` Forged-Signature State Mutation
- **Severity:** **HIGH**
- **Exact file and line:** [`scripts/routes/explorer.routes.ts#L607-L765`](file:///D:/Sovra/scripts/routes/explorer.routes.ts#L607-L765) (catch at `L677-L727`, `fallbackHash` at `L721`, `tip_vouchers` at `L737`, `dbAny.db.wasm_contracts` at `L759`).
- **Reproducible evidence:** Unauthenticated `POST /api/blockchain/broadcast` with `pub_key: 'deadbeef'`, `sig: 'cafebabe'`, `type: 'instantiate'` returned `200 OK { ok: true }` when CometBFT L1 RPC was offline.
- **Exploit scenario:** Attacker induces or awaits L1 RPC downtime and broadcasts forged contract instantiations or voucher settlements, corrupting off-chain state with synthetic tx hashes.
- **Business impact:** Unauthorized WASM contract / ledger state poisoning.
- **Remediation:** Require authenticated session owning `sender` and return `503` (never mutate local state) when CometBFT RPC fails in production.
- **Retest result:** **FAIL** (verified live in `NODE_ENV=production`).

### `S9-H-03` — Unauthenticated Live Stream WHIP / Co-Host / Auction Hijacking
- **Severity:** **HIGH**
- **Exact file and line:** [`scripts/routes/live.routes.ts#L703-L759`](file:///D:/Sovra/scripts/routes/live.routes.ts#L703-L759) and [`#L985-L1085`](file:///D:/Sovra/scripts/routes/live.routes.ts#L985-L1085).
- **Reproducible evidence:** Unauthenticated `POST /api/live/cohost/invite` returned `200 OK` and `POST /api/live/stream/whip?sessionId=victim_stream_1` returned `201 Created`.
- **Exploit scenario:** Remote attacker injects WebRTC media SDP or deletes arbitrary live streams and promotes fake co-hosts/auctions without authentication or stream ownership.
- **Business impact:** Live broadcast hijacking, creator DoS, and live commerce fraud.
- **Remediation:** Require `enforceAuth` + host ownership validation on WHIP `POST`/`DELETE`, `cohost/invite`, `cohost/join`, and `auction/create`.
- **Retest result:** **FAIL** (verified live in `NODE_ENV=production`).

### `S9-H-04` — Unauthenticated Push Subscription Hijacking & Channel Creator Spoofing
- **Severity:** **HIGH**
- **Exact file and line:** [`scripts/routes/push.routes.ts#L853,L1039,L1072,L1120`](file:///D:/Sovra/scripts/routes/push.routes.ts#L1039) and [`scripts/routes/chat.routes.ts#L305-L320`](file:///D:/Sovra/scripts/routes/chat.routes.ts#L305-L320).
- **Reproducible evidence:** Unauthenticated `POST /api/push/subscribe` targeting `aliceDid` with `https://attacker.example/hook` returned `200 OK`; unauthenticated `POST /api/chat/channel/create` spoofing `aliceDid` returned `200 OK`.
- **Exploit scenario:** Attacker hijacks push notification endpoints of any victim DID and spoofs official chat channels attributed to victim DIDs.
- **Business impact:** Push metadata interception, spam/SSRF trigger risk, and creator impersonation.
- **Remediation:** Require `enforceAuth` + caller DID match and SSRF URL filtering on all push register/subscribe/dispatch routes and chat channel creation.
- **Retest result:** **FAIL** (verified live in `NODE_ENV=production`).

### `S9-M-02` — URL-Encoded `threadId` (`%3A`) Empty-Thread `200 []` BOLA Inconsistency
- **Severity:** **MEDIUM**
- **Exact file and line:** [`services/api/src/routes/index.ts#L139-L148`](file:///D:/Sovra/services/api/src/routes/index.ts#L139-L148) and [`services/api/src/controllers/chat.controller.ts#L132-L135`](file:///D:/Sovra/services/api/src/controllers/chat.controller.ts#L132-L135).
- **Reproducible evidence:** On `127.0.0.1:3098` (`DecoupledApiServer` in `NODE_ENV=production`), `dec_eve` fetching unencoded `GET /api/chat/messages/${decThreadId}` received `403`, whereas replacing `:` with `%3A` missed decoding in route matching and returned `200 { messages: [] }`.
- **Exploit scenario:** Unauthorized caller encodes `:` as `%3A` to probe thread emptiness or bypass authorization denial behavior across reverse-proxy normalizers.
- **Business impact:** Thread existence enumeration and inconsistent authorization barrier.
- **Remediation:** Decode route params via `decodeURIComponent` before dispatch and authorize canonical participant membership prior to checking `threadMessages.length === 0`.
- **Retest result:** **FAIL** (verified live on `:3098`).

### `S9-M-03` — Admin RBAC Capability Mapping Rejects `ANALYST` on `/api/admin/backup/status`
- **Severity:** **MEDIUM**
- **Exact file and line:** [`scripts/routes/admin-console.routes.ts#L242-L255,L2301`](file:///D:/Sovra/scripts/routes/admin-console.routes.ts#L242-L255).
- **Reproducible evidence:** `ANALYST` login via `/api/admin/login` received `403` on `GET /api/admin/backup/status`, while `SUPER_ADMIN` received `200`.
- **Exploit scenario:** Least-privilege `ANALYST` users cannot monitor backup status, forcing operators to escalate staff to `SUPER_ADMIN`.
- **Business impact:** Excessive privilege escalation pressure in operations teams.
- **Remediation:** Grant read-only `telemetry:read` / `backup:read` capability consistently to `ANALYST` in `packages/identity/src/admin.ts`.
- **Retest result:** **FAIL** (verified live on `:3099`).

### `S9-M-04` — Signed Fiat Webhook Missing-`paymentId` Synthetic Fallback Risk
- **Severity:** **MEDIUM**
- **Exact file and line:** [`scripts/routes/wallet.routes.ts#L1683-L1684`](file:///D:/Sovra/scripts/routes/wallet.routes.ts#L1683-L1684) (`const finalPaymentId = paymentId || 'pay_' + Date.now();`).
- **Reproducible evidence:** Code inspection verified signed fiat webhooks omit rejection when `paymentId` is empty, falling back to `Date.now()`. Separately, live probe of `/api/bridge/lightning/verify-payment` returned `400` because `preimage` was omitted (`enterprise-protocol.routes.ts:1904` enforces `409` on replay when valid `preimage` is provided).
- **Exploit scenario:** Re-delivery of a signed webhook lacking `paymentId` bypasses settled-payment deduplication and double-credits user balance.
- **Business impact:** Financial double-credit liability if upstream webhook format lacks `paymentId`.
- **Remediation:** Reject missing `paymentId` with `400 Bad Request`; add live-HMAC + preimage end-to-end replay test against `wallet.routes.ts` & `enterprise-protocol.routes.ts`.
- **Retest result:** **FAIL** (fiat fallback present in code; external Stripe/RazorpayX live webhook delivery NOT TESTED locally).

---

## 3. Verified Facts vs. Untested Assumptions

| Area | Verified Fact (Locally Reproduced) | Assumption / Untested External Environment |
| :--- | :--- | :--- |
| **PostgreSQL TLS** | `createPgPoolFromUrl` builds `{ hasSsl: true, rejectUnauthorized: true }` for `verify-full` | Live TLS handshake, CA chain verification, and PostgreSQL schema migration execution **NOT TESTED** (`psql` & `docker` `NOT_INSTALLED`) |
| **HTTPS / Cookie `Secure` Flag** | `Set-Cookie` contains `HttpOnly; SameSite=Strict` over loopback HTTP (`3099`) | Live Caddy HTTPS reverse proxy termination & browser `Secure` cookie delivery **NOT TESTED** |
| **External Payment & Push Providers** | HMAC / APNs fail closed (`401` / `503 ERR_APNS_NOT_CONFIGURED`) without secrets | Real Stripe, RazorpayX, APNs, FCM, Lightning LND live settlement & webhook round-trips **NOT TESTED** |
