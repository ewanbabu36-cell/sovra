import { describe, it, expect, vi } from 'vitest';
import { submitAttestedPouHeartbeat, type PlayIntegrityBridgeLike } from '../src/services/pou-attestation.ts';
import { deriveCosmosAddressFromDid } from '../../../scripts/core/monetary-policy.ts';

function makeMockBridge(target: EventTarget, token?: string, configured = true): PlayIntegrityBridgeLike {
  return {
    isConfigured: () => configured,
    requestIntegrityToken: (requestId: string) => {
      if (!configured) return false;
      queueMicrotask(() => {
        target.dispatchEvent(
          new CustomEvent('onPlayIntegrityResult', {
            detail: token
              ? { requestId, ok: true, integrityToken: token }
              : { requestId, ok: false, code: 'ERR_PLAY_INTEGRITY_FAILED', error: 'Attestation failed' },
          }),
        );
      });
      return true;
    },
  };
}

describe('Mobile Play Integrity -> PoU Heartbeat Flow (Fail-Closed)', () => {
  it('fails closed when native Android bridge is missing', async () => {
    const target = new EventTarget();
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, nonce: 'challenge_nonce_1234567890' }),
    }) as any;

    const res = await submitAttestedPouHeartbeat({
      baseUrl: 'https://sovra.test',
      fetchFn: mockFetch,
      bridge: null,
      eventTarget: target,
    });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('ERR_PLAY_INTEGRITY_BRIDGE_UNAVAILABLE');
  });

  it('surfaces clear fail-closed message when backend returns 503 unconfigured Play Integrity', async () => {
    const target = new EventTarget();
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, nonce: 'challenge_nonce_1234567890' }) })
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ ok: false, code: 'ERR_PLAY_INTEGRITY_NOT_CONFIGURED' }) }) as any;

    const res = await submitAttestedPouHeartbeat({
      baseUrl: 'https://sovra.test',
      fetchFn: mockFetch,
      bridge: makeMockBridge(target, 'genuine_token_xyz'),
      eventTarget: target,
    });
    expect(res.ok).toBe(false);
    expect(res.statusCode).toBe(503);
    expect(res.userMessage).toMatch(/503/);
  });

  it('completes challenge -> attest -> PoU heartbeat when server verifies attestation', async () => {
    const target = new EventTarget();
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, nonce: 'challenge_nonce_1234567890' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, attestationRef: 'pi_verified_ref_abc' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, verifiedSeconds: 300, eligible: false }) }) as any;

    const res = await submitAttestedPouHeartbeat({
      baseUrl: 'https://sovra.test',
      authToken: 'tok_abc',
      fetchFn: mockFetch,
      bridge: makeMockBridge(target, 'genuine_token_xyz'),
      eventTarget: target,
    });
    expect(res.ok).toBe(true);
    expect(res.verifiedSeconds).toBe(300);
    expect(res.requiredSeconds).toBe(86_400);
    expect(res.eligible).toBe(false);
    const hbBody = JSON.parse(mockFetch.mock.calls[2][1].body);
    expect(hbBody.attestationRef).toBe('pi_verified_ref_abc');
    expect(hbBody.sessionNonce.length).toBeGreaterThanOrEqual(16);
  });

  it('matches Android Kotlin SovraBech32.deriveCosmosAddressFromDid golden vector', () => {
    expect(deriveCosmosAddressFromDid('did:sovra:golden_vector_1')).toBe('sovra17gjqagnuj05pffcpczpn3erajjkt39yzum9pzg');
  });
});
