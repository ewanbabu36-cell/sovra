import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';

interface CheckResult {
  id: string;
  name: string;
  status: 'PASS' | 'FAIL';
  durationMs: number;
  evidence: Record<string, unknown>;
}

const results: CheckResult[] = [];
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-fin10-'));
const port = 3987;
const baseUrl = `http://127.0.0.1:${port}`;

async function apiReq(
  method: string,
  reqPath: string,
  token?: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const headers: Record<string, string> = {
      'x-sovra-test-fixture': 'true',
      ...extraHeaders,
    };
    if (token) headers['authorization'] = `Bearer ${token}`;
    if (payload !== undefined) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(Buffer.byteLength(payload));
    }
    const req = http.request(`${baseUrl}${reqPath}`, { method, headers }, (res) => {
      let raw = '';
      res.on('data', (d) => (raw += d));
      res.on('end', () => {
        let json: any = {};
        try {
          json = JSON.parse(raw || '{}');
        } catch {
          json = { raw };
        }
        resolve({ status: res.statusCode || 0, json });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

async function registerUser(tag: string) {
  const res = await apiReq('POST', '/api/user/register', undefined, {
    handle: `fin_${tag}_${crypto.randomBytes(3).toString('hex')}`,
    displayName: `Fin User ${tag}`,
    password: `Str0ng!FinPass_${tag}_99`,
    acceptTerms: true,
    termsVersion: '2026-12-07',
    privacyVersion: '2026-12-07',
  });
  if (res.status !== 200 || !res.json?.user?.did || !res.json?.sessionToken) {
    throw new Error(`Register failed (${res.status}): ${JSON.stringify(res.json)}`);
  }
  return { did: res.json.user.did as string, token: res.json.sessionToken as string };
}

function assertCheck(condition: boolean, msg: string) {
  if (!condition) throw new Error(msg);
}

async function run() {
  const child = spawn(process.execPath, ['scripts/dev-server.ts'], {
    cwd: 'D:\\Sovra',
    env: {
      ...process.env,
      PORT: String(port),
      HTTPS_PORT: '0',
      SOVRA_STORAGE_DIR: tmpDir,
      NODE_ENV: 'test',
      SOVRA_FORCE_SERVER: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => (logs += d.toString()));
  child.stderr.on('data', (d) => (logs += d.toString()));

  try {
    const deadline = Date.now() + 25_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`dev-server exited early: ${logs}`);
      try {
        const st = await apiReq('GET', '/api/status');
        if (st.status === 200) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assertCheck(ready, 'dev-server did not become ready');

    // FIN-01: Simultaneous Double-Spend Race (15 concurrent 25 SOV transfers from 50 SOV balance)
    {
      const t0 = Date.now();
      const alice = await registerUser('alice');
      const bob = await registerUser('bob');

      const faucet = await apiReq('POST', '/api/wallet/faucet/claim', alice.token, { amount: 50 });
      assertCheck(faucet.status === 200, `Faucet claim failed: ${JSON.stringify(faucet.json)}`);

      const races = await Promise.all(
        Array.from({ length: 15 }, (_, idx) =>
          apiReq('POST', '/api/wallet/transfer', alice.token, {
            recipientDid: bob.did,
            amount: 25,
            idempotencyKey: `race-${idx}-${crypto.randomUUID()}`,
          }),
        ),
      );
      const succeeded = races.filter((r) => r.status === 200 && r.json.ok);
      const rejected = races.filter((r) => r.status >= 400);

      const aliceBal = await apiReq('GET', '/api/wallet/balance', alice.token);
      const bobBal = await apiReq('GET', '/api/wallet/balance', bob.token);
      const a = Number(aliceBal.json.balanceSov);
      const b = Number(bobBal.json.balanceSov);

      const sqlitePath = path.join(tmpDir, 'sovra-social.sqlite');
      const inspectDb = new DatabaseSync(sqlitePath, { readOnly: true });
      const escrowRow = inspectDb.prepare("SELECT COALESCE(SUM(amount_sov), 0) AS total FROM financial_settlement_intents WHERE sender_did = ? AND state IN ('RESERVED','SUBMITTED','RECONCILIATION_REQUIRED')").get(alice.did) as { total: number };
      const committedRow = inspectDb.prepare("SELECT COALESCE(SUM(amount_sov), 0) AS total FROM financial_settlement_intents WHERE sender_did = ? AND state = 'COMMITTED'").get(alice.did) as { total: number };
      inspectDb.close();

      // Test fail-closed L1 requirement refunds immediately with 503 when L1 is offline
      const fundedFail = await registerUser('strict_l1');
      await apiReq('POST', '/api/wallet/faucet/claim', fundedFail.token, { amount: 25 });
      const strictTx = await apiReq('POST', '/api/wallet/transfer', fundedFail.token, {
        recipientDid: bob.did,
        amount: 10,
        idempotencyKey: `strict-${crypto.randomUUID()}`,
      }, { 'x-require-l1-settlement': 'true' });
      const balAfterStrictFail = Number((await apiReq('GET', '/api/wallet/balance', fundedFail.token)).json.balanceSov);

      const ok =
        succeeded.length === 2 &&
        rejected.length === 13 &&
        a === 0 &&
        b === committedRow.total &&
        a + b + escrowRow.total === 50 &&
        strictTx.status === 503 &&
        strictTx.json.state === 'FAILED' &&
        balAfterStrictFail === 25;

      results.push({
        id: 'FIN-01',
        name: '15-Way Concurrent Double-Spend Race, Escrow Conservation & Strict L1 Rollback',
        status: ok ? 'PASS' : 'FAIL',
        durationMs: Date.now() - t0,
        evidence: {
          faucetGrantSov: 50,
          concurrentAttempts: 15,
          attemptAmountSov: 25,
          succeededCount: succeeded.length,
          rejectedCount: rejected.length,
          aliceAfterSov: a,
          bobCommittedSov: b,
          escrowPendingReconciliationSov: escrowRow.total,
          totalConservedSov: a + b + escrowRow.total,
          strictL1OfflineStatus: strictTx.status,
          strictL1RollbackRestoredSov: balAfterStrictFail,
        },
      });
    }

    // FIN-02: Idempotency Replay & Conflicting Parameter Conflict (409)
    {
      const t0 = Date.now();
      const sender = await registerUser('idem_s');
      const recv1 = await registerUser('idem_r1');
      const recv2 = await registerUser('idem_r2');

      await apiReq('POST', '/api/wallet/faucet/claim', sender.token, { amount: 50 });
      const key = crypto.randomUUID();
      const first = await apiReq('POST', '/api/wallet/transfer', sender.token, {
        recipientDid: recv1.did,
        amount: 10,
        idempotencyKey: key,
      });
      const replay = await apiReq('POST', '/api/wallet/transfer', sender.token, {
        recipientDid: recv1.did,
        amount: 10,
        idempotencyKey: key,
      });
      const conflict = await apiReq('POST', '/api/wallet/transfer', sender.token, {
        recipientDid: recv2.did,
        amount: 15,
        idempotencyKey: key,
      });

      const balS = Number((await apiReq('GET', '/api/wallet/balance', sender.token)).json.balanceSov);
      const balR1 = Number((await apiReq('GET', '/api/wallet/balance', recv1.token)).json.balanceSov);
      const balR2 = Number((await apiReq('GET', '/api/wallet/balance', recv2.token)).json.balanceSov);

      const inspectIdemDb = new DatabaseSync(path.join(tmpDir, 'sovra-social.sqlite'), { readOnly: true });
      const idemIntent = inspectIdemDb.prepare("SELECT state, amount_sov FROM financial_settlement_intents WHERE idempotency_key = ?").get(key) as { state: string; amount_sov: number } | undefined;
      inspectIdemDb.close();
      const settledOrReserved = idemIntent ? idemIntent.amount_sov : 0;

      const ok =
        first.status === 200 &&
        replay.status === 200 &&
        Boolean(replay.json.isReplay) &&
        conflict.status === 409 &&
        balS === 40 &&
        balR2 === 0 &&
        balS + balR1 + (idemIntent?.state === 'COMMITTED' ? 0 : settledOrReserved) === 50;

      results.push({
        id: 'FIN-02',
        name: 'Idempotency Exact Replay & Conflicting Payload Rejection (409)',
        status: ok ? 'PASS' : 'FAIL',
        durationMs: Date.now() - t0,
        evidence: {
          firstStatus: first.status,
          replayStatus: replay.status,
          replayFlag: replay.json.isReplay,
          conflictStatus: conflict.status,
          intentState: idemIntent?.state,
          escrowReservedSov: settledOrReserved,
          balancesAfter: { sender: balS, recv1: balR1, recv2: balR2 },
        },
      });
    }

    // FIN-03: Malformed / Negative / Self-Transfer / Insufficient Funds Zero-Delta Checks
    {
      const t0 = Date.now();
      const u1 = await registerUser('neg1');
      const u2 = await registerUser('neg2');
      await apiReq('POST', '/api/wallet/faucet/claim', u1.token, { amount: 30 });

      const neg = await apiReq('POST', '/api/wallet/transfer', u1.token, { recipientDid: u2.did, amount: -5 });
      const zero = await apiReq('POST', '/api/wallet/transfer', u1.token, { recipientDid: u2.did, amount: 0 });
      const selfTx = await apiReq('POST', '/api/wallet/transfer', u1.token, { recipientDid: u1.did, amount: 5 });
      const over = await apiReq('POST', '/api/wallet/transfer', u1.token, { recipientDid: u2.did, amount: 999 });

      const b1 = Number((await apiReq('GET', '/api/wallet/balance', u1.token)).json.balanceSov);
      const b2 = Number((await apiReq('GET', '/api/wallet/balance', u2.token)).json.balanceSov);

      const ok =
        neg.status === 400 &&
        zero.status === 400 &&
        selfTx.status === 400 &&
        over.status >= 400 &&
        b1 === 30 &&
        b2 === 0;

      results.push({
        id: 'FIN-03',
        name: 'Negative/Zero/Self-Transfer & Insufficient-Balance Zero-Delta Guard',
        status: ok ? 'PASS' : 'FAIL',
        durationMs: Date.now() - t0,
        evidence: {
          negativeStatus: neg.status,
          zeroStatus: zero.status,
          selfTransferStatus: selfTx.status,
          overdraftStatus: over.status,
          u1AfterSov: b1,
          u2AfterSov: b2,
        },
      });
    }

    // FIN-04: Orderbook Limit/Partial Fill + Cancel Conservation + Conflicting Nonce
    {
      const t0 = Date.now();
      const seller = await registerUser('tr_seller');
      const buyer = await registerUser('tr_buyer');

      await apiReq('POST', '/api/wallet/faucet/claim', seller.token, { amount: 20 });
      const depB = await apiReq('POST', '/api/trading/fiat/deposit', buyer.token, { amount: 5000, isDemo: true });
      assertCheck(depB.status === 200, `Buyer deposit failed: ${JSON.stringify(depB.json)}`);

      const sellNonce = crypto.randomUUID();
      const sellOrder = await apiReq('POST', '/api/trading/order', seller.token, {
        side: 'sell',
        orderType: 'limit',
        quantity: '10',
        price: '100',
        clientNonce: sellNonce,
        isDemo: true,
      });
      assertCheck(sellOrder.status === 200 && sellOrder.json.ok, `Sell order failed: ${JSON.stringify(sellOrder.json)}`);

      const buyConflict = await apiReq('POST', '/api/trading/order', seller.token, {
        side: 'sell',
        orderType: 'limit',
        quantity: '12',
        price: '105',
        clientNonce: sellNonce,
        isDemo: true,
      });

      const partialBuy = await apiReq('POST', '/api/trading/order', buyer.token, {
        side: 'buy',
        orderType: 'limit',
        quantity: '4',
        price: '100',
        clientNonce: crypto.randomUUID(),
        isDemo: true,
      });

      const cancelRem = await apiReq('POST', '/api/trading/order/cancel', seller.token, {
        orderId: sellOrder.json.order.orderId,
      });

      const sellerWallet = (await apiReq('GET', '/api/trading/wallet', seller.token)).json.wallet;
      const buyerWallet = (await apiReq('GET', '/api/trading/wallet', buyer.token)).json.wallet;

      const totalSellerUsov = BigInt(sellerWallet.totalUsov);
      const totalBuyerUsov = BigInt(buyerWallet.totalUsov);
      const totalUsov = totalSellerUsov + totalBuyerUsov;
      const locksClean = BigInt(sellerWallet.lockedUsov) === 0n && BigInt(buyerWallet.lockedFiatScaled) === 0n;

      const ok =
        buyConflict.status === 409 &&
        partialBuy.status === 200 &&
        partialBuy.json.fillsCount >= 1 &&
        cancelRem.status === 200 &&
        sellerWallet.isInvariantValid &&
        buyerWallet.isInvariantValid &&
        locksClean &&
        totalUsov === 20_000_000n;

      results.push({
        id: 'FIN-04',
        name: 'Spot Orderbook Partial Match, Lock Release & Idempotency Conflict',
        status: ok ? 'PASS' : 'FAIL',
        durationMs: Date.now() - t0,
        evidence: {
          orderConflictStatus: buyConflict.status,
          partialFillCount: partialBuy.json.fillsCount,
          cancelStatus: cancelRem.status,
          sellerWallet,
          buyerWallet,
          conservedTotalUsov: totalUsov.toString(),
        },
      });
    }

    // FIN-05: AuthZ, IDOR, Unauthorized Minting & Non-Demo Live Trading Fail-Closed
    {
      const t0 = Date.now();
      const victim = await registerUser('victim');
      const attacker = await registerUser('attacker');
      await apiReq('POST', '/api/wallet/faucet/claim', victim.token, { amount: 25 });

      const unauthTransfer = await apiReq('POST', '/api/wallet/transfer', undefined, {
        senderDid: victim.did,
        recipientDid: attacker.did,
        amount: 10,
      });
      const idorTransfer = await apiReq('POST', '/api/wallet/transfer', attacker.token, {
        senderDid: victim.did,
        recipientDid: attacker.did,
        amount: 10,
      });
      const idorBalance = await apiReq('GET', `/api/wallet/balance?did=${encodeURIComponent(victim.did)}`, attacker.token);
      const unauthMature = await apiReq('POST', '/api/blockchain/staking/mature', undefined, { asOfTimestampMs: Date.now() + 999999999 });
      const liveTradingGate = await apiReq('POST', '/api/trading/order', attacker.token, {
        side: 'buy',
        orderType: 'limit',
        quantity: '1',
        price: '100',
        isDemo: false,
      });

      const ok =
        unauthTransfer.status === 401 &&
        idorTransfer.status === 403 &&
        idorBalance.status === 403 &&
        unauthMature.status === 401 &&
        liveTradingGate.status === 403 &&
        liveTradingGate.json.code === 'ERR_FIAT_GATEWAY_DISABLED';

      results.push({
        id: 'FIN-05',
        name: 'AuthZ/IDOR Isolation, Unauth Mint/Mature Block & Live Fiat Fail-Closed',
        status: ok ? 'PASS' : 'FAIL',
        durationMs: Date.now() - t0,
        evidence: {
          unauthTransferStatus: unauthTransfer.status,
          idorTransferStatus: idorTransfer.status,
          idorBalanceStatus: idorBalance.status,
          unauthMatureStatus: unauthMature.status,
          liveOrderFailClosed: { status: liveTradingGate.status, code: liveTradingGate.json.code },
        },
      });
    }

    // FIN-06: Direct SQLite Double-Entry Ledger & Negative-Balance Invariant Scan
    {
      const t0 = Date.now();
      const sqlitePath = path.join(tmpDir, 'sovra-social.sqlite');
      const db = new DatabaseSync(sqlitePath, { readOnly: true });
      const negUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users WHERE balance_sov < 0').get() as { cnt: number };
      const sumBalances = db.prepare('SELECT COALESCE(SUM(balance_sov), 0) AS total FROM users').get() as { total: number };
      const intentStates = db.prepare('SELECT state, COUNT(*) AS cnt FROM financial_settlement_intents GROUP BY state').all();
      const badFailedIntents = db.prepare("SELECT COUNT(*) AS cnt FROM financial_settlement_intents WHERE state = 'FAILED' AND idempotency_key IS NOT NULL AND idempotency_key IN (SELECT idempotency_key FROM token_transfers WHERE idempotency_key IS NOT NULL)").get() as { cnt: number };
      const faucetSum = db.prepare("SELECT COALESCE(SUM(amount_sov), 0) AS total FROM token_transfers WHERE tx_type = 'FAUCET_CLAIM'").get() as { total: number };
      const escrowPendingRow = db.prepare("SELECT COALESCE(SUM(amount_sov), 0) AS total FROM financial_settlement_intents WHERE state IN ('RESERVED','SUBMITTED','RECONCILIATION_REQUIRED')").get() as { total: number };
      const ordersSummary = db.prepare('SELECT status, COUNT(*) AS cnt FROM trading_orders GROUP BY status').all();
      const tradesCount = db.prepare('SELECT COUNT(*) AS cnt FROM trading_trades').get() as { cnt: number };
      db.close();

      const totalAccountedSov = sumBalances.total + escrowPendingRow.total;
      const ok =
        negUsers.cnt === 0 &&
        badFailedIntents.cnt === 0 &&
        sumBalances.total > 0 &&
        Math.abs(totalAccountedSov - faucetSum.total) < 1e-6;

      results.push({
        id: 'FIN-06',
        name: 'Direct SQLite Double-Entry Ledger & Supply Invariant Verification',
        status: ok ? 'PASS' : 'FAIL',
        durationMs: Date.now() - t0,
        evidence: {
          negativeBalanceUsers: negUsers.cnt,
          totalSqlUserBalancesSov: sumBalances.total,
          totalPendingEscrowSov: escrowPendingRow.total,
          totalAccountedSov,
          totalFaucetMintSov: faucetSum.total,
          conservationDeltaSov: Math.abs(totalAccountedSov - faucetSum.total),
          settlementIntentStates: intentStates,
          failedIntentsInLedger: badFailedIntents.cnt,
          tradingOrdersSummary: ordersSummary,
          executedSpotTrades: tradesCount.cnt,
        },
      });
    }

    const passed = results.filter((r) => r.status === 'PASS').length;
    const output = {
      generatedAt: new Date().toISOString(),
      environment: 'ephemeral-dev-server-sqlite-wal',
      summary: { total: results.length, passed, failed: results.length - passed },
      results,
    };

    const outPath = path.resolve('D:\\Sovra\\docs\\PHASE10_DOUBLE_SPEND_TEST_RESULTS.json');
    fs.writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify(output, null, 2));
    if (passed !== results.length) process.exitCode = 1;
  } finally {
    child.kill();
    await Promise.race([once(child, 'exit'), new Promise((r) => setTimeout(r, 2500))]).catch(() => {});
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
