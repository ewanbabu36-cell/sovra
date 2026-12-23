# Sovra Coin (`SOV`) — Public Mainnet & Real-Money Launch Runbook

**Current Verdict:** **`NO-GO`** — Do **NOT** execute Steps 2–7 without written founder/legal/security sign-off on every preceding gate.

## Ordered Execution Sequence

1. **Ratify Final Tokenomics (`BLK-003`)**
   - Founder & Lead Protocol Engineer sign [`docs/SOVRA_FINAL_TOKENOMICS_LOCK.md`](file:///D:/Sovra/docs/SOVRA_FINAL_TOKENOMICS_LOCK.md) (`Option A`: 128-yr 4-year halving — `96.875%` emitted in 20 years, `<= 100M SOV` hard cap).
2. **Execute `RISK-001` Git History Cleanup (`BLK-001`)**
   - Follow [`docs/RISK001_EXECUTION_SIGNOFF.md`](file:///D:/Sovra/docs/RISK001_EXECUTION_SIGNOFF.md): AES-256 encrypted offline backup → dry-run → mirror `git-filter-repo` removing 5 burned key paths → coordinate force-push & GitHub Support GC → fresh-clone `gitleaks` + denylist verify.
3. **Run Linux CI, CGo, Race, Fuzz, `wasmd` & `ibc-go` Gate (`BLK-005`)**
   - Push branch to GitHub with >= 16 GiB RAM Linux runner to trigger [`.github/workflows/sovra-cosmos-ci.yml`](file:///D:/Sovra/.github/workflows/sovra-cosmos-ci.yml):
     ```bash
     git push origin phase8/security-certification
     gh workflow run sovra-cosmos-ci.yml
     ```
   - Require `go mod verify`, `go test -race -count=1 ./...`, `>= 60s` fuzzing (3 targets), and `wasmd v0.61.17` + `ibc-go/v10 v10.7.0` CGo build all GREEN.
4. **Provision Physical FIPS 140-3 HSMs & `sovra-mainnet-2` Genesis Ceremony (`BLK-002`, `BLK-006`)**
   - Provision non-extractable Ed25519 consensus signing keys inside FIPS 140-3 Level 3 HSMs (Thales Luna / Securosys Primus / YubiHSM 2) wired to TMKMS (`deploy/testnet-multiorg/tmkms/tmkms.toml.example`).
   - Run live double-sign high-water mark restart test on real HSM hardware.
   - Generate authoritative `sovra-mainnet-2` genesis (`sum(accounts) === 30,000,000,000,000 uSOV`, `max_gas > 0`, `>= 4` independent validators, zero compromised keys). Verify SHA-256 checksum across all operators.
5. **Run 4+ Independent Org Public WAN Testnet Soak (`BLK-007`)**
   - Deploy `deploy/testnet-multiorg/` across >= 4 separate cloud/bare-metal organizations (`Org A..D`) behind TLS/mTLS.
   - Run `scripts/wan-fault-and-statesync.sh` (`tc netem` latency/packet loss, encrypted `age` backup + off-site restore RTO/RPO drill, state-sync catch-up, Cosmovisor `v1-to-v2` upgrade drill).
   - Maintain 60-day stable soak test with zero unrecovered halts or AppHash divergence.
6. **Independent Third-Party Security Audit & Bug Bounty (`BLK-009`)**
   - Engage accredited firm with [`docs/THIRD_PARTY_AUDIT_SCOPE.md`](file:///D:/Sovra/docs/THIRD_PARTY_AUDIT_SCOPE.md) covering Cosmos L1, `wasmd`/`ibc-go`, off-chain `BigInt` ledger, Android keystore/BLE, and deployment infra.
   - Fix & re-test every `Critical` and `High` finding; publish audit report + launch bug bounty.
7. **Legal, FIU-IND, Banking/PSP & Live KYC Cutover (`BLK-008`)**
   - Complete items in [`docs/RISK008_COMPLIANCE_EXECUTION_CHECKLIST.md`](file:///D:/Sovra/docs/RISK008_COMPLIANCE_EXECUTION_CHECKLIST.md): FIU-IND VDA registration, written legal opinion, live RazorpayX/Stripe Connect KYB, Sumsub/Onfido/Stripe Identity contract, CA review of Section 194S 1% TDS CSV exports.
   - Only THEN set `FIAT_PAYOUT_PROVIDER_ENABLED=true`, `SOVRA_STRICT_KYC_GATES=true`, and `GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN`.
8. **Canary Launch & Continuous Monitoring**
   - Enable low withdrawal/order caps for 14-day canary window with Prometheus alerts (`SovraBlockProductionStalled`, `SovraSupplyCapBreached`, `SovraRpcChainIdMismatch`, `SovraRelayerBacklogHigh`) paging on-call SREs before lifting limits.
