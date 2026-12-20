import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dispatchApiRequest } from '../../services/api/src/routes/index.js';
import { handleChatRoutes } from '../../scripts/routes/chat.routes.ts';
import { handleWalletRoutes } from '../../scripts/routes/wallet.routes.ts';
import { sovraDb } from '../../scripts/database-engine.ts';

function makeMockHttp(method: string, reqUrl: string, headers: Record<string, string> = {}, bodyObj?: any) {
  const req = new EventEmitter() as unknown as IncomingMessage;
  req.method = method;
  req.url = reqUrl;
  (req as any).socket = { remoteAddress: '127.0.0.1' };
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const bodyStr = bodyObj !== undefined ? (typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj)) : '';

  let statusCode = 200;
  let body = '';
  const res = {
    writeHead(code: number) {
      statusCode = code;
      return this;
    },
    setHeader() {
      return this;
    },
    end(chunk?: any) {
      if (chunk) body += String(chunk);
      return this;
    },
  } as unknown as ServerResponse;

  process.nextTick(() => {
    if (bodyStr) req.emit('data', Buffer.from(bodyStr));
    req.emit('end');
  });

  return {
    req,
    res,
    url: new URL(`http://127.0.0.1:3001${reqUrl}`),
    status: () => statusCode,
    json: () => {
      try {
        return JSON.parse(body);
      } catch {
        return {};
      }
    },
  };
}

describe('Phase A Gate — M-02, M-04, M-05, Mainnet Genesis & Key History Scrub', () => {
  it('M-02: Enforces single-pass URL decode & empty thread authorization across services/api and chat.routes', async () => {
    const uid = crypto.randomBytes(4).toString('hex');
    const regA = makeMockHttp('POST', '/api/auth/register', {}, { handle: `m02_a_${uid}`, displayName: 'A', pin: 'Secret12!' });
    await dispatchApiRequest(regA.req, regA.res, '/api/auth/register');
    expect(regA.status()).toBe(201);
    const aData = regA.json();

    const regB = makeMockHttp('POST', '/api/auth/register', {}, { handle: `m02_b_${uid}`, displayName: 'B', pin: 'Secret12!' });
    await dispatchApiRequest(regB.req, regB.res, '/api/auth/register');
    const bData = regB.json();

    const regEve = makeMockHttp('POST', '/api/auth/register', {}, { handle: `m02_eve_${uid}`, displayName: 'Eve', pin: 'Secret12!' });
    await dispatchApiRequest(regEve.req, regEve.res, '/api/auth/register');
    const eveData = regEve.json();

    const pairThread = [aData.user.did, bData.user.did].sort().join('_');

    // Double-encoded %253A MUST be rejected 400
    const dbl = makeMockHttp('GET', `/api/chat/messages/${encodeURIComponent(encodeURIComponent(pairThread))}`, {
      authorization: `Bearer ${aData.token}`,
    });
    await dispatchApiRequest(dbl.req, dbl.res, `/api/chat/messages/${encodeURIComponent(encodeURIComponent(pairThread))}`);
    expect(dbl.status()).toBe(400);

    // Empty pairwise thread probed by third-party Eve MUST return 403 (even via %3A single encoding)
    const encodedPair = encodeURIComponent(pairThread);
    const eveProbe = makeMockHttp('GET', `/api/chat/messages/${encodedPair}`, {
      authorization: `Bearer ${eveData.token}`,
    });
    await dispatchApiRequest(eveProbe.req, eveProbe.res, `/api/chat/messages/${encodedPair}`);
    expect(eveProbe.status()).toBe(403);

    // Arbitrary empty unknown threadId MUST return 403 (not 200)
    const emptyArbitrary = makeMockHttp('GET', `/api/chat/messages/unknown_empty_thread_${uid}`, {
      authorization: `Bearer ${eveData.token}`,
    });
    await dispatchApiRequest(emptyArbitrary.req, emptyArbitrary.res, `/api/chat/messages/unknown_empty_thread_${uid}`);
    expect(emptyArbitrary.status()).toBe(403);

    // Participant Alice can query her empty %3A-encoded pairwise thread (200)
    const aliceOk = makeMockHttp('GET', `/api/chat/messages/${encodedPair}`, {
      authorization: `Bearer ${aData.token}`,
    });
    await dispatchApiRequest(aliceOk.req, aliceOk.res, `/api/chat/messages/${encodedPair}`);
    expect(aliceOk.status()).toBe(200);

    // Core chat.routes.ts rejects cross-user empty thread query & double-encoded threadId
    const chatDouble = makeMockHttp('GET', `/api/chat/messages?threadId=${encodeURIComponent(pairThread)}`);
    await handleChatRoutes({
      req: chatDouble.req,
      res: chatDouble.res,
      url: new URL(`http://127.0.0.1:3001/api/chat/messages?threadId=${encodeURIComponent(encodeURIComponent(pairThread))}`),
      blindPushRelay: {} as any,
      ATTACHMENTS_DIR: '',
      broadcastChatEvent: () => {},
      validateMediaMagicBytes: () => ({ valid: true }),
      readBoundedBody: async () => ({ body: '', ok: true }),
      resolvePrincipal: () => ({ did: aData.user.did, handle: aData.user.handle, role: 'USER' } as any),
      enforceAuth: () => ({ did: aData.user.did, handle: aData.user.handle, role: 'USER' } as any),
    });
    expect(chatDouble.status()).toBe(400);

    const chatEmptyCross = makeMockHttp('GET', `/api/chat/messages?threadId=${encodedPair}`);
    await handleChatRoutes({
      req: chatEmptyCross.req,
      res: chatEmptyCross.res,
      url: chatEmptyCross.url,
      blindPushRelay: {} as any,
      ATTACHMENTS_DIR: '',
      broadcastChatEvent: () => {},
      validateMediaMagicBytes: () => ({ valid: true }),
      readBoundedBody: async () => ({ body: '', ok: true }),
      resolvePrincipal: () => ({ did: eveData.user.did, handle: eveData.user.handle, role: 'USER' } as any),
      enforceAuth: () => ({ did: eveData.user.did, handle: eveData.user.handle, role: 'USER' } as any),
    });
    expect(chatEmptyCross.status()).toBe(403);
  });

  it('M-04: Rejects missing paymentId on fiat webhook and enforces strict client UUID idempotencyKey on withdraw', async () => {
    const tag = crypto.randomBytes(4).toString('hex');
    const did = `did:sovra:m04_${tag}`;
    const handle = `@m04_${tag}`;
    sovraDb.registerUser({ did, handle, displayName: 'M04', balanceSov: 500 });

    // 1. Webhook without paymentId -> 400 (no Date.now fallback)
    const secret = process.env.FIAT_WEBHOOK_SECRET || 'sovra_test_webhook_secret_2026';
    const noPayBody = JSON.stringify({ userDid: did, amountFiat: 100, currency: 'INR' });
    const sig = crypto.createHmac('sha256', secret).update(noPayBody).digest('hex');
    const whNoId = makeMockHttp('POST', '/api/wallet/fiat/webhook', { 'x-webhook-signature': sig }, noPayBody);
    await handleWalletRoutes({
      req: whNoId.req,
      res: whNoId.res,
      url: whNoId.url,
      readBoundedBody: async () => ({ body: noPayBody, ok: true }),
      resolvePrincipal: () => null,
      enforceAuth: () => null,
    });
    expect(whNoId.status()).toBe(400);

    // 2. Withdraw without idempotencyKey -> 400 ERR_IDEMPOTENCY_KEY_REQUIRED
    const wdNoKey = makeMockHttp('POST', '/api/wallet/fiat/withdraw', {}, { amountSov: 10, targetAddress: 'u@upi' });
    await handleWalletRoutes({
      req: wdNoKey.req,
      res: wdNoKey.res,
      url: wdNoKey.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ amountSov: 10, targetAddress: 'u@upi' }), ok: true }),
      resolvePrincipal: () => ({ did, handle, role: 'USER' } as any),
      enforceAuth: () => ({ did, handle, role: 'USER' } as any),
    });
    expect(wdNoKey.status()).toBe(400);
    expect(wdNoKey.json().code).toBe('ERR_IDEMPOTENCY_KEY_REQUIRED');

    // 3. Valid UUID succeeds once, replay fails 409
    const idemUuid = crypto.randomUUID();
    const wdOk = makeMockHttp('POST', '/api/wallet/fiat/withdraw', { 'idempotency-key': idemUuid });
    await handleWalletRoutes({
      req: wdOk.req,
      res: wdOk.res,
      url: wdOk.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ amountSov: 10, payoutTarget: 'UPI', targetAddress: 'u@upi' }), ok: true }),
      resolvePrincipal: () => ({ did, handle, role: 'USER' } as any),
      enforceAuth: () => ({ did, handle, role: 'USER' } as any),
    });
    expect(wdOk.status()).toBe(200);
    expect(wdOk.json().payoutReceiptId).toBe(`payout_${idemUuid}`);

    const wdReplay = makeMockHttp('POST', '/api/wallet/fiat/withdraw', { 'idempotency-key': idemUuid });
    await handleWalletRoutes({
      req: wdReplay.req,
      res: wdReplay.res,
      url: wdReplay.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ amountSov: 10, payoutTarget: 'UPI', targetAddress: 'u@upi' }), ok: true }),
      resolvePrincipal: () => ({ did, handle, role: 'USER' } as any),
      enforceAuth: () => ({ did, handle, role: 'USER' } as any),
    });
    expect(wdReplay.status()).toBe(409);
    expect(wdReplay.json().code).toBe('ERR_DUPLICATE_IDEMPOTENCY_KEY');
  });

  it('M-05 & Genesis: Eliminates sovraDb.load(true) in enterprise-protocol routes and verifies mainnet genesis', () => {
    const epSrc = fs.readFileSync(path.resolve(process.cwd(), 'scripts/routes/enterprise-protocol.routes.ts'), 'utf8');
    expect(epSrc).not.toContain('sovraDb.load(true)');

    const gen = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'chain/sovra-mainnet-node/genesis.json'), 'utf8'));
    expect(Array.isArray(gen.validators)).toBe(true);
    expect(gen.validators.length).toBeGreaterThanOrEqual(4);
    expect(gen.consensus_params?.block?.max_gas).not.toBe('-1');
    expect(Number(gen.consensus_params?.block?.max_gas || 0)).toBeGreaterThan(0);
    expect(fs.existsSync(path.resolve(process.cwd(), 'chain/scripts/scrub-compromised-keys-history.ps1'))).toBe(true);
  });
});
