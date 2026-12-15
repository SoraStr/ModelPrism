import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  parseColorResponse,
  groupSamplesByCell,
  type ProbeSample,
  type ReferenceLibraryData,
} from "../src/core/index.js";
import thresholds from "../public/data/thresholds.json";
import { independence, languageTest } from "../scripts/score-lab/round5/integrity.js";
import { aggregate, robustScores } from "../scripts/score-lab/round5/robust.js";
import {
  bank,
  likelihood,
  ratios,
  relativeUsage,
  mapped,
  anchors,
} from "../scripts/score-lab/round5/likelihood.js";
import { crossCheck, mixture, pooledCheck, splice } from "../scripts/score-lab/round5/mixture.js";
import { integrityStress } from "../scripts/score-lab/round5/panel.js";
import { auditCases } from "../scripts/score-lab/round5/cases.js";

function answer(i: number, raw_text = "#123456", lang = "en"): ProbeSample {
  const task_id = "t" + Math.floor(i / 3);
  return {
    task_id,
    lang,
    rep: (i % 3) + 1,
    trial_key: task_id + "|" + lang + "|" + i,
    format: "hex",
    raw_text,
    response_id: "id" + i,
    usage: { input_tokens: 44 + i },
    parsed: parseColorResponse(raw_text, "hex"),
  };
}
const samples = Array.from({ length: 30 }, (_, i) => answer(i));
const dual = [...samples, ...samples.map((r) => ({ ...r, lang: "zh" }))];

describe("round 5 evidence diagnostics", () => {
  it("merges only agreeing responses in a cell and preserves missing ID uncertainty", () => {
    const x = answer(0);
    const { stats, unique } = independence(
      [
        x,
        x,
        x,
        answer(1),
        { ...x, task_id: "another" },
        { ...x, response_id: null },
        { ...x, response_id: null },
        { ...x, explicit_reasoning: "other" },
      ],
      8,
      2,
    );
    expect(stats).toMatchObject({ clusters: 6, withId: 6, supported: 1, defer: true });
    expect(stats.kish).toBeCloseTo(64 / 14);
    expect(unique).toHaveLength(6);
    expect(independence([answer(0, "")], 1, 1).stats.kish).toBe(0);
  });
  it("illustrates the ID rewrite blind spot on naturally identical colors", () => {
    const [control, replayed, rewritten] = integrityStress(dual);
    expect(control.defer).toBe(false);
    expect(replayed).toMatchObject({ kish: 25, supported: 6, defer: true });
    expect(rewritten).toEqual(control);
  });
  it("conditions on task margins and counts evidence on both tails", () => {
    const subset = dual
      .filter((x) => x.task_id === "t0")
      .map((s) => (s.lang === "en" ? s : { ...s, explicit_reasoning: "trace" }));
    expect(languageTest(subset).p).toBeCloseTo(2 / 20);
    expect(languageTest(dual).p).toBeNull();
    expect(languageTest(subset.map((s) => ({ ...s, task_id: s.lang }))).informative).toBe(0);
  });
  it("reduces a single outlier, handles zero MAD and agrees on a constant", () => {
    const vals = [...Array(9).fill(0), 1];
    const a = aggregate(vals);
    expect(a).toMatchObject({ mean: 0.1, trim: 0, median: 0 });
    expect(a.huber).toBeCloseTo(0.0269 / 9, 5);
    expect(aggregate([...vals].reverse())).toEqual(a);
    expect(aggregate([3, 3, 3])).toEqual({ mean: 3, trim: 3, huber: 3, median: 3 });
    const cells = groupSamplesByCell(samples);
    expect(robustScores(cells, cells, false, thresholds)).toEqual({
      mean: 100,
      trim: 100,
      huber: 100,
      median: 100,
    });
  });
  it("removes the source both from density sums and alternative counts", () => {
    const rows = [
      [0.05, 0.2, 0.3, 0.9],
      [0.1, 0.1, 0.7, 0.9],
    ];
    const all = ratios(rows, 1),
      reduced = ratios(
        rows.map((r) => [r[0], r[2], r[3]]),
        0,
      );
    expect(all.open[1]).toBeNull();
    for (const [k, i] of [0, 2, 3].entries()) expect(all.open[i]).toBeCloseTo(reduced.full[k], 10);
    expect(all.open[0]).toBeCloseTo((Math.log(0.05 / 0.6) + Math.log(0.1 / 0.8)) / 2);
  });
  it("does not infer a zero token count from missing usage", () => {
    const x = answer(0);
    const probs = likelihood([bank([x]), bank([])], { ...x, usage: undefined });
    expect(probs.thinking).toEqual(probs.tokens);
    expect(probs.color[0]).toBeGreaterThan(probs.color[1]);
    expect(relativeUsage(samples)).toEqual(
      relativeUsage(
        samples.map((x) => ({ ...x, usage: { input_tokens: x.usage!.input_tokens! + 60 } })),
      ),
    );
  });
  it("uses ordered calibration knots and clips the tails", () => {
    const knots = anchors(Array.from({ length: 40 }, (_, i) => i));
    expect(knots.map((x) => mapped(x, knots))).toEqual([60, 80, 90]);
    expect(mapped(-100, knots)).toBe(0);
    expect(mapped(400, knots)).toBe(100);
    expect(() => anchors([1, 1, 1])).toThrow();
  });
  it("matches replacement slots by task, language and repetition", () => {
    const b = dual.map((s) => ({ ...s, trial_key: "other" })).reverse();
    const cut = splice(dual, b, "third");
    expect(cut.filter((x) => x.trial_key === "other")).toHaveLength(20);
    expect(
      splice(dual, b, "language").every((x) => (x.lang === "zh") === (x.trial_key === "other")),
    ).toBe(true);
    expect(() => splice(dual, b.slice(1), "third")).toThrow();
  });
  it("separates pure substitutions from language switching", () => {
    const data = dual.map((x) => ({
      task: x.task_id,
      lang: x.lang,
      density: x.lang === "en" ? [1, 0.00001] : [0.00001, 1],
    }));
    expect(mixture(data, 0)).toMatchObject({
      shareEn: 0,
      shareZh: 1,
      mixed: true,
      byLanguage: true,
    });
    expect(pooledCheck(data, 0).retained).toBe(true);
    expect(
      mixture(
        data.map((r) => ({ ...r, density: [0.00001, 1] })),
        0,
      ),
    ).toMatchObject({ best: 1, mixed: false });
    expect(crossCheck(data.slice(0, 30), 0)).toBeNull();
  });
  it("does not confirm a switch supported by only one half of the tasks", () => {
    const data = dual.map((s) => ({
      task: s.task_id,
      lang: s.lang,
      density: s.lang === "zh" && s.task_id === "t0" ? [1e-15, 1] : [1, 0.001],
    }));
    expect(mixture(data, 0).mixed).toBe(true);
    expect(crossCheck(data, 0)?.passes).toBe(false);
  });
  it("tracks rounds without exposing raw content or counting duplicates twice", () => {
    const folder = mkdtempSync(join(tmpdir(), "mp-diagnostics-"));
    try {
      const bytes = JSON.stringify({
        samples,
        stage1Samples: samples,
        confirmation: {
          mainSampleCount: 10,
          cellDiagnostics: [{ crossTrackCellEnergy: 0 }, { crossTrackCellEnergy: null }],
        },
      });
      for (const f of ["A", "B"]) writeFileSync(join(folder, f + ".json"), bytes);
      const result = auditCases(folder, { models: [] } as unknown as ReferenceLibraryData);
      expect(result.unique).toBe(1);
      expect(result.results[0].confirmation).toMatchObject({
        sameCount: false,
        comparable: false,
        shared: 1,
      });
      expect(result.results[0].combined?.clusters).toBe(30);
      expect(JSON.stringify(result)).not.toContain("#123456");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
