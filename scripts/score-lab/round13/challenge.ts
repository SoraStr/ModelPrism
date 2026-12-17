import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import type { ReferenceLibraryData, ThresholdsData } from "../../../src/core/index.js";
import { loadCorpora, scoreLabOut, sha } from "../datasets.js";
import { catalog, evaluate, resample, type Window } from "../round12/collect.js";

const dir = join(scoreLabOut, "round13");
mkdirSync(dir, { recursive: true });
const bytes = readFileSync("public/data/reference-library.json");
const library: ReferenceLibraryData = JSON.parse(bytes.toString());
const cuts = readFileSync("public/data/thresholds.json");
const thresholds: ThresholdsData = JSON.parse(cuts.toString());
const hashes: Record<string, string> = { library: sha(bytes), thresholds: sha(cuts) };
const { s6Routes } = loadCorpora(
  process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint"),
  hashes,
);
const group = process.env.SCORE_LAB_GROUP;
assert(!group || ["challenge", "rebuild"].includes(group));
for (const [study, data, end] of [
  ["challenge", s6Routes, 70],
  ["rebuild", catalog(library), 40],
] as const) {
  if (group && group !== study) continue;
  const rows: Window[] = [];
  for (const f of resample(data, 30, end)) {
    const batch = await evaluate({ ...f, study }, thresholds, new Set(data.keys()));
    assert.equal(batch.length, study === "challenge" ? 71 : 123);
    rows.push(...batch);
    console.log(study, f.fold, rows.length);
  }
  writeFileSync(join(dir, study + ".json"), JSON.stringify({ hashes, rows }) + "\n");
}
