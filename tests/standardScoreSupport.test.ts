import { describe, expect, it } from "vitest";
import {
  applySignatureCheckToReport,
  computeDualTrackCompositeScore,
  groupSamplesByCell,
  samplesToReferenceModel,
  verifyEndpoint,
  type ThinkingSignatureCheckResult,
} from "../src/core/index.js";
import { standardScoreDeduction, standardScoreEvidence } from "../src/core/standardScore.js";
import { standardFixture as fixture } from "./fixtures/standardScore.js";
import {
  diagnose as diagnose10,
  scoreCandidate as score10,
} from "../scripts/score-lab/round21/candidate.js";
import {
  diagnose as diagnose9,
  scoreCandidate as score9,
} from "../scripts/score-lab/round20/candidate.js";
import {
  diagnose as diagnose8,
  scoreCandidate as score8,
} from "../scripts/score-lab/round19/candidate.js";
import {
  diagnose as diagnose7,
  scoreCandidate as score7,
} from "../scripts/score-lab/round18/candidate.js";
import { diagnose, scoreCandidate } from "../scripts/score-lab/round17/candidate.js";

describe.each([
  "standard60-v6",
  "standard60-v7",
  "standard60-v8",
  "standard60-v9",
  "standard60-v10",
] as const)("%s support", (policy) => {
  function polarized() {
    const a = fixture([0, 0, 255]),
      b = fixture([0, 255, 255]);
    // Swapping the majority on alternating cells creates high dispersion
    // without a recurring shift in one direction.
    const samples = a.samples.map((s, i) => (s.lang === "en" ? s : b.samples[i]));
    const ref = b.samples.map((s, i) => (s.lang === "en" ? s : a.samples[i]));
    const model = samplesToReferenceModel(ref, { id: "fixture/colors", isCustom: false });
    return {
      ...a,
      claimedModel: model.id,
      samples,
      library: { ...a.library, models: [model] },
      standardScorePolicy: policy,
      locale: "zh-CN" as const,
    };
  }

  function isolatedRandom() {
    const f = fixture([0, 0, 0]);
    const changed = fixture([255, 255, 0]).samples;
    const ref = f.samples.map((s, i) =>
      s.task_id === "rgb_random" && s.lang === "zh" ? changed[i] : s,
    );
    const model = samplesToReferenceModel(ref, { id: "fixture/random", isCustom: false });
    return {
      ...f,
      claimedModel: model.id,
      library: { ...f.library, models: [model] },
      standardScorePolicy: policy,
      locale: "zh-CN" as const,
    };
  }
  it("bounds only the additional loss at 84 and never discounts a channel charge", () => {
    const q = groupSamplesByCell(fixture().samples);
    const ev = standardScoreEvidence(q, q, policy);
    if (ev.version !== policy) throw Error("policy mismatch");
    const variants = [
      { spread: 0.25, gap: 0.5, recurrence: 0.6, languageGap: 0.1 },
      { repeat: 0.5 },
      { target: 90 },
      { normZ: 4 },
      { spread: 0.25, repeat: 0.5, target: 90, normZ: 4 },
    ];
    for (const variant of variants) {
      const e = { ...ev, ...variant };
      for (let color = 55; color <= 100; color++) {
        const loss = standardScoreDeduction(color, 0, e);
        expect(loss).toBeGreaterThanOrEqual(0);
        expect(loss).toBeLessThanOrEqual(Math.min(6, Math.max(0, color - (e.normZ ? 80 : 84))));
        for (const charge of [3, 10, 15])
          expect(standardScoreDeduction(color - charge, charge, e)).toBe(loss);
      }
      expect(standardScoreDeduction(100, 0, e)).toBe(6);
    }
    expect(standardScoreDeduction(98, 0, { ...ev, target: 95.5 })).toBe(3);
    expect(standardScoreDeduction(95, 0, { ...ev, target: 95.5 })).toBe(0);
    expect(standardScoreDeduction(83, 0, { ...ev, normZ: 5 })).toBe(3);
  });

  it("agrees with the frozen calculation across unequal depths, holes and reordered colors", () => {
    const q = groupSamplesByCell(polarized().samples);
    const reverse = Object.fromEntries(
      Object.entries(q)
        .reverse()
        .map(([k, cell]) => [k, { ...cell, rgb_arr: [...cell.rgb_arr].reverse() }]),
    );
    for (const same of [q, reverse]) {
      const e = standardScoreEvidence(q, same, policy);
      expect(standardScoreDeduction(100, 0, e)).toBe(0);
    }
    for (const depth of [2, 3, 6, 9, 12]) {
      const ref = groupSamplesByCell(
        fixture(Array.from({ length: depth }, (_, i) => (i % 3 === 0 ? 0 : 255))).samples,
      );
      for (const n of [11, 12, 15, 16, 18, 20]) {
        const r = Object.fromEntries(Object.entries(ref).slice(0, n));
        const d = diagnose(q, r);
        const d7 = diagnose7(q, r);
        const d8 = diagnose8(q, r);
        const d9 = diagnose9(q, r);
        const d10 = diagnose10(q, r);
        const e = standardScoreEvidence(q, r, policy);
        expect(e.version).toBe(policy);
        expect(e.pairedCells).toBe(n);
        const flipped = standardScoreEvidence(r, q, policy);
        for (const charge of [0, 10])
          for (let before = 75 - charge; before <= 100 - charge; before++) {
            const visible = Math.min(before, e.ceiling - charge);
            const loss = standardScoreDeduction(visible, charge, e);
            expect(visible - loss).toBe(
              policy === "standard60-v10"
                ? score10(before, charge, d10)
                : policy === "standard60-v9"
                  ? score9(before, charge, d9)
                  : policy === "standard60-v8"
                    ? score8(before, charge, d8)
                    : policy === "standard60-v7"
                      ? score7(before, charge, d7)
                      : scoreCandidate(before, charge, d),
            );
            expect(standardScoreDeduction(visible, charge, flipped)).toBe(loss);
          }
      }
    }
  });

  it("preserves rankings, arithmetic and signature replay for an additional deduction", async () => {
    const opts = policy === "standard60-v6" ? polarized() : isolatedRandom();
    const old = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v5" });
    const next = await verifyEndpoint(opts);
    expect(next.verdict).toBe("match");
    expect(next.matchScore).toBeLessThan(old.matchScore);
    expect(next.topCandidates).toEqual(old.topCandidates);
    expect(next.attributionGate).toEqual(old.attributionGate);
    expect(next.recommendStage2).toBe(old.recommendStage2);
    expect(next.permutationPValue).toBe(old.permutationPValue);
    expect(next.headline).toContain(String(next.matchScore));
    const b = next.scoreBreakdown!;
    expect(
      b.adjustments.reduce((s, a) => Math.min(a.cap ?? Infinity, s + a.delta), b.baseColorScore),
    ).toBe(next.matchScore);
    expect(b.adjustments.filter((a) => a.code === "standard60_agreement")).toHaveLength(1);
    const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const restored = JSON.parse(JSON.stringify(next));
    const signed = applySignatureCheckToReport(restored, sig);
    expect(signed).toEqual(await verifyEndpoint({ ...opts, signatureCheck: sig }));
    expect(applySignatureCheckToReport(signed, sig)).toEqual(signed);
    for (const status of ["forged_uuid_signature", "ignored_by_proxy", "verified_strict"] as const) {
      const check = { status } as ThinkingSignatureCheckResult;
      const replayed = applySignatureCheckToReport(restored, check);
      expect(replayed).toEqual(await verifyEndpoint({ ...opts, signatureCheck: check }));
      expect(applySignatureCheckToReport(replayed, check)).toEqual(replayed);
    }
    const alternative = { ...opts.library.models[0], id: "other/ref" };
    for (const models of [
      [alternative, opts.library.models[0]],
      [opts.library.models[0], alternative],
    ]) {
      const report = await verifyEndpoint({
        ...opts,
        library: { ...opts.library, models, modelCount: 2 },
        topK: 1,
      });
      expect(report.scoreBreakdown?.standardScore).toEqual(b.standardScore);
    }
    for (const status of [
      "verified_match",
      "suspected_anti_probe",
      "base_match_with_prompt_offset",
    ] as const) {
      const combine = (standardReport: typeof next) =>
        computeDualTrackCompositeScore({
          status,
          standardReport,
          stealthReport: old,
          locale: "zh-CN",
        });
      expect(combine(next)).toEqual(combine(old));
    }
  });
});

describe("standard60-v7 controls", () => {
  it("requires all four random cells for an isolated difference and treats equal spread gently", () => {
    const q = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const r = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const k = "rgb_random|zh";
    r[k] = groupSamplesByCell(fixture([255, 255, 0]).samples)[k];
    const ev = standardScoreEvidence(q, r, "standard60-v7");
    if (ev.version !== "standard60-v7") throw Error("policy mismatch");
    expect(ev.contrast).toBeGreaterThan(0);
    delete r["hex_random|en"];
    expect(standardScoreEvidence(q, r, "standard60-v7")).toMatchObject({ contrast: 0, pairedCells: 19 });
    const onlySpread = { ...ev, spread: 0.3, gap: 0, repeat: 0, normZ: 0, contrast: 0, target: 100 };
    expect(standardScoreDeduction(99, 0, onlySpread)).toBe(0);
    expect(standardScoreDeduction(99, 0, { ...onlySpread, gap: 0.2 })).toBe(3);
    expect(standardScoreDeduction(99, 0, { ...onlySpread, gap: 0.5 })).toBe(6);
  });
});

describe("standard60-v8 recurrence", () => {
  const policy = "standard60-v8" as const;
  it("uses different draws, equal cell weights and exact frequencies at unequal depths", () => {
    const q = groupSamplesByCell(fixture([0, 0, 255]).samples);
    const ref = groupSamplesByCell(fixture([0, 255, 255, 0, 255, 255]).samples);
    for (const n of [16, 19, 20]) {
      const r = Object.fromEntries(Object.entries(ref).slice(0, n));
      const ev = standardScoreEvidence(q, r, policy);
      if (ev.version !== policy) throw Error("policy mismatch");
      expect(ev.recurrence).toBeCloseTo((Math.sqrt((1 / 3) * (14 / 30)) * n) / 20, 12);
      expect(ev.difference).toBeCloseTo(n / 180, 12);
      const expected = diagnose8(q, r);
      expect(ev.difference).toBeCloseTo(expected.difference, 12);
      expect(ev.recurrence).toBeCloseTo(expected.recurrence, 12);
    }
    const twice = groupSamplesByCell(fixture([0, 0, 255, 0, 0, 255]).samples);
    const unchanged = standardScoreEvidence(q, twice, policy);
    expect(unchanged).toMatchObject({ difference: 0 });
    expect(standardScoreDeduction(100, 0, unchanged)).toBe(0);
  });

  it("limits spread alone without canceling v5 or unrelated adjustments", () => {
    const q = groupSamplesByCell(fixture().samples);
    const ev = standardScoreEvidence(q, q, policy);
    if (ev.version !== policy) throw Error("policy mismatch");
    const varying = { ...ev, spread: 0.28, gap: 0.4, recurrence: 0.23, difference: 0.17 };
    expect(standardScoreDeduction(90, 0, varying)).toBe(0);
    expect(standardScoreDeduction(90, 0, { ...varying, difference: 0.215 })).toBe(3);
    expect(standardScoreDeduction(90, 0, { ...varying, difference: 0.3 })).toBe(6);
    expect(standardScoreDeduction(90, 0, { ...varying, normZ: 3 })).toBe(5);
    expect(standardScoreDeduction(90, 0, { ...varying, contrast: 0.04 })).toBe(6);
    expect(standardScoreDeduction(85, 0, { ...varying, repeat: 0.8 })).toBe(1);
  });

  it("does not use the single-cell contrast if a random-color language is missing", () => {
    const q = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const r = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const k = "rgb_random|zh";
    r[k] = groupSamplesByCell(fixture([255, 255, 0]).samples)[k];
    const ev = standardScoreEvidence(q, r, policy);
    if (ev.version !== policy) throw Error("policy mismatch");
    expect(ev.contrast).toBeGreaterThan(0);
    delete r["hex_random|zh"];
    expect(standardScoreEvidence(q, r, policy)).toMatchObject({ contrast: 0, pairedCells: 19 });
  });
});

describe.each([
  "standard60-v8",
  "standard60-v9",
  "standard60-v10",
  "standard60-v11",
  "standard60-v12",
  "standard60-v13",
  "standard60-v14",
  "standard60-v15",
] as const)(
  "%s eligibility at the endpoint",
  (policy) => {
    it("excludes enrolled host profiles, intercepted replies and independent confirmation", async () => {
      const f = fixture([0, 0, 0]);
      const profile = samplesToReferenceModel(f.samples, {
        id: f.claimedModel + "@agent:example",
        agentEnrollment: {
          sourceType: "subagent_enrollment",
          baseModelId: f.claimedModel,
          agentName: "example",
          subscriptionTier: "test",
          enrolledAt: "2026-01-01",
        },
      });
      for (const mode of [
        { library: { ...f.library, models: [profile] }, claimedModel: profile.id },
        { samples: f.samples.map((s, i) => (i ? s : { ...s, response_id: "msg_ping_example" })) },
        { stage: "stage2" as const, stage2Mode: "independent" as const },
      ]) {
        const before = await verifyEndpoint({ ...f, ...mode, standardScorePolicy: "legacy" });
        const after = await verifyEndpoint({ ...f, ...mode, standardScorePolicy: policy });
        expect(after).toEqual(before);
        expect(after.scoreBreakdown?.standardScore).toBeUndefined();
        if ("samples" in mode) {
          expect(after.anomalies.some((a) => a.code === "probe_interception_pong")).toBe(true);
          expect(after.matchScore).toBeLessThanOrEqual(15);
        }
        if ("library" in mode) expect(after.claimedModelResolved?.modelId).toBe(profile.id);
      }
    });

    it("replays the saved policy even after changing the default", async () => {
      const f = fixture();
      const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
      for (const standardScorePolicy of ["legacy", "standard60-v3", "standard60-v5", policy] as const) {
        const opts = { ...f, standardScorePolicy };
        const archived = JSON.parse(JSON.stringify(await verifyEndpoint(opts)));
        const offline = applySignatureCheckToReport(archived, sig);
        const savedEv = archived.scoreBreakdown?.standardScore;
        expect(offline.scoreBreakdown?.standardScore).toEqual(savedEv);
        const replaySeed =
          (savedEv?.version === "standard60-v13" ||
            savedEv?.version === "standard60-v14" ||
            savedEv?.version === "standard60-v15") &&
          typeof savedEv.seed === "number"
            ? savedEv.seed
            : undefined;
        expect(offline).toEqual(
          await verifyEndpoint({
            ...opts,
            ...(replaySeed !== undefined ? { standardScoreSeed: replaySeed } : {}),
            signatureCheck: sig,
          }),
        );
      }
    });
  },
);

describe("standard60-v9 paired prompts", () => {
  const policy = "standard60-v9" as const;
  it("pools prompt pairs without self-hits and leaves missing pairs empty", () => {
    const left = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const right = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const changed = groupSamplesByCell(fixture([255, 255, 255]).samples);
    right["hex_favorite|zh"] = changed["hex_favorite|zh"];
    const ev = standardScoreEvidence(left, right, policy);
    if (ev.version !== policy) throw Error("policy mismatch");
    expect(ev.languageGap).toBeCloseTo(0.5 / 7, 12);
    expect(ev.formatGap).toBeCloseTo(0.5 / 6, 12);
    expect(ev.formatSpread).toBeCloseTo(18 / 30, 12);
    const reversed = standardScoreEvidence(right, left, policy);
    expect(reversed).toMatchObject({
      languageGap: ev.languageGap,
      formatGap: ev.formatGap,
      formatSpread: ev.formatSpread,
    });
    delete right["hex_favorite|en"];
    const partial = standardScoreEvidence(left, right, policy);
    expect(partial).toMatchObject({ pairedCells: 19, languageGap: 0, formatGap: ev.formatGap });
    delete right["rgb_favorite|zh"];
    expect(standardScoreEvidence(left, right, policy)).toMatchObject({
      pairedCells: 18,
      languageGap: 0,
      formatGap: 0,
      formatSpread: 0,
    });
  });

  it("checks repeat and spread together, without stacking or changing the v5 floor", () => {
    const q = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const ev = standardScoreEvidence(q, q, policy);
    if (ev.version !== policy) throw Error("policy mismatch");
    expect(standardScoreDeduction(98, 0, { ...ev, formatGap: 0.12 })).toBe(0);
    expect(standardScoreDeduction(98, 0, { ...ev, formatSpread: 0.5 })).toBe(0);
    const both = { ...ev, formatGap: 0.12, formatSpread: 0.5 };
    expect(standardScoreDeduction(98, 0, both)).toBe(5);
    expect(standardScoreDeduction(88, 0, both)).toBe(4);
    expect(standardScoreDeduction(78, 10, both)).toBe(4);
    expect(standardScoreDeduction(98, 0, { ...both, normZ: 3 })).toBe(5);
    expect(standardScoreDeduction(83, 0, { ...both, normZ: 4 })).toBe(3);
    const diffuse = { ...ev, spread: 0.22, gap: 0.5 };
    expect(standardScoreDeduction(99, 0, diffuse)).toBe(0);
    expect(standardScoreDeduction(99, 0, { ...diffuse, languageGap: 0.025 })).toBe(3);
  });

  it("does not penalize replayed answer multisets after permutations across cells or draws", () => {
    const q = groupSamplesByCell(fixture([0, 0, 255]).samples);
    const r = Object.fromEntries(
      Object.entries(q)
        .reverse()
        .map(([key, cell]) => [key, { ...cell, rgb_arr: [...cell.rgb_arr].reverse() }]),
    );
    const e = standardScoreEvidence(q, r, policy);
    expect(e).toMatchObject({ languageGap: 0, formatGap: 0, formatSpread: 0 });
    expect(standardScoreDeduction(100, 0, e)).toBe(0);
  });
});

describe("standard60-v10 medium-scale HEX agreement", () => {
  const policy = "standard60-v10" as const;
  it("checks only matched HEX cells, with fixed denominators across missing prompts", () => {
    const q = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const r = groupSamplesByCell(fixture([0, 0, 0, 0, 0, 0]).samples);
    const distant = groupSamplesByCell(fixture([255, 255, 255, 255, 255, 255]).samples);
    r["rgb_warm|zh"] = distant["rgb_warm|zh"];
    const value = () => {
      const ev = standardScoreEvidence(q, r, policy);
      if (ev.version !== policy) throw Error("policy mismatch");
      return ev.hexMismatch;
    };
    expect(value()).toBe(0);
    r["hex_favorite|en"] = distant["hex_favorite|en"];
    expect(value()).toBeCloseTo(1 / 14, 12);
    delete r["hex_random|en"];
    expect(value()).toBeCloseTo(1 / 14, 12);
    delete r["hex_favorite|en"];
    expect(value()).toBe(0);
  });

  it("caps the extra HEX check at three and charges the strongest adjustment once", () => {
    const q = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const ev = standardScoreEvidence(q, q, policy);
    if (ev.version !== policy) throw Error("policy mismatch");
    const loss = (hexMismatch: number, normZ = 0) =>
      standardScoreDeduction(94, 0, { ...ev, hexMismatch, normZ });
    expect(loss(0.135)).toBe(0);
    expect(loss(0.145)).toBe(2);
    expect(loss(0.3)).toBe(3);
    expect(loss(0.3, 2)).toBe(3);
    expect(loss(0.3, 4)).toBe(6);
    expect(standardScoreDeduction(75, 10, { ...ev, hexMismatch: 0.3 })).toBe(1);
  });
});
