import { describe, expect, it } from "vitest";
import type { ProbeSample } from "../src/core/types.js";
import { sixDrawReferences } from "../scripts/score-lab/standard60/deployments.js";
import { tasks } from "../scripts/score-lab/selection.js";

function block(start: number, target: number) {
  const rows = tasks.flatMap((task_id) =>
    ["en", "zh"].flatMap((lang) =>
      [start, start + 1, start + 2].map((rep) => ({ task_id, lang, rep }) as ProbeSample),
    ),
  );
  return { fold: [start, 0, target].join("-"), refs: new Map([["m", rows]]), queries: new Map() };
}

describe("S2 depth control", () => {
  it("joins successive repetitions of the same deployment pair in either input order", () => {
    const windows = [block(4, 2), block(1, 1), block(4, 1), block(1, 2)];
    const groups = [...sixDrawReferences(windows)];
    expect(groups.map(({ pair }) => pair.map((w) => w.fold))).toEqual([
      ["1-0-2", "4-0-2"],
      ["1-0-1", "4-0-1"],
    ]);
    for (const { refs } of groups) {
      expect(refs.get("m")).toHaveLength(120);
      expect(new Set(refs.get("m")!.map((r) => r.rep))).toEqual(new Set([1, 2, 3, 4, 5, 6]));
    }
  });

  it("rejects a repeated first half even when the fold label claims a second half", () => {
    const first = block(1, 1);
    expect(() => [...sixDrawReferences([first, { ...first, fold: "4-0-1" }])]).toThrow(/disjoint/);
    expect(() => [...sixDrawReferences([first, block(1, 2)])]).toThrow();
  });
});
