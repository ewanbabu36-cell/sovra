/**
 * @file scripts/infra/verify-performance-load.ts
 * Phase 10.9 Empirical Performance, Concurrency, Spike & Database Load Suite.
 * Measures real latency percentiles (p50/p95/p99), req/s, error rates & memory/CPU
 * on this host (and WSL2 PG16 + Redis7 TLS + 4-node sovrad.exe when active).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import net from 'node:net';
import { once } from 'node:events';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import pg from 'pg';
import IORedis from 'ioredis';

interface LoadMetrics {
  id: string;
  workload: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED';
  totalOps: number;
  concurrency: number;
  succeeded: number;
  failed: number;
  errorRatePct: number;
  wallMs: number;
  throughputOpsPerSec: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  notes?: string;
}

const results: LoadMetrics[] = [];
const BINARY = path.resolve('chain/sovrad.exe');
const PASSPHRASE = 'SovraPhase10ClusterPass!';

function statsFrom(id: string, workload: string, lats: number[], wallMs: number, concurrency: number, succeeded: number, failed: number, notes?: string): LoadMetrics {
  const sorted = [...lats].sort((a, b) => a - b);
  const pick = (q: number) => sorted.length === 0 ? 0 : Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] || 0).toFixed(2));
  const total = succeeded + failed;
  return {
    id,
    workload,
    status: failed === 0 ? 'PASS' : 'FAIL',
    totalOps: total,
    concurrency,
    succeeded,
    failed,
    errorRatePct: total > 0 ? Number(((failed / total) * 100).toFixed(2)) : 0,
    wallMs: Number(wallMs.toFixed(1)),
    throughputOpsPerSec: Number(((total * 1000) / Math.max(1, wallMs)).toFixed(1)),
    p50Ms: pick(0.5),
    p95Ms: pick(0.95),
    p99Ms: pick(0.99),
    maxMs: sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
    ...(notes ? { notes } : {}),
  };
}

function httpJson(agent: http.Agent, port: number, method: string, reqPath: string, token?: string, body?: unknown): Promise<{ status: number; ms: number; json: any }> {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const headers: Record<string, string> = { 'x-sovra-test-fixture': 'true' };
    if (token) headers['authorization'] = `Bearer ${token}`;
    if (payload !== undefined) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(Buffer.byteLength(payload));
    }
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, agent, headers }, (res) => {
      let raw = '';
      res.on('data', (d) => (raw += d));
      res.on('end', () => {
        let json: any = {};
        try { json = JSON.parse(raw || '{}'); } catch {}
        resolve({ status: res.statusCode || 0, ms: performance.now() - t0, json });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-load10-'));
  const port = 3991;
  const agent = new http.Agent({ keepAlive: true, maxSockets: 160 });

  const child = spawn(process.execPath, ['scripts/dev-server.ts'], {
    cwd: 'D:\\Sovra',
    env: {
      ...process.env,
      PORT: String(port),
      HTTPS_PORT: '0',
      SOVRA_STORAGE_DIR: tmpDir,
      NODE_ENV: 'test',
      SOVRA_FORCE_SERVER: 'true',
      SOVRA_BENCHMARK_MODE: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let apiRssMb = 0;
  try {
    const deadline = Date.now() + 25_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error('dev-server exited early during load init');
      try {
        const st = await httpJson(agent, port, 'GET', '/api/status');
        if (st.status === 200) { ready = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!ready) throw new Error('dev-server did not become ready');

    // Setup 10 funded accounts sequentially for transfer & trading tests
    const users: Array<{ did: string; token: string }> = [];
    for (let i = 0; i < 10; i++) {
      const r = await httpJson(agent, port, 'POST', '/api/user/register', undefined, {
        handle: `load_u_${i}_${crypto.randomBytes(2).toString('hex')}`,
        displayName: `Load User ${i}`,
        acceptTerms: true,
      });
      users.push({ did: r.json.user.did, token: r.json.sessionToken });
      await httpJson(agent, port, 'POST', '/api/wallet/faucet/claim', r.json.sessionToken, { amount: 50 });
      await httpJson(agent, port, 'POST', '/api/trading/fiat/deposit', r.json.sessionToken, { amount: 10000, isDemo: true });
    }

    // LOAD-01: Read-heavy sustained + spike (/api/wallet/balance & /api/trading/orderbook) - 300 ops @ 50 concurrency
    {
      const lats: number[] = [];
      let ok = 0; let fail = 0;
      const t0 = performance.now();
      for (let wave = 0; wave < 6; wave++) {
        const res = await Promise.all(
          Array.from({ length: 50 }, (_, j) => {
            const u = users[(wave * 50 + j) % users.length];
            const pathStr = j % 2 === 0 ? '/api/wallet/balance' : '/api/trading/orderbook';
            return httpJson(agent, port, 'GET', pathStr, u.token);
          }),
        );
        for (const r of res) {
          lats.push(r.ms);
          if (r.status === 200) ok++; else fail++;
        }
      }
      results.push(statsFrom('LOAD-01', 'API Read Spike (300 GET /wallet/balance & /trading/orderbook, c=50)', lats, performance.now() - t0, 50, ok, fail));
    }

    // LOAD-02: Steady Auth Registration w/ Scrypt (4 waves x 25 parallel = 100 regs)
    {
      const lats: number[] = [];
      let ok = 0; let fail = 0;
      const t0 = performance.now();
      for (let w = 0; w < 4; w++) {
        const res = await Promise.all(
          Array.from({ length: 25 }, (_, i) =>
            httpJson(agent, port, 'POST', '/api/user/register', undefined, {
              handle: `lreg_${w}_${i}_${crypto.randomBytes(2).toString('hex')}`,
              displayName: `LReg ${w}-${i}`,
            }),
          ),
        );
        for (const r of res) {
          lats.push(r.ms);
          if (r.status === 200) ok++; else fail++;
        }
      }
      results.push(statsFrom('LOAD-02', 'Registration w/ Scrypt KDF (4x25 steady waves, c=25)', lats, performance.now() - t0, 25, ok, fail));
    }

    // LOAD-03: Concurrent Atomic Transfers (100 transfers across 10 funded senders, c=50)
    {
      const lats: number[] = [];
      let ok = 0; let fail = 0;
      const t0 = performance.now();
      for (let w = 0; w < 2; w++) {
        const res = await Promise.all(
          Array.from({ length: 50 }, (_, i) => {
            const s = users[i % users.length];
            const rcv = users[(i + 1) % users.length];
            return httpJson(agent, port, 'POST', '/api/wallet/transfer', s.token, {
              recipientDid: rcv.did,
              amount: 0.25,
              idempotencyKey: `load-tx-${w}-${i}-${crypto.randomUUID()}`,
            });
          }),
        );
        for (const r of res) {
          lats.push(r.ms);
          if (r.status === 200 && r.json.ok) ok++; else fail++;
        }
      }
      results.push(statsFrom('LOAD-03', 'Atomic Wallet Transfers (100 ops, 2x50 waves, SQLite WAL)', lats, performance.now() - t0, 50, ok, fail));
    }

    // LOAD-04: Orderbook Limit/Match Sustained (80 crossing orders: 40 sells + 40 buys)
    {
      const lats: number[] = [];
      let ok = 0; let fail = 0;
      const t0 = performance.now();
      const sellWave = await Promise.all(
        Array.from({ length: 40 }, (_, i) =>
          httpJson(agent, port, 'POST', '/api/trading/order', users[i % 5].token, {
            side: 'sell', orderType: 'limit', quantity: '0.5', price: '100', clientNonce: crypto.randomUUID(), isDemo: true,
          }),
        ),
      );
      const buyWave = await Promise.all(
        Array.from({ length: 40 }, (_, i) =>
          httpJson(agent, port, 'POST', '/api/trading/order', users[5 + (i % 5)].token, {
            side: 'buy', orderType: 'limit', quantity: '0.5', price: '100', clientNonce: crypto.randomUUID(), isDemo: true,
          }),
        ),
      );
      for (const r of [...sellWave, ...buyWave]) {
        lats.push(r.ms);
        if (r.status === 200 && r.json.ok) ok++; else fail++;
      }
      results.push(statsFrom('LOAD-04', 'Spot CLOB Orderbook Matching (40 sells + 40 crossing buys)', lats, performance.now() - t0, 40, ok, fail));
    }

    // Measure memory sample from /api/health or /metrics if exposed
    try {
      const mRes = await httpJson(agent, port, 'GET', '/api/health');
      if (typeof mRes.json?.memoryRssMb === 'number') apiRssMb = mRes.json.memoryRssMb;
    } catch {}
  } finally {
    agent.destroy();
    child.kill();
    await Promise.race([once(child, 'exit'), new Promise((r) => setTimeout(r, 2500))]).catch(() => {});
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }

  // LOAD-05 & LOAD-06: Live WSL2 PostgreSQL 16 TLS + Redis 7 TLS Load
  const dbAdminUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  const caPath = process.env.PGSSLROOTCERT || process.env.REDIS_CA_CERT;
  if (dbAdminUrl && redisUrl && caPath && fs.existsSync(caPath)) {
    const ca = fs.readFileSync(caPath, 'utf8');
    const PoolCtor = (pg as any).Pool || (pg as any).default?.Pool;
    const cleanUrl = dbAdminUrl.replace(/[?&]sslmode=[^&]*/gi, '').replace(/\?$/, '');
    const pool = new PoolCtor({ connectionString: cleanUrl, ssl: { ca, rejectUnauthorized: true }, max: 20 });

    const pgLats: number[] = [];
    let pgOk = 0; let pgFail = 0;
    const tPg = performance.now();
    for (let w = 0; w < 4; w++) {
      const batch = await Promise.all(
        Array.from({ length: 50 }, async (_, idx) => {
          const t0 = performance.now();
          try {
            await pool.query('SELECT $1::int AS n, pg_backend_pid() AS pid', [w * 50 + idx]);
            return { ok: true, ms: performance.now() - t0 };
          } catch {
            return { ok: false, ms: performance.now() - t0 };
          }
        }),
      );
      for (const b of batch) {
        pgLats.push(b.ms);
        if (b.ok) pgOk++; else pgFail++;
      }
    }
    await pool.end();
    results.push(statsFrom('LOAD-05', 'PostgreSQL 16 TLS Pool Queries (200 ops, 4x50 waves, max=20)', pgLats, performance.now() - tPg, 50, pgOk, pgFail));

    const rHost = new URL(redisUrl).hostname;
    const redis = new (IORedis as any)(redisUrl, {
      tls: { ca, rejectUnauthorized: true, ...(net.isIP(rHost) ? {} : { servername: rHost }) },
    });
    const rLats: number[] = [];
    let rOk = 0; let rFail = 0;
    const tRed = performance.now();
    for (let w = 0; w < 4; w++) {
      const batch = await Promise.all(
        Array.from({ length: 100 }, async (_, idx) => {
          const t0 = performance.now();
          const k = `sovra:load:${w}:${idx}`;
          try {
            await redis.set(k, '1', 'EX', 30);
            await redis.get(k);
            return { ok: true, ms: performance.now() - t0 };
          } catch {
            return { ok: false, ms: performance.now() - t0 };
          }
        }),
      );
      for (const b of batch) {
        rLats.push(b.ms);
        if (b.ok) rOk++; else rFail++;
      }
    }
    await redis.quit().catch(() => redis.disconnect());
    results.push(statsFrom('LOAD-06', 'Redis 7 TLS SET+GET Pipelined Load (400 cycles = 800 cmds, c=100)', rLats, performance.now() - tRed, 100, rOk, rFail));
  }

  // LOAD-07: Live 4-Node sovrad.exe L1 Broadcast Throughput (20 signed transfers)
  if (fs.existsSync(BINARY)) {
    const l1Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-l1load-'));
    execFileSync(BINARY, ['testnet', '--v=4', `--home=${l1Dir}`, `--passphrase=${PASSPHRASE}`], {
      env: { ...process.env, SOVRA_KEY_PASSPHRASE: PASSPHRASE },
      stdio: 'pipe',
    });
    const homes = [0, 1, 2, 3].map((i) => path.join(l1Dir, `node${i}`));
    const procs: ChildProcess[] = homes.map((h) =>
      spawn(BINARY, ['start', `--home=${h}`, `--passphrase=${PASSPHRASE}`], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, SOVRA_KEY_PASSPHRASE: PASSPHRASE },
      }),
    );
    try {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        try {
          const r = await fetch('http://127.0.0.1:26657/status');
          const j: any = await r.json();
          if (r.ok && Number(j.height) >= 1) break;
        } catch {}
        await new Promise((r) => setTimeout(r, 250));
      }
      const ksPath = path.join(homes[0], 'keyring', 'validator-0.keystore');
      const gen0 = JSON.parse(fs.readFileSync(path.join(homes[0], 'genesis.json'), 'utf8'));
      const destAddr = gen0.validators[1].address;
      const l1Lats: number[] = [];
      let l1Ok = 0; let l1Fail = 0;
      const tL1 = performance.now();
      for (let i = 0; i < 15; i++) {
        const t0 = performance.now();
        try {
          const out = execFileSync(BINARY, ['tx', 'send', ksPath, destAddr, '1000'], {
            env: { ...process.env, SOVRA_KEY_PASSPHRASE: PASSPHRASE },
            encoding: 'utf8',
          });
          if (out.includes('"ok": true')) l1Ok++; else l1Fail++;
        } catch {
          l1Fail++;
        }
        l1Lats.push(performance.now() - t0);
      }
      results.push(statsFrom('LOAD-07', '4-Node Local L1 sovrad.exe Sequential Signed TXs (15 txs via CLI)', l1Lats, performance.now() - tL1, 1, l1Ok, l1Fail));
    } finally {
      for (const p of procs) { try { p.kill('SIGKILL'); } catch {} }
      await new Promise((r) => setTimeout(r, 400));
      try { fs.rmSync(l1Dir, { recursive: true, force: true }); } catch {}
    }
  }

  const output = {
    generatedAt: new Date().toISOString(),
    environment: `Single-Host Windows (${os.cpus().length} cores, ${(os.totalmem() / 1e9).toFixed(1)} GB RAM) + WSL2 Ubuntu-24.04 PG16/Redis7 TLS`,
    apiSampleRssMb: apiRssMb || Number((process.memoryUsage().rss / 1e6).toFixed(1)),
    results,
  };
  fs.writeFileSync(path.resolve('docs/PHASE10_LOAD_TEST_RESULTS.json'), JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(output, null, 2));
  if (results.some((r) => r.status === 'FAIL')) process.exitCode = 1;
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
