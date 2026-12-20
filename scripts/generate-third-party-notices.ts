import fs from 'node:fs';
import path from 'node:path';

interface NoticeEntry {
  name: string;
  version: string;
  license: string;
  repository?: string;
}

function collectInstalledPackages(rootDir: string): NoticeEntry[] {
  const seen = new Map<string, NoticeEntry>();
  const nmDirs = [path.join(rootDir, 'node_modules')];
  const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');
  if (fs.existsSync(pnpmDir)) {
    for (const storeEntry of fs.readdirSync(pnpmDir)) {
      const candidateNm = path.join(pnpmDir, storeEntry, 'node_modules');
      if (fs.existsSync(candidateNm)) nmDirs.push(candidateNm);
    }
  }

  for (const dir of nmDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const item of fs.readdirSync(dir)) {
      if (item.startsWith('.')) continue;
      const full = path.join(dir, item);
      if (item.startsWith('@')) {
        if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) continue;
        for (const sub of fs.readdirSync(full)) {
          const pkgJson = path.join(full, sub, 'package.json');
          if (fs.existsSync(pkgJson)) readPkg(pkgJson, seen);
        }
      } else {
        const pkgJson = path.join(full, 'package.json');
        if (fs.existsSync(pkgJson)) readPkg(pkgJson, seen);
      }
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function readPkg(pkgPath: string, seen: Map<string, NoticeEntry>): void {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (!pkg.name) return;
    const key = `${pkg.name}@${pkg.version || '0.0.0'}`;
    if (seen.has(key)) return;
    const lic = typeof pkg.license === 'string'
      ? pkg.license
      : (pkg.license?.type || (Array.isArray(pkg.licenses) ? pkg.licenses.map((l: any) => l.type || l).join(', ') : 'UNKNOWN'));
    const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
    seen.set(key, {
      name: String(pkg.name),
      version: String(pkg.version || '0.0.0'),
      license: String(lic),
      ...(repo ? { repository: String(repo) } : {}),
    });
  } catch {}
}

function main() {
  const rootDir = process.cwd();
  const jsEntries = collectInstalledPackages(rootDir);

  const goModPath = path.join(rootDir, 'chain', 'go.mod');
  const goModules: string[] = [];
  if (fs.existsSync(goModPath)) {
    const lines = fs.readFileSync(goModPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = line.trim().match(/^([^\s)]+)\s+(v[0-9]+\.[^\s]+)/);
      if (m) goModules.push(`${m[1]} (${m[2]})`);
    }
  }

  const licCounts = new Map<string, number>();
  for (const e of jsEntries) {
    licCounts.set(e.license, (licCounts.get(e.license) || 0) + 1);
  }

  const out: string[] = [
    '# THIRD-PARTY SOFTWARE NOTICES AND INFORMATION',
    '',
    'This project incorporates third-party open-source software components governed by their respective licenses.',
    'Primary repository license: **Apache-2.0** (see `LICENSE`).',
    '',
    '## JavaScript / TypeScript License Summary',
    '',
    '| License | Count |',
    '| :--- | :--- |',
    ...Array.from(licCounts.entries()).sort((a, b) => b[1] - a[1]).map(([lic, c]) => `| ${lic} | ${c} |`),
    '',
    '## Go L1 (`chain/go.mod`) Dependencies',
    '',
    ...goModules.map((g) => `- \`${g}\``),
    '',
    '## JavaScript / TypeScript Packages',
    '',
    '| Package | Version | License |',
    '| :--- | :--- | :--- |',
    ...jsEntries.map((e) => `| \`${e.name}\` | \`${e.version}\` | ${e.license} |`),
    '',
  ];

  fs.writeFileSync(path.join(rootDir, 'THIRD_PARTY_NOTICES.md'), out.join('\n'), 'utf8');
  console.log(`Generated THIRD_PARTY_NOTICES.md (${jsEntries.length} JS packages, ${goModules.length} Go modules).`);
}

main();
