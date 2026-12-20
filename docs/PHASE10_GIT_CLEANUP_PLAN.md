# PHASE 10.1 — Controlled Git History Cleanup Plan

**Objective:** Permanently purge historical `validator*.key.json` blobs introduced in `9bc310b` from all Git history before any public mirror, open-source publication, or mainnet launch, without risking loss of Phase 9/10 uncommitted or committed work.

---

## 1. Pre-Conditions (Release Freeze)

1. Commit and merge all reviewed Phase 9/10 remediation work onto `main`.
2. Verify CI green on `main`.
3. Announce mandatory collaborator freeze on `github.com/ewanbabu36-cell/sovra.git` across all 27 branches and 7 tags (`audit-pqc-zk-baseline`, `backup/dc0ab30-pre-phase2`, `baseline-god-level-audit`, `phase1-baseline-start`, `phase1-remediation-complete`, `pre-remediation-phase2`, `pre-remediation-phase3`).
4. Provision `git-filter-repo` (`>= 2.38`) and `gitleaks` on a clean Linux/macOS operator workstation.

## 2. Recovery Point & Rewrite Procedure

Execute [scripts/security/git-history-purge.sh](file:///d:/Sovra/scripts/security/git-history-purge.sh):

1. Inspect dry-run output (`bash scripts/security/git-history-purge.sh`) confirming `9bc310b` ref reachability and target paths.
2. Clone a fresh `--mirror` copy of the repository alongside a verified offline recovery bundle (`git bundle create ... --all && git bundle verify ...`).
3. Run `bash scripts/security/git-history-purge.sh --execute` on the mirror clone to remove:
   - `chain/mytestnet/node0/validator-0.key.json`
   - `chain/mytestnet/node1/validator-1.key.json`
   - `chain/mytestnet/node2/validator-2.key.json`
   - `chain/mytestnet/node3/validator-3.key.json`
   - `chain/mytestnet/node4/validator.key.json`
4. Decide whether obsolete historical tags/branches (`backup/dc0ab30-pre-phase2`, legacy `remediation/*`) should be archived offline and deleted on `origin` or rewritten and force-pushed cleanly.

## 3. Independent Post-Purge Verification

1. `git log --all --oneline -- '*.key.json' '*.pem' '*.key' '.env'` must return **empty**.
2. `git show 9bc310b` must either resolve to its rewritten commit ID without validator keys or fail as unreachable after GC (`git reflog expire --expire=now --all && git gc --prune=now --aggressive`).
3. `gitleaks git . --config .gitleaks.toml --redact` must report **0** new/unallowlisted key leaks.
4. Confirm GitHub pull-request / cache garbage collection by contacting GitHub Support if orphaned SHA refs are cached server-side after force-push.
5. Regenerate `chain/mytestnet` keys if testnet remains exposed to untrusted peers (treat all addresses in `9bc310b` as permanently compromised).
