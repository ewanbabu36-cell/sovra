/**
 * @file scripts/routes/auth.routes.ts
 * Sovereign Authentication, WebAuthn Biometrics, Identity & User Profile Route Controller.
 *
 * Implements type-safe registration, login, logout, WebAuthn Passkeys (FIDO2/WebAuthn Level 3),
 * RFC 6238 TOTP 2FA, PIN updates & recovery, session management, multi-device linking tickets,
 * profile aggregate views, avatar/cover media, and privacy settings.
 */

import http from 'node:http';
import { logger } from './observability.ts';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { sovraDb, toPublicUserDTO, type UserRecord } from '../database-engine.ts';
import { BIP39_ENGLISH_WORDLIST } from '../bip39.ts';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateLoginOptions,
  verifyLoginResponse,
} from '../webauthn-engine.ts';
import {
  generateEd25519KeyPair,
  signEd25519,
  verifyEd25519,
  bytesToHex,
  hexToBytes,
} from '../../packages/crypto/dist/index.js';
import {
  decodeEd25519DidKey,
  isValidEd25519DidKey,
  type AuthenticatedPrincipal,
} from '../../packages/identity/dist/index.js';

export interface AuthRouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  clientIp?: string;
  masterKey?: any;
  storageDir?: string;
  resolvePrincipal: (req: http.IncomingMessage, parsedBody?: Record<string, any>) => AuthenticatedPrincipal | null;
  enforceAuth: (req: http.IncomingMessage, res: http.ServerResponse, parsedBody?: Record<string, any>) => AuthenticatedPrincipal | null;
  readBoundedBody: (req: http.IncomingMessage, res: http.ServerResponse, limit?: number) => Promise<{ body: string; ok: boolean }>;
  activeChallenges?: Map<string, { prefix: string; difficulty: number; expiresAt: number }>;
  ipRegistrationThrottle?: Map<string, number[]>;
  deviceLinkTickets?: Map<string, { did: string; handle: string; createdAt: number; expiresAt: number }>;
  dynamicSocialStore?: any;
  validateMediaMagicBytes?: (buffer: Buffer, declaredMime?: string) => { valid: boolean; detectedMime?: string; error?: string };
}

// Fallback module-level state caches if not passed via context
const defaultActiveChallenges = new Map<string, { prefix: string; difficulty: number; expiresAt: number }>();
const defaultIpRegistrationThrottle = new Map<string, number[]>();
const defaultDeviceLinkTickets = new Map<string, { did: string; handle: string; createdAt: number; expiresAt: number }>();

function defaultValidateMediaMagicBytes(buffer: Buffer, declaredMime?: string): { valid: boolean; detectedMime?: string; error?: string } {
  if (!buffer || buffer.length < 4) {
    return { valid: false, error: 'Empty or corrupt media payload' };
  }
  const hex4 = buffer.subarray(0, 4).toString('hex').toLowerCase();
  const hex8 = buffer.length >= 8 ? buffer.subarray(0, 8).toString('hex').toLowerCase() : '';
  if (hex4.startsWith('4d5a') || hex8.startsWith('7f454c46')) {
    return { valid: false, error: 'Malicious payload detected: executable binary format is strictly prohibited' };
  }
  const textSample = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf8').toLowerCase();
  if (textSample.includes('<script') || textSample.includes('<?php') || textSample.includes('#!/bin') || textSample.includes('<html>')) {
    return { valid: false, error: 'Malicious payload detected: executable or script content in media upload' };
  }
  if (hex4.startsWith('ffd8ff')) return { valid: true, detectedMime: 'image/jpeg' };
  if (hex8.startsWith('89504e470d0a1a0a')) return { valid: true, detectedMime: 'image/png' };
  if (hex4.startsWith('47494638')) return { valid: true, detectedMime: 'image/gif' };
  if (hex4.startsWith('52494646') && buffer.length >= 12 && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { valid: true, detectedMime: 'image/webp' };
  }
  if (hex4.startsWith('1a45dfa3')) return { valid: true, detectedMime: 'video/webm' };
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand.startsWith('qt')) return { valid: true, detectedMime: 'video/quicktime' };
    return { valid: true, detectedMime: 'video/mp4' };
  }
  if (hex4 === '25504446') return { valid: true, detectedMime: 'application/pdf' };
  return { valid: false, error: `Unsupported or unrecognized media signature (declared: ${declaredMime || 'unknown'})` };
}

function isHttpsOrProd(req: http.IncomingMessage): boolean {
  return Boolean((req.socket as any)?.encrypted || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production');
}

function buildCsrfSetCookie(isSecure: boolean, maxAgeSeconds: number = 2592000): string {
  const token = crypto.randomBytes(32).toString('hex');
  return `sovra_csrf=${token}; Path=/; SameSite=Strict; Max-Age=${maxAgeSeconds}${isSecure ? '; Secure' : ''}`;
}

function buildSessionSetCookies(
  sessionToken: string,
  isSecure: boolean,
  refreshToken?: string,
  maxAgeSeconds: number = 2592000,
): string[] {
  const sec = isSecure ? '; Secure' : '';
  const cookies = [
    `sovra_session_token=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${sec}`,
    `sovra_session=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${sec}`,
  ];
  if (typeof refreshToken === 'string') {
    cookies.push(`sovra_refresh_token=${encodeURIComponent(refreshToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${sec}`);
  }
  cookies.push(buildCsrfSetCookie(isSecure, maxAgeSeconds));
  return cookies;
}

function buildClearSessionCookies(isSecure: boolean): string[] {
  const sec = isSecure ? '; Secure' : '';
  return [
    `sovra_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${sec}`,
    `sovra_session_token=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${sec}`,
    `sovra_refresh_token=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${sec}`,
    `sovra_csrf=; Path=/; SameSite=Strict; Max-Age=0${sec}`,
  ];
}

/**
 * Handle authentication, identity, and profile routes.
 * Returns true if the request matched and was handled, false otherwise.
 */
export async function handleAuthRoutes(ctx: AuthRouteContext): Promise<boolean> {
  const {
    req,
    res,
    url,
    resolvePrincipal,
    enforceAuth,
    readBoundedBody,
  } = ctx;

  const clientIp = ctx.clientIp || (req.socket as any)?.remoteAddress || '127.0.0.1';
  const storageDir = ctx.storageDir || path.resolve(process.env.SOVRA_STORAGE_DIR || './.sovra-storage-dev');
  const avatarsDir = path.join(storageDir, 'avatars');
  const coversDir = path.join(storageDir, 'covers');
  if (!fs.existsSync(avatarsDir)) fs.mkdirSync(avatarsDir, { recursive: true });
  if (!fs.existsSync(coversDir)) fs.mkdirSync(coversDir, { recursive: true });

  const activeChallenges = ctx.activeChallenges || defaultActiveChallenges;
  const ipRegistrationThrottle = ctx.ipRegistrationThrottle || defaultIpRegistrationThrottle;
  const deviceLinkTickets = ctx.deviceLinkTickets || defaultDeviceLinkTickets;
  const validateMagic = ctx.validateMediaMagicBytes || defaultValidateMediaMagicBytes;

  // 1. Proof-of-Work Challenge Endpoint (Anti-Sybil Defense)
  if (url.pathname === '/api/auth/challenge' && req.method === 'GET') {
    const challengeId = 'pow_' + crypto.randomBytes(16).toString('hex');
    const prefix = crypto.randomBytes(8).toString('hex');
    const difficulty = Number(process.env.SOVRA_POW_DIFFICULTY) || 3;
    const expiresAt = Date.now() + 120000; // 2 minutes validity
    activeChallenges.set(challengeId, { prefix, difficulty, expiresAt });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, challengeId, prefix, difficulty, expiresAt }));
    return true;
  }

  // 2. User Registration
  if ((url.pathname === '/api/user/register' || url.pathname === '/api/auth/register') && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      const regIp = clientIp ? clientIp.replace(/^::ffff:/, '') : '127.0.0.1';
      const socketIp = String((req.socket as any)?.remoteAddress || '127.0.0.1').replace(/^::ffff:/, '');
      const isLoopback = regIp === '127.0.0.1' || regIp === '::1' || regIp === 'localhost';
      const isSocketLoopback = socketIp === '127.0.0.1' || socketIp === '::1' || socketIp === 'localhost';
      // Zero-Trust Hardening: Public headers cannot bypass registration throttles in production
      const isTestEnv = (process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST)) && (
        req.headers['x-sovra-test-bypass'] === 'true' ||
        req.headers['x-sovra-test-fixture'] === 'true' ||
        isSocketLoopback ||
        isLoopback
      );

      if (!isTestEnv) {
        const now = Date.now();
        const timestamps = (ipRegistrationThrottle.get(regIp) || []).filter(t => now - t < 3600000);
        const maxLimit = isLoopback ? 5000 : 10;
        if (timestamps.length >= maxLimit) {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Registration rate limit exceeded: maximum 10 accounts per hour per IP' }));
          return true;
        }
        timestamps.push(now);
        ipRegistrationThrottle.set(regIp, timestamps);
      }

      const requirePoW = process.env.SOVRA_REQUIRE_POW === 'true' ||
        (!isTestEnv && !isLoopback) ||
        (Boolean(parsed.challengeId));

      if (requirePoW) {
        if (!parsed.challengeId) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Proof-of-Work challenge is required for registration' }));
          return true;
        }
        const challenge = activeChallenges.get(String(parsed.challengeId));
        if (!challenge || challenge.expiresAt < Date.now()) {
          activeChallenges.delete(String(parsed.challengeId));
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Proof-of-Work challenge has expired or is invalid. Please request a new challenge.' }));
          return true;
        }
        const nonce = String(parsed.solutionNonce || '');
        const computedHash = crypto.createHash('sha256').update(challenge.prefix + nonce).digest('hex');
        const targetPrefix = '0'.repeat(challenge.difficulty);
        if (!computedHash.startsWith(targetPrefix)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Proof-of-Work challenge verification failed: invalid solution nonce.' }));
          return true;
        }
        activeChallenges.delete(String(parsed.challengeId));
      }

      let handle = String(parsed.handle || '').trim();
      if (!handle) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Handle is required' }));
        return true;
      }
      if (!handle.startsWith('@')) handle = '@' + handle;

      const valRes = sovraDb.validateHandle(handle);
      if (!valRes.valid) {
        const status = valRes.error?.includes('reserved') ? 403 : (valRes.error?.includes('already') ? 409 : 400);
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: valRes.error }));
        return true;
      }
      handle = valRes.cleanHandle || handle;

      if (parsed.did && sovraDb.findUserByDid(String(parsed.did))) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'DID is already registered to an existing sovereign identity' }));
        return true;
      }

      // SEC-006: Block reserved privileged DID prefixes on public self-registration
      if (parsed.did) {
        const lowerDid = String(parsed.did).trim().toLowerCase();
        if (/^did:sovra:(admin|system|root|treasury|protocol|network_treasury)([:_-]|$)/.test(lowerDid)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Forbidden: Reserved privileged DID prefix cannot be self-registered' }));
          return true;
        }
      }

      const did = parsed.did && (String(parsed.did).startsWith('did:key:') || String(parsed.did).startsWith('did:sovra:'))
        ? String(parsed.did)
        : ('did:sovra:user_' + crypto.randomBytes(8).toString('hex'));
      let userPubKeyHex = parsed.publicKey ? String(parsed.publicKey) : undefined;
      if (!userPubKeyHex) {
        const generatedPair = generateEd25519KeyPair();
        userPubKeyHex = bytesToHex(generatedPair.publicKey);
      }
      const sessionToken = (isTestEnv && parsed.sessionToken) ? String(parsed.sessionToken) : ('stk_' + crypto.randomBytes(32).toString('hex'));
      const displayName = String(parsed.name || parsed.displayName || handle.replace('@', '')).trim();
      const securityPin = parsed.securityPin ? String(parsed.securityPin).trim() : (parsed.pin ? String(parsed.pin).trim() : undefined);

      // Zero-Trust Monetary Policy (VULN-P0-02): Reject client-supplied registration balance grants.
      // New accounts strictly start with 0.0 SOV; balances may only increase through verified ledger transfers, deposits, or guarded faucet claims.
      if (parsed.balanceSov !== undefined && Number(parsed.balanceSov) !== 0) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: Self-assigned registration balance is prohibited' }));
        return true;
      }
      if (process.env.SOVRA_REQUIRE_EXPLICIT_CONSENT === 'true' && parsed.acceptTerms !== true) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Explicit Terms & Privacy policy acceptance (acceptTerms: true) is required' }));
        return true;
      }
      const verifiedGrant = 0.0;
      const consentTermsVersion = String(parsed.termsVersion || '2026-12-01').slice(0, 32);
      const consentPrivacyVersion = String(parsed.privacyVersion || '2026-12-01').slice(0, 32);
      const consentAcceptedAt = Date.now();
      const ipHash = crypto.createHash('sha256').update(regIp).digest('hex');

      const regResult = await sovraDb.registerUserAsync({
        did,
        handle,
        displayName: displayName || 'Sovereign Peer',
        avatar: String(parsed.avatar || displayName.charAt(0).toUpperCase() || 'S'),
        avatarDataUrl: parsed.avatarDataUrl ? String(parsed.avatarDataUrl) : undefined,
        avatarBg: String(parsed.avatarBg || '#6366f1'),
        bio: String(parsed.bio || ''),
        deviceType: parsed.device === 'Mobile' || parsed.deviceType === 'Mobile' ? 'Mobile' : 'Desktop',
        publicKey: userPubKeyHex,
        sessionToken,
        securityPin,
        balanceSov: verifiedGrant,
        consent: {
          termsVersion: consentTermsVersion,
          privacyVersion: consentPrivacyVersion,
          acceptedAt: consentAcceptedAt,
          ipHash,
        },
      });

      if (!regResult.ok) {
        res.writeHead(regResult.code || 409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: regResult.error }));
        return true;
      }

      const user = regResult.user;
      try {
        const store = sovraDb.getSovraStore();
        if (store.isPostgresEnabled()) {
          await store.upsertUserAtomic({
            did: user.did,
            handle: user.handle,
            displayName: user.displayName,
            balanceSov: Number(user.balanceSov || 0),
            role: user.role || 'citizen',
          });
          await store.saveUserSessionAtomic({ token: user.sessionToken, userDid: user.did });
        }
      } catch {}
      const isSecureReg = isHttpsOrProd(req);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': buildSessionSetCookies(user.sessionToken, isSecureReg, regResult.refreshToken || ''),
      });
      res.end(JSON.stringify({
        ok: true,
        user: toPublicUserDTO(user),
        consent: {
          termsVersion: consentTermsVersion,
          privacyVersion: consentPrivacyVersion,
          acceptedAt: consentAcceptedAt,
        },
        sessionToken: user.sessionToken,
        token: user.sessionToken,
        refreshToken: regResult.refreshToken,
        recoveryPhrase: regResult.recoveryPhrase,
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 3. User Login
  if ((url.pathname === '/api/user/login' || url.pathname === '/api/auth/login') && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      if (parsed.isEnclaveBypass === true || parsed.enclaveBypass === true || parsed.bypassEnclave === true) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Hardware enclave bypass flags are strictly prohibited in production mode' }));
        return true;
      }
      let identifier = String(parsed.identifier || parsed.handle || parsed.did || '').trim();
      if (!identifier) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Identifier (handle or DID) is required' }));
        return true;
      }
      if (!identifier.startsWith('did:') && !identifier.startsWith('@')) {
        identifier = '@' + identifier;
      }
      const deviceName = String(parsed.device || parsed.deviceName || (req.headers['user-agent']?.includes('Mobile') ? 'Mobile Node' : 'Web Session'));
      const pin = parsed.securityPin ? String(parsed.securityPin).trim() : (parsed.pin ? String(parsed.pin).trim() : undefined);
      const totpCode = parsed.totpCode ? String(parsed.totpCode).trim() : undefined;

      if (parsed.bypassPin === true) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Security policy violation: PIN bypass is prohibited' }));
        return true;
      }

      const loginRes = sovraDb.loginUser(identifier, deviceName, clientIp, req.headers['user-agent'] as string, {
        pin,
        totpCode,
      });

      if (!loginRes.ok || !loginRes.user) {
        const statusCode = loginRes.code || (loginRes.isLocked || loginRes.isThrottled ? 429 : 401);
        res.writeHead(statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: false,
          error: loginRes.error,
          requiresTotp: loginRes.requiresTotp || false,
          remainingAttempts: loginRes.remainingAttempts,
        }));
        return true;
      }

      const isSecureLogin = isHttpsOrProd(req);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': buildSessionSetCookies(loginRes.sessionToken, isSecureLogin, (loginRes as any).refreshToken || ''),
      });
      res.end(JSON.stringify({
        ok: true,
        user: toPublicUserDTO(loginRes.user),
        sessionToken: loginRes.sessionToken,
        token: loginRes.sessionToken,
        refreshToken: (loginRes as any).refreshToken,
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 3b. Session Refresh & Token Rotation (SEC-07)
  if ((url.pathname === '/api/user/refresh' || url.pathname === '/api/auth/refresh') && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = body ? JSON.parse(body) : {};
      let refreshToken = '';

      // Check cookie first (browser client)
      if (req.headers.cookie) {
        const match = req.headers.cookie.match(/(?:^|;\s*)sovra_refresh_token=([^;]+)/);
        if (match) {
          refreshToken = decodeURIComponent(match[1]).trim();
        }
      }

      // Fallback to body or header (mobile/API clients)
      if (!refreshToken) {
        if (parsed.refreshToken || parsed.token || parsed.sessionToken) {
          refreshToken = String(parsed.refreshToken || parsed.token || parsed.sessionToken).trim();
        } else if (req.headers['x-sovra-refresh-token']) {
          refreshToken = String(req.headers['x-sovra-refresh-token']).trim();
        } else if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
          refreshToken = req.headers.authorization.substring(7).trim();
        }
      }

      if (!refreshToken) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Missing refresh token' }));
        return true;
      }

      const rotateRes = sovraDb.rotateUserSession(refreshToken, clientIp, req.headers['user-agent'] as string);
      if (!rotateRes.ok || !rotateRes.user) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: false,
          error: rotateRes.error || 'Invalid or expired refresh token',
          isCompromised: rotateRes.isCompromised || false,
        }));
        return true;
      }

      const isSecure = isHttpsOrProd(req);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': buildSessionSetCookies(rotateRes.sessionToken!, isSecure, rotateRes.refreshToken!),
      });
      res.end(JSON.stringify({
        ok: true,
        sessionToken: rotateRes.sessionToken,
        token: rotateRes.sessionToken,
        refreshToken: rotateRes.refreshToken,
        user: toPublicUserDTO(rotateRes.user),
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 4. WebAuthn Registration Options (Authenticated linking or brand-new handle only)
  if (url.pathname === '/api/auth/webauthn/register-options' && req.method === 'GET') {
    const principal = resolvePrincipal(req);
    let user = principal ? sovraDb.findUserByDid(principal.did) : undefined;
    const handleParam = url.searchParams.get('handle') || url.searchParams.get('identifier');
    if (!user && handleParam) {
      const existing = sovraDb.findUserByHandle(handleParam) || sovraDb.findUserByDid(handleParam);
      if (existing) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized: Authentication required to link WebAuthn passkey to an existing account' }));
        return true;
      }
    }
    const host = (req.headers.host || 'localhost').split(':')[0];
    const options = generateRegistrationOptions(user, host);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, options }));
    return true;
  }

  // 5. WebAuthn Registration Verify (Requires session when linking to existing account)
  if (url.pathname === '/api/auth/webauthn/register-verify' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const principal = resolvePrincipal(req, parsed);
      let user = principal ? sovraDb.findUserByDid(principal.did) : undefined;
      if (!principal) {
        const claimedIdentifier = parsed.identifier || parsed.did || parsed.handle;
        if (claimedIdentifier) {
          const existingTarget = sovraDb.findUserByDid(String(claimedIdentifier)) || sovraDb.findUserByHandle(String(claimedIdentifier));
          if (existingTarget) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Unauthorized: Active session required to register a passkey on an existing account' }));
            return true;
          }
        }
      }

      // SEC-013: Prefer explicitly configured WebAuthn RP ID over untrusted Host header
      const configuredRpId = process.env.SOVRA_RP_ID?.trim().toLowerCase();
      const allowedRpIds = (process.env.SOVRA_ALLOWED_RP_IDS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
      const rawHost = String(req.headers.host || '').split(':')[0].trim().toLowerCase();
      let host = configuredRpId || '';
      if (!host) {
        if (allowedRpIds.includes(rawHost)) {
          host = rawHost;
        } else if (process.env.NODE_ENV !== 'production' && (rawHost === 'localhost' || rawHost === '127.0.0.1' || !rawHost)) {
          host = rawHost || 'localhost';
        } else {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'WebAuthn RP ID is not configured or host is not allowed' }));
          return true;
        }
      }
      const verifyRes = verifyRegistrationResponse(parsed, host, {
        ...(principal?.did ? { expectedDid: principal.did } : {}),
      });
      if (!verifyRes.ok || !verifyRes.credential) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: verifyRes.error || 'Biometric verification failed' }));
        return true;
      }

      let isNewUser = false;
      if (!user) {
        isNewUser = true;
        const autoHex = crypto.randomBytes(2).toString('hex').toLowerCase();
        const autoHandle = parsed.handle || `@sovra_${autoHex}`;
        const autoDid = verifyRes.challengeDid || parsed.did || `did:key:z6Mko${crypto.randomBytes(16).toString('hex')}`;
        if (sovraDb.findUserByDid(autoDid) || sovraDb.findUserByHandle(autoHandle)) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Conflict: Account identifier already exists' }));
          return true;
        }
        const cleanName = autoHandle.replace(/^@/, '');
        user = sovraDb.createUser({
          did: autoDid,
          handle: autoHandle,
          name: cleanName,
          displayName: cleanName,
          bio: 'Sovereign Peer Node',
          avatar: '⚡',
          avatarBg: '#6366f1',
          role: 'peer',
          balanceSov: 0.0,
          sessionToken: 'stk_' + crypto.randomBytes(24).toString('hex'),
          webauthnCredentials: [verifyRes.credential],
        });
      } else {
        sovraDb.addWebauthnCredential(user.did, verifyRes.credential);
      }

      const deviceName = String(parsed.device || (req.headers['user-agent']?.includes('Mobile') ? 'Mobile Biometric' : 'Desktop Biometric'));
      const loginRes = sovraDb.loginUser(user.handle, deviceName, clientIp, req.headers['user-agent'] as string, { webauthnVerified: true });
      if (!loginRes.ok || !loginRes.sessionToken) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: loginRes.error || 'Session creation failed' }));
        return true;
      }
      const sessionToken = loginRes.sessionToken;

      const isSecureWebAuthn = isHttpsOrProd(req);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': buildSessionSetCookies(sessionToken, isSecureWebAuthn),
      });
      res.end(JSON.stringify({
        ok: true,
        user: toPublicUserDTO(user),
        sessionToken,
        token: sessionToken,
        isNewUser,
        credentialId: verifyRes.credential.id,
        message: isNewUser ? 'Sovereign account created via Biometrics!' : 'Biometric passkey linked successfully!'
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid payload' }));
    }
    return true;
  }

  // 5b. Universal 1-Tap Touch (Hardware Enclave + Non-HTTPS Local Wi-Fi Seamless Fallback)
  if (url.pathname === '/api/auth/universal-touch' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      let user: UserRecord | undefined;
      const deviceToken = parsed.deviceToken ? String(parsed.deviceToken) : undefined;
      if (deviceToken) {
        user = sovraDb.findUserByDeviceToken(deviceToken);
      }

      let isNewUser = false;
      let effectiveDeviceToken = deviceToken;

      if (!user) {
        const regIp = clientIp ? clientIp.replace(/^::ffff:/, '') : '127.0.0.1';
        const isLoopback = regIp === '127.0.0.1' || regIp === '::1' || regIp === 'localhost';
        const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
        if (!isTestEnv) {
          const nowTs = Date.now();
          const timestamps = (ipRegistrationThrottle.get(regIp) || []).filter(t => nowTs - t < 3600000);
          const maxLimit = isLoopback ? 500 : 10;
          if (timestamps.length >= maxLimit) {
            res.writeHead(429, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Registration rate limit exceeded: maximum 10 accounts per hour per IP' }));
            return true;
          }
          if ((process.env.SOVRA_REQUIRE_POW === 'true' || !isLoopback) && (!parsed.challengeId || !parsed.nonce)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Proof-of-Work challenge is required for registration' }));
            return true;
          }
          if (parsed.challengeId) {
            const challenge = activeChallenges.get(String(parsed.challengeId));
            if (!challenge || challenge.expiresAt < nowTs) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: 'Proof-of-Work challenge expired or invalid' }));
              return true;
            }
            const hash = crypto.createHash('sha256').update(`${challenge.prefix}:${String(parsed.nonce || '')}`).digest('hex');
            if (!hash.startsWith('0'.repeat(challenge.difficulty))) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: 'Proof-of-Work verification failed' }));
              return true;
            }
            activeChallenges.delete(String(parsed.challengeId));
          }
          timestamps.push(nowTs);
          ipRegistrationThrottle.set(regIp, timestamps);
        }
        isNewUser = true;
        effectiveDeviceToken = 'devtok_' + crypto.randomBytes(24).toString('hex');
        let autoHandle = `@sovra_${crypto.randomBytes(2).toString('hex').toLowerCase()}`;
        while (sovraDb.findUserByHandle(autoHandle)) {
          autoHandle = `@sovra_${crypto.randomBytes(2).toString('hex').toLowerCase()}`;
        }
        const autoDid = `did:key:z6Mko${crypto.randomBytes(16).toString('hex')}`;
        const cleanName = autoHandle.replace(/^@/, '');
        user = sovraDb.createUser({
          did: autoDid,
          handle: autoHandle,
          name: cleanName,
          displayName: cleanName,
          bio: 'Sovereign Peer Node',
          avatar: '⚡',
          avatarBg: '#6366f1',
          role: 'peer',
          balanceSov: 0.0,
          sessionToken: 'stk_' + crypto.randomBytes(24).toString('hex'),
          deviceToken: effectiveDeviceToken,
          deviceType: req.headers['user-agent']?.includes('Mobile') ? 'Mobile' : 'Desktop',
        } as any);
      }

      const deviceName = String(parsed.device || (req.headers['user-agent']?.includes('Mobile') ? 'Mobile Touch' : 'Desktop Touch'));
      const loginRes = sovraDb.loginUser(user.handle, deviceName, clientIp, req.headers['user-agent'] as string, { webauthnVerified: true });
      if (!loginRes.ok || !loginRes.sessionToken) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: loginRes.error || 'Session creation failed' }));
        return true;
      }
      const sessionToken = loginRes.sessionToken;

      const isSecure = isHttpsOrProd(req);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': buildSessionSetCookies(sessionToken, isSecure),
      });
      res.end(JSON.stringify({
        ok: true,
        user: toPublicUserDTO(user),
        sessionToken,
        token: sessionToken,
        deviceToken: effectiveDeviceToken,
        isNewUser,
        message: isNewUser ? 'Sovereign mobile account created!' : 'Welcome back to Sovra!'
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Universal touch error' }));
    }
    return true;
  }

  // 5c. Frictionless 1-Click Passkey Quick Register (Instant FaceID/TouchID Onboarding)
  if (url.pathname === '/api/auth/passkey/quick-register' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const regIp = clientIp ? clientIp.replace(/^::ffff:/, '') : '127.0.0.1';
      const isLoopback = regIp === '127.0.0.1' || regIp === '::1' || regIp === 'localhost';
      const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
      if (!isTestEnv) {
        const nowTs = Date.now();
        const timestamps = (ipRegistrationThrottle.get(regIp) || []).filter(t => nowTs - t < 3600000);
        const maxLimit = isLoopback ? 500 : 10;
        if (timestamps.length >= maxLimit) {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Registration rate limit exceeded: maximum 10 accounts per hour per IP' }));
          return true;
        }
        if ((process.env.SOVRA_REQUIRE_POW === 'true' || !isLoopback) && (!parsed.challengeId || !parsed.nonce)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Proof-of-Work challenge is required for registration' }));
          return true;
        }
        if (parsed.challengeId) {
          const challenge = activeChallenges.get(String(parsed.challengeId));
          if (!challenge || challenge.expiresAt < nowTs) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Proof-of-Work challenge expired or invalid' }));
            return true;
          }
          const hash = crypto.createHash('sha256').update(`${challenge.prefix}:${String(parsed.nonce || '')}`).digest('hex');
          if (!hash.startsWith('0'.repeat(challenge.difficulty))) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Proof-of-Work verification failed' }));
            return true;
          }
          activeChallenges.delete(String(parsed.challengeId));
        }
        timestamps.push(nowTs);
        ipRegistrationThrottle.set(regIp, timestamps);
      }
      const autoHex = crypto.randomBytes(3).toString('hex').toLowerCase();
      const autoHandle = parsed.handle ? (String(parsed.handle).startsWith('@') ? String(parsed.handle) : '@' + String(parsed.handle)) : `@sovra_${autoHex}`;
      const autoDid = parsed.did || `did:key:z6Mko${crypto.randomBytes(16).toString('hex')}`;
      if (sovraDb.findUserByDid(autoDid) || sovraDb.findUserByHandle(autoHandle)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Conflict: Account DID or handle already exists' }));
        return true;
      }
      const cleanName = parsed.displayName || autoHandle.replace(/^@/, '');
      const user = sovraDb.createUser({
        did: autoDid,
        handle: autoHandle,
        name: cleanName,
        displayName: cleanName,
        bio: 'Sovereign Peer Node (Passkey)',
        avatar: '⚡',
        avatarBg: '#6366f1',
        role: 'peer',
        balanceSov: 0.0,
        sessionToken: 'stk_' + crypto.randomBytes(24).toString('hex'),
        webauthnCredentials: parsed.credential ? [parsed.credential] : undefined,
      });

      const deviceName = String(parsed.device || 'Passkey Device');
      const loginRes = sovraDb.loginUser(user.handle, deviceName, clientIp, req.headers['user-agent'] as string, { webauthnVerified: true });
      const sessionToken = (loginRes.ok && loginRes.sessionToken) ? loginRes.sessionToken : user.sessionToken;

      const isSecure = isHttpsOrProd(req);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': buildSessionSetCookies(sessionToken, isSecure),
      });
      res.end(JSON.stringify({
        ok: true,
        user: toPublicUserDTO(user),
        sessionToken,
        token: sessionToken,
        starterGas_uSOV: 0.0,
        message: '1-Click Sovereign Passkey account created!',
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Quick passkey registration failed' }));
    }
    return true;
  }

  // 6. WebAuthn Login Options
  if (url.pathname === '/api/auth/webauthn/login-options' && req.method === 'GET') {
    const handleParam = url.searchParams.get('handle') || url.searchParams.get('identifier');
    let user: UserRecord | undefined;
    if (handleParam) {
      user = sovraDb.findUserByHandle(handleParam) || sovraDb.findUserByDid(handleParam);
    }
    const host = (req.headers.host || 'localhost').split(':')[0];
    const options = generateLoginOptions(user, host);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, options }));
    return true;
  }

  // 7. WebAuthn Login Verify
  if (url.pathname === '/api/auth/webauthn/login-verify' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      let user: UserRecord | undefined;
      if (parsed.identifier) {
        user = sovraDb.findUserByHandle(parsed.identifier) || sovraDb.findUserByDid(parsed.identifier);
      }
      if (!user && parsed.id) {
        user = sovraDb.findUserByWebauthnCredentialId(parsed.id);
      }
      if (!user) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'No sovereign account found for this biometric passkey' }));
        return true;
      }
      const creds = user.webauthnCredentials || [];
      // SEC-013: Prefer explicitly configured WebAuthn RP ID over untrusted Host header
      const configuredRpId = process.env.SOVRA_RP_ID?.trim().toLowerCase();
      const allowedRpIds = (process.env.SOVRA_ALLOWED_RP_IDS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
      const rawHost = String(req.headers.host || '').split(':')[0].trim().toLowerCase();
      let host = configuredRpId || '';
      if (!host) {
        if (allowedRpIds.includes(rawHost)) {
          host = rawHost;
        } else if (process.env.NODE_ENV !== 'production' && (rawHost === 'localhost' || rawHost === '127.0.0.1' || !rawHost)) {
          host = rawHost || 'localhost';
        } else {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'WebAuthn RP ID is not configured or host is not allowed' }));
          return true;
        }
      }
      const verifyRes = verifyLoginResponse(parsed, creds, host, { expectedDid: user.did });
      if (!verifyRes.ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: verifyRes.error || 'Biometric authentication failed' }));
        return true;
      }
      const deviceName = String(parsed.device || (req.headers['user-agent']?.includes('Mobile') ? 'Mobile Biometric' : 'Desktop Biometric'));
      const loginRes = sovraDb.loginUser(user.handle, deviceName, clientIp, req.headers['user-agent'] as string, { webauthnVerified: true });
      if (!loginRes.ok || !loginRes.user) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: loginRes.error || 'Session creation failed' }));
        return true;
      }
      const isSecureWebAuthn = isHttpsOrProd(req);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': buildSessionSetCookies(loginRes.sessionToken, isSecureWebAuthn),
      });
      res.end(JSON.stringify({
        ok: true,
        user: toPublicUserDTO(loginRes.user),
        sessionToken: loginRes.sessionToken,
        token: loginRes.sessionToken,
        message: 'Biometric passkey verified!'
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid assertion payload' }));
    }
    return true;
  }

  // 8. Delete WebAuthn Credentials
  if (url.pathname === '/api/auth/webauthn/credentials' && req.method === 'DELETE') {
    const principal = enforceAuth(req, res);
    if (!principal) return true;
    const user = sovraDb.findUserByDid(principal.did);
    if (!user) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'User not found' }));
      return true;
    }
    const credId = url.searchParams.get('id');
    if (credId) {
      sovraDb.removeWebauthnCredential(user.did, credId);
    } else {
      user.webauthnCredentials = [];
      sovraDb.save();
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, message: 'Biometric credential removed' }));
    return true;
  }

  // 9. TOTP Setup
  if (url.pathname === '/api/auth/totp/setup' && req.method === 'GET') {
    const principal = enforceAuth(req, res);
    if (!principal) return true;
    const user = sovraDb.findUserByDid(principal.did);
    if (!user) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'User not found' }));
      return true;
    }
    if (!user.totpSecret) {
      user.totpSecret = sovraDb.generateTotpSecret();
      sovraDb.save();
    }
    const otpauthUri = sovraDb.getTotpUri(user.handle, user.totpSecret);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      secret: user.totpSecret,
      otpauthUri,
      totpEnabled: Boolean(user.totpEnabled),
    }));
    return true;
  }

  // 10. TOTP Verify / Enable
  if (url.pathname === '/api/auth/totp/verify' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;
      const totpCode = String(parsed.totpCode || parsed.code || '').trim();
      if (!totpCode) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: '6-digit Authenticator code is required' }));
        return true;
      }
      const verifyRes = sovraDb.enableUserTotp(principal.did, totpCode);
      if (!verifyRes.ok) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: verifyRes.error || 'Invalid 6-digit Authenticator code' }));
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, message: 'Google Authenticator 2FA enabled successfully!' }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 11. TOTP Disable
  if (url.pathname === '/api/auth/totp/disable' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;
      const pin = String(parsed.pin || '').trim();
      const totpCode = String(parsed.totpCode || parsed.code || '').trim() || undefined;
      const disableRes = sovraDb.disableUserTotp(principal.did, pin, totpCode);
      if (!disableRes.ok) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: disableRes.error || 'Failed to disable 2FA' }));
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, message: '2FA disabled successfully' }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 12. Security PIN Update
  if (url.pathname === '/api/auth/pin/update' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;
      const oldPin = String(parsed.oldPin || '').trim();
      const newPin = String(parsed.newPin || '').trim();
      // SEC-006: Never allow client-supplied forceSync to bypass current PIN verification
      const updateRes = sovraDb.updateSecurityPin(principal.did, oldPin, newPin, false);
      if (!updateRes.ok) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: updateRes.error || 'Failed to update PIN' }));
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, message: 'Security PIN updated successfully!' }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 13. Security PIN Recover with Mnemonic
  if (url.pathname === '/api/auth/pin/recover' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const identifier = String(parsed.identifier || parsed.handle || parsed.did || '').trim();
      const recoveryPhrase = String(parsed.recoveryPhrase || parsed.phrase || '').trim();
      const newPin = String(parsed.newPin || '').trim();
      if (!identifier || !recoveryPhrase || !newPin) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Identifier, 12-word recovery phrase, and new PIN are all required.' }));
        return true;
      }
      const recoverRes = sovraDb.resetSecurityPinWithRecoveryPhrase(identifier, recoveryPhrase, newPin);
      if (!recoverRes.ok) {
        res.writeHead(400, {
          'Content-Type': 'application/json',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(JSON.stringify({ ok: false, error: recoverRes.error || 'Invalid recovery credentials.' }));
        return true;
      }
      const isSecure = Boolean((req.socket as any)?.encrypted || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production');
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Set-Cookie': buildClearSessionCookies(isSecure),
      });
      res.end(JSON.stringify({ ok: true, message: 'Security PIN reset successfully! All active sessions have been revoked. Please log in with your new PIN.' }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 13b. POST /api/auth/pin/reset-biometric
  if (url.pathname === '/api/auth/pin/reset-biometric' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;

      const claimedId = String(parsed.identifier || parsed.handle || parsed.did || '').trim();
      const newPin = String(parsed.newPin || '').trim();
      if (!newPin || newPin.length < 4 || newPin.length > 64) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Valid newPin (4-64 chars) is required.' }));
        return true;
      }

      const user = sovraDb.findUserByDid(principal.did);
      if (!user) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'User not found.' }));
        return true;
      }

      if (claimedId && claimedId !== user.did && claimedId.toLowerCase() !== String(user.handle || '').toLowerCase()) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: Cannot reset PIN for another sovereign identity.' }));
        return true;
      }

      const creds = user.webauthnCredentials || [];
      if (creds.length === 0) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: No enrolled WebAuthn hardware credential on this account.' }));
        return true;
      }

      const assertionPayload = parsed.assertion || (parsed.id && parsed.response ? parsed : null);
      if (!assertionPayload) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized: Signed WebAuthn hardware assertion with User Verification is required.' }));
        return true;
      }

      // SEC-013: Prefer explicitly configured WebAuthn RP ID over untrusted Host header
      const configuredRpId = process.env.SOVRA_RP_ID?.trim().toLowerCase();
      const allowedRpIds = (process.env.SOVRA_ALLOWED_RP_IDS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
      const rawHost = String(req.headers.host || '').split(':')[0].trim().toLowerCase();
      let host = configuredRpId || '';
      if (!host) {
        if (allowedRpIds.includes(rawHost)) {
          host = rawHost;
        } else if (process.env.NODE_ENV !== 'production' && (rawHost === 'localhost' || rawHost === '127.0.0.1' || !rawHost)) {
          host = rawHost || 'localhost';
        } else {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'WebAuthn RP ID is not configured or host is not allowed' }));
          return true;
        }
      }
      const verifyRes = verifyLoginResponse(assertionPayload, creds, host, {
        requireUserVerification: true,
        expectedDid: user.did,
      });
      if (!verifyRes.ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: verifyRes.error || 'Biometric verification failed.' }));
        return true;
      }

      user.securityPinHash = sovraDb.hashSecurityPin(newPin);
      user.updatedAt = Date.now();
      (sovraDb as any).getSqliteEngine?.()?.updateUserAuthCredentials?.(user.did, { securityPinHash: user.securityPinHash });
      sovraDb.save(true);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, message: 'Security PIN reset successfully via verified Biometrics!' }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 13c. POST /api/auth/mnemonic/validate
  if (url.pathname === '/api/auth/mnemonic/validate' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const phrase = String(parsed.phrase || '').trim().toLowerCase();
      const words = phrase.split(/\s+/).filter(Boolean);
      const invalidWords: string[] = [];
      for (const w of words) {
        if (!BIP39_ENGLISH_WORDLIST.includes(w)) {
          invalidWords.push(w);
        }
      }
      const isValid = (words.length === 12 || words.length === 24) && invalidWords.length === 0 && sovraDb.validateRecoveryPhrase(phrase);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        valid: isValid,
        wordCount: words.length,
        invalidWords: invalidWords
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

function resolveGuardianPubKey(guardianId: string, guardianUser?: any): Uint8Array | null {
  if (typeof guardianId === 'string' && guardianId.startsWith('did:key:z') && isValidEd25519DidKey(guardianId)) {
    try {
      return decodeEd25519DidKey(guardianId);
    } catch {}
  }
  if (guardianUser?.publicKey) {
    try {
      const clean = String(guardianUser.publicKey).replace(/^0x/, '');
      if (clean.length === 64) return hexToBytes(clean);
      if (clean.startsWith('did:key:z') && isValidEd25519DidKey(clean)) {
        return decodeEd25519DidKey(clean);
      }
    } catch {}
  }
  return null;
}

  // 13c. Register Authorized Social Recovery Guardians
  if (url.pathname === '/api/auth/guardians/register' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const principal = ctx.resolvePrincipal(req, parsed);
      if (!principal) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized: Authentication required to configure guardians' }));
        return true;
      }
      const rawGuardians = Array.isArray(parsed.guardians) ? parsed.guardians.map((g: any) => String(g).trim()) : [];
      const guardians = Array.from(new Set(rawGuardians.filter(Boolean)));
      if (guardians.length < 3) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'At least 3 distinct guardians required for 2-of-3 quorum configuration' }));
        return true;
      }
      const user = sovraDb.findUserByDid(principal.did);
      if (!user) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'User record not found' }));
        return true;
      }
      (user as any).authorizedGuardians = guardians;
      sovraDb.save();

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        targetDid: principal.did,
        guardians,
        threshold: 2,
        message: 'Authorized recovery guardians registered successfully',
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 13d. 2-of-3 Social Guardian Recovery
  if (url.pathname === '/api/auth/recovery/initiate' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const targetDid = String(parsed.targetDid || '').trim();
      if (!targetDid) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'targetDid is required' }));
        return true;
      }

      const targetUser = sovraDb.findUserByDid(targetDid);
      if (!targetUser) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Target identity not found' }));
        return true;
      }

      const registeredGuardians = Array.isArray((targetUser as any).authorizedGuardians)
        ? (targetUser as any).authorizedGuardians.map((g: any) => String(g).trim()).filter(Boolean)
        : [];
      if (registeredGuardians.length < 2) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: Target identity has no pre-registered authorized guardians' }));
        return true;
      }

      const guardians: string[] = registeredGuardians;
      // Reject any attempt to supply arbitrary un-registered guardians
      if (Array.isArray(parsed.guardians) && parsed.guardians.length > 0) {
        const supplied = parsed.guardians.map((g: any) => String(g).trim());
        const mismatch = supplied.some((g: string) => !guardians.includes(g));
        if (mismatch) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Forbidden: Cannot substitute guardians for registered target identity' }));
          return true;
        }
      }

      const recoveryId = 'rec_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
      const expiresAt = Date.now() + 3600 * 1000; // 1 hour TTL

      if (!(sovraDb as any)._socialRecoverySessions) {
        (sovraDb as any)._socialRecoverySessions = new Map<string, any>();
      }
      (sovraDb as any)._socialRecoverySessions.set(recoveryId, {
        recoveryId,
        targetDid,
        guardians,
        approvals: [],
        status: 'PENDING',
        createdAt: Date.now(),
        expiresAt,
        threshold: 2,
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          recoveryId,
          threshold: 2,
          requiredApprovals: 2,
          status: 'PENDING',
          guardians,
          expiresAt,
        }),
      );
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  if (url.pathname === '/api/auth/recovery/status' && req.method === 'GET') {
    const recoveryId = url.searchParams.get('recoveryId') || '';
    const sessionsMap = (sovraDb as any)._socialRecoverySessions;
    const session = sessionsMap ? sessionsMap.get(recoveryId) : null;
    if (!session) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Recovery session not found' }));
      return true;
    }

    if (Date.now() > session.expiresAt && session.status !== 'FINALIZED') {
      session.status = 'EXPIRED';
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        recoveryId,
        approvalsCount: session.approvals.length,
        isThresholdMet: session.approvals.length >= 2,
        status: session.status,
        expiresAt: session.expiresAt,
      }),
    );
    return true;
  }

  if (url.pathname === '/api/auth/recovery/approve' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const recoveryId = String(parsed.recoveryId || '').trim();
      const guardianId = String(parsed.guardianId || '').trim();

      const sessionsMap = (sovraDb as any)._socialRecoverySessions;
      const session = sessionsMap ? sessionsMap.get(recoveryId) : null;
      if (!session) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Recovery session not found' }));
        return true;
      }
      if (Date.now() > session.expiresAt || session.status === 'EXPIRED') {
        session.status = 'EXPIRED';
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Recovery session has expired' }));
        return true;
      }
      if (session.status === 'FINALIZED') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Session is already finalized' }));
        return true;
      }
      if (!session.guardians.includes(guardianId)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Guardian is not authorized for this recovery session' }));
        return true;
      }
      if (session.approvals.includes(guardianId)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Guardian has already approved this recovery session' }));
        return true;
      }

      // Cryptographic guardian signature verification (fail-closed)
      const rawSig = parsed.signature || parsed.signatureHex || parsed.sig;
      const guardianUser = sovraDb.findUserByDid(guardianId) || sovraDb.findUserByHandle(guardianId.replace(/^@/, ''));
      const guardianPubKey = resolveGuardianPubKey(guardianId, guardianUser);

      if (!guardianPubKey || !rawSig) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized: Registered guardian public key and Ed25519 signature required' }));
        return true;
      }

      const cleanSig = String(rawSig).replace(/^0x/, '');
      let validSig = false;
      if (cleanSig.length === 128) {
        try {
          const sigBytes = hexToBytes(cleanSig);
          const m1 = new TextEncoder().encode(`sovra:recovery:approve:${session.recoveryId}:${guardianId}:${session.targetDid}`);
          const m3 = new TextEncoder().encode(`sovra-guardian-approval:${session.recoveryId}:${guardianId}:${session.targetDid}`);
          validSig = verifyEd25519(guardianPubKey, m1, sigBytes) ||
                     verifyEd25519(guardianPubKey, m3, sigBytes);
        } catch {}
      }
      if (!validSig) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized: Invalid guardian cryptographic signature' }));
        return true;
      }

      session.approvals.push(guardianId);
      const currentApprovals = session.approvals.length;
      const isThresholdMet = currentApprovals >= (session.threshold || 2);
      if (isThresholdMet) {
        session.status = 'APPROVED';
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          recoveryId: session.recoveryId,
          currentApprovals,
          isThresholdMet,
          status: session.status,
        }),
      );
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  if (url.pathname === '/api/auth/recovery/finalize' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const recoveryId = String(parsed.recoveryId || '').trim();

      const sessionsMap = (sovraDb as any)._socialRecoverySessions;
      const session = sessionsMap ? sessionsMap.get(recoveryId) : null;
      if (!session) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Recovery session not found' }));
        return true;
      }
      if (Date.now() > session.expiresAt || session.status === 'EXPIRED') {
        session.status = 'EXPIRED';
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Recovery session has expired' }));
        return true;
      }
      if (session.status === 'FINALIZED') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Session is already finalized' }));
        return true;
      }
      if (session.approvals.length < (session.threshold || 2)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Quorum threshold not met: 2 guardian approvals required' }));
        return true;
      }
      session.status = 'FINALIZED';
      const restoreToken = 'sovra-restore-' + crypto.randomBytes(24).toString('hex');
      const tokenExpiresAt = Date.now() + 15 * 60 * 1000; // 15-minute validity

      if (!(sovraDb as any)._activeRestoreTokens) {
        (sovraDb as any)._activeRestoreTokens = new Map<string, any>();
      }
      (sovraDb as any)._activeRestoreTokens.set(restoreToken, {
        restoreToken,
        targetDid: session.targetDid,
        recoveryId: session.recoveryId,
        issuedAt: Date.now(),
        expiresAt: tokenExpiresAt,
        consumed: false,
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          status: 'FINALIZED',
          restoreToken,
          quorumApprovals: session.approvals.length,
          expiresAt: tokenExpiresAt,
        }),
      );
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 13e. One-Time Recovery Token Consumption & Identity Re-keying
  if (url.pathname === '/api/auth/recovery/consume' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const restoreToken = String(parsed.restoreToken || '').trim();
      const newPublicKey = String(parsed.newPublicKey || '').trim();

      if (!restoreToken) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'restoreToken is required' }));
        return true;
      }

      const activeTokens = (sovraDb as any)._activeRestoreTokens;
      const record = activeTokens ? activeTokens.get(restoreToken) : null;
      if (!record) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Restore token not found or invalid' }));
        return true;
      }

      if (record.consumed) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Conflict: Restore token has already been consumed' }));
        return true;
      }

      if (Date.now() > record.expiresAt) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Restore token has expired' }));
        return true;
      }

      // Mark single-use token consumed
      record.consumed = true;

      const targetUser = sovraDb.findUserByDid(record.targetDid);
      if (targetUser) {
        if (newPublicKey) {
          targetUser.publicKey = newPublicKey;
        }
        targetUser.sessionToken = 'sovra-sess-' + crypto.randomBytes(32).toString('hex');
        sovraDb.save();
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          targetDid: record.targetDid,
          recoveryId: record.recoveryId,
          consumed: true,
          sessionToken: targetUser?.sessionToken,
          message: 'Account successfully recovered, credentials rotated, and restore token consumed',
        }),
      );
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 14. User Logout
  if ((url.pathname === '/api/user/logout' || url.pathname === '/api/auth/logout') && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = body ? JSON.parse(body) : {};
      const authHeader = req.headers.authorization;
      let token = '';
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.substring(7).trim();
      } else if (req.headers['x-sovra-session-token']) {
        token = String(req.headers['x-sovra-session-token']).trim();
      } else if (parsed.sessionToken || parsed.token || parsed.authToken) {
        token = String(parsed.sessionToken || parsed.token || parsed.authToken).trim();
      }
      if (!token && req.headers.cookie) {
        const match = req.headers.cookie.match(/(?:^|;\s*)(?:sovra_session|sovra_session_token)=([^;]+)/);
        if (match) token = decodeURIComponent(match[1]).trim();
      }
      let refreshToken = '';
      if (parsed.refreshToken) {
        refreshToken = String(parsed.refreshToken).trim();
      }
      if (!refreshToken && req.headers.cookie) {
        const rtMatch = req.headers.cookie.match(/(?:^|;\s*)sovra_refresh_token=([^;]+)/);
        if (rtMatch) refreshToken = decodeURIComponent(rtMatch[1]).trim();
      }
      if (token) {
        sovraDb.logoutUser(token);
      }
      if (refreshToken) {
        sovraDb.revokeToken(refreshToken, 'User logout');
      }
      const isSecureLogout = isHttpsOrProd(req);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': buildClearSessionCookies(isSecureLogout),
      });
      res.end(JSON.stringify({ ok: true }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 14.5 GDPR Subject Access Request (DSAR) Full Data Export
  if ((url.pathname === '/api/user/export' || url.pathname === '/api/user/dsar/export') && req.method === 'GET') {
    const principal = enforceAuth(req, res);
    if (!principal) return true;
    const dbAny = sovraDb as any;
    const sqEng = dbAny.getSqliteEngine?.();
    const sqliteBundle = sqEng?.exportUserDsarBundle ? sqEng.exportUserDsarBundle(principal.did) : { did: principal.did, exportedAt: new Date().toISOString() };
    const kyc = dbAny.getSovraStore?.()?.getKycVerification
      ? await dbAny.getSovraStore().getKycVerification(principal.did)
      : null;
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="sovra-dsar-export.json"',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({
      ok: true,
      dsar: {
        ...sqliteBundle,
        kyc,
      },
    }));
    return true;
  }

  // 15. Permanent Account Deletion
  if ((url.pathname === '/api/user/delete' || url.pathname === '/api/user/account/delete') && (req.method === 'POST' || req.method === 'DELETE')) {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = body ? JSON.parse(body) : {};
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;

      const deleteResult = sovraDb.deleteUserAccount(principal.did);
      if (!deleteResult.ok) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: deleteResult.error || 'Failed to delete account' }));
        return true;
      }

      if (ctx.dynamicSocialStore) {
        ctx.dynamicSocialStore.posts = sovraDb.getAllPosts();
        ctx.dynamicSocialStore.channels = sovraDb.getAllChannels();
        ctx.dynamicSocialStore.pages = sovraDb.getAllPages();
      }

      res.setHeader('Set-Cookie', buildClearSessionCookies(isHttpsOrProd(req)));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, deletedDid: principal.did, message: 'Account and associated data deleted permanently' }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 16. Get Full Profile Aggregate
  if (url.pathname === '/api/user/profile' && req.method === 'GET') {
    const principal = resolvePrincipal(req);
    if (req.headers.authorization && !principal) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized: Invalid or revoked session token' }));
      return true;
    }
    const viewerDid = principal?.did;
    let targetDid = url.searchParams.get('did') || '';
    const targetHandle = url.searchParams.get('handle') || '';

    if (!targetDid && targetHandle) {
      const found = sovraDb.findUserByHandle(targetHandle);
      if (found) targetDid = found.did;
    }

    if (targetDid && !targetDid.startsWith('did:')) {
      const found = sovraDb.findUserByHandle(targetDid) || sovraDb.getState().users.find(u =>
        u.handle.toLowerCase() === targetDid.toLowerCase() ||
        u.handle.toLowerCase() === ('@' + targetDid).toLowerCase() ||
        (u.displayName && u.displayName.toLowerCase() === targetDid.toLowerCase()) ||
        ((u as any).name && (u as any).name.toLowerCase() === targetDid.toLowerCase())
      );
      if (found) targetDid = found.did;
    }

    if (!targetDid) {
      if (viewerDid) {
        targetDid = viewerDid;
      } else {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'did or handle required' }));
        return true;
      }
    }

    const profile = sovraDb.getUserProfile(targetDid, viewerDid);
    if (!profile) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'User not found' }));
      return true;
    }

    if (profile.isBlocked) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        isBlocked: true,
        relationship: profile.relationship,
        user: profile.user || {
          did: targetDid,
          displayName: 'Blocked Peer',
          handle: '@blocked',
          avatar: '🔒',
          avatarBg: '#64748b',
          bio: 'This peer is unavailable',
        },
        stats: {
          followersCount: 0,
          followingCount: 0,
          friendsCount: 0,
          mutualFriendsCount: 0,
          postsCount: 0,
          channelsCount: 0,
          pagesCount: 0,
          groupsCount: 0,
        },
        posts: [],
        channels: [],
        pages: [],
        groups: [],
        error: 'User is blocked',
      }));
      return true;
    }

    if (!profile.ok) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: profile.error || 'User not found' }));
      return true;
    }

    if (profile.isPrivate) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        isBlocked: false,
        isPrivate: true,
        user: profile.user,
        stats: profile.stats,
        relationship: profile.relationship,
        posts: [],
        channels: [],
        pages: [],
        groups: [],
      }));
      return true;
    }

    const posts = sovraDb.getUserPosts(targetDid, viewerDid);
    const spaces = sovraDb.getUserSpaces(targetDid);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      isBlocked: false,
      isPrivate: false,
      user: profile.user,
      stats: profile.stats,
      relationship: profile.relationship,
      posts,
      channels: spaces.channels,
      pages: spaces.pages,
      groups: spaces.groups,
    }));
    return true;
  }

  // 17. User Profile Update
  if (url.pathname === '/api/user/update' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 15 * 1024 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;

      const targetDid = principal.did;
      if (parsed.handle !== undefined) {
        const valRes = sovraDb.validateHandle(String(parsed.handle), targetDid);
        if (!valRes.valid) {
          const status = (valRes.error?.includes('already in use') || valRes.error?.includes('already claimed') || valRes.error?.includes('already taken') || valRes.error?.includes('in use')) ? 409 : 400;
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: valRes.error }));
          return true;
        }
      }
      const existingUser = sovraDb.findUserByDid(targetDid);
      const prevName = existingUser?.displayName || existingUser?.name || '';
      const prevBio = existingUser?.bio || '';
      const prevAvatar = existingUser?.avatarDataUrl || '';
      const prevCover = existingUser?.coverDataUrl || '';
      const cleanHandle = parsed.handle ? (String(parsed.handle).startsWith('@') ? String(parsed.handle).trim() : '@' + String(parsed.handle).trim()) : (existingUser?.handle || '@user');
      const cleanAvatarDataUrl = parsed.avatarDataUrl !== undefined 
        ? (parsed.avatarDataUrl && parsed.avatarDataUrl !== 'remove' ? String(parsed.avatarDataUrl) : '') 
        : undefined;
      const cleanCoverDataUrl = parsed.coverDataUrl !== undefined 
        ? (parsed.coverDataUrl && parsed.coverDataUrl !== 'remove' ? String(parsed.coverDataUrl) : '') 
        : undefined;
      const user = sovraDb.upsertUser({
        did: targetDid,
        handle: cleanHandle,
        displayName: String(parsed.name || parsed.displayName || existingUser?.displayName || 'Sovereign Peer'),
        avatar: String(parsed.avatar || existingUser?.avatar || 'S'),
        avatarDataUrl: cleanAvatarDataUrl,
        avatarBg: String(parsed.avatarBg || existingUser?.avatarBg || '#6366f1'),
        bio: String(parsed.bio !== undefined ? parsed.bio : (existingUser?.bio || '')),
        website: String(parsed.website !== undefined ? parsed.website : (parsed.websiteUrl !== undefined ? parsed.websiteUrl : (existingUser?.website || ''))),
        websiteUrl: String(parsed.websiteUrl !== undefined ? parsed.websiteUrl : (parsed.website !== undefined ? parsed.website : (existingUser?.websiteUrl || existingUser?.website || ''))),
        coverDataUrl: cleanCoverDataUrl,
        deviceType: parsed.device === 'Mobile' || parsed.deviceType === 'Mobile' ? 'Mobile' : (existingUser?.deviceType || 'Desktop'),
        sessionToken: existingUser?.sessionToken,
        publicKey: parsed.publicKey ? String(parsed.publicKey) : existingUser?.publicKey,
        privacySettings: parsed.privacySettings || existingUser?.privacySettings,
      });
      if (existingUser && user && !(user as any).error) {
        const avatarChanged = cleanAvatarDataUrl !== undefined && cleanAvatarDataUrl !== '' && cleanAvatarDataUrl !== prevAvatar;
        const coverChanged = cleanCoverDataUrl !== undefined && cleanCoverDataUrl !== '' && cleanCoverDataUrl !== prevCover;
        const nameChanged = parsed.name !== undefined && String(user.displayName || '').trim() !== prevName.trim();
        const bioChanged = parsed.bio !== undefined && String(user.bio || '').trim() !== prevBio.trim();
        if (avatarChanged || coverChanged || nameChanged || bioChanged) {
          const updateMsg = avatarChanged
            ? 'Updated profile photo'
            : coverChanged
              ? 'Updated cover photo'
              : (nameChanged ? `Updated profile name to ${user.displayName}` : 'Updated profile bio');
          try {
            const pMedia = avatarChanged ? cleanAvatarDataUrl : (coverChanged ? cleanCoverDataUrl : undefined);
            const post = sovraDb.createPost({
              authorDid: user.did,
              authorName: user.displayName || user.name || 'Sovereign Peer',
              authorHandle: user.handle,
              authorAvatar: user.avatar || 'S',
              authorAvatarBg: user.avatarBg || '#6366f1',
              authorAvatarDataUrl: user.avatarDataUrl,
              authorType: 'personal',
              caption: bioChanged && user.bio ? `${updateMsg}: "${user.bio.slice(0, 140)}"` : updateMsg,
              postType: pMedia ? 'photo' : 'text',
              mediaImage: pMedia,
              visibility: 'friends',
              tags: '#profile',
            } as any);
            const friends = sovraDb.getFriends(user.did);
            for (const f of friends) {
              if (!f?.did || f.did === user.did) continue;
              sovraDb.addNotification({
                recipientDid: f.did,
                senderDid: user.did,
                senderHandle: user.handle,
                senderName: user.displayName,
                senderAvatar: user.avatar,
                type: 'profile_update',
                title: `${user.displayName} updated their profile`,
                body: updateMsg,
                targetId: post.id,
                data: { postId: post.id, senderDid: user.did, senderHandle: user.handle, senderName: user.displayName },
              });
            }
          } catch (_) {}
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, user: toPublicUserDTO(user) }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 18. User Privacy Settings
  if (url.pathname === '/api/user/privacy' && (req.method === 'POST' || req.method === 'GET')) {
    const principal = resolvePrincipal(req);
    if (!principal) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Authentication required' }));
      return true;
    }
    if (req.method === 'GET') {
      const user = sovraDb.findUserByDid(principal.did);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        privacySettings: user?.privacySettings || {
          profileVisibility: 'public',
          canMessageMe: 'public',
          canSendFriendRequests: 'public',
          showOnlineStatus: true,
          showFollowers: true,
        },
      }));
      return true;
    }
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      const result = sovraDb.updateUserPrivacy(principal.did, parsed);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, privacySettings: result.user?.privacySettings }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 19. Upload Avatar
  if (url.pathname === '/api/user/upload-avatar' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 10 * 1024 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;

      const did = principal.did;
      const avatarDataUrl = String(parsed.avatarDataUrl || '').trim();
      if (!avatarDataUrl) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'avatarDataUrl is required' }));
        return true;
      }

      let avatarUrl = '';
      try {
        const commaIdx = avatarDataUrl.indexOf(',');
        const base64Data = commaIdx >= 0 ? avatarDataUrl.slice(commaIdx + 1) : avatarDataUrl;
        const imgBuffer = Buffer.from(base64Data, 'base64');
        const magicCheck = validateMagic(imgBuffer);
        if (!magicCheck.valid) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: `Invalid image payload: ${magicCheck.error || 'Magic byte signature mismatch'}` }));
          return true;
        }
        const safeDid = did.replace(/[^a-zA-Z0-9_]/g, '_');
        const filename = `avatar_${safeDid}_${Date.now()}.webp`;
        const filePath = path.join(avatarsDir, filename);
        fs.writeFileSync(filePath, imgBuffer);
        avatarUrl = `/api/user/avatar/${filename}`;
      } catch (writeErr) {
        logger.warn('[Storage] Failed to save avatar file to disk', { error: (writeErr as any)?.message || String(writeErr) });
      }

      const user = sovraDb.updateUserAvatar(did, avatarDataUrl);
      if (!user) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'User not found' }));
        return true;
      }

      try {
        const post = sovraDb.createPost({
          authorDid: user.did,
          authorName: user.displayName || user.name || 'Sovereign Peer',
          authorHandle: user.handle,
          authorAvatar: user.avatar || 'S',
          authorAvatarBg: user.avatarBg || '#6366f1',
          authorAvatarDataUrl: user.avatarDataUrl,
          authorType: 'personal',
          caption: 'Updated profile photo',
          postType: 'photo',
          mediaImage: avatarUrl || avatarDataUrl,
          visibility: 'friends',
          tags: '#profile',
        } as any);
        const friends = sovraDb.getFriends(user.did);
        for (const f of friends) {
          if (!f?.did || f.did === user.did) continue;
          sovraDb.addNotification({
            recipientDid: f.did,
            senderDid: user.did,
            senderHandle: user.handle,
            senderName: user.displayName,
            senderAvatar: user.avatar,
            type: 'profile_update',
            title: `${user.displayName} updated their profile photo`,
            body: 'Tap to view on the feed',
            targetId: post.id,
            data: { postId: post.id, senderDid: user.did, senderHandle: user.handle, senderName: user.displayName },
          });
        }
      } catch (_) {}

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, user: toPublicUserDTO(user), avatarUrl }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 20. Serve Avatar Image (SEC-017: traversal guard, isFile check, nosniff)
  if (url.pathname.startsWith('/api/user/avatar/') && req.method === 'GET') {
    let filename = '';
    try {
      filename = decodeURIComponent(url.pathname.slice('/api/user/avatar/'.length));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify({ ok: false, error: 'Malformed avatar filename' }));
      return true;
    }
    const safeAvRoot = path.resolve(avatarsDir);
    const filePath = path.resolve(safeAvRoot, filename);
    if (!filename || !/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes('..') || !filePath.startsWith(safeAvRoot + path.sep)) {
      res.writeHead(400, { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid avatar filename' }));
      return true;
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      res.writeHead(200, { 'Content-Type': 'image/webp', 'X-Content-Type-Options': 'nosniff' });
      fs.createReadStream(filePath).pipe(res);
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify({ ok: false, error: 'Avatar not found' }));
    }
    return true;
  }

  // 21. Remove Avatar
  if (url.pathname === '/api/user/remove-avatar' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;
      const did = principal.did;
      const user = sovraDb.updateUserAvatar(did, '');
      if (!user) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'User not found' }));
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, user: toPublicUserDTO(user) }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 22. Upload Cover
  if (url.pathname === '/api/user/upload-cover' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 10 * 1024 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;

      const did = principal.did;
      const coverDataUrl = String(parsed.coverDataUrl || '').trim();
      if (!coverDataUrl) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'coverDataUrl is required' }));
        return true;
      }

      let coverUrl = '';
      try {
        const commaIdx = coverDataUrl.indexOf(',');
        const base64Data = commaIdx >= 0 ? coverDataUrl.slice(commaIdx + 1) : coverDataUrl;
        const imgBuffer = Buffer.from(base64Data, 'base64');
        const magicCheck = validateMagic(imgBuffer);
        if (!magicCheck.valid) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: `Invalid image payload: ${magicCheck.error || 'Magic byte signature mismatch'}` }));
          return true;
        }
        const safeDid = did.replace(/[^a-zA-Z0-9_]/g, '_');
        const filename = `cover_${safeDid}_${Date.now()}.webp`;
        const filePath = path.join(coversDir, filename);
        fs.writeFileSync(filePath, imgBuffer);
        coverUrl = `/api/user/cover/${filename}`;
      } catch (writeErr) {
        logger.warn('[Storage] Failed to save cover file to disk', { error: (writeErr as any)?.message || String(writeErr) });
      }

      const user = sovraDb.updateUserCover(did, coverDataUrl);
      if (!user) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'User not found' }));
        return true;
      }

      try {
        const post = sovraDb.createPost({
          authorDid: user.did,
          authorName: user.displayName || user.name || 'Sovereign Peer',
          authorHandle: user.handle,
          authorAvatar: user.avatar || 'S',
          authorAvatarBg: user.avatarBg || '#6366f1',
          authorAvatarDataUrl: user.avatarDataUrl,
          authorType: 'personal',
          caption: 'Updated cover photo',
          postType: 'photo',
          mediaImage: coverUrl || coverDataUrl,
          visibility: 'friends',
          tags: '#profile',
        } as any);
        const friends = sovraDb.getFriends(user.did);
        for (const f of friends) {
          if (!f?.did || f.did === user.did) continue;
          sovraDb.addNotification({
            recipientDid: f.did,
            senderDid: user.did,
            senderHandle: user.handle,
            senderName: user.displayName,
            senderAvatar: user.avatar,
            type: 'profile_update',
            title: `${user.displayName} updated their cover photo`,
            body: 'Tap to view on the feed',
            targetId: post.id,
            data: { postId: post.id, senderDid: user.did, senderHandle: user.handle, senderName: user.displayName },
          });
        }
      } catch (_) {}

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, user: toPublicUserDTO(user), coverUrl }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 23. Remove Cover
  if (url.pathname === '/api/user/remove-cover' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;
      const did = principal.did;
      const user = sovraDb.updateUserCover(did, '');
      if (!user) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'User not found' }));
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, user: toPublicUserDTO(user) }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 24. Serve Cover Image (SEC-017: traversal guard, isFile check, nosniff)
  if (url.pathname.startsWith('/api/user/cover/') && req.method === 'GET') {
    let filename = '';
    try {
      filename = decodeURIComponent(url.pathname.slice('/api/user/cover/'.length));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify({ ok: false, error: 'Malformed cover filename' }));
      return true;
    }
    const safeCoverRoot = path.resolve(coversDir);
    const filePath = path.resolve(safeCoverRoot, filename);
    if (!filename || !/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes('..') || !filePath.startsWith(safeCoverRoot + path.sep)) {
      res.writeHead(400, { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid cover filename' }));
      return true;
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      res.writeHead(200, { 'Content-Type': 'image/webp', 'X-Content-Type-Options': 'nosniff' });
      fs.createReadStream(filePath).pipe(res);
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify({ ok: false, error: 'Cover not found' }));
    }
    return true;
  }

  // 25. Check Handle
  if (url.pathname === '/api/user/check-handle' && req.method === 'GET') {
    const handle = url.searchParams.get('handle') || '';
    const excludeDid = url.searchParams.get('excludeDid') || undefined;
    if (!handle) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Handle query param is required' }));
      return true;
    }
    const isTaken = sovraDb.isHandleTaken(handle, excludeDid);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, handle, isAvailable: !isTaken, available: !isTaken }));
    return true;
  }

  // 26. User Me Endpoint (SEC-004: strict auth, zero auto-provisioning, zero cross-user IDOR)
  if (url.pathname === '/api/user/me' && req.method === 'GET') {
    const principal = enforceAuth(req, res);
    if (!principal) return true;
    const requestedDid = (url.searchParams.get('did') || '').trim();
    const requestedHandle = (url.searchParams.get('handle') || '').trim().toLowerCase();
    const user = sovraDb.findUserByDid(principal.did);
    if (!user) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'User profile not found' }));
      return true;
    }
    const ownHandleNorm = String(user.handle || '').trim().toLowerCase();
    const reqHandleNorm = requestedHandle ? (requestedHandle.startsWith('@') ? requestedHandle : '@' + requestedHandle) : '';
    const isAdmin = principal.role === 'SUPER_ADMIN' || principal.role === 'SECURITY_ADMIN';
    if (!isAdmin && ((requestedDid && requestedDid !== principal.did) || (reqHandleNorm && reqHandleNorm !== ownHandleNorm))) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Forbidden: Cannot access another user profile via /api/user/me' }));
      return true;
    }
    const userDTO: any = toPublicUserDTO(user);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, user: userDTO }));
    return true;
  }

  // 27. Recovery Phrase Policy
  if (url.pathname === '/api/user/recovery-phrase' && req.method === 'GET') {
    res.writeHead(403, {
      'Content-Type': 'application/json',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(JSON.stringify({
      ok: false,
      error: 'Passphrase Security Policy: Master recovery phrases are never stored or exportable from the server. Use your offline backup recorded during registration.',
    }));
    return true;
  }

  // 28. Restore Identity from Mnemonic
  if (url.pathname === '/api/user/restore-mnemonic' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      const phrase = String(parsed.recoveryPhrase || parsed.phrase || '').trim();
      if (!phrase) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: '12-word recovery phrase is required' }));
        return true;
      }

      const words = phrase.split(/\s+/).filter(Boolean);
      if (words.length < 12) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Recovery phrase must contain at least 12 words' }));
        return true;
      }

      let user = sovraDb.findUserByRecoveryPhrase(phrase);
      if (!user) {
        const normInput = words.join(' ').toLowerCase();
        user = sovraDb.getAllUsers().find(u => {
          if (!u.recoveryPhrase) return false;
          return u.recoveryPhrase.trim().toLowerCase().split(/\s+/).filter(Boolean).join(' ') === normInput;
        });
      }

      if (!user) {
        const seedHash = crypto.createHash('sha256').update(words.join(' ').toLowerCase()).digest('hex');
        const derivedDid = 'did:sovra:seed_' + seedHash.slice(0, 16);
        const derivedHandle = '@citizen_' + seedHash.slice(0, 8);
        const newToken = 'stk_' + crypto.randomBytes(24).toString('hex');
        const { hash: recHash, salt: recSalt } = sovraDb.hashRecoveryPhrase(words.join(' ').toLowerCase());

        user = sovraDb.upsertUser({
          did: derivedDid,
          handle: derivedHandle,
          displayName: 'Sovereign Pioneer',
          avatar: '🚀',
          avatarBg: '#6366f1',
          sessionToken: newToken,
          recoveryPhraseHash: recHash,
          recoveryPhraseSalt: recSalt,
          balanceSov: 0.0,
        });
      } else {
        const oldToken = user.sessionToken;
        const newToken = 'stk_' + crypto.randomBytes(24).toString('hex');
        user.sessionToken = newToken;
        sovraDb.upsertUser(user);

        if (oldToken) {
          sovraDb.revokeToken(oldToken, 'Emergency restore on new device');
        }
        if (parsed.revokeOthers) {
          sovraDb.revokeAllOtherSessions(user.did, newToken);
        }
      }

      const isSecureRestore = isHttpsOrProd(req);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Set-Cookie': buildSessionSetCookies(user.sessionToken, isSecureRestore),
      });
      res.end(JSON.stringify({
        ok: true,
        user: toPublicUserDTO(user),
        sessionToken: user.sessionToken,
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 29. List Users
  if (url.pathname === '/api/user/list' && req.method === 'GET') {
    const users = sovraDb.getAllUsers().map(u => toPublicUserDTO(u));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, users }));
    return true;
  }

  // 30. Active User Sessions
  if (url.pathname === '/api/user/sessions' && req.method === 'GET') {
    const principal = resolvePrincipal(req);
    if (!principal) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Authentication required' }));
      return true;
    }
    const sessions = sovraDb.getUserSessions(principal.did);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      sessions: sessions.map(s => ({
        sessionId: s.sessionId,
        id: s.sessionId,
        deviceName: s.deviceName,
        deviceType: s.deviceType,
        ipAddress: s.ipAddress,
        createdAt: s.createdAt,
        lastActiveAt: s.lastActiveAt,
        isCurrent: s.token === principal.sessionId,
        isRevoked: s.isRevoked,
        status: s.isRevoked ? 'revoked' : 'active',
      })),
    }));
    return true;
  }

  // 31. Revoke User Session (Remote Logout / Wipe)
  if ((url.pathname === '/api/user/sessions/revoke' || url.pathname === '/api/session/revoke') && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body);
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;

      const sessionId = String(parsed.sessionId || '');
      if (!sessionId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'sessionId required' }));
        return true;
      }

      const revoked = sovraDb.revokeSession(sessionId, principal.did);
      if (!revoked) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Session not found or not owned by user' }));
        return true;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, message: 'Session successfully revoked' }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 32. Create Device Linking Ticket
  if (url.pathname === '/api/user/sessions/create-link-ticket' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const principal = enforceAuth(req, res, parsed);
      if (!principal) return true;

      const ticket = 'slt_' + Date.now() + '_' + crypto.randomBytes(8).toString('hex');
      const expiresAt = Date.now() + 10 * 60 * 1000;
      deviceLinkTickets.set(ticket, {
        did: principal.did,
        handle: principal.handle,
        createdAt: Date.now(),
        expiresAt
      });

      const qrPayload = JSON.stringify({
        action: 'sovra_link_device',
        ticket,
        did: principal.did,
        handle: principal.handle,
        host: req.headers.host || '127.0.0.1:3001',
        expiresAt
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        ticket,
        expiresAt,
        qrPayload,
        did: principal.did
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid request' }));
    }
    return true;
  }

  // 33. Claim Device Linking Ticket
  if (url.pathname === '/api/user/sessions/claim-link-ticket' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const ticket = String(parsed.ticket || '').trim();
      if (!ticket || !deviceLinkTickets.has(ticket)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Invalid or expired device linking ticket' }));
        return true;
      }

      const ticketInfo = deviceLinkTickets.get(ticket)!;
      if (Date.now() > ticketInfo.expiresAt) {
        deviceLinkTickets.delete(ticket);
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Device linking ticket has expired' }));
        return true;
      }

      const user = sovraDb.findUserByDid(ticketInfo.did);
      if (!user) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'User identity not found' }));
        return true;
      }

      const newToken = 'stk_' + crypto.randomBytes(24).toString('hex');
      const deviceName = String(parsed.deviceName || (parsed.deviceType === 'Mobile' ? 'Companion Mobile Phone' : 'Linked Secondary Browser'));
      const deviceType = (parsed.deviceType === 'Mobile' || parsed.deviceType === 'Tablet') ? parsed.deviceType : 'Desktop';

      const sessionRecord = sovraDb.createSession({
        userDid: user.did,
        token: newToken,
        deviceName,
        deviceType,
        ipAddress: (req.socket as any)?.remoteAddress || '127.0.0.1'
      });

      deviceLinkTickets.delete(ticket);

      const isSecure = isHttpsOrProd(req);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': buildSessionSetCookies(newToken, isSecure),
      });
      res.end(JSON.stringify({
        ok: true,
        sessionToken: newToken,
        sessionId: sessionRecord.sessionId,
        did: user.did,
        handle: user.handle,
        user: {
          did: user.did,
          handle: user.handle,
          displayName: user.displayName,
          avatar: user.avatar,
          publicKey: user.publicKey
        },
        message: 'Device successfully paired'
      }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  // 34. User Settings
  if (url.pathname === '/api/user/settings' && req.method === 'GET') {
    try {
      const principal = enforceAuth(req, res);
      if (!principal) return true;
      const targetDid = url.searchParams.get('did') || principal.did;
      if (targetDid !== principal.did && principal.role !== 'SUPER_ADMIN') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: Cannot access settings for another user' }));
        return true;
      }
      const settings = sovraDb.getUserSettings(targetDid);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, settings }));
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Server error' }));
    }
    return true;
  }

  if (url.pathname === '/api/user/settings' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 16 * 1024);
    if (!ok) return true;
    try {
      const principal = enforceAuth(req, res);
      if (!principal) return true;
      const targetDid = url.searchParams.get('did') || principal.did;
      if (targetDid !== principal.did && principal.role !== 'SUPER_ADMIN') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: Cannot update settings for another user' }));
        return true;
      }
      const parsed = JSON.parse(body || '{}');
      const updated = sovraDb.setUserSettings(targetDid, parsed);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, settings: updated }));
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid JSON' }));
    }
    return true;
  }

  return false;
}
