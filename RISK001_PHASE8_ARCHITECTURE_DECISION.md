# RISK-001 — Phase 8 Architecture Decision & Final Verdict

**Date:** 2026-12-20  
**Project:** `D:\Sovra`  
**Branch:** `phase8/security-certification`  
**Baseline:** `e91d5dc6a08d5d72b34dfe775d4ab3ea188342c6` | **Current HEAD:** `1a51a38718df7a3bde669dad6ad33da95ae5124e`  
**Production Readiness Verdict:** **NOT PRODUCTION-READY — `RISK-001` REMAINS `OPEN`.**  
**Safety Compliance:** Zero production genesis edits, zero key rotations, zero keystore deletions, zero Git history rewrites, zero force-pushes, zero mainnet starts, zero threshold changes, zero fabricated owner approvals.

---

## 1. Architecture Decision (ADR-RISK001-01)

**Decision:** Reject **both** `chain/genesis.json` and `chain/sovra-mainnet-node/genesis.json` as-is. Establish a **single canonical mainnet genesis artifact** generated exclusively by a witnessed, offline **4-organization FIPS 140-3 HSM ceremony** (Option A), and eliminate all duplicate genesis paths, inert config fields, and hardcoded council keys.

### Required Schema & Runtime Fixes (Pending Human Authorization to Execute)
1. **Single Canonical Genesis (`chain/sovra-mainnet-1/genesis.json` or unified `chain/sovra-mainnet-node/genesis.json`, with root duplicate removed or symlinked/generated):**
   - `chain_id: "sovra-mainnet-1"`, fresh ceremony `genesis_time`.
   - `consensus_params.block.max_gas: "50000000"` **AND** wire Go `SovraApp` + `wasm/keeper` to parse (`> 0`), persist, and enforce `max_gas` and `max_bytes`.
   - `validators`: `>= 4` independent organizations, HSM-backed Ed25519 keys, `voting_power: 25` each (sum `100`), real DNS/endpoints (not `val*.sovra.network` placeholders).
   - `accounts`: Exact sum = **`30,000,000,000,000` uSOV (`GenesisCap`)** — do **NOT** pre-allocate unminted emission pools (`ValidatorCap=20T`, `CommunityCap=10T`, `SeederCap=40T` are minted by `issuance` epochs, and `sovra-mainnet-node/genesis.json` also swapped `Community` and `Seeder`!).
   - Explicit `vesting_accounts` summing to approved allocations, explicit `economic_params`, and **unified** `security_council` schema (parsed by Go `InitChain` AND TS governance — including `members`, `pub_key`, `required_approvals`, `timelock_delay_seconds`, `sunset_height`, `sunset_timestamp`).
2. **Startup & Transport Fail-Closed Hardening (`chain/cmd/sovrad/main.go`):**
   - Stop ignoring `json.Unmarshal` errors on `config.json` and `genesis.json` (L742, L750).
   - Enforce `cfg.ChainID == gen.ChainID` at startup and pin/verify expected genesis SHA-256 in config + P2P handshake (`chain/p2p/switch.go`).
   - Wire `privval.ValidateGenesisJSONNoCompromisedKeys` (`chain/privval/compromised_denylist.go`) into `startNode` and `InitChain`.
   - Fix `ExportGenesis` (`chain/node/app.go:1197-1222`) to preserve `ConsensusParams`, `EconomicParams`, `VestingAccounts`, `SecurityCouncil`, and `SeedNodes`.
   - Align Docker/Compose/K8s/Terraform to mount the single canonical genesis (remove unread `CHAIN_ID` / `SOVRA_VALIDATOR_HOME` mismatches and standardize on `/var/lib/sovra`).
3. **Security Council & Codebase Cleanup:**
   - Remove the 4 burned `9bc310b` keys from `packages/identity/src/governance/multi-party-approval.ts:56-87` and rebuild `apps/sovra-mobile/android/app/src/main/assets/bundle.js` + `chain/cmd/sovrad/static/sovra.bundle.js`.
   - Require `strictRegistry: true`, remove legacy raw-hash fallback, add pubkey deduplication, enforce `COMPROMISED_VALIDATOR_DENYLIST`, and bind `MultiPartyApprovalEngine` to canonical genesis config + sunset.
   - Replace `scripts/admin-security.ts`'s non-empty-string `passkeySignature` check with real cryptographic signature verification (WebAuthn/Ed25519), enforce threshold floor + council DID/pubkey membership, add HTTP execute route after timelock, and close the single-admin bypass on `POST /api/admin/circuit-breaker/toggle`.
   - Retire fallback burned validator addresses from `scripts/chain-supervisor.ts:132-135` and `scripts/database-engine.ts:9188,9217,15222,15242`.

---

## 2. Explicit Answers to All 9 Final Verdict Questions

1. **Which genesis is authoritative and why?**  
   **Neither.** `sovrad start` reads `<--home>/genesis.json` (neither repo file is mounted by Docker, Compose, K8s, or Terraform). `chain/genesis.json` passes `GenesisCap` (`30T`) and matches `sovra-mainnet-node/config.json`, **but** embeds `4` burned Council keys, single validator `power: 100`, and `max_gas: "-1"`. `chain/sovra-mainnet-node/genesis.json` has `4` clean validators, `0` burned keys, and `max_gas: "50000000"`, **but** fails `issuanceKeeper.InitGenesis` (`100T != 30T GenesisCap`), swaps `CommunityCap`/`SeederCap`, drops `economic_params`/`vesting_accounts`/top-level `security_council`, and mismatches `config.json`.
2. **Does Security Council authorization actually work?**  
   **NO.** Go only reads top-level sunset metadata for read-only telemetry (`IsSecurityCouncilActive`). Live HTTP `/api/admin/multisig/*` checks only non-empty strings (no crypto verification, single-admin circuit-breaker toggle bypass). `MultiPartyApprovalEngine` verifies Ed25519 signatures **but** has zero production callers, ignores genesis, and hardcodes 4 burned keys.
3. **Are the four burned keys merely latent references or currently trusted identities?**  
   **Latent unparsed references in Go `sovrad`, YET hardcoded into TS governance library source AND shipped JS bundles:** `chain/genesis.json:42-78` is unparsed by Go today, but `packages/identity/src/governance/multi-party-approval.ts:56-87` embeds those exact 4 keys (exceeding the `3-of-5` threshold if `bindGenesisCouncil: true` is ever enabled), and all 4 prefixes are compiled into `apps/sovra-mobile/android/app/src/main/assets/bundle.js` and `chain/cmd/sovrad/static/sovra.bundle.js`.
4. **Are any compromised keys still usable?**  
   **Cryptographically YES wherever trusted** (plaintext private keys remain in Git commits `9bc310b`, `50b9c46`, `c40011b`), and **`6` local encrypted `.keystore` files wrap them**. They are **not** loaded by any running local `sovrad` process (`0` running) and **not** in `chain/sovra-mainnet-node/genesis.json`. Whether any external host trusts them is **`NOT VERIFIED`**.
5. **Can the six keystores safely be destroyed?**  
   **NO — not yet.** Deletion requires (a) explicit human owner authorization, (b) external host/cloud-snapshot sweep confirming zero active dependencies, (c) signed destruction manifest with public fingerprints only, and (d) confirming `chain/mytestnet/node0` and `signer0` duplicates are destroyed together (plus backup verification; `D:\Sovra\backups\` is absent locally, external backups `NOT VERIFIED`).
6. **Which of the nine remaining keystores are production-compatible?**  
   **ZERO (`0/9`) are production-mainnet compatible.**  
   - `4` (`chain/rotated_keys/validator-{0..3}.keystore`): **Format-incompatible** with Go `chain/x/auth.DecryptKey` (`48B` seed ciphertext, `kdfparams`, `cipherparams.iv`, no `id`, no GCM AAD).  
   - `4` (`chain/rotated_keystores/validator-{0..3}.keystore`): **Go-format-compatible for `sovra-recovery-1` testnet ONLY** (software keys on dev disk; violate production HSM mandate).  
   - `1` (`chain/sovra-mainnet-node/keyring/validator.keystore`): **Go-format-compatible for local seed only**, single-validator software key on dev disk — **must be replaced by 4-org FIPS 140-3 HSM keys**.
7. **Which exemptions are genuinely justified?**  
   **Zero (`0/53`) are currently approved.** All `11` entries (`53` refs) remain `PENDING_OWNER_SIGN_OFF` / `PENDING_OWNER_ASSIGNMENT` and **now fail closed (`exit 2`)** under the hardened scanner. At most `chain/mytestnet/node0/{config,genesis}.json` (`9` refs) have a **short-term conditional** justification while migrating `scripts/chain-supervisor.ts` off its default path; the other `44` refs (including `chain/genesis-phase2-public.json` with `31T != 30T GenesisCap`) should be retired and deleted rather than exempted.
8. **What requires human approval?**  
   1. Selecting/running Option A (4-org offline FIPS 140-3 HSM genesis ceremony) & unifying canonical genesis path.  
   2. Authorizing deletion of the `6` compromised `mytestnet` `.keystore` files & quarantine/retirement of the `9` software keystores.  
   3. Signing `owner` + `approvedBy` (or deleting) the `11` historical JSON fixtures in `risk001-denylist-policy.json`.  
   4. Authorizing removal/replacement of burned keys in `multi-party-approval.ts`, `chain-supervisor.ts`, `database-engine.ts`, and rebuilding bundles.  
   5. Authorizing `git-filter-repo` history rewrite, force-push, and GitHub Support GC purge (`9bc310b`, `50b9c46`, `c40011b`).  
   6. Executing external cloud/validator attestation sweep (`RISK001_EXTERNAL_VALIDATOR_VERIFICATION_PLAN.md`).
9. **What remains before `RISK-001` closure?**  
   Canonical `30T` HSM genesis live across `>= 4` attested external orgs; burned keys eradicated from `chain/genesis.json`, `multi-party-approval.ts`, JS bundles, and dev defaults; Go runtime wired with denylist + `chain_id`/hash check + real `max_gas` enforcement + real Security Council auth (and crypto verification in `admin-security.ts`); all `6` compromised keystores destroyed + backups checked; `git-filter-repo` + remote purge completed; CI upgraded to `--all --include-code --no-exceptions` (exit `0`); and independent post-remediation audit completed.

---

## 3. Deliverable Index (Phase 8 — RISK-001 Genesis Authority & Key Lifecycle)

1. [RISK001_AUTHORITATIVE_GENESIS_ANALYSIS.md](file:///d:/Sovra/RISK001_AUTHORITATIVE_GENESIS_ANALYSIS.md)
2. [RISK001_SECURITY_COUNCIL_CODE_TRACE.md](file:///d:/Sovra/RISK001_SECURITY_COUNCIL_CODE_TRACE.md)
3. [RISK001_GENESIS_CONSISTENCY_MATRIX.md](file:///d:/Sovra/RISK001_GENESIS_CONSISTENCY_MATRIX.md)
4. [RISK001_ALL_15_KEYSTORE_LIFECYCLE_MATRIX.md](file:///d:/Sovra/RISK001_ALL_15_KEYSTORE_LIFECYCLE_MATRIX.md)
5. [RISK001_53_EXCEPTION_APPROVAL_MATRIX.md](file:///d:/Sovra/RISK001_53_EXCEPTION_APPROVAL_MATRIX.md)
6. [RISK001_CI_ENFORCEMENT_ROLLOUT.md](file:///d:/Sovra/RISK001_CI_ENFORCEMENT_ROLLOUT.md)
7. [RISK001_EXTERNAL_VALIDATOR_VERIFICATION_PLAN.md](file:///d:/Sovra/RISK001_EXTERNAL_VALIDATOR_VERIFICATION_PLAN.md)
8. [RISK001_PHASE8_ARCHITECTURE_DECISION.md](file:///d:/Sovra/RISK001_PHASE8_ARCHITECTURE_DECISION.md)
