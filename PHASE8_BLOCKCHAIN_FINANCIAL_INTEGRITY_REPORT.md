# PHASE 8 — BLOCKCHAIN, L1 SETTLEMENT & FINANCIAL INTEGRITY REPORT

**Date:** 2026-12-20  
**Scope:** `chain/` Go L1 (15 packages), `chain/x/bank/keeper.go`, `chain/sovra-mainnet-node/genesis.json`, `scripts/l1-relayer.ts`, `scripts/routes/trading.routes.ts`, `scripts/routes/wallet.routes.ts`, `scripts/routes/enterprise-protocol.routes.ts`, and live PostgreSQL 16 ACID ledger tests.

---

## 1. Go L1 Chain Verification (`15/15` Packages PASS)

After upgrading `github.com/klauspost/compress` (`v1.17.7` → `v1.20.2` to eliminate `GO-2026-6865`):
- `go vet ./...` → **exit `0`**
- `go test -count=1 ./...` → **exit `0` (`15/15` packages PASS)**:
  - `github.com/sovra/chain/cmd/rotate-keys` (`5.218s`)
  - `github.com/sovra/chain/cmd/sovrad` (`1.614s`)
  - `github.com/sovra/chain/consensus` (`0.843s`)
  - `github.com/sovra/chain/node` (`0.590s`)
  - `github.com/sovra/chain/p2p` (`1.233s`)
  - `github.com/sovra/chain/privval` (`2.874s`)
  - `github.com/sovra/chain/store` (`2.124s`)
  - `github.com/sovra/chain/x/auth` (`3.620s`)
  - `github.com/sovra/chain/x/bank` (`0.726s`)
  - `github.com/sovra/chain/x/issuance/keeper` (`0.325s`)
  - `github.com/sovra/chain/x/issuance/types` (`2.968s`)
  - `github.com/sovra/chain/x/wasm` (`0.516s`)
  - `github.com/sovra/chain/x/wasm/keeper` (`0.578s`)
  - `github.com/sovra/chain/x/wasm/types` (`2.078s`)
  - `github.com/sovra/chain/x/wasm/vm` (`2.563s`)
- `go build -o sovrad.exe ./cmd/sovrad` → **exit `0`** (`30,987,776` bytes, SHA-256 `88d1095f5297c65d6198bab5652cdcd863c69671992cab58638d238d1aa8fc7a`).

---

## 2. Genesis & Decentralization Audit (`chain/sovra-mainnet-node/genesis.json`)

| Property | Verified Value | Assessment |
|---|---|---|
| `chain_id` | `"sovra-mainnet-1"` | OK (must finalize with offline HSM ceremony before launch) |
| `max_gas` | `"50000000"` | Bounded (no `-1` unbounded block gas) |
| Validators | `4` (`sovra-mainnet-val-0..3`) | `voting_power: 25` each = `100` total (`< 33%` per validator; `BFT` `f=1` tolerant) |
| Compromised `9bc310b` overlap | `0 / 4` matches | Verified programmatically without exposing private keys |
| Security Council | `3-of-5` | Constitutional cap `100,000,000 SOV`, `sip_001` & `sip_002` recorded |

---

## 3. Financial & Monetary Invariant Review

| Control | File / Evidence | Result |
|---|---|---|
| Arbitrary-precision bank math | `chain/x/bank/keeper.go` uses `cosmossdk.io/math.Int` (`big.Int` backed) | Zero uint64 overflow/underflow |
| `SendCoins` self-send (`from == to`) | `chain/x/bank/keeper.go:69-81` | Does **not** inflate balance because `toBal := k.GetBalance(s, to)` re-reads post-debit balance; recommend explicit `if from == to { return fmt.Errorf(...) }` defense-in-depth |
| PostgreSQL ACID transfers & deadlock prevention | Live WSL2 `PG-05` (`verify-live-pg-redis-tls.ts`) | **PASS (Live):** self-transfer rejected, overdraw rejected, 10-way idempotent retry = 1 debit, mismatched payload = conflict, 20-way opposing transfers = `deadlocks=0`, `sum=2000, alice=975, bob=1025` |
| Spot Orderbook & Integer Base Units | `scripts/routes/trading.routes.ts` (`uSOV` = 6 decimals, INR scaled = 4 decimals, `BigInt`) | Explicit `SANDBOX_INTERNAL_LEDGER` / `FIU-IND INTERNAL_SANDBOX_READY` disclosure & 1% Section 194S TDS tracking |
| L1 Relayer & Reconciliation | `scripts/l1-relayer.ts` (`syncOnChainDepositsAndWithdrawals`, `probeClusterHealth`, canonical `MsgReconcileTransfer`, `defaultEncodeSettlementIntentTx`, `fetchBlock` indexer height) | Solid design; note `parseL1RpcUrls` accepts `http://` for local dev — enforce `https://` for non-loopback prod RPCs |
| Synthetic txHash / fake bridge scan | Scanned `scripts/routes/*.ts` for `simulated_ibc_`, fake `ar://`, fake `0x` txHashes | **0 synthetic txHash paths found** (`enterprise-protocol.routes.ts:1511,1533` are MLS-TreeKEM `epochKeyHash` ratchets, not txHashes) |
| Emergency Pause / Circuit Breaker | `scripts/admin-security.ts` (`circuitBreaker` + `MultiSigProposal`) & `genesis.json` Security Council | Code verified; multi-node live pause/unpause drill **BLOCKED** (no WAN L1 cluster) |
| Wallet KYC Gating | `scripts/routes/wallet.routes.ts:892-914` | Enforces `KYC_TIER_REQUIRED` & `KYC_TIER_LIMIT_EXCEEDED` in strict/prod mode |
| Persistence Hotspot Note | `scripts/routes/enterprise-protocol.routes.ts:1500,1514,1539` | Still calls synchronous `sovraDb.load()` / `sovraDb.save(true)` on MLS group epoch creation — migrate to SQLite/PG DAO in next sprint |
