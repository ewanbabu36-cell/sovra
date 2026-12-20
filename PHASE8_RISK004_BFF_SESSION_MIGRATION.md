# PHASE 8 — RISK-004: BFF COOKIE & CSRF MIGRATION REPORT

**Date:** 2026-12-20  
**Scope:** Full repo-wide `localStorage`/`sessionStorage` token audit, CSRF double-submit cookie issuance, and safe browser BFF cookie migration.

---

## 1. Corrected Repo-Wide Token Storage Inventory

The prior report (`SECURITY_REMAINING_RISKS.md`) undercounted `localStorage` auth/token references as `124`. Actual Phase 8 scan identified **`217` auth/token-related `localStorage` references across `19` files** (`212` source/compiled + `5` test), including **`15` in `scripts/admin-console.ts`** (admin tokens!) and **`4` get / `4` set `sovra_lock_pin` entries in `scripts/views/scripts.view.ts`**.

### Before vs. After Phase 8 Remediation

| Area | Before Phase 8 | After Phase 8 | Verification |
|---|---|---|---|
| `scripts/admin-console.ts` (`sovra_admin_token`, `sovra_ops_session`, JS `document.cookie`) | `15` `localStorage`/`sessionStorage` refs + `document.cookie = 'sovra_admin_token=...'` overwrite (`L7220-7222`) | **`0` refs** — strictly `HttpOnly; SameSite=Strict` cookies + `credentials: 'same-origin'` + `sovraAdminHeaders()` double-submit `X-CSRF-Token` | `phase8-csrf-and-bff-cookies.test.ts` PASS |
| `apps/sovra-app/src/ui/sovra-identity-discovery/` (6 surfaces) | `13` `localStorage.getItem('sovra_session_token')` calls | **`0` refs** — shared `authHeaders.ts` (`readCsrfCookie()`, `buildIdentityHeaders()`) + `credentials: 'same-origin'` | `phase8-csrf-and-bff-cookies.test.ts` PASS + `typecheck` + `build` PASS |
| `scripts/routes/auth.routes.ts` (`sovra_csrf` cookie + WebAuthn fallback) | **0 `sovra_csrf` cookies issued**; predictable `'stk_' + Date.now()` fallback at `L550`, `L653`, `L2329` | Issues 32-byte random `sovra_csrf` (`SameSite=Strict`, non-`HttpOnly`, `Secure` in prod/HTTPS) on all session create/rotate routes; clears on logout; fail-closed `401` on WebAuthn login failure; pure CSPRNG on device-link token | `phase8-csrf-and-bff-cookies.test.ts` PASS |
| `scripts/routes/admin-console.routes.ts` (`sovra_csrf` + logout `; Secure`) | **0 `sovra_csrf` cookies issued**; logout lacked `; Secure` flag in prod | Issues `sovra_csrf` on `/api/admin/login`; clears `sovra_csrf` + emits `; Secure` on HTTPS/prod on `/api/admin/logout` | `phase8-csrf-and-bff-cookies.test.ts` PASS |
| `scripts/views/scripts.view.ts` (legacy monolith client template) | `360` total `localStorage` calls: **`101` `getItem('sovra_session_token')`**, `3` `setItem('sovra_session_token')`, `6` `removeItem('sovra_session_token')`, plus `4` get / `4` set `sovra_lock_pin` (plaintext default `'1234'`) | **OPEN (Non-destructive deferral)** — requires coordinated multi-step refactor across desktop web, PWA, and Android WebView clients without breaking Bearer API/mobile flows | Documented below + in `PHASE8_REMAINING_RISKS.md` |
| `scripts/views/layout.view.ts` (`L291`) | Reads `localStorage.getItem('sovra_session_token')` for UI bootstrap check | **OPEN** (coupled to `scripts.view.ts` refactor) | Documented |
| `apps/sovra-app/src/{contact-discovery,sync-engine,p2p-mesh}.ts` & `DepositModal.tsx` | `1–2` refs each | **OPEN** (coupled to Bearer/desktop client separation) | Documented |
| Compiled bundles (`bundle.js` in `static/` & `android/assets/`) | Rebuilt cleanly (`apps/sovra-app/dist/bundle.js` updated; `identity-discovery` refs gone) | Legacy `scripts.view.ts` strings remain where compiled from `scripts.view.ts` | Rebuilt + `0` `.map` files |

---

## 2. CSRF Cookie & Session Design Verification

- **Session Cookies (`sovra_session`, `sovra_session_token`, `sovra_admin_token`, `sovra_refresh_token`):** `Path=/; HttpOnly; SameSite=Strict` + `; Secure` on TLS / `x-forwarded-proto: https` / `NODE_ENV=production`.
- **CSRF Cookie (`sovra_csrf`):** 32 random bytes hex (`crypto.randomBytes(32).toString('hex')`, 64 hex chars), `Path=/; SameSite=Strict` (readable by JS specifically for double-submit `X-CSRF-Token` header comparison via `crypto.timingSafeEqual`).
- **Logout Hygiene:** Clears all 4 cookies (`Max-Age=0`, preserving `; Secure` when HTTPS/prod).
- **Non-Browser Clients:** Mobile/native/API clients continue to authenticate via `Authorization: Bearer <token>` or Ed25519 request signatures unaffected.

---

## 3. Remaining BFF Migration Plan (Target: Next Release Sprint)
1. Replace `scripts/views/scripts.view.ts`'s `101` `getItem` / `3` `setItem` / `6` `removeItem('sovra_session_token')` calls with a global `sovraApiFetch()` helper (`credentials: 'same-origin'` + `X-CSRF-Token` from `sovra_csrf` cookie).
2. Remove `sovra_lock_pin` plaintext storage and `'1234'` default (`scripts.view.ts:14487,14600,14866`); require user-chosen PIN validated server-side via `scrypt` (`SEC-003`/`SEC-026`) or WebAuthn/BiometricPrompt.
3. Gate `layout.view.ts:291` on `GET /api/user/me` cookie check instead of `localStorage`.
4. Add a CI ESLint/regex gate forbidding `localStorage.*(session_token|admin_token|lock_pin)` outside explicit test files.
