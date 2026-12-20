# SOVRA — Mobile Application Security Report (Phase 2)

> **Scope:** Android Hybrid Kotlin/WebView (`apps/sovra-mobile/android/`), Android TWA (`apps/twa/`), iOS Capacitor (`apps/sovra-mobile/ios/`, `apps/ios/`), JS client bundle (`apps/sovra-mobile/android/app/src/main/assets/bundle.js`), and Universal Links / App Links (`public/.well-known/`).
> **Verification Boundary:** Static source, manifest, XML, and asset analysis; live `adb`/emulator runtime instrumentation was **not** executed.

---

## 1. Confirmed Mobile Security Vulnerabilities

| Finding ID | Severity | File & Line | Technical Root Cause & Impact |
| :--- | :--- | :--- | :--- |
| **`VULN-P1-14a` (Exported Push Receiver Hijack)** | `P1` | [AndroidManifest.xml](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/AndroidManifest.xml#L75-L86), [SovraUnifiedPushReceiver.kt](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/push/SovraUnifiedPushReceiver.kt#L71-L76) | `SovraUnifiedPushReceiver` sets `android:exported="true"` with NO `android:permission` or caller validation. Any rogue Android app can forge `ACTION_NEW_ENDPOINT` / `ACTION_MESSAGE` broadcasts to hijack push registration (`last_endpoint`/`last_token`) or inject fake push events into WebView. |
| **`VULN-P1-14b` (Intent Extra JS Injection into WebView)** | `P1` | [MainActivity.kt](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/MainActivity.kt#L284-L294) | `handleCallIntent` interpolates untrusted external Intent string extra `autoAnswerCall` directly into `webView.evaluateJavascript("window.autoAnswerIncomingCallById('$autoAnswerCallId')")` without allowlist validation or JSON string quoting, enabling arbitrary JS execution inside the privileged app WebView from any third-party app. |
| **`VULN-P1-14c` (WebView `file://` Access & Null-Origin AV Grant)** | `P1` | [MainActivity.kt](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/MainActivity.kt#L88,L134-L141) | `allowFileAccess = true`, `allowContentAccess = true`, and `onPermissionRequest` auto-grants Camera/Microphone permissions when `origin == "null"`. |
| **`VULN-P2-07a` (Keystore Lacks Biometric Hardware Binding)** | `P2` | [SovraHardwareKeystore.kt](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/security/SovraHardwareKeystore.kt#L35-L42) | KeyGenParameterSpec omits `.setUserAuthenticationRequired(true)` tied to `BiometricPrompt.CryptoObject`, letting key operations succeed without fresh user biometric authentication if app/process state is compromised. |
| **`VULN-P2-07b` (Runtime Mutable SPKI Pin & Redirect Following)** | `P2` | [SovraHttpBridge.kt](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/net/SovraHttpBridge.kt#L155-L234) | Exposes runtime `registerSpkiPin` overwrite from JS bridge and uses `instanceFollowRedirects = true`, opening pin tampering & cross-origin redirect leaks on pinned requests. |
| **`VULN-P2-07c` (Deep Link Placeholders & Debug Cert)** | `P2` | [apple-app-site-association](file:///D:/Sovra/public/.well-known/apple-app-site-association#L6,L22), [assetlinks.json](file:///D:/Sovra/public/.well-known/assetlinks.json#L10,L22) | iOS AASA contains literal `TEAMID` / `TEAMID1234` placeholders; Android `assetlinks.json` includes Android debug keystore SHA-256 `FA:C6:17:...`. |
| **`EXP-MAP-01` (Deleted Working-Tree Source Map / Stale Artifacts)** | `P3` | Working tree deletion `apps/sovra-mobile/android/app/src/main/assets/bundle.js.map` | Deleted locally (clean bundle `bundle.js` confirmed free of server secret literals), but map blob remains in Git history and release APKs/bundles require clean CI rebuild. |

---

## 2. Positive Mobile Controls Verified Present

- [AndroidManifest.xml](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/AndroidManifest.xml#L47-L49): `android:allowBackup="false"` enforced.
- [network_security_config.xml](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/res/xml/network_security_config.xml#L4-L14): `cleartextTrafficPermitted="false"` globally (cleartext scoped strictly to `localhost`, `127.0.0.1`, `10.0.2.2`), trusting `system` root CAs only (`no user CAs`).
- [file_paths.xml](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/res/xml/file_paths.xml#L3): FileProvider strictly scoped to `<cache-path name="verified_updates" path="updates/" />`.
- [apps/ios/App/App/capacitor.config.json](file:///D:/Sovra/apps/ios/App/App/capacitor.config.json#L8) & `apps/sovra-mobile/capacitor.config.json`: `cleartext: false` configured.
- Compiled `bundle.js` (`767,889` bytes) verified via automated secret scan (`0` server secret literals).
