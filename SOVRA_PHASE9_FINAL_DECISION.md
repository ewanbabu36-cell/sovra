# 12. Sovra — Phase 9 Final Decision & Answers to All 10 Questions

**Date:** 2026-12-20  
**Repository:** `D:\Sovra` | **Branch:** `phase8/security-certification` | **HEAD:** `1a51a38718df7a3bde669dad6ad33da95ae5124e`  
**Phase Decision:** **DO NOT PROCEED TO TESTNET OR MAINNET ON CURRENT `chain/` ARCHITECTURE. EXECUTE `PROT-01..07` + `P0-01..05` FIRST.**  
**Safety Verification:** Zero production code modified. All `RISK001_*` deliverables, policy files, and prior 16 ecosystem audit reports preserved untouched. **`RISK-001` remains OPEN (`FAIL`).**

---

## Direct Answers to All 10 Final Questions

1. **Can Sovra operate without its original company?**  
   **`FAIL` (NO).** Today `scripts/dev-server.ts`, `database-engine.ts`, `.sovra-storage-dev/`, `sovra.network`, and a single validator/broken genesis power virtually the entire ecosystem. Shutting down the company stops auth, feeds, video, live, chat UX, escrow, storage, and L1 consensus.
2. **Can independent organizations run the complete protocol?**  
   **`FAIL` (NO).** `0` external attested orgs exist; `sovra-mainnet-node/genesis.json` crashes `InitGenesis` (`100T != 30T`); root `chain/genesis.json` has `1` validator (`power:100`), `max_gas:-1`, and `4` burned keys; Go `sovrad` emits empty blocks that diverge syncing nodes; P2P/Terraform/K8s/Compose are unmounted templates.
3. **Can users retain identity and ownership without the original domain?**  
   **`FAIL` (NO).** WebAuthn passkeys are cryptographically bound to `sovra.network`; `@handle`s live in central SQLite/PG; TS wallet addresses (`sha256(did)[:38]`) mismatch Go (`sha256(pubkey)[:20]`); social recovery runs in RAM. Only raw offline BIP-39 words survive (unmapped to Go L1 accounts).
4. **Can video and social services survive central infrastructure failure?**  
   **`FAIL` (NO).** All media lives on single-host disk encrypted by central `hls-secrets.json`, `transcoder` has zero `ffmpeg`, `live.routes.ts` returns dummy `127.0.0.1:9` SDPs, search is in-memory, and social graph/feeds live in central SQLite/PG with zero live federation.
5. **Is SOV the authoritative economic ledger?**  
   **`FAIL` (NO).** Go L1 integer `uSOV` and TS SQLite/PG float `balance_sov` are split-brained. Off-chain routes mint/credit balances directly (`faucet`, `fiat/webhook`, synthetic Lightning, client-trusted `seeder/claim-epoch` & `depin/mesh/meter`), `studio.routes.ts:278`/`economy.routes.ts:658` synthesize fake `txHash`es, and `l1-relayer.ts` is incompatible with `sovrad`.
6. **Is consensus genuinely decentralized?**  
   **`FAIL` (NO).** Root genesis gives `100%` power to `1` validator; Go `sovrad` runs a custom 1-step precommit loop (no prevote, no locking, spoofable peer-count quorum, empty blocks, flat `sha256` `AppHash`, unsigned `transition.json`, test-only denylist, mock `CloudHSMBackend`).
7. **Which existing components should be retained?**  
   - **Protocol math & specs:** `chain/x/issuance/types/{constants,emission}.go` (`100M/30M/2:1:4` halving), `chain/x/auth/keystore.go`, `chain/privval/{hsm_pkcs11_cgo,compromised_denylist}.go`, `packages/crypto/src/`, `packages/identity/src/` (minus burned keys), `packages/protocol/src/`, `packages/storage/src/`, `packages/p2p/src/` (`Noise_XX` + signed bootstrap bundles).
   - **Operator scaffolding:** `scripts/bootstrap-node.ts`, `scripts/volunteer-node.ts`, `nodes/{full,relay,storage,index,community}-node/` (wire to real L1/WAN), `services/api/`, `scripts/payments/kyc-provider.ts` (regulated edge only).
   - **Security/App foundations:** `auth.routes.ts` (`HttpOnly` + `sovra_csrf` + WebAuthn/TOTP/BIP-39), `apps/sovra-mobile/android/app/build.gradle` (API 36 + fail-closed signing/SPKI/Play Integrity), `scripts/storage/sovra-store.ts` (PG16 TLS + RLS v3), `scripts/security/check-compromised-validator-keys.ts`, `apps/sovra-app/` & `apps/sovra-mobile/` UI shells (after rebuilding without burned keys).
8. **Which components require redesign?**  
   - `chain/consensus/`, `chain/p2p/`, `chain/node/`, `chain/store/` → **Rebase onto CometBFT + Cosmos SDK (`IAVL` Merkle `AppHash`, mempool, in-block exec, gas, `chain_id`, `x/upgrade`, `x/gov`).**
   - `chain/x/wasm/` → **Replace stubbed Wazero w/ metered CosmWasm `wasmvm`** (or drop WASM for native audited modules).
   - `packages/messaging/src/chat-engine.ts` → **Upgrade to audited `libsignal` / OpenMLS** (DH ratchet + PCS).
   - `services/transcoder/` → **Real FFmpeg worker pool**; `scripts/routes/live.routes.ts` → **Real LiveKit/mediasoup SFU + Coturn**.
   - `services/search/` → **Persistent Typesense/OpenSearch/pgvector**; `services/moderation-worker/` → **Real ML + PhotoDNA/CSAM + ClamAV**.
   - `scripts/l1-relayer.ts`, `scripts/admin-security.ts` (real crypto multisig), `scripts/routes/explorer.routes.ts`, `scripts/database-engine.ts` → **Stateless PG16 + Redis 7 + real L1 RPC parity**.
9. **What should be removed?**  
   - Hardcoded `4` burned `9bc310b` keys in `multi-party-approval.ts:56-87`, `chain-supervisor.ts:132-135`, `database-engine.ts`, and rebuilt JS bundles (plus authorized `git-filter-repo` purge & `6` compromised `.keystore` deletions).
   - Synthetic Lightning invoices/preimage leak (`enterprise-protocol.routes.ts:1842-1982`), mock IBC heights (`wallet.routes.ts:778-958`), fake `txHash` generators (`studio.routes.ts:278`, `economy.routes.ts:658`), fake `master.m3u8` fallback (`video.routes.ts:747`), fabricated Explorer/Go `/block` payloads, `sovrad` unsigned `transition.json` + mock `CloudHSMBackend` + raw `sign_bytes` + `"sovra-testnet-secret"`.
   - `dynamic-social-state.json` full-file sync writes (`29` `save(true)`), `scripts.view.ts` `370` `localStorage` refs + `'1234'` PIN, legacy plaintext DM fallback, central `hls-secrets.json`, stale inaccurate reports (`SOVRA_PERFORMANCE_AND_SCALABILITY_REPORT.md`), and `215` leaked root temp dirs.
10. **What is the exact implementation sequence before independent testnet?**  
    1. **`P0-01`–`P0-04`** (Go `1.27.5`, scrub burned keys from source/bundles, fix live `admin-security.ts` multisig, remove fake `txHash`/Lightning/IBC/media bypasses).  
    2. **`PROT-01` + `PROT-02` + `PROT-03`** (Rebase Layer A onto CometBFT + Cosmos SDK, port `x/issuance` invariants & fixed atomicity/slashing/`ExportGenesis`, unify `sovra1` pubkey address & `SLIP-0010`).  
    3. **`PROT-04` + `PROT-05` + `PROT-06` + `PROT-07`** (Audited `wasmvm` or native modules, real PKCS#11/TMKMS + wired denylist + TLS `NodeID`/genesis hash, canonical `30T` genesis + `x/gov` `SIP-001/002`, CIDv1 + PoR spec).  
    4. **`NET-01` + `NET-06` + `NET-07`** (CometBFT relayer/explorer, hardened Compose/K8s/Terraform + DNS-free signed bootstrap bundles, live 4+ org WAN testnet + SoftHSM2 + iOS/Android HW verification).

---

## Complete 12-Deliverable Index (Phase 9)

1. [SOVRA_PROTOCOL_FIRST_ARCHITECTURE.md](file:///d:/Sovra/SOVRA_PROTOCOL_FIRST_ARCHITECTURE.md)
2. [SOVRA_THREE_LAYER_SYSTEM_MAP.md](file:///d:/Sovra/SOVRA_THREE_LAYER_SYSTEM_MAP.md)
3. [SOVRA_COMPANY_INDEPENDENCE_MATRIX.md](file:///d:/Sovra/SOVRA_COMPANY_INDEPENDENCE_MATRIX.md)
4. [SOVRA_BLOCKCHAIN_PROTOCOL_GAP_ANALYSIS.md](file:///d:/Sovra/SOVRA_BLOCKCHAIN_PROTOCOL_GAP_ANALYSIS.md)
5. [SOVRA_PRODUCT_DECENTRALIZATION_MATRIX.md](file:///d:/Sovra/SOVRA_PRODUCT_DECENTRALIZATION_MATRIX.md)
6. [SOVRA_COIN_AND_ECONOMIC_ARCHITECTURE.md](file:///d:/Sovra/SOVRA_COIN_AND_ECONOMIC_ARCHITECTURE.md)
7. [SOVRA_INDEPENDENT_OPERATOR_SPECIFICATION.md](file:///d:/Sovra/SOVRA_INDEPENDENT_OPERATOR_SPECIFICATION.md)
8. [SOVRA_COMPETITIVE_PROTOCOL_COMPARISON.md](file:///d:/Sovra/SOVRA_COMPETITIVE_PROTOCOL_COMPARISON.md)
9. [SOVRA_MIGRATION_DEPENDENCY_GRAPH.md](file:///d:/Sovra/SOVRA_MIGRATION_DEPENDENCY_GRAPH.md)
10. [SOVRA_PHASE9_IMPLEMENTATION_BACKLOG.md](file:///d:/Sovra/SOVRA_PHASE9_IMPLEMENTATION_BACKLOG.md)
11. [SOVRA_PROTOCOL_ACCEPTANCE_CRITERIA.md](file:///d:/Sovra/SOVRA_PROTOCOL_ACCEPTANCE_CRITERIA.md)
12. [SOVRA_PHASE9_FINAL_DECISION.md](file:///d:/Sovra/SOVRA_PHASE9_FINAL_DECISION.md)
