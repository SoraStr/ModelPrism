import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ReferenceLibraryData } from "../../../src/core/index.js";
import { loadCorpora, sha, windowOf, type Corpus } from "../datasets.js";
import { previousPairs } from "../matrix.js";
import { loadGateways, partition, partitions } from "../partition.js";
import { calibrate, score } from "../scoring.js";
import { atCoverage } from "../analysis.js";
import { fitPriors } from "./bayes.js";
import { buildTrials } from "./panel.js";
import { methods, splitSources, calibrateSets, evaluate, type Trial } from "./conformal.js";

import { deploymentPairs, replayUnknown } from "./transfer.js";

const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const out = process.env.SCORE_LAB_OUT || "outputs/score-lab";
const dest = join(out, "round6");
const libBytes = readFileSync("public/data/reference-library.json");
const lib: ReferenceLibraryData = JSON.parse(libBytes.toString());
const bytes = readFileSync("public/data/thresholds.json");
const thresholds = JSON.parse(bytes.toString());
const hashes: Record<string, string> = { library: sha(libBytes), thresholds: sha(bytes) };
const { s3, s5, s6, test, dev } = loadCorpora(root, hashes);
const pairs = await previousPairs(root, out, hashes, thresholds);
hashes.pairs = sha(JSON.stringify(pairs));
const policy = calibrate(pairs);
const groups = new Map(lib.models.map((m) => [m.id, m.family]));
groups.set("openai/gpt-chat-latest", "openai-gpt");
groups.set("qwen/qwen3-30b-a3b-instruct-2507", "qwen");
const priors = fitPriors(
  root,
  groups,
  hashes["live_validation_20261111/data/s3a_hueprint_locked64_n30"],
);
const gates = loadGateways(root, hashes);
const build = (r: Corpus, q: Corpus) => buildTrials(r, q, groups, priors, thresholds, policy);
const select = (corpus: Corpus, start: number): Corpus =>
  new Map(dev.map((id) => [id, windowOf(corpus, id, start, 30)]));
const fixed = await build(select(s3, 1), select(s5, 0));
const repeat = await build(select(s3, 1), select(s5, 3));
const runs: { study: string; budget: number; fold: string; trials: Trial[] }[] = [
  { study: "S5c", budget: 30, fold: "second", trials: repeat },
];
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
      const trials = await build(refs, queries);
      const fold = reps.join("");
      if (study === "S6a" && fold === "123") {
        const old = new Map(
          pairs
            .filter((r) => r.split === (budget === 30 ? "quick" : "standard"))
            .map((r) => [r.source + "|" + r.claim, r]),
        );
        for (const t of trials)
          for (const c of t.full) {
            const p = old.get(t.source + "|" + c.id)!;
            assert.equal(c.evidence.raw, p.raw);
            assert.equal(c.display, score(p.raw, p.rival, policy).limited);
            if (t.source !== c.id)
              assert.equal(
                t.open.find((x) => x.id === c.id)!.display,
                score(p.raw, p.absentRival, policy).limited,
              );
          }
      }
      runs.push({ study, budget, fold, trials });
    }
    console.log("Completed", study, budget);
  }

for (const { budget, fold, refs, queries } of deploymentPairs(root, hashes)) {
  runs.push({ study: "S2", budget, fold, trials: await build(refs, queries) });
}
assert.equal(runs.length, 69);

type Metrics = Record<string, number>;
const ratios = [],
  sets = [],
  cases = [];
for (const { study, budget, fold, trials } of runs) {
  for (const method of methods) {
    const pos = trials.map((t) => t.full.find((c) => c.id === t.source)!.evidence[method]);
    const target = study === "S6a" ? (budget === 30 ? 55 : 58) : Math.floor(0.8 * pos.length);
    const { count } = atCoverage(pos, target);
    const neg = trials.flatMap((t) =>
      t.full.filter((c) => c.id !== t.source).map((c) => c.evidence[method]),
    );
    const missing = trials.flatMap((t) => t.open.map((c) => c.evidence[method]));
    const family = trials.flatMap((t) =>
      t.open.filter((c) => c.group === t.group).map((c) => c.evidence[method]),
    );
    ratios.push({
      study,
      budget,
      fold,
      method,
      target,
      n: trials.length,
      wrong: count(neg),
      absent: count(missing),
      siblings: count(family),
    });
    for (const protocol of study === "S6a" ? ["id", "family", "transfer"] : ["transfer"]) {
      const [a, b] = splitSources(trials, protocol === "family");
      const batches =
        protocol === "transfer"
          ? [[fixed, trials]]
          : [
              [a, b],
              [b, a],
            ];
      for (const alpha of [0.1, 0.05]) {
        const totals: Metrics = {};
        for (const [train, held] of batches) {
          const cal = calibrateSets(train, method);
          for (const t of held) {
            const { counts, full, open } = evaluate(t, method, cal, alpha);
            for (const [k, v] of Object.entries(counts)) totals[k] = (totals[k] ?? 0) + v;
            if (alpha === 0.1 && protocol !== "family")
              cases.push({
                study,
                budget,
                fold,
                method,
                protocol,
                source: t.source,
                same: t.full.find((c) => c.id === t.source)!.display,
                members: full.members.map((c) => c.id),
                openP: full.openP,
                missingMembers: open.members.map((c) => c.id),
                missingP: open.openP,
                missingTop: open.single?.display ?? null,
              });
          }
        }
        assert.equal(totals.n, trials.length);
        sets.push({
          study,
          budget,
          fold,
          protocol,
          method,
          alpha,
          ...totals,
          meanSize: totals.totalSize / totals.n,
          coverage: totals.covered / totals.n,
        });
      }
    }
  }
}
function average(rows: Record<string, string | number>[], keys: string[]) {
  const group = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = keys.map((k) => r[k]).join("|");
    if (!group.has(k)) group.set(k, []);
    group.get(k)!.push(r);
  }
  return [...group.values()].map((batch) => {
    const result: Record<string, string | number> = {};
    for (const k of Object.keys(batch[0]))
      if (k !== "fold") {
        result[k] = keys.includes(k)
          ? batch[0][k]
          : Number((batch.reduce((s, r) => s + Number(r[k]), 0) / batch.length).toFixed(5));
      }
    result.folds = batch.length;
    return result;
  });
}
const archive = process.env.SCORE_LAB_REPORTS
  ? await replayUnknown(process.env.SCORE_LAB_REPORTS, lib, thresholds, fixed)
  : null;
const comparison = average(ratios, ["study", "budget", "method"]);
const summary = average(sets, ["study", "budget", "protocol", "method", "alpha"]);
mkdirSync(dest, { recursive: true });
function table(name: string, data: Record<string, string | number>[]) {
  writeFileSync(
    join(dest, name + ".csv"),
    [Object.keys(data[0]).join(","), ...data.map((row) => Object.values(row).join(","))].join(
      "\n",
    ) + "\n",
  );
}
const review = summary
  .filter((r) => r.alpha === 0.1 && r.study === "S6a" && r.protocol === "id")
  .map((r) => {
    const columns = [
      "budget",
      "method",
      "coverage",
      "meanSize",
      "rightOne",
      "wrongOne",
      "absentOne",
      "absentGuard",
      "allSame80",
      "guardSame80",
      "allAbsent80",
      "guardAbsent80",
      "allSame90",
      "guardSame90",
      "allAbsent90",
      "guardAbsent90",
    ];
    return Object.fromEntries(columns.map((k) => [k, r[k]]));
  });
table("review", review);
if (archive) console.log("Archive windows", archive.results.length);
table("comparison", comparison);
table("summary", summary);
table("folds", sets);
writeFileSync(
  join(dest, "results.json"),
  JSON.stringify({
    hashes,
    archive,
    priors: Object.fromEntries(priors),
    policy,
    comparison,
    summary,
    ratios,
    cases,
  }) + "\n",
);
console.table(comparison);
