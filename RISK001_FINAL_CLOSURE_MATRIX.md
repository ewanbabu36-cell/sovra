# RISK-001 — FINAL CLOSURE MATRIX

**Date:** 2026-12-20  
**Overall `RISK-001` Status:** **OPEN (NOT CLOSED)**  
*(By rule, `RISK-001` cannot be marked `CLOSED` until actual Git history cleanup, remote/GitHub Support cleanup, compromised key invalidation across `chain/genesis.json` & local keystores, real HSM replacement verification, and independent post-cleanup verification have ALL passed.)*

---

| Workstream | Requirement | Status | Reproducible Evidence / Blocker |
|---|---|---|---|
| **Task A** | All 5 historical paths verified & scrub script fixed | **PASS** | `scrub-compromised-keys-history.ps1` + `risk001-scrub-script.test.ts` (`3/3 PASS`) |
| **Task A** | Encrypted offline backup & restore procedure drilled | **PASS** | AES-256-GCM + `scrypt` `git bundle` drill (`14,322,403` B, `SHA256_MATCH=True`, `RESTORED_REFS=36`) |
| **Task A** | Disposable `git-filter-repo` rewrite preserving branches/tags | **PASS** | `GFR_EXIT=0` (`1.08s`), `0` secret blobs, all branches/tags/files intact |
| **Task A** | Actual `D:\Sovra` Git history rewrite | **BLOCKED** | Awaiting explicit human authorization (write freeze + bundle vaulting) |
| **Task B** | Live remote ref & PR ref inventory (`git ls-remote origin`) | **PASS** | 12 exposed branches, 1 clean branch (`recovery/history-remediation-phase15-3`), 7 tags, 0 PR refs returned |
| **Task B** | Maintenance plan, Support ticket, clean-clone runbook | **PASS** | Documented in `RISK001_REMOTE_CLEANUP_PLAN.md` |
| **Task B** | Force-push & GitHub Support GC purge | **BLOCKED** | Awaiting explicit human authorization |
| **Task C** | Running local node process check | **PASS** | `0` local `sovrad`/`tmkms`/HSM processes running |
| **Task C** | Automated Go + TS denylist & CI gate implemented | **PASS** | `chain/privval/compromised_denylist.go` (`8/8` Go PASS), `check-compromised-validator-keys.ts` (`4/4` TS PASS), wired in `.github/workflows/ci.yml` |
| **Task C** | `chain/sovra-mainnet-node/genesis.json` clean | **PASS** | `0` compromised key/address hits (validators + Security Council) |
| **Task C** | Root `chain/genesis.json`, `genesis-phase2-public.json` & `mytestnet` keystores invalidated | **FAIL** | **`69` compromised refs remain** (incl. **4-of-5 Security Council keys** in tracked `chain/genesis.json` + `config.json` mismatch!) — awaiting owner approval to rotate/dispose |
| **Task C** | External deployed node verification | **NOT VERIFIED** | External hosts inaccessible from this workstation |
| **Task D** | HSM vendor NIST CMVP certs, Ed25519, PKCS#11, `tmkms` gap audit | **PASS** | `#5302` YubiHSM2, `#4703` AWS CloudHSM, `#4684` Thales Luna K7, `#5223` Utimaco; `tmkms` generic PKCS#11 gap documented |
| **Task D** | Software signer / mTLS / fail-closed / double-sign unit tests | **PASS** | `go test -v -count=1 ./privval` **`8/8 PASS`** (software only — NOT hardware HSM!) |
| **Task D** | Physical FIPS HSM / SoftHSM2 CGo signing & `remote.go`↔`tmkms` wire compat | **BLOCKED / NOT VERIFIED** | Requires HSM hardware / Linux CGo `softhsm2` runner & wire-protocol verification |
| **Task E** | Pre-cleanup independent test suite & CLI scanners | **PASS** | All reproducible scripts & tests executed and logged |
| **Task E** | Post-cleanup independent verification & external sign-off | **BLOCKED** | Cannot run until Tasks A–D execute with owner approval |

---

## Remaining Human Decisions Required to Close `RISK-001`
1. Approve & schedule the GitHub maintenance window for `git-filter-repo` rewrite + `refs/original/*` deletion + force-push + GitHub Support GC ticket.
2. Approve replacing root `chain/genesis.json` (rotating Security Council Seats 1–4 + fixing `sovra-mainnet-seed` config mismatch), archiving `chain/genesis-phase2-public.json`, and disposing `chain/mytestnet/**/keyring/*.keystore`.
3. Select target FIPS 140-3 HSM architecture (**YubiHSM 2 FIPS `#5302`** vs **CGo `-tags pkcs11`** on CloudHSM `#4703` / Luna `#4684` / Utimaco `#5223`), run the `l1-pkcs11-softhsm2` CI job + hardware genesis ceremony, and execute post-cleanup verification to flip `RISK-001` to **CLOSED**.
