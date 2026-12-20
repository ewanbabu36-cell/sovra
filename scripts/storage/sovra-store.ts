import pg from 'pg';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { computeAddressFromPubKey, hexToBytes } from '../../packages/crypto/dist/index.js';
import { decodeEd25519DidKey, isValidEd25519DidKey } from '../../packages/identity/dist/index.js';

export type SovraPersistenceBackend = 'postgresql' | 'sqlite';

export interface PgQueryResult<T = any> {
  rows: T[];
  rowCount: number | null;
}

export interface PgClientLike {
  query<T = any>(text: string, params?: any[]): Promise<PgQueryResult<T>>;
  release(): void;
}

export interface PgPoolLike {
  query<T = any>(text: string, params?: any[]): Promise<PgQueryResult<T>>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
}

export interface SovraStoreOptions {
  databaseUrl?: string;
  pgPool?: PgPoolLike;
  sqliteEngine?: any;
  poolMax?: number;
  idleTimeoutMs?: number;
  connectionTimeoutMs?: number;
}

export interface KycVerificationRecord {
  did: string;
  tier: 0 | 1 | 2;
  status: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'REJECTED';
  provider: string;
  country?: string;
  documentHash?: string;
  reviewedBy?: string;
  rejectionReason?: string;
  submittedAt: number;
  verifiedAt?: number;
  updatedAt: number;
}

export interface FiatPayoutRecord {
  id: string;
  userDid: string;
  amountSov: number;
  fiatAmount: number;
  currency: string;
  destinationRef: string;
  provider: 'stripe' | 'razorpayx' | 'sandbox';
  externalPayoutId?: string;
  status: 'PENDING_BANK_PAYOUT' | 'SETTLED' | 'FAILED_REFUNDED';
  failureReason?: string;
  createdAt: number;
  updatedAt: number;
  settledAt?: number;
}

export const KYC_TIER_LIMITS: Record<0 | 1 | 2, { dailyFiatPayoutMaxSov: number; dailyBridgeMaxSov: number; label: string }> = {
  0: { dailyFiatPayoutMaxSov: 0, dailyBridgeMaxSov: 1000, label: 'Unverified (Tier 0)' },
  1: { dailyFiatPayoutMaxSov: 5000, dailyBridgeMaxSov: 10000, label: 'Standard KYC (Tier 1)' },
  2: { dailyFiatPayoutMaxSov: 50000, dailyBridgeMaxSov: 100000, label: 'Enhanced Institutional KYC (Tier 2)' },
};

export const POSTGRES_ENTERPRISE_DDL = `
CREATE TABLE IF NOT EXISTS users (
  did TEXT PRIMARY KEY,
  handle TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  balance_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  staked_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS financial_ledger (
  id TEXT PRIMARY KEY,
  from_did TEXT NOT NULL,
  to_did TEXT NOT NULL,
  amount_sov DOUBLE PRECISION NOT NULL,
  fee_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  tx_type TEXT NOT NULL,
  idempotency_key TEXT,
  metadata_json TEXT,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS financial_settlement_intents (
  id TEXT PRIMARY KEY,
  sender_did TEXT NOT NULL,
  recipient_did TEXT NOT NULL,
  amount_sov DOUBLE PRECISION NOT NULL,
  fee_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  state TEXT NOT NULL,
  idempotency_key TEXT,
  l1_tx_hash TEXT,
  l1_block_height BIGINT NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  committed_at BIGINT,
  failed_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_pg_settlement_state ON financial_settlement_intents(state, created_at);

CREATE TABLE IF NOT EXISTS financial_idempotency_keys (
  idempotency_key TEXT PRIMARY KEY,
  user_did TEXT NOT NULL,
  operation_type TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  tx_id TEXT,
  status TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS risk_management_policies (
  policy_key TEXT PRIMARY KEY,
  policy_json TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS risk_management_ledger (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  severity TEXT NOT NULL,
  direction TEXT NOT NULL,
  amount_sov DOUBLE PRECISION NOT NULL,
  actor_did TEXT,
  endpoint TEXT,
  description TEXT NOT NULL,
  prevented BOOLEAN NOT NULL DEFAULT FALSE,
  metadata_json TEXT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_risk_cat ON risk_management_ledger(category, created_at);

CREATE TABLE IF NOT EXISTS amm_pools (
  token_address TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  reserve_sov TEXT NOT NULL,
  reserve_token TEXT NOT NULL,
  fee_bps INTEGER NOT NULL DEFAULT 30,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS vesting_schedules (
  id TEXT PRIMARY KEY,
  beneficiary_did TEXT NOT NULL,
  total_locked_sov DOUBLE PRECISION NOT NULL,
  released_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  start_at BIGINT NOT NULL,
  unlock_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS seeder_bonds (
  seeder_did TEXT PRIMARY KEY,
  bonded_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  slashed_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS bridge_transfers (
  id TEXT PRIMARY KEY,
  sender_did TEXT NOT NULL,
  target_chain TEXT NOT NULL,
  target_address TEXT NOT NULL,
  amount_sov DOUBLE PRECISION NOT NULL,
  relayer_fee_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  tx_hash TEXT,
  created_at BIGINT NOT NULL,
  settled_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_pg_bridge_sender ON bridge_transfers(sender_did, created_at);

CREATE TABLE IF NOT EXISTS agent_jobs (
  id TEXT PRIMARY KEY,
  hirer_did TEXT NOT NULL,
  agent_did TEXT NOT NULL,
  escrow_sov DOUBLE PRECISION NOT NULL,
  fee_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS offline_payment_vouchers (
  voucher_id TEXT PRIMARY KEY,
  sender_did TEXT NOT NULL,
  recipient_did TEXT,
  amount_sov DOUBLE PRECISION NOT NULL,
  nonce TEXT NOT NULL,
  signature TEXT NOT NULL,
  redeemed BOOLEAN NOT NULL DEFAULT FALSE,
  redeemed_by TEXT,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  redeemed_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_pg_vouchers_sender ON offline_payment_vouchers(sender_did, redeemed);

CREATE TABLE IF NOT EXISTS kyc_verifications (
  did TEXT PRIMARY KEY,
  tier INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'UNVERIFIED',
  provider TEXT NOT NULL DEFAULT 'internal',
  country TEXT,
  document_hash TEXT,
  reviewed_by TEXT,
  rejection_reason TEXT,
  submitted_at BIGINT NOT NULL,
  verified_at BIGINT,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS fiat_payouts (
  id TEXT PRIMARY KEY,
  user_did TEXT NOT NULL,
  amount_sov DOUBLE PRECISION NOT NULL,
  fiat_amount DOUBLE PRECISION NOT NULL,
  currency TEXT NOT NULL,
  destination_ref TEXT NOT NULL,
  provider TEXT NOT NULL,
  external_payout_id TEXT,
  status TEXT NOT NULL,
  failure_reason TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  settled_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_pg_fiat_payout_user ON fiat_payouts(user_did, created_at);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at BIGINT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pg_ledger_idem ON financial_ledger(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS staking_delegations (
  delegator_did TEXT NOT NULL,
  validator_address TEXT NOT NULL,
  amount_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  lock_days INTEGER NOT NULL DEFAULT 0,
  lock_tier TEXT NOT NULL DEFAULT 'FLEX',
  multiplier DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  locked_at BIGINT NOT NULL,
  unlock_at BIGINT NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (delegator_did, validator_address)
);
CREATE INDEX IF NOT EXISTS idx_pg_staking_deleg_did ON staking_delegations(delegator_did);

CREATE TABLE IF NOT EXISTS unbonding_queue (
  id TEXT PRIMARY KEY,
  owner_did TEXT NOT NULL,
  target TEXT NOT NULL,
  pool_kind TEXT NOT NULL,
  amount_sov DOUBLE PRECISION NOT NULL,
  created_at BIGINT NOT NULL,
  completion_time BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_unbonding_owner ON unbonding_queue(owner_did, completion_time);

CREATE TABLE IF NOT EXISTS seeder_epoch_claims (
  seeder_did TEXT NOT NULL,
  epoch_id TEXT NOT NULL,
  reward_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  claimed_at BIGINT NOT NULL,
  PRIMARY KEY (seeder_did, epoch_id)
);

CREATE TABLE IF NOT EXISTS patron_stakes (
  fan_did TEXT NOT NULL,
  creator_did TEXT NOT NULL,
  amount_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  lock_days INTEGER NOT NULL DEFAULT 0,
  multiplier DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  unlock_at BIGINT NOT NULL DEFAULT 0,
  staked_at BIGINT NOT NULL,
  PRIMARY KEY (fan_did, creator_did)
);

CREATE TABLE IF NOT EXISTS claimable_staking_rewards (
  did TEXT PRIMARY KEY,
  amount_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS pol_locks (
  id TEXT PRIMARY KEY,
  owner_did TEXT,
  sov_locked_approx DOUBLE PRECISION NOT NULL DEFAULT 0,
  permanent BOOLEAN NOT NULL DEFAULT FALSE,
  unlock_at BIGINT NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS paid_handles (
  handle TEXT PRIMARY KEY,
  owner_did TEXT NOT NULL,
  fee_sov DOUBLE PRECISION NOT NULL,
  burned_sov DOUBLE PRECISION NOT NULL,
  registered_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_rent_logs (
  id TEXT PRIMARY KEY,
  payer_did TEXT NOT NULL,
  seeder_did TEXT,
  storage_gb DOUBLE PRECISION NOT NULL,
  months INTEGER NOT NULL,
  fee_sov DOUBLE PRECISION NOT NULL,
  burned_sov DOUBLE PRECISION NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS economy_totals (
  id TEXT PRIMARY KEY,
  fee_pool_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  burned_extra_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  daily_burned_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  last_burn_reset_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  author_did TEXT NOT NULL,
  author_handle TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  author_avatar TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  media_cid TEXT,
  media_type TEXT,
  media_url TEXT,
  likes_count INTEGER NOT NULL DEFAULT 0,
  comments_count INTEGER NOT NULL DEFAULT 0,
  reactions_json TEXT NOT NULL DEFAULT '{}',
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS direct_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  sender_did TEXT NOT NULL,
  recipient_did TEXT NOT NULL,
  content TEXT NOT NULL,
  is_e2ee BOOLEAN NOT NULL DEFAULT TRUE,
  ciphertext_hex TEXT NOT NULL DEFAULT '',
  iv_hex TEXT NOT NULL DEFAULT '',
  tag_hex TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_sessions (
  token TEXT PRIMARY KEY,
  did TEXT NOT NULL,
  handle TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'citizen',
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_sessions_did ON user_sessions(did);

CREATE TABLE IF NOT EXISTS store_products (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL DEFAULT 'ch-alpha',
  creator_did TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_sov DOUBLE PRECISION NOT NULL,
  inventory_count INTEGER NOT NULL DEFAULT 100,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS store_orders (
  id TEXT PRIMARY KEY,
  buyer_did TEXT NOT NULL,
  seller_did TEXT NOT NULL,
  product_id TEXT NOT NULL,
  amount_sov DOUBLE PRECISION NOT NULL,
  escrow_fee_sov DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'FULFILLED',
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS trading_orders (
  order_id TEXT PRIMARY KEY,
  user_did TEXT NOT NULL,
  side TEXT NOT NULL,
  order_type TEXT NOT NULL,
  price_scaled TEXT NOT NULL,
  quantity_usov TEXT NOT NULL,
  remaining_usov TEXT NOT NULL,
  filled_usov TEXT NOT NULL,
  locked_amount TEXT NOT NULL,
  remaining_locked_scaled TEXT,
  status TEXT NOT NULL,
  client_nonce TEXT UNIQUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS trading_trades (
  trade_id TEXT PRIMARY KEY,
  buy_order_id TEXT NOT NULL,
  sell_order_id TEXT NOT NULL,
  buyer_did TEXT NOT NULL,
  seller_did TEXT NOT NULL,
  price_scaled TEXT NOT NULL,
  quantity_usov TEXT NOT NULL,
  gross_fiat_scaled TEXT NOT NULL,
  maker_fee_scaled TEXT NOT NULL,
  taker_fee_scaled TEXT NOT NULL,
  tds_withheld_scaled TEXT NOT NULL,
  is_maker_buyer BOOLEAN NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS l1_chain_deposits (
  tx_hash TEXT PRIMARY KEY,
  block_height BIGINT NOT NULL,
  sender_address TEXT NOT NULL,
  recipient_address TEXT NOT NULL,
  recipient_did TEXT NOT NULL,
  amount_usov TEXT NOT NULL,
  amount_sov DOUBLE PRECISION NOT NULL,
  memo TEXT,
  indexed_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_l1_dep_did ON l1_chain_deposits(recipient_did, indexed_at);

CREATE TABLE IF NOT EXISTS l1_indexer_cursor (
  chain_id TEXT PRIMARY KEY,
  last_height BIGINT NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS governance_proposals (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  creator_did TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  options_json TEXT NOT NULL,
  quorum_threshold DOUBLE PRECISION NOT NULL DEFAULT 50,
  duration_days INTEGER NOT NULL DEFAULT 7,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  votes_json TEXT NOT NULL DEFAULT '[]',
  votes_count INTEGER NOT NULL DEFAULT 0,
  quadratic_tallies_json TEXT NOT NULL DEFAULT '{}',
  leading_option TEXT NOT NULL DEFAULT 'YES',
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS governance_multisig_proposals (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  payload_hash TEXT,
  proposer_did TEXT NOT NULL,
  proposer_role TEXT NOT NULL,
  required_signatures INTEGER NOT NULL DEFAULT 3,
  signatures_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'PENDING',
  created_at BIGINT NOT NULL,
  expires_at BIGINT,
  ready_at BIGINT,
  timelock_duration_ms BIGINT,
  timelock_expires_at BIGINT,
  executed_at BIGINT,
  rejection_reason TEXT
);

CREATE TABLE IF NOT EXISTS governance_circuit_breaker (
  id TEXT PRIMARY KEY,
  active BOOLEAN NOT NULL DEFAULT FALSE,
  paused_scopes_json TEXT NOT NULL DEFAULT '[]',
  triggered_by_did TEXT NOT NULL,
  triggered_by_role TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  timestamp BIGINT NOT NULL,
  expires_at BIGINT
);
`;

export const POSTGRES_MIGRATIONS: Array<{ version: number; name: string; sql: string }> = [
  {
    version: 1,
    name: 'expand_seeder_and_vesting_columns',
    sql: `
      ALTER TABLE seeder_bonds ADD COLUMN IF NOT EXISTS storage_capacity_gb INTEGER NOT NULL DEFAULT 10;
      ALTER TABLE seeder_bonds ADD COLUMN IF NOT EXISTS earned_sov DOUBLE PRECISION NOT NULL DEFAULT 0;
      ALTER TABLE seeder_bonds ADD COLUMN IF NOT EXISTS claimed_epochs_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE seeder_bonds ADD COLUMN IF NOT EXISTS bonded_at BIGINT NOT NULL DEFAULT 0;
      ALTER TABLE vesting_schedules ADD COLUMN IF NOT EXISTS address TEXT;
      ALTER TABLE vesting_schedules ADD COLUMN IF NOT EXISTS label TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_hash TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'citizen';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS l1_address TEXT;
    `,
  },
  {
    version: 2,
    name: 'enable_tenant_row_level_security_policies',
    sql: `
      ALTER TABLE financial_settlement_intents ENABLE ROW LEVEL SECURITY;
      DROP POLICY IF EXISTS sovra_tenant_settlement_intents ON financial_settlement_intents;
      CREATE POLICY sovra_tenant_settlement_intents ON financial_settlement_intents
        USING (NULLIF(current_setting('sovra.tenant_did', true), '') IS NULL OR sender_did = current_setting('sovra.tenant_did', true) OR recipient_did = current_setting('sovra.tenant_did', true));

      ALTER TABLE kyc_verifications ENABLE ROW LEVEL SECURITY;
      DROP POLICY IF EXISTS sovra_tenant_kyc ON kyc_verifications;
      CREATE POLICY sovra_tenant_kyc ON kyc_verifications
        USING (NULLIF(current_setting('sovra.tenant_did', true), '') IS NULL OR did = current_setting('sovra.tenant_did', true));

      ALTER TABLE direct_messages ENABLE ROW LEVEL SECURITY;
      DROP POLICY IF EXISTS sovra_tenant_dm ON direct_messages;
      CREATE POLICY sovra_tenant_dm ON direct_messages
        USING (NULLIF(current_setting('sovra.tenant_did', true), '') IS NULL OR sender_did = current_setting('sovra.tenant_did', true) OR recipient_did = current_setting('sovra.tenant_did', true));
    `,
  },
  {
    version: 3,
    name: 'harden_fail_closed_rls_and_expand_coverage',
    sql: `
      -- SEC-015: Replace fail-open NULLIF(...) IS NULL policies with strict fail-closed tenant isolation.
      -- Callers must set SET LOCAL sovra.tenant_did = '<did>' (or explicit privileged sovra.bypass_rls = 'true').
      ALTER TABLE financial_settlement_intents ENABLE ROW LEVEL SECURITY;
      ALTER TABLE financial_settlement_intents FORCE ROW LEVEL SECURITY;
      DROP POLICY IF EXISTS sovra_tenant_settlement_intents ON financial_settlement_intents;
      CREATE POLICY sovra_tenant_settlement_intents ON financial_settlement_intents
        USING (
          current_setting('sovra.bypass_rls', true) = 'true'
          OR sender_did = NULLIF(current_setting('sovra.tenant_did', true), '')
          OR recipient_did = NULLIF(current_setting('sovra.tenant_did', true), '')
        )
        WITH CHECK (
          current_setting('sovra.bypass_rls', true) = 'true'
          OR sender_did = NULLIF(current_setting('sovra.tenant_did', true), '')
        );

      ALTER TABLE kyc_verifications ENABLE ROW LEVEL SECURITY;
      ALTER TABLE kyc_verifications FORCE ROW LEVEL SECURITY;
      DROP POLICY IF EXISTS sovra_tenant_kyc ON kyc_verifications;
      CREATE POLICY sovra_tenant_kyc ON kyc_verifications
        USING (
          current_setting('sovra.bypass_rls', true) = 'true'
          OR did = NULLIF(current_setting('sovra.tenant_did', true), '')
        )
        WITH CHECK (
          current_setting('sovra.bypass_rls', true) = 'true'
          OR did = NULLIF(current_setting('sovra.tenant_did', true), '')
        );

      ALTER TABLE direct_messages ENABLE ROW LEVEL SECURITY;
      ALTER TABLE direct_messages FORCE ROW LEVEL SECURITY;
      DROP POLICY IF EXISTS sovra_tenant_dm ON direct_messages;
      CREATE POLICY sovra_tenant_dm ON direct_messages
        USING (
          current_setting('sovra.bypass_rls', true) = 'true'
          OR sender_did = NULLIF(current_setting('sovra.tenant_did', true), '')
          OR recipient_did = NULLIF(current_setting('sovra.tenant_did', true), '')
        )
        WITH CHECK (
          current_setting('sovra.bypass_rls', true) = 'true'
          OR sender_did = NULLIF(current_setting('sovra.tenant_did', true), '')
        );

      DO $$
      DECLARE
        tbl TEXT;
      BEGIN
        FOR tbl IN SELECT unnest(ARRAY['user_sessions', 'staking_delegations', 'unbonding_queue', 'patron_stakes', 'vesting_schedules']) LOOP
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'owner_did') THEN
            EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
            EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
            EXECUTE format('DROP POLICY IF EXISTS sovra_tenant_%I ON %I', tbl, tbl);
            EXECUTE format('CREATE POLICY sovra_tenant_%I ON %I USING (current_setting(''sovra.bypass_rls'', true) = ''true'' OR owner_did = NULLIF(current_setting(''sovra.tenant_did'', true), '''')) WITH CHECK (current_setting(''sovra.bypass_rls'', true) = ''true'' OR owner_did = NULLIF(current_setting(''sovra.tenant_did'', true), ''''))', tbl, tbl);
          ELSIF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'user_did') THEN
            EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
            EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
            EXECUTE format('DROP POLICY IF EXISTS sovra_tenant_%I ON %I', tbl, tbl);
            EXECUTE format('CREATE POLICY sovra_tenant_%I ON %I USING (current_setting(''sovra.bypass_rls'', true) = ''true'' OR user_did = NULLIF(current_setting(''sovra.tenant_did'', true), '''')) WITH CHECK (current_setting(''sovra.bypass_rls'', true) = ''true'' OR user_did = NULLIF(current_setting(''sovra.tenant_did'', true), ''''))', tbl, tbl);
          END IF;
        END LOOP;
      END $$;
    `,
  },
];

function resolvePgCaCert(): string | undefined {
  const certPath = (process.env.PGSSLROOTCERT || process.env.SOVRA_PG_CA_CERT || '').trim();
  if (!certPath) return undefined;
  if (!fs.existsSync(certPath)) {
    throw new Error(`CRITICAL_PG_TLS_CONFIG: CA certificate file not found at ${certPath}`);
  }
  return fs.readFileSync(certPath, 'utf8');
}

export function createPgPoolFromUrl(
  databaseUrl: string,
  options?: { poolMax?: number; idleTimeoutMs?: number; connectionTimeoutMs?: number; ssl?: any },
): PgPoolLike {
  const PoolCtor = (pg as any).Pool || (pg as any).default?.Pool;
  if (!PoolCtor) {
    throw new Error('pg.Pool constructor is unavailable');
  }
  const isStrictProd = process.env.NODE_ENV === 'production' || process.env.SOVRA_STRICT_AUTH === 'true';
  const requiresSsl =
    (isStrictProd && process.env.PGSSLMODE !== 'disable') ||
    process.env.SOVRA_PG_SSL === 'true' ||
    /[?&]sslmode=(require|verify-ca|verify-full)/i.test(databaseUrl);
  const caCert = requiresSsl ? resolvePgCaCert() : undefined;
  const sslConfig = options?.ssl !== undefined
    ? options.ssl
    : (requiresSsl
      ? {
          rejectUnauthorized: process.env.SOVRA_PG_SSL_REJECT_UNAUTHORIZED !== 'false',
          ...(caCert ? { ca: caCert } : {}),
        }
      : undefined);
  let effectiveConnStr = databaseUrl;
  if (sslConfig !== undefined) {
    try {
      const parsed = new URL(databaseUrl);
      if (parsed.searchParams.has('sslmode')) {
        parsed.searchParams.delete('sslmode');
        effectiveConnStr = parsed.toString();
      }
    } catch {}
  }
  const pool = new PoolCtor({
    connectionString: effectiveConnStr,
    max: options?.poolMax ?? Number(process.env.SOVRA_PG_POOL_MAX || 20),
    idleTimeoutMillis: options?.idleTimeoutMs ?? 30_000,
    connectionTimeoutMillis: options?.connectionTimeoutMs ?? 5_000,
    ...(sslConfig !== undefined ? { ssl: sslConfig } : {}),
  });
  if (typeof pool.on === 'function') {
    pool.on('error', (err: any) => {
      // Prevent unhandled EventEmitter crash on PG idle disconnect/failover (e.g. 57P01)
      void err;
    });
  }
  return pool;
}

export class SovraStore {
  private pgPool: PgPoolLike | null;
  private readonly databaseUrl: string | undefined;
  private sqliteEngine: any | null;
  private pgSchemaInitialized = false;

  constructor(options: SovraStoreOptions = {}) {
    this.databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
    this.sqliteEngine = options.sqliteEngine ?? null;
    if (options.pgPool) {
      this.pgPool = options.pgPool;
    } else if (this.databaseUrl && this.databaseUrl.trim().length > 0) {
      this.pgPool = createPgPoolFromUrl(this.databaseUrl.trim(), options);
    } else {
      this.pgPool = null;
    }
  }

  public setSqliteEngine(sqliteEngine: any): void {
    this.sqliteEngine = sqliteEngine;
  }

  public getSqliteEngine(): any | null {
    return this.sqliteEngine;
  }

  public getPgPool(): PgPoolLike | null {
    return this.pgPool;
  }

  public getBackend(): SovraPersistenceBackend {
    return this.pgPool ? 'postgresql' : 'sqlite';
  }

  public isPostgresEnabled(): boolean {
    return Boolean(this.pgPool);
  }

  /**
   * Disables monolithic synchronous JSON snapshot writes when running in production with PostgreSQL.
   */
  public shouldDisableJsonSnapshotDiskWrites(): boolean {
    const isProd = process.env.NODE_ENV === 'production';
    const forceJson = process.env.SOVRA_FORCE_JSON_SNAPSHOT === 'true';
    const hasPg = Boolean(this.pgPool || (process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0));
    return isProd && hasPg && !forceJson;
  }

  public async healthCheck(): Promise<{
    ok: boolean;
    backend: SovraPersistenceBackend;
    latencyMs: number;
    error?: string;
  }> {
    const start = Date.now();
    if (this.pgPool) {
      try {
        await this.pgPool.query('SELECT 1 AS ok');
        return { ok: true, backend: 'postgresql', latencyMs: Date.now() - start };
      } catch (err: any) {
        return {
          ok: false,
          backend: 'postgresql',
          latencyMs: Date.now() - start,
          error: err?.message || 'PostgreSQL health check failed',
        };
      }
    }

    const rawDb = this.getRawSqlite();
    if (!rawDb) {
      return { ok: false, backend: 'sqlite', latencyMs: Date.now() - start, error: 'SQLite engine not attached' };
    }
    try {
      rawDb.prepare('SELECT 1 AS ok').get();
      return { ok: true, backend: 'sqlite', latencyMs: Date.now() - start };
    } catch (err: any) {
      return {
        ok: false,
        backend: 'sqlite',
        latencyMs: Date.now() - start,
        error: err?.message || 'SQLite health check failed',
      };
    }
  }

  public async ensurePostgresSchema(): Promise<void> {
    if (!this.pgPool || this.pgSchemaInitialized) return;
    await this.pgPool.query(POSTGRES_ENTERPRISE_DDL);
    for (const mig of POSTGRES_MIGRATIONS) {
      const chk = await this.pgPool.query<{ version: number }>(
        'SELECT version FROM schema_migrations WHERE version = $1',
        [mig.version],
      );
      if (!chk.rows || chk.rows.length === 0) {
        await this.pgPool.query(mig.sql);
        await this.pgPool.query(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3) ON CONFLICT (version) DO NOTHING',
          [mig.version, mig.name, Date.now()],
        );
      }
    }
    this.pgSchemaInitialized = true;
  }

  public async withTransaction<T>(fn: (client: PgClientLike) => Promise<T>): Promise<T> {
    if (!this.pgPool) {
      throw new Error('PostgreSQL pool is not configured for transactional execution');
    }
    const client = await this.pgPool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {}
      throw err;
    } finally {
      client.release();
    }
  }

  private getRawSqlite(): any | null {
    if (!this.sqliteEngine) return null;
    if (typeof this.sqliteEngine.getRawDb === 'function') return this.sqliteEngine.getRawDb();
    return this.sqliteEngine.db || null;
  }

  /**
   * Executes an ACID balance transfer with row-level SELECT ... FOR UPDATE locks in PostgreSQL,
   * or BEGIN IMMEDIATE atomic transaction in SQLite.
   */
  public async executeTransferAtomic(params: {
    txId?: string;
    fromDid: string;
    toDid: string;
    amountSov: number;
    feeSov?: number;
    idempotencyKey?: string;
    txType?: string;
  }): Promise<{ ok: boolean; txId?: string; fromBalance?: number; toBalance?: number; isReplay?: boolean; isConflict?: boolean; error?: string }> {
    const fromDid = String(params.fromDid || '').trim();
    const toDid = String(params.toDid || '').trim();
    const amountSov = Number(params.amountSov || 0);
    const feeSov = Number(params.feeSov || 0);
    if (!fromDid || !toDid || fromDid === toDid || !Number.isFinite(amountSov) || amountSov <= 0 || !Number.isFinite(feeSov) || feeSov < 0) {
      return { ok: false, error: fromDid && fromDid === toDid ? 'Self-transfer is not allowed' : 'Invalid transfer parameters' };
    }
    const txId = params.txId || `tx_${crypto.randomUUID()}`;
    const totalDebit = Math.round((amountSov + feeSov) * 1_000_000) / 1_000_000;
    const now = Date.now();
    const txType = params.txType || 'P2P_TRANSFER';
    const canonicalPayload = JSON.stringify({
      fromDid,
      toDid,
      amountUsov: Math.round(amountSov * 1_000_000),
      feeUsov: Math.round(feeSov * 1_000_000),
      txType,
    });
    const payloadHash = crypto.createHash('sha256').update(canonicalPayload).digest('hex');

    if (this.pgPool) {
      try {
        return await this.withTransaction(async (client) => {
          if (params.idempotencyKey) {
            const existingKey = await client.query<{ tx_id: string; payload_hash?: string }>(
              'SELECT tx_id, payload_hash FROM financial_idempotency_keys WHERE idempotency_key = $1',
              [params.idempotencyKey],
            );
            if (existingKey.rows.length > 0) {
              const recordedHash = existingKey.rows[0].payload_hash;
              if (recordedHash && recordedHash !== payloadHash) {
                return {
                  ok: false,
                  isConflict: true,
                  error: 'Idempotency key conflict: request parameters do not match original transaction',
                };
              }
              return { ok: true, isReplay: true, txId: existingKey.rows[0].tx_id };
            }
          }

          // Lock rows in canonical DID order to prevent deadlocks
          const lockedRows = await client.query<{ did: string; balance_sov: number }>(
            'SELECT did, balance_sov FROM users WHERE did = ANY($1) ORDER BY did ASC FOR UPDATE',
            [[fromDid, toDid]],
          );
          const sender = lockedRows.rows.find((r) => r.did === fromDid);
          const recipient = lockedRows.rows.find((r) => r.did === toDid);

          if (!sender) {
            throw new Error(`Sender account not found: ${fromDid}`);
          }
          if (!recipient) {
            throw new Error(`Recipient account not found: ${toDid}`);
          }
          const senderBal = Number(sender.balance_sov || 0);
          if (senderBal < totalDebit) {
            throw new Error(`Insufficient balance: available=${senderBal} SOV required=${totalDebit} SOV`);
          }

          const nextFrom = Math.round((senderBal - totalDebit) * 1_000_000) / 1_000_000;
          const nextTo = Math.round((Number(recipient.balance_sov || 0) + amountSov) * 1_000_000) / 1_000_000;

          await client.query(
            'UPDATE users SET balance_sov = $1, updated_at = $2 WHERE did = $3',
            [nextFrom, now, fromDid],
          );
          await client.query(
            'UPDATE users SET balance_sov = $1, updated_at = $2 WHERE did = $3',
            [nextTo, now, toDid],
          );
          await client.query(
            `INSERT INTO financial_ledger (id, from_did, to_did, amount_sov, fee_sov, tx_type, idempotency_key, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [txId, fromDid, toDid, amountSov, feeSov, txType, params.idempotencyKey || null, now],
          );
          if (params.idempotencyKey) {
            await client.query(
              `INSERT INTO financial_idempotency_keys
               (idempotency_key, user_did, operation_type, payload_hash, payload_json, tx_id, status, status_code, created_at, updated_at)
               VALUES ($1, $2, $3, $4, $5, $6, 'COMMITTED', 200, $7, $8)
               ON CONFLICT (idempotency_key) DO NOTHING`,
              [params.idempotencyKey, fromDid, txType, payloadHash, canonicalPayload, txId, now, now],
            );
          }

          return { ok: true, txId, fromBalance: nextFrom, toBalance: nextTo };
        });
      } catch (err: any) {
        if (err?.code === '23505' && params.idempotencyKey) {
          try {
            const raceRow = await this.pgPool.query<{ tx_id: string; payload_hash?: string }>(
              'SELECT tx_id, payload_hash FROM financial_idempotency_keys WHERE idempotency_key = $1',
              [params.idempotencyKey],
            );
            if (raceRow.rows.length > 0) {
              if (raceRow.rows[0].payload_hash && raceRow.rows[0].payload_hash !== payloadHash) {
                return {
                  ok: false,
                  isConflict: true,
                  error: 'Idempotency key conflict: request parameters do not match original transaction',
                };
              }
              return { ok: true, isReplay: true, txId: raceRow.rows[0].tx_id };
            }
          } catch {}
        }
        return { ok: false, error: err?.message || 'PostgreSQL atomic transfer failed' };
      }
    }

    const rawDb = this.getRawSqlite();
    if (!rawDb) {
      return { ok: false, error: 'Neither PostgreSQL nor SQLite storage is initialized' };
    }
    try {
      rawDb.exec('BEGIN IMMEDIATE');
      if (params.idempotencyKey) {
        const existingKey = rawDb
          .prepare('SELECT tx_id, payload_hash FROM financial_idempotency_keys WHERE idempotency_key = ?')
          .get(params.idempotencyKey) as any;
        if (existingKey) {
          rawDb.exec('ROLLBACK');
          if (existingKey.payload_hash && existingKey.payload_hash !== payloadHash) {
            return {
              ok: false,
              isConflict: true,
              error: 'Idempotency key conflict: request parameters do not match original transaction',
            };
          }
          return { ok: true, isReplay: true, txId: existingKey.tx_id };
        }
      }
      const sender = rawDb.prepare('SELECT did, balance_sov FROM users WHERE did = ?').get(fromDid) as any;
      const recipient = rawDb.prepare('SELECT did, balance_sov FROM users WHERE did = ?').get(toDid) as any;
      if (!sender) {
        rawDb.exec('ROLLBACK');
        return { ok: false, error: `Sender account not found: ${fromDid}` };
      }
      if (!recipient) {
        rawDb.exec('ROLLBACK');
        return { ok: false, error: `Recipient account not found: ${toDid}` };
      }
      const senderBal = Number(sender.balance_sov || 0);
      if (senderBal < totalDebit) {
        rawDb.exec('ROLLBACK');
        return { ok: false, error: `Insufficient balance: available=${senderBal} SOV required=${totalDebit} SOV` };
      }
      const nextFrom = Math.round((senderBal - totalDebit) * 1_000_000) / 1_000_000;
      const nextTo = Math.round((Number(recipient.balance_sov || 0) + amountSov) * 1_000_000) / 1_000_000;

      const debitRes = rawDb
        .prepare('UPDATE users SET balance_sov = ?, updated_at = ? WHERE did = ? AND balance_sov >= ?')
        .run(nextFrom, now, fromDid, totalDebit);
      if (!debitRes || debitRes.changes !== 1) {
        rawDb.exec('ROLLBACK');
        return { ok: false, error: 'Insufficient balance or concurrent debit detected' };
      }
      rawDb.prepare('UPDATE users SET balance_sov = ?, updated_at = ? WHERE did = ?').run(nextTo, now, toDid);
      rawDb.prepare(
        `INSERT INTO token_transfers (id, from_did, to_did, amount_sov, fee_sov, tx_type, created_at, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(txId, fromDid, toDid, amountSov, feeSov, txType, now, params.idempotencyKey || null);
      if (params.idempotencyKey) {
        rawDb.prepare(
          `INSERT OR IGNORE INTO financial_idempotency_keys
           (idempotency_key, user_did, operation_type, payload_hash, payload_json, tx_id, status, status_code, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'COMMITTED', 200, ?, ?)`,
        ).run(params.idempotencyKey, fromDid, txType, payloadHash, canonicalPayload, txId, now, now);
      }
      rawDb.exec('COMMIT');
      return { ok: true, txId, fromBalance: nextFrom, toBalance: nextTo };
    } catch (err: any) {
      try { rawDb.exec('ROLLBACK'); } catch (_) {}
      return { ok: false, error: err?.message || 'SQLite atomic transfer failed' };
    }
  }

  public async getPendingSettlementIntents(): Promise<any[]> {
    if (this.pgPool) {
      const res = await this.pgPool.query(
        "SELECT * FROM financial_settlement_intents WHERE state IN ('SUBMITTED', 'RECONCILIATION_REQUIRED') ORDER BY created_at ASC",
      );
      return res.rows;
    }
    if (this.sqliteEngine && typeof this.sqliteEngine.getPendingSettlementIntents === 'function') {
      return this.sqliteEngine.getPendingSettlementIntents();
    }
    return [];
  }

  public async commitSettlementIntent(params: {
    intentId: string;
    l1TxHash: string;
    l1BlockHeight: number;
  }): Promise<{ ok: boolean; fromBalance?: number; toBalance?: number; isReplay?: boolean; error?: string }> {
    const now = Date.now();
    if (this.pgPool) {
      try {
        return await this.withTransaction(async (client) => {
          const res = await client.query(
            'SELECT * FROM financial_settlement_intents WHERE id = $1 FOR UPDATE',
            [params.intentId],
          );
          const intent = res.rows[0];
          if (!intent) {
            throw new Error('Settlement intent not found');
          }
          if (intent.state === 'COMMITTED') {
            return { ok: true, isReplay: true };
          }
          if (intent.state !== 'RESERVED' && intent.state !== 'SUBMITTED' && intent.state !== 'RECONCILIATION_REQUIRED') {
            return { ok: false, error: `Cannot commit settlement intent in state ${String(intent.state)}` };
          }
          const transitioned = await client.query(
            `UPDATE financial_settlement_intents
             SET state = 'COMMITTED', l1_tx_hash = $1, l1_block_height = $2, committed_at = $3, updated_at = $4
             WHERE id = $5 AND state IN ('RESERVED', 'SUBMITTED', 'RECONCILIATION_REQUIRED')
             RETURNING id`,
            [params.l1TxHash, params.l1BlockHeight, now, now, intent.id],
          );
          if (!transitioned.rowCount || transitioned.rowCount === 0) {
            return { ok: false, error: `Settlement intent ${intent.id} is no longer eligible for commit` };
          }
          await client.query(
            'UPDATE users SET balance_sov = balance_sov + $1, updated_at = $2 WHERE did = $3',
            [Number(intent.amount_sov), now, intent.recipient_did],
          );
          await client.query(
            `INSERT INTO financial_ledger (id, from_did, to_did, amount_sov, fee_sov, tx_type, idempotency_key, created_at)
             VALUES ($1, $2, $3, $4, $5, 'L1_RECONCILED_TRANSFER', $6, $7)
             ON CONFLICT (id) DO NOTHING`,
            [intent.id, intent.sender_did, intent.recipient_did, Number(intent.amount_sov), Number(intent.fee_sov || 0), intent.idempotency_key || null, now],
          );
          const senderRes = await client.query<{ balance_sov: number }>('SELECT balance_sov FROM users WHERE did = $1', [intent.sender_did]);
          const recipRes = await client.query<{ balance_sov: number }>('SELECT balance_sov FROM users WHERE did = $1', [intent.recipient_did]);
          return {
            ok: true,
            fromBalance: senderRes.rows[0]?.balance_sov,
            toBalance: recipRes.rows[0]?.balance_sov,
          };
        });
      } catch (err: any) {
        return { ok: false, error: err?.message || 'Postgres settlement commit failed' };
      }
    }
    if (this.sqliteEngine && typeof this.sqliteEngine.commitSettlementIntent === 'function') {
      return this.sqliteEngine.commitSettlementIntent(params);
    }
    return { ok: false, error: 'Storage backend unavailable' };
  }

  public async failAndRefundSettlementIntent(params: {
    intentId: string;
    errorReason: string;
  }): Promise<{ ok: boolean; refunded?: boolean; error?: string }> {
    const now = Date.now();
    if (this.pgPool) {
      try {
        return await this.withTransaction(async (client) => {
          const res = await client.query(
            'SELECT * FROM financial_settlement_intents WHERE id = $1 FOR UPDATE',
            [params.intentId],
          );
          const intent = res.rows[0];
          if (!intent) throw new Error('Settlement intent not found');
          if (intent.state === 'FAILED') return { ok: true, refunded: false };
          if (intent.state === 'COMMITTED') throw new Error('Cannot refund committed settlement intent');

          const failUpd = await client.query(
            `UPDATE financial_settlement_intents
             SET state = 'FAILED', last_error = $1, failed_at = $2, updated_at = $3
             WHERE id = $4 AND state IN ('CREATED', 'RESERVED', 'SUBMITTED', 'RECONCILIATION_REQUIRED')
             RETURNING id`,
            [params.errorReason, now, now, intent.id],
          );
          if (!failUpd.rowCount || failUpd.rowCount === 0) {
            return { ok: false, error: `Settlement intent ${intent.id} is not eligible for refund` };
          }
          const totalRefund = Number(intent.amount_sov) + Number(intent.fee_sov || 0);
          await client.query(
            'UPDATE users SET balance_sov = balance_sov + $1, updated_at = $2 WHERE did = $3',
            [totalRefund, now, intent.sender_did],
          );
          return { ok: true, refunded: true };
        });
      } catch (err: any) {
        return { ok: false, error: err?.message || 'Postgres refund failed' };
      }
    }
    if (this.sqliteEngine && typeof this.sqliteEngine.failAndRefundSettlementIntent === 'function') {
      return this.sqliteEngine.failAndRefundSettlementIntent(params);
    }
    return { ok: false, error: 'Storage backend unavailable' };
  }

  public async upsertKycVerification(record: KycVerificationRecord): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO kyc_verifications
         (did, tier, status, provider, country, document_hash, reviewed_by, rejection_reason, submitted_at, verified_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (did) DO UPDATE SET
           tier = EXCLUDED.tier,
           status = EXCLUDED.status,
           provider = EXCLUDED.provider,
           country = EXCLUDED.country,
           document_hash = EXCLUDED.document_hash,
           reviewed_by = EXCLUDED.reviewed_by,
           rejection_reason = EXCLUDED.rejection_reason,
           verified_at = EXCLUDED.verified_at,
           updated_at = EXCLUDED.updated_at`,
        [
          record.did,
          record.tier,
          record.status,
          record.provider,
          record.country || null,
          record.documentHash || null,
          record.reviewedBy || null,
          record.rejectionReason || null,
          record.submittedAt,
          record.verifiedAt || null,
          record.updatedAt,
        ],
      );
    }
    const rawDb = this.getRawSqlite();
    if (rawDb) {
      rawDb.prepare(
        `INSERT OR REPLACE INTO kyc_verifications
         (did, tier, status, provider, country, document_hash, reviewed_by, rejection_reason, submitted_at, verified_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        record.did,
        record.tier,
        record.status,
        record.provider,
        record.country || null,
        record.documentHash || null,
        record.reviewedBy || null,
        record.rejectionReason || null,
        record.submittedAt,
        record.verifiedAt || null,
        record.updatedAt,
      );
    }
  }

  public async getKycVerification(did: string): Promise<KycVerificationRecord> {
    const fallback: KycVerificationRecord = {
      did,
      tier: 0,
      status: 'UNVERIFIED',
      provider: 'none',
      submittedAt: 0,
      updatedAt: 0,
    };
    if (this.pgPool) {
      const res = await this.pgPool.query('SELECT * FROM kyc_verifications WHERE did = $1', [did]);
      if (res.rows[0]) {
        const r = res.rows[0];
        return {
          did: r.did,
          tier: Number(r.tier || 0) as 0 | 1 | 2,
          status: r.status,
          provider: r.provider,
          country: r.country || undefined,
          documentHash: r.document_hash || undefined,
          reviewedBy: r.reviewed_by || undefined,
          rejectionReason: r.rejection_reason || undefined,
          submittedAt: Number(r.submitted_at || 0),
          verifiedAt: r.verified_at ? Number(r.verified_at) : undefined,
          updatedAt: Number(r.updated_at || 0),
        };
      }
      return fallback;
    }
    const rawDb = this.getRawSqlite();
    if (!rawDb) return fallback;
    try {
      const r = rawDb.prepare('SELECT * FROM kyc_verifications WHERE did = ?').get(did) as any;
      if (!r) return fallback;
      return {
        did: r.did,
        tier: Number(r.tier || 0) as 0 | 1 | 2,
        status: r.status,
        provider: r.provider,
        country: r.country || undefined,
        documentHash: r.document_hash || undefined,
        reviewedBy: r.reviewed_by || undefined,
        rejectionReason: r.rejection_reason || undefined,
        submittedAt: Number(r.submitted_at || 0),
        verifiedAt: r.verified_at ? Number(r.verified_at) : undefined,
        updatedAt: Number(r.updated_at || 0),
      };
    } catch {
      return fallback;
    }
  }

  public async recordFiatPayout(payout: FiatPayoutRecord): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO fiat_payouts
         (id, user_did, amount_sov, fiat_amount, currency, destination_ref, provider, external_payout_id, status, failure_reason, created_at, updated_at, settled_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id) DO UPDATE SET
           external_payout_id = COALESCE(EXCLUDED.external_payout_id, fiat_payouts.external_payout_id),
           status = EXCLUDED.status,
           failure_reason = EXCLUDED.failure_reason,
           updated_at = EXCLUDED.updated_at,
           settled_at = EXCLUDED.settled_at`,
        [
          payout.id,
          payout.userDid,
          payout.amountSov,
          payout.fiatAmount,
          payout.currency,
          payout.destinationRef,
          payout.provider,
          payout.externalPayoutId || null,
          payout.status,
          payout.failureReason || null,
          payout.createdAt,
          payout.updatedAt,
          payout.settledAt || null,
        ],
      );
    }
    const rawDb = this.getRawSqlite();
    if (rawDb) {
      rawDb.prepare(
        `INSERT OR REPLACE INTO fiat_payouts
         (id, user_did, amount_sov, fiat_amount, currency, destination_ref, provider, external_payout_id, status, failure_reason, created_at, updated_at, settled_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        payout.id,
        payout.userDid,
        payout.amountSov,
        payout.fiatAmount,
        payout.currency,
        payout.destinationRef,
        payout.provider,
        payout.externalPayoutId || null,
        payout.status,
        payout.failureReason || null,
        payout.createdAt,
        payout.updatedAt,
        payout.settledAt || null,
      );
    }
  }

  /**
   * Atomically transitions a fiat payout out of a non-terminal state (e.g. PENDING_BANK_PAYOUT)
   * into SETTLED or FAILED_REFUNDED, returning true only for the single winning writer.
   */
  public async transitionFiatPayoutStatus(params: {
    payoutId: string;
    nextStatus: 'SETTLED' | 'FAILED_REFUNDED';
    externalPayoutId?: string;
    failureReason?: string;
    settledAt?: number;
  }): Promise<{ transitioned: boolean; payout?: FiatPayoutRecord }> {
    const existing = await this.getFiatPayout(params.payoutId);
    if (!existing) return { transitioned: false };
    const now = Date.now();
    const extId = params.externalPayoutId || existing.externalPayoutId || null;

    if (this.pgPool) {
      const res = await this.pgPool.query(
        `UPDATE fiat_payouts
         SET status = $1,
             external_payout_id = COALESCE($2, external_payout_id),
             failure_reason = COALESCE($3, failure_reason),
             settled_at = COALESCE($4, settled_at),
             updated_at = $5
         WHERE id = $6 AND status NOT IN ('SETTLED', 'FAILED_REFUNDED')
         RETURNING id`,
        [params.nextStatus, extId, params.failureReason || null, params.settledAt || null, now, existing.id],
      );
      if (!res.rowCount || res.rowCount === 0) return { transitioned: false, payout: existing };
      const updated = (await this.getFiatPayout(existing.id)) || existing;
      return { transitioned: true, payout: updated };
    }

    const rawDb = this.getRawSqlite();
    if (rawDb) {
      const upd = rawDb
        .prepare(
          `UPDATE fiat_payouts
           SET status = ?,
               external_payout_id = COALESCE(?, external_payout_id),
               failure_reason = COALESCE(?, failure_reason),
               settled_at = COALESCE(?, settled_at),
               updated_at = ?
           WHERE id = ? AND status NOT IN ('SETTLED', 'FAILED_REFUNDED')`,
        )
        .run(params.nextStatus, extId, params.failureReason || null, params.settledAt || null, now, existing.id);
      if (!upd || upd.changes !== 1) return { transitioned: false, payout: existing };
      const updated = (await this.getFiatPayout(existing.id)) || existing;
      return { transitioned: true, payout: updated };
    }

    return { transitioned: false, payout: existing };
  }

  public async getFiatPayout(payoutId: string): Promise<FiatPayoutRecord | null> {
    if (this.pgPool) {
      const res = await this.pgPool.query('SELECT * FROM fiat_payouts WHERE id = $1 OR external_payout_id = $1 LIMIT 1', [payoutId]);
      const r = res.rows[0];
      if (!r) return null;
      return {
        id: r.id,
        userDid: r.user_did,
        amountSov: Number(r.amount_sov),
        fiatAmount: Number(r.fiat_amount),
        currency: r.currency,
        destinationRef: r.destination_ref,
        provider: r.provider,
        externalPayoutId: r.external_payout_id || undefined,
        status: r.status,
        failureReason: r.failure_reason || undefined,
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
        settledAt: r.settled_at ? Number(r.settled_at) : undefined,
      };
    }
    const rawDb = this.getRawSqlite();
    if (!rawDb) return null;
    try {
      const r = rawDb
        .prepare('SELECT * FROM fiat_payouts WHERE id = ? OR external_payout_id = ? LIMIT 1')
        .get(payoutId, payoutId) as any;
      if (!r) return null;
      return {
        id: r.id,
        userDid: r.user_did,
        amountSov: Number(r.amount_sov),
        fiatAmount: Number(r.fiat_amount),
        currency: r.currency,
        destinationRef: r.destination_ref,
        provider: r.provider,
        externalPayoutId: r.external_payout_id || undefined,
        status: r.status,
        failureReason: r.failure_reason || undefined,
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
        settledAt: r.settled_at ? Number(r.settled_at) : undefined,
      };
    } catch {
      return null;
    }
  }

  public async getDailyFiatPayoutSov(did: string, windowMs = 86_400_000): Promise<number> {
    const cutoff = Date.now() - windowMs;
    if (this.pgPool) {
      const res = await this.pgPool.query<{ total: number }>(
        "SELECT COALESCE(SUM(amount_sov), 0) AS total FROM fiat_payouts WHERE user_did = $1 AND status IN ('PENDING_BANK_PAYOUT', 'SETTLED') AND created_at >= $2",
        [did, cutoff],
      );
      return Number(res.rows[0]?.total || 0);
    }
    const rawDb = this.getRawSqlite();
    if (!rawDb) return 0;
    try {
      const row = rawDb.prepare(
        "SELECT COALESCE(SUM(amount_sov), 0) AS total FROM fiat_payouts WHERE user_did = ? AND status IN ('PENDING_BANK_PAYOUT', 'SETTLED') AND created_at >= ?",
      ).get(did, cutoff) as any;
      return Number(row?.total || 0);
    } catch {
      return 0;
    }
  }

  public async getDailyBridgeSov(did: string, windowMs = 86_400_000): Promise<number> {
    const cutoff = Date.now() - windowMs;
    if (this.pgPool) {
      const res = await this.pgPool.query<{ total: number }>(
        "SELECT COALESCE(SUM(amount_sov), 0) AS total FROM bridge_transfers WHERE sender_did = $1 AND status != 'FAILED' AND created_at >= $2",
        [did, cutoff],
      );
      return Number(res.rows[0]?.total || 0);
    }
    const rawDb = this.getRawSqlite();
    if (!rawDb) return 0;
    const row = rawDb.prepare(
      "SELECT COALESCE(SUM(CAST(amount AS REAL)), 0) AS total FROM bridge_transfers WHERE (sender_did = ? OR sender_address = ?) AND status != 'FAILED' AND created_at >= ?",
    ).get(did, did, cutoff) as any;
    return Number(row?.total || 0);
  }

  public async getSettlementBacklogStats(): Promise<{ pendingCount: number; reconciliationCount: number; failedCount: number }> {
    if (this.pgPool) {
      const res = await this.pgPool.query<{ state: string; cnt: string }>(
        'SELECT state, COUNT(*) AS cnt FROM financial_settlement_intents GROUP BY state',
      );
      let pendingCount = 0;
      let reconciliationCount = 0;
      let failedCount = 0;
      for (const r of res.rows) {
        const cnt = Number(r.cnt || 0);
        if (r.state === 'SUBMITTED') pendingCount += cnt;
        else if (r.state === 'RECONCILIATION_REQUIRED') {
          pendingCount += cnt;
          reconciliationCount += cnt;
        } else if (r.state === 'FAILED') failedCount += cnt;
      }
      return { pendingCount, reconciliationCount, failedCount };
    }
    const rawDb = this.getRawSqlite();
    if (!rawDb) return { pendingCount: 0, reconciliationCount: 0, failedCount: 0 };
    try {
      const rows = rawDb.prepare('SELECT state, COUNT(*) AS cnt FROM financial_settlement_intents GROUP BY state').all() as any[];
      let pendingCount = 0;
      let reconciliationCount = 0;
      let failedCount = 0;
      for (const r of rows) {
        const cnt = Number(r.cnt || 0);
        if (r.state === 'SUBMITTED') pendingCount += cnt;
        else if (r.state === 'RECONCILIATION_REQUIRED') {
          pendingCount += cnt;
          reconciliationCount += cnt;
        } else if (r.state === 'FAILED') failedCount += cnt;
      }
      return { pendingCount, reconciliationCount, failedCount };
    } catch {
      return { pendingCount: 0, reconciliationCount: 0, failedCount: 0 };
    }
  }

  public async saveEconomyState(state: Record<string, any>): Promise<void> {
    if (this.pgPool) {
      await this.ensurePostgresSchema();
      const now = Date.now();
      await this.withTransaction(async (client) => {
        if (Array.isArray(state.staking_delegations)) {
          await client.query('DELETE FROM staking_delegations');
          for (const d of state.staking_delegations) {
            if (!d?.delegatorDid || !d?.validatorAddress) continue;
            await client.query(
              `INSERT INTO staking_delegations (delegator_did, validator_address, amount_sov, lock_days, lock_tier, multiplier, locked_at, unlock_at, updated_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
              [
                String(d.delegatorDid),
                String(d.validatorAddress),
                Number(d.amountSov || 0),
                Number(d.lockDays || 0),
                String(d.lockTier || 'FLEX'),
                Number(d.multiplier || 1),
                Number(d.lockedAt || now),
                Number(d.unlockAt || 0),
                Number(d.updatedAt || now),
              ],
            );
          }
        }
        if (Array.isArray(state.unbonding_queue)) {
          await client.query('DELETE FROM unbonding_queue');
          for (const u of state.unbonding_queue) {
            if (!u?.id || !u?.ownerDid) continue;
            await client.query(
              `INSERT INTO unbonding_queue (id, owner_did, target, pool_kind, amount_sov, created_at, completion_time)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [
                String(u.id),
                String(u.ownerDid),
                String(u.target || ''),
                String(u.poolKind || 'delegation'),
                Number(u.amountSov || 0),
                Number(u.createdAt || now),
                Number(u.completionTime || 0),
              ],
            );
          }
        }
        if (Array.isArray(state.seeder_bonds)) {
          await client.query('DELETE FROM seeder_bonds');
          for (const b of state.seeder_bonds) {
            if (!b?.did) continue;
            const epochs = Array.isArray(b.claimedEpochs) ? b.claimedEpochs : [];
            await client.query(
              `INSERT INTO seeder_bonds (seeder_did, bonded_sov, slashed_sov, storage_capacity_gb, earned_sov, claimed_epochs_json, bonded_at, status, updated_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE', $8)`,
              [
                String(b.did),
                Number(b.bondedSov || 0),
                Number(b.slashedSov || 0),
                Number(b.storageCapacityGb || 10),
                Number(b.earnedSov || 0),
                JSON.stringify(epochs),
                Number(b.bondedAt || now),
                Number(b.updatedAt || now),
              ],
            );
            for (const ep of epochs) {
              await client.query(
                `INSERT INTO seeder_epoch_claims (seeder_did, epoch_id, reward_sov, claimed_at) VALUES ($1, $2, 0, $3) ON CONFLICT DO NOTHING`,
                [String(b.did), String(ep), now],
              );
            }
          }
        }
        if (Array.isArray(state.patron_stakes)) {
          await client.query('DELETE FROM patron_stakes');
          for (const p of state.patron_stakes) {
            if (!p?.fanDid || !p?.creatorDid) continue;
            await client.query(
              `INSERT INTO patron_stakes (fan_did, creator_did, amount_sov, lock_days, multiplier, unlock_at, staked_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [
                String(p.fanDid),
                String(p.creatorDid),
                Number(p.amountSov || 0),
                Number(p.lockDays || 0),
                Number(p.multiplier || 1),
                Number(p.unlockAt || 0),
                Number(p.stakedAt || now),
              ],
            );
          }
        }
        if (Array.isArray(state.vesting_schedules)) {
          await client.query('DELETE FROM vesting_schedules');
          for (const v of state.vesting_schedules) {
            const did = String(v?.did || v?.address || '');
            if (!did) continue;
            await client.query(
              `INSERT INTO vesting_schedules (id, beneficiary_did, address, total_locked_sov, released_sov, start_at, unlock_at, label, created_at)
               VALUES ($1, $2, $3, $4, 0, $5, $6, $7, $8)`,
              [
                did,
                did,
                String(v?.address || did),
                Number(v?.originalAmountSov || 0),
                Number(v?.cliffAt || 0),
                Number(v?.endAt || 0),
                v?.label ? String(v.label) : null,
                now,
              ],
            );
          }
        }
        if (state.claimable_staking_rewards && typeof state.claimable_staking_rewards === 'object') {
          await client.query('DELETE FROM claimable_staking_rewards');
          for (const [did, amt] of Object.entries(state.claimable_staking_rewards)) {
            await client.query(
              `INSERT INTO claimable_staking_rewards (did, amount_sov, updated_at) VALUES ($1, $2, $3)`,
              [String(did), Number(amt || 0), now],
            );
          }
        }
        if (Array.isArray(state.paid_handles)) {
          await client.query('DELETE FROM paid_handles');
          for (const h of state.paid_handles) {
            if (!h?.handle) continue;
            await client.query(
              `INSERT INTO paid_handles (handle, owner_did, fee_sov, burned_sov, registered_at) VALUES ($1, $2, $3, $4, $5)`,
              [String(h.handle), String(h.ownerDid || ''), Number(h.feeSov || 0), Number(h.burnedSov || 0), Number(h.registeredAt || now)],
            );
          }
        }
        if (state.economy_totals && typeof state.economy_totals === 'object') {
          await client.query(
            `INSERT INTO economy_totals (id, fee_pool_sov, burned_extra_sov, daily_burned_sov, last_burn_reset_at)
             VALUES ('global', $1, $2, $3, $4)
             ON CONFLICT (id) DO UPDATE SET
               fee_pool_sov = EXCLUDED.fee_pool_sov,
               burned_extra_sov = EXCLUDED.burned_extra_sov,
               daily_burned_sov = EXCLUDED.daily_burned_sov,
               last_burn_reset_at = EXCLUDED.last_burn_reset_at`,
            [
              Number(state.economy_totals.feePoolSov || 0),
              Number(state.economy_totals.burnedExtraSov || 0),
              Number(state.economy_totals.dailyBurnedSov || 0),
              Number(state.economy_totals.lastBurnResetAt || now),
            ],
          );
        }
      });
      return;
    }
    this.sqliteEngine?.saveEconomyState?.(state);
  }

  public async loadEconomyState(): Promise<any | null> {
    if (this.pgPool) {
      await this.ensurePostgresSchema();
      const delegs = (await this.pgPool.query('SELECT * FROM staking_delegations ORDER BY locked_at ASC')).rows.map((r: any) => ({
        delegatorDid: r.delegator_did,
        validatorAddress: r.validator_address,
        amountSov: Number(r.amount_sov || 0),
        lockDays: Number(r.lock_days || 0),
        lockTier: r.lock_tier || 'FLEX',
        multiplier: Number(r.multiplier || 1),
        lockedAt: Number(r.locked_at || 0),
        unlockAt: Number(r.unlock_at || 0),
        updatedAt: Number(r.updated_at || 0),
      }));
      const unbonding = (await this.pgPool.query('SELECT * FROM unbonding_queue ORDER BY created_at ASC')).rows.map((r: any) => ({
        id: r.id,
        ownerDid: r.owner_did,
        target: r.target,
        poolKind: r.pool_kind,
        amountSov: Number(r.amount_sov || 0),
        createdAt: Number(r.created_at || 0),
        completionTime: Number(r.completion_time || 0),
      }));
      const seederBonds = (await this.pgPool.query('SELECT * FROM seeder_bonds ORDER BY bonded_at ASC')).rows.map((r: any) => ({
        did: r.seeder_did,
        bondedSov: Number(r.bonded_sov || 0),
        storageCapacityGb: Number(r.storage_capacity_gb || 10),
        slashedSov: Number(r.slashed_sov || 0),
        earnedSov: Number(r.earned_sov || 0),
        claimedEpochs: JSON.parse(r.claimed_epochs_json || '[]'),
        bondedAt: Number(r.bonded_at || 0),
        updatedAt: Number(r.updated_at || 0),
      }));
      const patronStakes = (await this.pgPool.query('SELECT * FROM patron_stakes ORDER BY staked_at ASC')).rows.map((r: any) => ({
        fanDid: r.fan_did,
        creatorDid: r.creator_did,
        amountSov: Number(r.amount_sov || 0),
        lockDays: Number(r.lock_days || 0),
        multiplier: Number(r.multiplier || 1),
        unlockAt: Number(r.unlock_at || 0),
        stakedAt: Number(r.staked_at || 0),
      }));
      const vesting = (await this.pgPool.query('SELECT * FROM vesting_schedules')).rows.map((r: any) => ({
        did: r.beneficiary_did,
        address: r.address || r.beneficiary_did,
        originalAmountSov: Number(r.total_locked_sov || 0),
        cliffAt: Number(r.start_at || 0),
        endAt: Number(r.unlock_at || 0),
        label: r.label || undefined,
      }));
      const rewardsRows = (await this.pgPool.query('SELECT did, amount_sov FROM claimable_staking_rewards')).rows;
      const rewards: Record<string, number> = {};
      for (const r of rewardsRows) rewards[r.did] = Number(r.amount_sov || 0);
      const totRes = await this.pgPool.query("SELECT * FROM economy_totals WHERE id = 'global'");
      const tot = totRes.rows[0];
      return {
        staking_delegations: delegs,
        unbonding_queue: unbonding,
        seeder_bonds: seederBonds,
        patron_stakes: patronStakes,
        vesting_schedules: vesting,
        claimable_staking_rewards: rewards,
        pol_locks: [],
        paid_handles: [],
        storage_rent_logs: [],
        economy_totals: tot
          ? {
              feePoolSov: Number(tot.fee_pool_sov || 0),
              burnedExtraSov: Number(tot.burned_extra_sov || 0),
              dailyBurnedSov: Number(tot.daily_burned_sov || 0),
              lastBurnResetAt: Number(tot.last_burn_reset_at || Date.now()),
            }
          : null,
      };
    }
    return this.sqliteEngine?.loadEconomyState?.() || null;
  }

  public async getL1IndexerHeight(chainId = 'sovra-testnet-0'): Promise<number> {
    if (this.pgPool) {
      const res = await this.pgPool.query<{ last_height: string | number }>(
        'SELECT last_height FROM l1_indexer_cursor WHERE chain_id = $1',
        [chainId],
      );
      return Number(res.rows[0]?.last_height || 0);
    }
    const rawDb = this.getRawSqlite();
    if (!rawDb) return 0;
    try {
      const row = rawDb.prepare('SELECT last_height FROM l1_indexer_cursor WHERE chain_id = ?').get(chainId) as any;
      return Number(row?.last_height || 0);
    } catch {
      return 0;
    }
  }

  public async setL1IndexerHeight(chainId: string, height: number): Promise<void> {
    const now = Date.now();
    if (this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO l1_indexer_cursor (chain_id, last_height, updated_at) VALUES ($1, $2, $3)
         ON CONFLICT (chain_id) DO UPDATE SET last_height = EXCLUDED.last_height, updated_at = EXCLUDED.updated_at`,
        [chainId, height, now],
      );
      return;
    }
    const rawDb = this.getRawSqlite();
    if (rawDb) {
      rawDb.prepare(
        `INSERT OR REPLACE INTO l1_indexer_cursor (chain_id, last_height, updated_at) VALUES (?, ?, ?)`,
      ).run(chainId, height, now);
    }
  }

  public deriveUserSovraAddress(user: { did?: string; public_key?: string; publicKey?: string; l1_address?: string }): string | null {
    if (user.l1_address && /^sovra1[0-9a-z]+$/i.test(user.l1_address)) return user.l1_address;
    const rawPub = user.public_key || user.publicKey;
    if (rawPub) {
      try {
        const clean = String(rawPub).replace(/^0x/i, '').trim();
        if (/^[0-9a-fA-F]{64}$/.test(clean)) {
          return computeAddressFromPubKey(hexToBytes(clean));
        }
        if (clean.startsWith('did:key:z') && isValidEd25519DidKey(clean)) {
          return computeAddressFromPubKey(decodeEd25519DidKey(clean));
        }
      } catch {}
    }
    if (user.did && user.did.startsWith('did:key:z')) {
      try {
        if (isValidEd25519DidKey(user.did)) {
          return computeAddressFromPubKey(decodeEd25519DidKey(user.did));
        }
      } catch {}
    }
    return null;
  }

  public async resolveDidBySovraAddress(address: string): Promise<string | null> {
    const target = String(address || '').trim();
    if (!target) return null;
    if (target.startsWith('did:')) return target;

    if (this.pgPool) {
      const direct = await this.pgPool.query<{ did: string }>(
        'SELECT did FROM users WHERE l1_address = $1 LIMIT 1',
        [target],
      );
      if (direct.rows[0]?.did) return direct.rows[0].did;
      const br = await this.pgPool.query<{ sender_did: string }>(
        'SELECT sender_did FROM bridge_transfers WHERE target_address = $1 LIMIT 1',
        [target],
      );
      return br.rows[0]?.sender_did || null;
    }

    const rawDb = this.getRawSqlite();
    if (!rawDb) return null;
    try {
      const direct = rawDb.prepare('SELECT did FROM users WHERE l1_address = ? LIMIT 1').get(target) as any;
      if (direct?.did) return direct.did;
      const users = rawDb.prepare('SELECT did, public_key FROM users').all() as any[];
      for (const u of users) {
        const derived = this.deriveUserSovraAddress(u);
        if (derived === target) return u.did;
      }
      const br = rawDb.prepare('SELECT sender_did FROM bridge_transfers WHERE sender_address = ? LIMIT 1').get(target) as any;
      return br?.sender_did || null;
    } catch {
      return null;
    }
  }

  /**
   * Deterministically and idempotently credits an on-chain L1 Bech32 deposit into SQLite/PostgreSQL.
   */
  public async processOnChainDepositAtomic(params: {
    txHash: string;
    blockHeight: number;
    senderAddress: string;
    recipientAddress: string;
    recipientDid?: string;
    amountUsov: string | bigint;
    memo?: string;
  }): Promise<{ ok: boolean; isDuplicate?: boolean; recipientDid?: string; newBalanceSov?: number; error?: string }> {
    const txHash = String(params.txHash || '').trim().toUpperCase();
    if (!txHash) return { ok: false, error: 'Missing txHash' };
    const usov = BigInt(params.amountUsov || '0');
    if (usov <= 0n) return { ok: false, error: 'Non-positive deposit amountUsov' };
    const amountSov = Math.round((Number(usov) / 1_000_000) * 1_000_000) / 1_000_000;
    const recipientDid = params.recipientDid || (await this.resolveDidBySovraAddress(params.recipientAddress));
    if (!recipientDid) {
      return { ok: false, error: `No registered DID maps to L1 deposit address ${params.recipientAddress}` };
    }
    const now = Date.now();
    const idemKey = `l1_dep:${txHash}`;

    if (this.pgPool) {
      try {
        return await this.withTransaction(async (client) => {
          const ins = await client.query(
            `INSERT INTO l1_chain_deposits (tx_hash, block_height, sender_address, recipient_address, recipient_did, amount_usov, amount_sov, memo, indexed_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (tx_hash) DO NOTHING RETURNING tx_hash`,
            [txHash, params.blockHeight, params.senderAddress, params.recipientAddress, recipientDid, usov.toString(), amountSov, params.memo || null, now],
          );
          if (!ins.rowCount || ins.rowCount === 0) {
            return { ok: true, isDuplicate: true, recipientDid };
          }
          await client.query(
            'UPDATE users SET balance_sov = balance_sov + $1, l1_address = COALESCE(l1_address, $2), updated_at = $3 WHERE did = $4',
            [amountSov, params.recipientAddress, now, recipientDid],
          );
          await client.query(
            `INSERT INTO financial_ledger (id, from_did, to_did, amount_sov, fee_sov, tx_type, idempotency_key, created_at)
             VALUES ($1, $2, $3, $4, 0, 'L1_DEPOSIT', $5, $6) ON CONFLICT DO NOTHING`,
            [`l1dep_${txHash.slice(0, 24)}`, params.senderAddress, recipientDid, amountSov, idemKey, now],
          );
          const uRes = await client.query<{ balance_sov: number }>('SELECT balance_sov FROM users WHERE did = $1', [recipientDid]);
          return { ok: true, recipientDid, newBalanceSov: Number(uRes.rows[0]?.balance_sov || amountSov) };
        });
      } catch (err: any) {
        return { ok: false, error: err?.message || 'Postgres L1 deposit failed' };
      }
    }

    const rawDb = this.getRawSqlite();
    if (!rawDb) return { ok: false, error: 'SQLite storage unavailable' };
    try {
      rawDb.exec('BEGIN IMMEDIATE');
      const ins = rawDb.prepare(
        `INSERT OR IGNORE INTO l1_chain_deposits (tx_hash, block_height, sender_address, recipient_address, recipient_did, amount_usov, amount_sov, memo, indexed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(txHash, params.blockHeight, params.senderAddress, params.recipientAddress, recipientDid, usov.toString(), amountSov, params.memo || null, now);
      if (!ins || ins.changes !== 1) {
        rawDb.exec('ROLLBACK');
        return { ok: true, isDuplicate: true, recipientDid };
      }
      const uUpd = rawDb.prepare(
        'UPDATE users SET balance_sov = balance_sov + ?, l1_address = COALESCE(l1_address, ?), updated_at = ? WHERE did = ?',
      ).run(amountSov, params.recipientAddress, now, recipientDid);
      if (!uUpd || uUpd.changes !== 1) {
        rawDb.exec('ROLLBACK');
        return { ok: false, error: `Recipient user not found: ${recipientDid}` };
      }
      rawDb.prepare(
        `INSERT OR IGNORE INTO token_transfers (id, from_did, to_did, amount_sov, fee_sov, tx_type, created_at, idempotency_key)
         VALUES (?, ?, ?, ?, 0.0, 'L1_DEPOSIT', ?, ?)`,
      ).run(`l1dep_${txHash.slice(0, 24)}`, params.senderAddress, recipientDid, amountSov, now, idemKey);
      const uRow = rawDb.prepare('SELECT balance_sov FROM users WHERE did = ?').get(recipientDid) as any;
      rawDb.exec('COMMIT');
      return { ok: true, recipientDid, newBalanceSov: Number(uRow?.balance_sov || amountSov) };
    } catch (err: any) {
      try { rawDb.exec('ROLLBACK'); } catch {}
      return { ok: false, error: err?.message || 'SQLite L1 deposit failed' };
    }
  }

  public async reconcileWithdrawalByTx(params: {
    intentId?: string;
    txHash: string;
    blockHeight: number;
    senderDid?: string;
    recipientDid?: string;
    amountSov?: number;
    committed: boolean;
    errorReason?: string;
  }): Promise<{ reconciled: boolean; intentId?: string }> {
    let targetIntentId = params.intentId;
    if (!targetIntentId && params.senderDid && params.recipientDid && params.amountSov) {
      const pending = await this.getPendingSettlementIntents();
      const match = pending.find(
        (p: any) =>
          p.sender_did === params.senderDid &&
          p.recipient_did === params.recipientDid &&
          Math.abs(Number(p.amount_sov) - Number(params.amountSov)) < 1e-5,
      );
      if (match) targetIntentId = match.id;
    }
    if (!targetIntentId) return { reconciled: false };
    if (params.committed) {
      const res = await this.commitSettlementIntent({
        intentId: targetIntentId,
        l1TxHash: params.txHash,
        l1BlockHeight: params.blockHeight,
      });
      return { reconciled: Boolean(res.ok && !res.isReplay), intentId: targetIntentId };
    }
    const refRes = await this.failAndRefundSettlementIntent({
      intentId: targetIntentId,
      errorReason: params.errorReason || `Reconciled L1 failure at block ${params.blockHeight}`,
    });
    return { reconciled: Boolean(refRes.ok && refRes.refunded), intentId: targetIntentId };
  }

  public async upsertUserAtomic(user: {
    did: string;
    handle: string;
    displayName: string;
    balanceSov?: number;
    stakedSov?: number;
    pinHash?: string;
    role?: string;
    l1Address?: string;
  }): Promise<void> {
    const now = Date.now();
    const derivedAddr = this.deriveUserSovraAddress({ did: user.did, l1_address: user.l1Address }) || user.l1Address || null;
    if (this.pgPool) {
      await this.ensurePostgresSchema();
      await this.withTransaction(async (client) => {
        await client.query(
          `INSERT INTO users (did, handle, display_name, balance_sov, staked_sov, pin_hash, role, l1_address, status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ACTIVE', $9, $9)
           ON CONFLICT (did) DO UPDATE SET
             handle = EXCLUDED.handle,
             display_name = EXCLUDED.display_name,
             pin_hash = COALESCE(EXCLUDED.pin_hash, users.pin_hash),
             role = COALESCE(EXCLUDED.role, users.role),
             l1_address = COALESCE(EXCLUDED.l1_address, users.l1_address),
             updated_at = EXCLUDED.updated_at`,
          [
            user.did,
            user.handle,
            user.displayName || user.handle,
            Number(user.balanceSov || 0),
            Number(user.stakedSov || 0),
            user.pinHash || null,
            user.role || 'citizen',
            derivedAddr,
            now,
          ],
        );
      });
      return;
    }
    const raw = this.getRawSqlite();
    if (!raw) return;
    raw.exec('BEGIN IMMEDIATE');
    try {
      raw.prepare(`
        INSERT INTO users (did, handle, display_name, name, avatar, avatar_bg, balance_sov, staked_sov, l1_address, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, '#6366f1', ?, ?, ?, ?, ?)
        ON CONFLICT(did) DO UPDATE SET
          handle = excluded.handle,
          display_name = excluded.display_name,
          l1_address = COALESCE(excluded.l1_address, users.l1_address),
          updated_at = excluded.updated_at
      `).run(
        user.did,
        user.handle,
        user.displayName || user.handle,
        user.displayName || user.handle,
        (user.displayName || user.handle || 'S').charAt(0).toUpperCase(),
        Number(user.balanceSov || 0),
        Number(user.stakedSov || 0),
        derivedAddr,
        now,
        now,
      );
      raw.exec('COMMIT');
    } catch (e) {
      try { raw.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  public async saveUserSessionAtomic(session: {
    token: string;
    userDid: string;
    expiresAt?: number;
    createdAt?: number;
  }): Promise<void> {
    const now = session.createdAt || Date.now();
    const exp = session.expiresAt || (now + 7 * 24 * 60 * 60 * 1000);
    if (this.pgPool) {
      await this.ensurePostgresSchema();
      await this.pgPool.query(
        `INSERT INTO user_sessions (token, user_did, expires_at, created_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (token) DO UPDATE SET user_did = EXCLUDED.user_did, expires_at = EXCLUDED.expires_at`,
        [session.token, session.userDid, exp, now],
      );
      return;
    }
    const raw = this.getRawSqlite();
    if (!raw) return;
    raw.prepare(`
      INSERT OR REPLACE INTO user_sessions (token, user_did, device_name, device_type, ip_address, user_agent, created_at, last_active_at, expires_at, is_revoked)
      VALUES (?, ?, 'Workstation Desktop', 'Desktop', '127.0.0.1', 'Sovra API', ?, ?, ?, 0)
    `).run(session.token, session.userDid, now, now, exp);
  }

  public async revokeSessionAtomic(token: string, reason = 'Explicit revocation'): Promise<void> {
    if (!token) return;
    const now = Date.now();
    if (this.pgPool) {
      await this.ensurePostgresSchema();
      await this.pgPool.query('DELETE FROM user_sessions WHERE token = $1', [token]);
      return;
    }
    const raw = this.getRawSqlite();
    if (!raw) return;
    raw.exec('BEGIN IMMEDIATE');
    try {
      raw.prepare('UPDATE user_sessions SET is_revoked = 1, last_active_at = ? WHERE token = ?').run(now, token);
      raw.prepare('INSERT OR IGNORE INTO revoked_tokens (token, revoked_at, reason) VALUES (?, ?, ?)').run(token, now, reason);
      raw.exec('COMMIT');
    } catch {
      try { raw.exec('ROLLBACK'); } catch {}
    }
  }

  public async savePostAtomic(post: {
    id: string;
    authorDid: string;
    caption?: string;
    mediaCid?: string;
    postType?: string;
    visibility?: string;
    timestamp?: number;
  }): Promise<void> {
    const now = post.timestamp || Date.now();
    if (this.pgPool) {
      await this.ensurePostgresSchema();
      await this.pgPool.query(
        `INSERT INTO posts (id, author_did, caption, media_cid, post_type, visibility, likes_count, comments_count, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, 0, 0, $7)
         ON CONFLICT (id) DO UPDATE SET caption = EXCLUDED.caption, visibility = EXCLUDED.visibility`,
        [post.id, post.authorDid, post.caption || '', post.mediaCid || null, post.postType || 'text', post.visibility || 'public', now],
      );
      return;
    }
    this.sqliteEngine?.createPost?.(post);
  }

  public async saveDirectMessageAtomic(msg: {
    id: string;
    threadId?: string;
    senderDid: string;
    recipientDid: string;
    ciphertextHex?: string;
    ivHex?: string;
    tagHex?: string;
    isE2EE?: boolean;
    timestamp?: number;
    text?: string;
  }): Promise<void> {
    const now = msg.timestamp || Date.now();
    const threadId = msg.threadId || [msg.senderDid, msg.recipientDid].sort().join(':');
    if (this.pgPool) {
      await this.ensurePostgresSchema();
      await this.pgPool.query(
        `INSERT INTO direct_messages (id, thread_id, sender_did, recipient_did, ciphertext_hex, iv_hex, tag_hex, is_e2ee, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO NOTHING`,
        [
          msg.id,
          threadId,
          msg.senderDid,
          msg.recipientDid,
          msg.ciphertextHex || '',
          msg.ivHex || '',
          msg.tagHex || '',
          Boolean(msg.isE2EE),
          now,
        ],
      );
      return;
    }
    this.sqliteEngine?.createChatMessage?.({ ...msg, threadId, timestamp: now });
  }

  public async checkTradingIdempotency(
    idempotencyKey: string,
    payloadHash: string,
  ): Promise<{ exists: boolean; isConflict?: boolean; existingOrderId?: string }> {
    const idemKey = idempotencyKey ? `trade_ord:${idempotencyKey}` : '';
    if (!idemKey) return { exists: false };
    if (this.pgPool) {
      await this.ensurePostgresSchema();
      const prev = await this.pgPool.query<{ payload_hash: string; tx_id: string }>(
        'SELECT payload_hash, tx_id FROM financial_idempotency_keys WHERE idempotency_key = $1',
        [idemKey],
      );
      if (prev.rows.length > 0) {
        return {
          exists: true,
          isConflict: Boolean(payloadHash && prev.rows[0]!.payload_hash !== payloadHash),
          existingOrderId: prev.rows[0]!.tx_id,
        };
      }
      return { exists: false };
    }
    const raw = this.getRawSqlite();
    if (!raw) return { exists: false };
    const prev = raw.prepare('SELECT payload_hash, tx_id FROM financial_idempotency_keys WHERE idempotency_key = ?').get(idemKey) as any;
    if (prev) {
      return {
        exists: true,
        isConflict: Boolean(payloadHash && prev.payload_hash !== payloadHash),
        existingOrderId: prev.tx_id,
      };
    }
    return { exists: false };
  }

  public async recordTradingMutationAtomic(params: {
    idempotencyKey?: string;
    userDid: string;
    payloadHash?: string;
    payloadJson?: string;
    order?: any;
    trades?: any[];
    updatedUserBalances?: Array<{ did: string; balanceSov: number }>;
  }): Promise<{ ok: boolean; isReplay?: boolean; isConflict?: boolean; existingOrderId?: string; error?: string }> {
    const now = Date.now();
    const idemKey = params.idempotencyKey ? `trade_ord:${params.idempotencyKey}` : '';
    const pHash = params.payloadHash || '';
    const pJson = params.payloadJson || JSON.stringify(params.order || {});

    if (this.pgPool) {
      await this.ensurePostgresSchema();
      return this.withTransaction(async (client) => {
        if (idemKey) {
          const prev = await client.query<{ payload_hash: string; tx_id: string }>(
            'SELECT payload_hash, tx_id FROM financial_idempotency_keys WHERE idempotency_key = $1 FOR UPDATE',
            [idemKey],
          );
          if (prev.rows.length > 0) {
            if (pHash && prev.rows[0]!.payload_hash !== pHash) {
              return { ok: false, isConflict: true, existingOrderId: prev.rows[0]!.tx_id, error: 'Idempotency key conflict with different order parameters' };
            }
            return { ok: true, isReplay: true, existingOrderId: prev.rows[0]!.tx_id };
          }
        }

        if (params.order) {
          const o = params.order;
          await client.query(
            `INSERT INTO trading_orders (order_id, user_did, side, order_type, price_scaled, quantity_usov, remaining_usov, filled_usov, locked_amount, remaining_locked_scaled, status, client_nonce, is_demo, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
             ON CONFLICT (order_id) DO UPDATE SET
               remaining_usov = EXCLUDED.remaining_usov,
               filled_usov = EXCLUDED.filled_usov,
               remaining_locked_scaled = EXCLUDED.remaining_locked_scaled,
               status = EXCLUDED.status,
               updated_at = EXCLUDED.updated_at`,
            [
              o.orderId, o.userDid, o.side, o.orderType, String(o.priceScaled),
              String(o.quantityUsov), String(o.remainingUsov), String(o.filledUsov),
              String(o.lockedAmount), o.remainingLockedScaled !== undefined ? String(o.remainingLockedScaled) : null,
              o.status, o.clientNonce || null, Boolean(o.isDemo), Number(o.createdAt || now), Number(o.updatedAt || now),
            ],
          );
        }

        for (const t of params.trades || []) {
          await client.query(
            `INSERT INTO trading_trades (trade_id, buy_order_id, sell_order_id, buyer_did, seller_did, price_scaled, quantity_usov, gross_fiat_scaled, maker_fee_scaled, taker_fee_scaled, tds_withheld_scaled, is_maker_buyer, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
             ON CONFLICT (trade_id) DO NOTHING`,
            [
              t.tradeId, t.buyOrderId, t.sellOrderId, t.buyerDid, t.sellerDid,
              String(t.priceScaled), String(t.quantityUsov), String(t.grossFiatScaled),
              String(t.makerFeeScaled), String(t.takerFeeScaled), String(t.tdsWithheldScaled),
              Boolean(t.isMakerBuyer), Number(t.createdAt || now),
            ],
          );
        }

        for (const ub of params.updatedUserBalances || []) {
          await client.query('UPDATE users SET balance_sov = $1, updated_at = $2 WHERE did = $3', [ub.balanceSov, now, ub.did]);
        }

        if (idemKey) {
          await client.query(
            `INSERT INTO financial_idempotency_keys (idempotency_key, user_did, operation_type, payload_hash, payload_json, tx_id, status, status_code, created_at, updated_at)
             VALUES ($1, $2, 'TRADING_ORDER', $3, $4, $5, 'COMMITTED', 200, $6, $6)`,
            [idemKey, params.userDid, pHash, pJson, params.order?.orderId || `tr_${now}`, now],
          );
        }
        return { ok: true };
      });
    }

    const raw = this.getRawSqlite();
    if (!raw) return { ok: true };
    raw.exec('BEGIN IMMEDIATE');
    try {
      if (idemKey) {
        const prev = raw.prepare('SELECT payload_hash, tx_id FROM financial_idempotency_keys WHERE idempotency_key = ?').get(idemKey) as any;
        if (prev) {
          raw.exec('ROLLBACK');
          if (pHash && prev.payload_hash !== pHash) {
            return { ok: false, isConflict: true, existingOrderId: prev.tx_id, error: 'Idempotency key conflict with different order parameters' };
          }
          return { ok: true, isReplay: true, existingOrderId: prev.tx_id };
        }
      }

      if (params.order) {
        const o = params.order;
        raw.prepare(`
          INSERT INTO trading_orders (order_id, user_did, side, order_type, price_scaled, quantity_usov, remaining_usov, filled_usov, locked_amount, remaining_locked_scaled, status, client_nonce, is_demo, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(order_id) DO UPDATE SET
            remaining_usov = excluded.remaining_usov,
            filled_usov = excluded.filled_usov,
            remaining_locked_scaled = excluded.remaining_locked_scaled,
            status = excluded.status,
            updated_at = excluded.updated_at
        `).run(
          o.orderId, o.userDid, o.side, o.orderType, String(o.priceScaled),
          String(o.quantityUsov), String(o.remainingUsov), String(o.filledUsov),
          String(o.lockedAmount), o.remainingLockedScaled !== undefined ? String(o.remainingLockedScaled) : null,
          o.status, o.clientNonce || null, o.isDemo ? 1 : 0, Number(o.createdAt || now), Number(o.updatedAt || now),
        );
      }

      for (const t of params.trades || []) {
        raw.prepare(`
          INSERT OR IGNORE INTO trading_trades (trade_id, buy_order_id, sell_order_id, buyer_did, seller_did, price_scaled, quantity_usov, gross_fiat_scaled, maker_fee_scaled, taker_fee_scaled, tds_withheld_scaled, is_maker_buyer, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          t.tradeId, t.buyOrderId, t.sellOrderId, t.buyerDid, t.sellerDid,
          String(t.priceScaled), String(t.quantityUsov), String(t.grossFiatScaled),
          String(t.makerFeeScaled), String(t.takerFeeScaled), String(t.tdsWithheldScaled),
          t.isMakerBuyer ? 1 : 0, Number(t.createdAt || now),
        );
      }

      for (const ub of params.updatedUserBalances || []) {
        raw.prepare('UPDATE users SET balance_sov = ?, updated_at = ? WHERE did = ?').run(ub.balanceSov, now, ub.did);
      }

      if (idemKey) {
        raw.prepare(`
          INSERT INTO financial_idempotency_keys (idempotency_key, user_did, operation_type, payload_hash, payload_json, tx_id, status, status_code, created_at, updated_at)
          VALUES (?, ?, 'TRADING_ORDER', ?, ?, ?, 'COMMITTED', 200, ?, ?)
        `).run(idemKey, params.userDid, pHash, pJson, params.order?.orderId || `tr_${now}`, now, now);
      }
      raw.exec('COMMIT');
      return { ok: true };
    } catch (e) {
      try { raw.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  public async saveDaoProposalAtomic(proposal: any): Promise<void> {
    if (!proposal || !proposal.id) return;
    if (this.pgPool) {
      await this.ensurePostgresSchema();
      await this.pgPool.query(
        `INSERT INTO governance_proposals (id, title, description, creator_did, category, options_json, quorum_threshold, duration_days, status, votes_json, votes_count, quadratic_tallies_json, leading_option, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           votes_json = EXCLUDED.votes_json,
           votes_count = EXCLUDED.votes_count,
           quadratic_tallies_json = EXCLUDED.quadratic_tallies_json,
           leading_option = EXCLUDED.leading_option`,
        [
          proposal.id,
          String(proposal.title || ''),
          String(proposal.description || ''),
          String(proposal.creatorDid || ''),
          String(proposal.category || 'general'),
          JSON.stringify(proposal.options || ['YES', 'NO', 'ABSTAIN']),
          Number(proposal.quorumThreshold || 50),
          Number(proposal.durationDays || 7),
          String(proposal.status || 'ACTIVE'),
          JSON.stringify(proposal.votes || []),
          Number(proposal.votesCount || 0),
          JSON.stringify(proposal.quadraticTallies || {}),
          String(proposal.leadingOption || 'YES'),
          Number(proposal.createdAt || Date.now()),
        ],
      );
      return;
    }
    const raw = this.getRawSqlite();
    if (!raw) return;
    raw.prepare(`
      INSERT INTO governance_proposals (id, title, description, creator_did, category, options_json, quorum_threshold, duration_days, status, votes_json, votes_count, quadratic_tallies_json, leading_option, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        votes_json = excluded.votes_json,
        votes_count = excluded.votes_count,
        quadratic_tallies_json = excluded.quadratic_tallies_json,
        leading_option = excluded.leading_option
    `).run(
      proposal.id,
      String(proposal.title || ''),
      String(proposal.description || ''),
      String(proposal.creatorDid || ''),
      String(proposal.category || 'general'),
      JSON.stringify(proposal.options || ['YES', 'NO', 'ABSTAIN']),
      Number(proposal.quorumThreshold || 50),
      Number(proposal.durationDays || 7),
      String(proposal.status || 'ACTIVE'),
      JSON.stringify(proposal.votes || []),
      Number(proposal.votesCount || 0),
      JSON.stringify(proposal.quadraticTallies || {}),
      String(proposal.leadingOption || 'YES'),
      Number(proposal.createdAt || Date.now()),
    );
  }

  public saveMultisigProposalSync(proposal: any): void {
    const raw = this.getRawSqlite();
    if (!raw || !proposal?.id) return;
    try {
      raw.prepare(`
        INSERT INTO governance_multisig_proposals (id, action, payload_json, payload_hash, proposer_did, proposer_role, required_signatures, signatures_json, status, created_at, expires_at, ready_at, timelock_duration_ms, timelock_expires_at, executed_at, rejection_reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          signatures_json = excluded.signatures_json,
          status = excluded.status,
          ready_at = excluded.ready_at,
          timelock_expires_at = excluded.timelock_expires_at,
          executed_at = excluded.executed_at,
          rejection_reason = excluded.rejection_reason
      `).run(
        proposal.id,
        String(proposal.action),
        JSON.stringify(proposal.payload || {}),
        proposal.payloadHash || null,
        String(proposal.proposerDid),
        String(proposal.proposerRole),
        Number(proposal.requiredSignatures || 3),
        JSON.stringify(proposal.signatures || []),
        String(proposal.status || 'PENDING'),
        Number(proposal.createdAt || Date.now()),
        proposal.expiresAt ?? null,
        proposal.readyAt ?? null,
        proposal.timelockDurationMs ?? null,
        proposal.timelockExpiresAt ?? null,
        proposal.executedAt ?? null,
        proposal.rejectionReason ?? null,
      );
    } catch {}
  }

  public saveCircuitBreakerSync(cb: any): void {
    const raw = this.getRawSqlite();
    if (!raw || !cb) return;
    try {
      raw.prepare(`
        INSERT INTO governance_circuit_breaker (id, active, paused_scopes_json, triggered_by_did, triggered_by_role, reason, timestamp, expires_at)
        VALUES ('global', ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          active = excluded.active,
          paused_scopes_json = excluded.paused_scopes_json,
          triggered_by_did = excluded.triggered_by_did,
          triggered_by_role = excluded.triggered_by_role,
          reason = excluded.reason,
          timestamp = excluded.timestamp,
          expires_at = excluded.expires_at
      `).run(
        cb.active ? 1 : 0,
        JSON.stringify(cb.pausedScopes || []),
        String(cb.triggeredByDid || 'system'),
        String(cb.triggeredByRole || 'SUPER_ADMIN'),
        String(cb.reason || ''),
        Number(cb.timestamp || Date.now()),
        cb.expiresAt ?? null,
      );
    } catch {}
  }

  public loadMultisigProposalsSync(): any[] {
    const raw = this.getRawSqlite();
    if (!raw) return [];
    try {
      const rows = raw.prepare('SELECT * FROM governance_multisig_proposals ORDER BY created_at DESC').all() as any[];
      return rows.map((r) => ({
        id: r.id,
        action: r.action,
        payload: JSON.parse(r.payload_json || '{}'),
        payloadHash: r.payload_hash || undefined,
        proposerDid: r.proposer_did,
        proposerRole: r.proposer_role,
        requiredSignatures: Number(r.required_signatures || 3),
        signatures: JSON.parse(r.signatures_json || '[]'),
        status: r.status,
        createdAt: Number(r.created_at),
        expiresAt: r.expires_at != null ? Number(r.expires_at) : undefined,
        readyAt: r.ready_at != null ? Number(r.ready_at) : undefined,
        timelockDurationMs: r.timelock_duration_ms != null ? Number(r.timelock_duration_ms) : undefined,
        timelockExpiresAt: r.timelock_expires_at != null ? Number(r.timelock_expires_at) : undefined,
        executedAt: r.executed_at != null ? Number(r.executed_at) : undefined,
        rejectionReason: r.rejection_reason || undefined,
      }));
    } catch {
      return [];
    }
  }

  /**
   * Executes a PostgreSQL callback inside a transaction scoped strictly to a single tenant DID (SEC-015).
   * Uses transaction-local set_config('sovra.tenant_did', $1, true) so context never leaks across pooled connections.
   */
  public async withTenantContext<T>(tenantDid: string, fn: (client: PgClientLike) => Promise<T>): Promise<T> {
    if (!this.pgPool) {
      throw new Error('PostgreSQL pool not configured for withTenantContext');
    }
    const cleanDid = String(tenantDid || '').trim();
    if (!cleanDid) {
      throw new Error('Non-empty tenantDid is required for RLS tenant isolation');
    }
    const client = await this.pgPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('sovra.tenant_did', $1, true)", [cleanDid]);
      await client.query("SELECT set_config('sovra.bypass_rls', 'false', true)");
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  public async withSystemBypassRls<T>(fn: (client: PgClientLike) => Promise<T>): Promise<T> {
    if (!this.pgPool) {
      throw new Error('PostgreSQL pool not configured for withSystemBypassRls');
    }
    const client = await this.pgPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('sovra.bypass_rls', 'true', true)");
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  public async close(): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.end();
      this.pgPool = null;
    }
  }
}
