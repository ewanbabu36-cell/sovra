# Sovra Protocol — Dependency Security Report

**Date:** 2026-12-06  
**Ecosystems Covered:** pnpm / Node.js Monorepo (`24` workspace packages) & Go Blockchain Module (`D:\Sovra\chain`)

---

## 1. Dependency Remediation & Workspace Changes

1. **Test Runner & Transitive Advisories Resolved:**
   - Upgraded `"vitest"` from `^3.0.7` to `^4.1.12` (resolved lockfile version `5.1.2`) across [package.json](file:///D:/Sovra/package.json) and all 23 sub-package manifests.
   - Added forced override bounds in [pnpm-workspace.yaml](file:///D:/Sovra/pnpm-workspace.yaml):
     - `tinypool: '>=2.1.2'`
     - `vite: '>=7.3.7'`
     - `vitest: '>=4.1.12'`
     - `@vitest/mocker: '>=4.1.12'`
     - `minimatch: '>=11.0.8'`
     - `cross-spawn: '>=7.1.1'`
     - `tar: '>=8.0.2'`
2. **Production Bundle Hygiene:**
   - Moved `@capacitor/cli` out of runtime `dependencies` into `devDependencies` in [apps/sovra-mobile/package.json](file:///D:/Sovra/apps/sovra-mobile/package.json) to prevent CLI tooling from shipping with production mobile runtime dependencies.
   - Root runtime dependencies consist strictly of `pg (^8.23.1)`, `ioredis (^6.1.0)`, and `@types/pg (^8.23.1)`.

---

## 2. Post-Edit Dependency Vulnerability Audit Results

Executed after all workspace manifest and lockfile updates:

| Audit Command | Exit Code | Known Vulnerabilities Reported |
| :--- | :--- | :--- |
| `pnpm audit --prod --audit-level=low` | `0` | `No known vulnerabilities found` |
| `pnpm audit --audit-level=low` | `0` | `No known vulnerabilities found` |
| `pnpm run test:architecture` ([dependency-boundaries.test.ts](file:///D:/Sovra/tests/security/dependency-boundaries.test.ts)) | `0` | `7 / 7 passed` |
| `pnpm -r run typecheck` (`23 of 24` workspace projects) | `0` | `0` errors |
| `pnpm -r run build` (`23 of 24` workspace projects + mobile bundle) | `0` | `0` errors |

---

## 3. Go Toolchain & L1 Chain Dependencies ([go.mod](file:///D:/Sovra/chain/go.mod))

- **Go Module:** `github.com/sovra/chain`, targeting `go 1.26.0`.
- **Direct Dependencies Observed in `go.mod`:**
  - `cosmossdk.io/math v1.4.0`
  - `github.com/cockroachdb/pebble v1.1.5`
  - `github.com/gorilla/websocket v1.5.3`
  - `github.com/stretchr/testify v1.9.0`
  - `github.com/tetratelabs/wazero v1.9.0`
  - `golang.org/x/crypto v0.22.0`
  - `golang.org/x/term v0.47.0`
- **Verification:** `go test -count=1 ./...` in `D:\Sovra\chain` exited `0` (all `10` packages with tests passed; `4` packages had `[no test files]`).
- **Recommendation:** Run `govulncheck ./...` inside `D:\Sovra\chain` during CI builds when network access to the Go vulnerability database is enabled, and evaluate upgrading `golang.org/x/crypto` (`v0.22.0`) and `google.golang.org/protobuf` (`v1.33.0`) on the next chain release cycle.

---

## 4. Residual Architectural Dependency Notes

- Independent post-edit `pnpm audit` confirms zero known Node/JS vulnerabilities at `--audit-level=low` across both production and development dependency graphs.
- `vite` native config loader emitted a non-fatal deprecation warning in [vitest.config.ts](file:///D:/Sovra/vitest.config.ts#L7) regarding `__dirname` (informational only; zero test failures).
