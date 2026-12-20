# Sovra Phase 10.11 — Genesis Security & Air-Gapped Key Ceremony Checklist

**Chain ID:** `sovra-mainnet-1`  
**Status:** **CHECKLIST PREPARED — EXTERNAL CEREMONY NOT EXECUTED**

| Gate # | Control Verification | Expected Artifact / Evidence | Status |
| :--- | :--- | :--- | :--- |
| `GEN-01` | Offline HSM-backed validator Ed25519 key generation (`sovra-mainnet-val-0..3`) | Signed pubkey attestation JSON per operator (zero raw keys on dev machines) | **BLOCKED (External Ceremony)** |
| `GEN-02` | Independent `3-of-5` Security Council multisig cold-key ceremony (`did:sovra:council-1..5`) | Hardware signer proofs + independent verification signatures | **BLOCKED (External Ceremony)** |
| `GEN-03` | Bounded block limits (`max_gas: "50000000"`, `max_bytes: "22020096"`) | Inspected in [chain/sovra-mainnet-node/genesis.json](file:///d:/Sovra/chain/sovra-mainnet-node/genesis.json) | **PASS (Template)** |
| `GEN-04` | Constitutional supply invariant (`SUM(accounts) === 100,000,000,000,000 uSOV`) | `30M + 40M + 20M + 10M = 100,000,000 SOV` verified | **PASS (Template)** |
| `GEN-05` | Zero key reuse from legacy compromised commit `9bc310b` (`mytestnet`) | Checked against legacy pubkeys (`0` overlap) | **PASS** |
| `GEN-06` | `git-filter-repo` purge of historical `9bc310b` validator key blobs before public mirror | Executed cleanup verification across all branches & tags | **BLOCKED (`P10-DEF-002`)** |
| `GEN-07` | P2P mTLS / Noise transport + `SOVRA_PRIVVAL_TLS_REQUIRED=true` across validator set | Live multi-node Linux K8s/cloud staging drill | **BLOCKED (`P10-DEF-005`)** |
| `GEN-08` | Fix `P10-DEF-010`, `P10-DEF-011`, and `P10-DEF-019` in Go L1 node engine | Post-fix `go test` + 4-node fault injection chaos suite | **BLOCKED (P0/P1 Architecture)** |
