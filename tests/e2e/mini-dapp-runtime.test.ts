import { describe, it, expect } from 'vitest';
import http from 'node:http';
import { handleDAppRoutes } from '../../scripts/routes/dapp.routes.ts';
import { sovraDb } from '../../scripts/database-engine.ts';

function createMockReqRes(method: string, url: string, bodyObj?: any, reqHeaders: Record<string, string> = {}) {
  const req = new http.IncomingMessage(null as any);
  req.method = method;
  req.url = url;
  req.headers = { ...reqHeaders };

  const res = new http.ServerResponse(req);
  let statusCode = 200;
  let headers: Record<string, string> = {};
  let body = '';

  res.writeHead = (status: number, h?: any) => {
    statusCode = status;
    if (h) headers = { ...headers, ...h };
    return res;
  };

  res.end = (chunk?: any) => {
    if (chunk) body += chunk;
    return res;
  };

  if (bodyObj !== undefined) {
    process.nextTick(() => {
      req.emit('data', Buffer.from(JSON.stringify(bodyObj)));
      req.emit('end');
    });
  } else {
    process.nextTick(() => {
      req.emit('end');
    });
  }

  return {
    req,
    res,
    getResponse: () => ({
      statusCode,
      headers,
      body,
      json: () => (body ? JSON.parse(body) : null),
    }),
  };
}

describe('Cycle 1: Sovereign Mini-DApp Sandbox Runtime', () => {
  const testActorDid = 'did:key:z6MkoVmKwZQZ9GyXrNEyztNNuYK3e36NqvfHri1vSTRQEFDD';
  const ensureAuthedSession = () => {
    let user = sovraDb.getUserByDid(testActorDid);
    const token = user?.sessionToken || `stk_dapp_test_${Date.now()}`;
    if (!user) {
      sovraDb.saveUser({
        did: testActorDid,
        handle: 'creator',
        name: 'Creator',
        balance_sov: 50.0,
        balanceSov: 50.0,
        sessionToken: token,
      } as any);
    } else {
      user.balance_sov = 50.0;
      user.balanceSov = 50.0;
      user.sessionToken = token;
      sovraDb.save(true);
    }
    return token;
  };

  it('GET /api/dapps/explore returns seeded mini-dapps with categories', async () => {
    const { req, res, getResponse } = createMockReqRes('GET', '/api/dapps/explore');
    const handled = await handleDAppRoutes(req, res);
    expect(handled).toBe(true);

    const resp = getResponse();
    expect(resp.statusCode).toBe(200);
    const json = resp.json();
    expect(json.ok).toBe(true);
    expect(json.dapps.length).toBeGreaterThanOrEqual(4);
    expect(json.dapps.some((d: any) => d.id === 'dapp_flappy_sov')).toBe(true);
    expect(json.dapps.some((d: any) => d.category === 'defi')).toBe(true);
  });

  it('GET /api/dapps/explore?category=games filters appropriately', async () => {
    const { req, res, getResponse } = createMockReqRes('GET', '/api/dapps/explore?category=games');
    const handled = await handleDAppRoutes(req, res);
    expect(handled).toBe(true);

    const json = getResponse().json();
    expect(json.ok).toBe(true);
    expect(json.dapps.every((d: any) => d.category === 'games')).toBe(true);
  });

  it('POST /api/dapps/publish rejects unauthenticated requests (401) and registers when authenticated', async () => {
    const token = ensureAuthedSession();
    const newDApp = {
      name: 'P2P Chess Masters',
      authorDid: testActorDid,
      version: '1.0.0',
      bundleCid: 'bafybeigchess7ug3vsqbqum46x762f5bftn33u4p6k23d72fxh5hsp36yymu',
      category: 'games',
      permissions: ['wallet:pay', 'identity:profile'],
      description: 'E2EE turn-based P2P chess on libp2p gossip mesh.',
    };

    const unauth = createMockReqRes('POST', '/api/dapps/publish', newDApp);
    await handleDAppRoutes(unauth.req, unauth.res);
    expect(unauth.getResponse().statusCode).toBe(401);

    const { req, res, getResponse } = createMockReqRes('POST', '/api/dapps/publish', newDApp, {
      authorization: `Bearer ${token}`,
    });
    const handled = await handleDAppRoutes(req, res);
    expect(handled).toBe(true);

    const json = getResponse().json();
    expect(json.ok).toBe(true);
    expect(json.dapp.name).toBe('P2P Chess Masters');
    expect(json.dapp.id).toBeDefined();
  });

  it('POST /api/dapps/launch issues a scoped capability token only when authenticated and prevents spoofing', async () => {
    const token = ensureAuthedSession();
    const spoofed = createMockReqRes('POST', '/api/dapps/launch', {
      dappId: 'dapp_flappy_sov',
      userDid: 'did:sovra:victim_target',
    }, { authorization: `Bearer ${token}` });
    await handleDAppRoutes(spoofed.req, spoofed.res);
    expect(spoofed.getResponse().statusCode).toBe(403);

    const { req, res, getResponse } = createMockReqRes('POST', '/api/dapps/launch', {
      dappId: 'dapp_flappy_sov',
      userDid: testActorDid,
    }, { authorization: `Bearer ${token}` });
    const handled = await handleDAppRoutes(req, res);
    expect(handled).toBe(true);

    const json = getResponse().json();
    expect(json.ok).toBe(true);
    expect(json.launchToken).toMatch(/^tok_dapp_/);
    expect(json.sandboxUrl).toContain('dapp_flappy_sov');
    expect(json.dapp.permissions).toContain('wallet:pay');
  });

  it('GET /api/dapps/:id/bundle serves the sandboxed entry HTML with strict CSP sandbox header', async () => {
    const { req, res, getResponse } = createMockReqRes('GET', '/api/dapps/dapp_flappy_sov/bundle');
    const handled = await handleDAppRoutes(req, res);
    expect(handled).toBe(true);

    const resp = getResponse();
    expect(resp.statusCode).toBe(200);
    expect(resp.body).toContain('Flappy SOV');
    expect(String(resp.headers['Content-Security-Policy'] || '')).toContain('sandbox allow-scripts');
  });

  it('POST /api/dapps/rpc executes positive wallet:pay when permitted and rejects negative/zero minting', async () => {
    const sessionTok = ensureAuthedSession();
    // 1. Launch to obtain token
    const launch = createMockReqRes('POST', '/api/dapps/launch', {
      dappId: 'dapp_flappy_sov',
      userDid: testActorDid,
    }, { authorization: `Bearer ${sessionTok}` });
    await handleDAppRoutes(launch.req, launch.res);
    const token = launch.getResponse().json().launchToken;

    // 1b. Reject negative amount minting exploit (VULN-P0-03)
    const negRpc = createMockReqRes('POST', '/api/dapps/rpc', {
      launchToken: token,
      method: 'wallet:pay',
      params: { amount: -100, memo: 'Negative Mint Exploit' },
    });
    await handleDAppRoutes(negRpc.req, negRpc.res);
    expect(negRpc.getResponse().statusCode).toBe(400);

    // 2. Execute legitimate RPC
    const rpc = createMockReqRes('POST', '/api/dapps/rpc', {
      launchToken: token,
      method: 'wallet:pay',
      params: { amount: 2.5, memo: 'Flappy SOV High Score Bounty' },
    });
    const handled = await handleDAppRoutes(rpc.req, rpc.res);
    expect(handled).toBe(true);

    const json = rpc.getResponse().json();
    expect(json.ok).toBe(true);
    expect(json.result.status).toBe('CONFIRMED');
    expect(json.result.amount).toBe(2.5);
    expect(json.result.remainingBalance).toBe(47.5);
  });
});
