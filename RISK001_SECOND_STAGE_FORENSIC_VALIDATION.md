# RISK-001 — SECOND-STAGE FORENSIC VALIDATION & COMPLETE GIT REFERENCE INVENTORY

**Date:** 2026-12-20  
**Repository:** `D:\Sovra` (remote `origin` → `https://github.com/ewanbabu36-cell/sovra.git`)  
**RISK-001 Status:** **OPEN — NOT CLOSED** (history cleanup, credential invalidation across tracked `chain/genesis.json`, and independent post-remediation verification have **NOT** been executed).  
**Irreversible Operations Performed:** **NONE** (no `git filter-repo`, no force-push, no validator rotation, no genesis edit, no cleanup on `D:\Sovra`).

---

## 1. Executive Summary of Second-Stage Discoveries

| Discovery | Classification | Status |
|---|---|---|
| Exact blob lineage: 1 `A` commit (`9bc310b`) + 2 `D` commits (`50b9c46`, `c40011b`) across **5 unique Git blobs** | **Verified** | Confirmed via `git log --all --full-history` & `git rev-list --objects --all` |
| **`refs/original/refs/heads/test-scrub-verification` (`2f3e017`)** locally pins `9bc310b` (leftover from prior rewrite) | **Verified** | Must be deleted before/during mirror cleanup |
| **`recovery/history-remediation-phase15-3` (`a6436d3`, local + `origin`)** does **NOT** contain `9bc310b` | **Verified** | Clean alternate lineage already exists |
| **CRITICAL:** `chain/genesis.json` (tracked in `HEAD`!) embeds **`4-of-5`** compromised `9bc310b` pubkeys inside `governance_params.security_council.members` (Seats 1–4, threshold `3-of-5`) | **Verified** | Immediate governance takeover if `chain/genesis.json` is ever deployed (see `RISK001_VALIDATOR_CORRELATION_REPORT.md`) |
| `chain/scripts/scrub-compromised-keys-history.ps1` lacked `python -m git_filter_repo` fallback (CLI absent on Windows `PATH`, Python module `2.47.0` present) & exit-code doc header | **Verified & Fixed** | Automated tests `3/3 PASS` (`risk001-scrub-script.test.ts`) |
| Unreachable objects: `1` unreachable blob (`e69de29bb2d1d6434b8b29ae775ad8c2e48c5391` — empty file blob, **not** a key blob); `0` unreachable commits/trees | **Verified** | Zero compromised blobs are dangling locally |
| GitHub PR refs (`refs/pull/*`), forks, CI artifact caches, and dangling remote packs | **Not verified** | Requires GitHub Admin API / GitHub Support after force-push |

---

## 2. Exact Compromised Blob Inventory (Zero Private Keys Printed)

| Path | Git Blob SHA-1 | Added (`A`) | Deleted (`D`) | Other Paths Sharing Blob? |
|---|---|---|---|---|
| `chain/mytestnet/node0/validator-0.key.json` | `98a9f734a474c030915317d2b9fbe08b11f35497` | `9bc310b` (`2026-10-16T07:44:14+05:30`) | `50b9c46`, `c40011b` | **No** (verified via `git rev-list --objects --all`) |
| `chain/mytestnet/node1/validator-1.key.json` | `fe9beee8175b2145666b6e0c93d990101604f866` | `9bc310b` | `50b9c46`, `c40011b` | **No** |
| `chain/mytestnet/node2/validator-2.key.json` | `bbb9aba2ec0d45d1e6d237c31064adc18ce14a72` | `9bc310b` | `50b9c46`, `c40011b` | **No** |
| `chain/mytestnet/node3/validator-3.key.json` | `672c30160f34ffe5762ccef25cee40c2854f29a9` | `9bc310b` | `50b9c46`, `c40011b` | **No** |
| `chain/mytestnet/node4/validator.key.json` | `a21281d32267e9fe08aadf1510f55fd63513dcca` | `9bc310b` | `50b9c46`, `c40011b` | **No** |

Search for any other `*validator*key*`, `*.key.json`, `chain/**/*.key`, or `*priv_validator_key*` across ALL commits returned only those 5 paths (plus benign `phase14-validator-key-security-evidence.json` and `scripts/phase14-rotate-validator-keys.ts`).

---

## 3. Complete Git Reference Exposure Inventory (Confirmed vs. Inferred)

### A. Local Branches (`refs/heads/*`, 15 total)
| Branch | Tip SHA | Contains `9bc310b`? | Contains `c40011b`? | Contains `50b9c46`? | Evidence Class |
|---|---|---|---|---|---|
| `main` | `e91d5dc6` | **YES** | **YES** | NO | Confirmed (`Verified`) |
| `phase1-baseline-branch` | `c7451959` | **YES** | **YES** | NO | Confirmed (`Verified`) |
| `phase8/security-certification` | `e91d5dc6` | **YES** | **YES** | NO | Confirmed (`Verified`) |
| `recovery/history-remediation-phase15-3` | `a6436d32` | **NO** | **NO** | **NO** | Confirmed Clean (`Verified`) |
| `remediation/critical-security-hardening` | `26beab55` | **YES** | NO | NO | Confirmed (`Verified`) |
| `remediation/p0-p1-stability-hardening` | `dc0ab30e` | **YES** | NO | NO | Confirmed (`Verified`) |
| `remediation/p0-phase2-security-hardening` | `c433114d` | **YES** | NO | NO | Confirmed (`Verified`) |
| `remediation/p0-phase3-final-hardening` | `9fc24f64` | **YES** | NO | NO | Confirmed (`Verified`) |
| `remediation/p0-phase3.1-hmac-and-regression` | `659c1d85` | **YES** | NO | NO | Confirmed (`Verified`) |
| `remediation/p0-phase3.3-defect-remediation` | `b6dd8bed` | **YES** | NO | NO | Confirmed (`Verified`) |
| `remediation/p0-phase3.5-security-remediation` | `a366780f` | **YES** | NO | NO | Confirmed (`Verified`) |
| `remediation/p0-phase3.6-csp-and-eviction-remediation` | `f13c3403` | **YES** | NO | NO | Confirmed (`Verified`) |
| `remediation/p0-phase3.8-admin-csp-remediation` | `520f3271` | **YES** | NO | NO | Confirmed (`Verified`) |
| `remediation/p0-phase4.0-database-modernization` | `b60065f8` | **YES** | NO | NO | Confirmed (`Verified`) |
| `test-scrub-verification` | `aa327cb7` | **YES** | NO | **YES** | Confirmed (`Verified`) |

### B. Remote-Tracking Branches (`refs/remotes/origin/*`, 13 + `HEAD`)
- **Exposed (`12` + `HEAD`):** `origin/HEAD`, `origin/main`, and all 10 `origin/remediation/*` branches contain `9bc310b` (**Confirmed `Verified`**; `origin/main` also contains `c40011b`).
- **Clean (`1`):** `origin/recovery/history-remediation-phase15-3` (`a6436d32`) does **NOT** contain `9bc310b` (**Confirmed `Verified`**).

### C. Tags (`refs/tags/*`, 7 total — ALL contain `9bc310b`!)
| Tag | Object Type | Target SHA (Peeled) | Contains `9bc310b`? | Contains `c40011b`? |
|---|---|---|---|---|
| `audit-pqc-zk-baseline` | lightweight (`commit`) | `e9fd8d85` | **YES** | **YES** |
| `backup/dc0ab30-pre-phase2` | lightweight (`commit`) | `dc0ab30e` | **YES** | NO |
| `baseline-god-level-audit` | lightweight (`commit`) | `7c5461fc` | **YES** | **YES** |
| `phase1-baseline-start` | lightweight (`commit`) | `c7451959` | **YES** | **YES** |
| `phase1-remediation-complete` | lightweight (`commit`) | `e9fd8d85` | **YES** | **YES** |
| `pre-remediation-phase2` | **annotated (`tag`)** | `c04fa2ab` → `e9fd8d85` | **YES** | **YES** |
| `pre-remediation-phase3` | **annotated (`tag`)** | `4066f82f` → `e0953d4` | **YES** | **YES** |

### D. Other Refs, Objects & Inaccessible Surfaces
| Surface | Result | Status |
|---|---|---|
| `refs/original/refs/heads/test-scrub-verification` (`2f3e017f`) | **CONTAINS `9bc310b`!** Leftover local rewrite backup ref | **Verified — Must delete during cleanup** |
| `refs/notes/*` | None (`NOTES_EXIT=0`, empty) | **Verified Clean** |
| `refs/replace/*` | None | **Verified Clean** |
| `git stash list` | Empty | **Verified Clean** |
| `git worktree list` | Single worktree (`D:/Sovra`) | **Verified Clean** |
| Local `reflog` | `812` entries present (retains old SHAs until `git reflog expire --expire=now --all && git gc --prune=now`) | **Verified** |
| `refs/pull/*` on GitHub | Not fetched locally | **Not verified (Inferred exposure if PRs referenced `9bc310b` or `remediation/*`)** |
| Forks, CI logs, developer clones, backups | External to local repo | **Not verified (Inferred permanent exposure — keys MUST be treated as permanently burned!)** |
