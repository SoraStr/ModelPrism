import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ReferenceLibraryData, ThresholdsData } from "../../src/core/index.js";
import { loadCorpora, sha, type Corpus } from "./datasets.js";
import { average, replayFold, variants } from "./family.js";
import { familyArchive } from "./familyArchive.js";
import { previousPairs } from "./matrix.js";
import { loadGateways, partition, partitions } from "./partition.js";
import { calibrate, score } from "./scoring.js";
import { FIXED, followups, names } from "./selection.js";

const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const out = process.env.SCORE_LAB_OUT || "outputs/score-lab";
const dest = join(out, "round4");
const libBytes = readFileSync("public/data/reference-library.json");
const lib: ReferenceLibraryData = JSON.parse(libBytes.toString());
const thresholdBytes = readFileSync("public/data/thresholds.json");
const thresholds: ThresholdsData = JSON.parse(thresholdBytes.toString());
const hashes: Record<string, string> = { library: sha(libBytes), thresholds: sha(thresholdBytes) };
const { s6, test } = loadCorpora(root, hashes);
const pairs = await previousPairs(root, out, hashes, thresholds);
hashes.pairs = sha(JSON.stringify(pairs));
const policy = calibrate(pairs);
const families = new Map(lib.models.map((m) => [m.id, m.family]));
if (!families.has("openai/gpt-chat-latest")) families.set("openai/gpt-chat-latest", "openai-gpt");
const gates = loadGateways(root, hashes);
const runs: ReturnType<typeof run>[] = [];
function run(study: "S1" | "S6a", picks: number[], ids: string[], first: Corpus, second: Corpus) {
  const refs: Corpus = new Map(),
    queries: Corpus = new Map();
  for (const id of ids) {
    refs.set(id, partition(first.get(id)!, picks, 60).ref);
    const split = partition(second.get(id)!, picks, 60);
    queries.set(id, study === "S6a" ? split.query : split.ref);
  }
  const fold = picks.join("");
  const result = replayFold(refs, queries, families, policy, thresholds, study === "S6a" ? 58 : 11);
  return { study, fold, ...result };
}
for (const picks of partitions) runs.push(run("S6a", picks, test, s6, s6));
for (const picks of [
  [1, 2, 3],
  [4, 5, 6],
])
  runs.push(run("S1", picks, [...gates.cf.keys()], gates.cf, gates.or));

const canonical = runs.find((r) => r.study === "S6a" && r.fold === "123")!;
for (const split of ["quick", "standard"] as const) {
  const position = variants.indexOf(split);
  const prior = pairs.filter((r) => r.split === split);
  assert.equal(prior.length, 71 * 71);
  const lookup = new Map(prior.map((r) => [r.source + "|" + r.claim, r]));
  for (const c of canonical.familyCases) {
    const p = lookup.get(c.source + "|" + c.claim)!;
    assert.equal(c.full[position], score(p.raw, p.rival, policy).limited);
    if (c.source !== c.claim)
      assert.equal(c.open[position], score(p.raw, p.absentRival, policy).limited);
  }
  const m = canonical.metrics[position];
  assert.equal(m.family, 232);
  for (const open of [true, false]) {
    const n = prior.filter(
      (p) =>
        p.claim !== p.source && score(p.raw, open ? p.absentRival : p.rival, policy).limited >= 90,
    ).length;
    assert.equal(open ? m.open90 : m.wrong90, n);
  }
}

const summary = [];
const fixedSets = [];
const pairResults = [];
for (const study of ["S6a", "S1"] as const) {
  const folds = runs.filter((r) => r.study === study);
  for (const method of [...variants, "uniform"]) {
    const metrics = folds.map((r) => r.metrics.find((m) => m.method === method)!);
    // Keep identity, score and control definitions outside numeric averaging.
    const nums = metrics.map(({ method, ...values }) => values);
    const vsUniform = folds.map(
      (f, i) =>
        metrics[i].matchedOpenFamily -
        f.metrics.find((m) => m.method === "uniform")!.matchedOpenFamily,
    );
    const means = average(nums);
    const budget = method === "quick" ? 30 : method === "standard" ? 60 : 45;
    summary.push({
      study,
      method,
      folds: folds.length,
      ...means,
      callsSame: budget + (15 * means.extraSame) / means.same,
      callsWrong: budget + (15 * means.extraWrong) / means.wrong,
      callsOpen: budget + (15 * means.extraOpen) / means.wrong,
      familyWins: vsUniform.filter((x) => x < -1e-9).length,
      familyLosses: vsUniform.filter((x) => x > 1e-9).length,
    });
  }
  const grouped = new Map<string, (typeof canonical.familyCases)[number][]>();
  for (const f of folds)
    for (const c of f.familyCases) {
      if (c.source === c.claim) continue;
      const id = [c.source, c.claim].sort().join("|");
      const group = grouped.get(id) ?? [];
      group.push(c);
      grouped.set(id, group);
    }
  for (const [id, group] of [...grouped].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const [modelA, modelB] = id.split("|");
    assert.equal(group.length, 2 * folds.length);
    const row: Record<string, string | number> = {
      study,
      modelA,
      modelB,
      comparisons: group.length,
    };
    for (const [index, method] of variants.entries()) {
      row[method] = group.reduce((sum, c) => sum + c.duel[index], 0) / group.length;
      row[method + "Open90"] = group.filter((c) => c.open[index] >= 90).length;
    }
    row.uniform = group.reduce((sum, c) => sum + c.uniformDuel, 0) / group.length;
    row.uniformOpen90 = group.reduce((sum, c) => sum + c.uniform90, 0);
    pairResults.push(row);
  }
  for (const [index, mask] of followups.entries()) {
    fixedSets.push({
      study,
      mask,
      questions: names(mask).join("|"),
      ...average(folds.map((f) => f.controls[index])),
    });
  }
}
const archive = process.env.SCORE_LAB_REPORTS
  ? await familyArchive(process.env.SCORE_LAB_REPORTS, lib, thresholds, policy)
  : null;
mkdirSync(dest, { recursive: true });
function csv(name: string, rows: Record<string, string | number>[]) {
  const text =
    [
      Object.keys(rows[0]).join(","),
      ...rows.map((r) =>
        Object.values(r)
          .map((x) =>
            typeof x === "number" ? Number(x.toFixed(6)) : `"${x.replaceAll('"', '""')}"`,
          )
          .join(","),
      ),
    ].join("\n") + "\n";
  writeFileSync(join(dest, name + ".csv"), text);
}
csv("summary", summary);
csv("fixed", fixedSets);
csv("pairs", pairResults);
csv(
  "folds",
  runs.flatMap((r) => r.metrics.map((m) => ({ study: r.study, fold: r.fold, ...m }))),
);
writeFileSync(
  join(dest, "results.json"),
  JSON.stringify({
    hashes,
    policy,
    archive,
    variants,
    fixed: names(FIXED),
    followups,
    summary,
    runs,
  }) + "\n",
);
console.table(
  summary.map(
    ({
      study,
      method,
      same80,
      open90,
      matchedOpen,
      matchedOpenFamily,
      pairAccuracy,
      nearestAccuracy,
    }) => ({
      study,
      method,
      same80,
      open90,
      matchedOpen,
      matchedOpenFamily,
      pairAccuracy,
      nearestAccuracy,
    }),
  ),
);
