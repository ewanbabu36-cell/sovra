# RISK-001 — SCRUB SCRIPT REVIEW & DISPOSABLE `git-filter-repo` TEST RESULTS

**Date:** 2026-12-20  
**Tool Version:** `git-filter-repo 2.47.0` (Python module `git_filter_repo`, `C:\Users\alamr\AppData\Local\Python\pythoncore-3.14-64\Lib\site-packages` — **CLI shim NOT on Windows `PATH`**).  
**Target Repo (`D:\Sovra`) Touched?** **NO** — rewrite executed strictly inside a disposable temporary repository using **synthetic dummy files** (`SYNTHETIC_DUMMY_NOT_REAL_*`), then deleted.

---

## 1. Task 2 — Review of `chain/scripts/scrub-compromised-keys-history.ps1`

| Check Item | Finding | Status |
|---|---|---|
| All 5 exact compromised paths present | `node0/validator-0.key.json`, `node1/validator-1.key.json`, `node2/validator-2.key.json`, `node3/validator-3.key.json`, `node4/validator.key.json` (`validator-4.key.json` typo removed in Phase 8) | **Verified** |
| Dry-run detects all affected commits | Verified on `D:\Sovra` (`9bc310b`, `50b9c46`, `c40011b`) and synthetic dirty repo (exits `2`, prints commit summary, prints zero key content) | **Verified** |
| Exit code semantics documented | Added explicit header comment: `0` = clean, `2` = dry-run alert (no changes), other non-zero = error | **Verified (Fixed in Stage 2)** |
| Python module fallback when CLI missing | Script previously threw `git-filter-repo is not installed on PATH` on Windows; updated to invoke `git-filter-repo` CLI if on `PATH`, else `python -m git_filter_repo` | **Verified (Fixed in Stage 2)** |
| Unrelated files untouched & repeatable | Automated test `tests/security/risk001-scrub-script.test.ts` proves clean repo exits `0` repeatedly and dirty dry-run leaves history & files untouched | **Verified (`3/3 PASS`)** |

---

## 2. Task 3 — Disposable Synthetic Repository Rewrite Test Results

Executed end-to-end inside `C:\Users\alamr\AppData\Local\Temp\sovra_r1_drill_369db133` (deleted in `finally`):

| Verification Step | Measured Result | Status |
|---|---|---|
| Pre-rewrite dry-run (`scrub-compromised-keys-history.ps1`) | `SCRUB_DRYRUN_BEFORE_EXIT=2`, detected all 5 synthetic paths across leak & delete commits | **Verified** |
| Mirror clone + `python -m git_filter_repo --invert-paths --force --path ...` | `GFR_EXIT=0`, completed in `1.08s` (`0.45s` rewrite + repack) | **Verified** |
| Remote stripping side-effect observed | `REMOTES_AFTER_GFR_COUNT=0` (`git-filter-repo` deletes `origin` by design — runbook re-adds `origin`) | **Verified** |
| Restore `origin` + `git push --force --all` + `git push --force --tags` | Exit `0` | **Verified** |
| Fresh clone scrub script check | `SCRUB_DRYRUN_AFTER_EXIT=0` (`[OK] Zero historically tracked validator-*.key.json files remain`) | **Verified** |
| `git log --all --full-history -- <5 paths>` | `REMAINING_HISTORY_HITS=0` | **Verified** |
| Deep blob scan for `SYNTHETIC_DUMMY_NOT_REAL_` across all reachable blobs | `SYNTHETIC_SECRET_BLOBS_IN_FRESH_CLONE=0` | **Verified** |
| Unrelated files preserved byte-for-byte | `KEEP_MD_HASH_MATCH=True`, `GENESIS_SURVIVED=True`, `FEATURE_DOC_SURVIVED=True` | **Verified** |
| Branches & tags preserved (incl. annotated + lightweight tags) | `BRANCHES_AFTER=origin/feature/with-leak, origin/master`; `TAGS_AFTER=v0.1-annotated, v0.1-light, v0.2-post-delete` | **Verified** |
| Repeatability (2nd dry-run on clean fresh clone) | `SCRUB_REPEAT_CLEAN_EXIT=0` | **Verified** |
| Disposable directory cleanup | `DISPOSABLE_DRILL_CLEANED=True` | **Verified** |
| Real GitHub branch-protection / PR-ref purge | Cannot be simulated locally | **Not verified (Requires GitHub admin)** |

---

## 3. Tested PowerShell Remediation Runbook (DO NOT RUN WITHOUT HUMAN APPROVAL)

```powershell
# RUN ONLY AFTER: (1) Written executive approval, (2) Repo write freeze, (3) Branch protection temporarily lifted.
$ErrorActionPreference = 'Stop'
$RepoUrl = 'https://github.com/ewanbabu36-cell/sovra.git'
$WorkRoot = 'C:\secure-ops\sovra-risk001-scrub'
New-Item -ItemType Directory -Path $WorkRoot -Force | Out-Null

# 1. Offline encrypted recovery bundle (preserve rollback point off-repo!)
git -C 'D:\Sovra' bundle create (Join-Path $WorkRoot 'sovra-pre-scrub.bundle') --all
Get-FileHash (Join-Path $WorkRoot 'sovra-pre-scrub.bundle') -Algorithm SHA256

# 2. Fresh bare mirror clone
$Mirror = Join-Path $WorkRoot 'sovra-mirror.git'
git clone --mirror $RepoUrl $Mirror
Set-Location $Mirror

# 3. Remove any leftover refs/original/* pins before rewriting (CRITICAL — refs/original holds 9bc310b locally!)
git for-each-ref --format='%(refname)' refs/original | ForEach-Object { git update-ref -d $_ }

# 4. Run scrub (uses git-filter-repo CLI or python -m git_filter_repo)
python -m git_filter_repo --invert-paths --force `
  --path chain/mytestnet/node0/validator-0.key.json `
  --path chain/mytestnet/node1/validator-1.key.json `
  --path chain/mytestnet/node2/validator-2.key.json `
  --path chain/mytestnet/node3/validator-3.key.json `
  --path chain/mytestnet/node4/validator.key.json

# 5. Expire reflogs & aggressive GC
git reflog expire --expire=now --all
git gc --prune=now --aggressive

# 6. Verify 0 hits before touching origin
& 'D:\Sovra\chain\scripts\scrub-compromised-keys-history.ps1'
if ($LASTEXITCODE -ne 0) { throw "Post-scrub verification failed ($LASTEXITCODE)" }

# 7. Re-add origin (stripped by git-filter-repo) and coordinate force-push
git remote add origin $RepoUrl
git push --force --all origin
git push --force --tags origin

# 8. Post-push fresh clone verification
$Verify = Join-Path $WorkRoot 'sovra-verify'
git clone $RepoUrl $Verify
Set-Location $Verify
git fetch --all --tags
& 'D:\Sovra\chain\scripts\scrub-compromised-keys-history.ps1'   # MUST exit 0
gitleaks detect --source . --redact --config .gitleaks.toml
```

**Post-Push GitHub Actions (Manual Admin):** Re-enable branch protection, open GitHub Support ticket to purge cached commits / `refs/pull/*` objects / PR diffs referencing `9bc310b`, invalidate CI caches, and require all developers to re-clone fresh (never `git pull` old clones back onto `main`!).
