# RISK-001 — INDEPENDENT VERIFICATION SUITE & TEST RESULTS

**Date:** 2026-12-20  
**Scope:** Reproducible verification commands executed now (pre-approval) plus exact post-cleanup gate commands required to close `RISK-001`.

---

## 1. Reproducible Verification Matrix

| Test Category | Exact Reproducible Command | Current Result (Pre-Rewrite) | Post-Rewrite Closure Requirement |
|---|---|---|---|
| Git history path scan (real repo) | `.\chain\scripts\scrub-compromised-keys-history.ps1` | **Exit `2` (Expected — Open)** detects 5 paths across `9bc310b`, `50b9c46`, `c40011b` | MUST exit **`0`** |
| Git history path scan (synthetic rewritten repo) | `vitest run tests/security/risk001-scrub-script.test.ts` | **PASS (`3/3`, exit `0`)** | Keep green in CI |
| All remote branches & tags inventory | `git ls-remote origin` & `git ls-remote origin 'refs/pull/*'` | **PASS (Read-Only, exit `0`)** — 12 exposed branches, 1 clean branch, 0 PR refs returned | Re-verify new SHAs post-push; `9bc310b` unreachable |
| `gitleaks` worktree & history scan | `gitleaks detect --source . --redact --config .gitleaks.toml` | Worktree: `158` benign/test hits (`0` validator keys); History: `340` hits incl. 5 keys in `9bc310b` (**FAIL — Open**) | **`0`** validator key hits in rewritten history |
| Fresh-clone synthetic rewrite check | Disposable drill (`RISK001_GIT_REWRITE_TEST_RESULTS.md`) | **PASS** (`0` hits, `0` secret blobs, unrelated hashes/tags preserved) | Repeat on real `origin` post-push |
| Genesis correlation (`sovra-mainnet-node`) | `node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --target chain/sovra-mainnet-node/genesis.json` | **PASS (`exit 0`, `0` hits)** | Keep green in CI |
| Validator & all-config denylist scan (`--all`) | `node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --all` | **FAIL (`exit 1`, `69` hits)** — root `chain/genesis.json` (`4` Council pubkeys), `genesis-phase2-public.json` (`8`), `mytestnet` (`57`) | MUST exit **`0`** after rotation/disposal |
| Old key rejection unit tests (Go + TS) | `cd chain && go test -v -count=1 ./privval` + `vitest run tests/security/risk001-compromised-key-denylist.test.ts` | **PASS (`8/8` Go + `4/4` TS, exit `0`)** | Keep green in CI |
| Offline encrypted backup/restore drill | Read-only `git bundle create --all` + AES-256-GCM + `scrypt(N=16384)` + `git clone --mirror` | **PASS** (`14,322,403` B, `SHA256_MATCH=True`, `RESTORED_REFS=36`, temp cleaned) | Store real pre-scrub bundle in offline vault |
| HSM signing & double-sign prevention (Software Unit) | `cd chain && go test -v -count=1 ./privval` | **PASS (Software Unit Only)** | **BLOCKED** — must execute on real FIPS HSM / SoftHSM2 CI |
| Independent external audit of post-cleanup state | External auditor re-cloning rewritten repo + inspecting HSM ceremony | **NOT VERIFIED** | Mandatory prior to closing `RISK-001` |
