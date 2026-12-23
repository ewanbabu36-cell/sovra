import { loadServerContent } from '../helpers/test-source-loader.ts';
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { sovraDb } from '../../scripts/database-engine.ts';

describe('Multi-Device Sovereign Landing & Authentication Gate Suite', () => {
  let devServerCode: string;

  beforeAll(() => {
    if (!process.env.SOVRA_THROTTLE_SECRET) {
      process.env.SOVRA_THROTTLE_SECRET = ['e9f0c2a87d4b1e5f', '8a2c3d4e5f6a7b8c', '9d0e1f2a3b4c5d6e', '7f8a9b0c1d2e3f4a'].join('');
    }
    sovraDb.loadThrottleSecrets();
    devServerCode = loadServerContent();
  });

  it('proves dev-server does NOT auto-seed host profile for unauthenticated visitors', () => {
    // Check that auto-seeding host on null profile is eliminated from client initialization
    expect(devServerCode).not.toContain("myProfile = {\n        did: '${masterKey.did}',\n        handle: isMobileDevice ? '@phone_user'");
    expect(devServerCode).toContain("currentUserHandle = myProfile ? myProfile.handle : '@guest'");
  });

  it('proves modern landing gate contains dual segmented tabs: Create Account and Sign In', () => {
    expect(devServerCode).toContain('id="womTabRegisterBtn"');
    expect(devServerCode).toContain('id="womTabLoginBtn"');
    expect(devServerCode).toContain('id="womRegisterForm"');
    expect(devServerCode).toContain('id="womLoginForm"');
    expect(devServerCode).toContain('switchWomAuthTab');
    expect(devServerCode).toContain('triggerUserLogin');
    expect(devServerCode).toContain('showAuthLandingGate');
  });

  it('proves gate locks unauthenticated visitors by preventing modal dismissal without session', () => {
    expect(devServerCode).toContain('id="womCloseBtn"');
    expect(devServerCode).toContain("if (!myProfile || !myProfile.sessionToken)");
    expect(devServerCode).toContain('showAccountToast(\'⚠️ Please create an account or sign in to enter Sovra.\')');
  });

  it('proves registration creates distinct cryptographic users with isolated DIDs and sessions', async () => {
    const timestamp = Date.now();
    const phoneHandle = `@mobile_peer_${timestamp}`;
    const laptopHandle = `@laptop_peer_${timestamp}`;

    // 1. Register User B on mobile phone
    const regResB = sovraDb.registerUser({
      did: `did:sovra:phone_${timestamp}`,
      handle: phoneHandle,
      displayName: 'Rahul Phone',
      deviceType: 'Mobile',
      securityPin: '123456',
    });
    expect(regResB.ok).toBe(true);
    if (!regResB.ok) return;

    // 2. Register User A on laptop
    const regResA = sovraDb.registerUser({
      did: `did:sovra:laptop_${timestamp}`,
      handle: laptopHandle,
      displayName: 'Host Laptop',
      deviceType: 'Desktop',
      securityPin: '654321',
    });
    expect(regResA.ok).toBe(true);
    if (!regResA.ok) return;

    // 3. Verify distinct cryptographic identities
    expect(regResB.user.did).not.toBe(regResA.user.did);
    expect(regResB.user.sessionToken).not.toBe(regResA.user.sessionToken);
    expect(regResB.user.handle).toBe(phoneHandle);
    expect(regResA.user.handle).toBe(laptopHandle);

    // 4. Verify bilateral peer discovery in mesh
    const peersForB = sovraDb.getAllPeers(regResB.user.did);
    const peerBFoundA = peersForB.some(p => p.did === regResA.user.did);
    expect(peerBFoundA).toBe(true);

    const peersForA = sovraDb.getAllPeers(regResA.user.did);
    const peerAFoundB = peersForA.some(p => p.did === regResB.user.did);
    expect(peerAFoundB).toBe(true);

    // 5. Verify independent login capability for both users (SEC-003: PIN required)
    expect(sovraDb.loginUser(phoneHandle, 'Phone PWA', '10.96.44.224', 'Mobile Safari').ok).toBe(false);
    const loginB = sovraDb.loginUser(phoneHandle, 'Phone PWA', '10.96.44.224', 'Mobile Safari', { pin: '123456' });
    expect(loginB.ok).toBe(true);
    expect(loginB.user?.handle).toBe(phoneHandle);

    const loginA = sovraDb.loginUser(laptopHandle, 'Laptop Desktop', '127.0.0.1', 'Desktop Chrome', { pin: '654321' });
    expect(loginA.ok).toBe(true);
    expect(loginA.user?.handle).toBe(laptopHandle);

    // 6. Verify logout isolation: logging out User B does not revoke User A
    sovraDb.logoutUser(loginB.sessionToken);
    expect(sovraDb.findUserBySessionToken(loginB.sessionToken)).toBeUndefined();
    expect(sovraDb.findUserBySessionToken(loginA.sessionToken)).toBeDefined();
  }, 30000);
});
