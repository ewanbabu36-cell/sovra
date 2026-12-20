# PHASE 8 — RISK-001: HISTORICAL VALIDATOR KEY EXPOSURE & REMEDIATION

**Date:** 2026-12-20  
**Severity:** **HIGH** (Public Repo & Mainnet Launch Blocker)  
**Irreversible Operations Performed:** **NONE** (`git filter-repo` NOT executed, active validator keys NOT rotated, genesis NOT altered, no remote force-push executed).  
**Safe Tooling Bug Fix Applied:** Fixed `chain/scripts/scrub-compromised-keys-history.ps1:15` (`validator-4.key.json` → `validator.key.json`).

---

## 1. Historical Secret Exposure Inventory (Zero Secret Values Printed)

Dry-run of `chain/scripts/scrub-compromised-keys-history.ps1` and `gitleaks` Git-history scan (`635` commits, `89.59 MB` scanned) confirmed **5 plaintext Ed25519 validator key JSON files** remain reachable in Git history across **3 commits** (`9bc310b`, `50b9c46`, `c40011b`), NOT just `9bc310b`:

| Historical File Path | Commits Containing File | JSON Fields Present | Private Key Present? | Address | Pubkey Prefix | Matches `sovra-mainnet-1` `genesis.json`? |
|---|---|---|---|---|---|---|
| `chain/mytestnet/node0/validator-0.key.json` | `9bc310b`, `50b9c46`, `c40011b` | `[name, address, pub_key, priv_key]` | Yes (`hasPriv=True`) | `sovra12a806ca82d506a025d580d40600abc77a69e10e7` | `50dec499bc12...` | **NO** |
| `chain/mytestnet/node1/validator-1.key.json` | `9bc310b`, `50b9c46`, `c40011b` | `[name, address, pub_key, priv_key]` | Yes (`hasPriv=True`) | `sovra1664a83c922035ce28bb723e4e92aed1e60e26ea1` | `a81cd7b53eb1...` | **NO** |
| `chain/mytestnet/node2/validator-2.key.json` | `9bc310b`, `50b9c46`, `c40011b` | `[name, address, pub_key, priv_key]` | Yes (`hasPriv=True`) | `sovra1cb55be9a3d2afab1c9bcbffb88367bec797d11cb` | `d6cbcf5c5acf...` | **NO** |
| `chain/mytestnet/node3/validator-3.key.json` | `9bc310b`, `50b9c46`, `c40011b` | `[name, address, pub_key, priv_key]` | Yes (`hasPriv=True`) | `sovra1d96f6140a4c4ae797d9e3a5badf467eb756d3d20` | `b5fc366f668f...` | **NO** |
| `chain/mytestnet/node4/validator.key.json` | `9bc310b`, `50b9c46`, `c40011b` | `[name, address, pub_key, priv_key]` | Yes (`hasPriv=True`) | `sovra1d59f04a06ab02d384cd7f52e16fa76024dbd4372` | `66ad84c25014...` | **NO** |

### Classification
- **Type:** Historical **local/testnet** plaintext Ed25519 validator keys (`chain/mytestnet/...`).
- **Active in `HEAD`?** **NO** — `git ls-files` confirms zero tracked `*.key.json` files remain in `HEAD`. Working tree holds encrypted `.keystore` files under `chain/mytestnet/node0..4/keyring/`, `signer0/keyring/`, `chain/rotated_keys/`, `chain/rotated_keystores/`, and `chain/sovra-mainnet-node/keyring/validator.keystore`.
- **Active in Mainnet Genesis (`chain/sovra-mainnet-node/genesis.json`)?** **NO** — `genesis.json` defines 4 validators (`sovra-mainnet-val-0..3`, `voting_power: 25` each = `100` total, `chain_id: "sovra-mainnet-1"`, `max_gas: "50000000"`, `3-of-5` security council), and **0 of the 4** match any leaked `9bc310b` public key.
- **Additional Note from `gitleaks`:** `scripts/dev-server.ts:46022` in `9bc310b` was a `var didKey = '[REDACTED_STR]';` match (`generic-api-key`).

### Exposure Scope (`git branch -a --contains 9bc310b` & `git tag --contains 9bc310b`)
- **Local Branches (13):** `main`, `phase1-baseline-branch`, `phase8/security-certification`, `remediation/critical-security-hardening`, `remediation/p0-p1-stability-hardening`, `remediation/p0-phase2-security-hardening`, `remediation/p0-phase3-final-hardening`, `remediation/p0-phase3.1-hmac-and-regression`, `remediation/p0-phase3.3-defect-remediation`, `remediation/p0-phase3.5-security-remediation`, `remediation/p0-phase3.6-csp-and-eviction-remediation`, `remediation/p0-phase3.8-admin-csp-remediation`, `remediation/p0-phase4.0-database-modernization` (plus check `test-scrub-verification` lineage — listed in output).
- **Remote Branches (`remotes/origin/*`, 9 + HEAD):** `origin/main` and all 8 `origin/remediation/*` branches.
- **Tags (7):** `audit-pqc-zk-baseline`, `backup/dc0ab30-pre-phase2`, `baseline-god-level-audit`, `phase1-baseline-start`, `phase1-remediation-complete`, `pre-remediation-phase2`, `pre-remediation-phase3`.
- **Assumption of Compromise:** Treat all 5 keys (`sovra12a80...`, `sovra1664...`, `sovra1cb55...`, `sovra1d96f...`, `sovra1d59f...`) as **permanently compromised** and **never usable** on any shared testnet or mainnet.

---

## 2. Script Defect Fixed in Phase 8
`chain/scripts/scrub-compromised-keys-history.ps1:15` previously listed `'chain/mytestnet/node4/validator-4.key.json'`, which **did not exist**, causing dry-run/scrub to miss `chain/mytestnet/node4/validator.key.json`. Fixed to `'chain/mytestnet/node4/validator.key.json'`. Re-verified with dry-run (exit code `2`, listing all 5 files across `9bc310b`, `50b9c46`, `c40011b`).

---

## 3. Authorized Remediation Plans (Pending Explicit Human Sign-Off)

### A. Git History Remediation Plan (Requires Maintenance Window & Force-Push Approval)
1. Freeze merges on `origin/main` and archive a read-only offline bundle (`git bundle create sovra-pre-scrub.bundle --all`) stored encrypted in air-gapped vault.
2. Fresh bare mirror clone: `git clone --mirror <repo-url> sovra-scrub.git && cd sovra-scrub.git`.
3. Install `git-filter-repo` (`pip install git-filter-repo`).
4. Execute exact verified path removal (all 5 corrected paths):
   ```powershell
   git filter-repo --invert-paths `
     --path chain/mytestnet/node0/validator-0.key.json `
     --path chain/mytestnet/node1/validator-1.key.json `
     --path chain/mytestnet/node2/validator-2.key.json `
     --path chain/mytestnet/node3/validator-3.key.json `
     --path chain/mytestnet/node4/validator.key.json `
     --force
   ```
5. Verify locally:
   - `gitleaks detect --source . --redact --config .gitleaks.toml` shows `0` hits for `validator*.key.json`.
   - `chain/scripts/scrub-compromised-keys-history.ps1` exits `0`.
6. Force-push rewritten branches & tags (`git push --force --all && git push --force --tags`), request GitHub Support / remote GC purge of dangling PR commits, and instruct every developer/CI cache to re-clone fresh.

### B. Validator Key Rotation Strategy
1. Confirm zero running nodes use any of the 5 compromised addresses or pubkey prefixes.
2. Rotate every testnet/staging validator key via `chain/cmd/rotate-keys` or fresh HSM/TMKMS keygen; discard all local plaintext JSON artifacts securely.
3. Enforce `SOVRA_PRIVVAL_TLS_REQUIRED=true` and `TMKMS_ADDRESS` / PKCS#11 HSM slot binding (`SOVRA_ENV=production` already fails closed without `LibraryPath` or `TMKMS_ADDRESS` in `chain/privval/hsm.go:231-233`).

### C. Offline HSM Genesis Ceremony Procedure
1. Minimum **4 independent validator organizations** (`voting_power: 25` each or stake-weighted, zero single entity `>= 33%`).
2. Each operator generates an Ed25519 keypair **inside FIPS 140-3 Level 3 HSM / YubiHSM2 / AWS CloudHSM** (`CKA_EXTRACTABLE=false`), exports ONLY public key + operator attestation signature + TLS mTLS leaf certificate.
3. Independent coordinator collects pubkeys, builds `genesis.json` with deterministic `genesis_time`, explicit `max_gas` (`50000000`), `3-of-5` Security Council multisig pubkeys, verifies SHA-256 of `genesis.json` across all operators out-of-band.
4. Confirm none of the 5 compromised pubkey prefixes appear in `genesis.json` via automated CI preflight gate.
5. Sign genesis manifest with offline operator keys; initialize persistent `last_signed_state.json` high-water marks prior to first start.

### D. Post-Rotation Verification Checklist
- `git log --all --stat -- "chain/mytestnet/node*/*.key.json"` returns empty.
- `gitleaks detect` across rewritten history returns `0` validator key findings.
- Live cluster `/status` returns new HSM-backed validator addresses matching signed genesis SHA-256.
- Negative test: attempt signing double-vote against HSM/TMKMS signer → verify persistent high-water veto blocks second signature.
