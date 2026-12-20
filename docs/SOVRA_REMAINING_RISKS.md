# SOVRA — Remaining Risks, Deferred Items & Unverified Boundaries

> **Audit Target:** `D:\Sovra` (`main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6` + Waves 1–4 remediation)  
> **Assessment Date:** 2026-12-07

---

## 1. Operational & Cryptographic Go-Live Blockers

| Risk ID | Severity | Component | Risk Description & Required Action |
| :--- | :--- | :--- | :--- |
| `RISK-01` (`VULN-P0-08`) | **Critical (`P0` Governance / Git)** | Git History `9bc310b615` & Production Validator Keys | While mainnet [genesis.json](file:///D:/Sovra/chain/sovra-mainnet-node/genesis.json#L40-L93) keys were rotated in Wave 2, historical keys remain reachable in Git history (`chain/mytestnet/node0..4/validator*.key.json`). Coordinate an operator `git filter-repo` history purge before public mirror release, and conduct an offline HSM genesis key ceremony for real production funds/consensus. |
| `RISK-02` (`SUSP-01`) | **High (`P1` Infra)** | Live Docker / Postgres / Redis / Nginx Stack | `docker`, `psql`, `redis-cli`, and `kubectl` were absent on this host. Container compose hardening, `sslmode=require`/`verify-full` TLS handshakes, Redis `rediss://`, and Nginx TLS termination are **`NOT VERIFIED`** against running daemons and must be smoke-tested in staging prior to DNS cutover. |
| `RISK-03` (`VULN-P1-12` Residual) | **High (`P1` Horizontal Scaling)** | [wallet.controller.ts](file:///D:/Sovra/services/api/src/controllers/wallet.controller.ts), [auth.controller.ts](file:///D:/Sovra/services/api/src/controllers/auth.controller.ts) | Standalone `services/api` enforces `401` auth and initializes new DIDs to `0.0` SOV, but still backs balances and `activeSessions` with per-process in-memory `Map`s. Multi-replica deployments behind a load balancer must back both controllers with PostgreSQL + Redis (`SharedSecurityStore`) or route traffic through the primary SQLite/Postgres node engine. |

---

## 2. Medium & Low Deferred Defects (`Open`)

| Finding Ref | Severity | Exact Location | Details & Mitigation Needed |
| :--- | :--- | :--- | :--- |
| `VULN-P1-13` (Transport Encryption) | **Medium/High** | [peer.go](file:///D:/Sovra/chain/p2p/peer.go), [remote.go](file:///D:/Sovra/chain/privval/remote.go), [signer_server.go](file:///D:/Sovra/chain/privval/signer_server.go) | Bound limits (`4MB` P2P / `256KB` PrivVal), pre-handshake rejection, `ChainID`/`MaxPeers`, and constant-time HMAC `SOVRA_PRIVVAL_AUTH_TOKEN` authentication are active, **but** wire frames remain plaintext JSON TCP unless tunnelled over mTLS/WireGuard/private VPC. Never expose remote PrivVal sockets over public networks. |
| `VULN-P2-04` (`M-02`, `M-04`, `M-05`) | **Medium** | [chat.routes.ts](file:///D:/Sovra/scripts/routes/chat.routes.ts), [wallet.routes.ts](file:///D:/Sovra/scripts/routes/wallet.routes.ts), [database-engine.ts](file:///D:/Sovra/scripts/database-engine.ts) | Sub-item `M-03` (`ANALYST` RBAC reads) passed `18/18` in `rbac-role-resource-matrix.test.ts`; however, `M-02` (single-pass URL decoding on `%3A`-encoded `threadId`), `M-04` (requiring client UUID idempotency keys rather than `Date.now()` fallbacks on fiat payouts), and `M-05` (eliminating redundant synchronous `load(true)` calls on hot paths) remain **`OPEN / DEFERRED`**. |
| `VULN-P2-07` (Keystore Auth & `.well-known` Defaults) | **Medium** | [SovraHardwareKeystore.kt](file:///D:/Sovra/apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/security/SovraHardwareKeystore.kt), [apple-app-site-association](file:///D:/Sovra/public/.well-known/apple-app-site-association), [assetlinks.json](file:///D:/Sovra/public/.well-known/assetlinks.json) | `SovraHttpBridge.kt` & `MainActivity.kt` & `SovraUnifiedPushReceiver.kt` were hardened and compile-verified, while `.setUserAuthenticationRequired(true)` in `SovraHardwareKeystore.kt` remains deferred pending BiometricPrompt crypto-object wiring on physical Android devices. Production hosts must set `SOVRA_APPLE_TEAM_ID` and `SOVRA_ANDROID_CERT_SHA256` to override static fallback manifest placeholders. |
| Root `tsc --noEmit` Pre-Existing Drift | **Low / Tooling** | [tsconfig.json](file:///D:/Sovra/tsconfig.json), [database-engine.ts](file:///D:/Sovra/scripts/database-engine.ts) | Workspace package configs pass `tsc --noEmit` with exit `0`, whereas root `tsconfig.json` exits `2` on legacy `exactOptionalPropertyTypes` and `.ts` import-extension checks across pre-existing test/monolith code (Node `--experimental-strip-types` and `vitest` execute cleanly). |
| Legacy Pre-Hardening Test Expectations | **Low / Test Maintenance** | [phase7-governance-e2ee-adversarial.test.ts](file:///D:/Sovra/tests/security/phase7-governance-e2ee-adversarial.test.ts), [phase16-sanitization-quarantine.test.ts](file:///D:/Sovra/tests/security/phase16-sanitization-quarantine.test.ts), [wallet_gateway_decoupling.test.ts](file:///D:/Sovra/tests/security/wallet_gateway_decoupling.test.ts), [chat-engine.test.ts](file:///D:/Sovra/packages/messaging/test/chat-engine.test.ts), [cloud-deployment-artifacts.test.ts](file:///D:/Sovra/tests/reliability/cloud-deployment-artifacts.test.ts) | Several legacy suites still assert pre-remediation behavior (e.g., server-side E2EE fallback, `EXPERIMENTAL_PROTOTYPE_QUARANTINED` PQC status, plaintext `validator-0.key.json`, `"3001:3001"` public Compose binding, unauthenticated WHIP/Spaces/Tips calls, or deterministic DID keys). They were intentionally kept un-weakened and documented honestly rather than deleting assertions. |

---

## 3. Unverified Runtime Targets (`NOT VERIFIED`)

- **Android Physical Hardware & Play Integrity Runtime (`adb`):** Tested Kotlin compilation (`compileDebugKotlin` exit `0`), NOT runtime UI, Intents, Keystore, or release APK signing on an emulator/device.
- **External 4-Node Multi-Validator L1 Federation Cluster (`26657/26667/26756`):** Go unit tests and single-host `sovrad.exe` Explorer E2E (`15/15`) passed; standalone 4-node failover/recovery cluster tests could not connect cleanly (`ECONNREFUSED`).
- **Cloudflare / Managed WAF & Multi-Region DNS Failover:** Not present locally (`NOT VERIFIED`).
