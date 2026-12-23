/**
 * @file scripts/security/pre-push-hygiene-check.ts
 * Fail-closed local pre-push safety guard for Sovra.
 *
 * Exits non-zero if ANY of the following checks fail:
 * 1. Staged files include forbidden secrets, runtime DBs, mobile binaries, or validator keys:
 *    - .env / .env.* (except .env.example)
 *    - *.sqlite*
 *    - .sovra-* paths
 *    - *.key, *.pem, *.keystore, *.jks, *.p12, *.pfx
 *    - *.apk, *.aab
 *    - priv_validator_key.json, node_key.json
 * 2. Legacy read-only `chain/` has any unstaged OR staged modifications.
 * 3. `check-compromised-validator-keys.ts --target experimental/sovra-cosmos` fails.
 * 4. `gitleaks detect --no-git --source experimental/sovra-cosmos --config .gitleaks.toml --redact --exit-code 1` fails.
 *
 * Usage:
 *   node --experimental-strip-types scripts/security/pre-push-hygiene-check.ts
 */

import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');

const FORBIDDEN_PATTERNS: Array<{ label: string; test: (normPath: string, base: string) => boolean }> = [
  {
    label: '.env secret file',
    test: (_p, base) => /^\.env(\..+)?$/i.test(base) && base.toLowerCase() !== '.env.example',
  },
  {
    label: 'SQLite database file',
    test: (_p, base) => /\.sqlite($|-wal$|-shm$|\.)/i.test(base),
  },
  {
    label: 'ephemeral .sovra-* runtime directory/file',
    test: (p) => /(^|\/)\.sovra-[^/]+(\/|$)/i.test(p),
  },
  {
    label: 'private key or keystore material',
    test: (_p, base) => /\.(key|pem|keystore|jks|p12|pfx)$/i.test(base),
  },
  {
    label: 'compiled mobile package binary',
    test: (_p, base) => /\.(apk|aab)$/i.test(base),
  },
  {
    label: 'CometBFT/Tendermint validator or node key file',
    test: (_p, base) => /^(priv_validator_key\.json|node_key\.json)$/i.test(base),
  },
];

export function findForbiddenStagedFiles(files: string[]): Array<{ file: string; reason: string }> {
  const hits: Array<{ file: string; reason: string }> = [];
  for (const rawFile of files) {
    const norm = rawFile.trim().replace(/\\/g, '/');
    if (!norm) continue;
    const base = norm.split('/').pop() || norm;
    for (const rule of FORBIDDEN_PATTERNS) {
      if (rule.test(norm, base)) {
        hits.push({ file: norm, reason: rule.label });
        break;
      }
    }
  }
  return hits;
}

function runGit(args: string[]): string {
  return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
}

function runChecks(): number {
  let failed = false;

  console.log('[1/4] Checking staged files for forbidden secrets, DBs, binaries, or validator keys...');
  const stagedRaw = runGit(['diff', '--cached', '--name-only']);
  const stagedFiles = stagedRaw ? stagedRaw.split(/\r?\n/).filter(Boolean) : [];
  const forbidden = findForbiddenStagedFiles(stagedFiles);
  if (forbidden.length > 0) {
    console.error(`[FAIL] Forbidden staged file(s) detected (${forbidden.length}):`);
    for (const h of forbidden) {
      console.error(`  - ${h.file} (${h.reason})`);
    }
    failed = true;
  } else {
    console.log(`[OK] ${stagedFiles.length} staged file(s) clean.`);
  }

  console.log('[2/4] Verifying read-only legacy chain/ has zero diff (unstaged + staged)...');
  const chainDiff = runGit(['diff', '--stat', '--', 'chain/']);
  const chainStagedDiff = runGit(['diff', '--cached', '--stat', '--', 'chain/']);
  if (chainDiff || chainStagedDiff) {
    console.error('[FAIL] Legacy read-only chain/ has modifications!');
    if (chainDiff) console.error(chainDiff);
    if (chainStagedDiff) console.error(chainStagedDiff);
    failed = true;
  } else {
    console.log('[OK] chain/ diff is completely empty.');
  }

  console.log('[3/4] Running RISK-001 compromised-validator-key denylist scan on experimental/sovra-cosmos...');
  const denylistRes = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      path.join(REPO_ROOT, 'scripts/security/check-compromised-validator-keys.ts'),
      '--target',
      path.join(REPO_ROOT, 'experimental/sovra-cosmos'),
    ],
    { cwd: REPO_ROOT, stdio: 'inherit' },
  );
  if (denylistRes.status !== 0) {
    console.error(`[FAIL] RISK-001 denylist check exited with status ${denylistRes.status ?? 'null'}.`);
    failed = true;
  }

  console.log('[4/4] Running gitleaks --no-git --redact on experimental/sovra-cosmos...');
  const gitleaksRes = spawnSync(
    'gitleaks',
    [
      'detect',
      '--no-git',
      '--source',
      path.join(REPO_ROOT, 'experimental/sovra-cosmos'),
      '--config',
      path.join(REPO_ROOT, '.gitleaks.toml'),
      '--redact',
      '--exit-code',
      '1',
    ],
    { cwd: REPO_ROOT, stdio: 'inherit' },
  );
  if (gitleaksRes.error) {
    console.error(`[FAIL] Could not execute gitleaks: ${gitleaksRes.error.message}`);
    failed = true;
  } else if (gitleaksRes.status !== 0) {
    console.error(`[FAIL] gitleaks exited with status ${gitleaksRes.status ?? 'null'}.`);
    failed = true;
  }

  if (failed) {
    console.error('\n[BLOCKED] Pre-push hygiene guard failed. Resolve issues above before pushing.');
    return 1;
  }
  console.log('\n[PASS] All local pre-push hygiene checks passed.');
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  process.exit(runChecks());
}
