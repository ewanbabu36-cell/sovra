# 11. Sovra — Protocol Acceptance Criteria (Objective Exit Gates)

**Date:** 2026-12-20  
**Rule:** Every gate requires **reproducible automated or independently witnessed evidence**. Current status uses strictly `PASS` | `FAIL` | `NOT VERIFIED`.

---

## Gate 1 — Independent Public Testnet Readiness

| # | Acceptance Criterion | Objective Verification Test | Current Status |
|---|---|---|---|
| 1 | Single canonical genesis passes `InitChain` (`sum(accounts) == 30,000,000,000,000 uSOV`), `>= 4` validators, bounded `max_gas > 0`, `0` burned keys | Automated Go `InitChain` + `check-compromised-validator-keys.ts --target <genesis>` | **FAIL** (`chain/genesis.json` has `4` burned keys + `max_gas:-1`; `sovra-mainnet-node` = `100T != 30T`) |
| 2 | Full 2-phase BFT consensus (prevote + precommit + locking), mempool, and **in-block** tx execution (`TxCount > 0`) | 4-node cluster submits 100 txs; all 4 commit identical block hashes & heights; fresh 5th node syncs from height 0 to identical `AppHash` | **FAIL** (empty blocks, out-of-block exec) |
| 3 | Deterministic Merkle/IAVL `AppHash` commits every account/nonce/delegation/vesting/contract bucket | Flip 1 uSOV in 1 account -> `AppHash` changes & Merkle inclusion proof verifies in light client | **FAIL** (flat hash excludes accounts) |
| 4 | Replay protection (`chain_id` in sign bytes) & deterministic gas metering | Replay testnet-signed tx on mainnet chain ID -> rejected; infinite-loop contract -> deterministic OOG revert | **FAIL** (`chain_id` omitted; zero gas) |
| 5 | Unified `sovra1` pubkey address across Go, TS, Android, iOS | Golden BIP-39 vector produces identical address & valid signature across all 4 runtimes | **FAIL** (`sha256(did)[:38]` vs `sha256(pubkey)[:20]`) |
| 6 | P2P security: TLS cert binds `NodeID`, genesis SHA-256 enforced on handshake, bounded PEX/BlockRequest, zero plaintext fallback | Spoofed `NodeID` cert rejected; mismatched genesis rejected; oversized `BlockRequest` rejected | **FAIL** (all 4 checks missing) |
| 7 | `RISK-001` eradicated from active source, bundles & runtime | Go `compromised_denylist.go` wired in `InitChain` + `--all --include-code --policy` exits `0` | **FAIL** (4 burned keys in source + bundles; denylist test-only) |
| 8 | Zero-domain bootstrap works with `sovra.network` blocked | Resolve `sovra.network -> 127.0.0.1`/NXDOMAIN; fresh node joins 4-org testnet using signed multi-org bundle / `.onion` / IP seeds | **NOT VERIFIED** (local lib **PASS**; WAN unexecuted) |
| 9 | Go toolchain clean (`0` reachable vulns) & PKCS#11 SoftHSM2 passes | `govulncheck ./...` exit `0` + `scripts/infra/test-softhsm2-pkcs11.sh` exit `0` | **FAIL** (`govulncheck` exit `3`) / **NOT VERIFIED** (SoftHSM2) |
| 10 | Independent `full-node` + `index-node` + `storage-node` join without company API | Third-party operator syncs chain, queries `/tx?hash=`, and verifies CIDv1 PoR challenge on L1 | **FAIL** (missing `/tx?hash=`, no L1 PoR) |

---

## Gate 2 — Decentralized Ecosystem & Company-Exit Readiness

| # | Acceptance Criterion | Objective Verification Test | Current Status |
|---|---|---|---|
| 11 | **Company-Shutdown Drill:** Stop `sovra.network` DNS, company web/API/DB/media/auth/validator | Remaining `>= 3` external validators keep producing blocks; users sign & transfer `uSOV`; clients fetch pinned CIDv1 media from third-party `storage-node`s | **FAIL** (`0` external orgs; central monolith owns everything) |
| 12 | Real **FFmpeg** ABR transcoding + real **SFU** live broadcast + zero dummy SDPs | Upload real MP4 -> `ffprobe` verifies 360/720/1080p HLS segments; 25 concurrent WebRTC viewers watch live SFU stream | **FAIL** (zero `ffmpeg`; dummy `127.0.0.1:9` SDP) |
| 13 | Signal-grade E2EE (X3DH + DH Double Ratchet + PCS) + zero plaintext DMs + encrypted attachments | Steal session state at message N -> attacker cannot decrypt message N+2 after DH turn; plaintext DM rejected `422` | **FAIL** (symmetric-only ratchet; plaintext route open) |
| 14 | Real ML/PhotoDNA/CSAM moderation + ClamAV + persistent search/ContentID | EICAR & test safety fixtures quarantined; restart preserves search index & ContentID registry | **FAIL** (keywords + dummy hashes; RAM maps) |
| 15 | Portable user identity & data exit | Export signed event+media CAR from Node A -> import cleanly onto independent Node B with intact signatures & balances | **FAIL** (JSON-only export; no CAR/import) |
| 16 | On-chain software upgrade & rollback drill | Governance proposal schedules height-gated upgrade; all 4 orgs halt cleanly & resume on v+1 binary with unchanged invariants | **FAIL** (zero `UpgradeHandler`/Cosmovisor) |

---

## Gate 3 — Public Decentralized Mainnet & Regulated Commercial Launch

| # | Acceptance Criterion | Objective Verification Test | Current Status |
|---|---|---|---|
| 17 | `RISK-001` permanently closed | Authorized `git-filter-repo` + GitHub GC + `6` keystore destructions + CI `--all --include-code --no-exceptions` exit `0` + external host attestation sweep | **FAIL** (`RISK-001` OPEN) |
| 18 | Witnessed `>= 4`-org offline FIPS 140-3 HSM genesis ceremony | Public ceremony transcript, FIPS cert numbers, signed genesis SHA-256, `0` software keystores on mainnet | **NOT VERIFIED** (unexecuted) |
| 19 | Independent 3rd-party BFT/crypto/WASM audit + full-stack pentest | Published audit report with `0` open Critical/High defects | **NOT VERIFIED** (unexecuted) |
| 20 | Regulated fiat/KYC/tax compliance (`RISK-008`) & mobile HW attestation | FIU-IND reg, live PSP/KYC creds, 194S 1% TDS test, legal sign-off, iOS Xcode & physical Android HW tests pass | **FAIL** (sandbox/unprovisioned) / **NOT VERIFIED** (HW) |
