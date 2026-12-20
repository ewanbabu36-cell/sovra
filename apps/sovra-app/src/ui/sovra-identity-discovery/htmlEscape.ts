/**
 * Shared HTML escaping and URL sanitization helpers for identity discovery DOM templates (SEC-008).
 */
export function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeImageUrl(url: unknown): string {
  const s = String(url ?? '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s) || s.startsWith('/api/')) return s;
  if (/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(s)) return s;
  return '';
}

export function escapeJsAttrArg(val: unknown): string {
  return escapeHtml(String(val ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
}
