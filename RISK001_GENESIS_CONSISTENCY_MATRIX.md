# RISK-001 — Genesis Consistency Matrix (`chain/genesis.json` vs. `chain/sovra-mainnet-node/genesis.json`)

**Date:** 2026-12-20  
**Files Modified?** **NO** (read-only comparison).  
**Git History Insight:** Between `e91d5dc6` and `1a51a387`, `chain/sovra-mainnet-node/genesis.json` was updated (`max_gas`: `"-1"` -> `"50000000"`, 1 -> 4 validators, burned -> clean council keys), while `chain/genesis.json` and `chain/sovra-mainnet-node/config.json` were NOT updated, creating the current split-brain. **Both `e91d5dc6` and `1a51a387` versions of `chain/sovra-mainnet-node/genesis.json` sum `accounts` to `100T uSOV` (violating `GenesisCap = 30T uSOV`).**

---

## 1. Field-by-Field Consistency Matrix

| Field | `chain/genesis.json` (`4,812` B) | `chain/sovra-mainnet-node/genesis.json` (`4,913` B) | Consumed by Go Runtime? | Status / Finding |
|---|---|---|---|---|
| **Raw SHA-256** | `5edd92a22b098a155da9a54a03e3ed56ef530dff6ce730b68f65f429f5aa13bc` | `e56535d15ae099f8de211c3c76ed268d23d2cf5d13194cca0d538f9bb7c1b86e` | **NO** (never hashed by `sovrad`) | **FAIL** (divergent files) |
| **Canonical JSON SHA-256** | `c072a0b8aa138b5225753461c7b10844fd39efe6933c70cb27e12d97ed31d3f0` | `b500356047c14726e60c3b2f946576ede9ebc6fd2f4e2e41db03b097c924ada6` | **NO** | **FAIL** |
| `chain_id` | `"sovra-mainnet-1"` | `"sovra-mainnet-1"` | **YES** (`app.go:197`; P2P uses `cfg.ChainID`) | **PASS** (identical) |
| `genesis_time` | `1794641117` | `1794641117` | **YES** (`app.go:149,200`) | **PASS** (identical) |
| `consensus_params.block.max_bytes` | `"22020096"` | `"22020096"` | **NO** (unreferenced in `app.go`/`main.go`) | **PARTIAL** (identical, unenforced) |
| `consensus_params.block.max_gas` | **`"-1"`** | `"50000000"` | **NO** (completely ignored in Go runtime — see §2) | **FAIL (divergence & unenforced)** |
| `consensus_params.block.time_iota_ms` | `"1000"` | `"1000"` | **NO** | **PARTIAL** (identical, unenforced) |
| `consensus_params.evidence.*` | `100000` blocks / `172800000000000` ns | `100000` blocks / `172800000000000` ns | **NO** | **PARTIAL** (identical, unenforced) |
| `consensus_params.validator.pub_key_types` | `["ed25519"]` | `["ed25519"]` | **NO** (hardcoded Ed25519 in Go) | **PARTIAL** |
| `validators` (count) | **`1`** (`sovra-mainnet-seed`) | **`4`** (`sovra-mainnet-val-0..3`) | **YES** (`app.go:201-202`) | **FAIL** (root has zero BFT fault tolerance) |
| `voting_power` | `100` (single node) | `25, 25, 25, 25` (sum = `100`) | **YES** (`consensus/types.go`) | **FAIL** (root centralized; mainnet-node mismatches `config.json`) |
| `validators[*].address` == derived pubkey & `node_id` | `addrMatch=true`, `nodeIdMatch=true` (`fp16=88bf7314475bba74`, clean) | All 4 `addrMatch=true`, `nodeIdMatch=true` (`568f42ca...`, `b22dfbba...`, `e4ccdad4...`, `3c800d85...`, all clean) | **YES** | **PASS** internal derivation; **FAIL** external key custody (no HSM/org mapping) |
| `seed_nodes` | `88bf7314...@seed1.sovra.network:26656` | `568f42ca...@val0...`, `b22dfbba...@val1...` | **NO** (`startNode` uses `cfg.P2P.Seeds`) | **FAIL** divergence + placeholder DNS |
| `governance_params.constitutional_cap_*` | `100000000` SOV / `100000000000000` uSOV | `100000000` SOV / `100000000000000` uSOV | **NO** (`GenesisState` omits `GovernanceParams`) | **PARTIAL** (unparsed metadata) |
| `governance_params.sip_001_*` / `sip_002_*` | Present (`0.05` share cap, `30` days) | Present (`0.05` share cap, `30` days) | **NO** (0 Go/TS code references) | **PARTIAL** (unparsed metadata) |
| `governance_params.security_council.threshold` | `"3-of-5"` (`req=3`, `seats=5`, `len=5`, `delay=172800`) | `"3-of-5"` (`req=3`, `seats=5`, `len=5`, `delay=172800`) | **NO** | **PASS** arithmetic |
| `governance_params.security_council.sunset_*` | `sunset_height: 31536000`, `sunset_timestamp: 1826177117` | **OMITTED** | **NO** (top-level only) | **FAIL** divergence |
| `governance_params.security_council.members[0..4]` | **4/5 BURNED `9bc310b` keys** (Seats 1–4: `2a806ca8...`, `664a83c9...`, `cb55be9a...`, `d96f6140...`); Seat 5 clean (`2b1733a9...`) | **0/5 burned** (5 clean distinct keys: `a61867c2...`, `5144df92...`, `14cfba27...`, `aec43bba...`, `64518fc4...`) | **NO** (unparsed today; **root keys match hardcoded `multi-party-approval.ts:56-87`!**) | **FAIL (CRITICAL latent defect on root)** |
| Top-level `security_council` | Present (`threshold`, `required_approvals`, `total_council_seats`, `timelock_delay_seconds`, `sunset_height`, `sunset_timestamp`) | **OMITTED** | **YES** (`app.go:180-190`, `economy.go:570` telemetry only) | **FAIL** (mainnet-node causes `IsSecurityCouncilActive()` -> `false`) |
| `economic_params` | Present (`min_tx_fee_usov: 100`, `fee_burn_bps: 5000`, `unbonding_period_seconds: 1209600`, sunset mirrors) | **OMITTED** (falls back to `DefaultEconomicParams()`) | **YES** (`app.go:144-148`) | **PARTIAL** implicit default |
| `accounts` count & total uSOV | `3` accounts = **`30,000,000,000,000` uSOV (30M SOV)** | `7` accounts = **`100,000,000,000,000` uSOV (100M SOV)** | **YES** (`app.go:118-138`, `issuance/keeper/keeper.go:135`) | **FAIL (STOP-SHIP on `sovra-mainnet-node`!)** — `InitChain` rejects `100T != 30T GenesisCap`! |
| Emission pool account amounts | Not pre-allocated (correct per `issuance/keeper/keeper.go`) | `community: 40T`, `validatorpool: 20T`, `seederescrow: 10T` (**SWAPPED** vs `constants.go:113-116`: `CommunityCap=10T`, `SeederCap=40T`!) | **YES** (`constants.go:104-116`) | **FAIL** (double error: pre-allocated + swapped!) |
| `vesting_accounts` | `3` entries (15T + 10T + 5T = 30T; 12m cliff + 36m linear) | **OMITTED (`0` entries)** | **YES** (`app.go:151-178`) | **FAIL** (tokenomics divergence) |
| `app_state` | Not present (schema uses flat `accounts` / `vesting_accounts` / `validators`) | Not present | N/A | **PASS** (consistent schema absence) |
| Network identity vs `chain/sovra-mainnet-node/config.json` | Matches `node_address` (`sovra188bf...`) & `node_id` (`88bf7314...`) | **MISMATCH** (`val-0..3` do not contain `sovra188bf...`) | **YES** (`sovrad` node key) | **FAIL** split-brain |

> **Correction to Prior Reports:** `chain/genesis-phase2-public.json` (`sovra-testnet-0`) also sums `accounts` to `31,000,000,000,000` uSOV (`4 * 7.5T + 1T` faucet), which also fails `GenesisCap = 30T uSOV` in `issuanceKeeper.InitGenesis`.

---

## 2. Runtime Semantics of `max_gas = "-1"`

**Verdict: NOT an active exploit today — `consensus_params.block.max_gas` is completely unread, unparsed, and unenforced by the Go runtime.**

Exact evidence verified across `chain/`:
1. `chain/node/types.go:147-187`: Defines `BlockConsensusParams.MaxGas string` and `DefaultBoundedConsensusParams()` returning `"50000000"`. No parser or validator exists.
2. `chain/cmd/sovrad/main.go:749-750, 890-903`: Unmarshals `genesis.json` into `node.GenesisState` (ignoring errors) and passes `gen` to `app.InitChain(gen)`. `startNode` never reads `gen.ConsensusParams`.
3. `chain/node/app.go:103-206`: `InitChain` does **not** persist, validate, or read `gen.ConsensusParams`. `SovraApp` has no `consensusParams` field.
4. `chain/node/app.go:1197-1222`: `ExportGenesis` omits `ConsensusParams` entirely.
5. `chain/x/wasm/types/types.go:74,81`: Defines a separate `WasmConfig.MaxGas uint64 = 10_000_000`, which is also **never read** in `chain/x/wasm/keeper/keeper.go` or `chain/x/wasm/vm/vm.go`.
6. Only unit tests assert string inequality `MaxGas != "-1"` (`chain/cmd/sovrad/main_test.go:206,223` and `tests/security/industry-phase-a-gate.test.ts:203-204`).

**Risk Classification:** `"-1"` is **NOT** currently triggering an integer-underflow, parse error, or active exploit because the field is inert. However, **unbounded block execution itself IS a latent DoS design gap** — once consensus/WASM gas metering is implemented, `max_gas` must be parsed as positive `int64`/`uint64` (`> 0`), persisted in state, enforced per block, and rejected if `<= 0` or `"-1"`.

*(Note: `RISK001_ROOT_GENESIS_DISCREPANCY_REPORT.md:33` erroneously stated `max_gas` was consumed by Go consensus gas limits — superseded by this report.)*
