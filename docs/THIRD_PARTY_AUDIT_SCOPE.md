# Sovra — Third-Party Independent Security Audit Scope

**Status:** `PENDING ENGAGEMENT` (`BLK-009`)  
**Target Codebase Freeze:** Branch `phase8/security-certification` (commit baseline + Phase 1–5 remediations)

## 1. In-Scope Components
1. **Cosmos SDK L1 (`experimental/sovra-cosmos/`):**
   - `x/sovraissuance/` — 100M hard cap, 30M genesis cap, 32-era 4-yr halving bit-shift, `ProcessFeeBurn`, `ProcessBurnSink` (handle 80%, storage rent 50%, boost 80%), vesting spend-locks, conservation invariants.
   - `x/sovragov/` — Ed25519 3-of-5 Security Council threshold, timelock, sunset, replay nonces, burned-key denylist, deterministic sorted `EngineSnapshot` persistence.
   - `app/` — `InitChainer` pre-bonded validators (`totalBonded > 0`), `max_gas > 0`, `x/staking`/`x/slashing`/`x/distribution`/`x/evidence`, `v1-to-v2` upgrade handler, BIP-0173 Bech32 parity.
   - `cmd/sovra-cosmosd/` — key-free backup/verify, `init-testnet`, loopback RPC hardening.
2. **Off-Chain Financial, Trading & Identity Backend (`scripts/`):**
   - `scripts/core/monetary-policy.ts` & `scripts/core/ledger-math.ts` — exact `BigInt` `uSOV` / scaled-INR accounting, BIP-0173 Bech32 vs BIP-350 Bech32m disambiguation.
   - `scripts/database-migrations.ts` (Migration 11) & `scripts/database-sqlite.ts` — 24h PoU accumulator (anti-replay, anti-burst, clock-regression, prod attestation), capped `community_faucet` / `community_referral` reserve pools.
   - `scripts/l1-relayer.ts` — multi-RPC failover, chain-ID mismatch exclusion, split-brain fail-closed check, `RESERVED -> SUBMITTED -> COMMITTED/RECONCILIATION_REQUIRED` state machine.
   - `scripts/routes/wallet.routes.ts`, `referral.routes.ts`, `trading.routes.ts` — PoU-gated faucet, reserve-backed referral, `503` fail-closed fiat gateway, UUID `idempotencyKey`, price-deviation circuit breaker, RBAC Section 194S TDS export.
   - `scripts/security/check-compromised-validator-keys.ts` & `risk001-denylist-policy.json`.
3. **Mobile & Hardware Key Custody (`apps/sovra-mobile/`):**
   - Android `SovraHardwareKeystore.kt`, `SovraPlayIntegrityModule.kt`, `SovraBleModule.kt`.
4. **Deployment Infrastructure (`deploy/testnet-multiorg/`, `.github/workflows/sovra-cosmos-ci.yml`):**
   - TMKMS + PKCS#11 HSM architecture, mTLS privval channel, container read-only sandboxing, alert rules.

## 2. Explicit Out-of-Scope / Legacy
- `chain/` (read-only legacy custom consensus; superseded by `experimental/sovra-cosmos/`).
- Historical compromised test keys in commit `9bc310b` (never re-used; awaiting operator `git-filter-repo` sign-off).

## 3. Required Deliverables from Auditor
- Executive summary & severity-ranked findings (`Critical/High/Medium/Low/Informational`).
- Formal verification report of `100M SOV` conservation & vesting lock bypass tests.
- Re-test attestation closing every `Critical` and `High` finding before Mainnet Go/No-Go.
