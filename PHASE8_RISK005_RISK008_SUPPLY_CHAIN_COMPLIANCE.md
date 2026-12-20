# PHASE 8 — RISK-005 & RISK-008: SUPPLY CHAIN, VULNERABILITY & COMPLIANCE AUDIT

**Date:** 2026-12-20  
**Scope:** JavaScript/TypeScript dependencies, Go L1 dependencies, `gitleaks` secret scans, license reconciliation, GDPR/DSAR/consent/TDS/FIU-IND compliance, and external penetration testing scope.

---

## 1. Supply Chain & Vulnerability Scan Results (Actually Executed)

### A. Node.js / pnpm (`corepack pnpm audit --prod --audit-level=high`)
- **Result:** **`No known vulnerabilities found` (exit `0`).**
- **Install Scripts:** Zero `preinstall`, `install`, `postinstall`, or `prepare` lifecycle scripts in root `package.json`.

### B. Go L1 (`govulncheck ./...` — `C:\Users\alamr\go\bin\govulncheck.exe`)
- **Initial Scan (Pre-Patch):** `GOVULNCHECK_EXIT=3` — **5 reachable vulnerabilities** (`GO-2026-6865` in `github.com/klauspost/compress@v1.17.7` reachable via `store/store.go` PebbleDB, plus 4 Go `1.27.4` stdlib vulns). Also 3 imported-package and 23 required-module vulns (uncalled).
- **Phase 8 Remediation Applied:** Upgraded `github.com/klauspost/compress` from `v1.17.7` → `v1.20.2` (`go get` + `go mod tidy` + `go vet ./...` exit `0` + `go test -count=1 ./...` **15/15 packages PASS** + `go build ./cmd/sovrad` exit `0`; synced `THIRD_PARTY_NOTICES.md`).
- **Re-Scan (Post-Patch):** `GOVULNCHECK_EXIT=3` — **`GO-2026-6865` ELIMINATED!** **4 reachable stdlib vulnerabilities remain**, ALL fixed in **`go1.27.5`** (requires host/CI Go toolchain upgrade from `1.27.4` → `1.27.5`):

| Advisory ID | Package / Current Version | Fixed Version | Reachable Trace (Sample) | Impact | Status |
|---|---|---|---|---|---|
| `GO-2026-6865` | `github.com/klauspost/compress@v1.17.7` | `v1.20.2` | `chain/store/store.go` (`pebble`) | Panic on two-block compressed frames | **FIXED & VERIFIED** |
| `GO-2026-7052` | `net/http/internal/http2@go1.27.4` | `go1.27.5` | `cmd/sovrad/main.go:2219,2894` | Excessive CPU forwarding many trailers | **OPEN — Upgrade Go to `1.27.5`** |
| `GO-2026-7051` | `net/http@go1.27.4` | `go1.27.5` | `cmd/sovrad/main.go:2459,2483,2894` | Excessive CPU in IDNA processing | **OPEN — Upgrade Go to `1.27.5`** |
| `GO-2026-7049` | `net/http@go1.27.4` | `go1.27.5` | `cmd/sovrad/main.go:2459,2483,2894` | HTTPS proxy HTTP/2 pooling | **OPEN — Upgrade Go to `1.27.5`** |
| `GO-2026-7038` | `encoding/json@go1.27.4` | `go1.27.5` | `node/app.go:1346,1358`, `cmd/sovrad/main.go:723,2898` | Excessive memory from unused JSON errors | **OPEN — Upgrade Go to `1.27.5`** |

- **Additional Note:** `chain/go.mod` pins `golang.org/x/crypto v0.22.0` (not flagged as reachable in `govulncheck`, but should be scheduled for periodic upgrade alongside `go1.27.5` in CI). Also update `.github/workflows/ci.yml` `go-version` from `'1.26'` to `'1.27.5'`.

### C. `gitleaks` Secret Scans (Redacted)
- **Worktree Scan (`--no-git`, `577.85 MB`):** `158` total hits (`generic-api-key`: `155`, `stripe-access-token`: `3`).
  - All **`3` `stripe-access-token` hits** verified in `tests/security/industry-phase-b-gate.test.ts` (`L103, L108, L115`): synthetic placeholder `sk_live_` dummy strings verifying `scrubSecrets()`.
  - Top `generic-api-key` hits (`ChatsScreen.tsx`, `bundle.js`, `database-engine.ts`) verified as `did:sovra:...` / `senderDid` / `creatorDid` / `authorDid` / `threadId` false positives.
- **Git History Scan (`635` commits, `89.59 MB`):** `340` `generic-api-key` hits, **including ALL 5 leaked plaintext validator keys in `9bc310b`** (tracked in `RISK-001`).

---

## 2. Licensing & Legal Metadata Audit

| File | Current Value | Finding |
|---|---|---|
| `LICENSE` | `Apache License, Version 2.0` (`8,780` bytes) | Authoritative root license present |
| `package.json` | `"private": true`, `"license": "Apache-2.0"` | Valid npm convention (`private: true` prevents accidental root npm publish; not a license contradiction — add note in `README.md` if desired) |
| `THIRD_PARTY_NOTICES.md` | JS/TS (`MIT`: 258, `Apache-2.0`: 22, `ISC`: 16, etc.) + Go deps | **Updated in Phase 8** (`github.com/klauspost/compress` `v1.17.7` → `v1.20.2`) |

---

## 3. Privacy, Regulatory & Compliance Readiness (`RISK-008`)

| Control | Code Implementation Status | External Blocker |
|---|---|---|
| Consent versioning | `auth.routes.ts:279-280,298-299` persists `termsVersion`, `privacyVersion`, `acceptedAt` | Legal counsel sign-off on final ToS & Privacy Policy text |
| GDPR DSAR Export | `auth.routes.ts:1585-1607` (`GET /api/user/export`, `/api/user/dsar/export`, `Cache-Control: no-store`, includes SQLite bundle + KYC record) | External privacy review / DPO sign-off |
| Account Deletion | `auth.routes.ts:1610-1625` (`DELETE/POST /api/user/delete`) clears session/CSRF cookies | Confirm immutable ledger/audit retention exemptions with counsel |
| KYC / AML Adapters | `scripts/payments/kyc-provider.ts` (`Sumsub`, `Onfido`, `StripeIdentity` + timestamp & secret rotation); `wallet.routes.ts:892-914` enforces `KYC_TIER_REQUIRED` / `KYC_TIER_LIMIT_EXCEEDED` in strict/prod mode | **BLOCKED externally:** Production vendor accounts, live webhook secrets, FIU-IND registration |
| Fiat Payouts & Indian VDA TDS | `trading.routes.ts:68,73,79-83` declares `tdsWithholdingBps: 100` (1% Section 194S TDS), `fiuIndReportingStatus: 'INTERNAL_SANDBOX_READY'`, explicit sandbox disclosure | **BLOCKED externally:** Banking partner approval, PAN/TAN filing pipeline, Section 194S remittance |
| Mobile Store Privacy Disclosures | Code modules present | **BLOCKED externally:** Google Play Data Safety & Apple App Store Privacy Labels review |
| Malware Upload Scanning (`RISK-006`) | Magic-byte validation (`SEC-009`) active; no ClamAV/antivirus daemon integrated | Low priority defense-in-depth |

---

## 4. Formal Third-Party Penetration Testing & Smart-Contract Audit Scope

Recommended external engagement (minimum **3 weeks**, grey-box + black-box):
1. **API & Web AppSec:** Auth/WebAuthn/TOTP/recovery, CSRF double-submit, BOLA/IDOR matrix, SSE/WebSocket auth, file uploads, SSRF, `scripts/dev-server.ts` & `services/api`.
2. **Financial & Trading Engine:** Spot orderbook partial-fill locking, `BigInt` rounding/dust, fiat webhook replay/idempotency, KYC cap bypasses, self-transfer/wash-trading.
3. **Go L1 Consensus & WASM:** `chain/consensus/`, `chain/x/bank/`, `chain/x/issuance/`, `chain/x/wasm/vm/` (wazero sandboxing, gas metering), P2P TLS/Noise framing, `privval` double-signing veto.
4. **Cryptography & PQC/E2EE:** `packages/crypto` (Ed25519, ML-DSA-65/PQC, Double Ratchet, MLS-TreeKEM), ZK humanity verification (`scripts/routes/zk.routes.ts`).
5. **Cloud, K8s & Mobile:** Live staging K8s cluster, NGINX TLS 1.3/mTLS, Android APK & iOS IPA reverse-engineering, pinning bypass tests, Play Integrity / App Attest replay tests.
