# PHASE 10.5 — Mobile Security Audit

**Timestamp:** 2026-12-15  
**Scope:** Mobile JS/TS (`apps/sovra-mobile/src/`), Android Kotlin (`apps/sovra-mobile/android/`), iOS Swift/Obj-C (`apps/sovra-mobile/ios/SovraMobile/`)

---

## 1. Security Control Assessment

| Control | Implementation & Evidence | Status |
| :--- | :--- | :---: |
| Embedded secrets / private keys | `sovra-release-key.jks` deleted from disk; `eas.json` uses env substitutions; `SovraPlayIntegrityModule.kt` & `SovraAppAttestModule.swift` fail closed offline; 0 API/signing keys in assets | **PASS** |
| Source-map suppression | `MAP_COUNT=0` across `apps/sovra-mobile/dist/` & `android/app/src/main/assets/` | **PASS** |
| Hardware keystore gating | Android StrongBox/TEE + `.setUserAuthenticationRequired(true)` (`BiometricPrompt` CryptoObject); iOS Secure Enclave + `.biometryCurrentSet` | **PASS (Static + JVM; Hardware BLOCKED)** |
| TLS pinning & MITM prevention | Android `OkHttp CertificatePinner` + `followSslRedirects(false)` (`SovraHttpBridge.kt`); iOS `SovraTlsPinningDelegate.swift` multi-curve/chain SPKI matching + redirect denial (`P10-DEF-015` fixed) | **PASS (Static + JVM; Live MITM Test BLOCKED)** |
| Release build guardrails | Android Gradle enforces keystore, `SOVRA_TLS_SPKI_PINS`, and `SOVRA_CLOUD_PROJECT_NUMBER` on release tasks (`P10-DEF-014` fixed) | **PASS** |
| Hardcoded mock balances/UI cleanup | Live API bindings verified cleanly (`72/72` mobile Vitest tests PASS) | **PASS** |

## 2. Remaining Mobile Store Prerequisites

1. Run Linux CI/staging Android API 36 emulator & physical hardware instrumentation tests (`BiometricPrompt`, Play Integrity, TLS pin rejection).
2. Run `macos-latest` `xcrun swiftc` typecheck, XCTest, and archive verification on Apple hardware.
3. Configure Google Play App Signing / Play Console Data Safety form and App Store Connect Privacy Nutrition Labels + export compliance.
