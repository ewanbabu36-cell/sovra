/**
 * @file tests/security/sovra-coin-phase1-gate.test.ts
 * SOVRA COIN — PHASE 1 STOP-SHIP FINANCIAL & MONETARY SECURITY GATE
 *
 * Adversarial + Concurrency Verification (Zero Mocks on Financial Logic):
 * 1. SovraStore.executeTransferAtomic self-transfer rejection & SHA-256 payload mismatch 409 conflict.
 * 2. Settlement state machine: FAILED intents cannot commit/mint, RECONCILIATION_REQUIRED does not falsely COMMIT.
 * 3. Spot orderbook partial-fill + price-improvement fiat conservation (remainingLockedScaled, non-negative locks).
 * 4. Wallet & staking auth/IDOR & getDailyBridgeSov SQLite column + fail-closed check.
 * 5. 15-way concurrency races: faucet claim, store purchase escrow (inventory=1), seeder epoch claim, duplicate refund.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { SovraDatabaseEngine, sovraDb } from '../../scripts/database-engine.ts';
import { SovraStore } from '../../scripts/storage/sovra-store.ts';
import { handleWalletRoutes } from '../../scripts/routes/wallet.routes.ts';
import { handleEconomyRoutes } from '../../scripts/routes/economy.routes.ts';
import { l1ChainSupervisor } from '../../scripts/chain-supervisor.ts';

function seedSqliteUser(sqlite: any, did: string, handle: string, balanceSov: number) {
  const now = Date.now();
  sqlite
    .prepare(
      `INSERT OR REPLACE INTO users (did, handle, display_name, avatar, avatar_bg, balance_sov, device_type, created_at, updated_at)
       VALUES (?, ?, ?, '🪙', '#10b981', ?, 'DESKTOP', ?, ?)`,
    )
    .run(did, handle, handle, balanceSov, now, now);
}

function makeHttpCall(
  handler: (ctx: any) => Promise<boolean>,
  method: string,
  urlPath: string,
  opts: { body?: any; authDid?: string | null; headers?: Record<string, string> } = {},
): Promise<{ status: number; data: any }> {
  return new Promise((resolve) => {
    const req = new http.IncomingMessage(null as any);
    req.method = method;
    req.url = urlPath;
    req.headers = opts.headers || {};
    (req as any).socket = { remoteAddress: '127.0.0.1' };
    if (opts.authDid) {
      (req as any)._resolvedPrincipal = { did: opts.authDid, authMethod: 'ed25519', role: 'USER', displayName: 'Tester' };
    }
    const res = new http.ServerResponse(req);
    let status = 200;
    let raw = '';
    res.writeHead = (s: number) => {
      status = s;
      return res;
    };
    res.end = (chunk?: any) => {
      if (chunk) raw += String(chunk);
      let parsed: any = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = raw;
      }
      resolve({ status, data: parsed });
      return res;
    };

    const url = new URL(urlPath, 'http://127.0.0.1:3001');
    const principalObj = opts.authDid
      ? { did: opts.authDid, authMethod: 'ed25519', role: 'USER', displayName: 'Tester' }
      : null;

    void handler({
      req,
      res,
      url,
      readBoundedBody: async () => ({
        body: opts.body !== undefined ? JSON.stringify(opts.body) : '',
        ok: true,
      }),
      resolvePrincipal: () => principalObj,
      enforceAuth: (_rq: any, rs: http.ServerResponse) => {
        if (!principalObj) {
          rs.writeHead(401, { 'Content-Type': 'application/json' });
          rs.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
          return null;
        }
        return principalObj;
      },
    });
  });
}

async function waitForServer(baseUrl: string, timeoutMs = 25_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/status`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Dev server did not become ready at ${baseUrl} within ${timeoutMs}ms`);
}

describe('SOVRA COIN Phase 1 Gate — Stop-Ship Financial & Monetary Security', () => {
  let tmpDir: string;
  let isolatedEngine: SovraDatabaseEngine;
  let sqliteEngine: any;
  let store: SovraStore;

  let srvProc: ChildProcess | null = null;
  let srvStorageDir: string;
  const SRV_PORT = 31941;
  const SRV_HTTPS_PORT = 31942;
  const SRV_URL = `http://127.0.0.1:${SRV_PORT}`;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-p1-gate-'));
    isolatedEngine = new SovraDatabaseEngine(tmpDir);
    isolatedEngine.load();
    sqliteEngine = isolatedEngine.getSqliteEngine();
    store = new SovraStore({ sqliteEngine });

    // Spawn real HTTP server in an isolated temp storage dir to test live /api/wallet/balance & /stats
    srvStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-p1-srv-'));
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(SRV_PORT),
      HTTPS_PORT: String(SRV_HTTPS_PORT),
      SOVRA_STORAGE_DIR: srvStorageDir,
      SOVRA_THROTTLE_SECRET: 'gate1-test-secret-key-minimum-32-chars!!',
      SOVRA_BENCHMARK_MODE: 'true',
      SOVRA_ALLOW_DNS: 'false',
    };
    delete childEnv.VITEST;
    delete childEnv.VITEST_WORKER_ID;
    srvProc = spawn(process.execPath, ['--experimental-strip-types', 'scripts/dev-server.ts'], {
      cwd: process.cwd(),
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let outBuf = '';
    srvProc.stdout?.on('data', (d) => { outBuf += d.toString(); });
    srvProc.stderr?.on('data', (d) => { outBuf += d.toString(); });
    try {
      await waitForServer(SRV_URL);
    } catch (e: any) {
      throw new Error(`${e?.message || e}\nServer logs:\n${outBuf.slice(-1500)}`);
    }
  }, 40_000);

  afterAll(async () => {
    if (srvProc) {
      try {
        srvProc.kill();
      } catch {}
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
    try {
      fs.rmSync(srvStorageDir, { recursive: true, force: true });
    } catch {}
  });

  it('1.1 SovraStore.executeTransferAtomic rejects self-transfer and prevents coin minting', async () => {
    const rawDb = sqliteEngine.getRawDb();
    const did = 'did:sovra:self_xfer_' + crypto.randomUUID().slice(0, 8);
    seedSqliteUser(rawDb, did, '@self_xfer', 25.0);

    const res = await store.executeTransferAtomic({
      fromDid: did,
      toDid: did,
      amountSov: 10.0,
      idempotencyKey: 'self_' + crypto.randomUUID(),
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/self-transfer/i);

    const row = rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(did) as any;
    expect(Number(row.balance_sov)).toBe(25.0);
  });

  it('1.2 SovraStore.executeTransferAtomic hashes canonical request payload & blocks 409 conflict', async () => {
    const rawDb = sqliteEngine.getRawDb();
    const alice = 'did:sovra:alice_idem_' + crypto.randomUUID().slice(0, 8);
    const bob = 'did:sovra:bob_idem_' + crypto.randomUUID().slice(0, 8);
    const charlie = 'did:sovra:charlie_idem_' + crypto.randomUUID().slice(0, 8);
    seedSqliteUser(rawDb, alice, '@alice_i', 100.0);
    seedSqliteUser(rawDb, bob, '@bob_i', 0.0);
    seedSqliteUser(rawDb, charlie, '@charlie_i', 0.0);

    const key = 'idem_hash_' + crypto.randomUUID();
    const first = await store.executeTransferAtomic({
      fromDid: alice,
      toDid: bob,
      amountSov: 10.0,
      idempotencyKey: key,
    });
    expect(first.ok).toBe(true);

    // Payload hash in financial_idempotency_keys must NOT equal txId (must be 64-char SHA-256 hex)
    const keyRow = rawDb.prepare('SELECT payload_hash, tx_id FROM financial_idempotency_keys WHERE idempotency_key = ?').get(key) as any;
    expect(keyRow.payload_hash).not.toBe(keyRow.tx_id);
    expect(keyRow.payload_hash).toMatch(/^[0-9a-f]{64}$/);

    // Same key + exact same payload -> safe replay
    const replay = await store.executeTransferAtomic({
      fromDid: alice,
      toDid: bob,
      amountSov: 10.0,
      idempotencyKey: key,
    });
    expect(replay.ok).toBe(true);
    expect(replay.isReplay).toBe(true);

    // Same key + different amount -> conflict
    const diffAmt = await store.executeTransferAtomic({
      fromDid: alice,
      toDid: bob,
      amountSov: 25.0,
      idempotencyKey: key,
    });
    expect(diffAmt.ok).toBe(false);
    expect(diffAmt.isConflict).toBe(true);

    // Same key + different recipient -> conflict
    const diffRecip = await store.executeTransferAtomic({
      fromDid: alice,
      toDid: charlie,
      amountSov: 10.0,
      idempotencyKey: key,
    });
    expect(diffRecip.ok).toBe(false);
    expect(diffRecip.isConflict).toBe(true);

    expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(alice) as any).balance_sov)).toBe(90.0);
    expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(bob) as any).balance_sov)).toBe(10.0);
    expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(charlie) as any).balance_sov)).toBe(0.0);
  });

  it('2.1 commitSettlementIntent rejects terminal FAILED intents and prevents phantom credit', async () => {
    const rawDb = sqliteEngine.getRawDb();
    const sender = 'did:sovra:fail_s_' + crypto.randomUUID().slice(0, 8);
    const recip = 'did:sovra:fail_r_' + crypto.randomUUID().slice(0, 8);
    seedSqliteUser(rawDb, sender, '@fails', 50.0);
    seedSqliteUser(rawDb, recip, '@failr', 0.0);

    const reserved = sqliteEngine.createSettlementIntent({
      idempotencyKey: 'intent_fail_' + crypto.randomUUID(),
      senderDid: sender,
      recipientDid: recip,
      amountSov: 20.0,
      feeSov: 0.0,
    });
    expect(reserved.ok).toBe(true);
    const intentId = reserved.intent.id;

    // Sender refunded back to 50.0, state transitions to FAILED
    const refunded = sqliteEngine.failAndRefundSettlementIntent({
      intentId,
      errorReason: 'L1 rejected',
    });
    expect(refunded.ok).toBe(true);
    expect(refunded.refunded).toBe(true);

    // Duplicate refund must NOT refund twice
    const dupRefund = sqliteEngine.failAndRefundSettlementIntent({
      intentId,
      errorReason: 'L1 rejected again',
    });
    expect(dupRefund.refunded).toBe(false);

    // Attempting to commit a FAILED settlement intent directly & through SovraStore MUST fail
    const badSqlCommit = sqliteEngine.commitSettlementIntent({ intentId, l1TxHash: '0xbad', l1BlockHeight: 1 });
    expect(badSqlCommit.ok).toBe(false);
    expect(badSqlCommit.error).toMatch(/FAILED/i);

    const badStoreCommit = await store.commitSettlementIntent({ intentId, l1TxHash: '0xbad', l1BlockHeight: 1 });
    expect(badStoreCommit.ok).toBe(false);

    expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(sender) as any).balance_sov)).toBe(50.0);
    expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(recip) as any).balance_sov)).toBe(0.0);
  });

  it('2.2 Non-strict L1-offline transfer stays RECONCILIATION_REQUIRED in SQLite without false COMMITTED status', async () => {
    const rawDb = (sovraDb as any).getSqliteEngine().getRawDb();
    const sender = 'did:sovra:recon_s_' + crypto.randomUUID().slice(0, 8);
    const recip = 'did:sovra:recon_r_' + crypto.randomUUID().slice(0, 8);
    seedSqliteUser(rawDb, sender, '@recons', 100.0);
    seedSqliteUser(rawDb, recip, '@reconr', 0.0);
    (sovraDb as any).db.users.push({ did: sender, handle: '@recons', balanceSov: 100.0 });
    (sovraDb as any).db.users.push({ did: recip, handle: '@reconr', balanceSov: 0.0 });

    const spyReady = vi.spyOn(l1ChainSupervisor, 'ensureReady').mockResolvedValue(false);
    try {
      const transferRes = await makeHttpCall(handleWalletRoutes, 'POST', '/api/wallet/transfer', {
        authDid: sender,
        body: {
          recipientDid: recip,
          amount: 15.0,
          idempotencyKey: 'recon_' + crypto.randomUUID(),
        },
      });
      expect(transferRes.status).toBe(200);
      expect(transferRes.data.state).toBe('RECONCILIATION_REQUIRED');
      const intent = (sovraDb as any).getSqliteEngine().getSettlementIntent(transferRes.data.txId);
      expect(intent.state).toBe('RECONCILIATION_REQUIRED');
      // Sender deducted into escrow, recipient waits for relayer L1 commit
      expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(sender) as any).balance_sov)).toBe(85.0);
      expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(recip) as any).balance_sov)).toBe(0.0);
    } finally {
      spyReady.mockRestore();
    }
  });

  it('3.1 Orderbook market-buy partial fill & limit price-improvement preserve exact fiat lock conservation', () => {
    const sellerDid = 'did:sovra:tr_seller_' + crypto.randomUUID().slice(0, 6);
    const buyerDid = 'did:sovra:tr_buyer_' + crypto.randomUUID().slice(0, 6);
    isolatedEngine.registerUser({ did: sellerDid, handle: '@tr_s_' + Date.now(), displayName: 'Seller' } as any);
    isolatedEngine.registerUser({ did: buyerDid, handle: '@tr_b_' + Date.now(), displayName: 'Buyer' } as any);

    const seller = isolatedEngine.ensureUserFinancialAccounts(sellerDid)!;
    const buyer = isolatedEngine.ensureUserFinancialAccounts(buyerDid)!;
    // Give seller 5 SOV, give buyer ₹200.00 (2,000,000 scaled) and flush to store before matching
    seller.balanceUsov = '5000000';
    seller.balanceSov = 5.0;
    seller.fiatBalanceScaled = '0';
    seller.fiatLockedScaled = '0';
    buyer.balanceUsov = '0';
    buyer.balanceSov = 0;
    buyer.fiatBalanceScaled = '2000000';
    buyer.fiatLockedScaled = '0';
    isolatedEngine.save(true);

    // Seller lists 5 SOV @ ₹10.00 (100_000 scaled)
    const askRes = isolatedEngine.placeTradingOrder({
      userDid: sellerDid,
      side: 'sell',
      orderType: 'limit',
      quantityUsov: 5_000_000n,
      priceScaled: 100_000n,
    });
    expect(askRes.ok).toBe(true);

    // Buyer submits market buy for 10 SOV (locks 10 * 10 + 0.2% fee = ₹100.20 = 1,002,000 scaled).
    // Only 5 SOV fills (spends 50 + 0.1 = ₹50.10 = 501,000 scaled); remaining ₹50.10 must unlock cleanly!
    const buyRes = isolatedEngine.placeTradingOrder({
      userDid: buyerDid,
      side: 'buy',
      orderType: 'market',
      quantityUsov: 10_000_000n,
    });
    expect(buyRes.ok).toBe(true);
    expect(buyRes.fillsCount).toBe(1);

    // Must unlock exact remaining 501,000, NOT full 1,002,000!
    expect(BigInt(buyer.fiatLockedScaled || '0')).toBe(0n);
    expect(BigInt(buyer.fiatBalanceScaled || '0')).toBe(1_499_000n); // ₹200.00 - ₹50.10 = ₹149.90
    expect(BigInt(buyer.balanceUsov || '0')).toBe(5_000_000n);
    expect(BigInt(seller.lockedUsov || '0')).toBe(0n);

    // Test limit buy price improvement + partial cancel:
    seller.balanceUsov = '4000000'; // 4 SOV
    isolatedEngine.save(true);
    const ask2 = isolatedEngine.placeTradingOrder({
      userDid: sellerDid,
      side: 'sell',
      orderType: 'limit',
      quantityUsov: 2_000_000n,
      priceScaled: 80_000n, // ₹8.00
    });
    expect(ask2.ok).toBe(true);

    // Buyer places limit buy for 4 SOV @ ₹10.00 (locks 4*10 + 0.2% = ₹40.08 = 400,800 scaled)
    // Matches 2 SOV @ ₹8.00 (spends 16 + 0.032 = ₹16.032 = 160,320 scaled). Leaves 240,480 in remainingLockedScaled.
    const limBuy = isolatedEngine.placeTradingOrder({
      userDid: buyerDid,
      side: 'buy',
      orderType: 'limit',
      quantityUsov: 4_000_000n,
      priceScaled: 100_000n,
    });
    expect(limBuy.ok).toBe(true);
    expect(limBuy.order?.remainingLockedScaled).toBe('240480');
    expect(BigInt(buyer.fiatLockedScaled || '0')).toBe(240_480n);

    // Cancel remaining limit buy -> unlocks exact 240,480 scaled so buyer.fiatLockedScaled returns to 0
    const cancelRes = isolatedEngine.cancelTradingOrder(limBuy.order!.orderId, buyerDid);
    expect(cancelRes.ok).toBe(true);
    expect(cancelRes.refundedFiatScaled).toBe('240480');
    expect(BigInt(buyer.fiatLockedScaled || '0')).toBe(0n);
    expect(BigInt(buyer.fiatBalanceScaled || '0')).toBe(1_499_000n - 160_320n);
  });

  it('4.1 Unauthenticated /staking/mature returns 401 and ignores client asOfTimestampMs', async () => {
    const rawDb = (sovraDb as any).getSqliteEngine().getRawDb();
    const staker = 'did:sovra:staker_p1_' + crypto.randomUUID().slice(0, 6);
    seedSqliteUser(rawDb, staker, '@stakerp1', 100.0);
    (sovraDb as any).db.users.push({ did: staker, handle: '@stakerp1', balanceSov: 100.0 });
    (sovraDb as any).db.unbonding_queue = (sovraDb as any).db.unbonding_queue || [];
    (sovraDb as any).db.unbonding_queue.push({
      id: 'unbond_future_gate1',
      ownerDid: staker,
      target: 'sovra1val0001',
      poolKind: 'delegation',
      amountSov: 40,
      createdAt: Date.now(),
      completionTime: Date.now() + 14 * 86400_000,
    });

    // Unauthenticated rejected 401
    const unauth = await makeHttpCall(handleEconomyRoutes, 'POST', '/api/blockchain/staking/mature', {
      authDid: null,
      body: { asOfTimestampMs: Date.now() + 90 * 86400_000 },
    });
    expect(unauth.status).toBe(401);

    // Authenticated user sending forged future asOfTimestampMs is ignored -> 0 released!
    const warped = await makeHttpCall(handleEconomyRoutes, 'POST', '/api/blockchain/staking/mature', {
      authDid: staker,
      body: { asOfTimestampMs: Date.now() + 90 * 86400_000 },
    });
    expect(warped.status).toBe(200);
    expect(warped.data.releasedCount).toBe(0);
    expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(staker) as any).balance_sov)).toBe(100.0);
  });

  it('4.2 Live /api/wallet/balance & /stats enforce 401 unauth, 403 IDOR, and 0.0 zero balance', async () => {
    const unauthBal = await fetch(`${SRV_URL}/api/wallet/balance`);
    expect(unauthBal.status).toBe(401);
    const unauthStats = await fetch(`${SRV_URL}/api/wallet/stats`);
    expect(unauthStats.status).toBe(401);

    // Register two distinct users on the real live server
    const u1Res = await fetch(`${SRV_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'gate1_u1_' + Date.now(), displayName: 'Gate U1', password: 'Password123!' }),
    });
    const u1 = await u1Res.json();
    const u2Res = await fetch(`${SRV_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'gate1_u2_' + Date.now(), displayName: 'Gate U2', password: 'Password123!' }),
    });
    const u2 = await u2Res.json();
    expect(u1.ok).toBe(true);
    expect(u2.ok).toBe(true);

    // Own balance is strictly 0.0 (never phantom 500.0)
    const ownBalRes = await fetch(`${SRV_URL}/api/wallet/balance`, {
      headers: { Authorization: `Bearer ${u1.sessionToken}` },
    });
    expect(ownBalRes.status).toBe(200);
    const ownBal = await ownBalRes.json();
    expect(ownBal.balance).toBe(0);

    // IDOR cross-user inspection blocked with 403
    const idorBalRes = await fetch(`${SRV_URL}/api/wallet/balance?did=${encodeURIComponent(u2.user.did)}`, {
      headers: { Authorization: `Bearer ${u1.sessionToken}` },
    });
    expect(idorBalRes.status).toBe(403);

    const idorStatsRes = await fetch(`${SRV_URL}/api/wallet/stats?did=${encodeURIComponent(u2.user.did)}`, {
      headers: { Authorization: `Bearer ${u1.sessionToken}` },
    });
    expect(idorStatsRes.status).toBe(403);
  });

  it('4.3 SovraStore.getDailyBridgeSov sums real amount column and fails closed on SQL error', async () => {
    const rawDb = sqliteEngine.getRawDb();
    const bridger = 'did:sovra:bridger_' + crypto.randomUUID().slice(0, 6);
    const now = Date.now();
    rawDb.prepare(
      `INSERT INTO bridge_transfers (id, tx_hash, sender_address, sender_did, target_chain, target_address, amount, source_asset, destination_asset, status, created_at)
       VALUES (?, '0xhash1', ?, ?, 'ethereum', '0xabc', ?, 'SOV', 'wSOV', 'COMPLETED', ?)`,
    ).run('br_1_' + now, bridger, bridger, '9999.5', now);
    rawDb.prepare(
      `INSERT INTO bridge_transfers (id, tx_hash, sender_address, sender_did, target_chain, target_address, amount, source_asset, destination_asset, status, created_at)
       VALUES (?, '0xhash2', ?, ?, 'ethereum', '0xabc', ?, 'SOV', 'wSOV', 'FAILED', ?)`,
    ).run('br_2_' + now, bridger, bridger, '5000', now);

    const daily = await store.getDailyBridgeSov(bridger);
    expect(daily).toBe(9999.5); // Includes COMPLETED, ignores FAILED

    // Fail-closed test: corrupt SQLite handle throws rather than silently returning 0
    const brokenStore = new SovraStore({ sqliteEngine: { getRawDb: () => ({ prepare: () => { throw new Error('disk io error'); } }) } });
    await expect(brokenStore.getDailyBridgeSov(bridger)).rejects.toThrow(/disk io error/i);
  });

  it('5.1 15-way concurrent race on faucet claims allows only 1 claim per 24h window', async () => {
    const rawDb = (sovraDb as any).getSqliteEngine().getRawDb();
    const userDid = 'did:sovra:faucet_race_' + crypto.randomUUID().slice(0, 8);
    seedSqliteUser(rawDb, userDid, '@faucet_race', 0.0);
    (sovraDb as any).db.users.push({ did: userDid, handle: '@faucet_race', balanceSov: 0.0 });
    const sqEng = (sovraDb as any).getSqliteEngine();
    sqEng.getUsageAccumulator(userDid);
    rawDb.prepare(`
      INSERT OR REPLACE INTO user_usage_accumulators
      (user_did, epoch_window, verified_seconds, attestation_ref, last_heartbeat_at, session_nonce_hash, heartbeat_count, total_claimed_usov, updated_at)
      VALUES (?, ?, 86400, 'test_attest_ref_ok', ?, 'race_nonce_hash', 288, '0', ?)
    `).run(userDid, new Date().toISOString().slice(0, 10), Date.now(), Date.now());

    const attempts = await Promise.all(
      Array.from({ length: 15 }, () =>
        makeHttpCall(handleWalletRoutes, 'POST', '/api/wallet/faucet/claim', {
          authDid: userDid,
          body: { amount: 10.0 },
        }),
      ),
    );
    const successes = attempts.filter((r) => r.status === 200);
    const throttled = attempts.filter((r) => r.status === 429);
    expect(successes.length).toBe(1);
    expect(throttled.length).toBe(14);
    expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(userDid) as any).balance_sov)).toBe(10.0);
  });

  it('5.2 15-way concurrent store escrow orders on inventory_count=1 never oversells', async () => {
    const rawDb = sqliteEngine.getRawDb();
    const sellerDid = 'did:sovra:store_s_' + crypto.randomUUID().slice(0, 6);
    const buyerDid = 'did:sovra:store_b_' + crypto.randomUUID().slice(0, 6);
    const prodId = 'prod_race_' + crypto.randomUUID().slice(0, 8);
    seedSqliteUser(rawDb, sellerDid, '@stores', 0.0);
    seedSqliteUser(rawDb, buyerDid, '@storeb', 500.0);

    rawDb
      .prepare(
        `INSERT INTO store_products (id, channel_id, creator_did, title, description, price_sov, inventory_count, status, created_at)
         VALUES (?, 'ch-alpha', ?, 'Limited Relic', '1 of 1', 10.0, 1, 'ACTIVE', ?)`,
      )
      .run(prodId, sellerDid, Date.now());

    const results = await Promise.all(
      Array.from({ length: 15 }, () =>
        Promise.resolve().then(() =>
          sqliteEngine.createStoreOrderWithEscrow({
            buyerDid,
            productId: prodId,
          }),
        ),
      ),
    );
    const okOrders = results.filter((r) => r.ok);
    expect(okOrders.length).toBe(1);

    const invRow = rawDb.prepare('SELECT inventory_count FROM store_products WHERE id = ?').get(prodId) as any;
    expect(Number(invRow.inventory_count)).toBe(0);

    const buyerRow = rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(buyerDid) as any;
    expect(Number(buyerRow.balance_sov)).toBe(490.0);
  });

  it('5.3 15-way concurrent seeder claim-epoch prevents duplicate emissions per epochId', async () => {
    const rawDb = (sovraDb as any).getSqliteEngine().getRawDb();
    const seederDid = 'did:sovra:seed_race_' + crypto.randomUUID().slice(0, 6);
    seedSqliteUser(rawDb, seederDid, '@seed_race', 200.0);
    (sovraDb as any).db.users.push({ did: seederDid, handle: '@seed_race', balanceSov: 200.0 });

    const bondRes = await makeHttpCall(handleEconomyRoutes, 'POST', '/api/economy/seeder/bond', {
      authDid: seederDid,
      body: { amountSov: 100.0, storageCapacityGb: 10 },
    });
    expect(bondRes.status).toBe(200);

    const epochId = 'epoch_race_' + crypto.randomUUID().slice(0, 8);
    const claims = await Promise.all(
      Array.from({ length: 15 }, () =>
        makeHttpCall(handleEconomyRoutes, 'POST', '/api/economy/seeder/claim-epoch', {
          authDid: seederDid,
          body: { epochId, storageCapacityGb: 10, rewardSov: 10 },
        }),
      ),
    );
    const okClaims = claims.filter((c) => c.status === 200);
    const conflicts = claims.filter((c) => c.status === 409);
    expect(okClaims.length).toBe(1);
    expect(conflicts.length).toBe(14);
    expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(seederDid) as any).balance_sov)).toBe(110.0);
  });

  it('5.4 refundQuadraticEscrow rejects duplicate refunds and syncs SQLite atomically', () => {
    const rawDb = sqliteEngine.getRawDb();
    const creatorDid = 'did:sovra:qf_c_' + crypto.randomUUID().slice(0, 6);
    const backerDid = 'did:sovra:qf_b_' + crypto.randomUUID().slice(0, 6);
    seedSqliteUser(rawDb, creatorDid, '@qfc', 0.0);
    seedSqliteUser(rawDb, backerDid, '@qfb', 100.0);
    (isolatedEngine as any).db.users.push({ did: creatorDid, handle: '@qfc', balance_sov: 0.0, balanceSov: 0.0 });
    (isolatedEngine as any).db.users.push({ did: backerDid, handle: '@qfb', balance_sov: 100.0, balanceSov: 100.0 });

    if (!Array.isArray((isolatedEngine as any).db.quadratic_escrows)) {
      (isolatedEngine as any).db.quadratic_escrows = [];
    }
    const campId = 'camp_race_' + crypto.randomUUID().slice(0, 6);
    (isolatedEngine as any).db.quadratic_escrows.push({
      campaignId: campId,
      creatorDid,
      title: 'Test Grants',
      goalAmountSov: 50,
      pledgedAmountSov: 0,
      quadraticMatchSov: 0,
      contributorsCount: 0,
      status: 'ACTIVE',
      pledges: [],
      milestones: [],
      createdAt: Date.now(),
    });

    const pRes = isolatedEngine.pledgeQuadraticEscrow(campId, backerDid, 30.0);
    expect(pRes.ok).toBe(true);
    expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(backerDid) as any).balance_sov)).toBe(70.0);

    const r1 = isolatedEngine.refundQuadraticEscrow(campId);
    expect(r1.ok).toBe(true);
    expect(r1.totalRefundedSov).toBe(30.0);
    expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(backerDid) as any).balance_sov)).toBe(100.0);

    // Second refund attempt must fail cleanly
    const r2 = isolatedEngine.refundQuadraticEscrow(campId);
    expect(r2.ok).toBe(false);
    expect(r2.error).toMatch(/duplicate refund blocked|already terminal/i);
    expect(Number((rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(backerDid) as any).balance_sov)).toBe(100.0);
  });
});
