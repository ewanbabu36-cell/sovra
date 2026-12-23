# `RISK-008` — Real-Money Trading & Fiat Compliance Execution Checklist

**Current Status:** **`BLOCKED`** — Real-money fiat payouts, live orderbook trading, and external bank rails remain **fail-closed** (`FIAT_PAYOUT_PROVIDER_ENABLED !== 'true'`).

| # | Control | Local Code Status | External / Legal Status |
|---|---|---|---|
| 1 | `FIAT_PAYOUT_PROVIDER_ENABLED !== 'true'` fails closed (`503`) | `IMPLEMENTED` (`wallet.routes.ts`, `trading.routes.ts`) | Verified locally via Vitest |
| 2 | Client-supplied UUID `idempotencyKey` (`400` if absent, `409` on replay/mismatch) | `IMPLEMENTED` (`wallet.routes.ts:2065`) | Verified locally |
| 3 | Section 194S 1% TDS withholding (`100 bps`) + RBAC export | `IMPLEMENTED` (`trading.routes.ts`) | CA / Tax Counsel filing `BLOCKED` |
| 4 | KYC Tier >= 1 gate & daily fiat cashout cap (`KYC_TIER_LIMITS`) | `IMPLEMENTED` (`wallet.routes.ts`) | Live Sumsub / Onfido / Stripe Identity contract `BLOCKED` |
| 5 | FIU-IND VDA Service Provider registration (India) | N/A (external regulatory) | **`BLOCKED`** — Legal filing required |
| 6 | Live RazorpayX / Stripe Connect Payout Merchant Approval | Adapter code exists (`fiat-gateway.ts`) | **`BLOCKED`** — Bank/PSP KYB required |
| 7 | Orderbook Price-Deviation Circuit Breaker + Admin Halt Switch | `IMPLEMENTED` (`trading.routes.ts`) | Independent market-abuse review `NOT VERIFIED` |
| 8 | Written Legal Opinion (VDA / RBI / FEMA / DPDP) | N/A (external counsel) | **`BLOCKED`** |
