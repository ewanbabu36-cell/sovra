# Sovra Phase 10 — Dependency & Toolchain Compatibility Matrix

**Date:** 2026-12-20  
**Module:** `github.com/sovra/sovra-cosmos` (`experimental/sovra-cosmos/go.mod`)  
**Host Toolchain:** `go version go1.27.4 windows/amd64`, `CGO_ENABLED=0`, `GCC=NOT_INSTALLED`, `GOMODCACHE=D:\DevCaches\go\pkg\mod`  
**Go Directive:** `go 1.25.0`

---

## 1. Selected & Verified LTS Pins (Pure-Go Windows Build)

| Dependency | Pinned Version | Status on Host | Role / Reason |
|---|---|---|---|
| `github.com/cosmos/cosmos-sdk` | `v0.53.9` | **PASS** | Active LTS line supporting Go 1.25+, `ABCI 2.0`, `collections`, `x/auth`, `x/bank`, `x/consensus` |
| `github.com/cometbft/cometbft` | `v0.38.27` | **PASS** | Latest `v0.38.x` patch matched to `cosmos-sdk v0.53.9` (`ABCI 2.0`, `FilePV`, `SecretConn` P2P) |
| `github.com/cometbft/cometbft-db` | `v0.14.1` | **PASS** | CometBFT block/state GoLevelDB adapter |
| `cosmossdk.io/x/upgrade` | `v0.2.0` | **PASS** | Height-gated `PreBlocker` + `UpgradeHandler` + `upgrade-info.json` |
| `cosmossdk.io/core` | `v0.11.3` | **PASS** | Address/store core interfaces |
| `cosmossdk.io/log` | `v1.6.1` | **PASS** | Structured logger interface |
| `cosmossdk.io/math` | `v1.5.3` | **PASS** | Arbitrary-precision integer arithmetic (`uSOV`, caps, halving) |
| `cosmossdk.io/store` | `v1.1.2` | **PASS** | `CommitMultiStore` with `iavl v1.2.2` Merkle trees |
| `cosmossdk.io/x/tx` | `v0.14.0` | **PASS** | `SIGN_MODE_DIRECT` signing context & Bech32 options |
| `github.com/cosmos/cosmos-db` | `v1.1.3` | **PASS** | Pure-Go `GoLevelDB` / `MemDB` backend |
| `github.com/cosmos/iavl` *(indirect)* | `v1.2.2` | **PASS** | Deterministic Merkle tree backing `AppHash` |
| `github.com/cosmos/gogoproto` | `v1.7.2` | **PASS** | `HybridResolver` for protobuf interface registry |
| `golang.org/x/crypto` *(indirect)* | `v0.55.0` | **PASS** | Updated crypto indirect pin (`chain/` legacy pins `v0.22.0`) |
| `google.golang.org/grpc` *(indirect)* | `v1.83.2` | **PASS** | SDK gRPC routing dependency |
| `google.golang.org/protobuf` *(indirect)* | `v1.36.11` | **PASS** | Protobuf runtime |

---

## 2. Evaluated & Excluded / Blocked Dependencies

| Dependency | Evaluated Version | Compatibility Status | Reason |
|---|---|---|---|
| `github.com/CosmWasm/wasmd` (`wasmvm/v3 v3.0.10`) | `v0.61.17` | **NOT VERIFIED** | Proxy confirms compatibility with `cosmos-sdk v0.53.9` + `cometbft v0.38.27` (`go 1.25.0`), but requires **CGo/GCC + native `libwasmvm`**; host has `CGO_ENABLED=0` and no GCC. Must verify on Linux/macOS CI. |
| `github.com/cosmos/cosmos-sdk` `v0.54.5` / `v0.55.2` | Newer majors | **NOT VERIFIED** | Excluded in favor of `v0.53.9` LTS matched to `cometbft v0.38.27` and `wasmd v0.61.17`. |
| `github.com/cometbft/cometbft` `v0.39.4` / `v0.40.1` / `v1.0.1` | Newer majors | **NOT VERIFIED** | Breaking API/wire changes relative to `cosmos-sdk v0.53.9`. |
| `github.com/sovra/chain` (legacy) | Local repo | **FAIL** (intentionally excluded) | Incompatible bespoke consensus, flat `AppHash`, `cosmossdk.io/math v1.4.0`, `golang.org/x/crypto v0.22.0`, `wazero v1.9.0`; zero imports permitted inside `experimental/sovra-cosmos/`. |
| `ibc-go` | *(unpinned)* | **NOT VERIFIED** | Not added in Stage 1 prototype; pin matching `cosmos-sdk v0.53.9` tag in Stage 2. |

---

## 3. Legacy `chain/go.mod` Incompatibility Highlights

| Package | Legacy `chain/go.mod` | New `experimental/sovra-cosmos/go.mod` | Note |
|---|---|---|---|
| `cosmossdk.io/math` | `v1.4.0` | `v1.5.3` | Upgraded cleanly |
| `golang.org/x/crypto` | `v0.22.0` | `v0.55.0` | Significant security currency jump |
| `google.golang.org/protobuf` | `v1.33.0` | `v1.36.11` | Matches Cosmos SDK v0.53.9 |
| `github.com/cockroachdb/pebble` | `v1.1.5` (direct) | `v1.1.5` (indirect) | Runtime prototype uses `GoLevelDB` (`cosmos-db`) |
| `github.com/tetratelabs/wazero` | `v1.9.0` | *(removed)* | Replaced in target design by `wasmd` / `libwasmvm` |

---

## 4. Toolchain & Vulnerability Scanning Status

| Check | Result | Evidence |
|---|---|---|
| Go toolchain version | **FAIL** (patch lag) | Local host runs **`go1.27.4`**; known stdlib vulns (4 reported in Phase 9 audit on `chain/`) are fixed in `>= go1.27.5`. Pin `go >= 1.27.5` in CI and release builds. |
| `govulncheck ./...` on `experimental/sovra-cosmos/` | **NOT VERIFIED** | Exited **`GOVULNCHECK_EXIT=2`** due to Windows virtual memory exhaustion during VTA callgraph construction (`runtime: VirtualAlloc of 8192 bytes failed with errno=1455`). Re-run on Linux CI runner with `>= 16 GiB` RAM + `go >= 1.27.5`. |
| `go vet ./...` | **PASS** | Exit code `0` across all 5 packages (`app`, `cmd/sovra-cosmosd`, `tests`, `x/sovragov`, `x/sovraissuance`). |
| `go build ./cmd/sovra-cosmosd` (`CGO_ENABLED=0`) | **PASS** | Built `119,876,608`-byte executable, SHA-256 `778EE7B0006F2F4BAF314B06C74622F7E61B62F9CA67E48C713F44F1E7304230` (temporary build artifact deleted after smoke test). |
