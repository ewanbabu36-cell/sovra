# Sovra Phase 11.5 — IBC-Go Compatibility & Security Report

**Date:** 2026-12-20  
**Evaluated Module:** `github.com/cosmos/ibc-go/v10 v10.7.0` (`2026-05-20`)  
**Overall Phase 11.5 Status:** **NOT VERIFIED** *(compatibility confirmed on Go module proxy; full keeper/channel/packet/relayer integration not implemented in this milestone)*

---

## 1. Live Proxy Compatibility Audit

| Package | Version | `go.mod` Requirements | Compatible with `sovra-cosmos`? |
|---|---|---|:---:|
| `github.com/cosmos/ibc-go/v10` | **`v10.7.0`** (`2026-05-20T13:52:09Z`, commit `40c9dbe397c8bb385dc03cd2cfc8e36c4023a2ba`) | `go 1.23.8`, `cosmos-sdk v0.53.4`, `cometbft v0.38.17`, `cometbft-db v0.14.1` | **PASS** (same `v0.53.x` / `v0.38.x` minor line as `v0.53.9` / `v0.38.27`) |
| `github.com/cosmos/ibc-go/v8` | `v8.8.0` (`2025-12-18T13:11:42Z`) | Targets older `cosmos-sdk v0.50.x` | **NOT APPLICABLE** (superseded by `v10` for SDK `v0.53`) |

---

## 2. Target Integration Architecture (Next Stage)

1. Pin `github.com/cosmos/ibc-go/v10 v10.7.0` and add `capability`/`ibc`/`ibctransfer` KV stores + `ibctransfertypes.ModuleName: {Minter, Burner}` to `maccPerms` and `blockedAddrs` (IMPORTANT: exempt ONLY verified IBC escrow/mint paths inside `WithMintCoinsRestriction` so arbitrary `ibc/...` voucher mints cannot bypass `sovraissuance` `usov` caps — **native `usov` minting MUST stay strictly capped at `100M SOV`!**).
2. Mount `07-tendermint` light client, `IBCKeeper`, `TransferKeeper`, and register Msg/Query servers + router.
3. Run two-chain `ibctesting` Coordinator suite verifying:
   - Light client create/update/misbehaviour freeze
   - Connection & channel handshake
   - ICS-20 packet send, receive, acknowledgement, timeout, and escrow refund
   - Replay packet rejection, malicious relayer rejection, out-of-order channel protection
   - Cross-chain total escrow + voucher supply conservation (`sum(escrow) == sum(vouchers)`)

---

## 3. Acceptance Status

| Criterion | Status | Evidence / Reason |
|---|:---:|---|
| Compatible `ibc-go` release verified | **PASS** | `ibc-go/v10 v10.7.0` verified via `proxy.golang.org` |
| Client / connection / channel / packet implementation | **NOT VERIFIED** | Not yet wired into `experimental/sovra-cosmos/app/app.go` |
| Replay, timeout refund, misbehaviour, and cross-chain accounting tests | **NOT VERIFIED** | Unexecuted |
