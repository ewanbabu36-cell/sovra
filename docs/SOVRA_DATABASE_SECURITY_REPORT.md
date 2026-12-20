# SOVRA — Database & Ledger Security Report (Phase 2)

> **Scope:** SQLite WAL engine (`database-sqlite.ts`, `database-engine.ts`, `database-moderation.ts`, `database-migrations.ts`, `node-db.ts`), PostgreSQL 16 (`pg.Pool` in `services/api`), Redis 7 (`ioredis` in `SharedSecurityStore`), filesystem ACLs, and backup encryption (`encrypt-backup.ts`).
> **Verification Boundary:** Live `psql`, `redis-cli`, and `docker` daemons were **not available** in this environment; PostgreSQL/Redis findings reflect static inspection (`server.ts`, `shared-security-store.ts`, `docker-compose.decoupled.yml`), while SQLite & OS NTFS ACLs were inspected directly.

---

## 1. SQL Injection & Input Validation Audit

- Scanned parameterized queries vs interpolated SQL across persistence layers (`sqlInterpolationCount=4` verified individually):
  - [database-moderation.ts](file:///D:/Sovra/scripts/database-moderation.ts#L140,L829): Dynamic WHERE/ORDER fragments come strictly from allowlisted static SQL clauses with bound `?` parameters (**SAFE**).
  - [database-sqlite.ts](file:///D:/Sovra/scripts/database-sqlite.ts#L3457,L4709): `VACUUM INTO` paths strictly validated via `validateVacuumTargetPath` rejecting quotes, nulls, semicolons, newlines, and traversal escapes (**SAFE**).

---

## 2. Ledger Atomicity, Double-Spend & Data Integrity Findings

1. **Core SQLite Settlement Intents (`Verified Sound`):**
   - `createSettlementIntent`, `commitSettlementIntent`, and `failAndRefundSettlementIntent` ([database-sqlite.ts](file:///D:/Sovra/scripts/database-sqlite.ts#L7321-L7585)) properly use `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` transactions with idempotency keys.
2. **IBC Bridge Non-Atomic SQLite Race & Missing Fee Debit (`CONFIRMED P1 — VULN-P1-08`):**
   - [database-engine.ts](file:///D:/Sovra/scripts/database-engine.ts#L15192-L15207): `if (user && ...)` silently skips balance validation if `this.db.users` misses `senderDid`. `UPDATE users SET balance_sov = balance_sov - ? WHERE did = ?` executes outside `BEGIN IMMEDIATE` without `AND balance_sov >= ?`, leaves in-memory `balanceSov` out of sync, and omits charging `feeSov` (`0.5` SOV).
3. **Registration Cap & Negative DApp Mint Bypass (`CONFIRMED P0 — VULN-P0-02 / VULN-P0-03`):**
   - Client-controlled `balanceSov` on registration (`database-engine.ts:3786`, `auth.routes.ts:220`) and negative `wallet:pay` debits (`dapp.routes.ts`) bypass constitutional cap / ledger invariants.
4. **Decoupled `services/api` In-Memory Ledger Split-Brain (`CONFIRMED P1 — VULN-P1-12`):**
   - [wallet.controller.ts](file:///D:/Sovra/services/api/src/controllers/wallet.controller.ts#L73,L113) stores balances in a process-local `Map` and grants every unseen DID `500.0` free SOV per container replica.
5. **Synchronous Reload Amplification (`CONFIRMED P2 — VULN-P2-04 / M-05`):**
   - Repeated `sovraDb.load(true)` calls inside request paths degrade concurrency and amplify I/O blocking.

---

## 3. Password / PIN Hashing & Data-at-Rest Protection

- **Modern PIN Hashing:** `AuthController` ([auth.controller.ts](file:///D:/Sovra/services/api/src/controllers/auth.controller.ts#L38-L55)) & primary `SovraDatabaseEngine` path use per-user 16-byte random salt `scryptSync` + `crypto.timingSafeEqual`.
- **Legacy Fixed-Salt SHA-256 Fallback (`CONFIRMED P2 — VULN-P2-05`):** [database-engine.ts](file:///D:/Sovra/scripts/database-engine.ts#L13538-L13541) retains `'sovra_salt_pin_' + clean` SHA-256 verification fallback, exposing low-entropy 4–6 digit PINs to instant GPU cracking on SQLite leak.
- **Overly Permissive OS NTFS ACLs (`CONFIRMED P2 — VULN-P2-06`):** Observed Windows ACL on `D:\Sovra\.sovra-storage-dev\sovra-social.sqlite` grants `NT AUTHORITY\Authenticated Users` `Modify` and `BUILTIN\Users` `ReadAndExecute`.
- **Backup Script (`Verified Strong`):** [encrypt-backup.ts](file:///D:/Sovra/scripts/encrypt-backup.ts#L19-L30) uses `scryptSync` (`N=32768`, 32-byte random salt) + `aes-256-gcm` (12-byte random IV, 16-byte tag), requiring `SOVRA_BACKUP_ENCRYPTION_KEY`.

---

## 4. PostgreSQL 16 & Redis 7 Configuration Audit (`Static Confirmed / Runtime Not Verified`)

| Store | Code Location | Observed Status | Gap |
| :--- | :--- | :--- | :--- |
| **PostgreSQL Pool (`pg`)** | [server.ts](file:///D:/Sovra/services/api/src/server.ts#L154), [docker-compose.decoupled.yml](file:///D:/Sovra/docker/docker-compose.decoupled.yml#L91,L151,L212) | `new PoolCtor({ connectionString: dbUrl, max: 10, connectionTimeoutMillis: 3000 })`; Compose URL lacks `sslmode=verify-full` | **CONFIRMED P2 (`VULN-P2-02`) / SUSP-01:** No TLS (`ssl: { rejectUnauthorized: true }`) enforced in production code or Postgres container config. |
| **Redis Client (`ioredis`)** | [shared-security-store.ts](file:///D:/Sovra/services/api/src/storage/shared-security-store.ts#L34-L41), [docker-compose.decoupled.yml](file:///D:/Sovra/docker/docker-compose.decoupled.yml#L42,L92) | Uses `requirepass` in Compose, but client accepts unencrypted `redis://` | **CONFIRMED P2 (`VULN-P2-02`):** No `rediss://` / TLS enforcement for non-loopback production clusters. |
| **TLS Check Utility** | [verify-dns-ssl.ts](file:///D:/Sovra/scripts/verify-dns-ssl.ts#L160) | Sets `rejectUnauthorized: false` during TLS inspection helper | Intentional inspection helper; ensure never copied into DB/API clients. |
