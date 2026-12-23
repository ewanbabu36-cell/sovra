# RISK-001 — External Validator Verification Plan & Inventory

**Date:** 2026-12-20  
**Scope:** Read-only repository inventory + verifiable external attestation procedure (NO external network scans executed).  
**Critical Rule:** Zero local `sovrad`/`tmkms` processes on `D:\Sovra` does **NOT** prove zero external validators exist. Every external host is **`NOT VERIFIED`** until signed operator evidence is returned.

---

## 1. Repository Findings on External Validators & Endpoints

**Zero real external validator organizations, production public IPs, live HSM/TMKMS endpoints, or named operator contacts exist anywhere in `D:\Sovra`.** All entries below are placeholders, IaC templates, or loopback (`127.0.0.1`) dev configs.

| Organization / Label | Source File & Line | Validator Address / Node ID | Configured Endpoint / Host | HSM / TMKMS Endpoint | Expected Genesis Hash | Key Rotation Status | Live Verification Status |
|---|---|---|---|---|---|---|---|
| `sovra-mainnet-seed` (unassigned org) | `chain/genesis.json:125-135`, `chain/sovra-mainnet-node/config.json:2,8` | `sovra188bf7314475bba74c0740246e3f23dce62c5086d` / `88bf7314...` | `seed1.sovra.network:26656` (placeholder DNS; `config.json` uses `127.0.0.1:26656`) | None (software `validator.keystore` on dev disk) | `NOT PINNED` (root raw `5edd92a2...`, mismatches `sovra-mainnet-node/genesis.json`) | Unrotated software key (not in `9bc310b`) | **NOT VERIFIED** (0 local procs; external DNS/host unreachable/unverified) |
| `sovra-mainnet-val-0` (unassigned org) | `chain/sovra-mainnet-node/genesis.json:90-96` | `sovra1568f42ca14f9ce53fdc2c149db2a9e58c7a16698` / `568f42ca...` | `val0.sovra.network:26656` (placeholder DNS) | None (`TMKMS_ADDRESS` required in Compose/K8s, unset) | `NOT PINNED` (`e56535d1...`; fails `GenesisCap=30T`!) | Unknown (no keystore in repo) | **NOT VERIFIED** |
| `sovra-mainnet-val-1` (unassigned org) | `chain/sovra-mainnet-node/genesis.json:98-104` | `sovra1b22dfbba1042dce0088f46c5579a2494f1c28790` / `b22dfbba...` | `val1.sovra.network:26656` (placeholder DNS) | None | `NOT PINNED` | Unknown | **NOT VERIFIED** |
| `sovra-mainnet-val-2` (unassigned org) | `chain/sovra-mainnet-node/genesis.json:106-112` | `sovra1e4ccdad4b54c6adbc90993d5a458a7decfb362e5` / `e4ccdad4...` | `val2.sovra.network:26656` (placeholder DNS) | None | `NOT PINNED` | Unknown | **NOT VERIFIED** |
| `sovra-mainnet-val-3` (unassigned org) | `chain/sovra-mainnet-node/genesis.json:114-120` | `sovra13c800d85af675cc13098236158c08bcc5c346aad` / `3c800d85...` | `val3.sovra.network:26656` (placeholder DNS) | None | `NOT PINNED` | Unknown | **NOT VERIFIED** |
| Synthetic orgs `org-alpha-us-east`, `org-beta-eu-central`, `org-gamma-ap-south`, `org-delta-ap-northeast` | `deploy/validators/docker-compose.validators.yml:30,64,98,132` | None | Local Compose bridge `sovra-l1-mesh` (26656–26686) | `${VAL{0..3}_KMS_SIGNER_ADDR:?}` (mandatory env, unset) | None mounted | N/A | **NOT VERIFIED** (template only) |
| Synthetic Terraform orgs ("Foundation Custodian", "Independent Operator Alpha/Beta", "Community Council") | `infra/terraform/environments/production-federation/main.tf:44-81`, `wireguard-mesh.tf:6-70` | `<NODE*_PUBLIC_KEY>` placeholders | AWS `eu-central-1`, GCP `us-east4`, Azure `eastus2`, Hetzner `fsn1`; WireGuard `10.42.0.1..4/24` | None configured | None | N/A | **NOT VERIFIED** (no `.tfstate`, placeholder tokens) |
| `deploy/kubernetes/sovra-node.yaml` (`sovra-system`) | `deploy/kubernetes/sovra-node.yaml:233-293` | None | `sovra-validators-{0..3}.sovra-validators:26657` (`@sha256:RELEASE_VALIDATOR_SHA256_DIGEST_REQUIRED`) | Secret `sovra-kms-config` key `tmkms-laddr` (`optional: false`) | None mounted | N/A | **NOT VERIFIED** (no cluster/kubeconfig) |
| `sovra-testnet-0` historical seeds (`seed1..4.testnet.sovra.network`) | `chain/genesis-phase2-public.json:18-49`, `chain/seeds.txt:8-15` | Burned `9bc310b` addresses (`2a806ca8...`, `664a83c9...`, `cb55be9a...`, `d96f6140...`) | Placeholder testnet DNS + `127.0.0.1:26656..26686` | Local software keystores (#1–#6) | `daa10e60...` (`genesis-phase2-public.json`) / `19d78821...` (`mytestnet`) | **BURNED (`9bc310b`)** | **NOT VERIFIED externally** (local `0` processes) |
| `cloudhsm.us-east-1.amazonaws.com` / `yubihsm-connector.internal:12345` | `chain/cmd/sovrad/main.go:3057-3059` | None | Hardcoded placeholder strings (software simulation in `hsm.go:523`) | Placeholder | N/A | N/A | **NOT VERIFIED** (not real HSM) |

*(No Helm charts, Ansible inventories, `kubeconfig`, or `tmkms.toml` files exist in `D:\Sovra`. Generic role emails only: `ops@sovra.network`, `security@sovra.network`, `dev@sovra.network`, `admin@sovra.network`.)*

---

## 2. Local Host Check (2026-12-20 — Read-Only)
- PowerShell `Get-Process` matching `sovrad|tmkms|validator|hsm|pkcs`: **`0` running processes** on this Windows development host.
- `chain/sovra-mainnet-node/data/sovradb/000002.log`: `11` bytes (dated `2026-11-14`), no active block production.
- **Limitation:** Does **not** inspect AWS/GCP/Azure/Hetzner accounts, VPS hosts, DNS zones, or external developer machines — all remain **`NOT VERIFIED`**.

---

## 3. Verifiable External Attestation Protocol (Required From Every Operator)

Each validator organization must return a signed attestation containing:
1. **Legal Org Name & Named Security Contact** (PGP/hardware-key signed; no generic role emails alone).
2. **Running Process & Container Inventory** (`ps -ef | grep -E 'sovrad|tmkms'`, `docker ps`, `kubectl -n sovra-system get pods -o wide`).
3. **Validator Identity & Denylist Confirmation:**
   - Output of `sovrad keys list` / TMKMS public key fingerprint (public key SHA-256[:8] only — **never** private keys!).
   - Proof that none of the 5 burned fingerprints (`2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79`, `d59f04a06ab02d38`) appear in any running `config.json`, `genesis.json`, TMKMS config, or keystore.
4. **HSM / TMKMS Attestation:** Vendor, model, FIPS 140-3 cert number, `TMKMS_ADDRESS` TLS endpoint, non-extractable key attribute, and high-water-mark state path.
5. **Exact Active Genesis Hash:** `sha256sum <home>/genesis.json` + `curl -sf <local-rpc>/status` showing `chain_id`, `latest_block_height`, and `genesis_time`.
6. **Key Rotation Status:** Date of generation, ceremony witness signatures, and proof old `mytestnet`/software keystores are absent.
7. **DNS & Cloud Account Sweep:** Confirm whether `*.sovra.network` (`seed1`, `val0..3`, `seed1..4.testnet`) resolve to any live hosts, and verify zero stray volumes/snapshots hold burned keys.
