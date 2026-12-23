# VEX / Non-Reachability Justification — `GO-2026-5932` (`golang.org/x/crypto/openpgp`)

**Module:** `D:\Sovra\experimental\sovra-cosmos` (`go1.27.5`, `Cosmos SDK v0.53.9`, `CometBFT v0.38.27`)  
**Advisory:** `GO-2026-5932` (`https://pkg.go.dev/vuln/GO-2026-5932`)  
**Status:** **`NOT_AFFECTED` (Transitive Uncalled Dependency — Upstream `Fixed in: N/A`)** — Tracked as `BLK-004` (`OPEN` upstream watch item, NOT converted to `govulncheck exit 0`!).

## Exact Dependency Import Chain (`go mod why`)
```text
github.com/sovra/sovra-cosmos/app
 -> github.com/cosmos/cosmos-sdk/client
 -> github.com/cosmos/cosmos-sdk/crypto/keyring
 -> github.com/cosmos/cosmos-sdk/crypto
 -> golang.org/x/crypto/openpgp/armor
```

## Non-Reachability Evidence
1. `Select-String -Path "experimental/sovra-cosmos/**/*.go" -Pattern "openpgp"` returned **0 matches** in Sovra code.
2. `sovra-cosmosd` exposes only `init-testnet`, `start`, `status`, `backup`, `verify-backup`, and `version` — zero Cosmos SDK keyring armored-key import/export endpoints are compiled into CLI or ABCI handlers.
3. Upstream fix status from `govulncheck -mode=binary -show traces`:
   - `golang.org/x/crypto@v0.60.0`: `Fixed in: N/A`
   - `golang.org/x/crypto/openpgp@v0.1.0-deprecated`: `Fixed in: N/A`
4. Removal requires an upstream Cosmos SDK release migrating `crypto/keyring` off `golang.org/x/crypto/openpgp/armor` (not safely removable via `exclude` without breaking `cosmos-sdk/client`).

## Compensating Controls
- All other 14 prior `govulncheck` vulnerabilities (Go stdlib, `x/net`, `otel`, `klauspost/compress`, `go-jose`, `go-getter`, `ulikunitz/xz`, `aws-sdk-go-v2`) are **patched and eliminated**.
- Validator consensus signing is isolated to `TMKMS` + PKCS#11 HSM (`deploy/testnet-multiorg/tmkms/tmkms.toml.example`).
- Re-evaluate automatically on every Cosmos SDK minor/major upgrade in `.github/workflows/sovra-cosmos-ci.yml`.
