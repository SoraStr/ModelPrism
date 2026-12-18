import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { samplesToReferenceModel, type ProbeSample, type ReferenceLibraryData } from "../../../src/core/index.js";
import { key, loadCorpora, masked, sha, type Corpus } from "../datasets.js";
import { loadGateways } from "../partition.js";
import { deploymentPairs } from "../round6/transfer.js";
import { identity } from "../round9/panel.js";
import type { Fold } from "../round10/data.js";
import { catalog, natural, resample } from "../round12/collect.js";
import { sixDrawReferences } from "../standard60/deployments.js";

export const primary = [
  { study: "s6a", start: 870, end: 970, size: 71, target: 22 },
  { study: "rebuilt", start: 430, end: 480, size: 123, target: 38 },
];
const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");

function gallery(refs: Corpus): ReferenceLibraryData {
  const models = [...refs].map(([id, records]) => samplesToReferenceModel(records, { id: identity(id), isCustom: false }));
  assert.equal(new Set(models.map((m) => m.id)).size, models.length);
  return { models, modelCount: models.length, generatedAt: "", version: "round26", protocol: "rgb100" };
}

// The October and November calls are separate archives. Do not use query
// values, or folds containing those same calls, to fit the reference profile.
function* controls(rebuilt: Corpus, hashes: Record<string, string>): Generator<Fold> {
  const gates = loadGateways(root, hashes);
  const links: { model: string; paired_cf_id: string }[] = JSON.parse(readFileSync(
    join(root, "extensions/live_validation_20261111/configs/targets.s1_or_crossgateway.json"), "utf8",
  )).targets;
  const names = new Map(links.map((p) => [p.paired_cf_id, identity(p.model)]));
  const early: Corpus = new Map();
  for (const file of ["exp_40u15r", "exp_heldout_confirm"]) {
    const bytes = readFileSync(join(root, "data", file + ".jsonl"));
    hashes[file] = sha(bytes);
    for (const line of bytes.toString().trim().split("\n")) {
      const sample: ProbeSample = JSON.parse(line);
      const name = names.get(sample.target_id!);
      if (!name || sample.rep > 6 || sample.temperature !== 1 || !["en", "zh"].includes(sample.lang)) continue;
      assert(sample.timestamp_utc?.startsWith("2026-10-"));
      early.set(name, [...(early.get(name) ?? []), masked(sample)]);
    }
  }
  assert.equal(early.size, 14);
  for (const corpus of [early, gates.cf, gates.or]) {
    for (const [id, rows] of corpus) {
      assert(early.has(identity(id)) && rows.length === 120 && new Set(rows.map(key)).size === 120);
      if (corpus !== early) assert(rows.every((r) => r.timestamp_utc?.startsWith("2026-11-")));
    }
  }
  const dates = gallery(new Map([...rebuilt, ...early]));
  for (const [study, library, corpus] of [
    ["October_CF", dates, gates.cf], ["October_OR", dates, gates.or], ["S1", gallery(gates.cf), gates.or],
  ] as const) {
    for (const reps of natural) {
      const queries = new Map([...corpus].map(([id, rows]) => [id, rows.filter((r) => reps.includes(r.rep))]));
      yield { study, library, queries, fold: reps.join("") };
    }
  }
  for (const { refs, pair } of sixDrawReferences(deploymentPairs(root, hashes).filter((p) => p.budget === 60))) {
    const library = gallery(refs);
    for (const { queries, fold } of pair) yield { study: "S2", library, queries, fold };
  }
}

export function* studies(library: ReferenceLibraryData, hashes: Record<string, string>, shard: number, workers: number) {
  const rebuilt = catalog(library);
  const { s6Routes } = loadCorpora(root, hashes);
  for (const { study, start, end, size } of primary) {
    const corpus = study === "s6a" ? s6Routes : rebuilt;
    assert.equal(corpus.size, size);
    for (let seed = start + shard; seed < end; seed += workers) {
      for (const f of resample(corpus, seed, seed + 1)) yield { ...f, study };
    }
  }
  if (shard === 0) yield* controls(rebuilt, hashes);
}
