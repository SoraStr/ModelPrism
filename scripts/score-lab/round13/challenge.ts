import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import type { ReferenceLibraryData, ThresholdsData } from "../../../src/core/index.js";
import { loadCorpora, scoreLabOut, sha } from "../datasets.js";
import { catalog, evaluate, resample, type Window } from "../round12/collect.js";

const next = process.env.SCORE_LAB_ROUND === "14";
const dir = join(scoreLabOut, next ? "round14" : "round13");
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
const items = catalog(library);
const schedules = next
  ? ([
      ["holdA", s6Routes, 70, 120],
      ["holdB", s6Routes, 120, 170],
      ["gallery", items, 40, 60],
    ] as const)
  : ([
      ["challenge", s6Routes, 30, 70],
      ["rebuild", items, 30, 40],
    ] as const);
assert(!group || schedules.some(([name]) => name === group));
for (const [study, data, start, end] of schedules) {
  if (group && group !== study) continue;
  const rows: Window[] = [];
  for (const f of resample(data, start, end)) {
    const batch = await evaluate({ ...f, study }, thresholds, new Set(data.keys()));
    assert.equal(batch.length, data === s6Routes ? 71 : 123);
    rows.push(...batch);
    console.log(study, f.fold, rows.length);
  }
  writeFileSync(join(dir, study + ".json"), JSON.stringify({ hashes, rows }) + "\n");
}
