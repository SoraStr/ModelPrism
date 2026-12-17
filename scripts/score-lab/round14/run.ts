import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { scoreLabOut } from "../datasets.js";
import { csv } from "../round12/report.js";
import type { Result } from "../round12/collect.js";
import { load } from "../round13/replay.js";
import { summarize } from "../round13/report.js";
import { standardScoreDeduction, standardScoreEvidence } from "../../../src/core/standardScore.js";
import { boundedSupport } from "./candidate.js";

const dir = join(scoreLabOut, "round14");
mkdirSync(dir, { recursive: true });
let verified = 0;
const dataset = load(scoreLabOut, true, true, (q, r, result, d) => {
  const ev = standardScoreEvidence(q, r, "standard60-v3");
  const before = result.before;
  const shown = ev.ceiling < 100 ? Math.min(before, ev.ceiling - result.channel) : before;
  assert.equal(
    shown - standardScoreDeduction(shown, result.channel, ev),
    boundedSupport(before, result.channel, d),
  );
  verified++;
});
assert.equal(verified, dataset.info.size);
console.log("Production evidence checks", verified);
const score = (r: Result) => {
  const d = dataset.info.get(r);
  const after = d ? boundedSupport(r.before, r.channel, d) : r.before;
  assert(Number.isInteger(after) && after >= 0 && after <= r.before);
  if (d && d.paired >= 16) assert(r.before - after <= 4);
  return after;
};
const { measures } = summarize(dir, dataset, undefined, { v3: score });
const checks = [];
for (const study of [
  "S6a",
  "stagger",
  "reserve",
  "challenge",
  "holdout",
  "gallery",
  "builtin",
  "catalog",
  "rebuild",
]) {
  const get = (name: string) => measures.find((r) => r.method === name && r.study === study)!;
  const old = get("legacy"),
    next = get("v3");
  assert.equal(next.low, old.low);
  assert(next.open80 <= old.open80);
  const retained = next.same90 / old.same90;
  const removed = 1 - next.open90 / old.open90;
  const supported = retained >= 0.9 && removed >= 0.5;
  checks.push({
    study,
    before: old.same90,
    after: next.same90,
    retained,
    openBefore: old.open90,
    openAfter: next.open90,
    removed,
    passesBoth: +supported,
  });
}
const main = checks.find((r) => r.study === "holdout")!;
csv(dir, "checks", checks);
console.log("Predefined S6a holdout", main);
assert.equal(main.passesBoth, 1, "Round 14 did not meet both preregistered S6a targets");
