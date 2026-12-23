# 13. Sovra — Complete Readiness Scorecard (Part M)

**Scale:** `0` = Missing | `1` = Documentation/design only | `2` = Partially implemented | `3` = Implemented but insufficiently tested | `4` = End-to-end verified in controlled conditions | `5` = Independently verified under realistic adversarial conditions.

> [!CAUTION]
> **Do NOT hide critical failures behind an arithmetic average.** Even one `0.5` or `1.0` in Blockchain Protocol, Security (`RISK-001`), Decentralized Storage, or Infrastructure Independence blocks decentralized mainnet and public financial launch.

---

## 1. Subsystem Readiness Scorecard (All 13 Required Subsystems)

| # | Subsystem | Score (0–5) | Highest Critical Blocker | Core Evidence |
|---|---|---|---|---|
| 1 | **Blockchain Protocol** | **`1.0`** | No prevote/locking, empty blocks, out-of-block `DeliverTx`, flat `AppHash`, stubbed Wazero | `chain/cmd/sovrad/main.go:1048,1291,2062`; `chain/node/app.go:944`; `chain/x/wasm/vm/vm.go:195` |
| 2 | **Sovra Coin (`uSOV`/`SOV`)** | **`1.5`** | Dual-ledger split-brain (TS float vs Go int), address mismatch, fake mints/txHashes, `100T != 30T` genesis | `wallet.routes.ts:128,1329,1774`; `l1-relayer.ts:68,91,159`; `x/issuance/keeper/keeper.go:135` |
| 3 | **Social Network** | **`3.0`** | Centralized monolith only, keyword-only moderation, in-memory search, `370` `localStorage` refs | `social.routes.ts`, `feed.routes.ts`, `services/moderation-worker`, `services/search` |
| 4 | **Video Platform (YouTube)** | **`1.5`** | **Zero `ffmpeg` transcoding**, dummy WHIP/WHEP SDP (`127.0.0.1:9`), in-memory ContentID | `services/transcoder/src/pipeline.ts`; `live.routes.ts:53-94,706`; `studio.routes.ts:83` |
| 5 | **Short Video (Reels)** | **`2.0`** | Real cursor CRUD & UI, **no real video encoding/ML ranker**, central disk storage | `feed.routes.ts:468`; `video.routes.ts:86,691`; `transcoder/src/pipeline.ts` |
| 6 | **Messaging & Calls** | **`2.5`** | **No DH ratchet step (no PCS)**, legacy plaintext `/api/chat/send`, no SFU/self-hosted TURN | `packages/messaging/src/chat-engine.ts:135`; `chat.routes.ts:537`; `webrtc-config.ts` |
| 7 | **Creator Economy** | **`1.5`** | Off-chain DB only, synthetic `txHash` (`studio.routes.ts:278`, `economy.routes.ts:658`), sandbox KYC/fiat | `economy.routes.ts:658,839,1052`; `wallet.routes.ts:2289,2927`; `kyc-provider.ts` |
| 8 | **Decentralized Storage** | **`1.0`** | Single-host `.sovra-storage-dev/`, central `hls-secrets.json`, no external pinning or real PoR | `dev-server.ts:202`; `storage.routes.ts`; `media.routes.ts:48`; `depin.routes.ts:120` |
| 9 | **Identity & Ownership** | **`2.5`** | TS/Go address mismatch, WebAuthn bound to `sovra.network`, in-memory `_socialRecoverySessions` | `auth.routes.ts:1260,1585`; `wallet.routes.ts:128`; `scripts.view.ts:14487` |
| 10 | **Security & Compliance** | **`2.0`** | `RISK-001` open (4 burned keys in root genesis & bundles!), non-crypto admin multisig, Go `1.27.4` vulns, no FIU-IND/194S | `RISK001_PHASE8_ARCHITECTURE_DECISION.md`; `admin-security.ts:175`; `govulncheck` exit `3` |
| 11 | **Scalability & Performance** | **`2.0`** | `29` sync `save(true)` + `140` `*Sync(` calls, SQLite single writer, `p95=3454ms` reg burst, no WAN/soak | `database-engine.ts`; `PHASE8_FULL_REGRESSION_REPORT.md:41`; `PHASE10_LOAD_TEST_RESULTS.json` |
| 12 | **Governance** | **`0.5`** | Zero Go L1 gov txs, 4 burned keys hardcoded in `multi-party-approval.ts`, SIP-001/002 unenforced | `chain/node/types.go:190`; `multi-party-approval.ts:56`; `enterprise-protocol.routes.ts:1285` |
| 13 | **Infrastructure Independence** | **`0.5`** | `0` external attested orgs, all seeds/TURN/RP ID under `sovra.network`, templates unmounted | `bootstrap-seeds.ts:23-76`; `sovra-node.yaml`; `docker-compose.decoupled.yml` |

---

## 2. Maturity Distribution (Honest Summary)
- **Score `0.5`:** `2` subsystems (Governance, Infrastructure Independence)
- **Score `1.0`:** `2` subsystems (Blockchain Protocol, Decentralized Storage)
- **Score `1.5`:** `3` subsystems (Sovra Coin, Video Platform, Creator Economy)
- **Score `2.0`:** `3` subsystems (Short Video, Security & Compliance, Scalability)
- **Score `2.5`:** `2` subsystems (Messaging, Identity)
- **Score `3.0`:** `1` subsystem (Social Network)
- **Score `4.0`–`5.0`:** **`0` subsystems**

**Overall Classification:** **Centralized MVP / Prototype with extensive UI & library scaffolding — NOT Beta-ready for public UGC/money, NOT Testnet-ready for permissionless operation, and NOT Production-ready for Mainnet.**
