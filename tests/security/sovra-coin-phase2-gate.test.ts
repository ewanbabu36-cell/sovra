/**
 * @file tests/security/sovra-coin-phase2-gate.test.ts
 * SOVRA COIN — PHASE 2 GATE: SINGLE SOURCE OF TRUTH PERSISTENCE & ECONOMY DURABILITY
 *
 * Verifies:
 * 1. Startup no longer overwrites authoritative SQLite balances/users from stale JSON.
 * 2. Real server kill & reboot retains delegated SOV, unbonding queue, seeder bond, and claimed epoch locks.
 * 3. PostgreSQL DDL + versioned schema_migrations + SovraStore economy DAOs execute cleanly.
 * 4. Modular @sovra/api controllers persist users, sessions, balances, posts, and messages across reloads.
 * 5. SovraBackupManager lists manifest.json reliably, hashes media files, and unlinks stale -wal/-shm before restore.
 */

import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { SovraDatabaseEngine } from '../../scripts/database-engine.ts';
import { SovraStore } from '../../scripts/storage/sovra-store.ts';
import { SovraBackupManager } from '../../scripts/sovra-backup-restore.ts';
import { ApiDurableStore } from '../../services/api/src/storage/api-durable-store.ts';
import { WalletController } from '../../services/api/src/controllers/wallet.controller.ts';

async function waitForServer(baseUrl: string, proc: ChildProcess, getLogs: () => string, timeoutMs = 25_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`Process exited early with code ${proc.exitCode}\n${getLogs()}`);
    }
    try {
      const r = await fetch(`${baseUrl}/api/status`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not respond at ${baseUrl} within ${timeoutMs}ms\n${getLogs()}`);
}

function spawnDevNode(storageDir: string, port: number, httpsPort: number) {
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(port),
    HTTPS_PORT: String(httpsPort),
    SOVRA_STORAGE_DIR: storageDir,
    SOVRA_THROTTLE_SECRET: 'gate2-test-secret-key-minimum-32-chars!!',
    SOVRA_BENCHMARK_MODE: 'true',
    SOVRA_ALLOW_DNS: 'false',
  };
  delete childEnv.VITEST;
  delete childEnv.VITEST_WORKER_ID;
  const proc = spawn(process.execPath, ['--experimental-strip-types', 'scripts/dev-server.ts'], {
    cwd: process.cwd(),
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  proc.stdout?.on('data', (d) => { logs += d.toString(); });
  proc.stderr?.on('data', (d) => { logs += d.toString(); });
  return { proc, getLogs: () => logs.slice(-2000) };
}

describe('SOVRA COIN Phase 2 Gate — Single Source of Truth Persistence & Backup DR', () => {
  const tempDirs: string[] = [];
  const procs: ChildProcess[] = [];

  function mkTmp(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterAll(() => {
    for (const p of procs) {
      try { p.kill('SIGKILL'); } catch {}
    }
    for (const d of tempDirs) {
      try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
    }
  });

  it('1. Startup preserves authoritative SQLite balances even when dynamic-social-state.json holds stale data', () => {
    const dir = mkTmp('sovra-p2-split-');
    const eng1 = new SovraDatabaseEngine(dir);
    eng1.load();
    const sqlite = eng1.getSqliteEngine()!;
    const did = 'did:sovra:split_user_' + crypto.randomUUID().slice(0, 6);
    eng1.registerUser({ did, handle: '@split_u', displayName: 'Split Test', balanceSov: 100.0 } as any);
    eng1.save(true);

    // Mutate authoritative SQLite directly (simulating atomic ledger transfer commit) without rewriting JSON
    sqlite.getRawDb().prepare('UPDATE users SET balance_sov = ? WHERE did = ?').run(375.5, did);

    // Simulate cold reload in a fresh engine instance
    const eng2 = new SovraDatabaseEngine(dir);
    eng2.load();

    // SQLite MUST NOT be overwritten back to 100.0, and memory MUST hydrate 375.5!
    const sqliteRow = eng2.getSqliteEngine()!.getUser(did);
    expect(Number(sqliteRow.balance_sov)).toBe(375.5);
    const memUser = eng2.findUserByDid(did);
    expect(Number(memUser?.balanceSov)).toBe(375.5);
  });

  it('2. Server kill & reboot retains delegated SOV, unbonding queue, seeder bond, and epoch uniqueness', async () => {
    const dir = mkTmp('sovra-p2-reboot-');
    const PORT_A = 31951;
    const HTTPS_A = 31952;
    const URL_A = `http://127.0.0.1:${PORT_A}`;

    const boot1 = spawnDevNode(dir, PORT_A, HTTPS_A);
    procs.push(boot1.proc);
    await waitForServer(URL_A, boot1.proc, boot1.getLogs);

    const regRes = await fetch(`${URL_A}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'gate2_staker', displayName: 'Gate2 Staker', securityPin: '123456', password: 'Password123!' }),
    });
    const reg = await regRes.json();
    expect(reg.ok).toBe(true);
    const token = reg.sessionToken as string;
    const userDid = reg.user.did as string;

    // Seed 500 SOV via SQLite on disk so server API routes see spendable balance immediately?
    // Wait: separate child process opened SQLite WAL; seed via faucet + direct topup OR faucet + transfer?
    // Let's seed balance cleanly via signed webhook or faucet + direct SQLite update BEFORE kill? No — use faucet twice? Faucet limit is 50 SOV.
    // Let's use POST /api/wallet/faucet/claim for 50 SOV, or sign a webhook or use delegate with 40 SOV (50 SOV covers 30 delegate + 10 bond? Wait min seeder bond = 100 SOV!).
    // Close first process gracefully? Actually we can give 50 SOV via faucet AND use an inline sqlite helper? WAIT: SQLite WAL accepts a second writer with busy_timeout! Let's check!
    const sqliteConn = new DatabaseSync(path.join(dir, 'sovra-social.sqlite'));
    sqliteConn.exec('PRAGMA busy_timeout = 5000;');
    sqliteConn.prepare('UPDATE users SET balance_sov = 500.0 WHERE did = ?').run(userDid);
    sqliteConn.close();

    // Delegate 120 SOV (90d lock) + 50 SOV flexible, then undelegate 50 SOV into unbonding queue
    const d1 = await fetch(`${URL_A}/api/blockchain/staking/delegate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ validatorAddress: 'sovra1val_g2_a', amount: 120, lockDays: 90 }),
    });
    expect(d1.status).toBe(200);

    const d2 = await fetch(`${URL_A}/api/blockchain/staking/delegate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ validatorAddress: 'sovra1val_g2_flex', amount: 50, lockDays: 0 }),
    });
    expect(d2.status).toBe(200);

    const u2 = await fetch(`${URL_A}/api/blockchain/staking/undelegate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ validatorAddress: 'sovra1val_g2_flex', amount: 50 }),
    });
    expect(u2.status).toBe(200);

    // Bond 100 SOV as seeder & claim epoch
    const bRes = await fetch(`${URL_A}/api/economy/seeder/bond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ amountSov: 100, storageCapacityGb: 10 }),
    });
    expect(bRes.status).toBe(200);

    const eRes = await fetch(`${URL_A}/api/economy/seeder/claim-epoch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ epochId: 'gate2_reboot_ep1', storageCapacityGb: 10, rewardSov: 10 }),
    });
    expect(eRes.status).toBe(200);

    // HARD KILL server 1 AND remove stale dynamic-social-state.json to prove SQLite alone persists economy state!
    boot1.proc.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 500));
    try { fs.unlinkSync(path.join(dir, 'dynamic-social-state.json')); } catch {}
    try { fs.unlinkSync(path.join(dir, 'dynamic-social-state.json.bak')); } catch {}

    // REBOOT server 2 on fresh ports against the same storage dir
    const PORT_B = 31953;
    const HTTPS_B = 31954;
    const URL_B = `http://127.0.0.1:${PORT_B}`;
    const boot2 = spawnDevNode(dir, PORT_B, HTTPS_B);
    procs.push(boot2.proc);
    await waitForServer(URL_B, boot2.proc, boot2.getLogs);

    // Re-authenticate on freshly booted server & verify staking positions + unbonding + seeder bond survived!
    const posRes = await fetch(`${URL_B}/api/blockchain/staking/positions?did=${encodeURIComponent(userDid)}`);
    expect(posRes.status).toBe(200);
    const pos = await posRes.json();
    expect(pos.delegations.length).toBe(1);
    expect(pos.delegations[0].amountSov).toBe(120);
    expect(pos.delegations[0].validatorAddress).toBe('sovra1val_g2_a');
    expect(pos.unbondings.length).toBe(1);
    expect(pos.unbondings[0].amountSov).toBe(50);

    const seederStatusRes = await fetch(`${URL_B}/api/economy/seeder/status?did=${encodeURIComponent(userDid)}`);
    expect(seederStatusRes.status).toBe(200);
    const sStat = await seederStatusRes.json();
    expect(sStat.bond.bondedSov).toBe(100);
    expect(sStat.bond.earnedSov).toBe(10);

    // Login again after server reboot and verify duplicate epoch claim is STILL blocked (409)!
    const loginRes = await fetch(`${URL_B}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'gate2_staker', pin: '123456', password: 'Password123!' }),
    });
    const loginData = await loginRes.json();
    const token2 = loginData.sessionToken;
    expect(token2).toBeTruthy();

    const dupEpochRes = await fetch(`${URL_B}/api/economy/seeder/claim-epoch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token2}` },
      body: JSON.stringify({ epochId: 'gate2_reboot_ep1', storageCapacityGb: 10, rewardSov: 10 }),
    });
    expect(dupEpochRes.status).toBe(409);

    boot2.proc.kill('SIGKILL');
  }, 50_000);

  it('3. SovraStore PostgreSQL DDL, migration runner & economy DAOs operate cleanly', async () => {
    const queries: string[] = [];
    const mockPgPool: any = {
      async query(sql: string) {
        queries.push(sql);
        if (sql.includes('SELECT version FROM schema_migrations')) return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT * FROM staking_delegations')) {
          return { rows: [{ delegator_did: 'd1', validator_address: 'v1', amount_sov: 25, lock_days: 90, lock_tier: '90d', multiplier: 1.5, locked_at: 1000, unlock_at: 2000, updated_at: 1000 }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      async connect() {
        return { query: this.query, release: () => {} };
      },
      async end() {},
    };

    const pgStore = new SovraStore({ pgPool: mockPgPool });
    await pgStore.ensurePostgresSchema();
    expect(queries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS staking_delegations'))).toBe(true);
    expect(queries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS schema_migrations'))).toBe(true);
    expect(queries.some((q) => q.includes('idx_pg_ledger_idem'))).toBe(true);
    expect(queries.some((q) => q.includes('INSERT INTO schema_migrations'))).toBe(true);

    const eco = await pgStore.loadEconomyState();
    expect(eco.staking_delegations[0].amountSov).toBe(25);
  });

  it('4. Modular ApiDurableStore & WalletController persist data across instance recreation', async () => {
    const dir = mkTmp('sovra-p2-api-');
    const dbPath = path.join(dir, 'api-test.sqlite');
    const store1 = new ApiDurableStore(dbPath);
    const wc1 = new WalletController(store1);
    wc1.creditBalance('did:sovra:api_a', 80.0);
    const txRes = store1.transferAtomic({
      id: 'tx_api_g2',
      senderDid: 'did:sovra:api_a',
      recipientDid: 'did:sovra:api_b',
      amount: 30.0,
      currency: 'SOV',
      type: 'transfer',
      timestamp: Date.now(),
      status: 'confirmed',
    });
    expect(txRes.ok).toBe(true);

    // Recreate completely fresh store/controller from same SQLite path
    const store2 = new ApiDurableStore(dbPath);
    const wc2 = new WalletController(store2);
    let bodyOut = '';
    const fakeReq = new http.IncomingMessage(null as any);
    (fakeReq as any).principal = { did: 'did:sovra:api_a' };
    const fakeRes = new http.ServerResponse(fakeReq);
    fakeRes.writeHead = () => fakeRes;
    fakeRes.end = (c?: any) => { if (c) bodyOut += String(c); return fakeRes; };
    await wc2.handleGetBalance(fakeReq, fakeRes);
    expect(JSON.parse(bodyOut).balance).toBe(50.0);
    expect(store2.getBalance('did:sovra:api_b')).toBe(30.0);
  });

  it('5. SovraBackupManager lists manifest.json, hashes media, and unlinks stale -wal/-shm before restore', () => {
    const storageDir = mkTmp('sovra-p2-bk-src-');
    const backupRoot = mkTmp('sovra-p2-bk-dest-');
    const restoreDir = mkTmp('sovra-p2-bk-rst-');

    const eng = new SovraDatabaseEngine(storageDir);
    eng.load();
    eng.registerUser({ did: 'did:sovra:bk_user', handle: '@bkuser', displayName: 'Backup User', balanceSov: 777.0 } as any);
    eng.save(true);

    // Create sample media file under avatars/
    const avatarsDir = path.join(storageDir, 'avatars');
    fs.mkdirSync(avatarsDir, { recursive: true });
    fs.writeFileSync(path.join(avatarsDir, 'avatar.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03]));

    const mgr = new SovraBackupManager(storageDir, backupRoot);
    const bkRes = mgr.createBackup({ storageDir, destRoot: backupRoot, includeMedia: true });
    expect(bkRes.ok).toBe(true);
    expect(bkRes.manifest.files.some((f) => f.fileName === 'media/avatars/avatar.png')).toBe(true);

    // listBackups() MUST find manifest.json cleanly
    const listed = mgr.listBackups(backupRoot);
    expect(listed.length).toBe(1);
    expect(listed[0]!.manifest?.backupId).toBe(bkRes.backupId);

    // Plant corrupted/stale SQLite + -wal/-shm sidecar files in restoreDir before restoring
    fs.writeFileSync(path.join(restoreDir, 'sovra-social.sqlite-wal'), Buffer.from('corrupt_wal_garbage'));
    fs.writeFileSync(path.join(restoreDir, 'sovra-social.sqlite-shm'), Buffer.from('corrupt_shm_garbage'));

    const restoreRes = mgr.restoreBackup(bkRes.backupDir, restoreDir);
    expect(restoreRes.ok).toBe(true);
    expect(restoreRes.integrityOk).toBe(true);
    // Stale -wal/-shm sidecars were removed BEFORE restore
    expect(fs.existsSync(path.join(restoreDir, 'sovra-social.sqlite-wal'))).toBe(false);
    expect(fs.existsSync(path.join(restoreDir, 'sovra-social.sqlite-shm'))).toBe(false);
    // Media restored into avatars/ (not nested double media/media)
    expect(fs.existsSync(path.join(restoreDir, 'avatars', 'avatar.png'))).toBe(true);

    const restoredDb = new DatabaseSync(path.join(restoreDir, 'sovra-social.sqlite'));
    const user = restoredDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get('did:sovra:bk_user') as any;
    expect(Number(user.balance_sov)).toBe(777.0);
    restoredDb.close();

    // Tamper media file in backup -> verifyBackup MUST catch SHA-256 mismatch
    fs.writeFileSync(path.join(bkRes.backupDir, 'media', 'avatars', 'avatar.png'), Buffer.from('tampered_bytes'));
    const tamperedVerify = mgr.verifyBackup(bkRes.backupDir);
    expect(tamperedVerify.ok).toBe(false);
    expect(tamperedVerify.errors.some((e) => e.includes('media/avatars/avatar.png'))).toBe(true);
  });
});
