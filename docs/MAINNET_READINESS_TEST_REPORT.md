# Sovra Coin (`SOV`) — Final Pre-Testnet Hardening Test Report

**Date:** `2026-12-23`  
**Branch:** `phase8/security-certification` (remote `origin`: `https://github.com/ewanbabu36-cell/sovra.git`)  
**Host Toolchain:** `go1.27.5 windows/amd64` (`CGO_ENABLED=0`), Node `v24.19.0`, Vitest `v5.1.2`, JDK `25.0.5`, Gradle `8.3` (offline), `gitleaks`, `govulncheck`  
**Final Public Mainnet & Real-Money Verdict:** **`NO-GO`** (see [`MAINNET_BLOCKER_REGISTER.md`](file:///D:/Sovra/docs/MAINNET_BLOCKER_REGISTER.md) & [`MAINNET_LAUNCH_RUNBOOK.md`](file:///D:/Sovra/docs/MAINNET_LAUNCH_RUNBOOK.md))

---

## 1. Exact Measured Gate Results (Final Pre-Testnet Closure)

| Gate | Command / Scope | Exit | Measured Result | Duration |
|---|---|---:|---|---|
| **Phase 1 — Float SQL Audit** | `Select-String -Path scripts/routes/*.ts,scripts/database-engine.ts,scripts/database-sqlite.ts -Pattern "balance_sov\s*[+-]\s*\?"` | `0` | **`MATCH_COUNT=0`** (all 16 remaining DB engine mutations converted to exact `BigInt` `uSOV`) | `< 1s` |
| **Phase 1 — Security Vitest** | 8 suites (`phase1-gate`, `phase2-pou-and-bech32`, `phase4-and-phase5`, `real-money-gate-rehearsal`, `risk-management-engine`, `risk001-*`, `six_modules_remediation`) | `0` | **8/8 files, 75/75 tests PASS** | `13.16s` |
| **Phase 2 — Go Vet & Builds** | `go vet ./...`, `go build ./cmd/sovra-cosmosd`, `go build ./cmd/sovra-txtest` | `0` | `sovra-cosmosd-final.exe` SHA-256: `C0CB47424A7FD25C06DACA80D7FC44AE5946EE7E6F60401ACB738241A82F2020`; `sovra-txtest.exe` SHA-256: `0B33C66B5996FD4B345D69E74D44746420F4D5EF823161FF5385E0962D38795A` | build OK |
| **Phase 2 — Live Signed `COMMITTED` E2E** | `verify-l1-relayer-e2e.ts --binary ... --txtest ...` | `0` | **PASS**: 4-node live consensus (`chain_id=sovra-e2e-1`, `height=3`, `app_hash=541845944C7500F0EB87EB8A2E91684C006B89BC512B984095D4833D036C0C00`), ABCI queries (`total_bonded_usov=4000000000`), offline deferral `RECONCILIATION_REQUIRED`, node0 failover **`2445ms`** (`3/4`, height `5 -> 6`), invalid payload CheckTx reject → atomic refund (`bal=100`), **real signed protobuf `COMMITTED`** (`txHash=6239E4C7094A3C8EFC472456CAFAD5959CED51B99791A9EEB471C683245D7B1D`, height `8`, on-chain `Query/Balance` = **`25000000 uSOV`**), duplicate idempotency blocked, key-free backup (`0` keys) & tamper rejected (`exit=1`) | `1m 6s` |
| **Phase 2 — 3x Go Suite (`BLK-011`)** | 3 consecutive `go test -count=1 -timeout 120s ./...` | `0` | **3/3 PASS** (`tests`: `47.078s`, `47.060s`, `46.960s`; `app`/`sovragov`/`sovraissuance` PASS all 3 runs; **0 panics** → `BLK-011` **CLOSED**) | `3m 8s` |
| **Phase 3 — Android Kotlin** | `gradlew.bat :app:testDebugUnitTest --offline` | `0` | **BUILD SUCCESSFUL**, `SovraKeystoreNative.deriveCosmosAddressFromDid` exposed, strict cross-runtime parity `sovra17gjqagnuj05pffcpczpn3erajjkt39yzum9pzg`, `build.gradle` release signing verified fail-closed | `1m 49s` |
| **Phase 3 — Mobile Vitest** | `vitest run apps/sovra-mobile/test/pou-and-bech32.test.ts` | `0` | **4/4 PASS** (Play Integrity fail-closed + exact DID Bech32 parity) | `7.65s` |
| **Phase 4 — Typecheck & Security** | `tsc --noEmit`, `gitleaks --no-git`, `check-compromised-validator-keys.ts`, `git diff --stat -- chain/` | `0` | **`TSC_EXIT=0`**, **`457.32 KB` / 0 leaks**, **`26` files clean**, **`chain/` diff empty** | `< 20s` |
| **Phase 4 — Linux CI Check** | `gh auth status` | `N/A` | `gh` CLI absent on Windows host → **`BLK-005` stays `BLOCKED`** (exact trigger command ready in `MAINNET_LAUNCH_RUNBOOK.md`) | — |

---

## 2. Files Added / Modified in This Run

- **Phase 1:** [`database-engine.ts`](file:///D:/Sovra/scripts/database-engine.ts), [`database-sqlite.ts`](file:///D:/Sovra/scripts/database-sqlite.ts) (all 16 raw SQL float balance writes converted to `BigInt` `uSOV`)
- **Phase 2:** [`cmd/sovra-txtest/main.go`](file:///D:/Sovra/experimental/sovra-cosmos/cmd/sovra-txtest/main.go) (test-only protobuf signer/query encoder), [`verify-l1-relayer-e2e.ts`](file:///D:/Sovra/scripts/infra/verify-l1-relayer-e2e.ts), [`testnet_cluster_test.go`](file:///D:/Sovra/experimental/sovra-cosmos/tests/testnet_cluster_test.go), [`phase11_modules_and_security_test.go`](file:///D:/Sovra/experimental/sovra-cosmos/tests/phase11_modules_and_security_test.go)
- **Phase 3:** [`MainActivity.kt`](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/MainActivity.kt) (`deriveCosmosAddressFromDid` read-only JS bridge), [`SovraBech32ParityTest.kt`](file:///D:/Sovra/apps/sovra-mobile/android/app/src/test/java/network/sovra/mobile/SovraBech32ParityTest.kt), [`pou-and-bech32.test.ts`](file:///D:/Sovra/apps/sovra-mobile/test/pou-and-bech32.test.ts)
- **Phase 4:** [`MAINNET_BLOCKER_REGISTER.md`](file:///D:/Sovra/docs/MAINNET_BLOCKER_REGISTER.md), this report.

---

## 3. Strictly Remaining `BLOCKED` / `NOT VERIFIED`

- `BLK-001`, `BLK-002` (`RISK-001` `git-filter-repo` history cleanup & `sovra-mainnet-2` genesis ceremony)
- `BLK-003` (Tokenomics ratification sign-off)
- `BLK-004` (`GO-2026-5932` upstream `openpgp` deprecated, VEX non-reachable, `Fixed in: N/A`)
- `BLK-005` (Linux CI runner: `-race`, fuzzing `>= 60s`, `wasmd v0.61.17`, `ibc-go/v10 v10.7.0`, `docker compose config`, `promtool`)
- `BLK-006`, `BLK-007` (Physical FIPS 140-3 HSM + TMKMS live sign/restart drill, 4-org WAN testnet & 60-day soak)
- `BLK-008`, `BLK-009` (FIU-IND registration, legal opinion, live PSP/KYC approvals, 3rd-party security audit)
