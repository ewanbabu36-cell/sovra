# Sovra Phase 10.9 — Capacity Planning & Scaling Architecture

**Baseline Reference:** [PHASE10_LOAD_TEST_RESULTS.json](file:///d:/Sovra/docs/PHASE10_LOAD_TEST_RESULTS.json)

---

## 1. Per-Pod Throughput Model (Verified on 4-Core Local Fixture)

| Tier | Measured Local Floor (`4` vCPU, Single Instance) | Bottleneck Resource | Staging Recommendation (Unverified Multi-Node Target) |
| :--- | :--- | :--- | :--- |
| API Read / Orderbook Query | `925.3 ops/s` (`p95 = 59.5 ms`) | Event-loop HTTP JSON serialization | Start `>= 2` stateless API replicas (`2 vCPU / 2 GB` each), HPA on CPU `65%` |
| Auth Signup (`scrypt N=16384`) | `36.4 reg/s` (`p95 = 757.41 ms` @ `c=25`) | `libuv` threadpool (`4` cores x `16 MB` scrypt) | Set `UV_THREADPOOL_SIZE = <vCPU count>` per pod; enforce `/register` IP rate limits |
| Financial Transfers & CLOB | `206.2–327.8 ops/s` (`p95 = 145.42–247.87 ms`) | `SERIALIZABLE` / `BEGIN IMMEDIATE` serialization | Horizontalize by moving hot ledger onto Postgres 16 (`max_connections` via PgBouncer) |
| PostgreSQL 16 TLS | `985.7 q/s` (`p95 = 163.27 ms` over loopback TLS) | TLS handshake / connection pool `max=20` | Primary + synchronous standby + read replica; enable PgBouncer transaction pooling |
| Redis 7 TLS (`AOF`) | `8058 cycles/s` (`16,116 cmds/s`) | Network RTT / single-threaded command loop | Dedicated TLS Redis Sentinel / Cluster with `maxmemory-policy noeviction` for sessions/locks |
| Sovra L1 (`sovrad`) | `9.3 tx/s` via sequential CLI spawn (`p95 = 135.31 ms`) | CLI subprocess fork overhead & single proposer hub (`P10-DEF-019`) | Direct persistent HTTP/JSON-RPC batching + resolve `P10-DEF-010`/`P10-DEF-019` before sizing mainnet |

---

## 2. Explicit Scope Disclaimer

All staging/production pod counts above are architectural projections derived from single-host empirical measurements (`4` CPU cores, `80.6 MB` Node RSS sample) — **NOT** measured multi-node cluster capacity. Staging load testing with Locust/k6 against the deployed Kubernetes cluster (`BLOCKED` locally) is mandatory before assigning public traffic SLAs.
