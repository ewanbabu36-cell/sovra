# Sovra Multi-Org Public Testnet Deployment Pack (`deploy/testnet-multiorg/`)

> [!CAUTION]
> **ZERO PLAINTEXT PRIVATE KEYS** may ever be placed in this directory or committed to Git.  
> Physical FIPS 140-3 HSM provisioning, independent multi-org WAN deployment, TLS CA certificates, and off-site disaster recovery drills are currently **`BLOCKED` / `NOT VERIFIED`** on this Windows dev host (no `docker`, `softhsm2`, `tmkms`, or external validator hosts).

## Contents
- [`tmkms/tmkms.toml.example`](file:///D:/Sovra/deploy/testnet-multiorg/tmkms/tmkms.toml.example) — TMKMS remote signer template wired to PKCS#11 HSM (Ed25519 consensus signing + double-sign high-water mark `state_file`).
- [`docker-compose.yml`](file:///D:/Sovra/deploy/testnet-multiorg/docker-compose.yml) — 4 independent org validators (separate volumes/networks), TLS-terminating Caddy proxy, Prometheus, Grafana, and Alertmanager.
- [`monitoring/prometheus-alerts.yml`](file:///D:/Sovra/deploy/testnet-multiorg/monitoring/prometheus-alerts.yml) — Block stall, missed signature, supply cap mismatch, RPC chain-ID mismatch, relayer backlog, and disk alerts.
- [`scripts/wan-fault-and-statesync.sh`](file:///D:/Sovra/deploy/testnet-multiorg/scripts/wan-fault-and-statesync.sh) — Linux WAN `tc netem` fault injection, encrypted `age` backup, Cosmovisor upgrade drill, and state-sync snapshot check script.

## External Verification Status
| Requirement | Status |
|---|---|
| 4-org independent cloud/bare-metal operators (`Org A..D`) | `BLOCKED` (awaiting external operators) |
| Physical FIPS 140-3 Ed25519 HSM + TMKMS live sign/restart drill | `BLOCKED` (no physical HSM / SoftHSM2) |
| Public TLS certificates + mTLS privval channel | `NOT VERIFIED` |
| WAN `tc netem` partition + recovery + state-sync drill | `NOT VERIFIED` (Linux host required) |
| Off-site encrypted backup + full restore RTO/RPO measurement | `NOT VERIFIED` |
