# RISK-001 — 53-Exemption Approval & Hardening Matrix

**Date:** 2026-12-20  
**Policy File:** `scripts/security/risk001-denylist-policy.json` (`version: 2`)  
**Scanner:** `scripts/security/check-compromised-validator-keys.ts`  
**Owner Approval Fabricated?** **NO** — all 11 entries (`53` references) remain `"approvedBy": "PENDING_OWNER_SIGN_OFF"` and `"owner": "PENDING_OWNER_ASSIGNMENT"`, and **the hardened scanner now FAILS CLOSED (`exit 2`, `UNSIGNED_EXCEPTION` + `MISSING_OWNER`) on them!**

---

## 1. Policy Hardening Changes Applied (Zero Approval Forged)

Before hardening, `validateDenylistPolicy` accepted `"approvedBy": "PENDING_OWNER_SIGN_OFF"`, ignored `expiresOn`, did not require `owner`, did not bind exemptions to exact `allowedFingerprints`, did not require `activeDeploymentExclusion` evidence, and did not protect `infra/`.

Hardened enforcement in `scripts/security/check-compromised-validator-keys.ts`:
- `PLACEHOLDER_APPROVAL_RE` rejects `PENDING*`, `UNAPPROVED*`, `UNSIGNED*`, `NONE*`, `TBD*`, `TODO*`, `N/A*`, `UNKNOWN*`, `UNASSIGNED*`, `PLACEHOLDER*` (including underscore-delimited values like `PENDING_OWNER_SIGN_OFF`!).
- Every exception now **requires**: exact `path`, non-empty `allowedFingerprints` (validated against `COMPROMISED_VALIDATOR_DENYLIST`), non-placeholder `justification`, non-placeholder `owner`, non-placeholder `approvedBy`, valid ISO `expiresOn >= asOfDate`, non-placeholder `activeDeploymentExclusion`, `ciBehaviorAfterExpiry: "FAIL_CLOSED"`, and `allowOnlyPublicMetadata: true`.
- `IMMUTABLE_PRODUCTION_PATHS` protects `chain/genesis.json`, `chain/sovra-mainnet-node/genesis.json`, `chain/sovra-mainnet-node/config.json`, `chain/sovra-mainnet-node/keyring/`, `deploy/`, `docker/`, and **`infra/`**.
- `.keystore` paths and `plaintext_private_key` patterns (JSON, unquoted YAML/TOML hex, PEM) are **never** exemptible.
- `applyPolicyToHits` independently re-checks signature, owner, expiry, exact fingerprint match, exclusion evidence, and `ciBehaviorAfterExpiry === 'FAIL_CLOSED'`.

---

## 2. File-Level Summary of the 11 Policy Entries (53 References Total)

| # | Exact Path | Ref Count | Exact Public Identity Fingerprints (`SHA-256[:8]`) | Business Justification | Owner | Approval Status | Expiry | Active-Deployment Exclusion Evidence | CI Behavior After Expiry | Genuinely Justified? |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `chain/genesis-phase2-public.json` | `8` (`4` addr + `4` pub) | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | Archived Phase 2 testnet genesis (`sovra-testnet-0`; accounts=`31T` uSOV fails `GenesisCap=30T`) | `PENDING_OWNER_ASSIGNMENT` | `PENDING_OWNER_SIGN_OFF` (**FAIL**) | `2027-03-31` | Not mounted by `docker/`, `deploy/`, `infra/`. **Caveat:** still referenced by `chain/scripts/join-testnet-validator.{sh,ps1}` & `orchestrate-phase2-seeds.ps1`! | `FAIL_CLOSED` (`exit 2` / `exit 1`) | **NO (retire scripts & archive/delete instead)** |
| 2 | `chain/mytestnet/node0/config.json` | `1` (addr) | `2a806ca82d506a02` | Archived local loopback config (`127.0.0.1:26656`, `sovra-testnet-0`) | `PENDING_OWNER_ASSIGNMENT` | `PENDING_OWNER_SIGN_OFF` (**FAIL**) | `2027-03-31` | Loopback only; not in `docker/`, `deploy/`, `infra/`. **Caveat:** default dev home for `scripts/chain-supervisor.ts:86` & `start-remote-signer-node.ps1:33`! | `FAIL_CLOSED` | **CONDITIONAL (only until dev scripts move to dynamic tempdir)** |
| 3 | `chain/mytestnet/node0/genesis.json` | `8` (`4` addr + `4` pub) | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | Archived local loopback testnet genesis (`sovra-testnet-0`) | `PENDING_OWNER_ASSIGNMENT` | `PENDING_OWNER_SIGN_OFF` (**FAIL**) | `2027-03-31` | Not in `docker/`, `deploy/`, `infra/`; read by `chain-supervisor.ts` & Phase 13/15 audit scripts | `FAIL_CLOSED` | **CONDITIONAL (short-term only while retiring `chain-supervisor.ts` default)** |
| 4 | `chain/mytestnet/node1/config.json` | `1` (addr) | `664a83c922035ce2` | Archived local loopback config (`127.0.0.1:26666`, `sovra-testnet-0`) | `PENDING_OWNER_ASSIGNMENT` | `PENDING_OWNER_SIGN_OFF` (**FAIL**) | `2027-03-31` | Loopback only; not in `docker/`, `deploy/`, `infra/` | `FAIL_CLOSED` | **NO (delete/archive post-test migration)** |
| 5 | `chain/mytestnet/node1/genesis.json` | `8` | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | Same (`node1`) | `PENDING_OWNER_ASSIGNMENT` | `PENDING_OWNER_SIGN_OFF` (**FAIL**) | `2027-03-31` | Same | `FAIL_CLOSED` | **NO** |
| 6 | `chain/mytestnet/node2/config.json` | `1` (addr) | `cb55be9a3d2afab1` | Archived local loopback config (`127.0.0.1:26676`, `sovra-testnet-0`) | `PENDING_OWNER_ASSIGNMENT` | `PENDING_OWNER_SIGN_OFF` (**FAIL**) | `2027-03-31` | Loopback only; not in `docker/`, `deploy/`, `infra/` | `FAIL_CLOSED` | **NO** |
| 7 | `chain/mytestnet/node2/genesis.json` | `8` | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | Same (`node2`) | `PENDING_OWNER_ASSIGNMENT` | `PENDING_OWNER_SIGN_OFF` (**FAIL**) | `2027-03-31` | Same | `FAIL_CLOSED` | **NO** |
| 8 | `chain/mytestnet/node3/config.json` | `1` (addr) | `d96f6140a4c4ae79` | Archived local loopback config (`127.0.0.1:26686`, `sovra-testnet-0`) | `PENDING_OWNER_ASSIGNMENT` | `PENDING_OWNER_SIGN_OFF` (**FAIL**) | `2027-03-31` | Loopback only; not in `docker/`, `deploy/`, `infra/` | `FAIL_CLOSED` | **NO** |
| 9 | `chain/mytestnet/node3/genesis.json` | `8` | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | Same (`node3`) | `PENDING_OWNER_ASSIGNMENT` | `PENDING_OWNER_SIGN_OFF` (**FAIL**) | `2027-03-31` | Same | `FAIL_CLOSED` | **NO** |
| 10 | `chain/mytestnet/node4/config.json` | `1` (addr) | `d59f04a06ab02d38` | Archived local loopback participant config (`127.0.0.1:26696`, `sovra-testnet-0`) | `PENDING_OWNER_ASSIGNMENT` | `PENDING_OWNER_SIGN_OFF` (**FAIL**) | `2027-03-31` | Loopback only; not in `docker/`, `deploy/`, `infra/`. **Caveat:** default target of `scripts/join-testnet.ps1`! | `FAIL_CLOSED` | **NO (retire script default & remove)** |
| 11 | `chain/mytestnet/node4/genesis.json` | `8` | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | Same (`node4`) | `PENDING_OWNER_ASSIGNMENT` | `PENDING_OWNER_SIGN_OFF` (**FAIL**) | `2027-03-31` | Same | `FAIL_CLOSED` | **NO** |

**Total:** `8 + 1 + 8 + 1 + 8 + 1 + 8 + 1 + 8 + 1 + 8 = 53` public metadata references.  
**Non-exemptible (always blocking):** `chain/genesis.json` (`4` hits) + `6` `.keystore` files (`12` hits) = `16` hits (`53 + 16 = 69`).

---

## 3. Complete 53-Row Reference Mapping

| # | Path | Match Type | Fingerprint (`SHA-256[:8]`) | Burned Source | Owner / Approval | Expiry / Post-Expiry |
|---|---|---|---|---|---|---|
| 1–4 | `chain/genesis-phase2-public.json` | `address` (×4) | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | `node0..3` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 5–8 | `chain/genesis-phase2-public.json` | `pubkey_fingerprint` (×4) | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | `node0..3` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 9 | `chain/mytestnet/node0/config.json` | `address` | `2a806ca82d506a02` | `node0` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 10–13 | `chain/mytestnet/node0/genesis.json` | `address` (×4) | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | `node0..3` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 14–17 | `chain/mytestnet/node0/genesis.json` | `pubkey_fingerprint` (×4) | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | `node0..3` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 18 | `chain/mytestnet/node1/config.json` | `address` | `664a83c922035ce2` | `node1` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 19–26 | `chain/mytestnet/node1/genesis.json` | `address` (×4) + `pubkey_fingerprint` (×4) | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | `node0..3` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 27 | `chain/mytestnet/node2/config.json` | `address` | `cb55be9a3d2afab1` | `node2` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 28–35 | `chain/mytestnet/node2/genesis.json` | `address` (×4) + `pubkey_fingerprint` (×4) | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | `node0..3` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 36 | `chain/mytestnet/node3/config.json` | `address` | `d96f6140a4c4ae79` | `node3` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 37–44 | `chain/mytestnet/node3/genesis.json` | `address` (×4) + `pubkey_fingerprint` (×4) | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | `node0..3` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 45 | `chain/mytestnet/node4/config.json` | `address` | `d59f04a06ab02d38` | `node4` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |
| 46–53 | `chain/mytestnet/node4/genesis.json` | `address` (×4) + `pubkey_fingerprint` (×4) | `2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79` | `node0..3` | `PENDING` (FAIL) | `2027-03-31` / `FAIL_CLOSED` |

*(Per-line JSON field mapping for all 53 rows matches rows #1–8, #13–21, #24–32, #35–43, #46–54, #57–65 in `RISK001_69_REFERENCE_FORENSIC_MATRIX.md`.)*

---

## 4. Additional Unexempted Code Hits Discovered Outside `--all`

When running `--include-code` (scanning `packages/`):
- `packages/identity/src/governance/multi-party-approval.ts:59,65,71,77` (`4` burned `pubkey_fingerprint` hits — **NOT** exempted, must be replaced!).
- Also compiled into:
  - `apps/sovra-mobile/android/app/src/main/assets/bundle.js` (`4` burned pubkey prefixes)
  - `chain/cmd/sovrad/static/sovra.bundle.js` (`4` burned pubkey prefixes)
- `scripts/chain-supervisor.ts:132-135` (`4` burned validator addresses in fallback simulator).
- `scripts/database-engine.ts:9188,9217,15222,15242` (burned `node0` address in seed/fixture entries).

**Bottom Line:** Only `chain/mytestnet/node0/{config,genesis}.json` (`9` refs) have even a **short-term conditional** rationale until `scripts/chain-supervisor.ts` stops defaulting to them; the other `44` refs should be retired/deleted rather than exempted permanently, and **zero** exemptions are currently approved.
