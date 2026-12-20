# PHASE 8 — ADVERSARIAL SECURITY TEST REPORT (Sovra)

**Date:** 2026-12-20  
**Methodology:** Automated Vitest adversarial suites + live WSL2 PG16.16/Redis 7.0.15 TLS negative tests + real Chromium Playwright strict-CSP E2E + `gitleaks` + `govulncheck`. Zero destructive actions against external systems.

---

## 1. Adversarial Control Matrix

| Scenario | Test / Tool Evidence | Result | Status |
|---|---|---|---|
| Path traversal (HLS, storyboard, avatar, cover) | `twenty_point_security_remediation.test.ts` (`SEC-001`, `SEC-017`) | Blocked + `X-Content-Type-Options: nosniff` | **PASS (Locally tested)** |
| Unauthenticated live tipping & spoofed `senderDid` | `twenty_point_security_remediation.test.ts` (`SEC-002`) | `401` / `403` enforced | **PASS (Locally tested)** |
| PIN-less login bypass & dummy `scrypt` timing equalization | `twenty_point_security_remediation.test.ts` (`SEC-003`, `SEC-019`) | Fails closed; `$scrypt$n=16384,r=8,p=1$` | **PASS (Locally tested)** |
| DOS-01 unauthenticated lockout vs legitimate login | `adversarial-phase3-remediation.test.ts` (17/17 standalone), `adversarial-auth-bypass-remediation.test.ts` (16/16), `adversarial-phase2-remediation.test.ts` (19/19) | Attacker throttled `429`; legitimate PIN login succeeds | **PASS (Locally tested)** |
| Account enumeration / multi-shot curve | `adversarial-phase3-remediation.test.ts` (`AUTH-01`) | Indistinguishable `401 -> 429` curve | **PASS (Locally tested)** |
| Query-string token leakage & `Referrer-Policy` | `adversarial-phase3-remediation.test.ts` (`SESS-02`) | Query tokens rejected; `0` URL token refs in bundle | **PASS (Locally tested)** |
| CSRF double-submit cookie issuance, rotation & logout | `phase8-csrf-and-bff-cookies.test.ts` (4/4), `sec07-session-security.test.ts`, `full-security-hardening.test.ts` (13/13) | 256-bit random `sovra_csrf` (`SameSite=Strict`, non-`HttpOnly`) + `HttpOnly` session cookies; cleared on logout | **PASS (Locally tested)** |
| Admin console JS token storage & `document.cookie` overwrite | `phase8-csrf-and-bff-cookies.test.ts` (4/4) | `0` `localStorage`/`sessionStorage`/JS `document.cookie` admin token refs | **PASS (Locally tested)** |
| Identity discovery `localStorage` session reads | `phase8-csrf-and-bff-cookies.test.ts` (4/4) | `0` refs across all 6 surfaces (`authHeaders.ts` + `credentials: 'same-origin'`) | **PASS (Locally tested)** |
| Predictable `'stk_' + Date.now()` WebAuthn/device-link tokens | `phase8-csrf-and-bff-cookies.test.ts` (4/4), `e2ee-key-vault-and-multi-device.test.ts` (5/5) | WebAuthn fails closed `401`; device-link enforces `^stk_[a-f0-9]{48}$` | **PASS (Locally tested)** |
| Seeder claim replay & forged receipt | `twenty_point_security_remediation.test.ts` (`SEC-005`) | Unsigned `403`, replay `409`, `5.0 SOV` cap | **PASS (Locally tested)** |
| TOTP replay & 2FA disable step-up & recovery throttling | `twenty_point_security_remediation.test.ts` (`SEC-013`, `SEC-016`) | Replay rejected, PIN+TOTP required, 5-attempt lockout | **PASS (Locally tested)** |
| BOLA / IDOR (wallet, ZK, reserved DIDs, `did:sovra:admin` prefix) | `twenty_point_security_remediation.test.ts` (`SEC-004`, `SEC-006`, `SEC-011`) | `401` / `403` enforced; role-only admin gate | **PASS (Locally tested)** |
| SSRF metadata / loopback blocking | `twenty_point_security_remediation.test.ts` (`SEC-010`) | Blocked + `redirect: 'manual'` | **PASS (Locally tested)** |
| ZK BN254 range-proof tampering & nullifier replay | `target_zk_range_proofs.test.ts` (10/10 standalone) | Tampered threshold/nullifier/curve coords rejected; nullifier replay blocked | **PASS (Locally tested)** |
| SQLi parameterized immunity (live PostgreSQL 16) | `verify-live-pg-redis-tls.ts` (`PG-06`) | `users_intact_count=2` | **PASS (Live Infra)** |
| PG plaintext / untrusted CA / bad hostname | `verify-live-pg-redis-tls.ts` (`PG-02`) | All 3 rejected | **PASS (Live Infra)** |
| PG least-privilege DDL & fail-closed v3 RLS cross-tenant spoofing | `verify-live-pg-redis-tls.ts` (`PG-04`) | `42501` on `DROP TABLE`, un-scoped `INSERT`, cross-tenant `INSERT`; un-scoped `SELECT = 0` | **PASS (Live Infra)** |
| PG 20-way opposing transfers & idempotency `409` conflict | `verify-live-pg-redis-tls.ts` (`PG-05`) | `sum=2000, alice=975, bob=1025, deadlocks=0` | **PASS (Live Infra)** |
| Redis plaintext / bad password / `FLUSHALL` ACL denial | `verify-live-pg-redis-tls.ts` (`REDIS-01`) | All 3 rejected (`NOPERM` on `FLUSHALL`) | **PASS (Live Infra)** |
| Redis 10-way concurrent nonce replay race & distributed rate limit | `verify-live-pg-redis-tls.ts` (`REDIS-02`) | `1 of 10` accepted; 5th request blocked | **PASS (Live Infra)** |
| Strict-CSP real browser Chromium E2E | `browser-e2e.spec.ts` (`playwright test`) | `1 passed (12.0s)` | **PASS (Locally tested)** |
| Error info leakage & secret scrubbing | `industry-phase-b-gate.test.ts` (4/4), `SEC-023` | `stk_`, `rtk_`, `sk_live_`, paths masked; `0` raw `console.*` in `scripts/routes/` | **PASS (Locally tested)** |
| Live L1 multi-node Byzantine/rotation adversarial suites (`phase15-2`, `15-5`, `15-6`, `phase10-consensus-operations`) | Excluded from local Vitest (require external 4-node cluster) | Not executed | **BLOCKED** |
| Physical HSM double-sign veto, iOS App Attest & Android Play Integrity spoofing | Requires SoftHSM2/HSM, macOS Xcode, physical Android device | Not executed | **BLOCKED** |
| External third-party black-box penetration test | Requires independent audit firm | Not executed | **NOT RUN** |

---

## 2. Notable Adversarial Observation
- In `tests/security/phase1-persistence-and-burst-gate.test.ts`, `100` concurrent `POST /api/user/register` calls produced `0` errors and `0` locks, while `p95 = 3454.15ms` exceeded the `2500ms` test budget on this `2C/4T` host due to genuine `scrypt(n=16384)` CPU saturation (expected security-vs-CPU trade-off; do NOT lower `scrypt` cost).
