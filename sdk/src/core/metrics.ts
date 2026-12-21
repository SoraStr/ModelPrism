import { isValidParsedColorResponse, parseColorResponse } from "./parser.js";
import type {
  AnomalyItem,
  CellDistanceMetrics,
  CellSummary,
  Locale,
  ProbeSample,
  ReferenceCell,
} from "./types.js";
import { getDictionary } from "./i18n.js";
import { type BindableModel, type ModelBinding, gptReferenceId, isReportedModelConsistent, matchesAwqDeployment, normalizeModelToken } from "./modelBinding.js";

export const RGB_SCALE = 100.0 / 255.0;
export const ENERGY_DELTA0 = 15.0;
export const W2_COV_REG = 1e-3;
export const W2_LENGTH_SCALE = 50.0;
export const HARD_VOXEL_WIDTH = 32;
export const SOFT_VOXEL_WIDTH = 48.0;

export function rgbToGeometry(rgb: readonly [number, number, number]): [number, number, number] {
  return [rgb[0] * RGB_SCALE, rgb[1] * RGB_SCALE, rgb[2] * RGB_SCALE];
}

export function rgbToHex(rgb: readonly [number, number, number]): string {
  return (
    "#" +
    rgb
      .map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0").toUpperCase())
      .join("")
  );
}

export function shannonEntropyBits(counts: Record<string, number>): number {
  let total = 0;
  for (const c of Object.values(counts)) {
    total += c;
  }
  if (total <= 0) return 0.0;
  let ent = 0.0;
  for (const c of Object.values(counts)) {
    if (c > 0) {
      const p = c / total;
      ent -= p * Math.log2(p);
    }
  }
  return ent;
}

function getOwnNum(obj: Record<string, number>, key: string): number {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : 0;
}

function setSafeProp<V>(obj: Record<string, V>, key: string, value: V): void {
  if (key === "__proto__") {
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  } else {
    obj[key] = value;
  }
}

function incCount(obj: Record<string, number>, key: string, delta = 1): void {
  setSafeProp(obj, key, getOwnNum(obj, key) + delta);
}

/**
 * Jensen-Shannon divergence (base 2) bounded in [0, 1] with deterministic key order.
 */
export function jsdBase2(
  countsA: Record<string, number>,
  countsB: Record<string, number>
): number {
  let totA = 0;
  for (const v of Object.values(countsA)) totA += v;
  let totB = 0;
  for (const v of Object.values(countsB)) totB += v;

  if (totA <= 0.0 || totB <= 0.0) {
    return 1.0;
  }

  const keySet = new Set<string>([...Object.keys(countsA), ...Object.keys(countsB)]);
  const keys = Array.from(keySet).sort();

  let jsd = 0.0;
  for (const k of keys) {
    const pa = getOwnNum(countsA, k) / totA;
    const pb = getOwnNum(countsB, k) / totB;
    const m = 0.5 * (pa + pb);
    if (pa > 0.0) {
      jsd += 0.5 * pa * Math.log2(pa / m);
    }
    if (pb > 0.0) {
      jsd += 0.5 * pb * Math.log2(pb / m);
    }
  }
  return Math.min(1.0, Math.max(0.0, jsd));
}

/**
 * Trilinear soft assignment over 3D RGB grid so boundary jitter is strictly Lipschitz continuous.
 */
export function addSoftVoxel(
  counter: Record<string, number>,
  rgb: readonly [number, number, number],
  binWidth = SOFT_VOXEL_WIDTH
): void {
  const c0 = rgb[0] / binWidth;
  const c1 = rgb[1] / binWidth;
  const c2 = rgb[2] / binWidth;

  const b0 = Math.floor(c0);
  const b1 = Math.floor(c1);
  const b2 = Math.floor(c2);

  const f0 = c0 - b0;
  const f1 = c1 - b1;
  const f2 = c2 - b2;

  for (let dx = 0; dx <= 1; dx++) {
    const wx = dx === 0 ? 1.0 - f0 : f0;
    if (wx <= 0.0) continue;
    for (let dy = 0; dy <= 1; dy++) {
      const wy = dy === 0 ? 1.0 - f1 : f1;
      if (wy <= 0.0) continue;
      for (let dz = 0; dz <= 1; dz++) {
        const wz = dz === 0 ? 1.0 - f2 : f2;
        const w = wx * wy * wz;
        if (w > 0.0) {
          const k = `${b0 + dx}_${b1 + dy}_${b2 + dz}`;
          incCount(counter, k, w);
        }
      }
    }
  }
}

function euclidean3(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function meanPairwiseDist(
  ptsA: readonly [number, number, number][],
  ptsB: readonly [number, number, number][]
): number {
  let sum = 0.0;
  const n = ptsA.length;
  const m = ptsB.length;
  for (let i = 0; i < n; i++) {
    const ai = ptsA[i];
    for (let j = 0; j < m; j++) {
      sum += euclidean3(ai, ptsB[j]);
    }
  }
  return sum / (n * m);
}

export interface EnergyStatsResult {
  eRaw: number;
  eNorm: number;
  eReg: number;
  vE2: number;
  uE2: number | null;
  uRegSigned: number | null;
  uRegClipped: number | null;
}

/**
 * Compute Euclidean V-statistic and unbiased U-statistic energy dissimilarities on RGB100 point clouds.
 */
export function computeEnergyStats3d(
  ptsA: readonly [number, number, number][],
  ptsB: readonly [number, number, number][],
  delta0 = ENERGY_DELTA0
): EnergyStatsResult {
  const n = ptsA.length;
  const m = ptsB.length;
  if (n === 0 || m === 0) {
    return {
      eRaw: 100.0,
      eNorm: 1.0,
      eReg: 1.0,
      vE2: 10000.0,
      uE2: null,
      uRegSigned: null,
      uRegClipped: null,
    };
  }

  const meanAb = meanPairwiseDist(ptsA, ptsB);
  if (meanAb < 1e-12) {
    return {
      eRaw: 0.0,
      eNorm: 0.0,
      eReg: 0.0,
      vE2: 0.0,
      uE2: n >= 2 && m >= 2 ? 0.0 : null,
      uRegSigned: n >= 2 && m >= 2 ? 0.0 : null,
      uRegClipped: n >= 2 && m >= 2 ? 0.0 : null,
    };
  }

  const meanAa = meanPairwiseDist(ptsA, ptsA);
  const meanBb = meanPairwiseDist(ptsB, ptsB);

  const vE2 = Math.max(0.0, 2.0 * meanAb - meanAa - meanBb);
  const eRaw = Math.sqrt(vE2);
  const eNorm = Math.min(1.0, Math.max(0.0, vE2 / (2.0 * meanAb)));
  const eReg = Math.min(1.0, Math.max(0.0, vE2 / (2.0 * meanAb + 2.0 * delta0)));

  let uE2: number | null = null;
  let uRegSigned: number | null = null;
  let uRegClipped: number | null = null;

  if (n >= 2 && m >= 2) {
    uE2 = 2.0 * meanAb - (meanAa * n) / (n - 1) - (meanBb * m) / (m - 1);
    const denom = 2.0 * meanAb + 2.0 * delta0;
    uRegSigned = uE2 / denom;
    uRegClipped = Math.min(1.0, Math.max(0.0, uE2) / denom);
  }

  return { eRaw, eNorm, eReg, vE2, uE2, uRegSigned, uRegClipped };
}

export function energyDistance3d(
  ptsA: readonly [number, number, number][],
  ptsB: readonly [number, number, number][],
  delta0 = ENERGY_DELTA0
): [number, number, number] {
  const res = computeEnergyStats3d(ptsA, ptsB, delta0);
  return [res.eRaw, res.eNorm, res.eReg];
}

/**
 * Unbiased within-cell Gini dispersion E[||X - X'||_2] over already-scaled RGB100 coordinates.
 * Requires at least 2 points; returns null otherwise.
 */
export function unbiasedWithinDispersion(
  pts: readonly [number, number, number][]
): number | null {
  if (!pts || pts.length < 2) return null;
  const n = pts.length;
  let sum = 0.0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    for (let j = i + 1; j < n; j++) {
      const b = pts[j];
      const dx = a[0] - b[0];
      const dy = a[1] - b[1];
      const dz = a[2] - b[2];
      sum += Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
  }
  return (2.0 * sum) / (n * (n - 1));
}

/**
 * Computes mean normalized within-cell excess dispersion between query and reference cells
 * in RGB100 coordinates: mean((D_query - D_ref) / (max(D_query, D_ref) + delta0)).
 */
export function computeExcessDispersion(
  refCells: Record<string, CellSummary>,
  queryCells: Record<string, CellSummary>,
  delta0 = ENERGY_DELTA0
): number | null {
  const deltas: number[] = [];
  for (const [ck, qCell] of Object.entries(queryCells)) {
    const rCell = refCells[ck];
    if (!rCell) continue;
    const dQ = unbiasedWithinDispersion(qCell.rgb_arr);
    const dR = unbiasedWithinDispersion(rCell.rgb_arr);
    if (dQ === null || dR === null) continue;
    deltas.push((dQ - dR) / (Math.max(dQ, dR) + delta0));
  }
  if (deltas.length === 0) return null;
  return deltas.reduce((acc, v) => acc + v, 0) / deltas.length;
}

// ---------------------------------------------------------------------------
// 3x3 Symmetric Matrix Square Root & Bures-Wasserstein W2
// ---------------------------------------------------------------------------

type Mat3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
];

function matMul3(a: Mat3, b: Mat3): Mat3 {
  const out: Mat3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return out;
}

/**
 * Exact symmetric positive semi-definite 3x3 matrix square root via Jacobi eigendecomposition.
 */
function symSqrtm3x3(mat: Mat3): Mat3 {
  const a: Mat3 = [
    [mat[0][0], 0.5 * (mat[0][1] + mat[1][0]), 0.5 * (mat[0][2] + mat[2][0])],
    [0.5 * (mat[0][1] + mat[1][0]), mat[1][1], 0.5 * (mat[1][2] + mat[2][1])],
    [0.5 * (mat[0][2] + mat[2][0]), 0.5 * (mat[1][2] + mat[2][1]), mat[2][2]],
  ];
  const v: Mat3 = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];

  for (let iter = 0; iter < 50; iter++) {
    let p = 0;
    let q = 1;
    let maxVal = Math.abs(a[0][1]);
    if (Math.abs(a[0][2]) > maxVal) {
      maxVal = Math.abs(a[0][2]);
      p = 0;
      q = 2;
    }
    if (Math.abs(a[1][2]) > maxVal) {
      maxVal = Math.abs(a[1][2]);
      p = 1;
      q = 2;
    }
    if (maxVal < 1e-15) break;

    const app = a[p][p];
    const aqq = a[q][q];
    const apq = a[p][q];
    const tau = (aqq - app) / (2.0 * apq);
    const t =
      tau >= 0
        ? 1.0 / (tau + Math.sqrt(1.0 + tau * tau))
        : -1.0 / (-tau + Math.sqrt(1.0 + tau * tau));
    const c = 1.0 / Math.sqrt(1.0 + t * t);
    const s = t * c;

    a[p][p] = app - t * apq;
    a[q][q] = aqq + t * apq;
    a[p][q] = 0.0;
    a[q][p] = 0.0;

    for (let r = 0; r < 3; r++) {
      if (r !== p && r !== q) {
        const arp = a[r][p];
        const arq = a[r][q];
        a[r][p] = c * arp - s * arq;
        a[p][r] = a[r][p];
        a[r][q] = s * arp + c * arq;
        a[q][r] = a[r][q];
      }
    }

    for (let r = 0; r < 3; r++) {
      const vrp = v[r][p];
      const vrq = v[r][q];
      v[r][p] = c * vrp - s * vrq;
      v[r][q] = s * vrp + c * vrq;
    }
  }

  const s0 = Math.sqrt(Math.max(0.0, a[0][0]));
  const s1 = Math.sqrt(Math.max(0.0, a[1][1]));
  const s2 = Math.sqrt(Math.max(0.0, a[2][2]));

  const out: Mat3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] =
        v[i][0] * s0 * v[j][0] +
        v[i][1] * s1 * v[j][1] +
        v[i][2] * s2 * v[j][2];
    }
  }
  return out;
}

function meanAndPopCov3(pts: readonly [number, number, number][], reg: number): {
  mu: [number, number, number];
  cov: Mat3;
} {
  const n = pts.length;
  let m0 = 0;
  let m1 = 0;
  let m2 = 0;
  for (let i = 0; i < n; i++) {
    m0 += pts[i][0];
    m1 += pts[i][1];
    m2 += pts[i][2];
  }
  m0 /= n;
  m1 /= n;
  m2 /= n;

  const cov: Mat3 = [
    [reg, 0, 0],
    [0, reg, 0],
    [0, 0, reg],
  ];

  if (n > 1) {
    let c00 = 0, c01 = 0, c02 = 0, c11 = 0, c12 = 0, c22 = 0;
    for (let i = 0; i < n; i++) {
      const d0 = pts[i][0] - m0;
      const d1 = pts[i][1] - m1;
      const d2 = pts[i][2] - m2;
      c00 += d0 * d0;
      c01 += d0 * d1;
      c02 += d0 * d2;
      c11 += d1 * d1;
      c12 += d1 * d2;
      c22 += d2 * d2;
    }
    cov[0][0] += c00 / n;
    cov[0][1] += c01 / n;
    cov[1][0] += c01 / n;
    cov[0][2] += c02 / n;
    cov[2][0] += c02 / n;
    cov[1][1] += c11 / n;
    cov[1][2] += c12 / n;
    cov[2][1] += c12 / n;
    cov[2][2] += c22 / n;
  }

  return { mu: [m0, m1, m2], cov };
}

/**
 * 3D Gaussian Bures-Wasserstein distance W_2(A, B) with population covariance (bias=true).
 */
export function buresWasserstein3d(
  ptsA: readonly [number, number, number][],
  ptsB: readonly [number, number, number][],
  reg = W2_COV_REG
): [number, number, number] {
  if (ptsA.length === 0 || ptsB.length === 0) {
    return [100.0, 100.0, 0.0];
  }

  const { mu: muA, cov: covA } = meanAndPopCov3(ptsA, reg);
  const { mu: muB, cov: covB } = meanAndPopCov3(ptsB, reg);

  const centroidSq =
    (muA[0] - muB[0]) ** 2 + (muA[1] - muB[1]) ** 2 + (muA[2] - muB[2]) ** 2;

  const sqrtA = symSqrtm3x3(covA);
  const inner = matMul3(matMul3(sqrtA, covB), sqrtA);
  const sqrtInner = symSqrtm3x3(inner);

  const trA = covA[0][0] + covA[1][1] + covA[2][2];
  const trB = covB[0][0] + covB[1][1] + covB[2][2];
  const trInner = sqrtInner[0][0] + sqrtInner[1][1] + sqrtInner[2][2];

  const buresSq = Math.max(0.0, trA + trB - 2.0 * trInner);
  const w2 = Math.sqrt(centroidSq + buresSq);
  return [w2, Math.sqrt(centroidSq), Math.sqrt(buresSq)];
}

// ---------------------------------------------------------------------------
// Cell Summarization & Distance
// ---------------------------------------------------------------------------

export function summarizeCellSamples(samples: readonly ProbeSample[]): CellSummary {
  const hexCounts: Record<string, number> = {};
  const voxelCounts: Record<string, number> = {};
  const softVoxelCounts: Record<string, number> = {};
  const syntaxCounts: Record<string, number> = {};
  const thinkWordCounts: Record<string, number> = {};
  const reasonLenBins: Record<string, number> = {};
  const rgbArr: [number, number, number][] = [];

  for (const s of samples) {
    const p = isValidParsedColorResponse(s.parsed)
      ? s.parsed
      : parseColorResponse(s.raw_text || "", s.format || "hex", s.explicit_reasoning || "");
    if (p.status !== "valid" || !p.rgb) continue;

    if (p.canonical_hex) {
      incCount(hexCounts, p.canonical_hex);
    }
    if (p.voxel_bin_8) {
      incCount(voxelCounts, p.voxel_bin_8);
    }

    addSoftVoxel(softVoxelCounts, p.rgb, SOFT_VOXEL_WIDTH);
    rgbArr.push(rgbToGeometry(p.rgb));

    const syn = p.syntax;
    if (syn && "letter_case" in syn) {
      const sk = `case:${syn.letter_case}|hash:${syn.has_hash !== false ? "True" : "False"}`;
      incCount(syntaxCounts, sk);
    } else if (syn && "space_after_comma" in syn) {
      const sk = `space:${syn.space_after_comma ? "True" : "False"}`;
      incCount(syntaxCounts, sk);
    }

    if (p.first_think_word) {
      incCount(thinkWordCounts, p.first_think_word);
    }

    const rTok = s.usage?.reasoning_tokens;
    const rLen = rTok != null && rTok > 0 ? rTok : p.reasoning_char_len || 0;
    const rBin = rLen === 0 ? "0" : `2^${Math.floor(Math.log2(Math.max(1, rLen)))}`;
    incCount(reasonLenBins, rBin);
  }

  return {
    n_valid: rgbArr.length,
    hex_counts: hexCounts,
    voxel_counts: voxelCounts,
    soft_voxel_counts: softVoxelCounts,
    syntax_counts: syntaxCounts,
    think_word_counts: thinkWordCounts,
    reason_len_bins: reasonLenBins,
    rgb_arr: rgbArr,
  };
}

export function summarizeReferenceCell(refCell: ReferenceCell): CellSummary {
  const hexCounts: Record<string, number> = {};
  const voxelCounts: Record<string, number> = {};
  const softVoxelCounts: Record<string, number> = {};
  const rgbArr: [number, number, number][] = [];

  for (const rgb of refCell.rgb) {
    const hx = rgbToHex(rgb);
    const vox = `${Math.floor(rgb[0] / HARD_VOXEL_WIDTH)}_${Math.floor(rgb[1] / HARD_VOXEL_WIDTH)}_${Math.floor(rgb[2] / HARD_VOXEL_WIDTH)}`;
    incCount(hexCounts, hx);
    incCount(voxelCounts, vox);
    addSoftVoxel(softVoxelCounts, rgb, SOFT_VOXEL_WIDTH);
    rgbArr.push(rgbToGeometry(rgb));
  }

  return {
    n_valid: rgbArr.length,
    hex_counts: hexCounts,
    voxel_counts: voxelCounts,
    soft_voxel_counts: softVoxelCounts,
    syntax_counts: refCell.syntaxCounts ?? {},
    think_word_counts: refCell.thinkWordCounts ?? {},
    reason_len_bins: refCell.reasonLenBins ?? (rgbArr.length > 0 ? { "0": rgbArr.length } : {}),
    rgb_arr: rgbArr,
  };
}

export function groupSamplesByCell(
  samples: readonly ProbeSample[],
  temperatureFilter = 1.0
): Record<string, CellSummary> {
  const byCell = new Map<string, ProbeSample[]>();
  for (const s of samples) {
    const temp = s.temperature ?? 1.0;
    if (Math.abs(temp - temperatureFilter) > 1e-4) continue;
    const ck = `${s.task_id}|${s.lang}`;
    let bucket = byCell.get(ck);
    if (!bucket) {
      bucket = [];
      byCell.set(ck, bucket);
    }
    bucket.push(s);
  }
  const out: Record<string, CellSummary> = {};
  for (const ck of Array.from(byCell.keys()).sort()) {
    const summary = summarizeCellSamples(byCell.get(ck)!);
    if (summary.n_valid > 0) {
      setSafeProp(out, ck, summary);
    }
  }
  return out;
}

function isOnlyZeroReasonBins(bins: Record<string, number>): boolean {
  const keys = Object.keys(bins);
  return keys.length === 1 && keys[0] === "0";
}

export function computeCellDistance(
  cellA: CellSummary,
  cellB: CellSummary,
  options?: { includeReasoningSideChannel?: boolean }
): CellDistanceMetrics {
  const dHex = jsdBase2(cellA.hex_counts, cellB.hex_counts);
  const dVoxel = jsdBase2(cellA.voxel_counts, cellB.voxel_counts);
  const dSoftVoxel = jsdBase2(cellA.soft_voxel_counts, cellB.soft_voxel_counts);

  const eStats = computeEnergyStats3d(cellA.rgb_arr, cellB.rgb_arr, ENERGY_DELTA0);
  const [w2Raw, w2Centroid, w2Cov] = buresWasserstein3d(cellA.rgb_arr, cellB.rgb_arr, W2_COV_REG);
  const dW2Norm = 1.0 - Math.exp(-w2Raw / W2_LENGTH_SCALE);

  const includeCoT = options?.includeReasoningSideChannel ?? true;
  const sideParts: number[] = [jsdBase2(cellA.syntax_counts, cellB.syntax_counts)];
  if (includeCoT) {
    if (
      Object.keys(cellA.think_word_counts).length > 0 ||
      Object.keys(cellB.think_word_counts).length > 0
    ) {
      sideParts.push(jsdBase2(cellA.think_word_counts, cellB.think_word_counts));
    }
    if (!isOnlyZeroReasonBins(cellA.reason_len_bins) || !isOnlyZeroReasonBins(cellB.reason_len_bins)) {
      sideParts.push(jsdBase2(cellA.reason_len_bins, cellB.reason_len_bins));
    }
  }
  const dSide = sideParts.reduce((acc, v) => acc + v, 0) / sideParts.length;

  const dHybrid =
    0.35 * dVoxel + 0.25 * dHex + 0.25 * eStats.eNorm + 0.15 * dSide;
  const dHybridReg =
    0.35 * dVoxel + 0.25 * dHex + 0.25 * eStats.eReg + 0.15 * dSide;
  const dRobust = 0.5 * dSoftVoxel + 0.5 * eStats.eReg;

  return {
    robust_manifold: dRobust,
    hybrid: dHybrid,
    hybrid_reg: dHybridReg,
    soft_voxel_jsd: dSoftVoxel,
    energy_reg: eStats.eReg,
    voxel_jsd: dVoxel,
    hex_jsd: dHex,
    energy_norm: eStats.eNorm,
    energy_raw: eStats.eRaw,
    w2_norm: dW2Norm,
    w2_raw: w2Raw,
    w2_centroid: w2Centroid,
    w2_cov: w2Cov,
    side_jsd: dSide,
    u_e2: eStats.uE2,
    u_reg_signed: eStats.uRegSigned,
    u_reg_clipped: eStats.uRegClipped,
    u_reg_sqrt_mean: eStats.uRegClipped,
  };
}

export function computeAggregateDistance(
  cellsA: Record<string, CellSummary>,
  cellsB: Record<string, CellSummary>,
  options?: { includeReasoningSideChannel?: boolean }
): { sharedCells: string[]; metrics: CellDistanceMetrics; cellMetrics: CellDistanceMetrics[] } | null {
  const shared = Object.keys(cellsA)
    .filter((ck) => ck in cellsB && cellsA[ck].n_valid > 0 && cellsB[ck].n_valid > 0)
    .sort();
  if (shared.length === 0) return null;

  const cellResults = shared.map((ck) => computeCellDistance(cellsA[ck], cellsB[ck], options));
  const avg = (getter: (m: CellDistanceMetrics) => number): number =>
    cellResults.reduce((acc, r) => acc + getter(r), 0) / cellResults.length;

  const minRequiredForU =
    cellResults.length < 3 ? cellResults.length : Math.max(2, Math.ceil(cellResults.length * 0.6));
  const avgNullable = (getter: (m: CellDistanceMetrics) => number | null): number | null => {
    const vals = cellResults.map(getter).filter((v): v is number => v !== null);
    if (vals.length < minRequiredForU || vals.length === 0) return null;
    return vals.reduce((acc, v) => acc + v, 0) / vals.length;
  };
  const uClippedVals = cellResults
    .map((m) => m.u_reg_clipped)
    .filter((v): v is number => v !== null);
  const uRegSqrtMean =
    uClippedVals.length >= minRequiredForU && uClippedVals.length > 0
      ? Math.pow(
          uClippedVals.reduce((acc, v) => acc + Math.sqrt(Math.max(0, v)), 0) / uClippedVals.length,
          2
        )
      : null;

  return {
    sharedCells: shared,
    cellMetrics: cellResults,
    metrics: {
      robust_manifold: avg((m) => m.robust_manifold),
      hybrid: avg((m) => m.hybrid),
      hybrid_reg: avg((m) => m.hybrid_reg),
      soft_voxel_jsd: avg((m) => m.soft_voxel_jsd),
      energy_reg: avg((m) => m.energy_reg),
      voxel_jsd: avg((m) => m.voxel_jsd),
      hex_jsd: avg((m) => m.hex_jsd),
      energy_norm: avg((m) => m.energy_norm),
      energy_raw: avg((m) => m.energy_raw),
      w2_norm: avg((m) => m.w2_norm),
      w2_raw: avg((m) => m.w2_raw),
      w2_centroid: avg((m) => m.w2_centroid),
      w2_cov: avg((m) => m.w2_cov),
      side_jsd: avg((m) => m.side_jsd),
      u_e2: avgNullable((m) => m.u_e2),
      u_reg_signed: avgNullable((m) => m.u_reg_signed),
      u_reg_clipped: avgNullable((m) => m.u_reg_clipped),
      u_reg_sqrt_mean: uRegSqrtMean,
    },
  };
}

// ---------------------------------------------------------------------------
// Stratified 999-Permutation Energy Test (matches hueprint_audit/core.py)
// ---------------------------------------------------------------------------

function hashSeed(str: string, baseSeed: number): number {
  let h = baseSeed ^ 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cellEnergyPermutations(
  ptsA: readonly [number, number, number][],
  ptsB: readonly [number, number, number][],
  count: number,
  seed: number
): Float64Array {
  const n = ptsA.length;
  const m = ptsB.length;
  const N = n + m;
  const pooled = [...ptsA, ...ptsB];

  // Precompute symmetric distance matrix (flat N*N) and row sums
  const dist = new Float64Array(N * N);
  const rowSum = new Float64Array(N);
  let totalD = 0.0;

  for (let i = 0; i < N; i++) {
    const pi = pooled[i];
    let rSum = 0.0;
    for (let j = 0; j < N; j++) {
      const d = i === j ? 0.0 : euclidean3(pi, pooled[j]);
      dist[i * N + j] = d;
      rSum += d;
    }
    rowSum[i] = rSum;
    totalD += rSum;
  }

  const coeff = (n * m) / N;
  const calcStat = (subsetIdx: Int32Array): number => {
    let sumSAll = 0.0;
    let sumSS = 0.0;
    for (let a = 0; a < n; a++) {
      const idxA = subsetIdx[a];
      sumSAll += rowSum[idxA];
      const base = idxA * N;
      for (let b = 0; b < n; b++) {
        sumSS += dist[base + subsetIdx[b]];
      }
    }
    const sumSC = sumSAll - sumSS;
    const sumCC = totalD - 2.0 * sumSAll + sumSS;
    const meanAB = sumSC / (n * m);
    const meanAA = sumSS / (n * n);
    const meanBB = sumCC / (m * m);
    return Math.max(0.0, coeff * (2.0 * meanAB - meanAA - meanBB));
  };

  const out = new Float64Array(count + 1);
  const obsIdx = new Int32Array(n);
  for (let i = 0; i < n; i++) obsIdx[i] = i;
  out[0] = calcStat(obsIdx);

  const permPool = new Int32Array(N);
  for (let i = 0; i < N; i++) permPool[i] = i;
  const rng = createMulberry32(seed);

  for (let p = 1; p <= count; p++) {
    // Partial Fisher-Yates for first n elements
    for (let i = 0; i < n; i++) {
      const j = i + Math.floor(rng() * (N - i));
      const tmp = permPool[i];
      permPool[i] = permPool[j];
      permPool[j] = tmp;
    }
    out[p] = calcStat(permPool.subarray(0, n));
  }
  return out;
}

/**
 * Stratified within-cell 999-permutation test for H0: P == Q across all shared cells.
 */
export function energyPermutationTest(
  cellsA: Record<string, CellSummary>,
  cellsB: Record<string, CellSummary>,
  permutations = 999,
  seed = 20261112
): { statistic: number; pValue: number; sharedCells: number } | null {
  const shared = Object.keys(cellsA)
    .filter((ck) => ck in cellsB && cellsA[ck].n_valid > 0 && cellsB[ck].n_valid > 0)
    .sort();
  if (shared.length === 0) return null;

  const total = new Float64Array(permutations + 1);
  for (const ck of shared) {
    const cellSeed = hashSeed(`${ck}|${cellsA[ck].n_valid}|${cellsB[ck].n_valid}`, seed);
    const vec = cellEnergyPermutations(cellsA[ck].rgb_arr, cellsB[ck].rgb_arr, permutations, cellSeed);
    for (let i = 0; i <= permutations; i++) {
      total[i] += vec[i];
    }
  }
  for (let i = 0; i <= permutations; i++) {
    total[i] /= shared.length;
  }

  const obs = total[0];
  const tol = 1e-12 * Math.max(1.0, Math.abs(obs));
  let geCount = 0;
  for (let i = 1; i <= permutations; i++) {
    if (total[i] >= obs - tol) geCount++;
  }
  const pValue = (1 + geCount) / (1 + permutations);
  return { statistic: obs, pValue, sharedCells: shared.length };
}

// ---------------------------------------------------------------------------
// Anomaly Screens (analyze.py + experiments.py)
// ---------------------------------------------------------------------------

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
}

function classifyResponseIdPrefix(rid: string): "resp_" | "chatcmpl-" | "msg_" | "gen-" | "other" {
  if (rid.startsWith("resp_")) return "resp_";
  if (rid.startsWith("chatcmpl-")) return "chatcmpl-";
  if (rid.startsWith("msg_")) return "msg_";
  if (rid.startsWith("gen-")) return "gen-";
  return "other";
}

/** Return the split summary when matching response IDs form >=2 size/shape buckets spanning `>= minGap` chars. */
function findIdLengthSplit(
  ids: readonly string[],
  prefix: string,
  minGap: number,
  labelFn: (rid: string) => string
): string | null {
  const matched = ids.filter((rid) => rid.startsWith(prefix));
  if (matched.length < 6) return null;
  const buckets = new Map<string, { len: number; count: number }>();
  for (const rid of matched) {
    const key = labelFn(rid);
    const cur = buckets.get(key);
    if (cur) cur.count += 1;
    else buckets.set(key, { len: rid.length, count: 1 });
  }
  const sig = [...buckets.entries()]
    .filter(([, v]) => v.count >= 2)
    .sort((a, b) => b[1].count - a[1].count);
  if (sig.length < 2) return null;
  const lens = sig.map(([, v]) => v.len);
  if (Math.max(...lens) - Math.min(...lens) < minGap) return null;
  return sig
    .slice(0, 3)
    .map(([k, v]) => `${k} × ${v.count}`)
    .join(" vs ");
}

function detectResponseIdFormatSplit(samples: readonly ProbeSample[]): string | null {
  const byProto = new Map<string, string[]>();
  for (const s of samples) {
    const rid = typeof s.response_id === "string" ? s.response_id.trim() : "";
    if (!rid) continue;
    const proto = (s.protocol ?? "default").trim().toLowerCase() || "default";
    let list = byProto.get(proto);
    if (!list) {
      list = [];
      byProto.set(proto, list);
    }
    list.push(rid);
  }

  for (const ids of byProto.values()) {
    if (ids.length < 6) continue;

    // 1. Cross-prefix family split within the same protocol (e.g. resp_ vs chatcmpl-)
    const prefixCounts = new Map<string, number>();
    for (const rid of ids) {
      const fam = classifyResponseIdPrefix(rid);
      prefixCounts.set(fam, (prefixCounts.get(fam) ?? 0) + 1);
    }
    const significantPrefixes = [...prefixCounts.entries()]
      .filter(([, cnt]) => cnt >= 2)
      .sort((a, b) => b[1] - a[1]);
    if (significantPrefixes.length >= 2) {
      return significantPrefixes
        .slice(0, 3)
        .map(([k, n]) => `${k} × ${n}`)
        .join(" vs ");
    }

    // 2. Structural length splits within homogeneous ID families
    const respSplit = findIdLengthSplit(ids, "resp_", 2, (rid) =>
      rid.startsWith("resp_0") && rid.length === 55 ? "resp_0[55]" : `resp_[${rid.length}]`
    );
    if (respSplit) return respSplit;

    const chatSplit = findIdLengthSplit(ids, "chatcmpl-", 4, (rid) => `chatcmpl-[${rid.length}]`);
    if (chatSplit) return chatSplit;
  }
  return null;
}

function isPingPongStub(s: ProbeSample): boolean {
  const rid = typeof s.response_id === "string" ? s.response_id.trim() : "";
  if (/^msg_ping/i.test(rid)) return true;
  const raw = (s.raw_text ?? "").trim();
  if (
    /^pong$/i.test(raw) &&
    (s.usage?.input_tokens ?? 999) <= 2 &&
    (s.usage?.output_tokens ?? 999) <= 2
  ) {
    return true;
  }
  return false;
}

const CANONICAL_ANTHROPIC_MSG01_RE = /^msg_01[1-9A-HJ-NP-Za-km-z]{22}$/;
const LEAKED_CONTROL_TAG_RE =
  /(<\/?(?:thinking_mode|max_thinking_length|antThinking|system|tool_call|function_calls)[^>]*>|<\|[a-z0-9_]+\|>|\[\/?INST\])/i;
const TRUNCATED_FINISH_REASONS = new Set([
  "length",
  "max_tokens",
  "max_output_tokens",
  "incomplete",
]);
const CJK_CHAR_RE = /[\u3400-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/g;
const CACHE_MAX_MEDIAN_LATENCY_MS = 1200;
const CONSENSUS_ANCHOR_HEXES: Readonly<Record<string, ReadonlySet<string>>> = {
  hex_nature: new Set(["#228B22"]),
  hex_night: new Set(["#191970"]),
  hex_calm: new Set(["#87CEEB"]),
};

/**
 * Conservative upper-bound estimate of visible output tokens from raw visible text.
 * CJK glyphs average ~1.0-1.4 tokens; ASCII/code/hex averages ~3.0-4.0 chars/token.
 */
export function estimateVisibleTokens(rawText: string): number {
  const trimmed = rawText.trim();
  if (!trimmed) return 0;
  const cjkMatches = trimmed.match(CJK_CHAR_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjkCount = trimmed.length - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 1.4 + nonCjkCount / 3.0));
}

/**
 * Returns true when a sample exposes no thinking/reasoning field yet bills significantly more
 * output tokens than its visible characters can explain (`output_tokens > estVisibleTokens * 2.2 + 25`).
 */
export function isHiddenTokenOverheadSample(sample: ProbeSample): boolean {
  const outTokens = sample.usage?.output_tokens ?? 0;
  if (outTokens <= 0) return false;
  if (
    sample.parsed?.has_reasoning_trace ||
    sample.explicit_reasoning ||
    sample.anthropic_telemetry?.has_thinking_block ||
    (sample.usage?.reasoning_tokens ?? 0) > 0
  ) {
    return false;
  }
  const raw = (sample.raw_text ?? "").trim();
  if (!raw) return false;
  const estVisible = estimateVisibleTokens(raw);
  return outTokens > estVisible * 2.2 + 25;
}

export function detectQueryAnomalies(
  samples: readonly ProbeSample[],
  options: {
    locale?: Locale;
    claimedModel?: string;
    modelBinding?: ModelBinding;
    claimedRefId?: string | null;
    claimedAliases?: readonly string[];
    libraryModels?: readonly BindableModel[];
    refCells?: Record<string, CellSummary>;
    queryCells?: Record<string, CellSummary>;
    aggMetrics?: CellDistanceMetrics | null;
    tauMid?: number;
    includeReasoningTraces?: boolean;
    plannedCalls?: number;
  } = {}
): AnomalyItem[] {
  const locale = options.locale ?? "en-US";
  const dict = getDictionary(locale);
  const anomalies: AnomalyItem[] = [];
  if (samples.length === 0) return anomalies;

  const t1Samples = samples.filter((s) => Math.abs((s.temperature ?? 1.0) - 1.0) < 1e-4);
  const t0Samples = samples.filter((s) => Math.abs((s.temperature ?? 1.0) - 0.0) < 1e-4);

  const pingPongCount = samples.filter(isPingPongStub).length;
  if (pingPongCount > 0) {
    const share = pingPongCount / samples.length;
    const pct = `${(share * 100).toFixed(1)}%`;
    anomalies.push({
      code: "probe_interception_pong",
      severity: share >= 0.3 ? "critical" : "warning",
      title: dict.anomalies.probe_interception_pong.title,
      detail: dict.anomalies.probe_interception_pong.detail(pingPongCount, pct),
      count: pingPongCount,
      share,
    });
  }

  const validCount = samples.filter((s) => s.parsed?.status === "valid").length;
  const validityDenom = Math.max(samples.length, options.plannedCalls ?? samples.length);
  const validityRate = validityDenom > 0 ? validCount / validityDenom : 0;
  if (validityRate < 0.7) {
    const pct = `${(validityRate * 100).toFixed(1)}%`;
    anomalies.push({
      code: "low_validity_rate",
      severity: validityRate < 0.4 ? "critical" : "warning",
      title: dict.anomalies.low_validity_rate.title,
      detail: dict.anomalies.low_validity_rate.detail(pct),
      count: validCount,
      share: validityRate,
    });
  }

  // Optional explicit reasoning trace screen (analyze.py parity; disabled by default in UI since Parser 3.0 strips CoT)
  if (options.includeReasoningTraces) {
    const reasonTraceCount = samples.filter(
      (s) => Boolean(s.parsed?.has_reasoning_trace || s.explicit_reasoning)
    ).length;
    if (reasonTraceCount > 0) {
      const share = reasonTraceCount / samples.length;
      const pct = `${(share * 100).toFixed(1)}%`;
      anomalies.push({
        code: "unrequested_reasoning_traces",
        severity: "info",
        title: dict.anomalies.unrequested_reasoning_traces.title,
        detail: dict.anomalies.unrequested_reasoning_traces.detail(reasonTraceCount, pct),
        count: reasonTraceCount,
        share,
      });
    }
  }

  // Constant pegged output_tokens screen (e.g. relay reporting identical output_tokens=64 on every non-truncated call)
  let hasConstantPeggedOutput = false;
  const nonTruncOutSamples = samples.filter((s) => {
    if (isPingPongStub(s)) return false;
    const outTok = s.usage?.output_tokens;
    if (typeof outTok !== "number" || !Number.isFinite(outTok) || outTok <= 0) return false;
    const fr = (s.finish_reason ?? "").trim().toLowerCase();
    return !TRUNCATED_FINISH_REASONS.has(fr);
  });
  if (nonTruncOutSamples.length >= 12) {
    const outCounts = new Map<number, number>();
    for (const s of nonTruncOutSamples) {
      const v = Math.round(s.usage!.output_tokens!);
      outCounts.set(v, (outCounts.get(v) ?? 0) + 1);
    }
    const [topVal, topCount] = Array.from(outCounts.entries()).sort((a, b) => b[1] - a[1])[0];
    const peggedShare = topCount / nonTruncOutSamples.length;
    if (topVal >= 32 && peggedShare >= 0.9) {
      const peggedSamples = nonTruncOutSamples.filter(
        (s) => Math.round(s.usage!.output_tokens!) === topVal
      );
      const distinctRaws = new Set(
        peggedSamples
          .map((s) => (s.raw_text ?? "").trim())
          .filter((txt) => txt.length > 0)
      );
      const explainedByReasoning = peggedSamples.filter(
        (s) => typeof s.usage?.reasoning_tokens === "number" && s.usage.reasoning_tokens > 0
      ).length;
      if (distinctRaws.size >= 4 && explainedByReasoning / peggedSamples.length < 0.5) {
        hasConstantPeggedOutput = true;
        anomalies.push({
          code: "constant_pegged_output_tokens",
          severity: "warning",
          title: dict.anomalies.constant_pegged_output_tokens.title,
          detail: dict.anomalies.constant_pegged_output_tokens.detail(
            topVal,
            topCount,
            nonTruncOutSamples.length,
            distinctRaws.size
          ),
          count: topCount,
          share: peggedShare,
        });
      }
    }
  }

  // Hidden / stripped thinking token screen using visible-char-to-token ratio:
  // flag replies that expose no reasoning trace/block/tokens yet bill `output_tokens > estVisibleTokens * 2.2 + 25`.
  // Require a systematic share (>= max(3, 8%)) so 1-2 stray calls never trigger false alarms.
  // For native encrypted/adaptive-thinking models, surface as informational ("info", zero channel penalty)
  // so suspected stripped thinking still triggers dual-baseline (standard vs cot_low) comparison.
  // The same GPT observations must use the same telemetry cutoffs under either route.
  const modelHintId = (id: string) => gptReferenceId(normalizeModelToken(id)) ?? id;
  const claimHint = modelHintId(options.claimedModel ?? "");
  const isEncryptedReasoningClaim = Boolean(
    claimHint &&
      /(?:^|\/|-)(o1|o3|o4|r1|qwq|reason|thinking)(?:$|-|\b)|-pro(?:$|-)|claude-(?:opus|sonnet|fable)-(?:4[._-][6-9]|[5-9])|gemini-(?:2[._-]5|[3-9])|gpt-[5-9]/i.test(
        claimHint
      )
  );
  if (!hasConstantPeggedOutput) {
    const eligibleRatioSamples = samples.filter(
      (s) => (s.raw_text ?? "").trim().length > 0 && (s.usage?.output_tokens ?? 0) > 0
    );
    const ratioHits = eligibleRatioSamples.filter(isHiddenTokenOverheadSample);
    const minRequired = Math.max(3, Math.ceil(eligibleRatioSamples.length * 0.08));
    if (eligibleRatioSamples.length > 0 && ratioHits.length >= minRequired) {
      const share = ratioHits.length / eligibleRatioSamples.length;
      const pct = `${(share * 100).toFixed(1)}%`;
      const medOut = Math.round(
        median(ratioHits.map((s) => s.usage?.output_tokens ?? 0)) ?? 0
      );
      const medEst = Math.round(
        median(ratioHits.map((s) => estimateVisibleTokens(s.raw_text ?? ""))) ?? 1
      );
      anomalies.push({
        code: "hidden_token_overhead",
        severity: isEncryptedReasoningClaim && !options.includeReasoningTraces ? "info" : "warning",
        title: dict.anomalies.hidden_token_overhead.title,
        detail: dict.anomalies.hidden_token_overhead.detail(
          ratioHits.length,
          pct,
          Math.round(medEst * 2.2 + 25),
          medOut,
          medEst
        ),
        count: ratioHits.length,
        share,
      });
    }
  }

  // Leaked reverse-proxy / chat-template control tags in raw_text (excludes standard <think>/<reasoning> blocks)
  const leakedTagHits: string[] = [];
  let leakedTagSampleCount = 0;
  for (const s of samples) {
    const raw = (s.raw_text ?? "").trim();
    if (!raw) continue;
    const m = LEAKED_CONTROL_TAG_RE.exec(raw);
    if (m) {
      leakedTagSampleCount++;
      if (!leakedTagHits.includes(m[0]) && leakedTagHits.length < 3) {
        leakedTagHits.push(m[0]);
      }
    }
  }
  if (leakedTagSampleCount > 0) {
    const share = leakedTagSampleCount / samples.length;
    const pct = `${(share * 100).toFixed(1)}%`;
    anomalies.push({
      code: "leaked_control_tag",
      severity: "critical",
      title: dict.anomalies.leaked_control_tag.title,
      detail: dict.anomalies.leaked_control_tag.detail(leakedTagSampleCount, pct, leakedTagHits),
      count: leakedTagSampleCount,
      share,
    });
  }

  // Physically impossible token arithmetic on bare hex/RGB outputs (diagnostic info only, no score penalty).
  // Skip reasoning-difference checks on providers that report reasoning_tokens separately from output_tokens
  // (where output_tokens <= reasoning_tokens occurs on honest traffic such as OpenRouter Gemini 2.5 Pro / gpt-oss).
  const runHasSeparateReasoningBilling = samples.some(
    (s) =>
      typeof s.usage?.output_tokens === "number" &&
      typeof s.usage?.reasoning_tokens === "number" &&
      Number.isFinite(s.usage.output_tokens) &&
      Number.isFinite(s.usage.reasoning_tokens) &&
      s.usage.reasoning_tokens > 0 &&
      s.usage.output_tokens < s.usage.reasoning_tokens
  );
  let impossibleArithCount = 0;
  let impossibleArithExample = "";
  for (const s of samples) {
    if (s.parsed?.status !== "valid") continue;
    const outTok = s.usage?.output_tokens;
    if (typeof outTok !== "number" || !Number.isFinite(outTok) || outTok <= 0) continue;
    const reaTok = s.usage?.reasoning_tokens;
    const hasPosReasoning = typeof reaTok === "number" && Number.isFinite(reaTok) && reaTok > 0;
    if (hasPosReasoning && (runHasSeparateReasoningBilling || outTok <= reaTok)) {
      continue;
    }
    const visDiff = hasPosReasoning ? outTok - reaTok : outTok;
    const raw = (s.raw_text ?? "").trim();
    const isBareHex = s.format === "hex" && /^#[0-9a-fA-F]{6}$/.test(raw);
    const isBareRgb = s.format === "rgb_triplet" && /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/.test(raw);
    const impossible = (isBareHex && visDiff <= 1) || (isBareRgb && visDiff <= 2);
    if (impossible) {
      impossibleArithCount++;
      if (!impossibleArithExample) {
        impossibleArithExample = hasPosReasoning
          ? `${raw}: out=${outTok}, rea=${reaTok}, vis=${visDiff}`
          : `${raw}: out=${outTok}`;
      }
    }
  }
  if (impossibleArithCount >= 2) {
    const share = impossibleArithCount / samples.length;
    const pct = `${(share * 100).toFixed(1)}%`;
    anomalies.push({
      code: "impossible_token_arithmetic",
      severity: "info",
      title: dict.anomalies.impossible_token_arithmetic.title,
      detail: dict.anomalies.impossible_token_arithmetic.detail(
        impossibleArithCount,
        pct,
        impossibleArithExample
      ),
      count: impossibleArithCount,
      share,
    });
  }

  // Absolute billed length is diagnostic only. Keep the original anomaly code for imports.
  const modelHint = [
    claimHint,
    ...new Set(samples.map((s) => s.reported_model).filter((v): v is string => Boolean(v)).map(modelHintId)),
  ].join(" ");
  const isMultiAgentModel = /multi-agent/i.test(modelHint);
  const hasElevatedNativeInput = /(?:^|[\/-])pro(?:$|-)|grok-4\.[5-9]/i.test(modelHint);
  const hasModerateNativeInput = /grok-4\.[2-4]|minimax|midm/i.test(modelHint);
  const withInput = samples.filter(
    (s) =>
      !isPingPongStub(s) &&
      typeof s.usage?.input_tokens === "number" &&
      Number.isFinite(s.usage.input_tokens) &&
      s.usage.input_tokens > 0
  );

  if (!isMultiAgentModel && withInput.length >= 4) {
    const lengthCutoff = hasElevatedNativeInput ? 2400 : hasModerateNativeInput ? 400 : 300;
    const longInputs = withInput.filter((s) => (s.usage?.input_tokens ?? 0) >= lengthCutoff);
    if (longInputs.length >= Math.max(2, Math.ceil(withInput.length * 0.1))) {
      const medianInput = Math.round(median(longInputs.map((s) => s.usage!.input_tokens!)) ?? 0);
      const cachedVals = longInputs
        .map((s) => s.usage?.cached_tokens)
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 100);
      const medCached =
        cachedVals.length >= Math.max(2, Math.ceil(longInputs.length * 0.1))
          ? Math.round(median(cachedVals) ?? 0)
          : null;
      const share = longInputs.length / withInput.length;
      const pct = `${(share * 100).toFixed(1)}%`;
      anomalies.push({
        code: "injected_system_prompt",
        severity: "info",
        title: dict.anomalies.injected_system_prompt.title,
        detail: dict.anomalies.injected_system_prompt.detail(
          longInputs.length,
          pct,
          medianInput,
          medCached
        ),
        count: longInputs.length,
        share,
      });
    }
  }

  const mixedReasons: string[] = [];
  let hasBimodalInputSplit = false;
  if (!isMultiAgentModel && withInput.length >= 4) {
    const lowBand = withInput.filter((s) => s.usage!.input_tokens! <= 300);
    const highBand = withInput.filter((s) => s.usage!.input_tokens! >= 600);
    if (lowBand.length >= 2 && highBand.length >= 2) {
      const medLow = median(lowBand.map((s) => s.usage!.input_tokens!));
      const medHigh = median(highBand.map((s) => s.usage!.input_tokens!));
      if (medLow != null && medHigh != null && medHigh / medLow >= 4 && medHigh - medLow >= 400) {
        hasBimodalInputSplit = true;
        mixedReasons.push(
          locale === "zh-CN"
            ? `输入 Token 双峰断层（约 ${Math.round(medHigh)} × ${highBand.length} 次 vs 约 ${Math.round(medLow)} × ${lowBand.length} 次）`
            : `bimodal input_tokens (~${Math.round(medHigh)} × ${highBand.length} vs ~${Math.round(medLow)} × ${lowBand.length})`
        );
      }
    }
  }
  const idSplitDesc = detectResponseIdFormatSplit(samples);
  if (idSplitDesc) {
    mixedReasons.push(
      locale === "zh-CN"
        ? `response_id 格式分裂（${idSplitDesc}）`
        : `split response_id shapes (${idSplitDesc})`
    );
  }
  if (mixedReasons.length > 0) {
    anomalies.push({
      code: "mixed_upstream_telemetry",
      severity: "warning",
      title: dict.anomalies.mixed_upstream_telemetry.title,
      detail: dict.anomalies.mixed_upstream_telemetry.detail(mixedReasons),
    });
  }

  // Per-cell billed input_tokens variance across byte-identical prompts
  if (!isMultiAgentModel && !hasBimodalInputSplit && withInput.length >= 4) {
    const tokenBuckets = new Map<string, { displayKey: string; toks: number[] }>();
    for (const s of withInput) {
      const tempKey = (s.temperature ?? 1.0).toFixed(1);
      const displayKey = `${s.task_id}|${s.lang}`;
      const bucketKey = `${displayKey}|T${tempKey}`;
      let bucket = tokenBuckets.get(bucketKey);
      if (!bucket) {
        bucket = { displayKey, toks: [] };
        tokenBuckets.set(bucketKey, bucket);
      }
      bucket.toks.push(s.usage!.input_tokens!);
    }

    const multiSampleCells = Array.from(tokenBuckets.values()).filter((b) => b.toks.length >= 2);
    const driftingCells: Array<{
      displayKey: string;
      minTok: number;
      maxTok: number;
      spread: number;
    }> = [];
    for (const b of multiSampleCells) {
      const minTok = Math.min(...b.toks);
      const maxTok = Math.max(...b.toks);
      const spread = maxTok - minTok;
      // Require both an absolute spread (>=16) and relative shift (>=18%) so minor chat-template
      // differences across honest multi-provider load balancers (4-20 tok) do not false-alarm.
      if (spread >= 16 && minTok > 0 && spread / minTok >= 0.18) {
        driftingCells.push({ displayKey: b.displayKey, minTok, maxTok, spread });
      }
    }
    driftingCells.sort((a, b) => b.spread - a.spread || a.displayKey.localeCompare(b.displayKey));
    const maxSpread = driftingCells[0]?.spread ?? 0;
    if ((driftingCells.length >= 2 && maxSpread >= 25) || maxSpread >= 48) {
      const examples = driftingCells
        .slice(0, 3)
        .map((c) => `${c.displayKey}: ${c.minTok}~${c.maxTok}`);
      anomalies.push({
        code: "input_token_variance",
        severity: maxSpread >= 80 ? "warning" : "info",
        title: dict.anomalies.input_token_variance.title,
        detail: dict.anomalies.input_token_variance.detail(
          driftingCells.length,
          multiSampleCells.length,
          examples
        ),
        count: driftingCells.length,
        share: multiSampleCells.length > 0 ? driftingCells.length / multiSampleCells.length : undefined,
      });
    }
  }

  // Response caching screen at T=1.0
  const t1Latencies = t1Samples
    .map((s) => s.latency_ms)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const medLat = median(t1Latencies) ?? 0;
  if (medLat > 0) {
    const byCell = new Map<string, ProbeSample[]>();
    for (const s of t1Samples) {
      const ck = `${s.task_id}|${s.lang}`;
      let bucket = byCell.get(ck);
      if (!bucket) {
        bucket = [];
        byCell.set(ck, bucket);
      }
      bucket.push(s);
    }
    const suspectCells: string[] = [];
    for (const [ck, cRows] of byCell.entries()) {
      const validRows = cRows.filter(
        (r) => r.parsed?.status === "valid" && Boolean(r.parsed.canonical_hex)
      );
      if (validRows.length < 2) continue;
      const validHexes = new Set(validRows.map((r) => r.parsed!.canonical_hex!));
      if (validHexes.size === 1) {
        const singleHex = validHexes.values().next().value!;
        const taskId = ck.split("|")[0];
        if (CONSENSUS_ANCHOR_HEXES[taskId]?.has(singleHex)) {
          continue;
        }
        const refCell = options.refCells?.[ck];
        if (
          refCell &&
          refCell.n_valid >= 2 &&
          Object.keys(refCell.hex_counts).length === 1 &&
          refCell.hex_counts[singleHex] === refCell.n_valid
        ) {
          continue;
        }
        const cLats = validRows
          .map((r) => r.latency_ms)
          .filter((v): v is number => v != null && Number.isFinite(v));
        const cMed = median(cLats) ?? medLat;
        if (cMed < 0.5 * medLat && cMed < CACHE_MAX_MEDIAN_LATENCY_MS) {
          suspectCells.push(ck);
        }
      }
    }
    if (suspectCells.length > 0) {
      anomalies.push({
        code: "response_caching_suspect",
        severity: "warning",
        title: dict.anomalies.response_caching_suspect.title,
        detail: dict.anomalies.response_caching_suspect.detail(suspectCells),
        count: suspectCells.length,
      });
    }
  }

  // T=0 greedy non-determinism
  if (t0Samples.length > 0) {
    const t0ByCell: Record<string, Set<string>> = {};
    for (const r of t0Samples) {
      if (r.parsed?.status === "valid" && r.parsed.canonical_hex) {
        const ck = `${r.task_id}|${r.lang}`;
        if (!t0ByCell[ck]) t0ByCell[ck] = new Set();
        t0ByCell[ck].add(r.parsed.canonical_hex);
      }
    }
    const nonDetCount = Object.values(t0ByCell).filter((s) => s.size > 1).length;
    if (nonDetCount > 0) {
      anomalies.push({
        code: "t0_non_determinism",
        severity: "info",
        title: dict.anomalies.t0_non_determinism.title,
        detail: dict.anomalies.t0_non_determinism.detail(nonDetCount),
        count: nonDetCount,
      });
    }
  }

  // Replay / low-entropy collapse screen vs reference
  if (options.refCells && options.queryCells) {
    const shared = Object.keys(options.refCells).filter((c) => c in options.queryCells!);
    if (shared.length > 0) {
      const refEnt =
        shared.reduce((acc, c) => acc + shannonEntropyBits(options.refCells![c].hex_counts), 0) /
        shared.length;
      const qEnt =
        shared.reduce((acc, c) => acc + shannonEntropyBits(options.queryCells![c].hex_counts), 0) /
        shared.length;
      if (refEnt > 0.3 && qEnt < 0.25 * refEnt) {
        anomalies.push({
          code: "low_entropy_replay_suspect",
          severity: "critical",
          title: dict.anomalies.low_entropy_replay_suspect.title,
          detail: dict.anomalies.low_entropy_replay_suspect.detail(
            qEnt.toFixed(2),
            refEnt.toFixed(2)
          ),
        });
      }
    }
  }

  // Reported model header mismatch
  if (options.claimedModel) {
    const reportedSet = Array.from(
      new Set(samples.map((s) => s.reported_model).filter((v): v is string => Boolean(v)))
    );
    const mismatched = reportedSet.filter(
      (rep) =>
        !isReportedModelConsistent(options.claimedModel!, rep, {
          claimedRefId: options.claimedRefId,
          claimedAliases: options.claimedAliases,
          libraryModels: options.libraryModels,
        })
    );
    const request = options.modelBinding?.requestModelId.trim().toLowerCase();
    if (
      mismatched.length > 0 && request &&
      matchesAwqDeployment(options.modelBinding, options.claimedRefId, mismatched[0], options.libraryModels) &&
      samples.every(s => s.claimed_model?.trim().toLowerCase() === request &&
                         s.reported_model?.trim().toLowerCase() === request)
    ) {
      anomalies.push({
        code: "awq_deployment_label",
        severity: "info",
        title: dict.anomalies.awq_deployment_label.title,
        detail: dict.anomalies.awq_deployment_label.detail(options.claimedRefId!),
      });
    } else if (mismatched.length > 0) {
      anomalies.push({
        code: "reported_model_mismatch",
        severity: "warning",
        title: dict.anomalies.reported_model_mismatch.title,
        detail: dict.anomalies.reported_model_mismatch.detail(options.claimedModel, mismatched),
      });
    }
  }

  // Anthropic msg_01 Base58 compliance check (exclude msg_ping / Bedrock msg_bdrk_)
  const msg01Ids = samples
    .filter((s) => !isPingPongStub(s))
    .map((s) => (typeof s.response_id === "string" ? s.response_id.trim() : ""))
    .filter((rid) => /^msg_01/i.test(rid));
  if (msg01Ids.length >= 6) {
    const nonCanon = msg01Ids.filter((rid) => !CANONICAL_ANTHROPIC_MSG01_RE.test(rid));
    if (nonCanon.length >= 2 && nonCanon.length / msg01Ids.length >= 0.15) {
      const badCharSet = new Set<string>();
      for (const rid of nonCanon) {
        const tail = rid.slice(6);
        for (const ch of tail) {
          if ("0OIl".includes(ch)) badCharSet.add(ch);
        }
      }
      const share = nonCanon.length / msg01Ids.length;
      const pct = `${(share * 100).toFixed(1)}%`;
      anomalies.push({
        code: "non_canonical_anthropic_id",
        severity: "warning",
        title: dict.anomalies.non_canonical_anthropic_id.title,
        detail: dict.anomalies.non_canonical_anthropic_id.detail(
          nonCanon.length,
          msg01Ids.length,
          pct,
          Array.from(badCharSet).sort()
        ),
        count: nonCanon.length,
        share,
      });
    }
  }

  // Forged UUID thinking signature screen
  const forgedUuidSigs = samples.filter(
    (s) => s.anthropic_telemetry?.thinking_signature_kind === "fake_uuid"
  );
  if (forgedUuidSigs.length > 0) {
    const share = forgedUuidSigs.length / samples.length;
    const pct = `${(share * 100).toFixed(1)}%`;
    anomalies.push({
      code: "forged_thinking_signature",
      severity: "critical",
      title: dict.anomalies.forged_thinking_signature.title,
      detail: dict.anomalies.forged_thinking_signature.detail(forgedUuidSigs.length, pct),
      count: forgedUuidSigs.length,
      share,
    });
  }

  // Oversized encrypted thinking signature while reporting 0 billed thinking_tokens
  const oversizedZeroThink = samples.filter(
    (s) =>
      s.anthropic_telemetry?.has_thinking_block === true &&
      s.anthropic_telemetry.thinking_signature_len >= 1600 &&
      (s.usage?.reasoning_tokens ?? 0) === 0
  );
  if (oversizedZeroThink.length >= Math.max(3, Math.ceil(samples.length * 0.1))) {
    const medBytes =
      median(oversizedZeroThink.map((s) => Math.round((s.anthropic_telemetry!.thinking_signature_len * 3) / 4))) ??
      0;
    const share = oversizedZeroThink.length / samples.length;
    const pct = `${(share * 100).toFixed(1)}%`;
    anomalies.push({
      code: "thinking_signature_size_anomaly",
      severity: "warning",
      title: dict.anomalies.thinking_signature_size_anomaly.title,
      detail: dict.anomalies.thinking_signature_size_anomaly.detail(
        oversizedZeroThink.length,
        pct,
        (medBytes / 1024).toFixed(1)
      ),
      count: oversizedZeroThink.length,
      share,
    });
  }

  // Cross-gateway surface drift: low core energy yet elevated hex_jsd
  const coreEnergy =
    options.aggMetrics?.u_reg_clipped != null
      ? options.aggMetrics.u_reg_clipped
      : options.aggMetrics?.energy_reg;
  if (
    options.aggMetrics &&
    coreEnergy != null &&
    options.tauMid != null &&
    coreEnergy <= options.tauMid &&
    options.aggMetrics.hex_jsd >= 0.55
  ) {
    anomalies.push({
      code: "cross_gateway_surface_drift",
      severity: "info",
      title: dict.anomalies.cross_gateway_surface_drift.title,
      detail: dict.anomalies.cross_gateway_surface_drift.detail(
        options.aggMetrics.hex_jsd.toFixed(3),
        coreEnergy.toFixed(4)
      ),
    });
  }

  return anomalies;
}
