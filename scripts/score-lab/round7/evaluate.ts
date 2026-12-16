import assert from "node:assert/strict";
import type { ThresholdsData } from "../../../src/core/index.js";
import { measure } from "../partition.js";
import type { Corpus } from "../datasets.js";
import { atCoverage } from "../analysis.js";
import { score, type Policy } from "../scoring.js";
import { features, samplesToPanel } from "./features.js";
import { predict, type Model } from "./learn.js";

export interface Result {
  source: string;
  claim: string;
  sibling: boolean;
  full: number;
  open: number;
  continuous: number;
}
export const blend = (base: number, metric: number) => Math.round((base + metric) / 2);

export const veto = (base: number, metric: number) => Math.min(base, blend(base, metric));

export function summarize(rows: Result[], target: number) {
  const same = rows.filter((r) => r.source === r.claim).map((r) => r.full);
  const wrong = rows.filter((r) => r.source !== r.claim);
  const family = wrong.filter((r) => r.sibling);
  const { cut, fraction, count } = atCoverage(same, target);
  const continuous = atCoverage(
    rows.filter((r) => r.source === r.claim).map((r) => r.continuous),
    target,
  );
  const matchedBeforeMapping = continuous.count(wrong.map((r) => r.continuous));
  const matchedFamilyBeforeMapping = continuous.count(family.map((r) => r.continuous));
  const high = (xs: number[], k: number) => xs.filter((v) => v >= k).length;
  const full = wrong.map((r) => r.full),
    open = wrong.map((r) => r.open),
    relatives = family.map((r) => r.open);
  return {
    n: same.length,
    wrong: wrong.length,
    family: family.length,
    under60: same.length - high(same, 60),
    same80: high(same, 80),
    same90: high(same, 90),
    wrong90: high(full, 90),
    open90: high(open, 90),
    familyOpen90: high(relatives, 90),
    target,
    cut,
    fraction,
    matchedBeforeMapping,
    matchedFamilyBeforeMapping,
    matchedWrong: count(full),
    matchedOpen: count(open),
    matchedFamily: count(relatives),
  };
}

export async function evaluate(
  ref: Corpus,
  queries: Corpus,
  groups: Map<string, string>,
  policy: Policy,
  thresholds: ThresholdsData,
  models: Model[],
  target: number,
) {
  const base = await measure(ref, queries, thresholds);
  const refs = new Map([...ref].map(([id, s]) => [id, samplesToPanel(s)]));
  const triplet = models.findIndex((m) => m.name === "triplet");
  const uniform = models.findIndex((m) => m.name === "uniform");
  assert(triplet >= 0 && uniform >= 0);
  const rows = new Map(
    [
      "raw",
      "limited",
      ...models.map((m) => m.name),
      "blend",
      "veto",
      "uniformBlend",
      "uniformVeto",
    ].map((m) => [m, [] as Result[]]),
  );
  const positives: { source: string; scores: number[] }[] = [];
  const ranks: { source: string; claim: string; values: number[] }[] = [];
  for (const { source, candidates } of base) {
    const q = samplesToPanel(queries.get(source)!);
    const best = [...candidates].sort((a, b) => b.raw - a.raw);
    const match = candidates.map(({ id, raw }) => {
      const x = features(refs.get(id)!, q);
      const predicted = models.map((m) => predict(x, m));
      const baseScore = (removed?: string) =>
        score(raw, best.find((m) => m.id !== id && m.id !== removed)!.raw, policy).limited;
      const full = baseScore(),
        open = source === id ? full : baseScore(source);
      assert(groups.has(source) && groups.has(id));
      const sibling = groups.get(source) === groups.get(id);
      const values: number[] = [],
        shown: number[] = [];
      const add = (method: string, full: number, open = full, continuous = full) => {
        rows.get(method)!.push({ source, claim: id, sibling, full, open, continuous });
        values.push(continuous);
        shown.push(full);
      };
      add("raw", raw);
      add("limited", full, open);
      models.forEach((m, k) =>
        add(m.name, predicted[k].score, predicted[k].score, predicted[k].evidence),
      );
      const rank = predicted[triplet].score;
      add("blend", blend(full, rank), blend(open, rank));
      add("veto", veto(full, rank), veto(open, rank));
      const equal = predicted[uniform].score;
      add("uniformBlend", blend(full, equal), blend(open, equal));
      add("uniformVeto", veto(full, equal), veto(open, equal));
      if (source === id) positives.push({ source, scores: shown });
      return { id, sibling, values };
    });
    const actual = match.find((r) => r.id === source)!;
    for (const other of match) {
      if (!other.sibling || other.id === source) continue;
      const values = actual.values.map((v, k) =>
        Math.abs(v - other.values[k]) < 1e-10 ? 0.5 : Number(v > other.values[k]),
      );
      ranks.push({ source, claim: other.id, values });
    }
  }
  const metrics = [...rows].map(([method, r], k) => ({
    method,
    ...summarize(r, target),
    duel: ranks.reduce((sum, x) => sum + x.values[k], 0) / ranks.length,
  }));
  const errors = [...rows].flatMap(([method, results]) =>
    results.filter((r) => r.source !== r.claim && r.open >= 90).map((r) => ({ method, ...r })),
  );
  return { metrics, errors, ranks, positives, baseline: rows.get("limited")! };
}
