# PHASE 10.0 — Repository Integrity and Evidence Baseline Report

**Timestamp:** 2026-12-15  
**Repository:** `D:\Sovra`  
**Branch:** `main`  
**HEAD Commit SHA:** `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`  
**Origin Remote:** `https://github.com/ewanbabu36-cell/sovra.git`

---

## 1. Git Baseline & Working Tree Classification

Before modifying any code in Phase 10, full workspace provenance was recorded:

- **Branches:** `27` total (`14` local, `13` `remotes/origin/*`)
- **Tags:** `7` (`audit-pqc-zk-baseline`, `backup/dc0ab30-pre-phase2`, `baseline-god-level-audit`, `phase1-baseline-start`, `phase1-remediation-complete`, `pre-remediation-phase2`, `pre-remediation-phase3`)
- **Porcelain Status Entries:** `318` total at baseline (`223` modified, `0` staged additions, `1` deleted tracked sourcemap `apps/sovra-mobile/android/app/src/main/assets/bundle.js.map`, `94` untracked files)
- **Full File Classification CSV:** [PHASE10_CHANGE_CLASSIFICATION.csv](file:///d:/Sovra/docs/PHASE10_CHANGE_CLASSIFICATION.csv)

| Category | Risk Tier | Count | Notes |
| :--- | :---: | :---: | :--- |
| `security_and_protocol` | `critical` | `43` | Consensus (`chain/p2p`, `chain/privval`), PQC/ZK, P2P light client, backend routes, SQLite/Postgres persistence, Android/iOS native security |
| `configuration_changes` | `high` | `26` | `.github/workflows/*`, `docker/*`, `deploy/*`, Gradle/iOS plists, ESLint, Vitest/Playwright configs |
| `dependency_changes` | `high` | `25` | `pnpm-lock.yaml` & monorepo `package.json` manifests |
| `tests` | `medium` | `89` | Unit, integration, E2E, security gate & Playwright tests |
| `feature_implementation` | `medium` | `78` | Web/mobile UI components, services, scripts |
| `generated_artifacts` | `medium` | `4` | Compiled bundles & `chain/cmd/sovrad/static` assets |
| `openapi_spec` | `low` | `1` | `docs/api/openapi.json` |
| `documentation` | `low` | `52` | Audit, architecture, compliance & signoff reports |

No unexplained destructive file deletions or suspicious binary drops were found; the single tracked deletion (`bundle.js.map`) was an intentional source-map hygiene fix.

---

## 2. Build Reproducibility & Baseline SHA-256 Hashes

Re-running `corepack pnpm run build:client` and `corepack pnpm run build:mobile` produced **identical SHA-256 digests** (`WEB_BUNDLE_REPRODUCIBLE=True`, `WEB_CSS_REPRODUCIBLE=True`, `MOBILE_BUNDLE_REPRODUCIBLE=True`).  
Exact baseline hashes for binaries, bundles, lockfiles, and specs are saved in [PHASE10_BASELINE_SHA256.json](file:///d:/Sovra/docs/PHASE10_BASELINE_SHA256.json).

---

## 3. Initial CI Workflow, `.gitignore` & Sensitive File Observations

1. **Workflow Inspection:**
   - [ci.yml](file:///d:/Sovra/.github/workflows/ci.yml) runs frozen install, `pnpm audit --prod --audit-level=high`, architecture boundary tests, workspace/root typecheck, ESLint, Go `vet`/`test`/`build`, `pnpm run test`, web/mobile prod bundles, and Chromium Playwright E2E.
   - [mobile-release.yml](file:///d:/Sovra/.github/workflows/mobile-release.yml) runs mobile Vitest + tsc, Android Gradle APK/AAB build (failing if production release signing secrets are absent), EAS config check, and `macos-latest` Swift typecheck.
   - [production-release.yml](file:///d:/Sovra/.github/workflows/production-release.yml) builds Docker (`sovra/network-node:${{ github.sha }}` + `:latest`), generates a Trivy CycloneDX SBOM, enforces zero critical/high Trivy FS & image vulns, and verifies `.well-known` manifests.
   - **Verified CI Gaps (`P10-DEF-003`):** None of the 3 workflows currently execute live PostgreSQL 16 TLS + Redis TLS (`test:infra`), PKCS#11 SoftHSM2 CGo compilation (`-tags pkcs11`), Gitleaks secret scanning, Android emulator/device instrumentation, iOS `xcodebuild test` XCTest, or signed SHA-256 artifact manifests (`PHASE10_RELEASE_ARTIFACT_MANIFEST.json`). `production-release.yml` also pushes a mutable `:latest` Docker tag.
2. **Sensitive & Ignored Files Inventory (Redacted):**
   - `docker/.env` is **untracked/ignored** by `.gitignore` (`docker/.env` rule present) and contains test/placeholder values for non-empty local keys and empty vendor keys (`STRIPE_*`, `RAZORPAYX_*`, `APNS_*`).
   - `.gitignore` properly excludes `*.pem`, `*.key`, `*.key.json`, `*.keystore`, `*.jks`, `.env`, `.env.*`, `**/data/`, and `**/priv_validator_state.json`.
   - Local untracked keystore files exist on disk under `chain/mytestnet/node0..4/keyring/`, `chain/mytestnet/signer0/keyring/`, `chain/rotated_keys/`, `chain/rotated_keystores/`, and `chain/sovra-mainnet-node/keyring/` (`UNTRACKED_OR_IGNORED`).
   - Legacy commit `9bc310b` remains in Git history adding 5 validator `.key.json` files (`P10-DEF-002`).
3. **OpenAPI Duplicate Security Scheme (`P10-DEF-001`):**
   - `docs/api/openapi.json` contains case-colliding `BearerAuth` and `bearerAuth` keys under `components.securitySchemes`.

---

## 4. Phase 10.0 Exit Status

- **Status:** **PASS** — Complete repository provenance classified (`318` entries), build reproducibility verified byte-for-byte, baseline hashes locked, and initial CI/history/OpenAPI defects registered in [PHASE10_MASTER_DEFECT_REGISTER.csv](file:///d:/Sovra/docs/PHASE10_MASTER_DEFECT_REGISTER.csv).
