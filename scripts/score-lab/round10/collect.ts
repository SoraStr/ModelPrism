import { verifyLegacy } from "../legacy.js";
import assert from "node:assert/strict";
import {
  type ReferenceLibraryData,
  type ThresholdsData,
  type VerificationReport,
} from "../../../src/core/index.js";
import { identity, withoutSource } from "../round9/panel.js";
import { compare, describe, query, reference, type Background, type Evidence } from "./metric.js";
import type { Fold } from "./data.js";

export function compact(r: VerificationReport) {
  const b = r.scoreBreakdown;
  const bonus =
    b?.adjustments.reduce((x, a) => x + (a.category === "confidence" ? a.delta : 0), 0) ?? 0;
  const offset = bonus - (b?.channelPenaltyApplied ?? 0);
  const eligible =
    r.verdict === "match" &&
    !!r.claimedModelResolved &&
    r.stageUsed === "stage1" &&
    r.modelBinding?.claimedModelId !== null &&
    !!b &&
    b.scoringMode === "endpoint" &&
    r.queryStats.plannedCalls === 60 &&
    r.queryStats.activeCells >= 16 &&
    r.thresholdUsed.protocol === "B3v3" &&
    !b.adjustments.some((a) => a.cap != null);
  if (eligible) assert.equal(r.matchScore, Math.min(100, Math.max(0, b.baseColorScore + offset)));
  return { score: r.matchScore, eligible, base: b?.baseColorScore ?? 0, offset };
}

export type Current = ReturnType<typeof compact>;
export interface Entry {
  route: string;
  claim: string;
  evidence: Evidence;
  full: Current;
  open?: Current;
}
export interface Batch {
  study: string;
  fold: string;
  entries: Entry[];
  wrong: number;
}

// Temporary galleries have no host wrappers or CoT profiles. Per-reference
// metrics don't depend on the other candidates. The verdict and score do.
export async function collect(f: Fold, thresholds: ThresholdsData, bg: Background): Promise<Batch> {
  const { study, fold, queries, library } = f;
  const entries: Entry[] = [];
  const refs = new Map(library.models.map((m) => [m.id, describe(reference(m), bg)]));
  const cut = thresholds.cutoffs.B3v3;
  for (const [route, samples] of queries) {
    assert.equal(samples.length, 60);
    const source = identity(route);
    const opts = { thresholds, samples, plannedCalls: 60, stage: "stage1" as const };
    const main = await verifyLegacy({
      ...opts,
      library,
      claimedModel: source,
      topK: library.models.length,
    });
    assert.equal(main.claimedModelResolved?.modelId, source);
    assert.equal(main.thresholdUsed.protocol, "B3v3");
    assert.equal(main.topCandidates.length, library.models.length);
    const q = describe(query(samples), bg);
    const evidence = (claim: string) => compare(refs.get(claim)!, q, bg);
    entries.push({ route, claim: source, evidence: evidence(source), full: compact(main) });
    const removed = withoutSource(library, source);
    for (const c of main.topCandidates) {
      if (c.modelId === source) continue;
      const u = c.metrics.u_reg_clipped;
      // With no signature and U above the 1:1 threshold, neither verdict can
      // be a match. Such scores stay below 80 for every candidate method.
      if (
        u != null &&
        u > cut.u_reg_clipped.tau_mid &&
        main.thresholdUsed.metric === "u_reg_clipped"
      )
        continue;
      const evaluate = async (lib: ReferenceLibraryData) => {
        const r = await verifyLegacy({ ...opts, library: lib, claimedModel: c.modelId });
        assert.equal(r.claimedModelResolved?.modelId, c.modelId);
        assert.equal(r.thresholdUsed.protocol, "B3v3");
        assert.equal(r.claimedModelResolved.metrics.u_reg_clipped, u);
        return compact(r);
      };
      entries.push({
        route,
        claim: c.modelId,
        evidence: evidence(c.modelId),
        full: await evaluate(library),
        open: await evaluate(removed),
      });
    }
  }
  return { study, fold, entries, wrong: queries.size * (library.models.length - 1) };
}
