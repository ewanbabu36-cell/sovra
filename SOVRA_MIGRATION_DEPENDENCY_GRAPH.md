# 9. Sovra — Migration Dependency Graph (Task 8)

**Date:** 2026-12-20  
**Purpose:** Strict execution ordering separating **Protocol Blockers** (must precede independent testnet) from **Product-Level Improvements** (can proceed alongside or after testnet).

```mermaid
flowchart TD
    %% Track 0: Immediate Hygiene & Security Stop-Ships
    T01["P0-01: Upgrade Go 1.27.4 -> 1.27.5\n(RISK-005)"]
    T02["P0-02: Remove 4 burned keys from\nmulti-party-approval.ts, chain-supervisor.ts,\ndatabase-engine.ts + rebuild bundles (RISK-001)"]
    T03["P0-03: Fix live admin-security.ts crypto sigs\n+ close single-admin circuit-breaker bypass"]
    T04["P0-04: Close API bypasses & fake txHash/Lightning/IBC\n(media, economy, studio, depin, wallet, enterprise-protocol)"]
    T05["P0-05: Scrub scripts.view.ts localStorage/PIN\n(RISK-004) + clean 215 leaked root temp dirs"]

    %% Track 1: Protocol Blockers (Layer A — Required Before Independent Testnet)
    P1["PROT-01: Rebase Layer A onto CometBFT + Cosmos SDK\n(2-phase BFT, mempool, in-block tx, IAVL AppHash,\ngas/max_gas, chain_id replay guard, x/upgrade)"]
    P2["PROT-02: Port x/issuance (100M/30M/2:1:4 halving),\nblocked module accounts, atomic BeginBlocker catchup,\nfixed SlashValidator & ExportGenesis"]
    P3["PROT-03: Unify sovra1 pubkey addr (Go/TS/Mobile)\n+ SLIP-0010 BIP-39 root derivation"]
    P4["PROT-04: Replace stubbed Wazero w/ metered wasmvm\n(or native x/splits + x/escrow modules)"]
    P5["PROT-05: Wire Go compromised_denylist.go +\nreal PKCS#11/TMKMS (remove raw sign_bytes) +\nP2P TLS NodeID + genesis hash handshake"]
    P6["PROT-06: On-chain x/gov (SIP-001/002 + Security Council\nw/ auto-sunset) + canonical 30T genesis generator"]
    P7["PROT-07: Standardize CIDv1 + Signed Event Log\n(packages/protocol RFC) + L1 PoR challenge/verify"]

    %% Track 2: Network & Independence (Layer B — Required Before Multi-Org Testnet/Mainnet)
    N1["NET-01: Rewrite l1-relayer.ts & Explorer to exact\nCometBFT RPC + /tx?hash= (zero mock blocks)"]
    N2["NET-02: Deploy PG16+Redis7 stateless services/api;\nretire database-engine.ts JSON save(true) & RAM maps"]
    N3["NET-03: Real FFmpeg transcoder + S3/R2/CIDv1 pinning\n+ remove fake master.m3u8 & central hls-secrets.json"]
    N4["NET-04: Real LiveKit/mediasoup SFU + RTMP ingest\n+ self-hosted Coturn cluster"]
    N5["NET-05: Persistent Search (Typesense/pgvector)\n+ real ML/PhotoDNA/CSAM moderation + ClamAV"]
    N6["NET-06: Multi-org signed bootstrap bundles (.onion/IP)\n+ harden Docker/Compose/K8s/Terraform (RISK-002)"]
    N7["NET-07: Multi-org WAN Testnet (4+ independent orgs)\n+ test:infra + SoftHSM2 + iOS/Android HW (RISK-003)"]

    %% Track 3: Product & Crypto Upgrades (Layer C)
    C1["PROD-01: Audited libsignal/OpenMLS DH Double Ratchet\n(PCS), disable plaintext DMs, encrypt attachments"]
    C2["PROD-02: Portable signed event/media CAR export+import\n+ multi-endpoint RPC/relay selector in clients"]
    C3["PROD-03: Authorized git-filter-repo scrub, GitHub GC,\n6 keystore destructions + CI --all --include-code --no-exceptions"]
    C4["PROD-04: 4+ Org Offline FIPS 140-3 HSM Genesis Ceremony\n+ 3rd-party BFT/crypto/pentest audit + RISK-008 regulatory"]

    %% Edges
    T01 --> P1
    T02 --> P6
    T02 --> C3
    T03 --> N2
    T04 --> N1
    T05 --> N2

    P1 --> P2
    P1 --> P3
    P1 --> P4
    P1 --> P5
    P2 --> P6
    P3 --> P6
    P4 --> P6
    P5 --> P6
    P6 --> N7
    P7 --> N3
    P7 --> C2

    P1 --> N1
    P3 --> N1
    N1 --> N2
    N2 --> N5
    N2 --> N6
    N3 --> N4
    N6 --> N7
    P5 --> N7
    C1 --> N7

    N7 --> C3
    C3 --> C4
    N3 --> C4
    N4 --> C4
    N5 --> C4
    C2 --> C4
```

## Critical Path Summary
- **Longest Blocking Chain to Independent Public Testnet:**  
  `T01 (Go 1.27.5)` → `PROT-01 (CometBFT rebase)` → `PROT-02 (x/issuance port)` → `PROT-06 (30T canonical genesis + gov)` → `NET-07 (4+ org WAN testnet + HW gates)`
- **Parallelizable Workstreams (Start Immediately After T01–T04):**
  - `PROT-03` (Address/SLIP-0010 unification) + `PROT-07` (CIDv1 + signed event RFC)
  - `NET-03` (Real FFmpeg transcoder) + `NET-04` (SFU/Coturn) + `NET-05` (Search + ML/CSAM moderation)
  - `PROD-01` (Full DH Double Ratchet / OpenMLS E2EE upgrade)
- **Strict Separation:** Do **not** hold up `NET-03/04/05` (product-level media/safety) on `PROT-01` (CometBFT rebase), and do **not** declare **independent testnet** complete based on `NET-03/04/05` while `PROT-01..06` remain incomplete!
