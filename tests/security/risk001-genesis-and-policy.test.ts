import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  COMPROMISED_VALIDATOR_DENYLIST,
  applyPolicyToHits,
  scanTextForCompromisedKeys,
  validateDenylistPolicy,
  type DenylistPolicy,
} from '../../scripts/security/check-compromised-validator-keys.ts';

const SCRIPT = path.resolve(process.cwd(), 'scripts/security/check-compromised-validator-keys.ts');
const POLICY_PATH = path.resolve(process.cwd(), 'scripts/security/risk001-denylist-policy.json');

function deriveAddress(pubKeyHex: string): string {
  const digest = crypto.createHash('sha256').update(Buffer.from(pubKeyHex, 'hex')).digest('hex').slice(0, 40);
  return `sovra1${digest}`;
}

function runCli(args: string[]) {
  return spawnSync(process.execPath, ['--experimental-strip-types', SCRIPT, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
}

function makeSignedTestPolicy(overrides: Partial<DenylistPolicy['historicalExceptions'][number]> = {}): DenylistPolicy {
  return {
    version: 2,
    productionCriticalPatterns: [
      'chain/genesis.json',
      'chain/sovra-mainnet-node/genesis.json',
      'chain/sovra-mainnet-node/config.json',
      'chain/sovra-mainnet-node/keyring/',
      'deploy/',
      'docker/',
      'infra/',
    ],
    historicalExceptions: [
      {
        path: 'chain/mytestnet/node0/config.json',
        allowedFingerprints: ['2a806ca82d506a02'],
        justification: 'Synthetic unit-test fixture for approved historical loopback config',
        owner: 'security-team-fixture',
        approvedBy: 'test-approver@example.invalid (TEST-TICKET-001)',
        expiresOn: '2027-03-31',
        activeDeploymentExclusion: 'Loopback test fixture excluded from deploy/, docker/, infra/',
        ciBehaviorAfterExpiry: 'FAIL_CLOSED',
        allowOnlyPublicMetadata: true,
        ...overrides,
      },
    ],
  };
}

describe('RISK-001 Stage 3/4 — Genesis, Security Council, Keystore & Hardened CI Policy Verification', () => {
  it('rejects the repository policy file because all 11 entries are still PENDING_OWNER_SIGN_OFF / unsigned (exit 2)', () => {
    const rawPolicy = JSON.parse(fs.readFileSync(POLICY_PATH, 'utf8')) as DenylistPolicy;
    const validation = validateDenylistPolicy(rawPolicy, { asOfDate: '2026-12-20' });
    expect(validation.valid).toBe(false);
    expect(validation.errors.filter((e) => e.startsWith('UNSIGNED_EXCEPTION')).length).toBe(11);
    expect(validation.errors.filter((e) => e.startsWith('MISSING_OWNER')).length).toBe(11);

    const cli = runCli(['--all', '--policy', POLICY_PATH, '--as-of', '2026-12-20']);
    expect(cli.status).toBe(2);
    expect(cli.stderr).toContain('UNSIGNED_EXCEPTION');
  });

  it('Scenario 1: allows an approved, unexpired, fingerprint-scoped historical fixture (CLI exit 0)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-r001-ok-'));
    try {
      const policyFile = path.join(tmp, 'approved.json');
      fs.writeFileSync(policyFile, JSON.stringify(makeSignedTestPolicy(), null, 2));
      const res = runCli([
        '--target',
        'chain/mytestnet/node0/config.json',
        '--policy',
        policyFile,
        '--as-of',
        '2026-12-20',
        '--json',
      ]);
      expect(res.status).toBe(0);
      const out = JSON.parse(res.stdout);
      expect(out.blockingCount).toBe(0);
      expect(out.exemptedCount).toBe(1);

      // Mismatched fingerprint on same approved path MUST still block
      const extraHit = scanTextForCompromisedKeys(
        'chain/mytestnet/node0/config.json',
        JSON.stringify({ extra_addr: COMPROMISED_VALIDATOR_DENYLIST[1]!.address }),
      );
      const appliedMismatch = applyPolicyToHits(extraHit, makeSignedTestPolicy(), false, { asOfDate: '2026-12-20' });
      expect(appliedMismatch.blocking.length).toBe(1);
      expect(appliedMismatch.exempted.length).toBe(0);

      // --no-exceptions overrides approval
      const resNoExc = runCli(['--target', 'chain/mytestnet/node0/config.json', '--policy', policyFile, '--as-of', '2026-12-20', '--no-exceptions']);
      expect(resNoExc.status).toBe(1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Scenario 2: rejects unsigned / PENDING_OWNER_SIGN_OFF exceptions in both validator and applyPolicyToHits', () => {
    const unsigned = makeSignedTestPolicy({ approvedBy: 'PENDING_OWNER_SIGN_OFF' });
    const v = validateDenylistPolicy(unsigned, { asOfDate: '2026-12-20' });
    expect(v.valid).toBe(false);
    expect(v.errors.some((e) => e.includes('UNSIGNED_EXCEPTION'))).toBe(true);

    const hits = scanTextForCompromisedKeys(
      'chain/mytestnet/node0/config.json',
      JSON.stringify({ node_address: COMPROMISED_VALIDATOR_DENYLIST[0]!.address }),
    );
    const applied = applyPolicyToHits(hits, unsigned, false, { asOfDate: '2026-12-20' });
    expect(applied.blocking.length).toBe(1);
    expect(applied.exempted.length).toBe(0);
  });

  it('Scenario 3: fails closed on expired exceptions (after expiresOn) in CLI (exit 2) and applyPolicyToHits', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-r001-exp-'));
    try {
      const policyFile = path.join(tmp, 'exp.json');
      const policy = makeSignedTestPolicy({ expiresOn: '2026-12-01' });
      fs.writeFileSync(policyFile, JSON.stringify(policy, null, 2));

      const res = runCli([
        '--target',
        'chain/mytestnet/node0/config.json',
        '--policy',
        policyFile,
        '--as-of',
        '2026-12-20',
      ]);
      expect(res.status).toBe(2);
      expect(res.stderr).toContain('EXPIRED_EXCEPTION');

      const hits = scanTextForCompromisedKeys(
        'chain/mytestnet/node0/config.json',
        JSON.stringify({ node_address: COMPROMISED_VALIDATOR_DENYLIST[0]!.address }),
      );
      const applied = applyPolicyToHits(hits, policy, false, { asOfDate: '2026-12-20' });
      expect(applied.blocking.length).toBe(1);
      expect(applied.exempted.length).toBe(0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Scenario 4: blocks compromised active genesis (chain/genesis.json) even under an otherwise valid signed policy', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-r001-gen-'));
    try {
      const policyFile = path.join(tmp, 'signed.json');
      fs.writeFileSync(policyFile, JSON.stringify(makeSignedTestPolicy(), null, 2));
      const res = runCli(['--target', 'chain/genesis.json', '--policy', policyFile, '--as-of', '2026-12-20', '--json']);
      expect(res.status).toBe(1);
      const out = JSON.parse(res.stdout);
      expect(out.blockingCount).toBe(4);
      expect(out.exemptedCount).toBe(0);

      // Policy trying to exempt root chain/genesis.json or infra/ fails validation
      const badProd = makeSignedTestPolicy({ path: 'chain/genesis.json' });
      expect(validateDenylistPolicy(badProd, { asOfDate: '2026-12-20' }).valid).toBe(false);
      const badInfra = makeSignedTestPolicy({ path: 'infra/terraform/environments/production-federation/main.tf' });
      expect(validateDenylistPolicy(badInfra, { asOfDate: '2026-12-20' }).valid).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Scenario 5: blocks compromised validator config in production paths (cannot be exempted)', () => {
    const badCfg = makeSignedTestPolicy({ path: 'chain/sovra-mainnet-node/config.json' });
    expect(validateDenylistPolicy(badCfg, { asOfDate: '2026-12-20' }).valid).toBe(false);

    const hits = scanTextForCompromisedKeys(
      'chain/sovra-mainnet-node/config.json',
      JSON.stringify({ node_address: COMPROMISED_VALIDATOR_DENYLIST[0]!.address }),
    );
    const applied = applyPolicyToHits(hits, makeSignedTestPolicy(), false, { asOfDate: '2026-12-20' });
    expect(applied.blocking.length).toBe(1);
    expect(applied.exempted.length).toBe(0);
  });

  it('Scenario 6: blocks compromised keystore identity even if named in policy', () => {
    const badKs = makeSignedTestPolicy({ path: 'chain/mytestnet/node0/keyring/validator-0.keystore' });
    expect(validateDenylistPolicy(badKs, { asOfDate: '2026-12-20' }).valid).toBe(false);

    const res = runCli(['--target', 'chain/mytestnet/node0/keyring/validator-0.keystore', '--json']);
    expect(res.status).toBe(1);
    const out = JSON.parse(res.stdout);
    expect(out.blockingCount).toBe(2);
    expect(out.exemptedCount).toBe(0);
  });

  it('Scenario 7: blocks newly introduced plaintext private key (JSON, unquoted hex, PEM) even in an approved path', () => {
    const signed = makeSignedTestPolicy();
    const jsonPrivHits = scanTextForCompromisedKeys(
      'chain/mytestnet/node0/config.json',
      JSON.stringify({ priv_key: 'SYNTHETIC_DUMMY_NOT_REAL_1234567890' }),
    );
    expect(jsonPrivHits.some((h) => h.reason === 'plaintext_private_key')).toBe(true);
    expect(applyPolicyToHits(jsonPrivHits, signed, false, { asOfDate: '2026-12-20' }).blocking.length).toBe(1);

    const yamlPrivHits = scanTextForCompromisedKeys(
      'chain/mytestnet/node0/config.json',
      `priv_key_hex: ${'ab'.repeat(32)}`,
    );
    expect(yamlPrivHits.some((h) => h.reason === 'plaintext_private_key')).toBe(true);

    const pemHits = scanTextForCompromisedKeys(
      'chain/mytestnet/node0/config.json',
      '-----BEGIN PRIVATE KEY-----\nSYNTHETIC\n-----END PRIVATE KEY-----',
    );
    expect(pemHits.some((h) => h.reason === 'plaintext_private_key')).toBe(true);
  });

  it('Scenario 8: handles malformed policy JSON, missing schema fields, benign hashes, and missing targets', () => {
    const benignHash = crypto.createHash('sha256').update('benign-not-a-validator-key').digest('hex');
    expect(scanTextForCompromisedKeys('benign.json', JSON.stringify({ block_hash: benignHash })).length).toBe(0);

    expect(validateDenylistPolicy(makeSignedTestPolicy({ allowedFingerprints: [] }), { asOfDate: '2026-12-20' }).valid).toBe(false);
    expect(validateDenylistPolicy(makeSignedTestPolicy({ owner: 'TBD' }), { asOfDate: '2026-12-20' }).valid).toBe(false);
    expect(validateDenylistPolicy(makeSignedTestPolicy({ activeDeploymentExclusion: '' }), { asOfDate: '2026-12-20' }).valid).toBe(false);
    expect(validateDenylistPolicy(makeSignedTestPolicy({ ciBehaviorAfterExpiry: 'WARN' as any }), { asOfDate: '2026-12-20' }).valid).toBe(false);
    expect(validateDenylistPolicy(makeSignedTestPolicy({ expiresOn: '2026-02-31' }), { asOfDate: '2026-12-20' }).valid).toBe(false);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-bad-policy-'));
    try {
      const badPolicyFile = path.join(tmp, 'bad.json');
      fs.writeFileSync(badPolicyFile, '{ not valid json');
      const r1 = runCli(['--target', 'chain/sovra-mainnet-node/genesis.json', '--policy', badPolicyFile]);
      expect(r1.status).toBe(2);
      expect(r1.stderr).toContain('POLICY_ERROR');

      const r2 = runCli(['--target', path.join(tmp, 'does-not-exist.json')]);
      expect(r2.status).toBe(2);
      expect(r2.stderr).toContain('INPUT_ERROR');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('verifies Security Council threshold consistency, genesis cap divergence, and all 15 keystores', () => {
    const rootGen = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'chain/genesis.json'), 'utf8'));
    const mainGen = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'chain/sovra-mainnet-node/genesis.json'), 'utf8'));
    const cfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'chain/sovra-mainnet-node/config.json'), 'utf8'));
    const mainKs = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'chain/sovra-mainnet-node/keyring/validator.keystore'), 'utf8'));

    // Root accounts sum == 30T uSOV (GenesisCap); mainnet-node sums == 100T uSOV (fails InitGenesis!)
    const sum = (acc: Record<string, string>) => Object.values(acc).reduce((a, b) => a + BigInt(b), 0n);
    expect(sum(rootGen.accounts)).toBe(30_000_000_000_000n);
    expect(sum(mainGen.accounts)).toBe(100_000_000_000_000n);

    // config.json & keystore match root genesis sovra-mainnet-seed, NOT mainnet-node val-0..3
    expect(cfg.node_address).toBe(mainKs.address);
    expect(deriveAddress(mainKs.pub_key)).toBe(mainKs.address);
    expect(rootGen.validators[0].address).toBe(cfg.node_address);
    expect(mainGen.validators.some((v: any) => v.address === cfg.node_address)).toBe(false);

    // Verify 4 rotated_keys use incompatible 48B ciphertext / kdfparams schema, while 11 others match Go 80B / scrypt_params
    const incompatible4 = [0, 1, 2, 3].map((i) => `chain/rotated_keys/validator-${i}.keystore`);
    for (const rel of incompatible4) {
      const ks = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8'));
      expect(ks.crypto.ciphertext.length / 2).toBe(48);
      expect(ks.crypto.kdfparams).toBeDefined();
      expect(ks.crypto.scrypt_params).toBeUndefined();
    }
    const goCompatible11 = [
      'chain/mytestnet/node0/keyring/validator-0.keystore',
      'chain/mytestnet/node1/keyring/validator-1.keystore',
      'chain/mytestnet/node2/keyring/validator-2.keystore',
      'chain/mytestnet/node3/keyring/validator-3.keystore',
      'chain/mytestnet/node4/keyring/validator.keystore',
      'chain/mytestnet/signer0/keyring/validator-0.keystore',
      'chain/rotated_keystores/validator-0.keystore',
      'chain/rotated_keystores/validator-1.keystore',
      'chain/rotated_keystores/validator-2.keystore',
      'chain/rotated_keystores/validator-3.keystore',
      'chain/sovra-mainnet-node/keyring/validator.keystore',
    ];
    let compromisedFiles = 0;
    for (const rel of goCompatible11) {
      const ks = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8'));
      expect(ks.crypto.ciphertext.length / 2).toBe(80);
      expect(ks.crypto.scrypt_params).toBeDefined();
      expect(deriveAddress(ks.pub_key)).toBe(ks.address);
      if (scanTextForCompromisedKeys(rel, JSON.stringify({ address: ks.address, pub_key: ks.pub_key })).length > 0) {
        compromisedFiles++;
      }
    }
    expect(compromisedFiles).toBe(6);

    // Flag that packages/identity/src/governance/multi-party-approval.ts still embeds 4 burned keys
    const codeScan = runCli(['--include-code', '--target', 'chain/sovra-mainnet-node/genesis.json', '--json']);
    expect(codeScan.status).toBe(1);
    const codeOut = JSON.parse(codeScan.stdout);
    expect(codeOut.blocking.some((h: any) => h.file === 'packages/identity/src/governance/multi-party-approval.ts')).toBe(true);
  });
});
