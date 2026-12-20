# PHASE 8 — RISK-002: LIVE INFRASTRUCTURE VERIFICATION

**Date:** 2026-12-20  
**Scope:** PostgreSQL 16 TLS, Redis 7 TLS, Decoupled API Server, Docker Compose, Kubernetes, NGINX TLS 1.3, Multi-node L1 Cluster.  
**Rule Applied:** Only controls actually executed against live daemons are marked **PASS (Live Infrastructure Verified)**; static manifest audits are marked **Static Reviewed**; unavailable daemons/clusters are explicitly **BLOCKED**.

---

## 1. LIVE INFRASTRUCTURE VERIFIED — WSL2 PostgreSQL 16.16 TLS + Redis 7.0.15 TLS (`11/11 PASS`)

Executed live from Windows Node.js (`v24.19.0`, OpenSSL `3.5.7`) against ephemeral WSL2 `Ubuntu-24.04` **PostgreSQL 16.16** (`port 55432`, `ssl=on`, `TLSv1.2+`, `scram-sha-256`, `hostssl` only, non-SSL rejected) and **Redis 7.0.15** (`port 0`, `tls-port 56379`, ACL `user default off`, `user sovra_sec +@all -@dangerous`, `appendonly yes`, `appendfsync always`), with full teardown & cleanup afterward.

Evidence JSON: `scratch/p8-live-pg-redis-tls.json` (`2026-12-20T04:36:49.431Z`, `passed=11, failed=0, exit=0`).

| Check ID | Subsystem | Verification | Status | Duration | Verified Live Result |
|---|---|---|---|---|---|
| `PG-01` | PostgreSQL 16 | TLS `sslmode=verify-full` + `pg_stat_ssl` | **PASS (Live)** | `66ms` | `ssl=true, proto=TLSv1.3, cipher=TLS_AES_256_GCM_SHA384, role=sovra_admin` |
| `PG-02` | PostgreSQL 16 | Negative plaintext, untrusted CA & hostname mismatch | **PASS (Live)** | `44ms` | `plaintext_rejected=true, untrusted_ca_rejected=true, hostname_mismatch_rejected=true` |
| `PG-03` | PostgreSQL 16 | Schema DDL + idempotent `schema_migrations` (`v1, v2, v3`) | **PASS (Live)** | `483ms` | `1:expand_seeder_and_vesting_columns`, `2:enable_tenant_row_level_security_policies`, `3:harden_fail_closed_rls_and_expand_coverage` |
| `PG-04` | PostgreSQL 16 | Least-privilege `sovra_app` DDL denial + **Migration v3 fail-closed RLS** | **PASS (Live)** | `171ms` | `ddl_denied_42501=true, unscoped_insert_denied=true, unscoped_select_zero=true, cross_tenant_insert_denied=true, rls_isolated_to_tenantA=true` |
| `PG-05` | PostgreSQL 16 | 20-way concurrent opposing ACID transfers, self-transfer reject, idempotent replay & `409` conflict | **PASS (Live)** | `453ms` | `sum=2000, alice=975, bob=1025, deadlocks=0` |
| `PG-06` | PostgreSQL 16 | SQLi parameterized immunity | **PASS (Live)** | `4ms` | `users_intact_count=2` |
| `PG-07` | PostgreSQL 16 | `EXPLAIN` + `pg_dump` / `pg_restore` + `pg_ctl restart` | **PASS (Live)** | `1864ms` | Verified in `1859ms` (`sum=2000, users=2`) |
| `REDIS-01` | Redis 7 | `rediss://` TLS + ACL auth + negative plaintext, bad password & `FLUSHALL` `NOPERM` | **PASS (Live)** | `36ms` | `rediss_ok=true, bad_auth_rejected=true, plaintext_rejected=true, acl_noperm_flushall=true` |
| `REDIS-02` | Redis 7 | 10-way concurrent multi-replica nonce replay (`SET NX PX`), TTL expiry, distributed rate limit | **PASS (Live)** | `1394ms` | `nonce_race_1_of_10=true, ttl_expiry_ok=true, multi_replica_ratelimit_enforced=true` |
| `REDIS-03` | Redis 7 | Live AOF persistence & graceful restart recovery | **PASS (Live)** | `1248ms` | `outage_detected=true, redis_aof_restart_survived=true, reconnect_ms=684` |
| `API-01` | API Gateway | `DecoupledApiServer` (`NODE_ENV=production`) live PG 16 TLS + Redis 7 TLS boot | **PASS (Live)** | `94ms` | `port=55342, status=503 (L1 RPC absent — fail-closed!), pgHealthy=true, redisHealthy=true` |

### Bugs Caught & Fixed During Live Run
1. `scripts/infra/verify-live-pg-redis-tls.ts`: `PG-04` initially failed with `42501` (`ExecWithCheckOptions`) because Migration v3 RLS properly blocked un-scoped `INSERT INTO kyc_verifications`! Updated `PG-03` to assert `v3` and `PG-04` to assert fail-closed denials before scoped `withTenantContext()`.
2. `scripts/infra/verify-live-pg-redis-tls.ts`: `REDIS-03` attempted `SHUTDOWN NOSAVE` as ACL-restricted `sovra_sec`, which `-@dangerous` properly blocked! Updated `REDIS-03` to send graceful `SIGTERM` via PID file (flushing AOF).
3. `.github/workflows/ci.yml:117`: Fixed Redis ACL from `+@all` to `+@all -@dangerous` so GitHub Actions matches `REDIS-01`.
4. **Operational Note:** `ioredis` emitted `Skipping the ready check because INFO command fails: NOPERM` under `-@dangerous`; set `enableReadyCheck: false` in `SharedSecurityStore` or grant `+info@fast` explicitly in production ACLs to silence warnings cleanly.

---

## 2. Static Infrastructure Audit (Not Live-Deployed on Host)

| Artifact | Verified Hardening Controls | Remaining Gaps / Action Required |
|---|---|---|
| `docker/nginx.conf` | TLS 1.3/1.2, `http2`, HSTS 2y+preload, strict CSP, `server_tokens off`, HTTP→HTTPS `301`, mTLS `/rpc/` (`proxy_ssl_verify on`), blocks `/rpc/(dial_peers\|dial_seeds\|unsafe_)`, `/metrics`, `*.map`, `/internal/` | Internal API cluster (`sovra_api_cluster`) uses `http://` inside mesh — adopt mTLS/service mesh for zero-trust |
| `docker/docker-compose.decoupled.yml` | PG TLS (`ssl=on`, `sslmode=require`), Redis TLS (`port 0`, `tls-port 6379`, `rediss://`, `requirepass`, AOF), `cap_drop: [ALL]` + `no-new-privileges` on `validator-0` & `api`, mandatory env secrets | **`P8-FIND-008`:** `api` line 129 uses `http://validator-0:26657`; mutable tags (`postgres:16-alpine`, `redis:7-alpine`, `nginx:alpine`) not pinned `@sha256:`; `moderation-worker`, `search-worker`, `transcoder-worker`, `gateway`, `storage-node` lack `cap_drop: [ALL]`, `no-new-privileges:true`, `read_only: true` |
| `deploy/kubernetes/sovra-node.yaml` | `automountServiceAccountToken: false`, `runAsNonRoot`, `readOnlyRootFilesystem: true`, `capabilities.drop: ["ALL"]`, `RuntimeDefault` seccomp, HTTPS validator RPC & probes, mandatory `TMKMS_ADDRESS`, `PodDisruptionBudget`, `NetworkPolicy` (Ingress), placeholder `@sha256:RELEASE_*_DIGEST_REQUIRED` | Add `Egress` `NetworkPolicy` rules; add `from:` ingress-controller selector on `sovra-api-netpol` (currently open to any pod on `3001`); replace digest placeholders with CI provenance digests before apply |
| `deploy/validators/docker-compose.validators.yml` | Immutable compiled `Dockerfile.validator` image, `cap_drop: [ALL]`, `read_only: true`, `tmpfs: [/tmp]`, loopback-bound RPC/metrics (`127.0.0.1`), `SOVRA_PRIVVAL_TLS_REQUIRED=true`, `SOVRA_P2P_STRICT_TLS=true`, mandatory `TMKMS_ADDRESS` | Verify live 4-node failover & healthcheck against TLS-enabled RPC endpoint |

---

## 3. External / Blocked Infrastructure Gates

| Component | Status | Concrete Blocker | Evidence Required to Close |
|---|---|---|---|
| Docker Compose full stack | **BLOCKED** | `docker` CLI not installed on Windows or WSL2 | `docker compose up` health + TLS handshake + negative scan |
| Kubernetes staging cluster | **BLOCKED** | `kubectl` / `helm` / Kind / EKS cluster absent | `kubectl apply --dry-run=server`, pod security admission, `NetworkPolicy` egress test |
| NGINX TLS 1.3 live termination | **BLOCKED** | No container/NGINX runtime on host | `openssl s_client -tls1_3`, `curl` checks on `/metrics` (`403`), `/internal/` (`403`), `*.map` (`404`), `/rpc/` mTLS |
| Multi-node WAN L1 cluster (`test:infra`) | **BLOCKED** | Requires 4+ deployed Linux validators across independent hosts | Pass all 5 `test:infra` suites (`phase10-consensus-operations`, `p0-phase5-live-l1-cluster`, `phase15-2`, `phase15-5`, `phase15-6`) |
| Production firewall / DDoS / VPC / WAF | **NOT VERIFIED** | Cloud account & external network absent | Terraform/cloud policy review + external scan |
| Automated off-host backups & DR drill | **PARTIAL** (`PG-07` local verified) | Cloud object-storage WORM backup & cross-region restore untested | Scheduled PITR + WAL archive restore drill with measured RPO/RTO |
