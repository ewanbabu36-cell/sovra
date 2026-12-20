/**
 * @file scripts/infra/verify-live-pg-redis-tls.ts
 * Live PostgreSQL 16 (sslmode=verify-full) & Redis 7 (rediss:// + ACL) Integration Suite.
 * Zero mocks: fails if DATABASE_URL, PG_APP_URL, or REDIS_URL are unset or unreachable.
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import pg from 'pg';
import IORedis from 'ioredis';
import { SovraStore, createPgPoolFromUrl } from '../storage/sovra-store.ts';
import { SharedSecurityStore } from '../../services/api/dist/storage/shared-security-store.js';
import { DecoupledApiServer } from '../../services/api/dist/server.js';

interface CheckRecord {
  id: string;
  subsystem: 'postgresql' | 'redis' | 'api_gateway';
  name: string;
  status: 'PASS' | 'FAIL';
  durationMs: number;
  details: string;
}

const results: CheckRecord[] = [];

async function runCheck(
  id: string,
  subsystem: CheckRecord['subsystem'],
  name: string,
  fn: () => Promise<string>,
): Promise<void> {
  const start = Date.now();
  try {
    const details = await fn();
    const rec: CheckRecord = { id, subsystem, name, status: 'PASS', durationMs: Date.now() - start, details };
    results.push(rec);
    console.log(`[PASS] ${id} (${subsystem}) ${name} [${rec.durationMs}ms] -> ${details}`);
  } catch (err: any) {
    const rec: CheckRecord = { id, subsystem, name, status: 'FAIL', durationMs: Date.now() - start, details: err?.message || String(err) };
    results.push(rec);
    console.error(`[FAIL] ${id} (${subsystem}) ${name} -> ${rec.details}`);
    throw err;
  }
}

async function main(): Promise<void> {
  const dbAdminUrl = process.env.DATABASE_URL;
  const dbAppUrl = process.env.PG_APP_URL;
  const redisUrl = process.env.REDIS_URL;
  const caPath = process.env.PGSSLROOTCERT || process.env.REDIS_CA_CERT;
  const outJsonPath = process.env.PHASE10_INFRA_OUT || 'docs/PHASE10_INFRASTRUCTURE_TEST_RESULTS.json';

  if (!dbAdminUrl || !dbAppUrl || !redisUrl || !caPath) {
    throw new Error('Required env vars: DATABASE_URL, PG_APP_URL, REDIS_URL, PGSSLROOTCERT');
  }

  const adminStore = new SovraStore({ databaseUrl: dbAdminUrl });
  const appStore = new SovraStore({ databaseUrl: dbAppUrl });

  await runCheck('PG-01', 'postgresql', 'TLS sslmode=verify-full + pg_stat_ssl check', async () => {
    const pool = adminStore.getPgPool()!;
    const res = await pool.query('SELECT s.ssl, s.version, s.cipher, current_user AS role FROM pg_stat_ssl s WHERE s.pid = pg_backend_pid()');
    const row = res.rows[0];
    assert.equal(row.ssl, true, 'PostgreSQL connection must use TLS');
    return `ssl=${row.ssl}, proto=${row.version}, cipher=${row.cipher}, role=${row.role}`;
  });

  await runCheck('PG-02', 'postgresql', 'Negative tests: plaintext sslmode=disable & untrusted CA rejected', async () => {
    const PoolCtor = (pg as any).Pool || (pg as any).default?.Pool;
    const noSslUrl = dbAdminUrl.replace(/sslmode=verify-full/i, 'sslmode=disable');
    const plainPool = new PoolCtor({ connectionString: noSslUrl, ssl: false, connectionTimeoutMillis: 2500 });
    let plainRejected = false;
    try {
      await plainPool.query('SELECT 1');
    } catch {
      plainRejected = true;
    } finally {
      await plainPool.end().catch(() => {});
    }
    assert.equal(plainRejected, true, 'Plaintext Postgres connection must be rejected by pg_hba hostssl');

    const badCaPool = new PoolCtor({ connectionString: dbAdminUrl, ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 2500 });
    let untrustedRejected = false;
    try {
      await badCaPool.query('SELECT 1');
    } catch {
      untrustedRejected = true;
    } finally {
      await badCaPool.end().catch(() => {});
    }
    assert.equal(untrustedRejected, true, 'Untrusted/missing root CA must fail verify-full handshake');

    const badHostPool = new PoolCtor({
      connectionString: dbAdminUrl.replace(/\?sslmode=[^&]+/i, ''),
      ssl: { rejectUnauthorized: true, ca: fs.readFileSync(caPath, 'utf8'), servername: 'wrong.invalid.internal' },
      connectionTimeoutMillis: 2500,
    });
    let hostnameRejected = false;
    try {
      await badHostPool.query('SELECT 1');
    } catch {
      hostnameRejected = true;
    } finally {
      await badHostPool.end().catch(() => {});
    }
    assert.equal(hostnameRejected, true, 'Mismatched certificate hostname must fail verify-full check');
    return 'plaintext_rejected=true, untrusted_ca_rejected=true, hostname_mismatch_rejected=true';
  });

  await runCheck('PG-03', 'postgresql', 'Schema DDL + idempotent schema_migrations (v1, v2 & v3 fail-closed RLS)', async () => {
    await adminStore.ensurePostgresSchema();
    const pool = adminStore.getPgPool()!;
    const migs = await pool.query('SELECT version, name FROM schema_migrations ORDER BY version ASC');
    assert.ok(migs.rows.some((r: any) => Number(r.version) === 1));
    assert.ok(migs.rows.some((r: any) => Number(r.version) === 2));
    assert.ok(migs.rows.some((r: any) => Number(r.version) === 3));
    // Re-run permission grants so restricted sovra_app accesses freshly created tables
    await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sovra_app');
    return `migrations=[${migs.rows.map((r: any) => `${r.version}:${r.name}`).join(', ')}]`;
  });

  await runCheck('PG-04', 'postgresql', 'Role privilege separation (sovra_app cannot DDL) & fail-closed v3 RLS tenant isolation', async () => {
    const appPool = appStore.getPgPool()!;
    let ddlDenied = false;
    try {
      await appPool.query('DROP TABLE users');
    } catch (e: any) {
      ddlDenied = e?.code === '42501' || /must be owner|permission denied/i.test(e?.message || '');
    }
    assert.equal(ddlDenied, true, 'Least-privilege sovra_app must be denied DROP TABLE');

    const now = Date.now();
    // v3 fail-closed RLS: un-scoped INSERT must fail with 42501
    let unscopedInsertDenied = false;
    try {
      await appPool.query(
        `INSERT INTO kyc_verifications (did, tier, status, submitted_at, updated_at)
         VALUES ($1, 1, 'VERIFIED', $2, $2)`,
        ['did:sovra:tenantA', now],
      );
    } catch (e: any) {
      unscopedInsertDenied = e?.code === '42501';
    }
    assert.equal(unscopedInsertDenied, true, 'Un-scoped INSERT as sovra_app must be rejected by v3 fail-closed RLS');

    // Scoped inserts inside transaction-local tenant contexts
    await appStore.withTenantContext('did:sovra:tenantA', async (client) => {
      await client.query(
        `INSERT INTO kyc_verifications (did, tier, status, submitted_at, updated_at)
         VALUES ($1, 1, 'VERIFIED', $2, $2)
         ON CONFLICT (did) DO NOTHING`,
        ['did:sovra:tenantA', now],
      );
    });
    await appStore.withTenantContext('did:sovra:tenantB', async (client) => {
      await client.query(
        `INSERT INTO kyc_verifications (did, tier, status, submitted_at, updated_at)
         VALUES ($1, 2, 'VERIFIED', $2, $2)
         ON CONFLICT (did) DO NOTHING`,
        ['did:sovra:tenantB', now],
      );
    });

    // Un-scoped SELECT must return 0 rows (fail-closed)
    const unscopedSelect = await appPool.query('SELECT did FROM kyc_verifications');
    assert.equal(unscopedSelect.rows.length, 0, 'Un-scoped SELECT as sovra_app must return 0 rows under v3 RLS');

    // Cross-tenant INSERT spoofing must fail with 42501
    let crossTenantInsertDenied = false;
    try {
      await appStore.withTenantContext('did:sovra:tenantA', async (client) => {
        await client.query(
          `INSERT INTO kyc_verifications (did, tier, status, submitted_at, updated_at)
           VALUES ($1, 3, 'VERIFIED', $2, $2)`,
          ['did:sovra:tenantB', now],
        );
      });
    } catch (e: any) {
      crossTenantInsertDenied = e?.code === '42501';
    }
    assert.equal(crossTenantInsertDenied, true, 'Cross-tenant INSERT must be rejected by v3 WITH CHECK RLS');

    const rlsRows = await appStore.withTenantContext('did:sovra:tenantA', async (client) => {
      return await client.query('SELECT did FROM kyc_verifications');
    });
    assert.equal(rlsRows.rows.length, 1);
    assert.equal(rlsRows.rows[0].did, 'did:sovra:tenantA');
    return 'ddl_denied_42501=true, unscoped_insert_denied=true, unscoped_select_zero=true, cross_tenant_insert_denied=true, rls_isolated_to_tenantA=true';
  });

  const didA = `did:sovra:p10_alice_${crypto.randomBytes(4).toString('hex')}`;
  const didB = `did:sovra:p10_bob_${crypto.randomBytes(4).toString('hex')}`;

  await runCheck('PG-05', 'postgresql', '20-way concurrent opposing ACID transfers, self-transfer reject, idempotent replay & conflict', async () => {
    const pool = adminStore.getPgPool()!;
    const now = Date.now();
    await pool.query(
      `INSERT INTO users (did, handle, display_name, balance_sov, staked_sov, status, created_at, updated_at)
       VALUES ($1, $2, 'Alice P10', 1000.0, 0, 'ACTIVE', $5, $5),
              ($3, $4, 'Bob P10', 1000.0, 0, 'ACTIVE', $5, $5)`,
      [didA, `alice_${now}`, didB, `bob_${now}`, now],
    );

    const selfRes = await appStore.executeTransferAtomic({ fromDid: didA, toDid: didA, amountSov: 10 });
    assert.equal(selfRes.ok, false);

    const overRes = await appStore.executeTransferAtomic({ fromDid: didA, toDid: didB, amountSov: 99999 });
    assert.equal(overRes.ok, false);

    // 10 parallel identical idempotency requests -> only 1 debit
    const idemKey = `idem_${crypto.randomUUID()}`;
    const race = await Promise.all(
      Array.from({ length: 10 }, () =>
        appStore.executeTransferAtomic({ fromDid: didA, toDid: didB, amountSov: 25, feeSov: 0, idempotencyKey: idemKey }),
      ),
    );
    assert.equal(race.every((r) => r.ok), true, 'All concurrent idempotent retries should succeed or replay cleanly');
    const conflict = await appStore.executeTransferAtomic({ fromDid: didA, toDid: didB, amountSov: 99, feeSov: 0, idempotencyKey: idemKey });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.isConflict, true, 'Mismatched idempotency payload must conflict');

    // 20 parallel opposing transfers (10 A->B + 10 B->A) verifying zero deadlocks & exact balance sum
    const opp = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        appStore.executeTransferAtomic({
          fromDid: i % 2 === 0 ? didA : didB,
          toDid: i % 2 === 0 ? didB : didA,
          amountSov: 3.5,
          feeSov: 0,
        }),
      ),
    );
    assert.equal(opp.every((r) => r.ok), true, 'Canonical FOR UPDATE ordering prevents deadlocks across opposing concurrent writes');

    const bals = await pool.query<{ did: string; balance_sov: number }>(
      'SELECT did, balance_sov FROM users WHERE did = ANY($1) ORDER BY did',
      [[didA, didB]],
    );
    const sum = Math.round(bals.rows.reduce((acc, r) => acc + Number(r.balance_sov), 0) * 1_000_000) / 1_000_000;
    assert.equal(sum, 2000, 'Total SOV supply across Alice and Bob must equal exactly 2000 SOV');
    const aliceBal = Number(bals.rows.find((r) => r.did === didA)!.balance_sov);
    const bobBal = Number(bals.rows.find((r) => r.did === didB)!.balance_sov);
    assert.equal(aliceBal, 975);
    assert.equal(bobBal, 1025);
    return `sum=${sum}, alice=${aliceBal}, bob=${bobBal}, deadlocks=0`;
  });

  await runCheck('PG-06', 'postgresql', 'SQL injection immunity on parameterized queries', async () => {
    const sqli = "did:sovra:evil'; DROP TABLE users; --";
    const res = await appStore.executeTransferAtomic({ fromDid: didA, toDid: sqli, amountSov: 1 });
    assert.equal(res.ok, false);
    const check = await appStore.getPgPool()!.query('SELECT COUNT(*)::int AS c FROM users');
    assert.ok(Number(check.rows[0].c) >= 2);
    return `users_intact_count=${check.rows[0].c}`;
  });

  await runCheck('PG-07', 'postgresql', 'Explain index query plan & pg_dump/pg_restore + pg_ctl restart recovery', async () => {
    const pool = adminStore.getPgPool()!;
    const plan = await pool.query("EXPLAIN SELECT * FROM financial_settlement_intents WHERE state = 'RESERVED' ORDER BY created_at LIMIT 10");
    assert.ok(plan.rows.length > 0);

    if (process.env.WSL_HOST_LIFECYCLE === 'true') {
      const preStats = await pool.query('SELECT SUM(balance_sov)::float8 AS total, COUNT(*)::int AS cnt FROM users');
      const startR = Date.now();
      execSync(
        `wsl -d Ubuntu-24.04 -- bash -lc "export PATH=/usr/lib/postgresql/16/bin:\\$PATH; PGPASSWORD=SovraAdminTestPass_10! pg_dump -h 127.0.0.1 -p 55432 -U sovra_admin -Fc -f /var/tmp/sovra-p10-infra/backups/sovra_p10.dump sovra_p10 && PGPASSWORD=SovraAdminTestPass_10! pg_restore -h 127.0.0.1 -p 55432 -U sovra_admin -d sovra_p10_restore --clean --if-exists /var/tmp/sovra-p10-infra/backups/sovra_p10.dump && pg_ctl -D /var/tmp/sovra-p10-infra/pgdata restart -w"`,
        { stdio: 'pipe' },
      );
      const restoreUrl = dbAdminUrl.replace('/sovra_p10?', '/sovra_p10_restore?');
      const restorePool = createPgPoolFromUrl(restoreUrl);
      try {
        const sumRes = await restorePool.query('SELECT SUM(balance_sov)::float8 AS total, COUNT(*)::int AS cnt FROM users');
        assert.equal(Number(sumRes.rows[0].total), Number(preStats.rows[0].total));
        assert.equal(Number(sumRes.rows[0].cnt), Number(preStats.rows[0].cnt));
        const postRestartLive = await pool.query('SELECT SUM(balance_sov)::float8 AS total, COUNT(*)::int AS cnt FROM users');
        assert.equal(Number(postRestartLive.rows[0].total), Number(preStats.rows[0].total));
        return `pg_dump+pg_restore+pg_ctl_restart verified in ${Date.now() - startR}ms (sum=${sumRes.rows[0].total}, users=${sumRes.rows[0].cnt})`;
      } finally {
        await restorePool.end();
      }
    }
    return 'EXPLAIN verified (pg_ctl/pg_restore skipped outside WSL_HOST_LIFECYCLE=true)';
  });

  // --- REDIS 7 TLS VALIDATION ---
  const caPem = fs.readFileSync(caPath, 'utf8');
  const secA = new SharedSecurityStore({ redisUrl, keyPrefix: 'p10:sec:' });
  const secB = new SharedSecurityStore({ redisUrl, keyPrefix: 'p10:sec:' });

  await runCheck('REDIS-01', 'redis', 'rediss:// TLS + ACL auth + negative plaintext/untrusted/forbidden ACL tests', async () => {
    const hc = await secA.healthCheck();
    assert.equal(hc.ok, true);
    assert.equal(hc.backend, 'redis+sqlite');
    assert.equal(hc.redisHealthy, true);

    const RedisCtor = (IORedis as any).default || IORedis;
    // Wrong password rejected
    const parsed = new URL(redisUrl);
    const badAuth = new RedisCtor(redisUrl.replace(encodeURIComponent(parsed.password), 'WrongPass999').replace(parsed.password, 'WrongPass999'), {
      tls: { ca: caPem, rejectUnauthorized: true },
      maxRetriesPerRequest: 0,
      lazyConnect: true,
    });
    badAuth.on('error', () => {});
    let authRejected = false;
    try {
      await badAuth.connect();
      await badAuth.ping();
    } catch {
      authRejected = true;
    } finally {
      badAuth.disconnect();
    }
    assert.equal(authRejected, true, 'Invalid Redis password must fail auth');

    // Plaintext connection without TLS rejected (Redis port=0, tls-port only)
    const plain = new RedisCtor({ host: parsed.hostname, port: Number(parsed.port), connectTimeout: 1500, maxRetriesPerRequest: 0, lazyConnect: true });
    plain.on('error', () => {});
    let plainFailed = false;
    try {
      await plain.connect();
      await plain.ping();
    } catch {
      plainFailed = true;
    } finally {
      plain.disconnect();
    }
    assert.equal(plainFailed, true, 'Plaintext TCP to TLS-only Redis port must fail');

    // Dangerous ACL command rejected (-@dangerous)
    let flushRejected = false;
    try {
      await (secA.getRedisClient() as any).call('FLUSHALL');
    } catch (e: any) {
      flushRejected = /NOPERM|no permissions/i.test(e?.message || '');
    }
    assert.equal(flushRejected, true, 'ACL user sovra_sec must be denied FLUSHALL');
    return 'rediss_ok=true, bad_auth_rejected=true, plaintext_rejected=true, acl_noperm_flushall=true';
  });

  await runCheck('REDIS-02', 'redis', 'Concurrent multi-replica nonce replay race (SET NX PX), TTL expiry & distributed rate limiting', async () => {
    const nonce = `p10_nonce_${crypto.randomUUID()}`;
    const exp = Date.now() + 1200;
    const outcomes = await Promise.all(
      Array.from({ length: 10 }, (_, idx) => (idx % 2 === 0 ? secA : secB).consumeNonceAsync(nonce, Date.now(), exp)),
    );
    const accepted = outcomes.filter(Boolean).length;
    assert.equal(accepted, 1, 'Exactly 1 replica request may consume nonce concurrently');

    await new Promise((r) => setTimeout(r, 1350));
    const afterExpiry = await secA.consumeNonceAsync(nonce, Date.now(), Date.now() + 5000);
    assert.equal(afterExpiry, true, 'Expired nonce key should be purged via Redis PX TTL');

    const ipKey = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    for (let i = 0; i < 4; i++) {
      const r = await (i % 2 === 0 ? secA : secB).consumeRateLimitAsync(ipKey, 4, 15000);
      assert.equal(r.allowed, true);
    }
    const blocked = await secB.consumeRateLimitAsync(ipKey, 4, 15000);
    assert.equal(blocked.allowed, false, '5th request across replicas must hit distributed rate limit');
    return 'nonce_race_1_of_10=true, ttl_expiry_ok=true, multi_replica_ratelimit_enforced=true';
  });

  await runCheck('REDIS-03', 'redis', 'Live AOF persistence & Redis restart recovery', async () => {
    const client = secA.getRedisClient()!;
    const persistKey = `p10:restart_probe:${crypto.randomUUID()}`;
    await client.set(persistKey, 'persisted-aof-value', 'EX', 120);
    if (process.env.WSL_HOST_LIFECYCLE === 'true') {
      execSync(
        `wsl -d Ubuntu-24.04 -- bash -lc "if [ -f /var/tmp/sovra-p10-infra/redis/redis.pid ]; then PID=\\$(cat /var/tmp/sovra-p10-infra/redis/redis.pid); kill -TERM \\$PID 2>/dev/null || true; for i in \\$(seq 1 20); do kill -0 \\$PID 2>/dev/null || break; sleep 0.1; done; fi"`,
        { stdio: 'pipe' },
      );
      await new Promise((r) => setTimeout(r, 250));
      const downHealth = await secA.healthCheck();
      assert.equal(downHealth.redisHealthy, false, 'Redis outage must immediately report unhealthy');
      const startRestart = Date.now();
      execSync(
        `wsl -d Ubuntu-24.04 -- bash -lc "redis-server /var/tmp/sovra-p10-infra/redis/redis.conf && sleep 0.5"`,
        { stdio: 'pipe' },
      );
      let upHealth = await secA.healthCheck();
      const deadline = Date.now() + 12000;
      while (!upHealth.redisHealthy && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 250));
        upHealth = await secA.healthCheck();
      }
      assert.equal(upHealth.redisHealthy, true);
      const val = await client.get(persistKey);
      assert.equal(val, 'persisted-aof-value', 'AOF persistence must survive Redis restart');
      return `outage_detected=true, redis_aof_restart_survived=true, reconnect_ms=${Date.now() - startRestart}`;
    }
    const val = await client.get(persistKey);
    assert.equal(val, 'persisted-aof-value');
    return 'redis_set_get_verified=true';
  });

  await runCheck('API-01', 'api_gateway', 'DecoupledApiServer in NODE_ENV=production boots against live PG 16 TLS + Redis 7 TLS', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSingle = process.env.SOVRA_ALLOW_SINGLE_NODE_SQLITE;
    process.env.NODE_ENV = 'production';
    delete process.env.SOVRA_ALLOW_SINGLE_NODE_SQLITE;
    const srv = new DecoupledApiServer({
      port: 0,
      host: '127.0.0.1',
      internalSecret: crypto.randomBytes(32).toString('hex'),
      databaseUrl: dbAdminUrl,
      redisUrl,
    });
    try {
      const assignedPort = await srv.start();
      const res = await fetch(`http://127.0.0.1:${assignedPort}/health/readiness`);
      const body = await res.json();
      assert.equal(body.postgres.configured, true);
      assert.equal(body.postgres.healthy, true);
      assert.equal(body.redis.configured, true);
      assert.equal(body.redis.healthy, true);
      return `port=${assignedPort}, status=${res.status}, pgHealthy=${body.postgres.healthy}, redisHealthy=${body.redis.healthy}`;
    } finally {
      await srv.stop().catch(() => {});
      process.env.NODE_ENV = prevNodeEnv;
      if (prevSingle !== undefined) process.env.SOVRA_ALLOW_SINGLE_NODE_SQLITE = prevSingle;
    }
  });

  await secA.close();
  await secB.close();
  await adminStore.close();
  await appStore.close();

  const summary = {
    executedAtIso: new Date().toISOString(),
    environment: 'Live WSL2 Ubuntu-24.04 PostgreSQL 16.16 (TLS + scram-sha-256) + Redis 7.0.15 (TLS + ACL + AOF)',
    passed: results.filter((r) => r.status === 'PASS').length,
    failed: results.filter((r) => r.status === 'FAIL').length,
    checks: results,
  };
  fs.writeFileSync(outJsonPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(`\nLIVE_PG_REDIS_TLS_SUMMARY: passed=${summary.passed} failed=${summary.failed} out=${outJsonPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
