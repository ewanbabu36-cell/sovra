# Sovra Phase 11.1 — `RISK-001` Security Remediation Report

**Date:** 2026-12-20  
**Overall `RISK-001` Status:** **BLOCKED / OPEN** *(human authorization required for destructive Git rewrite, force-push, keystore disposal, and genesis reconciliation)*  
**Production Genesis Files Modified?** **NO** (byte-for-byte SHA-256 preserved)

---

## 1. Baseline Forensic Evidence (Re-verified Read-Only in Phase 11)

| File | Bytes | SHA-256 (Phase 11 Verified) | `check-compromised-validator-keys.ts` Exit | Findings |
|---|---:|---|:---:|---|
| `chain/genesis.json` | `4,812` | `5EDD92A22B098A155DA9A54A03E3ED56EF530DFF6CE730B68F65F429F5AA13BC` | `1` (**FAIL**) | **4 burned `9bc310b` pubkey fingerprints** (`2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79`) in Security Council; `1` validator (`power=100`); `max_gas="-1"`; accounts sum `30T` uSOV |
| `chain/sovra-mainnet-node/genesis.json` | `4,913` | `E56535D15AE099F8DE211C3C76ED268D23D2CF5D13194CCA0D538F9BB7C1B86E` | `0` *(keys clean)* / **FAIL** *(monetary & config)* | `0` burned keys; `4` validators (`power=25`); `max_gas="50000000"`; **accounts sum `100T` uSOV != `30T` `GenesisCap`**; **Community (`40T`) & Seeder (`10T`) swapped vs `constants.go` (`10T`/`40T`)**; omits `vesting_accounts`, `economic_params`, `sunset_height`/`sunset_timestamp`; mismatches sibling `config.json` (`sovra-mainnet-seed`) |
| `experimental/sovra-cosmos/x/sovragov/denylist.go` | `2,530` | *(public metadata only)* | `1` *(expected public denylist)* | Contains **zero private keys** — public SHA-256 fingerprints & legacy addresses of the 5 burned keys used to fail closed on any genesis or council proposal. Needs explicit public-denylist allowlist classification in CI policy |

---

## 2. Historical Exposure Scope (Preserved from `RISK001_*` Forensics)

- **Five exposed plaintext Ed25519 validator key files** in Git commits `9bc310b`, `50b9c46`, `c40011b` (`chain/mytestnet/node{0..3}/validator-{0..3}.key.json`, `chain/mytestnet/node4/validator.key.json`).
- **12 remote branches + 7 tags** reference historical commits; `recovery/history-remediation-phase15-3` is clean.
- **Zero local `sovrad`/`tmkms` processes running**; `chain/sovra-mainnet-node/data/sovradb/` contains only an empty initial PebbleDB.
- **External deployed validator hosts:** **`NOT VERIFIED`** (inaccessible from this workstation).
- **Hardcoded TS references:** `packages/identity/src/governance/multi-party-approval.ts:56-87` remains flagged in prior audit docs for separate cleanup under owner authorization.

---

## 3. Safe Controls Implemented in Phase 11 (`experimental/sovra-cosmos/`)

- **Zero compromised keys accepted:** `ValidateGenesisDoc`, `ValidateAppGenesisState`, `InitChainer`, and `sovragov.NewEngine`/`RestoreEngine` unconditionally reject all 5 burned fingerprints and addresses (`PASS`).
- **Single-genesis enforcement:** Rejects `sum(accounts) != 30,000,000,000,000 uSOV`, `< 4` validators, duplicate validator pubkeys, `power <= 0`, and `max_gas <= 0` (`PASS`).
- **Safe backups exclude private keys:** `app.CreateSafeBackup` and `app.VerifySafeBackup` refuse to export or accept `priv_validator_key.json` / `node_key.json` (`PASS`).

---

## 4. Dual-Genesis Reconciliation Blueprint (Awaiting Human Authorization)

**Do NOT copy either legacy genesis directly into Phase 11.** When authorized:
1. Run an offline ceremony using **>= 4 independent organizations** on FIPS 140-3 HSMs to generate fresh Ed25519 validator keys and 5 fresh Security Council keys.
2. Construct a single canonical `genesis.json` with:
   - `sum(accounts) == 30,000,000,000,000 uSOV` (30M SOV GenesisCap only — leaving 20M Validator, 10M Community, and 40M Seeder unminted in `x/sovraissuance` for 128-year halving emission!).
   - Explicit `vesting_accounts` (12m cliff + 36m linear), `fee_burn_bps: 5000`, `unbonding_time: 14d`, `max_gas: 20_000_000` (or `50_000_000`), `sunset_height`, and `sunset_timestamp`.
3. Archive `chain/genesis.json` and `chain/sovra-mainnet-node/genesis.json` as read-only historical evidence, record SHA-256 of the new canonical genesis, and test `ValidateGenesisDoc` + `InitChain` across all `>= 4` orgs.

---

## 5. Status Matrix

| Control | Status | Evidence / Blocker |
|---|:---:|---|
| Read-only re-verification of both genesis files & denylist | **PASS** | Exact hashes & CLI exits above |
| New `experimental/sovra-cosmos/` rejects all 5 burned keys | **PASS** | `Test08`, `TestCouncilDenylistAndDuplicatePubKeyGuards`, `FuzzGovVerifyAndDenylist` |
| Actual `D:\Sovra` Git history rewrite (`git-filter-repo`) | **BLOCKED** | Requires explicit human authorization + encrypted backup vaulting |
| Force-push & GitHub Support GC purge | **BLOCKED** | Requires explicit human authorization |
| Production genesis reconciliation & Council Seat 1–4 rotation | **BLOCKED** | Requires explicit human authorization + offline ceremony |
| External deployed host attestation sweep | **NOT VERIFIED** | External infrastructure inaccessible |
