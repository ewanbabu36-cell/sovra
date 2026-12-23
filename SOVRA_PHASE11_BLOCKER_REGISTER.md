# Sovra Phase 11 — Complete Blocker Register

**Date:** 2026-12-20  
**Overall Launch Decision:** **NO-GO** for public testnet or mainnet launch.

---

| ID | Severity | Phase | Exact Blocker / Finding | Status | Unblock Requirement |
|---|---|---|---|---|---|
| **P11-BLK-001** | **CRITICAL** | 11.1 | `RISK-001` OPEN: 5 exposed plaintext validator keys in Git history (`373` total `gitleaks` hits across `636` commits); `chain/genesis.json` has 4 burned Security Council keys + `max_gas:-1`; `chain/sovra-mainnet-node/genesis.json` has `100T != 30T` + swapped Community/Seeder + `config.json` mismatch. | **BLOCKED** / **FAIL** | Human authorization for `git-filter-repo`, force-push, GitHub GC, keystore disposal, and offline dual-genesis reconciliation ceremony |
| **P11-BLK-002** | **CRITICAL** | 11.2 | `govulncheck -mode=binary` exited **`3`**: 5 reachable vulns (`GO-2026-7052`, `GO-2026-7051`, `GO-2026-7049`, `GO-2026-7039`, `GO-2026-7038`) in `go1.27.4` stdlib (`fixed in go1.27.5`) and `golang.org/x/net@v0.58.0` (`fixed in v0.64.0`). | **FAIL** | Upgrade Go toolchain to **`go1.27.5+`**, bump `golang.org/x/net` to `v0.64.0+`, re-run `govulncheck` to exit `0` |
| **P11-BLK-003** | **HIGH** | 11.3 | `CosmWasm/wasmd v0.61.17` (`wasmvm/v3 v3.0.10`) requires Linux/macOS CGo/GCC (`gcc`/`clang`/`docker` missing; host free RAM `0.54–0.64 GiB` too low for WSL2 compile). | **BLOCKED** | Provision Linux CI runner (`>= 16 GiB` RAM, `gcc`, `CGO_ENABLED=1`, `go >= 1.27.5`) |
| **P11-BLK-004** | **HIGH** | 11.6 | Production HSM / TMKMS hardware (`tmkms`, `softhsm2-util`, FIPS 140-3 Level 3 HSM) absent; prototype uses plaintext local `FilePV`. | **BLOCKED** | Procure/provision FIPS HSM (YubiHSM2 `#5302` / CloudHSM `#4703` / Luna K7 `#4684` / Utimaco `#5223`) + run mTLS remote signer tests |
| **P11-BLK-005** | **HIGH** | 11.5 | `ibc-go/v10 v10.7.0` compatibility verified on proxy, NOT yet mounted/tested in `experimental/sovra-cosmos/`. | **NOT VERIFIED** | Integrate `07-tendermint`, `IBCKeeper`, `TransferKeeper`, and run two-chain replay/timeout/accounting tests |
| **P11-BLK-006** | **HIGH** | 11.7 | True multi-organization WAN deployment (`>= 4` orgs, `>= 3` providers), `tc netem` packet-loss/reorder, live Byzantine equivocator node, and state-sync bootstrap unexecuted. | **BLOCKED** / **NOT VERIFIED** | Provision multi-org Linux staging network |
| **P11-BLK-007** | **HIGH** | 11.11 | `go test -race` failed `RACE_EXIT=2` (`CGO_ENABLED=0`); `FuzzValidateGenesisDoc` timed fuzz stalled under low free RAM (`0.6 GiB`). | **BLOCKED** / **NOT VERIFIED** | Run `-race` and full fuzz budgets (`>= 60s` each) on Linux CGo CI runner |
| **P11-BLK-008** | **MEDIUM** | 11.4 | `sovra-cosmosd init-testnet` generates unbonded CometBFT validators (`totalBonded == 0` in `x/staking` at genesis) instead of pre-delegated genesis validators. | **NOT VERIFIED** | Emit genesis `CreateValidator` / bonded delegations in `InitChainer` for live multi-node `x/staking` runs |
| **P11-BLK-009** | **MEDIUM** | 11.8/11.9 | `x/gov` coin-holder voting/veto, protobuf `MsgServer` for `x/sovragov`/`x/sovraissuance` claims & burn sinks, and Cosmovisor rollback drill not yet implemented. | **NOT VERIFIED** | Complete Stage 2 module Msg servers + `x/gov` integration |
| **P11-BLK-010** | **MEDIUM** | 11.10 | Production TLS reverse proxy/auth/rate-limiting, encrypted off-site backups, Prometheus/Grafana/Alertmanager stack, and multi-GB DR drill not deployed. | **NOT VERIFIED** | Deploy & drill in staging infrastructure |
| **P11-BLK-011** | **MEDIUM** | External | Compliance (`RISK-008`: FIU-IND, KYC, PSP, Section 194S 1% TDS), cross-runtime Bech32 alignment (`Go`/`TS`/`Android`/`iOS`), and independent 3rd-party BFT/crypto audit pending. | **BLOCKED** / **NOT VERIFIED** | External legal/audit/client engineering |
| **P11-BLK-012** | **LOW** | 11.1 | `denylist.go` intentionally embeds public-only hashes/addresses of the 5 burned keys, causing `check-compromised-validator-keys.ts --target` to exit `1` without a public-denylist allowlist rule. | **NOT VERIFIED** | Add explicit public-denylist-only exception rule in CI policy |
