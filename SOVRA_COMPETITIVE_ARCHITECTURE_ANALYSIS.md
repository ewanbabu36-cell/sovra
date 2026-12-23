# 12. Sovra — Competitive Architecture Comparison (Part L)

**Comparison Basis:** Actual repository implementation in `D:\Sovra` (2026-12-20) — **NOT** brand claims or roadmap docs.

---

## 1. Side-by-Side Architecture Matrix

| Dimension | Bitcoin | Ethereum | Meta (FB / IG / WA) | YouTube | Sovra (Actual Code Today) |
|---|---|---|---|---|---|
| **Protocol Independence** | Permissionless PoW, ~15k+ nodes, zero company dependency | Permissionless PoS, ~1M validators, multiple client teams | Proprietary central cloud | Proprietary central cloud | **Centralized monolith**; Go L1 cannot run permissionlessly (`L1-01..05`) |
| **Consensus & Finality** | Nakamoto PoW (probabilistic ~60 min) | Gasper PoS (economic ~13 min) | N/A (central DBs) | N/A (central DBs) | Custom 1-step precommit loop, no prevote/locking, empty blocks, out-of-block tx exec |
| **State Commitment** | UTXO Merkle root | Merkle Patricia Trie (`stateRoot`, `txRoot`, `receiptsRoot`) | Proprietary SQL/graph stores | Proprietary Bigtable/Spanner | `sha256(height:supply:minted:burned)` (excludes accounts/nonces/contracts!) |
| **Smart Contracts / Programmability** | Script (deliberately constrained) | Full EVM + deterministic gas + massive ecosystem | N/A | N/A | Stubbed Wazero (`db_write` saves int ptrs) + hardcoded Go substring interceptors + zero gas |
| **Monetary Policy** | 21M hard cap, 4-yr halving, consensus-enforced | Issuance + EIP-1559 burn | Fiat ad economy | Fiat ad/subscription economy | Strong Go `100M` cap / 4-yr bit-shift halving **design**, undermined by TS DB split-brain & fake mints |
| **Social Graph & Feeds** | N/A | Lens/Farcaster (external protocols) | Massive graph, TAO, ML ranking, Groups/Pages/Ads | Comments/Community posts | Working centralized CRUD (`follow`, `friends`, `pages`, `groups`, `feed`) in SQLite/PG |
| **Video / Transcoding / Live** | N/A | Livepeer (separate network) | Reels + FB Live (global edge) | Global FFmpeg/VP9/AV1 fleet, ABR CDN, ContentID, RTMP/SFU Live | Chunked local disk upload works; **transcoder has NO `ffmpeg`**, **live WHIP/WHEP is dummy SDP on `127.0.0.1:9`**, **ContentID is in-memory** |
| **Messaging & E2EE** | N/A | XMTP / Waku (external) | WhatsApp Signal Protocol (full X3DH + DH Double Ratchet, audited) | Live chat only | Strict AEAD on `/api/chat/e2ee/send` (`ChaCha20-Poly1305`), **but NO DH ratchet step (no PCS)**, legacy plaintext route open |
| **Storage & Media Durability** | Ledger only (small blocks) | State + EIP-4844 blobs (4096 epochs) | Multi-region hyperscale storage | Multi-exabyte Colossus + global CDN | Single-host `.sovra-storage-dev/` disk; TS BitSwap lib unwired at scale; no real PoR |
| **Identity & Recovery** | Self-custodial keys / hardware wallets | EOAs + ERC-4337 smart accounts | Centralized phone/email + company control | Google Account (centralized) | Good BIP-39/WebAuthn/TOTP primitives, **but** TS/Go addresses mismatch, passkeys bind to `sovra.network`, social recovery is in-memory |
| **Monetization & Compliance** | Native BTC peer-to-peer | Native ETH/DeFi/stablecoins | Mature global ad network + regulated payouts | Mature YPP 55/45 rev share + global tax/KYC/DMCA | Off-chain TS tips/escrow/AMM; **sandbox KYC/fiat**, no live PSP/FIU-IND/194S TDS |

---

## 2. Intentionally Different vs. Truly Missing

### Intentionally Different (Good Architectural Ideas)
- **Built-in Social + Tokenomics Fusion:** Combining a creator platform with a `100M` hard-cap utility coin (`2:1:4` Validator:Community:Seeder pools, 50%–80% utility burns, vesting locks) rather than relying purely on ad surveillance.
- **Separation of Chain State & Media:** Correctly keeping large videos/images out of Go PebbleDB.
- **Strict Zero-Server-Fallback E2EE Policy:** `/api/chat/e2ee/send` refuses plaintext (`422`) instead of silently server-encrypting it.
- **Local-First / Sovereign Node Ethos:** Attempting single-binary/volunteer node UX + DSAR export + wellbeing break challenges.

### Critically Missing (Gaps That Cannot Be Hand-Waved)
1. **Real BFT Consensus + Mempool + In-Block Execution + Merkle State Tree** (vs Bitcoin/Ethereum).
2. **Real Video Transcoding (`ffmpeg`) + Real Live SFU/RTMP + Real CDN/Decentralized Pinning + Real ContentID/DMCA** (vs YouTube).
3. **Real Signal-grade Double Ratchet (DH step + PCS) + Key Transparency** (vs WhatsApp/Meta).
4. **Real ML Content Moderation / CSAM Detection + Distributed Search + Real Ad/Payout Clearinghouse** (vs Meta/YouTube).
5. **Real Regulatory Stack (FIU-IND, Live KYC, Tax/194S TDS, Legal Sign-Off)** and **Multi-Org HSM Custody** (vs regulated platforms & mature L1s).
