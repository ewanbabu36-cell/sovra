import { defineConfig } from 'vitest/config';
import * as path from 'node:path';

const rootDir = import.meta.dirname;

export default defineConfig({
  resolve: {
    alias: {
      '@sovra/shared': path.resolve(rootDir, 'packages/shared/src/index.ts'),
      '@sovra/crypto': path.resolve(rootDir, 'packages/crypto/src/index.ts'),
      '@sovra/identity': path.resolve(rootDir, 'packages/identity/src/index.ts'),
      '@sovra/protocol': path.resolve(rootDir, 'packages/protocol/src/index.ts'),
      '@sovra/p2p': path.resolve(rootDir, 'packages/p2p/src/index.ts'),
      '@sovra/storage': path.resolve(rootDir, 'packages/storage/src/index.ts'),
      '@sovra/messaging': path.resolve(rootDir, 'packages/messaging/src/index.ts'),
      '@sovra/social': path.resolve(rootDir, 'packages/social/src/index.ts'),
      '@sovra/moderation': path.resolve(rootDir, 'packages/moderation/src/index.ts'),
      '@sovra/ui': path.resolve(rootDir, 'packages/ui/src/index.ts'),
      '@sovra/app': path.resolve(rootDir, 'apps/sovra-app/src/index.ts'),
      '@sovra/admin': path.resolve(rootDir, 'apps/sovra-admin/src/index.ts'),
      '@sovra/storage-node': path.resolve(rootDir, 'nodes/storage-node/src/index.ts'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    env: {
      SOVRA_BASE_URL: 'http://127.0.0.1:3001',
      SOVRA_STORAGE_DIR: path.resolve(rootDir, '.sovra-vitest-storage'),
    },
    globalSetup: [path.resolve(rootDir, 'tests/global-setup-vitest.ts')],
    setupFiles: [path.resolve(rootDir, 'tests/setup-vitest.ts')],
    fileParallelism: false,
    include: [
      'packages/**/*.test.ts',
      'apps/**/*.test.ts',
      'nodes/**/*.test.ts',
      'services/**/*.test.ts',
      'tests/**/*.test.ts',
      'test/**/*.test.ts',
    ],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      'tests/integration/phase6-multi-node-federation.test.ts',
      'tests/integration/phase7-multi-cloud-federation.test.ts',
      'tests/integration/phase9-multi-cloud-partition.test.ts',
      'tests/integration/phase9-api-decoupling-horizontal.test.ts',
      'tests/integration/phase10-api-production.test.ts',
      'tests/integration/phase10-consensus-operations.test.ts',
      'tests/integration/p0-phase5-live-l1-cluster.test.ts',
      'tests/security/phase9-financial-concurrency.test.ts',
      'tests/security/phase10-financial-testnet.test.ts',
      'tests/security/phase10-security-monitoring.test.ts',
      'tests/security/phase15-2-validator-rotation-recovery.test.ts',
      'tests/security/phase15-5-live-recovery.test.ts',
      'tests/security/phase15-6-adversarial-audit.test.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: ['**/dist/**', '**/node_modules/**', '**/tests/**'],
    },
  },
});
