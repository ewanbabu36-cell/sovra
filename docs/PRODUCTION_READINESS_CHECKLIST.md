# SOVRA — DEVOPS, LEGAL, OPERATIONS & PRODUCTION READINESS CHECKLIST

**Audit Baseline:** `D:\Sovra` (`main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`)  
**Scope:** Phase 8 DevOps & Production Infrastructure + Phase 9 Legal, Privacy, Licensing, Support & Incident Response + Final Release Sign-Off Gate.

---

## Phase 8 — DevOps & Production Infrastructure Audit Findings (All 11 Fields)

### OPS-001
- **Unique issue ID:** `OPS-001`
- **Affected module:** CI/CD Pipeline & Automated Release Gates (`.github/workflows/ci.yml`, `production-release.yml`, `vitest.config.ts`)
- **Exact file and code location:** `.github/workflows/ci.yml:1-50`, `.github/workflows/production-release.yml:1-62`
- **Evidence:**
  1. `pnpm test` (`vitest run`) executed locally exited `1` with **`112 failed | 286 passed (398 files)`** (`453 failed | 2349 passed | 631 skipped`) because CI runs `vitest run` without booting an HTTP test server AND multiple unit/deployment specs failed (`chat-engine.test.ts`, `security.test.ts`, `cloud-deployment-artifacts.test.ts`, `browser-script-syntax-gate.test.ts`).
  2. Neither workflow runs `go test -count=1 ./...` (`5` Go packages in `chain/` also lack test files entirely: `cmd/rotate-keys`, `x/bank`, `x/wasm/{keeper,types,vm}`).
  3. Neither workflow pins third-party GitHub Actions to commit SHAs (uses mutable tags `@v4`), neither runs container image vulnerability scanning (Trivy/Grype) or SBOM generation (Syft/CycloneDX).
  4. Root `eslint.config.mjs:1-31` enforces only 2 lint rules (`no-console` warn, `no-debugger` error) with zero TypeScript type-aware or security lint rules, and root `tsc --noEmit` exits `2` (`apps/sovra-mobile` JSX errors).
- **Reproduction steps:** Run `corepack pnpm test` and inspect `.github/workflows/*.yml` and `eslint.config.mjs`.
- **Business impact:** Unverified/broken code passes lint and weak gates while full CI tests are permanently red.
- **Technical impact:** Broken CI regression gate, unpinned CI actions, missing Go coverage, and zero SBOM supply-chain attestation.
- **Severity:** **Critical**
- **Recommended fix:** Repair all failing test suites and start isolated ephemeral test server via Vitest globalSetup, add `go test -count=1 ./...`, pin Actions by SHA, generate CycloneDX SBOM + container CVE scan, and configure `@typescript-eslint` + security ESLint rules cleanly.
- **Verification test:** Execute every step of `ci.yml` & `production-release.yml` on clean runner with exit `0` and `0` failed/unexpectedly skipped tests.

### OPS-002
- **Unique issue ID:** `OPS-002`
- **Affected module:** Package Manifests, Secrets Hygiene & Container Pinning (`package.json`, `docker/.env`, `docker/Dockerfile.seed`, `deploy/kubernetes/sovra-node.yaml`, `deploy/docker-compose.prod.yml`)
- **Exact file and code location:** `package.json:50-54`; `docker/.env:1-53`; `docker/Dockerfile.seed:10`; `deploy/kubernetes/sovra-node.yaml:38, 204`; `docker/docker-compose.decoupled.yml:161-162, 222-223`
- **Evidence:**
  1. `package.json:51` includes dev-only `@types/pg` inside runtime `"dependencies"`. Also `"vitest": "^4.1.12"` conflicts with resolved lockfile Vitest `5.1.2`.
  2. `docker/.env` is committed/tracked in Git with `POSTGRES_PASSWORD=REPLACE_WITH...` and `SOVRA_L1_RPC_URLS=http://validator-0:26657,...` (plaintext HTTP internal RPC URLs).
  3. `docker/Dockerfile.seed:10` invokes unpinned `pnpm@latest`; `deploy/kubernetes/sovra-node.yaml:38, 204` pulls mutable `:latest` container tags (`ghcr.io/sovra-network/sovra-api:latest`, `sovrad:latest`); `docker/docker-compose.decoupled.yml:161-162, 222-223` uses non-SSL `postgresql://...` (no `?sslmode=require`) and `redis://` (not `rediss://`) on secondary worker services while primary API requires TLS (`99-100`).
- **Reproduction steps:** Inspect `package.json:51`, `git ls-files docker/.env`, `deploy/kubernetes/sovra-node.yaml:38`, and `docker/docker-compose.decoupled.yml:99-223`.
- **Business impact:** Non-reproducible container builds, unencrypted intra-cluster Postgres/Redis credentials, and unsafe image upgrades on pod restart.
- **Technical impact:** Configuration inconsistency across manifests and mutable `:latest` tags.
- **Severity:** **High**
- **Recommended fix:** Move `@types/pg` to `devDependencies`, rename `docker/.env` to `docker/.env.example`, pin `pnpm@12.8.1` in `Dockerfile.seed`, use digest/tag-pinned images in K8s, and enforce `sslmode=require` + `rediss://` across ALL decoupled compose services.
- **Verification test:** Run container compose validation (`docker compose config`) and Trivy/Hadolint static audit (`NOT VERIFIED` locally because `docker` is absent).

### OPS-003
- **Unique issue ID:** `OPS-003`
- **Affected module:** Structured Logging, Secret Scrubbing & Observability (`scripts/dev-server.ts`, `scripts/env-validator.ts`)
- **Exact file and code location:** `scripts/env-validator.ts:175-261`; `scripts/dev-server.ts:2154-2158`; `scripts/routes/*.ts`
- **Evidence:** While `env-validator.ts` exports `ProductionLogger` + `scrubSecrets()`, grep across `scripts/*.ts` and `scripts/routes/*.ts` (`step/63556`, `step/63586`) confirmed zero HTTP route files or `dev-server.ts` call `logger` — uncaught error handlers (`dev-server.ts:2154-2158`) print raw `err.stack` directly via `console.error`, bypassing JSON log formatting and secret redaction. Meanwhile, error tracking (Sentry/OTel exporter) is only present inside Go indirect dependencies (`go.mod` `sentry-go`) with zero active Node error-tracking SDK configured.
- **Reproduction steps:** Inspect `Select-String -Path scripts\*.ts -Pattern 'logger'` and throw an unhandled error containing `stk_...` in a route.
- **Business impact:** Unstructured multi-line logs impede alerting/SIEM parsing and risk leaking sensitive tokens/keys in raw exception dumps.
- **Technical impact:** Bypassed centralized `ProductionLogger` and lack of Node runtime APM/error tracking alerts.
- **Severity:** **Medium**
- **Recommended fix:** Wire `ProductionLogger` (`logger`) globally in `dev-server.ts` & routes, forbid raw `console.*` via ESLint, and configure centralized log shipping + alerting on 5xx spikes / L1 disconnect / SQLite write contention.
- **Verification test:** Verify all stdout logs in `NODE_ENV=production` emit single-line JSON via `ProductionLogger` with `stk_`/`rtk_`/secret patterns masked `[REDACTED]`.

---

## Phase 9 — Legal, Privacy, Licensing & Operational Readiness Findings (All 11 Fields)

### OPS-004
- **Unique issue ID:** `OPS-004`
- **Affected module:** Open-Source License & Attribution Compliance (`package.json`, `docs/api/openapi.json`, root `LICENSE`, `pnpm-lock.yaml`, `chain/go.mod`)
- **Exact file and code location:** `D:\Sovra\` (missing root `LICENSE` / `LICENSE.md`); `package.json:4` (`"private": true`, no `"license"`); `docs/api/openapi.json:12-15` (`"license": { "name": "Apache-2.0" }`)
- **Evidence:** Root directory lacks `LICENSE` or `LICENSE.md` (`Test-Path LICENSE` = `False`). Meanwhile `docs/api/openapi.json:13` claims `"Apache-2.0"`. License inventory across workspace (`pnpm licenses list --json`) returned: `MIT` (`126`), `Apache-2.0` (`15`), `BSD-2-Clause` (`6`), `ISC` (`6`), `BSD-3-Clause` (`2`), `BlueOak-1.0.0` (`2`), **`MPL-2.0` (`2`)**, `Python-2.0` (`1`). Zero GPL/AGPL dependencies were detected in JS packages, yet no consolidated `THIRD_PARTY_NOTICES.md` or automated license compliance check exists in CI for JS (`MPL-2.0` notice compliance) or Go (`chain/go.mod`) / Android Gradle dependencies.
- **Reproduction steps:** Check `Test-Path d:\Sovra\LICENSE` (`False`) vs `docs/api/openapi.json:12-15` (`Apache-2.0`) and run `corepack pnpm licenses list --json`.
- **Business impact:** Legal ambiguity over proprietary vs Apache-2.0 rights and missing attribution notices for BSD/Apache/`MPL-2.0` dependencies.
- **Technical impact:** Contradictory licensing metadata across repo root, `package.json`, and OpenAPI spec.
- **Severity:** **Medium**
- **Recommended fix:** Add an authoritative root `LICENSE` file matching legal counsel intent (or remove public `Apache-2.0` claim from `openapi.json` if proprietary), add matching `"license"` in `package.json`, and generate `THIRD_PARTY_NOTICES.md` in CI.
- **Verification test:** Verify automated CI step validates license allowlist and presence of root `LICENSE` + generated notices file.

### OPS-005
- **Unique issue ID:** `OPS-005`
- **Affected module:** Privacy Policy Claims vs Runtime Reality & Consent Mechanisms (`scripts/dev-server.ts`, `scripts/views/layout.view.ts`)
- **Exact file and code location:** `scripts/dev-server.ts:10212-10289`; `scripts/views/layout.view.ts:10259-10260`; `scripts/database-sqlite.ts:2739-2749, 3028-3051`
- **Evidence:**
  1. `layout.view.ts:10259-10260` routes footer `Privacy` & `Terms` links to `switchTab('me')` instead of `/privacy` & `/terms`.
  2. `/privacy` (`dev-server.ts:10219, 10222`) asserts `'No Plaintext Communication Storage: All spatial messages, calls, and chats are encrypted end-to-end with X25519 key agreements'` and `'User Right to Erasure'`, directly contradicted at runtime by `SEC-005` (deterministic server key fallback in `createChatMessage` + raw `hex(text)` migration `010`) and `DB-010` (`deleteUserAccount` missing 53 SQLite tables & ignoring Legal Holds).
  3. No consent timestamp/acceptance tracking table or modal exists during user onboarding (`/api/user/register` never records explicit ToS/Privacy policy version acceptance), no GDPR structured self-service data export (DSAR archive JSON/ZIP) covers all user tables, and no data retention TTL schedule purges stale logs/IP throttles/upload sessions.
- **Reproduction steps:** Register a new user at `/api/user/register` and click footer `Privacy` / `Terms`; inspect DB for consent version records or GDPR export endpoint.
- **Business impact:** Regulatory non-compliance (GDPR Articles 6, 7, 13, 17, 20; app store privacy accuracy rejections) and misrepresentation risk regarding E2EE guarantees.
- **Technical impact:** Missing consent audit trail, incomplete data deletion, inaccurate privacy policy claims, and unconfigured retention TTL jobs.
- **Severity:** **High**
- **Recommended fix:** Fix footer links (`/privacy`, `/terms`), capture accepted Terms/Privacy version & timestamp at registration, ship a complete DSAR `/api/user/export` bundle covering all tables, enforce automated data-retention purge jobs, and align privacy policy text accurately with verified encryption boundaries.
- **Verification test:** Register account verifying `consent_accepted_version` persisted; invoke `/api/user/export` and `/api/user/delete` verifying complete export and full non-ledger PII erasure.

### OPS-006
- **Unique issue ID:** `OPS-006`
- **Affected module:** Support Runbooks & Incident Response Operational Readiness (`docs/operations/`, `deploy/`, `scripts/env-validator.ts`)
- **Exact file and code location:** `scripts/routes/admin-console.routes.ts` (panic wipe / nuclear switch); `scripts/env-validator.ts:120-125`; `docs/`
- **Evidence:**
  1. `env-validator.ts:120-125` warns (but allows boot!) in `NODE_ENV=production` when `METRICS_BEARER_TOKEN`, `SOVRA_APPLE_TEAM_ID`, and `SOVRA_ANDROID_CERT_SHA256` are unset, falling back to placeholder Apple Team ID / repo cert fingerprints!
  2. Public contact in `openapi.json:10` lists `security@sovra.network`, yet no PagerDuty/Slack alert webhook dispatcher, automated runbook links, incident severity SLA matrix, or customer support ticket workflow exists cleanly outside internal admin console moderation views.
  3. No disaster recovery restore cadence or tested RPO/RTO SLA sign-off exists (`DB-011` / `REC-001` broken `listBackups()` proves backups were not cleanly tested via automated periodic restore drills).
- **Reproduction steps:** Inspect `scripts/env-validator.ts:116-126` and run `NODE_ENV=production` startup without Apple/Android/Metrics env vars (`server starts despite missing universal link/metrics config`).
- **Business impact:** Delayed incident response, broken App/Universal links in production builds, and untested recovery procedures during real outages.
- **Technical impact:** Soft production warnings on critical operational configs and lack of automated DR restoration verification.
- **Severity:** **Medium**
- **Recommended fix:** Promote missing `METRICS_BEARER_TOKEN`, `SOVRA_APPLE_TEAM_ID`, and `SOVRA_ANDROID_CERT_SHA256` to explicit production config checks (or modular feature flags), add automated backup-restore cron validation alerts, and publish tested SEV1/SEV2 incident runbooks.
- **Verification test:** Boot `NODE_ENV=production` without `METRICS_BEARER_TOKEN` and verify documented alert/warning policy or strict refusal; run automated restore drill nightly verifying `integrity_check = ok` and zero stale `-wal` replay.

---

## Go-Live Production Readiness Checklist

| Category | Gate Requirement | Current State | Pass / Fail |
| :--- | :--- | :--- | :--- |
| **Architecture** | Single authoritative database source of truth per deployment mode | 4-way split-brain; JSON overwrites SQLite on load | **FAIL** |
| **Frontend / UX** | No hardcoded mock balances/cases or dead legal links; fast SSR/bundle | `450.5` mock balances, fake payout `txHash`, `5.13 MB` SSR HTML, footer `switchTab('me')` | **FAIL** |
| **Auth / Security** | All mutations authenticated, zero IDORs, real CSRF, strict magic bytes | Unauth `/staking/mature`, wallet IDOR + `500.0`, CSRF & `video/mp4` bypasses | **FAIL** |
| **Database** | Atomic financial math, FKs, composite indexes, safe migrations, clean deletes | Self-transfer mint, `FAILED` double credit, partial buy unlock, wrong `bridge` column | **FAIL** |
| **API** | Versioned `/api/v1/`, bounded limits, full accurate OpenAPI spec | `17/250+` endpoints documented, uncapped `?limit=`, `POST` schema mismatches | **FAIL** |
| **Performance** | Meets TTFB `< 100ms` & indexed queries under realistic concurrent load | `/` SSR `208.9 ms avg`; author posts `TEMP B-TREE` (`8.8x` penalty) | **PARTIAL / FAIL** |
| **Recovery / DR** | Automated verified backup + WAL-clean restore + economy persistence | `listBackups` `manifest` mismatch, `-wal` unsafe on restore, staking wiped on reboot | **FAIL** |
| **CI/CD** | Full `vitest`, `go test`, lint, build, SBOM, container scan pass (`0` failures) | `pnpm test` fails `112/398` files (`453` tests), no `go test` in CI, weak ESLint | **FAIL** |
| **External Infra** | Verified on live Postgres 16 + Redis 7 + Docker + K8s + Android device | Binaries/devices absent on audit host | **NOT VERIFIED** |
| **Legal / Privacy** | Root `LICENSE`, consent logs, accurate E2EE/GDPR erasure, retention TTL | Missing `LICENSE`, Privacy claim contradicts `SEC-005`/`DB-010`, no consent audit | **FAIL** |

---

## Final Certification Decision

**FINAL VERDICT: `NOT READY FOR PRODUCTION`**

Sovra MUST NOT be deployed to public/commercial production until all `P0` and `P1` blockers documented in [PRIORITY_WISE_REMEDIATION_PLAN.md](file:///d:/Sovra/docs/PRIORITY_WISE_REMEDIATION_PLAN.md) are fixed and independently re-verified across real PostgreSQL, Redis, Docker, and mobile runtime environments.
