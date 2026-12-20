# SOVRA — Master Zero-Trust Security Audit Report (Phase 2)

> **Audit Scope:** Full-Stack Read-Only Forensic Audit (Web Monolith, Decoupled API, Auth/RBAC, Wallet/DeFi/IBC, ZK/PQC/E2EE Cryptography, Android/iOS Mobile, P2P Mesh, Go L1, Databases, Containers, CI/CD)  
> **Active Branch / HEAD:** `main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`  
> **Production Readiness Verdict:** **FAIL / NO-GO — BLOCKED BY MULTIPLE CONFIRMED P0 & P1 EXPLOITABLE VULNERABILITIES**

---

## 1. Executive Summary

Independent read-only code inspection and live `NODE_ENV=production` exploit verification (`127.0.0.1:3096`) demonstrate that while Sovra contains substantial defensive infrastructure (nonce-based production CSP, strict evil-origin CORS blocking, transactional SQLite settlement intents, BN254 Groth16 pairing checks, timing-safe admin key comparison), **multiple critical P0 and high P1 bypasses completely compromise authentication, financial solvency, zero-knowledge proofs, PQC guarantees, E2EE confidentiality, and mobile runtime isolation**.

### Verified Finding Distribution

| Severity | Confirmed Register Entries | Key Systemic Themes |
| :--- | :--- | :--- |
| **P0 (Critical)** | **10** (`VULN-P0-01`..`10`) | Unauthenticated fund drain via `/api/reels/tip` (`fromDid` / `X-Sovra-Benchmark`), unbacked 100M SOV registration & `restore-mnemonic` (500 SOV) self-minting, pre-auth 2-of-3 social recovery takeover (`recovery/initiate`+`approve`), unauthenticated Mini-DApp negative mint / victim drain + stored HTML injection, hardcoded Groth16 toxic waste trapdoors allowing arbitrary forged ZK range proofs, fake FIPS 204 ML-DSA-65 wrapping Ed25519, pre-auth WebAuthn ATO/crypto bypass + biometric PIN reset time-bomb (`sovraDb.findUser`), deterministic public-DID E2EE root secret fallback, 4-of-5 compromised historical mainnet Security Council seats. |
| **P1 (High)** | **15** (`VULN-P1-01`..`15`) | Unauthenticated `/metrics`, AMM swap pool reserve manipulation, unbacked IBC bridge SQLite race, offline voucher dump & `x-sovra-did: did:sovra:admin` spoof, unauthenticated trading fiat minting & wallet disclosure, quadratic crowdfunding create/release spoof, HLS traversal unhandled `EISDIR` DoS, ZK nullifier wipe via header in production, decoupled API unpersisted default `500` SOV per DID, Android unguarded exported push receiver, Intent JS injection & WebView `file://` access, unauthenticated GossipSub / Go P2P & privval sockets, Nginx/Compose RPC/DB exposure & broken builds. |
| **P2 (Medium)** | **8** (`VULN-P2-01`..`08`) | Admin login DID-rotation lockout bypass + rate-limiter omissions (`/api/wallet/transfer`, `/withdraw`, `/api/admin/login`), missing Postgres/Redis TLS validation, production source map `/assets/sovra.css.map` exposure, thread `%3A`/`ANALYST` 403/fiat `Date.now()`/`load(true)` defects, legacy fixed-salt SHA-256 PIN hash fallback, NTFS ACL overly broad permissions on `sovra-social.sqlite`, Android Keystore missing biometric crypto binding + mutable runtime SPKI pin + placeholder iOS AASA `TEAMID` & debug Android cert SHA-256, broken `.github/workflows/production-release.yml`. |
| **P3 / Informational** | **1** (`VULN-P3-01`) | Non-constant-time ML-KEM-768 without FO CCA2 re-encryption check; deleted local `bundle.js.map` / stale release APK artifacts requiring fresh rebuild. |
| **Suspected (Env-Gated)** | **2** (`SUSP-01`..`02`) | Live containerized PostgreSQL TLS (`psql` unavailable) & physical Android APK / Go L1 fuzzing (`adb` & live CometBFT cluster unavailable). |

---

## 2. Live `NODE_ENV=production` Verification Highlights (`127.0.0.1:3096`)

All exploits below were executed against a real spawned `NODE_ENV=production` `SOVRA_STRICT_AUTH=true` instance using an isolated ephemeral storage directory (`NO` workspace mutation):

1. **Registration Arbitrary Mint (`POST /api/user/register` `{ balanceSov: 50000 }`):** Returned `200 OK` with `grantedBalanceSov: 50000`.
2. **Unauthenticated Victim Drain (`POST /api/reels/tip` `{ fromDid: aliceDid, recipientDid: bobDid, amountSov: 123 }`):** Returned `200 OK`, debited Alice (`50000 -> 49877`) and credited attacker Bob (`116.85 SOV` creator cut).
3. **Header-Based Production Auth Bypass (`POST /api/reels/tip` with `X-Sovra-Benchmark: true`):** Returned `200 OK`, debited Host Node (`500 -> 499`) and credited Bob.
4. **Unauthenticated Mini-DApp XSS + Negative Mint + Victim Debit (`POST /api/dapps/publish`, `launch`, `rpc wallet:pay`):**
   - `publish` -> `201 Created`; `/api/dapps/:id/bundle` -> `200 OK` (`text/html`, raw `<script>` served on same origin without `CSP sandbox`).
   - `launch` -> `200 OK` for victim `aliceDid`.
   - `rpc wallet:pay` with `amount: -1000` -> `200 OK` (`remainingBalance: 51000`), then `amount: 250` -> `200 OK` (`remainingBalance: 50750`).
5. **Unauthenticated Offline Vouchers & Spoofed `did:sovra:admin` (`GET /api/wallet/offline/vouchers`):** Returned `200 OK`.
6. **Unauthenticated Trading Fiat Mint & Balance Leak (`POST /api/trading/fiat/deposit`, `GET /api/trading/wallet`):** Returned `200 OK`, minted fake INR `₹12,345` onto Alice (`₹62,345.00`).
7. **Unauthenticated Quadratic Create & Admin-Spoof Milestone Release:** `201 Created` on create; `200 OK` (`amountReleased: 50`, `status: RELEASED`) with `x-sovra-did: did:sovra:admin`.
8. **Production Exposure:** `GET /metrics` -> `200 OK` Prometheus metrics leak; `GET /assets/sovra.css.map` -> `200 OK` (`859,926` bytes); `7/7` `/api/admin/login` DID-rotation attempts returned `401` without lockout; `GET /api/feed/video/any/hls/..%2f..%2fvapid-keys.json` triggered `[UNCAUGHT EXCEPTION PREVENTED CRASH]: EISDIR` and timed out socket.
9. **Controls Verified Working (Do Not Falsely Report):**
   - `OPTIONS /api/user/login` with `Origin: https://evil.example` -> `403`, `Access-Control-Allow-Origin: null`.
   - `GET /` CSP in `NODE_ENV=production` enforces `'nonce-...'` script policy.
   - `POST /api/wallet/swap` unauthenticated -> `401 Unauthorized`.
   - `POST /api/auth/login` rate-limited after burst (`401 x3`, then `429 x5`).
   - `POST /api/auth/pin/reset-biometric` currently throws `TypeError: sovraDb.findUser is not a function` (`400`) masking its unauthenticated PIN overwrite bug at runtime.

---

## 3. Scope Boundaries (Verified vs Not Verified)

- **Verified:** Static code/config inspection across monolith, route modules, crypto/identity/messaging/p2p/protocol packages, Go L1 consensus/p2p/privval, Android/iOS native manifests & bridges, and live `NODE_ENV=production` HTTP execution on loopback.
- **Not Verified (Environment Unavailable):** Live multi-node Docker Compose execution, live PostgreSQL TLS negotiation (`psql`), live Redis (`redis-cli`), live Go L1 CometBFT node startup (`chain/`), and live Android APK instrumentation (`adb` / hardware Keystore).

---

## 4. Document Cross-Reference

- Full 12-field register: [SOVRA_VULNERABILITY_REGISTER.md](file:///D:/Sovra/docs/SOVRA_VULNERABILITY_REGISTER.md)
- Detailed Remediation Plan (Awaiting Approval for Phase 3): [SOVRA_REMEDIATION_PLAN.md](file:///D:/Sovra/docs/SOVRA_REMEDIATION_PLAN.md)
