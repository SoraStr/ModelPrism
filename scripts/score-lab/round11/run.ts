import { verifyLegacy } from "../legacy.js";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import {
  type ReferenceLibraryData,
  type ThresholdsData,
} from "../../../src/core/index.js";
import { archives } from "../archive.js";
import { loadCorpora, sha, scoreLabOut, reparse } from "../datasets.js";
import { development, splits, staggered, transfers } from "../round10/data.js";
import { background, describe, compare, query, reference } from "../round10/metric.js";
import { calibration } from "../round10/report.js";
import { compact, type Batch } from "../round10/collect.js";
import { isStandard } from "../round10/checks.js";
import { fit, repeatability } from "./conditional.js";
import { depth, diagnostic } from "./depth.js";
import { report, type Low, type Row } from "./report.js";

const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const dir = join(scoreLabOut, "round11");
mkdirSync(dir, { recursive: true });
const libraryFile = readFileSync("public/data/reference-library.json");
const library: ReferenceLibraryData = JSON.parse(libraryFile.toString());
const cuts = readFileSync("public/data/thresholds.json");
const thresholds: ThresholdsData = JSON.parse(cuts.toString());
const hashes: Record<string, string> = { library: sha(libraryFile), thresholds: sha(cuts) };
const { s6Routes } = loadCorpora(root, hashes);
const { routes, backgroundRows } = development(root, hashes, s6Routes);
const bg = background([...backgroundRows.values()].map(query));
const previous = JSON.parse(readFileSync(join(scoreLabOut, "round10/results.json"), "utf8")) as {
  hashes: Record<string, string>;
  batches: Batch[];
  cutoff: number;
};
const cutoff = calibration(previous.batches.filter((b) => b.study === "dev"));
assert.equal(cutoff, previous.cutoff);
const rows: Row[] = [],
  low: Low[] = [];
const denoms = new Map<string, number>();
const cached = new Map(previous.batches.map((b) => [b.study + "|" + b.fold, b]));
assert.equal(cached.size, 74);
for (const folds of [
  splits("dev", routes),
  splits("S6a", s6Routes),
  staggered(s6Routes),
  transfers(root, hashes),
]) {
  for (const { study, fold, queries, library } of folds) {
    const k = study + "|" + fold;
    const b = cached.get(k);
    assert(b);
    cached.delete(k);
    assert.equal(b.entries.filter((e) => !e.open).length, queries.size);
    assert.equal(b.wrong, queries.size * (library.modelCount - 1));
    denoms.set(study, (denoms.get(study) ?? 0) + b.wrong);
    const refs = new Map(library.models.map((m) => [m.id, describe(reference(m), bg)]));
    const probes = new Map(
      [...queries].map(([route, samples]) => [route, describe(query(samples), bg)]),
    );
    for (const e of b.entries) {
      const v = refs.get(e.claim)!;
      assert.deepEqual(
        compare(v, probes.get(e.route)!, bg),
        e.evidence,
        "Round 10 evidence changed",
      );
      rows.push({ ...e, study, fold, expected: repeatability(v) });
      if (e.open || e.full.score >= 60) continue;
      const r = await verifyLegacy({
        library,
        thresholds,
        samples: queries.get(e.route)!,
        stage: "stage1",
        plannedCalls: 60,
        claimedModel: e.claim,
      });
      assert.deepEqual(compact(r), e.full);
      low.push({ study, fold, route: e.route, ...diagnostic(r) });
    }
  }
}
assert.equal(cached.size, 0);
assert.deepEqual(
  hashes,
  previous.hashes,
  "Regenerate the round 10 replay before running this study",
);
const model = fit(
  rows.filter((e) => e.study === "dev"),
  cutoff,
);
console.log("Verified 74 round 10 folds", model);
const referenceStudy = await depth(root, hashes, s6Routes, thresholds, bg, cutoff);
for (const r of referenceStudy.filter((e) => e.size === 6 && e.plan === "one3")) {
  const fold = [r.start, r.refSlot, r.querySlot].join("-");
  const match = rows.find(
    (e) => e.study === "S2" && e.fold === fold && e.route === r.route && !e.open,
  );
  assert.equal(match?.full.score, r.score);
}
const tables = report(dir, rows, model, denoms, low, referenceStudy);
const main = tables.summary.filter((e) => e.study === "S6a");
assert.deepEqual(
  main.slice(0, 2).map((e) => [e.same90, e.open90, e.routes90]),
  [
    [438, 20, 54],
    [438, 4, 39],
  ],
);
console.table(main);
console.table(tables.table.filter((e) => e.algorithm === "current"));
console.table(tables.causes);

async function replay(path: string) {
  const { inventory, cases } = archives(path);
  const scores = [];
  for (const { id, payload } of cases) {
    const report = payload.report!,
      binding = report.modelBinding;
    if (!binding?.claimedModelId) continue;
    const full = payload.samples!.map(reparse);
    const slice = full.filter((s) => (s.lang === "zh" || s.lang === "en") && s.rep <= 3);
    const variants = [full];
    if (full.length > 60 && isStandard(slice)) variants.push(slice);
    for (const samples of variants) {
      const opts = {
        library,
        thresholds,
        samples,
        plannedCalls: samples.length,
        claimedModel: report.claimedModelInput,
        stage:
          samples === full && report.stageUsed === "stage2"
            ? ("stage2" as const)
            : ("stage1" as const),
      };
      // The old mismatch screen used the claimed name alone, without the
      // request binding. Only known, non-blind records are compared here.
      const before = await verifyLegacy(opts);
      const after = await verifyLegacy({ ...opts, modelBinding: binding });
      assert.equal(before.verdict, after.verdict);
      assert.equal(before.scoreBreakdown?.baseColorScore, after.scoreBreakdown?.baseColorScore);
      const notice = after.anomalies.some((x) => x.code === "awq_deployment_label");
      if (!notice) assert.equal(before.matchScore, after.matchScore);
      scores.push({
        id,
        n: samples.length,
        before: before.matchScore,
        after: after.matchScore,
        notice,
      });
    }
  }
  console.log(
    "Archive windows",
    scores.length,
    "changed",
    scores.filter((x) => x.before !== x.after).length,
  );
  return { files: inventory.files, digest: inventory.digest, scores };
}
const archive = process.env.SCORE_LAB_REPORTS ? await replay(process.env.SCORE_LAB_REPORTS) : null;
writeFileSync(
  join(dir, "results.json"),
  JSON.stringify({ hashes, model, tables, referenceStudy, low, archive }) + "\n",
);
