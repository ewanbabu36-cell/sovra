import crypto from 'node:crypto';
import type http from 'node:http';
import { logger, scrubSecrets, setErrorReporterHook, type ErrorReporterHook } from '../env-validator.ts';

export { logger, scrubSecrets, setErrorReporterHook, type ErrorReporterHook };

const CORRELATION_ID_RE = /^[a-zA-Z0-9._-]{8,64}$/;

/**
 * Resolves or generates a safe X-Request-Id correlation ID for distributed request tracing.
 */
export function attachCorrelationId(req: http.IncomingMessage, res: http.ServerResponse): string {
  const raw = req.headers['x-request-id'];
  const candidate = Array.isArray(raw) ? String(raw[0] || '').trim() : String(raw || '').trim();
  const requestId = candidate && CORRELATION_ID_RE.test(candidate) ? candidate : crypto.randomUUID();
  (req as any).requestId = requestId;
  try {
    res.setHeader('X-Request-Id', requestId);
  } catch {}
  return requestId;
}

/**
 * Emits structured, secret-scrubbed route error logs and invokes external error reporter if wired.
 */
export function logRouteError(scope: string, err: unknown, meta?: Record<string, any>): void {
  const message = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  const stack = err instanceof Error && err.stack ? scrubSecrets(err.stack).split('\n').slice(0, 6).join('\n') : undefined;
  logger.error(`[${scope}] ${message}`, {
    ...meta,
    ...(stack ? { stack } : {}),
  });
}
