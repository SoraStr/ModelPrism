import { summarize } from "./report.js";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import type { ReferenceLibraryData, ThresholdsData } from "../../../src/core/index.js";
import { loadCorpora, scoreLabOut, sha } from "../datasets.js";
import { development, splits, staggered, transfers, standard, type Fold } from "../round10/data.js";
import { panel } from "../round9/panel.js";
import {
  catalog,
  evaluate,
  historical,
  natural,
  resample,
  seenIdentities,
  type Window,
} from "./collect.js";

const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const dir = join(scoreLabOut, "round12");
mkdirSync(dir, { recursive: true });
const bytes = readFileSync("public/data/reference-library.json");
const library: ReferenceLibraryData = JSON.parse(bytes.toString());
const cuts = readFileSync("public/data/thresholds.json");
const thresholds: ThresholdsData = JSON.parse(cuts.toString());
const hashes: Record<string, string> = {
  library: sha(bytes),
  thresholds: sha(cuts),
  formula: sha(readFileSync("src/core/standardScore.ts")),
};
const { s3, s5, s6Routes, rawS6 } = loadCorpora(root, hashes);
const { routes } = development(root, hashes, s6Routes);
const transfer = [...transfers(root, hashes)];
const seen = seenIdentities(library, [
  ...s3.keys(),
  ...s5.keys(),
  ...routes.keys(),
  ...rawS6.keys(),
  ...transfer.flatMap((f) => [...f.queries.keys()]),
]);
function* extra(): Generator<Fold> {
  const all = catalog(library);
  const attempted = new Map([...rawS6].filter(([, v]) => v.length === 120));
  assert.equal(attempted.size, 91);
  for (const reps of natural) {
    const fold = reps.join("");
    const p = panel(attempted, reps, standard);
    const queries = new Map([...p.queries].filter(([id]) => !s6Routes.has(id)));
    assert.equal(queries.size, 20);
    yield { study: "partial", fold, queries, library: p.library };
    yield { study: "builtin", fold, queries: panel(s6Routes, reps, standard).queries, library };
    const split = panel(all, reps, standard);
    yield { study: "catalog", fold, queries: split.queries, library: split.library };
  }
}
const rows: Window[] = [];
for (const group of [
  extra(),
  splits("dev", routes),
  transfer,
  splits("S6a", s6Routes),
  staggered(s6Routes),
  resample(s6Routes),
]) {
  for (const f of group) {
    const result = await evaluate(f, thresholds, seen);
    rows.push(...result);
    const same = result.flatMap((r) => (r.same ? [r.same] : [])),
      open = result.flatMap((r) => r.candidates.map((c) => c.open));
    const high = (x: typeof same) =>
      [x.filter((r) => r.before >= 90).length, x.filter((r) => r.after >= 90).length].join("->");
    console.log(f.study, f.fold, result.length, high(same), high(open));
  }
}
const archive = process.env.SCORE_LAB_REPORTS
  ? await historical(process.env.SCORE_LAB_REPORTS, library, thresholds)
  : null;
writeFileSync(join(dir, "results.json"), JSON.stringify({ hashes, rows, archive }) + "\n");
summarize(dir, rows);
