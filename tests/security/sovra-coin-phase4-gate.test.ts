/**
 * @file tests/security/sovra-coin-phase4-gate.test.ts
 * SOVRA COIN — PHASE 4 GATE: TRADING HARDENING, MAGIC-BYTE MEDIA VALIDATION, CSRF & ZERO-MOCK UI
 *
 * Verifies:
 * 1. Live non-demo trading orders fail closed when FIAT_PAYOUT_PROVIDER_ENABLED != 'true' or KYC < Tier 1.
 * 2. Stripe/RazorpayX webhook adapters reject tampered/missing/replayed HMAC signatures.
 * 3. Spoofed video/mp4, mismatched container MIME, and feed media uploads are rejected (400) via real magic-bytes.
 * 4. Cookie-authenticated mutating requests in both dev-server and admin-console enforce strict CSRF validation.
 * 5. Mobile & web UI contain zero hardcoded 450.5 balances, mock validators/disputes, or fabricated txHash receipts.
 */

import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { StripePayoutAdapter, RazorpayXPayoutAdapter } from '../../scripts/payments/fiat-gateway.ts';
import { handleTradingRoutes } from '../../scripts/routes/trading.routes.ts';
import { createCheckAdminRbac } from '../../scripts/routes/admin-console.routes.ts';
import { sovraDb } from '../../scripts/database-engine.ts';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as any).port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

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
  throw new Error(`Server at ${baseUrl} did not respond within ${timeoutMs}ms\n${getLogs()}`);
}

function createMockReqRes(
  method: string,
  urlPath: string,
  headers: Record<string, string> = {},
  bodyObj?: any,
) {
  const req = new http.IncomingMessage(null as any);
  req.method = method;
  req.url = urlPath;
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const res = new http.ServerResponse(req);
  let statusCode = 200;
  let rawBody = '';
  res.writeHead = (code: number) => {
    statusCode = code;
    return res;
  };
  res.end = (chunk?: any) => {
    if (chunk) rawBody += String(chunk);
    return res;
  };
  return {
    req,
    res,
    readBoundedBody: async () => ({ body: bodyObj !== undefined ? JSON.stringify(bodyObj) : '', ok: true }),
    getResult: () => ({ status: statusCode, data: rawBody ? JSON.parse(rawBody) : null }),
  };
}

describe('SOVRA COIN Phase 4 Gate — Trading, CSRF, Media Magic Bytes & Zero-Mock UI', () => {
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

  it('1. Live non-demo trading orders require FIAT_PAYOUT_PROVIDER_ENABLED=true and verified KYC Tier >= 1', async () => {
    sovraDb.load();
    const uid = crypto.randomUUID().slice(0, 8);
    const traderDid = `did:sovra:p4_trader_${uid}`;
    sovraDb.registerUser({
      did: traderDid,
      handle: `@p4_trader_${uid}`,
      displayName: 'Phase4 Trader',
      balanceSov: 100.0,
    } as any);
    sovraDb.depositSandboxFiat({ userDid: traderDid, amountScaled: 500_000_000n }); // ₹50,000

    const prevEnabled = process.env.FIAT_PAYOUT_PROVIDER_ENABLED;
    try {
      delete process.env.FIAT_PAYOUT_PROVIDER_ENABLED;
      const callTrading = async (method: string, p: string, body?: any) => {
        const m = createMockReqRes(method, p, {}, body);
        await handleTradingRoutes({
          req: m.req,
          res: m.res,
          url: new URL('http://127.0.0.1:3001' + p),
          readBoundedBody: m.readBoundedBody,
          resolvePrincipal: () => ({ did: traderDid, handle: `@p4_trader_${uid}`, role: 'USER' } as any),
          enforceAuth: () => ({ did: traderDid, handle: `@p4_trader_${uid}`, role: 'USER' } as any),
        });
        return m.getResult();
      };

      const disabledCfg = await callTrading('GET', '/api/trading/config');
      expect(disabledCfg.status).toBe(200);
      expect(disabledCfg.data.compliance.realFiatGatewayEnabled).toBe(false);
      expect(disabledCfg.data.compliance.mode).toBe('SANDBOX_INTERNAL_LEDGER');

      const deniedDisabled = await callTrading('POST', '/api/trading/order', {
        side: 'buy',
        orderType: 'limit',
        quantity: 2,
        price: 100,
        isDemo: false,
      });
      expect(deniedDisabled.status).toBe(403);
      expect(deniedDisabled.data.code).toBe('ERR_FIAT_GATEWAY_DISABLED');

      process.env.FIAT_PAYOUT_PROVIDER_ENABLED = 'true';

      const deniedKyc = await callTrading('POST', '/api/trading/order', {
        side: 'buy',
        orderType: 'limit',
        quantity: 2,
        price: 100,
        isDemo: false,
      });
      expect(deniedKyc.status).toBe(403);
      expect(deniedKyc.data.code).toBe('ERR_KYC_REQUIRED');

      await sovraDb.getSovraStore().upsertKycVerification({
        did: traderDid,
        tier: 1,
        status: 'VERIFIED',
        provider: 'did-key-kyc',
        submittedAt: Date.now(),
        verifiedAt: Date.now(),
        updatedAt: Date.now(),
      });

      const liveOrder = await callTrading('POST', '/api/trading/order', {
        side: 'buy',
        orderType: 'limit',
        quantity: 2,
        price: 100,
        isDemo: false,
      });
      expect(liveOrder.status).toBe(200);
      expect(liveOrder.data.ok).toBe(true);
    } finally {
      if (prevEnabled === undefined) delete process.env.FIAT_PAYOUT_PROVIDER_ENABLED;
      else process.env.FIAT_PAYOUT_PROVIDER_ENABLED = prevEnabled;
    }
  });

  it('2. Stripe and RazorpayX webhook adapters reject tampered, missing, and replayed HMAC signatures', () => {
    const stripe = new StripePayoutAdapter({ secretKey: 'sk_test_1', webhookSecret: 'whsec_test_1' });
    const rawStripe = JSON.stringify({
      type: 'payout.paid',
      data: { object: { id: 'po_1', metadata: { sovra_payout_id: 'pay_1' } } },
    });
    const nowSec = Math.floor(Date.now() / 1000);
    const oldSec = nowSec - 600;
    const oldSig = crypto.createHmac('sha256', 'whsec_test_1').update(`${oldSec}.${rawStripe}`).digest('hex');

    expect(stripe.verifyWebhookSignature(rawStripe, {}).valid).toBe(false);
    expect(stripe.verifyWebhookSignature(rawStripe, { 'stripe-signature': `t=${nowSec},v1=deadbeef` }).valid).toBe(false);
    expect(stripe.verifyWebhookSignature(rawStripe, { 'stripe-signature': `t=${oldSec},v1=${oldSig}` }).valid).toBe(false);

    const validStripeSig = crypto.createHmac('sha256', 'whsec_test_1').update(`${nowSec}.${rawStripe}`).digest('hex');
    const stripeOk = stripe.verifyWebhookSignature(rawStripe, { 'stripe-signature': `t=${nowSec},v1=${validStripeSig}` });
    expect(stripeOk.valid).toBe(true);
    expect(stripeOk.event?.outcome).toBe('SETTLED');

    const rzp = new RazorpayXPayoutAdapter({
      keyId: 'rzp_k',
      keySecret: 'rzp_s',
      accountNumber: '12345',
      webhookSecret: 'rzp_whsec',
    });
    const rawRzp = JSON.stringify({ event: 'payout.failed', payload: { payout: { entity: { id: 'pout_1', reference_id: 'pay_2' } } } });
    expect(rzp.verifyWebhookSignature(rawRzp, { 'x-razorpay-signature': 'tampered' }).valid).toBe(false);
    const validRzpSig = crypto.createHmac('sha256', 'rzp_whsec').update(rawRzp).digest('hex');
    const rzpOk = rzp.verifyWebhookSignature(rawRzp, { 'x-razorpay-signature': validRzpSig });
    expect(rzpOk.valid).toBe(true);
    expect(rzpOk.event?.outcome).toBe('FAILED');
  });

  it('3. admin-console checkAdminRbac enforces CSRF protection on cookie-authenticated mutating requests', () => {
    const adminDid = 'did:sovra:admin_p4_' + crypto.randomUUID().slice(0, 6);
    const adminTok = 'adm_tok_' + crypto.randomUUID();
    const fakeSec = {
      resolveAdminSession: (t: string) => (t === adminTok ? { did: adminDid, role: 'SUPER_ADMIN' } : null),
      authorize: () => ({ authorized: true }),
    };
    const checkAdminRbac = createCheckAdminRbac(fakeSec);

    // Cookie-authenticated POST with NO CSRF token and NO same-origin verification must be blocked
    const reqNoCsrf = new http.IncomingMessage(null as any);
    reqNoCsrf.method = 'POST';
    reqNoCsrf.headers = { cookie: `sovra_admin_token=${adminTok}` };
    const blockedNoCsrf = checkAdminRbac(reqNoCsrf, 'take_rate:write');
    expect(blockedNoCsrf.authorized).toBe(false);
    expect(blockedNoCsrf.statusCode).toBe(403);
    expect(blockedNoCsrf.error).toContain('CSRF_VALIDATION_FAILED');

    // Cookie-authenticated cross-site attempt must be blocked even with X-Requested-With
    const reqCrossSite = new http.IncomingMessage(null as any);
    reqCrossSite.method = 'POST';
    reqCrossSite.headers = {
      cookie: `sovra_admin_token=${adminTok}`,
      'sec-fetch-site': 'cross-site',
      'x-requested-with': 'XMLHttpRequest',
    };
    const blockedCross = checkAdminRbac(reqCrossSite, 'take_rate:write');
    expect(blockedCross.authorized).toBe(false);
    expect(blockedCross.statusCode).toBe(403);

    // Same-site cookie request with X-CSRF-Token passes
    const reqWithCsrf = new http.IncomingMessage(null as any);
    reqWithCsrf.method = 'POST';
    reqWithCsrf.headers = {
      cookie: `sovra_admin_token=${adminTok}`,
      'sec-fetch-site': 'same-origin',
      'x-csrf-token': 'valid_admin_csrf',
    };
    const allowed = checkAdminRbac(reqWithCsrf, 'take_rate:write');
    expect(allowed.authorized).toBe(true);
  });

  it('4. Live dev-server enforces strict video/image magic bytes on upload+feed AND blocks CSRF without origin/token', async () => {
    const dir = mkTmp('sovra-p4-http-');
    const port = await getFreePort();
    const httpsPort = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(port),
      HTTPS_PORT: String(httpsPort),
      SOVRA_STORAGE_DIR: dir,
      SOVRA_THROTTLE_SECRET: 'phase4-gate-test-secret-minimum-32-chars!',
      SOVRA_BENCHMARK_MODE: 'true',
      SOVRA_ALLOW_DNS: 'false',
    };
    delete childEnv.VITEST;
    delete childEnv.VITEST_WORKER_ID;

    let logs = '';
    const proc = spawn(process.execPath, ['--experimental-strip-types', 'scripts/dev-server.ts'], {
      cwd: process.cwd(),
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    procs.push(proc);
    proc.stdout?.on('data', (d) => { logs += d.toString(); });
    proc.stderr?.on('data', (d) => { logs += d.toString(); });

    await waitForServer(baseUrl, proc, () => logs.slice(-2000));

    const regRes = await fetch(`${baseUrl}/api/user/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: `@p4_media_${Date.now()}`, securityPin: '123456' }),
    });
    expect(regRes.status).toBe(200);
    const regData = (await regRes.json()) as any;
    const token = regData.sessionToken;

    // A) Spoofed video/mp4 (plain ASCII text instead of ftyp box) -> MUST reject 400 on /api/media/upload
    const spoofedUpload = await fetch(`${baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        mediaBase64: Buffer.from('FAKE_TEXT_DISGUISED_AS_MP4_VIDEO').toString('base64'),
        mimeType: 'video/mp4',
      }),
    });
    expect(spoofedUpload.status).toBe(400);

    // B) PNG magic bytes disguised with declared mimeType 'video/mp4' -> MUST reject 400
    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const mismatchedUpload = await fetch(`${baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        mediaBase64: pngBytes.toString('base64'),
        mimeType: 'video/mp4',
      }),
    });
    expect(mismatchedUpload.status).toBe(400);

    // C) PE executable MZ header disguised as image/png -> MUST reject 400
    const exeUpload = await fetch(`${baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        mediaBase64: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]).toString('base64'),
        mimeType: 'image/png',
      }),
    });
    expect(exeUpload.status).toBe(400);

    // D) Spoofed video on POST /api/feed/create -> MUST reject 400
    const spoofedFeed = await fetch(`${baseUrl}/api/feed/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        caption: 'Spoofed video payload test',
        mediaVideo: `data:video/mp4;base64,${Buffer.from('NOT_A_REAL_MP4_BOX').toString('base64')}`,
        postType: 'video',
      }),
    });
    expect(spoofedFeed.status).toBe(400);

    // E) Valid MP4 (ftypisom box) passes /api/feed/create
    const validFeed = await fetch(`${baseUrl}/api/feed/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        caption: 'Valid MP4 header feed post',
        mediaVideo: 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAAIZnJlZQAAAAhmZGF0AAAACm1vb3Y=',
        postType: 'video',
      }),
    });
    expect(validFeed.status).toBe(200);

    // F) Cookie-authenticated POST WITHOUT CSRF token, Origin, or Sec-Fetch-Site MUST reject 401
    const csrfMissing = await fetch(`${baseUrl}/api/feed/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `sovra_session_token=${token}`,
      },
      body: JSON.stringify({ caption: 'Unprotected cookie mutation' }),
    });
    expect([401, 403]).toContain(csrfMissing.status);

    // G) Cookie-authenticated POST WITH Sec-Fetch-Site: cross-site MUST reject even if X-Requested-With set
    const csrfCross = await fetch(`${baseUrl}/api/feed/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `sovra_session_token=${token}`,
        'Sec-Fetch-Site': 'cross-site',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ caption: 'Cross site forgery' }),
    });
    expect([401, 403]).toContain(csrfCross.status);

    // G2) Cookie-authenticated POST WITH mismatched/single X-CSRF-Token (no matching sovra_csrf cookie) rejected
    const csrfBogus = await fetch(`${baseUrl}/api/feed/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `sovra_session_token=${token}`,
        'X-CSRF-Token': 'bogus_unmatched_token_p4',
      },
      body: JSON.stringify({ caption: 'Bogus CSRF header' }),
    });
    expect([401, 403]).toContain(csrfBogus.status);

    // H) Cookie-authenticated POST WITH matching double-submit sovra_csrf cookie + X-CSRF-Token succeeds
    const validCsrfToken = 'p4_double_submit_csrf_0123456789abcdef';
    const csrfOk = await fetch(`${baseUrl}/api/feed/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `sovra_session_token=${token}; sovra_csrf=${validCsrfToken}`,
        'X-CSRF-Token': validCsrfToken,
      },
      body: JSON.stringify({ caption: 'Legitimate CSRF-protected cookie post' }),
    });
    expect(csrfOk.status).toBe(200);
  }, 45_000);

  it('5. Mobile and web UI files contain zero hardcoded 450.5 balances, mock validators/cases, or fake txHash fallbacks', () => {
    const filesToCheck = [
      'apps/sovra-mobile/src/components/CreatorStudioDrawer.tsx',
      'apps/sovra-mobile/src/components/SovereignCheckoutModal.tsx',
      'apps/sovra-mobile/src/components/SovereignHeroAnchorCard.tsx',
      'apps/sovra-mobile/src/screens/FeedScreen.tsx',
      'apps/sovra-mobile/src/screens/CommunityJuryScreen.tsx',
      'apps/sovra-mobile/src/screens/MeScreen.tsx',
      'apps/sovra-mobile/src/navigation/BottomTabNavigator.tsx',
      'apps/sovra-mobile/src/services/api.ts',
      'scripts/views/scripts.view.ts',
      'scripts/views/layout.view.ts',
    ];

    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(content, `${rel} must not contain 450.5 fallback`).not.toContain('450.5');
      expect(content, `${rel} must not contain mock validator Genesis Core Validator`).not.toContain('Genesis Core Validator');
      expect(content, `${rel} must not contain mock dispute disp_2026_`).not.toContain('disp_2026_');
      expect(content, `${rel} must not contain $1500.00 USD placeholder`).not.toContain('1500.00 USD');
    }

    const creatorDrawer = fs.readFileSync(path.resolve(process.cwd(), 'apps/sovra-mobile/src/components/CreatorStudioDrawer.tsx'), 'utf8');
    expect(creatorDrawer).not.toContain('simHash');
    expect(creatorDrawer).not.toContain('job_hls_mesh_99');

    const mobileApi = fs.readFileSync(path.resolve(process.cwd(), 'apps/sovra-mobile/src/services/api.ts'), 'utf8');
    expect(mobileApi).not.toContain('randomHex');
  });
});
