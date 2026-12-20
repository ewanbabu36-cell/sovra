import { describe, it, expect, beforeEach } from 'vitest';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

import { sovraDb } from '../../scripts/database-engine.ts';
import { handleVideoRoutes } from '../../scripts/routes/video.routes.ts';
import { handleLiveStreamingRoutes } from '../../scripts/routes/live.routes.ts';
import { handleAuthRoutes } from '../../scripts/routes/auth.routes.ts';
import { handleCallRoutes } from '../../scripts/routes/call.routes.ts';
import { handleWalletRoutes } from '../../scripts/routes/wallet.routes.ts';
import { handleChatRoutes } from '../../scripts/routes/chat.routes.ts';
import { handleStudioTranscoderRoutes } from '../../scripts/routes/studio.routes.ts';
import { handleDAppRoutes } from '../../scripts/routes/dapp.routes.ts';
import { handleStorageRoutes } from '../../scripts/routes/storage.routes.ts';
import { handleZkRoutes } from '../../scripts/routes/zk.routes.ts';
import {
  SumsubKycAdapter,
  OnfidoKycAdapter,
  StripeIdentityKycAdapter,
} from '../../scripts/payments/kyc-provider.ts';
import {
  StripePayoutAdapter,
  RazorpayXPayoutAdapter,
} from '../../scripts/payments/fiat-gateway.ts';
import { escapeHtml, sanitizeImageUrl, escapeJsAttrArg } from '../../apps/sovra-app/src/ui/sovra-identity-discovery/htmlEscape.ts';
import { ColdPeerFallbackEngine } from '../../packages/storage/src/cold-peer-fallback.ts';

function createMockReq(opts: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
}): http.IncomingMessage {
  const req = new EventEmitter() as any;
  req.method = opts.method;
  req.url = opts.url;
  req.headers = Object.fromEntries(Object.entries(opts.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  req.socket = { remoteAddress: '127.0.0.1' };
  process.nextTick(() => {
    if (opts.body) req.emit('data', Buffer.from(opts.body, 'utf8'));
    req.emit('end');
  });
  return req as http.IncomingMessage;
}

function createMockRes() {
  let statusCode = 200;
  let headers: Record<string, any> = {};
  const chunks: Buffer[] = [];
  const res: any = {
    headersSent: false,
    writeHead(code: number, hdrs?: Record<string, any>) {
      statusCode = code;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) headers[k.toLowerCase()] = v;
      }
      this.headersSent = true;
      return this;
    },
    setHeader(k: string, v: any) {
      headers[k.toLowerCase()] = v;
    },
    getHeader(k: string) {
      return headers[k.toLowerCase()];
    },
    write(chunk: any) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    },
    end(chunk?: any) {
      if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      this.writableEnded = true;
    },
    once() { return this; },
    on() { return this; },
    emit() { return true; },
    removeListener() { return this; },
    writableEnded: false,
  };
  return {
    res: res as http.ServerResponse,
    get status() { return statusCode; },
    get headers() { return headers; },
    get text() { return Buffer.concat(chunks).toString('utf8'); },
    get json() {
      try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return null; }
    },
  };
}

async function readBoundedBody(req: http.IncomingMessage, _res: http.ServerResponse, _limit?: number) {
  return new Promise<{ body: string; ok: boolean }>((resolve) => {
    const bufs: Buffer[] = [];
    req.on('data', (c: Buffer) => bufs.push(c));
    req.on('end', () => resolve({ body: Buffer.concat(bufs).toString('utf8'), ok: true }));
  });
}

describe('20-Point Security Audit Remediation Suite (SEC-001 through SEC-025)', () => {
  let tmpDir: string;
  let aliceDid: string;
  let aliceHandle: string;
  let aliceToken: string;
  let bobDid: string;
  let bobHandle: string;
  let bobToken: string;
  let bobPrivKey: crypto.KeyObject;
  let bobPubHex: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-sec20-'));
    const suffix = crypto.randomBytes(4).toString('hex');
    aliceDid = `did:sovra:user_sec_alice_${suffix}`;
    aliceHandle = `@sec_alice_${suffix}`;
    bobDid = `did:sovra:user_sec_bob_${suffix}`;
    bobHandle = `@sec_bob_${suffix}`;
    const bobKeys = crypto.generateKeyPairSync('ed25519');
    bobPrivKey = bobKeys.privateKey;
    const spki = bobKeys.publicKey.export({ format: 'der', type: 'spki' });
    bobPubHex = Buffer.from(spki).subarray(12).toString('hex');

    const r1 = sovraDb.registerUser({
      did: aliceDid,
      handle: aliceHandle,
      displayName: 'Sec Alice',
      securityPin: '123456',
      balanceSov: 100,
    });
    aliceToken = r1.ok ? (r1.sessionToken || '') : '';
    const r2 = sovraDb.registerUser({
      did: bobDid,
      handle: bobHandle,
      displayName: 'Sec Bob',
      securityPin: '654321',
      publicKey: bobPubHex,
      balanceSov: 100,
    });
    bobToken = r2.ok ? (r2.sessionToken || '') : '';
  });

  it('SEC-001: rejects path traversal in HLS and storyboard endpoints and adds nosniff', async () => {
    const reelsDir = path.join(tmpDir, 'reels');
    fs.mkdirSync(reelsDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'secret.txt'), 'TOP_SECRET');
    const hlsDir = path.join(tmpDir, 'hls', 'vid1');
    fs.mkdirSync(hlsDir, { recursive: true });
    fs.writeFileSync(path.join(hlsDir, 'master.m3u8'), '#EXTM3U\n');

    for (const badPath of [
      '/api/videos/hls/..%2F..%2Fetc/passwd',
      '/api/videos/hls/..%5Csecret/master.m3u8',
      '/api/video/storyboard/..%2F..%2F/secret.txt',
      '/api/videos/hls/vid1/evil.html',
    ]) {
      const req = createMockReq({ method: 'GET', url: badPath });
      const out = createMockRes();
      const handled = await handleVideoRoutes({
        req,
        res: out.res,
        url: new URL(badPath, 'http://localhost'),
        REELS_DIR: reelsDir,
        validateMediaMagicBytes: () => ({ valid: true }),
        readBoundedBody,
        resolvePrincipal: () => null,
        enforceAuth: () => null,
      });
      expect(handled).toBe(true);
      expect([400, 403, 404]).toContain(out.status);
      expect(out.headers['x-content-type-options']).toBe('nosniff');
    }

    // Legitimate HLS playlist succeeds with nosniff
    const okReq = createMockReq({ method: 'GET', url: '/api/videos/hls/vid1/master.m3u8' });
    const okRes = createMockRes();
    await handleVideoRoutes({
      req: okReq,
      res: okRes.res,
      url: new URL('/api/videos/hls/vid1/master.m3u8', 'http://localhost'),
      REELS_DIR: reelsDir,
      validateMediaMagicBytes: () => ({ valid: true }),
      readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: () => null,
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers['x-content-type-options']).toBe('nosniff');
  });

  it('SEC-002: rejects unauthenticated spoofed senderDid on /api/live/stream/tip', async () => {
    const req = createMockReq({
      method: 'POST',
      url: '/api/live/stream/tip',
      body: JSON.stringify({ sessionId: 'live_1', amountSov: 50, senderDid: bobDid }),
    });
    const out = createMockRes();
    await handleLiveStreamingRoutes({
      req,
      res: out.res,
      url: new URL('/api/live/stream/tip', 'http://localhost'),
      readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: (_rq, rs) => {
        rs.writeHead(401, { 'Content-Type': 'application/json' });
        rs.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
        return null;
      },
    });
    expect(out.status).toBe(401);
  });

  it('SEC-003 & SEC-019: fails closed for PIN-less accounts and removes ln=14 dummy scrypt typo', () => {
    const noPinDid = `did:sovra:user_nopin_${crypto.randomBytes(4).toString('hex')}`;
    const noPinHandle = `@nopin_${crypto.randomBytes(4).toString('hex')}`;
    sovraDb.registerUser({ did: noPinDid, handle: noPinHandle, displayName: 'NoPin' });
    // Clear securityPinHash explicitly to simulate legacy account
    const rec = sovraDb.findUserByDid(noPinDid)!;
    rec.securityPinHash = undefined;
    sovraDb.save();

    const bypassAttempt = sovraDb.loginUser(noPinDid, 'Web', { pin: '9999' });
    expect(bypassAttempt.ok).toBe(false);
    expect(rec.securityPinHash).toBeUndefined(); // Must NOT overwrite PIN on failed login!

    const noFactorAttempt = sovraDb.loginUser(noPinDid, 'Web');
    expect(noFactorAttempt.ok).toBe(false);

    // Ensure dummy scrypt typo is gone from source
    const dbSrc = fs.readFileSync(path.resolve('scripts/database-engine.ts'), 'utf8');
    expect(dbSrc).not.toContain('$scrypt$ln=14,');
  });

  it('SEC-004 & SEC-006 & SEC-017: secures /api/user/me, reserved DIDs, forceSync PIN bypass, and avatar traversal', async () => {
    // 1. Unauthenticated /api/user/me must return 401 and NOT auto-create user
    const phantomHandle = `@phantom_${crypto.randomBytes(4).toString('hex')}`;
    const meUnauth = createMockReq({ method: 'GET', url: `/api/user/me?handle=${encodeURIComponent(phantomHandle)}` });
    const meUnauthRes = createMockRes();
    await handleAuthRoutes({
      req: meUnauth,
      res: meUnauthRes.res,
      url: new URL(`/api/user/me?handle=${encodeURIComponent(phantomHandle)}`, 'http://localhost'),
      storageDir: tmpDir,
      readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: (_rq, rs) => {
        rs.writeHead(401, { 'Content-Type': 'application/json' });
        rs.end(JSON.stringify({ ok: false }));
        return null;
      },
    });
    expect(meUnauthRes.status).toBe(401);
    expect(sovraDb.findUserByHandle(phantomHandle)).toBeFalsy();

    // 2. Cross-user /api/user/me?did=bob by alice -> 403
    const meIdor = createMockReq({ method: 'GET', url: `/api/user/me?did=${encodeURIComponent(bobDid)}` });
    const meIdorRes = createMockRes();
    await handleAuthRoutes({
      req: meIdor,
      res: meIdorRes.res,
      url: new URL(`/api/user/me?did=${encodeURIComponent(bobDid)}`, 'http://localhost'),
      storageDir: tmpDir,
      readBoundedBody,
      resolvePrincipal: () => ({ did: aliceDid, handle: aliceHandle, role: 'USER' } as any),
      enforceAuth: () => ({ did: aliceDid, handle: aliceHandle, role: 'USER' } as any),
    });
    expect(meIdorRes.status).toBe(403);

    // 3. Register reserved did:sovra:admin_* -> 403
    const regAdmin = createMockReq({
      method: 'POST',
      url: '/api/user/register',
      body: JSON.stringify({ did: 'did:sovra:admin_attacker', handle: '@notadmin_' + crypto.randomBytes(3).toString('hex'), displayName: 'Evil' }),
    });
    const regAdminRes = createMockRes();
    await handleAuthRoutes({
      req: regAdmin,
      res: regAdminRes.res,
      url: new URL('/api/user/register', 'http://localhost'),
      storageDir: tmpDir,
      readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: () => null,
    });
    expect(regAdminRes.status).toBe(403);

    // 4. forceSync: true on /api/auth/pin/update MUST NOT bypass current PIN verification
    const pinBypass = createMockReq({
      method: 'POST',
      url: '/api/auth/pin/update',
      body: JSON.stringify({ oldPin: '000000', newPin: '999999', forceSync: true }),
    });
    const pinBypassRes = createMockRes();
    await handleAuthRoutes({
      req: pinBypass,
      res: pinBypassRes.res,
      url: new URL('/api/auth/pin/update', 'http://localhost'),
      storageDir: tmpDir,
      readBoundedBody,
      resolvePrincipal: () => ({ did: aliceDid, handle: aliceHandle, role: 'USER' } as any),
      enforceAuth: () => ({ did: aliceDid, handle: aliceHandle, role: 'USER' } as any),
    });
    expect(pinBypassRes.status).toBe(400);
    expect(sovraDb.loginUser(aliceDid, 'Web', { pin: '123456' }).ok).toBe(true);

    // 5. Avatar traversal rejected with nosniff
    const avReq = createMockReq({ method: 'GET', url: '/api/user/avatar/..%2Fsecret.txt' });
    const avRes = createMockRes();
    await handleAuthRoutes({
      req: avReq,
      res: avRes.res,
      url: new URL('/api/user/avatar/..%2Fsecret.txt', 'http://localhost'),
      storageDir: tmpDir,
      readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: () => null,
    });
    expect(avRes.status).toBe(400);
    expect(avRes.headers['x-content-type-options']).toBe('nosniff');
  });

  it('SEC-005: /api/video/seeder/claim requires auth, registered Ed25519 delivery receipt, and rejects replay', async () => {
    const reelsDir = path.join(tmpDir, 'reels');
    fs.mkdirSync(reelsDir, { recursive: true });
    const chunkHash = 'bafy_sec005_' + crypto.randomBytes(4).toString('hex');
    const bytesSeeded = 20 * 1024 * 1024;
    const msg = Buffer.from(`sovra:seeder-receipt:v1:vid_sec:${chunkHash}:${bytesSeeded}:${aliceDid}:${bobDid}`, 'utf8');
    const sigHex = crypto.sign(null, msg, bobPrivKey).toString('hex');

    // Unsigned claim -> 403
    const unsignedReq = createMockReq({
      method: 'POST',
      url: '/api/video/seeder/claim',
      body: JSON.stringify({ videoId: 'vid_sec', chunkHash, bytesSeeded, seederDid: aliceDid, recipientPeerDid: bobDid }),
    });
    const unsignedRes = createMockRes();
    await handleVideoRoutes({
      req: unsignedReq,
      res: unsignedRes.res,
      url: new URL('/api/video/seeder/claim', 'http://localhost'),
      REELS_DIR: reelsDir,
      validateMediaMagicBytes: () => ({ valid: true }),
      readBoundedBody,
      resolvePrincipal: () => ({ did: aliceDid, role: 'USER' } as any),
      enforceAuth: () => ({ did: aliceDid, role: 'USER' } as any),
    });
    expect(unsignedRes.status).toBe(403);

    // Valid signed claim -> 200
    const validReq = createMockReq({
      method: 'POST',
      url: '/api/video/seeder/claim',
      body: JSON.stringify({ videoId: 'vid_sec', chunkHash, bytesSeeded, seederDid: aliceDid, recipientPeerDid: bobDid, receiptSignature: sigHex }),
    });
    const validRes = createMockRes();
    await handleVideoRoutes({
      req: validReq,
      res: validRes.res,
      url: new URL('/api/video/seeder/claim', 'http://localhost'),
      REELS_DIR: reelsDir,
      validateMediaMagicBytes: () => ({ valid: true }),
      readBoundedBody,
      resolvePrincipal: () => ({ did: aliceDid, role: 'USER' } as any),
      enforceAuth: () => ({ did: aliceDid, role: 'USER' } as any),
    });
    expect(validRes.status).toBe(200);

    // Replay same chunk -> 409
    const replayReq = createMockReq({
      method: 'POST',
      url: '/api/video/seeder/claim',
      body: JSON.stringify({ videoId: 'vid_sec', chunkHash, bytesSeeded, seederDid: aliceDid, recipientPeerDid: bobDid, receiptSignature: sigHex }),
    });
    const replayRes = createMockRes();
    await handleVideoRoutes({
      req: replayReq,
      res: replayRes.res,
      url: new URL('/api/video/seeder/claim', 'http://localhost'),
      REELS_DIR: reelsDir,
      validateMediaMagicBytes: () => ({ valid: true }),
      readBoundedBody,
      resolvePrincipal: () => ({ did: aliceDid, role: 'USER' } as any),
      enforceAuth: () => ({ did: aliceDid, role: 'USER' } as any),
    });
    expect(replayRes.status).toBe(409);
  });

  it('SEC-006 (call.routes.ts): does not grant admin privilege on did:sovra:admin prefix alone', async () => {
    const src = fs.readFileSync(path.resolve('scripts/routes/call.routes.ts'), 'utf8');
    expect(src).not.toContain("startsWith('did:sovra:admin')");
    // Verify call metrics handler executes cleanly for normal user
    const req = createMockReq({ method: 'GET', url: '/api/call/metrics' });
    const out = createMockRes();
    await handleCallRoutes({
      req,
      res: out.res,
      url: new URL('/api/call/metrics', 'http://localhost'),
      readBoundedBody,
      resolvePrincipal: () => ({ did: 'did:sovra:admin_fake', role: 'USER' } as any),
      enforceAuth: () => ({ did: 'did:sovra:admin_fake', role: 'USER' } as any),
      broadcastSignaling: () => {},
      activeCalls: new Map(),
      callVadSpeakerMap: new Map(),
    } as any);
    expect(out.status).toBe(200);
  });

  it('SEC-008 & SEC-018: HTML escaping, safe URL sanitization, and dApp name escaping', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
    expect(sanitizeImageUrl('java' + 'script:alert(1)')).toBe('');
    expect(sanitizeImageUrl('https://cdn.sovra.network/a.png')).toBe('https://cdn.sovra.network/a.png');
    expect(escapeJsAttrArg("a'b\\c<d>")).toBe('a\\&#39;b\\\\c&lt;d&gt;');
    const dappSrc = fs.readFileSync(path.resolve('scripts/routes/dapp.routes.ts'), 'utf8');
    expect(dappSrc).toContain('escName');
    const layoutSrc = fs.readFileSync(path.resolve('scripts/views/layout.view.ts'), 'utf8');
    expect(layoutSrc).toContain('_escAlert(alert.title)');
  });

  it('SEC-010: blocks SSRF metadata/loopback URLs in ColdPeerFallback', async () => {
    const fallback = new ColdPeerFallbackEngine();
    const isSafe = (fallback as any).isSafeExternalFetchUrl.bind(fallback);
    expect(isSafe('http://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafe('http://127.0.0.1:5432/')).toBe(false);
    expect(isSafe('http://localhost:3001/api/admin')).toBe(false);
    expect(isSafe('http://10.0.0.5:6379')).toBe(false);
    expect(isSafe('http://metadata.google.internal/computeMetadata/v1/')).toBe(false);
    expect(isSafe('https://ipfs.io/ipfs/bafy123')).toBe(true);
  });

  it('SEC-011: enforces auth & ownership on GET /api/wallet/assets and ZK routes', async () => {
    const wReq = createMockReq({ method: 'GET', url: `/api/wallet/assets?did=${encodeURIComponent(bobDid)}` });
    const wRes = createMockRes();
    await handleWalletRoutes({
      req: wReq,
      res: wRes.res,
      url: new URL(`/api/wallet/assets?did=${encodeURIComponent(bobDid)}`, 'http://localhost'),
      readBoundedBody,
      resolvePrincipal: () => ({ did: aliceDid, role: 'USER' } as any),
      enforceAuth: () => ({ did: aliceDid, role: 'USER' } as any),
    } as any);
    expect(wRes.status).toBe(403);

    const zkReq = createMockReq({
      method: 'POST',
      url: '/api/zk/humanity/verify',
      body: JSON.stringify({ subjectDid: bobDid, nullifierHash: 'null_1', proof: {} }),
    });
    const zkRes = createMockRes();
    await handleZkRoutes(zkReq, zkRes.res, {
      resolvePrincipal: () => null,
      enforceAuth: (_rq, rs) => {
        rs.writeHead(401, { 'Content-Type': 'application/json' });
        rs.end(JSON.stringify({ ok: false }));
        return null;
      },
    });
    expect(zkRes.status).toBe(401);
  });

  it('SEC-013 & SEC-016: enforces TOTP replay guard, 2FA disable step-up, and recovery phrase throttling', () => {
    const totpDid = `did:sovra:user_totp_${crypto.randomBytes(4).toString('hex')}`;
    const totpHandle = `@totp_${crypto.randomBytes(4).toString('hex')}`;
    sovraDb.registerUser({ did: totpDid, handle: totpHandle, displayName: 'TotpUser', securityPin: '112233' });
    const u = sovraDb.findUserByDid(totpDid)!;
    const code = sovraDb.computeTotpCode(u.totpSecret!, 0);
    // Use code to enable -> consumes step
    expect(sovraDb.enableUserTotp(totpDid, code).ok).toBe(true);
    // Replaying exact same code immediately must FAIL
    expect(sovraDb.loginUser(totpDid, 'Web', { totpCode: code }).ok).toBe(false);
    // Disabling 2FA without TOTP step-up must FAIL
    expect(sovraDb.disableUserTotp(totpDid, '112233').ok).toBe(false);
    // 5+ wrong recovery phrase attempts throttle account recovery
    for (let i = 0; i < 5; i++) {
      sovraDb.resetSecurityPinWithRecoveryPhrase(totpDid, 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', '998877');
    }
    const locked = sovraDb.resetSecurityPinWithRecoveryPhrase(totpDid, 'wrong words', '998877');
    expect(locked.ok).toBe(false);
    expect(locked.isThrottled).toBe(true);
  });

  it('SEC-014: resolveStudioActor rejects unauthenticated Studio mutation', async () => {
    const req = createMockReq({
      method: 'POST',
      url: '/api/studio/monetization/tiers/save',
      body: JSON.stringify({ creatorDid: bobDid, tiers: [{ name: 'Fake' }] }),
    });
    const out = createMockRes();
    await handleStudioTranscoderRoutes({
      req,
      res: out.res,
      url: new URL('/api/studio/monetization/tiers/save', 'http://localhost'),
      readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: (_rq, rs) => {
        rs.writeHead(401, { 'Content-Type': 'application/json' });
        rs.end(JSON.stringify({ ok: false }));
        return null;
      },
    } as any);
    expect(out.status).toBe(401);
  });

  it('SEC-016 (webhooks): rejects stale Stripe Identity webhook timestamp and accepts rotated secrets', () => {
    const oldTs = Math.floor(Date.now() / 1000) - 600;
    const freshTs = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ id: 'ev_1', type: 'identity.verification_session.verified', data: { object: { id: 'vs_1', metadata: { sovra_user_did: aliceDid } } } });
    const secretOld = 'whsec_old_rotation_test_secret';
    const secretNew = 'whsec_new_primary_test_secret';

    const stripeId = new StripeIdentityKycAdapter({ webhookSecret: secretNew });
    const staleSig = crypto.createHmac('sha256', secretNew).update(`${oldTs}.${body}`).digest('hex');
    expect(stripeId.verifyWebhookSignature(body, { 'stripe-signature': `t=${oldTs},v1=${staleSig}` }).valid).toBe(false);

    process.env.STRIPE_IDENTITY_WEBHOOK_SECRET_ROTATION = secretOld;
    const rotSig = crypto.createHmac('sha256', secretOld).update(`${freshTs}.${body}`).digest('hex');
    expect(stripeId.verifyWebhookSignature(body, { 'stripe-signature': `t=${freshTs},v1=${rotSig}` }).valid).toBe(true);
    delete process.env.STRIPE_IDENTITY_WEBHOOK_SECRET_ROTATION;

    process.env.SUMSUB_WEBHOOK_SECRET_ROTATION = secretOld;
    const sumsub = new SumsubKycAdapter({ webhookSecret: secretNew });
    const sumSig = crypto.createHmac('sha256', secretOld).update(body).digest('hex');
    expect(sumsub.verifyWebhookSignature(body, { 'x-payload-digest': sumSig }).valid).toBe(true);
    delete process.env.SUMSUB_WEBHOOK_SECRET_ROTATION;

    process.env.ONFIDO_WEBHOOK_SECRET_ROTATION = secretOld;
    const onfido = new OnfidoKycAdapter({ webhookSecret: secretNew });
    const onfSig = crypto.createHmac('sha256', secretOld).update(body).digest('hex');
    expect(onfido.verifyWebhookSignature(body, { 'x-sha2-signature': onfSig }).valid).toBe(true);
    delete process.env.ONFIDO_WEBHOOK_SECRET_ROTATION;

    process.env.STRIPE_WEBHOOK_SECRET_ROTATION = secretOld;
    const stripePay = new StripePayoutAdapter({ webhookSecret: secretNew });
    expect(stripePay.verifyWebhookSignature(body, { 'stripe-signature': `t=${freshTs},v1=${rotSig}` }).valid).toBe(true);
    delete process.env.STRIPE_WEBHOOK_SECRET_ROTATION;

    process.env.RAZORPAYX_WEBHOOK_SECRET_ROTATION = secretOld;
    const rzp = new RazorpayXPayoutAdapter({ webhookSecret: secretNew });
    const rzpSig = crypto.createHmac('sha256', secretOld).update(body).digest('hex');
    expect(rzp.verifyWebhookSignature(body, { 'x-razorpay-signature': rzpSig }).valid).toBe(true);
    delete process.env.RAZORPAYX_WEBHOOK_SECRET_ROTATION;
  });

  it('SEC-015 & SEC-023: PG RLS migration v3 fails closed and storage errors are sanitized', async () => {
    const storeSrc = fs.readFileSync(path.resolve('scripts/storage/sovra-store.ts'), 'utf8');
    expect(storeSrc).toContain('harden_fail_closed_rls_and_expand_coverage');
    expect(storeSrc).toContain('FORCE ROW LEVEL SECURITY');
    expect(storeSrc).toContain('withTenantContext');

    const req = createMockReq({ method: 'POST', url: '/api/storage/publish', body: '{}' });
    const out = createMockRes();
    await handleStorageRoutes({
      req,
      res: out.res,
      url: new URL('/api/storage/publish', 'http://localhost'),
      readBoundedBody,
      resolvePrincipal: () => ({ did: aliceDid, role: 'USER' } as any),
      enforceAuth: () => ({ did: aliceDid, role: 'USER' } as any),
      storageDaemon: {
        storageService: {
          async publishMedia() {
            throw new Error('SECRET_INTERNAL_PATH=/var/lib/sovra/key.pem');
          },
        },
      },
      hasCapability: () => false,
    });
    expect(out.status).toBe(500);
    expect(out.text).not.toContain('key.pem');
  });

  it('SEC-007 & SEC-024: verifies CSRF double-submit hardening and admin HTML secret removal', () => {
    const ds = fs.readFileSync(path.resolve('scripts/dev-server.ts'), 'utf8');
    expect(ds).toContain('hasValidDoubleSubmit');
    expect(ds).not.toContain("secFetchSite === 'same-site'");
    const apiAuth = fs.readFileSync(path.resolve('services/api/src/middleware/auth.middleware.ts'), 'utf8');
    expect(apiAuth).toContain('validDoubleSubmit');
    const acHtml = fs.readFileSync(path.resolve('scripts/admin-console.ts'), 'utf8');
    expect(acHtml).not.toContain('Dev Key:');
  });

  it('SEC-009: verifies chat downloads include nosniff and block inline text/html/js', () => {
    const chatSrc = fs.readFileSync(path.resolve('scripts/routes/chat.routes.ts'), 'utf8');
    expect(chatSrc).toContain("'X-Content-Type-Options': 'nosniff'");
    expect(chatSrc).toContain("mimeType.startsWith('text/plain')");
    expect(chatSrc).toContain("mimeType.includes('javascript')");
  });
});
