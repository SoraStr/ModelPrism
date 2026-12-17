import { verifyLegacy } from "../legacy.js";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  type ReferenceLibraryData, type ThresholdsData, type VerifyOptions,
} from "../../../src/core/index.js";
import { atCoverage } from "../analysis.js";
import { archives } from "../archive.js";
import { loadCorpora, reparse, scoreLabOut, sha } from "../datasets.js";
import { previousPairs } from "../matrix.js";
import { partitions } from "../partition.js";
import { learn } from "../round7/learn.js";
import { referenceCells, schedules, search } from "../round8/plans.js";
import { reference, scorer } from "../round8/scores.js";
import { calibrate } from "../scoring.js";
import { baseline, loadBaseline } from "./baseline.js";
import { identity, panel, upperScore, withoutSource } from "./panel.js";

const before = loadBaseline();
const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const dest = join(scoreLabOut, "round9");
mkdirSync(dest, { recursive: true });
const bytes = readFileSync("public/data/reference-library.json");
const lib: ReferenceLibraryData = JSON.parse(bytes.toString());
const cutoffs = readFileSync("public/data/thresholds.json");
const thresholds: ThresholdsData = JSON.parse(cutoffs.toString());
const hashes: Record<string, string> = { library: sha(bytes), thresholds: sha(cutoffs) };
const { s3, s5, dev, s6Routes } = loadCorpora(root, hashes);
const pairs = await previousPairs(root, scoreLabOut, hashes, thresholds);
hashes.pairs = sha(JSON.stringify(pairs));
const policy = calibrate(pairs);
const groups = new Map(lib.models.map((m) => [m.id, m.family]));
groups.set("openai/gpt-chat-latest", "openai-gpt");
groups.set("qwen/qwen3-30b-a3b-instruct-2507", "qwen");
const models = learn(s3, s5, dev, groups);
const knots = models.find((m) => m.name === "uniform")!.knots;
const plans = schedules(search(s3, dev, groups), models.find((m) => m.name === "scale")!)
  .filter((p) => ["english30", "weight30", "standard60"].includes(p.name));
assert.equal(plans.length, 3);
const long = new Set([...s6Routes].filter(([, rows]) =>
  rows.some((r) => (r.usage?.input_tokens ?? 0) >= 300)).map(([id]) => id));
assert.equal(long.size, 3);
const tallies = new Map<string, { plan: string; cohort: string; method: string;
  condition: string; n: number; at80: number; at90: number }>();
const hits: { plan: string; fold: string; route: string; claim: string; condition: string;
  before: number; after: number }[] = [];
const coverage: { plan: string; fold: string; method: string; target: number; cut: number;
  full: number; open: number }[] = [];
const positives: { plan: string; fold: string; route: string; before: number; after: number }[] = [];
function tally(plan: string, cohort: string, condition: string, method: string, value: number) {
  const key = [plan, cohort, condition, method].join("|");
  const t = tallies.get(key) ?? { plan, cohort, condition, method, n: 0, at80: 0, at90: 0 };
  t.n++;
  t.at80 += Number(value >= 80);
  t.at90 += Number(value >= 90);
  tallies.set(key, t);
}

async function compare(options: VerifyOptions) {
  const a = await before(options);
  const b = await verifyLegacy(options);
  assert.equal(a.verdict, b.verdict);
  assert.equal(a.topCandidate?.modelId, b.topCandidate?.modelId);
  assert.equal(a.attributionGate?.passed, b.attributionGate?.passed);
  assert.equal(a.scoreBreakdown?.baseColorScore, b.scoreBreakdown?.baseColorScore);
  if (!a.anomalies.some((x) => x.code === "injected_system_prompt"))
    assert.equal(a.matchScore, b.matchScore);
  return { before: a.matchScore, after: b.matchScore };
}
for (const p of plans) {
  for (const reps of partitions) {
    const fold = reps.join("");
    const byMethod = new Map<string, { same: number[]; full: number[]; open: number[] }>();
    function observe(method: string, condition: "same" | "full" | "open", value: number) {
      const run = byMethod.get(method) ?? { same: [], full: [], open: [] };
      run[condition].push(value);
      byMethod.set(method, run);
      tally(p.name, "all", condition, method, value);
    }
    const { library, refs, queries } = panel(s6Routes, reps, p);
    assert.equal(library.modelCount, 70);
    const ids = [...refs.keys()].sort();
    const data = referenceCells(refs);
    const referencePanel = ids.map((id) => reference(data.get(id)!));
    for (const [route, samples] of queries) {
      const source = identity(route);
      const opts = { samples, plannedCalls: p.budget, library, thresholds, stage: "stage1" as const };
      const actual = await compare({ ...opts, claimedModel: source });
      positives.push({ plan: p.name, fold, route, ...actual });
      const calculate = scorer(referencePanel, samples, thresholds, policy, knots);
      const index = ids.indexOf(source);
      assert(index >= 0);
      const same = calculate(p, index);
      for (const [method, value] of Object.entries({ ...actual, uniformBlend: same.uniformBlend }))
        observe(method, "same", value);
      const full = await verifyLegacy({ ...opts, claimedModel: "", permutations: 0, topK: ids.length });
      assert.equal(full.topCandidates.length, ids.length);
      const reduced = withoutSource(library, source);
      for (const c of full.topCandidates) {
        const claim = c.modelId;
        if (claim === source) continue;
        const j = ids.indexOf(claim);
        assert(j >= 0);
        const upper = upperScore(c, thresholds);
        for (const condition of ["full", "open"] as const) {
          const open = condition === "open";
          const { uniformBlend } = calculate(p, j, open ? index : -1);
          // Skip only pairs that cannot reach either reported threshold.
          const scores = upper < 80 ? { before: 0, after: 0 } :
            await compare({ ...opts, library: open ? reduced : library, claimedModel: claim });
          assert(scores.before <= upper && scores.after <= upper);
          for (const [method, value] of Object.entries({ ...scores, uniformBlend })) {
            observe(method, condition, value);
            if (long.has(route)) tally(p.name, "long", condition, method, value);
          }
          if (scores.before >= 90 || scores.after >= 90)
            hits.push({ plan: p.name, fold, route, claim, condition, ...scores });
        }
      }
      // Production library stress test: never count the actual route, its aliases or
      // wrapper profiles as an alternative. Only report fully scorable direct API IDs.
      if (long.has(route) && p.name !== "weight30") {
        const gallery = withoutSource(lib, route);
        const blind = await verifyLegacy({
          ...opts, library: gallery, claimedModel: "", permutations: 0, topK: gallery.models.length,
        });
        for (const c of blind.topCandidates) {
          if (c.agentEnrollment || c.sharedCells !== p.budget / 3) continue;
          const upper = upperScore(c, thresholds);
          const scores = upper < 80 ? { before: 0, after: 0 } :
            await compare({ ...opts, library: gallery, claimedModel: c.modelId });
          assert(scores.before <= upper && scores.after <= upper);
          for (const [method, value] of Object.entries(scores))
            tally(p.name, "production-long", "open", method, value);
        }
      }
    }
    // Same top-fifth coverage per fold, with proportional credit for boundary ties.
    // The sentinels for pruned negatives can never enter this comparison.
    for (const [method, values] of byMethod) {
      const target = Math.floor(values.same.length * 0.2);
      const { cut, count } = atCoverage(values.same, target);
      assert(cut >= 80);
      coverage.push({ plan: p.name, fold, method, target, cut,
        full: count(values.full), open: count(values.open) });
    }
    console.log(p.name, fold);
  }
}
const summary = [...tallies.values()];
for (const row of summary) {
  if (row.cohort === "production-long") {
    assert(row.n > 0);
    continue;
  }
  assert.equal(row.n, partitions.length * (row.cohort === "all" ? 71 : long.size) *
    (row.condition === "same" ? 1 : 69));
}
const save = (name: string, rows: Record<string, string | number>[]) => {
  const keys = Object.keys(rows[0]);
  const csv = [keys.join(","), ...rows.map((r) => keys.map((k) => r[k]).join(","))].join("\n");
  writeFileSync(join(dest, name + ".csv"), csv + "\n");
};
save("summary", summary);
save("same", positives);
save("coverage", coverage);
save("high", hits);
writeFileSync(join(dest, "inputs.json"), JSON.stringify({ baseline, hashes, plans, knots, policy }, null, 2));
if (process.env.SCORE_LAB_REPORTS) {
  const { cases, inventory } = archives(process.env.SCORE_LAB_REPORTS);
  const rows = [];
  for (const { id, payload } of cases) {
    const report = payload.report!;
    const samples = payload.samples!.map(reparse);
    const plannedCalls = report.queryStats.plannedCalls ??
      Math.max(samples.length, new Set(samples.map((s) => s.task_id + "|" + s.lang)).size *
        Math.max(...samples.map((s) => s.rep)));
    const results = await compare({
      library: lib, thresholds, samples, plannedCalls,
      failedCalls: report.queryStats.failedCalls ?? plannedCalls - samples.length,
      stage: report.stageUsed === "stage2" ? "stage2" : "stage1", stage2Mode: report.stage2Mode,
      claimedModel: report.claimedModelInput ?? "", modelBinding: report.modelBinding,
    });
    rows.push({ id, ...results });
  }
  writeFileSync(join(dest, "archive.json"), JSON.stringify({ inventory, rows }, null, 2));
}
console.table(summary);
