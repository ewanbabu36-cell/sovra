# RISK-001 — Security Council Code Trace

**Date:** 2026-12-20  
**Scope:** Complete end-to-end trace across `chain/`, `packages/`, `scripts/`, `services/`, `apps/`, `deploy/`, `infra/`, `.github/`.  
**Files Modified?** **NO** (read-only trace).  
**Secrets Exposed?** **NONE**.

---

## 1. Executive Answer: Does Security Council Authorization Actually Work?

**NO — Security Council authorization does NOT work end-to-end in production.**

There are **three disconnected implementations**, and **NONE** of them load `governance_params.security_council.members` from genesis JSON:

1. **Go L1 (`chain/`)** — Unmarshals only top-level `security_council` metadata (no `members`, no `pub_key`, no `governance_params`). Only uses it in `IsSecurityCouncilActive()` for the read-only telemetry field `security_council_active` in `/status` and `/query/economy`. Zero signature verification, zero threshold enforcement, zero denylist call in `sovrad`.
2. **TS Library (`packages/identity/src/governance/multi-party-approval.ts`)** — Implements real Ed25519 signature verification, DID deduplication, timelock, and nonce consumption, **but has zero production callers** and **hardcodes the 4 burned `9bc310b` keys** in `GENESIS_SECURITY_COUNCIL` (lines 56–87, active whenever `bindGenesisCouncil: true`).
3. **TS Live Admin Multisig (`scripts/routes/admin-console.routes.ts` -> `scripts/admin-security.ts`)** — The **only** HTTP-reachable multisig flow, and it performs **NO cryptographic signature verification** (accepts any non-empty string as `passkeySignature`), checks **no** Security Council DID list or public keys, has **no** HTTP route to execute timelocked proposals, allows callers to bypass the threshold floor inside `createProposal`, and exposes a single-admin bypass at `POST /api/admin/circuit-breaker/toggle`.

> **CRITICAL NEW DISCOVERY (Previously Missed):** `apps/sovra-mobile/android/app/src/main/assets/bundle.js` (`807,569` bytes) and `chain/cmd/sovrad/static/sovra.bundle.js` (`265,323` bytes) **both embed all 4 burned `9bc310b` public-key hex prefixes** (`50dec499bc1281f6`, `a81cd7b53eb1edcf`, `d6cbcf5c5acf4688`, `b5fc366f668f7d6d`) because `@sovra/identity` re-exports `GENESIS_SECURITY_COUNCIL` from `multi-party-approval.ts`.

---

## 2. Exact Control-Flow Diagrams

### 2.1 Flow A — Go L1 `sovrad` (Genesis Load -> Telemetry Only)
```mermaid
flowchart TD
    A["startNode (chain/cmd/sovrad/main.go:728)"] --> B["os.ReadFile(homeDir/genesis.json) (L734,744)"]
    B --> C["json.Unmarshal into node.GenesisState (L750, err ignored)"]
    C --> D["governance_params.security_council.members SILENTLY DROPPED"]
    C --> E["ValidateGenesisJSONNoCompromisedKeys NEVER CALLED"]
    C --> F["SovraApp.InitChain(gen) (chain/node/app.go:103)"]
    F --> G["issuanceKeeper.InitGenesis(total) (chain/x/issuance/keeper/keeper.go:135)"]
    G --> H{"total == 30T GenesisCap?"}
    H -- "No (e.g. sovra-mainnet-node=100T)" --> I["ERROR: InitChain fails"]
    H -- "Yes (e.g. root=30T)" --> J{"gen.SecurityCouncil != nil?"}
    J -- "Yes" --> K["Marshal metadata (no members) to KeySecurityCouncil 0x52 (app.go:180-182)"]
    J -- "No & ep sunset > 0" --> L["Write sunset-only struct to 0x52 (app.go:183-189)"]
    J -- "No" --> M["Write NOTHING to 0x52"]
    K --> N["GET /status (main.go:1400) & /query/economy (L1740)"]
    L --> N
    M --> N
    N --> O["IsSecurityCouncilActive(height, now) (economy.go:570-589)"]
    O --> P["Informational boolean ONLY — gates ZERO actions"]
```

### 2.2 Flow B — Live Admin HTTP Multisig (`admin-console.routes.ts` -> `admin-security.ts`)
```mermaid
flowchart TD
    A["POST /api/admin/multisig/propose (admin-console.routes.ts:628)"] --> B["enforceAdminPerm('kill_switches:write') + resolvePrincipal"]
    B --> C["createProposal (scripts/admin-security.ts:164-209)"]
    C --> D{"role in SUPER_ADMIN, TREASURY_OFFICER?"}
    D -- "No" --> E["403 Forbidden"]
    D -- "Yes" --> F{"passkeySignature.trim().length > 0?"}
    F -- "NO crypto verification!" --> G["Store PENDING proposal (required=options?.requiredSignatures ?? 3, no floor)"]
    G --> H["POST /api/admin/multisig/sign (admin-console.routes.ts:656)"]
    H --> I["signProposal (admin-security.ts:211-270)"]
    I --> J["Check role, non-empty string, expiry, duplicate principal.did"]
    J --> K{"signatures.length >= requiredSignatures?"}
    K -- "CIRCUIT_BREAKER_GLOBAL" --> L["EXECUTED immediately (bypasses timelock)"]
    K -- "Other actions" --> M["READY_TIMELOCKED (48h) — NO HTTP route calls executeProposal()"]
    X["POST /api/admin/circuit-breaker/toggle (L690-715)"] --> Y["SINGLE-ADMIN DIRECT TOGGLE (bypasses multisig entirely)"]
```

### 2.3 Flow C — `MultiPartyApprovalEngine` (`packages/identity/src/governance/multi-party-approval.ts`, ZERO prod callers)
```mermaid
flowchart TD
    A["new MultiPartyApprovalEngine({bindGenesisCouncil: true}) (L120-142)"] --> B["Loads HARDCODED GENESIS_SECURITY_COUNCIL (L56-87: 4 burned keys!)"]
    B --> C["proposeAction (L292-362): default required=3 (floor 2, caller-overridable)"]
    C --> D["submitApproval (L371-474)"]
    D --> E{"signerDid eligible, PENDING, unexpired, not duplicate DID?"}
    E -- "No" --> F["Reject"]
    E -- "Yes" --> G["resolveAuthorizedPublicKey (L194-245)"]
    G --> H["If !signerRegistry && !strictRegistry: trusts caller pubkey (L407-417)"]
    H --> I["Checks optional revocationEngine (NO COMPROMISED_VALIDATOR_DENYLIST)"]
    I --> J{"verifyEd25519(canonical) OR verifyEd25519(legacy payloadHash) (L444-452)"}
    J -- "Yes (note: NO pubkey dedup)" --> K["Record approval; if count >= required -> READY_TIMELOCKED"]
    K --> L["executeAction (L479-529): checks timelock + nonce (_executorDid ignored)"]
```

---

## 3. Control-by-Control Classification Matrix

| Control | Go `chain/` | TS `MultiPartyApprovalEngine` | TS `SovereignAdminSecurityEngine` | Overall Verdict | Exact Evidence |
|---|---|---|---|---|---|
| Members loaded from `genesis.json` | **FAIL** (`GenesisState` has no `GovernanceParams`; `SecurityCouncilGenesis` has no `Members`) | **FAIL** (never reads genesis; hardcodes `GENESIS_SECURITY_COUNCIL`) | **FAIL** (hardcodes `GENESIS_SECURITY_COUNCIL_DIDS`, unused) | **FAIL** | `chain/node/types.go:137-144,190-200`, `multi-party-approval.ts:56-87`, `admin-security.ts:156-162` |
| Public keys parsed/decoded | **FAIL** (no council pubkeys in Go) | **PASS** (32-byte Ed25519 assert at L169-171, opt-in) | **FAIL** (DID strings only) | **PARTIAL** | `multi-party-approval.ts:133-141,169-171`, `admin-security.ts:156-162` |
| Signatures cryptographically verified | **FAIL** (no council verification function; `/consensus/transition` checks active validators, not council) | **PARTIAL** (verifies Ed25519, but accepts legacy raw `payloadHash` sigs & caller key when non-strict) | **FAIL** (only checks `trim().length > 0`) | **FAIL** | `multi-party-approval.ts:407-417,444-452`, `admin-security.ts:175-177,222-224` |
| Threshold enforced | **FAIL** (`RequiredApprovals` stored verbatim, never read) | **PARTIAL** (default `3`, floor `2`, caller-overridable, never from genesis) | **FAIL** (default `3`, no floor in engine, `CIRCUIT_BREAKER_GLOBAL` bypassable by single admin) | **FAIL** | `multi-party-approval.ts:109-110,323-331`, `admin-security.ts:153-154,181`, `admin-console.routes.ts:690-715` |
| Duplicate members/signatures rejected | **FAIL** (no council vote handling) | **PARTIAL** (deduplicates by `signerDid`, **NOT** by `signerPublicKeyHex`) | **PARTIAL** (deduplicates by `principal.did` only; no pubkeys) | **PARTIAL** | `multi-party-approval.ts:398-400`, `admin-security.ts:239-242` |
| Burned `9bc310b` keys rejected | **FAIL** (`chain/privval/compromised_denylist.go` has 0 production callers) | **FAIL** (embeds 4 burned keys directly; never imports denylist) | **FAIL** (no denylist/revocation check) | **FAIL** | `chain/privval/compromised_denylist.go:20-117`, `multi-party-approval.ts:56-87` |
| Membership changes require auth | **NOT VERIFIED / NOT IMPLEMENTED** (0 council tx types among 15 `TxType`s) | **PARTIAL** (`key-rotation-revocation.ts` has dual-signed rotation, unwired to prod) | **FAIL** (no council enforcement; simulated via unverified `POLICY_OVERRIDE` in tests) | **FAIL** | `chain/node/types.go:11-27`, `key-rotation-revocation.ts:46-99`, `tests/security/phase9-security-isolation.test.ts:85-100` |
| Threshold source: config vs hardcoded | Unread struct field (metadata only) | **Hardcoded constant `3`** (overridable by caller arg) | **Hardcoded constant `3`** (overridable with no floor) | **FAIL** (not bound to genesis config) | `chain/node/types.go:139`, `multi-party-approval.ts:109`, `admin-security.ts:153` |
| Sunset height / timestamp enforced | **PARTIAL** (checked in `IsSecurityCouncilActive`, telemetry-only!) | **FAIL** (absent) | **FAIL** (absent) | **PARTIAL** | `chain/node/economy.go:570-589,725` |

---

## 4. Burned Keys Status: Latent References vs. Currently Trusted Identities

- In **Go L1 (`sovrad`)**: The 4 burned keys in `chain/genesis.json:42-78` are **latent unparsed references** today (Go does not read `governance_params.security_council.members`).
- In **TS (`packages/identity/src/governance/multi-party-approval.ts:56-87`)**: The same 4 burned keys are **hardcoded as the authoritative `GENESIS_SECURITY_COUNCIL`**. They have zero production callers today, **but** any service or script calling `new MultiPartyApprovalEngine({ bindGenesisCouncil: true })` immediately trusts **`4-of-5` attacker-controlled keys** (exceeding the `3-of-5` threshold!), and those 4 public keys are currently compiled into **client mobile & static web bundles** (`bundle.js` and `sovra.bundle.js`).
- In **TS (`scripts/chain-supervisor.ts:132-135`)**: Fallback dev/local consensus simulator hardcodes the 4 burned validator addresses if `genesis.json` has no `accounts`.
- **Verdict:** Not actively executing on-chain mainnet multisig today, **yet actively embedded in library source + shipped JS bundles + root `chain/genesis.json`** — a **High/Critical latent compromise** requiring remediation prior to wiring any live governance.
