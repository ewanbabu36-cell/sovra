# Sovra Phase 10 — New `x/sovraissuance` Module Mathematical & Security Audit

**Date:** 2026-12-20  
**Module Path:** `experimental/sovra-cosmos/x/sovraissuance/` (`types.go`, `emission.go`, `keeper.go`, `emission_test.go`)  
**Reference Source:** `chain/x/issuance/types/constants.go`, `chain/x/issuance/types/emission.go`, `chain/x/issuance/types/emission_test.go`

---

## 1. Constant-by-Constant Parity Verification

| Parameter | Legacy `chain/x/issuance` | New `x/sovraissuance` | Exact Match? |
|---|---:|---:|:---:|
| `BaseDenom` / `DisplayDenom` | `"usov"` / `"sov"` | `"usov"` / `"sov"` | **PASS** |
| `MicroPerSov` | `1_000_000` | `1_000_000` | **PASS** |
| `EpochDurationSeconds` | `86400` | `86400` | **PASS** |
| `HalvingIntervalEpochs` | `1460` (4 × 365 days) | `1460` (4 × 365 days) | **PASS** |
| `MaxHalvingEras` | `32` (Eras 0..31 = 128 yrs) | `32` (Eras 0..31 = 128 yrs) | **PASS** |
| `TotalPolicyEpochs` | `46,720` | `46,720` | **PASS** |
| `Era0CommunityBaseDaily` | `3_424_657_534` uSOV | `3_424_657_534` uSOV | **PASS** |
| `GlobalLifetimeCap` | `100,000,000,000,000` (100M SOV) | `100,000,000,000,000` (100M SOV) | **PASS** |
| `GenesisCap` | `30,000,000,000,000` (30M SOV) | `30,000,000,000,000` (30M SOV) | **PASS** |
| `ValidatorCap` (`2x`) | `20,000,000,000,000` (20M SOV) | `20,000,000,000,000` (20M SOV) | **PASS** |
| `CommunityCap` (`1x`) | `10,000,000,000,000` (10M SOV) | `10,000,000,000,000` (10M SOV) | **PASS** |
| `SeederCap` (`4x`) | `40,000,000,000,000` (40M SOV) | `40,000,000,000,000` (40M SOV) | **PASS** |
| `TotalMinableCap` (`V+C+S`) | `70,000,000,000,000` (70M SOV) | `70,000,000,000,000` (70M SOV) | **PASS** |
| `DefaultMinTxFeeUsov` | `100` | `100` | **PASS** |
| `DefaultFeeBurnBps` / range | `5000` (`5000..7000`) | `5000` (`5000..7000`) | **PASS** |
| `HandleBurnShareBps` / `BoostBurnShareBps` | `8000` | `8000` | **PASS** |
| `StorageRentBurnShareBps` | `5000` | `5000` | **PASS** |
| Cliff / Linear Vesting | `365d` cliff / `3×365d` linear | `365d` cliff / `3×365d` linear | **PASS** |

---

## 2. Verified Mathematical Invariants

1. **Bitcoin-Style Bit-Shift Halving (`>> era`):**
   - For all `era` in `0..30`, `ComputeHalvingBaseDaily(era+1) == ComputeHalvingBaseDaily(era) >> 1`.
   - Era 31 final day emits `V=2, C=1, S=4` uSOV (`7 uSOV/day`); Era 32 emits `0` uSOV (terminal convergence).
2. **Exact `2:1:4` Pool Ratio & Front-Loading:**
   - Every era and every daily epoch satisfies `V == 2*C`, `S == 4*C`, `E == V + C + S == 7*C`.
   - Years 1–4 emit ~`35M SOV` (~50% of 70M minable supply); Years 1–20 emit ~`67.8125M SOV` (~96.875%).
3. **Hard-Cap & Dust Convergence:**
   - Cumulative 128-year `sumC <= 10M SOV` (within `100,000 uSOV` = `0.1 SOV` dust below cap), `sumV <= 20M`, `sumS <= 40M`, and `GenesisCap + sumE <= 100M SOV`.
4. **Signed Epoch Resolution:**
   - `ResolveEpoch(genesisTime - 1, genesisTime)` -> `(0, PhasePreGenesis)` (no unsigned underflow!).
   - `genesisTime` -> `(1, PhaseActive)`; `genesisTime + 1460*86400` -> `(1461, PhaseActive)` (Era 1); `terminalSec - 1` -> `(46720, PhaseActive)`; `terminalSec` -> `(46721, PhaseTerminal)`.
5. **Fee Burn Conservation & Double-Burn Prevention:**
   - `ComputeFeeBurnSplit` clamps `burnBps` to `[5000..7000]` and guarantees `burned + remainder == fee`.
   - `SovraApp.EndBlocker` burns `burned` from `fee_collector` AND transfers `remainder` to `sovra_validator_reward_pool` inside the same block so `fee_collector` resets to `0` (`Test02_03_04` verified `fee_collector == 0` and `validator_reward_pool == vEpoch1 + 500`).

---

## 3. Six Defects Fixed Over Legacy `chain/x/issuance/`

| # | Legacy Defect | Fix in `x/sovraissuance` | Verified By |
|---|---|---|---|
| 1 | Skipped daily epochs dropped during multi-day downtime | `BeginBlocker` loops `for e := lastProcessed + 1; e <= epoch; e++` | `Test05_IssuanceInvariantsAndCatchUp` (`PASS`) |
| 2 | Non-atomic closure bank writes bypassed `cacheStore` rollback | Uses `BankKeeper` interface sharing the exact `sdk.Context` KVStore | `Test02_03_04`, `Test05` (`PASS`) |
| 3 | Incomplete `ExportGenesis` dropped params/vesting/pools | Exports ALL fields (`genesis_time`, `fee_burn_bps`, `treasury_allocation`, `vesting_schedules`, `last_processed_epoch`, minted/burned, pool totals, `terminal_phase`) | `Test05_IssuanceInvariantsAndCatchUp` (`PASS`) |
| 4 | BFT timestamp regression silently ignored | Explicit `BFT_TIME_REGRESSION` fail-closed error when `epoch < lastProcessed` | `Test05_IssuanceInvariantsAndCatchUp` (`PASS`) |
| 5 | `sovra_treasury` / module accounts not blocked from user `MsgSend` | All module accounts included in `x/bank` `blockedAddrs` map | `Test07_InvalidTransactionRejection` (`PASS`) |
| 6 | Flat SHA-256 `AppHash` didn't prove supply/mint counters | All state persisted inside real IAVL `KVStoreKey("sovraissuance")` | `Test06_15_AppHashReproducibilityAndDeterminism` (`PASS`) |

---

## 4. Remaining Gaps (`NOT VERIFIED` / Stage 2 Work)

- **Large Catch-Up Jump Gas/CPU Bound:** A multi-decade outage (e.g. `46,720` missed epochs in 1 block) currently loops per-epoch in `BeginBlocker`; Stage 2 should add full-era batching for jumps spanning entire 1,460-epoch eras to avoid slow block execution during extreme recovery.
- **Vesting Enforcement Hook in `x/bank`:** `VestingEntry` schedules are persisted/exported and `CalculateVestingLocked` is verified, **but** spend-locking enforcement inside `x/bank` `SendCoins` (or migrating to SDK `x/auth/vesting` `ContinuousVestingAccount` / `DelayedVestingAccount`) is NOT yet wired (`NOT VERIFIED`).
- **Seeder/Validator Claim Payout Logic & Burn Sinks (Handles/Boosts/Storage Rent):** Protobuf `Msg` handlers for claiming escrowed `sovra_seeder_escrow`, rolling 30d/14d claim vesting, and handle/rent/boost burn transactions are Stage 2 work (`NOT VERIFIED`).
- **Supply Accounting Note (External Check):** `GenesisCap` = `30M SOV`, `TotalMinableCap` = `70M SOV`, `GlobalLifetimeCap` = `100M SOV`. Any future production genesis must resolve the legacy `chain/genesis-phase2-public.json` (`31T`) and `chain/sovra-mainnet-node/genesis.json` (`100T`) discrepancy before snapshot migration.
