# 5. Sovra — Product Decentralization Matrix (Task 4)

**Date:** 2026-12-20  
**Strict Status Labels:** `PASS` (demonstrated through reproducible tests) | `FAIL` (demonstrated technical failure) | `NOT VERIFIED` (insufficient evidence).  
**Rule:** Inspect actual **runtime** architecture — never credit unwired library files as decentralized products.

---

## 1. Social Product (`social.routes.ts`, `feed.routes.ts`, `packages/social/`)

| Dimension | Actual Runtime Architecture | Status | Missing Decentralization Primitive |
|---|---|---|---|
| **Independent User Identity** | SQLite/PG `users` table + WebAuthn RP ID `sovra.network` + central sessions (`auth.routes.ts`) | **FAIL** | Self-certifying client root key (`SLIP-0010`/`did:key`) signing all actions independently of server |
| **Social Graph** | Centralized `sovraDb` tables (`social.routes.ts:85-1417`); `packages/social/src/portable-graph.ts` unwired | **FAIL** | Signed follow/block/mute event records replicated across independent relays |
| **Feed Distribution** | Monolith JS scoring/cursor queries (`feed.routes.ts:27-194`); no federation | **FAIL** | Relay-agnostic event subscription + pluggable client/operator feed rankers |
| **Moderation** | Central `jury-moderation.routes.ts` + keyword/dummy-hash worker (`services/moderation-worker/src/index.ts`) | **FAIL** | User-selectable composable labeling/moderation providers (ATProto Ozone-style) + real ML/CSAM safety |
| **Data Portability** | `GET /api/user/export` returns JSON snapshot (Playwright **PASS** for export call only; no re-import, no media blobs, no signed event log) | **FAIL** (full portability) / **PASS** (JSON export endpoint) | Signed CAR/event-log archive + third-party import spec |

---

## 2. Video Product (`video.routes.ts`, `media.routes.ts`, `live.routes.ts`, `services/transcoder/`)

| Dimension | Actual Runtime Architecture | Status | Missing Decentralization Primitive |
|---|---|---|---|
| **Upload** | Chunked resumable upload to local `REELS_DIR` (`video.routes.ts:385-687`); `activeResumableUploads` in RAM | **FAIL** (decentralized) | Direct client upload to S3/R2/Helia/IPFS nodes w/ resumable TUS/multipart CIDv1 manifest |
| **Transcoding** | `services/transcoder/src/pipeline.ts` has **zero `ffmpeg`** — byte-slices / hashes metadata strings! | **FAIL** | Real FFmpeg worker pool (self-hostable / Livepeer-style open transcoder market) |
| **Storage** | Single-host `.sovra-storage-dev/` + `hls-secrets.json`; fake fallback `master.m3u8` (`video.routes.ts:747-761`) | **FAIL** | Multi-operator CIDv1 pinning + creator-owned encryption keys |
| **CDN / P2P Delivery** | HTTP streaming from monolith; `webrtc-bitswap.ts` not proven on WAN | **NOT VERIFIED** (WAN P2P) / **FAIL** (live runtime) | Hybrid CDN + verified browser WebRTC/BitSwap chunk mesh w/ SHA-256 block verification |
| **Live Streaming** | `live.routes.ts:53-94, 706-836` returns dummy SDP on `127.0.0.1:9`! | **FAIL** | Real open-source SFU (LiveKit/mediasoup) + RTMP/SRT-to-HLS ingest operable by any host |
| **Content Ownership** | `copyrightFingerprintRegistry` in RAM (`studio.routes.ts:83`); central DB owns channel/video rows | **FAIL** | Creator-signed media manifests anchored via CIDv1 + timestamped L1 attestations |

---

## 3. Messaging Product (`chat.routes.ts`, `call.routes.ts`, `packages/messaging/`, `webrtc-config.ts`)

| Dimension | Actual Runtime Architecture | Status | Missing Decentralization Primitive |
|---|---|---|---|
| **E2EE** | Strict `ChaCha20-Poly1305` envelope check (`422` on plaintext) at `/api/chat/e2ee/send` (**PASS** envelope guard), **but** legacy plaintext allowed at `/api/chat/send:537` | **FAIL** (default DM privacy) | Disable legacy plaintext DMs; encrypt attachments client-side |
| **Double Ratchet** | `packages/messaging/src/chat-engine.ts:130-275`: X25519 initial DH + symmetric hash-chain only | **FAIL** | Per-turn ephemeral X25519 DH ratchet (or audited `libsignal`/OpenMLS) |
| **Post-Compromise Security (PCS)** | Zero DH ratchet step -> stolen chain key decrypts all future messages forever | **FAIL** | True DH ratchet + audited MLS epoch key updates |
| **Independent Message Delivery** | All chat routes/mailbox/push go through central monolith API (`chat.routes.ts:1506-1553`) | **FAIL** | Multi-relay federated store-and-forward mailboxes (Waku/Matrix/Nostr NIP-17 style) |
| **Decentralized Discovery** | Contact lookup via central SQLite/PG; `bootstrap-seeds.ts` lists `sovra.network` | **FAIL** | Key Transparency + DHT/signed peer record discovery (`qr-discovery.ts` exists for local pairing) |

---

## 4. Creator Economy (`economy.routes.ts`, `wallet.routes.ts`, `marketplace.routes.ts`, `studio.routes.ts`)

| Dimension | Actual Runtime Architecture | Status | Missing Decentralization Primitive |
|---|---|---|---|
| **On-Chain Settlement** | Runs in TS SQLite/PG; `l1-relayer.ts` incompatible w/ `sovrad`; fake `txHash` (`studio.routes.ts:278`, `economy.routes.ts:658`) | **FAIL** | All SOV tips, splits, escrow, staking & rewards settled strictly on L1 |
| **Creator Ownership** | Channel/monetization state owned by central `sovraDb` rows | **FAIL** | Creator-key-signed channel/tier/subscription records anchored on-chain |
| **Revenue Distribution** | 95/5 split computed in off-chain TS DB; no real ad clearinghouse | **FAIL** | L1 smart-contract / native split module with deterministic integer math |
| **Payment Verification** | Synthetic Lightning credit (leaks preimage outside prod, `L1880`); mock IBC; sandbox fiat/KYC (`wallet.routes.ts:2289,2927`) | **FAIL** | Real HTLC/BOLT-11 / on-chain receipt verification + regulated external PSP gateways |
| **Fraud Prevention** | Client-supplied `porFailed`/`rewardSov`/`bytesRelayed`; in-memory throttle; keyword moderation | **FAIL** | Cryptographic PoR/bandwidth proofs, persistent rate limiting, ML abuse detection |

---

## 5. Storage Product (`storage.routes.ts`, `nodes/storage-node/`, `packages/storage/`)

| Dimension | Actual Runtime Architecture | Status | Missing Decentralization Primitive |
|---|---|---|---|
| **Independent Storage Providers** | `storage.routes.ts` talks to 1 local `storageDaemon`; `nodes/storage-node/` has unit tests (`NOT VERIFIED` multi-org WAN) | **NOT VERIFIED** (WAN) / **FAIL** (runtime) | Multi-org pinning registry + DHT provider records + incentivized replication |
| **Content Addressing** | Truncated `'bafy' + sha256.slice(0,32)` (128-bit prefix, not full multiformats CIDv1) | **FAIL** | Standard full **CIDv1** (256-bit SHA-256 / BLAKE3 multihash) verified on read |
| **Replication** | Single host disk; `verifyReplicas()` checks local store | **FAIL** | Cross-operator `R >= 3` replication policy with automatic repair on peer loss |
| **Retrieval Verification** | Client video players do not verify block SHA-256 digests | **FAIL** | Client-side Merkle block verification on every fetched chunk |
| **Proof of Retrievability (PoR)** | TS `/seeder/claim-epoch` trusts client `porFailed`; Go `ClaimSeederEpochReward` has zero `TxType` | **FAIL** | Deterministic on-chain VRF challenge + Merkle inclusion proof before minting `SeederCap` |
