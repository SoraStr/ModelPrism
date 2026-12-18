// Frozen reference implementation of standard60-v12 (Round 28: Exact Stratified Permutation Omnibus).
// Pure RGB color geometry only (9 equal-weight unbiased statistics calibrated jointly via B=399
// deterministic stratified permutations). Zero diagonal bias, zero 18+3 depth-pooling bias,
// exact Q <-> R symmetry, order invariance, self-identity = 0, and zero access to model IDs,
// candidate rankings, vendors, routing metadata, or private reports.
import type { CellSummary } from "../../../src/core/types.js";
import { tasks } from "../selection.js";

type Cells = Record<string, CellSummary>;
type RGB = readonly [number, number, number];

const KEYS = tasks.flatMap((t) => [t + "|en", t + "|zh"]).sort();
const KEY_IDX = new Map(KEYS.map((k, i) => [k, i]));
const RAND_FLAGS = KEYS.map((k) => k.includes("_random|"));
const HEX_FLAGS = KEYS.map((k) => k.startsWith("hex_"));
const LANG_PAIRS = tasks.map((t) => [KEY_IDX.get(`${t}|en`)!, KEY_IDX.get(`${t}|zh`)!] as const);
const FMT_PAIRS = ["favorite", "random", "warm"].flatMap((t) =>
  (["en", "zh"] as const).map((l) => [KEY_IDX.get(`hex_${t}|${l}`)!, KEY_IDX.get(`rgb_${t}|${l}`)!] as const),
);

const STAT_COUNT = 9;
const PERMUTATIONS = 399;
const TRUNC_TAU = 0.15;
const START_P = 0.12;
const START_LOG10 = -Math.log10(START_P);
const SLOPE = 8;
const MAX_DEDUCTION = 10;

function compareRgb(a: RGB, b: RGB): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export interface OmnibusDiagnostic {
  paired: number;
  ceiling: number;
  reason: "coverage" | "color";
  omnibusP: number;
  truncScore: number;
  minComponentP: number;
  permutations: number;
}

/**
 * Compute exact deterministic stratified permutation omnibus p-value over 9 pure-RGB
 * equal-weight statistics:
 *   0: Cross_all_ms   (all cross-cell pairs multiscale RKHS dot)
 *   1: Pool_all_ms    (equal-weight pooled multiscale MMD^2 = U_ms + 2*Cross_all_ms)
 *   2: Pool_hex_ex    (equal-weight HEX-only exact pooled MMD^2)
 *   3: Cross_lang_ms  (10 bilingual pairs multiscale RKHS dot)
 *   4: Disp_ms_abs    (|sum_c d_c| off-diagonal multiscale dispersion shift)
 *   5: Disp_rand_sq   (sum_{c in rand} d_c^2 random-cell dispersion energy)
 *   6: LangCons_ex    (|sum_lang delta_exact| bilingual exact consistency shift)
 *   7: FmtCons_ex     (|sum_fmt delta_exact| format exact consistency shift)
 *   8: Pool_disp_ex   (|sum_{a<b} delta_exact(a,b)| cross-task exact color reuse shift)
 */
export function diagnose(qIn: Cells, rIn: Cells): OmnibusDiagnostic {
  const activeOrig: number[] = [];
  let sumQ = 0;
  let sumR = 0;
  for (let c = 0; c < KEYS.length; c++) {
    const k = KEYS[c];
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
      paired: M,
      ceiling: M < 12 ? 79 : 84,
      reason: "coverage",
      omnibusP: 1,
      truncScore: 0,
      minComponentP: 1,
      permutations: 0,
    };
  }

  // Canonicalize Q <-> R order for exact bit-for-bit symmetry across unequal depths
  let swapQR = sumQ > sumR;
  if (sumQ === sumR) {
    outer: for (const orig of activeOrig) {
      const k = KEYS[orig];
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

  const activePos = new Int32Array(KEYS.length).fill(-1);
  activeOrig.forEach((orig, i) => {
    activePos[orig] = i;
  });

  // Build sorted canonical unique RGB100 palette across all active cells for O(U^2) Gram computation
  const allPts: RGB[] = [];
  for (const orig of activeOrig) {
    const k = KEYS[orig];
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
    const k = KEYS[orig];
    const qc = q[k].rgb_arr;
    const rc = r[k].rgb_arr;
    const n = qc.length;
    const m = rc.length;
    const N = n + m;
    nArr[a] = n;
    mArr[a] = m;
    NArr[a] = N;
    isRand[a] = RAND_FLAGS[orig] ? 1 : 0;
    isHex[a] = HEX_FLAGS[orig] ? 1 : 0;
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
  for (const [oa, ob] of LANG_PAIRS) {
    const a = activePos[oa];
    const b = activePos[ob];
    if (a >= 0 && b >= 0) activeLangPairs.push([a, b]);
  }
  const activeFmtPairs: [number, number][] = [];
  for (const [oa, ob] of FMT_PAIRS) {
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
  const mat = new Float64Array((PERMUTATIONS + 1) * STAT_COUNT);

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
  // Exact self-identity fast path: if no component is positive, return p = 1 immediately
  let anyPositive = false;
  for (let s = 0; s < STAT_COUNT; s++) {
    if (mat[s] > 1e-12) {
      anyPositive = true;
      break;
    }
  }
  if (!anyPositive) {
    return {
      paired: M,
      ceiling: 100,
      reason: "color",
      omnibusP: 1,
      truncScore: 0,
      minComponentP: 1,
      permutations: PERMUTATIONS,
    };
  }

  for (let b = 1; b <= PERMUTATIONS; b++) {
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
    evalRow(workIdx, b * STAT_COUNT);
  }

  const truncSum = new Float64Array(PERMUTATIONS + 1);
  const col = new Float64Array(PERMUTATIONS + 1);
  const order = Int32Array.from({ length: PERMUTATIONS + 1 }, (_, i) => i);
  let minComponentP = 1;
  for (let s = 0; s < STAT_COUNT; s++) {
    for (let b = 0; b <= PERMUTATIONS; b++) col[b] = mat[b * STAT_COUNT + s];
    order.sort((i, j) => col[j] - col[i]);
    let i = 0;
    while (i <= PERMUTATIONS) {
      let j = i;
      while (j + 1 <= PERMUTATIONS && Math.abs(col[order[j + 1]] - col[order[i]]) <= 1e-12) j++;
      if (col[order[i]] > 1e-12) {
        const pVal = (j + 1) / (PERMUTATIONS + 1);
        for (let t = i; t <= j; t++) {
          if (order[t] === 0 && pVal < minComponentP) minComponentP = pVal;
          if (pVal < TRUNC_TAU) truncSum[order[t]] += -Math.log(pVal / TRUNC_TAU);
        }
      }
      i = j + 1;
    }
  }

  const obs = truncSum[0];
  if (obs <= 1e-12) {
    return {
      paired: M,
      ceiling: 100,
      reason: "color",
      omnibusP: 1,
      truncScore: 0,
      minComponentP,
      permutations: PERMUTATIONS,
    };
  }
  let ge = 1;
  for (let b = 1; b <= PERMUTATIONS; b++) {
    if (truncSum[b] >= obs - 1e-12) ge++;
  }
  return {
    paired: M,
    ceiling: 100,
    reason: "color",
    omnibusP: ge / (PERMUTATIONS + 1),
    truncScore: obs,
    minComponentP,
    permutations: PERMUTATIONS,
  };
}

export function scoreCandidate(before: number, channel: number, d: OmnibusDiagnostic): number {
  const capped = Math.min(before, d.ceiling - channel);
  if (d.paired < 16 || d.omnibusP >= START_P) return capped;
  const color = capped + channel;
  const ded = Math.min(
    MAX_DEDUCTION,
    Math.max(0, color - 80),
    Math.max(0, Math.round(SLOPE * (-Math.log10(d.omnibusP) - START_LOG10))),
  );
  return capped - ded;
}
