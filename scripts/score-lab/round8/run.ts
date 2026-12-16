import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ReferenceLibraryData, ThresholdsData } from "../../../src/core/index.js";
import { loadCorpora, sha, type Corpus } from "../datasets.js";
import { previousPairs } from "../matrix.js";
import { loadGateways, partition, partitions } from "../partition.js";
import { calibrate } from "../scoring.js";
import { deploymentPairs } from "../round6/transfer.js";
import { learn } from "../round7/learn.js";
import { search, schedules } from "./plans.js";
import { evaluate } from "./evaluate.js";
import { report } from "./report.js";
import { archiveReview } from "./archive.js";
const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const out = process.env.SCORE_LAB_OUT || "outputs/score-lab";
const dest = join(out, "round8");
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
const knots = models.find((m) => m.name === "uniform")!.knots;
const ranked = search(s3, dev, groups);
const plans = schedules(ranked, models.find((m) => m.name === "scale")!);
const primary = plans.filter((p) => !p.name.startsWith("control-"));
const gates = loadGateways(root, hashes);
const runs = [];
for (const study of ["S6a", "S1"]) {
  for (const reps of study === "S6a"
    ? partitions
    : [
        [1, 2, 3],
        [4, 5, 6],
      ]) {
    const refs: Corpus = new Map(),
      queries: Corpus = new Map();
    for (const id of study === "S6a" ? test : [...gates.cf.keys()]) {
      const s = partition((study === "S6a" ? s6 : gates.cf).get(id)!, reps, 60);
      refs.set(id, s.ref);
      queries.set(id, study === "S6a" ? s.query : partition(gates.or.get(id)!, reps, 60).ref);
    }
    const result = evaluate(
      refs,
      queries,
      study === "S6a" ? plans : primary,
      groups,
      thresholds,
      policy,
      knots,
      study === "S6a" ? 58 : 11,
    );
    runs.push({ study, fold: reps.join(""), ...result });
    console.log(study, reps.join(""));
  }
}
for (const { budget, fold, refs, queries } of deploymentPairs(root, hashes)) {
  if (budget === 60)
    runs.push({
      study: "S2",
      fold,
      ...evaluate(refs, queries, primary, groups, thresholds, policy, knots, 4),
    });
}
assert.equal(runs.length, 34);
const archive = process.env.SCORE_LAB_REPORTS
  ? await archiveReview(process.env.SCORE_LAB_REPORTS, lib, thresholds, policy, models, primary)
  : null;
mkdirSync(dest, { recursive: true });
const tables = report(dest, runs, plans, ranked, archive?.results);
writeFileSync(
  join(dest, "results.json"),
  JSON.stringify({ hashes, knots, policy, ranked, plans, runs, archive, tables }) + "\n",
);
