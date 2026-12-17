import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  computeAggregateDistance,
  groupSamplesByCell,
  gptReferenceId,
  parseColorResponse,
  samplesToReferenceModel,
  type ProbeSample,
  type ReferenceLibraryData,
} from "../../src/core/index.js";

export const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
export const cell = (r: ProbeSample) => r.task_id + "|" + r.lang;
export const key = (r: ProbeSample) => cell(r) + "|" + r.rep;
export const reparse = (s: ProbeSample): ProbeSample => ({
  ...s,
  parsed: parseColorResponse(s.raw_text, s.format, s.explicit_reasoning),
});

export function masked(s: ProbeSample): ProbeSample {
  return {
    ...reparse(s),
    trial_key: "masked|" + key(s),
    claimed_model: "masked",
    target_id: "masked",
    reported_model: null,
    response_id: undefined,
    provider: null,
  };
}

export type Corpus = Map<string, ProbeSample[]>;

// Keep both original 3-vs-3 experiments reproducible without mixing API routes in one query.
const requestedTier = process.env.SCORE_LAB_GPT_TIER ?? "base";
assert(requestedTier === "base" || requestedTier === "pro", "SCORE_LAB_GPT_TIER must be base or pro");
export const tier: "base" | "pro" = requestedTier;
export const scoreLabOut = process.env.SCORE_LAB_OUT || join("outputs/score-lab", "gpt-" + tier);
export const s6Identities = 70;

export function identityPanel(raw: Corpus, ids: string[], preferred: "base" | "pro"): Corpus {
  const panel: Corpus = new Map();
  for (const id of ids) {
    const identity = gptReferenceId(id) ?? id;
    if (!panel.has(identity) || (preferred === "pro") === id.endsWith("-pro")) {
      panel.set(identity, raw.get(id)!);
    }
  }
  return panel;
}

function load(root: string, files: string[], hashes: Record<string, string>): Corpus {
  const rows: Corpus = new Map();
  for (const file of files) {
    const bytes = readFileSync(join(root, "extensions", file + ".jsonl"));
    hashes[file] = sha(bytes);
    for (const line of bytes.toString().trim().split("\n")) {
      const s: ProbeSample = JSON.parse(line);
      if (s.temperature !== 1 || !["en", "zh"].includes(s.lang)) continue;
      assert(s.claimed_model && Number.isInteger(s.rep));
      const a = rows.get(s.claimed_model) ?? [];
      a.push(masked(s));
      rows.set(s.claimed_model, a);
    }
  }
  return rows;
}

export function loadCorpora(root: string, hashes: Record<string, string>) {
  const s3 = load(root, ["live_validation_20261111/data/s3a_hueprint_locked64_n30"], hashes);
  const s5 = load(root, ["competitor_benchmark_20261120/data/s5c_hueprint_anchor"], hashes);
  const rawS6 = load(
    root,
    ["a", "b", "c"].map((s) => "scale_validation_20261130/data/s6a_or_shard_" + s),
    hashes,
  );
  const dev = [...s3.keys()].sort();
  assert.deepEqual(dev, [...s5.keys()].sort());
  assert.equal(dev.length, 20);
  // Study logs share task IDs. Verify that the calibration batch is
  // disjoint using response times, not prompt IDs alone.
  const trialId = (s: ProbeSample) => {
    assert(s.timestamp_utc, "Missing archive timestamp");
    return s.timestamp_utc + "|" + key(s);
  };
  for (const id of dev) {
    const calls = new Set(s3.get(id)!.map(trialId));
    assert(!s5.get(id)!.some((r) => calls.has(trialId(r))), "Calibration call reused");
  }
  const complete = [...rawS6.keys()]
    .filter((id) => {
      const rows = rawS6.get(id)!;
      return (
        rows.length === 120 &&
        rows.every((s) => s.parsed.status === "valid") &&
        new Set(rows.map(key)).size === 120
      );
    })
    .sort();
  assert.equal(complete.length, 71, "S6a complete cohort changed");
  const s6 = identityPanel(rawS6, complete, tier);
  const test = [...s6.keys()].sort();
  hashes.gptTier = tier;
  assert.equal(test.length, s6Identities, "S6a identity count changed");
  assert(
    test.every((id) => !s3.has(id)),
    "Test ID in development set",
  );
  const s6Routes: Corpus = new Map(complete.map((id) => [id, rawS6.get(id)!]));
  return { s3, s5, s6, s6Routes, rawS6, dev, test };
}

// Split on repetition before building any pair. Never move an answer to fill a missing slot.
export function windowOf(corpus: Corpus, id: string, start: number, budget: 30 | 60) {
  const rows = corpus
    .get(id)!
    .filter((s) => (budget === 60 || s.lang === "en") && s.rep >= start && s.rep < start + 3);
  assert.equal(rows.length, budget);
  assert.equal(new Set(rows.map(key)).size, budget, "Duplicate trial");
  assert.equal(new Set(rows.map(cell)).size, budget / 3, "Unbalanced trial");
  return rows;
}

export function buildGallery(corpus: Corpus, ids: string[], budget: 30 | 60) {
  const refs = ids.map((id) => windowOf(corpus, id, 1, budget));
  assert(refs.every((a) => a.every((r) => r.parsed.status === "valid")));
  const models = ids.map((id, i) => samplesToReferenceModel(refs[i], { id, isCustom: false }));
  const library: ReferenceLibraryData = {
    version: "replay",
    protocol: "rgb100",
    generatedAt: "",
    modelCount: ids.length,
    models,
  };
  // Fix the hard negative from reference observations alone, before opening queries.
  const cells = refs.map((a) => groupSamplesByCell(a));
  const hard = new Map<string, string>();
  for (const [i, id] of ids.entries()) {
    const costs = cells.map((other, j) =>
      i === j
        ? Infinity
        : computeAggregateDistance(other, cells[i], { includeReasoningSideChannel: false })!.metrics
            .hybrid,
    );
    hard.set(id, ids[costs.indexOf(Math.min(...costs))]);
  }
  return { library, hard };
}
