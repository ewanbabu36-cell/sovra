# Sovra Phase 11.11 — Adversarial Security Audit Report

**Date:** 2026-12-20  
**Target:** `D:\Sovra\experimental\sovra-cosmos\` (`0.2.0-phase11-cosmos`)  
**Overall Phase 11.11 Status:** **NOT VERIFIED** *(local fuzzing, adversarial tx/gov/economic/DR/partition tests `PASS`; `-race` detector `BLOCKED` by `CGO_ENABLED=0`; `govulncheck` found 5 reachable stdlib/`x/net` vulns `FAIL`; external RPC pentest & Wasm fuzzing unexecuted)*

---

## 1. Adversarial Test Matrix

| Attack / Threat Vector | Test / Control | Result | Status |
|---|---|---|:---:|
| Bad Ed25519/secp256k1 tx signature | `Test07_InvalidTransactionRejection` | Rejected non-zero code | **PASS** |
| Cross-chain replay attack (wrong `chain_id`) | `Test07_InvalidTransactionRejection` | Rejected (`SIGN_MODE_DIRECT` binds `ChainID`) | **PASS** |
| Nonce/sequence replay | `Test07_InvalidTransactionRejection`, `TestCouncilSnapshotRestorePreservesRevocationsAndNonces`, `TestP11_PersistentGovSnapshotAcrossHardRestart` | Rejected before AND after hard restart | **PASS** |
| Fee underpayment / zero-fee spam | `Test07_InvalidTransactionRejection` (`fee=10 < 100`) | Rejected by `minFeeChecker` | **PASS** |
| Overdraft / insufficient funds | `Test07_InvalidTransactionRejection` (`25M > 20M`) | Failed; anti-spam fee deducted only (`500 uSOV`), Bob untouched | **PASS** |
| Direct user `MsgSend` into module account (`sovra_treasury`) | `Test07_InvalidTransactionRejection` | Rejected by `blockedAddrs` | **PASS** |
| Gas exhaustion / OOG (`gasLimit=100`) | `Test07_InvalidTransactionRejection` | Deterministic OOG rejection | **PASS** |
| Unauthorized denom mint / `> 100M` cap overflow | `TestP11_VestingSpendLockAndMintRestriction` | Rejected by `WithMintCoinsRestriction` | **PASS** |
| Vesting cliff / linear lock bypass | `TestP11_VestingSpendLockAndMintRestriction` | Rejected with `VESTING_LOCKED` | **PASS** |
| Compromised `9bc310b` key / duplicate pubkey / `power=0` / `max_gas=-1` / `31T` genesis | `Test08_InvalidValidatorRejection`, `TestCouncilDenylistAndDuplicatePubKeyGuards` | Rejected fail-closed | **PASS** |
| Forged/outsider/duplicate/revoked/post-sunset council approvals | `TestCouncilRejectsForgedWrongChainAndRevokedKeys`, `Test14_GovernanceAuthorizationAndEmergencyPause` | Rejected fail-closed | **PASS** |
| Tombstoned double-signer unjail attempt | `TestP11_DowntimeSlashingJailingAndDoubleSignEvidence` | Rejected permanently | **PASS** |
| Double-sign conflicting prevote across restart | `Test13_DoubleSignProtection` | Rejected by `FilePV` HWM | **PASS** |
| Backup secret leakage & manifest tampering / path traversal | `TestP11_BackupRestoreDRDrill`, `app.VerifySafeBackup` | Keys excluded; 1-byte flip -> `CHECKSUM_MISMATCH` | **PASS** |
| Secret leakage in logs / working tree | `TestP11_SecretScrubbingAndHardenedConfig`, `gitleaks detect --no-git` | Scrubbed; `gitleaks` exit `0` | **PASS** |
| Two-sided `2-vs-2` split-brain consensus attack | `TestP11_TrueTwoSided2vs2PartitionAndLatency` | Zero fork; both halves halt; clean converge on heal | **PASS** |
| Fuzzing: `FuzzGovVerifyAndDenylist` (`5s` / `6.421s` total) | `8,969` execs (`1,574/sec`, `34` corpus entries) | Zero crashes, zero `3-of-5` bypasses | **PASS** |
| Fuzzing: `FuzzResolveEpochAndFeeBurn` (`5s` / `5.467s` total) | `9,099` execs (`1,773/sec`, `8` corpus entries) | Zero panics, zero cap/fee/ratio violations | **PASS** |
| Fuzzing: `FuzzValidateGenesisDoc` (seed corpus only) | `4/4` seeds pass; live `5s` fuzz stalled under `0.6 GiB` free RAM | Seed-only — timed fuzz incomplete | **NOT VERIFIED** |
| Go race detector (`go test -race`) | `go test -race ./x/sovragov` | Failed `RACE_EXIT=2` (`-race requires cgo; enable cgo by setting CGO_ENABLED=1`) | **BLOCKED** |
| Reachable dependency vulnerabilities | `govulncheck -mode=binary` | **`GOVULNCHECK_BIN_EXIT=3`**: 5 reachable vulns in `go1.27.4` stdlib & `x/net@v0.58.0` | **FAIL** |
| Live Git history secret scan (`636` commits) | `gitleaks detect --source D:\Sovra --redact` | **`373` historical findings** (`RISK-001` OPEN; awaiting authorized rewrite) | **FAIL** |
| Malicious Wasm contract / IBC relayer / external HTTP RPC pentest | External deps absent | Unexecuted | **NOT VERIFIED** |
