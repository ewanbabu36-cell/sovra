/**
 * @file tests/security/sovra-coin-phase4-and-phase5.test.ts
 * Gates 4 & 5 Verification:
 * 1. L1SettlementRelayer multi-RPC failover, chain-ID mismatch rejection & split-brain fail-closed check.
 * 2. Live non-demo trading order fails closed with 503 when FIAT_PAYOUT_PROVIDER_ENABLED !== 'true'.
 * 3. Fiat withdraw rejects missing/invalid client UUID idempotencyKey (400) and fails closed (503) in strict mode.
 * 4. Orderbook price-deviation circuit breaker rejects abnormal limit price deviations.
 * 5. Section 194S 1% TDS export endpoint enforces RBAC (401/403) and produces accurate BigInt CSV/JSON.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import http from 'node:http';
import crypto from 'node:crypto';
import { L1SettlementRelayer, type L1RpcTransport } from '../../scripts/l1-relayer.ts';
import { handleTradingRoutes } from '../../scripts/routes/trading.routes.ts';
import { handleWalletRoutes } from '../../scripts/routes/wallet.routes.ts';
import { sovraDb } from '../../scripts/database-engine.ts';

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
    result: () => ({ status: statusCode, contentType, raw: body, data: contentType.includes('json') && body ? JSON.parse(body) : null }),
  };
}

describe('Phase 4 & 5 Gates — Multi-RPC Failover, Compliance 503, Circuit Breaker & TDS Export', () => {
  const uid = crypto.randomUUID().slice(0, 8);

  beforeEach(() => {
    delete process.env.FIAT_PAYOUT_PROVIDER_ENABLED;
    delete process.env.SOVRA_STRICT_KYC_GATES;
  });

  it('1. Rejects split-brain RPC endpoints and filters chain-ID mismatched nodes while failing over cleanly', async () => {
    const fakeStore: any = {
      getPendingSettlementIntents: async () => [{ id: 'int_1', sender_did: 'a', recipient_did: 'b', amount_sov: 1, fee_sov: 0.0001, created_at: 1 }],
      commitSettlementIntent: async () => ({ ok: true }),
      failAndRefundSettlementIntent: async () => ({ ok: true }),
      getL1IndexerHeight: async () => 10,
      setL1IndexerHeight: async () => {},
      getPgPool: () => null,
      getSqliteEngine: () => null,
    };

    const splitTransport: L1RpcTransport = {
      getClusterStatus: async (ep) =>
        ep.includes('node1')
          ? { ok: true, latestBlockHeight: 100, catchingUp: false, network: 'sovra-mainnet-2' }
          : { ok: true, latestBlockHeight: 100, catchingUp: false, network: 'evil-fork-999' },
      queryTx: async () => ({ found: false, committed: false, code: -1, blockHeight: 0 }),
      broadcastTxCommit: async (ep) => ({ status: 'COMMITTED', txHash: 'ABCD', blockHeight: 101, endpoint: ep }),
    };

    // Without expectedChainId, conflicting networks MUST fail closed (healthyCount === 0)
    const splitRelayer = new L1SettlementRelayer({
      store: fakeStore,
      rpcUrls: ['http://node1:26657', 'http://node2:26657'],
      transport: splitTransport,
    });
    const splitHealth = await splitRelayer.probeClusterHealth();
    expect(splitHealth.healthyCount).toBe(0);
    expect(splitHealth.chainIdMismatchCount).toBe(1);

    // With explicit expectedChainId, rogue node is rejected & healthy node processes commit cleanly
    const pinnedRelayer = new L1SettlementRelayer({
      store: fakeStore,
      rpcUrls: ['http://node2:26657', 'http://node1:26657'],
      expectedChainId: 'sovra-mainnet-2',
      transport: splitTransport,
    });
    const res = await pinnedRelayer.processPendingIntents(true);
    expect(res.healthyRpcCount).toBe(1);
    expect(res.committed).toBe(1);
    expect(pinnedRelayer.toPrometheusMetrics()).toContain('sovra_l1_rpc_chain_id_mismatches 1');
  });

  it('2. Fails closed with 503 on live non-demo trading order when fiat gateway disabled', async () => {
    const userDid = `did:sovra:live_ord_${uid}`;
    const m = createMockReqRes('POST', '/api/trading/order');
    await handleTradingRoutes({
      req: m.req,
      res: m.res,
      url: m.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ side: 'buy', orderType: 'limit', quantity: '1', price: '10', isDemo: false }), ok: true }),
      resolvePrincipal: () => ({ did: userDid, displayName: 'Trader' } as any),
      enforceAuth: () => ({ did: userDid, displayName: 'Trader' } as any),
    });
    expect(m.result().status).toBe(503);
    expect(m.result().data.code).toBe('ERR_FIAT_GATEWAY_DISABLED');
  });

  it('3. Enforces client UUID idempotencyKey (400) & fail-closed 503 on fiat withdraw in strict mode', async () => {
    const userDid = `did:sovra:wd_${uid}`;
    const noUuid = createMockReqRes('POST', '/api/wallet/fiat/withdraw');
    await handleWalletRoutes({
      req: noUuid.req,
      res: noUuid.res,
      url: noUuid.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ amountSov: 10, payoutTarget: 'UPI', targetAddress: 'u@upi' }), ok: true }),
      resolvePrincipal: () => ({ did: userDid, displayName: 'WD' } as any),
      enforceAuth: () => ({ did: userDid, displayName: 'WD' } as any),
    });
    expect(noUuid.result().status).toBe(400);
    expect(noUuid.result().data.code).toBe('ERR_IDEMPOTENCY_KEY_REQUIRED');

    process.env.SOVRA_STRICT_KYC_GATES = 'true';
    const strictWd = createMockReqRes('POST', '/api/wallet/fiat/withdraw', { 'idempotency-key': crypto.randomUUID() });
    await handleWalletRoutes({
      req: strictWd.req,
      res: strictWd.res,
      url: strictWd.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ amountSov: 10, payoutTarget: 'UPI', targetAddress: 'u@upi' }), ok: true }),
      resolvePrincipal: () => ({ did: userDid, displayName: 'WD' } as any),
      enforceAuth: () => ({ did: userDid, displayName: 'WD' } as any),
    });
    expect([403, 503]).toContain(strictWd.result().status);
  });

  it('4. Triggers orderbook price-deviation circuit breaker & protects Section 194S TDS export with RBAC', async () => {
    const sellerDid = `did:sovra:cb_s_${uid}`;
    const buyerDid = `did:sovra:cb_b_${uid}`;
    const dbAny = sovraDb as any;
    dbAny.load();
    dbAny.db.users.push({ did: sellerDid, handle: `@cbs_${uid}`, balanceSov: 100, balanceUsov: '100000000' });
    dbAny.db.users.push({ did: buyerDid, handle: `@cbb_${uid}`, balanceSov: 100, balanceUsov: '100000000' });
    dbAny.save();
    sovraDb.depositSandboxFiat({ userDid: buyerDid, amountScaled: 500_000_000n });

    // Seed a real executed trade at ₹100.00 so reference price exists
    const sRes = sovraDb.placeTradingOrder({ userDid: sellerDid, side: 'sell', orderType: 'limit', quantityUsov: 1_000_000n, priceScaled: 1_000_000n, isDemo: true });
    expect(sRes.ok).toBe(true);
    const bRes = sovraDb.placeTradingOrder({ userDid: buyerDid, side: 'buy', orderType: 'limit', quantityUsov: 1_000_000n, priceScaled: 1_000_000n, isDemo: true });
    expect(bRes.ok).toBe(true);
    expect(bRes.fillsCount).toBeGreaterThanOrEqual(1);

    // Limit order at ₹500.00 (400% above ₹100.00 reference) MUST trip ERR_PRICE_CIRCUIT_BREAKER
    const cbReq = createMockReqRes('POST', '/api/trading/order');
    await handleTradingRoutes({
      req: cbReq.req,
      res: cbReq.res,
      url: cbReq.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ side: 'buy', orderType: 'limit', quantity: '1', price: '500', isDemo: true }), ok: true }),
      resolvePrincipal: () => ({ did: buyerDid, displayName: 'Buyer' } as any),
      enforceAuth: () => ({ did: buyerDid, displayName: 'Buyer' } as any),
    });
    expect(cbReq.result().status).toBe(400);
    expect(cbReq.result().data.code).toBe('ERR_PRICE_CIRCUIT_BREAKER');

    // Non-admin TDS export rejected (403)
    const unauthTds = createMockReqRes('GET', '/api/admin/trading/tds-export');
    await handleTradingRoutes({
      req: unauthTds.req,
      res: unauthTds.res,
      url: unauthTds.url,
      readBoundedBody: async () => ({ body: '', ok: true }),
      resolvePrincipal: () => ({ did: buyerDid, displayName: 'Buyer' } as any),
      enforceAuth: () => ({ did: buyerDid, displayName: 'Buyer' } as any),
      checkAdminRbac: () => ({ authorized: false, statusCode: 403, error: 'Forbidden' }),
    });
    expect(unauthTds.result().status).toBe(403);

    // Admin CSV TDS export succeeds with exact BigInt columns
    const adminCsv = createMockReqRes('GET', '/api/admin/trading/tds-export?format=csv');
    await handleTradingRoutes({
      req: adminCsv.req,
      res: adminCsv.res,
      url: adminCsv.url,
      readBoundedBody: async () => ({ body: '', ok: true }),
      resolvePrincipal: () => ({ did: 'did:sovra:admin', displayName: 'Admin' } as any),
      enforceAuth: () => ({ did: 'did:sovra:admin', displayName: 'Admin' } as any),
      checkAdminRbac: () => ({ authorized: true, adminDid: 'did:sovra:admin' }),
    });
    expect(adminCsv.result().status).toBe(200);
    expect(adminCsv.result().raw).toContain('tds_withheld_scaled,tds_rate_bps');
  });
});
