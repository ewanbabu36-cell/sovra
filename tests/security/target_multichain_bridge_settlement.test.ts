import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import http from 'node:http';
import { handleEnterpriseProtocolRoutes } from '../../scripts/routes/enterprise-protocol.routes.ts';
import { sovraDb } from '../../scripts/database-engine.ts';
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

describe('Target Multi-Chain Non-Custodial Liquidity Settlement Bridge', () => {
  const recipientDid = `did:sovra:creator_lightning_${Date.now()}`;

  beforeAll(() => {
    try {
      sovraDb.registerUser({
        did: recipientDid,
        handle: `creator_lightning_${Date.now()}`,
        displayName: 'Creator Lightning',
        balanceSov: 100.0,
      });
    } catch (_) {}
  });

  // 1. Bitcoin Lightning BOLT-11
  describe('Bitcoin Lightning BOLT-11 Invoices and Preimage Settlement', () => {
    let generatedInvoice = '';
    let generatedPaymentHash = '';
    let generatedPreimage = '';

    it('generates genuine BOLT-11 invoice with cryptographically bound payment hash', async () => {
      const { req, res, getResponse } = createMockReqRes('POST', '/api/bridge/lightning/generate-invoice', {
        amountSats: 25000,
        recipientDid,
        memo: 'Creator VIP Subscription',
      });

      const handled = await handleEnterpriseProtocolRoutes(req, res);
      expect(handled).toBe(true);

      const resp = getResponse();
      expect(resp.statusCode).toBe(200);
      const json = resp.json();
      expect(json.ok).toBe(true);
      expect(json.protocol).toBe('BOLT-11');
      expect(json.invoice).toMatch(/^lnbc25000u/);
      expect(json.paymentHash).toHaveLength(64);
      expect(json.preimage).toHaveLength(64);
      expect(json.sovEquiv).toBe(25); // 25000 / 1000 = 25 SOV
      expect(json.state).toBe('PENDING_RELAY');

      // Verify SHA-256 cryptographic relation: sha256(preimage) === paymentHash
      const computedHash = crypto
        .createHash('sha256')
        .update(Buffer.from(json.preimage, 'hex'))
        .digest('hex');
      expect(computedHash).toBe(json.paymentHash);

      generatedInvoice = json.invoice;
      generatedPaymentHash = json.paymentHash;
      generatedPreimage = json.preimage;
    });

    it('settles Lightning payment upon valid preimage revelation (PENDING_RELAY -> COMPLETED)', async () => {
      const userBefore = sovraDb.findUserByDid(recipientDid);
      const initialBalance = userBefore ? Number(userBefore.balanceSov || 0) : 100.0;

      const { req, res, getResponse } = createMockReqRes('POST', '/api/bridge/lightning/verify-payment', {
        paymentHash: generatedPaymentHash,
        preimage: generatedPreimage,
      });

      const handled = await handleEnterpriseProtocolRoutes(req, res);
      expect(handled).toBe(true);

      const resp = getResponse();
      expect(resp.statusCode).toBe(200);
      const json = resp.json();
      expect(json.ok).toBe(true);
      expect(json.settled).toBe(true);
      expect(json.state).toBe('COMPLETED');
      expect(json.preimageVerified).toBe(true);
      expect(json.amountSats).toBe(25000);
      expect(json.sovCredited).toBe(25);

      // Recipient balance should be credited by 25 SOV
      const userAfter = sovraDb.findUserByDid(recipientDid);
      const newBalance = userAfter ? Number(userAfter.balanceSov || 0) : 0;
      expect(newBalance).toBe(initialBalance + 25);
    });

    it('strictly rejects invalid / forged preimage with state REVERTED (Fail-Closed)', async () => {
      const forgedPreimage = crypto.randomBytes(32).toString('hex');
      const { req, res, getResponse } = createMockReqRes('POST', '/api/bridge/lightning/verify-payment', {
        paymentHash: generatedPaymentHash,
        preimage: forgedPreimage,
      });

      const handled = await handleEnterpriseProtocolRoutes(req, res);
      expect(handled).toBe(true);

      const resp = getResponse();
      expect(resp.statusCode).toBe(400);
      const json = resp.json();
      expect(json.ok).toBe(false);
      expect(json.state).toBe('REVERTED');
      expect(json.error).toContain('Cryptographic preimage verification failed');
    });

    it('rejects non-positive amountSats on invoice generation', async () => {
      const { req, res, getResponse } = createMockReqRes('POST', '/api/bridge/lightning/generate-invoice', {
        amountSats: 0,
        recipientDid,
      });

      const handled = await handleEnterpriseProtocolRoutes(req, res);
      expect(handled).toBe(true);

      const resp = getResponse();
      expect(resp.statusCode).toBe(400);
      expect(resp.json().ok).toBe(false);
    });
  });

  // 2. Base L2 USDC Settlement
  describe('Base L2 USDC Non-Custodial Meta-Transaction Settlement', () => {
    it('queues PENDING_RELAY with null txHash offline and commits ONLY after live JSON-RPC receipt verification', async () => {
      const prevEvmRpc = process.env.SOVRA_EVM_RPC_URL;
      delete process.env.SOVRA_EVM_RPC_URL;
      const targetAddress = '0x8ba1f109551bD432803012645Ac136ddd64DBA72';

      // Without RPC/signedTx: stays PENDING_RELAY with txHash: null (zero fabricated hashes)
      const pendingCall = createMockReqRes('POST', '/api/bridge/evm/settle', {
        creatorDid: recipientDid,
        targetAddress,
        network: 'base',
        token: 'USDC',
        amountSov: 50.0,
      });
      expect(await handleEnterpriseProtocolRoutes(pendingCall.req, pendingCall.res)).toBe(true);
      const pendingResp = pendingCall.getResponse();
      expect(pendingResp.statusCode).toBe(200);
      const pendingJson = pendingResp.json();
      expect(pendingJson.ok).toBe(true);
      expect(pendingJson.txHash).toBeNull();
      expect(pendingJson.state).toBe('PENDING_RELAY');
      expect(pendingJson.settlementStatus).toBe('PENDING_RELAY');

      // Spin up local JSON-RPC server simulating Base L2 RPC
      const realTxHash = '0x' + 'ab'.repeat(32);
      const rpcServer = http.createServer((r, w) => {
        const chunks: Buffer[] = [];
        r.on('data', c => chunks.push(c));
        r.on('end', () => {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          let result: any = null;
          if (body.method === 'eth_sendRawTransaction') {
            result = realTxHash;
          } else if (body.method === 'eth_getTransactionReceipt') {
            result = { transactionHash: realTxHash, status: '0x1', blockNumber: '0x1234' };
          }
          w.writeHead(200, { 'Content-Type': 'application/json' });
          w.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
        });
      });
      await new Promise<void>(resolve => rpcServer.listen(0, '127.0.0.1', resolve));
      const port = (rpcServer.address() as any).port;
      process.env.SOVRA_EVM_RPC_URL = `http://127.0.0.1:${port}`;

      try {
        const { req, res, getResponse } = createMockReqRes('POST', '/api/bridge/evm/settle', {
          creatorDid: recipientDid,
          targetAddress,
          network: 'base',
          token: 'USDC',
          amountSov: 50.0,
          signedTx: '0x' + '02f870'.repeat(12),
        });

        const handled = await handleEnterpriseProtocolRoutes(req, res);
        expect(handled).toBe(true);

        const resp = getResponse();
        expect(resp.statusCode).toBe(200);
        const json = resp.json();
        expect(json.ok).toBe(true);
        expect(json.chainId).toBe(8453);
        expect(json.network).toBe('base');
        expect(json.settledUsdc).toBe(50.0);
        expect(json.txHash).toBe(realTxHash);
        expect(json.targetAddress).toBe(targetAddress);
        expect(json.state).toBe('COMPLETED');
        expect(json.settlementStatus).toBe('COMMITTED_L2');
      } finally {
        await new Promise<void>(resolve => rpcServer.close(() => resolve()));
        if (prevEvmRpc === undefined) delete process.env.SOVRA_EVM_RPC_URL;
        else process.env.SOVRA_EVM_RPC_URL = prevEvmRpc;
      }
    });

    it('rejects malformed EVM addresses (Fail-Closed Non-Custodial Binding)', async () => {
      const { req, res, getResponse } = createMockReqRes('POST', '/api/bridge/evm/settle', {
        creatorDid: recipientDid,
        targetAddress: '0xinvalid_address_not_hex',
        network: 'base',
        token: 'USDC',
        amountSov: 50.0,
      });

      const handled = await handleEnterpriseProtocolRoutes(req, res);
      expect(handled).toBe(true);

      const resp = getResponse();
      expect(resp.statusCode).toBe(400);
      expect(resp.json().error).toContain('Invalid EVM targetAddress format');
    });

    it('rejects non-positive amountSov on EVM settlement', async () => {
      const { req, res, getResponse } = createMockReqRes('POST', '/api/bridge/evm/settle', {
        creatorDid: recipientDid,
        targetAddress: '0x8ba1f109551bD432803012645Ac136ddd64DBA72',
        amountSov: -10.0,
      });

      const handled = await handleEnterpriseProtocolRoutes(req, res);
      expect(handled).toBe(true);

      const resp = getResponse();
      expect(resp.statusCode).toBe(400);
      expect(resp.json().error).toContain('amountSov must be greater than zero');
    });
  });

  // 3. Solana SPL Liquidity & Micro-Swaps
  describe('Solana SPL Micro-Liquidity Quote and Settlement', () => {
    const validSolanaAddress = 'SovraSol99999999999999999999999999999999999';
    let generatedQuoteId = '';

    it('generates real-time micro-liquidity swap quote for Solana SPL', async () => {
      const { req, res, getResponse } = createMockReqRes('POST', '/api/bridge/solana/quote', {
        creatorDid: recipientDid,
        solanaAddress: validSolanaAddress,
        amountSov: 40.0,
      });

      const handled = await handleEnterpriseProtocolRoutes(req, res);
      expect(handled).toBe(true);

      const resp = getResponse();
      expect(resp.statusCode).toBe(200);
      const json = resp.json();
      expect(json.ok).toBe(true);
      expect(json.quoteId).toMatch(/^sol_quote_/);
      expect(json.rate).toBe(0.05);
      expect(json.solAmount).toBe(2.0); // 40 * 0.05 = 2.0 SOL
      expect(json.lamports).toBe(2000000000);
      expect(json.state).toBe('PENDING_RELAY');

      generatedQuoteId = json.quoteId;
    });

    it('settles Solana SPL micro-liquidity swap via live JSON-RPC verification (PENDING_RELAY -> COMMITTED_SOLANA_SPL)', async () => {
      const prevSolRpc = process.env.SOVRA_SOLANA_RPC_URL;
      const realSolSig = '5' + 'SolanaVerifiedTxSignatureBase58Proof'.padEnd(63, '9');
      const solRpcServer = http.createServer((r, w) => {
        const chunks: Buffer[] = [];
        r.on('data', c => chunks.push(c));
        r.on('end', () => {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          let result: any = null;
          if (body.method === 'sendTransaction') {
            result = realSolSig;
          } else if (body.method === 'getSignatureStatuses') {
            result = { value: [{ confirmationStatus: 'finalized', err: null }] };
          }
          w.writeHead(200, { 'Content-Type': 'application/json' });
          w.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
        });
      });
      await new Promise<void>(resolve => solRpcServer.listen(0, '127.0.0.1', resolve));
      const port = (solRpcServer.address() as any).port;
      process.env.SOVRA_SOLANA_RPC_URL = `http://127.0.0.1:${port}`;

      try {
        const { req, res, getResponse } = createMockReqRes('POST', '/api/bridge/solana/settle', {
          quoteId: generatedQuoteId,
          creatorDid: recipientDid,
          solanaAddress: validSolanaAddress,
          amountSov: 40.0,
          signedTx: Buffer.from('mock_signed_solana_tx_bytes').toString('base64'),
        });

        const handled = await handleEnterpriseProtocolRoutes(req, res);
        expect(handled).toBe(true);

        const resp = getResponse();
        expect(resp.statusCode).toBe(200);
        const json = resp.json();
        expect(json.ok).toBe(true);
        expect(json.state).toBe('COMPLETED');
        expect(json.solSettled).toBe(2.0);
        expect(json.settlementStatus).toBe('COMMITTED_SOLANA_SPL');
        expect(json.txSignature).toBe(realSolSig);
      } finally {
        await new Promise<void>(resolve => solRpcServer.close(() => resolve()));
        if (prevSolRpc === undefined) delete process.env.SOVRA_SOLANA_RPC_URL;
        else process.env.SOVRA_SOLANA_RPC_URL = prevSolRpc;
      }
    });

    it('rejects invalid Solana address formats', async () => {
      const { req, res, getResponse } = createMockReqRes('POST', '/api/bridge/solana/quote', {
        creatorDid: recipientDid,
        solanaAddress: '0xinvalid_solana_address',
        amountSov: 40.0,
      });

      const handled = await handleEnterpriseProtocolRoutes(req, res);
      expect(handled).toBe(true);

      const resp = getResponse();
      expect(resp.statusCode).toBe(400);
      expect(resp.json().error).toContain('Invalid Solana address format');
    });
  });
});
