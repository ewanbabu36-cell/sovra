/**
 * @file tests/integration/p0-phase5-live-l1-cluster.test.ts
 * SOVRA PHASE 5: External Live CometBFT Layer-1 Consensus RPC Integration Checks
 *
 * Extracted from p0-phase5-verification.test.ts so live CometBFT daemon probes
 * run in `pnpm run test:infra` against an active external L1 RPC cluster (`:26657`),
 * keeping all invariants intact without skipping or weakening assertions.
 */

import { describe, it, expect } from 'vitest';

const L1_RPC = process.env.SOVRA_L1_RPC || 'http://127.0.0.1:26657';

describe('SOVRA Phase 5: External Live L1 CometBFT RPC Integration (GAP-P0-01)', () => {
  it('verifies that CometBFT Layer-1 consensus RPC is online and tracking total supply', async () => {
    const statusRes = await fetch(`${L1_RPC}/status`);
    expect(statusRes.status).toBe(200);
    const statusData = await statusRes.json();

    expect(statusData.chain_id).toBe('sovra-testnet-0');
    expect(statusData.height).toBeGreaterThan(0);
    expect(statusData.supply_correct).toBe(true);
    expect(BigInt(statusData.total_supply)).toBeLessThanOrEqual(100_000_000_000_000n);
  });

  it('queries authoritative L1 balance via /query/balance in micro-denominations (usov)', async () => {
    const valAddress = 'sovra12a806ca82d506a025d580d40600abc77a69e10e7';
    const balRes = await fetch(`${L1_RPC}/query/balance?address=${encodeURIComponent(valAddress)}`);
    expect(balRes.status).toBe(200);
    const balData = await balRes.json();

    expect(balData.address).toBe(valAddress);
    expect(balData.denom).toBe('usov');
    expect(BigInt(balData.balance)).toBeGreaterThan(0n);
  });
});
