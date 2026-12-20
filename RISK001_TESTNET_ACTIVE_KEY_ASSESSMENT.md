# RISK-001 — TESTNET ACTIVE KEY & CONFIGURATION ASSESSMENT

**Date:** 2026-12-20  
**Scope:** All 5 testnet nodes (`chain/mytestnet/node0..4`), `chain/mytestnet/signer0`, `chain/genesis-phase2-public.json`, local running processes, and external host caveat.

---

## 1. Per-Node Assessment (`chain/mytestnet/node0..4`)

| Node | `moniker` | `chain_id` | RPC / P2P Port | `node_address` (Burned `9bc310b`?) | Genesis Validators | Keystore Present? | `data/` Last Modified | Classification |
|---|---|---|---|---|---|---|---|---|
| `node0` | `validator-0` | `sovra-testnet-0` | `26657` / `26656` | `sovra12a80...` (**YES — `2a806ca82d506a02`**) | `val-0..3` (`25` each) | Yes (ignored, wraps burned key) | `2026-11-21` | Historical local testnet fixture (**NOT active**) |
| `node1` | `validator-1` | `sovra-testnet-0` | `26667` / `26666` | `sovra1664a...` (**YES — `664a83c922035ce2`**) | `val-0..3` (`25` each) | Yes (ignored, wraps burned key) | `2026-10-15` | Historical local testnet fixture (**NOT active**) |
| `node2` | `validator-2` | `sovra-testnet-0` | `26677` / `26676` | `sovra1cb55...` (**YES — `cb55be9a3d2afab1`**) | `val-0..3` (`25` each) | Yes (ignored, wraps burned key) | `2026-11-21` | Historical local testnet fixture (**NOT active**) |
| `node3` | `validator-3` | `sovra-testnet-0` | `26687` / `26686` | `sovra1d96f...` (**YES — `d96f6140a4c4ae79`**) | `val-0..3` (`25` each) | Yes (ignored, wraps burned key) | `2026-11-21` | Historical local testnet fixture (**NOT active**) |
| `node4` | `node4-participant` | `sovra-testnet-0` | `26697` / `26696` | `sovra1d59f...` (**YES — `d59f04a06ab02d38`**) | `val-0..3` (`25` each, non-val peer) | Yes (ignored, wraps burned key) | `2026-10-15` | Historical local testnet fixture (**NOT active**) |
| `signer0` | N/A | N/A | N/A | `sovra12a80...` (**YES — duplicate `node0`**) | N/A | Yes (ignored, wraps burned key) | `2026-10-19` | Historical local remote-signer test (**NOT active**) |

- **`chain/genesis-phase2-public.json`:** `chain_id: "sovra-testnet-0"`, `genesis_time: 1792061459`, `4` validators (`seed-validator-0..3` = burned `node0..3`, `25` power each). Tracked archived testnet fixture (**never deploy for mainnet**).
- **Local P2P Binding:** All 5 `config.json` files hardcode `127.0.0.1` loopback seed/peer addresses (confirming local developer cluster only).

## 2. Active Node / External Host Verification
- **Local Workstation (`PASS`):** `Get-Process` found **`0`** running `sovrad`, `tmkms`, `cometbft`, `tendermint`, `hsm`, `yubihsm`, or `softhsm` processes.
- **External / Remote / Cloud Validator Hosts (`NOT VERIFIED`):** No SSH/API/Kubernetes access exists from this workstation to verify whether any remote VM or staging node still holds or trusts any of the 5 burned fingerprints (`2a806ca82d506a02`, `664a83c922035ce2`, `cb55be9a3d2afab1`, `d96f6140a4c4ae79`, `d59f04a06ab02d38`). Operators MUST run `check-compromised-validator-keys.ts` on every external host before closing `RISK-001`.
