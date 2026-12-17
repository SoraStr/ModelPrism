import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ReferenceLibraryData, ThresholdsData } from "../../../src/core/index.js";
import { loadCorpora, scoreLabOut, sha } from "../datasets.js";
import { development, splits, staggered, transfers } from "./data.js";
import { background, query } from "./metric.js";
import { historical, pressure } from "./checks.js";
import { calibration, report } from "./report.js";
import { collect, type Batch } from "./collect.js";

const dest = join(scoreLabOut, "round10");
const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const libBytes = readFileSync("public/data/reference-library.json");
const library: ReferenceLibraryData = JSON.parse(libBytes.toString());
const cutBytes = readFileSync("public/data/thresholds.json");
const thresholds: ThresholdsData = JSON.parse(cutBytes.toString());
const hashes: Record<string, string> = { library: sha(libBytes), thresholds: sha(cutBytes) };
const { s6Routes, rawS6 } = loadCorpora(root, hashes);
const { routes, backgroundRows } = development(root, hashes, s6Routes);
const bg = background([...backgroundRows.values()].map(query));
const batches: Batch[] = [];
mkdirSync(dest, { recursive: true });
for (const f of splits("dev", routes)) batches.push(await collect(f, thresholds, bg));
const cutoff = calibration(batches);
console.log("Background cutoff", cutoff);
for (const group of [splits("S6a", s6Routes), staggered(s6Routes), transfers(root, hashes)]) {
  for (const f of group) {
    const result = await collect(f, thresholds, bg);
    assert.equal(result.entries.filter((e) => !e.open).length, f.queries.size);
    batches.push(result);
    console.log(f.study, f.fold);
  }
}
const stress = await pressure(s6Routes, rawS6, library, thresholds, bg, cutoff);
const tables = report(dest, batches, cutoff, stress);
const archive = process.env.SCORE_LAB_REPORTS
  ? await historical(process.env.SCORE_LAB_REPORTS, library, thresholds, bg, cutoff)
  : null;
writeFileSync(
  join(dest, "results.json"),
  JSON.stringify({ hashes, cutoff, batches, stress, archive, tables }) + "\n",
);
console.table(tables.summary.filter((row) => row.study === "S6a"));
console.table(tables.external);
if (archive)
  console.log(archive.results.length, "eligible historical windows from", archive.files, "files");
