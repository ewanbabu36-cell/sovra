# SOVRA — Application Component Inventory (Phase 0)

> **Scope:** Complete observed inventory of Sovra monorepo workspaces, runtime entrypoints, route modules, client/mobile applications, blockchain nodes, and infrastructure files in `D:\Sovra`.

---

## 1. Core API & Monolithic Gateway (`scripts/`)

- **Primary HTTP/HTTPS Gateway & P2P Monolith:** [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts) (`10,659` lines)
- **Persistence & Security Engines:**
  - [database-engine.ts](file:///D:/Sovra/scripts/database-engine.ts) (`21,360` lines — unified JSON/SQLite state adapter, ledger, throttle secrets, MPC/E2EE state)
  - [database-sqlite.ts](file:///D:/Sovra/scripts/database-sqlite.ts) (SQLite WAL transactional ledger & settlement intents)
  - [database-moderation.ts](file:///D:/Sovra/scripts/database-moderation.ts) (moderation & appeals queries)
  - [database-migrations.ts](file:///D:/Sovra/scripts/database-migrations.ts) (SQLite schema migrations)
  - [webauthn-engine.ts](file:///D:/Sovra/scripts/webauthn-engine.ts) (`486` lines — WebAuthn attestation/assertion validation)
  - [admin-security.ts](file:///D:/Sovra/scripts/admin-security.ts), [admin-console.ts](file:///D:/Sovra/scripts/admin-console.ts), [env-validator.ts](file:///D:/Sovra/scripts/env-validator.ts), [ble-mesh-engine.ts](file:///D:/Sovra/scripts/ble-mesh-engine.ts), [trading-engine.ts](file:///D:/Sovra/scripts/trading-engine.ts), [risk-management-engine.ts](file:///D:/Sovra/scripts/risk-management-engine.ts), [l1-relayer.ts](file:///D:/Sovra/scripts/l1-relayer.ts)
- **Modular Route Controllers (`37` files in `scripts/routes/`):**
  `admin-console.routes.ts`, `admin_features.routes.ts`, `agent.routes.ts`, `ai.routes.ts`, `auth.routes.ts`, `call.routes.ts`, `chat.routes.ts`, `contacts.routes.ts`, `dapp.routes.ts`, `depin.routes.ts`, `economy.routes.ts`, `enterprise-protocol.routes.ts`, `explorer.routes.ts`, `feed.routes.ts`, `jury-moderation.routes.ts`, `live.routes.ts`, `marketplace.routes.ts`, `media.routes.ts`, `media_player.routes.ts`, `notes.routes.ts`, `offline-pay.routes.ts`, `operator.routes.ts`, `push.routes.ts`, `quadratic.routes.ts`, `referral.routes.ts`, `route-security.ts`, `security-canary.routes.ts`, `social.routes.ts`, `spaces.routes.ts`, `storage.routes.ts`, `studio.routes.ts`, `trading.routes.ts`, `video.routes.ts`, `wallet.routes.ts`, `webrtc.routes.ts`, `wellbeing.routes.ts`, `zk.routes.ts`
- **HTML / Client JS Views (`5` files in `scripts/views/`):**
  `index.view.ts`, `layout.view.ts`, `scripts.view.ts`, `styles.view.ts`, `view-helpers.ts`

---

## 2. Monorepo Packages (`packages/*` — 11 Packages)

| Package | Responsibility & Key Files Verified |
| :--- | :--- |
| `packages/ai` | Edge/AI processing utilities |
| `packages/crypto` | Cryptographic primitives ([primitives.ts](file:///D:/Sovra/packages/crypto/src/primitives.ts)), PQC ([pqc.ts](file:///D:/Sovra/packages/crypto/src/pqc.ts)), Groth16 ZK ([zk.ts](file:///D:/Sovra/packages/crypto/src/zk.ts)), 2-of-3 MPC ([mpc.ts](file:///D:/Sovra/packages/crypto/src/mpc.ts)), L1 wallet signing ([wallet.ts](file:///D:/Sovra/packages/crypto/src/wallet.ts)) |
| `packages/identity` | DID model, admin RBAC ([admin.ts](file:///D:/Sovra/packages/identity/src/admin.ts)), passkey vault ([passkey.ts](file:///D:/Sovra/packages/identity/src/passkey.ts)), key rotation ([rotation.ts](file:///D:/Sovra/packages/identity/src/rotation.ts)), revocation ([revocation.ts](file:///D:/Sovra/packages/identity/src/revocation.ts)), delegation ([delegation.ts](file:///D:/Sovra/packages/identity/src/delegation.ts)), recovery ([recovery.ts](file:///D:/Sovra/packages/identity/src/recovery.ts)), governance |
| `packages/messaging` | E2EE Double Ratchet ([chat-engine.ts](file:///D:/Sovra/packages/messaging/src/chat-engine.ts)), BLE BitChat mesh ([bitchat-mesh.ts](file:///D:/Sovra/packages/messaging/src/bitchat-mesh.ts)), Blind Push Relay |
| `packages/moderation` | Content moderation rules |
| `packages/p2p` | P2P validation pipeline ([validation.ts](file:///D:/Sovra/packages/p2p/src/validation.ts)), libp2p node ([index.ts](file:///D:/Sovra/packages/p2p/src/index.ts)) |
| `packages/protocol` | Protocol state, authorization, CRDTs, SQLite node schema ([node-db.ts](file:///D:/Sovra/packages/protocol/src/node-db.ts)) |
| `packages/shared` | Shared utilities & types |
| `packages/social` | Social graph models |
| `packages/storage` | Content-addressed storage abstractions |
| `packages/ui` | Shared UI components |

---

## 3. Decoupled Services & Federation Nodes (`services/*`, `nodes/*`)

- **Services (`4`):**
  - `services/api`: Decoupled API server ([server.ts](file:///D:/Sovra/services/api/src/server.ts), [routes/index.ts](file:///D:/Sovra/services/api/src/routes/index.ts), [auth.middleware.ts](file:///D:/Sovra/services/api/src/middleware/auth.middleware.ts), [security.middleware.ts](file:///D:/Sovra/services/api/src/middleware/security.middleware.ts), [shared-security-store.ts](file:///D:/Sovra/services/api/src/storage/shared-security-store.ts))
  - `services/moderation-worker`
  - `services/search`
  - `services/transcoder`
- **Nodes (`5`):**
  - `nodes/community-node` ([index.ts](file:///D:/Sovra/nodes/community-node/src/index.ts))
  - `nodes/full-node` ([index.ts](file:///D:/Sovra/nodes/full-node/src/index.ts))
  - `nodes/index-node`
  - `nodes/relay-node`
  - `nodes/storage-node`

---

## 4. Client & Mobile Applications (`apps/*` — 5 Apps)

| App | Platform / Purpose | Key Files Inspected |
| :--- | :--- | :--- |
| `apps/sovra-app` | Web PWA bundle (`dist/bundle.js`, `221,311` bytes; UI surface modules) | [SovraProfileSurface.ts](file:///D:/Sovra/apps/sovra-app/src/ui/sovra-identity-discovery/SovraProfileSurface.ts) |
| `apps/sovra-admin` | Product B RBAC types & admin scaffolding | [rbac.ts](file:///D:/Sovra/apps/sovra-admin/src/rbac.ts) |
| `apps/sovra-mobile` | Hybrid Capacitor + Kotlin Android + iOS WebView app (`dist/bundle.js` `767,889` B) | [AndroidManifest.xml](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/AndroidManifest.xml), [MainActivity.kt](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/MainActivity.kt), [SovraUnifiedPushReceiver.kt](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/push/SovraUnifiedPushReceiver.kt), [SovraHardwareKeystore.kt](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/security/SovraHardwareKeystore.kt), [SovraHttpBridge.kt](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/net/SovraHttpBridge.kt), [Info.plist](file:///D:/Sovra/apps/sovra-mobile/ios/SovraMobile/Info.plist) |
| `apps/ios` | Capacitor iOS wrapper | [capacitor.config.json](file:///D:/Sovra/apps/ios/App/App/capacitor.config.json) |
| `apps/twa` | Android Trusted Web Activity manifest | [twa-manifest.json](file:///D:/Sovra/apps/twa/twa-manifest.json) |

---

## 5. Layer-1 Go Blockchain (`chain/`) & Infrastructure (`docker/`, `deploy/`, `.github/`)

- **Layer-1 Node (`chain/`, Go `1.26.0`):** [engine.go](file:///D:/Sovra/chain/consensus/engine.go), [verifier.go](file:///D:/Sovra/chain/consensus/verifier.go), [switch.go](file:///D:/Sovra/chain/p2p/switch.go), [peer.go](file:///D:/Sovra/chain/p2p/peer.go), [remote.go](file:///D:/Sovra/chain/privval/remote.go), [signer_server.go](file:///D:/Sovra/chain/privval/signer_server.go), [genesis.json](file:///D:/Sovra/chain/sovra-mainnet-node/genesis.json).
- **Deployment & CI/CD:** `docker/` (`13` files incl. [nginx.conf](file:///D:/Sovra/docker/nginx.conf), [Caddyfile](file:///D:/Sovra/docker/Caddyfile), [docker-compose.production.yml](file:///D:/Sovra/docker/docker-compose.production.yml), [docker-compose.decoupled.yml](file:///D:/Sovra/docker/docker-compose.decoupled.yml), [Dockerfile.validator](file:///D:/Sovra/docker/Dockerfile.validator)), `deploy/` (`4` files), `.github/workflows/` ([ci.yml](file:///D:/Sovra/.github/workflows/ci.yml), [production-release.yml](file:///D:/Sovra/.github/workflows/production-release.yml), [mobile-release.yml](file:///D:/Sovra/.github/workflows/mobile-release.yml)), and deep links ([assetlinks.json](file:///D:/Sovra/public/.well-known/assetlinks.json), [apple-app-site-association](file:///D:/Sovra/public/.well-known/apple-app-site-association)).
- **Security Test Suites:** `59` files in `tests/security/`, `3` files in `tests/audit/`.
