# Sovra Phase 10 — Cosmos SDK Module Architecture

**Date:** 2026-12-20  
**Module Root:** `experimental/sovra-cosmos/`  
**SDK Stack:** `github.com/cosmos/cosmos-sdk v0.53.9`, `github.com/cometbft/cometbft v0.38.27`, `cosmossdk.io/x/upgrade v0.2.0`

---

## 1. Store Layout (`CommitMultiStore` IAVL Keys)

Every module owns an isolated IAVL Merkle `KVStoreKey` mounted in `app/app.go`:

| Store Key | Owner Module | Contents Committed to `AppHash` |
|---|---|---|
| `acc` (`authtypes.StoreKey`) | `x/auth` | BaseAccounts, ModuleAccounts, account numbers, sequences (nonces), pubkeys, params |
| `bank` (`banktypes.StoreKey`) | `x/bank` | Per-address `usov` balances, total supply index, denom metadata |
| `upgrade` (`upgradetypes.StoreKey`) | `x/upgrade` | Active upgrade `Plan`, completed upgrade history, module `VersionMap`, protocol version |
| `sovraissuance` (`sovraissuance.StoreKey`) | `x/sovraissuance` | `genesis_time`, `fee_burn_bps`, `lifetime_minted`, `lifetime_burned`, `last_processed_epoch`, `terminal_phase`, `treasury_allocation`, per-pool minted totals, vesting entries |
| `sovragov` (`app.GovStoreKey`) | `x/sovragov` | Emergency `paused` flag, `upgrade_marker` schema version |

Because every store is mounted on the same Cosmos SDK `CommitMultiStore`, flipping a single bit in any account balance, nonce, burn total, or pause flag changes that store's IAVL root and therefore deterministically alters the CometBFT block `AppHash`.

---

## 2. Module Account Permissions & Blocklist Policy

`maccPerms` in `app/app.go` enforces least-privilege permissions and blocks ALL direct user `MsgSend` transfers into module accounts (`blockedAddrs[addr] = true`):

| Module Account | Permissions | Purpose | User `MsgSend` Allowed? |
|---|---|---|---|
| `fee_collector` | `Burner` | Receives deducted tx fees during `AnteHandler`; drained every `EndBlocker` (50% burned, 50% -> `sovra_validator_reward_pool`) | **NO** (blocked) |
| `sovra_community_pool` | `Minter` | Receives daily Community epoch emissions (`1x`, cap 10M SOV) | **NO** (blocked) |
| `sovra_seeder_escrow` | `Minter` | Receives daily Seeder epoch emissions (`4x`, cap 40M SOV) | **NO** (blocked) |
| `sovra_validator_reward_pool` | `Minter` | Receives daily Validator epoch emissions (`2x`, cap 20M SOV) + unburned fee remainder | **NO** (blocked) |
| `sovra_treasury` | *(none)* | Isolated protocol treasury reserve (cannot mint or burn) | **NO** (blocked) |
| `bonded_tokens_pool` | `Burner`, `Staking` | Reserved for Stage 2 `x/staking` bonded stake escrow | **NO** (blocked) |
| `not_bonded_tokens_pool` | `Burner`, `Staking` | Reserved for Stage 2 `x/staking` unbonding stake escrow | **NO** (blocked) |

---

## 3. ABCI 2.0 Transaction & Block Lifecycle

```mermaid
sequenceDiagram
    participant C as Client (secp256k1)
    participant CM as CometBFT v0.38.27
    participant BA as SovraApp (BaseApp)
    participant AN as AnteHandler
    participant BK as x/bank
    participant IS as x/sovraissuance
    participant UP as x/upgrade

    C->>CM: Broadcast signed SIGN_MODE_DIRECT MsgSend
    CM->>BA: CheckTx
    BA->>AN: EmergencyPause -> Gas -> Basic -> Fee>=100 -> SigVerify(chain_id) -> Seq
    AN-->>CM: Code 0 (enter mempool) or Reject
    CM->>CM: Propose / Prevote / Precommit (>= 2/3 power)
    CM->>BA: FinalizeBlock(height, blockTime, txs[])
    BA->>UP: PreBlocker (check height-gated plan / dump upgrade-info.json)
    BA->>IS: BeginBlocker (catch-up epochs lastProcessed+1..epoch using BlockTime)
    loop Each Tx in Block
        BA->>AN: Verify & deduct fee to fee_collector, increment nonce, consume gas
        AN->>BK: Execute MsgSend (reject blocked module accounts & overdrafts)
    end
    BA->>IS: EndBlocker (burn FeeBurnBps from fee_collector, route remainder to validator_reward_pool, VerifySupplyInvariant)
    CM->>BA: Commit
    BA-->>CM: Deterministic IAVL AppHash
```

---

## 4. Bech32 Address Configuration (`app/encoding.go`)

| Prefix | Usage |
|---|---|
| `sovra` | Account addresses (`sovra1...`) |
| `sovrapub` | Account public keys (`sovrapub1...`) |
| `sovravaloper` | Validator operator addresses (Stage 2 `x/staking`) |
| `sovravaloperpub` | Validator operator public keys |
| `sovravalcons` | Validator consensus node addresses |
| `sovravalconspub` | Validator consensus node public keys |

**Stage 2 Alignment Note:** Legacy TypeScript (`sha256(did)[:38]`) and legacy Go address derivation formats still diverge across runtimes; unifying all clients (`Go`, `TS`, `Android`, `iOS`) on Cosmos SDK Bech32 `sovra1` (canonical pubkey hash) is tracked in `SOVRA_PHASE10_BLOCKER_REGISTER.md`.

---

## 5. Planned Stage 2 Modules (Not Yet Mounted in Prototype)

- **`x/staking`, `x/slashing`, `x/distribution`, `x/evidence`:** On-chain bonding, delegation, 14–21 day unbonding, validator power updates via `EndBlocker`, double-sign/downtime slashing, and automated reward distribution from `sovra_validator_reward_pool`.
- **`x/sovraissuance` Protobuf `MsgServer` & `QueryServer`:** On-chain vesting release queries, Seeder proof-of-retrievability claim msgs, and handle/boost burn msgs.
- **`x/sovragov` Protobuf `MsgServer` & Persistent Store Serialization:** Full on-chain submission of signed proposals, approvals, revocations, and sunset status stored in IAVL (replacing prototype in-memory proposal map).
- **`x/wasm` (`CosmWasm/wasmd v0.61.17`):** Requires Linux/macOS CGo/GCC toolchain (`NOT VERIFIED` on current Windows host).
- **`ibc-go`:** Cross-chain IBC settlement once `cosmos-sdk v0.53.9`-compatible `ibc-go` tag is pinned and audited.
