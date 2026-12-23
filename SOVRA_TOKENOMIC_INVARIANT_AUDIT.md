# Sovra Phase 11.8 — Economic & Tokenomic Invariant Audit

**Date:** 2026-12-20  
**Scope:** `x/sovraissuance` + `x/bank` + `x/staking` + `x/distribution` + `x/slashing` + `x/evidence` (`app/invariants.go`)  
**Overall Phase 11.8 Status:** **PASS** *(all documented 100M/30M/2:1:4 invariants, vesting spend-locks, mint caps, fee burn, slashing reconciliation, and 130-year era-batching verified)*

---

## 1. Authoritative Economic Parameters (Preserved Unchanged)

- **Lifetime Hard Cap (`GlobalLifetimeCap`):** `100,000,000 SOV` (`100,000,000,000,000 uSOV`)
- **Genesis Cap (`GenesisCap`):** `30,000,000 SOV` (`30,000,000,000,000 uSOV`)
- **Minable Caps (`70M SOV`, `V:C:S = 2:1:4`):** Validator `20M`, Community `10M`, Seeder `40M`
- **Halving Schedule:** 32 eras × 1,460 daily epochs (`46,720` epochs = 128 years), Bitcoin-style `Era0CommunityBaseDaily >> era`, Era 31 = `V=2/C=1/S=4 uSOV`, Era 32 = `0`
- **Fee & Burn Policy:** `min_tx_fee = 100 uSOV`, `fee_burn_bps = 5000` (clamped `[5000..7000]`), unburned remainder allocated to `sovra_validator_reward_pool` (when unbonded) or `x/distribution` (when bonded: `2%` community tax + validator commission + pro-rata delegator rewards)
- **Vesting:** 12-month cliff + 36-month linear release (`365d` + `3×365d`)

---

## 2. Automated Conservation & Security Invariants (`app/invariants.go`)

| # | Invariant | Enforcement Mechanism | Test Evidence | Status |
|---:|---|---|---|:---:|
| 1 | `sum(genesis accounts) == 30T uSOV` | `ValidateAppGenesisState` + `InitChainer` | `Test01`, `Test08` (`31T` rejected) | **PASS** |
| 2 | `lifetime_minted <= 100M SOV` | `WithMintCoinsRestriction` + `mintPool` + `VerifySupplyInvariant` | `TestP11_VestingSpendLockAndMintRestriction`, `TestP11_EraBatching128YearRecovery` | **PASS** |
| 3 | Unauthorized denom mint rejected | `bankKeeper.WithMintCoinsRestriction` | `TestP11_VestingSpendLockAndMintRestriction` (`"evilcoin"` rejected) | **PASS** |
| 4 | `bank.supply == minted - burned` (incl. slashing burns) | `ReconcileExternalBurn` (fails closed if `actual > expected`) + `VerifyAllEconomicInvariants` | `TestP11_DowntimeSlashingJailingAndDoubleSignEvidence`, `TestP11_StakingDistributionAndUnbondingLifecycle` | **PASS** |
| 5 | `sum(all account + module balances) == bank.supply` | `VerifyAllEconomicInvariants` iterates every balance | `TestP11_StakingDistributionAndUnbondingLifecycle`, `TestP11_EraBatching128YearRecovery` | **PASS** |
| 6 | Zero negative balances | `VerifyAllEconomicInvariants` | Same tests above | **PASS** |
| 7 | Zero `fee_collector` leakage / double-burn | `EndBlocker` burns 50%; next `BeginBlocker` `x/distribution` drains to `0` | `Test02_03_04`, `TestP11_StakingDistributionAndUnbondingLifecycle` (`fee_collector == 0`) | **PASS** |
| 8 | Consensus-level vesting spend-locks | `bankKeeper.AppendSendRestriction` enforces `bal - send >= locked` on ALL transfers | `TestP11_VestingSpendLockAndMintRestriction` (`6M` rejected `VESTING_LOCKED`, `4M` ok, mid-vest `8M` ok) | **PASS** |
| 9 | Module accounts blocked from user `MsgSend` | `blockedAddrs` covers all 8 module accounts | `Test07_InvalidTransactionRejection` | **PASS** |
| 10 | 128-year era-batched catch-up == day-by-day exact sum | Full-era batching in `x/sovraissuance.BeginBlocker` | `TestEraBatchingMatchesDayByDayOverFull128Years` (`0.08s`), `TestP11_EraBatching128YearRecovery` (`4.1814ms`!) | **PASS** |

---

## 3. Remaining Gaps (`NOT VERIFIED`)

- **Legacy `chain/sovra-mainnet-node/genesis.json` Mismatch:** Still holds `100T` with swapped Community (`40T`) / Seeder (`10T`) — quarantined and untouched pending `RISK-001` authorization.
- **Seeder PoR Claim & Handle/Rent/Boost Burn Protobuf Msgs:** Not yet implemented as on-chain `Msg` types (`NOT VERIFIED`).
- **On-chain Governance Parameter Updates (`fee_burn_bps`):** `x/sovragov` `ActionParamChange` currently validates JSON without routing into `x/sovraissuance` state (`NOT VERIFIED`).
