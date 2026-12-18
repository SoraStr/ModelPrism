import type { CellSummary } from "../../../src/core/index.js";

type RGB = readonly [number, number, number];
type Cells = Record<string, CellSummary>;

function fineKernel(a: RGB, b: RGB): number {
  const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  return 0.5 * (sq === 0 ? 1 : 0) + 0.5 * Math.exp(-sq / 18);
}

function multiScaleKernel(a: RGB, b: RGB): number {
  const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  return (
    0.25 *
    ((sq === 0 ? 1 : 0) +
      Math.exp(-sq / 18) +
      Math.exp(-sq / 450) +
      Math.exp(-sq / 4050))
  );
}

/** Exact unbiased within-cell MMD^2 U-statistic and exact permutation variance
 * over all C(n+m, n) partitions (doubly-centered kernel quadratic form). */
export function withinCellExactMoment(x: readonly RGB[], y: readonly RGB[]) {
  const n = x.length;
  const m = y.length;
  const N = n + m;
  if (n < 2 || m < 2) return null;
  const pts = [...x, ...y];
  let sumXX = 0;
  let sumYY = 0;
  let sumXY = 0;
  let S1 = 0;
  let S2 = 0;
  let S3 = 0;
  const rowSum = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const pi = pts[i];
    for (let j = i + 1; j < N; j++) {
      const v = fineKernel(pi, pts[j]);
      rowSum[i] += v;
      rowSum[j] += v;
      S1 += 2 * v;
      S2 += 2 * v * v;
      if (i < n && j < n) sumXX += 2 * v;
      else if (i >= n && j >= n) sumYY += 2 * v;
      else sumXY += v;
    }
  }
  for (let i = 0; i < N; i++) S3 += rowSum[i] * rowSum[i];
  const u = sumXX / (n * (n - 1)) + sumYY / (m * (m - 1)) - (2 * sumXY) / (n * m);
  const E2 = (1 / (n * (n - 1)) + 1 / (m * (m - 1)) + 2 / (n * m)) / (N * (N - 1));
  const bracket = S1 * S1 - 2 * (N - 1) * S3 + (N - 1) * (N - 2) * S2;
  const variance = Math.max(0, (2 * E2 * bracket) / ((N - 2) * (N - 3)));
  return { u, variance };
}

/** Exact cross-cell RKHS inner product <mu_a, mu_b> and its exact permutation variance
 * under independent within-cell relabeling: c_a * c_b * ||K_tilde^(a,b)||_F^2. */
export function crossCellPairExactMoment(
  xa: readonly RGB[],
  ya: readonly RGB[],
  xb: readonly RGB[],
  yb: readonly RGB[],
) {
  const na = xa.length;
  const ma = ya.length;
  const Na = na + ma;
  const nb = xb.length;
  const mb = yb.length;
  const Nb = nb + mb;
  if (na < 2 || ma < 2 || nb < 2 || mb < 2) return null;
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
      const v = multiScaleKernel(pi, ptsB[j]);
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
  const dot = sumXX / (na * nb) + sumYY / (ma * mb) - sumXY / (na * mb) - sumYX / (ma * nb);
  for (let i = 0; i < Na; i++) rowMean[i] /= Nb;
  for (let j = 0; j < Nb; j++) colMean[j] /= Na;
  grand /= Na * Nb;
  let frob2 = 0;
  for (let i = 0; i < Na; i++) {
    const rm = rowMean[i];
    for (let j = 0; j < Nb; j++) {
      const centered = K[i * Nb + j] - rm - colMean[j] + grand;
      frob2 += centered * centered;
    }
  }
  const ca = Na / (na * ma * (Na - 1));
  const cb = Nb / (nb * mb * (Nb - 1));
  return { dot, variance: Math.max(0, ca * cb * frob2) };
}

export interface OrthogonalDiagnostic {
  paired: number;
  withinZ: number;
  crossZ: number;
  normZ: number;
  ceiling: number;
}

export function orthogonalDiagnostics(query: Cells, reference: Cells): OrthogonalDiagnostic {
  const keys = Object.keys(query)
    .sort()
    .filter((k) => {
      const x = query[k]?.rgb_arr;
      const y = reference[k]?.rgb_arr;
      return Boolean(x && y && x.length >= 2 && y.length >= 2);
    });
  const paired = keys.length;
  const ceiling = paired < 12 ? 79 : paired < 16 ? 84 : 100;
  if (paired < 16) {
    return { paired, withinZ: 0, crossZ: 0, normZ: 0, ceiling };
  }
  let sumU = 0;
  let sumVarW = 0;
  for (const k of keys) {
    const w = withinCellExactMoment(query[k].rgb_arr, reference[k].rgb_arr)!;
    sumU += w.u;
    sumVarW += w.variance;
  }
  const withinZ = sumVarW > 1e-12 ? sumU / Math.sqrt(sumVarW) : 0;

  let sumDot = 0;
  let sumVarX = 0;
  for (let i = 0; i < keys.length; i++) {
    const xa = query[keys[i]].rgb_arr;
    const ya = reference[keys[i]].rgb_arr;
    for (let j = i + 1; j < keys.length; j++) {
      const c = crossCellPairExactMoment(xa, ya, query[keys[j]].rgb_arr, reference[keys[j]].rgb_arr)!;
      sumDot += c.dot;
      sumVarX += c.variance;
    }
  }
  const crossZ = sumVarX > 1e-12 ? sumDot / Math.sqrt(sumVarX) : 0;
  const normZ = Math.hypot(Math.max(0, withinZ), Math.max(0, crossZ));
  return { paired, withinZ, crossZ, normZ, ceiling };
}

export function scoreOrthogonal(before: number, channel: number, d: OrthogonalDiagnostic): number {
  if (d.paired < 16) return Math.min(before, d.ceiling - channel);
  if (d.normZ <= 1.5) return before;
  const floorRoom = Math.max(0, before + channel - 80);
  const raw = Math.round(3 * (d.normZ - 1.5));
  return before - Math.min(6, floorRoom, Math.max(0, raw));
}
