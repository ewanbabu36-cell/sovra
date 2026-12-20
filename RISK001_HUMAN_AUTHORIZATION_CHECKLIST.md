# RISK-001 — HUMAN AUTHORIZATION CHECKLIST & BLAST-RADIUS BRIEFING

**Date:** 2026-12-20  
**Current Status:** **OPEN — AWAITING EXPLICIT HUMAN AUTHORIZATION**  
**Rule:** Do **NOT** mark `RISK-001` `CLOSED` until history cleanup, `chain/genesis.json` Security Council key replacement, key invalidation, and independent post-remediation verification ALL succeed.

---

## 1. Plain-Language Impact & Blast Radius Summary

- **What leaked:** `5` local/testnet Ed25519 plaintext validator key JSON files (`node0..4`) added in `9bc310b` (deleted in `50b9c46`/`c40011b`).
- **Active Mainnet Risk Discovered in Stage 2:**
  - `chain/sovra-mainnet-node/genesis.json`: **0 matches (Clean)**.
  - **Root `chain/genesis.json` (tracked in `HEAD`!):** **Seats 1–4 of its `3-of-5` Security Council use 4 compromised `9bc310b` keys!** (Instant governance compromise if ever deployed!)
  - Local untracked `chain/mytestnet/node0..4/keyring/` & `signer0/keyring/`: encrypted copies of the same 5 burned keys.
- **Git Blast Radius:** Rewriting `9bc310b` changes **every commit SHA from `9bc310b` onward** across:
  - **14 local branches** (all except clean `recovery/history-remediation-phase15-3`)
  - **12 remote branches** (`origin/main` + `10` `origin/remediation/*` + `origin/HEAD`)
  - **7 Git tags** (`5` lightweight + `2` annotated)
  - **`1` local backup ref** (`refs/original/refs/heads/test-scrub-verification`)
  - Every developer clone, open PR, CI cache, and fork becomes diverged and **must re-clone fresh**.
- **Expected Downtime:**
  - GitHub write-freeze window: **~30–60 minutes** (rewrite itself took `1.08s` in synthetic drill; coordination + force-push + verification + re-enabling branch protections takes the rest).
  - Running validator/app downtime: **0 minutes** if no production mainnet is live yet; if any staging/testnet cluster runs `mytestnet` keys, expect **full testnet reset/re-genesis**.

---

## 2. Backup & Rollback Strategy (Before Touching `origin`)

1. Create encrypted offline bundle: `git bundle create sovra-pre-scrub.bundle --all` + verify SHA-256 & store in offline vault (never commit).
2. Capture `git show-ref > refs-before.txt` and `gitleaks` baseline JSON.
3. Snapshot GitHub repo settings (branch protection rules, required checks, webhooks) so they are restored identically post-push.
4. **Rollback:** If push or CI verification fails during the freeze window, restore refs from `sovra-pre-scrub.bundle` (`git push --force` original refs from vault) and re-enable branch protections.

---

## 3. Pre-Approval Verification Matrix

| Gate | Status | Notes |
|---|---|---|
| Complete Git ref & blob inventory (local, remote, tags, notes, stash, `refs/original`) | **Verified** | See `RISK001_SECOND_STAGE_FORENSIC_VALIDATION.md` |
| `refs/pull/*`, forks, CI logs, third-party clones | **Not verified** | Requires GitHub Admin / Support post-push |
| `scrub-compromised-keys-history.ps1` reviewed + `python -m git_filter_repo` fallback + tests | **Verified** | `3/3 PASS` (`risk001-scrub-script.test.ts`) |
| Disposable synthetic `git-filter-repo` rewrite drill | **Verified** | `0` hits, `0` secret blobs, unrelated files & tags preserved |
| Root `chain/genesis.json` Security Council key correlation | **Failed (Active Risk!)** | Seats 1–4 = compromised `9bc310b` keys (`4-of-5` > `3-of-5`) |
| `chain/sovra-mainnet-node/genesis.json` correlation | **Verified Clean** | `0` hits, but `config.json` mismatches (`sovra-mainnet-seed`) |
| `RISK-009` (`scripts/dev-server.ts:46022`) triage | **Verified False Positive** | W3C `did:key` spec example public DID; removed in `HEAD` |
| HSM NIST CMVP certificates & `tmkms` vs `PKCS#11` matrix | **Verified** | Wire-protocol check (`remote.go` JSON vs `tmkms`) **Not verified** |
| Real GitHub branch protection lift + force-push + Support GC purge | **Blocked (Awaiting Auth)** | Requires explicit human owner approval |
| Offline 4-org FIPS HSM genesis ceremony (new validators + 5 Council keys) | **Blocked (Awaiting Auth/HW)** | Requires HSM procurement & 4 operators |

---

## 4. Explicit Operator Authorization Sign-Off (Check All Before Executing)

- [ ] **Approval 1 — History Rewrite:** Authorize `git-filter-repo` on mirror clone + deleting `refs/original/*` + force-pushing all 12 exposed `origin/*` branches & 7 tags + GitHub Support purge ticket.
- [ ] **Approval 2 — Freeze & Re-Clone Notice:** Confirm repo write freeze scheduled and all contributors notified to re-clone fresh (delete old clones).
- [ ] **Approval 3 — Genesis & Key Quarantine:** Authorize replacing root `chain/genesis.json` (removing compromised Security Council Seats 1–4!), archiving `chain/genesis-phase2-public.json`, deleting `chain/mytestnet/node0..4/keyring/` & `signer0/keyring/` once testnet is torn down, and adding a CI preflight ban on all 5 compromised `pubSha256Fp16` fingerprints.
- [ ] **Approval 4 — HSM & Wire-Protocol Choice:** Select **YubiHSM 2 FIPS (`#5302`)** vs **AWS CloudHSM (`#4703`) / Thales Luna K7 (`#4684`) / Utimaco (`#5223`)** via Sovra CGo `-tags pkcs11` (and confirm `remote.go` JSON vs `tmkms` wire protocol compatibility before buying hardware).
- [ ] **Approval 5 — Post-Remediation Closure Gate:** Assign independent verifier to confirm fresh-clone `scrub-compromised-keys-history.ps1` exits `0`, `gitleaks` reports `0` validator keys, and live genesis SHA-256 contains `0` compromised fingerprints **before** marking `RISK-001` `CLOSED`.

**Owner Signature:** `___________________________` | **Date / UTC:** `____________________`
