/**
 * @file tests/security/pre-push-hygiene-check.test.ts
 * Unit tests for fail-closed staged-file hygiene rules in pre-push-hygiene-check.ts.
 */

import { describe, it, expect } from 'vitest';
import { findForbiddenStagedFiles } from '../../scripts/security/pre-push-hygiene-check.ts';

describe('pre-push-hygiene-check findForbiddenStagedFiles', () => {
  it('blocks every forbidden secret, DB, runtime, key, mobile binary, and validator key pattern', () => {
    const forbiddenSamples = [
      '.env',
      '.env.local',
      'docker/.env',
      'services/api/.env.production',
      'data/app.sqlite',
      'data/app.sqlite-wal',
      'data/app.sqlite-shm',
      '.sovra-storage-dev/dynamic-social-state.json',
      'sub/.sovra-backups/dump.json',
      'certs/tls.key',
      'certs/tls.pem',
      'android/app/upload.keystore',
      'android/app/release.jks',
      'certs/client.p12',
      'certs/client.pfx',
      'dist/sovra-release.apk',
      'dist/sovra-release.aab',
      'chain/node0/priv_validator_key.json',
      'chain/node0/node_key.json',
    ];

    const hits = findForbiddenStagedFiles(forbiddenSamples);
    expect(hits.length).toBe(forbiddenSamples.length);
    for (const sample of forbiddenSamples) {
      expect(hits.some((h) => h.file === sample)).toBe(true);
    }
  });

  it('allows .env.example and regular source, config, test, and doc files', () => {
    const allowedSamples = [
      '.env.example',
      'docker/.env.example',
      'scripts/infra/prepare-mainnet2-genesis.ts',
      'scripts/security/pre-push-hygiene-check.ts',
      'experimental/sovra-cosmos/app/app.go',
      'docs/OPERATOR_NEXT_STEPS_CHECKLIST.md',
      'tests/security/prepare-mainnet2-genesis.test.ts',
      'apps/sovra-mobile/android/app/src/main/java/network/sovra/mobile/security/SovraBech32.kt',
      '.github/workflows/sovra-cosmos-ci.yml',
      '.gitleaks.toml',
    ];

    const hits = findForbiddenStagedFiles(allowedSamples);
    expect(hits).toEqual([]);
  });

  it('normalizes Windows backslashes and ignores blank entries', () => {
    const hits = findForbiddenStagedFiles([
      '',
      '   ',
      'chain\\mytestnet\\node0\\priv_validator_key.json',
      '.sovra-tls\\server.pem',
    ]);
    expect(hits.map((h) => h.file)).toEqual([
      'chain/mytestnet/node0/priv_validator_key.json',
      '.sovra-tls/server.pem',
    ]);
  });
});
