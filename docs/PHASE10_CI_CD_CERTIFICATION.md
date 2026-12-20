# Sovra Phase 10.10 — CI/CD, OpenAPI, SBOM & Build Pipeline Certification

**Audit Date:** 2026-12-15  
**Scope:** GitHub Actions Workflows ([ci.yml](file:///d:/Sovra/.github/workflows/ci.yml), [production-release.yml](file:///d:/Sovra/.github/workflows/production-release.yml), [mobile-release.yml](file:///d:/Sovra/.github/workflows/mobile-release.yml)), OpenAPI Generator ([generate-openapi.ts](file:///d:/Sovra/scripts/generate-openapi.ts)), Software Bill of Materials ([PHASE10_SBOM.json](file:///d:/Sovra/docs/PHASE10_SBOM.json))  

---

## 1. Key Phase 10.10 Engineering Remediations

1. **`P10-DEF-001` Resolved (Duplicate OpenAPI Security Scheme Casing):**
   - Updated [generate-openapi.ts](file:///d:/Sovra/scripts/generate-openapi.ts) to strip legacy uppercase `BearerAuth`, rewrite legacy path references cleanly to `bearerAuth`, and regenerate [openapi.json](file:///d:/Sovra/docs/api/openapi.json) (`1,675` paths across `838` unique routes + `/api/v1` aliases; security schemes: `SovraDidHeader`, `bearerAuth`, `cookieAuth`).
   - Added automated case-insensitive uniqueness assertions in [industry-phase-c-gate.test.ts](file:///d:/Sovra/tests/security/industry-phase-c-gate.test.ts) and confirmed PowerShell `ConvertFrom-Json` parses `docs/api/openapi.json` without `DuplicateKeysInJsonString`.
2. **CycloneDX 1.5 SBOM Generated ([PHASE10_SBOM.json](file:///d:/Sovra/docs/PHASE10_SBOM.json)):**
   - Synthesized directly from workspace `pnpm list -r --depth=Infinity --json` and `chain/go.mod`: **`397` total components** (`363` npm libraries + `34` Go modules).
3. **CI/CD Workflow Hardening:**
   - [ci.yml](file:///d:/Sovra/.github/workflows/ci.yml): Added `gitleaks` worktree scan against `.gitleaks.toml`, OpenAPI duplicate-scheme CI assertion, `infra-pg-redis-tls` job (Linux ephemeral TLS PostgreSQL 16 + Redis 7 live harness), and `l1-pkcs11-softhsm2` job (`gcc` + `softhsm2` + `test-softhsm2-pkcs11.sh`).
   - [production-release.yml](file:///d:/Sovra/.github/workflows/production-release.yml): Removed mutable `sovra/network-node:latest` tag in favor of immutable `${{ github.sha }}` only; added `gitleaks` pre-build scan and SHA-256 build artifact manifest output (`sha256sum`).
   - [mobile-release.yml](file:///d:/Sovra/.github/workflows/mobile-release.yml): Added `./gradlew testDebugUnitTest` and real `/dev/kvm` `connectedDebugAndroidTest` emulator instrumentation step (without `|| true` failure masking). All external actions remain pinned to full 40-char commit SHAs.

---

## 2. Verification Status & External CI Blockers

| Gate Item | Local Verification Status | Remote Runner Execution (`P10-DEF-003`) |
| :--- | :--- | :--- |
| OpenAPI Generation & `ConvertFrom-Json` | **PASS** (`industry-phase-c-gate.test.ts` `3/3 PASS`) | Will execute automatically on PR push |
| CycloneDX 1.5 SBOM (`397` packages) | **PASS** ([PHASE10_SBOM.json](file:///d:/Sovra/docs/PHASE10_SBOM.json)) | Trivy image/FS scan configured in `production-release.yml` |
| GitHub Actions Workflow Execution (`ubuntu-latest`, `macos-latest`) | **BLOCKED (Local Windows Host)** — YAML & scripts verified locally; remote runners not executed here | **EXTERNAL BLOCKER (`P10-DEF-003`)** |
