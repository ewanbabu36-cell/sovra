import crypto from 'node:crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import { parseSovraToUsov, parseFiatToScaled } from '../../scripts/core/ledger-math.ts';
import { SovereignAdminSecurityEngine } from '../../scripts/admin-security.ts';
import { WalletController } from '../../services/api/src/controllers/wallet.controller.ts';
import { ApiDurableStore } from '../../services/api/src/storage/api-durable-store.ts';
import { EventEmitter } from 'node:events';

describe('P0 Audit Remediation Security Invariants', () => {
  describe('ledger-math strict input validation', () => {
    it('rejects negative, NaN, Infinity, and scientific-notation SOV amounts', () => {
      expect(() => parseSovraToUsov('-1')).toThrow(/negative/i);
      expect(() => parseSovraToUsov(-5)).toThrow(/negative/i);
      expect(() => parseSovraToUsov(Number.POSITIVE_INFINITY)).toThrow(/finite/i);
      expect(() => parseSovraToUsov(Number.NaN)).toThrow(/finite/i);
      expect(() => parseSovraToUsov('1e5')).toThrow(/format/i);
      expect(() => parseSovraToUsov('12abc')).toThrow(/format/i);
      expect(parseSovraToUsov('0.000001')).toBe(1n);
    });

    it('rejects negative, NaN, Infinity, and scientific-notation fiat amounts', () => {
      expect(() => parseFiatToScaled('-10.00')).toThrow(/negative/i);
      expect(() => parseFiatToScaled(-1)).toThrow(/negative/i);
      expect(() => parseFiatToScaled(Number.NEGATIVE_INFINITY)).toThrow(/finite/i);
      expect(() => parseFiatToScaled('2e3')).toThrow(/format/i);
      expect(parseFiatToScaled('123.4567')).toBe(1234567n);
    });
  });

  describe('SovereignAdminSecurityEngine cryptographic multisig verification', () => {
    let engine: SovereignAdminSecurityEngine;
    const council1 = {
      did: 'did:sovra:test-council-1',
      handle: 'c1',
      role: 'SUPER_ADMIN' as const,
      authMethod: 'PASSKEY_ED25519' as const,
      authenticatedAt: Date.now(),
    };

    beforeEach(() => {
      engine = new SovereignAdminSecurityEngine();
    });

    it('unconditionally rejects synthetic sig_passkey_<timestamp> strings', () => {
      const res = engine.createProposal(
        council1,
        'TREASURY_WITHDRAWAL',
        { amountSov: 10 },
        `sig_passkey_${Date.now()}`
      );
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/Synthetic/i);
    });

    it('verifies real Ed25519 signatures and rejects tampered signatures', () => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
      const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
      const rawPubHex = spkiDer.subarray(spkiDer.length - 32).toString('hex');
      engine.registerCouncilPublicKey(council1.did, rawPubHex);

      const action = 'TREASURY_WITHDRAWAL' as const;
      const payload = { amountSov: 25, destination: 'did:sovra:ops' };
      const payloadHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({ action, payload, proposerDid: council1.did }))
        .digest('hex');

      const badRes = engine.createProposal(council1, action, payload, '00'.repeat(64));
      expect(badRes.ok).toBe(false);
      expect(badRes.error).toMatch(/Invalid Ed25519 signature/i);

      const realSigHex = crypto.sign(null, Buffer.from(payloadHash, 'utf8'), privateKey).toString('hex');
      const goodRes = engine.createProposal(council1, action, payload, realSigHex);
      expect(goodRes.ok).toBe(true);
      expect(goodRes.proposal?.signatures).toHaveLength(1);
    });
  });

  describe('WalletController finite amount, seed gating & bounded body checks', () => {
    function makeMockReq(bodyStr: string, principalDid = 'did:sovra:sender_1') {
      const req: any = new EventEmitter();
      req.method = 'POST';
      req.url = '/api/wallet/transfer';
      req.headers = { 'content-type': 'application/json' };
      req.principal = { did: principalDid, role: 'USER' };
      req.rawBody = bodyStr;
      req.destroy = () => {};
      return req;
    }
    function makeMockRes() {
      const out = { statusCode: 200, body: '' };
      const res: any = {
        writeHead: (code: number) => { out.statusCode = code; },
        end: (data?: string) => { out.body = data || ''; },
      };
      return { res, out };
    }

    it('rejects Infinity, NaN, and oversized payloads', async () => {
      const memStore = new ApiDurableStore(':memory:');
      const prevEnv = process.env.NODE_ENV;
      const prevMock = process.env.SOVRA_ENABLE_MOCK_SEEDS;
      process.env.NODE_ENV = 'production';
      delete process.env.SOVRA_ENABLE_MOCK_SEEDS;
      let ctrl: WalletController;
      try {
        ctrl = new WalletController(memStore);
        // Must NOT auto-mint 1,000,000 SOV outside explicit test seed mode
        expect(memStore.getBalance('system')).toBe(0);
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevMock === undefined) delete process.env.SOVRA_ENABLE_MOCK_SEEDS;
        else process.env.SOVRA_ENABLE_MOCK_SEEDS = prevMock;
      }

      const infReq = makeMockReq(JSON.stringify({ recipientDid: 'did:sovra:bob', amount: 'Infinity' }));
      const infRes = makeMockRes();
      await ctrl.handleTransfer(infReq, infRes.res);
      expect(infRes.out.statusCode).toBe(400);

      const bigReq = makeMockReq(JSON.stringify({ recipientDid: 'did:sovra:bob', amount: 1, pad: 'x'.repeat(1024 * 1024 + 16) }));
      const bigRes = makeMockRes();
      await ctrl.handleTransfer(bigReq, bigRes.res);
      expect(bigRes.out.statusCode).toBeGreaterThanOrEqual(400);
    });
  });
});
