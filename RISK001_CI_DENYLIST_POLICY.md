# RISK-001 — CI DENYLIST & EXCEPTION POLICY

**Date:** 2026-12-20  
**Scanner:** `scripts/security/check-compromised-validator-keys.ts`  
**Policy File:** `scripts/security/risk001-denylist-policy.json`  
**CI Integration:** `.github/workflows/ci.yml` (`RISK-001 Compromised Validator Key Denylist Gate`)

---

## 1. Non-Negotiable Policy Rules

1. **Production-Critical Paths (`IMMUTABLE_PRODUCTION_PATHS` — NEVER Exemptible):**
   - `chain/genesis.json`
   - `chain/sovra-mainnet-node/genesis.json`
   - `chain/sovra-mainnet-node/config.json`
   - `chain/sovra-mainnet-node/keyring/`
   - `deploy/`
   - `docker/`
   - Any policy JSON attempting to exempt one of these paths causes **fail-closed `exit 2` (`POLICY_ERROR`)**.
2. **Secret-Bearing Artifacts (`.keystore` & Plaintext Private Keys — NEVER Exemptible):**
   - Any `.keystore` entry in `historicalExceptions` is rejected (`exit 2`).
   - Any match of `"(priv_key|private_key|privKeyHex)": "..."` or `-----BEGIN .*PRIVATE KEY-----` triggers `plaintext_private_key` (value redacted as `[REDACTED_PRIVATE_KEY_FIELD]`) and is **never** exempted (`exit 1`).
3. **Narrowly Scoped Historical Fixture Exceptions:**
   - Only archived `sovra-testnet-0` public JSON metadata (`chain/genesis-phase2-public.json` and `chain/mytestnet/node0..4/{config,genesis}.json` — **11 files, `53` public references**).
   - Every exception requires `justification`, `approvedBy`, `expiresOn: "2027-03-31"`, and `allowOnlyPublicMetadata: true`.
   - Note: `approvedBy` is currently `"PENDING_OWNER_SIGN_OFF"` — operators must approve or remove these fixtures before `2027-03-31`.
4. **Exit Code Contract:**
   - `0` = Clean (or only permitted historical public metadata exceptions under valid policy)
   - `1` = Blocking violation (compromised key in non-excepted/prod path, `.keystore` match, or plaintext private key)
   - `2` = Invalid/malformed policy or missing input target (fail-closed)

---

## 2. Live Execution Verification

| Command | Scanned Files | Blocking | Exempted | Exit Code | Verdict |
|---|---|---|---|---|---|
| `--target chain/sovra-mainnet-node/genesis.json` | `1` | `0` | `0` | `0` | **PASS** |
| `--target chain/genesis.json --policy risk001-denylist-policy.json` | `1` | **`4`** | `0` | `1` | **FAIL (Expected — root genesis defect!)** |
| `--all --policy risk001-denylist-policy.json` | `42` | **`16`** (`4` root genesis + `12` in 6 `.keystore` files) | `53` | `1` | **FAIL (Expected — active findings!)** |
| `--all --no-exceptions` | `42` | **`69`** | `0` | `1` | **FAIL (Expected — full baseline)** |

## 3. Recommended `.github/workflows/ci.yml` Upgrade (Post-Approval)
Currently `.github/workflows/ci.yml:57-58` runs `--target chain/sovra-mainnet-node/genesis.json` (`exit 0`). Once the owner approves replacing root `chain/genesis.json` and destroying the 6 `mytestnet` keystores, upgrade CI to:
```yaml
- name: RISK-001 Compromised Validator Key Denylist Gate (Full Policy)
  run: node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --all --policy scripts/security/risk001-denylist-policy.json
```
