# SOVRA — FAILURE SIMULATION, RECOVERY & RESILIENCE REPORT

**Audit Baseline:** `D:\Sovra` (`main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`)  
**Scope:** Real failure drills executed in `task-63549`, `task-63630`, and `phase-live-extra.mjs`, plus infrastructure failure-mode review (`NOT VERIFIED` items clearly marked).

---

## Failure Simulation Summary Matrix

| Scenario | Simulation Method | Observed Outcome | Status / Finding |
| :--- | :--- | :--- | :--- |
| **Hard Server Kill & Reboot** (`task-63630`) | Created post, killed tree (`taskkill /F /T`), rebooted `:3099` on same `STORAGE_DIR` | Post survived reboot (`200`); **economy/staking queue (`unbonding_queue`) WIPED** (`pendingCount: 0`) | **PARTIAL FAIL (`FUNC-001`)** |
| **Expired / Revoked Auth & Refresh Reuse** (`task-63630`) | Logged out token & replayed consumed `refreshToken` | Logout immediately blocked token (`401`); refresh replay flagged `isCompromised: true` & revoked active session (`401`) | **PASS** |
| **Interrupted Chunked Upload / Premature Abort** (`task-63549`) | Opened `/api/videos/upload/chunk` claiming `Content-Length: 50000`, sent 200 bytes, destroyed socket | Server survived cleanly without crash (`serverHealthyAfterAbort: true`, `GET /healthz -> 200`) | **PASS** |
| **Duplicate Financial Requests** (`task-63549`) | Replayed identical `idempotencyKey` (`15 SOV` x 10 from `50 SOV`) | `1 EXECUTED`, `9 REPLAY`, exact Alice=`35`, Bob=`15` | **PASS** |
| **Concurrent Balance Debits** (`task-63630`) | `15` parallel HTTP `POST /api/wallet/transfer` (`10 SOV` from `100 SOV`) | `10` HTTP `200`, `5` HTTP `400`, zero overdraft | **PASS** |
| **Settlement Intent State Recovery (`FAILED -> COMMIT`)** | Transitioned settlement intent to `FAILED`, called `commitSettlementIntent` | Credited `+5 SOV` twice despite refunded `FAILED` state | **FAIL (`DB-002`)** |
| **Backup & Restore Drill (`SovraBackupManager`)** (`task-63630`) | Executed `createBackup({includeMedia:true})`, `verifyBackup`, `listBackups`, `restoreBackup` | Create/Verify/Restore passed SQLite check, **but `listBackups()` read `0/1` manifests (`manifest.json` vs `backup-manifest.json`), WAL not cleaned, aux DBs excluded** | **PARTIAL FAIL (`REC-001`..`REC-003`)** |
| **Postgres / Redis Outage & Split-Brain Failover** | External Postgres & Redis daemons unavailable on host | Code review only (`SharedSecurityStore` falls back / fails closed); live network partition unexecuted | **NOT VERIFIED** |
| **L1 Native `sovrad` Chain Disconnect** | JS `l1ChainSupervisor` fallback / `isL1RpcAvailable` `1200ms` timeout | In-process JS L1 fallback spins up when native Go binary absent; multi-node Byzantine partition unexecuted | **PARTIAL (`REC-004`)** |
| **Deployment Rollback / CI Regression** | Executed `pnpm test` (`vitest run`) & reviewed `.github/workflows/*.yml` | No automated deployment rollback workflow; `pnpm test` exited `1` (`112 failed files`) | **FAIL (`REC-005`)** |

---

## Failure & Recovery Findings Register (All 11 Mandatory Fields)

### REC-001
- **Unique issue ID:** `REC-001`
- **Affected module:** Disaster Recovery Backup Rotation (`scripts/sovra-backup-restore.ts`)
- **Exact file and code location:** `scripts/sovra-backup-restore.ts:245, 412, 449`
- **Evidence:** `createBackup()` writes `manifest.json` (`245`), while `listBackups()` searches for `backup-manifest.json` (`412`). Executed live in `task-63630`: `createOk: true`, `manifestFilenameWritten: "manifest.json"`, `listBackupsTotalCount: 1`, `listBackupsReadsManifestCount: 0`. As a result, `rotateBackups()` (`449`) evaluates `b.manifest ? ... : false`, disabling time-based retention pruning completely.
- **Reproduction steps:** Run `await mgr.createBackup()`, then `mgr.listBackups()`, then inspect `.manifest` (returns `undefined`).
- **Business impact:** Expired backups either accumulate forever causing disk exhaustion (`ENOSPC`) or rotation policies fail audit compliance.
- **Technical impact:** Hardcoded filename mismatch between backup writer (`manifest.json`) and catalog reader (`backup-manifest.json`).
- **Severity:** **High**
- **Recommended fix:** Align `listBackups()` to read `manifest.json`, fail `createBackup`/`rotateBackups` loudly on malformed manifests instead of silent `catch (_) {}`, and verify disk space thresholds before snapshot.
- **Verification test:** Create backups older than `maxAgeDays`, run `rotateBackups()`, and assert aged snapshots are listed and pruned.

### REC-002
- **Unique issue ID:** `REC-002`
- **Affected module:** Backup Restore WAL Contamination & Media Checksum Blindness (`scripts/sovra-backup-restore.ts`, `docker/litestream.yml`)
- **Exact file and code location:** `scripts/sovra-backup-restore.ts:129-140, 208-217, 352-375`; `docker/litestream.yml:6-17`
- **Evidence:**
  1. `restoreBackup()` copies `sovra-social.sqlite` over `targetDir` (`355`) without removing existing `sovra-social.sqlite-wal` or `sovra-social.sqlite-shm`. Re-opening the restored DB while stale `-wal` frames exist on disk causes SQLite to replay old uncommitted frames or fail header checks.
  2. Backup media files (`208-217`) are copied recursively without recording SHA-256 hashes in `manifest.files`, so media tampering/bit-rot is invisible to `verifyBackup()`.
  3. Both `SovraBackupManager` and `docker/litestream.yml` omit auxiliary DBs (`shared-security-store`, `node-db`, `feed.ts`, `graph.ts`) and Postgres/Redis dumps.
- **Reproduction steps:** Write uncommitted frames into `sovra-social.sqlite-wal`, copy an earlier backup `.sqlite` via `restoreBackup()` into the same directory, and open `sovra-social.sqlite`.
- **Business impact:** Silent data corruption or resurrection of stale/deleted transactions after disaster recovery restore.
- **Technical impact:** Incomplete WAL file cleanup during physical restore + incomplete scope across polyglot storage engines.
- **Severity:** **High**
- **Recommended fix:** Unlink `-wal` and `-shm` sibling files (requiring stopped service/lock) during `restoreBackup()`, hash every media asset in `manifest.files`, and add `pg_dump` / Redis RDB snapshots to the DR runbook.
- **Verification test:** Leave stale `-wal` frame with a marker row in `targetDir`, execute `restoreBackup()`, and assert marker row is absent and `PRAGMA integrity_check` returns `ok`.

### REC-003
- **Unique issue ID:** `REC-003`
- **Affected module:** Video Upload Staging Orphans (`scripts/routes/video.routes.ts`)
- **Exact file and code location:** `scripts/routes/video.routes.ts:384-635`
- **Evidence:** `/api/videos/upload/init` creates upload session rows and staging directories (`staging_dir`). When a client disconnects mid-upload (`abortedSocketResult: 'destroyed_timeout'` in `task-63549`) or never hits `/complete`, abandoned staging chunks remain on disk unless a background reaper runs. Static inspection across `dev-server.ts` / `video.routes.ts` shows no scheduled automated reaper TTL job pruning expired `video_upload_sessions` staging files.
- **Reproduction steps:** Initialize chunked uploads via `/api/videos/upload/init`, upload partial chunks, and abort client connections repeatedly.
- **Business impact:** Slow disk leak exhausting node storage over weeks of interrupted mobile video uploads.
- **Technical impact:** Missing background TTL cleanup daemon for `IN_PROGRESS` `video_upload_sessions`.
- **Severity:** **Medium**
- **Recommended fix:** Schedule a periodic background job (e.g., hourly) expiring `IN_PROGRESS` upload sessions older than 24h and deleting their staging directories cleanly.
- **Verification test:** Backdate an `IN_PROGRESS` upload session `updated_at` > 24h, trigger reaper, and confirm staging directory removal + `EXPIRED` DB state.

### REC-004
- **Unique issue ID:** `REC-004`
- **Affected module:** L1 Settlement Failure & Outage Recovery (`scripts/l1-relayer.ts`, `scripts/routes/wallet.routes.ts`, `scripts/chain-supervisor.ts`)
- **Exact file and code location:** `scripts/routes/wallet.routes.ts:1342-1360`; `scripts/l1-relayer.ts:345-395`; `scripts/database-sqlite.ts:7490-7504`
- **Evidence:** When L1 RPC (`26657`) returns timeout/error or is temporarily unreachable during `/api/wallet/transfer`, `wallet.routes.ts` transitions the intent into `RECONCILIATION_REQUIRED` AFTER `COMMITTED`, and `L1SettlementRelayer` retries reconciliation against a `commitSettlementIntent` method that does not block `FAILED -> COMMITTED` transitions (observed live in `DB-002`). Meanwhile `chain-supervisor.ts` silently falls back to an in-process single-node JS consensus stub when native `sovrad` is unavailable, creating split-brain ledger state if deployed accidentally outside tests.
- **Reproduction steps:** Simulate L1 timeout during transfer or boot `chain-supervisor` without `sovrad` binary in `NODE_ENV=production`.
- **Business impact:** Double credits during network partition recovery or un-consensus-backed fake L1 blocks accepted as settled.
- **Technical impact:** Unsynchronized two-phase intent state machine and permissive JS chain fallback.
- **Severity:** **Critical**
- **Recommended fix:** Require explicit opt-in (`SOVRA_ALLOW_IN_PROCESS_L1_FALLBACK`) disallowed in `NODE_ENV=production` (fail closed if L1 RPC unreachable), and lock intent transitions (`RESERVED -> SUBMITTED/RECONCILIATION_REQUIRED -> COMMITTED | FAILED`) strictly in `SovraStore`.
- **Verification test:** Disconnect mock L1 mid-transfer, verify intent remains `RECONCILIATION_REQUIRED` (never `COMMITTED`), then restore L1 and confirm single exact settlement.

### REC-005
- **Unique issue ID:** `REC-005`
- **Affected module:** CI/CD Release & Deployment Rollback Readiness (`.github/workflows/production-release.yml`, `deploy/kubernetes/sovra-node.yaml`)
- **Exact file and code location:** `.github/workflows/ci.yml`, `.github/workflows/production-release.yml`, `deploy/kubernetes/sovra-node.yaml:38, 204`
- **Evidence:**
  1. Neither `.github/workflows/ci.yml` nor `production-release.yml` runs `go test ./...` for `chain/`, neither pushes versioned immutable image digests (`deploy/kubernetes/sovra-node.yaml:38, 204` hardcodes `:latest` tags!), and there is **no automated deployment rollback job, Helm/Argo revision rollback, or database downgrade verification**.
  2. Running `pnpm test` (`vitest run`) fails immediately (`112/398` files failed) because CI invokes `vitest run` without booting the live server required by ~40 E2E suites AND due to drifted tests (`chat-engine.test.ts`, `security.test.ts`, `cloud-deployment-artifacts.test.ts`).
- **Reproduction steps:** Run `corepack pnpm test` in clean CI checkout and inspect `deploy/kubernetes/sovra-node.yaml:38`.
- **Business impact:** Failed production deploys cannot be cleanly rolled back to an immutable image digest, and CI provides false or broken release signals.
- **Technical impact:** Unpinned `:latest` container tags, missing Go CI test execution, missing SBOM, and broken default `pnpm test` target.
- **Severity:** **High**
- **Recommended fix:** Pin container tags by Git SHA / digest (`ghcr.io/sovra-network/sovra-api:<sha>`), add `go test -count=1 ./...` & SBOM generation (`syft`/CycloneDX) to CI, fix failing test suites + spin test server via Vitest globalSetup, and add canary healthcheck + automated rollback workflow.
- **Verification test:** Execute full `.github/workflows/ci.yml` steps cleanly exiting `0` (`vitest` + `go test` + immutable SHA build).
