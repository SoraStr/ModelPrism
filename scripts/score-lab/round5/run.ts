import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type ReferenceLibraryData } from "../../../src/core/index.js";
import { loadCorpora, sha, type Corpus } from "../datasets.js";
import { previousPairs } from "../matrix.js";
import { loadGateways, partition, partitions } from "../partition.js";
import { calibrate } from "../scoring.js";
import { panel, scaleFrom } from "./panel.js";
import { summarize } from "./summary.js";
import { auditCases } from "./cases.js";
const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const out = process.env.SCORE_LAB_OUT || "outputs/score-lab";
const dest = join(out, "round5");
const libBytes = readFileSync("public/data/reference-library.json");
const lib: ReferenceLibraryData = JSON.parse(libBytes.toString());
const bytes = readFileSync("public/data/thresholds.json");
const thresholds = JSON.parse(bytes.toString());
const hashes: Record<string, string> = { library: sha(libBytes), thresholds: sha(bytes) };
const { s3, s5, s6, test, dev } = loadCorpora(root, hashes);
const pairs = await previousPairs(root, out, hashes, thresholds);
hashes.pairs = sha(JSON.stringify(pairs));
const policy = calibrate(pairs);
const scales = scaleFrom(s3, s5, dev);
const families = new Map(lib.models.map((m) => [m.id, m.family]));
families.set("openai/gpt-chat-latest", "openai-gpt");
const gates = loadGateways(root, hashes);
const runs: Parameters<typeof summarize>[0] = [];
for (const study of ["S6a", "S1"])
  for (const budget of [30, 60] as const) {
    const picks =
      study === "S6a"
        ? partitions
        : [
            [1, 2, 3],
            [4, 5, 6],
          ];
    for (const reps of picks) {
      const refs: Corpus = new Map(),
        queries: Corpus = new Map();
      for (const id of study === "S6a" ? test : [...gates.cf.keys()]) {
        const s = partition((study === "S6a" ? s6 : gates.cf).get(id)!, reps, budget);
        refs.set(id, s.ref);
        queries.set(id, study === "S6a" ? s.query : partition(gates.or.get(id)!, reps, budget).ref);
      }
      const target = study === "S1" ? 11 : budget === 30 ? 55 : 58;
      const { rawAnchor, ...result } = panel(
        refs,
        queries,
        families,
        policy,
        thresholds,
        scales,
        target,
      );
      if (study === "S6a" && reps.join("") === "123") {
        const prior = pairs.filter((p) => p.split === (budget === 30 ? "quick" : "standard"));
        assert.equal(prior.length, test.length ** 2);
        for (const r of prior) {
          assert.equal(
            rawAnchor[test.indexOf(r.source)][test.indexOf(r.claim)],
            r.raw,
            "Baseline mismatch: " + r.source + " vs " + r.claim,
          );
        }
      }
      runs.push({ study, budget, fold: reps.join(""), ...result });
    }
    console.log("Completed", study, budget);
  }
assert.equal(runs.length, 44);
const tables = summarize(runs);
const archive = process.env.SCORE_LAB_CASES ? auditCases(process.env.SCORE_LAB_CASES, lib) : null;
mkdirSync(dest, { recursive: true });
writeFileSync(
  join(dest, "results.json"),
  JSON.stringify({ hashes, policy, scales, runs, archive, tables }) + "\n",
);
for (const [name, rows] of Object.entries(tables)) {
  const lines = [
    Object.keys(rows[0]).join(","),
    ...rows.map((row) => Object.values(row).join(",")),
  ];
  writeFileSync(join(dest, name + ".csv"), lines.join("\n") + "\n");
}
console.table(
  tables.scoring
    .filter((r) => r.study === "S6a")
    .map(({ budget, method, same90, open90, matchedOpen, matchedFamily }) => ({
      budget,
      method,
      same90,
      open90,
      matchedOpen,
      matchedFamily,
    })),
);
if (archive) {
  const lines = [
    "id,n,valid,withId,clusters,kish,defer,languageP,rawMix,heldMix,pooledHeld,shared,comparable",
    ...archive.results.map((s) =>
      [
        s.id,
        s.n,
        s.valid,
        s.withId,
        s.clusters,
        s.kish,
        s.defer,
        s.byLanguage.p,
        s.signal?.mixed,
        s.signal?.held,
        s.signal?.pooled.retained,
        s.confirmation?.shared,
        s.confirmation?.comparable,
      ].join(","),
    ),
  ];
  writeFileSync(join(dest, "cases.csv"), lines.join("\n") + "\n");
  console.log("Unlabelled groups", archive.results.length);
}
