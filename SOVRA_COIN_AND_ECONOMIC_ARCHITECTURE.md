# 6. Sovra — Single Authoritative Coin & Economic Architecture (Task 5)

**Date:** 2026-12-20  
**Strict Status Labels:** `PASS` | `FAIL` | `NOT VERIFIED`.

---

## 1. Current Dual-Ledger Split-Brain Inventory (All Inconsistencies & Fake Paths)

| Defect / Path | Exact Source File & Line | Actual Behavior Today | Status |
|---|---|---|---|
| **Address Derivation Mismatch** | `chain/x/auth/keeper.go:54-57` vs `scripts/routes/wallet.routes.ts:128,168,313` | Go: `sovra1` + `sha256(ed25519_pubkey)[:20]` (`40` hex). TS: `sovra1` + `sha256(did).slice(0,38)` (`38` hex). Incompatible! | **FAIL** |
| **Dual Balance Authority & Float Math** | `scripts/routes/wallet.routes.ts:163-200`; `depin.routes.ts:183-184` | Go stores integer `uSOV` (`math.Int`); TS falls back to mutable SQLite/PG `balance_sov` floats whenever L1 returns `'0'`. | **FAIL** |
| **Genesis Cap Contradiction** | `chain/genesis.json` vs `chain/sovra-mainnet-node/genesis.json` vs `chain/genesis-phase2-public.json` | Root = `30T` (passes `GenesisCap`, holds 4 burned keys); `sovra-mainnet-node` = `100T` (**fails `InitGenesis`!** + swaps `Community`/`Seeder`); `genesis-phase2-public` = `31T` (**fails `InitGenesis`!**). | **FAIL** |
| **Fake `txHash` Paths** | `scripts/routes/studio.routes.ts:278`; `scripts/routes/economy.routes.ts:658` | Synthesizes `'0x' + sha256(...)` / `sha256('delegate:...')` locally when L1 is absent or off-chain! | **FAIL** |
| **Fake Lightning Credit + Preimage Leak** | `scripts/routes/enterprise-protocol.routes.ts:1842-1982` | Generates synthetic `lnbc...` invoice, leaks `preimage` outside prod (`L1880`), directly credits `user.balanceSov` with zero LND payment check. | **FAIL** |
| **Mock IBC Bridge Telemetry** | `scripts/routes/wallet.routes.ts:778-958` | Returns static hardcoded heights (`osmosis-1: 18492040`, `cosmoshub-4: 22104910`) & mutates local DB w/ `0.98` ratio. | **FAIL** |
| **Off-Chain Fiat Minting Baseline** | `scripts/routes/wallet.routes.ts:1774-1920` | Increments SQLite `total_genesis_minted_sov` (from `5M` baseline!) at hardcoded `amountFiat / 10`; sandbox-only PSP; test-only unsigned webhook bypass (`L1793-1799`). | **FAIL** |
| **Broken L1 Relayer / Explorer** | `scripts/l1-relayer.ts:68,91,159-177`; `wallet.routes.ts:1329,2333-2410`; `explorer.routes.ts:228-262` | Calls `GET /broadcast_tx_commit?tx=0x...` & `MsgReconcileTransfer` (rejected by Go) & missing `/tx?hash=`; serves fake SQLite `/query/supply` (`30_069_679_120_035` fallback); Explorer synthesizes fake blocks. | **FAIL** |
| **Client-Trusted Rewards & Vesting** | `scripts/routes/economy.routes.ts:839,1052`; `scripts/routes/depin.routes.ts:120` | `/seeder/claim-epoch` accepts client `porFailed` / `rewardSov`; `/vesting/register` allows non-admin overwrite; `/depin/mesh/meter` credits self-reported `bytesRelayed`. | **FAIL** |
| **Go `x/issuance` & `x/bank` Runtime Bugs** | `chain/store/store.go:412`; `app.go:225,303,1253`; `keeper.go:183`; `x/bank/keeper.go:19` | `CacheStore.Iterator` skips cached writes; mint/burn callbacks bypass `cacheStore`; `BeginBlocker` drops skipped emission days; `bank` doesn't block sends to `sovra_module_*`; `SlashValidator` unwired/buggy; `ClaimSeederEpochReward` has no `TxType`. | **FAIL** |
| **Pure Go Monetary Constants & Halving Math** | `chain/x/issuance/types/{constants,emission}.go` | Exact `math.Int`, `100M` cap, `30M` genesis, `2:1:4` V:C:S ratio, 4-yr bit-shift halving (`base >> era`), 32 eras (`128` yrs). | **PASS** (unit tests only) |

---

## 2. Single Authoritative Economic Model (Target Specification)

**Rule:** Integer **`uSOV`** (`1 SOV = 1,000,000 uSOV`) on Layer A L1 is the **single authoritative ledger**. Zero floating-point balances anywhere; zero off-chain minting; zero synthetic `txHash`es.

| Parameter | Authoritative On-Chain Value | Enforcement Mechanism |
|---|---|---|
| **Base Unit & Lifetime Hard Cap** | `1 uSOV` (`10^-6 SOV`); **`100,000,000 SOV`** (`100,000,000,000,000 uSOV`) | Consensus `x/issuance` invariant checked every block (`totalMinted <= GlobalLifetimeCap`) |
| **Genesis Allocation (`GenesisCap`)** | **Exact `30,000,000 SOV`** (`30T uSOV`) — validator bootstrap + ecosystem/POL + maintainer reserve (all subject to explicit `vesting_accounts` cliff/linear schedules!) | `InitGenesis` rejects `total != 30T`; **do NOT pre-allocate** the `70M` mining pools (`ValidatorCap`, `CommunityCap`, `SeederCap`) in genesis! |
| **Emission Pools (`70,000,000 SOV` over 128 yrs)** | `ValidatorCap = 20M` (`2x`) \| `CommunityCap = 10M` (`1x`) \| `SeederCap = 40M` (`4x`) — 4-yr halving `Era0CommunityBaseDaily = 3,424,657,534 uSOV >> era` | `BeginBlocker` iterates `lastProcessed+1..currentEpoch` (no skipped days!) inside atomic state commit |
| **Validator Rewards & Staking** | Block fees + `ValidatorCap` epoch emissions split pro-rata by bonded stake × lock multiplier (`1.0–3.0x`); 14–21d unbonding; 50% claimed rewards vest 14d; slashing (`5%` equivocation, `1%` downtime) using header time | On-chain `x/staking` + `x/distribution` + `x/slashing` (deterministic, blocked module accounts) |
| **Transaction Fees & Burning** | Min fee `100 uSOV` + deterministic gas price (`gas_used * min_gas_price`); **`50%` (`5000 bps`) burned** permanently (`50%` to validator/delegators); utility sinks (`80%` handle/boost burn, `50%` storage rent burn) | Deducted in mempool/DeliverTx AnteHandler; burned from `fee_collector` inside atomic commit |
| **Creator Rewards & Monetization** | Direct peer-to-creator L1 `uSOV` transfers, subscriptions, tips, escrow (`95%` creator / `5%` verified seeder split), **NO off-chain balance minting** | Native `x/splits` / audited `wasmvm` escrow; optional fiat edge converts via **regulated PSP** holding pre-funded L1 liquidity (never mints new SOV!) |
| **Treasury** | Genesis maintainer/ecosystem reserves held in **on-chain multisig / timelocked governance module account** (`sovra_treasury`), spendable **only** via passed on-chain governance proposal | Blocked from direct external `bank` transfers; public ledger visibility |
| **Governance** | Token/maturity-weighted on-chain proposals (`SIP-001` 5% whale cap, `SIP-002` 30d maturity, deposit + quorum + timelock); Security Council multisig (`3-of-5` HSM keys, **auto-sunset** at `sunset_height` / `sunset_timestamp`) | Enforced in Layer A `x/gov`; zero hardcoded keys in JS bundles |
| **Address Format** | Single canonical format: Bech32m / `sovra1` + `sha256(ed25519_pubkey)[:20]` (derived identically in Go, TS, Android, iOS from `SLIP-0010` BIP-39 root) | Cross-language deterministic test vectors in CI |

**Rule on Fiat / Regulated Edge:** A fiat on-ramp MUST buy/release **already-minted `SOV`** from a regulated exchange/market-maker inventory wallet on L1 (with live KYC + FIU-IND + Section 194S 1% TDS in India). It MUST **never** increment supply or call `total_genesis_minted_sov`.
