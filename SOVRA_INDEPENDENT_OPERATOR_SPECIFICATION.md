# 7. Sovra — Independent Operator Specification (Task 6)

**Date:** 2026-12-20  
**Purpose:** Minimum technical specification enabling unaffiliated third-party organizations to operate every Sovra role without relying on `sovra.network`, company servers, or company signing keys.

---

## 1. Nine Operator Roles & Authorization Model

| # | Operator Role | Layer | Authorization Model | Runs On-Chain? | Min Recommended Hardware | Existing Repo Component | Current Readiness Status |
|---|---|---|---|---|---|---|---|
| 1 | **Validator Node** | A (Protocol) | **Stake + Crypto Auth** (bonded `uSOV` + FIPS 140-3 HSM/TMKMS Ed25519 + denylist clean) | **YES** (BFT voting) | 4–8 vCPU, 16 GB RAM, 500 GB NVMe, sentry nodes, UPS/redundant ISP | `chain/` (`sovrad`) + `deploy/validators/` | **FAIL** (consensus/genesis/HSM gaps; `0` external orgs) |
| 2 | **Full Node (Non-Validating)** | A (Protocol) | **Permissionless** (zero key or approval required; verifies genesis SHA-256 + every block/tx) | **YES** (state verify) | 4 vCPU, 8–16 GB RAM, 500 GB NVMe | `chain/` + `nodes/full-node/` | **FAIL** (empty blocks diverge sync; no state sync) |
| 3 | **RPC Node** | A/B Edge | **Permissionless** (operator-controlled rate limits, optional TLS/API key for paid tiers) | **Read/Relay** (no voting) | 8 vCPU, 32 GB RAM, 1 TB NVMe, reverse proxy TLS 1.3 | `chain/` HTTP RPC + `docker/nginx.conf` | **FAIL** (missing `/tx?hash=`, fabricated `/block`, HTTP in Compose) |
| 4 | **P2P Bootstrap / Relay Node** | B (Network) | **Permissionless** (signed peer records + multi-org bootstrap bundle, Tor `.onion` / IPv4 / IPv6) | **NO** (off-chain overlay) | 2 vCPU, 2–4 GB RAM, high egress | `scripts/bootstrap-node.ts`, `volunteer-node.ts`, `nodes/relay-node/` | **PASS** (local lib zero-domain tests) / **NOT VERIFIED** (WAN) |
| 5 | **Storage / Pinning Node** | B (Network) | **Permissionless to pin; Bonded + PoR-verified to earn `SeederCap`** | **Manifest/PoR ONLY** (blobs off-chain!) | 4 vCPU, 8 GB RAM, 2–20+ TB HDD/SSD RAID | `nodes/storage-node/`, `packages/storage/` | **NOT VERIFIED** (WAN) / **FAIL** (no L1 PoR proof!) |
| 6 | **Video Distribution / Transcode Node** | B (Network) | **Permissionless to serve CIDv1; Bonded/Signed receipt to earn splits** | **NO** (off-chain media/SFU) | 8–16 vCPU + GPU (NVENC/AV1) or LiveKit/mediasoup SFU + Coturn | `services/transcoder/` (stub), `deploy/coturn/` | **FAIL** (no `ffmpeg`, no SFU!) |
| 7 | **Indexer & Search Node** | B (Network) | **Permissionless** (reads finalized L1 blocks + replicated signed social events) | **NO** (read projection) | 4–8 vCPU, 16–32 GB RAM, PG16 + Typesense/OpenSearch | `nodes/index-node/`, `services/search/`, `scripts/l1-relayer.ts` | **FAIL** (in-memory search; broken relayer) |
| 8 | **Identity / Passkey Convenience Provider** | B (Optional Edge) | **Operator-specific RP domain** (optional UX convenience; NEVER required to own `SLIP-0010` DID/assets!) | **NO** (on-chain DID doc optional) | 2 vCPU, 4 GB RAM, PG16 + Redis 7 | `services/api/` + `auth.routes.ts` | **FAIL** (currently mandatory & locked to `sovra.network`) |
| 9 | **Messaging Relay / Blind Mailbox** | B (Network) | **Permissionless** (zero knowledge of plaintext; PoW/fee anti-spam + TTL quota) | **NO** (store-and-forward) | 2–4 vCPU, 4–8 GB RAM, Redis/PG encrypted queue | `chat.routes.ts` (`/api/mailbox/*`), `nodes/relay-node/` | **FAIL** (coupled to monolith) |

---

## 2. Minimum Independent Ecosystem Topology (Post-Transformation)

To survive loss of the founding company, the minimum viable independent network requires:
- **`>= 4` legally distinct validator organizations** (different clouds/jurisdictions/ASNs), each with a **dedicated FIPS 140-3 HSM/TMKMS** + `>= 2` sentry nodes (`<= 25%` voting power each, zero single-org halt!).
- **`>= 3` independent non-validator RPC + Indexer operators** exposing HTTPS/WSS endpoints published in signed, multi-operator client configs.
- **`>= 5` independent P2P bootstrap / Circuit Relay v2 / Tor `.onion` nodes** embedded in **multi-signature bootstrap bundles** (`>= 3` org signatures; zero single DNS domain).
- **`>= 3` independent storage pinning operators** holding `R >= 3` verified CIDv1 replicas of public media + creator manifests.
- **`>= 2` independent video transcode/SFU + Coturn operators** so Live & Watch continue if one provider exits.
- **Open-source reproducible builds** (`SLSA`/Gitian-style checksums) hosted across multiple Git mirrors + F-Droid / direct APK + web static CID mirror (IPFS/Arweave) so **no single app store or domain** can kill client distribution.

---

## 3. On-Chain vs. Off-Chain Placement Rule

- **Must be On-Chain (Layer A):** `uSOV` balances, transfers, burns, staking/slashing, vesting, genesis/validator transitions, `@handle` lease ownership, `SIP-001/002` governance votes, treasury disbursements, creator revenue split escrows, and **CIDv1 manifest roots + PoR challenge/settlement proofs**.
- **Must stay Off-Chain (Layer B):** Raw video/photo/audio blobs, HLS segments, FFmpeg transcoding, LiveKit/WebRTC media packets, ephemeral typing/presence, search/vector indexes, ML moderation labels, recommendation rankings, and regulated fiat/KYC PII (GDPR Art. 17 erasable!).
