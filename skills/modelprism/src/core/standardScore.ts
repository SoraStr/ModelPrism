import type { CellSummary, ProbeSample, StandardScoreEvidence } from "./types.js";

// Match the actual standard schedule. Other 60-call schedules (including a
// second-stage confirmation, English-only samples and stealth) use other cuts.
const TASKS = new Set([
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
]);

export function isStandard60(samples: readonly ProbeSample[], plannedCalls: number): boolean {
  if (plannedCalls !== 60 || samples.length > 60) return false;
  const trials = new Set<string>();
  const langs = new Set<string>();
  for (const s of samples) {
    if (
      !TASKS.has(s.task_id) ||
      (s.lang !== "en" && s.lang !== "zh") ||
      (s.temperature ?? 1) !== 1 ||
      ![1, 2, 3].includes(s.rep) ||
      (s.camouflage_variant && s.camouflage_variant !== "canonical") ||
      s.format !== (s.task_id.startsWith("hex_") ? "hex" : "rgb_triplet")
    )
      return false;
    const key = s.task_id + "|" + s.lang + "|" + s.rep;
    if (trials.has(key)) return false;
    trials.add(key);
    langs.add(s.lang);
  }
  // A failed request can leave a hole. It cannot create another trial or
  // count as support in the paired coverage check below.
  return langs.size === 2;
}

type Cells = Record<string, CellSummary>;
type RGB = readonly [number, number, number];

const FORMAT_PAIRS: readonly (readonly [string, string])[] = ["favorite", "random", "warm"].flatMap(
  (t) => (["en", "zh"] as const).map((l) => [`hex_${t}|${l}`, `rgb_${t}|${l}`] as const),
);
const LANG_PAIRS: readonly (readonly [string, string])[] = [...TASKS].map(
  (t) => [`${t}|en`, `${t}|zh`] as const,
);
const STANDARD_KEYS: readonly string[] = [...TASKS].flatMap((t) => [`${t}|en`, `${t}|zh`]).sort();
const STANDARD_KEY_IDX = new Map(STANDARD_KEYS.map((k, i) => [k, i]));
const STANDARD_RAND_FLAGS = STANDARD_KEYS.map((k) => k.includes("_random|"));
const STANDARD_LANG_IDX_PAIRS = LANG_PAIRS.map(
  ([a, b]) => [STANDARD_KEY_IDX.get(a)!, STANDARD_KEY_IDX.get(b)!] as const,
);
const STANDARD_FMT_IDX_PAIRS = FORMAT_PAIRS.map(
  ([a, b]) => [STANDARD_KEY_IDX.get(a)!, STANDARD_KEY_IDX.get(b)!] as const,
);

const RGB_SCALE = 100.0 / 255.0;
const V16_EXACT_MAX_STATES = 3999;
const V16_PERMUTATIONS = 19999;
const V16_CUTS_4000: readonly number[] = [500, 300, 200, 120, 60, 28];
const V16_MAX_DEDUCTION = 6;
const V16_DISP_SLOPE = 2.5;
const V16_DISP_THRESH = 2.4;
const V16_RAND_SLOPE = 1.35;
const V16_RAND_THRESH = 2.55;
const V16_PAIR_SLOPE = 1.8;
const V16_PAIR_THRESH = 3.0;

let msLatticeLut: Float64Array | null = null;
let msM1LatticeLut: Float64Array | null = null;
let fineM1LatticeLut: Float64Array | null = null;

function initLatticeLuts(): void {
  if (msLatticeLut) return;
  const maxD2 = 3 * 255 * 255;
  const ms = new Float64Array(maxD2 + 1);
  const msM1 = new Float64Array(maxD2 + 1);
  const fineM1 = new Float64Array(maxD2 + 1);
  ms[0] = 1;
  msM1[0] = 0;
  fineM1[0] = 0;
  const scale2 = RGB_SCALE * RGB_SCALE;
  for (let d2 = 1; d2 <= maxD2; d2++) {
    const sq = d2 * scale2;
    const e1 = sq < 700 ? Math.exp(-sq / 18) : 0;
    ms[d2] = 0.25 * (e1 + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
    const em1 = sq < 700 ? Math.expm1(-sq / 18) : -1;
    msM1[d2] = 0.25 * (-1 + em1 + Math.expm1(-sq / 450) + Math.expm1(-sq / 4050));
    fineM1[d2] = -0.5 + 0.5 * em1;
  }
  msLatticeLut = ms;
  msM1LatticeLut = msM1;
  fineM1LatticeLut = fineM1;
}

function tryLatticeRgb255(p: RGB): [number, number, number] | null {
  const r = Math.round(p[0] / RGB_SCALE);
  const g = Math.round(p[1] / RGB_SCALE);
  const b = Math.round(p[2] / RGB_SCALE);
  if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) return null;
  if (
    Math.abs(p[0] - r * RGB_SCALE) <= 1e-12 &&
    Math.abs(p[1] - g * RGB_SCALE) <= 1e-12 &&
    Math.abs(p[2] - b * RGB_SCALE) <= 1e-12
  ) {
    return [r, g, b];
  }
  return null;
}

function cmpRgb(a: RGB, b: RGB): number {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
  if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
  if (a[2] !== b[2]) return a[2] < b[2] ? -1 : 1;
  return 0;
}

function normalizeZero(x: number): number {
  return x === 0 ? 0 : x;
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

function sortSmallInPlace(arr: Int32Array, len: number): void {
  if (len === 3) {
    let a = arr[0], b = arr[1], c = arr[2];
    if (a > b) { const t = a; a = b; b = t; }
    if (b > c) { const t = b; b = c; c = t; }
    if (a > b) { const t = a; a = b; b = t; }
    arr[0] = a; arr[1] = b; arr[2] = c;
    return;
  }
  if (len === 2) {
    if (arr[0] > arr[1]) { const t = arr[0]; arr[0] = arr[1]; arr[1] = t; }
    return;
  }
  for (let i = 1; i < len; i++) {
    const v = arr[i];
    let j = i - 1;
    while (j >= 0 && arr[j] > v) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = v;
  }
}

function enumerateCellStates(
  t: Int32Array,
  n: number,
  obsCounts: Int32Array,
): { states: Array<{ sortedIds: Int32Array; ways: bigint }>; obsIdx: number } {
  const K = t.length;
  const states: Array<{ sortedIds: Int32Array; ways: bigint }> = [];
  const cur = new Int32Array(K);
  const rem = new Int32Array(K + 1);
  for (let k = K - 1; k >= 0; k--) rem[k] = rem[k + 1] + t[k];
  let obsIdx = -1;

  function pushState(ways: bigint): void {
    const sortedIds = new Int32Array(n);
    let pos = 0;
    let isObs = true;
    for (let u = 0; u < K; u++) {
      const c = cur[u];
      if (c !== obsCounts[u]) isObs = false;
      for (let r = 0; r < c; r++) sortedIds[pos++] = u;
    }
    if (isObs) obsIdx = states.length;
    states.push({ sortedIds, ways });
  }

  function dfs(k: number, left: number, ways: bigint): void {
    if (k === K - 1) {
      if (left <= t[k]) {
        cur[k] = left;
        pushState(ways * bigComb(t[k], left));
      }
      return;
    }
    const minX = Math.max(0, left - rem[k + 1]);
    const maxX = Math.min(t[k], left);
    for (let x = minX; x <= maxX; x++) {
      cur[k] = x;
      dfs(k + 1, left - x, ways * bigComb(t[k], x));
    }
  }
  dfs(0, n, 1n);
  return { states, obsIdx };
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
        a[idx] = i;
        b[idx] = j;
        c[idx] = k;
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
      a[idx] = i;
      b[idx] = j;
      idx++;
    }
  }
  tbl = { count, a, b };
  comb2Cache.set(N, tbl);
  return tbl;
}

function independentSeed(): number {
  const g = globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } };
  if (g.crypto && typeof g.crypto.getRandomValues === "function") {
    const buf = new Uint32Array(1);
    g.crypto.getRandomValues(buf);
    return (buf[0] >>> 0) || 1;
  }
  return ((Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0) || 1;
}

/** Exact IEEE-754 binary64 round-to-nearest-even conversion for positive BigInt fractions 0 < num <= den. */
export function exactBigRatioToDouble(num: bigint, den: bigint): number {
  if (den <= 0n) return 1;
  if (num >= den) return 1;
  if (num <= 0n) return 0;
  const bNum = num.toString(2).length;
  const bDen = den.toString(2).length;
  let e = bNum - bDen; // <= 0 since num < den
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
  while (remShift > 1022) {
    val *= 2 ** -1022;
    remShift -= 1022;
  }
  return val * 2 ** -remShift;
}

function canonicalWideExcess(x: readonly RGB[], y: readonly RGB[]): number {
  // Canonical sorted histogram accumulation: invariant to Q<->R swap and within-cell draw order
  const mapX = new Map<string, { c: RGB; n: number }>();
  const mapY = new Map<string, { c: RGB; n: number }>();
  for (let i = 0; i < x.length; i++) {
    const p = x[i];
    const k = `${p[0]},${p[1]},${p[2]}`;
    const cur = mapX.get(k);
    if (cur) cur.n++; else mapX.set(k, { c: p, n: 1 });
  }
  for (let j = 0; j < y.length; j++) {
    const p = y[j];
    const k = `${p[0]},${p[1]},${p[2]}`;
    const cur = mapY.get(k);
    if (cur) cur.n++; else mapY.set(k, { c: p, n: 1 });
  }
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
  const A = swap ? uy : ux;
  const B = swap ? ux : uy;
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

function nominalDeductionV16(pNumerator: string, pDenominator: string): number {
  const num = BigInt(pNumerator);
  const den = BigInt(pDenominator);
  if (den <= 0n) return 0;
  const lhs = 4000n * num;
  let d = 0;
  for (let i = 0; i < V16_CUTS_4000.length; i++) {
    if (lhs <= BigInt(V16_CUTS_4000[i]) * den) d++;
    else break;
  }
  return d;
}

function sparseHingeStat(
  zW: number,
  zX: number,
  zD: number,
  zDR: number,
  zLD: number,
  zLC: number,
  zFC: number,
): number {
  const wPos = zW > 0 ? zW : 0;
  const xPos = zX > 0 ? zX : 0;
  const dEx = Math.abs(zD) - V16_DISP_THRESH;
  const hD = dEx > 0 ? V16_DISP_SLOPE * dEx : 0;
  const drEx = Math.abs(zDR) - V16_RAND_THRESH;
  const hR = drEx > 0 ? V16_RAND_SLOPE * drEx : 0;
  const pair = Math.hypot(zLD > 0 ? zLD : 0, Math.abs(zFC), Math.abs(zLC));
  const pEx = pair - V16_PAIR_THRESH;
  const hP = pEx > 0 ? V16_PAIR_SLOPE * pEx : 0;
  return Math.hypot(wPos, xPos, hD, hR, hP);
}

/**
 * Exact-null single-stage exact-moment sparse-hinge permutation test (`standard60-v16`).
 * Uses anchored doubly-centered cross-cell kernels, orthogonal within-cell residual decomposition
 * (K-1 + expm1), centered exact-consistency residuals retaining monochromatic endpoints, full
 * Q<->R & color canonicalization, exact BigInt weighted histogram enumeration when
 * prod_c |A_c| <= 3999, and exact Besag-Clifford sequential Monte Carlo (B_max = 19999) otherwise.
 */
export function standardScoreEvidence(
  qIn: Cells,
  rIn: Cells,
  version: StandardScoreEvidence["version"] = "standard60-v16",
  options?: { seed?: number; permutations?: number },
): StandardScoreEvidence {
  initLatticeLuts();
  const rawActive: Array<{ stdIdx: number; x: RGB[]; y: RGB[] }> = [];
  for (let si = 0; si < STANDARD_KEYS.length; si++) {
    const key = STANDARD_KEYS[si];
    const xRaw = qIn[key]?.rgb_arr;
    const yRaw = rIn[key]?.rgb_arr;
    if (!xRaw || !yRaw) continue;
    const x: RGB[] = [];
    for (let i = 0; i < xRaw.length; i++) {
      const p = xRaw[i];
      if (isFiniteRgb(p)) x.push([normalizeZero(p[0]), normalizeZero(p[1]), normalizeZero(p[2])]);
    }
    const y: RGB[] = [];
    for (let j = 0; j < yRaw.length; j++) {
      const p = yRaw[j];
      if (isFiniteRgb(p)) y.push([normalizeZero(p[0]), normalizeZero(p[1]), normalizeZero(p[2])]);
    }
    if (x.length < 2 || y.length < 2) continue;
    rawActive.push({ stdIdx: si, x, y });
  }

  const M = rawActive.length;
  const ceiling = M < 12 ? 79 : M < 16 ? 84 : 100;
  if (M < 16) {
    let sumEx = 0;
    for (let c = 0; c < M; c++) {
      sumEx += canonicalWideExcess(rawActive[c].x, rawActive[c].y);
    }
    return {
      version,
      pairedCells: M,
      meanExcess: M > 0 ? sumEx / M : 0,
      ceiling,
      reason: "coverage",
      method: "exact-histogram",
      seed: null,
      permutations: 0,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      statScore: 0,
      withinZ: 0,
      crossZ: 0,
      dispZ: 0,
      dispRandZ: 0,
      pairNormZ: 0,
    };
  }

  // Global Q <-> R canonicalization
  let sumQ = 0;
  let sumR = 0;
  for (let c = 0; c < M; c++) {
    sumQ += rawActive[c].x.length;
    sumR += rawActive[c].y.length;
  }
  let swapSides = false;
  if (sumQ !== sumR) {
    swapSides = sumQ > sumR;
  } else {
    let depthCmp = 0;
    for (let c = 0; c < M; c++) {
      if (rawActive[c].x.length !== rawActive[c].y.length) {
        depthCmp = rawActive[c].x.length > rawActive[c].y.length ? 1 : -1;
        break;
      }
    }
    if (depthCmp !== 0) {
      swapSides = depthCmp > 0;
    } else {
      for (let c = 0; c < M; c++) {
        const sx = [...rawActive[c].x].sort(cmpRgb);
        const sy = [...rawActive[c].y].sort(cmpRgb);
        let cmp = 0;
        for (let i = 0; i < sx.length; i++) {
          cmp = cmpRgb(sx[i], sy[i]);
          if (cmp !== 0) break;
        }
        if (cmp !== 0) {
          swapSides = cmp > 0;
          break;
        }
      }
    }
  }
  if (swapSides) {
    for (let c = 0; c < M; c++) {
      const tmp = rawActive[c].x;
      rawActive[c].x = rawActive[c].y;
      rawActive[c].y = tmp;
    }
  }

  // Canonical lexicographic global color deduplication
  const colorKeyMap = new Map<string, RGB>();
  for (let c = 0; c < M; c++) {
    for (const p of rawActive[c].x) {
      const k = `${p[0]},${p[1]},${p[2]}`;
      if (!colorKeyMap.has(k)) colorKeyMap.set(k, p);
    }
    for (const p of rawActive[c].y) {
      const k = `${p[0]},${p[1]},${p[2]}`;
      if (!colorKeyMap.has(k)) colorKeyMap.set(k, p);
    }
  }
  const globalColors = Array.from(colorKeyMap.values()).sort(cmpRgb);
  const U = globalColors.length;
  const globalIdByKey = new Map<string, number>();
  const globalLat: Array<[number, number, number] | null> = new Array(U);
  for (let g = 0; g < U; g++) {
    const p = globalColors[g];
    globalIdByKey.set(`${p[0]},${p[1]},${p[2]}`, g);
    globalLat[g] = tryLatticeRgb255(p);
  }

  const msLut = msLatticeLut!;
  const msM1Lut = msM1LatticeLut!;
  const fineM1Lut = fineM1LatticeLut!;

  const getMs = (ga: number, gb: number): number => {
    if (ga === gb) return 1;
    const la = globalLat[ga];
    const lb = globalLat[gb];
    if (la && lb) {
      const dr = la[0] - lb[0], dg = la[1] - lb[1], db = la[2] - lb[2];
      return msLut[dr * dr + dg * dg + db * db];
    }
    const a = globalColors[ga], b = globalColors[gb];
    const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    return 0.25 * (Math.exp(-sq / 18) + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
  };
  const getMsM1 = (ga: number, gb: number): number => {
    if (ga === gb) return 0;
    const la = globalLat[ga];
    const lb = globalLat[gb];
    if (la && lb) {
      const dr = la[0] - lb[0], dg = la[1] - lb[1], db = la[2] - lb[2];
      return msM1Lut[dr * dr + dg * dg + db * db];
    }
    const a = globalColors[ga], b = globalColors[gb];
    const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    const em1 = sq < 700 ? Math.expm1(-sq / 18) : -1;
    return 0.25 * (-1 + em1 + Math.expm1(-sq / 450) + Math.expm1(-sq / 4050));
  };
  const getFineM1 = (ga: number, gb: number): number => {
    if (ga === gb) return 0;
    const la = globalLat[ga];
    const lb = globalLat[gb];
    if (la && lb) {
      const dr = la[0] - lb[0], dg = la[1] - lb[1], db = la[2] - lb[2];
      return fineM1Lut[dr * dr + dg * dg + db * db];
    }
    const a = globalColors[ga], b = globalColors[gb];
    const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    const em1 = sq < 700 ? Math.expm1(-sq / 18) : -1;
    return -0.5 + 0.5 * em1;
  };

  let sumExcess = 0;
  let sumVarW = 0;
  let sumVarD = 0;
  let sumVarDR = 0;
  const stdToActive = new Int32Array(20).fill(-1);
  const nonConstIndices: number[] = [];
  let exactTotalStates = 1;

  const cells: Array<{
    n: number;
    m: number;
    N: number;
    s: number;
    isRand: boolean;
    isConst: boolean;
    Uc: number;
    localGlobalIds: Int32Array;
    t: Int32Array;
    obsCounts: Int32Array;
    obsSortedIds: Int32Array;
    poolLocalIds: Int32Array;
    anchor: number;
    eFineScaled: Float64Array;
    rMsScaled: Float64Array;
    eMsScaled: Float64Array;
    hasQuadD: boolean;
    comb3: CombTable3 | null;
    comb2: CombTable2 | null;
  }> = [];

  for (let c = 0; c < M; c++) {
    const rc = rawActive[c];
    stdToActive[rc.stdIdx] = c;
    const n = rc.x.length;
    const m = rc.y.length;
    const N = n + m;
    const s = N / (n * m);
    const isRand = STANDARD_RAND_FLAGS[rc.stdIdx];

    const qMap = new Map<number, number>();
    const rMap = new Map<number, number>();
    const unionSet = new Set<number>();
    for (let i = 0; i < n; i++) {
      const gid = globalIdByKey.get(`${rc.x[i][0]},${rc.x[i][1]},${rc.x[i][2]}`)!;
      qMap.set(gid, (qMap.get(gid) ?? 0) + 1);
      unionSet.add(gid);
    }
    for (let j = 0; j < m; j++) {
      const gid = globalIdByKey.get(`${rc.y[j][0]},${rc.y[j][1]},${rc.y[j][2]}`)!;
      rMap.set(gid, (rMap.get(gid) ?? 0) + 1);
      unionSet.add(gid);
    }
    const localGlobalIds = Int32Array.from(Array.from(unionSet).sort((a, b) => a - b));
    const Uc = localGlobalIds.length;
    const t = new Int32Array(Uc);
    const obsCounts = new Int32Array(Uc);
    const rCounts = new Int32Array(Uc);
    const obsSortedIds = new Int32Array(n);
    const poolLocalIds = new Int32Array(N);

    let obsPos = 0;
    let poolPos = 0;
    let anchor = 0;
    let anchorCount = -1;
    for (let u = 0; u < Uc; u++) {
      const gid = localGlobalIds[u];
      const qc = qMap.get(gid) ?? 0;
      const rcN = rMap.get(gid) ?? 0;
      const tot = qc + rcN;
      obsCounts[u] = qc;
      rCounts[u] = rcN;
      t[u] = tot;
      if (tot > anchorCount) {
        anchorCount = tot;
        anchor = u;
      }
      for (let k = 0; k < qc; k++) obsSortedIds[obsPos++] = u;
      for (let k = 0; k < tot; k++) poolLocalIds[poolPos++] = u;
    }

    // Canonical meanExcess (invariant to Q<->R and draw order)
    let wideSum = 0;
    for (let u = 0; u < Uc; u++) {
      const qc = obsCounts[u];
      if (qc === 0) continue;
      const gu = localGlobalIds[u];
      const cu = globalColors[gu];
      for (let v = 0; v < Uc; v++) {
        const rcN = rCounts[v];
        if (rcN === 0) continue;
        const gv = localGlobalIds[v];
        if (gu === gv) {
          wideSum += qc * rcN;
        } else {
          const cv = globalColors[gv];
          const sq = (cu[0] - cv[0]) ** 2 + (cu[1] - cv[1]) ** 2 + (cu[2] - cv[2]) ** 2;
          wideSum += qc * rcN * Math.exp(-sq / 4050);
        }
      }
    }
    sumExcess += Math.max(0, 0.8 - wideSum / (n * m));

    const isConst = Uc === 1;
    const eFineScaled = new Float64Array(Uc * Uc);
    const rMsScaled = new Float64Array(Uc);
    const eMsScaled = new Float64Array(Uc * Uc);
    const cW = 2 * (1 / (n * (n - 1)) + 1 / (m * (m - 1)) + 2 / (n * m));
    const cDL = 2 * s;
    const cDF = 2 * (1 / (n * (n - 1)) - 1 / (m * (m - 1)));
    const hasQuadD = n !== m;

    if (!isConst) {
      nonConstIndices.push(c);
      if (exactTotalStates <= V16_EXACT_MAX_STATES) {
        const cellStates = countBoundedCompositions(t, n, V16_EXACT_MAX_STATES + 1);
        const prod = exactTotalStates * cellStates;
        exactTotalStates = prod > V16_EXACT_MAX_STATES ? V16_EXACT_MAX_STATES + 1 : prod;
      }

      const kfM1 = new Float64Array(Uc * Uc);
      const kmM1 = new Float64Array(Uc * Uc);
      const rowF = new Float64Array(Uc);
      const rowM = new Float64Array(Uc);
      for (let u = 0; u < Uc; u++) {
        const gu = localGlobalIds[u];
        for (let v = u + 1; v < Uc; v++) {
          const gv = localGlobalIds[v];
          const vf = getFineM1(gu, gv);
          const vm = getMsM1(gu, gv);
          kfM1[u * Uc + v] = kfM1[v * Uc + u] = vf;
          kmM1[u * Uc + v] = kmM1[v * Uc + u] = vm;
          rowF[u] += t[v] * vf;
          rowF[v] += t[u] * vf;
          rowM[u] += t[v] * vm;
          rowM[v] += t[u] * vm;
        }
      }
      let sumRowF = 0, sumRowM = 0;
      for (let u = 0; u < Uc; u++) {
        sumRowF += t[u] * rowF[u];
        sumRowM += t[u] * rowM[u];
      }
      const gF = sumRowF / (N * (N - 1));
      const gM = sumRowM / (N * (N - 1));
      const rF = new Float64Array(Uc);
      const rM = new Float64Array(Uc);
      for (let u = 0; u < Uc; u++) {
        rF[u] = (rowF[u] - (N - 1) * gF) / (N - 2);
        rM[u] = (rowM[u] - (N - 1) * gM) / (N - 2);
        rMsScaled[u] = cDL * rM[u];
      }

      let sumF2 = 0, sumM2 = 0, sumRL2 = 0;
      for (let u = 0; u < Uc; u++) {
        sumRL2 += t[u] * rM[u] * rM[u];
        const eFuu = -gF - 2 * rF[u];
        const eMuu = -gM - 2 * rM[u];
        eFineScaled[u * Uc + u] = cW * eFuu;
        eMsScaled[u * Uc + u] = cDF * eMuu;
        const diagPairs = t[u] * (t[u] - 1) * 0.5;
        sumF2 += diagPairs * eFuu * eFuu;
        sumM2 += diagPairs * eMuu * eMuu;
        for (let v = u + 1; v < Uc; v++) {
          const eFuv = kfM1[u * Uc + v] - gF - rF[u] - rF[v];
          const eMuv = kmM1[u * Uc + v] - gM - rM[u] - rM[v];
          eFineScaled[u * Uc + v] = eFineScaled[v * Uc + u] = cW * eFuv;
          eMsScaled[u * Uc + v] = eMsScaled[v * Uc + u] = cDF * eMuv;
          const offPairs = t[u] * t[v];
          sumF2 += offPairs * eFuv * eFuv;
          sumM2 += offPairs * eMuv * eMuv;
        }
      }
      const vFCoeff = (n * (n - 1) * m * (m - 1)) / (N * (N - 1) * (N - 2) * (N - 3));
      const vLCoeff = (n * m) / (N * (N - 1));
      sumVarW += cW * cW * vFCoeff * sumF2;
      const vD = cDL * cDL * vLCoeff * sumRL2 + (hasQuadD ? cDF * cDF * vFCoeff * sumM2 : 0);
      sumVarD += vD;
      if (isRand) sumVarDR += vD;
    }

    cells.push({
      n, m, N, s, isRand, isConst, Uc, localGlobalIds, t, obsCounts, obsSortedIds, poolLocalIds,
      anchor, eFineScaled, rMsScaled, eMsScaled, hasQuadD,
      comb3: n === 3 ? getComb3(N) : null,
      comb2: n === 2 ? getComb2(N) : null,
    });
  }

  const meanExcess = sumExcess / M;
  if (nonConstIndices.length === 0) {
    return {
      version,
      pairedCells: M,
      meanExcess,
      ceiling,
      reason: "color",
      method: "exact-histogram",
      seed: null,
      permutations: 1,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      statScore: 0,
      withinZ: 0,
      crossZ: 0,
      dispZ: 0,
      dispRandZ: 0,
      pairNormZ: 0,
    };
  }

  const langPairSet = new Set<number>();
  for (const [sa, sb] of STANDARD_LANG_IDX_PAIRS) {
    const ai = stdToActive[sa];
    const bi = stdToActive[sb];
    if (ai < 0 || bi < 0) continue;
    langPairSet.add(Math.min(ai, bi) * 32 + Math.max(ai, bi));
  }

  let sumVarX = 0;
  let sumVarLD = 0;
  const crossBlocks: Array<{ a: number; b: number; Ub: number; isLangPair: boolean; S: Float64Array }> = [];
  for (let ia = 0; ia < nonConstIndices.length; ia++) {
    const a = nonConstIndices[ia];
    const ca = cells[a];
    const Ua = ca.Uc;
    const ga0 = ca.localGlobalIds[ca.anchor];
    for (let ib = ia + 1; ib < nonConstIndices.length; ib++) {
      const b = nonConstIndices[ib];
      const cb = cells[b];
      const Ub = cb.Uc;
      const gb0 = cb.localGlobalIds[cb.anchor];

      const k00 = getMs(ga0, gb0);
      const kAnchorA = new Float64Array(Ua);
      const kAnchorB = new Float64Array(Ub);
      for (let u = 0; u < Ua; u++) kAnchorA[u] = getMs(ca.localGlobalIds[u], gb0);
      for (let v = 0; v < Ub; v++) kAnchorB[v] = getMs(ga0, cb.localGlobalIds[v]);

      const Kp = new Float64Array(Ua * Ub);
      const rowMean = new Float64Array(Ua);
      const colMean = new Float64Array(Ub);
      for (let u = 0; u < Ua; u++) {
        const gu = ca.localGlobalIds[u];
        const ku0 = kAnchorA[u];
        const ro = u * Ub;
        let rs = 0;
        for (let v = 0; v < Ub; v++) {
          const val = getMs(gu, cb.localGlobalIds[v]) - ku0 - (kAnchorB[v] - k00);
          Kp[ro + v] = val;
          rs += cb.t[v] * val;
          colMean[v] += ca.t[u] * val;
        }
        rowMean[u] = rs / cb.N;
      }
      let grand = 0;
      for (let u = 0; u < Ua; u++) grand += ca.t[u] * rowMean[u];
      grand /= ca.N;
      for (let v = 0; v < Ub; v++) colMean[v] /= ca.N;

      const S = new Float64Array(Ua * Ub);
      const sProd = ca.s * cb.s;
      let frob2 = 0;
      for (let u = 0; u < Ua; u++) {
        const ro = u * Ub;
        const rm = rowMean[u];
        const tau = ca.t[u];
        for (let v = 0; v < Ub; v++) {
          const cVal = Kp[ro + v] - rm - colMean[v] + grand;
          S[ro + v] = sProd * cVal;
          frob2 += tau * cb.t[v] * cVal * cVal;
        }
      }
      const vDot = (sProd / ((ca.N - 1) * (cb.N - 1))) * frob2;
      const isLangPair = langPairSet.has(a * 32 + b);
      sumVarX += vDot;
      if (isLangPair) sumVarLD += vDot;
      crossBlocks.push({ a, b, Ub, isLangPair, S });
    }
  }

  type ConsPair = {
    a: number;
    b: number;
    Ub: number;
    sAlpha: Float64Array;
    sBeta: Float64Array;
    hasQuad: boolean;
    qC: Float64Array | null;
  };

  function buildConsPair(a: number, b: number): { pair: ConsPair; vDel: number } | null {
    const ca = cells[a];
    const cb = cells[b];
    if (ca.isConst && cb.isConst) return null;
    const Ua = ca.Uc;
    const Ub = cb.Uc;
    const matchA = new Int32Array(Ua).fill(-1);
    const matchB = new Int32Array(Ub).fill(-1);
    let iu = 0, iv = 0;
    while (iu < Ua && iv < Ub) {
      const gu = ca.localGlobalIds[iu];
      const gv = cb.localGlobalIds[iv];
      if (gu === gv) { matchA[iu] = iv; matchB[iv] = iu; iu++; iv++; }
      else if (gu < gv) iu++;
      else iv++;
    }
    let kMean = 0;
    for (let u = 0; u < Ua; u++) {
      const mv = matchA[u];
      if (mv >= 0) kMean += (ca.t[u] / ca.N) * (cb.t[mv] / cb.N);
    }
    const alpha = new Float64Array(Ua);
    const beta = new Float64Array(Ub);
    const sAlpha = new Float64Array(Ua);
    const sBeta = new Float64Array(Ub);
    let sumA2 = 0, sumB2 = 0;
    for (let u = 0; u < Ua; u++) {
      const mv = matchA[u];
      const al = (mv >= 0 ? cb.t[mv] / cb.N : 0) - kMean;
      alpha[u] = al;
      sAlpha[u] = ca.s * al;
      sumA2 += ca.t[u] * al * al;
    }
    for (let v = 0; v < Ub; v++) {
      const mu = matchB[v];
      const be = (mu >= 0 ? ca.t[mu] / ca.N : 0) - kMean;
      beta[v] = be;
      sBeta[v] = cb.s * be;
      sumB2 += cb.t[v] * be * be;
    }
    const coeff = 1 / (ca.n * cb.n) - 1 / (ca.m * cb.m);
    const hasQuad = coeff !== 0 && !ca.isConst && !cb.isConst;
    let qC: Float64Array | null = null;
    let frob2 = 0;
    if (hasQuad) {
      qC = new Float64Array(Ua * Ub);
      for (let u = 0; u < Ua; u++) {
        const mv = matchA[u];
        const ro = u * Ub;
        const al = alpha[u];
        const tau = ca.t[u];
        for (let v = 0; v < Ub; v++) {
          const cVal = (mv === v ? 1 : 0) - kMean - al - beta[v];
          qC[ro + v] = coeff * cVal;
          frob2 += tau * cb.t[v] * cVal * cVal;
        }
      }
    }
    const cA = ca.N / (ca.n * ca.m * (ca.N - 1));
    const cB = cb.N / (cb.n * cb.m * (cb.N - 1));
    const vA = (ca.n * ca.m) / (ca.N * (ca.N - 1));
    const vB = (cb.n * cb.m) / (cb.N * (cb.N - 1));
    const vDel = cA * sumA2 + cB * sumB2 + (hasQuad ? coeff * coeff * vA * vB * frob2 : 0);
    if (vDel <= 0) return null;
    return { pair: { a, b, Ub, sAlpha, sBeta, hasQuad, qC }, vDel };
  }

  let sumVarLC = 0;
  let sumVarFC = 0;
  const langConsPairs: ConsPair[] = [];
  const fmtConsPairs: ConsPair[] = [];
  for (const [sa, sb] of STANDARD_LANG_IDX_PAIRS) {
    const ai = stdToActive[sa], bi = stdToActive[sb];
    if (ai < 0 || bi < 0) continue;
    const built = buildConsPair(ai, bi);
    if (built) { langConsPairs.push(built.pair); sumVarLC += built.vDel; }
  }
  for (const [sa, sb] of STANDARD_FMT_IDX_PAIRS) {
    const ai = stdToActive[sa], bi = stdToActive[sb];
    if (ai < 0 || bi < 0) continue;
    const built = buildConsPair(ai, bi);
    if (built) { fmtConsPairs.push(built.pair); sumVarFC += built.vDel; }
  }

  const sdW = sumVarW > 1e-18 ? Math.sqrt(sumVarW) : 0;
  const sdX = sumVarX > 1e-18 ? Math.sqrt(sumVarX) : 0;
  const sdD = sumVarD > 1e-18 ? Math.sqrt(sumVarD) : 0;
  const sdDR = sumVarDR > 1e-18 ? Math.sqrt(sumVarDR) : 0;
  const sdLD = sumVarLD > 1e-18 ? Math.sqrt(sumVarLD) : 0;
  const sdLC = sumVarLC > 1e-18 ? Math.sqrt(sumVarLC) : 0;
  const sdFC = sumVarFC > 1e-18 ? Math.sqrt(sumVarFC) : 0;

  function evalZAndStat(picked: readonly Int32Array[]) {
    let sW = 0, sD = 0, sDR = 0;
    for (let k = 0; k < nonConstIndices.length; k++) {
      const c = nonConstIndices[k];
      const cell = cells[c];
      const p = picked[c];
      const n = cell.n;
      const Uc = cell.Uc;
      const eF = cell.eFineScaled;
      const rM = cell.rMsScaled;
      let lM = 0, fF = 0;
      if (n === 3) {
        const p0 = p[0], p1 = p[1], p2 = p[2];
        lM = rM[p0] + rM[p1] + rM[p2];
        fF = eF[p0 * Uc + p1] + eF[p0 * Uc + p2] + eF[p1 * Uc + p2];
        if (cell.hasQuadD) {
          const eM = cell.eMsScaled;
          lM += eM[p0 * Uc + p1] + eM[p0 * Uc + p2] + eM[p1 * Uc + p2];
        }
      } else if (n === 2) {
        const p0 = p[0], p1 = p[1];
        lM = rM[p0] + rM[p1];
        fF = eF[p0 * Uc + p1];
        if (cell.hasQuadD) lM += cell.eMsScaled[p0 * Uc + p1];
      } else {
        const eM = cell.eMsScaled;
        const qD = cell.hasQuadD;
        for (let i = 0; i < n; i++) {
          const pi = p[i];
          lM += rM[pi];
          const ro = pi * Uc;
          for (let j = i + 1; j < n; j++) {
            const pj = p[j];
            fF += eF[ro + pj];
            if (qD) lM += eM[ro + pj];
          }
        }
      }
      sW += fF;
      sD += lM;
      if (cell.isRand) sDR += lM;
    }

    let sX = 0, sLD = 0;
    for (let k = 0; k < crossBlocks.length; k++) {
      const blk = crossBlocks[k];
      const pa = picked[blk.a], pb = picked[blk.b];
      const na = pa.length, nb = pb.length, Ub = blk.Ub, S = blk.S;
      let dot = 0;
      if (na === 3 && nb === 3) {
        const b0 = pb[0], b1 = pb[1], b2 = pb[2];
        const r0 = pa[0] * Ub, r1 = pa[1] * Ub, r2 = pa[2] * Ub;
        dot =
          S[r0 + b0] + S[r0 + b1] + S[r0 + b2] +
          S[r1 + b0] + S[r1 + b1] + S[r1 + b2] +
          S[r2 + b0] + S[r2 + b1] + S[r2 + b2];
      } else {
        for (let i = 0; i < na; i++) {
          const ro = pa[i] * Ub;
          for (let j = 0; j < nb; j++) dot += S[ro + pb[j]];
        }
      }
      sX += dot;
      if (blk.isLangPair) sLD += dot;
    }

    let sLC = 0;
    for (let k = 0; k < langConsPairs.length; k++) {
      const cp = langConsPairs[k];
      const pa = picked[cp.a], pb = picked[cp.b];
      let val = 0;
      for (let i = 0; i < pa.length; i++) val += cp.sAlpha[pa[i]];
      for (let j = 0; j < pb.length; j++) val += cp.sBeta[pb[j]];
      if (cp.hasQuad) {
        const qC = cp.qC!, Ub = cp.Ub;
        for (let i = 0; i < pa.length; i++) {
          const ro = pa[i] * Ub;
          for (let j = 0; j < pb.length; j++) val += qC[ro + pb[j]];
        }
      }
      sLC += val;
    }

    let sFC = 0;
    for (let k = 0; k < fmtConsPairs.length; k++) {
      const cp = fmtConsPairs[k];
      const pa = picked[cp.a], pb = picked[cp.b];
      let val = 0;
      for (let i = 0; i < pa.length; i++) val += cp.sAlpha[pa[i]];
      for (let j = 0; j < pb.length; j++) val += cp.sBeta[pb[j]];
      if (cp.hasQuad) {
        const qC = cp.qC!, Ub = cp.Ub;
        for (let i = 0; i < pa.length; i++) {
          const ro = pa[i] * Ub;
          for (let j = 0; j < pb.length; j++) val += qC[ro + pb[j]];
        }
      }
      sFC += val;
    }

    const zW = sdW > 0 ? sW / sdW : 0;
    const zX = sdX > 0 ? sX / sdX : 0;
    const zD = sdD > 0 ? sD / sdD : 0;
    const zDR = sdDR > 0 ? sDR / sdDR : 0;
    const zLD = sdLD > 0 ? sLD / sdLD : 0;
    const zLC = sdLC > 0 ? sLC / sdLC : 0;
    const zFC = sdFC > 0 ? sFC / sdFC : 0;
    return {
      zW,
      zX,
      zD,
      zDR,
      pairNormZ: Math.hypot(zLD > 0 ? zLD : 0, Math.abs(zFC), Math.abs(zLC)),
      stat: sparseHingeStat(zW, zX, zD, zDR, zLD, zLC, zFC),
    };
  }

  const obsPicked = cells.map((c) => c.obsSortedIds);
  const obs = evalZAndStat(obsPicked);
  const obsT = obs.stat;
  const reason: "exact" | "color" = obs.zW >= obs.zX ? "exact" : "color";

  // Exact weighted histogram enumeration when prod_c |A_c| <= 3999
  if (exactTotalStates <= V16_EXACT_MAX_STATES) {
    const ncStates = nonConstIndices.map((c) => enumerateCellStates(cells[c].t, cells[c].n, cells[c].obsCounts));
    let expectedWeight = 1n;
    let constWeight = 1n;
    for (let c = 0; c < M; c++) {
      const cw = bigComb(cells[c].N, cells[c].n);
      expectedWeight *= cw;
      if (cells[c].isConst) constWeight *= cw;
    }

    const curPicked = cells.map((c) => c.obsSortedIds);
    let totalWeight = 0n;
    let geWeight = 0n;
    let observedFound = false;
    let observedWeight = 0n;

    const dfs = (idx: number, wAcc: bigint, isObsSoFar: boolean): void => {
      if (idx === nonConstIndices.length) {
        totalWeight += wAcc;
        if (isObsSoFar) {
          observedFound = true;
          observedWeight = wAcc;
          geWeight += wAcc;
          return;
        }
        if (evalZAndStat(curPicked).stat >= obsT - 1e-12) geWeight += wAcc;
        return;
      }
      const c = nonConstIndices[idx];
      const stInfo = ncStates[idx];
      const states = stInfo.states;
      for (let s = 0; s < states.length; s++) {
        curPicked[c] = states[s].sortedIds;
        dfs(idx + 1, wAcc * states[s].ways, isObsSoFar && s === stInfo.obsIdx);
      }
    };
    dfs(0, constWeight, true);

    if (totalWeight !== expectedWeight || !observedFound || geWeight < observedWeight || geWeight > totalWeight) {
      throw new Error("standard60-v16 exact-histogram invariant violation");
    }
    let pNumerator = "1";
    let pDenominator = "1";
    let omnibusP = 1;
    if (obsT > 1e-12) {
      const g = bigGcd(geWeight, totalWeight);
      const rNum = geWeight / g;
      const rDen = totalWeight / g;
      pNumerator = rNum.toString();
      pDenominator = rDen.toString();
      omnibusP = exactBigRatioToDouble(rNum, rDen);
    }
    return {
      version,
      pairedCells: M,
      meanExcess,
      ceiling,
      reason,
      method: "exact-histogram",
      seed: null,
      permutations: exactTotalStates,
      pNumerator,
      pDenominator,
      omnibusP,
      statScore: obsT,
      withinZ: obs.zW,
      crossZ: obs.zX,
      dispZ: Math.abs(obs.zD),
      dispRandZ: Math.abs(obs.zDR),
      pairNormZ: obs.pairNormZ,
    };
  }

  // Exact Besag-Clifford (1991) sequential Monte Carlo stopping at hStop = floor(B / 8) + 1 exceedances
  const B = options?.permutations ?? V16_PERMUTATIONS;
  const seed = options?.seed !== undefined ? (options.seed >>> 0) || 1 : independentSeed();
  if (obsT <= 1e-12) {
    return {
      version,
      pairedCells: M,
      meanExcess,
      ceiling,
      reason,
      method: "mc-stratified",
      seed,
      permutations: B,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      statScore: 0,
      withinZ: obs.zW,
      crossZ: obs.zX,
      dispZ: Math.abs(obs.zD),
      dispRandZ: Math.abs(obs.zDR),
      pairNormZ: obs.pairNormZ,
    };
  }

  const hStop = Math.floor(B / 8) + 1;
  const obsThresh = obsT - 1e-12;
  const allN3 = cells.every((c) => c.n === 3);

  // Inline xoshiro128** seeded via SplitMix32
  let sm = (seed >>> 0) || 1;
  const splitMix = () => {
    sm = (sm + 0x9e3779b9) >>> 0;
    let z = sm;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  let s0 = splitMix(),
    s1 = splitMix(),
    s2 = splitMix(),
    s3 = splitMix();
  const randBelowFast = (bound: number, thresh: number): number => {
    while (true) {
      const t = Math.imul(s1, 5) >>> 0;
      const r = Math.imul(((t << 7) | (t >>> 25)) >>> 0, 9) >>> 0;
      const u = (s1 << 9) >>> 0;
      s2 ^= s0;
      s3 ^= s1;
      s1 ^= s2;
      s0 ^= s3;
      s2 ^= u;
      s3 = ((s3 << 11) | (s3 >>> 21)) >>> 0;
      if (r >= thresh) return r % bound;
    }
  };

  let exceed = 0;
  let executed = B;

  if (allN3) {
    // Zero-allocation flat typed-array fast path (exact 0-ULP floating-point addition order match to evalZAndStat)
    const pk3 = new Int32Array(M * 3);
    for (let c = 0; c < M; c++) {
      const obsIds = cells[c].obsSortedIds;
      pk3[c * 3] = obsIds[0];
      pk3[c * 3 + 1] = obsIds[1];
      pk3[c * 3 + 2] = obsIds[2];
    }
    const nNC = nonConstIndices.length;
    const ncBase3 = new Int32Array(nNC);
    const ncUc = new Int32Array(nNC);
    const ncRand = new Uint8Array(nNC);
    const ncHasQuad = new Uint8Array(nNC);
    const ncCount = new Int32Array(nNC);
    const ncThresh = new Uint32Array(nNC);
    const ncCombA: Uint8Array[] = new Array(nNC);
    const ncCombB: Uint8Array[] = new Array(nNC);
    const ncCombC: Uint8Array[] = new Array(nNC);
    const ncPoolIds: Int32Array[] = new Array(nNC);
    const ncPools: (Int32Array | null)[] = new Array(nNC);
    const ncN = new Int32Array(nNC);
    const ncROff = new Int32Array(nNC);
    const ncEOff = new Int32Array(nNC);
    let totR = 0, totE = 0;
    for (let k = 0; k < nNC; k++) {
      const c = nonConstIndices[k];
      const cell = cells[c];
      ncBase3[k] = c * 3;
      ncUc[k] = cell.Uc;
      ncRand[k] = cell.isRand ? 1 : 0;
      ncHasQuad[k] = cell.hasQuadD ? 1 : 0;
      ncPoolIds[k] = cell.poolLocalIds;
      ncN[k] = cell.N;
      if (cell.comb3) {
        ncCount[k] = cell.comb3.count;
        ncThresh[k] = (0x100000000 - cell.comb3.count) % cell.comb3.count;
        ncCombA[k] = cell.comb3.a;
        ncCombB[k] = cell.comb3.b;
        ncCombC[k] = cell.comb3.c;
        ncPools[k] = null;
      } else {
        ncCount[k] = 0;
        ncThresh[k] = 0;
        ncPools[k] = Int32Array.from({ length: cell.N }, (_, i) => i);
      }
      ncROff[k] = totR;
      totR += cell.Uc;
      ncEOff[k] = totE;
      totE += cell.Uc * cell.Uc;
    }
    const flatR = new Float64Array(totR);
    const flatEF = new Float64Array(totE);
    const flatEM = new Float64Array(totE);
    for (let k = 0; k < nNC; k++) {
      const cell = cells[nonConstIndices[k]];
      flatR.set(cell.rMsScaled, ncROff[k]);
      flatEF.set(cell.eFineScaled, ncEOff[k]);
      if (cell.hasQuadD) flatEM.set(cell.eMsScaled, ncEOff[k]);
    }

    const nCB = crossBlocks.length;
    const cbA3 = new Int32Array(nCB);
    const cbB3 = new Int32Array(nCB);
    const cbUb = new Int32Array(nCB);
    const cbLang = new Uint8Array(nCB);
    const cbOff = new Int32Array(nCB);
    let totS = 0;
    for (let k = 0; k < nCB; k++) {
      const blk = crossBlocks[k];
      cbA3[k] = blk.a * 3;
      cbB3[k] = blk.b * 3;
      cbUb[k] = blk.Ub;
      cbLang[k] = blk.isLangPair ? 1 : 0;
      cbOff[k] = totS;
      totS += blk.S.length;
    }
    const flatS = new Float64Array(totS);
    for (let k = 0; k < nCB; k++) flatS.set(crossBlocks[k].S, cbOff[k]);

    const nLC = langConsPairs.length;
    const nFC = fmtConsPairs.length;

    for (let b = 0; b < B; b++) {
      for (let k = 0; k < nNC; k++) {
        const base = ncBase3[k];
        const poolIds = ncPoolIds[k];
        const cnt = ncCount[k];
        if (cnt > 0) {
          const r = randBelowFast(cnt, ncThresh[k]);
          pk3[base] = poolIds[ncCombA[k][r]];
          pk3[base + 1] = poolIds[ncCombB[k][r]];
          pk3[base + 2] = poolIds[ncCombC[k][r]];
        } else {
          const pool = ncPools[k]!;
          const N = ncN[k];
          for (let i = 0; i < 3; i++) {
            const span = N - i;
            const j = i + randBelowFast(span, (0x100000000 - span) % span);
            const tmp = pool[i];
            pool[i] = pool[j];
            pool[j] = tmp;
            pk3[base + i] = poolIds[pool[i]];
          }
          let a0 = pk3[base], a1 = pk3[base + 1], a2 = pk3[base + 2];
          if (a1 < a0) { const t = a0; a0 = a1; a1 = t; }
          if (a2 < a1) { const t = a1; a1 = a2; a2 = t; if (a1 < a0) { const t2 = a0; a0 = a1; a1 = t2; } }
          pk3[base] = a0; pk3[base + 1] = a1; pk3[base + 2] = a2;
        }
      }

      let sW = 0, sD = 0, sDR = 0;
      for (let k = 0; k < nNC; k++) {
        const base = ncBase3[k];
        const p0 = pk3[base], p1 = pk3[base + 1], p2 = pk3[base + 2];
        const rOff = ncROff[k];
        const eOff = ncEOff[k];
        const Uc = ncUc[k];
        let lM = flatR[rOff + p0] + flatR[rOff + p1] + flatR[rOff + p2];
        const i01 = eOff + p0 * Uc + p1;
        const i02 = eOff + p0 * Uc + p2;
        const i12 = eOff + p1 * Uc + p2;
        const fF = flatEF[i01] + flatEF[i02] + flatEF[i12];
        if (ncHasQuad[k]) lM += flatEM[i01] + flatEM[i02] + flatEM[i12];
        sW += fF;
        sD += lM;
        if (ncRand[k]) sDR += lM;
      }

      let sX = 0, sLD = 0;
      for (let k = 0; k < nCB; k++) {
        const a3 = cbA3[k], b3 = cbB3[k], Ub = cbUb[k], off = cbOff[k];
        const b0 = pk3[b3], b1 = pk3[b3 + 1], b2 = pk3[b3 + 2];
        const r0 = off + pk3[a3] * Ub;
        const r1 = off + pk3[a3 + 1] * Ub;
        const r2 = off + pk3[a3 + 2] * Ub;
        const dot =
          flatS[r0 + b0] + flatS[r0 + b1] + flatS[r0 + b2] +
          flatS[r1 + b0] + flatS[r1 + b1] + flatS[r1 + b2] +
          flatS[r2 + b0] + flatS[r2 + b1] + flatS[r2 + b2];
        sX += dot;
        if (cbLang[k]) sLD += dot;
      }

      let sLC = 0;
      for (let k = 0; k < nLC; k++) {
        const cp = langConsPairs[k];
        const a3 = cp.a * 3, b3 = cp.b * 3;
        const a0 = pk3[a3], a1 = pk3[a3 + 1], a2 = pk3[a3 + 2];
        const b0 = pk3[b3], b1 = pk3[b3 + 1], b2 = pk3[b3 + 2];
        const sA = cp.sAlpha, sB = cp.sBeta;
        let val = sA[a0] + sA[a1] + sA[a2] + sB[b0] + sB[b1] + sB[b2];
        if (cp.hasQuad) {
          const qC = cp.qC!, Ub = cp.Ub;
          const r0 = a0 * Ub, r1 = a1 * Ub, r2 = a2 * Ub;
          val += qC[r0 + b0]; val += qC[r0 + b1]; val += qC[r0 + b2];
          val += qC[r1 + b0]; val += qC[r1 + b1]; val += qC[r1 + b2];
          val += qC[r2 + b0]; val += qC[r2 + b1]; val += qC[r2 + b2];
        }
        sLC += val;
      }

      let sFC = 0;
      for (let k = 0; k < nFC; k++) {
        const cp = fmtConsPairs[k];
        const a3 = cp.a * 3, b3 = cp.b * 3;
        const a0 = pk3[a3], a1 = pk3[a3 + 1], a2 = pk3[a3 + 2];
        const b0 = pk3[b3], b1 = pk3[b3 + 1], b2 = pk3[b3 + 2];
        const sA = cp.sAlpha, sB = cp.sBeta;
        let val = sA[a0] + sA[a1] + sA[a2] + sB[b0] + sB[b1] + sB[b2];
        if (cp.hasQuad) {
          const qC = cp.qC!, Ub = cp.Ub;
          const r0 = a0 * Ub, r1 = a1 * Ub, r2 = a2 * Ub;
          val += qC[r0 + b0]; val += qC[r0 + b1]; val += qC[r0 + b2];
          val += qC[r1 + b0]; val += qC[r1 + b1]; val += qC[r1 + b2];
          val += qC[r2 + b0]; val += qC[r2 + b1]; val += qC[r2 + b2];
        }
        sFC += val;
      }

      const zW = sdW > 0 ? sW / sdW : 0;
      const zX = sdX > 0 ? sX / sdX : 0;
      const zD = sdD > 0 ? sD / sdD : 0;
      const zDR = sdDR > 0 ? sDR / sdDR : 0;
      const zLD = sdLD > 0 ? sLD / sdLD : 0;
      const zLC = sdLC > 0 ? sLC / sdLC : 0;
      const zFC = sdFC > 0 ? sFC / sdFC : 0;
      if (sparseHingeStat(zW, zX, zD, zDR, zLD, zLC, zFC) >= obsThresh) {
        exceed++;
        if (exceed === hStop) {
          executed = b + 1;
          break;
        }
      }
    }
  } else {
    const workPicked = cells.map((c) => c.obsSortedIds.slice());
    const pools = cells.map((c) => Int32Array.from({ length: c.N }, (_, i) => i));
    for (let b = 0; b < B; b++) {
      for (let idx = 0; idx < nonConstIndices.length; idx++) {
        const c = nonConstIndices[idx];
        const cell = cells[c];
        const pk = workPicked[c];
        const poolIds = cell.poolLocalIds;
        if (cell.comb3) {
          const cnt = cell.comb3.count;
          const r = randBelowFast(cnt, (0x100000000 - cnt) % cnt);
          pk[0] = poolIds[cell.comb3.a[r]];
          pk[1] = poolIds[cell.comb3.b[r]];
          pk[2] = poolIds[cell.comb3.c[r]];
        } else if (cell.comb2) {
          const cnt = cell.comb2.count;
          const r = randBelowFast(cnt, (0x100000000 - cnt) % cnt);
          pk[0] = poolIds[cell.comb2.a[r]];
          pk[1] = poolIds[cell.comb2.b[r]];
        } else {
          const pool = pools[c];
          const N = cell.N;
          const n = cell.n;
          for (let i = 0; i < n; i++) {
            const span = N - i;
            const j = i + randBelowFast(span, (0x100000000 - span) % span);
            const tmp = pool[i];
            pool[i] = pool[j];
            pool[j] = tmp;
            pk[i] = poolIds[pool[i]];
          }
          sortSmallInPlace(pk, n);
        }
      }
      if (evalZAndStat(workPicked).stat >= obsThresh) {
        exceed++;
        if (exceed === hStop) {
          executed = b + 1;
          break;
        }
      }
    }
  }

  const stoppedEarly = exceed === hStop;
  const num = BigInt(stoppedEarly ? hStop : exceed + 1);
  const den = BigInt(stoppedEarly ? executed : B + 1);
  const g = bigGcd(num, den);
  const rNum = num / g;
  const rDen = den / g;
  return {
    version,
    pairedCells: M,
    meanExcess,
    ceiling,
    reason,
    method: "mc-stratified",
    seed,
    permutations: executed,
    pNumerator: rNum.toString(),
    pDenominator: rDen.toString(),
    omnibusP: exactBigRatioToDouble(rNum, rDen),
    statScore: obsT,
    withinZ: obs.zW,
    crossZ: obs.zX,
    dispZ: Math.abs(obs.zD),
    dispRandZ: Math.abs(obs.zDR),
    pairNormZ: obs.pairNormZ,
  };
}

/**
 * Compute the bounded high-score deduction (>80 floor) for `standard60-v16`.
 * Uses the visible score with channel charges added back so deductions cannot cancel one another.
 */
export function standardScoreDeduction(
  visible: number,
  channel: number,
  evidence: StandardScoreEvidence,
): number {
  if (evidence.pairedCells < 16) return 0;
  const color = visible + channel;
  const nom = nominalDeductionV16(evidence.pNumerator, evidence.pDenominator);
  return Math.min(V16_MAX_DEDUCTION, nom, Math.max(0, color - 80));
}
