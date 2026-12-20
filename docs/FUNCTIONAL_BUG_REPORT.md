# SOVRA — FUNCTIONAL BUG & WORKFLOW AUDIT REPORT

**Audit Baseline:** `D:\Sovra` (`main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`)  
**Verification Method:** Live HTTP execution against isolated strict-production servers (`:3097`, `:3098`, `:3099`), direct SQLite inspection, static code trace, and live `pnpm test` (`vitest run`).

---

## Live Functional Flow Matrix

| User / Admin Workflow | Executed Test Result | Verdict / Notes |
| :--- | :--- | :--- |
| Register account (`POST /api/user/register`), `0.0` balance, reject `balanceSov: 500` spoof | `200 OK`, balance `0`, spoof returned `403` | **PASS** |
| Second browser login (`POST /api/user/login`) alongside existing session | Old registration token returned `401` immediately | **FAIL (`FUNC-002`)** |
| Refresh token rotation & replay reuse detection (`POST /api/user/refresh`) | 1st `200`, reuse `401 (isCompromised: true)`, old token revoked `401` | **PASS** |
| Logout revocation (`POST /api/user/logout` -> `POST /api/feed/create`) | Subsequent authenticated request returned `401` | **PASS** |
| Profile update, post creation, like, comment, PNG upload + restart persistence | `200 OK`, post survived server kill & reboot on same storage | **PASS** |
| Chat message delete persistence (`POST /api/chat/send` -> `POST /api/chat/delete`) | HTTP `200`, yet `1` row remained in SQLite `direct_messages` | **FAIL (`FUNC-003`)** |
| Staking delegation / unbonding persistence across server restart | `unbonding_queue` seeded in JSON wiped on server reboot (`pendingCount: 0`) | **FAIL (`FUNC-001`)** |
| Concurrent HTTP P2P transfer (`15` simultaneous `10 SOV` from `100 SOV`) | `10` HTTP 200, `5` HTTP 400; final Alice=`0`, Bob=`100` | **PASS** |
| Mobile UI Screens (`FeedScreen`, `CreatorStudioDrawer`, `CommunityJuryScreen`) | Hardcoded `450.50 SOV`, fake `24580` analytics, fake `txHash` fallback | **FAIL (`FUNC-004`..`FUNC-006`)** |
| Footer `Privacy` & `Terms` links in web UI (`layout.view.ts`) | Opens user profile (`switchTab('me')`) instead of `/privacy` & `/terms` | **FAIL (`FUNC-007`)** |

---

## Functional Defect Register (All 11 Mandatory Fields)

### FUNC-001
- **Unique issue ID:** `FUNC-001`
- **Affected module:** Tokenomics, Staking & DePIN Bonds (`economy.routes.ts` / `database-engine.ts`)
- **Exact file and code location:** `scripts/routes/economy.routes.ts:53-74, 562-574, 616-654`; `scripts/database-engine.ts:3155-3236`
- **Evidence:** `ensureEconomyState()` stores `staking_delegations`, `unbonding_queue`, `seeder_bonds`, `patron_stakes`, `vesting_schedules`, `paid_handles`, `storage_rent_logs`, `pol_locks`, `claimable_staking_rewards`, and `economy_totals` on `sovraDb.db` and calls `dbAny.save?.()`. However, `SovraDatabaseEngine.load()` (`scripts/database-engine.ts:3155-3236`) constructs `this.db` from a hardcoded whitelist of property names that completely omits all 10 keys. During live restart check (`task-63630` / `phase-live-extra.mjs`), an unbonding queue entry seeded before restart resulted in `pendingCount: 0` immediately after reboot.
- **Reproduction steps:**
  1. Stake or undelegate SOV via `/api/blockchain/staking/delegate` or `/undelegate`.
  2. Restart `scripts/dev-server.ts` cleanly against the same `SOVRA_STORAGE_DIR`.
  3. Query staking status or `/api/blockchain/staking/mature`.
- **Business impact:** Users permanently lose staked funds, pending 14-day unbonding claims, and claimable staking rewards on every deploy or node restart.
- **Technical impact:** Data persisted to `dynamic-social-state.json` is dropped during deserialization whitelist construction in `load()`.
- **Severity:** **Critical**
- **Recommended fix:** Migrate all economy entities into normalized SQLite/Postgres tables (`SovraStore`) and whitelist/restore every collection cleanly during hydration.
- **Verification test:** Perform `delegate` -> `undelegate` -> server restart -> verify exact `unbonding_queue` entry and balance integrity persist.

### FUNC-002
- **Unique issue ID:** `FUNC-002`
- **Affected module:** Multi-Device Authentication & Session Management (`database-engine.ts`)
- **Exact file and code location:** `scripts/database-engine.ts:13293-13312`
- **Evidence:** In `loginUser()`, `isGenericDefaultWebDevice` matches `'web browser'`, `'desktop'`, `'mobile'`, etc. Whenever a user logs in without supplying a unique custom `deviceName`, the loop revokes ALL prior active sessions (`this.revokeToken(prevSession.token, 'Session rotation on re-login')`) AND overwrites `user.sessionToken`. Verified live in `task-63630`: registering `@live_alice` returned `regAliceToken`, calling `POST /api/user/login` with default payload caused subsequent authenticated requests with `regAliceToken` to fail with HTTP `401` (`regTokenStatusAfterSecondDefaultLogin: 401`).
- **Reproduction steps:**
  1. Register or login in Browser Tab A (`POST /api/user/register`).
  2. Login again in another browser or incognito session (`POST /api/user/login`) without custom `deviceName`.
  3. Attempt any authenticated action in Tab A; receive HTTP `401 Unauthorized`.
- **Business impact:** Unexpected forced logouts whenever users open the app on another browser or device, degrading retention and causing data loss on unsaved drafts.
- **Technical impact:** Overly aggressive session-fixation rotation conflates new independent logins with same-session cookie rotation.
- **Severity:** **High**
- **Recommended fix:** Only rotate/invalidate a matching existing session identifier/cookie (`req` cookie/device ID) on re-login rather than revoking all default-named sessions globally for that DID.
- **Verification test:** Login twice from distinct browsers (`POST /api/user/login`) and verify both bearer tokens remain valid until explicit logout or expiration.

### FUNC-003
- **Unique issue ID:** `FUNC-003`
- **Affected module:** Direct Messaging Deletion Persistence (`database-sqlite.ts`)
- **Exact file and code location:** `scripts/database-sqlite.ts:2829-2838` (vs table DDL at `scripts/database-sqlite.ts:423`)
- **Evidence:** `deleteChatMessage` executes `SELECT sender_did, recipient_did FROM chat_messages WHERE id = ?` and `DELETE FROM chat_messages WHERE id = ?` inside a swallowed `try/catch`, while the actual table in SQLite is named `direct_messages`. Verified live in `phase-live-extra.mjs`: `POST /api/chat/send` created `msg_1796613362471_1f7031e9be2122cc`, `POST /api/chat/delete` returned `200 OK` (`{ ok: true, deletedId }`), yet querying `direct_messages` in SQLite immediately afterward returned **`dmRowsStillInSqliteDirectMessagesTable: 1`**.
- **Reproduction steps:**
  1. Send a DM via `POST /api/chat/send`.
  2. Delete it via `POST /api/chat/delete`.
  3. Inspect `SELECT id FROM direct_messages WHERE id = ?` in `sovra-social.sqlite`.
- **Business impact:** Sensitive deleted messages remain persisted in database storage, violating user deletion expectations and GDPR erasure rules.
- **Technical impact:** Silent SQL `no such table: chat_messages` swallowed on every delete operation.
- **Severity:** **High**
- **Recommended fix:** Update both SQL statements in `deleteChatMessage()` to target `direct_messages`, assert ownership (`sender_did = ?`), return error states without swallowing exceptions, and trigger hard deletion across E2EE mailboxes.
- **Verification test:** Delete a sent DM via HTTP and assert `SELECT COUNT(*) FROM direct_messages WHERE id = ?` equals `0` AND survives restart/sync.

### FUNC-004
- **Unique issue ID:** `FUNC-004`
- **Affected module:** Mobile Creator Studio UI (`CreatorStudioDrawer.tsx`)
- **Exact file and code location:** `apps/sovra-mobile/src/components/CreatorStudioDrawer.tsx:40-68, 88-120`
- **Evidence:** Hardcodes fake analytics state (`views48h: 24580`, `watchTimeHours: 1842`, `unclaimedRoyaltiesSov: 482.75`) and fake transcode jobs (`job_hls_mesh_99`). Worse, `handleClaimPayout()` (`111-119`) catches failed or non-OK `/api/studio/monetization/claim-payout` responses in its `else` branch by generating a **fake client-side `txHash` (`Math.random().toString(16)`) and hardcoded `merkleRoot: '0x9b11e2f38d4a976c12e840a4'`** and zeroing out UI royalties as a fake success!
- **Reproduction steps:** Render `CreatorStudioDrawer` offline or while API returns `401`/`500`, click claim payout, and observe fabricated receipt modal.
- **Business impact:** Deceives creators with fake royalty payouts and fabricated cryptographic transaction hashes when payouts actually failed.
- **Technical impact:** Masking API failure branches with random client-side hashes breaks transactional integrity and user trust.
- **Severity:** **Critical**
- **Recommended fix:** Remove all hardcoded analytics/job mocks; query live backend endpoints; display explicit error banners when payout requests fail or return non-OK status.
- **Verification test:** Mock HTTP `500` on `/api/studio/monetization/claim-payout` in unit test and verify UI surfaces error state without displaying a receipt or zeroing royalties.

### FUNC-005
- **Unique issue ID:** `FUNC-005`
- **Affected module:** Mobile Feed & Checkout Components (`FeedScreen.tsx`, `SovereignCheckoutModal.tsx`, `SovereignHeroAnchorCard.tsx`, `api.ts`)
- **Exact file and code location:** `apps/sovra-mobile/src/screens/FeedScreen.tsx:1566, 3429`; `apps/sovra-mobile/src/components/SovereignCheckoutModal.tsx:51`; `apps/sovra-mobile/src/components/SovereignHeroAnchorCard.tsx:28`; `apps/sovra-mobile/src/services/api.ts:2410-2452`
- **Evidence:** Direct file reads confirmed `FeedScreen` passes static props `balance="450.50 SOV"` (`1566`) and `userBalanceSov={450.5}` (`3429`), matching default props in `SovereignCheckoutModal` (`51`) and `SovereignHeroAnchorCard` (`28`). Meanwhile `fetchValidators()` (`api.ts:2410-2452`) silently returns 4 hardcoded mock genesis validators (`val_1..val_4`, `4,250,000 SOV`) if API fetch fails or returns empty.
- **Reproduction steps:** Inspect `FeedScreen.tsx:1566, 3429` or register a fresh mobile user with `0.0 SOV` balance.
- **Business impact:** Users with `0 SOV` appear to have `450.50 SOV` and phantom validator staking data offline, causing checkout rejections or confusion.
- **Technical impact:** Mock development props remained wired in primary mobile UI screens instead of hydrated state from `/api/wallet/balance`.
- **Severity:** **High**
- **Recommended fix:** Remove hardcoded default balances and fallback validator arrays; bind components to live authenticated `/api/wallet/balance` state with loading skeletons and explicit offline indicators.
- **Verification test:** Render mobile `FeedScreen` for a `0.0 SOV` user offline and assert UI displays `0.00 SOV` / offline badge, never `450.50 SOV`.

### FUNC-006
- **Unique issue ID:** `FUNC-006`
- **Affected module:** Mobile Community Jury Moderation Screen (`CommunityJuryScreen.tsx`)
- **Exact file and code location:** `apps/sovra-mobile/src/screens/CommunityJuryScreen.tsx:29-52`
- **Evidence:** Direct inspection showed `useState<DisputeCase[]>` initializes two fabricated moderation cases (`disp_2026_01` against `@david_p2p` with `142` votes; `disp_2026_02` against `@defi_alpha` with `85` votes) and only replaces them if `/api/moderation/cases` returns `data.cases.length > 0`.
- **Reproduction steps:** Open `CommunityJuryScreen` on a clean production node with `0` active disputes.
- **Business impact:** Displays fabricated defamatory dispute allegations against `@david_p2p` and `@defi_alpha` to end users when moderation queue is empty.
- **Technical impact:** Hardcoded initial array fails to handle empty-queue (`0` rows) state properly.
- **Severity:** **Medium**
- **Recommended fix:** Initialize `activeCases` to `[]`, show loading spinner while fetching, and render an explicit empty state ("No active community jury disputes") when `cases.length === 0`.
- **Verification test:** Stub empty `GET /api/moderation/cases` (`{ ok: true, cases: [] }`) and assert `CommunityJuryScreen` renders empty state without mock cases.

### FUNC-007
- **Unique issue ID:** `FUNC-007`
- **Affected module:** Consumer Web Footer Legal Navigation (`layout.view.ts`)
- **Exact file and code location:** `scripts/views/layout.view.ts:10257-10261` (vs backend routes `scripts/dev-server.ts:10201-10299`)
- **Evidence:** While `dev-server.ts` serves real `/privacy` and `/terms` compliance pages (`10201-10299`), the rendered homepage footer (`layout.view.ts:10258-10260`) sets `onclick="switchTab('me')"` on `About`, `Privacy`, and `Terms` spans (`homePrivacyTermsSwitchTabMePresent: true` confirmed in live HTTP `GET /` response `task-63630`).
- **Reproduction steps:** Click `Privacy` or `Terms` in the consumer web footer; observe app switches to Profile (`Me`) tab rather than opening `/privacy` or `/terms`.
- **Business impact:** Users cannot access legal policies from the main consumer UI; fails App Store / Play Store / GDPR transparency review.
- **Technical impact:** Broken client click handler ignores implemented server routes.
- **Severity:** **Medium**
- **Recommended fix:** Replace `onclick="switchTab('me')"` with semantic `<a href="/privacy">` and `<a href="/terms">` anchors.
- **Verification test:** Assert live `GET /` HTML contains `href="/privacy"` and `href="/terms"` linking cleanly to HTTP `200` compliance pages.

### FUNC-008
- **Unique issue ID:** `FUNC-008`
- **Affected module:** Partially Unbuilt Legacy / Duplicate Frontend Modules & Failing Automated Tests
- **Exact file and code location:** `packages/messaging/test/chat-engine.test.ts`; `services/api/test/security.test.ts`; `tests/reliability/cloud-deployment-artifacts.test.ts:127`; `tests/e2e/browser-script-syntax-gate.test.ts:20, 28`; `apps/sovra-mobile/src/services/api.ts:1597-1614` (`deleteChatMessage` returns `{ ok: true }` on catch!)
- **Evidence:**
  1. Running full `pnpm test` (`vitest run`) exited `1` with **`112 failed | 286 passed (398 files)`** (`453 failed | 2349 passed | 631 skipped`). Even self-contained tests without server dependency fail: `packages/messaging/test/chat-engine.test.ts` throws `Missing cryptographic sharedRootSecret`; `services/api/test/security.test.ts` fails balance (`0` vs `500`) and transfer signature tests (`400` vs `200`); `cloud-deployment-artifacts.test.ts:127` fails regex `/"3001:3001"/`; `browser-script-syntax-gate.test.ts:28` throws `SyntaxError: Invalid or unexpected token` in its offline template regex fallback.
  2. `apps/sovra-mobile/src/services/api.ts:1610-1613` (`deleteChatMessage`) and `2372-2378` (`removeSavedVideo`) return `{ ok: true }` inside `catch` / non-`res.ok` paths, falsely telling UI callers mutations succeeded when offline or rejected.
- **Reproduction steps:** Execute `pnpm test` (`vitest run`) on `HEAD` and inspect `apps/sovra-mobile/src/services/api.ts:1597-1614`.
- **Business impact:** Unreliable regression safety net in CI/CD and deceptive mobile UX when offline/server errors occur.
- **Technical impact:** Drifted unit/E2E suites mixed with silent-success network error handlers.
- **Severity:** **High**
- **Recommended fix:** Fix broken unit tests against updated zero-trust contracts, spin up ephemeral test server cleanly in E2E test harness setup, and return `{ ok: false, error }` on non-OK HTTP/catch paths in `apps/sovra-mobile/src/services/api.ts`.
- **Verification test:** Run `pnpm test` in CI without external manual server pre-launch and require `0` failures and explicit fail tests on API 500/offline paths.
