# Sovra Phase 10.12 — Staging Rollback & Restart Evidence

**Execution Date:** 2026-12-15  
**Test Coverage:** [verify-local-staging.ts](file:///d:/Sovra/scripts/infra/verify-local-staging.ts) (`STG-04`) + [PHASE10_STAGING_SMOKE_TESTS.json](file:///d:/Sovra/docs/PHASE10_STAGING_SMOKE_TESTS.json)

---

## 1. Executed Local-Staging Restart / State-Preservation Evidence (`STG-04`)

1. Registered user (`did:sovra:user_db81d098dd95214e`) on live `SovraDevServer` wired to WSL2 PostgreSQL 16 TLS (`sslmode=verify-full`), Redis 7 TLS (`rediss://`), and 4-node `sovrad.exe` RPCs (`26657..26687`), verified row count `1` in PostgreSQL `users` table, claimed `40 SOV` faucet, and submitted `15 SOV` transfer -> observed post-debit available balance `25.0 SOV`.
2. Sent termination signal (`kill()`) to running `SovraDevServer` HTTP process and awaited clean exit.
3. Relaunched `SovraDevServer` against the **same** PostgreSQL 16 TLS database + SQLite WAL directory in `1,871 ms`.
4. Queried `GET /api/wallet/balance` using the pre-restart Bearer token -> verified HTTP `200`, `balanceAfterRestartSov === 25`, and confirmed non-demo trading remained fail-closed (`403 ERR_FIAT_GATEWAY_DISABLED`).

## 2. Unexecuted Kubernetes Helm / StatefulSet Rollback

- `kubectl rollout undo` / StatefulSet canary downgrade on a multi-pod staging cluster remains **BLOCKED** locally (`no docker/kubectl/k8s`). Exact Kubernetes rollout validation steps are staged for external CI/staging execution.
