import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleSecurityAttestRoutes } from '../../scripts/routes/security-attest.routes.ts';

function mockHttp(method: string, reqUrl: string, bodyObj?: any) {
  const req = new EventEmitter() as unknown as IncomingMessage;
  req.method = method;
  req.url = reqUrl;
  (req as any).socket = { remoteAddress: '127.0.0.1' };
  req.headers = {};
  const bodyStr = bodyObj !== undefined ? JSON.stringify(bodyObj) : '';
  let statusCode = 200;
  let respHeaders: Record<string, string> = {};
  let respBody = '';
  const res = {
    writeHead(code: number, headers?: Record<string, string>) {
      statusCode = code;
      if (headers) {
        respHeaders = Object.fromEntries(
          Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]),
        );
      }
      return this;
    },
    setHeader(name: string, val: string) {
      respHeaders[name.toLowerCase()] = String(val);
      return this;
    },
    end(chunk?: any) {
      if (chunk) respBody += String(chunk);
      return this;
    },
  } as unknown as ServerResponse;

  return {
    req,
    res,
    url: new URL(`http://127.0.0.1:3001${reqUrl}`),
    bodyStr,
    status: () => statusCode,
    headers: () => respHeaders,
    json: () => JSON.parse(respBody || '{}'),
  };
}

function listMapFiles(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const found: string[] = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      found.push(...listMapFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.map')) {
      found.push(full);
    }
  }
  return found;
}

describe('Phase D Gate — Mobile Biometric Keystore, OkHttp CertificatePinner, Play Integrity & Zero Sourcemaps', () => {
  it('Play Integrity enforces single-use nonce, fails closed when unconfigured (503), and blocks forged verdicts (403)', async () => {
    const prevToken = process.env.GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN;
    const prevPkg = process.env.SOVRA_ANDROID_PACKAGE_NAME;
    try {
      process.env.SOVRA_ANDROID_PACKAGE_NAME = 'network.sovra.mobile';
      delete process.env.GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN;

      const principal = { did: 'did:sovra:android_attest_1', handle: '@android_1', role: 'USER' } as any;

      // 1. Challenge issues cryptographic nonce without caching
      const ch = mockHttp('GET', '/api/security/attest/challenge');
      const handledCh = await handleSecurityAttestRoutes({
        req: ch.req,
        res: ch.res,
        url: ch.url,
        readBoundedBody: async () => ({ body: '', ok: true }),
        resolvePrincipal: () => principal,
      });
      expect(handledCh).toBe(true);
      expect(ch.status()).toBe(200);
      expect(ch.headers()['cache-control']).toBe('no-store');
      const nonce1 = String(ch.json().nonce || '');
      expect(nonce1.length).toBeGreaterThanOrEqual(40);

      // 2. Unconfigured server token fails closed with 503 (consuming nonce1)
      const unconf = mockHttp('POST', '/api/security/attest/android', {
        nonce: nonce1,
        integrityToken: 'dummy_token',
      });
      await handleSecurityAttestRoutes({
        req: unconf.req,
        res: unconf.res,
        url: unconf.url,
        readBoundedBody: async () => ({ body: unconf.bodyStr, ok: true }),
        resolvePrincipal: () => principal,
      });
      expect(unconf.status()).toBe(503);
      expect(unconf.json().code).toBe('ERR_PLAY_INTEGRITY_NOT_CONFIGURED');

      // 3. Replaying consumed nonce fails closed with 401
      process.env.GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN = 'test_google_oauth_token';
      const replay = mockHttp('POST', '/api/security/attest/android', {
        nonce: nonce1,
        integrityToken: 'dummy_token',
      });
      await handleSecurityAttestRoutes({
        req: replay.req,
        res: replay.res,
        url: replay.url,
        readBoundedBody: async () => ({ body: replay.bodyStr, ok: true }),
        resolvePrincipal: () => principal,
      });
      expect(replay.status()).toBe(401);

      // 4. Actor mismatch rejected with 401
      const chActor = mockHttp('GET', '/api/security/attest/challenge');
      await handleSecurityAttestRoutes({
        req: chActor.req,
        res: chActor.res,
        url: chActor.url,
        readBoundedBody: async () => ({ body: '', ok: true }),
        resolvePrincipal: () => principal,
      });
      const nonceActor = String(chActor.json().nonce);
      const otherActor = mockHttp('POST', '/api/security/attest/android', {
        nonce: nonceActor,
        integrityToken: 'tok',
      });
      await handleSecurityAttestRoutes({
        req: otherActor.req,
        res: otherActor.res,
        url: otherActor.url,
        readBoundedBody: async () => ({ body: otherActor.bodyStr, ok: true }),
        resolvePrincipal: () => ({ did: 'did:sovra:attacker', handle: '@evil', role: 'USER' } as any),
      });
      expect(otherActor.status()).toBe(401);

      // 5. Forged PLAY_UNRECOGNIZED or failing deviceIntegrity returns 403
      const ch2 = mockHttp('GET', '/api/security/attest/challenge');
      await handleSecurityAttestRoutes({
        req: ch2.req,
        res: ch2.res,
        url: ch2.url,
        readBoundedBody: async () => ({ body: '', ok: true }),
        resolvePrincipal: () => principal,
      });
      const nonce2 = String(ch2.json().nonce);
      const forged = mockHttp('POST', '/api/security/attest/android', {
        nonce: nonce2,
        integrityToken: 'forged_tok',
      });
      await handleSecurityAttestRoutes({
        req: forged.req,
        res: forged.res,
        url: forged.url,
        readBoundedBody: async () => ({ body: forged.bodyStr, ok: true }),
        resolvePrincipal: () => principal,
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              tokenPayloadExternal: {
                requestDetails: { nonce: nonce2 },
                appIntegrity: { appRecognitionVerdict: 'UNRECOGNIZED_VERSION', packageName: 'network.sovra.mobile' },
                deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY'] },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });
      expect(forged.status()).toBe(403);
      expect(forged.json().code).toBe('ERR_UNRECOGNIZED_APP_BINARY');

      // 6. Valid Play Integrity verdict passes 200
      const ch3 = mockHttp('GET', '/api/security/attest/challenge');
      await handleSecurityAttestRoutes({
        req: ch3.req,
        res: ch3.res,
        url: ch3.url,
        readBoundedBody: async () => ({ body: '', ok: true }),
        resolvePrincipal: () => principal,
      });
      const nonce3 = String(ch3.json().nonce);
      const valid = mockHttp('POST', '/api/security/attest/android', {
        nonce: nonce3,
        integrityToken: 'valid_tok',
      });
      await handleSecurityAttestRoutes({
        req: valid.req,
        res: valid.res,
        url: valid.url,
        readBoundedBody: async () => ({ body: valid.bodyStr, ok: true }),
        resolvePrincipal: () => principal,
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              tokenPayloadExternal: {
                requestDetails: { nonce: nonce3 },
                appIntegrity: { appRecognitionVerdict: 'PLAY_RECOGNIZED', packageName: 'network.sovra.mobile' },
                deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY', 'MEETS_STRONG_INTEGRITY'] },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });
      expect(valid.status()).toBe(200);
      expect(valid.json().attested).toBe(true);
    } finally {
      if (prevToken === undefined) delete process.env.GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN;
      else process.env.GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN = prevToken;
      if (prevPkg === undefined) delete process.env.SOVRA_ANDROID_PACKAGE_NAME;
      else process.env.SOVRA_ANDROID_PACKAGE_NAME = prevPkg;
    }
  });

  it('ships zero production sourcemaps (.map) across desktop web, mobile, Android assets, and Go embedded static dirs', () => {
    const dirs = [
      path.resolve('apps/sovra-app/dist'),
      path.resolve('apps/sovra-mobile/dist'),
      path.resolve('apps/sovra-mobile/android/app/src/main/assets'),
      path.resolve('chain/cmd/sovrad/static'),
    ];
    for (const dir of dirs) {
      expect(listMapFiles(dir)).toEqual([]);
    }
  });

  it('enforces Android Biometric Keystore, OkHttp CertificatePinner, Play Integrity bridge, and secure network XML', () => {
    const keystore = fs.readFileSync(
      path.resolve('apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/security/SovraHardwareKeystore.kt'),
      'utf8',
    );
    expect(keystore).toContain('setUserAuthenticationRequired(true)');
    expect(keystore).toContain('getBiometricEncryptCipher');
    expect(keystore).toContain('getBiometricDecryptCipher');

    const httpBridge = fs.readFileSync(
      path.resolve('apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/net/SovraHttpBridge.kt'),
      'utf8',
    );
    expect(httpBridge).toContain('BuildConfig.SOVRA_TLS_SPKI_PINS');
    expect(httpBridge).toContain('CertificatePinner');
    expect(httpBridge).toContain('OkHttpClient');
    expect(httpBridge).toContain('.followSslRedirects(false)');

    const mainAct = fs.readFileSync(
      path.resolve('apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/MainActivity.kt'),
      'utf8',
    );
    expect(mainAct).toContain('SovraIntegrityNative');
    expect(mainAct).toContain('wrapSecretBiometric');
    expect(mainAct).toContain('unwrapSecretBiometric');
    expect(mainAct).toContain('BiometricPrompt');

    const nsc = fs.readFileSync(
      path.resolve('apps/sovra-mobile/android/app/src/main/res/xml/network_security_config.xml'),
      'utf8',
    );
    expect(nsc).toContain('cleartextTrafficPermitted="false"');
    expect(nsc).toContain('src="system"');
    expect(nsc).not.toContain('src="user"');

    const devServer = fs.readFileSync(path.resolve('scripts/dev-server.ts'), 'utf8');
    expect(devServer).toContain('handleSecurityAttestRoutes');
  });

  it('enforces Android SDK >= 35, zero committed .jks files, iOS native security parity, and /api/security/attest/ios', async () => {
    const appGradle = fs.readFileSync(path.resolve('apps/sovra-mobile/android/app/build.gradle'), 'utf8');
    const compileMatch = appGradle.match(/compileSdk\s*=\s*(\d+)/);
    const targetMatch = appGradle.match(/targetSdk\s*=\s*(\d+)/);
    expect(Number(compileMatch?.[1] || 0)).toBeGreaterThanOrEqual(35);
    expect(Number(targetMatch?.[1] || 0)).toBeGreaterThanOrEqual(35);

    const findJks = (dirPath: string): string[] => {
      if (!fs.existsSync(dirPath)) return [];
      const hits: string[] = [];
      for (const e of fs.readdirSync(dirPath, { withFileTypes: true })) {
        const p = path.join(dirPath, e.name);
        if (e.isDirectory()) hits.push(...findJks(p));
        else if (e.isFile() && e.name.endsWith('.jks')) hits.push(p);
      }
      return hits;
    };
    expect(findJks(path.resolve('apps/sovra-mobile'))).toEqual([]);

    const iosDir = path.resolve('apps/sovra-mobile/ios/SovraMobile');
    const enclave = fs.readFileSync(path.join(iosDir, 'SovraKeychainEnclave.swift'), 'utf8');
    expect(enclave).toContain('kSecAttrTokenIDSecureEnclave');
    expect(enclave).toContain('.biometryCurrentSet');

    const tlsPin = fs.readFileSync(path.join(iosDir, 'SovraTlsPinningDelegate.swift'), 'utf8');
    expect(tlsPin).toContain('SovraTlsSpkiPins');
    expect(tlsPin).toContain('SecTrustEvaluateWithError');

    const attest = fs.readFileSync(path.join(iosDir, 'SovraAppAttestModule.swift'), 'utf8');
    expect(attest).toContain('DCAppAttestService');
    expect(attest).toContain('attestKey');

    const callKit = fs.readFileSync(path.join(iosDir, 'SovraCallKitBridge.swift'), 'utf8');
    expect(callKit).toContain('CXProvider');
    expect(callKit).toContain('reportNewIncomingCall');

    const infoPlist = fs.readFileSync(path.join(iosDir, 'Info.plist'), 'utf8');
    expect(infoPlist).toContain('<key>NSAllowsArbitraryLoads</key>');
    expect(infoPlist).toContain('<false/>');
    expect(infoPlist).toContain('<key>NSFaceIDUsageDescription</key>');

    // Backend /api/security/attest/ios fails closed 503 unconfigured & verifies valid verifier response
    const prevTeam = process.env.APPLE_APP_ATTEST_TEAM_ID;
    const prevVerifier = process.env.APPLE_APP_ATTEST_VERIFIER_URL;
    const prevBundle = process.env.APPLE_APP_ATTEST_BUNDLE_ID;
    try {
      delete process.env.APPLE_APP_ATTEST_TEAM_ID;
      delete process.env.APPLE_APP_ATTEST_VERIFIER_URL;
      process.env.APPLE_APP_ATTEST_BUNDLE_ID = 'network.sovra.mobile';
      const principal = { did: 'did:sovra:ios_attest_1', handle: '@ios_1', role: 'USER' } as any;

      const ch = mockHttp('GET', '/api/security/attest/challenge');
      await handleSecurityAttestRoutes({
        req: ch.req,
        res: ch.res,
        url: ch.url,
        readBoundedBody: async () => ({ body: '', ok: true }),
        resolvePrincipal: () => principal,
      });
      const nonce1 = String(ch.json().nonce);

      const unconf = mockHttp('POST', '/api/security/attest/ios', {
        nonce: nonce1,
        keyId: 'ios_key_1',
        attestationBase64: Buffer.from('cbor_attest').toString('base64'),
      });
      await handleSecurityAttestRoutes({
        req: unconf.req,
        res: unconf.res,
        url: unconf.url,
        readBoundedBody: async () => ({ body: unconf.bodyStr, ok: true }),
        resolvePrincipal: () => principal,
      });
      expect(unconf.status()).toBe(503);
      expect(unconf.json().code).toBe('ERR_APP_ATTEST_NOT_CONFIGURED');

      process.env.APPLE_APP_ATTEST_TEAM_ID = 'ABC123TEAM';
      process.env.APPLE_APP_ATTEST_VERIFIER_URL = 'https://attest-verifier.internal/verify';
      const ch2 = mockHttp('GET', '/api/security/attest/challenge');
      await handleSecurityAttestRoutes({
        req: ch2.req,
        res: ch2.res,
        url: ch2.url,
        readBoundedBody: async () => ({ body: '', ok: true }),
        resolvePrincipal: () => principal,
      });
      const nonce2 = String(ch2.json().nonce);

      const okCall = mockHttp('POST', '/api/security/attest/ios', {
        nonce: nonce2,
        keyId: 'ios_key_1',
        attestationBase64: Buffer.from('cbor_attest').toString('base64'),
      });
      await handleSecurityAttestRoutes({
        req: okCall.req,
        res: okCall.res,
        url: okCall.url,
        readBoundedBody: async () => ({ body: okCall.bodyStr, ok: true }),
        resolvePrincipal: () => principal,
        fetchFn: async () => new Response(JSON.stringify({ attested: true }), { status: 200 }),
      });
      expect(okCall.status()).toBe(200);
      expect(okCall.json().attested).toBe(true);
    } finally {
      if (prevTeam === undefined) delete process.env.APPLE_APP_ATTEST_TEAM_ID;
      else process.env.APPLE_APP_ATTEST_TEAM_ID = prevTeam;
      if (prevVerifier === undefined) delete process.env.APPLE_APP_ATTEST_VERIFIER_URL;
      else process.env.APPLE_APP_ATTEST_VERIFIER_URL = prevVerifier;
      if (prevBundle === undefined) delete process.env.APPLE_APP_ATTEST_BUNDLE_ID;
      else process.env.APPLE_APP_ATTEST_BUNDLE_ID = prevBundle;
    }
  });
});
