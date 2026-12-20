import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  COMPROMISED_VALIDATOR_DENYLIST,
  scanTextForCompromisedKeys,
} from '../../scripts/security/check-compromised-validator-keys.ts';

const SCRIPT = path.resolve(process.cwd(), 'scripts/security/check-compromised-validator-keys.ts');

describe('RISK-001 — Compromised validator key denylist & genesis CI guard', () => {
  it('tracks all 5 burned 9bc310b public fingerprints/addresses with zero private keys', () => {
    expect(COMPROMISED_VALIDATOR_DENYLIST.length).toBe(5);
    for (const entry of COMPROMISED_VALIDATOR_DENYLIST) {
      expect(Object.keys(entry).sort()).toEqual(['address', 'sha256Fp16', 'sourcePath']);
    }
    const src = fs.readFileSync(SCRIPT, 'utf8');
    expect(src).not.toMatch(/"priv_key"\s*:\s*"[0-9a-fA-F]{32,}"/);
  });

  it('rejects synthetic genesis/config containing any burned address or pubkey fingerprint', () => {
    for (const entry of COMPROMISED_VALIDATOR_DENYLIST) {
      const hits = scanTextForCompromisedKeys('synthetic.json', JSON.stringify({ validator: entry.address }));
      expect(hits.length).toBe(1);
      expect(hits[0]!.reason).toBe('address');
    }
    const pubHits = scanTextForCompromisedKeys(
      'synthetic-pub.json',
      JSON.stringify({ pub_key: '50dec499bc1281f64488a3ca9500c9c1a4eea67f5147af0450ee0deebf8601be' }),
    );
    expect(pubHits.length).toBe(1);
    expect(pubHits[0]!.reason).toBe('pubkey_fingerprint');
  });

  it('passes chain/sovra-mainnet-node/genesis.json cleanly (exit 0)', () => {
    const res = spawnSync(process.execPath, ['--experimental-strip-types', SCRIPT, '--target', 'chain/sovra-mainnet-node/genesis.json'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('[OK]');
  });

  it('accurately flags compromised Security Council keys in root chain/genesis.json (exit 1 until owner rotates)', () => {
    const res = spawnSync(process.execPath, ['--experimental-strip-types', SCRIPT, '--target', 'chain/genesis.json'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    // Honest state check: root chain/genesis.json currently holds 4 burned 9bc310b keys in governance_params.security_council.
    // Once owner approves rotating root chain/genesis.json, flip this expectation to 0.
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('pubkey_fingerprint');
  });
});
