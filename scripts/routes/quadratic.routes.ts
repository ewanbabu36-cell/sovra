import http from 'node:http';
import { sovraDb } from '../database-engine.ts';
import { sendSecureJson, handleSecureOptionsPreflight, enforceActorOwnership } from './route-security.ts';
import type { AuthenticatedPrincipal } from '../../packages/identity/dist/index.js';

export interface QuadraticRouteContext {
  resolvePrincipal?: (req: http.IncomingMessage, parsedBody?: Record<string, any>) => AuthenticatedPrincipal | null;
  enforceAuth?: (req: http.IncomingMessage, res: http.ServerResponse, parsedBody?: Record<string, any>) => AuthenticatedPrincipal | null;
}

function resolveBearerPrincipal(req: http.IncomingMessage, ctx?: QuadraticRouteContext, body?: Record<string, any>): AuthenticatedPrincipal | null {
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
        return {
          did: user.did,
          role: (user as any).role || 'USER',
          sessionId: 'bearer',
          authMethod: 'session',
        } as unknown as AuthenticatedPrincipal;
      }
    }
  }
  return null;
}

function sendJson(res: http.ServerResponse, statusCode: number, data: any, req?: http.IncomingMessage) {
  sendSecureJson(res, statusCode, data, req);
}

function enrichCampaign(c?: any) {
  if (!c) return c;
  return {
    ...c,
    id: c.campaignId || c.id,
    milestones: (c.milestones || []).map((m: any) => ({
      ...m,
      status: m.isReleased ? 'RELEASED' : 'PENDING',
    })),
  };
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

export async function handleQuadraticRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx?: QuadraticRouteContext,
): Promise<boolean> {
  const url = req.url || '';
  const method = req.method || 'GET';

  if (!url.startsWith('/api/studio/quadratic')) {
    return false;
  }

  if (method === 'OPTIONS') {
    return handleSecureOptionsPreflight(req, res);
  }

  // 1. POST /api/studio/quadratic/create - Launches a milestone-governed crowdfunding campaign
  if (method === 'POST' && url === '/api/studio/quadratic/create') {
    try {
      const body = await parseJsonBody(req);
      const principal = ctx?.enforceAuth
        ? ctx.enforceAuth(req, res, body)
        : resolveBearerPrincipal(req, ctx, body);
      if (!principal) {
        if (!ctx?.enforceAuth) sendJson(res, 401, { ok: false, error: 'Unauthorized: Valid session authentication required' }, req);
        return true;
      }
      const { title, goalAmountSov, milestones, durationDays } = body;
      const requestedCreatorDid = typeof body.creatorDid === 'string' ? body.creatorDid.trim() : '';
      if (!enforceActorOwnership(res, principal, requestedCreatorDid, req)) return true;
      const creatorDid = principal.did;

      if (!title || !goalAmountSov) {
        sendJson(res, 400, { ok: false, error: 'title and goalAmountSov are required' }, req);
        return true;
      }

      const result = sovraDb.createQuadraticEscrow({
        creatorDid,
        title,
        goalAmountSov: Number(goalAmountSov),
        milestones: Array.isArray(milestones) ? milestones : [{ title: 'Initial Prototype & Demo', targetAmountSov: Number(goalAmountSov) * 0.5 }],
        durationDays: Number(durationDays || 30),
      });

      sendJson(res, 201, {
        ok: true,
        campaign: enrichCampaign(result.campaign),
        message: 'Quadratic funding campaign deployed with milestone escrow protection',
      });
      return true;
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err.message });
      return true;
    }
  }

  // 2. POST /api/studio/quadratic/pledge - Pledges SOV and recomputes quadratic matching pool
  if (method === 'POST' && url === '/api/studio/quadratic/pledge') {
    try {
      const body = await parseJsonBody(req);
      const principal = ctx?.enforceAuth
        ? ctx.enforceAuth(req, res, body)
        : resolveBearerPrincipal(req, ctx, body);
      if (!principal) {
        if (!ctx?.enforceAuth) sendJson(res, 401, { ok: false, error: 'Unauthorized: Valid session authentication required' }, req);
        return true;
      }

      const { campaignId, amountSov } = body;
      const requestedBackerDid = typeof body.backerDid === 'string' ? body.backerDid.trim() : '';
      if (!enforceActorOwnership(res, principal, requestedBackerDid, req)) return true;
      const backerDid = principal.did;

      if (!campaignId || isNaN(Number(amountSov)) || Number(amountSov) <= 0) {
        sendJson(res, 400, { ok: false, error: 'campaignId and valid positive amountSov are required' }, req);
        return true;
      }

      const result = sovraDb.pledgeQuadraticEscrow(campaignId, backerDid, Number(amountSov));
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }

      sendJson(res, 200, {
        ok: true,
        campaign: enrichCampaign(result.campaign),
        quadraticMatchSov: result.campaign?.quadraticMatchSov,
        contributorsCount: result.campaign?.contributorsCount,
        message: `Pledge of ${amountSov} SOV confirmed. Quadratic match increased to ${result.campaign?.quadraticMatchSov} SOV.`,
      });
      return true;
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err.message });
      return true;
    }
  }

  // 3. POST /api/studio/quadratic/release-milestone - Unlocks milestone funds upon delivery verification
  if (method === 'POST' && url === '/api/studio/quadratic/release-milestone') {
    try {
      const body = await parseJsonBody(req);
      const principal = ctx?.enforceAuth
        ? ctx.enforceAuth(req, res, body)
        : resolveBearerPrincipal(req, ctx, body);
      if (!principal) {
        if (!ctx?.enforceAuth) sendJson(res, 401, { ok: false, error: 'Unauthorized: Valid session authentication required' }, req);
        return true;
      }

      const { campaignId, milestoneIndex } = body;
      if (!campaignId || milestoneIndex === undefined) {
        sendJson(res, 400, { ok: false, error: 'campaignId and milestoneIndex are required' }, req);
        return true;
      }

      // Authorization: Only campaign creator or verified ADMIN/SUPER_ADMIN can release milestone funds
      const campaign = (sovraDb.getQuadraticEscrows() || []).find((c: any) => c.campaignId === campaignId || c.id === campaignId);
      const callerRole = String((principal as any).role || '').toUpperCase();
      const isAdmin = callerRole === 'ADMIN' || callerRole === 'SUPER_ADMIN';
      if (!campaign) {
        sendJson(res, 404, { ok: false, error: 'Campaign not found' }, req);
        return true;
      }
      if (principal.did !== campaign.creatorDid && !isAdmin) {
        sendJson(res, 403, { ok: false, error: 'Forbidden: Only the campaign creator or administrator can release milestones' }, req);
        return true;
      }

      const result = sovraDb.releaseQuadraticMilestone(campaignId, Number(milestoneIndex));
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }

      sendJson(res, 200, {
        ok: true,
        amountReleased: result.amountReleased,
        campaign: enrichCampaign(result.campaign),
        message: `Milestone #${milestoneIndex} released (${result.amountReleased} SOV) directly to creator wallet`,
      });
      return true;
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err.message });
      return true;
    }
  }

  // 4. POST /api/studio/quadratic/refund - Auto-refunds backers if campaign goal or deadline expires
  if (method === 'POST' && url === '/api/studio/quadratic/refund') {
    try {
      const body = await parseJsonBody(req);
      const principal = ctx?.enforceAuth
        ? ctx.enforceAuth(req, res, body)
        : resolveBearerPrincipal(req, ctx, body);
      if (!principal) {
        if (!ctx?.enforceAuth) sendJson(res, 401, { ok: false, error: 'Unauthorized: Valid session authentication required' }, req);
        return true;
      }

      const campaignId = body.campaignId;
      if (!campaignId) {
        sendJson(res, 400, { ok: false, error: 'campaignId is required' }, req);
        return true;
      }

      const campaign = (sovraDb.getQuadraticEscrows() || []).find((c: any) => c.campaignId === campaignId || c.id === campaignId);
      const callerRole = String((principal as any).role || '').toUpperCase();
      const isAdmin = callerRole === 'ADMIN' || callerRole === 'SUPER_ADMIN';
      const isBacker = Boolean(campaign && Array.isArray(campaign.pledges) && campaign.pledges.some((p: any) => p.backerDid === principal.did));
      if (campaign && principal.did !== campaign.creatorDid && !isBacker && !isAdmin) {
        sendJson(res, 403, { ok: false, error: 'Forbidden: Only campaign participants or administrator may initiate refund' }, req);
        return true;
      }

      const result = sovraDb.refundQuadraticEscrow(campaignId);
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }

      sendJson(res, 200, {
        ok: true,
        refundsCount: result.refundsCount,
        totalRefundedSov: result.totalRefundedSov,
        message: `All ${result.refundsCount} backers refunded with 100% of their pledged SOV (${result.totalRefundedSov} SOV)`,
      });
      return true;
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err.message });
      return true;
    }
  }

  // 5. GET /api/studio/quadratic/campaigns - Lists active quadratic campaigns
  if (method === 'GET' && (url === '/api/studio/quadratic/campaigns' || url.startsWith('/api/studio/quadratic/campaigns?'))) {
    const parsedUrl = new URL(url, 'http://localhost');
    const creatorDid = parsedUrl.searchParams.get('creatorDid') || undefined;
    const campaigns = sovraDb.getQuadraticEscrows(creatorDid);
    sendJson(res, 200, {
      ok: true,
      count: campaigns.length,
      campaigns: campaigns.map(enrichCampaign),
    });
    return true;
  }

  return false;
}
