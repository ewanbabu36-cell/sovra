# RISK-001 — ROOT `chain/genesis.json` FORENSIC DISCREPANCY REPORT

**Date:** 2026-12-20  
**Files Modified?** **NO** (read-only code trace & structural comparison).  
**Confirmed Security Defect?** **YES — `FAIL` (Latent Governance Compromise + Unbounded Gas + Centralized Single Validator + Config/Genesis Split-Brain).**

---

## 1. Executive Verdict on `chain/genesis.json`

1. **Security Council Compromised Keys (`FAIL` — Latent Critical):** `chain/genesis.json` defines `governance_params.security_council.members[0..3]` using **4 of the 5 permanently burned `9bc310b` public keys** (`2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79`) — exceeding the configured `3-of-5` threshold (`required_approvals: 3`, `total_council_seats: 5`).
2. **Actual Consuming-Code Semantics (Crucial Nuance):**
   - `chain/node/types.go:190-200` (`GenesisState`) parses top-level **`security_council`** (`SecurityCouncilGenesis`, lines `137-144`), **NOT** `governance_params.security_council`!
   - `SecurityCouncilGenesis` only unmarshals `threshold`, `required_approvals`, `total_council_seats`, `timelock_delay_seconds`, `sunset_height`, and `sunset_timestamp` — **`members` / `pub_key` are NOT unmarshaled or cryptographically verified anywhere in `chain/node/`!**
   - `chain/node/app.go:180-190` stores `gen.SecurityCouncil` into `KeySecurityCouncil` (`[]byte{0x52}`).
   - `chain/node/economy.go:570-589` (`IsSecurityCouncilActive`) checks **only** `SunsetHeight` and `SunsetTimestamp` metadata.
   - **Impact:** Today, those 4 burned keys do **not** execute live on-chain multisig transactions in `SovraApp`, **but** any future governance implementation, off-chain multisig script, or operator genesis ceremony reading `chain/genesis.json` would immediately grant **`4-of-5` control** to an attacker reading commit `9bc310b`!
3. **`sovra-mainnet-seed` Inconsistency (`FAIL`):**
   - `chain/genesis.json` lists **1 validator**: `sovra-mainnet-seed` (`sovra188bf7314475bba74c0740246e3f23dce62c5086d`, **`voting_power: 100`** — single point of failure, zero BFT fault tolerance!).
   - `chain/sovra-mainnet-node/config.json` and `chain/sovra-mainnet-node/keyring/validator.keystore` hold **`sovra188bf7314475bba74c0740246e3f23dce62c5086d`** — matching **root `chain/genesis.json`**, **NOT** `chain/sovra-mainnet-node/genesis.json` (`sovra-mainnet-val-0..3`, `25` power each)!
4. **Network State / Signature Invalidation Impact:**
   - `chain/sovra-mainnet-node/data/sovradb/` contains only an essentially empty initial PebbleDB (`000002.log` = `11` bytes, last modified `2026-11-14`).
   - No live public mainnet exists (`0` running `sovrad` processes locally). Regenerating genesis **before** public launch breaks zero production state or user signatures. (External hosts remain **NOT VERIFIED**.)

---

## 2. Field-by-Field Discrepancy Matrix (`chain/genesis.json` vs. `chain/sovra-mainnet-node/genesis.json`)

| Field | `chain/genesis.json` (Root — Tracked) | `chain/sovra-mainnet-node/genesis.json` (Tracked) | Consumed by Go `chain/node`? | Risk / Verdict |
|---|---|---|---|---|
| `chain_id` | `"sovra-mainnet-1"` | `"sovra-mainnet-1"` | YES (`app.go:197`) | **PASS** (identical) |
| `genesis_time` | `1794641117` | `1794641117` | YES (`app.go:149,200`) | **PASS** (identical) |
| `consensus_params.block.max_gas` | **`"-1"` (UNBOUNDED!)** | `"50000000"` (bounded) | YES (consensus gas limits) | **FAIL** on root (DoS risk) |
| `validators` | `1` (`sovra-mainnet-seed`, `power: 100`) | `4` (`sovra-mainnet-val-0..3`, `power: 25` each) | YES (`app.go:201-202`) | **FAIL** on root (centralized) + **mismatch** with `config.json` |
| `seed_nodes` | `88bf7314...@seed1.sovra.network:26656` | `568f42ca...@val0...`, `b22dfbba...@val1...` | YES (`types.go:196`) | **FAIL** mismatch |
| `accounts` | `3` accounts | `7` accounts | YES (`app.go`) | **FAIL** divergence |
| `vesting_accounts` | `3` entries | **`0` (omitted)** | YES (`app.go:151-178`) | **FAIL** divergence (tokenomics mismatch) |
| `economic_params` | Present | **Omitted** (uses `DefaultEconomicParams()`) | YES (`app.go:144-148`) | **PARTIAL** implicit fallback |
| Top-level `security_council` | Present (`sunset_height: 31536000`, `sunset_timestamp: 1826177117`) | **Omitted** (`IsSecurityCouncilActive()` → `false`) | YES (`app.go:180`, `economy.go:570`) | **FAIL** schema inconsistency |
| `governance_params.security_council.threshold` | `"3-of-5"` (`required_approvals: 3`, `total_council_seats: 5`, `members.length: 5`) | `"3-of-5"` (`required_approvals: 3`, `total_council_seats: 5`, `members.length: 5`) | **NO** (unparsed metadata) | **PASS** internal arithmetic |
| `governance_params.security_council.members[0..3].pub_key` | **4 COMPROMISED `9bc310b` keys** (`Seat 1..4`) | `5` distinct clean keys (`0` compromised) | **NO** (unparsed today) | **FAIL (CRITICAL latent defect)** on root |
| `governance_params.security_council.members[4].pub_key` | `7f9c2d45...` (not in `9bc310b` 5-key leak) | `0d070eca...` (clean) | **NO** | **PASS** (rotate all 5 at ceremony anyway) |
| `chain/sovra-mainnet-node/config.json` `node_address` | Matches `sovra-mainnet-seed` (`sovra188bf...`) | **MISMATCHES** `val-0..3` | YES (`sovrad` node identity) | **FAIL** config mismatch |

*(Note: `chain/sovra-mainnet-node/genesis.json` had pre-existing uncommitted working-tree modifications prior to Phase 8; untouched during this task.)*
