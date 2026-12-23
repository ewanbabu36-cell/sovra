import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sovraDb } from '../../scripts/database-engine.ts';
import { SqliteSocialDatabaseEngine } from '../../scripts/database-sqlite.ts';
import { AdminSecurityEngine } from '../../packages/identity/dist/index.js';
import { renderAdminLoginHtml, renderAdminHtml } from '../../scripts/admin-console.ts';
import { renderExplorerHtml } from '../../scripts/blockchain-explorer.ts';
import { handleAuthRoutes } from '../../scripts/routes/auth.routes.ts';
import { handleTradingRoutes } from '../../scripts/routes/trading.routes.ts';
import { handleWellbeingRoutes } from '../../scripts/routes/wellbeing.routes.ts';
import { handleStudioTranscoderRoutes } from '../../scripts/routes/studio.routes.ts';
import { handleEnterpriseProtocolRoutes } from '../../scripts/routes/enterprise-protocol.routes.ts';
import { handleAdminConsoleRoutes, createCheckAdminRbac } from '../../scripts/routes/admin-console.routes.ts';
import { handleAdminFeatureRoute } from '../../scripts/routes/admin_features.routes.ts';
import { handleChatRoutes } from '../../scripts/routes/chat.routes.ts';
import { handleOperatorRoutes } from '../../scripts/routes/operator.routes.ts';
import { handleJuryModerationRoutes } from '../../scripts/routes/jury-moderation.routes.ts';
import { handleReferralRoutes } from '../../scripts/routes/referral.routes.ts';
import { handleSpacesRoutes } from '../../scripts/routes/spaces.routes.ts';
import { handlePushRoutes } from '../../scripts/routes/push.routes.ts';
import { handleVideoRoutes } from '../../scripts/routes/video.routes.ts';
import { handleWalletRoutes } from '../../scripts/routes/wallet.routes.ts';
import { generateTurnCredentials } from '../../scripts/webrtc-config.ts';
import { BlindPushRelayServer } from '../../packages/messaging/dist/index.js';
import { dispatchApiRequest } from '../../services/api/src/routes/index.ts';
import { authController } from '../../services/api/src/controllers/auth.controller.ts';
import { signMetaTransaction } from '../../packages/crypto/dist/index.js';
import {
  resolveCorsOrigin,
  handleSecureOptionsPreflight,
  sendSecureJson,
} from '../../scripts/routes/route-security.ts';

function makeMockHttp(
  method: string,
  reqUrl: string,
  bodyObj?: any,
  headers: Record<string, string> = {},
  remoteAddress = '127.0.0.1',
) {
  const req = new EventEmitter() as any;
  req.method = method;
  req.url = reqUrl;
  req.headers = { ...headers };
  req.socket = { remoteAddress, encrypted: false };
  req.destroy = () => {};

  const bodyStr = bodyObj !== undefined ? JSON.stringify(bodyObj) : '';
  const resState = {
    statusCode: 200,
    headers: {} as Record<string, any>,
    body: '',
  };

  const res = new EventEmitter() as any;
  res.writeHead = (code: number, hdrs?: Record<string, any>) => {
    resState.statusCode = code;
    if (hdrs) {
      for (const [k, v] of Object.entries(hdrs)) {
        resState.headers[k.toLowerCase()] = v;
      }
    }
  };
  res.setHeader = (k: string, v: any) => {
    resState.headers[k.toLowerCase()] = v;
  };
  res.write = (chunk: any) => {
    resState.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    return true;
  };
  res.end = (chunk?: any) => {
    if (chunk !== undefined) {
      resState.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    }
    res.writableEnded = true;
    res.emit('finish');
  };

  process.nextTick(() => {
    if (bodyStr) {
      req.emit('data', Buffer.from(bodyStr));
    }
    req.emit('end');
  });

  const readBoundedBody = async () => ({ body: bodyStr, ok: true });

  return { req, res, resState, readBoundedBody, url: new URL(reqUrl, 'http://localhost:3001') };
}

function unauthorizedEnforceAuth(_req: any, res: any) {
  res.writeHead(401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
  return null;
}

describe('Comprehensive Security Hardening Suite', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    delete process.env.SOVRA_STRICT_AUTH;
    delete process.env.SOVRA_ALLOWED_ORIGINS;
    delete process.env.ADMIN_SECRET_KEY;
  });

  afterEach(() => {
    for (const k of ['NODE_ENV', 'SOVRA_STRICT_AUTH', 'SOVRA_ALLOWED_ORIGINS', 'ADMIN_SECRET_KEY']) {
      if (origEnv[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = origEnv[k];
      }
    }
  });

  it('uses CSPRNG salted scrypt for Security PINs and auto-upgrades legacy SHA-256 hashes on login', () => {
    const h1 = sovraDb.hashSecurityPin('492817');
    const h2 = sovraDb.hashSecurityPin('492817');
    expect(h1.startsWith('$scrypt$')).toBe(true);
    expect(h2.startsWith('$scrypt$')).toBe(true);
    expect(h1).not.toBe(h2);
    expect(sovraDb.verifySecurityPin('492817', h1)).toBe(true);
    expect(sovraDb.verifySecurityPin('000000', h1)).toBe(false);

    const legacyPin = '731946';
    const legacyHash = crypto.createHash('sha256').update('sovra_salt_pin_' + legacyPin).digest('hex');
    expect(sovraDb.verifySecurityPin(legacyPin, legacyHash)).toBe(true);

    const handle = '@scrypt_upgrade_' + Date.now();
    const reg = sovraDb.registerUser({
      handle,
      displayName: 'Scrypt Upgrade Peer',
      deviceType: 'Desktop',
      securityPin: '111222',
    });
    expect(reg.ok).toBe(true);
    const user = sovraDb.findUserByHandle(handle)!;
    user.securityPinHash = legacyHash;

    const loginRes = sovraDb.loginUser(handle, 'Workstation', '127.0.0.1', 'vitest', { pin: legacyPin });
    expect(loginRes.ok).toBe(true);
    expect(user.securityPinHash!.startsWith('$scrypt$')).toBe(true);
    expect(sovraDb.verifySecurityPin(legacyPin, user.securityPinHash!)).toBe(true);
  });

  it('rejects bypassPin=true in POST /api/user/login with HTTP 400', async () => {
    const mock = makeMockHttp('POST', '/api/user/login', {
      identifier: '@anyuser',
      bypassPin: true,
    });
    const handled = await handleAuthRoutes({
      req: mock.req,
      res: mock.res,
      url: mock.url,
      clientIp: '127.0.0.1',
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
      readBoundedBody: mock.readBoundedBody,
    });
    expect(handled).toBe(true);
    expect(mock.resState.statusCode).toBe(400);
    expect(JSON.parse(mock.resState.body).error).toContain('PIN bypass is prohibited');
  });

  it('hides Admin Dev Key and Auto-Fill button in /admin login UI in production and when ADMIN_SECRET_KEY is configured', () => {
    process.env.NODE_ENV = 'production';
    const prodHtml = renderAdminLoginHtml();
    expect(prodHtml).not.toContain('sovra-test-admin-secret-key-32-chars-ok!');
    expect(prodHtml).not.toContain('Auto-Fill');
    expect(prodHtml).not.toContain('Dev Key:');

    process.env.NODE_ENV = 'test';
    process.env.ADMIN_SECRET_KEY = 'custom-prod-secret-minimum-32-chars-xyz';
    const configuredHtml = renderAdminLoginHtml();
    expect(configuredHtml).not.toContain('sovra-test-admin-secret-key-32-chars-ok!');
    expect(configuredHtml).not.toContain('Auto-Fill');
  });

  it('escapes SSR admin HTML payloads and blocks synthetic 500 user balance fallback', () => {
    const xssPayload = '<img src=x onerror="alert(1)">';
    const html = renderAdminHtml({
      peerId: '12D3KooWTest',
      did: 'did:sovra:admin',
      devicePublicKeyHex: 'ab'.repeat(32),
      tcpPort: 4001,
      uptimeSeconds: 10,
      totalBlocks: 1,
      pinnedCount: 0,
      postsCount: 0,
      connectedPeers: [],
      vouchers: [],
      registeredUsers: [
        {
          did: 'did:sovra:attacker',
          handle: '@evil' + xssPayload,
          displayName: 'Bob' + xssPayload,
          deviceType: 'Desktop',
          createdAt: Date.now(),
        },
      ],
      auditLogs: [
        {
          id: 'log_1',
          type: 'USER_EVENT',
          actorDid: 'did:sovra:attacker',
          actorHandle: '@evil',
          details: xssPayload,
          timestamp: Date.now(),
        },
      ],
      channels: [
        {
          id: 'ch_1',
          handle: '@ch',
          name: 'Chan' + xssPayload,
          category: 'tech',
          count: 1,
          ownerDid: 'did:sovra:attacker',
        },
      ],
      pages: [],
    });

    expect(html).not.toContain('<img src=x onerror="alert(1)">');
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(html).not.toContain('>500.00 SOV<');
  });

  it('sets Secure cookie attribute on /api/admin/login in production and removes 5s unauthenticated switch bypass', async () => {
    process.env.NODE_ENV = 'production';
    const adminSecret = crypto.randomBytes(32).toString('hex');
    process.env.ADMIN_SECRET_KEY = adminSecret;

    const realAdminEngine = new AdminSecurityEngine(adminSecret);
    const checkAdminRbac = createCheckAdminRbac(realAdminEngine as any);

    const loginMock = makeMockHttp('POST', '/api/admin/login', { adminKey: adminSecret, role: 'SUPER_ADMIN' });
    await handleAdminConsoleRoutes({
      adminSecurity: realAdminEngine,
      req: loginMock.req,
      res: loginMock.res,
      url: loginMock.url,
      startTime: Date.now(),
      STORAGE_DIR: os.tmpdir(),
      getDirectorySize: () => 0,
      readBoundedBody: loginMock.readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
      getRealSystemTelemetry: () => ({}),
      node: {} as any,
      storageDaemon: {} as any,
      tcpPort: 4001,
      HTTP_PORT: 3001,
      HTTPS_PORT: 3443,
      injectCspNonce: (h) => h,
      checkAdminRbac,
    });
    expect(loginMock.resState.statusCode).toBe(200);
    const setCookies: string[] = loginMock.resState.headers['set-cookie'] || [];
    expect(setCookies.length).toBeGreaterThan(0);
    for (const c of setCookies) {
      expect(c).toContain('SameSite=Strict');
      expect(c).toContain('Secure');
      if (c.startsWith('sovra_csrf=')) {
        // Double-submit CSRF cookie must be readable by JS (non-HttpOnly) and 256-bit hex
        expect(c).not.toContain('HttpOnly');
        expect(c.split(';')[0]!.split('=')[1]).toMatch(/^[0-9a-f]{64}$/);
      } else {
        expect(c).toContain('HttpOnly');
      }
    }

    const unauthSwitches = makeMockHttp('GET', '/api/admin/nuclear/switches');
    await handleAdminConsoleRoutes({
      adminSecurity: realAdminEngine,
      req: unauthSwitches.req,
      res: unauthSwitches.res,
      url: unauthSwitches.url,
      startTime: Date.now(),
      STORAGE_DIR: os.tmpdir(),
      getDirectorySize: () => 0,
      readBoundedBody: unauthSwitches.readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
      getRealSystemTelemetry: () => ({}),
      node: {} as any,
      storageDaemon: {} as any,
      tcpPort: 4001,
      HTTP_PORT: 3001,
      HTTPS_PORT: 3443,
      injectCspNonce: (h) => h,
      checkAdminRbac,
    });
    expect(unauthSwitches.resState.statusCode).toBe(401);
  });

  it('requires admin RBAC on POST /api/admin/trading/circuit-breaker', async () => {
    const unauth = makeMockHttp('POST', '/api/admin/trading/circuit-breaker', { halt: true });
    await handleTradingRoutes({
      req: unauth.req,
      res: unauth.res,
      url: unauth.url,
      readBoundedBody: unauth.readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
      checkAdminRbac: () => ({ authorized: false, statusCode: 401, error: 'Unauthorized' }),
    });
    expect(unauth.resState.statusCode).toBe(401);

    const reg = sovraDb.registerUser({
      handle: '@normal_trader_' + Date.now(),
      displayName: 'Normal Trader',
      deviceType: 'Desktop',
    });
    const nonAdmin = makeMockHttp('POST', '/api/admin/trading/circuit-breaker', { halt: true });
    await handleTradingRoutes({
      req: nonAdmin.req,
      res: nonAdmin.res,
      url: nonAdmin.url,
      readBoundedBody: nonAdmin.readBoundedBody,
      resolvePrincipal: () => ({ did: reg.user!.did, handle: reg.user!.handle } as any),
      enforceAuth: () => ({ did: reg.user!.did, handle: reg.user!.handle } as any),
    });
    expect(nonAdmin.resState.statusCode).toBe(403);
  });

  it('enforces strict CORS allowlist and rejects untrusted origins without wildcard fallback', () => {
    process.env.NODE_ENV = 'production';
    process.env.SOVRA_ALLOWED_ORIGINS = 'https://app.sovra.network';

    expect(resolveCorsOrigin('https://app.sovra.network')).toBe('https://app.sovra.network');
    expect(resolveCorsOrigin('https://evil.com')).toBeNull();
    expect(resolveCorsOrigin('https://app.sovra.network.evil.com')).toBeNull();
    expect(resolveCorsOrigin('null')).toBeNull();

    const evilMock = makeMockHttp('OPTIONS', '/api/agents/discover', undefined, { origin: 'https://evil.com' });
    handleSecureOptionsPreflight(evilMock.req, evilMock.res);
    expect(evilMock.resState.statusCode).toBe(403);
    expect(evilMock.resState.headers['access-control-allow-origin']).toBeUndefined();

    const okMock = makeMockHttp('GET', '/api/agents/discover', undefined, { origin: 'https://app.sovra.network' });
    sendSecureJson(okMock.res, 200, { ok: true }, okMock.req);
    expect(okMock.resState.headers['access-control-allow-origin']).toBe('https://app.sovra.network');
    expect(okMock.resState.headers['access-control-allow-credentials']).toBe('true');

    const sameOrigin = makeMockHttp('GET', '/api/agents/discover');
    sendSecureJson(sameOrigin.res, 200, { ok: true }, sameOrigin.req);
    expect(sameOrigin.resState.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('enforces strict auth and IDOR protection in production across wellbeing, studio, and enterprise routes', async () => {
    process.env.NODE_ENV = 'production';

    const wb = makeMockHttp('POST', '/api/wellbeing/limits', { userDid: 'did:sovra:victim', dailyAppLimitMinutes: 999 });
    await handleWellbeingRoutes({
      req: wb.req,
      res: wb.res,
      url: wb.url,
      readBoundedBody: wb.readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
    });
    expect(wb.resState.statusCode).toBe(401);

    const studioSpoof = makeMockHttp('POST', '/api/studio/tiers/create', {
      creatorDid: 'did:sovra:victim',
      tokenAddress: 'sovra1wasmabc',
      tiers: [{ name: 'Gold', minBalance: '100' }],
    }, { authorization: 'Bearer tok_attacker' });
    await handleStudioTranscoderRoutes({
      req: studioSpoof.req,
      res: studioSpoof.res,
      url: studioSpoof.url,
      readBoundedBody: studioSpoof.readBoundedBody,
      resolvePrincipal: () => ({ did: 'did:sovra:attacker', handle: '@attacker' } as any),
      enforceAuth: () => ({ did: 'did:sovra:attacker', handle: '@attacker' } as any),
    });
    expect(studioSpoof.resState.statusCode).toBe(403);

    const entHire = makeMockHttp('POST', '/api/ai/agents/hire', {
      agentId: 'agent_1',
      employerDid: 'did:sovra:victim',
      escrowBudgetSov: 10,
    });
    await handleEnterpriseProtocolRoutes(entHire.req, entHire.res, {
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
    });
    expect(entHire.resState.statusCode).toBe(401);
  });

  it('blocks SQLite VACUUM INTO path injection and confirms hardened static protections', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-sqlite-sec-'));
    try {
      const sqlite = new SqliteSocialDatabaseEngine(tmpDir);
      expect(() => sqlite.backup("bad'; DROP TABLE users; --")).toThrow(/SECURITY_VIOLATION/);
      expect(() => sqlite.createChronosSnapshot('did:sovra:admin', 'bad;drop')).not.toThrow();
      sqlite.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const explorerHtml = renderExplorerHtml();
    expect(explorerHtml).toContain('function escapeHtml(val)');
    expect(explorerHtml).toContain('escapeHtml(tokenInfo.name');

    const devServerSrc = fs.readFileSync(path.resolve('scripts/dev-server.ts'), 'utf8');
    expect(devServerSrc).toContain("process.env.NODE_ENV !== 'production'");
    expect(devServerSrc).toContain('Source maps disabled in production');
    expect(devServerSrc).toContain("url.pathname === '/api/admin/features/create'");
    expect(devServerSrc).toContain("createCheckAdminRbac(adminSecurity)(req)");

    const viewsSrc = fs.readFileSync(path.resolve('scripts/views/scripts.view.ts'), 'utf8');
    expect(viewsSrc).toContain('function safeMediaUrlClient(');

    const gatewaySrc = fs.readFileSync(path.resolve('services/api/src/server.ts'), 'utf8');
    expect(gatewaySrc).toContain("process.env.NODE_ENV !== 'production' ? { stack: err.stack }");

    expect(fs.existsSync(path.resolve('({p'))).toBe(false);
    expect(fs.existsSync(path.resolve('.env'))).toBe(false);
  });

  it('blocks guest token synthesis on chat attachments, forces SVG attachment disposition, and protects mailbox endpoints', async () => {
    const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-chat-att-'));
    try {
      const msgId = `msg_att_${Date.now()}`;
      const svgCid = `cid_svg_${Date.now()}`;
      const aliceDid = `did:sovra:chat_alice_${Date.now()}`;
      const bobDid = `did:sovra:chat_bob_${Date.now()}`;
      const eveDid = `did:sovra:chat_eve_${Date.now()}`;

      fs.writeFileSync(path.join(tmpStorage, `${svgCid}.svg`), '<svg onload="alert(1)"></svg>', 'utf8');
      const dbAny = sovraDb as any;
      dbAny.db.chatMessages = Array.isArray(dbAny.db.chatMessages) ? dbAny.db.chatMessages : [];
      dbAny.db.chatMessages.push({
        id: msgId,
        senderDid: aliceDid,
        recipientDid: bobDid,
        text: 'diagram',
        timestamp: Date.now(),
        attachment: { id: msgId, cid: svgCid, name: 'xss.svg', type: 'image/svg+xml' },
      });

      // 1. Forged stk_guest_ header must be rejected with 401
      const forgedGuestToken = ['stk', 'guest', 'forged12345678'].join('_');
      const guestReq = makeMockHttp('GET', `/api/chat/attachment/${svgCid}`, undefined, {
        'x-sovra-session-token': forgedGuestToken,
      });
      await handleChatRoutes({
        req: guestReq.req,
        res: guestReq.res,
        url: guestReq.url,
        ATTACHMENTS_DIR: tmpStorage,
        readBoundedBody: guestReq.readBoundedBody,
        resolvePrincipal: () => null,
        enforceAuth: unauthorizedEnforceAuth,
        broadcastChatEvent: () => {},
      });
      expect(guestReq.resState.statusCode).toBe(401);

      // 2. Authenticated non-participant Eve must get 403
      const eveReq = makeMockHttp('GET', `/api/chat/attachment/${svgCid}`, undefined, {
        authorization: 'Bearer eve_tok',
      });
      await handleChatRoutes({
        req: eveReq.req,
        res: eveReq.res,
        url: eveReq.url,
        ATTACHMENTS_DIR: tmpStorage,
        readBoundedBody: eveReq.readBoundedBody,
        resolvePrincipal: () => ({ did: eveDid, role: 'USER' } as any),
        enforceAuth: () => ({ did: eveDid, role: 'USER' } as any),
        broadcastChatEvent: () => {},
      });
      expect(eveReq.resState.statusCode).toBe(403);

      // 3. Participant Bob gets SVG as attachment (never inline XSS)
      const bobReq = makeMockHttp('GET', `/api/chat/attachment/${svgCid}`, undefined, {
        authorization: 'Bearer bob_tok',
      });
      const bobDone = new Promise<void>(r => bobReq.res.once('finish', r));
      await handleChatRoutes({
        req: bobReq.req,
        res: bobReq.res,
        url: bobReq.url,
        ATTACHMENTS_DIR: tmpStorage,
        readBoundedBody: bobReq.readBoundedBody,
        resolvePrincipal: () => ({ did: bobDid, role: 'USER' } as any),
        enforceAuth: () => ({ did: bobDid, role: 'USER' } as any),
        broadcastChatEvent: () => {},
      });
      await bobDone;
      expect(bobReq.resState.statusCode).toBe(200);
      expect(String(bobReq.resState.headers['content-disposition'] || '')).toMatch(/^attachment;/);
      expect(bobReq.resState.body).toContain('<svg');

      // 4. Mailbox pull/ack require auth + DID ownership
      const pullUnauth = makeMockHttp('GET', `/api/mailbox/pull?userDid=${aliceDid}`);
      await handleChatRoutes({
        req: pullUnauth.req,
        res: pullUnauth.res,
        url: pullUnauth.url,
        ATTACHMENTS_DIR: tmpStorage,
        readBoundedBody: pullUnauth.readBoundedBody,
        resolvePrincipal: () => null,
        enforceAuth: unauthorizedEnforceAuth,
        broadcastChatEvent: () => {},
      });
      expect(pullUnauth.resState.statusCode).toBe(401);

      const pullIdor = makeMockHttp('GET', `/api/mailbox/pull?userDid=${aliceDid}`);
      await handleChatRoutes({
        req: pullIdor.req,
        res: pullIdor.res,
        url: pullIdor.url,
        ATTACHMENTS_DIR: tmpStorage,
        readBoundedBody: pullIdor.readBoundedBody,
        resolvePrincipal: () => ({ did: eveDid, role: 'USER' } as any),
        enforceAuth: () => ({ did: eveDid, role: 'USER' } as any),
        broadcastChatEvent: () => {},
      });
      expect(pullIdor.resState.statusCode).toBe(403);

      const ackIdor = makeMockHttp('POST', '/api/mailbox/ack', { userDid: aliceDid, messageIds: ['m1'] });
      await handleChatRoutes({
        req: ackIdor.req,
        res: ackIdor.res,
        url: ackIdor.url,
        ATTACHMENTS_DIR: tmpStorage,
        readBoundedBody: ackIdor.readBoundedBody,
        resolvePrincipal: () => ({ did: eveDid, role: 'USER' } as any),
        enforceAuth: () => ({ did: eveDid, role: 'USER' } as any),
        broadcastChatEvent: () => {},
      });
      expect(ackIdor.resState.statusCode).toBe(403);
    } finally {
      fs.rmSync(tmpStorage, { recursive: true, force: true });
    }
  });

  it('enforces granular RBAC across /api/backup/*, /api/admin/metrics, merkle-root, and operator checkpoint', async () => {
    const adminSec = new AdminSecurityEngine('test-admin-secret-32-chars-minimum!!');
    const analystSess = adminSec.createAdminSession({
      did: 'did:sovra:sec_analyst',
      role: 'ANALYST',
      adminKey: 'test-admin-secret-32-chars-minimum!!',
    });
    const superSess = adminSec.createAdminSession({
      did: 'did:sov:admin_root',
      role: 'SUPER_ADMIN',
      adminKey: 'test-admin-secret-32-chars-minimum!!',
    });
    expect(analystSess.ok && superSess.ok).toBe(true);
    if (!analystSess.ok || !superSess.ok) return;

    const baseCtx = {
      adminSecurity: adminSec,
      startTime: Date.now(),
      STORAGE_DIR: './.sovra-storage-dev',
      getDirectorySize: () => 0,
      resolvePrincipal: () => null,
      enforceAuth: () => null,
      getRealSystemTelemetry: () => ({}),
      node: null,
      storageDaemon: null,
      tcpPort: 4001,
      HTTP_PORT: 3001,
      HTTPS_PORT: 3443,
      injectCspNonce: (h: string) => h,
      broadcastChatEvent: () => {},
      broadcastControlPlaneEvent: () => {},
      masterKey: { did: 'did:sov:admin_root' },
      binding: {},
      dynamicSocialStore: null,
    } as any;

    // 1. Unauthenticated /api/backup/status & /api/backup/create -> 401
    const unauthBackup = makeMockHttp('GET', '/api/backup/status');
    await handleAdminConsoleRoutes({ ...baseCtx, req: unauthBackup.req, res: unauthBackup.res, url: unauthBackup.url, readBoundedBody: unauthBackup.readBoundedBody });
    expect(unauthBackup.resState.statusCode).toBe(401);

    // 2. ANALYST can read /api/admin/metrics (200) but is denied /api/backup/create (403) and /api/admin/panopticon/sessions (403)
    const analystMetrics = makeMockHttp('GET', '/api/admin/metrics', undefined, { authorization: `Bearer ${analystSess.sessionToken}` });
    await handleAdminFeatureRoute({
      req: analystMetrics.req,
      res: analystMetrics.res,
      url: analystMetrics.url,
      readBoundedBody: analystMetrics.readBoundedBody,
      checkAdminRbac: createCheckAdminRbac(adminSec),
    });
    expect(analystMetrics.resState.statusCode).toBe(200);

    const analystBackupCreate = makeMockHttp('POST', '/api/backup/create', {}, { authorization: `Bearer ${analystSess.sessionToken}` });
    await handleAdminConsoleRoutes({ ...baseCtx, req: analystBackupCreate.req, res: analystBackupCreate.res, url: analystBackupCreate.url, readBoundedBody: analystBackupCreate.readBoundedBody });
    expect(analystBackupCreate.resState.statusCode).toBe(403);

    const analystPanopticon = makeMockHttp('GET', '/api/admin/panopticon/sessions', undefined, { authorization: `Bearer ${analystSess.sessionToken}` });
    await handleAdminConsoleRoutes({ ...baseCtx, req: analystPanopticon.req, res: analystPanopticon.res, url: analystPanopticon.url, readBoundedBody: analystPanopticon.readBoundedBody });
    expect(analystPanopticon.resState.statusCode).toBe(403);

    // 3. /api/admin/audit/merkle-root denies unauthenticated callers (401)
    const merkleUnauth = makeMockHttp('GET', '/api/admin/audit/merkle-root');
    await handleAdminFeatureRoute({
      req: merkleUnauth.req,
      res: merkleUnauth.res,
      url: merkleUnauth.url,
      readBoundedBody: merkleUnauth.readBoundedBody,
      checkAdminRbac: createCheckAdminRbac(adminSec),
    });
    expect(merkleUnauth.resState.statusCode).toBe(401);

    // 4. POST /api/operator/checkpoint fails closed in strict mode (401 / 403)
    process.env.SOVRA_STRICT_AUTH = 'true';
    const opUnauth = makeMockHttp('POST', '/api/operator/checkpoint', {});
    await handleOperatorRoutes({
      req: opUnauth.req,
      res: opUnauth.res,
      url: opUnauth.url,
      readBoundedBody: opUnauth.readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
      masterKey: { did: 'did:sov:node_op' },
      storageDaemon: null,
      node: null,
      socialGraph: null,
      localFeed: null,
      binding: {},
      startTime: Date.now(),
      tcpPort: 4001,
      HTTP_PORT: 3001,
    } as any);
    expect(opUnauth.resState.statusCode).toBe(401);

    const opUser = makeMockHttp('POST', '/api/operator/checkpoint', {}, { authorization: 'Bearer user_tok' });
    await handleOperatorRoutes({
      req: opUser.req,
      res: opUser.res,
      url: opUser.url,
      readBoundedBody: opUser.readBoundedBody,
      resolvePrincipal: () => ({ did: 'did:sovra:plain_user', role: 'USER' } as any),
      enforceAuth: () => ({ did: 'did:sovra:plain_user', role: 'USER' } as any),
      masterKey: { did: 'did:sov:node_op' },
      storageDaemon: null,
      node: null,
      socialGraph: null,
      localFeed: null,
      binding: {},
      startTime: Date.now(),
      tcpPort: 4001,
      HTTP_PORT: 3001,
    } as any);
    expect(opUser.resState.statusCode).toBe(403);
  });

  it('blocks unauthenticated & cross-actor access on jury resolve, referral claim, spaces, push SSRF, studio/video, bridge, meta-tx, and PIN change', async () => {
    // 1. /api/jury/resolve requires moderator/admin
    const juryUser = makeMockHttp('POST', '/api/jury/resolve', { caseId: 'case_nonexistent' });
    await handleJuryModerationRoutes({
      req: juryUser.req,
      res: juryUser.res,
      url: juryUser.url,
      readBoundedBody: juryUser.readBoundedBody,
      resolvePrincipal: () => ({ did: 'did:sovra:citizen', role: 'USER' } as any),
      enforceAuth: () => ({ did: 'did:sovra:citizen', role: 'USER' } as any),
    });
    expect(juryUser.resState.statusCode).toBe(403);

    // 2. /api/referral/claim requires auth and blocks cross-DID spoof
    const refUnauth = makeMockHttp('POST', '/api/referral/claim', { referralCode: 'ABCDEF', inviteeDid: 'did:sovra:victim' });
    await handleReferralRoutes({
      req: refUnauth.req,
      res: refUnauth.res,
      url: refUnauth.url,
      readBoundedBody: refUnauth.readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
    });
    expect(refUnauth.resState.statusCode).toBe(401);

    const refSpoof = makeMockHttp('POST', '/api/referral/claim', { referralCode: 'ABCDEF', inviteeDid: 'did:sovra:victim' }, { authorization: 'Bearer attacker' });
    await handleReferralRoutes({
      req: refSpoof.req,
      res: refSpoof.res,
      url: refSpoof.url,
      readBoundedBody: refSpoof.readBoundedBody,
      resolvePrincipal: () => ({ did: 'did:sovra:attacker', role: 'USER' } as any),
      enforceAuth: () => ({ did: 'did:sovra:attacker', role: 'USER' } as any),
    });
    expect(refSpoof.resState.statusCode).toBe(403);

    // 3. /api/spaces/end blocks non-host authenticated user with 403
    const spCreate = makeMockHttp('POST', '/api/spaces/create', { topic: 'Sec Stage' }, { authorization: 'Bearer host_tok' });
    await handleSpacesRoutes({
      req: spCreate.req,
      res: spCreate.res,
      url: spCreate.url,
      readBoundedBody: spCreate.readBoundedBody,
      resolvePrincipal: () => ({ did: 'did:sovra:host1', displayName: 'Host', role: 'USER' } as any),
    });
    expect(spCreate.resState.statusCode).toBe(200);
    const createdSpaceId = JSON.parse(spCreate.resState.body).space.spaceId;

    const spEndEvil = makeMockHttp('POST', '/api/spaces/end', { spaceId: createdSpaceId }, { authorization: 'Bearer evil_tok' });
    await handleSpacesRoutes({
      req: spEndEvil.req,
      res: spEndEvil.res,
      url: spEndEvil.url,
      readBoundedBody: spEndEvil.readBoundedBody,
      resolvePrincipal: () => ({ did: 'did:sovra:evil1', displayName: 'Evil', role: 'USER' } as any),
    });
    expect(spEndEvil.resState.statusCode).toBe(403);

    // 4. Push SSRF & strict push stream check
    const pushRelay = new BlindPushRelayServer();
    const ssrfPush = makeMockHttp('POST', '/api/push/register-native', {
      did: 'did:sovra:p1',
      endpointUrl: 'http://169.254.169.254/latest/meta-data/iam/security-credentials/',
      token: 'tok',
    });
    await handlePushRoutes({
      req: ssrfPush.req,
      res: ssrfPush.res,
      url: ssrfPush.url,
      blindPushRelay: pushRelay,
      readBoundedBody: ssrfPush.readBoundedBody,
    });
    expect(ssrfPush.resState.statusCode).toBe(400);

    // 5. Production mode: Lightning invoice hides preimage & verify-payment rejects unauth in prod, plus WebRTC throws on missing secret
    process.env.NODE_ENV = 'production';
    delete process.env.SOVRA_TURN_SECRET;
    delete process.env.WEBRTC_TURN_SECRET;
    expect(() => generateTurnCredentials('did:sovra:u1')).toThrow(/SOVRA_TURN_SECRET/);

    const lnUnauth = makeMockHttp('POST', '/api/bridge/lightning/generate-invoice', { amountSats: 1000, recipientDid: 'did:sovra:u1' });
    await handleEnterpriseProtocolRoutes(lnUnauth.req, lnUnauth.res, {
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
    });
    expect(lnUnauth.resState.statusCode).toBe(401);

    const lnAuth = makeMockHttp('POST', '/api/bridge/lightning/generate-invoice', { amountSats: 1000, recipientDid: 'did:sovra:u1' }, { authorization: 'Bearer ok' });
    await handleEnterpriseProtocolRoutes(lnAuth.req, lnAuth.res, {
      resolvePrincipal: () => ({ did: 'did:sovra:u1', role: 'USER' } as any),
      enforceAuth: () => ({ did: 'did:sovra:u1', role: 'USER' } as any),
    });
    expect(lnAuth.resState.statusCode).toBe(200);
    const lnJson = JSON.parse(lnAuth.resState.body);
    expect(lnJson.preimage).toBeUndefined();

    // 6. Studio & Video strict auth checks in production
    const bulkVid = makeMockHttp('POST', '/api/video/bulk-unpublish', { videoIds: ['v1'] });
    await handleStudioTranscoderRoutes({
      req: bulkVid.req,
      res: bulkVid.res,
      url: bulkVid.url,
      readBoundedBody: bulkVid.readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
    });
    expect(bulkVid.resState.statusCode).toBe(401);

    const pruneVid = makeMockHttp('POST', '/api/video/prune-cache', { maxBytes: 100 });
    await handleVideoRoutes({
      req: pruneVid.req,
      res: pruneVid.res,
      url: pruneVid.url,
      REELS_DIR: os.tmpdir(),
      storageDaemon: null,
      validateMediaMagicBytes: () => true,
      readBoundedBody: pruneVid.readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
    });
    expect(pruneVid.resState.statusCode).toBe(401);

    // 7. Meta-Tx forged pubKeyHex / unregistered sha256(from) rejected with 401
    const kp = crypto.generateKeyPairSync('ed25519');
    const privSeed = kp.privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32);
    const attackerPubHex = kp.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
    const forgedMeta = signMetaTransaction({
      from: 'did:sovra:unregistered_victim_123',
      to: 'did:sovra:attacker',
      action: 'TIP',
      amount: '5',
      nonce: 1,
      deadline: Math.floor(Date.now() / 1000) + 600,
    }, privSeed);
    const metaReq = makeMockHttp('POST', '/api/wallet/meta-tx', { ...forgedMeta, pubKeyHex: attackerPubHex });
    await handleWalletRoutes({
      req: metaReq.req,
      res: metaReq.res,
      url: metaReq.url,
      readBoundedBody: metaReq.readBoundedBody,
      resolvePrincipal: () => null,
      enforceAuth: unauthorizedEnforceAuth,
    });
    expect(metaReq.resState.statusCode).toBe(401);

    // 8. PIN wildcard equivalence removed ('1234' must NOT match '123456')
    const pinUserDid = `did:sovra:pin_user_${Date.now()}`;
    sovraDb.registerUser({
      did: pinUserDid,
      handle: `@pinuser_${Date.now()}`,
      displayName: 'Pin User',
      securityPin: '123456',
    });
    const badChange = sovraDb.updateSecurityPin(pinUserDid, '1234', '999999');
    expect(badChange.ok).toBe(false);
    const goodChange = sovraDb.updateSecurityPin(pinUserDid, '123456', '654321');
    expect(goodChange.ok).toBe(true);
  });

  it('enforces decoupled services/api chat BOLA, strict login failure, Android TLS, and validator mount fixes', async () => {
    process.env.NODE_ENV = 'production';
    // 1. Strict login failure when credentials are missing in production
    const badLogin = makeMockHttp('POST', '/api/auth/login', { handle: 'satoshi_sovereign' });
    await dispatchApiRequest(badLogin.req, badLogin.res, '/api/auth/login');
    expect(badLogin.resState.statusCode).toBe(401);

    // 2. Chat BOLA in services/api
    const regA = makeMockHttp('POST', '/api/auth/register', { handle: 'api_a', displayName: 'API A', pin: 'secret12' });
    await dispatchApiRequest(regA.req, regA.res, '/api/auth/register');
    const aTok = JSON.parse(regA.resState.body).token;

    const regB = makeMockHttp('POST', '/api/auth/register', { handle: 'api_b', displayName: 'API B', pin: 'secret12' });
    await dispatchApiRequest(regB.req, regB.res, '/api/auth/register');
    const bData = JSON.parse(regB.resState.body);

    const regEve = makeMockHttp('POST', '/api/auth/register', { handle: 'api_eve', displayName: 'API Eve', pin: 'secret12' });
    await dispatchApiRequest(regEve.req, regEve.res, '/api/auth/register');
    const eveTok = JSON.parse(regEve.resState.body).token;

    const sendAb = makeMockHttp('POST', '/api/chat/messages', { recipientDid: bData.user.did, content: 'Secret DM' }, { authorization: `Bearer ${aTok}` });
    await dispatchApiRequest(sendAb.req, sendAb.res, '/api/chat/messages');
    const msgObj = JSON.parse(sendAb.resState.body).message;

    const eveRead = makeMockHttp('GET', `/api/chat/messages/${msgObj.threadId}`, undefined, { authorization: `Bearer ${eveTok}` });
    await dispatchApiRequest(eveRead.req, eveRead.res, `/api/chat/messages/${msgObj.threadId}`);
    expect(eveRead.resState.statusCode).toBe(403);

    const eveMark = makeMockHttp('POST', `/api/chat/messages/${msgObj.id}/read`, undefined, { authorization: `Bearer ${eveTok}` });
    await dispatchApiRequest(eveMark.req, eveMark.res, `/api/chat/messages/${msgObj.id}/read`);
    expect(eveMark.resState.statusCode).toBe(403);

    // 3. Static Android/Docker hardening assertions
    const nsc = fs.readFileSync(path.resolve('apps/sovra-mobile/android/app/src/main/res/xml/network_security_config.xml'), 'utf8');
    expect(nsc).toContain('cleartextTrafficPermitted="false"');
    expect(nsc).not.toContain('src="user"');
    expect(fs.existsSync(path.resolve('apps/sovra-mobile/android/app/src/main/assets/bundle.js.map'))).toBe(false);
    const compose = fs.readFileSync(path.resolve('docker/docker-compose.decoupled.yml'), 'utf8');
    expect(compose).toContain('/var/lib/sovra');
    expect(compose).not.toContain('/root/.sovrad');
    expect(authController).toBeDefined();
  });
});
