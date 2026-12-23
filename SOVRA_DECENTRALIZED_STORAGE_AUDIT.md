# 7. Sovra — Decentralized Storage & Media Delivery Audit (Part G)

**Readiness Rating:** **`1.0 / 5`** (Content-addressed TS library primitives exist in `packages/storage/`, **but actual runtime media lives on one centralized local disk directory `.sovra-storage-dev/` with zero live multi-operator pinning, zero cryptographic PoR, and zero company-independent availability**).

---

## 1. Where Media Is Actually Stored Today

| Media Type | Actual Runtime Location | Content-Addressed? | Survives Company Server Shutdown? | Requires Company API? |
|---|---|---|---|---|
| **Photos / Post Images** | Local host disk (`SOVRA_STORAGE_DIR`, default `.sovra-storage-dev/`, `scripts/dev-server.ts:202`) | Partial (`cid` string / SHA-256 generated on upload) | **NO** | **YES** (`http(s)://<host>/api/...`) |
| **Videos / Reels** | Local disk `REELS_DIR` (`<cid>.mp4`/`.webm`, `scripts/routes/video.routes.ts:604-608`) | SHA-256 prefix `bafy<32hex>` (`L595-602`, **not full multiformats CIDv1 multihash verification on fetch**) | **NO** | **YES** (`/api/videos/hls/...`, `/api/reels/video/...`) |
| **HLS Segments & Keys** | Local disk `hls/` + server secret `hls-secrets.json` (`media.routes.ts:48-109`) | **NO** (path-based; keys derived from central HMAC secret!) | **NO** | **YES** (`/api/media/hls/key` + `.m3u8`/`.ts`) |
| **Avatars & Covers** | Local disk under `SOVRA_STORAGE_DIR` (`auth.routes.ts:1850-2057`) | **NO** | **NO** | **YES** (`/api/user/avatar/...`, `/api/user/cover/...`) |
| **Chat Attachments & Voice Notes** | Local disk (`chat.routes.ts:1226-1294`) | **NO** | **NO** | **YES** (`/api/chat/attachment/...`) |
| **Optional Backup Target** | `docker/litestream.yml` -> S3/R2 env (`sovra-production-backups`, SQLite DB **only**, not raw videos) | **NO** | **NO** (still company AWS/R2 account) | **YES** |

---

## 2. Independent Storage Audit Questions

1. **Is blockchain state separated from large media?**  
   **YES (by design).** Go `chain/` PebbleDB stores only small ledger/metadata structs (handles, storage rent logs, seeder bonds), never raw MP4/photo blobs.
2. **Are `packages/storage/` (`bitswap.ts`, `unixfs.ts`, `webrtc-bitswap.ts`, `sharded-storage.ts`, `replication-policy.ts`) live across independent peers?**  
   **NO (single-node / local-only).** `scripts/routes/storage.routes.ts:64-169` calls a single local `storageDaemon` instance inside the monolith (`POST /api/storage/publish`, `verify`, `gc`, `pins`). Zero verified multi-org WAN BitSwap swarm exists; zero real external IPFS/Filecoin/Arweave upload/pinning connectors are wired in production (no Kubo/Helia remote pinning API, no Bundlr/Irys wallet).
3. **Can independent storage operators join, prove storage (PoR), and earn rewards?**  
   **NO — Simulated.**
   - Go L1 (`chain/node/economy.go:470-567`): `ClaimSeederEpochReward` and `SlashSeederCollateral` have **no `TxType` or RPC endpoint** — unreachable on-chain!
   - TS backend (`scripts/routes/economy.routes.ts:839`): `POST /api/economy/seeder/claim-epoch` trusts **client-supplied `porFailed` and `rewardSov`** without verifying any cryptographic Merkle/PoR challenge!
   - DePIN relay metering (`scripts/routes/depin.routes.ts:120-168`): `POST /api/depin/mesh/meter` credits micro-SOV from **self-reported `bytesRelayed`** (trivial Sybil/reward-drain exploit if enabled in prod!).
4. **Can content integrity be verified independently?**  
   **PARTIAL.** Videos compute `sha256` on upload into `'bafy' + hex.slice(0,32)` (truncated 128-bit prefix, **not** standard IPFS multicodec/CIDv1). Client players do **not** verify SHA-256 block hashes on playback. `services/transcoder/src/pipeline.ts` generates fake segment CIDs without real video segments.
5. **Can users export / migrate content?**  
   **PARTIAL.** `GET /api/user/export` returns JSON metadata (`auth.routes.ts:1585`), **not** raw media blobs or signed CAR/UnixFS archives.
6. **Is media availability economically sustainable?**  
   **NO.** Storage rent (`0.5 SOV/GB/mo` in `economy.go`) is burned in an off-chain TS DB (or unreachable L1 tx), with no escrow-backed renewal market, egress settlement, or incentive guaranteeing third-party seeders actually keep unpopular videos alive.

---

## 3. Recommended Decentralized Storage Architecture
1. Separate **hot CDN/S3-compatible object storage** (for reliable Web/Mobile beta UX) from **verifiable content-addressed CIDv1/BLAKE3+SHA256 manifests** published in an open signed event log.
2. Add **multi-backend pinning adapters**: local UnixFS/Helia + external Pinata/Storacha/Filecoin + Arweave/Irys permanent archive for creator metadata & manifests.
3. Replace client-reported PoR (`porFailed`, `bytesRelayed`) with **challenge-response Merkle inclusion proofs verified on L1** before releasing `SeederCap` emissions.
4. Distribute **per-media encrypted keys via viewer client E2EE/proxy-re-encryption**, NOT central `hls-secrets.json`.
