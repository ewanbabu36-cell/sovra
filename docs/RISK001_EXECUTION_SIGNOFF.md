# RISK-001 — Operator Execution Sign-Off Sheet (PREPARED — NOT EXECUTED)

**Date:** 2026-12-23  
**Status:** **BLOCKED — Awaiting Explicit Human Authorization**  
**Scope:** Historical Git secret purge (`9bc310b`, `50b9c46`, `c40011b`) & single authoritative Genesis reconciliation  
**Safety Guarantee:** ZERO destructive Git commands, force-pushes, keystore deletions, or production genesis modifications were executed.

---

## 1. Exposed Historical Paths (Verified Read-Only)

All 5 paths below remain tracked in historical commits (`373` `gitleaks` hits across `636` commits) and MUST be scrubbed only after offline encrypted backup and coordinated write-freeze:

1. `chain/mytestnet/node0/validator-0.key.json` (`sovra12a806ca82d506a025d580d40600abc77a69e10e7`, `fp16=2a806ca82d506a02`)
2. `chain/mytestnet/node1/validator-1.key.json` (`sovra1664a83c922035ce28bb723e4e92aed1e60e26ea1`, `fp16=664a83c922035ce2`)
3. `chain/mytestnet/node2/validator-2.key.json` (`sovra1cb55be9a3d2afab1c9bcbffb88367bec797d11cb`, `fp16=cb55be9a3d2afab1`)
4. `chain/mytestnet/node3/validator-3.key.json` (`sovra1d96f6140a4c4ae797d9e3a5badf467eb756d3d20`, `fp16=d96f6140a4c4ae79`)
5. `chain/mytestnet/node4/validator.key.json` (`sovra1d59f04a06ab02d384cd7f52e16fa76024dbd4372`, `fp16=d59f04a06ab02d38`)

---

## 2. Exact Dry-Run, Encrypted Offline Backup, Scrub & Verification Commands

### Step A — Dry-Run Only (Safe, Zero Mutation)
```powershell
pwsh -File D:\Sovra\chain\scripts\scrub-compromised-keys-history.ps1
# Expected exit code: 2 (lists all 5 historical paths without modifying history)
```

### Step B — Encrypted Offline Backup (Run Before Maintenance Window)
```powershell
git -C D:\Sovra bundle create C:\SecureVault\sovra-pre-purge.bundle --all
# Encrypt offline with strong passphrase (AES-256-GCM / age / gpg):
gpg --symmetric --cipher-algo AES256 --output C:\SecureVault\sovra-pre-purge.bundle.gpg C:\SecureVault\sovra-pre-purge.bundle
Get-FileHash C:\SecureVault\sovra-pre-purge.bundle.gpg -Algorithm SHA256
# Store SHA-256 receipt separately and verify restore on an isolated offline clone before deleting plaintext bundle.
```

### Step C — Coordinated History Rewrite (REQUIRES WRITTEN APPROVAL)
```powershell
# Freeze all PRs/pushes on GitHub, rotate any exposed CI/API tokens first, then run on a FRESH mirror clone:
git clone --mirror https://github.com/ewanbabu36-cell/sovra.git sovra-scrub.git
cd sovra-scrub.git
git filter-repo --invert-paths `
  --path chain/mytestnet/node0/validator-0.key.json `
  --path chain/mytestnet/node1/validator-1.key.json `
  --path chain/mytestnet/node2/validator-2.key.json `
  --path chain/mytestnet/node3/validator-3.key.json `
  --path chain/mytestnet/node4/validator.key.json `
  --force
# Re-add origin, force-push all branches & tags, then submit GitHub Support GC purge request for cached/PR refs.
```

### Step D — Fresh-Clone Post-Purge Verification
```powershell
git clone https://github.com/ewanbabu36-cell/sovra.git sovra-verify-clean
cd sovra-verify-clean
pwsh -File chain\scripts\scrub-compromised-keys-history.ps1
# Must exit 0
gitleaks detect --source . --redact --exit-code 1
# Must exit 0 (0 leaks across entire rewritten history)
node --experimental-strip-types scripts\security\check-compromised-validator-keys.ts --target experimental\sovra-cosmos
# Must exit 0 (public-only denylist rule permits denylist.go hashes/addresses with zero private keys)
```

---

## 3. Single Authoritative Genesis Reconciliation Spec (Placeholder Keys ONLY)

### Observed Dual-Genesis Discrepancies (Current State — Read-Only)

| Field | `chain/genesis.json` | `chain/sovra-mainnet-node/genesis.json` | Defect |
|---|---|---|---|
| `chain_id` | `sovra-mainnet-1` | `sovra-mainnet-1` | Collision risk with new CometBFT L1 |
| `genesis_time` | `1794641117` | `1794641117` | Placeholder timestamp |
| `consensus_params.block.max_gas` | **`-1`** (unbounded DoS risk) | `50000000` | Must be explicitly bounded |
| `validators` | `1` (`sovra-mainnet-seed`) | `4` (`sovra-mainnet-val-0..3`) | Single-validator default in root genesis |
| `security_council` | `3-of-5` (**4 of 5 keys burned in `9bc310b`**) | **MISSING** | Unusable burned council in root; absent in mainnet-node |
| `accounts` sum | **`30,000,000,000,000` uSOV** (`30M SOV`) | **`100,000,000,000,000` uSOV** (`100M SOV`) | Exceeds `GenesisCap = 30T uSOV` in mainnet-node file |
| `vesting_accounts` / `economic_params` | Present | **MISSING** | Schema mismatch between files |

### Target Authoritative Mainnet Genesis Specification (`sovra-mainnet-2`)

> **Placeholder identities only.** Replace every `<PLACEHOLDER_*>` during an audited multi-party offline ceremony using FIPS 140-3 Level 3 HSM-generated Ed25519 keys.

```json
{
  "chain_id": "sovra-mainnet-2",
  "genesis_time": "<ISO8601_CEREMONY_UTC_TIMESTAMP>",
  "consensus_params": {
    "block": {
      "max_bytes": "22020096",
      "max_gas": "50000000"
    }
  },
  "validators": [
    { "moniker": "org-a-val-0", "pub_key_ed25519_hex": "<HSM_PUBKEY_ORG_A>", "power": "25" },
    { "moniker": "org-b-val-1", "pub_key_ed25519_hex": "<HSM_PUBKEY_ORG_B>", "power": "25" },
    { "moniker": "org-c-val-2", "pub_key_ed25519_hex": "<HSM_PUBKEY_ORG_C>", "power": "25" },
    { "moniker": "org-d-val-3", "pub_key_ed25519_hex": "<HSM_PUBKEY_ORG_D>", "power": "25" }
  ],
  "security_council": {
    "threshold": "3-of-5",
    "members": [
      "<FRESH_COUNCIL_KEY_1_NOT_IN_DENYLIST>",
      "<FRESH_COUNCIL_KEY_2_NOT_IN_DENYLIST>",
      "<FRESH_COUNCIL_KEY_3_NOT_IN_DENYLIST>",
      "<FRESH_COUNCIL_KEY_4_NOT_IN_DENYLIST>",
      "<FRESH_COUNCIL_KEY_5_NOT_IN_DENYLIST>"
    ]
  },
  "genesis_supply_usov": "30000000000000",
  "max_lifetime_cap_usov": "100000000000000",
  "bonded_staking_at_genesis": true,
  "vesting_required": true
}
```

---

## 4. Required Operator Sign-Off Block

| Gate | Approver Role | Name / PGP Key ID | Signature / Ticket | Date (UTC) |
|---|---|---|---|---|
| 1. Encrypted backup verified | SRE Lead | `PENDING` | `PENDING` | `PENDING` |
| 2. GitHub write freeze & `git-filter-repo` purge | Repo Owner / Security Lead | `PENDING` | `PENDING` | `PENDING` |
| 3. GitHub Support GC ticket closed | Security Lead | `PENDING` | `PENDING` | `PENDING` |
| 4. Compromised keystore secure disposal | Infrastructure Lead | `PENDING` | `PENDING` | `PENDING` |
| 5. Fresh HSM `sovra-mainnet-2` genesis ceremony | Protocol Council (3-of-5) | `PENDING` | `PENDING` | `PENDING` |
