import { describe, expect, it } from "vitest";
import { ABG_CORE_MAX_EXCESS_DISPERSION as limit, type VerificationReport } from "../src/core/index.js";
import { standardFixture } from "./fixtures/standardScore.js";
import { verifyLegacy } from "../scripts/score-lab/legacy.js";
import { collect } from "../scripts/score-lab/round26/collect.js";
import { dispersionLimit, replayCaps } from "../scripts/score-lab/round26b/candidate.js";
import { recorder } from "../scripts/score-lab/round26b/report.js";
import { mixtures, stress } from "../scripts/score-lab/round26b/controls.js";

function gallery() {
  const inputs = [[0, 0, 0], [0, 0, 255], [255, 255, 255]].map(standardFixture);
  const models = inputs.map((x, i) => {
    const id = `vendor/m${i}`;
    return { ...x.library.models[0], id, aliases: [id] };
  });
  const queries = new Map(inputs.map(({ samples }, i) => [models[i].id, samples.map((s) => ({ ...s, temperature: 1 }))]));
  const library = { ...inputs[0].library, models, modelCount: models.length };
  return { fold: { study: "s6a", fold: "870-123", queries, library }, thresholds: inputs[0].thresholds };
}

async function suspicious(top: number) {
  const r = await verifyLegacy(standardFixture());
  const original = top > limit ? 55 : 67;
  const cap = { category: "integrity_cap" as const, code: "cap_excess_dispersion", cap: 55, delta: 0, label: "cap" };
  const report: VerificationReport = {
    ...r, matchScore: original, verdict: "suspicious", attributionGate: { ...r.attributionGate!, excessDispersion: top },
    scoreBreakdown: { ...r.scoreBreakdown!, baseColorScore: 71, channelPenaltyApplied: 4,
      finalScore: original, adjustments: top > limit ? [cap] : [] },
  };
  return report;
}

const evidence = { claimed: limit, cutoff: 0.12, routing: false };

describe("round 26B: isolate the excess-dispersion score ceiling", () => {
  it("uses a strict cut, preserves channel penalties, and scores in both directions", async () => {
    const r = await suspicious(0.1);
    const before = structuredClone(r);
    expect(replayCaps(r, evidence)).toEqual({ legacy: 55, claimed: 67, reference95: 67, corroborated: 67 });
    expect(replayCaps(r, { claimed: 0.11, cutoff: 0.09, routing: true })).toEqual({ legacy: 55, claimed: 55, reference95: 55, corroborated: 55 });
    expect(replayCaps(await suspicious(limit), { ...evidence, claimed: 0.09 })).toEqual({ legacy: 67, claimed: 55, reference95: 67, corroborated: 67 });
    expect(r).toEqual(before);
  });

  it("preserves other integrity caps even if the dispersion flag appears first", async () => {
    for (const [code, cap] of [["cap_cache_replay", 55], ["cap_mixed_upstream", 55], ["cap_probe_pong", 15]] as const) {
      const r = await suspicious(0.11);
      r.matchScore = cap;
      r.scoreBreakdown!.adjustments = [...r.scoreBreakdown!.adjustments, { category: "integrity_cap", code, cap, delta: 0, label: code }];
      expect(Object.values(replayCaps(r, evidence))).toEqual([cap, cap, cap, cap]);
    }
  });

  it("does not reclassify matches, mismatches, nonstandard or incomplete evidence", async () => {
    const r = await suspicious(0.1);
    for (const patch of [{ verdict: "mismatch" as const }, { verdict: "match" as const, matchScore: 96 },
      { stageUsed: "stage2" as const }, { queryStats: { ...r.queryStats, validResponses: 59 } }]) {
      const input = { ...r, ...patch };
      expect(Object.values(replayCaps(input, evidence)).every((s) => s === input.matchScore)).toBe(true);
    }
    expect(replayCaps(r, null).corroborated).toBe(55);
  });

  it("estimates dispersion from reference RGB only, with sparse fallback and stable ordering", () => {
    const at = (values: number[]) => dispersionLimit(standardFixture(values).library.models[0]);
    expect(at([0, 0, 0])).toBe(limit);
    expect(at([0, 255])).toBeNull();
    expect(at([0, 0, 255])).toBeGreaterThan(limit);
    expect(at([255, 0, 0])).toBe(at([0, 0, 255]));
  });

  it("keeps pruned wrong claims in denominators without double-counting audited replays", async () => {
    const { fold, thresholds } = gallery();
    const observer = recorder(fold);
    const data = await collect(fold, thresholds, new Map(), true, observer.record);
    const rows = observer.results().filter((r) => r.method === "legacy");
    expect(rows.filter((r) => r.side === "same").map((r) => r.total)).toEqual([1, 1, 1]);
    const wrong = rows.filter((r) => r.side === "open");
    expect(wrong.reduce((n, r) => n + r.total, 0)).toBe(6);
    expect(wrong.reduce((n, r) => n + r.evaluated, 0) + data.skipped).toBe(6);
    expect(data.checked).toBeGreaterThan(0);
  });

  it("pairs silent mixture controls with the same answers carrying split telemetry", async () => {
    const { fold, thresholds } = gallery();
    const mixed = [...mixtures(fold)].filter((x) => x.route === "vendor/m0");
    const silent = mixed.find((x) => x.side === "far_third")!;
    const marked = mixed.find((x) => x.side === "far_third_telemetry")!;
    expect(silent.samples.map((s) => s.raw_text)).toEqual(marked.samples.map((s) => s.raw_text));
    expect(silent.samples.filter((s) => s.parsed.rgb?.[0] === 255)).toHaveLength(20);
    expect(mixed.find((x) => x.side === "far_language")!.samples.filter((s) => s.parsed.rgb?.[0] === 255)).toHaveLength(30);
    const observer = recorder(fold);
    await stress(fold, thresholds, observer.record);
    const positive = observer.results().filter((r) => r.side === "far_third_telemetry");
    expect(positive).toHaveLength(12);
    expect(positive.every((r) => r.routing === 1 && !r.raised && !r.lowered)).toBe(true);
  });
});
