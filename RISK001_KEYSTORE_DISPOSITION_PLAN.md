# RISK-001 — KEYSTORE DISPOSITION PLAN (ALL 15 LOCAL `.keystore` FILES)

**Date:** 2026-12-20  
**Files Deleted or Overwritten?** **NO.**  
**Private Material Exported?** **NO** (only format, cipher, KDF, size, address, and `pub_key` prefix inspected).

> **Count Clarification:** `12` denylist hits came from **`6` compromised `.keystore` files** (`2` hits each: `$.address` + `$.pub_key`). For completeness, **all `15`** `.keystore` files found under `chain/` are inventoried below.

---

## 1. Complete 15-Keystore Inventory & Recommended Disposition

All `15` files are: `version: 1`, `cipher: aes-256-gcm`, `kdf: scrypt`, `hasCiphertext: true`, and **`git ls-files` = untracked / `.gitignore`d (`*.keystore`)**.

| # | Path | Bytes | Public Address | `pub_key` Prefix | Matches `9bc310b` Denylist? | Active Node Reference? | Recommended Action (Pending Approval) |
|---|---|---|---|---|---|---|---|
| 1 | `chain/mytestnet/node0/keyring/validator-0.keystore` | `782` | `sovra12a806ca82d506a025d580d40600abc77a69e10e7` | `50dec499bc12` | **YES (`2` hits)** | Local `node0` fixture only (stopped) | **SECURELY DESTROY** (after testnet teardown approval) |
| 2 | `chain/mytestnet/node1/keyring/validator-1.keystore` | `782` | `sovra1664a83c922035ce28bb723e4e92aed1e60e26ea1` | `a81cd7b53eb1` | **YES (`2` hits)** | Local `node1` fixture only (stopped) | **SECURELY DESTROY** |
| 3 | `chain/mytestnet/node2/keyring/validator-2.keystore` | `782` | `sovra1cb55be9a3d2afab1c9bcbffb88367bec797d11cb` | `d6cbcf5c5acf` | **YES (`2` hits)** | Local `node2` fixture only (stopped) | **SECURELY DESTROY** |
| 4 | `chain/mytestnet/node3/keyring/validator-3.keystore` | `782` | `sovra1d96f6140a4c4ae797d9e3a5badf467eb756d3d20` | `b5fc366f668f` | **YES (`2` hits)** | Local `node3` fixture only (stopped) | **SECURELY DESTROY** |
| 5 | `chain/mytestnet/node4/keyring/validator.keystore` | `780` | `sovra1d59f04a06ab02d384cd7f52e16fa76024dbd4372` | `66ad84c25014` | **YES (`2` hits)** | Local `node4` fixture only (stopped) | **SECURELY DESTROY** |
| 6 | `chain/mytestnet/signer0/keyring/validator-0.keystore` | `782` | `sovra12a806ca82d506a025d580d40600abc77a69e10e7` | `50dec499bc12` | **YES (`2` hits)** | Local `signer0` test only (duplicate of #1) | **SECURELY DESTROY** |
| 7 | `chain/sovra-mainnet-node/keyring/validator.keystore` | `780` | `sovra188bf7314475bba74c0740246e3f23dce62c5086d` | `8236781f27b1` | **NO** | Matches `sovra-mainnet-node/config.json` & root `chain/genesis.json` (`power:100`) — **NOT** `val-0..3` | **QUARANTINE & ROTATE** (replace via 4-org FIPS HSM ceremony; do NOT use software keystore on mainnet) |
| 8–11 | `chain/rotated_keys/validator-{0..3}.keystore` | `693` | `sovra1ae36...`, `sovra18b74...`, `sovra158ee...`, `sovra14d56...` | `417442f0...`, `0fa95b0c...`, `e18c05f8...`, `abbc6c1a...` | **NO** | None (prior rotation staging set) | **QUARANTINE** (move offline or destroy once superseded by HSM keys) |
| 12–15 | `chain/rotated_keystores/validator-{0..3}.keystore` | `782` | `sovra1e465...`, `sovra1f787...`, `sovra13c97...`, `sovra1162e...` | `9c796518...`, `407e7d2d...`, `15c2de73...`, `2e428524...` | **NO** | None (Phase 14/15 rotation output) | **QUARANTINE** (software keystores unsuitable for public mainnet; replace with HSM) |

- **Keystone Verification:** Every single keystore's `pub_key` derived its exact `address` via `sovra1 + SHA-256(pub_key)[0..19]` (`15/15 PASS`, verified inside `tests/security/risk001-genesis-and-policy.test.ts` without reading ciphertext).
- **Important Security Rule:** Re-encrypting a leaked Ed25519 key in AES-256-GCM (`#1–#6`) does **NOT** restore confidentiality because the plaintext key remains in `9bc310b`. Treat `#1–#6` as permanently burned.
