import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { archives, display } from "../scripts/score-lab/archive.js";
import { identityPanel, masked, windowOf, key } from "../scripts/score-lab/datasets.js";
import { evaluate } from "../scripts/score-lab/evaluate.js";
import { absolute, type Pair, type Split } from "../scripts/score-lab/features.js";
import { calibrate, fitCurve, score } from "../scripts/score-lab/scoring.js";
import type { ProbeSample, VerificationReport } from "../src/core/types.js";

const sample = (i: number): ProbeSample => ({
  trial_key: "sensitive",
  raw_text: "#123456",
  format: "hex",
  task_id: "t" + (i % 10),
  rep: Math.floor(i / 10) + 1,
  lang: "en",
  response_id: "opaque",
  reported_model: "source",
  claimed_model: "source",
  target_id: "source",
  provider: "source",
  parsed: { status: "empty" } as ProbeSample["parsed"],
});

function row(split: Split, positive: boolean, raw: number): Pair {
  return {
    split,
    source: "x",
    claim: positive ? "x" : "y",
    raw,
    old: raw,
    hard: !positive,
    absent: positive ? null : raw + 1,
    rival: 88,
    absentRival: 0,
    start: 1,
    u: 0,
    energy: 0,
    hybrid: 0,
    soft: 0,
  };
}

const dev = [
  row("fit", true, 75),
  row("fit", false, 80),
  row("cal", true, 90),
  row("cal", false, 80),
];

describe("offline main score lab", () => {
  it("evaluates each GPT identity once and never mixes routes within a query", () => {
    const id = "openai/gpt-6.1-terra";
    const solo = "openai/gpt-6-luna";
    const raw = new Map([[id + "-pro", [sample(0)]], [id, [sample(1)]], [solo + "-pro", [sample(2)]]]);
    for (const tier of ["base", "pro"] as const) {
      const panel = identityPanel(raw, [...raw.keys()], tier);
      expect([...panel.keys()]).toEqual([id, solo]);
      expect(panel.get(id)).toBe(raw.get(tier === "base" ? id : id + "-pro"));
      expect(panel.get(solo)).toBe(raw.get(solo + "-pro"));
    }
  });

  it("separates repetitions before pairing and rejects duplicated slots", () => {
    const rows = Array.from({ length: 60 }, (_, i) => sample(i));
    const corpus = new Map([["x", rows]]);
    const ref = new Set(windowOf(corpus, "x", 1, 30).map(key));
    expect(windowOf(corpus, "x", 4, 30).some((s) => ref.has(key(s)))).toBe(false);
    rows[1] = rows[0];
    expect(() => windowOf(corpus, "x", 1, 30)).toThrow(/Duplicate/);
  });

  it("reparses colors and masks the label before scoring", () => {
    const result = masked(sample(0));
    expect(result.parsed.rgb).toEqual([18, 52, 86]);
    expect(JSON.stringify(result)).not.toMatch(/opaque|sensitive|source/);
  });

  it("keeps the absolute anchor separate from the verdict and channel adjustments", () => {
    const report = {
      claimedModelResolved: {},
      matchScore: 65,
      scoreBreakdown: { primaryColorScore: 70, hybridColorScore: 60, baseColorScore: 75 },
    } as VerificationReport;
    expect(absolute(report)).toBe(67);
    expect(absolute({ ...report, claimedModelResolved: null })).toBeNull();
    expect(absolute({ ...report, insufficientData: true })).toBeNull();
  });

  it("never fits on test pairs and pools nonmonotone bins", () => {
    const policy = calibrate(dev);
    expect(calibrate([...dev, row("standard", true, 0), row("quick", false, 100)])).toEqual(policy);
    expect(() => fitCurve(dev)).toThrow();
    expect(policy.curve).toEqual([...policy.curve].sort((a, b) => a - b));
    expect(policy.curve[15]).toBe(policy.curve[16]);
  });

  it("limits competition to counterevidence, including when the true source disappears", () => {
    const policy = { ...calibrate(dev), strength: 1 };
    for (let raw = 0; raw <= 100; raw++) {
      const noRival = score(raw, 0, policy).limited;
      let prev = noRival;
      for (let rival = 0; rival <= 100; rival++) {
        const s = score(raw, rival, policy).limited;
        if (
          s > prev ||
          s < noRival - 10 ||
          s < 0 ||
          s > 100 ||
          (raw < 90 && s >= 90) ||
          (raw >= 60 && s < 60)
        )
          throw Error(JSON.stringify({ raw, rival, s, prev }));
        prev = s;
      }
    }
  });

  it("measures open errors against the original hard pairs without adding positives", () => {
    const metrics = evaluate(
      [
        row("quick", true, 85),
        row("quick", false, 89),
        row("standard", true, 91),
        row("standard", false, 45),
      ],
      calibrate(dev),
    );
    expect(metrics.find((m) => m.split === "quick" && m.method === "current")).toMatchObject({
      same: 1,
      wrong: 1,
      nearest: 1,
      same90: 0,
      wrong90: 0,
      open90: 1,
      openNearest90: 1,
      matchedCut: 85,
      matchedSame: 1,
      matchedWrong: 1,
      matchedOpen: 1,
    });
  });

  it("does not turn missing data or contradictory evidence into a numeric score", () => {
    expect(display(null).shown).toBeNull();
    expect(display(96, "bimodal_evasion_detected").shown).toBeNull();
    expect(display(94, "inconclusive_drift").shown).toBeNull();
    expect(display(87, "confirmed_unimodal", false).state).toBe("unlinked_check");
    expect(display(87, "confirmed_unimodal").shown).toBe(87);
  });

  it("deduplicates archives, separates site results and omits unrelated files", () => {
    const root = mkdtempSync(join(tmpdir(), "score-lab-"));
    try {
      const run = { report: { queryStats: {} }, samples: [sample(0)] };
      const data = JSON.stringify({ outcomes: [{ standardResult: run, stealthResult: run }] });
      for (const name of ["hueprint_a.json", "hueprint_b.json", "other.json"])
        writeFileSync(join(root, name), data);
      writeFileSync(join(root, "hueprint_c.json"), "{");
      const { cases, inventory } = archives(root);
      expect(cases.map((c) => c.id)).toEqual(["H01.1", "H01.1s"]);
      expect(inventory).toMatchObject({ files: 3, duplicates: ["H02"], skipped: ["H03"] });
      expect(JSON.stringify(inventory)).not.toContain("sensitive");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
