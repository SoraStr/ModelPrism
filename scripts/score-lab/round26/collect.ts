import assert from "node:assert/strict";
import type { CandidateMatch, ReferenceLibraryData, ThresholdsData, VerificationReport } from "../../../src/core/index.js";
import { verifyLegacy } from "../legacy.js";
import { identity, withoutSource } from "../round9/panel.js";
import type { Fold } from "../round10/data.js";
import { asWindow } from "../round12/collect.js";
import { calibrate, referenceCenters, selfProfile } from "./calibration.js";

export type Comparison = ReturnType<typeof calibrate>;
export type Family = "sameFamily" | "otherFamily" | "unknown";
export interface Observation {
  route: string;
  fold: string;
  queryDates: string[];
  same: Comparison & { scored: true; verdict: string; depth: number };
  alternatives: Record<Family, number>;
  candidates: { claim: string; family: Family; full: Comparison; open: Comparison }[];
}

// Keep the complete exposure list once per fold, not just positive hits.
export type ReplayWindow = Observation & { gallery: { id: string; depth: number }[] };

// For B3v3 with no agent wrappers, the small-reference rescue ends at 1.6τ.
// Beyond that even the most permissive verdict is mismatch (ceiling 58).
// Such pairs stay in denominators, never in cuts >= 60 or eligible for lifts.
export function belowFloor(c: CandidateMatch, tau: number) {
  const u = c.metrics.u_reg_clipped;
  return u != null && u > 1.6 * tau;
}

// Observe only the actual replay, never the duplicate audit probes. Pruned
// negatives cannot cross 60 with or without the dispersion cap.
export type ReplayObserver = (
  route: string, samples: ReturnType<typeof asWindow>, side: "same" | "full" | "open", report: VerificationReport,
) => void;

export async function collect(
  fold: Fold,
  thresholds: ThresholdsData,
  families: Map<string, string>,
  audit = false,
  observe?: ReplayObserver,
) {
  const { library } = fold;
  const models = new Map(library.models.map((m) => [m.id, m]));
  assert.equal(models.size, library.modelCount);
  assert(library.models.every((m) => !m.agentEnrollment && !m.cotCells && !m.isCustom));
  const profiles = new Map(library.models.map((m) => [m.id, selfProfile(m)]));
  const centers = referenceCenters(profiles);
  const tau = thresholds.cutoffs.B3v3.u_reg_clipped.tau_mid;
  const rows: Observation[] = [];
  let skipped = 0, checked = 0;
  for (const [route, records] of fold.queries) {
    const source = identity(route);
    const samples = asWindow(records);
    assert(samples.every((s) => !s.reported_model));
    const opts = { samples, thresholds, stage: "stage1" as const, plannedCalls: 60 };
    const report = await verifyLegacy({ ...opts, library, claimedModel: source, topK: models.size });
    assert(report.scoreBreakdown && report.claimedModelResolved?.modelId === source);
    assert.equal(report.thresholdUsed.protocol, "B3v3");
    assert.equal(report.thresholdUsed.metric, "u_reg_clipped");
    assert.equal(report.thresholdUsed.tauMid, tau);
    observe?.(route, samples, "same", report);
    const ranked = report.topCandidates;
    assert.equal(new Set(ranked.map((c) => c.modelId)).size, models.size);
    const removed = withoutSource(library, source);
    const remaining = ranked.filter((c) => c.modelId !== source);
    assert.equal(remaining.length, removed.modelCount);
    const openCenters = referenceCenters(profiles, source);
    const apply = (r: VerificationReport, claim: string, open: boolean) => {
      assert.equal(r.claimedModelResolved?.modelId, claim);
      const others = (open ? remaining : ranked).filter((c) => c.modelId !== claim);
      const rivalU = Math.min(...others.map((c) => c.metrics.u_reg_clipped ?? 0));
      return calibrate(r, profiles.get(claim)!, open ? openCenters : centers, rivalU);
    };
    const row: Observation = {
      route, fold: fold.fold,
      queryDates: [...new Set(samples.flatMap((s) => s.timestamp_utc ? [s.timestamp_utc.slice(0, 10)] : []))].sort(),
      same: { ...apply(report, source, false), scored: true, verdict: report.verdict, depth: profiles.get(source)?.depth ?? 0 },
      alternatives: { sameFamily: 0, otherFamily: 0, unknown: 0 }, candidates: [],
    };
    const family = families.get(source);
    for (const [i, c] of remaining.entries()) {
      const claim = c.modelId;
      const group = !family || !families.has(claim) ? "unknown" : family === families.get(claim) ? "sameFamily" : "otherFamily";
      row.alternatives[group]++;
      const pruned = belowFloor(c, tau);
      const crossCheck = audit && (i === 0 || i === remaining.length - 1);
      if (pruned) skipped++;
      if (pruned && !crossCheck) continue;
      const probe = async (gallery: ReferenceLibraryData, ranking: CandidateMatch[], open: boolean) => {
        // With masked IDs and no wrappers, only the winner, runner-up and
        // declared reference affect Legacy. The rival guard still sees ALL IDs.
        const ids = new Set([claim, ...ranking.slice(0, 2).map((x) => x.modelId)]);
        const reduced = { ...gallery, models: [...ids].map((id) => models.get(id)!), modelCount: ids.size };
        // Permutations only award a bonus for matches. Above τ a match is impossible.
        const permutations = (c.metrics.u_reg_clipped ?? 0) > tau ? 0 : 999;
        const r = await verifyLegacy({ ...opts, library: reduced, claimedModel: claim, permutations });
        assert.equal(r.claimedModelResolved?.metrics.u_reg_clipped, c.metrics.u_reg_clipped);
        if (permutations === 0) assert.notEqual(r.verdict, "match");
        if (crossCheck) {
          const exact = await verifyLegacy({ ...opts, library: gallery, claimedModel: claim });
          assert.equal(exact.matchScore, r.matchScore);
          assert.equal(exact.verdict, r.verdict);
          assert.deepEqual(exact.attributionGate, r.attributionGate);
          assert.deepEqual(apply(exact, claim, open), apply(r, claim, open));
          checked++;
        }
        if (pruned) assert(r.matchScore < 60 && r.verdict === "mismatch");
        else observe?.(route, samples, open ? "open" : "full", r);
        return apply(r, claim, open);
      };
      const full = await probe(library, ranked, false);
      const open = await probe(removed, remaining, true);
      if (!pruned) row.candidates.push({ claim, family: group, full, open });
    }
    rows.push(row);
  }
  assert.equal(rows.reduce((n, r) => n + r.candidates.length, skipped), rows.length * (models.size - 1));
  const gallery = [...profiles].map(([id, p]) => ({ id, depth: p?.depth ?? 0 }));
  return { rows, gallery, checked, skipped };
}
