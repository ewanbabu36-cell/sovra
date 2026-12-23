# 1. Sovra — Protocol-First Architecture Blueprint (Phase 9)

**Date:** 2026-12-20  
**Repository:** `D:\Sovra` | **Branch:** `phase8/security-certification` | **HEAD:** `1a51a38718df7a3bde669dad6ad33da95ae5124e`  
**Phase Mode:** Architecture & Implementation Planning Only — **zero production code modified**.  
**`RISK-001` Status:** **OPEN (`FAIL`)** — historical validator keys remain in Git history (`9bc310b`, `50b9c46`, `c40011b`), 4 burned keys remain in `chain/genesis.json`, `packages/identity/src/governance/multi-party-approval.ts`, `apps/sovra-mobile/android/app/src/main/assets/bundle.js`, and `chain/cmd/sovrad/static/sovra.bundle.js`.

---

## 1. Core Architectural Principle

**Rule:** *Apps are replaceable clients; services are replaceable operators; the protocol is the sole source of truth for identity, ownership, state transitions, and economic settlement.*

Today Sovra violates this rule: a centralized monolith (`scripts/dev-server.ts`, `10,826` LOC + `scripts/database-engine.ts`, `21,800` LOC) owns auth, identity addresses, balances, media, feeds, chat, and escrow, while the Go L1 (`chain/`) and TypeScript P2P/node packages (`packages/`, `nodes/`) operate as disconnected islands.

**Target Inversion:**
```mermaid
flowchart TB
    subgraph L3["LAYER C: SOVRA APPLICATIONS (Replaceable Clients)"]
        AppSocial["Social Web / Mobile / TWA"]
        AppVideo["Watch & Reels Clients"]
        AppMsg["Messenger (Local E2EE State)"]
        AppWallet["Self-Custodial Wallet (SLIP-0010 / Pubkey Addr)"]
        AppStudio["Creator Studio"]
        App3P["Third-Party Community Clients"]
    end

    subgraph L2["LAYER B: SOVRA NETWORK (Permissionless / Competing Operators)"]
        NetIdx["Indexers & Search (nodes/index-node + PG/Typesense)"]
        NetRelay["P2P Relays / Bootstrap (nodes/relay-node, Noise_XX, Tor)"]
        NetStore["Storage & BitSwap Swarm (nodes/storage-node, CIDv1, PoR)"]
        NetVideo["Video Transcode / SFU / CDN Operators (FFmpeg + LiveKit)"]
        NetMsg["Blind Store-and-Forward Mailboxes + Coturn"]
        NetMkt["Optional Fiat/KYC/Commerce Gateways (Regulated Edge)"]
    end

    subgraph L1["LAYER A: SOVRA PROTOCOL (Company-Independent Consensus & Rules)"]
        ProtoL1["BFT L1 Settlement & Issuance\n(CometBFT/Rebased chain/, Merkle AppHash, Gas, 30T/100M uSOV)"]
        ProtoID["Domain-Independent Identity & Auth\n(Ed25519 did:key / did:sovra, BIP-39/SLIP-0010, Signed Events)"]
        ProtoGov["On-Chain Governance & Upgrades\n(SIP-001/002, HSM Security Council w/ Sunset, UpgradeHandler)"]
        ProtoWire["Canonical Wire, Event & Storage Spec\n(CBOR/Protobuf, CIDv1, PoR Proofs, Signed Bootstrap Bundles)"]
    end

    L3 -->|"Signed events / txs (zero company login required)"| L2
    L3 -->|"Direct RPC / Light-client CommitCert proofs"| L1
    L2 -->|"Settles SOV, handles, PoR proofs, bonds"| L1
    L2 -->|"Fetches finalized state & genesis hash"| L1
```

---

## 2. Non-Negotiable Architectural Separation Rules

1. **Zero Domain Lock-In in Protocol:** `chain_id`, `genesis_hash`, DID roots, wallet addresses (`sovra1` + `sha256(ed25519_pubkey)[:20]`), and signed bootstrap bundles MUST never depend on `sovra.network`. WebAuthn passkeys are strictly a *convenience device unlock* layered above a domain-independent `SLIP-0010` / `BIP-39` root key.
2. **Single Authoritative Economic Ledger:** On-chain L1 `uSOV` (integer base unit `10^-6 SOV`) is the **sole** authority for issuance, balances, staking, burns, validator rewards, and creator/seeder settlement. Off-chain PostgreSQL/SQLite stores **only cached projections and fiat-edge order books**.
3. **Separate Heavy Media from Consensus State:** Chain state stores only CIDv1 content manifests, ownership signatures, lease commitments, and PoR challenge roots — **never** videos, images, or chat blobs.
4. **Replaceable Service Providers:** Any operator can run `full-node`, `index-node`, `storage-node`, `relay-node`, video transcoder/SFU, or search index. Clients MUST support user-configurable node/relay/RPC lists and offline QR/bundle bootstrap.
5. **Reuse Audited Primitives:** Do **not** maintain a bespoke Go BFT loop, bespoke WASM VM, or bespoke symmetric-only chat ratchet. Rebase consensus on audited **CometBFT**, smart contracts on audited **CosmWasm `wasmvm`** (or drop WASM in favor of native modules), video transcoding on **FFmpeg**, live SFU on **LiveKit/mediasoup**, and E2EE on full **X3DH + DH Double Ratchet / OpenMLS**.

---

## 3. Baseline Verification Summary (Strict Labels)

| Protocol-First Requirement | Status | Reproducible Evidence |
|---|---|---|
| Three layers cleanly decoupled at runtime | **FAIL** | `scripts/dev-server.ts` (`10,826` LOC) & `database-engine.ts` (`21,800` LOC) host UI, auth, balances, media, & APIs in one process |
| Zero-domain TS P2P bootstrap library (`Noise_XX`, `.onion`, QR, signed bundles) | **PASS** | `scripts/bootstrap-node.ts`, `scripts/volunteer-node.ts`, `packages/p2p/src/bootstrap-bundle.ts` (unit-tested; note DNS fallback list still contains `sovra.network`) |
| Independent Go L1 consensus, in-block execution, Merkle `AppHash` | **FAIL** | `chain/cmd/sovrad/main.go:1048,1291,2062`; `chain/node/app.go:944-967` |
| Single canonical genesis free of burned keys & passing `GenesisCap` | **FAIL** | `chain/genesis.json` (`4` burned keys, `max_gas:-1`); `chain/sovra-mainnet-node/genesis.json` (`100T != 30T` crashes `InitGenesis`) |
| Go L1 `uSOV` / TS balance ledger consistency | **FAIL** | `wallet.routes.ts:128,1329`; `l1-relayer.ts:68,91,159`; `x/auth/keeper.go:54` |
| Live multi-org WAN validator & storage federation | **NOT VERIFIED** | `0` external attested orgs; `deploy/` & `infra/` contain templates/placeholders only |
