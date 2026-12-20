import { describe, it, expect } from 'vitest';
import {
  generateZkRangeProof,
  verifyZkRangeProof,
} from '../../packages/crypto/src/zk.ts';
import { handleZkRoutes } from '../../scripts/routes/zk.routes.ts';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';

function createMockReqRes(method: string, url: string, body?: any) {
  const req = new EventEmitter() as any;
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json' };

  let statusCode = 200;
  let responseData = '';
  const headers: Record<string, string> = {};

  const res = {
    writeHead(code: number, hdrs?: Record<string, string>) {
      statusCode = code;
      if (hdrs) Object.assign(headers, hdrs);
      return res;
    },
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    end(data?: string) {
      if (data) responseData += data;
      res.emit?.('finish');
    },
  } as any;

  process.nextTick(() => {
    if (body) {
      req.emit('data', Buffer.from(JSON.stringify(body)));
    }
    req.emit('end');
  });

  return {
    req,
    res,
    getResponse: () => ({
      statusCode,
      headers,
      body: responseData,
      json: () => JSON.parse(responseData || '{}'),
    }),
  };
}

describe('Target ZK Range Proofs - Zero-Toxic-Waste BN254 Pedersen Bit-OR Verification', () => {
  it('ensures compromised toxic waste trapdoor constants have been purged from zk.ts', () => {
    const zkSource = fs.readFileSync(path.resolve(process.cwd(), 'packages/crypto/src/zk.ts'), 'utf8');
    expect(zkSource).not.toContain('RANGE_ALPHA');
    expect(zkSource).not.toContain('DEFAULT_RANGE_PROOF_VKEY');
  });

  it('generates genuine zero-toxic-waste range proof when privateValue >= threshold (Age 25 >= 18)', () => {
    const { proof, publicSignals } = generateZkRangeProof({
      privateValue: 25,
      threshold: 18,
      nullifierSeed: `user_age_seed_${Date.now()}`,
    });

    expect(proof).toBeDefined();
    expect(proof.protocol).toBe('pedersen-bit-or-v1');
    expect(proof.bitProofs.length).toBeGreaterThanOrEqual(32);
    expect(publicSignals).toHaveLength(2);
    expect(publicSignals[0]).toBe('18');

    const result = verifyZkRangeProof(proof, publicSignals[0], publicSignals[1]);
    expect(result.valid).toBe(true);
    expect(result.reason).toBe('OK');
  });

  it('generates genuine range proof for solvency (Balance 50,000 SOV >= 10,000 SOV Escrow)', () => {
    const { proof, publicSignals } = generateZkRangeProof({
      privateValue: 50000,
      threshold: 10000,
      nullifierSeed: `solvency_seed_${Date.now()}`,
    });

    const result = verifyZkRangeProof(proof, publicSignals[0], publicSignals[1]);
    expect(result.valid).toBe(true);
    expect(result.reason).toBe('OK');
  });

  it('strictly rejects generating range proof when privateValue < threshold (Fail-Closed Prover)', () => {
    expect(() => {
      generateZkRangeProof({
        privateValue: 16,
        threshold: 18,
      });
    }).toThrow(/is strictly less than required threshold/i);
  });

  it('rejects tampered threshold in public signals', () => {
    const { proof, publicSignals } = generateZkRangeProof({
      privateValue: 30,
      threshold: 21,
      nullifierSeed: `tamper_test_${Date.now()}`,
    });

    // Tamper public threshold: claim threshold was 25 instead of 21
    const result = verifyZkRangeProof(proof, '25', publicSignals[1]);

    expect(result.valid).toBe(false);
    expect(result.reason).toContain('threshold mismatch');
  });

  it('rejects tampered nullifier in public signals', () => {
    const { proof, publicSignals } = generateZkRangeProof({
      privateValue: 30,
      threshold: 21,
      nullifierSeed: `nullifier_tamper_${Date.now()}`,
    });

    const result = verifyZkRangeProof(proof, publicSignals[0], '99999999999999999999');

    expect(result.valid).toBe(false);
    expect(result.reason).toContain('nullifier mismatch');
  });

  it('rejects tampered curve coordinates in aggregate commitment or bit commitments', () => {
    const { proof, publicSignals } = generateZkRangeProof({
      privateValue: 25,
      threshold: 18,
      nullifierSeed: `coord_tamper_${Date.now()}`,
    });

    const forgedProof = {
      ...proof,
      bitProofs: proof.bitProofs.map((bp, idx) =>
        idx === 0 ? { ...bp, e0: (BigInt(bp.e0) + 1n).toString() } : bp
      ),
    };

    const result = verifyZkRangeProof(forgedProof, publicSignals[0], publicSignals[1]);
    expect(result.valid).toBe(false);
  });

  it('POST /api/zk/attest/selective-disclosure verifies authentic range proof and upgrades to VERIFIED_GROTH16', async () => {
    const subjectDid = `did:sovra:zk_user_${Date.now()}`;
    const { proof, publicSignals } = generateZkRangeProof({
      privateValue: 28,
      threshold: 21,
      nullifierSeed: `attest_seed_${Date.now()}`,
    });

    const { req, res, getResponse } = createMockReqRes('POST', '/api/zk/attest/selective-disclosure', {
      subjectDid,
      claimType: 'age_over_21',
      threshold: 21,
      proof,
      publicSignals,
      requireProof: true,
    });

    const handled = await handleZkRoutes(req, res);
    expect(handled).toBe(true);

    const resp = getResponse();
    expect(resp.statusCode).toBe(200);
    const json = resp.json();
    expect(json.ok).toBe(true);
    expect(json.verificationStatus).toBe('VERIFIED_GROTH16');
    expect(json.claimVerified).toBe(true);
    expect(json.cryptographicallyVerified).toBe(true);
    expect(json.leakedPrivateData).toBe(false);
    expect(json.credential.claimVerified).toBe(true);
    expect(json.credential.nullifierHash).toBe(publicSignals[1]);
  });

  it('POST /api/zk/attest/selective-disclosure rejects forged range proof when requireProof: true', async () => {
    const subjectDid = `did:sovra:zk_attacker_${Date.now()}`;
    const { proof } = generateZkRangeProof({
      privateValue: 28,
      threshold: 21,
      nullifierSeed: `forge_seed_${Date.now()}`,
    });

    // Tamper with public signals
    const forgedSignals = ['21', '123456789123456789'];

    const { req, res, getResponse } = createMockReqRes('POST', '/api/zk/attest/selective-disclosure', {
      subjectDid,
      claimType: 'age_over_21',
      threshold: 21,
      proof,
      publicSignals: forgedSignals,
      requireProof: true,
    });

    const handled = await handleZkRoutes(req, res);
    expect(handled).toBe(true);

    const resp = getResponse();
    expect(resp.statusCode).toBe(422);
    const json = resp.json();
    expect(json.ok).toBe(false);
    expect(json.error).toBe('ERR_UNPROVEN_CLAIM');
  });

  it('POST /api/zk/attest/selective-disclosure prevents nullifier replay on verified credentials', async () => {
    const subjectDid = `did:sovra:zk_user_replay_${Date.now()}`;
    const { proof, publicSignals } = generateZkRangeProof({
      privateValue: 35,
      threshold: 18,
      nullifierSeed: `replay_seed_${Date.now()}`,
    });

    // First registration
    const { req: req1, res: res1, getResponse: getResp1 } = createMockReqRes(
      'POST',
      '/api/zk/attest/selective-disclosure',
      {
        subjectDid,
        claimType: 'age_over_18',
        threshold: 18,
        proof,
        publicSignals,
        requireProof: true,
      }
    );
    await handleZkRoutes(req1, res1);
    expect(getResp1().statusCode).toBe(200);

    // Replay with identical proof and nullifier
    const { req: req2, res: res2, getResponse: getResp2 } = createMockReqRes(
      'POST',
      '/api/zk/attest/selective-disclosure',
      {
        subjectDid: `did:sovra:zk_attacker_${Date.now()}`,
        claimType: 'age_over_18',
        threshold: 18,
        proof,
        publicSignals,
        requireProof: true,
      }
    );
    await handleZkRoutes(req2, res2);
    const resp2 = getResp2();
    expect(resp2.statusCode).toBe(409);
    expect(resp2.json().error).toMatch(/already used|duplicate/i);
  });
});
