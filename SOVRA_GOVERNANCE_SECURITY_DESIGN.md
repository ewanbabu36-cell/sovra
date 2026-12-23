# Sovra Phase 10 — Governance & Security Council Security Design

**Date:** 2026-12-20  
**Implementation:** `experimental/sovra-cosmos/x/sovragov/` (`denylist.go`, `council.go`, `council_test.go`)  
**Status:** Cryptographic prototype (`RISK-001` remains **OPEN**; zero production council identities configured)

---

## 1. Threat Model & Legacy Defects Eliminated

Legacy governance (`chain/genesis.json`) exhibited four critical security defects flagged in `RISK-001`:
1. Four Security Council entries referenced permanently burned `9bc310b` public identities.
2. Unsigned / placeholder approvals risked being treated as valid.
3. No cryptographic binding of signatures to `chain_id`, proposal ID, or replay nonce.
4. No automatic sunset expiration constraining privileged emergency powers.

`experimental/sovra-cosmos/x/sovragov/` implements fail-closed replacements for every control.

---

## 2. Cryptographic Authorization Specification

### 2.1 Canonical Sign Bytes (Domain- and Chain-Bound)
```text
SHA-256(
  "SOVRA_COSMOS_GOV_PROPOSAL_V1\x00" ||
  chain_id || "\x00" ||
  proposal_id || "\x00" ||
  nonce || "\x00" ||
  action_type || "\x00" ||
  payload_json || "\x00" ||
  created_at || "\x00" ||
  expires_at
)
```
Signatures are RFC 8032 **Ed25519** (64-byte raw hex over the 32-byte digest). Replaying a signed approval onto another `chain_id`, another action, or an altered payload fails cryptographic verification unconditionally.

### 2.2 Strict Engine Invariants (`x/sovragov/council.go`)
- **Zero hardcoded identities:** `NewEngine` rejects configs with `< 3` members, invalid thresholds (`< 2` or `> len(members)`), empty DIDs, duplicate DIDs, duplicate public keys, negative timelocks, or any public key matching `CompromisedHistoricalDenylist`.
- **Compromised Key Denylist (`x/sovragov/denylist.go`):** Public-only SHA-256 16-hex fingerprints (`fp16`) and legacy `sovra1...` addresses for all 5 burned `9bc310b` keys. Zero private key material stored anywhere.
- **Public-Key Deduplication:** Submitting two valid signatures from the same public key on one proposal fails with `DUPLICATE_SIGNATURE`.
- **Key Revocation (`ActionKeyRevoke`):** Once executed by quorum + timelock, the target seat's `Revoked` flag flips to `true`; any subsequent approval fails with `REVOKED_SIGNER`.
- **Timelock & Emergency Exception:**
  - Standard actions (`ActionUpgradeAuthorize`, `ActionKeyRevoke`, `ActionParamChange`, `ActionTreasurySpend`, `ActionEmergencyResume`) cannot execute until `blockTime >= readyAt` (`quorumTime + TimelockDelaySeconds`).
  - `ActionEmergencyPause` executes immediately once valid cryptographic quorum (`3-of-5` by default) is proven, limiting blast radius during active exploits.
- **Automatic Sunset:** Once `height >= SunsetHeight` **or** `blockTime >= SunsetTimestamp`, `IsActive()` returns `false` and `CreateProposal`, `SubmitApproval`, `ExecuteProposal`, and `VerifyRawMultisig` all fail closed with `SECURITY_COUNCIL_SUNSETTED`.
- **Replay Protection:** Proposal IDs are unique and executed `Nonce` values are permanently recorded in `consumedNonces`.

---

## 3. Supported Actions & Current Prototype Integration Boundary

| Action Type | Payload | Effect in Prototype | Stage 2 Target |
|---|---|---|---|
| `EMERGENCY_PAUSE` | `{}` | Immediate pause after quorum; `QueueEmergencyPauseFromGov()` persists `paused=true` to IAVL store; `emergencyPauseDecorator` rejects user txs | On-chain protobuf `MsgSubmitCouncilAction` + full consensus-state persistence |
| `EMERGENCY_RESUME` | `{}` | Timelocked resume; restores user tx submission | On-chain protobuf msg |
| `UPGRADE_AUTHORIZE` | `{"name":"...","height":N}` | Timelocked; records authorized height; `QueueAuthorizedUpgrade()` gates `x/upgrade.ScheduleUpgrade` | Direct `x/gov` + `x/upgrade` proposal integration |
| `KEY_REVOKE` | `{"pub_key":"<hex>"}` | Timelocked; marks seat revoked permanently | Persist revoked seat set in IAVL store |
| `PARAM_CHANGE` | valid JSON | Timelocked validation only (prototype interface) | Route to `x/sovraissuance` / `x/bank` param updates (bounded `5000..7000` burn bps) |
| `TREASURY_SPEND` | valid JSON | Timelocked validation only (prototype interface) | Route via `x/bank.SendCoinsFromModuleToAccount("sovra_treasury", ...)` |

---

## 4. Open Security Gaps Before Production Use

1. **In-Memory Proposal State in Prototype:** While `paused` and `upgrade_marker` are persisted in IAVL (`GovStoreKey`), the full `Engine` proposal map, `consumedNonces`, and `Revoked` flags currently reside in memory in `SovraApp.Gov` — Stage 2 MUST serialize all council state inside the IAVL `KVStore` and expose signed ABCI `Msg` handlers so every validator verifies every proposal/approval identically inside `FinalizeBlock`.
2. **No Hardware Custody Verification for Council Signers:** Production council seats MUST be held by independent individuals/organizations on hardware wallets / FIPS HSMs (never developer laptops or shared cloud KMS).
3. **Production Seat Selection Unassigned:** Zero mainnet council identities are provisioned until `RISK-001` closes and an offline genesis ceremony is completed.
