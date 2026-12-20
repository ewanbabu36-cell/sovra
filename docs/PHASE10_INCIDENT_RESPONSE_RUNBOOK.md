# Sovra Phase 10.8 — Production Incident Response & Recovery Runbook

**Owner:** Sovra SRE & Security Engineering  
**Last Verified:** 2026-12-15  

---

## 1. Severity Classification & Escalation SLA

| Severity | Definition | Initial Response | Mitigation Target | Examples |
| :--- | :--- | :--- | :--- | :--- |
| **SEV-1 (Critical)** | Funds at risk, double-spend anomaly, validator equivocation, credential leak, or complete outage | Immediate (`< 10 min`) | `< 30 min` circuit breaker | Negative balance / `failedIntentsInLedger > 0`, BFT halt, active key exposure |
| **SEV-2 (High)** | Degraded trading/chat latency, single replica / single non-hub validator down, high 5xx rate | `< 15 min` | `< 2 hr` | Redis TLS failure, single pod OOMKill, `P10-DEF-010` reconciliation backlog |
| **SEV-3 (Medium)** | Non-financial UI glitch, single media transcoder backlog | `< 4 hr` | Next release cycle | Thumbnail delay, telemetry export lag |

---

## 2. Emergency Procedures

### 2.1 Financial Circuit Breaker & Ledger Freeze
1. Trigger global trading circuit breaker (`POST /api/admin/trading/circuit-breaker` with verified Super-Admin RBAC + multi-sig governance approval).
2. Inspect unresolved L1 settlement backlog:
   - **SQLite:** `SELECT id, state, amount_sov, last_error FROM financial_settlement_intents WHERE state IN ('RESERVED','SUBMITTED','RECONCILIATION_REQUIRED');`
   - **PostgreSQL:** Check `financial_settlement_intents` and `financial_ledger` under `sovra_admin` (TLS `sslmode=verify-full` only).
3. Verify invariant before resuming: zero `users.balance_sov < 0` and zero `FAILED` intents with settled credits.

### 2.2 PostgreSQL 16 Backup & Safe Restoration
1. Verify backup integrity BEFORE overwriting production state (`pg_restore --list <archive.dump>` exits `0`).
2. Restore into isolated verification database (`createdb sovra_restore && pg_restore -d sovra_restore <archive.dump>`), run migration & ledger balance checks, then swap atomically inside maintenance window.

### 2.3 SQLite `SovraBackupManager` Restoration
1. Stop API process cleanly (`SIGTERM`) so no open file handles lock `sovra-social.sqlite`.
2. Run `verifyBackup(backupDir)` first; ensure `ok === true` and zero SHA-256 mismatches.
3. Call `restoreBackup(backupDir, targetDir)` — confirms stale `-wal`, `-shm`, and `-journal` files are unlinked prior to restoring `.sqlite` and re-verifies `PRAGMA integrity_check`.

### 2.4 Validator / Key Compromise Response
1. Immediately kill affected `sovrad` instance (`SIGKILL`) to prevent conflicting double-sign votes (`~/.sovra/privval_state.json` preserves high-water mark).
2. Do **NOT** copy keystores across multiple running validators simultaneously.
3. Rotate keys cleanly with `chain/cmd/rotate-keys` / HSM slot re-keying and notify governance Security Council (`3-of-5` threshold).
4. For historical Git secret exposures (`P10-DEF-002`), follow [PHASE10_GIT_CLEANUP_PLAN.md](file:///d:/Sovra/docs/PHASE10_GIT_CLEANUP_PLAN.md) after repository backup and owner sign-off.
