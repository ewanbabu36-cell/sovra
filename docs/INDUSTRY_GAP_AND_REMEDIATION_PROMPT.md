# SOVRA — Industry-Standard Gap Register, Remediation Blueprint & Master Execution Prompt

**Audit Baseline Date:** 2026-12-07  
**Baseline Test & Build State:** Self-contained suite green (`402/402` Vitest files, `3,426/3,426` tests passed; `eslint` 0 errors; `pnpm -r typecheck` & root `tsc --noEmit` exit `0`; `go vet` + `go test -count=1` across 15 Go packages exit `0`; Android `compileDebugKotlin` exit `0`; `0` source maps in prod bundles).  
**Important:** Passing self-contained unit/integration checks does **NOT** equal full real-world Tier-1 Fintech / L1 Blockchain / Cloud-Native / Mobile enterprise readiness. Below are the verified architectural, security, L1, mobile, cloud, testing, and compliance gaps observed directly in `D:\Sovra`.

---

## Part 1 — Verified Industry-Standard Gap List

### A. Backend Architecture & Horizontal Scalability
1. **`[P0]` Monolithic God-Files & Synchronous JSON Snapshots (`scripts/dev-server.ts`, `scripts/database-engine.ts`, `services/api`)**
   - **Code Evidence:** `scripts/dev-server.ts` (10,792 lines) dispatches 37 route modules backed by `scripts/database-engine.ts` (21,594 lines), which maintains an in-memory object graph and still invokes synchronous full-file JSON rewrites (`this.save(true)` called >25 times, e.g. `registerUser` at line `3880`). Meanwhile `services/api/src/routes/index.ts` (198 lines) only implements a small subset (`auth`, `wallet`, `posts`, `chat`, `status`, `alerts`) of the full API.
   - **Gap vs Industry Standard:** Multi-replica horizontal auto-scaling (`replicas: 2..10` in [sovra-node.yaml](file:///D:/Sovra/deploy/kubernetes/sovra-node.yaml)) requires stateless application pods backed cleanly by PostgreSQL + Redis across **all** 37 route groups, without synchronous JSON disk snapshots or split-brain dual server codebases. Even local 100-user registration bursts (`final-production-apex.test.ts`) took ~15s due to repeated synchronous `this.save(true)` flushes.

### B. L1 Blockchain, HSM Custody, Bridges & Light Client
2. **`[P0]` PKCS#11 HSM Signer Is Software-Mock / Error Stub (`chain/privval/hsm.go`)**
   - **Code Evidence:** [hsm.go](file:///D:/Sovra/chain/privval/hsm.go#L180-L218) signs in `SignerModeDevelopmentMock` using in-memory `fallbackPriv`, while `SignerModeProductionHardware` returns `"production PKCS#11 library '...' requires hardware daemon runtime"` / `"production PKCS#11 hardware dispatch requires active token"` instead of linking `miekg/pkcs11` or real TMKMS/YubiHSM2/CloudHSM CGo/FFI calls.
   - **Gap vs Industry Standard:** Production PoS validators require hardware-enforced Ed25519 signing via tested PKCS#11 / TMKMS / CloudHSM runtime integration.
3. **`[P0]` Simulated Fallback Paths in Cross-Chain Bridge / Superchat / Archival Routes**
   - **Code Evidence:**
     - [enterprise-protocol.routes.ts](file:///D:/Sovra/scripts/routes/enterprise-protocol.routes.ts#L1984-L2099): `/api/bridge/evm/settle` and `/api/bridge/solana/settle` fail closed when `SOVRA_REQUIRE_LIVE_CHAIN_RPC=true` without RPC URLs, **but** otherwise return synthetic `'0x' + crypto.randomBytes(32)` hashes marked `'COMMITTED_L2'` / `'COMMITTED_SOLANA_SPL'` without real on-chain transaction submission/receipt polling.
     - [enterprise-protocol.routes.ts](file:///D:/Sovra/scripts/routes/enterprise-protocol.routes.ts#L2161): `/api/media/archival/pin` fabricates synthetic `ar://...` Arweave TxIDs without real Arweave signing/bundling.
     - [live.routes.ts](file:///D:/Sovra/scripts/routes/live.routes.ts#L456): `/api/livestream/superchat` initializes a random `'0x' + crypto.randomBytes(32)` `txHash` when no signed CosmWasm transaction is submitted.
     - [wallet.routes.ts](file:///D:/Sovra/scripts/routes/wallet.routes.ts#L829) & line `2200`: `'simulated_ibc_'` proof fallback and `SIMULATED_TESTNET_DEBIT` fiat withdrawal path when external banking/L1 rails are unconfigured.
   - **Gap vs Industry Standard:** Exchanges/bridges/wallets must fail closed or move state through `PENDING_RELAY` -> verified on-chain confirmation receipts (never returning fabricated `txHash` strings marked `COMPLETED`/`COMMITTED`).
4. **`[P1]` Light Client Sync Simulation & Missing Standard ICS IBC Proofs (`packages/p2p/src/light-client.ts`, `chain/`)**
   - **Code Evidence:** [light-client.ts](file:///D:/Sovra/packages/p2p/src/light-client.ts#L217-L220) contains a default simulated fallback (`bytesReceived = 128`) when no `syncTransportFn` is injected; `chain/` uses custom JSON consensus/state rather than full standard Cosmos IBC ICS-02/03/04 light-client Merkle verification and state-sync snapshots.
5. **`[P0-OPS]` Historical Validator Keys in Git History & Local `sovrad` Fallback Cluster**
   - **Code Evidence:** `chain/mytestnet/node0..4/validator*.key.json` remain in Git history (`RISK-01`); additionally, `scripts/routes/live.routes.ts:441`, `scripts/chain-supervisor.ts:132-135,819-822`, and `scripts/database-engine.ts:9053,9082` still reference pre-rotation devnet/creator address `sovra12a806ca...` (whereas `economy.routes.ts` validator fallback and `chain/sovra-mainnet-node/genesis.json` use rotated validator addresses).

### C. Cryptography & Web UI Hygiene
6. **`[P1]` Production ZK Proving Ceremony & CSP Transport Tightening**
   - **Code Evidence:** [zk.ts](file:///D:/Sovra/packages/crypto/src/zk.ts) verifies BN254 Groth16 & Bit-OR range proofs, **but** no automated Circom `.wasm` + `.zkey` ceremony verification / client prover bundle pipeline is wired. [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts#L3477) permits `http:` and `ws:` in `Content-Security-Policy` `connect-src` and `'unsafe-inline'` in `style-src`. `scripts/views/scripts.view.ts:57211` still retains a static fallback address string `'sovra12a806ca82d506a025d580d40600abc77a69e10e7'`.

### D. Cloud-Native, Infrastructure & Runtime Security
7. **`[P0]` NGINX Terminates Only Plaintext HTTP Port 80 (`docker/nginx.conf`)**
   - **Code Evidence:** [nginx.conf](file:///D:/Sovra/docker/nginx.conf#L57-L65) sets `listen 80;` without a TLS `listen 443 ssl http2;` block or HTTPS redirect, and proxies `/rpc/` to `http://sovra_validator_rpc_pool` over plaintext HTTP.
8. **`[P1]` Kubernetes Manifest Security Hardening (`deploy/kubernetes/sovra-node.yaml`, `deploy/validators/docker-compose.validators.yml`)**
   - **Code Evidence:** [sovra-node.yaml](file:///D:/Sovra/deploy/kubernetes/sovra-node.yaml) lacks `NetworkPolicy` isolation (API / validators / DB / Redis), `PodDisruptionBudget`, `readOnlyRootFilesystem: true`, `capabilities.drop: ["ALL"]`, `seccompProfile: RuntimeDefault`, and immutable `@sha256:` image digests (`:v0.1.0` tag used); `tmkms-laddr` is `optional: true`. [docker-compose.validators.yml](file:///D:/Sovra/deploy/validators/docker-compose.validators.yml#L28-L32) runs `go run ./cmd/sovrad` on a source bind mount and exposes `26657`/`26660` on `0.0.0.0` without setting `SOVRA_P2P_STRICT_TLS=true` / `SOVRA_PRIVVAL_TLS_REQUIRED=true`.
9. **`[P0-ENV]` Unverified Live Container / Postgres / Redis / K8s Runtime**
   - **Evidence:** `docker`, `psql`, `redis-cli`, `kubectl` were confirmed **ABSENT** locally; TLS PostgreSQL (`sslmode=verify-full`), Redis TLS (`rediss://`), multi-replica session/rate-limit convergence, and live 4-node failover (`pnpm run test:infra`, 5 suites) are `NOT VERIFIED` against live daemons.

### E. Mobile AppSec (Android & iOS)
10. **`[P0]` iOS Native Security Parity Gap (`apps/sovra-mobile/ios/SovraMobile`)**
    - **Code Evidence:** iOS only implements BLE and Multipeer bridges (`SovraBleBridge.mm`, `SovraBleNativeModule.mm`, `SovraMultipeerBridge.mm`). Unlike Android, iOS has **zero** native Secure Enclave Keychain wrapper, **zero** `URLSession` SPKI TLS certificate pinning, **zero** Apple App Attest (`DCAppAttestService`), **zero** CallKit/PushKit VoIP bridge, placeholder EAS submit metadata ([eas.json](file:///D:/Sovra/apps/sovra-mobile/eas.json#L47-L51): `ascAppId: "1234567890"`, `appleTeamId: "SOVRATEAM01"`), and no macOS Xcode build verification in `mobile-release.yml`.
11. **`[P0]` Android Target SDK 34 vs Google Play API 35/36 Mandate & Unverified Device Runtime (`apps/sovra-mobile/android`)**
    - **Code Evidence:** [build.gradle](file:///D:/Sovra/apps/sovra-mobile/android/app/build.gradle#L8-L17) sets `compileSdk = 34` and `targetSdk = 34`, below current Google Play Store API 35/36 compliance targets; `apps/sovra-mobile/android/app/sovra-release-key.jks` sits on developer disk (gitignored, must be replaced by CI/KMS secret); `adb devices` showed **0** connected devices/emulators (on-device `BiometricPrompt`, Play Integrity token verification, and SPKI pinning runtime are `NOT VERIFIED`).

### F. Automated QA & Real-Browser / Device E2E
12. **`[P1]` Zero Automated Browser E2E (Playwright/Cypress) or Native Mobile UI Automation (Detox/Appium)**
    - **Code Evidence:** Root, `apps/sovra-app`, and `apps/sovra-mobile` `package.json` files contain zero Playwright/Cypress/Detox/Appium dependencies or scripts. Web DOM interactions, WebRTC browser codecs, IndexedDB E2EE storage, and Android/iOS WebView lifecycle remain verified only via Node HTTP/unit/JSDOM suites.

### G. Governance, Regulatory & Supply-Chain Ops
13. **`[P1]` Production Regulatory Execution & Third-Party Audits Pending**
    - **Evidence:** Code hooks exist for KYC webhooks, 1% TDS calculation, privacy/terms consent, and GDPR export, **but** production Sumsub/Onfido/Stripe Identity vendor credentials, legal FIU-IND/VASP registration, external tax/TDS filing & remittance pipeline, Store Data Safety/Privacy Nutrition submissions, `git filter-repo` history purge, and independent third-party pen-test / smart-contract audit remain uncompleted.

---

## Part 2 — Phased Implementation, Remediation, Audit & Test Blueprint

1. **Phase 1 — Backend & Database De-Monolithization (P0 Scaling):**
   - Route all 37 `scripts/routes/*.routes.ts` endpoints through stateless `@sovra/api` / `SovraStore` DAOs backed by PostgreSQL + Redis (`SharedSecurityStore`); remove remaining synchronous `this.save(true)` JSON rewrites in `scripts/database-engine.ts` hot paths (`registerUser`, transfers, orders, chat) or confine JSON snapshots strictly to explicit CLI export/backup jobs.
   - Audit every mutating handler under strict `PG` transactions + Redis distributed rate/nonce stores and run k6/load bursts verifying `100` concurrent registrations `< 1.5s`.
2. **Phase 2 — Real L1 Cryptography, PKCS#11 HSM, Bridges & Light Client (P0 Protocol):**
   - Implement real `miekg/pkcs11` CGo or verified TMKMS gRPC client in `chain/privval/hsm.go` (remove runtime error stubs; test against SoftHSM2 in CI).
   - Eliminate all `crypto.randomBytes(32)` synthetic `txHash`/`ar://`/`simulated_ibc_` fallbacks in `enterprise-protocol.routes.ts`, `live.routes.ts`, and `wallet.routes.ts`: require signed on-chain transactions or persist `PENDING_RELAY` intents reconciled strictly from verified EVM/Solana/Arweave/CosmWasm RPC finality receipts.
   - Wire SPV/Merkle block header + state-proof verification in `packages/p2p/src/light-client.ts` (fail closed without `simulated` fallback in strict/prod).
3. **Phase 3 — Cloud-Native TLS, NGINX, Kubernetes & Staging `test:infra` (P0 Infra):**
   - Upgrade `docker/nginx.conf` to TLS 1.3 (`listen 443 ssl http2;`, HTTP->HTTPS 301 redirect, mTLS/HTTPS proxy to validators).
   - Harden `deploy/kubernetes/sovra-node.yaml` with `NetworkPolicy`, `PodDisruptionBudget`, `readOnlyRootFilesystem: true`, `capabilities: drop: ["ALL"]`, `seccompProfile: RuntimeDefault`, non-optional `TMKMS_ADDRESS` in prod overlay, and `@sha256:` image digests; harden `deploy/validators/docker-compose.validators.yml` to run compiled distroless binaries with `127.0.0.1` port bindings and TLS enabled.
   - Provision staging Docker/Postgres/Redis/K8s + 4-node validator cluster and execute `corepack pnpm run test:infra` (all 5 suites green) plus `psql` SSL & `rediss://` failover tests.
4. **Phase 4 — Mobile Parity (Android API 35/36 + Full iOS Native Security):**
   - Bump Android `compileSdk` & `targetSdk` to `35` (or `36`) in `apps/sovra-mobile/android/app/build.gradle`; remove local `sovra-release-key.jks` from dev tree and inject signing keystore + `SOVRA_TLS_SPKI_PINS` + `SOVRA_CLOUD_PROJECT_NUMBER` exclusively via CI secrets; run instrumentation/UI tests on real Android emulator/device (`BiometricPrompt`, Play Integrity, SPKI pin mismatch test).
   - Implement iOS Swift/Obj-C native security modules in `apps/sovra-mobile/ios/SovraMobile`: `SovraKeychainEnclave` (Secure Enclave + FaceID `SecAccessControl`), `SovraUrlSessionPinningDelegate` (SPKI pinning), `SovraAppAttestModule` (`DCAppAttestService`), CallKit/PushKit native handlers, real `eas.json` Apple Team/ASC IDs, and macOS CI `xcodebuild` check.
5. **Phase 5 — Real Browser E2E, CSP Hardening & Cryptographic Ceremony:**
   - Tighten `scripts/dev-server.ts` CSP (`connect-src 'self' wss: https: stun: turns:` without `http:`/`ws:` in `NODE_ENV=production`), eliminate `style-src 'unsafe-inline'` via hashed/external stylesheets, and remove stale hardcoded creator/validator address literals from `scripts/views/scripts.view.ts`.
   - Add Playwright E2E suite (Chromium registration -> wallet -> E2EE chat -> WebRTC -> trading -> DSAR export -> CSP zero-violation check) and Detox/Appium mobile UI tests to `.github/workflows/ci.yml`.
6. **Phase 6 — Legal/Compliance, Git Purge & Independent Audits:**
   - Run `git filter-repo` across Git history to purge `chain/mytestnet/node0..4/validator*.key.json`, conduct offline HSM mainnet genesis ceremony, complete VASP/FIU-IND & KYC vendor onboarding, commission external pen-test + Go/CosmWasm audit, and archive signed audit attestations.

---

## Part 3 — Ready-to-Use Implementation, Remediation, Audit & Test Prompt

Copy and paste the prompt below for your next execution/remediation cycle:

```markdown
# SOVRA — FULL INDUSTRY-STANDARD REMEDIATION, HARDWARE/CLOUD HARDENING & END-TO-END CERTIFICATION PROMPT

Act as a Principal Distributed Systems Architect, Blockchain Protocol Security Engineer, Cloud-Native SRE, and Mobile AppSec Lead operating on `D:\Sovra`.

## NON-NEGOTIABLE RULES
1. Zero mocks, zero synthetic/random `txHash` (`0x...`) or `ar://` responses on financial/bridge/superchat paths, zero silent fallback to plaintext or single-node in-memory state in production.
2. Execute in phased checkpoints (Phases 1 -> 6). After EACH phase, run targeted build, lint, security, and integration tests and log exact command outputs before advancing.
3. Never weaken, skip, mute, or delete a failing test/security assertion to make CI green. Any external daemon check must run in a verified Docker/Kind/Emulator test harness or be explicitly quarantined in staging verification until daemons are running.

---

## PHASE 1 — De-Monolithize Persistence & Remove Synchronous JSON Bottlenecks
1. Audit `scripts/database-engine.ts` (`this.save(true)` calls) and `scripts/dev-server.ts` vs `services/api/src/`:
   - Migrate all financial, auth/session, chat, social, trading, and governance mutations in `scripts/routes/*.routes.ts` onto transactional PostgreSQL + Redis DAOs (`SovraStore` + `SharedSecurityStore`), eliminating synchronous full-file `dynamic-social-state.json` rewrites on hot API paths (`registerUser`, tipping, trading, messaging).
   - Ensure every mutating route enforces idempotency keys, `BigInt` base-unit accounting, and atomic transactions (`SELECT ... FOR UPDATE` / `BEGIN IMMEDIATE`).
2. **Test Gate 1:** Run `pnpm run test` plus a concurrency stress test firing 100 parallel `/api/user/register` and 100 parallel transfers; require `p95 < 1000ms` and `0` timeouts/locks.

## PHASE 2 — Hardware HSM (`PKCS#11`), Real Bridges & Merkle Light Client
1. `chain/privval/hsm.go`: Wire real `github.com/miekg/pkcs11` `C_Initialize`/`C_Login`/`C_Sign` (or verified TMKMS remote signer protocol) so `SignerModeProductionHardware` signs Ed25519 consensus votes inside an HSM; add SoftHSM2 integration tests verifying double-signing veto persistence and HSM audit-chain verification.
2. `scripts/routes/enterprise-protocol.routes.ts`, `scripts/routes/live.routes.ts`, `scripts/routes/wallet.routes.ts`:
   - Remove every synthetic `'0x' + crypto.randomBytes(32)` / `'simulated_ibc_'` / fake `ar://` return path. Require client-signed transactions or persist `PENDING_RELAY` records updated exclusively by verified on-chain RPC finality receipts (EVM/Solana/Arweave/CosmWasm).
3. `packages/p2p/src/light-client.ts`: Remove the simulated `128`-byte fallback; enforce trusted block-header signature + Merkle state-proof verification against Genesis/validator sets, failing closed when offline/unverified.
4. **Test Gate 2:** `cd chain && go vet ./... && go test -count=1 ./... && go build ./cmd/sovrad`, plus Vitest bridge/superchat/light-client fail-closed negative & receipt tests.

## PHASE 3 — Cloud-Native TLS (`NGINX`, `K8s`, `Compose`) & Live `test:infra` Verification
1. `docker/nginx.conf`: Add TLS 1.3 `listen 443 ssl http2;` with HSTS/CSP, HTTP->HTTPS 301 redirect, and HTTPS/mTLS upstreams for validator RPC proxy (no plaintext `http://` RPC forwarding).
2. `deploy/kubernetes/sovra-node.yaml`: Add strict `NetworkPolicy` isolation (API, validators, Postgres, Redis), `PodDisruptionBudget`, `readOnlyRootFilesystem: true`, `capabilities.drop: ["ALL"]`, `seccompProfile: RuntimeDefault`, mandatory `TMKMS_ADDRESS` in prod overlay, and immutable `@sha256:` OCI image digests.
3. `deploy/validators/docker-compose.validators.yml`: Replace runtime `go run` + source bind mounts with immutable compiled validator images, loopback-bound admin/metrics ports, `SOVRA_P2P_STRICT_TLS=true`, and `SOVRA_PRIVVAL_TLS_REQUIRED=true`.
4. **Test Gate 3 (Staging/Linux CI with Docker + Postgres + Redis + 4-Node L1 Cluster):**
   - Verify `psql` `sslmode=verify-full` + `rediss://` TLS handshakes, deploy Kind/K8s dry-run & pod probes, and run `corepack pnpm run test:infra` until all 5 external L1 cluster suites (`phase10-consensus-operations`, `p0-phase5-live-l1-cluster`, `phase15-2`, `phase15-5`, `phase15-6`) pass 100%.

## PHASE 4 — Mobile Security & Platform Parity (Android API 35/36 & iOS Native Security)
1. Android (`apps/sovra-mobile/android`):
   - Upgrade `compileSdk = 35` and `targetSdk = 35` (or current Play mandate `36`) in `app/build.gradle`.
   - Delete local `sovra-release-key.jks` from dev disk; configure Play App Signing & CI KMS secrets, enforce non-empty `SOVRA_TLS_SPKI_PINS` & `SOVRA_CLOUD_PROJECT_NUMBER` on release builds.
2. iOS (`apps/sovra-mobile/ios/SovraMobile`):
   - Implement Swift/Obj-C modules matching Android parity: Secure Enclave Keychain + FaceID (`BiometryCurrentSet`), `URLSessionDelegate` SPKI certificate pinning, Apple App Attest (`DCAppAttestService`), CallKit/PushKit VoIP support, valid Apple Team/ASC IDs in `eas.json`, and real `xcodebuild` CI step on `macos-latest`.
3. **Test Gate 4:** Run Android emulator/device instrumentation tests (`BiometricPrompt`, Play Integrity verification, pinned TLS failure against spoofed cert) and iOS `xcodebuild test`.

## PHASE 5 — Real Browser E2E (`Playwright`), CSP Strictness & ZK Ceremony
1. `scripts/dev-server.ts` & `scripts/views/scripts.view.ts`: Enforce strict `connect-src 'self' wss: https: stun: turns:` and eliminate `'unsafe-inline'` in `style-src` when `NODE_ENV=production`; remove legacy static fallback address `'sovra12a806ca...'` from `scripts.view.ts`.
2. Wire Circom `.wasm` + `.zkey` verification key provenance checks (`snarkjs` / BN254 verification hash locking) for production ZK proofs.
3. Install Playwright (`@playwright/test`) and run full Chromium E2E covering auth, E2EE Double Ratchet chat, WebRTC calls, wallet/orderbook trading, DSAR export, and zero CSP console errors; add Detox/Appium smoke suite for mobile WebView.
4. **Test Gate 5:** `pnpm run lint`, `pnpm run typecheck`, `npx tsc --noEmit`, `pnpm audit --prod --audit-level=high`, `pnpm run test`, `pnpm exec playwright test` -> 0 failures.

## PHASE 6 — Operational Cutover, Key Hygiene & Independent Audit Sign-Off
1. Run `git filter-repo` to purge legacy `chain/mytestnet/node0..4/validator*.key.json` blobs from Git history before external repo publication; perform an offline HSM genesis key ceremony for mainnet validators.
2. Complete VASP/FIU-IND KYC vendor secret provisioning, TDS remittance pipeline validation, Play Store Data Safety / App Store Privacy declarations, and external penetration + smart-contract audit.
3. Produce a final signed `docs/PRODUCTION_SIGNOFF_REPORT.md` containing exact post-edit hashes, CI run URLs, `test:infra` logs, Playwright trace summary, and third-party pentest closure status.
```
