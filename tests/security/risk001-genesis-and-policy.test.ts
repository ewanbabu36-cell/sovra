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

describe('RISK-001 Stage 3 — Genesis, Security Council, Keystore & CI Policy Behavioral Verification', () => {
  it('enforces root chain/genesis.json compromised-key rejection even with the approved historical exception policy', () => {
    const res = runCli(['--target', 'chain/genesis.json', '--policy', POLICY_PATH, '--json']);
    expect(res.status).toBe(1);
    const out = JSON.parse(res.stdout);
    expect(out.blockingCount).toBe(4);
    expect(out.exemptedCount).toBe(0);
  });

  it('verifies Security Council threshold consistency and confirms root genesis holds 4/5 burned keys while mainnet-node genesis holds 0/5', () => {
    const rootGen = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'chain/genesis.json'), 'utf8'));
    const mainGen = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'chain/sovra-mainnet-node/genesis.json'), 'utf8'));

    for (const [label, gen] of [['root', rootGen], ['mainnet-node', mainGen]] as const) {
      const sc = gen.governance_params.security_council;
      expect(sc.threshold, label).toBe('3-of-5');
      expect(sc.required_approvals, label).toBe(3);
      expect(sc.total_council_seats, label).toBe(5);
      expect(sc.members.length, label).toBe(5);
      const uniquePubs = new Set(sc.members.map((m: any) => String(m.pub_key).toLowerCase()));
      expect(uniquePubs.size, `${label} duplicate council keys`).toBe(5);
    }

    const rootHits = scanTextForCompromisedKeys('chain/genesis.json', JSON.stringify(rootGen.governance_params.security_council));
    const mainHits = scanTextForCompromisedKeys('chain/sovra-mainnet-node/genesis.json', JSON.stringify(mainGen.governance_params.security_council));
    expect(rootHits.length).toBe(4);
    expect(mainHits.length).toBe(0);
  });

  it('proves mainnet-node config.json & keystore hold sovra-mainnet-seed (matching root genesis power=100, NOT mainnet-node val-0..3)', () => {
    const cfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'chain/sovra-mainnet-node/config.json'), 'utf8'));
    const ks = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'chain/sovra-mainnet-node/keyring/validator.keystore'), 'utf8'));
    const rootGen = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'chain/genesis.json'), 'utf8'));
    const mainGen = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'chain/sovra-mainnet-node/genesis.json'), 'utf8'));

    expect(cfg.node_address).toBe(ks.address);
    expect(deriveAddress(ks.pub_key)).toBe(ks.address);
    expect(rootGen.validators.length).toBe(1);
    expect(rootGen.validators[0].name).toBe('sovra-mainnet-seed');
    expect(rootGen.validators[0].address).toBe(cfg.node_address);
    expect(rootGen.validators[0].voting_power).toBe(100);
    expect(mainGen.validators.length).toBe(4);
    expect(mainGen.validators.some((v: any) => v.address === cfg.node_address)).toBe(false);
  });

  it('validates all 5 testnet node configurations are pinned to sovra-testnet-0 and reference burned keys', () => {
    for (let i = 0; i <= 4; i++) {
      const cfgPath = `chain/mytestnet/node${i}/config.json`;
      const cfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), cfgPath), 'utf8'));
      expect(cfg.chain_id).toBe('sovra-testnet-0');
      const hits = scanTextForCompromisedKeys(cfgPath, JSON.stringify(cfg));
      expect(hits.length).toBe(1);
      expect(hits[0]!.reason).toBe('address');
    }
  });

  it('matches all 15 local keystores to derived public identities (6 compromised = 12 hits, 9 non-compromised) without reading ciphertext', () => {
    const ksFiles = [
      'chain/mytestnet/node0/keyring/validator-0.keystore',
      'chain/mytestnet/node1/keyring/validator-1.keystore',
      'chain/mytestnet/node2/keyring/validator-2.keystore',
      'chain/mytestnet/node3/keyring/validator-3.keystore',
      'chain/mytestnet/node4/keyring/validator.keystore',
      'chain/mytestnet/signer0/keyring/validator-0.keystore',
      'chain/rotated_keys/validator-0.keystore',
      'chain/rotated_keys/validator-1.keystore',
      'chain/rotated_keys/validator-2.keystore',
      'chain/rotated_keys/validator-3.keystore',
      'chain/rotated_keystores/validator-0.keystore',
      'chain/rotated_keystores/validator-1.keystore',
      'chain/rotated_keystores/validator-2.keystore',
      'chain/rotated_keystores/validator-3.keystore',
      'chain/sovra-mainnet-node/keyring/validator.keystore',
    ];
    let compromisedFiles = 0;
    let totalKeystoreHits = 0;
    for (const rel of ksFiles) {
      const obj = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8'));
      expect(obj.crypto?.cipher).toBe('aes-256-gcm');
      expect(obj.crypto?.kdf).toBe('scrypt');
      expect(deriveAddress(obj.pub_key)).toBe(obj.address);
      const hits = scanTextForCompromisedKeys(rel, JSON.stringify({ address: obj.address, pub_key: obj.pub_key }));
      if (hits.length > 0) compromisedFiles++;
      totalKeystoreHits += hits.length;
    }
    expect(ksFiles.length).toBe(15);
    expect(compromisedFiles).toBe(6);
    expect(totalKeystoreHits).toBe(12);
  });

  it('enforces CI exception policy: permits documented historical JSON fixtures, blocks keystores, production paths, and plaintext private keys', () => {
    const policy = JSON.parse(fs.readFileSync(POLICY_PATH, 'utf8')) as DenylistPolicy;
    expect(validateDenylistPolicy(policy).valid).toBe(true);

    // 1. Historical fixture exception works for public metadata only
    const histHits = scanTextForCompromisedKeys(
      'chain/mytestnet/node0/config.json',
      JSON.stringify({ node_address: COMPROMISED_VALIDATOR_DENYLIST[0]!.address }),
    );
    const applied = applyPolicyToHits(histHits, policy, false);
    expect(applied.blocking.length).toBe(0);
    expect(applied.exempted.length).toBe(1);

    // 2. --no-exceptions rejects historical fixture too
    expect(applyPolicyToHits(histHits, policy, true).blocking.length).toBe(1);

    // 3. Plaintext private key is NEVER exempted even in an excepted path
    const privHits = scanTextForCompromisedKeys(
      'chain/mytestnet/node0/config.json',
      JSON.stringify({ priv_key: 'SYNTHETIC_DUMMY_NOT_REAL_1234567890' }),
    );
    expect(privHits.some((h) => h.reason === 'plaintext_private_key')).toBe(true);
    expect(applyPolicyToHits(privHits, policy, false).blocking.length).toBe(1);

    // 4. Policy attempting to exempt root chain/genesis.json or a .keystore MUST fail validation
    const badProdPolicy: DenylistPolicy = {
      ...policy,
      historicalExceptions: [
        { path: 'chain/genesis.json', justification: 'bad', approvedBy: 'none', expiresOn: '2027-01-01', allowOnlyPublicMetadata: true },
      ],
    };
    expect(validateDenylistPolicy(badProdPolicy).valid).toBe(false);
    const badKsPolicy: DenylistPolicy = {
      ...policy,
      historicalExceptions: [
        { path: 'chain/mytestnet/node0/keyring/validator-0.keystore', justification: 'bad', approvedBy: 'none', expiresOn: '2027-01-01', allowOnlyPublicMetadata: true },
      ],
    };
    expect(validateDenylistPolicy(badKsPolicy).valid).toBe(false);
  });

  it('handles false positives (benign 64-hex hash) and malformed/missing inputs cleanly', () => {
    const benignHash = crypto.createHash('sha256').update('benign-not-a-validator-key').digest('hex');
    expect(scanTextForCompromisedKeys('benign.json', JSON.stringify({ block_hash: benignHash })).length).toBe(0);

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
});
