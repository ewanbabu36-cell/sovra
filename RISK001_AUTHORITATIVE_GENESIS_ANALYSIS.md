# RISK-001 — Authoritative Genesis Analysis

**Date:** 2026-12-20  
**Project:** `D:\Sovra`  
**Branch:** `phase8/security-certification`  
**Baseline Commit:** `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6`  
**Current HEAD:** `1a51a38718df7a3bde669dad6ad33da95ae5124e`  
**Production Genesis Modified?** **NO**  
**Secrets / Private Material Exported?** **NONE**

---

## 1. Executive Verdict: Which Genesis Is Authoritative?

**Neither `chain/genesis.json` nor `chain/sovra-mainnet-node/genesis.json` is currently authoritative OR launch-ready for public mainnet.**

- **Runtime mechanism:** `sovrad start` (`chain/cmd/sovrad/main.go:728-750`) never loads `chain/genesis.json` or `chain/sovra-mainnet-node/genesis.json` by path; it exclusively loads `filepath.Join(flags.Home, "genesis.json")` and `filepath.Join(flags.Home, "config.json")` (default `--home=.sovrad`; no `--genesis` flag or env var exists).
- **Why `chain/genesis.json` cannot be authoritative:** Contains **4 of the 5 permanently burned `9bc310b` keys** in `governance_params.security_council.members[0..3]`, sets single centralized validator `sovra-mainnet-seed` (`voting_power: 100`), and carries `"max_gas": "-1"`. (Its `accounts` sum of `30,000,000,000,000` uSOV **does** pass `issuanceKeeper.InitGenesis` `GenesisCap`!)
- **Why `chain/sovra-mainnet-node/genesis.json` cannot be authoritative:** Although clean of burned keys (`0/5`) and having `4` validators (`power: 25` each) and `max_gas: "50000000"`, its `accounts` sum to **`100,000,000,000,000` uSOV (100M SOV)** — **failing `chain/x/issuance/keeper/keeper.go:135-137`** (`genesis allocated total 100000000000000 != GenesisCap 30000000000000`), swapping `CommunityCap` (`10T`) and `SeederCap` (`40T`) amounts, omitting `economic_params`, `vesting_accounts`, and top-level `security_council`, and **mismatching** sibling `chain/sovra-mainnet-node/config.json` (`sovra-mainnet-seed` / `sovra188bf...`).
- **SHA-256 Fingerprints (recomputed 2026-12-20, read-only):**
  - `chain/genesis.json` (`4,812` bytes): raw `5edd92a22b098a155da9a54a03e3ed56ef530dff6ce730b68f65f429f5aa13bc` | canonical `c072a0b8aa138b5225753461c7b10844fd39efe6933c70cb27e12d97ed31d3f0`
  - `chain/sovra-mainnet-node/genesis.json` (`4,913` bytes): raw `e56535d15ae099f8de211c3c76ed268d23d2cf5d13194cca0d538f9bb7c1b86e` | canonical `b500356047c14726e60c3b2f946576ede9ebc6fd2f4e2e41db03b097c924ada6`
  - `chain/genesis-phase2-public.json` (`2,319` bytes, `sovra-testnet-0`): raw prefix `daa10e60f1b6afd4` (accounts sum `31T` uSOV — also fails `GenesisCap = 30T`!)
  - `chain/mytestnet/node0/genesis.json` (`1,909` bytes, `sovra-testnet-0`): raw prefix `19d788219464d4e2`
  - `chain/mytestnet/node4/genesis.json` (`2,790` bytes, `sovra-testnet-0`): raw prefix `b3835d3c47e13a59`

---

## 2. Authority Verdict by Operational Domain

| # | Operational Domain | Current Candidate / Actual Behavior | Authoritative File? | Evidence |
|---|---|---|---|---|
| 1 | **Mainnet node startup (`sovrad start`)** | `<--home>/genesis.json` + `<--home>/config.json` (no `--genesis` flag, no env var; ignores JSON unmarshal errors!) | **NONE (neither repo file is mounted)** | `chain/cmd/sovrad/main.go:728-750` |
| 2 | **Genesis generation (`sovrad init` / `sovrad testnet`)** | Generates new `<--home>/genesis.json` with `DefaultBoundedConsensusParams()` (`max_gas: "50000000"`) and default `chain_id: "sovra-testnet-0"` | **Code-generated (`chain/cmd/sovrad/main.go:241-318, 565-674`)** | Does not copy either repo file |
| 3 | **Governance (Security Council)** | Split 3 ways: Go reads only top-level `security_council` (sunset only); TS `MultiPartyApprovalEngine` hardcodes `4` burned keys (`packages/identity/src/governance/multi-party-approval.ts:56-87`); TS Admin `/api/admin/multisig/*` ignores genesis completely | **NONE — FAIL (no consumer parses `governance_params.security_council.members`)** | `chain/node/types.go:137-144,190-200`, `scripts/admin-security.ts:152-270` |
| 4 | **Validator initialization (`config.json` + keystore)** | `chain/sovra-mainnet-node/config.json` + `keyring/validator.keystore` hold `sovra-mainnet-seed` (`sovra188bf...`) matching root `chain/genesis.json` (`power: 100`), **NOT** `sovra-mainnet-node/genesis.json` (`val-0..3`) | **Split-brain (`FAIL`)** | `chain/sovra-mainnet-node/config.json:2,8`, `tests/security/risk001-genesis-and-policy.test.ts` |
| 5 | **Deployment automation (Docker / Compose / K8s / Terraform)** | **Zero** manifests mount, copy, or bake either genesis file; `CHAIN_ID` (Compose) and `SOVRA_VALIDATOR_HOME` (K8s) are unread by `sovrad`; Terraform `validator-cloud-init.sh.tpl` ignores `${chain_id}` | **NONE — NOT WIRED (`FAIL`)** | `docker/Dockerfile.validator:42`, `docker/docker-compose.decoupled.yml:100`, `deploy/kubernetes/sovra-node.yaml:252-263`, `deploy/terraform/templates/validator-cloud-init.sh.tpl:15-59` |
| 6 | **Independent genesis verification (CI / Go tests / TS tests)** | `.github/workflows/ci.yml:58` and `chain/cmd/sovrad/main_test.go:211` and `tests/security/industry-phase-a-gate.test.ts:200` point to `chain/sovra-mainnet-node/genesis.json`, **without** checking `InitChain` (`GenesisCap = 30T`) or SHA-256 or `config.json` match! | **Incomplete CI pointer (`PARTIAL`/`FAIL`)** | `chain/cmd/sovrad/main_test.go:211-237`, `.github/workflows/ci.yml:57-58` |

---

## 3. Complete Genesis Consumer Trace

*(Zero occurrences of `GenesisDoc` or Go `LoadGenesis` exist in the repository; the sole camelCase `loadGenesis` is `scripts/chain-supervisor.ts:114`.)*

### 3.1 Go Code (`chain/`)

| File & Line / Function | Genesis Path Selected | Configurable? | Used in Actual Deployment? | Validates `chain_id` / SHA-256? |
|---|---|---|---|---|
| `chain/cmd/sovrad/main.go:728-750` (`startNode`) | `filepath.Join(homeDir, "genesis.json")` (L734) & `config.json` (L733) | `--home` only (default `".sovrad"`) | **YES** (runtime node) | **NO** (`_ = json.Unmarshal` ignores errors; never checks `cfg.ChainID == gen.ChainID`; no SHA-256; no denylist call) |
| `chain/cmd/sovrad/main.go:241-318` (`initNode`) | Writes `<homeDir>/genesis.json` (L310) | `--home`, `--chain-id` | YES (init CLI) | Writes matching `chain_id`; no SHA-256 |
| `chain/cmd/sovrad/main.go:565-674` (`generateTestnet`) | Writes `<baseDir>/node<i>/genesis.json` (L664) | `--home`, `--v` | Local testnet only | Hardcodes `"sovra-testnet-0"`; no SHA-256 |
| `chain/cmd/sovrad/main.go:1380-1424` (`/status`, `/genesis`) | Serves in-memory `gen` from L749 (stripped to `node.GenesisState`!) | Runtime RPC | **YES** | `/status` returns `cfg.ChainID` (NOT `gen.ChainID`); no hash |
| `chain/cmd/sovrad/main.go:2878-2945` (`exportGenesis`) | Reads `<homeDir>/genesis.json` (L2924), writes `exported-genesis.json` (L2880) | `--home` | Export CLI | No (drops `ConsensusParams`, `SecurityCouncil`, `EconomicParams`, `VestingAccounts`, `SeedNodes`) |
| `chain/node/app.go:72-206` (`NewSovraApp`, `InitChain`) | In-memory `gen node.GenesisState` arg | Arg | **YES** | Persists `gen.ChainID` (`KeyPrefixChainID`), rejects re-init (`KeyPrefixInitialized`), enforces `GenesisCap = 30T uSOV`; **no hash check** |
| `chain/node/app.go:1027-1060` (`LoadLastState`) | Reads PebbleDB only | N/A | **YES** | Does **not** compare stored `chainID`/`genesisTime` against disk `genesis.json` |
| `chain/p2p/switch.go:346,410` (P2P handshake) | None (uses `sw.chainID` from `cfg.ChainID`) | Arg | **YES** | Validates peer `hs.ChainID == sw.chainID`; **no genesis hash check** |
| `chain/privval/compromised_denylist.go:99-117` (`ValidateGenesisJSONNoCompromisedKeys`) | Raw `[]byte` arg | Arg | **NO (test-only)** | Denylist only; zero production callers |
| `chain/privval/compromised_denylist_test.go:34-59` | `../sovra-mainnet-node/genesis.json` & `../genesis.json` | No | Test only | Denylist only |
| `chain/cmd/sovrad/main_test.go:211-237` (`TestMainnetGenesisAndBoundedGas`) | `../../sovra-mainnet-node/genesis.json` | No | Test only | Checks `len(Validators) >= 4`, `MaxGas != "-1"`, power sum == 100; **does NOT call `InitChain`** |
| `chain/cmd/rotate-keys/main.go:19,123` (`RotateKeysToDir`) | Does not read/write genesis | Hardcoded `sovra-testnet-0` | One-off CLI | No |
| `chain/x/issuance/keeper/keeper.go:134-159` (`InitGenesis`) | Total allocated `math.Int` arg | Arg | **YES** | Enforces exact `GenesisCap = 30,000,000,000,000` uSOV |

### 3.2 TypeScript / JS Code

| File & Line / Function | Genesis Path Selected | Configurable? | Used in Actual Deployment? | Validates `chain_id` / SHA-256? |
|---|---|---|---|---|
| `scripts/chain-supervisor.ts:86-90,114-141` (`loadGenesis`) | `<homeDir>/genesis.json` (default `'chain/mytestnet/node0'`) | `options.homeDir` | Dev/fallback JS simulator only | **NO** (adopts `raw.chain_id`; hardcoded fallback uses 4 burned addresses!) |
| `scripts/security/check-compromised-validator-keys.ts:225` | Default `chain/sovra-mainnet-node/genesis.json`; `--all` scans `chain/`, `deploy/`, `docker/`, `infra/` | `--target`, `--all`, `--policy`, `--include-code` | CI / security CLI | Denylist + plaintext key detection; no `chain_id`/hash check |
| `scripts/setup-recovery-testnet.ts:48-118` | Writes `D:/Sovra/chain/recovery-testnet/node{0..3}/genesis.json` (`sovra-recovery-1`) | Hardcoded | Historical recovery script | No |
| `scripts/infra/verify-live-l1-multinode.ts:101` & `verify-performance-load.ts:330` | `<tmpdir>/genesis.json` | Temp dir | Test/verification | No |
| `scripts/phase13-audit-identities.ts:11,18-20,59` | `chain/mytestnet/node{0..3}/genesis.json` | No | Historical audit | Compares SHA-256 across 4 nodes |
| `scripts/l1-relayer.ts:301` | RPC only (`SOVRA_L1_CHAIN_ID \|\| 'sovra-testnet-0'`) | Env var | Runtime | No RPC `chain_id` verification |
| `scripts/routes/explorer.routes.ts:164-276` | RPC only (fallback `'sovra-testnet-0'`, `genesis_time: 1792002271`) | Fallback literal | Runtime | No |
| `scripts/routes/wallet.routes.ts:2369` | None (hardcoded `chain_id: 'sovra-mainnet-1'`) | Hardcoded | Runtime | No |
| `tests/security/industry-phase-a-gate.test.ts:200-204` | `chain/sovra-mainnet-node/genesis.json` | No | Test only | Checks `max_gas != '-1'` & `> 0` |
| `tests/security/risk001-compromised-key-denylist.test.ts:36-54` | Both genesis files | No | Test only | Denylist only |
| `tests/security/risk001-genesis-and-policy.test.ts` | Both genesis files + `config.json` + 15 keystores | No | Test only | Checks `GenesisCap` divergence, keystore schema, `config.json` match, policy fail-closed |

### 3.3 Shell / PowerShell Scripts

| File & Line | Genesis Path | Configurable? | Actual Deployment? | Validates `chain_id` / SHA-256? |
|---|---|---|---|---|
| `chain/scripts/join-testnet-validator.{ps1,sh}` (L37-43 / L38-41) | `chain/genesis-phase2-public.json` -> `<Home>/genesis.json` | `-Home` / `$2` | Legacy Phase 2 testnet | **NO** |
| `chain/scripts/orchestrate-phase2-seeds.ps1:26-29,47` | `chain/genesis-phase2-public.json` -> `<BaseDir>/seed$i/genesis.json` | `-BaseDir` | Legacy Phase 2 testnet | **NO** |
| `chain/scripts/start-remote-signer-node.{ps1,sh}` (L33-38 / L9,50-54) | `<HomeDir>` (`chain/mytestnet/node0` default on PS1) -> `sovrad start` | `-HomeDir` / `HOME_DIR` | Local operator script | **NO** |
| `scripts/join-testnet.{ps1,sh}` (L41-103 / L31-74) | Downloads `$SeedRPC/genesis` -> `<HomeDir>/genesis.json` | `-HomeDir`, `-SeedRPC` | Testnet join script | **NO** (blindly trusts RPC response) |

### 3.4 Docker, Compose, Kubernetes, Terraform & CI

| File & Line | Path / Env Setting | Actual Deployment? | Validates `chain_id` / SHA-256? | Defect |
|---|---|---|---|---|
| `docker/Dockerfile.validator:13,16,42` | `ENTRYPOINT ["sovrad", "start", "--home=/var/lib/sovra"]` | **YES** (template) | **NO** | Does not copy or embed genesis |
| `docker/docker-compose.decoupled.yml:85-106` | `CHAIN_ID=sovra-mainnet-1` + empty volume `sovra-val0-data` | Template | **NO** | `CHAIN_ID` env var unread by `sovrad`; no genesis mount |
| `deploy/validators/docker-compose.validators.yml:14-149` | Empty volumes `sovra-val{0..3}-home:/var/lib/sovra` | Template | **NO** | No genesis mount; no `CHAIN_ID` |
| `deploy/kubernetes/sovra-node.yaml:233-293` | `SOVRA_VALIDATOR_HOME=/var/lib/sovra-chain` + empty PVC | Template | **NO** | Env var unread; path disagrees with Dockerfile `/var/lib/sovra`; no ConfigMap/initContainer |
| `deploy/terraform/main.tf:80-88` + `templates/validator-cloud-init.sh.tpl:15-59` | `chain_id = "sovra-testnet-0"` passed to template | Template (`hashicorp/local`) | **NO** | Template never interpolates `${chain_id}` or writes genesis |
| `.github/workflows/ci.yml:57-58` | `--target chain/sovra-mainnet-node/genesis.json` | **YES** (CI) | Denylist only | Does not scan `chain/genesis.json`, `--all`, or `--include-code` |
| `.github/workflows/production-release.yml:54-58` | Runs `go test -count=1 ./...` in `chain/` | **YES** (CI) | Indirect (`main_test.go:211`) | Does not verify `InitChain` `GenesisCap` |

### 3.5 Docs & Runbooks (Contradictions Flagged)
- `chain/VALIDATOR_JOIN_GUIDE.md:3,91,112-129` claims `chain_id: "sovra-testnet-2"`, while `chain/genesis-phase2-public.json` is `sovra-testnet-0` with 4 burned keys.
- `docs/SOVRA_BLOCKCHAIN_NODE_OPERATIONS.md:91`, `docs/MULTI_CLOUD_FEDERATION_RUNBOOK.md:147-151`, `SOVRA_PHASE7_DEPLOYMENT_AND_RECOVERY_RUNBOOK.md:102-106` reference `~/.sovrad/config/genesis.json` (wrong subdir — `sovrad` reads `<home>/genesis.json`) and non-existent `chain/mytestnet/node0/config/genesis.json`.
- `docs/GIT_SECURITY_BASELINE.md:46,69`, `docs/SOVRA_CRYPTOGRAPHY_AUDIT.md:15`, `docs/SOVRA_SECRET_EXPOSURE_REPORT.md:12`, `docs/STAGE9_*` still cite `chain/sovra-mainnet-node/genesis.json#L41-L76` as holding burned keys — stale since commit `1a51a38` rotated `sovra-mainnet-node/genesis.json` (burned keys remain in **root `chain/genesis.json:42-78`** and **`packages/identity/src/governance/multi-party-approval.ts:56-87`**!).
- `RISK001_ROOT_GENESIS_DISCREPANCY_REPORT.md:33,35,36,45` inaccurately stated `max_gas` and `seed_nodes` are consumed by Go, omitted `GenesisCap` failure on `sovra-mainnet-node/genesis.json`, and omitted the hardcoded burned keys in `packages/identity/src/governance/multi-party-approval.ts`.

---

## 4. Prior Database State Check
`chain/sovra-mainnet-node/data/sovradb/` contains only an empty initial PebbleDB (`000002.log` = `11` bytes, `CURRENT` = `16`, `LOCK` = `0`, `MANIFEST-000001` = `52`, `OPTIONS-000003` = `1170`, all dated `2026-11-14 13:02:43`). `0` local `sovrad`/`tmkms` processes are running. External hosts remain **`NOT VERIFIED`**.
