# SOVRA — Functional Regression, Build & Toolchain Verification Results (Phase 5–6)

> **Execution Date:** 2026-12-07  
> **Scope:** Build pipelines (TS packages, Go L1 binary, Android Gradle Kotlin, client esbuild bundle) and cross-layer functional regression (`packages/*`, `nodes/*`, `apps/*`, `tests/unit`, `tests/reliability`, `tests/audit`, `tests/integration`, `tests/e2e`).

---

## 1. Build & Compilation Verification Matrix

| Component | Command | Result | Notes |
| :--- | :--- | :--- | :--- |
| Go L1 Chain Binary & Tests | `cd chain && go build -o sovrad.exe ./cmd/sovrad && go test -count=1 ./...` | **PASS (`0`)** | All `10` Go packages with test files passed uncached; rebuilt `chain/sovrad.exe` |
| Android Native Shell (Gradle Kotlin) | `gradlew.bat compileDebugKotlin testDebugUnitTest --no-daemon` | **PASS (`0`)** | OpenJDK `17.0.20.1` + local Android SDK (`BUILD SUCCESSFUL`, 19 tasks; unit test sources empty `NO-SOURCE`, `adb` runtime `NOT VERIFIED`) |
| Workspace Packages TypeChecks | `tsc -p <pkg>/tsconfig.json --noEmit` (`crypto`, `identity`, `messaging`, `protocol`, `p2p`, `storage`, `services/api`, `community-node`, `full-node`, `storage-node`) | **PASS (`0`)** | Clean exit `0` across all compiled packages/nodes |
| Root Monorepo `tsc --noEmit` | `tsc.cmd --noEmit` | **FAIL (`exit 2`, pre-existing)** | Pre-existing legacy `exactOptionalPropertyTypes` / `.ts` extension / unreferenced `apps/` JSX errors in monolithic `scripts/database-engine.ts` & Vitest files; Node `--experimental-strip-types` runtime executes cleanly |
| Web Client Bundle (`esbuild`) | `node --experimental-strip-types scripts/build-client-bundle.ts` | **PASS (`0`)** | Fixed `node:module` `createRequire` failure in `packages/crypto/src/pqc.ts`; generated `bundle.js` (`258,287` B), `sovra.css` (`369,968` B), synced `chain/cmd/sovrad/static` |

---

## 2. Offline Workspace & Unit Regression Run (`task-63334`)

Scope: `packages/`, `nodes/`, `apps/`, `tests/unit/`, `tests/reliability/`, `tests/audit/`, `tests/security/master_zero_trust_certification.test.ts` with `--no-file-parallelism`:
- **Totals:** **`153` passed, `9` failed (`162` files) | `977` passed, `20` failed, `17` skipped (`1014` tests)**.
- **Verified Passing Key Suites:** `packages/p2p` (`offline-ble-mesh`, `offline-ble-loss`, `upnp-socks5-zero-domain`, `dht-p2p-security-adversarial`, `transport-independent-p2p`, `validation`), `packages/protocol`, `packages/social`, `packages/identity`, `tests/audit/pre_launch_master_control_audit.test.ts` (`26/26`), `tests/audit/pre_launch_adversarial_audit.test.ts` (`11/11`), `tests/unit/modular-api-dispatch.test.ts` (`7/7`), `tests/unit/client-script-integrity.test.ts` (`9/9`), `tests/unit/community-jury.test.ts` (`14/14`).
- **Triage of the 9 Offline Failures:**
  1. `tests/reliability/observability-failure-alert.test.ts` (`6/6` PASS when run against `:3001`), `concurrency-race-matrix.test.ts` (`6/6` PASS on `:3001`), `load-performance-benchmark.test.ts` (`4/4` PASS on `:3001`), `production-deployment-drill.test.ts` (`19/19` deployment drill PASS on `:3001`), and `apps/sovra-mobile/test/durable-offline-mesh.test.ts` (`10/10` PASS on `:3001`): needed `:3001` running.
  2. `tests/reliability/cloud-deployment-artifacts.test.ts` (`6/7` passed): Asserts literal `"3001:3001"` in `docker-compose.prod.yml`, intentionally hardened to loopback `"127.0.0.1:3001:3001"`.
  3. `packages/messaging/test/chat-engine.test.ts` (`3/11` passed) & `apps/sovra-app/test/frontend-layers.test.ts` (`12/15` passed): Pre-Wave-2 tests calling `DoubleRatchetChatEngine` without establishing a 32-byte `sharedRootSecret`, now intentionally rejected by `VULN-P0-07` defense.
  4. `apps/sovra-mobile/test/dynamic-data-layer.test.ts`: Passes `balanceSov: 200` into `registerUserProfile`, now intentionally rejected `403` by `VULN-P0-02`.

---

## 3. Live Isolated `:3001` E2E & Integration Regression Batches

### 3a. Batch 1 — Core Functional & Security-Hardened E2E (`18/18` Files Passed, `156/156` Tests)
Executed against isolated `127.0.0.1:3001` (`task-63361`) after final crypto/bundle edits:
- `tests/e2e/zk-humanity-and-attestations.test.ts` (`8/8`)
- `tests/e2e/blockchain-explorer.test.ts` (`15/15` — re-verified again post-`sovrad.exe` rebuild in `task-63379` `15/15`!)
- `tests/e2e/fractional-coin-trading-engine.test.ts` (`21/21`)
- `tests/e2e/creator-vip-and-mesh-radar.test.ts` (`11/11`)
- `tests/e2e/production-zero-mock-hardening.test.ts` (`13/13`)
- `tests/e2e/sovra-wellbeing-screentime-phase8.test.ts` (`12/12`)
- `tests/e2e/encrypted-hls-video-chunks.test.ts` (`12/12`)
- `tests/e2e/offline-soundwave-pay.test.ts` (`4/4`)
- `tests/e2e/mini-dapp-runtime.test.ts` (`6/6`)
- `tests/e2e/production-hardening-milestones.test.ts` (`12/12`)
- `tests/e2e/production-launch-master.test.ts` (`17/17`)
- `tests/e2e/autonomous-agents.test.ts` (`4/4`)
- `tests/e2e/depin-mesh-hotspot.test.ts` (`4/4`)
- `tests/e2e/multihost-live-and-auctions.test.ts` (`5/5`)
- `tests/e2e/algorithmic-horizon-and-notes.test.ts` (`3/3`)
- `tests/e2e/quadratic-escrows.test.ts` (`5/5`)
- `tests/e2e/browser-script-syntax-gate.test.ts` (`3/3` — re-verified post-`sovrad.exe` in `:3001` batch `12/12`)
- `tests/e2e/sanity.test.ts` (`1/1`)

### 3b. Batch 2 — Core Auth, Admin, Chat, Media, Trust & Jury E2E (`11/14` Files Passed, `190/205` Tests)
Executed against isolated `:3001` (`task-63367`):
- **Passed (`11` suites):** `community-jury-http.test.ts`, `auth-gateway-and-crud.test.ts`, `admin-systems-security-api.test.ts`, `admin-god-mode.test.ts`, `chat-realtime-two-sessions.test.ts`, `chat-attachment-file-serving.test.ts`, `edge-ai-copilot.test.ts`, `webauthn-hardware-enclave.test.ts`, `universal-biometric-passkey.test.ts`, `production-social-graph-lifecycle.test.ts`, `sovra-trust-safety-phase7.test.ts` (`47/47`).
- **Expected Auth/Clean-State Mismatches (`3` suites):**
  - `sovra-live-streaming-broadcast.test.ts` (`24/27` passed; `3` WHIP tests failed `401` due to newly required WHIP authentication).
  - `sovereign-importer-and-spaces.test.ts` (Spaces/Push/`/api/reels/tip` tests failed `401` due to newly enforced session authentication in legacy test fixtures).
  - `sovra-media-phase5.test.ts` (`36/39` passed; Section 4 Reels failed because clean empty temp DB contained 0 pre-seeded demo reels; Sections 1–3, 5–8 including BOLA/HLS range `206`/`416` all passed).

### 3c. Wave 1–3 Extended E2E Check (`task-63268`: `5/12` Files Passed, `136/159` Tests)
In addition to the suites above, in `task-63268`:
- **Passed (`5`):** `production-launch-master`, `sovra-wellbeing-screentime-phase8`, `production-zero-mock-hardening`, `production-hardening-milestones`, `observability-failure-alert`.
- **Behavioral Security Differences Confirmed:**
  - `production-hardening-cycle-2.test.ts` (`10/11` passed): `/api/wallet/swap` returned `404` over live HTTP because phantom AMM pool auto-creation (`VULN-P1-07`) is now blocked in real HTTP server processes.
  - `post-quantum-and-zk-bridge.test.ts` (`19/20` passed): `/api/crypto/pqc/verify` now reports `quantumSafe: true` (`NIST_FIPS_203_204`) instead of legacy `false`.
  - `global-commercial-expansion.test.ts` (`16/17` passed): `/api/push/apns/dispatch-wakeup` fails closed `503` when APNs credentials are absent.
  - `universal-links-and-blind-push.test.ts` (`3/4` passed): `/api/push/dispatch` returns `401` unauthenticated (`PASS`) and `dispatchedCount: 0 / ok: false` when real FCM credentials aren't configured.
  - `fediverse-and-reputation-engine.test.ts` (`14/16` passed): WebFinger reflects `127.0.0.1` request Host vs `sovra.network`.
  - `final-production-apex.test.ts` (`6/20` passed, `8` skipped): Legacy unauthenticated `/api/creator/tip`, `/api/creator/claim-payout`, `/api/auth/recovery/*` calls now return `401`.

### 3d. Integration Suite (`tests/integration`: `task-63351`)
- **`13/20` suites passed (`55` tests passed, `25` failed, `9` skipped).** All `6` live multi-node consensus suites (`phase6`, `phase7`, `phase9-api-decoupling-horizontal`, `phase9-multi-cloud-partition`, `phase10-api-production`, `phase10-consensus-operations`) failed exclusively on `127.0.0.1:26657` (`ECONNREFUSED`) because the standalone external multi-node daemon cluster was offline, while `community-jury-http.test.ts` passed once `:3001` started.
