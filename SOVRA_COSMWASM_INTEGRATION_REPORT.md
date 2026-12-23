# Sovra Phase 11.3 — CosmWasm / `wasmd` Integration Report

**Date:** 2026-12-20  
**Target Stack:** `github.com/CosmWasm/wasmd v0.61.17` (`github.com/CosmWasm/wasmvm/v3 v3.0.10`)  
**Overall Phase 11.3 Status:** **BLOCKED** *(requires Linux/macOS CGo/GCC environment with sufficient RAM — cannot build or verify safely on this Windows host)*

---

## 1. Compatibility Verification (Proxy-Verified)

| Component | Version | Compatible with `cosmos-sdk v0.53.9` + `cometbft v0.38.27`? | Status on This Host |
|---|---|:---:|:---:|
| `github.com/CosmWasm/wasmd` | `v0.61.17` | **PASS** (proxy `go.mod` pins `go 1.25.0`, `cosmos-sdk v0.53.9`, `cometbft v0.38.27`) | **BLOCKED** (`CGO_ENABLED=0`, `GCC=MISSING`) |
| `github.com/CosmWasm/wasmvm/v3` | `v3.0.10` | **PASS** (matches `wasmd v0.61.17`) | **BLOCKED** (requires native Rust/C shared library `libwasmvm` + GCC/CGo) |

---

## 2. Why Not Executed Locally (Honest Blocker Evidence)

1. **`gcc` and `clang`:** `MISSING` on Windows host.
2. **`CGO_ENABLED`:** `0` (pure-Go Windows build only).
3. **Host Memory Constraint:** `TotalRAM_GB = 7.79`, **`FreeRAM_GB = 0.54–0.64`** — booting WSL2 `Ubuntu-24.04` (present, currently `Stopped`) to compile `wasmd` + `libwasmvm` risks OS paging freeze/OOM (matching the Windows `govulncheck` `errno=1455` OOM earlier).
4. **Docker / Podman:** `MISSING` on host.

---

## 3. Target Integration Blueprint (For Linux CGo CI Runner `>= 16 GiB RAM`)

When provisioned on Linux (`Ubuntu 24.04`, `go >= 1.27.5`, `gcc`, `CGO_ENABLED=1`, `libwasmvm_muslc`/`libwasmvm.x86_64.so`):
1. Pin `github.com/CosmWasm/wasmd v0.61.17` in `experimental/sovra-cosmos/go.mod`.
2. Mount `wasmtypes.StoreKey`, add `wasmtypes.ModuleName: {authtypes.Burner}` to `maccPerms` and `blockedAddrs`.
3. Configure strict `wasmtypes.DefaultWasmConfig()` + permissioned upload policy (`AccessTypeOnlyAddress` governed by `sovragov` / `x/gov`, NEVER permissionless mainnet upload before audit!).
4. Enforce gas metering (`MaxWasmCodeSize = 800 KiB`, explicit `Block.MaxGas = 20_000_000`, `MemoryLimit = 32 MiB` per VM instance).
5. Wire `wasmkeeper.NewKeeper(...)` + `wasmtypes.RegisterMsgServer` / `RegisterQueryServer` + `ante.NewLimitSimulationGasDecorator` + `NewCountTXDecorator`.
6. Execute required lifecycle & security tests:
   - Upload -> Instantiate -> Execute -> Query -> Migrate
   - Unauthorized upload rejected
   - Infinite-loop / OOM / stack-bomb contract triggers deterministic OOG revert across 4 validators with identical `AppHash`
   - Contract-to-module-account send blocked by `blockedAddrs`

---

## 4. Phase 11.3 Acceptance Matrix

| Requirement | Status | Notes |
|---|:---:|---|
| Compatible `wasmd` / `wasmvm` versions identified | **PASS** | `wasmd v0.61.17` + `wasmvm/v3 v3.0.10` |
| Linux/CGo/GCC build environment configured | **BLOCKED** | No native GCC/Docker; host free RAM `0.64 GiB` too low for WSL2 compile |
| Contract upload, instantiate, execute, query | **NOT VERIFIED** | Unexecuted |
| Governance/permission policies & malicious contract tests | **NOT VERIFIED** | Unexecuted |
| Deterministic Wasm execution across validators | **NOT VERIFIED** | Unexecuted |
