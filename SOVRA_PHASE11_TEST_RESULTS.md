# Sovra Phase 11 — Complete Reproducible Test Results

**Date:** 2026-12-20  
**Module:** `D:\Sovra\experimental\sovra-cosmos\` (`0.2.0-phase11-cosmos`)  
**Host:** Windows 11 (`7.79 GiB` total RAM, `0.54–0.64 GiB` free), `go1.27.4 windows/amd64`, `CGO_ENABLED=0`  
**Note:** All results below were freshly executed during Phase 11 (zero reused Phase 10 outputs).

---

## 1. Suite Summary

| Check | Exact Command | Result / Timing | Status |
|---|---|---|:---:|
| Clean binary build | `go build -o "$env:TEMP\sovra-cosmosd-p11.exe" ./cmd/sovra-cosmosd` | Exit `0`, `125,494,272` B, SHA-256 `673AAEEDF34AB4EC02D3F7C88C580DAF87E796CDBB713AF2E51034479DEA8517` (deleted after smoke test) | **PASS** |
| `go vet ./...` | `go vet ./...` | Exit `0` (`GOVET_OK`) | **PASS** |
| `app` package | `go test -v -count=1 ./app` | `0.507s` — `FuzzValidateGenesisDoc` `4/4` seeds pass | **PASS** |
| `tests` package (`19/19` funcs) | `go test -v -count=1 -timeout 300s ./tests` | `44.474s` — ALL `19/19` pass (11 Phase 10 + 8 Phase 11) | **PASS** |
| `x/sovragov` (`5/5` funcs) | `go test -v -count=1 ./x/sovragov` | `0.529s` — `4` tests + `FuzzGovVerifyAndDenylist` `3/3` seeds | **PASS** |
| `x/sovraissuance` (`5/5` funcs) | `go test -v -count=1 ./x/sovraissuance` | `0.711s` — `4` tests + `FuzzResolveEpochAndFeeBurn` `4/4` seeds | **PASS** |
| Fuzz `x/sovragov` (`5s`) | `go test -fuzz=FuzzGovVerifyAndDenylist -fuzztime=5s -run=^$ ./x/sovragov` | `6.421s`, `8,969` execs (`1,574/sec`, `34` interesting), exit `0` | **PASS** |
| Fuzz `x/sovraissuance` (`5s`) | `go test -fuzz=FuzzResolveEpochAndFeeBurn -fuzztime=5s -run=^$ ./x/sovraissuance` | `5.467s`, `9,099` execs (`1,773/sec`, `8` interesting), exit `0` | **PASS** |
| Fuzz `app` (`5s`) | `go test -fuzz=FuzzValidateGenesisDoc -fuzztime=5s -run=^$ ./app` | Stalled/canceled under `0.6 GiB` free RAM (seed corpus passes) | **NOT VERIFIED** |
| Race detector | `go test -race ./x/sovragov` | `RACE_EXIT=2` (`-race requires cgo; enable cgo by setting CGO_ENABLED=1`) | **BLOCKED** |
| `govulncheck -mode=binary` | `govulncheck -mode=binary $exe` | **`GOVULNCHECK_BIN_EXIT=3`** — 5 reachable vulns (`GO-2026-7052`, `7051`, `7049`, `7039`, `7038`) | **FAIL** |
| Secret scan (`experimental/sovra-cosmos`) | `gitleaks detect --no-git --source D:\Sovra\experimental\sovra-cosmos --exit-code 1` | `422.47 KB` scanned in `510ms`, `0` leaks, exit `0` (after updating test literal & re-passing `TestP11_SecretScrubbingAndHardenedConfig` in `0.424s`) | **PASS** |
| Repo history scan (`636` commits) | `gitleaks detect --source D:\Sovra --redact` | `94.43 MB` scanned in `32.6s`, **`373` historical findings** | **FAIL** |
| 4-process `sovra-cosmosd-p11.exe` cluster | `init-testnet` + 4 OS PIDs (`16332`/`10136`/`9664`/`11648`) | `P11_UNIQUE_STATE_VECTORS=1`, `latest_h=4`, `h3_app_hash=C5D75A06...`, `h3_block_hash=C8BB0FEF...` | **PASS** |
| CLI `backup` + `verify-backup` | `sovra-cosmosd-p11 backup` + `verify-backup` | `25` files backed up, `excluded=[priv_validator_key.json node_key.json]`, both exit `0` | **PASS** |

---

## 2. Phase 11 Test Timing Breakdown (`tests` Package)

| Test Function | Duration | Result |
|---|---:|:---:|
| `TestP11_StakingDistributionAndUnbondingLifecycle` | `0.13s` | **PASS** |
| `TestP11_DowntimeSlashingJailingAndDoubleSignEvidence` | `0.20s` | **PASS** |
| `TestP11_VestingSpendLockAndMintRestriction` | `0.06s` | **PASS** |
| `TestP11_PersistentGovSnapshotAcrossHardRestart` | `0.14s` | **PASS** |
| `TestP11_EraBatching128YearRecovery` | `0.04s` (`4.1814ms` catch-up) | **PASS** |
| `TestP11_BackupRestoreDRDrill` | `0.23s` (`79.1401ms` RTO) | **PASS** |
| `TestP11_TrueTwoSided2vs2PartitionAndLatency` | `10.68s` | **PASS** |
| `TestP11_SecretScrubbingAndHardenedConfig` | `0.00s` (re-run `0.424s`) | **PASS** |
| `Test01_GenesisInitialization` | `0.05s` | **PASS** |
| `Test02_03_04_MultiValidatorConsensusTxExecAndBalances` | `5.66s` | **PASS** |
| `Test05_IssuanceInvariantsAndCatchUp` | `0.02s` | **PASS** |
| `Test06_15_AppHashReproducibilityAndDeterminism` | `0.08s` | **PASS** |
| `Test07_InvalidTransactionRejection` | `0.03s` | **PASS** |
| `Test08_InvalidValidatorRejection` | `0.00s` | **PASS** |
| `Test09_RestartAndRecovery` | `11.77s` | **PASS** |
| `Test10_11_ValidatorFailureAndPartitionSafety` | `14.79s` | **PASS** |
| `Test12_UpgradeSimulation` | `0.10s` | **PASS** |
| `Test13_DoubleSignProtection` | `0.03s` | **PASS** |
| `Test14_GovernanceAuthorizationAndEmergencyPause` | `0.03s` | **PASS** |

---

## 3. Immutability Verification Hashes

- `D:\Sovra\chain\genesis.json`: `5EDD92A22B098A155DA9A54A03E3ED56EF530DFF6CE730B68F65F429F5AA13BC` (unchanged)
- `D:\Sovra\chain\sovra-mainnet-node\genesis.json`: `E56535D15AE099F8DE211C3C76ED268D23D2CF5D13194CCA0D538F9BB7C1B86E` (unchanged)
- `D:\Sovra\chain\go.mod`: `7897FE7845B9CA1F2685201B19F108AC4F260E7F84740321820E9218CDD2163B` (unchanged)
- `git diff --stat -- chain/ services/ packages/ apps/ nodes/ deploy/ docker/ infra/`: *(empty)*
