# SOVRA — STAGE 9 FULL APPLICATION FUNCTIONAL REGRESSION REPORT

**Verification Date:** 2026-12-06  
**Targets Verified:**
- Monolith Server ([`scripts/dev-server.ts`](file:///D:/Sovra/scripts/dev-server.ts)) running on `http://127.0.0.1:3001` (`HEALTHZ=200`, `STATUS=200`)
- Native Go L1 Binary ([`chain/sovrad.exe`](file:///D:/Sovra/chain/sovrad.exe)) and Go Test Suite (`go 1.27.4`)
- Full Workspace TypeScript Graph (`corepack pnpm -r run typecheck`)

---

## 1. Aggregate Execution Summary

| Verification Suite | Scope / Execution Task | Result | Outcome |
| :--- | :--- | :--- | :--- |
| **Workspace Typecheck** | `corepack pnpm -r run typecheck` across `23` workspace projects | **`TYPECHECK_EXIT=0`** | **PASS** |
| **Fast Integrity Smoke** | `npm run test:fast` (`5` files, `34` tests) | **`34/34` passed (`TESTFAST_EXIT=0`)** | **PASS** |
| **Phase 5 Batch A (Core App & Media)** | `vitest run` (`13` files, `92` tests) | **`92/92` passed (`PHASE5A_EXIT=0`)** | **PASS** |
| **Phase 5 Batch B (Identity, L1, Admin, Mobile)** | `vitest run` (`23` files, `268` tests) | **`268/268` passed (`PHASE5B_EXIT=0`)** | **PASS** |
| **Phase 6 Batch C (Operational Drills)** | `vitest run` (`6` files, `20` tests) | **`20/20` passed (`exit 0`)** | **PASS** |
| **Go Layer-1 Consensus & Modules** | `cd D:\Sovra\chain; go test -count=1 ./...` | **`10/10` tested packages `ok`** (`5` `[no test files]`, `exit 0`) | **PASS** |
| **Excepted Legacy / Perf Suites (Phase 4)** | `7` suites with prior exceptions (`72 passed / 11 failed`) | **`72/83` passed (`11` classified A–E)** | **SEE FAILURE REGISTER** |

Across the **47 distinct Vitest regression & smoke runs documented above (`5` fast + `13` Batch A + `23` Batch B + `6` Batch C = `414` assertions)** plus **10 tested Go packages**, **100% passed cleanly** with zero test modifications or skipped assertions. *(Two functional defects identified separately in Phase 2 (`S9-M-03` `ANALYST` 403 on backup status) and Phase 4 (`S9-M-05` ZK/ranked latency & `tokenomics-seven-pillars` `idxB = -1` pagination window) remain open in [`STAGE9_TEST_FAILURE_REGISTER.md`](file:///D:/Sovra/docs/STAGE9_TEST_FAILURE_REGISTER.md)).*

---

## 2. Coverage Across All 13 Mandated Functional Areas

| Functional Domain | Executed Suites & Test Counts | Status | Evidence File Links |
| :--- | :--- | :--- | :--- |
| **1. Registration & Authentication** | `auth-gateway-and-crud.test.ts` (7/7), `multi-device-auth-gate.test.ts` (4/4), `ftux-activation.test.ts` (6/6) | **PASS** | [`tests/e2e/auth-gateway-and-crud.test.ts`](file:///D:/Sovra/tests/e2e/auth-gateway-and-crud.test.ts), [`tests/e2e/multi-device-auth-gate.test.ts`](file:///D:/Sovra/tests/e2e/multi-device-auth-gate.test.ts), [`tests/e2e/ftux-activation.test.ts`](file:///D:/Sovra/tests/e2e/ftux-activation.test.ts) |
| **2. Biometric / Passkey Onboarding** | `universal-biometric-passkey.test.ts` (6/6), `webauthn-biometrics.test.ts` (4/4), `passkey-frictionless-onboarding.test.ts` (2/2) | **PASS** | [`tests/e2e/universal-biometric-passkey.test.ts`](file:///D:/Sovra/tests/e2e/universal-biometric-passkey.test.ts), [`tests/unit/webauthn-biometrics.test.ts`](file:///D:/Sovra/tests/unit/webauthn-biometrics.test.ts), [`tests/unit/passkey-frictionless-onboarding.test.ts`](file:///D:/Sovra/tests/unit/passkey-frictionless-onboarding.test.ts) |
| **3. User Profiles & Identity** | `profile-avatar-cover-lifecycle.test.ts` (8/8), `sovra-identity-search-phase6.test.ts` (43/43) | **PASS** | [`tests/e2e/profile-avatar-cover-lifecycle.test.ts`](file:///D:/Sovra/tests/e2e/profile-avatar-cover-lifecycle.test.ts), [`tests/e2e/sovra-identity-search-phase6.test.ts`](file:///D:/Sovra/tests/e2e/sovra-identity-search-phase6.test.ts) |
| **4. Feed & Media** | `multi-format-feed-posts.test.ts` (6/6), `media-lifecycle-streaming.test.ts` (10/10), `sovereign-discovery-feed.test.ts` (3/3), `holographic-navigation.test.ts` (8/8), `client-script-integrity.test.ts` (9/9) *(see `tokenomics-seven-pillars` `idxB=-1` exception)* | **PASS** *(exception noted)* | [`tests/e2e/multi-format-feed-posts.test.ts`](file:///D:/Sovra/tests/e2e/multi-format-feed-posts.test.ts), [`tests/e2e/media-lifecycle-streaming.test.ts`](file:///D:/Sovra/tests/e2e/media-lifecycle-streaming.test.ts), [`tests/unit/sovereign-discovery-feed.test.ts`](file:///D:/Sovra/tests/unit/sovereign-discovery-feed.test.ts) |
| **5. Watch & Video** | `long-video-resumable-upload.test.ts` (20/20), `video-transcode-abr.test.ts` (8/8), `watch-guest-navigation.test.ts` (5/5), `webrtc-stories-pwa.test.ts` (9/9) | **PASS** | [`tests/e2e/long-video-resumable-upload.test.ts`](file:///D:/Sovra/tests/e2e/long-video-resumable-upload.test.ts), [`tests/e2e/video-transcode-abr.test.ts`](file:///D:/Sovra/tests/e2e/video-transcode-abr.test.ts), [`tests/e2e/watch-guest-navigation.test.ts`](file:///D:/Sovra/tests/e2e/watch-guest-navigation.test.ts) |
| **6. Chat & E2EE** | `chat-attachment-file-serving.test.ts` (7/7), `chat-attachments-and-webrtc-calls.test.ts` (4/4), `e2ee-key-vault-and-multi-device.test.ts` (5/5), `chat-realtime-two-sessions.test.ts` (9/9) | **PASS** | [`tests/e2e/chat-attachment-file-serving.test.ts`](file:///D:/Sovra/tests/e2e/chat-attachment-file-serving.test.ts), [`tests/e2e/e2ee-key-vault-and-multi-device.test.ts`](file:///D:/Sovra/tests/e2e/e2ee-key-vault-and-multi-device.test.ts), [`tests/e2e/chat-realtime-two-sessions.test.ts`](file:///D:/Sovra/tests/e2e/chat-realtime-two-sessions.test.ts) |
| **7. Studio & Creator Features** | `sovra-studio-and-communication-phase3-4.test.ts` (17/17), `creator-studio-flagship.test.ts` (16/16), `creator-studio-parity.test.ts` (18/18) | **PASS** | [`tests/e2e/creator-studio-flagship.test.ts`](file:///D:/Sovra/tests/e2e/creator-studio-flagship.test.ts), [`tests/e2e/creator-studio-parity.test.ts`](file:///D:/Sovra/tests/e2e/creator-studio-parity.test.ts), [`tests/e2e/sovra-studio-and-communication-phase3-4.test.ts`](file:///D:/Sovra/tests/e2e/sovra-studio-and-communication-phase3-4.test.ts) |
| **8. Wallet & Payments** | `commercialization-monetization-engine.test.ts` (29/29), `creator-token-amm-and-gating.test.ts` (12/12), `sovra-superapp-ecosystem-modules.test.ts` (5/5) *(external fiat gateways not live-tested)* | **PASS (local)** | [`tests/e2e/commercialization-monetization-engine.test.ts`](file:///D:/Sovra/tests/e2e/commercialization-monetization-engine.test.ts), [`tests/e2e/creator-token-amm-and-gating.test.ts`](file:///D:/Sovra/tests/e2e/creator-token-amm-and-gating.test.ts) |
| **9. Referral System** | `apps/sovra-mobile/test/referral-system.test.ts` (10/10) | **PASS** | [`apps/sovra-mobile/test/referral-system.test.ts`](file:///D:/Sovra/apps/sovra-mobile/test/referral-system.test.ts) |
| **10. Governance & Blockchain** | `blockchain-explorer.test.ts` (15/15 spawning 4 `sovrad.exe` CometBFT nodes), `founder-governance-simulation.test.ts` (1/1), `go test -count=1 ./...` (10 Go packages) | **PASS** | [`tests/e2e/blockchain-explorer.test.ts`](file:///D:/Sovra/tests/e2e/blockchain-explorer.test.ts), [`tests/e2e/founder-governance-simulation.test.ts`](file:///D:/Sovra/tests/e2e/founder-governance-simulation.test.ts), [`chain/go.mod`](file:///D:/Sovra/chain/go.mod) |
| **11. Admin & Moderation** | `god-level-admin-console.test.ts` (19/19), `admin-systems-security-api.test.ts` (9/9), `community-jury-http.test.ts` (9/9), `services/moderation-worker/test/index.test.ts` (5/5), `packages/identity/test/principal-rbac.test.ts` (2/2) *(see `S9-M-03` `ANALYST` mismatch)* | **PASS** *(role exception)* | [`tests/e2e/god-level-admin-console.test.ts`](file:///D:/Sovra/tests/e2e/god-level-admin-console.test.ts), [`tests/e2e/admin-systems-security-api.test.ts`](file:///D:/Sovra/tests/e2e/admin-systems-security-api.test.ts), [`tests/integration/community-jury-http.test.ts`](file:///D:/Sovra/tests/integration/community-jury-http.test.ts) |
| **12. Notifications & Push** | `field-push-and-mute.test.ts` (6/6), `packages/messaging/test/blind-push.test.ts` (4/4), `tests/unit/blinded-push-relay.test.ts` (4/4) *(live external APNs/FCM not tested)* | **PASS (local)** | [`tests/e2e/field-push-and-mute.test.ts`](file:///D:/Sovra/tests/e2e/field-push-and-mute.test.ts), [`packages/messaging/test/blind-push.test.ts`](file:///D:/Sovra/packages/messaging/test/blind-push.test.ts), [`tests/unit/blinded-push-relay.test.ts`](file:///D:/Sovra/tests/unit/blinded-push-relay.test.ts) |
| **13. Android Application** | `whatsapp-lockscreen-call-standard.test.ts` (16/16), `apps/sovra-mobile/test/mobile-app.test.ts` (8/8), `apps/sovra-mobile/test/mobile-production-hardening.test.ts` (3/3), `pwa-manifest.test.ts` (2/2), `unbeatable_transformation.test.ts` (8/8) *(device APK runtime not rebuilt/run on phone)* | **PASS (unit/JS)** | [`apps/sovra-mobile/test/mobile-app.test.ts`](file:///D:/Sovra/apps/sovra-mobile/test/mobile-app.test.ts), [`apps/sovra-mobile/test/mobile-production-hardening.test.ts`](file:///D:/Sovra/apps/sovra-mobile/test/mobile-production-hardening.test.ts), [`tests/e2e/whatsapp-lockscreen-call-standard.test.ts`](file:///D:/Sovra/tests/e2e/whatsapp-lockscreen-call-standard.test.ts) |

---

## 3. Go Blockchain Package Breakdown (`go test -count=1 ./...`)

```text
?   github.com/sovra/chain/cmd/rotate-keys     [no test files]
ok  github.com/sovra/chain/cmd/sovrad          2.377s
ok  github.com/sovra/chain/consensus           1.265s
ok  github.com/sovra/chain/node                0.913s
ok  github.com/sovra/chain/p2p                 1.372s
ok  github.com/sovra/chain/privval             3.200s
ok  github.com/sovra/chain/store               2.058s
ok  github.com/sovra/chain/x/auth              3.407s
?   github.com/sovra/chain/x/bank              [no test files]
ok  github.com/sovra/chain/x/issuance/keeper   0.490s
ok  github.com/sovra/chain/x/issuance/types    1.132s
ok  github.com/sovra/chain/x/wasm              0.508s
?   github.com/sovra/chain/x/wasm/keeper       [no test files]
?   github.com/sovra/chain/x/wasm/types        [no test files]
?   github.com/sovra/chain/x/wasm/vm           [no test files]
```

*(Note: `blockchain-explorer.test.ts` and `sovrad.exe` logs also exposed compromised historical validator addresses still in active test keyring/config — see [`STAGE9_FORENSIC_AUDIT.md`](file:///D:/Sovra/docs/STAGE9_FORENSIC_AUDIT.md) finding `S9-C-01`.)*

---

## 4. Operational Drills & Production Hardening Drills Verified (`Batch C` — `20/20`)
- [`tests/reliability/production-deployment-drill.test.ts`](file:///D:/Sovra/tests/reliability/production-deployment-drill.test.ts): `1/1` (`19` drill steps passed)
- [`tests/reliability/destructive-backup-recovery-drill.test.ts`](file:///D:/Sovra/tests/reliability/destructive-backup-recovery-drill.test.ts): `4/4`
- [`tests/reliability/backup-restore-production-drill.test.ts`](file:///D:/Sovra/tests/reliability/backup-restore-production-drill.test.ts): `1/1`
- [`tests/reliability/cloud-deployment-artifacts.test.ts`](file:///D:/Sovra/tests/reliability/cloud-deployment-artifacts.test.ts): `7/7`
- [`tests/e2e/multi-device-auth-gate.test.ts`](file:///D:/Sovra/tests/e2e/multi-device-auth-gate.test.ts): `4/4`
- [`tests/unit/sovereign-discovery-feed.test.ts`](file:///D:/Sovra/tests/unit/sovereign-discovery-feed.test.ts): `3/3`

Note: Successful local backup/artifact unit drills do NOT validate live PostgreSQL, Docker Compose, or Kubernetes execution (`NOT_INSTALLED` locally — see [`STAGE9_PRODUCTION_READINESS.md`](file:///D:/Sovra/docs/STAGE9_PRODUCTION_READINESS.md)).
