# SECURITY REMAINING RISKS & BLOCKERS — Sovra

**Date:** 2026-12-19
**Repository:** `D:\Sovra`

---

## 1. Open Security Risks (Non-Fixed / Partial Controls)

| ID | Control | Severity | Description | Root Cause / Blocker | Required Remediation & Owner Action |
|---|---|---|---|---|---|
| `RISK-001` | 12 (Secrets) | **HIGH (Public Repo Blocker)** | Legacy validator key files remain reachable in Git history commit `9bc310b`. | Irreversible `git filter-repo` history rewrite requires explicit owner authorization, force-push coordination, and key revocation/rotation verification. | Execute approved `git filter-repo` scrub on mirror clone + confirm mainnet genesis uses offline HSM ceremony keys (never historical keys). |
| `RISK-002` | 16 (Infra/TLS) | **HIGH (Prod Cutover Blocker)** | Live Docker Compose, Kubernetes staging, NGINX TLS 1.3, multi-node WAN L1 cluster (`test:infra`), and `verify-live-pg-redis-tls.ts` (`sslmode=verify-full` + `rediss://`) were not executed on this Windows host. | `docker` CLI, `kubectl`, and external Linux staging cluster unavailable locally (WSL2 PG16 Migration v3 RLS *was* live-verified). | Execute GitHub Actions `infra-pg-redis-tls` job + staging K8s/L1 cluster verification before unattended prod launch. |
| `RISK-003` | 9 / 16 (Hardware & Mobile) | **HIGH (Prod Mobile/HSM Blocker)** | PKCS#11 HSM (`SoftHSM2` / hardware HSM), iOS `xcodebuild` / Secure Enclave / App Attest, and physical Android `BiometricPrompt` / Play Integrity checks were not executed locally. | Requires Linux CGo/`softhsm2` runner, macOS Xcode runner, and physical Android/iOS hardware. | Run `l1-pkcs11-softhsm2` CI job + macOS iOS release pipeline + physical device instrumentation tests. |
| `RISK-004` | 14 (Token Storage) | **MEDIUM** | Legacy browser code retains `111` `localStorage` token references in `scripts/views/scripts.view.ts` and `13` in `apps/sovra-app/src/ui/sovra-identity-discovery/`. | Full removal requires completing a BFF-only `HttpOnly` cookie session flow across web & hybrid desktop/mobile clients without breaking Bearer API clients (`SEC-022`). | Phase out `localStorage` session persistence once all web fetch paths authenticate exclusively via `HttpOnly; SameSite=Strict; Secure` cookies + `sovra_csrf` double-submit header. |
| `RISK-005` | 20 (Supply Chain) | **MEDIUM** | `chain/go.mod` pins `golang.org/x/crypto v0.22.0`; `govulncheck` and full Git-history `gitleaks` could not be executed locally; `package.json` declares `"private": true` alongside `"license": "Apache-2.0"`. | Local Windows host lacks `govulncheck` / `gitleaks`; upgrading `x/crypto` requires testing Go L1 compatibility across 15 packages. | Run `govulncheck` & `gitleaks` in CI, upgrade `golang.org/x/crypto` after regression check, and reconcile root `LICENSE` vs `"private": true`. |
| `RISK-006` | 4 (File Uploads) | **LOW** | No antivirus/malware scanner (e.g. ClamAV) is integrated into the upload pipeline. | Defense-in-depth enhancement requiring external scanning daemon/sidecar. | Add async quarantine + ClamAV scan stage before serving uploaded documents/archives. |
| `RISK-007` | 19 (Logging Hygiene) | **LOW** | `1002` ESLint `no-console` warnings remain in legacy dev scripts, benchmarks, UI helpers, and tests (`0` in `scripts/routes/` and `services/api/src/`). | Pre-existing repo debt outside security-critical route handlers. | Progressively migrate production scripts to `ProductionLogger` + `scrubSecrets()`. |
| `RISK-008` | External Compliance | **HIGH (Commercial Launch Blocker)** | Third-party independent penetration test, smart-contract audit, FIU-IND/KYC vendor production secret provisioning, TDS remittance pipeline validation, and Play/App Store privacy disclosures are outside codebase scope. | Requires external auditors, regulators, and vendor accounts. | Complete external audits & legal sign-offs prior to public commercial launch. |

---

## 2. Explicit Operational Note on Environment
- Windows `PATH` invokes `C:\Users\alamr\AppData\Roaming\Antigravity\bin\node.cmd` (`ossl: 0.0.0`), which fails ML-DSA-65 export length checks during dev-server startup. CI/production Linux runners and developers running tests locally must use system Node.js (`v24.19.0+` with OpenSSL `3.5.x`, e.g. `C:\Program Files\nodejs\node.exe`).
