/**
 * @file apps/sovra-mobile/src/services/pou-attestation.ts
 * Play Integrity Hardware Attestation -> Proof-of-Usage Heartbeat Flow (Fail-Closed).
 *
 * Calls:
 *   1. GET  /api/security/attest/challenge
 *   2. Native Android bridge `SovraPlayIntegrity.requestIntegrityToken(requestId, nonce)`
 *   3. POST /api/security/attest/android
 *   4. POST /api/wallet/pou/heartbeat (passing verified attestationRef + fresh sessionNonce)
 *
 * ZERO mock tokens: fails closed with explicit user-visible status if native bridge or
 * backend Play Integrity credentials (HTTP 503) are unconfigured.
 */

export interface PlayIntegrityBridgeLike {
  isConfigured(): boolean;
  requestIntegrityToken(requestId: string, nonceBase64Url: string): boolean;
}

export interface PouHeartbeatResult {
  ok: boolean;
  code?: string;
  userMessage: string;
  verifiedSeconds?: number;
  requiredSeconds?: number;
  eligible?: boolean;
  statusCode?: number;
}

function generateSessionNonce(): string {
  const bytes = new Uint8Array(18);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function requestNativeIntegrityToken(
  bridge: PlayIntegrityBridgeLike | null | undefined,
  nonceBase64Url: string,
  timeoutMs = 15_000,
  eventTarget: EventTarget = globalThis as unknown as EventTarget,
): Promise<{ ok: boolean; integrityToken?: string; code?: string; error?: string }> {
  if (!bridge || typeof bridge.requestIntegrityToken !== 'function') {
    return Promise.resolve({
      ok: false,
      code: 'ERR_PLAY_INTEGRITY_BRIDGE_UNAVAILABLE',
      error: 'Android Play Integrity hardware attestation is only available inside the official Sovra Android app.',
    });
  }
  if (typeof bridge.isConfigured === 'function' && !bridge.isConfigured()) {
    return Promise.resolve({
      ok: false,
      code: 'ERR_PLAY_INTEGRITY_PROJECT_UNCONFIGURED',
      error: 'Play Integrity Cloud Project Number is not configured in this build.',
    });
  }

  const requestId = `pi_${Date.now()}_${generateSessionNonce().slice(0, 8)}`;
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      eventTarget.removeEventListener?.('onPlayIntegrityResult', onEvent as EventListener);
      resolve({ ok: false, code: 'ERR_PLAY_INTEGRITY_TIMEOUT', error: 'Play Integrity attestation timed out.' });
    }, timeoutMs);

    const onEvent = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (!detail || detail.requestId !== requestId || settled) return;
      settled = true;
      clearTimeout(timer);
      eventTarget.removeEventListener?.('onPlayIntegrityResult', onEvent as EventListener);
      resolve({
        ok: Boolean(detail.ok && detail.integrityToken),
        integrityToken: detail.integrityToken,
        code: detail.code,
        error: detail.error,
      });
    };

    eventTarget.addEventListener?.('onPlayIntegrityResult', onEvent as EventListener);
    const dispatched = bridge.requestIntegrityToken(requestId, nonceBase64Url);
    if (!dispatched && !settled) {
      settled = true;
      clearTimeout(timer);
      eventTarget.removeEventListener?.('onPlayIntegrityResult', onEvent as EventListener);
      resolve({
        ok: false,
        code: 'ERR_PLAY_INTEGRITY_DISPATCH_FAILED',
        error: 'Native Play Integrity bridge declined the attestation request.',
      });
    }
  });
}

export async function submitAttestedPouHeartbeat(params: {
  baseUrl: string;
  authToken?: string;
  fetchFn?: typeof fetch;
  bridge?: PlayIntegrityBridgeLike | null;
  eventTarget?: EventTarget;
}): Promise<PouHeartbeatResult> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const base = params.baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.authToken) headers.Authorization = `Bearer ${params.authToken}`;

  // 1. Fetch single-use cryptographic challenge nonce
  const chResp = await fetchImpl(`${base}/api/security/attest/challenge`, { headers });
  const chJson = (await chResp.json().catch(() => ({}))) as any;
  if (!chResp.ok || !chJson?.nonce) {
    return {
      ok: false,
      statusCode: chResp.status,
      code: chJson?.code || 'ERR_CHALLENGE_FAILED',
      userMessage: chJson?.error || 'Could not obtain device attestation challenge from server.',
    };
  }

  // 2. Request genuine hardware-backed Play Integrity token (zero mocks)
  const native = await requestNativeIntegrityToken(params.bridge, String(chJson.nonce), 15_000, params.eventTarget);
  if (!native.ok || !native.integrityToken) {
    return {
      ok: false,
      code: native.code,
      userMessage: native.error || 'Hardware device integrity verification failed.',
    };
  }

  // 3. Submit token to server verifier (/api/security/attest/android)
  const atResp = await fetchImpl(`${base}/api/security/attest/android`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ nonce: chJson.nonce, integrityToken: native.integrityToken }),
  });
  const atJson = (await atResp.json().catch(() => ({}))) as any;
  if (atResp.status === 503) {
    return {
      ok: false,
      statusCode: 503,
      code: atJson?.code || 'ERR_PLAY_INTEGRITY_NOT_CONFIGURED',
      userMessage: 'Device attestation backend is not configured on this server (503). Proof-of-Usage rewards are paused until configured.',
    };
  }
  if (!atResp.ok || !atJson?.ok) {
    return {
      ok: false,
      statusCode: atResp.status,
      code: atJson?.code || 'ERR_ATTESTATION_REJECTED',
      userMessage: atJson?.error || 'Server rejected device integrity attestation.',
    };
  }

  // 4. Send monotonic Proof-of-Usage heartbeat referencing server-verified attestation
  const attestationRef = String(atJson.attestationRef || atJson.verdictId || atJson.requestHash || `pi_${String(chJson.nonce).slice(0, 16)}`);
  const hbResp = await fetchImpl(`${base}/api/wallet/pou/heartbeat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionNonce: generateSessionNonce(), attestationRef }),
  });
  const hbJson = (await hbResp.json().catch(() => ({}))) as any;
  if (!hbResp.ok || !hbJson?.ok) {
    return {
      ok: false,
      statusCode: hbResp.status,
      code: hbJson?.code || 'ERR_POU_HEARTBEAT_REJECTED',
      userMessage: hbJson?.error || 'Proof-of-Usage heartbeat rejected.',
    };
  }

  const verifiedSeconds = Number(hbJson.verifiedSeconds || 0);
  const eligible = Boolean(hbJson.eligible);
  return {
    ok: true,
    statusCode: 200,
    verifiedSeconds,
    requiredSeconds: 86_400,
    eligible,
    userMessage: eligible
      ? '24-hour Proof-of-Usage complete! You are eligible to claim your starter grant.'
      : `Verified usage updated: ${Math.floor(verifiedSeconds / 60)} / 1440 min.`,
  };
}
