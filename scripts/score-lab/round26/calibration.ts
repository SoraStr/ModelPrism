import {
  computeEnergyStats3d,
  distanceToCompositeColorScore,
  summarizeReferenceCell,
  type CellSummary,
  type ReferenceModel,
  type VerificationReport,
} from "../../../src/core/index.js";
import { tasks } from "../selection.js";

const keys = tasks.flatMap((t) => [t + "|en", t + "|zh"]).sort();
const draws = 127;
export const methods = ["legacy", "unshrunk", "conditional"] as const;
export type Method = (typeof methods)[number];
export type Scores = Record<Method, number>;
export type Profile = { depth: number; distances: number[]; q90: number };

// Common random numbers make the comparison independent of model IDs, input
// ordering and query data. The two draws sample the empirical reference law,
// not independent *observations*. In particular 127 draws do not add depth.
export function referenceDraws(
  model: ReferenceModel,
  statistic: (reference: CellSummary, query: CellSummary) => number,
) {
  if (model.agentEnrollment || model.cotCells) return null;
  const depth = model.cells[keys[0]]?.rgb.length ?? 0;
  if (depth < 3 || keys.some((k) => model.cells[k]?.rgb.length !== depth)) return null;
  const distances = Array<number>(draws).fill(0);
  let state = 260026;
  const index = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * depth);
  };
  for (const key of keys) {
    const cell = summarizeReferenceCell(model.cells[key]);
    const points = cell.rgb_arr;
    points.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const ref = points.slice(), query = points.slice(0, 3);
    // Only the RGB coordinates are resampled, not syntax or token counts.
    const a = { ...cell, rgb_arr: ref }, b = { ...cell, rgb_arr: query, n_valid: 3 };
    for (let i = 0; i < draws; i++) {
      for (let j = 0; j < depth; j++) ref[j] = points[index()];
      for (let j = 0; j < 3; j++) query[j] = points[index()];
      distances[i] += statistic(a, b);
    }
  }
  for (let i = 0; i < draws; i++) distances[i] /= keys.length;
  distances.sort((a, b) => a - b);
  return { depth, distances };
}

export function selfProfile(model: ReferenceModel): Profile | null {
  const sample = referenceDraws(model, (a, b) => computeEnergyStats3d(a.rgb_arr, b.rgb_arr).uRegClipped!);
  return sample && { ...sample, q90: sample.distances[Math.ceil(0.9 * draws) - 1] };
}

// Each identity contributes once. Remove the source before computing an
// open-gallery prior, even though candidate distances themselves do not move.
export function referenceCenters(profiles: Map<string, Profile | null>, removed?: string) {
  const strata = new Map<number, number[]>();
  for (const [id, p] of profiles) {
    if (!p || id === removed) continue;
    const values = strata.get(p.depth) ?? [];
    values.push(p.q90);
    strata.set(p.depth, values);
  }
  const centers = new Map<number, number>();
  for (const [depth, xs] of strata) {
    if (xs.length < 5) continue;
    xs.sort((a, b) => a - b);
    centers.set(depth, (xs[Math.floor((xs.length - 1) / 2)] + xs[Math.floor(xs.length / 2)]) / 2);
  }
  return centers;
}

export function selfTail(profile: Profile, observed: number) {
  return (1 + profile.distances.filter((d) => d >= observed).length) / (profile.distances.length + 1);
}

// Diagnostic score only. The caller supplies the nearest other U distance in
// the actual gallery, not a rank score or a label from the evaluation set.
export function calibrate(
  report: VerificationReport,
  profile: Profile | null,
  centers: Map<number, number>,
  rivalU: number,
) {
  const { matchScore: legacy, verdict, thresholdUsed: threshold, scoreBreakdown: b } = report;
  const scores: Scores = { legacy, unshrunk: legacy, conditional: legacy };
  const claim = report.claimedModelResolved;
  const distance = claim?.metrics.u_reg_clipped;
  const center = profile && centers.get(profile.depth);
  const tail = profile && distance != null ? selfTail(profile, distance) : null;
  // Report this diagnostic even when no lift is allowed. The comparison of
  // final scores needs the entire window and is done after all claims replay.
  const rivalWithinTau = threshold.metric === "u_reg_clipped" && rivalU <= threshold.tauMid;
  const result = (reason: string) => ({ scores, tail, reason, rivalWithinTau });
  if (!b || b.standardScore || !claim || claim.agentEnrollment || report.stageUsed !== "stage1" ||
      threshold.protocol !== "B3v3" || threshold.metric !== "u_reg_clipped" || distance == null ||
      b.scoringMode !== "endpoint" || report.queryStats.plannedCalls !== 60 ||
      report.queryStats.validResponses !== 60 || claim.sharedCells !== keys.length) return result("unsupported");
  const cap = b.adjustments.find((a) => a.category === "integrity_cap");
  if (cap) return result(cap.code);
  if (b.channelPenaltyApplied || b.adjustments.some((a) => a.cap != null)) return result("channel_or_cap");
  if (verdict !== "suspicious" && verdict !== "match") return result(verdict);
  if (legacy >= 90) return result("high");
  if (!profile || center == null) return result("sparse");
  // Translate excess natural spread on the same scale as the primary 70%
  // component. Never treat a self-tail as a score or cross a verdict boundary.
  const tau = threshold.tauMid;
  const excess = Math.max(0, profile.q90 - center);
  const adjust = (weight: number) => {
    const primary = (d: number) => distanceToCompositeColorScore(d, tau);
    const gain = Math.round(0.7 * (primary(distance - weight * excess) - primary(distance)));
    return Math.max(legacy, Math.min(verdict === "match" ? 89 : 74, legacy + Math.min(6, gain)));
  };
  scores.unshrunk = adjust(1);
  if (report.topCandidate?.modelId !== claim.modelId || rivalWithinTau) return result("rival");
  if (tail == null || tail < 0.05) return result("tail");
  scores.conditional = adjust(profile.depth / (profile.depth + 9));
  return result(scores.conditional > legacy ? "lift" : "no_shift");
}
