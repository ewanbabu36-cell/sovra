import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to bind ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForReady(baseUrl: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/livez`);
      if (res.status === 200) return;
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Sovra server at ${baseUrl}`);
}

test.describe('Sovra Production Real-Browser E2E (Chromium + Strict CSP)', () => {
  let serverProc: ChildProcess | null = null;
  let storageDir = '';
  let baseUrl = '';
  let serverLogs = '';
  const adminSecret = crypto.randomBytes(32).toString('hex');
  const throttleSecret = crypto.randomBytes(32).toString('hex');
  const internalSecret = crypto.randomBytes(32).toString('hex');
  const bleHmacSecret = crypto.randomBytes(32).toString('hex');
  const turnSecret = crypto.randomBytes(32).toString('hex');

  test.beforeAll(async () => {
    const httpPort = await getFreePort();
    const p2pPort = await getFreePort();
    baseUrl = `http://127.0.0.1:${httpPort}`;
    storageDir = path.join(process.cwd(), `.sovra-pw-e2e-${process.pid}-${Date.now()}`);
    fs.mkdirSync(storageDir, { recursive: true });

    serverProc = spawn(
      process.execPath,
      ['--experimental-strip-types', 'scripts/dev-server.ts'],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          NODE_ENV: 'production',
          PORT: String(httpPort),
          HTTPS_PORT: String(await getFreePort()),
          SOVRA_PORT: String(httpPort),
          SOVRA_HTTP_PORT: String(httpPort),
          SOVRA_P2P_PORT: String(p2pPort),
          SOVRA_HOST: '127.0.0.1',
          SOVRA_STORAGE_DIR: storageDir,
          SOVRA_ALLOW_SINGLE_NODE_SQLITE: 'true',
          SOVRA_DISABLE_LOCAL_HTTPS: 'true',
          ADMIN_SECRET_KEY: adminSecret,
          SOVRA_THROTTLE_SECRET: throttleSecret,
          SOVRA_INTERNAL_SERVICE_SECRET: internalSecret,
          SOVRA_BLE_HMAC_SECRET: bleHmacSecret,
          SOVRA_TURN_SECRET: turnSecret,
        },
        stdio: 'pipe',
      },
    );
    serverProc.stdout?.on('data', d => { serverLogs += d.toString(); });
    serverProc.stderr?.on('data', d => { serverLogs += d.toString(); });

    try {
      await waitForReady(baseUrl);
    } catch (e: any) {
      throw new Error(`${e.message}\nServer logs:\n${serverLogs.slice(-2000)}`);
    }
  });

  test.afterAll(async () => {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
      await new Promise(r => setTimeout(r, 500));
      if (!serverProc.killed) {
        serverProc.kill();
      }
    }
    if (storageDir && fs.existsSync(storageDir)) {
      fs.rmSync(storageDir, { recursive: true, force: true });
    }
  });

  test('renders Sovra web app under strict production CSP, registers account, persists post across reload, and serves DSAR export', async ({ page }) => {
    const pageErrors: string[] = [];
    const cspViolations: Array<{ directive: string; blockedUri: string }> = [];

    page.on('pageerror', err => pageErrors.push(err.message));
    await page.addInitScript(() => {
      (window as any).__sovraCspViolations = [];
      document.addEventListener('securitypolicyviolation', (e: any) => {
        (window as any).__sovraCspViolations.push({
          directive: e.violatedDirective,
          blockedUri: e.blockedURI,
        });
      });
    });

    const mainResp = await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    expect(mainResp?.status()).toBe(200);

    const headers = mainResp?.headers() || {};
    const csp = headers['content-security-policy'] || '';
    expect(csp).toContain("connect-src 'self' wss: https: stun: turns:");
    expect(csp).not.toMatch(/connect-src[^;]*\bws:/);
    expect(csp).not.toMatch(/connect-src[^;]*\bhttp:/);
    expect(csp).toMatch(/style-src[^;]*'nonce-[^']+'/);
    expect(csp).not.toMatch(/style-src\s[^;]*'unsafe-inline'/);

    await page.waitForTimeout(800);

    const htmlContent = await page.content();
    expect(htmlContent).not.toContain('sovra12a806ca82d506a025d580d40600abc77a69e10e7');
    expect(await page.locator('body').innerText()).not.toEqual('');

    // Verify visible UI navigation elements exist without console crashes
    const title = await page.title();
    expect(title.toLowerCase()).toContain('sovra');

    // Execute real browser fetch flows: Register user, create post, fetch feed, fetch DSAR export
    const handle = `pwuser_${Date.now()}`;
    const regResult = await page.evaluate(async (userHandle) => {
      const r = await fetch('/api/user/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          handle: userHandle,
          displayName: 'Playwright Verified User',
          pin: 'Sovra#2026!Strong',
        }),
      });
      return { status: r.status, body: await r.json() };
    }, handle);

    expect(regResult.status).toBe(200);
    expect(regResult.body.ok).toBe(true);
    const token = regResult.body.token || regResult.body.sessionToken;
    const did = regResult.body.user?.did || regResult.body.did;
    expect(typeof did).toBe('string');
    expect(typeof token).toBe('string');

    const postContent = `Chromium Playwright verified post ${Date.now()}`;
    const postRes = await page.evaluate(async ({ tok, authorDid, text }) => {
      const r = await fetch('/api/feed/post', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({
          authorDid,
          caption: text,
        }),
      });
      return { status: r.status, body: await r.json() };
    }, { tok: token, authorDid: did, text: postContent });

    expect(postRes.status).toBe(200);
    expect(postRes.body.ok).toBe(true);

    // Reload browser page cleanly & verify post persists in feed + zero CSP violations occurred
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);

    const feedRes = await page.evaluate(async (tok) => {
      const r = await fetch('/api/feed', {
        headers: { Authorization: `Bearer ${tok}` },
      });
      return { status: r.status, body: await r.json() };
    }, token);
    expect(feedRes.status).toBe(200);
    const posts = Array.isArray(feedRes.body.posts) ? feedRes.body.posts : [];
    expect(posts.some((p: any) => p.caption === postContent)).toBe(true);

    // Verify DSAR GDPR export in browser session
    const dsarRes = await page.evaluate(async (tok) => {
      const r = await fetch('/api/user/export', {
        headers: { Authorization: `Bearer ${tok}` },
      });
      return { status: r.status, body: await r.json() };
    }, token);
    expect(dsarRes.status).toBe(200);
    expect(dsarRes.body.ok).toBe(true);
    expect(dsarRes.body.dsar?.did || dsarRes.body.dsar?.profile?.did).toBeTruthy();

    // Verify ZK humanity endpoint rejects malformed proof with 400 (pinned provenance active)
    const zkBad = await page.evaluate(async ({ tok, actorDid }) => {
      const r = await fetch('/api/zk/humanity/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({
          subjectDid: actorDid,
          nullifierHash: '12345',
          epoch: '1',
          externalNullifier: '1',
          publicSignals: ['1', '12345', '2', '1'],
          proof: { pi_a: ['1', '2', '1'], pi_b: [['1', '0'], ['1', '0'], ['1', '0']], pi_c: ['1', '2', '1'] },
        }),
      });
      return { status: r.status, body: await r.json() };
    }, { tok: token, actorDid: did });
    expect(zkBad.status).toBe(400);
    expect(zkBad.body.ok).toBe(false);

    const runtimeViolations = await page.evaluate(() => (window as any).__sovraCspViolations || []);
    cspViolations.push(...runtimeViolations);

    expect(pageErrors).toEqual([]);
    expect(cspViolations).toEqual([]);
  });
});
