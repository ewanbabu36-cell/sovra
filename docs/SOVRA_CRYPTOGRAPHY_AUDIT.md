# SOVRA — Cryptography, Identity, ZK & Post-Quantum Audit Report (Phase 2)

> **Scope:** Classical primitives ([primitives.ts](file:///D:/Sovra/packages/crypto/src/primitives.ts)), ZK Groth16 ([zk.ts](file:///D:/Sovra/packages/crypto/src/zk.ts)), Post-Quantum KEM/DSA ([pqc.ts](file:///D:/Sovra/packages/crypto/src/pqc.ts)), E2EE Double Ratchet ([chat-engine.ts](file:///D:/Sovra/packages/messaging/src/chat-engine.ts)), 2-of-3 MPC ([mpc.ts](file:///D:/Sovra/packages/crypto/src/mpc.ts)), L1 Wallet ([wallet.ts](file:///D:/Sovra/packages/crypto/src/wallet.ts)), Identity Rotation/Revocation/Delegation/Recovery, and WebAuthn ([webauthn-engine.ts](file:///D:/Sovra/scripts/webauthn-engine.ts), [passkey.ts](file:///D:/Sovra/packages/identity/src/passkey.ts)).

---

## 1. Critical Cryptographic Failures (`P0`)

| Primitive / Subsystem | Exact File & Line | Cryptographic Defect | Impact |
| :--- | :--- | :--- | :--- |
| **ZK Groth16 Range Proofs** | [zk.ts](file:///D:/Sovra/packages/crypto/src/zk.ts#L261-L405) | **Hardcoded Toxic Waste Trapdoors (`RANGE_ALPHA..DELTA`, `RANGE_DELTA_INV`)**: Anyone knowing those published hex constants computes valid `(pi_a, pi_b, pi_c)` proofs passing `verifyGroth16Proof` for **any false statement** (`age >= 21`, `balance >= 1M`, `kyc_tier >= 3`) without knowing a witness! | **Total loss of soundness** for `DEFAULT_RANGE_PROOF_VKEY` / selective-disclosure proofs (`VULN-P0-04`). |
| **Post-Quantum ML-DSA-65 Signatures** | [pqc.ts](file:///D:/Sovra/packages/crypto/src/pqc.ts#L651-L812) | **Fake FIPS 204 Wrapper Over Classical Ed25519**: Discards lattice polynomials `t`, returns `64`-byte PK & `160`-byte sig (`L685, 738`), signs/verifies solely with `ed25519` (`L724, 785`) + `'sovra-ml-dsa-65-prototype-v1'` tag (`L801`). | **Zero post-quantum security** despite claiming NIST FIPS 204 hybrid compliance (`VULN-P0-05`). |
| **E2EE Double Ratchet Root Key** | [chat-engine.ts](file:///D:/Sovra/packages/messaging/src/chat-engine.ts#L135) | Falls back to `sha256("${sorted[0]}:${sorted[1]}:genesis")` whenever `sharedRootSecret` is omitted. | **Total loss of confidentiality** via public DID derivation (`VULN-P0-07`). |
| **WebAuthn / FIDO2 Assertion Verifier** | [webauthn-engine.ts](file:///D:/Sovra/scripts/webauthn-engine.ts#L289-L485) | Omits `clientData.origin` verification, omits `rpIdHash === sha256(rpId)`, omits `UV` flag check (`0x04`), accepts cloned authenticators (`newSignCount <= cred.counter` at `L478`), and skips `challenge.did === user.did` binding (`L439`). | Cross-origin credential phishing, cloned key replay, cross-account challenge misuse (`VULN-P0-06`). |
| **Mainnet Validator / Council Keys** | [genesis.json](file:///D:/Sovra/chain/sovra-mainnet-node/genesis.json#L41-L76), commit `9bc310b615` | `4-of-5` `3-of-5` Security Council Ed25519 keys still active from historical Git leak. | Complete L1 governance compromise (`VULN-P0-08`). |

---

## 2. High / Medium Cryptographic Observations

- **Custom ML-KEM-768 Implementation (`P3` — `VULN-P3-01`):** [pqc.ts](file:///D:/Sovra/packages/crypto/src/pqc.ts#L400-L537) omits FIPS 203 Fujisaki-Okamoto decapsulation re-encryption (leaving it CPA-only rather than IND-CCA2) and runs non-constant-time polynomial arithmetic in JS. Must migrate to `@noble/post-quantum`.
- **Groth16 Semaphore Humanity VKey (`Verified Sound Pairing Check`):** `verifyGroth16Proof` ([zk.ts](file:///D:/Sovra/packages/crypto/src/zk.ts#L146-L161)) performs real BN254 bilinear pairings `e(-A,B)*e(alpha,beta)*e(L,gamma)*e(C,delta) == 1` against `DEFAULT_SEMAPHORE_HUMANITY_VKEY` (PSE ceremony parameters). **However**, nullifier replay tracking in [zk.routes.ts](file:///D:/Sovra/scripts/routes/zk.routes.ts#L75) & [enterprise-protocol.routes.ts](file:///D:/Sovra/scripts/routes/enterprise-protocol.routes.ts#L1680) can be wiped in production via `x-sovra-benchmark: true` + `x-test-clean-nullifier` (`VULN-P1-06`).
- **2-of-3 MPC GF($2^8$) Splitting (`Verified`):** [mpc.ts](file:///D:/Sovra/packages/crypto/src/mpc.ts#L59-L173) implements real GF($2^8$) Shamir `(2, 3)` linear secret sharing over polynomial `0x11b` with SHA-256 commitments (`L93`).
- **Identity Key Lifecycle (`Verified`):** [rotation.ts](file:///D:/Sovra/packages/identity/src/rotation.ts), [revocation.ts](file:///D:/Sovra/packages/identity/src/revocation.ts), [delegation.ts](file:///D:/Sovra/packages/identity/src/delegation.ts), and [recovery.ts](file:///D:/Sovra/packages/identity/src/recovery.ts) enforce cryptographic signature/key transitions cleanly in library code.
- **L1 Transaction Signing (`Verified`):** [wallet.ts](file:///D:/Sovra/packages/crypto/src/wallet.ts#L88-L96) derives `sovra1` addresses via SHA-256[:20] matching Go L1 consensus (`chain/x/auth/keeper.go`).
- **Passkey Vault KDF Note:** [passkey.ts](file:///D:/Sovra/packages/identity/src/passkey.ts#L144-L149) derives the vault wrapping key from `passkeyDerivedSecret` (already 32-byte PRF entropy) via `sha256(secret + salt)` + ChaCha20-Poly1305; upgrade to HKDF-SHA256 with domain info tag is recommended defense-in-depth.
