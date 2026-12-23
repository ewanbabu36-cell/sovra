# RISK-001 — CI Enforcement Rollout Plan & Verification Results

**Date:** 2026-12-20  
**Scanner:** `scripts/security/check-compromised-validator-keys.ts`  
**Policy File:** `scripts/security/risk001-denylist-policy.json` (`version: 2`, all 11 entries unsigned — **no approvals fabricated**)  
**Current CI Workflow:** `.github/workflows/ci.yml:57-58` (runs `--target chain/sovra-mainnet-node/genesis.json` only — does NOT yet run `--all --policy` or `--include-code`).

---

## 1. Exit Code Contract

| Exit Code | Meaning | Trigger Conditions |
|---|---|---|
| `0` | Clean / Allowed | Zero violations, OR only explicitly approved, unexpired, fingerprint-scoped public-metadata historical exceptions with `activeDeploymentExclusion` evidence and `ciBehaviorAfterExpiry: "FAIL_CLOSED"` |
| `1` | Blocking Violation | Any compromised identity hit on a non-excepted / production path, `.keystore` match, mismatched fingerprint on an otherwise approved path, `--no-exceptions` override, or newly introduced plaintext private key (JSON, unquoted YAML/TOML hex, PEM) |
| `2` | Fail-Closed Policy / Input Error | Malformed policy JSON, missing schema fields, `PENDING*`/`TBD*`/`NONE*` placeholder `owner` or `approvedBy` (`UNSIGNED_EXCEPTION` / `MISSING_OWNER`), expired `expiresOn < asOfDate` (`EXPIRED_EXCEPTION`), invalid date (`INVALID_EXPIRY`), duplicate path, exempting `IMMUTABLE_PRODUCTION_PATHS` (`chain/genesis.json`, `chain/sovra-mainnet-node/{genesis,config}.json`, `chain/sovra-mainnet-node/keyring/`, `deploy/`, `docker/`, `infra/`) or `.keystore`, `ciBehaviorAfterExpiry !== "FAIL_CLOSED"`, or missing `--target` file |

---

## 2. Live Execution Verification (2026-12-20 — Exact Outputs)

| Command | Scanned | Blocking | Exempted | Exit Code | Verdict |
|---|---|---|---|---|---|
| `node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --target chain/sovra-mainnet-node/genesis.json` | `1` | `0` | `0` | `0` | **PASS** (current CI gate) |
| `node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --target chain/genesis.json` | `1` | `4` | `0` | `1` | **FAIL (Expected — 4 burned council keys)** |
| `node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --all --policy scripts/security/risk001-denylist-policy.json --as-of 2026-12-20` | — | — | — | **`2`** | **FAIL_CLOSED (Expected — `11 × MISSING_OWNER` + `11 × UNSIGNED_EXCEPTION`)** |
| `node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --all --no-exceptions --json` | **`63`** (incl. `infra/`, `.tf`, `.tpl`) | **`69`** | `0` | `1` | **FAIL (Expected — full baseline)** |
| `node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --include-code --target chain/sovra-mainnet-node/genesis.json` | `packages/` + target | **`4`** | `0` | `1` | **FAIL (Expected — `multi-party-approval.ts:59,65,71,77`)** |

---

## 3. Automated Behavioral Test Suite (`tests/security/risk001-genesis-and-policy.test.ts`)

Command: `corepack pnpm exec vitest run tests/security/risk001-genesis-and-policy.test.ts tests/security/risk001-compromised-key-denylist.test.ts tests/security/risk001-scrub-script.test.ts`

- **`tests/security/risk001-genesis-and-policy.test.ts`:** **`10/10 PASS`** (`2275ms`):
  1. **Repo policy rejection:** Confirms `scripts/security/risk001-denylist-policy.json` fails validation with `11` `UNSIGNED_EXCEPTION` + `11` `MISSING_OWNER` errors and CLI `exit 2`.
  2. **Scenario 1 — Approved historical fixture:** Synthetic signed, unexpired, fingerprint-scoped policy passes `chain/mytestnet/node0/config.json` (`exit 0`, `exempted=1`, `blocking=0`); mismatched fingerprint on the same path still blocks; `--no-exceptions` forces `exit 1`.
  3. **Scenario 2 — Unsigned exception:** `approvedBy: "PENDING_OWNER_SIGN_OFF"` fails both `validateDenylistPolicy` (`UNSIGNED_EXCEPTION`) and `applyPolicyToHits` (`blocking=1`, `exempted=0`).
  4. **Scenario 3 — Expired exception:** `expiresOn: "2026-12-01"` with `--as-of 2026-12-20` returns CLI `exit 2` (`EXPIRED_EXCEPTION`) and `applyPolicyToHits` returns `blocking=1`, `exempted=0`.
  5. **Scenario 4 — Compromised active genesis:** `chain/genesis.json` returns `exit 1` (`blocking=4`, `exempted=0`) even under a valid signed policy; attempting to exempt `chain/genesis.json` or `infra/...` fails policy validation.
  6. **Scenario 5 — Compromised validator config:** Attempting to exempt `chain/sovra-mainnet-node/config.json` fails policy validation; hits remain blocking.
  7. **Scenario 6 — Compromised keystore identity:** Attempting to exempt `.keystore` fails policy validation; `chain/mytestnet/node0/keyring/validator-0.keystore` returns `exit 1` (`blocking=2`, `exempted=0`).
  8. **Scenario 7 — Newly introduced plaintext private key:** JSON `"priv_key"`, unquoted YAML/TOML `priv_key_hex`, and PEM `-----BEGIN PRIVATE KEY-----` all return `plaintext_private_key` and stay blocking even on an approved path.
  9. **Scenario 8 — Malformed policy & missing inputs:** Malformed JSON -> `exit 2` (`POLICY_ERROR`); missing target -> `exit 2` (`INPUT_ERROR`); empty `allowedFingerprints`, placeholder `owner: "TBD"`, blank `activeDeploymentExclusion`, `ciBehaviorAfterExpiry: "WARN"`, and impossible calendar date `2026-02-31` all rejected; benign 64-hex hash yields `0` hits.
  10. **Structural verification:** Confirms `chain/genesis.json` accounts = `30T` uSOV vs `chain/sovra-mainnet-node/genesis.json` = `100T` uSOV, `config.json` mismatch, `4` incompatible `48B` `rotated_keys` vs `11` Go-compatible `80B` keystores (`6` compromised), and `--include-code` flagging `packages/identity/src/governance/multi-party-approval.ts`.
- **`tests/security/risk001-compromised-key-denylist.test.ts`:** **`4/4 PASS`** (`385ms`).
- **`tests/security/risk001-scrub-script.test.ts`:** `3/3 PASS` on first run (`3827ms`, task-68855); `2/3 PASS` / `1` default 5s timeout flake (`5533ms`) under parallel load on second run (task-68867). *(Standalone re-run recommended — test untouched.)*

---

## 4. Staged CI Rollout Plan (`.github/workflows/ci.yml`)

Do **not** weaken detection to turn CI green. Execute in strict order:

| Stage | Prerequisite | CI Step Enabled in `.github/workflows/ci.yml` | Expected Outcome |
|---|---|---|---|
| **Stage 0 (Current)** | None | `--target chain/sovra-mainnet-node/genesis.json` + Vitest `risk001-*.test.ts` | `exit 0` on `sovra-mainnet-node/genesis.json`; unit tests enforce hardened validator |
| **Stage 1 (Post-Genesis Decision & HSM Ceremony)** | Replace both genesis files with one canonical `30T GenesisCap` HSM genesis; remove 4 burned keys from `multi-party-approval.ts`, `chain-supervisor.ts`, `database-engine.ts` and rebuild `bundle.js` / `sovra.bundle.js`; add Go `InitChain` `GenesisCap` test | Add `--target chain/genesis.json --include-code` and Go `InitChain` validation test | `exit 0` on both genesis paths & `packages/` |
| **Stage 2 (Post-Keystore Disposal & Owner Sign-Off)** | Authorize destruction of 6 `mytestnet` `.keystore` files; retire legacy scripts (`join-testnet-validator.{sh,ps1}`, `orchestrate-phase2-seeds.ps1`, `chain-supervisor.ts` default); either delete the 11 historical JSONs OR have named owners sign `owner` + `approvedBy` (with ticket ref) | Switch gate to: `node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --all --include-code --policy scripts/security/risk001-denylist-policy.json` | `exit 0` (fails automatically if any exception expires or loses owner approval) |
| **Stage 3 (Post-Fixture Retirement & History Purge)** | Remove all 11 historical testnet JSON fixtures and complete authorized `git-filter-repo` purge + GitHub GC | Upgrade to `--all --include-code --no-exceptions` (zero exemptions allowed!) + wire `chain/privval/compromised_denylist.go` into `sovrad start` and `InitChain` | `exit 0`, `0` exemptions, runtime & CI parity |

*(Also expand `--include-code` in Stage 1 to scan `scripts/`, `services/`, and built `apps/*/bundle.js` / `chain/cmd/sovrad/static/sovra.bundle.js`.)*
