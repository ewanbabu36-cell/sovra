# RISK-001 — GIT HISTORY REMEDIATION EXECUTION PACKAGE

**Date:** 2026-12-20  
**Repository:** `D:\Sovra` (HEAD `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`, branch `phase8/security-certification`)  
**Status:** **PARTIAL** (all preparation, backup encryption drill, disposable rewrite test, and denylist tooling **PASS**; actual `D:\Sovra` rewrite **BLOCKED** pending explicit human authorization).

---

## 1. Task A Requirement Status

| # | Requirement | Status | Reproducible Evidence |
|---|---|---|---|
| A.1 | Verify all 5 historical paths | **PASS** | `node0/validator-0.key.json`, `node1/validator-1.key.json`, `node2/validator-2.key.json`, `node3/validator-3.key.json`, `node4/validator.key.json` (`9bc310b` `A`, `50b9c46`/`c40011b` `D`; 5 unique blobs; `risk001-scrub-script.test.ts` `3/3 PASS`) |
| A.2 | Encrypted offline backup & restore procedure | **PASS** | Read-only `git bundle create --all` on `D:\Sovra` (`14,322,403` B, `1,322ms`, SHA-256 `d5ee912ce510f064fdd94f87fac75f2f09dc7c82a0a51e38933c4daae9ce0c06`, `bundle verify` exit `0`), AES-256-GCM + `scrypt(N=16384)` encrypt/decrypt (`14,322,447` B, `MATCH=true`), `git clone --mirror` restore (`RESTORED_REFS=36`, temp files deleted) |
| A.3 | Test `git-filter-repo` in disposable repo | **PASS** | Synthetic repo drill (`python -m git_filter_repo` `2.47.0`, `GFR_EXIT=0`, `1.08s`, `0` hits, `0` secret blobs in fresh clone) |
| A.4 | Preserve branches & tags | **PASS** | Synthetic drill preserved `origin/feature/with-leak`, `origin/master`, `v0.1-annotated`, `v0.1-light`, `v0.2-post-delete` & `docs/keep.md` byte-for-byte |
| A.5 | Verify rewritten history (synthetic vs real) | **PARTIAL** | Synthetic rewrite **PASS** (`SCRUB_DRYRUN_AFTER_EXIT=0`); actual `D:\Sovra` history **NOT MODIFIED** (awaiting approval) |
| A.6 | Production remediation commands prepared | **PASS** | Full PowerShell runbook below + updated `chain/scripts/scrub-compromised-keys-history.ps1` (`python -m git_filter_repo` fallback & exit-code docs) |
| A.7 | Remote restoration & rollback documented | **PASS** | Documented below (re-add `origin`, delete `refs/original/*`, restore from encrypted bundle if rollback required) |

---

## 2. Production Remediation Commands (EXECUTE ONLY AFTER HUMAN SIGN-OFF)

```powershell
# PRE-REQUISITES: Written owner approval + write freeze + GitHub branch protections temporarily lifted.
$ErrorActionPreference = 'Stop'
$RepoUrl = 'https://github.com/ewanbabu36-cell/sovra.git'
$OpsDir  = 'C:\secure-ops\sovra-risk001-exec'
New-Item -ItemType Directory -Path $OpsDir -Force | Out-Null

# 1. Create & verify AES-256-GCM encrypted offline backup bundle (prompt for passphrase; never commit!)
$Bundle = Join-Path $OpsDir 'sovra-pre-scrub.bundle'
git -C 'D:\Sovra' bundle create $Bundle --all
git -C 'D:\Sovra' bundle verify $Bundle
Get-FileHash $Bundle -Algorithm SHA256 | Tee-Object (Join-Path $OpsDir 'bundle.sha256')
# Encrypt $Bundle with AES-256-GCM (Node crypto scrypt N=16384 or age/gpg) to offline vault, then delete plaintext $Bundle.

# 2. Fresh mirror clone + remove leftover refs/original/* (CRITICAL: holds 9bc310b locally!)
$Mirror = Join-Path $OpsDir 'sovra-mirror.git'
git clone --mirror $RepoUrl $Mirror
Set-Location $Mirror
git for-each-ref --format='%(refname)' refs/original | ForEach-Object { git update-ref -d $_ }

# 3. Rewrite history (exact 5 verified paths)
python -m git_filter_repo --invert-paths --force `
  --path chain/mytestnet/node0/validator-0.key.json `
  --path chain/mytestnet/node1/validator-1.key.json `
  --path chain/mytestnet/node2/validator-2.key.json `
  --path chain/mytestnet/node3/validator-3.key.json `
  --path chain/mytestnet/node4/validator.key.json

# 4. Expire reflogs & prune
git reflog expire --expire=now --all
git gc --prune=now --aggressive

# 5. Gate check BEFORE pushing
& 'D:\Sovra\chain\scripts\scrub-compromised-keys-history.ps1'
if ($LASTEXITCODE -ne 0) { throw "Abort push: scrub check failed ($LASTEXITCODE)" }

# 6. Re-add origin (stripped by git-filter-repo) & force-push
git remote add origin $RepoUrl
git push --force --all origin
git push --force --tags origin
```

### Rollback Procedure
If any anomaly occurs during the maintenance window:
1. Decrypt `sovra-pre-scrub.bundle.aes256gcm` from offline vault and verify SHA-256 against `bundle.sha256`.
2. `git clone --mirror sovra-pre-scrub.bundle rollback.git && cd rollback.git`
3. `git remote add origin https://github.com/ewanbabu36-cell/sovra.git`
4. `git push --force --all origin && git push --force --tags origin`
5. Re-enable branch protections and verify `git ls-remote origin` matches pre-change snapshot.
