/**
 * @file scripts/infra/verify-local-staging.ts
 * Phase 10.12 Full-Stack Local-Staging Simulation:
 * 4-node sovrad L1 + WSL2 PostgreSQL 16 TLS + Redis 7 TLS + SovraDevServer + Restart Drill.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import pg from 'pg';

interface StagingCheck {
  id: string;
  name: string;
  status: 'PASS' | 'FAIL';
  durationMs: number;
  evidence: Record<string, unknown>;
}

const checks: StagingCheck[] = [];
const BINARY = path.resolve(process.platform === 'win32' ? 'chain/sovrad.exe' : 'chain/sovrad');
const PASSPHRASE = 'SovraPhase10ClusterPass!';

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function reqJson(port: number, method: string, reqPath: string, token?: string, body?: unknown): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const headers: Record<string, string> = { 'x-sovra-test-fixture': 'true' };
    if (token) headers['authorization'] = `Bearer ${token}`;
    if (payload !== undefined) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(Buffer.byteLength(payload));
    }
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      let raw = '';
      res.on('data', (d) => (raw += d));
      res.on('end', () => {
        let json: any = {};
        try { json = JSON.parse(raw || '{}'); } catch {}
        resolve({ status: res.statusCode || 0, json });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

function startApiServer(port: number, storageDir: string, extraEnv: Record<string, string>): ChildProcess {
  return spawn(process.execPath, ['scripts/dev-server.ts'], {
    cwd: 'D:\\Sovra',
    env: {
      ...process.env,
      ...extraEnv,
      PORT: String(port),
      HTTPS_PORT: '0',
      SOVRA_STORAGE_DIR: storageDir,
      NODE_ENV: 'test',
      SOVRA_FORCE_SERVER: 'true',
      SOVRA_L1_RPC: 'http://127.0.0.1:26657',
      SOVRA_L1_RPC_URLS: 'http://127.0.0.1:26657,http://127.0.0.1:26667,http://127.0.0.1:26677,http://127.0.0.1:26687',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitApiReady(port: number, proc: ChildProcess): Promise<void> {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`API server exited early (${proc.exitCode})`);
    try {
      const r = await reqJson(port, 'GET', '/api/status');
      if (r.status === 200) return;
    } catch {}
    await wait(150);
  }
  throw new Error(`API server on port ${port} did not become ready`);
}

async function run() {
  const dbAdminUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  const caPath = process.env.PGSSLROOTCERT || process.env.REDIS_CA_CERT;
  if (!dbAdminUrl || !redisUrl || !caPath || !fs.existsSync(BINARY)) {
    throw new Error('Requires DATABASE_URL, REDIS_URL, PGSSLROOTCERT, and built chain/sovrad.exe');
  }

  const stagingRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-stg10-'));
  const l1Root = path.join(stagingRoot, 'l1');
  const apiStorage = path.join(stagingRoot, 'api-storage');
  fs.mkdirSync(l1Root, { recursive: true });
  fs.mkdirSync(apiStorage, { recursive: true });

  const rpcPorts = [26657, 26667, 26677, 26687];
  let l1Procs: ChildProcess[] = [];
  let apiProc: ChildProcess | null = null;
  const apiPort = 3993;

  try {
    // STG-01: Boot 4-node sovrad L1 testnet
    {
      const t0 = Date.now();
      execFileSync(BINARY, ['testnet', '--v=4', `--home=${l1Root}`, `--passphrase=${PASSPHRASE}`], {
        env: { ...process.env, SOVRA_KEY_PASSPHRASE: PASSPHRASE },
        stdio: 'pipe',
      });
      l1Procs = [0, 1, 2, 3].map((i) =>
        spawn(BINARY, ['start', `--home=${path.join(l1Root, `node${i}`)}`, `--passphrase=${PASSPHRASE}`], {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, SOVRA_KEY_PASSPHRASE: PASSPHRASE },
        }),
      );
      const deadline = Date.now() + 25_000;
      let heights: number[] = [];
      while (Date.now() < deadline) {
        try {
          const stats = await Promise.all(rpcPorts.map((p) => fetch(`http://127.0.0.1:${p}/status`).then((r) => r.json() as any)));
          heights = stats.map((s) => Number(s.height));
          if (heights.every((h) => h >= 2)) break;
        } catch {}
        await wait(300);
      }
      assert.ok(heights.length === 4 && heights.every((h) => h >= 2), `L1 failed to converge: ${heights}`);
      checks.push({
        id: 'STG-01',
        name: '4-Node Local-Staging L1 Cluster Boot & Consensus Convergence',
        status: 'PASS',
        durationMs: Date.now() - t0,
        evidence: { heights, rpcEndpoints: rpcPorts.map((p) => `http://127.0.0.1:${p}`) },
      });
    }

    // STG-02: Boot SovraDevServer wired to live PG16 TLS + Redis7 TLS + 4-Node L1 RPCs
    apiProc = startApiServer(apiPort, apiStorage, { DATABASE_URL: dbAdminUrl, REDIS_URL: redisUrl, PGSSLROOTCERT: caPath, REDIS_CA_CERT: caPath });
    {
      const t0 = Date.now();
      await waitApiReady(apiPort, apiProc);
      const [statusRes, tradingCfg, explorer] = await Promise.all([
        reqJson(apiPort, 'GET', '/api/status'),
        reqJson(apiPort, 'GET', '/api/trading/config'),
        reqJson(apiPort, 'GET', '/api/explorer/validators'),
      ]);
      assert.equal(statusRes.status, 200);
      assert.equal(tradingCfg.status, 200);
      assert.equal(explorer.status, 200);
      const valList = Array.isArray(explorer.json.validators) ? explorer.json.validators : [];
      assert.ok(valList.length >= 4, `Expected >=4 dynamic explorer validators, got ${valList.length}`);
      const onlineCount = valList.filter((v: any) => v.status === 'online').length;
      assert.equal(onlineCount, 4, `Expected all 4 local-staging validators online, got ${onlineCount}`);
      checks.push({
        id: 'STG-02',
        name: 'Staging Gateway Status, Trading Config & Live 4-Validator Explorer Wiring',
        status: 'PASS',
        durationMs: Date.now() - t0,
        evidence: {
          statusHttp: statusRes.status,
          tradingConfigHttp: tradingCfg.status,
          explorerValidatorsCount: valList.length,
          onlineValidatorsCount: onlineCount,
        },
      });
    }

    // STG-03: Full User Lifecycle -> Faucet -> Transfer (PG TLS + SQLite WAL + L1 RPC) -> Verify PG persistence
    let persistedDid = '';
    let persistedToken = '';
    let recipientDid = '';
    {
      const t0 = Date.now();
      const u1 = await reqJson(apiPort, 'POST', '/api/user/register', undefined, {
        handle: `stg1_${crypto.randomBytes(3).toString('hex')}`,
        displayName: 'Staging User 1',
        acceptTerms: true,
        termsVersion: '2026-12-07',
        privacyVersion: '2026-12-07',
      });
      const u2 = await reqJson(apiPort, 'POST', '/api/user/register', undefined, {
        handle: `stg2_${crypto.randomBytes(3).toString('hex')}`,
        displayName: 'Staging User 2',
        acceptTerms: true,
      });
      assert.equal(u1.status, 200);
      assert.equal(u2.status, 200);
      persistedDid = u1.json.user.did;
      persistedToken = u1.json.sessionToken;
      recipientDid = u2.json.user.did;

      const faucet = await reqJson(apiPort, 'POST', '/api/wallet/faucet/claim', persistedToken, { amount: 40 });
      assert.equal(faucet.status, 200);

      const xfer = await reqJson(apiPort, 'POST', '/api/wallet/transfer', persistedToken, {
        recipientDid,
        amount: 15,
        idempotencyKey: `stg-tx-${crypto.randomUUID()}`,
      });
      assert.equal(xfer.status, 200);
      assert.equal(xfer.json.ok, true);

      // Direct PostgreSQL 16 TLS query confirming user record persisted to Postgres
      const ca = fs.readFileSync(caPath, 'utf8');
      const PoolCtor = (pg as any).Pool || (pg as any).default?.Pool;
      const cleanUrl = dbAdminUrl.replace(/[?&]sslmode=[^&]*/gi, '').replace(/\?$/, '');
      const pool = new PoolCtor({ connectionString: cleanUrl, ssl: { ca, rejectUnauthorized: true } });
      const pgUser = await pool.query('SELECT did, balance_sov FROM users WHERE did = $1', [persistedDid]);
      await pool.end();
      assert.equal(pgUser.rowCount, 1, 'Staging registered user must exist in PostgreSQL 16 TLS');

      checks.push({
        id: 'STG-03',
        name: 'End-to-End Registration, Faucet, Transfer & PostgreSQL 16 Persistence',
        status: 'PASS',
        durationMs: Date.now() - t0,
        evidence: {
          senderDid: persistedDid,
          transferState: xfer.json.state,
          transferSettledTier: xfer.json.settlementTier,
          pgRowCount: pgUser.rowCount,
        },
      });
    }

    // STG-04: Rollback / Server Restart Drill (Kill API server -> Reboot -> Auth & Balances Preserved)
    {
      const t0 = Date.now();
      const preBal = await reqJson(apiPort, 'GET', '/api/wallet/balance', persistedToken);
      assert.equal(preBal.status, 200);
      const expectedBal = Number(preBal.json.balanceSov);

      apiProc.kill();
      await Promise.race([once(apiProc, 'exit'), wait(2500)]).catch(() => {});

      apiProc = startApiServer(apiPort, apiStorage, { DATABASE_URL: dbAdminUrl, REDIS_URL: redisUrl, PGSSLROOTCERT: caPath, REDIS_CA_CERT: caPath });
      await waitApiReady(apiPort, apiProc);

      const postBal = await reqJson(apiPort, 'GET', '/api/wallet/balance', persistedToken);
      const liveBlock = await reqJson(apiPort, 'POST', '/api/trading/order', persistedToken, {
        side: 'buy', orderType: 'limit', quantity: '1', price: '100', isDemo: false,
      });
      assert.equal(postBal.status, 200);
      assert.equal(Number(postBal.json.balanceSov), expectedBal);
      assert.equal(liveBlock.status, 403);
      assert.equal(liveBlock.json.code, 'ERR_FIAT_GATEWAY_DISABLED');

      checks.push({
        id: 'STG-04',
        name: 'Staging Server Restart / Rollback State Continuity & Live-Fiat Guard',
        status: 'PASS',
        durationMs: Date.now() - t0,
        evidence: {
          balanceBeforeRestartSov: expectedBal,
          balanceAfterRestartSov: Number(postBal.json.balanceSov),
          postRestartLiveOrderBlockedCode: liveBlock.json.code,
        },
      });
    }

    const output = {
      generatedAt: new Date().toISOString(),
      environment: 'Local-Staging (4-node sovrad.exe + WSL2 PG16 TLS + Redis7 TLS + SovraDevServer)',
      remoteKubernetesDeploy: 'BLOCKED (no external K8s/cloud cluster configured on host)',
      summary: { total: checks.length, passed: checks.filter((c) => c.status === 'PASS').length, failed: checks.filter((c) => c.status === 'FAIL').length },
      checks,
    };
    fs.writeFileSync(path.resolve('docs/PHASE10_STAGING_SMOKE_TESTS.json'), JSON.stringify(output, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify(output, null, 2));
    if (output.summary.failed > 0) process.exitCode = 1;
  } finally {
    if (apiProc) {
      try { apiProc.kill(); } catch {}
      await Promise.race([once(apiProc, 'exit'), wait(2000)]).catch(() => {});
    }
    for (const p of l1Procs) {
      try { p.kill('SIGKILL'); } catch {}
    }
    await wait(500);
    try { fs.rmSync(stagingRoot, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
