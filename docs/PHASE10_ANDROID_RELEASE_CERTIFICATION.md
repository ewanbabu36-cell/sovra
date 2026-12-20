# PHASE 10.5 — Android Release Certification

**Timestamp:** 2026-12-15  
**Target SDK Configuration:** `compileSdk = 36`, `targetSdk = 36`, `minSdk = 24` ([app/build.gradle](file:///d:/Sovra/apps/sovra-mobile/android/app/build.gradle))  
**Host SDK Tools Verified:** Temurin JDK `21.0.13.1+2`, Gradle `8.3`, Android `adb.exe` (`0` attached devices), Android `emulator.exe` (`0` AVDs/system images installed)

---

## 1. Local Build, Hardening & Unit Test Results (`PASS`)

1. **Kotlin Compilation & New JVM Unit Test Suite (`SovraSecurityConfigTest.kt`):**
   - Command: `.\gradlew.bat testDebugUnitTest --console=plain` -> **`BUILD SUCCESSFUL in 2m 21s`** (`SovraSecurityConfigTest` verifies `SovraHttpBridge.normalizePinTokens` & `buildOkHttpCertificatePinner`).
2. **Release Build Security Gates Added (`app/build.gradle`, `P10-DEF-014`):**
   - `bundleRelease` / `assembleRelease` fail closed with `GradleException` if **any** of release keystore vars (`SOVRA_RELEASE_KEYSTORE_*`), `SOVRA_TLS_SPKI_PINS`, or non-zero `SOVRA_CLOUD_PROJECT_NUMBER` is omitted.
   - Local plaintext `sovra-release-key.jks` verified removed (`JKS_EXISTS=False`).
   - Reproducible archive flags enabled (`preserveFileTimestamps = false`, `reproducibleFileOrder = true`), dependency metadata blocks excluded (`includeInApk = false`, `includeInBundle = false`), `minifyEnabled = true` + ProGuard, `lint { abortOnError = true; checkReleaseBuilds = true }`.
3. **Manifest & Network Security:** `allowBackup="false"`, `usesCleartextTraffic="false"`, `NEARBY_WIFI_DEVICES` + `BLUETOOTH_SCAN` declare `neverForLocation`, `FileProvider` `exported="false"`.
4. **WebView Assets Hygiene:** Bundled `apps/sovra-mobile/android/app/src/main/assets/bundle.js` (`807,569` bytes) verified with `0` `.map` files.

---

## 2. Device / Emulator Runtime Gates (`BLOCKED` Locally)

| Android Runtime Check | Classification | Blocker & Required Evidence |
| :--- | :---: | :--- |
| Connected `androidTest` instrumentation suite (`BiometricPrompt`, `StrongBox` Keystore, `OkHttp CertificatePinner` MITM rejection, Play Integrity token flow, crash/lifecycle) | **BLOCKED** | `adb devices` empty and `system-images` empty on Windows workstation; execute on Linux KVM Android API 36 emulator CI job + physical hardware QA device before Play Store submission |
