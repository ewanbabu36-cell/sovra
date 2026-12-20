# Sovra Protocol — Secret Exposure & Key Hygiene Audit

**Date:** 2026-12-06  
**Policy Note:** No raw secret values, private keys, or live tokens are reproduced in this report.

---

## 1. Hardcoded Secret & Fallback Remediations Implemented

1. **WebRTC TURN Shared Secret** ([webrtc-config.ts](file:///D:/Sovra/scripts/webrtc-config.ts))
   - Removed the static fallback secret `'sovra-prod-turn-secret-change-before-apply'`.
   - Enforced startup failure in `NODE_ENV=production` when unset or placeholder, with ephemeral CSPRNG secret generation in non-production dev/test modes.
2. **BLE Mesh Signing Key** ([ble-mesh-engine.ts](file:///D:/Sovra/scripts/ble-mesh-engine.ts))
   - Removed the static fallback key `'sovra-ble-offline-mesh-v1-key'`.
   - Enforced startup failure in `NODE_ENV=production` when unset, with ephemeral CSPRNG generation for dev/test.
3. **Lightning Bridge Preimage Redaction** ([enterprise-protocol.routes.ts](file:///D:/Sovra/scripts/routes/enterprise-protocol.routes.ts))
   - Suppressed raw payment `preimage` values from HTTP responses on `/api/bridge/lightning/generate-invoice` when `NODE_ENV=production`.
4. **Environment Template Documentation** ([.env.example](file:///D:/Sovra/.env.example))
   - Documented PostgreSQL (`DATABASE_URL`, `SOVRA_PG_SSL`), Redis (`REDIS_URL`), cluster shared secrets, and external integration env variables using empty/placeholder entries only.
5. **Randomness Hardening (`crypto.randomBytes`)**
   - Replaced `Math.random()` token/session/ID generation with CSPRNG `crypto.randomBytes()` across [auth.routes.ts](file:///D:/Sovra/scripts/routes/auth.routes.ts), [live.routes.ts](file:///D:/Sovra/scripts/routes/live.routes.ts), [social.routes.ts](file:///D:/Sovra/scripts/routes/social.routes.ts), [spaces.routes.ts](file:///D:/Sovra/scripts/routes/spaces.routes.ts), and [studio.routes.ts](file:///D:/Sovra/scripts/routes/studio.routes.ts).

---

## 2. Git History & Working-Tree Secret Scan Results

Executed an automated git history scan across **1,811 unique historical paths** after final code edits:

| Category | Scan Result | Current Disk / Tracking State | Action / Risk Rating |
| :--- | :--- | :--- | :--- |
| `chain/mytestnet/node0/validator-0.key.json` .. `node4/validator.key.json` (5 files) | **Present in historical commits** (e.g., `9bc310b`, deleted in `50b9c46` / `c40011b`) | `trackedNow=false, onDisk=false` | **High if reused:** Treat historical devnet validator keys as public/compromised; provision fresh KMS/HSM validator keys outside git before mainnet/testnet deployment. |
| `apps/sovra-mobile/android/app/src/main/assets/bundle.js.map` | Found in git history | `trackedNow=true, onDisk=false` | **Low (Unstaged deletion `D`):** Deleted on disk and disabled in [build-mobile-bundle.ts](file:///D:/Sovra/apps/sovra-mobile/build-mobile-bundle.ts); stage and commit removal from index. |
| `.env.example` | Tracked template | `trackedNow=true, onDisk=true` | **Safe:** Contains documented configuration keys and placeholders only (verified no live Stripe/AWS/GitHub/Razorpay/APNs credentials). |
| Cloud/Payment Token Pattern Match (`STRIPE_LIVE_SK`, `STRIPE_TEST_SK`, `AWS_ACCESS_KEY`, `GITHUB_TOKEN`, `RAZORPAY_KEY`) | `0` matching commits | Clean (`0` commits) | Verified absent in git history. |
| PEM Header (`PRIVATE_KEY_HEADER`), Hex Private Key JSON (`PRIV_KEY_HEX_JSON`), Mnemonic Pattern (`MNEMONIC_SEED_PHRASE`) | `9`, `7`, and `3` commits respectively | Test fixtures, docs/audit reports, and deleted `mytestnet` validator key commits (`9bc310b`, `aa327cb`, `c40011b`, `e91d5dc`, `b6dd8be`, `3a0d2fd`) | Do not push historical devnet commits as-is to a public mainnet repo without rotating keys; live test assertions remain confined to deterministic test fixtures. |

---

## 3. Build & Static Bundle Verification

- `apps/sovra-mobile/android/app/src/main/assets/` contains `2` bundled asset files on disk with zero `.map` sourcemaps.
- [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts) disables web bundle sourcemap generation in production builds.
- `tests/security/phase9-security-isolation.test.ts` (5/5 passed) confirms the API server configuration and runtime code hold zero validator private keys.
- `tests/security/phase12-secret-and-auth-hardening.test.ts` (17/17 passed) confirms secret and auth hardening invariants.

---

## 4. Key Rotation & Operational Checklist

1. Generate fresh CSPRNG secrets (`>= 32 bytes` entropy) for session HMAC keys, cluster internal shared secret, TURN secret, and BLE mesh key before enabling `NODE_ENV=production`.
2. Re-key validator `priv_validator_key.json` outside git before joining any persistent public testnet/mainnet.
3. Stage and commit deletion of `apps/sovra-mobile/android/app/src/main/assets/bundle.js.map`.
4. Inject `DATABASE_URL`, `REDIS_URL`, and optional third-party payment/push keys strictly via secret manager / orchestrator environment injection (`envFrom`/`secretKeyRef`), never `.env` files baked into Docker images.
