# RISK-001 — TASK EVIDENCE & TEST RESULTS SUMMARY

**Date:** 2026-12-20  
**Branch:** `phase8/security-certification` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`  
**Overall `RISK-001` Verdict:** **OPEN (NOT CLOSED)**

---

## 1. Exact Command & Verification Results

| Check | Exact Command | Exit Code | Relevant Output | Status |
|---|---|---|---|---|
| 69-ref forensic extraction | `node --experimental-strip-types scratch/extract_69_refs.mjs` | `0` | `TOTAL_HITS=69`, `address=35`, `pubkey_fingerprint=34`, `tracked=57`, `ignored=12` | **PASS** |
| Denylist CLI (`--all --no-exceptions --json`) | `node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --all --no-exceptions --json` | `1` | `scannedFiles=42 blocking=69 exempted=0` (expected pre-remediation) | **FAIL (Expected Open Defect)** |
| Denylist CLI (`--all --policy ... --json`) | `node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --all --policy scripts/security/risk001-denylist-policy.json --json` | `1` | `scannedFiles=42 blocking=16 exempted=53` (`4` root genesis + `12` in 6 `.keystore` files) | **FAIL (Expected Open Defect)** |
| Denylist CLI (`sovra-mainnet-node/genesis.json`) | `node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --target chain/sovra-mainnet-node/genesis.json` | `0` | `[OK] RISK-001 denylist clean across 1 file(s)` | **PASS** |
| Stage 3 Behavioral Test Suite | `corepack pnpm exec vitest run tests/security/risk001-genesis-and-policy.test.ts` | `0` | **`7/7 PASS`** (`516ms`: root genesis rejection, Security Council 4/5 vs 0/5, seed mismatch, 5 testnet configs, 15 keystores derived addr, policy enforcement, false-positive/malformed input) | **PASS** |
| Denylist Unit Test Suite | `corepack pnpm exec vitest run tests/security/risk001-compromised-key-denylist.test.ts` | `0` | **`4/4 PASS`** (`2.95s`) | **PASS** |
| Scrub Script Test Suite | `corepack pnpm exec vitest run tests/security/risk001-scrub-script.test.ts` | `0` | **`3/3 PASS`** (`5.00s`) | **PASS** |
| Go Denylist + `privval` Suite | `cd chain && go test -v -count=1 ./privval` | `0` | **`8/8 PASS`** (`1.657s` — software/mTLS units only, NOT HW HSM) | **PASS (Software Unit)** |
| Root `chain/genesis.json` security review | Field-by-field diff + code trace (`types.go:137-200`, `app.go:140-205`, `economy.go:570-589`) | `0` | `4/5` burned Security Council keys (unparsed today, latent critical!), `max_gas="-1"`, single `power=100` validator, `config.json` mismatch | **FAIL** |
| Local running node check | `Get-Process` (`sovrad\|tmkms\|cometbft\|tendermint\|hsm`) | `0` | `0` processes active locally | **PASS** |
| External deployed node verification | N/A | — | No external host/cluster access | **NOT VERIFIED** |
| Root genesis rotation / keystore deletion / history rewrite | N/A | — | Forbidden without explicit human approval | **BLOCKED** |
| Hardware FIPS 140-3 HSM signing | N/A | — | Physical HSM / SoftHSM2 absent locally | **BLOCKED** |

## 2. Files Added / Updated Safely in This Task
- Updated [check-compromised-validator-keys.ts](file:///d:/Sovra/scripts/security/check-compromised-validator-keys.ts) (added `--policy`, `--no-exceptions`, `--json`, plaintext private-key detection, immutable production-path protection, malformed-input `exit 2`).
- Added [risk001-denylist-policy.json](file:///d:/Sovra/scripts/security/risk001-denylist-policy.json) (narrow public-only historical exceptions; `PENDING_OWNER_SIGN_OFF`; expires `2027-03-31`).
- Added [risk001-genesis-and-policy.test.ts](file:///d:/Sovra/tests/security/risk001-genesis-and-policy.test.ts) (`7/7 PASS`).
- Updated [risk001-compromised-key-denylist.test.ts](file:///d:/Sovra/tests/security/risk001-compromised-key-denylist.test.ts) (`4/4 PASS` — checks denylist object keys strictly).
- **Not Modified by This Task:** `chain/genesis.json`, `chain/sovra-mainnet-node/genesis.json`, `chain/sovra-mainnet-node/config.json`, `chain/genesis-phase2-public.json`, `chain/mytestnet/**`, all `15` `.keystore` files, and Git history.
