import assert from "node:assert/strict";
import {
  ABG_CORE_MAX_EXCESS_DISPERSION as limit,
  computeExcessDispersion, groupSamplesByCell, summarizeReferenceCell,
  type CellSummary, type ProbeSample, type ReferenceLibraryData, type ReferenceModel, type VerificationReport,
} from "../../../src/core/index.js";
import { referenceDraws } from "../round26/calibration.js";

export const methods = ["legacy", "claimed", "reference95", "corroborated"] as const;
export type Method = (typeof methods)[number];
export type Scores = Record<Method, number>;
export type Evidence = { claimed: number; cutoff: number; routing: boolean };

// Same reference-only 3-vs-depth bootstrap as round 26. No held-out answer
// participates. A high empirical quantile is not a confidence guarantee.
export function dispersionLimit(model: ReferenceModel) {
  const sample = referenceDraws(model, (ref, query) => computeExcessDispersion({ cell: ref }, { cell: query })!);
  if (!sample) return null;
  const xs = sample.distances;
  return Math.max(limit, xs[Math.ceil(0.95 * xs.length) - 1]);
}

// Isolate the score ceiling. The attribution gate, recommendation, verdict,
// and independent caps are fixed. A mismatch is already <=58 without this
// cap, so only scored, standard suspicious claims can change in this study.
export function replayCaps(r: VerificationReport, evidence: Evidence | null): Scores {
  const legacy = r.matchScore;
  const unchanged = { legacy, claimed: legacy, reference95: legacy, corroborated: legacy };
  const b = r.scoreBreakdown;
  const top = r.attributionGate?.excessDispersion;
  if (!evidence || top == null || r.verdict !== "suspicious" || !b || b.standardScore ||
      b.scoringMode !== "endpoint" || r.stageUsed !== "stage1" || r.thresholdUsed.protocol !== "B3v3" ||
      r.queryStats.plannedCalls !== 60 || r.queryStats.validResponses !== 60 ||
      r.claimedModelResolved?.sharedCells !== 20 || r.topCandidate?.sharedCells !== 20) return unchanged;
  const otherCaps = b.adjustments.filter((a) => a.code !== "cap_excess_dispersion" && a.cap != null);
  const base = Math.min(b.baseColorScore - b.channelPenaltyApplied, ...otherCaps.map((a) => a.cap!));
  assert(base <= 74 && base >= 0);
  const capped = (bind: boolean) => bind ? Math.min(55, base) : base;
  assert.equal(capped(top > limit), legacy, "Legacy ceiling replay diverged");
  return {
    legacy,
    claimed: capped(evidence.claimed > limit),
    reference95: capped(top > evidence.cutoff),
    // Deliberately permissive ablation: missing telemetry is NOT evidence of
    // a clean route. Silent mixtures must be included in its evaluation.
    corroborated: capped(top > limit && evidence.routing),
  };
}

export function evaluator(library: ReferenceLibraryData) {
  const models = new Map(library.models.map((m) => [m.id, m]));
  const cells = new Map<string, Record<string, CellSummary>>();
  const thresholds = new Map<string, number | null>();
  const queries = new WeakMap<ProbeSample[], Record<string, CellSummary>>();
  function threshold(id: string) {
    if (!thresholds.has(id)) thresholds.set(id, dispersionLimit(models.get(id)!));
    return thresholds.get(id)!;
  }
  return (samples: ProbeSample[], r: VerificationReport) => {
    const winner = r.topCandidate?.modelId;
    const claim = r.claimedModelResolved?.modelId;
    const top = r.attributionGate?.excessDispersion;
    const routing = r.anomalies.some((a) => a.code === "mixed_upstream_telemetry" || a.code === "input_token_variance");
    const telemetry = samples.some((s) => s.usage?.input_tokens != null || !!s.response_id);
    let evidence: Evidence | null = null;
    if (r.verdict === "suspicious" && top != null && winner && claim && r.queryStats.validResponses === 60) {
      const cutoff = threshold(winner);
      if (cutoff != null && threshold(claim) != null) {
        if (!cells.has(claim)) cells.set(claim, Object.fromEntries(Object.entries(models.get(claim)!.cells)
          .map(([key, cell]) => [key, summarizeReferenceCell(cell)])));
        if (!queries.has(samples)) queries.set(samples, groupSamplesByCell(samples));
        const claimed = computeExcessDispersion(cells.get(claim)!, queries.get(samples)!);
        assert(claimed != null);
        if (claim === winner) assert.equal(claimed, top);
        evidence = { claimed, cutoff, routing };
      }
    }
    return { scores: replayCaps(r, evidence), top, evidence, winner, claim, telemetry, routing };
  };
}
