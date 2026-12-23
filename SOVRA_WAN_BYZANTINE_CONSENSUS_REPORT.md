# Sovra Phase 11.7 — WAN Multi-Organization & Byzantine Consensus Report

**Date:** 2026-12-20  
**Scope:** Real 4-node CometBFT `v0.38.27` loopback cluster + in-process TCP relay proxy (`tests/phase11_modules_and_security_test.go`, `tests/testnet_cluster_test.go`)  
**Overall Phase 11.7 Status:** **NOT VERIFIED** *(local loopback `2-vs-2` split-brain + `40ms` latency + crash/recovery **PASS**; real multi-org WAN deployment & live Byzantine equivocator node remain unexecuted)*

---

## 1. Local Loopback Multi-Validator Tests (`PASS`)

| Scenario | Test Function | Duration | Status | Exact Verification |
|---|---|---:|:---:|---|
| 4-node BFT consensus + in-block `MsgSend` + identical `AppHash` | `Test02_03_04_MultiValidatorConsensusTxExecAndBalances` | `5.66s` | **PASS** | `4/4` validators commit height 5 with identical `AppHash`, balances, `fee_collector=0`, `burned=500` |
| 1-node crash & catch-up (`3/4` continues) | `Test09_RestartAndRecovery` | `11.77s` | **PASS** | Killed `node3`, committed 5 blocks + `MsgSend` on `0..2`, reopened `GoLevelDB`+`FilePV`; caught up to identical `AppHash` |
| 1-down (`3/4` live) + 2-down (`2/4` halt) + restore | `Test10_11_ValidatorFailureAndPartitionSafety` | `14.79s` | **PASS** | `3/4` advances; `2/4` halts safely with zero fork; restoring `2` & `3` restores liveness & `4/4` identical `AppHash` |
| **True two-sided TCP `2-vs-2` split-brain + `40ms` latency** (ALL 4 nodes stay running!) | `TestP11_TrueTwoSided2vs2PartitionAndLatency` | `10.68s` | **PASS** | Phase A (`h=3` mesh); Phase B (`40ms` bidirectional cross-relay delay advances cleanly); Phase C (TCP dropped between `{0,1}` and `{2,3}` — NEITHER half advances over `2.5s`, zero conflicting blocks at common height); Phase D (relay healed + redial -> `4/4` converge to identical `AppHash`) |
| `DuplicateVote` evidence slash + tombstone | `TestP11_DowntimeSlashingJailingAndDoubleSignEvidence` | `0.20s` | **PASS** | ABCI `DuplicateVote` evidence triggers 5% slash + permanent tombstone |

---

## 2. Consensus Assumption Statement

CometBFT BFT provides deterministic safety if strictly `< 1/3` of voting power is Byzantine (`f = 1` for `N = 4`), and liveness when `> 2/3` is honest and reachable under partial synchrony. **Sovra does NOT claim tolerance beyond `3f + 1`.**

---

## 3. Unexecuted External / WAN Scenarios (`NOT VERIFIED`)

- Multi-organization (`>= 4` independent entities across `>= 3` cloud/on-prem providers, `>= 2` regions) deployment over real WAN (`BLOCKED` — zero external infrastructure).
- Asymmetric packet loss (`5–15%`), jitter, and real `tc netem` reordering across separate Linux hosts (`NOT VERIFIED`).
- Live malicious Byzantine peer broadcasting forged/conflicting `Prevote`/`Precommit` over TCP P2P (`NOT VERIFIED`).
- State-sync snapshot bootstrap of a brand-new 5th node from genesis height 0 / trusted snapshot height (`NOT VERIFIED`).
