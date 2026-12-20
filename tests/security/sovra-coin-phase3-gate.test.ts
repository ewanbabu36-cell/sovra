/**
 * @file tests/security/sovra-coin-phase3-gate.test.ts
 * SOVRA COIN — PHASE 3 GATE: L1 CHAIN, EXPLORER & DEPOSIT/WITHDRAWAL RECONCILIATION
 *
 * Verifies:
 * 1. L1ChainSupervisor fails closed in production / strict mode when native sovrad / RPC is absent.
 * 2. explorer.routes.ts dynamically discovers and probes validators from SOVRA_L1_RPC_URLS.
 * 3. L1SettlementRelayer + SovraStore index inbound Bech32 `sovra1...` deposits idempotently
 *    and reconcile outbound withdrawal intents deterministically without double-credits.
 */

import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { bytesToHex, computeAddressFromPubKey, generateEd25519KeyPair } from '@sovra/crypto';
import { encodeEd25519DidKey } from '@sovra/identity';
import { L1ChainSupervisor } from '../../scripts/chain-supervisor.ts';
import { SovraDatabaseEngine } from '../../scripts/database-engine.ts';
import { SovraStore } from '../../scripts/storage/sovra-store.ts';
import { L1SettlementRelayer, type L1RpcTransport } from '../../scripts/l1-relayer.ts';
import { getConfiguredValidators, handleExplorerRoutes } from '../../scripts/routes/explorer.routes.ts';

async function startTempServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void | Promise<void>,
): Promise<{ server: http.Server; baseUrl: string; port: number }> {
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((err) => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end(String(err?.message || err));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  return { server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` };
}

describe('SOVRA COIN Phase 3 Gate — L1 Consensus Fail-Closed, Explorer & Reconciliation', () => {
  const tempDirs: string[] = [];
  const servers: http.Server[] = [];
  const supervisors: L1ChainSupervisor[] = [];

  function mkTmp(prefix: string): string {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(d);
    return d;
  }

  afterAll(async () => {
    for (const s of supervisors) {
      await s.stop().catch(() => {});
    }
    for (const srv of servers) {
      try { srv.closeAllConnections?.(); } catch {}
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    for (const d of tempDirs) {
      try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
    }
  });

  it('1. L1ChainSupervisor fails closed in production and strict-auth modes when native sovrad is unavailable', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevStrict = process.env.SOVRA_STRICT_AUTH;
    const prevFallback = process.env.SOVRA_ALLOW_JS_CONSENSUS_FALLBACK;
    const prevBin = process.env.SOVRA_L1_BIN;

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.SOVRA_STRICT_AUTH;
      delete process.env.SOVRA_ALLOW_JS_CONSENSUS_FALLBACK;
      process.env.SOVRA_L1_BIN = 'none';

      const supProd = new L1ChainSupervisor({
        rpcPort: 49991,
        p2pPort: 49992,
        homeDir: mkTmp('sovra-p3-prod-'),
      });
      supervisors.push(supProd);

      const startedProd = await supProd.start();
      expect(startedProd).toBe(false);
      expect(supProd.getStatus().online).toBe(false);
      expect(supProd.getStatus().mode).toBe('idle');

      const readyProd = await supProd.ensureReady(300);
      expect(readyProd).toBe(false);
      expect(supProd.getStatus().mode).toBe('idle');

      process.env.NODE_ENV = 'development';
      process.env.SOVRA_STRICT_AUTH = 'true';

      const supStrict = new L1ChainSupervisor({
        rpcPort: 49993,
        p2pPort: 49994,
        homeDir: mkTmp('sovra-p3-strict-'),
      });
      supervisors.push(supStrict);

      const startedStrict = await supStrict.start();
      expect(startedStrict).toBe(false);
      expect(supStrict.getStatus().mode).toBe('idle');
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
      if (prevStrict === undefined) delete process.env.SOVRA_STRICT_AUTH; else process.env.SOVRA_STRICT_AUTH = prevStrict;
      if (prevFallback === undefined) delete process.env.SOVRA_ALLOW_JS_CONSENSUS_FALLBACK; else process.env.SOVRA_ALLOW_JS_CONSENSUS_FALLBACK = prevFallback;
      if (prevBin === undefined) delete process.env.SOVRA_L1_BIN; else process.env.SOVRA_L1_BIN = prevBin;
    }
  });

  it('2. Explorer validator discovery dynamically probes endpoints configured in SOVRA_L1_RPC_URLS', async () => {
    const prevRpcUrls = process.env.SOVRA_L1_RPC_URLS;
    try {
      const nodeA = await startTempServer((req, res) => {
        if (req.url === '/status') {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({
            height: 42,
            chain_id: 'sovra-mainnet-1',
            app_hash: 'AABBCC',
            validator_info: { address: 'sovra1validatorA', voting_power: 150 },
          }));
          return;
        }
        res.statusCode = 404;
        res.end();
      });
      servers.push(nodeA.server);

      const nodeB = await startTempServer((req, res) => {
        if (req.url === '/status') {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({
            result: {
              node_info: { moniker: 'eu-west-val-2', network: 'sovra-mainnet-1' },
              sync_info: { latest_block_height: '43', latest_app_hash: 'DDEEFF', catching_up: false },
              validator_info: { address: 'sovra1validatorB', voting_power: '250' },
            },
          }));
          return;
        }
        res.statusCode = 404;
        res.end();
      });
      servers.push(nodeB.server);

      process.env.SOVRA_L1_RPC_URLS = `${nodeA.baseUrl},${nodeB.baseUrl}`;

      const configured = getConfiguredValidators();
      expect(configured.length).toBe(2);
      expect(configured[0].rpcUrl).toBe(nodeA.baseUrl);
      expect(configured[1].rpcUrl).toBe(nodeB.baseUrl);

      const explorerSrv = await startTempServer(async (req, res) => {
        const u = new URL(req.url || '/', 'http://127.0.0.1');
        const handled = await handleExplorerRoutes(req, res, u);
        if (!handled && !res.headersSent) {
          res.statusCode = 404;
          res.end('Not found');
        }
      });
      servers.push(explorerSrv.server);

      const r = await fetch(`${explorerSrv.baseUrl}/api/explorer/validators`);
      expect(r.status).toBe(200);
      const body = (await r.json()) as any;
      expect(body.ok).toBe(true);
      expect(body.validators.length).toBe(2);
      expect(body.validators.map((v: any) => v.status)).toEqual(['online', 'online']);
      expect(body.validators[0].height).toBe(42);
      expect(body.validators[1].height).toBe(43);
      expect(body.activeQuorumPercent).toBe(100);
    } finally {
      if (prevRpcUrls === undefined) delete process.env.SOVRA_L1_RPC_URLS;
      else process.env.SOVRA_L1_RPC_URLS = prevRpcUrls;
    }
  });

  it('3. L1SettlementRelayer indexes Bech32 sovra1 deposits idempotently and reconciles pending withdrawals', async () => {
    const dir = mkTmp('sovra-p3-reconcile-');
    const engine = new SovraDatabaseEngine(dir);
    engine.load();
    const sqlite = engine.getSqliteEngine()!;
    const store = new SovraStore({ sqliteEngine: sqlite });

    const kp = generateEd25519KeyPair();
    const did = encodeEd25519DidKey(kp.publicKey);
    const pubHex = bytesToHex(kp.publicKey);
    const expectedAddr = computeAddressFromPubKey(kp.publicKey);

    engine.registerUser({
      did,
      handle: '@l1_depositor',
      displayName: 'L1 Depositor',
      publicKey: pubHex,
      balanceSov: 10.0,
    } as any);
    engine.save(true);

    const derived = store.deriveUserSovraAddress({ did, publicKey: pubHex });
    expect(derived).toBe(expectedAddr);
    expect(expectedAddr).toMatch(/^sovra1[0-9a-z]+$/);

    // Reserve an outbound withdrawal intent (debits 2.0 + 0.01 = 2.01 -> 7.99 SOV remaining)
    const idemKey = `idem-p3-w1-${crypto.randomUUID().slice(0, 6)}`;
    const reserveRes = sqlite.createSettlementIntent({
      senderDid: did,
      recipientDid: 'did:sovra:external_l1_vault',
      amountSov: 2.0,
      feeSov: 0.01,
      idempotencyKey: idemKey,
    });
    expect(reserveRes.ok).toBe(true);
    const intentId = reserveRes.intent.id;
    sqlite.markSettlementSubmitted(intentId);

    const depTxHash = 'DEP_TX_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase();
    const wdlTxHash = 'WDL_TX_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase();

    const transport: L1RpcTransport = {
      getClusterStatus: async () => ({ ok: true, latestBlockHeight: 5, catchingUp: false }),
      broadcastTxCommit: async () => ({
        status: 'COMMITTED',
        txHash: wdlTxHash,
        blockHeight: 5,
      }),
      fetchBlock: async (_endpoint: string, height: number) => {
        if (height === 5) {
          return {
            found: true,
            height: 5,
            txs: [
              Buffer.from(
                JSON.stringify({
                  type: 'send',
                  hash: depTxHash,
                  sender: 'sovra1externalfunder000000000000000000000000',
                  recipient: expectedAddr,
                  amount: '5000000', // 5.0 SOV in uSOV
                  memo: 'deposit-to-exchange',
                }),
                'utf8',
              ).toString('base64'),
              JSON.stringify({
                type: 'sovra/MsgReconcileTransfer',
                hash: wdlTxHash,
                intentId,
                from: did,
                to: 'did:sovra:external_l1_vault',
                amountSov: 2.0,
              }),
            ],
          };
        }
        return { found: true, height, txs: [] };
      },
    };

    const relayer = new L1SettlementRelayer({
      store,
      rpcUrls: ['http://127.0.0.1:26657'],
      transport,
    });

    const sync1 = await relayer.syncOnChainDepositsAndWithdrawals();
    expect(sync1.scannedBlocks).toBe(5);
    expect(sync1.depositsCredited).toBe(1);
    expect(sync1.withdrawalsReconciled).toBe(1);
    expect(sync1.lastHeight).toBe(5);

    // Balance: 10.0 - 2.01 (reserved withdrawal) + 5.0 (inbound L1 deposit) = 12.99 SOV
    const userRow = sqlite.getRawDb().prepare('SELECT balance_sov, l1_address FROM users WHERE did = ?').get(did) as any;
    expect(Number(userRow.balance_sov)).toBeCloseTo(12.99, 6);
    expect(userRow.l1_address).toBe(expectedAddr);

    // Withdrawal intent moved atomically to COMMITTED
    const intentRow = sqlite
      .getRawDb()
      .prepare('SELECT state, l1_tx_hash, l1_block_height FROM financial_settlement_intents WHERE id = ?')
      .get(intentId) as any;
    expect(intentRow.state).toBe('COMMITTED');
    expect(intentRow.l1_tx_hash).toBe(wdlTxHash);
    expect(Number(intentRow.l1_block_height)).toBe(5);

    // Replay / duplicate block scanning must NEVER double-credit deposit
    const dupDeposit = await store.processOnChainDepositAtomic({
      txHash: depTxHash,
      blockHeight: 5,
      senderAddress: 'sovra1externalfunder000000000000000000000000',
      recipientAddress: expectedAddr,
      amountUsov: '5000000',
    });
    expect(dupDeposit.ok).toBe(true);
    expect(dupDeposit.isDuplicate).toBe(true);

    const sync2 = await relayer.syncOnChainDepositsAndWithdrawals();
    expect(sync2.scannedBlocks).toBe(0);
    expect(sync2.depositsCredited).toBe(0);

    const finalUser = sqlite.getRawDb().prepare('SELECT balance_sov FROM users WHERE did = ?').get(did) as any;
    expect(Number(finalUser.balance_sov)).toBeCloseTo(12.99, 6);

    const depCount = sqlite
      .getRawDb()
      .prepare('SELECT COUNT(*) AS cnt FROM l1_chain_deposits WHERE tx_hash = ?')
      .get(depTxHash) as any;
    expect(Number(depCount.cnt)).toBe(1);
  });
});
