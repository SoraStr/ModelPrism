import { describe, expect, it } from "vitest";
import { parseColorResponse, type ProbeSample } from "../src/core/index.js";
import thresholds from "../public/data/thresholds.json";
import {
  fitTask,
  posterior,
  predictive,
  windowMeans,
  type Prior,
} from "../scripts/score-lab/round6/bayes.js";
import {
  calibrateSets,
  evaluate,
  methods,
  predict,
  splitSources,
  type Candidate,
  type Trial,
} from "../scripts/score-lab/round6/conformal.js";
import { buildTrials } from "../scripts/score-lab/round6/panel.js";

const prior: Prior = { center: [0, 0, 0], family: 2, model: 2, deployment: 3, noise: 1 };
const candidate = (id: string, value: number): Candidate => ({
  id,
  group: id[0],
  display: value,
  evidence: {
    raw: value,
    separate: value,
    family: value,
    channel: value,
    margin: value,
    veto: value,
  },
});
const trial = (id: string): Trial => ({
  source: id,
  group: id[0],
  full: [candidate(id, 95), candidate("z", 32)],
  open: [candidate("z", 60)],
});
const sample = (i: number, hex: string): ProbeSample => ({
  trial_key: "t" + i,
  task_id: "task" + Math.floor(i / 3),
  lang: "en",
  rep: (i % 3) + 1,
  format: "hex",
  raw_text: hex,
  parsed: parseColorResponse(hex, "hex"),
});
const obs = { center: [10, 0, 0] as [number, number, number], n: 1 };

describe("Hierarchical RGB predictions", () => {
  it("integrates family uncertainty once and reduces to a single prior for singletons", () => {
    const single = posterior(prior, obs, [], "channel");
    expect(single.center[0]).toBeCloseTo(5);
    expect(single.variance).toBeCloseTo(2);
    const sibling = posterior(prior, obs, [{ center: [100, 0, 0], n: 3 }], "channel");
    expect(sibling.center[0]).toBeGreaterThan(single.center[0]);
    expect(sibling.variance).toBeLessThan(single.variance);
    expect(posterior(prior, obs, [obs], "separate")).toEqual(posterior(prior, obs, [], "separate"));
  });
  it("keeps the deployment component when a single deployment yields many repetitions", () => {
    const dense = { ...obs, n: 100000 };
    expect(posterior(prior, dense, [], "channel").variance).toBeGreaterThan(1);
    expect(posterior(prior, dense, [], "family").variance).toBeLessThan(0.001);
  });
  it("separates between-provider variation from identical repeated colours", () => {
    const rows = ["a", "b", "c"].flatMap((id) =>
      ["one", "two"].flatMap((provider, i) =>
        [0, 1, 2].map((k) => ({
          ...sample(k, i ? "#888888" : "#777777"),
          claimed_model: id,
          provider,
        })),
      ),
    );
    const p = fitTask(
      rows,
      new Map([
        ["a", "1"],
        ["b", "1"],
        ["c", "2"],
      ]),
    );
    expect(p.noise).toBe(1);
    expect(p.deployment).toBeGreaterThan(1);
    expect(p.model).toBeGreaterThan(0);
    expect(p.family).toBeGreaterThanOrEqual(0);
    expect(() => fitTask(rows, new Map())).toThrow();
  });
  it("uses shared task-language cells only", () => {
    const win = windowMeans(Array.from({ length: 12 }, (_, i) => sample(i, "#112233")));
    const priors = new Map([...win.keys()].map((k) => [k.split("|")[0], prior]));
    const evidence = predictive(win, win, [], priors, "channel");
    const extra = new Map(win).set("task0|zh", obs);
    expect(predictive(extra, win, [], priors, "channel")).toBeCloseTo(evidence);
    expect(() => predictive(new Map(), win, [], priors, "family")).toThrow();
  });
  it("removes source before pooling peers, ranking, and applying the competition penalty", async () => {
    const all = new Map(
      ["a", "b", "c", "d"].map((id, j) => [
        id,
        Array.from({ length: 30 }, (_, i) =>
          sample(i, ["#113355", "#133456", "#aa1133", "#55cc11"][j]),
        ),
      ]),
    );
    const family = new Map([...all.keys()].map((id) => [id, "f"]));
    const priors = new Map(Array.from({ length: 10 }, (_, i) => ["task" + i, prior]));
    const policy = { curve: Array.from({ length: 21 }, (_, i) => 5 * i), strength: 1 };
    const q = new Map([["a", all.get("a")!]]);
    const [orig] = await buildTrials(all, q, family, priors, thresholds, policy);
    const removed = new Map(all);
    removed.delete("a");
    const [physical] = await buildTrials(removed, q, family, priors, thresholds, policy);
    expect(orig.open).toEqual(physical.full);
    for (const c of [...orig.open, ...orig.full]) {
      expect(c.evidence.veto).toBeLessThanOrEqual(c.evidence.raw);
      expect(c.evidence.margin).toBeLessThanOrEqual(c.evidence.raw);
      for (const k of methods) expect(Number.isFinite(c.evidence[k])).toBe(true);
    }
  });
});

describe("Candidate sets and publication gates", () => {
  const cal = { correct: Array(9).fill(70), absentMax: Array(9).fill(80) };
  it("counts ties conservatively and handles the 1/(n+1) resolution limit", () => {
    const r = predict([candidate("a", 70), candidate("b", 69)], "raw", cal, 0.1);
    expect(r.members.map((c) => c.id)).toEqual(["a"]);
    expect(r.openP).toBe(1);
    expect(r.guarded).toBeNull();
    expect(predict([candidate("a", 80)], "raw", cal, 0.1).guarded).toBeNull();
    expect(predict([candidate("a", 81)], "raw", cal, 0.1).guarded?.id).toBe("a");
    expect(predict([candidate("a", 81)], "raw", cal, 0.05).guarded).toBeNull();
  });
  it("withholds multi-candidate or empty sets even if the highest score clears the absence test", () => {
    const r = predict([candidate("a", 97), candidate("b", 93)], "raw", cal, 0.1);
    expect(r.openP).toBe(0.1);
    expect(r.guarded).toBeNull();
    expect(predict([candidate("a", 50)], "raw", cal, 0.1).single).toBeNull();
  });
  it("uses a single maximum per absent source, including when the old claim is present in other trials", () => {
    const t = trial("a");
    t.open.push(candidate("c", 81));
    expect(calibrateSets([t], "raw")).toEqual({ correct: [95], absentMax: [81] });
    expect(() => calibrateSets([t, t], "raw")).toThrow();
    expect(() => calibrateSets([{ ...t, open: t.full }], "raw")).toThrow();
  });
  it("keeps entire families on one side and is deterministic under input permutation", () => {
    const batch = ["a1", "a2", "a3", "b1", "c1", "c2"].map(trial);
    const [x, y] = splitSources(batch, true);
    expect(x.every((t) => y.every((u) => u.group !== t.group))).toBe(true);
    expect(splitSources(batch, false)).toEqual(splitSources([...batch].reverse(), false));
    expect(x.length + y.length).toBe(batch.length);
  });
  it("separates withheld same-label scores from retained false high scores", () => {
    const t = trial("a");
    t.full.push(candidate("other", 94));
    t.open = [candidate("other", 96)];
    const r = evaluate(t, "raw", cal, 0.1);
    expect(r.counts).toMatchObject({
      multi: 1,
      allSame90: 1,
      guardSame90: 0,
      guardHeld90: 1,
      allWrong90: 1,
      guardWrong90: 0,
      guardAbsent90: 1,
    });
    expect(t.full[0].display).toBe(95);
  });
});
