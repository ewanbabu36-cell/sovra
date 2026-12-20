# Sovra Phase 10.8 — Measured RTO & RPO Baseline Report

**Measurement Date:** 2026-12-17  
**Source Data:** [PHASE10_BACKUP_RESTORE_EVIDENCE.json](file:///d:/Sovra/docs/PHASE10_BACKUP_RESTORE_EVIDENCE.json)

| Component | Operation / Failure Mode | Backup / Dump Time | Restore / Recovery Time (**RTO**) | Observed Data Loss (**RPO**) | Environment Scope |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SQLite WAL (`SovraBackupManager`) | `VACUUM INTO` snapshot + SHA-256 restore (40 KB fixture) | `16.66 ms` | **`10.39 ms`** (`11 ms` overall drill) | `0` committed transactions (snapshot RPO) | Single Windows NVMe host |
| PostgreSQL 16.16 TLS (`sovra_p10`) | `pg_dump -Fc` + `pg_restore` into new DB | `349 ms` | **`861 ms`** | `0` committed rows vs dump timestamp | WSL2 Ubuntu-24.04 (`127.0.0.1:55432`) |
| PostgreSQL 16.16 TLS Daemon | `pg_ctl restart -m fast` + TLS verify | N/A | **`842 ms`** | `0` committed rows (WAL replay) | WSL2 Ubuntu-24.04 (`sslmode=verify-full`) |
| Redis 7.0.15 TLS (`appendonly yes`) | Hard process shutdown (`SIGTERM`) + cold start + TLS `GET` | N/A | **`229 ms`** | `0` acknowledged keys (`appendonly yes`) | WSL2 Ubuntu-24.04 (`tls-port 56379`) |
| Sovra L1 Node (`sovrad.exe` `node3`) | `SIGKILL` crash + restart + catch-up to `height=3` | N/A | **`235 ms`** | `0` committed blocks lost (`3/4` quorum survived) | Local 4-node cluster (`chain/sovrad.exe`) |

> [!IMPORTANT]
> Measured RTO/RPO numbers reflect compact local single-host datasets (`< 10 MB`). Large production databases (`10 GB+` Postgres/media stores) will scale dump/restore RTO proportionally with storage I/O and network bandwidth and MUST be benchmarked on cloud staging infrastructure (`BLOCKED` locally).
