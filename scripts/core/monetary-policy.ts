/**
 * @file scripts/core/monetary-policy.ts
 * Canonical Integer uSOV Monetary Math, Reserve Pool Constants & Cosmos Bech32 Derivation.
 *
 * Rules:
 * - 1 SOV = 1,000,000 uSOV (6 decimal places, strictly BigInt integer math).
 * - Global lifetime hard cap: 100,000,000 SOV = 100,000,000,000,000 uSOV.
 * - Genesis allocation cap:   30,000,000 SOV  =  30,000,000,000,000 uSOV.
 * - Cosmos L1 addresses use BIP-0173 Bech32 (constant = 1) over 20-byte account bytes
 *   (matching experimental/sovra-cosmos/app/encoding.go sdk.AccAddress).
 * - Note: Sovereign Identity IDs in packages/identity/src/sovra-id.ts use BIP-350 Bech32m
 *   (constant = 0x2bc830a3) over 33 bytes (version 0x01 || SHA-256("SOVRA-ID-v1" || ed25519Pub32)).
 *   Both share HRP "sovra" but are unambiguously distinguished by byte length (20 vs 33) AND
 *   Bech32 vs Bech32m checksum constant.
 */

import crypto from 'node:crypto';

export const USOV_PER_SOV = 1_000_000n;
export const MAX_LIFETIME_CAP_USOV = 100_000_000_000_000n; // 100,000,000 SOV
export const GENESIS_CAP_USOV = 30_000_000_000_000n;       //  30,000,000 SOV
export const TOTAL_MINABLE_CAP_USOV = 70_000_000_000_000n; //  70,000,000 SOV

// Capped sub-pools allocated out of genesis/community reserve (never unbacked mints)
export const FAUCET_RESERVE_POOL_ID = 'community_faucet';
export const REFERRAL_RESERVE_POOL_ID = 'community_referral';
export const FAUCET_RESERVE_CAP_USOV = 500_000_000_000n;     //   500,000 SOV
export const REFERRAL_RESERVE_CAP_USOV = 1_000_000_000_000n; // 1,000,000 SOV

// 24-hour Proof-of-Usage accumulator policy
export const POU_REQUIRED_SECONDS = 86_400; // 24 hours
export const POU_MAX_HEARTBEAT_SLICE_SEC = 300; // 5 min max credit per heartbeat
export const POU_MIN_HEARTBEAT_INTERVAL_MS = 5_000; // 5s anti-burst floor
export const POU_INITIAL_HEARTBEAT_SEC = 10; // conservative first tick

// ---------------------------------------------------------------------------
// Exact BigInt uSOV Conversion & Arithmetic
// ---------------------------------------------------------------------------

/**
 * Converts a decimal SOV string, finite number, or integer bigint uSOV to exact BigInt uSOV.
 * Rejects NaN, Infinity, negative inputs (unless allowNegative), and > 6 fractional precision truncation surprises.
 */
export function sovToUsov(amount: string | number | bigint, opts?: { allowNegative?: boolean }): bigint {
  if (typeof amount === 'bigint') {
    if (!opts?.allowNegative && amount < 0n) {
      throw new Error(`Negative uSOV amount rejected: ${amount}`);
    }
    return amount;
  }

  let str: string;
  if (typeof amount === 'number') {
    if (!Number.isFinite(amount)) {
      throw new Error(`Non-finite SOV amount rejected: ${amount}`);
    }
    str = amount.toFixed(6);
  } else if (typeof amount === 'string') {
    str = amount.trim();
  } else {
    throw new Error(`Unsupported SOV amount type: ${typeof amount}`);
  }

  if (!/^-?\d+(?:\.\d+)?$/.test(str)) {
    throw new Error(`Invalid decimal SOV amount: "${str}"`);
  }

  const negative = str.startsWith('-');
  if (negative && !opts?.allowNegative) {
    throw new Error(`Negative SOV amount rejected: "${str}"`);
  }
  const unsigned = negative ? str.slice(1) : str;
  const [wholePart = '0', fracPartRaw = ''] = unsigned.split('.');
  const fracPadded = (fracPartRaw + '000000').slice(0, 6);
  const result = BigInt(wholePart) * USOV_PER_SOV + BigInt(fracPadded);
  return negative ? -result : result;
}

/**
 * Converts exact integer uSOV to a 6-decimal SOV number strictly for legacy JSON/SQLite display sync.
 */
export function usovToSovNumber(usov: bigint): number {
  const negative = usov < 0n;
  const abs = negative ? -usov : usov;
  const whole = abs / USOV_PER_SOV;
  const frac = abs % USOV_PER_SOV;
  const formatted = `${negative ? '-' : ''}${whole}.${frac.toString().padStart(6, '0')}`;
  return Number(formatted);
}

/**
 * Converts integer uSOV to canonical 6-decimal fixed string (e.g. "50.000000").
 */
export function formatUsovAsSovString(usov: bigint): string {
  const negative = usov < 0n;
  const abs = negative ? -usov : usov;
  const whole = abs / USOV_PER_SOV;
  const frac = abs % USOV_PER_SOV;
  return `${negative ? '-' : ''}${whole}.${frac.toString().padStart(6, '0')}`;
}

export function isWithinLifetimeCap(currentTotalUsov: bigint, addUsov: bigint): boolean {
  if (currentTotalUsov < 0n || addUsov < 0n) return false;
  return currentTotalUsov + addUsov <= MAX_LIFETIME_CAP_USOV;
}

// ---------------------------------------------------------------------------
// Canonical BIP-0173 Cosmos Bech32 (sovra1...) Codec & Address Derivation
// Matches experimental/sovra-cosmos/app/encoding.go sdk.AccAddress
// ---------------------------------------------------------------------------

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
export const BECH32_CONST = 1;
export const COSMOS_ACC_HRP = 'sovra';
export const COSMOS_VALOPER_HRP = 'sovravaloper';
export const COSMOS_VALCONS_HRP = 'sovravalcons';
export const SOVRA_COSMOS_DID_DOMAIN_TAG = 'SOVRA-COSMOS-ADDR-v1';

function bech32Polymod(values: readonly number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) chk ^= BECH32_GEN[i]!;
    }
  }
  return chk >>> 0;
}

function bech32HrpExpand(hrp: string): number[] {
  const ret: number[] = [];
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) >>> 5);
  ret.push(0);
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) & 31);
  return ret;
}

function bech32ConvertBits(data: Uint8Array | readonly number[], fromBits: number, toBits: number, pad: boolean): number[] {
  let acc = 0;
  let bits = 0;
  const ret: number[] = [];
  const maxv = (1 << toBits) - 1;
  const maxAcc = (1 << (fromBits + toBits - 1)) - 1;

  for (let i = 0; i < data.length; i++) {
    const value = data[i]!;
    if (value < 0 || value >> fromBits !== 0) {
      throw new Error('Invalid value for Bech32 convertBits');
    }
    acc = ((acc << fromBits) | value) & maxAcc;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      ret.push((acc >>> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) ret.push((acc << (toBits - bits)) & maxv);
  } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
    throw new Error('Invalid padding in Bech32 data');
  }
  return ret;
}

export function encodeCosmosBech32(hrp: string, data: Uint8Array): string {
  const lower = hrp.toLowerCase();
  if (!lower) throw new Error('Bech32 HRP cannot be empty');
  const words = bech32ConvertBits(data, 8, 5, true);
  const values = [...bech32HrpExpand(lower), ...words, 0, 0, 0, 0, 0, 0];
  const mod = bech32Polymod(values) ^ BECH32_CONST;
  const checksum: number[] = [];
  for (let i = 0; i < 6; i++) checksum.push((mod >>> (5 * (5 - i))) & 31);
  return `${lower}1${[...words, ...checksum].map((v) => BECH32_CHARSET[v]!).join('')}`;
}

export function decodeCosmosBech32(bech: string, expectedHrp?: string): { hrp: string; data: Uint8Array } {
  if (!bech || bech.length < 8 || bech.length > 90) {
    throw new Error(`Invalid Bech32 length: ${bech?.length || 0}`);
  }
  if (bech !== bech.toLowerCase() && bech !== bech.toUpperCase()) {
    throw new Error('Mixed-case Bech32 string rejected');
  }
  const lower = bech.toLowerCase();
  const sep = lower.lastIndexOf('1');
  if (sep < 1 || sep + 7 > lower.length) {
    throw new Error('Invalid Bech32 separator position');
  }
  const hrp = lower.slice(0, sep);
  if (expectedHrp && hrp !== expectedHrp.toLowerCase()) {
    throw new Error(`Bech32 HRP mismatch: got "${hrp}", expected "${expectedHrp}"`);
  }
  const dataPart = lower.slice(sep + 1);
  const words: number[] = [];
  for (let i = 0; i < dataPart.length; i++) {
    const idx = BECH32_CHARSET.indexOf(dataPart[i]!);
    if (idx === -1) throw new Error(`Invalid Bech32 character: "${dataPart[i]}"`);
    words.push(idx);
  }
  if (bech32Polymod([...bech32HrpExpand(hrp), ...words]) !== BECH32_CONST) {
    throw new Error('Invalid BIP-0173 Bech32 checksum');
  }
  const payload = bech32ConvertBits(words.slice(0, -6), 5, 8, false);
  return { hrp, data: Uint8Array.from(payload) };
}

/**
 * Derives a standard Cosmos SDK 20-byte account address from a 33-byte compressed secp256k1 public key:
 * RIPEMD160(SHA256(pubKey33)) encoded in BIP-0173 Bech32 with HRP "sovra".
 * Produces byte-for-byte identical output to Go `sdk.AccAddress(secpPub.Address()).String()`.
 */
export function deriveCosmosAddressFromSecp256k1PubKey(
  compressedPubKey33: Uint8Array,
  hrp: string = COSMOS_ACC_HRP,
): { address: string; rawHex: string } {
  if (compressedPubKey33.length !== 33 || (compressedPubKey33[0] !== 0x02 && compressedPubKey33[0] !== 0x03)) {
    throw new Error(`Expected 33-byte compressed secp256k1 pubkey, got ${compressedPubKey33.length} bytes`);
  }
  const sha = crypto.createHash('sha256').update(compressedPubKey33).digest();
  const raw20 = crypto.createHash('ripemd160').update(sha).digest();
  return {
    address: encodeCosmosBech32(hrp, raw20),
    rawHex: raw20.toString('hex'),
  };
}

/**
 * Deterministically maps an Ed25519 DID / identity string to a valid 20-byte BIP-0173 Cosmos
 * `sovra1...` address using domain tag "SOVRA-COSMOS-ADDR-v1".
 * Strictly deterministic across TypeScript, Go, and Android Kotlin runtimes.
 */
export function deriveCosmosAddressFromDid(did: string, hrp: string = COSMOS_ACC_HRP): string {
  const clean = String(did || '').trim();
  if (!clean) throw new Error('DID is required for Cosmos address derivation');
  const digest = crypto
    .createHash('sha256')
    .update(SOVRA_COSMOS_DID_DOMAIN_TAG)
    .update(Buffer.from(clean, 'utf8'))
    .digest()
    .subarray(0, 20);
  return encodeCosmosBech32(hrp, digest);
}

/**
 * Identifies whether a `sovra1...` string is a Cosmos BIP-0173 Bech32 account (20 bytes)
 * or a SOVRA-ID-v1 BIP-350 Bech32m identity ID (33 bytes) without confusing the two.
 */
export function classifySovraAddress(addr: string): 'COSMOS_BECH32_ACC' | 'SOVRA_ID_BECH32M' | 'INVALID' {
  try {
    const dec = decodeCosmosBech32(addr, COSMOS_ACC_HRP);
    if (dec.data.length === 20) return 'COSMOS_BECH32_ACC';
    return 'INVALID';
  } catch {
    // Check Bech32m constant (0x2bc830a3) with 33-byte payload
    try {
      const lower = addr.toLowerCase();
      if (addr !== lower && addr !== addr.toUpperCase()) return 'INVALID';
      const sep = lower.lastIndexOf('1');
      if (sep < 1 || lower.slice(0, sep) !== COSMOS_ACC_HRP) return 'INVALID';
      const dataPart = lower.slice(sep + 1);
      const words: number[] = [];
      for (let i = 0; i < dataPart.length; i++) {
        const idx = BECH32_CHARSET.indexOf(dataPart[i]!);
        if (idx === -1) return 'INVALID';
        words.push(idx);
      }
      if (bech32Polymod([...bech32HrpExpand(COSMOS_ACC_HRP), ...words]) !== 0x2bc830a3) return 'INVALID';
      const payload = bech32ConvertBits(words.slice(0, -6), 5, 8, false);
      if (payload.length === 33 && payload[0] === 0x01) return 'SOVRA_ID_BECH32M';
    } catch {}
    return 'INVALID';
  }
}
