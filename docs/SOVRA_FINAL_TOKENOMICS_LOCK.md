# SOVRA Coin (`SOV`) — Final Tokenomics Lock Specification (Pending Human Ratification)

**Status:** `HOLD FOR HUMAN DECISION` — **NO emission constants in Go code were altered.**  
**Prepared:** Phase 2.1 (Public Mainnet & Real-Money Trading Readiness)  
**Authoritative Code Sources Read:**
- Legacy Go L1 (Read-Only): [`chain/x/issuance/types/constants.go`](file:///D:/Sovra/chain/x/issuance/types/constants.go)
- Cosmos SDK L1 (Primary): [`experimental/sovra-cosmos/x/sovraissuance/types.go`](file:///D:/Sovra/experimental/sovra-cosmos/x/sovraissuance/types.go), [`emission.go`](file:///D:/Sovra/experimental/sovra-cosmos/x/sovraissuance/emission.go), [`keeper.go`](file:///D:/Sovra/experimental/sovra-cosmos/x/sovraissuance/keeper.go)
- SQLite Off-Chain Engine: [`scripts/database-sqlite.ts`](file:///D:/Sovra/scripts/database-sqlite.ts#L7415-L7615)
- Historical Design Docs: `docs/SOVRA_PHASE0_INDEPENDENT_ARCHITECTURE_VERDICT.md`, `docs/SOVRA_COIN_PROTOCOL_GAP_ANALYSIS.md`, `docs/SOVRA_ACTUAL_DEVELOPMENT_STATUS.md`, `docs/SOVRA_OPEN_DECISIONS_AND_DEPENDENCIES.md`

---

## 1. Three Conflicting Schedule Claims Reconciled

| Source | Duration | Total Daily Epochs | Halving Cadence | Actual Status in Repo |
|---|---|---:|---|---|
| **Blueprint Vision Docs** (`CONTRADICT-01`) | 20 years | `7,300` | Flat / unspecified curve | Doc-only constraint; never implemented in Go |
| **Older Audit Docs** (`VIS-13-02/03`) | 25 years | `9,125` | Legacy recurrence claim | Stale doc reference; superseded in `constants.go` |
| **Actual Go Code (`chain/` & `experimental/sovra-cosmos/`)** | **128 years** (32 eras × 4 yrs) | **`46,720`** | **Bitcoin-style 4-year bit-shift** (`Era0 >> era`) | **IMPLEMENTED & TESTED** (`emission_test.go`) |

> [!IMPORTANT]
> Both `chain/x/issuance/types/constants.go` and `experimental/sovra-cosmos/x/sovraissuance/types.go` are **100% aligned** on the 128-year, 4-year halving schedule (`HalvingIntervalEpochs = 1460`, `MaxHalvingEras = 32`, `TotalPolicyEpochs = 46720`, `Era0CommunityBaseDaily = 3,424,657,534 uSOV`, ratio `Validator : Community : Seeder = 2 : 1 : 4`).

---

## 2. Exact Integer `uSOV` Conservation Proof (`1 SOV = 1,000,000 uSOV`)

Verified via exact JavaScript `BigInt` execution against `emission.go` (`Era0CommunityBaseDaily >> era`):

| Parameter | Exact Value (`uSOV`) | Human (`SOV`) | Cap Check |
|---|---:|---:|---|
| `GlobalLifetimeCap` | `100,000,000,000,000` | `100,000,000.000000` | Hard Ceiling |
| `GenesisCap` | `30,000,000,000,000` | `30,000,000.000000` | Fixed at Height 0 |
| `ValidatorCap` (`2x`) | `20,000,000,000,000` | `20,000,000.000000` | Pool Max |
| `CommunityCap` (`1x`) | `10,000,000,000,000` | `10,000,000.000000` | Pool Max |
| `SeederCap` (`4x`) | `40,000,000,000,000` | `40,000,000.000000` | Pool Max |
| `TotalMinableCap` (`2+1+4`) | `70,000,000,000,000` | `70,000,000.000000` | `20M + 10M + 40M` |
| Era 0–0 (`Years 1–4`, `cDay=3,424,657,534`) | `34,999,999,997,480` | `34,999,999.997480` | `50.00%` of minable |
| Era 0–4 (`Years 1–20`, `20-yr window`) | `67,812,499,973,400` | `67,812,499.973400` | **`96.875%` of minable** |
| Sum `Community` (Eras `0..31`) | `9,999,999,981,760` | `9,999,999.981760` | `<= CommunityCap` (dust: `18,240 uSOV`) |
| Sum `Validator` (Eras `0..31`) | `19,999,999,963,520` | `19,999,999.963520` | `<= ValidatorCap` (dust: `36,480 uSOV`) |
| Sum `Seeder` (Eras `0..31`) | `39,999,999,927,040` | `39,999,999.927040` | `<= SeederCap` (dust: `72,960 uSOV`) |
| Sum `Total Minable` (Eras `0..31`) | **`69,999,999,872,320`** | **`69,999,999.872320`** | `<= TotalMinableCap` |
| `GenesisCap + Sum(Eras 0..31)` | **`99,999,999,872,320`** | **`99,999,999.872320`** | `<= GlobalLifetimeCap` |
| Truncation Dust (never minted) | **`127,680`** | **`0.127680`** | Integer right-shift residual |

---

## 3. Sample Era Breakdown (Exact `BigInt` Output)

| Era | Years | Daily `C` (`uSOV`) | Era Total `E = 7 * 1460 * C` (`uSOV`) | Cumulative Minable `E` (`uSOV`) |
|---:|---|---:|---:|---:|
| 0 | 1–4 | `3,424,657,534` | `34,999,999,997,480` | `34,999,999,997,480` |
| 1 | 5–8 | `1,712,328,767` | `17,499,999,998,740` | `52,499,999,996,220` |
| 2 | 9–12 | `856,164,383` | `8,749,999,994,260` | `61,249,999,990,480` |
| 3 | 13–16 | `428,082,191` | `4,374,999,992,020` | `65,624,999,982,500` |
| 4 | 17–20 | `214,041,095` | `2,187,499,990,900` | `67,812,499,973,400` |
| 5 | 21–24 | `107,020,547` | `1,093,749,990,340` | `68,906,249,963,740` |
| 30 | 121–124 | `3` | `30,660` | `69,999,999,862,100` |
| 31 | 125–128 | `1` | `10,220` | `69,999,999,872,320` |
| 32+ | 129+ | `0` | `0` | Terminal (zero new issuance) |

---

## 4. Burn Sinks & Vesting Rules (Implemented in Code)

| Parameter | Value | Source |
|---|---|---|
| Minimum tx fee | `100 uSOV` (`0.0001 SOV`) | `types.go` |
| Tx fee burn | `5000 bps` (`50%`, clamped `5000..7000 bps`) | `types.go` / `emission.go` |
| Handle registration fee burn | `8000 bps` (`80%`) | `types.go` |
| Storage rent fee burn | `5000 bps` (`50%`) | `types.go` |
| Boost/promotion fee burn | `8000 bps` (`80%`) | `types.go` |
| Ad spend burn (off-chain SQLite) | `20%` permanent burn to `did:sov:burn:dead` | `database-sqlite.ts` |
| Genesis vesting cliff | `365 days` (`31,536,000s`) | `types.go` |
| Genesis linear vesting post-cliff | `3 * 365 days` (`94,608,000s`) | `types.go` |

---

## 5. Dual-Genesis Supply Conflict (`RISK-001` Blocker)

- `chain/genesis.json`: sums to `30,000,000,000,000 uSOV` (`30M SOV`, matches `GenesisCap`), **BUT** has 4 burned Security Council keys and `max_gas: -1`.
- `chain/sovra-mainnet-node/genesis.json`: sums to `100,000,000,000,000 uSOV` (`100M SOV`, **EXCEEDS** `GenesisCap` by `70M SOV`!), leaving `0 uSOV` for mining/halving rewards.
- New mainnet genesis (`sovra-mainnet-2`, see [`docs/RISK001_EXECUTION_SIGNOFF.md`](file:///D:/Sovra/docs/RISK001_EXECUTION_SIGNOFF.md)) **MUST** lock accounts sum strictly to `30,000,000,000,000 uSOV`.

---

## 6. Ratification Options (Founder / Governance Sign-Off Required)

- **Option A (Recommended — Keep Current Code):** Ratify the **128-year Bitcoin-style 4-year halving** (`46,720` epochs, `Era0CommunityBaseDaily = 3,424,657,534 uSOV`). Already emits **`96.875%`** (`67.8125M SOV`) in the first 20 years while keeping long-term validator security incentives through year 128 — zero code change or migration break.
- **Option B (Strict 20-Year Hard Cutoff):** Change `emission.go` to emit all `70M SOV` in `7,300` daily epochs (`Era 0..19` or smooth decay), terminating new issuance completely at Year 20 (validators rely solely on tx fees after Year 20).
- **Option C (Strict 25-Year Cutoff):** Change `emission.go` to match stale docs (`9,125` daily epochs).

| Role | Selected Option (`A` / `B` / `C`) | Name / Signature | Date (UTC) |
|---|---|---|---|
| Protocol Founder / Product Owner | `[ ] A   [ ] B   [ ] C` | _____________________ | __________ |
| Lead Protocol Engineer | `[ ] Approved` | _____________________ | __________ |
| Independent Tokenomics Reviewer | `[ ] Approved` | _____________________ | __________ |

> **Current Gate State:** `BLOCKED` pending signed human selection. `experimental/sovra-cosmos/x/sovraissuance/{types.go,emission.go}` remain untouched until ratified.
