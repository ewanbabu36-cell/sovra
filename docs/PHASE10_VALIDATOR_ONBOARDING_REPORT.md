# Sovra Phase 10.11 — Validator Onboarding & Node Operations Report

**Audit Date:** 2026-12-15  
**Inspected Topology:** Local 4-node `sovrad.exe` (`26657..26687`) + `chain/cmd/rotate-keys` + `deploy/kubernetes/sovra-node.yaml` + `deploy/validators/docker-compose.validators.yml`

---

## 1. Onboarding Readiness

| Capability | Verification Result | Details |
| :--- | :--- | :--- |
| Automated 4-Validator Bootstrap (`sovrad testnet --v=4`) | **PASS (Local)** | Generates encrypted keystores (`AES-256-GCM + scrypt`), genesis validator set (`25` voting power each), and P2P peer config |
| Quorum Liveness (`3/4` with follower offline) | **PASS** | Confirmed in `L1-04` (`3of4_advanced`) and `DR-04` (`node3` killed, cluster kept advancing) |
| Coordinator `node0` Resilience | **FAIL (`P10-DEF-019`)** | Killing `node0` stalled height advancement across `node1..node3` for `15s` during `DR-04` initial test |
| Key Rotation CLI (`chain/cmd/rotate-keys`) | **PASS (Unit / Build)** | Audited & tested in `go test -count=1 ./...` (`15/15` Go packages) |
| Validator Privval TLS / PKCS#11 HSM (`hsm_pkcs11_cgo.go`) | **CONDITIONAL / BLOCKED** | High-water equivocation state persistence fixed (`P10-DEF-016`); Linux CGo SoftHSM2 & hardware HSM tests **BLOCKED** |
| Multi-Region Containerized Validator Compose & K8s Manifests | **STATIC PASS / RUNTIME BLOCKED** | `ServiceAccount` (`automountServiceAccountToken: false`), `NetworkPolicy`, and pinned config verified statically; live cluster **BLOCKED** |

---

## 2. Operational Controls Before External Validator Admission

1. **Remove Hub Dependency (`P10-DEF-019`):** Configure symmetric multi-seed discovery + deterministic round-robin proposer failover so any single validator outage (including `node0`) preserves BFT liveness cleanly.
2. **HSM Mandate:** Enforce `TMKMS` or hardware `PKCS#11` signer mode (`SOVRA_PRIVVAL_TLS_REQUIRED=true`, `SOVRA_P2P_STRICT_TLS=true`) for every mainnet validator.
3. **Key Hygiene:** Purge commit `9bc310b` and archive/replace any `mytestnet` test key fixtures before distributing genesis tooling publicly.
