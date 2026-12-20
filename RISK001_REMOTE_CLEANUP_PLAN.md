# RISK-001 — REMOTE CLEANUP & GITHUB COORDINATION PLAN

**Date:** 2026-12-20  
**Remote:** `origin` → `https://github.com/ewanbabu36-cell/sovra.git`  
**Force-Push Performed?** **NO.**  
**Status:** **PARTIAL** (read-only remote inventory & cleanup package **PASS**; remote force-push & GitHub Support purge **BLOCKED** pending human authorization).

---

## 1. Live Read-Only Remote Reference Inventory (`git ls-remote origin` — `LS_REMOTE_EXIT=0`)

| Ref | Tip SHA | Exposed to `9bc310b`? | Action Required on Maintenance Day |
|---|---|---|---|
| `HEAD` / `refs/heads/main` | `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6` | **YES** (incl. `c40011b`) | Force-push rewritten tip |
| `refs/heads/recovery/history-remediation-phase15-3` | `a6436d32fcbef7b9cca0978dd24dadd85d5df256` | **NO (Clean)** | Keep / archive after verification |
| `refs/heads/remediation/critical-security-hardening` | `26beab55d45f5096e2e8c133499c1bb01746e5f7` | **YES** | Force-push rewritten tip |
| `refs/heads/remediation/p0-p1-stability-hardening` | `dc0ab30ea731aefdcc862deddee6a5bcab931d99` | **YES** | Force-push rewritten tip |
| `refs/heads/remediation/p0-phase2-security-hardening` | `c433114dc6f98ea881e659b1861822efb44402bc` | **YES** | Force-push rewritten tip |
| `refs/heads/remediation/p0-phase3-final-hardening` | `9fc24f647c0edc59d693fb6a62d266f20a819e30` | **YES** | Force-push rewritten tip |
| `refs/heads/remediation/p0-phase3.1-hmac-and-regression` | `659c1d85cdf96aa1cfefbea37a6d9a27a0645d0d` | **YES** | Force-push rewritten tip |
| `refs/heads/remediation/p0-phase3.3-defect-remediation` | `b6dd8bed197a93dd77dddb51fa0cf88ec71c0fc5` | **YES** | Force-push rewritten tip |
| `refs/heads/remediation/p0-phase3.5-security-remediation` | `a366780f83668afc9d53c9adb8d8a22bb0c32872` | **YES** | Force-push rewritten tip |
| `refs/heads/remediation/p0-phase3.6-csp-and-eviction-remediation` | `f13c3403e346ed4a8c2a109bf9af4e6b18d9833d` | **YES** | Force-push rewritten tip |
| `refs/heads/remediation/p0-phase3.8-admin-csp-remediation` | `520f3271a8c5cbcbee86135fd9668eeae9304686` | **YES** | Force-push rewritten tip |
| `refs/heads/remediation/p0-phase4.0-database-modernization` | `b60065f8fa02dc7b72bcc29024dd9777ce18a43e` | **YES** | Force-push rewritten tip |
| All `7` remote tags (`audit-pqc-zk-baseline`, `backup/dc0ab30-pre-phase2`, `baseline-god-level-audit`, `phase1-baseline-start`, `phase1-remediation-complete`, `pre-remediation-phase2`, `pre-remediation-phase3`) | See `RISK001_SECOND_STAGE_FORENSIC_VALIDATION.md` | **YES** | Force-push rewritten tags |
| `refs/pull/*` (`git ls-remote origin 'refs/pull/*'`) | **0 refs returned (`exit 0`)** | **None returned live** (cached PR views/closed PR SHAs still `NOT VERIFIED`) | Verify in GitHub UI + request Support purge |

---

## 2. Coordinated Maintenance Window Plan (Est. 45–60 Min)
1. **T-24h:** Notify all contributors & operators of repository write freeze and mandatory fresh re-clone requirement.
2. **T-0:** Enable repo read-only / lock branch pushes; export branch-protection rules, webhooks, and tag list.
3. **T+5m:** Create & verify encrypted offline `git bundle` backup (`RISK001_GIT_HISTORY_REMEDIATION.md`).
4. **T+15m:** Temporarily allow force-push on protected branches; execute mirror rewrite + verify exit `0`; force-push `--all` & `--tags`.
5. **T+25m:** Restore branch-protection rules immediately; clear GitHub Actions caches.
6. **T+30m:** Submit GitHub Support ticket (template below).
7. **T+40m:** Execute fresh-clone verification (`scrub-compromised-keys-history.ps1` + `gitleaks` + `check-compromised-validator-keys.ts`).

---

## 3. GitHub Support Cleanup Request Template
> **Subject:** Urgent Secret Exposure — Garbage Collect Dereferenced Commits (`ewanbabu36-cell/sovra`)  
> **Body:** We performed a history rewrite with `git-filter-repo` removing 5 historically committed plaintext Ed25519 testnet validator key files (`chain/mytestnet/node0/validator-0.key.json` .. `node4/validator.key.json`) originally introduced in commit `9bc310b61532040713f44bd137741cef02af4254` (deleted in `50b9c461b42fac4dcec274864b99fe32af0af4b5` and `c40011b48be66baa4ae3591d7a602383f3dff743`). All branches and tags have been force-pushed. Please purge cached views, dereferenced commits, and run server-side GC so `9bc310b` and its 5 blobs (`98a9f734...`, `fe9beee8...`, `bbb9aba2...`, `672c3016...`, `a21281d3...`) are no longer reachable via commit URLs or API. Note: all 5 keys are treated as permanently compromised and banned from production.

---

## 4. Developer & CI Clean-Clone Instructions
```powershell
# Developers: delete old clones (NEVER git pull/push from pre-rewrite clones!)
Remove-Item -Recurse -Force 'path\to\old-sovra-clone'
git clone https://github.com/ewanbabu36-cell/sovra.git sovra
cd sovra
# Fresh clone verification
& '.\chain\scripts\scrub-compromised-keys-history.ps1'          # MUST exit 0
gitleaks detect --source . --redact --config .gitleaks.toml     # 0 validator*.key.json hits
node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --target chain/sovra-mainnet-node/genesis.json
```
- **CI:** Purge all GitHub Actions caches (`gh cache list` / `gh cache delete`) and re-run default-branch workflow from scratch.
