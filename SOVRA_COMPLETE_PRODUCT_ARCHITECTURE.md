# 1. Sovra — Complete Product Architecture (Forensic Reality vs. Vision)

**Audit Date:** 2026-12-20  
**Repository:** `D:\Sovra` | **Branch:** `phase8/security-certification` | **HEAD:** `1a51a38718df7a3bde669dad6ad33da95ae5124e`  
**Audit Mode:** Strictly read-only (zero production code modified; pre-existing `RISK001_*` artifacts preserved).

---

## 1. Executive Reality Check

Sovra today is a **feature-rich, centralized monolith web/PWA/mobile prototype** accompanied by **standalone TypeScript protocol libraries** and a **prototype Go L1 binary (`sovrad`)** — **NOT** an integrated, independently operable decentralized ecosystem.

- **What actually runs end-to-end today:** A single Node.js HTTP server (`scripts/dev-server.ts`, `10,826` lines) serving SSR HTML + client bundle (`265,323` B) + `39` route modules (`scripts/routes/*.ts`), backed by `scripts/database-engine.ts` (`21,800` lines, in-memory JSON + `29` sync `this.save(true)` calls) layered over `scripts/database-sqlite.ts` (`8,521` lines) and optional PostgreSQL 16 + Redis 7 via `scripts/storage/sovra-store.ts` (`2,450` lines).
- **What is disconnected / architectural split-brain:**
  1. **Two separate API servers:** `scripts/dev-server.ts` (monolith serving the actual app) vs. `services/api/src/` (partial microservice API, `13` src files).
  2. **Two separate P2P stacks:** Go `chain/p2p/` (TCP JSON + optional mTLS, port `26656`, no Noise_XX, no NAT) vs. TS `packages/p2p/` (`42` files, real `Noise_XX`, DHT/GossipSub, port `4001`, incompatible wire protocol).
  3. **Two separate monetary ledgers:** Go L1 PebbleDB integer `uSOV` (`chain/`) vs. TS SQLite/JSON/PG float `balance_sov` (`scripts/routes/wallet.routes.ts`, `economy.routes.ts`).
  4. **Three disconnected governance/Security Council layers:** Go sunset-only boolean (`chain/node/economy.go:570`), TS `MultiPartyApprovalEngine` (zero prod callers, hardcoded 4 burned keys), TS `SovereignAdminSecurityEngine` (live HTTP, zero crypto verification).
  5. **Separate worker services (unwired stubs):** `services/transcoder/` (no `ffmpeg`), `services/search/` (in-memory inverted index), `services/moderation-worker/` (keyword list + 3 dummy hashes).

---

## 2. Actual Monorepo Inventory (Verified 2026-12-20)

| Layer | Path | Measured Size / Contents | Operational Role |
|---|---|---|---|
| **Go L1 Daemon** | `chain/` (`15` Go pkgs) | `sovrad/main.go` (`3,089` LOC), `node/app.go` (`1,378`), `node/economy.go` (`756`), `sovrad.exe` (`30.99 MB`) | Custom 1-step precommit loop, out-of-block tx execution, flat hash `AppHash`, stubbed Wazero |
| **Monolith Backend** | `scripts/dev-server.ts` + `scripts/routes/` | `10,826` LOC + `39` route files (`~1.5 MB` TS) | Primary runtime server handling auth, social, video, chat, calls, wallet, trading, admin |
| **State / DB Engine** | `scripts/database-engine.ts`, `database-sqlite.ts`, `storage/sovra-store.ts` | `21,800` + `8,521` + `2,450` LOC | Hybrid JSON + SQLite WAL + optional PG16/Redis7 (`4`-way split-brain legacy) |
| **Microservice API** | `services/api/src/` | `13` files (`controllers`, `middleware`, `monitoring`, `storage`) | Decoupled API target (partial parity with monolith) |
| **Worker Services** | `services/{transcoder,search,moderation-worker}/` | `3`, `3`, `2` src files | Transcoder: **no `ffmpeg`**; Search: **in-memory**; Moderation: **rule/keyword** |
| **Core TS Packages** | `packages/{ai,crypto,identity,messaging,moderation,p2p,protocol,shared,social,storage,ui}` | `163` src files total (`p2p`: `42`, `identity`: `34`, `protocol`: `25`, `crypto`: `18`, `storage`: `18`, `social`: `17`, `messaging`: `8`) | Strong crypto/protocol primitives, **many unwired to production runtime** |
| **Frontend Apps** | `apps/{sovra-app,sovra-mobile,sovra-admin,ios,twa}` | Web bundle `265,323` B; Mobile bundle `807,569` B; Android `compileSdk/targetSdk = 36` | SSR monolith views (`scripts/views/scripts.view.ts` still has `370` `localStorage` refs!) + RN/Android/iOS |
| **Deploy / IaC** | `docker/`, `deploy/`, `infra/` | Compose, NGINX, Caddy, Coturn, K8s template, Terraform placeholders | **Templates only** — zero live clusters, placeholder image digests, zero genesis mounts |
| **Tests** | `tests/` + packages/services/apps | `407` TS test files (`398/399` standalone Vitest in Phase 8) + `23` Go `*_test.go` + `1` Playwright E2E | High unit coverage; **13 excluded live-cluster infra suites unexecuted** |

---

## 3. Architecture Diagram (Actual Runtime Topology)

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        Web["Web / PWA (scripts.view.ts + bundle.js 265KB)\n370 localStorage refs"]
        Mob["Mobile (Android API 36 / iOS Swift)\nbundle.js 807KB (embeds 4 burned pubkeys!)"]
    end

    subgraph Central["Centralized Monolith (Single-Host Today)"]
        DevSrv["scripts/dev-server.ts (10,826 LOC)\n39 route modules"]
        DB["database-engine.ts (21,800 LOC JSON)\n+ database-sqlite.ts (8,521 LOC)\n+ sovra-store.ts (PG16/Redis7 optional)"]
        Disk[".sovra-storage-dev/ (Local Disk)\nREELS_DIR, hls-secrets.json, vapid-keys.json"]
        Stubs["In-Memory Maps:\n_socialRecoverySessions, _sovraWhipSessions,\nlightningInvoices, copyrightFingerprintRegistry"]
    end

    subgraph Workers["Disconnected / Stubbed Workers"]
        Trans["transcoder (NO ffmpeg — byte slice only)"]
        Search["search (in-memory inverted index)"]
        Mod["moderation-worker (keywords + 3 dummy hashes)"]
    end

    subgraph Chain["Go L1 Prototype (chain/sovrad)"]
        L1["sovrad (NOT CometBFT)\nEmpty blocks, out-of-block DeliverTx,\nflat sha256 AppHash, stubbed Wazero"]
        GenSplit["Split-Brain Genesis:\nchain/genesis.json (30T, 4 burned keys, max_gas=-1)\nsovra-mainnet-node/genesis.json (100T FAILS InitChain!)"]
    end

    subgraph Ext["External / Third-Party"]
        STUN["Google/Cloudflare STUN, optional Metered TURN"]
        KYC["KYC Adapters (sandbox_auto_verifier default)"]
        Fiat["Fiat Webhooks (off-chain DB credit)"]
    end

    Web --> DevSrv
    Mob --> DevSrv
    DevSrv --> DB
    DevSrv --> Disk
    DevSrv --> Stubs
    DevSrv -. "Incompatible HTTP/tx format!" .-> L1
    L1 --- GenSplit
    DevSrv -. "Unwired / mock" .-> Workers
    DevSrv --> STUN
    DevSrv --> KYC
    DevSrv --> Fiat
```

---

## 4. Operational Hygiene Defect Discovered
- **`215` leaked temporary directories** (`test_tmp_*`, `.test-drill-*`, `.sovra-test-*`) exist in `D:\Sovra\` root from prior test runs, inflating workspace scans and risking accidental state confusion.
