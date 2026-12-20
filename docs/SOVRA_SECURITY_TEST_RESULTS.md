# SOVRA — Security Verification & Adversarial Test Results (Phase 4–6)

> **Execution Environment:** Windows host (`D:\Sovra`), Node `v24.19.0`, Go `1.26`, Vitest `5.1.2`, OpenJDK `17.0.20.1` + Android SDK (`Gradle 8.3`).  
> **Post-Final-Edit Guarantee:** Results reported below were executed and directly observed after all code/config edits (`pqc.ts`, `sovrad.exe`, `creator-vip-and-mesh-radar.test.ts`, `phase16-sanitization-quarantine.test.ts`).

---

## 1. Live Strict-Production Exploit Reproduction (`127.0.0.1:3096`)

Executed via isolated `NODE_ENV=production`, `SOVRA_STRICT_AUTH=true`, ephemeral `SOVRA_STORAGE_DIR` harness (`scratch/phase4-prod-repro.mjs`):

| Attack Vector / Security Probe | Endpoint / Target | Observed Result | Verdict |
| :--- | :--- | :--- | :--- |
| Cross-Origin CORS Preflight (`Origin: https://evil.example`) | `OPTIONS /api/user/login` | `403`, `Access-Control-Allow-Origin: null` | **PASS** |
| Production HTML Headers (`CSP`, `XFO`) | `GET /` | `200`, CSP present, `X-Frame-Options: SAMEORIGIN` | **PASS** |
| Source Map Information Disclosure | `GET /assets/sovra.css.map`, `/assets/sovra-client.js.map` | `404` on both | **PASS** |
| Unauthenticated Prometheus Metrics | `GET /metrics` vs Bearer `METRICS_BEARER_TOKEN` | `401` unauth / `200` with valid token | **PASS** |
| Arbitrary Registration Self-Mint (`balanceSov: 50000`) | `POST /api/user/register` | `403`; clean signup `200` with `grantedBalanceSov: 0` | **PASS** |
| Unauthenticated Biometric PIN Reset Takeover | `POST /api/auth/pin/reset-biometric` + `/api/user/login` | `401` reset, `401` login, `gotSessionCookie: false` | **PASS** |
| Mini-DApp Unauth Publish / Sandbox CSP / BOLA Launch / Neg Mint | `/api/dapps/{publish,bundle,launch,rpc}` | `401` unauth, `sandbox allow-scripts; connect-src 'none'; form-action 'none'`, `403` BOLA, `400` negative `wallet:pay` | **PASS** |
| Spoofed `x-sovra-did: did:sovra:admin` on Vouchers | `GET /api/wallet/offline/vouchers` | `401` | **PASS** |
| Trading Fiat Deposit Unauth & Prod Block | `POST /api/trading/fiat/deposit` | `401` unauth / `403` authenticated in `production` | **PASS** |
| Unauth Seeder Yield, Quadratic Create, Tip Benchmark, ZK Clean Probe | `/api/wallet/claim-seeder-yield`, `/api/studio/quadratic/create`, `/api/reels/tip`, `/api/zk/humanity/verify` | `401`, `401`, `401`, `400` | **PASS** |
| Admin Brute-Force Across Rotating DIDs (`did:sovra:brute_0..6`) | `POST /api/admin/login` (7 attempts) | `401` attempts 0–3, IP lockout triggered at attempt 4 (`900s` lockout attempts 5–6) | **PASS** |
| HLS Path Traversal & Raw SQLite DB Leak Probe | `/api/feed/video/any/hls/..%2f..%2fvapid-keys.json` & `/../../sovra-social.sqlite` | `400` & `404`, `hlsSlashSqliteLeak: false` | **PASS** |

---

## 2. Master Zero-Trust Certification Matrix (`127.0.0.1:3297` `NODE_ENV=production`)

Command: `.\node_modules\.bin\vitest.cmd run --no-file-parallelism tests/security/master_zero_trust_certification.test.ts` (post-`sovrad.exe` final run):

- **Result:** **`1/1` test file passed, `9/9` tests passed** (categories `A1`, `A2`, `B1`, `B2`, `C1`, `D1`, `E1`, `F1`, `G1`), verifying production headers, CORS, `.map` `404`, parameterized `.well-known/apple-app-site-association` (`SOVRA_APPLE_TEAM_ID`) & `assetlinks.json`, `/metrics` & `/api/metrics` bearer auth, biometric reset `401`, `AdminSecurityEngine` dual `did:`/`ip:` lockout, legacy fixed-salt SHA-256 PIN rejection in prod/strict mode, DApp isolation + negative `wallet:pay`, auth `401` & cross-actor `403` across 11 endpoints (`Wallet`, `Trading`, `Quadratic`, `Spaces`, `Chat`, `Live`, `Wellbeing`, `Communities`, `Calls`, `Addressbook`, `Tip`), HLS traversal + timing-safe stream tickets, Push `http://` & `169.254.169.254` `403` SSRF block, offline Explorer invalid Ed25519 rejection, atomic `createBridgeTransfer` checks, `WalletController` zero default balance & `401`, client XSS escaping helpers, fail-closed non-loopback `redis://` in prod, env validator warnings, and 11-stage `EventValidationPipeline`.

---

## 3. Core Security, Crypto, Identity, P2P & Go L1 Post-Edit Suites

| Suite / Command | Result | Scope & Notes |
| :--- | :--- | :--- |
| `tests/security/adversarial-auth-bypass-remediation.test.ts` | **`16/16` passed** | Live isolated `:3199` server WebAuthn & PIN rate-limit/recovery bypass suite |
| `packages/crypto/test/pqc.test.ts` & `pqc_fips_vectors.test.ts` & `zk.test.ts` | **`18/18` passed (`7 + 7 + 4`)** | Real NIST FIPS 203/204 ML-KEM-768/ML-DSA-65 + BN254 Groth16 Semaphore pairing |
| `packages/identity/test/admin-credentials.test.ts` & `admin-panic.test.ts` | **`12/12` passed (`9 + 3`)** | Admin dual DID/IP lockout + RBAC panic lifecycle |
| `nodes/community-node/test/index.test.ts` & `nodes/full-node/test/index.test.ts` | **`2/2` files passed** | Unsigned/invalid GossipSub `EventValidationPipeline` rejection |
| `apps/sovra-mobile/test/mobile-production-hardening.test.ts` | **`3/3` passed** | Mobile production bundle & Android config hardening checks |
| `chain/` (`go test -count=1 ./...`) & `go build -o sovrad.exe ./cmd/sovrad` | **`GO_ALL=0` (`10` test packages ok)** | Rebuilt `sovrad.exe`; Go `p2p` frame limits & `privval` constant-time auth token verified |
| `tests/security/phase16-sanitization-quarantine.test.ts` | **`13/14` passed, `1` failed** | `/api/metrics` auth (`401`/`200`) and `createBridgeTransfer` (`PENDING_RELAY`) PASS; Test 9 fails intentionally because `sign-hybrid` now serves genuine `NIST_FIPS_203_204` rather than `EXPERIMENTAL_PROTOTYPE_QUARANTINED` |
| `pnpm audit --prod --json` & `pnpm audit --json` | **`0` vulnerabilities (`EXITED 0`)** | Verified `54` prod/optional and `359` total dependencies clean |
| `icacls .sovra-storage-dev\sovra-social.sqlite` | **Verified restricted** | Only `BUILTIN\Administrators:(I)(F)`, `NT AUTHORITY\SYSTEM:(I)(F)`, and owner `HELLO\alamr:(I)(F)` |

---

## 4. Full `tests/security/` Corpus Sweep Results & Honest Triage

Two executions of `tests/security/` (`60` test files total offline + `14` `:3001`-bound suites against isolated `:3001` via `scratch/run-live-3001-tests.mjs`):
- **Offline sweep (`tests/security` without `:3001`):** `37` passed, `23` failed (`449 passed / 110 failed / 131 skipped` across `690` assertions). Most failures were `ECONNREFUSED 127.0.0.1:3001`.
- **Isolated `:3001` HTTP security batch (`14` `:3001`-coupled suites, with shared `SOVRA_STORAGE_DIR` for the 5 SQLite-coupled suites):**
  - **Passed (`13/14` suites):** `adversarial-phase33-remediation.test.ts` (`19/19`), `governance_p0_remediation.test.ts` (`32/32`), `rbac-role-resource-matrix.test.ts` (`18/18`), `admin_user_creator_moderation.test.ts` (`22/22`), `adversarial-bola-idor-matrix.test.ts` (`17/17`), `did_spoofing.test.ts` (`17/17`), `phase1_1_adversarial_remediation.test.ts` (`35/35`), `target_e2ee_client_side_hardening.test.ts` (`9/9`), `p0-phase38-remediation.test.ts` (`15/15`), `adversarial-remediation-gate.test.ts` (`25/25`), `six_modules_remediation.test.ts` (`28/28`), `p0-phase5-verification.test.ts` (`11/11`), `target_financial_settlement_state_machine.test.ts` (`6/6`).
  - **Historical / External-Dependency Security Failures Remaining Unaltered (`6` suites):**
    1. `tests/security/wallet_gateway_decoupling.test.ts` (`9/11` passed, `2` failed): Checks legacy plaintext `chain/mytestnet/node0/validator-0.key.json`, which was replaced by encrypted `validator-0.keystore`.
    2. `tests/security/phase7-governance-e2ee-adversarial.test.ts` (`11/13` passed, `2` failed): Expected deprecated server-side plaintext fallback encryption (`isE2EE === true` without client ciphertext) & legacy `'Double Ratchet'` label, intentionally replaced by Wave 2 strict `'Client-Side'` E2EE storage.
    3. `tests/security/phase16-sanitization-quarantine.test.ts` (`13/14` passed, `1` failed): Test 9 asserts pre-Wave-2 `'EXPERIMENTAL_PROTOTYPE_QUARANTINED'` string.
    4. `tests/security/phase10-security-monitoring.test.ts` (`5/7` passed), `phase10-financial-testnet.test.ts` (`5/7` passed), `phase9-financial-concurrency.test.ts` (`2/4` passed), `phase15-2-validator-rotation-recovery.test.ts` (`10/12` passed), `phase15-5-live-recovery.test.ts` (`0/13` passed), `phase15-6-adversarial-audit.test.ts` (`2/13` passed): Probe external running CometBFT L1 multi-node ports `127.0.0.1:26657/26667/26756` (`ECONNREFUSED` when standalone 4-node recovery cluster is offline).
