# 11. Sovra — Performance & Scalability Audit (Part K)

**Readiness Rating:** **`2.0 / 5`** (Strong single-host SQLite/PG16/Redis7 loopback micro-benchmarks — **yet ZERO cloud/WAN/multi-hour soak/media-transcode/live-streaming evidence, critical monolith sync I/O bottlenecks, and an older inaccurate `Grade A (94.8%)` report that must be disregarded**).

---

## 1. Actually Measured Baselines vs. Unverified / Stale Claims

### 1.1 Measured Single-Host Results (2026-12-17 & 2026-12-20)

| Benchmark | Source & Hardware | Concurrency / Ops | Errors | Throughput | p50 | p95 | p99 | Status |
|---|---|---|---|---|---|---|---|---|
| `LOAD-01` Read Spike (`/wallet/balance`, `/trading/orderbook`) | `docs/PHASE10_LOAD_TEST_RESULTS.json` (`4C / 8.4 GB` Windows + WSL2) | `c=50` / `300` ops | `0.00%` | `925.3 ops/s` | `27.96 ms` | `59.5 ms` | `68.09 ms` | **PASS (Single Host)** |
| `LOAD-02` Registration (`scrypt N=16384`) | Same (`4C / 8.4 GB`) | `c=25` / `100` ops | `0.00%` | `36.4 reg/s` | `608.59 ms` | `757.41 ms` | `782.8 ms` | **PASS (CPU-bound)** |
| `P8-REG-BURST` Registration (`scrypt N=16384`) | `PHASE8_FULL_REGRESSION_REPORT.md:41` (`i3-1115G4 2C/4T, 7.79 GB`) | `c=100` parallel | `0.00%` | — | — | **`3,454.15 ms`** | — | **FAIL vs `2500 ms` budget** |
| `LOAD-03` Atomic Wallet Transfers (SQLite WAL) | `docs/PHASE10_LOAD_TEST_RESULTS.json` | `c=50` / `100` ops | `0.00%` | `327.8 tx/s` | `106.68 ms` | `145.42 ms` | `149.51 ms` | **PASS (Single Host)** |
| `LOAD-04` Spot CLOB Matching (`40S+40B`) | Same | `c=40` / `80` ops | `0.00%` | `206.2 ops/s` | `186.63 ms` | `247.87 ms` | `251.97 ms` | **PASS (Single Host)** |
| `LOAD-05` PG16 TLS Pool (`max=20`) | Same (WSL2 loopback) | `c=50` / `200` ops | `0.00%` | `985.7 q/s` | `9.43 ms` | `163.27 ms` | `166.01 ms` | **PASS (Loopback)** |
| `LOAD-06` Redis 7 TLS Pipelined `SET+GET` | Same (WSL2 loopback) | `c=100` / `400` cycles | `0.00%` | `8,058 cyc/s` | `3.58 ms` | `34.94 ms` | `35.75 ms` | **PASS (Loopback)** |
| `LOAD-07` 4-Node `sovrad.exe` Sequential TXs | Same (local loopback, **out-of-block!**) | `c=1` / `15` ops | `0.00%` | **`9.3 tx/s`** | `104.02 ms` | `135.31 ms` | `135.31 ms` | **NOT valid BFT TPS** (executes before consensus!) |
| API Sample RSS | Same | Idle/Test | — | — | `80.6 MB` | — | — | Measured |

> [!WARNING]
> **Stale / Contradicted Report Flag:** `SOVRA_PERFORMANCE_AND_SCALABILITY_REPORT.md` (Nov 24, 2026) claims `16 vCPU / 32 GB RAM`, `Grade: A (94.8%)`, and live 4-tier HLS transcoding for `>8` viewers. Today's code proves `services/transcoder/src/pipeline.ts` has **zero `ffmpeg`**, `live.routes.ts` returns a hardcoded dummy SDP on `127.0.0.1:9`, and this host is `2C/4T, 7.79 GB`. **Do not cite that Nov 24 grade in external or investor materials.**

---

## 2. Unmeasured / NOT VERIFIED Workloads
- Multi-region internet-WAN BFT consensus throughput & packet-loss recovery (`tc netem`).
- Video upload concurrency (`100MB–4GB` concurrent multipart uploads).
- Real FFmpeg GPU/CPU video transcoding queue capacity (`0` real transcoding exists today).
- Concurrent HLS/live video streaming (`100 / 1,000 / 10,000` viewers).
- Multi-hour soak tests (`>= 4–24h`) for memory/FD/WAL leaks.
- Full-cluster search throughput (`services/search` is in-memory only).
- Push notification fan-out (`10k+` subscribers).
- Storage growth & PebbleDB compaction under 1M+ accounts/blocks.

---

## 3. Concrete Architectural Bottlenecks (Verified in Source)

| Bottleneck | Exact Source | Impact at Scale | Remediation |
|---|---|---|---|
| **Monolith JSON Full-File Sync Writes** | `scripts/database-engine.ts` (`21,800` LOC, **`29` `this.save(true)` calls**) | Event-loop stalls linearly with DB size (`O(N)` serialization on hot paths like MLS group epoch `enterprise-protocol.routes.ts:1500`). | Move all mutations exclusively to PG16 indexed tables; retire `dynamic-social-state.json`. |
| **Synchronous Filesystem Calls on Hot Paths** | `scripts/dev-server.ts` + `scripts/routes/` (**`140` `*Sync(` calls**) | Blocks Node.js event loop under concurrent uploads/requests. | Replace with async `fs.promises` / streams / object storage. |
| **SQLite Single-Writer Lock** | `scripts/database-sqlite.ts` (`8,521` LOC) | Prevents multi-replica horizontal scaling; locks under heavy mixed write spikes. | Production MUST enforce PG16 + Redis (fail fast on SQLite in prod unless explicit single-node flag). |
| **In-Memory Volatile Structures** | `services/search/src/index.ts`, `activeResumableUploads`, `_socialRecoverySessions`, `_sovraWhipSessions`, `defaultIpRegistrationThrottle`, `copyrightFingerprintRegistry` | Cannot share state across replicas; total data loss on pod restart/OOM. | Back with Redis, PG16/pgvector, or OpenSearch/Typesense. |
| **Scrypt Registration CPU Saturation** | `auth.routes.ts` (`N=16384`, `p95=3454ms` @ `c=100` on 2C) | Easy CPU DoS via registration floods without admission control. | Horizontal replicas (`>= 4 vCPU`) + rate limiting + PoW/CAPTCHA + queue cap (never weaken `scrypt`). |
| **Go L1 P2P & Empty-Block Architecture** | `chain/p2p/switch.go:460-495`, `main.go:1291` | Unbounded `PEXResponse` dial goroutines & uncapped `BlockRequest` range; no mempool or tx batching. | Replace with CometBFT / libp2p bounded peer pools + real mempool batching. |
| **No Real Media Plane / CDN** | `services/transcoder/src/pipeline.ts`, `live.routes.ts:53-94` | Single Node.js server streaming raw files cannot scale past a few dozen concurrent video streams. | Real FFmpeg worker fleet + S3/R2/CDN + LiveKit/mediasoup SFU. |
| **215 Leaked Temp Dirs in Root** | `D:\Sovra\` (`test_tmp_*`, `.test-drill-*`, `.sovra-test-*`) | Slows file walks, builds, backup scans, and risks stale artifact confusion. | Fix test teardown + clean root temp dirs (post-approval). |
