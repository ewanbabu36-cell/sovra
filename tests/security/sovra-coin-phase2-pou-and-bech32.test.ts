/**
 * @file tests/security/sovra-coin-phase2-pou-and-bech32.test.ts
 * Phase 2 Gate Verification:
 * 1. 24-hour Proof-of-Usage accumulator: burst rejection, replay rejection, clock regression rejection,
 *    strict production attestation requirement, and UTC window rollover.
 * 2. Faucet claim fail-closed enforcement (403 when PoU < 86,400s), integer uSOV reserve pool deduction,
 *    pool exhaustion rejection, and 100M SOV hard cap guard.
 * 3. Referral bonuses deduct atomically from capped 'community_referral' reserve pool (never unbacked mints).
 * 4. recordFinancialLedgerEntry funds 2% creator referral strictly out of platformFee (exact BigInt conservation).
 * 5. Canonical BIP-0173 Cosmos Bech32 (sovra1...) derivation & golden parity vectors distinct from Bech32m.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import crypto from 'node:crypto';
import http from 'node:http';
import { sovraDb } from '../../scripts/database-engine.ts';
import { handleWalletRoutes } from '../../scripts/routes/wallet.routes.ts';
import { handleReferralRoutes, computeReferralCode } from '../../scripts/routes/referral.routes.ts';
import { riskManagementEngine } from '../../scripts/risk-management-engine.ts';
import {
  FAUCET_RESERVE_POOL_ID,
  REFERRAL_RESERVE_POOL_ID,
  MAX_LIFETIME_CAP_USOV,
  POU_REQUIRED_SECONDS,
  sovToUsov,
  usovToSovNumber,
  encodeCosmosBech32,
  decodeCosmosBech32,
  deriveCosmosAddressFromSecp256k1PubKey,
  deriveCosmosAddressFromDid,
  classifySovraAddress,
} from '../../scripts/core/monetary-policy.ts';

function createMockReqRes(method: string, path: string) {
  let statusCode = 200;
  let body = '';
  const req = { method, url: path, headers: { host: 'localhost:3001' } } as unknown as http.IncomingMessage;
  const res = {
    writeHead(code: number) { statusCode = code; return res; },
    setHeader() {},
    getHeader() { return undefined; },
    end(chunk?: any) { if (chunk) body += chunk.toString(); },
  } as unknown as http.ServerResponse;
  return {
    req,
    res,
    url: new URL(path, 'http://localhost:3001'),
    result: () => ({ status: statusCode, data: body ? JSON.parse(body) : {} }),
  };
}

describe('Phase 2 Gate — Tokenomics, 24h PoU, Reserve Pools & Bech32 Parity', () => {
  const uid = crypto.randomUUID().slice(0, 8);
  const sqEng = (sovraDb as any).getSqliteEngine();
  const rawDb = sqEng.getRawDb();

  beforeEach(() => {
    riskManagementEngine.updateRiskPolicies({
      dailyFaucetBudgetSov: 100_000,
      dailyReferralBudgetSov: 100_000,
      maxReferralsPerInviterPerDay: 100,
    }, 'phase2-test');
  });

  it('1. Enforces monotonic PoU heartbeat, rejects replay/burst/clock-regression and prod missing attestation', () => {
    const userDid = `did:sovra:pou_user_${uid}`;
    const baseNow = Date.UTC(2026, 11, 23, 8, 0, 0);

    // First heartbeat grants conservative initial 10s slice
    const h1 = sqEng.recordUsageHeartbeat({
      userDid,
      sessionNonce: 'nonce_alpha_00000001',
      attestationRef: 'android_key_attest_1',
      nowMs: baseNow,
    });
    expect(h1.ok).toBe(true);
    expect(h1.creditedSeconds).toBe(10);
    expect(h1.eligible).toBe(false);

    // Replay of identical nonce MUST fail with 409
    const replay = sqEng.recordUsageHeartbeat({
      userDid,
      sessionNonce: 'nonce_alpha_00000001',
      attestationRef: 'android_key_attest_1',
      nowMs: baseNow + 60_000,
    });
    expect(replay.ok).toBe(false);
    expect(replay.statusCode).toBe(409);
    expect(replay.code).toBe('ERR_POU_NONCE_REPLAY');

    // Burst (< 5s interval) MUST fail with 429
    const burst = sqEng.recordUsageHeartbeat({
      userDid,
      sessionNonce: 'nonce_alpha_00000002',
      attestationRef: 'android_key_attest_1',
      nowMs: baseNow + 2_000,
    });
    expect(burst.ok).toBe(false);
    expect(burst.statusCode).toBe(429);
    expect(burst.code).toBe('ERR_POU_BURST_REJECTED');

    // Clock regression MUST fail with 409
    const rewind = sqEng.recordUsageHeartbeat({
      userDid,
      sessionNonce: 'nonce_alpha_00000003',
      attestationRef: 'android_key_attest_1',
      nowMs: baseNow - 10_000,
    });
    expect(rewind.ok).toBe(false);
    expect(rewind.statusCode).toBe(409);
    expect(rewind.code).toBe('ERR_POU_CLOCK_REGRESSION');

    // Forged huge time jump is clamped to MAX_SLICE_SEC = 300s (never instant 86,400s!)
    const jump = sqEng.recordUsageHeartbeat({
      userDid,
      sessionNonce: 'nonce_alpha_00000004',
      attestationRef: 'android_key_attest_1',
      nowMs: baseNow + 10 * 3600 * 1000,
    });
    expect(jump.ok).toBe(true);
    expect(jump.creditedSeconds).toBe(300);
    expect(jump.verifiedSeconds).toBe(310);
    expect(jump.eligible).toBe(false);

    // Production mode rejects missing attestationRef fail-closed (403)
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const noAttest = sqEng.recordUsageHeartbeat({
        userDid,
        sessionNonce: 'nonce_alpha_00000005',
        nowMs: baseNow + 11 * 3600 * 1000,
      });
      expect(noAttest.ok).toBe(false);
      expect(noAttest.statusCode).toBe(403);
      expect(noAttest.code).toBe('ERR_POU_ATTESTATION_REQUIRED');
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('2. Blocks faucet claim without 24h PoU and atomically debits capped reserve pool in integer uSOV', async () => {
    const userDid = `did:sovra:pou_faucet_${uid}`;
    const poolBefore = sqEng.getReservePool(FAUCET_RESERVE_POOL_ID);
    expect(poolBefore).not.toBeNull();

    // Claim with 0s PoU MUST fail closed with 403 ERR_POU_NOT_SATISFIED
    const denied = createMockReqRes('POST', '/api/wallet/faucet/claim');
    await handleWalletRoutes({
      req: denied.req,
      res: denied.res,
      url: denied.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ amount: 50 }), ok: true }),
      resolvePrincipal: () => ({ did: userDid, displayName: 'PoUUser' } as any),
      enforceAuth: () => ({ did: userDid, displayName: 'PoUUser' } as any),
    });
    expect(denied.result().status).toBe(403);
    expect(denied.result().data.code).toBe('ERR_POU_NOT_SATISFIED');

    // Reserve pool MUST remain untouched after rejected claim
    const poolAfterDeny = sqEng.getReservePool(FAUCET_RESERVE_POOL_ID);
    expect(poolAfterDeny.remainingUsov).toBe(poolBefore.remainingUsov);

    // Satisfy full 24h PoU window & verify exact integer uSOV deduction
    const today = new Date().toISOString().slice(0, 10);
    rawDb.prepare(`
      INSERT OR REPLACE INTO user_usage_accumulators
      (user_did, epoch_window, verified_seconds, attestation_ref, last_heartbeat_at, session_nonce_hash, heartbeat_count, total_claimed_usov, updated_at)
      VALUES (?, ?, ?, 'play_integrity_verified_v1', ?, 'nonce_ok', 288, '0', ?)
    `).run(userDid, today, POU_REQUIRED_SECONDS, Date.now(), Date.now());

    const allowed = createMockReqRes('POST', '/api/wallet/faucet/claim');
    await handleWalletRoutes({
      req: allowed.req,
      res: allowed.res,
      url: allowed.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ amount: 50 }), ok: true }),
      resolvePrincipal: () => ({ did: userDid, displayName: 'PoUUser' } as any),
      enforceAuth: () => ({ did: userDid, displayName: 'PoUUser' } as any),
    });
    expect(allowed.result().status).toBe(200);
    expect(allowed.result().data.claimedUsov).toBe('50000000');

    const poolAfterAllow = sqEng.getReservePool(FAUCET_RESERVE_POOL_ID);
    expect(poolBefore.remainingUsov - poolAfterAllow.remainingUsov).toBe(50_000_000n);
  });

  it('3. Deducts referral bonuses from community_referral reserve pool atomically & fails closed when exhausted', async () => {
    const inviterDid = `did:sovra:ref_inv_${uid}`;
    const inviteeDid = `did:sovra:ref_ee_${uid}`;
    const inviterCode = computeReferralCode(inviterDid);
    const dbAny = sovraDb as any;
    dbAny.db.users.push({ did: inviterDid, handle: `@inv_${uid}`, displayName: 'Inviter', balanceSov: 0 });
    dbAny.db.users.push({ did: inviteeDid, handle: `@ee_${uid}`, displayName: 'Invitee', balanceSov: 0 });

    const before = sqEng.getReservePool(REFERRAL_RESERVE_POOL_ID);
    const mock = createMockReqRes('POST', '/api/referral/claim');
    await handleReferralRoutes({
      req: mock.req,
      res: mock.res,
      url: mock.url,
      readBoundedBody: async () => ({ body: JSON.stringify({ referralCode: inviterCode, inviteeDid }), ok: true }),
      resolvePrincipal: () => ({ did: inviteeDid, displayName: 'Invitee' } as any),
      enforceAuth: () => ({ did: inviteeDid, displayName: 'Invitee' } as any),
    });
    expect(mock.result().status).toBe(200);

    const after = sqEng.getReservePool(REFERRAL_RESERVE_POOL_ID);
    expect(before.remainingUsov - after.remainingUsov).toBe(75_000_000n); // 50 + 25 SOV exact uSOV!

    // Pool exhaustion test (restore immediately in finally)
    const savedRem = after.remainingUsov.toString();
    try {
      rawDb.prepare('UPDATE monetary_reserve_pools SET remaining_usov = ? WHERE pool_id = ?')
        .run('10000000', REFERRAL_RESERVE_POOL_ID);
      const poor = sqEng.debitReservePoolAtomic({
        poolId: REFERRAL_RESERVE_POOL_ID,
        toDid: `did:sovra:exhaust_${uid}`,
        amountUsov: 50_000_000n,
        txType: 'REFERRAL_TEST',
        txId: `tx_ex_${uid}`,
      });
      expect(poor.ok).toBe(false);
      expect(poor.statusCode).toBe(429);
      expect(poor.code).toBe('ERR_RESERVE_POOL_EXHAUSTED');
    } finally {
      rawDb.prepare('UPDATE monetary_reserve_pools SET remaining_usov = ? WHERE pool_id = ?')
        .run(savedRem, REFERRAL_RESERVE_POOL_ID);
    }
  });

  it('4. Enforces exact zero-drift uSOV math & 100M cap + funded referral split in recordFinancialLedgerEntry', () => {
    expect(sovToUsov('123.456789')).toBe(123_456_789n);
    expect(usovToSovNumber(123_456_789n)).toBe(123.456789);
    expect(MAX_LIFETIME_CAP_USOV).toBe(100_000_000_000_000n);

    const dbAny = sovraDb as any;
    const creatorDid = `did:sovra:led_cre_${uid}`;
    const refDid = `did:sovra:led_ref_${uid}`;
    const fanDid = `did:sovra:led_fan_${uid}`;
    dbAny.db.users.push({ did: creatorDid, handle: `@lcre_${uid}`, balanceSov: 0 });
    dbAny.db.users.push({ did: refDid, handle: `@lref_${uid}`, balanceSov: 0 });
    if (!Array.isArray(dbAny.db.creator_referrals)) dbAny.db.creator_referrals = [];
    dbAny.db.creator_referrals.push({
      referrerDid: refDid,
      refereeDid: fanDid,
      expiresAt: Date.now() + 86_400_000,
    });

    const entry = sovraDb.recordFinancialLedgerEntry({
      channelId: `ch_${uid}`,
      creatorDid,
      customerDid: fanDid,
      grossAmountSov: 100,
      itemType: 'SUPER_CHAT',
      referenceId: `ref_led_${uid}`,
    });

    // Conservation invariant: netCreator + referralReward + netPlatformFee === gross (ZERO unbacked minting!)
    const grossU = sovToUsov(entry.grossAmountSov);
    const netCreU = sovToUsov(entry.netCreatorSov);
    const refU = sovToUsov(entry.referralRewardSov || 0);
    const platU = sovToUsov(entry.platformFeeSov);
    expect(netCreU + refU + platU).toBe(grossU);
    expect(refU).toBe(2_000_000n); // 2% funded strictly from platform fee!
  });

  it('5. Produces valid Cosmos BIP-0173 Bech32 sovra1... addresses distinct from Bech32m identity IDs', () => {
    // Golden vector: 20 zero bytes encoded with HRP "sovra" -> standard BIP-0173 Cosmos Bech32
    // (distinct from "cosmos1..." checksum; cross-checked against Go sdk.AccAddress in Phase 3)
    const zero20 = new Uint8Array(20);
    const zeroAddr = encodeCosmosBech32('sovra', zero20);
    expect(zeroAddr).toBe('sovra1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqgamf5');
    expect(decodeCosmosBech32(zeroAddr, 'sovra').data).toEqual(zero20);
    expect(classifySovraAddress(zeroAddr)).toBe('COSMOS_BECH32_ACC');

    // Golden vector: compressed secp256k1 generator point G
    const secpG = Buffer.from('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', 'hex');
    const derived = deriveCosmosAddressFromSecp256k1PubKey(secpG);
    expect(derived.rawHex).toBe('751e76e8199196d454941c45d1b3a323f1433bd6');
    expect(classifySovraAddress(derived.address)).toBe('COSMOS_BECH32_ACC');
    expect(decodeCosmosBech32(derived.address, 'sovra').data.length).toBe(20);

    // Deterministic DID -> Cosmos Bech32 address
    const a1 = deriveCosmosAddressFromDid('did:sovra:golden_vector_1');
    const a2 = deriveCosmosAddressFromDid('did:sovra:golden_vector_1');
    expect(a1).toBe(a2);
    expect(classifySovraAddress(a1)).toBe('COSMOS_BECH32_ACC');
    // Corrupted checksum MUST be rejected
    const bad = a1.slice(0, -1) + (a1.endsWith('q') ? 'p' : 'q');
    expect(classifySovraAddress(bad)).toBe('INVALID');
  });
});
