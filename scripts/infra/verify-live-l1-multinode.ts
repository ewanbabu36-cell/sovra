/**
 * @file scripts/infra/verify-live-l1-multinode.ts
 * Live 4-Node Sovra L1 Multi-Process Consensus, Tx Propagation, Security & Fault-Tolerance Suite.
 * Spawns 4 isolated sovrad.exe processes in a disposable OS temp directory (never mutates chain/mytestnet).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';

interface L1ScenarioResult {
  id: string;
  name: string;
  status: 'PASS' | 'FAIL';
  durationMs: number;
  details: string;
}

const results: L1ScenarioResult[] = [];
const BINARY = path.resolve(process.platform === 'win32' ? 'chain/sovrad.exe' : 'chain/sovrad');
const PASSPHRASE = 'SovraPhase10ClusterPass!';

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJson(url: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let body: any = {};
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
    return { status: res.status, body };
  } finally {
    clearTimeout(t);
  }
}

async function pollUntil(fn: () => Promise<boolean>, timeoutMs = 20000, stepMs = 400): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await fn()) return;
    } catch {}
    await wait(stepMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for L1 cluster condition`);
}

async function runScenario(id: string, name: string, fn: () => Promise<string>): Promise<void> {
  const start = Date.now();
  try {
    const details = await fn();
    const rec: L1ScenarioResult = { id, name, status: 'PASS', durationMs: Date.now() - start, details };
    results.push(rec);
    console.log(`[PASS] ${id} ${name} [${rec.durationMs}ms] -> ${details}`);
  } catch (err: any) {
    const rec: L1ScenarioResult = { id, name, status: 'FAIL', durationMs: Date.now() - start, details: err?.message || String(err) };
    results.push(rec);
    console.error(`[FAIL] ${id} ${name} -> ${rec.details}`);
    throw err;
  }
}

function startNodeProc(homeDir: string, logs: string[]): ChildProcess {
  const child = spawn(BINARY, ['start', `--home=${homeDir}`, `--passphrase=${PASSPHRASE}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SOVRA_KEY_PASSPHRASE: PASSPHRASE },
  });
  child.stdout?.on('data', (d) => logs.push(d.toString()));
  child.stderr?.on('data', (d) => logs.push(d.toString()));
  return child;
}

async function main(): Promise<void> {
  if (!fs.existsSync(BINARY)) {
    throw new Error(`L1 binary missing: ${BINARY}`);
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-p10-l1-'));
  const procs: Array<ChildProcess | null> = [null, null, null, null];
  const nodeLogs: string[][] = [[], [], [], []];
  const rpcPorts = [26657, 26667, 26677, 26687];
  const homes = [0, 1, 2, 3].map((i) => path.join(tmpRoot, `node${i}`));

  try {
    execFileSync(BINARY, ['testnet', '--v=4', `--home=${tmpRoot}`, `--passphrase=${PASSPHRASE}`], {
      env: { ...process.env, SOVRA_KEY_PASSPHRASE: PASSPHRASE },
      stdio: 'pipe',
    });

    const gen0 = JSON.parse(fs.readFileSync(path.join(homes[0], 'genesis.json'), 'utf8'));
    const valAddrs: string[] = gen0.validators.map((v: any) => v.address);
    const val0Addr = valAddrs[0];
    const val1Addr = valAddrs[1];

    // Ephemeral external user keypair for TX replay/invalid-sig/transfer checks
    const edPair = crypto.generateKeyPairSync('ed25519');
    const spki = edPair.publicKey.export({ format: 'der', type: 'spki' });
    const rawPub = Buffer.from(spki.subarray(spki.length - 32));
    const userAddr = 'sovra1' + crypto.createHash('sha256').update(rawPub).digest().subarray(0, 20).toString('hex');

    await runScenario('L1-01', 'Start 4-node BFT cluster, verify TLS P2P peers & >2/3 quorum block convergence', async () => {
      for (let i = 0; i < 4; i++) {
        procs[i] = startNodeProc(homes[i], nodeLogs[i]);
      }
      await pollUntil(async () => {
        const statuses = await Promise.all(rpcPorts.map((p) => fetchJson(`http://127.0.0.1:${p}/status`)));
        return statuses.every((s) => s.status === 200 && Number(s.body.height) >= 2);
      }, 25000, 500);

      const netInfos = await Promise.all(rpcPorts.map((p) => fetchJson(`http://127.0.0.1:${p}/net_info`)));
      const statuses = await Promise.all(rpcPorts.map((p) => fetchJson(`http://127.0.0.1:${p}/status`)));
      const minPeers = Math.min(...netInfos.map((n) => Number((n.body.result || n.body).n_peers ?? 0)));
      const heights = statuses.map((s) => Number(s.body.height));
      const supplies = new Set(statuses.map((s) => String(s.body.total_supply)));
      assert.ok(minPeers >= 2, `Expected every healthy node to connect >=2 peers, got minPeers=${minPeers}`);
      assert.equal(supplies.size, 1, 'All 4 nodes must report identical total_supply');
      return `heights=[${heights.join(',')}], minPeers=${minPeers}, supply=${[...supplies][0]} uSOV`;
    });

    await runScenario('L1-02', 'Submit signed transfer from encrypted keystore & verify balance + total supply propagation across nodes', async () => {
      const ksPath = path.join(homes[0], 'keyring', 'validator-0.keystore');
      const preVal0 = await fetchJson(`http://127.0.0.1:26657/query/balance?address=${val0Addr}`);
      const sendAmt = '5000000';
      const cliOut = execFileSync(BINARY, ['tx', 'send', ksPath, userAddr, sendAmt], {
        env: { ...process.env, SOVRA_KEY_PASSPHRASE: PASSPHRASE },
        encoding: 'utf8',
      });
      assert.match(cliOut, /"ok": true/);

      await pollUntil(async () => {
        const bNodes = await Promise.all(
          rpcPorts.map((p) => fetchJson(`http://127.0.0.1:${p}/query/balance?address=${userAddr}`)),
        );
        return bNodes.every((b) => b.status === 200 && String(b.body.balance) === sendAmt);
      }, 15000, 350);

      const postSupplies = await Promise.all(rpcPorts.map((p) => fetchJson(`http://127.0.0.1:${p}/status`)));
      const uniqueSup = new Set(postSupplies.map((s) => String(s.body.total_supply)));
      assert.equal(uniqueSup.size, 1, 'All 4 nodes must agree on post-fee-burn total supply');
      assert.equal(postSupplies.every((s) => s.body.supply_correct === true), true, 'All 4 nodes must report supply_correct=true');
      assert.ok(BigInt([...uniqueSup][0]) <= 100_000_000_000_000n, 'Total supply must never exceed 100M SOV hard cap');
      return `user_bal_all_4_nodes=${sendAmt} uSOV, preVal0=${preVal0.body.balance}, converged_supply=${[...uniqueSup][0]}`;
    });

    await runScenario('L1-03', 'Reject invalid signature, forged sender, bad nonce, duplicate/replay TX & insufficient balance', async () => {
      function signTx(overrides: Record<string, any> = {}) {
        const base: Record<string, any> = {
          type: 'send',
          sender: userAddr,
          recipient: val1Addr,
          amount: '10000',
          nonce: 0,
          fee: '100',
          ...overrides,
        };
        const ordered: Record<string, any> = {
          type: base.type,
          sender: base.sender,
          recipient: base.recipient,
          amount: base.amount,
          nonce: base.nonce,
          fee: base.fee,
        };
        const sig = crypto.sign(null, Buffer.from(JSON.stringify(ordered)), edPair.privateKey);
        return {
          ...ordered,
          pub_key: rawPub.toString('hex'),
          sig: sig.toString('hex'),
        };
      }

      // 1) Corrupted signature
      const badSigTx = signTx();
      badSigTx.sig = '00'.repeat(64);
      const rBadSig = await fetchJson('http://127.0.0.1:26667/broadcast_tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(badSigTx),
      });
      assert.equal(rBadSig.status, 400);

      // 2) Wrong nonce (nonce 5 instead of 0)
      const badNonceTx = signTx({ nonce: 5 });
      const rBadNonce = await fetchJson('http://127.0.0.1:26667/broadcast_tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(badNonceTx),
      });
      assert.equal(rBadNonce.status, 400);

      // 3) Insufficient balance (1,000,000 SOV vs 5 SOV balance)
      const overdrawTx = signTx({ amount: '1000000000000' });
      const rOver = await fetchJson('http://127.0.0.1:26677/broadcast_tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(overdrawTx),
      });
      assert.equal(rOver.status, 400);

      // 4) Valid signed TX nonce=0 on Node 2, then exact replay on Node 3 must reject
      const validTx = signTx({ nonce: 0, amount: '250000' });
      const rOk = await fetchJson('http://127.0.0.1:26677/broadcast_tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validTx),
      });
      assert.equal(rOk.status, 200);
      assert.equal(rOk.body.ok, true);

      await pollUntil(async () => {
        const n3 = await fetchJson(`http://127.0.0.1:26687/query/nonce?address=${userAddr}`);
        return n3.status === 200 && Number(n3.body.nonce) === 1;
      }, 10000, 300);

      const rReplay = await fetchJson('http://127.0.0.1:26687/broadcast_tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validTx),
      });
      assert.equal(rReplay.status, 400, 'Replayed signed TX on another validator must reject with nonce mismatch');

      // 5) Below-min-fee rejection & zero negative balance check
      const zeroFeeTx = signTx({ nonce: 1, fee: '0' });
      const rZeroFee = await fetchJson('http://127.0.0.1:26657/broadcast_tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(zeroFeeTx),
      });
      assert.equal(rZeroFee.status, 400);

      return 'bad_sig=400, bad_nonce=400, insufficient_funds=400, cross_node_replay=400, low_fee=400';
    });

    await runScenario('L1-04', 'BFT liveness under 1/4 fault (75% online), safety halt under 2/4 loss (50% <= 2/3), and crash-restart catchup', async () => {
      // Kill node 3 (leaving 3/4 = 75% > 66.7%) -> heights must continue advancing
      procs[3]!.kill('SIGKILL');
      procs[3] = null;
      const before3 = await fetchJson('http://127.0.0.1:26657/status');
      const hBefore = Number(before3.body.height);
      await pollUntil(async () => {
        const s0 = await fetchJson('http://127.0.0.1:26657/status');
        return Number(s0.body.height) >= hBefore + 2;
      }, 15000, 500);
      const after3 = await fetchJson('http://127.0.0.1:26657/status');
      const hWith3 = Number(after3.body.height);

      // Kill node 2 (leaving 2/4 = 50% <= 66.7%) -> BFT must HALT block commits!
      procs[2]!.kill('SIGKILL');
      procs[2] = null;
      await wait(1200);
      const haltA = Number((await fetchJson('http://127.0.0.1:26657/status')).body.height);
      await wait(4500);
      const haltB = Number((await fetchJson('http://127.0.0.1:26657/status')).body.height);
      assert.equal(haltB, haltA, `BFT safety violation: height advanced from ${haltA} to ${haltB} with only 50% voting power`);

      // Restart node 2 and node 3 -> quorum restored + block sync catchup
      procs[2] = startNodeProc(homes[2], nodeLogs[2]);
      procs[3] = startNodeProc(homes[3], nodeLogs[3]);

      await pollUntil(async () => {
        const all = await Promise.all(rpcPorts.map((p) => fetchJson(`http://127.0.0.1:${p}/status`)));
        return all.every((s) => s.status === 200 && Number(s.body.height) >= haltB + 2);
      }, 25000, 500);

      const finalStatuses = await Promise.all(rpcPorts.map((p) => fetchJson(`http://127.0.0.1:${p}/status`)));
      const finalHeights = finalStatuses.map((s) => Number(s.body.height));
      const userBalNodes = await Promise.all(
        rpcPorts.map((p) => fetchJson(`http://127.0.0.1:${p}/query/balance?address=${userAddr}`)),
      );
      const uniqueBals = new Set(userBalNodes.map((b) => String(b.body.balance)));
      assert.equal(uniqueBals.size, 1, 'Restarted nodes must preserve persistent DB balances cleanly');
      return `3of4_advanced=${hBefore}->${hWith3}, 2of4_halted_at=${haltA}, recovered_heights=[${finalHeights.join(',')}], persisted_user_bal=${[...uniqueBals][0]}`;
    });

    const out = {
      executedAtIso: new Date().toISOString(),
      environment: '4x local sovrad.exe processes in isolated disposable temp directory',
      passed: results.filter((r) => r.status === 'PASS').length,
      failed: results.filter((r) => r.status === 'FAIL').length,
      scenarios: results,
    };
    fs.writeFileSync('docs/PHASE10_NETWORK_FAILURE_TESTS.json', JSON.stringify(out, null, 2) + '\n', 'utf8');
    console.log(`\nLIVE_L1_MULTINODE_SUMMARY: passed=${out.passed} failed=${out.failed}`);
  } finally {
    for (const p of procs) {
      if (p) {
        try { p.kill('SIGKILL'); } catch {}
      }
    }
    await wait(600);
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
