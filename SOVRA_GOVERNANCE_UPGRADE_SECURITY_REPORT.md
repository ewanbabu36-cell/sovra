# Sovra Phase 11.9 — Governance & Upgrade Security Report

**Date:** 2026-12-20  
**Implementation:** `experimental/sovra-cosmos/x/sovragov/` (`denylist.go`, `council.go`, `persistence.go`, `council_test.go`, `fuzz_test.go`) + `cosmossdk.io/x/upgrade v0.2.0`  
**Overall Phase 11.9 Status:** **PASS** *(Security Council persistence, restart recovery, and `x/upgrade` verified; full coin-holder `x/gov` proposal/voting/veto module not mounted)*

---

## 1. Controls Implemented & Verified in Phase 11

| Control | Status | Test Evidence |
|---|:---:|---|
| Real Ed25519 `3-of-5` multisig bound to `chain_id`, proposal ID, nonce, action, payload, timestamps | **PASS** | `TestCouncilQuorumTimelockAndUpgradeAuth`, `TestCouncilRejectsForgedWrongChainAndRevokedKeys` |
| Compromised key denylist (5 burned `9bc310b` keys) & pubkey dedup | **PASS** | `TestCouncilDenylistAndDuplicatePubKeyGuards` |
| Timelock enforcement + immediate emergency pause exception | **PASS** | `TestCouncilQuorumTimelockAndUpgradeAuth`, `Test14_GovernanceAuthorizationAndEmergencyPause` |
| Automatic sunset (`SunsetHeight` & `SunsetTimestamp`) | **PASS** | `TestCouncilRejectsForgedWrongChainAndRevokedKeys` |
| **NEW Phase 11:** Deterministic sorted `EngineSnapshot` persisted inside IAVL `GovStoreKey` | **PASS** | `TestCouncilSnapshotRestorePreservesRevocationsAndNonces` (determinism, revocation, replay nonce) |
| **NEW Phase 11:** Automatic `LoadFromStore` reload on hard `GoLevelDB` restart | **PASS** | `TestP11_PersistentGovSnapshotAcrossHardRestart` (`0.14s` — seat 0 revocation & consumed nonce 99 survive restart!) |
| Unauthorized upgrade rejection + height-gated `x/upgrade` halt (`upgrade-info.json`) & v2 handler migration (`v1 -> v2`) | **PASS** | `Test12_UpgradeSimulation` (`0.10s`) |

---

## 2. Gaps Remaining (`NOT VERIFIED`)

- **Cosmos SDK `x/gov` (Stake-Weighted Proposals, Deposit, Voting Period, Quorum, Threshold, NoWithVeto):** Not yet mounted alongside `x/sovragov` (`NOT VERIFIED`).
- **On-Chain Protobuf `Msg` Submission for Council Proposals/Approvals:** Currently invoked via `Engine` methods + `BeginBlocker` snapshot persistence; full multi-validator ABCI `MsgServer` submission is Stage 2 (`NOT VERIFIED`).
- **Failed-Upgrade Rollback & Cosmovisor Automated Binary Switch:** Tested manual reopen with v2 handler; automated Cosmovisor + snapshot rollback drill on Linux remains `NOT VERIFIED`.
