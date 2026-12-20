# SOVRA — Secret Exposure, Keys & Environment Boundary Report (Phase 2)

> **Scope:** Git `--all` history scan, client/mobile JS bundles, `.env` templates, container build contexts, source maps, and credential/trapdoor constants.
> **Note:** Zero actual raw secret strings, keys, or credentials are reproduced in this report.

---

## 1. Executive Summary of Secret & Key Exposures

| Item | Location / Ref | Classification | Status |
| :--- | :--- | :--- | :--- |
| **Validator & Mainnet Security Council Private Keys in Git History** | `chain/mytestnet/node0..4/validator*.key.json` (commit `9bc310b615`), matching Seats 1–4 in [genesis.json](file:///D:/Sovra/chain/sovra-mainnet-node/genesis.json#L41-L76) | **CONFIRMED P0 (`VULN-P0-08`)** | **UNRESOLVED:** 4 of 5 `3-of-5` mainnet governance seats still use keys exposed in Git history. |
| **Hardcoded Groth16 ZK Range Proof Toxic Waste Seeds** | [zk.ts](file:///D:/Sovra/packages/crypto/src/zk.ts#L261-L271) (`RANGE_ALPHA..DELTA`) | **CONFIRMED P0 (`VULN-P0-04`)** | **UNRESOLVED:** Mathematical trapdoor scalars live directly in source & bundled code. |
| **Static Hardcoded Shared VIP Access Password** | [dev-server.ts](file:///D:/Sovra/scripts/dev-server.ts#L5637) | **CONFIRMED P1 (`VULN-P1-09`)** | **UNRESOLVED:** Fixed ticket string grants shared VIP bypass. |
| **Live Production Source Map (`/assets/sovra.css.map`)** | Served at `/assets/sovra.css.map` (`859,926` B) in `NODE_ENV=production` | **CONFIRMED P2 (`VULN-P2-03`)** | **UNRESOLVED:** Returns `200 OK` in production. |
| **Missing Root `.dockerignore` Near `docker/.env` & `.sovra-storage-dev/`** | `D:\Sovra\` vs [docker/.env](file:///D:/Sovra/docker/.env), [Dockerfile.production](file:///D:/Sovra/docker/Dockerfile.production) | **CONFIRMED P1 (`VULN-P1-15`)** | **UNRESOLVED:** `docker/.env` currently holds placeholders, but missing `.dockerignore` risks baking populated `.env` or local SQLite DB/keys into container images. |
| **Client & Mobile Bundle Secret Literal Scan** | `apps/sovra-app/dist/bundle.js` (`221,311 B`), `apps/sovra-mobile/dist/bundle.js` (`767,889 B`), `apps/sovra-mobile/android/app/src/main/assets/bundle.js` (`767,889 B`) | **CLEAN / VERIFIED** | **0 hits** for server secret literals across compiled client/mobile bundles. |
| **Android `bundle.js.map` Working-Tree vs History** | `apps/sovra-mobile/android/app/src/main/assets/bundle.js.map` | **Partial (`EXP-MAP-01`)** | Deleted in working tree, still present in Git history blobs. |
| **Test Fixture `tests/fixtures/semaphore_16_vkey.json`** | `git log --all` filename match | **Informational (Non-Secret)** | Public BN254 Groth16 verification key only. |

---

## 2. Production Environment Validation Controls

- [env-validator.ts](file:///D:/Sovra/scripts/env-validator.ts#L29-L140) and [ble-mesh-engine.ts](file:///D:/Sovra/scripts/ble-mesh-engine.ts#L117-L120) **enforce fail-closed startup** in `NODE_ENV=production` when `ADMIN_SECRET_KEY` (<32 chars or known default), `SOVRA_THROTTLE_SECRET` (non-256-bit / default), `SOVRA_TURN_SECRET` (if TURN enabled), or `SOVRA_BLE_HMAC_SECRET` are missing or weak. Live boot probe confirmed immediate exit (`[FATAL] SOVRA_BLE_HMAC_SECRET must be configured with a strong secret in production`) when omitted.
- **Gap:** Compose manifests ([docker-compose.production.yml](file:///D:/Sovra/docker/docker-compose.production.yml), [docker-compose.decoupled.yml](file:///D:/Sovra/docker/docker-compose.decoupled.yml)) fail to pass `SOVRA_THROTTLE_SECRET` and `SOVRA_BLE_HMAC_SECRET` into the `sovra-node` environment, causing clean `NODE_ENV=production` container startups to fail closed.

---

## 3. Android Deep Link & Key Fingerprint Hygiene

- [assetlinks.json](file:///D:/Sovra/public/.well-known/assetlinks.json#L10,L22) ships Android debug keystore SHA-256 `FA:C6:17:...`.
- [apple-app-site-association](file:///D:/Sovra/public/.well-known/apple-app-site-association#L6,L22) ships literal placeholders `TEAMID.network.sovra.mobile` and `TEAMID1234.app.sovra.network`.
