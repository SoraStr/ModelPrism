import { describe, it, expect } from "vitest";
import { parseColorResponse, type ProbeSample } from "../src/core/index.js";
import {
  featureNames,
  features,
  octantMass,
  offsets,
  samplesToPanel,
} from "../scripts/score-lab/round7/features.js";
import { names, optimize, predict, learn } from "../scripts/score-lab/round7/learn.js";
import { blend, veto, evaluate } from "../scripts/score-lab/round7/evaluate.js";
import { tasks } from "../scripts/score-lab/selection.js";
import thresholds from "../public/data/thresholds.json";

function answers(color: string, lang = "en", start = 1, n = 3): ProbeSample[] {
  return tasks.flatMap((task_id) =>
    Array.from({ length: n }, (_, i) => {
      const rep = i + start;
      return {
        trial_key: task_id + lang + rep,
        task_id,
        lang,
        rep,
        format: "hex" as const,
        raw_text: color,
        parsed: parseColorResponse(color, "hex"),
      };
    }),
  );
}
const red = answers("#FF0000"),
  blue = answers("#0000FF");
const a = samplesToPanel(red),
  b = samplesToPanel(blue);
const policy = { curve: Array.from({ length: 21 }, (_, i) => i * 5), strength: 1 };
describe("round 7 learned distances", () => {
  it("preserves mass on RGB vertices and the cube centre", () => {
    expect(octantMass([[100, 0, 0]])).toEqual([0, 0, 0, 0, 1, 0, 0, 0]);
    expect(octantMass([[50, 50, 50]])).toEqual(Array(8).fill(1 / 8));
  });
  it("is symmetric, permutation invariant and zero for the same distributions", () => {
    expect(features(a, b)).toEqual(features(b, a));
    expect(features(a, a)).toEqual(featureNames.map(() => 0));
    const x = features(a, samplesToPanel([...blue].reverse()));
    expect(x).toEqual(features(a, b));
    expect(x[0]).toBeGreaterThan(x[2]);
    expect(x.every((z) => z >= 0)).toBe(true);
  });
  it("averages language cells without pooling or ignoring missing coverage", () => {
    const avg = features(
      samplesToPanel([...red, ...answers("#FF0000", "zh")]),
      samplesToPanel([...red, ...answers("#0000FF", "zh")]),
    );
    features(a, b).forEach((x, i) => expect(avg[i]).toBeCloseTo(x / 2));
    expect(() => features(a, samplesToPanel(answers("#0000FF", "zh")))).toThrow();
  });
  it("detects isolated syntax drift without using IDs, usage or reasoning", () => {
    const x = features(a, samplesToPanel(answers("#ff0000")));
    expect(x.slice(0, offsets.syntax).every((z) => z === 0)).toBe(true);
    expect(x.slice(offsets.syntax).every((z) => z === 1)).toBe(true);
    const edited = red.map((s) => ({
      ...s,
      claimed_model: "bogus",
      provider: "new",
      response_id: "fake",
      usage: { input_tokens: 500, reasoning_tokens: 100 },
      explicit_reasoning: "test",
    }));
    expect(features(a, samplesToPanel(edited))).toEqual(features(a, a));
  });
  it("learns nonnegative distances in the intended orientation", () => {
    const rows = [
      { x: [0, 1], positive: true, weight: 1 },
      { x: [1, 0], positive: false, weight: 1 },
    ];
    expect(optimize(rows, false)).toEqual([1, 0]);
    expect(optimize([{ x: [1, -1], positive: false, weight: 1 }], true)).toEqual([1, 0]);
  });
  it("does not let a changed calibration window change fitted weights", () => {
    const dev = Array.from({ length: 20 }, (_, i) => String(i));
    const data = (start: number, n: number, shift: number) =>
      new Map(
        dev.map((id, i) => {
          const value = (i * 10 + shift * i) % 256;
          const hex = "#" + value.toString(16).padStart(2, "0") + "5599";
          return [id, answers(hex, "en", start, n)];
        }),
      );
    const train = data(1, 30, 0),
      groups = new Map(dev.map((id, i) => [id, String(i % 4)]));
    const m1 = learn(train, data(0, 6, 1), dev, groups);
    const m2 = learn(train, data(0, 6, 2), dev, groups);
    expect(m1.map((m) => m.weights)).toEqual(m2.map((m) => m.weights));
    expect(m1[0].knots).not.toEqual(m2[0].knots);
    for (const m of m1) {
      expect(m.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
      expect(predict(features(a, b), m).evidence).toBeLessThan(predict(features(a, a), m).evidence);
    }
  });
  it("agrees with physical removal for individual and blended scores", async () => {
    const corpus = new Map([
      ["a", red],
      ["b", blue],
      ["c", answers("#228B22")],
      ["d", answers("#FF0001")],
    ]);
    const groups = new Map([...corpus.keys()].map((k) => [k, "family"]));
    const models = names.map((name) => ({
      name,
      weights: featureNames.map(() => 1 / featureNames.length),
      knots: [-1, -0.5, -0.1],
    }));
    const all = await evaluate(corpus, corpus, groups, policy, thresholds, models, 2);
    const refs = new Map(corpus);
    refs.delete("a");
    const reduced = await evaluate(
      refs,
      new Map(refs).set("d", red),
      groups,
      policy,
      thresholds,
      models,
      2,
    );
    expect(all.baseline.find((x) => x.source === "a" && x.claim === "b")!.open).toBe(
      reduced.baseline.find((x) => x.source === "d" && x.claim === "b")!.full,
    );
    const row = all.positives.find((x) => x.source === "a")!;
    const get = (method: string) => row.scores[all.metrics.findIndex((m) => m.method === method)];
    expect(get("blend")).toBe(blend(get("limited"), get("triplet")));
    expect(get("veto")).toBe(veto(get("limited"), get("triplet")));
  });
  it("never upgrades a baseline with a veto", () => {
    for (let i = 0; i <= 100; i++)
      for (let j = 0; j <= 100; j++) {
        if (veto(i, j) > i || veto(i, j) > blend(i, j)) throw Error("veto promoted a score");
      }
  });
});
