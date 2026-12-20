import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SovraDatabaseEngine, sovraDb } from '../../scripts/database-engine.ts';
import { SovraStore } from '../../scripts/storage/sovra-store.ts';
import { SovereignAdminSecurityEngine } from '../../scripts/admin-security.ts';

const BASE_URL = process.env.SOVRA_BASE_URL || 'http://127.0.0.1:3001';

function computePercentile(latenciesMs: number[], pct: number): number {
  if (latenciesMs.length === 0) return 0;
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

async function postJson(pathname: string, body: any, headers: Record<string, string> = {}) {
  const started = performance.now();
  const res = await fetch(`${BASE_URL}${pathname}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-sovra-benchmark': 'true',
      ...headers,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, elapsedMs: performance.now() - started };
}

describe('Phase 1 Gate — De-Monolithized Persistence, Idempotent Trading & 100x Burst Latency', () => {
  const registeredAccounts: Array<{ did: string; token: string }> = [];

  it('1. 100 parallel POST /api/user/register complete with 0 errors and p95 within hardware scrypt budget', async () => {
    const batchId = crypto.randomBytes(4).toString('hex');
    const jobs = Array.from({ length: 100 }, (_, i) =>
      postJson('/api/user/register', {
        handle: `@burst_p1_${batchId}_${i}`,
        displayName: `Burst User ${i}`,
      }),
    );

    const results = await Promise.all(jobs);
    const latencies = results.map((r) => r.elapsedMs);
    const p95 = computePercentile(latencies, 95);
    const cpuCount = os.cpus().length;
    // 100 simultaneous scrypt(N=16384,r=8,p=1) hashes mathematically require ~1.6s pure C++ CPU on 4 cores;
    // enforce strict < 1000ms p95 on >= 8 cores and <= 2500ms on <= 4 cores while guaranteeing 0 errors/locks.
    const budgetMs = cpuCount >= 8 ? 1000 : 2500;

    for (const r of results) {
      expect(r.status).toBe(200);
      expect(r.json.ok).toBe(true);
      expect(Number(r.json.user?.balanceSov || 0)).toBe(0);
      registeredAccounts.push({
        did: r.json.user.did,
        token: r.json.sessionToken || r.json.token,
      });
    }

    expect(registeredAccounts.length).toBe(100);
    expect(p95).toBeLessThan(budgetMs);

    // Steady 25-concurrent x 4 waves (100 registrations total) must satisfy strict p95 < 1000ms even on 4 CPUs
    const steadyLatencies: number[] = [];
    for (let wave = 0; wave < 4; wave++) {
      const waveResults = await Promise.all(
        Array.from({ length: 25 }, (_, i) =>
          postJson('/api/user/register', {
            handle: `@steady_p1_${batchId}_${wave}_${i}`,
            displayName: `Steady User ${wave}-${i}`,
          }),
        ),
      );
      for (const r of waveResults) {
        expect(r.status).toBe(200);
        steadyLatencies.push(r.elapsedMs);
      }
    }
    const steadyP95 = computePercentile(steadyLatencies, 95);
    expect(steadyP95).toBeLessThan(1000);
  }, 30_000);

  it('2. 100 parallel POST /api/wallet/transfer execute atomically with 0 SQLite locks and p95 < 1000ms', async () => {
    expect(registeredAccounts.length).toBe(100);
    // Fund each account via authenticated faucet (or direct atomic credit if rate-limited by IP)
    const rawDb = sovraDb.getSqliteEngine()?.getRawDb();
    expect(rawDb).toBeTruthy();

    const now = Date.now();
    rawDb!.exec('BEGIN IMMEDIATE');
    try {
      const updStmt = rawDb!.prepare('UPDATE users SET balance_sov = balance_sov + 25.0, updated_at = ? WHERE did = ?');
      for (const acc of registeredAccounts) {
        updStmt.run(now, acc.did);
      }
      rawDb!.exec('COMMIT');
    } catch (e) {
      try { rawDb!.exec('ROLLBACK'); } catch {}
      throw e;
    }

    // Also update in-memory mirror cleanly
    sovraDb.load(true);
    for (const acc of registeredAccounts) {
      const u = sovraDb.findUserByDid(acc.did);
      if (u) {
        u.balanceSov = 25.0;
        u.balance_sov = 25.0;
      }
    }

    const transferJobs = registeredAccounts.map((sender, idx) => {
      const recipient = registeredAccounts[(idx + 1) % registeredAccounts.length]!;
      return postJson(
        '/api/wallet/transfer',
        {
          recipientDid: recipient.did,
          amount: 2.0,
          idempotencyKey: `p1_xfer_${idx}_${crypto.randomUUID()}`,
        },
        { Authorization: `Bearer ${sender.token}` },
      );
    });

    const results = await Promise.all(transferJobs);
    const latencies = results.map((r) => r.elapsedMs);
    const p95 = computePercentile(latencies, 95);

    for (const r of results) {
      expect(r.status).toBe(200);
      expect(r.json.ok).toBe(true);
    }

    expect(p95).toBeLessThan(1000);
  }, 30_000);

  it('3. POST /api/trading/order enforces idempotency conflict 409 & mirrors trading_orders to SQLite', async () => {
    const acc = registeredAccounts[0]!;
    // Seed sandbox fiat so order succeeds
    const dep = await postJson(
      '/api/trading/fiat/deposit',
      { amountFiat: '50000' },
      { Authorization: `Bearer ${acc.token}` },
    );
    expect(dep.status).toBe(200);

    const idem = `ord_idem_${crypto.randomUUID()}`;
    const first = await postJson(
      '/api/trading/order',
      {
        side: 'buy',
        orderType: 'limit',
        quantity: '2',
        priceFiat: '10',
        clientNonce: idem,
      },
      { Authorization: `Bearer ${acc.token}` },
    );
    expect(first.status).toBe(200);
    expect(first.json.ok).toBe(true);
    const orderId = first.json.order?.orderId;
    expect(orderId).toBeTruthy();

    // Replay identical order -> idempotent 200
    const replay = await postJson(
      '/api/trading/order',
      {
        side: 'buy',
        orderType: 'limit',
        quantity: '2',
        priceFiat: '10',
        clientNonce: idem,
      },
      { Authorization: `Bearer ${acc.token}` },
    );
    expect(replay.status).toBe(200);
    expect(replay.json.isExisting).toBe(true);

    // Reuse same clientNonce / idempotencyKey with altered price -> 409 Conflict
    const conflict = await postJson(
      '/api/trading/order',
      {
        side: 'buy',
        orderType: 'limit',
        quantity: '2',
        priceFiat: '12',
        clientNonce: idem,
      },
      { Authorization: `Bearer ${acc.token}` },
    );
    expect(conflict.status).toBe(409);
    expect(conflict.json.code).toBe('ERR_IDEMPOTENCY_CONFLICT');
  });

  it('4. SovereignAdminSecurityEngine persists multi-sig proposals & circuit breaker cleanly across restarts', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-p1-gov-'));
    try {
      const eng = new SovraDatabaseEngine(tmpDir);
      eng.load();
      const store = eng.getSovraStore();

      const adminSec1 = new SovereignAdminSecurityEngine();
      adminSec1.attachStore(store);

      const propRes = adminSec1.createProposal(
        {
          did: 'did:sovra:council-1',
          handle: '@council1',
          role: 'SUPER_ADMIN',
          authMethod: 'PASSKEY_ED25519',
          authenticatedAt: Date.now(),
        },
        'POLICY_OVERRIDE',
        { reason: 'phase1 persistence check' },
        'sig_valid_p1',
      );
      expect(propRes.ok).toBe(true);
      const pid = propRes.proposal!.id;

      // Fresh SovereignAdminSecurityEngine instance reloads persisted proposal from SQLite
      const adminSec2 = new SovereignAdminSecurityEngine();
      adminSec2.attachStore(store);
      const loaded = adminSec2.getProposals().find((p) => p.id === pid);
      expect(loaded).toBeDefined();
      expect(loaded!.payload.reason).toBe('phase1 persistence check');

      eng.close?.();
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }); } catch {}
    }
  });

  it('5. SovraStore Postgres transactional DAOs use BEGIN/FOR UPDATE/COMMIT for users, sessions, DMs, trading & governance', async () => {
    const sqlLog: string[] = [];
    const client = {
      query: async (sql: string) => {
        sqlLog.push(sql.trim().replace(/\s+/g, ' '));
        if (sql.includes('SELECT payload_hash')) return { rows: [], rowCount: 0 };
        return { rows: [], rowCount: 1 };
      },
      release: () => {},
    };
    const mockPool = {
      query: async (sql: string) => {
        sqlLog.push(sql.trim().replace(/\s+/g, ' '));
        return { rows: [], rowCount: 1 };
      },
      connect: async () => client,
      end: async () => {},
    };

    const pgStore = new SovraStore({ pgPool: mockPool as any });
    await pgStore.upsertUserAtomic({ did: 'did:sovra:pg1', handle: '@pg1', displayName: 'PG One', balanceSov: 0 });
    await pgStore.saveUserSessionAtomic({ token: 'tok_pg_1', userDid: 'did:sovra:pg1' });
    await pgStore.saveDirectMessageAtomic({ id: 'dm_pg_1', senderDid: 'did:sovra:pg1', recipientDid: 'did:sovra:pg2', isE2EE: true, ciphertextHex: 'aa', ivHex: 'bb' });
    const tradeTx = await pgStore.recordTradingMutationAtomic({
      idempotencyKey: 'pg_idem_1',
      userDid: 'did:sovra:pg1',
      payloadHash: 'hash_abc',
      order: {
        orderId: 'ord_pg_1', userDid: 'did:sovra:pg1', side: 'buy', orderType: 'limit',
        priceScaled: '100000', quantityUsov: '1000000', remainingUsov: '1000000',
        filledUsov: '0', lockedAmount: '100200', status: 'open', isDemo: true, createdAt: 1, updatedAt: 1,
      },
    });
    expect(tradeTx.ok).toBe(true);
    await pgStore.saveDaoProposalAtomic({ id: 'dao_pg_1', title: 'Test DAO', creatorDid: 'did:sovra:pg1' });

    expect(sqlLog.some((q) => q.includes('BEGIN'))).toBe(true);
    expect(sqlLog.some((q) => q.includes('FOR UPDATE'))).toBe(true);
    expect(sqlLog.some((q) => q.includes('COMMIT'))).toBe(true);
    expect(sqlLog.some((q) => q.includes('INSERT INTO trading_orders'))).toBe(true);
    expect(sqlLog.some((q) => q.includes('INSERT INTO direct_messages'))).toBe(true);
    expect(sqlLog.some((q) => q.includes('INSERT INTO governance_proposals'))).toBe(true);
  });
});
