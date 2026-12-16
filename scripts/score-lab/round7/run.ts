import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ReferenceLibraryData, ThresholdsData } from "../../../src/core/index.js";
import { loadCorpora, sha, windowOf, type Corpus } from "../datasets.js";
import { previousPairs } from "../matrix.js";
import { loadGateways, partition, partitions } from "../partition.js";
import { calibrate, score } from "../scoring.js";
import { deploymentPairs } from "../round6/transfer.js";
import { learn } from "./learn.js";
import { evaluate } from "./evaluate.js";
import { featureNames } from "./features.js";

import { report } from "./report.js";
import { inspectReports } from "./archive.js";
const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const out = process.env.SCORE_LAB_OUT || "outputs/score-lab";
const dest = join(out, "round7");
const libBytes = readFileSync("public/data/reference-library.json");
const lib: ReferenceLibraryData = JSON.parse(libBytes.toString());
const bytes = readFileSync("public/data/thresholds.json");
const thresholds: ThresholdsData = JSON.parse(bytes.toString());
const hashes: Record<string, string> = { library: sha(libBytes), thresholds: sha(bytes) };
const { s3, s5, s6, test, dev } = loadCorpora(root, hashes);
const pairs = await previousPairs(root, out, hashes, thresholds);
hashes.pairs = sha(JSON.stringify(pairs));
const policy = calibrate(pairs);
const groups = new Map(lib.models.map((m) => [m.id, m.family]));
groups.set("openai/gpt-chat-latest", "openai-gpt");
groups.set("qwen/qwen3-30b-a3b-instruct-2507", "qwen");
const models = learn(s3, s5, dev, groups);
const refits = [...new Set(dev.map((id) => groups.get(id)!))].sort().map((omitted) => {
  const kept = dev.filter((id) => groups.get(id) !== omitted);
  return { omitted, models: learn(s3, s5, kept, groups) };
});
const gates = loadGateways(root, hashes);
async function foldResult(
  study: string,
  budget: number,
  fold: string,
  refs: Corpus,
  queries: Corpus,
) {
  const target = study === "S6a" ? (budget === 30 ? 55 : 58) : Math.floor(0.8 * refs.size);
  const { baseline, ...result } = await evaluate(
    refs,
    queries,
    groups,
    policy,
    thresholds,
    models,
    target,
  );
  if (study === "S6a" && fold === "123") {
    const prev = new Map(
      pairs
        .filter((r) => r.split === (budget === 30 ? "quick" : "standard"))
        .map((r) => [r.source + "|" + r.claim, r]),
    );
    assert.equal(prev.size, 71 ** 2);
    for (const r of baseline) {
      const p = prev.get(r.source + "|" + r.claim)!;
      assert.equal(r.full, score(p.raw, p.rival, policy).limited);
      if (r.claim !== r.source) assert.equal(r.open, score(p.raw, p.absentRival, policy).limited);
    }
  }
  return { study, budget, fold, ...result };
}
const select = (corpus: Corpus, start: number): Corpus =>
  new Map(dev.map((m) => [m, windowOf(corpus, m, start, 30)]));
const runs = [await foldResult("S5c", 30, "second", select(s3, 1), select(s5, 3))];
for (const study of ["S6a", "S1"])
  for (const budget of [30, 60] as const) {
    for (const reps of study === "S6a"
      ? partitions
      : [
          [1, 2, 3],
          [4, 5, 6],
        ]) {
      const refs: Corpus = new Map(),
        queries: Corpus = new Map();
      for (const id of study === "S6a" ? test : [...gates.cf.keys()]) {
        const s = partition((study === "S6a" ? s6 : gates.cf).get(id)!, reps, budget);
        refs.set(id, s.ref);
        queries.set(id, study === "S6a" ? s.query : partition(gates.or.get(id)!, reps, budget).ref);
      }
      runs.push(await foldResult(study, budget, reps.join(""), refs, queries));
    }
    console.log("Completed", study, budget);
  }
for (const { budget, fold, refs, queries } of deploymentPairs(root, hashes))
  runs.push(await foldResult("S2", budget, fold, refs, queries));
assert.equal(runs.length, 69);
const archive = process.env.SCORE_LAB_REPORTS
  ? await inspectReports(process.env.SCORE_LAB_REPORTS, lib, thresholds, policy, models)
  : null;
mkdirSync(dest, { recursive: true });
const summary = report(dest, runs, models, refits, archive?.results);
writeFileSync(
  join(dest, "results.json"),
  JSON.stringify({ hashes, models, featureNames, policy, summary, runs, archive, refits }) + "\n",
);
