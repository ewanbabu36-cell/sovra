# Sovra Phase 10.9 — Empirical Performance & Load Certification Report

**Measurement Date:** 2026-12-17  
**Host Profile:** Single Windows x64 Host (`4` CPU cores, `8.4 GB` RAM) + WSL2 `Ubuntu-24.04` (`PostgreSQL 16.16 TLS`, `Redis 7.0.15 TLS`)  
**Raw Measured Dataset:** [PHASE10_LOAD_TEST_RESULTS.json](file:///d:/Sovra/docs/PHASE10_LOAD_TEST_RESULTS.json)  

> [!IMPORTANT]
> All benchmarks below represent **measured single-host local + WSL2 loopback** baselines. Multi-node cloud autoscaling, internet-WAN L1 propagation, multi-hour soak (`> 1 hr`), and multi-AZ database saturation remain **NOT VERIFIED / BLOCKED** without a cloud staging cluster.

---

## 1. Measured Workload Summary (`7/7` Local Benchmarks PASS, `0%` Errors)

| Benchmark ID | Workload | Ops / Waves | Concurrency | Error Rate | Throughput | p50 | p95 | p99 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `LOAD-01` | Read Spike (`/wallet/balance`, `/trading/orderbook`) | `300` (`6x50`) | `50` | `0.00%` | `925.3 ops/s` | `27.96 ms` | `59.5 ms` | `68.09 ms` |
| `LOAD-02` | Registration w/ `scrypt(N=16384,r=8,p=1)` | `100` (`4x25`) | `25` | `0.00%` | `36.4 reg/s` | `608.59 ms` | `757.41 ms` | `782.8 ms` |
| `LOAD-03` | Atomic Wallet Transfers (SQLite WAL `BEGIN IMMEDIATE`) | `100` (`2x50`) | `50` | `0.00%` | `327.8 tx/s` | `106.68 ms` | `145.42 ms` | `149.51 ms` |
| `LOAD-04` | Spot CLOB Orderbook Matching (`40 sell + 40 buy`) | `80` (`2x40`) | `40` | `0.00%` | `206.2 ops/s` | `186.63 ms` | `247.87 ms` | `251.97 ms` |
| `LOAD-05` | PostgreSQL 16 TLS Pool Queries (`max=20`) | `200` (`4x50`) | `50` | `0.00%` | `985.7 q/s` | `9.43 ms` | `163.27 ms` | `166.01 ms` |
| `LOAD-06` | Redis 7 TLS Pipelined `SET` + `GET` | `400` (`800` cmds) | `100` | `0.00%` | `8058 cycles/s` | `3.58 ms` | `34.94 ms` | `35.75 ms` |
| `LOAD-07` | 4-Node `sovrad.exe` Sequential Signed CLI TXs | `15` | `1` | `0.00%` | `9.3 tx/s` | `104.02 ms` | `135.31 ms` | `135.31 ms` |

- Observed process RSS baseline (`apiSampleRssMb`): `80.6 MB`.

---

## 2. Bottlenecks Identified & Verified Trade-offs

1. **CPU-Bound `scrypt(N=16384)` Ceiling:** Because `registerUserAsync` intentionally enforces `scrypt(N=16384, r=8, p=1)` (`~16 MB` memory-hard cost per derivation on 4 libuv threads), single-node registration scales at `36.4 reg/s` on 4 cores (`p95 = 757.41 ms` @ `c=25`) after batching SQLite writes into a single transaction. Horizontal API replicas behind stateless PostgreSQL + Redis are required for higher signup surges.
2. **Batching & Snapshot Improvements:** Phase 10.6–10.7 optimizations (`Promise.all` parallel KDF when both PIN and mnemonic run, burst snapshot deferral during active scrypt waves, and `idx_users_lower_handle`) kept `0%` SQLite lock failures across `LOAD-03` (`50`-way transfer concurrency).
3. **Unverified Cloud Scalability:** Distributed multi-region Kubernetes CPU/memory exhaustion, long-duration memory leak soak tests (`>= 4h`), and internet-latency BFT consensus under packet loss (`tc netem`) remain unverified locally.
