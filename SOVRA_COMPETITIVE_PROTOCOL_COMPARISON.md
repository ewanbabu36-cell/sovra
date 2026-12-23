# 8. Sovra — Competitive Protocol Comparison (Task 7)

**Date:** 2026-12-20  
**Benchmarks:** Bitcoin, Ethereum, IPFS, Nostr, ActivityPub, Matrix, PeerTube  
**Rule:** Distinguish what Sovra can **realistically achieve**, what it should **reuse directly**, and where **custom engineering adds unnecessary catastrophic risk**.

---

## 1. Architectural Comparison Matrix

| Protocol | Primary Strength | Sovra's Current Code Status | What Sovra Should Reuse (Do NOT Reinvent) | Custom Risk to Eliminate |
|---|---|---|---|---|
| **Bitcoin** | Unstoppable permissionless PoW, simple hard-cap issuance (`21M`), DNS-free peer discovery (IP/Tor/fixed seeds), reproducible builds | `FAIL` — bespoke Go loop, `100M` math unit-tested (`PASS`) but undermined by split-brain & genesis flaws | Fixed-seed + `.onion` + IP bootstrap model, strict supply-invariant auditing, reproducible binary builds | Custom peer-count quorum, empty blocks, out-of-block tx exec |
| **Ethereum** | Audited programmable VM (EVM), Merkle state proofs, `chainId` replay protection (EIP-155), gas metering, multi-client diversity | `FAIL` — flat `AppHash`, missing `chain_id`, stubbed Wazero, zero gas metering | **CometBFT + Cosmos SDK (`IAVL` Merkle proofs, EIP-155-style sign bytes, deterministic gas, `x/upgrade`, `wasmvm`)** | Bespoke BFT loop (`chain/consensus`), bespoke Wazero host imports (`chain/x/wasm/vm/vm.go`) |
| **IPFS** | Standard **CIDv1** multihash content addressing, UnixFS Merkle DAG, BitSwap, Kademlia DHT, verified blocks | `NOT VERIFIED` (WAN) / `FAIL` (runtime single-disk truncated `bafy<32hex>`) | **Standard CIDv1 (multiformats/SHA-256/BLAKE3)**, UnixFS, BitSwap, Helia/Kubo remote pinning API compatibility | Custom truncated `'bafy' + 32hex` IDs & unverified client playback |
| **Nostr** | Dead-simple client-key-signed JSON events (`NIP-01`), domain-free identity (`npub`), relay-agnostic portability, `NIP-17` gift-wrapped DMs | `FAIL` — `packages/protocol/src/sovra-evt.ts` exists but monolith ignores it | **Client-key-signed event envelopes + multi-relay client publishing** (users keep identity & graph even if every relay disappears!) | Server-assigned sessions/passwords as the sole identity root |
| **ActivityPub** | Federated server-to-server social graph, independent community instances, interoperable follows/moderation | `FAIL` — zero federation; `nodes/community-node/` isolated | Optional **federation bridge** adapter (not mandatory core) so independent communities interoperate with Mastodon/Pixelfed | Locking groups/pages/follows inside one central SQLite/PG |
| **Matrix** | Federated rooms, cross-signing, audited Olm/Megolm E2EE, store-and-forward independent homeservers | `FAIL` — missing DH ratchet step (no PCS), central mailbox, legacy plaintext DM | **Audited `libsignal` / OpenMLS / vodozemac** ratchet crypto + federated encrypted-envelope mailbox design | Hand-rolled symmetric-only `DoubleRatchetChatEngine` |
| **PeerTube** | Federated video instances + **WebTorrent/WebRTC P2P viewer segment sharing** + standard FFmpeg HLS transcoding | `FAIL` — zero `ffmpeg`, dummy SDP `127.0.0.1:9`, central `hls-secrets.json` | **Real FFmpeg HLS/fMP4 transcoding + browser WebRTC P2P segment assist** backed by HTTP CDN fallback | Fake byte-slice "transcoder" (`services/transcoder/src/pipeline.ts`) & fake `master.m3u8` |

---

## 2. Strategic Recommendation: Minimum Custom Surface

| Layer | Reuse Proven Open-Source | Keep Sovra-Custom (True Differentiator) |
|---|---|---|
| **L1 Consensus & State** | **CometBFT + Cosmos SDK** (`x/bank`, `x/staking`, `x/slashing`, `x/gov`, `x/upgrade`, `wasmvm`) | **`x/issuance`** (`100M` cap, `30M` genesis, `2:1:4` V:C:S bit-shift halving, burn bps, vesting, `SIP-001/002`) + **on-chain PoR settlement** |
| **Social Event Layer** | Client-signed event log pattern (Nostr/ATProto style) + optional ActivityPub bridge | Unified multi-media post/reel/video/commerce schemas + pluggable community moderation labeling |
| **Media & Live** | **FFmpeg** + **S3/R2** + **CIDv1/Helia** + **LiveKit/mediasoup SFU** + **Coturn** | Creator-to-seeder `95/5` L1 revenue split & token-gated encrypted manifests |
| **Messaging** | **Audited `libsignal` / OpenMLS** (X3DH + DH Double Ratchet + RFC 9420 MLS) | Seamless UX binding between Sovra DID, E2EE inbox, & on-chain `uSOV` payments |
| **Safety & Search** | **Typesense / OpenSearch / pgvector** + **ClamAV** + **PhotoDNA/Thorn/ML safety APIs** | Community jury appeal UX layered *above* mandatory baseline CSAM/malware defense |

**Verdict:** Sovra only creates real, defensible value in the **integration** (sovereign DID + signed social/media events + `uSOV` `2:1:4` halving/burn creator economy + client-first UX). Writing custom BFT consensus, custom WASM host shims, custom video slicers, or custom ratchets creates **massive security debt with zero competitive upside**.
