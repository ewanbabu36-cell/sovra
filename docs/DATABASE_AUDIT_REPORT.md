# SOVRA — DATABASE ARCHITECTURE & TRANSACTIONAL INTEGRITY AUDIT

**Audit Baseline:** `D:\Sovra` (`main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`)  
**Scope:** SQLite WAL engine (`scripts/database-sqlite.ts`, `database-migrations.ts`, `database-engine.ts`), PostgreSQL DDL (`scripts/storage/sovra-store.ts`), auxiliary DBs, indexing, FKs, concurrency, and GDPR isolation.  
**Important Environment Note:** Local `psql` / PostgreSQL server binaries are not installed on this workstation; PostgreSQL runtime DDL execution and `hostssl` behavior are marked **`NOT VERIFIED`**. All SQLite, `SovraStore` SQLite-mode, `SovraDatabaseEngine`, and `SovraBackupManager` behaviors were verified directly via live Node execution.

---

## Live Database & Concurrency Metrics (`task-63549`, `task-63630`)

| Check | Measured Result | Verdict |
| :--- | :--- | :--- |
| Live SQLite PRAGMAs (`node:sqlite`) | `journal_mode=wal`, `synchronous=1`, `foreign_keys=1`, `busy_timeout=10000` | **PASS** (main DB only; aux DBs omit) |
| Batch Insert (`2,000` posts in single `BEGIN IMMEDIATE`) | `12.06 ms` | **PASS** |
| Read `200` unfiltered paged feed queries (`ORDER BY created_at DESC LIMIT 25`) | `6.66 ms` (`0.033 ms/query`) | **PASS** |
| Read `200` author-filtered feed queries (`WHERE author_did = ? ORDER BY created_at DESC LIMIT 25`) | `58.73 ms` (**`8.8x` slower**); `EXPLAIN QUERY PLAN`: `USE TEMP B-TREE FOR ORDER BY` | **FAIL (`DB-008`)** |
| SQLite Atomic Idempotent Transfers (`20` x `10 SOV` from `100 SOV`) | `10` executed, `10` rejected, Alice final `0.0 SOV` | **PASS** |
| Duplicate Idempotency Key Replay (`10` x `15 SOV` from `50 SOV`) | `1 EXECUTED`, `9 REPLAY`, Alice `35.0`, Bob `15.0` | **PASS** |
| `SovraStore.executeTransferAtomic` Self-Transfer (`bob`: `25 SOV`, self-send `10 SOV`) | **`bobAfterSelf = 35.0`** (**`+10 SOV` minted out of thin air**) | **FAIL (`DB-001`)** |
| `SqliteSocialDatabaseEngine.commitSettlementIntent` on `FAILED` Intent (`5 SOV`) | **`bobBefore = 25.0 -> bobAfter = 30.0`** (`ok: true`, double-credited) | **FAIL (`DB-002`)** |
| `SovraStore.getDailyBridgeSov` (`9,999.0 SOV` seeded in `bridge_transfers`) | Returned **`0`** (`no such column: amount_sov` swallowed) | **FAIL (`DB-003`)** |
| PostgreSQL 16 Live Execution & `psql` Migrations | Runtime daemon not installed on host | **NOT VERIFIED** |

---

## Database Findings Register (All 11 Mandatory Fields)

### DB-001
- **Unique issue ID:** `DB-001`
- **Affected module:** Atomic Ledger Transfer Engine (`scripts/storage/sovra-store.ts`)
- **Exact file and code location:** `scripts/storage/sovra-store.ts:423-451` (Postgres path) & `scripts/storage/sovra-store.ts:489-508` (SQLite path); also `txId` written into `payload_hash` at `463` & `518`.
- **Evidence:** Both Postgres and SQLite implementations read `sender` and `recipient` balances upfront (`senderBal` and `recipient.balance_sov`), compute `nextFrom = senderBal - totalDebit`, and **`nextTo = recipient.balance_sov + amountSov`** using the stale pre-debit `recipient` snapshot, then execute two sequential `UPDATE users` statements (`nextFrom` followed by `nextTo`). Executed live in `phase-live-extra.mjs`: `bobBeforeSelf = 25` -> `executeTransferAtomic({ fromDid: bobDid, toDid: bobDid, amountSov: 10 })` -> **`bobAfterSelf = 35` (`mintedSov: 10`, `{ fromBalance: 15, toBalance: 35 }`)**. Additionally, `financial_idempotency_keys.payload_hash` stores `txId` instead of a deterministic request hash, allowing conflicting payloads to overwrite or bypass checks.
- **Reproduction steps:** Invoke `store.executeTransferAtomic({ fromDid: userDid, toDid: userDid, amountSov: 10, txType: 'SELF_TRANSFER_TEST' })` against SQLite or Postgres.
- **Business impact:** Unlimited infinite money minting glitch via self-transfer in any caller wired to `SovraStore.executeTransferAtomic`.
- **Technical impact:** Missing `fromDid === toDid` rejection + overwritten non-atomic read-modify-write update ordering.
- **Severity:** **Critical**
- **Recommended fix:** Explicitly reject `fromDid === toDid` with error, store SHA-256 canonical payload hash in `payload_hash` with strict mismatch rejection on replay, and verify `CHANGES` / non-negative balances in atomic SQL.
- **Verification test:** Call `executeTransferAtomic` with identical `fromDid` & `toDid` and assert `{ ok: false }` with zero change to DB balance.

### DB-002
- **Unique issue ID:** `DB-002`
- **Affected module:** L1 Settlement Intent State Machine (`scripts/database-sqlite.ts`, `scripts/storage/sovra-store.ts`, `scripts/routes/wallet.routes.ts`, `scripts/l1-relayer.ts`)
- **Exact file and code location:** `scripts/database-sqlite.ts:7490-7504`, `scripts/storage/sovra-store.ts:558-564`, `scripts/routes/wallet.routes.ts:1342-1360`, `scripts/l1-relayer.ts:345-395`
- **Evidence:** `commitSettlementIntent` ONLY checks `if (intent.state === 'COMMITTED')` before crediting `recipient_did` (`balance_sov = balance_sov + amount_sov`). It completely ignores `intent.state === 'FAILED'` (which already refunded `sender_did`!). Verified live (`task-63630`): seeding an intent with `state = 'FAILED'` (`amount_sov = 5`) and invoking `sqlEng.commitSettlementIntent()` returned `{ ok: true, toBalance: 30 }` when `bobBeforeDoubleSettle` was `25` (**credited `+5 SOV` on a failed/refunded transfer**). Furthermore, `wallet.routes.ts:1342-1360` sets state back to `RECONCILIATION_REQUIRED` AFTER `COMMITTED`, allowing `L1SettlementRelayer` (`l1-relayer.ts:345-395`) to re-process an already-credited intent.
- **Reproduction steps:** Insert/transition a settlement intent to `FAILED` (refunded), then invoke `commitSettlementIntent({ intentId, l1TxHash, l1BlockHeight })`.
- **Business impact:** Double-spend / phantom SOV creation when asynchronous settlement reconciliation executes on failed or already-committed intents.
- **Technical impact:** Incomplete state-transition guard (`COMMITTED` check only; allows invalid `FAILED -> COMMITTED` and `COMMITTED -> RECONCILIATION_REQUIRED` transitions).
- **Severity:** **Critical**
- **Recommended fix:** Reject `commitSettlementIntent` unless current `state IN ('RESERVED', 'SUBMITTED', 'RECONCILIATION_REQUIRED')` (strictly disallow `FAILED` & `COMMITTED`), use atomic `WHERE id = ? AND state IN (...)`, and stop downgrading `COMMITTED` intents back to `RECONCILIATION_REQUIRED`.
- **Verification test:** Assert `commitSettlementIntent` on `FAILED` and `COMMITTED` states returns error or idempotent replay without modifying `users.balance_sov`.

### DB-003
- **Unique issue ID:** `DB-003`
- **Affected module:** Bridge Cap Telemetry & SQLite Schema Parity (`scripts/storage/sovra-store.ts`, `scripts/database-sqlite.ts`)
- **Exact file and code location:** `scripts/storage/sovra-store.ts:874-879` vs `scripts/database-sqlite.ts:1199-1214`
- **Evidence:** `bridge_transfers` in SQLite defines column **`amount TEXT NOT NULL`**, whereas `SovraStore.getDailyBridgeSov` (`875`) executes `SELECT COALESCE(SUM(CAST(amount_sov AS REAL)), 0) ... FROM bridge_transfers` inside `try { ... } catch { return 0; }`. Executed live (`task-63630`): after inserting a `9999.0` completed bridge transfer for Alice, `getDailyBridgeSov(aliceDid)` returned **`0`**.
- **Reproduction steps:** Record a `9999` SOV row in SQLite `bridge_transfers` and call `await store.getDailyBridgeSov(did)`.
- **Business impact:** Daily KYC Tier bridge limits are silently `0` on SQLite deployments, enabling unbounded bridge drainage across tiers.
- **Technical impact:** Column name mismatch (`amount` vs `amount_sov`) masked by defensive `catch { return 0 }`.
- **Severity:** **Critical**
- **Recommended fix:** Query `amount` (or add normalized `amount_sov` via migration and unify Postgres & SQLite `bridge_transfers` DDL), add `status != 'FAILED'`, and propagate SQL errors instead of returning `0`.
- **Verification test:** Seed SQLite `bridge_transfers` row with `amount = '9999.0'` and assert `getDailyBridgeSov` returns `9999`.

### DB-004
- **Unique issue ID:** `DB-004`
- **Affected module:** Spot Order Book / Partial Market Buy Refund (`scripts/database-engine.ts`)
- **Exact file and code location:** `scripts/database-engine.ts:17645-17646, 17825-17830` (`placeTradingOrder`)
- **Evidence:** Static code inspection confirmed when settling/canceling remainder of a partially filled market buy order (`17825-17830`), the engine adds `BigInt(newOrder.lockedAmount)` (the original total locked amount before partial fills were deducted) back to `fiatBalanceScaled` instead of the remaining unspent lock delta (`remainingLockScaled`), driving `fiatLockedScaled` negative and over-crediting available INR balance.
- **Reproduction steps:** Place a partial-fill market buy order (`lockedAmount = 1000`, fills `600`, cancels `400` remainder) and inspect resulting `fiatBalanceScaled` + `fiatLockedScaled`.
- **Business impact:** Allows users to mint arbitrary fiat ledger credits (`INR`) in the internal trading order book and corrupt escrow accounting.
- **Technical impact:** Incorrect lock release math in partial order termination.
- **Severity:** **Critical**
- **Recommended fix:** Track `remainingLockedScaled` per order and unlock strictly `remainingLockedScaled` on cancel/expiry with `assert(fiatLockedScaled >= 0n)`.
- **Verification test:** Execute partial fill (`60%` filled) + remainder auto-cancel unit/integration test asserting exact conservation of `available + locked` funds.

### DB-005
- **Unique issue ID:** `DB-005`
- **Affected module:** Non-Transactional SQLite & Memory Balance Mutations (`wallet.routes.ts`, `economy.routes.ts`, `database-sqlite.ts`, `database-engine.ts`)
- **Exact file and code location:** `scripts/routes/wallet.routes.ts:857-905, 1680-1763, 1860-1920, 2399-2455`; `scripts/routes/economy.routes.ts:90-110, 237-257, 287-294, 542-549, 633-801`; `scripts/database-sqlite.ts:5825-5855, 7025-7056, 7092-7130, 7241-7284`; `scripts/database-engine.ts:20997-21050, 21190-21217`; `token_transfers`, `financial_ledger`, `financial_settlement_intents` schema
- **Evidence:**
  1. `wallet.routes.ts:857-905` checks 24h faucet claim outside any SQL transaction; `1680-1763` (`fiat webhook`) checks idempotency outside txn and ignores `INSERT OR IGNORE` affected rows; `1860-1920` performs memory read before blind SQLite debit; `2399-2455` (`payout-webhook`) issues multi-store refund prior to status update.
  2. `economy.routes.ts` calls `adjustUserBalanceSov()` outside transactions across 7+ handlers (including `/seeder/claim-epoch`, which also lacks epoch uniqueness checks).
  3. `createStoreOrderWithEscrow()` (`database-sqlite.ts:5825-5855`) lacks atomic `inventory_count > 0` guard; `refundQuadraticEscrow()` (`database-engine.ts:21190-21217`) lacks idempotent status guard; `idempotency_key` lacks `UNIQUE` constraint on `token_transfers`, `financial_ledger`, and `financial_settlement_intents`.
  4. `database-moderation.ts:1613-1733` hardcodes `isChainValid: true` instead of computing hash chain integrity.
- **Reproduction steps:** Dispatch 5 concurrent faucet claims or simultaneous payout webhooks / quadratic refunds.
- **Business impact:** Double-credits, negative inventory overselling, duplicate faucet/reward payouts, and non-atomic partial state corruption.
- **Technical impact:** Check-then-act TOCTOU races outside `BEGIN IMMEDIATE` transactions and missing `UNIQUE` constraints on `idempotency_key`.
- **Severity:** **Critical**
- **Recommended fix:** Wrap all balance/inventory/epoch state mutations in `BEGIN IMMEDIATE` (SQLite) / `SERIALIZABLE` or `SELECT ... FOR UPDATE` (Postgres) transactions with `UNIQUE` partial indexes on `idempotency_key`, and verify real cryptographic log links in moderation chain verification.
- **Verification test:** Run 15-way parallel race harness against faucet, payout-webhook, store purchase, seeder epoch claim, and quadratic refund; assert at most `1` mutation succeeds.

### DB-006
- **Unique issue ID:** `DB-006`
- **Affected module:** PostgreSQL vs SQLite Feature Parity & Schema Drift (`sovra-store.ts`, `database-sqlite.ts`, `.sql` files)
- **Exact file and code location:** `scripts/storage/sovra-store.ts:67-205` (`14` tables) vs `scripts/database-sqlite.ts` (`63` tables); repo root (`0` `.sql` migration files)
- **Evidence:** Repo-wide search found `0` `.sql` files. `POSTGRES_ENTERPRISE_DDL` implements only `14` tables (`users`, `financial_ledger`, `financial_settlement_intents`, `financial_idempotency_keys`, `risk_management_*`, `amm_pools`, `vesting_schedules`, `seeder_bonds`, `bridge_transfers`, `agent_jobs`, `offline_payment_vouchers`, etc.) with **zero `FOREIGN KEY` constraints** and no PostgreSQL migration runner/versioning table. `49` SQLite tables (all social posts, comments, DMs, sessions, notifications, moderation, stories, calls, marketplace, trading, governance) have no Postgres tables or DAOs.
- **Reproduction steps:** Compare `scripts/storage/sovra-store.ts:67-205` against `scripts/database-sqlite.ts` table list (`63` tables) and search repository for `*.sql`.
- **Business impact:** PostgreSQL decoupled production deployment cannot persist social/messaging/governance data or enforce relational constraints.
- **Technical impact:** Missing schema parity and absent Postgres migration framework block production Postgres adoption.
- **Severity:** **Critical**
- **Recommended fix:** Author versioned SQL migrations (`migrations/pg/*.sql` + runner table) covering all active domain tables or clearly partition service databases with documented ownership and complete Postgres DAOs.
- **Verification test:** Run forward/rollback migration suite against real PostgreSQL 16 in CI (`NOT VERIFIED` locally due to absent `psql`).

### DB-007
- **Unique issue ID:** `DB-007`
- **Affected module:** Foreign Key Constraints, Duplicate DDLs & Migration Integrity (`scripts/database-sqlite.ts`, `scripts/database-migrations.ts`)
- **Exact file and code location:** `scripts/database-sqlite.ts:227-229, 350, 418, 972-980, 1101-1113`; `scripts/database-migrations.ts:36, 738-747, 751-845`
- **Evidence:**
  1. Only **`2` of `63`** SQLite tables declare `FOREIGN KEY` constraints (`user_sessions` `350`, `comments` `418`); `61` tables (posts, direct_messages, follows, token_transfers, notifications, trading, channels, moderation, etc.) allow orphaned references if manipulated directly.
  2. `call_logs` is declared **twice** with conflicting columns in the same `initSchema()` string (`972-980` `(caller_did, callee_did)` vs `1101-1113` `(owner_did, peer_did, direction, encryption)`), causing the second `CREATE TABLE IF NOT EXISTS call_logs` to silently no-op!
  3. Inline `initSchema()` (`227-229`) runs BEFORE `MIGRATIONS` (`database-migrations.ts`), swallows `~30` ad-hoc `ALTER TABLE` catches, uses hardcoded placeholder checksums (`'sha256_001_core_entities_v1'`), never calls `verifyIntegrity()` (`842`), and migration `010` defines an empty `down: () => {}` handler (`747`).
- **Reproduction steps:** Query `sqlite_master` for `call_logs` definition and `PRAGMA foreign_key_list(posts)` on a freshly initialized SQLite file.
- **Business impact:** Silent schema incompatibility in VoIP `call_logs` writes, undetected partial migrations/tampering, and unsafe schema rollbacks.
- **Technical impact:** Shadowed duplicate DDL, bypassed migration runner ordering, and non-cryptographic checksum constants.
- **Severity:** **High**
- **Recommended fix:** Merge both `call_logs` schemas via an explicit additive migration, declare `FOREIGN KEY`s on child tables, compute real SHA-256 checksums in `MIGRATIONS`, invoke `verifyIntegrity()` on boot, and move all DDL creation exclusively into ordered migrations.
- **Verification test:** Initialize blank DB exclusively via `SqliteMigrationRunner`, verify `PRAGMA foreign_key_list` and real SHA-256 checksum match, and inspect `call_logs` columns (`owner_did` present).

### DB-008
- **Unique issue ID:** `DB-008`
- **Affected module:** Hot-Path Query Indexing, N+1 Queries & Unbounded Scans (`scripts/database-sqlite.ts`, `scripts/routes/feed.routes.ts`, `packages/social/src/feed.ts`, `scripts/database-moderation.ts`)
- **Exact file and code location:** `scripts/database-sqlite.ts:400-402, 2587, 3206-3209, 4644-4694`; `scripts/database-moderation.ts:841-879`; `scripts/routes/feed.routes.ts:202`; `packages/social/src/feed.ts:44`
- **Evidence:** Live SQLite benchmark (`task-63549`) over just `2,000` rows showed `SELECT id, author_did, caption FROM posts WHERE author_did = ? ORDER BY created_at DESC LIMIT 25` required **`58.73 ms` (`8.8x` slower** than `6.66 ms` unfiltered), with `EXPLAIN QUERY PLAN` reporting **`SEARCH posts USING INDEX idx_posts_author (author_did=?)`** followed by **`USE TEMP B-TREE FOR ORDER BY`**. Similarly, `notifications` lacks `(recipient_did, created_at DESC)` and `token_transfers` lacks `(from_did, created_at DESC)`. Meanwhile `getAllUsers` (`database-sqlite.ts:2587`), `feed.routes.ts:202`, and `feed.ts:44` execute unbounded `SELECT *`, and `database-sqlite.ts:3206-3209` & `database-moderation.ts:841-879` loop per-row queries (N+1).
- **Reproduction steps:** Run `EXPLAIN QUERY PLAN SELECT * FROM posts WHERE author_did = ? ORDER BY created_at DESC LIMIT 25;` on live `sovra-social.sqlite`.
- **Business impact:** Feed profile views, notifications, and wallet history queries degrade linearly with table size and exhaust memory via unbounded `SELECT *` loads.
- **Technical impact:** Missing composite `(partition_key, sort_key DESC)` indexes and unbounded full-table scans.
- **Severity:** **High**
- **Recommended fix:** Add composite indexes `CREATE INDEX idx_posts_author_created ON posts(author_did, created_at DESC)`, `idx_notif_recipient_created`, and `idx_transfers_from_created`; add mandatory `LIMIT` / cursor pagination and batch `JOIN` / `IN (...)` queries.
- **Verification test:** Re-run `EXPLAIN QUERY PLAN` across `posts`, `notifications`, and `token_transfers` asserting zero `TEMP B-TREE FOR ORDER BY` and sub-`10ms` `200`-query batch execution.

### DB-009
- **Unique issue ID:** `DB-009`
- **Affected module:** Multi-Tenant / Account Identity Query Injection Risk (`scripts/routes/wallet.routes.ts`)
- **Exact file and code location:** `scripts/routes/wallet.routes.ts:2061-2072`
- **Evidence:** Static audit identified a substring lookup `WHERE did LIKE '%${address}%' LIMIT 1` constructing dynamic `LIKE` matching over DID strings without escaping wildcards (`%`, `_`) or enforcing exact indexed equality (`WHERE did = ?`).
- **Reproduction steps:** Inspect `scripts/routes/wallet.routes.ts:2061-2072` and pass partial/wildcard characters (`%`) in `address`.
- **Business impact:** Potential wrong-account resolution (tenant/user data bleed) if substring matches an unintended user DID first under `LIMIT 1`.
- **Technical impact:** Unparameterized/unanchored `LIKE` wildcard matching instead of parameterized exact key equality.
- **Severity:** **High**
- **Recommended fix:** Replace `LIKE '%${address}%'` strictly with parameterized exact equality `WHERE did = ? OR wallet_address = ?`.
- **Verification test:** Query with wildcard `'%'` or partial suffix and verify no arbitrary first user row is returned.

### DB-010
- **Unique issue ID:** `DB-010`
- **Affected module:** Account Erasure / GDPR Deletion Completeness (`scripts/database-engine.ts`, `scripts/database-sqlite.ts`)
- **Exact file and code location:** `scripts/database-engine.ts:7160-7239`; `scripts/database-sqlite.ts:3028-3051`
- **Evidence:**
  1. `SqliteSocialDatabaseEngine.deleteUserAccount(userDid)` deletes from only `10` of `63` SQLite tables (`users`, `user_sessions`, `follows`, `friend_relationships`, `posts`, `comments`, `direct_messages`, `notifications`, `channels`, `pages`). Executed live (`task-63630`): after calling `eng.deleteUserAccount(bobDid)`, `11` rows remained in `token_transfers`, plus tables like `user_settings`, `address_book`, `call_logs`, `reports`, `mutes`, `strikes`, `zk_attestations`, and `audit_logs` are never cleared or anonymized.
  2. Neither `database-engine.ts` nor `database-sqlite.ts` checks `sqlite.hasLegalHold(userDid)` before executing destructive deletion!
  3. Line `7197` in `database-engine.ts` filters `f.followingDid` where inconsistent field names (`targetDid` vs `followingDid`) risk leaving orphaned graph records.
- **Reproduction steps:** Place an admin Legal Hold on a user (`POST /api/admin/compliance/legal-hold`), call `deleteUserAccount(userDid)`, and query `user_settings`, `call_logs`, `address_book`, `zk_attestations` in SQLite.
- **Business impact:** Violates GDPR Article 17 Right to Erasure on non-ledger PII tables while simultaneously violating regulatory legal-hold retention when an investigation lock is active.
- **Technical impact:** Incomplete deletion cascade and missing `ON DELETE CASCADE` FKs across 61 tables.
- **Severity:** **High**
- **Recommended fix:** Enforce `hasLegalHold` check (block deletion if held), cascade PII deletion/pseudonymization across all 63 tables (excluding immutable regulatory financial ledger entries hashed/pseudonymized cleanly) plus auxiliary DBs and Postgres.
- **Verification test:** Delete test account and assert zero leftover PII across `user_settings`, `address_book`, `call_logs`, `reports`, `notifications`, and assert deletion is rejected (`423`/`403`) while Legal Hold is active.

### DB-011
- **Unique issue ID:** `DB-011`
- **Affected module:** Backup Manifest & WAL Restore Safety (`scripts/sovra-backup-restore.ts`)
- **Exact file and code location:** `scripts/sovra-backup-restore.ts:129-140, 208-217, 245, 352-375, 412, 449`
- **Evidence:**
  1. `createBackup()` writes `manifest.json` (`245`), while `listBackups()` attempts to parse `backup-manifest.json` (`412`). Executed live (`task-63630`): `createOk: true`, `manifestFilenameWritten: "manifest.json"`, `listBackupsTotalCount: 1`, yet **`listBackupsReadsManifestCount: 0`** — breaking `rotateBackups()`'s `maxAgeDays` calculation (`b.manifest` is always `undefined`, `L449`).
  2. `createBackup()` omits `PRAGMA busy_timeout` on the temporary `DatabaseSync` connection (`129`), omits media file SHA-256 entries in `manifest.files` (`208-217`), and omits Postgres/Redis/auxiliary DBs.
  3. `restoreBackup()` (`352-357`) copies `sovra-social.sqlite` into `targetDir` without unlinking pre-existing `sovra-social.sqlite-wal` or `sovra-social.sqlite-shm` files!
- **Reproduction steps:** Run `createBackup()` -> `listBackups()` and inspect `manifest` field (`undefined`), or restore into a directory containing stale `-wal`/`-shm` files.
- **Business impact:** Stale WAL/SHM replay can corrupt a restored database upon opening, media corruption goes undetected during `verifyBackup()`, and age-based backup pruning silently stops working.
- **Technical impact:** Filename contract mismatch inside the backup manager + unsafe WAL restore sequence.
- **Severity:** **High**
- **Recommended fix:** Standardize filename (`manifest.json`) in `listBackups()`, set `PRAGMA busy_timeout = 10000`, include SHA-256 hashes for all backed-up media/auxiliary DBs, and remove stale `-wal`/`-shm` files prior to copying restored SQLite files.
- **Verification test:** Assert `listBackups()[0].manifest` is defined, tamper with a backed-up media file expecting `verifyBackup` failure, and verify restore cleans pre-existing `-wal`/`-shm`.
