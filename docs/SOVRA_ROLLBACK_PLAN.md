# SOVRA — Controlled Rollback & Incident Recovery Plan

> **Baseline Anchor:** Git commit `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6` (`main`)  
> **Safety Principle:** Never roll back `P0` security fixes silently in live production. If a regression breaks critical availability during rollout, drain traffic, isolate the affected service/container, roll back strictly at the binary/release tag level while keeping authentication, monetary invariants, and network perimeter blocks active, or enable explicit temporary incident flags only under operator approval.

---

## 1. Monorepo Code & Build Artifact Rollback Procedure

1. **Snapshot Current State Before Reverting:**
   - Capture active working tree diff for forensics: `git diff > sovra-pre-rollback.patch` (never discard uncommitted logs/configs blindly).
   - Export current SQLite WAL database snapshot cleanly via [sovra-backup-restore.ts](file:///D:/Sovra/scripts/sovra-backup-restore.ts) and snapshot PostgreSQL before schema/code transitions.
2. **Targeted Module / Container Rollback:**
   - **API / Backend Container:** Pin previous signed container image digest in Compose (`docker/docker-compose.production.yml` or `docker/docker-compose.decoupled.yml`) rather than rebuilding unverified images.
   - **Workspace Packages (`packages/*`, `nodes/*`, `services/api`):** If reverting any TypeScript source under `packages/`, `nodes/`, or `services/api/`, **always** recompile matching `dist/` outputs (`tsc -p <pkg>/tsconfig.json`) because runtime scripts resolve `dist/*.js`.
   - **Web Client Bundle:** Re-run `node --experimental-strip-types scripts/build-client-bundle.ts` (with `BUNDLE_SOURCE_MAP=false` in production) to resync `apps/sovra-app/dist/` and `chain/cmd/sovrad/static/`.
   - **Go L1 Binary (`chain/sovrad`):** Rebuild cleanly with `cd chain && go build -o sovrad ./cmd/sovrad && go test -count=1 ./...` so static assets and consensus/privval binaries stay in lockstep.

---

## 2. Database & State Integrity Preservation

- **SQLite (`sovra-social.sqlite`):** Never overwrite an active WAL-mode `.sqlite` file while a Node process holds open handles. Stop `dev-server.ts`, preserve `-wal` and `-shm` alongside the `.sqlite` file, restore from SHA-256 verified backup snapshot, and re-verify NTFS/POSIX ACLs (`icacls` / `chmod 0700`/`0600`) after restore.
- **IBC Bridge & Tipping Atomicity:** All `createBridgeTransfer` and `processTip` debits run inside `BEGIN IMMEDIATE` transactions; a failed rollback leaves SQLite untouched, so binary rollbacks do not corrupt balance invariants provided transactions were committed cleanly.

---

## 3. Scoped Emergency Compatibility Flags (Use Only With Explicit Approval)

If an unforeseen legacy client integration breaks during rollout, **prefer targeted forward fixes**. Only as a temporary time-boxed bridge:
- **Legacy Static-Salt SHA-256 PIN Migration Window:** Setting `SOVRA_ALLOW_LEGACY_PIN_UPGRADE=true` temporarily re-enables verification/auto-upgrade of legacy fixed-salt SHA-256 PIN records during login for un-migrated accounts. Clear immediately after user migration batch completes.
- **Metrics Scraper Cutover Window:** Configure `METRICS_BEARER_TOKEN` in Prometheus before cutting off legacy scrapers (`ADMIN_SECRET_KEY` is accepted as fallback, though separate `METRICS_BEARER_TOKEN` is strongly preferred).
- **Android Universal Links / AASA Transition:** Update `SOVRA_APPLE_TEAM_ID` and `SOVRA_ANDROID_CERT_SHA256` environment variables dynamically; no code rebuild required on server.

---

## 4. Rollback Verification Gate

After any rollback or emergency flag adjustment, run before reopening public traffic:
1. `./node_modules/.bin/vitest.cmd run tests/security/master_zero_trust_certification.test.ts` (must pass `9/9`).
2. `cd chain && go test -count=1 ./...` (must exit `0`).
3. Verify `GET /assets/sovra.css.map` -> `404`, `GET /metrics` (unauth) -> `401`, and `POST /api/user/register` with `balanceSov: 1000` -> `403`.
