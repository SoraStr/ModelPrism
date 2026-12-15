import { describe, it, expect } from "vitest";
import {
  groupSamplesByCell,
  parseColorResponse,
  samplesToReferenceModel,
  verifyEndpoint,
  type ProbeSample,
  type ReferenceLibraryData,
} from "../src/core/index.js";
import thresholds from "../public/data/thresholds.json";
import { absolute } from "../scripts/score-lab/features.js";
import {
  ALL,
  FIXED,
  followups,
  names,
  queryScores,
  selectQuestions,
  strongestSibling,
  tasks,
} from "../scripts/score-lab/selection.js";
import { replayFold, shouldExtend, variants } from "../scripts/score-lab/family.js";
import { score } from "../scripts/score-lab/scoring.js";

function samples(color: (i: number, lang: string, rep: number) => string): ProbeSample[] {
  return tasks.flatMap((task, i) =>
    ["en", "zh"].flatMap((lang) =>
      [1, 2, 3].map((rep) => {
        const raw_text = color(i, lang, rep);
        return {
          task_id: task,
          lang,
          rep,
          trial_key: task + "|" + lang + "|" + rep,
          raw_text,
          format: "hex" as const,
          parsed: parseColorResponse(raw_text, "hex"),
        };
      }),
    ),
  );
}
const first = samples(() => "#000000");
const second = samples((i, _, r) => (i % 2 === 1 || r === 3 ? "#FFFFFF" : "#000000"));
const third = samples((i, lang) => (lang === "en" || i < 5 ? "#000000" : "#00FF00"));
const policy = { curve: Array.from({ length: 21 }, (_, i) => i * 5), strength: 1 };
const ref = [first, second, third].map((r) => groupSamplesByCell(r));
const ids = ["a", "b", "c"];
const lib: ReferenceLibraryData = {
  protocol: "rgb100",
  version: "test",
  generatedAt: "",
  modelCount: 3,
  models: [first, second, third].map((r, i) =>
    samplesToReferenceModel(r, { id: ids[i], isCustom: false }),
  ),
};

describe("Round 4 targeted follow-up", () => {
  it("enumerates every five-of-ten control with balanced inclusion", () => {
    expect(new Set(followups).size).toBe(252);
    expect(followups).toContain(FIXED);
    for (const task of tasks)
      expect(followups.filter((m) => names(m).includes(task))).toHaveLength(126);
  });
  it("selects from reference halves and sorts sparse evidence last", () => {
    const selected = selectQuestions(ref[0], ref[2]);
    expect(names(selected.targeted)).toEqual(tasks.slice(5));
    const sparse = { ...ref[2] };
    delete sparse[tasks[7] + "|zh"];
    expect(names(selectQuestions(ref[0], sparse).targeted)).not.toContain(tasks[7]);
    expect(selectQuestions(ref[2], ref[0])).toEqual(selected);
  });
  it("excludes the claim, unrelated models and withheld sources before routing", () => {
    const fam = ["a", "a", "a", "b"],
      pilot = [90, 88, 88, 99];
    expect(strongestSibling(fam, pilot, 0)).toBe(1);
    expect(strongestSibling(fam, pilot, 0, 1)).toBe(2);
    expect(strongestSibling(fam, pilot, 3)).toBe(-1);
  });
  it("does not consume answers or reasoning flags outside the chosen mask", () => {
    const before = queryScores(ref, second, thresholds);
    const edited = second.map((r) =>
      r.lang === "en" || names(FIXED).some((t) => t === r.task_id)
        ? r
        : {
            ...r,
            raw_text: "#BBEEDD",
            parsed: parseColorResponse("#BBEEDD", "hex"),
            explicit_reasoning: "unseen",
          },
    );
    const after = queryScores(ref, edited, thresholds);
    expect(after(0)).toEqual(before(0));
    expect(after(FIXED)).toEqual(before(FIXED));
    expect(after(ALL)).not.toEqual(before(ALL));
  });
  it("matches the full verifier on 30, 45 and 60 calls", async () => {
    const fast = queryScores(ref, second, thresholds);
    for (const mask of [0, FIXED, followups[123], ALL]) {
      const selected = second.filter(
        (r) => r.lang === "en" || names(mask).some((t) => t === r.task_id),
      );
      for (const [i, claimedModel] of ids.entries()) {
        const r = await verifyEndpoint({
          claimedModel,
          samples: selected,
          thresholds,
          library: lib,
          permutations: 0,
        });
        expect(fast(mask)[i]).toEqual(absolute(r));
      }
    }
  });
  it("agrees with physically removing the source for both routing and scoring", () => {
    const data = new Map(ids.map((id, i) => [id, [first, second, third][i]]));
    const groups = new Map(ids.map((id) => [id, "family"]));
    const run = replayFold(data, data, groups, policy, thresholds, 2);
    const trace = run.traces.find((r) => r.source === "a" && r.claim === "b")!;
    expect(trace.absent).toEqual("c");
    const pick = selectQuestions(ref[1], ref[2]).targeted;
    expect(trace.openSelected).toEqual(names(pick));
    const raw = queryScores(ref.slice(1), first, thresholds)(pick);
    const c = run.familyCases.find((x) => x.source === "a" && x.claim === "b")!;
    expect(c.open[variants.indexOf("targeted")]).toBe(score(raw[0], raw[1], policy).limited);
    expect(run.controls[followups.indexOf(FIXED)]).toEqual(
      Object.fromEntries(
        Object.entries(run.metrics.find((x) => x.method === "fixed")!).filter(
          ([k]) => k !== "method",
        ),
      ),
    );
  });
  it("only extends the specified high-scoring fallback", () => {
    expect(shouldExtend(0, 99)).toBe(false);
    expect(shouldExtend(-1, 79)).toBe(false);
    expect(shouldExtend(-1, 80)).toBe(true);
  });
});
