# RISK-001 — HSM CAPABILITY, FIPS CERTIFICATE & TMKMS COMPATIBILITY MATRIX

**Date:** 2026-12-20  
**Sources Verified:** Official NIST CMVP (`csrc.nist.gov`) records + vendor documentation via live web lookup.  
**Rule:** Do **not** assume all HSMs support generic PKCS#11 under standard `iqlusioninc/tmkms` — verified gap documented below.

---

## 1. Comparative Matrix

| HSM / Module | Actual NIST CMVP Certificate & Level | Ed25519 Support | PKCS#11 Interface | Non-Extractable Keys (`CKA_EXTRACTABLE=false`) | Standard `iqlusioninc/tmkms` Compatibility | High-Water / Double-Sign Protection |
|---|---|---|---|---|---|---|
| **YubiHSM 2 FIPS** (fw `2.4.1`) | **FIPS 140-3 Level 3** — **CMVP `#5302`** (validated June 3, 2026; older fw FIPS 140-2 Level 3) | **Yes** (native on-chip Ed25519 signing) | **Yes** (vendor PKCS#11 library) | **Yes** (hardware-enforced export control) | **YES — NATIVE** (`--features=yubihsm` directly supported!) | **Verified in TMKMS** (`priv_validator_state.json`) & Sovra `chain/privval/hsm.go` (`persistLastSignedState`) |
| **AWS CloudHSM** (`hsm2m.medium`, Marvell LS2) | **FIPS 140-3 Level 3** — **CMVP `#4703`** (validated June 6, 2024) | **Yes** (SDK 5 supports `ed25519` / EdDSA; **verify FIPS-mode restriction** per SDK version!) | **Yes** (`libcloudhsm_pkcs11.so`) | **Yes** (explicitly set `CKA_EXTRACTABLE=CK_FALSE`, `CKA_NEVER_EXTRACTABLE=CK_TRUE`) | **NO** — standard `tmkms` lacks generic PKCS#11! Requires Sovra `chain/privval` CGo `-tags pkcs11` or custom KMS (`cosmos-kms` / MPC) | Handled in Sovra `hsm.go` (`persistLastSignedState` before `C_Sign`) — **live HW test Not verified** |
| **Thales Luna K7** (`A700/A750/A790/S700/S750/S790`, fw `7.8.4`/`7.8.5`) | **FIPS 140-3 Level 3** — **CMVP `#4684`** (active; Backup G7 `#4962`; historical FIPS 140-2 `#4090`, `#3205`) | **Yes** (Luna HSM Client `10.5.0+`; signing only — `CKA_DECRYPT`/`UNWRAP=0`) | **Yes** (`libCryptoki2.so`; note quirk: omit `CKA_SENSITIVE=false`, set `CKA_EXTRACTABLE=0`) | **Yes** (`CKA_EXTRACTABLE=0`) | **NO** — standard `tmkms` lacks generic PKCS#11! Requires Sovra CGo `-tags pkcs11` or custom signer bridge | Handled in Sovra `hsm.go` — **live HW test Not verified** |
| **Utimaco u.trust Anchor** (modern platform; legacy Se2/CSe) | **FIPS 140-3 Level 3** — **CMVP `#5223`** (`u.trust Anchor`; historical FIPS 140-2 Se2 `#3925`, CSe `#3886` L4 phys.) | **Supported** (verify firmware SKU/EdDSA license before procurement) | **Yes** (Cryptoki / PKCS#11) | **Yes** | **NO** — standard `tmkms` lacks generic PKCS#11! Requires Sovra CGo `-tags pkcs11` or custom signer bridge | Handled in Sovra `hsm.go` — **live HW test Not verified** |
| **SoftHSM2** (CI/Staging Software Emulator) | **NONE** (Not FIPS validated — software file store) | **Yes** (OpenSSL-backed) | **Yes** (`libsofthsm2.so`) | Simulated only (NOT hardware-isolated) | No (use Sovra CGo `-tags pkcs11` test harness `scripts/infra/test-softhsm2-pkcs11.sh`) | **Blocked locally** (missing `gcc`, `pkg-config`, `softhsm2` on host/WSL2) |

---

## 2. Critical Architectural Finding (`TMKMS` vs. `PKCS#11`)
- Standard **`iqlusioninc/tmkms`** natively supports **`softsign`**, **`yubihsm`** (`--features=yubihsm`), and **`ledger`** — it does **NOT** ship a generic PKCS#11 backend for AWS CloudHSM, Thales Luna, or Utimaco.
- **Recommended Deployment Paths for Sovra Mainnet (4 Independent Operators):**
  1. **Fastest Verified Path (`TMKMS` + `YubiHSM 2 FIPS` CMVP `#5302`):** Compile `tmkms --features=yubihsm` with fw `2.4.1`, configure FIPS-approved mode, and bind `sovrad` via `TMKMS_ADDRESS` (`tls://` mTLS, `SOVRA_PRIVVAL_TLS_REQUIRED=true`). Note: test exact wire protocol compatibility between `chain/privval/remote.go` (JSON-lines protocol) and `tmkms` (SecretConnection/Amino protobuf) before procurement — **Not verified**!
  2. **Enterprise Cloud Path (Sovra Native CGo `-tags pkcs11`):** Build `sovrad` on Linux with `gcc`/`pkg-config` + `-tags pkcs11` against AWS CloudHSM (`#4703`), Thales Luna K7 (`#4684`), or Utimaco (`#5223`), enforcing `CKA_EXTRACTABLE=CK_FALSE` and verifying FIPS-mode Ed25519 signing end-to-end.
- **Protocol Gap Flagged (`Not verified`):** `chain/privval/remote.go` currently speaks newline-delimited JSON (`SocketRequest`) over TLS/Unix — **verify/adapt wire framing** before expecting unmodified Rust `tmkms` to interoperate directly!
