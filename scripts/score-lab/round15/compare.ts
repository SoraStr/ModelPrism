import assert from "node:assert/strict";
import {
  groupSamplesByCell,
  summarizeReferenceCell,
  verifyEndpoint,
  type VerifyOptions,
  type VerificationReport,
} from "../../../src/core/index.js";
import type { Result } from "../round12/collect.js";
import { diagnostics } from "../round13/candidate.js";
import { boundedSupport } from "../round14/candidate.js";
import { crossCellContrast, scoreWithRecurrence } from "./candidate.js";

export type Comparison = Result & { v4: number };

function invariant(previous: VerificationReport, next: VerificationReport) {
  const b = next.scoreBreakdown;
  if (!b?.standardScore) {
    assert.deepEqual(next, previous);
    return;
  }
  assert.equal(next.verdict, "match");
  assert.equal(next.matchScore, b.finalScore);
  assert(next.matchScore >= 0 && next.matchScore <= previous.matchScore);
  if (b.standardScore.pairedCells >= 16) assert(previous.matchScore - next.matchScore <= 4);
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

export async function compareThree(opts: VerifyOptions) {
  const legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
  const v3 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v3" });
  const v4 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v4" });
  invariant(legacy, v3);
  invariant(legacy, v4);
  const a = v3.scoreBreakdown?.standardScore,
    b = v4.scoreBreakdown?.standardScore;
  const channel = legacy.scoreBreakdown?.channelPenaltyApplied ?? 0;
  assert.equal(!!a, !!b);
  if (a && b) {
    const c = legacy.claimedModelResolved!;
    const ref = opts.library!.models.find((m) => m.id === c.modelId)!;
    const samples = groupSamplesByCell(opts.samples);
    const stored = c.reasoningProfile === "cot_low" && ref.cotCells ? ref.cotCells : ref.cells;
    const cells = Object.fromEntries(
      Object.keys(samples)
        .filter((k) => stored[k])
        .map((k) => [k, summarizeReferenceCell(stored[k])]),
    );
    const d = diagnostics(samples, cells);
    assert.equal(a.pairedCells, d.paired);
    assert.equal(b.pairedCells, d.paired);
    assert.equal(a.version, "standard60-v3");
    assert.equal(b.version, "standard60-v4");
    assert.equal(v3.matchScore, boundedSupport(legacy.matchScore, channel, d));
    assert.equal(
      v4.matchScore,
      scoreWithRecurrence(legacy.matchScore, channel, crossCellContrast(samples, cells, d)),
    );
  }
  const result: Comparison = {
    before: legacy.matchScore,
    after: v3.matchScore,
    v4: v4.matchScore,
    verdict: legacy.verdict,
    scored: !!legacy.scoreBreakdown,
    paired: a?.pairedCells ?? null,
    excess: a?.meanExcess ?? null,
    cap: a?.ceiling ?? null,
    channel,
  };
  return { result, legacy };
}
