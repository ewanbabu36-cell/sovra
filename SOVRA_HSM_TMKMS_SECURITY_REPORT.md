# Sovra Phase 11.6 — HSM & TMKMS Validator Signing Security Report

**Date:** 2026-12-20  
**Overall Phase 11.6 Status:** **BLOCKED** *(external HSM hardware / SoftHSM2 / TMKMS binary absent on this Windows host; local `FilePV` protections verified)*

---

## 1. Local Controls Verified (`PASS` — Software Prototype Only)

| Control | Status | Evidence |
|---|:---:|---|
| Double-sign prevention (`FilePV` high-water mark persisted across restart) | **PASS** | `Test13_DoubleSignProtection` (`0.03s`) rejects conflicting `(H=5, R=0, Prevote)` before AND after reload from disk; identical replay succeeds |
| Private keys excluded from backups | **PASS** | `app.CreateSafeBackup` & `VerifySafeBackup` explicitly exclude and fail closed on `priv_validator_key.json` & `node_key.json` (`TestP11_BackupRestoreDRDrill`) |
| Secret redaction in logs | **PASS** | `app.ScrubSecrets` redacts `priv_key`, `mnemonic`, `stk_`, `rtk_`, `password`, `api_key` (`TestP11_SecretScrubbingAndHardenedConfig`) |
| Compromised historical keys blocked everywhere | **PASS** | `sovragov.CompromisedHistoricalDenylist` blocks all 5 burned `9bc310b` keys in genesis & council |

---

## 2. Blocked Production Hardware Controls (`BLOCKED` / `NOT VERIFIED`)

| Control | Status | Exact Blocker |
|---|:---:|---|
| TMKMS externalized signer (`tmkms` binary) | **BLOCKED** | `tmkms = MISSING` on host; no remote KMS host provisioned |
| SoftHSM2 / PKCS#11 CGo Ed25519 signing | **BLOCKED** | `softhsm2-util = MISSING`, `gcc = MISSING`, `CGO_ENABLED=0` |
| Physical FIPS 140-3 Level 3 HSM (YubiHSM2 FIPS `#5302`, AWS CloudHSM `#4703`, Luna K7 `#4684`, Utimaco `#5223`) | **BLOCKED** | Requires procured HSM hardware & offline ceremony |
| mTLS remote signer authentication + firewall isolation | **NOT VERIFIED** | Requires Linux staging multi-host topology |
| HSM signing-state backup/recovery & operator quorum drill | **NOT VERIFIED** | Depends on physical HSM provisioning |

*Warning:* Local `privval.FilePV` plaintext JSON keys MUST **never** be used for public testnet or mainnet validators.
