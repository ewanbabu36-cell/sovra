# RISK-001 — HSM REPLACEMENT & SIGNER VERIFICATION REPORT

**Date:** 2026-12-20  
**Hardware HSM Tests Executed?** **NO** (zero physical HSM, SoftHSM2, or cloud HSM account available locally).  
**Honesty Rule Applied:** Software/unit Go tests in `chain/privval` are classified strictly as **Software Unit PASS** — **NOT** hardware HSM PASS.

---

## 1. Task D Requirement Status

| # | Requirement | Status | Evidence / Blocker |
|---|---|---|---|
| D.1 | Verify actual HSM vendor capabilities & NIST CMVP certs | **PASS** | Verified via `csrc.nist.gov`: **YubiHSM 2 FIPS** `#5302` (140-3 L3, fw `2.4.1`), **AWS CloudHSM `hsm2m.medium`** `#4703` (140-3 L3), **Thales Luna K7** `#4684` (140-3 L3, fw `7.8.4/7.8.5`), **Utimaco `u.trust Anchor`** `#5223` (140-3 L3). See `RISK001_HSM_COMPATIBILITY_MATRIX.md`. |
| D.2 | Verify Ed25519 support | **PASS (Docs)** / **NOT VERIFIED (HW)** | All 4 vendors document Ed25519; verify FIPS-mode flag on AWS CloudHSM SDK 5 and EdDSA SKU on Utimaco prior to purchase. |
| D.3 | Verify PKCS#11 compatibility | **PARTIAL** | Vendor PKCS#11 libs exist; Sovra `chain/privval/hsm_pkcs11_cgo.go` exists, **BLOCKED locally** (missing `gcc`, `pkg-config`, `softhsm2` / vendor `.so`). |
| D.4 | Verify non-extractable key support | **PASS (Docs)** / **NOT VERIFIED (HW)** | `CKA_EXTRACTABLE=CK_FALSE` documented across YubiHSM2/AWS CloudHSM/Thales/Utimaco; note Thales rejects explicit `CKA_SENSITIVE=false`. |
| D.5 | Verify TMKMS integration | **PARTIAL / GAP** | Standard `iqlusioninc/tmkms` natively supports **`--features=yubihsm`** ONLY (not generic PKCS#11 for AWS/Thales/Utimaco). Wire protocol compatibility (`chain/privval/remote.go` JSON-lines vs `tmkms` SecretConnection) is **NOT VERIFIED**. |
| D.6 | Test signing & verification | **PASS (Software Unit)** / **BLOCKED (HW)** | `go test -v -count=1 ./privval` → **`8/8 PASS` (`1.657s`)**: `TestRemotePrivValidator_EndToEnd`, `TestCloudHSMBackend_SessionAndSigning`, `TestPKCS11HardwareBackend_LifecycleAndAuditLogging`, `TestRemotePrivValidator_AuthTokenEnforcement`, `TestRemotePrivValidator_MutualTLS_And_StrictEnforcement`, `TestPKCS11HardwareBackend_FailClosedAndRemoteKMSDispatch` (development mock / mTLS socket only!). |
| D.7 | Test high-water persistence | **PASS (Software Unit)** / **BLOCKED (HW)** | `chain/privval/hsm.go:342-345` persists `LastSignedState` **before** hardware delegation (`persistLastSignedState`); real HSM crash-recovery drill **BLOCKED** pending HW/SoftHSM2. |
| D.8 | Test double-sign prevention | **PASS (Software Unit)** / **BLOCKED (HW)** | `hsm.go:338-341` vetoes conflicting height/round/step votes (`REJECTED_DOUBLE_SIGN`) and records hash-chained audit entry; hardware-backed veto **BLOCKED**. |
| D.9 | Document recovery & operator authorization | **PASS (Procedure)** | Multi-operator split-custody backup, M-of-N Security Officer quorum, FIPS initialization, zero-export audit log, and `last_signed_state.json` immutable persistence documented below. |

---

## 2. Recovery & Operator Authorization Protocol
- **Dual-Control Initialization:** Minimum 2 Security Officers (CO/SO + CU/Crypto User) present to initialize HSM PINs/auth keys, enable FIPS-approved mode, and set `CKA_EXTRACTABLE=CK_FALSE`.
- **Fail-Closed Runtime:** `SOVRA_ENV=production` in `chain/privval/hsm.go:231-233` forbids unconfigured software signing; `SOVRA_PRIVVAL_TLS_REQUIRED=true` in `remote.go:38` blocks plaintext non-loopback `tcp://`.
- **High-Water Recovery:** Store `last_signed_state.json` on replicated durable storage (`fsync`); after host replacement, **never** start validator at height `0` without advancing high-water mark past last finalized block height to prevent slashing.
