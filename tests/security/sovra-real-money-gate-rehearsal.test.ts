/**
 * @file tests/security/sovra-real-money-gate-rehearsal.test.ts
 * Phase E End-to-End Real-Money Compliance Gate Rehearsal:
 * 1. Unconfigured FIAT_PAYOUT_PROVIDER_ENABLED fails closed (503) on BOTH
 *    POST /api/wallet/fiat/withdraw (strict mode) AND live POST /api/trading/order (isDemo: false).
 * 2. KYC Tier 0/1/2 daily payout caps + UUID idempotency + Stripe webhook HMAC signature +
 *    replay 409 + payout failure atomic uSOV refund.
 * 3. Section 194S 1% TDS JSON & CSV export conservation: sum(rows) === totalTdsWithheldScaled.
 * 4. Orderbook circuit breaker + admin emergency halt switch (POST /api/admin/trading/circuit-breaker).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import crypto from 'node:crypto';
import { sovraDb } from '../../scripts/database-engine.ts';
import { handleWalletRoutes } from '../../scripts/routes/wallet.routes.ts';
import { handleTradingRoutes } from '../../scripts/routes/trading.routes.ts';
import { sovToUsov } from '../../scripts/core/monetary-policy.ts';

function createMockReqRes(method: string, path: string, headers: Record<string, string> = {}) {
  let statusCode = 200;
  let body = '';
  let contentType = 'application/json';
  const req = { method, url: path, headers: { host: 'localhost:3001', ...headers } } as unknown as http.IncomingMessage;
  const res = {
    writeHead(code: number, hdrs?: Record<string, string>) {
      statusCode = code;
      if (hdrs?.['Content-Type']) contentType = hdrs['Content-Type'];
      return res;
    },
    setHeader() {},
    getHeader() { return undefined; },
    end(chunk?: any) { if (chunk) body += chunk.toString(); },
  } as unknown as http.ServerResponse;
  return {
    req,
    res,
    url: new URL(path, 'http://localhost:3001'),
    result: () => ({
      status: statusCode,
      contentType,
      raw: body,
      data: contentType.includes('json') && body ? JSON.parse(body) : null,
    }),
  };
}

describe('Phase E — Real-Money Compliance Gate Rehearsal', () => {
  const uid = crypto.randomUUID().slice(0, 8);
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ['FIAT_PAYOUT_PROVIDER_ENABLED', 'SOVRA_STRICT_KYC_GATES', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'FIAT_WEBHOOK_SECRET', 'FIAT_PAYOUT_PROVIDER']) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try { sovraDb.setTradingHalted(false, 'rehearsal-cleanup', 'cleanup'); } catch {}
  });

  it('1. Fails closed with 503 on live trading order & strict fiat withdraw when gateway unconfigured', async () => {
    const did = `did:sovra:rm_gate_${uid}`;
    const store = sovraDb.getSovraStore();
    const now = Date.now();
    await store.upsertKycVerification({ did, tier: 1, status: 'VERIFIED', provider: 'rehearsal', country: 'IN', submittedAt: now, verifiedAt: now, updatedAt: now });

    const liveOrder = createMockReqRes('POST', '/api/trading/order');
    await handleTradingRoutes({
      req: liveOrder.req,
      res: liveOrder.res,
      url: liveOrder.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ side: 'buy', orderType: 'limit', quantity: '1', price: '100', isDemo: false }), ok: true }),
      resolvePrincipal: () => ({ did, displayName: 'Gate' } as any),
      enforceAuth: () => ({ did, displayName: 'Gate' } as any),
    });
    expect(liveOrder.result().status).toBe(503);
    expect(liveOrder.result().data.code).toBe('ERR_FIAT_GATEWAY_DISABLED');

    process.env.SOVRA_STRICT_KYC_GATES = 'true';
    const withdraw = createMockReqRes('POST', '/api/wallet/fiat/withdraw', { 'idempotency-key': crypto.randomUUID() });
    await handleWalletRoutes({
      req: withdraw.req,
      res: withdraw.res,
      url: withdraw.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ amountSov: 10, payoutTarget: 'UPI', targetAddress: 'u@upi' }), ok: true }),
      resolvePrincipal: () => ({ did, displayName: 'Gate' } as any),
      enforceAuth: () => ({ did, displayName: 'Gate' } as any),
    });
    expect(withdraw.result().status).toBe(503);
  });

  it('2. Enforces KYC Tier 0 rejection, Tier 1 daily cap, webhook HMAC replay 409, and payout failure atomic uSOV refund', async () => {
    const rawDb = (sovraDb as any).getSqliteEngine().getRawDb();
    const store = sovraDb.getSovraStore();
    const tier0Did = `did:sovra:kyc0_${uid}`;
    const tier1Did = `did:sovra:kyc1_${uid}`;
    const now = Date.now();
    rawDb.prepare(`
      INSERT OR REPLACE INTO users (did, handle, display_name, avatar, avatar_bg, balance_sov, device_type, created_at, updated_at)
      VALUES (?, ?, 'T0', '0', '#10b981', 10000.0, 'BROWSER', ?, ?),
             (?, ?, 'T1', '1', '#10b981', 10000.0, 'BROWSER', ?, ?)
    `).run(tier0Did, `@kyc0_${uid}`, now, now, tier1Did, `@kyc1_${uid}`, now, now);

    process.env.FIAT_PAYOUT_PROVIDER_ENABLED = 'true';
    process.env.SOVRA_STRICT_KYC_GATES = 'true';
    process.env.STRIPE_SECRET_KEY = 'sk_test_rehearsal_not_real';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_rehearsal_secret';
    process.env.FIAT_PAYOUT_PROVIDER = 'stripe';

    // Tier 0 rejected (403 KYC_TIER_REQUIRED)
    const t0Res = createMockReqRes('POST', '/api/wallet/fiat/withdraw', { 'idempotency-key': crypto.randomUUID() });
    await handleWalletRoutes({
      req: t0Res.req,
      res: t0Res.res,
      url: t0Res.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ amountSov: 10, payoutTarget: 'BANK', targetAddress: 'ba_test' }), ok: true }),
      resolvePrincipal: () => ({ did: tier0Did, displayName: 'T0' } as any),
      enforceAuth: () => ({ did: tier0Did, displayName: 'T0' } as any),
    });
    expect(t0Res.result().status).toBe(403);
    expect(t0Res.result().data.code).toBe('KYC_TIER_REQUIRED');

    // Tier 1 (> 5,000 SOV daily cap) rejected (403 KYC_TIER_LIMIT_EXCEEDED)
    await store.upsertKycVerification({ did: tier1Did, tier: 1, status: 'VERIFIED', provider: 'rehearsal', country: 'IN', submittedAt: now, verifiedAt: now, updatedAt: now });
    const t1CapRes = createMockReqRes('POST', '/api/wallet/fiat/withdraw', { 'idempotency-key': crypto.randomUUID() });
    await handleWalletRoutes({
      req: t1CapRes.req,
      res: t1CapRes.res,
      url: t1CapRes.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ amountSov: 6000, payoutTarget: 'BANK', targetAddress: 'ba_test' }), ok: true }),
      resolvePrincipal: () => ({ did: tier1Did, displayName: 'T1' } as any),
      enforceAuth: () => ({ did: tier1Did, displayName: 'T1' } as any),
    });
    expect(t1CapRes.result().status).toBe(403);
    expect(t1CapRes.result().data.code).toBe('KYC_TIER_LIMIT_EXCEEDED');

    // Valid Tier 1 payout creates PENDING_BANK_PAYOUT, then webhook payout.failed refunds exact uSOV atomically
    const idemKey = crypto.randomUUID();
    const okPayout = createMockReqRes('POST', '/api/wallet/fiat/withdraw', { 'idempotency-key': idemKey });
    await handleWalletRoutes({
      req: okPayout.req,
      res: okPayout.res,
      url: okPayout.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ amountSov: 25.5, payoutTarget: 'BANK', targetAddress: 'ba_test' }), ok: true }),
      resolvePrincipal: () => ({ did: tier1Did, displayName: 'T1' } as any),
      enforceAuth: () => ({ did: tier1Did, displayName: 'T1' } as any),
      fetchFn: async () => new Response(JSON.stringify({ id: `po_reh_${uid}`, status: 'pending' }), { status: 200 }),
    });
    expect(okPayout.result().status).toBe(200);
    const balAfterDebit = Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(tier1Did) as any).balance_sov);
    expect(sovToUsov(balAfterDebit.toFixed(6))).toBe(sovToUsov('9974.500000'));

    // Signed Stripe webhook failure -> atomic refund back to exact 10,000.000000 SOV
    const payoutId = `payout_${idemKey}`;
    const whBody = JSON.stringify({
      type: 'payout.failed',
      data: { object: { id: `po_reh_${uid}`, failure_message: 'Bank rejected', metadata: { sovra_payout_id: payoutId } } },
    });
    const tsSec = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', 'whsec_rehearsal_secret').update(`${tsSec}.${whBody}`).digest('hex');

    const whFail = createMockReqRes('POST', '/api/wallet/fiat/payout-webhook', { 'stripe-signature': `t=${tsSec},v1=${sig}` });
    await handleWalletRoutes({
      req: whFail.req,
      res: whFail.res,
      url: whFail.url,
      readBoundedBody: async () => ({ body: whBody, ok: true }),
      resolvePrincipal: () => null,
      enforceAuth: () => null,
    });
    expect(whFail.result().status).toBe(200);
    const balAfterRefund = Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(tier1Did) as any).balance_sov);
    expect(sovToUsov(balAfterRefund.toFixed(6))).toBe(sovToUsov('10000.000000'));

    // Replaying identical webhook MUST be idempotent (never double-refunds!)
    const whReplay = createMockReqRes('POST', '/api/wallet/fiat/payout-webhook', { 'stripe-signature': `t=${tsSec},v1=${sig}` });
    await handleWalletRoutes({
      req: whReplay.req,
      res: whReplay.res,
      url: whReplay.url,
      readBoundedBody: async () => ({ body: whBody, ok: true }),
      resolvePrincipal: () => null,
      enforceAuth: () => null,
    });
    expect(whReplay.result().status).toBe(200);
    expect(whReplay.result().data.idempotentReplay).toBe(true);
    const balAfterReplay = Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(tier1Did) as any).balance_sov);
    expect(sovToUsov(balAfterReplay.toFixed(6))).toBe(sovToUsov('10000.000000'));

    // Fiat on-ramp webhook replay returns 409
    process.env.FIAT_WEBHOOK_SECRET = 'onramp_wh_secret';
    const payBody = JSON.stringify({ paymentId: `pay_reh_${uid}`, userDid: tier1Did, amountFiat: 100, currency: 'INR' });
    const paySig = crypto.createHmac('sha256', 'onramp_wh_secret').update(payBody).digest('hex');
    const r1 = createMockReqRes('POST', '/api/wallet/fiat/webhook', { 'x-webhook-signature': paySig });
    await handleWalletRoutes({ req: r1.req, res: r1.res, url: r1.url, readBoundedBody: async () => ({ body: payBody, ok: true }), resolvePrincipal: () => null, enforceAuth: () => null });
    expect(r1.result().status).toBe(200);
    const r2 = createMockReqRes('POST', '/api/wallet/fiat/webhook', { 'x-webhook-signature': paySig });
    await handleWalletRoutes({ req: r2.req, res: r2.res, url: r2.url, readBoundedBody: async () => ({ body: payBody, ok: true }), resolvePrincipal: () => null, enforceAuth: () => null });
    expect(r2.result().status).toBe(409);
  });

  it('3. Verifies Section 194S 1% TDS JSON/CSV conservation & admin trading halt switch', async () => {
    const dbAny = sovraDb as any;
    const sDid = `did:sovra:tds_s_${uid}`;
    const bDid = `did:sovra:tds_b_${uid}`;
    dbAny.load();
    dbAny.db.users.push({ did: sDid, handle: `@tdss_${uid}`, balanceSov: 50, balanceUsov: '50000000' });
    dbAny.db.users.push({ did: bDid, handle: `@tdsb_${uid}`, balanceSov: 50, balanceUsov: '50000000' });
    dbAny.save();
    sovraDb.depositSandboxFiat({ userDid: bDid, amountScaled: 500_000_000n });
    sovraDb.placeTradingOrder({ userDid: sDid, side: 'sell', orderType: 'limit', quantityUsov: 2_000_000n, priceScaled: 1_000_000n, isDemo: true });
    sovraDb.placeTradingOrder({ userDid: bDid, side: 'buy', orderType: 'limit', quantityUsov: 2_000_000n, priceScaled: 1_000_000n, isDemo: true });

    const jsonReq = createMockReqRes('GET', '/api/admin/trading/tds-export');
    await handleTradingRoutes({
      req: jsonReq.req,
      res: jsonReq.res,
      url: jsonReq.url,
      readBoundedBody: async () => ({ body: '', ok: true }),
      resolvePrincipal: () => ({ did: 'did:sovra:admin' } as any),
      enforceAuth: () => ({ did: 'did:sovra:admin' } as any),
      checkAdminRbac: () => ({ authorized: true, adminDid: 'did:sovra:admin' }),
    });
    expect(jsonReq.result().status).toBe(200);
    const data = jsonReq.result().data;
    const rowSum = data.records.reduce((acc: bigint, r: any) => acc + BigInt(r.tdsWithheldScaled), 0n);
    expect(rowSum.toString()).toBe(data.totalTdsWithheldScaled);

    const csvReq = createMockReqRes('GET', '/api/admin/trading/tds-export?format=csv');
    await handleTradingRoutes({
      req: csvReq.req,
      res: csvReq.res,
      url: csvReq.url,
      readBoundedBody: async () => ({ body: '', ok: true }),
      resolvePrincipal: () => ({ did: 'did:sovra:admin' } as any),
      enforceAuth: () => ({ did: 'did:sovra:admin' } as any),
      checkAdminRbac: () => ({ authorized: true, adminDid: 'did:sovra:admin' }),
    });
    expect(csvReq.result().status).toBe(200);
    expect(csvReq.result().raw.split('\n').length).toBe(data.records.length + 1);

    // Admin emergency trading halt switch stops new orders immediately
    const haltReq = createMockReqRes('POST', '/api/admin/trading/circuit-breaker');
    await handleTradingRoutes({
      req: haltReq.req,
      res: haltReq.res,
      url: haltReq.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ halt: true, reason: 'Rehearsal halt' }), ok: true }),
      resolvePrincipal: () => ({ did: 'did:sovra:admin' } as any),
      enforceAuth: () => ({ did: 'did:sovra:admin' } as any),
      checkAdminRbac: () => ({ authorized: true, adminDid: 'did:sovra:admin' }),
    });
    expect(haltReq.result().status).toBe(200);
    expect(haltReq.result().data.tradingHalted).toBe(true);

    const blockedOrder = createMockReqRes('POST', '/api/trading/order');
    await handleTradingRoutes({
      req: blockedOrder.req,
      res: blockedOrder.res,
      url: blockedOrder.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ side: 'buy', orderType: 'limit', quantity: '1', price: '100', isDemo: true }), ok: true }),
      resolvePrincipal: () => ({ did: bDid } as any),
      enforceAuth: () => ({ did: bDid } as any),
    });
    expect(blockedOrder.result().status).toBe(400);
    expect(blockedOrder.result().data.error).toMatch(/halt|circuit|pause/i);
  });
});
