import http from 'node:http';
import { sovraDb } from '../database-engine.ts';
import { sendSecureJson, handleSecureOptionsPreflight, enforceActorOwnership } from './route-security.ts';
import type { AuthenticatedPrincipal } from '../../packages/identity/dist/index.js';

export interface DepinRouteContext {
  resolvePrincipal?: (req: http.IncomingMessage, body?: Record<string, any>) => AuthenticatedPrincipal | null;
  enforceAuth?: (req: http.IncomingMessage, res: http.ServerResponse, body?: Record<string, any>) => AuthenticatedPrincipal | null;
}

function resolveDepinBearerPrincipal(req: http.IncomingMessage, ctx?: DepinRouteContext, body?: Record<string, any>): AuthenticatedPrincipal | null {
  if (ctx?.resolvePrincipal) {
    const p = ctx.resolvePrincipal(req, body);
    if (p?.did) return p;
  }
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const user = sovraDb.findUserBySessionToken(token);
      if (user) {
        return { did: user.did, role: (user as any).role || 'USER', sessionId: 'bearer', authMethod: 'session' } as unknown as AuthenticatedPrincipal;
      }
    }
  }
  return null;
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

export async function handleDepinRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx?: DepinRouteContext,
): Promise<boolean> {
  const url = req.url || '';
  const method = req.method || 'GET';

  if (!url.startsWith('/api/depin')) {
    return false;
  }

  if (method === 'OPTIONS') {
    return handleSecureOptionsPreflight(req, res);
  }

  // 1. POST /api/depin/mesh/start - Register node as a local DePIN micro-ISP hotspot
  if (method === 'POST' && url === '/api/depin/mesh/start') {
    try {
      const body = await parseJsonBody(req);
      const principal = ctx?.enforceAuth
        ? ctx.enforceAuth(req, res, body)
        : resolveDepinBearerPrincipal(req, ctx, body);
      if (!principal) {
        if (!ctx?.enforceAuth) sendJson(res, 401, { ok: false, error: 'Unauthorized: Valid session authentication required' }, req);
        return true;
      }
      const requestedHostDid = typeof body.hotspotNodeDid === 'string' ? body.hotspotNodeDid.trim() : '';
      if (!enforceActorOwnership(res, principal, requestedHostDid, req)) return true;
      const hotspotNodeDid = principal.did;
      const clientPeerDid = body.clientPeerDid;
      if (!clientPeerDid || typeof clientPeerDid !== 'string' || !clientPeerDid.trim()) {
        sendJson(res, 400, { ok: false, error: 'clientPeerDid is required' }, req);
        return true;
      }
      const ratePerMbSov = Number(body.ratePerMbSov || 0.001);

      const result = sovraDb.startDepinSession({
        hotspotNodeDid,
        clientPeerDid,
        ratePerMbSov,
      });

      sendJson(res, 201, {
        ok: true,
        session: result.session,
        meshSsid: 'Sovra-Mesh-Hotspot',
        instructions: 'Relaying traffic earns 0.001 SOV per megabyte directly credited to hotspot operator.',
      });
      return true;
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err.message });
      return true;
    }
  }

  // 2. POST /api/depin/mesh/meter - Meter packet chunks relayed and disburse micro-SOV
  if (method === 'POST' && url === '/api/depin/mesh/meter') {
    try {
      const body = await parseJsonBody(req);
      const principal = ctx?.enforceAuth
        ? ctx.enforceAuth(req, res, body)
        : resolveDepinBearerPrincipal(req, ctx, body);
      if (!principal) {
        if (!ctx?.enforceAuth) sendJson(res, 401, { ok: false, error: 'Unauthorized: Valid session authentication required' }, req);
        return true;
      }
      const sessionId = body.sessionId;
      const bytesRelayed = Number(body.bytesRelayed || 0);

      if (!sessionId || bytesRelayed <= 0 || bytesRelayed > 500 * 1024 * 1024) {
        sendJson(res, 400, { ok: false, error: 'sessionId and valid positive bytesRelayed (max 500 MB) are required' }, req);
        return true;
      }

      const existingSession = sovraDb.getDepinSessions().find((s: any) => s.sessionId === sessionId);
      const callerRole = String((principal as any).role || '').toUpperCase();
      if (existingSession && existingSession.hotspotNodeDid !== principal.did && callerRole !== 'ADMIN' && callerRole !== 'SUPER_ADMIN') {
        sendJson(res, 403, { ok: false, error: 'Forbidden: Only session hotspot operator may meter relay chunks' }, req);
        return true;
      }

      const result = sovraDb.meterDepinSession(sessionId, bytesRelayed);
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }

      const enrichedSession = result.session ? {
        ...result.session,
        earnedSov: result.session.totalEarnedSov,
      } : undefined;

      sendJson(res, 200, {
        ok: true,
        microEarnedSov: result.microEarnedSov,
        totalBytesRelayed: result.session?.bytesRelayed,
        totalEarnedSov: result.session?.totalEarnedSov,
        session: enrichedSession,
      });
      return true;
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err.message });
      return true;
    }
  }

  // 3. GET /api/depin/mesh/analytics - Hotspot traffic & revenue analytics
  if (method === 'GET' && (url === '/api/depin/mesh/analytics' || url.startsWith('/api/depin/mesh/analytics?'))) {
    const parsedUrl = new URL(url, 'http://localhost');
    const hotspotDid = parsedUrl.searchParams.get('hotspotDid') || parsedUrl.searchParams.get('hostDid') || undefined;
    const sessions = sovraDb.getDepinSessions(hotspotDid);

    let totalBytes = 0;
    let totalEarned = 0;
    sessions.forEach(s => {
      totalBytes += s.bytesRelayed;
      totalEarned += s.totalEarnedSov;
    });

    const totalMb = Math.round((totalBytes / (1024 * 1024)) * 100) / 100;
    const earnedSov = Math.round(totalEarned * 10000) / 10000;

    sendJson(res, 200, {
      ok: true,
      activeSessionsCount: sessions.filter(s => s.status === 'ACTIVE').length,
      totalSessionsCount: sessions.length,
      totalSessions: sessions.length,
      totalMbRelayed: totalMb,
      totalMbBridged: totalMb,
      totalEarnedSov: earnedSov,
      sessions,
    });
    return true;
  }

  return false;
}
