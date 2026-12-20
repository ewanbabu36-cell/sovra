# SOVRA — Repository Baseline (Phase 0)

> **Audit Mode:** Strict Read-Only Forensic Baseline  
> **Repository Root:** `D:\Sovra`  
> **Timestamp:** 2026-12-06  
> **Verdict:** Baseline Established (Dirty Working Tree; Local & Branch Drift Detected)

---

## 1. Repository Identity & Branch State

| Property | Verified Observation |
| :--- | :--- |
| **Workspace Path** | `D:\Sovra` |
| **Remote (`origin`)** | `https://github.com/ewanbabu36-cell/sovra.git` |
| **Active Checked-Out Branch** | `main` *(Note: Historical branch `remediation/p0-phase4.0-database-modernization` is NOT active)* |
| **Git HEAD Commit** | `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6` |
| **HEAD Commit Message** | `feat(enterprise): Postgres/Redis persistence, autonomous L1 relayer, KYC/banking rails & hardened infra` |
| **Package Manager** | `pnpm@12.8.1` ([package.json](file:///D:/Sovra/package.json#L7)) |
| **Runtime Engines** | Node.js `>=20.0.0` (observed runtime `v24.19.0` / `v24.22.0`), Go `1.26.0` ([chain/go.mod](file:///D:/Sovra/chain/go.mod)) |

---

## 2. Working Tree Baseline Summary

Observed on `main` at `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6` prior to creating Phase 0 / Phase 2 markdown documentation:

- **Modified tracked files:** `82`
- **Deleted tracked files:** `1` (`apps/sovra-mobile/android/app/src/main/assets/bundle.js.map`)
- **Untracked paths before Phase 0/2 docs:** `19` (including [route-security.ts](file:///D:/Sovra/scripts/routes/route-security.ts), [full-security-hardening.test.ts](file:///D:/Sovra/tests/security/full-security-hardening.test.ts), `10` prior `docs/*.md` reports, and `7` `docs/STAGE9_*.md` reports)
- **Local runtime / scratch data directories present in repo root:** `.sovra-storage-dev/` (containing active SQLite state `sovra-social.sqlite`), `.test-*`, and `test_tmp_insta_*` directories.

---

## 3. Workspace & Build System Manifests

- **Root Manifest:** [package.json](file:///D:/Sovra/package.json) (`sovra-monorepo`, ESM `"type": "module"`)
- **Workspace Definition:** [pnpm-workspace.yaml](file:///D:/Sovra/pnpm-workspace.yaml) covers `apps/*`, `packages/*`, `nodes/*`, and `services/*`.
- **Dependency Overrides:** `tinypool >=2.1.2`, `vite >=7.3.7`, `vitest >=4.1.12`, `@vitest/mocker >=4.1.12`, `minimatch >=11.0.8`, `cross-spawn >=7.1.1`, `tar >=8.0.2`.
- **Supply Chain Audit (`pnpm audit`):**
  - `corepack pnpm audit --prod --audit-level=low`: `0` known advisories (`ADVISORY_COUNT=0`).
  - Full `corepack pnpm audit --json`: `0` known advisories (`ADVISORY_COUNT=0`).

---

## 4. Environment & Verification Capability Boundary

| Capability | Status in Current Environment | Impact on Phase 0–2 Verification |
| :--- | :--- | :--- |
| **Node.js / Static Analysis / Local HTTP** | Verified operational | Full static inspection & live isolated `NODE_ENV=production` HTTP/CORS/CSP/exploit reproduction executed (`127.0.0.1:3096`). |
| **Docker / Compose Daemon** | **NOT AVAILABLE / NOT VERIFIED** | Dockerfiles ([Dockerfile.production](file:///D:/Sovra/docker/Dockerfile.production), [Dockerfile.api](file:///D:/Sovra/docker/Dockerfile.api), [Dockerfile.validator](file:///D:/Sovra/docker/Dockerfile.validator)) and Compose configs analyzed statically only. |
| **Live PostgreSQL (`psql`) / Redis (`redis-cli`)** | **NOT AVAILABLE / NOT VERIFIED** | PostgreSQL TLS configuration and Redis behavior audited statically in [server.ts](file:///D:/Sovra/services/api/src/server.ts) and [shared-security-store.ts](file:///D:/Sovra/services/api/src/storage/shared-security-store.ts). |
| **Kubernetes (`kubectl`)** | **NOT AVAILABLE / NOT VERIFIED** | No live cluster orchestration verification possible. |
| **Live Android Device / Emulator (`adb`)** | **NOT VERIFIED** | Android/iOS security analyzed via native source manifests, Kotlin bridges, and JS assets. |
