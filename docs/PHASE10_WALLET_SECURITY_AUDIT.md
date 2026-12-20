# PHASE 10.4 — Wallet & Cryptographic Key Security Audit

**Timestamp:** 2026-12-15  
**Scope:** Go validator/account keystores (`chain/x/auth/keystore.go`, `chain/cmd/rotate-keys`), Mobile Encrypted Vault (`apps/sovra-mobile/src/services/secure-keystore.ts`, Android `SovraHardwareKeystore.kt`, iOS `SovraKeychainEnclave.swift`), and PQC/ZK modules (`packages/crypto/src/`)

---

## 1. Key Derivation, Randomness & Custody Verification

1. **Go Account & Validator Keystores (`chain/x/auth/keystore.go`):**
   - Private keys encrypted using Scrypt (`N=32768, r=8, p=1, keyLen=32`), CSPRNG `crypto/rand` 32-byte salt and 12-byte GCM nonce, AES-256-GCM authenticated with validator Bech32 address as AAD, SHA-256 MAC verified in constant time (`subtle.ConstantTimeCompare`), written under `0700` directory / `0600` file permissions.
   - `MemoryEnclaveHSM.Close()` (`hsm.go:464-472`) explicitly zeroes private-key byte slices in RAM.
2. **Mobile Wallet Custody (`apps/sovra-mobile/src/services/secure-keystore.ts` + Native Enclaves):**
   - Uses BIP-39 mnemonic generation/validation, CSPRNG `secureRandomBytes` 16-byte salt & 12-byte nonce, and authenticated ChaCha20-Poly1305 encryption (`did` as AAD) verified by `durable-offline-mesh.test.ts` (tampered ciphertexts fail with `ERR_AEAD_AUTH_FAILED`).
   - Hardware wrapping delegates to Android Keystore / StrongBox (`SovraHardwareKeystore.kt`, biometric-gated keys invalidated upon new biometric enrollment) and iOS Secure Enclave (`SovraKeychainEnclave.swift`, `.biometryCurrentSet`, `.whenUnlockedThisDeviceOnly`).
   - Backend registration & login persist Scrypt PIN verifiers only, never plaintext BIP-39 phrases (`adversarial-phase2-remediation.test.ts`).
3. **Domain Separation & Post-Quantum / ZK Primitives (`packages/crypto/`):**
   - Validator votes & proposals bind `chain_id`, step, height, round, and blockhash via `SOVRA_CONSENSUS_VOTE:` / `SOVRA_CONSENSUS_PROPOSAL:` prefixes.
   - L1 transaction `GetSignBytes()` signs canonical typed payload before Ed25519 verification (`chain/node/app.go:918-920`).
   - ML-KEM-768 (FIPS 203), ML-DSA-65 (FIPS 204), and Semaphore Groth16 BN254 VKey provenance (`PINNED_SEMAPHORE_VKEY_HASH`) verified across `@sovra/crypto` and gate suites.
