# Sovra Phase 10 — Reproducible Test & Smoke-Run Results

**Date:** 2026-12-20  
**Module:** `D:\Sovra\experimental\sovra-cosmos\`  
**Host:** Windows, `go version go1.27.4 windows/amd64`, `CGO_ENABLED=0`  
**Overall Automated Suite:** **17/17 Go test functions PASS** (covering all **15/15** required Phase 10 scenarios) + **Live 4-Process OS Cluster Smoke Test PASS**

---

## 1. Exact Build & Verification Commands

```powershell
Push-Location D:\Sovra\experimental\sovra-cosmos
go mod tidy
go vet ./...
go build -o "$env:TEMP\sovra-cosmosd.exe" ./cmd/sovra-cosmosd
go test -v -count=1 -timeout 240s ./...
Pop-Location
```

### Build Artifact (Deleted from `%TEMP%` after smoke test)
- **Version:** `sovra-cosmosd 0.1.0-phase10-proto (cometbft v0.38.27 + cosmos-sdk v0.53.9)`
- **Size:** `119,876,608` bytes
- **SHA-256:** `778EE7B0006F2F4BAF314B06C74622F7E61B62F9CA67E48C713F44F1E7304230`
- **`go vet ./...`:** **PASS** (exit `0`)

---

## 2. All 15 Required Scenarios — Verbatim Test Mapping & Results

| # | Required Scenario | Test Function(s) | Measured Duration | Status | Notes |
|---:|---|---|---:|:---:|---|
| 1 | Genesis initialization | `tests.Test01_GenesisInitialization` | `0.12s` | **PASS** | `30T` uSOV cap, `alice=20T`, `bob=10T`, `supply == GenesisCap`, `VerifySupplyInvariant` clean |
| 2 | Multiple validator consensus | `tests.Test02_03_04_MultiValidatorConsensusTxExecAndBalances` + 4-process smoke test | `4.68s` | **PASS** | 4 real CometBFT `v0.38.27` TCP nodes commit identical `AppHash` and `block_hash` |
| 3 | Transaction execution | `tests.Test02_03_04_MultiValidatorConsensusTxExecAndBalances` | *(same)* | **PASS** | Real signed `SIGN_MODE_DIRECT` `banktypes.MsgSend` enters mempool (`CheckTx`), commits inside block (`TxCount > 0`) |
| 4 | Account balance consistency | `tests.Test02_03_04_MultiValidatorConsensusTxExecAndBalances` | *(same)* | **PASS** | All 4 validators agree: `alice=20T-5M-1000`, `bob=10T+5M`, `fee_collector=0`, `validator_reward_pool=vEpoch1+500`, `burned=500` |
| 5 | Issuance invariants | `tests.Test05_IssuanceInvariantsAndCatchUp` + `x/sovraissuance` (`3/3`) | `0.02s` + `1.071s` | **PASS** | 32-era bit-shift halving, `2:1:4` ratio, `100M` cap, 4-day catch-up (`epoch 1->5`), `BFT_TIME_REGRESSION` reject, full `ExportGenesis` |
| 6 | `AppHash` reproducibility | `tests.Test06_15_AppHashReproducibilityAndDeterminism` | `0.08s` | **PASS** | Bit-identical IAVL `AppHash` across independent runs; **1-uSOV delta** alters `AppHash` |
| 7 | Invalid transaction rejection | `tests.Test07_InvalidTransactionRejection` | `0.02s` | **PASS** | All 7 fail: bad sig, wrong `chain_id`, wrong seq, fee `< 100`, overdraft, blocked `sovra_treasury`, OOG (`gasLimit=100`) |
| 8 | Invalid validator rejection | `tests.Test08_InvalidValidatorRejection` | `0.00s` | **PASS** | Rejects `max_gas=-1`, `<4` vals, duplicate pubkey, `power=0`, `31T` genesis cap, burned historical address |
| 9 | Restart and recovery | `tests.Test09_RestartAndRecovery` | `11.72s` | **PASS** | Killed `node3`, committed 5 blocks + `MsgSend` on `0..2`, reopened `GoLevelDB`+`FilePV`; caught up with identical `AppHash` & balances |
| 10 | Network partition testing | `tests.Test10_11_ValidatorFailureAndPartitionSafety` | `12.43s` | **PASS** | Quorum-loss isolation (`2/4`) halts safely without fork; healing restores `4/4` convergence & identical `AppHash` |
| 11 | Validator failure testing | `tests.Test10_11_ValidatorFailureAndPartitionSafety` | *(same)* | **PASS** | 1 validator down (`3/4`) keeps advancing blocks; 2 down (`2/4`) halts safely; recovery resumes |
| 12 | Upgrade simulation | `tests.Test12_UpgradeSimulation` | `0.07s` | **PASS** | Unauthorized upgrade rejected; 3-of-5 authorized plan halts old binary at height 3; v2 binary executes handler (`v1 -> v2`), supply invariant intact |
| 13 | Double-sign protection | `tests.Test13_DoubleSignProtection` | `0.02s` | **PASS** | `FilePV` rejects conflicting `(H=5, R=0, Prevote)` before AND after reload from disk; identical replay succeeds |
| 14 | Governance authorization | `tests.Test14_GovernanceAuthorizationAndEmergencyPause` + `x/sovragov` (`3/3`) | `0.03s` + `0.509s` | **PASS** | Unsigned/forged/dup/revoked/wrong-chain/post-sunset rejected; valid 3-of-5 pause blocks `MsgSend` until timelocked resume |
| 15 | Deterministic state transitions | `tests.Test06_15_AppHashReproducibilityAndDeterminism` | *(same)* | **PASS** | Two isolated instances executing identical block/tx sequences match `AppHash` at every height `1..6` |

### Unit Package Totals
- `github.com/sovra/sovra-cosmos/tests`: **PASS** (`29.580s`, `11/11` functions)
- `github.com/sovra/sovra-cosmos/x/sovragov`: **PASS** (`0.509s`, `3/3` functions)
- `github.com/sovra/sovra-cosmos/x/sovraissuance`: **PASS** (`1.071s`, `3/3` functions)

---

## 3. Live 4-Process `sovra-cosmosd.exe` OS Cluster Smoke Test

Spawned 4 independent Windows OS processes from the compiled `sovra-cosmosd.exe` binary (`chain_id=sovra-proto-4proc`, ports `29100..29131`, ephemeral temp dir removed cleanly afterward):

| Node | OS PID | RPC Port | Chain ID | Latest Height | Height-3 `app_hash` | Height-3 `block_hash` |
|---|---:|---:|---|---:|---|---|
| `node0` | `9884` | `29101` | `sovra-proto-4proc` | `4` | `5212A3B3A58D70BB7028FA6AE72F18ED9BCC917CB0A62EBCBDEC8B5B57B4D758` | `F9371C41F1AABBB637AA54BC9C979A0F6A3EB8305CB07AAD32E680430B1F0E5C` |
| `node1` | `6684` | `29111` | `sovra-proto-4proc` | `4` | `5212A3B3A58D70BB7028FA6AE72F18ED9BCC917CB0A62EBCBDEC8B5B57B4D758` | `F9371C41F1AABBB637AA54BC9C979A0F6A3EB8305CB07AAD32E680430B1F0E5C` |
| `node2` | `7736` | `29121` | `sovra-proto-4proc` | `4` | `5212A3B3A58D70BB7028FA6AE72F18ED9BCC917CB0A62EBCBDEC8B5B57B4D758` | `F9371C41F1AABBB637AA54BC9C979A0F6A3EB8305CB07AAD32E680430B1F0E5C` |
| `node3` | `1112` | `29131` | `sovra-proto-4proc` | `4` | `5212A3B3A58D70BB7028FA6AE72F18ED9BCC917CB0A62EBCBDEC8B5B57B4D758` | `F9371C41F1AABBB637AA54BC9C979A0F6A3EB8305CB07AAD32E680430B1F0E5C` |

- **`UNIQUE_STATE_VECTORS=1`** (**PASS**)

---

## 4. Real Bugs Discovered & Fixed During Phase 10 Execution

1. **Consensus-breaking Go map non-determinism (`app/app.go`):** `for modName := range maccPerms` assigned different `AccountNumber`s across validators, producing 3 divergent `AppHash`es on height 1 — caught immediately by live CometBFT `v0.38.27` consensus and fixed by sorting `modNames`.
2. **SDK v0.53 `failingAddressCodec` default (`app/encoding.go`):** `codectypes.NewInterfaceRegistry()` rejects Bech32 conversions on `CheckTx`; fixed via `NewInterfaceRegistryWithOptions` + `sovra`/`sovravaloper` codecs + `gogoproto.HybridResolver`.
3. **ABCI 2.0 `Commit` lifecycle & `x/consensus` store (`app/app.go`):** Mounted `consensusparamkeeper.Keeper` + `bApp.SetParamStore`, and fixed test harness to let `FinalizeBlock(h=1)` commit `InitChain` state.
4. **Fee double-burn guard (`app/app.go`):** Routed unburned 50% fee remainder from `fee_collector` to `sovra_validator_reward_pool` inside `EndBlocker`.
5. **CometBFT Windows teardown race (`tests/testnet_cluster_test.go`):** Set `PeerQueryMaj23SleepDuration = 50ms` and tracked `DBProvider` handle closes so restarts never hit `leveldb: closed` or Windows file-lock errors.

---

## 5. Checks NOT Verified on This Host

| Check | Status | Exact Reason |
|---|---|---|
| `govulncheck ./...` | **NOT VERIFIED** | Exit `2` — Windows OOM `VirtualAlloc of 8192 bytes failed with errno=1455` during Cosmos SDK VTA callgraph scan |
| `wasmd v0.61.17` build & contract execution | **NOT VERIFIED** | `CGO_ENABLED=0`, GCC not installed |
| True two-sided WAN `2-vs-2` split-brain test | **NOT VERIFIED** | `Test10_11` stopped 2 nodes (`2/4` halt + heal); live TCP packet-drop `2-vs-2` across 4 running hosts requires Linux `tc`/netns or WAN staging |
| SoftHSM2 / FIPS 140-3 HSM + TMKMS signing | **NOT VERIFIED** | No HSM/SoftHSM2 on Windows host |
| Legacy `chain/` tests | **NOT VERIFIED** (unchanged) | Phase 10 isolated prototype did not modify `chain/` |
