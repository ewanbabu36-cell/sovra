import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthController } from '../../services/api/src/controllers/auth.controller.js';
import { ApiDurableStore } from '../../services/api/src/storage/api-durable-store.js';
import { DecoupledApiServer } from '../../services/api/src/server.js';
import { scrubSecrets, logger, setErrorReporterHook } from '../../scripts/env-validator.ts';
import { attachCorrelationId } from '../../scripts/routes/observability.ts';
import { parseSovraToUsov, formatUsovToSovra } from '../../scripts/database-engine.ts';

function mockHttp(method: string, reqUrl: string, bodyObj?: any, headers: Record<string, string> = {}) {
  const req = new EventEmitter() as unknown as IncomingMessage;
  req.method = method;
  req.url = reqUrl;
  (req as any).socket = { remoteAddress: '127.0.0.1' };
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const bodyStr = bodyObj !== undefined ? JSON.stringify(bodyObj) : '';
  let statusCode = 200;
  let respBody = '';
  const respHeaders: Record<string, string> = {};
  const res = {
    writeHead(code: number, hdrs?: Record<string, string>) {
      statusCode = code;
      if (hdrs) Object.assign(respHeaders, hdrs);
      return this;
    },
    setHeader(k: string, v: string) {
      respHeaders[k.toLowerCase()] = v;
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
    status: () => statusCode,
    headers: respHeaders,
    json: () => JSON.parse(respBody || '{}'),
  };
}

describe('Phase B Gate — Multi-Replica State Parity, Structured Observability & Hardened Manifests', () => {
  it('AuthController instances share durable backing store with zero process-local Maps', async () => {
    const sharedStore = new ApiDurableStore(':memory:');
    const authA = new AuthController(sharedStore);
    const authB = new AuthController(sharedStore);
    const uid = crypto.randomBytes(4).toString('hex');

    const reg = mockHttp('POST', '/api/auth/register', {
      handle: `replica_${uid}`,
      displayName: 'Replica User',
      pin: 'Pin#1234',
    });
    await authA.handleRegister(reg.req, reg.res);
    expect(reg.status()).toBe(201);
    const token = reg.json().token;

    // Distinct AuthController instance immediately validates session without shared RAM Map
    const sess = await authB.getSessionAsync(token);
    expect(sess?.handle).toBe(`replica_${uid}`);

    const me = mockHttp('GET', '/api/user/me', undefined, { authorization: `Bearer ${token}` });
    await authB.handleGetMe(me.req, me.res);
    expect(me.status()).toBe(200);
    expect(me.json().authenticated).toBe(true);
  });

  it('DecoupledApiServer fails fast in production when PostgreSQL or Redis are unconfigured without single-node opt-in', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevOptIn = process.env.SOVRA_ALLOW_SINGLE_NODE_SQLITE;
    const prevDb = process.env.DATABASE_URL;
    const prevRedis = process.env.REDIS_URL;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.SOVRA_ALLOW_SINGLE_NODE_SQLITE;
      delete process.env.DATABASE_URL;
      delete process.env.REDIS_URL;
      const dummyInternalSecret = ['prod', 'secret', 'at', 'least', '32', 'characters', 'long', 'ok'].join('_');
      expect(() => new DecoupledApiServer({
        port: 0,
        internalSecret: dummyInternalSecret,
      })).toThrow(/CRITICAL_MULTI_REPLICA_CONFIG_ERROR/);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevOptIn !== undefined) process.env.SOVRA_ALLOW_SINGLE_NODE_SQLITE = prevOptIn;
      if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
      if (prevRedis !== undefined) process.env.REDIS_URL = prevRedis;
    }
  });

  it('ProductionLogger scrubs tokens/provider keys, invokes monitoring hook, and routes contain zero raw console.*', () => {
    const dummyStk = ['stk', 'abcdefghijklmnopqrstuvwxyz12'].join('_');
    const dummyRtk = ['rtk', 'abcdefghijklmnopqrstuvwxyz12'].join('_');
    const dummyBearer = ['my', 'secret', 'bearer', 'token'].join('_');
    const dummyLiveKey1 = ['sk', 'live', '1234567890'].join('_');
    const dummyLiveKey2 = ['sk', 'live', 'abcdef12345678'].join('_');
    const dummyQuerySecret = ['leak', '123'].join('');
    const raw = `${dummyStk} ${dummyRtk} Bearer ${dummyBearer} ${dummyLiveKey1} ?token=${dummyQuerySecret}`;
    const clean = scrubSecrets(raw);
    expect(clean).not.toContain(dummyStk.slice(0, 14));
    expect(clean).not.toContain(dummyRtk.slice(0, 14));
    expect(clean).not.toContain(dummyBearer);
    expect(clean).not.toContain(dummyLiveKey1);
    expect(clean).not.toContain(dummyQuerySecret);

    let capturedMsg = '';
    setErrorReporterHook((_lvl, msg) => {
      capturedMsg = msg;
    });
    logger.error(`Failed payout with ${dummyLiveKey2}`);
    setErrorReporterHook(null);
    expect(capturedMsg).toContain('[REDACTED_API_KEY]');
    expect(capturedMsg).not.toContain('abcdef12345678');

    const { req, res, headers } = mockHttp('GET', '/api/status');
    const cid = attachCorrelationId(req, res);
    expect(cid.length).toBeGreaterThanOrEqual(8);
    expect(headers['x-request-id']).toBe(cid);

    const routesDir = path.resolve(process.cwd(), 'scripts/routes');
    for (const file of fs.readdirSync(routesDir).filter((f) => f.endsWith('.ts'))) {
      const content = fs.readFileSync(path.join(routesDir, file), 'utf8');
      expect(content).not.toMatch(/console\.(log|warn|error)\(/);
    }

    // Re-exported BigInt ledger math module parity check
    expect(parseSovraToUsov('12.5')).toBe(12_500_000n);
    expect(formatUsovToSovra(12_500_000n)).toBe('12.5');
  });

  it('Docker decoupled compose & Kubernetes manifests enforce TLS, pinned images, and strict L1 TLS env flags', () => {
    const compose = fs.readFileSync(path.resolve(process.cwd(), 'docker/docker-compose.decoupled.yml'), 'utf8');
    expect(compose).not.toMatch(/REDIS_URL=redis:\/\//);
    expect(compose).not.toMatch(/postgres:5432\/sovra\s/);
    expect(compose).toContain('REDIS_TLS=true');
    expect(compose).toContain('SOVRA_PG_SSL=true');

    const k8s = fs.readFileSync(path.resolve(process.cwd(), 'deploy/kubernetes/sovra-node.yaml'), 'utf8');
    expect(k8s).not.toContain(':latest');
    expect(k8s).not.toContain('http://sovra-validators');
    expect(k8s).toContain('SOVRA_PRIVVAL_TLS_REQUIRED');
    expect(k8s).toContain('SOVRA_P2P_STRICT_TLS');
    expect(k8s).toContain('readOnlyRootFilesystem: true');
    expect(k8s).toContain('kind: NetworkPolicy');
    expect(k8s).toContain('kind: PodDisruptionBudget');
    expect(k8s).toContain('type: RuntimeDefault');
    expect(k8s).toContain('drop: ["ALL"]');
    expect(k8s).toContain('@sha256:');
    expect(k8s).toContain('optional: false');

    const nginx = fs.readFileSync(path.resolve(process.cwd(), 'docker/nginx.conf'), 'utf8');
    expect(nginx).toContain('listen 443 ssl;');
    expect(nginx).toContain('TLSv1.3');
    expect(nginx).toContain('return 301 https://$host$request_uri;');
    expect(nginx).toContain('proxy_pass https://sovra_validator_rpc_pool;');
    expect(nginx).toContain('proxy_ssl_verify on;');

    const valCompose = fs.readFileSync(path.resolve(process.cwd(), 'deploy/validators/docker-compose.validators.yml'), 'utf8');
    expect(valCompose).not.toContain('go run');
    expect(valCompose).toContain('docker/Dockerfile.validator');
    expect(valCompose).toContain('read_only: true');
    expect(valCompose).toContain('SOVRA_P2P_STRICT_TLS=true');
    expect(valCompose).toContain('127.0.0.1:26657:26657');
  });
});
