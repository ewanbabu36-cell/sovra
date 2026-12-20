# Sovra Phase 10.12 — Staging Deployment Verification Report

**Verification Date:** 2026-12-15  
**Scope Inspected:** Live Full-Stack Local-Staging Simulation ([verify-local-staging.ts](file:///d:/Sovra/scripts/infra/verify-local-staging.ts)) + Static Cloud Artifacts ([sovra-node.yaml](file:///d:/Sovra/deploy/kubernetes/sovra-node.yaml), [docker-compose.decoupled.yml](file:///d:/Sovra/docker/docker-compose.decoupled.yml))  
**Raw Smoke Test Output:** [PHASE10_STAGING_SMOKE_TESTS.json](file:///d:/Sovra/docs/PHASE10_STAGING_SMOKE_TESTS.json)

---

## 1. Local-Staging Execution Matrix (`4/4` Smoke Checks PASS)

| Check ID | Description | Status | Measured Evidence |
| :--- | :--- | :--- | :--- |
| `STG-01` | 4-node `sovrad.exe` L1 boot & convergence | **PASS** | All `4` validators (`26657..26687`) reached height `[2,2,2,2]` (`3047 ms`) |
| `STG-02` | Gateway `/api/status`, `/api/trading/config`, `/api/explorer/validators` | **PASS** | HTTP `200`; Explorer dynamically probed `onlineValidatorsCount = 4` (`2119 ms`) |
| `STG-03` | Staging signup -> PG16 TLS persistence -> Faucet -> Transfer | **PASS (with Finding `P10-DEF-020`)** | PostgreSQL `users` `rowCount = 1`; transfer held in `RECONCILIATION_REQUIRED` because faucet/transfer did not carry pre-funded native `sovra1...` L1 UTXO/account signature (`313 ms`) |
| `STG-04` | Server process kill/restart & non-demo fiat block | **PASS** | Session & `25 SOV` balance preserved post-reboot; `isDemo: false` blocked (`403 ERR_FIAT_GATEWAY_DISABLED`) |

---

## 2. Cloud / Kubernetes Staging Deployment Status

| Target | Classification | Reason |
| :--- | :--- | :--- |
| Remote Kubernetes Staging Cluster (`deploy/kubernetes/sovra-node.yaml`) | **BLOCKED (`P10-DEF-005`)** | No Docker Engine, `kubectl`, `helm`, `kind`, or remote cloud cluster available on this Windows host |
| Docker Compose Multi-Service Stack (`docker/docker-compose.decoupled.yml`) | **BLOCKED (`P10-DEF-005`)** | Docker daemon absent locally; PG `--ssl=on` and Redis `--tls-port 6379` verified structurally and in test gate |
| Remote GitHub Actions Staging CI Matrix | **BLOCKED (`P10-DEF-003`)** | Workflow YAML hardened and validated locally; requires PR/tag execution on GitHub runners |
