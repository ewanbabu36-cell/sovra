import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FullNodeDaemon, FullNodeConfig } from '../src/index.js';

describe('@sovra/full-node', () => {
  it('instantiates full node daemon with multiaddr config', async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovra-fullnode-test-'));
    try {
      const config: FullNodeConfig = {
        listenAddresses: ['/ip4/127.0.0.1/tcp/0'],
        bootstrapNodes: ['/ip4/198.51.100.1/tcp/4001/p2p/QmTestBootstrap'],
        enableDht: true,
        enableRelayClient: true,
        dataDir: tmpDataDir,
      };
      const daemon = new FullNodeDaemon(config);
      expect(daemon.getConfig().enableDht).toBe(true);

      const startResult = await daemon.start();
      expect(startResult.ok).toBe(true);

      // Verify storage blockstore
      expect(daemon.getBlockstore()).toBeDefined();

      // Verify pubsub operation handling
      let receivedOp: any = null;
      daemon.onOperation((op) => {
        receivedOp = op;
      });

      // Forged/unsigned operation must not reach operationHandlers
      const testOp = {
        eventId: 'evt_12345',
        issuerDid: 'did:sovra:test_issuer',
        deviceId: 'dev_1',
        operationType: 'FEED_POST_CREATE' as const,
        payload: { text: 'Test' },
        nonce: 'n_1',
        timestamp: Date.now(),
        signature: 'ed_sig_mock',
      };

      const pubRes = await daemon.publishOperation(testOp);
      expect(pubRes.ok).toBe(true);
      await new Promise(r => setTimeout(r, 25));
      expect(receivedOp).toBeNull();

      await daemon.stop();
      expect(daemon.isRunning).toBe(false);
    } finally {
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    }
  });
});
