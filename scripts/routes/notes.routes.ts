import http from 'node:http';
import { sovraDb } from '../database-engine.ts';
import { sendSecureJson, handleSecureOptionsPreflight, enforceActorOwnership } from './route-security.ts';
import type { AuthenticatedPrincipal } from '../../packages/identity/dist/index.js';

export interface NotesRouteContext {
  resolvePrincipal?: (req: http.IncomingMessage, body?: Record<string, any>) => AuthenticatedPrincipal | null;
  enforceAuth?: (req: http.IncomingMessage, res: http.ServerResponse, body?: Record<string, any>) => AuthenticatedPrincipal | null;
}

function resolveNotesBearerPrincipal(req: http.IncomingMessage, ctx?: NotesRouteContext, body?: Record<string, any>): AuthenticatedPrincipal | null {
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

export async function handleNotesRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx?: NotesRouteContext,
): Promise<boolean> {
  const url = req.url || '';
  const method = req.method || 'GET';

  if (!url.startsWith('/api/notes')) {
    return false;
  }

  if (method === 'OPTIONS') {
    return handleSecureOptionsPreflight(req, res);
  }

  // 1. GET /api/notes/post/:postId - Get verified community notes for post
  const postMatch = url.match(/^\/api\/notes\/post\/([a-zA-Z0-9_-]+)$/);
  if (method === 'GET' && postMatch) {
    const postId = postMatch[1];
    const notes = sovraDb.getCommunityNotesForPost(postId);
    sendJson(res, 200, {
      ok: true,
      postId,
      count: notes.length,
      notes,
    });
    return true;
  }

  // 2. POST /api/notes/submit - Submit community note
  if (method === 'POST' && url === '/api/notes/submit') {
    try {
      const body = await parseJsonBody(req);
      const principal = ctx?.enforceAuth
        ? ctx.enforceAuth(req, res, body)
        : resolveNotesBearerPrincipal(req, ctx, body);
      if (!principal) {
        if (!ctx?.enforceAuth) sendJson(res, 401, { ok: false, error: 'Unauthorized: Valid session authentication required' }, req);
        return true;
      }
      const { postId, summary, classification, sources } = body;
      const requestedAuthorDid = typeof body.authorDid === 'string' ? body.authorDid.trim() : '';
      if (!enforceActorOwnership(res, principal, requestedAuthorDid, req)) return true;
      const authorDid = principal.did;

      if (!postId || !summary) {
        sendJson(res, 400, { ok: false, error: 'postId and summary are required' }, req);
        return true;
      }

      const result = sovraDb.submitCommunityNote({
        postId,
        authorDid,
        summary,
        classification: classification || 'lacks_context',
        sources: Array.isArray(sources) ? sources : [],
      });

      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }

      sendJson(res, 201, {
        ok: true,
        note: result.note,
        message: 'Community note submitted to decentralized rating pool',
      });
      return true;
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err.message });
      return true;
    }
  }

  // 3. POST /api/notes/rate - Rate note with cross-cluster bridging consensus
  if (method === 'POST' && url === '/api/notes/rate') {
    try {
      const body = await parseJsonBody(req);
      const principal = ctx?.enforceAuth
        ? ctx.enforceAuth(req, res, body)
        : resolveNotesBearerPrincipal(req, ctx, body);
      if (!principal) {
        if (!ctx?.enforceAuth) sendJson(res, 401, { ok: false, error: 'Unauthorized: Valid session authentication required' }, req);
        return true;
      }
      const { noteId, clusterId, helpful, reason } = body;
      const requestedRaterDid = typeof body.raterDid === 'string' ? body.raterDid.trim() : '';
      if (!enforceActorOwnership(res, principal, requestedRaterDid, req)) return true;
      const raterDid = principal.did;

      if (!noteId || typeof helpful !== 'boolean') {
        sendJson(res, 400, { ok: false, error: 'noteId and boolean helpful are required' }, req);
        return true;
      }

      const result = sovraDb.rateCommunityNote({
        noteId,
        raterDid,
        clusterId: clusterId || 'cluster_neutral',
        helpful,
        reason,
      });

      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }

      sendJson(res, 200, {
        ok: true,
        note: result.note,
        status: result.note?.status,
        divergentClusterAgreement: result.note?.divergentClusterAgreement,
        helpfulnessScore: result.note?.helpfulnessScore,
      });
      return true;
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err.message });
      return true;
    }
  }

  return false;
}
