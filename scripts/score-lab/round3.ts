import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { groupSamplesByCell } from "../../src/core/index.js";
import { loadCorpora, sha, windowOf, type Corpus } from "./datasets.js";
import { labeled, type Pair } from "./features.js";
import { calibrate } from "./scoring.js";
import { replayArchive } from "./archive.js";
import { learnSpread, spread } from "./adaptive.js";
import { allSplits, crossGateway, loadGateways, pressure } from "./partition.js";
import { summarize } from "./analysis.js";

const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const out = process.env.SCORE_LAB_OUT || "outputs/score-lab";
const dest = join(out, "round3");
const library = readFileSync("public/data/reference-library.json");
const thresholdBytes = readFileSync("public/data/thresholds.json");
const thresholds = JSON.parse(thresholdBytes.toString());
const hashes: Record<string, string> = { library: sha(library), thresholds: sha(thresholdBytes) };
const { s3, s6, dev, test } = loadCorpora(root, hashes);

// Support a fresh checkout and a fast path with the exact previous run's matrix.
async function previousPairs(): Promise<Pair[]> {
  if (!existsSync(join(out, "pairs.json"))) return labeled(root, hashes, thresholds);
  const manifest = JSON.parse(readFileSync(join(out, "inputs.json"), "utf8"));
  const bytes = readFileSync(join(out, "pairs.json"));
  for (const [key, digest] of Object.entries({ ...hashes, pairs: sha(bytes) })) {
    assert.equal(
      manifest[key],
      digest,
      "Changed input " + key + ". Rebuild with npm run score:lab",
    );
  }
  return JSON.parse(bytes.toString());
}
const pairs = await previousPairs();
hashes.pairs = sha(JSON.stringify(pairs));
const policy = calibrate(pairs);
const refs: Corpus = new Map(dev.map((m) => [m, windowOf(s3, m, 1, 30)]));
const trend = learnSpread(
  pairs,
  new Map([...refs].map(([m, r]) => [m, spread(groupSamplesByCell(r))!])),
);
const gates = loadGateways(root, hashes);
const bank: Corpus = new Map([...refs].filter(([m]) => !gates.or.has(m) && !test.includes(m)));
assert.equal(bank.size, 13);
const values = [...(await pressure(refs, bank, thresholds)).values()];
const panelMean = values.reduce((s, x) => s + x, 0) / values.length;
const folds = [
  ...(await allSplits(s6, test, thresholds, bank)),
  ...(await crossGateway(gates, bank, thresholds)),
];
for (const f of folds.filter((f) => f.study === "S6a" && f.fold === "123")) {
  const split = f.budget === 30 ? "quick" : "standard";
  const prev = new Map(
    pairs.filter((r) => r.split === split).map((r) => [r.source + "|" + r.claim, r.raw]),
  );
  assert.equal(prev.size, 71 * 71);
  for (const t of f.trials)
    for (const c of t.candidates) {
      const key = t.source + "|" + c.id;
      assert.equal(c.raw, prev.get(key), "Dense baseline mismatch " + key);
      prev.delete(key);
    }
  assert.equal(prev.size, 0);
}
const { averages, results } = summarize(folds, trend, policy, panelMean);
const archive = process.env.SCORE_LAB_REPORTS
  ? await replayArchive(
      process.env.SCORE_LAB_REPORTS,
      JSON.parse(library.toString()),
      thresholds,
      policy,
      trend,
    )
  : null;
mkdirSync(dest, { recursive: true });
const report = {
  hashes,
  policy,
  trend,
  panelMean,
  bank: [...bank.keys()],
  averages,
  results,
  archive,
};
writeFileSync(join(dest, "results.json"), JSON.stringify(report, null, 2) + "\n");
function csv(filename: string, rows: Record<string, string | number>[]) {
  writeFileSync(
    join(dest, filename),
    [Object.keys(rows[0]).join(","), ...rows.map((r) => Object.values(r).join(","))].join("\n") +
      "\n",
  );
}
csv("averages.csv", averages);
csv(
  "folds.csv",
  results.flatMap(({ study, budget, fold, metrics }) =>
    metrics.map((row) => ({ study, budget, fold, ...row })),
  ),
);
console.table(
  averages.map(({ study, budget, method, same80, open90, matchedOpen, better, worse }) => ({
    study,
    budget,
    method,
    same80,
    open90,
    matchedOpen,
    better,
    worse,
  })),
);
if (archive) console.log("Unlabelled cases:", archive.results.length);
