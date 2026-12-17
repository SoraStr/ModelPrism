import { describe, expect, it } from "vitest";
import {
  parseColorResponse,
  resolveReferenceModel,
  samplesToReferenceModel,
  verifyEndpoint,
  type ProbeSample,
  type ReferenceModel,
} from "../src/core/index.js";
import thresholds from "../public/data/thresholds.json";
import { tasks } from "../scripts/score-lab/selection.js";
import { key } from "../scripts/score-lab/datasets.js";
import { partition } from "../scripts/score-lab/partition.js";
import {
  adjust,
  background,
  compare,
  describe as vector,
  query,
  reference,
} from "../scripts/score-lab/round10/metric.js";
import { compact } from "../scripts/score-lab/round10/collect.js";
import { excludeIdentity, isStandard, rescore } from "../scripts/score-lab/round10/checks.js";
import { calibration } from "../scripts/score-lab/round10/report.js";
import { stagger } from "../scripts/score-lab/round10/data.js";

function samples(x: number): ProbeSample[] {
  return tasks.flatMap((task_id, i) =>
    ["en", "zh"].flatMap((lang) =>
      [1, 2, 3].map((rep) => {
        const rgb = [x, i * 20, rep * 15 + (lang === "en" ? 40 : 90)];
        const format = task_id.startsWith("hex") ? ("hex" as const) : ("rgb_triplet" as const);
        const raw_text =
          format === "hex"
            ? "#" + rgb.map((n) => n.toString(16).padStart(2, "0")).join("")
            : rgb.join(",");
        return {
          task_id,
          lang,
          rep,
          trial_key: [task_id, lang, rep].join("|"),
          raw_text,
          format,
          parsed: parseColorResponse(raw_text, format),
        };
      }),
    ),
  );
}

const data = samples(10),
  other = samples(245);
const bg = background([query(data), query(data)]);
const model = (id: string, rows = data) => samplesToReferenceModel(rows, { id, isCustom: false });
const gallery = (...models: ReferenceModel[]) => ({
  models,
  modelCount: models.length,
  version: "test",
  protocol: "rgb100",
  generatedAt: "",
});
const strong = { aligned: 1, specific: 0.5, shared: 20 };
const current = { score: 88, base: 90, offset: -2, eligible: true };

describe("Round 10 standard endpoint candidate", () => {
  it("distinguishes common colors from equally well-aligned distinctive ones", () => {
    const a = vector(query(data), bg),
      b = vector(query(other), bg);
    const same = compare(a, vector(reference(model("a")), bg), bg);
    expect(same.shared).toBe(20);
    expect(same.aligned).toBeCloseTo(1, 12);
    expect(same.specific).toBeCloseTo(0, 12);
    expect(compare(b, b, bg).aligned).toBeCloseTo(1, 12);
    expect(compare(b, b, bg).specific).toBeGreaterThan(0.5);
    expect(compare(a, b, bg).aligned).toBeCloseTo(compare(b, a, bg).aligned, 12);
    expect(compare(a, b, bg).aligned).toBeLessThan(0.2);
    const reversed = [...data]
      .reverse()
      .map((s) => ({ ...s, claimed_model: "unrelated", provider: "masked" }));
    expect(compare(vector(query(reversed), bg), a, bg).aligned).toBeCloseTo(1, 12);
  });

  it("preserves channel deductions and only allows limited movement", () => {
    expect(adjust(current, strong, 0.2)).toBe(91);
    expect(adjust(current, strong, 0.2, "plusTwo")).toBe(90);
    expect(adjust(current, strong, 0.2, "plusOne")).toBe(89);
    expect(adjust(current, strong, 0.2, "downOnly")).toBe(88);
    expect(adjust(current, { ...strong, specific: 0 }, 0.2)).toBe(87);
    expect(adjust(current, { ...strong, aligned: 0 }, 0.2)).toBe(82);
    expect(adjust({ ...current, score: 80, base: 82 }, { ...strong, aligned: 0 }, 0.2)).toBe(78);
    expect(adjust({ ...current, score: 100, base: 99, offset: 3 }, strong, 0.2)).toBe(100);
    expect(adjust({ ...current, eligible: false }, strong, 0.2)).toBe(88);
    expect(adjust({ ...current, base: 80, score: 78 }, strong, 0.2)).toBe(78);
    expect(adjust(current, { ...strong, shared: 15 }, 0.2)).toBe(88);
  });

  it("leaves unsupported protocols, blind, capped and incomplete runs untouched", async () => {
    const library = gallery(model("sample"), model("distant", other));
    const r = await verifyEndpoint({
      samples: data,
      thresholds,
      library,
      claimedModel: "sample",
      stage: "stage1",
      plannedCalls: 60,
      permutations: 0,
    });
    expect(compact(r).eligible).toBe(true);
    expect(compact({ ...r, claimedModelResolved: null }).eligible).toBe(false);
    expect(compact({ ...r, verdict: "mismatch" }).eligible).toBe(false);
    expect(compact({ ...r, stageUsed: "stage2" }).eligible).toBe(false);
    expect(compact({ ...r, queryStats: { ...r.queryStats, plannedCalls: 30 } }).eligible).toBe(
      false,
    );
    const cap = {
      code: "test",
      category: "integrity_cap" as const,
      delta: 0,
      cap: 55,
      label: "test",
    };
    const capped = {
      ...r,
      matchScore: 55,
      scoreBreakdown: {
        ...r.scoreBreakdown!,
        adjustments: [cap],
        effectiveCap: 55,
        finalScore: 55,
      },
    };
    expect(compact(capped).eligible).toBe(false);
    expect(rescore(capped, data, library, bg, 0.2).bounded).toBe(55);
    expect(isStandard(data)).toBe(true);
    expect(isStandard(data.slice(0, 30))).toBe(false);
    const duplicated = [data[1], ...data.slice(1)];
    expect(isStandard(duplicated)).toBe(false);
    expect(rescore(r, duplicated, library, bg, 0.2).bounded).toBe(r.matchScore);
    expect(rescore(r, data, library, bg, 0.2).bounded).toBeLessThan(r.matchScore);
  });

  it("calibrates only on eligible same-label development observations", () => {
    const e = { route: "a", claim: "a", full: current, evidence: strong };
    const other = { ...e, route: "b", claim: "b", evidence: { ...strong, specific: 0.1 } };
    const dev = {
      study: "dev",
      fold: "123",
      wrong: 1,
      entries: [
        e,
        other,
        { ...other, claim: "a", open: current },
        { ...other, full: { ...current, eligible: false } },
      ],
    };
    expect(calibration([dev])).toBe(0.1);
    expect(calibration([dev], "b")).toBe(0.5);
    expect(
      calibration([
        {
          ...dev,
          entries: [
            e,
            { ...other, claim: "a", open: current },
            { ...other, full: { ...current, eligible: false } },
          ],
        },
      ]),
    ).toBe(0.5);
    expect(() => calibration([{ ...dev, study: "S6a" }])).toThrow();
  });

  it("uses every original response once per staggered split", () => {
    const six = [
      ...data,
      ...other.map((r) => ({ ...r, rep: r.rep + 3, trial_key: r.trial_key + "-late" })),
    ];
    const routes = new Map([["a", six]]);
    const shuffled = stagger(routes, 1).get("a")!;
    expect(shuffled).toEqual(stagger(routes, 1).get("a"));
    expect(shuffled).not.toEqual(stagger(routes, 2).get("a"));
    const { ref, query: q } = partition(shuffled, [1, 2, 3], 60);
    expect(isStandard(ref)).toBe(true);
    expect(new Set([...q, ...ref].map((s) => s.trial_key))).toEqual(
      new Set(six.map((r) => r.trial_key)),
    );
    expect(new Set(six.map(key)).size).toBe(120);
    expect(six[0].rep).toBe(1);
  });

  it("removes shadowed aliases and pooled GPT hosts from the open gallery", () => {
    const id = "x-ai/grok-4.20",
      base = "openai/gpt-6.1-terra";
    const fallback = { ...model(id + "-reasoning"), aliases: [id] };
    const host = samplesToReferenceModel(data, {
      id: base + "@agent:sample",
      agentEnrollment: {
        sourceType: "subagent_enrollment",
        baseModelId: base,
        agentName: "sample",
        subscriptionTier: "test",
        enrolledAt: "2026-01-01",
      },
    });
    const lib = gallery(
      model(id),
      fallback,
      { ...model(base), aliases: [base + "-pro"] },
      host,
      model("other"),
    );
    expect(resolveReferenceModel(gallery(fallback), id)?.id).toBe(fallback.id);
    const first = excludeIdentity(lib, id);
    expect(first.modelCount).toBe(3);
    expect(resolveReferenceModel(first, id)).toBeNull();
    expect(excludeIdentity(first, base + "-pro").models.map((m) => m.id)).toEqual(["other"]);
    expect(lib.models).toHaveLength(5);
  });
});
