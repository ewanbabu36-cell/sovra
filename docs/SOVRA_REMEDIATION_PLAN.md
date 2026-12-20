# SOVRA — Controlled Remediation Plan (Phase 2 Deliverable)

> **Execution Status:** **STOPPED AT END OF PHASE 2 (READ-ONLY).**  
> **Gate Rule:** No source code, database, infrastructure, or Git changes will be performed until the user explicitly reviews this plan and approves **Phase 3 (Controlled Remediation)**.

---

## Prioritized Remediation Order (Phase 3 Execution Roadmap)

### Wave 1 — Stop Immediate Financial Drain, Account Takeover & Auth Bypasses (`P0`)
1. **`VULN-P0-01` (`video.routes.ts:1063-1091`):** Remove unauthenticated `fromDid`/`senderDid` impersonation and `x-sovra-benchmark` bypass (`L1075-1086`); enforce strict `enforceAuth` + `enforceActorOwnership`.
2. **`VULN-P0-02` & `VULN-P0-10` (`auth.routes.ts:220-237, 496-612, 1887-1904`, `database-engine.ts:3786`):** Force all new user registrations and mnemonic restores to `balanceSov = 0` and remove `5.0 SOV` unbacked grants & PoW/IP skips from `passkey/quick-register` and `universal-touch`.
3. **`VULN-P0-03` (`dapp.routes.ts:91-228`):** Require `enforceAuth` on `/publish`, `/launch`, and `/rpc`; enforce `amount > 0` strictly on `wallet:pay`; add HMAC-signed user-bound `launchToken` with explicit UI confirmation; isolate `/bundle` under `Content-Security-Policy: sandbox allow-scripts; default-src 'none'` (or external sandbox subdomain).
4. **`VULN-P0-06` & `VULN-P0-09` (`auth.routes.ts:424-492, 851-879, 994-1298`, `webauthn-engine.ts:289-485`):** Lock `webauthn/register-verify` and `pin/reset-biometric` behind active authenticated session + fresh WebAuthn assertion verified against strict `origin` allowlist, exact `sha256(rpId)` `rpIdHash`, `UV` flag (`0x04`), monotonic `signCount > cred.counter`, and `challenge.did === principal.did`; fix `findUser` method lookup under full guard; require pre-registered guardians with verified Ed25519 signatures for all social recovery paths.
5. **Kill Remaining Production `x-sovra-benchmark` Backdoors (`VULN-P1-06`):** Lock nullifier-clean hooks in `zk.routes.ts:75`, `enterprise-protocol.routes.ts:1680`, and `dev-server.ts` strictly to `(process.env.NODE_ENV === 'test' && process.env.VITEST)`.

### Wave 2 — Remediate Cryptographic, E2EE & Genesis Key Flaws (`P0` / `P3`)
6. **`VULN-P0-04` (`zk.ts:261-405`):** Delete hardcoded toxic-waste constants `RANGE_ALPHA..DELTA` & `RANGE_DELTA_INV`; replace `DEFAULT_RANGE_PROOF_VKEY` with authentic ceremony/Circom Poseidon range circuit verification key and real prover witness computation.
7. **`VULN-P0-05` & `VULN-P3-01` (`pqc.ts:469-812`):** Replace custom ML-KEM-768 & fake-Ed25519 ML-DSA-65 wrappers with audited `@noble/post-quantum` (`ml_kem768` IND-CCA2 & `ml_dsa65` FIPS 204), enforcing canonical 1,952B/3,309B ML-DSA-65 keys/sigs and removing `'sovra-ml-dsa-65-prototype-v1'`.
8. **`VULN-P0-07` (`chat-engine.ts:135`):** Eliminate deterministic `sha256(did0:did1:genesis)` fallback; fail closed unless explicit 32-byte `sharedRootSecret` from X3DH/hybrid-KEM agreement is supplied.
9. **`VULN-P0-08` (`genesis.json:41-76`, `9bc310b615`):** Rotate compromised validator/Security Council keys out of mainnet `genesis.json` (ceremony) and coordinate history purge of historical keys.

### Wave 3 — Close Remaining Auth, Ownership, Ledger, Traversal & XSS Holes (`P1`)
10. **`VULN-P1-01` (`operator.routes.ts:146`):** Enforce `METRICS_BEARER_TOKEN` / admin RBAC on `/metrics` (and add Nginx `deny all`).
11. **`VULN-P1-02`, `VULN-P1-03`, `VULN-P1-04`, `VULN-P1-05`:** Enforce `enforceAuth` + `enforceActorOwnership` across `offline-pay.routes.ts:272`, `trading.routes.ts` (disable prod sandbox fiat deposit), `quadratic.routes.ts`, `wallet.routes.ts:2154` (`claim-seeder-yield`), `agent.routes.ts`, `notes.routes.ts`, `depin.routes.ts`, `wellbeing.routes.ts`, `live.routes.ts`, `chat.routes.ts:305`, and `dev-server.ts` communities/calls; reject all unauthenticated `x-sovra-did` header spoofing (`did:sovra:admin`).
12. **`VULN-P1-07` & `VULN-P1-08` (`wallet.routes.ts`, `database-engine.ts:15192`):** Make AMM swaps, auto-settles, and IBC bridge transfers run inside atomic SQLite `BEGIN IMMEDIATE` transactions with exact asset + fee debits and slippage bounds.
13. **`VULN-P1-09` (`dev-server.ts:5617-5641`):** Lock HLS path resolution to strict `basename` + directory containment + `stat.isFile()`, check post visibility BEFORE file lookup, handle stream errors cleanly, and replace static VIP ticket password.
14. **`VULN-P1-10` (`scripts.view.ts`):** Escape `identifier`, `handle`, `avatarDataUrl`, and validate image URL schemes; convert dangerous `innerHTML` assignments to `.textContent` / DOM builders.
15. **`VULN-P1-11` (`push.routes.ts`):** Require `enforceAuth` + ownership on push routes and pin DNS-validated IP into `http.request` (`lookup`) to close DNS rebinding TOCTOU + `redirect` disablement.
16. **`VULN-P1-12` (`explorer.routes.ts:607`, `services/api/src/controllers/wallet.controller.ts` & `auth.controller.ts`):** Always verify Ed25519 tx signatures cleanly even if RPC is offline; back decoupled `AuthController` and `WalletController` by PostgreSQL/Redis with `0` initial balance.

### Wave 4 — Mobile, P2P / Go L1, Databases, Containers, Rate Limits & CI (`P1` / `P2`)
17. **`VULN-P1-14` & `VULN-P2-07` (Android/iOS):** Add distributor/permission checks on `SovraUnifiedPushReceiver`, validate `autoAnswerCall` against strict regex + JSON quoting, disable `allowFileAccess`/`allowContentAccess` & reject `"null"` origin in `onPermissionRequest`, enable `setUserAuthenticationRequired(true)` in `SovraHardwareKeystore`, freeze build-time SPKI pins + `instanceFollowRedirects = false`, replace `.well-known` `TEAMID` & strip debug cert from prod `assetlinks.json`.
18. **`VULN-P1-13` (TS P2P & Go L1):** Wire `EventValidationPipeline.validate` into `community-node` & `full-node` GossipSub handlers; implement TLS/mTLS & Noise peer authentication on Go `chain/p2p` & `chain/privval`.
19. **`VULN-P1-15`, `VULN-P2-02`, `VULN-P2-08` (Docker/Nginx/DB/CI):** Create root `.dockerignore`, upgrade `Dockerfile.validator` to `golang:1.26-alpine`, lock down exposed `3001`/`26657` ports in `docker-compose.decoupled.yml`, pass `SOVRA_THROTTLE_SECRET` & `SOVRA_BLE_HMAC_SECRET`, enforce PostgreSQL/Redis TLS (`sslmode=verify-full`, `rediss://`) + tighten DB file NTFS/POSIX ACLs (`VULN-P2-06`), strip HTTP port 80 HSTS & `/rpc/`/`'unsafe-inline'` in `nginx.conf`, return `404` on `*.map` in production (`VULN-P2-03`), fix `.github/workflows/production-release.yml` for `pnpm@12.8.1`.
20. **`VULN-P2-01`, `VULN-P2-04`, `VULN-P2-05`:** Include client IP in `adminSecurity.createAdminSession`, add IP-keyed admin brute-force lockout + `authRateLimiter`/`financeRateLimiter` coverage across all auth/PIN/wallet endpoints, resolve `M-02`/`M-03`/`M-04`/`M-05`, and purge legacy static-salt SHA-256 PIN verification fallback.

---

## Verification & Certification Gates (Planned After Phase 3)

- **Phase 4:** Run full security regression suites (`tests/security/`, `tests/audit/`, newly added adversarial regression specs covering all `VULN-P0-*`..`VULN-P2-*`, `pnpm run test`, `pnpm run build`, `pnpm audit`, Go tests if Go SDK active, and live `NODE_ENV=production` adversarial HTTP exploit suite).
- **Phase 5:** Perform independent fresh post-edit verification on every modified file, endpoint, and test (zero unverified claims).
- **Phase 6:** Deliver Final Production Security Certification & Residual Risk Summary cleanly separating Verified vs Environment-Gated items.

---

> **Awaiting explicit user approval before beginning Phase 3 implementation.**
