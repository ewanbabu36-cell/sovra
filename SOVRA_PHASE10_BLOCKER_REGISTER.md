# Sovra Phase 10 — Blocker Register

**Date:** 2026-12-20  
**Release Verdict:** **NOT READY FOR PUBLIC TESTNET OR MAINNET** (isolated prototype `PASS` only).

---

| Blocker ID | Severity | Area | Exact Description | Status | Required Resolution |
|---|---|---|---|---|---|
| **P10-BLK-001** | **CRITICAL** | Key Custody (`RISK-001`) | `RISK-001` remains **OPEN**: 5 historical plaintext Ed25519 keys exposed in Git commits `9bc310b`, `50b9c46`, `c40011b`; 6 legacy keystores & 53 unapproved policy exemptions pending owner disposition; dual genesis conflict (`chain/genesis.json` vs `chain/sovra-mainnet-node/genesis.json`) unresolved. | **FAIL** | Human-authorized `git-filter-repo`, GitHub GC, keystore destruction, signed denylist policy, external host attestation |
| **P10-BLK-002** | **CRITICAL** | Compliance (`RISK-008`) | FIU-IND registration, live PSP/KYC credentials, Section 194S 1% TDS enforcement, and legal sign-off absent for fiat/commercial flows. | **FAIL** | External legal/compliance execution before public financial launch |
| **P10-BLK-003** | **HIGH** | Go Toolchain CVEs | Local host builds with **`go1.27.4`** (4 stdlib vulns fixed in `go1.27.5`); `govulncheck ./...` on `experimental/sovra-cosmos/` hit Windows OOM (`errno=1455`, exit `2`). | **FAIL** (`go1.27.4`) / **NOT VERIFIED** (`govulncheck`) | Upgrade build hosts & CI to `>= go1.27.5` and run `govulncheck` on Linux runner (`>= 16 GiB` RAM) |
| **P10-BLK-004** | **HIGH** | Hardware Signer / HSM | Prototype uses local plaintext `privval.FilePV`. Production validator signing requires TMKMS + FIPS 140-3 Level 3 HSM supporting non-extractable Ed25519 keys. | **NOT VERIFIED** | Provision HSM + run SoftHSM2/hardware double-sign & HWM persistence tests |
| **P10-BLK-005** | **HIGH** | Missing Stage 2 Modules | `x/staking`, `x/slashing`, `x/distribution`, `x/evidence`, `ibc-go`, protobuf `Msg`/`Query` servers for `x/sovraissuance` and `x/sovragov`, persistent IAVL serialization of full council proposal/revocation state, and `x/bank` vesting spend-lock enforcement are not yet implemented. | **NOT VERIFIED** | Implement Stage 2 full SDK module wiring + integration tests |
| **P10-BLK-006** | **HIGH** | CosmWasm (`wasmd`) | `github.com/CosmWasm/wasmd v0.61.17` (`wasmvm/v3 v3.0.10`) requires CGo/GCC + `libwasmvm` and cannot compile on this `CGO_ENABLED=0` Windows host. | **NOT VERIFIED** | Build & test deterministic gas-metered CosmWasm execution on Linux/macOS CI |
| **P10-BLK-007** | **HIGH** | Multi-Org WAN & Partition Drill | All tests ran on loopback TCP (`127.0.0.1`). Zero external org validators, zero WAN latency/packet-drop `2-vs-2` split-brain test, zero zero-domain bootstrap drill (`sovra.network` blocked). | **NOT VERIFIED** | Execute `>= 4`-org multi-cloud/region staging testnet with Linux `tc` netem / firewall `2-vs-2` drill |
| **P10-BLK-008** | **MEDIUM** | Address Format Unification | Legacy TS/mobile runtimes still derive `sha256(did)[:38]` addresses rather than Cosmos SDK Bech32 `sovra1` (`app/encoding.go`). | **FAIL** | Golden BIP-39 vector test matching Go, TS, Android, and iOS |
| **P10-BLK-009** | **MEDIUM** | Multi-Decade Catch-Up Performance | `x/sovraissuance.BeginBlocker` loops per daily epoch (`lastProcessed+1..epoch`); jumping `46,720` epochs in 1 block creates ~`186k` KV writes. | **NOT VERIFIED** | Add full-era batching optimization + benchmark test |
| **P10-BLK-010** | **MEDIUM** | External Audit & Pentest | Zero independent third-party BFT, cryptography, Cosmos SDK module, or CosmWasm security audit completed. | **NOT VERIFIED** | Commission external audit; close all Critical/High findings prior to mainnet |
