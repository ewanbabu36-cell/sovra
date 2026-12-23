# Sovra Phase 11.2 — Go Toolchain & Dependency Security Report

**Date:** 2026-12-20  
**Module:** `github.com/sovra/sovra-cosmos` (`experimental/sovra-cosmos/go.mod`, `go.sum`)  
**Host Toolchain:** `go version go1.27.4 windows/amd64` (`CGO_ENABLED=0`)  
**Latest Upstream Go Release (Verified via `go.dev/dl/?mode=json`):** **`go1.27.5`**  
**Overall Phase 11.2 Status:** **FAIL** *(5 reachable vulnerabilities found by `govulncheck -mode=binary` in `go1.27.4` stdlib and `golang.org/x/net@v0.58.0`; `go mod verify` timed out under host I/O/RAM)*

---

## 1. Reachable Vulnerabilities (`govulncheck -mode=binary sovra-cosmosd-p11.exe`, Exit `3`)

| # | Advisory | Affected Component | Fixed Version | Summary | Status |
|---:|---|---|---|---|:---:|
| 1 | `GO-2026-7052` | `golang.org/x/net@v0.58.0` & `net/http/httputil@go1.27.4` | `x/net@v0.64.0`, `go1.27.5` | Excessive CPU usage in ReverseProxy / HTTP2 trailers | **FAIL** |
| 2 | `GO-2026-7051` | `golang.org/x/net@v0.58.0` & `net/http/internal/http2@go1.27.4` | `x/net@v0.64.0`, `go1.27.5` | Excessive CPU consumption in IDNA processing (`idna.ToASCII`) | **FAIL** |
| 3 | `GO-2026-7049` | `net/http@go1.27.4` | `go1.27.5` | HTTPS proxy HTTP/2 connection pooled under target authority | **FAIL** |
| 4 | `GO-2026-7039` | `mime/multipart@go1.27.4` | `go1.27.5` | Small field names can pin large `Content-Disposition` headers in memory | **FAIL** |
| 5 | `GO-2026-7038` | `encoding/json/v2@go1.27.4` | `go1.27.5` | Excessive memory consumption from unused JSON errors in decoding | **FAIL** |

*(Note: `golang.org/x/net v0.64.0` requires `go 1.26.0`, `x/crypto v0.60.0`, `x/sys v0.50.0`, `x/term v0.48.0`, `x/text v0.44.0` — verified via `proxy.golang.org`. System Go under `C:\Program Files\Go` requires operator/admin upgrade to `go1.27.5+`.)*

---

## 2. Direct Dependency Inventory & License Verification

| Direct Dependency | Version | License File Header |
|---|---|---|
| `cosmossdk.io/core` | `v0.11.3` | Apache License (2.0) |
| `cosmossdk.io/log` | `v1.6.1` | Apache License (2.0) |
| `cosmossdk.io/math` | `v1.5.3` | Apache License (2.0) |
| `cosmossdk.io/store` | `v1.1.2` | Apache License (2.0) |
| `cosmossdk.io/x/evidence` *(added Phase 11)* | `v0.2.0` | Apache License (2.0) |
| `cosmossdk.io/x/tx` | `v0.14.0` | Apache License (2.0) |
| `cosmossdk.io/x/upgrade` | `v0.2.0` | Apache License (2.0) |
| `github.com/cometbft/cometbft` | `v0.38.27` | Apache License (2.0) |
| `github.com/cometbft/cometbft-db` | `v0.14.1` | Apache License (2.0) |
| `github.com/cosmos/cosmos-db` | `v1.1.3` | Apache License (2.0) |
| `github.com/cosmos/cosmos-sdk` | `v0.53.9` | Apache License (2.0) |
| `github.com/cosmos/gogoproto` | `v1.7.2` | BSD-3-Clause *(Cosmos SDK Authors; check exact LICENSE file before commercial redistribution)* |

*Note on transitive dependencies:* `715` Go library components are captured in the CycloneDX 1.5 SBOM; full transitive license scanning (`go-licenses` / `syft` / `cyclonedx-gomod`) is **`NOT VERIFIED`** on this host (`syft`, `cdxgen`, `cyclonedx-gomod` missing).

---

## 3. SBOM, Integrity & Secret Scanning

| Artifact / Check | Status | Evidence |
|---|:---:|---|
| CycloneDX `1.5` SBOM (`experimental/sovra-cosmos/sbom.cdx.json`) | **PASS** | `715` components, `227,034` bytes, SHA-256 `42A1E2901D5B20B8187A550AE99887348CA989B1025D416C6F795B65888B4AA4` |
| `go mod tidy` | **PASS** | Exit `0` (`go.mod` `10,711` B, `go.sum` `237,004` B) |
| `go mod verify` | **NOT VERIFIED** | Stalled >`70s` hashing 715 module zips on host (`0.64 GiB` free RAM); canceled and deferred to Linux CI runner |
| `gitleaks detect --no-git` (`experimental/sovra-cosmos/`) | **PASS** | `422.47 KB` scanned in `510ms`, `0` leaks, exit `0` |
| `gitleaks detect` full repo history (`636` commits) | **FAIL** | `373` historical findings (`RISK-001` OPEN; awaiting authorized rewrite) |

---

## 4. Exact Remediation Commands (Run on `>= go1.27.5` Linux CI Runner)

```bash
# 1. Upgrade host/CI Go toolchain to >= go1.27.5
# 2. Bump x/net (and aligned x/* transitive pins) once go.mod directive updated if required:
cd experimental/sovra-cosmos
go get golang.org/x/net@v0.64.0
go mod tidy
go mod verify
govulncheck ./...
govulncheck -mode=binary ./sovra-cosmosd
```
