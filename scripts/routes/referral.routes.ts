/**
 * @file scripts/routes/referral.routes.ts
 * Viral Referral & Invite Engine for Sovra.
 *
 * Implements:
 * 1. Deterministic cryptographic referral code generation: SOV-<6_HEX_CHARS>.
 * 2. Anti-Sybil validation (self-referral prevention, duplicate device fingerprinting, single-claim rule).
 * 3. 2-Sided Economic Rewards: +50 SOV to Inviter, +25 SOV Welcome Bonus to Invitee.
 * 4. Deep-link generation & pre-crafted viral share copy for WhatsApp / Telegram.
 * 5. Real-time stats & referral history ledger.
 */

import http from 'node:http';
import { logger } from './observability.ts';
import crypto from 'node:crypto';
import { sovraDb } from '../database-engine.ts';
import { riskManagementEngine } from '../risk-management-engine.ts';
import { REFERRAL_RESERVE_POOL_ID, sovToUsov, usovToSovNumber } from '../core/monetary-policy.ts';
import { isStrictAuthRequired, hasAuthCredentials, enforceActorOwnership, sendSecureJson } from './route-security.ts';
import type { AuthenticatedPrincipal } from '../../packages/identity/dist/index.js';

export const REWARD_INVITER_SOV = 50.0;
export const REWARD_INVITEE_SOV = 25.0;

export interface ReferralRecord {
  id: string;
  inviterDid: string;
  inviterHandle: string;
  inviterRefCode: string;
  inviteeDid: string;
  inviteeHandle: string;
  inviteeDeviceId?: string;
  status: 'completed' | 'pending';
  inviterRewardSov: number;
  inviteeRewardSov: number;
  createdAt: number;
  completedAt: number;
}

export interface ReferralRouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  readBoundedBody: (req: http.IncomingMessage, res: http.ServerResponse, maxBytes: number) => Promise<{ body: string; ok: boolean }>;
  resolvePrincipal: (req: http.IncomingMessage) => AuthenticatedPrincipal | null;
  enforceAuth: (req: http.IncomingMessage, res: http.ServerResponse) => AuthenticatedPrincipal | null;
}

/**
 * Deterministically derives an eye-catching, uppercase 6-character referral code
 * from an Ed25519 DID.
 */
export function computeReferralCode(did: string): string {
  if (!did || did.trim().length === 0) return 'SOV-GENESIS';
  const clean = did.trim();
  const hash = crypto.createHash('sha256').update(clean).digest('hex');
  return `SOV-${hash.slice(0, 6).toUpperCase()}`;
}

/**
 * Finds an inviter user from sovraDb matching a referral code.
 */
export function findInviterByCode(code: string): any | null {
  const normalized = code.trim().toUpperCase();
  const dbAny = sovraDb as any;
  const users: any[] = (dbAny && dbAny.db && Array.isArray(dbAny.db.users)) ? dbAny.db.users : [];

  for (const u of users) {
    if (!u.did) continue;
    const computed = computeReferralCode(u.did);
    if (computed === normalized) return u;
    if (u.customReferralCode && u.customReferralCode.toUpperCase() === normalized) return u;
    if (u.handle && `SOV-${u.handle.replace('@', '').toUpperCase().slice(0, 6)}` === normalized) return u;
  }
  return null;
}

/**
 * Main HTTP Handler for Referral Routes.
 */
export async function handleReferralRoutes(ctx: ReferralRouteContext): Promise<boolean> {
  const { req, res, url, readBoundedBody, resolvePrincipal, enforceAuth } = ctx;

  // Ensure referrals collection exists in database
  const dbAny = sovraDb as any;
  if (dbAny && dbAny.db && !Array.isArray(dbAny.db.referrals)) {
    dbAny.db.referrals = [];
  }

  // ==========================================
  // 1. GET /api/referral/stats
  // ==========================================
  if (url.pathname === '/api/referral/stats' && req.method === 'GET') {
    const qDid = url.searchParams.get('did');
    const principal = ctx.resolvePrincipal(req);
    const targetDid = qDid || principal?.did || 'did:key:z6MkuV8SovraDefaultPeerKey1';

    const referralCode = computeReferralCode(targetDid);
    const host = req.headers.host || 'sovra.app';
    const protocol = host.includes('localhost') || host.includes('127.0.0.1') ? 'http' : 'https';
    const referralLink = `${protocol}://${host}/join?ref=${referralCode}`;

    const allReferrals: ReferralRecord[] = (dbAny.db && Array.isArray(dbAny.db.referrals)) ? dbAny.db.referrals : [];

    // Filter referrals where target user was the inviter
    const myInvites = allReferrals.filter(r => r.inviterDid === targetDid);
    const totalInvited = myInvites.length;
    const totalEarnedSov = myInvites.reduce((sum, r) => sum + (r.inviterRewardSov || 0), 0);

    // Check if target user was already an invitee
    const asInvitee = allReferrals.find(r => r.inviteeDid === targetDid);

    // Pre-crafted viral copy in Hinglish/English for instant WhatsApp/Telegram conversion
    const shareMessage = `🚀 Join me on Sovra - the private WhatsApp & YouTube alternative where you own your identity! Use my referral code *${referralCode}* to get 25 FREE SOV coins in your sovereign wallet: ${referralLink}`;

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      referralCode,
      referralLink,
      targetDid,
      stats: {
        totalInvited,
        totalEarnedSov,
        rewardPerInvite: REWARD_INVITER_SOV,
        welcomeBonus: REWARD_INVITEE_SOV,
        hasClaimedWelcomeBonus: !!asInvitee,
        claimedFromCode: asInvitee ? asInvitee.inviterRefCode : null,
      },
      invitedPeers: myInvites.map(r => ({
        id: r.id,
        inviteeHandle: r.inviteeHandle,
        rewardSov: r.inviterRewardSov,
        status: r.status,
        date: r.completedAt || r.createdAt,
      })),
      shareMessage,
    }));
    return true;
  }

  // ==========================================
  // 2. POST /api/referral/claim
  // ==========================================
  if (url.pathname === '/api/referral/claim' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 65536);
    if (!ok) return true;

    let payload: any = {};
    try {
      payload = JSON.parse(body);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Malformed JSON payload' }));
      return true;
    }

    const { referralCode, inviteeDid, inviteeHandle, deviceId } = payload;

    const principal = enforceAuth
      ? enforceAuth(req, res, payload)
      : (resolvePrincipal ? resolvePrincipal(req, payload) : null);
    if (!principal) {
      if (!res.writableEnded) {
        sendSecureJson(res, 401, { ok: false, error: 'Unauthorized: Authentication required to claim referral' }, req);
      }
      return true;
    }
    if (!enforceActorOwnership(res, principal, inviteeDid, req)) {
      return true;
    }

    if (!referralCode || typeof referralCode !== 'string' || referralCode.trim().length === 0) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Missing or invalid referralCode' }));
      return true;
    }

    const effectiveInviteeDid = principal.did || String(inviteeDid || '').trim();
    if (!effectiveInviteeDid) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Missing or invalid inviteeDid' }));
      return true;
    }

    const cleanCode = referralCode.trim().toUpperCase();
    const cleanInviteeDid = effectiveInviteeDid;
    const cleanInviteeHandle = (inviteeHandle && typeof inviteeHandle === 'string')
      ? inviteeHandle.trim()
      : `@peer_${cleanInviteeDid.slice(-6)}`;

    // Anti-Sybil Check 1: Self-referral prevention
    const inviteeSelfCode = computeReferralCode(cleanInviteeDid);
    if (cleanCode === inviteeSelfCode) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Anti-Sybil violation: You cannot claim your own referral code.' }));
      return true;
    }

    const allReferrals: ReferralRecord[] = dbAny.db.referrals;

    // Anti-Sybil Check 2: Single claim per invitee DID
    const existingClaim = allReferrals.find(r => r.inviteeDid === cleanInviteeDid);
    if (existingClaim) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: false,
        error: 'Welcome bonus already claimed for this identity.',
        claimedCode: existingClaim.inviterRefCode,
      }));
      return true;
    }

    // Anti-Sybil Check 3: Hardware Device deduplication (if deviceId provided)
    if (deviceId && typeof deviceId === 'string' && deviceId.trim().length > 0) {
      const cleanDeviceId = deviceId.trim();
      const existingDevice = allReferrals.find(r => r.inviteeDeviceId === cleanDeviceId);
      if (existingDevice) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: false,
          error: 'Anti-Sybil violation: This physical device has already redeemed a welcome grant.',
        }));
        return true;
      }
    }

    // Resolve inviter from database
    const inviter = findInviterByCode(cleanCode);
    if (!inviter) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: false,
        error: `Invalid referral code "${cleanCode}". No sovereign peer found with this code.`,
      }));
      return true;
    }

    // Anti-Sybil Check 4: Inviter cannot be the same DID as invitee
    if (inviter.did === cleanInviteeDid) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Anti-Sybil violation: Inviter and invitee identity cannot be identical.' }));
      return true;
    }

    // Risk Management Cap: Enforce daily referral subsidy budget & per-inviter daily velocity limit
    const referralGuard = riskManagementEngine.checkAndRecordReferralPayout(
      inviter.did,
      cleanInviteeDid,
      REWARD_INVITER_SOV + REWARD_INVITEE_SOV,
    );
    if (!referralGuard.allowed) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: false,
        error: referralGuard.reason || 'Referral reward budget exceeded',
        code: referralGuard.code,
      }));
      return true;
    }

    const now = Date.now();
    const claimId = `ref_${now}_${crypto.randomBytes(4).toString('hex')}`;
    const inviterUsov = sovToUsov(REWARD_INVITER_SOV.toFixed(6));
    const inviteeUsov = sovToUsov(REWARD_INVITEE_SOV.toFixed(6));

    // Atomic integer uSOV deduction from capped 'community_referral' reserve pool (zero unbacked minting!)
    const sqEng = dbAny.getSqliteEngine?.();
    const sqliteRaw = sqEng?.db;
    if (!sqEng || !sqliteRaw || typeof sqEng.debitReservePoolAtomic !== 'function') {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: false,
        code: 'ERR_LEDGER_UNAVAILABLE',
        error: 'Transactional SQLite reserve pool required for referral bonus disbursement.',
      }));
      return true;
    }

    let newInviteeBalance = usovToSovNumber(inviteeUsov);
    let inviterNewBalance = 0;
    // Ensure reserve pool tables exist before entering transaction
    if (typeof sqEng.getReservePool === 'function') sqEng.getReservePool(REFERRAL_RESERVE_POOL_ID);

    sqliteRaw.exec('BEGIN IMMEDIATE');
    try {
      const invDebit = sqEng.debitReservePoolAtomic({
        poolId: REFERRAL_RESERVE_POOL_ID,
        toDid: inviter.did,
        amountUsov: inviterUsov,
        txType: 'REFERRAL_REWARD_INVITER',
        txId: `tx_ref_inv_${claimId}`,
        displayName: inviter.displayName || inviter.handle || 'Inviter',
        inTransaction: true,
        nowMs: now,
      });
      if (!invDebit.ok) {
        sqliteRaw.exec('ROLLBACK');
        res.writeHead(invDebit.statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: invDebit.code, error: invDebit.error }));
        return true;
      }
      inviterNewBalance = invDebit.newBalanceSov ?? 0;

      const eeDebit = sqEng.debitReservePoolAtomic({
        poolId: REFERRAL_RESERVE_POOL_ID,
        toDid: cleanInviteeDid,
        amountUsov: inviteeUsov,
        txType: 'REFERRAL_REWARD_INVITEE',
        txId: `tx_ref_ee_${claimId}`,
        displayName: cleanInviteeHandle,
        inTransaction: true,
        nowMs: now,
      });
      if (!eeDebit.ok) {
        sqliteRaw.exec('ROLLBACK');
        res.writeHead(eeDebit.statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: eeDebit.code, error: eeDebit.error }));
        return true;
      }
      newInviteeBalance = eeDebit.newBalanceSov ?? newInviteeBalance;

      sqliteRaw.exec('COMMIT');
    } catch (err) {
      try { sqliteRaw.exec('ROLLBACK'); } catch {}
      logger.warn('[Referral] Atomic reserve debit failed', { error: (err as any)?.message || String(err) });
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Referral bonus disbursement failed atomically.' }));
      return true;
    }

    // Sync memory balances cleanly
    if (Array.isArray(dbAny.db.users)) {
      const memInv = dbAny.db.users.find((u: any) => u.did === inviter.did);
      if (memInv) memInv.balanceSov = inviterNewBalance;
      const memEe = dbAny.db.users.find((u: any) => u.did === cleanInviteeDid);
      if (memEe) memEe.balanceSov = newInviteeBalance;
    }

    // Record verified referral in ledger
    const newRecord: ReferralRecord = {
      id: claimId,
      inviterDid: inviter.did,
      inviterHandle: inviter.handle || '@sovereign_peer',
      inviterRefCode: cleanCode,
      inviteeDid: cleanInviteeDid,
      inviteeHandle: cleanInviteeHandle,
      inviteeDeviceId: deviceId ? String(deviceId).trim() : undefined,
      status: 'completed',
      inviterRewardSov: REWARD_INVITER_SOV,
      inviteeRewardSov: REWARD_INVITEE_SOV,
      createdAt: now,
      completedAt: now,
    };

    allReferrals.push(newRecord);
    sovraDb.save();

    try {
      sovraDb.logActivity(
        'REFERRAL_CLAIMED',
        cleanInviteeDid,
        cleanInviteeHandle,
        `Claimed referral code ${cleanCode} from ${inviter.handle}. Inviter earned +${REWARD_INVITER_SOV} SOV, Invitee received +${REWARD_INVITEE_SOV} SOV.`,
      );
    } catch (_) {}

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      claimId,
      message: `🎉 Success! You received +${REWARD_INVITEE_SOV} SOV welcome grant. ${inviter.handle} received +${REWARD_INVITER_SOV} SOV.`,
      inviterHandle: inviter.handle,
      inviterRewardSov: REWARD_INVITER_SOV,
      inviteeRewardSov: REWARD_INVITEE_SOV,
      newBalanceSov: newInviteeBalance,
    }));
    return true;
  }

  return false;
}
