# Sovra Phase 10.6 — Financial Transaction & Economic Security Certification

**Audit Date:** 2026-12-15  
**Scope:** Native SOV Ledger, Atomic Transfers, Idempotency State Machine, Spot Orderbook (`BTC-style CLOB` / INR-SOV Sandbox), Faucet & Vesting Locks, SQLite WAL Accounting, Live Trading Access Controls  
**Evidence Source:** [PHASE10_DOUBLE_SPEND_TEST_RESULTS.json](file:///d:/Sovra/docs/PHASE10_DOUBLE_SPEND_TEST_RESULTS.json) executed via [verify-financial-integrity.ts](file:///d:/Sovra/scripts/infra/verify-financial-integrity.ts) + [sovra-coin-phase1..4-gate](file:///d:/Sovra/tests/security/sovra-coin-phase1-gate.test.ts)  

---

## 1. Executive Classification

| Control Area | Classification | Verified Scope | Production / Mainnet Gate Status |
| :--- | :--- | :--- | :--- |
| Concurrent Double-Spend & Escrow Conservation (`FIN-01`) | **PASS** | 15-way concurrent `25 SOV` race on `50 SOV` balance inside `dev-server.ts` + SQLite `BEGIN IMMEDIATE` | Verified on SQLite WAL; Postgres `SERIALIZABLE` verified in Phase 10.2 |
| Strict L1 Rollback (`x-require-l1-settlement: true`) | **PASS** | Offline L1 RPC triggers `503`, marks intent `FAILED`, refunds full `25.0 SOV` atomically | Verified (`failedIntentsInLedger = 0`) |
| Idempotency Replay & Conflict (`FIN-02`) | **PASS** | Identical retry returns `isReplay: true` (`200`); altered payload returns `409 Conflict` | Canonical SHA-256 payload hashing verified |
| Input & Self-Transfer Validation (`FIN-03`) | **PASS** | Negative (`-5`), zero (`0`), self-transfer (`recipientDid === senderDid`), overdraft (`999`) all reject (`400`) with `0` balance delta | Verified |
| Spot Orderbook Matching & Lock Conservation (`FIN-04`) | **PASS** | Limit sell (`10 SOV`), partial match (`4 SOV`), remainder cancel -> `lockedUsov = 0`, `lockedFiatScaled = 0`, `conservedTotalUsov = 20000000`, `409` on nonce mismatch | Verified in Sandbox mode (`isDemo: true`) |
| Live Real-Money Trading / Payout Gate (`FIN-05`) | **PASS (Fail-Closed)** | Unauth transfer (`401`), IDOR transfer/balance (`403`), unauth `/staking/mature` (`401`), `isDemo: false` blocked (`403 ERR_FIAT_GATEWAY_DISABLED`) | **EXTERNAL BLOCKERS:** FIU-IND/VASP registration, live KYC provider keys, real RazorpayX/Stripe live webhooks |

---

## 2. Transaction State Machine & Atomic Safeguards

```
[Client Request + idempotencyKey]
   │
   ▼
createSettlementIntent (BEGIN IMMEDIATE / PG SERIALIZABLE)
   ├─ Conflicting SHA-256 payload ──► HTTP 409 (Zero debit)
   ├─ Identical replay             ──► Cached payload replay (Zero re-debit)
   ├─ Balance < debit or self-tx   ──► HTTP 400 (Rollback)
   └─ Debit sender -> State: RESERVED -> SUBMITTED
         │
         ├─ L1 CometBFT Committed           ──► commitSettlementIntent -> State: COMMITTED (Recipient credited)
         ├─ L1 Offline + x-require-l1=true  ──► failAndRefundSettlementIntent -> State: FAILED (HTTP 503, Sender refunded)
         └─ L1 Offline (non-strict mode)    ──► markSettlementReconciliationRequired -> State: RECONCILIATION_REQUIRED
                                                (Sender debited into escrow; Recipient NOT credited until L1SettlementRelayer settles)
```

- **Key Integrity Finding Validated (`FIN-01`, `FIN-06`):** Under default non-strict mode when `PRIMARY_RPC` (`127.0.0.1:26657`) is offline, transferred funds (`60 SOV` across `FIN-01` and `FIN-02`) stay isolated in `financial_settlement_intents` (`RECONCILIATION_REQUIRED`) rather than inflating recipient balances prematurely or being lost.

---

## 3. Release Blockers Requiring External Credentials / Actions

1. **Real-Money Fiat & VASP Controls:** Live trading (`isDemo: false`) and fiat payouts fail closed (`ERR_FIAT_GATEWAY_DISABLED` / `ERR_KYC_REQUIRED`) until live KYC provider secrets (`SUMSUB_*` / `ONFIDO_*`), RazorpayX/Stripe production webhooks, and Tax/VASP compliance sign-offs are provisioned outside this repository.
2. **Mainnet L1 Settlement Bridge:** Offline relayer reconciliation (`L1SettlementRelayer`) was exercised in unit gates and offline fail-closed harness, while multi-node `sovrad` L1 architecture defects (`P10-DEF-010`, `P10-DEF-011`) remain `P0/P1` mainnet release blockers before binding live real-value transfers.
