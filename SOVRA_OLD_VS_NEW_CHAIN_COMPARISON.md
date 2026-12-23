# Sovra Phase 10 — Legacy `chain/` vs New `experimental/sovra-cosmos/` Comparison

**Date:** 2026-12-20  
**Purpose:** Evidence-based technical comparison between the legacy bespoke Go chain (`chain/`) and the isolated Phase 10 CometBFT `v0.38.27` + Cosmos SDK `v0.53.9` prototype (`experimental/sovra-cosmos/`).  
**Note:** Older report `SOVRA_BLOCKCHAIN_CONSENSUS_AUDIT.md` (Nov 23, 2026) inaccurately described `chain/` as CometBFT v0.38; `chain/go.mod` shows zero CometBFT or Cosmos SDK dependencies.

---

## 1. Side-by-Side Architecture Matrix

| Dimension | Legacy `chain/` (Unmodified) | New `experimental/sovra-cosmos/` (Prototype) | Status |
|---|---|---|---|
| **Consensus Engine** | Custom bespoke Go engine (`chain/consensus/engine.go`), empty blocks / out-of-block execution | Real **`github.com/cometbft/cometbft v0.38.27`** 2-phase Tendermint BFT (Propose / Prevote / Precommit + locking) | **PASS** (prototype) |
| **Application Framework** | Custom `chain/node/app.go` (44 KB monolith) | Real **`github.com/cosmos/cosmos-sdk v0.53.9`** `BaseApp` + `ABCI 2.0` (`server.NewCometABCIWrapper`) | **PASS** (prototype) |
| **State Database** | Custom `chain/store/store.go` wrapping `pebble` | `cosmos-db v1.1.3` (`GoLevelDB` / `MemDB`) + **`iavl v1.2.2` Merkle `CommitMultiStore`** | **PASS** (prototype) |
| **`AppHash` Integrity** | Flat SHA-256 excluding accounts/nonces | Full IAVL Merkle root covering `x/auth`, `x/bank`, `x/consensus`, `x/upgrade`, `x/sovraissuance`, `sovragov` (1-uSOV delta verified) | **PASS** |
| **P2P Transport** | Custom `chain/p2p/` (`peer.go`, `switch.go`, `tls.go`) | Standard CometBFT `MultiplexTransport` (`SecretConn` encrypted TCP, PEX, BlockSync) | **PASS** (prototype loopback) |
| **Tx Execution & Mempool** | Out-of-block execution; empty committed blocks | Real CometBFT mempool `CheckTx` + in-block `FinalizeBlock` (`TxCount > 0` verified across 4 nodes) | **PASS** |
| **Replay Protection** | `chain_id` omitted in tx sign bytes | Standard **`SIGN_MODE_DIRECT`** binding `ChainID`, `AccountNumber`, and `Sequence` | **PASS** |
| **Gas Metering & `max_gas`** | Zero metering; `chain/genesis.json` had `max_gas = -1` | `MaxGas = 20,000,000` (rejects `<= 0`), `MaxBytes = 2 MiB`, per-tx `gasLimit` + `AnteHandler` gas & min-fee (`100 uSOV`) | **PASS** |
| **Atomic State Rollback** | Closure-based bank ops bypassed `cacheStore` | Single `sdk.Context` shared across `x/auth`, `x/bank`, `x/sovraissuance`, `x/upgrade` | **PASS** |
| **Issuance Catch-Up** | Dropped skipped daily epochs on downtime | Deterministic `lastProcessed+1..epoch` catch-up + `BFT_TIME_REGRESSION` guard + full `ExportGenesis` | **PASS** |
| **Fee Burn Mechanics** | Vulnerable to manual/non-atomic splits | `EndBlocker` burns `FeeBurnBps` (50% default) and routes remainder to `sovra_validator_reward_pool` (`fee_collector == 0`) | **PASS** |
| **On-Chain Upgrades** | None (`UpgradeHandler` / Cosmovisor absent) | Real **`cosmossdk.io/x/upgrade v0.2.0`** `PreBlocker` + height-gated migration handler | **PASS** (simulation) |
| **Genesis Validation** | Dual conflicting files (`chain/genesis.json` = 4 burned keys; `sovra-mainnet-node` = `100T != 30T`) | Strict `ValidateGenesisDoc` + `InitChainer` (`== 30T`, `>= 4` unique vals, `max_gas > 0`, `0` burned keys) | **PASS** (prototype) |
| **Security Council** | 4 burned `9bc310b` refs in `chain/genesis.json` | Zero hardcoded IDs; Ed25519 `3-of-5` multisig, pubkey dedup, denylist reject, revocation, timelock, auto-sunset | **PASS** (engine prototype) |
| **Double-Sign Protection** | Custom `chain/privval/` + optional CGo PKCS#11 | CometBFT `privval.FilePV` persisted HWM (production TMKMS/HSM remains `NOT VERIFIED`) | **PASS** (local `FilePV`) / **NOT VERIFIED** (HSM) |
| **WASM Smart Contracts** | Pure-Go `wazero v1.9.0` stub (`chain/x/wasm`) | Target `CosmWasm/wasmd v0.61.17` (`wasmvm/v3 v3.0.10`) — **requires CGo/GCC (excluded on Windows)** | **NOT VERIFIED** |
| **Staking / Slashing / IBC** | Custom partial Go logic | Not yet mounted in Stage 1 prototype (`x/staking`, `x/slashing`, `x/distribution`, `ibc-go` planned Stage 2) | **NOT VERIFIED** |
| **Public Multi-Org Testnet** | Single-org local configs (`RISK-001` OPEN) | Loopback-only 4-node prototype (zero WAN multi-org deployment) | **NOT VERIFIED** |

---

## 2. Recommendation

**Decommission the bespoke `chain/consensus/` engine** rather than attempting incremental patches to non-standard Tendermint semantics, flat `AppHash` hashing, and custom P2P. Advance `experimental/sovra-cosmos/` through Stage 2 (`x/staking`, `x/slashing`, `x/distribution`, full protobuf `Msg`/`Query` servers, persistent `x/sovragov` store) and Stage 3 (Linux/macOS CGo `wasmd` + SoftHSM2/FIPS HSM integration) while keeping `chain/` frozen until canonical genesis reconciliation and `RISK-001` closure complete.
