# PHASE 10.3 — Sovra Layer 1 Multi-Node Certification

**Timestamp:** 2026-12-15  
**Binary Under Test:** `D:\Sovra\chain\sovrad.exe` (`go1.27.4 windows/amd64`, built cleanly after `go vet ./...` and `15/15` `go test -count=1 ./...`)  
**Cluster Harness:** [verify-live-l1-multinode.ts](file:///d:/Sovra/scripts/infra/verify-live-l1-multinode.ts) (spawns 4 isolated `sovrad.exe` processes in disposable `%TEMP%\sovra-p10-l1-*`)  
**Measured Evidence:** [PHASE10_NETWORK_FAILURE_TESTS.json](file:///d:/Sovra/docs/PHASE10_NETWORK_FAILURE_TESTS.json)

---

## 1. Documented Current Layer 1 Architecture

- **Consensus Mechanism:** Custom Go two-phase BFT commit engine (`chain/consensus/engine.go`, `verifier.go`) enforcing round-robin proposer selection (`(height - 1 + round) % len(validators)`), `> 2/3` (`activePower*3 > totalPower*2`) voting power liveness check prior to proposing, `4s` round timeout advance, and Ed25519 `CommitCertificate` signature verification against `ValidatorSchedule`.
- **Network Protocol & Node Identity:** Custom TCP P2P `Switch` (`chain/p2p/switch.go`, `peer.go`, `tls.go`) deriving Node IDs from Ed25519 public keys (`ComputeNodeID`) with TLS P2P peer transport enabled by default (unless `SOVRA_P2P_DISABLE_TLS=true`) and `PEX`/seed peer discovery.
- **State Store & Modules:** Persistent KV store (`chain/store/store.go`), `SovraApp` (`chain/node/app.go`) integrating `x/auth` (Ed25519 sigs, `"sovra1" + hex(sha256(pub)[:20])`, monotonic account nonces), `x/bank` (integer `cosmossdk.io/math.Int` balances & total supply), `x/issuance` (30M SOV genesis + 100M SOV lifetime cap across 4-year halvings, `50%` EIP-1559 fee burn, unbonding queue), and deterministic `x/wasm` VM (`CW20`, `CW721`, `swap`, `split`).

---

## 2. Live 4-Node Multi-Process Test Matrix (`4 / 4 PASS`)

| Scenario ID | Coverage (Phase 10.3 Scenarios) | Measured Evidence | Status |
| :--- | :--- | :--- | :---: |
| `L1-01` | Start 4 independent `sovrad.exe` nodes (`26656..26687`), P2P discovery, TLS peer mesh & convergence | `heights=[2,2,2,2]`, `minPeers=3`, uniform supply `30,023,972,602,738 uSOV` (`2666ms`) | **PASS** |
| `L1-02` | Encrypted keystore TX signing (`sovrad tx send`), cross-node balance propagation & fee-burn math | User received `5,000,000 uSOV` across all 4 nodes; converged supply `30,023,972,602,688 uSOV` (exact `-50 uSOV` burn of `100 uSOV` fee) (`135ms`) | **PASS** |
| `L1-03` | Invalid Ed25519 sig, wrong nonce, insufficient spendable funds, cross-node TX replay & below-min fee | Rejected with HTTP `400` on all 5 adversarial TX vectors (`bad_sig`, `bad_nonce`, `insufficient_funds`, `cross_node_replay` on Node 3, `low_fee`) (`68ms`) | **PASS** |
| `L1-04` | `1/4` node failure (`75% > 2/3` liveness), `2/4` node failure (`50% <= 2/3` BFT safety halt), restart catchup | `3/4` advanced `H=2->4`; `2/4` halted strictly at `H=4`; restarted `node2`/`node3` caught up cleanly to `heights=[6,6,6,6]` with balance `4,749,900 uSOV` intact (`14,605ms`) | **PASS** |

## 3. Unexecuted / External Phase 10.3 Scenarios

The following stress/kernel scenarios from the 27-item list were **NOT RUN** on this standalone Windows workstation and remain staging Linux CI/chaos gates:
- Kernel `tc netem` latency injection, synthetic packet-loss burst matrix, and process clock-skew (`libfaketime`) injection across multi-region hosts.
- Multi-epoch mempool exhaustion / resource saturation stress testing and live `node` binary rolling upgrade / downgrade across multi-host validators.
- Intentionally corrupted disk SST recovery drill against multi-node cloud volumes (`chain/mytestnet` legacy `-400 uSOV` drift on `node0` confirms historical local testnet drift occurred under prior manual runs; disposable cleanly bootstrapped clusters converged cleanly).
