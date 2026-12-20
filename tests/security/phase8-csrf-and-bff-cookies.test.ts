import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { Readable } from 'node:stream';
import { handleAuthRoutes } from '../../scripts/routes/auth.routes.ts';
import { handleAdminConsoleRoutes } from '../../scripts/routes/admin-console.routes.ts';
import { renderAdminHtml, renderAdminLoginHtml } from '../../scripts/admin-console.ts';
import { AdminSecurityEngine } from '../../packages/identity/dist/index.js';

function invokeMock(urlPath: string, method: string, body?: Record<string, any>, headers?: Record<string, string>) {
  const payload = body ? JSON.stringify(body) : '';
  const req = Readable.from(payload ? [Buffer.from(payload)] : []) as unknown as http.IncomingMessage;
  req.url = urlPath;
  req.method = method;
  req.headers = { host: '127.0.0.1:3000', 'content-type': 'application/json', ...headers };
  (req as any).socket = { remoteAddress: '127.0.0.1', encrypted: false };

  let statusCode = 200;
  const resHeaders: Record<string, any> = {};
  let resBody = '';
  const res = {
    writableEnded: false,
    setHeader(k: string, v: any) { resHeaders[k.toLowerCase()] = v; },
    getHeader(k: string) { return resHeaders[k.toLowerCase()]; },
    writeHead(code: number, h?: Record<string, any>) {
      statusCode = code;
      if (h) for (const [k, v] of Object.entries(h)) resHeaders[k.toLowerCase()] = v;
      return this;
    },
    end(chunk?: any) {
      if (chunk) resBody += String(chunk);
      this.writableEnded = true;
    },
  } as unknown as http.ServerResponse;

  return { req, res, url: new URL(urlPath, 'http://127.0.0.1:3000'), getStatus: () => statusCode, getHeaders: () => resHeaders, getBody: () => resBody };
}

describe('Phase 8 — CSRF cookie issuance, admin/identity BFF hardening & scrub hygiene', () => {
  it('issues readable sovra_csrf cookie alongside HttpOnly session cookies on register/login/logout', async () => {
    const uniqueHandle = `p8csrf_${Date.now()}`;
    const regMock = invokeMock('/api/user/register', 'POST', {
      handle: uniqueHandle,
      displayName: 'Phase 8 CSRF Probe',
      securityPin: '739152',
      acceptedTerms: true,
    });
    const handledReg = await handleAuthRoutes({
      req: regMock.req,
      res: regMock.res,
      url: regMock.url,
      clientIp: '127.0.0.1',
      resolvePrincipal: () => null,
      enforceAuth: () => null,
      readBoundedBody: async () => ({
        ok: true,
        body: JSON.stringify({ handle: uniqueHandle, displayName: 'Phase 8 CSRF Probe', securityPin: '739152', acceptedTerms: true }),
      }),
    });
    expect(handledReg).toBe(true);
    expect(regMock.getStatus()).toBe(200);
    const setCookies: string[] = regMock.getHeaders()['set-cookie'] || [];
    const sessCookie = setCookies.find((c) => c.startsWith('sovra_session='));
    const csrfCookie = setCookies.find((c) => c.startsWith('sovra_csrf='));
    expect(sessCookie).toContain('HttpOnly');
    expect(sessCookie).toContain('SameSite=Strict');
    expect(csrfCookie).toBeDefined();
    expect(csrfCookie).not.toContain('HttpOnly');
    expect(csrfCookie).toContain('SameSite=Strict');
    const csrfVal = csrfCookie!.split(';')[0]!.split('=')[1]!;
    expect(csrfVal).toMatch(/^[0-9a-f]{64}$/);

    // Verify logout clears sovra_csrf + session cookies
    const logoutMock = invokeMock('/api/user/logout', 'POST', {}, {});
    await handleAuthRoutes({
      req: logoutMock.req,
      res: logoutMock.res,
      url: logoutMock.url,
      clientIp: '127.0.0.1',
      resolvePrincipal: () => null,
      enforceAuth: () => null,
      readBoundedBody: async () => ({ ok: true, body: '{}' }),
    });
    const clearCookies: string[] = logoutMock.getHeaders()['set-cookie'] || [];
    expect(clearCookies.some((c) => c.startsWith('sovra_csrf=;') && c.includes('Max-Age=0'))).toBe(true);
    expect(clearCookies.some((c) => c.startsWith('sovra_session=;') && c.includes('Max-Age=0'))).toBe(true);

    // Verify auth.routes.ts no longer contains predictable 'stk_' + Date.now() fallback
    const authSrc = fs.readFileSync(path.resolve(process.cwd(), 'scripts/routes/auth.routes.ts'), 'utf8');
    expect(authSrc).not.toContain("'stk_' + Date.now()");
  });

  it('issues sovra_csrf on /api/admin/login and clears it on /api/admin/logout', async () => {
    const testSecret = 'phase8_admin_csrf_test_secret_32bytes_ok!';
    const adminSec = new AdminSecurityEngine(testSecret, { isProduction: false });
    const loginMock = invokeMock('/api/admin/login', 'POST');
    await handleAdminConsoleRoutes({
      adminSecurity: adminSec,
      req: loginMock.req,
      res: loginMock.res,
      url: loginMock.url,
      startTime: Date.now(),
      STORAGE_DIR: process.cwd(),
      getDirectorySize: () => 0,
      readBoundedBody: async () => ({ ok: true, body: JSON.stringify({ adminKey: testSecret, role: 'SUPER_ADMIN' }) }),
      resolvePrincipal: () => null,
      enforceAuth: () => null,
      getRealSystemTelemetry: () => ({}),
      node: {} as any,
      storageDaemon: {} as any,
      tcpPort: 0,
      HTTP_PORT: 0,
      HTTPS_PORT: 0,
      injectCspNonce: (h) => h,
    });
    expect(loginMock.getStatus()).toBe(200);
    const cookies: string[] = loginMock.getHeaders()['set-cookie'] || [];
    expect(cookies.find((c) => c.startsWith('sovra_admin_token='))).toContain('HttpOnly');
    const csrf = cookies.find((c) => c.startsWith('sovra_csrf='));
    expect(csrf).toBeDefined();
    expect(csrf).not.toContain('HttpOnly');
    expect(csrf!.split(';')[0]!.split('=')[1]).toMatch(/^[0-9a-f]{64}$/);
    const token = JSON.parse(loginMock.getBody()).sessionToken;
    const principal = adminSec.resolveAdminSession(token);
    const logoutMock = invokeMock('/api/admin/logout', 'POST', {}, { authorization: `Bearer ${token}` });
    await handleAdminConsoleRoutes({
      adminSecurity: adminSec,
      req: logoutMock.req,
      res: logoutMock.res,
      url: logoutMock.url,
      startTime: Date.now(),
      STORAGE_DIR: process.cwd(),
      getDirectorySize: () => 0,
      readBoundedBody: async () => ({ ok: true, body: '{}' }),
      resolvePrincipal: () => principal,
      enforceAuth: () => principal,
      getRealSystemTelemetry: () => ({}),
      node: {} as any,
      storageDaemon: {} as any,
      tcpPort: 0,
      HTTP_PORT: 0,
      HTTPS_PORT: 0,
      injectCspNonce: (h) => h,
    });
    const outCookies: string[] = logoutMock.getHeaders()['set-cookie'] || [];
    expect(outCookies.some((c) => c.startsWith('sovra_csrf=;') && c.includes('Max-Age=0'))).toBe(true);
  });

  it('eliminates JS token storage and non-HttpOnly document.cookie overwrites in admin console & identity surfaces', () => {
    const loginHtml = renderAdminLoginHtml();
    const consoleHtml = renderAdminHtml({
      peerId: 'p8',
      did: 'did:sovra:p8',
      devicePublicKeyHex: '00',
      tcpPort: 0,
      uptimeSeconds: 1,
      totalBlocks: 0,
      pinnedCount: 0,
      postsCount: 0,
      connectedPeers: [],
      vouchers: [],
    });
    expect(loginHtml).not.toContain("sessionStorage.setItem('sovra_admin_token'");
    expect(loginHtml).not.toContain("document.cookie = 'sovra_admin_token='");
    expect(consoleHtml).not.toContain("localStorage.getItem('sovra_admin_token')");
    expect(consoleHtml).not.toContain("sessionStorage.setItem('sovra_ops_session'");
    expect(consoleHtml).toContain('function sovraAdminHeaders');
    expect(consoleHtml).toContain("credentials: 'same-origin'");

    const idDir = path.resolve(process.cwd(), 'apps/sovra-app/src/ui/sovra-identity-discovery');
    for (const file of fs.readdirSync(idDir).filter((f) => f.endsWith('.ts'))) {
      const content = fs.readFileSync(path.join(idDir, file), 'utf8');
      expect(content, file).not.toContain("localStorage.getItem('sovra_session_token')");
    }
  });

  it('fixes scrub-compromised-keys-history.ps1 node4 path & CI Redis ACL -@dangerous', () => {
    const scrub = fs.readFileSync(path.resolve(process.cwd(), 'chain/scripts/scrub-compromised-keys-history.ps1'), 'utf8');
    expect(scrub).toContain('chain/mytestnet/node4/validator.key.json');
    expect(scrub).not.toContain('chain/mytestnet/node4/validator-4.key.json');

    const ci = fs.readFileSync(path.resolve(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
    expect(ci).toContain('+@all -@dangerous');
  });
});
