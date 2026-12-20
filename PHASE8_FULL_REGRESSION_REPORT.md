# PHASE 8 — FULL REGRESSION, BUILD & PERFORMANCE REPORT

**Date:** 2026-12-20  
**Host:** `11th Gen Intel(R) Core(TM) i3-1115G4 @ 3.00GHz` (`2` cores / `4` threads), `7.79 GB` RAM (`0.91–1.08 GB` free), Node `v24.19.0` (`openssl 3.5.7`), Go `1.27.4 windows/amd64`, pnpm `12.8.1`.

---

## 1. Execution Summary Matrix

| Suite / Gate | Exact Command | Exit Code | Result | Classification |
|---|---|---|---|---|
| Go L1 Vet | `cd chain && go vet ./...` | `0` | Clean | **PASS** |
| Go L1 Tests | `cd chain && go test -count=1 ./...` | `0` | **15/15 packages PASS** (post `klauspost/compress@v1.20.2`) | **PASS** |
| Go Daemon Build | `cd chain && go build -o sovrad.exe ./cmd/sovrad` | `0` | `30,987,776` bytes | **PASS** |
| Go Vulnerability Scan | `govulncheck ./...` | `3` | `GO-2026-6865` fixed; **4 reachable stdlib vulns remain** (`GO-2026-7052/7051/7049/7038`, fixed in `go1.27.5`) | **FAIL (Action: upgrade Go to `1.27.5`)** |
| Production JS Audit | `corepack pnpm audit --prod --audit-level=high` | `0` | `No known vulnerabilities found` | **PASS** |
| Workspace Typecheck | `corepack pnpm run typecheck` | `0` | 23/23 workspace projects clean | **PASS** |
| Root Typecheck | `npx tsc --noEmit` | `0` | Clean | **PASS** |
| Client Build | `corepack pnpm run build` | `0` | `apps/sovra-app/dist/bundle.js` (`265,323` B) + `sovra.css` (`369,930` B) synced to `chain/cmd/sovrad/static` | **PASS** |
| Prod Build Check | `corepack pnpm run test:prod-build` | `0` | Clean | **PASS** |
| Mobile Bundle Build | `corepack pnpm run build:mobile` | `0` | `apps/sovra-mobile/dist/bundle.js` (`807,569` B) synced to Android assets | **PASS** |
| Production Source Maps | Recursive `*.map` scan across `dist/`, `static/`, `android/assets/` | `0` | **`0` `.map` files** | **PASS** |
| ESLint | `corepack pnpm run lint` | `0` | `0 errors, 1,002 warnings` (`no-console` debt outside routes) | **PASS** |
| Playwright Chromium E2E | `corepack pnpm exec playwright test` | `0` | `1 passed (12.0s)` (strict CSP register, post persistence, reload, DSAR export) | **PASS** |
| Scrub Script Dry-Run | `chain/scripts/scrub-compromised-keys-history.ps1` | `2` | Correctly detects all 5 leaked paths (incl. `node4/validator.key.json`) across 3 commits | **PASS (Dry-run)** |
| Live WSL2 PG16 + Redis 7 TLS | `node scripts/infra/verify-live-pg-redis-tls.ts` (`WSL_HOST_LIFECYCLE=true`) | `0` | **11/11 PASS** (`PG-01..07`, `REDIS-01..03`, `API-01`) | **PASS (Live Infra)** |
| Phase 8 Targeted Suite | `vitest run tests/security/phase8-csrf-and-bff-cookies.test.ts` | `0` | **4/4 PASS** (`4.07s`) | **PASS** |
| **Full Vitest Regression** | `corepack pnpm exec vitest run` | `1` | Initial sweep: `394/399` files (`3,391/3,398` tests) in `735.51s`. Re-verified standalone: **`398/399` files (`3,397/3,398` tests) PASS**; `1` failure (`phase1-persistence-and-burst-gate.test.ts` Test 1 latency budget). | **CONDITIONAL / 1 HARDWARE-BOUND FAIL** |
| Excluded Infra Vitest Suites | 13 suites in `vitest.config` `exclude` list | — | Require live multi-node WAN/cloud L1 cluster | **BLOCKED / NOT RUN** |

---

## 2. Detailed Triage of the 7 Initial Full-Run Failures

| Test File | Initial Failure | Root Cause | Resolution & Re-Run Result |
|---|---|---|---|
| `tests/e2e/e2ee-key-vault-and-multi-device.test.ts:117` | Expected `/^stk_\d+_[a-f0-9]+/` | Phase 8 upgraded device-link token to pure CSPRNG (`stk_` + 48 hex chars, no timestamp) | Updated regex to stricter `/^stk_[a-f0-9]{48}$/` → **5/5 PASS** |
| `tests/security/adversarial-phase3-remediation.test.ts:204` | `set-cookie[0]` held `sovra_session=` instead of `sovra_session_token=` | `buildSessionSetCookies()` swapped cookie array order | Restored `sovra_session_token=` at index `[0]` in `auth.routes.ts` → **17/17 PASS** |
| `tests/security/full-security-hardening.test.ts:267` | Expected every cookie (incl. `sovra_csrf`) to contain `HttpOnly` | Double-submit `sovra_csrf` cookie must be JS-readable (`SameSite=Strict; Secure`, non-`HttpOnly`) | Updated test to assert `HttpOnly` on all session cookies + 64-hex non-`HttpOnly` on `sovra_csrf` → **13/13 PASS** |
| `tests/security/target_zk_range_proofs.test.ts` (3 tests) | `TestTimeoutError: 5000ms` | CPU contention during 399-file parallel run on 2-core host | No test/timeout changed; standalone re-run → **10/10 PASS (`8.5s` tests / `17.49s` total)** |
| `tests/security/phase1-persistence-and-burst-gate.test.ts` (Test 1) | `p95 = 3460.72ms` > `2500ms` | Genuine `scrypt(n=16384)` CPU saturation during 100-way parallel `POST /api/user/register` on `2C/4T` host | **Threshold NOT modified.** Standalone re-run: **4/5 PASS** (100 parallel transfers `p95 < 1000ms` in `853ms`, `0` SQLite locks, idempotency `409` PASS, multisig restart PASS, PG DAOs PASS); Test 1 measured **`p95 = 3454.15ms` > `2500ms`** (`0` errors, `100/100` registered). |

---

## 3. Recalculated Artifact SHA-256 Registry (Current Disk State)

| Artifact Path | Size (Bytes) | SHA-256 |
|---|---|---|
| `apps/sovra-app/dist/bundle.js` | `265,323` | `7017aa79b0009396ff3c5cb5d8ab2025420ef737ff000053fedcff10a97c7805` |
| `chain/cmd/sovrad/static/sovra.bundle.js` | `265,323` | `7017aa79b0009396ff3c5cb5d8ab2025420ef737ff000053fedcff10a97c7805` |
| `apps/sovra-app/dist/sovra.css` | `369,930` | `a3406328a4582290cf965b0761912f98b624add45a447994e2530fa0a62e0a47` |
| `chain/cmd/sovrad/static/sovra.css` | `369,930` | `a3406328a4582290cf965b0761912f98b624add45a447994e2530fa0a62e0a47` |
| `chain/cmd/sovrad/static/sovra-sw.js` | `5,197` | `14cf5d3d4fd92fc96ff9dfc6379dde222751701c3e502748a745628ba3e6ac47` |
| `apps/sovra-mobile/dist/bundle.js` | `807,569` | `b83daa9141a57f00813a9d109432d5360e589ad16777443520041c525bdcc9b2` |
| `apps/sovra-mobile/android/app/src/main/assets/bundle.js` | `807,569` | `b83daa9141a57f00813a9d109432d5360e589ad16777443520041c525bdcc9b2` |
| `chain/sovrad.exe` | `30,987,776` | `88d1095f5297c65d6198bab5652cdcd863c69671992cab58638d238d1aa8fc7a` |

*(Note: Web/mobile bundles matched byte-for-byte with their synced static/Android copies; `chain/sovrad.exe` rebuilt after `klauspost/compress@v1.20.2` upgrade.)*
