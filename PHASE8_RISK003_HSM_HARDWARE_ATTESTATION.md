# PHASE 8 — RISK-003: HSM, HARDWARE SIGNING & MOBILE ATTESTATION

**Date:** 2026-12-20  
**Scope:** Go L1 PKCS#11 / TMKMS hardware signer, Android Kotlin hardware keystore & Play Integrity & SPKI pinning, iOS Swift Secure Enclave & App Attest & SPKI pinning.  
**Honesty Rule Applied:** Zero simulated hardware, zero fake attestation results, zero claimed device executions.

---

## 1. Go L1 Hardware Signer Code Audit (`chain/privval/`)

| File | Verified Control | Status |
|---|---|---|
| `chain/privval/hsm.go` | `NewPKCS11HardwareBackend` (`L151-247`): (1) uses native CGo driver (`-tags pkcs11`) if `LibraryPath != ""`; (2) connects via `NewRemotePrivValidatorTLS` to `RemoteKMSAddr`/`TMKMS_ADDRESS`; (3) fails closed if `LibraryPath != ""` without CGo driver; (4) **fails closed when `SOVRA_ENV=production` without `LibraryPath` or `TMKMS_ADDRESS` (`L231-233`)**. | Code verified |
| `chain/privval/hsm.go` | `SignConsensusVote` (`L329-384`): persists double-signing high-water mark (`persistLastSignedState`) **before** delegating to hardware signer; verifies returned Ed25519 signature against `p.publicKey`; appends SHA-256 hash-chained `SigningAuditLogger` entry. | Code verified |
| `chain/privval/hsm.go:193` | `if cfg.RequireFIPS && strings.HasPrefix(remoteAddr, "tcp://") && !IsLoopbackSocketAddr(remoteAddr)` — relies on `NewRemotePrivValidatorTLS` (`remote.go:38`) for non-FIPS TLS enforcement. | Minor defense-in-depth note: check `IsPrivvalTLSRequired()` cleanly in both layers (already enforced in `remote.go:38`) |
| `chain/privval/remote.go:38` | Rejects plaintext non-loopback `tcp://` when `IsPrivvalTLSRequired()` is true and `tlsConfig == nil`. | Code verified |
| `chain/privval/signer_server.go:19-34` | Bounds incoming JSON-line frames to `maxPrivvalRequestBytes = 256 * 1024` (prevents OOM DoS). | Code verified |
| `chain/privval/hsm_pkcs11_cgo.go` & `scripts/infra/test-softhsm2-pkcs11.sh` | Real CGo PKCS#11 integration test script present; CI job `l1-pkcs11-softhsm2` in `.github/workflows/ci.yml:120-131`. | **BLOCKED locally** (missing `gcc`, `pkg-config`, `softhsm2-util` in WSL2 & Windows) |

---

## 2. iOS Native Security Code Audit (`apps/sovra-mobile/ios/SovraMobile/`)

| Module | Verified Control | Findings | Status |
|---|---|---|---|
| `SovraKeychainEnclave.swift` | Uses `kSecAttrTokenIDSecureEnclave`, `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`, ACL `[.privateKeyUsage, .biometryCurrentSet]`, P-256 ECDSA hardware key. | Zero software fallback on missing Secure Enclave | Code verified; `xcodebuild` **BLOCKED** (no macOS) |
| `SovraAppAttestModule.swift` | Uses `DCAppAttestService.shared`, SHA-256 binds server challenge nonce, rejects with `ERR_APP_ATTEST_UNSUPPORTED` when hardware unavailable (zero simulator bypass). | Clean fail-closed implementation | Code verified; `xcodebuild` + physical iPhone **BLOCKED** |
| `SovraTlsPinningDelegate.swift` | Ephemeral `URLSession`, `TLSv12+` minimum, disables cookies, blocks HTTP redirects (`completionHandler(nil)` prevents downgrade stripping pins), validates `SecTrustEvaluateWithError` chain trust before SPKI SHA-256 leaf/chain match (ECDSA P-256/384/521 + dynamic RSA 2048/3072/4096). Empty pins allowed only for `127.0.0.1`/`localhost`; fails closed otherwise. | Consider raising `tlsMinimumSupportedProtocolVersion` to `.TLSv13` once all CDN/relay edges confirm TLS 1.3 | Code verified; physical/sim test **BLOCKED** |
| `SovraCallKitBridge.swift` | Present in iOS target. | Not runtime-verified | **NOT VERIFIED** |

---

## 3. Android Native Security Code Audit (`apps/sovra-mobile/android/`)

| Module | Verified Control | Findings | Status |
|---|---|---|---|
| `network_security_config.xml` | `base-config cleartextTrafficPermitted="false"`, trusts system CAs only. Permits cleartext strictly for `localhost`, `127.0.0.1`, `10.0.2.2`. | Move `10.0.2.2` (emulator host alias) into `src/debug/res/xml/network_security_config.xml` for cleaner release separation | Code verified |
| `SovraHttpBridge.kt` | Parses `BuildConfig.SOVRA_TLS_SPKI_PINS` into `CertificatePinner` (hex or Base64 SPKI SHA-256); routes `.onion` fail-closed through local Tor SOCKS5. | Needs physical device test with spoofed CA certificate | Code verified; instrumentation **BLOCKED** |
| `SovraHardwareKeystore.kt` & `SovraPlayIntegrityModule.kt` | Hardware Keystore / StrongBox + Play Integrity API bridge present. | `adb devices` reported **`0` devices attached**; `gradle` absent on Windows `PATH` | **BLOCKED** (no Android device/emulator) |

---

## 4. Hardware & Platform Verification Matrix

| Gate | Status | Blocker | Required Evidence to Close |
|---|---|---|---|
| SoftHSM2 CGo `-tags pkcs11` compile + sign/veto test | **BLOCKED** | `gcc`, `pkg-config`, `softhsm2` missing on Windows & WSL2 | GitHub Actions `l1-pkcs11-softhsm2` green log |
| Production FIPS 140-3 HSM / CloudHSM / YubiHSM2 | **NOT VERIFIED** | No physical HSM or cloud HSM account | Vendor attestation + ceremony sign-off + double-sign veto test |
| iOS `xcodebuild test` (Secure Enclave, App Attest, Pinning) | **BLOCKED** | macOS runner & Xcode unavailable | `macos-latest` CI log + TestFlight real-device attestation check |
| Android Instrumentation (BiometricPrompt, Play Integrity, Pinning) | **BLOCKED** | `0` devices on `adb`; no physical Android device/Play Console app ID | `connectedAndroidTest` green log + real Play Integrity verdict |
