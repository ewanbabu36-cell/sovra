# SOVRA — Industry-Standard Remediation Verification & Certification Report

**Repository:** `D:\Sovra`  
**Audit & Verification Date:** 2026-12-07  
**Verification Scope:** Post-final-edit static analysis, builds, Go L1 consensus/store/wasm tests, Android Kotlin compilation, and self-contained TypeScript/Node test suite; plus explicit separation of external daemon/cluster/device checks that remain `NOT VERIFIED` locally.

---

## 1. Verdict Summary

| Verification Gate | Command Executed | Scope / Result | Status |
| :--- | :--- | :--- | :--- |
| Full Self-Contained Test Suite | `corepack pnpm run test` | `402` test files passed (`3,426` tests passed, `0` failed, `0` skipped) in `423.79s`; `.sovra-vitest-storage` cleanup confirmed (`Test-Path` = `False`) | **PASSED** (post-final-edit) |
| ESLint & Security Rules | `corepack pnpm run lint` | `0` errors (`994` `no-console` warnings), exit `0` | **PASSED** |
| Monorepo TypeScript Check | `corepack pnpm run typecheck` | `23 of 24` workspace projects (`tsc -p tsconfig.json --noEmit`), exit `0` | **PASSED** |
| Root Solution `tsc` Check | `corepack pnpm exec tsc --noEmit` | Exit `0` | **PASSED** |
| Dependency Security Audit | `corepack pnpm audit --prod --audit-level=high` | `0` known high/critical vulnerabilities (`No known vulnerabilities found`), exit `0` | **PASSED** |
| Production JS/Mobile Bundles & Source Map Hygiene | `corepack pnpm --filter @sovra/app build`, `pnpm run build:mobile`, `pnpm run test:prod-build` | Exit `0` across all 3 builds; `0` `.map` files in `apps/sovra-app/dist`, `apps/sovra-mobile/dist`, `apps/sovra-mobile/android/app/src/main/assets`, `chain/cmd/sovrad/static` | **PASSED** |
| Go L1 Chain Vet, Tests & Binary Build | `go vet ./...`, `go test -count=1 ./...`, `go build -o sovrad.exe ./cmd/sovrad` | All `15` Go packages passed (`cmd/rotate-keys`, `cmd/sovrad`, `consensus`, `node`, `p2p`, `privval`, `store`, `x/auth`, `x/bank`, `x/issuance/keeper`, `x/issuance/types`, `x/wasm`, `x/wasm/keeper`, `x/wasm/types`, `x/wasm/vm`), exit `0` | **PASSED** |
| Android Kotlin Build | `.\gradlew.bat compileDebugKotlin --console=plain` (JDK `17.0.20.101-hotspot`) | `BUILD SUCCESSFUL in 1m 1s`, exit `0` | **PASSED** |
| GitHub Actions SHA Pinning Sweep | `Select-String .github\workflows\*.yml uses:\|permissions:` | All actions in `ci.yml`, `mobile-release.yml`, and `production-release.yml` pinned to 40-char commit SHAs with explicit job `permissions` | **VERIFIED** |
| Plaintext Validator Keys / Private Key Leak Sweep | `Get-ChildItem ... Select-String` | `0` `validator-*.key.json` files under `chain/`; `0` leaked private keys or `sk_live_`/`ghp_`/`0xdeadbeef` literals outside scrubbers/tests | **VERIFIED** |
| External Multi-Node Cluster Suite | `corepack pnpm run test:infra` (`vitest.infra.config.ts`) | `5` suites excluded from default runner; **not executed against live external cluster** | **NOT VERIFIED LOCALLY** |
| Live Container / DB / Redis / K8s / Physical Device | Host tool probe & `adb devices` | `docker`, `psql`, `redis-cli`, `kubectl` **ABSENT**; `adb` **PRESENT** with `0` attached devices | **NOT VERIFIED LOCALLY** |

---

## 2. Suites Routed to `vitest.infra.config.ts` (`pnpm run test:infra`)

These `5` integration/security suites require an active external multi-validator L1 CometBFT daemon cluster (`127.0.0.1:26657–26687`) and are intentionally separated from the self-contained single-host suite without weakening their assertions:

1. [phase10-consensus-operations.test.ts](file:///D:/Sovra/tests/integration/phase10-consensus-operations.test.ts)
2. [p0-phase5-live-l1-cluster.test.ts](file:///D:/Sovra/tests/integration/p0-phase5-live-l1-cluster.test.ts) (extracted from the 2 external `:26657` RPC probes in `p0-phase5-verification.test.ts`; the remaining 9 self-contained P0 assertions in `p0-phase5-verification.test.ts` continue to run in `pnpm run test`)
3. [phase15-2-validator-rotation-recovery.test.ts](file:///D:/Sovra/tests/security/phase15-2-validator-rotation-recovery.test.ts)
4. [phase15-5-live-recovery.test.ts](file:///D:/Sovra/tests/security/phase15-5-live-recovery.test.ts)
5. [phase15-6-adversarial-audit.test.ts](file:///D:/Sovra/tests/security/phase15-6-adversarial-audit.test.ts)

---

## 3. Staging & Pre-Production Execution Checklist (`NOT VERIFIED` on Local Windows Host)

Run all items below in a staging Linux/macOS/CI environment prior to public mainnet/production cutover:

1. **Docker & Compose TLS Handshake Verification (`docker` absent locally):**
   - Bring up [docker-compose.decoupled.yml](file:///D:/Sovra/docker/docker-compose.decoupled.yml) and [deploy/docker-compose.prod.yml](file:///D:/Sovra/deploy/docker-compose.prod.yml) with TLS certs mounted.
   - Verify `psql` with `sslmode=verify-full` and `redis-cli --tls` fail closed on non-TLS attempts.
2. **4-Node BFT L1 Cluster & `test:infra` Run (`127.0.0.1:26657–26687`):**
   - Launch a 4-validator `sovrad` cluster with `SOVRA_P2P_STRICT_TLS=true` and `SOVRA_PRIVVAL_TLS_REQUIRED=true`, then run `corepack pnpm run test:infra` until all 5 external cluster suites pass.
3. **Kubernetes Apply & Network/Pod Security Check (`kubectl` absent locally):**
   - Validate [sovra-node.yaml](file:///D:/Sovra/deploy/kubernetes/sovra-node.yaml) in staging Kubernetes (`kubectl apply --dry-run=server`, verify `NetworkPolicy`, `PodDisruptionBudget`, `/livez`, `/readyz`, HPA).
4. **Physical Android & Play Integrity Runtime Verification (`adb devices` empty locally):**
   - Install signed release build on physical Android hardware, verify `BiometricPrompt` + StrongBox/Keystore wrapping, Google Play Integrity token verification against `/api/security/attest/verify`, and OkHttp SPKI TLS pin rejection against an untrusted proxy.
5. **Operator Key Custody & Git History Purge (`RISK-01`):**
   - Execute `git filter-repo` to purge historical `chain/mytestnet/node0..4/validator*.key.json` commits from all remotes before opening repositories publicly, and conduct an offline HSM genesis key ceremony for production validator keys.
