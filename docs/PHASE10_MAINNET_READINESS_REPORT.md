# Sovra Phase 10.11 — Mainnet Readiness & Governance Assessment Report

**Audit Date:** 2026-12-15  
**Target Manifest Inspected:** [chain/sovra-mainnet-node/genesis.json](file:///d:/Sovra/chain/sovra-mainnet-node/genesis.json)  
**Mainnet Launch Verdict:** **NO-GO FOR PUBLIC MAINNET LAUNCH** (Staging & Devnet Simulation Only)

---

## 1. Inspected Mainnet Genesis Parameters (`sovra-mainnet-1`)

| Parameter | Verified Value in `genesis.json` | Security Evaluation |
| :--- | :--- | :--- |
| `chain_id` | `"sovra-mainnet-1"` | Defined (`genesis_time: 1794641117`) |
| `consensus_params.block` | `max_bytes: "22020096"`, `max_gas: "50000000"`, `time_iota_ms: "1000"` | Bounded `max_gas` (eliminates unbounded gas DoS `-1`) |
| `governance_params.constitutional_cap_sov` | `100000000` (`100000000000000 uSOV`) | Matches account allocations sum (`4 * 7.5M + 40M + 20M + 10M = 100,000,000 SOV`) |
| Anti-Plutocracy / Sybil | `SIP-001` (`max_single_voter_share: 0.05`), `SIP-002` (`min_account_age_days: 30`) | Enabled |
| Security Council | `3-of-5`, `timelock_delay_seconds: 172800` (48h) | Defined (`did:sovra:council-1..5`) |
| Initial Validator Quorum | 4 genesis validators (`sovra-mainnet-val-0..3`), `voting_power: 25` each (`100` total) | Zero key overlap with compromised legacy `mytestnet` (`9bc310b`) |

---

## 2. Hard Mainnet Blockers (Cannot Sign Off Public Mainnet)

1. **`P10-DEF-010` (P0 — Eager Off-Block `DeliverTx` Mutation):** `sovrad` currently mutates balance state eagerly on HTTP `/broadcast_tx` and P2P `OnReceiveTx` while blocks carry empty `Txs` arrays. Mainnet requires deterministic block-ordered execution inside finalized CometBFT/BFT commits.
2. **`P10-DEF-011` (P1 — Non-Merkle State Root):** `computeStateRoot()` computes an aggregate hash rather than a per-account cryptographic state tree (IAVL/SMT), blocking trustless bridge/light-client state proofs.
3. **`P10-DEF-019` (P1 — Validator Coordinator Liveness Coupling):** Hard `SIGKILL` of validator `node0` stalled block height advancement in the local 4-node testnet cluster within 15s (`DR-04` probe), whereas follower `node3` crash preserved 3/4 quorum.
4. **`P10-DEF-004` (P1 — Unverified HSM / PKCS#11 Custody):** Physical YubiHSM2/CloudHSM/TMKMS ceremony and Linux CGo `-tags pkcs11` integration are unexecuted (`BLOCKED`).
5. **External Key Ceremony & Independent Audit:** Offline air-gapped mainnet validator/Security Council key ceremony, accredited external third-party blockchain/smart-contract audit, and VASP regulatory registrations have **NOT** occurred.
