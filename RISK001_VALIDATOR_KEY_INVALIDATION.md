# RISK-001 — COMPROMISED VALIDATOR KEY INVALIDATION & DENYLIST REPORT

**Date:** 2026-12-20  
**Active Configs Modified?** **NO** (read-only audit + additive denylist/CI guards only).  
**Status:** **PARTIAL** (denylist enforcement, Go/TS/CI tests, and inventory **PASS**; root `chain/genesis.json` & local `mytestnet/**/keyring/*.keystore` cleanup **FAIL / BLOCKED** pending owner authorization).

---

## 1. Running Process & Config Inventory Check

- **Local Running Processes (`Get-Process`):** **`0`** `sovrad`, `tmkms`, `cometbft`, `tendermint`, `hsm`, `yubihsm`, or `softhsm` processes active (`PASS` — locally verified).
- **External Deployed Hosts / Cloud Clusters:** **NOT VERIFIED** (inaccessible from this Windows host).
- **Full Repository Denylist Scan (`node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --all`):**
  - Detected **`69` total compromised key/address references** (`exit 1` — zero private keys printed):
    - **`chain/sovra-mainnet-node/genesis.json`:** **`0` hits (`PASS`)**
    - **`chain/genesis.json` (tracked in `HEAD`!):** **`4` hits (`FAIL` — Security Council Seats 1–4 use burned `9bc310b` keys; `4-of-5` > `3-of-5` threshold!)**
    - **`chain/genesis-phase2-public.json` (tracked):** **`8` hits (`FAIL` — 4 pubkeys + 4 addresses)**
    - **`chain/mytestnet/node0..4/{config,genesis}.json` (tracked):** **`45` hits (`FAIL` — obsolete local testnet)**
    - **`chain/mytestnet/node0..4/keyring/*.keystore` + `signer0/keyring/validator-0.keystore` (untracked/gitignored):** **`12` hits (`FAIL` — re-encrypted copies of the same 5 burned keys)**
- **Also Note:** `chain/sovra-mainnet-node/config.json` & `keyring/validator.keystore` hold `sovra188bf7314475bba74c0740246e3f23dce62c5086d` (`sovra-mainnet-seed`), matching root `chain/genesis.json` (`power: 100`), **not** `chain/sovra-mainnet-node/genesis.json` (`sovra-mainnet-val-0..3`).

---

## 2. Automated Denylist & CI Gates Implemented (`PASS`)

| Artifact | Purpose | Verification Evidence |
|---|---|---|
| `chain/privval/compromised_denylist.go` | Public-only denylist (`5` pubkeys, `SHA-256[:8]` fingerprints, `sovra1` addresses — zero private keys); exports `IsCompromisedPubKeyHex`, `IsCompromisedAddress`, `ValidateGenesisJSONNoCompromisedKeys` | `go test -v -count=1 ./privval` → **`8/8 PASS` (`1.657s`)** |
| `chain/privval/compromised_denylist_test.go` | Verifies all 5 burned keys rejected, `sovra-mainnet-node/genesis.json` passes, poisoned synthetic genesis rejected, logs open finding on root `chain/genesis.json` | **`PASS`** (exit `0`) |
| `scripts/security/check-compromised-validator-keys.ts` | Standalone CI/operator CLI scanner (`--target <file>` or `--all`, exit `0`/`1`) | `--target chain/sovra-mainnet-node/genesis.json` → **exit `0`**; `--all` → **exit `1` (`69` hits)** |
| `tests/security/risk001-compromised-key-denylist.test.ts` | Automated Vitest CI regression test | **`4/4 PASS`** |
| `.github/workflows/ci.yml` | Runs `RISK-001 Compromised Validator Key Denylist Gate` on `chain/sovra-mainnet-node/genesis.json` | Wired cleanly |

---

## 3. Replacement, Revocation & Secure Disposal Procedure (Pending Approval)

1. **Generate Replacement Keys Offline in HSM:** 4 independent org validators + 5 distinct `3-of-5` Security Council keys (never reuse `node0..4` or `sovra-mainnet-seed`).
2. **Replace Root `chain/genesis.json`:** Overwrite or archive root `chain/genesis.json` & `chain/genesis-phase2-public.json` so **every** genesis file passes `check-compromised-validator-keys.ts --all` with exit `0`.
3. **Flip CI Gate to `--all`:** Once `mytestnet` legacy fixtures are removed/archived and `chain/genesis.json` is replaced, switch `.github/workflows/ci.yml` and `risk001-compromised-key-denylist.test.ts` to assert exit `0` across **all** tracked files.
4. **Secure Disposal:** After testnet teardown approval, shred/delete `chain/mytestnet/node0..4/keyring/` and `chain/mytestnet/signer0/keyring/` (and wipe backups containing those keystores once verified obsolete).
5. **External Verification:** Confirm zero running remote/staging nodes load any of the 5 `pubSha256Fp16` fingerprints (`2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79`, `d59f04a06ab02d38`).
