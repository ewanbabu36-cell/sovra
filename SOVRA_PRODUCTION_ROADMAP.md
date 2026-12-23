# 15. Sovra — Phased Production & Decentralization Roadmap

**Goal:** Sequence engineering effort realistically so Sovra reaches **Public Beta** -> **Independent Public Testnet** -> **Decentralized Mainnet** without mixing centralized launch goals with L1 protocol rewrites.

---

## Phase 1 — Security Stop-Ships & Truthful Baseline (Weeks 1–3)
1. **Upgrade Go to `1.27.5`** (`RISK-005`) and re-run `govulncheck ./...` to `exit 0`.
2. **Fix `RISK-001` in source & bundles:** Remove 4 burned `9bc310b` keys from `multi-party-approval.ts`, `chain-supervisor.ts`, `database-engine.ts`; rebuild web & mobile bundles; clean `215` leaked root temp dirs.
3. **Close live auth/API bypasses:** Fix `admin-security.ts` (real crypto sig verification + remove single-admin circuit-breaker toggle bypass), `media.routes.ts` (`404` unknown media + auth-bound gating), `economy.routes.ts` (remove fake `txHash`, require auth/proofs on vesting & seeder claim), `depin.routes.ts`, and `enterprise-protocol.routes.ts:1880` (stop leaking Lightning preimage).
4. **Retire `localStorage` tokens & plaintext PIN (`RISK-004`):** Migrate `scripts.view.ts` (`370` refs) + remove `'1234'` default PIN and web `localStorage` fallback in `secure-keystore.ts`.
5. **Kill fake claims:** Delete synthetic `txHash`, mock IBC heights, fake Lightning credit, fake `master.m3u8` fallback, and fabricated Explorer blocks; mark unready features `501 NOT_IMPLEMENTED` or feature-flagged off.

## Phase 2 — Real Centralized Public Beta (Zero Real Money, Weeks 4–10)
1. **Single Persistence Layer:** Retire `dynamic-social-state.json` (`29` `save(true)` calls) & `140` `*Sync(` calls; mandate **PostgreSQL 16 + Redis 7** in staging/prod; persist `_socialRecoverySessions`, `deviceLinkTickets`, `activeResumableUploads`, `activeChallenges`, and rate limits in PG/Redis.
2. **Real Media Engine:** Deploy **FFmpeg worker fleet** (real H.264/AAC HLS + thumbnails + sprite sheets) + **S3/R2 object storage + CDN**; deploy **LiveKit/mediasoup SFU** for Live & group calls + self-hosted **Coturn** cluster.
3. **Real Safety, Search & Observability:** Wire persistent **Typesense/OpenSearch/pgvector** search, real **ML moderation + PhotoDNA/CSAM hash API + ClamAV**, formal DMCA workflow, and full OTel/Sentry/Prometheus alerts.
4. **E2EE Upgrade:** Add **per-turn X25519 DH ratchet step** (full Signal Double Ratchet / OpenMLS), disable legacy plaintext DMs, encrypt all attachments client-side, publish Key Transparency design.
5. **Cloud Staging & Hardware Gates (`RISK-002`/`RISK-003`):** Pin `@sha256:` image digests, fix Compose HTTPS RPC + K8s `NetworkPolicy` egress + Terraform SSH CIDR, run live staging load/soak (`>= 4 vCPU`, `>= 4h`), execute `l1-pkcs11-softhsm2` CI + iOS Xcode + physical Android tests.

## Phase 3 — Independent Public Testnet (Weeks 11–20)
1. **Real L1 Core (Recommended: Rebase onto Audited CometBFT + Cosmos SDK OR Complete Fix):** Replace bespoke empty-block loop with true 2-phase BFT + mempool + in-block execution + Merkle/IAVL `AppHash` + gas metering + `chain_id` replay protection + deterministic slashing + `ExportGenesis`.
2. **Unify Coin Ledger & Addresses:** Standardize `sovra1` address derivation (`sha256(pubkey)[:20]`), rewrite `l1-relayer.ts` to exact L1 RPC contract, eliminate off-chain minting/float math, enforce `GenesisCap = 30T`.
3. **Real Smart Contracts & Governance:** Replace stubbed Wazero with audited `wasmvm` (strict gas + prefix isolation) OR ship native audited modules; implement real on-chain Security Council multisig, SIP-001/002, and on-chain `max_gas` enforcement.
4. **P2P & Storage Independence:** Bind TLS `NodeID`, enforce genesis hash on handshake, cap PEX/BlockRequest, wire Go `privval/compromised_denylist.go`, add multi-org seed nodes (IP/Tor fallback, not solely `sovra.network`), integrate real multi-backend **CIDv1** pinning (Helia/IPFS/Filecoin/Arweave) + cryptographic PoR challenges.
5. **Authorized `RISK-001` Cleanup:** Run approved `git-filter-repo` mirror scrub, force-push, GitHub Support GC purge, destroy 6 compromised keystores post-sweep, upgrade CI to `--all --include-code --no-exceptions` (`exit 0`).

## Phase 4 — Decentralized Mainnet & Regulated Commercial Launch (Weeks 21–36+)
1. **Offline 4+ Org FIPS 140-3 HSM Genesis Ceremony:** Independent legal validator orgs, witnessed ceremony, pinned genesis SHA-256, real `TMKMS_ADDRESS`, zero software keystores on mainnet.
2. **Independent Third-Party Audits (`RISK-008`):** External blockchain/BFT/WASM/E2EE cryptography audit + full-stack web/API/mobile pentest + remediation re-test.
3. **Regulatory & Banking Stack (`RISK-008`):** FIU-IND registration, live Sumsub/Onfido/Stripe Identity KYC, licensed PSP/bank rails, automated Section 194S 1% TDS remittance, external legal Counsel sign-off (DPDP Act 2023, GDPR, IT Rules 2021, Play/App Store disclosures).
4. **Decentralization Exit Readiness:** Signed portable event-log/DID export+import (domain-independent SLIP-0010 seed recovery alongside WebAuthn), third-party community clients/explorers/indexers, public bug bounty, staged mainnet launch with circuit-breaker sunset plan.
