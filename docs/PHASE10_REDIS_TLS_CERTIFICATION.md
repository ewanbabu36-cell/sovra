# PHASE 10.2 — Redis 7 TLS & Resilience Certification

**Timestamp:** 2026-12-15  
**Target Engine Tested:** Real Redis `7.0.15` (WSL2 `Ubuntu-24.04`, `--port 0 --tls-port 56379`, TLSv1.2/1.3, ACL `default off` + restricted `sovra_sec`, `appendonly yes`)  
**Suite Executed:** [verify-live-pg-redis-tls.ts](file:///d:/Sovra/scripts/infra/verify-live-pg-redis-tls.ts) (`REDIS-01` .. `REDIS-03`, `API-01`)

---

## 1. Real Infrastructure Verification Matrix

| Check ID | Scope | Measured Outcome | Classification |
| :--- | :--- | :--- | :---: |
| `REDIS-01` | `rediss://` TLS + ACL Auth + Negative Security | Live `rediss://` TLS handshake verified via `REDIS_CA_CERT`; invalid password rejected (`WRONGPASS`); plaintext non-TLS connection to port rejected; ACL `-@dangerous` denied `FLUSHALL` (`NOPERM`) (`23ms`) | **PASS** |
| `REDIS-02` | Multi-Replica Nonce Replay, Expiry & Rate Limiting | 10-way concurrent `SET NX PX` race across 2 `SharedSecurityStore` instances allowed strictly `1/10`; nonce expired cleanly after `1.2s` TTL; cross-replica `consumeRateLimitAsync` enforced exact `4`-request threshold (`1376ms`) | **PASS** |
| `REDIS-03` | Live Outage Detection & AOF Restart Survival | During `SHUTDOWN NOSAVE` outage, `healthCheck()` failed closed (`redisHealthy=false`); after `redis-server` restart, `ioredis` reconnected in `309ms` with persisted AOF keys intact (`5072ms`) | **PASS** |
| `API-01` | `DecoupledApiServer` Production Boot | Booted in `NODE_ENV=production` without `SOVRA_ALLOW_SINGLE_NODE_SQLITE`, reporting `redis: { configured: true, healthy: true }` (`123ms`) | **PASS** |

---

## 2. Production Defects Found & Fixed

- **`P10-DEF-008` (Redis Restart Resilience & Private CA Loading):** Updated `createRedisClient` in [shared-security-store.ts](file:///d:/Sovra/services/api/src/storage/shared-security-store.ts#L50-L92) to load `SOVRA_REDIS_CA_CERT` / `REDIS_CA_CERT` / `PGSSLROOTCERT` (failing closed with `CRITICAL_REDIS_TLS_CONFIG` if specified path is absent) and attach `.on('error', ...)` so transient Redis outages degrade `/readyz` cleanly instead of crashing the Node gateway process.

## 3. Verdict & Constraints

- **Status:** **PASS (Single-Node Live TLS Redis 7.0.15 + AOF Verified)**. Multi-node Redis Sentinel/Cluster failover remains **BLOCKED** locally until Docker/Kubernetes staging execution.
