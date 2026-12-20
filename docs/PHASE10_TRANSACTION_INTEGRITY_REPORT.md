# PHASE 10.3 — Layer 1 Transaction & Supply Integrity Report

**Timestamp:** 2026-12-15  
**Inspected Modules:** `chain/x/bank/keeper.go`, `chain/x/auth/keeper.go`, `chain/x/issuance/`, `chain/node/app.go`, `chain/x/wasm/`  
**Automated Coverage:** `15 / 15` Go packages (`go test -count=1 ./...`) + 4-node live cluster suite (`L1-01`..`L1-04`)

---

## 1. Accounting & Authorization Invariants Verified

1. **Integer Precision & Non-Negative Balances (`x/bank/keeper.go:69-113`):**
   - Uses arbitrary-precision integer `cosmossdk.io/math.Int` denominated in `uSOV` (`1 SOV = 1,000,000 uSOV`).
   - `SendCoins` enforces `amount.IsPositive()` and `fromBal.LT(amount)` before decrementing `from` and crediting `to`.
   - `BurnCoins` verifies module balance `>= amount` and `supply >= amount` before decrementing `TotalSupply`.
2. **Atomic Rollback on Failed `DeliverTx` (`node/app.go:252-257`):**
   - All validation and balance mutations run inside `cacheStore, commit := app.store.CacheWrap()`. Any error in signature check, nonce check, spendable balance check, staking lock, or CosmWasm execution discards `cacheStore` cleanly without calling `commit()`, preventing partial state mutation.
3. **Supply & Issuance Bounds (`x/issuance/types/constants.go:102-117`, `node/app.go:612-615`):**
   - `GenesisCap = 30,000,000 SOV`, `GlobalLifetimeCap = 100,000,000 SOV`, `DefaultMinTxFeeUsov = 100 uSOV`, `DefaultFeeBurnBps = 5000` (`50%` burned via `ExecuteBurn`).
   - Post-TX invariant `issuanceKeeper.VerifySupplyInvariant` runs on `cacheStore` prior to commit, and live cluster test `L1-02` observed exact `-50 uSOV` burn on `100 uSOV` fee (`30023972602738 -> 30023972602688 uSOV`).
4. **Replay & Authorization Enforcement (`x/auth/keeper.go:53-75`, `node/app.go:903-942`):**
   - Enforces `ComputeAddressFromPubKey(pubKey) == tx.Sender`, Ed25519 signature over canonical JSON `GetSignBytes()`, and strict monotonic nonce increment (`expectedNonce == tx.Nonce`) ONLY on `DeliverTx`.
   - Empirically verified in live 4-node test `L1-03`: cross-node replay, corrupted Ed25519 signature, non-sequential nonce, zero fee, and overdraft all rejected cleanly (`400`).

---

## 2. Residual Integrity Constraint Linked to `P10-DEF-010` / `P10-DEF-011`

While per-transaction math inside `SovraApp.DeliverTx` is atomic and unit-verified (`15/15` Go packages), transaction ordering relies on consensus inclusion (`P10-DEF-010`) and full KV root commitments (`P10-DEF-011`) as documented in [PHASE10_CONSENSUS_SAFETY_REPORT.md](file:///d:/Sovra/docs/PHASE10_CONSENSUS_SAFETY_REPORT.md) prior to unrestricted public mainnet.
