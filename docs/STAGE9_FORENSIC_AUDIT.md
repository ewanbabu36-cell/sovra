# SOVRA — STAGE 9 FORENSIC AUDIT REPORT

**Audit Date:** 2026-12-06  
**Baseline Commit (`HEAD`):** `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`  
**Branch:** `main`  
**Audit Scope:** Independent read-only forensic verification across `D:\Sovra` (monolith API, decoupled `services/api`, identity/crypto packages, Go L1 `chain/`, Android mobile `apps/sovra-mobile/`, container/K8s/systemd manifests, and test suites).  
**Final Certification Verdict:** **NO-GO**

---

## 1. Executive Summary & Forensic Posture

This report documents Phase 1 of the independent Stage 9 forensic verification. Prior Stage 8/remediation summary claims and generated reports (`docs/SECURITY_AUDIT_REPORT.md`, `docs/SECURITY_REMEDIATION_REPORT.md`, `docs/FINAL_INDEPENDENT_VERDICT.md`, etc.) were treated as unverified assertions until independently reproduced.

While significant Phase 11–38 hardening was genuinely implemented and passes adversarial probing across authentication, PIN scrypt hashing, session invalidation, guest-token rejection, CSRF origin checks, push webhook SSRF guards (`register-native`), webhook HMAC verification, attachment `Content-Disposition: attachment`, decoupled HMAC + nonce-replay protection, and `createPgPoolFromUrl` TLS validation, **live read-only exploitation in `NODE_ENV=production` (`SOVRA_STRICT_AUTH=true`) and Git history/artifact forensics uncovered unresolved Critical (`S9-C-01`) and High (`S9-H-01` through `S9-H-05`) vulnerabilities**, plus Medium findings (`S9-M-01` through `S9-M-05`) and operational environment blockers.

Pursuant to Stage 9 governance rules (**"Critical or High unresolved vulnerabilities prevent GO"** and **"No mock-based production certification"**), production release is **BLOCKED (`NO-GO`)**.

---

## 2. Phase 1 — Audit Baseline (Git, Working Tree & File Inventory)

### 2.1 Repository Baseline
| Telemetry Field | Independently Observed Value |
| :--- | :--- |
| **Git HEAD SHA** | `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6` |
| **Git Branch** | `main` |
| **Working Tree Changes** | `82` Modified files (`M`), `1` Deleted file (`D`), `12` Untracked items (`??`) |
| **Tracked File Deletion (`D`)** | [`apps/sovra-mobile/android/app/src/main/assets/bundle.js.map`](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/assets/bundle.js.map) (deleted on disk, unstaged in index) |
| **Untracked Source & Test Files** | [`scripts/routes/route-security.ts`](file:///D:/Sovra/scripts/routes/route-security.ts), [`tests/security/full-security-hardening.test.ts`](file:///D:/Sovra/tests/security/full-security-hardening.test.ts) |
| **Untracked Prior Documentation** | `10` generated `docs/*.md` security/audit reports predating Stage 9 verification (`API_SECURITY_AUDIT.md`, `AUTHENTICATION_AUTHORIZATION_AUDIT.md`, `DATABASE_SECURITY_AUDIT.md`, `DEPENDENCY_SECURITY_REPORT.md`, `PRODUCTION_SECURITY_READINESS.md`, `SECRET_EXPOSURE_AUDIT.md`, `SECURITY_AUDIT_REPORT.md`, `SECURITY_REMEDIATION_REPORT.md`, `SECURITY_TEST_RESULTS.md`, `SECURITY_VULNERABILITY_REGISTER.md`) |

### 2.2 Verification of Test Suite Integrity (`No Weakened Assertions`)
Prior test file modifications in the dirty working tree were audited specifically to confirm security regressions were not hidden via assertion weakening:
- [`tests/security/p0-phase38-remediation.test.ts`](file:///D:/Sovra/tests/security/p0-phase38-remediation.test.ts): Modified to supply `Authorization: Bearer` admin credentials on privileged `GET` telemetry requests rather than weakening assertions.
- [`tests/unit/sovereign-totp-authenticator.test.ts`](file:///D:/Sovra/tests/unit/sovereign-totp-authenticator.test.ts): Strengthened PIN verification assertions to verify `$scrypt$` hash prefixes and per-hash salt uniqueness rather than loosening checks.

### 2.3 Security Changes Verified Against Baseline
Compared against historical commit `9bc310b615` and pre-hardening baselines, the following remediations are verified present on disk:
1. Plaintext validator key files (`chain/mytestnet/node*/validator*.key.json`) removed from working tree via historical commits `50b9c461b4` and `c40011b48b`.
2. Encrypted AES-256-GCM keystores created under [`chain/rotated_keys/validator-0.keystore`](file:///D:/Sovra/chain/rotated_keys/validator-0.keystore), [`chain/rotated_keystores/validator-0.keystore`](file:///D:/Sovra/chain/rotated_keystores/validator-0.keystore), and [`chain/sovra-mainnet-node/keyring/validator.keystore`](file:///D:/Sovra/chain/sovra-mainnet-node/keyring/validator.keystore) — **however, incomplete rotation left historical key addresses active in `genesis.json` (`S9-C-01`)**.
3. Centralized route security helpers added in [`scripts/routes/route-security.ts`](file:///D:/Sovra/scripts/routes/route-security.ts) and wired into route handlers, though dispatch shadowing (`S9-H-01`) and unauthenticated edge routes (`S9-H-02`, `S9-H-03`, `S9-H-04`) remain incomplete.

---

## 3. Master Forensic Finding Register (Missing & Incomplete Remediations)

### 3.1 Critical Findings

#### `S9-C-01` — Compromised Historical Validator Private Keys Remain Active in Mainnet Security Council (`3-of-5` Threshold)
- **Severity:** **CRITICAL**
- **Exact file and line:**
  - [`chain/sovra-mainnet-node/genesis.json#L41-L76`](file:///D:/Sovra/chain/sovra-mainnet-node/genesis.json#L41-L76) (`security_council`, `threshold: "3-of-5"`, `required_approvals: 3`)
  - [`chain/mytestnet/node0/genesis.json#L4-L42`](file:///D:/Sovra/chain/mytestnet/node0/genesis.json#L4-L42) (`validators` list)
  - Git commit `9bc310b615`: `chain/mytestnet/node0/validator-0.key.json` through `chain/mytestnet/node4/validator.key.json`
- **Reproducible evidence:**
  - Extracting historical blobs via `git show 9bc310b:chain/mytestnet/node*/validator*.key.json` proves plaintext `priv_key` fields exist in Git history for all 5 validators (`sovra12a806ca82d506a025d580d40600abc77a69e10e7` [`50dec499bc1281f6...`], `sovra1664a83c922035ce28bb723e4e92aed1e60e26ea1` [`a81cd7b53eb1edcf...`], `sovra1cb55be9a3d2afab1c9bcbffb88367bec797d11cb` [`d6cbcf5c5acf4688...`], `sovra1d96f6140a4c4ae797d9e3a5badf467eb756d3d20` [`b5fc366f668f7d6d...`], and `sovra1d59f04a06ab02d384cd7f52e16fa76024dbd4372` [`66ad84c2501478db...`]).
  - Repository scan (`steps/61680/output.txt`) detected `447` occurrences of these compromised addresses/pubkey prefixes across backups, testnet keystores, and genesis files.
  - Four of these five compromised public keys/addresses occupy Seats 1–4 of the 5-member `security_council` (`threshold: "3-of-5"`, `required_approvals: 3`) in [`chain/sovra-mainnet-node/genesis.json#L41-L76`](file:///D:/Sovra/chain/sovra-mainnet-node/genesis.json#L41-L76), and live `chain/sovrad.exe` execution during test runs unlocked those same 4 addresses (`validator-0`..`validator-3`).
- **Exploit scenario:** An adversary cloning or reading historical commit `9bc310b615` recovers 4 of 5 Security Council private keys, immediately reaching the `3-of-5` approval threshold to execute unauthorized Security Council governance actions and forge validator signatures.
- **Business impact:** Total loss of mainnet governance quorum security, unauthorized emergency upgrades/halting/treasury control, and validator impersonation.
- **Remediation:** Revoke all 5 exposed keys, generate new offline HSM/air-gapped validator and Security Council keypairs, replace all compromised entries in [`chain/sovra-mainnet-node/genesis.json#L41-L76`](file:///D:/Sovra/chain/sovra-mainnet-node/genesis.json#L41-L76) and `chain/mytestnet/*/genesis.json` / keyrings, purge historical blobs via `git filter-repo` if history is public, and block historical addresses in CI.
- **Retest result:** **FAIL (UNRESOLVED)** — Verified still active on `HEAD` and loaded by `sovrad.exe` during Phase 5 test execution.

---

### 3.2 High Findings

#### `S9-H-01` — Route Dispatch Shadowing Exposes `GET /metrics` Unauthenticated and to `USER` Role in Production
- **Severity:** **HIGH**
- **Exact file and line:**
  - [`scripts/routes/operator.routes.ts#L146`](file:///D:/Sovra/scripts/routes/operator.routes.ts#L146) (`if (url.pathname === '/metrics' && req.method === 'GET')`)
  - [`scripts/dev-server.ts#L3449`](file:///D:/Sovra/scripts/dev-server.ts#L3449) (dispatches `handleOperatorRoutes` before `handleAdminFeatureRoute`)
  - [`scripts/routes/admin_features.routes.ts#L1009-L1019`](file:///D:/Sovra/scripts/routes/admin_features.routes.ts#L1009-L1019) (unreachable `/metrics` guard for `METRICS_BEARER_TOKEN` / `requirePerm`)
- **Reproducible evidence:** Live probe against `NODE_ENV=production` (`SOVRA_STRICT_AUTH=true`) on `127.0.0.1:3099` (`stage9-phase2-live-probe.mjs`): unauthenticated `GET /metrics` returned `200 OK` (`metricsUnauthStatus: 200`), and `USER`-role authenticated `GET /metrics` returned `200 OK` (`metricsUserStatus: 200`), while `GET /api/admin/metrics` returned `401`/`403`.
- **Exploit scenario:** An unauthenticated external scanner polls `GET /metrics` on the exposed origin and scrapes Prometheus counters, internal request volumes, and operational error telemetry without possessing `METRICS_BEARER_TOKEN` or `admin:metrics` permission.
- **Business impact:** Unauthenticated telemetry leakage aiding reconnaissance, rate-limit probing, and service availability attacks, nullifying the intended Phase 11 RBAC guard in `admin_features.routes.ts`.
- **Remediation:** Remove the duplicate `GET /metrics` branch from [`scripts/routes/operator.routes.ts#L146`](file:///D:/Sovra/scripts/routes/operator.routes.ts#L146) or delegate it strictly to the bearer-token / `admin:metrics` RBAC guard.
- **Retest result:** **FAIL (UNRESOLVED)** — Live exploit reproduced `200 OK`.

#### `S9-H-02` — Unauthenticated `/api/blockchain/broadcast` Forged Signature & State-Mutation Fallback on L1 RPC Outage
- **Severity:** **HIGH**
- **Exact file and line:**
  - [`scripts/routes/explorer.routes.ts#L607-L765`](file:///D:/Sovra/scripts/routes/explorer.routes.ts#L607-L765) (`POST /api/blockchain/broadcast`, offline catch at lines `677-727`, synthetic `fallbackHash` at line `721`, state mutation of `tip_vouchers` at line `737` and `dbAny.db.wasm_contracts` at line `759`)
- **Reproducible evidence:** Live probe (`stage9-phase2-live-probe.mjs:395-408`) sent unauthenticated `POST /api/blockchain/broadcast` with `{ sender: 'sovra1victim000000000000000000000000000', pub_key: 'deadbeef', sig: 'cafebabe', type: 'instantiate', label: 'spoof_wasm', code_id: 1, msg: '{}' }` when CometBFT L1 RPC was offline in `NODE_ENV=production` -> returned `200 OK` (`blockchainBroadcastFakeSigOk: true`).
- **Exploit scenario:** During CometBFT RPC restart, upgrade, or temporary partition, an unauthenticated attacker submits forged `instantiate` or transfer payloads with arbitrary hex garbage signatures (`deadbeef` / `cafebabe`) and mutates `wasm_contracts` / `tip_vouchers` in backend state.
- **Business impact:** Unauthenticated ledger state corruption, unauthorized WASM contract metadata registration, and state split between off-chain indexer and L1 consensus.
- **Remediation:** Enforce caller authentication (`enforceAuth`) bound to `sender`, verify cryptographic signatures unconditionally, and fail closed (`503 Service Unavailable`) when CometBFT RPC is unreachable in `NODE_ENV=production` instead of synthesizing `fallbackHash`.
- **Retest result:** **FAIL (UNRESOLVED)** — Live exploit reproduced `200 OK { ok: true }`.

#### `S9-H-03` — Unauthenticated Live Stream WHIP Session Manipulation & Co-Host / Auction Hijacking
- **Severity:** **HIGH**
- **Exact file and line:**
  - [`scripts/routes/live.routes.ts#L703-L759`](file:///D:/Sovra/scripts/routes/live.routes.ts#L703-L759) (`POST` & `DELETE /api/live/stream/whip`)
  - [`scripts/routes/live.routes.ts#L985-L1085`](file:///D:/Sovra/scripts/routes/live.routes.ts#L985-L1085) (`POST /api/live/cohost/invite`, `POST /api/live/cohost/join`, `POST /api/live/auction/create`)
- **Reproducible evidence:** Live probe (`stage9-phase2-live-probe.mjs:387-406`) on `127.0.0.1:3099` (`NODE_ENV=production`): unauthenticated `POST /api/live/cohost/invite` targeting `victim_stream_1` returned `200 OK` (`liveCohostInviteUnauthStatus: 200`); unauthenticated `POST /api/live/stream/whip?sessionId=victim_stream_1` with fake SDP returned `201 Created` (`liveWhipUnauthStatus: 201`).
- **Exploit scenario:** An unauthenticated attacker targets any active `sessionId` to hijack its WHIP WebRTC media ingest (`POST`), terminate the live stream (`DELETE`), invite/join co-hosts, or launch fraudulent live auctions without stream-host ownership or authentication.
- **Business impact:** Broadcast hijacking, denial of service to creators, and financial fraud on live auctions.
- **Remediation:** Enforce `enforceAuth(req, res)` and verify authenticated user DID owns the target `sessionId` (or holds an invited co-host grant for `cohost/join`) on every mutating `/api/live/*` route.
- **Retest result:** **FAIL (UNRESOLVED)** — Live exploit reproduced `200` and `201`.

#### `S9-H-04` — Unauthenticated Push Subscription Hijacking & Spoofed Chat Channel Creation
- **Severity:** **HIGH**
- **Exact file and line:**
  - [`scripts/routes/push.routes.ts#L853`](file:///D:/Sovra/scripts/routes/push.routes.ts#L853) (`POST /api/push/register`), [`#L1039`](file:///D:/Sovra/scripts/routes/push.routes.ts#L1039) (`POST /api/push/subscribe`), [`#L1072`](file:///D:/Sovra/scripts/routes/push.routes.ts#L1072) (`POST /api/push/dispatch`), [`#L1120`](file:///D:/Sovra/scripts/routes/push.routes.ts#L1120) (`POST /api/push/blind-dispatch`)
  - [`scripts/routes/chat.routes.ts#L305-L320`](file:///D:/Sovra/scripts/routes/chat.routes.ts#L305-L320) (`POST /api/chat/channel/create` accepts `parsed.creatorDid` unauthenticated)
- **Reproducible evidence:** Live probe (`stage9-phase2-live-probe.mjs:379-404`) on `127.0.0.1:3099` (`NODE_ENV=production`): unauthenticated `POST /api/push/subscribe` with `{ did: aliceDid, endpoint: 'https://attacker.example/hook' }` returned `200 OK` (`pushSubscribeUnauthStatus: 200`); unauthenticated `POST /api/chat/channel/create` with `{ creatorDid: aliceDid }` returned `200 OK` (`chatChannelCreateUnauthStatus: 200`).
- **Exploit scenario:** Unauthenticated attacker overwrites victim `did`'s Web Push subscription endpoint to intercept wakeup notifications or perform blind SSRF via `dispatch` / `blind-dispatch`, and creates official-looking chat channels attributed to `aliceDid`.
- **Business impact:** Push wakeup hijacking, notification DoS/spam, SSRF vector on unvalidated push subscribe endpoints, and user/creator impersonation.
- **Remediation:** Apply `enforceAuth` + caller-DID ownership check (`userDid === body.did` / `creatorDid`) on all push registration/subscription/dispatch routes and `/api/chat/channel/create`, and enforce the SSRF URL validator from `/api/push/register-native` onto `/api/push/subscribe`.
- **Retest result:** **FAIL (UNRESOLVED)** — Live exploit reproduced `200 OK`.

#### `S9-H-05` — Production Container, Compose, Kubernetes & Systemd Packaging Defects + `.dockerignore` Omission
- **Severity:** **HIGH**
- **Exact file and line:**
  - Root directory: Missing `.dockerignore` (`Test-Path D:\Sovra\.dockerignore` = `False`) + [`docker/Dockerfile.production#L46`](file:///D:/Sovra/docker/Dockerfile.production#L46) (`COPY --from=builder /app /app`)
  - [`docker/Dockerfile.validator#L7`](file:///D:/Sovra/docker/Dockerfile.validator#L7) (`FROM golang:1.23-alpine`) vs [`chain/go.mod#L3`](file:///D:/Sovra/chain/go.mod#L3) (`go 1.26.0`)
  - [`docker/docker-compose.decoupled.yml`](file:///D:/Sovra/docker/docker-compose.decoupled.yml) (workers/storage-node reuse `Dockerfile.api`; `storage-node` invokes absent `nodes/storage-node/dist/index.js`; omits `?sslmode=require` & `rediss://`; binds `26657` & `26660` to host)
  - [`docker/docker-compose.production.yml`](file:///D:/Sovra/docker/docker-compose.production.yml) & [`deploy/docker-compose.prod.yml#L33`](file:///D:/Sovra/deploy/docker-compose.prod.yml#L33) (missing `SOVRA_THROTTLE_SECRET` / `SOVRA_BLE_HMAC_SECRET`; exposes `3001:3001`)
  - [`deploy/install.sh#L50`](file:///D:/Sovra/deploy/install.sh#L50) (`ufw allow 3001/tcp`)
  - [`deploy/kubernetes/sovra-node.yaml`](file:///D:/Sovra/deploy/kubernetes/sovra-node.yaml) & [`deploy/sovra-node.service`](file:///D:/Sovra/deploy/sovra-node.service)
- **Reproducible evidence:** Confirmed `DOCKERIGNORE_EXISTS=False`; confirmed `chain/go.mod:3` specifies `go 1.26.0`; confirmed live subprocess startup in `NODE_ENV=production` crashes (`exit=1`) when `SOVRA_THROTTLE_SECRET` or `SOVRA_BLE_HMAC_SECRET` is unset.
- **Exploit scenario:** Building `Dockerfile.production` copies `.git` (with exposed validator commit `9bc310b615`), `docker/.env`, `.sovra-tls`, keystores, and test suites into the runtime container; production Compose/K8s/systemd deployments crash on boot or expose plaintext HTTP `:3001` & validator RPC `26657` to host/public interfaces.
- **Business impact:** Container image secret leakage, guaranteed crash-loop on deploy, broken validator image builds, and TLS bypass.
- **Remediation:** Full remediation specification detailed in [`STAGE9_PRODUCTION_READINESS.md`](file:///D:/Sovra/docs/STAGE9_PRODUCTION_READINESS.md).
- **Retest result:** **FAIL (UNRESOLVED)**.

---

### 3.3 Medium Findings

| ID | Severity | Exact File & Line | Summary & Verified Evidence | Retest |
| :--- | :--- | :--- | :--- | :--- |
| **`S9-M-01`** | **Medium** | [`scripts/dev-server.ts#L10256-L10260`](file:///D:/Sovra/scripts/dev-server.ts#L10256-L10260), [`scripts/build-client-bundle.ts#L27,L59-L61,L73`](file:///D:/Sovra/scripts/build-client-bundle.ts#L27), [`apps/sovra-mobile/android/app/build/outputs/apk/release/app-release.apk`](file:///D:/Sovra/apps/sovra-mobile/android/app/build/outputs/apk/release/app-release.apk) | Production server lacks `NODE_ENV === 'production'` `404` guard for `/assets/sovra.css.map` and `/dist/sovra.css.map`; `build-client-bundle.ts` enables `sourcemap: true`; release APK/AAB artifacts (`2026-11-25`) are pre-hardening stale builds, and `app-debug.apk` (`2026-11-27`) embeds `3,876,517`-byte `bundle.js.map`. | **FAIL** |
| **`S9-M-02`** | **Medium** | [`services/api/src/routes/index.ts#L139-L148`](file:///D:/Sovra/services/api/src/routes/index.ts#L139-L148), [`services/api/src/controllers/chat.controller.ts#L132-L135`](file:///D:/Sovra/services/api/src/controllers/chat.controller.ts#L132-L135) | URL-encoded DID thread parameter (`%3A`) bypasses thread lookup (`200 { messages: [] }`) instead of returning uniform `403 Forbidden` due to missing `decodeURIComponent` and short-circuit on `threadMessages.length === 0`. | **FAIL** |
| **`S9-M-03`** | **Medium** | [`scripts/routes/admin-console.routes.ts#L242-L255,L2301`](file:///D:/Sovra/scripts/routes/admin-console.routes.ts#L242-L255) | `ANALYST` role receives `403` on `GET /api/admin/backup/status` (`enforceAdminPerm('telemetry:read')`) while `SUPER_ADMIN` receives `200`, breaking least-privilege read-only operations. | **FAIL** |
| **`S9-M-04`** | **Medium** | [`scripts/routes/wallet.routes.ts#L1683-L1684`](file:///D:/Sovra/scripts/routes/wallet.routes.ts#L1683-L1684) | Signed fiat webhook falls back to `'pay_' + Date.now()` when `paymentId` is omitted, weakening idempotency/replay prevention. | **FAIL** |
| **`S9-M-05`** | **Medium** | [`scripts/routes/enterprise-protocol.routes.ts#L1674`](file:///D:/Sovra/scripts/routes/enterprise-protocol.routes.ts#L1674), `/api/feed/ranked` | Per-request synchronous `sovraDb.load(true)` triggers `5011ms`/`15020ms` timeouts under 25 concurrent ZK calls (`post-quantum-and-zk-bridge.test.ts` 19/20); `/api/feed/ranked` hits `5012ms` timeout (`fediverse-and-reputation-engine.test.ts:182`). | **FAIL** |

#### `S9-M-01` — Production CSS Sourcemap Exposure & Stale Pre-Hardening Android Release Builds
- **Severity:** **MEDIUM**
- **Exact file and line:** [`scripts/dev-server.ts#L10256-L10260`](file:///D:/Sovra/scripts/dev-server.ts#L10256-L10260) (vs `#L10212`), [`scripts/build-client-bundle.ts#L27,L59-L61,L73`](file:///D:/Sovra/scripts/build-client-bundle.ts#L27), [`apps/sovra-mobile/android/app/build/outputs/apk/release/app-release.apk`](file:///D:/Sovra/apps/sovra-mobile/android/app/build/outputs/apk/release/app-release.apk), [`apps/sovra-mobile/android/app/src/main/assets/bundle.js.map`](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/assets/bundle.js.map).
- **Reproducible evidence:** Phase 3 inspection verified `build-client-bundle.ts:27,73` sets `sourcemap: true`, `dev-server.ts:10256` serves `/assets/sovra.css.map` & `/dist/sovra.css.map` without a production `404` gate, `git ls-files` retains `bundle.js.map` tracked (`D`), `app-release.apk` (`44,653,583 B`, `2026-11-25`) & `app-release.aab` (`17,251,363 B`, `2026-11-25`) predate Dec 6 fixes, and `app-debug.apk` (`2026-11-27`) embeds `assets/bundle.js.map` (`3,876,517 B`).
- **Exploit scenario:** Attacker fetches unguarded production `.map` artifacts or installs stale pre-hardening APK/AAB builds lacking updated client/network security controls.
- **Business impact:** Client source mapping exposure and distribution of unhardened mobile binaries.
- **Remediation:** Disable sourcemaps in `NODE_ENV=production`, return `404` on `/assets/sovra.css.map` & `/dist/sovra.css.map` in production, commit removal of tracked `bundle.js.map`, and rebuild/sign release APK & AAB from clean `HEAD`.
- **Retest result:** **FAIL (UNRESOLVED)**.

*(Full 7-field cards for `S9-M-02`, `S9-M-03`, and `S9-M-04` are recorded in [`STAGE9_SECURITY_VERIFICATION.md`](file:///D:/Sovra/docs/STAGE9_SECURITY_VERIFICATION.md), and `S9-M-05` is recorded in [`STAGE9_TEST_FAILURE_REGISTER.md`](file:///D:/Sovra/docs/STAGE9_TEST_FAILURE_REGISTER.md).)*
