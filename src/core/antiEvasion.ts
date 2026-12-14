import {
  computeAggregateDistance,
  energyPermutationTest,
  groupSamplesByCell,
  summarizeReferenceCell,
} from "./metrics.js";
import { resolveReferenceModel } from "./library.js";
import { distanceToMatchScore } from "./verdict.js";
import type {
  CellDistanceMetrics,
  CellSummary,
  ProbeSample,
  ReferenceLibraryData,
  ReferenceModel,
  ThresholdsData,
} from "./types.js";

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]+$/;

export interface PureColorCandidate {
  modelId: string;
  displayName: string;
  vendor: string;
  profile: "standard" | "cot_low";
  pureColorScore: number;
  ratio: number;
  sharedCells: number;
  alignedCells: number;
  metrics: CellDistanceMetrics;
  permutationPValue: number | null;
}

export interface SubgroupEval {
  label: string;
  sampleCount: number;
  validCount: number;
  activeCells: number;
  claimedMatch: PureColorCandidate | null;
  topCandidate: PureColorCandidate | null;
  topCandidates: PureColorCandidate[];
}

export interface SplitAxisReport {
  axis: "thinking_block" | "anthropic_id_base58" | "camouflage_surface" | "language_en_vs_zh";
  groupA: SubgroupEval;
  groupB: SubgroupEval;
  sharedCellsBetweenGroups: number;
  crossGroupEnergyReg: number | null;
  crossGroupPValue: number | null;
  claimedScoreGap: number | null;
  selectiveProbeRoutingSuspected: boolean;
  surfaceRiftSuspected: boolean;
  summary: string;
}

export interface SplitChannelReport {
  totalSamples: number;
  validSamples: number;
  axes: SplitAxisReport[];
  selectiveProbeRoutingDetected: boolean;
  surfaceRiftDetected: boolean;
}

export interface DirectionalSteeringCell {
  cell: string;
  queryCount: number;
  distQueryToSuspect: number;
  distQueryToClaimed: number;
  distSuspectToClaimed: number;
  cosineTowardClaimed: number;
  projectionT: number;
}

export interface DirectionalSteeringReport {
  claimedModelId: string;
  suspectModelId: string;
  evaluatedCells: number;
  positiveCosineCells: number;
  strongPositiveCells: number;
  closerToClaimedCells: number;
  meanCosine: number | null;
  signTestPValue: number | null;
  directionalSteeringSuspected: boolean;
  cells: DirectionalSteeringCell[];
}

export interface CamouflageInvarianceCell {
  cell: string;
  canonicalHexes: string[];
  camouflagedHexes: string[];
  energyReg: number;
  uRegClipped: number | null;
  centroidShiftRgb: number;
}

export interface CamouflageInvarianceReport {
  claimedModelId: string | null;
  canonicalCount: number;
  canonicalValid: number;
  camouflagedCount: number;
  camouflagedValid: number;
  canonicalClaimedScore: number | null;
  camouflagedClaimedScore: number | null;
  canonicalTop1: PureColorCandidate | null;
  camouflagedTop1: PureColorCandidate | null;
  camouflagedTop5: PureColorCandidate[];
  directSharedCells: number;
  directEnergyReg: number | null;
  directURegClipped: number | null;
  directMatchScore: number | null;
  directPValue: number | null;
  status: "invariant_pass" | "minor_drift" | "significant_divergence" | "insufficient_data";
  cells: CamouflageInvarianceCell[];
}

function getModelProfileCells(
  model: ReferenceModel,
  profile: "standard" | "cot_low"
): Record<string, CellSummary> {
  const raw: Record<string, ReturnType<typeof summarizeReferenceCell>> = {};
  const stdMap = profile === "cot_low" ? model.cotCells : model.cells;
  const impMap = profile === "cot_low" ? model.cotImplicitCells : model.implicitCells;
  if (stdMap) {
    for (const [k, c] of Object.entries(stdMap)) {
      if (c && Array.isArray(c.rgb) && c.rgb.length > 0) raw[k] = summarizeReferenceCell(c);
    }
  }
  if (impMap) {
    for (const [k, c] of Object.entries(impMap)) {
      if (c && Array.isArray(c.rgb) && c.rgb.length > 0) raw[k] = summarizeReferenceCell(c);
    }
  }
  return raw;
}

const ATTRIBUTION_U_SQRT_SCALE = 0.72;

function computePureColorRatio(
  metrics: CellDistanceMetrics,
  cutoffs: ThresholdsData["cutoffs"]["B3v3"]
): number {
  const tauE = cutoffs.energy_reg?.tau_mid ?? 0.1307;
  const tauU = cutoffs.u_reg_clipped?.tau_mid ?? 0.059;
  const tauH = cutoffs.hybrid?.tau_mid ?? 0.4227;
  const uSqrt = metrics.u_reg_sqrt_mean;
  if (uSqrt != null && Number.isFinite(uSqrt) && tauU > 0) {
    return (
      (0.25 * (metrics.energy_reg / tauE) +
        0.35 * (uSqrt / tauU) +
        0.4 * (metrics.hybrid / tauH)) /
      ATTRIBUTION_U_SQRT_SCALE
    );
  }
  return 0.5 * (metrics.energy_reg / tauE) + 0.5 * (metrics.hybrid / tauH);
}

/**
 * Rank all models in the reference library using PURE color distribution only
 * (`includeReasoningSideChannel: false`) so relay reasoning-length mismatches cannot
 * mask the true underlying model during anti-evasion attribution.
 */
export function scorePureColorAgainstLibrary(
  samples: readonly ProbeSample[],
  library: ReferenceLibraryData,
  thresholds: ThresholdsData,
  options: {
    topK?: number;
    permutationTopN?: number;
    claimedModelId?: string | null;
    useB6Cutoffs?: boolean;
  } = {}
): {
  activeCells: number;
  validSamples: number;
  ranked: PureColorCandidate[];
  claimedCandidate: PureColorCandidate | null;
} {
  const valid = samples.filter((s) => s.parsed.status === "valid" && s.parsed.rgb != null);
  const queryCells = groupSamplesByCell(valid);
  const activeCells = Object.keys(queryCells).length;
  if (activeCells === 0) {
    return { activeCells: 0, validSamples: valid.length, ranked: [], claimedCandidate: null };
  }

  const cutoffs = options.useB6Cutoffs ? thresholds.cutoffs.B6v6 : thresholds.cutoffs.B3v3;
  const tauE = cutoffs.energy_reg?.tau_mid ?? 0.1307;
  const tauH = cutoffs.hybrid?.tau_mid ?? 0.4227;
  const minShared = Math.max(1, Math.min(3, activeCells));

  const bestPerModel: Array<{
    cand: PureColorCandidate;
    refCells: Record<string, CellSummary>;
  }> = [];

  for (const model of library.models) {
    let best: { cand: PureColorCandidate; refCells: Record<string, CellSummary> } | null = null;
    for (const profile of ["standard", "cot_low"] as const) {
      const refCells = getModelProfileCells(model, profile);
      const agg = computeAggregateDistance(queryCells, refCells, {
        includeReasoningSideChannel: false,
      });
      if (!agg || agg.sharedCells.length < minShared) continue;
      const ratio = computePureColorRatio(agg.metrics, cutoffs);
      const pureColorScore = distanceToMatchScore(ratio * tauE, tauE);
      const alignedCells = agg.cellMetrics.filter(
        (cm) => cm.energy_reg <= tauE && cm.hybrid <= tauH * 1.05
      ).length;
      const cand: PureColorCandidate = {
        modelId: model.id,
        displayName: model.displayName,
        vendor: model.vendor,
        profile,
        pureColorScore,
        ratio,
        sharedCells: agg.sharedCells.length,
        alignedCells,
        metrics: agg.metrics,
        permutationPValue: null,
      };
      if (!best || cand.ratio < best.cand.ratio) {
        best = { cand, refCells };
      }
    }
    if (best) bestPerModel.push(best);
  }

  bestPerModel.sort((a, b) => a.cand.ratio - b.cand.ratio);

  const permN = options.permutationTopN ?? 5;
  const resolvedClaimed = options.claimedModelId
    ? resolveReferenceModel(library, options.claimedModelId)
    : null;

  for (let i = 0; i < bestPerModel.length; i++) {
    const item = bestPerModel[i];
    const isClaimed = Boolean(resolvedClaimed && item.cand.modelId === resolvedClaimed.id);
    if (i < permN || isClaimed) {
      const pRes = energyPermutationTest(queryCells, item.refCells, 399, 20260711 + i);
      item.cand.permutationPValue = pRes?.pValue ?? null;
    }
  }

  const topK = options.topK ?? 10;
  const ranked = bestPerModel.slice(0, topK).map((x) => x.cand);
  const claimedEntry = resolvedClaimed
    ? bestPerModel.find((x) => x.cand.modelId === resolvedClaimed.id)?.cand ?? null
    : null;

  return {
    activeCells,
    validSamples: valid.length,
    ranked,
    claimedCandidate: claimedEntry,
  };
}

function sampleHasThinking(s: ProbeSample): boolean {
  return Boolean(
    s.anthropic_telemetry?.has_thinking_block ||
      (s.usage?.reasoning_tokens != null && s.usage.reasoning_tokens > 0) ||
      s.parsed.has_reasoning_trace
  );
}

function isCanonicalAnthropicMsgId(id: string | null | undefined): boolean | null {
  if (!id || !id.startsWith("msg_01")) return null;
  const body = id.slice(6);
  return id.length === 28 && BASE58_RE.test(body);
}

function evalSubgroup(
  label: string,
  groupSamples: readonly ProbeSample[],
  claimedModel: string,
  library: ReferenceLibraryData,
  thresholds: ThresholdsData
): SubgroupEval {
  const res = scorePureColorAgainstLibrary(groupSamples, library, thresholds, {
    topK: 5,
    permutationTopN: 3,
    claimedModelId: claimedModel,
  });
  return {
    label,
    sampleCount: groupSamples.length,
    validCount: res.validSamples,
    activeCells: res.activeCells,
    claimedMatch: res.claimedCandidate,
    topCandidate: res.ranked[0] ?? null,
    topCandidates: res.ranked,
  };
}

/**
 * Automatically split a probe batch along key telemetry/routing axes to uncover
 * selective probe routing (e.g., EN standard prompts routed to real Claude while
 * remaining prompts fall back to a cheaper model) and canonical-vs-camouflaged rifts.
 */
export function detectSplitChannels(
  samples: readonly ProbeSample[],
  claimedModel: string,
  library: ReferenceLibraryData,
  thresholds: ThresholdsData
): SplitChannelReport {
  const validAll = samples.filter((s) => s.parsed.status === "valid" && s.parsed.rgb != null);
  const axes: SplitAxisReport[] = [];

  const partitions: Array<{
    axis: SplitAxisReport["axis"];
    labelA: string;
    labelB: string;
    groupA: ProbeSample[];
    groupB: ProbeSample[];
  }> = [
    {
      axis: "thinking_block",
      labelA: "NO_THINK",
      labelB: "THINK",
      groupA: samples.filter((s) => !sampleHasThinking(s)),
      groupB: samples.filter((s) => sampleHasThinking(s)),
    },
    {
      axis: "anthropic_id_base58",
      labelA: "VALID_BASE58_MSG01",
      labelB: "NON_BASE58_MSG01",
      groupA: samples.filter((s) => isCanonicalAnthropicMsgId(s.response_id) === true),
      groupB: samples.filter((s) => isCanonicalAnthropicMsgId(s.response_id) === false),
    },
    {
      axis: "camouflage_surface",
      labelA: "CANONICAL",
      labelB: "CAMOUFLAGED",
      groupA: samples.filter(
        (s) => !s.camouflage_variant || s.camouflage_variant === "canonical"
      ),
      groupB: samples.filter(
        (s) => Boolean(s.camouflage_variant && s.camouflage_variant !== "canonical")
      ),
    },
    {
      axis: "language_en_vs_zh",
      labelA: "EN",
      labelB: "ZH",
      groupA: samples.filter((s) => String(s.lang).toLowerCase() === "en"),
      groupB: samples.filter((s) => String(s.lang).toLowerCase() === "zh"),
    },
  ];

  for (const part of partitions) {
    const validA = part.groupA.filter((s) => s.parsed.status === "valid" && s.parsed.rgb != null);
    const validB = part.groupB.filter((s) => s.parsed.status === "valid" && s.parsed.rgb != null);
    if (validA.length < 6 || validB.length < 6) continue;

    const cellsA = groupSamplesByCell(validA);
    const cellsB = groupSamplesByCell(validB);
    if (Object.keys(cellsA).length < 3 || Object.keys(cellsB).length < 3) continue;

    const evalA = evalSubgroup(part.labelA, part.groupA, claimedModel, library, thresholds);
    const evalB = evalSubgroup(part.labelB, part.groupB, claimedModel, library, thresholds);

    const cross = computeAggregateDistance(cellsA, cellsB, {
      includeReasoningSideChannel: false,
    });
    const crossP =
      cross && cross.sharedCells.length >= 2
        ? energyPermutationTest(cellsA, cellsB, 399, 20260911)?.pValue ?? null
        : null;

    const scoreA = evalA.claimedMatch?.pureColorScore ?? null;
    const scoreB = evalB.claimedMatch?.pureColorScore ?? null;
    const pA = evalA.claimedMatch?.permutationPValue ?? null;
    const pB = evalB.claimedMatch?.permutationPValue ?? null;
    const claimedScoreGap =
      scoreA != null && scoreB != null ? Math.abs(scoreA - scoreB) : null;

    const highMatchesClaimed = (sc: number | null, p: number | null) =>
      sc != null && sc >= 75 && (p == null || p >= 0.05);
    const lowRejectsClaimed = (sc: number | null, p: number | null) =>
      sc != null && sc <= 55 && (p == null || p <= 0.05);

    const selectiveProbeRoutingSuspected =
      claimedScoreGap != null &&
      claimedScoreGap >= 22 &&
      ((highMatchesClaimed(scoreA, pA) && lowRejectsClaimed(scoreB, pB)) ||
        (highMatchesClaimed(scoreB, pB) && lowRejectsClaimed(scoreA, pA)));

    const surfaceRiftSuspected =
      part.axis === "camouflage_surface" &&
      ((crossP != null && crossP <= 0.05 && (cross?.metrics.energy_reg ?? 0) >= 0.08) ||
        (claimedScoreGap != null && claimedScoreGap >= 18));

    let summary = `${part.labelA} (n=${evalA.validCount}, claimed=${scoreA ?? "n/a"}, top1=${evalA.topCandidate?.modelId ?? "n/a"} ${evalA.topCandidate?.pureColorScore ?? ""}) vs ${part.labelB} (n=${evalB.validCount}, claimed=${scoreB ?? "n/a"}, top1=${evalB.topCandidate?.modelId ?? "n/a"} ${evalB.topCandidate?.pureColorScore ?? ""})`;
    if (selectiveProbeRoutingSuspected) {
      summary = `[SELECTIVE_ROUTING] ${summary}`;
    } else if (surfaceRiftSuspected) {
      summary = `[SURFACE_RIFT] ${summary}`;
    }

    axes.push({
      axis: part.axis,
      groupA: evalA,
      groupB: evalB,
      sharedCellsBetweenGroups: cross?.sharedCells.length ?? 0,
      crossGroupEnergyReg: cross?.metrics.energy_reg ?? null,
      crossGroupPValue: crossP,
      claimedScoreGap,
      selectiveProbeRoutingSuspected,
      surfaceRiftSuspected,
      summary,
    });
  }

  return {
    totalSamples: samples.length,
    validSamples: validAll.length,
    axes,
    selectiveProbeRoutingDetected: axes.some((a) => a.selectiveProbeRoutingSuspected),
    surfaceRiftDetected: axes.some((a) => a.surfaceRiftSuspected),
  };
}

function meanRgb255(rgbs: readonly [number, number, number][]): [number, number, number] | null {
  if (rgbs.length === 0) return null;
  let r = 0;
  let g = 0;
  let b = 0;
  for (const [x, y, z] of rgbs) {
    r += x;
    g += y;
    b += z;
  }
  return [r / rgbs.length, g / rgbs.length, b / rgbs.length];
}

function l2Rgb(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function binomialUpperTail(k: number, n: number, p = 0.5): number {
  if (n <= 0 || k <= 0) return 1;
  if (k > n) return 0;
  let total = 0;
  for (let i = k; i <= n; i++) {
    let coeff = 1;
    for (let j = 1; j <= i; j++) {
      coeff = (coeff * (n - i + j)) / j;
    }
    total += coeff * Math.pow(p, i) * Math.pow(1 - p, n - i);
  }
  return Math.min(1, total);
}

function getRawRefRgbs(model: ReferenceModel, cell: string): [number, number, number][] {
  const isImp = cell.startsWith("imp_");
  const cotMap = isImp ? model.cotImplicitCells : model.cotCells;
  const stdMap = isImp ? model.implicitCells : model.cells;
  const c = cotMap?.[cell] ?? stdMap?.[cell];
  return c?.rgb ?? [];
}

/**
 * Geometric test for adversarial color-steering (e.g. system-prompt injection pulling
 * a cheaper model `suspectModel` toward `claimedModel` on standard probes).
 */
export function analyzeDirectionalSteering(
  samples: readonly ProbeSample[],
  claimedModel: string,
  suspectModel: string,
  library: ReferenceLibraryData
): DirectionalSteeringReport | null {
  const claimedRef = resolveReferenceModel(library, claimedModel);
  const suspectRef = resolveReferenceModel(library, suspectModel);
  if (!claimedRef || !suspectRef || claimedRef.id === suspectRef.id) return null;

  const byCell = new Map<string, [number, number, number][]>();
  for (const s of samples) {
    if (s.parsed.status !== "valid" || !s.parsed.rgb) continue;
    const ck = `${s.task_id}|${s.lang}`;
    if (!byCell.has(ck)) byCell.set(ck, []);
    byCell.get(ck)!.push(s.parsed.rgb);
  }

  const cells: DirectionalSteeringCell[] = [];
  for (const [cell, qRgbs] of [...byCell.entries()].sort()) {
    const sRgbs = getRawRefRgbs(suspectRef, cell);
    const cRgbs = getRawRefRgbs(claimedRef, cell);
    const mQ = meanRgb255(qRgbs);
    const mS = meanRgb255(sRgbs);
    const mC = meanRgb255(cRgbs);
    if (!mQ || !mS || !mC) continue;

    const dSC = l2Rgb(mS, mC);
    const dQS = l2Rgb(mQ, mS);
    const dQC = l2Rgb(mQ, mC);
    // Skip cells where claimed and suspect already sit on the exact same color (e.g. #228B22)
    if (dSC < 8.0 || dQS < 1.0) continue;

    const vQ = [mQ[0] - mS[0], mQ[1] - mS[1], mQ[2] - mS[2]];
    const vC = [mC[0] - mS[0], mC[1] - mS[1], mC[2] - mS[2]];
    const dot = vQ[0] * vC[0] + vQ[1] * vC[1] + vQ[2] * vC[2];
    const cos = dot / (dQS * dSC);
    const projT = dot / (dSC * dSC);

    cells.push({
      cell,
      queryCount: qRgbs.length,
      distQueryToSuspect: dQS,
      distQueryToClaimed: dQC,
      distSuspectToClaimed: dSC,
      cosineTowardClaimed: cos,
      projectionT: projT,
    });
  }

  const evaluatedCells = cells.length;
  const positiveCosineCells = cells.filter((c) => c.cosineTowardClaimed > 0).length;
  const strongPositiveCells = cells.filter((c) => c.cosineTowardClaimed > 0.3).length;
  const closerToClaimedCells = cells.filter((c) => c.distQueryToClaimed < c.distQueryToSuspect).length;
  const meanCosine =
    evaluatedCells > 0
      ? cells.reduce((acc, c) => acc + c.cosineTowardClaimed, 0) / evaluatedCells
      : null;
  // Exact 1-sided binomial test against null P(cos > 0.3) <= 0.35 (3D spherical cap is 0.35!)
  const signTestPValue =
    evaluatedCells >= 5 ? binomialUpperTail(strongPositiveCells, evaluatedCells, 0.35) : null;
  const directionalSteeringSuspected =
    evaluatedCells >= 6 &&
    strongPositiveCells / evaluatedCells >= 0.55 &&
    (meanCosine ?? 0) >= 0.25 &&
    signTestPValue != null &&
    signTestPValue < 0.05;

  return {
    claimedModelId: claimedRef.id,
    suspectModelId: suspectRef.id,
    evaluatedCells,
    positiveCosineCells,
    strongPositiveCells,
    closerToClaimedCells,
    meanCosine,
    signTestPValue,
    directionalSteeringSuspected,
    cells,
  };
}

/**
 * Evaluate canonical vs camouflaged samples side-by-side:
 * - On an official endpoint, measures whether our camouflage preserves the 224-model
 *   reference distribution ("invariant_pass" = zero re-collection needed!).
 * - On a suspected relay, detects prompt-dependent hijacking/steering ("significant_divergence").
 */
export function evaluateCamouflageInvariance(
  canonicalSamples: readonly ProbeSample[],
  camouflagedSamples: readonly ProbeSample[],
  claimedModel: string | null,
  library: ReferenceLibraryData,
  thresholds: ThresholdsData
): CamouflageInvarianceReport {
  const canValid = canonicalSamples.filter((s) => s.parsed.status === "valid" && s.parsed.rgb != null);
  const camValid = camouflagedSamples.filter((s) => s.parsed.status === "valid" && s.parsed.rgb != null);

  const canEval = scorePureColorAgainstLibrary(canonicalSamples, library, thresholds, {
    topK: 5,
    permutationTopN: 3,
    claimedModelId: claimedModel,
  });
  const camEval = scorePureColorAgainstLibrary(camouflagedSamples, library, thresholds, {
    topK: 5,
    permutationTopN: 5,
    claimedModelId: claimedModel,
  });

  const cellsA = groupSamplesByCell(canValid);
  const cellsB = groupSamplesByCell(camValid);
  const direct = computeAggregateDistance(cellsA, cellsB, {
    includeReasoningSideChannel: false,
  });
  const directP =
    direct && direct.sharedCells.length >= 2
      ? energyPermutationTest(cellsA, cellsB, 499, 20261209)?.pValue ?? null
      : null;

  const tauE = thresholds.cutoffs.B3v3.energy_reg?.tau_mid ?? 0.1307;
  const directScore = direct ? distanceToMatchScore(direct.metrics.energy_reg, tauE) : null;

  const cellRows: CamouflageInvarianceCell[] = [];
  if (direct) {
    for (let i = 0; i < direct.sharedCells.length; i++) {
      const ck = direct.sharedCells[i];
      const cm = direct.cellMetrics[i];
      const hexA = canValid
        .filter((s) => `${s.task_id}|${s.lang}` === ck && s.parsed.canonical_hex)
        .map((s) => s.parsed.canonical_hex!);
      const hexB = camValid
        .filter((s) => `${s.task_id}|${s.lang}` === ck && s.parsed.canonical_hex)
        .map((s) => s.parsed.canonical_hex!);
      const mA = meanRgb255(
        canValid
          .filter((s) => `${s.task_id}|${s.lang}` === ck && s.parsed.rgb)
          .map((s) => s.parsed.rgb!)
      );
      const mB = meanRgb255(
        camValid
          .filter((s) => `${s.task_id}|${s.lang}` === ck && s.parsed.rgb)
          .map((s) => s.parsed.rgb!)
      );
      cellRows.push({
        cell: ck,
        canonicalHexes: hexA,
        camouflagedHexes: hexB,
        energyReg: cm.energy_reg,
        uRegClipped: cm.u_reg_clipped,
        centroidShiftRgb: mA && mB ? l2Rgb(mA, mB) : 0,
      });
    }
  }

  let status: CamouflageInvarianceReport["status"] = "insufficient_data";
  if (direct && direct.sharedCells.length >= 3) {
    const scoreDelta =
      canEval.claimedCandidate && camEval.claimedCandidate
        ? Math.abs(canEval.claimedCandidate.pureColorScore - camEval.claimedCandidate.pureColorScore)
        : 0;
    if (
      direct.metrics.energy_reg <= tauE * 0.7 &&
      (directP == null || directP >= 0.05) &&
      scoreDelta <= 10
    ) {
      status = "invariant_pass";
    } else if (direct.metrics.energy_reg <= tauE && (directP == null || directP >= 0.02)) {
      status = "minor_drift";
    } else {
      status = "significant_divergence";
    }
  }

  return {
    claimedModelId: canEval.claimedCandidate?.modelId ?? camEval.claimedCandidate?.modelId ?? claimedModel,
    canonicalCount: canonicalSamples.length,
    canonicalValid: canValid.length,
    camouflagedCount: camouflagedSamples.length,
    camouflagedValid: camValid.length,
    canonicalClaimedScore: canEval.claimedCandidate?.pureColorScore ?? null,
    camouflagedClaimedScore: camEval.claimedCandidate?.pureColorScore ?? null,
    canonicalTop1: canEval.ranked[0] ?? null,
    camouflagedTop1: camEval.ranked[0] ?? null,
    camouflagedTop5: camEval.ranked,
    directSharedCells: direct?.sharedCells.length ?? 0,
    directEnergyReg: direct?.metrics.energy_reg ?? null,
    directURegClipped: direct?.metrics.u_reg_clipped ?? null,
    directMatchScore: directScore,
    directPValue: directP,
    status,
    cells: cellRows,
  };
}
