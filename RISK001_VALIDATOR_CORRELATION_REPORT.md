# RISK-001 — MAINNET VALIDATOR, KEYSTORE & GOVERNANCE CORRELATION REPORT

**Date:** 2026-12-20  
**Scope:** `chain/sovra-mainnet-node/genesis.json`, `chain/sovra-mainnet-node/config.json`, `chain/genesis.json`, `chain/genesis-phase2-public.json`, `chain/mytestnet/node0..4/`, `chain/rotated_keys/`, `chain/rotated_keystores/`, `deploy/`, `docker/`, and `chain/cmd/sovrad/main.go`.  
**Zero Secrets Printed:** Public keys, SHA-256 fingerprints, and addresses only.

---

## 1. Critical Finding Summary

> [!CAUTION]
> **CRITICAL GOVERNANCE EXPOSURE IN TRACKED `chain/genesis.json`:**  
> While `chain/sovra-mainnet-node/genesis.json` is **CLEAN (`0` matches)**, the root **`chain/genesis.json`** (tracked in `HEAD` and labeled `"chain_id": "sovra-mainnet-1"`) embeds **4 of the 5 compromised `9bc310b` validator public keys as Seats 1–4 of its `3-of-5` `governance_params.security_council.members`!**  
> An attacker reading historical commit `9bc310b` holds **`4-of-5` keys** — exceeding the **`3-of-5` threshold** for emergency governance control if `chain/genesis.json` were ever deployed!

---

## 2. Address Derivation & Fingerprint Verification (`Verified`)

Verified algorithm: `node_id = hex(SHA-256(raw_32byte_ed25519_pubkey)[0..19])`, `address = "sovra1" + node_id`.

### A. Compromised `9bc310b` Historical Key Set (5 Keys — Permanently Burned)
| Historical File | Derived Address | `addrDerivedOk` | `pubSha256Fp16` | In `sovra-mainnet-node/genesis.json`? | In root `chain/genesis.json`? |
|---|---|---|---|---|---|
| `node0/validator-0.key.json` | `sovra12a806ca82d506a025d580d40600abc77a69e10e7` | `True` | `2a806ca82d506a02` | **NO** | **YES — Security Council Seat 1!** |
| `node1/validator-1.key.json` | `sovra1664a83c922035ce28bb723e4e92aed1e60e26ea1` | `True` | `664a83c922035ce2` | **NO** | **YES — Security Council Seat 2!** |
| `node2/validator-2.key.json` | `sovra1cb55be9a3d2afab1c9bcbffb88367bec797d11cb` | `True` | `cb55be9a3d2afab1` | **NO** | **YES — Security Council Seat 3!** |
| `node3/validator-3.key.json` | `sovra1d96f6140a4c4ae797d9e3a5badf467eb756d3d20` | `True` | `d96f6140a4c4ae79` | **NO** | **YES — Security Council Seat 4!** |
| `node4/validator.key.json` | `sovra1d59f04a06ab02d384cd7f52e16fa76024dbd4372` | `True` | `d59f04a06ab02d38` | **NO** | **NO** |

### B. `chain/sovra-mainnet-node/genesis.json` Validators (4 Validators — `0` Compromised Hits)
| Validator | Power | `pubSha256Fp16` | `pubLenBytes` | `nodeIdMatch` | `addrMatch` | Address |
|---|---|---|---|---|---|---|
| `sovra-mainnet-val-0` | `25` | `568f42ca14f9ce53` | `32` | `True` | `True` | `sovra1568f42ca14f9ce53fdc2c149db2a9e58c7a16698` |
| `sovra-mainnet-val-1` | `25` | `b22dfbba1042dce0` | `32` | `True` | `True` | `sovra1b22dfbba1042dce0088f46c5579a2494f1c28790` |
| `sovra-mainnet-val-2` | `25` | `e4ccdad4b54c6adb` | `32` | `True` | `True` | `sovra1e4ccdad4b54c6adbc90993d5a458a7decfb362e5` |
| `sovra-mainnet-val-3` | `25` | `3c800d85af675cc1` | `32` | `True` | `True` | `sovra13c800d85af675cc13098236158c08bcc5c346aad` |

- `sovra-mainnet-node/genesis.json` Security Council Seats 1–5 (`50c0d91e...`, `29b48e12...`, `1c053b3e...`, `fd53035c...`, `0d070eca...`): **`0` compromised matches** (`MAINNET_GENESIS_COMPROMISED_HITS=0`).

### C. Mismatched Single-Validator `sovra-mainnet-seed` & Local Keystore Inventory
- **MISMATCH (`Failed` Hygiene Check):** `chain/sovra-mainnet-node/config.json` & `chain/sovra-mainnet-node/keyring/validator.keystore` hold **`sovra188bf7314475bba74c0740246e3f23dce62c5086d`** (`sovra-mainnet-seed`), which matches root `chain/genesis.json` (`validators[0]`, **single validator `voting_power: 100`**), NOT `chain/sovra-mainnet-node/genesis.json` (`val-0..3`)!
- **Encrypted Keystores Re-Wrapping Compromised Keys (Untracked / `.gitignore`d):**
  - `chain/mytestnet/node0..4/keyring/*.keystore` & `chain/mytestnet/signer0/keyring/validator-0.keystore` hold encrypted copies of the **exact same 5 compromised `9bc310b` addresses/pubkeys**! (Re-encrypting leaked keys does **NOT** restore secrecy.)
- **Rotated Clean Local Keystore Sets (Untracked / `.gitignore`d, distinct from both compromised & mainnet genesis):**
  - `chain/rotated_keys/validator-0..3.keystore` (`sovra1ae36...`, `sovra18b74...`, `sovra158ee...`, `sovra14d56...`)
  - `chain/rotated_keystores/validator-0..3.keystore` (`sovra1e465...`, `sovra1f787...`, `sovra13c97...`, `sovra1162e...`)

---

## 3. Config / Manifest Scan Summary (`28` Files, `57` Matches)

| File(s) | Tracked in `HEAD`? | Compromised Hits | Status |
|---|---|---|---|
| `chain/sovra-mainnet-node/genesis.json` | Yes | **`0`** | **Verified Clean** |
| `chain/genesis.json` | **Yes** | **`4` pubkeys** (`governance_params.security_council.members[0..3]`) + single-validator `power=100` | **Failed — Must replace via genesis ceremony** |
| `chain/genesis-phase2-public.json` | **Yes** | **`4` pubkeys + `4` addrs** | **Failed — Obsolete testnet artifact** |
| `chain/mytestnet/node0..4/{config,genesis}.json` | **Yes** | All `5` nodes reference compromised testnet keys | **Failed — Local testnet only (never deploy)** |
| `deploy/validators/docker-compose.validators.yml` | Yes | `0` hardcoded keys; enforces `TMKMS_ADDRESS` + `SOVRA_PRIVVAL_TLS_REQUIRED=true` + `SOVRA_P2P_STRICT_TLS=true` | **Verified** |
| `docker/Dockerfile.validator` | Yes | Runs `sovrad start --home=/var/lib/sovra` as UID `10002` (no embedded genesis/keys) | **Verified** |
| External deployed servers / running TMKMS daemons | N/A | Cannot inspect external hosts | **Not verified** |

## 4. Required Pre-Mainnet Actions
1. **Replace or remove root `chain/genesis.json`** (and archive `chain/genesis-phase2-public.json` clearly as `testnet-archived`) — never let any deploy script pick up root `chain/genesis.json`.
2. **Quarantine/delete** `chain/mytestnet/node0..4/keyring/` and `signer0/keyring/` once authorized (after testnet teardown).
3. **Reconcile** `chain/sovra-mainnet-node/config.json` and `genesis.json` during the offline 4-org FIPS HSM genesis ceremony — generate fresh HSM-resident validator **AND** Security Council keys (`5` distinct hardware keys).
4. Add a CI preflight test rejecting any genesis JSON referencing any of the 5 compromised `pubSha256Fp16` fingerprints.
