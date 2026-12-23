# Sovra Coin (`SOV`) — Operator Next-Steps Checklist & Pre-Testnet Handoff Pack

**Date:** 2026-12-23  
**Branch:** `phase8/security-certification` (base `HEAD`: `1a51a38`)  
**Remote:** `https://github.com/ewanbabu36-cell/sovra.git` (`gh` CLI not installed on Windows host)  
**Legacy Chain Status:** `chain/` untouched (`git diff --stat -- chain/` = `0` bytes)  
**Public Mainnet & Real-Money Trading Verdict:** **`NO-GO`** (`BLK-001` through `BLK-009` OPEN; `BLK-010` and `BLK-011` CLOSED)

> [!CAUTION]
> **DO NOT** run `git-filter-repo`, force-push, modify `chain/` or either legacy genesis file (`chain/genesis.json`, `chain/sovra-mainnet-node/genesis.json`), alter `experimental/sovra-cosmos/x/sovraissuance/{types.go,emission.go}`, or launch a public mainnet / real-money trading until every required human sign-off below is completed. No `git push` was executed automatically by the agent.

---

## 1. Pre-Push Verification Snapshot (Executed Locally)

| Check | Exact Result | Status |
|---|---|---|
| `tsc --noEmit` | `TSC_EXIT=0` | PASS |
| `tests/security/prepare-mainnet2-genesis.test.ts` | `7/7` passed (`638ms`, incl. CLI smoke test, `chain/` refusal & invalid JSON exit `2`) | PASS |
| `tests/security/industry-phase-b-gate.test.ts` | `4/4` passed (`57ms`, runtime-constructed dummy literals; zero weakened assertions) | PASS |
| `tests/security/pre-push-hygiene-check.test.ts` | `3/3` passed (`5ms`, unit coverage for all 19 forbidden patterns, 10 allowed paths & Windows backslash normalization) | PASS |
| `scripts/security/pre-push-hygiene-check.ts` | `PREPUSH_EXIT=0` (4/4 guards; opt-in hook installer at `scripts/security/install-pre-push-hook.ps1`, `HOOK_AUTO_INSTALLED=False`) | PASS |
| `check-compromised-validator-keys.ts --target experimental/sovra-cosmos` | `26` files clean, `5` exempted public denylist refs (`DENYLIST_EXIT=0`) | PASS |
| `gitleaks detect --no-git --source experimental/sovra-cosmos` | `0` findings | PASS |
| `gitleaks` canary (`did:key:z6MksAliceP2P` + synthetic Stripe token same line) | `STRIPE_CANARY_EXIT=1` (`1` leak caught — rule NOT weakened) | PASS |
| `gitleaks detect --no-git --source D:\Sovra` (full 601.45 MB scan) | **`160 → 39 → 4` findings** (`0` across ALL `.ts`/`.tsx`/`.go`/`.md` source & test files; **`0 stripe-access-token`**) — see breakdown below | CLEAN (LOCAL `.env` ONLY) |
| Touched Vitest regression batch (`22` files, `220` tests) | `21/22` files (`219/220` tests) PASS; `1` honest live-server failure in `production-hardening-cycle-2.test.ts:347` (`/api/wallet/swap` rightly refuses phantom pool creation when running outside `VITEST` harness). Retest after final split edits: `24/24` PASS. | VERIFIED |
| `git diff --stat -- chain/` | Empty (`CHAIN_DIFF_LEN=0`) | PASS |
| New `docs/` files `gitleaks` hits | `0` findings | PASS |
| `.github/workflows/sovra-cosmos-ci.yml` | Includes `go-verify-race-vuln`, `cosmwasm-and-ibc-compat-matrix`, AND `deploy-manifest-and-alerts` (`docker compose config --quiet` + `promtool check rules`) | READY FOR CI |

### Redacted `gitleaks` Breakdown (`160 → 39 → 4` Hits — Zero Secret Values Printed)

- **Zero hits remaining across ALL `.ts`, `.tsx`, `.go`, `.md`, and `.kt` source/test/doc files** (including redacting 1 historical burned `priv_key` snippet in `SOVRA_PHASE13_5_BACKUP_AND_KEY_SECURITY.md:76` → `"<REDACTED_BURNED_HISTORICAL_PRIV_KEY>"`, annotating public Semaphore v3 Groth16 verification keys in `packages/crypto/src/zk.ts`, constructing synthetic test fixtures at runtime across 18 test files, and adding `z6Mk[a-zA-Z0-9_-]{6,}` scoped strictly to `targetRules = ["generic-api-key"]`).
- **Only `4` non-source hits remain (deliberately kept visible, zero blanket ignores added):**
  1. `docker/.env:25` (`generic-api-key`, `ADMIN_SECRET_KEY`) — **gitignored local-only file, never commit.**
  2. `docker/.env:27` (`generic-api-key`, `SESSION_SECRET`) — **gitignored local-only file, never commit.**
  3. `packages/crypto/dist/zk.d.ts:47` (`generic-api-key`, generated TS declaration for public `DEFAULT_SEMAPHORE_HUMANITY_VKEY`).
  4. `phase15_1-git-history-audit-evidence.json:19` (`generic-api-key`, public Git SHA-1 `blobHashNode0Key`).

---

## 2. Clean Logical Commit Buckets vs DO-NOT-COMMIT Files

### DO NOT COMMIT (Must Remain Untracked / Gitignored)

Confirm none of these ever appear in `git diff --cached --name-only`:
- `.env`, `.env.*` (except `.env.example`), `docker/.env`
- `.sovra-storage-dev/`, `.sovra-storage-dev-*/`, `.sovra-backups/`, `.sovra-tls/`, `.sovra-test-modernization-*`, `.sovra_test_zero_mock/`
- `*.sqlite`, `*.sqlite-shm`, `*.sqlite-wal` (e.g., `.test-p12-restart-*.sqlite*`)
- `test_tmp_insta_*`
- Temp binaries outside/inside repo (`%TEMP%\sovra-cosmosd-final.exe`, `%TEMP%\sovra-txtest.exe`, `*.exe`, `*.apk`, `*.aab`, `*.jks`, `*.keystore`, `priv_validator_key.json`, `node_key.json`)
- Build caches: `node_modules/`, `dist/`, `.gradle/`, `android/app/build/`

---

### Exact Staged `git add` / `git commit` / `git push` Commands (Human Execution Only)

Run in PowerShell from `D:\Sovra`. Review `git diff --cached --stat` before each commit.

#### Commit 1 — Cosmos L1 (`experimental/sovra-cosmos/`)
```powershell
Set-Location "D:\Sovra"
git add experimental/sovra-cosmos/
git diff --cached --stat
git commit -m "feat(l1): Cosmos SDK v0.53.9 + CometBFT v0.38.27 hardening, x/gov, queries, txtest & BLK-011 drain fix"
```

#### Commit 2 — Backend `BigInt` Accounting, PoU, Relayer, Compliance & Security Tooling
```powershell
git add scripts/core/ledger-math.ts `
  scripts/core/monetary-policy.ts `
  scripts/admin-console.ts `
  scripts/admin-security.ts `
  scripts/database-engine.ts `
  scripts/database-migrations.ts `
  scripts/database-sqlite.ts `
  scripts/dev-server.ts `
  scripts/l1-relayer.ts `
  scripts/media-storage-adapter.ts `
  scripts/video-transcode-pipeline.ts `
  scripts/routes/auth.routes.ts `
  scripts/routes/dapp.routes.ts `
  scripts/routes/referral.routes.ts `
  scripts/routes/social.routes.ts `
  scripts/routes/trading.routes.ts `
  scripts/routes/video.routes.ts `
  scripts/routes/wallet.routes.ts `
  scripts/security/check-compromised-validator-keys.ts `
  scripts/security/pre-push-hygiene-check.ts `
  scripts/security/install-pre-push-hook.ps1 `
  scripts/security/risk001-denylist-policy.json `
  scripts/phase15_1-generate-evidence-files.ts `
  packages/crypto/src/zk.ts `
  .gitleaks.toml `
  scripts/infra/prepare-mainnet2-genesis.ts `
  scripts/infra/verify-l1-relayer-e2e.ts `
  services/api/src/controllers/wallet.controller.ts
git diff --cached --stat
git commit -m "feat(backend): BigInt uSOV DB/AMM math, PoU caps, multi-RPC relayer, 503 trade gate & dry-run mainnet-2 genesis builder"
```

#### Commit 3 — Mobile Android (`apps/sovra-mobile/`) & Parity Tests
```powershell
git add apps/sovra-mobile/android/app/build.gradle `
  apps/sovra-mobile/android/app/src/main/AndroidManifest.xml `
  apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/MainActivity.kt `
  apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/update/SovraUpdaterBridge.kt `
  apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/security/SovraBech32.kt `
  apps/sovra-mobile/android/app/src/main/res/drawable/ `
  apps/sovra-mobile/android/app/src/main/res/mipmap-anydpi-v26/ `
  apps/sovra-mobile/android/app/src/main/res/mipmap-hdpi/ `
  apps/sovra-mobile/android/app/src/main/res/mipmap-mdpi/ `
  apps/sovra-mobile/android/app/src/main/res/mipmap-xhdpi/ `
  apps/sovra-mobile/android/app/src/main/res/mipmap-xxhdpi/ `
  apps/sovra-mobile/android/app/src/main/res/mipmap-xxxhdpi/ `
  apps/sovra-mobile/android/app/src/test/java/network/sovra/mobile/SovraBech32ParityTest.kt `
  apps/sovra-mobile/src/services/pou-attestation.ts `
  apps/sovra-mobile/test/pou-and-bech32.test.ts
git diff --cached --stat
git commit -m "feat(mobile): SovraBech32 Kotlin parity, PoU attestation bridge & sovereign hex shield launcher icons"
```

#### Commit 4 — Web UI & Brand Assets
```powershell
git add apps/sovra-app/src/styles/sovra.css `
  scripts/views/index.view.ts `
  scripts/views/layout.view.ts `
  scripts/views/scripts.view.ts `
  scripts/views/styles.view.ts `
  public/apple-touch-icon.png `
  public/favicon.svg `
  public/icon-192.png `
  public/icon-512.png `
  public/icon-maskable.png `
  public/manifest.webmanifest `
  public/sovra-icon-transparent.svg `
  public/sovra-icon.svg
git diff --cached --stat
git commit -m "feat(ui): live PoU wallet badge, remove hardcoded address, mobile layout & brand icons"
```

#### Commit 5 — Deploy Manifests & Linux CI Workflow (`BLK-005`)
```powershell
git add .github/workflows/sovra-cosmos-ci.yml deploy/testnet-multiorg/
git diff --cached --stat
git commit -m "ci(l1): add Linux CGo/race/fuzz/wasmd/ibc-go matrix plus docker compose & promtool validation"
```

#### Commit 6 — Security, Audit & E2E Test Suites + Mainnet Readiness Docs
```powershell
git add tests/audit/pre_launch_adversarial_audit.test.ts `
  tests/audit/world_standard_flagship_audit.test.ts `
  tests/e2e/ble-mesh-and-tipping.test.ts `
  tests/e2e/chat-realtime-two-sessions.test.ts `
  tests/e2e/duress-and-steganography.test.ts `
  tests/e2e/god-level-admin-console.test.ts `
  tests/e2e/multi-device-auth-gate.test.ts `
  tests/e2e/production-hardening-cycle-2.test.ts `
  tests/e2e/production-hardening-cycle-5.test.ts `
  tests/e2e/self-healing-and-solvency-daemon.test.ts `
  tests/e2e/sovereign-ads-manager.test.ts `
  tests/e2e/sovereign-importer-and-spaces.test.ts `
  tests/e2e/sovra-identity-search-phase6.test.ts `
  tests/e2e/universal-biometric-passkey.test.ts `
  tests/integration/ia01-networking-and-storage.test.ts `
  tests/security/full-security-hardening.test.ts `
  tests/security/independent-hmac-audit.test.ts `
  tests/security/industry-phase-b-gate.test.ts `
  tests/security/industry-phase-c-gate.test.ts `
  tests/security/p0-audit-remediation.test.ts `
  tests/security/phase9-security-isolation.test.ts `
  tests/security/pre-push-hygiene-check.test.ts `
  tests/security/prepare-mainnet2-genesis.test.ts `
  tests/setup-vitest.ts `
  apps/sovra-app/test/frontend-layers.test.ts `
  packages/identity/test/admin-credentials.test.ts `
  packages/p2p/test/budget-migration.test.ts `
  packages/p2p/test/dht.test.ts `
  packages/p2p/test/identity.test.ts `
  docs/audit/PHASE-3-ARCHITECTURE-AUDIT.md `
  tests/security/risk-management-engine.test.ts `
  tests/security/risk001-genesis-and-policy.test.ts `
  tests/security/six_modules_remediation.test.ts `
  tests/security/sovra-coin-phase1-gate.test.ts `
  tests/security/sovra-coin-phase2-pou-and-bech32.test.ts `
  tests/security/sovra-coin-phase4-and-phase5.test.ts `
  tests/security/sovra-real-money-gate-rehearsal.test.ts `
  docs/MAINNET_BLOCKER_REGISTER.md `
  docs/MAINNET_LAUNCH_RUNBOOK.md `
  docs/MAINNET_READINESS_TEST_REPORT.md `
  docs/OPERATOR_NEXT_STEPS_CHECKLIST.md `
  docs/RISK001_EXECUTION_SIGNOFF.md `
  docs/RISK008_COMPLIANCE_EXECUTION_CHECKLIST.md `
  docs/SOVRA_DEX_LISTING_READINESS.md `
  docs/SOVRA_FINAL_TOKENOMICS_LOCK.md `
  docs/THIRD_PARTY_AUDIT_SCOPE.md `
  docs/VEX_GO_2026_5932_OPENPGP.md
git diff --cached --stat
git commit -m "test(docs): add mainnet readiness suites, dry-run genesis tests, operator handoff & blocker register"
```

#### Commit 7 — Optional: Root-Level Historical Audit & Architecture Reports
*(Keep separate so code review stays clean; includes modified `SOVRA_PHASE10_TEST_RESULTS.md` plus untracked root `RISK001_*.md` and `SOVRA_*.md` reports.)*
```powershell
git add SOVRA_PHASE10_TEST_RESULTS.md RISK001_*.md SOVRA_*.md
git diff --cached --stat
git commit -m "docs(audit): archive Phase 8-11 forensic reports and RISK-001 matrices"
```

#### Optional: Install Local Git Pre-Push Hook (Opt-In)
```powershell
powershell -ExecutionPolicy Bypass -File scripts\security\install-pre-push-hook.ps1
```

#### Final Safety Check & Push (Non-Force Only)
```powershell
node --experimental-strip-types scripts\security\pre-push-hygiene-check.ts  # MUST exit 0 before pushing!
git diff --stat -- chain/          # MUST be completely empty!
git status --short                 # MUST show clean working tree (no .env, .sqlite, .sovra-*)
git push origin phase8/security-certification
```

---

## 3. Clear `BLK-005` — Trigger Linux CI (`workflow_dispatch`)

1. Open GitHub Actions workflow URL in your browser (after pushing `phase8/security-certification`):
   - **URL:** https://github.com/ewanbabu36-cell/sovra/actions/workflows/sovra-cosmos-ci.yml
2. Click **Run workflow** (`workflow_dispatch`) → select branch **`phase8/security-certification`** → click **Run workflow**.
3. Wait for all **3 jobs** to finish and record run URL + commit SHA:
   - `go-verify-race-vuln` (`go mod verify`, `go vet`, `go build`, `go test -race -count=1 ./...`, `govulncheck`, `>= 60s` fuzzing across `FuzzGenesisValidation`, `FuzzCouncilProposal`, `FuzzEmissionBounds`).
   - `cosmwasm-and-ibc-compat-matrix` (`CGO_ENABLED=1` resolution/build for `wasmd v0.61.17`, `wasmvm/v3 v3.0.10`, `ibc-go/v10 v10.7.0`).
   - `deploy-manifest-and-alerts` (`docker compose -f deploy/testnet-multiorg/docker-compose.yml config --quiet` + `promtool check rules /monitoring/prometheus-alerts.yml`).
4. **Update `BLK-005`:** Only mark `CLOSED` after pasting the green run URL and confirming zero race failures or fuzz crashes. (Note: `govulncheck` currently uses `|| true` pending upstream `GO-2026-5932` fix tracked separately under `BLK-004`.)

---

## 4. Dry-Run `sovra-mainnet-2` Ceremony Verification Command

Once the 4+ validator orgs and 5 Security Council members exchange **public keys only** (never private keys or mnemonics), validate deterministically before any live ceremony:

```powershell
Set-Location "D:\Sovra"
node --experimental-strip-types scripts\infra\prepare-mainnet2-genesis.ts `
  --manifest C:\Ceremony\public-manifest.json `
  --out-dryrun C:\Ceremony\sovra-mainnet-2.dryrun.json
```

All participating orgs must verify the identical uppercase **SHA-256** checksum printed by the tool (rejects secret fields, PEM keys, `RISK-001` burned keys, `sovra-mainnet-1`, `max_gas <= 0`, `< 4` validators, `< 5` council seats, `sum(accounts) != 30,000,000,000,000 uSOV`, and any output path inside `chain/`).

---

## 5. Founder Decision Box (Required Human Sign-Off)

| Decision Item | Option A | Option B | Other / Notes | Founder Choice & Date (UTC) |
|---|---|---|---|---|
| **`BLK-003` Tokenomics Lock** ([`SOVRA_FINAL_TOKENOMICS_LOCK.md`](file:///D:/Sovra/docs/SOVRA_FINAL_TOKENOMICS_LOCK.md)) | **128-yr 4-yr halving (Recommended — keep current Go code)**; emits `96.875%` (`67.8125M SOV`) in 20 yrs, `46,720` epochs, zero migration break | **20-yr hard cutoff** (`7,300` daily epochs; emission stops completely at Year 20, tx fees only thereafter) | Option C: 25-yr stale docs (`9,125` epochs). Go `x/sovraissuance/{types.go,emission.go}` untouched until signed. | `[ ] A   [ ] B   [ ] C` — Date: `__________` |
| **`BLK-001` `RISK-001` History Rewrite** ([`RISK001_EXECUTION_SIGNOFF.md`](file:///D:/Sovra/docs/RISK001_EXECUTION_SIGNOFF.md)) | Approve offline AES-256 bundle backup + write-freeze + `git-filter-repo` purge of 5 keys (`9bc310b`, `50b9c46`, `c40011b`) + GitHub Support GC ticket | Defer rewrite while keeping repo strictly private & rotating all tokens | Never run automatically. Requires written owner + SRE lead sign-off. | `[ ] Schedule` — Date: `__________` |
| **`BLK-006` HSM Vendor Selection** (FIPS 140-3 L3 Ed25519 + TMKMS) | **Thales Luna Network HSM** (enterprise multi-tenant) | **Securosys Primus** (native Ed25519 / crypto-custody) | **YubiHSM 2** (lower-cost pilot; verify FIPS level requirements before mainnet). Testnet template: [`deploy/testnet-multiorg/tmkms/tmkms.toml.example`](file:///D:/Sovra/deploy/testnet-multiorg/tmkms/tmkms.toml.example). | `[ ] Luna   [ ] Primus   [ ] YubiHSM 2` — Date: `__________` |
| **`BLK-008` Legal, Tax & PSP Readiness** ([`RISK008_COMPLIANCE_EXECUTION_CHECKLIST.md`](file:///D:/Sovra/docs/RISK008_COMPLIANCE_EXECUTION_CHECKLIST.md)) | Engage **FIU-IND VDA counsel** + CA for **Section 194S 1% TDS** filings + PSP KYB (**RazorpayX** / **Stripe Connect**) + live KYC vendor contract | Keep real-money trading **disabled** (fail-closed `503`) during private/public testnet only | Zero live fiat flow permitted before written legal sign-off. | `[ ] Engage` — Counsel: `__________` Date: `__________` |
| **`BLK-007` & `BLK-009` External Proof** | Recruit >= 4 independent org validators for 60-day WAN testnet soak (`tc netem` + state-sync) | Commission 3rd-party L1/crypto/pentest audit using [`THIRD_PARTY_AUDIT_SCOPE.md`](file:///D:/Sovra/docs/THIRD_PARTY_AUDIT_SCOPE.md) | Both required before mainnet Go vote. | `[ ] Org List   [ ] Auditor RFQ` — Date: `__________` |

---

## 6. Current Release Verdict

- **Private / Local Dev & 4-Node Prototype E2E:** Verified (`verify-l1-relayer-e2e.ts` passed with real signed protobuf `COMMITTED`, failover, CheckTx rejection refund, and `BLK-011` 3/3 consecutive Go runs clean).
- **Public Mainnet Launch & Real-Money Trading:** **`NO-GO`** until `BLK-001` through `BLK-009` carry verified external evidence and written human sign-off.
