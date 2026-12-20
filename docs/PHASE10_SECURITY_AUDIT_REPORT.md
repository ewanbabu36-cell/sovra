# Sovra Phase 10.7 — Application, Infrastructure & Blockchain Security Audit Report

**Audit Date:** 2026-12-15  
**Scope:** Backend HTTP/WebSocket Gateway (`scripts/dev-server.ts`, `scripts/routes/*.ts`), Decoupled API (`services/api`), Cryptographic Modules (`packages/crypto`), Storage/DB (`scripts/database-engine.ts`, `database-sqlite.ts`, `storage/sovra-store.ts`), Layer 1 Chain (`chain/`), Mobile Native Enclaves (`apps/sovra-mobile`)  
**Internal Verification Suite Evidence:** [PHASE10_SECURITY_RETEST_EVIDENCE.json](file:///d:/Sovra/docs/PHASE10_SECURITY_RETEST_EVIDENCE.json) (`68` files, `260` describe suites, `727/727` tests **PASS**, `0` failures)  
**External Scope Boundary:** Internal engineering & automated adversarial test results are **NOT** a substitute for an accredited independent third-party external penetration test or smart-contract audit (which remains **BLOCKED / EXTERNAL GATE**).

---

## 1. Domain Control Matrix

| Domain | Controls Verified | Status | Evidence & Remaining Caveats |
| :--- | :--- | :--- | :--- |
| Authentication & Key Derivation | Salted `scrypt(N=16384,r=8,p=1)` PIN/phrase hashing (`Promise.all` async non-blocking in `registerUserAsync`), session rotation, fail-closed `401` | **PASS** | Covered in `adversarial-phase2-remediation.test.ts` & `phase1-persistence-and-burst-gate.test.ts` |
| Access Control & IDOR | `enforceActorOwnership` across wallet balance/stats, transfers, trading orders/cancels, staking maturity (`server Date.now()`, `ownerDid` filter), `%3A` canonical chat thread decode | **PASS** | `FIN-05` live checks (`401`/`403`) + `tests/security/` |
| Financial Race & State Integrity | Atomic SQLite WAL `BEGIN IMMEDIATE` & Postgres `SERIALIZABLE` transfers, SHA-256 idempotency payload hash (`409` on mismatch), `FAILED` intent commit guard | **PASS** | `verify-financial-integrity.ts` (`6/6 PASS`) |
| Post-Quantum & Classical Crypto | NIST FIPS 203 ML-KEM-768, FIPS 204 ML-DSA-65, X25519/Ed25519 hybrid signing; constant-time keystore MAC (`subtle.ConstantTimeCompare`) | **PASS (Node 24.19 OpenSSL 3.5)** | Note: Chromium/Electron Node runtime `v24.22.0` (`openssl 0.0.0`) exports 54B/86B seed PKCS#8 instead of 2400B/4032B expanded PKCS#8; standard Node `v24.19.0` required |
| Data Persistence Race Fixed (`P10-DEF-018`) | Fixed `flushGeneration` stale-rename race where background `flushAsync()` could overwrite synchronous `flushSync()` during `deleteUserAccount` | **PASS (FIXED)** | Verified via `adversarial-remediation-gate.test.ts` P1-06 (`DELETE /api/user/delete`) inside full 68-file run |
| PostgreSQL 16 & Redis 7 TLS | `sslmode=verify-full`, SCRAM-SHA-256, `pg_hba` hostssl enforcement, RLS tenant isolation (`sovra_app`), `rediss://` TLSv1.3 ACL | **PASS (WSL2)** | [PHASE10_INFRASTRUCTURE_TEST_RESULTS.json](file:///d:/Sovra/docs/PHASE10_INFRASTRUCTURE_TEST_RESULTS.json) (`11/11 PASS`) |
| Layer 1 Consensus & P2P | Multi-node BFT `sovrad.exe` quorum & signature rejection verified, **BUT** eager HTTP/P2P execution bypasses block inclusion (`P10-DEF-010`) and state root is coarse aggregate (`P10-DEF-011`) | **CONDITIONAL PASS / MAINNET BLOCKED** | [PHASE10_CONSENSUS_SAFETY_REPORT.md](file:///d:/Sovra/docs/PHASE10_CONSENSUS_SAFETY_REPORT.md) |
| Hardware HSM & Mobile Hardware | Soft-key fallback fixed (`P10-DEF-016`), Kotlin unit tests pass; Linux CGo `-tags pkcs11`, SoftHSM2/YubiHSM2, iOS `xcodebuild`, Android device instrumentation | **BLOCKED (External Env)** | [PHASE10_HSM_PKCS11_CERTIFICATION.md](file:///d:/Sovra/docs/PHASE10_HSM_PKCS11_CERTIFICATION.md) |
| External Third-Party Penetration Test | Accredited external vendor white-box + grey-box engagement | **NOT RUN (EXTERNAL GATE)** | Must execute against staging before public production launch |

---

## 2. Newly Remediated Security / Reliability Findings During Phase 10.6–10.7

- **`P10-DEF-018` (High — Stale Background Snapshot Race on GDPR User Deletion):** `flushAsync()` in [database-engine.ts](file:///d:/Sovra/scripts/database-engine.ts) could race with synchronous `flushSync()` (`deleteUserAccount`), renaming a pre-deletion JSON snapshot over the freshly purged file. Fixed by monotonically incrementing `flushGeneration` inside `flushSync()` and checking `myGen === this.flushGeneration` right before `fs.promises.rename()`.
- **Burst Scrypt Concurrency (`registerUserAsync`):** Parallelized recovery phrase & PIN scrypt derivations via `Promise.all` and deferred non-blocking background JSON snapshots while active scrypt derivations are in flight (`activeAsyncRegistrations > 0`), eliminating event-loop stalls during 100-user concurrent bursts without altering scrypt cost (`N=16384, r=8, p=1`).
- **Case-Insensitive Handle Index:** Added `idx_users_lower_handle ON users(lower(handle))` in [database-sqlite.ts](file:///d:/Sovra/scripts/database-sqlite.ts) to prevent full-table scans on handle checks.
