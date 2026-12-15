import { describe, expect, it } from "vitest";
import { groupSamplesByCell, parseColorResponse, type ProbeSample } from "../src/core/index.js";
import { compareScores, learnSpread, normalize, spread } from "../scripts/score-lab/adaptive.js";
import { atCoverage } from "../scripts/score-lab/analysis.js";
import { key } from "../scripts/score-lab/datasets.js";
import { partition, partitions } from "../scripts/score-lab/partition.js";
import type { Pair } from "../scripts/score-lab/features.js";

function sample(task: number, rep: number, raw_text = "#000000"): ProbeSample {
  return {
    task_id: "t" + task,
    trial_key: task + "-" + rep,
    lang: "en",
    format: "hex",
    rep,
    raw_text,
    parsed: parseColorResponse(raw_text, "hex"),
  };
}
const trend = { center: 0.5, baseline: 80, slope: -40 };
const policy = { curve: Array.from({ length: 21 }, (_, i) => 5 * i), strength: 1 };

describe("Round 3 reference spread", () => {
  it("weights cells equally, ignores singletons and is invariant to within-cell order", () => {
    const rows = [
      sample(0, 1),
      sample(0, 2, "#FF0000"),
      sample(1, 1),
      sample(1, 2),
      sample(1, 3),
      sample(2, 1),
    ];
    const expected = 100 / 115 / 2;
    expect(spread(groupSamplesByCell(rows))).toBeCloseTo(expected, 10);
    expect(spread(groupSamplesByCell(rows.reverse()))).toBeCloseTo(expected, 10);
    expect(spread(groupSamplesByCell([rows[0]]))).toBeNull();
  });
  it("isolates both query outcomes and alternative labels from the spread regression", () => {
    const pair = (source: string, raw: number, split: Pair["split"]): Pair => ({
      source,
      claim: source,
      raw,
      split,
      old: raw,
      rival: 0,
      absent: null,
      absentRival: 0,
      hard: false,
      start: 1,
      soft: 0,
      energy: 0,
      u: 0,
      hybrid: 0,
    });
    const data = [
      pair("a", 90, "fit"),
      pair("b", 70, "fit"),
      pair("a", 85, "cal"),
      pair("b", 75, "cal"),
    ];
    const ref = new Map([
      ["a", 0],
      ["b", 1],
    ]);
    const fit = learnSpread(data, ref);
    expect(fit).toMatchObject({ baseline: 80, scale: 0.5, slope: -10 });
    expect(
      learnSpread([...data, pair("unseen", 100, "quick"), { ...data[1], claim: "wrong" }], ref),
    ).toEqual(fit);
    expect(
      learnSpread(
        data,
        new Map([
          ["a", 1],
          ["b", 1],
        ]),
      ).slope,
    ).toBe(0);
  });
  it("bounds the correction and falls back on missing evidence", () => {
    expect(normalize(80, null, trend)).toBe(80);
    expect(normalize(80, 0, trend)).toBe(75);
    expect(normalize(80, 1, trend)).toBe(85);
    for (let x = 0; x <= 1; x += 0.1) {
      let last = -1;
      for (let raw = 0; raw <= 100; raw++) {
        const next = normalize(raw, x, trend);
        if (next < last || Math.abs(next - raw) > 5 || next < 0 || next > 100)
          throw Error(JSON.stringify({ raw, x, next }));
        last = next;
      }
    }
  });
  it("covers all 20 directed partitions without moving observations between tasks", () => {
    const rows = Array.from({ length: 60 }, (_, i) => sample(i % 10, 1 + Math.floor(i / 10)));
    expect(new Set(partitions.map((p) => p.join(""))).size).toBe(20);
    for (const picks of partitions) {
      const { ref, query } = partition(rows, picks, 30);
      expect(ref.length).toBe(30);
      const keys = new Set(ref.map(key));
      expect(query.some((r) => keys.has(key(r)))).toBe(false);
      expect([...new Set(ref.map((r) => r.rep))]).toEqual(picks);
    }
    expect(() => partition([...rows.slice(1), rows[1]], partitions[0], 30)).toThrow();
  });
  it("gives every positive or negative at the boundary the same fractional weight", () => {
    const positives = [80, 75, 75, 75, 50];
    const { cut, fraction, count } = atCoverage(positives, 2);
    expect(cut).toBe(75);
    expect(fraction).toBeCloseTo(1 / 3);
    expect(count(positives)).toBe(2);
    expect(count([85, 75, 75, 70])).toBeCloseTo(1 + 2 / 3);
    expect(() => atCoverage(positives, 6)).toThrow();
  });
  it("reproduces explicit source removal for all methods and protects the conservative ceiling", () => {
    const candidates = [
      { id: "source", raw: 97, spread: 0, background: 30 },
      { id: "claim", raw: 91, spread: 0.45, background: 55 },
      { id: "third", raw: 80, spread: 0.72, background: 45 },
    ];
    const run = compareScores(candidates, "source", trend, policy, 40);
    const reduced = compareScores(candidates.slice(1), "absent", trend, policy, 40);
    expect(run[1].open).toEqual(reduced[0].full);
    expect(run[1].full.raw).toEqual(run[1].open.raw);
    expect(run[1].full.limited).toBeLessThan(run[1].open.limited);
    for (const r of run)
      for (const scores of [r.full, r.open]) {
        expect(scores.conservative).toBeLessThanOrEqual(scores.limited);
        expect(scores.conservative).toBeLessThanOrEqual(scores.combined);
      }
  });
});
