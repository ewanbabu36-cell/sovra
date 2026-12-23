# 14. Sovra — Master Register of Missing Features & Defects

**Audit Date:** 2026-12-20 | Consolidated directly from source evidence across Audits 1–13 (no duplicates hidden, zero severity downgraded).

---

## 1. Critical Defects (Stop-Ship — P0)

| ID | Subsystem | Exact Source & Function | Defect Summary | Required Remediation |
|---|---|---|---|---|
| `DEF-01` | Consensus / L1 | `chain/cmd/sovrad/main.go:1048,1291,2062` | Empty blocks (`TxCount: 0`), no prevote/locking, out-of-block `DeliverTx` causing permanent follower divergence. | Adopt CometBFT (or full 2-phase BFT) + mempool + in-block execution post-commit. |
| `DEF-02` | State Root | `chain/node/app.go:944-967` | `AppHash` hashes only `height:supply:minted:burned` (excludes accounts, nonces, vesting, WASM). | Deterministic Merkle/IAVL/SMT state tree computed after `BeginBlock`+txs+`EndBlock`. |
| `DEF-03` | Genesis & `RISK-001` | `chain/genesis.json:42-78`; `chain/sovra-mainnet-node/genesis.json`; `multi-party-approval.ts:56-87`; `bundle.js` | Root genesis has 4 burned keys, `power:100`, `max_gas:"-1"`. `sovra-mainnet-node/genesis.json` crashes `InitGenesis` (`100T != 30T`). Burned keys compiled into web & mobile JS bundles! | Offline 4-org FIPS 140-3 HSM genesis ceremony (`30T`), remove burned keys from source/bundles, wire denylist, authorized `git-filter-repo` purge. |
| `DEF-04` | Dual-Ledger & Address Split | `wallet.routes.ts:128,1329,1774`; `l1-relayer.ts:68,91,159`; `x/auth/keeper.go:54` | TS `sha256(did)[:38]` float vs Go `sha256(pubkey)[:20]` int `uSOV`. Broken relayer (`GET /broadcast_tx_commit`, `MsgReconcileTransfer`, missing `/tx?hash=`). | Unify pubkey address derivation, make L1 authoritative, rewrite relayer schema. |
| `DEF-05` | Smart Contracts | `chain/x/wasm/vm/vm.go:39-299`; `swap.go:769` | Broken Wazero host imports (`db_write` stores int ptrs), 0-arg calls, zero gas metering, hardcoded Go interceptors, cross-contract storage overwrite in `swap.go`. | Integrate real `wasmvm` w/ gas metering & prefix isolation (or remove WASM claims). |
| `DEF-06` | Fake Bridges | `enterprise-protocol.routes.ts:1842-2335`; `wallet.routes.ts:778-958` | Synthetic Lightning credits (leaks preimage outside prod at `L1880`), hardcoded IBC heights, unverified EVM/Solana receipt logs, ephemeral `Map`s. | Delete synthetic credits; enforce verified BOLT-11/HTLC, on-chain escrow & log checks. |
| `DEF-07` | Replay & Unsigned Transitions | `chain/node/types.go:61`; `main.go:974,1627,1691` | Missing `chain_id` in `GetSignBytes()`; unsigned `transition.json` loaded; `/consensus/transition` omits validator set from signed digest. | Add `chain_id` to sign bytes; delete unsigned `transition.json`; sign full transition payload on-chain. |
| `DEF-08` | Admin Multisig Auth | `scripts/admin-security.ts:153-270`; `admin-console.routes.ts:690` | Live `/api/admin/multisig/*` verifies only non-empty strings (zero crypto sigs!); single-admin circuit-breaker toggle bypass; no execute route. | Real WebAuthn/Ed25519 verification, threshold floor, council pubkey check, remove single-admin bypass. |
| `DEF-09` | Video Transcoder | `services/transcoder/src/pipeline.ts:60-176` | Zero `ffmpeg`; slices raw bytes or hashes metadata strings into fake HLS playlists/CIDs. | Real FFmpeg worker fleet generating H.264/AAC ABR HLS/DASH + thumbnails. |
| `DEF-10` | Live Streaming | `scripts/routes/live.routes.ts:53-94,706-836` | WHIP/WHEP returns dummy SDP on `127.0.0.1:9` (discard port); zero SFU / RTMP ingest / RTP fan-out. | Deploy LiveKit / mediasoup SFU + RTMP/SRT-to-HLS ingest. |
| `DEF-11` | Moderation / CSAM | `services/moderation-worker/src/index.ts:41-200` | Keyword list + 3 dummy hashes (`deadbeef...`, `bad00000...`, `11112222...`); zero ML/NSFW/CSAM. | Integrate real ML safety classifier + PhotoDNA/CSAM hash API + human review SLAs. |
| `DEF-12` | Fake `txHash` & Rewards | `studio.routes.ts:278`; `economy.routes.ts:658,839,1052`; `depin.routes.ts:120` | Synthetic `txHash`, client-supplied `porFailed`/`rewardSov`/`bytesRelayed`, weak vesting registration auth. | Eliminate synthetic hashes; require cryptographic PoR/bandwidth proofs & admin auth on vesting. |
| `DEF-13` | KYC / Fiat / Regulatory | `wallet.routes.ts:2289,2927`; `kyc-provider.ts` | Sandbox-only fiat/KYC (`sandbox_auto_verifier`), no FIU-IND registration, no Section 194S 1% TDS remittance, no legal sign-off (`RISK-008`). | Provision licensed PSP + KYC vendors, FIU-IND registration, automated 194S TDS, counsel sign-off. |

---

## 2. High Defects (P1)

| ID | Subsystem | Exact Source & Function | Defect Summary |
|---|---|---|---|
| `DEF-14` | Go P2P Security | `chain/p2p/tls.go:68`; `switch.go:96,339,460,486` | `tls.RequireAnyClientCert` unbound to `NodeID`, silent plaintext fallback, no genesis hash check, unbounded PEX dial DoS, uncapped `BlockRequest`. |
| `DEF-15` | Go HSM & Signer | `main.go:3054`; `privval/signer_server.go:259`; `local.go:9` | `sovrad signer start` calls mock `CloudHSMBackend`; `sign_bytes` bypasses high-water mark; local HWM is in-memory; default passphrase `"sovra-testnet-secret"`. |
| `DEF-16` | Go Atomicity | `store/store.go:412`; `app.go:225,303,1253` | `CacheStore.Iterator` skips buffered writes; mint/burn closures bypass cache wrap; `BeginBlocker` drops skipped days; `SlashValidator` unwired/buggy. |
| `DEF-17` | E2EE Ratchet | `packages/messaging/src/chat-engine.ts:135`; `chat.routes.ts:537` | No per-turn DH ratchet step (missing PCS/break-in recovery); legacy plaintext route open on `/api/chat/send`; no Key Transparency log. |
| `DEF-18` | Media Auth Bypass | `scripts/routes/media.routes.ts:35-42,106,251-257` | Trusts unauthenticated `?address=`/`?did=`, fabricates metadata on unknown media IDs, centralized `hls-secrets.json`. |
| `DEF-19` | Supply Chain (`RISK-005`) | `govulncheck ./...` (`go1.27.4`) | 4 reachable Go stdlib vulnerabilities (`GO-2026-7052/7051/7049/7038`) fixed in `go1.27.5`. |
| `DEF-20` | Storage & ContentID | `dev-server.ts:202`; `studio.routes.ts:83` | Single-host local disk storage; zero external IPFS/Filecoin/Arweave pinning; in-memory string-based ContentID; no DMCA workflow. |
| `DEF-21` | Volatile Core State | `auth.routes.ts:1260`; `services/search/src/index.ts`; `video.routes.ts:574` | `_socialRecoverySessions`, `deviceLinkTickets`, `activeResumableUploads`, `activeChallenges`, search index, and `copyrightFingerprintRegistry` stored in RAM. |
| `DEF-22` | Infra Templates (`RISK-002`) | `docker-compose.decoupled.yml`, `sovra-node.yaml`, `infra/terraform/...` | Placeholder `@sha256:` image digests, zero genesis mounts, HTTP RPC in Compose, missing K8s `NetworkPolicy` egress, Terraform `0.0.0.0/0` SSH CIDR. |
| `DEF-23` | Hardware Gates (`RISK-003`) | `scripts/infra/test-softhsm2-pkcs11.sh`, Android/iOS native | SoftHSM2 PKCS#11, physical FIPS HSM, iOS Xcode/App Attest, and physical Android hardware tests unexecuted. |
| `DEF-24` | Governance Routes | `enterprise-protocol.routes.ts:1285-1430` | DAO routes skip SIP-001 (5% cap), SIP-002 (30d gate), Ed25519 vote signatures, and ZK proof verification; `multi-party-approval.ts` uncalled. |

---

## 3. Medium / Low Defects (P2–P3)
- `DEF-25` (**MED**, `RISK-004`): `scripts/views/scripts.view.ts` retains **`370` `localStorage` refs** + plaintext `sovra_lock_pin` (default `'1234'`).
- `DEF-26` (**MED**, `P8-PERF-001`): `29` `this.save(true)` + `140` `*Sync(` calls; SQLite single-writer; `scrypt` burst `p95=3454ms` > `2500ms` on 2C host.
- `DEF-27` (**MED**): Explorer (`explorer.routes.ts:228-262`) & Go `/block` (`main.go:1452`) synthesize fake blocks/hashes when missing; `ExportGenesis` incomplete; `SovraLightClient` incompatible with Go.
- `DEF-28` (**MED**): Stale/inaccurate internal reports (`SOVRA_PERFORMANCE_AND_SCALABILITY_REPORT.md` Grade A `94.8%`; `RISK001_ROOT_GENESIS_DISCREPANCY_REPORT.md` `max_gas` claim).
- `DEF-29` (**LOW**, `RISK-006`): No ClamAV / antivirus upload scanning sidecar.
- `DEF-30` (**LOW**, `RISK-007` / hygiene): `1,002` ESLint `no-console` warnings + `215` leaked temp dirs in `D:\Sovra\` root.
- **Missing Features vs Ecosystem Vision:** ActivityPub/ATProto/Nostr federation, real ad-auction & rev-share clearinghouse, multi-clip Reels editor + licensed music library, AR filters/duet/stitch, auto-captions (Whisper/ASR), group video SFU, DRM (Widevine/FairPlay), real Proof-of-Personhood/Sybil resistance, multi-role Business Pages Manager, formal DMCA/counter-notice portal, on-chain dispute arbitration.
