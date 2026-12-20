# PHASE 10.3 — Consensus Safety & Controlled Architecture Review

**Timestamp:** 2026-12-15  
**Scope:** `chain/consensus/`, `chain/cmd/sovrad/main.go`, `chain/node/app.go`, `chain/p2p/`

Per Section 4 (Phase 10.3) strict governance rules, consensus protocol architecture was **audited without mutating consensus logic** and evaluated against real BFT safety invariants.

---

## 1. Verified Consensus Safety Properties (`PASS` / Observed)

1. **`> 2/3` Voting Power Quorum Enforcement (`cmd/sovrad/main.go:1248-1265`, `consensus/verifier.go:30-108`):**
   - Block production halts cleanly when active connected voting power drops to `<= 2/3` (`2/4 = 50%` empirically verified halting at `H=4`).
   - `VerifyCommitCertificate` verifies Ed25519 canonical precommit signatures (`SOVRA_CONSENSUS_VOTE:<chainID>:<step>:<H>:<R>:<hash>`), rejects duplicate validator entries, revoked validators (`ValidatorSchedule`), voting-power mismatches, and insufficient quorum.
2. **Fork-Choice & Proposal Discipline:** Candidate proposals without a verified `CommitCertificate` are never committed (`main.go:1047-1058`).

---

## 2. Critical Consensus Architectural Findings (Mainnet Release Blockers)

The following structural defects prevent claiming full CometBFT-equivalent deterministic BFT state-machine replication for unrestricted public mainnet:

1. **`P10-DEF-010` (`P0` Release Blocker) — Out-of-Band Mempoolless `DeliverTx` Execution Before Block Consensus (`cmd/sovrad/main.go:1075, 1124, 2077`):**
   - *Observed Behavior:* `handleBroadcastTx` (`/broadcast_tx` and `/broadcast_tx_commit`) executes `app.CheckTx(tx)` **and** `app.DeliverTx(tx)` synchronously against the receiving node's state BEFORE a block is proposed or finalized by a `2/3+` `CommitCertificate`. Peers receiving gossiped transactions via `OnReceiveTx` likewise invoke `app.DeliverTx(tx)` immediately out-of-band, while periodic block proposals set `Txs: []node.SignedTransaction{}` (`main.go:1292`).
   - *Safety Risk:* Under concurrent conflicting transactions submitted to distinct validators (`A` receives `TX_1(nonce=k)`, `B` receives `TX_2(nonce=k)`), each node commits a different winner out-of-band without total block ordering. Furthermore, submitting transactions to a minority-partitioned node mutates local state before network quorum exists.
   - *Controlled Architecture Remediation Plan:* Replace eager `DeliverTx` in `handleBroadcastTx` and `OnReceiveTx` with an ordered validated mempool queue (`CheckTx` only), include drained mempool transactions inside proposer `blockData.Txs`, compute `app.ComputeCandidateAppHash` over a `CacheWrap` execution of `blockData.Txs`, and execute `DeliverTx` deterministically ONLY inside block finalization once `CommitCertificate` (`> 2/3`) is verified.

2. **`P10-DEF-011` (`P1` Mainnet Blocker) — Non-Comprehensive `AppHash` State Root (`node/app.go:944-967`):**
   - *Observed Behavior:* `computeStateRoot()` computes `SHA256(height:totalSupply:lifetimeMinted:lifetimeBurned)`.
   - *Safety Risk:* Transfers between two accounts preserve `totalSupply`, so two divergent nodes holding different per-account balances produce an identical `AppHash` as long as `height` and aggregate totals match.
   - *Controlled Architecture Remediation Plan:* Replace aggregate hashing with an incremental deterministic Merkle / IAVL root over all committed bank, auth/nonce, staking, issuance, and wasm KV state prefixes.

3. **`P10-DEF-012` (`P1`) — `chain/mytestnet` Legacy DB Drift & Compromised Historical Keys:**
   - *Observed Behavior:* Pre-existing `chain/mytestnet/node0` database retained `-400 uSOV` drift vs `node1..3` from prior manual sessions, and `mytestnet` validator addresses overlap with historical commit `9bc310b`.
   - *Remediation:* Mainnet genesis (`sovra-mainnet-node`) already uses disjoint keys; retire/regenerate `mytestnet` keystores prior to public testnet use and keep tests strictly in disposable temp dirs.
