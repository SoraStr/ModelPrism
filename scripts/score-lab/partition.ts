import { verifyLegacy } from "./legacy.js";
import assert from "node:assert/strict";
import {
  distanceToCompositeColorScore,
  groupSamplesByCell,
  samplesToReferenceModel,
  type ProbeSample,
  type ThresholdsData,
} from "../../src/core/index.js";
import { spread, type Candidate } from "./adaptive.js";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { sha, masked, key, cell, type Corpus } from "./datasets.js";

export const partitions: number[][] = [];
for (let i = 1; i <= 4; i++)
  for (let j = i + 1; j <= 5; j++) for (let k = j + 1; k <= 6; k++) partitions.push([i, j, k]);

export function partition(rows: ProbeSample[], picks: number[], budget: 30 | 60) {
  const eligible = rows.filter((s) => budget === 60 || s.lang === "en");
  assert.equal(eligible.length, 2 * budget);
  assert.equal(new Set(eligible.map(key)).size, 2 * budget);
  assert.equal(new Set(eligible.map(cell)).size, budget / 3);
  assert(eligible.every((s) => s.rep >= 1 && s.rep <= 6 && Number.isInteger(s.rep)));
  assert.equal(new Set(picks).size, 3);
  const ref = eligible.filter((s) => picks.includes(s.rep));
  const query = eligible.filter((s) => !picks.includes(s.rep));
  assert.equal(ref.length, budget);
  assert.equal(query.length, budget);
  return { ref, query };
}

export interface Trial {
  source: string;
  candidates: Candidate[];
}
interface Measurement {
  source: string;
  candidates: Omit<Candidate, "background">[];
}

// All references and queries here have 3 planned observations per cell. In
// this setting the core uses B3v3 and has no agent clusters or CoT profiles.
// Read every candidate in a single pass. Verify against the original dense
// per-claim replay on the canonical split before trusting other partitions.
export async function measure(
  refs: Corpus,
  queries: Corpus,
  thresholds: ThresholdsData,
): Promise<Measurement[]> {
  const models = [...refs].map(([id, rows]) =>
    samplesToReferenceModel(rows, { id, isCustom: false }),
  );
  const library = {
    version: "round3",
    protocol: "rgb100",
    generatedAt: "",
    modelCount: models.length,
    models,
  };
  const levels = new Map([...refs].map(([id, rows]) => [id, spread(groupSamplesByCell(rows))]));
  const trials: Measurement[] = [];
  const t = thresholds.cutoffs.B3v3;
  for (const [source, samples] of queries) {
    const report = await verifyLegacy({
      library,
      thresholds,
      samples,
      claimedModel: "",
      plannedCalls: samples.length,
      stage: "stage1",
      permutations: 0,
      topK: models.length,
    });
    assert.equal(report.topCandidates.length, models.length);
    const candidates = report.topCandidates.map(({ modelId: id, metrics: m }) => {
      const x = levels.get(id);
      assert(x != null && m.u_reg_clipped != null);
      const primary = distanceToCompositeColorScore(m.u_reg_clipped, t.u_reg_clipped.tau_mid);
      const hybrid = distanceToCompositeColorScore(m.hybrid, t.hybrid.tau_mid);
      return { id, spread: x, raw: Math.round(0.7 * primary + 0.3 * hybrid) };
    });
    trials.push({ source, candidates });
  }
  return trials;
}

async function attachPanel(
  refs: Corpus,
  queries: Corpus,
  bank: Corpus,
  thresholds: ThresholdsData,
): Promise<Trial[]> {
  const trials = await measure(refs, queries, thresholds);
  const background = await pressure(refs, bank, thresholds);
  return trials.map(({ source, candidates }) => ({
    source,
    candidates: candidates.map((c) => ({ ...c, background: background.get(c.id)! })),
  }));
}

export async function allSplits(
  corpus: Corpus,
  ids: string[],
  thresholds: ThresholdsData,
  bank: Corpus,
) {
  const rows = [];
  for (const budget of [30, 60] as const) {
    for (const picks of partitions) {
      const refs: Corpus = new Map(),
        queries: Corpus = new Map();
      for (const id of ids) {
        const { ref, query } = partition(corpus.get(id)!, picks, budget);
        refs.set(id, ref);
        queries.set(id, query);
      }
      const trials = await attachPanel(refs, queries, bank, thresholds);
      rows.push({ study: "S6a", budget, fold: picks.join(""), trials });
    }
    console.log("S6a completed", budget, partitions.length, "splits");
  }
  return rows;
}

// S1 provider names are paired by the archived study configuration, including
// two differently named open-model deployments. Preserve missing answers in place.
export function loadGateways(root: string, hashes: Record<string, string>) {
  const folder = join(root, "extensions/live_validation_20261111");
  function bytes(file: string) {
    const data = readFileSync(join(folder, file));
    hashes[file] = sha(data);
    return data.toString();
  }
  const pairs: { id: string; paired_cf_id: string; model: string }[] = JSON.parse(
    bytes("configs/targets.s1_or_crossgateway.json"),
  ).targets;
  function logs(file: string, direct: boolean) {
    const ids = new Map(pairs.map((r) => [direct ? r.paired_cf_id : r.id, r.model]));
    const corpus: Corpus = new Map();
    for (const line of bytes(file).trim().split("\n")) {
      const s: ProbeSample = JSON.parse(line);
      const id = ids.get(s.target_id!);
      assert(id);
      const rows = corpus.get(id) ?? [];
      rows.push(masked(s));
      corpus.set(id, rows);
    }
    assert.equal(corpus.size, 14);
    return corpus;
  }
  return {
    cf: logs("data/s1a_cf_t21d.jsonl", true),
    or: logs("data/s1b_or_crossgateway.jsonl", false),
  };
}

export async function pressure(refs: Corpus, bank: Corpus, thresholds: ThresholdsData) {
  // Only English is available for this fixed panel. Measure every reference
  // using the same languages as the panel, even for bilingual tests.
  const en: Corpus = new Map([...refs].map(([m, s]) => [m, s.filter((r) => r.lang === "en")]));
  const trial = await measure(en, bank, thresholds);
  return new Map(
    [...refs.keys()].map((id) => {
      const values = trial
        .filter((t) => t.source !== id)
        .map((t) => t.candidates.find((c) => c.id === id)!.raw)
        .sort((a, b) => b - a);
      assert(values.length >= 3);
      return [id, (values[0] + values[1] + values[2]) / 3];
    }),
  );
}

export async function crossGateway(
  gates: ReturnType<typeof loadGateways>,
  bank: Corpus,
  thresholds: ThresholdsData,
) {
  const rows = [];
  for (const budget of [30, 60] as const)
    for (const picks of [
      [1, 2, 3],
      [4, 5, 6],
    ]) {
      const select = (data: Corpus): Corpus =>
        new Map([...data].map(([id, samples]) => [id, partition(samples, picks, budget).ref]));
      const trials = await attachPanel(select(gates.cf), select(gates.or), bank, thresholds);
      rows.push({ study: "S1", budget, fold: picks.join(""), trials });
    }
  return rows;
}
