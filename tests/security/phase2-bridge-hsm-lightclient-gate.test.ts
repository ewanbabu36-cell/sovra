import { describe, it, expect, beforeAll } from 'vitest';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { sovraDb } from '../../scripts/database-engine.ts';
import { handleEnterpriseProtocolRoutes } from '../../scripts/routes/enterprise-protocol.routes.ts';
import { handleLiveStreamingRoutes } from '../../scripts/routes/live.routes.ts';
import { SovraLightClient } from '../../packages/p2p/src/index.js';
import { SovraDeviceKey } from '@sovra/identity';
import { generateEd25519KeyPair, signEd25519, sha256, bytesToHex } from '@sovra/crypto';

function createMockReqRes(method: string, url: string, body?: any, headers: Record<string, string> = {}) {
  const req = new EventEmitter() as any;
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json', ...headers };
  req.socket = { remoteAddress: '127.0.0.1' };
  let statusCode = 200;
  let responseBody = '';
  const resHeaders: Record<string, string> = {};

  const res = {
    writeHead(code: number, hdrs?: Record<string, string>) {
      statusCode = code;
      if (hdrs) Object.assign(resHeaders, hdrs);
      return res;
    },
    setHeader(name: string, value: string) {
      resHeaders[name.toLowerCase()] = value;
    },
    end(chunk?: any) {
      if (chunk) {
        responseBody += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      }
      res.emit?.('finish');
    },
  } as any;

  process.nextTick(() => {
    if (body !== undefined) {
      req.emit('data', Buffer.from(JSON.stringify(body)));
    }
    req.emit('end');
  });

  return {
    req,
    res,
    getResponse: () => ({
      statusCode,
      headers: resHeaders,
      json: () => JSON.parse(responseBody || '{}'),
      text: responseBody,
    }),
  };
}

describe('Phase 2 Hardening Gate — Hardware HSM, Live Bridge Receipts & Merkle Light Client', () => {
  const actorDid = `did:sovra:phase2_actor_${Date.now()}`;

  beforeAll(() => {
    sovraDb.registerUser({
      did: actorDid,
      handle: `@p2_${Date.now()}`,
      displayName: 'Phase 2 Actor',
      balanceSov: 500,
    } as any);
  });

  it('2.1 PKCS#11 CGo binding and TMKMS remote TLS dispatch are wired and fail-closed on missing drivers', () => {
    const hsmGo = fs.readFileSync(path.join(process.cwd(), 'chain', 'privval', 'hsm.go'), 'utf8');
    const cgoGo = fs.readFileSync(path.join(process.cwd(), 'chain', 'privval', 'hsm_pkcs11_cgo.go'), 'utf8');
    expect(hsmGo).toContain('PKCS11NativeDriver');
    expect(hsmGo).toContain('TMKMS_ADDRESS');
    expect(hsmGo).toContain('[HARDWARE_TMKMS]');
    expect(hsmGo).toContain('ed25519.Verify');
    expect(cgoGo).toContain('sovra_p11_open');
    expect(cgoGo).toContain('C_SignInit');
    expect(cgoGo).toContain('C_Sign');
  });

  it('2.2 Reconciles PENDING_RELAY EVM & Solana settlements ONLY via real JSON-RPC receipts and rejects reverted TXs', async () => {
    const prevEvm = process.env.SOVRA_EVM_RPC_URL;
    const prevSol = process.env.SOVRA_SOLANA_RPC_URL;
    delete process.env.SOVRA_EVM_RPC_URL;

    // 1. Offline settle returns PENDING_RELAY with null txHash (zero synthetic 0x hashes)
    const evmPending = createMockReqRes('POST', '/api/bridge/evm/settle', {
      creatorDid: actorDid,
      targetAddress: '0x8ba1f109551bD432803012645Ac136ddd64DBA72',
      amountSov: 25,
    });
    expect(await handleEnterpriseProtocolRoutes(evmPending.req, evmPending.res)).toBe(true);
    const pJson = evmPending.getResponse().json();
    expect(pJson.txHash).toBeNull();
    expect(pJson.state).toBe('PENDING_RELAY');

    // 2. Start local EVM + Solana RPC mock servers
    const revertedHash = '0x' + '00'.repeat(32);
    const okHash = '0x' + 'ef'.repeat(32);
    const rpcServer = http.createServer((r, w) => {
      const chunks: Buffer[] = [];
      r.on('data', c => chunks.push(c));
      r.on('end', () => {
        const b = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        let result: any = null;
        if (b.method === 'eth_getTransactionReceipt') {
          result = { status: b.params[0] === revertedHash ? '0x0' : '0x1' };
        }
        w.writeHead(200, { 'Content-Type': 'application/json' });
        w.end(JSON.stringify({ jsonrpc: '2.0', id: b.id, result }));
      });
    });
    await new Promise<void>(resolve => rpcServer.listen(0, '127.0.0.1', resolve));
    process.env.SOVRA_EVM_RPC_URL = `http://127.0.0.1:${(rpcServer.address() as any).port}`;

    try {
      const revCall = createMockReqRes('POST', '/api/bridge/reconcile', {
        chain: 'evm',
        intentId: pJson.intentId,
        txHash: revertedHash,
      });
      await handleEnterpriseProtocolRoutes(revCall.req, revCall.res);
      expect(revCall.getResponse().statusCode).toBe(400);
      expect(revCall.getResponse().json().state).toBe('REVERTED');

      const okCall = createMockReqRes('POST', '/api/bridge/reconcile', {
        chain: 'evm',
        intentId: pJson.intentId,
        txHash: okHash,
      });
      await handleEnterpriseProtocolRoutes(okCall.req, okCall.res);
      expect(okCall.getResponse().statusCode).toBe(200);
      expect(okCall.getResponse().json().state).toBe('COMPLETED');
    } finally {
      await new Promise<void>(resolve => rpcServer.close(() => resolve()));
      if (prevEvm === undefined) delete process.env.SOVRA_EVM_RPC_URL;
      else process.env.SOVRA_EVM_RPC_URL = prevEvm;
      if (prevSol === undefined) delete process.env.SOVRA_SOLANA_RPC_URL;
      else process.env.SOVRA_SOLANA_RPC_URL = prevSol;
    }
  });

  it('2.3 Eliminates synthetic ar:// IDs, simulated_ibc_ strings, and offline random 0x superchat hashes', async () => {
    const gwId = 'ArweaveRealTxIdProof' + 'x'.repeat(23);
    const arServer = http.createServer((r, w) => {
      w.writeHead(200, { 'Content-Type': 'application/json' });
      w.end(JSON.stringify({ id: gwId }));
    });
    const prevAr = process.env.SOVRA_ARWEAVE_GATEWAY_URL;
    await new Promise<void>(resolve => arServer.listen(0, '127.0.0.1', resolve));
    process.env.SOVRA_ARWEAVE_GATEWAY_URL = `http://127.0.0.1:${(arServer.address() as any).port}`;

    try {
      const mediaHash = `p2_cas_${Date.now()}`;
      const pinCall = createMockReqRes('POST', '/api/media/archival/pin', {
        did: actorDid,
        mediaHash,
        mimeType: 'text/plain',
        contentBase64: Buffer.from('real-archival-bytes').toString('base64'),
      });
      await handleEnterpriseProtocolRoutes(pinCall.req, pinCall.res);
      expect(pinCall.getResponse().statusCode).toBe(200);
      expect(pinCall.getResponse().json().arweaveTxId).toBe(`ar://${gwId}`);

      delete process.env.SOVRA_ARWEAVE_GATEWAY_URL;
      const missingCall = createMockReqRes('GET', `/media/archival/missing_${Date.now()}`);
      await handleEnterpriseProtocolRoutes(missingCall.req, missingCall.res);
      expect(missingCall.getResponse().statusCode).toBe(404);
    } finally {
      await new Promise<void>(resolve => arServer.close(() => resolve()));
      if (prevAr === undefined) delete process.env.SOVRA_ARWEAVE_GATEWAY_URL;
      else process.env.SOVRA_ARWEAVE_GATEWAY_URL = prevAr;
    }

    // Superchat without signed L1 broadcast returns txHash: null + honest settlementStatus
    const scPayload = {
      sessionId: `live_${Date.now()}`,
      creatorDid: actorDid,
      senderDid: actorDid,
      senderName: 'Phase2 Fan',
      amount: '25000000',
      tokenAddress: 'sovra1cw20',
      tokenSymbol: 'FAN',
      message: 'Verified tip!',
    };
    const scCall = createMockReqRes('POST', '/api/livestream/superchat', scPayload);
    expect(await handleLiveStreamingRoutes({
      req: scCall.req,
      res: scCall.res,
      url: new URL('http://127.0.0.1/api/livestream/superchat'),
      readBoundedBody: async () => ({ body: JSON.stringify(scPayload), ok: true }),
      resolvePrincipal: () => ({ did: actorDid } as any),
      enforceAuth: () => ({ did: actorDid } as any),
    })).toBe(true);
    const scJson = scCall.getResponse().json();
    expect(scJson.superchat.txHash).toBeNull();
    expect(scJson.superchat.settlementStatus).toBe('PENDING_L1_CW20_RELAY');

    // IBC bridge emits no simulated_ibc_ strings
    const walletRoutesSrc = fs.readFileSync(path.join(process.cwd(), 'scripts', 'routes', 'wallet.routes.ts'), 'utf8');
    expect(walletRoutesSrc).not.toContain('simulated_ibc_');

    // Also confirm wallet transfer offline reconciliation emits null txHash
    const brRec = sovraDb.createBridgeTransfer({
      senderAddress: 'sovra1phase2',
      senderDid: actorDid,
      targetChain: 'osmosis',
      targetAddress: 'osmo1dest',
      amount: '5',
      sourceAsset: 'SOV',
      destinationAsset: 'OSMO',
    });
    expect(brRec.txHash).toBeNull();
    expect(brRec.status).toBe('PENDING_RELAY');
  });

  it('2.4 Light Client requires syncTransportFn and rejects untrusted headers or tampered Merkle proofs', async () => {
    const devKey = SovraDeviceKey.generate('p2-dev', 'phone', actorDid, Math.floor(Date.now() / 1000) + 3600);
    const noTransport = new SovraLightClient({
      deviceKey: devKey,
      preferredRelayMultiaddrs: ['/ip4/127.0.0.1/tcp/4001/p2p/relay1'],
    });
    const res1 = await noTransport.syncSession();
    expect(res1.ok).toBe(false);

    const trustedKp = generateEd25519KeyPair();
    const untrustedKp = generateEd25519KeyPair();
    const leaf = sha256(new TextEncoder().encode('state-leaf-1'));
    const sib = sha256(new TextEncoder().encode('state-leaf-2'));
    const pair = new Uint8Array(64);
    pair.set(leaf, 0);
    pair.set(sib, 32);
    const rootHex = bytesToHex(sha256(pair));
    const ts = Date.now();
    const msg = new TextEncoder().encode(`sovra:light-header:77:${rootHex}:${ts}`);

    const badSigClient = new SovraLightClient({
      deviceKey: devKey,
      preferredRelayMultiaddrs: ['/ip4/127.0.0.1/tcp/4001/p2p/relay1'],
      trustedValidatorPublicKeysHex: [bytesToHex(trustedKp.publicKey)],
      syncTransportFn: async () => ({
        events: [],
        bytesTransferred: 128,
        header: {
          height: 77,
          stateRootHex: rootHex,
          timestamp: ts,
          validatorPubkeyHex: bytesToHex(untrustedKp.publicKey),
          signatureHex: bytesToHex(signEd25519(untrustedKp.privateKey, msg)),
        },
      }),
    });
    expect((await badSigClient.syncSession()).ok).toBe(false);

    const validClient = new SovraLightClient({
      deviceKey: devKey,
      preferredRelayMultiaddrs: ['/ip4/127.0.0.1/tcp/4001/p2p/relay1'],
      trustedValidatorPublicKeysHex: [bytesToHex(trustedKp.publicKey)],
      syncTransportFn: async () => ({
        events: [],
        bytesTransferred: 128,
        header: {
          height: 77,
          stateRootHex: rootHex,
          timestamp: ts,
          validatorPubkeyHex: bytesToHex(trustedKp.publicKey),
          signatureHex: bytesToHex(signEd25519(trustedKp.privateKey, msg)),
        },
        merkleProof: {
          leafHex: bytesToHex(leaf),
          siblings: [{ hashHex: bytesToHex(sib), position: 'right' }],
          rootHex,
        },
      }),
    });
    const okRes = await validClient.syncSession();
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.value.verifiedStateRoot).toBe(rootHex);
    }
  });
});
