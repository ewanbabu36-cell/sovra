# Sovra Phase 11.4 — Staking, Slashing, Distribution & Evidence Report

**Date:** 2026-12-20  
**Implementation:** `experimental/sovra-cosmos/app/app.go`, `app/encoding.go`, `app/txhelper.go`, `app/invariants.go`, `x/sovraissuance/keeper.go`  
**Overall Phase 11.4 Status:** **PASS** *(in-process real Cosmos SDK `v0.53.9` lifecycle & invariant verification; live multi-node bonded-genesis rotation remains Stage 2)*

---

## 1. Integrated Cosmos SDK Modules & Sovra Parameters

| Module | Package / Store Key | Key Parameters Configured | Hooks / Services Wired |
|---|---|---|---|
| `x/staking` | `stakingtypes.StoreKey` | `BondDenom="usov"`, `UnbondingTime=14 days`, `MaxValidators=100` | `MsgServer`, `QueryServer`, `MultiStakingHooks(distr, slashing)`, `EndBlocker` returns `abci.ValidatorUpdate` |
| `x/slashing` | `slashingtypes.StoreKey` | `SignedBlocksWindow=100`, `MinSignedPerWindow=0.50`, `DowntimeJailDuration=10m`, `SlashFractionDoubleSign=0.05`, `SlashFractionDowntime=0.01` | `MsgServer` (`MsgUnjail`), `QueryServer`, `slashing.BeginBlocker` |
| `x/distribution` | `distrtypes.StoreKey` | `CommunityTax=0.02`, `WithdrawAddrEnabled=true`, `feeCollectorName="fee_collector"` | `MsgServer`, `QueryServer`, `DistrKeeper.BeginBlocker` drains unburned fee remainder from `fee_collector` |
| `x/evidence` | `cosmossdk.io/x/evidence v0.2.0` (`evidencetypes.StoreKey`) | Equivocation handler (`DuplicateVote`, `LightClientAttack`) | `MsgServer`, `evidencekeeper.NewQuerier`, `EvidenceKeeper.BeginBlocker`, `0xFF` sentinel for empty `iavl v1.2.2` restart safety |

---

## 2. Two Real Protocol Bugs Caught & Fixed During Phase 11.4

1. **Slashing/Evidence Burns Desynchronizing `lifetime_burned`:**
   - First run of `TestP11_DowntimeSlashingJailingAndDoubleSignEvidence` failed with `INVARIANT: bank supply 30013972602238 != minted-burned 30023972602238` (exact `10,000,000,000 uSOV` = 1% downtime slash burned directly by `x/slashing`!).
   - **Root-cause fix:** Added `sovraissuance.Keeper.ReconcileExternalBurn(ctx)` called inside `BeginBlocker` strictly after `evidence.BeginBlocker` & `slashing.BeginBlocker` — records legitimate stake burns into `lifetime_burned` while **still failing closed on any unauthorized inflation (`actual > expected`)**.
2. **Bootstrap Cluster vs Bonded `x/staking` Validators + Empty `iavl v1.2.2` `evidence` Store:**
   - Guarded `Evidence`/`Distr`/`Slashing` `BeginBlocker` with `totalBonded.IsPositive()` (matching `EndBlocker`), keeping full `x/staking` / `x/slashing` / `x/distribution` active once bonded while allowing unbonded bootstrap CometBFT clusters to advance smoothly.
   - Seeded non-colliding `0xFF` schema sentinel (`KeyPrefixEvidence` uses `0x00`) in `evidence` store so `iavl v1.2.2` never fails `version does not exist` on hard restart before any misbehavior occurs.

---

## 3. Verified Automated Tests

| Test Function | Duration | Result | Verified Behaviors |
|---|---:|:---:|---|
| `TestP11_StakingDistributionAndUnbondingLifecycle` | `0.13s` | **PASS** | Real `MsgCreateValidator` (1M SOV self-stake, 10% comm), `ValidatorUpdates` (`power=1_000_000`), `MsgDelegate` (500k SOV), fee burn 50% + `x/distribution` 50% allocation (`fee_collector == 0`), `MsgWithdrawDelegatorReward`, `MsgWithdrawValidatorCommission`, `MsgUndelegate` locked at day 13 & matured at day 15, exhaustive `VerifyAllEconomicInvariants` |
| `TestP11_DowntimeSlashingJailingAndDoubleSignEvidence` | `0.20s` | **PASS** | 102 missed blocks -> 1% downtime slash + jail; early `MsgUnjail` rejected; `MsgUnjail` after 11m succeeds; `DuplicateVote` `Misbehavior` -> 5% slash + permanent tombstone; `MsgUnjail` on tombstoned validator rejected 2h later |

---

## 4. Remaining Gaps (`NOT VERIFIED`)

- **Bonded Genesis Validator-Set Bootstrapping:** `cmd/sovra-cosmosd init-testnet` currently registers validators in CometBFT `genesis.json` with `0` initial `x/staking` delegations (`totalBonded == 0` until `MsgCreateValidator` runs). Populating genesis self-delegations in `InitChainer` for live multi-node `x/staking` consensus is a remaining follow-up (`NOT VERIFIED`).
- **Automated `x/staking` Reward Claim Loop & Commission Stress Fuzzer:** High-churn multi-validator redelegation/reward-rounding fuzzing across 50+ validators is not yet executed (`NOT VERIFIED`).
