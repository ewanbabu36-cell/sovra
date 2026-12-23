# Sovra Phase 10 — CometBFT + Cosmos SDK Migration Design

**Date:** 2026-12-20  
**Scope:** Isolated Experimental Prototype (`experimental/sovra-cosmos/`)  
**Status:** Prototype Architecture (NOT a mainnet deployment; `RISK-001` remains **OPEN**)  
**Baseline:** Legacy bespoke Go chain (`chain/`) remains completely unmodified and quarantined.

---

## 1. Purpose & Non-Negotiable Isolation Boundaries

Phase 10 initiates the isolated engineering migration from Sovra's bespoke Go chain (`chain/`) to a standard **CometBFT `v0.38.27` + Cosmos SDK `v0.53.9`** foundation (`experimental/sovra-cosmos/`).

Hard safety guarantees enforced in this prototype:
- **Zero hidden imports of `github.com/sovra/chain`:** `experimental/sovra-cosmos/go.mod` is a standalone Go module with zero references to legacy consensus, store, node, or privval packages.
- **Zero modification to legacy production paths:** `chain/`, `scripts/`, `services/`, `packages/`, `apps/`, `nodes/`, `deploy/`, `docker/`, and `infra/` are untouched.
- **Zero production keys or burned `9bc310b` identities:** Only freshly generated ephemeral Ed25519 / secp256k1 test keys are used. Public-only denylist fingerprints (`x/sovragov/denylist.go`) reject all 5 burned historical keys.
- **Strict status labeling:** Every requirement is tracked strictly as `PASS`, `FAIL`, or `NOT VERIFIED`.

---

## 2. Target Three-Layer Protocol Boundary

```mermaid
flowchart TD
    subgraph L3["Layer 3: Applications & Clients"]
        WAL["Wallets (Bech32 sovra1, SIGN_MODE_DIRECT)"]
        SOC["Social / Video / Messenger Clients"]
        OPS["Independent Operator Dashboards"]
    end

    subgraph L2["Layer 2: CometBFT v0.38.27 Consensus & P2P"]
        P2P["Encrypted SecretConn P2P + PEX + BlockSync"]
        CS["2-Phase Tendermint BFT (Propose / Prevote / Precommit)"]
        MP["ABCI 2.0 CheckTx Mempool"]
        PV["FilePV (prototype) / TMKMS + HSM (production target)"]
    end

    subgraph L1["Layer 1: Cosmos SDK v0.53.9 State Machine (SovraApp)"]
        AUTH["x/auth (AccountKeeper, AnteHandler, Gas, Nonces)"]
        BANK["x/bank (Balances, Blocked Module Accounts, Supply)"]
        ISS["x/sovraissuance (100M / 30M / 2:1:4 Catch-Up Engine)"]
        GOV["x/sovragov (3-of-5 Ed25519 Council, Timelock, Sunset)"]
        UPG["x/upgrade (Height-Gated Binary Migration)"]
        IAVL["CommitMultiStore (IAVL Merkle Trees + GoLevelDB)"]
    end

    WAL --> MP
    OPS --> CS
    P2P --> CS
    CS --> PV
    CS -->|"ABCI 2.0 (FinalizeBlock / Commit / InitChain)"| L1
    MP -->|"CheckTx"| AUTH
    AUTH --> BANK
    BANK --> ISS
    GOV --> AUTH
    GOV --> UPG
    L1 --> IAVL
```

---

## 3. Core Defects Resolved vs Legacy `chain/`

| Legacy Defect (`chain/`) | Phase 10 Replacement (`experimental/sovra-cosmos/`) |
|---|---|
| Bespoke consensus loop with empty blocks & out-of-block execution | Real **CometBFT `v0.38.27`** two-phase BFT (Propose -> Prevote -> Precommit + locking), mempool gossip, and **in-block** `FinalizeBlock` transaction execution |
| Flat SHA-256 `AppHash` excluding user account balances & nonces | Real **Cosmos SDK `CommitMultiStore` with IAVL Merkle trees** covering `x/auth`, `x/bank`, `x/upgrade`, `x/sovraissuance`, and `sovragov` |
| Missing `chain_id` in transaction signing bytes (cross-chain replay) | Standard **`SIGN_MODE_DIRECT`** (`SignerData.ChainID`, `AccountNumber`, `Sequence`) verified by `x/auth/ante.NewSigVerificationDecorator` |
| Zero gas metering / `max_gas: -1` DoS surface | Explicit `ConsensusParams.Block.MaxGas = 20_000_000`, `MaxBytes = 2 MiB`, per-tx `gasLimit`, and `ante.NewConsumeGasForTxSizeDecorator` + `DefaultSigVerificationGasConsumer` |
| Non-atomic closure bank writes bypassing `cacheStore` rollback | All module mint/burn/transfer calls share the SAME `sdk.Context` KVStore (full atomic rollback on block/tx error) |
| Legacy `x/issuance` dropped skipped daily epochs on downtime | Deterministic catch-up loop (`lastProcessed + 1 .. currentEpoch`) driven strictly by BFT header `ctx.BlockTime()` |
| Fee-collector double-burn risk if remainder left in `fee_collector` | `EndBlocker` burns `FeeBurnBps` (default 50%) and atomically transfers the unburned remainder to `sovra_validator_reward_pool` |
| Missing on-chain software upgrade coordination | Real `cosmossdk.io/x/upgrade` `PreBlocker` + height-gated `UpgradeHandler` + `upgrade-info.json` halt semantics |
| Unsigned / hardcoded Security Council identities | Zero hardcoded identities; real Ed25519 `3-of-5` multisig, pubkey deduplication, denylist rejection, timelock, revocation, and automatic sunset |
| Dual conflicting genesis files (`chain/genesis.json` vs `chain/sovra-mainnet-node/genesis.json`) | Single strict `ValidateGenesisDoc` + `InitChainer` gate enforcing `sum(accounts) == 30T uSOV`, `>= 4` unique validators, `max_gas > 0`, and `0` burned keys |

---

## 4. Phased Production Cutover Roadmap (Post-Prototype)

| Stage | Scope | Mandatory Exit Gate |
|---|---|---|
| **Stage 1 (Current)** | Isolated pure-Go prototype (`experimental/sovra-cosmos/`) | Local build + unit tests + 15 cluster tests + 4-process smoke test (`PASS`) |
| **Stage 2 — Full SDK Modules** | Add `x/staking`, `x/slashing`, `x/distribution`, `x/evidence`, `x/gov`, protobuf custom `Msg` types for `x/sovraissuance` and `x/sovragov`, gRPC/REST queries, and IBC (`ibc-go`) | Automated delegation/undelegation/slashing/evidence submission & cross-runtime Bech32 golden vectors (`Go`, `TS`, `Android`, `iOS`) |
| **Stage 3 — CosmWasm (`wasmd`)** | Compile `github.com/CosmWasm/wasmd v0.61.17` (`wasmvm/v3 v3.0.10`) on Linux/macOS with CGo/GCC (`libwasmvm`) | Deterministic gas-metered contract upload/instantiate/execute + OOG revert test + third-party audit |
| **Stage 4 — State Snapshot & Migration** | Export canonical reconciled legacy state (after resolving `chain/genesis.json` vs `chain/sovra-mainnet-node/genesis.json` duality) into deterministic Cosmos genesis JSON | Zero discrepancy between legacy balance ledger & `30,000,000,000,000 uSOV` genesis cap; reproducible genesis SHA-256 |
| **Stage 5 — Multi-Org Staging & HSM** | Deploy `>= 4` independent organizations behind TLS 1.3 + TMKMS + FIPS 140-3 HSMs (`Ed25519`, non-extractable keys) | WAN partition drill, zero-domain bootstrap drill, `RISK-001` closure, external BFT/crypto audit (`0` Critical/High) |

---

## 5. Compatibility & Unresolved Constraints

1. **Pure-Go Windows Constraint (`wasmd`):** Host lacks GCC (`CGO_ENABLED=0`), so `wasmd` / `libwasmvm` is NOT compiled in Stage 1 (`NOT VERIFIED`).
2. **Custom Protobuf Msgs & On-Chain Governance Txs:** In this prototype, `x/bank` `MsgSend` executes end-to-end as real protobuf transactions via `BaseApp`, while `x/sovragov` proposals and `x/upgrade` scheduling are verified via keeper/engine methods + `BeginBlocker` hooks rather than full `.proto` generated `MsgServer` RPCs (documented as Stage 2 work in `SOVRA_PHASE10_BLOCKER_REGISTER.md`).
3. **Go Toolchain Patch Level:** Local host runs `go1.27.4` (4 known stdlib CVEs fixed in `go1.27.5`); CI and production builds must pin `>= go1.27.5`.
