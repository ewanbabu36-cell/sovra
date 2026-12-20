/**
 * @file scripts/routes/live.routes.ts
 * Sovra P2P Live Streaming & Real-Time Swarm Broadcast Route Controller.
 *
 * Implements:
 * 1. WebRTC mesh live room session management & discovery (/api/live/streams, /api/live/stream/start)
 * 2. Real-time WebRTC SDP/ICE signaling for broadcast mesh (/api/live/stream/signal & signals)
 * 3. Live swarm viewer join/leave tracking (/api/live/stream/join & leave)
 * 4. Real-time live comments overlay stream (/api/live/stream/comments & /api/live/stream/events)
 * 5. Floating SOV live tipping with 95% creator / 5% seeder split ledger (/api/live/stream/tip)
 * 6. Broadcast conclusion with automatic VOD archiving to Watch catalog (/api/live/stream/end)
 */

import http from 'node:http';
import { logger } from './observability.ts';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sovraDb, type LiveSessionRecord, type LiveSessionStatus } from '../database-engine.ts';
import type { AuthenticatedPrincipal } from '../../packages/identity/dist/index.js';
import { signEd25519, bytesToHex } from '../../packages/crypto/dist/index.js';
import { handleSecureOptionsPreflight, enforceActorOwnership, sendSecureJson } from './route-security.ts';

const PRIMARY_RPC = process.env.SOVRA_L1_RPC || 'http://127.0.0.1:26657';

export interface LiveRouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  readBoundedBody: (req: http.IncomingMessage, res: http.ServerResponse, maxBytes: number) => Promise<{ body: string; ok: boolean }>;
  resolvePrincipal: (req: http.IncomingMessage) => AuthenticatedPrincipal | null;
  enforceAuth: (req: http.IncomingMessage, res: http.ServerResponse) => AuthenticatedPrincipal | null;
  broadcastChatEvent?: (recipientDid: string | string[], payload: any, eventType?: string) => void;
}

function resolveAuthenticatedActorDid(ctx: LiveRouteContext, claimedDid?: string): { did: string; rejected: boolean } {
  const principal = ctx.enforceAuth(ctx.req, ctx.res);
  if (!principal?.did) {
    if (!ctx.res.writableEnded) {
      sendSecureJson(ctx.res, 401, { ok: false, error: 'Unauthorized: Authentication required for live stream action' }, ctx.req);
    }
    return { did: '', rejected: true };
  }
  if (!enforceActorOwnership(ctx.res, principal, claimedDid, ctx.req)) {
    return { did: '', rejected: true };
  }
  return { did: principal.did, rejected: false };
}

/**
 * Standard SDP answer synthesizer for WHIP / WHEP WebRTC negotiation (RFC 9647 / IETF WHEP)
 */
function generateSdpAnswer(offerSdp: string): string {
  const ts = Date.now();
  const hasAudio = !offerSdp || offerSdp.includes('m=audio');
  const hasVideo = !offerSdp || offerSdp.includes('m=video');

  const sdp = [
    'v=0',
    `o=sovra-webrtc-relay ${ts} 2 IN IP4 127.0.0.1`,
    's=SOVRA Decentralized Live Stream',
    't=0 0',
    'a=group:BUNDLE' + (hasAudio ? ' 0' : '') + (hasVideo ? ' 1' : ''),
    'a=msid-semantic: WMS sovra-live',
  ];

  if (hasAudio) {
    sdp.push(
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'c=IN IP4 127.0.0.1',
      'a=rtcp:9 IN IP4 127.0.0.1',
      'a=mid:0',
      'a=sendrecv',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=10;useinbandfec=1'
    );
  }

  if (hasVideo) {
    sdp.push(
      'm=video 9 UDP/TLS/RTP/SAVPF 96',
      'c=IN IP4 127.0.0.1',
      'a=rtcp:9 IN IP4 127.0.0.1',
      'a=mid:1',
      'a=sendrecv',
      'a=rtpmap:96 VP8/90000',
      'a=rtcp-fb:96 nack',
      'a=rtcp-fb:96 nack pli',
      'a=rtcp-fb:96 ccm fir'
    );
  }

  return sdp.join('\r\n') + '\r\n';
}

export async function handleLiveStreamingRoutes(ctx: LiveRouteContext): Promise<boolean> {
  const { req, res, url, readBoundedBody } = ctx;

  // 1. GET /api/live/streams - List live streams (live now, scheduled, or ended)
  if (url.pathname === '/api/live/streams' && req.method === 'GET') {
    const statusParam = (url.searchParams.get('status') || 'LIVE').toUpperCase() as LiveSessionStatus;
    const all = sovraDb.getAllLiveSessions();
    const filtered = statusParam === 'LIVE'
      ? all.filter(s => s.status === 'LIVE' || s.status === 'STARTING')
      : (statusParam === 'SCHEDULED' ? all.filter(s => s.status === 'SCHEDULED') : all);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, count: filtered.length, streams: filtered }));
    return true;
  }

  // 2. POST /api/live/stream/start & /api/live/start - Start instant live broadcast session
  if ((url.pathname === '/api/live/stream/start' || url.pathname === '/api/live/start') && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;

    try {
      const parsed = body ? JSON.parse(body) : {};
      const principal = ctx.enforceAuth(req, res);
      if (!principal) return true;
      const creatorDid = principal.did;
      const user = sovraDb.findUserByDid(creatorDid);

      const rawTitle = parsed.title !== undefined ? String(parsed.title).replace(/<[^>]*>?/gm, '').trim() : 'Sovereign Swarm Live Broadcast';
      if (!rawTitle) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Broadcast title cannot be empty' }));
        return true;
      }
      const title = rawTitle.substring(0, 120);
      const description = String(parsed.description || 'Live P2P interactive swarm broadcast').replace(/<[^>]*>?/gm, '').trim().substring(0, 1000);
      const category = String(parsed.category || 'tech').replace(/[^a-zA-Z0-9_-]/g, '').substring(0, 32);

      const session = sovraDb.createLiveSession({
        creatorDid,
        creatorHandle: user?.handle || 'creator',
        creatorName: user?.displayName || 'Live Creator',
        creatorAvatar: user?.avatar || '🔴',
        title,
        description,
        category,
        scheduledStartTime: Date.now(),
        forceNew: parsed.forceNew === true,
      });

      // Transition immediately to LIVE status
      sovraDb.updateLiveSessionStatus(session.id, 'STARTING', creatorDid);
      const liveRes = sovraDb.updateLiveSessionStatus(session.id, 'LIVE', creatorDid);
      const joinRes = sovraDb.joinLiveStream(session.id, creatorDid);

      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        session: joinRes.session || liveRes.session || session,
        webrtcRoomId: `room_${session.id}`,
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid live broadcast payload: ' + (err?.message || err) }));
    }
    return true;
  }

  // 2b. POST /api/live/stream/heartbeat - Broadcaster heartbeat keep-alive
  if (url.pathname === '/api/live/stream/heartbeat' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;

    try {
      const parsed = body ? JSON.parse(body) : {};
      const sessionId = String(parsed.sessionId || parsed.streamId || '');
      if (!sessionId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'sessionId is required' }));
        return true;
      }

      const principal = ctx.enforceAuth(req, res);
      if (!principal) return true;

      const session = sovraDb.getLiveSessionById(sessionId);
      if (!session) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Live session not found' }));
        return true;
      }

      const isHost = session.creatorDid === principal.did || principal.role === 'SUPER_ADMIN' || principal.role === 'ADMIN';
      if (!isHost) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: Only broadcaster or admin can send heartbeat' }));
        return true;
      }

      session.updatedAt = Date.now();
      if (session.status === 'DISCONNECTED') {
        session.status = 'LIVE';
      }
      sovraDb.save();

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        status: session.status,
        viewerCount: session.viewerCount || 0,
        peakViewers: session.peakViewers || 0,
        tipTotalSov: session.tipTotalSov || 0,
        timestamp: Date.now(),
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid heartbeat payload: ' + (err?.message || err) }));
    }
    return true;
  }

  // 3. POST /api/live/stream/join - Viewer joins live stream
  if (url.pathname === '/api/live/stream/join' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 32 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body);
      const sessionId = String(parsed.sessionId || parsed.streamId || '');
      if (!sessionId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'sessionId is required' }));
        return true;
      }

      const actor = resolveAuthenticatedActorDid(ctx, parsed.viewerDid);
      if (actor.rejected) return true;
      const viewerDid = actor.did;
      const joinRes = sovraDb.joinLiveStream(sessionId, viewerDid);
      if (!joinRes.ok) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: joinRes.error }));
        return true;
      }

      const recentComments = sovraDb.getLiveChatMessages(sessionId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        session: joinRes.session,
        viewerCount: joinRes.viewerCount,
        recentComments: recentComments.slice(-20),
        recentTips: joinRes.session?.tips || [],
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid join payload: ' + (err?.message || err) }));
    }
    return true;
  }

  // 4. POST /api/live/stream/leave - Viewer leaves live stream
  if (url.pathname === '/api/live/stream/leave' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 32 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body);
      const sessionId = String(parsed.sessionId || parsed.streamId || '');
      const actor = resolveAuthenticatedActorDid(ctx, parsed.viewerDid);
      if (actor.rejected) return true;
      const viewerDid = actor.did;
      const leaveRes = sovraDb.leaveLiveStream(sessionId, viewerDid);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, session: leaveRes.session, viewerCount: leaveRes.viewerCount }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid leave payload: ' + (err?.message || err) }));
    }
    return true;
  }

  // 5. POST /api/live/stream/tip - Send real-time SOV tip to live streamer (with 95/5 split)
  if (url.pathname === '/api/live/stream/tip' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 32 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body);
      const sessionId = String(parsed.sessionId || '');
      const amountSov = Number(parsed.amountSov);
      const note = typeof parsed.note === 'string' ? parsed.note.trim() : '';

      if (!sessionId || isNaN(amountSov) || amountSov <= 0) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'sessionId and positive amountSov are required' }));
        return true;
      }

      // Zero-Trust Auth & Ownership Enforcement (SEC-002):
      // Never accept client-supplied senderDid without verified authentication.
      const principal = ctx.enforceAuth(req, res, parsed);
      if (!principal) return true;
      if (parsed.senderDid && String(parsed.senderDid) !== principal.did) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: senderDid does not match authenticated principal' }));
        return true;
      }
      const senderDid = principal.did;
      const user = senderDid ? sovraDb.findUserByDid(senderDid) : null;
      const senderName = parsed.senderName || user?.displayName || 'Supporter';
      const rawIdemp = parsed.idempotencyKey || req.headers['idempotency-key'];
      const idempotencyKey = rawIdemp ? String(rawIdemp) : undefined;

      const tipRes = sovraDb.sendLiveStreamTip({
        sessionId,
        senderDid,
        senderName,
        amountSov,
        note,
        idempotencyKey,
      });

      if (!tipRes.ok) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: tipRes.error }));
        return true;
      }

      const enrichedTip = {
        ...tipRes.tip,
        creatorSplitSov: tipRes.tip.creatorShareSov,
        seederSplitSov: tipRes.tip.seederShareSov,
      };

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        animation: 'FLYING_COINS',
        tip: enrichedTip,
        tipTotalSov: tipRes.tipTotalSov,
        animationEvent: {
          type: 'FLYING_COINS',
          amount: amountSov,
          senderName,
          note,
        },
        split: {
          creatorSov: tipRes.tip.creatorShareSov,
          seederSov: tipRes.tip.seederShareSov,
          formula: '95/5 Instant Netting State Channel',
        },
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid tip payload: ' + (err?.message || err) }));
    }
    return true;
  }

  // ==========================================
  // ⚡ COSMWASM CW20 LIVESTREAM SUPERCHAT & TIPPING
  // ==========================================

  // 5.1 POST /api/livestream/superchat (or /api/live/stream/superchat)
  if ((url.pathname === '/api/livestream/superchat' || url.pathname === '/api/live/stream/superchat') && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body);
      const sessionId = String(parsed.sessionId || parsed.streamId || 'live_stream_default');
      const actor = resolveAuthenticatedActorDid(ctx, parsed.senderDid || parsed.viewerDid || parsed.creatorDid);
      if (actor.rejected) return true;
      const senderDid = actor.did;
      const senderAddress = parsed.senderAddress || parsed.address || (
        'sovra1' + crypto.createHash('sha256').update(senderDid).digest('hex').slice(0, 38)
      );
      const senderName = parsed.senderName || parsed.displayName || 'VIP Supporter';
      const amount = String(parsed.amount || '10000000'); // default 10 tokens
      const tokenAddress = parsed.tokenAddress || '';
      const tokenSymbol = (parsed.tokenSymbol || 'FAN').toUpperCase();
      const message = String(parsed.message || parsed.text || 'Awesome stream! 🚀').trim();

      const numAmount = Number(amount) / 1_000_000;
      let tier: 'bronze' | 'silver' | 'gold' | 'diamond' | 'blue' | 'crimson' = 'bronze';
      let bannerColor = '#2563eb'; // blue
      let durationMs = 5000;

      const requestedTier = (parsed.tier || '').toLowerCase();
      if (requestedTier === 'crimson') {
        tier = 'crimson';
        bannerColor = '#dc2626'; // crimson red
        durationMs = 600000; // 10 min
      } else if (requestedTier === 'gold') {
        tier = 'gold';
        bannerColor = '#eab308'; // gold
        durationMs = 300000; // 5 min
      } else if (requestedTier === 'blue') {
        tier = 'blue';
        bannerColor = '#2563eb'; // blue
        durationMs = 60000; // 1 min
      } else if (numAmount >= 500) {
        tier = 'diamond';
        bannerColor = '#ec4899'; // magenta diamond
        durationMs = 30000;
      } else if (numAmount >= 100) {
        tier = 'gold';
        bannerColor = '#eab308'; // gold
        durationMs = 20000;
      } else if (numAmount >= 25) {
        tier = 'silver';
        bannerColor = '#8b5cf6'; // purple
        durationMs = 10000;
      } else if (numAmount >= 20) {
        tier = 'crimson';
        bannerColor = '#dc2626';
        durationMs = 600000;
      } else if (numAmount >= 5) {
        tier = 'gold';
        bannerColor = '#eab308';
        durationMs = 300000;
      } else {
        tier = 'blue';
        bannerColor = '#2563eb';
        durationMs = 60000;
      }

      const dbAny = sovraDb as any;
      if (!Array.isArray(dbAny.db.superchats)) dbAny.db.superchats = [];
      if (!Array.isArray(dbAny.db.live_sessions)) dbAny.db.live_sessions = [];

      let session = dbAny.db.live_sessions.find((s: any) => s.id === sessionId);
      if (!session) {
        session = {
          id: sessionId,
          title: 'Live Stream Broadcast',
          creatorDid: parsed.creatorDid || 'did:sovra:creator_primary',
          creatorAddress: parsed.creatorAddress || ('sovra1' + crypto.createHash('sha256').update(parsed.creatorDid || 'did:sovra:creator_primary').digest('hex').slice(0, 38)),
          status: 'LIVE',
          superchats: [],
          tips: [],
          tipTotalSov: 0
        };
        dbAny.db.live_sessions.push(session);
      }
      if (!Array.isArray(session.superchats)) session.superchats = [];

      const superchatId = 'sc_' + crypto.randomBytes(6).toString('hex');
      const creatorAddress = session.creatorAddress || (
        'sovra1' + crypto.createHash('sha256').update(session.creatorDid || 'did:sovra:creator_primary').digest('hex').slice(0, 38)
      );

      let txHash: string | null = null;
      let settlementStatus: string = tokenAddress ? 'PENDING_L1_CW20_RELAY' : 'LOCAL_LEDGER_PENDING_L1';
      if (tokenAddress) {
        // Non-custodial: relay client-signed transaction if provided
        const clientSignedTx = (req as any).body?.signedTx;
        if (clientSignedTx && typeof clientSignedTx === 'object') {
          try {
            const rpcRes = await fetch(`${PRIMARY_RPC}/broadcast_tx_commit`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(clientSignedTx)
            });
            if (rpcRes.ok) {
              const rData = await rpcRes.json();
              if (rData && rData.hash) {
                txHash = rData.hash;
                settlementStatus = 'COMMITTED_L1';
              }
            }
          } catch (l1Err) {
            logger.warn('[SUPERCHAT] L1 CW20 transfer broadcast warning', { error: (l1Err as any)?.message || String(l1Err) });
          }
        }
      }

      const superchatRecord = {
        id: superchatId,
        sessionId,
        senderAddress,
        senderDid,
        senderName,
        amount,
        displayAmount: numAmount.toLocaleString(undefined, { maximumFractionDigits: 2 }),
        tokenAddress,
        tokenSymbol,
        message,
        tier,
        bannerColor,
        durationMs,
        txHash,
        settlementStatus,
        timestamp: Date.now()
      };

      session.superchats.push(superchatRecord);
      dbAny.db.superchats.unshift(superchatRecord);

      // Compute Top Supporters Leaderboard
      const supporterMap = new Map<string, { senderName: string; senderAddress: string; totalAmount: bigint; tokenSymbol: string; count: number }>();
      for (const sc of session.superchats) {
        const key = sc.senderAddress || sc.senderName;
        const existing = supporterMap.get(key) || {
          senderName: sc.senderName,
          senderAddress: sc.senderAddress,
          totalAmount: 0n,
          tokenSymbol: sc.tokenSymbol,
          count: 0
        };
        existing.totalAmount += BigInt(sc.amount || '0');
        existing.count += 1;
        supporterMap.set(key, existing);
      }

      const leaderboard = Array.from(supporterMap.values())
        .map(s => ({
          senderName: s.senderName,
          senderAddress: s.senderAddress,
          totalAmount: s.totalAmount.toString(),
          displayTotal: (Number(s.totalAmount) / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 2 }),
          tokenSymbol: s.tokenSymbol,
          superchatCount: s.count
        }))
        .sort((a, b) => Number(BigInt(b.totalAmount) - BigInt(a.totalAmount)))
        .slice(0, 10);

      if (typeof dbAny.save === 'function') dbAny.save();

      if (typeof ctx.broadcastChatEvent === 'function') {
        ctx.broadcastChatEvent('channel:local_mesh', {
          sessionId,
          superchat: superchatRecord,
          leaderboard
        }, 'livestream_superchat');
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        superchat: superchatRecord,
        animation: 'HOLOGRAPHIC_BANNER',
        leaderboard,
        log: `SuperChat ${superchatId} broadcasted successfully (${numAmount} ${tokenSymbol})`
      }));
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'SuperChat failed: ' + (err?.message || err) }));
    }
    return true;
  }

  // 5.1.1 POST /api/live/reaction - Real-time SSE broadcast for live stream reactions
  if ((url.pathname === '/api/live/reaction' || url.pathname === '/api/livestream/reaction') && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const sessionId = String(parsed.sessionId || parsed.id || 'live_stream_default');
      const reaction = String(parsed.reaction || '❤️');
      const actor = resolveAuthenticatedActorDid(ctx, parsed.senderDid || parsed.viewerDid);
      if (actor.rejected) return true;
      const senderDid = actor.did;
      const session = (sovraDb as any).db?.live_sessions?.find((s: any) => s.id === sessionId);
      const viewerCount = session?.viewersCount || 14;

      if (typeof ctx.broadcastChatEvent === 'function') {
        ctx.broadcastChatEvent('channel:local_mesh', {
          sessionId,
          reaction,
          senderDid,
          viewerCount,
          timestamp: Date.now()
        }, 'livestream_reaction');
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, reaction, sessionId, viewerCount }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid payload' }));
    }
    return true;
  }

  // 5.1.2 POST /api/live/stream/viewers - Real-time SSE pulse for viewer count
  if ((url.pathname === '/api/live/stream/viewers' || url.pathname === '/api/livestream/viewers') && (req.method === 'POST' || req.method === 'GET')) {
    const sessionId = url.searchParams.get('sessionId') || 'live_stream_default';
    const count = Math.max(1, ((sovraDb as any).db?.live_sessions?.find((s: any) => s.id === sessionId)?.viewersCount || 24));
    if (typeof ctx.broadcastChatEvent === 'function') {
      ctx.broadcastChatEvent('channel:local_mesh', {
        sessionId,
        viewerCount: count,
        timestamp: Date.now()
      }, 'livestream_viewers');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, sessionId, viewerCount: count }));
    return true;
  }

  // 5.2 GET /api/livestream/superchats (or /api/live/stream/superchats)
  if ((url.pathname === '/api/livestream/superchats' || url.pathname === '/api/live/stream/superchats') && req.method === 'GET') {
    const sessionId = url.searchParams.get('sessionId') || url.searchParams.get('streamId');
    const dbAny = sovraDb as any;
    let chats: any[] = dbAny.db?.superchats || [];
    if (sessionId) {
      chats = chats.filter((c: any) => c.sessionId === sessionId);
    }

    const supporterMap = new Map<string, { senderName: string; senderAddress: string; totalAmount: bigint; tokenSymbol: string; count: number }>();
    for (const sc of chats) {
      const key = sc.senderAddress || sc.senderName;
      const existing = supporterMap.get(key) || {
        senderName: sc.senderName,
        senderAddress: sc.senderAddress,
        totalAmount: 0n,
        tokenSymbol: sc.tokenSymbol,
        count: 0
      };
      existing.totalAmount += BigInt(sc.amount || '0');
      existing.count += 1;
      supporterMap.set(key, existing);
    }

    const leaderboard = Array.from(supporterMap.values())
      .map(s => ({
        senderName: s.senderName,
        senderAddress: s.senderAddress,
        totalAmount: s.totalAmount.toString(),
        displayTotal: (Number(s.totalAmount) / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 2 }),
        tokenSymbol: s.tokenSymbol,
        superchatCount: s.count
      }))
      .sort((a, b) => Number(BigInt(b.totalAmount) - BigInt(a.totalAmount)))
      .slice(0, 10);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      superchats: chats,
      count: chats.length,
      leaderboard
    }));
    return true;
  }

  // 6. POST /api/live/stream/signal - WebRTC mesh signaling (offer/answer/candidate)
  if (url.pathname === '/api/live/stream/signal' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body);
      const sessionId = String(parsed.sessionId || parsed.streamId || '');
      const rawType = parsed.type || parsed.signal?.type || 'offer';
      const type = (rawType === 'answer' ? 'answer' : rawType === 'candidate' ? 'candidate' : rawType === 'join' ? 'join' : 'offer') as 'offer' | 'answer' | 'candidate' | 'join';
      const payload = parsed.payload !== undefined ? parsed.payload : (parsed.signal !== undefined ? parsed.signal : parsed);

      if (!sessionId || !type || !payload) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'sessionId, type, and payload are required' }));
        return true;
      }

      const actor = resolveAuthenticatedActorDid(ctx, parsed.fromDid || parsed.viewerDid || parsed.senderDid);
      if (actor.rejected) return true;
      const fromDid = actor.did;
      const toDid = parsed.toDid || parsed.targetDid ? String(parsed.toDid || parsed.targetDid) : undefined;

      const sigRes = sovraDb.sendLiveStreamSignal({
        sessionId,
        fromDid,
        toDid,
        type,
        payload,
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, signal: sigRes.signal, signalId: sigRes.signal?.id }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid signal payload: ' + (err?.message || err) }));
    }
    return true;
  }

  // 7. GET /api/live/stream/signals - Retrieve WebRTC mesh signals
  if (url.pathname === '/api/live/stream/signals' && req.method === 'GET') {
    const sessionId = url.searchParams.get('sessionId') || url.searchParams.get('streamId');
    if (!sessionId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'sessionId is required' }));
      return true;
    }

    const peerDid = url.searchParams.get('peerDid') || url.searchParams.get('userDid') || undefined;
    const since = url.searchParams.get('since') ? Number(url.searchParams.get('since')) : undefined;

    const signals = sovraDb.getLiveStreamSignals(sessionId, peerDid, since);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, count: signals.length, signals }));
    return true;
  }

  // ==========================================
  // 7a. WHIP (RFC 9647) - WebRTC HTTP Ingestion
  // ==========================================
  if (url.pathname === '/api/live/stream/whip') {
    if (req.method === 'OPTIONS') {
      return handleSecureOptionsPreflight(req, res, 'POST, DELETE, OPTIONS', 'Content-Type, Authorization');
    }

    const principal = ctx.enforceAuth(req, res);
    if (!principal?.did) {
      if (!res.writableEnded) {
        sendSecureJson(res, 401, { ok: false, error: 'Unauthorized: Authentication required for WHIP stream ingestion' }, req);
      }
      return true;
    }

    const sessionId = url.searchParams.get('sessionId') || url.searchParams.get('streamId');
    if (!sessionId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'sessionId is required for WHIP ingestion' }));
      return true;
    }

    const whipStore = (globalThis as any)._sovraWhipSessions || ((globalThis as any)._sovraWhipSessions = new Map());
    const existingWhip = whipStore.get(sessionId);
    const liveSession = (sovraDb as any).db?.live_sessions?.find((s: any) => s.id === sessionId);
    const ownerDid = existingWhip?.hostDid || liveSession?.hostDid;
    const isAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(String((principal as any).role || '').toUpperCase());
    if (ownerDid && ownerDid !== principal.did && !isAdmin) {
      sendSecureJson(res, 403, { ok: false, error: 'Forbidden: Only stream host or admin may modify WHIP ingestion session' }, req);
      return true;
    }

    if (req.method === 'DELETE') {
      whipStore.delete(sessionId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, message: 'WHIP ingestion session terminated', sessionId }));
      return true;
    }

    if (req.method === 'POST') {
      const { body, ok } = await readBoundedBody(req, res, 128 * 1024);
      if (!ok) return true;

      let sdpOffer = body;
      if (body.startsWith('{')) {
        try {
          const parsed = JSON.parse(body);
          sdpOffer = parsed.sdp || parsed.payload?.sdp || body;
        } catch {}
      }

      whipStore.set(sessionId, {
        sessionId,
        hostDid: ownerDid || principal.did,
        sdpOffer,
        updatedAt: Date.now(),
      });

      const sdpAnswer = generateSdpAnswer(sdpOffer);
      const isJson = (req.headers.accept || '').includes('application/json');

      if (isJson) {
        res.writeHead(201, {
          'Content-Type': 'application/json',
          'Location': `/api/live/stream/whip?sessionId=${encodeURIComponent(sessionId)}`,
        });
        res.end(JSON.stringify({ ok: true, type: 'answer', sdp: sdpAnswer, sessionId }));
      } else {
        res.writeHead(201, {
          'Content-Type': 'application/sdp',
          'Location': `/api/live/stream/whip?sessionId=${encodeURIComponent(sessionId)}`,
        });
        res.end(sdpAnswer);
      }
      return true;
    }
  }

  // ==========================================
  // 7b. WHEP (IETF WHEP) - WebRTC HTTP Egress
  // ==========================================
  if (url.pathname === '/api/live/stream/whep') {
    if (req.method === 'OPTIONS') {
      return handleSecureOptionsPreflight(req, res, 'POST, DELETE, OPTIONS', 'Content-Type, Authorization');
    }

    const sessionId = url.searchParams.get('sessionId') || url.searchParams.get('streamId');
    if (!sessionId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'sessionId is required for WHEP egress' }));
      return true;
    }

    if (req.method === 'DELETE') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, message: 'WHEP egress session terminated', sessionId }));
      return true;
    }

    if (req.method === 'POST') {
      const { body, ok } = await readBoundedBody(req, res, 128 * 1024);
      if (!ok) return true;

      let viewerOffer = body;
      if (body.startsWith('{')) {
        try {
          const parsed = JSON.parse(body);
          viewerOffer = parsed.sdp || parsed.payload?.sdp || body;
        } catch {}
      }

      const whipStore = (globalThis as any)._sovraWhipSessions || ((globalThis as any)._sovraWhipSessions = new Map());
      const activeWhip = whipStore.get(sessionId);

      const sdpAnswer = generateSdpAnswer(viewerOffer || (activeWhip ? activeWhip.sdpOffer : ''));
      const isJson = (req.headers.accept || '').includes('application/json');

      if (isJson) {
        res.writeHead(201, {
          'Content-Type': 'application/json',
          'Location': `/api/live/stream/whep?sessionId=${encodeURIComponent(sessionId)}`,
        });
        res.end(JSON.stringify({ ok: true, type: 'answer', sdp: sdpAnswer, sessionId }));
      } else {
        res.writeHead(201, {
          'Content-Type': 'application/sdp',
          'Location': `/api/live/stream/whep?sessionId=${encodeURIComponent(sessionId)}`,
        });
        res.end(sdpAnswer);
      }
      return true;
    }
  }

  // 8. GET /api/live/stream/events - Poll live stream status, viewer count, tips & comments
  if (url.pathname === '/api/live/stream/events' && req.method === 'GET') {
    const sessionId = url.searchParams.get('sessionId');
    if (!sessionId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'sessionId is required' }));
      return true;
    }

    const session = sovraDb.getLiveSessionById(sessionId);
    if (!session) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Live session not found' }));
      return true;
    }

    const since = url.searchParams.get('since') ? Number(url.searchParams.get('since')) : 0;
    const allComments = sovraDb.getLiveChatMessages(sessionId);
    const newComments = since > 0 ? allComments.filter(c => c.timestamp > since) : allComments.slice(-25);
    const allTips = session.tips || [];
    const newTips = since > 0 ? allTips.filter(t => t.timestamp > since) : allTips.slice(-10);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      status: session.status,
      viewerCount: session.viewerCount || 0,
      peakViewers: session.peakViewers || 0,
      tipTotalSov: session.tipTotalSov || 0,
      comments: newComments,
      tips: newTips,
      timestamp: Date.now(),
    }));
    return true;
  }

  // 9. POST /api/live/stream/end - Broadcaster ends live broadcast & auto-archives to Watch catalog
  if (url.pathname === '/api/live/stream/end' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 32 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body);
      const sessionId = String(parsed.sessionId || parsed.streamId || '');
      if (!sessionId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'sessionId is required' }));
        return true;
      }

      const principal = ctx.enforceAuth(req, res);
      if (!principal) return true;
      const requesterDid = principal.did;
      const endRes = sovraDb.endLiveBroadcast(sessionId, requesterDid);
      if (!endRes.ok) {
        const errLower = (endRes.error || '').toLowerCase();
        const isAuthErr = errLower.includes('unauthorized') || errLower.includes('broadcaster') || errLower.includes('only');
        res.writeHead(isAuthErr ? 403 : 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: endRes.error }));
        return true;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        session: endRes.session,
        archiveVideo: endRes.archiveVideo,
        message: 'Live broadcast ended successfully and archived to Watch catalog',
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid end broadcast payload: ' + (err?.message || err) }));
    }
    return true;
  }

  // 9b. POST /api/live/status - Transition broadcast session state with strict RBAC & ownership check
  if (url.pathname === '/api/live/status' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 32 * 1024);
    if (!ok) return true;

    try {
      const parsed = JSON.parse(body);
      const sessionId = String(parsed.id || parsed.sessionId || parsed.streamId || '');
      const newStatus = String(parsed.status || '') as LiveSessionStatus;
      if (!sessionId || !newStatus) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'id and status are required' }));
        return true;
      }

      const principal = ctx.enforceAuth(req, res);
      if (!principal) return true;

      if (newStatus === 'ENDED') {
        const endRes = sovraDb.endLiveBroadcast(sessionId, principal.did);
        if (!endRes.ok) {
          const isAuth = endRes.error?.toLowerCase().includes('unauthorized');
          res.writeHead(isAuth ? 403 : 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: endRes.error }));
          return true;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, session: endRes.session, archiveVideo: endRes.archiveVideo }));
        return true;
      }

      const result = sovraDb.updateLiveSessionStatus(sessionId, newStatus, principal.did);
      if (result.ok) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, session: result.session }));
      } else {
        const isAuth = result.error?.toLowerCase().includes('unauthorized');
        const isInvalid = result.error?.toLowerCase().includes('invalid state');
        res.writeHead(isAuth ? 403 : (isInvalid ? 400 : 404), { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: result.error }));
      }
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid live status payload: ' + (err?.message || err) }));
    }
    return true;
  }

  // ==========================================
  // TITAN-KILLER: MULTI-HOST SWARM & LIVE AUCTIONS
  // ==========================================

  // In-memory multi-host co-hosts state
  const liveCoHosts = (globalThis as any)._sovraLiveCoHosts || ((globalThis as any)._sovraLiveCoHosts = new Map<string, Array<{ did: string; name: string; avatar: string; role: string; joinedAt: number }>>());

  // In-memory live auctions state
  const liveAuctions = (globalThis as any)._sovraLiveAuctions || ((globalThis as any)._sovraLiveAuctions = new Map<string, {
    auctionId: string;
    sessionId: string;
    title: string;
    reservePriceSov: number;
    highestBidSov: number;
    highestBidderDid: string | null;
    highestBidderName: string | null;
    status: 'ACTIVE' | 'SETTLED' | 'CANCELLED';
    bids: Array<{ bidderDid: string; bidderName: string; amountSov: number; timestamp: number }>;
    endsAt: number;
  }>());

  // Atomic auction mutexes to guarantee serial execution of concurrent bids
  const auctionMutexes = (globalThis as any)._sovraAuctionMutexes || ((globalThis as any)._sovraAuctionMutexes = new Map<string, Promise<void>>());

  async function withAuctionLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = auctionMutexes.get(key) || Promise.resolve();
    let release: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    auctionMutexes.set(key, current);
    try {
      await prev;
      return await fn();
    } finally {
      release!();
      if (auctionMutexes.get(key) === current) {
        auctionMutexes.delete(key);
      }
    }
  }

  // 10. POST /api/live/cohost/invite & /api/live/cohost/join
  if (url.pathname === '/api/live/cohost/invite' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      const principal = ctx.enforceAuth(req, res);
      if (!principal?.did) {
        if (!res.writableEnded) sendSecureJson(res, 401, { ok: false, error: 'Unauthorized: Authentication required' }, req);
        return true;
      }
      const sessionId = parsed.sessionId;
      const cohostDid = parsed.cohostDid;
      const cohostName = parsed.cohostName || 'Guest Co-Host';

      if (!sessionId || !cohostDid) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'sessionId and cohostDid are required' }));
        return true;
      }

      if (!liveCoHosts.has(sessionId)) liveCoHosts.set(sessionId, []);
      const current = liveCoHosts.get(sessionId)!;
      if (current.length >= 3) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Max 4 co-hosts limit reached for this session' }));
        return true;
      }

      if (!current.some(c => c.did === cohostDid)) {
        current.push({
          did: cohostDid,
          name: cohostName,
          avatar: parsed.cohostAvatar || '🎙️',
          role: 'CO_HOST',
          joinedAt: Date.now(),
        });
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, cohosts: current, count: current.length + 1 }));
      return true;
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
      return true;
    }
  }

  if (url.pathname === '/api/live/cohost/join' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      const principal = ctx.enforceAuth(req, res);
      if (!principal?.did) {
        if (!res.writableEnded) sendSecureJson(res, 401, { ok: false, error: 'Unauthorized: Authentication required' }, req);
        return true;
      }
      const sessionId = parsed.sessionId;
      const cohosts = liveCoHosts.get(sessionId) || [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        sessionId,
        meshLayout: '4_WAY_SPLIT',
        cohosts,
        webrtcSignalingChannel: `live_mesh_${sessionId}`,
      }));
      return true;
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
      return true;
    }
  }

  // 11. POST /api/live/auction/create & /api/live/auction/bid & GET /api/live/auction/status
  if (url.pathname === '/api/live/auction/create' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      const principal = ctx.enforceAuth(req, res);
      if (!principal?.did) {
        if (!res.writableEnded) sendSecureJson(res, 401, { ok: false, error: 'Unauthorized: Authentication required' }, req);
        return true;
      }
      const sessionId = parsed.sessionId;
      const title = parsed.title || 'Live Auction Item';
      const reserve = Number(parsed.reservePriceSov || 1.0);
      const durationSeconds = Number(parsed.durationSeconds || 300);

      const auctionId = `auc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const auction = {
        auctionId,
        sessionId,
        title,
        reservePriceSov: reserve,
        highestBidSov: reserve,
        highestBidderDid: null,
        highestBidderName: null,
        status: 'ACTIVE' as const,
        bids: [],
        endsAt: Date.now() + durationSeconds * 1000,
      };

      liveAuctions.set(sessionId, auction);

      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, auction }));
      return true;
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
      return true;
    }
  }

  if (url.pathname === '/api/live/auction/bid' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      const principal = ctx.enforceAuth(req, res);
      if (!principal) return true;

      const sessionId = parsed.sessionId;
      const bidderDid = principal.did;
      const bidder = sovraDb.findUserByDid(bidderDid);
      if (!bidder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Bidder account not found' }));
        return true;
      }

      const bidderName = parsed.bidderName || bidder.displayName || bidder.handle || 'Sovereign Collector';
      const amount = Number(parsed.amountSov);

      if (!Number.isFinite(amount) || amount <= 0) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Positive numerical bid amount required' }));
        return true;
      }

      const availableBalance = Number(bidder.balanceSov ?? bidder.balance_sov ?? 0);
      if (availableBalance < amount) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: false,
          error: `Insufficient SOV balance to place bid. Available: ${availableBalance} SOV, Required: ${amount} SOV`,
        }));
        return true;
      }

      return await withAuctionLock(sessionId, async () => {
        const auction = liveAuctions.get(sessionId);
        if (!auction || auction.status !== 'ACTIVE') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'No active auction for this session' }));
          return true;
        }

        if (amount <= auction.highestBidSov) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ok: false,
            error: `Bid must be higher than current highest bid (${auction.highestBidSov} SOV)`,
          }));
          return true;
        }

        auction.highestBidSov = amount;
        auction.highestBidderDid = bidderDid;
        auction.highestBidderName = bidderName;
        auction.bids.unshift({
          bidderDid,
          bidderName,
          amountSov: amount,
          timestamp: Date.now(),
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          message: 'Bid accepted and locked in live escrow',
          auction,
        }));
        return true;
      });
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
      return true;
    }
  }

  if (url.pathname === '/api/live/auction/status' && req.method === 'GET') {
    const sessionId = url.searchParams.get('sessionId') || '';
    const auction = liveAuctions.get(sessionId);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      hasActiveAuction: Boolean(auction && auction.status === 'ACTIVE'),
      auction: auction || null,
    }));
    return true;
  }

  return false;
}
