/**
 * @file scripts/security/check-compromised-validator-keys.ts
 * Automated RISK-001 CI Denylist Gate: rejects any genesis or validator config referencing
 * the 5 permanently burned plaintext Ed25519 keys exposed in Git history (9bc310b),
 * and rejects any newly introduced plaintext private-key material in config/JSON artifacts.
 *
 * ZERO private keys are stored in this file (public-key fingerprints & addresses only).
 *
 * Usage:
 *   node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --target chain/sovra-mainnet-node/genesis.json
 *   node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --all [--policy scripts/security/risk001-denylist-policy.json] [--no-exceptions] [--json]
 * Exit codes:
 *   0 = clean (or only explicitly allowed historical fixture exceptions under valid policy)
 *   1 = denylist or plaintext private-key violation detected
 *   2 = invalid policy (e.g., attempting to exempt a production-critical path) or malformed input
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface CompromisedKeyEntry {
  sourcePath: string;
  address: string;
  sha256Fp16: string;
}

export const COMPROMISED_VALIDATOR_DENYLIST: readonly CompromisedKeyEntry[] = [
  {
    sourcePath: 'chain/mytestnet/node0/validator-0.key.json',
    address: 'sovra12a806ca82d506a025d580d40600abc77a69e10e7',
    sha256Fp16: '2a806ca82d506a02',
  },
  {
    sourcePath: 'chain/mytestnet/node1/validator-1.key.json',
    address: 'sovra1664a83c922035ce28bb723e4e92aed1e60e26ea1',
    sha256Fp16: '664a83c922035ce2',
  },
  {
    sourcePath: 'chain/mytestnet/node2/validator-2.key.json',
    address: 'sovra1cb55be9a3d2afab1c9bcbffb88367bec797d11cb',
    sha256Fp16: 'cb55be9a3d2afab1',
  },
  {
    sourcePath: 'chain/mytestnet/node3/validator-3.key.json',
    address: 'sovra1d96f6140a4c4ae797d9e3a5badf467eb756d3d20',
    sha256Fp16: 'd96f6140a4c4ae79',
  },
  {
    sourcePath: 'chain/mytestnet/node4/validator.key.json',
    address: 'sovra1d59f04a06ab02d384cd7f52e16fa76024dbd4372',
    sha256Fp16: 'd59f04a06ab02d38',
  },
];

export interface DenylistHit {
  file: string;
  sourcePath: string;
  reason: 'address' | 'pubkey_fingerprint' | 'plaintext_private_key';
  matchValue: string;
  exempted?: boolean;
  exemptionReason?: string;
}

export interface DenylistPolicy {
  version: number;
  productionCriticalPatterns: string[];
  historicalExceptions: Array<{
    path: string;
    justification: string;
    approvedBy: string;
    expiresOn: string;
    allowOnlyPublicMetadata: boolean;
  }>;
}

export const IMMUTABLE_PRODUCTION_PATHS = [
  'chain/genesis.json',
  'chain/sovra-mainnet-node/genesis.json',
  'chain/sovra-mainnet-node/config.json',
  'deploy/',
  'docker/',
];

function normalizeRel(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isProductionCriticalPath(relPath: string, extraPatterns: string[] = []): boolean {
  const norm = normalizeRel(relPath).toLowerCase();
  const patterns = [...IMMUTABLE_PRODUCTION_PATHS, ...extraPatterns].map((p) => normalizeRel(p).toLowerCase());
  return patterns.some((pat) => (pat.endsWith('/') ? norm.startsWith(pat) : norm === pat));
}

export function validateDenylistPolicy(policy: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!policy || typeof policy !== 'object') {
    return { valid: false, errors: ['Policy must be a JSON object'] };
  }
  const p = policy as Partial<DenylistPolicy>;
  if (typeof p.version !== 'number') errors.push('Policy version must be a number');
  if (!Array.isArray(p.productionCriticalPatterns)) errors.push('productionCriticalPatterns must be an array');
  if (!Array.isArray(p.historicalExceptions)) errors.push('historicalExceptions must be an array');
  if (errors.length > 0) return { valid: false, errors };

  for (const ex of p.historicalExceptions!) {
    if (!ex?.path || !ex?.justification || !ex?.approvedBy || !ex?.expiresOn) {
      errors.push(`Incomplete exception entry: ${JSON.stringify(ex?.path || '<missing>')}`);
      continue;
    }
    if (isProductionCriticalPath(ex.path, p.productionCriticalPatterns)) {
      errors.push(`POLICY_VIOLATION: production-critical path '${ex.path}' cannot be exempted`);
    }
    if (ex.path.toLowerCase().endsWith('.keystore')) {
      errors.push(`POLICY_VIOLATION: secret-bearing keystore '${ex.path}' cannot be exempted`);
    }
    if (ex.allowOnlyPublicMetadata !== true) {
      errors.push(`POLICY_VIOLATION: exception '${ex.path}' must set allowOnlyPublicMetadata=true`);
    }
  }
  return { valid: errors.length === 0, errors };
}

export function scanTextForCompromisedKeys(fileLabel: string, rawText: string): DenylistHit[] {
  const hits: DenylistHit[] = [];
  const normFile = normalizeRel(fileLabel);
  const lower = rawText.toLowerCase();
  const fpMap = new Map<string, CompromisedKeyEntry>(COMPROMISED_VALIDATOR_DENYLIST.map((e) => [e.sha256Fp16, e]));

  // Detect newly introduced plaintext private keys (never allow exemptions, never print value!)
  if (/"(priv_key|private_key|privKeyHex)"\s*:\s*"[^"]{16,}"/i.test(rawText) || /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(rawText)) {
    hits.push({
      file: normFile,
      sourcePath: 'plaintext-secret-pattern',
      reason: 'plaintext_private_key',
      matchValue: '[REDACTED_PRIVATE_KEY_FIELD]',
    });
  }

  for (const entry of COMPROMISED_VALIDATOR_DENYLIST) {
    if (lower.includes(entry.address)) {
      hits.push({ file: normFile, sourcePath: entry.sourcePath, reason: 'address', matchValue: entry.address });
    }
  }

  const hexCandidates = new Set(lower.match(/\b[0-9a-f]{64}\b/g) || []);
  for (const cand of hexCandidates) {
    const fp16 = crypto.createHash('sha256').update(Buffer.from(cand, 'hex')).digest('hex').slice(0, 16);
    const matched = fpMap.get(fp16);
    if (matched) {
      hits.push({ file: normFile, sourcePath: matched.sourcePath, reason: 'pubkey_fingerprint', matchValue: fp16 });
    }
  }
  return hits;
}

export function applyPolicyToHits(
  hits: DenylistHit[],
  policy: DenylistPolicy | null,
  noExceptions: boolean,
): { blocking: DenylistHit[]; exempted: DenylistHit[] } {
  if (!policy || noExceptions) {
    return { blocking: hits, exempted: [] };
  }
  const exMap = new Map(policy.historicalExceptions.map((e) => [normalizeRel(e.path), e]));
  const blocking: DenylistHit[] = [];
  const exempted: DenylistHit[] = [];

  for (const h of hits) {
    // Never exempt plaintext private keys or production-critical paths
    if (h.reason === 'plaintext_private_key' || isProductionCriticalPath(h.file, policy.productionCriticalPatterns)) {
      blocking.push(h);
      continue;
    }
    const ex = exMap.get(normalizeRel(h.file));
    if (ex && ex.allowOnlyPublicMetadata) {
      exempted.push({ ...h, exempted: true, exemptionReason: `${ex.justification} (expires ${ex.expiresOn})` });
    } else {
      blocking.push(h);
    }
  }
  return { blocking, exempted };
}

function collectConfigFiles(rootDir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(rootDir)) return out;
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      if (['data', 'static', 'node_modules'].includes(entry.name)) continue;
      out.push(...collectConfigFiles(full));
    } else if (/\.(json|toml|ya?ml|conf|keystore)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const isDirectExec = process.argv[1] && path.resolve(process.argv[1]).endsWith('check-compromised-validator-keys.ts');
if (isDirectExec) {
  const args = process.argv.slice(2);
  const targets: string[] = [];
  let policyPath: string | null = null;
  let noExceptions = false;
  let jsonOut = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--target' && args[i + 1]) {
      targets.push(path.resolve(process.cwd(), args[++i]!));
    } else if (args[i] === '--policy' && args[i + 1]) {
      policyPath = path.resolve(process.cwd(), args[++i]!);
    } else if (args[i] === '--no-exceptions') {
      noExceptions = true;
    } else if (args[i] === '--json') {
      jsonOut = true;
    } else if (args[i] === '--all') {
      targets.push(
        ...collectConfigFiles(path.resolve(process.cwd(), 'chain')),
        ...collectConfigFiles(path.resolve(process.cwd(), 'deploy')),
        ...collectConfigFiles(path.resolve(process.cwd(), 'docker')),
      );
    }
  }
  if (targets.length === 0) {
    targets.push(path.resolve(process.cwd(), 'chain/sovra-mainnet-node/genesis.json'));
  }

  let policy: DenylistPolicy | null = null;
  if (policyPath) {
    try {
      const parsed = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
      const val = validateDenylistPolicy(parsed);
      if (!val.valid) {
        console.error(`[POLICY_ERROR] Invalid denylist policy (${policyPath}):\n  - ${val.errors.join('\n  - ')}`);
        process.exit(2);
      }
      policy = parsed as DenylistPolicy;
    } catch (err: any) {
      console.error(`[POLICY_ERROR] Failed reading policy '${policyPath}': ${err?.message || err}`);
      process.exit(2);
    }
  }

  const allHits: DenylistHit[] = [];
  for (const file of targets) {
    if (!fs.existsSync(file)) {
      console.error(`[INPUT_ERROR] Target file does not exist: ${file}`);
      process.exit(2);
    }
    allHits.push(...scanTextForCompromisedKeys(path.relative(process.cwd(), file), fs.readFileSync(file, 'utf8')));
  }

  const { blocking, exempted } = applyPolicyToHits(allHits, policy, noExceptions);

  if (jsonOut) {
    console.log(JSON.stringify({ scannedFiles: targets.length, blockingCount: blocking.length, exemptedCount: exempted.length, blocking, exempted }, null, 2));
    process.exit(blocking.length === 0 ? 0 : 1);
  }

  if (blocking.length === 0) {
    console.log(`[OK] RISK-001 denylist clean across ${targets.length} file(s) (exempted historical public refs: ${exempted.length}).`);
    process.exit(0);
  }
  console.error(`[ALERT] RISK-001 denylist detected ${blocking.length} blocking violation(s) (exempted: ${exempted.length}):`);
  for (const h of blocking) {
    console.error(`  - ${h.file} [${h.reason}=${h.matchValue}] <- ${h.sourcePath}`);
  }
  process.exit(1);
}
