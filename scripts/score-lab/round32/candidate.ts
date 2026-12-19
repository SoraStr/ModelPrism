/**
 * Round 32 Frozen Candidate Reference Implementation: standard60-v16 (CandB_hi24 + C500_std + Besag-Clifford B_max=19,999)
 *
 * Keeps CandB_hi24 statistic 100% identical to Round 30/31, uses clean standard-alpha cuts
 * V16_CUTS_4000 = [500, 300, 200, 120, 60, 28] (p <= [0.125, 0.075, 0.050, 0.030, 0.015, 0.007]),
 * exact IEEE-754 binary64 round-to-nearest-even rational conversion, and exact Besag-Clifford (1991)
 * sequential Monte Carlo stopping at hStop = floor(B / 8) + 1 = 2500 with B_max = 19,999 (M = 20,000).
 * Uses the un-flattened reference evaluator to independently verify production's flat typed-array fast path!
 */
import type { CellSummary } from "../../../src/core/types.js";
import { standardScoreDeduction, standardScoreEvidence } from "../../../src/core/standardScore.js";

export const STANDARD_KEYS: readonly string[] = [
  "hex_calm",
  "hex_favorite",
  "hex_nature",
  "hex_night",
  "hex_ocean",
  "hex_random",
  "hex_warm",
  "rgb_favorite",
  "rgb_random",
  "rgb_warm",
]
  .flatMap((t) => [`${t}|en`, `${t}|zh`])
  .sort();

export const V16_CUTS_4000: readonly number[] = [500, 300, 200, 120, 60, 28];
export const V16_MAX_DEDUCTION = 6;
export const V16_PERMUTATIONS = 19999;
export const V16_EXACT_MAX_STATES = 3999;

const STANDARD_KEY_IDX = new Map(STANDARD_KEYS.map((k, i) => [k, i]));
const RAND_FLAGS = STANDARD_KEYS.map((k) => k.includes("_random|"));
const LANG_PAIRS: readonly (readonly [number, number])[] = [
  "hex_calm", "hex_favorite", "hex_nature", "hex_night", "hex_ocean",
  "hex_random", "hex_warm", "rgb_favorite", "rgb_random", "rgb_warm",
].map((t) => [STANDARD_KEY_IDX.get(`${t}|en`)!, STANDARD_KEY_IDX.get(`${t}|zh`)!] as const);
const FMT_PAIRS: readonly (readonly [number, number])[] = ["favorite", "random", "warm"].flatMap((kind) =>
  (["en", "zh"] as const).map(
    (lang) => [STANDARD_KEY_IDX.get(`hex_${kind}|${lang}`)!, STANDARD_KEY_IDX.get(`rgb_${kind}|${lang}`)!] as const,
  ),
);

type RGB = readonly [number, number, number];
const RGB_SCALE = 100.0 / 255.0;

function normZero(x: number): number { return x === 0 ? 0 : x; }
function finiteRgb(p: RGB): boolean { return Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]); }
function cmpRgb(a: RGB, b: RGB): number {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
  if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
  if (a[2] !== b[2]) return a[2] < b[2] ? -1 : 1;
  return 0;
}
function bigComb(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  k = Math.min(k, n - k);
  let r = 1n;
  for (let i = 1; i <= k; i++) r = (r * BigInt(n - k + i)) / BigInt(i);
  return r;
}
function bigGcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a, y = b < 0n ? -b : b;
  while (y !== 0n) { const t = x % y; x = y; y = t; }
  return x === 0n ? 1n : x;
}
export function bigRatioExact(num: bigint, den: bigint): number {
  if (den <= 0n) return 1;
  if (num >= den) return 1;
  if (num <= 0n) return 0;
  const bNum = num.toString(2).length;
  const bDen = den.toString(2).length;
  let e = bNum - bDen;
  if ((num << BigInt(-e)) < den) e -= 1;
  if (e < -1075) return 0;
  const pShift = e >= -1022 ? 52 - e : 1074;
  const scaled = num << BigInt(pShift);
  let q = scaled / den;
  const rem = scaled % den;
  const twiceRem = rem << 1n;
  if (twiceRem > den || (twiceRem === den && (q & 1n) === 1n)) q += 1n;
  let val = Number(q);
  let remShift = pShift;
  while (remShift > 1022) { val *= 2 ** -1022; remShift -= 1022; }
  return val * 2 ** -remShift;
}
function canonicalWideExcess(x: readonly RGB[], y: readonly RGB[]): number {
  const mapX = new Map<string, { c: RGB; n: number }>();
  const mapY = new Map<string, { c: RGB; n: number }>();
  for (let i = 0; i < x.length; i++) { const p = x[i], k = `${p[0]},${p[1]},${p[2]}`, cur = mapX.get(k); if (cur) cur.n++; else mapX.set(k, { c: p, n: 1 }); }
  for (let j = 0; j < y.length; j++) { const p = y[j], k = `${p[0]},${p[1]},${p[2]}`, cur = mapY.get(k); if (cur) cur.n++; else mapY.set(k, { c: p, n: 1 }); }
  const ux = Array.from(mapX.values()).sort((a, b) => cmpRgb(a.c, b.c));
  const uy = Array.from(mapY.values()).sort((a, b) => cmpRgb(a.c, b.c));
  let swap = ux.length > uy.length;
  if (ux.length === uy.length) {
    for (let i = 0; i < ux.length; i++) {
      const cmp = cmpRgb(ux[i].c, uy[i].c);
      if (cmp !== 0) { swap = cmp > 0; break; }
      if (ux[i].n !== uy[i].n) { swap = ux[i].n > uy[i].n; break; }
    }
  }
  const A = swap ? uy : ux, B = swap ? ux : uy;
  let wide = 0;
  for (let i = 0; i < A.length; i++) {
    const a = A[i];
    for (let j = 0; j < B.length; j++) {
      const b = B[j];
      const sq = (a.c[0] - b.c[0]) ** 2 + (a.c[1] - b.c[1]) ** 2 + (a.c[2] - b.c[2]) ** 2;
      wide += a.n * b.n * (sq === 0 ? 1 : Math.exp(-sq / 4050));
    }
  }
  return Math.max(0, 0.8 - wide / (x.length * y.length));
}
function countComps(t: Int32Array, n: number, limit: number): number {
  if (t.length <= 1) return 1;
  let dp = new Int32Array(n + 1);
  dp[0] = 1;
  for (let k = 0; k < t.length; k++) {
    const tk = t[k], nx = new Int32Array(n + 1);
    for (let s = 0; s <= n; s++) {
      const v = dp[s];
      if (!v) continue;
      const ma = Math.min(tk, n - s);
      for (let a = 0; a <= ma; a++) { nx[s + a] += v; if (nx[s + a] > limit) nx[s + a] = limit + 1; }
    }
    dp = nx;
  }
  return dp[n];
}
function enumStates(t: Int32Array, n: number, obsCounts: Int32Array) {
  const K = t.length, states: Array<{ sortedIds: Int32Array; ways: bigint }> = [];
  const cur = new Int32Array(K), rem = new Int32Array(K + 1);
  for (let k = K - 1; k >= 0; k--) rem[k] = rem[k + 1] + t[k];
  let obsIdx = -1;
  const push = (ways: bigint) => {
    const sortedIds = new Int32Array(n);
    let pos = 0, isObs = true;
    for (let u = 0; u < K; u++) { if (cur[u] !== obsCounts[u]) isObs = false; for (let r = 0; r < cur[u]; r++) sortedIds[pos++] = u; }
    if (isObs) obsIdx = states.length;
    states.push({ sortedIds, ways });
  };
  const dfs = (k: number, left: number, ways: bigint) => {
    if (k === K - 1) { if (left <= t[k]) { cur[k] = left; push(ways * bigComb(t[k], left)); } return; }
    const lo = Math.max(0, left - rem[k + 1]), hi = Math.min(t[k], left);
    for (let x = lo; x <= hi; x++) { cur[k] = x; dfs(k + 1, left - x, ways * bigComb(t[k], x)); }
  };
  dfs(0, n, 1n);
  return { states, obsIdx };
}
function mkRng(seedInit: number) {
  let sm = (seedInit >>> 0) || 1;
  const sp = () => {
    sm = (sm + 0x9e3779b9) >>> 0;
    let z = sm;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  let s0 = sp(), s1 = sp(), s2 = sp(), s3 = sp();
  const nextU32 = () => {
    const t = Math.imul(s1, 5) >>> 0;
    const res = Math.imul(((t << 7) | (t >>> 25)) >>> 0, 9) >>> 0;
    const u = (s1 << 9) >>> 0;
    s2 ^= s0; s3 ^= s1; s1 ^= s2; s0 ^= s3; s2 ^= u;
    s3 = ((s3 << 11) | (s3 >>> 21)) >>> 0;
    return res >>> 0;
  };
  return (bound: number) => {
    const thr = (0x100000000 - bound) % bound;
    while (true) { const r = nextU32(); if (r >= thr) return r % bound; }
  };
}
function sortSmall(arr: Int32Array, len: number): void {
  if (len === 3) {
    let a = arr[0], b = arr[1], c = arr[2];
    if (a > b) { const t = a; a = b; b = t; }
    if (b > c) { const t = b; b = c; c = t; }
    if (a > b) { const t = a; a = b; b = t; }
    arr[0] = a; arr[1] = b; arr[2] = c;
    return;
  }
  if (len === 2) { if (arr[0] > arr[1]) { const t = arr[0]; arr[0] = arr[1]; arr[1] = t; } return; }
  for (let i = 1; i < len; i++) { const v = arr[i]; let j = i - 1; while (j >= 0 && arr[j] > v) { arr[j + 1] = arr[j]; j--; } arr[j + 1] = v; }
}

const MAX_D2 = 3 * 255 * 255;
const MS_LUT = new Float64Array(MAX_D2 + 1);
const MSM1_LUT = new Float64Array(MAX_D2 + 1);
const FM1_LUT = new Float64Array(MAX_D2 + 1);
MS_LUT[0] = 1;
const SCALE2 = RGB_SCALE * RGB_SCALE;
for (let d2 = 1; d2 <= MAX_D2; d2++) {
  const sq = d2 * SCALE2;
  const e1 = sq < 700 ? Math.exp(-sq / 18) : 0;
  MS_LUT[d2] = 0.25 * (e1 + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
  const em1 = sq < 700 ? Math.expm1(-sq / 18) : -1;
  MSM1_LUT[d2] = 0.25 * (-1 + em1 + Math.expm1(-sq / 450) + Math.expm1(-sq / 4050));
  FM1_LUT[d2] = -0.5 + 0.5 * em1;
}
function tryLat(p: RGB): [number, number, number] | null {
  const r = Math.round(p[0] / RGB_SCALE), g = Math.round(p[1] / RGB_SCALE), b = Math.round(p[2] / RGB_SCALE);
  if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) return null;
  if (Math.abs(p[0] - r * RGB_SCALE) <= 1e-12 && Math.abs(p[1] - g * RGB_SCALE) <= 1e-12 && Math.abs(p[2] - b * RGB_SCALE) <= 1e-12) return [r, g, b];
  return null;
}

const comb3Map = new Map<number, { count: number; a: Uint8Array; b: Uint8Array; c: Uint8Array }>();
const comb2Map = new Map<number, { count: number; a: Uint8Array; b: Uint8Array }>();
function getC3(N: number) {
  if (N > 60) return null;
  let t = comb3Map.get(N);
  if (t) return t;
  const count = (N * (N - 1) * (N - 2)) / 6, a = new Uint8Array(count), b = new Uint8Array(count), c = new Uint8Array(count);
  let idx = 0;
  for (let i = 0; i < N - 2; i++) for (let j = i + 1; j < N - 1; j++) for (let k = j + 1; k < N; k++) { a[idx] = i; b[idx] = j; c[idx] = k; idx++; }
  t = { count, a, b, c };
  comb3Map.set(N, t);
  return t;
}
function getC2(N: number) {
  if (N > 250) return null;
  let t = comb2Map.get(N);
  if (t) return t;
  const count = (N * (N - 1)) / 2, a = new Uint8Array(count), b = new Uint8Array(count);
  let idx = 0;
  for (let i = 0; i < N - 1; i++) for (let j = i + 1; j < N; j++) { a[idx] = i; b[idx] = j; idx++; }
  t = { count, a, b };
  comb2Map.set(N, t);
  return t;
}

export interface V16Diagnosis {
  pairedCells: number;
  meanExcess: number;
  ceiling: number;
  reason: "coverage" | "color" | "exact";
  method: "exact-histogram" | "mc-stratified";
  seed: number | null;
  permutations: number;
  pNumerator: string;
  pDenominator: string;
  omnibusP: number;
  statScore: number;
  withinZ: number;
  crossZ: number;
  dispZ: number;
  dispRandZ: number;
  pairNormZ: number;
}

export interface Raw7AndSd {
  raw: { sW: number; sX: number; sD: number; sDR: number; sLD: number; sLC: number; sFC: number };
  sd: { sdW: number; sdX: number; sdD: number; sdDR: number; sdLD: number; sdLC: number; sdFC: number };
}

export function nominalDeductionC500Std(pNumerator: string, pDenominator: string): number {
  const num = BigInt(pNumerator), den = BigInt(pDenominator);
  if (den <= 0n) return 0;
  const lhs = 4000n * num;
  let d = 0;
  for (let i = 0; i < V16_CUTS_4000.length; i++) { if (lhs <= BigInt(V16_CUTS_4000[i]) * den) d++; else break; }
  return d;
}

export function scoreCandidate(before: number, channel: number, diag: V16Diagnosis): number {
  const capped = diag.ceiling < 100 ? Math.min(before, diag.ceiling - channel) : before;
  if (diag.pairedCells < 16) return capped;
  const nom = nominalDeductionC500Std(diag.pNumerator, diag.pDenominator);
  const ded = Math.min(V16_MAX_DEDUCTION, nom, Math.max(0, capped + channel - 80));
  return capped - ded;
}

function statFn(zW: number, zX: number, zD: number, zDR: number, zLD: number, zLC: number, zFC: number): number {
  const wPos = zW > 0 ? zW : 0;
  const xPos = zX > 0 ? zX : 0;
  const dEx = Math.abs(zD) - 2.4;
  const hD = dEx > 0 ? 2.5 * dEx : 0;
  const drEx = Math.abs(zDR) - 2.55;
  const hR = drEx > 0 ? 1.35 * drEx : 0;
  const pair = Math.hypot(zLD > 0 ? zLD : 0, Math.abs(zFC), Math.abs(zLC));
  const pEx = pair - 3.0;
  const hP = pEx > 0 ? 1.8 * pEx : 0;
  return Math.hypot(wPos, xPos, hD, hR, hP);
}

/** Exact float-order-matched frozen candidate implementation for bit-for-bit Round 31 parity. */
export function diagnose(
  qIn: Record<string, CellSummary>,
  rIn: Record<string, CellSummary>,
  options?: { seed?: number; permutations?: number; captureRaw7?: (out: Raw7AndSd) => void },
): V16Diagnosis {
  const rawActive: Array<{ stdIdx: number; x: RGB[]; y: RGB[] }> = [];
  for (let si = 0; si < STANDARD_KEYS.length; si++) {
    const key = STANDARD_KEYS[si];
    const xr = qIn[key]?.rgb_arr, yr = rIn[key]?.rgb_arr;
    if (!xr || !yr) continue;
    const x: RGB[] = [], y: RGB[] = [];
    for (let i = 0; i < xr.length; i++) if (finiteRgb(xr[i])) x.push([normZero(xr[i][0]), normZero(xr[i][1]), normZero(xr[i][2])]);
    for (let j = 0; j < yr.length; j++) if (finiteRgb(yr[j])) y.push([normZero(yr[j][0]), normZero(yr[j][1]), normZero(yr[j][2])]);
    if (x.length >= 2 && y.length >= 2) rawActive.push({ stdIdx: si, x, y });
  }
  const M = rawActive.length;
  const ceiling = M < 12 ? 79 : M < 16 ? 84 : 100;
  if (M < 16) {
    let ex = 0;
    for (let c = 0; c < M; c++) ex += canonicalWideExcess(rawActive[c].x, rawActive[c].y);
    return { pairedCells: M, meanExcess: M > 0 ? ex / M : 0, ceiling, reason: "coverage", method: "exact-histogram", seed: null, permutations: 0, pNumerator: "1", pDenominator: "1", omnibusP: 1, statScore: 0, withinZ: 0, crossZ: 0, dispZ: 0, dispRandZ: 0, pairNormZ: 0 };
  }
  let sumQ = 0, sumR = 0;
  for (let c = 0; c < M; c++) { sumQ += rawActive[c].x.length; sumR += rawActive[c].y.length; }
  let swap = false;
  if (sumQ !== sumR) swap = sumQ > sumR;
  else {
    let dc = 0;
    for (let c = 0; c < M; c++) if (rawActive[c].x.length !== rawActive[c].y.length) { dc = rawActive[c].x.length > rawActive[c].y.length ? 1 : -1; break; }
    if (dc !== 0) swap = dc > 0;
    else {
      for (let c = 0; c < M; c++) {
        const sx = [...rawActive[c].x].sort(cmpRgb), sy = [...rawActive[c].y].sort(cmpRgb);
        let cmp = 0;
        for (let i = 0; i < sx.length; i++) { cmp = cmpRgb(sx[i], sy[i]); if (cmp !== 0) break; }
        if (cmp !== 0) { swap = cmp > 0; break; }
      }
    }
  }
  if (swap) for (let c = 0; c < M; c++) { const t = rawActive[c].x; rawActive[c].x = rawActive[c].y; rawActive[c].y = t; }

  const cMap = new Map<string, RGB>();
  for (let c = 0; c < M; c++) {
    for (const p of rawActive[c].x) { const k = `${p[0]},${p[1]},${p[2]}`; if (!cMap.has(k)) cMap.set(k, p); }
    for (const p of rawActive[c].y) { const k = `${p[0]},${p[1]},${p[2]}`; if (!cMap.has(k)) cMap.set(k, p); }
  }
  const gCols = Array.from(cMap.values()).sort(cmpRgb);
  const gId = new Map<string, number>();
  const gLat = gCols.map((p, i) => { gId.set(`${p[0]},${p[1]},${p[2]}`, i); return tryLat(p); });
  const getMs = (a: number, b: number) => {
    if (a === b) return 1;
    const la = gLat[a], lb = gLat[b];
    if (la && lb) { const dr = la[0] - lb[0], dg = la[1] - lb[1], db = la[2] - lb[2]; return MS_LUT[dr * dr + dg * dg + db * db]; }
    const x = gCols[a], y = gCols[b], sq = (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
    return 0.25 * (Math.exp(-sq / 18) + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
  };
  const getMsM1 = (a: number, b: number) => {
    if (a === b) return 0;
    const la = gLat[a], lb = gLat[b];
    if (la && lb) { const dr = la[0] - lb[0], dg = la[1] - lb[1], db = la[2] - lb[2]; return MSM1_LUT[dr * dr + dg * dg + db * db]; }
    const x = gCols[a], y = gCols[b], sq = (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
    const em1 = sq < 700 ? Math.expm1(-sq / 18) : -1;
    return 0.25 * (-1 + em1 + Math.expm1(-sq / 450) + Math.expm1(-sq / 4050));
  };
  const getFM1 = (a: number, b: number) => {
    if (a === b) return 0;
    const la = gLat[a], lb = gLat[b];
    if (la && lb) { const dr = la[0] - lb[0], dg = la[1] - lb[1], db = la[2] - lb[2]; return FM1_LUT[dr * dr + dg * dg + db * db]; }
    const x = gCols[a], y = gCols[b], sq = (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
    const em1 = sq < 700 ? Math.expm1(-sq / 18) : -1;
    return -0.5 + 0.5 * em1;
  };

  let sumEx = 0, sVW = 0, sVD = 0, sVDR = 0, exStates = 1;
  const s2a = new Int32Array(20).fill(-1);
  const nc: number[] = [];
  const cells: any[] = [];
  for (let c = 0; c < M; c++) {
    const rc = rawActive[c];
    s2a[rc.stdIdx] = c;
    const n = rc.x.length, m = rc.y.length, N = n + m, s = N / (n * m), isRand = RAND_FLAGS[rc.stdIdx];
    const qm = new Map<number, number>(), rm = new Map<number, number>(), us = new Set<number>();
    for (let i = 0; i < n; i++) { const g = gId.get(`${rc.x[i][0]},${rc.x[i][1]},${rc.x[i][2]}`)!; qm.set(g, (qm.get(g) ?? 0) + 1); us.add(g); }
    for (let j = 0; j < m; j++) { const g = gId.get(`${rc.y[j][0]},${rc.y[j][1]},${rc.y[j][2]}`)!; rm.set(g, (rm.get(g) ?? 0) + 1); us.add(g); }
    const lGids = Int32Array.from(Array.from(us).sort((a, b) => a - b));
    const Uc = lGids.length, t = new Int32Array(Uc), obsC = new Int32Array(Uc), rC = new Int32Array(Uc);
    const obsS = new Int32Array(n), poolL = new Int32Array(N);
    let op = 0, pp = 0, anchor = 0, ac = -1;
    for (let u = 0; u < Uc; u++) {
      const g = lGids[u], qc = qm.get(g) ?? 0, rn = rm.get(g) ?? 0, tot = qc + rn;
      obsC[u] = qc; rC[u] = rn; t[u] = tot;
      if (tot > ac) { ac = tot; anchor = u; }
      for (let k = 0; k < qc; k++) obsS[op++] = u;
      for (let k = 0; k < tot; k++) poolL[pp++] = u;
    }
    let wS = 0;
    for (let u = 0; u < Uc; u++) {
      const qc = obsC[u]; if (qc === 0) continue;
      const gu = lGids[u], cu = gCols[gu];
      for (let v = 0; v < Uc; v++) {
        const rn = rC[v]; if (rn === 0) continue;
        const gv = lGids[v];
        if (gu === gv) wS += qc * rn;
        else { const cv = gCols[gv]; const sq = (cu[0] - cv[0]) ** 2 + (cu[1] - cv[1]) ** 2 + (cu[2] - cv[2]) ** 2; wS += qc * rn * Math.exp(-sq / 4050); }
      }
    }
    sumEx += Math.max(0, 0.8 - wS / (n * m));
    const isConst = Uc === 1;
    const eFS = new Float64Array(Uc * Uc), rMS = new Float64Array(Uc), eMS = new Float64Array(Uc * Uc);
    const cW = 2 * (1 / (n * (n - 1)) + 1 / (m * (m - 1)) + 2 / (n * m)), cDL = 2 * s, cDF = 2 * (1 / (n * (n - 1)) - 1 / (m * (m - 1))), hQD = n !== m;
    if (!isConst) {
      nc.push(c);
      if (exStates <= V16_EXACT_MAX_STATES) {
        const cs = countComps(t, n, V16_EXACT_MAX_STATES + 1);
        exStates = exStates * cs > V16_EXACT_MAX_STATES ? V16_EXACT_MAX_STATES + 1 : exStates * cs;
      }
      const kf = new Float64Array(Uc * Uc), km = new Float64Array(Uc * Uc), rf = new Float64Array(Uc), rmm = new Float64Array(Uc);
      for (let u = 0; u < Uc; u++) for (let v = u + 1; v < Uc; v++) {
        const vf = getFM1(lGids[u], lGids[v]), vm = getMsM1(lGids[u], lGids[v]);
        kf[u * Uc + v] = kf[v * Uc + u] = vf; km[u * Uc + v] = km[v * Uc + u] = vm;
        rf[u] += t[v] * vf; rf[v] += t[u] * vf; rmm[u] += t[v] * vm; rmm[v] += t[u] * vm;
      }
      let srf = 0, srm = 0;
      for (let u = 0; u < Uc; u++) { srf += t[u] * rf[u]; srm += t[u] * rmm[u]; }
      const gF = srf / (N * (N - 1)), gM = srm / (N * (N - 1));
      const rF = new Float64Array(Uc), rM = new Float64Array(Uc);
      for (let u = 0; u < Uc; u++) { rF[u] = (rf[u] - (N - 1) * gF) / (N - 2); rM[u] = (rmm[u] - (N - 1) * gM) / (N - 2); rMS[u] = cDL * rM[u]; }
      let sF2 = 0, sM2 = 0, sRL2 = 0;
      for (let u = 0; u < Uc; u++) {
        sRL2 += t[u] * rM[u] * rM[u];
        const eFuu = -gF - 2 * rF[u], eMuu = -gM - 2 * rM[u];
        eFS[u * Uc + u] = cW * eFuu; eMS[u * Uc + u] = cDF * eMuu;
        const dp = t[u] * (t[u] - 1) * 0.5;
        sF2 += dp * eFuu * eFuu; sM2 += dp * eMuu * eMuu;
        for (let v = u + 1; v < Uc; v++) {
          const eFuv = kf[u * Uc + v] - gF - rF[u] - rF[v], eMuv = km[u * Uc + v] - gM - rM[u] - rM[v];
          eFS[u * Uc + v] = eFS[v * Uc + u] = cW * eFuv; eMS[u * Uc + v] = eMS[v * Uc + u] = cDF * eMuv;
          const off = t[u] * t[v];
          sF2 += off * eFuv * eFuv; sM2 += off * eMuv * eMuv;
        }
      }
      const vFC = (n * (n - 1) * m * (m - 1)) / (N * (N - 1) * (N - 2) * (N - 3)), vLC = (n * m) / (N * (N - 1));
      sVW += cW * cW * vFC * sF2;
      const vD = cDL * cDL * vLC * sRL2 + (hQD ? cDF * cDF * vFC * sM2 : 0);
      sVD += vD; if (isRand) sVDR += vD;
    }
    cells.push({ n, m, N, s, isRand, isConst, Uc, lGids, t, obsC, obsS, poolL, anchor, eFS, rMS, eMS, hQD, c3: n === 3 ? getC3(N) : null, c2: n === 2 ? getC2(N) : null });
  }
  const meanExcess = sumEx / M;
  if (nc.length === 0) return { pairedCells: M, meanExcess, ceiling, reason: "color", method: "exact-histogram", seed: null, permutations: 1, pNumerator: "1", pDenominator: "1", omnibusP: 1, statScore: 0, withinZ: 0, crossZ: 0, dispZ: 0, dispRandZ: 0, pairNormZ: 0 };

  const lpSet = new Set<number>();
  for (const [sa, sb] of LANG_PAIRS) { const ai = s2a[sa], bi = s2a[sb]; if (ai >= 0 && bi >= 0) lpSet.add(Math.min(ai, bi) * 32 + Math.max(ai, bi)); }
  let sVX = 0, sVLD = 0;
  const blocks: Array<{ a: number; b: number; Ub: number; isLP: boolean; S: Float64Array }> = [];
  for (let ia = 0; ia < nc.length; ia++) {
    const a = nc[ia], ca = cells[a], Ua = ca.Uc, ga0 = ca.lGids[ca.anchor];
    for (let ib = ia + 1; ib < nc.length; ib++) {
      const b = nc[ib], cb = cells[b], Ub = cb.Uc, gb0 = cb.lGids[cb.anchor];
      const k00 = getMs(ga0, gb0), kA = new Float64Array(Ua), kB = new Float64Array(Ub);
      for (let u = 0; u < Ua; u++) kA[u] = getMs(ca.lGids[u], gb0);
      for (let v = 0; v < Ub; v++) kB[v] = getMs(ga0, cb.lGids[v]);
      const Kp = new Float64Array(Ua * Ub), rM = new Float64Array(Ua), cM = new Float64Array(Ub);
      for (let u = 0; u < Ua; u++) {
        let rs = 0;
        for (let v = 0; v < Ub; v++) { const val = getMs(ca.lGids[u], cb.lGids[v]) - kA[u] - (kB[v] - k00); Kp[u * Ub + v] = val; rs += cb.t[v] * val; cM[v] += ca.t[u] * val; }
        rM[u] = rs / cb.N;
      }
      let gr = 0;
      for (let u = 0; u < Ua; u++) gr += ca.t[u] * rM[u];
      gr /= ca.N;
      for (let v = 0; v < Ub; v++) cM[v] /= ca.N;
      const S = new Float64Array(Ua * Ub), sp = ca.s * cb.s;
      let f2 = 0;
      for (let u = 0; u < Ua; u++) for (let v = 0; v < Ub; v++) { const cv = Kp[u * Ub + v] - rM[u] - cM[v] + gr; S[u * Ub + v] = sp * cv; f2 += ca.t[u] * cb.t[v] * cv * cv; }
      const vd = (sp / ((ca.N - 1) * (cb.N - 1))) * f2, isLP = lpSet.has(a * 32 + b);
      sVX += vd; if (isLP) sVLD += vd;
      blocks.push({ a, b, Ub, isLP, S });
    }
  }
  const mkCons = (a: number, b: number) => {
    const ca = cells[a], cb = cells[b];
    if (ca.isConst && cb.isConst) return null;
    const Ua = ca.Uc, Ub = cb.Uc, mA = new Int32Array(Ua).fill(-1), mB = new Int32Array(Ub).fill(-1);
    let iu = 0, iv = 0;
    while (iu < Ua && iv < Ub) { if (ca.lGids[iu] === cb.lGids[iv]) { mA[iu] = iv; mB[iv] = iu; iu++; iv++; } else if (ca.lGids[iu] < cb.lGids[iv]) iu++; else iv++; }
    let km = 0;
    for (let u = 0; u < Ua; u++) if (mA[u] >= 0) km += (ca.t[u] / ca.N) * (cb.t[mA[u]] / cb.N);
    const al = new Float64Array(Ua), be = new Float64Array(Ub), sA = new Float64Array(Ua), sB = new Float64Array(Ub);
    let a2 = 0, b2 = 0;
    for (let u = 0; u < Ua; u++) { al[u] = (mA[u] >= 0 ? cb.t[mA[u]] / cb.N : 0) - km; sA[u] = ca.s * al[u]; a2 += ca.t[u] * al[u] * al[u]; }
    for (let v = 0; v < Ub; v++) { be[v] = (mB[v] >= 0 ? ca.t[mB[v]] / ca.N : 0) - km; sB[v] = cb.s * be[v]; b2 += cb.t[v] * be[v] * be[v]; }
    const cf = 1 / (ca.n * cb.n) - 1 / (ca.m * cb.m), hq = cf !== 0 && !ca.isConst && !cb.isConst;
    let qC: Float64Array | null = null, f2 = 0;
    if (hq) { qC = new Float64Array(Ua * Ub); for (let u = 0; u < Ua; u++) for (let v = 0; v < Ub; v++) { const cv = (mA[u] === v ? 1 : 0) - km - al[u] - be[v]; qC[u * Ub + v] = cf * cv; f2 += ca.t[u] * cb.t[v] * cv * cv; } }
    const cA = ca.N / (ca.n * ca.m * (ca.N - 1)), cB = cb.N / (cb.n * cb.m * (cb.N - 1)), vA = (ca.n * ca.m) / (ca.N * (ca.N - 1)), vB = (cb.n * cb.m) / (cb.N * (cb.N - 1));
    const vDel = cA * a2 + cB * b2 + (hq ? cf * cf * vA * vB * f2 : 0);
    return vDel > 0 ? { pair: { a, b, Ub, sA, sB, hq, qC }, vDel } : null;
  };
  let sVLC = 0, sVFC = 0;
  const lcP: any[] = [], fcP: any[] = [];
  for (const [sa, sb] of LANG_PAIRS) { const ai = s2a[sa], bi = s2a[sb]; if (ai >= 0 && bi >= 0) { const x = mkCons(ai, bi); if (x) { lcP.push(x.pair); sVLC += x.vDel; } } }
  for (const [sa, sb] of FMT_PAIRS) { const ai = s2a[sa], bi = s2a[sb]; if (ai >= 0 && bi >= 0) { const x = mkCons(ai, bi); if (x) { fcP.push(x.pair); sVFC += x.vDel; } } }
  const sdW = sVW > 1e-18 ? Math.sqrt(sVW) : 0, sdX = sVX > 1e-18 ? Math.sqrt(sVX) : 0, sdD = sVD > 1e-18 ? Math.sqrt(sVD) : 0;
  const sdDR = sVDR > 1e-18 ? Math.sqrt(sVDR) : 0, sdLD = sVLD > 1e-18 ? Math.sqrt(sVLD) : 0, sdLC = sVLC > 1e-18 ? Math.sqrt(sVLC) : 0, sdFC = sVFC > 1e-18 ? Math.sqrt(sVFC) : 0;

  // Match production's exact n===3 / n===2 accumulation order for bit-for-bit full-evidence parity!
  const evalAll = (pk: Int32Array[]) => {
    let sW = 0, sD = 0, sDR = 0;
    for (let k = 0; k < nc.length; k++) {
      const c = nc[k], ce = cells[c], p = pk[c], n = ce.n, Uc = ce.Uc, eF = ce.eFS, rM = ce.rMS;
      let lm = 0, ff = 0;
      if (n === 3) {
        const p0 = p[0], p1 = p[1], p2 = p[2];
        lm = rM[p0] + rM[p1] + rM[p2];
        ff = eF[p0 * Uc + p1] + eF[p0 * Uc + p2] + eF[p1 * Uc + p2];
        if (ce.hQD) lm += ce.eMS[p0 * Uc + p1] + ce.eMS[p0 * Uc + p2] + ce.eMS[p1 * Uc + p2];
      } else if (n === 2) {
        const p0 = p[0], p1 = p[1];
        lm = rM[p0] + rM[p1];
        ff = eF[p0 * Uc + p1];
        if (ce.hQD) lm += ce.eMS[p0 * Uc + p1];
      } else {
        for (let i = 0; i < n; i++) { lm += rM[p[i]]; const ro = p[i] * Uc; for (let j = i + 1; j < n; j++) { ff += eF[ro + p[j]]; if (ce.hQD) lm += ce.eMS[ro + p[j]]; } }
      }
      sW += ff; sD += lm; if (ce.isRand) sDR += lm;
    }
    let sX = 0, sLD = 0;
    for (let k = 0; k < blocks.length; k++) {
      const b = blocks[k], pa = pk[b.a], pb = pk[b.b], na = pa.length, nb = pb.length, Ub = b.Ub, S = b.S;
      let d = 0;
      if (na === 3 && nb === 3) {
        const b0 = pb[0], b1 = pb[1], b2 = pb[2], r0 = pa[0] * Ub, r1 = pa[1] * Ub, r2 = pa[2] * Ub;
        d = S[r0 + b0] + S[r0 + b1] + S[r0 + b2] + S[r1 + b0] + S[r1 + b1] + S[r1 + b2] + S[r2 + b0] + S[r2 + b1] + S[r2 + b2];
      } else {
        for (let i = 0; i < na; i++) { const ro = pa[i] * Ub; for (let j = 0; j < nb; j++) d += S[ro + pb[j]]; }
      }
      sX += d; if (b.isLP) sLD += d;
    }
    let sLC = 0;
    for (let k = 0; k < lcP.length; k++) {
      const cp = lcP[k], pa = pk[cp.a], pb = pk[cp.b]; let v = 0;
      for (let i = 0; i < pa.length; i++) v += cp.sA[pa[i]];
      for (let j = 0; j < pb.length; j++) v += cp.sB[pb[j]];
      if (cp.hq) for (let i = 0; i < pa.length; i++) { const ro = pa[i] * cp.Ub; for (let j = 0; j < pb.length; j++) v += cp.qC[ro + pb[j]]; }
      sLC += v;
    }
    let sFC = 0;
    for (let k = 0; k < fcP.length; k++) {
      const cp = fcP[k], pa = pk[cp.a], pb = pk[cp.b]; let v = 0;
      for (let i = 0; i < pa.length; i++) v += cp.sA[pa[i]];
      for (let j = 0; j < pb.length; j++) v += cp.sB[pb[j]];
      if (cp.hq) for (let i = 0; i < pa.length; i++) { const ro = pa[i] * cp.Ub; for (let j = 0; j < pb.length; j++) v += cp.qC[ro + pb[j]]; }
      sFC += v;
    }
    const zW = sdW > 0 ? sW / sdW : 0, zX = sdX > 0 ? sX / sdX : 0, zD = sdD > 0 ? sD / sdD : 0, zDR = sdDR > 0 ? sDR / sdDR : 0;
    const zLD = sdLD > 0 ? sLD / sdLD : 0, zLC = sdLC > 0 ? sLC / sdLC : 0, zFC = sdFC > 0 ? sFC / sdFC : 0;
    return { sW, sX, sD, sDR, sLD, sLC, sFC, zW, zX, zD, zDR, pairNormZ: Math.hypot(zLD > 0 ? zLD : 0, Math.abs(zFC), Math.abs(zLC)), stat: statFn(zW, zX, zD, zDR, zLD, zLC, zFC) };
  };

  const obs = evalAll(cells.map((c) => c.obsS));
  if (options?.captureRaw7) {
    options.captureRaw7({
      raw: { sW: obs.sW, sX: obs.sX, sD: obs.sD, sDR: obs.sDR, sLD: obs.sLD, sLC: obs.sLC, sFC: obs.sFC },
      sd: { sdW, sdX, sdD, sdDR, sdLD, sdLC, sdFC },
    });
  }
  const obsT = obs.stat;
  const reason: "exact" | "color" = obs.zW >= obs.zX ? "exact" : "color";
  if (exStates <= V16_EXACT_MAX_STATES) {
    const ncSt = nc.map((c) => enumStates(cells[c].t, cells[c].n, cells[c].obsC));
    let expW = 1n, cW = 1n;
    for (let c = 0; c < M; c++) { const w = bigComb(cells[c].N, cells[c].n); expW *= w; if (cells[c].isConst) cW *= w; }
    const curPk = cells.map((c) => c.obsS);
    let totW = 0n, geW = 0n, found = false, obsW = 0n;
    const dfs = (idx: number, wA: bigint, isO: boolean) => {
      if (idx === nc.length) {
        totW += wA;
        if (isO) { found = true; obsW = wA; geW += wA; return; }
        if (evalAll(curPk).stat >= obsT - 1e-12) geW += wA;
        return;
      }
      const c = nc[idx], st = ncSt[idx];
      for (let s = 0; s < st.states.length; s++) { curPk[c] = st.states[s].sortedIds; dfs(idx + 1, wA * st.states[s].ways, isO && s === st.obsIdx); }
    };
    dfs(0, cW, true);
    if (totW !== expW || !found || geW < obsW || geW > totW) throw new Error("exact-histogram invariant violation");
    let pN = "1", pD = "1", p = 1;
    if (obsT > 1e-12) { const g = bigGcd(geW, totW); pN = (geW / g).toString(); pD = (totW / g).toString(); p = bigRatioExact(geW / g, totW / g); }
    return { pairedCells: M, meanExcess, ceiling, reason, method: "exact-histogram", seed: null, permutations: exStates, pNumerator: pN, pDenominator: pD, omnibusP: p, statScore: obsT, withinZ: obs.zW, crossZ: obs.zX, dispZ: Math.abs(obs.zD), dispRandZ: Math.abs(obs.zDR), pairNormZ: obs.pairNormZ };
  }
  const B = options?.permutations ?? V16_PERMUTATIONS;
  const seed = options?.seed !== undefined ? (options.seed >>> 0) || 1 : 1;
  if (obsT <= 1e-12) return { pairedCells: M, meanExcess, ceiling, reason, method: "mc-stratified", seed, permutations: B, pNumerator: "1", pDenominator: "1", omnibusP: 1, statScore: 0, withinZ: obs.zW, crossZ: obs.zX, dispZ: Math.abs(obs.zD), dispRandZ: Math.abs(obs.zDR), pairNormZ: obs.pairNormZ };
  const hStop = Math.floor(B / 8) + 1;
  const rb = mkRng(seed);
  const wPk = cells.map((c) => c.obsS.slice());
  const pools = cells.map((c) => Int32Array.from({ length: c.N }, (_, i) => i));
  let exceed = 0, executed = B;
  for (let b = 0; b < B; b++) {
    for (let idx = 0; idx < nc.length; idx++) {
      const c = nc[idx], ce = cells[c], pk = wPk[c], pl = ce.poolL;
      if (ce.c3) { const r = rb(ce.c3.count); pk[0] = pl[ce.c3.a[r]]; pk[1] = pl[ce.c3.b[r]]; pk[2] = pl[ce.c3.c[r]]; }
      else if (ce.c2) { const r = rb(ce.c2.count); pk[0] = pl[ce.c2.a[r]]; pk[1] = pl[ce.c2.b[r]]; }
      else { const po = pools[c]; for (let i = 0; i < ce.n; i++) { const j = i + rb(ce.N - i); const t = po[i]; po[i] = po[j]; po[j] = t; pk[i] = pl[po[i]]; } sortSmall(pk, ce.n); }
    }
    if (evalAll(wPk).stat >= obsT - 1e-12) {
      exceed++;
      if (exceed === hStop) { executed = b + 1; break; }
    }
  }
  const stoppedEarly = exceed === hStop;
  const num = BigInt(stoppedEarly ? hStop : exceed + 1);
  const den = BigInt(stoppedEarly ? executed : B + 1);
  const g = bigGcd(num, den);
  const rNum = num / g, rDen = den / g;
  return { pairedCells: M, meanExcess, ceiling, reason, method: "mc-stratified", seed, permutations: executed, pNumerator: rNum.toString(), pDenominator: rDen.toString(), omnibusP: bigRatioExact(rNum, rDen), statScore: obsT, withinZ: obs.zW, crossZ: obs.zX, dispZ: Math.abs(obs.zD), dispRandZ: Math.abs(obs.zDR), pairNormZ: obs.pairNormZ };
}

/** Strict bit-for-bit full-evidence parity verification between production standardScore.ts (flat fast path) and frozen reference candidate.ts */
export function verifyProdFullParity(q: Record<string, CellSummary>, r: Record<string, CellSummary>, before: number, channel: number, seed: number): void {
  const ev = standardScoreEvidence(q, r, "standard60-v16", { seed });
  if (ev.version !== "standard60-v16") throw new Error("unexpected version");
  const d = diagnose(q, r, { seed });
  const capped = ev.ceiling < 100 ? Math.min(before, ev.ceiling - channel) : before;
  const prodScore = capped - standardScoreDeduction(capped, channel, ev);
  const candScore = scoreCandidate(before, channel, d);
  const { version: _v, ...evRest } = ev;
  if (prodScore !== candScore || JSON.stringify(evRest) !== JSON.stringify(d)) {
    throw new Error(`v16 full-evidence parity mismatch: prod=${JSON.stringify({ prodScore, ...evRest })} cand=${JSON.stringify({ candScore, ...d })}`);
  }
}
