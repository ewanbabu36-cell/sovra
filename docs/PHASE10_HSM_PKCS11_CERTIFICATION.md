# PHASE 10.4 — HSM & PKCS#11 Key Management Certification

**Timestamp:** 2026-12-15  
**Scope:** [chain/privval/hsm.go](file:///d:/Sovra/chain/privval/hsm.go), [chain/privval/hsm_pkcs11_cgo.go](file:///d:/Sovra/chain/privval/hsm_pkcs11_cgo.go), [chain/privval/signer_server.go](file:///d:/Sovra/chain/privval/signer_server.go), [chain/privval/remote.go](file:///d:/Sovra/chain/privval/remote.go), [chain/x/auth/keystore.go](file:///d:/Sovra/chain/x/auth/keystore.go)

---

## 1. Local Code Audit, Hardening & Go Test Results

| Control Area | Verification Evidence | Classification |
| :--- | :--- | :---: |
| Fail-closed hardware init (`hsm.go:147-226`) | `NewPKCS11HardwareBackend` fails closed if `LibraryPath` is set without compiled `-tags pkcs11` CGo driver or `TMKMS_ADDRESS`, and forbids `SOVRA_ENV=production` without hardware config (`TestPKCS11HardwareBackend_FailClosedAndRemoteKMSDispatch` **PASS**) | **PASS** |
| CGo OASIS PKCS#11 Binding Review (`hsm_pkcs11_cgo.go`) | Audited `dlopen`/`dlsym("C_GetFunctionList")`, `C_Initialize`, `C_OpenSession`, `C_Login`, `C_FindObjects*`, `C_GetAttributeValue(CKA_EC_POINT)`, and `C_SignInit(CKM_EDDSA_NATIVE)/C_Sign` slot layout against PKCS#11 v2.40/v3.0 | **PASS (Static Inspection)** |
| TLS Remote KMS / TMKMS Socket Dispatch & Audit Chain (`hsm.go:66-126, 288-369`) | Verified `NewRemotePrivValidatorTLS`, HMAC `auth_token` comparison (`hmac.Equal`), Ed25519 signature re-verification before returning, chained SHA-256 `SigningAuditLogger`, and `Close()` zeroing `UserPIN`/`RemoteAuthToken` | **PASS** |
| **NEW Fix (`P10-DEF-016`)** Persistent HSM High-Water Mark (`hsm.go:49, 177, 327-339`) | Added durable `PKCS11Config.StateFilePath` loaded on backend initialization and atomically written (`0600`) prior to every hardware vote delegation (`persistLastSignedState`). Added crash-restart equivocation test in `privval_test.go` -> `1.686s` **PASS** | **PASS** |
| **NEW Fix (`P10-DEF-017`)** Constant-Time Keystore MAC (`x/auth/keystore.go:171`) | Replaced string inequality on SHA-256 MAC with `subtle.ConstantTimeCompare` alongside Scrypt (`N=32768, r=8, p=1`) + AES-256-GCM + AAD (`x/auth` **PASS**) | **PASS** |
| Linux SoftHSM2 CI Test Harness | Authored [scripts/infra/test-softhsm2-pkcs11.sh](file:///d:/Sovra/scripts/infra/test-softhsm2-pkcs11.sh) automating token init, `pkcs11-tool` Ed25519 keygen, and `CGO_ENABLED=1 go test -tags pkcs11 ./privval/...` | **PASS (Harness Prepared)** |

---

## 2. Environment-Blocked PKCS#11 Hardware Gates (`BLOCKED`)

| Gate | Blocker on Host | Classification | Required CI / Hardware Evidence |
| :--- | :--- | :---: | :--- |
| Compile `hsm_pkcs11_cgo.go` (`-tags pkcs11`) | `gcc` (`CGO_ENABLED=1`) is `MISSING` on Windows & WSL Ubuntu | **BLOCKED** | Linux runner executing `scripts/infra/test-softhsm2-pkcs11.sh` |
| SoftHSM2 Token, Slot, PIN, Ed25519 Signing & Hardware Disconnect Recovery | `softhsm2-util` & `pkcs11-tool` are `MISSING` locally | **BLOCKED** | Dedicated Linux Ubuntu CI job (`softhsm2` for software PKCS#11 integration; separate YubiHSM2/CloudHSM/TMKMS physical HSM qualification in staging; SoftHSM2 is software-only test simulation, NOT FIPS 140-2/3 hardware proof) |
