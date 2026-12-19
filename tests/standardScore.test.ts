import { describe, expect, it } from "vitest";
import {
  applySignatureCheckToReport,
  DEFAULT_STANDARD_SCORE_POLICY,
  groupSamplesByCell,
  parseColorResponse,
  samplesToReferenceModel,
  verifyEndpoint,
  type ProbeSample,
  type ThinkingSignatureCheckResult,
} from "../src/core/index.js";
import { standardFixture as fixture } from "./fixtures/standardScore.js";
import { diagnostics } from "../scripts/score-lab/round13/candidate.js";
import { crossCellContrast } from "../scripts/score-lab/round15/candidate.js";
import { boundedSupport } from "../scripts/score-lab/round14/candidate.js";
import {
  crossCellPairExactMoment,
  orthogonalDiagnostics,
  scoreOrthogonal,
  withinCellExactMoment,
} from "../scripts/score-lab/round16/candidate.js";
import {
  crossPairConsistencyExactMoment,
  diagnose as diagnoseV11,
  scoreCandidate as scoreV11,
  withinCellDispersionExactMoment,
} from "../scripts/score-lab/round22/candidate.js";
import {
  diagnose as diagnoseV12,
  scoreCandidate as scoreV12,
} from "../scripts/score-lab/round28/candidate.js";
import {
  diagnose as diagnoseV14,
  scoreCandidate as scoreV14,
} from "../scripts/score-lab/round30/candidate.js";
import {
  diagnose as diagnoseV15,
  verifyProdFullParity as verifyV15Parity,
} from "../scripts/score-lab/round31/candidate.js";
import {
  diagnose as diagnoseV16,
  verifyProdFullParity as verifyV16Parity,
} from "../scripts/score-lab/round32/candidate.js";
import {
  diagnose as diagnoseV13,
  scoreCandidate as scoreV13,
} from "../scripts/score-lab/round29/candidate.js";
import {
  exactBigRatioToDouble,
  isStandard60,
  standardScoreDeduction,
  standardScoreEvidence,
} from "../src/core/standardScore.js";
import { tasks } from "../scripts/score-lab/selection.js";
import thresholds from "../public/data/thresholds.json";
import prompts from "../public/data/prompts.json";

describe("standard endpoint score", () => {
  it("uses the configured policy by default and keeps an explicit legacy override", async () => {
    const { standardScorePolicy, ...rawOptions } = fixture();
    const options = { ...rawOptions, standardScoreSeed: 42 };
    const main = await verifyEndpoint(options);
    const explicit = await verifyEndpoint({
      ...options,
      standardScorePolicy: DEFAULT_STANDARD_SCORE_POLICY,
    });
    const old = await verifyEndpoint({ ...options, standardScorePolicy: "legacy" });
    expect(main).toEqual(explicit);
    expect(old.scoreBreakdown?.standardScore).toBeUndefined();
    if (
      [
        "standard60-v5",
        "standard60-v6",
        "standard60-v7",
        "standard60-v8",
        "standard60-v9",
        "standard60-v10",
        "standard60-v11",
        "standard60-v12",
        "standard60-v13",
        "standard60-v14",
        "standard60-v15",
        "standard60-v16",
      ].includes(DEFAULT_STANDARD_SCORE_POLICY)
    ) {
      // Self-identity: identical query and reference must never incur a color deduction.
      expect(main.scoreBreakdown?.standardScore?.version).toBe(DEFAULT_STANDARD_SCORE_POLICY);
      expect(main.matchScore).toBe(old.matchScore);
    } else if (DEFAULT_STANDARD_SCORE_POLICY !== "legacy") {
      expect(main.scoreBreakdown?.standardScore?.version).toBe(DEFAULT_STANDARD_SCORE_POLICY);
      expect(main.matchScore).toBeLessThan(old.matchScore);
    } else {
      expect(main).toEqual(old);
    }
  });

  it("checks the bilingual canonical grid, tolerating missing calls but not duplicates", () => {
    const { samples } = fixture();
    expect(Object.keys(prompts.standard.tasks).sort()).toEqual([...tasks]);
    expect(isStandard60(samples, 60)).toBe(true);
    expect(isStandard60(samples.slice(2), 60)).toBe(true);
    expect(isStandard60(samples, 61)).toBe(false);
    expect(isStandard60([...samples.slice(1), samples[1]], 60)).toBe(false);
    for (const replacement of [
      { lang: "ru" },
      { task_id: "imp_other" },
      { rep: 4 },
      { temperature: 0 },
      { camouflage_variant: "paraphrase:p1" },
      { format: "rgb_triplet" as const },
    ]) {
      expect(isStandard60([{ ...samples[0], ...replacement }, ...samples.slice(1)], 60)).toBe(false);
    }
    expect(
      isStandard60(
        samples.filter((s) => s.lang === "en"),
        60,
      ),
    ).toBe(false);
  });

  it("pairs cells with sufficient samples, weighting each cell equally", () => {
    const black = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const white = groupSamplesByCell(fixture([255, 255, 255]).samples);
    expect(standardScoreEvidence(black, black).ceiling).toBe(100);
    expect(standardScoreEvidence(black, white).ceiling).toBe(80);
    for (const [n, limit] of [
      [0, 79],
      [11, 79],
      [12, 84],
      [15, 84],
      [16, 100],
      [20, 100],
    ]) {
      const subset = Object.fromEntries(Object.entries(black).slice(0, n));
      expect(standardScoreEvidence(black, subset)).toMatchObject({
        pairedCells: n,
        ceiling: limit,
      });
    }
    const key = Object.keys(white)[0];
    const one = standardScoreEvidence(black, { ...black, [key]: white[key] });
    const repeated = { ...white[key], rgb_arr: [...white[key].rgb_arr, ...white[key].rgb_arr] };
    expect(one.meanExcess).toBeCloseTo((0.8 - Math.exp(-30000 / 4050)) / 20, 12);
    expect(standardScoreEvidence(black, { ...black, [key]: repeated }).meanExcess).toBeCloseTo(
      one.meanExcess,
      12,
    );
    const single = { ...white[key], rgb_arr: white[key].rgb_arr.slice(0, 1) };
    expect(standardScoreEvidence(black, { ...black, [key]: single }).pairedCells).toBe(19);
  });

  it("leaves the verdict, base and ranking intact and preserves the ceiling after signature checks", async () => {
    const opts = fixture();
    const a = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
    const b = await verifyEndpoint(opts);
    expect(a.verdict).toBe("match");
    expect(b.verdict).toBe(a.verdict);
    expect(b.scoreBreakdown?.baseColorScore).toBe(a.scoreBreakdown?.baseColorScore);
    expect(b.topCandidates).toEqual(a.topCandidates);
    expect(b.attributionGate).toEqual(a.attributionGate);
    expect(a.matchScore).toBeGreaterThan(b.matchScore);
    expect(b.matchScore).toBe(80);
    expect(b.headline).toContain("80");
    expect(b.scoreBreakdown?.effectiveCap).toBe(80);
    expect(b.scoreBreakdown?.adjustments.filter((a) => a.code === "standard60_color")).toHaveLength(1);
    const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const checked = applySignatureCheckToReport(b, sig);
    expect(checked.matchScore).toBe(80);
    expect(checked).toEqual(applySignatureCheckToReport(checked, sig));
    expect(checked).toEqual(await verifyEndpoint({ ...opts, signatureCheck: sig }));
    const conflict = await verifyEndpoint({
      ...opts,
      samples: opts.samples.map((s) => ({ ...s, reported_model: "other/id" })),
    });
    expect(conflict.matchScore).toBe(70);
    expect(conflict.scoreBreakdown?.channelPenaltyApplied).toBe(10);
  });

  it("avoids a near-perfect score from eight overlapping cells", async () => {
    const opts = fixture([0, 0, 0]);
    const ref = opts.library.models[0];
    ref.cells = Object.fromEntries(Object.entries(ref.cells).slice(0, 8));
    ref.cellCount = 8;
    const r = await verifyEndpoint({ ...opts, locale: "zh-CN" });
    expect(r.verdict).toBe("match");
    expect(r.scoreBreakdown?.standardScore).toMatchObject({ reason: "coverage", pairedCells: 8 });
    expect(r.matchScore).toBe(79);
    expect(r.scoreBreakdown?.adjustments.at(-1)?.label).toContain("8/20");
  });

  it.each(["standard60-v3", "standard60-v4"] as const)(
    "reproduces %s and caps the loss at four for a dense reference",
    (policy) => {
      const panels = [
        [0, 0, 255],
        [255, 0, 255],
        [255, 255, 255],
        [0, 0, 0, 255, 255, 255],
      ].map((colors) => groupSamplesByCell(fixture(colors).samples));
      let cases = 0;
      for (const q of panels)
        for (const ref of panels)
          for (const n of [8, 12, 15, 16, 20]) {
            const r = Object.fromEntries(Object.entries(ref).slice(0, n));
            const e = standardScoreEvidence(q, r, policy);
            const local = diagnostics(q, r);
            const d = policy === "standard60-v4" ? crossCellContrast(q, r, local) : local;
            for (const channel of [0, 5, 10, 15])
              for (let before = 75 - channel; before <= 100 - channel; before++) {
                const capped = Math.min(before, e.ceiling - channel);
                const after = capped - standardScoreDeduction(capped, channel, e);
                if (
                  after !== boundedSupport(before, channel, d) ||
                  after > before ||
                  (n >= 16 && before - after > 4)
                )
                  throw Error("score invariant");
                cases++;
              }
          }
      expect(cases).toBe(8320);
    },
  );
  it("counts repeated frequency shifts across distinct cells, including signed cancellation", () => {
    const q = groupSamplesByCell(fixture().samples);
    const r = groupSamplesByCell(fixture().samples);
    for (const key of Object.keys(q)) {
      q[key].rgb_arr = [
        [0, 0, 0],
        [0, 0, 0],
        [1, 0, 0],
      ];
      r[key].rgb_arr = [
        [0, 0, 0],
        [1, 0, 0],
        [1, 0, 0],
      ];
    }
    expect(standardScoreEvidence(q, r, "standard60-v3")).toMatchObject({ target: 100 });
    expect(standardScoreEvidence(q, r, "standard60-v4")).toMatchObject({
      target: 80,
      reason: "exact",
    });
    for (const key of Object.keys(q).filter((k) => k.endsWith("|zh"))) {
      [q[key], r[key]] = [r[key], q[key]];
    }
    expect(standardScoreEvidence(q, r, "standard60-v4")).toMatchObject({ target: 100 });
    expect(standardScoreEvidence(q, q, "standard60-v4")).toMatchObject({ target: 100 });
  });

  it.each(["standard60-v3", "standard60-v4"] as const)(
    "keeps %s deductions bounded, visible and stable when a signature is rechecked",
    async (policy) => {
      const opts = { ...fixture(), standardScorePolicy: policy };
      const legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
      const next = await verifyEndpoint(opts);
      const loss = legacy.matchScore - next.matchScore;
      expect(loss).toBeGreaterThan(0);
      expect(loss).toBeLessThanOrEqual(4);
      expect(next.scoreBreakdown?.standardScore?.version).toBe(policy);
      const arithmetic = next.scoreBreakdown!.adjustments.reduce(
        (s, a) => Math.min(a.cap ?? Infinity, s + a.delta),
        next.scoreBreakdown!.baseColorScore,
      );
      expect(arithmetic).toBe(next.matchScore);
      expect(next.scoreBreakdown?.adjustments).toContainEqual(
        expect.objectContaining({ code: "standard60_agreement", delta: -loss }),
      );
      expect(next.headline).toContain(String(next.matchScore));
      expect(next.attributionGate).toEqual(legacy.attributionGate);
      const conflict = await verifyEndpoint({
        ...opts,
        samples: opts.samples.map((s) => ({ ...s, reported_model: "other/id" })),
      });
      expect(conflict.scoreBreakdown?.channelPenaltyApplied).toBe(10);
      const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
      const checked = applySignatureCheckToReport(next, sig);
      expect(checked).toEqual(await verifyEndpoint({ ...opts, signatureCheck: sig }));
      expect(checked).toEqual(applySignatureCheckToReport(checked, sig));
      expect(
        checked.scoreBreakdown?.adjustments.filter((a) => a.code === "standard60_agreement"),
      ).toHaveLength(1);
    },
  );

  it.each([
    "standard60-v3",
    "standard60-v4",
    "standard60-v5",
    "standard60-v6",
    "standard60-v7",
    "standard60-v8",
    "standard60-v9",
    "standard60-v10",
    "standard60-v11",
    "standard60-v12",
    "standard60-v13",
    "standard60-v14",
    "standard60-v15",
  ] as const)(
    "%s cannot relax the coverage ceiling or offset channel penalties on sparse references",
    async (policy) => {
      for (const [n, ceiling] of [
        [8, 79],
        [11, 79],
        [12, 84],
        [15, 84],
      ]) {
        const f = fixture([0, 0, 0]);
        const ref = f.library.models[0];
        ref.cells = Object.fromEntries(Object.entries(ref.cells).slice(0, n));
        ref.cellCount = n;
        const opts = {
          ...f,
          standardScorePolicy: policy,
          locale: "zh-CN" as const,
          samples: f.samples.map((s) => ({ ...s, reported_model: "other/id" })),
        };
        const result = await verifyEndpoint(opts);
        expect(result.verdict).toBe("match");
        expect(result.matchScore).toBe(ceiling - 10);
        expect(result.headline).toContain(n + "/20");
        expect(result.scoreBreakdown?.effectiveCap).toBe(ceiling);
        const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
        const signed = applySignatureCheckToReport(result, sig);
        expect(signed).toEqual(await verifyEndpoint({ ...opts, signatureCheck: sig }));
        expect(signed.headline).toBe(result.headline);
        expect(signed.matchScore).toBe(result.matchScore);
      }
    },
  );

  it.each([
    "standard60-v3",
    "standard60-v4",
    "standard60-v5",
    "standard60-v6",
    "standard60-v7",
    "standard60-v8",
    "standard60-v9",
    "standard60-v10",
    "standard60-v11",
    "standard60-v12",
    "standard60-v13",
    "standard60-v14",
    "standard60-v15",
  ] as const)(
    "%s leaves blind, self audit, stage two, quick or camouflaged reports unchanged",
    async (policy) => {
      const opts = { ...fixture(), standardScorePolicy: policy };
      for (const patch of [
        { claimedModel: "" },
        { scoringMode: "subagent_self_audit" as const },
        { stage: "stage2" as const },
        { samples: opts.samples.filter((s) => s.lang === "en"), plannedCalls: 30 },
        { samples: opts.samples.map((s) => ({ ...s, camouflage_variant: "multiturn:ts" })) },
      ]) {
        const result = await verifyEndpoint({ ...opts, ...patch });
        expect(result).toEqual(
          await verifyEndpoint({ ...opts, ...patch, standardScorePolicy: "legacy" }),
        );
        expect(result.scoreBreakdown?.standardScore).toBeUndefined();
      }
    },
  );

  it("matches brute-force permutation mean (=0) and variance for standard60-v5 exact moments", () => {
    type RGB = readonly [number, number, number];
    const allParts = (pts: RGB[], n: number) => {
      const out: Array<{ x: RGB[]; y: RGB[] }> = [];
      const go = (start: number, chosen: number[]) => {
        if (chosen.length === n) {
          const set = new Set(chosen);
          out.push({ x: pts.filter((_, i) => set.has(i)), y: pts.filter((_, i) => !set.has(i)) });
          return;
        }
        for (let i = start; i < pts.length; i++) go(i + 1, [...chosen, i]);
      };
      go(0, []);
      return out;
    };
    const x1: RGB[] = [
      [0, 0, 0],
      [10, 20, 30],
      [50, 10, 90],
    ];
    const y1: RGB[] = [
      [5, 5, 5],
      [10, 20, 30],
      [80, 40, 10],
      [20, 80, 10],
    ];
    const w = withinCellExactMoment(x1, y1)!;
    const p1 = allParts([...x1, ...y1], x1.length);
    const uVals = p1.map((p) => withinCellExactMoment(p.x, p.y)!.u);
    const uMean = uVals.reduce((s, v) => s + v, 0) / uVals.length;
    const uVar = uVals.reduce((s, v) => s + (v - uMean) ** 2, 0) / uVals.length;
    expect(Math.abs(uMean)).toBeLessThan(1e-12);
    expect(w.variance).toBeCloseTo(uVar, 12);

    const x2: RGB[] = [
      [1, 2, 3],
      [10, 20, 30],
    ];
    const y2: RGB[] = [
      [5, 5, 5],
      [50, 50, 50],
      [90, 10, 10],
    ];
    const c = crossCellPairExactMoment(x1.slice(0, 2), y1.slice(0, 3), x2, y2)!;
    const pA = allParts([...x1.slice(0, 2), ...y1.slice(0, 3)], 2);
    const pB = allParts([...x2, ...y2], 2);
    const dVals: number[] = [];
    for (const a of pA)
      for (const b of pB) dVals.push(crossCellPairExactMoment(a.x, a.y, b.x, b.y)!.dot);
    const dMean = dVals.reduce((s, v) => s + v, 0) / dVals.length;
    const dVar = dVals.reduce((s, v) => s + (v - dMean) ** 2, 0) / dVals.length;
    expect(Math.abs(dMean)).toBeLessThan(1e-12);
    expect(c.variance).toBeCloseTo(dVar, 12);
  });

  it("reproduces standard60-v5, never penalizes identical high-entropy sets, and detects shifted matches", async () => {
    const panels = [
      [0, 0, 255],
      [0, 255, 255],
      [255, 255, 255],
      [0, 0, 0, 255, 255, 255],
    ].map((colors) => groupSamplesByCell(fixture(colors).samples));
    // Self-identity: every panel compared against itself must produce normZ = 0 and 0 deduction.
    for (const p of panels) {
      const ev = standardScoreEvidence(p, p, "standard60-v5");
      expect(ev.version).toBe("standard60-v5");
      if (ev.version === "standard60-v5") {
        expect(ev.normZ).toBe(0);
        expect(ev.withinZ).toBeLessThanOrEqual(0);
        expect(ev.crossZ).toBe(0);
      }
      expect(standardScoreDeduction(100, 0, ev)).toBe(0);
    }
    // Exact parity between production standardScore.ts and round16/candidate.ts across depths and channel penalties.
    let checked = 0;
    for (const q of panels) {
      for (const ref of panels) {
        for (const n of [8, 12, 15, 16, 20]) {
          const r = Object.fromEntries(Object.entries(ref).slice(0, n));
          const ev = standardScoreEvidence(q, r, "standard60-v5");
          const d = orthogonalDiagnostics(q, r);
          for (const channel of [0, 5, 10, 15]) {
            for (let before = 75 - channel; before <= 100 - channel; before++) {
              const capped = Math.min(before, ev.ceiling - channel);
              const after = capped - standardScoreDeduction(capped, channel, ev);
              expect(after).toBe(scoreOrthogonal(before, channel, d));
              expect(after).toBeLessThanOrEqual(before);
              if (n >= 16) {
                expect(before - after).toBeLessThanOrEqual(6);
                // Pre-channel 80 floor: never drops a match below 80 - channel when before >= 80 - channel.
                if (before + channel >= 80) expect(after + channel).toBeGreaterThanOrEqual(80);
              }
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(8320);

    // Subtle systematic fine shift that still passes legacy match verdict triggers bounded v5 deduction.
    const qSamples: ProbeSample[] = [];
    const rSamples: ProbeSample[] = [];
    for (const task_id of tasks) {
      for (const lang of ["en", "zh"] as const) {
        const format = task_id.startsWith("hex") ? ("hex" as const) : ("rgb_triplet" as const);
        const mk = (rgb: [number, number, number], rep: number): ProbeSample => {
          const raw_text =
            format === "hex"
              ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("")
              : rgb.join(",");
          return {
            task_id,
            lang,
            rep,
            trial_key: [task_id, lang, rep].join("|"),
            format,
            raw_text,
            parsed: parseColorResponse(raw_text, format),
          };
        };
        qSamples.push(mk([100, 100, 100], 1), mk([100, 100, 100], 2), mk([103, 100, 100], 3));
        rSamples.push(mk([100, 100, 100], 1), mk([103, 100, 100], 2), mk([103, 100, 100], 3));
      }
    }
    const model = samplesToReferenceModel(rSamples, { id: "vendor/shifted", isCustom: false });
    const opts = {
      library: { models: [model], modelCount: 1, version: "test", protocol: "rgb100", generatedAt: "" },
      samples: qSamples,
      thresholds,
      claimedModel: model.id,
      stage: "stage1" as const,
      plannedCalls: 60,
      standardScorePolicy: "standard60-v5" as const,
    };
    const legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
    const next = await verifyEndpoint(opts);
    expect(legacy.verdict).toBe("match");
    expect(next.verdict).toBe("match");
    const loss = legacy.matchScore - next.matchScore;
    expect(loss).toBeGreaterThan(0);
    expect(loss).toBeLessThanOrEqual(6);
    expect(next.scoreBreakdown?.standardScore?.version).toBe("standard60-v5");
    const arithmetic = next.scoreBreakdown!.adjustments.reduce(
      (s, a) => Math.min(a.cap ?? Infinity, s + a.delta),
      next.scoreBreakdown!.baseColorScore,
    );
    expect(arithmetic).toBe(next.matchScore);
    const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const checkedSig = applySignatureCheckToReport(next, sig);
    expect(checkedSig).toEqual(await verifyEndpoint({ ...opts, signatureCheck: sig }));
    expect(checkedSig).toEqual(applySignatureCheckToReport(checkedSig, sig));
  });

  it("matches brute-force permutation mean (=0) and variance for standard60-v11 exact moments", () => {
    type RGB = readonly [number, number, number];
    const allParts = (pts: RGB[], n: number) => {
      const out: Array<{ x: RGB[]; y: RGB[] }> = [];
      const go = (start: number, chosen: number[]) => {
        if (chosen.length === n) {
          const set = new Set(chosen);
          out.push({ x: pts.filter((_, i) => set.has(i)), y: pts.filter((_, i) => !set.has(i)) });
          return;
        }
        for (let i = start; i < pts.length; i++) go(i + 1, [...chosen, i]);
      };
      go(0, []);
      return out;
    };
    const x1: RGB[] = [
      [0, 0, 0],
      [12, 34, 56],
      [200, 10, 90],
    ];
    const y1: RGB[] = [
      [5, 5, 5],
      [12, 34, 56],
      [80, 40, 10],
      [20, 180, 10],
    ];
    // 1. Off-diagonal multiscale dispersion moment (unequal depths 3 vs 4)
    const disp = withinCellDispersionExactMoment(x1, y1)!;
    const p1 = allParts([...x1, ...y1], x1.length);
    const dVals = p1.map((p) => withinCellDispersionExactMoment(p.x, p.y)!.d);
    const dMean = dVals.reduce((s, v) => s + v, 0) / dVals.length;
    const dVar = dVals.reduce((s, v) => s + (v - dMean) ** 2, 0) / dVals.length;
    expect(Math.abs(dMean)).toBeLessThan(1e-12);
    expect(disp.variance).toBeCloseTo(dVar, 12);

    // 2. Equal-weight cross-cell consistency moment (unequal depths 2v3 x 2v3)
    const xA: RGB[] = [
      [10, 20, 30],
      [40, 50, 60],
    ];
    const yA: RGB[] = [
      [10, 20, 30],
      [40, 50, 60],
      [90, 90, 90],
    ];
    const xB: RGB[] = [
      [10, 20, 30],
      [90, 90, 90],
    ];
    const yB: RGB[] = [
      [40, 50, 60],
      [40, 50, 60],
      [10, 20, 30],
    ];
    const exactK = (a: RGB, b: RGB) =>
      a[0] === b[0] && a[1] === b[1] && a[2] === b[2] ? 1 : 0;
    const cons = crossPairConsistencyExactMoment(xA, yA, xB, yB, exactK)!;
    const pA = allParts([...xA, ...yA], xA.length);
    const pB = allParts([...xB, ...yB], xB.length);
    const cVals: number[] = [];
    const dotVals: number[] = [];
    for (const a of pA)
      for (const b of pB) {
        const res = crossPairConsistencyExactMoment(a.x, a.y, b.x, b.y, exactK)!;
        cVals.push(res.delta);
        dotVals.push(res.dot);
      }
    const cMean = cVals.reduce((s, v) => s + v, 0) / cVals.length;
    const cVar = cVals.reduce((s, v) => s + (v - cMean) ** 2, 0) / cVals.length;
    const dotMean = dotVals.reduce((s, v) => s + v, 0) / dotVals.length;
    const dotVar = dotVals.reduce((s, v) => s + (v - dotMean) ** 2, 0) / dotVals.length;
    expect(Math.abs(cMean)).toBeLessThan(1e-12);
    expect(cons.varDelta).toBeCloseTo(cVar, 12);
    expect(Math.abs(dotMean)).toBeLessThan(1e-12);
    expect(cons.varDot).toBeCloseTo(dotVar, 12);
  });

  it("keeps deterministic 18+3 and 3+18 unbalanced-depth identical models at 100 for v5 and v11", async () => {
    const mkSample = (
      task_id: string,
      lang: "en" | "zh",
      rep: number,
      rgb: [number, number, number],
    ): ProbeSample => {
      const format = task_id.startsWith("hex") ? ("hex" as const) : ("rgb_triplet" as const);
      const raw_text =
        format === "hex"
          ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("")
          : rgb.join(",");
      return {
        task_id,
        lang,
        rep,
        temperature: 1,
        trial_key: `${task_id}|${lang}|${rep}`,
        format,
        raw_text,
        parsed: parseColorResponse(raw_text, format),
      };
    };
    const qSamples: ProbeSample[] = [];
    const rSamples: ProbeSample[] = [];
    for (const task_id of tasks) {
      for (const lang of ["en", "zh"] as const) {
        const isHex = task_id.startsWith("hex");
        const color: [number, number, number] = isHex ? [0, 0, 255] : [255, 0, 0];
        for (let rep = 1; rep <= 3; rep++) qSamples.push(mkSample(task_id, lang, rep, color));
        const refDepth = isHex ? 18 : 3;
        for (let rep = 1; rep <= refDepth; rep++) rSamples.push(mkSample(task_id, lang, rep, color));
      }
    }
    const model = samplesToReferenceModel(rSamples, { id: "vendor/unbalanced-det", isCustom: false });
    const baseOpts = {
      library: { models: [model], modelCount: 1, version: "test", protocol: "rgb100", generatedAt: "" },
      samples: qSamples,
      thresholds,
      claimedModel: model.id,
      stage: "stage1" as const,
      plannedCalls: 60,
    };
    const r5 = await verifyEndpoint({ ...baseOpts, standardScorePolicy: "standard60-v5" });
    const r11 = await verifyEndpoint({ ...baseOpts, standardScorePolicy: "standard60-v11" });
    expect(r5.matchScore).toBe(100);
    expect(r11.matchScore).toBe(100);
    expect(r11.scoreBreakdown?.standardScore?.version).toBe("standard60-v11");
    if (r11.scoreBreakdown?.standardScore?.version === "standard60-v11") {
      expect(r11.scoreBreakdown.standardScore.structNormZ).toBe(0);
    }
  });

  it("reproduces frozen standard60-v11 exactly and preserves invariants on structural mismatch", async () => {
    const panels = [
      [0, 0, 255],
      [0, 255, 255],
      [255, 255, 255],
      [0, 0, 0, 255, 255, 255],
    ].map((colors) => groupSamplesByCell(fixture(colors).samples));
    // Self-identity and draw-order / cell-order invariance
    for (const p of panels) {
      const reversed = Object.fromEntries(
        Object.entries(p)
          .reverse()
          .map(([k, cell]) => [k, { ...cell, rgb_arr: [...cell.rgb_arr].reverse() }]),
      );
      for (const rhs of [p, reversed]) {
        const ev = standardScoreEvidence(p, rhs, "standard60-v11");
        expect(ev.version).toBe("standard60-v11");
        if (ev.version === "standard60-v11") {
          expect(ev.normZ).toBeCloseTo(0, 12);
          expect(ev.structNormZ).toBeCloseTo(0, 12);
        }
        expect(standardScoreDeduction(100, 0, ev)).toBe(0);
      }
    }
    // Exact parity between production standardScore.ts and round22/candidate.ts + Q<->R symmetry
    let checked = 0;
    for (const q of panels) {
      for (const ref of panels) {
        for (const n of [8, 12, 15, 16, 20]) {
          const r = Object.fromEntries(Object.entries(ref).slice(0, n));
          const ev = standardScoreEvidence(q, r, "standard60-v11");
          const evFlip = standardScoreEvidence(r, q, "standard60-v11");
          const d = diagnoseV11(q, r);
          if (ev.version === "standard60-v11" && evFlip.version === "standard60-v11") {
            expect(ev.structNormZ).toBeCloseTo(evFlip.structNormZ, 12);
          }
          for (const channel of [0, 5, 10, 15]) {
            for (let before = 75 - channel; before <= 100 - channel; before++) {
              const capped = Math.min(before, ev.ceiling - channel);
              const after = capped - standardScoreDeduction(capped, channel, ev);
              expect(after).toBe(scoreV11(before, channel, d));
              expect(after).toBeLessThanOrEqual(before);
              if (n >= 16) {
                expect(before - after).toBeLessThanOrEqual(6);
                if (before + channel >= 80) expect(after + channel).toBeGreaterThanOrEqual(80);
              }
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(8320);

    // Pure dispersion shift (zero mean shift in every cell, fine RGB jitter) -> v11 catches while preserving verdict & signature replay
    const qSamples: ProbeSample[] = [];
    const rSamples: ProbeSample[] = [];
    for (const task_id of tasks) {
      for (const lang of ["en", "zh"] as const) {
        const format = task_id.startsWith("hex") ? ("hex" as const) : ("rgb_triplet" as const);
        const mk = (rgb: [number, number, number], rep: number): ProbeSample => {
          const raw_text =
            format === "hex"
              ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("")
              : rgb.join(",");
          return {
            task_id,
            lang,
            rep,
            temperature: 1,
            trial_key: [task_id, lang, rep].join("|"),
            format,
            raw_text,
            parsed: parseColorResponse(raw_text, format),
          };
        };
        // Query is tightly clustered at [100,100,100]; Reference has subtle symmetric spread around [100,100,100]
        qSamples.push(mk([100, 100, 100], 1), mk([100, 100, 100], 2), mk([100, 100, 100], 3));
        rSamples.push(
          mk([97, 100, 100], 1),
          mk([100, 103, 100], 2),
          mk([103, 97, 100], 3),
          mk([97, 100, 103], 4),
          mk([100, 97, 97], 5),
          mk([103, 103, 100], 6),
        );
      }
    }
    const model = samplesToReferenceModel(rSamples, { id: "vendor/disp-shift", isCustom: false });
    const opts = {
      library: { models: [model], modelCount: 1, version: "test", protocol: "rgb100", generatedAt: "" },
      samples: qSamples,
      thresholds,
      claimedModel: model.id,
      stage: "stage1" as const,
      plannedCalls: 60,
      standardScorePolicy: "standard60-v11" as const,
    };
    const legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
    const next = await verifyEndpoint(opts);
    expect(legacy.verdict).toBe("match");
    expect(next.verdict).toBe("match");
    expect(next.topCandidates).toEqual(legacy.topCandidates);
    expect(next.attributionGate).toEqual(legacy.attributionGate);
    expect(next.recommendStage2).toBe(legacy.recommendStage2);
    expect(next.scoreBreakdown?.standardScore?.version).toBe("standard60-v11");
    expect(next.matchScore).toBeLessThan(legacy.matchScore);
    const arithmetic = next.scoreBreakdown!.adjustments.reduce(
      (s, a) => Math.min(a.cap ?? Infinity, s + a.delta),
      next.scoreBreakdown!.baseColorScore,
    );
    expect(arithmetic).toBe(next.matchScore);
    const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const checkedSig = applySignatureCheckToReport(next, sig);
    expect(checkedSig).toEqual(await verifyEndpoint({ ...opts, signatureCheck: sig }));
    expect(checkedSig).toEqual(applySignatureCheckToReport(checkedSig, sig));
  });

  it("reproduces frozen standard60-v12 exactly and enforces symmetry, 18+3 invariance, and E2E bounds", async () => {
    const panels = [
      [0, 0, 255],
      [0, 255, 255],
      [255, 255, 255],
      [0, 0, 0, 255, 255, 255],
    ].map((colors) => groupSamplesByCell(fixture(colors).samples));

    // Self-identity and draw-order / cell-order invariance
    for (const p of panels) {
      const reversed = Object.fromEntries(
        Object.entries(p)
          .reverse()
          .map(([k, cell]) => [k, { ...cell, rgb_arr: [...cell.rgb_arr].reverse() }]),
      );
      for (const rhs of [p, reversed]) {
        const ev = standardScoreEvidence(p, rhs, "standard60-v12");
        expect(ev.version).toBe("standard60-v12");
        if (ev.version === "standard60-v12") {
          expect(ev.omnibusP).toBe(1);
          expect(ev.truncScore).toBe(0);
        }
        expect(standardScoreDeduction(100, 0, ev)).toBe(0);
      }
    }

    // Exact 18+3 deterministic unbalanced-depth invariance
    const qDet: ProbeSample[] = [];
    const rDet: ProbeSample[] = [];
    for (const task_id of tasks) {
      const format = task_id.startsWith("hex_") ? ("hex" as const) : ("rgb_triplet" as const);
      const rgb: [number, number, number] = task_id.startsWith("hex_") ? [0, 0, 255] : [255, 0, 0];
      const raw_text = format === "hex" ? "#0000ff" : "255,0,0";
      const parsed = parseColorResponse(raw_text, format);
      for (const lang of ["en", "zh"] as const) {
        for (let rep = 1; rep <= 3; rep++) {
          qDet.push({ task_id, lang, rep, temperature: 1, trial_key: `${task_id}|${lang}|${rep}`, format, raw_text, parsed });
        }
        const nR = task_id.startsWith("hex_") ? 18 : 3;
        for (let rep = 1; rep <= nR; rep++) {
          rDet.push({ task_id, lang, rep, temperature: 1, trial_key: `${task_id}|${lang}|${rep}`, format, raw_text, parsed });
        }
      }
    }
    const detModel = samplesToReferenceModel(rDet, { id: "vendor/det-18-3", isCustom: false });
    const detRep = await verifyEndpoint({
      library: { models: [detModel], modelCount: 1, version: "test", protocol: "rgb100", generatedAt: "" },
      samples: qDet,
      thresholds,
      claimedModel: detModel.id,
      stage: "stage1",
      plannedCalls: 60,
      standardScorePolicy: "standard60-v12",
    });
    expect(detRep.matchScore).toBe(100);
    expect(detRep.scoreBreakdown?.standardScore?.version).toBe("standard60-v12");
    if (detRep.scoreBreakdown?.standardScore?.version === "standard60-v12") {
      expect(detRep.scoreBreakdown.standardScore.omnibusP).toBe(1);
    }

    // Exact bit-for-bit parity vs frozen round28/candidate.ts + Q<->R symmetry across unequal depths
    let checked = 0;
    for (const q of panels) {
      for (const ref of panels) {
        for (const n of [8, 12, 15, 16, 20]) {
          const r = Object.fromEntries(Object.entries(ref).slice(0, n));
          const ev = standardScoreEvidence(q, r, "standard60-v12");
          const evFlip = standardScoreEvidence(r, q, "standard60-v12");
          const d = diagnoseV12(q, r);
          expect(ev.version).toBe("standard60-v12");
          if (ev.version === "standard60-v12" && evFlip.version === "standard60-v12") {
            expect(ev.omnibusP).toBe(d.omnibusP);
            expect(ev.omnibusP).toBe(evFlip.omnibusP);
            expect(ev.truncScore).toBe(evFlip.truncScore);
          }
          for (const channel of [0, 5, 10, 15]) {
            for (let before = 75 - channel; before <= 100 - channel; before++) {
              const capped = Math.min(before, ev.ceiling - channel);
              const after = capped - standardScoreDeduction(capped, channel, ev);
              expect(after).toBe(scoreV12(before, channel, d));
              expect(after).toBeLessThanOrEqual(before);
              if (n >= 16) {
                expect(before - after).toBeLessThanOrEqual(10);
                if (before + channel >= 80) expect(after + channel).toBeGreaterThanOrEqual(80);
              }
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(8320);

    // End-to-end dispersion shift: catches shift while keeping verdict, attribution, ranking & signature replay invariant
    const qSamples: ProbeSample[] = [];
    const rSamples: ProbeSample[] = [];
    for (const task_id of tasks) {
      for (const lang of ["en", "zh"] as const) {
        const format = task_id.startsWith("hex") ? ("hex" as const) : ("rgb_triplet" as const);
        const mk = (rgb: [number, number, number], rep: number): ProbeSample => {
          const raw_text =
            format === "hex"
              ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("")
              : rgb.join(",");
          return {
            task_id,
            lang,
            rep,
            temperature: 1,
            trial_key: [task_id, lang, rep].join("|"),
            format,
            raw_text,
            parsed: parseColorResponse(raw_text, format),
          };
        };
        qSamples.push(mk([100, 100, 100], 1), mk([100, 100, 100], 2), mk([100, 100, 100], 3));
        rSamples.push(
          mk([97, 100, 100], 1),
          mk([100, 103, 100], 2),
          mk([103, 97, 100], 3),
          mk([97, 100, 103], 4),
          mk([100, 97, 97], 5),
          mk([103, 103, 100], 6),
        );
      }
    }
    const model = samplesToReferenceModel(rSamples, { id: "vendor/disp-shift-v12", isCustom: false });
    const opts = {
      library: { models: [model], modelCount: 1, version: "test", protocol: "rgb100", generatedAt: "" },
      samples: qSamples,
      thresholds,
      claimedModel: model.id,
      stage: "stage1" as const,
      plannedCalls: 60,
      standardScorePolicy: "standard60-v12" as const,
    };
    const legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
    const next = await verifyEndpoint(opts);
    expect(legacy.verdict).toBe("match");
    expect(next.verdict).toBe("match");
    expect(next.topCandidates).toEqual(legacy.topCandidates);
    expect(next.attributionGate).toEqual(legacy.attributionGate);
    expect(next.recommendStage2).toBe(legacy.recommendStage2);
    expect(next.scoreBreakdown?.standardScore?.version).toBe("standard60-v12");
    expect(next.matchScore).toBeLessThan(legacy.matchScore);
    const arithmetic = next.scoreBreakdown!.adjustments.reduce(
      (s, a) => Math.min(a.cap ?? Infinity, s + a.delta),
      next.scoreBreakdown!.baseColorScore,
    );
    expect(arithmetic).toBe(next.matchScore);
    const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const checkedSig = applySignatureCheckToReport(next, sig);
    expect(checkedSig).toEqual(await verifyEndpoint({ ...opts, signatureCheck: sig }));
    expect(checkedSig).toEqual(applySignatureCheckToReport(checkedSig, sig));
  });

  it("excludes non-standard keys from standard60-v12 coverage and ceiling checks", () => {
    const black = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const stdEntries = Object.entries(black).slice(0, 15);
    const sampleCell = stdEntries[0][1];
    const query = Object.fromEntries([...stdEntries, ["unknown|en", sampleCell]]);
    const ev = standardScoreEvidence(query, query, "standard60-v12");
    expect(ev).toMatchObject({
      version: "standard60-v12",
      pairedCells: 15,
      ceiling: 84,
      reason: "coverage",
      permutations: 0,
      omnibusP: 1,
    });
    expect(standardScoreDeduction(100, 0, ev)).toBe(0);
    expect(standardScoreDeduction(84, 0, ev)).toBe(0);
  });

  it("preserves permutation bonus before channel penalties and replays signature checks idempotently under standard60-v12", async () => {
    const opts = { ...fixture([0, 0, 0]), standardScorePolicy: "standard60-v12" as const };
    const ignoredSig = { status: "ignored_by_proxy" } as ThinkingSignatureCheckResult;
    const legacyIgnored = await verifyEndpoint({
      ...opts,
      standardScorePolicy: "legacy",
      signatureCheck: ignoredSig,
    });
    const v12Ignored = await verifyEndpoint({ ...opts, signatureCheck: ignoredSig });
    expect(v12Ignored.verdict).toBe("match");
    expect(v12Ignored.scoreBreakdown?.baseColorScore).toBe(100);
    expect(v12Ignored.scoreBreakdown?.channelPenaltyApplied).toBe(8);
    expect(v12Ignored.matchScore).toBe(95);
    expect(v12Ignored.matchScore).toBe(legacyIgnored.matchScore);

    const v12Base = await verifyEndpoint(opts);
    const statuses = [
      "verified_strict",
      "forged_uuid_signature",
      "ignored_by_proxy",
    ] as const;
    for (const status of statuses) {
      const sig = { status } as ThinkingSignatureCheckResult;
      const direct = await verifyEndpoint({ ...opts, signatureCheck: sig });
      const replayed = applySignatureCheckToReport(v12Base, sig);
      expect(replayed).toEqual(direct);
      expect(applySignatureCheckToReport(replayed, sig)).toEqual(direct);
    }
    const forgedSig = { status: "forged_uuid_signature" } as ThinkingSignatureCheckResult;
    const strictSig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const cycled = applySignatureCheckToReport(
      applySignatureCheckToReport(applySignatureCheckToReport(v12Ignored, strictSig), forgedSig),
      ignoredSig,
    );
    expect(cycled).toEqual(v12Ignored);
  });

  it("enforces exact histogram enumeration, invariances, parity, channel contracts, and replay fidelity for standard60-v13", async () => {
    // (a) Exact weighted histogram enumeration on Codex's 19-black-1-cell 3v6 IID counterexample
    // Identical 1/84 exact p-value across distinct cell positions (hex_calm|zh and hex_calm|en).
    const black3 = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const black6 = groupSamplesByCell(fixture([0, 0, 0, 0, 0, 0]).samples);
    for (const activeKey of ["hex_calm|zh", "hex_calm|en"] as const) {
      const qCe = {
        ...black3,
        [activeKey]: {
          ...black3[activeKey],
          rgb_arr: [
            [255, 0, 0],
            [255, 0, 0],
            [255, 0, 0],
          ] as [number, number, number][],
        },
      };
      const rCe = { ...black6 };
      const evCe = standardScoreEvidence(qCe, rCe, "standard60-v13", { seed: 42 });
      const dCe = diagnoseV13(qCe, rCe, { seed: 42 });
      expect(evCe).toMatchObject({
        version: "standard60-v13",
        method: "exact-histogram",
        seed: null,
        pNumerator: "1",
        pDenominator: "84",
        pairedCells: 20,
        ceiling: 100,
      });
      if (evCe.version === "standard60-v13") {
        expect(evCe.omnibusP).toBeCloseTo(1 / 84, 12);
        expect(evCe.pNumerator).toBe(dCe.pNumerator);
        expect(evCe.pDenominator).toBe(dCe.pDenominator);
      }
      expect(92 - standardScoreDeduction(92, 0, evCe)).toBe(scoreV13(92, 0, dCe));
    }

    // (b) Self-identity & draw-order / cell-order invariance
    const panels = [
      [0, 0, 255],
      [0, 255, 255],
      [255, 255, 255],
      [0, 0, 0, 255, 255, 255],
    ].map((colors) => groupSamplesByCell(fixture(colors).samples));
    for (const p of panels) {
      const reversed = Object.fromEntries(
        Object.entries(p)
          .reverse()
          .map(([k, cell]) => [k, { ...cell, rgb_arr: [...cell.rgb_arr].reverse() }]),
      );
      for (const rhs of [p, reversed]) {
        const ev = standardScoreEvidence(p, rhs, "standard60-v13", { seed: 2029 });
        expect(ev.version).toBe("standard60-v13");
        if (ev.version === "standard60-v13") {
          expect(ev.omnibusP).toBe(1);
        }
        expect(standardScoreDeduction(100, 0, ev)).toBe(0);
      }
    }

    // (c) Deterministic 18+3 unbalanced-depth invariance
    const qDet: ProbeSample[] = [];
    const rDet: ProbeSample[] = [];
    for (const task_id of tasks) {
      const format = task_id.startsWith("hex_") ? ("hex" as const) : ("rgb_triplet" as const);
      const raw_text = format === "hex" ? "#0000ff" : "255,0,0";
      const parsed = parseColorResponse(raw_text, format);
      for (const lang of ["en", "zh"] as const) {
        for (let rep = 1; rep <= 3; rep++) {
          qDet.push({
            task_id,
            lang,
            rep,
            temperature: 1,
            trial_key: `${task_id}|${lang}|${rep}`,
            format,
            raw_text,
            parsed,
          });
        }
        const nR = task_id.startsWith("hex_") ? 18 : 3;
        for (let rep = 1; rep <= nR; rep++) {
          rDet.push({
            task_id,
            lang,
            rep,
            temperature: 1,
            trial_key: `${task_id}|${lang}|${rep}`,
            format,
            raw_text,
            parsed,
          });
        }
      }
    }
    const detModel = samplesToReferenceModel(rDet, { id: "vendor/det-18-3-v13", isCustom: false });
    const detRep = await verifyEndpoint({
      library: { models: [detModel], modelCount: 1, version: "test", protocol: "rgb100", generatedAt: "" },
      samples: qDet,
      thresholds,
      claimedModel: detModel.id,
      stage: "stage1",
      plannedCalls: 60,
      standardScorePolicy: "standard60-v13",
    });
    expect(detRep.matchScore).toBe(100);
    expect(detRep.scoreBreakdown?.standardScore).toMatchObject({
      version: "standard60-v13",
      method: "exact-histogram",
      omnibusP: 1,
    });

    // (d) Non-standard extra key filtering (15 standard + 1 "unknown|en" -> coverage ceiling 84)
    const stdEntries = Object.entries(black3).slice(0, 15);
    const nonStdQuery = Object.fromEntries([...stdEntries, ["unknown|en", stdEntries[0][1]]]);
    const evNonStd = standardScoreEvidence(nonStdQuery, nonStdQuery, "standard60-v13", { seed: 42 });
    expect(evNonStd).toMatchObject({
      version: "standard60-v13",
      pairedCells: 15,
      ceiling: 84,
      reason: "coverage",
      permutations: 0,
      method: "exact-histogram",
      seed: null,
      omnibusP: 1,
      pNumerator: "1",
      pDenominator: "1",
    });
    expect(standardScoreDeduction(100, 0, evNonStd)).toBe(0);
    expect(standardScoreDeduction(84, 0, evNonStd)).toBe(0);

    // (e) Exact Q <-> R symmetry under explicit seed + bit-for-bit parity vs frozen candidate.ts
    // plus explicit 4-case channel-penalty contract check.
    let checked = 0;
    for (const q of panels) {
      for (const ref of panels) {
        for (const n of [12, 15, 16, 20]) {
          const r = Object.fromEntries(Object.entries(ref).slice(0, n));
          const ev = standardScoreEvidence(q, r, "standard60-v13", { seed: 777 });
          const evFlip = standardScoreEvidence(r, q, "standard60-v13", { seed: 777 });
          const d = diagnoseV13(q, r, { seed: 777 });
          expect(ev.version).toBe("standard60-v13");
          if (ev.version === "standard60-v13" && evFlip.version === "standard60-v13") {
            expect(ev.method).toBe(d.method);
            expect(ev.pNumerator).toBe(d.pNumerator);
            expect(ev.pDenominator).toBe(d.pDenominator);
            expect(ev.omnibusP).toBe(d.omnibusP);
            expect(ev.pNumerator).toBe(evFlip.pNumerator);
            expect(ev.pDenominator).toBe(evFlip.pDenominator);
            expect(ev.truncScore).toBe(evFlip.truncScore);
          }
          for (const channel of [0, 8, 10]) {
            for (const before of [72, 84, 90, 95, 100]) {
              const capped = ev.ceiling < 100 ? Math.min(before, ev.ceiling - channel) : before;
              const after = capped - standardScoreDeduction(capped, channel, ev);
              expect(after).toBe(scoreV13(before, channel, d));
              expect(after).toBeLessThanOrEqual(before);
              if (n >= 16) {
                expect(before - after).toBeLessThanOrEqual(6);
                if (before + channel >= 80) expect(after + channel).toBeGreaterThanOrEqual(80);
              }
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(960);

    // Explicit 4-case channel-penalty contract on ceiling=100 (ded=0 / ded=6) and ceiling=84
    const baseEv = standardScoreEvidence(black3, black3, "standard60-v13", { seed: 42 });
    if (baseEv.version !== "standard60-v13") throw Error("policy mismatch");
    const evDed0 = { ...baseEv, ceiling: 100, pNumerator: "1", pDenominator: "1", omnibusP: 1 };
    const evDed6 = { ...baseEv, ceiling: 100, pNumerator: "1", pDenominator: "4000", omnibusP: 1 / 4000 };
    const evCap84 = { ...baseEv, pairedCells: 15, ceiling: 84, reason: "coverage" as const, pNumerator: "1", pDenominator: "1", omnibusP: 1 };
    const applyChannelContract = (before: number, ch: number, ev: typeof baseEv) => {
      const capped = ev.ceiling < 100 ? Math.min(before, ev.ceiling - ch) : before;
      return capped - standardScoreDeduction(capped, ch, ev);
    };
    expect(applyChannelContract(95, 8, evDed0)).toBe(95);
    expect(applyChannelContract(95, 8, evDed6)).toBe(89);
    expect(applyChannelContract(90, 8, evCap84)).toBe(76);
    expect(applyChannelContract(72, 10, evDed6)).toBe(70);

    // (f) Live random-seed generation (seed !== null on large state space) + zero-repermutation replay idempotence
    const qSamples: ProbeSample[] = [];
    const rSamples: ProbeSample[] = [];
    for (const task_id of tasks) {
      for (const lang of ["en", "zh"] as const) {
        const format = task_id.startsWith("hex") ? ("hex" as const) : ("rgb_triplet" as const);
        const mk = (rgb: [number, number, number], rep: number): ProbeSample => {
          const raw_text =
            format === "hex"
              ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("")
              : rgb.join(",");
          return {
            task_id,
            lang,
            rep,
            temperature: 1,
            trial_key: [task_id, lang, rep].join("|"),
            format,
            raw_text,
            parsed: parseColorResponse(raw_text, format),
          };
        };
        qSamples.push(mk([100, 100, 100], 1), mk([100, 100, 100], 2), mk([100, 100, 100], 3));
        rSamples.push(
          mk([97, 100, 100], 1),
          mk([100, 103, 100], 2),
          mk([103, 97, 100], 3),
          mk([97, 100, 103], 4),
          mk([100, 97, 97], 5),
          mk([103, 103, 100], 6),
        );
      }
    }
    const dispModel = samplesToReferenceModel(rSamples, { id: "vendor/disp-shift-v13", isCustom: false });
    const dispOpts = {
      library: { models: [dispModel], modelCount: 1, version: "test", protocol: "rgb100", generatedAt: "" },
      samples: qSamples,
      thresholds,
      claimedModel: dispModel.id,
      stage: "stage1" as const,
      plannedCalls: 60,
      standardScorePolicy: "standard60-v13" as const,
    };
    const legacyDisp = await verifyEndpoint({ ...dispOpts, standardScorePolicy: "legacy" });
    const liveV13 = await verifyEndpoint(dispOpts);
    expect(legacyDisp.verdict).toBe("match");
    expect(liveV13.verdict).toBe("match");
    expect(liveV13.topCandidates).toEqual(legacyDisp.topCandidates);
    expect(liveV13.attributionGate).toEqual(legacyDisp.attributionGate);
    expect(liveV13.recommendStage2).toBe(legacyDisp.recommendStage2);
    expect(liveV13.matchScore).toBeLessThan(legacyDisp.matchScore);
    const liveEv = liveV13.scoreBreakdown?.standardScore;
    expect(liveEv?.version).toBe("standard60-v13");
    if (liveEv?.version !== "standard60-v13") throw Error("policy mismatch");
    expect(liveEv.method).toBe("mc-stratified");
    expect(liveEv.permutations).toBe(3999);
    expect(liveEv.seed).not.toBeNull();
    expect(typeof liveEv.seed).toBe("number");
    const arithmetic = liveV13.scoreBreakdown!.adjustments.reduce(
      (s, a) => Math.min(a.cap ?? Infinity, s + a.delta),
      liveV13.scoreBreakdown!.baseColorScore,
    );
    expect(arithmetic).toBe(liveV13.matchScore);

    // Replay idempotence across signature statuses with ZERO re-permutation (exact deep equality on standardScore)
    const liveSnapshot = JSON.parse(JSON.stringify(liveV13));
    const statuses = [
      "verified_strict",
      "forged_uuid_signature",
      "ignored_by_proxy",
    ] as const;
    for (const status of statuses) {
      const sig = { status } as ThinkingSignatureCheckResult;
      const replayed = applySignatureCheckToReport(liveSnapshot, sig);
      const replayedTwice = applySignatureCheckToReport(replayed, sig);
      const directSameSeed = await verifyEndpoint({
        ...dispOpts,
        standardScoreSeed: liveEv.seed!,
        signatureCheck: sig,
      });
      expect(replayed.scoreBreakdown?.standardScore).toEqual(liveEv);
      expect(replayed).toEqual(replayedTwice);
      expect(replayed).toEqual(directSameSeed);
    }

    // Confirm permutation bonus + ignored_by_proxy keeps 95 on identical black fixture
    const blackOpts = {
      ...fixture([0, 0, 0]),
      standardScorePolicy: "standard60-v13" as const,
      standardScoreSeed: 42,
    };
    const ignoredSig = { status: "ignored_by_proxy" } as ThinkingSignatureCheckResult;
    const v13Ignored = await verifyEndpoint({ ...blackOpts, signatureCheck: ignoredSig });
    expect(v13Ignored.matchScore).toBe(95);
    const strictSig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const forgedSig = { status: "forged_uuid_signature" } as ThinkingSignatureCheckResult;
    const cycledV13 = applySignatureCheckToReport(
      applySignatureCheckToReport(applySignatureCheckToReport(v13Ignored, strictSig), forgedSig),
      ignoredSig,
    );
    expect(cycledV13).toEqual(v13Ignored);

    // (g) K = 3,888 exact-histogram states (4^2 * 3^5): O(K log K) matches frozen O(K^2) candidate bit-for-bit
    const q3888 = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const r3888 = groupSamplesByCell(fixture([0, 0, 0, 0, 0, 0]).samples);
    const allKeys = Object.keys(q3888).sort();
    const redRgb: [number, number, number] = [100, 0, 0];
    const blkRgb: [number, number, number] = [0, 0, 0];
    // 2 cells with 3 red + 6 black => 4 histogram states each (0..3 red in Q)
    for (let idx = 0; idx < 2; idx++) {
      const k = allKeys[idx];
      q3888[k] = { ...q3888[k], n_valid: 3, rgb_arr: [redRgb, redRgb, redRgb] };
      r3888[k] = { ...r3888[k], n_valid: 6, rgb_arr: [blkRgb, blkRgb, blkRgb, blkRgb, blkRgb, blkRgb] };
    }
    // 5 cells with 2 red + 4 black (n=3, m=3) => 3 histogram states each (0..2 red in Q)
    for (let idx = 2; idx < 7; idx++) {
      const k = allKeys[idx];
      q3888[k] = { ...q3888[k], n_valid: 3, rgb_arr: [redRgb, redRgb, blkRgb] };
      r3888[k] = { ...r3888[k], n_valid: 3, rgb_arr: [blkRgb, blkRgb, blkRgb] };
    }
    const ev3888 = standardScoreEvidence(q3888, r3888, "standard60-v13");
    const cand3888 = diagnoseV13(q3888, r3888);
    expect(ev3888.version).toBe("standard60-v13");
    if (ev3888.version === "standard60-v13") {
      expect(ev3888.method).toBe("exact-histogram");
      expect(ev3888.permutations).toBe(3888);
      expect(ev3888.pNumerator).toBe(cand3888.pNumerator);
      expect(ev3888.pDenominator).toBe(cand3888.pDenominator);
      expect(ev3888.omnibusP).toBe(cand3888.omnibusP);
      expect(ev3888.truncScore).toBe(cand3888.truncScore);
      expect(ev3888.groupP).toEqual(cand3888.groupP);
    }
  });

  it("enforces zero-cancellation exact enumeration, canonical symmetry, oversized inputs, and replay fidelity for standard60-v14", async () => {
    const black3 = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const black6 = groupSamplesByCell(fixture([0, 0, 0, 0, 0, 0]).samples);
    const keys = Object.keys(black3).sort();
    const red: [number, number, number] = [100, 0, 0];
    const blk: [number, number, number] = [0, 0, 0];

    // (a) Codex 19-black + 1-cell 3v6 exact 1/84 across all 20 positions
    for (let pos = 0; pos < 20; pos++) {
      const q = { ...black3, [keys[pos]]: { ...black3[keys[pos]], n_valid: 3, rgb_arr: [red, red, red] } };
      const ev = standardScoreEvidence(q, black6, "standard60-v14", { seed: 42 });
      expect(ev.version).toBe("standard60-v14");
      if (ev.version === "standard60-v14") {
        expect(ev.method).toBe("exact-histogram");
        expect(ev.seed).toBeNull();
        expect(ev.pNumerator).toBe("1");
        expect(ev.pDenominator).toBe("84");
        expect(standardScoreDeduction(92, 0, ev)).toBe(5); // 1/84 = 0.011905 <= 60/4000 (0.015), > 28/4000 (0.007) -> 5 pts
      }
    }

    // (b) Codex NEW p=0 cancellation regression fixture: BOTH Q->R and R->Q MUST yield exact 1/8 (ded=0)
    const cancelKeys = ["hex_calm|en", "hex_nature|en", "hex_night|en", "hex_ocean|en"];
    const qCan: Record<string, (typeof black3)[string]> = {};
    const rCan: Record<string, (typeof black3)[string]> = {};
    for (const k of keys) {
      qCan[k] = { ...black3[k], rgb_arr: [blk, blk, blk], n_valid: 3 };
      rCan[k] = { ...black3[k], rgb_arr: [blk, blk, blk], n_valid: 3 };
    }
    cancelKeys.forEach((k, t) => {
      const v: [number, number, number] = [0, 40 * (t % 2), 40 * (t >> 1)];
      const qArr: [number, number, number][] = [v, v, v];
      qArr[1 - (t % 2)] = [100 / 255, v[1], v[2]];
      qCan[k] = { ...black3[k], rgb_arr: qArr, n_valid: 3 };
      rCan[k] = { ...black3[k], rgb_arr: [v, v, v], n_valid: 3 };
    });
    const evFwd = standardScoreEvidence(qCan, rCan, "standard60-v14", { seed: 42 });
    const evRev = standardScoreEvidence(rCan, qCan, "standard60-v14", { seed: 42 });
    expect(evFwd.version).toBe("standard60-v14");
    expect(evRev.version).toBe("standard60-v14");
    if (evFwd.version === "standard60-v14" && evRev.version === "standard60-v14") {
      expect(evFwd.method).toBe("exact-histogram");
      expect(evRev.method).toBe("exact-histogram");
      expect(evFwd.pNumerator).toBe("1");
      expect(evFwd.pDenominator).toBe("8");
      expect(evRev.pNumerator).toBe("1");
      expect(evRev.pDenominator).toBe("8");
      expect(standardScoreDeduction(92, 0, evFwd)).toBe(0);
      expect(standardScoreDeduction(92, 0, evRev)).toBe(0);
    }

    // (c) Non-standard key filtering + finite RGB guard + monochromatic endpoint + oversized n=7
    const nonStd = Object.fromEntries(keys.slice(0, 15).map((k) => [k, black3[k]]));
    nonStd["unknown|en"] = black3[keys[15]];
    const evNonStd = standardScoreEvidence(nonStd, nonStd, "standard60-v14", { seed: 42 });
    expect(evNonStd).toMatchObject({ version: "standard60-v14", pairedCells: 15, ceiling: 84, reason: "coverage" });
    expect(standardScoreDeduction(95, 0, evNonStd)).toBe(0);

    const qBig: Record<string, (typeof black3)[string]> = {};
    const rBig: Record<string, (typeof black3)[string]> = {};
    let sRng = 777;
    const nxt = () => { sRng = (Math.imul(sRng, 1664525) + 1013904223) >>> 0; return (sRng >>> 24) * (100 / 255); };
    for (const k of keys) {
      qBig[k] = { ...black3[k], rgb_arr: Array.from({ length: 7 }, () => [nxt(), nxt(), nxt()] as [number, number, number]), n_valid: 7 };
      rBig[k] = { ...black3[k], rgb_arr: Array.from({ length: 7 }, () => [nxt(), nxt(), nxt()] as [number, number, number]), n_valid: 7 };
    }
    const evBig = standardScoreEvidence(qBig, rBig, "standard60-v14", { seed: 99, permutations: 99 });
    expect(evBig.version).toBe("standard60-v14");
    if (evBig.version === "standard60-v14") {
      expect(Number.isFinite(evBig.statScore)).toBe(true);
      expect(evBig.method).toBe("mc-stratified");
    }

    // (d) Exact Q<->R swap & draw-order reversal bit-for-bit MC parity + prod vs candidate parity
    const qMc: Record<string, (typeof black3)[string]> = {};
    const rMc: Record<string, (typeof black3)[string]> = {};
    const qMcRev: Record<string, (typeof black3)[string]> = {};
    for (const k of keys) {
      const qa = Array.from({ length: 3 }, () => [nxt(), nxt(), nxt()] as [number, number, number]);
      const ra = Array.from({ length: 6 }, () => [nxt(), nxt(), nxt()] as [number, number, number]);
      qMc[k] = { ...black3[k], rgb_arr: qa, n_valid: 3 };
      rMc[k] = { ...black3[k], rgb_arr: ra, n_valid: 6 };
      qMcRev[k] = { ...black3[k], rgb_arr: [...qa].reverse(), n_valid: 3 };
    }
    const evMc1 = standardScoreEvidence(qMc, rMc, "standard60-v14", { seed: 20261230 });
    const evMcSwap = standardScoreEvidence(rMc, qMc, "standard60-v14", { seed: 20261230 });
    const evMcRev = standardScoreEvidence(qMcRev, rMc, "standard60-v14", { seed: 20261230 });
    const candMc = diagnoseV14(qMc, rMc, { seed: 20261230 });
    expect(evMc1).toEqual(evMcSwap);
    expect(evMc1).toEqual(evMcRev);
    if (evMc1.version === "standard60-v14") {
      expect(evMc1.pNumerator).toBe(candMc.pNumerator);
      expect(evMc1.pDenominator).toBe(candMc.pDenominator);
      expect(92 - standardScoreDeduction(92, 0, evMc1)).toBe(scoreV14(92, 0, candMc));
    }

    // (e) Exact K = 3,888 production vs frozen candidate parity + replay idempotence
    const q3888 = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const r3888 = groupSamplesByCell(fixture([0, 0, 0, 0, 0, 0]).samples);
    for (let idx = 0; idx < 2; idx++) {
      q3888[keys[idx]] = { ...q3888[keys[idx]], n_valid: 3, rgb_arr: [red, red, red] };
      r3888[keys[idx]] = { ...r3888[keys[idx]], n_valid: 6, rgb_arr: [blk, blk, blk, blk, blk, blk] };
    }
    for (let idx = 2; idx < 7; idx++) {
      q3888[keys[idx]] = { ...q3888[keys[idx]], n_valid: 3, rgb_arr: [red, red, blk] };
      r3888[keys[idx]] = { ...r3888[keys[idx]], n_valid: 3, rgb_arr: [blk, blk, blk] };
    }
    const ev3888 = standardScoreEvidence(q3888, r3888, "standard60-v14");
    const cand3888 = diagnoseV14(q3888, r3888);
    expect(ev3888.version).toBe("standard60-v14");
    if (ev3888.version === "standard60-v14") {
      expect(ev3888.method).toBe("exact-histogram");
      expect(ev3888.permutations).toBe(3888);
      expect(ev3888.pNumerator).toBe(cand3888.pNumerator);
      expect(ev3888.pDenominator).toBe(cand3888.pDenominator);
    }

    const blackOpts = { ...fixture([0, 0, 0]), standardScorePolicy: "standard60-v14" as const, standardScoreSeed: 42 };
    const ignoredSig = { status: "ignored_by_proxy" } as ThinkingSignatureCheckResult;
    const strictSig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const forgedSig = { status: "forged_uuid_signature" } as ThinkingSignatureCheckResult;
    const v14Ign = await verifyEndpoint({ ...blackOpts, signatureCheck: ignoredSig });
    expect(v14Ign.matchScore).toBe(95);
    const cycled = applySignatureCheckToReport(
      applySignatureCheckToReport(applySignatureCheckToReport(v14Ign, strictSig), forgedSig),
      ignoredSig,
    );
    expect(cycled).toEqual(v14Ign);
  });

  it("enforces C500 cut, tiny-p non-underflow, <16 symmetry, and full-evidence bit-for-bit parity for standard60-v15", async () => {
    const black3 = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const keys = Object.keys(black3).sort();
    // Exact C500 cut boundary (500/4000 => 1pt, 501/4000 => 0pt)
    const mkEv15 = (pNum: string) => ({
      version: "standard60-v15" as const, pairedCells: 20, meanExcess: 0, ceiling: 100, reason: "color" as const,
      method: "exact-histogram" as const, seed: null, permutations: 1, pNumerator: pNum, pDenominator: "4000",
      omnibusP: Number(pNum) / 4000, statScore: 2, withinZ: 1.5, crossZ: 1.5, dispZ: 0, dispRandZ: 0, pairNormZ: 0,
    });
    expect(standardScoreDeduction(92, 0, mkEv15("500"))).toBe(1);
    expect(standardScoreDeduction(92, 0, mkEv15("501"))).toBe(0);
    expect(standardScoreDeduction(92, 0, mkEv15("480"))).toBe(1);

    // Incomplete <16 symmetry (draw reversal & Q<->R swap give bit-for-bit identical meanExcess)
    let sRng = 3131;
    const nxt = () => { sRng = (Math.imul(sRng, 1664525) + 1013904223) >>> 0; return (sRng >>> 24) * (100 / 255); };
    const q15: Record<string, (typeof black3)[string]> = {};
    const r15: Record<string, (typeof black3)[string]> = {};
    const q15Rev: Record<string, (typeof black3)[string]> = {};
    for (const k of keys.slice(0, 15)) {
      const qa = Array.from({ length: 3 }, () => [nxt(), nxt(), nxt()] as [number, number, number]);
      const ra = Array.from({ length: 6 }, () => [nxt(), nxt(), nxt()] as [number, number, number]);
      q15[k] = { ...black3[k], rgb_arr: qa, n_valid: 3 };
      r15[k] = { ...black3[k], rgb_arr: ra, n_valid: 6 };
      q15Rev[k] = { ...black3[k], rgb_arr: [...qa].reverse(), n_valid: 3 };
    }
    const e15a = standardScoreEvidence(q15, r15, "standard60-v15", { seed: 1 });
    const e15b = standardScoreEvidence(r15, q15, "standard60-v15", { seed: 1 });
    const e15c = standardScoreEvidence(q15Rev, r15, "standard60-v15", { seed: 1 });
    expect(e15a.meanExcess).toBe(e15b.meanExcess);
    expect(e15a.meanExcess).toBe(e15c.meanExcess);

    // Tiny exact rational omnibusP > 0 (K = 3 * 31 * 43 = 3,999 exact states, denom > 10^40)
    const mkState = (cnts: number[], n: number): [[number, number, number][], [number, number, number][]] => {
      const pool: [number, number, number][] = [];
      cnts.forEach((cnt, idx) => { for (let i = 0; i < cnt; i++) pool.push([idx * 10, 0, 0]); });
      return [pool.slice(0, n), pool.slice(n)];
    };
    const q3999 = { ...black3 }, r3999 = { ...black3 };
    for (const [k, cnts, n] of [["hex_calm|en", [2, 2], 2], ["hex_nature|en", [30, 30], 30], ["hex_night|en", [42, 42], 42]] as Array<[string, number[], number]>) {
      const [x, y] = mkState(cnts, n);
      q3999[k] = { ...black3[k], rgb_arr: x, n_valid: x.length };
      r3999[k] = { ...black3[k], rgb_arr: y, n_valid: y.length };
    }
    const ev3999 = standardScoreEvidence(q3999, r3999, "standard60-v15");
    expect(ev3999.version).toBe("standard60-v15");
    if (ev3999.version === "standard60-v15") {
      expect(ev3999.method).toBe("exact-histogram");
      expect(ev3999.permutations).toBe(3999);
      expect(ev3999.omnibusP).toBeGreaterThan(0);
    }

    // Full-evidence bit-for-bit parity vs frozen candidate.ts on MC panel
    const qFull: Record<string, (typeof black3)[string]> = {};
    const rFull: Record<string, (typeof black3)[string]> = {};
    for (const k of keys) {
      qFull[k] = { ...black3[k], rgb_arr: Array.from({ length: 3 }, () => [nxt(), nxt(), nxt()] as [number, number, number]), n_valid: 3 };
      rFull[k] = { ...black3[k], rgb_arr: Array.from({ length: 6 }, () => [nxt(), nxt(), nxt()] as [number, number, number]), n_valid: 6 };
    }
    expect(() => verifyV15Parity(qFull, rFull, 92, 0, 20261231)).not.toThrow();
    const d15 = diagnoseV15(qFull, rFull, { seed: 20261231 });
    expect(d15.method).toBe("mc-stratified");
  });

  it("enforces C500_std cuts, exact IEEE-754 conversion, Besag-Clifford B_max=19999 equivalence, flat parity, and non-mono MC replay idempotence for standard60-v16", async () => {
    // 1. Exact IEEE-754 binary64 round-to-nearest-even tests
    expect(exactBigRatioToDouble(1n, (1n << 53n) + 1n)).toBe(1.1102230246251564e-16);
    expect(exactBigRatioToDouble(1n, 1n << 1070n)).toBe(2 ** -1070);
    expect(exactBigRatioToDouble(1n, 7054897279731663673376n)).toBe(1.417455081696151e-22);
    expect(exactBigRatioToDouble(1n, 1n << 1074n)).toBe(Number.MIN_VALUE);
    expect(exactBigRatioToDouble(1n, 1n << 1075n)).toBe(0);
    expect(exactBigRatioToDouble(3n, 1n << 1075n)).toBe(Number.MIN_VALUE * 2);

    // 2. All 6 C500_std = [500, 300, 200, 120, 60, 28] exact boundaries in production standardScoreDeduction
    const cuts = [500, 300, 200, 120, 60, 28];
    const mkEv16 = (pNum: string) => ({
      version: "standard60-v16" as const, pairedCells: 20, meanExcess: 0, ceiling: 100, reason: "color" as const,
      method: "exact-histogram" as const, seed: null, permutations: 1, pNumerator: pNum, pDenominator: "4000",
      omnibusP: Number(pNum) / 4000, statScore: 2, withinZ: 1.5, crossZ: 1.5, dispZ: 0, dispRandZ: 0, pairNormZ: 0,
    });
    for (let i = 0; i < cuts.length; i++) {
      expect(standardScoreDeduction(92, 0, mkEv16(String(cuts[i])))).toBe(i + 1);
      expect(standardScoreDeduction(92, 0, mkEv16(String(cuts[i] + 1)))).toBe(i);
    }

    // 3. Besag-Clifford exact equivalence vs unstopped B=19999 + bit-for-bit parity vs non-flat candidate.ts
    const black3 = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const keys = Object.keys(black3).sort();
    let sRng = 3232;
    const nxt = () => { sRng = (Math.imul(sRng, 1664525) + 1013904223) >>> 0; return (sRng >>> 24) * (100 / 255); };
    let sawEarlyStop = false;
    let sawFullRun = false;
    for (let trial = 0; trial < 8; trial++) {
      const shift = trial >= 4 ? 28 : 0;
      const refDepth = trial % 2 === 0 ? 6 : 12;
      const qP: Record<string, (typeof black3)[string]> = {};
      const rP: Record<string, (typeof black3)[string]> = {};
      for (const k of keys) {
        qP[k] = { ...black3[k], rgb_arr: Array.from({ length: 3 }, () => [Math.min(100, nxt() + shift), nxt(), nxt()] as [number, number, number]), n_valid: 3 };
        rP[k] = { ...black3[k], rgb_arr: Array.from({ length: refDepth }, () => [nxt(), nxt(), nxt()] as [number, number, number]), n_valid: refDepth };
      }
      expect(() => verifyV16Parity(qP, rP, 92, 0, 20261232 + trial)).not.toThrow();
      const ev16 = standardScoreEvidence(qP, rP, "standard60-v16", { seed: 20261232 + trial });
      const evUnstopped = standardScoreEvidence(qP, rP, "standard60-v15", { seed: 20261232 + trial, permutations: 19999 });
      expect(ev16.version).toBe("standard60-v16");
      expect(evUnstopped.version).toBe("standard60-v15");
      if (ev16.version === "standard60-v16" && evUnstopped.version === "standard60-v15") {
        expect(standardScoreDeduction(92, 0, ev16)).toBe(
          standardScoreDeduction(92, 0, { ...evUnstopped, version: "standard60-v16" }),
        );
        if (ev16.permutations < 19999) {
          sawEarlyStop = true;
          expect(ev16.omnibusP).toBeGreaterThan(0.125);
        } else {
          sawFullRun = true;
          expect(ev16.pNumerator).toBe(evUnstopped.pNumerator);
          expect(ev16.pDenominator).toBe(evUnstopped.pDenominator);
        }
      }
    }
    expect(sawEarlyStop || sawFullRun).toBe(true);

    // 4. Non-monochromatic MC replay idempotence (proves zero MC re-permutation during signature replay!)
    const nonMonoSamples: ProbeSample[] = [];
    const nonMonoRefSamples: ProbeSample[] = [];
    for (const task_id of tasks) {
      for (const lang of ["en", "zh"] as const) {
        const format = task_id.startsWith("hex_") ? ("hex" as const) : ("rgb_triplet" as const);
        const mk = (rgb: [number, number, number], rep: number): ProbeSample => {
          const raw_text = format === "hex" ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("") : rgb.join(",");
          return { task_id, lang, rep, temperature: 1, trial_key: `${task_id}|${lang}|${rep}`, format, raw_text, parsed: parseColorResponse(raw_text, format) };
        };
        nonMonoSamples.push(mk([10, 20, 30], 1), mk([14, 24, 34], 2), mk([18, 28, 38], 3));
        nonMonoRefSamples.push(mk([10, 20, 30], 1), mk([16, 26, 36], 2), mk([22, 32, 42], 3), mk([12, 22, 32], 4), mk([19, 29, 39], 5), mk([25, 35, 45], 6));
      }
    }
    const nmModel = samplesToReferenceModel(nonMonoRefSamples, { id: "vendor/nonmono-v16", isCustom: false });
    const nmLib = { models: [nmModel], modelCount: 1, version: "test", protocol: "rgb100", generatedAt: "" };
    const ignoredSig = { status: "ignored_by_proxy" } as ThinkingSignatureCheckResult;
    const strictSig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const forgedSig = { status: "forged_uuid_signature" } as ThinkingSignatureCheckResult;
    const repMc = await verifyEndpoint({
      library: nmLib, samples: nonMonoSamples, thresholds, claimedModel: nmModel.id, stage: "stage1", plannedCalls: 60,
      standardScorePolicy: "standard60-v16", signatureCheck: ignoredSig,
    });
    expect(repMc.scoreBreakdown?.standardScore?.version).toBe("standard60-v16");
    if (repMc.scoreBreakdown?.standardScore?.version === "standard60-v16") {
      expect(repMc.scoreBreakdown.standardScore.method).toBe("mc-stratified");
    }
    const replayedMc = applySignatureCheckToReport(
      applySignatureCheckToReport(applySignatureCheckToReport(repMc, strictSig), forgedSig),
      ignoredSig,
    );
    expect(replayedMc).toEqual(repMc);
    const d16 = diagnoseV16(groupSamplesByCell(nonMonoSamples), groupSamplesByCell(nonMonoRefSamples), { seed: 42 });
    expect(d16.method).toBe("mc-stratified");
  });
});
