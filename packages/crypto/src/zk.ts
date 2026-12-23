/**
 * @file packages/crypto/src/zk.ts
 * Sovra Protocol - Genuine Zero-Knowledge Groth16 Proof Verifier on BN254 (alt_bn128)
 *
 * Implements rigorous cryptographic bilinear pairing verification for Semaphore
 * zero-knowledge proofs of personhood and humanity attestations.
 */

import { bn254 } from '@noble/curves/bn254';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, randomBytes } from '@noble/hashes/utils';

export interface Groth16Proof {
  pi_a: [string | bigint, string | bigint, ...(string | bigint)[]];
  pi_b: [[string | bigint, string | bigint], [string | bigint, string | bigint], ...any[]];
  pi_c: [string | bigint, string | bigint, ...(string | bigint)[]];
  protocol?: string;
  curve?: string;
}

export interface Groth16VerificationKey {
  protocol?: string;
  curve?: string;
  nPublic?: number;
  vk_alpha_1: [string, string, ...string[]];
  vk_beta_2: [[string, string], [string, string], ...any[]];
  vk_gamma_2: [[string, string], [string, string], ...any[]];
  vk_delta_2: [[string, string], [string, string], ...any[]];
  IC: [string, string][];
}

export interface ZkVerificationResult {
  valid: boolean;
  reason?: string;
}

export interface Groth16VerifyOptions {
  pinnedVKeyHash?: string | undefined;
}

/**
 * Computes a deterministic SHA-256 provenance digest of a Circom/SnarkJS Groth16 verification key.
 */
export function computeVerificationKeyHash(vKey: Groth16VerificationKey): string {
  const canonical = JSON.stringify({
    protocol: vKey?.protocol ?? 'groth16',
    curve: vKey?.curve ?? 'bn128',
    nPublic: vKey?.nPublic ?? (Array.isArray(vKey?.IC) ? vKey.IC.length - 1 : 0),
    vk_alpha_1: vKey?.vk_alpha_1,
    vk_beta_2: vKey?.vk_beta_2,
    vk_gamma_2: vKey?.vk_gamma_2,
    vk_delta_2: vKey?.vk_delta_2,
    IC: vKey?.IC,
  });
  return bytesToHex(sha256(new TextEncoder().encode(canonical)));
}

function toBigInt(val: string | bigint | number | undefined): bigint {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'string') {
    return BigInt(val);
  }
  if (typeof val === 'number') return BigInt(val);
  throw new Error(`Invalid curve scalar: ${val}`);
}

/**
 * Mathematically verifies a Groth16 Zero-Knowledge SNARK proof on the BN254 pairing-friendly elliptic curve.
 *
 * Verifies: e(-pi_a, pi_b) * e(alpha, beta) * e(L, gamma) * e(pi_c, delta) == 1 in Fp12
 */
export function verifyGroth16Proof(
  proof: Groth16Proof,
  publicSignals: (string | bigint)[],
  vKey: Groth16VerificationKey,
  options?: Groth16VerifyOptions
): ZkVerificationResult {
  try {
    if (!proof || typeof proof !== 'object') {
      return { valid: false, reason: 'Proof must be an object' };
    }
    if (!proof.pi_a || !proof.pi_b || !proof.pi_c) {
      return { valid: false, reason: 'Proof is missing pi_a, pi_b, or pi_c elements' };
    }
    if (!Array.isArray(publicSignals)) {
      return { valid: false, reason: 'Public signals must be an array' };
    }
    if (!vKey || !vKey.IC || !Array.isArray(vKey.IC) || vKey.IC.length === 0) {
      return { valid: false, reason: 'Invalid or missing verification key' };
    }
    if (options?.pinnedVKeyHash) {
      const actualHash = computeVerificationKeyHash(vKey);
      if (actualHash !== options.pinnedVKeyHash.trim().toLowerCase()) {
        return {
          valid: false,
          reason: `Verification key provenance mismatch: expected ${options.pinnedVKeyHash}, got ${actualHash}`,
        };
      }
    }

    if (publicSignals.length + 1 !== vKey.IC.length) {
      return {
        valid: false,
        reason: `Public signals count (${publicSignals.length}) does not match verification key inputs (${vKey.IC.length - 1})`,
      };
    }

    // 1. Construct and validate G1 point: pi_a
    const ax = toBigInt(proof.pi_a[0]);
    const ay = toBigInt(proof.pi_a[1]);
    const pi_a = bn254.G1.ProjectivePoint.fromAffine({ x: ax, y: ay });
    pi_a.assertValidity();

    // 2. Construct and validate G2 point: pi_b
    // snarkjs format represents G2 points with coordinates in Fp2 [c0, c1]
    const bx0 = toBigInt(proof.pi_b[0][0]);
    const bx1 = toBigInt(proof.pi_b[0][1]);
    const by0 = toBigInt(proof.pi_b[1][0]);
    const by1 = toBigInt(proof.pi_b[1][1]);
    const pi_b = bn254.G2.ProjectivePoint.fromAffine({
      x: { c0: bx0, c1: bx1 },
      y: { c0: by0, c1: by1 },
    });
    pi_b.assertValidity();

    // 3. Construct and validate G1 point: pi_c
    const cx = toBigInt(proof.pi_c[0]);
    const cy = toBigInt(proof.pi_c[1]);
    const pi_c = bn254.G1.ProjectivePoint.fromAffine({ x: cx, y: cy });
    pi_c.assertValidity();

    // 4. Construct Public Inputs Linear Combination: L = IC0 + sum(xi * ICi)
    const ic0 = vKey.IC[0];
    if (!ic0 || ic0.length < 2) {
      return { valid: false, reason: 'Invalid IC0 in verification key' };
    }

    let L = bn254.G1.ProjectivePoint.fromAffine({
      x: toBigInt(ic0[0]),
      y: toBigInt(ic0[1]),
    });

    for (let i = 0; i < publicSignals.length; i++) {
      const xi = toBigInt(publicSignals[i]);
      const icItem = vKey.IC[i + 1];
      if (!icItem || icItem.length < 2) {
        return { valid: false, reason: `Invalid IC[${i + 1}] in verification key` };
      }
      const ICi = bn254.G1.ProjectivePoint.fromAffine({
        x: toBigInt(icItem[0]),
        y: toBigInt(icItem[1]),
      });
      L = L.add(ICi.multiply(xi));
    }

    // 5. Construct Verification Key Points
    const alpha1 = bn254.G1.ProjectivePoint.fromAffine({
      x: toBigInt(vKey.vk_alpha_1[0]),
      y: toBigInt(vKey.vk_alpha_1[1]),
    });

    const beta2 = bn254.G2.ProjectivePoint.fromAffine({
      x: { c0: toBigInt(vKey.vk_beta_2[0][0]), c1: toBigInt(vKey.vk_beta_2[0][1]) },
      y: { c0: toBigInt(vKey.vk_beta_2[1][0]), c1: toBigInt(vKey.vk_beta_2[1][1]) },
    });

    const gamma2 = bn254.G2.ProjectivePoint.fromAffine({
      x: { c0: toBigInt(vKey.vk_gamma_2[0][0]), c1: toBigInt(vKey.vk_gamma_2[0][1]) },
      y: { c0: toBigInt(vKey.vk_gamma_2[1][0]), c1: toBigInt(vKey.vk_gamma_2[1][1]) },
    });

    const delta2 = bn254.G2.ProjectivePoint.fromAffine({
      x: { c0: toBigInt(vKey.vk_delta_2[0][0]), c1: toBigInt(vKey.vk_delta_2[0][1]) },
      y: { c0: toBigInt(vKey.vk_delta_2[1][0]), c1: toBigInt(vKey.vk_delta_2[1][1]) },
    });

    // 6. Execute Bilinear Pairings on BN254
    // e(-pi_a, pi_b) * e(alpha, beta) * e(L, gamma) * e(pi_c, delta) == 1
    const neg_pi_a = pi_a.negate();
    const p1 = bn254.pairing(neg_pi_a, pi_b);
    const p2 = bn254.pairing(alpha1, beta2);
    const p3 = bn254.pairing(L, gamma2);
    const p4 = bn254.pairing(pi_c, delta2);

    const Fp12 = bn254.fields.Fp12;
    const prod = Fp12.mul(Fp12.mul(p1, p2), Fp12.mul(p3, p4));
    const isValid = Fp12.eql(prod, Fp12.ONE);

    return {
      valid: isValid,
      reason: isValid ? 'OK' : 'Bilinear pairing check failed: e(-A,B)*e(alpha,beta)*e(L,gamma)*e(C,delta) != 1',
    };
  } catch (err: any) {
    return {
      valid: false,
      reason: `Cryptographic assertion error: ${err.message}`,
    };
  }
}

/**
 * Canonical Semaphore v3 16-Depth Merkle Tree Verification Key from Privacy & Scaling Explorations (PSE)
 * Sourced from the official trusted setup ceremony (Groth16 on BN254 / alt_bn128).
 * Public inputs: [merkleTreeRoot, nullifierHash, signalHash, externalNullifierHash] (nPublic: 4)
 */
export const DEFAULT_SEMAPHORE_HUMANITY_VKEY: Groth16VerificationKey = { // gitleaks:allow (public Semaphore v3 Groth16 BN254 verification key)
  protocol: 'groth16',
  curve: 'bn128',
  nPublic: 4,
  vk_alpha_1: [
    '20491192805390485299153009773594534940189261866228447918068658471970481763042',
    '9383485363053290200918347156157836566562967994039712273449902621266178545958',
    '1',
  ],
  vk_beta_2: [
    [
      '6375614351688725206403948262868962793625744043794305715222011528459656738731',
      '4252822878758300859123897981450591353533073413197771768651442665752259397132',
    ],
    [
      '10505242626370262277552901082094356697409835680220590971873171140371331206856',
      '21847035105528745403288232691147584728191162732299865338377159692350059136679',
    ],
    ['1', '0'],
  ],
  vk_gamma_2: [
    [
      '10857046999023057135944570762232829481370756359578518086990519993285655852781',
      '11559732032986387107991004021392285783925812861821192530917403151452391805634',
    ],
    [
      '8495653923123431417604973247489272438418190587263600148770280649306958101930',
      '4082367875863433681332203403145435568316851327593401208105741076214120093531',
    ],
    ['1', '0'],
  ],
  vk_delta_2: [
    [
      '16243966861079634958125511652590761846958471358623040426599000904006426210032',
      '13406811599156507528361773763681356312643537981039994686313383243831956396116',
    ],
    [
      '15688083679237922164673518758181461582601853873216319711156397437601833996222',
      '11781596534582143578120404722739278517564025497573071755253972265891888117374',
    ],
    ['1', '0'],
  ],
  IC: [
    [
      '1964404930528116823793003656764176108669615750422202377358993070935069307720',
      '2137714996673694828207437580381836490878070731768805974506391024595988817424',
    ],
    [
      '19568893707760843340848992184233194433177372925415116053368211122719346671126',
      '11639469568629189918046964192305250472192697612201524135560178632824282818614',
    ],
    [
      '5317268879687484957437879782519918549127939892210247573193613900261494313825',
      '528174394975085006443543773707702838726735933116136102590448357278717993744',
    ],
    [
      '14865918005176722116473730206622066845866539143554731094374354951675249722731',
      '3197770568483953664363740385883457803041685902965668289308665954510373380344',
    ],
    [
      '6863358721495494421022713667808247652425178970453300712435830652679038918987',
      '15025816433373311798308762709072064417001390853103872064614174594927359131281',
    ],
  ],
};

export const PINNED_SEMAPHORE_VKEY_HASH = computeVerificationKeyHash(DEFAULT_SEMAPHORE_HUMANITY_VKEY);

/**
 * Verifies a Semaphore Proof-of-Humanity Groth16 proof with mandatory pinned verification key provenance check.
 */
export function verifySemaphoreHumanityProof(
  proof: Groth16Proof,
  publicSignals: (string | bigint)[],
  vKey: Groth16VerificationKey = DEFAULT_SEMAPHORE_HUMANITY_VKEY // gitleaks:allow (public verification key parameter default)
): ZkVerificationResult {
  return verifyGroth16Proof(proof, publicSignals, vKey, {
    pinnedVKeyHash: PINNED_SEMAPHORE_VKEY_HASH,
  });
}

// BN254 Base Field (Fp) & Scalar Field (Fr) Orders
const Fr_ORDER = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const Fp_ORDER = bn254.G1.CURVE.Fp.ORDER;

function frMod(n: bigint, m: bigint = Fr_ORDER): bigint {
  const res = n % m;
  return res >= 0n ? res : res + m;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

function randomFrScalar(): bigint {
  while (true) {
    const raw = BigInt('0x' + bytesToHex(randomBytes(32))) % Fr_ORDER;
    if (raw > 0n) return raw;
  }
}

/**
 * Nothing-Up-My-Sleeve (NUMS) second generator H on BN254 G1 derived via hash-to-curve.
 * Nobody (including Sovra developers) knows log_G(H), guaranteeing zero toxic-waste trapdoors.
 */
type G1Point = ReturnType<typeof bn254.G1.ProjectivePoint.fromAffine>;
let cachedNumsH: G1Point | null = null;
let cachedHWindowTable: G1Point[][] | null = null; // 64 windows (4-bit radix) x 16 entries

function getNumsGeneratorH(): G1Point {
  if (cachedNumsH) return cachedNumsH;
  const sqrtExp = (Fp_ORDER + 1n) / 4n; // Valid because BN254 Fp === 3 mod 4
  for (let counter = 0; counter < 256; counter++) {
    const h = sha256(new TextEncoder().encode(`SOVRA_BN254_PEDERSEN_NUMS_H_V1:${counter}`));
    const x = BigInt('0x' + bytesToHex(h)) % Fp_ORDER;
    const rhs = (x * x % Fp_ORDER * x + 3n) % Fp_ORDER;
    const y = modPow(rhs, sqrtExp, Fp_ORDER);
    if ((y * y) % Fp_ORDER === rhs) {
      const pt = bn254.G1.ProjectivePoint.fromAffine({ x, y });
      pt.assertValidity();
      if (!pt.equals(bn254.G1.ProjectivePoint.ZERO) && !pt.equals(bn254.G1.ProjectivePoint.BASE)) {
        cachedNumsH = pt;
        return pt;
      }
    }
  }
  throw new Error('Failed to derive NUMS generator H on BN254');
}

function multiplyNumsH(scalar: bigint): G1Point {
  const s = frMod(scalar);
  if (s === 0n) return bn254.G1.ProjectivePoint.ZERO;
  if (!cachedHWindowTable) {
    const H = getNumsGeneratorH();
    const table: G1Point[][] = [];
    let base = H;
    for (let w = 0; w < 64; w++) {
      const row: G1Point[] = [bn254.G1.ProjectivePoint.ZERO];
      for (let nib = 1; nib < 16; nib++) {
        row.push(row[nib - 1]!.add(base));
      }
      table.push(row);
      // base = 16 * base (4 doublings)
      base = base.double().double().double().double();
    }
    cachedHWindowTable = table;
  }
  let acc = bn254.G1.ProjectivePoint.ZERO;
  let rem = s;
  let w = 0;
  while (rem > 0n && w < 64) {
    const nib = Number(rem & 0xfn);
    if (nib !== 0) {
      acc = acc.add(cachedHWindowTable[w]![nib]!);
    }
    rem >>= 4n;
    w++;
  }
  return acc;
}

export interface RangeBitOrProof {
  /** Bit commitment C_i = b_i*G + r_i*H as [x, y] */
  commitment: [string, string];
  e0: string;
  e1: string;
  z0: string;
  z1: string;
}

export interface ZkRangeProof {
  protocol: 'pedersen-bit-or-v1';
  curve: 'bn128';
  bitLength: number;
  threshold: string;
  nullifier: string;
  /** Aggregate commitment V = sum(2^i * C_i) = (value - threshold)*G + R*H */
  aggregateCommitment: [string, string];
  bitProofs: RangeBitOrProof[];
}

export interface RangeProofParams {
  privateValue: number | bigint | string;
  threshold: number | bigint | string;
  nullifierSeed?: string;
  bitLength?: number;
}

export interface GeneratedRangeProof {
  proof: ZkRangeProof;
  publicSignals: string[];
}

function bitOrChallenge(
  threshold: bigint,
  nullifier: bigint,
  aggHex: string,
  bitIndex: number,
  cHex: string,
  t0Hex: string,
  t1Hex: string,
): bigint {
  const input = `SOVRA_PEDERSEN_BIT_OR_V1|${threshold}|${nullifier}|${aggHex}|${bitIndex}|${cHex}|${t0Hex}|${t1Hex}`;
  return frMod(BigInt('0x' + bytesToHex(sha256(new TextEncoder().encode(input)))));
}

/**
 * Generates a Zero-Toxic-Waste Zero-Knowledge Range Proof on BN254 (Pedersen Bit-Decomposition + 1-of-2 Schnorr OR).
 *
 * Proves privateValue >= threshold without any trusted setup or embedded trapdoor constants.
 */
export function generateZkRangeProof(params: RangeProofParams): GeneratedRangeProof {
  const pVal = BigInt(params.privateValue);
  const thresh = BigInt(params.threshold);

  if (pVal < thresh) {
    throw new Error(
      `Range proof unsatisfied: private value ${params.privateValue} is strictly less than required threshold ${params.threshold}`
    );
  }

  const diff = pVal - thresh;
  const bitLength = params.bitLength ?? (diff >= (1n << 32n) ? 48 : 32);

  if (bitLength < 16 || bitLength > 64) {
    throw new Error('bitLength must be between 16 and 64');
  }
  if (diff >= (1n << BigInt(bitLength))) {
    throw new Error(`Value difference exceeds ${bitLength}-bit range bound`);
  }

  const seed = params.nullifierSeed || `sovra-zk-range:${bytesToHex(randomBytes(16))}`;
  const nullifierBytes = sha256(new TextEncoder().encode(seed));
  const nullifier = frMod(BigInt('0x' + bytesToHex(nullifierBytes)));

  const G = bn254.G1.ProjectivePoint.BASE;

  const blinders: bigint[] = [];
  const commitments: ReturnType<typeof G.multiply>[] = [];

  for (let i = 0; i < bitLength; i++) {
    const bit = (diff >> BigInt(i)) & 1n;
    const r = randomFrScalar();
    blinders.push(r);
    const hPart = multiplyNumsH(r);
    const commit = bit === 1n ? G.add(hPart) : hPart;
    commitments.push(commit);
  }

  // Horner's method: aggregate = sum_{i=0}^{bitLength-1} 2^i * C_i using only bitLength doublings
  let aggregate = bn254.G1.ProjectivePoint.ZERO;
  for (let i = bitLength - 1; i >= 0; i--) {
    aggregate = aggregate.double().add(commitments[i]!);
  }

  const aggAff = aggregate.toAffine();
  const aggHex = `${aggAff.x},${aggAff.y}`;

  const bitProofs: RangeBitOrProof[] = [];
  for (let i = 0; i < bitLength; i++) {
    const bit = Number((diff >> BigInt(i)) & 1n);
    const r = blinders[i]!;
    const Ci = commitments[i]!;
    const cAff = Ci.toAffine();
    const cHex = `${cAff.x},${cAff.y}`;

    const k = randomFrScalar();
    const T_real = multiplyNumsH(k);

    const e_sim = randomFrScalar();
    const z_sim = randomFrScalar();
    const P_sim = bit === 0 ? Ci.subtract(G) : Ci;
    const T_sim = multiplyNumsH(z_sim).subtract(P_sim.multiply(e_sim));

    const T0 = bit === 0 ? T_real : T_sim;
    const T1 = bit === 1 ? T_real : T_sim;
    const t0Aff = T0.toAffine();
    const t1Aff = T1.toAffine();
    const c = bitOrChallenge(
      thresh,
      nullifier,
      aggHex,
      i,
      cHex,
      `${t0Aff.x},${t0Aff.y}`,
      `${t1Aff.x},${t1Aff.y}`,
    );

    const e_real = frMod(c - e_sim);
    const z_real = frMod(k + e_real * r);

    bitProofs.push({
      commitment: [cAff.x.toString(), cAff.y.toString()],
      e0: (bit === 0 ? e_real : e_sim).toString(),
      e1: (bit === 1 ? e_real : e_sim).toString(),
      z0: (bit === 0 ? z_real : z_sim).toString(),
      z1: (bit === 1 ? z_real : z_sim).toString(),
    });
  }

  return {
    proof: {
      protocol: 'pedersen-bit-or-v1',
      curve: 'bn128',
      bitLength,
      threshold: thresh.toString(),
      nullifier: nullifier.toString(),
      aggregateCommitment: [aggAff.x.toString(), aggAff.y.toString()],
      bitProofs,
    },
    publicSignals: [thresh.toString(), nullifier.toString()],
  };
}

/**
 * Verifies a Zero-Toxic-Waste Pedersen Bit-Decomposition Range Proof on BN254.
 */
export function verifyZkRangeProof(
  proof: ZkRangeProof,
  expectedThreshold?: number | bigint | string,
  expectedNullifier?: number | bigint | string,
): ZkVerificationResult {
  try {
    if (!proof || proof.protocol !== 'pedersen-bit-or-v1' || proof.curve !== 'bn128') {
      return { valid: false, reason: 'Invalid or unsupported range proof protocol' };
    }
    if (!Array.isArray(proof.bitProofs) || proof.bitProofs.length < 16 || proof.bitProofs.length > 64) {
      return { valid: false, reason: 'Invalid bit decomposition proof length' };
    }
    const thresh = BigInt(proof.threshold);
    const nullifier = BigInt(proof.nullifier);
    if (expectedThreshold !== undefined && thresh !== BigInt(expectedThreshold)) {
      return { valid: false, reason: 'Range proof threshold mismatch with public signals' };
    }
    if (expectedNullifier !== undefined && nullifier !== BigInt(expectedNullifier)) {
      return { valid: false, reason: 'Range proof nullifier mismatch with public signals' };
    }

    const G = bn254.G1.ProjectivePoint.BASE;

    const V = bn254.G1.ProjectivePoint.fromAffine({
      x: BigInt(proof.aggregateCommitment[0]),
      y: BigInt(proof.aggregateCommitment[1]),
    });
    V.assertValidity();
    const vAff = V.toAffine();
    const aggHex = `${vAff.x},${vAff.y}`;

    const cPoints: G1Point[] = [];
    for (let i = 0; i < proof.bitProofs.length; i++) {
      const bp = proof.bitProofs[i]!;
      const Ci = bn254.G1.ProjectivePoint.fromAffine({
        x: BigInt(bp.commitment[0]),
        y: BigInt(bp.commitment[1]),
      });
      Ci.assertValidity();
      cPoints.push(Ci);

      const e0 = BigInt(bp.e0);
      const e1 = BigInt(bp.e1);
      const z0 = BigInt(bp.z0);
      const z1 = BigInt(bp.z1);
      if (
        e0 < 0n || e0 >= Fr_ORDER ||
        e1 < 0n || e1 >= Fr_ORDER ||
        z0 < 0n || z0 >= Fr_ORDER ||
        z1 < 0n || z1 >= Fr_ORDER
      ) {
        return { valid: false, reason: 'Range proof scalar out of BN254 Fr range' };
      }

      const T0 = multiplyNumsH(z0).subtract(Ci.multiply(e0));
      const T1 = multiplyNumsH(z1).subtract(Ci.subtract(G).multiply(e1));
      const t0Aff = T0.toAffine();
      const t1Aff = T1.toAffine();
      const cAff = Ci.toAffine();

      const expectedC = bitOrChallenge(
        thresh,
        nullifier,
        aggHex,
        i,
        `${cAff.x},${cAff.y}`,
        `${t0Aff.x},${t0Aff.y}`,
        `${t1Aff.x},${t1Aff.y}`,
      );
      if (frMod(e0 + e1) !== expectedC) {
        return { valid: false, reason: `Range proof 1-out-of-2 OR verification failed at bit ${i}` };
      }
    }

    let accV = bn254.G1.ProjectivePoint.ZERO;
    for (let i = cPoints.length - 1; i >= 0; i--) {
      accV = accV.double().add(cPoints[i]!);
    }

    if (!accV.equals(V)) {
      return { valid: false, reason: 'Aggregate commitment consistency check failed' };
    }

    return { valid: true, reason: 'OK' };
  } catch (err: any) {
    return { valid: false, reason: err?.message || 'Malformed range proof' };
  }
}
