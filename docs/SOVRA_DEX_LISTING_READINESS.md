# SOVRA (`SOV`) — DEX & CEX Listing Readiness Spec

**Current Verdict:** `NO-GO` (Public Mainnet & External Trading Not Yet Live)

## Prerequisites Required Before Listing Any `SOV` Liquidity Pool
1. **Finalized Authoritative Mainnet L1:** `sovra-mainnet-2` live with >= 4 independent org validators, TMKMS + FIPS 140-3 HSM signing, zero compromised `RISK-001` keys, and `max_gas > 0` (`docs/RISK001_EXECUTION_SIGNOFF.md`).
2. **Signed Tokenomics Lock:** Founder sign-off on `docs/SOVRA_FINAL_TOKENOMICS_LOCK.md` (128-yr 4-year halving vs 20-yr cutoff).
3. **IBC / Bridge Contract Audits:** `wasmd v0.61.17` (`wasmvm/v3`) and `ibc-go/v10 v10.7.0` built, fuzzed (`>= 60s`), and audited by an independent smart-contract security firm (`BLOCKED` pending Linux CI + external auditor).
4. **Canonical Liquidity Pair Spec:**
   - Primary Cosmos DEX venue (e.g., Osmosis pool `SOV/USDC` or `SOV/OSMO` via IBC channel post-audit).
   - Wrapped EVM bridge (strictly via audited canonical bridge — **zero** centralized synthetic `'0x...'` mints).
5. **Market Surveillance & Circuit Breakers:** Max price deviation guard (`SOVRA_TRADING_MAX_PRICE_DEVIATION_BPS`), admin halt switch (`POST /api/admin/trading/circuit-breaker`), self-trade prevention, and Section 194S 1% TDS reporting.
6. **Legal Opinion & Regulatory Clearance:** Written legal opinion confirming non-security / VDA classification + FIU-IND registration for Indian VDA operations (`BLOCKED` — external counsel required).
