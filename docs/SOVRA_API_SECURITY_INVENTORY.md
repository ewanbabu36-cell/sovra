# SOVRA — API Security Inventory & Exposure Surface (Phase 2)

> **Scope:** Complete static route scan (`861` detected route/path matcher entries across `scripts/dev-server.ts`, `37` modules in `scripts/routes/`, and `services/api/src/routes/index.ts`) combined with direct code verification and live `NODE_ENV=production` HTTP probing (`127.0.0.1:3096`).

---

## 1. Attack Surface Metrics

- **Static Endpoints / Sub-Path Matchers Detected:** `861`
- **Core Route Controllers:** Monolithic dispatch in [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts), `37` route files in `scripts/routes/`, and decoupled router in [services/api/src/routes/index.ts](file:///D:/Sovra/services/api/src/routes/index.ts).
- **CSP / CORS / Transport Headers Observed Live in `NODE_ENV=production` (`http://127.0.0.1:3096`):**
  - `GET /` (`200 OK`): Enforces per-response nonce `Content-Security-Policy` (`script-src 'self' 'nonce-...' blob:`), `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(self), microphone=(self), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`.
  - `OPTIONS /api/user/login` (`Origin: https://evil.example`): Returns `403`, `Access-Control-Allow-Origin: null` (evil reflection blocked).
  - **Nginx Gap (`docker/nginx.conf`):** Plain HTTP `server { listen 80; }` emits `Strict-Transport-Security`, `/rpc/` exposes `broadcast_tx_*`, `/metrics` lacks `deny all`, and Nginx injects `'unsafe-inline'` CSP for admin locations.

---

## 2. Critical & High Risk API Endpoints Verified

| Endpoint Group | File & Line | Verified Defect & Live Probe Evidence | Severity |
| :--- | :--- | :--- | :--- |
| `/api/{youtube,watch,reels,feed,creator}/tip` (`POST`) | [video.routes.ts](file:///D:/Sovra/scripts/routes/video.routes.ts#L1063-L1091) | Impersonates any victim `fromDid` unauthenticated (`200 OK`, `-123 SOV`) OR Host Node via `X-Sovra-Benchmark: true` (`200 OK`, `-1 SOV`). | `P0` |
| `/api/user/register` (`POST`) | [auth.routes.ts](file:///D:/Sovra/scripts/routes/auth.routes.ts#L119-L237) | Accepts attacker-supplied `balanceSov` (`200 OK`, `50,000 SOV` granted live). | `P0` |
| `/api/auth/{universal-touch,passkey/quick-register}` (`POST`) | [auth.routes.ts](file:///D:/Sovra/scripts/routes/auth.routes.ts#L496-L612) | Bypasses PoW/IP checks & mints `5.0 SOV` unbacked per call. | `P0` |
| `/api/auth/webauthn/register-verify` (`POST`) | [auth.routes.ts](file:///D:/Sovra/scripts/routes/auth.routes.ts#L424-L492) | Unauth `!user` falls back to `parsed.identifier`, registers attacker passkey to victim DID & mints session; broken origin/`rpIdHash`/UV/signCount checks. | `P0` |
| `/api/auth/pin/reset-biometric` (`POST`) | [auth.routes.ts](file:///D:/Sovra/scripts/routes/auth.routes.ts#L851-L879) | Zero auth/challenge verification for PIN overwrite (masked at runtime by `TypeError: sovraDb.findUser is not a function`). | `P0` |
| `/api/auth/recovery/{initiate,approve,finalize,consume}` (`POST`) | [auth.routes.ts](file:///D:/Sovra/scripts/routes/auth.routes.ts#L978-L1305) | Unauth attacker registers fake guardians when absent & self-approves without Ed25519 signature (`L1145`), resetting victim `publicKey` & minting session. | `P0` |
| `/api/user/restore-mnemonic` (`POST`) | [auth.routes.ts](file:///D:/Sovra/scripts/routes/auth.routes.ts#L1859-L1939) | Novel 12-word phrase creates brand-new account seeded with `500.0 SOV` unbacked (`L1903`). | `P0` |
| `/api/dapps/{publish,launch,rpc}` & `/api/dapps/:id/bundle` | [dapp.routes.ts](file:///D:/Sovra/scripts/routes/dapp.routes.ts#L91-L228) | Unauth publish (`201`), raw HTML bundle without CSP `sandbox` (`200`), unauth launch for any `userDid` (`200`), `wallet:pay` negative mint (`-1000` -> `+1000 SOV`) & victim drain (`250 SOV`). | `P0` |
| `/metrics` (`GET`) | [operator.routes.ts](file:///D:/Sovra/scripts/routes/operator.routes.ts#L146) | Unauthenticated Prometheus metrics disclosure (`200 OK`) shadowing `admin_features.routes.ts:1009`. | `P1` |
| `/assets/sovra.css.map` (`GET`) | `scripts/dev-server.ts` | Exposed in `NODE_ENV=production` (`200 OK`, `859,926` B). | `P2` |
| `/api/wallet/offline/vouchers` (`GET`) | [offline-pay.routes.ts](file:///D:/Sovra/scripts/routes/offline-pay.routes.ts#L272-L300) | Unauth dump (`200 OK`) + spoofable `x-sovra-did: did:sovra:admin`. | `P1` |
| `/api/trading/fiat/deposit`, `/api/trading/{wallet,orders,ledger}` | [trading.routes.ts](file:///D:/Sovra/scripts/routes/trading.routes.ts#L87-L98,L140,L328-L408) | Unauth sandbox fiat minting (`200 OK`, `₹12,345`) + BOLA wallet read (`200 OK`). | `P1` |
| `/api/studio/quadratic/{create,pledge,release-milestone,refund}` | [quadratic.routes.ts](file:///D:/Sovra/scripts/routes/quadratic.routes.ts#L67-L221) | Unauth create (`201`) & refund; milestone release accepts unauth / `x-sovra-did: did:sovra:admin` (`200 OK`, `50 SOV`). | `P1` |
| `/api/wallet/swap`, `/api/wallet/auto-settle` (`POST`) | [wallet.routes.ts](file:///D:/Sovra/scripts/routes/wallet.routes.ts#L283-L478,L1526-L1612) | Auth enforced (`401` unauth verified live), but mutates AMM pool reserves without debiting user token units. | `P1` |
| `/api/wallet/claim-seeder-yield` (`POST`) | [wallet.routes.ts](file:///D:/Sovra/scripts/routes/wallet.routes.ts#L2154) | Missing `enforceAuth`; defaults to Host Node (`200 OK` live). | `P1` |
| `/api/zk/humanity/verify` & `/api/zk/*` (`POST`) | [zk.routes.ts](file:///D:/Sovra/scripts/routes/zk.routes.ts#L74-L86); [enterprise-protocol.routes.ts](file:///D:/Sovra/scripts/routes/enterprise-protocol.routes.ts#L1680) | `x-sovra-benchmark: true` + `x-test-clean-nullifier` header runs nullifier deletion outside test env. | `P1` |
| `/api/feed/video/:cid/hls/:fileName` (`GET`) | [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts#L5617-L5641) | Traversal segment (`..%2f..%2fvapid-keys.json`) triggers uncaught `EISDIR` exception & socket hang + hardcoded VIP ticket. | `P1` |
| `/api/push/{register,subscribe,dispatch,blind-dispatch}` | [push.routes.ts](file:///D:/Sovra/scripts/routes/push.routes.ts#L422-L450,L853-L1195) | Unauthenticated push hijacking & webhook relay trigger + DNS rebinding gap between `dns.lookup` & `http.request`. | `P1` |
| `/api/blockchain/broadcast` (`POST`) | [explorer.routes.ts](file:///D:/Sovra/scripts/routes/explorer.routes.ts#L607-L765) | Commits forged fallback tx to local ledger when RPC node offline. | `P1` |
| `/api/live/stream/whip`, `/cohost/*`, `/auction/create`, `/api/chat/channel/create` | [live.routes.ts](file:///D:/Sovra/scripts/routes/live.routes.ts#L703-L1075); [chat.routes.ts](file:///D:/Sovra/scripts/routes/chat.routes.ts#L305) | Unauthenticated stream/auction/channel mutation. | `P1` |
| `/api/agents/{deploy,trigger-cycle}`, `/api/notes/{submit,rate}`, `/api/depin/mesh/*`, `/api/wellbeing/*`, `/api/communities/*`, `/api/calls/*` | [agent.routes.ts](file:///D:/Sovra/scripts/routes/agent.routes.ts), [notes.routes.ts](file:///D:/Sovra/scripts/routes/notes.routes.ts), [depin.routes.ts](file:///D:/Sovra/scripts/routes/depin.routes.ts), [wellbeing.routes.ts](file:///D:/Sovra/scripts/routes/wellbeing.routes.ts), [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts#L6843-L6940,L7130) | Missing auth / actor ownership checks; hardcoded fallback DIDs. | `P1` |
| `/api/admin/login` & `/api/wallet/{transfer,withdraw,swap}` rate limits | [admin-console.routes.ts](file:///D:/Sovra/scripts/routes/admin-console.routes.ts#L347); [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts#L3375-L3393) | Admin DID-rotation bypasses lockout (`7/7` HTTP `401` verified live); `authRateLimiter` / `financeRateLimiter` omit key transfer & PIN endpoints. | `P2` |

---

## 3. Benign / False-Positive Routes Verified Safe

- `/api/internal/debug-keys`, `/.env`, `/wp-admin`, `/admin/config.json` ([security-canary.routes.ts](file:///D:/Sovra/scripts/routes/security-canary.routes.ts#L39-L49)): Intentional honeypot intrusion traps returning `403`.
- `/api/admin/features/{create,update,delete}` & `/api/admin/dapps/moderate` ([dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts#L4231-L4333)): Enforce `createCheckAdminRbac(adminSecurity)` properly.
- `/api/wallet/{chain-send,chain-burn,broadcast-tx}` ([dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts#L4403-L4520)): Stateless L1 signed-tx relays enforcing Ed25519 signature + address match (`computeAddressFromPubKey(pub_key) === sender`).
- `/api/auth/login` rate limit: Live probe verified `401 x3` followed by `429 x5` rate limiting.
- **Webhook Signature Verification (`StripePayoutAdapter`, `RazorpayXPayoutAdapter`, `fiat/webhook`):** [fiat-gateway.ts](file:///D:/Sovra/scripts/payments/fiat-gateway.ts#L121-L152,L256-L270) and [wallet.routes.ts](file:///D:/Sovra/scripts/routes/wallet.routes.ts#L1645-L1654) use HMAC-SHA256 with `crypto.timingSafeEqual` (and 300s timestamp window on Stripe). Note: [wallet.routes.ts](file:///D:/Sovra/scripts/routes/wallet.routes.ts#L2424-L2436) payout-failure refund updates ledger balance outside a unified atomic `BEGIN IMMEDIATE` transaction wrapping `[store.recordFiatPayout + balance credit]`.
- **Chat SVG Attachment Safety:** [chat.routes.ts](file:///D:/Sovra/scripts/routes/chat.routes.ts#L1380-L1393) blocks inline rendering of `image/svg+xml`, `text/html`, `xhtml+xml`, and `xml` (forcing `Content-Disposition: attachment`).
- **CSRF Protection (`SEC-07`):** [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts#L2817-L2849) checks `sec-fetch-site`, CSRF headers, and `Origin` for cookie-authenticated mutations alongside `SameSite=Strict` cookies; minor hardening gap at `L2845` leaves `Origin: null` forms unblocked when `sec-fetch-site` is omitted.
