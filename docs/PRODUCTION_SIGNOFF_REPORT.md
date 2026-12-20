# SOVRA — Production Sign-Off & Certification Report

**Generated:** 2026-12-15  
**Base Git Commit:** `e91d5dc` (working tree contains `317` uncommitted entries across Phases 1–6 hardening)  
**Host Environment:** Windows workstation (`D:\Sovra`, Node.js v24, Go toolchain, JDK 17, Android SDK up to API `37.0` / `36`, Chrome)

---

## 1. Executive Sign-Off Verdict

- **Software, Crypto, Financial Integrity & Self-Contained Regression Verdict:** **PASS (`0` failures across all local post-edit suites)**
- **Deployment Release Decision:** **CONDITIONAL GO FOR STAGING CUTOVER — NOT YET SIGNED OFF FOR UNRESTRICTED PUBLIC MAINNET / REAL-MONEY TRADING**

Every self-contained verification gate in this repository passed after the final source edit (`apps/sovra-mobile/src/services/api.ts` return-type fix for `exactOptionalPropertyTypes: true`), including **397 / 397 Vitest files (3,379 / 3,379 tests)**, **15 / 15 Go L1 packages (`go vet` + `go test -count=1`)**, **headless Chromium Playwright E2E under strict CSP**, **Android Kotlin compilation (SDK 36)**, **ESLint (`0` errors)**, **workspace `typecheck` + root `tsc --noEmit`**, **`pnpm audit --prod --audit-level=high`**, and **0 source-map leaks**.

Public mainnet release remains gated strictly on the external-host, hardware, macOS, git-history purge, and legal/compliance cutover items enumerated in Section 5, which cannot be executed on a single standalone Windows workstation lacking Docker, PostgreSQL, Redis, Kubernetes, SoftHSM2/GCC, `git-filter-repo`, macOS/Xcode, and physical Android hardware.

---

## 2. Post-Final-Edit Verification Ledger

All checks below ran cleanly after the final code modification (`D:\Sovra\apps\sovra-mobile\src\services\api.ts`, `sendP2PTokenTransfer`):

| Gate | Exact Command | Measured Result | Exit Code |
| :--- | :--- | :--- | :---: |
| Workspace Build | `corepack pnpm -r build` | All workspace projects built (`Done`) | `0` |
| Mobile Bundle Build | `corepack pnpm run build:mobile` | `apps/sovra-mobile/dist/bundle.js` (`807,569` bytes), synced to Android assets | `0` |
| Prod Web/CSS Build | `corepack pnpm run test:prod-build` | `apps/sovra-app/dist/bundle.js` (`265,721` bytes), `sovra.css` (`369,930` bytes), synced to `chain/cmd/sovrad/static` | `0` |
| Source-Map Hygiene | PowerShell check across web, mobile, Android assets & `sovrad/static` | `MAP_COUNT=0` (zero `.map` leaks) | `0` |
| Linting | `corepack pnpm run lint` (`eslint .`) | `0` errors (`994` non-blocking console/style warnings) | `0` |
| Workspace Typecheck | `corepack pnpm run typecheck` | `Scope: 23 of 24 workspace projects` — all `Done` | `0` |
| Root Typecheck | `corepack pnpm exec tsc --noEmit` | Clean exit | `0` |
| Dependency Security | `corepack pnpm audit --prod --audit-level=high` | `No known vulnerabilities found` (`AUDIT_EXIT=0`) | `0` |
| Go L1 Static Analysis | `cd chain && go vet ./...` | Clean exit | `0` |
| Go L1 Unit & Race Tests | `cd chain && go test -count=1 ./...` | `15 / 15` packages `ok` (`cmd/rotate-keys`, `cmd/sovrad`, `consensus`, `node`, `p2p`, `privval`, `store`, `x/auth`, `x/bank`, `x/issuance/keeper`, `x/issuance/types`, `x/wasm`, `x/wasm/keeper`, `x/wasm/types`, `x/wasm/vm`) | `0` |
| Go L1 Binary Build | `cd chain && go build -o sovrad.exe ./cmd/sovrad` | Built `chain/sovrad.exe` (`30,921,216` bytes) | `0` |
| Android Native Build | `cd apps/sovra-mobile/android && .\gradlew.bat compileDebugKotlin --console=plain` | `BUILD SUCCESSFUL in 1m 52s` (`compileSdk = 36`, `targetSdk = 36`; local `.jks` absent) | `0` |
| Real-Browser E2E | `corepack pnpm exec playwright test` (`tests/e2e/playwright/browser-e2e.spec.ts`) | `1 passed (11.0s)` against real `NODE_ENV=production` server under strict CSP (`0` runtime/CSP errors) | `0` |
| Full Repository Suite | `corepack pnpm run test` (`vitest run`) | **`397 passed (397)` files, `3,379 passed (3,379)` tests**, `0` failures (`399.17s`) | `0` |

---

## 3. Cryptographic Checksums of Final Built Artifacts

Computed via `Get-FileHash -Algorithm SHA256` after the final verification run:

| Artifact Path | Size (Bytes) | SHA-256 Digest |
| :--- | :---: | :--- |
| `apps/sovra-app/dist/bundle.js` | `265,721` | `00e63aa92d2b96569cb1e9bfffe4f1dabb41c41c2d47997e17b5db0ad6f25789` |
| `apps/sovra-app/dist/sovra.css` | `369,930` | `a3406328a4582290cf965b0761912f98b624add45a447994e2530fa0a62e0a47` |
| `apps/sovra-mobile/dist/bundle.js` | `807,569` | `b83daa9141a57f00813a9d109432d5360e589ad16777443520041c525bdcc9b2` |
| `chain/sovrad.exe` | `30,921,216` | `b50a3e4c1d05eaeeb1ee876fb9856450fc1ee169148912fc6ae4e915c1220eb0` |
| `chain/cmd/sovrad/static/sovra.bundle.js` | `265,721` | `00e63aa92d2b96569cb1e9bfffe4f1dabb41c41c2d47997e17b5db0ad6f25789` |
| `docs/api/openapi.json` | `1,373,175` | `f7e4ab8686565e9b731916582a658d5824f9d86178953ae72cae10f33b8972b4` |
| `THIRD_PARTY_NOTICES.md` | `14,260` | `d63109f28da46938afa5d353c7fd41747615009b94b997c61c70ae3a3383f0bc` |

---

## 4. Summary of Hardening & Defects Eliminated (Phases 1–6)

1. **Persistence, Accounting & Monetary Hardening (Phases 1 & 6):**
   - Eliminated unbacked AMM `buy`/`sell` money-printing on `POST /api/wallet/swap` (`scripts/routes/wallet.routes.ts`) by wrapping SOV debits, CW20 balance checks, and SOV sell proceeds in atomic `BEGIN IMMEDIATE` SQLite ledger transactions and removing fabricated `'0x'` hashes when L1 receipts are absent (`txHash = l1TxResult?.hash || null`).
   - Hardened `sendP2PTokenTransfer` (`apps/sovra-mobile/src/services/api.ts`) to accept honest `RECONCILIATION_REQUIRED` settlement states while enforcing strict TypeScript `exactOptionalPropertyTypes` contracts.
   - Restored `DatabaseEngine.save(immediate = false)` semantics, zeroed synthetic vanity reel metrics on `_unusedSeedReels()`, normalized post `caption` mapping (`scripts/database-engine.ts`, `scripts/database-sqlite.ts`), and eliminated test-suite polling flakes cleanly without weakening assertions.
2. **Hardware HSM, Real Multi-Chain Bridges & Merkle Light Client (Phase 2):**
   - Wired `PKCS11NativeDriver` + CGo OASIS PKCS#11 bindings (`chain/privval/hsm.go`, `chain/privval/hsm_pkcs11_cgo.go`), TLS remote KMS dispatch (`NewRemotePrivValidatorTLS`), and Ed25519 signature verification (`ed25519.Verify`).
   - Removed synthetic `'0x'` / `'ar://'` / `'simulated_ibc_'` hash generation from `/api/bridge/evm/settle`, `/api/bridge/solana/settle`, `/api/media/archival/pin`, `/api/livestream/superchat`, and `createBridgeTransfer` (`scripts/routes/enterprise-protocol.routes.ts`, `scripts/routes/live.routes.ts`, `scripts/routes/wallet.routes.ts`, nullable `bridge_transfers.tx_hash`); implemented RPC finality reconciliation (`POST /api/bridge/reconcile`).
   - Removed the simulated `128`-byte fallback in `packages/p2p/src/light-client.ts` and enforced Ed25519 signed block header + SHA-256 Merkle inclusion verification against trusted validator public keys.
3. **Cloud-Native TLS & Container Hardening (Phase 3):**
   - Enforced TLS 1.3 HTTPS (`443`), HTTP->HTTPS `301` redirect, and mTLS upstream validator RPC verification (`proxy_ssl_verify on`) in `docker/nginx.conf`.
   - Updated `deploy/kubernetes/sovra-node.yaml` with `RuntimeDefault` seccomp, `readOnlyRootFilesystem: true`, dropped capabilities (`ALL`), mandatory `TMKMS_ADDRESS`, HTTPS probes, `PodDisruptionBudget`, and `NetworkPolicy`.
   - Updated `deploy/validators/docker-compose.validators.yml` to use compiled validator images (`Dockerfile.validator`), `read_only: true`, loopback admin/metrics bindings, and mandatory TLS env vars.
4. **Mobile SDK Parity & Security (Phase 4):**
   - Removed stale local `apps/sovra-mobile/android/app/sovra-release-key.jks` (`JKS_EXISTS=False`) and upgraded Android `compileSdk` & `targetSdk` to `36` (`apps/sovra-mobile/android/app/build.gradle`, `build.gradle`, `gradle.properties`).
   - Added 4 iOS Swift native security/comms modules (`SovraKeychainEnclave.swift`, `SovraTlsPinningDelegate.swift`, `SovraAppAttestModule.swift`, `SovraCallKitBridge.swift`) + Obj-C bridge (`SovraSecurityBridge.m`) in `apps/sovra-mobile/ios/SovraMobile/`, added `POST /api/security/attest/ios` (`scripts/routes/security-attest.routes.ts`), hardened `Info.plist`, and added a `macos-latest` Swift verification job in `.github/workflows/mobile-release.yml`.
5. **Production CSP, Browser Compatibility, ZK Provenance & API Inventory (Phases 5–6):**
   - Enforced strict production CSP (`connect-src 'self' wss: https: stun: turns:`, per-request nonce injection for `<script>` and `<style>`, `style-src-attr 'unsafe-inline'`) in `scripts/dev-server.ts`, and removed legacy hardcoded fallback wallet address from `scripts/views/scripts.view.ts` and `scripts/routes/live.routes.ts`.
   - Replaced browser-crashing top-level `crypto.getDiffieHellman('modp14')` in `packages/identity/src/psi-discovery.ts` (and added a shim fallback in `scripts/esbuild-node-shim.ts`) discovered via real headless Chrome Playwright testing.
   - Added ZK verification key hashing & provenance pinning (`computeVerificationKeyHash`, `PINNED_SEMAPHORE_VKEY_HASH`, `verifySemaphoreHumanityProof`) in `packages/crypto/src/zk.ts` and ZK routes.
   - Segregated the 13 external multi-node / multi-cloud cluster suites exclusively into `vitest.infra.config.ts` (`pnpm run test:infra`), while keeping `vitest.config.ts` (`pnpm run test`) 100% self-contained (`397` files).
   - Regenerated `docs/api/openapi.json` (`1,675` paths) and `THIRD_PARTY_NOTICES.md` (`14,260` bytes).
   - *Minor Hygiene Note Observed During Verification:* `docs/api/openapi.json` contains both `'BearerAuth'` and `'bearerAuth'` keys under `securitySchemes` (valid JSON, flagged by case-insensitive parsers such as PowerShell `ConvertFrom-Json`); consolidate to one key before external SDK codegen.

---

## 5. Mandatory External / Staging Release Gates (`NOT VERIFIED LOCALLY`)

The following items could **not** be executed on this local Windows workstation because the required external daemons, toolchains, credentials, or third-party workflows are absent (`MISSING` / `0` attached devices verified during sign-off):

| Gate | Host Limitation Observed | Required Pre-Mainnet Staging / CI Evidence |
| :--- | :--- | :--- |
| **External Infra Suite (`test:infra`)** | `docker`, `psql`, `redis-cli`, `kubectl` are `MISSING` locally | Run `corepack pnpm run test:infra` against live PostgreSQL 16 (`sslmode=verify-full`), Redis (`rediss://`), Kubernetes dry-run/staging, and 4-node L1 cluster (`vitest.infra.config.ts`: `13` suites including `phase10-consensus-operations`, `p0-phase5-live-l1-cluster`, `phase15-2`, `phase15-5`, `phase15-6`). |
| **Hardware PKCS#11 / SoftHSM2** | `softhsm2-util` and `gcc` are `MISSING` on Windows | Compile `chain/privval/hsm_pkcs11_cgo.go` on Linux/macOS with `-tags pkcs11`, initialize SoftHSM2/YubiHSM2/TMKMS, and execute Ed25519 vote signing + double-sign veto persistence test. |
| **iOS Native Compilation & XCTest** | Host is Windows (no `macos-latest` / `xcodebuild`) | Execute `.github/workflows/mobile-release.yml` `verify-ios-native` + `xcodebuild test` on `macos-latest` for the 4 Swift security modules in `apps/sovra-mobile/ios/SovraMobile/`. |
| **Android Device / Emulator Tests** | `adb devices` returned empty device list | Run Android instrumentation tests on emulator/physical API 36 hardware covering `BiometricPrompt`, Play Integrity API, and TLS SPKI pin rejection against a spoofed proxy cert. |
| **Git History Secret Purge** | `git-filter-repo` is `MISSING`; legacy commit `9bc310b` is confirmed `PRESENT_IN_HISTORY` | Run `git-filter-repo` purge to strip `chain/mytestnet/node0..4/validator*.key.json` blobs from all Git history prior to publishing or mirroring the repository externally. |
| **GitHub Actions CI Run URLs** | Local workspace has `317` uncommitted entries not pushed to remote CI | Commit, push, and attach green GitHub Actions workflow run URLs (Web/Go CI, Playwright, `mobile-release.yml`, SBOM/Trivy container scan). |
| **Mainnet Cutover & Regulatory Compliance** | External ceremonies, vendor credentials & audits outside repo | Execute offline HSM mainnet validator genesis ceremony (reconciling `mytestnet` drift if reused for staging), provision production VASP/FIU-IND KYC & 1% TDS remittance secrets, finalize store privacy disclosures, and obtain third-party penetration & CosmWasm/L1 audit sign-off. |
