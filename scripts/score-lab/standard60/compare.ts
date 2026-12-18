import assert from "node:assert/strict";
import {
  groupSamplesByCell,
  summarizeReferenceCell,
  verifyEndpoint,
  type VerificationReport,
  type VerifyOptions,
} from "../../../src/core/index.js";
import type { Result } from "../round12/collect.js";
import { scoreOrthogonal } from "../round16/candidate.js";
import { scoreCandidate as scoreV7 } from "../round18/candidate.js";
import { scoreCandidate as scoreV8 } from "../round19/candidate.js";
import { scoreCandidate as scoreV9 } from "../round20/candidate.js";
import { diagnose, scoreCandidate } from "../round21/candidate.js";
import {
  diagnose as previousDiagnostic,
  scoreCandidate as previousScore,
} from "../round17/candidate.js";

export type Scores = Result & {
  v5: number;
  v6: number;
  v7: number;
  v8: number;
  v9: number;
  v10: number;
  hexMismatch?: number;
  languageGap?: number;
  formatGap?: number;
  formatSpread?: number;
  recurrence?: number;
  difference?: number;
  gap?: number;
  contrast?: number;
  target6?: number;
  spread?: number;
  repeat?: number;
  target?: number;
};

function unchanged(report: VerificationReport) {
  const { matchScore, headline, scoreBreakdown, ...other } = report;
  const { finalScore, standardScore, effectiveCap, adjustments, ...base } = scoreBreakdown!;
  return { other, base, steps: adjustments.filter((a) => !a.code.startsWith("standard60_")) };
}

// Exercise every pass separately so changes in routing, permutation results,
// attribution, rank or review recommendation cannot hide behind a score replay.
export async function compareScores(opts: VerifyOptions) {
  const legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
  const v3 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v3" });
  const v5 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v5" });
  const v6 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v6" });
  const v7 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v7" });
  const v8 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v8" });
  const v9 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v9" });
  const v10 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v10" });
  const e = v10.scoreBreakdown?.standardScore;
  const s6 = v6.scoreBreakdown?.standardScore;
  const before = legacy.matchScore;
  const channel = legacy.scoreBreakdown?.channelPenaltyApplied ?? 0;
  for (const r of [v3, v5, v6, v7, v8, v9, v10]) {
    const b = r.scoreBreakdown;
    assert.equal(!!b?.standardScore, !!e);
    if (!e) {
      assert.deepEqual(r, legacy);
      continue;
    }
    assert.equal(r.verdict, "match");
    assert.equal(r.matchScore, b!.finalScore);
    assert(Number.isInteger(r.matchScore) && r.matchScore >= 0 && r.matchScore <= before);
    assert.equal(b!.standardScore!.pairedCells, e.pairedCells);
    assert.deepEqual(unchanged(r), unchanged(legacy));
    if (e.pairedCells >= 16) {
      assert(before - r.matchScore <= (r === v3 ? 4 : 6));
      if (r !== v3) assert(r.matchScore >= Math.min(before, 80 - channel));
      const steps = b!.adjustments.filter((a) => a.code === "standard60_agreement");
      assert.equal(steps.length, Number(r.matchScore !== before));
      assert.equal(steps[0]?.delta ?? 0, r.matchScore - before);
      if (steps.length) {
        const total = b!.adjustments.reduce(
          (s, a) => Math.min(a.cap ?? Infinity, s + a.delta),
          b!.baseColorScore,
        );
        assert.equal(total, r.matchScore);
      }
    } else {
      const limit = e.pairedCells < 12 ? 79 : 84;
      assert.equal(r.matchScore, Math.min(before, limit - channel));
    }
  }
  if (e) {
    assert.equal(e.version, "standard60-v10");
    assert.equal(v9.scoreBreakdown!.standardScore!.version, "standard60-v9");
    assert.equal(v8.scoreBreakdown!.standardScore!.version, "standard60-v8");
    assert.equal(v7.scoreBreakdown!.standardScore!.version, "standard60-v7");
    assert(s6 && s6.version === "standard60-v6");
    const s5 = v5.scoreBreakdown!.standardScore!;
    assert.equal(s5.version, "standard60-v5");
    assert.equal(s6.pairedCells, e.pairedCells);
    assert.equal(v3.scoreBreakdown!.standardScore!.version, "standard60-v3");
    const c = legacy.claimedModelResolved!;
    const model = opts.library!.models.find((m) => m.id === c.modelId)!;
    const stored = c.reasoningProfile === "cot_low" && model.cotCells ? model.cotCells : model.cells;
    const q = groupSamplesByCell(opts.samples);
    const r = Object.fromEntries(
      Object.keys(q)
        .filter((k) => stored[k])
        .map((k) => [k, summarizeReferenceCell(stored[k])]),
    );
    const d = diagnose(q, r);
    const previous = previousDiagnostic(q, r);
    assert.equal(e.pairedCells, d.paired);
    assert.equal(e.ceiling, d.ceiling);
    for (const k of ["withinZ", "crossZ", "normZ"] as const) {
      assert.equal(s5[k], e[k]);
      assert(Math.abs(e[k] - d[k]) < 1e-10);
    }
    if (d.paired >= 16) {
      for (const k of [
        "spread",
        "repeat",
        "target",
        "gap",
        "contrast",
        "recurrence",
        "difference",
        "languageGap",
        "formatGap",
        "formatSpread",
        "hexMismatch",
      ] as const) {
        assert(Math.abs(e[k] - d[k]) < 1e-10);
      }
    }
    assert.equal(v5.matchScore, scoreOrthogonal(before, channel, d));
    assert.equal(v6.matchScore, previousScore(before, channel, previous));
    assert.equal(v7.matchScore, scoreV7(before, channel, d));
    assert.equal(v8.matchScore, scoreV8(before, channel, d));
    assert.equal(v9.matchScore, scoreV9(before, channel, d));
    assert.equal(v10.matchScore, scoreCandidate(before, channel, d));
    assert(v10.matchScore <= v5.matchScore);
    if (v10.matchScore !== v5.matchScore) assert(v10.matchScore + channel >= 84);
    assert(v9.matchScore <= v5.matchScore);
    if (v9.matchScore !== v5.matchScore) assert(v9.matchScore + channel >= 84);
    assert(v8.matchScore <= v5.matchScore);
    if (v8.matchScore !== v5.matchScore) assert(v8.matchScore + channel >= 84);
    assert(v7.matchScore <= v5.matchScore);
    if (v7.matchScore !== v5.matchScore) assert(v7.matchScore + channel >= 84);
    assert(v6.matchScore <= v5.matchScore);
    if (v6.matchScore !== v5.matchScore) assert(v6.matchScore + channel >= 84);
  }
  const result: Scores = {
    before,
    after: v3.matchScore,
    v5: v5.matchScore,
    v6: v6.matchScore,
    v7: v7.matchScore,
    v8: v8.matchScore,
    v9: v9.matchScore,
    v10: v10.matchScore,
    verdict: legacy.verdict,
    scored: !!legacy.scoreBreakdown,
    paired: e?.pairedCells ?? null,
    excess: e?.meanExcess ?? null,
    cap: e?.ceiling ?? null,
    channel,
    ...(e?.version === "standard60-v10" && s6?.version === "standard60-v6" && e.pairedCells >= 16
      ? {
          spread: e.spread,
          repeat: e.repeat,
          target: e.target,
          gap: e.gap,
          contrast: e.contrast,
          target6: s6.target,
          recurrence: e.recurrence,
          difference: e.difference,
          languageGap: e.languageGap,
          formatGap: e.formatGap,
          formatSpread: e.formatSpread,
          hexMismatch: e.hexMismatch,
        }
      : {}),
  };
  return { legacy, result };
}
