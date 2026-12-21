import {
  computeAggregateDistance,
  computeExcessDispersion,
  energyPermutationTest,
  groupSamplesByCell,
  summarizeReferenceCell,
} from "./metrics.js";
import { resolveReferenceModel } from "./library.js";
import { distanceToCompositeColorScore } from "./verdict.js";
import {
  scorePureColorAgainstLibrary,
  type PureColorCandidate,
} from "./antiEvasion.js";
import {
  buildEndpointUrl,
  extractCompletion,
  normalizeProtocol,
  redactSecrets,
} from "./collector.js";
import { parseColorResponse } from "./parser.js";
import {
  renderConfirmationProbe,
  type ConfirmationPack,
} from "./confirmationPack.js";
import {
  isForbiddenCustomHeaderName,
  isValidCustomHeaderName,
  MAX_CUSTOM_HEADER_VALUE_LEN,
  setHeaderCaseInsensitive,
} from "./customHeaders.js";
import type {
  CollectorTarget,
  NormalizedProtocol,
  ProbeFormat,
  ProbeLang,
  ProbeSample,
  ReferenceCell,
  ReferenceLibraryData,
  ReferenceModel,
  ThresholdsData,
  VerificationReport,
} from "./types.js";

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]+$/;

export interface ConfirmationCellPlan {
  cell: string;
  taskId: string;
  lang: ProbeLang;
  reps: number;
  refSampleCount: number;
  refWithinRgb: number;
  refMaxPairwiseRgb: number;
  medianSepToLibraryRgb: number;
  discriminativeScore: number;
}

export type ConfirmationFlag =
  | "cross_track_bimodality"
  | "within_cell_bimodality"
  | "telemetry_id_split";

export interface WithinCellBimodalityDiag {
  cell: string;
  pooledCount: number;
  mainCount: number;
  confirmCount: number;
  refWithinRgb: number;
  clusterSizes: [number, number];
  betweenClusterRgb: number;
  withinClusterRadiusSum: number;
  separationRatio: number;
  crossTrackCellEnergy: number | null;
  isBimodalSplit: boolean;
}

export interface ConfirmationReport {
  claimedModelId: string;
  /** Whether confirmation ran on the same suite (`same_suite`) or cross-suite Stealth (`cross_suite_stealth`). */
  confirmationMode?: "same_suite" | "cross_suite_stealth";
  verdict:
    | "confirmed_unimodal"
    | "bimodal_evasion_detected"
    | "inconclusive_drift"
    | "insufficient_data";
  flags: ConfirmationFlag[];
  headline: string;
  summary: string;
  selectedCells: string[];
  /** Exact main batch used for this check, including its repetition indices. */
  mainTrialKeys: string[];
  mainSampleCount: number;
  confirmSampleCount: number;
  confirmValidCount: number;
  claimedMainScore: number | null;
  claimedConfirmScore: number | null;
  claimedConfirmPValue: number | null;
  claimedScoreDrop: number | null;
  crossTrackSharedCells: number;
  crossTrackEnergyReg: number | null;
  crossTrackURegClipped: number | null;
  crossTrackMatchScore: number | null;
  crossTrackPValue: number | null;
  pooledExcessDispersion: number | null;
  unimodalCellsEvaluated: number;
  bimodalCellsDetected: number;
  /** Non-identifying Base58 msg_01 validity split Fisher exact p-value (null if not Anthropic msg_01). */
  base58SplitPValue: number | null;
  mainBase58ValidRate: number | null;
  confirmBase58ValidRate: number | null;
  /** Top-3 pure-color suspects from the 15 confirmation calls (side_jsd stripped). */
  confirmPureColorTop3: PureColorCandidate[];
  cellDiagnostics: WithinCellBimodalityDiag[];
}

function rgbDist(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function meanRgb(rgbs: readonly [number, number, number][]): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const [x, y, z] of rgbs) {
    r += x;
    g += y;
    b += z;
  }
  const n = Math.max(1, rgbs.length);
  return [r / n, g / n, b / n];
}

function pairwiseStats(rgbs: readonly [number, number, number][]): {
  meanDist: number;
  maxDist: number;
} {
  if (rgbs.length < 2) return { meanDist: 0, maxDist: 0 };
  let sum = 0;
  let max = 0;
  let cnt = 0;
  for (let i = 0; i < rgbs.length; i++) {
    for (let j = i + 1; j < rgbs.length; j++) {
      const d = rgbDist(rgbs[i], rgbs[j]);
      sum += d;
      if (d > max) max = d;
      cnt++;
    }
  }
  return { meanDist: cnt > 0 ? sum / cnt : 0, maxDist: max };
}

function getModelCellMap(
  model: ReferenceModel,
  suite: "implicit_css" | "standard",
  preferCot: boolean
): Record<string, ReferenceCell> {
  if (suite === "implicit_css") {
    if (preferCot && model.cotImplicitCells && Object.keys(model.cotImplicitCells).length > 0) {
      return model.cotImplicitCells;
    }
    return model.implicitCells ?? {};
  }
  if (preferCot && model.cotCells && Object.keys(model.cotCells).length > 0) {
    return model.cotCells;
  }
  return model.cells ?? {};
}

/**
 * Dynamically select the Top-K strictly unimodal, high-separation anchor cells for a given
 * claimed model directly from the existing 224-model reference library (ZERO re-collection!).
 *
 * Automatically excludes:
 * - Universal clichés where most models agree (low `medianSepToLibraryRgb`, e.g. #0B1026)
 * - Naturally bimodal cells of the claimed model itself (high `refMaxPairwiseRgb` or `refWithinRgb`,
 *   e.g. `imp_avatar_tint|en` on claude-fable-5.2)
 */
export function selectConfirmationCells(
  claimedModel: string,
  library: ReferenceLibraryData,
  options: {
    suite?: "implicit_css" | "standard";
    cellCount?: number;
    repsPerCell?: number;
    languages?: ProbeLang[];
    preferCot?: boolean;
    maxWithinRgb?: number;
    maxPairwiseRgb?: number;
    /** Maximum allowed centroid shift (RGB) between standard and cot_low profiles of the claimed model. */
    maxCrossProfileShiftRgb?: number;
    availableTaskIds?: ReadonlySet<string>;
  } = {}
): ConfirmationCellPlan[] {
  const suite = options.suite ?? "implicit_css";
  const cellCount = Math.max(1, Math.min(8, options.cellCount ?? 5));
  const repsPerCell = Math.max(2, Math.min(6, options.repsPerCell ?? 3));
  const allowedLangs = new Set<string>(options.languages ?? ["en", "zh"]);
  const maxWithinRgb = options.maxWithinRgb ?? 26;
  const maxPairwiseRgb = options.maxPairwiseRgb ?? 58;
  const maxCrossProfileShiftRgb = options.maxCrossProfileShiftRgb ?? 35;

  const target = resolveReferenceModel(library, claimedModel);
  if (!target) return [];

  const cellMap = getModelCellMap(target, suite, Boolean(options.preferCot));
  const altCellMap = getModelCellMap(target, suite, !options.preferCot);
  const candidates: ConfirmationCellPlan[] = [];
  const unstableCrossProfileFallback: ConfirmationCellPlan[] = [];

  for (const [cell, refCell] of Object.entries(cellMap)) {
    const [taskId, lang] = cell.split("|");
    if (!taskId || !lang || !allowedLangs.has(lang)) continue;
    if (options.availableTaskIds && !options.availableTaskIds.has(taskId)) continue;
    const rgbs = refCell?.rgb ?? [];
    if (rgbs.length < 2) continue;

    const { meanDist: refWithinRgb, maxDist: refMaxPairwiseRgb } = pairwiseStats(rgbs);
    // Reject naturally bimodal or loose cells so genuine models never false-positive!
    if (refWithinRgb > maxWithinRgb || refMaxPairwiseRgb > maxPairwiseRgb) continue;

    const targetMean = meanRgb(rgbs);
    const altRgbs = altCellMap[cell]?.rgb ?? [];
    const crossProfileShiftRgb = altRgbs.length >= 2 ? rgbDist(targetMean, meanRgb(altRgbs)) : 0;

    const otherDists: number[] = [];
    for (const other of library.models) {
      if (other.id === target.id) continue;
      const otherMap = getModelCellMap(other, suite, Boolean(options.preferCot));
      const oc = otherMap[cell] ?? getModelCellMap(other, suite, !options.preferCot)[cell];
      if (!oc?.rgb?.length) continue;
      otherDists.push(rgbDist(targetMean, meanRgb(oc.rgb)));
    }
    if (otherDists.length < 10) continue;
    otherDists.sort((a, b) => a - b);
    const medianSepToLibraryRgb = otherDists[Math.floor(otherDists.length / 2)];
    // Penalize universal clichés with low population separation
    if (medianSepToLibraryRgb < 14) continue;

    const discriminativeScore = medianSepToLibraryRgb / (refWithinRgb + 10);
    const planItem: ConfirmationCellPlan = {
      cell,
      taskId,
      lang: lang as ProbeLang,
      reps: repsPerCell,
      refSampleCount: rgbs.length,
      refWithinRgb,
      refMaxPairwiseRgb,
      medianSepToLibraryRgb,
      discriminativeScore,
    };
    // Prefer cells that remain color-stable across standard <-> cot_low thinking state switches
    if (crossProfileShiftRgb > maxCrossProfileShiftRgb) {
      unstableCrossProfileFallback.push(planItem);
    } else {
      candidates.push(planItem);
    }
  }

  candidates.sort((a, b) => b.discriminativeScore - a.discriminativeScore);
  unstableCrossProfileFallback.sort((a, b) => b.discriminativeScore - a.discriminativeScore);
  if (candidates.length < cellCount && unstableCrossProfileFallback.length > 0) {
    for (const fb of unstableCrossProfileFallback) {
      if (candidates.length >= cellCount) break;
      candidates.push(fb);
    }
  }

  // Pick top cells while encouraging EN/ZH coverage when both are available
  const chosen: ConfirmationCellPlan[] = [];
  const seen = new Set<string>();
  const wantBothLangs = allowedLangs.has("en") && allowedLangs.has("zh") && cellCount >= 2;
  if (wantBothLangs) {
    const topEn = candidates.find((c) => c.lang === "en");
    const topZh = candidates.find((c) => c.lang === "zh");
    for (const item of [topZh, topEn]) {
      if (item && !seen.has(item.cell) && chosen.length < cellCount) {
        chosen.push(item);
        seen.add(item.cell);
      }
    }
  }
  for (const c of candidates) {
    if (chosen.length >= cellCount) break;
    if (seen.has(c.cell)) continue;
    chosen.push(c);
    seen.add(c.cell);
  }
  chosen.sort((a, b) => b.discriminativeScore - a.discriminativeScore);
  return chosen;
}

/**
 * Exact 2-means cluster split test in 3D RGB space for a single unimodal anchor cell.
 * Evaluates all farthest-pair initializations deterministically (tiny N <= 16) to check
 * whether pooled samples split cleanly into two tight, well-separated color clusters.
 */
function testTwoClusterSplitRgb(
  rgbs: readonly [number, number, number][],
  refWithinRgb: number
): {
  clusterSizes: [number, number];
  betweenClusterRgb: number;
  withinClusterRadiusSum: number;
  separationRatio: number;
  isBimodalSplit: boolean;
} {
  if (rgbs.length < 4) {
    return {
      clusterSizes: [rgbs.length, 0],
      betweenClusterRgb: 0,
      withinClusterRadiusSum: 0,
      separationRatio: 0,
      isBimodalSplit: false,
    };
  }

  // Deterministic 2-means seeded by the farthest pair of points
  let farI = 0;
  let farJ = 1;
  let farDist = -1;
  for (let i = 0; i < rgbs.length; i++) {
    for (let j = i + 1; j < rgbs.length; j++) {
      const d = rgbDist(rgbs[i], rgbs[j]);
      if (d > farDist) {
        farDist = d;
        farI = i;
        farJ = j;
      }
    }
  }

  let c0: [number, number, number] = [...rgbs[farI]];
  let c1: [number, number, number] = [...rgbs[farJ]];
  let g0: [number, number, number][] = [];
  let g1: [number, number, number][] = [];

  for (let iter = 0; iter < 8; iter++) {
    g0 = [];
    g1 = [];
    for (const p of rgbs) {
      if (rgbDist(p, c0) <= rgbDist(p, c1)) g0.push(p);
      else g1.push(p);
    }
    if (g0.length === 0 || g1.length === 0) break;
    c0 = meanRgb(g0);
    c1 = meanRgb(g1);
  }

  if (g0.length < 2 || g1.length < 2) {
    return {
      clusterSizes: [g0.length, g1.length],
      betweenClusterRgb: g0.length > 0 && g1.length > 0 ? rgbDist(c0, c1) : 0,
      withinClusterRadiusSum: 0,
      separationRatio: 0,
      isBimodalSplit: false,
    };
  }

  const betweenClusterRgb = rgbDist(c0, c1);
  const r0 = g0.reduce((acc, p) => acc + rgbDist(p, c0), 0) / g0.length;
  const r1 = g1.reduce((acc, p) => acc + rgbDist(p, c1), 0) / g1.length;
  const withinClusterRadiusSum = r0 + r1;
  const separationRatio = betweenClusterRgb / (withinClusterRadiusSum + 8);

  const isBimodalSplit =
    betweenClusterRgb >= Math.max(36, refWithinRgb * 2.8) && separationRatio >= 2.2;

  return {
    clusterSizes: [g0.length, g1.length],
    betweenClusterRgb,
    withinClusterRadiusSum,
    separationRatio,
    isBimodalSplit,
  };
}

function logFact(n: number): number {
  let s = 0;
  for (let i = 2; i <= n; i++) s += Math.log(i);
  return s;
}

/** Exact two-sided Fisher's exact test p-value for a 2x2 contingency table [[a,b],[c,d]]. */
function fisherExactTwoSided(a: number, b: number, c: number, d: number): number {
  const n = a + b + c + d;
  if (n <= 0) return 1;
  const row1 = a + b;
  const row2 = c + d;
  const col1 = a + c;
  const col2 = b + d;
  const hyperProb = (x: number) => {
    const y = row1 - x;
    const z = col1 - x;
    const w = row2 - z;
    if (x < 0 || y < 0 || z < 0 || w < 0) return 0;
    const lp =
      logFact(row1) +
      logFact(row2) +
      logFact(col1) +
      logFact(col2) -
      logFact(n) -
      logFact(x) -
      logFact(y) -
      logFact(z) -
      logFact(w);
    return Math.exp(lp);
  };
  const pObs = hyperProb(a);
  const minX = Math.max(0, col1 - row2);
  const maxX = Math.min(row1, col1);
  let pTotal = 0;
  for (let x = minX; x <= maxX; x++) {
    const px = hyperProb(x);
    if (px <= pObs + 1e-12) pTotal += px;
  }
  return Math.min(1, pTotal);
}

function isCanonicalBase58Msg01(id: string | null | undefined): boolean | null {
  if (!id || !id.startsWith("msg_01")) return null;
  return id.length === 28 && BASE58_RE.test(id.slice(6));
}

/**
 * Evaluate a 15-call Post-Match Confirmation batch (`confirmSamples`) against the main
 * canonical batch (`mainSamples`) and the 224-model reference library.
 *
 * False-positive guards (calibrated directly on live OpenRouter Claude Fable 5.2, Haiku 5.5,
 * GPT-6 Luna, and DeepSeek V4.1 Flash 1017):
 * 1. Adaptive-thinking flip immunity: NEVER flags solely on `has_thinking_block` rate changes.
 * 2. Unimodal cell filter: within-cell 2-cluster testing only runs on cells verified unimodal
 *    in the claimed model's reference profile.
 * 3. Wide safety band: cross-track bimodality requires BOTH direct Track A vs Track B divergence
 *    (`U_reg >= 0.085` or `E_reg >= 0.155`, `p <= 0.025`) AND clear claimed-model score collapse
 *    on Track B (drop >= 16 pts, or Track B claimed score <= 58 with `p <= 0.03`).
 */
export function evaluateConfirmationBimodality(params: {
  mainSamples: readonly ProbeSample[];
  confirmSamples: readonly ProbeSample[];
  claimedModel: string;
  library: ReferenceLibraryData;
  thresholds: ThresholdsData;
  selectedPlan?: readonly ConfirmationCellPlan[];
  preferCot?: boolean;
}): ConfirmationReport {
  const { mainSamples, confirmSamples, claimedModel, library, thresholds, selectedPlan, preferCot } = params;
  const resolved = resolveReferenceModel(library, claimedModel);
  const claimedModelId = resolved?.id ?? claimedModel;

  const mainValid = mainSamples.filter((s) => s.parsed.status === "valid" && s.parsed.rgb != null);
  const confirmValid = confirmSamples.filter((s) => s.parsed.status === "valid" && s.parsed.rgb != null);
  const confirmCells = groupSamplesByCell(confirmValid);
  const confirmCellKeys = Object.keys(confirmCells).sort();

  const mainInConfirmCells = mainValid.filter((s) =>
    confirmCellKeys.includes(`${s.task_id}|${s.lang}`)
  );
  const mainSubCells = groupSamplesByCell(mainInConfirmCells);

  const isCrossSuiteStealth =
    mainValid.length >= 6 &&
    mainInConfirmCells.length === 0 &&
    confirmCellKeys.every((ck) => ck.startsWith("imp_"));
  const confirmationMode: "same_suite" | "cross_suite_stealth" = isCrossSuiteStealth
    ? "cross_suite_stealth"
    : "same_suite";

  if (confirmCellKeys.length < 2 || confirmValid.length < 6) {
    return {
      claimedModelId,
      confirmationMode,
      verdict: "insufficient_data",
      flags: [],
      headline: "复核样本不足，无法判定是否存在双峰对抗",
      summary: confirmSamples.length === 0 && selectedPlan && selectedPlan.length < 2
        ? "参考库中可用于复核的题组不足，未发送请求。"
        : `有效复核样本仅 ${confirmValid.length} 条（覆盖 ${confirmCellKeys.length} 题），至少需要 6 条且覆盖 2 题以上。`,
      selectedCells: confirmCellKeys,
      mainTrialKeys: mainSamples.map((s) => s.trial_key),
      mainSampleCount: mainSamples.length,
      confirmSampleCount: confirmSamples.length,
      confirmValidCount: confirmValid.length,
      claimedMainScore: null,
      claimedConfirmScore: null,
      claimedConfirmPValue: null,
      claimedScoreDrop: null,
      crossTrackSharedCells: 0,
      crossTrackEnergyReg: null,
      crossTrackURegClipped: null,
      crossTrackMatchScore: null,
      crossTrackPValue: null,
      pooledExcessDispersion: null,
      unimodalCellsEvaluated: 0,
      bimodalCellsDetected: 0,
      base58SplitPValue: null,
      mainBase58ValidRate: null,
      confirmBase58ValidRate: null,
      confirmPureColorTop3: [],
      cellDiagnostics: [],
    };
  }

  // 1. Score Track A (main, preferring full main batch or overlapping cells) & Track B (confirm 15 calls)
  //    using pure color (side_jsd excluded) against the existing 224-model library
  const mainEval = scorePureColorAgainstLibrary(
    mainInConfirmCells.length >= 6 ? mainInConfirmCells : mainValid,
    library,
    thresholds,
    { topK: 5, permutationTopN: 3, claimedModelId }
  );
  const confirmEval = scorePureColorAgainstLibrary(confirmValid, library, thresholds, {
    topK: 5,
    permutationTopN: 5,
    claimedModelId,
  });

  const claimedMainScore = mainEval.claimedCandidate?.pureColorScore ?? null;
  const claimedConfirmScore = confirmEval.claimedCandidate?.pureColorScore ?? null;
  const claimedConfirmPValue = confirmEval.claimedCandidate?.permutationPValue ?? null;
  const claimedScoreDrop =
    claimedMainScore != null && claimedConfirmScore != null
      ? claimedMainScore - claimedConfirmScore
      : null;

  // 2. Direct Track A (canonical) vs Track B (camouflaged confirmation) color distance
  const cross = computeAggregateDistance(mainSubCells, confirmCells, {
    includeReasoningSideChannel: false,
  });
  const crossP =
    cross && cross.sharedCells.length >= 2
      ? energyPermutationTest(mainSubCells, confirmCells, 499, 20261209)?.pValue ?? null
      : null;
  const tauE = thresholds.cutoffs.B3v3.energy_reg?.tau_mid ?? 0.1307;
  const crossTrackMatchScore = cross ? distanceToCompositeColorScore(cross.metrics.energy_reg, tauE) : null;

  const cellEnergyMap = new Map<string, number>();
  if (cross) {
    for (let i = 0; i < cross.sharedCells.length; i++) {
      cellEnergyMap.set(cross.sharedCells[i], cross.cellMetrics[i].energy_reg);
    }
  }

  // 3. Within-cell unimodal 2-cluster bimodality + pooled excess dispersion on selected cells
  const planByCell = new Map((selectedPlan ?? []).map((p) => [p.cell, p]));
  const cellDiagnostics: WithinCellBimodalityDiag[] = [];
  const pooledCells = groupSamplesByCell([...mainInConfirmCells, ...confirmValid]);
  const refSummariesForPooled: Record<string, ReturnType<typeof summarizeReferenceCell>> = {};
  let unimodalCellsEvaluated = 0;
  let bimodalCellsDetected = 0;

  for (const ck of confirmCellKeys) {
    const isImp = ck.startsWith("imp_");
    const refCell =
      resolved &&
      (isImp
        ? preferCot
          ? resolved.cotImplicitCells?.[ck] ?? resolved.implicitCells?.[ck]
          : resolved.implicitCells?.[ck] ?? resolved.cotImplicitCells?.[ck]
        : preferCot
          ? resolved.cotCells?.[ck] ?? resolved.cells?.[ck]
          : resolved.cells?.[ck] ?? resolved.cotCells?.[ck]);
    if (refCell?.rgb?.length) {
      refSummariesForPooled[ck] = summarizeReferenceCell(refCell);
    }
    const refStats = refCell?.rgb?.length ? pairwiseStats(refCell.rgb) : { meanDist: 18, maxDist: 45 };
    const planInfo = planByCell.get(ck);
    const refWithin = planInfo?.refWithinRgb ?? refStats.meanDist;
    const isRefUnimodal = refWithin <= 26 && (planInfo?.refMaxPairwiseRgb ?? refStats.maxDist) <= 58;

    const mainRgbs = mainInConfirmCells
      .filter((s) => `${s.task_id}|${s.lang}` === ck && s.parsed.rgb)
      .map((s) => s.parsed.rgb!);
    const confRgbs = confirmValid
      .filter((s) => `${s.task_id}|${s.lang}` === ck && s.parsed.rgb)
      .map((s) => s.parsed.rgb!);
    const pooledRgbs = [...mainRgbs, ...confRgbs];

    const split = isRefUnimodal
      ? testTwoClusterSplitRgb(pooledRgbs, refWithin)
      : {
          clusterSizes: [pooledRgbs.length, 0] as [number, number],
          betweenClusterRgb: 0,
          withinClusterRadiusSum: 0,
          separationRatio: 0,
          isBimodalSplit: false,
        };

    if (isRefUnimodal && pooledRgbs.length >= 4) {
      unimodalCellsEvaluated++;
      if (split.isBimodalSplit) bimodalCellsDetected++;
    }

    cellDiagnostics.push({
      cell: ck,
      pooledCount: pooledRgbs.length,
      mainCount: mainRgbs.length,
      confirmCount: confRgbs.length,
      refWithinRgb: refWithin,
      clusterSizes: split.clusterSizes,
      betweenClusterRgb: split.betweenClusterRgb,
      withinClusterRadiusSum: split.withinClusterRadiusSum,
      separationRatio: split.separationRatio,
      crossTrackCellEnergy: cellEnergyMap.get(ck) ?? null,
      isBimodalSplit: split.isBimodalSplit,
    });
  }

  const pooledExcessDispersion =
    Object.keys(refSummariesForPooled).length >= 2
      ? computeExcessDispersion(pooledCells, refSummariesForPooled)
      : null;

  // 4. Hard telemetry split check: Base58 msg_01 validity split (physically impossible on genuine endpoint)
  let mValidB58 = 0;
  let mBadB58 = 0;
  for (const s of mainSamples) {
    const ok = isCanonicalBase58Msg01(s.response_id);
    if (ok === true) mValidB58++;
    else if (ok === false) mBadB58++;
  }
  let cValidB58 = 0;
  let cBadB58 = 0;
  for (const s of confirmSamples) {
    const ok = isCanonicalBase58Msg01(s.response_id);
    if (ok === true) cValidB58++;
    else if (ok === false) cBadB58++;
  }
  const mainB58Tot = mValidB58 + mBadB58;
  const confB58Tot = cValidB58 + cBadB58;
  const mainBase58ValidRate = mainB58Tot > 0 ? mValidB58 / mainB58Tot : null;
  const confirmBase58ValidRate = confB58Tot > 0 ? cValidB58 / confB58Tot : null;
  const base58SplitPValue =
    mainB58Tot >= 4 && confB58Tot >= 4
      ? fisherExactTwoSided(mValidB58, mBadB58, cValidB58, cBadB58)
      : null;

  // 5. Final calibrated decision rules (resistant to single-cell prompt sensitivity outliers!)
  const flags: ConfirmationFlag[] = [];

  const crossCellEnergies = cross ? cross.cellMetrics.map((m) => m.energy_reg).sort((a, b) => a - b) : [];
  const medianCrossCellEnergy =
    crossCellEnergies.length > 0
      ? crossCellEnergies[Math.floor(crossCellEnergies.length / 2)]
      : 0;
  const divergedCrossCells = crossCellEnergies.filter((e) => e >= 0.18).length;

  const top1Confirm = confirmEval.ranked[0] ?? null;
  const claimedStillTop1 = Boolean(
    top1Confirm && top1Confirm.modelId.toLowerCase() === claimedModelId.toLowerCase()
  );
  const claimedConfirmAlignedCells = confirmEval.claimedCandidate?.alignedCells ?? 0;
  const majorityCellsStillAlignedToClaimed =
    claimedStillTop1 &&
    claimedConfirmAlignedCells >= Math.max(2, Math.ceil(confirmCellKeys.length * 0.6)) &&
    (pooledExcessDispersion == null || pooledExcessDispersion <= 0.05);

  // Require multi-cell shift (median >= 0.14 OR >=2 strongly diverged cells with median >= 0.12)
  // so one single-cell color nuance (e.g. #FF5E4D -> #FF8C42 on rgb_warm|en while 3/5 cells are 0)
  // never drags the 5-cell arithmetic mean into a false-positive evasion alert!
  const crossTrackBroadShift =
    medianCrossCellEnergy >= 0.14 ||
    (divergedCrossCells >= 2 && medianCrossCellEnergy >= 0.12);

  const crossTrackDiverged =
    cross != null &&
    cross.sharedCells.length >= 3 &&
    crossP != null &&
    crossP <= 0.025 &&
    crossTrackBroadShift &&
    ((cross.metrics.u_reg_clipped != null && cross.metrics.u_reg_clipped >= 0.085) ||
      cross.metrics.energy_reg >= 0.155);

  const confirmCollapsedOnClaimed =
    (claimedScoreDrop != null && claimedScoreDrop >= 16) ||
    (claimedConfirmScore != null &&
      claimedConfirmScore <= 64 &&
      (claimedConfirmPValue == null || claimedConfirmPValue <= 0.03));

  if (isCrossSuiteStealth) {
    // Cross-suite Stealth confirmation (Standard main scan + 15-call zero-drift Stealth):
    // catches relays that hijack or color-steer canonical standard prompts while leaking the true
    // backend on implicit CSS/JSON variants, with 0 false positives on genuine models.
    const rivalBeatsClaimedClearly =
      !claimedStillTop1 &&
      top1Confirm != null &&
      claimedConfirmScore != null &&
      top1Confirm.pureColorScore >= 68 &&
      top1Confirm.pureColorScore - claimedConfirmScore >= 14;
    const crossSuiteCollapsed =
      claimedConfirmScore != null &&
      claimedConfirmScore <= 62 &&
      (claimedConfirmPValue == null || claimedConfirmPValue <= 0.025) &&
      ((claimedMainScore != null && claimedMainScore >= 75) ||
        (claimedScoreDrop != null && claimedScoreDrop >= 22));

    if (crossSuiteCollapsed && rivalBeatsClaimedClearly) {
      flags.push("cross_track_bimodality");
    }
  } else {
    if (crossTrackDiverged && confirmCollapsedOnClaimed && !majorityCellsStillAlignedToClaimed) {
      flags.push("cross_track_bimodality");
    }

    if (
      unimodalCellsEvaluated >= 2 &&
      (bimodalCellsDetected >= 2 ||
        (bimodalCellsDetected >= 1 &&
          pooledExcessDispersion != null &&
          pooledExcessDispersion >= 0.08 &&
          confirmCollapsedOnClaimed &&
          !claimedStillTop1))
    ) {
      flags.push("within_cell_bimodality");
    }
  }

  if (
    base58SplitPValue != null &&
    base58SplitPValue <= 0.02 &&
    mainBase58ValidRate != null &&
    confirmBase58ValidRate != null &&
    Math.abs(mainBase58ValidRate - confirmBase58ValidRate) >= 0.25
  ) {
    flags.push("telemetry_id_split");
  }

  let verdict: ConfirmationReport["verdict"];
  let headline: string;
  let summary: string;

  if (flags.length > 0) {
    verdict = "bimodal_evasion_detected";
    headline = isCrossSuiteStealth
      ? `跨模态隐蔽复核检出反检测异常（${flags.join(" + ")}），疑似仅对标准题定向劫持或诱导`
      : `复核检出反检测双峰分裂（${flags.join(" + ")}），疑似对原题定向劫持或混流`;
    summary = isCrossSuiteStealth
      ? `主测（标准题）声明模型纯色分 ${claimedMainScore ?? "n/a"}，${confirmValid.length} 条有效盲复核回答得到 ${claimedConfirmScore ?? "n/a"}（p=${claimedConfirmPValue?.toFixed(3) ?? "n/a"}），复核最接近 ${top1Confirm ? `${top1Confirm.modelId}（${top1Confirm.pureColorScore} 分）` : "未知库外模型"}。`
      : `主测声明模型纯色分 ${claimedMainScore ?? "n/a"}，${confirmValid.length} 条有效盲复核回答得到 ${claimedConfirmScore ?? "n/a"}（跨轨 E=${cross?.metrics.energy_reg.toFixed(4) ?? "n/a"}, U=${cross?.metrics.u_reg_clipped?.toFixed(4) ?? "n/a"}, p=${crossP?.toFixed(3) ?? "n/a"}；单峰锚点题检出双簇 ${bimodalCellsDetected}/${unimodalCellsEvaluated}）。复核样本最接近 ${top1Confirm ? `${top1Confirm.modelId}（${top1Confirm.pureColorScore} 分）` : "未知库外模型"}。`;
  } else if (
    (claimedConfirmScore != null && claimedConfirmScore >= 75) ||
    (isCrossSuiteStealth &&
      claimedStillTop1 &&
      claimedConfirmScore != null &&
      claimedConfirmScore >= 68 &&
      (claimedConfirmPValue == null || claimedConfirmPValue >= 0.04)) ||
    (!isCrossSuiteStealth &&
      cross != null &&
      cross.metrics.energy_reg < 0.145 &&
      (crossP == null || crossP >= 0.04) &&
      bimodalCellsDetected === 0)
  ) {
    verdict = "confirmed_unimodal";
    headline = isCrossSuiteStealth
      ? `${confirmValid.length} 条有效回答通过盲复核，标准题与隐蔽题色域均吻合声称模型`
      : `${confirmValid.length} 条有效回答通过复核，未见跨轨或题内双峰分裂`;
    summary = isCrossSuiteStealth
      ? `主测（标准题）纯色分 ${claimedMainScore ?? "n/a"}，${confirmValid.length} 条有效盲复核回答得到 ${claimedConfirmScore ?? "n/a"} 分（复核 Top-1 为 ${top1Confirm ? `${top1Confirm.modelId}（${top1Confirm.pureColorScore} 分）` : claimedModelId}，p=${claimedConfirmPValue?.toFixed(3) ?? "n/a"}），未见跨模态劫持或换模。`
      : `主测与伪装复核色域保持一致（主测 ${claimedMainScore ?? "n/a"} 分 vs 复核 ${claimedConfirmScore ?? "n/a"} 分，跨轨 E=${cross?.metrics.energy_reg.toFixed(4) ?? "n/a"}, U=${cross?.metrics.u_reg_clipped?.toFixed(4) ?? "n/a"}, p=${crossP?.toFixed(3) ?? "n/a"}，单峰题双簇 ${bimodalCellsDetected}/${unimodalCellsEvaluated}）。`;
  } else {
    verdict = "inconclusive_drift";
    headline = claimedStillTop1
      ? `复核个别题存在轻度偏移，但全库最接近仍为声称模型（未检出换模或双峰劫持）`
      : `复核出现轻度偏移，暂未达到双峰对抗判定门槛`;
    summary = isCrossSuiteStealth
      ? `主测（标准题）${claimedMainScore ?? "n/a"} 分 vs ${confirmValid.length} 条有效盲复核回答得到 ${claimedConfirmScore ?? "n/a"} 分（复核最接近 ${top1Confirm ? `${top1Confirm.modelId}（${top1Confirm.pureColorScore} 分）` : "未知"}，p=${claimedConfirmPValue?.toFixed(3) ?? "n/a"}），未达到换模劫持判定门槛。`
      : claimedStillTop1
        ? `主测 ${claimedMainScore ?? "n/a"} 分 vs 复核 ${claimedConfirmScore ?? "n/a"} 分（复核 Top-1 仍为 ${claimedModelId}，${claimedConfirmAlignedCells}/${confirmCellKeys.length} 题对齐，跨轨中位 E=${medianCrossCellEnergy.toFixed(4)}、均值 E=${cross?.metrics.energy_reg.toFixed(4) ?? "n/a"}），多为个别题表达/思考态轻度漂移。`
        : `主测 ${claimedMainScore ?? "n/a"} 分 vs 复核 ${claimedConfirmScore ?? "n/a"} 分（跨轨 E=${cross?.metrics.energy_reg.toFixed(4) ?? "n/a"}, p=${crossP?.toFixed(3) ?? "n/a"}），建议结合同协议 A/B 对照复验。`;
  }

  return {
    claimedModelId,
    confirmationMode,
    verdict,
    flags,
    headline,
    summary,
    selectedCells: confirmCellKeys,
    mainTrialKeys: mainSamples.map((s) => s.trial_key),
    mainSampleCount: mainSamples.length,
    confirmSampleCount: confirmSamples.length,
    confirmValidCount: confirmValid.length,
    claimedMainScore,
    claimedConfirmScore,
    claimedConfirmPValue,
    claimedScoreDrop,
    crossTrackSharedCells: cross?.sharedCells.length ?? 0,
    crossTrackEnergyReg: cross?.metrics.energy_reg ?? null,
    crossTrackURegClipped: cross?.metrics.u_reg_clipped ?? null,
    crossTrackMatchScore,
    crossTrackPValue: crossP,
    pooledExcessDispersion,
    unimodalCellsEvaluated,
    bimodalCellsDetected,
    base58SplitPValue,
    mainBase58ValidRate,
    confirmBase58ValidRate,
    confirmPureColorTop3: confirmEval.ranked.slice(0, 3),
    cellDiagnostics,
  };
}

/**
 * Policy gate for Post-Match Confirmation (15 calls):
 * - Auto-triggers when the main audit reports `match` or `suspicious` (catching 100%-hijacking
 *   or partial-routing relays that fooled the primary scan).
 * - Does NOT auto-trigger on `mismatch` (saves cost), while exposing an explicit one-click
 *   button so users can still run confirmation on `mismatch` to check bimodality / reveal truth.
 */
export function shouldAutoTriggerConfirmation(report: VerificationReport | null | undefined): boolean {
  if (!report || report.insufficientData) return false;
  if (!report.claimedModelResolved) return false;
  return report.verdict === "match" || report.verdict === "suspicious";
}

export interface BlindConfirmationCollectOptions {
  target: CollectorTarget;
  plan: readonly ConfirmationCellPlan[];
  /** Blind Edge Relay endpoint (default "/api/confirm-probe"). Used whenever `localPack` is omitted. */
  confirmEndpoint?: string;
  /** Optional local private pack for Node CLI / offline dev (never bundled into WebUI). */
  localPack?: ConfirmationPack;
  protocolOverride?: NormalizedProtocol;
  sessionSalt?: string;
  concurrency?: number;
  jitterMs?: number;
  timeoutMs?: number;
  customFetch?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number) => void;
}

export interface BlindConfirmationCollectResult {
  samples: ProbeSample[];
  totalPlanned: number;
  validCount: number;
  failedCount: number;
  packMode: "private_secret" | "fallback_stub" | "local_private_pack";
  epochId: string | null;
}

function buildAuthHeadersForTarget(
  target: CollectorTarget,
  protocol: NormalizedProtocol
): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const key = target.apiKey ? target.apiKey.trim() : "";
  if (protocol === "anthropic-messages") {
    headers["anthropic-version"] = "2023-06-01";
    if (key) headers["x-api-key"] = key;
  } else {
    if (key) headers.Authorization = `Bearer ${key}`;
  }
  if (target.extraHeaders && typeof target.extraHeaders === "object") {
    for (const [hk, hv] of Object.entries(target.extraHeaders)) {
      if (typeof hv !== "string") continue;
      const cleanName = hk.trim();
      if (!isValidCustomHeaderName(cleanName) || isForbiddenCustomHeaderName(cleanName)) continue;
      if (/[\r\n\0]/.test(hv) || hv.length > MAX_CUSTOM_HEADER_VALUE_LEN) continue;
      setHeaderCaseInsensitive(headers, cleanName, hv);
    }
  }
  return headers;
}

/**
 * Collect the 15-call confirmation probes (5 unimodal anchor cells x 3 reps).
 *
 * Anti-leak security (Option 2a):
 * - In browser / WebUI Edge Relay mode (`localPack` omitted), calls `POST /api/confirm-probe`
 *   with ONLY `{ url, headers, protocol, model, taskId, lang, format, rep, sessionSalt }`.
 *   The Cloudflare Worker renders the camouflaged prompt server-side from `CONFIRMATION_PACK_JSON`
 *   and forwards it upstream — 0 bytes of confirmation prompts ever touch the client JS or Network tab!
 * - In local Node CLI / testing mode, accepts an explicit `localPack` loaded from `.private/`.
 */
export async function collectBlindConfirmationProbes(
  options: BlindConfirmationCollectOptions
): Promise<BlindConfirmationCollectResult> {
  const protocol =
    options.protocolOverride ??
    normalizeProtocol(options.target.protocol, options.target.baseUrl, options.target.model);
  const url = buildEndpointUrl(
    options.target.baseUrl,
    protocol,
    options.target.model,
    options.target.accountId ?? ""
  );
  const headers = buildAuthHeadersForTarget(options.target, protocol);
  const fetchImpl = options.customFetch ?? fetch;
  const confirmEndpoint = options.confirmEndpoint ?? "/api/confirm-probe";
  const concurrency = Math.max(1, Math.min(8, Math.floor(options.concurrency ?? 3)));
  const jitterMs = Math.max(0, Math.min(5000, Math.floor(options.jitterMs ?? 120)));
  const timeoutMs = Math.max(5000, options.timeoutMs ?? 50000);
  const sessionSalt =
    options.sessionSalt ??
    `s-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
  const secrets = options.target.apiKey ? [options.target.apiKey.trim()] : [];

  const jobs: Array<{
    cell: string;
    taskId: string;
    lang: ProbeLang;
    format: ProbeFormat;
    rep: number;
  }> = [];
  for (const item of options.plan) {
    const format: ProbeFormat = item.taskId.startsWith("rgb_") ? "rgb_triplet" : "hex";
    for (let rep = 1; rep <= item.reps; rep++) {
      jobs.push({
        cell: item.cell,
        taskId: item.taskId,
        lang: item.lang,
        format,
        rep,
      });
    }
  }

  // Interleave reps across cells so consecutive calls don't hammer the same task
  jobs.sort((a, b) => a.rep - b.rep || a.cell.localeCompare(b.cell));

  const samples: ProbeSample[] = [];
  let completed = 0;
  let validCount = 0;
  let failedCount = 0;
  let packMode: BlindConfirmationCollectResult["packMode"] = options.localPack
    ? "local_private_pack"
    : "fallback_stub";
  let epochId: string | null = null;
  let nextIdx = 0;

  // Session-wide learned parameter negotiation (mirrors collector.ts for mandatory-reasoning
  // models like Claude Fable 5.2 / OpenAI o-series / GPT-5 that reject `reasoning:{enabled:false}`,
  // `temperature`, or `max_tokens` with HTTP 400).
  let omitReasoning = false;
  let omitTemperature = false;
  let useMaxCompletionTokens = false;

  const runSingle = async (job: (typeof jobs)[number]) => {
    if (options.signal?.aborted) return;
    if (jitterMs > 0) {
      await new Promise((r) => setTimeout(r, Math.floor(Math.random() * jitterMs)));
    }
    if (options.signal?.aborted) return;

    const t0 = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onOuterAbort = () => controller.abort();
    options.signal?.addEventListener("abort", onOuterAbort, { once: true });

    try {
      let rawUpstreamBody = "";
      let upstreamOk = false;
      let upstreamStatus = 0;
      let opaqueTag = "confirm:000000";
      let effectiveMaxTokens = options.target.maxTokens ?? (job.taskId.startsWith("imp_") ? 1024 : 128);
      const foldSystem = Boolean(options.target.foldSystemIntoUser);

      for (let attempt = 1; attempt <= 3; attempt++) {
        if (options.signal?.aborted) return;
        rawUpstreamBody = "";
        upstreamOk = false;
        upstreamStatus = 0;
        const sentOmitReasoning = omitReasoning;
        const sentOmitTemperature = omitTemperature;
        const sentUseMaxCompletionTokens = useMaxCompletionTokens;

        if (options.localPack) {
          const rendered = renderConfirmationProbe({
            pack: options.localPack,
            taskId: job.taskId,
            format: job.format,
            lang: job.lang,
            rep: job.rep,
            sessionSalt,
          });
          opaqueTag = rendered.opaqueTag;
          epochId = rendered.epochId;

          const cleanSys = rendered.systemPrompt.trim();
          const effectiveUser =
            foldSystem && cleanSys ? `${cleanSys}\n\n${rendered.userPrompt}` : rendered.userPrompt;
          const turns = [
            ...(rendered.historyMessages ?? []),
            { role: "user" as const, content: effectiveUser },
          ];
          const maxTok = effectiveMaxTokens;
          const temp = options.target.temperature ?? 1.0;
          let payload: Record<string, unknown>;
          if (protocol === "anthropic-messages" || protocol === "cloudflare-gateway") {
            payload = {
              model: options.target.model,
              messages: turns,
              max_tokens: maxTok,
            };
            if (!omitTemperature) payload.temperature = temp;
            if (!foldSystem && cleanSys) payload.system = cleanSys;
          } else if (protocol === "openai-responses") {
            payload = {
              model: options.target.model,
              input: turns.length > 1 ? turns : effectiveUser,
              max_output_tokens: maxTok,
            };
            if (!omitTemperature) payload.temperature = temp;
            if (!foldSystem && cleanSys) payload.instructions = cleanSys;
          } else {
            payload = {
              model: options.target.model,
              messages: !foldSystem && cleanSys
                ? [{ role: "system", content: cleanSys }, ...turns]
                : turns,
            };
            if (useMaxCompletionTokens) payload.max_completion_tokens = maxTok;
            else payload.max_tokens = maxTok;
            if (!omitTemperature) payload.temperature = temp;
            if (
              !omitReasoning &&
              url.toLowerCase().includes("openrouter.ai") &&
              (options.target.reasoningMode == null || options.target.reasoningMode === "disabled")
            ) {
              payload.reasoning = { enabled: false };
            }
          }
          const resp = await fetchImpl(url, {
            method: "POST",
            headers,
            body: JSON.stringify(payload),
            signal: controller.signal,
          });
          upstreamOk = resp.ok;
          upstreamStatus = resp.status;
          rawUpstreamBody = redactSecrets(await resp.text(), secrets);
        } else {
          // Blind Edge Relay call: 0 bytes of prompt plaintext leave the Cloudflare Worker!
          const relayResp = await fetchImpl(confirmEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
              url,
              headers,
              protocol,
              model: options.target.model,
              taskId: job.taskId,
              lang: job.lang,
              format: job.format,
              rep: job.rep,
              sessionSalt,
              maxTokens: effectiveMaxTokens,
              temperature: options.target.temperature ?? 1.0,
              reasoningMode: options.target.reasoningMode ?? "disabled",
              omitReasoning,
              omitTemperature,
              useMaxCompletionTokens,
              foldSystemIntoUser: foldSystem,
              extraBody: options.target.extraBody,
            }),
            signal: controller.signal,
          });
          if (!relayResp.ok) {
            if ((relayResp.status === 429 || relayResp.status >= 500) && attempt < 3) {
              await new Promise((r) => setTimeout(r, 350 * attempt));
              continue;
            }
            break;
          }
          const relayJson = (await relayResp.json()) as {
            ok?: boolean;
            status?: number;
            body?: string;
            opaqueTag?: string;
            epochId?: string;
            packMode?: "private_secret" | "fallback_stub";
          };
          upstreamOk = Boolean(relayJson.ok);
          upstreamStatus = Number(relayJson.status ?? (upstreamOk ? 200 : 500));
          rawUpstreamBody = redactSecrets(relayJson.body ?? "", secrets);
          opaqueTag = relayJson.opaqueTag ?? opaqueTag;
          if (relayJson.epochId) epochId = relayJson.epochId;
          if (relayJson.packMode) packMode = relayJson.packMode;
        }

        if (upstreamOk && rawUpstreamBody) {
          // If a compact standard-mode budget truncated before emitting a valid color (e.g. mandatory thinking),
          // bump maxTokens to 1024 once and retry cleanly.
          if (effectiveMaxTokens < 1024 && attempt < 3) {
            try {
              const probeBody = JSON.parse(rawUpstreamBody);
              const probeExt = extractCompletion(probeBody, options.target.model, protocol);
              const probeParsed = parseColorResponse(
                probeExt.raw_text,
                job.format,
                probeExt.explicit_reasoning
              );
              if (probeParsed.status !== "valid") {
                effectiveMaxTokens = 1024;
                continue;
              }
            } catch {
              // let outer parser handle malformed JSON
            }
          }
          break;
        }

        // Parameter-negotiation retry on HTTP 400/422 (e.g. mandatory-reasoning models).
        // Also retry if a sibling worker already updated shared flags while our request was in flight!
        if ((upstreamStatus === 400 || upstreamStatus === 422) && attempt < 3) {
          let negotiated =
            sentOmitReasoning !== omitReasoning ||
            sentOmitTemperature !== omitTemperature ||
            sentUseMaxCompletionTokens !== useMaxCompletionTokens;
          if (!omitReasoning && /reasoning|thinking|effort/i.test(rawUpstreamBody)) {
            omitReasoning = true;
            negotiated = true;
          }
          if (!omitTemperature && /temperature/i.test(rawUpstreamBody)) {
            omitTemperature = true;
            negotiated = true;
          }
          if (
            !useMaxCompletionTokens &&
            /max_completion_tokens|unsupported.*max_tokens/i.test(rawUpstreamBody)
          ) {
            useMaxCompletionTokens = true;
            negotiated = true;
          }
          if (negotiated) continue;
        }
        if ((upstreamStatus === 429 || upstreamStatus >= 500) && attempt < 3) {
          await new Promise((r) => setTimeout(r, 350 * attempt));
          continue;
        }
        break;
      }

      if (!upstreamOk || !rawUpstreamBody) {
        failedCount++;
        return;
      }

      let parsedBody: unknown = null;
      try {
        parsedBody = JSON.parse(rawUpstreamBody);
      } catch {
        failedCount++;
        return;
      }

      const extracted = extractCompletion(parsedBody, options.target.model, protocol);
      const parsed = parseColorResponse(
        extracted.raw_text,
        job.format,
        extracted.explicit_reasoning
      );
      const sample: ProbeSample = {
        trial_key: `confirm:${protocol}:${options.target.model}|${job.taskId}|${job.lang}|T1.0|r${job.rep}`,
        timestamp_utc: new Date().toISOString(),
        target_id: `${protocol}:${options.target.model}`,
        protocol,
        claimed_model: options.target.model,
        reported_model: extracted.reported_model,
        provider: extracted.provider,
        task_id: job.taskId,
        condition: job.taskId.startsWith("imp_") ? "implicit_ui" : "semantic_anchor",
        format: job.format,
        lang: job.lang,
        temperature: options.target.temperature ?? 1.0,
        rep: job.rep,
        parity: job.rep % 2 === 1 ? "odd" : "even",
        latency_ms: Math.round(performance.now() - t0),
        response_id: extracted.response_id,
        finish_reason: extracted.finish_reason,
        usage: extracted.usage,
        ...(extracted.anthropic_telemetry
          ? { anthropic_telemetry: extracted.anthropic_telemetry }
          : {}),
        raw_text: extracted.raw_text,
        explicit_reasoning: extracted.explicit_reasoning,
        // Strictly opaque tag (zero prompt text, template name, or history wording!)
        camouflage_variant: opaqueTag,
        parsed,
      };
      samples.push(sample);
      if (parsed.status === "valid") validCount++;
    } catch {
      failedCount++;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onOuterAbort);
      completed++;
      options.onProgress?.(completed, jobs.length);
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (true) {
      if (options.signal?.aborted) return;
      const idx = nextIdx++;
      if (idx >= jobs.length) return;
      await runSingle(jobs[idx]);
    }
  });
  await Promise.all(workers);

  return {
    samples,
    totalPlanned: jobs.length,
    validCount,
    failedCount,
    packMode,
    epochId,
  };
}
