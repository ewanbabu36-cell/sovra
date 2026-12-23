# Sovra Phase 11.10 — Infrastructure Hardening & Disaster Recovery Report

**Date:** 2026-12-20  
**Implementation:** `experimental/sovra-cosmos/app/hardening.go`, `cmd/sovra-cosmosd/main.go`  
**Overall Phase 11.10 Status:** **PASS** *(local safe backup, tamper rejection, hardened config defaults, secret scrubbing, and restore RTO drill verified; multi-region cloud DR & Prometheus/Alertmanager stack not deployed)*

---

## 1. Hardened Node Defaults (`app.ApplyProductionConfigHardening`)

| Setting | Hardened Default | Security Rationale |
|---|---|---|
| `RPC.ListenAddress` | `tcp://127.0.0.1:<port>` | Prevents unauthenticated public RPC exposure |
| `RPC.PprofListenAddress` | `""` (disabled) | Eliminates heap/CPU profiling info leak & DoS surface |
| `RPC.CORSAllowedOrigins` | `[]` (empty) | Disables wildcard browser cross-origin RPC calls |
| `RPC.MaxOpenConnections` / `MaxBodyBytes` | `250` / `1,000,000` | Bounds HTTP RPC resource exhaustion |
| `P2P.MaxNumInboundPeers` / `Outbound` | `40` / `20` | Bounds eclipse & connection-flood surface |
| `Mempool.Size` / `MaxTxsBytes` / `MaxTxBytes` | `5000` / `64 MiB` / `1 MiB` | Bounds mempool memory exhaustion |
| Log redaction (`app.ScrubSecrets`) | Regex scrubbing | Redacts `priv_key`, `private_key`, `mnemonic`, `seed_phrase`, `api_key`, `token`, `secret`, `password`, `stk_`, `rtk_` |

---

## 2. Backup & Restore Disaster Recovery Drill (`TestP11_BackupRestoreDRDrill`)

- **Backup scope:** Copies `application.db`, `genesis.json`, `config.toml`, etc. with SHA-256 checksums recorded in `backup-manifest.json`.
- **Strict key exclusion:** Explicitly refuses to copy OR accept `priv_validator_key.json` / `node_key.json` (fails closed with `SECRET_LEAK_IN_BACKUP`!).
- **Path-traversal protection:** `VerifySafeBackup` rejects absolute paths or `..` entries inside `backup-manifest.json`.
- **Tamper detection:** Flipping 1 byte in backed-up `config/genesis.json` failed `VerifySafeBackup` with `CHECKSUM_MISMATCH`.
- **Measured Local Recovery Metrics (Synthetic 2-Block GoLevelDB):**
  - **Measured local restore RTO:** **`79.1401ms`** (directory restore + `NewSovraApp` + `LoadLatestVersion` + `LastCommitID` & balance match!)
  - **Measured RPO:** `0` committed blocks at backup snapshot height (`h=2`, identical `AppHash` & `bob` balance `10,007,777,000,000` uSOV)
  - *Note:* Real multi-GB mainnet RPO/RTO depends on snapshot cadence, disk IOPS, and WAN download bandwidth — **NOT claimed** from this local 2-block drill!

---

## 3. Unexecuted Production Infrastructure (`NOT VERIFIED`)

- Automated off-site encrypted S3/GCS/IPFS backup scheduling & retention policies (`NOT VERIFIED`).
- TLS 1.3 terminating reverse proxy with RPC authentication & rate limiting (`NOT VERIFIED`).
- Prometheus / Grafana / Alertmanager live alerting (`missed_blocks`, `peer_count`, `disk_free`) (`NOT VERIFIED`).
- Full multi-GB production database corruption recovery drill (`NOT VERIFIED`).
