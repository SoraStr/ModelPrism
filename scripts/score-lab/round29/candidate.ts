/**
 * Round 29 Frozen Reference Candidate — standard60-v13 (B1(3999) + C2)
 *
 * Self-contained exact-null 3-group hierarchical stratified permutation omnibus over Pure9:
 *   - Strict STANDARD_KEYS filtering & -0 normalization
 *   - Depth-vector canonicalization (then sorted RGB tie-break on identical depth vectors)
 *   - Cell-histogram vectorized + RGB255 squared-distance LUT + k<=3 combination tables
 *   - Exact BigInt weighted histogram enumeration when prod_c |A_c| <= 3999
 *   - Unbiased rejection-sampled stratified Monte Carlo (B = 3999, M = 4000) otherwise
 *   - 2-stage 3-group rank-truncated Fisher: phi_0.15(r_b1) + max(phi_0.15(r_b2), phi_0.15(r_b3))
 *   - Dead-zone-free exact BigInt rational curve C2 = [480, 240, 120, 60, 30, 10] / 4000 (cap = 6)
 */
import type { CellSummary } from "../../../src/core/types.js";

export type Cells = Record<string, CellSummary>;
type RGB = readonly [number, number, number];

const RGB_SCALE = 100.0 / 255.0;
const TASKS = [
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
] as const;

export const STANDARD_KEYS: readonly string[] = [...TASKS].flatMap((t) => [`${t}|en`, `${t}|zh`]).sort();
export const STANDARD_KEY_IDX = new Map(STANDARD_KEYS.map((k, i) => [k, i]));
const STANDARD_RAND_FLAGS = STANDARD_KEYS.map((k) => k.includes("_random|"));
const STANDARD_HEX_FLAGS = STANDARD_KEYS.map((k) => k.startsWith("hex_"));
const LANG_PAIRS: readonly (readonly [string, string])[] = [...TASKS].map(
  (t) => [`${t}|en`, `${t}|zh`] as const,
);
const FORMAT_PAIRS: readonly (readonly [string, string])[] = ["favorite", "random", "warm"].flatMap(
  (t) => (["en", "zh"] as const).map((l) => [`hex_${t}|${l}`, `rgb_${t}|${l}`] as const),
);
const STANDARD_LANG_IDX_PAIRS = LANG_PAIRS.map(
  ([a, b]) => [STANDARD_KEY_IDX.get(a)!, STANDARD_KEY_IDX.get(b)!] as const,
);
const STANDARD_FMT_IDX_PAIRS = FORMAT_PAIRS.map(
  ([a, b]) => [STANDARD_KEY_IDX.get(a)!, STANDARD_KEY_IDX.get(b)!] as const,
);

export const V13_PERMUTATIONS = 3999;
export const V13_EXACT_MAX_STATES = 3999;
export const V13_TRUNC_TAU = 0.15;
export const V13_CUTS_4000: readonly number[] = [480, 240, 120, 60, 30, 10];
export const V13_MAX_DEDUCTION = 6;

let RGB255_LUT: Float64Array | null = null;
function getRgb255Lut(): Float64Array {
  if (RGB255_LUT) return RGB255_LUT;
  const maxD2 = 3 * 255 * 255;
  const lut = new Float64Array(maxD2 + 1);
  lut[0] = 1;
  const scale2 = RGB_SCALE * RGB_SCALE;
  for (let d2 = 1; d2 <= maxD2; d2++) {
    const sq = d2 * scale2;
    const e1 = sq < 700 ? Math.exp(-sq / 18) : 0;
    lut[d2] = 0.25 * (e1 + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
  }
  RGB255_LUT = lut;
  return lut;
}

type CombTable3 = { count: number; a: Uint8Array; b: Uint8Array; c: Uint8Array };
type CombTable2 = { count: number; a: Uint8Array; b: Uint8Array };
const comb3Cache = new Map<number, CombTable3>();
const comb2Cache = new Map<number, CombTable2>();

function getComb3(N: number): CombTable3 | null {
  if (N > 60) return null;
  let tbl = comb3Cache.get(N);
  if (tbl) return tbl;
  const count = (N * (N - 1) * (N - 2)) / 6;
  const a = new Uint8Array(count);
  const b = new Uint8Array(count);
  const c = new Uint8Array(count);
  let idx = 0;
  for (let i = 0; i < N - 2; i++) {
    for (let j = i + 1; j < N - 1; j++) {
      for (let k = j + 1; k < N; k++) {
        a[idx] = i; b[idx] = j; c[idx] = k;
        idx++;
      }
    }
  }
  tbl = { count, a, b, c };
  comb3Cache.set(N, tbl);
  return tbl;
}

function getComb2(N: number): CombTable2 | null {
  if (N > 250) return null;
  let tbl = comb2Cache.get(N);
  if (tbl) return tbl;
  const count = (N * (N - 1)) / 2;
  const a = new Uint8Array(count);
  const b = new Uint8Array(count);
  let idx = 0;
  for (let i = 0; i < N - 1; i++) {
    for (let j = i + 1; j < N; j++) {
      a[idx] = i; b[idx] = j;
      idx++;
    }
  }
  tbl = { count, a, b };
  comb2Cache.set(N, tbl);
  return tbl;
}

function generateIndependentSeed(): number {
  const g = globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } };
  if (g.crypto && typeof g.crypto.getRandomValues === "function") {
    const buf = new Uint32Array(1);
    g.crypto.getRandomValues(buf);
    return (buf[0] >>> 0) || 1;
  }
  return (((Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0) || 1);
}

function createUnbiasedRng(seedInit: number) {
  let sm = (seedInit >>> 0) || 1;
  const splitMix = () => {
    sm = (sm + 0x9e3779b9) >>> 0;
    let z = sm;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  let s0 = splitMix(), s1 = splitMix(), s2 = splitMix(), s3 = splitMix();
  const nextU32 = () => {
    const t = Math.imul(s1, 5) >>> 0;
    const res = Math.imul(((t << 7) | (t >>> 25)) >>> 0, 9) >>> 0;
    const u = (s1 << 9) >>> 0;
    s2 ^= s0; s3 ^= s1; s1 ^= s2; s0 ^= s3;
    s2 ^= u;
    s3 = ((s3 << 11) | (s3 >>> 21)) >>> 0;
    return res;
  };
  const randBelow = (bound: number) => {
    const threshold = (0x100000000 - bound) % bound;
    while (true) {
      const r = nextU32();
      if (r >= threshold) return r % bound;
    }
  };
  return { randBelow };
}

function normalizeZero(x: number): number {
  return x === 0 ? 0 : x;
}

function compareRgb(a: RGB, b: RGB): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function isFiniteRgb(p: RGB): boolean {
  return Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);
}

function bigComb(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  k = Math.min(k, n - k);
  let res = 1n;
  for (let i = 1; i <= k; i++) res = (res * BigInt(n - k + i)) / BigInt(i);
  return res;
}

function bigGcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function countBoundedCompositions(t: Int32Array, n: number, limit: number): number {
  const K = t.length;
  if (K <= 1) return 1;
  let dp = new Int32Array(n + 1);
  dp[0] = 1;
  for (let k = 0; k < K; k++) {
    const tk = t[k];
    const next = new Int32Array(n + 1);
    for (let s = 0; s <= n; s++) {
      const v = dp[s];
      if (v === 0) continue;
      const maxAdd = Math.min(tk, n - s);
      for (let a = 0; a <= maxAdd; a++) {
        next[s + a] += v;
        if (next[s + a] > limit) next[s + a] = limit + 1;
      }
    }
    dp = next;
  }
  return dp[n];
}

function enumerateCellStatesBig(t: Int32Array, n: number): Array<{ counts: Int32Array; ways: bigint }> {
  const K = t.length;
  const out: Array<{ counts: Int32Array; ways: bigint }> = [];
  const cur = new Int32Array(K);
  const rem = new Int32Array(K + 1);
  for (let k = K - 1; k >= 0; k--) rem[k] = rem[k + 1] + t[k];
  function dfs(k: number, left: number, ways: bigint) {
    if (k === K - 1) {
      if (left <= t[k]) {
        cur[k] = left;
        out.push({ counts: cur.slice(), ways: ways * bigComb(t[k], left) });
      }
      return;
    }
    const minT = Math.max(0, left - rem[k + 1]);
    const maxT = Math.min(t[k], left);
    for (let x = minT; x <= maxT; x++) {
      cur[k] = x;
      dfs(k + 1, left - x, ways * bigComb(t[k], x));
    }
  }
  dfs(0, n, 1n);
  return out;
}

function rankColDescToP(vals: Float64Array, order: Int32Array, outP: Float64Array, L: number): void {
  for (let i = 0; i < L; i++) order[i] = i;
  order.sort((i, j) => vals[j] - vals[i]);
  let i = 0;
  while (i < L) {
    let j = i;
    const v0 = vals[order[i]];
    while (j + 1 < L && Math.abs(vals[order[j + 1]] - v0) <= 1e-12) j++;
    const pVal = v0 > 1e-12 ? (j + 1) / L : 1;
    for (let t = i; t <= j; t++) outP[order[t]] = pVal;
    i = j + 1;
  }
}

function wideExcess(a: readonly RGB[], b: readonly RGB[]): number {
  let wide = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    for (let j = 0; j < b.length; j++) {
      const y = b[j];
      const sq = (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
      wide += Math.exp(-sq / 4050);
    }
  }
  return Math.max(0, 0.8 - wide / (a.length * b.length));
}

export interface V13Diagnosis {
  paired: number;
  meanExcess: number;
  ceiling: number;
  reason: "coverage" | "color";
  method: "exact-histogram" | "mc-stratified";
  seed: number | null;
  permutations: number;
  pNumerator: string;
  pDenominator: string;
  omnibusP: number;
  truncScore: number;
  groupP: [number, number, number];
}

export function diagnose(
  qIn: Cells,
  rIn: Cells,
  options?: { seed?: number; permutations?: number },
): V13Diagnosis {
  const activeOrig: number[] = [];
  const cleanQ: RGB[][] = [];
  const cleanR: RGB[][] = [];
  let sumQ = 0;
  let sumR = 0;
  let excess = 0;

  for (let c = 0; c < STANDARD_KEYS.length; c++) {
    const k = STANDARD_KEYS[c];
    const qaRaw = qIn[k]?.rgb_arr;
    const raRaw = rIn[k]?.rgb_arr;
    if (!qaRaw || !raRaw) continue;
    const qa: RGB[] = [];
    for (let i = 0; i < qaRaw.length; i++) {
      const p = qaRaw[i];
      if (isFiniteRgb(p)) qa.push([normalizeZero(p[0]), normalizeZero(p[1]), normalizeZero(p[2])]);
    }
    const ra: RGB[] = [];
    for (let i = 0; i < raRaw.length; i++) {
      const p = raRaw[i];
      if (isFiniteRgb(p)) ra.push([normalizeZero(p[0]), normalizeZero(p[1]), normalizeZero(p[2])]);
    }
    if (qa.length < 2 || ra.length < 2) continue;
    activeOrig.push(c);
    cleanQ.push(qa);
    cleanR.push(ra);
    sumQ += qa.length;
    sumR += ra.length;
    excess += wideExcess(qa, ra);
  }

  const M = activeOrig.length;
  const meanExcess = excess / Math.max(1, M);
  const ceiling = M < 12 ? 79 : M < 16 ? 84 : 100;
  if (M < 16) {
    return {
      paired: M,
      meanExcess,
      ceiling,
      reason: "coverage",
      method: "exact-histogram",
      seed: null,
      permutations: 0,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      truncScore: 0,
      groupP: [1, 1, 1],
    };
  }

  // Canonicalize Q <-> R by complete depth vector first, then sorted RGB tie-break on identical depth vectors
  let swapQR = sumQ > sumR;
  if (sumQ === sumR) {
    let decided = false;
    for (let a = 0; a < M; a++) {
      if (cleanQ[a].length !== cleanR[a].length) {
        swapQR = cleanQ[a].length > cleanR[a].length;
        decided = true;
        break;
      }
    }
    if (!decided) {
      outer: for (let a = 0; a < M; a++) {
        const qa = [...cleanQ[a]].sort(compareRgb);
        const ra = [...cleanR[a]].sort(compareRgb);
        for (let i = 0; i < qa.length; i++) {
          const cmp = compareRgb(qa[i], ra[i]);
          if (cmp !== 0) {
            swapQR = cmp > 0;
            break outer;
          }
        }
      }
    }
  }
  const qCells = swapQR ? cleanR : cleanQ;
  const rCells = swapQR ? cleanQ : cleanR;

  const activePos = new Int32Array(STANDARD_KEYS.length).fill(-1);
  for (let i = 0; i < M; i++) activePos[activeOrig[i]] = i;

  const allPts: RGB[] = [];
  for (let a = 0; a < M; a++) {
    for (const p of qCells[a]) allPts.push(p);
    for (const p of rCells[a]) allPts.push(p);
  }
  allPts.sort(compareRgb);
  const uniqRGB: RGB[] = [];
  for (let i = 0; i < allPts.length; i++) {
    if (i === 0 || compareRgb(allPts[i], allPts[i - 1]) !== 0) uniqRGB.push(allPts[i]);
  }
  const U = uniqRGB.length;
  const colorToId = new Map<string, number>();
  const ux = new Float64Array(U), uy = new Float64Array(U), uz = new Float64Array(U);
  const r255 = new Int32Array(U), g255 = new Int32Array(U), b255 = new Int32Array(U);
  let allRgb255 = true;
  for (let u = 0; u < U; u++) {
    const p = uniqRGB[u];
    ux[u] = p[0]; uy[u] = p[1]; uz[u] = p[2];
    colorToId.set(`${p[0]},${p[1]},${p[2]}`, u);
    if (allRgb255) {
      const rr = Math.round(p[0] * 2.55);
      const gg = Math.round(p[1] * 2.55);
      const bb = Math.round(p[2] * 2.55);
      if (
        rr >= 0 && rr <= 255 && gg >= 0 && gg <= 255 && bb >= 0 && bb <= 255 &&
        Math.abs(rr * RGB_SCALE - p[0]) < 1e-10 &&
        Math.abs(gg * RGB_SCALE - p[1]) < 1e-10 &&
        Math.abs(bb * RGB_SCALE - p[2]) < 1e-10
      ) {
        r255[u] = rr; g255[u] = gg; b255[u] = bb;
      } else {
        allRgb255 = false;
      }
    }
  }

  const KmsU = new Float64Array(U * U);
  if (allRgb255) {
    const lut = getRgb255Lut();
    for (let u = 0; u < U; u++) {
      const rowU = u * U;
      KmsU[rowU + u] = 1;
      const ru = r255[u], gu = g255[u], bu = b255[u];
      for (let v = u + 1; v < U; v++) {
        const dr = ru - r255[v], dg = gu - g255[v], db = bu - b255[v];
        const val = lut[dr * dr + dg * dg + db * db];
        KmsU[rowU + v] = val; KmsU[v * U + u] = val;
      }
    }
  } else {
    for (let u = 0; u < U; u++) {
      const rowU = u * U;
      KmsU[rowU + u] = 1;
      const x0 = ux[u], y0 = uy[u], z0 = uz[u];
      for (let v = u + 1; v < U; v++) {
        const dx = x0 - ux[v], dy = y0 - uy[v], dz = z0 - uz[v];
        const sq = dx * dx + dy * dy + dz * dz;
        const e1 = sq < 700 ? Math.exp(-sq / 18) : 0;
        const val = 0.25 * (e1 + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
        KmsU[rowU + v] = val; KmsU[v * U + u] = val;
      }
    }
  }

  const nArr = new Int32Array(M), mArr = new Int32Array(M), NArr = new Int32Array(M);
  const invN = new Float64Array(M), invM = new Float64Array(M), alpha = new Float64Array(M);
  const n2Arr = new Float64Array(M), m2Arr = new Float64Array(M), nmArr = new Float64Array(M);
  const invN2 = new Float64Array(M), invM2 = new Float64Array(M);
  const isRand = new Uint8Array(M), isHex = new Uint8Array(M);
  const cellK = new Int32Array(M);
  const cellU: Int32Array[] = new Array(M);
  const cellT: Int32Array[] = new Array(M);
  const cellLocOfDraw: Int32Array[] = new Array(M);
  const obsLocCounts: Int32Array[] = new Array(M);
  const cellRowSumM: Float64Array[] = new Array(M);
  const cellTotalM = new Float64Array(M);
  const cellTotalE = new Float64Array(M);
  const cellVarD = new Float64Array(M);
  const nonMonoCells: number[] = [];
  const comb3Tables: (CombTable3 | null)[] = new Array(M).fill(null);
  const comb2Tables: (CombTable2 | null)[] = new Array(M).fill(null);
  const bAll = new Float64Array(U), bHex = new Float64Array(U);

  let totalHistogramStates = 1;
  let randActiveCount = 0;

  for (let a = 0; a < M; a++) {
    const orig = activeOrig[a];
    const qc = qCells[a], rc = rCells[a];
    const n = qc.length, m = rc.length, N = n + m;
    nArr[a] = n; mArr[a] = m; NArr[a] = N;
    invN[a] = 1 / n; invM[a] = 1 / m; alpha[a] = invN[a] + invM[a];
    n2Arr[a] = n * (n - 1); m2Arr[a] = m * (m - 1); nmArr[a] = n * m;
    invN2[a] = 1 / (n * n); invM2[a] = 1 / (m * m);
    isRand[a] = STANDARD_RAND_FLAGS[orig] ? 1 : 0;
    isHex[a] = STANDARD_HEX_FLAGS[orig] ? 1 : 0;

    const tagged = new Array<{ uid: number; isQ: number }>(N);
    for (let i = 0; i < n; i++) tagged[i] = { uid: colorToId.get(`${qc[i][0]},${qc[i][1]},${qc[i][2]}`)!, isQ: 1 };
    for (let i = 0; i < m; i++) tagged[n + i] = { uid: colorToId.get(`${rc[i][0]},${rc[i][1]},${rc[i][2]}`)!, isQ: 0 };
    tagged.sort((x, y) => x.uid - y.uid || y.isQ - x.isQ);

    const locOfDraw = new Int32Array(N);
    const uList: number[] = [], tList: number[] = [], qCntList: number[] = [];
    for (let i = 0; i < N; i++) {
      const uid = tagged[i].uid;
      if (uList.length === 0 || uList[uList.length - 1] !== uid) {
        uList.push(uid); tList.push(1); qCntList.push(tagged[i].isQ);
      } else {
        tList[tList.length - 1]++;
        qCntList[qCntList.length - 1] += tagged[i].isQ;
      }
      locOfDraw[i] = uList.length - 1;
    }

    const Ka = uList.length;
    cellK[a] = Ka;
    const cu = Int32Array.from(uList);
    const ct = Int32Array.from(tList);
    cellU[a] = cu;
    cellT[a] = ct;
    cellLocOfDraw[a] = locOfDraw;
    obsLocCounts[a] = Int32Array.from(qCntList);
    if (Ka > 1) {
      nonMonoCells.push(a);
      if (n === 3) comb3Tables[a] = getComb3(N);
      else if (n === 2) comb2Tables[a] = getComb2(N);
    }

    if (totalHistogramStates <= V13_EXACT_MAX_STATES) {
      const hc = countBoundedCompositions(ct, Math.min(n, m), V13_EXACT_MAX_STATES);
      totalHistogramStates = Math.min(V13_EXACT_MAX_STATES + 1, totalHistogramStates * hc);
    }

    const rSum = new Float64Array(Ka);
    let totM = 0, totE = 0;
    const invMa = invM[a], hexFlag = isHex[a];
    for (let i = 0; i < Ka; i++) {
      const ui = cu[i], ti = ct[i];
      totE += ti * ti;
      bAll[ui] += ti * invMa;
      if (hexFlag) bHex[ui] += ti * invMa;
      const rowU = ui * U;
      let s = 0;
      for (let j = 0; j < Ka; j++) s += ct[j] * KmsU[rowU + cu[j]];
      rSum[i] = s;
      totM += ti * s;
    }
    cellRowSumM[a] = rSum;
    cellTotalM[a] = totM;
    cellTotalE[a] = totE;

    // Exact conditional dispersion variance v_c for random-cell energy normalization R = sum d_c^2 / v_c
    if (isRand[a] && Ka > 1) {
      const gM = (totM - N) / (N * (N - 1));
      const rEff = new Float64Array(Ka);
      let sumR2 = 0;
      for (let i = 0; i < Ka; i++) {
        const ri = (rSum[i] - 1 - (N - 1) * gM) / (N - 2);
        rEff[i] = ri;
        sumR2 += ct[i] * ri * ri;
      }
      const VL = (N / (n * m * (N - 1))) * sumR2;
      let Fm = 0;
      for (let i = 0; i < Ka; i++) {
        const ti = ct[i], ri = rEff[i];
        if (ti >= 2) {
          const eii = 1 - gM - 2 * ri;
          Fm += ((ti * (ti - 1)) / 2) * eii * eii;
        }
        const rowU = cu[i] * U;
        for (let j = i + 1; j < Ka; j++) {
          const eij = KmsU[rowU + cu[j]] - gM - ri - rEff[j];
          Fm += ti * ct[j] * eij * eij;
        }
      }
      const VW = ((n * (n - 1) * m * (m - 1)) / (N * (N - 1) * (N - 2) * (N - 3))) * Fm;
      const eta = 2 * (1 / (n * (n - 1)) - 1 / (m * (m - 1)));
      const varDa = 4 * VL + eta * eta * VW;
      if (varDa > 1e-18) {
        cellVarD[a] = varDa;
        randActiveCount++;
      }
    }
  }

  const KbAll = new Float64Array(U);
  let constBAllMs = 0, constBHexEx = 0, constBAllEx = 0;
  for (let u = 0; u < U; u++) {
    const bu = bAll[u];
    constBAllEx += bu * bu;
    const bh = bHex[u];
    constBHexEx += bh * bh;
    const rowU = u * U;
    let s = 0;
    for (let v = 0; v < U; v++) s += KmsU[rowU + v] * bAll[v];
    KbAll[u] = s;
    constBAllMs += bu * s;
  }

  const tmpCnt = new Int32Array(U);
  const activeLangPairs: [number, number][] = [];
  for (const [oa, ob] of STANDARD_LANG_IDX_PAIRS) {
    const a = activePos[oa], b = activePos[ob];
    if (a >= 0 && b >= 0) activeLangPairs.push([a, b]);
  }
  const nLP = activeLangPairs.length;
  const langTAKtB = new Float64Array(nLP);
  const langKtBForA: Float64Array[] = new Array(nLP);
  const langKtAForB: Float64Array[] = new Array(nLP);
  const langTATbEx = new Float64Array(nLP);
  const langTBForAEx: Int32Array[] = new Array(nLP);
  const langTAForBEx: Int32Array[] = new Array(nLP);
  for (let p = 0; p < nLP; p++) {
    const [a, b] = activeLangPairs[p];
    const Ka = cellK[a], Kb = cellK[b];
    const cuA = cellU[a], ctA = cellT[a], cuB = cellU[b], ctB = cellT[b];
    const ktB = new Float64Array(Ka), ktA = new Float64Array(Kb);
    const tbEx = new Int32Array(Ka), taEx = new Int32Array(Kb);
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = ctB[j];
    let exTot = 0;
    for (let i = 0; i < Ka; i++) { const c = tmpCnt[cuA[i]]; tbEx[i] = c; exTot += ctA[i] * c; }
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = 0;
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = ctA[i];
    for (let j = 0; j < Kb; j++) taEx[j] = tmpCnt[cuB[j]];
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = 0;
    let mTot = 0;
    for (let i = 0; i < Ka; i++) {
      const ti = ctA[i], rowU = cuA[i] * U;
      let sB = 0;
      for (let j = 0; j < Kb; j++) { const kv = KmsU[rowU + cuB[j]]; sB += ctB[j] * kv; ktA[j] += ti * kv; }
      ktB[i] = sB;
      mTot += ti * sB;
    }
    langTAKtB[p] = mTot; langKtBForA[p] = ktB; langKtAForB[p] = ktA;
    langTATbEx[p] = exTot; langTBForAEx[p] = tbEx; langTAForBEx[p] = taEx;
  }

  const activeFmtPairs: [number, number][] = [];
  for (const [oa, ob] of STANDARD_FMT_IDX_PAIRS) {
    const a = activePos[oa], b = activePos[ob];
    if (a >= 0 && b >= 0) activeFmtPairs.push([a, b]);
  }
  const nFP = activeFmtPairs.length;
  const fmtTATbEx = new Float64Array(nFP);
  const fmtTBForAEx: Int32Array[] = new Array(nFP);
  const fmtTAForBEx: Int32Array[] = new Array(nFP);
  for (let p = 0; p < nFP; p++) {
    const [a, b] = activeFmtPairs[p];
    const Ka = cellK[a], Kb = cellK[b];
    const cuA = cellU[a], ctA = cellT[a], cuB = cellU[b], ctB = cellT[b];
    const tbEx = new Int32Array(Ka), taEx = new Int32Array(Kb);
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = ctB[j];
    let exTot = 0;
    for (let i = 0; i < Ka; i++) { const c = tmpCnt[cuA[i]]; tbEx[i] = c; exTot += ctA[i] * c; }
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = 0;
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = ctA[i];
    for (let j = 0; j < Kb; j++) taEx[j] = tmpCnt[cuB[j]];
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = 0;
    fmtTATbEx[p] = exTot; fmtTBForAEx[p] = tbEx; fmtTAForBEx[p] = taEx;
  }

  // Scratch active arrays
  const actLen = new Int32Array(M);
  const actLoc: Int32Array[] = new Array(M);
  const actUid: Int32Array[] = new Array(M);
  const actCnt: Int32Array[] = new Array(M);
  const locStamp: Int32Array[] = new Array(M);
  const locPos: Int32Array[] = new Array(M);
  const workIdx: Int32Array[] = new Array(M);
  for (let a = 0; a < M; a++) {
    const cap = Math.min(nArr[a], cellK[a]);
    actLoc[a] = new Int32Array(cap);
    actUid[a] = new Int32Array(cap);
    actCnt[a] = new Int32Array(cap);
    locStamp[a] = new Int32Array(cellK[a]);
    locPos[a] = new Int32Array(cellK[a]);
    workIdx[a] = Int32Array.from({ length: NArr[a] }, (_, i) => i);
  }
  const gStamp = new Int32Array(U), gUids = new Int32Array(U);
  const dAll = new Float64Array(U), dHex = new Float64Array(U);
  const pX = new Float64Array(U), qX = new Float64Array(U);
  let stampCounter = 0;

  function loadCounts(countsArr: Int32Array[]) {
    for (let a = 0; a < M; a++) {
      const Ka = cellK[a], cu = cellU[a], xc = countsArr[a];
      const al = actLoc[a], au = actUid[a], ac = actCnt[a];
      let len = 0;
      for (let k = 0; k < Ka; k++) {
        const c = xc[k];
        if (c > 0) { al[len] = k; au[len] = cu[k]; ac[len] = c; len++; }
      }
      actLen[a] = len;
    }
  }

  function evalDir9(out: Float64Array, off: number) {
    const gst = ++stampCounter;
    let gLen = 0;
    let sUms = 0, sDisp = 0, sRandEnergy = 0;
    let sumDiagMs = 0, sumDiagHexEx = 0, sumDiagPoolDisp = 0, sPoolHexUex = 0;

    for (let a = 0; a < M; a++) {
      const n = nArr[a], m = mArr[a], sa = actLen[a];
      const al = actLoc[a], au = actUid[a], ac = actCnt[a];
      const rSumM = cellRowSumM[a], ct = cellT[a];
      const alp = alpha[a], iN = invN[a], iM = invM[a], hexFlag = isHex[a];
      let sXXm = 0, sXXe = 0, sXTm = 0, sXTe = 0;
      for (let i = 0; i < sa; i++) {
        const k = al[i], u = au[i], c = ac[i], c2 = c * c;
        sXXm += c2; sXXe += c2;
        sXTm += c * rSumM[k]; sXTe += c * ct[k];
        if (gStamp[u] !== gst) {
          gStamp[u] = gst; gUids[gLen++] = u;
          dAll[u] = c * alp; dHex[u] = hexFlag ? c * alp : 0;
          pX[u] = c * iN; qX[u] = c * iM;
        } else {
          dAll[u] += c * alp;
          if (hexFlag) dHex[u] += c * alp;
          pX[u] += c * iN; qX[u] += c * iM;
        }
        const rowU = u * U;
        for (let j = i + 1; j < sa; j++) sXXm += 2 * c * ac[j] * KmsU[rowU + au[j]];
      }
      const sXYm = sXTm - sXXm, sYYm = cellTotalM[a] - 2 * sXTm + sXXm;
      const sXYe = sXTe - sXXe, sYYe = cellTotalE[a] - 2 * sXTe + sXXe;
      const n2 = n2Arr[a], m2 = m2Arr[a], nm = nmArr[a];
      const tXXm = (sXXm - n) / n2, tYYm = (sYYm - m) / m2;
      sUms += tXXm + tYYm - (2 * sXYm) / nm;
      const dM = tXXm - tYYm;
      sDisp += dM;
      if (isRand[a] && cellVarD[a] > 1e-18) sRandEnergy += (dM * dM) / cellVarD[a];
      const iN2 = invN2[a], iM2 = invM2[a];
      sumDiagMs += sXXm * iN2 + sYYm * iM2 - (2 * sXYm) / nm;
      const bXXe = sXXe * iN2, bYYe = sYYe * iM2;
      sumDiagPoolDisp += bXXe - bYYe;
      if (hexFlag) {
        sumDiagHexEx += bXXe + bYYe - (2 * sXYe) / nm;
        sPoolHexUex += (sXXe - n) / n2 + (sYYe - m) / m2 - (2 * sXYe) / nm;
      }
    }

    let quadMsAll = constBAllMs, quadHexEx = constBHexEx, quadPoolDisp = -constBAllEx;
    for (let i = 0; i < gLen; i++) {
      const u = gUids[i], da = dAll[u];
      quadMsAll += da * (da - 2 * KbAll[u]);
      const rowU = u * U;
      for (let j = i + 1; j < gLen; j++) {
        const v = gUids[j];
        quadMsAll += 2 * da * dAll[v] * KmsU[rowU + v];
      }
      const dh = dHex[u];
      if (dh !== 0) quadHexEx += dh * (dh - 2 * bHex[u]);
      const px = pX[u], qx = qX[u];
      quadPoolDisp += px * px - qx * (qx - 2 * bAll[u]);
    }

    const sCrossAll = 0.5 * (quadMsAll - sumDiagMs);
    const sPoolAllMs = sUms + 2 * sCrossAll;
    const sPoolHexEx = sPoolHexUex + (quadHexEx - sumDiagHexEx);
    const sPoolDispEx = 0.5 * (quadPoolDisp - sumDiagPoolDisp);

    let sLangDot = 0, sLangCons = 0;
    for (let p = 0; p < nLP; p++) {
      const [a, b] = activeLangPairs[p];
      const sa = actLen[a], sb = actLen[b];
      const alA = actLoc[a], auA = actUid[a], acA = actCnt[a];
      const alB = actLoc[b], auB = actUid[b], acB = actCnt[b];
      const ktB = langKtBForA[p], ktA = langKtAForB[p];
      const tbEx = langTBForAEx[p], taEx = langTAForBEx[p];
      let xAKxB = 0, exx = 0, xAKtB = 0, xATbEx = 0;
      for (let i = 0; i < sa; i++) {
        const ki = alA[i], ui = auA[i], ci = acA[i];
        xAKtB += ci * ktB[ki]; xATbEx += ci * tbEx[ki];
        const rowU = ui * U;
        for (let j = 0; j < sb; j++) {
          const uj = auB[j], cc = ci * acB[j];
          xAKxB += cc * KmsU[rowU + uj];
          if (ui === uj) exx += cc;
        }
      }
      let tAKxB = 0, tAXbEx = 0;
      for (let j = 0; j < sb; j++) {
        const kj = alB[j], cj = acB[j];
        tAKxB += cj * ktA[kj]; tAXbEx += cj * taEx[kj];
      }
      const alpA = alpha[a], alpB = alpha[b], betA = invM[a], betB = invM[b];
      sLangDot += betA * betB * langTAKtB[p] - alpA * betB * xAKtB - betA * alpB * tAKxB + alpA * alpB * xAKxB;
      const invNN = invN[a] * invN[b], invMM = betA * betB;
      sLangCons += (invNN - invMM) * exx + invMM * (xATbEx + tAXbEx - langTATbEx[p]);
    }

    let sFmtCons = 0;
    for (let p = 0; p < nFP; p++) {
      const [a, b] = activeFmtPairs[p];
      const sa = actLen[a], sb = actLen[b];
      const alA = actLoc[a], auA = actUid[a], acA = actCnt[a];
      const alB = actLoc[b], auB = actUid[b], acB = actCnt[b];
      const tbEx = fmtTBForAEx[p], taEx = fmtTAForBEx[p];
      let exx = 0, xATbEx = 0;
      for (let i = 0; i < sa; i++) {
        const ki = alA[i], ui = auA[i], ci = acA[i];
        xATbEx += ci * tbEx[ki];
        for (let j = 0; j < sb; j++) if (ui === auB[j]) exx += ci * acB[j];
      }
      let tAXbEx = 0;
      for (let j = 0; j < sb; j++) tAXbEx += acB[j] * taEx[alB[j]];
      const invNN = invN[a] * invN[b], invMM = invM[a] * invM[b];
      sFmtCons += (invNN - invMM) * exx + invMM * (xATbEx + tAXbEx - fmtTATbEx[p]);
    }

    out[off + 0] = sCrossAll > 1e-12 ? sCrossAll : 0;
    out[off + 1] = sPoolAllMs > 1e-12 ? sPoolAllMs : 0;
    out[off + 2] = sPoolHexEx > 1e-12 ? sPoolHexEx : 0;
    out[off + 3] = sLangDot > 1e-12 ? sLangDot : 0;
    out[off + 4] = Math.abs(sDisp);
    const re = sRandEnergy - randActiveCount;
    out[off + 5] = re > 1e-12 ? re : 0;
    out[off + 6] = Math.abs(sLangCons);
    out[off + 7] = Math.abs(sFmtCons);
    out[off + 8] = Math.abs(sPoolDispEx);
  }

  const obsDir = new Float64Array(9);
  loadCounts(obsLocCounts);
  evalDir9(obsDir, 0);
  let anyPos = false;
  for (let s = 0; s < 9; s++) if (obsDir[s] > 1e-12) { anyPos = true; break; }
  if (!anyPos) {
    return {
      paired: M,
      meanExcess,
      ceiling: 100,
      reason: "color",
      method: "exact-histogram",
      seed: null,
      permutations: 0,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      truncScore: 0,
      groupP: [1, 1, 1],
    };
  }

  const phi = (p: number) => (p < V13_TRUNC_TAU ? Math.log(V13_TRUNC_TAU / Math.max(1e-15, p)) : 0);
  const groups: readonly [number, number, number][] = [[0, 1, 2], [3, 6, 7], [4, 5, 8]];

  // Exact BigInt weighted histogram enumeration when totalHistogramStates <= 3999
  if (totalHistogramStates <= V13_EXACT_MAX_STATES) {
    const perCell = Array.from({ length: M }, (_, a) =>
      cellK[a] <= 1
        ? [{ counts: Int32Array.from([nArr[a]]), ways: 1n }]
        : enumerateCellStatesBig(cellT[a], nArr[a]),
    );
    let totalStates = 1;
    let totalWays = 1n;
    for (let a = 0; a < M; a++) {
      totalStates *= perCell[a].length;
      if (cellK[a] > 1) totalWays *= bigComb(NArr[a], nArr[a]);
    }
    if (totalStates <= V13_EXACT_MAX_STATES) {
      const states: Array<{ ways: bigint; dir: Float64Array }> = [];
      const curCounts: Int32Array[] = new Array(M);
      const dfs = (a: number, ways: bigint) => {
        if (a === M) {
          loadCounts(curCounts);
          const dir = new Float64Array(9);
          evalDir9(dir, 0);
          states.push({ ways, dir });
          return;
        }
        const list = perCell[a];
        for (let i = 0; i < list.length; i++) {
          curCounts[a] = list[i].counts;
          dfs(a + 1, ways * list[i].ways);
        }
      };
      dfs(0, 1n);

      const K = states.length;
      const totF = Number(totalWays);
      const pMat = Array.from({ length: 9 }, () => new Float64Array(K));
      const obsP9 = new Float64Array(9).fill(1);
      for (let s = 0; s < 9; s++) {
        for (let i = 0; i < K; i++) {
          const v = states[i].dir[s];
          if (v <= 1e-12) { pMat[s][i] = 1; continue; }
          let w = 0n;
          for (let j = 0; j < K; j++) if (states[j].dir[s] >= v - 1e-12) w += states[j].ways;
          pMat[s][i] = Number(w) / totF;
        }
        if (obsDir[s] > 1e-12) {
          let w = 0n;
          for (let j = 0; j < K; j++) if (states[j].dir[s] >= obsDir[s] - 1e-12) w += states[j].ways;
          obsP9[s] = Number(w) / totF;
        }
      }

      const rGrp = Array.from({ length: 3 }, () => new Float64Array(K));
      const obsRGrp = new Float64Array(3).fill(1);
      for (let g = 0; g < 3; g++) {
        const [a, b, c] = groups[g];
        const fArr = new Float64Array(K);
        for (let i = 0; i < K; i++) fArr[i] = phi(pMat[a][i]) + phi(pMat[b][i]) + phi(pMat[c][i]);
        const fObs = phi(obsP9[a]) + phi(obsP9[b]) + phi(obsP9[c]);
        for (let i = 0; i < K; i++) {
          if (fArr[i] <= 1e-12) { rGrp[g][i] = 1; continue; }
          let w = 0n;
          for (let j = 0; j < K; j++) if (fArr[j] >= fArr[i] - 1e-12) w += states[j].ways;
          rGrp[g][i] = Number(w) / totF;
        }
        if (fObs > 1e-12) {
          let w = 0n;
          for (let j = 0; j < K; j++) if (fArr[j] >= fObs - 1e-12) w += states[j].ways;
          obsRGrp[g] = Number(w) / totF;
        }
      }

      const obsT = phi(obsRGrp[0]) + Math.max(phi(obsRGrp[1]), phi(obsRGrp[2]));
      if (obsT <= 1e-12) {
        return {
          paired: M,
          meanExcess,
          ceiling: 100,
          reason: "color",
          method: "exact-histogram",
          seed: null,
          permutations: K,
          pNumerator: "1",
          pDenominator: "1",
          omnibusP: 1,
          truncScore: 0,
          groupP: [obsRGrp[0], obsRGrp[1], obsRGrp[2]],
        };
      }
      let geWays = 0n;
      for (let i = 0; i < K; i++) {
        const ti = phi(rGrp[0][i]) + Math.max(phi(rGrp[1][i]), phi(rGrp[2][i]));
        if (ti >= obsT - 1e-12) geWays += states[i].ways;
      }
      const g = bigGcd(geWays, totalWays);
      const pNum = geWays / g, pDen = totalWays / g;
      return {
        paired: M,
        meanExcess,
        ceiling: 100,
        reason: "color",
        method: "exact-histogram",
        seed: null,
        permutations: K,
        pNumerator: pNum.toString(),
        pDenominator: pDen.toString(),
        omnibusP: Number(geWays) / totF,
        truncScore: obsT,
        groupP: [obsRGrp[0], obsRGrp[1], obsRGrp[2]],
      };
    }
  }

  // Stratified Monte Carlo (B = 3999, unbiased rejection sampling)
  const B = options?.permutations ?? V13_PERMUTATIONS;
  const usedSeed = options?.seed != null ? ((options.seed >>> 0) || 1) : generateIndependentSeed();
  const rng = createUnbiasedRng(usedSeed);
  const L = B + 1;
  const mat = new Float64Array(L * 9);
  mat.set(obsDir, 0);
  loadCounts(obsLocCounts);

  for (let b = 1; b <= B; b++) {
    const st = ++stampCounter;
    for (let idx = 0; idx < nonMonoCells.length; idx++) {
      const a = nonMonoCells[idx];
      const cu = cellU[a], loc = cellLocOfDraw[a];
      const al = actLoc[a], au = actUid[a], ac = actCnt[a];
      const tbl3 = comb3Tables[a];
      if (tbl3) {
        const pick = rng.randBelow(tbl3.count);
        const k0 = loc[tbl3.a[pick]], k1 = loc[tbl3.b[pick]], k2 = loc[tbl3.c[pick]];
        if (k0 === k1) {
          if (k0 === k2) {
            actLen[a] = 1; al[0] = k0; au[0] = cu[k0]; ac[0] = 3;
          } else {
            actLen[a] = 2; al[0] = k0; au[0] = cu[k0]; ac[0] = 2; al[1] = k2; au[1] = cu[k2]; ac[1] = 1;
          }
        } else if (k0 === k2) {
          actLen[a] = 2; al[0] = k0; au[0] = cu[k0]; ac[0] = 2; al[1] = k1; au[1] = cu[k1]; ac[1] = 1;
        } else if (k1 === k2) {
          actLen[a] = 2; al[0] = k0; au[0] = cu[k0]; ac[0] = 1; al[1] = k1; au[1] = cu[k1]; ac[1] = 2;
        } else {
          actLen[a] = 3;
          al[0] = k0; au[0] = cu[k0]; ac[0] = 1;
          al[1] = k1; au[1] = cu[k1]; ac[1] = 1;
          al[2] = k2; au[2] = cu[k2]; ac[2] = 1;
        }
        continue;
      }
      const tbl2 = comb2Tables[a];
      if (tbl2) {
        const pick = rng.randBelow(tbl2.count);
        const k0 = loc[tbl2.a[pick]], k1 = loc[tbl2.b[pick]];
        if (k0 === k1) {
          actLen[a] = 1; al[0] = k0; au[0] = cu[k0]; ac[0] = 2;
        } else {
          actLen[a] = 2; al[0] = k0; au[0] = cu[k0]; ac[0] = 1; al[1] = k1; au[1] = cu[k1]; ac[1] = 1;
        }
        continue;
      }
      const n = nArr[a], N = NArr[a], arr = workIdx[a];
      const ls = locStamp[a], lp = locPos[a];
      let len = 0;
      for (let i = 0; i < n; i++) {
        const j = i + rng.randBelow(N - i);
        const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        const k = loc[tmp];
        if (ls[k] !== st) {
          ls[k] = st; lp[k] = len; al[len] = k; au[len] = cu[k]; ac[len] = 1; len++;
        } else {
          ac[lp[k]]++;
        }
      }
      actLen[a] = len;
    }
    evalDir9(mat, b * 9);
  }

  const pCols = Array.from({ length: 9 }, () => new Float64Array(L));
  const col = new Float64Array(L);
  const order = new Int32Array(L);
  for (let s = 0; s < 9; s++) {
    for (let b = 0; b < L; b++) col[b] = mat[b * 9 + s];
    rankColDescToP(col, order, pCols[s], L);
  }
  const rCols = Array.from({ length: 3 }, () => new Float64Array(L));
  const fCol = new Float64Array(L);
  for (let g = 0; g < 3; g++) {
    const [a, bIdx, c] = groups[g];
    const pa = pCols[a], pb = pCols[bIdx], pc = pCols[c];
    for (let b = 0; b < L; b++) fCol[b] = phi(pa[b]) + phi(pb[b]) + phi(pc[b]);
    rankColDescToP(fCol, order, rCols[g], L);
  }
  const tCol = new Float64Array(L);
  for (let b = 0; b < L; b++) tCol[b] = phi(rCols[0][b]) + Math.max(phi(rCols[1][b]), phi(rCols[2][b]));

  const obsT = tCol[0];
  if (obsT <= 1e-12) {
    return {
      paired: M,
      meanExcess,
      ceiling: 100,
      reason: "color",
      method: "mc-stratified",
      seed: usedSeed,
      permutations: B,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      truncScore: 0,
      groupP: [rCols[0][0], rCols[1][0], rCols[2][0]],
    };
  }
  let ge = 1;
  for (let b = 1; b < L; b++) if (tCol[b] >= obsT - 1e-12) ge++;
  const pN = BigInt(ge), pD = BigInt(L), g = bigGcd(pN, pD);
  return {
    paired: M,
    meanExcess,
    ceiling: 100,
    reason: "color",
    method: "mc-stratified",
    seed: usedSeed,
    permutations: B,
    pNumerator: (pN / g).toString(),
    pDenominator: (pD / g).toString(),
    omnibusP: ge / L,
    truncScore: obsT,
    groupP: [rCols[0][0], rCols[1][0], rCols[2][0]],
  };
}

export function nominalDeductionC2(pNumerator: string, pDenominator: string): number {
  const num = BigInt(pNumerator);
  const den = BigInt(pDenominator);
  if (den <= 0n) return 0;
  const lhs = 4000n * num;
  let d = 0;
  for (let i = 0; i < V13_CUTS_4000.length; i++) {
    if (lhs <= BigInt(V13_CUTS_4000[i]) * den) d++;
  }
  return d;
}

export function scoreCandidate(before: number, channel: number, d: V13Diagnosis): number {
  const capped = d.ceiling < 100 ? Math.min(before, d.ceiling - channel) : before;
  if (d.paired < 16) return capped;
  const nom = nominalDeductionC2(d.pNumerator, d.pDenominator);
  const ded = Math.min(V13_MAX_DEDUCTION, nom, Math.max(0, capped + channel - 80));
  return capped - ded;
}
