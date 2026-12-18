import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ThresholdsData, ReferenceLibraryData } from "../../../src/core/index.js";
import { loadCorpora, scoreLabOut, sha } from "../datasets.js";
import { identity } from "../round9/panel.js";
import { development, transfers } from "../round10/data.js";
import { catalog, type Window } from "../round12/collect.js";

export const round = Number(process.env.SCORE_LAB_ROUND ?? 21);
assert([17, 18, 19, 20, 21].includes(round));
export const dir = join(scoreLabOut, "round" + round);
mkdirSync(dir, { recursive: true });
export const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const frozen = readFileSync("scripts/score-lab/round" + round + "/frozen.sha256", "utf8").trim();
for (const line of frozen.split("\n")) {
  const [hash, file] = line.split("  ");
  assert.equal(sha(readFileSync(file)), hash, file);
}
const lib = readFileSync("public/data/reference-library.json");
const cuts = readFileSync("public/data/thresholds.json");
export const library: ReferenceLibraryData = JSON.parse(lib.toString());
export const thresholds: ThresholdsData = JSON.parse(cuts.toString());
// All policies are specified explicitly during collection.
const core = readdirSync("src/core")
  .filter((k) => k.endsWith(".ts"))
  .sort()
  .map(
    (name) =>
      name +
      "\n" +
      readFileSync(join("src/core", name), "utf8").replace(
        /(DEFAULT_STANDARD_SCORE_POLICY: StandardScorePolicy = )"standard60-v(?:[56789]|10)"/,
        '$1"explicit"',
      ),
  );
const pipeline = [
  "datasets",
  "partition",
  "selection",
  "round9/panel",
  "round10/data",
  "round10/checks",
  "round12/collect",
  "standard60/checkpoint",
  "standard60/compare",
  "standard60/data",
  "standard60/collect",
  "round16/candidate",
  "round17/candidate",
  "round18/candidate",
  "round19/candidate",
  "round20/candidate",
  "round21/candidate",
  "standard60/dates",
  "standard60/controls",
  "standard60/earlier",
  "standard60/previous",
  "standard60/depth",
  "standard60/deployments",
  "standard60/subset",
  "round6/transfer",
].map((k) => readFileSync("scripts/score-lab/" + k + ".ts", "utf8"));
export const hashes: Record<string, string> = {
  library: sha(lib),
  thresholds: sha(cuts),
  frozen: sha(frozen),
  core: sha(core.join("\n")),
  collector: sha(pipeline.join("\n")),
};
export const { s6Routes, rawS6 } = loadCorpora(root, hashes);
export const { routes, backgroundRows } = development(root, hashes, s6Routes);
export const rebuilt = catalog(library);
const known = new Set([...s6Routes.keys(), ...routes.keys()].map(identity));
export const subset = new Map([...rebuilt].filter(([id]) => !known.has(identity(id))));
assert.equal(subset.size, 39);
assert.equal(s6Routes.size, 71);
assert.equal(rebuilt.size, 123);
export const s6Start = 270 + (round - 17) * 100;
export const rebuiltStart = 130 + (round - 17) * 50;
export const sections = round === 21 ? 2 : 1;
export const schedule = Array.from({ length: 10 * sections }, (_, i) => [
  { id: "s6a_" + i, study: "s6a", start: s6Start + 10 * i, end: s6Start + 10 * (i + 1) },
  { id: "rebuilt_" + i, study: "rebuilt", start: rebuiltStart + 5 * i, end: rebuiltStart + 5 * (i + 1) },
]).flat();
export function save(id: string, rows: Window[], extra = {}) {
  const path = join(dir, id + ".json");
  const tmp = path + "." + process.pid;
  writeFileSync(tmp, JSON.stringify({ hashes, rows, ...extra }) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
}
export function read(id: string): Window[] {
  const data = JSON.parse(readFileSync(join(dir, id + ".json"), "utf8"));
  assert.deepEqual(data.hashes, hashes, id + " has a different source or implementation");
  if (id === "controls") {
    const inputs = { ...hashes };
    for (const _fold of transfers(root, inputs)) {
      /* Validate all gateway and deployment inputs. */
    }
    assert.deepEqual(data.inputs, inputs, "Changed transfer data");
  }
  return data.rows;
}
