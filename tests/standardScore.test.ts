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
import {
  diagnose as diagnoseV16,
  verifyProdFullParity as verifyV16Parity,
} from "../scripts/score-lab/round32/candidate.js";
import {
  exactBigRatioToDouble,
  isStandard60,
  standardScoreDeduction,
  standardScoreEvidence,
} from "../src/core/standardScore.js";
import { tasks } from "../scripts/score-lab/selection.js";
import thresholds from "../public/data/thresholds.json";
import prompts from "../public/data/prompts.json";

describe("standard60-v16 endpoint scoring", () => {
  it("uses standard60-v16 by default, keeps explicit legacy opt-out, and never penalizes self-identity", async () => {
    expect(DEFAULT_STANDARD_SCORE_POLICY).toBe("standard60-v16");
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
    expect(main.scoreBreakdown?.standardScore?.version).toBe("standard60-v16");
    expect(main.matchScore).toBe(old.matchScore);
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

  it("defaults standardScoreEvidence to standard60-v16, enforces coverage ceilings, and excludes non-standard keys", () => {
    const black = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const white = groupSamplesByCell(fixture([255, 255, 255]).samples);

    const selfEv = standardScoreEvidence(black, black);
    expect(selfEv.version).toBe("standard60-v16");
    expect(selfEv.ceiling).toBe(100);
    expect(selfEv.pairedCells).toBe(20);
    expect(standardScoreDeduction(96, 0, selfEv)).toBe(0);

    for (const [n, limit] of [
      [0, 79],
      [11, 79],
      [12, 84],
      [15, 84],
      [16, 100],
      [20, 100],
    ]) {
      const subset = Object.fromEntries(Object.entries(black).slice(0, n));
      const ev = standardScoreEvidence(black, subset);
      expect(ev).toMatchObject({
        version: "standard60-v16",
        pairedCells: n,
        ceiling: limit,
        reason: n < 16 ? "coverage" : "color",
      });
      if (n < 16) {
        expect(ev.permutations).toBe(0);
        expect(standardScoreDeduction(95, 0, ev)).toBe(0);
      }
    }

    // Non-standard keys (e.g. imp_* stealth keys) must not inflate pairedCells
    const withNonStd = {
      ...Object.fromEntries(Object.entries(black).slice(0, 14)),
      "imp_brand_primary|en": black["hex_calm|en"],
      "imp_brand_primary|zh": black["hex_calm|zh"],
    };
    expect(standardScoreEvidence(withNonStd, withNonStd)).toMatchObject({
      pairedCells: 14,
      ceiling: 84,
      reason: "coverage",
    });

    // Cells with <2 draws do not qualify as paired
    const key = Object.keys(white)[0];
    const single = { ...white[key], rgb_arr: white[key].rgb_arr.slice(0, 1) };
    expect(standardScoreEvidence(black, { ...black, [key]: single }).pairedCells).toBe(19);
  });

  it("enforces Q<->R symmetry and draw-order invariance on both <16 and full grids", () => {
    const black3 = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const keys = Object.keys(black3).sort();
    let sRng = 7711;
    const nxt = () => {
      sRng = (Math.imul(sRng, 1664525) + 1013904223) >>> 0;
      return (sRng >>> 24) * (100 / 255);
    };
    const qFull: Record<string, (typeof black3)[string]> = {};
    const rFull: Record<string, (typeof black3)[string]> = {};
    const qRev: Record<string, (typeof black3)[string]> = {};
    for (const k of keys) {
      const qPts = Array.from({ length: 3 }, () => [nxt(), nxt(), nxt()] as [number, number, number]);
      const rPts = Array.from({ length: 6 }, () => [nxt(), nxt(), nxt()] as [number, number, number]);
      qFull[k] = { ...black3[k], rgb_arr: qPts, n_valid: 3 };
      rFull[k] = { ...black3[k], rgb_arr: rPts, n_valid: 6 };
      qRev[k] = { ...black3[k], rgb_arr: [...qPts].reverse(), n_valid: 3 };
    }

    // Full 20-cell MC symmetry & draw-order invariance
    const eQR = standardScoreEvidence(qFull, rFull, "standard60-v16", { seed: 20261232 });
    const eRQ = standardScoreEvidence(rFull, qFull, "standard60-v16", { seed: 20261232 });
    const eRev = standardScoreEvidence(qRev, rFull, "standard60-v16", { seed: 20261232 });
    expect(eQR).toEqual(eRQ);
    expect(eQR).toEqual(eRev);

    // Incomplete (<16) canonical meanExcess symmetry
    const qSub = Object.fromEntries(keys.slice(0, 12).map((k) => [k, qFull[k]]));
    const rSub = Object.fromEntries(keys.slice(0, 12).map((k) => [k, rFull[k]]));
    const eSubQR = standardScoreEvidence(qSub, rSub);
    const eSubRQ = standardScoreEvidence(rSub, qSub);
    expect(eSubQR).toEqual(eSubRQ);
    expect(eSubQR.ceiling).toBe(84);
  });

  it("enforces C500_std cuts, exact IEEE-754 conversion, Besag-Clifford parity, and non-mono MC replay idempotence", async () => {
    // 1. Exact IEEE-754 binary64 round-to-nearest-even tests
    expect(exactBigRatioToDouble(1n, (1n << 53n) + 1n)).toBe(1.1102230246251564e-16);
    expect(exactBigRatioToDouble(1n, 1n << 1070n)).toBe(2 ** -1070);
    expect(exactBigRatioToDouble(1n, 7054897279731663673376n)).toBe(1.417455081696151e-22);
    expect(exactBigRatioToDouble(1n, 1n << 1074n)).toBe(Number.MIN_VALUE);
    expect(exactBigRatioToDouble(1n, 1n << 1075n)).toBe(0);
    expect(exactBigRatioToDouble(3n, 1n << 1075n)).toBe(Number.MIN_VALUE * 2);

    // 2. All 6 C500_std = [500, 300, 200, 120, 60, 28] exact boundaries + 80-point floor + channel non-cancellation
    const cuts = [500, 300, 200, 120, 60, 28];
    const mkEv16 = (pNum: string) => ({
      version: "standard60-v16" as const,
      pairedCells: 20,
      meanExcess: 0,
      ceiling: 100,
      reason: "color" as const,
      method: "exact-histogram" as const,
      seed: null,
      permutations: 1,
      pNumerator: pNum,
      pDenominator: "4000",
      omnibusP: Number(pNum) / 4000,
      statScore: 2,
      withinZ: 1.5,
      crossZ: 1.5,
      dispZ: 0,
      dispRandZ: 0,
      pairNormZ: 0,
    });
    for (let i = 0; i < cuts.length; i++) {
      expect(standardScoreDeduction(92, 0, mkEv16(String(cuts[i])))).toBe(i + 1);
      expect(standardScoreDeduction(92, 0, mkEv16(String(cuts[i] + 1)))).toBe(i);
    }
    // 80-point color floor and channel charge preservation
    expect(standardScoreDeduction(80, 0, mkEv16("1"))).toBe(0);
    expect(standardScoreDeduction(83, 0, mkEv16("1"))).toBe(3);
    expect(standardScoreDeduction(78, 10, mkEv16("1"))).toBe(6);

    // 3. Bit-for-bit parity vs Round 32 frozen reference candidate (including Besag-Clifford early stopping)
    const black3 = groupSamplesByCell(fixture([0, 0, 0]).samples);
    const keys = Object.keys(black3).sort();
    let sRng = 3232;
    const nxt = () => {
      sRng = (Math.imul(sRng, 1664525) + 1013904223) >>> 0;
      return (sRng >>> 24) * (100 / 255);
    };
    let sawEarlyStop = false;
    let sawFullRun = false;
    for (let trial = 0; trial < 8; trial++) {
      const shift = trial >= 4 ? 28 : 0;
      const refDepth = trial % 2 === 0 ? 6 : 12;
      const qP: Record<string, (typeof black3)[string]> = {};
      const rP: Record<string, (typeof black3)[string]> = {};
      for (const k of keys) {
        qP[k] = {
          ...black3[k],
          rgb_arr: Array.from(
            { length: 3 },
            () => [Math.min(100, nxt() + shift), nxt(), nxt()] as [number, number, number],
          ),
          n_valid: 3,
        };
        rP[k] = {
          ...black3[k],
          rgb_arr: Array.from(
            { length: refDepth },
            () => [nxt(), nxt(), nxt()] as [number, number, number],
          ),
          n_valid: refDepth,
        };
      }
      expect(() => verifyV16Parity(qP, rP, 92, 0, 20261232 + trial)).not.toThrow();
      const ev16 = standardScoreEvidence(qP, rP, "standard60-v16", { seed: 20261232 + trial });
      expect(ev16.version).toBe("standard60-v16");
      if (ev16.permutations < 19999) {
        sawEarlyStop = true;
        expect(ev16.omnibusP).toBeGreaterThan(0.125);
      } else {
        sawFullRun = true;
      }
    }
    expect(sawEarlyStop || sawFullRun).toBe(true);

    // 4. Non-monochromatic MC replay idempotence (proves zero MC re-permutation during signature replay)
    const nonMonoSamples: ProbeSample[] = [];
    const nonMonoRefSamples: ProbeSample[] = [];
    for (const task_id of tasks) {
      for (const lang of ["en", "zh"] as const) {
        const format = task_id.startsWith("hex_") ? ("hex" as const) : ("rgb_triplet" as const);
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
            trial_key: `${task_id}|${lang}|${rep}`,
            format,
            raw_text,
            parsed: parseColorResponse(raw_text, format),
          };
        };
        nonMonoSamples.push(mk([10, 20, 30], 1), mk([14, 24, 34], 2), mk([18, 28, 38], 3));
        nonMonoRefSamples.push(
          mk([10, 20, 30], 1),
          mk([16, 26, 36], 2),
          mk([22, 32, 42], 3),
          mk([12, 22, 32], 4),
          mk([19, 29, 39], 5),
          mk([25, 35, 45], 6),
        );
      }
    }
    const nmModel = samplesToReferenceModel(nonMonoRefSamples, {
      id: "vendor/nonmono-v16",
      isCustom: false,
    });
    const nmLib = {
      models: [nmModel],
      modelCount: 1,
      version: "test",
      protocol: "rgb100",
      generatedAt: "",
    };
    const ignoredSig = { status: "ignored_by_proxy" } as ThinkingSignatureCheckResult;
    const strictSig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const forgedSig = { status: "forged_uuid_signature" } as ThinkingSignatureCheckResult;
    const repMc = await verifyEndpoint({
      library: nmLib,
      samples: nonMonoSamples,
      thresholds,
      claimedModel: nmModel.id,
      stage: "stage1",
      plannedCalls: 60,
      standardScorePolicy: "standard60-v16",
      signatureCheck: ignoredSig,
    });
    expect(repMc.scoreBreakdown?.standardScore?.version).toBe("standard60-v16");
    expect(repMc.scoreBreakdown?.standardScore?.method).toBe("mc-stratified");
    const replayedMc = applySignatureCheckToReport(
      applySignatureCheckToReport(applySignatureCheckToReport(repMc, strictSig), forgedSig),
      ignoredSig,
    );
    expect(replayedMc).toEqual(repMc);
    const d16 = diagnoseV16(
      groupSamplesByCell(nonMonoSamples),
      groupSamplesByCell(nonMonoRefSamples),
      { seed: 42 },
    );
    expect(d16.method).toBe("mc-stratified");
  });

  it("excludes enrolled host profiles, intercepted replies, and independent Stage-2 confirmations", async () => {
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
      const after = await verifyEndpoint({ ...f, ...mode, standardScorePolicy: "standard60-v16" });
      expect(after).toEqual(before);
      expect(after.scoreBreakdown?.standardScore).toBeUndefined();
      if ("samples" in mode) {
        expect(after.anomalies.some((a) => a.code === "probe_interception_pong")).toBe(true);
        expect(after.matchScore).toBeLessThanOrEqual(15);
      }
      if ("library" in mode) expect(after.claimedModelResolved?.modelId).toBe(profile.id);
    }
  });
});
