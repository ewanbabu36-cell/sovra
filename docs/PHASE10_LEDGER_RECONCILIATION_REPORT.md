# Sovra Phase 10.6 — Double-Entry Ledger Reconciliation Report

**Audit Date:** 2026-12-15  
**Target Storage Inspected Directly:** Isolated ephemeral `sovra-social.sqlite` post-suite (`node:sqlite` `DatabaseSync` read-only audit)  
**Machine Evidence:** [PHASE10_DOUBLE_SPEND_TEST_RESULTS.json](file:///d:/Sovra/docs/PHASE10_DOUBLE_SPEND_TEST_RESULTS.json)

---

## 1. Native SOV Supply & Balance Equation (`FIN-06`)

All balance-bearing accounts created during the adversarial harness were funded exclusively via `/api/wallet/faucet/claim` (`token_transfers` where `tx_type = 'FAUCET_CLAIM'`), providing an exact auditable inflow baseline:

| Ledger Metric | Verified SQLite Query Value |
| :--- | :--- |
| `totalFaucetMintSov` (`SUM(token_transfers.amount_sov WHERE tx_type='FAUCET_CLAIM')`) | `200.0` SOV |
| `totalSqlUserBalancesSov` (`SUM(users.balance_sov)`) | `140.0` SOV |
| `totalPendingEscrowSov` (`SUM(financial_settlement_intents.amount_sov WHERE state IN ('RESERVED','SUBMITTED','RECONCILIATION_REQUIRED'))`) | `60.0` SOV |
| `totalAccountedSov` (`balances + pending escrow`) | `200.0` SOV |
| **`conservationDeltaSov` (`\|totalAccountedSov - totalFaucetMintSov\|`)** | **`0`** |
| `negativeBalanceUsers` (`COUNT(*) WHERE balance_sov < 0`) | **`0`** |
| `failedIntentsInLedger` (`FAILED` intents appearing in settled `token_transfers`) | **`0`** |

---

## 2. Spot Orderbook BigInt Micro-SOV (`uSOV`) & Scaled INR Reconciliation (`FIN-04`)

| Account | Initial SOV / Deposit | Post-Match + Post-Cancel `uSOV` | Post-Match `lockedUsov` | Post-Match `lockedFiatScaled` | `isInvariantValid` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Seller (`tr_seller`) | `20.0 SOV` (`20,000,000 uSOV`) | `16,000,000 uSOV` (`16.0 SOV`) | `0` | `0` | `true` |
| Buyer (`tr_buyer`) | `0 SOV` + sandbox INR | `4,000,000 uSOV` (`4.0 SOV`) | `0` | `0` | `true` |
| **Sum Conserved** | **`20,000,000 uSOV`** | **`20,000,000 uSOV`** | **`0`** | **`0`** | **Exact Conservation** |

- Executed orders in `trading_orders`: `1` `filled` (partial-match buy order), `1` `cancelled` (remainder sell order cleanly unlocked `6.0 SOV`), `executedSpotTrades = 1`.
- Remaining gap recorded: Postgres multi-replica reconciliation parity against `financial_ledger` / `trading_orders` tables was exercised structurally (`P0` transactional DAOs via `verify-live-pg-redis-tls.ts`), whereas high-volume multi-replica concurrent settlement load on external K8s pods remains **NOT RUN** pending cluster deployment.
