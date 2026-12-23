/**
 * Deterministic Fixed-Point Ledger Math (`BigInt` base-unit accounting)
 * - 1 SOV = 1,000,000 uSOV (6 decimals)
 * - ₹1.0000 = 10,000 scaled fiat units (4 decimals)
 */

export const SOVRA_PRECISION_DECIMALS = 6;
export const SOVRA_BASE_UNIT_SCALE = 1_000_000n;
export const FIAT_PRECISION_DECIMALS = 4;
export const FIAT_BASE_UNIT_SCALE = 10_000n;

export function parseSovraToUsov(sovStr: string | number): bigint {
  if (typeof sovStr === 'number') {
    if (!Number.isFinite(sovStr)) {
      throw new RangeError('Invalid SOV amount: must be a finite number');
    }
    if (sovStr < 0) {
      throw new RangeError('Invalid SOV amount: negative values are forbidden');
    }
    sovStr = sovStr.toString();
  }
  const trimmed = String(sovStr ?? '0').trim();
  if (!trimmed || trimmed === '0') return 0n;
  if (trimmed.startsWith('-')) {
    throw new RangeError('Invalid SOV amount: negative values are forbidden');
  }
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new RangeError(`Invalid SOV amount format: '${trimmed}'`);
  }
  const parts = trimmed.split('.');
  const wholePart = parts[0] || '0';
  let fracPart = parts[1] || '';
  if (fracPart.length > 6) {
    fracPart = fracPart.slice(0, 6);
  } else {
    fracPart = fracPart.padEnd(6, '0');
  }
  return BigInt(wholePart) * 1_000_000n + BigInt(fracPart);
}

export function formatUsovToSovra(usov: bigint | string | number): string {
  const bn = typeof usov === 'bigint' ? usov : BigInt(String(usov || '0'));
  const isNegative = bn < 0n;
  const absBn = isNegative ? -bn : bn;
  const whole = absBn / 1_000_000n;
  const frac = absBn % 1_000_000n;
  const fracStr = frac.toString().padStart(6, '0').replace(/0+$/, '');
  const prefix = isNegative ? '-' : '';
  return fracStr.length > 0 ? `${prefix}${whole}.${fracStr}` : `${prefix}${whole}.0`;
}

export function parseFiatToScaled(fiatStr: string | number): bigint {
  if (typeof fiatStr === 'number') {
    if (!Number.isFinite(fiatStr)) {
      throw new RangeError('Invalid fiat amount: must be a finite number');
    }
    if (fiatStr < 0) {
      throw new RangeError('Invalid fiat amount: negative values are forbidden');
    }
    fiatStr = fiatStr.toString();
  }
  const trimmed = String(fiatStr ?? '0').trim();
  if (!trimmed || trimmed === '0') return 0n;
  if (trimmed.startsWith('-')) {
    throw new RangeError('Invalid fiat amount: negative values are forbidden');
  }
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new RangeError(`Invalid fiat amount format: '${trimmed}'`);
  }
  const parts = trimmed.split('.');
  const wholePart = parts[0] || '0';
  let fracPart = parts[1] || '';
  if (fracPart.length > 4) {
    fracPart = fracPart.slice(0, 4);
  } else {
    fracPart = fracPart.padEnd(4, '0');
  }
  return BigInt(wholePart) * 10_000n + BigInt(fracPart);
}

export function formatScaledToFiat(scaled: bigint | string | number, includeSymbol = true): string {
  const bn = typeof scaled === 'bigint' ? scaled : BigInt(String(scaled || '0'));
  const isNegative = bn < 0n;
  const absBn = isNegative ? -bn : bn;
  const whole = absBn / 10_000n;
  const frac = absBn % 10_000n;
  const fracStr = (frac / 100n).toString().padStart(2, '0');
  const prefix = isNegative ? '-' : '';
  const sym = includeSymbol ? '₹' : '';
  return `${prefix}${sym}${whole.toLocaleString('en-IN')}.${fracStr}`;
}
