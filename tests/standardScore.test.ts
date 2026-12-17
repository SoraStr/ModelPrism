import { describe, expect, it } from "vitest";
import {
  applySignatureCheckToReport,
  DEFAULT_STANDARD_SCORE_POLICY,
  groupSamplesByCell,
  parseColorResponse,
  samplesToReferenceModel,
  verifyEndpoint,
  type ProbeSample,
  type ThinkingSignatureCheckResult,
} from "../src/core/index.js";
import { diagnostics } from "../scripts/score-lab/round13/candidate.js";
import { crossCellContrast } from "../scripts/score-lab/round15/candidate.js";
import { boundedSupport } from "../scripts/score-lab/round14/candidate.js";
import {
  isStandard60,
  standardScoreDeduction,
  standardScoreEvidence,
} from "../src/core/standardScore.js";
import { tasks } from "../scripts/score-lab/selection.js";
import thresholds from "../public/data/thresholds.json";
import prompts from "../public/data/prompts.json";

function fixture(colors = [0, 0, 255]) {
  const samples: ProbeSample[] = [];
  for (const task_id of tasks)
    for (const lang of ["en", "zh"]) {
      for (const [i, v] of colors.entries()) {
        const format = task_id.startsWith("hex") ? "hex" : "rgb_triplet";
        const raw_text = format === "hex" ? (v === 0 ? "#000000" : "#FFFFFF") : [v, v, v].join(",");
        samples.push({
          task_id,
          lang,
          rep: i + 1,
          trial_key: [task_id, lang, i + 1].join("|"),
          format,
          raw_text,
          parsed: parseColorResponse(raw_text, format),
        });
      }
    }
  const model = samplesToReferenceModel(samples, { id: "vendor/m", isCustom: false });
  const library = {
    models: [model],
    modelCount: 1,
    version: "test",
    protocol: "rgb100",
    generatedAt: "",
  };
  return {
    library,
    samples,
    thresholds,
    claimedModel: model.id,
    stage: "stage1" as const,
    plannedCalls: 60,
    standardScorePolicy: "standard60-v1" as const,
  };
}

describe("standard endpoint score", () => {
  it("uses the configured policy by default and keeps an explicit legacy override", async () => {
    const { standardScorePolicy, ...options } = fixture();
    const main = await verifyEndpoint(options);
    const explicit = await verifyEndpoint({ ...options, standardScorePolicy: DEFAULT_STANDARD_SCORE_POLICY });
    const old = await verifyEndpoint({ ...options, standardScorePolicy: "legacy" });
    expect(main).toEqual(explicit);
    expect(old.scoreBreakdown?.standardScore).toBeUndefined();
    if (DEFAULT_STANDARD_SCORE_POLICY !== "legacy") {
      expect(main.scoreBreakdown?.standardScore?.version).toBe(DEFAULT_STANDARD_SCORE_POLICY);
      expect(main.matchScore).toBeLessThan(old.matchScore);
    } else {
      expect(main).toEqual(old);
    }
  });

  it("checks the bilingual canonical grid, tolerating missing calls but not duplicates", () => {
    const { samples } = fixture();
    expect(Object.keys(prompts.standard.tasks).sort()).toEqual([...tasks]);
    expect(isStandard60(samples, 60)).toBe(true);
    expect(isStandard60(samples.slice(2), 60)).toBe(true);
    expect(isStandard60(samples, 61)).toBe(false);
    expect(isStandard60([...samples.slice(1), samples[1]], 60)).toBe(false);
    for (const replacement of [
      { lang: "ru" },
      { task_id: "imp_other" },
      { rep: 4 },
      { temperature: 0 },
      { camouflage_variant: "paraphrase:p1" },
      { format: "rgb_triplet" as const },
    ]) {
      expect(isStandard60([{ ...samples[0], ...replacement }, ...samples.slice(1)], 60)).toBe(
        false,
      );
    }
    expect(
      isStandard60(
        samples.filter((s) => s.lang === "en"),
        60,
      ),
    ).toBe(false);
  });

  it("pairs cells with sufficient samples, weighting each cell equally", () => {
    const black = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const white = groupSamplesByCell(fixture([255, 255, 255]).samples);
    expect(standardScoreEvidence(black, black).ceiling).toBe(100);
    expect(standardScoreEvidence(black, white).ceiling).toBe(80);
    for (const [n, limit] of [
      [0, 79],
      [11, 79],
      [12, 84],
      [15, 84],
      [16, 100],
      [20, 100],
    ]) {
      const subset = Object.fromEntries(Object.entries(black).slice(0, n));
      expect(standardScoreEvidence(black, subset)).toMatchObject({
        pairedCells: n,
        ceiling: limit,
      });
    }
    const key = Object.keys(white)[0];
    const one = standardScoreEvidence(black, { ...black, [key]: white[key] });
    const repeated = { ...white[key], rgb_arr: [...white[key].rgb_arr, ...white[key].rgb_arr] };
    expect(one.meanExcess).toBeCloseTo((0.8 - Math.exp(-30000 / 4050)) / 20, 12);
    expect(standardScoreEvidence(black, { ...black, [key]: repeated }).meanExcess).toBeCloseTo(
      one.meanExcess,
      12,
    );
    const single = { ...white[key], rgb_arr: white[key].rgb_arr.slice(0, 1) };
    expect(standardScoreEvidence(black, { ...black, [key]: single }).pairedCells).toBe(19);
  });

  it("leaves the verdict, base and ranking intact and preserves the ceiling after signature checks", async () => {
    const opts = fixture();
    const a = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
    const b = await verifyEndpoint(opts);
    expect(a.verdict).toBe("match");
    expect(b.verdict).toBe(a.verdict);
    expect(b.scoreBreakdown?.baseColorScore).toBe(a.scoreBreakdown?.baseColorScore);
    expect(b.topCandidates).toEqual(a.topCandidates);
    expect(b.attributionGate).toEqual(a.attributionGate);
    expect(a.matchScore).toBeGreaterThan(b.matchScore);
    expect(b.matchScore).toBe(80);
    expect(b.headline).toContain("80");
    expect(b.scoreBreakdown?.effectiveCap).toBe(80);
    expect(b.scoreBreakdown?.adjustments.filter((a) => a.code === "standard60_color")).toHaveLength(
      1,
    );
    const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const checked = applySignatureCheckToReport(b, sig);
    expect(checked.matchScore).toBe(80);
    expect(checked).toEqual(applySignatureCheckToReport(checked, sig));
    expect(checked).toEqual(await verifyEndpoint({ ...opts, signatureCheck: sig }));
    const conflict = await verifyEndpoint({
      ...opts,
      samples: opts.samples.map((s) => ({ ...s, reported_model: "other/id" })),
    });
    expect(conflict.matchScore).toBe(70);
    expect(conflict.scoreBreakdown?.channelPenaltyApplied).toBe(10);
  });

  it("avoids a near-perfect score from eight overlapping cells", async () => {
    const opts = fixture([0, 0, 0]);
    const ref = opts.library.models[0];
    ref.cells = Object.fromEntries(Object.entries(ref.cells).slice(0, 8));
    ref.cellCount = 8;
    const r = await verifyEndpoint({ ...opts, locale: "zh-CN" });
    expect(r.verdict).toBe("match");
    expect(r.scoreBreakdown?.standardScore).toMatchObject({ reason: "coverage", pairedCells: 8 });
    expect(r.matchScore).toBe(79);
    expect(r.scoreBreakdown?.adjustments.at(-1)?.label).toContain("8/20");
  });

  it.each(["standard60-v3", "standard60-v4"] as const)(
    "reproduces %s and caps the loss at four for a dense reference",
    (policy) => {
      const panels = [
        [0, 0, 255],
        [255, 0, 255],
        [255, 255, 255],
        [0, 0, 0, 255, 255, 255],
      ].map((colors) => groupSamplesByCell(fixture(colors).samples));
      let cases = 0;
      for (const q of panels)
        for (const ref of panels)
          for (const n of [8, 12, 15, 16, 20]) {
            const r = Object.fromEntries(Object.entries(ref).slice(0, n));
            const e = standardScoreEvidence(q, r, policy);
            const local = diagnostics(q, r);
            const d = policy === "standard60-v4" ? crossCellContrast(q, r, local) : local;
            for (const channel of [0, 5, 10, 15])
              for (let before = 75 - channel; before <= 100 - channel; before++) {
                const capped = Math.min(before, e.ceiling - channel);
                const after = capped - standardScoreDeduction(capped, channel, e);
                if (
                  after !== boundedSupport(before, channel, d) ||
                  after > before ||
                  (n >= 16 && before - after > 4)
                )
                  throw Error("score invariant");
                cases++;
              }
          }
      expect(cases).toBe(8320);
    },
  );
  it("counts repeated frequency shifts across distinct cells, including signed cancellation", () => {
    const q = groupSamplesByCell(fixture().samples);
    const r = groupSamplesByCell(fixture().samples);
    for (const key of Object.keys(q)) {
      q[key].rgb_arr = [
        [0, 0, 0],
        [0, 0, 0],
        [1, 0, 0],
      ];
      r[key].rgb_arr = [
        [0, 0, 0],
        [1, 0, 0],
        [1, 0, 0],
      ];
    }
    expect(standardScoreEvidence(q, r, "standard60-v3")).toMatchObject({ target: 100 });
    expect(standardScoreEvidence(q, r, "standard60-v4")).toMatchObject({
      target: 80,
      reason: "exact",
    });
    for (const key of Object.keys(q).filter((k) => k.endsWith("|zh"))) {
      [q[key], r[key]] = [r[key], q[key]];
    }
    expect(standardScoreEvidence(q, r, "standard60-v4")).toMatchObject({ target: 100 });
    expect(standardScoreEvidence(q, q, "standard60-v4")).toMatchObject({ target: 100 });
  });

  it.each(["standard60-v3", "standard60-v4"] as const)(
    "keeps %s deductions bounded, visible and stable when a signature is rechecked",
    async (policy) => {
      const opts = { ...fixture(), standardScorePolicy: policy };
      const legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
      const next = await verifyEndpoint(opts);
      const loss = legacy.matchScore - next.matchScore;
      expect(loss).toBeGreaterThan(0);
      expect(loss).toBeLessThanOrEqual(4);
      expect(next.scoreBreakdown?.standardScore?.version).toBe(policy);
      const arithmetic = next.scoreBreakdown!.adjustments.reduce(
        (s, a) => Math.min(a.cap ?? Infinity, s + a.delta),
        next.scoreBreakdown!.baseColorScore,
      );
      expect(arithmetic).toBe(next.matchScore);
      expect(next.scoreBreakdown?.adjustments).toContainEqual(
        expect.objectContaining({ code: "standard60_agreement", delta: -loss }),
      );
      expect(next.headline).toContain(String(next.matchScore));
      expect(next.attributionGate).toEqual(legacy.attributionGate);
      const conflict = await verifyEndpoint({
        ...opts,
        samples: opts.samples.map((s) => ({ ...s, reported_model: "other/id" })),
      });
      expect(conflict.scoreBreakdown?.channelPenaltyApplied).toBe(10);
      const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
      const checked = applySignatureCheckToReport(next, sig);
      expect(checked).toEqual(await verifyEndpoint({ ...opts, signatureCheck: sig }));
      expect(checked).toEqual(applySignatureCheckToReport(checked, sig));
      expect(
        checked.scoreBreakdown?.adjustments.filter((a) => a.code === "standard60_agreement"),
      ).toHaveLength(1);
    },
  );

  it.each(["standard60-v3", "standard60-v4"] as const)(
    "%s cannot relax the coverage ceiling or offset channel penalties on sparse references",
    async (policy) => {
      for (const [n, ceiling] of [
        [8, 79],
        [11, 79],
        [12, 84],
        [15, 84],
      ]) {
        const f = fixture([0, 0, 0]);
        const ref = f.library.models[0];
        ref.cells = Object.fromEntries(Object.entries(ref.cells).slice(0, n));
        ref.cellCount = n;
        const opts = {
          ...f,
          standardScorePolicy: policy,
          locale: "zh-CN" as const,
          samples: f.samples.map((s) => ({ ...s, reported_model: "other/id" })),
        };
        const result = await verifyEndpoint(opts);
        expect(result.verdict).toBe("match");
        expect(result.matchScore).toBe(ceiling - 10);
        expect(result.headline).toContain(n + "/20");
        expect(result.scoreBreakdown?.effectiveCap).toBe(ceiling);
        const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
        const signed = applySignatureCheckToReport(result, sig);
        expect(signed).toEqual(await verifyEndpoint({ ...opts, signatureCheck: sig }));
        expect(signed.headline).toBe(result.headline);
        expect(signed.matchScore).toBe(result.matchScore);
      }
    },
  );

  it.each(["standard60-v3", "standard60-v4"] as const)(
    "%s leaves blind, self audit, stage two, quick or camouflaged reports unchanged",
    async (policy) => {
      const opts = { ...fixture(), standardScorePolicy: policy };
      for (const patch of [
        { claimedModel: "" },
        { scoringMode: "subagent_self_audit" as const },
        { stage: "stage2" as const },
        { samples: opts.samples.filter((s) => s.lang === "en"), plannedCalls: 30 },
        { samples: opts.samples.map((s) => ({ ...s, camouflage_variant: "multiturn:ts" })) },
      ]) {
        const result = await verifyEndpoint({ ...opts, ...patch });
        expect(result).toEqual(
          await verifyEndpoint({ ...opts, ...patch, standardScorePolicy: "legacy" }),
        );
        expect(result.scoreBreakdown?.standardScore).toBeUndefined();
      }
    },
  );
});
