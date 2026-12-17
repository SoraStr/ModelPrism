import { describe, expect, it } from "vitest";
import {
  groupSamplesByCell,
  parseColorResponse,
  samplesToReferenceModel,
  type ProbeSample,
} from "../src/core/index.js";
import { tasks } from "../scripts/score-lab/selection.js";
import { asWindow, catalog } from "../scripts/score-lab/round12/collect.js";
import { candidate, diagnostics } from "../scripts/score-lab/round13/candidate.js";

const probes = tasks.flatMap((task_id) =>
  ["en", "zh"].flatMap((lang) =>
    [1, 2, 3, 4, 5, 6].map((rep) => {
      const format = task_id.startsWith("hex") ? ("hex" as const) : ("rgb_triplet" as const);
      const raw_text =
        format === "hex" ? (rep <= 3 ? "#000000" : "#FFFFFF") : rep <= 3 ? "0,0,0" : "255,255,255";
      return {
        task_id,
        lang,
        format,
        rep,
        raw_text,
        parsed: parseColorResponse(raw_text, format),
        trial_key: [task_id, lang, rep].join("|"),
      };
    }),
  ),
) satisfies ProbeSample[];

describe("offline standard score challenge", () => {
  it("keeps split membership, order and each recorded color when renumbering held-out calls", () => {
    const split = probes.filter((s) => [1, 5, 6].includes(s.rep));
    const w = asWindow(split);
    expect(w.map((s) => s.raw_text)).toEqual(split.map((s) => s.raw_text));
    expect(w.slice(0, 3).map((s) => s.rep)).toEqual([1, 2, 3]);
    expect(split[1].rep).toBe(5);
    expect(() => asWindow([...split.slice(1), split[1]])).toThrow();
  });
  it("keeps a missing catalog cell out of the reconstructed comparison", () => {
    const a = samplesToReferenceModel(probes, { id: "vendor/first", isCustom: false });
    const b = samplesToReferenceModel(probes.slice(1), { id: "vendor/second", isCustom: false });
    const entries = catalog({
      models: [a, b],
      modelCount: 2,
      protocol: "rgb100",
      generatedAt: "",
      version: "test",
    });
    expect([...entries.keys()]).toEqual([a.id]);
    expect(entries.get(a.id)).toHaveLength(120);
  });
  it("uses disjoint draws for the exact agreement term and keeps the two sides symmetric", () => {
    const a = groupSamplesByCell(probes.filter((r) => r.rep <= 3));
    const b = groupSamplesByCell(probes.filter((r) => r.rep > 3));
    const c = groupSamplesByCell(probes.filter((r) => [1, 2, 4].includes(r.rep)));
    expect(diagnostics(a, b)).toEqual(diagnostics(b, a));
    expect(diagnostics(a, b)).toMatchObject({ paired: 20, hex: 14, exact: 1 });
    expect(diagnostics(c, c).exact).toBeCloseTo(1 / 3 - 5 / 9, 12);
    expect(diagnostics(c, c).fine).toBeCloseTo(0, 12);
    expect(candidate(diagnostics(a, a))).toBe(100);
    expect(candidate(diagnostics(a, b))).toBe(80);
    expect(candidate(diagnostics(a, {}))).toBe(79);
  });
});
