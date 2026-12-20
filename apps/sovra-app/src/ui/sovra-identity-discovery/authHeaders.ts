/**
 * Shared BFF cookie + CSRF double-submit header helpers for browser identity discovery surfaces.
 * Eliminates localStorage session-token reads (RISK-004): authentication flows exclusively via
 * server-issued HttpOnly SameSite=Strict cookies paired with the readable sovra_csrf cookie.
 */
export function readCsrfCookie(): string {
  if (typeof document === 'undefined' || !document.cookie) return '';
  const match = document.cookie.match(/(?:^|;\s*)sovra_csrf=([^;]+)/);
  if (!match || !match[1]) return '';
  try {
    return decodeURIComponent(match[1]).trim();
  } catch {
    return match[1].trim();
  }
}

export function buildIdentityHeaders(includeJsonContentType = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const csrf = readCsrfCookie();
  if (csrf) {
    headers['X-CSRF-Token'] = csrf;
  }
  return headers;
}
