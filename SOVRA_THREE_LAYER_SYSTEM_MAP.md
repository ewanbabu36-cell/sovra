# 2. Sovra — Three-Layer System Map (Exact Source Module Assignment)

**Date:** 2026-12-20  
**Purpose:** Assign every existing workspace package, Go module, daemon, service, and app in `D:\Sovra` to its target architectural layer (`A` Protocol, `B` Network, `C` Applications, or `RETIRE / EDGE`) and report its current independence status (`PASS` / `FAIL` / `NOT VERIFIED`).

---

## 1. Layer A — SOVRA PROTOCOL (Consensus, Coin, Identity, Crypto, Wire & Storage Specs)

*Must be versioned, specification-driven, domain-free, and deployable without any company server or JS monolith.*

| Existing Module / Path | Responsibility | Keep / Redesign / Remove | Status | Evidence & Notes |
|---|---|---|---|---|
| `chain/x/issuance/` (`types/`, `keeper/`) | 100M cap, 30M genesis, 2:1:4 halving emission, burn invariants | **Retain + Fix Atomicity** | **FAIL** (runtime bugs) | Clean `math.Int` math, **but** `BeginBlocker` drops skipped days & `ExecuteMint`/`ExecuteBurn` closures bypass `cacheStore` |
| `chain/x/auth/` (`keeper.go`, `keystore.go`) | Account nonces, pubkey -> `sovra1` addr, AES-256-GCM scrypt keystore | **Retain + Enforce** | **PASS** (unit) | Keystore schema verified (`80B` ciphertext); **4** `chain/rotated_keys/` files incompatible |
| `chain/x/bank/` (`keeper.go`) | Integer `uSOV` transfers & balances | **Retain + Harden** | **FAIL** | Missing blocked-module-account check (`sovra_module_*`) |
| `chain/consensus/` (`engine.go`, `types.go`, `verifier.go`) | BFT voting, equivocation, validator schedule | **Redesign (Replace w/ CometBFT)** | **FAIL** | Bespoke loop skips prevote, no locking, spoofable peer-count quorum; `CommitCertificate` verifier math works |
| `chain/node/` (`app.go`, `economy.go`, `types.go`) | State machine, tx execution, vesting, staking, `AppHash` | **Redesign** | **FAIL** | Flat `sha256` `AppHash`, missing `chain_id` in `GetSignBytes()`, incomplete `ExportGenesis`, unwired `SlashValidator`, zero gov txs, no `UpgradeHandler` |
| `chain/p2p/` (`peer.go`, `switch.go`, `tls.go`) | L1 validator/full-node networking | **Redesign (CometBFT P2P)** | **FAIL** | Unbound TLS `NodeID`, silent plaintext fallback, no genesis hash check, unbounded PEX dial DoS |
| `chain/privval/` (`hsm.go`, `hsm_pkcs11_cgo.go`, `signer_server.go`, `compromised_denylist.go`) | HSM/TMKMS signing, double-sign veto, burned-key denylist | **Retain + Wire** | **FAIL** | Real CGo PKCS#11 exists but `sovrad signer start` uses mock `CloudHSMBackend`; `sign_bytes` bypasses HWM; denylist test-only; HW `NOT VERIFIED` |
| `chain/store/` (`store.go`) | PebbleDB KVStore + `CacheStore` | **Redesign (IAVL/SMT)** | **FAIL** | `CacheStore.Iterator` ignores buffered writes; not a Merkle tree |
| `chain/x/wasm/` (`keeper/`, `types/`, `vm/`) | Smart contracts (Wazero + CW20/CW721/Swap/Split) | **Redesign (CosmWasm `wasmvm`) or Remove** | **FAIL** | Stubbed Wazero (`db_write` saves int ptrs), 0-arg calls, zero gas metering, `swap.go` cross-contract write flaw |
| `chain/genesis.json` & `chain/sovra-mainnet-node/genesis.json` | Mainnet genesis definitions | **Replace (1 Canonical HSM Genesis)** | **FAIL** | Split-brain: root holds `4` burned keys & `max_gas:-1`; `sovra-mainnet-node` fails `GenesisCap` (`100T != 30T`) |
| `packages/crypto/src/` (`18` files: `primitives`, `bip39`, `bech32m`, `cbor`, `pqc`, `zk`, `meta-tx`, `mpc`, `pow`, `software-update`) | Canonical crypto primitives, encodings, BIP-39, ZK | **Retain (Audit)** | **NOT VERIFIED** (ext audit pending) | Pure library code; external crypto audit unexecuted |
| `packages/identity/src/` (`34` files: `did`, `keypair`, `rotation`, `delegation`, `recovery`, `sovra-id`, `governance/`) | DID, delegation, recovery, governance engines | **Retain + Scrub `RISK-001`** | **FAIL** | `governance/multi-party-approval.ts:56-87` hardcodes **4 burned `9bc310b` keys**; `voting-engine.ts` unratified |
| `packages/protocol/src/` (`25` files: `sovra-evt`, `sovra-sync`, `envelope`, `crdt-projection`, `vector-clock`, `authorization`, `dispute-bond`) | Signed event log, CRDT, sync & authorization spec | **Retain (Wire as Canonical Spec)** | **NOT VERIFIED** (unwired to monolith) | Define formal open RFC/JSON-Schema/CBOR specs so third-party nodes implement identically |
| `packages/p2p/src/` (`42` files: `transport`, `dht`, `gossipsub`, `relay-v2`, `bootstrap-bundle`, `light-client`, `nat`, `upnp`, `socks5`) | Zero-domain `Noise_XX` overlay + bootstrap bundles | **Retain + Fix Light Client / DNS** | **FAIL** (light client + DNS) | Real `Noise_XX` & signed bundles; `bootstrap-seeds.ts` hardcodes `sovra.network`; `light-client.ts` incompatible with Go `sovrad` |
| `packages/storage/src/` (`18` files: `cid`, `unixfs`, `bitswap`, `webrtc-bitswap`, `sharded-storage`, `replication-policy`, `token-gated`) | Content-addressing, UnixFS, BitSwap & PoR spec | **Retain + Upgrade to CIDv1** | **NOT VERIFIED** (single-node only) | Strong library primitives; lacks multi-operator WAN verification & on-chain PoR challenge verification |
| `packages/messaging/src/` (`8` files: `chat-engine`, `blind-push`, `lifecycle`) | E2EE protocol library | **Redesign (`DoubleRatchet` / OpenMLS)** | **FAIL** | Missing per-turn X25519 DH ratchet step (no PCS) |

---

## 2. Layer B — SOVRA NETWORK (Independently Operated Service Daemons & Edge Infrastructure)

*Permissionless or bonded/regulated operators run these daemons independently; any operator can go offline without killing Layer A.*

| Existing Module / Path | Target Operator Role | Keep / Redesign / Remove | Status | Evidence & Notes |
|---|---|---|---|---|
| `nodes/full-node/` | P2P full node (Layer B overlay) | **Retain + Bridge to Go L1** | **NOT VERIFIED** | Unit tests exist; not wired to `sovrad` consensus or WAN |
| `nodes/relay-node/` + `scripts/bootstrap-node.ts` + `scripts/volunteer-node.ts` | Zero-domain bootstrap, DHT, Circuit Relay v2, `.onion`/QR peer exchange | **Retain & Deploy Multi-Org** | **PASS** (local lib) / **NOT VERIFIED** (WAN) | Supports `SOVRA_NO_DNS`, Tor SOCKS5, signed bundles, mDNS, UPnP, STUN |
| `nodes/storage-node/` (`compliance`, `db`, `pinning`, `quota`, `verifier`) | Independent storage & BitSwap pinning operator | **Retain + Wire On-Chain PoR** | **NOT VERIFIED** (WAN/PoR) | Currently local disk only; needs L1 PoR settlement & CIDv1 pinning |
| `nodes/index-node/` + `services/search/` | Permissionless social/video/tag indexer & search | **Redesign (Persist w/ PG/Typesense)** | **FAIL** | `services/search/src/index.ts` is in-memory only (lost on restart) |
| `nodes/community-node/` | Independent community host (feeds, groups, policy) | **Retain + Add Federation Spec** | **NOT VERIFIED** | Needs signed event ingestion + portable graph sync |
| `services/transcoder/` | Competing video transcode workers | **Redesign (Real FFmpeg)** | **FAIL** | Zero `ffmpeg`; byte-slices / hashes metadata strings |
| `services/moderation-worker/` + `packages/moderation/` | Pluggable operator content-safety / CSAM filters | **Redesign (Real ML + PhotoDNA)** | **FAIL** | Keyword list + 3 dummy hashes only |
| `services/api/` (`13` src files) | Stateless horizontal BFF / RPC edge gateway | **Retain & Complete Parity** | **FAIL** (split from monolith) | Partially decoupled from `scripts/dev-server.ts` |
| `scripts/l1-relayer.ts` | Chain <-> Indexer event relay | **Redesign** | **FAIL** | Incompatible HTTP method, tx type, and missing `/tx?hash=` |
| `scripts/payments/kyc-provider.ts` | Optional regulated fiat/KYC edge adapter | **Retain (Regulated Edge ONLY)** | **NOT VERIFIED** (no live creds) | Must live strictly in Layer B optional operators, never in Layer A protocol |
| `deploy/coturn/`, `docker/turnserver.conf`, LiveKit/mediasoup (missing) | TURN relays + WebRTC SFU live/group media | **Redesign (Add SFU)** | **FAIL** | No SFU exists (`live.routes.ts` returns dummy `127.0.0.1:9` SDP) |

---

## 3. Layer C — SOVRA APPLICATIONS (Replaceable Clients & Monolith Decomposition)

| Existing Module / Path | Target Client | Keep / Redesign / Remove | Status | Evidence & Notes |
|---|---|---|---|---|
| `apps/sovra-app/` (`76` files) | Web/PWA client (Social, Video, Chat, Wallet, Studio) | **Retain + Decouple from SSR** | **FAIL** | Depends on central monolith & `sovra.network`; bundle embeds **4 burned keys** |
| `apps/sovra-mobile/` (`140` files, Android API 36) + `apps/ios/` + `apps/twa/` | Native mobile clients | **Retain + Rebuild w/o Burned Keys** | **NOT VERIFIED** (HW) | `build.gradle` hardened (API 36, SPKI, Play Integrity); `bundle.js` embeds 4 burned keys; `secure-keystore.ts` has `localStorage` fallback |
| `apps/sovra-admin/` (`5` files) + `scripts/admin-console.ts` | Operator-local console (each org runs its own) | **Redesign Auth** | **FAIL** | Live `/api/admin/multisig/*` skips crypto signature verification |
| `scripts/dev-server.ts` (`10,826` LOC) + `scripts/routes/` (`39` files) | **Legacy Monolith** (currently carries A+B+C) | **Decompose -> Layer B/C** | **FAIL** | Split routes into stateless `services/api/`, remove fake L1 RPC routes, remove synthetic `txHash`/Lightning/IBC |
| `scripts/database-engine.ts` (`21,800` LOC) + `scripts/views/scripts.view.ts` | **Legacy JSON DB + SSR scripts** | **Retire** | **FAIL** | `29` `save(true)` calls; `370` `localStorage` refs + `'1234'` plaintext PIN |
| `scripts/chain-supervisor.ts` | Local JS L1 simulator (`PATH B`) | **Restrict to Dev/Test Only** | **FAIL** (if used in prod) | Embeds burned `mytestnet` fallback addresses (`L132-135`) |
| `packages/ai/`, `packages/social/`, `packages/ui/`, `packages/shared/` | Shared client/operator libraries | **Retain** | **NOT VERIFIED** (integration) | Plug into Layer B/C cleanly as optional modules |

**Exact Layer Count:** Layer A has **`16`** module groups (only `2` passing unit checks today); Layer B has **`11`** operator daemon groups (`0` live WAN-verified); Layer C has **`7`** client/legacy groups (all tightly coupled to the monolith).
