# 4. Sovra — Blockchain Protocol Deep Gap Analysis (Task 3)

**Date:** 2026-12-20  
**Target Inspected:** `chain/` (`15` Go packages, `go 1.26.0` in `chain/go.mod`, built with `go1.27.4` locally)  
**Strict Status Labels:** `PASS` | `FAIL` | `NOT VERIFIED`.  
**Verdict:** **The existing Go chain CANNOT genuinely function as an independent decentralized blockchain.** Similar struct/API names (`InitChain`, `CheckTx`, `DeliverTx`, `BeginBlock`, `CommitCertificate`, `GenesisState`) do **not** provide CometBFT/Cosmos-SDK security guarantees.

---

## 1. Protocol Component Audit Matrix (13 Required Dimensions)

| # | Dimension | Existing Implementation & Exact Source | Gap vs. Production BFT Blockchain | Status |
|---|---|---|---|---|
| 1 | **Consensus Implementation** | Bespoke loop in `chain/cmd/sovrad/main.go:1198-1375` + `chain/consensus/{engine,types,verifier}.go`. No `cometbft` in `chain/go.mod`. | `SignProposal` discarded (`_, _ = ...`); **prevote phase completely skipped**; `POLRound` hardcoded `-1` (`engine.go:153`); receivers precommit without checking proposer turn or block contents; no nil-votes; no vote gossip; **spoofable peer-count quorum** (`main.go:1234-1265`). | **FAIL** |
| 2 | **Transaction Execution** | `handleBroadcastTx` (`main.go:2062-2093`) & P2P `MsgTypeTx` (`main.go:1120-1125`) call `CheckTx` + `DeliverTx` directly upon arrival. | Executes **outside consensus & outside blocks** directly into PebbleDB. `ApplyBlock` ignores `DeliverTx` errors (`_ = app.DeliverTx(tx)`). `GetSignBytes()` (`node/types.go:61-106`) omits `chain_id` (cross-chain replay!). Zero gas metering. | **FAIL** |
| 3 | **Block Production** | `main.go:1291-1292` emits `TxCount: 0, Txs: []node.SignedTransaction{}`. | **100% empty blocks!** Syncing nodes replay empty blocks and permanently diverge from peers that received RPC txs. No block gas/byte limit enforced (`max_gas` inert). | **FAIL** |
| 4 | **`AppHash` / State Commitment** | `computeStateRoot()` / `ComputeCandidateAppHash()` (`chain/node/app.go:944-967`). | Flat `sha256(height:supply:minted:burned)` — **excludes all account balances, nonces, delegations, vesting, handles, and WASM state!** Computed *before* `BeginBlock` mints (`main.go:1282` vs `1326`), guaranteeing hash mismatch on epoch boundaries. No Merkle proofs possible. | **FAIL** |
| 5 | **State Transitions & Atomicity** | `CacheStore` (`chain/store/store.go:412-416`), `ExecuteMint`/`ExecuteBurn` (`app.go:225-231, 303-309`; `x/issuance/keeper/keeper.go:241-279`). | `CacheStore.Iterator` ignores buffered writes/deletes and reads parent directly! Mint/burn callbacks write straight to `app.store` instead of `cacheStore`, breaking rollback atomicity. `wasm/vm/swap.go:769-789` allows cross-contract balance overwrites. | **FAIL** |
| 6 | **Validator Discovery & Set Transitions** | `ValidatorSchedule.AddTransition` (`consensus/types.go:182-224`); `<home>/transition.json` (`main.go:974-1011`); `/consensus/transition` (`main.go:1564-1704`). | `transition.json` loaded **unsigned**! `/consensus/transition` omits `NewValidators`/`RevokedAddresses` from signed digest (`L1627-1628`), stores `PreviousValidators: req.NewValidators` (`L1691`), includes `SOVRA_ALLOW_LOCAL_DEV_RECOVERY_TOKEN` bypass for `sovra-testnet-*`, and mutates locally without consensus propagation. | **FAIL** |
| 7 | **P2P Networking** | `chain/p2p/{peer,switch,tls}.go` — newline JSON/TCP + optional mTLS (contradicts `seeds.txt` claim of `Noise_XX`!). | `tls.RequireAnyClientCert` never binds `hs.NodeID` to cert pubkey; silent plaintext fallback unless `SOVRA_P2P_STRICT_TLS=true`; **no genesis SHA-256 handshake check**; unbounded `PEXResponse` dial-amplification DoS (`switch.go:460-484`); uncapped `BlockRequest` range (`L486-495`); no NAT traversal. | **FAIL** |
| 8 | **Mempool** | None in `chain/`. | Zero mempool queue, fee prioritization, eviction, RBF/sequence ordering, or peer tx gossip validation prior to block proposal. | **FAIL** |
| 9 | **Finality & Double-Sign Safety** | `VerifyCommitCertificate` (`consensus/verifier.go:30-109`); `privval/{local,signer_server}.go`. | `CommitCertificate` Ed25519 signature/quorum math works (`PASS` as unit helper), **but** equivocation evidence stays in memory only (`vp.equivocations`); `LocalPrivValidator` HWM is memory-only; `SignerServer` exposes raw `sign_bytes` bypassing HWM; `sovrad signer start` calls mock `CloudHSMBackend`. | **FAIL** |
| 10 | **Governance** | `IsSecurityCouncilActive` (`economy.go:570-589`). | **Zero** on-chain governance `TxType`s among the `15` tx types (`node/types.go:11-27`). `governance_params.security_council.members` never parsed; SIP-001/002 unenforced; `compromised_denylist.go` has 0 production callers. | **FAIL** |
| 11 | **Economic Invariants** | `x/issuance/types/{constants,emission}.go`, `keeper.go:135`. | Exact `math.Int` `100M` cap / `30M` genesis / 4-yr bit-shift halving (`PASS` in Go unit tests). **Undermined by:** `BeginBlocker` dropping skipped days, `bank.Keeper` allowing sends to `sovra_module_*`, unwired buggy `SlashValidator`, `sovra-mainnet-node/genesis.json` summing `100T != 30T`, and TS DB split-brain. | **FAIL** (runtime) / **PASS** (pure `emission.go` math) |
| 12 | **Chain Upgrades** | Checked via `git grep upgrade\|cosmovisor\|UpgradeHandler chain/`. | **Zero matches in Go code!** No `x/upgrade`, no `UpgradeHandler`, no Cosmovisor-compatible height-gated halt/migration protocol, no app version negotiation. | **FAIL** |
| 13 | **Node Recovery & Sync** | `HealIncompleteBlock` (`app.go:1071-1084`), `ExportGenesis` (`app.go:1197-1222`), `p2p/switch.go:553-583`. | `SaveBlock` runs *before* `BeginBlock`/`Commit` (opposite of `HealIncompleteBlock` assumption!); no atomic block write batch; `ExportGenesis` omits `EconomicParams`, `VestingAccounts`, `SecurityCouncil`, `ConsensusParams`, delegations, handles, & WASM; no state sync / snapshot sync; fire-and-forget block batch sync without continuity check. | **FAIL** |

---

## 2. Go Supply Chain & Compilation Baseline
- `cd chain && go test -count=1 ./...` -> `15/15` packages **PASS** (note: unit tests do not cover real multi-node adversarial BFT, tx-in-block divergence, or Wazero execution!).
- `govulncheck ./...` -> **FAIL** (`exit 3`): `4` reachable Go `1.27.4` stdlib vulnerabilities (`GO-2026-7052`, `GO-2026-7051`, `GO-2026-7049`, `GO-2026-7038`, fixed in `go1.27.5`). `GO-2026-6865` fixed (`klauspost/compress@v1.20.2`).
- `chain/privval/hsm_pkcs11_cgo.go` (SoftHSM2 / hardware HSM) -> **NOT VERIFIED** (build-tagged Linux/macOS CGo, unexecuted on Windows host).

---

## 3. Architectural Recommendation: Rebase vs. Rewrite
- **Do NOT continue patching the custom Go consensus loop in `chain/cmd/sovrad/main.go`.** Reaching Tendermint/CometBFT-equivalent safety (prevote/precommit locking, nil-votes, vote-set gossip, fork accountability, PEX/reactor rate limiting, state sync, light-client proofs, IAVL/SMT Merkle roots, Cosmovisor upgrades) from scratch carries extreme consensus-bug risk and 6–12+ engineer-months of formal audit cost.
- **Recommended Path:** Rebase Layer A onto **CometBFT + Cosmos SDK** (or CometBFT + minimal ABCI 2.0 Go app preserving `x/issuance` exact `math.Int` halving/vesting/burn rules), giving battle-tested BFT consensus, IAVL Merkle proofs, EIP-155-style `chain_id` signing, mempool, block gas limits, state sync, light-client IBC compatibility, `x/gov`, `x/upgrade`, and `x/wasm` (`wasmvm`) out of the box.
