import http from 'node:http';
import crypto from 'node:crypto';
import type { AuthenticatedPrincipal } from '../../packages/identity/dist/index.js';
import { logger } from './observability.ts';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface SecurityAttestRouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  readBoundedBody: (req: http.IncomingMessage, res: http.ServerResponse, maxBytes: number) => Promise<{ body: string; ok: boolean }>;
  resolvePrincipal: (req: http.IncomingMessage) => AuthenticatedPrincipal | null;
  fetchFn?: FetchLike;
}

const activeAttestationNonces = new Map<string, { actorKey: string; expiresAt: number }>();
const NONCE_TTL_MS = 5 * 60 * 1000;

function pruneExpiredNonces(now: number): void {
  for (const [k, v] of activeAttestationNonces.entries()) {
    if (v.expiresAt < now) activeAttestationNonces.delete(k);
  }
}

export async function handleSecurityAttestRoutes(ctx: SecurityAttestRouteContext): Promise<boolean> {
  const { req, res, url, readBoundedBody, resolvePrincipal } = ctx;

  if (url.pathname === '/api/security/attest/challenge' && req.method === 'GET') {
    const now = Date.now();
    pruneExpiredNonces(now);
    const principal = resolvePrincipal(req);
    const actorKey = principal?.did || String(req.socket?.remoteAddress || '127.0.0.1');
    const nonce = crypto.randomBytes(32).toString('base64url');
    activeAttestationNonces.set(nonce, { actorKey, expiresAt: now + NONCE_TTL_MS });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, nonce, expiresInSeconds: Math.floor(NONCE_TTL_MS / 1000) }));
    return true;
  }

  if (url.pathname === '/api/security/attest/android' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 32 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const nonce = String(parsed.nonce || '').trim();
      const integrityToken = String(parsed.integrityToken || '').trim();
      const packageName = String(parsed.packageName || process.env.SOVRA_ANDROID_PACKAGE_NAME || 'network.sovra.mobile').trim();
      const expectedPackage = String(process.env.SOVRA_ANDROID_PACKAGE_NAME || 'network.sovra.mobile').trim();

      if (!nonce || !integrityToken) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'nonce and integrityToken are required' }));
        return true;
      }

      const now = Date.now();
      pruneExpiredNonces(now);
      const record = activeAttestationNonces.get(nonce);
      const principal = resolvePrincipal(req);
      const actorKey = principal?.did || String(req.socket?.remoteAddress || '127.0.0.1');
      if (!record || record.expiresAt < now || record.actorKey !== actorKey) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Invalid, expired, or actor-mismatched attestation nonce' }));
        return true;
      }
      // Single-use nonce consumption prevents replay attacks
      activeAttestationNonces.delete(nonce);

      const accessToken = String(process.env.GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN || '').trim();
      if (!accessToken) {
        res.writeHead(503, {
          'Content-Type': 'application/json',
        });
        res.end(JSON.stringify({
          ok: false,
          code: 'ERR_PLAY_INTEGRITY_NOT_CONFIGURED',
          error: 'Google Play Integrity server verifier credentials (GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN) are not configured',
        }));
        return true;
      }

      if (packageName !== expectedPackage) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'ERR_PACKAGE_MISMATCH', error: 'Android packageName mismatch' }));
        return true;
      }

      const fetchImpl: FetchLike = ctx.fetchFn ?? globalThis.fetch;
      const endpoint = `https://playintegrity.googleapis.com/v1/${encodeURIComponent(expectedPackage)}:decodeIntegrityToken`;
      const apiResp = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ integrity_token: integrityToken }),
      });
      const decoded = (await apiResp.json().catch(() => ({}))) as any;
      if (!apiResp.ok || !decoded?.tokenPayloadExternal) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'ERR_PLAY_INTEGRITY_VERIFY_FAILED', error: decoded?.error?.message || `Google API HTTP ${apiResp.status}` }));
        return true;
      }

      const payloadExt = decoded.tokenPayloadExternal;
      const reqDetails = payloadExt.requestDetails || {};
      const appInt = payloadExt.appIntegrity || {};
      const devInt = payloadExt.deviceIntegrity || {};
      const verdicts: string[] = Array.isArray(devInt.deviceRecognitionVerdict) ? devInt.deviceRecognitionVerdict : [];

      if (String(reqDetails.nonce || '') !== nonce) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'ERR_NONCE_BINDING_MISMATCH', error: 'Decoded Play Integrity nonce mismatch' }));
        return true;
      }
      if (String(appInt.appRecognitionVerdict || '') !== 'PLAY_RECOGNIZED' || String(appInt.packageName || '') !== expectedPackage) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'ERR_UNRECOGNIZED_APP_BINARY', error: 'App binary is not PLAY_RECOGNIZED' }));
        return true;
      }
      const meetsDevice = verdicts.includes('MEETS_DEVICE_INTEGRITY') || verdicts.includes('MEETS_STRONG_INTEGRITY');
      if (!meetsDevice) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'ERR_DEVICE_INTEGRITY_FAILED', verdicts, error: 'Device integrity check failed' }));
        return true;
      }

      logger.info('[PLAY_INTEGRITY] Verified Android attestation', { did: principal?.did || null, verdicts });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, attested: true, packageName: expectedPackage, verdicts }));
      return true;
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Malformed Play Integrity attestation payload' }));
      return true;
    }
  }

  if (url.pathname === '/api/security/attest/ios' && req.method === 'POST') {
    const { body, ok } = await readBoundedBody(req, res, 64 * 1024);
    if (!ok) return true;
    try {
      const parsed = JSON.parse(body || '{}');
      const nonce = String(parsed.nonce || '').trim();
      const keyId = String(parsed.keyId || '').trim();
      const attestationBase64 = String(parsed.attestationBase64 || '').trim();
      const bundleId = String(parsed.bundleId || process.env.APPLE_APP_ATTEST_BUNDLE_ID || 'network.sovra.mobile').trim();

      if (!nonce || !keyId || !attestationBase64) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'nonce, keyId, and attestationBase64 are required' }));
        return true;
      }

      const now = Date.now();
      pruneExpiredNonces(now);
      const record = activeAttestationNonces.get(nonce);
      const principal = resolvePrincipal(req);
      const actorKey = principal?.did || String(req.socket?.remoteAddress || '127.0.0.1');
      if (!record || record.expiresAt < now || record.actorKey !== actorKey) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Invalid, expired, or actor-mismatched App Attest nonce' }));
        return true;
      }
      activeAttestationNonces.delete(nonce);

      const teamId = String(process.env.APPLE_APP_ATTEST_TEAM_ID || '').trim();
      const expectedBundleId = String(process.env.APPLE_APP_ATTEST_BUNDLE_ID || 'network.sovra.mobile').trim();
      const verifierUrl = String(process.env.APPLE_APP_ATTEST_VERIFIER_URL || '').trim();
      if (!teamId || !verifierUrl) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: false,
          code: 'ERR_APP_ATTEST_NOT_CONFIGURED',
          error: 'Apple App Attest verifier credentials (APPLE_APP_ATTEST_TEAM_ID and APPLE_APP_ATTEST_VERIFIER_URL) are not configured',
        }));
        return true;
      }

      if (bundleId !== expectedBundleId) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'ERR_BUNDLE_ID_MISMATCH', error: 'iOS bundleId mismatch' }));
        return true;
      }

      const clientDataHashHex = crypto.createHash('sha256').update(nonce, 'utf8').digest('hex');
      const expectedRpIdHashHex = crypto.createHash('sha256').update(`${teamId}.${expectedBundleId}`, 'utf8').digest('hex');
      const fetchImpl: FetchLike = ctx.fetchFn ?? globalThis.fetch;
      const apiResp = await fetchImpl(verifierUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          keyId,
          attestationBase64,
          clientDataHashHex,
          expectedRpIdHashHex,
          teamId,
          bundleId: expectedBundleId,
        }),
      });
      const verified = (await apiResp.json().catch(() => ({}))) as any;
      if (!apiResp.ok || !verified?.attested) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: false,
          code: verified?.code || 'ERR_IOS_APP_ATTEST_REJECTED',
          error: verified?.error || `Apple App Attest verification failed (HTTP ${apiResp.status})`,
        }));
        return true;
      }

      logger.info('[APP_ATTEST] Verified iOS App Attest assertion', { did: principal?.did || null, keyId });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, attested: true, bundleId: expectedBundleId, keyId }));
      return true;
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Malformed iOS App Attest payload' }));
      return true;
    }
  }

  return false;
}
