# PHASE 10.1 — Git History Security Audit

**Timestamp:** 2026-12-15  
**Scanner Used:** `gitleaks.exe` (`--redact`) + direct `git log --all` / `git show` structural inspection  
**Safety Compliance:** Zero unredacted secrets printed or stored in reports or logs.

---

## 1. Confirmed Historical Exposure (`9bc310b`)

- **Commit:** `9bc310b61532040713f44bd137741cef02af4254` ("feat: complete Sovra consumer UI/UX overhaul, universal create engine, and super-app parity")
- **Exposed Tracked Files Added in `9bc310b` (schema `[name, address, pub_key, priv_key]`):**
  1. `chain/mytestnet/node0/validator-0.key.json` (`sovra12a806ca82d506a025d580d40600abc77a69e10e7`)
  2. `chain/mytestnet/node1/validator-1.key.json` (`sovra1664a83c922035ce28bb723e4e92aed1e60e26ea1`)
  3. `chain/mytestnet/node2/validator-2.key.json` (`sovra1cb55be9a3d2afab1c9bcbffb88367bec797d11cb`)
  4. `chain/mytestnet/node3/validator-3.key.json` (`sovra1d96f6140a4c4ae797d9e3a5badf467eb756d3d20`)
  5. `chain/mytestnet/node4/validator.key.json` (`sovra1d59f04a06ab02d384cd7f52e16fa76024dbd4372`)
- **Working Tree / HEAD Status:** Deleted from `HEAD` by commits `50b9c46` and `c40011b` (`git ls-files '*.key.json'` returns empty).
- **DAG Reachability:** Still reachable across **all 27 branches** (including `main`, `remotes/origin/main`, `recovery/*`, `remediation/*`) and **all 7 tags**.
- **Active Overlap Check:**
  - `chain/mytestnet/node0/genesis.json` **still references** the 4 testnet validator addresses (`sovra12a806...`, `sovra1664a8...`, `sovra1cb55b...`, `sovra1d96f6...`), although encrypted `.keystore` files exist untracked on disk. **Testnet-only; must NEVER be reused for mainnet or public staging with value.**
  - `chain/sovra-mainnet-node/genesis.json` references 4 **disjoint** validator addresses (`sovra1568f42...`, `sovra1b22dfb...`, `sovra1e4ccda...`, `sovra13c800d...`) with **zero overlap** with `9bc310b`.
- **Git LFS / `.gitattributes`:** No `.gitattributes` or Git LFS objects are present.

---

## 2. Gitleaks Workspace & Full History Scans

| Scan Scope | Command Summary | Total Findings | Breakdown & Triage Result |
| :--- | :--- | :---: | :--- |
| Working Workspace | `gitleaks dir D:\Sovra --redact --max-target-megabytes=5` | `389` | `386` `generic-api-key` + `3` `stripe-access-token`. Triage verified: `3` `stripe-access-token` hits are intentional secret-scrubbing unit assertions in `tests/security/industry-phase-b-gate.test.ts`; remaining hits are ephemeral `test_tmp_insta_*` fixtures, `did:key:` public strings, `localStorage` key names, Groth16 BN254 verification constants (`packages/crypto/src/zk.ts`), and `docker/.env` (untracked/ignored placeholder file). |
| Full Git History (`635` commits, `--all`) | `gitleaks git D:\Sovra --redact --max-target-megabytes=5 --log-opts="--all"` | `344` | `344` `generic-api-key` entropy hits across `dev-server.ts`, `database-engine.ts`, mobile bundles, tests, and audit docs; **0** third-party SaaS/cloud tokens (`AWS`, `GCP`, `Stripe`, `Slack`, `GitHub` live PATs) matched. Note Gitleaks default regexes do not flag arbitrary Tendermint-style JSON keys (`priv_key` base64 without PEM headers), which is why explicit `git log -- *.key.json` inspection was required and caught `9bc310b`. |

Detailed redacted findings are cataloged in [PHASE10_SECRET_EXPOSURE_REGISTER.csv](file:///d:/Sovra/docs/PHASE10_SECRET_EXPOSURE_REGISTER.csv).

---

## 3. Host Execution & Cleanup Readiness

- Added [`.gitleaks.toml`](file:///d:/Sovra/.gitleaks.toml) for repeatable CI/local secret scans without OOM on `node_modules` / binary artifacts.
- Added executable runbook script [scripts/security/git-history-purge.sh](file:///d:/Sovra/scripts/security/git-history-purge.sh) (dry-run by default; requires `--execute` + pre-purge `git bundle verify` backup).
- **Execution Gate Status:** **BLOCKED** for destructive execution on this workstation (`git-filter-repo` is `MISSING` locally, and history rewrite + force-push across `27` branches / `7` tags requires explicit repository owner freeze & authorization per Section 3.1 / 10.1). **Blocking Condition for Public Mainnet / Public Repo Release (`P10-DEF-002`).**
