import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRUB_SCRIPT = path.resolve(process.cwd(), 'chain/scripts/scrub-compromised-keys-history.ps1');

const LEAKED_PATHS = [
  'chain/mytestnet/node0/validator-0.key.json',
  'chain/mytestnet/node1/validator-1.key.json',
  'chain/mytestnet/node2/validator-2.key.json',
  'chain/mytestnet/node3/validator-3.key.json',
  'chain/mytestnet/node4/validator.key.json',
];

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function runScrubDryRun(cwd: string) {
  return spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRUB_SCRIPT], {
    cwd,
    encoding: 'utf8',
  });
}

describe('RISK-001 — scrub-compromised-keys-history.ps1 verification (disposable synthetic fixtures only)', () => {
  it('declares all 5 exact compromised paths including node4/validator.key.json and documents exit codes', () => {
    const src = fs.readFileSync(SCRUB_SCRIPT, 'utf8');
    for (const p of LEAKED_PATHS) {
      expect(src).toContain(`'${p}'`);
    }
    expect(src).not.toContain('validator-4.key.json');
    expect(src).toContain('exit 0');
    expect(src).toContain('exit 2');
    expect(src).toContain('[switch]$Execute = $false');
  });

  it('returns exit 0 on a clean repository without modifying any files (repeatable)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-scrub-clean-'));
    try {
      git(tmp, ['init']);
      git(tmp, ['config', 'user.name', 'Synthetic Test']);
      git(tmp, ['config', 'user.email', 'test@example.invalid']);
      fs.writeFileSync(path.join(tmp, 'keep.txt'), 'safe content');
      git(tmp, ['add', 'keep.txt']);
      git(tmp, ['commit', '-m', 'init clean']);

      const r1 = runScrubDryRun(tmp);
      expect(r1.status).toBe(0);
      expect(r1.stdout).toContain('[OK]');
      expect(fs.readFileSync(path.join(tmp, 'keep.txt'), 'utf8')).toBe('safe content');

      // Repeatability check
      const r2 = runScrubDryRun(tmp);
      expect(r2.status).toBe(0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('returns exit 2 in dry-run on synthetic dirty history, detects all 5 paths across commits, and prints no key contents', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-scrub-dirty-'));
    try {
      git(tmp, ['init']);
      git(tmp, ['config', 'user.name', 'Synthetic Test']);
      git(tmp, ['config', 'user.email', 'test@example.invalid']);
      fs.writeFileSync(path.join(tmp, 'unrelated.txt'), 'must remain untouched');
      for (let i = 0; i < LEAKED_PATHS.length; i++) {
        const full = path.join(tmp, LEAKED_PATHS[i]!);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, JSON.stringify({ name: `val-${i}`, priv_key: `SYNTHETIC_DUMMY_SECRET_${i}` }));
      }
      git(tmp, ['add', '-A']);
      git(tmp, ['commit', '-m', 'add synthetic fixtures']);
      git(tmp, ['rm', ...LEAKED_PATHS]);
      git(tmp, ['commit', '-m', 'remove synthetic fixtures']);

      const res = runScrubDryRun(tmp);
      expect(res.status).toBe(2);
      for (const p of LEAKED_PATHS) {
        expect(res.stdout).toContain(p);
      }
      expect(res.stdout).toContain('[DRY-RUN]');
      expect(res.stdout).not.toContain('SYNTHETIC_DUMMY_SECRET_');
      expect(fs.readFileSync(path.join(tmp, 'unrelated.txt'), 'utf8')).toBe('must remain untouched');
      // Confirm dry-run did not rewrite git history
      const logAfter = git(tmp, ['log', '--all', '--oneline', '--', LEAKED_PATHS[4]!]);
      expect(logAfter.trim().length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
