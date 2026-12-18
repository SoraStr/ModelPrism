import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  groupSamplesByCell,
  verifyEndpoint,
  parseColorResponse,
  samplesToReferenceModel,
  applySignatureCheckToReport,
  type ProbeSample,
  type ThinkingSignatureCheckResult,
} from "../../../src/core/index";
import { tasks } from "../selection";
import { standardScoreEvidence, standardScoreDeduction } from "../../../src/core/standardScore";
import { diagnose, scoreCandidate } from "./candidate";
// Seeded local stress check. No network or external corpus is required.
const thresholds = JSON.parse(readFileSync("public/data/thresholds.json", "utf8"));
let seed = 2828;
function uniform() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
function randint(n: number) {
  return Math.floor(uniform() * n);
}
function rgb() {
  return [randint(256), randint(256), randint(256)];
}
let checked = 0,
  fullRun = 0,
  maxDiff = 0,
  scored = 0;
for (let trial = 0; trial < 300; trial++) {
  const palette = Array.from({ length: 1 + randint(6) }, rgb);
  const render = (task_id: string, lang: string, i: number, arr: number[]): ProbeSample => {
    const format = task_id.startsWith("hex") ? "hex" : "rgb_triplet";
    const raw_text =
      format === "hex" ? "#" + arr.map((v) => v.toString(16).padStart(2, "0")).join("") : arr.join(",");
    return {
      task_id,
      lang,
      rep: i + 1,
      trial_key: [task_id, lang, i + 1].join("|"),
      raw_text,
      parsed: parseColorResponse(raw_text, format),
      temperature: 1,
      format,
    };
  };
  const sample: ProbeSample[] = [],
    reference: ProbeSample[] = [];
  for (const task of tasks)
    for (const lang of ["en", "zh"]) {
      const kseed = randint(palette.length);
      const centers = Array.from(
        { length: 3 },
        () => palette[uniform() < 0.7 ? kseed : randint(palette.length)],
      );
      for (let i = 0; i < 3; i++) {
        if (uniform() < 0.05 && trial % 5 === 0) continue;
        sample.push(render(task, lang, i, centers[i]));
      }
      const n = trial % 4 === 0 ? 3 : 2 + randint(12);
      if (trial % 7 === 0 && uniform() < 0.4) continue;
      for (let i = 0; i < n; i++) {
        const xy =
          trial % 4 === 0 ? centers[(i + 1) % 3] : uniform() < 0.1 ? rgb() : centers[randint(3)];
        reference.push(render(task, lang, i, xy));
      }
    }
  const q = groupSamplesByCell(sample),
    ref = groupSamplesByCell(reference);
  const rev = Object.fromEntries(
    Object.entries(q)
      .reverse()
      .map(([k, v]) => [k, { ...v, rgb_arr: [...v.rgb_arr].reverse() }]),
  );
  const ev = standardScoreEvidence(q, ref, "standard60-v10");
  const e2 = standardScoreEvidence(ref, rev, "standard60-v10");
  const d = diagnose(q, ref);
  for (const c of [0, 3, 8, 10, 15]) {
    for (let visible = 60; visible <= 100; visible += 2) {
      const before = visible - c,
        raw = Math.min(before, ev.ceiling - c);
      const newScore = raw - standardScoreDeduction(raw, c, ev);
      const other = raw - standardScoreDeduction(raw, c, e2);
      assert.equal(newScore, other);
      assert.equal(newScore, scoreCandidate(before, c, d));
      if (d.paired >= 16) {
        assert(before - newScore <= 6 && before - newScore >= 0 && Number.isInteger(newScore));
        maxDiff = Math.max(maxDiff, before - newScore);
      }
      checked++;
    }
  }
  if (trial < 48) {
    const model = samplesToReferenceModel(reference, { id: "test/label", isCustom: false });
    const opts = {
      library: { models: [model], modelCount: 1, version: "test", protocol: "rgb100", generatedAt: "" },
      samples: sample,
      thresholds,
      claimedModel: model.id,
      plannedCalls: 60,
      failedCalls: 60 - sample.length,
      stage: "stage1" as const,
      standardScorePolicy: "standard60-v10" as const,
    };
    const rep = await verifyEndpoint(opts);
    if (rep.scoreBreakdown?.standardScore) scored++;
    for (const status of ["verified_strict", "ignored_by_proxy", "forged_uuid_signature"] as const) {
      const sig = { status } as ThinkingSignatureCheckResult;
      const signed = applySignatureCheckToReport(JSON.parse(JSON.stringify(rep)), sig);
      const direct = await verifyEndpoint({ ...opts, signatureCheck: sig });
      assert.deepEqual(signed, direct);
      fullRun++;
    }
  }
}
assert.equal(checked, 31500);
assert.equal(fullRun, 144);
assert.equal(scored, 48);
assert.equal(maxDiff, 6);
console.log({ checked, fullRun, scored, maxDiff });
