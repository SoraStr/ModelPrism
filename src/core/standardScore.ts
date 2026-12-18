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

type Colors = CellSummary["rgb_arr"];
type RGB = readonly [number, number, number];

type KernelFn = (a: RGB, b: RGB) => number;

const FORMAT_PAIRS: readonly (readonly [string, string])[] = ["favorite", "random", "warm"].flatMap(
  (t) => (["en", "zh"] as const).map((l) => [`hex_${t}|${l}`, `rgb_${t}|${l}`] as const),
);
const LANG_PAIRS: readonly (readonly [string, string])[] = [...TASKS].map(
  (t) => [`${t}|en`, `${t}|zh`] as const,
);
const STANDARD_KEYS: readonly string[] = [...TASKS].flatMap((t) => [`${t}|en`, `${t}|zh`]).sort();
const STANDARD_KEY_IDX = new Map(STANDARD_KEYS.map((k, i) => [k, i]));
const STANDARD_RAND_FLAGS = STANDARD_KEYS.map((k) => k.includes("_random|"));
const STANDARD_HEX_FLAGS = STANDARD_KEYS.map((k) => k.startsWith("hex_"));
const STANDARD_LANG_IDX_PAIRS = LANG_PAIRS.map(
  ([a, b]) => [STANDARD_KEY_IDX.get(a)!, STANDARD_KEY_IDX.get(b)!] as const,
);
const STANDARD_FMT_IDX_PAIRS = FORMAT_PAIRS.map(
  ([a, b]) => [STANDARD_KEY_IDX.get(a)!, STANDARD_KEY_IDX.get(b)!] as const,
);

const OMNIBUS_STAT_COUNT = 9;
const OMNIBUS_PERMUTATIONS = 399;
const OMNIBUS_TRUNC_TAU = 0.15;
const OMNIBUS_START_P = 0.12;
const OMNIBUS_START_LOG10 = -Math.log10(OMNIBUS_START_P);
const OMNIBUS_SLOPE = 8;
const OMNIBUS_MAX_DEDUCTION = 10;

const V13_RGB_SCALE = 100.0 / 255.0;
const V13_PERMUTATIONS = 3999;
const V13_EXACT_MAX_STATES = 3999;
const V13_TRUNC_TAU = 0.15;
const V13_CUTS_4000: readonly number[] = [480, 240, 120, 60, 30, 10];
const V13_MAX_DEDUCTION = 6;

let v13Rgb255Lut: Float64Array | null = null;
function getV13Rgb255Lut(): Float64Array {
  if (v13Rgb255Lut) return v13Rgb255Lut;
  const maxD2 = 3 * 255 * 255;
  const lut = new Float64Array(maxD2 + 1);
  lut[0] = 1;
  const scale2 = V13_RGB_SCALE * V13_RGB_SCALE;
  for (let d2 = 1; d2 <= maxD2; d2++) {
    const sq = d2 * scale2;
    const e1 = sq < 700 ? Math.exp(-sq / 18) : 0;
    lut[d2] = 0.25 * (e1 + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
  }
  v13Rgb255Lut = lut;
  return lut;
}

type V13CombTable3 = { count: number; a: Uint8Array; b: Uint8Array; c: Uint8Array };
type V13CombTable2 = { count: number; a: Uint8Array; b: Uint8Array };
const v13Comb3Cache = new Map<number, V13CombTable3>();
const v13Comb2Cache = new Map<number, V13CombTable2>();

function getV13Comb3(N: number): V13CombTable3 | null {
  if (N > 60) return null;
  let tbl = v13Comb3Cache.get(N);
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
  v13Comb3Cache.set(N, tbl);
  return tbl;
}

function getV13Comb2(N: number): V13CombTable2 | null {
  if (N > 250) return null;
  let tbl = v13Comb2Cache.get(N);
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
  v13Comb2Cache.set(N, tbl);
  return tbl;
}

function v13IndependentSeed(): number {
  const g = globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } };
  if (g.crypto && typeof g.crypto.getRandomValues === "function") {
    const buf = new Uint32Array(1);
    g.crypto.getRandomValues(buf);
    return (buf[0] >>> 0) || 1;
  }
  return ((Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0) || 1;
}

function createV13Rng(seedInit: number) {
  let sm = (seedInit >>> 0) || 1;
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
  const nextU32 = () => {
    const t = Math.imul(s1, 5) >>> 0;
    const res = Math.imul(((t << 7) | (t >>> 25)) >>> 0, 9) >>> 0;
    const u = (s1 << 9) >>> 0;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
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

function v13NormalizeZero(x: number): number {
  return x === 0 ? 0 : x;
}

function v13IsFiniteRgb(p: RGB): boolean {
  return Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);
}

function v13BigComb(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  k = Math.min(k, n - k);
  let res = 1n;
  for (let i = 1; i <= k; i++) res = (res * BigInt(n - k + i)) / BigInt(i);
  return res;
}

function v13BigGcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function v13CountBoundedCompositions(t: Int32Array, n: number, limit: number): number {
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

function v13EnumerateCellStatesBig(
  t: Int32Array,
  n: number,
): Array<{ counts: Int32Array; ways: bigint }> {
  const K = t.length;
  const out: Array<{ counts: Int32Array; ways: bigint }> = [];
  const cur = new Int32Array(K);
  const rem = new Int32Array(K + 1);
  for (let k = K - 1; k >= 0; k--) rem[k] = rem[k + 1] + t[k];
  function dfs(k: number, left: number, ways: bigint) {
    if (k === K - 1) {
      if (left <= t[k]) {
        cur[k] = left;
        out.push({ counts: cur.slice(), ways: ways * v13BigComb(t[k], left) });
      }
      return;
    }
    const minT = Math.max(0, left - rem[k + 1]);
    const maxT = Math.min(t[k], left);
    for (let x = minT; x <= maxT; x++) {
      cur[k] = x;
      dfs(k + 1, left - x, ways * v13BigComb(t[k], x));
    }
  }
  dfs(0, n, 1n);
  return out;
}

function v13RankColDescToP(
  vals: Float64Array,
  order: Int32Array,
  outP: Float64Array,
  L: number,
): void {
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

function v13WideExcess(a: readonly RGB[], b: readonly RGB[]): number {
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

function nominalDeductionV13(pNumerator: string, pDenominator: string): number {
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

/** Exact-null 3-group hierarchical stratified permutation omnibus (standard60-v13, B1(3999) + C2).
 * Uses exact BigInt weighted histogram enumeration when prod_c |A_c| <= 3999, otherwise independent
 * unbiased rejection-sampled stratified Monte Carlo (B = 3999, M = 4000). */
function groupedPermutationOmnibusV13(
  qIn: Cells,
  rIn: Cells,
  options?: { seed?: number; permutations?: number },
): Extract<StandardScoreEvidence, { version: "standard60-v13" }> {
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
      if (v13IsFiniteRgb(p)) {
        qa.push([v13NormalizeZero(p[0]), v13NormalizeZero(p[1]), v13NormalizeZero(p[2])]);
      }
    }
    const ra: RGB[] = [];
    for (let i = 0; i < raRaw.length; i++) {
      const p = raRaw[i];
      if (v13IsFiniteRgb(p)) {
        ra.push([v13NormalizeZero(p[0]), v13NormalizeZero(p[1]), v13NormalizeZero(p[2])]);
      }
    }
    if (qa.length < 2 || ra.length < 2) continue;
    activeOrig.push(c);
    cleanQ.push(qa);
    cleanR.push(ra);
    sumQ += qa.length;
    sumR += ra.length;
    excess += v13WideExcess(qa, ra);
  }

  const M = activeOrig.length;
  const meanExcess = excess / Math.max(1, M);
  const ceiling = M < 12 ? 79 : M < 16 ? 84 : 100;
  if (M < 16) {
    return {
      version: "standard60-v13",
      pairedCells: M,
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
  const ux = new Float64Array(U),
    uy = new Float64Array(U),
    uz = new Float64Array(U);
  const r255 = new Int32Array(U),
    g255 = new Int32Array(U),
    b255 = new Int32Array(U);
  let allRgb255 = true;
  for (let u = 0; u < U; u++) {
    const p = uniqRGB[u];
    ux[u] = p[0];
    uy[u] = p[1];
    uz[u] = p[2];
    colorToId.set(`${p[0]},${p[1]},${p[2]}`, u);
    if (allRgb255) {
      const rr = Math.round(p[0] * 2.55);
      const gg = Math.round(p[1] * 2.55);
      const bb = Math.round(p[2] * 2.55);
      if (
        rr >= 0 &&
        rr <= 255 &&
        gg >= 0 &&
        gg <= 255 &&
        bb >= 0 &&
        bb <= 255 &&
        Math.abs(rr * V13_RGB_SCALE - p[0]) < 1e-10 &&
        Math.abs(gg * V13_RGB_SCALE - p[1]) < 1e-10 &&
        Math.abs(bb * V13_RGB_SCALE - p[2]) < 1e-10
      ) {
        r255[u] = rr;
        g255[u] = gg;
        b255[u] = bb;
      } else {
        allRgb255 = false;
      }
    }
  }

  const KmsU = new Float64Array(U * U);
  if (allRgb255) {
    const lut = getV13Rgb255Lut();
    for (let u = 0; u < U; u++) {
      const rowU = u * U;
      KmsU[rowU + u] = 1;
      const ru = r255[u],
        gu = g255[u],
        bu = b255[u];
      for (let v = u + 1; v < U; v++) {
        const dr = ru - r255[v],
          dg = gu - g255[v],
          db = bu - b255[v];
        const val = lut[dr * dr + dg * dg + db * db];
        KmsU[rowU + v] = val;
        KmsU[v * U + u] = val;
      }
    }
  } else {
    for (let u = 0; u < U; u++) {
      const rowU = u * U;
      KmsU[rowU + u] = 1;
      const x0 = ux[u],
        y0 = uy[u],
        z0 = uz[u];
      for (let v = u + 1; v < U; v++) {
        const dx = x0 - ux[v],
          dy = y0 - uy[v],
          dz = z0 - uz[v];
        const sq = dx * dx + dy * dy + dz * dz;
        const e1 = sq < 700 ? Math.exp(-sq / 18) : 0;
        const val = 0.25 * (e1 + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
        KmsU[rowU + v] = val;
        KmsU[v * U + u] = val;
      }
    }
  }

  const nArr = new Int32Array(M),
    mArr = new Int32Array(M),
    NArr = new Int32Array(M);
  const invN = new Float64Array(M),
    invM = new Float64Array(M),
    alpha = new Float64Array(M);
  const n2Arr = new Float64Array(M),
    m2Arr = new Float64Array(M),
    nmArr = new Float64Array(M);
  const invN2 = new Float64Array(M),
    invM2 = new Float64Array(M);
  const isRand = new Uint8Array(M),
    isHex = new Uint8Array(M);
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
  const comb3Tables: (V13CombTable3 | null)[] = new Array(M).fill(null);
  const comb2Tables: (V13CombTable2 | null)[] = new Array(M).fill(null);
  const bAll = new Float64Array(U),
    bHex = new Float64Array(U);

  let totalHistogramStates = 1;
  let randActiveCount = 0;

  for (let a = 0; a < M; a++) {
    const orig = activeOrig[a];
    const qc = qCells[a],
      rc = rCells[a];
    const n = qc.length,
      m = rc.length,
      N = n + m;
    nArr[a] = n;
    mArr[a] = m;
    NArr[a] = N;
    invN[a] = 1 / n;
    invM[a] = 1 / m;
    alpha[a] = invN[a] + invM[a];
    n2Arr[a] = n * (n - 1);
    m2Arr[a] = m * (m - 1);
    nmArr[a] = n * m;
    invN2[a] = 1 / (n * n);
    invM2[a] = 1 / (m * m);
    isRand[a] = STANDARD_RAND_FLAGS[orig] ? 1 : 0;
    isHex[a] = STANDARD_HEX_FLAGS[orig] ? 1 : 0;

    const tagged = new Array<{ uid: number; isQ: number }>(N);
    for (let i = 0; i < n; i++) {
      tagged[i] = { uid: colorToId.get(`${qc[i][0]},${qc[i][1]},${qc[i][2]}`)!, isQ: 1 };
    }
    for (let i = 0; i < m; i++) {
      tagged[n + i] = { uid: colorToId.get(`${rc[i][0]},${rc[i][1]},${rc[i][2]}`)!, isQ: 0 };
    }
    tagged.sort((x, y) => x.uid - y.uid || y.isQ - x.isQ);

    const locOfDraw = new Int32Array(N);
    const uList: number[] = [],
      tList: number[] = [],
      qCntList: number[] = [];
    for (let i = 0; i < N; i++) {
      const uid = tagged[i].uid;
      if (uList.length === 0 || uList[uList.length - 1] !== uid) {
        uList.push(uid);
        tList.push(1);
        qCntList.push(tagged[i].isQ);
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
      if (n === 3) comb3Tables[a] = getV13Comb3(N);
      else if (n === 2) comb2Tables[a] = getV13Comb2(N);
    }

    if (totalHistogramStates <= V13_EXACT_MAX_STATES) {
      const hc = v13CountBoundedCompositions(ct, Math.min(n, m), V13_EXACT_MAX_STATES);
      totalHistogramStates = Math.min(V13_EXACT_MAX_STATES + 1, totalHistogramStates * hc);
    }

    const rSum = new Float64Array(Ka);
    let totM = 0,
      totE = 0;
    const invMa = invM[a],
      hexFlag = isHex[a];
    for (let i = 0; i < Ka; i++) {
      const ui = cu[i],
        ti = ct[i];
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
        const ti = ct[i],
          ri = rEff[i];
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
  let constBAllMs = 0,
    constBHexEx = 0,
    constBAllEx = 0;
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
    const a = activePos[oa],
      b = activePos[ob];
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
    const Ka = cellK[a],
      Kb = cellK[b];
    const cuA = cellU[a],
      ctA = cellT[a],
      cuB = cellU[b],
      ctB = cellT[b];
    const ktB = new Float64Array(Ka),
      ktA = new Float64Array(Kb);
    const tbEx = new Int32Array(Ka),
      taEx = new Int32Array(Kb);
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = ctB[j];
    let exTot = 0;
    for (let i = 0; i < Ka; i++) {
      const c = tmpCnt[cuA[i]];
      tbEx[i] = c;
      exTot += ctA[i] * c;
    }
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = 0;
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = ctA[i];
    for (let j = 0; j < Kb; j++) taEx[j] = tmpCnt[cuB[j]];
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = 0;
    let mTot = 0;
    for (let i = 0; i < Ka; i++) {
      const ti = ctA[i],
        rowU = cuA[i] * U;
      let sB = 0;
      for (let j = 0; j < Kb; j++) {
        const kv = KmsU[rowU + cuB[j]];
        sB += ctB[j] * kv;
        ktA[j] += ti * kv;
      }
      ktB[i] = sB;
      mTot += ti * sB;
    }
    langTAKtB[p] = mTot;
    langKtBForA[p] = ktB;
    langKtAForB[p] = ktA;
    langTATbEx[p] = exTot;
    langTBForAEx[p] = tbEx;
    langTAForBEx[p] = taEx;
  }

  const activeFmtPairs: [number, number][] = [];
  for (const [oa, ob] of STANDARD_FMT_IDX_PAIRS) {
    const a = activePos[oa],
      b = activePos[ob];
    if (a >= 0 && b >= 0) activeFmtPairs.push([a, b]);
  }
  const nFP = activeFmtPairs.length;
  const fmtTATbEx = new Float64Array(nFP);
  const fmtTBForAEx: Int32Array[] = new Array(nFP);
  const fmtTAForBEx: Int32Array[] = new Array(nFP);
  for (let p = 0; p < nFP; p++) {
    const [a, b] = activeFmtPairs[p];
    const Ka = cellK[a],
      Kb = cellK[b];
    const cuA = cellU[a],
      ctA = cellT[a],
      cuB = cellU[b],
      ctB = cellT[b];
    const tbEx = new Int32Array(Ka),
      taEx = new Int32Array(Kb);
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = ctB[j];
    let exTot = 0;
    for (let i = 0; i < Ka; i++) {
      const c = tmpCnt[cuA[i]];
      tbEx[i] = c;
      exTot += ctA[i] * c;
    }
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = 0;
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = ctA[i];
    for (let j = 0; j < Kb; j++) taEx[j] = tmpCnt[cuB[j]];
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = 0;
    fmtTATbEx[p] = exTot;
    fmtTBForAEx[p] = tbEx;
    fmtTAForBEx[p] = taEx;
  }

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
  const gStamp = new Int32Array(U),
    gUids = new Int32Array(U);
  const dAll = new Float64Array(U),
    dHex = new Float64Array(U);
  const pX = new Float64Array(U),
    qX = new Float64Array(U);
  let stampCounter = 0;

  function loadCounts(countsArr: Int32Array[]) {
    for (let a = 0; a < M; a++) {
      const Ka = cellK[a],
        cu = cellU[a],
        xc = countsArr[a];
      const al = actLoc[a],
        au = actUid[a],
        ac = actCnt[a];
      let len = 0;
      for (let k = 0; k < Ka; k++) {
        const c = xc[k];
        if (c > 0) {
          al[len] = k;
          au[len] = cu[k];
          ac[len] = c;
          len++;
        }
      }
      actLen[a] = len;
    }
  }

  function evalDir9(out: Float64Array, off: number) {
    const gst = ++stampCounter;
    let gLen = 0;
    let sUms = 0,
      sDisp = 0,
      sRandEnergy = 0;
    let sumDiagMs = 0,
      sumDiagHexEx = 0,
      sumDiagPoolDisp = 0,
      sPoolHexUex = 0;

    for (let a = 0; a < M; a++) {
      const n = nArr[a],
        m = mArr[a],
        sa = actLen[a];
      const al = actLoc[a],
        au = actUid[a],
        ac = actCnt[a];
      const rSumM = cellRowSumM[a],
        ct = cellT[a];
      const alp = alpha[a],
        iN = invN[a],
        iM = invM[a],
        hexFlag = isHex[a];
      let sXXm = 0,
        sXXe = 0,
        sXTm = 0,
        sXTe = 0;
      for (let i = 0; i < sa; i++) {
        const k = al[i],
          u = au[i],
          c = ac[i],
          c2 = c * c;
        sXXm += c2;
        sXXe += c2;
        sXTm += c * rSumM[k];
        sXTe += c * ct[k];
        if (gStamp[u] !== gst) {
          gStamp[u] = gst;
          gUids[gLen++] = u;
          dAll[u] = c * alp;
          dHex[u] = hexFlag ? c * alp : 0;
          pX[u] = c * iN;
          qX[u] = c * iM;
        } else {
          dAll[u] += c * alp;
          if (hexFlag) dHex[u] += c * alp;
          pX[u] += c * iN;
          qX[u] += c * iM;
        }
        const rowU = u * U;
        for (let j = i + 1; j < sa; j++) sXXm += 2 * c * ac[j] * KmsU[rowU + au[j]];
      }
      const sXYm = sXTm - sXXm,
        sYYm = cellTotalM[a] - 2 * sXTm + sXXm;
      const sXYe = sXTe - sXXe,
        sYYe = cellTotalE[a] - 2 * sXTe + sXXe;
      const n2 = n2Arr[a],
        m2 = m2Arr[a],
        nm = nmArr[a];
      const tXXm = (sXXm - n) / n2,
        tYYm = (sYYm - m) / m2;
      sUms += tXXm + tYYm - (2 * sXYm) / nm;
      const dM = tXXm - tYYm;
      sDisp += dM;
      if (isRand[a] && cellVarD[a] > 1e-18) sRandEnergy += (dM * dM) / cellVarD[a];
      const iN2 = invN2[a],
        iM2 = invM2[a];
      sumDiagMs += sXXm * iN2 + sYYm * iM2 - (2 * sXYm) / nm;
      const bXXe = sXXe * iN2,
        bYYe = sYYe * iM2;
      sumDiagPoolDisp += bXXe - bYYe;
      if (hexFlag) {
        sumDiagHexEx += bXXe + bYYe - (2 * sXYe) / nm;
        sPoolHexUex += (sXXe - n) / n2 + (sYYe - m) / m2 - (2 * sXYe) / nm;
      }
    }

    let quadMsAll = constBAllMs,
      quadHexEx = constBHexEx,
      quadPoolDisp = -constBAllEx;
    for (let i = 0; i < gLen; i++) {
      const u = gUids[i],
        da = dAll[u];
      quadMsAll += da * (da - 2 * KbAll[u]);
      const rowU = u * U;
      for (let j = i + 1; j < gLen; j++) {
        const v = gUids[j];
        quadMsAll += 2 * da * dAll[v] * KmsU[rowU + v];
      }
      const dh = dHex[u];
      if (dh !== 0) quadHexEx += dh * (dh - 2 * bHex[u]);
      const px = pX[u],
        qx = qX[u];
      quadPoolDisp += px * px - qx * (qx - 2 * bAll[u]);
    }

    const sCrossAll = 0.5 * (quadMsAll - sumDiagMs);
    const sPoolAllMs = sUms + 2 * sCrossAll;
    const sPoolHexEx = sPoolHexUex + (quadHexEx - sumDiagHexEx);
    const sPoolDispEx = 0.5 * (quadPoolDisp - sumDiagPoolDisp);

    let sLangDot = 0,
      sLangCons = 0;
    for (let p = 0; p < nLP; p++) {
      const [a, b] = activeLangPairs[p];
      const sa = actLen[a],
        sb = actLen[b];
      const alA = actLoc[a],
        auA = actUid[a],
        acA = actCnt[a];
      const alB = actLoc[b],
        auB = actUid[b],
        acB = actCnt[b];
      const ktB = langKtBForA[p],
        ktA = langKtAForB[p];
      const tbEx = langTBForAEx[p],
        taEx = langTAForBEx[p];
      let xAKxB = 0,
        exx = 0,
        xAKtB = 0,
        xATbEx = 0;
      for (let i = 0; i < sa; i++) {
        const ki = alA[i],
          ui = auA[i],
          ci = acA[i];
        xAKtB += ci * ktB[ki];
        xATbEx += ci * tbEx[ki];
        const rowU = ui * U;
        for (let j = 0; j < sb; j++) {
          const uj = auB[j],
            cc = ci * acB[j];
          xAKxB += cc * KmsU[rowU + uj];
          if (ui === uj) exx += cc;
        }
      }
      let tAKxB = 0,
        tAXbEx = 0;
      for (let j = 0; j < sb; j++) {
        const kj = alB[j],
          cj = acB[j];
        tAKxB += cj * ktA[kj];
        tAXbEx += cj * taEx[kj];
      }
      const alpA = alpha[a],
        alpB = alpha[b],
        betA = invM[a],
        betB = invM[b];
      sLangDot +=
        betA * betB * langTAKtB[p] -
        alpA * betB * xAKtB -
        betA * alpB * tAKxB +
        alpA * alpB * xAKxB;
      const invNN = invN[a] * invN[b],
        invMM = betA * betB;
      sLangCons += (invNN - invMM) * exx + invMM * (xATbEx + tAXbEx - langTATbEx[p]);
    }

    let sFmtCons = 0;
    for (let p = 0; p < nFP; p++) {
      const [a, b] = activeFmtPairs[p];
      const sa = actLen[a],
        sb = actLen[b];
      const alA = actLoc[a],
        auA = actUid[a],
        acA = actCnt[a];
      const alB = actLoc[b],
        auB = actUid[b],
        acB = actCnt[b];
      const tbEx = fmtTBForAEx[p],
        taEx = fmtTAForBEx[p];
      let exx = 0,
        xATbEx = 0;
      for (let i = 0; i < sa; i++) {
        const ki = alA[i],
          ui = auA[i],
          ci = acA[i];
        xATbEx += ci * tbEx[ki];
        for (let j = 0; j < sb; j++) if (ui === auB[j]) exx += ci * acB[j];
      }
      let tAXbEx = 0;
      for (let j = 0; j < sb; j++) tAXbEx += acB[j] * taEx[alB[j]];
      const invNN = invN[a] * invN[b],
        invMM = invM[a] * invM[b];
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
  for (let s = 0; s < 9; s++) {
    if (obsDir[s] > 1e-12) {
      anyPos = true;
      break;
    }
  }
  if (!anyPos) {
    return {
      version: "standard60-v13",
      pairedCells: M,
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
  const groups: readonly [number, number, number][] = [
    [0, 1, 2],
    [3, 6, 7],
    [4, 5, 8],
  ];

  if (totalHistogramStates <= V13_EXACT_MAX_STATES) {
    const perCell = Array.from({ length: M }, (_, a) =>
      cellK[a] <= 1
        ? [{ counts: Int32Array.from([nArr[a]]), ways: 1n }]
        : v13EnumerateCellStatesBig(cellT[a], nArr[a]),
    );
    let totalStates = 1;
    let totalWays = 1n;
    for (let a = 0; a < M; a++) {
      totalStates *= perCell[a].length;
      if (cellK[a] > 1) totalWays *= v13BigComb(NArr[a], nArr[a]);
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
      const ord = Int32Array.from({ length: K }, (_, i) => i);
      const prefWays: bigint[] = new Array(K + 1);
      prefWays[0] = 0n;
      const rankWeighted = (vals: Float64Array, obsVal: number, outArr: Float64Array): number => {
        ord.sort((a, b) => vals[b] - vals[a]);
        for (let p = 0; p < K; p++) prefWays[p + 1] = prefWays[p] + states[ord[p]].ways;
        let r = 0;
        for (let p = 0; p < K; p++) {
          const idx = ord[p];
          const v = vals[idx];
          if (v <= 1e-12) {
            outArr[idx] = 1;
            continue;
          }
          const cut = v - 1e-12;
          while (r < K && vals[ord[r]] >= cut) r++;
          outArr[idx] = Number(prefWays[r]) / totF;
        }
        if (obsVal <= 1e-12) return 1;
        let lo = 0,
          hi = K;
        const obsCut = obsVal - 1e-12;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (vals[ord[mid]] >= obsCut) lo = mid + 1;
          else hi = mid;
        }
        return Number(prefWays[lo]) / totF;
      };

      const pMat = Array.from({ length: 9 }, () => new Float64Array(K));
      const obsP9 = new Float64Array(9).fill(1);
      const colVals = new Float64Array(K);
      for (let s = 0; s < 9; s++) {
        for (let i = 0; i < K; i++) colVals[i] = states[i].dir[s];
        obsP9[s] = rankWeighted(colVals, obsDir[s], pMat[s]);
      }

      const rGrp = Array.from({ length: 3 }, () => new Float64Array(K));
      const obsRGrp = new Float64Array(3).fill(1);
      const fArr = new Float64Array(K);
      for (let g = 0; g < 3; g++) {
        const [a, b, c] = groups[g];
        for (let i = 0; i < K; i++) fArr[i] = phi(pMat[a][i]) + phi(pMat[b][i]) + phi(pMat[c][i]);
        const fObs = phi(obsP9[a]) + phi(obsP9[b]) + phi(obsP9[c]);
        obsRGrp[g] = rankWeighted(fArr, fObs, rGrp[g]);
      }

      const obsT = phi(obsRGrp[0]) + Math.max(phi(obsRGrp[1]), phi(obsRGrp[2]));
      if (obsT <= 1e-12) {
        return {
          version: "standard60-v13",
          pairedCells: M,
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
      const g = v13BigGcd(geWays, totalWays);
      return {
        version: "standard60-v13",
        pairedCells: M,
        meanExcess,
        ceiling: 100,
        reason: "color",
        method: "exact-histogram",
        seed: null,
        permutations: K,
        pNumerator: (geWays / g).toString(),
        pDenominator: (totalWays / g).toString(),
        omnibusP: Number(geWays) / totF,
        truncScore: obsT,
        groupP: [obsRGrp[0], obsRGrp[1], obsRGrp[2]],
      };
    }
  }

  const B = options?.permutations ?? V13_PERMUTATIONS;
  const usedSeed = options?.seed != null ? (options.seed >>> 0) || 1 : v13IndependentSeed();
  const rng = createV13Rng(usedSeed);
  const L = B + 1;
  const mat = new Float64Array(L * 9);
  mat.set(obsDir, 0);
  loadCounts(obsLocCounts);

  for (let b = 1; b <= B; b++) {
    const st = ++stampCounter;
    for (let idx = 0; idx < nonMonoCells.length; idx++) {
      const a = nonMonoCells[idx];
      const cu = cellU[a],
        loc = cellLocOfDraw[a];
      const al = actLoc[a],
        au = actUid[a],
        ac = actCnt[a];
      const tbl3 = comb3Tables[a];
      if (tbl3) {
        const pick = rng.randBelow(tbl3.count);
        const k0 = loc[tbl3.a[pick]],
          k1 = loc[tbl3.b[pick]],
          k2 = loc[tbl3.c[pick]];
        if (k0 === k1) {
          if (k0 === k2) {
            actLen[a] = 1;
            al[0] = k0;
            au[0] = cu[k0];
            ac[0] = 3;
          } else {
            actLen[a] = 2;
            al[0] = k0;
            au[0] = cu[k0];
            ac[0] = 2;
            al[1] = k2;
            au[1] = cu[k2];
            ac[1] = 1;
          }
        } else if (k0 === k2) {
          actLen[a] = 2;
          al[0] = k0;
          au[0] = cu[k0];
          ac[0] = 2;
          al[1] = k1;
          au[1] = cu[k1];
          ac[1] = 1;
        } else if (k1 === k2) {
          actLen[a] = 2;
          al[0] = k0;
          au[0] = cu[k0];
          ac[0] = 1;
          al[1] = k1;
          au[1] = cu[k1];
          ac[1] = 2;
        } else {
          actLen[a] = 3;
          al[0] = k0;
          au[0] = cu[k0];
          ac[0] = 1;
          al[1] = k1;
          au[1] = cu[k1];
          ac[1] = 1;
          al[2] = k2;
          au[2] = cu[k2];
          ac[2] = 1;
        }
        continue;
      }
      const tbl2 = comb2Tables[a];
      if (tbl2) {
        const pick = rng.randBelow(tbl2.count);
        const k0 = loc[tbl2.a[pick]],
          k1 = loc[tbl2.b[pick]];
        if (k0 === k1) {
          actLen[a] = 1;
          al[0] = k0;
          au[0] = cu[k0];
          ac[0] = 2;
        } else {
          actLen[a] = 2;
          al[0] = k0;
          au[0] = cu[k0];
          ac[0] = 1;
          al[1] = k1;
          au[1] = cu[k1];
          ac[1] = 1;
        }
        continue;
      }
      const n = nArr[a],
        N = NArr[a],
        arr = workIdx[a];
      const ls = locStamp[a],
        lp = locPos[a];
      let len = 0;
      for (let i = 0; i < n; i++) {
        const j = i + rng.randBelow(N - i);
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
        const k = loc[tmp];
        if (ls[k] !== st) {
          ls[k] = st;
          lp[k] = len;
          al[len] = k;
          au[len] = cu[k];
          ac[len] = 1;
          len++;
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
    v13RankColDescToP(col, order, pCols[s], L);
  }
  const rCols = Array.from({ length: 3 }, () => new Float64Array(L));
  const fCol = new Float64Array(L);
  for (let g = 0; g < 3; g++) {
    const [a, bIdx, c] = groups[g];
    const pa = pCols[a],
      pb = pCols[bIdx],
      pc = pCols[c];
    for (let b = 0; b < L; b++) fCol[b] = phi(pa[b]) + phi(pb[b]) + phi(pc[b]);
    v13RankColDescToP(fCol, order, rCols[g], L);
  }
  const tCol = new Float64Array(L);
  for (let b = 0; b < L; b++) {
    tCol[b] = phi(rCols[0][b]) + Math.max(phi(rCols[1][b]), phi(rCols[2][b]));
  }

  const obsT = tCol[0];
  if (obsT <= 1e-12) {
    return {
      version: "standard60-v13",
      pairedCells: M,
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
  const pN = BigInt(ge),
    pD = BigInt(L),
    g = v13BigGcd(pN, pD);
  return {
    version: "standard60-v13",
    pairedCells: M,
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

function compareRgb(a: RGB, b: RGB): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** Exact deterministic stratified permutation omnibus over 9 pure-RGB equal-weight statistics
 * (standard60-v12). Canonicalizes Q <-> R order and cell draw order for exact symmetry and
 * order invariance, and deduplicates active RGB100 colors for O(U^2) Gram evaluation. */
function stratifiedPermutationOmnibus(qIn: Cells, rIn: Cells) {
  const activeOrig: number[] = [];
  let sumQ = 0;
  let sumR = 0;
  for (let c = 0; c < STANDARD_KEYS.length; c++) {
    const k = STANDARD_KEYS[c];
    const ql = qIn[k]?.rgb_arr.length ?? 0;
    const rl = rIn[k]?.rgb_arr.length ?? 0;
    if (ql >= 2 && rl >= 2) {
      activeOrig.push(c);
      sumQ += ql;
      sumR += rl;
    }
  }
  const M = activeOrig.length;
  if (M < 16) {
    return {
      omnibusP: 1,
      truncScore: 0,
      minComponentP: 1,
      permutations: 0,
    };
  }

  let swapQR = sumQ > sumR;
  if (sumQ === sumR) {
    outer: for (const orig of activeOrig) {
      const k = STANDARD_KEYS[orig];
      const qa = [...qIn[k].rgb_arr].sort(compareRgb);
      const ra = [...rIn[k].rgb_arr].sort(compareRgb);
      if (qa.length !== ra.length) {
        swapQR = qa.length > ra.length;
        break;
      }
      for (let i = 0; i < qa.length; i++) {
        const cmp = compareRgb(qa[i], ra[i]);
        if (cmp !== 0) {
          swapQR = cmp > 0;
          break outer;
        }
      }
    }
  }
  const q = swapQR ? rIn : qIn;
  const r = swapQR ? qIn : rIn;

  const activePos = new Int32Array(STANDARD_KEYS.length).fill(-1);
  activeOrig.forEach((orig, i) => {
    activePos[orig] = i;
  });

  const allPts: RGB[] = [];
  for (const orig of activeOrig) {
    const k = STANDARD_KEYS[orig];
    for (const p of q[k].rgb_arr) allPts.push(p);
    for (const p of r[k].rgb_arr) allPts.push(p);
  }
  allPts.sort(compareRgb);
  const uniqRGB: RGB[] = [];
  for (let i = 0; i < allPts.length; i++) {
    if (i === 0 || compareRgb(allPts[i], allPts[i - 1]) !== 0) uniqRGB.push(allPts[i]);
  }
  const U = uniqRGB.length;
  const colorKey = (p: RGB) => `${p[0]},${p[1]},${p[2]}`;
  const colorToId = new Map<string, number>();
  for (let u = 0; u < U; u++) colorToId.set(colorKey(uniqRGB[u]), u);

  const KmsU = new Float64Array(U * U);
  for (let u = 0; u < U; u++) {
    KmsU[u * U + u] = 1;
    const pu = uniqRGB[u];
    for (let v = u + 1; v < U; v++) {
      const pv = uniqRGB[v];
      const sq = (pu[0] - pv[0]) ** 2 + (pu[1] - pv[1]) ** 2 + (pu[2] - pv[2]) ** 2;
      const val = 0.25 * (Math.exp(-sq / 18) + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
      KmsU[u * U + v] = val;
      KmsU[v * U + u] = val;
    }
  }

  const nArr = new Int32Array(M);
  const mArr = new Int32Array(M);
  const NArr = new Int32Array(M);
  const isRand = new Uint8Array(M);
  const isHex = new Uint8Array(M);
  const cellUids: Int32Array[] = [];
  const obsIdx: Int32Array[] = [];

  for (let a = 0; a < M; a++) {
    const orig = activeOrig[a];
    const k = STANDARD_KEYS[orig];
    const qc = q[k].rgb_arr;
    const rc = r[k].rgb_arr;
    const n = qc.length;
    const m = rc.length;
    const N = n + m;
    nArr[a] = n;
    mArr[a] = m;
    NArr[a] = N;
    isRand[a] = STANDARD_RAND_FLAGS[orig] ? 1 : 0;
    isHex[a] = STANDARD_HEX_FLAGS[orig] ? 1 : 0;
    const tagged = [
      ...qc.map((p) => ({ uid: colorToId.get(colorKey(p))!, isQ: 1 })),
      ...rc.map((p) => ({ uid: colorToId.get(colorKey(p))!, isQ: 0 })),
    ];
    tagged.sort((x, y) => x.uid - y.uid || y.isQ - x.isQ);
    const uids = new Int32Array(N);
    const oi = new Int32Array(N);
    let qi = 0;
    let ri = n;
    for (let i = 0; i < N; i++) {
      uids[i] = tagged[i].uid;
      if (tagged[i].isQ) oi[qi++] = i;
      else oi[ri++] = i;
    }
    cellUids.push(uids);
    obsIdx.push(oi);
  }

  const activeLangPairs: [number, number][] = [];
  for (const [oa, ob] of STANDARD_LANG_IDX_PAIRS) {
    const a = activePos[oa];
    const b = activePos[ob];
    if (a >= 0 && b >= 0) activeLangPairs.push([a, b]);
  }
  const activeFmtPairs: [number, number][] = [];
  for (const [oa, ob] of STANDARD_FMT_IDX_PAIRS) {
    const a = activePos[oa];
    const b = activePos[ob];
    if (a >= 0 && b >= 0) activeFmtPairs.push([a, b]);
  }

  const wAll = new Float64Array(U);
  const wHex = new Float64Array(U);
  const pXAll = new Float64Array(U);
  const pYAll = new Float64Array(U);
  const workIdx: Int32Array[] = Array.from({ length: M }, (_, a) =>
    Int32Array.from({ length: NArr[a] }, (_, i) => i),
  );
  const mat = new Float64Array((OMNIBUS_PERMUTATIONS + 1) * OMNIBUS_STAT_COUNT);

  let seed = 20261218;
  const rand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  function evalRow(idxs: Int32Array[], rowOff: number) {
    wAll.fill(0);
    wHex.fill(0);
    pXAll.fill(0);
    pYAll.fill(0);
    let sUms = 0;
    let sDisp = 0;
    let sDispRandSq = 0;
    let sumDiagMs = 0;
    let sumDiagHexEx = 0;
    let sumDiagPoolDisp = 0;
    let sPoolHexUex = 0;

    for (let a = 0; a < M; a++) {
      const n = nArr[a];
      const m = mArr[a];
      const N = NArr[a];
      const idx = idxs[a];
      const uids = cellUids[a];
      const invN = 1 / n;
      const invM = 1 / m;
      let xxM = 0;
      let yyM = 0;
      let xyM = 0;
      let xxE = 0;
      let yyE = 0;
      let xyE = 0;
      for (let i = 0; i < n; i++) {
        const ui = uids[idx[i]];
        const rowU = ui * U;
        wAll[ui] += invN;
        pXAll[ui] += invN;
        if (isHex[a]) wHex[ui] += invN;
        for (let j = i + 1; j < n; j++) {
          const uj = uids[idx[j]];
          xxM += KmsU[rowU + uj];
          if (ui === uj) xxE++;
        }
        for (let j = n; j < N; j++) {
          const uj = uids[idx[j]];
          xyM += KmsU[rowU + uj];
          if (ui === uj) xyE++;
        }
      }
      for (let i = n; i < N; i++) {
        const ui = uids[idx[i]];
        const rowU = ui * U;
        wAll[ui] -= invM;
        pYAll[ui] += invM;
        if (isHex[a]) wHex[ui] -= invM;
        for (let j = i + 1; j < N; j++) {
          const uj = uids[idx[j]];
          yyM += KmsU[rowU + uj];
          if (ui === uj) yyE++;
        }
      }
      const n2 = n * (n - 1);
      const m2 = m * (m - 1);
      const nm = n * m;
      const uM = (2 * xxM) / n2 + (2 * yyM) / m2 - (2 * xyM) / nm;
      const uE = (2 * xxE) / n2 + (2 * yyE) / m2 - (2 * xyE) / nm;
      const dM = (2 * xxM) / n2 - (2 * yyM) / m2;
      sUms += uM;
      sDisp += dM;
      if (isRand[a]) sDispRandSq += dM * dM;
      sumDiagMs += (n + 2 * xxM) / (n * n) + (m + 2 * yyM) / (m * m) - (2 * xyM) / nm;
      const bXXe = (n + 2 * xxE) / (n * n);
      const bYYe = (m + 2 * yyE) / (m * m);
      const bXYe = xyE / nm;
      sumDiagPoolDisp += bXXe - bYYe;
      if (isHex[a]) {
        sumDiagHexEx += bXXe + bYYe - 2 * bXYe;
        sPoolHexUex += uE;
      }
    }

    let quadMsAll = 0;
    let quadHexEx = 0;
    let quadPoolDisp = 0;
    for (let u = 0; u < U; u++) {
      const wu = wAll[u];
      if (wu !== 0) {
        quadMsAll += wu * wu;
        const rowU = u * U;
        for (let v = u + 1; v < U; v++) {
          const wv = wAll[v];
          if (wv !== 0) quadMsAll += 2 * wu * wv * KmsU[rowU + v];
        }
      }
      const wh = wHex[u];
      if (wh !== 0) quadHexEx += wh * wh;
      const px = pXAll[u];
      const py = pYAll[u];
      if (px !== 0 || py !== 0) quadPoolDisp += px * px - py * py;
    }

    const sCrossAll = 0.5 * (quadMsAll - sumDiagMs);
    const sPoolAllMs = sUms + 2 * sCrossAll;
    const sPoolHexEx = sPoolHexUex + (quadHexEx - sumDiagHexEx);
    const sPoolDispEx = 0.5 * (quadPoolDisp - sumDiagPoolDisp);

    let sLangDot = 0;
    let sLangCons = 0;
    for (const [a, b] of activeLangPairs) {
      const na = nArr[a];
      const ma = mArr[a];
      const Na = NArr[a];
      const pa = idxs[a];
      const ua = cellUids[a];
      const nb = nArr[b];
      const mb = mArr[b];
      const Nb = NArr[b];
      const pb = idxs[b];
      const ub = cellUids[b];
      let xx = 0;
      let yy = 0;
      let xy = 0;
      let yx = 0;
      let exx = 0;
      let eyy = 0;
      for (let i = 0; i < na; i++) {
        const ui = ua[pa[i]];
        const rowU = ui * U;
        for (let j = 0; j < nb; j++) {
          const uj = ub[pb[j]];
          xx += KmsU[rowU + uj];
          if (ui === uj) exx++;
        }
        for (let j = nb; j < Nb; j++) xy += KmsU[rowU + ub[pb[j]]];
      }
      for (let i = na; i < Na; i++) {
        const ui = ua[pa[i]];
        const rowU = ui * U;
        for (let j = 0; j < nb; j++) yx += KmsU[rowU + ub[pb[j]]];
        for (let j = nb; j < Nb; j++) {
          const uj = ub[pb[j]];
          yy += KmsU[rowU + uj];
          if (ui === uj) eyy++;
        }
      }
      sLangDot += xx / (na * nb) + yy / (ma * mb) - xy / (na * mb) - yx / (ma * nb);
      sLangCons += exx / (na * nb) - eyy / (ma * mb);
    }

    let sFmtCons = 0;
    for (const [a, b] of activeFmtPairs) {
      const na = nArr[a];
      const ma = mArr[a];
      const Na = NArr[a];
      const pa = idxs[a];
      const ua = cellUids[a];
      const nb = nArr[b];
      const mb = mArr[b];
      const Nb = NArr[b];
      const pb = idxs[b];
      const ub = cellUids[b];
      let exx = 0;
      let eyy = 0;
      for (let i = 0; i < na; i++) {
        const ui = ua[pa[i]];
        for (let j = 0; j < nb; j++) if (ui === ub[pb[j]]) exx++;
      }
      for (let i = na; i < Na; i++) {
        const ui = ua[pa[i]];
        for (let j = nb; j < Nb; j++) if (ui === ub[pb[j]]) eyy++;
      }
      sFmtCons += exx / (na * nb) - eyy / (ma * mb);
    }

    mat[rowOff + 0] = sCrossAll;
    mat[rowOff + 1] = sPoolAllMs;
    mat[rowOff + 2] = sPoolHexEx;
    mat[rowOff + 3] = sLangDot;
    mat[rowOff + 4] = Math.abs(sDisp);
    mat[rowOff + 5] = sDispRandSq;
    mat[rowOff + 6] = Math.abs(sLangCons);
    mat[rowOff + 7] = Math.abs(sFmtCons);
    mat[rowOff + 8] = Math.abs(sPoolDispEx);
  }

  evalRow(obsIdx, 0);
  let anyPositive = false;
  for (let s = 0; s < OMNIBUS_STAT_COUNT; s++) {
    if (mat[s] > 1e-12) {
      anyPositive = true;
      break;
    }
  }
  if (!anyPositive) {
    return {
      omnibusP: 1,
      truncScore: 0,
      minComponentP: 1,
      permutations: OMNIBUS_PERMUTATIONS,
    };
  }

  for (let b = 1; b <= OMNIBUS_PERMUTATIONS; b++) {
    for (let a = 0; a < M; a++) {
      const arr = workIdx[a];
      const N = NArr[a];
      for (let i = N - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
    }
    evalRow(workIdx, b * OMNIBUS_STAT_COUNT);
  }

  const truncSum = new Float64Array(OMNIBUS_PERMUTATIONS + 1);
  const col = new Float64Array(OMNIBUS_PERMUTATIONS + 1);
  const order = Int32Array.from({ length: OMNIBUS_PERMUTATIONS + 1 }, (_, i) => i);
  let minComponentP = 1;
  for (let s = 0; s < OMNIBUS_STAT_COUNT; s++) {
    for (let b = 0; b <= OMNIBUS_PERMUTATIONS; b++) col[b] = mat[b * OMNIBUS_STAT_COUNT + s];
    order.sort((i, j) => col[j] - col[i]);
    let i = 0;
    while (i <= OMNIBUS_PERMUTATIONS) {
      let j = i;
      while (j + 1 <= OMNIBUS_PERMUTATIONS && Math.abs(col[order[j + 1]] - col[order[i]]) <= 1e-12) {
        j++;
      }
      if (col[order[i]] > 1e-12) {
        const pVal = (j + 1) / (OMNIBUS_PERMUTATIONS + 1);
        for (let t = i; t <= j; t++) {
          if (order[t] === 0 && pVal < minComponentP) minComponentP = pVal;
          if (pVal < OMNIBUS_TRUNC_TAU) truncSum[order[t]] += -Math.log(pVal / OMNIBUS_TRUNC_TAU);
        }
      }
      i = j + 1;
    }
  }

  const obs = truncSum[0];
  if (obs <= 1e-12) {
    return {
      omnibusP: 1,
      truncScore: 0,
      minComponentP,
      permutations: OMNIBUS_PERMUTATIONS,
    };
  }
  let ge = 1;
  for (let b = 1; b <= OMNIBUS_PERMUTATIONS; b++) {
    if (truncSum[b] >= obs - 1e-12) ge++;
  }
  return {
    omnibusP: ge / (OMNIBUS_PERMUTATIONS + 1),
    truncScore: obs,
    minComponentP,
    permutations: OMNIBUS_PERMUTATIONS,
  };
}

function exactKernel(a: RGB, b: RGB): number {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] ? 1 : 0;
}

function fineKernel(a: RGB, b: RGB): number {
  const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  return 0.5 * (sq === 0 ? 1 : 0) + 0.5 * Math.exp(-sq / 18);
}

function multiScaleKernel(a: RGB, b: RGB): number {
  const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  return 0.25 * ((sq === 0 ? 1 : 0) + Math.exp(-sq / 18) + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
}

/** Unbiased within-cell MMD^2 U-statistic and its exact closed-form permutation
 * variance over all C(n+m, n) partitions (E_pi[u] = 0 identically for n,m >= 2). */
function withinCellExactMoment(x: Colors, y: Colors) {
  const n = x.length;
  const m = y.length;
  const N = n + m;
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

/** Unbiased cross-cell RKHS inner product <mu_a, mu_b> and its exact closed-form
 * permutation variance under independent within-cell relabeling. */
function crossCellPairExactMoment(xa: Colors, ya: Colors, xb: Colors, yb: Colors) {
  const na = xa.length;
  const ma = ya.length;
  const Na = na + ma;
  const nb = xb.length;
  const mb = yb.length;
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

/** Exact closed-form unbiased within-cell dispersion difference
 * d = k_XX(off-diag) - k_YY(off-diag) and its permutation variance (E_pi[d] = 0). */
function withinCellDispersionExactMoment(x: Colors, y: Colors, kernel: KernelFn) {
  const n = x.length;
  const m = y.length;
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

/** Exact closed-form stratified permutation moments for both cross-cell RKHS dot
 * and cross-cell consistency shift delta = k(Xa,Xb) - k(Ya,Yb) (equal cell weights). */
function crossCellPairConsistencyMoment(
  xa: Colors,
  ya: Colors,
  xb: Colors,
  yb: Colors,
  kernel: KernelFn,
) {
  const na = xa.length;
  const ma = ya.length;
  const Na = na + ma;
  const nb = xb.length;
  const mb = yb.length;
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

function structuredOrthogonalSupport(query: Cells, reference: Cells, keys: string[]) {
  if (keys.length < 16) {
    return {
      version: "standard60-v11" as const,
      langDotZ: 0,
      fmtConsistZ: 0,
      langConsistZ: 0,
      dispZ: 0,
      structNormZ: 0,
    };
  }
  const valid = new Set(keys);
  let sumD = 0;
  let varD = 0;
  for (const key of keys) {
    const w = withinCellDispersionExactMoment(query[key].rgb_arr, reference[key].rgb_arr, multiScaleKernel);
    sumD += w.d;
    varD += w.variance;
  }
  let sumLangDot = 0;
  let varLangDot = 0;
  let sumLangDelta = 0;
  let varLangDelta = 0;
  for (const [a, b] of LANG_PAIRS) {
    if (!valid.has(a) || !valid.has(b)) continue;
    const cm = crossCellPairConsistencyMoment(
      query[a].rgb_arr,
      reference[a].rgb_arr,
      query[b].rgb_arr,
      reference[b].rgb_arr,
      multiScaleKernel,
    );
    sumLangDot += cm.dot;
    varLangDot += cm.varDot;
    const ce = crossCellPairConsistencyMoment(
      query[a].rgb_arr,
      reference[a].rgb_arr,
      query[b].rgb_arr,
      reference[b].rgb_arr,
      exactKernel,
    );
    sumLangDelta += ce.delta;
    varLangDelta += ce.varDelta;
  }
  let sumFmtDelta = 0;
  let varFmtDelta = 0;
  for (const [a, b] of FORMAT_PAIRS) {
    if (!valid.has(a) || !valid.has(b)) continue;
    const ce = crossCellPairConsistencyMoment(
      query[a].rgb_arr,
      reference[a].rgb_arr,
      query[b].rgb_arr,
      reference[b].rgb_arr,
      exactKernel,
    );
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
    version: "standard60-v11" as const,
    langDotZ,
    fmtConsistZ,
    langConsistZ,
    dispZ,
    structNormZ,
  };
}

/** All pairs contribute to the kernels. Only exact recurrence excludes the
 * diagonal within a group. Two equal RGB values from different draws count. */
function similarity(a: Colors, b: Colors, within = false) {
  let fine = 0,
    wide = 0,
    hits = 0;
  const pairs = a.length * b.length;
  for (const x of a)
    for (const y of b) {
      const squared = (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
      fine += Math.exp(-squared / (2 * 3 ** 2));
      if (!within) wide += Math.exp(-squared / (2 * 45 ** 2));
      if (!squared) hits++;
    }
  const diagonal = within ? a.length : 0;
  return { fine: fine / pairs, wide: wide / pairs, exact: (hits - diagonal) / (pairs - diagonal) };
}

// Accumulate the dot product against all earlier cells before updating the
// histogram. A color's frequency is normalized separately on each side.
// This counts each unordered pair of cells once, even with unequal depths.
function recurringDifference(previous: Map<string, number>, a: Colors, b: Colors) {
  const delta = new Map<string, number>();
  for (const [group, sign] of [
    [a, 1],
    [b, -1],
  ] as const) {
    const weight = sign / group.length;
    for (const rgb of group) {
      const key = rgb.join(",");
      delta.set(key, (delta.get(key) ?? 0) + weight);
    }
  }
  let sum = 0;
  for (const [key, difference] of delta) {
    const earlier = previous.get(key) ?? 0;
    sum += difference * earlier;
    previous.set(key, earlier + difference);
  }
  return sum;
}

// In addition to v5's tests, later policies check how much a high score is supported by
// the observed colors. These are descriptive quantities, not p-values.
function disagreement(a: Colors, b: Colors, random: boolean, within: boolean, medium: boolean) {
  let different = 0;
  let mediumLoss = 0;
  let broad = 0;
  let components = 0;
  let absolute = 0;
  for (const x of a) {
    for (const y of b) {
      const r = (x[0] - y[0]) ** 2;
      const g = (x[1] - y[1]) ** 2;
      const bl = (x[2] - y[2]) ** 2;
      if (r + g + bl === 0) continue;
      different++;
      if (medium) mediumLoss -= Math.expm1(-(r + g + bl) / 200);
      broad -= Math.expm1(-(r + g + bl) / 4050);
      if (random) {
        absolute += Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]);
        components -= Math.expm1(-r / 1800) + Math.expm1(-g / 1800) + Math.expm1(-bl / 1800);
      }
    }
  }
  const all = a.length * b.length;
  // Self-pairs contribute zero loss. Only empirical averages include them in the denominator.
  const independent = within ? all - a.length : all;
  return {
    empirical: different / all,
    medium: mediumLoss / all,
    exact: different / independent,
    broad: broad / independent,
    components: components / (3 * independent),
    empiricalComponents: components / (3 * all),
    empiricalAbsolute: absolute / (300 * all),
  };
}

// Same prompt in two languages, or the same request expressed as HEX and RGB.
// Compare recurrence across all distinct draws within a side, including draws
// from both cells. Missing groups provide no evidence.
function pairedPromptSupport(query: Cells, reference: Cells, pairedKeys: string[]) {
  const valid = new Set(pairedKeys);
  const within = (colors: Colors, compareSpread: boolean) => {
    let hits = 0;
    let distance = 0;
    for (let i = 0; i < colors.length; i++) {
      const x = colors[i];
      for (let j = 0; j < i; j++) {
        const y = colors[j];
        if (x[0] === y[0] && x[1] === y[1] && x[2] === y[2]) {
          hits++;
        } else if (compareSpread) {
          const squared = (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
          distance -= Math.expm1(-squared / 800);
        }
      }
    }
    const pairs = (colors.length * (colors.length - 1)) / 2;
    return { recurrence: hits / pairs, spread: distance / pairs };
  };
  const pair = (first: string, second: string, compareSpread: boolean) => {
    if (!valid.has(first) || !valid.has(second)) return { gap: 0, spread: 0 };
    const a = [...query[first].rgb_arr, ...query[second].rgb_arr];
    const b = [...reference[first].rgb_arr, ...reference[second].rgb_arr];
    let hits = 0;
    for (const x of a) for (const y of b) if (x[0] === y[0] && x[1] === y[1] && x[2] === y[2]) hits++;
    const left = within(a, compareSpread);
    const right = within(b, compareSpread);
    return {
      gap: Math.max(0, Math.max(left.recurrence, right.recurrence) - hits / (a.length * b.length)),
      spread: Math.abs(left.spread - right.spread),
    };
  };
  let languageGap = 0,
    formatGap = 0,
    formatSpread = 0;
  for (const id of TASKS) {
    if (id.startsWith("hex_")) {
      languageGap += pair(id + "|en", id + "|zh", false).gap;
    } else {
      for (const language of ["|en", "|zh"]) {
        const other = "hex_" + id.slice(4);
        const value = pair(id + language, other + language, true);
        formatGap += value.gap;
        formatSpread = Math.max(formatSpread, value.spread);
      }
    }
  }
  return { languageGap: languageGap / 7, formatGap: formatGap / 6, formatSpread };
}

function highScoreSupport(
  query: Cells,
  reference: Cells,
  keys: string[],
  version: Extract<StandardScoreEvidence, { normZ: number }>["version"],
) {
  if (version === "standard60-v5") return { version };
  if (version === "standard60-v11") return structuredOrthogonalSupport(query, reference, keys);
  if (keys.length < 16) {
    const empty = { spread: 0, repeat: 0, target: 100 };
    if (version === "standard60-v6") return { version, ...empty };
    const sparse = { ...empty, gap: 0, contrast: 0 };
    if (version === "standard60-v7") return { version, ...sparse };
    const sparseExact = { ...sparse, recurrence: 0, difference: 0 };
    if (version === "standard60-v8") return { version, ...sparseExact };
    const paired = { ...sparseExact, languageGap: 0, formatGap: 0, formatSpread: 0 };
    return version === "standard60-v9" ? { version, ...paired } : { version, ...paired, hexMismatch: 0 };
  }
  let gap = 0,
    peakDistance = 0,
    background = 0,
    randomCount = 0;
  let left = 0,
    right = 0;
  let xx = 0,
    yy = 0,
    xy = 0;
  let hexMismatch = 0;
  let hexSpread = 0,
    randomGap = 0,
    peak = 0,
    mismatch = 0,
    repeat = 0;
  for (const key of keys) {
    const a = query[key].rgb_arr;
    const b = reference[key].rgb_arr;
    const random = key.includes("_random|");
    const medium = version === "standard60-v10" && key.startsWith("hex_");
    const x = disagreement(a, a, random, true, medium);
    const y = disagreement(b, b, random, true, medium);
    const z = disagreement(a, b, random, false, medium);
    // Weight half of the empirical squared MMD by the average cross-side
    // dissimilarity. Narrow differences between nearby colors count less.
    if (medium) hexMismatch += z.medium * Math.max(0, z.medium - (x.medium + y.medium) / 2);
    xx += 1 - x.empirical;
    yy += 1 - y.empirical;
    xy += 1 - z.empirical;
    // 1 - the off-diagonal mismatch rate is the chance of matching two
    // different draws. The empirical contrast equals ||p - q||^2 / 2.
    left += 1 - x.exact;
    right += 1 - y.exact;
    mismatch += Math.max(0, z.empirical - (x.empirical + y.empirical) / 2);

    // Scale off-diagonal dispersion to the three-draw reference convention.
    if (key.startsWith("hex_")) hexSpread += (2 / 3) * Math.sqrt(x.broad * y.broad);
    if (random) {
      randomGap += Math.max(0, z.broad - (2 / 3) * Math.min(x.broad, y.broad));
      peak = Math.max(peak, z.components - (x.components + y.components) / 3);
      // Compare random-cell variation directly. A large common spread alone
      // cannot trigger the contrast adjustment. Both empirical distances include the diagonal.
      randomCount++;
      gap += Math.abs(x.broad - y.broad) / 4;
      peakDistance = Math.max(
        peakDistance,
        z.empiricalComponents - (x.empiricalComponents + y.empiricalComponents) / 2,
      );
      background +=
        Math.max(0, z.empiricalAbsolute - (x.empiricalAbsolute + y.empiricalAbsolute) / 2) / 4;
    }
    repeat += Math.max(0, z.exact - Math.min(x.exact, y.exact)) / 20;
    repeat += Math.abs(x.exact - y.exact) / 80;
    if (key.includes("_favorite|")) {
      repeat += Math.max(0, z.exact - (x.exact + y.exact) / 2) / 8;
    }
  }
  // Fixed denominators keep missing cells from amplifying the remaining ones.
  const difference = Math.max(0, 1 - xy / Math.sqrt(xx * yy));
  const spread = Math.min(1, 3.5 * difference) * (hexSpread / 14 + (0.35 * randomGap) / 4);
  if (version === "standard60-v6") {
    const target = Math.max(90, Math.min(100, 104 - (45 * mismatch) / 20 - 20 * peak));
    return { version, spread, repeat, target };
  }
  const target = Math.max(90, Math.min(100, 104 - (48 * mismatch) / 20 - 18 * peak));
  const contrast = randomCount === 4 ? Math.max(0, peakDistance - 2.25 * (0.05 + background)) : 0;
  const details = { spread, repeat, target, gap, contrast };
  if (version === "standard60-v7") return { version, ...details };
  const exact = { ...details, recurrence: Math.sqrt(left * right) / 20, difference: mismatch / 20 };
  if (version === "standard60-v8") return { version, ...exact };
  const paired = { ...exact, ...pairedPromptSupport(query, reference, keys) };
  return version === "standard60-v9"
    ? { version, ...paired }
    : { version, ...paired, hexMismatch: hexMismatch / 14 };
}

/** Weight task-language cells equally.
 * v1/v3/v4 are retained for reproducing earlier offline controls.
 * v5 through v10 use the same orthogonal permutation statistics. */
export function standardScoreEvidence(
  query: Cells,
  reference: Cells,
  version: StandardScoreEvidence["version"] = "standard60-v1",
  options?: { seed?: number; permutations?: number },
): StandardScoreEvidence {
  if (version === "standard60-v13") {
    return groupedPermutationOmnibusV13(query, reference, options);
  }
  let excess = 0,
    pairedCells = 0;
  let hexCells = 0,
    hexTail = 0,
    distance = 0,
    gaps = 0,
    exact = 0;
  const orthogonal =
    version !== "standard60-v1" &&
    version !== "standard60-v3" &&
    version !== "standard60-v4" &&
    version !== "standard60-v12";
  const previous = version === "standard60-v4" ? new Map<string, number>() : undefined;
  let crossCell = 0;
  const pairedKeys: string[] = [];
  for (const key of Object.keys(query).sort()) {
    if (version === "standard60-v12" && !STANDARD_KEY_IDX.has(key)) continue;
    const x = query[key].rgb_arr;
    const y = reference[key]?.rgb_arr;
    if (!y || x.length < 2 || y.length < 2) continue;
    pairedKeys.push(key);
    const cross = similarity(x, y);
    const tail = Math.max(0, 0.8 - cross.wide);
    excess += tail;
    pairedCells++;
    if (version === "standard60-v1" || version === "standard60-v12" || orthogonal) continue;
    const xx = similarity(x, x, true),
      yy = similarity(y, y, true);
    distance += Math.max(0, (xx.fine + yy.fine) / 2 - cross.fine);
    gaps += 1 - cross.fine;
    exact += (xx.exact + yy.exact) / 2 - cross.exact;
    if (previous) crossCell += recurringDifference(previous, x, y);
    if (key.startsWith("hex_")) {
      hexTail += tail;
      hexCells++;
    }
  }
  const count = Math.max(1, pairedCells);
  const meanExcess = excess / count;
  const coverageLimit = pairedCells < 12 ? 79 : pairedCells < 16 ? 84 : 100;
  if (version === "standard60-v1") {
    const colorLimit = Math.max(80, Math.round(100 - 90 * meanExcess));
    return {
      version,
      pairedCells,
      meanExcess,
      ceiling: Math.min(colorLimit, coverageLimit),
      reason: coverageLimit <= colorLimit && coverageLimit < 100 ? "coverage" : "color",
    };
  }

  if (version === "standard60-v12") {
    const omni = stratifiedPermutationOmnibus(query, reference);
    return {
      version,
      pairedCells,
      meanExcess,
      ceiling: coverageLimit,
      reason: pairedCells < 16 ? "coverage" : "color",
      ...omni,
    };
  }

  if (orthogonal) {
    const support = highScoreSupport(query, reference, pairedKeys, version);
    if (pairedCells < 16) {
      return {
        ...support,
        pairedCells,
        meanExcess,
        ceiling: coverageLimit,
        withinZ: 0,
        crossZ: 0,
        normZ: 0,
        reason: "coverage",
      };
    }
    let sumU = 0;
    let sumVarW = 0;
    for (const key of pairedKeys) {
      const w = withinCellExactMoment(query[key].rgb_arr, reference[key].rgb_arr);
      sumU += w.u;
      sumVarW += w.variance;
    }
    const withinZ = sumVarW > 1e-12 ? sumU / Math.sqrt(sumVarW) : 0;

    let sumDot = 0;
    let sumVarX = 0;
    for (let i = 0; i < pairedKeys.length; i++) {
      const xa = query[pairedKeys[i]].rgb_arr;
      const ya = reference[pairedKeys[i]].rgb_arr;
      for (let j = i + 1; j < pairedKeys.length; j++) {
        const c = crossCellPairExactMoment(
          xa,
          ya,
          query[pairedKeys[j]].rgb_arr,
          reference[pairedKeys[j]].rgb_arr,
        );
        sumDot += c.dot;
        sumVarX += c.variance;
      }
    }
    const crossZ = sumVarX > 1e-12 ? sumDot / Math.sqrt(sumVarX) : 0;
    const normZ = Math.hypot(Math.max(0, withinZ), Math.max(0, crossZ));
    return {
      ...support,
      pairedCells,
      meanExcess,
      ceiling: coverageLimit,
      withinZ,
      crossZ,
      normZ,
      reason: withinZ >= crossZ ? "exact" : "color",
    };
  }

  // HEX and RGB triplets have different broad color variability. Use both
  // formats for the fine-scale distance and the exact recurrence contrast.
  const shape = hexTail / Math.max(1, hexCells) + 0.8 * (distance / count) + 0.2 * (gaps / count);
  const shapeTarget = 110 - 60 * shape;
  const exactTarget = 100 - 200 * (exact / count + (0.75 * crossCell) / count);
  return {
    version,
    pairedCells,
    meanExcess,
    ceiling: coverageLimit,
    target: Math.max(80, Math.min(100, shapeTarget, exactTarget)),
    reason: coverageLimit < 100 ? "coverage" : exactTarget < shapeTarget ? "exact" : "color",
  };
}

/** A soft adjustment only. The sparse-reference ceiling is applied separately.
 * Use the visible score with channel charges added back so these deductions
 * cannot cancel one another. A signed or noisy sample never earns new points. */
export function standardScoreDeduction(
  visible: number,
  channel: number,
  evidence: StandardScoreEvidence,
) {
  if (evidence.version === "standard60-v1" || evidence.pairedCells < 16) return 0;
  if (evidence.version === "standard60-v13") {
    const color = visible + channel;
    const nom = nominalDeductionV13(evidence.pNumerator, evidence.pDenominator);
    return Math.min(V13_MAX_DEDUCTION, nom, Math.max(0, color - 80));
  }
  if (evidence.version === "standard60-v12") {
    if (evidence.omnibusP >= OMNIBUS_START_P) return 0;
    const color = visible + channel;
    return Math.min(
      OMNIBUS_MAX_DEDUCTION,
      Math.max(0, color - 80),
      Math.max(0, Math.round(OMNIBUS_SLOPE * (-Math.log10(evidence.omnibusP) - OMNIBUS_START_LOG10))),
    );
  }
  if ("normZ" in evidence) {
    // Compute all adjustments at the same pre-channel score, including on signature replay.
    const color = visible + channel;
    const shift = Math.min(
      6,
      Math.max(0, color - 80),
      Math.max(0, Math.round(3 * (evidence.normZ - 1.5))),
    );
    if (evidence.version === "standard60-v5") return shift;
    if (evidence.version === "standard60-v11") {
      const struct = Math.min(
        6,
        Math.max(0, color - 80),
        Math.max(0, Math.round(3 * (evidence.structNormZ - 2.6))),
      );
      return Math.max(shift, struct);
    }
    if (color <= 84) return shift;
    let support: number;
    if (evidence.version === "standard60-v6") {
      support = Math.max(
        0,
        250 * (evidence.spread - 0.183),
        120 * (evidence.repeat - 1 / 3),
        color - evidence.target,
      );
    } else {
      // High variation alone is weak evidence in a three-draw query. Cap its
      // impact when neither side repeats much and the histograms barely differ.
      const paired = evidence.version === "standard60-v9" || evidence.version === "standard60-v10";
      const spread =
        evidence.version === "standard60-v7"
          ? Math.min(250 * (evidence.spread - 0.185), 20 * evidence.gap - 1.5)
          : Math.min(
              250 * (evidence.spread - (evidence.version === "standard60-v9" ? 0.175 : 0.18)),
              40 * evidence.gap - 5,
              100 * (evidence.recurrence + evidence.difference - 0.42),
              paired ? 100 * evidence.languageGap : Infinity,
            );
      support = Math.max(
        0,
        spread,
        120 * (evidence.repeat - (paired ? 0.4 : 0.34)),
        150 * evidence.contrast,
        color - evidence.target,
        paired ? 500 * (evidence.formatGap * evidence.formatSpread - 0.05) : 0,
        evidence.version === "standard60-v10" ? Math.min(3, 150 * (evidence.hexMismatch - 0.135)) : 0,
      );
    }
    // Round half-points consistently when sums of rational counts differ by a few ulps.
    return Math.max(shift, Math.min(6, color - 84, Math.round(support + 1e-9)));
  }
  if (evidence.target >= 100) return 0;
  return Math.min(4, Math.max(0, Math.round(0.8 * (visible + channel - evidence.target))));
}
