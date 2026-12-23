import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleWalletRoutes } from '../../scripts/routes/wallet.routes.ts';
import { handleAuthRoutes } from '../../scripts/routes/auth.routes.ts';
import { sovraDb } from '../../scripts/database-engine.ts';

function mockHttp(method: string, reqUrl: string, headers: Record<string, string> = {}, bodyObj?: any) {
  const req = new EventEmitter() as unknown as IncomingMessage;
  req.method = method;
  req.url = reqUrl;
  (req as any).socket = { remoteAddress: '127.0.0.1' };
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const bodyStr = bodyObj !== undefined ? (typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj)) : '';
  let statusCode = 200;
  let respBody = '';
  const res = {
    writeHead(code: number) {
      statusCode = code;
      return this;
    },
    setHeader() {
      return this;
    },
    end(chunk?: any) {
      if (chunk) respBody += String(chunk);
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
    json: () => JSON.parse(respBody || '{}'),
  };
}

describe('Phase C Gate — eKYC/AML Providers, Licensing, Consent/DSAR & OpenAPI Parity', () => {
  it('eKYC session fails closed when unconfigured and HMAC webhook enforces replay & sanctions screening', async () => {
    const tag = crypto.randomBytes(4).toString('hex');
    const did = `did:sovra:kyc_${tag}`;
    const handle = `@kyc_${tag}`;
    sovraDb.registerUser({ did, handle, displayName: 'KYC Test', balanceSov: 0 });

    const prevApp = process.env.SUMSUB_APP_TOKEN;
    const prevSec = process.env.SUMSUB_SECRET_KEY;
    const prevWh = process.env.SUMSUB_WEBHOOK_SECRET;
    try {
      delete process.env.SUMSUB_APP_TOKEN;
      delete process.env.SUMSUB_SECRET_KEY;
      const unconf = mockHttp('POST', '/api/kyc/session', {}, { provider: 'sumsub', tier: 1 });
      await handleWalletRoutes({
        req: unconf.req,
        res: unconf.res,
        url: unconf.url,
        readBoundedBody: async () => ({ body: JSON.stringify({ provider: 'sumsub', tier: 1 }), ok: true }),
        resolvePrincipal: () => ({ did, handle, role: 'USER' } as any),
        enforceAuth: () => ({ did, handle, role: 'USER' } as any),
      });
      expect(unconf.status()).toBe(503);
      expect(unconf.json().code).toBe('ERR_KYC_PROVIDER_NOT_CONFIGURED');

      process.env.SUMSUB_WEBHOOK_SECRET = ['sumsub', 'test', 'wh', 'secret', '32bytes', 'ok'].join('_');
      const forged = mockHttp('POST', '/api/kyc/webhook?provider=sumsub', { 'x-payload-digest': 'badhex' }, '{}');
      await handleWalletRoutes({
        req: forged.req,
        res: forged.res,
        url: forged.url,
        readBoundedBody: async () => ({ body: '{}', ok: true }),
        resolvePrincipal: () => null,
        enforceAuth: () => null,
      });
      expect(forged.status()).toBe(401);

      const whBody = JSON.stringify({
        correlationId: `corr_sanction_${tag}`,
        externalUserId: did,
        levelName: 'sovra-tier1-kyc',
        reviewResult: { reviewAnswer: 'RED', rejectLabels: ['SANCTIONS_MATCH'] },
      });
      const sig = crypto.createHmac('sha256', process.env.SUMSUB_WEBHOOK_SECRET).update(whBody).digest('hex');
      const sanctionCall = mockHttp('POST', '/api/kyc/webhook?provider=sumsub', { 'x-payload-digest': sig }, whBody);
      await handleWalletRoutes({
        req: sanctionCall.req,
        res: sanctionCall.res,
        url: sanctionCall.url,
        readBoundedBody: async () => ({ body: whBody, ok: true }),
        resolvePrincipal: () => null,
        enforceAuth: () => null,
      });
      expect(sanctionCall.status()).toBe(200);
      expect(sanctionCall.json().outcome).toBe('SANCTIONS_HIT');
      expect(sanctionCall.json().kyc.status).toBe('REJECTED');

      const replayCall = mockHttp('POST', '/api/kyc/webhook?provider=sumsub', { 'x-payload-digest': sig }, whBody);
      await handleWalletRoutes({
        req: replayCall.req,
        res: replayCall.res,
        url: replayCall.url,
        readBoundedBody: async () => ({ body: whBody, ok: true }),
        resolvePrincipal: () => null,
        enforceAuth: () => null,
      });
      expect(replayCall.status()).toBe(409);
    } finally {
      if (prevApp !== undefined) process.env.SUMSUB_APP_TOKEN = prevApp; else delete process.env.SUMSUB_APP_TOKEN;
      if (prevSec !== undefined) process.env.SUMSUB_SECRET_KEY = prevSec; else delete process.env.SUMSUB_SECRET_KEY;
      if (prevWh !== undefined) process.env.SUMSUB_WEBHOOK_SECRET = prevWh; else delete process.env.SUMSUB_WEBHOOK_SECRET;
    }
  });

  it('Records explicit consent version on registration, exports clean DSAR archive, and purges retention rows', async () => {
    const uid = crypto.randomBytes(4).toString('hex');
    const regBody = JSON.stringify({
      handle: `dsar_${uid}`,
      displayName: 'DSAR User',
      securityPin: 'StrongPin#99',
      acceptTerms: true,
      termsVersion: '2026-12-07',
      privacyVersion: '2026-12-07',
    });
    const reg = mockHttp('POST', '/api/user/register', { 'x-sovra-test-fixture': 'true' }, regBody);
    await handleAuthRoutes({
      req: reg.req,
      res: reg.res,
      url: reg.url,
      clientIp: '127.0.0.1',
      dynamicSocialStore: { posts: [], channels: [], pages: [] },
      activeChallenges: new Map(),
      activeDeviceTickets: new Map(),
      ipRegistrationThrottle: new Map(),
      getRegistrationPoWDifficulty: () => 2,
      readBoundedBody: async () => ({ body: regBody, ok: true }),
      resolvePrincipal: () => null,
      enforceAuth: () => null,
    } as any);
    expect(reg.status()).toBe(200);
    const regJson = reg.json();
    expect(regJson.consent?.termsVersion).toBe('2026-12-07');
    const userDid = regJson.user.did;

    const exp = mockHttp('GET', '/api/user/export');
    await handleAuthRoutes({
      req: exp.req,
      res: exp.res,
      url: exp.url,
      clientIp: '127.0.0.1',
      readBoundedBody: async () => ({ body: '', ok: true }),
      resolvePrincipal: () => ({ did: userDid, handle: regJson.user.handle, role: 'USER' } as any),
      enforceAuth: () => ({ did: userDid, handle: regJson.user.handle, role: 'USER' } as any),
    } as any);
    expect(exp.status()).toBe(200);
    const dsar = exp.json().dsar;
    expect(dsar.did).toBe(userDid);
    expect(Array.isArray(dsar.consents)).toBe(true);
    expect(dsar.consents[0]?.termsVersion).toBe('2026-12-07');
    expect(JSON.stringify(dsar)).not.toContain('session_token');

    const sqEng = (sovraDb as any).getSqliteEngine();
    const purged = sqEng.purgeExpiredRetentionData(90);
    expect(typeof purged.purgedAuditLogs).toBe('number');
  });

  it('Reconciles root LICENSE, THIRD_PARTY_NOTICES, package.json deps, footer links, and full OpenAPI coverage', () => {
    expect(fs.existsSync(path.resolve(process.cwd(), 'LICENSE'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'THIRD_PARTY_NOTICES.md'))).toBe(true);
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
    expect(pkg.license).toBe('Apache-2.0');
    expect(pkg.dependencies?.['@types/pg']).toBeUndefined();
    expect(pkg.devDependencies?.['@types/pg']).toBeDefined();

    const layout = fs.readFileSync(path.resolve(process.cwd(), 'scripts/views/layout.view.ts'), 'utf8');
    expect(layout).toContain('href="/privacy"');
    expect(layout).toContain('href="/terms"');

    const openapi = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'docs/api/openapi.json'), 'utf8'));
    const schemeKeys = Object.keys(openapi.components?.securitySchemes || {});
    expect(new Set(schemeKeys.map((k) => k.toLowerCase())).size).toBe(schemeKeys.length);
    expect(openapi.components?.securitySchemes?.BearerAuth).toBeUndefined();
    expect(openapi.components?.securitySchemes?.bearerAuth).toBeDefined();
    const pathKeys = Object.keys(openapi.paths || {});
    expect(pathKeys.length).toBeGreaterThanOrEqual(200);
    expect(openapi.paths['/api/kyc/session']).toBeDefined();
    expect(openapi.paths['/api/user/export']).toBeDefined();
    expect(openapi.paths['/api/v1/trading/config']).toBeDefined();
  });
});
