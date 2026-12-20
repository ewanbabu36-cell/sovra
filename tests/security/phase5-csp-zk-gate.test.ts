import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  verifyGroth16Proof,
  computeVerificationKeyHash,
  PINNED_SEMAPHORE_VKEY_HASH,
  DEFAULT_SEMAPHORE_HUMANITY_VKEY,
  verifySemaphoreHumanityProof,
} from '../../packages/crypto/src/zk.ts';

describe('Phase 5 Gate — Strict Production CSP, Legacy Fallback Removal & Circom ZK Provenance', () => {
  it('enforces strict production CSP without ws:/http: connect-src or style-src unsafe-inline', () => {
    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'scripts', 'dev-server.ts'), 'utf8');
    expect(serverSrc).toContain('connect-src \'self\' wss: https: stun: turns:;');
    expect(serverSrc).toContain("style-src 'self' 'nonce-${cspNonce}' https://fonts.googleapis.com;");
    // Injects nonce into both <script> and <style> elements
    expect(serverSrc).toContain("tagName.toLowerCase() === 'style'");
    expect(serverSrc).toContain('<style nonce="${nonce}"');
  });

  it('removes legacy hardcoded wallet address fallback from scripts.view.ts and live.routes.ts', () => {
    const scriptsView = fs.readFileSync(path.join(process.cwd(), 'scripts', 'views', 'scripts.view.ts'), 'utf8');
    const liveRoutes = fs.readFileSync(path.join(process.cwd(), 'scripts', 'routes', 'live.routes.ts'), 'utf8');
    const forbidden = 'sovra12a806ca82d506a025d580d40600abc77a69e10e7';
    expect(scriptsView).not.toContain(forbidden);
    expect(liveRoutes).not.toContain(forbidden);
  });

  it('enforces Circom Groth16 verification key SHA-256 provenance digest and rejects tampered vKeys', () => {
    const computed = computeVerificationKeyHash(DEFAULT_SEMAPHORE_HUMANITY_VKEY);
    expect(computed).toBe(PINNED_SEMAPHORE_VKEY_HASH);
    expect(computed).toMatch(/^[0-9a-f]{64}$/);

    const tamperedVkey = {
      ...DEFAULT_SEMAPHORE_HUMANITY_VKEY,
      vk_alpha_1: [
        '123456789',
        DEFAULT_SEMAPHORE_HUMANITY_VKEY.vk_alpha_1[1],
        '1',
      ] as [string, string, ...string[]],
    };

    const dummyProof = {
      pi_a: ['1', '2', '1'] as [string, string, string],
      pi_b: [['1', '0'], ['1', '0'], ['1', '0']] as [[string, string], [string, string], [string, string]],
      pi_c: ['1', '2', '1'] as [string, string, string],
    };

    const pinnedRes = verifySemaphoreHumanityProof(dummyProof, ['1', '2', '3', '4'], tamperedVkey);
    expect(pinnedRes.valid).toBe(false);
    expect(pinnedRes.reason).toContain('provenance mismatch');

    const optRes = verifyGroth16Proof(dummyProof, ['1', '2', '3', '4'], tamperedVkey, {
      pinnedVKeyHash: PINNED_SEMAPHORE_VKEY_HASH,
    });
    expect(optRes.valid).toBe(false);
    expect(optRes.reason).toContain('provenance mismatch');
  });
});
