import assert from "node:assert/strict";
import {
  groupSamplesByCell,
  summarizeReferenceCell,
  verifyEndpoint,
  type VerifyOptions,
  type VerificationReport,
} from "../../../src/core/index.js";
import type { Result } from "../round12/collect.js";
import { orthogonalDiagnostics, scoreOrthogonal } from "./candidate.js";

export type Round16Result = Result & {
  v4: number;
  v5: number;
  withinZ: number | null;
  crossZ: number | null;
  normZ: number | null;
};

function checkInvariant(previous: VerificationReport, next: VerificationReport, maxDed: number) {
  const b = next.scoreBreakdown;
  if (!b?.standardScore) {
    assert.deepEqual(next, previous);
    return;
  }
  assert.equal(next.verdict, "match");
  assert.equal(next.matchScore, b.finalScore);
  assert(next.matchScore >= 0 && next.matchScore <= previous.matchScore);
  if (b.standardScore.pairedCells >= 16) {
    assert(previous.matchScore - next.matchScore <= maxDed);
  }
  const arithmetic = b.adjustments.reduce(
    (s, a) => Math.min(a.cap ?? Infinity, s + a.delta),
    b.baseColorScore,
  );
  if (b.standardScore.version === "standard60-v5" && b.adjustments.some((a) => a.code === "standard60_agreement")) {
    assert.equal(arithmetic, next.matchScore);
  }
  const core = (r: VerificationReport) => {
    const { headline, matchScore, scoreBreakdown, ...other } = r;
    const { standardScore, finalScore, effectiveCap, adjustments, ...constants } = scoreBreakdown!;
    return {
      other,
      constants,
      adjustments: adjustments.filter((a) => !a.code.startsWith("standard60_")),
    };
  };
  assert.deepEqual(core(next), core(previous));
}

export async function compareFour(opts: VerifyOptions) {
  const legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
  const v3 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v3" });
  const v4 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v4" });
  const v5 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v5" });
  checkInvariant(legacy, v3, 4);
  checkInvariant(legacy, v4, 4);
  checkInvariant(legacy, v5, 6);
  const s3 = v3.scoreBreakdown?.standardScore;
  const s5 = v5.scoreBreakdown?.standardScore;
  const channel = legacy.scoreBreakdown?.channelPenaltyApplied ?? 0;
  assert.equal(!!s3, !!s5);
  if (s5) {
    assert.equal(s5.version, "standard60-v5");
    const c = legacy.claimedModelResolved!;
    const ref = opts.library!.models.find((m) => m.id === c.modelId)!;
    const samples = groupSamplesByCell(opts.samples);
    const stored = c.reasoningProfile === "cot_low" && ref.cotCells ? ref.cotCells : ref.cells;
    const cells = Object.fromEntries(
      Object.keys(samples)
        .filter((k) => stored[k])
        .map((k) => [k, summarizeReferenceCell(stored[k])]),
    );
    const d = orthogonalDiagnostics(samples, cells);
    assert.equal(s5.pairedCells, d.paired);
    assert(Math.abs(s5.withinZ - d.withinZ) < 1e-12);
    assert(Math.abs(s5.crossZ - d.crossZ) < 1e-12);
    assert(Math.abs(s5.normZ - d.normZ) < 1e-12);
    assert.equal(v5.matchScore, scoreOrthogonal(legacy.matchScore, channel, d));
  }
  const result: Round16Result = {
    before: legacy.matchScore,
    after: v3.matchScore,
    v4: v4.matchScore,
    v5: v5.matchScore,
    verdict: legacy.verdict,
    scored: !!legacy.scoreBreakdown,
    paired: s5?.pairedCells ?? null,
    excess: s5?.meanExcess ?? null,
    cap: s5?.ceiling ?? null,
    channel,
    withinZ: s5?.version === "standard60-v5" ? s5.withinZ : null,
    crossZ: s5?.version === "standard60-v5" ? s5.crossZ : null,
    normZ: s5?.version === "standard60-v5" ? s5.normZ : null,
  };
  return { result, legacy };
}
