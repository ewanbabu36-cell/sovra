import crypto from 'node:crypto';

export type KycProviderName = 'sumsub' | 'onfido' | 'stripe_identity';

export interface KycSessionRequest {
  userDid: string;
  tier: 1 | 2;
  country: string;
  redirectUrl?: string;
}

export interface KycSessionResponse {
  ok: boolean;
  provider: KycProviderName;
  externalSessionId?: string;
  verificationUrl?: string;
  status: 'PENDING' | 'FAILED';
  error?: string;
}

export interface ParsedKycWebhookEvent {
  provider: KycProviderName;
  eventId: string;
  userDid: string;
  tier: 0 | 1 | 2;
  outcome: 'VERIFIED' | 'REJECTED' | 'SANCTIONS_HIT' | 'PENDING';
  sanctionsCleared: boolean;
  pepCleared: boolean;
  country?: string;
  rejectionReason?: string;
  externalApplicantId?: string;
}

export interface KycAmlProvider {
  readonly name: KycProviderName;
  isConfigured(): boolean;
  createVerificationSession(req: KycSessionRequest): Promise<KycSessionResponse>;
  verifyWebhookSignature(
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): { valid: boolean; reason?: string; event?: ParsedKycWebhookEvent };
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? String(v[0] || '') : String(v || '');
    }
  }
  return '';
}

function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  try {
    const a = Buffer.from(expectedHex.trim().toLowerCase(), 'utf8');
    const b = Buffer.from(actualHex.trim().toLowerCase(), 'utf8');
    return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export class SumsubKycAdapter implements KycAmlProvider {
  public readonly name = 'sumsub' as const;
  private readonly appToken: string;
  private readonly secretKey: string;
  private readonly webhookSecret: string;
  private readonly apiBase: string;
  private readonly fetchFn: FetchLike;

  constructor(opts?: {
    appToken?: string;
    secretKey?: string;
    webhookSecret?: string;
    apiBase?: string;
    fetchFn?: FetchLike;
  }) {
    this.appToken = (opts?.appToken ?? process.env.SUMSUB_APP_TOKEN ?? '').trim();
    this.secretKey = (opts?.secretKey ?? process.env.SUMSUB_SECRET_KEY ?? '').trim();
    this.webhookSecret = (opts?.webhookSecret ?? process.env.SUMSUB_WEBHOOK_SECRET ?? '').trim();
    this.apiBase = (opts?.apiBase ?? process.env.SUMSUB_API_BASE ?? 'https://api.sumsub.com').replace(/\/+$/, '');
    this.fetchFn = opts?.fetchFn ?? globalThis.fetch;
  }

  public isConfigured(): boolean {
    return Boolean(this.appToken && this.secretKey && (this.webhookSecret || process.env.NODE_ENV === 'test'));
  }

  public async createVerificationSession(req: KycSessionRequest): Promise<KycSessionResponse> {
    if (!this.appToken || !this.secretKey) {
      return { ok: false, provider: 'sumsub', status: 'FAILED', error: 'SUMSUB_APP_TOKEN / SUMSUB_SECRET_KEY missing' };
    }
    const ts = Math.floor(Date.now() / 1000).toString();
    const uriPath = '/resources/accessTokens/sdk';
    const body = JSON.stringify({
      userId: req.userDid,
      levelName: req.tier >= 2 ? 'sovra-tier2-edd' : 'sovra-tier1-kyc',
      ttlInSecs: 1800,
    });
    const sig = crypto.createHmac('sha256', this.secretKey).update(`${ts}POST${uriPath}${body}`).digest('hex');
    try {
      const resp = await this.fetchFn(`${this.apiBase}${uriPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-App-Token': this.appToken,
          'X-App-Access-Ts': ts,
          'X-App-Access-Sig': sig,
        },
        body,
      });
      const data = (await resp.json().catch(() => ({}))) as any;
      if (!resp.ok || !data?.token) {
        return { ok: false, provider: 'sumsub', status: 'FAILED', error: data?.description || `HTTP ${resp.status}` };
      }
      return {
        ok: true,
        provider: 'sumsub',
        externalSessionId: String(data.token),
        verificationUrl: `${this.apiBase}/idensic/#/${encodeURIComponent(String(data.token))}`,
        status: 'PENDING',
      };
    } catch (err: any) {
      return { ok: false, provider: 'sumsub', status: 'FAILED', error: err?.message || 'Sumsub API unreachable' };
    }
  }

  public verifyWebhookSignature(rawBody: string, headers: Record<string, string | string[] | undefined>) {
    if (!this.webhookSecret) {
      return { valid: false, reason: 'SUMSUB_WEBHOOK_SECRET not configured' };
    }
    const digestHeader = headerValue(headers, 'x-payload-digest');
    if (!digestHeader) {
      return { valid: false, reason: 'Missing x-payload-digest header' };
    }
    const secrets = [
      this.webhookSecret,
      ...String(process.env.SUMSUB_WEBHOOK_SECRET_ROTATION || '').split(',').map(s => s.trim()).filter(Boolean),
    ];
    const matched = secrets.some(sec => {
      const expected = crypto.createHmac('sha256', sec).update(rawBody, 'utf8').digest('hex');
      return timingSafeHexEqual(expected, digestHeader);
    });
    if (!matched) {
      return { valid: false, reason: 'Invalid Sumsub HMAC signature' };
    }
    const parsed = JSON.parse(rawBody || '{}');
    const answer = String(parsed?.reviewResult?.reviewAnswer || '').toUpperCase();
    const labels = Array.isArray(parsed?.reviewResult?.rejectLabels) ? parsed.reviewResult.rejectLabels.map((l: any) => String(l).toUpperCase()) : [];
    const hasSanctions = labels.some((l: string) => l.includes('SANCTION') || l.includes('PEP') || l.includes('AML'));
    const outcome: ParsedKycWebhookEvent['outcome'] = hasSanctions
      ? 'SANCTIONS_HIT'
      : answer === 'GREEN'
        ? 'VERIFIED'
        : answer === 'RED'
          ? 'REJECTED'
          : 'PENDING';

    return {
      valid: true,
      event: {
        provider: 'sumsub' as const,
        eventId: String(parsed?.correlationId || parsed?.applicantId || crypto.createHash('sha256').update(rawBody).digest('hex')),
        userDid: String(parsed?.externalUserId || '').trim(),
        tier: outcome === 'VERIFIED' ? (String(parsed?.levelName || '').includes('tier2') ? 2 : 1) : 0,
        outcome,
        sanctionsCleared: outcome === 'VERIFIED',
        pepCleared: !hasSanctions,
        country: parsed?.applicantMemberOf?.[0] ? String(parsed.applicantMemberOf[0]) : undefined,
        rejectionReason: hasSanctions ? 'Sanctions or PEP watchlist screening hit' : (parsed?.reviewResult?.moderationComment || undefined),
        externalApplicantId: parsed?.applicantId ? String(parsed.applicantId) : undefined,
      },
    };
  }
}

export class OnfidoKycAdapter implements KycAmlProvider {
  public readonly name = 'onfido' as const;
  private readonly apiToken: string;
  private readonly webhookSecret: string;
  private readonly apiBase: string;
  private readonly fetchFn: FetchLike;

  constructor(opts?: { apiToken?: string; webhookSecret?: string; apiBase?: string; fetchFn?: FetchLike }) {
    this.apiToken = (opts?.apiToken ?? process.env.ONFIDO_API_TOKEN ?? '').trim();
    this.webhookSecret = (opts?.webhookSecret ?? process.env.ONFIDO_WEBHOOK_SECRET ?? '').trim();
    this.apiBase = (opts?.apiBase ?? process.env.ONFIDO_API_BASE ?? 'https://api.onfido.com/v3.6').replace(/\/+$/, '');
    this.fetchFn = opts?.fetchFn ?? globalThis.fetch;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiToken && (this.webhookSecret || process.env.NODE_ENV === 'test'));
  }

  public async createVerificationSession(req: KycSessionRequest): Promise<KycSessionResponse> {
    if (!this.apiToken) {
      return { ok: false, provider: 'onfido', status: 'FAILED', error: 'ONFIDO_API_TOKEN missing' };
    }
    try {
      const resp = await this.fetchFn(`${this.apiBase}/workflow_runs`, {
        method: 'POST',
        headers: {
          Authorization: `Token token=${this.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          workflow_id: req.tier >= 2 ? 'sovra-edd-tier2' : 'sovra-kyc-tier1',
          applicant_id: req.userDid,
          link: { completed_redirect_url: req.redirectUrl || 'https://app.sovra.network/kyc/complete' },
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as any;
      if (!resp.ok || !data?.id) {
        return { ok: false, provider: 'onfido', status: 'FAILED', error: data?.error?.message || `HTTP ${resp.status}` };
      }
      return {
        ok: true,
        provider: 'onfido',
        externalSessionId: String(data.id),
        verificationUrl: data?.link?.url ? String(data.link.url) : undefined,
        status: 'PENDING',
      };
    } catch (err: any) {
      return { ok: false, provider: 'onfido', status: 'FAILED', error: err?.message || 'Onfido API unreachable' };
    }
  }

  public verifyWebhookSignature(rawBody: string, headers: Record<string, string | string[] | undefined>) {
    if (!this.webhookSecret) {
      return { valid: false, reason: 'ONFIDO_WEBHOOK_SECRET not configured' };
    }
    const sig = headerValue(headers, 'x-sha2-signature');
    if (!sig) {
      return { valid: false, reason: 'Missing x-sha2-signature header' };
    }
    const secrets = [
      this.webhookSecret,
      ...String(process.env.ONFIDO_WEBHOOK_SECRET_ROTATION || '').split(',').map(s => s.trim()).filter(Boolean),
    ];
    const matched = secrets.some(sec => {
      const expected = crypto.createHmac('sha256', sec).update(rawBody, 'utf8').digest('hex');
      return timingSafeHexEqual(expected, sig);
    });
    if (!matched) {
      return { valid: false, reason: 'Invalid Onfido HMAC signature' };
    }
    const parsed = JSON.parse(rawBody || '{}');
    const obj = parsed?.payload?.object || {};
    const status = String(obj.status || '').toLowerCase();
    const isSanctions = Boolean(obj.sanctions_hit || obj.watchlist_match);
    const outcome: ParsedKycWebhookEvent['outcome'] = isSanctions
      ? 'SANCTIONS_HIT'
      : status === 'approved' || status === 'complete'
        ? 'VERIFIED'
        : status === 'declined' || status === 'abandoned'
          ? 'REJECTED'
          : 'PENDING';
    return {
      valid: true,
      event: {
        provider: 'onfido' as const,
        eventId: String(obj.id || crypto.createHash('sha256').update(rawBody).digest('hex')),
        userDid: String(obj.applicant_id || parsed?.userDid || '').trim(),
        tier: outcome === 'VERIFIED' ? 1 : 0,
        outcome,
        sanctionsCleared: outcome === 'VERIFIED',
        pepCleared: !isSanctions,
        rejectionReason: isSanctions ? 'Watchlist or sanctions hit reported by Onfido' : undefined,
        externalApplicantId: obj.id ? String(obj.id) : undefined,
      },
    };
  }
}

export class StripeIdentityKycAdapter implements KycAmlProvider {
  public readonly name = 'stripe_identity' as const;
  private readonly secretKey: string;
  private readonly webhookSecret: string;
  private readonly apiBase: string;
  private readonly fetchFn: FetchLike;

  constructor(opts?: { secretKey?: string; webhookSecret?: string; apiBase?: string; fetchFn?: FetchLike }) {
    this.secretKey = (opts?.secretKey ?? process.env.STRIPE_SECRET_KEY ?? '').trim();
    this.webhookSecret = (opts?.webhookSecret ?? process.env.STRIPE_IDENTITY_WEBHOOK_SECRET ?? process.env.STRIPE_WEBHOOK_SECRET ?? '').trim();
    this.apiBase = (opts?.apiBase ?? process.env.STRIPE_API_BASE ?? 'https://api.stripe.com').replace(/\/+$/, '');
    this.fetchFn = opts?.fetchFn ?? globalThis.fetch;
  }

  public isConfigured(): boolean {
    return Boolean(this.secretKey && (this.webhookSecret || process.env.NODE_ENV === 'test'));
  }

  public async createVerificationSession(req: KycSessionRequest): Promise<KycSessionResponse> {
    if (!this.secretKey) {
      return { ok: false, provider: 'stripe_identity', status: 'FAILED', error: 'STRIPE_SECRET_KEY missing' };
    }
    const form = new URLSearchParams({
      type: 'document',
      'metadata[sovra_user_did]': req.userDid,
      'metadata[sovra_kyc_tier]': String(req.tier),
      return_url: req.redirectUrl || 'https://app.sovra.network/kyc/complete',
    });
    try {
      const resp = await this.fetchFn(`${this.apiBase}/v1/identity/verification_sessions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
      const data = (await resp.json().catch(() => ({}))) as any;
      if (!resp.ok || !data?.id) {
        return { ok: false, provider: 'stripe_identity', status: 'FAILED', error: data?.error?.message || `HTTP ${resp.status}` };
      }
      return {
        ok: true,
        provider: 'stripe_identity',
        externalSessionId: String(data.id),
        verificationUrl: data.url ? String(data.url) : undefined,
        status: 'PENDING',
      };
    } catch (err: any) {
      return { ok: false, provider: 'stripe_identity', status: 'FAILED', error: err?.message || 'Stripe Identity unreachable' };
    }
  }

  public verifyWebhookSignature(rawBody: string, headers: Record<string, string | string[] | undefined>) {
    if (!this.webhookSecret) {
      return { valid: false, reason: 'STRIPE_IDENTITY_WEBHOOK_SECRET not configured' };
    }
    const sigHeader = headerValue(headers, 'stripe-signature');
    const parts = Object.fromEntries(sigHeader.split(',').map((kv) => {
      const idx = kv.indexOf('=');
      return idx > 0 ? [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()] : ['', ''];
    }));
    const t = parts.t || '';
    const v1 = parts.v1 || '';
    const tsNum = Number(t);
    if (!t || !Number.isFinite(tsNum) || !v1) {
      return { valid: false, reason: 'Missing or invalid Stripe-Signature timestamp/v1' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - tsNum) > 300) {
      return { valid: false, reason: 'Stripe Identity webhook timestamp outside 300s replay window' };
    }
    const secrets = [
      this.webhookSecret,
      ...String(process.env.STRIPE_IDENTITY_WEBHOOK_SECRET_ROTATION || process.env.STRIPE_WEBHOOK_SECRET_ROTATION || '').split(',').map(s => s.trim()).filter(Boolean),
    ];
    const matched = secrets.some(sec => {
      const expected = crypto.createHmac('sha256', sec).update(`${t}.${rawBody}`, 'utf8').digest('hex');
      return timingSafeHexEqual(expected, v1);
    });
    if (!matched) {
      return { valid: false, reason: 'Invalid Stripe Identity signature' };
    }
    const parsed = JSON.parse(rawBody || '{}');
    const sess = parsed?.data?.object || {};
    const type = String(parsed?.type || '');
    const sanctionsHit = Boolean(sess?.last_error?.code === 'sanctions_hit');
    const outcome: ParsedKycWebhookEvent['outcome'] = sanctionsHit
      ? 'SANCTIONS_HIT'
      : type === 'identity.verification_session.verified'
        ? 'VERIFIED'
        : type === 'identity.verification_session.canceled' || type === 'identity.verification_session.requires_input'
          ? 'REJECTED'
          : 'PENDING';
    const tier = Number(sess?.metadata?.sovra_kyc_tier || 1) >= 2 ? 2 : 1;
    return {
      valid: true,
      event: {
        provider: 'stripe_identity' as const,
        eventId: String(parsed?.id || sess?.id || crypto.createHash('sha256').update(rawBody).digest('hex')),
        userDid: String(sess?.metadata?.sovra_user_did || '').trim(),
        tier: outcome === 'VERIFIED' ? (tier as 1 | 2) : 0,
        outcome,
        sanctionsCleared: outcome === 'VERIFIED',
        pepCleared: !sanctionsHit,
        externalApplicantId: sess?.id ? String(sess.id) : undefined,
        rejectionReason: sess?.last_error?.reason ? String(sess.last_error.reason) : undefined,
      },
    };
  }
}

export function resolveKycProvider(preferred?: string, fetchFn?: FetchLike): KycAmlProvider | null {
  const name = (preferred || process.env.SOVRA_KYC_PROVIDER || 'sumsub').toLowerCase().trim();
  const candidates: KycAmlProvider[] = [
    new SumsubKycAdapter(fetchFn ? { fetchFn } : undefined),
    new OnfidoKycAdapter(fetchFn ? { fetchFn } : undefined),
    new StripeIdentityKycAdapter(fetchFn ? { fetchFn } : undefined),
  ];
  const exact = candidates.find((c) => c.name === name && c.isConfigured());
  if (exact) return exact;
  return candidates.find((c) => c.isConfigured()) || null;
}
