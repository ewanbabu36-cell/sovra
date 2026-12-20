# SOVRA — Git Security Baseline (Phase 0)

> **Repository:** `D:\Sovra`  
> **Active Branch / HEAD:** `main` @ `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`  
> **Scope:** Git branch/tag topology, historical secret scan (`git --all`), and `.gitignore` / tracked artifact boundaries

---

## 1. Branch & Tag Topology Drift

The active workspace is on **`main`**, NOT the previously reported `remediation/p0-phase4.0-database-modernization`. Both local/remote branches and baseline tags coexist:

- **Other Branches Identified:** `phase1-baseline-branch`, `recovery/history-remediation-phase15-3`, `remediation/critical-security-hardening`, `p0-p1-stability-hardening`, `p0-phase2-security-hardening`, `p0-phase3-final-hardening`, `p0-phase3.1-hmac-and-regression`, `p0-phase3.3-defect-remediation`, `p0-phase3.5-security-remediation`, `p0-phase3.6-csp-and-eviction-remediation`, `p0-phase3.8-admin-csp-remediation`, `p0-phase4.0-database-modernization`, `test-scrub-verification`.
- **Tags Identified:** `audit-pqc-zk-baseline`, `backup/dc0ab30-pre-phase2`, `baseline-god-level-audit`, `phase1-baseline-start`, `phase1-remediation-complete`, `pre-remediation-phase2`, `pre-remediation-phase3`.

---

## 1b. Recent Commit History (`git log -n 15 --oneline`)

| Commit | Summary |
| :--- | :--- |
| `e91d5dc` *(HEAD)* | `feat(enterprise): Postgres/Redis persistence, autonomous L1 relayer, KYC/banking rails & hardened infra` |
| `6c0e705` | `checkpoint(live): baseline studio fixes and initial unit test suite` |
| `c212152` | `feat(core): remediate core system deficiencies with DePIN storage tiering, blinded push relay, discovery feed, and passkey onboarding` |
| `7bc52bb` | `feat(core): Phase 4 Facebook-parity protocol expansion (PSI, sharded storage, geohash escrow marketplace, on-device HNSW vector search)` |
| `577c6b8` | `feat(core): protocol challenges remediation, resilient HLS streaming, and master audit reports` |
| `7c5461f` | `chore(baseline): checkpoint state before god-level independent audit` |
| `e0953d4` | `feat(security): complete Phase 2.1 & 2.2 independent verification and final integrity gate` |
| `e9fd8d8` | `feat(security): complete Phase 1 critical security & financial safety remediation (E2EE enforcement, financial settlement state machine, SEC-07 cookie hardening & refresh rotation)` |
| `c745195` | `feat: complete independent security audit remediation (Targets A, B, C, D) and 10 production audit reports` |
| `3ed3284` | `Phase 16.1: cryptographic hardening, audit remediation, and zero-trust protocol integrity` |
| `e0ea302` | `Phase 16: zero-trust codebase sanitization and financial quarantine` |
| `e288702` | `Phase 15.6: independent recovery integrity audit` |
| `9fc238e` | `feat(consensus): SOVRA Phase 15.5 — live recovery activation, four-node proof & independent release verification` |
| `7dc7b7b` | `feat(consensus): Phase 15.4 live consensus validator rotation integration & trust recovery` |
| `e983be1` | `feat(security): Phase 15.3 - validator transition boundary proof, cryptographic identity verification & git forensic remediation` |

---

## 2. Historical Git `--all` Sensitive Path Inventory

Historical object traversal across all refs (`--all`) identified **7** sensitive-pattern paths:

| Historical Path | Commit / Context | Classification | Current Remediation Status |
| :--- | :--- | :--- | :--- |
| `chain/mytestnet/node0..4/validator*.key.json` (`5` files) | Commit `9bc310b615` *(historically reachable via Git history/refs)* | **CRITICAL P0 (`SEC-GIT-01`) — Compromised Private Validator / Governance Keys** | **UNRESOLVED / CRITICAL:** 4 of 5 compromised seats remain active in [genesis.json](file:///D:/Sovra/chain/sovra-mainnet-node/genesis.json#L41-L76) under a `3-of-5` threshold (`required_approvals: 3`). |
| `apps/sovra-mobile/android/app/src/main/assets/bundle.js.map` | Deleted in working tree, still present in Git history | **Low/Medium (`EXP-MAP-01`)** — Client Source Map | Client JS map deleted in working tree; still in Git history. Meanwhile live server still serves `/assets/sovra.css.map` (`859,926` bytes). |
| `tests/fixtures/semaphore_16_vkey.json` | Test fixtures | **Informational (False Positive for Secret)** | Public Semaphore Groth16 verification key (non-secret fixture). |

---

## 3. Tracked vs Ignored Secret-Surface Files (`Get-ChildItem -Filter .env*`)

Only two `.env*` files exist in the workspace outside `.git/` and `node_modules/`:
- `D:\Sovra\.env.example` (tracked template)
- `D:\Sovra\docker\.env` (untracked placeholder template)

| File | Tracked Status | Security Assessment |
| :--- | :--- | :--- |
| `.env.example` ([.env.example](file:///D:/Sovra/.env.example)) | Tracked in Git | Template file. |
| `docker/.env` ([docker/.env](file:///D:/Sovra/docker/.env)) | Untracked (not in `git ls-files`) | Contains placeholder secrets (`POSTGRES_PASSWORD`, `ADMIN_SECRET_KEY`, etc.), plus **missing `.dockerignore`** creates high risk of bundling local `.env` or `.sovra-storage-dev` if populated locally prior to `docker build`. |
| `.gitignore` ([.gitignore](file:///D:/Sovra/.gitignore)) | Tracked | Ignores local `.env` and SQLite storage patterns; local `.sovra-*` / `.test-*` / `test_tmp_insta_*` artifacts still clutter workspace root. |

---

## 4. Mandatory Git & Key Hygiene Actions

1. Treat all Ed25519 keys ever committed in `9bc310b615` (`validator*.key.json`) as permanently compromised.
2. Perform a governance ceremony / genesis rotation removing seats 1–4 from [genesis.json](file:///D:/Sovra/chain/sovra-mainnet-node/genesis.json#L41-L76) before mainnet finality.
3. Scrub compromised validator blobs from Git history (`git filter-repo` or BFG) only via coordinated maintainer ceremony (never autonomously during audit).
4. Add root `.dockerignore` excluding `.env*`, `.git`, `.sovra-storage*`, `*.sqlite*`, `*.map`, and `docs/`.
