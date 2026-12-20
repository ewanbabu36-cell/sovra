# RISK-001 — GENESIS REMEDIATION & AUTHORIZATION PACKAGE

**Date:** 2026-12-20  
**Status:** **BLOCKED — AWAITING EXPLICIT HUMAN AUTHORIZATION**  
*(Zero destructive changes, genesis edits, key rotations, or history rewrites were executed.)*

---

## 1. Consolidated Decision Options for Root `chain/genesis.json`

| Option | Action | Pros | Risks / Notes |
|---|---|---|---|
| **Option A (Recommended)** | Run offline 4-org FIPS 140-3 HSM genesis ceremony generating **4 new validator keys + 5 new Security Council keys**, producing **one canonical genesis** with bounded `max_gas: "50000000"`, `vesting_accounts`, `economic_params`, top-level `security_council` sunset (`sunset_height`/`sunset_timestamp`), AND clean `governance_params.security_council.members`. Place it at both canonical paths (or symlink/delete duplicate root `chain/genesis.json`). | Eliminates split-brain, single-validator centralization, unbounded `max_gas: "-1"`, missing vesting/sunset fields, and all 4 compromised Council keys simultaneously | Requires HSM procurement + 4 independent operator sign-offs |
| **Option B (Interim Staging Only)** | Replace `chain/genesis.json` with a reconciled copy of `chain/sovra-mainnet-node/genesis.json` enriched with explicit `economic_params`, `vesting_accounts`, and top-level `security_council` sunset fields (keeping `max_gas: "50000000"`, `4` clean validators, `5` clean Council keys). | Immediately eliminates the `4` blocking root-genesis denylist violations & `max_gas: "-1"` in repo | **Still NOT sufficient for public mainnet** until keys live inside FIPS 140-3 HSMs |

---

## 2. Explicit Human Approval Checklist

- [ ] **1. Canonical Genesis Remediation:** Choose Option A or interim Option B to resolve `chain/genesis.json` (4 burned Security Council pubkeys, `max_gas: "-1"`, single `power: 100` validator, missing `vesting_accounts`/`security_council` parity vs. `chain/sovra-mainnet-node/genesis.json`).
- [ ] **2. Keystore Disposal & Quarantine:** Authorize destroying the `6` compromised `mytestnet/**/keyring/*.keystore` files (`12` hits) and quarantining `sovra-mainnet-node/keyring/validator.keystore`, `rotated_keys/`, and `rotated_keystores/`.
- [ ] **3. Historical Exception Sign-Off:** Either archive/delete `chain/genesis-phase2-public.json` & `chain/mytestnet/node0..4/{config,genesis}.json` OR sign `approvedBy` (replacing `PENDING_OWNER_SIGN_OFF`) in `scripts/security/risk001-denylist-policy.json` with expiration `<= 2027-03-31`.
- [ ] **4. Upgrade CI Gate:** Switch `.github/workflows/ci.yml` from `--target chain/sovra-mainnet-node/genesis.json` to `--all --policy scripts/security/risk001-denylist-policy.json` once items 1–2 pass.
- [ ] **5. Git History & Remote Cleanup:** Authorize the `git-filter-repo` mirror rewrite, `refs/original/*` deletion, force-push, and GitHub Support GC purge (`RISK001_GIT_HISTORY_REMEDIATION.md`, `RISK001_REMOTE_CLEANUP_PLAN.md`).
- [ ] **6. External Host Sweep:** Confirm zero external/cloud validator hosts trust or load any of the 5 burned fingerprints (`2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79`, `d59f04a06ab02d38`).
- [ ] **7. Hardware HSM & Independent Audit:** Complete `l1-pkcs11-softhsm2` CI + real FIPS 140-3 HSM ceremony + independent post-remediation check **before** marking `RISK-001` `CLOSED`.

**Owner Signature:** `___________________________` | **Date / UTC:** `____________________`
