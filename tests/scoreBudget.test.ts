import { panel, upperScore, withoutSource } from "../scripts/score-lab/round9/panel.js";
import { describe, it, expect } from "vitest";
import {
  groupSamplesByCell,
  parseColorResponse,
  samplesToReferenceModel,
  verifyEndpoint,
  type ProbeSample,
} from "../src/core/index.js";
import thresholds from "../public/data/thresholds.json";
import { ALL, FIXED, tasks } from "../scripts/score-lab/selection.js";
import { absolute } from "../scripts/score-lab/features.js";
import { score } from "../scripts/score-lab/scoring.js";
import { predict, type Model } from "../scripts/score-lab/round7/learn.js";
import { blend } from "../scripts/score-lab/round7/evaluate.js";
import { features, samplesToPanel, featureNames } from "../scripts/score-lab/round7/features.js";
import { scorer, reference } from "../scripts/score-lab/round8/scores.js";
import {
  plan,
  bit,
  cells,
  combos,
  repeatChoices,
  subset,
  siblingPlans,
  referenceCells,
} from "../scripts/score-lab/round8/plans.js";

function data(shift: number): ProbeSample[] {
  return tasks.flatMap((task_id, i) =>
    ["en", "zh"].flatMap((lang) =>
      [1, 2, 3].map((rep) => {
        const rgb = [i * 21 + rep + shift, rep * 25 + shift, lang === "en" ? 67 : 127];
        const format = task_id.startsWith("rgb") ? ("rgb_triplet" as const) : ("hex" as const);
        const raw_text =
          format === "hex"
            ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("")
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
const refs = [data(0), data(4), data(24)],
  q = data(1);
const policy = { curve: Array.from({ length: 21 }, (_, i) => i * 5), strength: 1 };
const model: Model = {
  name: "uniform",
  weights: featureNames.map((_, i) => (i < 30 ? 1 / 30 : 0)),
  knots: [-0.3, -0.2, -0.1],
};
const prepare = (rows: ProbeSample[]) => reference(groupSamplesByCell(rows));
const five = combos(5)[0];
describe("Round 8 probe budgets", () => {
  it("enumerates all controls once, with the correct cardinality", () => {
    for (const [k, n] of [
      [5, 252],
      [6, 210],
      [8, 45],
    ]) {
      const masks = combos(k);
      expect(new Set(masks).size).toBe(n);
      expect(masks.every((m) => cells({ en: m, zh: 0 }).length === k)).toBe(true);
    }
  });
  it("reallocates all three forest probes to night in the second language", () => {
    const p = plan("night", ALL ^ bit("hex_nature"), bit("hex_night"));
    const rows = subset(q, p);
    expect(rows.length).toBe(30);
    expect(rows.some((r) => r.task_id === "hex_nature")).toBe(false);
    expect(rows.filter((r) => r.task_id === "hex_night")).toHaveLength(6);
  });
  it("rotates the omitted repetition, leaving the calibrated reference at three", () => {
    const rotations = repeatChoices(q, 2);
    expect(rotations).toHaveLength(3);
    for (const [i, rows] of rotations.entries()) {
      expect(rows.some((s) => s.rep === i + 1)).toBe(false);
      expect(subset(rows, plan("20", five, five, 2))).toHaveLength(20);
      expect(subset(rows, plan("24", combos(6)[0], combos(6)[0], 2))).toHaveLength(24);
    }
    expect(() => repeatChoices(rotations[0], 2)).toThrow();
  });
  it("agrees with the full verifier and round 7 kernel for each budget", async () => {
    const models = refs.map((r, i) =>
      samplesToReferenceModel(r, { id: "id" + i, isCustom: false }),
    );
    const library = {
      version: "demo",
      protocol: "rgb100",
      generatedAt: "",
      models,
      modelCount: models.length,
    };
    const plans = [
      plan("20", five, five, 2),
      plan("24", combos(8)[4]),
      plan("30", ALL),
      plan("45", ALL, FIXED),
      plan("60", ALL, ALL),
    ];
    for (const p of plans) {
      const query = repeatChoices(q, p.repeat)[0];
      const rows = subset(query, p);
      expect(rows.length).toBe(p.budget);
      const raw = await Promise.all(
        models.map(
          async (m) =>
            absolute(
              await verifyEndpoint({
                library,
                thresholds,
                samples: rows,
                claimedModel: m.id,
                stage: "stage1",
                plannedCalls: p.budget,
                permutations: 0,
              }),
            )!,
        ),
      );
      const compute = scorer(refs.map(prepare), query, thresholds, policy, model.knots);
      for (const [i, r] of refs.entries()) {
        const x = features(samplesToPanel(subset(r, p)), samplesToPanel(rows));
        const primary = score(raw[i], Math.max(...raw.filter((_, j) => j !== i)), policy).limited;
        expect(compute(p, i)).toMatchObject({
          limited: primary,
          uniformBlend: blend(primary, predict(x, model).score),
        });
      }
    }
  });
  it("does not inspect unselected answers or their thinking status when scoring", () => {
    const p = plan("en", ALL);
    const edited = q.map((r) =>
      r.lang === "en"
        ? r
        : { ...r, explicit_reasoning: "hidden", parsed: parseColorResponse("#F0FF80", "hex") },
    );
    const run = (xs: ProbeSample[]) =>
      scorer(refs.map(prepare), xs, thresholds, policy, model.knots);
    expect(run(q)(p, 0)).toEqual(run(edited)(p, 0));
    expect(run(q)(plan("full", ALL, ALL), 0)).not.toEqual(run(edited)(plan("full", ALL, ALL), 0));
  });
  it("uses V when sparse, and records that change", () => {
    const sparse = q.filter(
      (r) => r.rep === 1 || tasks.indexOf(r.task_id as (typeof tasks)[number]) < 5,
    );
    expect(
      scorer(refs.map(prepare), sparse, thresholds, policy, model.knots)(plan("en", ALL), 0)
        .fallback,
    ).toBe(true);
  });
  it("removes a sibling before question selection and competition", () => {
    const m = new Map(refs.map((r, i) => ["m" + i, r]));
    const f = new Map([...m.keys()].map((id) => [id, "f"]));
    const fallback = plan("fallback", five, five);
    const choose = siblingPlans([...m.keys()], f, referenceCells(m), fallback);
    const reduced = new Map(m);
    reduced.delete("m0");
    const actual = siblingPlans([...reduced.keys()], f, referenceCells(reduced), fallback);
    const selection = choose("m1", "m0");
    expect(selection).toEqual(actual("m1"));
    expect(actual("m1", "m2")).toEqual(fallback);
    const run = (rows: typeof refs) =>
      scorer(rows.map(prepare), q, thresholds, policy, model.knots);
    expect(run(refs)(selection, 1, 0)).toEqual(run(refs.slice(1))(selection, 0));
    expect(() => run(refs)(selection, 1, 1)).toThrow();
  });
});

describe("Round 9 pooled route replay", () => {
  it("pools only training repeats, retains both queries and removes the shared reference", async () => {
    const base = "openai/gpt-6.1-terra", pro = base + "-pro";
    const six = (shift: number) => [
      ...data(shift),
      ...data(shift + 1).map((s) => ({ ...s, rep: s.rep + 3, trial_key: s.trial_key + "-late" })),
    ];
    const routes = new Map([[base, six(0)], [pro, six(4)], ["other", six(29)]]);
    for (const p of [plan("en", ALL), plan("bi", five, five), plan("std", ALL, ALL)]) {
      const { refs, library, queries } = panel(routes, [1, 3, 5], p);
      expect(library.models.map((m) => m.id)).toEqual([base, "other"]);
      expect(queries.size).toBe(3);
      expect(refs.get(base)).toHaveLength(2 * p.budget);
      for (const route of [base, pro]) {
        const samples = queries.get(route)!;
        expect(samples).toHaveLength(p.budget);
        expect(samples.every((s) => routes.get(route)!.includes(s) && !refs.get(base)!.includes(s))).toBe(true);
        const reduced = withoutSource(library, route);
        expect(reduced.models.map((m) => m.id)).toEqual(["other"]);
        for (const pool of [library, reduced]) {
          for (const claim of pool.models) {
            const report = await verifyEndpoint({
              library: pool, thresholds, samples, claimedModel: claim.id, stage: "stage1",
            });
            const bound = upperScore(report.claimedModelResolved!, thresholds);
            expect(report.matchScore).toBeLessThanOrEqual(bound);
            if (claim.id === "other") expect(bound).toBeLessThan(80);
          }
        }
      }
    }
  });
});
