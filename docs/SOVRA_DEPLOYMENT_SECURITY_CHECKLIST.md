# SOVRA — Production Deployment Security Checklist

> **Pre-Flight Rule:** Do not expose a SOVRA node or `services/api` cluster to public traffic until every mandatory item below is verified against the target environment.

---

## 1. Mandatory Production Secrets & Environment Variables

Validated at startup by [env-validator.ts](file:///D:/Sovra/scripts/env-validator.ts) and [ble-mesh-engine.ts](file:///D:/Sovra/scripts/ble-mesh-engine.ts):

- [ ] `NODE_ENV=production` and `SOVRA_STRICT_AUTH=true`.
- [ ] `ADMIN_SECRET_KEY`: CSPRNG secret (`>= 32` characters; must never match prototype/default strings).
- [ ] `SOVRA_THROTTLE_SECRET`: 64-character hex or 44-character Base64 256-bit CSPRNG secret.
- [ ] `SOVRA_BLE_HMAC_SECRET`: CSPRNG HMAC secret (`>= 32` chars; server intentionally exits if missing in production).
- [ ] `METRICS_BEARER_TOKEN` (or `SOVRA_METRICS_TOKEN`): Dedicated Prometheus scraper bearer secret distinct from `ADMIN_SECRET_KEY`.
- [ ] `SOVRA_INTERNAL_SERVICE_SECRET`: Shared HMAC/Bearer secret for `services/api` `/internal/*` routes.
- [ ] `SOVRA_TURN_SECRET`: CSPRNG secret when `turn:` relays are configured in `SOVRA_TURN_SERVERS`.
- [ ] `SOVRA_PRIVVAL_AUTH_TOKEN`: Shared constant-time HMAC auth token configured identically on both `chain/privval` remote signer (`signer_server.go`) and validator client (`remote.go`), ideally inside an mTLS/WireGuard tunnel.
- [ ] `SOVRA_ALLOWED_ORIGINS`: Exact comma-separated origin allowlist (e.g., `https://sovra.network,https://app.sovra.network`); wildcard `*` is forbidden.
- [ ] `SOVRA_APPLE_TEAM_ID` (10-char Apple Team ID) & `SOVRA_ANDROID_CERT_SHA256` (comma-separated release signing keystore SHA-256 fingerprints, excluding debug certs).
- [ ] Do **NOT** set `SOVRA_ALLOW_SANDBOX_DEPOSIT=true` or `SOVRA_ALLOW_LEGACY_PIN_UPGRADE=true` in production.

---

## 2. Database, Storage & Host OS Permissions

- [ ] `DATABASE_URL` includes explicit TLS verification (`sslmode=verify-full` with CA cert or `sslmode=require`; verified in [server.ts](file:///D:/Sovra/services/api/src/server.ts) & [sovra-store.ts](file:///D:/Sovra/scripts/storage/sovra-store.ts)). Run live `psql` query checking `pg_stat_ssl` reports `ssl = t`.
- [ ] `REDIS_URL` uses `rediss://` TLS for non-loopback hosts with authentication password (fail-closed verified in [shared-security-store.ts](file:///D:/Sovra/services/api/src/storage/shared-security-store.ts)).
- [ ] Confirm SQLite directory (`SOVRA_STORAGE_DIR`) is restricted solely to the dedicated service user and system/administrators (`0700` dir / `0600` DB on Linux; stripped inheritance / no `BUILTIN\Users` on Windows).
- [ ] Ensure `BUNDLE_SOURCE_MAP=false` during client build and verify `GET /assets/*.map` returns `404` through both Nginx and Node.

---

## 3. Perimeter, Containers, Proxy & L1 Node Verification

- [ ] Run `docker compose -f docker/docker-compose.production.yml config` and build with root [.dockerignore](file:///D:/Sovra/.dockerignore) verifying no `.env`, `.git`, `.sovra-storage*`, `*.sqlite*`, or `*.map` enters image layers.
- [ ] Verify host bindings expose only Nginx `80`/`443` and intentional P2P ports (`127.0.0.1:3001` stays loopback-only; CometBFT `26657` RPC stays internal).
- [ ] Verify Nginx [nginx.conf](file:///D:/Sovra/docker/nginx.conf) serves `server_tokens off`, returns `403`/`404` externally on `/metrics`, `/api/metrics`, and `*.map`, and uses valid TLS certificates.
- [ ] Before mainnet value flow, run offline HSM key ceremony to regenerate production [genesis.json](file:///D:/Sovra/chain/sovra-mainnet-node/genesis.json) validator & 3-of-5 Security Council keys, and schedule Git history cleanup for `9bc310b615`.

---

## 4. Mobile Release Verification (`Android` / `iOS`)

- [ ] Build signed release APK/AAB via Gradle with release keystore (`compileDebugKotlin` verified; run release signing + ProGuard/R8 & physical `adb` verification prior to Play Store upload).
- [ ] Confirm Android Manifest exports no unintended components, `usesCleartextTraffic="false"`, and WebView file/content access remain `false`.
- [ ] Test deep links (`/.well-known/apple-app-site-association` & `/.well-known/assetlinks.json`), push registration, SPKI certificate pinning + redirect blocking on physical hardware.
