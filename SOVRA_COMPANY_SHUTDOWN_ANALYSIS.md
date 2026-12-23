# 9. Sovra — Company Shutdown Simulation Analysis (Part I)

**Readiness Rating (Infrastructure Independence):** **`0.5 / 5`**  
**Simulation Scope:** Complete permanent shutdown of all **13** company-controlled components simultaneously (`sovra.network` website, DNS domain, centralized APIs, centralized RPC, monolith backend, cloud DB, media servers, CDN, bootstrap servers, push notifications, auth/WebAuthn RP ID, monitoring, and company-controlled signing infrastructure).

---

## 1. Per-Component Shutdown Impact (13 Infrastructure Dependencies)

| # | Company Component Shut Down | Hardcoded Dependency Evidence | Immediate Failure Effect |
|---|---|---|---|
| 1 | Company Website (`app.sovra.network`) | `deploy/kubernetes/sovra-node.yaml:308-312`; `scripts/routes/route-security.ts:21` | Web/PWA frontend unreachable unless user runs self-hosted `dev-server.ts` / static bundle |
| 2 | Company Domain (`sovra.network`) | `packages/p2p/src/bootstrap-seeds.ts:23-76`; `scripts/webrtc-config.ts:46-58`; `chain/genesis.json:131,135` | **Passkeys/WebAuthn break permanently (RP ID bound!)**; DNS seeds, TURN, KYC redirect, CORS, and TLS certs fail |
| 3 | Centralized APIs (`/api/*`) | `scripts/dev-server.ts` (`39` route files) | Total loss of social, feed, reels, video, chat, marketplace, wallet, admin |
| 4 | Centralized RPC (`:26657`) | `scripts/routes/wallet.routes.ts:16`; `media.routes.ts:16`; `live.routes.ts:24` | Wallet/media token-gate/explorer fall back to stale DB or fail (`RECONCILIATION_REQUIRED`) |
| 5 | Application Backend (`dev-server.ts` / `services/api`) | Single Node.js server | All feeds, auth, DMs, escrow, tipping, and signaling halt |
| 6 | Cloud Database (PostgreSQL / SQLite / Redis) | `scripts/storage/sovra-store.ts`; `database-sqlite.ts` | Total loss of user records, sessions, social graph, posts, off-chain balances, escrow, analytics |
| 7 | Media Servers (`.sovra-storage-dev/` / S3) | `scripts/dev-server.ts:202`; `video.routes.ts:605,720`; `media.routes.ts:48` | All photos, videos, reels, avatars, attachments, and `hls-secrets.json` vanish |
| 8 | CDN | Placeholder NGINX/Caddy (`docker/nginx.conf`, `Caddyfile`) | All edge media & static delivery stops |
| 9 | Bootstrap Servers | `packages/p2p/src/bootstrap-seeds.ts:23-76`; `chain/seeds.txt:8-15`; `sovra-mainnet-node/config.json:14-15` | New P2P nodes cannot discover peers (`seeds: []` in mainnet config; all DNS seeds under `sovra.network`!) |
| 10 | Notification Services (FCM/APNs/VAPID) | `scripts/routes/push.routes.ts:84,118,558` | Background mobile/web push stops (only local SSE works if self-hosted) |
| 11 | Authentication Services | `scripts/routes/auth.routes.ts`; `webauthn-engine.ts` | Logins, registration, TOTP, recovery, and device linking halt completely |
| 12 | Monitoring / Telemetry | `services/api/src/monitoring/` | Alerts, consensus monitor, security event stream stop |
| 13 | Company-Controlled Signing Infra | `chain/genesis.json:125-132` (`1` single validator, `power:100`, dev keystore) | **Single validator halts block production immediately** (no BFT quorum; company holds `100%` power or `0` external attested orgs exist!) |

---

## 2. Ecosystem Capability Survival Matrix (Strict 4-Class Taxonomy)

| Ecosystem Capability | Classification | Justification |
|---|---|---|
| **L1 Consensus & Block Production** | **4. Completely unavailable** | Today: `0` external attested validators; root genesis has `1` validator (`power:100`), `sovra-mainnet-node/genesis.json` fails `InitGenesis` (`100T != 30T`), empty blocks diverge followers. *(Even with 4 external orgs, requires DNS-free IP/Tor seeds + fixed BFT.)* |
| **Wallet Transfers (Go L1 CLI, if pre-synced)** | **3. Company-dependent** *(4 if genesis/node dies)* | Offline `sovrad tx` exists, **but** TS wallet address (`sha256(did)[:38]`) mismatches Go (`sha256(pubkey)[:20]`), TS balances are off-chain, and no independent mainnet cluster exists. |
| **P2P Messaging (`packages/p2p` standalone lib)** | **2. Partially independent** *(app UX = 4)* | Standalone `packages/p2p/` has real `Noise_XX` + QR discovery (`qr-discovery.ts`) + LAN mDNS potential, **but** actual chat app routes through centralized `/api/chat/*` + `/api/mailbox/*` + `sovra.network` bootstrap seeds. |
| **Social Feed, Posts, Profiles, Groups, Pages** | **4. Completely unavailable** | 100% backed by centralized monolith + SQLite/PG; zero live federation (ActivityPub/ATProto/Nostr relay). |
| **Video Streaming (Watch) & Shorts (Reels)** | **4. Completely unavailable** | 100% stored on central disk + central `hls-secrets.json`; zero live third-party BitSwap/IPFS pinners. |
| **Voice & Video Calls (WebRTC)** | **3. Company-dependent** *(LAN-only 1:1 theoretically possible w/ custom signaling)* | Signaling (`call.routes.ts`), TURN (`turn-*.sovra.network`), and default STUN (`google.com`/`cloudflare.com`) require external servers. |
| **Creator Economy, Tips, Marketplace, Payouts** | **4. Completely unavailable** | 100% off-chain TS DB balances, escrow, KYC, and sandbox fiat rails. |
| **Decentralized Storage** | **4. Completely unavailable** | Single-node `storageDaemon`; zero external incentivized pinners or on-chain PoR. |
| **Identity & Login (Passkeys / TOTP / Handles)** | **4. Completely unavailable** | DB-backed sessions + WebAuthn RP ID locked to `sovra.network`. Only raw offline BIP-39 phrase survives (and isn't mapped to Go L1 accounts!). |
| **Search, Recommendations & Content Moderation** | **4. Completely unavailable** | In-memory search worker + monolith heuristics + keyword moderation worker. |

---

## 3. Verdict: Can Sovra Survive Company Shutdown Today?

**NO.** Under complete shutdown of `sovra.network` and company infrastructure, **virtually 100% of the live user-facing ecosystem stops immediately**, and the underlying L1 protocol is **not yet capable of autonomous multi-party operation**.
