import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import type { ReferenceLibraryData, ThresholdsData } from "../../../src/core/index.js";
import { loadCorpora, sha, scoreLabOut } from "../datasets.js";
import { catalog, evaluate, resample, type Window } from "../round12/collect.js";
import { compareThree } from "./compare.js";

const dir = join(scoreLabOut, "round15");
mkdirSync(dir, { recursive: true });
const bytes = readFileSync("public/data/reference-library.json");
const library: ReferenceLibraryData = JSON.parse(bytes.toString());
const cuts = readFileSync("public/data/thresholds.json");
const thresholds: ThresholdsData = JSON.parse(cuts.toString());
const hashes: Record<string, string> = {
  library: sha(bytes),
  thresholds: sha(cuts),
  candidate: sha(readFileSync("scripts/score-lab/round15/candidate.ts")),
};
const { s6Routes } = loadCorpora(
  process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint"),
  hashes,
);
const items = catalog(library);
const from = process.env.SCORE_LAB_GROUP;
const schedules = [
  ["s6a_1", s6Routes, 170, 195],
  ["s6a_2", s6Routes, 195, 220],
  ["s6a_3", s6Routes, 220, 245],
  ["s6a_4", s6Routes, 245, 270],
  ["rebuilt_1", items, 60, 73],
  ["rebuilt_2", items, 73, 86],
  ["rebuilt_3", items, 86, 98],
  ["rebuilt_4", items, 98, 110],
] as const;
assert(!from || schedules.some(([id]) => id === from));
for (const [id, corpus, start, end] of schedules) {
  if (from && id !== from) continue;
  const study = corpus === s6Routes ? "s6a" : "rebuilt";
  const rows: Window[] = [];
  for (const f of resample(corpus, start, end)) {
    const batch = await evaluate({ ...f, study }, thresholds, new Set(corpus.keys()), compareThree);
    assert.equal(batch.length, study === "s6a" ? 71 : 123);
    rows.push(...batch);
    console.log(id, f.fold, rows.length);
  }
  writeFileSync(join(dir, id + ".json"), JSON.stringify({ hashes, rows }) + "\n");
}
