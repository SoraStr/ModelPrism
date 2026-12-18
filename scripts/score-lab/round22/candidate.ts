// Frozen reference implementation of standard60-v11 (Route A+).
// Pure closed-form exact stratified permutation moments — zero diagonal bias,
// strictly equal cell weights (immune to 18+3 depth pooling), zero enumeration,
// zero access to candidate list, model names, vendors, or private reports.
import type { CellSummary } from "../../../src/core/types.js";
import { orthogonalDiagnostics, scoreOrthogonal } from "../round16/candidate.js";
import { tasks } from "../selection.js";

type Cells = Record<string, CellSummary>;
type RGB = readonly [number, number, number];
type Colors = readonly RGB[];
type Kernel = (a: RGB, b: RGB) => number;

const FORMAT_PAIRS: readonly (readonly [string, string])[] = ["favorite", "random", "warm"].flatMap(
  (t) => (["en", "zh"] as const).map((l) => [`hex_${t}|${l}`, `rgb_${t}|${l}`] as const),
);
const LANG_PAIRS: readonly (readonly [string, string])[] = tasks.map(
  (t) => [`${t}|en`, `${t}|zh`] as const,
);

const exactKernel: Kernel = (a, b) => (a[0] === b[0] && a[1] === b[1] && a[2] === b[2] ? 1 : 0);
const multiScaleKernel: Kernel = (a, b) => {
  const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  return 0.25 * ((sq === 0 ? 1 : 0) + Math.exp(-sq / 18) + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
};

/** Exact closed-form unbiased within-cell dispersion difference
 * d = k_XX(off-diag) - k_YY(off-diag) and its exact permutation variance
 * over all C(n+m, n) partitions (E_pi[d] = 0 identically for n,m >= 2). */
export function withinCellDispersionExactMoment(x: Colors, y: Colors, kernel: Kernel = multiScaleKernel) {
  const n = x.length;
  const m = y.length;
  if (n < 2 || m < 2) return null;
  const N = n + m;
  const pts = [...x, ...y];
  let sumXX = 0;
  let sumYY = 0;
  let S1 = 0;
  let S2 = 0;
  let S3 = 0;
  const rowSum = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const pi = pts[i];
    for (let j = i + 1; j < N; j++) {
      const v = kernel(pi, pts[j]);
      rowSum[i] += v;
      rowSum[j] += v;
      S1 += 2 * v;
      S2 += 2 * v * v;
      if (i < n && j < n) sumXX += 2 * v;
      else if (i >= n && j >= n) sumYY += 2 * v;
    }
  }
  for (let i = 0; i < N; i++) S3 += rowSum[i] * rowSum[i];
  const d = sumXX / (n * (n - 1)) - sumYY / (m * (m - 1));
  const E0 = (1 / (n * (n - 1)) + 1 / (m * (m - 1))) / (N * (N - 1));
  const E1 = ((n - 2) / (n * (n - 1)) + (m - 2) / (m * (m - 1))) / (N * (N - 1) * (N - 2));
  const E2 =
    (((n - 2) * (n - 3)) / (n * (n - 1)) + ((m - 2) * (m - 3)) / (m * (m - 1)) - 2) /
    (N * (N - 1) * (N - 2) * (N - 3));
  const variance = Math.max(0, 2 * E0 * S2 + 4 * E1 * (S3 - S2) + E2 * (S1 * S1 - 4 * S3 + 2 * S2));
  return { d, variance };
}

/** Exact closed-form stratified permutation moments for BOTH:
 * - cross-cell RKHS inner product dot = k(Xa,Xb) + k(Ya,Yb) - k(Xa,Yb) - k(Ya,Xb)
 * - cross-cell consistency shift delta = k(Xa,Xb) - k(Ya,Yb)
 * Strictly equal-weight across cells (independent of cell depth ratio). */
export function crossPairConsistencyExactMoment(
  xa: Colors,
  ya: Colors,
  xb: Colors,
  yb: Colors,
  kernel: Kernel,
) {
  const na = xa.length;
  const ma = ya.length;
  const nb = xb.length;
  const mb = yb.length;
  if (na < 2 || ma < 2 || nb < 2 || mb < 2) return null;
  const Na = na + ma;
  const Nb = nb + mb;
  const ptsA = [...xa, ...ya];
  const ptsB = [...xb, ...yb];
  const K = new Float64Array(Na * Nb);
  const rowMean = new Float64Array(Na);
  const colMean = new Float64Array(Nb);
  let grand = 0;
  let sumXX = 0;
  let sumYY = 0;
  let sumXY = 0;
  let sumYX = 0;
  for (let i = 0; i < Na; i++) {
    const pi = ptsA[i];
    for (let j = 0; j < Nb; j++) {
      const v = kernel(pi, ptsB[j]);
      K[i * Nb + j] = v;
      rowMean[i] += v;
      colMean[j] += v;
      grand += v;
      if (i < na && j < nb) sumXX += v;
      else if (i >= na && j >= nb) sumYY += v;
      else if (i < na && j >= nb) sumXY += v;
      else sumYX += v;
    }
  }
  const kXX = sumXX / (na * nb);
  const kYY = sumYY / (ma * mb);
  const dot = kXX + kYY - sumXY / (na * mb) - sumYX / (ma * nb);
  const delta = kXX - kYY;
  for (let i = 0; i < Na; i++) rowMean[i] /= Nb;
  for (let j = 0; j < Nb; j++) colMean[j] /= Na;
  grand /= Na * Nb;
  let alpha2 = 0;
  let beta2 = 0;
  let frob2 = 0;
  for (let i = 0; i < Na; i++) {
    const a = rowMean[i] - grand;
    alpha2 += a * a;
  }
  for (let j = 0; j < Nb; j++) {
    const b = colMean[j] - grand;
    beta2 += b * b;
  }
  for (let i = 0; i < Na; i++) {
    const rm = rowMean[i];
    for (let j = 0; j < Nb; j++) {
      const c = K[i * Nb + j] - rm - colMean[j] + grand;
      frob2 += c * c;
    }
  }
  const ca = Na / (na * ma * (Na - 1));
  const cb = Nb / (nb * mb * (Nb - 1));
  const varDot = Math.max(0, ca * cb * frob2);
  const coef = 1 / (na * nb) - 1 / (ma * mb);
  const varDelta = Math.max(
    0,
    ca * alpha2 +
      cb * beta2 +
      coef * coef * ((na * ma) / (Na * (Na - 1))) * ((nb * mb) / (Nb * (Nb - 1))) * frob2,
  );
  return { dot, varDot, delta, varDelta };
}

export function diagnose(q: Cells, r: Cells) {
  const base = orthogonalDiagnostics(q, r);
  if (base.paired < 16) {
    return {
      ...base,
      langDotZ: 0,
      fmtConsistZ: 0,
      langConsistZ: 0,
      dispZ: 0,
      structNormZ: 0,
    };
  }
  const pairedKeys = Object.keys(q)
    .sort()
    .filter((k) => q[k].rgb_arr.length >= 2 && (r[k]?.rgb_arr.length ?? 0) >= 2);
  const valid = new Set(pairedKeys);

  let sumD = 0;
  let varD = 0;
  for (const k of pairedKeys) {
    const w = withinCellDispersionExactMoment(q[k].rgb_arr, r[k].rgb_arr, multiScaleKernel)!;
    sumD += w.d;
    varD += w.variance;
  }

  let sumLangDot = 0;
  let varLangDot = 0;
  let sumLangDelta = 0;
  let varLangDelta = 0;
  for (const [a, b] of LANG_PAIRS) {
    if (!valid.has(a) || !valid.has(b)) continue;
    const cm = crossPairConsistencyExactMoment(
      q[a].rgb_arr,
      r[a].rgb_arr,
      q[b].rgb_arr,
      r[b].rgb_arr,
      multiScaleKernel,
    )!;
    sumLangDot += cm.dot;
    varLangDot += cm.varDot;
    const ce = crossPairConsistencyExactMoment(
      q[a].rgb_arr,
      r[a].rgb_arr,
      q[b].rgb_arr,
      r[b].rgb_arr,
      exactKernel,
    )!;
    sumLangDelta += ce.delta;
    varLangDelta += ce.varDelta;
  }

  let sumFmtDelta = 0;
  let varFmtDelta = 0;
  for (const [a, b] of FORMAT_PAIRS) {
    if (!valid.has(a) || !valid.has(b)) continue;
    const ce = crossPairConsistencyExactMoment(
      q[a].rgb_arr,
      r[a].rgb_arr,
      q[b].rgb_arr,
      r[b].rgb_arr,
      exactKernel,
    )!;
    sumFmtDelta += ce.delta;
    varFmtDelta += ce.varDelta;
  }

  const z = (s: number, v: number) => (v > 1e-12 ? s / Math.sqrt(v) : 0);
  const langDotZ = z(sumLangDot, varLangDot);
  const fmtConsistZ = Math.abs(z(sumFmtDelta, varFmtDelta));
  const langConsistZ = Math.abs(z(sumLangDelta, varLangDelta));
  const dispZ = Math.abs(z(sumD, varD));
  const structNormZ = Math.hypot(Math.max(0, langDotZ), fmtConsistZ, langConsistZ, dispZ);
  return {
    ...base,
    langDotZ,
    fmtConsistZ,
    langConsistZ,
    dispZ,
    structNormZ,
  };
}

export type Diagnostic = ReturnType<typeof diagnose>;

export function scoreCandidate(before: number, channel: number, d: Diagnostic) {
  const v5 = scoreOrthogonal(before, channel, d);
  if (d.paired < 16) return v5;
  const color = before + channel;
  const extra = Math.min(6, Math.max(0, color - 80), Math.max(0, Math.round(3 * (d.structNormZ - 2.6))));
  return Math.min(v5, before - extra);
}
