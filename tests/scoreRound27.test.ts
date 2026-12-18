import { describe, expect, it } from "vitest";
import { verifyLegacy } from "../scripts/score-lab/legacy.js";
import { observe } from "../scripts/score-lab/round27/notice.js";
import { standardFixture } from "./fixtures/standardScore.js";

async function replay(mode: "missing" | "stable" | "variance" | "billing" | "id") {
  const input = standardFixture();
  const samples = input.samples.map((s, i) => ({
    ...s, temperature: 1,
    response_id: mode === "id" ? `${s.rep === 1 ? "resp_" : "chatcmpl-"}${1000 + i}` : undefined,
    usage: mode === "missing" ? undefined : {
      input_tokens: s.rep === 1 && mode === "billing" ? 800 : s.rep === 1 && mode === "variance" ? 160 : 75,
      output_tokens: 8, cached_tokens: 0, reasoning_tokens: 0,
    },
  }));
  const report = await verifyLegacy({ ...input, samples, locale: "zh-CN" });
  return { report, samples };
}

describe("round 27: optional routing notice on an otherwise matching report", () => {
  it.each(["missing", "stable", "variance"] as const)("does not escalate %s billing", async (mode) => {
    const { report, samples } = await replay(mode);
    expect(observe(report, samples)).toMatchObject({ matched: true, high: true, notice: false, varianceOnly: mode === "variance" });
  });

  it.each(["billing", "id"] as const)("keeps the score and request plan for a %s split on identical answers", async (mode) => {
    const { report, samples } = await replay(mode);
    const before = structuredClone(report);
    expect(observe(report, samples)).toMatchObject({ high: true, notice: true, generalSignal: true,
      routingSignal: true, alreadyRechecking: false });
    expect(report).toEqual(before);
    expect(observe({ ...report, verdict: "suspicious", matchScore: 74 }, samples).notice).toBe(false);
    expect(observe({ ...report, insufficientData: true }, samples).notice).toBe(false);
  });
});
