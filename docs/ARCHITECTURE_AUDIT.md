# SOVRA — SYSTEM ARCHITECTURE AUDIT

**Audit Baseline:** `D:\Sovra` (`main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`)  
**Scope:** Monorepo topology, runtime servers, UI delivery layers, storage architecture, blockchain/P2P subsystems, and build pipeline.

---

## 1. Discovered System Architecture Overview

| Layer | Active Production/Runtime Implementation | Secondary / Parallel / Divergent Implementation |
| :--- | :--- | :--- |
| **HTTP Server / Entrypoint** | `scripts/dev-server.ts` (`10,763` lines monolithic HTTP/HTTPS/SSE server + `scripts/routes/*.ts` covering `782` route checks) | `services/api/src/server.ts` (`749` lines) + `routes/index.ts` (`17` OpenAPI routes, in-memory Maps/Arrays only) |
| **Web Frontend (Consumer)** | Server-rendered HTML shell `scripts/views/index.view.ts` embedding inline `layout.view.ts` (`1.50 MB`) + `scripts.view.ts` (`3.15 MB`) + `/assets/sovra.bundle.js` (`258 KB`) | `apps/sovra-app/src/` ES module UI components + styles (partially compiled into `bundle.js` / `sovra.css`, largely detached from active SSR handlers) |
| **Admin Console** | Monolithic server-rendered `scripts/admin-console.ts` (`7,705` lines) + `scripts/routes/admin-console.routes.ts` | `apps/sovra-admin/src/rbac.ts` (`924 B` tiny TS library stub, `dist` placeholder) |
| **Mobile App** | React/Capacitor hybrid `apps/sovra-mobile/src/` (screens, local SQLite cache, BLE/Wi-Fi bridges, multi-relay failovers) | Standalone browser-rendered UI features duplicated across `scripts/views/scripts.view.ts` |
| **Primary Persistence** | `scripts/database-engine.ts` (`21,406` lines) hydrating `dynamic-social-state.json` AND syncing into `scripts/database-sqlite.ts` (`63` tables, `node:sqlite`) | `scripts/storage/sovra-store.ts` (`POSTGRES_ENTERPRISE_DDL` with `14` tables), auxiliary SQLite DBs (`shared-security-store.ts`, `node-db.ts`, `feed.ts`, `graph.ts`) |
| **L1 Chain & Consensus** | Go CometBFT-style chain in `chain/` (`cmd/sovrad`, WASM, issuance, bank, pebble store) + `scripts/chain-supervisor.ts` JS fallback | N/A (`chain/sovrad.exe` binary present; unit tests in 10 of 15 Go packages) |

---

## 2. Architecture Findings (All 11 Mandatory Fields)

### ARCH-001
- **Unique issue ID:** `ARCH-001`
- **Affected module:** Persistence & Storage Architecture (`SovraDatabaseEngine` / `SovraStore` / `@sovra/api`)
- **Exact file and code location:** `scripts/database-engine.ts:3155-3253`, `scripts/storage/sovra-store.ts:67-205, 309-314`, `services/api/src/server.ts:147-166`, `services/api/src/controllers/{auth,wallet,social,chat}.controller.ts`
- **Evidence:**
  1. `SovraDatabaseEngine.load()` reads `dynamic-social-state.json` and executes `this.sqliteEngine?.syncFromSocialStateJson(this.db)` (`scripts/database-engine.ts:3248`), overwriting SQLite state with the JSON snapshot. Direct SQLite updates made outside JSON (`balance_sov = 100.0` in Phase 6 test `task-63549`) were overwritten back to `0` on server restart (`aliceBalanceAfter.balanceSov === 0`).
  2. `SovraStore.POSTGRES_ENTERPRISE_DDL` (`scripts/storage/sovra-store.ts:67-205`) defines only `14` tables vs `63` in SQLite; `shouldDisableJsonSnapshotDiskWrites()` (`309-314`) disables JSON disk writes in Postgres mode even though `49+` tables/collections (posts, DMs, trading, quadratic, DePIN, staking) have no Postgres persistence paths.
  3. `services/api/src/server.ts` instantiates `pgPool` (`158-165`) solely for `SELECT 1` readiness checks while controllers store all entities in process RAM (`Map`/`Array`).
- **Reproduction steps:**
  1. Update a user's `balance_sov = 100.0` directly in `sovra-social.sqlite` without editing `dynamic-social-state.json`.
  2. Start `scripts/dev-server.ts` against that storage directory and query `GET /api/wallet/balance?did=<userDid>`.
  3. Observe returned balance resets to `0`.
- **Business impact:** Multi-replica failover or crash recovery causes financial balance discrepancies, lost orders/stakes, and irreconcilable ledgers.
- **Technical impact:** Split-brain source-of-truth across RAM maps, JSON snapshots, SQLite WAL tables, and partial Postgres DDL prevents horizontal scaling.
- **Severity:** **Critical**
- **Recommended fix:** Designate PostgreSQL (or SQLite for single-node edge) as the single transactional source of truth per deployment mode, eliminate JSON overwrite-on-load (`syncFromSocialStateJson`), migrate all 63 entities and economy state into versioned DDL, and wire `@sovra/api` controllers to `SovraStore`.
- **Verification test:** Boot `scripts/dev-server.ts` with SQLite/Postgres containing mutated balances and verify reboot preserves exact persisted SQL values without JSON overwrite.

### ARCH-002
- **Unique issue ID:** `ARCH-002`
- **Affected module:** Web Frontend & SSR Rendering Pipeline
- **Exact file and code location:** `scripts/views/index.view.ts:150-170`, `scripts/views/layout.view.ts` (`1,504,472` bytes), `scripts/views/scripts.view.ts` (`3,149,454` bytes), `apps/sovra-app/src/`
- **Evidence:** Live `GET /` on `:3099` returned **`5,130,624` bytes** (`5.13 MB`) in a single uncached HTML response (`task-63630`), taking an average of **`208.93 ms`** (`p95 = 482.53 ms`, max `4.79 rps` sequentially) (`task-63549`). Meanwhile `scripts/build-client-bundle.ts` separately builds `apps/sovra-app/dist/bundle.js` (`258,287` bytes) which sits beside the `4.65 MB` monolith JS/HTML templates (`scripts.view.ts` + `layout.view.ts`).
- **Reproduction steps:** Start strict server and measure `curl -s http://127.0.0.1:3099/ | wc -c` and inspect `scripts/views/` file sizes (`Get-ChildItem d:\Sovra\scripts\views`).
- **Business impact:** High TTFB, slow mobile cellular loads, excessive origin egress bandwidth, and CPU event-loop starvation under SSR page hits.
- **Technical impact:** Monolithic template-string concatenation on every `/` hit blocks Node's single-threaded event loop and duplicates bundle maintenance.
- **Severity:** **High**
- **Recommended fix:** Move client code and views from inline string builders (`layout.view.ts` / `scripts.view.ts`) into static precompiled, cache-headered (`immutable`) bundles built via `esbuild`, serving a lean `<15 KB` SSR bootstrap shell.
- **Verification test:** Measure `GET /` response size `< 50 KB` HTML shell + static `Cache-Control` JS/CSS chunks, and verify sequential `/` throughput rises `> 50 rps`.

### ARCH-003
- **Unique issue ID:** `ARCH-003`
- **Affected module:** Admin Console & Workspace Boundary
- **Exact file and code location:** `scripts/admin-console.ts` (`7,705` lines), `apps/sovra-admin/src/rbac.ts` (`924 B`), `apps/sovra-admin/src/index.ts` (`27 B`), `scripts/dev-server.ts` (`10,763` lines)
- **Evidence:** Directory inventory (`step/63554`) confirmed `apps/sovra-admin/` is an almost empty `924`-byte RBAC stub (`2` test assertions), while production `/admin` routes render a monolithic `7,705`-line server template inside `scripts/admin-console.ts` coupled directly to `dev-server.ts` runtime globals and `sovraDb`.
- **Reproduction steps:** Inspect `Get-ChildItem d:\Sovra\apps\sovra-admin -Recurse` and compare with `scripts/routes/admin-console.routes.ts:28`.
- **Business impact:** Elevated blast radius: a consumer app process crash or event-loop stall simultaneously takes down the operator/admin governance plane.
- **Technical impact:** Coupling consumer and administrative control planes in one OS process (`dev-server.ts`) prevents independent scaling, network segmentation (VPN-only `/admin`), and modular deployment.
- **Severity:** **Medium**
- **Recommended fix:** Isolate `/admin` UI/API onto an internal-only admin listener/service boundary or properly consolidate `apps/sovra-admin` behind zero-trust service auth.
- **Verification test:** Deploy consumer HTTP listener without exposing `/admin` routes on public ingress ports; confirm public ingress returns `404` for `/admin`.

### ARCH-004
- **Unique issue ID:** `ARCH-004`
- **Affected module:** Cryptographic Browser Build (`@sovra/crypto` PQC Shim)
- **Exact file and code location:** `packages/crypto/dist/pqc.js:272, 297, 298, 320, 321, 413, 427`, `scripts/esbuild-node-shim.ts`, `scripts/build-client-bundle.ts:32-34`
- **Evidence:** Executing `pnpm run test:prod-build` (`task-63602`) emitted `7` esbuild warnings: `Import "generateKeyPairSync" / "createPublicKey" / "encapsulate" / "decapsulate" / "sign" / "verify" will always be undefined because there is no matching export in "node-shim:node:crypto" [import-is-undefined]`.
- **Reproduction steps:** Run `corepack pnpm run test:prod-build` in `D:\Sovra` and inspect compiler stderr/stdout.
- **Business impact:** Any browser code path attempting to invoke PQC ML-KEM/ML-DSA helpers from the compiled `bundle.js` will fail at runtime with undefined function calls.
- **Technical impact:** Browser esbuild bundle relies on an incomplete `node:crypto` shim for Node 24 native PQC methods not shimmed in browser WebCrypto.
- **Severity:** **High**
- **Recommended fix:** Separate Node-only PQC modules from browser bundles via package `browser` export maps or pure-JS/WASM WebCrypto implementations, and fail builds on `[import-is-undefined]`.
- **Verification test:** Run `esbuild` bundle step with `--log-override:import-is-undefined=error` and verify zero bundle warnings.

### ARCH-005
- **Unique issue ID:** `ARCH-005`
- **Affected module:** Service Worker & Offline Cache Scope (`scripts/dev-server.ts`)
- **Exact file and code location:** `scripts/dev-server.ts:1690-1778`
- **Evidence:** Service worker registration/routing references `/assets/sovra.bundle.js`, `/api/feed`, `/api/chat/threads`, `/api/status`, while `/privacy`, `/terms`, and SSR fallback handlers cache or bypass offline routes inconsistently across dual Web + Mobile builds (`chain/cmd/sovrad/static` synced only by manual script invocation).
- **Reproduction steps:** Compare `scripts/build-client-bundle.ts:80-91` asset sync targets with `scripts/dev-server.ts:1690-1778`.
- **Business impact:** Stale embedded static assets in `chain/sovrad` when Go binary is rebuilt independently of JS client bundles.
- **Technical impact:** Drift between SSR inline scripts (`scripts.view.ts`), `/assets/sovra.bundle.js`, and Go embedded assets.
- **Severity:** **Medium**
- **Recommended fix:** Make CI build client assets deterministically prior to Go embedding and remove duplicated inline logic once extracted.
- **Verification test:** Verify hash equality across `apps/sovra-app/dist/sovra.bundle.js` and `chain/cmd/sovrad/static/sovra.bundle.js` in CI.

### ARCH-006
- **Unique issue ID:** `ARCH-006`
- **Affected module:** Auxiliary Local Database Modules
- **Exact file and code location:** `nodes/storage-node/src/` (`node-db.ts`), `packages/social/src/feed.ts`, `packages/social/src/graph.ts`, `services/api/src/storage/shared-security-store.ts`
- **Evidence:** Sovra maintains `4` separate secondary SQLite/security stores alongside `sovra-social.sqlite`, without unified lifecycle hooks, unified backup/restore inclusion in `SovraBackupManager`, or consistent `busy_timeout`/`foreign_keys` configuration (`feed.ts`, `graph.ts`, `node-db.ts` omit `busy_timeout`).
- **Reproduction steps:** Inspect `scripts/sovra-backup-restore.ts:120-217` and compare files backed up (`sovra-social.sqlite`, `dynamic-social-state.json`, `node-identity.json`) against SQLite files initialized across packages.
- **Business impact:** Restored nodes lose social graph/feed indices and security/rate-limit/nonce replay history.
- **Technical impact:** Uncoordinated SQLite connection managers without shared WAL/busy_timeout settings cause silent `SQLITE_BUSY` failures under load.
- **Severity:** **High**
- **Recommended fix:** Consolidate auxiliary SQLite DB settings into a shared factory enforcing `busy_timeout`, `foreign_keys = ON`, and `WAL`, and include all stateful stores in backup manifests.
- **Verification test:** Verify `SovraBackupManager` backs up and restores every stateful SQLite store in storage dir.
