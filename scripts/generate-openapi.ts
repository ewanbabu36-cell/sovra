import fs from 'node:fs';
import path from 'node:path';

interface DiscoveredRoute {
  path: string;
  methods: string[];
  source: string;
}

function classifyTag(routePath: string, sourceFile: string): string {
  if (routePath.includes('/auth') || routePath.includes('/user')) return 'Authentication & Identity';
  if (routePath.includes('/kyc')) return 'KYC & Regulatory Compliance';
  if (routePath.includes('/wallet') || routePath.includes('/offline') || routePath.includes('/meta-tx')) return 'Wallet & Ledger';
  if (routePath.includes('/trading')) return 'Trading & OrderBook';
  if (routePath.includes('/admin') || routePath.includes('/operator')) return 'Admin & Governance';
  if (routePath.includes('/blockchain') || routePath.includes('/explorer')) return 'Blockchain & Explorer';
  if (routePath.includes('/chat') || routePath.includes('/call') || routePath.includes('/push')) return 'Chat & Messaging';
  if (routePath.includes('/feed') || routePath.includes('/posts') || routePath.includes('/social') || routePath.includes('/video') || routePath.includes('/studio') || routePath.includes('/live')) return 'Social & Media';
  if (routePath.includes('/depin') || routePath.includes('/storage') || routePath.includes('/mesh')) return 'Storage & DePIN';
  if (routePath.includes('/metrics') || routePath.includes('/health') || routePath.includes('/status') || routePath.includes('z')) return 'System Telemetry';
  return path.basename(sourceFile, '.ts');
}

function isPublicOrWebhookPath(routePath: string): boolean {
  return (
    routePath === '/api/status' ||
    routePath === '/api/health' ||
    routePath === '/livez' ||
    routePath === '/readyz' ||
    routePath === '/api/user/login' ||
    routePath === '/api/auth/login' ||
    routePath === '/api/user/register' ||
    routePath === '/api/auth/register' ||
    routePath === '/api/trading/config' ||
    routePath === '/api/trading/orderbook' ||
    routePath === '/api/trading/trades' ||
    routePath.includes('webhook')
  );
}

function discoverRoutes(rootDir: string): DiscoveredRoute[] {
  const files = [
    path.join(rootDir, 'scripts', 'dev-server.ts'),
    ...fs.readdirSync(path.join(rootDir, 'scripts', 'routes'))
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
      .map((f) => path.join(rootDir, 'scripts', 'routes', f)),
  ];

  const byPath = new Map<string, { methods: Set<string>; source: string }>();
  const conditionRe = /(?:pathname|p|url\.pathname)\s*===\s*['"]([\/a-zA-Z0-9_\-:]+)['"](?:[^;\n]{0,180}req\.method\s*===\s*['"]([A-Z]+)['"])?/g;
  const fallbackApiRe = /['"`](\/api\/[a-zA-Z0-9_\-\/:]+)['"`]/g;

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    let m: RegExpExecArray | null;
    while ((m = conditionRe.exec(content))) {
      const p = m[1]!;
      if (!p.startsWith('/api/') && !['/metrics', '/livez', '/readyz', '/privacy', '/terms'].includes(p)) continue;
      if (p.endsWith('/')) continue;
      const entry = byPath.get(p) || { methods: new Set<string>(), source: path.relative(rootDir, file).replace(/\\/g, '/') };
      if (m[2]) entry.methods.add(m[2].toLowerCase());
      byPath.set(p, entry);
    }
    while ((m = fallbackApiRe.exec(content))) {
      const p = m[1]!;
      if (p.endsWith('/')) continue;
      if (!byPath.has(p)) {
        const inferMethod = p.includes('create') || p.includes('submit') || p.includes('verify') || p.includes('transfer') || p.includes('webhook') || p.includes('withdraw') || p.includes('login') || p.includes('register') ? 'post' : 'get';
        byPath.set(p, { methods: new Set([inferMethod]), source: path.relative(rootDir, file).replace(/\\/g, '/') });
      }
    }
  }

  for (const [p, data] of byPath.entries()) {
    if (data.methods.size === 0) {
      data.methods.add(p.includes('status') || p.includes('list') || p.includes('export') || p.includes('metrics') || p.includes('config') || p === '/privacy' || p === '/terms' || p === '/livez' || p === '/readyz' ? 'get' : 'post');
    }
  }

  return Array.from(byPath.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([p, d]) => ({ path: p, methods: Array.from(d.methods), source: d.source }));
}

function main() {
  const rootDir = process.cwd();
  const openapiPath = path.join(rootDir, 'docs', 'api', 'openapi.json');
  const existing = JSON.parse(fs.readFileSync(openapiPath, 'utf8'));
  const discovered = discoverRoutes(rootDir);

  const pathsObj: Record<string, any> = existing.paths ? { ...existing.paths } : {};
  // Normalize any legacy uppercase 'BearerAuth' references on existing paths to canonical 'bearerAuth'
  for (const pathItem of Object.values(pathsObj)) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    for (const op of Object.values(pathItem as Record<string, any>)) {
      if (op && typeof op === 'object' && Array.isArray(op.security)) {
        op.security = op.security.map((secObj: Record<string, any>) => {
          if (secObj && typeof secObj === 'object' && 'BearerAuth' in secObj) {
            const { BearerAuth: bVal, ...rest } = secObj;
            return { ...rest, bearerAuth: bVal };
          }
          return secObj;
        });
      }
    }
  }
  for (const r of discovered) {
    const tag = classifyTag(r.path, r.source);
    const addSpecFor = (targetPath: string, versionedAlias: boolean) => {
      if (!pathsObj[targetPath]) pathsObj[targetPath] = {};
      for (const method of r.methods) {
        if (pathsObj[targetPath][method]) continue;
        pathsObj[targetPath][method] = {
          tags: [tag],
          summary: `${method.toUpperCase()} ${r.path}${versionedAlias ? ' (v1 alias)' : ''}`,
          description: `Registered handler in ${r.source}.`,
          security: isPublicOrWebhookPath(r.path) ? [] : [{ bearerAuth: [] }, { cookieAuth: [] }],
          responses: {
            '200': { description: 'Success response' },
            '400': { $ref: '#/components/responses/400BadRequest' },
            '401': { $ref: '#/components/responses/401Unauthorized' },
            '403': { $ref: '#/components/responses/403Forbidden' },
          },
        };
      }
    };

    addSpecFor(r.path, false);
    if (r.path.startsWith('/api/') && !r.path.startsWith('/api/v1/')) {
      addSpecFor(`/api/v1/${r.path.slice('/api/'.length)}`, true);
    }
  }

  existing.components = existing.components || {};
  const { BearerAuth: _legacyBearer, ...cleanSchemes } = existing.components.securitySchemes || {};
  existing.components.securitySchemes = {
    ...cleanSchemes,
    bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'SOVRA_SESSION_OR_API_KEY' },
    cookieAuth: { type: 'apiKey', in: 'cookie', name: 'sovra_session_token' },
  };
  existing.paths = Object.fromEntries(Object.entries(pathsObj).sort((a, b) => a[0].localeCompare(b[0])));

  fs.writeFileSync(openapiPath, JSON.stringify(existing, null, 2) + '\n', 'utf8');
  console.log(`Updated docs/api/openapi.json with ${Object.keys(existing.paths).length} paths (${discovered.length} unique backend routes + /api/v1 aliases).`);
}

main();
