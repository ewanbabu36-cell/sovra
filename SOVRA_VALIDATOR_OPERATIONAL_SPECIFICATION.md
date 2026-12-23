# Sovra Phase 10 — Validator Operational Specification

**Date:** 2026-12-20  
**Scope:** `sovra-cosmosd` Prototype (`experimental/sovra-cosmos/cmd/sovra-cosmosd/`) & Production Target Spec  
**Warning:** Prototype uses local `FilePV` on loopback TCP with **generated test keys only**. Production mainnet validators MUST use external HSM / TMKMS remote signing (`RISK-001` remains **OPEN**).

---

## 1. CLI Operations (`sovra-cosmosd`)

| Subcommand | Flags | Behavior |
|---|---|---|
| `version` | *(none)* | Prints `sovra-cosmosd 0.1.0-phase10-proto (cometbft v0.38.27 + cosmos-sdk v0.53.9)` |
| `init-testnet` | `--dir <path> --validators <N>=4 --chain-id <id> --base-p2p <port> --base-rpc <port>` | Generates `N` isolated validator homes (`node0..nodeN-1`), fresh Ed25519 `FilePV` keys, `node_key.json`, 5 ephemeral council public keys, canonical `30T uSOV` `genesis.json`, and `config.toml` with full persistent-peer mesh |
| `start` | `--home <path>` | Validates `genesis.json` strictly (`ValidateGenesisDoc`), opens `GoLevelDB`, wraps `SovraApp` with `server.NewCometABCIWrapper`, boots real CometBFT node, handles `SIGINT`/`SIGTERM` graceful shutdown |
| `status` | `--rpc <url>` | Queries CometBFT `/status` endpoint and prints formatted JSON (`chain_id`, `latest_block_height`, `latest_app_hash`) |

---

## 2. Genesis & Startup Fail-Closed Validations

Every `sovra-cosmosd start` enforces `ValidateGenesisDoc` before opening consensus:
1. Non-empty `chain_id`.
2. `consensus_params.block.max_gas > 0` (explicitly rejects `-1`).
3. `len(validators) >= 4` with unique 32-byte Ed25519 public keys and `power > 0`.
4. Zero public keys matching `sovragov.CompromisedHistoricalDenylist` (the 5 permanently burned `9bc310b` keys).
5. `sum(accounts) == 30,000,000,000,000 uSOV` (`GenesisCap`) and zero compromised addresses.
6. Valid Security Council config (`>= 3` seats, threshold `>= 2 && <= len(members)`, unique DIDs & pubkeys, zero denylist matches).

---

## 3. Signing Safety & Double-Sign Protection

- **Prototype (`FilePV`):** CometBFT's `privval.FilePV` persists high-water marks `(height, round, step, block_id)` to `data/priv_validator_state.json`. Conflicting signatures at the same `(H, R, S)` are rejected atomically, including across process restarts (verified in `Test13_DoubleSignProtection`).
- **Production Mandatory Target (NOT VERIFIED locally):**
  - Replace local `FilePV` with **TMKMS** or authenticated mTLS remote signer backed by a **FIPS 140-3 Level 3 HSM** supporting non-extractable **Ed25519** keys (see `RISK001_HSM_COMPATIBILITY_MATRIX.md`).
  - Disable direct SSH access to signer hosts; separate sentry nodes (public P2P) from private validator nodes (`pex = false`).
  - **NEVER** copy `priv_validator_key.json` or `priv_validator_state.json` between active hosts without explicit HWM fencing (split-brain active/passive causes slashable double-signing).

---

## 4. Network & Port Allocation (Independent Operator Baseline)

| Port | Protocol | Exposure Policy | Purpose |
|---|---|---|---|
| `26656` (proto `27656+10*i`) | TCP (`SecretConn` encrypted) | Sentry nodes public; validator private | CometBFT P2P gossip (consensus, mempool, blocksync, PEX) |
| `26657` (proto `27657+10*i`) | TCP (HTTP/JSON-RPC) | **Internal / TLS reverse proxy only** | CometBFT RPC (`/status`, `/broadcast_tx_*`, `/tx`) |
| `9090` | gRPC | Internal / TLS reverse proxy only | Cosmos SDK gRPC queries (Stage 2) |
| `26660` | HTTP | Internal scrape only | Prometheus metrics |

**Note on Zero-Domain Bootstrap:** Independent operators configure `persistent_peers` / `seeds` using raw IP/DNS-independent `.onion` or multi-org signed seed bundles — zero hard dependency on `sovra.network`.

---

## 5. Restart, Upgrade & Disaster Recovery Checklist

1. **Graceful Restart:** Send `SIGINT`/`SIGTERM`; wait for `node.Stop()` + `appDB.Close()` so `priv_validator_state.json` and `GoLevelDB` flush cleanly.
2. **Height-Gated Coordinated Upgrade:**
   - Security Council executes `ActionUpgradeAuthorize` (3-of-5 Ed25519 + timelock) setting `(name, height)`.
   - At `height`, old binary halts deterministically in `upgrade.PreBlocker` and writes `upgrade-info.json` (`Test12_UpgradeSimulation`).
   - Operator verifies new binary SHA-256 against signed release manifest, replaces binary (or uses Cosmovisor in Stage 2), and restarts against existing `data/`.
3. **Backup & Restore:** Quiesce node (or snapshot at committed height) before backing up `data/application.db`, `data/blockstore.db`, `data/state.db`, and `config/genesis.json`. **Do NOT restore an older `priv_validator_state.json` onto a validator that already signed higher heights.**
4. **External Operator Requirements (`NOT VERIFIED`):** Multi-org (`>= 4` legal entities, `>= 3` cloud/on-prem providers, `>= 2` continents), hardware HSM attestation, alerting (`missed_blocks`, `peer_count < 3`, disk `< 20%`), and PagerDuty/on-call rotation are external operational gates outside this Windows prototype.
