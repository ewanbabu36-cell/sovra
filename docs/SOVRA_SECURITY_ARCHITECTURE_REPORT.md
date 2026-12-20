# SOVRA — Security Architecture Report (Phase 2)

> **Scope:** End-to-end trust boundaries, identity & session model, monetary ledger boundaries, cryptography boundaries, P2P / Go L1 mesh, mobile WebView bridges, and container perimeter.

---

## 1. System Topology & Architectural Split

Sovra currently operates a **dual backend architecture** alongside P2P nodes and a Go Layer-1 consensus chain:
1. **Monolithic Node Gateway (`scripts/dev-server.ts`, `10,659` lines + `37` modules in `scripts/routes/`):** Serves Product A (`/` Web UI + client bundle + REST/SSE), Product B (`/admin` Ops Console), P2P libp2p TCP (`4001`), JSON/SQLite state (`.sovra-storage-*`), and optional Go L1 RPC proxy.
2. **Decoupled Microservices (`services/api` + workers + `docker-compose.decoupled.yml`):** Designed for stateless horizontal scaling backed by PostgreSQL 16 + Redis 7, plus `moderation-worker`, `search`, `transcoder`, and `storage-node`. **Gap:** Several controllers inside `services/api/src/controllers/` (`AuthController.activeSessions`, `WalletController.balances`) still keep critical mutable security & balance state in **process-local JS `Map`s** rather than Redis/PostgreSQL!

```
[ Browser / Android WebView / iOS App ]
                 |  HTTPS / WSS
                 v
   [ Edge Proxy: Caddy / Nginx ]  <-- Gaps: Nginx port 80 HSTS, /metrics open, /rpc/ broadcast exposed
                 |
        +--------+--------+
        |                 |
        v                 v
[ Monolith dev-server ]  [ services/api ]  <-- Auth bypasses in 37 routes/ + in-memory wallet Map (500 SOV)
        |                 |
        +---- SQLite -----+---- PostgreSQL/Redis (No TLS enforced on PoolCtor / IORedis)
        |
        +----> Go L1 (CometBFT :26657, privval TCP unencrypted, P2P JSON unauthenticated, 4-of-5 genesis keys in Git)
        +----> TS P2P Nodes (GossipSub handlers parse raw JSON without calling validation pipeline)
```

---

## 2. Trust Boundary Failures Observed

1. **Ingress Authentication Boundary:** Inconsistent enforcement across `scripts/routes/`. Critical endpoints trust raw unauthenticated request fields (`fromDid`, `userDid`, `ownerDid`, `creatorDid`), raw headers (`x-sovra-did: did:sovra:admin`), or debug/benchmark headers (`x-sovra-benchmark: true`) in `NODE_ENV=production`.
2. **Client-Origin Isolation Boundary:** `/api/dapps/:id/bundle` serves untrusted user-published `entryHtml` from the **same origin** as Sovra's primary app without `Content-Security-Policy: sandbox` or a separate subdomain, and `scripts/views/scripts.view.ts` injects unescaped user fields into `.innerHTML`.
3. **Monetary Solvency Boundary:** Constitutional `100,000,000` SOV cap is bypassed on user registration via client-controlled `balanceSov` (`50,000` SOV verified live), via negative-amount DApp `wallet:pay` (`-1000` verified live), via unauthenticated trading fiat minting, and via decoupled `WalletController`'s default `500.0` SOV grant per DID.
4. **Cryptographic Root-of-Trust Boundary:**
   - Hardcoded Groth16 trapdoor constants (`RANGE_ALPHA..DELTA`) break ZK range proof soundness.
   - Fake ML-DSA-65 signs with classical Ed25519 while advertising FIPS 204 quantum resistance.
   - E2EE `DoubleRatchetChatEngine` derives keys from public peer DIDs whenever `sharedRootSecret` is omitted.
   - 4-of-5 mainnet Security Council genesis keys remain compromised from historical commit `9bc310b615`.
5. **Android Native-to-WebView Boundary:** Exported `SovraUnifiedPushReceiver` without permission and unescaped Intent extra `autoAnswerCall` injected directly into `webView.evaluateJavascript(...)` expose the WebView security boundary to co-located malicious apps.
6. **Node-to-Node & Validator Boundary:** Go `chain/p2p` uses plaintext JSON without peer authentication; `chain/privval` exposes unencrypted/unauthenticated TCP signing; TS GossipSub nodes omit `EventValidationPipeline.validate`.

---

## 3. Security Controls Verified Present & Sound

- Production CSP in [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts) generates per-response cryptographic nonces (`script-src 'self' 'nonce-...' blob:`).
- Cross-origin preflight (`OPTIONS`) against evil origins returns `403` with `Access-Control-Allow-Origin: null`.
- SQLite core ledger settlement methods (`createSettlementIntent`, `commitSettlementIntent`, `failAndRefundSettlementIntent`) in [database-sqlite.ts](file:///D:/Sovra/scripts/database-sqlite.ts#L7321-L7585) use atomic `BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK`.
- Groth16 BN254 bilinear pairing check (`DEFAULT_SEMAPHORE_HUMANITY_VKEY` in [zk.ts](file:///D:/Sovra/packages/crypto/src/zk.ts#L146-L239)) executes real BN254 pairing arithmetic (`verifyGroth16Proof`).
- Startup environment validation ([env-validator.ts](file:///D:/Sovra/scripts/env-validator.ts)) enforces CSPRNG `SOVRA_THROTTLE_SECRET` and `SOVRA_BLE_HMAC_SECRET` fail-closed in production.
