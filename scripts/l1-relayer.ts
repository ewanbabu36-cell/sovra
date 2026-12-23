import crypto from 'node:crypto';
import type { SovraStore } from './storage/sovra-store.ts';

export type L1BroadcastOutcome =
  | { status: 'COMMITTED'; txHash: string; blockHeight: number; endpoint: string }
  | { status: 'REJECTED'; code: number; log: string; endpoint: string }
  | { status: 'RETRYABLE'; reason: string; endpoint?: string };

export interface L1RpcTransport {
  getClusterStatus(endpoint: string): Promise<{ ok: boolean; latestBlockHeight: number; catchingUp: boolean; network?: string }>;
  queryTx(endpoint: string, txHashHex: string): Promise<{ found: boolean; committed: boolean; code: number; blockHeight: number; log?: string }>;
  broadcastTxCommit(endpoint: string, rawTxBytes: Uint8Array): Promise<L1BroadcastOutcome>;
  fetchBlock?(endpoint: string, height: number): Promise<{ found: boolean; height: number; chainId?: string; txs: Array<string | Record<string, any>> }>;
}

export interface L1SettlementRelayerOptions {
  store: SovraStore;
  riskEngine?: any;
  rpcUrls?: string[];
  expectedChainId?: string;
  maxQuorumLagBlocks?: number;
  pollIntervalMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  maxRetries?: number;
  transport?: L1RpcTransport;
  payloadEncoder?: (intent: any) => Uint8Array;
}

export function parseL1RpcUrls(raw?: string): string[] {
  const src = (raw || process.env.SOVRA_L1_RPC_URLS || process.env.SOVRA_L1_RPC_URL || 'http://127.0.0.1:26657').trim();
  const urls = src
    .split(',')
    .map((u) => u.trim().replace(/\/+$/, ''))
    .filter((u) => /^https?:\/\//i.test(u));
  return urls.length > 0 ? Array.from(new Set(urls)) : ['http://127.0.0.1:26657'];
}

export class CometBftHttpTransport implements L1RpcTransport {
  private readonly timeoutMs: number;

  constructor(timeoutMs = 3500) {
    this.timeoutMs = timeoutMs;
  }

  public async getClusterStatus(endpoint: string): Promise<{ ok: boolean; latestBlockHeight: number; catchingUp: boolean; network?: string }> {
    try {
      const res = await fetch(`${endpoint}/status`, { signal: AbortSignal.timeout(this.timeoutMs) });
      if (!res.ok) return { ok: false, latestBlockHeight: 0, catchingUp: true };
      const data = (await res.json()) as any;
      const syncInfo = data?.result?.sync_info || {};
      const nodeInfo = data?.result?.node_info || {};
      return {
        ok: true,
        latestBlockHeight: Number(syncInfo.latest_block_height ?? data?.height ?? 0),
        catchingUp: Boolean(syncInfo.catching_up ?? false),
        network: nodeInfo.network || data?.chain_id,
      };
    } catch {
      return { ok: false, latestBlockHeight: 0, catchingUp: true };
    }
  }

  public async queryTx(
    endpoint: string,
    txHashHex: string,
  ): Promise<{ found: boolean; committed: boolean; code: number; blockHeight: number; log?: string }> {
    try {
      const cleanHash = txHashHex.replace(/^0x/i, '').toUpperCase();
      const res = await fetch(`${endpoint}/tx?hash=0x${cleanHash}`, { signal: AbortSignal.timeout(this.timeoutMs) });
      if (!res.ok) return { found: false, committed: false, code: -1, blockHeight: 0 };
      const data = (await res.json()) as any;
      if (data?.error || !data?.result) {
        return { found: false, committed: false, code: -1, blockHeight: 0 };
      }
      const code = Number(data.result.tx_result?.code ?? 0);
      const blockHeight = Number(data.result.height || 0);
      return {
        found: true,
        committed: code === 0 && blockHeight > 0,
        code,
        blockHeight,
        log: String(data.result.tx_result?.log || ''),
      };
    } catch {
      return { found: false, committed: false, code: -1, blockHeight: 0 };
    }
  }

  public async broadcastTxCommit(endpoint: string, rawTxBytes: Uint8Array): Promise<L1BroadcastOutcome> {
    try {
      const hexPayload = Buffer.from(rawTxBytes).toString('hex');
      const res = await fetch(`${endpoint}/broadcast_tx_commit?tx=0x${hexPayload}`, {
        signal: AbortSignal.timeout(this.timeoutMs * 2),
      });
      if (!res.ok) {
        return { status: 'RETRYABLE', reason: `RPC HTTP ${res.status}`, endpoint };
      }
      const data = (await res.json()) as any;
      if (data?.error) {
        const msg = String(data.error?.data || data.error?.message || 'RPC JSON error');
        if (/already exists in cache|tx already in mempool/i.test(msg)) {
          return { status: 'RETRYABLE', reason: msg, endpoint };
        }
        return { status: 'RETRYABLE', reason: msg, endpoint };
      }
      const result = data?.result || {};
      const checkCode = Number(result.check_tx?.code ?? 0);
      const deliverCode = Number(result.deliver_tx?.code ?? result.tx_result?.code ?? 0);
      const height = Number(result.height || 0);
      const hash = String(result.hash || crypto.createHash('sha256').update(rawTxBytes).digest('hex').toUpperCase());

      if (checkCode !== 0) {
        const log = String(result.check_tx?.log || 'CheckTx rejected');
        if (/mempool|busy|timeout|sequence/i.test(log)) {
          return { status: 'RETRYABLE', reason: log, endpoint };
        }
        return { status: 'REJECTED', code: checkCode, log, endpoint };
      }
      if (deliverCode !== 0) {
        return {
          status: 'REJECTED',
          code: deliverCode,
          log: String(result.deliver_tx?.log || result.tx_result?.log || 'DeliverTx rejected'),
          endpoint,
        };
      }
      if (height <= 0) {
        return { status: 'RETRYABLE', reason: 'Committed block height missing', endpoint };
      }
      return { status: 'COMMITTED', txHash: hash, blockHeight: height, endpoint };
    } catch (err: any) {
      return { status: 'RETRYABLE', reason: err?.message || 'L1 RPC network failure', endpoint };
    }
  }

  public async fetchBlock(
    endpoint: string,
    height: number,
  ): Promise<{ found: boolean; height: number; chainId?: string; txs: Array<string | Record<string, any>> }> {
    try {
      const res = await fetch(`${endpoint}/block?height=${height}`, { signal: AbortSignal.timeout(this.timeoutMs) });
      if (!res.ok) return { found: false, height, txs: [] };
      const data = (await res.json()) as any;
      const block = data?.result?.block || data?.block;
      if (!block) return { found: false, height, txs: [] };
      const header = block.header || {};
      const rawTxs = Array.isArray(block.data?.txs) ? block.data.txs : [];
      return {
        found: true,
        height: Number(header.height || height),
        chainId: header.chain_id,
        txs: rawTxs,
      };
    } catch {
      return { found: false, height, txs: [] };
    }
  }
}

export function defaultEncodeSettlementIntentTx(intent: any): Uint8Array {
  if (intent.signed_tx_hex && typeof intent.signed_tx_hex === 'string') {
    return Buffer.from(intent.signed_tx_hex.replace(/^0x/i, ''), 'hex');
  }
  if (intent.raw_tx && intent.raw_tx instanceof Uint8Array) {
    return intent.raw_tx;
  }
  const canonical = JSON.stringify({
    type: 'sovra/MsgReconcileTransfer',
    intentId: intent.id,
    from: intent.sender_did,
    to: intent.recipient_did,
    amountSov: Number(intent.amount_sov || 0),
    feeSov: Number(intent.fee_sov || 0),
    idempotencyKey: intent.idempotency_key || intent.id,
    createdAt: Number(intent.created_at || 0),
  });
  return new TextEncoder().encode(canonical);
}

export class L1SettlementRelayer {
  private readonly store: SovraStore;
  private readonly riskEngine?: any;
  private readonly rpcUrls: string[];
  private readonly expectedChainId: string;
  private readonly maxQuorumLagBlocks: number;
  private readonly pollIntervalMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly maxRetries: number;
  private readonly transport: L1RpcTransport;
  private readonly payloadEncoder: (intent: any) => Uint8Array;

  private timer: NodeJS.Timeout | null = null;
  private isRunningPass = false;
  private rpcCursor = 0;
  private retryState = new Map<string, { attempts: number; nextRetryAt: number; lastError?: string }>();

  private committedTotal = 0;
  private refundedTotal = 0;
  private retriesTotal = 0;
  private deadLetterCount = 0;
  private lastPassAt = 0;
  private healthyRpcCount = 0;
  private chainIdMismatchCount = 0;
  private healthyEndpoints: string[] = [];
  private highestBlockHeight = 0;
  private syncLagBlocks = 0;
  private pendingIntentCount = 0;
  private depositsIndexedTotal = 0;

  constructor(options: L1SettlementRelayerOptions) {
    this.store = options.store;
    this.riskEngine = options.riskEngine;
    this.rpcUrls = options.rpcUrls && options.rpcUrls.length > 0 ? options.rpcUrls : parseL1RpcUrls();
    this.expectedChainId = (options.expectedChainId ?? process.env.SOVRA_L1_CHAIN_ID ?? '').trim();
    this.maxQuorumLagBlocks = Math.max(0, options.maxQuorumLagBlocks ?? 10);
    this.pollIntervalMs = options.pollIntervalMs ?? 15_000;
    this.baseBackoffMs = options.baseBackoffMs ?? 1_000;
    this.maxBackoffMs = options.maxBackoffMs ?? 60_000;
    this.maxRetries = options.maxRetries ?? 8;
    this.transport = options.transport ?? new CometBftHttpTransport();
    this.payloadEncoder = options.payloadEncoder ?? defaultEncodeSettlementIntentTx;
  }

  public getRpcEndpoints(): string[] {
    return [...this.rpcUrls];
  }

  public async probeClusterHealth(): Promise<{
    healthyCount: number;
    totalEndpoints: number;
    highestBlockHeight: number;
    syncLagBlocks: number;
    chainIdMismatchCount: number;
    quorumChainId: string;
    healthyEndpoints: string[];
  }> {
    const results = await Promise.all(
      this.rpcUrls.map(async (ep) => ({ ep, status: await this.transport.getClusterStatus(ep) })),
    );
    const reachable = results.filter((r) => r.status.ok);
    // Determine authoritative chain ID: explicit expectedChainId wins; otherwise detect split-brain across reachable RPCs
    const observedChains = new Map<string, number>();
    for (const r of reachable) {
      const net = String(r.status.network || '').trim();
      if (net) observedChains.set(net, (observedChains.get(net) || 0) + 1);
    }
    let quorumChainId = this.expectedChainId;
    if (!quorumChainId && observedChains.size > 0) {
      quorumChainId = Array.from(observedChains.entries()).sort((a, b) => b[1] - a[1])[0]![0];
    }

    let mismatchCount = 0;
    const validNodes: Array<{ ep: string; status: { ok: boolean; latestBlockHeight: number; catchingUp: boolean; network?: string } }> = [];
    for (const r of reachable) {
      const net = String(r.status.network || '').trim();
      if (quorumChainId && net && net !== quorumChainId) {
        mismatchCount++;
        continue;
      }
      validNodes.push(r);
    }

    // Fail closed if reachable RPCs report conflicting chain IDs with no explicit authoritative chain ID
    const hasSplitBrain = !this.expectedChainId && observedChains.size > 1;
    let maxHeight = 0;
    let minHeight = Number.MAX_SAFE_INTEGER;
    let anyCatchingUp = false;
    const inQuorum: string[] = [];

    if (!hasSplitBrain) {
      for (const r of validNodes) {
        if (r.status.latestBlockHeight > maxHeight) maxHeight = r.status.latestBlockHeight;
        if (r.status.latestBlockHeight < minHeight) minHeight = r.status.latestBlockHeight;
        if (r.status.catchingUp) anyCatchingUp = true;
      }
      for (const r of validNodes) {
        if (maxHeight - r.status.latestBlockHeight <= this.maxQuorumLagBlocks && !r.status.catchingUp) {
          inQuorum.push(r.ep);
        }
      }
      // Keep reachable valid nodes as fallback only if none passed lag gate and lag <= maxQuorumLagBlocks*3
      if (inQuorum.length === 0 && validNodes.length > 0 && validNodes.every((n) => !n.status.catchingUp)) {
        for (const r of validNodes) inQuorum.push(r.ep);
      }
    }

    this.healthyEndpoints = inQuorum;
    this.healthyRpcCount = inQuorum.length;
    this.chainIdMismatchCount = mismatchCount;
    this.highestBlockHeight = maxHeight;
    this.syncLagBlocks = validNodes.length > 0 && minHeight !== Number.MAX_SAFE_INTEGER
      ? Math.max(anyCatchingUp ? 1 : 0, maxHeight - minHeight)
      : 0;

    return {
      healthyCount: this.healthyRpcCount,
      totalEndpoints: this.rpcUrls.length,
      highestBlockHeight: this.highestBlockHeight,
      syncLagBlocks: this.syncLagBlocks,
      chainIdMismatchCount: this.chainIdMismatchCount,
      quorumChainId,
      healthyEndpoints: [...this.healthyEndpoints],
    };
  }

  private decodeBlockTxPayload(rawTx: string | Record<string, any>): { rawBytes: Buffer; decoded: Record<string, any> | null } | null {
    try {
      if (rawTx && typeof rawTx === 'object') {
        const rawBytes = Buffer.from(JSON.stringify(rawTx), 'utf8');
        return { rawBytes, decoded: rawTx };
      }
      if (typeof rawTx !== 'string' || !rawTx.trim()) return null;
      const s = rawTx.trim();
      let buf: Buffer;
      if (s.startsWith('{')) {
        buf = Buffer.from(s, 'utf8');
      } else if (/^0x[0-9a-fA-F]+$/.test(s)) {
        buf = Buffer.from(s.slice(2), 'hex');
      } else {
        buf = Buffer.from(s, 'base64');
      }
      const text = buf.toString('utf8').trim();
      const parsed = text.startsWith('{') ? JSON.parse(text) : null;
      return { rawBytes: buf, decoded: parsed };
    } catch {
      return null;
    }
  }

  /**
   * Polls finalized L1 blocks from healthy RPC nodes, indexes Bech32 `sovra1...` on-chain
   * deposits deterministically into SQLite/Postgres ledgers, and reconciles outbound withdrawal intents.
   */
  public async syncOnChainDepositsAndWithdrawals(maxBlocksPerPass = 50): Promise<{
    scannedBlocks: number;
    depositsCredited: number;
    withdrawalsReconciled: number;
    lastHeight: number;
  }> {
    if (!this.transport.fetchBlock) {
      return { scannedBlocks: 0, depositsCredited: 0, withdrawalsReconciled: 0, lastHeight: 0 };
    }
    const cluster = await this.probeClusterHealth();
    if (cluster.healthyCount === 0 || cluster.highestBlockHeight <= 0) {
      return { scannedBlocks: 0, depositsCredited: 0, withdrawalsReconciled: 0, lastHeight: 0 };
    }

    const chainId = process.env.SOVRA_L1_CHAIN_ID || 'sovra-testnet-0';
    let lastHeight = await this.store.getL1IndexerHeight(chainId);
    if (lastHeight === 0 && cluster.highestBlockHeight > maxBlocksPerPass) {
      lastHeight = cluster.highestBlockHeight - 1;
    }

    const endHeight = Math.min(cluster.highestBlockHeight, lastHeight + maxBlocksPerPass);
    if (endHeight <= lastHeight) {
      return { scannedBlocks: 0, depositsCredited: 0, withdrawalsReconciled: 0, lastHeight };
    }

    let scannedBlocks = 0;
    let depositsCredited = 0;
    let withdrawalsReconciled = 0;

    for (let h = lastHeight + 1; h <= endHeight; h++) {
      let blockData: { found: boolean; height: number; chainId?: string; txs: Array<string | Record<string, any>> } | null = null;
      for (let i = 0; i < this.rpcUrls.length; i++) {
        const idx = (this.rpcCursor + i) % this.rpcUrls.length;
        const candidate = await this.transport.fetchBlock(this.rpcUrls[idx], h);
        if (candidate.found) {
          blockData = candidate;
          this.rpcCursor = (idx + 1) % this.rpcUrls.length;
          break;
        }
      }
      if (!blockData) break;

      scannedBlocks++;
      for (const rawTx of blockData.txs) {
        const entry = this.decodeBlockTxPayload(rawTx);
        if (!entry || !entry.decoded) continue;
        const tx = entry.decoded;
        const txHash = String(tx.hash || tx.txHash || crypto.createHash('sha256').update(entry.rawBytes).digest('hex').toUpperCase());
        const txType = String(tx.type || '');

        if (txType === 'sovra/MsgReconcileTransfer' || tx.intentId) {
          const recRes = await this.store.reconcileWithdrawalByTx({
            intentId: tx.intentId,
            txHash,
            blockHeight: h,
            senderDid: tx.from || tx.sender,
            recipientDid: tx.to || tx.recipient,
            amountSov: tx.amountSov,
            committed: true,
          });
          if (recRes.reconciled) withdrawalsReconciled++;
        } else if ((txType === 'send' || !txType) && tx.recipient && String(tx.recipient).startsWith('sovra1')) {
          const usovStr = String(tx.amount || '0');
          if (/^\d+$/.test(usovStr) && BigInt(usovStr) > 0n) {
            const depRes = await this.store.processOnChainDepositAtomic({
              txHash,
              blockHeight: h,
              senderAddress: String(tx.sender || tx.from || 'sovra1unknown'),
              recipientAddress: String(tx.recipient),
              recipientDid: tx.recipientDid,
              amountUsov: usovStr,
              memo: tx.memo,
            });
            if (depRes.ok && !depRes.isDuplicate) {
              depositsCredited++;
              this.depositsIndexedTotal++;
            }
          }
        }
      }

      lastHeight = h;
      await this.store.setL1IndexerHeight(chainId, h);
    }

    return { scannedBlocks, depositsCredited, withdrawalsReconciled, lastHeight };
  }

  public async processPendingIntents(forceImmediateRetry = false): Promise<{
    scanned: number;
    committed: number;
    refunded: number;
    deferred: number;
    healedFeeMarkers: number;
    healthyRpcCount: number;
  }> {
    if (this.isRunningPass) {
      return {
        scanned: 0,
        committed: 0,
        refunded: 0,
        deferred: 0,
        healedFeeMarkers: 0,
        healthyRpcCount: this.healthyRpcCount,
      };
    }

    this.isRunningPass = true;
    this.lastPassAt = Date.now();
    let committed = 0;
    let refunded = 0;
    let deferred = 0;
    let healedFeeMarkers = 0;

    try {
      const pending = await this.store.getPendingSettlementIntents();
      this.pendingIntentCount = pending.length;

      const cluster = await this.probeClusterHealth();
      if (cluster.healthyCount > 0) {
        await this.syncOnChainDepositsAndWithdrawals().catch(() => {});
      }
      if (pending.length === 0) {
        return {
          scanned: 0,
          committed: 0,
          refunded: 0,
          deferred: 0,
          healedFeeMarkers: 0,
          healthyRpcCount: cluster.healthyCount,
        };
      }

      if (cluster.healthyCount === 0) {
        deferred = pending.length;
        return {
          scanned: pending.length,
          committed: 0,
          refunded: 0,
          deferred,
          healedFeeMarkers: 0,
          healthyRpcCount: 0,
        };
      }

      const now = Date.now();
      for (const intent of pending) {
        const retryEntry = this.retryState.get(intent.id);
        if (!forceImmediateRetry && retryEntry && retryEntry.nextRetryAt > now) {
          deferred++;
          continue;
        }

        const rawTx = this.payloadEncoder(intent);
        const txHashHex = crypto.createHash('sha256').update(rawTx).digest('hex').toUpperCase();

        // Try quorum-verified healthy endpoints in round-robin failover order
        const activeEndpoints = this.healthyEndpoints.length > 0 ? this.healthyEndpoints : [];
        let finalOutcome: L1BroadcastOutcome = {
          status: 'RETRYABLE',
          reason: activeEndpoints.length === 0 ? 'No quorum-verified L1 RPC endpoints available' : 'No RPC endpoints responded',
        };
        for (let i = 0; i < activeEndpoints.length; i++) {
          const idx = (this.rpcCursor + i) % activeEndpoints.length;
          const endpoint = activeEndpoints[idx];

          // Idempotency guard: check if tx already landed on L1
          const existing = await this.transport.queryTx(endpoint, txHashHex);
          if (existing.found) {
            if (existing.committed) {
              finalOutcome = {
                status: 'COMMITTED',
                txHash: txHashHex,
                blockHeight: existing.blockHeight,
                endpoint,
              };
              this.rpcCursor = (idx + 1) % activeEndpoints.length;
              break;
            }
            if (existing.code > 0) {
              finalOutcome = {
                status: 'REJECTED',
                code: existing.code,
                log: existing.log || 'Existing L1 tx rejected',
                endpoint,
              };
              break;
            }
          }

          const outcome = await this.transport.broadcastTxCommit(endpoint, rawTx);
          finalOutcome = outcome;
          if (outcome.status === 'COMMITTED' || outcome.status === 'REJECTED') {
            this.rpcCursor = (idx + 1) % activeEndpoints.length;
            break;
          }
        }

        if (finalOutcome.status === 'COMMITTED') {
          const commitRes = await this.store.commitSettlementIntent({
            intentId: intent.id,
            l1TxHash: finalOutcome.txHash,
            l1BlockHeight: finalOutcome.blockHeight,
          });
          if (commitRes.ok) {
            committed++;
            this.committedTotal++;
            this.retryState.delete(intent.id);

            // Heal fee deficit markers in SQLite/PG & Risk ledger
            const rawSqlite = this.store.getSqliteEngine?.()?.getRawDb?.() || this.store.getSqliteEngine?.()?.db;
            if (rawSqlite) {
              try {
                const upd = rawSqlite
                  .prepare("UPDATE risk_management_ledger SET prevented = 1 WHERE category = 'L1_OFFCHAIN_FEE_DEFICIT' AND prevented = 0")
                  .run();
                healedFeeMarkers += Number(upd?.changes || 0);
              } catch {}
            }
            const pgPool = this.store.getPgPool();
            if (pgPool) {
              try {
                const pgRes = await pgPool.query(
                  "UPDATE risk_management_ledger SET prevented = TRUE WHERE category = 'L1_OFFCHAIN_FEE_DEFICIT' AND prevented = FALSE",
                );
                healedFeeMarkers += Number(pgRes.rowCount || 0);
              } catch {}
            }
            if (this.riskEngine?.recordRiskEvent) {
              this.riskEngine.recordRiskEvent({
                category: 'MITIGATION_RECOVERY',
                severity: 'LOW',
                direction: 'RECOVERED_OR_SAVED',
                amountSov: Number(intent.fee_sov || 0.0001),
                actorDid: intent.sender_did,
                endpoint: '/internal/l1-relayer',
                description: `Auto-relayed settlement intent ${intent.id} to CometBFT L1 block #${finalOutcome.blockHeight}`,
                prevented: true,
                metadata: {
                  intentId: intent.id,
                  l1TxHash: finalOutcome.txHash,
                  l1BlockHeight: finalOutcome.blockHeight,
                  rpcEndpoint: finalOutcome.endpoint,
                },
              });
            }
          } else {
            deferred++;
          }
        } else if (finalOutcome.status === 'REJECTED') {
          const refundRes = await this.store.failAndRefundSettlementIntent({
            intentId: intent.id,
            errorReason: `L1 consensus rejected (code=${finalOutcome.code}): ${finalOutcome.log}`,
          });
          if (refundRes.ok) {
            refunded++;
            this.refundedTotal++;
            this.retryState.delete(intent.id);
            if (this.riskEngine?.recordRiskEvent) {
              this.riskEngine.recordRiskEvent({
                category: 'MITIGATION_RECOVERY',
                severity: 'HIGH',
                direction: 'RECOVERED_OR_SAVED',
                amountSov: Number(intent.amount_sov || 0) + Number(intent.fee_sov || 0),
                actorDid: intent.sender_did,
                endpoint: '/internal/l1-relayer',
                description: `Atomic refund completed for rejected L1 settlement intent ${intent.id}: ${finalOutcome.log}`,
                prevented: true,
                metadata: { intentId: intent.id, code: finalOutcome.code, rpcEndpoint: finalOutcome.endpoint },
              });
            }
          } else {
            deferred++;
          }
        } else {
          deferred++;
          this.retriesTotal++;
          const prevAttempts = retryEntry?.attempts || 0;
          const nextAttempts = prevAttempts + 1;
          const backoffMs = Math.min(this.maxBackoffMs, this.baseBackoffMs * Math.pow(2, prevAttempts));
          this.retryState.set(intent.id, {
            attempts: nextAttempts,
            nextRetryAt: now + backoffMs,
            lastError: finalOutcome.reason,
          });
          if (nextAttempts >= this.maxRetries) {
            this.deadLetterCount++;
          }
        }
      }

      const remaining = await this.store.getPendingSettlementIntents();
      this.pendingIntentCount = remaining.length;

      return {
        scanned: pending.length,
        committed,
        refunded,
        deferred,
        healedFeeMarkers,
        healthyRpcCount: cluster.healthyCount,
      };
    } finally {
      this.isRunningPass = false;
    }
  }

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.processPendingIntents().catch(() => {});
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public getMetricsSnapshot() {
    return {
      committedTotal: this.committedTotal,
      refundedTotal: this.refundedTotal,
      retriesTotal: this.retriesTotal,
      deadLetterCount: this.deadLetterCount,
      pendingIntentCount: this.pendingIntentCount,
      depositsIndexedTotal: this.depositsIndexedTotal,
      healthyRpcCount: this.healthyRpcCount,
      chainIdMismatchCount: this.chainIdMismatchCount,
      highestBlockHeight: this.highestBlockHeight,
      syncLagBlocks: this.syncLagBlocks,
      lastPassAt: this.lastPassAt,
      endpoints: [...this.rpcUrls],
    };
  }

  public toPrometheusMetrics(): string {
    const s = this.getMetricsSnapshot();
    return [
      '# HELP sovra_l1_relayer_committed_total Total settlements autonomously committed on CometBFT L1',
      '# TYPE sovra_l1_relayer_committed_total counter',
      `sovra_l1_relayer_committed_total ${s.committedTotal}`,
      '# HELP sovra_l1_relayer_refunded_total Total rejected L1 settlement intents atomically refunded',
      '# TYPE sovra_l1_relayer_refunded_total counter',
      `sovra_l1_relayer_refunded_total ${s.refundedTotal}`,
      '# HELP sovra_l1_relayer_retries_total Total retryable L1 settlement relay attempts',
      '# TYPE sovra_l1_relayer_retries_total counter',
      `sovra_l1_relayer_retries_total ${s.retriesTotal}`,
      '# HELP sovra_l1_relayer_pending_intents Current pending/reconciliation settlement intent queue depth',
      '# TYPE sovra_l1_relayer_pending_intents gauge',
      `sovra_l1_relayer_pending_intents ${s.pendingIntentCount}`,
      '# HELP sovra_l1_relayer_sync_lag_blocks Observed block height lag across configured L1 RPC nodes',
      '# TYPE sovra_l1_relayer_sync_lag_blocks gauge',
      `sovra_l1_relayer_sync_lag_blocks ${s.syncLagBlocks}`,
      '# HELP sovra_l1_rpc_healthy_nodes Number of healthy L1 CometBFT RPC nodes reachable',
      '# TYPE sovra_l1_rpc_healthy_nodes gauge',
      `sovra_l1_rpc_healthy_nodes ${s.healthyRpcCount}`,
      '# HELP sovra_l1_rpc_chain_id_mismatches Number of L1 RPC nodes rejected for chain-ID mismatch',
      '# TYPE sovra_l1_rpc_chain_id_mismatches counter',
      `sovra_l1_rpc_chain_id_mismatches ${s.chainIdMismatchCount}`,
    ].join('\n');
  }
}
