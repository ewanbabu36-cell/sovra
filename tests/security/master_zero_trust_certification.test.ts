import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { AdminSecurityEngine } from '../../packages/identity/dist/index.js';
import { sovraDb } from '../../scripts/database-engine.ts';
import { verifySignedStreamTicket, createSignedStreamTicket } from '../../scripts/routes/media.routes.ts';
import { renderClientScripts } from '../../scripts/views/scripts.view.ts';
import { validateEnvironment } from '../../scripts/env-validator.ts';
import { WalletController } from '../../services/api/src/controllers/wallet.controller.ts';
import { SharedSecurityStore } from '../../services/api/src/storage/shared-security-store.ts';
import { EventValidationPipeline } from '../../packages/protocol/dist/index.js';

const TEST_PORT = 3297;
const P2P_PORT = 4297;
const HTTPS_PORT = 3697;
const ADMIN_SECRET = crypto.randomBytes(24).toString('hex'); // 48 hex chars
const THROTTLE_SECRET = crypto.randomBytes(32).toString('hex'); // 64 hex chars
const METRICS_TOKEN = crypto.randomBytes(24).toString('hex');
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

async function reqHttp(
  urlPath: string,
  opts: RequestInit = {},
): Promise<{ status: number; headers: Headers; text: string; json: any }> {
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    ...opts,
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON response
  }
  return { status: res.status, headers: res.headers, text, json };
}

describe('MASTER ZERO-TRUST SECURITY CERTIFICATION MATRIX (Categories A-H)', () => {
  let serverProc: ChildProcess | null = null;
  let storageDir = '';
  let bootLogs = '';

  let aliceDid = '';
  let aliceToken = '';
  let bobDid = '';
  let bobToken = '';

  beforeAll(async () => {
    storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-zt-cert-'));

    const env: Record<string, string | undefined> = {
      ...process.env,
      NODE_ENV: 'production',
      SOVRA_STRICT_AUTH: 'true',
      SOVRA_DISABLE_HTTPS: 'true',
      PORT: String(TEST_PORT),
      SOVRA_HTTP_PORT: String(TEST_PORT),
      HTTPS_PORT: String(HTTPS_PORT),
      SOVRA_HTTPS_PORT: String(HTTPS_PORT),
      SOVRA_P2P_PORT: String(P2P_PORT),
      SOVRA_STORAGE_DIR: storageDir,
      ADMIN_SECRET_KEY: ADMIN_SECRET,
      SOVRA_THROTTLE_SECRET: THROTTLE_SECRET,
      SOVRA_BLE_HMAC_SECRET: crypto.randomBytes(32).toString('hex'),
      METRICS_BEARER_TOKEN: METRICS_TOKEN,
      SOVRA_ALLOWED_ORIGINS: 'https://sovra.network',
      SOVRA_APPLE_TEAM_ID: 'ABCDE12345',
      SOVRA_ANDROID_CERT_SHA256: 'AA:BB:CC:DD:EE:FF',
    };
    delete env.VITEST;

    serverProc = spawn(
      process.execPath,
      ['--experimental-strip-types', path.resolve(__dirname, '../../scripts/dev-server.ts')],
      {
        cwd: path.resolve(__dirname, '../..'),
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    serverProc.stdout?.on('data', (d) => {
      bootLogs += d.toString();
    });
    serverProc.stderr?.on('data', (d) => {
      bootLogs += d.toString();
    });

    const deadline = Date.now() + 25000;
    let ready = false;
    while (Date.now() < deadline) {
      if (serverProc.exitCode !== null) {
        throw new Error(`Strict prod server exited prematurely (${serverProc.exitCode}):\n${bootLogs.slice(-2000)}`);
      }
      try {
        const res = await fetch(`${BASE_URL}/healthz`, { signal: AbortSignal.timeout(1500) });
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {
        // Retry until ready
      }
      await new Promise((r) => setTimeout(r, 350));
    }
    if (!ready) {
      throw new Error(`Strict prod server did not become ready within 25s:\n${bootLogs.slice(-2000)}`);
    }

    // P0: Client-supplied non-zero balanceSov during registration must be rejected (403)
    const selfMintRes = await reqHttp('/api/user/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handle: '@self_mint_attacker',
        displayName: 'Self Mint',
        securityPin: '123456',
        balanceSov: 99999,
      }),
    });
    expect(selfMintRes.status).toBe(403);

    // Register two clean test users (Alice & Bob) for BOLA & ownership checks (zero initial balance)
    const aRes = await reqHttp('/api/user/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handle: '@alice_zt_cert',
        displayName: 'Alice Cert',
        securityPin: '123456',
      }),
    });
    expect(aRes.status).toBe(200);
    aliceDid = aRes.json?.user?.did;
    aliceToken = aRes.json?.sessionToken;
    expect(aliceDid).toBeTruthy();
    expect(aliceToken).toBeTruthy();
    expect(Number(aRes.json?.user?.balanceSov ?? aRes.json?.user?.balance_sov ?? -1)).toBe(0);

    const bRes = await reqHttp('/api/user/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handle: '@bob_zt_cert',
        displayName: 'Bob Cert',
        securityPin: '654321',
      }),
    });
    expect(bRes.status).toBe(200);
    bobDid = bRes.json?.user?.did;
    bobToken = bRes.json?.sessionToken;
    expect(bobDid).toBeTruthy();
    expect(bobToken).toBeTruthy();
  }, 40000);

  afterAll(async () => {
    if (serverProc && serverProc.exitCode === null) {
      serverProc.kill('SIGKILL');
      await new Promise((r) => setTimeout(r, 200));
    }
    try {
      fs.rmSync(storageDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  });

  // =========================================================================
  // Category A: Transport, Headers, CORS, Source Maps, Universal Links & Metrics
  // =========================================================================
  it('Category A1: Production HTML headers, CORS fail-closed, source maps 404, and parameterized .well-known', async () => {
    const home = await reqHttp('/');
    expect(home.status).toBe(200);
    expect(home.headers.get('content-security-policy')).toBeTruthy();
    expect(['DENY', 'SAMEORIGIN']).toContain(home.headers.get('x-frame-options'));
    expect(home.headers.get('x-content-type-options')).toBe('nosniff');

    const corsPreflight = await reqHttp('/api/user/login', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example',
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(corsPreflight.status).toBe(403);
    expect(corsPreflight.headers.get('access-control-allow-origin')).toBeNull();

    const jsMap = await reqHttp('/assets/sovra-client.js.map');
    const cssMap = await reqHttp('/assets/sovra.css.map');
    expect(jsMap.status).toBe(404);
    expect(cssMap.status).toBe(404);

    const aasa = await reqHttp('/.well-known/apple-app-site-association');
    expect(aasa.status).toBe(200);
    expect(aasa.text).toContain('ABCDE12345.network.sovra.mobile');
    expect(aasa.text).not.toContain('TEAMID.');

    const assetLinks = await reqHttp('/.well-known/assetlinks.json');
    expect(assetLinks.status).toBe(200);
    expect(assetLinks.text).toContain('AA:BB:CC:DD:EE:FF');
  });

  it('Category A2: Enforces authentication/bearer token on /metrics and /api/metrics', async () => {
    for (const metricsPath of ['/metrics', '/api/metrics']) {
      const unauth = await reqHttp(metricsPath);
      expect(unauth.status).toBe(401);

      const nonAdminUser = await reqHttp(metricsPath, {
        headers: { Authorization: `Bearer ${aliceToken}` },
      });
      expect(nonAdminUser.status).toBe(403);

      const authorized = await reqHttp(metricsPath, {
        headers: { Authorization: `Bearer ${METRICS_TOKEN}` },
      });
      expect(authorized.status).toBe(200);
    }
  });

  // =========================================================================
  // Category B: Authentication, Session Security, Legacy PINs & IP Lockouts
  // =========================================================================
  it('Category B1: Rejects unauthenticated biometric PIN reset & admin DID-cycling brute force', async () => {
    const resetRes = await reqHttp('/api/auth/pin/reset-biometric', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '@alice_zt_cert', newPin: '999999' }),
    });
    expect(resetRes.status).toBe(401);

    const badLogin = await reqHttp('/api/user/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '@alice_zt_cert', securityPin: '999999' }),
    });
    expect(badLogin.status).toBe(401);

    // Dual IP + DID lockout on AdminSecurityEngine across rotating DIDs
    const engine = new AdminSecurityEngine(crypto.randomBytes(32).toString('hex'), {
      maxFailedAttempts: 5,
      lockoutDurationSeconds: 900,
      isProduction: true,
    });
    for (let i = 0; i < 5; i++) {
      const res = engine.createAdminSession({
        did: `did:sovra:rotating_attacker_${i}`,
        role: 'ADMIN',
        adminKey: 'wrong-key-' + i,
        ipAddress: '203.0.113.55',
      });
      expect(res.ok).toBe(false);
    }
    const sixthSameIpNewDid = engine.createAdminSession({
      did: 'did:sovra:completely_fresh_did_6',
      role: 'ADMIN',
      adminKey: 'wrong-key-6',
      ipAddress: '203.0.113.55',
    });
    expect(sixthSameIpNewDid.ok).toBe(false);
    if (!sixthSameIpNewDid.ok) {
      expect(sixthSameIpNewDid.error.toLowerCase()).toContain('locked');
    }
  });

  it('Category B2: Disables legacy fixed-salt SHA-256 PIN hashes in production/strict mode', () => {
    const legacyPin = '246810';
    const legacyHash = crypto.createHash('sha256').update('sovra_salt_pin_' + legacyPin).digest('hex');

    const prevNodeEnv = process.env.NODE_ENV;
    const prevStrict = process.env.SOVRA_STRICT_AUTH;
    const prevUpgrade = process.env.SOVRA_ALLOW_LEGACY_PIN_UPGRADE;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.SOVRA_ALLOW_LEGACY_PIN_UPGRADE;
      expect(sovraDb.verifySecurityPin(legacyPin, legacyHash)).toBe(false);

      process.env.NODE_ENV = 'development';
      process.env.SOVRA_STRICT_AUTH = 'true';
      expect(sovraDb.verifySecurityPin(legacyPin, legacyHash)).toBe(false);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevStrict === undefined) delete process.env.SOVRA_STRICT_AUTH;
      else process.env.SOVRA_STRICT_AUTH = prevStrict;
      if (prevUpgrade === undefined) delete process.env.SOVRA_ALLOW_LEGACY_PIN_UPGRADE;
      else process.env.SOVRA_ALLOW_LEGACY_PIN_UPGRADE = prevUpgrade;
    }
  });

  // =========================================================================
  // Category C & D: Mini-DApp XSS/Drain, Auth & BOLA Matrix across All Endpoints
  // =========================================================================
  it('Category C1: Blocks unauth DApp publish, victim launch BOLA, negative wallet:pay, and unsafe script execution', async () => {
    const unauthPub = await reqHttp('/api/dapps/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'UnauthDApp',
        authorDid: aliceDid,
        bundleCid: 'bafyunauth123',
        entryHtml: '<html><body><script>window.__xss=1</script></body></html>',
      }),
    });
    expect(unauthPub.status).toBe(401);

    const alicePub = await reqHttp('/api/dapps/publish', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        name: 'AliceXssProbe',
        authorDid: aliceDid,
        creatorDid: aliceDid,
        bundleCid: 'bafyxssprobe1234',
        permissions: ['wallet:pay'],
        entryHtml: '<html><body><script>window.__xss=1</script><p>Safe</p></body></html>',
      }),
    });
    expect([200, 201]).toContain(alicePub.status);
    const dappId = alicePub.json?.dapp?.id || alicePub.json?.id;
    expect(dappId).toBeTruthy();

    const bundleRes = await reqHttp(`/api/dapps/${dappId}/bundle`);
    expect(bundleRes.status).toBe(200);
    const csp = bundleRes.headers.get('content-security-policy') || '';
    expect(csp).toContain('sandbox allow-scripts');
    expect(csp).not.toContain('allow-same-origin');
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(bundleRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(bundleRes.headers.get('referrer-policy')).toBe('no-referrer');

    const bobVictimLaunch = await reqHttp('/api/dapps/launch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bobToken}`,
      },
      body: JSON.stringify({ dappId, userDid: aliceDid }),
    });
    expect(bobVictimLaunch.status).toBe(403);

    const aliceLaunch = await reqHttp('/api/dapps/launch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ dappId, userDid: aliceDid }),
    });
    expect(aliceLaunch.status).toBe(200);
    const launchToken = aliceLaunch.json?.launchToken;
    expect(launchToken).toBeTruthy();

    const negPay = await reqHttp('/api/dapps/rpc', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        launchToken,
        method: 'wallet:pay',
        params: { amount: -500, recipientDid: bobDid },
      }),
    });
    expect([400, 403]).toContain(negPay.status);
  });

  it('Category D1: Enforces mandatory auth (401) & ownership (403) across Wallet, Trading, Quadratic, Spaces, Chat, Live, Wellbeing, Communities, Calls, Addressbook', async () => {
    const unauthPosts: Array<[string, any]> = [
      ['/api/trading/fiat/deposit', { did: aliceDid, currency: 'USD', amount: 500 }],
      ['/api/wallet/claim-seeder-yield', {}],
      ['/api/studio/quadratic/create', { creatorDid: aliceDid, title: 'T', goalAmountSov: 100 }],
      ['/api/spaces/create', { hostDid: aliceDid, title: 'S' }],
      ['/api/chat/channel/create', { creatorDid: aliceDid, name: 'C' }],
      ['/api/live/stream/whip', { hostDid: aliceDid, sdp: 'v=0' }],
      ['/api/wellbeing/limits', { did: aliceDid, dailyLimitMinutes: 60 }],
      ['/api/communities/create', { creatorDid: aliceDid, name: 'Comm' }],
      ['/api/calls/log', { callerDid: aliceDid, calleeDid: bobDid }],
      ['/api/addressbook', { ownerDid: aliceDid, contactDid: bobDid, alias: 'Bob' }],
      ['/api/reels/tip', { fromDid: aliceDid, recipientDid: bobDid, amountSov: 10, reelId: 'r1' }],
    ];

    for (const [ep, payload] of unauthPosts) {
      const r = await reqHttp(ep, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sovra-did': aliceDid,
          'X-Sovra-Benchmark': 'true',
        },
        body: JSON.stringify(payload),
      });
      expect(r.status, `Expected 401 for unauthenticated POST ${ep}, got ${r.status}`).toBe(401);
    }

    const unauthGets = [
      `/api/wallet/offline/vouchers?did=${encodeURIComponent(aliceDid)}`,
      `/api/trading/wallet?did=${encodeURIComponent(aliceDid)}`,
      `/api/wellbeing/limits?did=${encodeURIComponent(aliceDid)}`,
      `/api/calls/history?did=${encodeURIComponent(aliceDid)}`,
      `/api/addressbook?did=${encodeURIComponent(aliceDid)}`,
    ];
    for (const ep of unauthGets) {
      const r = await reqHttp(ep, { headers: { 'x-sovra-did': 'did:sovra:admin' } });
      expect(r.status, `Expected 401 for unauthenticated GET ${ep}, got ${r.status}`).toBe(401);
    }

    // Production sandbox fiat deposit blocked even when authenticated
    const prodFiatDeposit = await reqHttp('/api/trading/fiat/deposit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ did: aliceDid, currency: 'USD', amount: 100 }),
    });
    expect(prodFiatDeposit.status).toBe(403);

    // Cross-actor BOLA: Bob using Bob's valid session cannot impersonate Alice
    const bolaPosts: Array<[string, any]> = [
      ['/api/spaces/create', { hostDid: aliceDid, title: 'BobImpersonatesAlice' }],
      ['/api/chat/channel/create', { creatorDid: aliceDid, name: 'BobChannel' }],
      ['/api/communities/create', { creatorDid: aliceDid, name: 'BobComm' }],
      ['/api/addressbook', { ownerDid: aliceDid, contactDid: bobDid, alias: 'Victim' }],
    ];
    for (const [ep, payload] of bolaPosts) {
      const r = await reqHttp(ep, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify(payload),
      });
      expect(r.status, `Expected 403 BOLA rejection for ${ep}, got ${r.status}`).toBe(403);
    }
  });

  // =========================================================================
  // Category E, F & G: Traversal, Stream Tickets, Push SSRF, Explorer Sig, Financial Atomicity, XSS & Infra Guards
  // =========================================================================
  it('Category E1: Blocks HLS path traversal and rejects hardcoded VIP pass access ticket', async () => {
    const trav1 = await reqHttp('/api/feed/video/any/hls/..%2f..%2fvapid-keys.json');
    expect([400, 403, 404]).toContain(trav1.status);
    expect(trav1.text).not.toContain('privateKey');

    const trav2 = await reqHttp('/api/feed/video/any/hls/../../sovra-social.sqlite');
    expect([400, 403, 404]).toContain(trav2.status);
    expect(trav2.text.startsWith('SQLite format')).toBe(false);

    // Legacy hardcoded master ticket must NEVER verify
    const legacyTicketRes = verifySignedStreamTicket('sov_vip_pass_master_access_ticket', 'vip_exclusive_stream');
    expect(legacyTicketRes.valid).toBe(false);

    // Authentic HMAC ticket verifies cleanly for its bound mediaId and fails for another
    const signedTicket = createSignedStreamTicket('media_test_1', aliceDid, 60);
    expect(verifySignedStreamTicket(signedTicket, 'media_test_1').valid).toBe(true);
    expect(verifySignedStreamTicket(signedTicket, 'media_other_2').valid).toBe(false);
  });

  it('Category F1: Enforces auth + SSRF blocking on Push and Ed25519 signature check on offline Explorer broadcast', async () => {
    const unauthPush = await reqHttp('/api/push/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ did: aliceDid, endpoint: 'https://push.example/sub' }),
    });
    expect(unauthPush.status).toBe(401);

    const ssrfHttpPush = await reqHttp('/api/push/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        deviceDid: aliceDid,
        deviceId: 'dev_ssrf_http',
        pushToken: 'http://169.254.169.254/latest/meta-data/iam/security-credentials/',
      }),
    });
    expect(ssrfHttpPush.status).toBe(403);
    expect(String(ssrfHttpPush.json?.error || '')).toMatch(/https/i);

    const ssrfHttpsPrivatePush = await reqHttp('/api/push/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        deviceDid: aliceDid,
        deviceId: 'dev_ssrf_https_meta',
        pushToken: 'https://169.254.169.254/latest/meta-data/iam/security-credentials/',
      }),
    });
    expect(ssrfHttpsPrivatePush.status).toBe(403);
    expect(String(ssrfHttpsPrivatePush.json?.error || '')).toMatch(/blocked|private|loopback|metadata|unsafe/i);

    const forgedTx = await reqHttp('/api/blockchain/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        Sender: aliceDid,
        Recipient: bobDid,
        Amount: '100',
        Nonce: 1,
        Fee: '1',
        PubKeyHex: '11'.repeat(32),
        SignatureHex: '22'.repeat(64),
      }),
    });
    expect([400, 401, 403]).toContain(forgedTx.status);
    expect(forgedTx.json?.ok).toBe(false);
  });

  it('Category G1: Enforces atomic SQLite rollback in createBridgeTransfer, zero starter balance in services/api, DOM XSS helpers, TLS guards, and P2P EventValidationPipeline', async () => {
    // 1. Bridge transfer must fail closed & roll back on error / missing user / negative amount
    expect(() =>
      sovraDb.createBridgeTransfer({
        senderAddress: 'did:sovra:does_not_exist_999',
        targetChain: 'ethereum',
        targetAddress: '0x1111111111111111111111111111111111111111',
        amount: '10',
        sourceAsset: 'SOV',
        destinationAsset: 'wSOV',
      }),
    ).toThrow();

    expect(() =>
      sovraDb.createBridgeTransfer({
        senderAddress: 'did:sovra:test',
        targetChain: 'ethereum',
        targetAddress: '0x1',
        amount: '-5',
        sourceAsset: 'SOV',
        destinationAsset: 'wSOV',
      }),
    ).toThrow();

    // 2. services/api WalletController requires auth (401) and initializes new accounts with 0 balance
    const wc = new WalletController();
    const unauthReq = new http.IncomingMessage(null as any);
    unauthReq.url = '/api/wallet/balance';
    unauthReq.headers = {};
    const unauthRes = new http.ServerResponse(unauthReq);
    let unauthStatus = 0;
    unauthRes.writeHead = (s: number) => {
      unauthStatus = s;
      return unauthRes;
    };
    unauthRes.end = () => unauthRes;
    wc.handleGetBalance(unauthReq, unauthRes);
    expect(unauthStatus).toBe(401);

    const wcReq = new http.IncomingMessage(null as any);
    wcReq.url = '/api/wallet/balance';
    wcReq.headers = {};
    (wcReq as any).principal = { did: 'did:sovra:fresh_zero_bal_check' };
    const wcRes = new http.ServerResponse(wcReq);
    let wcStatus = 0;
    let wcBody = '';
    wcRes.writeHead = (s: number) => {
      wcStatus = s;
      return wcRes;
    };
    wcRes.end = (c?: any) => {
      if (c) wcBody += String(c);
      return wcRes;
    };
    await wc.handleGetBalance(wcReq, wcRes);
    expect(wcStatus).toBe(200);
    expect(JSON.parse(wcBody).balance).toBe(0);

    // 3. Rendered client scripts include DOM XSS escaping & safe URL sanitization helpers
    const clientHtml = renderClientScripts({
      binding: { did: 'did:sovra:host', network: 'mainnet' },
      masterKey: { did: 'did:sovra:host', publicKeyHex: '00'.repeat(32) },
      hostUser: { did: 'did:sovra:host', handle: '@host', displayName: 'Host' },
      hostSessionToken: 'must_not_leak_in_host_session',
      livePosts: [],
      reelsStore: [],
      creatorProfiles: {},
      bitchatPeersStore: [],
      reelCommentsStore: [],
      longFormVideosCatalog: [],
      youtubeCommentsStore: {},
    });
    expect(clientHtml).toContain('function escapeHtmlClient');
    expect(clientHtml).toContain('function safeMediaUrlClient');
    expect(clientHtml).not.toContain('must_not_leak_in_host_session');

    // 4. SharedSecurityStore fails closed on plaintext non-loopback Redis URL in production
    const prevNodeEnv = process.env.NODE_ENV;
    const prevRedis = process.env.REDIS_URL;
    try {
      process.env.NODE_ENV = 'production';
      expect(
        () => new SharedSecurityStore({ redisUrl: 'redis://prod-redis.internal:6379' }),
      ).toThrow(/TLS/i);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevRedis === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = prevRedis;
    }

    // 5. Env validator warns on missing METRICS_BEARER_TOKEN / APPLE_TEAM_ID in prod
    const prevMetrics = process.env.METRICS_BEARER_TOKEN;
    const prevTeam = process.env.SOVRA_APPLE_TEAM_ID;
    const prevAdmin = process.env.ADMIN_SECRET_KEY;
    const prevThrottle = process.env.SOVRA_THROTTLE_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      process.env.ADMIN_SECRET_KEY = ADMIN_SECRET;
      process.env.SOVRA_THROTTLE_SECRET = THROTTLE_SECRET;
      delete process.env.METRICS_BEARER_TOKEN;
      delete process.env.SOVRA_METRICS_TOKEN;
      delete process.env.SOVRA_APPLE_TEAM_ID;
      const envCheck = validateEnvironment();
      expect(envCheck.warnings.some((w) => w.includes('METRICS_BEARER_TOKEN'))).toBe(true);
      expect(envCheck.warnings.some((w) => w.includes('SOVRA_APPLE_TEAM_ID'))).toBe(true);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevMetrics === undefined) delete process.env.METRICS_BEARER_TOKEN;
      else process.env.METRICS_BEARER_TOKEN = prevMetrics;
      if (prevTeam === undefined) delete process.env.SOVRA_APPLE_TEAM_ID;
      else process.env.SOVRA_APPLE_TEAM_ID = prevTeam;
      if (prevAdmin === undefined) delete process.env.ADMIN_SECRET_KEY;
      else process.env.ADMIN_SECRET_KEY = prevAdmin;
      if (prevThrottle === undefined) delete process.env.SOVRA_THROTTLE_SECRET;
      else process.env.SOVRA_THROTTLE_SECRET = prevThrottle;
    }

    // 6. Protocol 11-stage EventValidationPipeline rejects unsigned/forged event payloads
    const pipeline = new EventValidationPipeline();
    const invalidEventRes = await pipeline.validate({
      id: 'forged_evt_1',
      type: 'post.create',
      authorDid: aliceDid,
      signature: '00'.repeat(64),
    });
    expect(invalidEventRes.isValid).toBe(false);
  });
});
