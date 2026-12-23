import http from 'node:http';
import crypto from 'node:crypto';
import { sovraDb, type MiniDAppRecord } from '../database-engine.ts';
import {
  sendSecureJson,
  handleSecureOptionsPreflight,
  enforceActorOwnership,
} from './route-security.ts';
import type { AuthenticatedPrincipal } from '../../packages/identity/dist/index.js';

export interface DAppRouteContext {
  resolvePrincipal?: (req: http.IncomingMessage, parsedBody?: Record<string, any>) => AuthenticatedPrincipal | null;
  enforceAuth?: (req: http.IncomingMessage, res: http.ServerResponse, parsedBody?: Record<string, any>) => AuthenticatedPrincipal | null;
}

function extractSessionTokenFallback(req: http.IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const tok = auth.slice(7).trim();
    if (tok && tok !== 'undefined' && tok !== 'null') return tok;
  }
  const headerTok = req.headers['x-sovra-session-token'];
  if (typeof headerTok === 'string' && headerTok.trim() && headerTok !== 'undefined' && headerTok !== 'null') {
    return headerTok.trim();
  }
  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader === 'string') {
    for (const part of cookieHeader.split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === 'sovra_session_token' || k === 'sovra_session') {
        const val = decodeURIComponent(rest.join('=')).trim();
        if (val && val !== 'undefined' && val !== 'null') return val;
      }
    }
  }
  return null;
}

function authenticateDAppRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  parsedBody?: Record<string, any>,
  ctx?: DAppRouteContext,
): AuthenticatedPrincipal | null {
  if (ctx?.enforceAuth) {
    return ctx.enforceAuth(req, res, parsedBody);
  }
  if (ctx?.resolvePrincipal) {
    const p = ctx.resolvePrincipal(req, parsedBody);
    if (!p) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized: Authentication required' }, req);
      return null;
    }
    return p;
  }
  const token = extractSessionTokenFallback(req);
  if (!token) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized: Authentication required' }, req);
    return null;
  }
  const user = sovraDb.findUserBySessionToken(token);
  if (!user) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized: Invalid or expired session token' }, req);
    return null;
  }
  return {
    did: user.did,
    handle: user.handle,
    displayName: user.displayName,
    role: (user as any).role || 'USER',
  } as AuthenticatedPrincipal;
}

function sendJson(res: http.ServerResponse, statusCode: number, data: any, req?: http.IncomingMessage) {
  sendSecureJson(res, statusCode, data, req);
}

function parseJsonBody(req: http.IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<any> {
  return new Promise((resolve, reject) => {
    let body = '';
    let received = 0;
    let aborted = false;
    req.on('data', chunk => {
      if (aborted) return;
      received += chunk.length;
      if (received > maxBytes) {
        aborted = true;
        req.destroy();
        reject(new Error('Payload too large'));
        return;
      }
      body += chunk;
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', (err) => {
      if (!aborted) reject(err);
    });
  });
}

// Scoped in-memory launch tokens for sandboxed DApp sessions
const activeLaunchTokens = new Map<string, {
  dappId: string;
  userDid: string;
  permissions: string[];
  expiresAt: number;
}>();

export async function handleDAppRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx?: DAppRouteContext,
): Promise<boolean> {
  const url = req.url || '';
  const method = req.method || 'GET';

  if (!url.startsWith('/api/dapps')) {
    return false;
  }

  if (method === 'OPTIONS') {
    return handleSecureOptionsPreflight(req, res);
  }

  // 1. GET /api/dapps/explore - Browse categorized mini-dapps
  if (method === 'GET' && (url === '/api/dapps/explore' || url.startsWith('/api/dapps/explore?'))) {
    const parsedUrl = new URL(url, 'http://localhost');
    const category = parsedUrl.searchParams.get('category') || undefined;
    const dapps = sovraDb.getMiniDApps(category);
    sendJson(res, 200, {
      ok: true,
      count: dapps.length,
      category: category || 'all',
      dapps,
    });
    return true;
  }

  // 2. GET /api/dapps/info/:id - Retrieve specific DApp metadata
  const infoMatch = url.match(/^\/api\/dapps\/info\/([a-zA-Z0-9_-]+)$/);
  if (method === 'GET' && infoMatch) {
    const dappId = infoMatch[1];
    const dapp = sovraDb.getMiniDAppById(dappId);
    if (!dapp) {
      sendJson(res, 404, { ok: false, error: 'Mini-DApp not found' });
      return true;
    }
    sendJson(res, 200, { ok: true, dapp });
    return true;
  }

  // 3. POST /api/dapps/publish - Register a decentralized Mini-DApp
  if (method === 'POST' && url === '/api/dapps/publish') {
    try {
      const body = await parseJsonBody(req);
      const principal = authenticateDAppRequest(req, res, body, ctx);
      if (!principal) return true;
      if (!enforceActorOwnership(res, principal, body.authorDid, req)) {
        return true;
      }
      if (!body.name || !body.bundleCid) {
        sendJson(res, 400, { ok: false, error: 'Missing name or bundleCid' }, req);
        return true;
      }

      const id = body.id || `dapp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const dappRecord: MiniDAppRecord = {
        id,
        name: body.name,
        authorDid: principal.did,
        version: body.version || '1.0.0',
        bundleCid: body.bundleCid,
        iconUrl: body.iconUrl || '📱',
        category: body.category || 'tools',
        permissions: Array.isArray(body.permissions) ? body.permissions : ['identity:profile'],
        installsCount: 0,
        rating: 5.0,
        description: body.description || '',
        entryHtml: body.entryHtml || `<!DOCTYPE html><html><body><h3>${String(body.name || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}</h3><p>Decentralized DApp loaded from CID: ${String(body.bundleCid || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}</p></body></html>`,
        createdAt: Date.now(),
      };

      const result = sovraDb.registerMiniDApp(dappRecord);
      sendJson(res, 201, result);
      return true;
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err.message });
      return true;
    }
  }

  // 4. POST /api/dapps/launch - Issue scoped execution token
  if (method === 'POST' && url === '/api/dapps/launch') {
    try {
      const body = await parseJsonBody(req);
      const principal = authenticateDAppRequest(req, res, body, ctx);
      if (!principal) return true;
      if (!enforceActorOwnership(res, principal, body.userDid, req)) {
        return true;
      }
      const dappId = body.dappId;
      const userDid = principal.did;
      const dapp = sovraDb.getMiniDAppById(dappId);

      if (!dapp) {
        sendJson(res, 404, { ok: false, error: 'Mini-DApp not found' });
        return true;
      }

      sovraDb.incrementDAppInstalls(dappId);

      const token = `tok_dapp_${crypto.randomBytes(16).toString('hex')}`;
      const expiresAt = Date.now() + 3600 * 1000; // 1 hour token
      activeLaunchTokens.set(token, {
        dappId,
        userDid,
        permissions: dapp.permissions,
        expiresAt,
      });

      sendJson(res, 200, {
        ok: true,
        launchToken: token,
        dapp: {
          id: dapp.id,
          name: dapp.name,
          permissions: dapp.permissions,
          bundleCid: dapp.bundleCid,
        },
        sandboxUrl: `/api/dapps/${dapp.id}/bundle`,
        expiresAt,
      });
      return true;
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err.message });
      return true;
    }
  }

  // 5. GET /api/dapps/:id/bundle - Render sandboxed iframe HTML
  const bundleMatch = url.match(/^\/api\/dapps\/([a-zA-Z0-9_-]+)\/bundle/);
  if (method === 'GET' && bundleMatch) {
    const dappId = bundleMatch[1];
    const dapp = sovraDb.getMiniDAppById(dappId);
    if (!dapp) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Mini-DApp not found', code: 'DAPP_NOT_FOUND', timestamp: Date.now() }));
      return true;
    }

    const escName = String(dapp.name || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    const html = dapp.entryHtml || `<!DOCTYPE html><html><body><h2>${escName}</h2></body></html>`;
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data:; font-src data:; connect-src 'none'; form-action 'none'; frame-ancestors 'self'",
    });
    res.end(html);
    return true;
  }

  // 6. POST /api/dapps/rpc - Sandboxed client RPC proxy (wallet:pay, identity:profile)
  if (method === 'POST' && url === '/api/dapps/rpc') {
    try {
      const body = await parseJsonBody(req);
      const { launchToken, method: rpcMethod, params } = body;

      const session = activeLaunchTokens.get(launchToken);
      if (!session || Date.now() > session.expiresAt) {
        sendJson(res, 401, { ok: false, error: 'Invalid or expired launch token' }, req);
        return true;
      }

      if (ctx?.resolvePrincipal) {
        const caller = ctx.resolvePrincipal(req, body);
        if (caller && caller.did !== session.userDid) {
          sendJson(res, 403, { ok: false, error: 'Forbidden: Launch token belongs to a different user' }, req);
          return true;
        }
      }

      if (rpcMethod === 'wallet:pay') {
        if (!session.permissions.includes('wallet:pay')) {
          sendJson(res, 403, { ok: false, error: 'DApp does not have permission: wallet:pay' }, req);
          return true;
        }
        const amount = Number(params?.amount);
        if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000) {
          sendJson(res, 400, { ok: false, error: 'Invalid payment amount: must be positive finite SOV <= 100,000' }, req);
          return true;
        }
        const memo = String(params?.memo || 'Mini-DApp Payment').slice(0, 140);
        const user = sovraDb.getUserByDid(session.userDid);
        const currentBal = user
          ? (typeof user.balanceSov === 'number'
              ? user.balanceSov
              : (typeof user.balance_sov === 'number' ? user.balance_sov : 0))
          : 0;

        if (!user || currentBal < amount) {
          sendJson(res, 400, { ok: false, error: 'Insufficient SOV balance' }, req);
          return true;
        }

        // Fixed-point uSOV arithmetic + double-entry ledger recording (credit developer or treasury)
        const dapp = sovraDb.getMiniDAppById(session.dappId);
        const recipientDid = (dapp?.authorDid && dapp.authorDid !== session.userDid)
          ? dapp.authorDid
          : ((dapp as any)?.creatorDid && (dapp as any).creatorDid !== session.userDid
              ? (dapp as any).creatorDid
              : 'did:sovra:treasury');
        const amountUsov = BigInt(Math.round(amount * 1_000_000));
        const curUsov = BigInt(Math.round(currentBal * 1_000_000));
        if (curUsov < amountUsov) {
          sendJson(res, 400, { ok: false, error: 'Insufficient SOV balance' }, req);
          return true;
        }
        const nextSenderUsov = curUsov - amountUsov;
        const updatedBalance = Number(nextSenderUsov) / 1_000_000;
        user.balance_sov = updatedBalance;
        user.balanceSov = updatedBalance;

        const recipientUser = sovraDb.getUserByDid(recipientDid);
        if (recipientUser) {
          const recBal = typeof recipientUser.balanceSov === 'number'
            ? recipientUser.balanceSov
            : (typeof recipientUser.balance_sov === 'number' ? recipientUser.balance_sov : 0);
          const nextRecBal = Number(BigInt(Math.round(recBal * 1_000_000)) + amountUsov) / 1_000_000;
          recipientUser.balance_sov = nextRecBal;
          recipientUser.balanceSov = nextRecBal;
        }

        const txId = `tx_dapp_${crypto.randomBytes(6).toString('hex')}`;
        const dbAny = sovraDb as any;
        if (dbAny?.db && Array.isArray(dbAny.db.transactions)) {
          dbAny.db.transactions.push({
            id: txId,
            fromDid: session.userDid,
            toDid: recipientDid,
            amount,
            amountUsov: amountUsov.toString(),
            txType: 'dapp_payment',
            memo,
            dappId: session.dappId,
            timestamp: Date.now(),
            status: 'CONFIRMED',
          });
        }
        sovraDb.save(true);

        sendJson(res, 200, {
          ok: true,
          result: {
            status: 'CONFIRMED',
            txId,
            amount,
            recipientDid,
            remainingBalance: updatedBalance,
            memo,
          },
        }, req);
        return true;
      }

      if (rpcMethod === 'identity:profile') {
        if (!session.permissions.includes('identity:profile')) {
          sendJson(res, 403, { ok: false, error: 'DApp does not have permission: identity:profile' });
          return true;
        }
        const user = sovraDb.getUserByDid(session.userDid);
        sendJson(res, 200, {
          ok: true,
          result: {
            did: session.userDid,
            displayName: user?.display_name || user?.name || 'Sovereign Citizen',
            handle: user?.handle || 'citizen',
            avatar: user?.avatar_data_url || user?.avatar || '👤',
          },
        });
        return true;
      }

      sendJson(res, 400, { ok: false, error: `Unsupported RPC method: ${rpcMethod}` });
      return true;
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err.message });
      return true;
    }
  }

  return false;
}
