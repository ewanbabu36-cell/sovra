/**
 * @file scripts/routes/route-security.ts
 * Shared CORS allowlist enforcement, strict production auth/IDOR guards,
 * and safe error serialization for Sovra HTTP routes.
 */

import crypto from 'node:crypto';
import http from 'node:http';
import type { AuthenticatedPrincipal } from '../../packages/identity/dist/index.js';

const DEFAULT_DEV_ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function getConfiguredAllowedOrigins(): string[] {
  const fromEnv = (process.env.SOVRA_ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o && o !== '*');
  if (fromEnv.length > 0) {
    return fromEnv;
  }
  return ['https://sovra.network', 'https://app.sovra.network'];
}

export function resolveCorsOrigin(requestOrigin: string | undefined): string | null {
  if (!requestOrigin || typeof requestOrigin !== 'string') {
    return null;
  }
  const trimmed = requestOrigin.trim();
  if (!trimmed || trimmed === 'null') {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const normalized = `${parsed.protocol}//${parsed.host}`;
  if (getConfiguredAllowedOrigins().includes(normalized)) {
    return normalized;
  }

  if (process.env.NODE_ENV !== 'production') {
    if (DEFAULT_DEV_ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
      return normalized;
    }
  }

  if (process.env.SOVRA_ZERO_DOMAIN_CORS === 'true') {
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('.onion') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) {
      return normalized;
    }
  }

  return null;
}

export function buildCorsHeaders(
  req?: http.IncomingMessage,
  methods = 'GET, POST, OPTIONS',
  allowedHeaders = 'Content-Type, Authorization, X-Sovra-DID, X-Sovra-Signature',
): Record<string, string> {
  const headers: Record<string, string> = {};
  const origin = req?.headers?.origin;
  const allowedOrigin = resolveCorsOrigin(origin);
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Access-Control-Allow-Methods'] = methods;
    headers['Access-Control-Allow-Headers'] = allowedHeaders;
    headers['Vary'] = 'Origin';
  }
  return headers;
}

export function handleSecureCorsPreflight(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  methods = 'GET, POST, OPTIONS',
  allowedHeaders = 'Content-Type, Authorization, X-Sovra-DID, X-Sovra-Signature',
): boolean {
  const origin = req.headers.origin;
  if (!origin) {
    res.writeHead(204);
    res.end();
    return true;
  }
  const corsHeaders = buildCorsHeaders(req, methods, allowedHeaders);
  if (!corsHeaders['Access-Control-Allow-Origin']) {
    const body = JSON.stringify({ ok: false, error: 'CORS origin not allowed', code: 'CORS_ORIGIN_FORBIDDEN' });
    res.writeHead(403, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Vary: 'Origin' });
    res.end(body);
    return true;
  }
  res.writeHead(204, corsHeaders);
  res.end();
  return true;
}

export const handleSecureOptionsPreflight = handleSecureCorsPreflight;

export function sendSecureJson(
  res: http.ServerResponse,
  statusCode: number,
  data: any,
  req?: http.IncomingMessage,
  extraHeaders?: Record<string, string | number>,
): void {
  const payload = JSON.stringify(data);
  const headers: Record<string, string | number> = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
    'X-Content-Type-Options': 'nosniff',
    ...buildCorsHeaders(req),
    ...(extraHeaders || {}),
  };
  res.writeHead(statusCode, headers);
  res.end(payload);
}

export function isLoopbackRemoteAddress(req?: http.IncomingMessage): boolean {
  const ip = req?.socket?.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

export function isStrictAuthRequired(req?: http.IncomingMessage): boolean {
  if (process.env.NODE_ENV === 'production' || process.env.SOVRA_STRICT_AUTH === 'true') {
    return true;
  }
  if (!req) return false;
  const ip = req.socket?.remoteAddress;
  if (!ip) return false;
  return !isLoopbackRemoteAddress(req);
}

export function hasAuthCredentials(req?: http.IncomingMessage): boolean {
  if (!req) return false;
  return Boolean(
    req.headers.authorization ||
    req.headers['x-sovra-session-token'] ||
    (req.headers.cookie && req.headers.cookie.includes('sovra_session')),
  );
}

export function enforceActorOwnership(
  res: http.ServerResponse,
  principal: AuthenticatedPrincipal,
  claimedDid?: string,
  req?: http.IncomingMessage,
): boolean {
  const cleanClaim = typeof claimedDid === 'string' ? claimedDid.trim() : '';
  if (cleanClaim && cleanClaim !== principal.did) {
    sendSecureJson(
      res,
      403,
      { ok: false, error: 'Forbidden: Authenticated DID does not match target actor DID' },
      req,
    );
    return false;
  }
  return true;
}

export function sanitizeErrorMessage(err: any, fallback = 'Internal server error'): string {
  if (process.env.NODE_ENV === 'production') {
    return fallback;
  }
  const msg = String(err?.message || err || fallback);
  if (/(?:\/(?:var|etc|home|usr|root|opt)\/|[A-Za-z]:\\|\.pem\b|\.key\b|SECRET_|PASSWORD|TOKEN=|sk_live_|stk_|rtk_)/i.test(msg)) {
    return fallback;
  }
  return msg;
}

function timingSafeBearerMatch(authHeader: string, expectedSecret: string): boolean {
  const cleanSecret = expectedSecret.trim();
  if (!cleanSecret) return false;
  const expected = Buffer.from(`Bearer ${cleanSecret}`, 'utf8');
  const actual = Buffer.from(authHeader.trim(), 'utf8');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function enforceMetricsAccess(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  principal: AuthenticatedPrincipal | null | undefined,
  checkAdminRbac?: (req: http.IncomingMessage, perm: string) => { authorized: boolean; statusCode?: number; error?: string },
): boolean {
  const authHeader = String(req.headers.authorization || '').trim();
  const candidates = [
    process.env.METRICS_BEARER_TOKEN || '',
    process.env.SOVRA_METRICS_TOKEN || '',
    process.env.ADMIN_SECRET_KEY || '',
  ];
  for (const secret of candidates) {
    if (secret && timingSafeBearerMatch(authHeader, secret)) {
      return true;
    }
  }

  if (checkAdminRbac) {
    const rbac = checkAdminRbac(req, 'admin:metrics');
    if (rbac.authorized) return true;
  }

  const role = String((principal as any)?.role || '').toUpperCase();
  if (principal?.did && ['SUPER_ADMIN', 'ADMIN', 'OPERATOR', 'SECURITY_ADMIN'].includes(role)) {
    return true;
  }

  const statusCode = principal?.did ? 403 : 401;
  const error = principal?.did
    ? 'Forbidden: Operator or Admin role required to access metrics'
    : 'Unauthorized: Authentication or metrics bearer token required';
  sendSecureJson(res, statusCode, { ok: false, error }, req);
  return false;
}
