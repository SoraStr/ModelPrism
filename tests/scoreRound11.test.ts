import { describe, it, expect } from "vitest";
import {
  autoBindClaimedModel,
  detectQueryAnomalies,
  matchesAwqDeployment,
  parseColorResponse,
  samplesToReferenceModel,
  verifyEndpoint,
  type ProbeSample,
} from "../src/core/index.js";
import thresholds from "../public/data/thresholds.json";
import { tasks } from "../scripts/score-lab/selection.js";
import { background, describe as vector, query } from "../scripts/score-lab/round10/metric.js";
import { combine, designs } from "../scripts/score-lab/round11/depth.js";
import { corroborate } from "../scripts/score-lab/round11/report.js";
import { fit, repeatability, score } from "../scripts/score-lab/round11/conditional.js";

const base = "deepseek/deepseek-v3.2";
const request = "DeepSeek-V3.2-AWQ";
const binding = { requestModelId: request, claimedModelId: base, source: "manual" as const };
function probes(same = false): ProbeSample[] {
  return tasks.flatMap((task_id) =>
    ["en", "zh"].flatMap((lang) =>
      [1, 2, 3].map((rep) => {
        const rgb = [same ? 120 : rep * 55, 64, lang === "en" ? 20 : 80];
        const format = task_id.startsWith("rgb") ? ("rgb_triplet" as const) : ("hex" as const);
        const raw_text =
          format === "hex"
            ? "#" + rgb.map((x) => x.toString(16).padStart(2, "0")).join("")
            : rgb.join(",");
        return {
          task_id,
          rep,
          lang,
          format,
          trial_key: [task_id, lang, rep].join("|"),
          claimed_model: request,
          reported_model: request,
          raw_text,
          parsed: parseColorResponse(raw_text, format),
        };
      }),
    ),
  );
}

describe("manual reference and deployment names", () => {
  it("retains the requested ID and only exempts the exact deployment echo", async () => {
    const samples = probes();
    const ref = samplesToReferenceModel(samples, { id: base, isCustom: false });
    const library = {
      models: [ref],
      modelCount: 1,
      version: "test",
      protocol: "rgb100",
      generatedAt: "",
    };
    expect(autoBindClaimedModel([ref], request).claimedModelId).toBeNull();
    const opts = {
      library,
      thresholds,
      claimedModel: base,
      samples,
      plannedCalls: 60,
      stage: "stage1" as const,
      permutations: 0,
    };
    const before = await verifyEndpoint(opts);
    const after = await verifyEndpoint({ ...opts, modelBinding: binding, locale: "zh-CN" });
    expect(after.matchScore).toBe(before.matchScore + 10);
    expect(after.modelBinding?.requestModelId).toBe(request);
    expect(after.verdict).toBe(before.verdict);
    expect(after.scoreBreakdown?.baseColorScore).toEqual(before.scoreBreakdown?.baseColorScore);
    expect(after.anomalies).toContainEqual(
      expect.objectContaining({ code: "awq_deployment_label", severity: "info" }),
    );
    expect(after.anomalies.some((a) => a.code === "reported_model_mismatch")).toBe(false);
    for (const reported_model of ["deepseek-v3.1-AWQ", "deepseek-v3.2", "other", null]) {
      const mixed = await verifyEndpoint({
        ...opts,
        modelBinding: binding,
        samples: [...samples.slice(1), { ...samples[0], reported_model }],
      });
      expect(mixed.anomalies.some((a) => a.code === "reported_model_mismatch")).toBe(true);
      expect(mixed.matchScore).toBe(before.matchScore);
    }
  });

  it("preserves conflicts with another tier, name, vendor or catalog identity", () => {
    for (const id of [
      "DeepSeek-V3.2-Pro-AWQ",
      "DeepSeek-V3.2-AWQ-foo",
      "DeepSeek-V3.1-AWQ",
      "vendor/deepseek-v3.2-AWQ",
      "DeepSeek-V3.2-test",
    ]) {
      expect(matchesAwqDeployment({ ...binding, requestModelId: id }, base, id)).toBe(false);
    }
    expect(
      matchesAwqDeployment(binding, base, request, [{ id: base }, { id: "other/deepseek-v3.2" }]),
    ).toBe(false);
    expect(
      matchesAwqDeployment(binding, base, request, [
        { id: base },
        { id: "other", aliases: [request] },
      ]),
    ).toBe(false);
    expect(matchesAwqDeployment({ ...binding, source: "alias" }, base, request)).toBe(false);
    expect(matchesAwqDeployment(binding, "deepseek/deepseek-v3.1", request)).toBe(false);
    const a = detectQueryAnomalies(
      probes().map((s) => ({ ...s, claimed_model: "other" })),
      { modelBinding: binding, claimedModel: base, claimedRefId: base },
    );
    expect(a.some((x) => x.code === "reported_model_mismatch")).toBe(true);
  });
});

describe("round 11 reference depth", () => {
  it("does not let two weak references boost a pooled score or override a lower score", () => {
    expect(corroborate(85, 61, 74)).toBe(74);
    expect(corroborate(85, 75, 63)).toBe(85);
    expect(corroborate(55, 60, 62)).toBe(55);
    expect(corroborate(55, 95, 92)).toBe(55);
  });
  it("uses only non-diagonal agreement to predict repeated samples", () => {
    const a = query(probes(true)),
      b = query(probes());
    const bg = background([a, b]);
    expect(repeatability(vector(a, bg))).toBeCloseTo(1, 12);
    expect(repeatability(vector(b, bg))!).toBeLessThan(0.9);
    expect(repeatability(vector(query(probes().filter((s) => s.rep === 1)), bg))).toBeNull();
  });

  it("weights development identities equally and never fits on transfer or wrong claims", () => {
    const full = { score: 86, base: 86, offset: 0, eligible: true };
    const a = {
      study: "dev",
      claim: "a",
      route: "a",
      expected: 0.6,
      evidence: { shared: 20, aligned: 0.7, specific: 0.2 },
      full,
    };
    const b = {
      ...a,
      claim: "b",
      route: "b",
      expected: 0.8,
      evidence: { ...a.evidence, aligned: 0.8 },
    };
    const m = fit([a, b], 0.1);
    expect(m.slope).toBeCloseTo(0.5);
    expect(m.center).toBeCloseTo(0.7);
    const repeated = fit([a, a, a, b, { ...a, claim: "b", open: full, expected: 1 }], 0.1);
    expect(repeated.slope).toBeCloseTo(m.slope, 12);
    expect(repeated.center).toBeCloseTo(m.center, 12);
    expect(() => fit([a, b, { ...a, study: "S2" }], 0.1)).toThrow();
    for (const eligible of [false, true])
      for (const aligned of [0.6, 0.8, 0.86, 0.9, 1]) {
        const c = { ...full, eligible };
        const s = (method: "bounded" | "guarded" | "conditional") =>
          score(c, { ...a.evidence, aligned }, 0.4, m, method);
        expect(s("guarded")).toBeLessThanOrEqual(Math.max(full.score, s("bounded")));
        if (!eligible) expect(s("conditional")).toBe(full.score);
      }
  });

  it("keeps queries separate and compares equal reference budgets", () => {
    const plans = [...designs()];
    expect(plans).toHaveLength(42);
    for (const { plan, refs, start, q } of plans) {
      expect(new Set(refs.map((r) => r.join("-"))).size).toBe(refs.length);
      if (plan === "local3") expect(refs).toEqual([[q, 5 - start]]);
      else expect(refs.every(([slot]) => slot !== q)).toBe(true);
      if (["one6", "two3"].includes(plan)) expect(refs.length).toBe(2);
    }
    const a = probes(),
      b = probes(),
      h = probes();
    expect(combine([a, b], h)).toHaveLength(120);
    expect(() => combine([a, a], h)).toThrow();
    expect(() => combine([a, h], h)).toThrow();
    expect(() => combine([[...a.slice(1), a[1]]], h)).toThrow();
  });
});
