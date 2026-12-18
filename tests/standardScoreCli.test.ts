import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  DEFAULT_STANDARD_SCORE_POLICY,
  loadReferenceLibrary,
  mergeCustomBaselines,
  parseColorResponse,
  samplesToReferenceModel,
  verifyEndpoint,
  type ProbeSample,
} from "../src/core/index.js";
import thresholds from "../public/data/thresholds.json";

type Job = { taskId: string; lang: string; rep: number; trialKey: string };

it("scores the same 60 external answers in the shipped CLI and the Web core offline", async () => {
  const temp = mkdtempSync(join(tmpdir(), "standard60-cli-"));
  try {
    const id = "local/control";
    const planFile = join(temp, "plan.json");
    const base = join(temp, "baselines.json");
    const input = join(temp, "responses.json");
    const markdown = join(temp, "summary.md");
    const run = (...args: string[]) =>
      execFileSync(
        process.execPath,
        ["skills/modelprism/scripts/modelprism.mjs", ...args, "--baselines-file", base, "--quiet"],
        { encoding: "utf8", maxBuffer: 8_000_000 },
      );
    run("plan", "--preset", "standard", "--claimed", id, "--out", planFile);
    const { jobs }: { jobs: Job[] } = JSON.parse(readFileSync(planFile, "utf8"));
    expect(jobs).toHaveLength(60);
    const make = (j: Job, reference: boolean): ProbeSample => {
      const format = j.taskId.startsWith("hex") ? "hex" : "rgb_triplet";
      const white = reference && j.taskId === "rgb_random" && j.lang === "zh" && j.rep < 3;
      const raw_text = format === "hex" ? "#000000" : white ? "255,255,255" : "0,0,0";
      return {
        task_id: j.taskId,
        lang: j.lang,
        rep: j.rep,
        temperature: 1,
        trial_key: j.trialKey,
        format,
        raw_text,
        parsed: parseColorResponse(raw_text, format),
      };
    };
    const samples = jobs.map((j) => make(j, false));
    const ref = samplesToReferenceModel(
      jobs.map((j) => make(j, true)),
      { id, isCustom: true },
    );
    const library = mergeCustomBaselines(await loadReferenceLibrary(), [ref]);
    writeFileSync(base, JSON.stringify([ref]));
    writeFileSync(
      input,
      JSON.stringify(samples.map((s) => ({ trialKey: s.trial_key, rawText: s.raw_text }))),
    );
    const actual = JSON.parse(
      run(
        "score",
        "--input",
        input,
        "--plan",
        planFile,
        "--source-mode",
        "external_samples",
        "--claimed",
        id,
        "--report-md",
        markdown,
      ),
    );
    const expected = await verifyEndpoint({
      library,
      samples,
      thresholds,
      plannedCalls: 60,
      stage: "stage1",
      claimedModel: id,
      locale: "zh-CN",
    });
    expect(actual.plannedCalls).toBe(60);
    expect(actual.report.verdict).toBe("match");
    expect(actual.report.verdict).toBe(expected.verdict);
    expect(actual.report.matchScore).toBe(expected.matchScore);
    expect(actual.report.scoreBreakdown.standardScore?.version).toBe(DEFAULT_STANDARD_SCORE_POLICY);
    expect(actual.report.scoreBreakdown.adjustments.map((a: { code: string }) => a.code)).toEqual(
      expected.scoreBreakdown!.adjustments.map((a) => a.code),
    );
    expect(readFileSync(markdown, "utf8")).toContain(String(expected.matchScore));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
