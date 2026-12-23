/**
 * @file scripts/routes/trading.routes.ts
 * Production-Oriented Fractional Digital Asset, Order Book & Trading Engine Controller.
 *
 * Implements:
 * 1. Configurable token precision (6 decimals = uSOV) & scaled fiat units (4 decimals = INR).
 * 2. Integer-only base unit arithmetic with zero floating point calculations.
 * 3. Server-authoritative double-entry audit ledger with available, locked, and pending balances.
 * 4. Deterministic price-time priority matching engine with limit & market orders and partial fills.
 * 5. Self-trade prevention, replay/duplicate order prevention, and atomic settlement.
 * 6. Indian VDA compliance gating: Section 194S 1% TDS withholding tracking & FIU-IND regulatory disclaimers.
 */

import http from 'node:http';
import crypto from 'node:crypto';
import {
  sovraDb,
  SOVRA_PRECISION_DECIMALS,
  SOVRA_BASE_UNIT_SCALE,
  FIAT_PRECISION_DECIMALS,
  FIAT_BASE_UNIT_SCALE,
  parseSovraToUsov,
  formatUsovToSovra,
  parseFiatToScaled,
  formatScaledToFiat,
} from '../database-engine.ts';
import { isStrictAuthRequired, enforceActorOwnership } from './route-security.ts';
import type { AuthenticatedPrincipal } from '../../packages/identity/dist/index.js';

export interface TradingRouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  readBoundedBody: (req: http.IncomingMessage, res: http.ServerResponse, maxBytes: number) => Promise<{ body: string; ok: boolean }>;
  resolvePrincipal: (req: http.IncomingMessage) => AuthenticatedPrincipal | null;
  enforceAuth: (req: http.IncomingMessage, res: http.ServerResponse) => AuthenticatedPrincipal | null;
  checkAdminRbac?: (req: http.IncomingMessage, requiredPermission?: string) => { authorized: boolean; statusCode?: number; error?: string; adminDid?: string };
}

export async function handleTradingRoutes(ctx: TradingRouteContext): Promise<boolean> {
  const { req, res, url, readBoundedBody, resolvePrincipal, enforceAuth, checkAdminRbac } = ctx;

  // 1. GET /api/trading/config - Fractional Token Parameters & Regulatory Status
  if (url.pathname === '/api/trading/config' && req.method === 'GET') {
    const liveFiatEnabled = process.env.FIAT_PAYOUT_PROVIDER_ENABLED === 'true';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      asset: {
        symbol: 'SOVRA',
        name: 'Sovra Fractional Digital Asset',
        precisionDecimals: SOVRA_PRECISION_DECIMALS,
        baseUnitScale: SOVRA_BASE_UNIT_SCALE.toString(),
        smallestUnitName: 'uSOV (micro-SOVRA)',
        smallestUnitValue: '0.000001 SOV',
      },
      quoteCurrency: {
        symbol: 'INR',
        currencySign: '₹',
        precisionDecimals: FIAT_PRECISION_DECIMALS,
        baseUnitScale: FIAT_BASE_UNIT_SCALE.toString(),
        smallestUnitName: 'Scaled Unit (0.01 Paise)',
        smallestUnitValue: '₹0.0001',
      },
      tradingFees: {
        makerFeeBps: 10, // 0.10%
        takerFeeBps: 20, // 0.20%
        tdsWithholdingBps: 100, // 1.00% Indian Section 194S TDS on sale consideration
      },
      compliance: {
        mode: liveFiatEnabled ? 'LIVE_FIAT_GATEWAY' : 'SANDBOX_INTERNAL_LEDGER',
        realFiatGatewayEnabled: liveFiatEnabled,
        fiuIndReportingStatus: 'INTERNAL_SANDBOX_READY',
        kycTiers: [
          { tier: 0, label: 'Unverified Sandbox', maxOrderValueFiat: '₹10,000' },
          { tier: 1, label: 'DID Key Verified Sandbox', maxOrderValueFiat: '₹1,00,000' },
          { tier: 2, label: 'FIU-IND Certified Account', maxOrderValueFiat: '₹10,00,000' },
        ],
        regulatoryNotice:
          'Sovra Internal Sandbox Digital Asset System — Server-authoritative double-entry ledger with integer base unit accounting. ' +
          'All assets are internal ledger balances and are NOT represented as an independently transferable public mainnet cryptocurrency ' +
          'or legal tender fiat. Real public trading and external money transfers remain strictly gated pending FIU-IND registration, ' +
          'banking approvals, and Section 194S TDS reporting infrastructure.',
      },
    }));
    return true;
  }

  // 2. GET /api/trading/wallet - Detailed User Balances & Ledger Snapshot
  if (url.pathname === '/api/trading/wallet' && req.method === 'GET') {
    const principal = enforceAuth(req, res);
    if (!principal) return true;
    const requestedDid = url.searchParams.get('did') || undefined;
    if (!enforceActorOwnership(res, principal, requestedDid, req)) return true;
    const balances = sovraDb.getDetailedUserBalance(principal.did);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      wallet: balances,
    }));
    return true;
  }

  // 3. GET /api/trading/orderbook - Live Order Book Depth
  if (url.pathname === '/api/trading/orderbook' && req.method === 'GET') {
    const depth = sovraDb.getOrderBookDepth();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      orderBook: depth,
    }));
    return true;
  }

  // 4. GET /api/trading/trades - Real Executed Trades
  if (url.pathname === '/api/trading/trades' && req.method === 'GET') {
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)));
    const trades = sovraDb.getRecentTrades(limit);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      trades: trades.map(t => ({
        ...t,
        priceFormatted: formatScaledToFiat(t.priceScaled),
        quantityFormatted: formatUsovToSovra(t.quantityUsov) + ' SOV',
        grossFiatFormatted: formatScaledToFiat(t.grossFiatScaled),
        makerFeeFormatted: formatScaledToFiat(t.makerFeeScaled),
        takerFeeFormatted: formatScaledToFiat(t.takerFeeScaled),
        tdsWithheldFormatted: formatScaledToFiat(t.tdsWithheldScaled),
      })),
      count: trades.length,
    }));
    return true;
  }

  // 5. POST /api/trading/quote - Pre-Trade Indicative Price, Fee & TDS Calculation
  if (url.pathname === '/api/trading/quote' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body || '{}');
      const principal = enforceAuth(req, res);
      if (!principal) return true;
      if (!enforceActorOwnership(res, principal, parsed.did, req)) return true;
      const userDid = principal.did;
      const rawSide = String(parsed.side || 'buy').toLowerCase();
      const side = rawSide === 'sell' ? 'sell' : 'buy';
      const rawType = String(parsed.orderType || 'limit').toLowerCase();
      const orderType = rawType === 'market' ? 'market' : 'limit';

      let quantityUsov: bigint | undefined;
      const rawQty = parsed.quantity ?? parsed.quantitySov ?? parsed.quantitySovra;
      if (rawQty !== undefined && rawQty !== null && String(rawQty).trim() !== '') {
        quantityUsov = parseSovraToUsov(rawQty);
      } else if (parsed.quantityUsov) {
        quantityUsov = BigInt(parsed.quantityUsov);
      }

      let budgetFiatScaled: bigint | undefined;
      const rawBudget = parsed.budget ?? parsed.budgetFiat ?? parsed.fiatBudgetInr;
      if (rawBudget !== undefined && rawBudget !== null && String(rawBudget).trim() !== '') {
        budgetFiatScaled = parseFiatToScaled(rawBudget);
      } else if (parsed.budgetFiatScaled) {
        budgetFiatScaled = BigInt(parsed.budgetFiatScaled);
      }

      let limitPriceScaled: bigint | undefined;
      const rawPrice = parsed.price ?? parsed.priceFiat ?? parsed.priceInr;
      if (rawPrice !== undefined && rawPrice !== null && String(rawPrice).trim() !== '') {
        limitPriceScaled = parseFiatToScaled(rawPrice);
      } else if (parsed.limitPriceScaled) {
        limitPriceScaled = BigInt(parsed.limitPriceScaled);
      }

      const quote = sovraDb.quoteTradingOrder({
        userDid,
        side,
        quantityUsov,
        budgetFiatScaled,
        orderType,
        limitPriceScaled,
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(quote));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid quote request: ' + (err?.message || err) }));
    }
    return true;
  }

  // 6. POST /api/trading/order - Place Limit or Market Order with Atomic Matching
  if (url.pathname === '/api/trading/order' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body || '{}');
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;
      if (!enforceActorOwnership(res, principal, parsed.did, req)) return true;

      const userDid = principal.did;

      const rawSide = String(parsed.side || 'buy').toLowerCase();
      const side = rawSide === 'sell' ? 'sell' : 'buy';
      const rawType = String(parsed.orderType || 'limit').toLowerCase();
      const orderType = rawType === 'market' ? 'market' : 'limit';

      let quantityUsov: bigint | undefined;
      const rawOrderQty = parsed.quantity ?? parsed.quantitySov ?? parsed.quantitySovra;
      if (rawOrderQty !== undefined && rawOrderQty !== null && String(rawOrderQty).trim() !== '') {
        quantityUsov = parseSovraToUsov(rawOrderQty);
      } else if (parsed.quantityUsov) {
        quantityUsov = BigInt(parsed.quantityUsov);
      }

      let budgetFiatScaled: bigint | undefined;
      const rawOrderBudget = parsed.budget ?? parsed.budgetFiat ?? parsed.fiatBudgetInr;
      if (rawOrderBudget !== undefined && rawOrderBudget !== null && String(rawOrderBudget).trim() !== '') {
        budgetFiatScaled = parseFiatToScaled(rawOrderBudget);
      } else if (parsed.budgetFiatScaled) {
        budgetFiatScaled = BigInt(parsed.budgetFiatScaled);
      }

      let priceScaled: bigint | undefined;
      const rawOrderPrice = parsed.price ?? parsed.priceFiat ?? parsed.priceInr;
      if (rawOrderPrice !== undefined && rawOrderPrice !== null && String(rawOrderPrice).trim() !== '') {
        priceScaled = parseFiatToScaled(rawOrderPrice);
      } else if (parsed.priceScaled) {
        priceScaled = BigInt(parsed.priceScaled);
      }

      const clientNonce = parsed.clientNonce ? String(parsed.clientNonce) : (parsed.idempotencyKey ? String(parsed.idempotencyKey) : undefined);
      const orderPayloadHash = crypto.createHash('sha256').update(JSON.stringify({
        userDid,
        side,
        orderType,
        quantityUsov: quantityUsov?.toString() || '',
        budgetFiatScaled: budgetFiatScaled?.toString() || '',
        priceScaled: priceScaled?.toString() || '',
      })).digest('hex');

      const store = sovraDb.getSovraStore();
      if (clientNonce) {
        const preCheck = await store.checkTradingIdempotency(clientNonce, orderPayloadHash);
        if (preCheck.exists && preCheck.isConflict) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, code: 'ERR_IDEMPOTENCY_CONFLICT', error: 'Conflicting trading order parameters for reused idempotency key' }));
          return true;
        }
        if (preCheck.exists) {
          const existing = (sovraDb.getUserTradingOrders(userDid) || []).find(o => o.clientNonce === clientNonce || o.orderId === preCheck.existingOrderId);
          if (existing) {
            const updatedWallet = sovraDb.getDetailedUserBalance(userDid);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, order: existing, trades: [], fillsCount: 0, isExisting: true, updatedWallet }));
            return true;
          }
        }
      }

      const isDemo = Boolean(parsed.isDemo !== false); // Defaults to true in sandbox
      if (!isDemo) {
        if (process.env.FIAT_PAYOUT_PROVIDER_ENABLED !== 'true') {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ok: false,
            code: 'ERR_FIAT_GATEWAY_DISABLED',
            error: 'Live non-demo trading orders require FIAT_PAYOUT_PROVIDER_ENABLED=true and verified KYC Tier >= 1',
          }));
          return true;
        }
        const kyc = await sovraDb.getSovraStore().getKycVerification(userDid);
        if (!kyc || kyc.status !== 'VERIFIED' || Number(kyc.tier || 0) < 1) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ok: false,
            code: 'ERR_KYC_REQUIRED',
            error: 'Verified KYC Tier >= 1 is required for live non-demo trading orders',
          }));
          return true;
        }
      }

      // Orderbook Price-Deviation Circuit Breaker (protects against fat-finger / flash-crash manipulation)
      if (orderType === 'limit' && priceScaled && priceScaled > 0n) {
        const recent = sovraDb.getRecentTrades(1);
        const refPriceRaw = recent && recent[0] ? recent[0].priceScaled : 0n;
        const refPriceScaled = typeof refPriceRaw === 'bigint' ? refPriceRaw : BigInt(String(refPriceRaw || '0'));
        const maxDevBps = Math.max(100, Math.min(9500, Number(process.env.SOVRA_TRADING_MAX_PRICE_DEVIATION_BPS || 2000)));
        if (refPriceScaled > 0n) {
          const absDiff = priceScaled > refPriceScaled ? priceScaled - refPriceScaled : refPriceScaled - priceScaled;
          if (absDiff * 10_000n > refPriceScaled * BigInt(maxDevBps)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              ok: false,
              code: 'ERR_PRICE_CIRCUIT_BREAKER',
              error: `Limit price deviates beyond maximum ${maxDevBps / 100}% circuit-breaker band from last trade (${formatScaledToFiat(refPriceScaled)}).`,
              referencePriceScaled: refPriceScaled.toString(),
              maxDeviationBps: maxDevBps,
            }));
            return true;
          }
        }
      }

      const result = sovraDb.placeTradingOrder({
        userDid,
        side,
        orderType,
        quantityUsov,
        budgetFiatScaled,
        priceScaled,
        clientNonce,
        isDemo,
      });

      if (!result.ok) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
        return true;
      }

      await store.recordTradingMutationAtomic({
        idempotencyKey: clientNonce,
        payloadHash: orderPayloadHash,
        payloadJson: JSON.stringify({ side, orderType, priceScaled: priceScaled?.toString() || '', quantityUsov: quantityUsov?.toString() || '' }),
        userDid,
        order: result.order,
        trades: result.trades,
        updatedUserBalances: [{ did: userDid, balanceSov: sovraDb.findUserByDid(userDid)?.balanceSov || 0 }],
      });

      const updatedWallet = sovraDb.getDetailedUserBalance(userDid);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ...result,
        updatedWallet,
        message: result.fillsCount > 0
          ? `Order executed! Matched ${result.fillsCount} trade(s) on the order book.`
          : `Limit order placed on the order book at ${formatScaledToFiat(result.order!.priceScaled)}. Waiting for counterparty.`,
      }));
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Order execution error: ' + (err?.message || err) }));
    }
    return true;
  }

  // 7. POST /api/trading/order/cancel - Cancel Active Order & Unlock Reserved Assets
  if (url.pathname === '/api/trading/order/cancel' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body || '{}');
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;
      if (!enforceActorOwnership(res, principal, parsed.did, req)) return true;

      const userDid = principal.did;
      const orderId = parsed.orderId ? String(parsed.orderId).trim() : '';

      if (!orderId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'orderId is required' }));
        return true;
      }

      const result = sovraDb.cancelTradingOrder(orderId, userDid);
      if (!result.ok) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
        return true;
      }

      try {
        await sovraDb.getSovraStore().recordTradingMutationAtomic({
          userDid,
          order: result.order,
          updatedUserBalances: [{ did: userDid, balanceSov: sovraDb.findUserByDid(userDid)?.balanceSov || 0 }],
        });
      } catch {}

      const updatedWallet = sovraDb.getDetailedUserBalance(userDid);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ...result,
        updatedWallet,
        message: `Order ${orderId} cancelled successfully. Unlocked assets returned to available balance.`,
      }));
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Cancel error: ' + (err?.message || err) }));
    }
    return true;
  }

  // 8. GET /api/trading/orders - User's Open & Past Orders
  if (url.pathname === '/api/trading/orders' && req.method === 'GET') {
    const principal = enforceAuth(req, res);
    if (!principal) return true;
    const requestedDid = url.searchParams.get('did') || undefined;
    if (!enforceActorOwnership(res, principal, requestedDid, req)) return true;
    const userDid = principal.did;
    const status = url.searchParams.get('status') || undefined;

    const orders = sovraDb.getUserTradingOrders(userDid, status);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      orders: orders.map(o => ({
        ...o,
        priceFormatted: formatScaledToFiat(o.priceScaled),
        quantityFormatted: formatUsovToSovra(o.quantityUsov) + ' SOV',
        remainingFormatted: formatUsovToSovra(o.remainingUsov) + ' SOV',
        filledFormatted: formatUsovToSovra(o.filledUsov) + ' SOV',
      })),
      count: orders.length,
    }));
    return true;
  }

  // 9. GET /api/trading/ledger - User's Double-Entry Audit Ledger
  if (url.pathname === '/api/trading/ledger' && req.method === 'GET') {
    const principal = enforceAuth(req, res);
    if (!principal) return true;
    const requestedDid = url.searchParams.get('did') || undefined;
    if (!enforceActorOwnership(res, principal, requestedDid, req)) return true;
    const userDid = principal.did;
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 100)));

    const ledger = sovraDb.getUserTradingLedger(userDid, limit);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      ledger: ledger.map(l => ({
        ...l,
        amountTokensFormatted: l.amountBaseUnits ? formatUsovToSovra(l.amountBaseUnits) + ' SOV' : undefined,
        amountFiatFormatted: l.amountFiatScaled ? formatScaledToFiat(l.amountFiatScaled) : undefined,
        balanceTokensFormatted: formatUsovToSovra(l.balanceTokensAfterUsov) + ' SOV',
        balanceFiatFormatted: formatScaledToFiat(l.balanceFiatAfterScaled),
      })),
      count: ledger.length,
    }));
    return true;
  }

  // 10. POST /api/trading/fiat/deposit - Sandbox Paper-Trading Fiat Funding
  if (url.pathname === '/api/trading/fiat/deposit' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body || '{}');
      const principal = enforceAuth(req, res);
      if (!principal) return true;
      if (!enforceActorOwnership(res, principal, parsed.did, req)) return true;
      if ((process.env.NODE_ENV === 'production' || isStrictAuthRequired()) && process.env.SOVRA_ALLOW_SANDBOX_DEPOSIT !== 'true') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: Sandbox paper-trading faucet deposit is disabled in production' }));
        return true;
      }
      const userDid = principal.did;

      let amountScaled: bigint = 100_000_000n; // Default ₹10,000.0000 test credits
      if (parsed.amount || parsed.amountFiat) {
        amountScaled = parseFiatToScaled(parsed.amount || parsed.amountFiat);
      } else if (parsed.amountScaled) {
        amountScaled = BigInt(parsed.amountScaled);
      }

      if (amountScaled <= 0n) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Deposit amount must be positive' }));
        return true;
      }

      const result = sovraDb.depositSandboxFiat({ userDid, amountScaled });
      const balances = sovraDb.getDetailedUserBalance(userDid);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ...result,
        wallet: balances,
        message: `🎁 ${formatScaledToFiat(amountScaled)} Sandbox Paper-Trading Credits added to wallet!`,
      }));
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Deposit error: ' + (err?.message || err) }));
    }
    return true;
  }

  // 11. GET /api/trading/stats - Global Order Book & TDS Withholding Analytics
  if (url.pathname === '/api/trading/stats' && req.method === 'GET') {
    const stats = sovraDb.getTradingStats();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      stats,
      complianceNotice: 'All data reflects deterministic double-entry sandbox ledger state.',
    }));
    return true;
  }

  // 11b. GET /api/admin/trading/tds-export - RBAC-Protected Section 194S (1% TDS) Ledger Export
  if (url.pathname === '/api/admin/trading/tds-export' && req.method === 'GET') {
    if (checkAdminRbac) {
      const rbac = checkAdminRbac(req, 'trading:tds_export');
      if (!rbac.authorized) {
        res.writeHead(rbac.statusCode || 401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: rbac.error || 'Unauthorized: Admin RBAC required for Section 194S TDS export' }));
        return true;
      }
    } else {
      const principal = enforceAuth(req, res);
      if (!principal) return true;
      const actor = sovraDb.findUserByDid(principal.did);
      const role = String(actor?.role || '').toUpperCase();
      if (!['ADMIN', 'SUPER_ADMIN', 'TREASURY_OFFICER', 'COMPLIANCE_OFFICER'].includes(role)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: Admin/Compliance role required for Section 194S TDS export' }));
        return true;
      }
    }

    const limit = Math.min(5000, Math.max(1, Number(url.searchParams.get('limit') || 1000)));
    const trades = sovraDb.getRecentTrades(limit);
    let totalGrossScaled = 0n;
    let totalTdsScaled = 0n;
    const rows = trades.map((t) => {
      const grossS = BigInt(String(t.grossFiatScaled || '0'));
      const tdsS = BigInt(String(t.tdsWithheldScaled || '0'));
      totalGrossScaled += grossS;
      totalTdsScaled += tdsS;
      return {
        tradeId: t.tradeId || t.id,
        sellerDid: t.sellerDid || '',
        buyerDid: t.buyerDid || '',
        quantityUsov: String(t.quantityUsov || '0'),
        grossFiatScaled: grossS.toString(),
        tdsWithheldScaled: tdsS.toString(),
        tdsRateBps: 100,
        executedAtIso: new Date(Number(t.executedAt || t.timestamp || Date.now())).toISOString(),
      };
    });

    if (url.searchParams.get('format') === 'csv') {
      const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
      const header = 'trade_id,seller_did,buyer_did,quantity_usov,gross_fiat_scaled,tds_withheld_scaled,tds_rate_bps,executed_at_iso';
      const lines = rows.map((r) => [r.tradeId, r.sellerDid, r.buyerDid, r.quantityUsov, r.grossFiatScaled, r.tdsWithheldScaled, String(r.tdsRateBps), r.executedAtIso].map(esc).join(','));
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="sovra-section-194s-tds-ledger.csv"',
      });
      res.end([header, ...lines].join('\n'));
      return true;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      section: '194S (1% VDA TDS)',
      recordCount: rows.length,
      totalGrossFiatScaled: totalGrossScaled.toString(),
      totalTdsWithheldScaled: totalTdsScaled.toString(),
      totalTdsFormatted: formatScaledToFiat(totalTdsScaled),
      records: rows,
      complianceStatus: 'INTERNAL_LEDGER_READY_FILING_BLOCKED_PENDING_FIU_IND',
    }));
    return true;
  }

  // 12. POST /api/admin/trading/circuit-breaker - Administrative Emergency Halt Switch
  if (url.pathname === '/api/admin/trading/circuit-breaker' && req.method === 'POST') {
    let adminDid = 'did:sovra:admin';
    if (checkAdminRbac) {
      const rbac = checkAdminRbac(req, 'circuit_breaker:toggle');
      if (!rbac.authorized) {
        res.writeHead(rbac.statusCode || 401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: rbac.error || 'Unauthorized: Admin RBAC required to toggle trading circuit breaker' }));
        return true;
      }
      adminDid = rbac.adminDid || adminDid;
    } else {
      const principal = enforceAuth(req, res);
      if (!principal) return true;
      const actor = sovraDb.findUserByDid(principal.did);
      const role = String(actor?.role || '').toUpperCase();
      if (!['ADMIN', 'SUPER_ADMIN', 'TREASURY_OFFICER'].includes(role)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: Admin role required to toggle trading circuit breaker' }));
        return true;
      }
      adminDid = principal.did;
    }

    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body || '{}');
      const halt = Boolean(parsed.halt);
      const reason = parsed.reason || (halt ? 'Administrative protocol circuit breaker activated' : 'Circuit breaker lifted by admin');

      const isHalted = sovraDb.setTradingHalted(halt, adminDid, reason);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        tradingHalted: isHalted,
        action: isHalted ? 'HALTED' : 'RESUMED',
        reason,
        timestamp: Date.now(),
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Circuit breaker error: ' + (err?.message || err) }));
    }
    return true;
  }

  return false;
}
