/**
 * @file scripts/infra/prepare-mainnet2-genesis.ts
 * Safe DRY-RUN-ONLY Builder & Verifier for the authoritative `sovra-mainnet-2` genesis ceremony.
 *
 * STRICT SAFETY:
 * - Accepts PUBLIC KEYS ONLY. Recursively rejects any private key, mnemonic, seed phrase,
 *   or secret-bearing field (fail closed).
 * - NEVER modifies or overwrites `chain/genesis.json` or `chain/sovra-mainnet-node/genesis.json`.
 * - Enforces:
 *     * >= 4 unique Ed25519 validators (32-byte pubkey hex, power > 0)
 *     * >= 5 unique Security Council seats (required_approvals >= 3, unique DIDs/pubkeys)
 *     * explicit bounded max_gas > 0 (rejects -1 / 0)
 *     * exact sum(accounts) === 30,000,000,000,000 uSOV (GenesisCap; rejects 100T!)
 *     * valid BIP-0173 Cosmos `sovra1...` account addresses
 *     * ZERO hits against the RISK-001 compromised validator key denylist
 * - Emits a deterministic canonical JSON document + SHA-256 ceremony checksum.
 *
 * Usage:
 *   node --experimental-strip-types scripts/infra/prepare-mainnet2-genesis.ts --manifest <path.json> [--out-dryrun <path.json>]
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { GENESIS_CAP_USOV, decodeCosmosBech32 } from '../core/monetary-policy.ts';
import { scanTextForCompromisedKeys, COMPROMISED_VALIDATOR_DENYLIST } from '../security/check-compromised-validator-keys.ts';

const FORBIDDEN_SECRET_KEY_RE = /^(priv_?key|private_?key|mnemonic|seed_?phrase|secret|secret_?key|passphrase|password|xprv|keystore)$/i;
const PEM_SECRET_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i;
const ED25519_PUB_HEX_RE = /^[0-9a-f]{64}$/i;
const UINT_STR_RE = /^\d+$/;

export interface Mainnet2ValidatorInput {
  moniker: string;
  pub_key_hex: string; // 32-byte Ed25519 public key (64 hex chars)
  power: number;
}

export interface Mainnet2CouncilSeatInput {
  seat: number;
  did: string;
  label: string;
  pub_key_hex: string; // 32-byte Ed25519 public key (64 hex chars)
}

export interface Mainnet2AccountInput {
  address: string; // BIP-0173 Cosmos sovra1... (20 bytes)
  amount_usov: string; // Integer uSOV string
}

export interface Mainnet2CeremonyManifest {
  chain_id: string;
  genesis_time: string; // ISO-8601 UTC
  max_gas: number;
  max_bytes?: number;
  fee_burn_bps?: number;
  required_approvals: number;
  timelock_delay_seconds: number;
  sunset_height: number;
  validators: Mainnet2ValidatorInput[];
  security_council: Mainnet2CouncilSeatInput[];
  accounts: Mainnet2AccountInput[];
}

export interface DryRunGenesisResult {
  ok: boolean;
  errors: string[];
  sha256?: string;
  chainId?: string;
  totalAccountsUsov?: string;
  validatorCount?: number;
  councilSeatCount?: number;
  genesisJson?: string;
}

function scanObjectForSecretFields(node: unknown, pathPrefix: string, errors: string[]): void {
  if (node === null || node === undefined) return;
  if (typeof node === 'string') {
    if (PEM_SECRET_RE.test(node)) {
      errors.push(`FORBIDDEN_SECRET_MATERIAL at ${pathPrefix}: PEM private key detected`);
    }
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, idx) => scanObjectForSecretFields(item, `${pathPrefix}[${idx}]`, errors));
    return;
  }
  if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const nextPath = pathPrefix ? `${pathPrefix}.${k}` : k;
      if (FORBIDDEN_SECRET_KEY_RE.test(k)) {
        errors.push(`FORBIDDEN_SECRET_FIELD: "${nextPath}" is prohibited in public ceremony manifests`);
        continue;
      }
      scanObjectForSecretFields(v, nextPath, errors);
    }
  }
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      out[k] = canonicalize((value as Record<string, unknown>)[k]);
    }
    return out;
  }
  return value;
}

function checkCompromisedPubHex(pubHex: string, label: string, errors: string[]): void {
  const norm = pubHex.toLowerCase();
  let raw: Buffer;
  try {
    raw = Buffer.from(norm, 'hex');
  } catch {
    return;
  }
  const fp16 = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
  const hit = COMPROMISED_VALIDATOR_DENYLIST.find((e) => e.sha256Fp16 === fp16);
  if (hit) {
    errors.push(`COMPROMISED_KEY_DENYLIST: ${label} matches burned key fp16=${fp16} (${hit.sourcePath})`);
  }
}

export function buildDryRunMainnet2Genesis(manifest: Mainnet2CeremonyManifest): DryRunGenesisResult {
  const errors: string[] = [];

  // 1. Refuse ANY secret-bearing field or PEM key anywhere in manifest
  scanObjectForSecretFields(manifest, '', errors);

  // 2. Scan serialized manifest text against RISK-001 compromised validator denylist
  const rawText = JSON.stringify(manifest);
  const denylistHits = scanTextForCompromisedKeys('manifest.json', rawText);
  for (const h of denylistHits) {
    errors.push(`RISK001_DENYLIST_HIT: ${h.reason}=${h.matchValue} (${h.sourcePath})`);
  }

  // 3. Chain ID, Genesis Time, Bounded MaxGas
  const chainId = String(manifest?.chain_id || '').trim();
  if (!chainId) {
    errors.push('INVALID_CHAIN_ID: chain_id is required');
  } else if (chainId === 'sovra-mainnet-1') {
    errors.push('INVALID_CHAIN_ID: sovra-mainnet-2 ceremony must not reuse legacy conflicted sovra-mainnet-1');
  }

  const genTimeMs = Date.parse(String(manifest?.genesis_time || ''));
  if (!Number.isFinite(genTimeMs)) {
    errors.push('INVALID_GENESIS_TIME: genesis_time must be valid ISO-8601 UTC timestamp');
  }

  const maxGas = Number(manifest?.max_gas);
  if (!Number.isInteger(maxGas) || maxGas <= 0) {
    errors.push(`INVALID_MAX_GAS: max_gas must be a positive integer (got ${String(manifest?.max_gas)})`);
  }

  const maxBytes = manifest?.max_bytes === undefined ? 2 * 1024 * 1024 : Number(manifest.max_bytes);
  if (!Number.isInteger(maxBytes) || maxBytes < 65536 || maxBytes > 16 * 1024 * 1024) {
    errors.push(`INVALID_MAX_BYTES: max_bytes out of safe bounds [65536..16777216] (got ${String(manifest?.max_bytes)})`);
  }

  const feeBurnBps = manifest?.fee_burn_bps === undefined ? 5000 : Number(manifest.fee_burn_bps);
  if (!Number.isInteger(feeBurnBps) || feeBurnBps < 5000 || feeBurnBps > 7000) {
    errors.push(`INVALID_FEE_BURN_BPS: fee_burn_bps must be in [5000..7000] (got ${String(manifest?.fee_burn_bps)})`);
  }

  // 4. >= 4 unique Ed25519 validators
  const vals = Array.isArray(manifest?.validators) ? manifest.validators : [];
  if (vals.length < 4) {
    errors.push(`INSUFFICIENT_VALIDATORS: require >= 4 independent validators, got ${vals.length}`);
  }
  const seenValPubs = new Set<string>();
  const seenMonikers = new Set<string>();
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i]!;
    const moniker = String(v?.moniker || '').trim();
    const pubHex = String(v?.pub_key_hex || '').trim().toLowerCase();
    const power = Number(v?.power);
    if (!moniker || seenMonikers.has(moniker)) {
      errors.push(`INVALID_VALIDATOR_MONIKER: validators[${i}] missing or duplicate moniker`);
    }
    seenMonikers.add(moniker);
    if (!ED25519_PUB_HEX_RE.test(pubHex)) {
      errors.push(`INVALID_VALIDATOR_PUBKEY: validators[${i}] must be 64-char hex Ed25519 public key`);
    } else if (seenValPubs.has(pubHex)) {
      errors.push(`DUPLICATE_VALIDATOR_PUBKEY: validators[${i}] repeats pub_key_hex`);
    } else {
      seenValPubs.add(pubHex);
      checkCompromisedPubHex(pubHex, `validators[${i}]`, errors);
    }
    if (!Number.isInteger(power) || power <= 0) {
      errors.push(`INVALID_VALIDATOR_POWER: validators[${i}] power must be positive integer`);
    }
  }

  // 5. >= 5 unique Security Council seats (threshold >= 3)
  const seats = Array.isArray(manifest?.security_council) ? manifest.security_council : [];
  if (seats.length < 5) {
    errors.push(`INSUFFICIENT_COUNCIL_SEATS: require >= 5 seats, got ${seats.length}`);
  }
  const reqApprovals = Number(manifest?.required_approvals);
  if (!Number.isInteger(reqApprovals) || reqApprovals < 3 || reqApprovals > seats.length) {
    errors.push(`INVALID_COUNCIL_THRESHOLD: required_approvals=${String(manifest?.required_approvals)} invalid for ${seats.length} seats`);
  }
  const timelock = Number(manifest?.timelock_delay_seconds);
  if (!Number.isInteger(timelock) || timelock < 0) {
    errors.push('INVALID_TIMELOCK: timelock_delay_seconds must be non-negative integer');
  }
  const sunsetHeight = Number(manifest?.sunset_height);
  if (!Number.isInteger(sunsetHeight) || sunsetHeight <= 0) {
    errors.push('INVALID_SUNSET_HEIGHT: sunset_height must be positive integer');
  }
  const seenCouncilPubs = new Set<string>();
  const seenCouncilDids = new Set<string>();
  for (let i = 0; i < seats.length; i++) {
    const s = seats[i]!;
    const did = String(s?.did || '').trim();
    const pubHex = String(s?.pub_key_hex || '').trim().toLowerCase();
    if (!did || seenCouncilDids.has(did)) {
      errors.push(`INVALID_COUNCIL_DID: security_council[${i}] missing or duplicate DID`);
    }
    seenCouncilDids.add(did);
    if (!ED25519_PUB_HEX_RE.test(pubHex)) {
      errors.push(`INVALID_COUNCIL_PUBKEY: security_council[${i}] must be 64-char hex Ed25519 public key`);
    } else if (seenCouncilPubs.has(pubHex)) {
      errors.push(`DUPLICATE_COUNCIL_PUBKEY: security_council[${i}] repeats pub_key_hex`);
    } else {
      seenCouncilPubs.add(pubHex);
      checkCompromisedPubHex(pubHex, `security_council[${i}]`, errors);
    }
  }

  // 6. Accounts sum strictly === GenesisCap (30,000,000,000,000 uSOV)
  const accounts = Array.isArray(manifest?.accounts) ? manifest.accounts : [];
  if (accounts.length === 0) {
    errors.push('MISSING_ACCOUNTS: at least one genesis account is required');
  }
  const seenAddrs = new Set<string>();
  let totalUsov = 0n;
  for (let i = 0; i < accounts.length; i++) {
    const a = accounts[i]!;
    const addr = String(a?.address || '').trim();
    const amtStr = String(a?.amount_usov || '').trim();
    try {
      const dec = decodeCosmosBech32(addr, 'sovra');
      if (dec.data.length !== 20) {
        errors.push(`INVALID_ACCOUNT_ADDRESS: accounts[${i}] decoded length ${dec.data.length} != 20`);
      }
    } catch (e: any) {
      errors.push(`INVALID_ACCOUNT_ADDRESS: accounts[${i}] "${addr}": ${e?.message || e}`);
    }
    if (seenAddrs.has(addr)) {
      errors.push(`DUPLICATE_ACCOUNT_ADDRESS: accounts[${i}] "${addr}"`);
    }
    seenAddrs.add(addr);
    if (!UINT_STR_RE.test(amtStr) || BigInt(amtStr) <= 0n) {
      errors.push(`INVALID_ACCOUNT_AMOUNT: accounts[${i}] "${amtStr}" must be positive integer uSOV`);
    } else {
      totalUsov += BigInt(amtStr);
    }
  }
  if (totalUsov !== GENESIS_CAP_USOV) {
    errors.push(`GENESIS_CAP_VIOLATION: sum(accounts)=${totalUsov.toString()} != GenesisCap ${GENESIS_CAP_USOV.toString()} uSOV`);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const genesisObj = canonicalize({
    chain_id: chainId,
    dry_run_only: true,
    genesis_time: new Date(genTimeMs).toISOString(),
    initial_height: '1',
    consensus_params: {
      block: {
        max_bytes: String(maxBytes),
        max_gas: String(maxGas),
      },
      validator: {
        pub_key_types: ['ed25519'],
      },
    },
    validators: [...vals]
      .sort((a, b) => a.moniker.localeCompare(b.moniker))
      .map((v) => ({
        moniker: v.moniker.trim(),
        pub_key_hex: v.pub_key_hex.trim().toLowerCase(),
        power: String(v.power),
      })),
    app_state: {
      accounts: [...accounts]
        .sort((a, b) => a.address.localeCompare(b.address))
        .map((a) => ({
          address: a.address.trim(),
          amount: a.amount_usov.trim(),
        })),
      issuance: {
        genesis_allocated: GENESIS_CAP_USOV.toString(),
        fee_burn_bps: feeBurnBps,
        genesis_time_unix: Math.floor(genTimeMs / 1000),
      },
      council: {
        chain_id: chainId,
        required_approvals: reqApprovals,
        timelock_delay_seconds: timelock,
        sunset_height: sunsetHeight,
        members: [...seats]
          .sort((a, b) => a.seat - b.seat)
          .map((s) => ({
            seat: s.seat,
            did: s.did.trim(),
            label: String(s.label || `seat-${s.seat}`).trim(),
            pub_key: s.pub_key_hex.trim().toLowerCase(),
          })),
      },
    },
  });

  const genesisJson = JSON.stringify(genesisObj, null, 2) + '\n';
  const sha256 = crypto.createHash('sha256').update(genesisJson, 'utf8').digest('hex').toUpperCase();

  return {
    ok: true,
    errors: [],
    sha256,
    chainId,
    totalAccountsUsov: totalUsov.toString(),
    validatorCount: vals.length,
    councilSeatCount: seats.length,
    genesisJson,
  };
}

export function isForbiddenOutputPath(outPath: string): boolean {
  const norm = path.resolve(outPath).replace(/\\/g, '/').toLowerCase();
  return (
    norm.endsWith('/chain/genesis.json') ||
    norm.endsWith('/chain/sovra-mainnet-node/genesis.json') ||
    norm.includes('/chain/')
  );
}

function runCli(): void {
  const args = process.argv.slice(2);
  let manifestPath = '';
  let outPath = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--manifest' && args[i + 1]) manifestPath = args[++i]!;
    else if (args[i] === '--out-dryrun' && args[i + 1]) outPath = args[++i]!;
  }
  if (!manifestPath) {
    console.error('Usage: prepare-mainnet2-genesis.ts --manifest <public-manifest.json> [--out-dryrun <output.json>]');
    process.exit(2);
  }
  if (outPath && isForbiddenOutputPath(outPath)) {
    console.error(`[REFUSED] Dry-run tool refuses to write inside read-only legacy chain/: ${outPath}`);
    process.exit(2);
  }
  const resolvedManifest = path.resolve(manifestPath);
  let raw: string;
  try {
    raw = fs.readFileSync(resolvedManifest, 'utf8');
  } catch (err: any) {
    console.error(`[ERROR] Failed to read manifest "${resolvedManifest}": ${err?.message || err}`);
    console.error('Usage: prepare-mainnet2-genesis.ts --manifest <public-manifest.json> [--out-dryrun <output.json>]');
    process.exit(2);
  }
  let manifest: Mainnet2CeremonyManifest;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('manifest root must be a JSON object');
    }
    manifest = parsed as Mainnet2CeremonyManifest;
  } catch (err: any) {
    console.error(`[ERROR] Invalid manifest JSON in "${resolvedManifest}": ${err?.message || err}`);
    console.error('Usage: prepare-mainnet2-genesis.ts --manifest <public-manifest.json> [--out-dryrun <output.json>]');
    process.exit(2);
  }
  const result = buildDryRunMainnet2Genesis(manifest);
  if (!result.ok) {
    console.error(`[FAIL] sovra-mainnet-2 dry-run validation failed (${result.errors.length} error(s)):`);
    for (const e of result.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  if (outPath) {
    fs.writeFileSync(path.resolve(outPath), result.genesisJson!, { encoding: 'utf8', mode: 0o600 });
  }
  console.log(JSON.stringify({
    ok: true,
    dry_run_only: true,
    chain_id: result.chainId,
    sha256: result.sha256,
    total_accounts_usov: result.totalAccountsUsov,
    validators: result.validatorCount,
    council_seats: result.councilSeatCount,
    wrote_dryrun_file: outPath ? path.resolve(outPath) : null,
  }, null, 2));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  runCli();
}
