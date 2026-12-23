/**
 * @file tests/security/prepare-mainnet2-genesis.test.ts
 * Verifies the dry-run-only `sovra-mainnet-2` genesis ceremony builder & validator.
 */

import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  buildDryRunMainnet2Genesis,
  isForbiddenOutputPath,
  type Mainnet2CeremonyManifest,
} from '../../scripts/infra/prepare-mainnet2-genesis.ts';
import { encodeCosmosBech32 } from '../../scripts/core/monetary-policy.ts';
import { COMPROMISED_VALIDATOR_DENYLIST } from '../../scripts/security/check-compromised-validator-keys.ts';

function freshEd25519PubHex(): string {
  const { publicKey } = crypto.generateKeyPairSync('ed25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  return spki.subarray(-32).toString('hex');
}

function makeValidManifest(): Mainnet2CeremonyManifest {
  const addr1 = encodeCosmosBech32('sovra', crypto.randomBytes(20));
  const addr2 = encodeCosmosBech32('sovra', crypto.randomBytes(20));
  return {
    chain_id: 'sovra-mainnet-2',
    genesis_time: '2027-01-15T00:00:00Z',
    max_gas: 50_000_000,
    fee_burn_bps: 5000,
    required_approvals: 3,
    timelock_delay_seconds: 86_400,
    sunset_height: 5_000_000,
    validators: [0, 1, 2, 3].map((i) => ({
      moniker: `org-${i}-val`,
      pub_key_hex: freshEd25519PubHex(),
      power: 1000,
    })),
    security_council: [1, 2, 3, 4, 5].map((seat) => ({
      seat,
      did: `did:sovra:mainnet2-council-${seat}`,
      label: `seat-${seat}`,
      pub_key_hex: freshEd25519PubHex(),
    })),
    accounts: [
      { address: addr1, amount_usov: '20000000000000' },
      { address: addr2, amount_usov: '10000000000000' },
    ],
  };
}

describe('Dry-Run sovra-mainnet-2 Genesis Ceremony Builder', () => {
  it('1. Validates clean public-key manifest and produces deterministic SHA-256 checksum', () => {
    const manifest = makeValidManifest();
    const r1 = buildDryRunMainnet2Genesis(manifest);
    const r2 = buildDryRunMainnet2Genesis({ ...manifest, validators: [...manifest.validators].reverse() });
    expect(r1.ok).toBe(true);
    expect(r1.errors).toEqual([]);
    expect(r1.totalAccountsUsov).toBe('30000000000000');
    expect(r1.sha256).toMatch(/^[0-9A-F]{64}$/);
    // Canonical sorting guarantees identical checksum regardless of validator input order!
    expect(r2.sha256).toBe(r1.sha256);
  });

  it('2. Rejects RISK-001 burned validator/council addresses', () => {
    const manifest = makeValidManifest();
    manifest.security_council[0]!.did = COMPROMISED_VALIDATOR_DENYLIST[0]!.address;
    const res = buildDryRunMainnet2Genesis(manifest);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('RISK001_DENYLIST_HIT'))).toBe(true);
  });

  it('3. Rejects 100T != 30T GenesisCap supply mismatch', () => {
    const manifest = makeValidManifest();
    manifest.accounts[0]!.amount_usov = '90000000000000'; // total = 100T != 30T
    const res = buildDryRunMainnet2Genesis(manifest);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('GENESIS_CAP_VIOLATION'))).toBe(true);
  });

  it('4. Rejects unbounded max_gas = -1 and legacy sovra-mainnet-1 chain_id', () => {
    const manifest = makeValidManifest();
    manifest.max_gas = -1;
    manifest.chain_id = 'sovra-mainnet-1';
    const res = buildDryRunMainnet2Genesis(manifest);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('INVALID_MAX_GAS'))).toBe(true);
    expect(res.errors.some((e) => e.includes('INVALID_CHAIN_ID'))).toBe(true);
  });

  it('5. Fails closed on private-key / mnemonic fields anywhere in manifest & protects chain/ paths', () => {
    const manifest = makeValidManifest() as any;
    manifest.validators[0].priv_key = 'should_never_exist';
    manifest.security_council[0].mnemonic = 'abandon abandon abandon';
    const res = buildDryRunMainnet2Genesis(manifest);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('FORBIDDEN_SECRET_FIELD') && e.includes('priv_key'))).toBe(true);
    expect(res.errors.some((e) => e.includes('FORBIDDEN_SECRET_FIELD') && e.includes('mnemonic'))).toBe(true);

    expect(isForbiddenOutputPath('D:/Sovra/chain/genesis.json')).toBe(true);
    expect(isForbiddenOutputPath('D:/Sovra/chain/sovra-mainnet-node/genesis.json')).toBe(true);
    expect(isForbiddenOutputPath('D:/Temp/dryrun-mainnet2.json')).toBe(false);
  });

  it('6. Rejects duplicate, zero, and negative genesis account amounts', () => {
    const dupManifest = makeValidManifest();
    dupManifest.accounts.push({ address: dupManifest.accounts[0]!.address, amount_usov: '100' });
    const dupRes = buildDryRunMainnet2Genesis(dupManifest);
    expect(dupRes.ok).toBe(false);
    expect(dupRes.errors.some((e) => e.includes('DUPLICATE_ACCOUNT_ADDRESS'))).toBe(true);

    const zeroNegManifest = makeValidManifest();
    zeroNegManifest.accounts[0]!.amount_usov = '0';
    zeroNegManifest.accounts[1]!.amount_usov = '-500';
    const znRes = buildDryRunMainnet2Genesis(zeroNegManifest);
    expect(znRes.ok).toBe(false);
    expect(znRes.errors.filter((e) => e.includes('INVALID_ACCOUNT_AMOUNT')).length).toBe(2);
  });

  it('7. CLI smoke test produces deterministic SHA-256 across 2 runs, refuses chain/, and reports invalid JSON cleanly', () => {
    const cliPath = path.resolve(process.cwd(), 'scripts/infra/prepare-mainnet2-genesis.ts');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-mainnet2-cli-'));
    try {
      const manifestPath = path.join(tmpDir, 'manifest.json');
      const out1 = path.join(tmpDir, 'run1.json');
      const out2 = path.join(tmpDir, 'run2.json');
      const badJsonPath = path.join(tmpDir, 'bad.json');

      fs.writeFileSync(manifestPath, JSON.stringify(makeValidManifest(), null, 2), 'utf8');
      fs.writeFileSync(badJsonPath, '{ invalid json', 'utf8');

      const r1 = spawnSync(process.execPath, ['--experimental-strip-types', cliPath, '--manifest', manifestPath, '--out-dryrun', out1], {
        encoding: 'utf8',
      });
      const r2 = spawnSync(process.execPath, ['--experimental-strip-types', cliPath, '--manifest', manifestPath, '--out-dryrun', out2], {
        encoding: 'utf8',
      });
      expect(r1.status).toBe(0);
      expect(r2.status).toBe(0);

      const j1 = JSON.parse(r1.stdout);
      const j2 = JSON.parse(r2.stdout);
      expect(j1.dry_run_only).toBe(true);
      expect(j1.sha256).toMatch(/^[0-9A-F]{64}$/);
      expect(j2.sha256).toBe(j1.sha256);
      expect(fs.readFileSync(out1, 'utf8')).toBe(fs.readFileSync(out2, 'utf8'));

      // Refuse output inside legacy read-only chain/
      const refuse = spawnSync(process.execPath, [
        '--experimental-strip-types',
        cliPath,
        '--manifest',
        manifestPath,
        '--out-dryrun',
        path.resolve(process.cwd(), 'chain/genesis.json'),
      ], { encoding: 'utf8' });
      expect(refuse.status).toBe(2);
      expect(refuse.stderr).toContain('[REFUSED]');

      // Clean error + usage on invalid JSON (no raw stack trace)
      const bad = spawnSync(process.execPath, [
        '--experimental-strip-types',
        cliPath,
        '--manifest',
        badJsonPath,
      ], { encoding: 'utf8' });
      expect(bad.status).toBe(2);
      expect(bad.stderr).toContain('Invalid manifest JSON');
      expect(bad.stderr).toContain('Usage:');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
