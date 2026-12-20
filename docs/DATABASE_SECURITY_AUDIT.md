# Sovra Protocol — Database & Persistence Security Audit

**Date:** 2026-12-06  
**Components Audited:** [sovra-store.ts](file:///D:/Sovra/scripts/storage/sovra-store.ts), [database-engine.ts](file:///D:/Sovra/scripts/database-engine.ts), [database-sqlite.ts](file:///D:/Sovra/scripts/database-sqlite.ts), [sovra-backup-restore.ts](file:///D:/Sovra/scripts/sovra-backup-restore.ts), `scripts/database-moderation.ts`, [shared-security-store.ts](file:///D:/Sovra/services/api/src/storage/shared-security-store.ts)

---

## 1. Persistence Architecture Overview

Sovra separates transactional persistence into two operating modes:
1. **Production PostgreSQL + Redis Mode (`DATABASE_URL`, `REDIS_URL`):**
   - [sovra-store.ts](file:///D:/Sovra/scripts/storage/sovra-store.ts) provides PostgreSQL connection-pool ACID transactions (`BEGIN`/`COMMIT` + row locking via `SELECT ... FOR UPDATE`) covering `users`, `financial_ledger`, `financial_settlement_intents`, `financial_idempotency_keys`, `risk_management_ledger`, `amm_pools`, `vesting_schedules`, `seeder_bonds`, `bridge_transfers`, `agent_jobs`, and `offline_payment_vouchers`.
   - Added explicit TLS configuration in [sovra-store.ts](file:///D:/Sovra/scripts/storage/sovra-store.ts#L243) supporting `SOVRA_PG_SSL=true` and `sslmode=require|verify-ca|verify-full` query parameters.
   - [shared-security-store.ts](file:///D:/Sovra/services/api/src/storage/shared-security-store.ts) coordinates multi-replica nonce replay deduplication and distributed rate limiting over `ioredis` (`REDIS_URL`), falling back to local SQLite/memory when `REDIS_URL` is unset (`enterprise-architecture.test.ts` 5/5 pass, `phase12-distributed-security-store.test.ts` 7/7 pass).
2. **Local / Unit-Test SQLite WAL Mode:**
   - SQLite Write-Ahead Logging (WAL) handles high-concurrency local tests (`adversarial-database-modernization.test.ts`: 50 concurrent writes without `SQLITE_BUSY` 5/5 pass; `pre_launch_adversarial_audit.test.ts`: 500 simultaneous writes without `SQLITE_BUSY` pass; `sovereign-importer-and-spaces.test.ts`: 50 concurrent wallet tips pass).

---

## 2. SQL Injection & Dynamic Query Review

Independent static scan flagged 7 template-literal SQL sites across the codebase. Each site was reviewed:
- `scripts/database-moderation.ts` (L140, L829) & `scripts/routes/admin_features.routes.ts` (L736): Interpolate only internally constructed parameterized clause placeholders (`${whereSql}`) paired with bound `...params` arrays.
- [database-sqlite.ts](file:///D:/Sovra/scripts/database-sqlite.ts) (L3457, L4709) & [sovra-backup-restore.ts](file:///D:/Sovra/scripts/sovra-backup-restore.ts#L140): Execute `VACUUM INTO '${sanitized}'` where backup destination paths are validated and sanitized prior to execution; backup endpoints under `/api/backup/*` are now restricted exclusively to authenticated admins ([admin-console.routes.ts](file:///D:/Sovra/scripts/routes/admin-console.routes.ts)).
- [shared-security-store.ts](file:///D:/Sovra/services/api/src/storage/shared-security-store.ts#L77): Interpolates a bounded integer (`Math.max(1000, busyTimeoutMs)`) for `PRAGMA busy_timeout`.

---

## 3. Credential, E2EE & Erasure Controls

1. **PIN & Recovery Phrase Storage:**
   - User Security PINs use salted `scrypt` (`securityPinHash`); default PIN equivalence (`'1234'/'12345'/'123456'`) was removed from `updateSecurityPin` in [database-engine.ts](file:///D:/Sovra/scripts/database-engine.ts#L13624-L13630).
   - 12-word recovery mnemonics are stored as `scrypt` verifiers, never plaintext (`adversarial-phase2-remediation.test.ts` tests 14–15 pass).
2. **E2EE Message At-Rest Guarantee & WAL Forensic Erasure:**
   - `SovraDatabaseEngine.appendMessage` fails closed when `isE2EE=true` lacks client ciphertext metadata (`stage9-p2-security-regression.test.ts` 4/4 pass).
   - Expired disappearing messages are purged physically with WAL checkpoint/truncation (`wal-forensic-erasure.test.ts` 1/1 pass).
   - Account erasure cascades through user tokens and credentials (`adversarial-remediation-gate.test.ts` P1-06 pass; `pre_launch_adversarial_audit.test.ts` Pillar 6.1 pass).
3. **Lockout Table Flooding Immunity:**
   - Persistent SQLite throttle and IP lockout records preserve active lockouts across 50,000-row dummy identity flooding (`adversarial-phase36-remediation.test.ts` 7/7 pass).
4. **Backup Security:**
   - `/api/admin/backup/*` and `/api/backup/*` require authenticated admin principals and granular `enforceAdminPerm` RBAC authorization (`full-security-hardening.test.ts` 13/13 pass, HTTP `401` verified live against `http://127.0.0.1:3001/api/backup/status`).

---

## 4. Database Recommendations Before Live Production Cutover

1. Configure `DATABASE_URL` with TLS (`sslmode=verify-full` and managed DB CA bundle where applicable) and strong PostgreSQL role separation (application role without superuser privileges).
2. Enable TLS (`rediss://`) and ACL authentication on `REDIS_URL` for multi-replica rate-limit and nonce replay stores.
3. Migrate high-concurrency `/api/zk/verify-humanity` nullifier lookups away from full-store `sovraDb.load(true)` calls onto indexed PostgreSQL/SQLite queries.
