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
 *   node --experimental-strip-types scripts/security/check-compromised-validator-keys.ts --all [--policy scripts/security/risk001-denylist-policy.json] [--as-of YYYY-MM-DD] [--no-exceptions] [--include-code] [--json]
 * Exit codes:
 *   0 = clean (or only explicitly approved, unexpired, fingerprint-scoped historical public metadata exceptions)
 *   1 = denylist or plaintext private-key violation detected (incl. expired/unsigned hit fallback)
 *   2 = invalid/malformed policy (e.g., unsigned/pending approval, expired exception, missing metadata, exempting production path) or missing input
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const SCRIPT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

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

export interface DenylistException {
  path: string;
  allowedFingerprints: string[];
  justification: string;
  owner: string;
  approvedBy: string;
  expiresOn: string;
  activeDeploymentExclusion: string;
  ciBehaviorAfterExpiry: 'FAIL_CLOSED';
  allowOnlyPublicMetadata: boolean;
}

export interface PublicDenylistFileRule {
  path: string;
  allowedFingerprints: string[];
  justification: string;
  allowOnlyPublicMetadata: boolean;
}

export interface DenylistPolicy {
  version: number;
  productionCriticalPatterns: string[];
  publicDenylistFiles?: PublicDenylistFileRule[];
  historicalExceptions: DenylistException[];
}

export interface PolicyEvaluationOptions {
  asOfDate?: string;
}

export const IMMUTABLE_PRODUCTION_PATHS = [
  'chain/genesis.json',
  'chain/sovra-mainnet-node/genesis.json',
  'chain/sovra-mainnet-node/config.json',
  'chain/sovra-mainnet-node/keyring/',
  'deploy/',
  'docker/',
  'infra/',
];

const PLACEHOLDER_APPROVAL_RE = /^(pending|unapproved|unsigned|none|tbd|todo|n\/a|unknown|unassigned|placeholder)(?=$|[\s_:/-])/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KNOWN_DENYLIST_FPS = new Set(COMPROMISED_VALIDATOR_DENYLIST.map((e) => e.sha256Fp16));
const SOURCE_PATH_TO_FP = new Map(COMPROMISED_VALIDATOR_DENYLIST.map((e) => [e.sourcePath, e.sha256Fp16]));

function normalizeRel(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

function currentUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function isValidIsoDate(d: string): boolean {
  if (!ISO_DATE_RE.test(d)) return false;
  const parsed = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d;
}

function isPlaceholderValue(val: unknown): boolean {
  if (typeof val !== 'string') return true;
  const trimmed = val.trim();
  if (trimmed.length < 3) return true;
  return PLACEHOLDER_APPROVAL_RE.test(trimmed);
}

export function isProductionCriticalPath(relPath: string, extraPatterns: string[] = []): boolean {
  const norm = normalizeRel(relPath).toLowerCase();
  const patterns = [...IMMUTABLE_PRODUCTION_PATHS, ...extraPatterns].map((p) => normalizeRel(p).toLowerCase());
  return patterns.some((pat) => (pat.endsWith('/') ? norm.startsWith(pat) : norm === pat));
}

export function validateDenylistPolicy(
  policy: unknown,
  options?: PolicyEvaluationOptions,
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!policy || typeof policy !== 'object') {
    return { valid: false, errors: ['Policy must be a JSON object'] };
  }
  const asOf = options?.asOfDate ?? currentUtcDate();
  if (!isValidIsoDate(asOf)) {
    return { valid: false, errors: [`INVALID_AS_OF_DATE: '${asOf}' is not a valid YYYY-MM-DD date`] };
  }

  const p = policy as Partial<DenylistPolicy>;
  if (typeof p.version !== 'number') errors.push('Policy version must be a number');
  if (!Array.isArray(p.productionCriticalPatterns)) errors.push('productionCriticalPatterns must be an array');
  if (!Array.isArray(p.historicalExceptions)) errors.push('historicalExceptions must be an array');
  if (p.publicDenylistFiles !== undefined && !Array.isArray(p.publicDenylistFiles)) {
    errors.push('publicDenylistFiles must be an array when present');
  }
  if (errors.length > 0) return { valid: false, errors };

  if (Array.isArray(p.publicDenylistFiles)) {
    for (const rule of p.publicDenylistFiles) {
      const normPath = normalizeRel(String(rule?.path || ''));
      if (!normPath) {
        errors.push('PUBLIC_DENYLIST_MISSING_PATH: publicDenylistFiles entry missing path');
        continue;
      }
      if (isProductionCriticalPath(normPath, p.productionCriticalPatterns)) {
        errors.push(`POLICY_VIOLATION: production-critical path '${normPath}' cannot be in publicDenylistFiles`);
      }
      if (normPath.toLowerCase().endsWith('.keystore') || /\.(json|toml|ya?ml)$/i.test(normPath)) {
        errors.push(`POLICY_VIOLATION: config/keystore file '${normPath}' cannot be in publicDenylistFiles`);
      }
      if (rule.allowOnlyPublicMetadata !== true) {
        errors.push(`POLICY_VIOLATION: publicDenylistFiles '${normPath}' must set allowOnlyPublicMetadata=true`);
      }
      if (isPlaceholderValue(rule.justification)) {
        errors.push(`MISSING_JUSTIFICATION: publicDenylistFiles '${normPath}' requires non-placeholder justification`);
      }
      if (!Array.isArray(rule.allowedFingerprints) || rule.allowedFingerprints.length === 0) {
        errors.push(`MISSING_FINGERPRINTS: publicDenylistFiles '${normPath}' must list exact allowedFingerprints`);
      } else {
        for (const fp of rule.allowedFingerprints) {
          if (typeof fp !== 'string' || !KNOWN_DENYLIST_FPS.has(fp.toLowerCase())) {
            errors.push(`UNKNOWN_FINGERPRINT: publicDenylistFiles '${normPath}' lists unknown fingerprint '${String(fp)}'`);
          }
        }
      }
    }
  }

  const seenPaths = new Set<string>();
  for (const ex of p.historicalExceptions!) {
    const label = String(ex?.path || '<missing>');
    if (!ex || typeof ex !== 'object' || !ex.path) {
      errors.push(`Incomplete exception entry: ${JSON.stringify(label)}`);
      continue;
    }
    const normPath = normalizeRel(ex.path);
    if (seenPaths.has(normPath)) {
      errors.push(`POLICY_VIOLATION: duplicate exception path '${normPath}'`);
    }
    seenPaths.add(normPath);

    if (isProductionCriticalPath(normPath, p.productionCriticalPatterns)) {
      errors.push(`POLICY_VIOLATION: production-critical path '${normPath}' cannot be exempted`);
    }
    if (normPath.toLowerCase().endsWith('.keystore')) {
      errors.push(`POLICY_VIOLATION: secret-bearing keystore '${normPath}' cannot be exempted`);
    }
    if (ex.allowOnlyPublicMetadata !== true) {
      errors.push(`POLICY_VIOLATION: exception '${normPath}' must set allowOnlyPublicMetadata=true`);
    }
    if (!Array.isArray(ex.allowedFingerprints) || ex.allowedFingerprints.length === 0) {
      errors.push(`MISSING_FINGERPRINTS: exception '${normPath}' must list exact allowedFingerprints`);
    } else {
      for (const fp of ex.allowedFingerprints) {
        if (typeof fp !== 'string' || !KNOWN_DENYLIST_FPS.has(fp.toLowerCase())) {
          errors.push(`UNKNOWN_FINGERPRINT: exception '${normPath}' lists unknown fingerprint '${String(fp)}'`);
        }
      }
    }
    if (isPlaceholderValue(ex.justification)) {
      errors.push(`MISSING_JUSTIFICATION: exception '${normPath}' requires non-placeholder business justification`);
    }
    if (isPlaceholderValue(ex.owner)) {
      errors.push(`MISSING_OWNER: exception '${normPath}' requires an assigned owner (got '${String(ex.owner ?? '')}')`);
    }
    if (isPlaceholderValue(ex.approvedBy)) {
      errors.push(`UNSIGNED_EXCEPTION: exception '${normPath}' is not approved by an owner (got '${String(ex.approvedBy ?? '')}')`);
    }
    if (isPlaceholderValue(ex.activeDeploymentExclusion)) {
      errors.push(`MISSING_EXCLUSION_EVIDENCE: exception '${normPath}' requires activeDeploymentExclusion evidence`);
    }
    if (ex.ciBehaviorAfterExpiry !== 'FAIL_CLOSED') {
      errors.push(`INVALID_POST_EXPIRY_BEHAVIOR: exception '${normPath}' must set ciBehaviorAfterExpiry="FAIL_CLOSED"`);
    }
    if (!ex.expiresOn || !isValidIsoDate(ex.expiresOn)) {
      errors.push(`INVALID_EXPIRY: exception '${normPath}' has invalid expiresOn '${String(ex.expiresOn ?? '')}'`);
    } else if (ex.expiresOn < asOf) {
      errors.push(`EXPIRED_EXCEPTION: exception '${normPath}' expired on ${ex.expiresOn} (as of ${asOf})`);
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
  if (
    /"(priv_key|private_key|privKeyHex|priv_key_hex)"\s*:\s*"[^"]{16,}"/i.test(rawText) ||
    /^\s*(priv_key|private_key|privKeyHex|priv_key_hex)\s*[:=]\s*["']?[0-9a-fA-F]{32,}["']?/im.test(rawText) ||
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(rawText)
  ) {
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
  options?: PolicyEvaluationOptions,
): { blocking: DenylistHit[]; exempted: DenylistHit[] } {
  if (!policy || noExceptions) {
    return { blocking: hits, exempted: [] };
  }
  const asOf = options?.asOfDate ?? currentUtcDate();
  const exMap = new Map(policy.historicalExceptions.map((e) => [normalizeRel(e.path), e]));
  const pubDenylistMap = new Map((policy.publicDenylistFiles || []).map((e) => [normalizeRel(e.path), e]));
  const hasSecretByFile = new Set(hits.filter((h) => h.reason === 'plaintext_private_key').map((h) => normalizeRel(h.file)));
  const blocking: DenylistHit[] = [];
  const exempted: DenylistHit[] = [];

  for (const h of hits) {
    const normFile = normalizeRel(h.file);
    // Never exempt plaintext private keys, keystores, or production-critical paths
    if (
      h.reason === 'plaintext_private_key' ||
      hasSecretByFile.has(normFile) ||
      normFile.toLowerCase().endsWith('.keystore') ||
      isProductionCriticalPath(normFile, policy.productionCriticalPatterns)
    ) {
      blocking.push(h);
      continue;
    }
    const hitFp = h.reason === 'pubkey_fingerprint' ? h.matchValue.toLowerCase() : (SOURCE_PATH_TO_FP.get(h.sourcePath) ?? '');

    // Check explicit public-denylist-only source code rule (never applies to config/json/keystores)
    const pubRule = pubDenylistMap.get(normFile);
    if (
      pubRule &&
      !/\.(json|toml|ya?ml|keystore)$/i.test(normFile) &&
      pubRule.allowOnlyPublicMetadata === true &&
      Array.isArray(pubRule.allowedFingerprints) &&
      hitFp &&
      pubRule.allowedFingerprints.map((f) => f.toLowerCase()).includes(hitFp)
    ) {
      exempted.push({
        ...h,
        exempted: true,
        exemptionReason: `PUBLIC_DENYLIST_ONLY: ${pubRule.justification}`,
      });
      continue;
    }

    const ex = exMap.get(normFile);
    const fpAllowed = Boolean(
      ex &&
      Array.isArray(ex.allowedFingerprints) &&
      hitFp &&
      ex.allowedFingerprints.map((f) => f.toLowerCase()).includes(hitFp),
    );
    const isSigned = Boolean(ex && !isPlaceholderValue(ex.approvedBy) && !isPlaceholderValue(ex.owner));
    const isUnexpired = Boolean(ex && isValidIsoDate(ex.expiresOn) && isValidIsoDate(asOf) && ex.expiresOn >= asOf);
    const hasExclusion = Boolean(ex && !isPlaceholderValue(ex.activeDeploymentExclusion));
    const postExpiryFailClosed = Boolean(ex && ex.ciBehaviorAfterExpiry === 'FAIL_CLOSED');

    if (ex && ex.allowOnlyPublicMetadata === true && fpAllowed && isSigned && isUnexpired && hasExclusion && postExpiryFailClosed) {
      exempted.push({
        ...h,
        exempted: true,
        exemptionReason: `${ex.justification} (owner=${ex.owner}, approvedBy=${ex.approvedBy}, expires=${ex.expiresOn})`,
      });
    } else {
      blocking.push(h);
    }
  }
  return { blocking, exempted };
}

function collectFilesByPattern(rootDir: string, extRe: RegExp, skipDirs: string[]): string[] {
  const out: string[] = [];
  if (!fs.existsSync(rootDir)) return out;
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.includes(entry.name)) continue;
      out.push(...collectFilesByPattern(full, extRe, skipDirs));
    } else if (extRe.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function collectConfigFiles(rootDir: string): string[] {
  return collectFilesByPattern(rootDir, /\.(json|toml|ya?ml|conf|tf|tpl|keystore)$/i, ['data', 'static', 'node_modules', '.terraform']);
}

const isDirectExec = process.argv[1] && path.resolve(process.argv[1]).endsWith('check-compromised-validator-keys.ts');
if (isDirectExec) {
  const args = process.argv.slice(2);
  const targets: string[] = [];
  let policyPath: string | null = null;
  let asOfDate: string | undefined;
  let noExceptions = false;
  let includeCode = false;
  let jsonOut = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--target' && args[i + 1]) {
      targets.push(path.resolve(process.cwd(), args[++i]!));
    } else if (args[i] === '--policy' && args[i + 1]) {
      policyPath = path.resolve(process.cwd(), args[++i]!);
    } else if (args[i] === '--as-of' && args[i + 1]) {
      asOfDate = args[++i]!;
    } else if (args[i] === '--no-exceptions') {
      noExceptions = true;
    } else if (args[i] === '--include-code') {
      includeCode = true;
    } else if (args[i] === '--json') {
      jsonOut = true;
    } else if (args[i] === '--all') {
      targets.push(
        ...collectConfigFiles(path.resolve(process.cwd(), 'chain')),
        ...collectConfigFiles(path.resolve(process.cwd(), 'deploy')),
        ...collectConfigFiles(path.resolve(process.cwd(), 'docker')),
        ...collectConfigFiles(path.resolve(process.cwd(), 'infra')),
      );
    }
  }
  if (includeCode) {
    targets.push(
      ...collectFilesByPattern(path.resolve(process.cwd(), 'packages'), /\.(ts|js|mjs|cjs)$/i, ['node_modules', 'dist', 'test']),
    );
  }
  if (targets.length === 0) {
    targets.push(path.resolve(process.cwd(), 'chain/sovra-mainnet-node/genesis.json'));
  }

  let policy: DenylistPolicy | null = null;
  if (policyPath) {
    try {
      const parsed = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
      const val = validateDenylistPolicy(parsed, asOfDate ? { asOfDate } : undefined);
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

  const expandedTargets: string[] = [];
  for (const file of targets) {
    if (!fs.existsSync(file)) {
      console.error(`[INPUT_ERROR] Target file does not exist: ${file}`);
      process.exit(2);
    }
    if (fs.statSync(file).isDirectory()) {
      expandedTargets.push(...collectFilesByPattern(file, /\.(json|toml|ya?ml|conf|tf|tpl|keystore|go|ts)$/i, ['.git', 'data', 'static', 'node_modules', 'dist', '.terraform']));
    } else {
      expandedTargets.push(file);
    }
  }

  // If no explicit --policy passed, load ONLY publicDenylistFiles rules (never unsigned historicalExceptions)
  let effectivePolicy = policy;
  if (!effectivePolicy && !noExceptions) {
    const defaultPolicyPath = path.resolve(SCRIPT_REPO_ROOT, 'scripts/security/risk001-denylist-policy.json');
    if (fs.existsSync(defaultPolicyPath)) {
      try {
        const rawDefault = JSON.parse(fs.readFileSync(defaultPolicyPath, 'utf8')) as DenylistPolicy;
        if (Array.isArray(rawDefault.publicDenylistFiles)) {
          effectivePolicy = {
            version: rawDefault.version || 2,
            productionCriticalPatterns: Array.isArray(rawDefault.productionCriticalPatterns) ? rawDefault.productionCriticalPatterns : [],
            publicDenylistFiles: rawDefault.publicDenylistFiles,
            historicalExceptions: [],
          };
        }
      } catch (_) {}
    }
  }

  const allHits: DenylistHit[] = [];
  for (const file of expandedTargets) {
    const relToRoot = path.relative(SCRIPT_REPO_ROOT, file);
    const displayPath = relToRoot && !relToRoot.startsWith('..') ? relToRoot : path.relative(process.cwd(), file);
    allHits.push(...scanTextForCompromisedKeys(displayPath, fs.readFileSync(file, 'utf8')));
  }

  const { blocking, exempted } = applyPolicyToHits(allHits, effectivePolicy, noExceptions, asOfDate ? { asOfDate } : undefined);

  if (jsonOut) {
    console.log(JSON.stringify({ scannedFiles: expandedTargets.length, blockingCount: blocking.length, exemptedCount: exempted.length, blocking, exempted }, null, 2));
    process.exit(blocking.length === 0 ? 0 : 1);
  }

  if (blocking.length === 0) {
    console.log(`[OK] RISK-001 denylist clean across ${expandedTargets.length} file(s) (exempted historical public refs: ${exempted.length}).`);
    process.exit(0);
  }
  console.error(`[ALERT] RISK-001 denylist detected ${blocking.length} blocking violation(s) (exempted: ${exempted.length}):`);
  for (const h of blocking) {
    console.error(`  - ${h.file} [${h.reason}=${h.matchValue}] <- ${h.sourcePath}`);
  }
  process.exit(1);
}
