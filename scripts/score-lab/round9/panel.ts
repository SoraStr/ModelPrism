import assert from "node:assert/strict";
import {
  distanceToCompositeColorScore, gptReferenceId, mergeGptTiers, samplesToReferenceModel,
  type CandidateMatch, type ReferenceLibraryData, type ThresholdsData,
} from "../../../src/core/index.js";
import { type Corpus } from "../datasets.js";
import { partition } from "../partition.js";
import { subset, type Plan } from "../round8/plans.js";

export const identity = (route: string) => gptReferenceId(route) ?? route;

// First split every route separately. Only the references can be pooled.
export function panel(routes: Corpus, reps: number[], plan: Plan) {
  assert.equal(plan.repeat, 3);
  const refs: Corpus = new Map(), queries: Corpus = new Map();
  const models = [...routes].map(([id, rows]) => {
    const split = partition(rows, reps, 60);
    const ref = subset(split.ref, plan);
    const query = subset(split.query, plan);
    assert.equal(ref.length, plan.budget);
    assert.equal(query.length, plan.budget);
    queries.set(id, query);
    const key = identity(id);
    refs.set(key, [...(refs.get(key) ?? []), ...ref]);
    return samplesToReferenceModel(ref, { id, isCustom: false });
  });
  const library = mergeGptTiers({
    models, modelCount: models.length, version: "pooled-replay", protocol: "rgb100", generatedAt: "",
  });
  assert.deepEqual(library.models.map((m) => m.id).sort(), [...refs.keys()].sort());
  return { library, refs, queries };
}

export function withoutSource(library: ReferenceLibraryData, source: string) {
  const models = library.models.filter((m) =>
    identity(m.agentEnrollment?.baseModelId ?? m.id) !== identity(source));
  assert(models.length < library.models.length);
  return { ...library, models, modelCount: models.length };
}

// Window geometry is 3 valid query answers per cell, no live signature or self-audit.
// The only bonus is ≤3 points. The most permissive applicable cutoffs bound 1:1
// scores even if removing a rival changes the verdict. Never prune a sparse case.
export function upperScore(c: CandidateMatch, t: ThresholdsData) {
  const { B3v3, B10_stage1 } = t.cutoffs;
  const tau = (metric: string) =>
    Math.max(B3v3[metric].tau_mid, B10_stage1[metric]?.tau_mid ?? 0);
  const u = c.metrics.u_reg_clipped;
  if (u == null || c.agentEnrollment) return 100;
  const primary = distanceToCompositeColorScore(u, tau("u_reg_clipped"));
  const hybrid = distanceToCompositeColorScore(c.metrics.hybrid, tau("hybrid"));
  return Math.min(100, Math.max(75, Math.round(0.7 * primary + 0.3 * hybrid)) + 3);
}
