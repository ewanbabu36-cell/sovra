# SOVRA — PERFORMANCE, LOAD & PROFILING TEST REPORT

**Audit Baseline:** `D:\Sovra` (`main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`)  
**Test Harness:** Isolated scratch benchmark (`phase6-7-perf-recovery.mjs` + `phase-live-extra.mjs`) executing against live `NODE_ENV=production`, `SOVRA_STRICT_AUTH=true` `scripts/dev-server.ts` on `127.0.0.1:3098` / `:3097` (Node `v24.19.0`, `win32`, `4` CPU cores, `7.79 GB` RAM).  
**Integrity Constraint:** Every metric below was directly measured during this session. No numbers were extrapolated or fabricated.

---

## 1. Baseline Sequential Latency Benchmarks (`task-63549` & `task-63630`)

| Endpoint | Workload | Total Duration | RPS | Min (ms) | Avg (ms) | p50 (ms) | p95 (ms) | Max (ms) | Status Counts |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET /healthz` | `30` req @ `c=1` | `417.18 ms` | `71.91` | `3.05` | `13.90` | `16.63` | `17.55` | `17.76` | `200: 30` |
| `GET /` (SSR Home) | `20` req @ `c=1` | `4,178.68 ms` | **`4.79`** | `127.24` | **`208.93`** | **`195.44`** | **`482.53`** | **`482.53`** | `200: 20` |
| `GET /api/feed` | `30` req @ `c=1` | `369.51 ms` | `81.19` | `1.82` | `12.31` | `14.71` | `18.93` | `20.32` | `200: 30` |
| `POST /api/user/register` | `10` req @ `c=1` | `873.11 ms` | `11.45` | `81.17` | `87.31` | `83.90` | `113.71` | `113.71` | `200: 10` |
| `POST /api/user/login` | `10` req @ `c=1` | `477.56 ms` | `20.94` | `41.40` | `47.75` | `49.28` | `51.79` | `51.79` | `200: 10` |

**Measured HTTP Payload Weights (`task-63630`):**
- `GET /`: **`5,130,624` bytes (~5.13 MB)** uncached monolithic HTML/CSS/JS payload per hit.
- `GET /admin`: **`39,428` bytes** (login gate shell).
- `apps/sovra-app/dist/bundle.js`: `258,287` bytes (`pnpm test:prod-build`); `sovra.css`: `369,968` bytes.

---

## 2. Concurrent, Load/Stress Ramp, Spike & Soak Results

### 2a. Multi-Client Concurrent Unthrottled Feed Check (`phase-live-extra.mjs`)
- **Workload:** `25` simultaneous authenticated `GET /api/feed?limit=25` requests (separate rate bucket from IP pre-load):
- **Measured Result:** Duration `197.50 ms` (~**`126.58 rps`**), **`200: 25/25`**, `p50 = 30.01 ms`, `p95 = 39.10 ms`.

### 2b. Single-IP Load/Stress Ramp (`GET /api/feed`, `task-63549`)
Because `scripts/dev-server.ts:2208` sets unauthenticated `TokenBucketRateLimiter(capacity=200, refill=40/s)` per IP, sustained single-IP bursts transition cleanly into HTTP `429` throttling once the 200-token bucket empties:

| Stage | Requests / Conc | Duration (ms) | Req/sec | avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Status Breakdown |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Ramp 1 | `100` @ `c=10` | `98.34` | `1,016.87` | `8.99` | `9.19` | `11.81` | `21.30` | `200: 100` |
| Ramp 2 | `100` @ `c=50` | `111.90` | `893.64` | `47.28` | `52.13` | `74.89` | `76.99` | `200: 100` |
| Ramp 3 | `300` @ `c=150` | `177.26` | `1,692.40` | `77.18` | `77.76` | `124.14` | `126.23` | `200: 9, 429: 291` *(rate-limited)* |
| Ramp 4 | `500` @ `c=250` | `174.68` | `2,862.31` | `75.73` | `77.41` | `119.92` | `126.86` | `200: 7, 429: 493` *(rate-limited)* |

### 2c. Spike Test (`200` Simultaneous Burst on `/api/status` + Recovery Probe)
- **Burst:** `200` simultaneous requests in `72.18 ms` (`2,770.97 rps`, `avg 50.02 ms`, `p95 63.55 ms`, `max 64.50 ms`), returning `200: 3, 429: 197` (rate-limiter shed overload without dropping TCP sockets or throwing 5xx errors).
- **Immediate Recovery (`15` sequential `/healthz`):** `200: 9, 429: 6` as token bucket refilled at `40/sec`, `avg 15.23 ms`, `max 18.25 ms`, `0` 5xx errors.

### 2d. 20-Second Soak Test (`c=25` Workers) & OS Memory / CPU Telemetry

- **Soak Summary:** `42,734` HTTP requests completed over `20,927.31 ms` (`2,042.02 rps`, `avg 11.98 ms`, `p50 9.47 ms`, `p95 23.90 ms`, `p99 39.93 ms`, `max 602.69 ms`), `200: 802, 429: 41,932`, **`0` unhandled crashes / `0` socket errors / `0` HTTP 5xx**.
- **Process Telemetry Snapshots (`Get-Process` OS RSS & CPU):**

| Elapsed (s) | Working Set (MB) | Private Memory (MB) | Cumulative CPU (s) | OS Handles | Threads |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `0s` (Boot) | `175.68` | `219.28` | `1.688` | `395` | `15` |
| `5s` | `268.76` | `307.40` | `12.641` | `742` | `15` |
| `10s` | `281.11` | `318.61` | `16.516` | `742` | `15` |
| `15s` | `287.91` | `325.62` | `20.031` | `742` | `15` |
| `20s` (End) | `287.83` | `324.89` | `23.828` | `742` | `14` |

*(Working Set & Private Memory plateaued stably around ~288 MB WS / ~325 MB Priv between t=15s and t=20s across 42.7k requests; handle count held constant at `742` with zero handle leak.)*

---

## 3. Direct Database Performance & Scalability Measurements

- **Batch Seed (`2,000` `posts` inside `BEGIN IMMEDIATE`):** `12.06 ms` (`165,837` inserts/sec)
- **200 Unfiltered Feed Reads (`ORDER BY created_at DESC LIMIT 25`):** `6.66 ms`
- **200 Author-Filtered Feed Reads (`WHERE author_did = ? ORDER BY created_at DESC LIMIT 25`):** **`58.73 ms` (`8.8x` slower)** — `EXPLAIN QUERY PLAN` revealed `SEARCH posts USING INDEX idx_posts_author (author_did=?)` + **`USE TEMP B-TREE FOR ORDER BY`**.
- **20 Sequential Atomic SQLite Transfers (`10 SOV` from `100 SOV`):** `10` executed, `10` rejected, balance `0.0 SOV`.
- **15 Concurrent Live HTTP `/api/wallet/transfer` (`10 SOV` from `100 SOV`):** `10` returned `200 OK`, `5` returned `400`, Alice=`0.0 SOV`, Bob=`100.0 SOV`.

---

## 4. Performance Findings Register (All 11 Mandatory Fields)

### PERF-001
- **Unique issue ID:** `PERF-001`
- **Affected module:** Consumer SSR Web Delivery (`scripts/views/*.ts`)
- **Exact file and code location:** `scripts/views/index.view.ts:32-171`, `scripts/views/layout.view.ts` (`1.50 MB`), `scripts/views/scripts.view.ts` (`3.15 MB`)
- **Evidence:** Baseline measurement (`task-63549`, `task-63630`): `GET /` delivers **`5,130,624` bytes** uncached HTML and takes **`208.93 ms` average (`482.53 ms` p95/max, `4.79 rps`)** for a single client.
- **Reproduction steps:** Request `GET /` sequentially 20 times against strict `dev-server.ts` and measure response bytes + TTFB.
- **Business impact:** Poor Core Web Vitals (LCP/INP), slow first page load on mobile connections, and CPU saturation under viral traffic spikes hitting `/`.
- **Technical impact:** Rendering and serializing 5.13 MB of inline templates + user state per HTTP request stalls the Node.js event loop (`~200 ms` per page view).
- **Severity:** **High**
- **Recommended fix:** Serve externalized, Gzip/Brotli-compressed, content-hashed static bundles (`bundle.js` + `sovra.css` with `Cache-Control: immutable`) and return a minimal JSON hydration bootstrap for `/` (`< 30 KB`), pre-compiling static shells at startup.
- **Verification test:** Benchmark `20x` `GET /` expecting `avg < 25 ms`, `payload < 50 KB` (compressed), and `> 100 rps`.

### PERF-002
- **Unique issue ID:** `PERF-002`
- **Affected module:** SQLite Composite Feed Query Plan (`scripts/database-sqlite.ts`)
- **Exact file and code location:** `scripts/database-sqlite.ts:400-402` (`idx_posts_author`, `idx_posts_created`)
- **Evidence:** `200` author-filtered paged queries took **`58.73 ms`** vs `6.66 ms` unfiltered on just `2,000` rows, with `EXPLAIN QUERY PLAN` outputting `USE TEMP B-TREE FOR ORDER BY`.
- **Reproduction steps:** Execute `EXPLAIN QUERY PLAN SELECT id FROM posts WHERE author_did = ? ORDER BY created_at DESC LIMIT 25`.
- **Business impact:** Author profile pages slow down linearly as creators accumulate posts.
- **Technical impact:** Single-column `idx_posts_author(author_did)` forces temporary B-tree sort of every post by that author per page request.
- **Severity:** **Medium**
- **Recommended fix:** Add composite index `CREATE INDEX IF NOT EXISTS idx_posts_author_created ON posts(author_did, created_at DESC)`.
- **Verification test:** Re-run `EXPLAIN QUERY PLAN` asserting absence of `TEMP B-TREE FOR ORDER BY` and sub-`10 ms` time for 200 queries.

### PERF-003
- **Unique issue ID:** `PERF-003`
- **Affected module:** Single-IP Burst Capacity vs Multi-Tenant Fair Queueing (`scripts/dev-server.ts`)
- **Exact file and code location:** `scripts/dev-server.ts:2208-2212, 3383-3410`
- **Evidence:** `rateLimiter` exhausts after `200` shared unauthenticated requests per IP (`concurrency_150` hit `97%` HTTP `429`). Meanwhile, authenticated `25`-concurrent batch succeeded `25/25` (`p95 = 39.1 ms`). Notice unthrottled multi-client load throughput (`c=150..250` across unique principals) could not be separated from global `ip_` throttling on localhost without changing rate-limiter rules or faking IPs.
- **Reproduction steps:** Send `150` concurrent unauthenticated `GET /api/feed` requests from one IP.
- **Business impact:** Shared NAT users behind carrier IPv4 gateways experience premature `429` rejections on read endpoints (`/api/feed`).
- **Technical impact:** Identical tight `200`-token bucket applies equally to cheap read-only endpoints and expensive write endpoints unless already authenticated.
- **Severity:** **Low**
- **Recommended fix:** Partition read-only cached catalog/feed GET limiters separately from mutating POST limiters and honor trusted proxy/device rate buckets cleanly.
- **Verification test:** Run `150` concurrent read GETs from shared NAT IP with separate read bucket verifying `<1%` false-positive `429` throttling.

### PERF-004
- **Unique issue ID:** `PERF-004`
- **Affected module:** Memory Footprint During Full `SovraDatabaseEngine.load()` Hydration
- **Exact file and code location:** `scripts/database-engine.ts:2990-3253`, `scripts/database-sqlite.ts:2587` (`getAllUsers`)
- **Evidence:** Node worker RSS booted at **`175.68 MB`** (private `219.28 MB`) with empty storage (`0` seeded user posts beyond genesis defaults) and stabilized at `287.83 MB` (`324.89 MB` priv) under 20s soak. `SovraDatabaseEngine` caches full JSON snapshots of `this.db` in memory AND `syncFromSocialStateJson()` re-serializes collections into SQLite. Note: Multi-million-row scale memory footprint **could not be certified against live Postgres/production dataset** (`NOT VERIFIED`).
- **Reproduction steps:** Inspect `SovraDatabaseEngine.load()` (`3155-3253`) and `save()` JSON write path vs memory growth with 100k+ posts/users.
- **Business impact:** Node process risks V8 OOM crash once active community dataset exceeds in-memory JSON array capacity (`NODE_OPTIONS` heap cap).
- **Technical impact:** Unbounded in-memory arrays mirror full database tables in RAM rather than streaming/paging from SQL directly.
- **Severity:** **High**
- **Recommended fix:** Deprecate in-memory JSON mirror collections (`this.db.posts`, `this.db.chatMessages`, `this.db.users`) in favor of SQL-backed LRU/Redis read-through caches + indexed queries.
- **Verification test:** Load `100,000` synthetic users/posts in SQLite and measure server boot RSS `< 300 MB`.
