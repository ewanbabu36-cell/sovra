# 3. Sovra — Company Independence & Shutdown Matrix (Task 2)

**Date:** 2026-12-20  
**Strict Status Labels:** `PASS` (demonstrated through reproducible tests) | `FAIL` (demonstrated technical failure) | `NOT VERIFIED` (insufficient evidence).  
**Scope:** Simulate permanent loss of all **8** company-controlled entities/components independently and simultaneously.

---

## 1. Eight-Scenario Company Disappearance Matrix

| # | Disappeared Component | What Continues Working | What Stops Working | Data Remaining Accessible | Can Users Migrate? | Can Independent Operators Restore Service? | Missing Protocol-Level Dependency | Verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | **`sovra.network` domain** | Localhost dev node; LAN mDNS / QR / `.onion` `Noise_XX` peer libs (`bootstrap-node.ts`) | Web/PWA URL, WebAuthn **passkeys permanently invalidated (RP ID bound!)**, DNS seeds (`bootstrap-seeds.ts:23-76`), `turn-*.sovra.network`, CORS allowlist, KYC redirect URLs | Local device SQLite/IndexedDB & offline BIP-39 phrase | Only via offline BIP-39 (if user saved it); **cannot migrate passkeys or `@handle`** | Only if clients accept unsigned/signed DNS-free IP/Tor seed bundles + new RP domain | Domain-free `SLIP-0010` root key wallet binding + signed multi-org bootstrap bundle shipped in client binaries | **FAIL** |
| 2 | **Central backend (`dev-server.ts` / `services/api`)** | Standalone `sovrad` binary (if pre-synced locally); standalone `packages/p2p` unit lib | All `/api/*` endpoints: social feed, posts, profiles, video, live, chat, mailbox, marketplace, wallet, admin, signaling | Local browser cache + local disk DB if self-hosted | Only if user previously exported DSAR JSON (`GET /api/user/export`) | **NO** for live multi-user app without a shared replicated protocol event log | Canonical replicated event-log protocol (Nostr/ATProto style) + client multi-endpoint failover | **FAIL** |
| 3 | **Central database (PG / SQLite / Redis)** | Nothing in live multi-user app | User records, handles, sessions, social graph, posts, comments, DMs, off-chain `balance_sov`, escrow, staking, analytics, KYC, upload sessions | Only static files on disk (without metadata DB) or prior Litestream backup | **NO** (unexported user data & off-chain balances permanently lost!) | Only from company backups (`sovra-production-backups` — company S3/R2!) | On-chain L1 ledger as sole balance/handle authority + user-signed portable social event storage | **FAIL** |
| 4 | **Central media server (`.sovra-storage-dev/`)** | Text-only DB rows (if DB still up) | All photos, videos, reels, HLS `.m3u8`/`.ts`, avatars, covers, chat attachments, and **`hls-secrets.json`** (decrypt keys lost forever!) | **NONE** for media blobs | **NO** (DSAR JSON export excludes media blobs!) | **NO** (zero independent BitSwap/IPFS/Filecoin/Arweave pinners exist today) | Standard **CIDv1** content-addressed multi-operator pinning + client-owned media decryption keys (no central `hls-secrets.json`) + real L1 PoR | **FAIL** |
| 5 | **Central authentication (`auth.routes.ts` / WebAuthn)** | Local offline BIP-39 validation math | Registration, login, session refresh, TOTP check, `_socialRecoverySessions` (RAM!), `deviceLinkTickets` (RAM!) | Only local client keys (if exported / not locked behind central session) | **NO** (sessions & handles live centrally) | **NO** (new server lacks password hashes, TOTP secrets, guardian configs) | Client-side signed challenge authentication (`did:key` / Ed25519 signature over session nonce) replacing server password/session authority | **FAIL** |
| 6 | **Central signing infrastructure (`sovra-mainnet-seed`)** | Read-only local PebbleDB queries | **All L1 block production halts immediately!** Root genesis has `1` validator (`power:100`); `sovra-mainnet-node/genesis.json` crashes `InitGenesis` (`100T != 30T`) | Stale pre-halt DB snapshot | **NO** (cannot submit transfers or unbond without quorum) | **NO** (`0` external attested validator orgs exist; `1/1` single key controls `100%` voting power) | Witnessed `>= 4` independent org FIPS 140-3 HSM genesis + real BFT consensus + peer/state sync | **FAIL** |
| 7 | **Original company (legal entity ceases)** | Offline copies of `Apache-2.0` repo (`LICENSE`) | Fiat/KYC/PSP banking rails, FIU-IND compliance, app store developer accounts (Play/App Store signing keys!), managed cloud/AWS/R2/VPS billing, all hosted nodes | Only whatever users/volunteers saved locally | Code can be forked (`Apache-2.0`); **live user accounts, off-chain balances, media, & app store updates cannot migrate seamlessly** | Only via full community reboot + new genesis + new mobile signing keys | Open community foundation governance, multi-org reproducible builds, on-chain treasury, non-custodial client-first design | **FAIL** |
| 8 | **Original development team** | Existing binaries keep running locally until bugs/CVEs/upgrades hit | Security patches (`go1.27.5`), consensus upgrades (**zero `UpgradeHandler`/Cosmovisor in `chain/`!**), incident response, docs | Repo history & `Apache-2.0` source code | Developers can fork repo (`Apache-2.0`) | **NOT VERIFIED** — no external maintainers, stale/contradictory docs (`SOVRA_PERFORMANCE_AND_SCALABILITY_REPORT.md`, stale `genesis.json` refs), `RISK-001` history scrub unresolved | On-chain software upgrade governance, clean reproducible build pipeline, accurate public protocol RFCs, multi-maintainer governance | **FAIL** |

---

## 2. Subsystem Independence Roll-Up

| Subsystem | Survives Full Company Shutdown? | Status |
|---|---|---|
| Go L1 Consensus & `uSOV` Transfers | Halts immediately (1 validator / broken genesis / empty blocks) | **FAIL** |
| Social Graph, Posts, Groups, Pages | Completely lost (central monolith DB) | **FAIL** |
| Video (Watch), Reels & Live | Completely lost (local disk + `hls-secrets.json` + no SFU) | **FAIL** |
| Messaging (Chat App UX) | Stops (central API + mailbox + push); *standalone `packages/p2p` Noise_XX lib exists* | **FAIL** (app) / **NOT VERIFIED** (WAN P2P) |
| Creator Economy, Marketplace & Fiat | Completely lost (off-chain DB + sandbox PSP) | **FAIL** |
| Decentralized Storage | Completely lost (single-host daemon; zero external pinners) | **FAIL** |
| Identity, Passkeys & `@handle` | Lost (RP ID `sovra.network` + central DB + TS/Go address mismatch) | **FAIL** |
| Zero-Domain P2P Bootstrap Code (`bootstrap-node.ts` / `volunteer-node.ts`) | Code runs without `sovra.network` (`.onion`, QR, mDNS, signed bundle) in local tests | **PASS** (library capability only; WAN **NOT VERIFIED**) |
